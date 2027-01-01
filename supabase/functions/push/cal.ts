// Calendar: reminders, bringing in Google / Apple / Outlook calendars by private link, and the link that shows Wakora events in those calendars.
import ICAL from "npm:ical.js@2";
// deno-lint-ignore no-explicit-any
type DB = any;
type Ev = { id: string; user_id: string; kind: string; title: string; day: string; start_min: number | null; end_min: number | null; repeat: string; until: string | null; remind: number | null; place: string | null; note: string | null; done_days: string[]; skip: string[] };
const D = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5;
const S = (n: number) => new Date(n * 864e5).toISOString().slice(0, 10);

// does this event land on that day? Same rules as the app (calOn in app.js)
export function occurs(e: Pick<Ev, "day" | "repeat" | "until" | "skip">, d: string): boolean {
  if (d < e.day || (e.until && d > e.until) || (e.skip ?? []).includes(d)) return false;
  if (d === e.day) return true;
  const n = D(d) - D(e.day), wd = new Date(d + "T00:00:00Z").getUTCDay(), last = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0)).getUTCDate(), dd = +d.slice(8), want = Math.min(+e.day.slice(8), last);
  switch (e.repeat) { case "daily": return true; case "weekdays": return wd > 0 && wd < 6; case "weekly": return n % 7 === 0; case "biweekly": return n % 14 === 0;
    case "monthly": return dd === want; case "yearly": return d.slice(5, 7) === e.day.slice(5, 7) && dd === want; default: return false; } }
export function local(tz: string, at = Date.now()) { const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(at)); const g = (k: string) => f.find((x) => x.type === k)!.value; return { d: `${g("year")}-${g("month")}-${g("day")}`, m: +g("hour") * 60 + +g("minute") }; }
export const clock = (m: number) => `${(Math.floor(m / 60) + 11) % 12 + 1}:${String(m % 60).padStart(2, "0")} ${m < 720 ? "AM" : "PM"}`;
// which reminders came due in the last 10 minutes? All-day things count as 9 AM
export function dueNow(e: Ev, now: { d: string; m: number }): string | null {
  if (e.remind == null) return null; const t = D(now.d) * 1440 + now.m;
  for (let k = 0; k <= Math.ceil((e.remind + 540) / 1440) + 1; k++) { const d = S(D(now.d) + k), at = D(d) * 1440 + (e.start_min ?? 540) - e.remind; if (at <= t && at > t - 10 && occurs(e, d) && !(e.done_days ?? []).includes(d)) return d; }
  return null; }
export async function calDue(admin: DB, once: (a: DB, k: string) => Promise<boolean>, sendTo: DB, APP: string) {
  const { data: subs } = await admin.from("push_subs").select("user_id,tz"), tz = new Map<string, string>(); for (const s of subs ?? []) if (!tz.has(s.user_id)) tz.set(s.user_id, s.tz || "America/Los_Angeles");
  let sent = 0, from = 0; const ids = [...tz.keys()]; if (!ids.length) return 0; const y = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
  for (;;) { const { data, error } = await admin.from("cal_events").select("*").not("remind", "is", null).in("user_id", ids).or(`repeat.neq.none,day.gte.${y}`).order("id").range(from, from + 999); if (error) throw error;
    for (const e of (data ?? []) as Ev[]) { try { const now = local(tz.get(e.user_id)!), d = dueNow(e, now); if (!d || !await once(admin, `cal:${e.id}:${d}:${e.start_min ?? "x"}`)) continue;
        const when = d === now.d ? (e.start_min == null ? "Today" : e.remind ? "At " + clock(e.start_min) : "Now") : (D(d) - D(now.d) === 1 ? "Tomorrow" : new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" })) + (e.start_min == null ? "" : " at " + clock(e.start_min));
        sent += await sendTo(admin, [e.user_id], "calendar", { title: e.title, body: when + (e.place ? " · " + e.place : ""), tag: "cal-" + e.id, url: APP + "#cal=" + d }); } catch (er) { console.error("cal", String(er)); } }
    if ((data ?? []).length < 1000) break; from += 1000; }
  return sent; }

// ---------- routine reminders ----------
// A routine item can carry at (minutes after midnight) and rem (minutes before it). The app's day turns at 4 AM, so 1 AM belongs to the night before
type Hab = { id: string; text?: string; at?: number; rem?: number; days?: number[] };
export function habDue(h: Hab, now: { d: string; m: number }): string | null {
  if (!Number.isInteger(h.at) || !Number.isInteger(h.rem) || h.at! < 0 || h.at! > 1439 || h.rem! < 0 || h.rem! > 1440) return null; const t = D(now.d) * 1440 + now.m;
  for (const k of [-1, 0, 1, 2]) { const d = S(D(now.d) + k), at = D(d) * 1440 + h.at! + (h.at! < 240 ? 1440 : 0) - h.rem!; if (at <= t && at > t - 10 && (!h.days?.length || h.days.includes(new Date(d + "T00:00:00Z").getUTCDay()))) return d; }
  return null; }
export async function routineDue(admin: DB, once: (a: DB, k: string) => Promise<boolean>, sendTo: DB, APP: string) {
  const { data: subs } = await admin.from("push_subs").select("user_id,tz"), tz = new Map<string, string>(); for (const s of subs ?? []) if (!tz.has(s.user_id)) tz.set(s.user_id, s.tz || "America/Los_Angeles");
  const ids = [...tz.keys()]; let sent = 0;
  for (let i = 0; i < ids.length; i += 100) { const { data, error } = await admin.from("profiles").select("id,habits:plan->habits").in("id", ids.slice(i, i + 100)); if (error) throw error;
    for (const p of data ?? []) { try { const now = local(tz.get(p.id)!), hit = (Array.isArray(p.habits) ? p.habits as Hab[] : []).map((h) => ({ h, d: habDue(h, now) })).filter((x) => x.d); if (!hit.length) continue;
        const { data: rows } = await admin.from("days").select("day,data").eq("user_id", p.id).in("day", [...new Set(hit.map((x) => x.d))]), done = new Map((rows ?? []).map((r: DB) => [r.day, r.data ?? {}]));
        const go: Hab[] = []; for (const { h, d } of hit) if (!(done.get(d) as DB)?.[h.id] && await once(admin, `rt:${p.id}:${h.id}:${d}:${h.at}`)) go.push(h);
        if (!go.length) continue; const at = (h: Hab) => (h.rem ? "At " : "It's ") + clock(h.at!), nm = (h: Hab) => String(h.text ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || "Your routine";
        // several at once come as one buzz
        const note = go.length === 1 ? { title: nm(go[0]), body: at(go[0]) + ". Check it off when it's done." } : { title: `${go.length} things coming up`, body: go.map(nm).join(", ").slice(0, 180) };
        sent += await sendTo(admin, [p.id], "routine", { ...note, tag: "rt-" + (go.length === 1 ? go[0].id : "many"), url: APP }); } catch (er) { console.error("routine", String(er)); } } }
  return sent; }

// ---------- to-dos with a time ----------
// due in the last 10 minutes, on the day it's meant for. One that carried over doesn't buzz again. Before 4 AM belongs to the night before
export function todoHit(x: { day: string; at: number }, now: { d: string; m: number }) { const t = D(now.d) * 1440 + now.m, at = D(x.day) * 1440 + x.at + (x.at < 240 ? 1440 : 0); return at <= t && at > t - 10; }
export async function todoDue(admin: DB, once: (a: DB, k: string) => Promise<boolean>, sendTo: DB, APP: string) {
  const near = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10); let sent = 0;
  const { data, error } = await admin.from("todos").select("id,user_id,t,day,at").not("at", "is", null).is("done_at", null).gte("day", near(-2)).lte("day", near(1)).limit(2000); if (error) throw error; if (!data?.length) return 0;
  const { data: subs } = await admin.from("push_subs").select("user_id,tz").in("user_id", [...new Set(data.map((x: DB) => x.user_id))]), tz = new Map<string, string>(); for (const s of subs ?? []) if (!tz.has(s.user_id)) tz.set(s.user_id, s.tz || "America/Los_Angeles");
  for (const x of data) { try { const z = tz.get(x.user_id); if (!z || !todoHit(x, local(z)) || !await once(admin, `td:${x.id}:${x.day}:${x.at}`)) continue;
    sent += await sendTo(admin, [x.user_id], "todos", { title: String(x.t).slice(0, 90), body: `It's ${clock(x.at)}. You said you'd do this now.`, tag: "td-" + x.id.slice(0, 20), url: APP + "#todo" }); } catch (er) { console.error("todo", String(er)); } }
  return sent; }

// ---------- bringing calendars in ----------
const HOSTS: [RegExp, string][] = [[/^calendar\.google\.com$/, "google"], [/^(p\d+-)?(caldav|calendars|calendarws)\.icloud\.com$/, "apple"], [/^outlook\.(office365|office|live)\.com$/, "outlook"]];
export function feedUrl(raw: string): { url: string; kind: string } | null {
  let u: URL; try { u = new URL(String(raw).trim().replace(/^webcals?:\/\//i, "https://")); } catch { return null; }
  if (u.protocol !== "https:" || u.port || u.username || u.password || u.href.length > 600) return null;
  const h = HOSTS.find(([r]) => r.test(u.hostname.toLowerCase())); if (!h) return null;
  if (h[1] === "google" && !/\/calendar\/ical\/.+\.ics$/.test(u.pathname)) return null;
  return { url: u.href, kind: h[1] }; }
async function pull(url: string) { let at = url;
  for (let i = 0; i < 4; i++) { const r = await fetch(at, { redirect: "manual", signal: AbortSignal.timeout(20_000), headers: { "User-Agent": "WakoraLab-Calendar/1.0", Accept: "text/calendar" } });
    if (r.status >= 300 && r.status < 400) { const n = feedUrl(new URL(r.headers.get("location") ?? "", at).href); if (!n) throw new Error("BAD"); at = n.url; continue; }
    if (!r.ok) throw new Error(r.status === 404 || r.status === 403 || r.status === 401 ? "GONE" : "DOWN");
    const rd = r.body!.getReader(), parts: Uint8Array[] = []; let n = 0; for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > 8e6) { await rd.cancel(); throw new Error("BIG"); } parts.push(value); }
    const all = new Uint8Array(n); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; } const t = new TextDecoder().decode(all); if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(t)) throw new Error("NOTCAL"); return t; }
  throw new Error("BAD"); }
type Occ = { title: string; day: string; end_day: string | null; start_min: number | null; end_min: number | null; place: string | null };
export function readIcs(text: string, tz: string, from: string, to: string): { name: string; rows: Occ[] } {
  const cal = new ICAL.Component(ICAL.parse(text)); ICAL.TimezoneService.reset();
  for (const z of cal.getAllSubcomponents("vtimezone")) { const t = new ICAL.Timezone(z); if (t.tzid) ICAL.TimezoneService.register(t); }
  const all = cal.getAllSubcomponents("vevent"), ex = new Map<string, DB[]>(), out: Occ[] = [];
  const stop = (c: DB) => String(c.getFirstPropertyValue("status") ?? "").toUpperCase() === "CANCELLED";
  for (const c of all) if (c.hasProperty("recurrence-id")) { const u = String(c.getFirstPropertyValue("uid")); ex.set(u, [...(ex.get(u) ?? []), c]); }
  // a time with no zone, or a zone the file doesn't describe, is read as the wall clock it says
  const wall = (t: DB) => { const z = t.zone; if (z && z.tzid !== "floating" && (z === ICAL.Timezone.utcTimezone || z.component)) return local(tz, t.toUnixTime() * 1000); return { d: `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`, m: t.hour * 60 + t.minute }; };
  const add = (title: string, a: DB, b: DB, place: string) => { let day: string, end: string, sm: number | null = null, em: number | null = null;
    if (a.isDate) { day = wall(a).d; end = b ? S(D(wall(b).d) - 1) : day; if (end < day) end = day; } else { const x = wall(a), y = b ? wall(b) : x; day = x.d; sm = x.m; end = y.d; em = y.m; if (end > day && em === 0) { end = S(D(end) - 1); em = 1439; } }
    if (end < from || day > to) return; out.push({ title: (title || "Busy").slice(0, 160), day, end_day: end > day ? end : null, start_min: sm, end_min: em, place: place ? place.slice(0, 160) : null }); };
  const past = ICAL.Time.fromDateString(from), limit = ICAL.Time.fromDateString(to); past.day -= 40;
  for (const c of all) { if (out.length > 4000) break; if (c.hasProperty("recurrence-id") || stop(c) || !c.hasProperty("dtstart")) continue;
    try { const e = new ICAL.Event(c, { strictExceptions: false, exceptions: ex.get(String(c.getFirstPropertyValue("uid"))) ?? [] });
      if (!e.isRecurring()) { add(e.summary, e.startDate, e.endDate, e.location); continue; }
      const it = e.iterator(); let n: DB, i = 0; while ((n = it.next()) && i++ < 9000) { if (n.compare(limit) > 0) break; if (n.compare(past) < 0) continue; const o = e.getOccurrenceDetails(n); if (stop(o.item.component)) continue; add(o.item.summary, o.startDate, o.endDate, o.item.location); if (out.length > 4000) break; } } catch (er) { console.error("vevent", String(er).slice(0, 120)); } }
  // one changed day whose main event isn't in the file
  const mains = new Set(all.filter((c: DB) => !c.hasProperty("recurrence-id")).map((c: DB) => String(c.getFirstPropertyValue("uid"))));
  for (const [u, l] of ex) if (!mains.has(u)) for (const c of l) if (!stop(c)) { try { const e = new ICAL.Event(c); add(e.summary, e.startDate, e.endDate, e.location); } catch { /* skip */ } }
  return { name: String(cal.getFirstPropertyValue("x-wr-calname") ?? "").slice(0, 80), rows: out }; }
const WHY: Record<string, string> = { GONE: "That link stopped working. Get a new one from your calendar and connect it again.", DOWN: "Your calendar didn't answer. We'll try again soon.", BIG: "That calendar is too big to bring in.", NOTCAL: "That link opened, but it isn't a calendar.", BAD: "That link goes somewhere we don't open." };
const why = (e: unknown) => WHY[e instanceof Error ? e.message : ""] ?? "Your calendar didn't answer. We'll try again soon.";
async function fill(admin: DB, f: { id: string; user_id: string; url: string; tz: string }) { const now = Date.now(), r = readIcs(await pull(f.url), f.tz, new Date(now - 62 * 864e5).toISOString().slice(0, 10), new Date(now + 400 * 864e5).toISOString().slice(0, 10));
  const { data: old } = await admin.from("cal_ext").select("id").eq("feed_id", f.id).order("id", { ascending: false }).limit(1).maybeSingle();
  for (let i = 0; i < r.rows.length; i += 500) { const { error } = await admin.from("cal_ext").insert(r.rows.slice(i, i + 500).map((x) => ({ ...x, feed_id: f.id, user_id: f.user_id }))); if (error) throw error; }
  if (old) await admin.from("cal_ext").delete().eq("feed_id", f.id).lte("id", old.id);
  await admin.from("cal_feeds").update({ last_at: new Date().toISOString(), err: null, tz: f.tz }).eq("id", f.id); return r; }
const okTz = (t: unknown) => { try { new Intl.DateTimeFormat("en", { timeZone: String(t) }); return t ? String(t).slice(0, 60) : "America/Los_Angeles"; } catch { return "America/Los_Angeles"; } };
export async function calAction(admin: DB, me: string, b: Record<string, string>): Promise<Record<string, unknown>> { const tz = okTz(b.tz);
  if (b.do === "add") { const u = feedUrl(b.url ?? ""); if (!u) return { error: /google\.com/i.test(b.url ?? "") ? "That's not the right Google link. You want the one called Secret address in iCal format. It ends in .ics" : "That doesn't look like a Google, Apple or Outlook calendar link." };
    const { count } = await admin.from("cal_feeds").select("id", { count: "exact", head: true }).eq("user_id", me); if ((count ?? 0) >= 6) return { error: "Six calendars is the most you can connect. Remove one first." };
    if (!u.url) return { error: "Bad link" }; const { data: f, error } = await admin.from("cal_feeds").insert({ user_id: me, url: u.url, kind: u.kind, name: u.kind === "google" ? "Google Calendar" : u.kind === "apple" ? "Apple Calendar" : "Outlook", tz }).select("id,user_id,url").single();
    if (error) return { error: /duplicate|unique/i.test(error.message) ? "That one's already connected." : "Couldn't save that. Try again." };
    try { const r = await fill(admin, { ...f, tz }); if (r.name) await admin.from("cal_feeds").update({ name: r.name }).eq("id", f.id); return { ok: true, n: r.rows.length, name: r.name }; } catch (e) { console.error("feed", String(e)); await admin.from("cal_feeds").delete().eq("id", f.id); return { error: why(e) }; } }
  if (b.do === "sync") { const { data } = await admin.from("cal_feeds").select("id,user_id,url,last_at").eq("user_id", me); let n = 0; const gap = b.force ? 60_000 : 900_000;
    for (const f of data ?? []) { if (f.last_at && Date.now() - new Date(f.last_at).getTime() < gap) continue; try { await fill(admin, { ...f, tz }); n++; } catch (e) { await admin.from("cal_feeds").update({ last_at: new Date().toISOString(), err: why(e) }).eq("id", f.id); } } return { ok: true, n }; }
  if (b.do === "share") { const { data: s } = await admin.from("cal_share").select("token").eq("user_id", me).maybeSingle(); let t = s?.token; if (!t || b.reset) t = [...crypto.getRandomValues(new Uint8Array(24))].map((x) => x.toString(16).padStart(2, "0")).join("");
    const { error } = await admin.from("cal_share").upsert({ user_id: me, token: t, tz }); if (error) return { error: "Couldn't make your link. Try again." }; return { ok: true, token: t }; }
  if (b.do === "unshare") { await admin.from("cal_share").delete().eq("user_id", me); return { ok: true }; }
  return { error: "Unknown" }; }

// ---------- your Wakora events, for other calendars ----------
const X = (s: string) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const fold = (l: string) => { const e = new TextEncoder(); let o = "", n = 0; for (const c of l) { const k = e.encode(c).length; if (n + k > 73) { o += "\r\n "; n = 1; } o += c; n += k; } return o; };
export function writeIcs(evs: Ev[], tz: string): string { const p = (n: number) => String(n).padStart(2, "0"), C = (d: string) => d.replace(/-/g, ""), T = (d: string, m: number) => `${C(d)}T${p(Math.floor(m / 60))}${p(m % 60)}00`, now = new Date().toISOString().replace(/[-:]|\.\d+/g, ""), WD = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
  // the very end of that day where the person lives, as a UTC time
  const utc = (d: string) => { const want = D(d) * 1440 + 1439; let t = want * 6e4; for (let i = 0; i < 2; i++) { const l = local(tz, t); t += (want - (D(l.d) * 1440 + l.m)) * 6e4; } return new Date(t).toISOString().replace(/[-:]|\.\d+/g, ""); };
  const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Wakora Lab//Calendar//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:Wakora Lab", "X-WR-TIMEZONE:" + tz, "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H"];
  for (const e of evs) { const all = e.start_min == null, Z = `;TZID=${tz}:`, dd = +e.day.slice(8); let first = e.day; if (e.repeat === "weekdays") while ([0, 6].includes(new Date(first + "T00:00:00Z").getUTCDay())) first = S(D(first) + 1);
    L.push("BEGIN:VEVENT", `UID:${e.id}@wakoralab.com`, "DTSTAMP:" + now, "SUMMARY:" + X((e.kind === "task" ? "To do: " : "") + e.title));
    if (all) L.push("DTSTART;VALUE=DATE:" + C(first), "DTEND;VALUE=DATE:" + C(S(D(first) + 1))); else { const en = e.end_min ?? Math.min(1439, e.start_min! + 30); L.push("DTSTART" + Z + T(first, e.start_min!), "DTEND" + Z + T(en <= e.start_min! ? S(D(first) + 1) : first, en)); }
    const until = e.until ? ";UNTIL=" + (all ? C(e.until) : utc(e.until)) : "";
    const R: Record<string, string> = { daily: "FREQ=DAILY", weekdays: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", weekly: "FREQ=WEEKLY;BYDAY=" + WD[new Date(e.day + "T00:00:00Z").getUTCDay()], biweekly: "FREQ=WEEKLY;INTERVAL=2", monthly: dd > 28 ? `FREQ=MONTHLY;BYMONTHDAY=${[28, 29, 30, 31].filter((n) => n <= dd).join(",")};BYSETPOS=-1` : "FREQ=MONTHLY", yearly: "FREQ=YEARLY" };
    if (R[e.repeat]) L.push("RRULE:" + R[e.repeat] + until); for (const s of e.skip ?? []) L.push(all ? "EXDATE;VALUE=DATE:" + C(s) : "EXDATE" + Z + T(s, e.start_min!));
    if (e.place) L.push("LOCATION:" + X(e.place)); if (e.note) L.push("DESCRIPTION:" + X(e.note)); L.push("END:VEVENT"); }
  L.push("END:VCALENDAR"); return L.map(fold).join("\r\n") + "\r\n"; }
export async function calFeed(admin: DB, token: string): Promise<string | null> { if (!/^[a-f0-9]{48}$/.test(token)) return null; const { data: s } = await admin.from("cal_share").select("user_id,tz").eq("token", token).maybeSingle(); if (!s) return null;
  const { data } = await admin.from("cal_events").select("*").eq("user_id", s.user_id).order("day", { ascending: false }).limit(1000); return writeIcs((data ?? []) as Ev[], s.tz); }
