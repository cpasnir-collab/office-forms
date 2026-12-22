/**
 * חתימת ייצוגים 1.0 – הלקוח חותם על טופס ייצוג (2279 / ביטוח לאומי / ייפוי כוח) מהטלפון, במערכת של המשרד.
 * דוחות שנתיים לא עוברים כאן – הם נחתמים דרך חשב (שניר 22/12/2026).
 *
 * פריסה: להוסיף את הקובץ הזה לפרויקט, לעדכן את Code.gs (3.17), לפרסם גרסה חדשה על אותו קישור שרת,
 *         ואז להריץ פעם אחת repOfficeLink() – קישור המשרד נשלח לתיבת המשרד בלבד.
 *         החלפת קישור המשרד (אם דלף): repOfficeRotate().
 *
 * עקרונות:
 *  - הלקוח לא רואה שום פרט לפני שהקליד ת"ז. נשמרת טביעה (HMAC) של הת"ז, לא המספר. 5 ניסיונות ונעילה.
 *  - הלקוח שולח רק את החתימה, לא PDF. הטופס המקורי נשמר בשרת, והחתום מורכב ממנו בדף המשרד – הלקוח לא יכול לשנות את הטופס.
 *  - השרת לא שולח דבר ללקוח ולא מגיש דבר לרשות. את הקישור שולח שניר.
 */
const REP_FOLDER = "חתימות ייצוג", REP_DAYS = 60, REP_TRIES = 5, REP_MAX = 6 * 1024 * 1024, REP_VT_MIN = 60;
const REP_KINDS = { tax: "ייצוג מס הכנסה ומע\"מ (2279)", btl: "ייצוג ביטוח לאומי", poa: "ייפוי כוח" };
function repSite_() { return SITE + "rep.html"; }   // פונקציה ולא קבוע – לא תלוי בסדר טעינת הקבצים

function repProps_() { return PropertiesService.getScriptProperties(); }
function repKey_() { return hmac_("rep-office|" + (repProps_().getProperty("REPV") || "1")).slice(0, 32); }
function repOfficeLink() {
  MailApp.sendEmail({ to: OFFICE_EMAIL, subject: "קישור משרד – חתימת ייצוגים", htmlBody: "<div dir='rtl'>הקישור של המשרד (הרשאה – לא להעביר ללקוחות):<br>" + esc_(repSite_() + "#o=" + repKey_()) + "<br><br>פותחים פעם אחת בכל מכשיר, והוא נזכר.</div>" });
  return "נשלח למייל המשרד";
}
function repOfficeRotate() { const p = repProps_(); p.setProperty("REPV", String(Number(p.getProperty("REPV") || 1) + 1)); return repOfficeLink(); }
function repGetRec_(rid) { return /^[0-9a-f]{32}$/.test(String(rid || "")) ? JSON.parse(repProps_().getProperty("R:" + rid) || "null") : null; }
function repSave_(rid, r) { r.upd = new Date().toISOString(); repProps_().setProperty("R:" + rid, JSON.stringify(r)); }
function repToken_() { return Utilities.getUuid().replace(/-/g, "").toLowerCase(); }
function repId_(v) { const s = String(v || "").replace(/\D/g, ""); return s && s.length <= 9 ? ("00000000" + s).slice(-9) : ""; }
function repIdOk_(s) { let t = 0; for (let i = 0; i < 9; i++) { let n = Number(s[i]) * (i % 2 + 1); if (n > 9) n -= 9; t += n; } return s !== "000000000" && t % 10 === 0; }
function repFolder_() { const f = folder_(DriveApp.getRootFolder(), REP_FOLDER); privateOk_(f); return f; }
function repBox_(b) { if (!b || typeof b !== "object") return null; const o = {}; let ok = true; ["p", "x", "y", "w", "h"].forEach(function (k) { const n = Number(b[k]); if (!isFinite(n) || n < 0 || n > 5000) ok = false; o[k] = Math.round(n * 10) / 10; }); return ok ? o : null; }

function rep_(d) {
  const a = d.action;
  if (a === "repOpen") return repOpen_(d);
  if (a === "repAuth") return repAuth_(d);
  if (a === "repSign") return repSign_(d);
  // מכאן – משרד בלבד
  if (!/^[0-9a-f]{32}$/.test(String(d.key || "")) || !safeEq_(repKey_(), String(d.key))) return out_({ ok: false, err: rate_("repbad", 60) ? "not-authorized" : "rate" });
  if (a === "repNew") return repNew_(d);
  if (a === "repList") return repList_();
  if (a === "repGet") return repGet_(d);
  if (a === "repDone") return repDone_(d);
  if (a === "repCancel") return repCancel_(d);
  if (a === "repUnlock") return repUnlock_(d);
  return out_({ ok: false, err: "bad-action" });
}

/* ---------- משרד ---------- */
function repNew_(d) {
  if (!REP_KINDS[d.kind]) return out_({ ok: false, err: "kind" });
  const client = clean_(d.client); if (client.length < 2) return out_({ ok: false, err: "client" });
  const list = Array.isArray(d.signers) ? d.signers : [];
  if (list.length < 1 || list.length > 2) return out_({ ok: false, err: "signers" });
  const seen = {}, signers = [];
  for (let i = 0; i < list.length; i++) {
    const id = repId_(list[i].id), name = clean_(list[i].name), box = repBox_(list[i].box);
    if (name.length < 2) return out_({ ok: false, err: "signer-name" });
    if (!id || !repIdOk_(id) || seen[id]) return out_({ ok: false, err: "signer-id" });
    if (!box) return out_({ ok: false, err: "box" });
    seen[id] = 1;
    signers.push({ t: repToken_(), name: name, box: box, id: id, tries: 0, n: 0 });
  }
  const bytes = Utilities.base64Decode(String(d.pdf || ""));
  if (bytes.length > REP_MAX) return out_({ ok: false, err: "size" });
  pdfOk_(bytes);
  const rid = repToken_();
  signers.forEach(function (s) { s.idh = hmac_("rid|" + s.t + "|" + s.id); delete s.id; });
  const f = repFolder_().createFile(Utilities.newBlob(bytes, "application/pdf", "לחתימה - " + clean_(client + " - " + REP_KINDS[d.kind]) + " [" + rid.slice(0, 8) + "].pdf"));
  const due = /^\d{4}-\d{2}-\d{2}$/.test(String(d.due || "")) ? d.due : "";
  const r = { kind: d.kind, client: client, ref: clean_(d.ref).slice(0, 30), due: due, state: "open", file: f.getId(), sha: sha_(bytes), signers: signers,
    dateBox: repBox_(d.dateBox), smsBox: d.kind === "tax" ? repBox_(d.smsBox) : null, at: new Date().toISOString(), exp: new Date(Date.now() + REP_DAYS * 864e5).toISOString() };
  repSave_(rid, r);
  signers.forEach(function (s, i) { repProps_().setProperty("RT:" + s.t, rid + "|" + i); });
  return out_({ ok: true, rid: rid, item: repView_(rid, r) });
}
function repState_(r) { return r.state === "open" && new Date(r.exp) < new Date() ? "expired" : r.state; }
function repView_(rid, r) {
  return { rid: rid, kind: r.kind, kindName: REP_KINDS[r.kind], client: r.client, ref: r.ref, due: r.due, state: repState_(r), at: r.at, upd: r.upd, exp: r.exp, mailErr: !!r.mailErr, done: r.done || "",
    signers: r.signers.map(function (s) { return { name: s.name, link: repSite_() + "#c=" + s.t, openedAt: s.openedAt || "", signedAt: s.signedAt || "", locked: s.tries >= REP_TRIES }; }) };
}
function repList_() {
  const all = repProps_().getProperties(), out = [];
  Object.keys(all).forEach(function (k) { if (/^R:[0-9a-f]{32}$/.test(k)) out.push(repView_(k.slice(2), JSON.parse(all[k]))); });
  out.sort(function (a, b) { return a.at < b.at ? 1 : -1; });
  return out_({ ok: true, items: out.slice(0, 200) });
}
function repOrig_(r) { const b = DriveApp.getFileById(r.file).getBlob().getBytes(); if (sha_(b) !== r.sha) throw new Error("file-changed"); return b; }
function repGet_(d) {
  const r = repGetRec_(d.rid); if (!r) return out_({ ok: false, err: "not-found" });
  const sigs = r.signers.map(function (s) { return s.sig ? DriveApp.getFileById(s.sig).getBlob().getDataAsString() : ""; });
  return out_({ ok: true, item: repView_(d.rid, r), pdf: Utilities.base64Encode(repOrig_(r)), sigs: sigs, boxes: r.signers.map(function (s) { return s.box; }), dateBox: r.dateBox, smsBox: r.smsBox, sms: !!r.sms });
}
function repDone_(d) { // ה-PDF החתום שהורכב בדף המשרד. הרצה חוזרת על אותו קובץ לא משכפלת.
  const r = repGetRec_(d.rid); if (!r) return out_({ ok: false, err: "not-found" });
  if (r.state !== "signed" && r.state !== "done") return out_({ ok: false, err: "not-signed" });
  const bytes = Utilities.base64Decode(String(d.pdf || "")); if (bytes.length > REP_MAX) return out_({ ok: false, err: "size" });
  pdfOk_(bytes);
  const sha = sha_(bytes);
  if (r.done && r.doneSha === sha) return out_({ ok: true, dup: true, item: repView_(d.rid, r) });
  const f = repFolder_().createFile(Utilities.newBlob(bytes, "application/pdf", clean_(r.client + " - " + REP_KINDS[r.kind] + " - חתום") + " [" + d.rid.slice(0, 8) + "].pdf"));
  f.setDescription("חתימה דיגיטלית במערכת המשרד. " + r.signers.map(function (s) { return s.name + ": " + s.signedAt; }).join(" | ") + " | SHA-256 מקור " + r.sha + " | SHA-256 חתום " + sha);
  r.done = f.getId(); r.doneSha = sha; r.state = "done"; repSave_(d.rid, r);
  return out_({ ok: true, item: repView_(d.rid, r) });
}
function repCancel_(d) { // חוסם את הקישור. לא מוחק קבצים.
  const r = repGetRec_(d.rid); if (!r) return out_({ ok: false, err: "not-found" });
  if (r.state !== "open") return out_({ ok: false, err: "state" });
  r.state = "cancelled"; repSave_(d.rid, r); return out_({ ok: true, item: repView_(d.rid, r) });
}
function repUnlock_(d) {
  const r = repGetRec_(d.rid); if (!r) return out_({ ok: false, err: "not-found" });
  r.signers.forEach(function (s) { s.tries = 0; }); repSave_(d.rid, r); return out_({ ok: true, item: repView_(d.rid, r) });
}

/* ---------- לקוח ---------- */
function repFind_(t) {
  if (!/^[0-9a-f]{32}$/.test(String(t || ""))) return null;
  const v = repProps_().getProperty("RT:" + t); if (!v) return null;
  const p = v.split("|"), r = repGetRec_(p[0]); return r && r.signers[p[1]] ? { rid: p[0], r: r, i: Number(p[1]), s: r.signers[p[1]] } : null;
}
function repClientState_(x) {
  if (!x) return "not-found";
  if (x.s.signedAt) return "signed";
  const st = repState_(x.r); if (st !== "open") return st;
  return x.s.tries >= REP_TRIES ? "locked" : "ok";
}
function repOpen_(d) { // בלי שום פרט מזהה
  if (!rate_("repopen", 400)) return out_({ ok: false, err: "rate" });
  const x = repFind_(d.t), st = repClientState_(x);
  return st === "ok" ? out_({ ok: true, kindName: REP_KINDS[x.r.kind] }) : out_({ ok: false, err: st });
}
function repVt_(x, exp) { return hmac_("rvt|" + x.s.t + "|" + x.s.n + "|" + exp).slice(0, 32) + "." + exp; }
function repAuth_(d) {
  if (!rate_("repauth", 300)) return out_({ ok: false, err: "rate" });
  const x = repFind_(d.t), st = repClientState_(x); if (st !== "ok") return out_({ ok: false, err: st });
  const id = repId_(d.id);
  if (!id || !safeEq_(hmac_("rid|" + x.s.t + "|" + id), x.s.idh)) { x.s.tries++; repSave_(x.rid, x.r); return out_({ ok: false, err: x.s.tries >= REP_TRIES ? "locked" : "id-wrong", left: REP_TRIES - x.s.tries }); }
  const pdf = Utilities.base64Encode(repOrig_(x.r));
  x.s.tries = 0; x.s.n++; if (!x.s.openedAt) x.s.openedAt = new Date().toISOString(); repSave_(x.rid, x.r);
  return out_({ ok: true, vt: repVt_(x, Date.now() + REP_VT_MIN * 6e4), name: x.s.name, client: x.r.client, kind: x.r.kind, kindName: REP_KINDS[x.r.kind], pdf: pdf, sha: x.r.sha, box: x.s.box, dateBox: x.r.dateBox, sms: !!(x.r.smsBox && x.i === 0) });
}
function repSign_(d) {
  const x = repFind_(d.t), st = repClientState_(x);
  if (st === "signed") return out_({ ok: true, dup: true });                   // ניסיון חוזר אחרי ניתוק – כבר נשמר
  if (st !== "ok") return out_({ ok: false, err: st });
  const vt = String(d.vt || ""), exp = Number(vt.split(".")[1]);
  if (!exp || !safeEq_(repVt_(x, exp), vt) || exp < Date.now()) return out_({ ok: false, err: "session" });
  if (String(d.sha || "") !== x.r.sha || d.agree !== true) return out_({ ok: false, err: "schema" });
  const sig = String(d.sig || "");
  if (sig.length < 12 || sig.length > 60000 || !/^[0-9a-z. |]+$/.test(sig)) return out_({ ok: false, err: "sig" });
  const f = repFolder_().createFile(Utilities.newBlob(sig, "text/plain", "חתימה [" + x.rid.slice(0, 8) + "-" + (x.i + 1) + "].txt"));
  x.s.sig = f.getId(); x.s.signedAt = new Date().toISOString(); if (x.i === 0 && x.r.smsBox) x.r.sms = d.sms === true;
  const all = x.r.signers.every(function (s) { return s.signedAt; });
  if (all) x.r.state = "signed";
  repSave_(x.rid, x.r);                                                         // קודם נשמר, אחר כך מייל. מייל שנכשל לא מבטל חתימה
  try {
    MailApp.sendEmail({ to: OFFICE_EMAIL, subject: (all ? "נחתם ייצוג – " : "נחתם חלקית ייצוג – ") + x.r.client + " – " + REP_KINDS[x.r.kind], name: "חתימת ייצוגים",
      htmlBody: "<div dir='rtl' style='font-family:Arial'><p><b>" + esc_(x.s.name) + "</b> חתם/ה על " + esc_(REP_KINDS[x.r.kind]) + (x.r.ref ? " (אסמכתא " + esc_(x.r.ref) + ")" : "") + ".</p><p>" +
        (all ? "כל החתימות התקבלו. להפקת הטופס החתום: דף המשרד ← הלקוח ← \"הפקת טופס חתום\"." : "ממתין עוד: " + esc_(x.r.signers.filter(function (s) { return !s.signedAt; }).map(function (s) { return s.name; }).join(", "))) +
        "</p><p style='color:#666;font-size:12px'>" + esc_(repSite_()) + "</p></div>" });
  } catch (e) { x.r.mailErr = true; repSave_(x.rid, x.r); }
  return out_({ ok: true });
}
