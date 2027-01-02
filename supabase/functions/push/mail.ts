// The waitlist Google Sheet: lists signups and sends invites by email and text. Only the sheet's own key gets in.
// Secrets: RESEND_API_KEY (wakoralab.com verified at Resend), TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM (a +1 number or an MG... service)
// deno-lint-ignore no-explicit-any
type DB = any;
const FROM = "Wakora Lab <hello@wakoralab.com>";
const html = (url: string, code: string) => `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f1f3ec;padding:32px 16px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#121412"><div style="max-width:440px;margin:0 auto;background:#ffffff;border-radius:24px;padding:36px 28px"><p style="margin:0 0 26px;font-weight:700;font-size:16px">Wakora Lab</p><h1 style="margin:0 0 14px;font-size:32px;line-height:1.1;letter-spacing:-.02em">Your spot is ready.</h1><p style="margin:0 0 24px;font-size:17px;line-height:1.5">Wakora is where you and your friends lock in together. This invite is yours and works once.</p><a href="${url}" style="display:block;background:#c6f432;color:#121412;text-decoration:none;text-align:center;font-weight:700;font-size:17px;padding:17px;border-radius:16px">Get in</a><p style="margin:22px 0 0;font-size:15px;line-height:1.5">If it asks for a code: <b style="letter-spacing:.08em">${code}</b></p><p style="margin:14px 0 0;font-size:15px;line-height:1.5">Bringing friends? Once you're in, the app gives you your own link to send them.</p></div><p style="max-width:440px;margin:20px auto 0;font-size:13px;line-height:1.5;color:#5f6359;text-align:center">You got this because this email joined the waitlist at wakoralab.com. Want off the list? Reply and we'll remove you.</p></body></html>`;
const text = (url: string, code: string) => `Your spot is ready.\n\nWakora is where you and your friends lock in together. This invite is yours and works once:\n${url}\n\nIf it asks for a code: ${code}\n\nBringing friends? Once you're in, the app gives you your own link to send them.\n\nYou got this because this email joined the waitlist at wakoralab.com. Want off the list? Reply and we'll remove you.`;
const env = (k: string) => (Deno.env.get(k) ?? "").trim();
const hash = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((x) => x.toString(16).padStart(2, "0")).join("");
const mailOn = () => !!env("RESEND_API_KEY"), smsOn = () => !!(env("TWILIO_ACCOUNT_SID") && env("TWILIO_AUTH_TOKEN") && env("TWILIO_FROM"));
type Row = { id: number; at: string; name: string | null; email: string; phone: string | null; friends: string; sms_ok: boolean; code: string | null; email_at: string | null; sms_at: string | null; note: string | null; in: boolean };

// "" = sent. maybe: true = no answer came back, so it could have gone out
type Sent = { bad: string; maybe?: boolean };
async function sendMail(r: Row, url: string, idem: string): Promise<Sent> {
  try { const q = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: "Bearer " + env("RESEND_API_KEY"), "Content-Type": "application/json", "Idempotency-Key": idem }, body: JSON.stringify({ from: FROM, to: [r.email], reply_to: "hello@wakoralab.com", subject: "Your spot in Wakora Lab is ready", html: html(url, r.code!), text: text(url, r.code!) }), signal: AbortSignal.timeout(15000) }); if (q.ok) return { bad: "" };
    const e = await q.json().catch(() => ({})); console.error("resend", q.status, e?.name, e?.message);
    return { bad: q.status === 401 ? "Email key isn't right" : /domain|verif/i.test(e?.message ?? "") ? "wakoralab.com isn't verified at Resend yet" : q.status === 429 ? "Email limit hit, try later" : "Email didn't send" };
  } catch { return { bad: "No answer from the email service, it may have sent", maybe: true }; } }
async function sendSms(r: Row, url: string): Promise<Sent> {
  const sid = env("TWILIO_ACCOUNT_SID"), from = env("TWILIO_FROM"), f = new URLSearchParams({ To: r.phone!, Body: `Wakora Lab: your spot is ready. Get in: ${url} It works once. Reply STOP to opt out.` }); f.set(from.startsWith("MG") ? "MessagingServiceSid" : "From", from);
  try { const q = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, { method: "POST", headers: { Authorization: "Basic " + btoa(sid + ":" + env("TWILIO_AUTH_TOKEN")), "Content-Type": "application/x-www-form-urlencoded" }, body: f, signal: AbortSignal.timeout(15000) }); if (q.ok) return { bad: "" };
    const e = await q.json().catch(() => ({})); console.error("twilio", q.status, e?.code); return { bad: q.status === 401 ? "Twilio keys aren't right" : e?.code === 21610 ? "They replied STOP" : e?.code === 21211 || e?.code === 21614 ? "That number can't get texts" : e?.code === 21608 ? "Twilio is still in trial mode" : "Text didn't send" };
  } catch { return { bad: "No answer from Twilio, it may have sent", maybe: true }; } }

const status = (r: Row) => r.in ? "In the app" : !r.code ? "Waiting" : r.sms_at && r.email_at ? "Texted and emailed" : r.sms_at ? "Texted" : r.email_at ? "Emailed" : "Not sent, use the link";
const out = (l: Row[], app: string) => l.map((r) => ({ id: r.id, at: r.at, name: r.name, email: r.email, phone: r.phone, friends: r.friends, sms: r.sms_ok, status: status(r), note: r.note, link: r.code ? app + "?join=" + r.code : "" }));
export async function sheet(admin: DB, b: { do?: string; key?: string; setup?: string; ids?: unknown[]; again?: boolean; act?: string; no?: number; email?: string; hours?: number | null; why?: string; ref?: string }, app: string, close: (id: string) => Promise<{ error?: string }>) {
  const key = String(b.key ?? ""); if (key.length < 40 || key.length > 200) return { error: "This sheet isn't connected." }; const h = await hash(key);
  const must = async (q: Promise<{ data: unknown; error: unknown }>) => { const { data, error } = await q; if (error) throw error; return data; };
  if (b.do === "pair") return await must(admin.rpc("sheet_pair", { setup: await hash(String(b.setup ?? "")), k: h })) ? { ok: true } : { error: "That setup code was used already or ran out. Ask Claude for a new one." };
  if (!await must(admin.from("sheet_keys").select("h").eq("h", h).eq("kind", "key").maybeSingle())) return { error: "This sheet isn't connected." };
  const rows = async () => await must(admin.rpc("wl_rows")) as Row[], all = async () => ({ rows: out(await rows(), app), email: mailOn(), sms: smsOn() });
  if (b.do === "list") return await all();
  if (b.do === "members") return { members: await must(admin.rpc("mb_rows")) };
  // what used to be founder tools in the app. Links to reported pictures work for a day
  if (b.do === "admin") {
    const [reports, nums] = await Promise.all([must(admin.rpc("adm_list")), must(admin.rpc("adm_nums"))]) as [{ media: string | null; att: string | null; link?: string }[], unknown];
    await Promise.all(reports.filter((r) => r.media).slice(0, 40).map(async (r) => { const { data } = await admin.storage.from("social").createSignedUrl(r.media, 86400); r.link = data?.signedUrl; }));
    return { reports, nums }; }
  if (b.do === "rep") { const r = await must(admin.rpc("adm_do", { ref: String(b.ref ?? ""), act: String(b.act ?? "") })) as { error?: string }; return r.error ? { error: r.error } : { reports: await must(admin.rpc("adm_list")) }; }
  // suspend, lift or delete one member. The number and the email both have to match
  if (b.do === "act") {
    const email = String(b.email ?? ""), r = await must(admin.rpc("admin_act", { act: String(b.act ?? ""), no: Number(b.no) || 0, mail: email, hours: b.hours == null ? null : Number(b.hours), why: String(b.why ?? "") })) as { error?: string; id?: string };
    if (r.error) return { error: r.error };
    if (b.act === "delete") { const c = await close(r.id!); if (c.error) return { error: c.error };
      const { error: ge } = await admin.rpc("gone_add", { u: r.id, mail: email, why: String(b.why ?? "") }); if (ge) console.error("gone", ge.message); // so their phone can say why
      await must(admin.from("waitlist").delete().ilike("email", email.trim().replace(/[\\%_]/g, "\\$&"))); }
    return { members: await must(admin.rpc("mb_rows")), rows: out(await rows(), app) }; }
  const ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 50); if (!ids.length) return { error: "Pick someone first." };
  if (b.do === "remove") { await must(admin.rpc("wl_drop", { ids })); return await all(); }
  if (b.do !== "invite") return { error: "Unknown action." };
  await must(admin.rpc("wl_give", { ids })); const L = (await rows()).filter((r) => ids.includes(r.id) && r.code && !r.in);
  // mark first, then send, so two taps at once can't send twice
  const claim = async (r: Row, col: "email_at" | "sms_at") => { const now = new Date().toISOString(); let q = admin.from("waitlist").update({ [col]: now }).eq("id", r.id); q = r[col] && b.again ? q.eq(col, r[col]) : q.is(col, null); return (await must(q.select("id")) as unknown[]).length ? now : ""; };
  const one = async (r: Row) => { const url = app + "?join=" + r.code, bad: string[] = []; const go = async (col: "email_at" | "sms_at", f: (at: string) => Promise<Sent>) => { const at = await claim(r, col); if (!at) return; const s = await f(at); if (s.bad) { bad.push(s.bad); if (!s.maybe) await must(admin.from("waitlist").update({ [col]: r[col] }).eq("id", r.id)); } };
    if (mailOn()) await go("email_at", (at) => sendMail(r, url, `wl-${r.id}-${at}`)); if (smsOn() && r.sms_ok && /^\+1\d{10}$/.test(r.phone ?? "")) await go("sms_at", () => sendSms(r, url));
    await must(admin.from("waitlist").update({ note: bad.join(". ") || null }).eq("id", r.id)); };
  for (let i = 0; i < L.length; i += 5) await Promise.all(L.slice(i, i + 5).map((r) => one(r).catch((e) => console.error("invite", r.id, String(e?.message ?? e)))));
  return await all(); }
