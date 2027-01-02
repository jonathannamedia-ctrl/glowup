/** @OnlyCurrentDoc */
// Wakora Lab waitlist. Paste all of this into Extensions > Apps Script, press Save, then Run.
const SETUP = "__SETUP__";
const SERVER = "https://zwjfgzvulmthyqhzwsaq.supabase.co/functions/v1/push";
const APIKEY = "sb_publishable_OQ5VmFISx8PwmcukAT3ybA_6s1EP9Rv";
const COLS = ["Let in", "Name", "Email", "Phone", "Bringing", "Texts OK", "Signed up", "Status", "Problem", "Invite link", "Notes", "ID"];
const BRING = { me: "Just them", "2-3": "2 to 3 friends", "4-5": "4 to 5 friends", "6+": "6 or more" };

function setup() {
  const props = PropertiesService.getScriptProperties(), ss = SpreadsheetApp.getActive();
  if (!props.getProperty("KEY")) props.setProperty("KEY", Utilities.getUuid() + Utilities.getUuid());
  call_({ do: "pair", setup: SETUP });
  let sh = ss.getSheetByName("Waitlist") || ss.insertSheet("Waitlist", 0);
  if (!sh.getRange(1, 1).getValue()) sh.getRange(1, 1, 1, COLS.length).setValues([COLS]);
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("sync").timeBased().everyMinutes(5).create();
  ScriptApp.newTrigger("ticked").forSpreadsheet(ss).onEdit().create();
  onOpen(); sync(); ss.toast("Connected. New signups show up every 5 minutes.", "Wakora Lab", 10);
}
function onOpen() {
  SpreadsheetApp.getUi().createMenu("Wakora Lab").addItem("Check for new signups now", "sync").addItem("Send the invite again", "again").addItem("Remove from the waitlist", "remove").addToUi();
}
function call_(body) {
  body.action = "sheet"; body.key = PropertiesService.getScriptProperties().getProperty("KEY");
  const r = UrlFetchApp.fetch(SERVER, { method: "post", contentType: "application/json", headers: { apikey: APIKEY }, payload: JSON.stringify(body), muteHttpExceptions: true });
  let d; try { d = JSON.parse(r.getContentText()); } catch (e) { d = { error: "The server didn't answer. Try again in a minute." }; }
  if (d.error || r.getResponseCode() >= 400) throw new Error(d.error || "That didn't go through.");
  return d;
}
function sheet_() { return SpreadsheetApp.getActive().getSheetByName("Waitlist"); }
function cols_(sh) { const h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0], m = {}; COLS.forEach(c => { const i = h.indexOf(c); if (i < 0) throw new Error('The column "' + c + '" is missing. Put it back in row 1.'); m[c] = i + 1; }); return m; }
// text people typed can't turn into a formula
function safe_(v) { v = String(v == null ? "" : v); return /^[=+\-@\t\r']/.test(v) ? "'" + v : v; }
function phone_(p) { const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(p || ""); return m ? "(" + m[1] + ") " + m[2] + "-" + m[3] : safe_(p); }
function row_(x) { return { "Name": safe_(x.name), "Email": safe_(x.email), "Phone": phone_(x.phone), "Bringing": BRING[x.friends] || "", "Texts OK": x.sms ? "Yes" : "No", "Signed up": new Date(x.at), "Status": x.status, "Problem": x.note || "", "Invite link": x.link || "" }; }
function fill_(d) {
  const sh = sheet_(), m = cols_(sh), n = Math.max(0, sh.getLastRow() - 1), ids = n ? sh.getRange(2, m["ID"], n, 1).getValues().map(r => Number(r[0])) : [], by = {}; d.rows.forEach(x => by[x.id] = x);
  if (n) Object.keys(row_({ at: 0 })).forEach(c => { const rg = sh.getRange(2, m[c], n, 1), v = rg.getValues(); rg.setValues(v.map((r, i) => [by[ids[i]] ? row_(by[ids[i]])[c] : r[0] instanceof Date ? r[0] : safe_(r[0])])); });
  const add = d.rows.filter(x => ids.indexOf(x.id) < 0); if (!add.length) return;
  if (sh.getMaxRows() < n + 1 + add.length) sh.insertRowsAfter(sh.getMaxRows(), add.length);
  sh.getRange(n + 2, 1, add.length, sh.getLastColumn()).setValues(add.map(x => { const o = row_(x), a = Array(sh.getLastColumn()).fill(""); Object.keys(o).forEach(c => a[m[c] - 1] = o[c]); a[m["ID"] - 1] = x.id; a[m["Let in"] - 1] = x.status !== "Waiting"; return a; }));
  sh.getRange(n + 2, m["Let in"], add.length, 1).insertCheckboxes(); sh.getRange(n + 2, m["Signed up"], add.length, 1).setNumberFormat("mmm d, h:mm am/pm");
}
// the Members tab: everybody who made an account. It's rewritten every time, only Action, Reason and Notes are yours
const MCOLS = ["No.", "Name", "Username", "Email", "Joined", "Invited by", "Last opened", "Days used", "This week", "Streak", "Status", "Action", "Reason (they see this)", "Notes"];
const ACTS = ["Suspend 1 day", "Suspend 3 days", "Suspend 7 days", "Suspend 30 days", "Suspend until I lift it", "Lift suspension", "Delete forever"];
function day_(s) { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s || ""); return m ? new Date(+m[1], m[2] - 1, +m[3]) : ""; }
function members_(l) {
  const ss = SpreadsheetApp.getActive(), W = MCOLS.length; let sh = ss.getSheetByName("Members");
  if (!sh) { sh = ss.insertSheet("Members", 1); sh.setFrozenRows(1); sh.getRange(1, 1, 1, W).setValues([MCOLS]).setFontWeight("bold").setBackground("#121412").setFontColor("#c6f432").setVerticalAlignment("middle"); sh.setRowHeight(1, 34); [50, 150, 130, 230, 140, 130, 110, 90, 90, 70, 210, 200, 220, 260].forEach((w, i) => sh.setColumnWidth(i + 1, w)); ss.setActiveSheet(sheet_()); }
  const n = Math.max(0, sh.getLastRow() - 1), mine = {}; if (n) sh.getRange(2, 1, n, W).getValues().forEach(r => { if (r[0] !== "") mine[r[0]] = { old: /^Suspended/.test(r[W - 4]), a: r[W - 3], why: r[W - 2], n: r[W - 1] }; });
  const say = x => x.mod === "banned" ? "Suspended" + (x.until ? " until " + Utilities.formatDate(new Date(x.until), ss.getSpreadsheetTimeZone(), "MMM d, h:mm a") : "") : x.mod === "timeout" ? "Timeout, can't post" : x.mod === "suspended" ? "Suspended from social" : !x.setup ? "Never finished setup" : !x.days ? "Hasn't used it yet" : x.week >= 3 ? "Using it" : x.week ? "Here sometimes" : "Went quiet";
  const v = l.map(x => [x.no, safe_(x.name), x.username ? "@" + x.username : "", safe_(x.email), new Date(x.at), safe_(x.by || (x.no === 1 ? "" : "Code")), day_(x.seen), x.days, x.week, x.streak || 0, say(x), ...(o => [o.a, x.mod === "banned" ? x.why : o.old ? "" : o.why, o.n])(mine[x.no] || {}).map(safe_)].map((c, i) => i === 2 ? safe_(c) : c));
  if (sh.getMaxRows() < v.length + 1) sh.insertRowsAfter(sh.getMaxRows(), v.length + 1 - sh.getMaxRows());
  if (v.length) { sh.getRange(2, 1, v.length, W).setValues(v); sh.getRange(2, 5, v.length, 1).setNumberFormat("mmm d, h:mm am/pm"); sh.getRange(2, 7, v.length, 1).setNumberFormat("mmm d"); sh.getRange(2, W - 2, v.length, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(ACTS, true).setAllowInvalid(true).build()); }
  if (n > v.length) sh.getRange(v.length + 2, 1, n - v.length, W).clearContent();
}
// the Action column: suspend, lift, delete. You can also type your own time, like "Suspend 12 hours"
function acted_(e) {
  const sh = e.range.getSheet(), W = MCOLS.length, c = W - 2, r = e.range.getRow(); if (r < 2) return;
  if (e.range.getColumn() === c + 1 && e.range.getLastRow() === r && e.range.getLastColumn() === c + 1) return rewhy_(sh, r, c);
  if (e.range.getColumn() > c || e.range.getLastColumn() < c) return;
  const ss = SpreadsheetApp.getActive(), cell = sh.getRange(r, c);
  if (e.range.getNumRows() > 1 || e.range.getNumColumns() > 1) { sh.getRange(r, c, e.range.getNumRows(), 1).clearContent(); ss.toast("One person at a time.", "Nothing happened", 8); return; }
  locked_(() => {
    const v = sh.getRange(r, 1, 1, W).getValues()[0], t = String(v[c - 1]).trim(), no = v[0], who = v[2] || v[3]; if (!t || !no) return;
    const say = (m) => { cell.setValue(m); SpreadsheetApp.flush(); };
    let act = "", hours = null, m;
    if (/^lift/i.test(t)) act = "lift";
    else if (/^suspend/i.test(t)) { act = "suspend"; if ((m = /^suspend (\d+(?:\.\d+)?) ?(hour|day|week|month)s?$/i.exec(t))) hours = m[1] * { hour: 1, day: 24, week: 168, month: 720 }[m[2].toLowerCase()]; else if (!/^suspend until i lift it$/i.test(t)) return say("Say it like: Suspend 5 days"); }
    else if (/^delete forever$/i.test(t)) return say("Sure? Write why in Reason, then type here: delete " + who);
    else if (t.toLowerCase() === ("delete " + who).toLowerCase()) act = "delete";
    else return /^sure\?|^didn't work|^say it like/i.test(t) ? undefined : say(/^delete/i.test(t) ? "That name didn't match. Type: delete " + who : "Pick one from the list");
    say("Working on it...");
    try { const d = call_({ do: "act", act, no, email: v[3], hours, why: v[c] }); sh.getRange(r, c, 1, 2).clearContent(); members_(d.members);
      if (act === "delete") try { drop_(v[3]); } catch (x) {} ss.toast(act === "delete" ? who + " is gone, with all their data." : act === "lift" ? who + " is back in." : who + " is suspended.", "Wakora Lab", 8); }
    catch (err) { say("Didn't work: " + err.message); }
  });
}
// a new reason for someone who's suspended already shows up in their app right away
function rewhy_(sh, r, c) {
  const ss = SpreadsheetApp.getActive(); locked_(() => { const v = sh.getRange(r, 1, 1, MCOLS.length).getValues()[0]; if (!v[0] || !/^Suspended( until|$)/.test(v[c - 2])) return;
    try { members_(call_({ do: "act", act: "why", no: v[0], email: v[3], why: v[c] }).members); ss.toast("They'll see the new reason.", "Wakora Lab", 5); } catch (err) { ss.toast(err.message, "The reason didn't save", 10); } });
}
// a deleted member leaves the Waitlist tab too
function drop_(email) { const sh = sheet_(), m = cols_(sh), n = sh.getLastRow() - 1; if (n < 1) return; const l = sh.getRange(2, m["Email"], n, 1).getValues(); for (let i = n - 1; i >= 0; i--) if (String(l[i][0]).toLowerCase() === String(email).toLowerCase()) sh.deleteRow(i + 2); }
function locked_(f) { const l = LockService.getScriptLock(); l.waitLock(60000); try { return f(); } finally { l.releaseLock(); } }
function sync() { locked_(() => { fill_(call_({ do: "list" })); members_(call_({ do: "members" }).members); }); }
// ticking "Let in" sends the invite
function ticked(e) {
  const sh = e.range.getSheet(); if (sh.getName() === "Members") return acted_(e); if (sh.getName() !== "Waitlist") return; const m = cols_(sh), r0 = Math.max(2, e.range.getRow()), r1 = e.range.getLastRow();
  if (r1 < r0 || e.range.getColumn() > m["Let in"] || e.range.getLastColumn() < m["Let in"]) return;
  const v = sh.getRange(r0, 1, r1 - r0 + 1, sh.getLastColumn()).getValues(), go = []; v.forEach((r, i) => { if (r[m["Let in"] - 1] === true && r[m["ID"] - 1] && /^(Waiting|Not sent)/.test(r[m["Status"] - 1])) go.push(i); }); if (!go.length) return;
  const ss = SpreadsheetApp.getActive(), undo = l => l.forEach(i => sh.getRange(r0 + i, m["Let in"]).setValue(false));
  if (go.length > 50) { undo(go); ss.toast("50 at a time, please.", "Wakora Lab"); return; }
  try { locked_(() => { const d = call_({ do: "invite", ids: go.map(i => v[i][m["ID"] - 1]) }); fill_(d); ss.toast(d.email || d.sms ? "Done. Check the Status column." : "Invite links are ready. Email and texts aren't set up yet, so send the link yourself.", "Wakora Lab", 8); }); }
  catch (err) { undo(go); ss.toast(err.message, "Nothing was sent", 10); }
}
function picked_() { const sh = sheet_(), g = SpreadsheetApp.getActiveRange(); if (!g || g.getSheet().getName() !== "Waitlist") return []; const m = cols_(sh), a = Math.max(2, g.getRow()), b = Math.min(sh.getLastRow(), g.getLastRow()); if (b < a) return []; return sh.getRange(a, 1, b - a + 1, sh.getLastColumn()).getValues().map((r, i) => ({ row: a + i, id: r[m["ID"] - 1], email: r[m["Email"] - 1], status: r[m["Status"] - 1] })).filter(x => x.id); }
function sure_(t) { const ui = SpreadsheetApp.getUi(); return ui.alert("Wakora Lab", t, ui.ButtonSet.OK_CANCEL) === ui.Button.OK; }
function again() { const l = picked_().filter(x => /^(Text|Email|Not sent)/.test(x.status)); if (!l.length) { SpreadsheetApp.getUi().alert("Click on someone you already let in, then try again."); return; } if (sure_("Send the invite again to " + l.map(x => x.email).join(", ") + "?")) locked_(() => fill_(call_({ do: "invite", again: true, ids: l.map(x => x.id) }))); }
function remove() { const l = picked_(); if (!l.length) { SpreadsheetApp.getUi().alert("Click on the person first, then try again."); return; } if (sure_("Delete " + l.map(x => x.email).join(", ") + " for good? An invite they haven't used stops working.")) locked_(() => { call_({ do: "remove", ids: l.map(x => x.id) }); const sh = sheet_(); l.map(x => x.row).sort((a, b) => b - a).forEach(r => sh.deleteRow(r)); }); }
