// Wakora Lab push notifications (Supabase Edge Function "push", JWT verify OFF: it checks the user itself).
// Actions:
//   vapid  -> { key } public key for subscribing (makes the key pair on first use; private key never leaves the DB)
//   notify -> { type, ... } a signed-in user tells us something happened; we verify it in the DB, then notify the right people
//   cron   -> evening nudges + the 9 AM "missed a day" alert to circles (called every 30 min by pg_cron; only acts inside each person's window, once a day)
//   place  -> { token, ev: arrive|leave, late } or GET ?place=TOKEN&e=arrive (from an iPhone Shortcuts automation). The token is the key.
//   cal_due -> calendar reminders that just came due (every 5 min by pg_cron)
//   cal    -> { do: add|sync|share|unshare } connect Google/Apple/Outlook, or make your own link. GET ?cal=TOKEN is that link (.ics)
//   test   -> sends a test notification to the caller's own devices
import { createClient } from "jsr:@supabase/supabase-js@2";
import { calAction, calDue, calFeed, routineDue, todoDue } from "./cal.ts";
import { sheet } from "./mail.ts";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const APP = "https://jonathannamedia-ctrl.github.io/glowup/";
const SUBJECT = APP;

// ---------- bytes ----------
const enc = new TextEncoder();
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
async function hmac(key: Uint8Array, data: Uint8Array) { const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); return new Uint8Array(await crypto.subtle.sign("HMAC", k, data)); }

// ---------- RFC 8291 (aes128gcm) payload encryption ----------
export async function encryptPayload(p256dh: string, authSecret: string, plaintext: Uint8Array) {
  const uaPub = unb64u(p256dh), auth = unb64u(authSecret);
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));
  const prkKey = await hmac(auth, ecdh);
  const ikm = await hmac(prkKey, cat(enc.encode("WebPush: info\0"), uaPub, asPub, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(enc.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, cat(enc.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))).slice(0, 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(plaintext, new Uint8Array([2]))));
  const head = new Uint8Array(21); head.set(salt, 0); new DataView(head.buffer).setUint32(16, 4096); head[20] = 65;
  return cat(head, asPub, ct);
}

// ---------- VAPID ----------
type Keys = { pub: string; priv: JsonWebKey };
export async function makeKeys(): Promise<Keys> {
  const k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return { pub: b64u(new Uint8Array(await crypto.subtle.exportKey("raw", k.publicKey))), priv: await crypto.subtle.exportKey("jwk", k.privateKey) };
}
export async function vapidHeader(endpoint: string, keys: Keys) {
  const aud = new URL(endpoint).origin;
  const h = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const p = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: SUBJECT })));
  const k = await crypto.subtle.importKey("jwk", keys.priv, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k, enc.encode(h + "." + p)));
  return `vapid t=${h}.${p}.${b64u(sig)}, k=${keys.pub}`;
}

// ---------- server ----------
// deno-lint-ignore no-explicit-any
type DB = any;
let KEYS: Keys | null = null;
async function getKeys(admin: DB): Promise<Keys> {
  if (KEYS) return KEYS;
  let { data } = await admin.from("push_config").select("pub,priv").eq("id", 1).maybeSingle();
  if (!data) { const k = await makeKeys(); await admin.from("push_config").upsert({ id: 1, pub: k.pub, priv: k.priv }, { onConflict: "id", ignoreDuplicates: true });
    ({ data } = await admin.from("push_config").select("pub,priv").eq("id", 1).maybeSingle()); }
  KEYS = { pub: data.pub, priv: data.priv }; return KEYS;
}
// once per event key: returns false if it already happened
async function once(admin: DB, key: string) { const { error } = await admin.from("push_log").insert({ key }); return !error; }

type Note = { title: string; body: string; url?: string; tag?: string; ref?: string };
type Prefs = Record<string, boolean> & { mute?: Record<string, string[]> };
// is this kind of alert off, in general or from this one person?
export function isOff(p: Prefs | null, pref: string, from?: string) { if (!p) return false; if (p[pref] === false) return true; const m = from && p.mute?.[from]; return Array.isArray(m) && (m.includes("all") || m.includes(pref)); }
const later = (p: Promise<unknown>) => { const q = p.catch((e) => console.error("later", String(e))); try { (globalThis as DB).EdgeRuntime.waitUntil(q); } catch { /* local */ } return q; };
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function sendTo(admin: DB, users: string[], pref: string, note: Note, from?: string) {
  users = [...new Set(users)].filter(Boolean); if (!users.length) return 0;
  const { data: gone } = await admin.from("mod_status").select("user_id,until").eq("status", "banned").in("user_id", users); // suspended people get no alerts
  if (gone?.length) { const no = new Set(gone.filter((g: { until: string | null }) => !g.until || Date.parse(g.until) > Date.now()).map((g: { user_id: string }) => g.user_id)); users = users.filter((u) => !no.has(u)); if (!users.length) return 0; }
  const [{ data: subs }, { data: prefs }] = await Promise.all([
    admin.from("push_subs").select("endpoint,p256dh,auth,user_id,open_until").in("user_id", users),
    admin.from("push_prefs").select("user_id,prefs").in("user_id", users)]);
  if (from) { // a block works both ways, so nobody hears about someone they blocked
    const [a, b] = await Promise.all([admin.from("blocks").select("blocked").eq("blocker", from).in("blocked", users), admin.from("blocks").select("blocker").eq("blocked", from).in("blocker", users)]);
    const no = new Set([...(a.data ?? []).map((r: { blocked: string }) => r.blocked), ...(b.data ?? []).map((r: { blocker: string }) => r.blocker)]);
    if (no.size) { users = users.filter((u) => !no.has(u)); if (!users.length) return 0; } }
  const off = new Set((prefs ?? []).filter((r: { prefs: Prefs }) => isOff(r.prefs, pref, from)).map((r: { user_id: string }) => r.user_id));
  users = users.filter((u) => !off.has(u)); if (!users.length) return 0;
  const keys = await getKeys(admin);
  const { ref, ...shown } = note, body = enc.encode(JSON.stringify({ ...shown, url: note.url ?? APP }));
  // the list inside the app
  const { data: rows, error } = await admin.from("notes").insert(users.map((u) => ({ user_id: u, from_id: from ?? null, kind: pref, title: note.title.slice(0, 120), body: note.body.slice(0, 200), url: note.url ?? APP, ref: ref ?? null }))).select("id,user_id");
  if (error) console.error("notes", error.message);
  type Sub = { endpoint: string; p256dh: string; auth: string; user_id: string; open_until: string | null };
  let sent = 0;
  const push = async (s: Sub) => {
    try {
      const r = await fetch(s.endpoint, { method: "POST", headers: { Authorization: await vapidHeader(s.endpoint, keys), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "86400", Urgency: "high", ...(note.tag ? { Topic: note.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) } : {}) }, body: await encryptPayload(s.p256dh, s.auth, body) });
      if (r.status === 404 || r.status === 410) await admin.from("push_subs").delete().eq("endpoint", s.endpoint);
      else if (r.ok) sent++; else console.error("push", r.status, (await r.text()).slice(0, 200));
    } catch (e) { console.error("push err", String(e)); }
  };
  const L = ((subs ?? []) as Sub[]).filter((s) => !off.has(s.user_id)), open = (s: Sub) => pref !== "test" && !error && !!s.open_until && new Date(s.open_until).getTime() > Date.now();
  await Promise.all(L.filter((s) => !open(s)).map(push));
  // app open on that phone: it shows the banner itself. If it didn't within 6 seconds, buzz the phone after all
  const wait = L.filter(open);
  if (wait.length) later((async () => { await nap(6000); const { data: g } = await admin.from("notes").select("user_id,got_at").in("id", (rows ?? []).map((r: { id: string }) => r.id)); const got = new Set((g ?? []).filter((r: { got_at: string | null }) => r.got_at).map((r: { user_id: string }) => r.user_id)); await Promise.all(wait.filter((s) => !got.has(s.user_id)).map(push)); })());
  return sent + wait.length;
}
async function nameOf(admin: DB, uid: string) {
  const [{ data: sp }, { data: pr }] = await Promise.all([admin.from("social_profiles").select("display_name,username").eq("id", uid).maybeSingle(), admin.from("profiles").select("name").eq("id", uid).maybeSingle()]);
  return (sp?.display_name || sp?.username || pr?.name || "Someone").slice(0, 30);
}
async function circleMates(admin: DB, cid: string, except: string) { const { data } = await admin.from("circle_members").select("user_id").eq("circle_id", cid); return (data ?? []).map((r: { user_id: string }) => r.user_id).filter((u: string) => u !== except); }
const short = (s: string, n: number) => { s = String(s ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const recent = (t: string, min: number) => Date.now() - new Date(t).getTime() < min * 60000;
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && Math.abs(Date.now() - new Date(d + "T12:00:00Z").getTime()) < 40 * 3600000;

async function friendsOf(admin: DB, me: string) { const { data: f } = await admin.from("friendships").select("requester,addressee").eq("status", "accepted").or(`requester.eq.${me},addressee.eq.${me}`); return (f ?? []).map((r: { requester: string; addressee: string }) => r.requester === me ? r.addressee : r.requester) as string[]; }

// "Delete my account": files first, then circles get a new owner, then the login itself. Every table row goes with the login.
// by the person themselves (jwt) or by the founder from the sheet (no jwt)
async function closeAccount(admin: DB, me: string, jwt: string) {
  const { data: m } = await admin.from("members").select("member_no").eq("id", me).maybeSingle();
  if (m?.member_no === 1) return { error: "This is the founder account. The app can't run without it, so it can't be deleted from here." };
  const fail = { error: "Couldn't delete it all. Try again in a minute, or email hello@wakoralab.com." };
  const { data: bank, error: be } = await admin.from("bank_items").select("id").eq("user_id", me).not("token", "is", null);
  if (be) { console.error("close bank", be.message); return fail; }
  if (bank?.length && !jwt) return { error: "They have a bank linked, so this one can't be deleted from the sheet yet. Ask Claude." };
  if (bank?.length) { const r = await fetch(Deno.env.get("SUPABASE_URL") + "/functions/v1/bank", { method: "POST", headers: { Authorization: "Bearer " + jwt, "Content-Type": "application/json", apikey: Deno.env.get("SUPABASE_ANON_KEY") ?? "" }, body: JSON.stringify({ action: "wipe", tx: 1 }) }); if (!r.ok) { console.error("close wipe", r.status); return fail; } }
  const wipe = async (bucket: string, dir: string, deep = 0): Promise<void> => {
    for (let k = 0; k < 60; k++) {
      const { data, error } = await admin.storage.from(bucket).list(dir, { limit: 100 }); if (error) throw error; if (!data?.length) return;
      const files = data.filter((f) => f.id).map((f) => dir + "/" + f.name), dirs = data.filter((f) => !f.id);
      if (deep < 4) for (const d of dirs) await wipe(bucket, dir + "/" + d.name, deep + 1);
      if (!files.length) return; const { error: e2 } = await admin.storage.from(bucket).remove(files); if (e2) throw e2; if (data.length < 100) return;
    } };
  try { await wipe("photos", me); await wipe("social", me); } catch (e) { console.error("close files", String(e)); return fail; }
  const { error: le } = await admin.rpc("leave_all", { u: me }); if (le) { console.error("close circles", le.message); return fail; }
  const { error } = await admin.auth.admin.deleteUser(me); if (error) { console.error("close login", error.message); return fail; }
  return { ok: true };
}

async function notify(admin: DB, me: string, b: Record<string, string>) {
  const t = b.type, who = () => nameOf(admin, me);
  if (t === "post") {
    const { data: p } = await admin.from("posts").select("id,user_id,caption,created_at").eq("id", b.id).maybeSingle();
    if (!p || p.user_id !== me || !recent(p.created_at, 15) || !await once(admin, "post:" + p.id)) return 0;
    const to = await friendsOf(admin, me);
    return sendTo(admin, to, "posts", { title: `${await who()} posted`, body: p.caption ? short(p.caption, 90) : "New post. Go see it.", tag: "post-" + p.id, url: APP + "#feed" }, me);
  }
  if (t === "story") {
    const { data: s } = await admin.from("stories").select("id,user_id,created_at").eq("id", String(b.id ?? "")).maybeSingle();
    if (!s || s.user_id !== me || !recent(s.created_at, 15) || !await once(admin, `story:${me}:${Math.floor(Date.now() / 3600_000)}`)) return 0; // one an hour, however many they add
    return sendTo(admin, await friendsOf(admin, me), "stories", { title: `${await who()} added a story`, body: "Up for 24 hours.", tag: "story-" + me.slice(0, 20), url: APP + "#story=" + me }, me);
  }
  if (t === "like") {
    const { data: l } = await admin.from("post_likes").select("post_id").eq("post_id", b.post).eq("user_id", me).maybeSingle();
    const { data: p } = l ? await admin.from("posts").select("user_id").eq("id", b.post).maybeSingle() : { data: null };
    if (!p || p.user_id === me || !await once(admin, `like:${b.post}:${me}`)) return 0;
    return sendTo(admin, [p.user_id], "social", { title: `${await who()} liked your post`, body: "Keep stacking.", tag: "like-" + b.post, url: APP + "#feed" }, me);
  }
  if (t === "comment") {
    const { data: c } = await admin.from("post_comments").select("id,post_id,user_id,body,created_at").eq("id", b.id).maybeSingle();
    const { data: p } = c ? await admin.from("posts").select("user_id").eq("id", c.post_id).maybeSingle() : { data: null };
    if (!c || c.user_id !== me || !p || p.user_id === me || !recent(c.created_at, 15) || !await once(admin, "cmt:" + c.id)) return 0;
    return sendTo(admin, [p.user_id], "social", { title: `${await who()} commented`, body: short(c.body, 90), tag: "cmt-" + c.post_id, url: APP + "#feed" }, me);
  }
  if (t === "friend_req" || t === "friend_ok") {
    const q = admin.from("friendships").select("id").eq("status", t === "friend_req" ? "pending" : "accepted");
    const { data } = t === "friend_req" ? await q.eq("requester", me).eq("addressee", b.to).maybeSingle() : await q.eq("addressee", me).eq("requester", b.to).maybeSingle();
    if (!data || !await once(admin, `${t}:${me}:${b.to}`)) return 0;
    return sendTo(admin, [b.to], "friends", t === "friend_req" ? { title: `${await who()} wants to be friends`, body: "Tap to accept.", url: APP + "#friends" } : { title: `${await who()} accepted your request`, body: "You can see each other's posts now.", url: APP + "#friends" }, me);
  }
  if (t === "circle_join") {
    const { data: m } = await admin.from("circle_members").select("circle_id").eq("circle_id", b.cid).eq("user_id", me).maybeSingle();
    const { data: c } = m ? await admin.from("circles").select("name").eq("id", b.cid).maybeSingle() : { data: null };
    if (!c || !await once(admin, `cj:${b.cid}:${me}`)) return 0;
    return sendTo(admin, await circleMates(admin, b.cid, me), "circle", { title: c.name, body: `${await who()} joined the circle.`, tag: "circle-" + b.cid, url: APP + "#circle=" + b.cid }, me);
  }
  if (t === "pact_start") {
    const { data: p } = await admin.from("pacts").select("id,title,ends,created_by,circle_id").eq("circle_id", b.cid).eq("ended", false).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (!p || p.created_by !== me || !await once(admin, "pact:" + p.id)) return 0;
    return sendTo(admin, await circleMates(admin, p.circle_id, me), "circle", { title: "New contract: " + short(p.title, 40), body: `${await who()} started it. Open it and sign.`, tag: "pact-" + p.id, url: APP + "#circle=" + p.circle_id }, me);
  }
  if (t === "pact_edit") {
    const { data: p } = await admin.from("pacts").select("id,title,created_by,circle_id,edited_at").eq("id", b.pact).eq("ended", false).maybeSingle();
    if (!p || p.created_by !== me || !p.edited_at || !recent(p.edited_at, 15) || !await once(admin, `pedit:${p.id}:${p.edited_at}`)) return 0;
    return sendTo(admin, await circleMates(admin, p.circle_id, me), "circle", { title: "The contract changed", body: `${await who()} updated "${short(p.title, 40)}". Read it and sign again.`, tag: "pact-" + p.id, url: APP + "#circle=" + p.circle_id }, me);
  }
  if (t === "check") { // someone in the circle is checking on them. The database already decided it's allowed
    const { data: k } = await admin.from("circle_checks").select("id,to_id,note,circle_id,created_at").eq("id", String(b.id ?? "")).eq("from_id", me).maybeSingle();
    if (!k || !recent(k.created_at, 5) || !await once(admin, "check:" + k.id)) return 0;
    return sendTo(admin, [k.to_id], "checks", { title: `${await who()} is checking on you`, body: k.note || "You're behind today. What's up?", tag: "check-" + me.slice(0, 20), url: APP + "#check", ref: k.id }, me);
  }
  if (t === "check_reply") {
    const { data: k } = await admin.from("circle_checks").select("id,from_id,reply,replied_at,circle_id").eq("id", String(b.id ?? "")).eq("to_id", me).maybeSingle();
    if (!k?.reply || !recent(k.replied_at, 5) || !await once(admin, "checkr:" + k.id)) return 0;
    const say: Record<string, string> = { on: "On it", rough: "Rough day", did: "Already did it" };
    return sendTo(admin, [k.from_id], "checks", { title: `${await who()}: ${say[k.reply]}`, body: k.reply === "rough" ? "Maybe send them a message." : "They saw your check-in.", tag: "checkr-" + me.slice(0, 20), url: APP + "#circle=" + k.circle_id, ref: k.id }, me);
  }
  if (t === "todo_send") {
    const { data: s } = await admin.from("todo_sends").select("id,to_id,t,created_at").eq("id", String(b.id ?? "")).eq("from_id", me).maybeSingle();
    if (!s || !recent(s.created_at, 5) || !await once(admin, "ts:" + s.id)) return 0;
    return sendTo(admin, [s.to_id], "todos", { title: `${await who()} sent you a to-do`, body: short(s.t, 90) + ". Want it on your list?", tag: "ts-" + s.id.slice(0, 20), url: APP + "#todo", ref: s.id }, me);
  }
  if (t === "todo_done") {
    const { data: s } = await admin.from("todo_sends").select("id,from_id,t,done_at").eq("id", String(b.id ?? "")).eq("to_id", me).maybeSingle();
    if (!s?.done_at || !recent(s.done_at, 15) || !await once(admin, "tsd:" + s.id)) return 0;
    return sendTo(admin, [s.from_id], "todos", { title: `${await who()} did it`, body: short(s.t, 90), tag: "tsd-" + s.id.slice(0, 20), url: APP + "#todo", ref: s.id }, me);
  }
  if (t === "circle_name") {
    const { data: c } = await admin.from("circles").select("id,name,owner,renamed_at").eq("id", String(b.cid ?? "")).maybeSingle();
    if (!c || c.owner !== me || !c.renamed_at || !recent(c.renamed_at, 5) || !await once(admin, `cn:${c.id}:${c.renamed_at}`)) return 0;
    return sendTo(admin, await circleMates(admin, c.id, me), "circle", { title: `Your circle is now ${c.name}`, body: `${await who()} renamed it.`, tag: "circle-" + c.id, url: APP + "#circle=" + c.id }, me);
  }
  if (t === "pact_sign") {
    const { data: s } = await admin.from("pact_signs").select("pact_id").eq("pact_id", b.pact).eq("user_id", me).maybeSingle();
    const { data: p } = s ? await admin.from("pacts").select("title,circle_id").eq("id", b.pact).maybeSingle() : { data: null };
    if (!p || !await once(admin, `sign:${b.pact}:${me}`)) return 0;
    return sendTo(admin, await circleMates(admin, p.circle_id, me), "circle", { title: short(p.title, 40), body: `${await who()} signed the contract.`, tag: "pact-" + b.pact, url: APP + "#circle=" + p.circle_id }, me);
  }
  if (t === "lock") { // someone started a lock-in timer
    const { data: l } = await admin.from("locks").select("id,what,mins,ends_at,quiet,done").eq("id", b.id).eq("user_id", me).maybeSingle();
    if (!l || l.quiet || l.done !== null || Date.parse(l.ends_at) < Date.now() || !await once(admin, `lock:${me}:${Math.floor(Date.now() / 108e5)}`)) return 0; // at most one every 3 hours
    const { data: ms } = await admin.from("circle_members").select("circle_id").eq("user_id", me);
    let to: string[] = []; for (const c of ms ?? []) to = to.concat(await circleMates(admin, c.circle_id, me));
    return sendTo(admin, to, "circle", { title: `${await who()} is locking in for ${l.mins} min`, body: `${short(l.what, 40)}. Join them?`, tag: "lock-" + me, url: APP + "#lock" }, me);
  }
  if (t === "locked") {
    if (!isDay(b.d)) return 0;
    const total = await dayTotal(admin, me, b.d); if (!total) return 0;
    const { data: done } = await admin.rpc("day_done", { uid: me, d: b.d });
    if ((done ?? 0) < await dayNeed(admin, me, b.d) || !await once(admin, `locked:${me}:${b.d}`)) return 0;
    const { data: ms } = await admin.from("circle_members").select("circle_id,share").eq("user_id", me);
    const cids = (ms ?? []).filter((m: { share: Record<string, boolean> }) => m.share?.checklist !== false || m.share?.streak !== false).map((m: { circle_id: string }) => m.circle_id);
    let to: string[] = []; for (const c of cids) to = to.concat(await circleMates(admin, c, me));
    return sendTo(admin, to, "circle", { title: `${await who()} locked in today`, body: "Your move.", tag: "locked-" + me, url: APP }, me);
  }
  if (t === "gc") { // same rules for a group message, minus the people who muted the group
    const { data: m } = await admin.from("chat_msgs").select("id,group_id,body,att,created_at").eq("id", String(b.id ?? "")).eq("user_id", me).eq("sys", false).maybeSingle();
    if (!m || Date.now() - new Date(m.created_at).getTime() > 300_000 || !await once(admin, "gc:" + m.id)) return 0;
    const [{ data: c }, { data: ms }] = await Promise.all([admin.from("chat_groups").select("name").eq("id", m.group_id).maybeSingle(), admin.from("chat_members").select("user_id").eq("group_id", m.group_id).eq("muted", false).neq("user_id", me)]);
    return sendTo(admin, (ms ?? []).map((x: { user_id: string }) => x.user_id), "dm", { title: `${await who()} in ${c?.name || "your group"}`, body: m.body ? String(m.body).slice(0, 140) : String(m.att ?? "").startsWith("gif:") ? "Sent a GIF" : "Sent a sticker", tag: "gc-" + m.group_id.slice(0, 20), url: APP + "#gc=" + m.group_id, ref: m.id }, me);
  }
  if (t === "gc_add") {
    const g = String(b.g ?? ""), [{ data: c }, { data: ms }] = await Promise.all([admin.from("chat_groups").select("name").eq("id", g).maybeSingle(), admin.from("chat_members").select("user_id,at").eq("group_id", g).eq("added_by", me)]);
    const to: string[] = []; for (const x of ms ?? []) if (recent(x.at, 5) && await once(admin, `gca:${g}:${x.user_id}:${x.at}`)) to.push(x.user_id);
    return c && to.length ? sendTo(admin, to, "dm", { title: `${await who()} added you to ${c.name || "a group"}`, body: "Tap to say something.", tag: "gc-" + g.slice(0, 20), url: APP + "#gc=" + g }, me) : 0;
  }
  if (t === "dm") { // the message has to exist, be theirs and be fresh
    const { data: m } = await admin.from("messages").select("id,to_id,body,att,created_at").eq("id", String(b.id ?? "")).eq("user_id", me).maybeSingle();
    if (!m || Date.now() - new Date(m.created_at).getTime() > 300_000 || !await once(admin, "dm:" + m.id)) return 0;
    return sendTo(admin, [m.to_id], "dm", { title: await who(), body: m.body ? String(m.body).slice(0, 140) : String(m.att ?? "").startsWith("gif:") ? "Sent a GIF" : "Sent a sticker", tag: "dm-" + me.slice(0, 20), url: APP + "#dm=" + me, ref: m.id }, me);
  }
  if (t === "spot") {
    const { data: s } = await admin.from("spots").select("label,note,at").eq("user_id", me).maybeSingle();
    if (!s || Date.now() - new Date(s.at).getTime() > 300_000 || !await once(admin, `spot:${me}:${Math.floor(new Date(s.at).getTime() / 600_000)}`)) return 0; // one alert per 10 minutes
    const { data: to } = await admin.rpc("spot_to", { u: me });
    return sendTo(admin, to ?? [], "places", { title: `${await who()} is at ${s.label}`, body: s.note || "Pull up or lock in too.", tag: "spot-" + me.slice(0, 20), url: APP }, me);
  }
  if (t === "live_ask") { // "where are you?": the database already checked they're friends and that it isn't too often
    const { data: k } = await admin.from("live_asks").select("id,at").eq("from_id", me).eq("to_id", String(b.to ?? "")).order("at", { ascending: false }).limit(1).maybeSingle();
    if (!k || !recent(k.at, 5) || !await once(admin, "ask:" + k.id)) return 0;
    return sendTo(admin, [b.to], "places", { title: `${await who()} wants to know where you are`, body: "Tap to share your location, or ignore it.", tag: "ask-" + me.slice(0, 20), url: APP + "#map=me" }, me);
  }
  if (t === "sos" || t === "sos_ok") { // goes to the friends they picked, even if they muted them or turned location alerts off
    const { data: l } = await admin.from("live_loc").select("sos,sos_at,place").eq("user_id", me).maybeSingle(); if (!l?.sos?.length) return 0;
    if (t === "sos" ? !l.sos_at || !recent(l.sos_at, 5) || !await once(admin, `sos:${me}:${l.sos_at}`) : l.sos_at) return 0;
    const fr = await friendsOf(admin, me); let to = (l.sos as string[]).filter((u) => fr.includes(u));
    if (t === "sos") { const ok = await Promise.all(to.map(async (u) => (await admin.rpc("live_sees", { v: u, u: me })).data === true)); to = to.filter((_, i) => ok[i]); await admin.from("push_log").upsert({ key: `sosok:${me}` }, { onConflict: "key", ignoreDuplicates: true }); }
    else { const { data: was } = await admin.from("push_log").delete().eq("key", `sosok:${me}`).select("key"); if (!was?.length) return 0; }
    const n = await who();
    return sendTo(admin, to, "sos", t === "sos" ? { title: `SOS from ${n}`, body: `${n} needs help${l.place ? " at " + l.place : ""}. Tap to see where they are, and call them.`, tag: "sos-" + me.slice(0, 20), url: APP + "#map=" + me } : { title: `${n} is OK`, body: "They ended their SOS.", tag: "sos-" + me.slice(0, 20), url: APP });
  }
  if (t === "joined") {
    const { data: m } = await admin.from("members").select("invited_by,member_no").eq("id", me).maybeSingle();
    if (!m?.invited_by || !await once(admin, "joined:" + me)) return 0;
    if ((await admin.rpc("is_founder", { u: m.invited_by })).data) return 0; // the founder already got "New member"
    return sendTo(admin, [m.invited_by], "friends", { title: `${await who()} joined with your invite`, body: `Member No. ${String(m.member_no).padStart(3, "0")}. Pull them into a circle.`, url: APP + "#social" }, me);
  }
  return 0;
}

// somebody made an account: tell the founder, once. Only works for an account made in the last 15 minutes, so calling it by hand does nothing
async function newMember(admin: DB, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return 0;
  const { data: m } = await admin.from("members").select("member_no,invited_by,joined_at").eq("id", id).maybeSingle(); if (!m || !recent(m.joined_at, 15) || !await once(admin, "newmem:" + id)) return 0;
  const { data: f } = await admin.from("members").select("id").eq("member_no", 1).maybeSingle(); if (!f || f.id === id) return 0;
  const nm = async (u: string) => { const { data } = await admin.from("social_profiles").select("display_name,username").eq("id", u).maybeSingle(); return data ? data.display_name || data.username : ""; };
  const n = await nm(id), by = m.invited_by && m.invited_by !== f.id ? await nm(m.invited_by) : "";
  return sendTo(admin, [f.id], "friends", { title: `${n || "Somebody"} just joined`, body: `Member No. ${String(m.member_no).padStart(3, "0")}${by ? ", invited by " + by : ""}.`, tag: "newmem-" + id.slice(0, 20), url: APP + "#social" });
}

// arrived at / left a place. Returns the place name, or null for a bad token.
async function place(admin: DB, token: string, ev: string, late: boolean) {
  if (!/^[a-f0-9]{64}$/.test(token) || (ev !== "arrive" && ev !== "leave")) return null;
  const { data, error } = await admin.rpc("place_ping", { tok: token, ev, late }); if (error) { console.error(error); return null; }
  if (!data) return null; let sent = 0;
  if (!data.quiet && data.to?.length) { const n = await nameOf(admin, data.uid);
    sent = await sendTo(admin, data.to, "places", { title: ev === "arrive" ? `${n} got to ${data.name}` : `${n} left ${data.name}`, body: ev === "arrive" ? "Just arrived." : "Just left.", tag: "place-" + data.pid, url: APP }, data.uid); }
  return { name: data.name as string, sent };
}

// evening nudge: 2 hours to 1.5 hours before each person's lights-out, in their own time zone
function localParts(tz: string) { try { const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date()); const g = (k: string) => f.find((x) => x.type === k)!.value; return { d: `${g("year")}-${g("month")}-${g("day")}`, min: +g("hour") * 60 + +g("minute") }; } catch { return null; } }
function bedMin(s: string) { const m = String(s ?? "").match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i); if (!m) return 22 * 60 + 30; let h = +m[1] % 12; if (!m[3]) h = +m[1]; else if (/pm/i.test(m[3])) h += 12; return h * 60 + +m[2]; }
const addDays = (d: string, n: number) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
type Mem = { circle_id: string; user_id: string; share: Record<string, boolean> | null; joined_at: string };
// who the 9 AM alert is about: missed yesterday (under 60%), was in the circle before it, and hasn't gone quiet for 3 days
async function dayTotal(admin: DB, uid: string, d: string) { const { data, error } = await admin.rpc("day_total", { uid, d }); if (error) throw error; return data ?? 0; } // only the habits set for that weekday
async function dayNeed(admin: DB, uid: string, d: string) { const { data, error } = await admin.rpc("day_need", { uid, d }); if (error) throw error; return data ?? 1; } // 60% of the list, a little less for each finished to-do. Same rule as need() in app.js
export function isMiss(total: number, done: number[], minutes: number, need: number) { return minutes >= 540 && minutes < 600 && total > 0 && done[0] < need && done.some((n) => n > 0); }
export function missCircles(ms: Mem[], y: string) { return ms.filter((m) => m.share?.missed !== false && String(m.joined_at).slice(0, 10) < y).map((m) => m.circle_id); }
async function missed(admin: DB, tz: Map<string, string>, all: Mem[]) {
  let sent = 0;
  for (const uid of new Set(all.map((m) => m.user_id))) try {
    const lp = localParts(tz.get(uid) || "America/Los_Angeles"); if (!lp || lp.min < 540 || lp.min >= 600) continue;
    const y = addDays(lp.d, -1), cids = missCircles(all.filter((m) => m.user_id === uid), y); if (!cids.length) continue;
    const total = await dayTotal(admin, uid, y); if (!total) continue;
    const done = await Promise.all([y, addDays(y, -1), addDays(y, -2)].map(async (d) => { const { data, error } = await admin.rpc("day_done", { uid, d }); if (error) throw error; return data ?? 0; }));
    if (!isMiss(total, done, lp.min, await dayNeed(admin, uid, y)) || !await once(admin, `missed:${uid}:${y}`)) continue;
    const to = all.filter((m) => cids.includes(m.circle_id) && m.user_id !== uid).map((m) => m.user_id);
    sent += await sendTo(admin, to, "missed", { title: `${await nameOf(admin, uid)} missed a day`, body: `${done[0]} of ${total} done yesterday. Go check on them.`, tag: "missed-" + uid, url: APP + "#circle=" + cids[0] }, uid);
  } catch (e) { console.error("missed", String(e)); }
  return sent;
}
async function cron(admin: DB) {
  await admin.from("spots").delete().lt("until", new Date().toISOString()); // where someone was is gone once it runs out
  { const { error } = await admin.rpc("live_clean"); if (error) console.error("live", error.message); } // live locations that ran out
  await admin.from("notes").delete().lt("created_at", new Date(Date.now() - 14 * 864e5).toISOString());
  const { data: subs } = await admin.from("push_subs").select("user_id,tz");
  const { data: cm } = await admin.from("circle_members").select("circle_id,user_id,share,joined_at"), all = (cm ?? []) as Mem[];
  { const { data: ended } = await admin.from("locks").select("id,user_id,what,mins").is("done", null).lt("ends_at", new Date().toISOString()).gt("ends_at", new Date(Date.now() - 35 * 6e4).toISOString());
    for (const l of ended ?? []) if (await once(admin, `lockend:${l.id}`)) await sendTo(admin, [l.user_id], "stops", { title: `${l.mins} minutes done`, body: `${short(l.what, 40)}. Did you do it?`, tag: "lockend", url: APP + "#lock" }); }
  const seen = new Set<string>(); let sent = await missed(admin, new Map((subs ?? []).map((s: { user_id: string; tz: string }) => [s.user_id, s.tz])), all);
  for (const s of subs ?? []) {
    if (seen.has(s.user_id)) continue; seen.add(s.user_id);
    const lp = localParts(s.tz || "America/Los_Angeles"); if (!lp) continue;
    const { data: pr } = await admin.from("profiles").select("plan,answers").eq("id", s.user_id).maybeSingle();
    const total = ((pr?.plan?.habits) ?? []).filter((h: { days?: number[] }) => !h.days?.length || h.days.includes(new Date(lp.d + "T12:00:00Z").getUTCDay())).length; if (!total) continue;
    const stop = lp.min >= 720 && lp.min < 750 ? "mid" : lp.min >= 1020 && lp.min < 1050 ? "eve" : ""; // two daytime check-ins, skipped when they already did that one
    if (stop) { const { data: dr } = await admin.from("days").select("data").eq("user_id", s.user_id).eq("day", lp.d).maybeSingle(), r = (dr?.data ?? {}) as Record<string, unknown>;
      if (!(stop === "mid" ? r.mid : r.lk || r.gym) && await once(admin, `${stop}:${s.user_id}:${lp.d}`)) { const one = String(r.one ?? "").slice(0, 60);
        sent += await sendTo(admin, [s.user_id], "stops", stop === "mid" ? { title: "Halfway through. How's it going?", body: one ? `Your one thing: ${one}` : "One tap and you're back to your day.", tag: "stops" } : { title: "Got 25 minutes?", body: one ? `Lock in on: ${one}` : "Start a timer and get one thing done.", tag: "stops", url: APP + "#lock" }); } }
    const wd = new Date(lp.d + "T12:00:00Z").getUTCDay();
    let bed = bedMin(pr?.answers?.beds?.[wd] || pr?.plan?.targets?.bed || pr?.answers?.bedtime || pr?.answers?.bed);
    let diff = bed - lp.min; if (diff < -600) diff += 1440;
    if (diff > 120 || diff <= 90) continue;
    const { data: done } = await admin.rpc("day_done", { uid: s.user_id, d: lp.d });
    if ((done ?? 0) >= await dayNeed(admin, s.user_id, lp.d)) continue;
    if (!await once(admin, `nudge:${s.user_id}:${lp.d}`)) continue;
    const { data: sp } = await admin.from("social_profiles").select("streak,streak_on").eq("id", s.user_id).maybeSingle();
    const y = new Date(lp.d + "T12:00:00Z"); y.setUTCDate(y.getUTCDate() - 1);
    const st = sp && sp.streak_on && sp.streak_on >= y.toISOString().slice(0, 10) ? sp.streak : 0;
    const note = st > 0 ? { title: `Your ${st}-day streak is on the line`, body: `${done ?? 0} of ${total} done. Two hours till lights out. Finish it.` }
      : (done ?? 0) === 0 ? { title: "Nothing checked off yet", body: "Two hours till lights out. Knock out one thing right now." }
      : { title: `${done} of ${total} done`, body: "Close it out before lights out." };
    const told = all.some((m) => m.user_id === s.user_id && m.share?.missed !== false && all.some((x) => x.circle_id === m.circle_id && x.user_id !== s.user_id));
    sent += await sendTo(admin, [s.user_id], "nudge", { ...note, body: note.body + (told ? " Miss it and your circle finds out at 9 AM." : ""), tag: "nudge" });
  }
  return sent;
}

// ---------- the founder's practice friend. One fixed account that nobody can sign in to, so messages and alerts can be tested alone ----------
const BOT = "b07b07b0-0000-4000-8000-000000000001";
const pick = <T,>(l: T[]) => l[Math.floor(Math.random() * l.length)];
export function botLine(t: string) { const s = t.toLowerCase();
  if (/\b(gym|lift|train|workout|leg|bench|run)\b/.test(s)) return pick(["say less, what time", "leg day? i'm in", "send me the time and i'm there"]);
  if (/\b(money|project|sale|sold|client|customer)\b/.test(s)) return pick(["log it in projects so it counts", "how many people did you ask today?", "first one's the hardest. keep going"]);
  if (/\b(tired|sleep|lazy|can't|cant)\b/.test(s)) return pick(["ten minutes. just start", "sleep tonight, but do the small version now"]);
  if (/\b(hi|hey|yo|sup|hello)\b/.test(s)) return pick(["yo, what's the plan today", "hey. you locked in yet?"]);
  if (s.includes("?")) return pick(["yeah for sure", "good question, i'm a bot though", "i'd say do it"]);
  return pick(["bet", "love that", "ok ok i see you", "do it then tell me how it went"]); }
async function bot(admin: DB, me: string, b: Record<string, string>) {
  const { data: boss } = await admin.rpc("is_founder", { u: me }); if (!boss) return { error: "Founder only." };
  const { data: fr } = await admin.from("friendships").select("id,status").or(`and(requester.eq.${me},addressee.eq.${BOT}),and(requester.eq.${BOT},addressee.eq.${me})`).maybeSingle();
  if (b.do === "off") { await admin.from("messages").delete().or(`and(user_id.eq.${me},to_id.eq.${BOT}),and(user_id.eq.${BOT},to_id.eq.${me})`); await admin.from("posts").delete().eq("user_id", BOT); await admin.from("spots").delete().eq("user_id", BOT); if (fr) await admin.from("friendships").delete().eq("id", fr.id); return { ok: true }; }
  if (b.do === "on") { if (!fr) { const { error } = await admin.from("friendships").insert({ requester: BOT, addressee: me, status: "accepted" }); if (error) return { error: error.message }; } await admin.from("social_profiles").update({ streak_on: new Date().toISOString().slice(0, 10) }).eq("id", BOT); return { ok: true }; }
  if (!fr) return { error: "Add the practice friend first." };
  const say = async (body: string, att?: string) => { const { data, error } = await admin.from("messages").insert({ user_id: BOT, to_id: me, body, ...(att ? { att } : {}) }).select("id").single(); if (error) throw error; await notify(admin, BOT, { type: "dm", id: data.id }); };
  const sec = Math.max(0, Math.min(20, +b.wait || 0));
  if (b.do === "say") { later((async () => { await nap(sec * 1000); await say(sec ? "this is the test. if your phone buzzed, it works" : "yo, you locked in today?"); })()); return { ok: true }; }
  if (b.do === "reply") { later((async () => { await admin.from("messages").update({ read_at: new Date().toISOString() }).eq("user_id", me).eq("to_id", BOT).is("read_at", null); await nap(2200); if (Math.random() < .2) await say("", pick(["wk:lfg", "wk:bet", "wk:locked"])); else await say(botLine(String(b.text ?? ""))); })()); return { ok: true }; }
  if (b.do === "post") { const { data, error } = await admin.from("posts").insert({ user_id: BOT, caption: "Test post from your practice friend. #lockedin", visibility: "friends" }).select("id").single(); if (error) return { error: error.message }; await notify(admin, BOT, { type: "post", id: data.id }); return { ok: true }; }
  if (b.do === "like") { const { data: p } = await admin.from("posts").select("id").eq("user_id", me).order("created_at", { ascending: false }).limit(1).maybeSingle(); if (!p) return { error: "Post something first." }; await admin.from("post_likes").delete().eq("post_id", p.id).eq("user_id", BOT); await admin.from("push_log").delete().eq("key", `like:${p.id}:${BOT}`); await admin.from("post_likes").insert({ post_id: p.id, user_id: BOT }); await notify(admin, BOT, { type: "like", post: p.id }); return { ok: true }; }
  return { error: "Unknown" };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    let secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!secret) { try { secret = String(Object.values(JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"))[0] ?? ""); } catch { secret = ""; } }
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, secret, { auth: { persistSession: false } });
    if (req.method === "GET") { const q = new URL(req.url).searchParams, ev = q.get("e") ?? "";
      if (q.has("cal")) { const c = await calFeed(admin, q.get("cal") ?? ""); return new Response(c ?? "This calendar link was turned off.", { status: c ? 200 : 404, headers: { ...CORS, "Content-Type": (c ? "text/calendar" : "text/plain") + "; charset=utf-8", "Cache-Control": "private, max-age=600" } }); }
       const r = await place(admin, q.get("place") ?? "", ev, false);
      return new Response(r ? `Wakora Lab: ${ev === "arrive" ? "got to" : "left"} ${r.name}` : "Wakora Lab: this link doesn't work anymore.", { status: r ? 200 : 404, headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } }); }
    const body = await req.json().catch(() => ({}));
    if (body.action === "place") { const r = await place(admin, String(body.token ?? ""), String(body.ev ?? ""), !!body.late); return r ? json(r) : json({ error: "Unknown place" }, 404); }
    if (body.action === "sheet") { const r = await sheet(admin, body, APP, (id: string) => closeAccount(admin, id, "")); return json(r, "error" in r ? 400 : 200); }
    if (body.action === "vapid") return json({ key: (await getKeys(admin)).pub });
    if (body.action === "cal_due") { const [a, b, c] = await Promise.allSettled([calDue(admin, once, sendTo, APP), routineDue(admin, once, sendTo, APP), todoDue(admin, once, sendTo, APP)]); for (const x of [a, b, c]) if (x.status === "rejected") console.error("due", String(x.reason)); return json({ sent: a.status === "fulfilled" ? a.value : "failed", routine: b.status === "fulfilled" ? b.value : "failed", todos: c.status === "fulfilled" ? c.value : "failed" }); }
    if (body.action === "newmem") return json({ sent: await newMember(admin, String(body.id ?? "")) });
    if (body.action === "cron") return json({ sent: await cron(admin) });
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: { user } } = jwt ? await admin.auth.getUser(jwt) : { data: { user: null } };
    if (!user) return json({ error: "Please sign in again." }, 401);
    if (body.action !== "close_account" && (await admin.rpc("mod_out", { u: user.id })).data) return json({ error: "This account is suspended." }, 403);
    if (body.action === "test") return json({ sent: await sendTo(admin, [user.id], "test", { title: "Notifications are on", body: "This is what they look like. Lock in.", tag: "test" }) });
    if (body.action === "bot") { const r = await bot(admin, user.id, body); return json(r, "error" in r ? 400 : 200); }
    if (body.action === "cal") { const r = await calAction(admin, user.id, body); return json(r, "error" in r ? 400 : 200); }
    if (body.action === "close_account") { if (body.sure !== "DELETE") return json({ error: "Type DELETE to confirm." }, 400); const r = await closeAccount(admin, user.id, jwt); return json(r, "error" in r ? 400 : 200); }
    if (body.action === "notify") return json({ sent: await notify(admin, user.id, body) });
    return json({ error: "Unknown action" }, 400);
  } catch (e) { console.error(e); return json({ error: "Something went wrong." }, 500); }
});
