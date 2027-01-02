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
  SpreadsheetApp.getUi().createMenu("Wakora Lab").addItem("Check for new stuff now", "syncNow").addItem("Send the invite again", "again").addItem("Remove from the waitlist", "remove").addToUi();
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
// the Members tab: everybody who made an account. It's rewritten every time, Tags, Action, Reason and Notes are yours
const MCOLS = ["No.", "Name", "Username", "Email", "Joined", "Invited by", "Last opened", "Days used", "This week", "Streak", "Status", "Tags", "Action", "Reason (they see this)", "Notes"];
const ACTS = ["Suspend 1 day", "Suspend 3 days", "Suspend 7 days", "Suspend 30 days", "Suspend until I lift it", "Lift suspension", "Delete forever"];
const TAGS = ["Tester", "OG", "VIP", "Day one"];
function day_(s) { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s || ""); return m ? new Date(+m[1], m[2] - 1, +m[3]) : ""; }
function members_(l) {
  const ss = SpreadsheetApp.getActive(), W = MCOLS.length; let sh = ss.getSheetByName("Members");
  if (!sh) { sh = ss.insertSheet("Members", 1); sh.setFrozenRows(1); sh.getRange(1, 1, 1, W).setValues([MCOLS]).setFontWeight("bold").setBackground("#121412").setFontColor("#c6f432").setVerticalAlignment("middle"); sh.setRowHeight(1, 34); [50, 150, 130, 230, 140, 130, 110, 90, 90, 70, 210, 130, 200, 220, 260].forEach((w, i) => sh.setColumnWidth(i + 1, w)); ss.setActiveSheet(sheet_()); }
  if (sh.getRange(1, 12).getValue() === "Action") { sh.insertColumnBefore(12); sh.getRange(1, 1, 1, W).setValues([MCOLS]); sh.setColumnWidth(12, 130); }
  const n = Math.max(0, sh.getLastRow() - 1), mine = {}; if (n) sh.getRange(2, 1, n, W).getValues().forEach(r => { if (r[0] !== "") mine[r[0]] = { old: /^Suspended/.test(r[W - 5]), a: r[W - 3], why: r[W - 2], n: r[W - 1] }; });
  const say = x => x.mod === "banned" ? "Suspended" + (x.until ? " until " + Utilities.formatDate(new Date(x.until), ss.getSpreadsheetTimeZone(), "MMM d, h:mm a") : "") : x.mod === "timeout" ? "Timeout, can't post" : x.mod === "suspended" ? "Suspended from social" : !x.setup ? "Never finished setup" : !x.days ? "Hasn't used it yet" : x.week >= 3 ? "Using it" : x.week ? "Here sometimes" : "Went quiet";
  const v = l.map(x => [x.no, safe_(x.name), x.username ? "@" + x.username : "", safe_(x.email), new Date(x.at), safe_(x.by || (x.no === 1 ? "" : "Code")), day_(x.seen), x.days, x.week, x.streak || 0, say(x), (x.tags || []).join(", "), ...(o => [o.a, x.mod === "banned" ? x.why : o.old ? "" : o.why, o.n])(mine[x.no] || {}).map(safe_)].map((c, i) => i === 2 ? safe_(c) : c));
  if (sh.getMaxRows() < v.length + 1) sh.insertRowsAfter(sh.getMaxRows(), v.length + 1 - sh.getMaxRows());
  if (v.length) { sh.getRange(2, 1, v.length, W).setValues(v); sh.getRange(2, 5, v.length, 1).setNumberFormat("mmm d, h:mm am/pm"); sh.getRange(2, 7, v.length, 1).setNumberFormat("mmm d"); sh.getRange(2, W - 3, v.length, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(TAGS, true).setAllowInvalid(true).build()); sh.getRange(2, W - 2, v.length, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(ACTS, true).setAllowInvalid(true).build()); }
  if (n > v.length) sh.getRange(v.length + 2, 1, n - v.length, W).clearContent();
}
// the Action column: suspend, lift, delete. You can also type your own time, like "Suspend 12 hours"
function acted_(e) {
  const sh = e.range.getSheet(), W = MCOLS.length, c = W - 2, r = e.range.getRow(); if (r < 2) return;
  const one = e.range.getLastRow() === r && e.range.getLastColumn() === e.range.getColumn();
  if (one && e.range.getColumn() === c + 1) return rewhy_(sh, r, c);
  if (one && e.range.getColumn() === c - 1) return tag_(sh, r, c);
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
  const ss = SpreadsheetApp.getActive(); locked_(() => { const v = sh.getRange(r, 1, 1, MCOLS.length).getValues()[0]; if (!v[0] || !/^Suspended( until|$)/.test(v[c - 3])) return;
    try { members_(call_({ do: "act", act: "why", no: v[0], email: v[3], why: v[c] }).members); ss.toast("They'll see the new reason.", "Wakora Lab", 5); } catch (err) { ss.toast(err.message, "The reason didn't save", 10); } });
}
// Tags show next to their name in the app. Two at most, split with a comma. Empty the cell to take them off
function tag_(sh, r, c) {
  const ss = SpreadsheetApp.getActive(); locked_(() => { const v = sh.getRange(r, 1, 1, MCOLS.length).getValues()[0]; if (!v[0]) return;
    try { members_(call_({ do: "act", act: "tag", no: v[0], email: v[3], why: String(v[c - 2]) }).members); ss.toast("Tags saved. They see it next time the app loads.", "Wakora Lab", 5); } catch (err) { ss.toast(err.message, "The tag didn't save", 10); } });
}
// Reports tab: everything that needs a look. Pick an action and the row goes away
const RCOLS = ["ID", "When", "What happened", "Who", "What it says", "Why", "Reported by", "Look", "Action"], RACT = { "It's fine, clear it": "clear", "Delete it": "del", "Warn them": "warn", "Timeout 24 hours": "timeout" };
function tab_(name, cols, widths) {
  const ss = SpreadsheetApp.getActive(); let sh = ss.getSheetByName(name); if (sh) return sh;
  const was = ss.getActiveSheet(); sh = ss.insertSheet(name, ss.getSheets().length); sh.setFrozenRows(1); sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight("bold").setBackground("#121412").setFontColor("#c6f432").setVerticalAlignment("middle"); sh.setRowHeight(1, 34); widths.forEach((w, i) => sh.setColumnWidth(i + 1, w)); if (was) ss.setActiveSheet(was); return sh;
}
function reports_(l) {
  const sh = tab_("Reports", RCOLS, [70, 140, 170, 130, 380, 220, 130, 90, 190]), W = RCOLS.length, n = Math.max(0, sh.getLastRow() - 1);
  const say = x => x.body || (x.att ? (/^gif:/.test(x.att) ? "A GIF" : "A sticker") : x.mtype ? "A " + x.mtype + " with no words" : "Their profile");
  const v = l.map(x => [x.id, new Date(x.at), x.kind, x.who ? safe_("@" + x.who) : "", safe_(say(x)), safe_(x.why), x.by ? safe_("@" + x.by) : "", x.link ? '=HYPERLINK("' + String(x.link).replace(/"/g, "") + '","Open it")' : "", ""]);
  if (n) sh.getRange(2, 1, n, W).clearContent().clearDataValidations();
  if (!v.length) { sh.getRange(2, 3).setValue("Nothing to look at."); return; }
  if (sh.getMaxRows() < v.length + 1) sh.insertRowsAfter(sh.getMaxRows(), v.length + 1 - sh.getMaxRows());
  sh.getRange(2, 1, v.length, W).setValues(v); sh.getRange(2, 2, v.length, 1).setNumberFormat("mmm d, h:mm am/pm"); sh.getRange(2, 5, v.length, 2).setWrap(true);
  sh.getRange(2, W, v.length, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(Object.keys(RACT), true).setAllowInvalid(true).build());
}
function handled_(e) {
  const sh = e.range.getSheet(), W = RCOLS.length, r = e.range.getRow(); if (r < 2 || e.range.getColumn() > W || e.range.getLastColumn() < W) return; const ss = SpreadsheetApp.getActive();
  if (e.range.getNumRows() > 1) { sh.getRange(r, W, e.range.getNumRows(), 1).clearContent(); ss.toast("One at a time.", "Nothing happened", 8); return; }
  locked_(() => { const v = sh.getRange(r, 1, 1, W).getValues()[0], act = RACT[v[W - 1]], cell = sh.getRange(r, W); if (!v[0] || !v[W - 1]) return; if (!act) { cell.setValue(""); ss.toast("Pick one from the list.", "Wakora Lab", 6); return; }
    cell.setValue("Working on it..."); SpreadsheetApp.flush();
    try { reports_(call_({ do: "rep", ref: v[0], act }).reports); ss.toast("Done.", "Wakora Lab", 5); } catch (err) { cell.setValue("Didn't work: " + err.message); } });
}
// Numbers tab: what the app costs, where people quit and who comes back
function nums_(d) {
  const sh = tab_("Numbers", ["What", "Number", "What it means"], [300, 130, 430]), usd = x => "$" + Number(x || 0).toFixed(2), pc = (a, b) => b ? Math.round(a / b * 100) + "% (" + a + " of " + b + ")" : "Too early", S = (d.steps || {}).steps || {}, a = d.ai || {}, t = d.stay || {}, v = [];
  const head = x => v.push([x, "", ""]), row = (x, y, z) => v.push([safe_(x), typeof y === "number" ? y : safe_(y), safe_(z || "")]);
  head("WHO STAYS"); row("Opened it in the last 7 days", (t.week || 0) + " of " + (t.all || 0), "Not counting you"); row("Back the next day or two", pc(t.d1, t.d1_of)); row("Still here on day 7", pc(t.d7, t.d7_of), "Goal: 40%. Under 10 people this number swings a lot");
  head("WHERE PEOPLE QUIT (last 30 days)"); [["open", "Opened an invite link"], ["code", "Code went through"], ["account", "Made an account"], ["setup", "Finished setup"], ["circle", "Landed in a circle"], ["locked", "Locked in their first day"]].forEach(x => row(x[1], Number(S[x[0]] || 0))); row("Waiting on the waitlist", Number((d.steps || {}).waiting || 0));
  head("AI COST"); row("Today", usd(a.today)); row("This month", usd(a.month), (a.users || 0) + " people used it"); row("All time", usd(a.total)); (a.kinds || []).slice(0, 12).forEach(k => row("  " + k.kind, usd(k.usd), k.calls + " times this month"));
  head("WHO BRINGS PEOPLE"); (t.top || []).forEach(x => row(x.name || x.username, x.n + " joined", x.ok + " stayed" + (x.amb ? ", ambassador" : ""))); if (!(t.top || []).length) row("Nobody yet", "");
  const n = Math.max(0, sh.getLastRow() - 1); if (n) sh.getRange(2, 1, n, 3).clearContent().setFontWeight("normal"); sh.getRange(2, 1, v.length, 3).setValues(v); v.forEach((x, i) => { if (!x[1] && !x[2]) sh.getRange(i + 2, 1).setFontWeight("bold"); });
}
// only writes a tab when something changed (or once an hour), so the 5 minute check stays quick
function fresh_(k, x, all) { const p = PropertiesService.getScriptProperties(), h = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(x, (q, y) => q === "link" ? undefined : y) + new Date().toISOString().slice(0, 13))); if (!all && p.getProperty("h_" + k) === h) return false; p.setProperty("h_" + k, h); return true; }
// a deleted member leaves the Waitlist tab too
function drop_(email) { const sh = sheet_(), m = cols_(sh), n = sh.getLastRow() - 1; if (n < 1) return; const l = sh.getRange(2, m["Email"], n, 1).getValues(); for (let i = n - 1; i >= 0; i--) if (String(l[i][0]).toLowerCase() === String(email).toLowerCase()) sh.deleteRow(i + 2); }
function locked_(f) { const l = LockService.getScriptLock(); l.waitLock(60000); try { return f(); } finally { l.releaseLock(); } }
function sync(e) { const all = !(e && e.triggerUid); locked_(() => { const w = call_({ do: "list" }), m = call_({ do: "members" }).members, d = call_({ do: "admin" });
  if (fresh_("w", w, all)) fill_(w); if (fresh_("m", m, all)) members_(m); if (fresh_("r", d.reports, all)) reports_(d.reports); if (fresh_("n", d.nums, all)) nums_(d.nums); }); }
function syncNow() { sync(); }
// ticking "Let in" sends the invite
function ticked(e) {
  const sh = e.range.getSheet(); if (sh.getName() === "Members") return acted_(e); if (sh.getName() === "Reports") return handled_(e); if (sh.getName() !== "Waitlist") return; const m = cols_(sh), r0 = Math.max(2, e.range.getRow()), r1 = e.range.getLastRow();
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
