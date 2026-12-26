// Wakora Lab: linked bank and investing accounts, read-only, through Plaid.
// The person signs in on Plaid's own page. This never sees a bank password and can't move money.
// Needs PLAID_CLIENT_ID and PLAID_SECRET in the function secrets. Optional: PLAID_ENV (production or sandbox), BANK_CAP (how many logins in total, default 10).
import { createClient } from "npm:@supabase/supabase-js@2";
type DB = ReturnType<typeof createClient>;
// deno-lint-ignore no-explicit-any
type J = any;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const CID = Deno.env.get("PLAID_CLIENT_ID") ?? "", SEC = Deno.env.get("PLAID_SECRET") ?? "", ENV = Deno.env.get("PLAID_ENV") === "sandbox" ? "sandbox" : "production", CAP = Math.max(0, parseInt(Deno.env.get("BANK_CAP") ?? "10") || 0);
const MINE = 4; // logins one person can link
const DONE = "https://jonathannamedia-ctrl.github.io/glowup/linked.html";

class PlaidError extends Error { constructor(public code: string, msg: string) { super(msg); } }
async function plaid(path: string, body: J): Promise<J> {
  const r = await fetch(`https://${ENV}.plaid.com${path}`, { method: "POST", signal: AbortSignal.timeout(30_000), headers: { "Content-Type": "application/json", "PLAID-CLIENT-ID": CID, "PLAID-SECRET": SEC }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { console.error("plaid", path, r.status, j.error_code); throw new PlaidError(j.error_code ?? "HTTP_" + r.status, j.error_type ?? ""); }
  return j;
}
// tokens are locked with a key made from the server secret, so a copy of the table alone is useless
const b64 = (a: Uint8Array) => btoa(String.fromCharCode(...a)), un64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function boxKey(secret: string) { const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), "HKDF", false, ["deriveKey"]); return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new TextEncoder().encode("wakora-bank"), info: new Uint8Array() }, k, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]); }
export async function seal(secret: string, t: string) { const iv = crypto.getRandomValues(new Uint8Array(12)); return b64(iv) + "." + b64(new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await boxKey(secret), new TextEncoder().encode(t)))); }
export async function open(secret: string, s: string) { const [a, b] = s.split("."); return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: un64(a) }, await boxKey(secret), un64(b))); }

// Plaid's category to ours. Plaid counts money out as plus, we count it as minus
export function catOf(p: string, d: string, amt: number) {
  if (/^TRANSFER|CREDIT_CARD_PAYMENT/.test(p + d)) return "Transfer";
  if (/CREDIT_CARD_PAYMENT/.test(d)) return "Transfer";
  if (amt > 0) return p === "INCOME" ? (/INTEREST|DIVIDEND/.test(d) ? "Other" : "Pay") : "Refund";
  if (/GROCERIES/.test(d)) return "Food"; if (p === "FOOD_AND_DRINK") return "Eating out";
  if (/TV_AND_MOVIES|MUSIC_AND_AUDIO/.test(d)) return "Subscriptions";
  if (/EDUCATION/.test(d)) return "School";
  return ({ LOAN_PAYMENTS: "Debt", BANK_FEES: "Bills", ENTERTAINMENT: "Fun", GENERAL_MERCHANDISE: "Shopping", HOME_IMPROVEMENT: "Shopping", MEDICAL: "Health", PERSONAL_CARE: "Health", RENT_AND_UTILITIES: "Bills", TRANSPORTATION: "Gas and rides", TRAVEL: "Gas and rides" } as Record<string, string>)[p] ?? "Other";
}
const clean = (s: unknown, n: number) => String(s ?? "").replace(/\d{6,}/g, "").replace(/\s+/g, " ").trim().slice(0, n);
export const toRow = (u: string, t: J) => { const amt = Math.round(-Number(t.amount) * 100) / 100, f = t.personal_finance_category ?? {}; return { user_id: u, day: t.authorized_date ?? t.date, amt, cat: catOf(f.primary ?? "", f.detailed ?? "", amt), note: clean(t.merchant_name || t.name, 100), ext: "p:" + t.transaction_id, acct: t.account_id }; };
// rows typed in or brought from a bank file before linking: same amount, within 2 days, used once
export function pairUp(fresh: J[], old: J[]) { const left = [...old], add: J[] = [], same: { id: string; row: J }[] = []; const ms = (d: string) => Date.parse(d + "T12:00:00Z");
  for (const r of fresh) { const i = left.findIndex((o) => Math.abs(Number(o.amt) - r.amt) < .005 && Math.abs(ms(o.day) - ms(r.day)) <= 2 * 864e5); if (i < 0) add.push(r); else same.push({ id: left.splice(i, 1)[0].id, row: r }); } return { add, same }; }

async function putAccts(admin: DB, it: J, accts: J[]) {
  const rows = accts.map((a) => ({ id: a.account_id, user_id: it.user_id, item: it.id, name: clean(a.name || a.official_name || "Account", 60), mask: a.mask ? String(a.mask).slice(-4) : null, kind: String(a.type), sub: a.subtype ?? null, bal: a.balances?.current ?? null, avail: a.balances?.available ?? null, lim: a.balances?.limit ?? null, cur: a.balances?.iso_currency_code ?? null, updated_at: new Date().toISOString() }));
  if (rows.length) { const { error } = await admin.from("bank_accts").upsert(rows); if (error) throw error; }
}
async function sync(admin: DB, secret: string, it: J) {
  const token = await open(secret, it.token); let n = 0;
  if (it.kind === "invest") {
    const h = await plaid("/investments/holdings/get", { access_token: token }); await putAccts(admin, it, h.accounts ?? []);
    const S = new Map((h.securities ?? []).map((s: J) => [s.security_id, s])), ids = (h.accounts ?? []).map((a: J) => a.account_id);
    if (ids.length) await admin.from("bank_hold").delete().in("acct", ids);
    const rows = (h.holdings ?? []).map((x: J) => { const s = (S.get(x.security_id) ?? {}) as J; return { acct: x.account_id, sec: x.security_id, user_id: it.user_id, name: clean(s.name ?? "Holding", 80), ticker: s.ticker_symbol ?? null, type: s.type ?? null, qty: x.quantity, value: x.institution_value, cost: x.cost_basis ?? null }; });
    if (rows.length) { const { error } = await admin.from("bank_hold").upsert(rows); if (error) throw error; } n = rows.length;
  } else {
    let cursor = it.cursor ?? undefined, more = true, turns = 0; const add: J[] = [], mod: J[] = [], gone: string[] = [];
    while (more && turns++ < 12) { const r = await plaid("/transactions/sync", { access_token: token, count: 500, ...(cursor ? { cursor } : {}) }); if (turns === 1) await putAccts(admin, it, r.accounts ?? []); add.push(...r.added); mod.push(...r.modified); gone.push(...r.removed.map((x: J) => "p:" + x.transaction_id)); cursor = r.next_cursor; more = r.has_more; }
    if (!it.cursor && !add.length) { const a = await plaid("/accounts/get", { access_token: token }); await putAccts(admin, it, a.accounts ?? []); }
    const rows = add.filter((t) => !t.pending && Number(t.amount)).map((t) => toRow(it.user_id, t));
    if (rows.length) {
      const from = rows.map((r) => r.day).sort()[0], { data: old } = await admin.from("money_tx").select("id,day,amt,ext").eq("user_id", it.user_id).gte("day", from).is("acct", null).limit(5000);
      const { add: fresh, same } = pairUp(rows, (old ?? []).filter((o: J) => !String(o.ext ?? "").startsWith("p:")));
      for (const s of same) await admin.from("money_tx").update({ ext: s.row.ext, acct: s.row.acct }).eq("id", s.id);
      for (let i = 0; i < fresh.length; i += 400) { const { error } = await admin.from("money_tx").upsert(fresh.slice(i, i + 400), { onConflict: "user_id,ext", ignoreDuplicates: true }); if (error) throw error; } n = fresh.length;
    }
    for (const t of mod.filter((t) => !t.pending)) { const r = toRow(it.user_id, t); await admin.from("money_tx").update({ day: r.day, amt: r.amt }).eq("user_id", it.user_id).eq("ext", r.ext); }
    if (gone.length) await admin.from("money_tx").delete().eq("user_id", it.user_id).in("ext", gone);
    await admin.from("bank_items").update({ cursor }).eq("id", it.id);
  }
  // a brand new bank can take a minute to send its history: leave the time empty so the next look tries again
  await admin.from("bank_items").update({ status: "ok", ...(it.kind !== "invest" && !it.cursor && !n ? {} : { synced_at: new Date().toISOString() }) }).eq("id", it.id); return n;
}
const NICE: Record<string, string> = { ITEM_LOGIN_REQUIRED: "Your bank wants you to sign in again.", PRODUCT_NOT_READY: "Your bank is still sending it over. Give it a minute.", INSTITUTION_DOWN: "Your bank isn't answering right now.", INSTITUTION_NOT_RESPONDING: "Your bank isn't answering right now." };

// asks Plaid for a sign-in page of each kind and throws it away: proves the keys work. Kept 5 minutes so nobody can hammer it
let pinged: { at: number; r: J } | null = null;
async function ping() { if (pinged && Date.now() - pinged.at < 3e5) return pinged.r; const r: J = {}; for (const [k, products] of [["bank", ["transactions"]], ["invest", ["investments"]]] as const) { try { const x = await plaid("/link/token/create", { client_name: "Wakora Lab", language: "en", country_codes: ["US"], user: { client_user_id: "diag" }, products, hosted_link: { completion_redirect_uri: DONE, url_lifetime_seconds: 60 } }); r[k] = x.hosted_link_url ? "ok" : "no page"; } catch (e) { r[k] = e instanceof PlaidError ? e.code : "no answer"; } } pinged = { at: Date.now(), r }; return r; }

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    let secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""; if (!secret) { try { secret = String(Object.values(JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"))[0] ?? ""); } catch { secret = ""; } }
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, secret, { auth: { persistSession: false } }), body = await req.json().catch(() => ({}));
    if (body.action === "diag") { const t = await seal(secret, "ok"); const { error } = await admin.from("bank_items").select("id").limit(1); return json({ keys: !!(CID && SEC), env: ENV, cap: CAP, box: await open(secret, t) === "ok", table: !error, plaid: CID && SEC ? await ping() : null }); }
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, ""), { data: { user } } = jwt ? await admin.auth.getUser(jwt) : { data: { user: null } };
    if (!user) return json({ error: "Please sign in again." }, 401);
    const on = !!(CID && SEC), all = async () => ((await admin.from("bank_items").select("*").eq("user_id", user.id).not("token", "is", null)).data ?? []) as J[];
    if (body.action === "status") return json({ on });
    if (body.action === "unlink" || body.action === "wipe") {
      for (const it of (await all()).filter((x) => body.action === "wipe" || x.id === body.id)) {
        if (on) try { await plaid("/item/remove", { access_token: await open(secret, it.token) }); } catch (e) { if (!(e instanceof PlaidError) || !/ITEM_NOT_FOUND|INVALID_ACCESS_TOKEN/.test(e.code)) { console.error("unlink", String(e)); if (body.action === "unlink") return json({ error: "Couldn't disconnect it. Try again in a minute." }, 502); } }
        const { data: ac } = await admin.from("bank_accts").select("id").eq("item", it.id), ids = (ac ?? []).map((a: J) => a.id);
        if (ids.length) { const q = body.tx ? admin.from("money_tx").delete() : admin.from("money_tx").update({ acct: null, ext: null }); await q.eq("user_id", user.id).in("acct", ids); } // kept rows become plain ones, so linking again later finds them instead of doubling them
        await admin.from("bank_accts").delete().eq("item", it.id); await admin.from("bank_items").update({ token: null, cursor: null, status: "gone" }).eq("id", it.id); // the empty row stays so the total cap keeps counting
      }
      return json({ ok: true });
    }
    if (!on) return json({ error: "Linking isn't switched on yet.", off: true }, 503);
    if (body.action === "start") {
      const kind = body.kind === "invest" ? "invest" : "bank"; let extra: J = kind === "invest" ? { products: ["investments"] } : { products: ["transactions"], transactions: { days_requested: 180 } }, item = null;
      if (body.fix) { const it = (await all()).find((x) => x.id === body.fix); if (!it) return json({ error: "That one isn't linked anymore." }, 404); item = it.id; extra = { access_token: await open(secret, it.token) }; }
      else { if ((await all()).length >= MINE) return json({ error: `You can link ${MINE} logins. Disconnect one first.` }, 409); const { count } = await admin.from("bank_items").select("id", { count: "exact", head: true }); if ((count ?? 0) >= CAP) return json({ error: "Bank linking is full right now. You can still bring in a bank file.", full: true }, 409); }
      const r = await plaid("/link/token/create", { client_name: "Wakora Lab", language: "en", country_codes: ["US"], user: { client_user_id: user.id }, hosted_link: { completion_redirect_uri: DONE, url_lifetime_seconds: 1800 }, ...extra });
      await admin.from("bank_links").delete().eq("user_id", user.id).lt("created_at", new Date(Date.now() - 6 * 36e5).toISOString());
      await admin.from("bank_links").insert({ link_token: r.link_token, user_id: user.id, kind, item }); return json({ url: r.hosted_link_url });
    }
    if (body.action === "finish") {
      const { data: L } = await admin.from("bank_links").select("*").eq("user_id", user.id).gte("created_at", new Date(Date.now() - 2 * 36e5).toISOString()); const got: string[] = [];
      for (const l of (L ?? []) as J[]) {
        const s = await plaid("/link/token/get", { link_token: l.link_token }), ses = (s.link_sessions ?? []).filter((x: J) => x.finished_at); if (!ses.length) continue;
        const adds = ses.flatMap((x: J) => x.results?.item_add_results ?? []); if (!l.item && !adds.length) continue;
        const { data: mine } = await admin.from("bank_links").delete().eq("link_token", l.link_token).select("link_token"); if (!mine?.length) continue; // two phones asking at once: only one handles it
        if (l.item) { await admin.from("bank_items").update({ status: "ok" }).eq("id", l.item).eq("user_id", user.id); got.push("Your bank"); continue; }
        for (const a of adds) { const x = await plaid("/item/public_token/exchange", { public_token: a.public_token }); const { data: it, error } = await admin.from("bank_items").insert({ user_id: user.id, item_id: x.item_id, token: await seal(secret, x.access_token), kind: l.kind, inst: clean(a.institution?.name ?? "Your bank", 60) }).select().single(); if (error) { console.error("save item", error.message); await plaid("/item/remove", { access_token: x.access_token }).catch(() => {}); continue; } got.push((it as J).inst); try { await sync(admin, secret, it); } catch (e) { console.error("first sync", String(e)); } }
      }
      return json({ got });
    }
    if (body.action === "sync") {
      const out: J[] = []; const gap = body.now ? 10 * 6e4 : 6 * 36e5;
      for (const it of await all()) { if (it.status === "login" || (it.synced_at && Date.now() - Date.parse(it.synced_at) < gap)) continue; try { out.push({ id: it.id, n: await sync(admin, secret, it) }); } catch (e) { const c = e instanceof PlaidError ? e.code : ""; await admin.from("bank_items").update({ status: c === "ITEM_LOGIN_REQUIRED" ? "login" : "slow" }).eq("id", it.id); console.error("sync", c || String(e)); out.push({ id: it.id, error: NICE[c] ?? "Couldn't update this one." }); } }
      return json({ out });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) { console.error(e instanceof PlaidError ? e.code : e); return json({ error: e instanceof PlaidError ? (NICE[e.code] ?? (/INVALID_API_KEYS|UNAUTHORIZED|INVALID_PRODUCT/.test(e.code) ? "Linking isn't set up all the way yet." : "The bank connection didn't answer. Try again.")) : "Something went wrong." }, 500); }
});
