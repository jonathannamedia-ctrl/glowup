/* Wakora Lab app. Multi-user: Supabase auth + database, AI through the "ai" edge function. */
(() => {
"use strict";
const $ = id => document.getElementById(id);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let RM = (() => { try { return localStorage.getItem("gu_calm") === "1"; } catch (e) { return false; } })(); // full animations unless the user turns them down in Settings (iOS Reduce Motion is ignored on purpose)
const wait = ms => new Promise(r => setTimeout(r, ms));
const dkey = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const nowDay = () => new Date(Date.now() - 4 * 3600e3);          // the day turns at 4 AM
const kd = k => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
const shift = (k, n) => { const d = kd(k); d.setDate(d.getDate() + n); return dkey(d); };
let today = dkey(nowDay());
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
const DEMO = /[?&]demo/.test(location.search);

/* ---------- toast ---------- */
let tt;
function toast(msg, bad) { const t = $("toast"); t.textContent = msg; t.classList.toggle("bad", !!bad); t.classList.add("on"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("on"), 3200); }

/* ---------- auto update ---------- */
const QP = new URLSearchParams(location.search), TH = QP.get("token_hash"), TT = QP.get("type");
const AUTHLINK = !!TH || /access_token|error/.test(location.hash);
const upd = DEMO ? Promise.resolve() : fetch("version.txt?t=" + Date.now(), { cache: "no-store" }).then(r => r.ok ? r.text() : "").then(v => {
  v = v.trim(); if (!AUTHLINK && v && v !== window.BUILD && window.BUILD !== "0") { try { sessionStorage.removeItem("gu_spl"); } catch (e) {} location.replace(location.pathname + "?v=" + v + location.hash); }
}).catch(() => {});
addEventListener("visibilitychange", () => { if (document.visibilityState !== "visible") return;
  if (dkey(nowDay()) !== today) location.reload();
  if (!DEMO) fetch("version.txt?t=" + Date.now(), { cache: "no-store" }).then(r => r.text()).then(v => { v = v.trim(); if (v && v !== window.BUILD && window.BUILD !== "0") location.replace(location.pathname + "?v=" + v + location.hash); }).catch(() => {}); });

/* ---------- supabase (or demo) ---------- */
const AUTHTYPE = (TH && TT) || (location.hash.match(/type=(invite|recovery|signup)/) || [])[1] || null;
const sb = DEMO ? makeDemo() : window.supabase.createClient(window.GU_CONFIG.url, window.GU_CONFIG.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: "gu_auth" } });

async function ai(action, payload, tries = 0) {
  if (DEMO) return demoAI(action, payload);
  const { data, error } = await sb.functions.invoke("ai", { body: { action, ...payload } });
  if (error) {
    let m = error.message, busy = false;
    try { const j = await error.context.json(); m = j.error || m; busy = !!j.busy; } catch (e) {}
    if (busy && tries < 2) { // the AI can get packed: wait and try again quietly
      if (tries === 0 && typeof toast === "function") toast("AI is busy, retrying…");
      await new Promise((r) => setTimeout(r, 5000 * (tries + 1)));
      return ai(action, payload, tries + 1);
    }
    throw new Error(m);
  }
  if (data && data.error) throw new Error(data.error);
  return data;
}

/* ---------- state ---------- */
let U = null, P = null, D = {}, W = [], PR = [], CH = [], CI = [], VN = [];
const habits = () => (P && P.plan && Array.isArray(P.plan.habits) ? P.plan.habits : []); // empty until setup builds one for this user
const plan = () => (P && P.plan) || FALLBACK;
const cacheKey = () => "gu_c_" + (U ? U.id : "x");
function cache() { store.set(cacheKey(), { P, D, W, PR, CH: CH.slice(-40), CI, VN, JR: JR.slice(0, 150), THR: THR.slice(0, 60), curT }); }

async function loadAll() {
  const c = store.get(cacheKey(), null);
  if (c) ({ P = null, D = {}, W = [], PR = [], CH = [], CI = [], VN = [], JR = [], THR = [], curT = null } = c);
  const since = shift(today, -900);
  const [p, d, w, pr, ch, ci, vn, jr, th] = await Promise.all([
    sb.from("profiles").select("*").eq("id", U.id).maybeSingle(),
    sb.from("days").select("day,data").gte("day", since),
    sb.from("weights").select("day,lb").order("day"),
    sb.from("products").select("*").order("created_at", { ascending: false }),
    sb.from("chat").select("id,role,content,thread_id").order("id", { ascending: false }).limit(60),
    sb.from("checkins").select("*").order("created_at", { ascending: false }).limit(30),
    sb.from("ventures").select("*").order("created_at", { ascending: false }),
    sb.from("journal_entries").select("*").order("created_at", { ascending: false }).limit(500),
    sb.from("chat_threads").select("id,title,updated_at").order("updated_at", { ascending: false }).limit(60),
  ]);
  if (vn && !vn.error) VN = vn.data || [];
  if (p.error && !c) throw p.error;
  if (!p.error) P = p.data;
  if (!d.error) { D = {}; (d.data || []).forEach(r => { D[r.day] = r.data || {}; }); }
  if (!w.error) W = (w.data || []).map(r => ({ d: r.day, v: +r.lb }));
  if (!pr.error) PR = pr.data || [];
  if (!th.error) THR = th.data || [];
  if (!ch.error) { const rows = ch.data || []; if (c && curT === null && c.THR) CH = []; else { curT = THR.some(t => t.id === curT) ? curT : (rows[0] || {}).thread_id || null; const mine = rows.filter(m => (m.thread_id || null) === curT); if (mine.length || !CH.length) CH = mine.reverse(); } }
  if (!jr.error) { const bad = JR.filter(x => x._bad), ids = new Set(bad.map(x => x.id)); JR = [...bad, ...(jr.data || []).filter(x => !ids.has(x.id))]; bad.forEach(x => saveEntry(x)); }
  if (!ci.error) CI = ci.data || [];
  cache(); freezeDays();
}
const pending = {};
function saveDay(k) { D[k] = D[k] || {}; stampDay(k); cache(); xpTick(); clearTimeout(pending[k]);
  pending[k] = setTimeout(() => sb.from("days").upsert({ user_id: U.id, day: k, data: D[k], updated_at: new Date().toISOString() }).then(r => { if (r.error) toast("Couldn't sync. It'll retry next change.", 1); }), 350); }

/* ---------- haptics ---------- */
/* iPhone Safari has no vibrate API, but toggling a hidden <input switch> plays the system "tick" (iOS 17.4+). Android uses vibrate. */
const hapLbl = (() => { const l = document.createElement("label"); l.setAttribute("aria-hidden", "true"); l.style.cssText = "position:fixed;left:-200px;top:0;width:1px;height:1px;opacity:0;pointer-events:none";
  const i = document.createElement("input"); i.type = "checkbox"; i.setAttribute("switch", ""); i.tabIndex = -1; l.appendChild(i); document.body.appendChild(l); return l; })();
let HAP = (() => { try { return localStorage.getItem("gu_nohap") !== "1"; } catch (e) { return true; } })();
function haptic(kind) { if (!HAP) return; try {
  if (navigator.vibrate) { navigator.vibrate(kind === "err" ? [18, 50, 18] : kind === "ok" ? [12, 40, 24] : 9); return; }
  hapLbl.click(); if (kind === "err" || kind === "ok") setTimeout(() => hapLbl.click(), 110);
} catch (e) {} }
/* light tick on every selection-style tap across the app */
document.addEventListener("click", e => { if (hapLbl.contains(e.target)) return;
  if (e.target.closest(".task,.meal,.tabbar a,#gymBtn,.dbtn,.sugg button,.nav-back,.ob-back,.ob-skip,#welLogin,.swap,.eye")) haptic(); }, true);

/* ---------- screens ---------- */
const SCREENS = ["welScreen", "authScreen", "obScreen", "buildScreen", "appScreen"];
let curScr = null;
function show(id, how) {
  const next = $(id), prevId = curScr && curScr !== id ? curScr : null, prev = prevId ? $(prevId) : null;
  SCREENS.forEach(s => { if (s !== id && s !== prevId) $(s).hidden = true; });
  $("tabbar").hidden = id !== "appScreen"; $("composer").hidden = true;
  const anim = how && !RM;
  if (prev) { if (anim) { const y = window.scrollY; prev.classList.add("tx", how === -1 ? "s-outR" : how === "up" ? "s-out" : "s-outL"); prev.style.top = -y + "px";
      setTimeout(() => { prev.hidden = true; prev.classList.remove("tx", "s-outR", "s-outL", "s-out"); prev.style.top = ""; }, 450); } else prev.hidden = true; }
  next.hidden = false; curScr = id; window.scrollTo(0, 0);
  next.classList.remove("stg", "s-inL", "s-inR", "s-inUp"); void next.offsetWidth; next.classList.add("stg");
  if (anim) { const c = how === -1 ? "s-inL" : how === "up" ? "s-inUp" : "s-inR"; next.classList.add(c); setTimeout(() => next.classList.remove(c), 1100); }
  if (id === "appScreen") route();
}

/* ---------- splash ---------- */
let seen = false; try { seen = !!sessionStorage.getItem("gu_spl"); sessionStorage.setItem("gu_spl", "1"); } catch (e) {}
async function splash() {
  const sp = $("splash");
  if (seen) { sp.remove(); return; }
  const WORD = "WAKORA LAB", GL = "ABCDEFGHJKLMNPRSTUVWXYZ0123456789#%&", T = $("spT");
  T.innerHTML = WORD.split("").map(c => `<span>${c === " " ? "&nbsp;" : ""}</span>`).join("");
  let no = 0; try { no = +localStorage.getItem("gu_mno") || 0; } catch (e) {}
  $("spS").innerHTML = no ? `Member <b>No. ${String(no).padStart(3, "0")}</b> · Lock in` : "Lock in together";
  try { await Promise.race([Promise.all([document.fonts ? document.fonts.ready : 0, upd]), wait(1200)]); } catch (e) {}
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  sp.classList.add("go"); sp.addEventListener("click", () => haptic("ok"));
  // letters decode like a lab readout, left to right
  const spans = [...T.children], t0 = performance.now() + 950;
  await new Promise(done => { (function tick(now) {
    let fin = true;
    spans.forEach((s, i) => { const c = WORD[i]; if (c === " ") return; const start = t0 + i * 55, lock = start + 380;
      if (now < start) { fin = false; return; }
      s.style.opacity = 1;
      if (now >= lock) { if (!s.classList.contains("ok")) { s.textContent = c; s.className = "ok"; if (i % 2 === 0) haptic(); } }
      else { fin = false; s.className = "sc"; if (Math.random() < .55) s.textContent = GL[Math.floor(Math.random() * GL.length)]; } });
    if (fin) done(); else requestAnimationFrame(tick); })(performance.now()); });
  haptic("ok");
  await wait(650);
  sp.classList.add("out");
  await wait(560);
  sp.remove();
}

/* ---------- boot ---------- */
async function boot() {
  const splashDone = splash();
  let next;
  try {
    if (TH && !DEMO) {
      const { error: ve } = await sb.auth.verifyOtp({ token_hash: TH, type: TT || "recovery" });
      history.replaceState(null, "", location.pathname);
      if (ve) { await splashDone; showLogin(0, false); document.body.classList.remove("booting"); toast("That link expired or was already used. Tap Forgot password to get a fresh one.", 1); return; }
    }
    const { data: { session } } = await sb.auth.getSession();
    if (location.hash.includes("access_token") || location.hash.includes("error")) history.replaceState(null, "", location.pathname + location.search);
    if (session && (AUTHTYPE === "invite" || AUTHTYPE === "recovery")) { U = session.user; next = () => showSetPass(); }
    else if (!session) next = () => showWelcome();
    else { U = session.user; await loadAll(); next = async () => { document.body.classList.remove("booting"); await lkGate(); enter(); }; }
  } catch (e) { next = () => { showWelcome(); toast("Couldn't reach the server. Check your connection.", 1); }; }
  await splashDone;
  await next();
  document.body.classList.remove("booting");
}
function enter(how) { if (!P || !P.plan) { if (P && P.answers && P.answers.age && P.answers.name) P.plan = BLANK(); else { startOnboarding(P && P.answers, how || 1); return; } }
  if (P.answers && /^A starter plan built on the basics/.test(P.plan.summary || "")) { const hs = P.plan.habits; P.plan = starterPlan(P.answers, P.plan); if (Array.isArray(hs) && hs.length) P.plan.habits = hs; saveProfile(); }
  show("appScreen", how); drawAll(); settle(); }
let settled = null;
function settle() { if (settled === U.id) return; settled = U.id; setTimeout(lkAsk, 9000); setTimeout(() => { loadCircles(); pendingCircle(); if (!MEM) loadMembership(); pushBoot(); loadPlaces().then(() => geoWatch()); }, 900); }

/* ---------- welcome ---------- */
let carT = null, carI = 0, carHeld = false;
function showWelcome(how) { show("welScreen", how); maybeInstall(); setSlide(0, true); clearInterval(carT); carHeld = false;
  carT = setInterval(() => { if (!carHeld && !$("welScreen").hidden) setSlide((carI + 1) % 3); }, 6500); }
function setSlide(i, jump) { const car = $("welCar"); carI = i;
  car.scrollTo({ left: i * car.clientWidth, behavior: jump || RM ? "auto" : "smooth" }); markSlide(i); }
function markSlide(i) { const sl = $("welCar").children;
  [...sl].forEach((s, k) => { if (k === i && !s.classList.contains("on")) { s.classList.remove("on"); void s.offsetWidth; s.classList.add("on"); } else if (k !== i) s.classList.remove("on"); });
  [...$("welDots").children].forEach((d, k) => d.classList.toggle("on", k === i)); }
let scT; $("welCar").addEventListener("scroll", () => { clearTimeout(scT); scT = setTimeout(() => { const c = $("welCar"), i = Math.round(c.scrollLeft / c.clientWidth); if (i !== carI) { carI = i; markSlide(i); haptic(); } }, 90); }, { passive: true });
["touchstart", "pointerdown"].forEach(ev => $("welCar").addEventListener(ev, () => { carHeld = true; }, { passive: true }));
$("welStart").addEventListener("click", () => { haptic(); showLogin(1, true); });
$("welLogin").addEventListener("click", () => showLogin(1, false));

/* ---------- invites ---------- */
const JOIN = (() => { const m = (location.search + location.hash).match(/[?&#]join=([A-Za-z0-9]{4,12})/);
  if (m) { try { localStorage.setItem("gu_join", m[1].toUpperCase()); } catch (e) {} }
  try { return localStorage.getItem("gu_join") || ""; } catch (e) { return ""; } })();
if (JOIN && $("welStart")) $("welStart").textContent = "Accept your invite";
(() => { const m = (location.search + location.hash).match(/[?&#]circle=([A-Za-z0-9]{4,12})/); if (m) { try { localStorage.setItem("gu_circle", m[1].toUpperCase()); } catch (e) {} } })();
let invT, INVOK = null;
/* invite gate: on "create account", only the code shows until it checks out, then email + password slide in */
let GATEOK = false;
function gate() { const open = !SIGNUP || GATEOK, was = !$("flEmail").hidden;
  $("flEmail").hidden = !open; $("flPass").hidden = !open; $("pwMeter").hidden = !SIGNUP || !open;
  $("liLbl").textContent = SIGNUP ? (open ? "Create account" : "Continue") : "Sign in";
  if (SIGNUP) { $("authTitle").textContent = open ? "Create your account." : "Got an invite?";
    $("authSub").textContent = open ? "Takes 10 seconds. Then we build your plan." : "Wakora Lab is invite-only. Enter the code from whoever invited you."; }
  if (open && !was && SIGNUP) { ["flEmail", "flPass"].forEach((f, i) => { const el = $(f); el.classList.remove("reveal"); void el.offsetWidth; el.style.setProperty("--rd", i * 0.08 + "s"); el.classList.add("reveal"); }); } }
async function checkInv() { const c = $("liInvite").value.trim().toUpperCase(), n = $("invNote");
  INVOK = null; n.className = "inv-note"; n.hidden = !SIGNUP;
  if (c.length < 4) { n.textContent = "No code? Ask a member to send you their invite link."; GATEOK = false; gate(); return; }
  n.textContent = "Checking…";
  try { const { data } = await sb.rpc("check_invite", { c }); if (c !== $("liInvite").value.trim().toUpperCase()) return;
    if (data && data.ok) { INVOK = c; n.classList.add("ok"); GATEOK = true; gate(); n.textContent = data.by ? "✓ Invited by " + data.by + (data.no === 1 ? " · Founder of Wakora Lab" : data.no ? " · member No. " + String(data.no).padStart(3, "0") : "") : "✓ Invite accepted"; }
    else { GATEOK = false; gate(); n.classList.add("bad"); n.textContent = "That code doesn't work. Ask whoever invited you for their link."; } }
  catch (e) { n.textContent = ""; } }
const pad3 = n => String(n || 0).padStart(3, "0");
const joinUrl = c => location.origin + location.pathname.replace(/index\.html$/, "") + "?join=" + c;
let MEM = null;
async function loadMembership() { if (DEMO && !sb.rpc) return null; try { const { data } = await sb.rpc("my_membership"); MEM = data || null; try { if (MEM && MEM.no) localStorage.setItem("gu_mno", MEM.no); } catch (er) {} } catch (e) { MEM = null; } return MEM; }
const W_SVG = (ink, fill) => `<svg class="w" viewBox="0 0 164 132" aria-hidden="true"><polyline points="12,36 44,114 74,60 104,114 150,10" fill="none" stroke="${ink}" stroke-width="24" stroke-linejoin="miter" stroke-miterlimit="10"/><polyline points="12,36 44,114 74,60 104,114 150,10" fill="none" stroke="${fill}" stroke-width="7" stroke-linejoin="miter" stroke-miterlimit="10"/></svg>`;
const FMARK = '<svg viewBox="0 0 164 132" aria-hidden="true"><polyline points="12,36 44,114 74,60 104,114 150,10" fill="none" stroke="currentColor" stroke-width="22"/></svg>';
const isFounder = u => !!(u && (u.founder || u.no === 1));
const FB = u => isFounder(u) ? `<span class="fbadge">${FMARK}Founder</span>` : "";
function memberCard(m) { const nm = (SP && (SP.display_name || SP.username)) || (P && P.name) || "Member", fnd = m.no === 1;
  return `<div class="mcard${fnd ? " fnd" : ""}">${fnd ? W_SVG("#c6f432", "#121412") : W_SVG("#121412", "#c6f432")}
    <div><div class="mc-k">Wakora Lab · ${fnd ? "Founder" : "Member"}</div><div class="mc-n">No. ${pad3(m.no)}</div></div>
    <div class="mc-b"><span><b>${esc(nm)}</b><br>${fnd ? "Built Wakora Lab" : m.by ? "Invited by " + esc(m.by) : "Founding member"}</span><span style="text-align:right"><span class="mc-t" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span>Since ${new Date(m.joined || Date.now()).toLocaleDateString(undefined, { month: "short", year: "numeric" })}</span></div></div>`; }
async function openInvite() { haptic(); const m = MEM || await loadMembership();
  if (!m) { openSheet(`<h3>Invite people</h3><p class="mute">Your member card isn't ready yet. Try again in a moment.</p>`); return; }
  const url = joinUrl(m.code), ppl = m.people || [];
  openSheet(`<h3 style="margin-top:0">Your invite</h3><p class="mute small" style="margin-top:-6px">Wakora Lab is invite-only. Anyone with your link can join, and they get their own link too.</p>
    ${memberCard(m)}
    <div class="inv-link"><code>${esc(url.replace(/^https?:\/\//, ""))}</code></div>
    <p class="mute small" style="text-align:center;margin:0">or have them type your code</p><div class="inv-code">${esc(m.code)}</div>
    <div class="inv-btns" style="margin-top:12px"><button class="btn acc" type="button" id="invShare">Share</button><button class="btn" type="button" id="invCopy">Copy link</button><button class="btn" type="button" id="invQr">QR code</button></div>
    <div id="qrSlot"></div>
    <div class="inv-ppl"><p class="set-lbl">People you brought in · ${ppl.length}</p>${ppl.length ? ppl.map(x => `<div class="row">${AV({ username: x.username || "?", display_name: x.name, avatar_path: x.avatar }, "")}<span><b>${esc(x.name || x.username || "New member")}</b><br><small class="mute">${x.username ? "@" + esc(x.username) + " · " : ""}${ago(x.at)}</small></span><span class="no">No. ${pad3(x.no)}</span></div>`).join("") : `<p class="mute small">Nobody yet. Send your link to the people you want to lock in with.</p>`}</div>`, null, 1);
  INVURL = url; }
let INVURL = "";
function loadQrLib() { return window.qrcode ? Promise.resolve() : new Promise((ok, no) => { const s = document.createElement("script"); s.src = "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js"; s.onload = ok; s.onerror = no; document.head.appendChild(s); }); }
document.addEventListener("click", async e => {
  if (e.target.closest("#invOpen, .invOpen")) { openInvite(); return; }
  if (e.target.closest("#invShare")) { haptic(); const d = { title: "Wakora Lab", text: "You're invited to Wakora Lab. Lock in with me.", url: INVURL };
    if (navigator.share) { try { await navigator.share(d); } catch (er) {} } else { try { await navigator.clipboard.writeText(INVURL); toast("Link copied"); } catch (er) { toast(INVURL); } } }
  if (e.target.closest("#invCopy")) { try { await navigator.clipboard.writeText(INVURL); haptic("ok"); toast("Invite link copied"); } catch (er) { toast(INVURL); } }
  if (e.target.closest("#invQr")) { const slot = $("qrSlot"); if (slot.innerHTML) { slot.innerHTML = ""; return; }
    try { await loadQrLib(); const q = window.qrcode(0, "M"); q.addData(INVURL); q.make(); slot.innerHTML = `<div class="qrbox">${q.createSvgTag({ cellSize: 6, margin: 0, scalable: true })}</div><p class="mute small" style="text-align:center">Let them scan it with their camera</p>`; haptic("ok"); }
    catch (er) { toast("Couldn't load the QR code. Share the link instead.", 1); } } });


/* ---------- frictionless install ---------- */
const UA = navigator.userAgent || "";
const IOS = /iPhone|iPad|iPod/.test(UA) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const ANDROID = /Android/.test(UA);
const INAPP = /Instagram|FBAN|FBAV|FB_IAB|TikTok|musical_ly|Bytedance|Snapchat|Line\/|Twitter|LinkedInApp|GSA\/|Pinterest|Discord/.test(UA);
const STANDALONE = (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
const FORCE_INST = /[?&]install/.test(location.search);
let BIP = null; addEventListener("beforeinstallprompt", e => { e.preventDefault(); BIP = e; const b = $("instGo"); if (b) b.hidden = false; });
addEventListener("appinstalled", () => { closeInstall(); toast("Installed. Open Wakora Lab from your Home Screen."); });
const needsInstall = () => FORCE_INST || ((IOS || ANDROID) && !STANDALONE);
const SHARE_IC = '<svg class="ic" viewBox="0 0 24 24"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
const PLUS_IC = '<svg class="ic" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';
function installHtml() { const url = location.href, code = JOIN;
  const head = `<div class="inst-icon"><img src="icon-192.png" alt=""><span>Wakora Lab</span></div><h2>Get the app</h2><p class="mute">No App Store, nothing to download. It goes right on your Home Screen and opens full screen like any other app.</p>`;
  const codeBox = code ? `<div class="inst-code"><span>Your invite code</span><b>${esc(code)}</b><button class="linkbtn" type="button" id="instCopy">Copy</button></div>` : "";
  let body;
  if (INAPP && IOS) body = `<div class="inst-warn">You opened this inside another app. Those can't install apps, so open it in Safari first.</div>
      <a class="btn acc big" id="instSafari" href="x-safari-${esc(url)}">Open in Safari</a>
      <p class="mute small" style="text-align:center">Didn't open? Tap <b>•••</b> or the compass icon, then <b>Open in browser</b>.</p><button class="btn" type="button" id="instLink">Copy link</button>`;
  else if (INAPP && ANDROID) body = `<div class="inst-warn">You opened this inside another app. Open it in Chrome to install.</div>
      <a class="btn acc big" href="intent://${esc(url.replace(/^https?:\/\//, ""))}#Intent;scheme=https;package=com.android.chrome;end">Open in Chrome</a><button class="btn" type="button" id="instLink">Copy link</button>`;
  else if (IOS) body = `<ol class="inst-steps">
      <li><span class="n">1</span><span>Tap <b>Share</b> ${SHARE_IC} in Safari's bar<small>On newer iPhones tap <b>•••</b> first, then Share</small></span></li>
      <li><span class="n">2</span><span>Scroll down, tap <b>Add to Home Screen</b> ${PLUS_IC}</span></li>
      <li><span class="n">3</span><span>Tap <b>Add</b>, then open <b>Wakora Lab</b> from your Home Screen</span></li></ol>
      <div class="inst-arrow" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 4v15M6 13l6 6 6-6"/></svg></div>`;
  else body = `<button class="btn acc big" type="button" id="instGo"${BIP ? "" : " hidden"}>Install Wakora Lab</button>
      <ol class="inst-steps"${BIP ? " hidden" : ""} id="instManual"><li><span class="n">1</span><span>Tap <b>⋮</b> in Chrome</span></li><li><span class="n">2</span><span>Tap <b>Install app</b> or <b>Add to Home screen</b></span></li><li><span class="n">3</span><span>Open <b>Wakora Lab</b> from your Home Screen</span></li></ol>`;
  return `<div class="inst-card">${head}${codeBox}${body}<button class="linkbtn" type="button" id="instSkip">Continue in the browser instead</button></div>`; }
function openInstall() { let ov = $("instOv"); if (!ov) { ov = document.createElement("div"); ov.id = "instOv"; document.body.appendChild(ov); }
  ov.innerHTML = installHtml(); ov.hidden = false; requestAnimationFrame(() => ov.classList.add("on")); }
function closeInstall() { const ov = $("instOv"); if (!ov) return; ov.classList.remove("on"); setTimeout(() => { ov.hidden = true; }, 350); }
function maybeInstall() { if (!needsInstall()) return; try { if (sessionStorage.getItem("gu_inst_skip")) return; } catch (e) {} setTimeout(openInstall, 700); }
document.addEventListener("click", async e => {
  if (e.target.closest("#instSkip")) { haptic(); try { sessionStorage.setItem("gu_inst_skip", "1"); } catch (er) {} closeInstall(); }
  if (e.target.closest("#instCopy")) { try { await navigator.clipboard.writeText(JOIN); haptic("ok"); toast("Code copied"); } catch (er) {} }
  if (e.target.closest("#instLink")) { try { await navigator.clipboard.writeText(location.href); haptic("ok"); toast("Link copied. Paste it in Safari or Chrome."); } catch (er) { toast(location.href); } }
  if (e.target.closest("#instGo") && BIP) { haptic(); BIP.prompt(); try { await BIP.userChoice; } catch (er) {} BIP = null; }
  if (e.target.closest("#instOpen, .instOpen")) { haptic(); openInstall(); }
  if (e.target.closest("#instBannerX")) { try { localStorage.setItem("gu_inst_banner", "x"); } catch (er) {} const b = $("instBanner"); if (b) b.remove(); }
  if (e.target.closest("#invPaste")) { try { const t = (await navigator.clipboard.readText() || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12); if (t) { $("liInvite").value = t; checkInv(); haptic("ok"); } } catch (er) { toast("Couldn't read the clipboard. Type the code instead.", 1); } } });
function drawInstallBanner() { const host = $("v-today"); if (!host || $("instBanner") || !needsInstall()) return; try { if (localStorage.getItem("gu_inst_banner")) return; } catch (e) {}
  const b = document.createElement("div"); b.className = "card inst-banner"; b.id = "instBanner";
  b.innerHTML = `<img src="icon-192.png" alt=""><span><b>Put Wakora Lab on your Home Screen</b><small class="mute">Opens full screen, like a real app</small></span><button class="btn acc sm instOpen" type="button">Add</button><button class="linkbtn" type="button" id="instBannerX" aria-label="Dismiss">✕</button>`;
  const at = $("circleCard"); (at ? at.parentElement : host).insertBefore(b, at || null); }

/* ---------- auth ---------- */
let SIGNUP = false;
function showLogin(how, up) { setMode(!!up, true); $("authLogin").hidden = false; $("authSet").hidden = true; $("authBack").hidden = false; show("authScreen", how); }
function showSetPass() { $("authLogin").hidden = true; $("authSet").hidden = false; $("authBack").hidden = true; show("authScreen", "up"); }
function setMode(up, quiet) { SIGNUP = up;
  $("authTitle").textContent = up ? "Create your account." : "Welcome back.";
  $("authSub").textContent = up ? "Takes 10 seconds. Then we build your plan." : "Sign in to pick up where you left off.";
  $("liLbl").textContent = up ? "Create account" : "Sign in";
  $("liPass").autocomplete = up ? "new-password" : "current-password";
  $("forgotBtn").parentElement.hidden = up; $("pwMeter").hidden = !up; meter();
  $("flInvite").hidden = !up; $("invNote").hidden = !up; if (up) { if (!$("liInvite").value && JOIN) $("liInvite").value = JOIN; checkInv(); }
  $("modeBtn").innerHTML = up ? "Have an account? <b>Sign in</b>" : "Got an invite? <b>Create an account</b>"; gate();
  authErr("");
  if (!quiet) { const a = $("authScreen"); a.classList.remove("stg"); void a.offsetWidth; a.classList.add("stg"); } }
function authErr(msg, field) { $("liErr").textContent = msg || ""; ["flInvite", "flEmail", "flPass"].forEach(f => $(f).classList.toggle("bad", !!msg && f === field));
  if (msg) { haptic("err"); const f = $("loginForm"); f.classList.remove("shake"); void f.offsetWidth; f.classList.add("shake"); } }
function busy(b, on) { b.classList.toggle("busy", on); b.disabled = on; }
function meter() { const p = $("liPass").value; let s = 0; if (p.length >= 8) s++; if (p.length >= 12) s++; if (/[A-Z]/.test(p) && /[a-z]/.test(p)) s++; if (/\d|[^\w]/.test(p)) s++; $("pwMeter").dataset.s = p ? Math.max(1, s) : 0; }
$("liInvite").addEventListener("input", () => { clearTimeout(invT); invT = setTimeout(checkInv, 350); if ($("liErr").textContent) authErr(""); });
$("liPass").addEventListener("input", () => { meter(); if ($("liErr").textContent) authErr(""); });
$("liEmail").addEventListener("input", () => { if ($("liErr").textContent) authErr(""); });
$("liEye").addEventListener("click", () => { const i = $("liPass"), sh = i.type === "password"; i.type = sh ? "text" : "password"; $("liEye").setAttribute("aria-label", sh ? "Hide password" : "Show password"); $("liEye").style.color = sh ? "var(--acc)" : ""; });
$("modeBtn").addEventListener("click", () => setMode(!SIGNUP));
$("authBack").addEventListener("click", () => { document.activeElement && document.activeElement.blur(); showWelcome(-1); });
$("loginForm").addEventListener("submit", async e => { e.preventDefault(); document.activeElement && document.activeElement.blur();
  if (SIGNUP && !GATEOK) { const b0 = $("liBtn"); if ($("liInvite").value.trim().length < 4) return authErr("Enter your invite code.", "flInvite");
    busy(b0, true); await checkInv(); busy(b0, false); if (!GATEOK) return authErr("That invite code doesn't work.", "flInvite"); setTimeout(() => $("liEmail").focus(), 350); return; }
  const email = $("liEmail").value.trim(), password = $("liPass").value;
  if (!/^\S+@\S+\.\S+$/.test(email)) return authErr("Enter a valid email.", "flEmail");
  if (!password) return authErr("Enter your password.", "flPass");
  if (SIGNUP && password.length < 8) return authErr("Use at least 8 characters.", "flPass");
  const code = $("liInvite").value.trim().toUpperCase();
  if (SIGNUP && code.length < 4) return authErr("You need an invite code to join.", "flInvite");
  const b = $("liBtn"); busy(b, true); haptic();
  if (SIGNUP && INVOK !== code) { await checkInv(); if (INVOK !== code) { busy(b, false); return authErr("That invite code doesn't work.", "flInvite"); } }
  let { data, error } = SIGNUP ? await sb.auth.signUp({ email, password, options: { data: { invite: code } } }) : await sb.auth.signInWithPassword({ email, password });
  busy(b, false);
  if (error && SIGNUP && /database error|invite/i.test(error.message)) return authErr("That invite code doesn't work. Ask whoever invited you for their link.", "flInvite");
  if (!error && SIGNUP) { try { localStorage.removeItem("gu_join"); localStorage.setItem("gu_newmem", "1"); } catch (er) {} }
  if (error) return authErr(/invalid login/i.test(error.message) ? "Wrong email or password." : /already registered|already exists/i.test(error.message) ? "That email already has an account. Sign in instead." : /rate|seconds/i.test(error.message) ? "Too many tries. Wait a minute and try again." : error.message, /password/i.test(error.message) ? "flPass" : "flEmail");
  if (SIGNUP && !data.session) { toast("Check your email to confirm your account, then sign in."); setMode(false); return; }
  haptic("ok");
  U = data.user; $("liPass").value = ""; meter(); try { await loadAll(); } catch (err) { toast("Signed in, but couldn't load your data.", 1); } enter(1); });
$("forgotBtn").addEventListener("click", async () => { const em = $("liEmail").value.trim(); if (!/^\S+@\S+\.\S+$/.test(em)) { authErr("Type your email first, then tap Forgot password.", "flEmail"); $("liEmail").focus(); return; }
  const b = $("forgotBtn"); b.disabled = true; b.textContent = "Sending…";
  const { error } = await sb.auth.resetPasswordForEmail(em, { redirectTo: location.origin + location.pathname });
  b.disabled = false; b.textContent = "Forgot password?";
  if (error) authErr(/rate|limit|seconds/i.test(error.message) ? "Too many emails sent. Wait a bit and try again." : error.message);
  else { haptic("ok"); toast("If that email has an account, a reset link is on the way. Check spam too."); } });
$("setForm").addEventListener("submit", async e => { e.preventDefault(); const pw = $("spPass").value;
  if (pw.length < 8) { $("spErr").textContent = "Use at least 8 characters."; haptic("err"); return; }
  const b = $("spBtn"); busy(b, true); const { error } = await sb.auth.updateUser({ password: pw }); busy(b, false);
  if (error) { $("spErr").textContent = error.message; haptic("err"); return; }
  haptic("ok"); $("spPass").value = ""; toast("Password saved."); try { await loadAll(); } catch (err) {} enter(1); });
if (!DEMO) sb.auth.onAuthStateChange((ev, s) => { if (ev === "PASSWORD_RECOVERY") { U = s && s.user; showSetPass(); } if (ev === "SIGNED_OUT") { U = null; showWelcome("up"); } });

/* ---------- onboarding ---------- */
const ICONS = {
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  body: '<path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  gym: '<path d="M6 7v10M18 7v10M3 9.5v5M21 9.5v5M6 12h12"/>',
  food: '<path d="M7 3v8a2 2 0 0 0 4 0V3M9 11v10M17 3c-2 2-2 6 0 8v10"/>',
  drop: '<path d="M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M18 6l-2.5 2.5M8.5 15.5L6 18"/>',
  moon: '<path d="M20 15A8 8 0 1 1 9 4a6.5 6.5 0 0 0 11 11z"/>',
  hair: '<path d="M4 20c0-9 3.5-15 8-15s8 6 8 15M8 20c0-6 1.5-10 4-10s4 4 4 10"/>'
};
const GOALS = ["Build muscle", "Lose fat", "Clear skin", "Fade dark marks", "Fix my sleep", "Fix under-eyes", "Better hair", "Better style", "Whiter teeth", "Better posture", "More confidence"];
const STEPS = [
  { ic: "user", sec: "The basics", g: "start", t: "Who are you?", s: "Two quick screens and you're in.", f: [{ k: "name", type: "text", label: "First name", ph: "First name", req: 1 }, { k: "age", type: "number", label: "Age (18 and up)", ph: "Age", req: 1 }] },
  { ic: "body", sec: "The basics", g: ["start", "body"], t: "Your body.", s: "Helps the coach get your food and training right.", f: [{ k: "sex", type: "choice", label: "Sex", o: ["Male", "Female", "Skip"] }, { k: "height", type: "text", label: "Height", ph: "5'10\"", half: 1, req: 1 }, { k: "weight", type: "number", label: "Weight (lb)", half: 1, req: 1 }] },
  { ic: "target", sec: "Your goals", g: "goals", t: "What do you want to change?", s: "Pick everything that matters to you.", f: [{ k: "goals", type: "multi", o: GOALS, req: 1 }] },
  { ic: "spark", sec: "Your goals", g: "goals", t: "What are you building in your life right now?", s: "School, a business, a skill, getting healthy. One or two lines is enough.", f: [{ k: "life", type: "textarea", ph: "e.g. pass calc and get my first 10 clients" }, { k: "health", type: "multi", label: "Anything health-wise?", o: ["More energy", "Less stress", "Eat cleaner", "Walk more", "Drink less", "Better focus"] }] },
  { ic: "spark", sec: "Money", g: "money", t: "What do you want with money?", s: "Only you see this.", f: [{ k: "money", type: "multi", o: ["Save more", "Pay off debt", "Stop impulse buying", "Start a side hustle", "Grow my income", "Learn how money works"], req: 1 }] },
  { ic: "target", sec: "Money", g: "money", t: "Any number you're chasing?", s: "Optional. It keeps your routine pointed at something.", f: [{ k: "money_goal", type: "textarea", ph: "e.g. save $1,000 by March" }] },
  { ic: "cal", sec: "Your day", g: "sleep", t: "Anything fixed in your week?", s: "Work, school, shifts. The AI plans your sleep around this.", f: [{ k: "schedule", type: "textarea", ph: "e.g. work 9 to 5, classes Mon/Wed 8am, shifts change weekly" }] },
  { ic: "clock", sec: "Your day", g: "sleep", t: "Your sleep window.", s: "Let the AI pick times that fit your week, or set your own.", sleepAI: 1, f: [{ k: "wake", type: "time", label: "Wake up", half: 1 }, { k: "bed", type: "time", label: "Lights out", half: 1 }] },
  { ic: "gym", sec: "Training", g: "training", t: "Where can you train?", f: [{ k: "train_where", type: "choice", o: ["Gym", "Home only", "Not training yet"] }] },
  { ic: "gym", sec: "Training", g: "training", t: "How many days a week?", s: "Be realistic. Consistency beats volume.", f: [{ k: "train_days", type: "choice", o: ["2", "3", "4", "5"] }], when: a => a.train_where !== "Not training yet" },
  { ic: "gym", sec: "Training", g: "training", t: "What kind of training do you like?", s: "Your workouts get built around this and your goal.", f: [{ k: "train_style", type: "multi", o: ["Lifting / bodybuilding", "Calisthenics / bodyweight", "Athletic / sports", "Running / cardio", "Yoga / mobility", "Not sure, pick for me"] }], when: a => a.train_where !== "Not training yet" },
  { ic: "gym", sec: "Training", g: "training", t: "Your training experience?", f: [{ k: "train_level", type: "choice", o: ["New", "Some", "Experienced"] }], when: a => a.train_where !== "Not training yet" },
  { ic: "gym", sec: "Training", g: "training", t: "How much cardio do you do?", s: "Runs, bike, long walks, sports. It changes how much you need to eat.", f: [{ k: "cardio", type: "choice", o: ["None", "1 to 2 days", "3 to 4 days", "5+ days"] }] },
  { ic: "user", sec: "Your day", g: "training", t: "What's the rest of your day like?", f: [{ k: "activity", type: "choice", o: ["Mostly sitting", "On my feet some", "On my feet all day"] }] },
  { ic: "food", sec: "Food", g: "food", t: "What do you want from your food?", s: "Your meals and portions get built around this.", f: [{ k: "diet_goal", type: "choice", o: a => isMinor(a) ? ["Build muscle", "Eat better"] : ["Bulk", "Lose fat", "Maintain", "Recomp"] }] },
  { ic: "food", sec: "Food", g: "food", t: "How do you usually eat?", f: [{ k: "cooking", type: "multi", o: ["I cook", "Family cooks", "Eat out a lot"] }, { k: "appetite", type: "choice", label: "Appetite", o: ["Small", "Normal", "Big"], wide: 1 }] },
  { ic: "food", sec: "Food", g: "food", t: "Any foods to avoid?", s: "Optional. Allergies, dislikes, budget.", f: [{ k: "avoid", type: "text", label: "Won't eat", ph: "e.g. seafood, pork, none" }, { k: "budget", type: "number", label: "Food budget per week ($)" }] },
  { ic: "drop", sec: "Skin", g: "skin", t: "What's your skin type?", f: [{ k: "skin_type", type: "choice", o: ["Oily", "Dry", "Combination", "Normal", "Not sure"] }] },
  { ic: "drop", sec: "Skin", g: "skin", t: "Any skin concerns?", f: [{ k: "skin", type: "multi", o: ["Acne", "Dark marks", "Scars / texture", "Redness", "Under-eye circles", "Puffy eyes", "Dryness", "None"] }, { k: "products", type: "textarea", label: "Products you already use (optional)", ph: "e.g. a cleanser, moisturizer, sunscreen" }] },
  { ic: "moon", sec: "Habits", g: "habits", t: "Any habits holding you back?", s: "Be honest. Nobody else sees this.", f: [{ k: "habits", type: "multi", o: ["Caffeine after noon", "Phone in bed", "Soda / sweets", "Late-night snacks", "Vape / nicotine", "Staying up late", "None of these"] }] },
  { ic: "hair", sec: "Style", g: "skin", t: "Your hair type?", f: [{ k: "hair", type: "choice", o: ["Straight", "Wavy", "Curly", "Coily", "Short / buzzed"] }] },
  { ic: "spark", sec: "Style", g: "skin", t: "Want help with anything else?", s: "Optional extras for your plan.", f: [{ k: "extras", type: "multi", o: ["Teeth", "Scent", "Posture", "Wardrobe", "Looking good on camera"] }, { k: "notes", type: "textarea", label: "Anything else we should know?", ph: "Optional" }] },
];
let ob = { i: 0, a: {} };
const live = () => STEPS.filter(st => !st.when || st.when(ob.a)).filter(st => [].concat(st.g).includes(ob.sec || "start")).map(st => st.f.some(f => typeof f.o === "function") ? Object.assign({}, st, { f: st.f.map(f => typeof f.o === "function" ? Object.assign({}, f, { o: f.o(ob.a) }) : f) }) : st);
const isAuto = st => st.f.length === 1 && st.f[0].type === "choice";
const isOpt = st => !st.f.some(f => f.req) && !isAuto(st);
function startOnboarding(prev, how, sec) { ob = { i: 0, a: Object.assign({}, prev || {}), sec: sec || "start" }; show("obScreen", how); drawStep(0); }
function drawStep(dir) {
  const L = live(), st = L[ob.i], a = ob.a, n = L.length;
  $("obBar").style.width = ((ob.i + 1) / n * 100) + "%";
  $("obBack").style.visibility = ob.i || (P && P.plan) ? "visible" : "hidden";
  $("obSkip").style.visibility = isOpt(st) && ob.i < n - 1 ? "visible" : "hidden";
  $("obFoot").classList.toggle("gone", isAuto(st));
  $("obNext").querySelector(".bl").textContent = ob.i === n - 1 ? (ob.sec === "start" ? "Let's go" : "Save") : "Continue";
  let d = 0.5; const nd = () => (d += 0.06).toFixed(2) + "s";
  const fld = f => {
    const lab = f.label ? `<span>${esc(f.label)}</span>` : "";
    if (f.type === "choice" || f.type === "multi") {
      const short = f.o.every(o => o.length <= 2), cls = f.k === "sex" ? "three" : short ? "nums" : f.type === "multi" && f.o.length > 4 ? "grid" : "list";
      return `<div class="field" style="animation-delay:${nd()}">${lab}<div class="opts ${cls}" data-k="${f.k}" data-type="${f.type}">${f.o.map(o => { const on = f.type === "multi" ? (a[f.k] || []).includes(o) : a[f.k] === o;
        return `<button type="button" class="opt${on ? " on" : ""}" style="animation-delay:${nd()}" data-v="${esc(o)}" aria-pressed="${on}"><span>${esc(o)}</span><span class="ck"><svg viewBox="0 0 12 12"><path d="M2.5 6.2l2.4 2.4 4.6-4.8"/></svg></span></button>`; }).join("")}</div></div>`; }
    const ent = f.type === "textarea" ? "" : ' enterkeyhint="next"';
    if (f.type === "textarea") return `<label class="field" style="animation-delay:${nd()}">${lab}<textarea data-k="${f.k}" placeholder="${esc(f.ph || "")}">${esc(a[f.k] || "")}</textarea></label>`;
    return `<label class="field" style="animation-delay:${nd()}">${lab}<input data-k="${f.k}"${ent} class="${f.big ? "huge" : ""}" type="${f.type === "number" ? "number" : f.type === "time" ? "time" : "text"}" ${f.type === "number" ? 'inputmode="numeric"' : ""} ${f.k === "name" ? 'autocomplete="given-name" autocapitalize="words"' : ""} placeholder="${esc(f.ph || "")}" value="${esc(a[f.k] || "")}"></label>`;
  };
  let body = "", half = [];
  const flush = () => { if (half.length) { body += `<div class="row2">${half.join("")}</div>`; half = []; } };
  st.f.forEach(f => { if (f.half) half.push(fld(f)); else { flush(); body += fld(f); } }); flush();
  const words = st.t.split(" ").map((w, k) => `<span class="w" style="animation-delay:${(0.15 + k * 0.07).toFixed(2)}s">${esc(w)}</span>`).join(" ");
  const el = document.createElement("div");
  el.className = "ob-step" + (dir ? dir > 0 ? " enR" : " enL" : "");
  const aiBtn = st.sleepAI ? `<button type="button" class="aibtn" id="obSleepAI" style="animation:stIn .8s var(--spring) .7s both"><svg class="ic" viewBox="0 0 24 24"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M18 6l-2.5 2.5M8.5 15.5L6 18"/></svg><span class="bl">Suggest times for me</span><span class="spin"></span></button><div id="obSleepOut"></div>` : "";
  el.innerHTML = `<div class="ob-ic"><svg viewBox="0 0 24 24">${ICONS[st.ic] || ICONS.spark}</svg></div><p class="eyebrow">${esc(st.sec || "")}</p><h1>${words}</h1>${st.s ? `<p class="lead">${esc(st.s)}</p>` : ""}${aiBtn}${body}`;
  const stage = $("obStep"), old = [...stage.children];
  old.forEach(o => { if (dir && !RM) { o.className = "ob-step " + (dir > 0 ? "lvL" : "lvR"); setTimeout(() => o.remove(), 420); } else o.remove(); });
  stage.appendChild(el); window.scrollTo(0, 0); valid();
}
function readStep() { const cur = $("obStep").lastElementChild; if (!cur) return; cur.querySelectorAll("input[data-k],textarea[data-k]").forEach(el => { ob.a[el.dataset.k] = el.value.trim(); }); }
function missing() { const st = live()[ob.i]; return st.f.find(f => f.req && (!ob.a[f.k] || (Array.isArray(ob.a[f.k]) && !ob.a[f.k].length))); }
function valid() { readStep(); $("obNext").disabled = !!missing(); }
$("obStep").addEventListener("input", valid);
$("obStep").addEventListener("keydown", e => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); e.target.blur(); if (!$("obNext").disabled) $("obNext").click(); } });
$("obStep").addEventListener("click", e => { const b = e.target.closest(".opt"); if (!b) return; const box = b.parentElement, k = box.dataset.k, v = b.dataset.v;
  if (box.dataset.type === "multi") { let arr = ob.a[k] || []; arr = arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v];
    if (v.startsWith("None")) arr = arr.includes(v) ? [v] : []; else arr = arr.filter(x => !x.startsWith("None")); ob.a[k] = arr; }
  else ob.a[k] = v;
  haptic(); b.classList.remove("pop"); void b.offsetWidth; b.classList.add("pop");
  box.querySelectorAll(".opt").forEach(o => { const on = box.dataset.type === "multi" ? (ob.a[k] || []).includes(o.dataset.v) : ob.a[k] === o.dataset.v; o.classList.toggle("on", on); o.setAttribute("aria-pressed", on); });
  valid();
  if (isAuto(live()[ob.i])) { const at = ob.i; setTimeout(() => { if (ob.i === at && !$("obScreen").hidden) advance(); }, 550); } });
function advance() { readStep(); const L = live();
  if (missing()) { haptic("err"); toast("Fill this in to continue."); return; }
  if (live()[ob.i].f.some(f => f.k === "age") && !(+ob.a.age >= 18 && +ob.a.age <= 100)) { haptic("err"); toast(+ob.a.age > 0 && +ob.a.age < 18 ? "Wakora is for ages 18 and up." : "Enter your real age.", 1); return; }
  if (ob.i < L.length - 1) { ob.i++; drawStep(1); } else finishSec(); }
$("obNext").addEventListener("click", () => { haptic(); advance(); });
$("obStep").addEventListener("click", async e => { const b = e.target.closest("#obSleepAI"); if (!b || b.disabled) return; haptic(); readStep(); busy(b, true);
  try { const r = await ai("sleep", { answers: ob.a }); const sg = r.sleep; haptic("ok");
    const cur = $("obStep").lastElementChild; const w = cur.querySelector('[data-k="wake"]'), bd = cur.querySelector('[data-k="bed"]'); if (w) w.value = to24(sg.wake); if (bd) bd.value = to24(sg.bed); readStep();
    $("obSleepOut").innerHTML = `<div class="sugbox"><b>${esc(sg.wake)} to ${esc(sg.bed)}</b>${sg.sleep_hours ? ` · ${esc(sg.sleep_hours)} h` : ""}<p class="small mute" style="margin:6px 0 0">${esc(sg.why || "")}</p></div>`; }
  catch (er) { haptic("err"); toast(er.message, 1); }
  busy(b, false); });
$("obSkip").addEventListener("click", () => { readStep(); if (ob.i < live().length - 1) { ob.i++; drawStep(1); } });
$("obBack").addEventListener("click", () => { readStep(); if (ob.i) { ob.i--; drawStep(-1); } else if (P && P.plan) { show("appScreen", -1); drawAll(); } });

/* ---------- plan building ---------- */
async function buildPlan() {
  document.activeElement && document.activeElement.blur();
  const scr = $("buildScreen"); scr.classList.remove("ready");
  $("bTitle").textContent = "Building your plan"; $("bSub").textContent = "This takes about 30 seconds."; $("bGo").hidden = true; $("bSteps").hidden = false;
  const lis = [...$("bSteps").children]; lis.forEach(li => li.className = "");
  show("buildScreen", "up");
  let pct = 0, k = 0; const ring = $("bRing"), setP = v => { pct = v; ring.style.strokeDashoffset = 534 * (1 - v / 100); $("bPct").textContent = Math.round(v) + "%"; };
  setP(0); lis[0].className = "act";
  const pi = setInterval(() => setP(pct + (92 - pct) * 0.045), 250);
  const t0 = Date.now(); const si = setInterval(() => { if (k < lis.length - 2) { lis[k].className = "ok"; haptic(); k++; lis[k].className = "act"; } }, 1600);
  let failed = null;
  try { const keep = keepOnRebuild(P && P.plan), base = starterPlan(ob.a), r = await ai("plan", { answers: ob.a, targets: base.targets.calories ? { calories: base.targets.calories, protein_g: base.targets.protein_g } : null }), np = Object.assign({}, base, r.plan, keep); np.targets = Object.assign({}, base.targets, r.plan.targets || {}); ["calories", "protein_g", "fat_g", "carbs_g"].forEach(k => { if (base.targets[k]) np.targets[k] = base.targets[k]; }); np.meals = safeMeals(r.plan.meals, base.meals, ob.a); if (isMinor(ob.a)) { delete np.targets.calories; delete np.targets.protein_g; } if (!Array.isArray(np.habits) || !np.habits.length) np.habits = starterHabits(ob.a);
    P = Object.assign({}, P, { id: U.id, name: ob.a.name, answers: ob.a, plan: np }); limitPlan(np, ob.a); saveProfile(); }
  catch (e) { failed = e;
    const fb = limitPlan(starterPlan(ob.a, P && P.plan), ob.a);
    P = Object.assign({}, P, { id: U.id, name: ob.a.name, answers: ob.a, plan: fb });
    await sb.from("profiles").upsert({ id: U.id, name: ob.a.name, answers: ob.a, plan: fb, updated_at: new Date().toISOString() }); }
  const left = 7000 - (Date.now() - t0); if (left > 0) await wait(left);
  clearInterval(pi); clearInterval(si); cache();
  for (; k < lis.length; k++) { lis[k].className = "ok"; if (k + 1 < lis.length) lis[k + 1].className = "act"; await wait(550); }
  setP(100); await wait(900);
  scr.classList.add("ready");
  $("bTitle").textContent = "Your plan is ready" + (ob.a.name ? ", " + ob.a.name + "." : ".");
  $("bSub").textContent = failed ? "Built from your answers. The AI couldn't be reached (" + String(failed.message || failed).slice(0, 80) + "), so you can rebuild it with AI later in Settings." : "Built around your goals, your schedule and your body.";
  await wait(900); $("bSteps").hidden = true; $("bGo").hidden = false;
}
$("bGo").addEventListener("click", () => { haptic("ok"); show("appScreen", "up"); drawAll(); settle(); setTimeout(confetti, 250); });

/* ---------- routing ---------- */
const VIEWS = ["today", "plan", "journal", "coach", "progress"];
let cur = -1;
function route() {
  if ($("appScreen").hidden) return;
  let h = location.hash.slice(1); if (h === "products" || h === "hustle" || h === "food") { const seg = h; history.replaceState(null, "", "#plan"); h = "plan"; setTimeout(() => planSeg(seg), 0); } if (h === "social") { history.replaceState(null, "", "#today"); h = "today"; setTimeout(() => hmTab(socTab === "friends" ? "circles" : socTab), 0); }
  const v = VIEWS.includes(h) ? h : "today", i = VIEWS.indexOf(v);
  if (cur !== i) paint(v); setTab(v); if (v === "coach") setTimeout(() => window.scrollTo(0, document.body.scrollHeight), 50); else window.scrollTo(0, 0);
}
function paint(v) { if (v === "today") drawRing(true); if (v === "plan") planSeg(sub); if (v === "progress") pgShow(pgTab); if (v === "journal") drawJournal(); }
/* the address is replaced, never stacked, so a swipe back can't fall through old pages */
function setTab(v, slid) { cur = VIEWS.indexOf(v); if (!slid) VIEWS.forEach(n => $("v-" + n).classList.remove("noan")); VIEWS.forEach(n => $("v-" + n).classList.toggle("on", n === v)); tabEls().forEach(a => a.classList.toggle("on", a.dataset.v === v)); pillAt(cur); $("composer").hidden = v !== "coach"; if (location.hash !== "#" + v) history.replaceState(null, "", location.pathname + location.search + "#" + v); }
addEventListener("hashchange", route);
addEventListener("resize", () => { const a = document.querySelectorAll(".tabbar a")[cur]; if (a) { $("pill").style.width = a.offsetWidth + "px"; $("pill").style.transform = "translateX(" + (a.offsetLeft - 6) + "px)"; } });

/* ---------- today ---------- */
let sel = today, shown = 0;
const day = () => (D[sel] = D[sel] || {});
const N = () => habits().length;
const LOCK = () => Math.max(1, Math.ceil(N() * 0.8));
const doneOf = k => { const r = D[k]; return r ? habits().filter(h => r[h.id]).length : 0; };
function streak() { let n = 0, d = kd(today); if (!lockedOn(today)) d.setDate(d.getDate() - 1); while (lockedOn(dkey(d))) { n++; d.setDate(d.getDate() - 1); } return n; }
function weekGym() { const d = kd(today), m = new Date(d); m.setDate(d.getDate() - ((d.getDay() + 6) % 7)); let n = 0; for (let x = new Date(m); x <= d; x.setDate(x.getDate() + 1)) { const r = D[dkey(x)]; if (r && r.gym) n++; } return n; }
const check = '<svg viewBox="0 0 16 16"><path d="M3 8.5l3 3 7-7"/></svg>';
function drawHead() {
  const d = kd(sel), isT = sel === today, hr = new Date().getHours(), nm = (P && P.name) || "";
  $("dateLbl").textContent = d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  $("hello").textContent = isT ? (hr < 12 ? "Morning" : hr < 17 ? "Afternoon" : "Evening") + (nm ? ", " + nm + "." : ".") : "Editing a past day";
  $("dTxt").textContent = isT ? "Today" : sel === shift(today, -1) ? "Yesterday" : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  $("dNext").disabled = isT; $("backToday").hidden = isT; $("nowCard").hidden = !isT; $("v-today").classList.toggle("past", !isT);
  $("meBtn").textContent = (nm || (U && U.email) || "?").trim().charAt(0).toUpperCase(); drawMe0();
}
let lastDone = null, lockT = null;
function drawRing(anim) {
  const done = doneOf(sel), n = N(), p = n ? done / n : 0, fg = $("ringfg");
  if (anim) { fg.style.transition = "none"; fg.style.strokeDashoffset = 540.4; fg.getBoundingClientRect(); fg.style.transition = ""; }
  requestAnimationFrame(() => { fg.style.strokeDashoffset = 540.4 * (1 - p); });
  const target = Math.round(p * 100), from = anim ? 0 : shown, t0 = performance.now();
  (function tick(t) { const k = RM ? 1 : Math.min(1, (t - t0) / 700); $("pct").textContent = Math.round(from + (target - from) * (1 - (1 - k) ** 3)) + "%"; if (k < 1) requestAnimationFrame(tick); else shown = target; })(t0);
  $("cnt").textContent = done + " of " + n;
  $("v-today").classList.toggle("locked", n > 0 && done === n);
  if (sel === today && n) { if (lastDone !== null && lastDone < LOCK() && done >= LOCK()) { clearTimeout(lockT); lockT = setTimeout(() => pushNote({ type: "locked", d: today }), 4000); } lastDone = done; }
  drawHero(); drawTiles(); if (sel === today) syncStreak();
}
function sparks(el) { if (RM || !el) return; const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  for (let k = 0; k < 10; k++) { const s = document.createElement("i"); s.className = "spark"; const a = k / 10 * Math.PI * 2, d = 24 + Math.random() * 18;
    s.style.cssText = `left:${cx}px;top:${cy}px;--x:${Math.cos(a) * d}px;--y:${Math.sin(a) * d}px`; document.body.appendChild(s); setTimeout(() => s.remove(), 600); } }
function confetti() { if (RM) return; const cols = ["#ddff7a", "#c6f432", "#a6cb33", "#eeece6", "#8fd6ae"];
  for (let k = 0; k < 60; k++) { const c = document.createElement("i"); c.className = "conf";
    c.style.cssText = `left:${Math.random() * 100}vw;background:${cols[k % 5]};--x:${((Math.random() - .5) * 160).toFixed(0)}px;--r:${(Math.random() * 720 - 360).toFixed(0)}deg;--d:${(1.6 + Math.random() * 1.2).toFixed(2)}s;--w:${(Math.random() * .25).toFixed(2)}s`;
    document.body.appendChild(c); setTimeout(() => c.remove(), 3300); } }
$("list").addEventListener("click", e => { const b = e.target.closest(".task"); if (!b) return; const id = b.dataset.id, before = doneOf(sel);
  day()[id] = !day()[id]; saveDay(sel);
  b.classList.toggle("done", !!day()[id]); b.setAttribute("aria-pressed", !!day()[id]); b.classList.remove("pop"); void b.offsetWidth; b.classList.add("pop");
  if (day()[id]) { sparks(b.querySelector(".box")); if (before === N() - 1) setTimeout(confetti, 350); }
  const grp = (habits().find(x => x.id === id) || {}).group || "Today", n = habits().filter(x => (x.group || "Today") === grp);
  b.parentElement.querySelectorAll(".grp").forEach(x => { if (x.firstElementChild.textContent === grp) x.lastElementChild.textContent = n.filter(t => day()[t.id]).length + "/" + n.length; });
  drawRing(false); drawGrp(); if (day()[id] && !grpLeft(grp)) setTimeout(() => { const g0 = grpSel; if (g0 !== grp) return; grpSel = null; drawList(); if (grpSel !== g0) { $("list").classList.remove("pane-in"); void $("list").offsetWidth; $("list").classList.add("pane-in"); } }, 800); });
function setSel(k, dir) { if (k > today) k = today; sel = k; grpSel = null; if (hTab !== "day") hmTab("day"); drawHead(); drawList(); drawRing(true); drawWater(); drawFood();
  if (dir && !RM) { const L = $("list"); L.style.animation = "none"; void L.offsetWidth; L.style.animation = (dir > 0 ? "obin" : "obback") + " .35s cubic-bezier(.2,.8,.2,1)"; } }
$("dPrev").addEventListener("click", () => setSel(shift(sel, -1), -1));
$("dNext").addEventListener("click", () => setSel(shift(sel, 1), 1));
$("backToday").addEventListener("click", () => setSel(today, 1));
$("dLbl").addEventListener("click", () => openSheet(`<div id="calSheet"></div>`, () => drawCal("calSheet")));

/* "now" card from the plan's schedule */
function parseT(s) { const m = String(s).match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i); if (!m) return null; let h = +m[1]; const mm = +(m[2] || 0), ap = (m[3] || "").toLowerCase(); if (ap === "pm" && h < 12) h += 12; if (ap === "am" && h === 12) h = 0; return { h, m: mm, ap: !!ap }; }
function schedMins() { let last = -1; return (plan().schedule || []).map(r => { const p = parseT(r.time); if (!p) return null; let v = p.h * 60 + p.m; if (!p.ap) while (v < last && v + 720 <= 1440 + 300) v += 720; if (v < last) return null; last = v; return { v, time: r.time, text: r.text }; }).filter(Boolean); }
function drawNow() { const rows = schedMins(); if (!rows.length) { $("nowCard").hidden = true; return; }
  const d = new Date(), m = d.getHours() * 60 + d.getMinutes(), first = rows[0].v, bedP = parseT((plan().targets || {}).bed || ""), bed = bedP ? ((bedP.h < 12 && !bedP.ap ? bedP.h + 12 : bedP.h) * 60 + bedP.m) : rows[rows.length - 1].v + 60;
  const asleep = m >= bed || m < first - 30;
  let i = 0; rows.forEach((r, k) => { if (r.v <= m) i = k; });
  $("nowTime").textContent = asleep ? "Now · sleep" : "Now · " + rows[i].time;
  $("nowWhat").textContent = asleep ? "You should be asleep. Phone down." : rows[i].text;
  const n = asleep ? rows[0] : rows[i + 1]; $("nowNext").textContent = n ? (asleep ? "Next: " : "Next at ") + n.time + ": " + n.text : ""; }
setInterval(() => { if (!$("appScreen").hidden) drawNow(); }, 60000);

/* ---------- plan ---------- */
const S = (t, b) => `<div class="sub"><h3>${esc(t)}</h3>${b}</div>`;
const L = a => "<ul>" + (a || []).map(x => `<li>${esc(x)}</li>`).join("") + "</ul>";
const O = a => "<ol>" + (a || []).map(x => `<li>${esc(x)}</li>`).join("") + "</ol>";
const ACC = (t, s, b, k) => `<details class="accd"><summary><span><b>${esc(t)}</b><small>${esc(s || "")}</small></span><span class="plus">+</span></summary><div class="body">${k ? edB(k) : ""}${b}</div></details>`;
function mealOf(id) { const [k, i] = String(id).split("|"); return ((plan().meals || {})[k] || [])[+i]; }

/* ---------- coach ---------- */
const SUGG = ["What should I eat before the gym?", "How do I sleep better?", "Check my routine", "How do I fix my posture?"];
/* a coach message can carry routine items on its last line: ROUTINE: [...]. They show as buttons, never as text */
const plainTxt = t => String(t || "").replace(/\*\*|__/g, "").replace(/^\s{0,3}#{1,6}\s+/gm, "").replace(/^\s*[*•]\s+/gm, "- ").replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1$2").replace(/`+/g, "").replace(/\n{3,}/g, "\n\n").trim();
const splitMsg = c => { const m = String(c || "").match(/^([\s\S]*?)\n?ROUTINE:\s*(\[[\s\S]*\])\s*$/); return m ? [m[1].trim(), m[2]] : [String(c || ""), ""]; };
function chatAdds(c) { try { return JSON.parse(splitMsg(c)[1] || "[]").filter(x => x && x.text).map(x => ({ text: String(x.text).slice(0, 80), group: GROUPS.includes(x.group) ? x.group : "Day", note: String(x.note || "").slice(0, 240) })); } catch (e) { return []; } }
const inRoutine = t => habits().some(h => h.text.toLowerCase() === t.toLowerCase());
function bubble(role, text, i) { if (role === "user") return `<div class="msg u">${esc(text)}</div>`; const l = chatAdds(text);
  return `<div class="msg a">${esc(plainTxt(splitMsg(text)[0]))}</div>` + (l.length ? `<div class="cadds">${l.map((x, k) => { const on = inRoutine(x.text); return `<button type="button" class="cadd${on ? " in" : ""}" data-cadd="${k}" data-ci="${i}"><span><b>${esc(x.text)}</b><small>${esc(x.group)}${x.note ? " · " + esc(x.note) : ""}</small></span><em>${on ? "Added" : "Add"}</em></button>`; }).join("")}</div>` : ""); }
function drawThread() { const t = $("thread");
  t.innerHTML = CH.length ? CH.map((m, i) => bubble(m.role, m.content, i)).join("") : `<div class="card"><b>Ask me anything about your plan.</b><p class="mute small">I know your goals, schedule and routine.</p><div class="sugg">${[habits().length ? "Help me add to my routine" : "Help me build my routine", ...SUGG].map(s => `<button type="button">${esc(s)}</button>`).join("")}</div></div>`; }
$("thread").addEventListener("click", e => { const b = e.target.closest(".sugg button"); if (b) { $("chatIn").value = b.textContent; sendChat(); } });
const ci = $("chatIn"); ci.addEventListener("input", () => { ci.style.height = "auto"; ci.style.height = Math.min(120, ci.scrollHeight) + "px"; });
ci.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && !/iPhone|iPad|Android/.test(navigator.userAgent)) { e.preventDefault(); sendChat(); } });
$("composer").addEventListener("submit", e => { e.preventDefault(); sendChat(); });
let sending = false;
async function sendChat() { const msg = ci.value.trim(); if (!msg || sending) return; sending = true; $("sendBtn").disabled = true;
  const at = curT; if (!CH.length) $("thread").innerHTML = ""; CH.push({ role: "user", content: msg }); ci.value = ""; ci.style.height = "auto";
  $("thread").insertAdjacentHTML("beforeend", bubble("user", msg) + `<div class="msg a" id="typing"><span class="typing"><i></i><i></i><i></i></span></div>`); window.scrollTo(0, document.body.scrollHeight);
  try { const r = await ai("coach", { message: msg, thread: at }); if (r.thread) { curT = r.thread; const o = THR.find(t => t.id === r.thread); THR = [{ id: r.thread, title: o ? o.title : r.title || msg.slice(0, 60), updated_at: new Date().toISOString() }, ...THR.filter(t => t.id !== r.thread)]; } CH.push({ role: "assistant", content: r.reply }); $("typing").outerHTML = bubble("assistant", r.reply, CH.length - 1); if (r.facts && learnFacts(r.facts).length) { drawPlan(); drawNow(); drawFood(); } }
  catch (e) { $("typing").remove(); CH.pop(); toast(e.message, 1); ci.value = msg; }
  cache(); sending = false; $("sendBtn").disabled = false; window.scrollTo(0, document.body.scrollHeight); }

/* ---------- photos ---------- */
let fileMode = null, fileCb = null;
function pickPhoto(cb) { fileCb = cb; $("fileIn").value = ""; $("fileIn").click(); }
$("fileIn").addEventListener("change", async () => { const f = $("fileIn").files[0]; if (f && fileCb) fileCb(f); });
function shrink(file, max = 1024) { return new Promise((res, rej) => { const url = URL.createObjectURL(file), im = new Image();
  im.onload = () => { const k = Math.min(1, max / Math.max(im.width, im.height)), c = document.createElement("canvas"); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
    c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url); const data = c.toDataURL("image/jpeg", 0.82); res({ data, b64: data.split(",")[1] }); };
  im.onerror = () => rej(new Error("Couldn't read that photo")); im.src = url; }); }
const toBlob = dataUrl => { const b = atob(dataUrl.split(",")[1]), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return new Blob([a], { type: "image/jpeg" }); };

/* ---------- products ---------- */
const STAT = ["Want", "Using", "Ran out", "Skipped"], VERD = ["Buy", "Maybe", "Skip"];
let pf = "All", delArm = null;
function drawProducts() {
  $("ptabs").innerHTML = ["All", ...STAT].map(n => { const c = n === "All" ? PR.length : PR.filter(r => r.status === n).length; return `<button type="button" data-f="${n}" aria-pressed="${n === pf}">${n} · ${c}</button>`; }).join("");
  const list = PR.filter(r => pf === "All" || r.status === pf);
  if (!PR.length) { $("plist").innerHTML = `<div class="card"><b>No products yet.</b><p class="mute small">Tap Scan a product and take a photo. You'll get a verdict made for your skin and goals.</p></div>`; return; }
  if (!list.length) { $("plist").innerHTML = `<p class="mute">Nothing in "${esc(pf)}" yet.</p>`; return; }
  $("plist").innerHTML = list.map((r, i) => { const x = r.data || {}, v = VERD.includes(x.verdict) ? x.verdict : "Maybe", sc = Number(x.score);
    return `<article class="pc" style="animation-delay:${i * 40}ms"><div class="ptop"><div><h3>${esc(x.name)}</h3><div class="mute small">${esc(x.brand)}${x.category ? " · " + esc(x.category) : ""}</div></div><span class="verd v-${v}">${v}</span></div>
    ${Number.isFinite(sc) ? `<div class="score"><b>${sc}</b><div class="mc-b"><i style="width:${Math.max(0, Math.min(10, sc)) * 10}%"></i></div><span class="mute small">for you</span></div>` : ""}
    ${x.why ? `<div><div class="pk">WHY</div><p>${esc(x.why)}</p></div>` : ""}${x.howTo ? `<div><div class="pk">WHERE IT FITS</div><p>${esc(x.howTo)}</p></div>` : ""}${x.watch ? `<div><div class="pk">WATCH OUT</div><p>${esc(x.watch)}</p></div>` : ""}
    <div class="pfoot"><button type="button" class="del" data-del="${esc(r.id)}">${delArm === r.id ? "Tap again to delete" : "Delete"}</button><select data-id="${esc(r.id)}" aria-label="Status">${STAT.map(s => `<option${s === r.status ? " selected" : ""}>${s}</option>`).join("")}</select></div></article>`; }).join("");
}
$("ptabs").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { pf = b.dataset.f; drawProducts(); } });
$("plist").addEventListener("change", async e => { const s = e.target.closest("select[data-id]"); if (!s) return; const r = PR.find(x => x.id === s.dataset.id); if (!r) return;
  r.status = s.value; cache(); const { error } = await sb.from("products").update({ status: s.value }).eq("id", r.id); if (error) toast("Couldn't save that.", 1); drawProducts(); });
$("plist").addEventListener("click", async e => { const b = e.target.closest("[data-del]"); if (!b) return; const id = b.dataset.del;
  if (delArm !== id) { delArm = id; drawProducts(); setTimeout(() => { if (delArm === id) { delArm = null; drawProducts(); } }, 3000); return; }
  delArm = null; PR = PR.filter(x => x.id !== id); cache(); drawProducts(); await sb.from("products").delete().eq("id", id); });
function scan() { pickPhoto(async f => {
  let img; try { img = await shrink(f); } catch (e) { toast(e.message, 1); return; }
  const ov = document.createElement("div"); ov.className = "scan-ov"; ov.innerHTML = `<div><div class="pic"><img alt="" src="${img.data}"><div class="laser"></div></div><div class="cap">Checking it against your plan…</div></div>`; document.body.appendChild(ov);
  try { const r = await ai("scan", { image: img.b64, type: "image/jpeg" }); PR.unshift(r.product); cache(); pf = "All"; ov.remove(); planSeg("products"); goTab("plan"); toast("Verdict: " + ((r.product.data || {}).verdict || "done")); }
  catch (e) { ov.remove(); toast(e.message, 1); } }); }
$("scanBtn").addEventListener("click", scan); $("goScan").addEventListener("click", scan);

/* ---------- check-in ---------- */
let ciPhoto = null;
$("goCheck").addEventListener("click", () => { ciPhoto = null; openSheet(`<h3>Weekly check-in</h3><p class="mute small">Front photo at eye level in window light, same spot each week. The photo is private to you.</p>
  <button class="btn ghost" type="button" id="ciPick">Add a photo (optional)</button><img id="ciPrev" alt="" style="display:none;width:100%;border-radius:16px;margin-top:10px">
  <label class="field"><span>Weight today (lb)</span><input id="ciW" type="number" step="0.1" inputmode="decimal"></label>
  <label class="field"><span>How did the week go? (optional)</span><textarea id="ciN" placeholder="e.g. missed 2 gym days, slept better"></textarea></label>
  <button class="btn acc" type="button" id="ciGo">Get feedback</button><div id="ciOut"></div>`); });
document.addEventListener("click", async e => {
  if (e.target.id === "ciPick") pickPhoto(async f => { try { ciPhoto = await shrink(f); const p = $("ciPrev"); p.src = ciPhoto.data; p.style.display = "block"; } catch (err) { toast(err.message, 1); } });
  if (e.target.id === "ciGo") { const b = e.target, lb = parseFloat($("ciW").value) || null; b.disabled = true; b.textContent = "Reviewing your week…";
    try { let path = null;
      if (ciPhoto && !DEMO) { path = U.id + "/checkins/" + Date.now() + ".jpg"; const up = await sb.storage.from("photos").upload(path, toBlob(ciPhoto.data), { contentType: "image/jpeg" }); if (up.error) path = null; }
      const r = await ai("checkin", { lb, note: $("ciN").value.trim(), image: ciPhoto ? ciPhoto.b64 : null, type: "image/jpeg", photo_path: path });
      CI.unshift(r.checkin); if (lb) { W = W.filter(w => w.d !== today); W.push({ d: today, v: lb }); W.sort((a, c) => a.d < c.d ? -1 : 1); } cache();
      $("ciOut").innerHTML = `<div class="ci rise">${esc(r.checkin.feedback)}</div>`; b.textContent = "Done"; drawCI(); }
    catch (err) { toast(err.message, 1); b.disabled = false; b.textContent = "Get feedback"; } }
});

/* ---------- progress ---------- */
function drawW() { const last = W[W.length - 1];
  if (!W.length) { $("chart").innerHTML = '<p class="mute small" style="margin:auto">Log your first weigh-in.</p>'; return; }
  const sh = W.slice(-10), mn = Math.min(...sh.map(w => w.v)) - 2, mx = Math.max(...sh.map(w => w.v)) + 2;
  $("chart").innerHTML = sh.map((w, i) => `<div><b>${+w.v}</b><i style="height:${(12 + (w.v - mn) / (mx - mn) * 88).toFixed(0)}%;animation-delay:${i * 60}ms"></i>${esc(String(w.d).slice(5))}</div>`).join(""); }
$("wform").addEventListener("submit", async e => { e.preventDefault(); const v = parseFloat($("wIn").value); if (!(v > 60 && v < 500)) return;
  W = W.filter(w => w.d !== today); W.push({ d: today, v }); W.sort((a, b) => a.d < b.d ? -1 : 1); cache(); $("wIn").value = ""; drawW(); xpTick(); haptic("ok"); toast("Logged");
  const { error } = await sb.from("weights").upsert({ user_id: U.id, day: today, lb: v }); if (error) toast("Couldn't save weigh-in.", 1); });
function countUp(el, to, suf) { const t0 = performance.now(), Dd = RM ? 1 : 900; (function f(t) { const k = Math.min(1, (t - t0) / Dd); el.textContent = Math.round(to * (1 - (1 - k) ** 3)) + suf; if (k < 1) requestAnimationFrame(f); })(t0); }
function drawStats() { if ($("strkCard")) $("strkCard").innerHTML = streakCard(); const keys = Object.keys(D).filter(k => k <= today && pctOn(k) > 0).sort();
  const locked = keys.filter(lockedOn).length, avg = keys.length ? Math.round(keys.reduce((a, k) => a + pctOn(k), 0) / keys.length * 100) : 0;
  const gyms = Object.keys(D).filter(k => D[k] && D[k].gym).length, w0 = W[0], wl = W[W.length - 1];
  const items = [["Days locked in", locked, "", 1], ["Average day", avg, "%"], ["Gym sessions", gyms, ""], ["Weight change", w0 && wl ? Math.round((wl.v - w0.v) * 10) / 10 : 0, " lb"]];
  $("stats").innerHTML = items.map(([l, v, u, hot], i) => `<div class="stat${hot ? " hot" : ""}" style="animation-delay:${i * 60}ms"><small>${l}</small><b data-v="${v}" data-u="${u}">0</b></div>`).join("");
  $("stats").querySelectorAll("b").forEach((b, i) => setTimeout(() => { const v = +b.dataset.v; if (Number.isInteger(v)) countUp(b, v, b.dataset.u); else b.textContent = (v > 0 ? "+" : "") + v + b.dataset.u; }, i * 60)); }
function drawCI() { $("ciList").innerHTML = CI.length ? CI.map(c => `<div class="ci"><div class="mute small">${esc(c.day)}${c.lb ? " · " + esc(c.lb) + " lb" : ""}${c.photo_path ? " · with photo" : ""}</div>${esc(plainTxt(c.feedback))}</div>`).join("") : '<p class="mute small">No check-ins yet. Do one each Sunday from the Coach tab.</p>'; }
let calM = {};
function drawCal(id) { const el = $(id); if (!el) return; const base = calM[id] || kd(sel), y = base.getFullYear(), m = base.getMonth(), first = new Date(y, m, 1), days = new Date(y, m + 1, 0).getDate(), lead = first.getDay(), nextOk = new Date(y, m + 1, 1) <= kd(today);
  let h = `<div class="cal-h"><button type="button" class="dbtn" data-cm="-1" data-w="${id}" aria-label="Previous month"><svg class="ic" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button><b>${first.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</b><button type="button" class="dbtn" data-cm="1" data-w="${id}" aria-label="Next month"${nextOk ? "" : " disabled"}><svg class="ic" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button></div><div class="cal">`;
  h += ["S", "M", "T", "W", "T", "F", "S"].map(x => `<div class="wd">${x}</div>`).join("");
  for (let i = 0; i < lead; i++) h += '<div class="cd empty"></div>';
  for (let d = 1; d <= days; d++) { const k = dkey(new Date(y, m, d)), a = pctOn(k), n = a ? 1 : 0, fut = k > today;
    const bg = n ? `background:rgb(var(--ar)/${(0.15 + a * 0.85).toFixed(2)});color:${a > 0.55 ? "#0a0a0b" : "var(--ink)"}` : "";
    h += `<button type="button" class="cd${fut ? " future" : ""}${k === today ? " today" : ""}${k === sel ? " sel" : ""}${a >= 1 ? " full" : lockedOn(k) ? " lkd" : ""}" data-k="${k}" ${fut ? "disabled" : ""} style="${bg};animation-delay:${d * 12}ms" aria-label="${k}, ${Math.round(a * 100)}% done">${d}</button>`; }
  el.innerHTML = h + "</div>"; }
document.addEventListener("click", e => { const cm = e.target.closest("[data-cm]"); if (cm) { const w = cm.dataset.w, b = calM[w] || kd(sel); calM[w] = new Date(b.getFullYear(), b.getMonth() + (+cm.dataset.cm), 1); drawCal(w); return; }
  const c = e.target.closest(".cd[data-k]"); if (!c || c.disabled) return; const k = c.dataset.k; closeSheet(); if (VIEWS[cur] !== "today") goTab("today"); setSel(k, k < sel ? -1 : 1); });

/* ---------- sheet + account ---------- */
function openSheet(html, after, tall) { vaultHome(); $("sheet").classList.toggle("tall", !!tall); $("sheetBody").innerHTML = html; calM.calSheet = null; if (after) after(); document.body.classList.add("sheet-on"); }
function closeSheet() { document.body.classList.remove("sheet-on"); }
$("sheetBg").addEventListener("click", closeSheet);
/* swipe the sheet down to close it (from the handle anywhere, or from the content when it's scrolled to the top) */
(function () { const sh = $("sheet"), bg = $("sheetBg"); let y0 = 0, x0 = 0, dy = 0, t0 = 0, drag = false, ok = false;
  sh.addEventListener("touchstart", e => { if (!document.body.classList.contains("sheet-on") || e.touches.length > 1) return;
    const t = e.touches[0], onGrab = !!e.target.closest(".grab"), inField = e.target.closest("input,textarea,select,.hscroll,.chips,.ptabs,.sigpad");
    ok = onGrab || (sh.scrollTop <= 0 && !inField); y0 = t.clientY; x0 = t.clientX; dy = 0; t0 = Date.now(); drag = false; }, { passive: true });
  sh.addEventListener("touchmove", e => { if (!ok) return; const t = e.touches[0], d = t.clientY - y0;
    if (!drag) { if (d > 8 && Math.abs(d) > Math.abs(t.clientX - x0) && sh.scrollTop <= 0) { drag = true; sh.classList.add("drag"); } else if (d < -4) { ok = false; return; } else return; }
    e.preventDefault(); dy = Math.max(0, d); sh.style.transform = `translate(-50%, ${dy}px)`; bg.style.opacity = String(Math.max(0, 1 - dy / 400)); }, { passive: false });
  const end = () => { if (!drag) { ok = false; return; } drag = false; ok = false; sh.classList.remove("drag");
    const fast = dy > 40 && dy / Math.max(1, Date.now() - t0) > 0.6;
    if (dy > Math.min(140, sh.offsetHeight * 0.25) || fast) { haptic(); sh.style.transform = ""; bg.style.opacity = ""; closeSheet(); }
    else { sh.style.transform = ""; bg.style.opacity = ""; } dy = 0; };
  sh.addEventListener("touchend", end); sh.addEventListener("touchcancel", end); })();
document.addEventListener("keydown", e => { if (e.key === "Escape") closeSheet(); });
$("meBtn").addEventListener("click", () => { if (SP) openProfile(U.id); else openSettings(); });
document.addEventListener("click", async e => { if (e.target.closest("#rebuild")) openHub();
  if (e.target.closest("#signout")) { closeSheet(); await sb.auth.signOut(); try { localStorage.removeItem(cacheKey()); } catch (er) {} U = null; P = null; D = {}; W = []; PR = []; CH = []; CI = []; SP = null; STO = {}; SEEN = new Set(); stoAt = 0; WO = null; sub = null; FR2 = []; FEED = []; MEM = null; CIRCS = null; CIRC = null; openCid = null; MYPL = null; JR = []; THR = []; curT = null; MOD = null; FS = null; SPOTS = []; INB = []; DMN = 0; DM = null; xpWas = null; hTab = "day"; HZ = { v: "home", id: null, tab: "plan", f: null, i: 0, quiz: null }; hmTab("day"); geoStop(); showWelcome("up"); } });

function drawAll() { drawSetup(); setTimeout(drawJournal, 0); setTimeout(drawInstallBanner, 1200); document.body.classList.toggle("calm", RM); today = dkey(nowDay()); sel = today; drawHead(); drawList(); drawRing(true); drawNow(); drawAlarm(); drawPlan(); drawThread(); drawProducts(); drawCI(); drawW(); drawHustle(); drawWater(); drawFood(); if (!DEMO || true) loadSocial().then(() => { syncStreak(); modBoot(); drawSocial(); dmPoll(); loadSpots(); xpTick(); }).catch(() => {});
  $("timeline").innerHTML = (plan().timeline || []).map(r => `<div class="row"><b>${esc(r.when)}</b><span>${esc(r.what)}</span></div>`).join(""); }

/* ---------- times ---------- */
/* plan times can be "5:30", "10:00", "6:30 AM" or "22:00"; bedtimes without AM/PM are evening */
function hm(t, isBed) { const p = parseT(t || ""); if (!p) return null; let h = p.h; if (!p.ap && h < 12 && isBed && h >= 6) h += 12; return { h, m: p.m }; }
function fmtT(t, isBed) { const x = hm(t, isBed); if (!x) return t || "–"; return (x.h % 12 || 12) + ":" + String(x.m).padStart(2, "0") + " " + (x.h >= 12 ? "PM" : "AM"); }
function to24(t, isBed) { const x = hm(t, isBed); return x ? String(x.h).padStart(2, "0") + ":" + String(x.m).padStart(2, "0") : ""; }
const wakeT = () => (P && P.answers && P.answers.alarm) || (plan().targets || {}).wake || (P && P.answers && P.answers.wake) || "";
const bedT = () => (P && P.answers && P.answers.bedtime) || (plan().targets || {}).bed || (P && P.answers && P.answers.bed) || "";

/* ---------- alarm ---------- */
/* iPhone web apps can't ring alarms on their own, so "Set alarm" runs a one-time Shortcut ("Wakora Lab Alarm") that creates a real Clock alarm. */
const SC_NAME = "Wakora Lab Alarm";
function drawAlarm() { $("alTime").textContent = wakeT() ? fmtT(wakeT()) : "Not set"; $("alBed").textContent = bedT() ? "Lights out " + fmtT(bedT(), 1) : ""; }
const runSC = t => { location.href = "shortcuts://run-shortcut?name=" + encodeURIComponent(SC_NAME) + "&input=text&text=" + encodeURIComponent(t); };
$("alSet").addEventListener("click", () => { haptic();
  if (!wakeT()) { toast("Tap Ask AI to get a wake time first."); return; }
  const t = fmtT(wakeT()); let ready = false; try { ready = localStorage.getItem("gu_sc") === "1"; } catch (e) {}
  if (ready) runSC(t); else openSheet(alarmHelp(t)); });
function alarmHelp(t) { return `<h3>One-time alarm setup</h3><p class="mute small">iPhone only lets apps make real alarms through Shortcuts. Set it up once (about a minute). After that, this button puts your alarm in the Clock app every time.</p>
  <ol class="steps-n"><li>Open the <b>Shortcuts</b> app and tap <b>+</b></li><li>Search for the action <b>Create Alarm</b> and add it</li><li>Tap the time in that action and choose <b>Shortcut Input</b></li><li>Tap the label and type <b>Wakora Lab</b></li><li>Rename the shortcut to exactly <b>${SC_NAME}</b> and tap Done</li></ol>
  <button class="btn acc big" type="button" id="scDone" data-t="${esc(t)}">Done, set my ${esc(t)} alarm</button>
  <button class="btn text" type="button" id="scOpen">Open Shortcuts</button>
  <p class="mute small">Alarm not showing up? Check the shortcut name matches exactly, then tap Set alarm again.</p>`; }
document.addEventListener("click", e => {
  const d = e.target.closest("#scDone"); if (d) { try { localStorage.setItem("gu_sc", "1"); } catch (er) {} closeSheet(); haptic("ok"); runSC(d.dataset.t); }
  if (e.target.closest("#scOpen")) location.href = "shortcuts://";
});

/* ---------- AI sleep times ---------- */
$("alAI").addEventListener("click", () => { haptic(); openSheet(`<h3>Fix my sleep times</h3><p class="mute small">Tell the AI what's going on and it picks when to sleep and wake. Leave it blank for a normal week.</p>
  <label class="field"><span>Anything changing?</span><textarea id="slNote" placeholder="e.g. class at 8 tomorrow, working till 11 tonight, I wake up tired"></textarea></label>
  <button class="btn acc big" type="button" id="slGo"><span class="bl">Suggest my times</span><span class="spin"></span></button><div id="slOut"></div>`); });
let SUG = null;
document.addEventListener("click", async e => {
  const g = e.target.closest("#slGo"); if (g) { busy(g, true); haptic();
    try { const r = await ai("sleep", { answers: P && P.answers, note: $("slNote").value.trim() }); SUG = r.sleep; haptic("ok");
      $("slOut").innerHTML = `<div class="sugbox"><div class="row2"><div><small class="mute">Wake up</small><div class="tm">${esc(SUG.wake)}</div></div><div><small class="mute">Lights out</small><div class="tm">${esc(SUG.bed)}</div></div></div>
        <p class="small" style="margin:10px 0 6px">${esc(SUG.why || "")}</p>${(SUG.tips || []).length ? `<ul class="small mute">${SUG.tips.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
        <button class="btn acc" type="button" id="slUse">Use these times</button></div>`; }
    catch (er) { haptic("err"); $("slOut").innerHTML = `<p class="ferr">${esc(er.message)}</p>`; }
    busy(g, false); }
  if (e.target.closest("#slUse") && SUG) { haptic("ok");
    P.answers = Object.assign({}, P.answers, { alarm: SUG.wake, bedtime: SUG.bed });
    P.plan = Object.assign({}, P.plan, { targets: Object.assign({}, (P.plan || {}).targets, { wake: SUG.wake, bed: SUG.bed }) });
    cache(); drawAlarm(); drawHead(); drawNow(); closeSheet(); toast("Saved. Tap Set alarm to put it on your phone.");
    sb.from("profiles").upsert({ id: U.id, name: P.name, answers: P.answers, plan: P.plan, updated_at: new Date().toISOString() }).then(r => { if (r.error) toast("Couldn't sync.", 1); }); }
});

/* ---------- personal starter checklist (setup builds it; also used if the AI is down) ---------- */
function starterHabits(a) { a = a || {}; const g = a.goals || [], sk = a.skin || [], hb = a.habits || [], ex = a.extras || [], H = [], add = (id, group, text) => H.push({ id, group, text });
  const w = a.alarm || a.wake, b = a.bedtime || a.bed, train = a.train_where && a.train_where !== "Not training yet";
  add("wake", "Morning", w ? "Up at " + fmtT(w) + ", no snooze" : "Up on time, no snooze");
  add("water", "Morning", "Big glass of water");
  const has = k => !Array.isArray(a.done) || a.done.includes(k), mo = a.money || [];
  if (has("skin")) add("am", "Morning", sk.includes("Dark marks") || g.includes("Fade dark marks") ? "AM skincare + SPF (dark marks need it daily)" : "AM skincare + SPF");
  if (g.includes("Build muscle") || g.includes("Lose fat")) add("protein", "Day", "Hit your protein goal");
  add("meals", "Day", a.appetite === "Big" ? "4 real meals, no skipping" : a.appetite === "Small" ? "3 meals, even when you're not hungry" : "3 real meals");
  add(train ? "train" : "walk", "Day", train ? "Train (" + (a.train_days || 3) + " days this week)" : "Walk 30 min");
  if (hb.includes("Caffeine after noon")) add("caf", "Day", "No caffeine after 12pm");
  if (hb.includes("Soda / sweets")) add("soda", "Day", "No soda or sweets");
  if (hb.includes("Vape / nicotine")) add("nic", "Day", "Fewer hits than yesterday");
  if (g.includes("Better posture") || ex.includes("Posture")) add("posture", "Day", "5 min posture work");
  if (hb.includes("Late-night snacks")) add("snack", "Night", "Kitchen closed after dinner");
  add("phone", "Night", hb.includes("Phone in bed") ? "Phone charges outside the bedroom" : "Phone away 1 hour before bed");
  if (a.life) add("life", "Day", "30 min on: " + String(a.life).split(/[.\n]/)[0].slice(0, 48));
  if (mo.length) add("spend", "Night", "Write down what you spent today"); if (mo.includes("Start a side hustle") || mo.includes("Grow my income")) add("hustle", "Day", "45 min on making money"); if (mo.includes("Save more") || mo.includes("Pay off debt")) add("save", "Day", mo.includes("Pay off debt") ? "No new debt today" : "One thing you didn't buy"); if (mo.includes("Learn how money works")) add("learn", "Day", "10 min learning about money");
  if (has("skin")) add("pm", "Night", sk.includes("Acne") || g.includes("Clear skin") ? "PM skincare, clean pillowcase every few days" : "PM skincare");
  if (g.includes("Fix under-eyes") || sk.includes("Puffy eyes") || sk.includes("Under-eye circles")) add("eyes", "Night", "Eye cream, sleep a bit elevated");
  if (has("skin")) add("teeth", "Night", g.includes("Whiter teeth") || ex.includes("Teeth") ? "Brush + floss, whitening strip if it's your day" : "Brush + floss");
  add("bed", "Night", b ? "Lights out by " + fmtT(b, 1) : "Lights out on time");
  return byGroup(H); }
function keepOnRebuild(old) { const k = {}; if (old && Array.isArray(old.skin_scans) && old.skin_scans.length) k.skin_scans = old.skin_scans; if (old && old.name) k.name = old.name; if (old && old.chal) k.chal = old.chal; return k; }
function saveProfile() { cache(); return sb.from("profiles").upsert({ id: U.id, name: P.name, answers: P.answers || {}, plan: P.plan, updated_at: new Date().toISOString() }).then(r => { if (r.error) toast("Couldn't sync. Check your connection.", 1); }); }
document.addEventListener("click", e => {
  if (e.target.closest("#elBuild")) { openHub(); }
  if (e.target.closest("#elOwn")) openHabit(null, "Morning");
});

/* ---------- more meal ideas ---------- */
$("menu").addEventListener("click", async e => { const b = e.target.closest("[data-more]"); if (!b) return; e.stopPropagation(); const k = b.dataset.more; busy(b, true); haptic();
  try { const have = ((plan().meals || {})[k] || []).map(x => x.name), r = await ai("meals", { slot: k, have }), add = (r.meals || []).filter(x => x && x.name);
    if (!add.length) throw new Error("No new ideas came back. Try again.");
    P.plan = Object.assign({}, plan(), { meals: Object.assign({}, plan().meals, { [k]: [...((plan().meals || {})[k] || []), ...add] }) });
    saveProfile(); haptic("ok"); drawMenu(); toast(add.length + " new " + k.toLowerCase() + " ideas added"); }
  catch (er) { haptic("err"); toast(er.message, 1); busy(b, false); } }, true);

/* ---------- push notifications ---------- */
const PUSH_OK = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const NT_KINDS = [["circle", "Circle activity", "Someone locks in, joins, starts or signs a pact"], ["missed", "Someone missed a day", "9 AM, when a person in your circle didn't lock in yesterday"], ["places", "Places", "When your people say where they're at"], ["posts", "Friends' posts", "When a friend posts"], ["social", "Likes and comments", "On your posts"], ["friends", "Friends and invites", "Requests, and people who join with your link"], ["dm", "Messages", "When a friend messages you"], ["nudge", "Evening reminder", "2 hours before lights out if you're not locked in yet"]];
let NPREFS = null, SWREG = null;
function pushNote(b) { if (!sb || DEMO || !U) return; try { sb.functions.invoke("push", { body: Object.assign({ action: "notify" }, b) }).catch(() => {}); } catch (e) {} }
function swReady() { if (!("serviceWorker" in navigator)) return Promise.resolve(null); if (SWREG) return Promise.resolve(SWREG);
  return navigator.serviceWorker.register("sw.js", { scope: "./" }).then(r => (SWREG = r)).catch(() => null); }
const ntState = () => !PUSH_OK ? "none" : Notification.permission;
function notifRows() { const st = ntState(), p = NPREFS || {};
  if (st === "none") return `<div class="set-row"><span>${IOS && !STANDALONE ? "Add the app to your Home Screen first" : "Not available here"}<small>${IOS ? (STANDALONE ? "Needs iOS 16.4 or newer. Update your iPhone, then come back." : "iPhone only sends notifications to apps on the Home Screen. Share → Add to Home Screen, then open it from there.") : "This browser can't do push notifications."}</small></span></div>`;
  if (st === "denied") return `<div class="set-row"><span>Notifications are blocked<small>${IOS ? "iPhone Settings → Notifications → Wakora Lab → Allow Notifications." : "Allow them for this site in your browser settings."}</small></span></div>`;
  if (st !== "granted" || !localStorage.getItem("gu_push")) return `<button class="set-row" type="button" id="ntOn"><span>Turn on notifications<small>Know when your circle moves, even with the app closed</small></span>${chev}</button>`;
  return NT_KINDS.map(([k, t, d]) => `<div class="set-row"><span>${t}<small>${d}</small></span>${tgl("nt_" + k, p[k] !== false)}</div>`).join("") + `<button class="set-row" type="button" id="ntTest"><span>Send me a test</span>${chev}</button>`; }
async function loadPrefs() { if (!sb || DEMO || !U) return; const { data } = await sb.from("push_prefs").select("prefs").eq("user_id", U.id).maybeSingle(); NPREFS = (data && data.prefs) || {}; const bx = $("ntBox"); if (bx) bx.innerHTML = notifRows(); }
async function enablePush(btn) { if (!PUSH_OK) { toast(IOS ? "Add the app to your Home Screen first." : "This browser can't do notifications.", 1); return false; }
  if (btn) busy(btn, true);
  try { const perm = await Notification.requestPermission(); if (perm !== "granted") throw new Error(perm === "denied" ? "Notifications are blocked. Turn them on in Settings." : "No problem. You can turn them on later.");
    const reg = await swReady(); if (!reg) throw new Error("Couldn't start notifications. Try again.");
    await navigator.serviceWorker.ready;
    const { data: v, error: ve } = await sb.functions.invoke("push", { body: { action: "vapid" } }); if (ve || !v || !v.key) throw new Error("Notifications are warming up. Try again in a minute.");
    const raw = Uint8Array.from(atob(v.key.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((v.key.length + 3) % 4)), c => c.charCodeAt(0));
    let sub = await reg.pushManager.getSubscription(); if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
    const j = sub.toJSON(); const { error } = await sb.from("push_subs").upsert({ endpoint: j.endpoint, user_id: U.id, p256dh: j.keys.p256dh, auth: j.keys.auth, tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
    if (error) throw new Error("Couldn't save this phone. Try again.");
    await sb.from("push_prefs").upsert({ user_id: U.id }, { onConflict: "user_id", ignoreDuplicates: true });
    try { localStorage.setItem("gu_push", "1"); } catch (e) {} haptic("ok"); toast("Notifications on");
    await loadPrefs(); drawPushCard(); return true;
  } catch (e) { toast(e.message || "Couldn't turn them on.", 1); return false; } finally { if (btn) busy(btn, false); } }
async function pushBoot() { if (!PUSH_OK || DEMO || !U) return; await swReady();
  if (Notification.permission === "granted" && localStorage.getItem("gu_push")) { // keep this phone's subscription fresh
    try { const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
      if (!sub) { localStorage.removeItem("gu_push"); } else { const j = sub.toJSON(); await sb.from("push_subs").upsert({ endpoint: j.endpoint, user_id: U.id, p256dh: j.keys.p256dh, auth: j.keys.auth, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }); } } catch (e) {} }
  try { if (localStorage.getItem("gu_newmem")) { localStorage.removeItem("gu_newmem"); pushNote({ type: "joined" }); } } catch (e) {}
  drawPushCard(); }
function drawPushCard() { const el = $("pushCard"); if (!el) return; let skip = false; try { skip = !!localStorage.getItem("gu_push_skip"); } catch (e) {}
  const show = !skip && !DEMO && (ntState() === "default" || (ntState() === "granted" && !localStorage.getItem("gu_push"))) && (STANDALONE || !IOS);
  el.hidden = !show; }
document.addEventListener("click", async e => {
  if (e.target.closest("#ntOn") || e.target.closest("#pcOn")) { e.preventDefault(); await enablePush(e.target.closest("button")); }
  if (e.target.closest("#pcNo")) { try { localStorage.setItem("gu_push_skip", "1"); } catch (er) {} drawPushCard(); }
  const tb = e.target.closest("#ntTest"); if (tb) { busy(tb, true); const { data } = await sb.functions.invoke("push", { body: { action: "test" } }); busy(tb, false);
    toast(data && data.sent ? "Sent. Check your lock screen." : "Nothing went out. Turn notifications off and on again.", !(data && data.sent)); } });
document.addEventListener("change", async e => { const id = e.target.id || ""; if (!id.startsWith("nt_")) return;
  NPREFS = Object.assign({}, NPREFS || {}, { [id.slice(3)]: e.target.checked }); haptic();
  const { error } = await sb.from("push_prefs").upsert({ user_id: U.id, prefs: NPREFS, updated_at: new Date().toISOString() }); if (error) toast("Couldn't save that.", 1); });
// tapping a notification opens the right place
function openFromUrl(u) { const h = String(u || "").split("#")[1] || ""; if (!h || !U) return;
  if (h.startsWith("dm=")) { setTimeout(() => openDm(h.slice(3)), 300); } else if (h.startsWith("circle=")) { go("social"); setTimeout(() => openCircleView(h.slice(7)), 300); } else if (h === "social") go("social"); }
if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", e => { if (e.data && e.data.type === "open") openFromUrl(e.data.url); });
window.addEventListener("load", () => { if (location.hash && /^#(circle=|dm=|social$)/.test(location.hash)) { const h = location.hash; history.replaceState(null, "", location.pathname + location.search); const t = setInterval(() => { if (U && curScr === "appScreen") { clearInterval(t); openFromUrl(h); } }, 500); setTimeout(() => clearInterval(t), 15000); } });

/* ---------- app icon ---------- */
const APPICONS = { lime: { name: "Lab Lime (default)", d: "The original" }, dark: { name: "Graphite", d: "Dark tile, lime mark" }, light: { name: "Bone", d: "Light tile, dark mark" }, mono: { name: "Mono", d: "Black and white" }, auto: { name: "Match my phone", d: "Dark or light, like your phone" } };
const iconPick = () => { try { const v = localStorage.getItem("gu_icon"); return APPICONS[v] ? v : "lime"; } catch (e) { return "lime"; } };
const iconFile = v => v === "auto" ? (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : v;
function applyIcon(v) { const f = iconFile(v), t = document.getElementById("lnkTouch"), fv = document.getElementById("lnkFav"), mn = document.getElementById("lnkMan");
  if (t) t.href = f === "lime" ? "apple-touch-icon.png" : "icons/" + f + "-180.png"; if (fv) fv.href = f === "lime" ? "icon-192.png" : "icons/" + f + "-192.png"; if (mn) mn.href = f === "lime" ? "manifest.json" : "manifest-" + f + ".json"; }
function openIcons(picked) { haptic(); const cur = iconPick();
  const opt = v => `<button type="button" class="icopt${v === cur ? " on" : ""}" data-icon="${v}">${v === "auto" ? '<span class="icauto"><img src="icons/dark-180.png" alt=""><img src="icons/light-180.png" alt=""></span>' : `<img src="icons/${v}-180.png" alt="">`}${esc(APPICONS[v].name)}<small>${esc(APPICONS[v].d)}</small></button>`;
  const ios = IOS, link = location.origin + location.pathname + "?icon=" + cur;
  const how = STANDALONE ? `<b>Your Home Screen icon updates when you re-add the app:</b>
      <div class="ic-acts">${ios ? `<a class="btn acc sm" href="x-safari-${esc(link)}">Open in Safari</a>` : `<a class="btn acc sm" href="${esc(link)}" target="_blank" rel="noopener">Open in browser</a>`}<button type="button" class="btn sm" id="icCopy">Copy link</button></div>
      <ol><li>${ios ? "In Safari, tap Share (or •••) → <b>Add to Home Screen</b> → Add." : "Install it again from the browser menu."}</li><li>Sign in on the new icon. Your progress is saved to your account.</li><li>Delete the old icon: press and hold it → <b>Remove App</b> → <b>Delete from Home Screen</b>.</li></ol>
      <small class="mute">If Open in Safari does nothing, tap Copy link and paste it into Safari.</small>`
    : `<b>Done.</b> ${ios ? "Now tap Share (or •••) → <b>Add to Home Screen</b> and it'll use this icon." : "Install the app now and it'll use this icon."}`;
  openSheet(`<h3 style="margin-top:0">App icon</h3><p class="mute small" style="margin-top:-6px">Pick the look for your Home Screen.</p>
    <div class="icgrid">${["lime", "dark", "light", "mono", "auto"].map(opt).join("")}</div>
    ${picked ? `<div class="ichow">${how}</div>` : `<p class="mute small">${ios ? "iPhone locks the icon when you add the app, so switching means adding it again. Takes 20 seconds." : "Switching means reinstalling the app. Takes 20 seconds."}</p>`}`); }
document.addEventListener("click", async e => { if (e.target.closest("#icCopy")) { const l = location.origin + location.pathname + "?icon=" + iconPick(); try { await navigator.clipboard.writeText(l); toast("Link copied. Paste it into Safari."); } catch (er) { toast(l); } return; }
  if (e.target.closest("#stIcon")) openIcons(); const o = e.target.closest("[data-icon]"); if (!o) return;
  const v = o.dataset.icon; try { localStorage.setItem("gu_icon", v); } catch (er) {} applyIcon(v); haptic("ok"); openIcons(true); });

/* ---------- settings ---------- */
const chev = '<svg class="ic chev" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>';
const tgl = (id, on) => `<label class="tgl"><input type="checkbox" id="${id}"${on ? " checked" : ""}><i></i></label>`;
function openSettings() { haptic(); if (NPREFS === null) loadPrefs(); const nm = (P && P.name) || "", init = (nm || (U && U.email) || "?").trim().charAt(0).toUpperCase(), n = habits().length;
  openSheet(`<div class="set">
    <h3 style="margin:0 0 2px">Settings</h3><p class="mute small" style="margin:0">${esc(U && U.email)}</p>
    <p class="set-lbl">You</p><div class="set-g">
      ${SP ? `<button class="set-row" type="button" data-prof="${esc(U.id)}"><span>My profile<small>Photo, banner, bio, goals, posts</small></span>${chev}</button>` : `<button class="set-row" type="button" id="spMake"><span>Make my profile<small>Photo, banner, bio, goals. It's how friends find you</small></span>${chev}</button>`}
      <label class="set-row"><span>Name<small>What the coach calls you</small></span><input id="stName" value="${esc(nm)}" placeholder="First name" autocomplete="given-name"></label>
      <button class="set-row" type="button" id="invOpen"><span>Invite people<small>Your member card, link and QR code</small></span>${chev}</button>
      <button class="set-row" type="button" id="rebuild"><span>About you<small>Stats, goals, sleep, training, food, money</small></span>${chev}</button>
      <button class="set-row" type="button" id="stList"><span>Edit my routine<small>${n ? n + " habits" : "Empty"}</small></span>${chev}</button>
      <button class="set-row" type="button" id="stScan"><span>Scan my skin<small>Front and side photos, AI routine</small></span>${chev}</button></div>
    <p class="set-lbl">Sleep and alarm</p><div class="set-g">
      <label class="set-row"><span>Wake up</span><input type="time" id="stWake" value="${esc(to24(wakeT()))}"></label>
      <label class="set-row"><span>Lights out</span><input type="time" id="stBed" value="${esc(to24(bedT(), 1))}"></label>
      <button class="set-row" type="button" id="stAlarm"><span>Set up the alarm Shortcut again</span>${chev}</button></div>
    <p class="set-lbl">Notifications</p><div class="set-g" id="ntBox">${notifRows()}</div>
    <p class="set-lbl">App</p><div class="set-g">
      <button class="set-row" type="button" id="stTheme"><span>Theme<small>${esc((THEMES.find(x => x[0] === themeNow()) || THEMES[0])[1])}</small></span>${chev}</button>
      <button class="set-row" type="button" id="stIcon"><span>App icon<small>${esc(APPICONS[iconPick()].name)}</small></span>${chev}</button>
      <div class="set-row"><span>Haptics<small>Little taps when you check things off</small></span>${tgl("stHap", HAP)}</div>
      <div class="set-row"><span>Full animations<small>Turn off for a calmer, faster app</small></span>${tgl("stAnim", !RM)}</div></div>
    <p class="set-lbl">Privacy</p><div class="set-g">${SP ? (SP.minor ? `<div class="set-row"><span>Private profile<small>Always on for your account</small></span></div>` : `<div class="set-row"><span>Private profile<small>Only friends see your streak, posts and stories. You're not on the global board.</small></span>${tgl("stPriv", SP.public === false)}</div>`) : ""}<div class="set-row"><span>Lock with ${lkName}<small>Ask every time the app opens, or after 2 minutes away</small></span>${tgl("stLock", !!lkGet())}</div><button class="set-row" type="button" id="mapOpen"><span>Places and map<small>Saved places, who gets told, pause all</small></span>${chev}</button></div>
    <p class="set-lbl">Help</p><div class="set-g"><button class="set-row" type="button" id="stTour"><span>Take the tour<small>10 quick taps through the app</small></span>${chev}</button><button class="set-row" type="button" data-streak><span>How the streak works</span>${chev}</button></div>
    <p class="set-lbl">Community</p><div class="set-g">${MEM && MEM.no === 1 ? `<button class="set-row" type="button" id="stMod"><span>Moderation<small>Flagged words, reports, timeouts and bans</small></span>${chev}</button>` : ""}
      <button class="set-row" type="button" id="crOpen"><span>Community rules</span>${chev}</button></div>
    <p class="set-lbl">Account</p><div class="set-g">
      <button class="set-row" type="button" id="stPw"><span>Change password</span>${chev}</button>
      <div id="pwBox" hidden class="set-pw"><input type="password" id="stPwIn" autocomplete="new-password" placeholder="New password (8+ characters)"><button class="btn acc sm" type="button" id="stPwGo"><span class="bl">Save</span><span class="spin"></span></button></div>
      <button class="set-row" type="button" id="signout"><span>Sign out</span>${chev}</button>
      <button class="set-row danger" type="button" id="stWipe"><span>Erase my data<small>Deletes your plan, days, journal, photos, chats and hustles</small></span></button></div>
    <p class="mute small" style="text-align:center;margin-top:16px">Wakora Lab · version ${esc(window.BUILD)}</p></div>`, null, 1); }
document.addEventListener("change", e => { const id = e.target.id;
  if (id === "stName") { const v = e.target.value.trim(); if (!v) return; P.name = v; P.answers = Object.assign({}, P.answers, { name: v }); saveProfile(); drawHead(); toast("Name saved"); }
  if (id === "stWake" || id === "stBed") { const v = e.target.value; if (!v) return; const f = fmtT(v, id === "stBed");
    P.answers = Object.assign({}, P.answers, id === "stWake" ? { alarm: f } : { bedtime: f });
    P.plan = Object.assign({}, plan(), { targets: Object.assign({}, plan().targets, id === "stWake" ? { wake: f } : { bed: f }) });
    saveProfile(); drawAlarm(); drawHead(); drawNow(); haptic("ok"); toast(id === "stWake" ? "Wake-up set to " + f : "Lights out set to " + f); }
  if (id === "stPriv" && SP) { const pub = !e.target.checked; SP.public = pub; if (SPmap[SP.id]) SPmap[SP.id].public = pub; sb.from("social_profiles").update({ public: pub }).eq("id", U.id).then(r => { if (r.error) { SP.public = !pub; e.target.checked = pub; haptic("err"); toast("Couldn't change that. Try again.", 1); } else { haptic("ok"); toast(pub ? "Your profile is public" : "Your profile is private"); drawSocial(); } }); }
  if (id === "stHap") { HAP = e.target.checked; try { localStorage.setItem("gu_nohap", HAP ? "0" : "1"); } catch (er) {} haptic("ok"); }
  if (id === "stAnim") { RM = !e.target.checked; try { localStorage.setItem("gu_calm", RM ? "1" : "0"); } catch (er) {} document.body.classList.toggle("calm", RM); haptic(); } });
document.addEventListener("click", async e => {
  if (e.target.closest("#stList")) { closeSheet(); planSeg("routine"); goTab("plan"); }
  if (e.target.closest("#stScan")) { closeSheet(); startFaceScan(); }
  if (e.target.closest("#stAlarm")) { try { localStorage.removeItem("gu_sc"); } catch (er) {} openSheet(alarmHelp(fmtT(wakeT() || "6:30"))); }
  if (e.target.closest("#stPw")) { $("pwBox").hidden = !$("pwBox").hidden; if (!$("pwBox").hidden) $("stPwIn").focus(); }
  const pg = e.target.closest("#stPwGo"); if (pg) { const v = $("stPwIn").value; if (v.length < 8) { haptic("err"); toast("Use at least 8 characters.", 1); return; }
    busy(pg, true); const { error } = await sb.auth.updateUser({ password: v }); busy(pg, false);
    if (error) { haptic("err"); toast(error.message, 1); } else { haptic("ok"); $("stPwIn").value = ""; $("pwBox").hidden = true; toast("Password changed"); } }
  const w = e.target.closest("#stWipe"); if (w) { if (!w.dataset.sure) { w.dataset.sure = 1; haptic("err"); w.querySelector("span").firstChild.textContent = "Tap again to erase everything"; setTimeout(() => { if (w.isConnected) { delete w.dataset.sure; w.querySelector("span").firstChild.textContent = "Erase my data"; } }, 4000); return; }
    busy(w, true); try { const jp = JR.map(x => x.photo_path).filter(Boolean); if (jp.length) sb.storage.from("photos").remove(jp).catch(() => {}); await Promise.all(["days", "weights", "products", "checkins", "chat", "chat_threads", "journal_entries", "ventures", "posts", "stories", "messages"].map(t => sb.from(t).delete().eq("user_id", U.id)).concat([sb.rpc("spot_clear"), sb.from("friendships").delete().eq("requester", U.id), sb.from("friendships").delete().eq("addressee", U.id), sb.from("social_profiles").delete().eq("id", U.id)])); SP = null; await sb.from("profiles").delete().eq("id", U.id); } catch (er) {}
    try { localStorage.removeItem(cacheKey()); } catch (er) {} P = null; D = {}; W = []; PR = []; CH = []; CI = []; VN = []; JR = []; THR = []; curT = null; closeSheet(); toast("Your data is erased. Let's set you up again."); startOnboarding(null, "up"); }
});

/* checklist editor */
const GROUPS = ["Morning", "Day", "Night"];
function openChecklist() { const hs = habits();
  openSheet(`<div class="set"><button class="set-back" type="button" id="clBack"><svg class="ic" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>Settings</button>
    <h3>Your checklist</h3><p class="mute small">Your daily habits. Change the words, remove what doesn't fit, or add your own.</p>
    ${GROUPS.map(g => { const list = hs.filter(h => (GROUPS.includes(h.group) ? h.group : "Day") === g); return `<p class="set-lbl">${g}</p><div class="set-g cl-g">${list.map(h => `<div class="cl-row"><input data-hid="${esc(h.id)}" value="${esc(h.text)}" aria-label="Habit"><button type="button" class="cl-del" data-hdel="${esc(h.id)}" aria-label="Remove ${esc(h.text)}"><svg class="ic" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`).join("") || `<p class="mute small" style="margin:12px 14px">Nothing here yet.</p>`}</div>`; }).join("")}
    <p class="set-lbl">Add a habit</p><div class="set-g set-add"><input id="clNew" placeholder="e.g. Stretch 5 min" maxlength="60"><select id="clGrp">${GROUPS.map(g => `<option>${g}</option>`).join("")}</select><button class="btn acc sm" type="button" id="clAdd">Add</button></div>
    ${P && P.answers ? `<button class="btn text" type="button" id="clAuto">Rebuild it for me from my answers</button>` : ""}</div>`, null, 1); }
function setHabits(list) { freezeDays(); P = P || { id: U.id, answers: {} }; P.plan = Object.assign({}, plan(), { habits: list }); saveProfile(); drawList(); drawRing(false); }
document.addEventListener("change", e => { const i = e.target.closest("[data-hid]"); if (!i) return; const v = i.value.trim(); if (!v) return; setHabits(habits().map(h => h.id === i.dataset.hid ? Object.assign({}, h, { text: v }) : h)); toast("Saved"); });
document.addEventListener("click", e => {
  if (e.target.closest("#clBack")) { haptic(); openSettings(); }
  const d = e.target.closest("[data-hdel]"); if (d) { haptic(); const row = d.closest(".cl-row"); row.classList.add("gone"); setTimeout(() => { setHabits(habits().filter(h => h.id !== d.dataset.hdel)); openChecklist(); }, 260); }
  if (e.target.closest("#clAdd")) { const t = $("clNew").value.trim(); if (!t) { haptic("err"); $("clNew").focus(); return; } haptic("ok");
    const g = $("clGrp").value, list = habits().slice(), id = "c" + Date.now().toString(36), at = list.map(h => h.group).lastIndexOf(g);
    const item = { id, group: g, text: t }; if (at >= 0) list.splice(at + 1, 0, item); else list.push(item); list.sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group));
    setHabits(list); openChecklist(); }
  if (e.target.closest("#clAuto")) { haptic("ok"); setHabits(starterHabits(P.answers)); openChecklist(); toast("Checklist rebuilt from your answers"); }
});

/* ---------- face scan: guided front / left / right capture, scan animation, AI skin read ---------- */
const FS_STEPS = [
  { k: "front", t: "Look straight ahead", s: "Fit your face inside the oval. Hair off your forehead." },
  { k: "left", t: "Turn your head left", s: "Slowly, until your right cheek faces the camera." },
  { k: "right", t: "Now turn right", s: "Slowly, until your left cheek faces the camera." }];
let fs = null;
function fsEl() { let o = $("fs"); if (!o) { o = document.createElement("div"); o.id = "fs"; o.className = "fs"; document.body.appendChild(o); } return o; }
function fsShow(html, cls) { const o = fsEl(); o.className = "fs on " + (cls || ""); o.innerHTML = `<button class="fs-x" type="button" id="fsX" aria-label="Close"><svg class="ic" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button><div class="fs-body">${html}</div>`; o.scrollTop = 0; document.body.classList.add("fs-open"); }
function fsClose() { if (fs && fs.stream) fs.stream.getTracks().forEach(t => t.stop()); if (fs) fs.dead = true; fs = null; const o = $("fs"); if (o) { o.classList.add("out"); setTimeout(() => o.remove(), 350); } document.body.classList.remove("fs-open"); }
function startFaceScan() { haptic(); fs = { shots: [], dead: false };
  fsShow(`<div class="fs-intro"><div class="fs-face"><svg viewBox="0 0 120 150"><ellipse cx="60" cy="75" rx="44" ry="58"/><path d="M44 66h0M76 66h0M48 104q12 9 24 0"/></svg><i class="sweep"></i></div>
    <p class="eyebrow">Skin scan</p><h2>3 quick photos. Your routine, fixed.</h2><p class="mute">Front, left side, right side. The AI looks at texture, oil, dark marks and under-eyes, then builds your skincare around what it sees.</p>
    <ul class="fs-tips"><li><b>Face a window</b><span>Soft daylight, no lamp behind you</span></li><li><b>Clean face</b><span>No makeup, glasses off</span></li><li><b>Hold the phone at eye level</b><span>About an arm's length away</span></li></ul>
    <button class="btn acc big" type="button" id="fsGo"><span class="bl">Start scan</span><span class="spin"></span></button>
    <p class="mute small" style="text-align:center">Photos stay private to your account. This is skincare advice, not a diagnosis.</p></div>`, "intro"); }
async function fsCamera() { const b = $("fsGo"); if (b) busy(b, true);
  try { if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error("no camera api");
    fs.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 1706 } }, audio: false }); fs.cam = true; }
  catch (e) { fs.cam = false; }
  if (!fs || fs.dead) { if (fs && fs.stream) fs.stream.getTracks().forEach(t => t.stop()); return; }
  fs.i = 0; fs.shots = []; fsStepView(); }
function fsStepView() { const st = FS_STEPS[fs.i], dir = st.k === "front" ? "" : st.k; fs.vid = (fs.vid || 0) + 1;
  fsShow(`<div class="fs-cam ${dir}">
      ${fs.cam ? `<video id="fsV" playsinline muted autoplay></video>` : `<div class="fs-nocam"><svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="4"/></svg></div>`}
      <svg class="fs-mask" viewBox="0 0 300 400" preserveAspectRatio="xMidYMid slice"><path fill-rule="evenodd" d="M0 0h300v400H0z M150 52a104 140 0 1 0 0.01 0z"/><ellipse class="fs-oval" cx="150" cy="192" rx="104" ry="140"/><path class="fs-prog" id="fsProg" d="M150 52a104 140 0 1 1 -0.01 0" pathLength="100"/></svg>
      <div class="fs-arrows" aria-hidden="true"><i></i><i></i><i></i></div>
      <div class="fs-count" id="fsCount"></div><div class="fs-flash" id="fsFlash"></div></div>
    <div class="fs-guide" id="fsGuide"><p class="eyebrow">Step ${fs.i + 1} of 3</p><h2>${st.t}</h2><p class="mute" id="fsSub">${st.s}</p></div>
    <div class="fs-dots">${FS_STEPS.map((x, j) => `<span class="${j < fs.i ? "ok" : j === fs.i ? "on" : ""}">${fs.shots[j] ? `<img src="${fs.shots[j].data}" alt="">` : ""}<small>${x.k}</small></span>`).join("")}</div>
    ${fs.cam ? `<button class="btn text" type="button" id="fsNow">Take it now</button>` : `<button class="btn acc big" type="button" id="fsPick">Take ${st.k} photo</button><p class="mute small" style="text-align:center">Camera preview isn't available here, so your camera app opens instead.</p>`}`, "cam");
  if (fs.cam) { const v = $("fsV"); v.srcObject = fs.stream; v.play().catch(() => {}); fsCountdown(); } }
async function fsCountdown() { const my = fs, i = fs.i, vid = fs.vid, turn = FS_STEPS[i].k !== "front", live = () => fs && fs === my && fs.vid === vid && !fs.taking && $("fsSub");
  await wait(turn ? 2600 : 1800); if (!live()) return;
  $("fsSub").textContent = "Hold still…"; const pr = $("fsProg"), c = $("fsCount"); pr.classList.add("go");
  for (let n = 3; n >= 1; n--) { if (!live()) return; c.textContent = n; c.classList.remove("pop"); void c.offsetWidth; c.classList.add("pop"); haptic(); await wait(1000); }
  if (live()) fsSnap(); }
async function fsSnap() { if (!fs || fs.taking) return; fs.taking = true; const v = $("fsV");
  const vw = v.videoWidth || 720, vh = v.videoHeight || 960, ar = 3 / 4; let sw = vw, sh = vw / ar; if (sh > vh) { sh = vh; sw = vh * ar; }
  const cv = document.createElement("canvas"), W2 = Math.min(768, Math.round(sw)); cv.width = W2; cv.height = Math.round(W2 / ar);
  cv.getContext("2d").drawImage(v, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, cv.width, cv.height);
  const data = cv.toDataURL("image/jpeg", 0.85); fsGot({ data, b64: data.split(",")[1] }); }
async function fsGot(shot) { const f = $("fsFlash"); if (f) { f.classList.remove("go"); void f.offsetWidth; f.classList.add("go"); }
  haptic("ok"); fs.shots[fs.i] = shot; const dot = document.querySelectorAll(".fs-dots span")[fs.i]; if (dot) { dot.className = "ok pop"; dot.insertAdjacentHTML("afterbegin", `<img src="${shot.data}" alt="">`); }
  const g = $("fsGuide"); if (g) g.innerHTML = `<p class="eyebrow">Step ${fs.i + 1} of 3</p><h2>Got it ✓</h2><p class="mute">${fs.i < 2 ? "Next angle coming up." : "That's all three."}</p>`;
  if (fs.redo) { fs.redo = false; await wait(800); if (!fs) return; fs.taking = false; fsReview(); return; }
  await wait(1100); if (!fs) return; fs.taking = false;
  if (fs.i < 2) { fs.i++; fsStepView(); } else fsReview(); }
function fsReview() { if (fs.stream) { fs.stream.getTracks().forEach(t => t.stop()); fs.stream = null; }
  fsShow(`<p class="eyebrow">Check your photos</p><h2>Look clear?</h2><p class="mute">Blurry or dark photos give a weaker read. Retake any of them.</p>
    <div class="fs-review">${FS_STEPS.map((x, j) => `<button type="button" class="fs-rv" data-retake="${j}" style="animation-delay:${j * 0.12}s"><img src="${fs.shots[j].data}" alt="${x.k} photo"><small>${x.k}</small><span>Retake</span></button>`).join("")}</div>
    <button class="btn acc big" type="button" id="fsAnalyze">Analyze my skin</button>`, "review"); }
async function fsAnalyze() { const front = fs.shots[0].data, my = fs;
  const pts = []; for (let r = 0; r < 9; r++) for (let c = 0; c < 7; c++) { const y = 0.16 + r * 0.085, half = Math.sqrt(Math.max(0, 1 - ((y - 0.5) / 0.38) ** 2)) * 0.32, x = 0.5 + (c / 6 - 0.5) * 2 * half; if (half > 0.06) pts.push([x * 300 + (Math.random() - .5) * 8, y * 400 + (Math.random() - .5) * 8]); }
  const lines = []; pts.forEach((p, i) => pts.slice(i + 1).forEach(q => { const d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d < 44) lines.push([p, q]); }));
  const LBL = ["Mapping your face", "Checking texture and pores", "Reading tone and dark marks", "Looking at under-eyes", "Writing your routine"];
  fsShow(`<div class="fs-an"><div class="fs-pic"><img src="${front}" alt=""><svg class="mesh" viewBox="0 0 300 400" preserveAspectRatio="xMidYMid slice">${lines.map((l, i) => `<line x1="${l[0][0].toFixed(1)}" y1="${l[0][1].toFixed(1)}" x2="${l[1][0].toFixed(1)}" y2="${l[1][1].toFixed(1)}" style="animation-delay:${(0.3 + i * 0.006).toFixed(3)}s"/>`).join("")}${pts.map((p, i) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.2" style="animation-delay:${(0.2 + i * 0.03).toFixed(2)}s"/>`).join("")}</svg><div class="laser"></div><i class="cn tl"></i><i class="cn tr"></i><i class="cn bl"></i><i class="cn br"></i></div>
    <div class="fs-thumbs">${fs.shots.map((s, j) => `<img src="${s.data}" alt="" style="animation-delay:${j * 0.6}s">`).join("")}</div>
    <h2 class="fs-an-t">Scanning your skin</h2><ul class="bsteps" id="fsSteps">${LBL.map(t => `<li><i></i>${t}</li>`).join("")}</ul></div>`, "an");
  const lis = [...$("fsSteps").children]; let k = 0; lis[0].className = "act";
  const iv = setInterval(() => { if (k < lis.length - 2) { lis[k].className = "ok"; haptic(); k++; lis[k].className = "act"; } }, 1700), t0 = Date.now();
  let res = null, err = null;
  try { res = (await ai("skin", { images: fs.shots.map(s => s.b64) })).skin; } catch (e) { err = e; }
  const left = 8000 - (Date.now() - t0); if (left > 0) await wait(left); clearInterval(iv);
  if (!fs || fs !== my) return;
  if (err || !res) { haptic("err"); fsShow(`<div class="fs-fail"><h2>Couldn't finish the scan</h2><p class="mute">${esc(err ? err.message : "No result came back.")}</p><button class="btn acc big" type="button" id="fsAnalyze">Try again</button><button class="btn text" type="button" id="fsX2">Close</button></div>`, "review"); return; }
  for (; k < lis.length; k++) { lis[k].className = "ok"; if (k + 1 < lis.length) lis[k + 1].className = "act"; haptic(); await wait(450); }
  await wait(500);
  const scan = Object.assign({ at: new Date().toISOString(), photos: [] }, res);
  if (!DEMO) { try { const ts = Date.now(); for (let j = 0; j < 3; j++) { const path = U.id + "/skin/" + ts + "-" + FS_STEPS[j].k + ".jpg"; const up = await sb.storage.from("photos").upload(path, toBlob(fs.shots[j].data), { contentType: "image/jpeg" }); if (!up.error) scan.photos.push(path); } } catch (e) {} }
  P.plan = Object.assign({}, plan(), { skin_scans: [scan, ...((plan().skin_scans) || [])].slice(0, 8) }); saveProfile(); drawSkinCard();
  haptic("ok"); fsResult(scan, front); setTimeout(confetti, 300); }
const LV = { Mild: "lv1", Moderate: "lv2", Noticeable: "lv3" };
function fsResult(s, img) { fs = fs || { shots: [] };
  const d = new Date(s.at || Date.now()).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  fsShow(`<div class="fs-res"><div class="fs-rhead">${img ? `<img src="${img}" alt="">` : `<div class="fs-noimg"><svg viewBox="0 0 120 150"><ellipse cx="60" cy="75" rx="44" ry="58"/></svg></div>`}<div><p class="eyebrow">Skin scan · ${esc(d)}</p><h2>Your skin read</h2>${s.skin_type ? `<span class="chip">Skin type <b>${esc(s.skin_type)}</b></span>` : ""}</div></div>
    <p class="fs-sum">${esc(s.summary || "")}</p>${s.photo_quality && !/^good/i.test(s.photo_quality) ? `<p class="small" style="color:var(--warn)">Photo note: ${esc(s.photo_quality)}</p>` : ""}
    ${(s.strengths || []).length ? `<h3>Already good</h3><div class="fs-good">${s.strengths.map(x => `<span>✓ ${esc(x)}</span>`).join("")}</div>` : ""}
    ${(s.concerns || []).length ? `<h3>What to work on</h3>${s.concerns.map((c, i) => `<div class="fs-c" style="animation-delay:${i * 0.1}s"><div class="fs-ch"><b>${esc(c.issue)}</b><span class="lv ${LV[c.level] || "lv1"}">${esc(c.level || "Mild")}</span></div><small class="mute">${esc(c.area || "")}</small><p>${esc(c.note || "")}</p>${c.fix ? `<p class="fix">${esc(c.fix)}</p>` : ""}</div>`).join("")}` : ""}
    <h3>Your routine</h3><div class="fs-rt"><div><b>Morning</b>${O(s.am)}</div><div><b>Night</b>${O(s.pm)}</div></div>
    ${(s.weekly || []).length ? `<p class="small"><b>Once or twice a week:</b> ${esc(s.weekly.join(", "))}</p>` : ""}
    ${(s.look_for || []).length ? `<h3>What to look for</h3>${s.look_for.map(x => `<div class="item"><span><b style="font-family:Inter;font-weight:600">${esc(x.type)}</b><small>${esc(x.why)}</small></span><span class="chip">${esc(x.ingredient)}</span></div>`).join("")}` : ""}
    ${s.see_derm ? `<div class="fs-derm"><b>Worth a dermatologist visit</b><p class="small">${esc(s.see_derm)}</p></div>` : ""}
    ${s.notes ? `<p class="mute small">${esc(s.notes)}</p>` : ""}
    <button class="btn acc big" type="button" id="fsUse">Use this routine</button><button class="btn text" type="button" id="fsX2">Done</button>
    <p class="mute small" style="text-align:center">Skincare advice from photos, not a medical diagnosis.</p></div>`, "res");
  fs.view = s; }
function useScan(s) { const p = plan(), hs = habits().slice();
  if (!hs.some(h => h.id === "am")) hs.unshift({ id: "am", group: "Morning", text: "AM skincare + SPF" });
  if (!hs.some(h => h.id === "pm")) hs.push({ id: "pm", group: "Night", text: "PM skincare" });
  (s.habits || []).slice(0, 2).forEach((t, i) => { if (!hs.some(h => h.text === t)) hs.push({ id: "sk" + i + Date.now().toString(36), group: "Night", text: t }); });
  hs.sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group));
  P.plan = Object.assign({}, p, { habits: hs, skincare: { am: s.am || [], pm: s.pm || [], notes: [s.weekly && s.weekly.length ? "Weekly: " + s.weekly.join(", ") + "." : "", s.notes || ""].join(" ").trim() } });
  saveProfile(); drawAll(); }
document.addEventListener("click", e => {
  if (e.target.closest("#fsX,#fsX2")) { haptic(); fsClose(); }
  if (e.target.closest("#fsGo")) { haptic(); fsCamera(); }
  if (e.target.closest("#fsNow") && fs && !fs.taking) fsSnap();
  if (e.target.closest("#fsPick")) pickPhoto(async f => { try { const sh = await shrink(f, 768); fsGot(sh); } catch (er) { toast(er.message, 1); } });
  const rt = e.target.closest("[data-retake]"); if (rt) { haptic(); fs.i = +rt.dataset.retake; fs.redo = true;
    (fs.cam === false ? Promise.resolve() : navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false }).then(st => { fs.stream = st; fs.cam = true; }).catch(() => { fs.cam = false; })).then(() => { if (fs) fsStepView(); }); }
  if (e.target.closest("#fsAnalyze")) { haptic(); fsAnalyze(); }
  if (e.target.closest("#fsUse") && fs && fs.view) { useScan(fs.view); haptic("ok"); fsClose(); goTab("plan"); toast("Routine updated. It's in your Plan and checklist."); }
  if (e.target.closest("#skGo")) startFaceScan();
  const sv = e.target.closest("[data-scan]"); if (sv) { const s = (plan().skin_scans || [])[+sv.dataset.scan]; if (s) { haptic(); fs = { shots: [] }; fsResult(s, null); } }
});
function drawSkinCard() { const el = $("skinCard"); if (!el) return; const sc = plan().skin_scans || [], s = sc[0];
  el.innerHTML = s ? `<div class="sk-top"><div class="sk-ic"><svg viewBox="0 0 24 24"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><circle cx="12" cy="12" r="4"/></svg></div><div><div class="kicker">Last skin scan · ${esc(new Date(s.at).toLocaleDateString(undefined, { month: "short", day: "numeric" }))}</div><b>${(s.concerns || []).length ? (s.concerns || []).length + " things to work on" : "Looking good"}${s.skin_type ? " · " + esc(s.skin_type) : ""}</b></div></div>
    <div class="sk-btns"><button class="btn ghost sm" type="button" data-scan="0">See results</button><button class="btn acc sm" type="button" id="skGo">Scan again</button></div>`
    : `<div class="sk-top"><div class="sk-ic pulse"><svg viewBox="0 0 24 24"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><circle cx="12" cy="12" r="4"/></svg></div><div><div class="kicker">New · Skin scan</div><b>Scan your face, get a routine made for your skin</b></div></div>
    <button class="btn acc" type="button" id="skGo">Start skin scan</button>`; }

/* ---------- v2.4: tailored starter plan (used for new users if the AI is busy, and as the base the checklist reads from) ---------- */
function inches(h) { const m = String(h || "").match(/(\d)\s*(?:'|ft|’)\s*(\d{1,2})?/); if (m) return +m[1] * 12 + (+m[2] || 0); const cm = String(h || "").match(/(\d{3})\s*cm/); return cm ? +cm[1] / 2.54 : 0; }
const isMinor = a => { const g = +((a || {}).age); return g > 0 && g < 18; };
function tailorTargets(a) { const t = {}, lb = +a.weight || 0, inch = inches(a.height), age = +a.age || 25, g = a.goals || [], days = a.train_where && a.train_where !== "Not training yet" ? +a.train_days || 3 : 0;
  t.wake = a.alarm || a.wake || "6:30"; t.bed = a.bedtime || a.bed || "10:30"; t.gym_days = days || 3; t.sleep_hours = age < 18 ? 9 : 8;
  t.water_cups = lb ? Math.max(8, Math.min(14, Math.round(lb / 2 / 8))) : 8;
  t.goal = g.length ? g.slice(0, 2).join(" + ") : "Build the daily basics";
  if (isMinor(a)) return t; // no calorie or macro targets for teens
  const m = foodMath(a), dg = m.goal; if (m.cal) { t.calories = m.cal; t.protein_g = m.protein; }
  else { t.calories = dg === "Bulk" ? 2800 : dg === "Lose fat" ? 2000 : 2400; t.protein_g = dg === "Bulk" ? 150 : 120; }
  t.fat_g = Math.round(t.calories * 0.28 / 9); t.carbs_g = Math.max(0, Math.round((t.calories - t.protein_g * 4 - t.fat_g * 9) / 4)); return t; }
function tailorSchedule(a, t) { const w = hm(t.wake) || { h: 6, m: 30 }, b = hm(t.bed, 1) || { h: 22, m: 30 }, W0 = w.h * 60 + w.m, B0 = b.h * 60 + b.m + (b.h < 6 ? 1440 : 0);
  const T = m => { m = ((m % 1440) + 1440) % 1440; const h = Math.floor(m / 60), mm = m % 60; return (h % 12 || 12) + ":" + String(mm).padStart(2, "0") + " " + (h >= 12 ? "PM" : "AM"); };
  const train = a.train_where && a.train_where !== "Not training yet", rows = [];
  rows.push({ time: T(W0), text: "Up, big glass of water, open the blinds" }); rows.push({ time: T(W0 + 10), text: "AM skincare + SPF" + ((a.extras || []).includes("Teeth") ? ", brush" : "") });
  rows.push({ time: T(W0 + 30), text: "Breakfast with protein" });
  if (a.schedule) rows.push({ time: T(W0 + 90), text: "Your fixed stuff: " + String(a.schedule).slice(0, 80), flex: true });
  rows.push({ time: "12:30 PM", text: "Lunch" + ((a.habits || []).includes("Caffeine after noon") ? ". Last caffeine of the day" : ""), flex: true });
  rows.push({ time: "3:30 PM", text: "Snack + water refill", flex: true });
  if (train) rows.push({ time: "5:30 PM", text: (a.train_where === "Gym" ? "Gym: " : "Train at home: ") + "today's workout", flex: true }); else rows.push({ time: "5:30 PM", text: "30 min walk", flex: true });
  rows.push({ time: "7:00 PM", text: "Dinner", flex: true });
  rows.push({ time: T(B0 - 60), text: "Phone away, lights dim" }); rows.push({ time: T(B0 - 30), text: "PM skincare, brush + floss" }); rows.push({ time: T(B0), text: "Lights out" });
  return rows; }
function tailorSkin(a) { const ty = a.skin_type || "Normal", sk = a.skin || [], am = [], pm = [], notes = [];
  const wash = ty === "Oily" ? "Gel or foaming cleanser" : ty === "Dry" ? "Cream or hydrating cleanser (or just water)" : "Gentle cleanser";
  const moist = ty === "Oily" ? "Light gel moisturizer" : ty === "Dry" ? "Rich ceramide cream" : "Moisturizer";
  am.push(ty === "Dry" ? "Rinse with water" : wash);
  if (sk.includes("Dark marks")) am.push("Niacinamide or vitamin C serum");
  if (sk.includes("Under-eye circles") || sk.includes("Puffy eyes")) am.push("Caffeine eye cream, tap it in");
  am.push(moist); am.push("SPF 30+ (every day, even cloudy)");
  pm.push(sk.includes("Acne") ? "Salicylic acid (BHA) or benzoyl peroxide 2.5% cleanser" : wash);
  if (sk.includes("Dark marks") || sk.includes("Acne")) pm.push("Azelaic acid 10% (fades marks, calms breakouts)");
  else if (sk.includes("Scars / texture")) pm.push("Adapalene 0.1% gel, 2 to 3 nights a week to start");
  if (sk.includes("Redness")) pm.push("Centella or ceramide serum");
  pm.push(sk.includes("Dryness") ? "Ceramide cream, thicker layer" : moist);
  if (sk.includes("Scars / texture") && (sk.includes("Acne") || sk.includes("Dark marks"))) notes.push("After 4 weeks, add adapalene 0.1% on nights you skip azelaic acid.");
  notes.push("Add one new product at a time, 2 weeks apart, so you know what works.");
  if (a.products) notes.push("Keep using what you already have if it fits these steps.");
  return { am, pm, notes: notes.join(" ") }; }
function tailorWorkouts(a) { const st = a.train_style || [], lv = a.train_level || "New", days = +a.train_days || 3, gym = a.train_where === "Gym", new_ = lv === "New";
  const sets = new_ ? "3 × 8–12" : "4 × 6–10", X = (name, s, why, how) => ({ name, sets: s || sets, why, how });
  if (!a.train_where || a.train_where === "Not training yet") return { style: "Daily walks and simple bodyweight moves while you get the basics down.", list: [{ name: "Starter", focus: "Full body, 20 min", exercises: [X("Brisk walk", "30 min", "Heart and mood", "Phone down, steady pace"), X("Push-ups (knees OK)", "3 × max", "Chest and arms", "Body straight like a plank"), X("Bodyweight squats", "3 × 15", "Legs", "Sit back, chest up")] }], notes: "Start with walking every day. When it feels easy, pick a training style in Settings and rebuild your plan." };
  if (st.includes("Calisthenics / bodyweight") || (!gym && !st.includes("Running / cardio") && !st.includes("Yoga / mobility")))
    return { style: "Calisthenics, so you can train anywhere and build a lean, athletic look.", list: [
      { name: "Push day", focus: "Chest, shoulders, triceps", exercises: [X("Push-ups", "4 × max", "Chest and arms", "Elbows at 45°, full lockout"), X("Pike push-ups", null, "Shoulders", "Hips high, head between hands"), X("Bench or chair dips", null, "Triceps", "Shoulders down, elbows back"), X("Plank", "3 × 45 sec", "Core", "Squeeze glutes")] },
      { name: "Pull + legs", focus: "Back, biceps, legs", exercises: [X(gym ? "Pull-ups (assisted OK)" : "Door-frame or table rows", null, "Back and posture", "Pull your chest to the bar"), X("Bulgarian split squats", "3 × 10 each", "Legs", "Front knee over toes"), X("Glute bridges", "3 × 15", "Glutes", "Pause at the top"), X("Hollow hold", "3 × 30 sec", "Core", "Low back flat")] }],
      notes: "Alternate the two, " + days + " days a week. Add reps every session; when you hit the top, make it harder (slower, elevated feet, a backpack)." };
  if (st.includes("Running / cardio")) return { style: "Running plus 2 short strength days, for conditioning and a lean build.", list: [
      { name: "Easy run", focus: "Base cardio", exercises: [X("Easy run", "20–35 min", "Heart and endurance", "You should be able to talk"), X("Strides", "4 × 20 sec", "Speed", "Fast but relaxed")] },
      { name: "Strength", focus: "Full body", exercises: [X(gym ? "Goblet squat" : "Bodyweight squat", null, "Legs", "Chest up"), X(gym ? "Dumbbell row" : "Table rows", null, "Back", "Squeeze shoulder blades"), X("Push-ups", "3 × max", "Chest", "Body straight"), X("Side plank", "3 × 30 sec each", "Core", "Hips high")] }],
      notes: "Run 2 to 3 days, strength 2 days. Add no more than 10% running time per week." };
  if (st.includes("Yoga / mobility")) return { style: "Mobility and yoga plus simple strength, for posture and feeling good.", list: [
      { name: "Mobility flow", focus: "20 min", exercises: [X("Cat-cow", "10 reps", "Spine", "Slow, with your breath"), X("World's greatest stretch", "5 each side", "Hips and back", "Reach to the ceiling"), X("Wall angels", "3 × 10", "Posture", "Low back on the wall")] },
      { name: "Strength", focus: "Full body", exercises: [X("Push-ups", "3 × max", "Chest", "Body straight"), X("Squats", "3 × 15", "Legs", "Sit back"), X(gym ? "Lat pulldown" : "Band or table rows", null, "Back", "Pull to the chest")] }],
      notes: "Mobility most days, strength 2 to 3 days." };
  /* gym lifting (default for gym users) */
  const upper = { name: "Upper", focus: "Chest, back, shoulders, arms", exercises: [X("Bench press or dumbbell press", null, "Chest", "Feet planted, bar to mid-chest"), X("Lat pulldown or pull-ups", null, "Back width", "Pull elbows to your pockets"), X("Seated row", null, "Back and posture", "Chest up, squeeze"), X("Dumbbell shoulder press", "3 × 8–12", "Shoulders", "Don't arch your back"), X("Curls + triceps pushdowns", "3 × 12", "Arms", "No swinging")] };
  const lower = { name: "Lower", focus: "Legs and core", exercises: [X(new_ ? "Leg press or goblet squat" : "Back squat", null, "Legs", "Knees track over toes"), X("Romanian deadlift", "3 × 8–10", "Hamstrings and glutes", "Hips back, flat back"), X("Walking lunges", "3 × 10 each", "Legs", "Long steps, upright"), X("Calf raises", "3 × 15", "Calves", "Full stretch at the bottom"), X("Hanging knee raises", "3 × 12", "Core", "No swinging")] };
  return { style: (st.includes("Athletic / sports") ? "Athletic upper/lower split" : "Upper/lower split") + " at the gym, the fastest way to build muscle as a " + lv.toLowerCase() + " lifter.", list: [upper, lower], notes: "Alternate Upper and Lower, " + days + " days a week. Add weight or a rep each session (progressive overload)." }; }
function tailorSections(a) { const S = [], hb = a.habits || [], ex = a.extras || [];
  S.push({ title: "Sleep", subtitle: "Your biggest lever", bullets: ["Same wake time every day, weekends too", hb.includes("Phone in bed") ? "Phone charges across the room, use a real alarm" : "Phone away an hour before bed", hb.includes("Caffeine after noon") ? "Last caffeine before noon" : "Caffeine before 2 PM", "Cool, dark, quiet room"] });
  if ((a.skin || []).some(s => s === "Under-eye circles" || s === "Puffy eyes")) S.push({ title: "Under-eyes", subtitle: "Less puffy, less dark", bullets: ["7.5+ hours of sleep is the main fix", "Cold spoon or cold rinse in the morning", "Less salt and alcohol at night", "Sleep slightly elevated"] });
  const hair = { Straight: "Light products, wash every 1 to 2 days", Wavy: "Sea salt spray or light cream, scrunch, air dry", Curly: "Wash 2 to 3x a week, leave-in conditioner, don't brush dry", Coily: "Moisture first: leave-in + oil, protect at night", "Short / buzzed": "Clean edges every 2 weeks, moisturize the scalp" }[a.hair];
  S.push({ title: "Hair & grooming", subtitle: a.hair || "Clean and sharp", bullets: [hair || "Find a style that suits your face shape", "Haircut every 3 to 5 weeks", "Brows and facial hair kept neat"] });
  if (ex.includes("Teeth") || (a.goals || []).includes("Whiter teeth")) S.push({ title: "Teeth", subtitle: "Brighter smile", bullets: ["Brush 2 min twice a day, floss nightly", "Whitening strips: follow the box, don't overdo it", "Rinse with water after coffee"] });
  if (ex.includes("Scent")) S.push({ title: "Scent", subtitle: "Smell good, not loud", bullets: ["Shower daily, deodorant after", "1 to 3 sprays of one signature scent", "Clean clothes and fresh shoes"] });
  if (ex.includes("Posture") || (a.goals || []).includes("Better posture")) S.push({ title: "Posture", subtitle: "Stand taller", bullets: ["Wall angels and chin tucks daily", "Screen at eye level", "Strong back = better posture: row and pull"] });
  if (ex.includes("Wardrobe") || (a.goals || []).includes("Better style")) S.push({ title: "Wardrobe", subtitle: "Fit over brand", bullets: ["Clothes that fit your shoulders and length", "Neutral basics: black, white, grey, navy, olive", "Clean white sneakers go with everything"] });
  if (ex.includes("Looking good on camera")) S.push({ title: "On camera", subtitle: "Photos and video", bullets: ["Face a window for soft light", "Camera at or slightly above eye level", "Chin slightly forward and down"] });
  return S; }
function tailorShopping(a) { const sk = a.skin || [], ty = a.skin_type, L = [];
  L.push({ item: ty === "Oily" ? "Gel cleanser" : "Gentle cleanser", why: "Base of your routine", price: "$10" });
  L.push({ item: "SPF 30+ sunscreen", why: "Protects skin, stops dark marks darkening", price: "$12" });
  L.push({ item: ty === "Dry" ? "Ceramide cream" : "Moisturizer", why: "Keeps skin calm", price: "$12" });
  if (sk.includes("Dark marks") || sk.includes("Acne")) L.push({ item: "Azelaic acid 10%", why: "Fades marks, calms breakouts", price: "$12" });
  if (sk.includes("Under-eye circles") || sk.includes("Puffy eyes")) L.push({ item: "Caffeine eye serum", why: "Less puffy mornings", price: "$9" });
  if (a.train_where === "Gym" || (a.goals || []).includes("Build muscle")) L.push({ item: "Whey protein", why: "Easy way to hit protein", price: "$35" });
  return L; }
function starterPlan(a, old) { a = a || {}; const t = tailorTargets(a), wk = tailorWorkouts(a), g = a.goals || [];
  return Object.assign({}, FALLBACK, { summary: "Built around " + (g.length ? g.slice(0, 3).join(", ").toLowerCase() : "the basics") + ", your " + fmtT(t.wake) + " wake-up" + (a.train_where && a.train_where !== "Not training yet" ? ", " + t.gym_days + " training days" : "") + " and your " + (a.skin_type || "").toLowerCase() + " skin.",
    targets: t, habits: starterHabits(a), schedule: tailorSchedule(a, t), skincare: tailorSkin(a), training_style: wk.style, workouts: wk.list, workout_notes: wk.notes, sections: tailorSections(a), shopping: tailorShopping(a), meals: tailorMeals(a, t) }, keepOnRebuild(old)); }

/* ---------- food log: presets, quick add, photo calorie estimate ---------- */
function flog(k) { const r = D[k] = D[k] || {}; if (!Array.isArray(r.log)) r.log = [];
  if (Array.isArray(r.meals) && r.meals.length) { r.meals.forEach(id => { const x = mealOf(id); if (x && !r.log.some(e => e.ref === id)) r.log.push(entryOf(x, "preset", id)); }); delete r.meals; saveDay(k); }
  return r.log; }
function entryOf(x, src, ref) { const cal = +x.cal || 0, p = +x.protein || 0, f = x.fat != null ? +x.fat : Math.round(cal * 0.3 / 9), c = x.carbs != null ? +x.carbs : Math.max(0, Math.round((cal - p * 4 - f * 9) / 4));
  return { id: "e" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: x.name, cal, p, c, f, src, ref: ref || null, t: Date.now() }; }
function macroT() { const t = plan().targets || {}; if (isMinor(P && P.answers) || (!+t.calories && !knows("food"))) return null; const cal = +t.calories || 2400, p = +t.protein_g || 130, f = +t.fat_g || Math.round(cal * 0.28 / 9), c = +t.carbs_g || Math.max(0, Math.round((cal - p * 4 - f * 9) / 4)); return { cal, p, c, f }; }
const sums = k => flog(k).reduce((a, e) => ({ cal: a.cal + (+e.cal || 0), p: a.p + (+e.p || 0), c: a.c + (+e.c || 0), f: a.f + (+e.f || 0) }), { cal: 0, p: 0, c: 0, f: 0 });
function logFood(k, e) { flog(k).push(e); saveDay(k); drawFood(); haptic("ok"); }
function drawFood() { const k = sel, s = sums(k), T = macroT();
  document.querySelectorAll("[data-calring]").forEach(svg => { const fg = svg.querySelector(".fg"), pct = T ? Math.min(100, s.cal / T.cal * 100) : (s.cal ? 100 : 0); fg.style.strokeDashoffset = 100 - pct; svg.classList.toggle("over", !!T && s.cal > T.cal * 1.05); });
  document.querySelectorAll("[data-calnum]").forEach(el => { const v = T ? Math.round(Math.abs(T.cal - s.cal)) : Math.round(s.cal); tween(el, v); });
  document.querySelectorAll("[data-callbl]").forEach(el => el.textContent = !T ? "cal eaten" : s.cal > T.cal ? "cal over" : "cal left");
  const M = [["Protein", "p", "var(--acc)"], ["Carbs", "c", "#8fd6ae"], ["Fat", "f", "#ffc45a"]];
  document.querySelectorAll("[data-macros]").forEach(el => { el.innerHTML = M.map(([n, key, col]) => { const goal = T ? T[key] : 0, v = Math.round(s[key]);
    return `<div class="mac"><div class="mac-t"><span>${n}</span><b>${v}${goal ? `<small> / ${goal} g</small>` : " g"}</b></div><div class="mac-b"><i style="width:${goal ? Math.min(100, v / goal * 100) : (v ? 100 : 0)}%;background:${col}"></i></div></div>`; }).join(""); });
  const L = $("flist"); if (L) { const log = flog(k).slice().sort((a, b) => (a.t || 0) - (b.t || 0));
    L.innerHTML = log.length ? log.map(e => `<div class="fe" data-fe="${esc(e.id)}"><span class="fe-ic ${esc(e.src)}">${e.src === "photo" ? "📷" : e.src === "preset" ? "🍽" : "✎"}</span><div><b>${esc(e.name)}</b><small>${e.t ? new Date(e.t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) + " · " : ""}P ${Math.round(e.p)} · C ${Math.round(e.c)} · F ${Math.round(e.f)}</small></div><span class="fe-cal">${Math.round(e.cal)}</span><button type="button" class="fe-x" data-fdel="${esc(e.id)}" aria-label="Remove ${esc(e.name)}"><svg class="ic" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`).join("")
      : `<div class="fe-empty"><span>🍳</span><b>Nothing logged ${k === today ? "today" : "this day"}</b><small>Snap a photo of your food or pick from your meal ideas.</small></div>`; }
  drawMenuOn(); }
function tween(el, to) { const from = +el.dataset.v || 0, t0 = performance.now(), D2 = RM ? 1 : 700; el.dataset.v = to; (function f(t) { const k = Math.min(1, (t - t0) / D2); el.textContent = Math.round(from + (to - from) * (1 - (1 - k) ** 3)).toLocaleString(); if (k < 1) requestAnimationFrame(f); })(t0); }
function drawMenuOn() { const refs = flog(sel).map(e => e.ref).filter(Boolean); document.querySelectorAll("#menu .meal").forEach(b => b.classList.toggle("on", refs.includes(b.dataset.id))); }
document.addEventListener("click", e => { const d = e.target.closest("[data-fdel]"); if (!d) return; const row = d.closest(".fe"); haptic(); row.classList.add("gone");
  setTimeout(() => { const r = D[sel]; r.log = flog(sel).filter(x => x.id !== d.dataset.fdel); saveDay(sel); drawFood(); }, 250); });
/* add food sheet */
function openAddFood() { haptic(); const recent = []; Object.keys(D).sort().reverse().forEach(k => (D[k].log || []).slice().reverse().forEach(x => { if (recent.length < 8 && !recent.some(r => r.name === x.name)) recent.push(x); }));
  const presets = []; Object.entries(plan().meals || {}).forEach(([k, arr]) => (arr || []).forEach((x, i) => presets.push({ id: k + "|" + i, k, x })));
  openSheet(`<h3>Add food</h3><p class="mute small">Logging to ${sel === today ? "today" : esc(kd(sel).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" }))}.</p>
    <button class="btn acc" type="button" id="snapMeal2"><svg class="ic" viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="4"/></svg>Snap a photo, AI counts it</button>
    <p class="set-lbl">Or just say what you had</p><div class="tellai"><textarea id="qaN" rows="1" maxlength="300" placeholder="2 eggs, toast, a coffee" aria-label="What did you eat"></textarea><button type="button" class="micb" data-mic="qaN" aria-label="Say it instead">${IC.mic}</button><button type="button" class="go" id="qaGo">Count it</button></div><button class="btn text" type="button" id="qaHand">I'll type the numbers myself</button>
    ${recent.length ? `<p class="set-lbl">Recent</p><div class="pick">${recent.map((x, i) => `<button type="button" data-recent="${i}"><b>${esc(x.name)}</b><small>${Math.round(x.cal)} cal · ${Math.round(x.p)} g protein</small><span>+</span></button>`).join("")}</div>` : ""}
    ${presets.length ? `<p class="set-lbl">From your meal ideas</p><div class="pick">${presets.map(p => `<button type="button" data-preset="${esc(p.id)}"><b>${esc(p.x.name)}</b><small>${esc(p.k)} · ${esc(p.x.cal)} cal · ${esc(p.x.protein)} g protein</small><span>+</span></button>`).join("")}</div>` : ""}`, null, 1);
  openAddFood.recent = recent; }
document.addEventListener("click", e => {
  if (e.target.closest("#addFood,#addFood2")) openAddFood();
  if (e.target.closest("#snapMeal,#snapMeal2,#snapMeal3")) { closeSheet(); snapMeal(); }
  if (e.target.closest("#fcOpen")) { closeSheet(); goTab("plan"); setTimeout(() => planSeg("food"), 60); }
  if (e.target.closest("#qaHand")) { haptic(); foodResult({ name: $("qaN").value.trim() || "Meal", items: [] }); addItem(); }
  const qg = e.target.closest("#qaGo"); if (qg) { const n = $("qaN").value.trim(); if (!n) { haptic("err"); toast("Type or say what you had.", 1); return; } haptic(); qg.disabled = true; qg.textContent = "…"; ai("foodfix", { items: [], text: n }).then(r => { if (!$("qaN")) return; const f = r.food || r; haptic("ok"); foodResult({ name: f.name || n.slice(0, 60), items: f.items }); }).catch(er => { haptic("err"); toast(er.message + " Type the numbers yourself for now.", 1); if (qg.isConnected) { qg.disabled = false; qg.textContent = "Count it"; } }); }
  const rc = e.target.closest("[data-recent]"); if (rc) { const x = openAddFood.recent[+rc.dataset.recent]; logFood(sel, Object.assign({}, x, { id: "e" + Date.now().toString(36), t: Date.now() })); rc.classList.add("added"); toast("Logged " + x.name); }
  const pr = e.target.closest("[data-preset]"); if (pr) { const x = mealOf(pr.dataset.preset); if (x) { logFood(sel, entryOf(x, "preset", pr.dataset.preset)); pr.classList.add("added"); toast("Logged " + x.name); } }
});
/* photo → AI estimate */
function snapMeal() { pickPhoto(async f => { let img; try { img = await shrink(f, 1024); } catch (er) { toast(er.message, 1); return; }
  const ov = document.createElement("div"); ov.className = "scan-ov food-ov"; ov.innerHTML = `<div><div class="pic"><img alt="" src="${img.data}"><div class="laser"></div><div class="fdots">${Array.from({ length: 9 }, (_, i) => `<i style="left:${15 + (i * 37) % 70}%;top:${18 + (i * 53) % 64}%;animation-delay:${(i * 0.25).toFixed(2)}s"></i>`).join("")}</div></div><div class="cap" id="foodCap">Looking at your plate…</div></div>`; document.body.appendChild(ov);
  const caps = ["Looking at your plate…", "Spotting each food…", "Guessing the portions…", "Counting calories and protein…"]; let ci2 = 0; const iv = setInterval(() => { const c = $("foodCap"); if (c) { c.classList.remove("swap"); void c.offsetWidth; c.classList.add("swap"); c.textContent = caps[++ci2 % caps.length]; } }, 1600);
  try { const r = await ai("food", { image: img.b64, type: "image/jpeg" }); clearInterval(iv); ov.remove(); haptic("ok"); foodResult(r.food || r, img.data); }
  catch (er) { clearInterval(iv); ov.remove(); haptic("err"); toast(er.message, 1); } }); }
/* ---------- water ---------- */
function waterGoal() { const t = plan().targets || {}; if (+t.water_cups) return Math.min(16, +t.water_cups); const lb = +((W[W.length - 1] || {}).v) || +((P && P.answers && P.answers.weight) || 0); return lb ? Math.max(8, Math.min(14, Math.round(lb / 2 / 8))) : 8; }
const OZML = 29.5735, WU = () => { try { return localStorage.getItem("gu_wu") === "ml" ? "ml" : "oz"; } catch (e) { return "oz"; } };
const waterOz = d => { d = d || day(); return d.water_oz != null ? +d.water_oz || 0 : (+d.water || 0) * 8; };
const goalOz = () => { const t = plan().targets || {}; return +t.water_oz ? Math.max(24, Math.min(200, +t.water_oz)) : waterGoal() * 8; };
const wShow = oz => WU() === "ml" ? Math.round(oz * OZML / 5) * 5 : Math.round(oz * 10) / 10;
function wQuick() { try { const q = JSON.parse(localStorage.getItem("gu_wq")); if (Array.isArray(q) && q.length) return q.filter(x => x > 0 && x <= 128).slice(0, 5); } catch (e) {} return [12, 16.9, 24]; }
function setQuick(q) { try { localStorage.setItem("gu_wq", JSON.stringify([...new Set(q)].sort((a, b) => a - b).slice(0, 5))); } catch (e) {} }
function drawWater(splash) { if (!$("waterCard")) return; const oz = waterOz(), G = goalOz(), g = Math.max(1, Math.min(16, Math.round(G / 8))), n = Math.min(g, Math.floor(oz / (G / g) + 0.02)), pct = Math.min(1, oz / G), u = WU();
  $("wFill").style.height = (8 + pct * 88) + "%"; if (Number.isInteger(wShow(oz))) tween($("wCount"), wShow(oz)); else $("wCount").textContent = wShow(oz); $("wGoal").textContent = wShow(G) + " " + u; $("wOz").textContent = oz >= G ? "Goal hit" : wShow(G - oz) + " " + u + " to go";
  $("waterCard").classList.toggle("full", oz >= G); $("wMinus").disabled = !oz;
  $("glasses").innerHTML = Array.from({ length: g }, (_, i) => `<button type="button" class="gl${i < n ? " on" : ""}${splash && i === n - 1 ? " pop" : ""}" data-gl="${i}" aria-label="${wShow((i + 1) * G / g)} ${u}"><svg viewBox="0 0 20 24"><path d="M3 3h14l-2 18H5z"/><path class="w" d="M4.3 10h11.4L14.4 20H5.6z"/></svg></button>`).join("");
  $("wQuick").innerHTML = `<button type="button" class="chip wcus" id="wCustom">Custom</button>` + wQuick().map(q => `<button type="button" class="chip" data-wq="${q}">+${wShow(q)} ${u}</button>`).join("");
  if (splash) { const b = $("wBottle"); b.classList.remove("splash"); void b.offsetWidth; b.classList.add("splash"); } }
/* water is stored in ounces (water_oz) plus whole glasses (water) for circles */
function setWaterOz(oz, log) { const G = goalOz(), d = day(), before = waterOz(d); oz = Math.round(Math.max(0, Math.min(300, oz)) * 10) / 10; d.water_oz = oz; d.water = Math.round(oz / 8); d.water_log = log || []; saveDay(sel); haptic(oz >= G && before < G ? "ok" : undefined); drawWater(oz > before);
  if (oz >= G && before < G) { toast("Water goal hit 💧"); setTimeout(confetti, 200); } }
function addWater(a) { const d = day(); setWaterOz(waterOz(d) + a, [...(d.water_log || []), a].slice(-40)); }
function waterSheet() { const u = WU();
  openSheet(`<h3 style="margin-top:0">Add water</h3><div class="wamt"><input id="wAmt" type="number" inputmode="decimal" min="0" step="any" placeholder="0" aria-label="Amount"><div class="seg sm" id="wUnit" style="--n:2"><i></i><button type="button" data-u="oz">oz</button><button type="button" data-u="ml">ml</button></div></div>
    <button class="btn acc big" type="button" id="wAdd">Add it</button>
    <div class="set-g" style="margin-top:14px"><div class="set-row"><span>Save as a quick button<small>Like your own bottle size</small></span>${tgl("wSave", false)}</div>
    <div class="set-row"><span>Daily goal<small>In <em id="wGu">${u}</em></small></span><input id="wGoalIn" type="number" inputmode="numeric" value="${wShow(goalOz())}" aria-label="Daily goal"></div></div>
    <p class="set-lbl">Your quick buttons</p><div class="chips" id="wQs"></div>`, () => { segTo($("wUnit"), u === "ml" ? 1 : 0); drawQs(); setTimeout(() => $("wAmt") && $("wAmt").focus(), 350); }); }
function drawQs() { const el = $("wQs"); if (el) el.innerHTML = wQuick().map(q => `<button type="button" class="chip" data-wqx="${q}" aria-label="Remove ${wShow(q)} ${WU()}">${wShow(q)} ${WU()} <span class="cx">×</span></button>`).join(""); }
document.addEventListener("click", e => { const T = e.target;
  if (T.closest("#wPlus")) addWater(8);
  if (T.closest("#wMinus")) { const L = (day().water_log || []).slice(), a = L.pop(); setWaterOz(waterOz() - (a || 8), L); }
  const q = T.closest("[data-wq]"); if (q) addWater(+q.dataset.wq);
  const gl = T.closest("[data-gl]"); if (gl) { const i = +gl.dataset.gl, G = goalOz(), g = Math.max(1, Math.min(16, Math.round(G / 8))), one = G / g, n = Math.floor(waterOz() / one + 0.02); setWaterOz((i + 1 === n ? i : i + 1) * one); }
  if (T.closest("#wCustom")) { haptic(); waterSheet(); }
  const un = T.closest("#wUnit button"); if (un) { haptic(); const g = goalOz(); try { localStorage.setItem("gu_wu", un.dataset.u); } catch (er) {} segTo($("wUnit"), un.dataset.u === "ml" ? 1 : 0); $("wGu").textContent = WU(); $("wGoalIn").value = wShow(g); drawQs(); drawWater(); }
  const x = T.closest("[data-wqx]"); if (x) { haptic(); const l = wQuick().filter(v => v !== +x.dataset.wqx); if (!l.length) { toast("Keep at least one.", 1); return; } setQuick(l); drawQs(); drawWater(); }
  if (T.closest("#wAdd")) { const v = parseFloat($("wAmt").value), oz = Math.round((WU() === "ml" ? v / OZML : v) * 10) / 10; if (!(oz > 0)) { toast("Type how much you drank.", 1); return; } if (oz > 128) { toast("That's over a gallon at once. Check the number.", 1); return; }
    if ($("wSave").checked) { const l = wQuick(); if (l.length >= 5 && !l.includes(oz)) { toast("5 quick buttons max. Remove one first.", 1); return; } setQuick([...l, oz]); } addWater(oz); closeSheet(); } });
document.addEventListener("change", e => { if (e.target.id !== "wGoalIn") return; const v = parseFloat(e.target.value), oz = Math.round(WU() === "ml" ? v / OZML : v); if (!(oz >= 24 && oz <= 200)) { toast(`Pick a goal between ${wShow(24)} and ${wShow(200)} ${WU()}.`, 1); e.target.value = wShow(goalOz()); return; }
  P.plan = Object.assign({}, plan(), { targets: Object.assign({}, plan().targets, { water_oz: oz }) }); saveProfile(); haptic("ok"); toast("Goal saved"); drawWater(); });
/* ---------- plan segments: Routine / Food / Products ---------- */
function segTo(el, idx) { const bs = el.querySelectorAll("button"); el.style.setProperty("--n", bs.length); const i = el.querySelector("i"); if (i) i.style.transform = `translateX(${idx * 100}%)`; bs.forEach((b, j) => b.classList.toggle("on", j === idx)); }
const PANES = ["routine", "food", "prodPane", "hustlePane"];

/* meal ideas: tap for recipe + ingredients, log it */
function drawMenu() { drawFoodSet(); const m = plan().meals || {};
  $("menu").innerHTML = Object.entries(m).map(([k, arr]) => `<div class="grp"><span>${esc(k)}</span><span>${(arr || []).length} ideas</span></div><div class="mgrid">` + (arr || []).map((x, i) => { const id = k + "|" + i;
    return `<button type="button" class="meal" data-id="${esc(id)}" style="--d:${i}"><b>${esc(x.name)}</b><span class="m">${esc(x.protein)} g<br>${esc(x.cal)} cal</span>${x.desc ? `<small>${esc(x.desc)}</small>` : ""}<span class="pm">${x.prep_min != null ? "⏱ " + esc(x.prep_min) + " min · " : ""}Recipe + ingredients</span></button>`; }).join("") + `</div><button type="button" class="more-m" data-more="${esc(k)}"><span class="bl">+ More ${esc(k.toLowerCase())} ideas</span><span class="spin"></span></button>`).join("");
  drawMenuOn(); }
function totals() { drawFood(); }
$("menu").addEventListener("click", e => { const b = e.target.closest(".meal"); if (b) openMeal(b.dataset.id); });
function openMeal(id) { const x = mealOf(id); if (!x) return; const how = Array.isArray(x.how) ? x.how : x.how ? [x.how] : [], ing = Array.isArray(x.ingredients) ? x.ingredients : [];
  openSheet(`<div class="rec"><p class="eyebrow">${esc(id.split("|")[0])}</p><h3 style="font-size:24px">${esc(x.name)}</h3>${x.desc ? `<p class="mute">${esc(x.desc)}</p>` : ""}
    <div class="meta"><span class="chip"><b>${esc(x.protein)} g</b> protein</span><span class="chip"><b>${esc(x.cal)}</b> cal</span>${x.prep_min != null ? `<span class="chip">⏱ <b>${esc(x.prep_min)} min</b></span>` : ""}</div>
    ${ing.length ? `<h3>Ingredients</h3><ul class="ing">${ing.map(t => `<li><button type="button" class="ingck" aria-pressed="false"><span class="box">${check}</span>${esc(t)}</button></li>`).join("")}</ul>` : ""}
    ${how.length ? `<h3>How to make it</h3><ol class="steps-n">${how.map(t => `<li>${esc(t)}</li>`).join("")}</ol>` : `<p class="mute small">Ask your coach for steps, or rebuild your plan to get recipes.</p>`}
    ${x.buy ? `<div class="buy"><svg class="ic" viewBox="0 0 24 24"><path d="M5 7h14l-1.5 12h-11z"/><path d="M9 7a3 3 0 0 1 6 0"/></svg><div><b>No time? Grab it</b><div class="mute small">${esc(x.buy)}</div></div></div>` : ""}
    <button class="btn acc big" type="button" id="mealLog" data-id="${esc(id)}">Log it to ${sel === today ? "today" : "this day"}</button></div>`, null, 1); }
document.addEventListener("click", e => { const ck = e.target.closest(".ingck"); if (ck) { const on = ck.getAttribute("aria-pressed") !== "true"; ck.setAttribute("aria-pressed", on); haptic(); }
  const ml = e.target.closest("#mealLog"); if (ml) { const x = mealOf(ml.dataset.id); if (x) { logFood(sel, entryOf(x, "preset", ml.dataset.id)); closeSheet(); toast("Logged " + x.name); } } });

/* ---------- social: profile, feed, leaderboard, friends ---------- */
let SP = null, SPmap = {}, FEED = [], FR2 = [], socTab = "circles", lbScope = "friends", urlCache = {};
const AV = (p, cls) => { const u = p && p.avatar_path && urlCache[p.avatar_path]; const n = ((p && (p.display_name || p.username)) || "?").trim().charAt(0).toUpperCase(); return u ? `<img class="av ${cls || ""}" src="${esc(u)}" alt="">` : `<span class="av ${cls || ""}">${esc(n)}</span>`; };
async function signUrls(paths) { paths = [...new Set(paths.filter(p => p && !urlCache[p]))]; if (!paths.length) return;
  try { const { data } = await sb.storage.from("social").createSignedUrls(paths, 3600 * 6); (data || []).forEach(d => { if (d.signedUrl) urlCache[d.path] = d.signedUrl; }); } catch (e) {} }
const ago = t => { const s = (Date.now() - new Date(t)) / 1000; return s < 60 ? "now" : s < 3600 ? Math.floor(s / 60) + "m" : s < 86400 ? Math.floor(s / 3600) + "h" : s < 604800 ? Math.floor(s / 86400) + "d" : new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" }); };
const liveStreak = p => { if (!p || !p.streak_on) return 0; return p.streak_on >= shift(today, -1) ? +p.streak || 0 : 0; };
async function loadSocial() { if (!U) return;
  const { data } = await sb.from("social_profiles").select("*").eq("id", U.id).maybeSingle(); SP = data || null; if (SP) SPmap[SP.id] = SP;
  const fr = await sb.from("friendships").select("*"); FR2 = (fr && fr.data) || []; }
function friendIds() { return FR2.filter(f => f.status === "accepted").map(f => f.requester === U.id ? f.addressee : f.requester); }
document.addEventListener("click", e => { const T = e.target;
  if (T.closest("[data-story]")) return;
  if (T.closest("#fAdd")) { haptic(); socShow("friends"); setTimeout(() => $("fQ") && $("fQ").focus(), 300); return; }
  const c = T.closest("[data-pcirc]"); if (c) { closeSheet(); openCid = c.dataset.pcirc; expand = {}; socTab = "circles"; go("social"); return; }
  const b = T.closest("[data-prof]"); if (!b) return; const inner = T.closest("button,a,input,label"); if (inner && inner !== b) return; openProfile(b.dataset.prof); });
document.addEventListener("click", e => { const b = e.target.closest("#socSeg button"); if (b) { haptic(); socShow(b.dataset.s); }
  if (e.target.closest("#spMake,#spEdit")) openProfileEdit(); });
function square(file, size) { return new Promise((res, rej) => { const url = URL.createObjectURL(file), im = new Image(); im.onload = () => { const s = Math.min(im.width, im.height), c = document.createElement("canvas"); c.width = c.height = size; c.getContext("2d").drawImage(im, (im.width - s) / 2, (im.height - s) / 2, s, s, 0, 0, size, size); URL.revokeObjectURL(url); const data = c.toDataURL("image/jpeg", 0.85); res({ data, b64: data.split(",")[1] }); }; im.onerror = () => rej(new Error("Couldn't read that photo")); im.src = url; }); }
/* ---------- circles + pacts ---------- */
let CIRCS = null, CIRC = null, openCid = null, expand = {};
const SHARE_KEYS = [["streak", "Streak", "Your day streak"], ["checklist", "Checklist", "Which habits you've done today"], ["journal", "Journal", "Only entries you mark as shared"], ["gym", "Gym", "Whether you trained today"], ["water", "Water", "Glasses of water today"], ["food", "Calories", "Calories you've logged today"], ["week", "Your week", "Your last 7 days as bars"], ["missed", "Tell them when I miss", "They get an alert at 9 AM if you didn't lock in the day before"]];
const pactDay = p => { const s = kd(p.starts), e = kd(p.ends), t = kd(today); const tot = Math.round((e - s) / 864e5) + 1, n = Math.min(tot, Math.max(1, Math.round((t - s) / 864e5) + 1)); return { n, tot }; };
const ringSvg = (pct, sz) => { const r = 15.5, c = 2 * Math.PI * r; return `<svg class="cring" viewBox="0 0 36 36" style="width:${sz || 36}px;height:${sz || 36}px;flex-shrink:0;transform:none" aria-hidden="true"><circle cx="18" cy="18" r="${r}" fill="none" stroke="var(--line)" stroke-width="4"/><circle cx="18" cy="18" r="${r}" fill="none" stroke="var(--acc)" stroke-width="4" stroke-linecap="round" stroke-dasharray="${(c * Math.min(1, pct)).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 18 18)"/></svg>`; };
const lockN = m => Math.max(1, Math.ceil((m.total || 0) * 0.8));
async function loadCircles() { try { const { data, error } = await sb.rpc("my_circles", { d: today }); if (error) throw error; CIRCS = data || []; } catch (e) { CIRCS = CIRCS || []; } drawCircleCard(); return CIRCS; }
function drawCircles() { const p = $("socPane"); if (!p) return;
  if (openCid) { drawCircle(); return; }
  if (CIRCS === null) { p.innerHTML = `<div class="skel"></div><div class="skel"></div>`; loadCircles().then(() => { if (socTab === "circles" && !openCid) drawCircles(); }); return; }
  const actions = `<div class="circ-acts"><button class="btn acc" type="button" id="cNew"><svg class="ic" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>New circle</button><button class="btn" type="button" id="cJoin">Enter code</button></div>`;
  if (!CIRCS.length) { p.innerHTML = `<div class="card circ-hero"><div class="circ-orbit" aria-hidden="true"><i></i><i></i><i></i><b></b></div><h2>Lock in together</h2><p class="mute">Make a circle with the people you're leveling up with. You see each other's progress, make a pact, and nobody gets to fall off quietly. You pick what they can see.</p>${actions}</div>`; return; }
  p.innerHTML = CIRCS.map((c, i) => { const pd = c.pact ? pactDay(c.pact) : null;
    return `<button class="card circ" type="button" data-circ="${esc(c.id)}" style="animation-delay:${i * 0.06}s"><div class="circ-top"><b>${esc(c.name)}</b><span class="faces">${(c.faces || []).map(f => AV({ display_name: f.name, username: f.username, avatar_path: f.avatar }, "sm")).join("")}${c.count > 5 ? `<span class="av sm more">+${c.count - 5}</span>` : ""}</span></div>
      <div class="circ-stat"><span class="locked"><b>${c.locked}</b> of ${c.count} locked in today</span>${pd ? `<span class="mute">${esc(c.pact.title)} · day ${pd.n}/${pd.tot}</span>` : `<span class="mute">No pact yet</span>`}</div>
      <div class="circ-bar"><i style="width:${c.count ? Math.round(c.locked / c.count * 100) : 0}%"></i></div></button>`; }).join("") + actions; }
async function drawCircle(quiet) { const p = $("socPane"); if (!p || !openCid) return;
  if (!quiet) p.innerHTML = `<button class="linkbtn cback" type="button" id="cBack">‹ Circles</button><div class="skel"></div><div class="skel"></div>`;
  let b; try { const { data, error } = await sb.rpc("circle_board", { cid: openCid, d: today }); if (error) throw error; b = data; } catch (e) { p.innerHTML = `<button class="linkbtn cback" type="button" id="cBack">‹ Circles</button><p class="mute">Couldn't load this circle.</p>`; return; }
  if (openCid !== (b && b.circle && b.circle.id)) return; let ex = null; try { const r = await sb.rpc("circle_extra", { cid: openCid }); if (!r.error) ex = r.data; } catch (e) {} if (openCid !== b.circle.id || !$("socPane")) return; b.extra = ex || { signs: [], places: [] }; CIRC = b;
  const ms = b.members || [], me = ms.find(m => m.me) || {}, pact = b.pact, mine = b.circle.mine;
  const pd = pact ? pactDay(pact) : null, signed = pact ? (pact.signed || []).includes(me.id) : false;
  const locked = ms.filter(m => m.total && m.done >= lockN(m)).length;
  const pactHtml = pact ? `<div class="card pact"><div class="pact-k">The pact · day ${pd.n} of ${pd.tot}</div><h3>${esc(pact.title)}</h3>
      ${(pact.rules || []).length ? `<ol class="pact-rules">${pact.rules.map(r => `<li>${esc(r)}</li>`).join("")}</ol>` : ""}
      <div class="pact-bar"><i style="width:${Math.round(pd.n / pd.tot * 100)}%"></i></div>
      <div class="sigs">${ms.map(m => { const on = (pact.signed || []).includes(m.id), g = (b.extra.signs || []).find(x => x.id === m.id); return `<div class="sigl${on ? " on" : ""}"><div class="sigx">${on ? (g && g.sig ? sigSvg(g.sig) : `<i>Signed</i>`) : ""}</div><small>${esc(m.me ? "You" : m.name)}${on && g && g.at ? " · " + new Date(g.at).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : on ? "" : " · not signed"}</small></div>`; }).join("")}</div>
      ${signed && ((b.extra.signs || []).find(x => x.id === me.id) || {}).sig ? "" : `<button class="btn acc big" type="button" id="pSignOpen">${signed ? "Add your signature" : "Read it and sign"}</button>`}
      ${mine ? `<div class="pact-own"><button class="linkbtn" type="button" id="pEdit">Edit pact</button><button class="linkbtn" type="button" id="pNew">Start a new one</button></div>` : ""}</div>`
    : `<div class="card pact empty"><h3>No pact yet</h3><p class="mute small">A pact is a promise with an end date: "30 days locked in, gym 4x a week, no phone in bed". Everyone signs it. Then the app counts who kept it.</p>${mine ? `<button class="btn acc" type="button" id="pNew">Make the pact</button>` : `<p class="mute small">The circle owner starts it.</p>`}</div>`;
  const row = m => { const pct = m.total ? m.done / m.total : 0, open = expand[m.id];
    const tags = [m.streak != null ? `<span class="tg"><i class="flame"></i>${m.streak}</span>` : "", m.gym != null ? `<span class="tg ${m.gym ? "on" : ""}">${m.gym ? "Trained" : "No gym yet"}</span>` : "", m.water != null ? `<span class="tg">${m.water} water</span>` : "", m.cal != null ? `<span class="tg">${m.cal} cal</span>` : "", pact ? `<span class="tg">${m.kept || 0}/${pd.n} pact days</span>` : ""].join("");
    const wk = m.week ? `<div class="wk">${m.week.map((v, i) => `<i style="height:${m.total ? Math.max(6, Math.round(v / m.total * 100)) : 6}%" class="${m.total && v >= lockN(m) ? "on" : ""}"></i>`).join("")}</div>` : "";
    const detail = open ? `<div class="mdet">${m.checklist ? `<div class="mcl">${m.checklist.map(h => `<span class="${h.ok ? "ok" : ""}">${h.ok ? "✓" : "○"} ${esc(h.t)}</span>`).join("")}</div>` : ""}
        ${m.journal ? `<div class="mjr"><small class="mute">Journal</small><p>${esc(m.journal)}</p></div>` : ""}${wk ? `<small class="mute">Last 7 days</small>${wk}` : ""}
        ${!m.checklist && !m.journal && !wk ? `<p class="mute small">${m.me ? "You're not sharing details here. Tap What I share." : "They keep the details private."}</p>` : ""}</div>` : "";
    return `<div class="mrow ${m.me ? "me" : ""} ${open ? "open" : ""}"><button type="button" class="mhead" data-mexp="${esc(m.id)}">${AV({ display_name: m.name, username: m.username, avatar_path: m.avatar }, "")}
      <span class="mnm"><b>${esc(m.me ? "You" : m.name)}${FB(m)}</b><small class="mute">${m.no ? "No. " + pad3(m.no) : ""}${m.role === "owner" ? " · owner" : ""}</small><span class="tags">${tags}</span></span>
      <span class="mpct">${ringSvg(pct, 44)}<b>${m.total ? Math.round(pct * 100) : 0}%</b></span></button>${detail}</div>`; };
  p.innerHTML = `<button class="linkbtn cback" type="button" id="cBack">‹ Circles</button>
    <div class="circ-head"><div><h2>${esc(b.circle.name)}</h2><p class="mute small">${ms.length} ${ms.length === 1 ? "person" : "people"} · ${locked} locked in today</p></div><button type="button" class="soc-inv" id="cInv"><svg class="ic" viewBox="0 0 24 24" style="width:16px;height:16px"><path d="M12 5v14M5 12h14"/></svg>Add</button></div>
    ${pactHtml}
    ${placesCard(b)}
    <div class="set-lbl" style="display:flex;justify-content:space-between;align-items:center"><span>Today</span><button class="linkbtn" type="button" id="cShare">What I share</button></div>
    <div class="mlist">${ms.map(row).join("")}</div>
    ${ms.length < 2 ? `<p class="mute small" style="text-align:center">Just you so far. Tap Add to bring people in.</p>` : ""}
    <button class="linkbtn danger" type="button" id="cLeave" style="margin:22px auto 0;display:block">${mine ? "Delete circle" : "Leave circle"}</button>`; }
function circleInvite() { const c = CIRC && CIRC.circle; if (!c) return; const code = (MEM && MEM.code) || "";
  INVURL = joinUrl(code) + "&circle=" + c.code;
  openSheet(`<h3 style="margin-top:0">Add people to ${esc(c.name)}</h3><p class="mute small" style="margin-top:-6px">New people join Wakora Lab and land straight in this circle. Members already in the app can type the circle code.</p>
    <div class="inv-link"><code>${esc(INVURL.replace(/^https?:\/\//, ""))}</code></div><p class="mute small" style="text-align:center;margin:0">circle code</p><div class="inv-code">${esc(c.code)}</div>
    <div class="inv-btns" style="margin-top:12px"><button class="btn acc" type="button" id="invShare">Share</button><button class="btn" type="button" id="invCopy">Copy link</button><button class="btn" type="button" id="invQr">QR code</button></div><div id="qrSlot"></div>`); }
function shareSheet() { const me = CIRC && (CIRC.members || []).find(m => m.me); if (!me) return; const s = me.share || {};
  openSheet(`<h3 style="margin-top:0">What ${esc(CIRC.circle.name)} sees</h3><p class="mute small" style="margin-top:-6px">Only for this circle. Your % for the day always shows, so the circle knows you showed up.</p>
    <div class="set-g">${SHARE_KEYS.map(([k, t, d]) => `<div class="set-row"><span>${t}<small>${d}</small></span>${tgl("sh_" + k, k === "missed" ? s[k] !== false : !!s[k])}</div>`).join("")}</div>`); }
async function saveShare() { const me = CIRC && (CIRC.members || []).find(m => m.me); if (!me) return; const s = {}; SHARE_KEYS.forEach(([k]) => { const el = $("sh_" + k); s[k] = el ? el.checked : !!(me.share || {})[k]; }); me.share = s;
  const { error } = await sb.from("circle_members").update({ share: s }).eq("circle_id", openCid).eq("user_id", U.id); if (error) toast("Couldn't save. Try again.", 1); else { haptic("ok"); drawCircle(true); } }
const RULE_IDEAS = ["Hit 80% of my checklist every day", "Gym at least 4 times a week", "No phone in bed", "Journal every night", "Sleep by 11 PM", "No junk food on weekdays"];
const sigSvg = d => /^[ML0-9 ]+$/.test(d || "") ? `<svg viewBox="0 0 300 110" aria-hidden="true"><path d="${d}"/></svg>` : "";
const MAXR = 10; let PEDIT = null;
const ruleRow = v => `<div class="rrow"><input class="rule-in" maxlength="120" placeholder="Type a rule" value="${esc(v || "")}"><button type="button" class="rx" aria-label="Remove rule">×</button></div>`;
function pactSheet(ed) { PEDIT = ed || null; const len = [7, 14, 30, 60, 90], tot = ed ? pactDay(ed).tot : 30, cus = !len.includes(tot), rules = ed ? (ed.rules || []) : [RULE_IDEAS[0]];
  openSheet(`<h3 style="margin-top:0">${ed ? "Edit the pact" : "Make the pact"}</h3><p class="mute small" style="margin-top:-6px">${ed ? "Saving changes clears the signatures, so everyone signs the new version. Your days so far still count." : "Short and clear. Everyone signs it, and the app counts the days each person keeps it (80% of their checklist)."}</p>
    <label class="field"><span>Name it</span><input id="pT" maxlength="60" value="${esc(ed ? ed.title : "30-day lock in")}"></label>
    <p class="set-lbl">How long</p><div class="chips" id="pLen">${len.map(n => `<button type="button" class="chip ${n === tot ? "on" : ""}" data-len="${n}">${n} days</button>`).join("")}<button type="button" class="chip ${cus ? "on" : ""}" data-len="c">Custom</button></div>
    <div class="pdays" id="pDaysW"${cus ? "" : " hidden"}><input id="pDays" type="number" inputmode="numeric" min="1" max="365" value="${tot}" aria-label="Days"><span>days</span></div><p class="mute small" id="pEnd"></p>
    <p class="set-lbl">The rules</p><div id="pRules">${rules.map(ruleRow).join("")}</div>
    <button type="button" class="linkbtn" id="pAddR">+ Add a rule</button>
    <div class="chips" style="margin-top:8px">${RULE_IDEAS.filter(r => !rules.includes(r)).map(r => `<button type="button" class="chip" data-rule="${esc(r)}">+ ${esc(r)}</button>`).join("")}</div>
    <button class="btn acc big" type="button" id="pactGo" style="margin-top:16px"><span class="bl">${ed ? "Save and re-sign" : "Start the pact"}</span><span class="spin"></span></button>`, pEnd, 1); }
const pLenVal = () => { const v = (($("pLen").querySelector(".on") || {}).dataset || {}).len; return v === "c" ? Math.round(+$("pDays").value) || 0 : +v || 30; };
function pEnd() { const n = pLenVal(), el = $("pEnd"); if (!el) return; if (n < 1 || n > 365) { el.textContent = "Pick 1 to 365 days."; return; } const nm = $("pT"); if (!PEDIT && /^\d+-day lock in$/.test(nm.value)) nm.value = n + "-day lock in"; const d = kd(PEDIT ? PEDIT.starts : today); d.setDate(d.getDate() + n - 1); el.textContent = (PEDIT ? "Counted from day 1. " : "") + "Ends " + d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: d.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined }); }
document.addEventListener("input", e => { if (e.target.id === "pDays") pEnd(); });
/* sign with your finger */
let SIG = [];
function signSheet() { const p = CIRC && CIRC.pact; if (!p) return; const me = (CIRC.members || []).find(m => m.me) || {}, pd = pactDay(p); SIG = [];
  openSheet(`<div class="contract"><p class="pact-k">The pact</p><h3>${esc(p.title)}</h3><p>I, <b>${esc((SP && SP.display_name) || (P && P.name) || me.name || "me")}</b>, am in for ${pd.tot} days, until ${kd(p.ends).toLocaleDateString(undefined, { month: "long", day: "numeric" })}. I will:</p>
    <ol>${(p.rules || []).map(r => `<li>${esc(r)}</li>`).join("") || "<li>Hit 80% of my checklist every day</li>"}</ol><p class="mute small">${esc(CIRC.circle.name)} will see if I don't.</p></div>
    <div class="sigpad" id="sigPad"><canvas id="sigC"></canvas><span class="sigh" id="sigH">Sign here with your finger</span><i></i></div>
    <div class="sigb"><button class="btn ghost" type="button" id="sigClr">Clear</button><button class="btn acc" type="button" id="sigGo" disabled><span class="bl">Sign it</span><span class="spin"></span></button></div>`, () => setTimeout(sigInit, 60), 1); }
function sigInit() { const c = $("sigC"); if (!c) return; const w = c.clientWidth, h = c.clientHeight, r = Math.min(3, devicePixelRatio || 1), x = c.getContext("2d"); c.width = w * r; c.height = h * r; x.scale(r, r); x.lineWidth = 3; x.lineCap = x.lineJoin = "round"; x.strokeStyle = "#ddff7a"; let cur = null;
  const at = e => { const b = c.getBoundingClientRect(); return [Math.max(0, Math.min(300, Math.round((e.clientX - b.left) / b.width * 300))), Math.max(0, Math.min(110, Math.round((e.clientY - b.top) / b.height * 110)))]; };
  const px = p => [p[0] / 300 * w, p[1] / 110 * h];
  c.addEventListener("pointerdown", e => { e.preventDefault(); try { c.setPointerCapture(e.pointerId); } catch (er) {} cur = [at(e)]; SIG.push(cur); $("sigH").hidden = true; });
  c.addEventListener("pointermove", e => { if (!cur) return; const p = at(e), l = cur[cur.length - 1]; if (Math.hypot(p[0] - l[0], p[1] - l[1]) < 2) return; cur.push(p); x.beginPath(); x.moveTo(...px(l)); x.lineTo(...px(p)); x.stroke(); $("sigGo").disabled = sigLen() < 40; });
  ["pointerup", "pointercancel"].forEach(v => c.addEventListener(v, () => { cur = null; })); }
const sigLen = () => SIG.reduce((n, a) => n + a.slice(1).reduce((m, p, i) => m + Math.hypot(p[0] - a[i][0], p[1] - a[i][1]), 0), 0);
const sigPath = () => { let st = 1, d = ""; do { d = SIG.filter(a => a.length > 1).map(a => a.filter((_, i) => i % st === 0 || i === a.length - 1).map((p, i) => (i ? "L" : "M") + p[0] + " " + p[1]).join("")).join(""); st++; } while (d.length > 8800 && st < 12); return d; };
document.addEventListener("click", async e => { const T = e.target;
  if (T.closest("#pSignOpen")) { haptic(); signSheet(); }
  if (T.closest("#pEdit")) { haptic(); if (CIRC && CIRC.pact) pactSheet(CIRC.pact); }
  if (T.closest("#pAddR")) { haptic(); const w = $("pRules"); if (w.children.length >= MAXR) { toast(`${MAXR} rules max. Fewer rules get kept.`, 1); return; } w.insertAdjacentHTML("beforeend", ruleRow("")); w.lastElementChild.querySelector("input").focus(); }
  const rx = T.closest(".rx"); if (rx) { haptic(); rx.parentElement.remove(); }
  if (T.closest("#sigClr")) { haptic(); SIG = []; const c = $("sigC"); c.getContext("2d").clearRect(0, 0, c.width, c.height); $("sigH").hidden = false; $("sigGo").disabled = true; }
  const go = T.closest("#sigGo"); if (go && CIRC && CIRC.pact) { const pid = CIRC.pact.id; busy(go, true); const { error } = await sb.rpc("sign_pact", { pid, s: sigPath() }); busy(go, false); if (error) { haptic("err"); toast("Couldn't sign. Try again.", 1); return; }
    pushNote({ type: "pact_sign", pact: pid }); closeSheet(); haptic("ok"); if (typeof confetti === "function") confetti(); toast("Signed. Now keep it."); drawCircle(true); } });
function circleNewSheet(join) { openSheet(join ? `<h3 style="margin-top:0">Join a circle</h3><label class="field"><span>Circle code</span><input id="cCode" maxlength="12" autocapitalize="characters" style="text-transform:uppercase;letter-spacing:.18em" placeholder="ABC123"></label><button class="btn acc big" type="button" id="cJoinGo"><span class="bl">Join</span><span class="spin"></span></button>`
  : `<h3 style="margin-top:0">New circle</h3><p class="mute small" style="margin-top:-6px">Name it after what you're locking in on, or just your crew.</p><label class="field"><span>Circle name</span><input id="cName" maxlength="30" placeholder="e.g. 5AM Club"></label><button class="btn acc big" type="button" id="cNewGo"><span class="bl">Create circle</span><span class="spin"></span></button>`);
  setTimeout(() => { const i = $(join ? "cCode" : "cName"); if (i) i.focus(); }, 350); }
function openCircleView(id) { openCid = id; expand = {}; socTab = "circles"; if (VIEWS[cur] === "today") socShow("circles"); }
async function joinByCode(code) { const { data, error } = await sb.rpc("join_circle", { c: code }); if (error || !data || !data.ok) { toast((data && data.error) || "Couldn't join that circle.", 1); return false; }
  if (!data.already) pushNote({ type: "circle_join", cid: data.id }); haptic("ok"); toast(data.already ? "You're already in " + data.name : "You're in " + data.name + ". They get told if you miss a day. Change it in What I share."); CIRCS = null; await loadCircles(); go("social"); openCircleView(data.id); return true; }
async function pendingCircle() { let c = ""; try { c = localStorage.getItem("gu_circle") || ""; } catch (e) {} if (!c || !U) return; try { localStorage.removeItem("gu_circle"); } catch (e) {} await joinByCode(c); }
document.addEventListener("change", e => { if (e.target.id && e.target.id.startsWith("sh_")) saveShare(); });
document.addEventListener("click", async e => { const t = e.target;
  const cc = t.closest("[data-circ]"); if (cc) { haptic(); openCircleView(cc.dataset.circ); return; }
  if (t.closest("#cBack")) { haptic(); openCid = null; CIRC = null; drawCircles(); loadCircles().then(() => { if (!openCid && socTab === "circles") drawCircles(); }); return; }
  if (t.closest("#cNew")) { haptic(); circleNewSheet(false); } if (t.closest("#cJoin")) { haptic(); circleNewSheet(true); }
  if (t.closest("#cNewGo")) { const n = $("cName").value.trim(); if (n.length < 2) { toast("Give it a name (2+ letters).", 1); return; } const b = $("cNewGo"); busy(b, true);
    const { data, error } = await sb.rpc("create_circle", { n }); busy(b, false); if (error) { toast(error.message || "Couldn't create it.", 1); return; }
    closeSheet(); haptic("ok"); if (typeof confetti === "function") confetti(); CIRCS = null; await loadCircles(); openCircleView(data.id); if (!MEM) loadMembership(); }
  if (t.closest("#cJoinGo")) { const c = $("cCode").value.trim().toUpperCase(); if (c.length < 4) return; const b = $("cJoinGo"); busy(b, true); const ok = await joinByCode(c); busy(b, false); if (ok) closeSheet(); }
  const mx = t.closest("[data-mexp]"); if (mx) { haptic(); expand[mx.dataset.mexp] = !expand[mx.dataset.mexp]; drawCircle(true); }
  if (t.closest("#cInv")) { haptic(); if (!MEM) await loadMembership(); circleInvite(); }
  if (t.closest("#cShare")) { haptic(); shareSheet(); }
  if (t.closest("#pNew")) { haptic(); pactSheet(); }
  const lc = t.closest("#pLen .chip"); if (lc) { $("pLen").querySelectorAll(".chip").forEach(x => x.classList.toggle("on", x === lc)); haptic(); const c = lc.dataset.len === "c"; $("pDaysW").hidden = !c; if (c) $("pDays").focus(); else $("pDays").value = lc.dataset.len; pEnd(); }
  const rc = t.closest("[data-rule]"); if (rc) { const ins = [...document.querySelectorAll(".rule-in")]; let empty = ins.find(i => !i.value.trim());
    if (!empty && ins.length < MAXR) { $("pRules").insertAdjacentHTML("beforeend", ruleRow("")); empty = $("pRules").lastElementChild.querySelector("input"); }
    if (!empty) toast(`${MAXR} rules max. Fewer rules get kept.`, 1);
    if (empty) { empty.value = rc.dataset.rule; rc.remove(); haptic(); } }
  if (t.closest("#pactGo")) { const title = $("pT").value.trim(); if (title.length < 2) { toast("Name the pact.", 1); return; }
    const days = pLenVal(), rules = [...document.querySelectorAll(".rule-in")].map(i => i.value.trim()).filter(Boolean).slice(0, MAXR), ed = PEDIT;
    if (days < 1 || days > 365) { toast("Pick 1 to 365 days.", 1); return; } if (!rules.length) { toast("Add at least one rule.", 1); return; }
    const b = $("pactGo"); busy(b, true); const { error } = await (ed ? sb.rpc("edit_pact", { pid: ed.id, t: title, r: rules, days }) : sb.rpc("start_pact", { cid: openCid, t: title, r: rules, days })); busy(b, false);
    if (error) { toast(error.message || "Couldn't save it.", 1); return; } pushNote(ed ? { type: "pact_edit", pact: ed.id } : { type: "pact_start", cid: openCid });
    haptic("ok"); await drawCircle(true); signSheet(); }
  if (t.closest("#cLeave")) { const b = t.closest("#cLeave"); const mine = CIRC && CIRC.circle.mine;
    if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = mine ? "Tap again to delete it for everyone" : "Tap again to leave"; haptic("err"); return; }
    const r = mine ? await sb.from("circles").delete().eq("id", openCid) : await sb.from("circle_members").delete().eq("circle_id", openCid).eq("user_id", U.id);
    if (r.error) { toast("Couldn't do that. Try again.", 1); return; } toast(mine ? "Circle deleted" : "You left the circle"); openCid = null; CIRC = null; CIRCS = null; drawCircles(); }
  if (t.closest("#circleCard")) { haptic(); const c = (CIRCS || [])[0]; go("social"); if (c) openCircleView(c.id); else socShow("circles"); } });
/* ---------- places + map ----------
   Live location never leaves the phone. The server only hears "got to X" / "left X" for places the person added. */
const isKid = () => { const g = +(((P && P.answers) || {}).age); return g > 0 && g < 16; };
let MYPL = null, LPAUSE = false, geoId = null, MAP = null, MLAY = null, MEDIT = null, MEPOS = null, MCENT = null;
const FT = m => { const f = m * 3.28084; return f < 1000 ? Math.round(f / 10) * 10 + " ft" : (m / 1609.34).toFixed(2).replace(/0$/, "") + " mi"; };
const hav = (a, b, c, d) => { const r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2; return 12742000 * Math.asin(Math.sqrt(x)); };
const PIN = `<svg class="ic" viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>`;
async function loadPlaces() { if (!U) return; try { const [a, b, c] = await Promise.all([sb.from("places").select("*").eq("user_id", U.id).order("created_at"), sb.from("place_events").select("place_id,kind,at").eq("user_id", U.id).order("at", { ascending: false }).limit(60), sb.from("loc_prefs").select("paused").eq("user_id", U.id).maybeSingle()]);
    if (a.error) throw a.error; MYPL = (a.data || []).map(p => Object.assign({}, p, (e => ({ last: e.kind || null, at: e.at || null }))((b.data || []).find(e => e.place_id === p.id) || {}))); LPAUSE = !!(c.data && c.data.paused); } catch (e) { MYPL = MYPL || []; } drawCheckin(); }
/* one-tap check in: no setup, works on any phone */
const hereAt = p => p.last === "arrive" && p.at && Date.now() - new Date(p.at) < 18 * 36e5;
const ckChips = L => L.map(p => `<button type="button" class="chip ck${hereAt(p) ? " on" : ""}" data-ck="${esc(p.id)}">${hereAt(p) ? "At " + esc(p.name) + " · leave" : "I'm at " + esc(p.name)}</button>`).join("");
function drawCheckin() { const el = $("ckCard"); if (!el) return; const L = (MYPL || []).filter(p => p.circles.length); el.hidden = !L.length || LPAUSE; if (!el.hidden) el.innerHTML = `<div class="kicker">Check in</div><div class="ckrow hscroll">${ckChips(L)}</div>`; }
async function ping(p, ev, late) { p.last = ev; p.at = new Date().toISOString(); drawCheckin(); if (DEMO) return { sent: 2 }; try { const { data, error } = await sb.functions.invoke("push", { body: { action: "place", token: p.token, ev, late: !!late } }); setTimeout(loadSpots, 400); return error ? null : data; } catch (e) { return null; } }
async function checkIn(p) { const old = [p.last, p.at], ev = hereAt(p) ? "leave" : "arrive"; haptic("ok"); if (ev === "arrive") (MYPL || []).filter(x => x !== p && hereAt(x)).forEach(x => ping(x, "leave", true));
  const r = await ping(p, ev); if (!r) { [p.last, p.at] = old; drawCheckin(); toast("Couldn't check in. Try again.", 1); }
  else toast((ev === "arrive" ? "Checked in at " : "You left ") + p.name + (r.sent ? ". They got a ping." : "")); if (openCid && socTab === "circles") drawCircle(true); }
document.addEventListener("click", e => { const b = e.target.closest("[data-ck]"); if (b) { const p = (MYPL || []).find(x => x.id === b.dataset.ck); if (p) checkIn(p); } });
/* while the app is open: notice arriving and leaving without a shortcut */
async function geoWatch(force) { if (geoId !== null || !navigator.geolocation || !(MYPL || []).some(p => p.circles.length || p.friends)) return;
  if (!force) { let ok = false; try { ok = localStorage.getItem("gu_geo") === "1"; } catch (e) {} if (!ok) return; }
  geoId = navigator.geolocation.watchPosition(p => { MEPOS = p.coords; try { localStorage.setItem("gu_geo", "1"); } catch (e) {} drawMe(); geoCheck(p.coords); }, er => { if (er.code === 1) { try { localStorage.removeItem("gu_geo"); } catch (e) {} geoStop(); } }, { enableHighAccuracy: true, maximumAge: 30000, timeout: 30000 }); }
function geoStop() { if (geoId !== null) navigator.geolocation.clearWatch(geoId); geoId = null; }
function geoCheck(c) { if (c.accuracy > 200 || LPAUSE) return; let seen = 0; try { seen = +localStorage.getItem("gu_geo_t") || 0; localStorage.setItem("gu_geo_t", Date.now()); } catch (e) {} const late = Date.now() - seen > 15 * 60000;
  (MYPL || []).forEach(p => { if (!p.circles.length && !p.friends) return; const d = hav(c.latitude, c.longitude, p.lat, p.lng), inn = hereAt(p);
    const ev = !inn && d <= p.radius ? "arrive" : inn && Date.now() - new Date(p.at) > 6e5 && d > p.radius + Math.max(50, c.accuracy) ? "leave" : null; if (!ev) return;
    ping(p, ev, late && ev === "leave").then(() => { if (openCid && socTab === "circles") drawCircle(true); }); }); }
/* circle page: who's where */
function placeRows(b) { const L = (b.extra && b.extra.places) || [], ms = b.members || [], seen = {}; return L.filter(p => p.kind && !seen[p.uid] && (seen[p.uid] = 1)).map(p => ({ p, m: ms.find(m => m.id === p.uid) })).filter(x => x.m); }
function placesCard(b) { const rows = placeRows(b), L = (MYPL || []).filter(p => p.circles.includes(b.circle.id)), mineHere = L.length;
  return `<div class="card plc"><div class="plc-h"><b>Places</b><button type="button" class="btn sm" id="mapOpen">${PIN}Open map</button></div>${rows.length ? rows.map(({ p, m }) => `<div class="plc-r">${AV({ display_name: m.name, username: m.username, avatar_path: m.avatar }, "sm")}<span><b>${esc(m.me ? "You" : m.name)}</b> ${p.kind === "arrive" ? `${m.me ? "are" : "is"} at ${esc(p.name)}` : `left ${esc(p.name)}`}</span><small class="mute">${ago(p.at)}</small></div>`).join("") : `<p class="mute small">${mineHere ? "Nobody's checked in anywhere today." : "Add the gym, work or school. Your circle gets a ping when you get there or leave."}</p>`}${L.length && !LPAUSE ? `<div class="ckrow hscroll">${ckChips(L)}</div>` : ""}</div>`; }
/* full screen map */
function loadLeaflet() { if (window.L) return Promise.resolve(); return new Promise((ok, no) => { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = "vendor/leaflet.css"; document.head.appendChild(l); const s = document.createElement("script"); s.src = "vendor/leaflet.js"; s.onload = ok; s.onerror = no; document.head.appendChild(s); }); }
function closeMap() { document.body.classList.remove("map-on"); MEDIT = null; if (openCid && socTab === "circles") drawCircle(true); }
function drawMe() { if (!MAP || !MLAY || !MEPOS) return; if (MAP._me) MAP._me.remove(); MAP._me = window.L.marker([MEPOS.latitude, MEPOS.longitude], { icon: window.L.divIcon({ className: "", html: `<i class="medot"></i>`, iconSize: [18, 18] }), interactive: false }).addTo(MAP); }
/* alerts with the app closed: an iPhone automation opens the place's private link */
const plUrl = (p, e) => (window.GU_CONFIG || {}).url + "/functions/v1/push?place=" + p.token + "&e=" + e;
function autoSheet(p) { const step = (n, t) => `<li>${t}</li>`;
  openSheet(IOS || DEMO ? `<h3 style="margin-top:0">Make it automatic</h3><p class="mute small" style="margin-top:-6px">iPhone won't let web apps check your location in the background, but its own Shortcuts app can. Set it up once for ${esc(p.name)} and it runs by itself.</p>
    <div class="set-g"><button type="button" class="set-row" data-plcopy="arrive" data-id="${esc(p.id)}"><span>1. Copy the arrive link<small>For when you get there</small></span><em class="cpy">Copy</em></button></div>
    <ol class="steps-n">${["Open <b>Shortcuts</b>, tap <b>Automation</b>, then <b>+</b>", "Pick <b>Arrive</b>. Choose the location and drag the circle to size it", "Pick <b>Run Immediately</b>, then <b>Next</b>", "Tap <b>New Blank Automation</b>, search <b>Get Contents of URL</b> and add it", "Paste the link where it says URL, then <b>Done</b>"].map((t, i) => step(i, t)).join("")}</ol>
    <a class="btn" href="shortcuts://" style="text-decoration:none">Open Shortcuts</a>
    <div class="set-g" style="margin-top:14px"><button type="button" class="set-row" data-plcopy="leave" data-id="${esc(p.id)}"><span>2. Copy the leave link<small>Same steps, but pick Leave instead of Arrive</small></span><em class="cpy">Copy</em></button></div>
    <p class="mute small">Keep these links to yourself. Anyone who has one can send your arrive or leave ping.</p>`
    : `<h3 style="margin-top:0">Make it automatic</h3><p class="mute">On this phone, arrive and leave pings go out while Wakora Lab is open. Browsers can't check location in the background.</p>`, null, 1); }
document.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.id === "plQ") { e.preventDefault(); clearTimeout(plDeb); plSearch(1); e.target.blur(); } });
document.addEventListener("input", e => { if (e.target.id === "plR" && MEDIT) { MEDIT.radius = +e.target.value; $("plRv").textContent = FT(MEDIT.radius); fitR(); } });
function fitR() { if (!MCENT || !MEDIT) return; MCENT.setLatLng(MAP.getCenter()); MCENT.setRadius(MEDIT.radius); const z = MAP.getBoundsZoom(MCENT.getBounds().pad(0.15)); MAP.setZoom(Math.min(17, z), { animate: false }); }
document.addEventListener("change", async e => { if (e.target.id !== "locPause") return; LPAUSE = e.target.checked; haptic(); const { error } = await sb.from("loc_prefs").upsert({ user_id: U.id, paused: LPAUSE }); if (error) { toast("Couldn't save that.", 1); LPAUSE = !LPAUSE; e.target.checked = LPAUSE; } drawCheckin(); if (!error) toast(LPAUSE ? "Paused. Nobody sees your places." : "Places are back on"); });
document.addEventListener("click", async e => { const T = e.target;
  if (T.closest("#mapOpen")) openMap(); if (T.closest("#mapX")) { haptic(); if (MEDIT) { MEDIT = null; drawMap(true); } else closeMap(); }
  if (T.closest("#mapMe")) { haptic(); locate(); } if (T.closest("#plBack")) { haptic(); MEDIT = null; drawMap(true); }
  if (T.closest("#plAdd")) { if ((MYPL || []).length >= 10) { toast("10 places max.", 1); return; } editPlace(null); }
  const r = T.closest("[data-pl]"); if (r) editPlace((MYPL || []).find(p => p.id === r.dataset.pl));
  const n = T.closest("[data-pln]"); if (n) { haptic(); $("plN").value = n.dataset.pln; }
  const l = T.closest("[data-ll]"); if (l) { haptic(); const [a, b] = l.dataset.ll.split(",").map(Number); MAP.setView([a, b], 16, { animate: false }); fitR(); if (!$("plN").value) $("plN").value = l.querySelector("b").textContent.slice(0, 30); $("plRes").innerHTML = ""; }
  const sv = T.closest("#plSave"); if (sv && MEDIT) { const name = $("plN").value.trim(); if (!name) { toast("Name the place.", 1); return; } const c = MAP.getCenter().wrap(), isNew = !MEDIT.id, row = { name, lat: +c.lat.toFixed(6), lng: +c.lng.toFixed(6), radius: Math.round(MEDIT.radius), circles: (CIRCS || []).filter(x => { const t = $("plc_" + x.id); return t && t.checked; }).map(x => x.id), show_pin: !!($("plPin") && $("plPin").checked), friends: !!($("plFr") && $("plFr").checked) };
    busy(sv, true); const { error } = isNew ? await sb.from("places").insert(Object.assign({ user_id: U.id }, row)) : await sb.from("places").update(row).eq("id", MEDIT.id); busy(sv, false); if (error) { haptic("err"); toast(/16 and up|10 places/.test(error.message) ? error.message : "Couldn't save it. Try again.", 1); return; }
    haptic("ok"); toast(isNew ? "Saved. It checks you in when you get there with the app open." : "Place saved"); MEDIT = null; await loadPlaces(); drawMap(true); geoWatch(true); }
  if (T.closest("#plAuto") && MEDIT) { haptic(); autoSheet((MYPL || []).find(p => p.id === MEDIT.id)); }
  const d = T.closest("#plDel"); if (d && MEDIT) { if (!d.dataset.sure) { d.dataset.sure = 1; d.textContent = "Tap again to delete"; haptic("err"); return; } await sb.from("places").delete().eq("id", MEDIT.id); MEDIT = null; toast("Place deleted"); await loadPlaces(); drawMap(true); }
  const cp = T.closest("[data-plcopy]"); if (cp) { const p = (MYPL || []).find(x => x.id === cp.dataset.id); if (!p) return; try { await navigator.clipboard.writeText(plUrl(p, cp.dataset.plcopy)); haptic("ok"); cp.querySelector(".cpy").textContent = "Copied"; } catch (er) { toast("Couldn't copy. Try again.", 1); } } });

/* Today: circle card */
function drawCircleCard() { const el = $("circleCard"); if (!el) return; const c = (CIRCS || [])[0];
  if (!c) { el.innerHTML = `<div class="cc-row"><div><div class="kicker">Circle</div><b>Lock in with your people</b><div class="mute small">Make a circle, make a pact, keep each other honest.</div></div><span class="cc-go">Start</span></div>`; return; }
  const pd = c.pact ? pactDay(c.pact) : null;
  el.innerHTML = `<div class="cc-row"><div><div class="kicker">${esc(c.name)}${pd ? " · day " + pd.n + "/" + pd.tot : ""}</div><b>${c.locked} of ${c.count} locked in today</b><div class="faces">${(c.faces || []).map(f => AV({ display_name: f.name, username: f.username, avatar_path: f.avatar }, "sm")).join("")}</div></div>${ringSvg(c.count ? c.locked / c.count : 0, 56)}</div>`; }
/* streak sync to the leaderboard */
let spT = null;
function syncStreak() { if (!SP || !U) return; const s = streak(), best = Math.max(s, +SP.best_streak || 0), xp = xpAll(); if (+SP.xp === xp && SP.streak === s && SP.streak_on === today && SP.best_streak === best) return;
  SP.streak = s; SP.xp = xp; SP.best_streak = best; SP.streak_on = today; clearTimeout(spT); spT = setTimeout(() => sb.from("social_profiles").update({ streak: s, xp, best_streak: best, streak_on: today, updated_at: new Date().toISOString() }).eq("id", U.id).then(() => {}), 800); }
/* feed */
async function drawFeed() { const p = $("socPane"); if (!p) return;
  p.innerHTML = `<button class="btn acc big newpost" type="button" id="newPost"><svg class="ic" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>New post</button><div id="feed"><div class="skel"></div><div class="skel"></div></div>`;
  const { data, error } = await sb.from("posts").select("*").order("created_at", { ascending: false }).limit(40); if (error) { $("feed").innerHTML = `<p class="ferr">${esc(error.message)}</p>`; return; }
  FEED = data || []; const ids = FEED.map(x => x.id), uids = [...new Set(FEED.map(x => x.user_id))].filter(id => !SPmap[id]);
  const [, lk, cm] = await Promise.all([getPeople(uids), ids.length ? sb.from("post_likes").select("post_id,user_id").in("post_id", ids) : { data: [] }, ids.length ? sb.from("post_comments").select("post_id").in("post_id", ids) : { data: [] }]);
  FEED.forEach(x => { const L = (lk.data || []).filter(l => l.post_id === x.id); x._likes = L.length; x._mine = L.some(l => l.user_id === U.id); x._cm = (cm.data || []).filter(c => c.post_id === x.id).length; });
  await signUrls([...FEED.map(x => x.media_path), ...Object.values(SPmap).map(x => x.avatar_path)]);
  renderFeed(); }
function renderFeed() { const f = $("feed"); if (!f) return;
  if (!FEED.length) { f.innerHTML = `<div class="card fe-empty big"><span>📸</span><b>No posts yet</b><small>Share your first progress pic, a meal or a gym clip. Add friends to see theirs.</small></div>`; return; }
  f.innerHTML = FEED.map((x, i) => { const u = SPmap[x.user_id] || {}, url = x.media_path && urlCache[x.media_path], mine = x.user_id === U.id;
    return `<article class="post" style="--d:${Math.min(i, 6)}" data-post="${esc(x.id)}"><header data-prof="${esc(x.user_id)}">${AV(u)}<div><b>${esc(u.display_name || u.username || "Someone")}${FB(u)}</b><small>@${esc(u.username || "")} · ${ago(x.created_at)}${x.visibility === "public" ? " · 🌎" : ""}</small></div>${liveStreak(u) ? `<span class="pstreak"><i class="flame"></i>${liveStreak(u)}</span>` : ""}</header>
      ${url ? (x.media_type === "video" ? `<div class="pm-wrap"><video src="${esc(url)}" playsinline muted loop preload="metadata" controls></video></div>` : `<div class="pm-wrap" data-dbl="${esc(x.id)}"><img src="${esc(url)}" alt="" loading="lazy"><i class="bigheart"></i></div>`) : ""}
      ${x.caption ? `<p class="cap2">${tagHtml(x.caption)}</p>` : ""}
      <footer><button type="button" class="lk${x._mine ? " on" : ""}" data-like="${esc(x.id)}" aria-label="Like"><svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg><span>${x._likes || ""}</span></button>
      <button type="button" class="cmb" data-cm="${esc(x.id)}" aria-label="Comments"><svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg><span>${x._cm || ""}</span></button>
      <button type="button" class="pmore" data-pmore="${esc(x.id)}" aria-label="More">${mine ? "Delete" : "Report"}</button></footer></article>`; }).join(""); }
document.addEventListener("click", async e => {
  if (e.target.closest("#newPost")) openComposer();
  const lb = e.target.closest("[data-like]"); if (lb) toggleLike(lb.dataset.like, lb);
  const cm = e.target.closest("[data-cm]"); if (cm) openComments(cm.dataset.cm);
  const pm = e.target.closest("[data-pmore]"); if (pm) { const x = FEED.find(y => y.id === pm.dataset.pmore); if (!x) return;
    if (!pm.dataset.sure) { pm.dataset.sure = 1; pm.textContent = x.user_id === U.id ? "Tap again to delete" : "Tap again to report"; haptic("err"); setTimeout(() => { if (pm.isConnected) { delete pm.dataset.sure; pm.textContent = x.user_id === U.id ? "Delete" : "Report"; } }, 3500); return; }
    if (x.user_id === U.id) { FEED = FEED.filter(y => y.id !== x.id); renderFeed(); await sb.from("posts").delete().eq("id", x.id); if (x.media_path) sb.storage.from("social").remove([x.media_path]).catch(() => {}); toast("Post deleted"); }
    else { await sb.from("reports").insert({ post_id: x.id, reason: "reported from feed" }); FEED = FEED.filter(y => y.id !== x.id); renderFeed(); toast("Reported. Thanks, we'll take a look."); } }
});
let lastTap = 0;
document.addEventListener("click", e => { const d = e.target.closest("[data-dbl]"); if (!d) return; const now = Date.now(); if (now - lastTap < 320) { const x = FEED.find(y => y.id === d.dataset.dbl); const h = d.querySelector(".bigheart"); h.classList.remove("go"); void h.offsetWidth; h.classList.add("go"); if (x && !x._mine) toggleLike(x.id, document.querySelector(`[data-like="${x.id}"]`)); } lastTap = now; });
async function toggleLike(id, btn) { const x = FEED.find(y => y.id === id); if (!x) return; x._mine = !x._mine; x._likes = (x._likes || 0) + (x._mine ? 1 : -1); haptic(x._mine ? "ok" : undefined);
  if (btn) { btn.classList.toggle("on", x._mine); btn.querySelector("span").textContent = x._likes || ""; btn.classList.remove("burst"); void btn.offsetWidth; if (x._mine) btn.classList.add("burst"); }
  const r = x._mine ? await sb.from("post_likes").insert({ post_id: id, user_id: U.id }) : await sb.from("post_likes").delete().eq("post_id", id).eq("user_id", U.id); if (r && r.error) toast("Couldn't save that like.", 1); else if (x._mine) { pushNote({ type: "like", post: id }); if (x.user_id !== U.id) didThing("hy", 1); } }
/* leaderboard: friends, or everyone with a public profile */
async function drawBoard() { const p = $("socPane"); if (!p) return; const minor = isMinor(P && P.answers) || (SP && SP.minor), glob = !minor && lbScope === "all";
  p.innerHTML = `${minor ? "" : `<div class="lbs" id="lbSeg"><button type="button" data-l="friends" class="${glob ? "" : "on"}">${IC.share}<b>Friends</b><small>People you added</small></button><button type="button" data-l="all" class="${glob ? "on" : ""}"><svg class="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/></svg><b>Global</b><small>Everyone</small></button></div>`}<div id="lbMe"></div><div id="podium" class="podium"></div><div id="board"><div class="skel sm"></div><div class="skel sm"></div></div>`;
  let rows = [], total = 0, mine = 0; if (!glob) { rows = await getPeople([U.id, ...friendIds()]); } else { const { data, error } = await sb.rpc("global_board", { d: today }); if (error || !data) { if ($("board")) $("board").innerHTML = `<p class="ferr">Couldn't load the board. Pull down or try again.</p>`; return; } rows = data.rows || []; total = data.total; rows.forEach(r => SPmap[r.id] = Object.assign({}, SPmap[r.id], r)); }
  if (!glob !== (lbScope !== "all") && !minor) return; rows = rows.map(r => Object.assign({}, r, { _s: r.id === U.id ? streak() : liveStreak(r), best_streak: r.id === U.id ? bestStreak() : r.best_streak })).sort((a, b) => b._s - a._s || (b.best_streak || 0) - (a.best_streak || 0)); mine = rows.findIndex(r => r.id === U.id); const srv = glob && mine >= 0 ? rows[mine].rank : 0;
  await signUrls(rows.map(r => r.avatar_path)); if (!$("board") || (glob ? "all" : "friends") !== (minor ? "friends" : lbScope)) return;
  $("lbMe").innerHTML = glob && SP && SP.public === false ? `<div class="card lbp">${IC.lock}<span><b>You're not on this board</b><small>Your profile is private. Go public to show up here.</small></span><button type="button" class="btn acc sm" id="goPub">Go public</button></div>` : mine >= 0 && (rows.length > 1 || glob) ? `<p class="lb-me">You're <b>#${rows.length > 100 && srv ? srv : mine + 1}</b> of ${glob ? total : rows.length}<button type="button" class="linkbtn" data-streak>How streaks count</button></p>` : "";
  const top = rows.slice(0, 3), order = [top[1], top[0], top[2]], H = [72, 100, 56];
  $("podium").innerHTML = top.length ? order.map((r, i) => r ? `<div class="pod p${[2, 1, 3][i]}${r.id === U.id ? " me" : ""}" data-prof="${esc(r.id)}" style="--h:${H[i]}px;--d:${[1, 0, 2][i]}">${[2, 1, 3][i] === 1 ? '<span class="crown">👑</span>' : ""}${AV(r, "lg")}<b>${esc(r.display_name || r.username)}</b>${FB(r)}<span class="pflame"><i class="flame"></i>${r._s}</span><div class="step">${[2, 1, 3][i]}</div></div>` : `<div class="pod empty"></div>`).join("") : "";
  const addB = r => r.id === U.id || FR2.some(f => f.requester === r.id || f.addressee === r.id) ? "" : `<button type="button" class="lb-add" data-add="${esc(r.id)}" aria-label="Add ${esc(r.username)}">+</button>`;
  $("board").innerHTML = rows.length > 3 ? rows.slice(3).map((r, i) => `<div class="lbr${r.id === U.id ? " me" : ""}" data-prof="${esc(r.id)}" style="--d:${Math.min(i, 12)}"><span class="rk">${rows.length > 100 && r.rank ? r.rank : i + 4}</span>${AV(r)}<div><b>${esc(r.display_name || r.username)}${FB(r)}</b><small>@${esc(r.username)} · best ${r.best_streak || 0}</small></div><span class="pflame"><i class="flame"></i>${r._s}${addB(r)}</span></div>`).join("") : rows.length < 3 ? `<p class="mute small" style="text-align:center;margin-top:12px">${glob ? "Only people with a public profile show up here." : "Add friends to fill the board, or check Global."}</p>` : ""; }
document.addEventListener("click", e => { const b = e.target.closest("#lbSeg button"); if (b) { haptic(); lbScope = b.dataset.l; drawBoard(); } if (e.target.closest("#goPub")) { SP.public = true; sb.from("social_profiles").update({ public: true }).eq("id", U.id).then(r => { if (r.error) { SP.public = false; toast("Couldn't change that. Try again.", 1); } else { haptic("ok"); toast("You're on the board"); drawBoard(); } }); } });
/* friends */
async function drawFriends() { const p = $("frPane"); if (!p) return;
  p.innerHTML = `<div class="fsearch"><svg class="ic" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><input id="fQ" placeholder="Find people by username" autocapitalize="none" autocorrect="off"></div><div id="fRes"></div><div id="fReq"></div><h3 class="fh">Your friends</h3><div id="fList"><div class="skel sm"></div></div>`;
  const fr = await sb.from("friendships").select("*"); FR2 = (fr && fr.data) || []; const need = [...new Set(FR2.flatMap(f => [f.requester, f.addressee]))].filter(id => id !== U.id);
  await getPeople(need); await signUrls(need.map(id => (SPmap[id] || {}).avatar_path));
  if (!$("fList")) return; const inc = FR2.filter(f => f.status === "pending" && f.addressee === U.id), out = FR2.filter(f => f.status === "pending" && f.requester === U.id), acc = FR2.filter(f => f.status === "accepted");
  $("fReq").innerHTML = (inc.length ? `<h3 class="fh">Requests <em class="cnt">${inc.length}</em></h3>` + inc.map(f => frow(SPmap[f.requester], `<button class="btn acc sm" type="button" data-acc="${f.id}">Accept</button><button class="btn ghost sm" type="button" data-dec="${f.id}">✕</button>`)).join("") : "") + (out.length ? `<h3 class="fh">Sent</h3>` + out.map(f => frow(SPmap[f.addressee], `<button class="btn ghost sm" type="button" data-dec="${f.id}">Cancel</button>`)).join("") : "");
  $("fList").innerHTML = acc.length ? acc.map(f => { const o = SPmap[f.requester === U.id ? f.addressee : f.requester]; return frow(o, `<span class="pflame"><i class="flame"></i>${liveStreak(o)}</span><button class="btn acc sm" type="button" data-dm="${esc(o && o.id)}">Message</button>`); }).join("") : `<div class="card fe-empty"><span>🤝</span><b>No friends yet</b><small>Search their username above and send a request.</small></div>`; }
const frow = (u, right) => `<div class="frow"${u && u.id ? ` data-prof="${esc(u.id)}"` : ""}>${AV(u || {})}<div><b>${esc((u && (u.display_name || u.username)) || "Someone")}${FB(u)}</b><small>@${esc((u && u.username) || "")}${u && u.bio ? " · " + esc(u.bio) : ""}</small></div><div class="fr-r">${right}</div></div>`;
async function frRefresh() { const fr = await sb.from("friendships").select("*"); FR2 = (fr && fr.data) || FR2; if ($("sheet").querySelector(".prof")) closeSheet(); drawStrip(); if ($("frPane")) drawFriends(); drawInbox0(); }
const drawInbox0 = () => { if (DM === "") drawInbox(); };
let fqT = null;
document.addEventListener("input", e => { if (e.target.id !== "fQ") return; clearTimeout(fqT); const q = e.target.value.trim().toLowerCase().replace(/[^a-z0-9_.]/g, "");
  fqT = setTimeout(async () => { if (q.length < 2) { $("fRes").innerHTML = ""; return; } const { data } = await sb.rpc("find_people", { q }); const rows = (data || []).filter(x => x.id !== U.id); rows.forEach(x => SPmap[x.id] = x); await signUrls(rows.map(r => r.avatar_path));
    if (!$("fRes")) return; $("fRes").innerHTML = rows.length ? rows.map(u => { const f = FR2.find(x => (x.requester === u.id || x.addressee === u.id)); return frow(u, f ? `<span class="mute small">${f.status === "accepted" ? "Friends" : "Pending"}</span>` : `${u.locked ? `<span class="lkc" aria-label="Private">${IC.lock}</span>` : ""}<button class="btn acc sm" type="button" data-add="${u.id}">Add</button>`); }).join("") : `<p class="mute small">No one with that username.</p>`; }, 300); });
document.addEventListener("click", async e => {
  const a = e.target.closest("[data-add]"); if (a) { busy(a, true); const { error } = await sb.from("friendships").insert({ requester: U.id, addressee: a.dataset.add }); if (error) { toast(/duplicate|unique/i.test(error.message) ? "Already requested" : error.message, 1); busy(a, false); return; } pushNote({ type: "friend_req", to: a.dataset.add }); haptic("ok"); a.outerHTML = `<span class="mute small">Requested ✓</span>`; FR2.push({ requester: U.id, addressee: a.dataset.add, status: "pending" }); }
  const ac = e.target.closest("[data-acc]"); if (ac) { busy(ac, true); const { data: fa } = await sb.from("friendships").update({ status: "accepted" }).eq("id", +ac.dataset.acc || ac.dataset.acc).select("requester").maybeSingle(); if (fa) pushNote({ type: "friend_ok", to: fa.requester }); haptic("ok"); confetti(); await frRefresh(); }
  const dc = e.target.closest("[data-dec]"); if (dc) { await sb.from("friendships").delete().eq("id", +dc.dataset.dec || dc.dataset.dec); haptic(); drawFriends(); }
  const uf = e.target.closest("[data-unf]"); if (uf) { if (!uf.dataset.sure) { uf.dataset.sure = 1; uf.textContent = "Sure?"; haptic("err"); return; } await sb.from("friendships").delete().eq("id", +uf.dataset.unf || uf.dataset.unf); if (uf.closest("#sheet")) closeSheet(); await frRefresh(); }
});

/* ================= v3.2: food that fits you, food editor, voice, journal, coach history, moderation ================= */
const I = d => `<svg class="ic" viewBox="0 0 24 24">${d}</svg>`;
const IC = { mic: I('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'), x: I('<path d="M6 6l12 12M18 6L6 18"/>'), ok: I('<path d="M5 13l4.5 4.5L19 7"/>'), photo: I('<rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 8"/>'), pin: I('<path d="M9 3h6l-1 6 4 4H6l4-4zM12 13v8"/>'), lock: I('<rect x="5" y="11" width="14" height="10" rx="3"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'), share: I('<circle cx="8" cy="9" r="3.2"/><circle cx="17" cy="10" r="2.6"/><path d="M2.5 20c0-3.5 2.5-5.5 5.5-5.5s5.5 2 5.5 5.5M15 15.2c3 0 5.5 1.5 6 4.8"/>'), trash: I('<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/>'), pen: I('<path d="M4 20l1-5L16 4l4 4L9 19z"/>'), moon: I('<path d="M20 15A8 8 0 1 1 9 4a6.5 6.5 0 0 0 11 11z"/>'), heart: I('<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>'), cloud: I('<path d="M7 18a4.5 4.5 0 0 1 0-9 6 6 0 0 1 11.5 1.5A3.8 3.8 0 0 1 18 18z"/>'), cup: I('<path d="M7 4h10v6a5 5 0 0 1-10 0zM7 6H4c0 3 1 4.5 3 5M17 6h3c0 3-1 4.5-3 5M12 15v5M8 20h8"/>'), list: I('<path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 1.5-2M4 12l1 1 1.5-2M4 18l1 1 1.5-2"/>') };

/* ---------- food math: goal + lifting + cardio + daily life ---------- */
const GOALN = { "Bulk": "Bulking", "Lose fat": "Losing fat", "Maintain": "Maintaining", "Recomp": "Recomp", "Build muscle": "Building muscle", "Eat better": "Eating better" };
function goalOf(a) { a = a || {}; if (a.diet_goal) { if (isMinor(a)) return /Bulk|muscle/.test(a.diet_goal) ? "Build muscle" : "Eat better"; return a.diet_goal === "Build muscle" ? "Bulk" : a.diet_goal === "Eat better" ? "Maintain" : a.diet_goal; }
  const g = a.goals || [], m = g.includes("Build muscle"), f = g.includes("Lose fat"); if (isMinor(a)) return m ? "Build muscle" : "Eat better"; return m && f ? "Recomp" : m ? "Bulk" : f ? "Lose fat" : "Maintain"; }
const liftDays = a => a.train_where && a.train_where !== "Not training yet" ? +a.train_days || 3 : 0;
const CARDIO = { "None": 0, "1 to 2 days": 1.5, "3 to 4 days": 3.5, "5+ days": 5.5 };
const ACT = { "Mostly sitting": 1.25, "On my feet some": 1.35, "On my feet all day": 1.5 };
function foodMath(a) { a = a || {}; const lb = +a.weight || 0, inch = inches(a.height), age = +a.age || 25, r = { goal: goalOf(a), days: liftDays(a), cd: CARDIO[a.cardio] || 0, lb, inch };
  if (!lb || !inch) return r; const kg = lb / 2.2046, cm = inch * 2.54, bmi = kg / (cm / 100) ** 2;
  r.bmr = 10 * kg + 6.25 * cm - 5 * age + (a.sex === "Female" ? -161 : a.sex === "Male" ? 5 : -78);
  r.life = r.bmr * ((ACT[a.activity] || 1.3) - 1); r.lift = r.days * 3.5 * kg / 7; r.cardio = r.cd * 4.5 * kg / 7; r.burn = r.bmr + r.life + r.lift + r.cardio;
  let g = r.goal; if (bmi < 20 && (g === "Lose fat" || g === "Recomp")) { r.lean = true; g = "Maintain"; }
  const floor = a.sex === "Female" ? 1200 : a.sex === "Male" ? 1500 : 1400;
  r.delta = g === "Bulk" ? (a.appetite === "Big" ? 350 : 250) : g === "Lose fat" ? -Math.min(500, r.burn * 0.2) : g === "Recomp" ? -150 : 0;
  r.cal = Math.round(Math.max(Math.min(floor, r.burn), r.burn + r.delta) / 50) * 50; r.use = g;
  const plb = Math.min(lb, 27 * (cm / 100) ** 2 * 2.2046), pp = r.days ? { "Bulk": .8, "Lose fat": .9, "Recomp": .9, "Maintain": .7 }[g] : { "Bulk": .7, "Lose fat": .75, "Recomp": .8, "Maintain": .6 }[g];
  r.protein = Math.min(220, Math.round(plb * (pp || .7) / 5) * 5); return r; }

/* local meal bank. b = good for bulking, l = good for losing fat */
const M2 = (name, desc, cal, protein, prep_min, ingredients, how, buy, g) => ({ name, desc, cal, protein, prep_min, ingredients, how, buy, g });
const BANK = {
  Breakfast: [
    M2("Loaded PB banana oats", "Big, cheap, easy to get down", 780, 38, 6, ["1 cup oats", "1 1/2 cups whole milk", "1 scoop protein powder", "2 tbsp peanut butter", "1 banana"], ["Microwave the oats and milk for 2 minutes", "Stir in the protein and peanut butter", "Slice the banana on top"], "Oat cup plus a protein shake from any grocery store", "b"),
    M2("Mass shake", "Drink your calories when you can't eat more", 820, 45, 3, ["2 cups whole milk", "1 scoop protein powder", "1/2 cup oats", "2 tbsp peanut butter", "1 banana"], ["Blend everything until smooth", "Sip it over 20 minutes"], "Two protein shakes and a banana", "b"),
    M2("Veggie egg white scramble", "Lots of food, few calories", 330, 34, 9, ["3/4 cup egg whites", "1 egg", "1 cup spinach and peppers", "1 slice whole wheat toast", "Salsa"], ["Cook the veg for 2 minutes in a non-stick pan", "Pour in the eggs and scramble", "Eat with toast and salsa"], "Starbucks egg white bites plus fruit", "l"),
    M2("Protein oats + berries", "Filling and sweet", 380, 32, 5, ["1/2 cup oats", "1 cup water or skim milk", "1 scoop protein powder", "1 cup berries"], ["Microwave the oats for 90 seconds", "Stir in the protein", "Top with berries"], "Plain oat cup plus a 30 g protein shake", "l"),
    M2("Eggs + turkey sausage + fruit", "Simple hot plate, no dairy", 430, 33, 10, ["2 eggs", "3 oz turkey sausage", "1 slice toast", "1 cup fruit"], ["Brown the sausage in a pan", "Fry the eggs in the same pan", "Eat with the toast and fruit"], "Diner two-egg plate, turkey sausage, no butter", ""),
    M2("Avocado egg toast", "Good fats, five minutes", 440, 22, 6, ["2 slices toast", "2 eggs", "1/2 avocado", "Salt and chili flakes"], ["Toast the bread", "Fry or boil the eggs", "Mash the avocado on and top with egg"], "Avocado toast with an egg from any cafe", ""),
    M2("Tofu scramble", "Egg free and dairy free", 380, 28, 10, ["7 oz firm tofu", "1 cup spinach and peppers", "1 slice toast", "1 tsp olive oil"], ["Crumble the tofu into a hot oiled pan", "Add the veg, salt and turmeric", "Cook 5 minutes, eat with toast"], "Tofu breakfast wrap from a vegan spot", "v")],
  Lunch: [
    M2("Double beef rice bowl", "Dense and easy to finish", 980, 55, 15, ["8 oz ground beef", "1 1/2 cups cooked rice", "1/4 cup shredded cheese", "2 tbsp sour cream", "Salsa"], ["Brown the beef with taco seasoning", "Pile it on the rice", "Add cheese, sour cream and salsa"], "Chipotle bowl, double meat, extra rice", "b"),
    M2("Chicken pesto pasta", "Good before a training day", 920, 52, 15, ["4 oz dry pasta", "6 oz cooked chicken", "3 tbsp pesto", "2 tbsp parmesan"], ["Boil the pasta", "Warm the chicken in the pan", "Toss it all with the pesto and parmesan"], "Deli pasta salad plus rotisserie chicken", "b"),
    M2("Turkey burger lettuce bowl", "Burger taste, no bun", 430, 42, 14, ["6 oz lean ground turkey", "2 cups chopped lettuce", "1/2 cup tomato and pickles", "1 slice cheese", "2 tbsp light burger sauce"], ["Cook the turkey in a hot pan", "Melt the cheese on top", "Serve over the lettuce with everything else"], "Protein-style burger, no fries", "l"),
    M2("Chicken + black bean bowl", "High protein, high fiber", 480, 46, 8, ["6 oz cooked chicken breast", "1/2 cup black beans", "1/2 cup cooked rice", "1 cup peppers and lettuce", "Salsa"], ["Warm the chicken, beans and rice", "Pile it on the veg", "Top with salsa"], "Chipotle: chicken, beans, half rice, fajita veg, salsa", "l"),
    M2("Tofu rice bowl", "No meat, still solid protein", 560, 32, 14, ["8 oz firm tofu", "1 cup cooked rice", "1 cup frozen edamame or broccoli", "2 tbsp soy sauce"], ["Pan fry the tofu cubes until crisp", "Microwave the veg", "Serve over rice with the sauce"], "Any teriyaki spot, tofu plate", "v"),
    M2("Lentil + quinoa bowl", "Plant based, very filling", 540, 26, 10, ["1 cup cooked lentils", "3/4 cup cooked quinoa", "1 cup chopped veg", "1 tbsp olive oil", "Lemon and salt"], ["Warm the lentils and quinoa", "Mix in the veg", "Dress with oil and lemon"], "Cava lentil bowl", "v")],
  Dinner: [
    M2("Smash burgers + potatoes", "Two patties, real food", 1050, 58, 25, ["8 oz ground beef", "2 slices cheese", "1 burger bun", "2 medium potatoes", "1 tbsp olive oil"], ["Roast chopped potatoes at 425°F for 25 minutes", "Smash and sear the beef 2 minutes a side", "Add the cheese and build it"], "Double cheeseburger and fries", "b"),
    M2("Chicken alfredo", "High calorie without feeling huge", 980, 55, 20, ["4 oz dry pasta", "7 oz chicken breast", "1/2 cup alfredo sauce", "2 tbsp parmesan"], ["Boil the pasta", "Cook the sliced chicken for 7 minutes", "Stir in the sauce and pasta"], "Frozen chicken alfredo plus rotisserie chicken", "b"),
    M2("Turkey chili", "Make a pot, eat for days", 450, 42, 25, ["6 oz lean ground turkey", "1/2 cup kidney beans", "1 cup canned tomatoes", "1/2 cup peppers and onion", "Chili powder"], ["Brown the turkey with the veg", "Add the beans, tomatoes and spices", "Simmer for 15 minutes"], "Wendy's large chili", "l"),
    M2("Shrimp stir-fry", "Ten minutes, light", 430, 40, 10, ["7 oz shrimp", "2 cups frozen stir-fry veg", "1 tbsp soy sauce", "1/2 cup cooked rice"], ["Cook the shrimp for 2 minutes a side", "Add the veg and sauce", "Serve over the rice"], "Panda Express shrimp or chicken with super greens", "l"),
    M2("White fish + potatoes", "Lean and filling", 470, 42, 22, ["7 oz cod or tilapia", "1 large potato", "2 cups green beans", "1 tsp olive oil", "Lemon"], ["Bake the fish at 400°F for 12 minutes", "Microwave the potato until soft", "Steam the green beans"], "Grilled fish plate, veg instead of fries", "l"),
    M2("Black bean tacos", "No meat, cheap", 560, 24, 12, ["1 cup black beans", "3 small corn tortillas", "1/2 avocado", "Salsa and lettuce"], ["Warm the beans with cumin and salt", "Heat the tortillas", "Fill and top"], "Bean tacos from any taco shop", "v")],
  Snacks: [
    M2("PB&J + glass of milk", "Easy extra calories", 560, 22, 3, ["2 slices bread", "2 tbsp peanut butter", "1 tbsp jam", "1 1/2 cups whole milk"], ["Make the sandwich", "Drink the milk with it"], "Uncrustables and a milk", "b"),
    M2("Rice cakes + peanut butter + honey", "Quick carbs before training", 320, 9, 2, ["3 rice cakes", "2 tbsp peanut butter", "1 tsp honey"], ["Spread and drizzle"], "Rice cakes and a PB squeeze pack", "b"),
    M2("Protein shake with water", "Protein, almost nothing else", 130, 25, 1, ["1 scoop protein powder", "1 cup cold water"], ["Shake it"], "Any 30 g ready-to-drink shake", "l"),
    M2("Turkey + cucumber rolls", "Crunchy, high protein", 120, 18, 3, ["4 slices turkey", "1 cucumber", "Mustard"], ["Cut the cucumber into sticks", "Roll them in the turkey"], "Deli turkey pack", "l"),
    M2("Edamame", "Plant protein you can snack on", 190, 17, 4, ["1 cup edamame", "Salt"], ["Microwave for 3 minutes", "Salt and eat"], "Frozen edamame bags", "l"),
    M2("Banana + pretzels", "Fast fuel around cardio", 230, 4, 0, ["1 banana", "1 cup pretzels"], ["Eat 30 to 60 minutes before cardio"], "Any gas station", "c")] };
const DENSE = /burrito$|PB sandwich|Trail mix|Pasta with|Steak, potatoes|Chocolate milk|Bagel|Burrito bowl/i, LEAN = /salad$|Greek yogurt|Turkey wrap|Salmon|stir-fry|Overnight|jerky|String cheese|Cottage|Hard-boiled|Protein bar/i;
const AV_SYN = { seafood: "fish|salmon|tuna|shrimp|cod|tilapia", fish: "fish|salmon|tuna|cod|tilapia", shellfish: "shrimp", dairy: "milk|cheese|yogurt|whey|cottage|sour cream|alfredo|parmesan|pesto|protein powder|parfait|butter\\b", lactose: "milk|cheese|yogurt|whey|cottage|sour cream|alfredo|parmesan|protein powder", nut: "peanut|almond|\\bnuts?\\b|trail mix|\\bpb\\b|pesto|granola", peanut: "peanut|\\bpb\\b|trail mix|uncrustable", gluten: "bread|toast|bagel|tortilla|pasta|flour|pretzel|wrap|burrito|sandwich|granola|crouton|soy sauce|teriyaki|noodle|bun|oats", meat: "chicken|beef|turkey|steak|pork|bacon|jerky|meat|burger|shrimp|salmon|tuna|fish|cod|tilapia", vegetarian: "chicken|beef|turkey|steak|pork|bacon|jerky|\\bmeat|burger|shrimp|salmon|tuna|fish|cod|tilapia", vegan: "chicken|beef|turkey|steak|pork|bacon|jerky|\\bmeat|burger|shrimp|salmon|tuna|fish|cod|tilapia|egg|milk|cheese|yogurt|whey|honey|cottage|parmesan|alfredo|pesto|sour cream|protein powder", pork: "pork|bacon|ham\\b", halal: "pork|bacon|ham\\b", soy: "soy|tofu|edamame|teriyaki", egg: "egg|mayo", "red meat": "beef|steak|burger" };
function avoidRe(a) { const w = String((a || {}).avoid || "").toLowerCase().split(/[,;:/&.()\[\]\n]|\band\b|\bor\b|\bbut\b/).map(s => s.replace(/\b(no|not|any|i am|im|allergic to|allergic|allergy|allergies|severely|severe|intolerant|intolerance|foods?|i don't eat|dont like|free)\b/g, "").replace(/-/g, " ").trim()).filter(s => s.length > 2 && !/^(none|nothing|nope|n a)$/.test(s));
  if (!w.length) return null; const p = w.flatMap(s => { const hit = Object.keys(AV_SYN).filter(k => s === k || s === k + "s" || s.includes(k)); return hit.length ? hit.map(k => AV_SYN[k]) : [s.replace(/s$/, "").replace(/[^a-z ]/g, "")]; }).filter(Boolean); if (!p.length) return null; const re = new RegExp(p.join("|"), "i"), nut = /peanut butter/gi; return { test: t => re.test(String(t).replace(nut, "peanut spread")) }; }
const FR_ = { .25: "1/4", .5: "1/2", .75: "3/4" };
const amt = n => { const w = Math.floor(n + .001), f = Math.round((n - w) * 4) / 4; return f === 1 ? String(w + 1) : (w || !f ? w + (f ? " " : "") : "") + (FR_[f] || "") || "0"; };
function scaleText(t, k) { if (k === 1) return t; return String(t).replace(/(\d+ \d\/\d|\d\/\d|\d+(?:\.\d+)?)(\s*(?:oz|g|cups?|tbsp|tsp|scoops?|slices?|eggs?|toast|rice cakes?|tortillas?|small tortillas?|medium potatoes|chicken thighs)\b)/gi, (m, n, u) => {
    const v = n.includes(" ") ? +n.split(" ")[0] + (+n.split(" ")[1].split("/")[0] / +n.split("/")[1]) : n.includes("/") ? +n.split("/")[0] / +n.split("/")[1] : +n; let x = v * k; if (/oz/i.test(u)) x = Math.max(1, Math.round(x)); else if (/^\s*g\b/i.test(u)) x = Math.round(x / 5) * 5; else if (/egg|slice|toast|cake|tortilla|potato|thigh|scoop/i.test(u)) x = Math.max(1, Math.round(x)); else x = Math.max(.25, Math.round(x * 4) / 4); return amt(x) + u; }); }
function tailorMeals(a, t) { a = a || {}; t = t || {}; const g = goalOf(a), bulk = /Bulk|muscle/.test(g), lean = g === "Lose fat" || g === "Recomp", cd = CARDIO[a.cardio] || 0, bad = avoidRe(a), share = { Breakfast: .25, Lunch: .3, Dinner: .3 }, out = {};
  Object.keys(FALLBACK.meals).forEach(slot => { const all = [...(BANK[slot] || []), ...FALLBACK.meals[slot].map(x => Object.assign({ g: DENSE.test(x.name) ? "b" : LEAN.test(x.name) ? "l" : "" }, x))];
    const fits = all.filter(x => !bad || !bad.test([x.name, x.desc, ...(x.ingredients || []), ...(x.how || [])].join(" ")));
    const score = x => (x.g === "c" ? (cd >= 3 ? 3 : -1) : bulk ? (x.g === "b" ? 3 : x.g === "l" ? 0 : 1) : lean ? (x.g === "l" ? 3 : x.g === "b" ? 0 : 1) : x.g === "" ? 2 : 1) - (x.g === "v" ? 1.5 : 0) + (x.prep_min <= 15 ? .2 : 0);
    out[slot] = fits.map((x, i) => [score(x), i, x]).sort((p, q) => q[0] - p[0] || p[1] - q[1]).slice(0, slot === "Snacks" ? 8 : 6).map(([, , x]) => { const o = Object.assign({}, x); delete o.g;
      if (share[slot] && t.calories) { const k = Math.max(.75, Math.min(1.5, Math.round(t.calories * share[slot] / x.cal * 4) / 4)); if (k !== 1) { o.cal = Math.round(x.cal * k / 10) * 10; o.protein = Math.round(x.protein * k); o.ingredients = (x.ingredients || []).map(s => scaleText(s, k)); o.how = (x.how || []).map(s => scaleText(s, k)); o.desc = scaleText(x.desc || "", k); } } return o; }); });
  return out; }
/* AI meals, minus anything they said they can't eat; short slots fall back to our own list */
function safeMeals(ai1, base, a) { const bad = avoidRe(a), m = {}; Object.keys(base).forEach(s => { const l = ((ai1 || {})[s] || []).filter(x => x && x.name && +x.cal && !(bad && bad.test([x.name, x.desc, ...(x.ingredients || []), ...[].concat(x.how || [])].join(" ")))); m[s] = l.length >= 3 ? l : base[s]; }); return m; }
const mealWhy = a => { const f = foodMath(a), g = f.goal; const tr = f.days ? `${f.days} training days` : "no training yet", c = f.cd ? `, cardio ${String(a.cardio).replace(" days", "x")}` : "";
  return (/Bulk|muscle/.test(g) ? "Calorie dense and easy to finish" : g === "Lose fat" ? "High protein and filling for fewer calories" : g === "Recomp" ? "High protein with a small deficit" : "Balanced portions") + `, set for ${tr}${c}.`; };

/* Food tab: setup card */
let fsBusy = false;
function drawFoodSet() { const el = $("foodSet"); if (!el) return; const a = (P && P.answers) || {}, t = plan().targets || {}, minor = isMinor(a);
  if (!a.diet_goal) { el.classList.add("none"); el.innerHTML = `<div class="kicker">Make it yours</div><h3>These meals don't know you yet</h3><p class="mth">Tell us if you're bulking, losing or maintaining, and how much you train. Portions and ideas change to match.</p><button class="btn acc" type="button" id="fsOpen" style="margin-top:14px">Set up my food</button>`; return; }
  el.classList.remove("none"); const f = foodMath(a), g = goalOf(a), chips = [f.days ? f.days + " training days" : "Not training", a.cardio && a.cardio !== "None" ? "Cardio " + a.cardio.replace(" days", "x") : "No cardio", a.activity].filter(Boolean);
  el.innerHTML = `<div class="fset-h"><div class="kicker">Your food goal</div><button type="button" class="chip" id="fsOpen">Change</button></div><h3>${esc(GOALN[g] || g)}${!minor && t.calories ? ` · ${(+t.calories).toLocaleString()} cal` : ""}</h3><div class="chips">${chips.map(c => `<span class="chip">${esc(c)}</span>`).join("")}</div><p class="mth">${esc(mealWhy(a))}</p>${fsBusy ? `<p class="small" style="color:var(--acc2);margin:10px 0 0">Writing new meal ideas for you…</p>` : `<button class="btn ghost sm" type="button" id="fsNew" style="margin-top:12px">Give me new meal ideas</button>`}`; }
let FS = null;
function fsRow(k, label, opts, two) { return `<p class="set-lbl">${label}</p><div class="gopts${two ? " two" : ""}" data-fs="${k}">${opts.map(o => { const [v, s] = Array.isArray(o) ? o : [o]; return `<button type="button" data-v="${esc(v)}" class="${String(FS[k]) === String(v) ? "on" : ""}"><b>${esc(v)}</b>${s ? `<small>${esc(s)}</small>` : ""}</button>`; }).join("")}</div>`; }
const DGOALS = a => isMinor(a) ? [["Build muscle", "Bigger portions, more protein"], ["Eat better", "Steady energy, real food"]] : [["Bulk", "Gain size, small surplus"], ["Lose fat", "Slow deficit, high protein"], ["Maintain", "Stay where you are"], ["Recomp", "Build muscle, lean out slowly"]];
function openFoodSet() { haptic(); const a = (P && P.answers) || {}; FS = Object.assign({}, a, { diet_goal: a.diet_goal || goalOf(a), days: String(liftDays(a)), cardio: a.cardio || "None", activity: a.activity || "On my feet some", weight: ((W[W.length - 1] || {}).v) || a.weight || "" }); const minor = isMinor(a);
  openSheet(`<h3 style="margin-top:0">Set up my food</h3>${fsRow("diet_goal", "What do you want from food?", DGOALS(a), 1)}${fsRow("days", "Days you train a week (weights, calisthenics, sport)", ["0", "2", "3", "4", "5", "6"]).replace('gopts"', 'gopts nums6"')}${fsRow("cardio", "Cardio (runs, bike, long walks, sports)", ["None", "1 to 2 days", "3 to 4 days", "5+ days"], 1)}${fsRow("activity", "The rest of your day", [["Mostly sitting", "Desk, class, driving"], ["On my feet some", "A mix"], ["On my feet all day", "Retail, warehouse, trades"]])}
    <div class="row2"><label class="field"><span>Weight (lb)</span><input id="fsW" type="number" inputmode="decimal" value="${esc(FS.weight)}"></label><label class="field"><span>Height</span><input id="fsH" value="${esc(FS.height || "")}" placeholder="5'10&quot;"></label></div>
    <label class="field"><span>Won't eat or allergic to</span><input id="fsA" value="${esc(FS.avoid || "")}" placeholder="e.g. seafood, dairy, none"></label>
    ${minor ? "" : `<div class="card" id="fsMath" style="margin:6px 0 14px"></div>`}<button class="btn acc big" type="button" id="fsSave">Save and build my meals</button>`, fsPrev, 1); }
function fsRead() { const a = Object.assign({}, (P && P.answers) || {}, { diet_goal: FS.diet_goal, cardio: FS.cardio, activity: FS.activity, weight: $("fsW").value, height: $("fsH").value.trim(), avoid: $("fsA").value.trim() });
  if (FS.days === "0") a.train_where = "Not training yet"; else { a.train_days = FS.days; if (!a.train_where || a.train_where === "Not training yet") a.train_where = "Gym"; } return a; }
function fsPrev() { const el = $("fsMath"); if (!el) return; const f = foodMath(fsRead()); if (!f.cal) { el.innerHTML = `<p class="mth">Add your weight and height to get your numbers.</p>`; return; } const n = v => Math.round(v / 10) * 10;
  el.innerHTML = `<div class="kicker">Your day</div><h3>${f.cal.toLocaleString()} cal · ${f.protein} g protein</h3><p class="mth">Body at rest ${n(f.bmr).toLocaleString()} + daily life ${n(f.life)}${f.lift ? " + training " + n(f.lift) : ""}${f.cardio ? " + cardio " + n(f.cardio) : ""} = about ${n(f.burn).toLocaleString()} burned. ${f.lean ? "You're already lean, so we're not cutting. This keeps you steady." : f.delta > 0 ? `Plus ${f.delta} to grow.` : f.delta < 0 ? `Minus about ${n(f.burn - f.cal)} to ${f.use === "Recomp" ? "lean out slowly" : "lose fat at a sane pace"}.` : "No change, that's maintenance."} An estimate. Check it against the scale after 2 weeks.</p>`; }
async function rebuildMeals(tell) { if (fsBusy) return; const a = P.answers || {}; fsBusy = true; drawFoodSet();
  try { const r = await ai("mealplan", { answers: a, targets: plan().targets }); const m = safeMeals(r.meals, tailorMeals(a, plan().targets), a);
    P.plan = Object.assign({}, plan(), { meals: m }); saveProfile(); drawMenu(); haptic("ok"); toast("New meals are in"); }
  catch (er) { toast(tell ? er.message : "Used our own meal list. The AI is busy, try again later.", 1); }
  fsBusy = false; drawFoodSet(); }
document.addEventListener("input", e => { if (/^fs[WHA]$/.test(e.target.id)) fsPrev(); });
document.addEventListener("click", e => { const T = e.target; if (T.closest("#fsOpen")) openFoodSet(); if (T.closest("#fsNew")) { haptic(); rebuildMeals(1); }
  const o = T.closest("[data-fs] button"); if (o && FS) { haptic(); FS[o.parentElement.dataset.fs] = o.dataset.v; o.parentElement.querySelectorAll("button").forEach(b => b.classList.toggle("on", b === o)); fsPrev(); }
  if (T.closest("#fsSave") && FS) { const a = fsRead(); if (!isMinor(a) && (!(+a.weight > 60 && +a.weight < 600) || !inches(a.height))) { haptic("err"); toast("Add your weight and height, like 5'10\".", 1); return; }
    const nt = tailorTargets(a), old = plan().targets || {}; P = P || { id: U.id }; P.answers = a; P.plan = Object.assign({}, plan(), { targets: Object.assign({}, old, { calories: nt.calories, protein_g: nt.protein_g, fat_g: nt.fat_g, carbs_g: nt.carbs_g }), meals: tailorMeals(a, nt) }); if (!isMinor(a)) {} else { delete P.plan.targets.calories; delete P.plan.targets.protein_g; }
    saveProfile(); closeSheet(); drawMenu(); drawFood(); haptic("ok"); toast("Food set to " + (GOALN[goalOf(a)] || "your goal").toLowerCase()); rebuildMeals(); } });

/* ---------- food editor: say what you actually ate ---------- */
let FR = null;
function normItems(r) { const it = (Array.isArray(r.items) ? r.items : []).map(x => ({ name: String(x.name || "Food"), amount: x.amount || "", cal: +x.cal || 0, protein: +(x.protein ?? x.p) || 0, carbs: +(x.carbs ?? x.c) || 0, fat: +(x.fat ?? x.f) || 0, k: x.k != null ? +x.k : 1, on: x.on !== false }));
  if (!it.length && (+r.cal || 0)) return [{ name: r.name || "Meal", amount: "", cal: +r.cal || 0, protein: +r.protein || 0, carbs: +r.carbs || 0, fat: +r.fat || 0, k: 1, on: true }];
  const tc = it.reduce((s, x) => s + x.cal, 0), tp = it.reduce((s, x) => s + x.protein + x.carbs + x.fat, 0); if (!tp && tc) it.forEach(x => ["protein", "carbs", "fat"].forEach(m => x[m] = Math.round((+r[m] || 0) * x.cal / tc))); return it; }
const frSum = () => FR.items.reduce((s, x) => { if (x.on) ["cal", "protein", "carbs", "fat"].forEach(m => s[m] += x[m] * x.k); return s; }, { cal: 0, protein: 0, carbs: 0, fat: 0 });
function foodResult(r, imgData, edit) { FR = { r, items: normItems(r), img: imgData, edit: edit || null };
  openSheet(`<div class="fr"><div class="fr-top">${imgData ? `<img src="${imgData}" alt="">` : ""}<div><p class="eyebrow">${edit ? "Edit what you ate" : "AI estimate" + (r.confidence ? " · " + esc(r.confidence) + " confidence" : "")}</p><h3 style="font-size:22px">${esc(r.name || "Your meal")}</h3></div></div>
    <div class="fr-big"><div><b id="frCal">0</b><small>cal</small></div><div><b id="frP">0</b><small>protein</small></div><div><b id="frC">0</b><small>carbs</small></div><div><b id="frF">0</b><small>fat</small></div></div>
    <p class="set-lbl">What did you actually eat?</p><div class="tellai"><textarea id="frSay" rows="1" maxlength="600" placeholder="no beans, half the rice" aria-label="Tell the AI what you ate"></textarea><button type="button" class="micb" data-mic="frSay" aria-label="Say it instead">${IC.mic}</button><button type="button" class="go" id="frFix">Fix it</button></div>
    <p class="set-lbl">Finished how much?</p><div class="portion" id="frPort">${[[.25, "¼"], [.5, "½"], [.75, "¾"], [1, "All"], [1.5, "1.5x"]].map(([k, n]) => `<button type="button" data-port="${k}">${n}</button>`).join("")}</div>
    <p class="set-lbl">Each food <span class="mute" style="font-weight:400">· untick what you skipped</span></p><div id="frItems"></div>
    <button class="btn text" type="button" id="frMore">+ Add something else</button><div class="tellai" id="frAdd" hidden><textarea id="faN" rows="1" maxlength="200" placeholder="Coke, 12 oz" aria-label="Extra food"></textarea><button type="button" class="micb" data-mic="faN" aria-label="Say it instead">${IC.mic}</button><button type="button" class="go" id="faGo">Add</button></div>
    ${r.tip ? `<p class="small" style="color:var(--acc2)">${esc(r.tip)}</p>` : ""}
    <label class="field"><span>Name</span><input id="frName" value="${esc(r.name || "Meal")}" maxlength="60"></label>
    <button class="btn acc big" type="button" id="frLog">${edit ? "Save changes" : "Log it"}</button><p class="mute small" style="text-align:center">These are estimates. Tap Edit on anything that looks wrong.</p></div>`, frDraw, 1); }
const itemAmt = x => { if (x.k === 1) return x.amount; const s = scaleText(x.amount, x.k); return s !== x.amount ? s : (x.amount ? Math.round(x.k * 100) + "% of " + x.amount : ""); };
function frDraw() { $("frItems").innerHTML = FR.items.length ? FR.items.map((x, i) => `<div class="fi${x.on ? "" : " off"}" data-fi="${i}"><button type="button" class="tk" data-ftk="${i}" aria-pressed="${x.on}" aria-label="Ate the ${esc(x.name)}">${check}</button><button type="button" class="fi-t" data-fop="${i}" aria-expanded="${!!x.open}"><b>${esc(x.name)}</b><small>${esc(x.on ? itemAmt(x) : "Skipped")}</small></button><button type="button" class="fc2" data-fop="${i}">${x.on ? Math.round(x.cal * x.k) : 0}<small>${x.open ? "Close" : "Edit"}</small></button>${x.open ? `<div class="fi-e"><label class="w2"><span>Food</span><input data-fx="${i}|name" maxlength="60" value="${esc(x.name)}"></label><label class="w2"><span>Amount</span><input data-fx="${i}|amount" maxlength="40" value="${esc(x.amount)}" placeholder="1 cup"></label>${[["cal", "Calories"], ["protein", "Protein g"], ["carbs", "Carbs g"], ["fat", "Fat g"]].map(([m, l]) => `<label><span>${l}</span><input type="number" inputmode="numeric" min="0" data-fx="${i}|${m}" value="${Math.round(x[m])}"></label>`).join("")}</div>` : `<div class="rg"><input type="range" min="0" max="200" step="5" value="${Math.round(x.k * 100)}" style="--v:${x.k * 50}%" data-frg="${i}" aria-label="How much ${esc(x.name)}"><output>${Math.round(x.k * 100)}%</output></div>`}</div>`).join("") : `<p class="mute small">Nothing here yet. Add a food and we'll work out the numbers.</p>`; frTot(); }
/* open an item's numbers: what you see becomes the new 100% */
function openItem(i) { const x = FR.items[i]; if (!x) return; if (!x.open && x.k !== 1 && x.k > 0) { x.amount = itemAmt(x); ["cal", "protein", "carbs", "fat"].forEach(m => x[m] = Math.round(x[m] * x.k)); x.k = 1; } x.open = !x.open; frDraw(); }
function addItem(name) { FR.items.push({ name: name || "New food", amount: "", cal: 0, protein: 0, carbs: 0, fat: 0, k: 1, on: true, open: true }); frDraw(); const n = $("frItems").lastElementChild; if (n) n.scrollIntoView({ block: "center", behavior: RM ? "auto" : "smooth" }); }
document.addEventListener("input", e => { const f = e.target.closest("[data-fx]"); if (!f || !FR) return; const [i, m] = f.dataset.fx.split("|"), x = FR.items[+i]; x[m] = m === "name" || m === "amount" ? f.value : Math.max(0, +f.value || 0); const row = f.closest(".fi"); if (m === "name") row.querySelector(".fi-t b").textContent = f.value; if (m === "amount") row.querySelector(".fi-t small").textContent = f.value; if (m === "cal") row.querySelector(".fc2").firstChild.textContent = Math.round(x.cal); frTot(); });
document.addEventListener("click", e => { const o = e.target.closest("[data-fop]"); if (o && FR) { haptic(); openItem(+o.dataset.fop); } });
function frTot() { const s = frSum(); [["frCal", "cal"], ["frP", "protein"], ["frC", "carbs"], ["frF", "fat"]].forEach(([id, m]) => tween($(id), Math.round(s[m])));
  const on = FR.items.filter(x => x.on), k = on.length && on.every(x => x.k === on[0].k) ? on[0].k : null; document.querySelectorAll("[data-port]").forEach(b => b.classList.toggle("on", +b.dataset.port === k)); }
document.addEventListener("input", e => { const r = e.target.closest("[data-frg]"); if (!r || !FR) return; const x = FR.items[+r.dataset.frg], row = r.closest(".fi"); x.k = +r.value / 100; r.style.setProperty("--v", r.value / 2 + "%"); r.nextElementSibling.textContent = r.value + "%"; row.querySelector(".fi-t small").textContent = itemAmt(x); row.querySelector(".fc2").firstChild.textContent = Math.round(x.cal * x.k); frTot(); });
document.addEventListener("click", async e => { const T = e.target;
  const row = T.closest(".fe[data-fe]"); if (row && !T.closest("[data-fdel]")) { const x = flog(sel).find(y => y.id === row.dataset.fe); if (x) { haptic(); foodResult({ name: x.name, cal: x.cal, protein: x.p, carbs: x.c, fat: x.f, items: x.items }, null, x.id); } return; }
  if (!FR) return;
  const p = T.closest("[data-port]"); if (p) { haptic(); FR.items.forEach(x => { if (x.on) x.k = +p.dataset.port; }); frDraw(); }
  const tk = T.closest("[data-ftk]"); if (tk) { haptic(); const x = FR.items[+tk.dataset.ftk]; x.on = !x.on; if (x.on && !x.k) x.k = 1; frDraw(); }
  if (T.closest("#frMore")) { haptic(); $("frAdd").hidden = !$("frAdd").hidden; if (!$("frAdd").hidden) $("faN").focus(); }
  const fa = T.closest("#faGo"); if (fa) { const n = $("faN").value.trim(), mine = FR; if (!n) { haptic("err"); toast("Type or say what else you had.", 1); return; } haptic(); fa.disabled = true; fa.textContent = "…"; try { const r = await ai("foodfix", { items: [], text: n }), l = normItems({ items: (r.food || r).items }); if (FR !== mine) return; if (!l.length) throw new Error("Couldn't work that out."); FR.items.push(...l); $("faN").value = ""; $("frAdd").hidden = true; frDraw(); haptic("ok"); toast("Added. Tap Edit if a number looks off."); } catch (er) { if (FR !== mine) return; haptic("err"); toast(er.message + " Fill in the numbers yourself.", 1); addItem(n); $("faN").value = ""; $("frAdd").hidden = true; } if (fa.isConnected) { fa.disabled = false; fa.textContent = "Add"; } }
  const fx = T.closest("#frFix"); if (fx) { const said = $("frSay").value.trim(); if (!said) { haptic("err"); toast("Type or say what changed.", 1); $("frSay").focus(); return; } fx.disabled = true; fx.textContent = "…"; const mine = FR;
    try { const now = FR.items.filter(x => x.on && x.k > 0).map(x => ({ name: x.name, amount: itemAmt(x), cal: Math.round(x.cal * x.k), protein: Math.round(x.protein * x.k), carbs: Math.round(x.carbs * x.k), fat: Math.round(x.fat * x.k) })); const r = await ai("foodfix", { items: now, text: said }); if (FR !== mine || !$("frItems")) return; const f = r.food || r; FR.items = normItems({ items: f.items }); $("frSay").value = ""; if (f.name) $("frName").value = f.name; frDraw(); haptic("ok"); toast(f.said || "Fixed"); }
    catch (er) { haptic("err"); toast(er.message, 1); } if (fx.isConnected) { fx.disabled = false; fx.textContent = "Fix it"; } }
  if (T.closest("#frLog")) { const s = frSum(); if (!FR.items.some(x => x.on && x.k > 0)) { haptic("err"); toast("Nothing is ticked.", 1); return; } const v = { name: $("frName").value.trim() || "Meal", cal: Math.round(s.cal), protein: Math.round(s.protein), carbs: Math.round(s.carbs), fat: Math.round(s.fat) }, items = FR.items.map(x => ({ name: x.name, amount: x.amount, cal: x.cal, protein: x.protein, carbs: x.carbs, fat: x.fat, k: x.k, on: x.on }));
    if (FR.edit) { const x = flog(sel).find(y => y.id === FR.edit); if (x) Object.assign(x, { name: v.name, cal: v.cal, p: v.protein, c: v.carbs, f: v.fat, items }); saveDay(sel); drawFood(); haptic("ok"); toast("Updated"); } else { logFood(sel, Object.assign(entryOf(v, "photo"), { items })); toast("Logged. Nice."); } FR = null; closeSheet(); } });

/* ---------- voice: record, animate, type it out ---------- */
const VOICE_ON = /[?&]mic/.test(location.search); // off until Google is set up (USE_GOOGLE=yes on the server): then make this true
if (!VOICE_ON) document.documentElement.classList.add("novoice");
let VX = null;
function wav16(chunks, rate) { let n = 0; chunks.forEach(c => n += c.length); const r = rate / 16000, N2 = Math.floor(n / r), pcm = new Int16Array(N2), all = new Float32Array(n); let o = 0; chunks.forEach(c => { all.set(c, o); o += c.length; });
  for (let i = 0; i < N2; i++) { const a0 = Math.floor(i * r), a1 = Math.max(a0 + 1, Math.min(n, Math.floor((i + 1) * r))); let s = 0; for (let j = a0; j < a1; j++) s += all[j]; s /= a1 - a0; pcm[i] = Math.max(-1, Math.min(1, s)) * 32767; }
  const b = new Uint8Array(44 + pcm.byteLength), v = new DataView(b.buffer), w = (p, s) => { for (let i = 0; i < s.length; i++) b[p + i] = s.charCodeAt(i); }; w(0, "RIFF"); v.setUint32(4, 36 + pcm.byteLength, true); w(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, pcm.byteLength, true); b.set(new Uint8Array(pcm.buffer), 44);
  let s = ""; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); return btoa(s); }
/* must be called straight from a tap: iPhones only open the mic from a tap */
function listen() { if (VX) return Promise.resolve(null); let el = $("vox"); if (!el) { el = document.createElement("div"); el.id = "vox"; document.body.appendChild(el); }
  el.className = ""; el.innerHTML = `<div class="vx" role="dialog" aria-label="Voice typing"><canvas width="680" height="680"></canvas><h3 id="vxT">Listening</h3><div class="tm" id="vxTm">0:00</div><p id="vxP">Talk normally. Audio goes to Google's AI to be typed. We don't keep it.</p><div class="vx-b"><button type="button" id="vxNo" aria-label="Cancel">${IC.x}</button><button type="button" class="ok" id="vxOk" aria-label="Done talking">${IC.ok}</button><span style="width:60px"></span></div></div>`;
  document.activeElement && document.activeElement.blur(); void el.offsetWidth; el.classList.add("on"); haptic();
  const S = VX = { chunks: [], rate: 48000, lvl: 0, peak: 0, t0: performance.now(), work: false, run: true }; const AC = window.AudioContext || window.webkitAudioContext; try { S.ac = new AC(); } catch (e) {}
  return new Promise(res => { const end = v => { if (!S.run) return; S.run = false; stop(); el.classList.add("bye"); setTimeout(() => { el.className = ""; el.innerHTML = ""; }, 380); VX = null; res(v); };
    const stop = () => { try { S.node && S.node.disconnect(); S.src && S.src.disconnect(); S.stream && S.stream.getTracks().forEach(t => t.stop()); S.ac && S.ac.state !== "closed" && S.ac.close(); } catch (e) {} S.node = null; };
    const fin = async () => { if (S.work || !S.run) return; const secs = (performance.now() - S.t0) / 1000; if (!S.live && !DEMO) return; S.work = true; S.tw = performance.now(); haptic("ok"); stop(); el.querySelector(".vx").classList.add("work"); $("vxT").textContent = "Typing it out"; $("vxP").textContent = "";
      if (!DEMO && (secs < .7 || S.peak < .008)) { end(null); toast("Didn't catch anything. Check your mic and try again.", 1); return; }
      try { const r = await ai("voice", { audio: DEMO ? "x" : wav16(S.chunks, S.rate), type: "audio/wav", secs: Math.round(secs) }); const t = String(r.text || "").trim(); if (!t) { end(null); toast("Didn't catch any words. Try again.", 1); } else end(t); } catch (er) { haptic("err"); end(null); toast(er.message, 1); } };
    $("vxNo").onclick = () => { haptic(); end(null); }; $("vxOk").onclick = fin; S.fin = fin; S.end = end;
    if (DEMO && !location.search.includes("mic")) S.live = true;
    else if (!navigator.mediaDevices || !S.ac) { end(null); toast("This browser can't use the mic here.", 1); return; }
    else navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then(async st => { if (!S.run) { st.getTracks().forEach(t => t.stop()); return; } S.stream = st; try { await S.ac.resume(); } catch (e) {} S.rate = S.ac.sampleRate; S.src = S.ac.createMediaStreamSource(st); S.node = S.ac.createScriptProcessor(4096, 1, 1);
        S.node.onaudioprocess = e => { const d = e.inputBuffer.getChannelData(0); let q = 0; for (let i = 0; i < d.length; i++) q += d[i] * d[i]; q = Math.sqrt(q / d.length); S.now = Math.min(1, q * 7); S.peak = Math.max(S.peak, q); S.chunks.push(new Float32Array(d)); }; S.src.connect(S.node); S.node.connect(S.ac.destination); S.t0 = performance.now(); S.live = true; })
      .catch(er => { end(null); toast(/NotAllowed|Permission/i.test(er.name + er.message) ? "Mic is blocked. Turn it on for Wakora in your phone's settings." : "Couldn't open the mic.", 1); });
    voxDraw(el.querySelector("canvas"), S); }); }
function voxDraw(cv, S) { const g = cv.getContext("2d"), bars = new Array(56).fill(0); let last = 0;
  (function f(t) { if (!S.run && !cv.isConnected) return; if (!cv.isConnected) return; requestAnimationFrame(f); const now = t / 1000, secs = (performance.now() - S.t0) / 1000;
    if (!S.work && S.live) { const tm = $("vxTm"), s = Math.floor(secs); if (tm && s !== last) { last = s; tm.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); } if (secs > 175) S.fin(); }
    const want = S.work ? .22 + .1 * Math.sin(now * 5) : DEMO && !S.stream ? .3 + .3 * Math.abs(Math.sin(now * 2.3) * Math.sin(now * 5.1)) : S.now || 0; S.lvl += (want - S.lvl) * .16; const L = S.lvl, W2 = 680, C = 340; g.clearRect(0, 0, W2, W2);
    if (Math.floor(now * 30) !== S.b) { S.b = Math.floor(now * 30); bars.pop(); bars.unshift(L); }
    // ring of bars: newest sound at the top, flowing down both sides
    g.lineCap = "round"; g.lineWidth = 6; const spin = S.work ? now * 1.6 : 0; for (let i = 0; i < 56; i++) for (const d of [1, -1]) { const a0 = -Math.PI / 2 + d * i / 56 * Math.PI + spin, h = 6 + bars[i] * 82 * (1 - i / 80), r0 = 218; g.strokeStyle = `rgba(198,244,50,${(.16 + bars[i] * .84 * (1 - i / 70)).toFixed(3)})`; g.beginPath(); g.moveTo(C + Math.cos(a0) * r0, C + Math.sin(a0) * r0); g.lineTo(C + Math.cos(a0) * (r0 + h), C + Math.sin(a0) * (r0 + h)); g.stroke(); }
    // liquid orb: three soft layers that swell with your voice
    [[1.22, .16, .9], [1.1, .3, 1.3], [1, 1, 1]].forEach(([sz, al, sp], n) => { const R = (112 + L * 46) * sz; g.beginPath(); for (let k = 0; k <= 72; k++) { const a = k / 72 * Math.PI * 2, wob = RM ? 0 : (Math.sin(a * 3 + now * 1.7 * sp + n) * .5 + Math.sin(a * 5 - now * 2.3 * sp) * .3 + Math.sin(a * 2 + now * 1.1) * .4) * (5 + L * 34), r = R + wob; const x = C + Math.cos(a) * r, y = C + Math.sin(a) * r; k ? g.lineTo(x, y) : g.moveTo(x, y); } g.closePath();
      if (n < 2) { g.fillStyle = `rgba(198,244,50,${al * (.6 + L)})`; } else { const gr = g.createRadialGradient(C - 46, C - 56, 10, C, C, R * 1.15); gr.addColorStop(0, "#f2ffc9"); gr.addColorStop(.42, "#c6f432"); gr.addColorStop(1, "#7da324"); g.fillStyle = gr; } g.fill(); });
  })(performance.now()); }
/* type text in like it's being written, from wherever the cursor was */
async function typeInto(el, text) { if (!el || !text) return; const cur0 = el.value, at = el.dataset.at != null && +el.dataset.at <= cur0.length ? +el.dataset.at : cur0.length, pre = cur0.slice(0, at), post = cur0.slice(at), gap = pre && !/\s$/.test(pre) ? " " : "", max = +el.maxLength > 0 ? el.maxLength : 1e9; text = text.slice(0, Math.max(0, max - cur0.length - gap.length)); el.classList.remove("typed"); void el.offsetWidth; el.classList.add("typed");
  const steps = RM ? 1 : Math.min(60, Math.ceil(text.length / 3)); for (let i = 1; i <= steps; i++) { if (!el.isConnected) break; el.value = pre + gap + text.slice(0, Math.ceil(text.length * i / steps)) + post; el.dispatchEvent(new Event("input", { bubbles: true })); if (i % 6 === 0) haptic(); if (i < steps) await wait(22); }
  if (post === "" && el.closest(".jed-b")) { const b = el.closest(".jed-b"); b.scrollTo({ top: b.scrollHeight, behavior: "smooth" }); } }
document.addEventListener("focusout", e => { if (e.target.matches && e.target.matches("textarea")) e.target.dataset.at = e.target.selectionStart; });
document.addEventListener("click", async e => { const m = e.target.closest("[data-mic]"); if (!m) return; e.preventDefault(); const t = await listen(); if (t) typeInto($(m.dataset.mic), t); });

/* ================= v3.3: set up your own routine, edit everything, coach ideas ================= */
const SECS = [["body", "Your stats", "Height, weight", 1, "body"], ["goals", "Your goals", "What you want to change, and what you're building", 1, "target"], ["sleep", "Sleep and week", "Work, school, when you sleep", 1, "clock"], ["training", "Training", "Gym, cardio, how active you are", 1, "gym"], ["food", "Food", "Bulk, lose fat or maintain", 1, "food"], ["money", "Money", "Saving, debt, income", 0, "spark"], ["skin", "Skin and style", "Skin type, hair, grooming", 0, "drop"], ["habits", "Bad habits", "What's holding you back", 0, "moon"]];
const BLANK = () => ({ blank: true, summary: "", targets: {}, habits: [], schedule: [], meals: {}, sections: [], workouts: [], shopping: [], timeline: [] });
const isBlank = () => !!(P && P.plan && P.plan.blank);
/* accounts from before v3.3 answered everything in one go, except money */
/* has this person told us about this part? Nothing gets assumed for them until they have */
const knows = k => doneSecs().includes(k);
const doneSecs = () => { const a = (P && P.answers) || {}; return Array.isArray(a.done) ? a.done : P && P.plan && !isBlank() ? SECS.map(s => s[0]).filter(s => s !== "money") : []; };
function hubRows() { const d = doneSecs(); return SECS.map(([k, n, s, req, ic]) => `<button type="button" class="hubr${d.includes(k) ? " ok" : ""}" data-sec="${k}"><span class="hi"><svg viewBox="0 0 24 24">${d.includes(k) ? '<path d="M5 13l4.5 4.500L19 7"/>' : ICONS[ic] || ICONS.spark}</svg></span><span><b>${n}</b><small>${s}</small></span><em>${d.includes(k) ? "Edit" : "Add"}</em></button>`).join(""); }
const secList = () => SECS.filter(x => x[0] !== "body" && !knows(x[0]));
function hubHtml() { return `<div class="kicker">Your routine</div><h3>It's empty, on purpose.</h3><p class="mute small">Talk to the coach. It asks a few questions about your life, then you pick what goes in.</p><button class="btn acc big" type="button" data-coachb>Build it with the coach</button><button class="btn text" type="button" id="elOwn">I'll write my own</button><p class="set-lbl" style="margin-top:14px">Or start with one thing</p><div class="hub">${secList().map(([k, n, x, q, ic]) => `<button type="button" class="hubr" data-sec="${k}"><span class="hi"><svg viewBox="0 0 24 24">${ICONS[ic] || ICONS.spark}</svg></span><span><b>${n}</b><small>${x}</small></span><em>Add</em></button>`).join("")}</div>`; }
/* once something's in there: a small nudge to keep going, until they close it */
function growHtml() { const l = secList(); return `<div class="grow-h"><b>Keep building your routine</b><button type="button" class="cl-del" id="growX" aria-label="Hide">${IC.x}</button></div><div class="hscroll rt-miss"><button type="button" class="chip on" data-coachb>Ask the coach</button>${l.map(x => `<button type="button" class="chip" data-sec="${x[0]}">+ ${x[1]}</button>`).join("")}</div>`; }
const growOff = () => { try { return localStorage.getItem("gu_grow") === (U && U.id); } catch (e) { return false; } };
function drawSetup() { const el = $("setupCard"), n = habits().length, own = Array.isArray(((P && P.answers) || {}).done); $("v-today").classList.toggle("fresh", !n && own); const grow = n && own && secList().length && !growOff(); el.hidden = !(own && !n) && !grow; el.classList.toggle("grow", !!grow); if (!el.hidden) el.innerHTML = grow ? growHtml() : hubHtml(); }
function openHub() { haptic(); openSheet(`<h3 style="margin-top:0">About you</h3><p class="mute small">Change any part. Your routine picks up the difference, and your own edits stay.</p><div class="hub">${hubRows()}</div><button class="btn ghost" type="button" id="hubAll">Rebuild my whole routine with AI</button>`, null, 1); }
function startSec(k) { startOnboarding(P && P.answers, 1, k); }
function finishSec() { const s = ob.sec, a = Object.assign({}, ob.a); a.done = [...new Set([...doneSecs(), s === "start" ? "body" : s])]; if (s === "food") delete a._; P = Object.assign({}, P, { id: U.id, name: a.name, answers: a });
  if (!P.plan) P.plan = BLANK(); let msg = "Saved"; if (s !== "start") msg = mergeSec(s) || msg; saveProfile(); show("appScreen", s === "start" ? "up" : -1); if (s === "start") setTab("today"); drawAll(); settle(); haptic("ok"); if (s !== "start") toast(msg); else setTimeout(() => { if (VIEWS[cur] === "today" && !document.body.classList.contains("sheet-on")) tourAsk(); }, 1100); }
/* the coach picked something up in the chat: keep it so nobody has to answer it twice */
const NEEDS = { goals: ["goals"], sleep: ["wake", "bed"], training: ["train_where"], food: ["diet_goal"], money: ["money"], skin: ["skin_type"], habits: ["habits"] };
function learnFacts(f) { if (!f || typeof f !== "object") return []; const a = Object.assign({}, P.answers), hit = new Set();
  STEPS.forEach(st => st.f.forEach(x => { let v = f[x.k]; if (v == null || st.g === "start" || /name|age/.test(x.k) && x.k !== "wake") return; const o = typeof x.o === "function" ? x.o(a) : x.o;
    if (x.type === "multi") { v = [].concat(v).filter(y => o.includes(y)); if (!v.length) return; v = [...new Set([...(a[x.k] || []), ...v])]; } else if (x.type === "choice") { v = String(v); if (!o.includes(v)) return; } else if (x.type === "time") { v = to24(String(v)); if (!/^\d\d:\d\d$/.test(v || "")) return; } else { v = String(v).trim().slice(0, 300); if (!v) return; if (x.k === "avoid" && a.avoid && !a.avoid.toLowerCase().includes(v.toLowerCase())) v = a.avoid + ", " + v; }
    if (JSON.stringify(a[x.k]) !== JSON.stringify(v)) { a[x.k] = v; hit.add([].concat(st.g).pop()); } }));
  if (!hit.size) return []; const before = doneSecs(); a.done = [...new Set([...before, ...[...hit].filter(k => (NEEDS[k] || []).every(n => Array.isArray(a[n]) ? a[n].length : a[n]))])]; P = Object.assign({}, P, { answers: a }); [...hit].filter(k => a.done.includes(k)).forEach(k => mergeSec(k, 1)); saveProfile(); return [...hit]; }
/* a section changed after the routine exists: update just that part, never touch what they edited */
function mergeSec(s, quiet) { const a = P.answers, t = tailorTargets(a), p = P.plan = Object.assign({}, P.plan), fed = knows("food"), T0 = Object.assign({}, p.targets), have = new Set(habits().map(h => h.id)), IDS = { sleep: ["wake", "phone", "bed"], training: ["train", "walk"], food: ["protein", "meals"], money: ["spend", "hustle", "save", "learn"], skin: ["am", "pm", "eyes", "teeth", "posture"], habits: ["caf", "soda", "nic", "snack"], goals: ["life"], body: [] }[s] || [];
  delete p.blank; if (fed && /body|food|training/.test(s) && !isMinor(a)) ["calories", "protein_g", "fat_g", "carbs_g"].forEach(k => T0[k] = t[k]); if (fed && (s === "body" || s === "food")) p.meals = tailorMeals(a, t); if (s === "sleep") { T0.wake = a.wake || T0.wake; T0.bed = a.bed || T0.bed; if (a.wake) a.alarm = a.wake; if (a.bed) a.bedtime = a.bed; } if (s === "training") { T0.gym_days = t.gym_days; const w = tailorWorkouts(a); p.workouts = w.list; p.training_style = w.style; p.workout_notes = w.notes; } if (s === "skin" && !p.skincare) p.skincare = tailorSkin(a); p.targets = T0;
  if (quiet) return ""; // the coach suggests its own items instead
  const add = starterHabits(a).filter(h => IDS.includes(h.id) && !have.has(h.id)); p.habits = [...habits(), ...add].sort((x, y) => GROUPS.indexOf(x.group) - GROUPS.indexOf(y.group)); return add.length ? `Added ${add.length} thing${add.length > 1 ? "s" : ""} to your routine` : "Routine updated"; }
/* only cover the parts they set up */
function limitPlan(p, a) { if (!Array.isArray(a.done)) return p; const has = k => a.done.includes(k); if (!has("skin")) { delete p.skincare; p.shopping = (p.shopping || []).filter(x => !/cleanser|sunscreen|spf|serum|moistur|cream|acid/i.test(x.item)); p.sections = (p.sections || []).filter(x => !/skin|eye|hair|groom|teeth|scent|wardrobe/i.test(x.title)); p.habits = (p.habits || []).filter(h => !/skincare|spf|eye cream|serum/i.test(h.text)); } if (a.train_where === "Not training yet") p.workouts = p.workouts || []; return p; }

/* ---------- routine tab: see it, edit it, ask the coach ---------- */
const PEN = IC.pen, edB = k => `<button type="button" class="chip edb" data-ed="${k}">${PEN}Edit</button>`;
function routineHtml() { const hs = habits(), p = plan(); if (!hs.length && Array.isArray(((P && P.answers) || {}).done)) return `<div class="card hubc">${hubHtml()}</div>`;
  const miss = SECS.filter(s => !doneSecs().includes(s[0]));
  return `<div class="card rt"><button type="button" class="rt-n" id="rtName"><h3>${esc(p.name || "My routine")}</h3>${PEN}</button>${GROUPS.map(g => { const l = hs.filter(h => (GROUPS.includes(h.group) ? h.group : "Day") === g); return `<div class="grp"><span>${g}</span><button type="button" class="linkbtn" data-hadd="${g}">+ Add</button></div>${l.map(h => `<button type="button" class="rtr" data-hed="${esc(h.id)}"><span><b>${esc(h.text)}</b>${h.note ? `<small>${esc(h.note)}</small>` : ""}</span>${chev}</button>`).join("") || `<p class="mute small" style="margin:4px 0 8px">Nothing yet</p>`}`; }).join("")}
    <button class="btn acc" type="button" id="rtIdeas" style="margin-top:14px">Ask the coach for ideas</button></div>${miss.length ? `<div class="hscroll rt-miss">${miss.map(s => `<button type="button" class="chip" data-sec="${s[0]}">+ ${s[1]}</button>`).join("")}</div>` : ""}`; }
let HE = null;
function openHabit(id, g) { haptic(); const h = habits().find(x => x.id === id); HE = h ? Object.assign({}, h) : { id: null, group: g || "Morning", text: "", note: "" }; if (!GROUPS.includes(HE.group)) HE.group = "Day";
  openSheet(`<h3 style="margin-top:0">${h ? "Edit this" : "Add to your routine"}</h3><label class="field"><span>Name</span><input id="heT" maxlength="80" value="${esc(HE.text)}" placeholder="e.g. Read 10 pages"></label>
    <div class="seg" id="heG" style="--n:3"><i></i>${GROUPS.map(x => `<button type="button">${x}</button>`).join("")}</div>
    <label class="field"><span>How to do it (shows under it)</span><textarea id="heN" maxlength="240" rows="2" placeholder="Optional. Steps, amounts, reminders.">${esc(HE.note || "")}</textarea></label>
    <div id="heC"><button class="btn ghost" type="button" id="heAsk">Ask the coach how to do this better</button></div>
    <button class="btn acc big" type="button" id="heOk">${h ? "Save" : "Add it"}</button>${h ? `<div class="he-m"><button type="button" class="chip" data-hmv="-1">Move up</button><button type="button" class="chip" data-hmv="1">Move down</button><button type="button" class="chip" id="heDel" style="color:#ff8a72">Remove</button></div>` : ""}`, () => segTo($("heG"), GROUPS.indexOf(HE.group)), 1); }
const redoRoutine = list => { if (isBlank() && list.length) { P.plan = Object.assign({}, P.plan); delete P.plan.blank; } setHabits(list); drawPlan(); drawSetup(); };
const byGroup = l => l.map((h, i) => [GROUPS.indexOf(h.group), i, h]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
function openIdeas() { haptic(); openSheet(`<h3 style="margin-top:0">Coach ideas</h3><div id="idL"><p class="mute small">Looking at your goals and what you already do…</p><div class="skel sm"></div><div class="skel sm"></div><div class="skel sm"></div></div>`, null, 1);
  const ck = "gu_ideas_" + U.id, sg = today + "|" + habits().map(h => h.text).join("|"), sv = store.get(ck, null);
  (sv && sv.sg === sg ? Promise.resolve(sv.r) : ai("routine", { mode: "ideas", have: habits().map(h => h.text) })).then(r => { store.set(ck, { sg, r }); if (!$("idL")) return; openIdeas.l = (r.ideas || []).filter(x => x && x.text); $("idL").innerHTML = openIdeas.l.map((x, i) => `<div class="mq"><b>${esc(x.text)}</b> <small>· ${esc(x.group || "Day")}</small>${x.note ? `<p style="margin:6px 0">${esc(x.note)}</p>` : ""}${x.why ? `<small>${esc(x.why)}</small>` : ""}<div class="ac" style="margin-top:10px"><button type="button" class="chip" data-idadd="${i}">+ Add to my routine</button></div></div>`).join("") || `<p class="mute">Nothing new right now. Your routine looks solid.</p>`; }).catch(er => { if ($("idL")) $("idL").innerHTML = `<p class="ferr">${esc(er.message)}</p>`; }); }
/* editors for the rest of the plan */
let ED = null; const lines = v => String(v || "").split("\n").map(s => s.trim()).filter(Boolean);
const setPlan = o => { P.plan = Object.assign({}, plan(), o); saveProfile(); drawPlan(); drawNow(); drawRing(false); };
const TA = (id, l, v, r) => `<label class="field"><span>${l}</span><textarea id="${id}" rows="${r || 5}">${esc(v)}</textarea></label>`;
const schRow = (r, i) => `<div class="scr" data-f="${r.flex ? 1 : ""}"><input type="time" value="${r.v}" aria-label="Time"><input class="tx" maxlength="120" value="${esc(r.text)}" placeholder="What happens" aria-label="What"><button type="button" class="cl-del" data-scx aria-label="Remove">${IC.x}</button></div>`;
const wkBox = w => `<div class="card wkb"><label class="field"><span>Name</span><input class="wn" maxlength="40" value="${esc(w.name || "")}" placeholder="e.g. Leg day"></label><label class="field"><span>One exercise per line, with sets</span><textarea class="wx" rows="5" placeholder="Squat | 3 x 8">${esc((w.exercises || []).map(x => x.name + (x.sets ? " | " + x.sets : "")).join("\n"))}</textarea></label><button type="button" class="chip" data-wkx style="color:#ff8a72">Remove workout</button></div>`;
function openEd(k) { haptic(); ED = k; const p = plan(); let b = "", t = "";
  if (k === "schedule") { t = "Daily schedule"; const m = schedMins(); b = `<div id="scL">${m.map(r => schRow({ v: String(Math.floor(r.v / 60) % 24).padStart(2, "0") + ":" + String(r.v % 60).padStart(2, "0"), text: r.text, flex: ((p.schedule || []).find(x => x.text === r.text) || {}).flex })).join("")}</div><button class="btn text" type="button" id="scAdd">+ Add a time</button>`; }
  else if (k === "skincare") { t = "Skincare"; const s = p.skincare || {}; b = `<p class="mute small">One step per line.</p>` + TA("edA", "Morning", (s.am || []).join("\n")) + TA("edB", "Night", (s.pm || []).join("\n")) + TA("edC", "Notes", s.notes || "", 2); }
  else if (k === "workouts") { t = "Training"; b = `<div id="wkL">${(p.workouts || []).map(wkBox).join("")}</div><button class="btn text" type="button" id="wkAdd">+ Add a workout</button>`; }
  else { const s = (p.sections || [])[+k.slice(1)] || {}; t = s.title || "Section"; b = `<label class="field"><span>Name</span><input id="edA" maxlength="40" value="${esc(s.title || "")}"></label>` + TA("edB", "One tip per line", (s.bullets || []).join("\n"), 6); }
  openSheet(`<h3 style="margin-top:0">${esc(t)}</h3>${b}<button class="btn acc big" type="button" id="edOk">Save</button>${k === "schedule" || k === "workouts" ? "" : `<button class="btn text" type="button" id="edDel" style="color:#ff8a72">Remove this section</button>`}`, null, 1); }
function saveEd() { const p = plan(), k = ED;
  if (k === "schedule") { const l = [...document.querySelectorAll("#scL .scr")].map(r => ({ v: r.querySelector("input").value, text: r.querySelector(".tx").value.trim(), flex: !!r.dataset.f })).filter(r => r.v && r.text), st = l.length ? Math.min(...l.map(r => r.v).filter(v => v >= "04:00").map(v => +v.replace(":", ""))) : 0; l.sort((a, b) => { const o = r => { const n = +r.v.replace(":", ""); return n < 400 && st >= 400 ? n + 2400 : n; }; return o(a) - o(b); }); setPlan({ schedule: l.map(r => ({ time: fmtT(r.v), text: r.text, flex: r.flex })) }); }
  else if (k === "skincare") setPlan({ skincare: { am: lines($("edA").value), pm: lines($("edB").value), notes: $("edC").value.trim() } });
  else if (k === "workouts") { const old = (p.workouts || []).flatMap(w => w.exercises || []); setPlan({ workouts: [...document.querySelectorAll("#wkL .wkb")].map(b => { const n = b.querySelector(".wn").value.trim() || "Workout", was = (p.workouts || []).find(w => w.name === n) || {}; return { name: n, focus: was.focus || "", exercises: lines(b.querySelector(".wx").value).map(l => { const [nm, ...s] = l.split("|"), o = old.find(x => x.name === nm.trim()) || {}; return { name: nm.trim(), sets: s.join("|").trim(), why: o.why || "", how: o.how || "" }; }) }; }).filter(w => w.exercises.length) }); }
  else { const i = +k.slice(1); setPlan({ sections: (p.sections || []).map((s, j) => j === i ? Object.assign({}, s, { title: $("edA").value.trim() || s.title, bullets: lines($("edB").value) }) : s) }); }
  closeSheet(); haptic("ok"); toast("Saved"); }
document.addEventListener("click", async e => { const T = e.target;
  const sc = T.closest("[data-sec]"); if (sc) { haptic(); closeSheet(); startSec(sc.dataset.sec); return; }
  if (T.closest("[data-coachb]")) { haptic(); closeSheet(); goTab("coach"); newChat(); $("chatIn").value = habits().length ? "Help me add to my routine" : "Help me build my routine"; sendChat(); return; }
  if (T.closest("#growX")) { haptic(); try { localStorage.setItem("gu_grow", U.id); } catch (er) {} drawSetup(); return; }
  const ca = T.closest("[data-cadd]"); if (ca) { const x = chatAdds(CH[+ca.dataset.ci] && CH[+ca.dataset.ci].content)[+ca.dataset.cadd]; if (!x || inRoutine(x.text)) return; haptic("ok"); redoRoutine(byGroup([...habits(), { id: "c" + Date.now().toString(36) + ca.dataset.cadd, group: x.group, text: x.text, note: x.note }])); ca.classList.add("in"); ca.querySelector("em").textContent = "Added"; return; }
  const ha = T.closest("#hubAll"); if (ha) { if (!ha.dataset.sure) { ha.dataset.sure = 1; ha.textContent = "This replaces your edits. Tap again."; haptic("err"); return; } closeSheet(); ob = { i: 0, a: Object.assign({}, P.answers, { done: doneSecs() }), sec: null }; buildPlan(); return; }
  if (T.closest("#rtName")) { haptic(); openSheet(`<h3 style="margin-top:0">Name your routine</h3><label class="field"><input id="rnI" maxlength="40" value="${esc(plan().name || "My routine")}"></label><button class="btn acc big" type="button" id="rnOk">Save</button>`); }
  if (T.closest("#rnOk")) { setPlan({ name: $("rnI").value.trim() || "My routine" }); closeSheet(); haptic("ok"); }
  const he = T.closest("[data-hed]"); if (he) openHabit(he.dataset.hed); const hd = T.closest("[data-hadd]"); if (hd) openHabit(null, hd.dataset.hadd); if (T.closest("#rtIdeas")) openIdeas();
  const hg = T.closest("#heG button"); if (hg && HE) { haptic(); const i = [...hg.parentElement.querySelectorAll("button")].indexOf(hg); HE.group = GROUPS[i]; segTo($("heG"), i); }
  if (T.closest("#heOk") && HE) { const t = $("heT").value.trim(), n = $("heN").value.trim(); if (!t) { haptic("err"); toast("Give it a name.", 1); $("heT").focus(); return; } const isN = !HE.id, it = Object.assign({}, HE, { id: HE.id || "c" + Date.now().toString(36), text: t, note: n }); redoRoutine(byGroup(isN ? [...habits(), it] : habits().map(h => h.id === it.id ? it : h))); closeSheet(); haptic("ok"); toast(isN ? "Added" : "Saved"); }
  const hm = T.closest("[data-hmv]"); if (hm && HE) { haptic(); const l = habits().slice(), i = l.findIndex(h => h.id === HE.id), d = +hm.dataset.hmv; let j = i + d; while (l[j] && l[j].group !== l[i].group) j += d; if (l[j]) { [l[i], l[j]] = [l[j], l[i]]; redoRoutine(l); toast(d < 0 ? "Moved up" : "Moved down"); } else toast("It's already at the " + (d < 0 ? "top" : "bottom") + "."); }
  const dl = T.closest("#heDel"); if (dl && HE) { if (!dl.dataset.sure) { dl.dataset.sure = 1; dl.textContent = "Tap again"; haptic("err"); return; } redoRoutine(habits().filter(h => h.id !== HE.id)); closeSheet(); toast("Removed"); }
  const ak = T.closest("#heAsk"); if (ak) { const t = $("heT").value.trim(); if (!t) { haptic("err"); toast("Name it first.", 1); return; } haptic(); ak.disabled = true; ak.textContent = "Thinking…"; const me = HE; try { const r = await ai("routine", { mode: "tip", item: t, note: $("heN").value.trim(), group: HE.group }); if (HE !== me || !$("heC")) return; openHabit.r = r; haptic("ok"); $("heC").innerHTML = `<div class="jed-ai"><div class="kicker">Coach</div><p><b>${esc(r.better || t)}</b></p><p>${esc(r.how || "")}</p>${r.why ? `<p class="mute small">${esc(r.why)}</p>` : ""}<button type="button" class="chip" id="heUse">Use this</button></div>`; } catch (er) { haptic("err"); toast(er.message, 1); if (ak.isConnected) { ak.disabled = false; ak.textContent = "Ask the coach how to do this better"; } } }
  if (T.closest("#heUse")) { const r = openHabit.r; haptic("ok"); if (r.better) $("heT").value = r.better.slice(0, 80); if (r.how) $("heN").value = r.how.slice(0, 240); $("heC").innerHTML = ""; }
  const ia = T.closest("[data-idadd]"); if (ia) { const x = openIdeas.l[+ia.dataset.idadd]; ia.disabled = true; ia.textContent = "Added"; haptic("ok"); redoRoutine(byGroup([...habits(), { id: "c" + Date.now().toString(36), group: GROUPS.includes(x.group) ? x.group : "Day", text: x.text.slice(0, 80), note: String(x.note || "").slice(0, 240) }])); }
  const ed = T.closest("[data-ed]"); if (ed) { e.preventDefault(); openEd(ed.dataset.ed); } if (T.closest("#edOk")) saveEd(); if (T.closest("#scAdd")) { haptic(); $("scL").insertAdjacentHTML("beforeend", schRow({ v: "12:00", text: "" })); } if (T.closest("#wkAdd")) { haptic(); $("wkL").insertAdjacentHTML("beforeend", wkBox({})); } const sx = T.closest("[data-scx]"); if (sx) { haptic(); sx.closest(".scr").remove(); } const wx = T.closest("[data-wkx]"); if (wx) { haptic(); wx.closest(".wkb").remove(); }
  const xd = T.closest("#edDel"); if (xd) { if (!xd.dataset.sure) { xd.dataset.sure = 1; xd.textContent = "Tap again to remove"; haptic("err"); return; } if (ED === "skincare") setPlan({ skincare: null }); else setPlan({ sections: (plan().sections || []).filter((s, j) => j !== +ED.slice(1)) }); closeSheet(); toast("Removed"); } });

/* ---------- tabs: one surface you slide between, by finger or by tapping ---------- */
const TAPP = $("appScreen"), tabEls = () => [...document.querySelectorAll(".tabbar a")];
function pillAt(f, drag) { const t = tabEls(), a = t[Math.max(0, Math.floor(f))], b = t[Math.min(t.length - 1, Math.ceil(f))], p = $("pill"); if (!a || !a.offsetWidth) return; p.style.transition = drag ? "none" : ""; p.style.width = a.offsetWidth + "px"; p.style.transform = `translateX(${a.offsetLeft - 6 + (b.offsetLeft - a.offsetLeft) * (f - Math.floor(f))}px)`; }
let SW = null;
function swPrep(v) { const i = VIEWS.indexOf(v), c = $("v-" + VIEWS[cur]), n = $("v-" + v), y = window.scrollY; const s = SW = { v, i, c, n, y, dir: i > cur ? 1 : -1, W: innerWidth, to: 0 }; TAPP.classList.add("swiping"); const L0 = c.offsetLeft, w = c.offsetWidth, t0 = c.offsetTop; c.classList.add("noan");
  n.style.cssText = `position:absolute;margin:0;left:${L0}px;width:${w}px;top:${t0 + y}px;transform:translateX(${s.dir * s.W}px)`; n.classList.add("noan", "peek"); paint(v); if (window.scrollY !== y) window.scrollTo({ top: y, behavior: "instant" }); if (v === "coach") { s.to = Math.max(0, Math.round(t0 + n.offsetHeight + parseFloat(getComputedStyle(TAPP).paddingBottom) - innerHeight)); n.style.top = t0 + y - s.to + "px"; } if (VIEWS[cur] === "coach") $("composer").classList.add("away"); return s; }
function swMove(dx) { const s = SW; s.c.style.transform = `translateX(${dx}px)`; s.n.style.transform = `translateX(${dx + s.dir * s.W}px)`; pillAt(cur - Math.max(-1, Math.min(1, dx / s.W)), 1); }
function swEnd(ok, v0) { const s = SW; if (!s || s.fin) return; s.fin = 1; const ms = Math.max(170, Math.min(320, 320 - (v0 || 0) * 140)), tr = `transform ${ms}ms cubic-bezier(.22,.8,.26,1)`; s.c.style.transition = s.n.style.transition = tr; void s.c.offsetWidth; s.c.style.transform = ok ? `translateX(${-s.dir * s.W}px)` : "translateX(0)"; s.n.style.transform = ok ? "translateX(0)" : `translateX(${s.dir * s.W}px)`; pillAt(ok ? s.i : cur); tabEls().forEach((a, i) => a.classList.toggle("on", i === (ok ? s.i : cur))); if (ok) haptic();
  setTimeout(() => { s.c.style.cssText = s.n.style.cssText = ""; s.n.classList.remove("peek"); TAPP.classList.remove("swiping"); $("composer").classList.remove("away"); SW = null; if (ok) { setTab(s.v, 1); window.scrollTo({ top: s.to, behavior: "instant" }); if (s.v === "coach") $("composer").classList.add("in"); } }, ms + 20); }
function goTab(v) { if (SW) return; if (TAPP.hidden || cur < 0) { history.replaceState(null, "", "#" + v); route(); return; } if (VIEWS[cur] === v) { window.scrollTo({ top: 0, behavior: RM ? "auto" : "smooth" }); return; } document.activeElement && document.activeElement.blur(); if (RM) { paint(v); setTab(v); window.scrollTo(0, v === "coach" ? document.body.scrollHeight : 0); return; } swPrep(v); requestAnimationFrame(() => requestAnimationFrame(() => swEnd(true))); }
document.querySelector(".tabbar").addEventListener("click", e => { const a = e.target.closest("a[data-v]"); if (!a) return; e.preventDefault(); goTab(a.dataset.v); });
(() => { let x0, y0, t0, on = 0, lock = 0, dx = 0; const sideways = el => { for (; el && el !== TAPP; el = el.parentElement) { if (/^(INPUT|TEXTAREA|SELECT|CANVAS|VIDEO)$/.test(el.tagName)) return true; if (el.scrollWidth > el.clientWidth + 6 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true; } return false; };
  TAPP.addEventListener("touchstart", e => { on = 0; lock = 0; if (SW || e.touches.length > 1 || document.body.matches(".sheet-on,.jed-on,.map-on,.st-on,.wo-on,.tour-on") || sideways(e.target) || e.target.closest(".noswipe,.trd")) return; x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = e.timeStamp; dx = 0; on = 1; }, { passive: true });
  TAPP.addEventListener("touchmove", e => { if (!on) return; const t = e.touches[0], X = t.clientX - x0, Y = t.clientY - y0; if (!lock) { if (Math.abs(Y) > 10 && Math.abs(Y) > Math.abs(X)) { on = 0; return; } if (Math.abs(X) < 12 || Math.abs(X) < Math.abs(Y) * 1.4) return; lock = 1; document.activeElement && document.activeElement.blur(); }
    if (e.cancelable) e.preventDefault(); const j = cur + (X < 0 ? 1 : -1); if (!VIEWS[j]) { if (SW) { SW.n.style.cssText = ""; SW.n.classList.remove("peek"); SW = null; } dx = X * .22; $("v-" + VIEWS[cur]).style.transform = `translateX(${dx}px)`; TAPP.classList.add("swiping"); return; }
    if (!SW || SW.i !== j) { if (SW) { SW.n.style.cssText = ""; SW.n.classList.remove("peek"); } swPrep(VIEWS[j]); } dx = X; swMove(dx); }, { passive: false });
  const up = e => { if (!on || !lock) { on = 0; return; } on = 0; const v = Math.abs(dx) / Math.max(1, e.timeStamp - t0); if (!SW) { const c = $("v-" + VIEWS[cur]); c.classList.add("noan"); c.style.transition = "transform .3s cubic-bezier(.22,.8,.26,1)"; c.style.transform = "translateX(0)"; setTimeout(() => { if (!SW) { c.style.cssText = ""; TAPP.classList.remove("swiping"); } }, 320); return; } swEnd(e.type === "touchend" && (Math.abs(dx) > SW.W * .32 || (v > .35 && Math.abs(dx) > 40)), Math.min(1, v)); };
  TAPP.addEventListener("touchend", up); TAPP.addEventListener("touchcancel", up); })();

/* ---------- journal ---------- */
let JR = [], JE = null, jF = "All", jDay = null, jQs = "", jM = null, jPi = null, jSaveT = null, jUrl = {};
const MOOD = [null, ["Rough", "#ff7a5c"], ["Low", "#ffb054"], ["Okay", "#eadf8a"], ["Good", "#a9dc62"], ["Great", "#c6f432"]];
const MM = ["", "M10 24q6-6 12 0", "M10.5 23q5.5-3 11 0", "M10.5 22h11", "M10 20.5q6 5 12 0", "M9 19.5q7 9 14 0z"];
const face = (n, c) => `<svg class="${c || "md"}" viewBox="0 0 32 32" style="--mc:${MOOD[n][1]}" aria-hidden="true"><circle class="fc" cx="16" cy="16" r="15"/><path d="M11 12.5v1.5M21 12.5v1.5"/><path d="${MM[n]}"/></svg>`;
const moodRow = (on, k) => [1, 2, 3, 4, 5].map(n => `<button type="button" class="mood${on === n ? " on" : ""}" style="--mc:${MOOD[n][1]}" data-${k}="${n}" aria-pressed="${on === n}">${face(n, "")}${MOOD[n][0]}</button>`).join("");
const JT = { free: ["Free write", IC.pen, ""], reset: ["Nightly reset", IC.moon, "What went well today:\n\n\nWhat didn't:\n\n\nOne thing I'll do better tomorrow:\n"], grat: ["Gratitude", IC.heart, "Three things I'm grateful for:\n1. \n2. \n3. \n\nWhy the first one matters:\n"], dump: ["Brain dump", IC.cloud, ""], wins: ["Wins", IC.cup, "Wins today, big or small:\n- "], plan: ["Plan tomorrow", IC.list, "Top 3 for tomorrow:\n1. \n2. \n3. \n\nWhat could get in the way:\n"] };
const JTAGS = ["School", "Work", "Gym", "Money", "People", "Ideas", "Health"];
const PROMPTS = ["What's taking up the most space in your head right now?", "What would make tomorrow a good day?", "What did you avoid today, and why?", "What's something you did better than last month?", "Who made your week easier? Did you tell them?", "What are you proud of that nobody saw?", "If today repeated for a year, where would you end up?", "What's one habit you'd miss if you quit it?", "What are you putting off that takes under ten minutes?", "What did you learn about yourself this week?", "What drained you today? What gave you energy?", "What would you do this month if you knew it would work?", "What's a promise you made to yourself lately? How's it going?", "When did you last feel fully locked in? What was different?", "What's something you need to say to someone?", "What are you comparing yourself to? Is it fair?", "What would you tell a friend in your exact spot?", "What does rest actually look like for you?", "What's one thing you want to stop doing?", "What are you more afraid of: failing or not trying?", "What made you laugh today?", "What would 'good enough' look like today?", "Which goal still matters to you? Which one is just noise?", "What's been harder than you've admitted?", "What small thing went right today?", "What do you want to remember about this season of your life?", "Where did your time really go today?", "What would the person you're becoming do tonight?"];
const promptN = () => { if (jPi == null) jPi = Math.floor(kd(today).getTime() / 864e5) % PROMPTS.length; return PROMPTS[jPi]; };
const words = s => (String(s || "").match(/\S+/g) || []).length;
const jStreak = () => { const has = new Set(JR.map(x => x.day)); let n = 0, d = today; if (!has.has(d)) d = shift(d, -1); while (has.has(d)) { n++; d = shift(d, -1); } return n; };
const jTitle = x => x.title || (x.kind === "mood" ? "Feeling " + (MOOD[x.mood] || ["okay"])[0].toLowerCase() : (x.body.split("\n").find(l => l.trim()) || "Untitled").slice(0, 60));
async function jSign(list) { const ps = list.map(x => x.photo_path).filter(p => p && !jUrl[p]); if (!ps.length) return; try { const { data } = await sb.storage.from("photos").createSignedUrls(ps, 3600 * 6); (data || []).forEach(d => { if (d.signedUrl) jUrl[d.path] = d.signedUrl; }); } catch (e) {} }
function drawJrCard() { const el = $("jrCard"); if (!el) return; const t = JR.filter(x => x.day === today && x.body), last = t[0]; el.innerHTML = `<span class="j-orb sm" id="jrMic" role="button" aria-label="${VOICE_ON ? "Talk to" : "Write in"} your journal"><i></i>${(VOICE_ON ? IC.mic : IC.pen || IC.mic).replace(' class="ic"', "")}</span><span><div class="kicker">Journal${jStreak() > 1 ? " · " + jStreak() + " days in a row" : ""}</div><b>${last ? esc(jTitle(last)) : "How was today?"}</b><small>${last ? (t.length > 1 ? t.length + " entries today" : words(last.body) + " words today") : "Tap the mic and just talk"}</small></span>${chev}`; }
function drawJCal() { if (!$("jCal")) return; const el = $("jCal"), b = jM || kd(today), y = b.getFullYear(), m = b.getMonth(), days = new Date(y, m + 1, 0).getDate(), lead = new Date(y, m, 1).getDay(), by = {}; JR.forEach(x => { const o = by[x.day] = by[x.day] || { n: 0 }; o.n++; if (x.mood && !o.m) o.m = x.mood; });
  let h = `<div class="jc-h"><button type="button" class="dbtn" data-jcm="-1" aria-label="Previous month">${I('<path d="M15 5l-7 7 7 7"/>')}</button><b>${b.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</b><button type="button" class="dbtn" data-jcm="1" aria-label="Next month"${new Date(y, m + 1, 1) > kd(today) ? " disabled" : ""}>${I('<path d="M9 5l7 7-7 7"/>')}</button></div><div class="jc-g">${"<span></span>".repeat(lead)}`;
  for (let d = 1; d <= days; d++) { const k = dkey(new Date(y, m, d)), o = by[k]; h += `<button type="button" data-jd="${k}" class="${o ? "has" + (o.m ? "" : " nm") : ""}${jDay === k ? " sel" : ""}"${o && o.m ? ` style="--mc:${MOOD[o.m][1]}"` : ""}${k > today ? " disabled" : ""}>${d}</button>`; } el.innerHTML = h + "</div>"; }
function drawJList() { const L = $("jList"); if (!L || !$("jTabs")) return; const used = [...new Set(JR.flatMap(x => x.tags || []))]; $("jTabs").innerHTML = ["All", "Pinned", "Shared", ...used].map(t => `<button type="button" data-jf="${esc(t)}" aria-pressed="${jF === t}">${esc(t)}</button>`).join("");
  const q = jQs.toLowerCase(), list = JR.filter(x => (jF === "All" || (jF === "Pinned" ? x.pinned : jF === "Shared" ? x.shared : (x.tags || []).includes(jF))) && (!jDay || x.day === jDay) && (!q || (x.title + " " + x.body + " " + (x.tags || []).join(" ")).toLowerCase().includes(q)));
  list.sort((a, b) => a.day === b.day ? (a.created_at < b.created_at ? 1 : -1) : a.day < b.day ? 1 : -1); const shown2 = list.slice(0, 60); let prev = "";
  L.innerHTML = (jDay ? `<button type="button" class="btn text" id="jAllDays">Showing ${esc(kd(jDay).toLocaleDateString(undefined, { month: "short", day: "numeric" }))}. Show all</button>` : "") + (shown2.length ? shown2.map(x => { const hd = x.day !== prev ? `<p class="jday">${x.day === today ? "Today" : x.day === shift(today, -1) ? "Yesterday" : esc(kd(x.day).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }))}</p>` : ""; prev = x.day; const u = x.photo_path && jUrl[x.photo_path];
    return hd + `<button type="button" class="je" data-je="${esc(x.id)}"><div class="je-h">${x.mood ? face(x.mood) : ""}<b>${esc(jTitle(x))}</b><small>${new Date(x.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</small></div>${x.body && x.body.trim() !== jTitle(x) ? `<p>${esc(x.body.slice(0, 260))}</p>` : ""}${u ? `<img src="${esc(u)}" alt="" loading="lazy">` : ""}${x.pinned || x.shared || x.voice || (x.tags || []).length ? `<div class="je-f">${x.pinned ? "<span>Pinned</span>" : ""}${x.shared ? `<span class="sh">Shared with circles</span>` : ""}${x.voice ? "<span>Voice</span>" : ""}${(x.tags || []).map(t => `<span>${esc(t)}</span>`).join("")}</div>` : ""}</button>`; }).join("") : `<div class="fe-empty"><b>${JR.length ? "Nothing matches" : "Your first entry is one tap away"}</b><small>${JR.length ? "Try another word or filter." : "Hit the mic and talk for 30 seconds. Only you can see it unless you share it."}</small></div>`);
  jSign(shown2).then(() => { if (shown2.some(x => x.photo_path && jUrl[x.photo_path]) && !L.dataset.ph) { L.dataset.ph = 1; drawJList(); } }); }
const uuid = () => crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, c => (+c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> +c / 4).toString(16));
function newEntry(o) { const n = new Date().toISOString(); return Object.assign({ id: uuid(), user_id: U.id, day: today, title: "", body: "", mood: null, tags: [], kind: "free", photo_path: null, voice: false, shared: false, pinned: false, created_at: n, updated_at: n }, o || {}); }
async function saveEntry(x) { setTimeout(xpTick, 0); x.updated_at = new Date().toISOString(); x._n = 1; const i = JR.findIndex(y => y.id === x.id); if (i < 0) JR.unshift(x); cache(); const row = {}; ["id", "user_id", "day", "title", "body", "mood", "tags", "kind", "photo_path", "voice", "shared", "pinned", "created_at", "updated_at"].forEach(k => row[k] = x[k]); row.title = row.title.slice(0, 120); row.body = row.body.slice(0, 20000);
  const was = x.shared, { data, error } = await sb.from("journal_entries").upsert(row).select().single(); x._bad = !!error; cache();
  if (error) { toast("Couldn't sync that entry. It's saved on this phone and will retry.", 1); return false; }
  if (was && data && data.shared === false && x.shared) { x.shared = false; cache(); if (JE === x) jedFoot(); toast("Kept private. Shared entries can't have slurs in them.", 1); } return true; }
/* editor */
function openEntry(x, focus) { haptic(); closeSheet(); JE = x; JE._t0 = x.body; let el = $("jEd"); if (!el) { el = document.createElement("div"); el.id = "jEd"; document.body.appendChild(el); } el.className = "";
  el.innerHTML = `<div class="jed-h"><button type="button" id="jeX" aria-label="Close">${I('<path d="M15 5l-7 7 7 7"/>')}</button><span id="jeS"></span><button type="button" class="done" id="jeOk">Done</button></div>
    <div class="jed-b"><input class="jt" id="jeT" maxlength="120" placeholder="Title (optional)" value="${esc(x.title)}"><div class="moods${x.mood ? "" : " any"}" id="jeM">${moodRow(x.mood, "jem")}</div><div id="jeP"></div><textarea id="jeB" maxlength="20000" placeholder="Write, or hit the mic and talk." style="margin-top:14px">${esc(x.body)}</textarea>
      <div id="jeAI"></div><div class="jtags" id="jeG"></div><div class="jtags"><button type="button" class="chip" id="jeAsk">Get a take on this</button><button type="button" class="chip" id="jeTidy">Clean up my writing</button><button type="button" class="chip" id="jeDel" style="color:#ff8a72">Delete</button></div></div>
    <div class="jed-f" id="jeF"></div>`; void el.offsetWidth; el.classList.add("on"); document.body.classList.add("jed-on"); jedPhoto(); jedTags(); jedFoot(); jedSize(); jedStat(); if (focus) setTimeout(() => { const b = $("jeB"); if (b) { b.focus(); b.selectionStart = b.selectionEnd = b.value.length; } }, 420); }
const jedSize = () => { const b = $("jeB"); if (b) { b.style.height = "auto"; b.style.height = b.scrollHeight + 8 + "px"; } };
const jedStat = s => { const e = $("jeS"); if (e && JE) { const n = words(JE.body); e.textContent = (s ? s + " · " : "") + (n ? n + " word" + (n > 1 ? "s" : "") : kd(JE.day).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })); } };
function jedFoot() { const f = $("jeF"); if (!f || !JE) return; f.innerHTML = `<button type="button" id="jePh">${IC.photo}Photo</button><button type="button" id="jePin" class="${JE.pinned ? "on" : ""}">${IC.pin}${JE.pinned ? "Pinned" : "Pin"}</button><button type="button" class="big" id="jeMic" aria-label="Talk">${IC.mic}</button><button type="button" id="jeSh" class="${JE.shared ? "on" : ""}">${JE.shared ? IC.share + "Shared" : IC.lock + "Private"}</button><button type="button" id="jeKb">${IC.pen}Type</button>`; }
function jedTags() { const g = $("jeG"); if (!g) return; const all = [...new Set([...JTAGS, ...JR.flatMap(x => x.tags || []), ...JE.tags])].slice(0, 20); g.innerHTML = all.map(t => `<button type="button" class="chip${JE.tags.includes(t) ? " on" : ""}" data-jg="${esc(t)}">${esc(t)}</button>`).join("") + `<button type="button" class="chip" id="jeNt">+ Tag</button>`; }
async function jedPhoto() { const p = $("jeP"); if (!p || !JE) return; const x = JE; if (x.photo_path) { await jSign([x]); if (JE !== x) return; } const u = x.photo_path && jUrl[x.photo_path]; p.innerHTML = u ? `<div class="j-ph"><img src="${esc(u)}" alt=""><button type="button" id="jePx" aria-label="Remove photo">×</button></div>` : ""; }
const jEmpty = x => !x.body.trim() && !x.title.trim() && !x.mood && !x.photo_path;
function jTouch() { if (!JE) return; jedStat("Saving…"); clearTimeout(jSaveT); jSaveT = setTimeout(jFlush, 900); }
async function jFlush() { clearTimeout(jSaveT); jSaveT = null; const x = JE; if (!x || (jEmpty(x) && !x._n && !JR.includes(x)) || (x._tpl && x.body === x._tpl && !x.title && !x.mood && !x.photo_path)) return; const ok = await saveEntry(x); if (JE === x) jedStat(ok ? "Saved" : "Not synced"); }
async function closeEntry() { if (!JE) return; haptic(); const x = JE; if (jSaveT) jFlush(); JE = null; document.activeElement && document.activeElement.blur(); const el = $("jEd"); el.classList.add("out"); document.body.classList.remove("jed-on"); setTimeout(() => { if (JE) return; el.className = ""; el.innerHTML = ""; el.style.cssText = ""; }, 270);
  if (jEmpty(x) && JR.includes(x)) { JR = JR.filter(y => y !== x); cache(); sb.from("journal_entries").delete().eq("id", x.id).then(() => {}); } drawJournal(); }
async function talkEntry(o) { const p = listen(); const t = await p; if (!t) return; const x = newEntry(Object.assign({ kind: "voice", voice: true }, o || {})); openEntry(x); await wait(380); typeInto($("jeB"), t); }
addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && JE && jSaveT) jFlush(); });
if (window.visualViewport) { const vv = visualViewport, fit = () => { const el = $("jEd"); if (!el || !JE) return; const kb = innerHeight - vv.height > 120; el.style.height = kb ? vv.height + "px" : ""; el.style.top = kb ? vv.offsetTop + "px" : ""; el.style.bottom = kb ? "auto" : ""; }; vv.addEventListener("resize", fit); vv.addEventListener("scroll", fit); }
document.addEventListener("input", e => { if (e.target.id === "jQ") { jQs = e.target.value.trim(); drawJList(); } if (!JE) return; if (e.target.id === "jeT") { JE.title = e.target.value; jTouch(); } if (e.target.id === "jeB") { JE.body = e.target.value; jedSize(); jTouch(); } });
/* first time any journal text goes to the AI, say so and ask */
function jConsent(then) { let ok = 0; try { ok = localStorage.getItem("gu_jai2"); } catch (e) {} if (ok) return then(); openSheet(`<h3 style="margin-top:0">Before the AI reads this</h3><p class="mute">Your journal is private. This sends what you wrote to Claude, an AI made by Anthropic, to get an answer. Skip it for anything you don't want leaving the app.</p><button class="btn acc big" type="button" id="jcY">OK, go ahead</button><button class="btn text" type="button" id="jcN">Not now</button>`, () => { $("jcY").onclick = () => { try { localStorage.setItem("gu_jai2", "1"); } catch (e) {} closeSheet(); then(); }; $("jcN").onclick = closeSheet; }); }
const careBox = c => c ? `<p style="border-left:3px solid var(--acc);padding-left:12px">${esc(c)}</p>` : "";
async function jAsk(mode, b) { const x = JE; if (!x) return; if (x.body.trim().length < 20) { toast("Write a bit more first.", 1); return; } const o = b.textContent; b.disabled = true; b.textContent = "Reading…";
  try { const r = await ai("journal", { mode, text: x.body }); if (JE !== x) return; if (mode === "tidy") { const old = x.body, ot = x.title; x.body = r.body || old; if (!x.title) x.title = r.title || ""; $("jeB").value = x.body; $("jeT").value = x.title; jedSize(); jTouch(); $("jeAI").innerHTML = `<div class="jed-ai"><p>Cleaned up. Same words, fewer typos.</p><button type="button" class="chip" id="jeUndo">Undo</button></div>`; $("jeUndo").onclick = () => { x.body = old; x.title = ot; $("jeB").value = old; $("jeT").value = ot; $("jeAI").innerHTML = ""; jedSize(); jTouch(); }; }
    else $("jeAI").innerHTML = `<div class="jed-ai"><div class="kicker">AI</div>${careBox(r.care)}<p>${esc(r.reply)}</p>${r.question ? `<p class="q">${esc(r.question)}</p>` : ""}</div>`; haptic("ok"); }
  catch (er) { haptic("err"); toast(er.message, 1); } if (b.isConnected) { b.disabled = false; b.textContent = o; } }
async function jWeekRecap(b) { b.disabled = true; openSheet(`<h3 style="margin-top:0">Your week</h3><div class="skel sm"></div><div class="skel"></div>`, null, 1);
  try { const w = (await ai("journal", { mode: "week" })).week, li = (t, a) => (a || []).length ? `<p class="set-lbl">${t}</p><ul style="margin:0;padding-left:20px">${a.map(s => `<li style="margin:6px 0">${esc(s)}</li>`).join("")}</ul>` : ""; openSheet(`<p class="eyebrow">Your last 7 days</p><h3 style="font-size:26px;margin-top:4px">${esc(w.headline)}</h3>${careBox(w.care)}<p>${esc(w.summary)}</p>${li("Wins", w.wins)}${li("Patterns", w.patterns)}${w.focus ? `<p class="set-lbl">Next week</p><p>${esc(w.focus)}</p>` : ""}${w.question ? `<div class="card" style="margin-top:14px"><b>${esc(w.question)}</b><button class="btn acc" type="button" id="jwQ" style="margin-top:12px">Write about it</button></div>` : ""}`, () => { if ($("jwQ")) $("jwQ").onclick = () => { closeSheet(); openEntry(newEntry({ title: w.question.slice(0, 120), kind: "prompt" }), 1); }; }, 1); haptic("ok"); }
  catch (er) { closeSheet(); haptic("err"); toast(er.message, 1); } b.disabled = false; }
document.addEventListener("click", async e => { const T = e.target;
  if (T.closest("#jrMic")) { e.preventDefault(); goTab("journal"); if (VOICE_ON) talkEntry(); else openEntry(newEntry()); return; } if (T.closest("#jrCard")) { haptic(); goTab("journal"); }
  const jt = T.closest("[data-jt]"); if (jt) { const k = jt.dataset.jt, x = newEntry({ kind: k, title: k === "free" || k === "dump" ? "" : JT[k][0], body: JT[k][2] }); x._tpl = JT[k][2] || null; if (x._tpl) { x.title = ""; } openEntry(x, 1); if (x._tpl) $("jeT").placeholder = JT[k][0]; }
  const jm = T.closest("[data-jm]"); if (jm) { const n = +jm.dataset.jm; haptic("ok"); let x = JR.find(y => y.day === today && y.mood); if (x) x.mood = n; else x = newEntry({ kind: "mood", mood: n }); saveEntry(x); drawJournal(); toast("Logged. Tap the entry to add why."); }
  if (T.closest("#jpNext")) { haptic(); promptN(); jPi = (jPi + 1 + Math.floor(Math.random() * (PROMPTS.length - 1))) % PROMPTS.length; $("jPrompt").querySelector("p").textContent = promptN(); }
  if (T.closest("#jpGo")) openEntry(newEntry({ kind: "prompt", title: promptN().slice(0, 120) }), 1);
  const wk = T.closest("#jWeek"); if (wk) { haptic(); jConsent(() => jWeekRecap(wk)); }
  const cm = T.closest("[data-jcm]"); if (cm) { haptic(); const b = jM || kd(today); jM = new Date(b.getFullYear(), b.getMonth() + +cm.dataset.jcm, 1); drawJCal(); }
  const jd = T.closest("[data-jd]"); if (jd) { haptic(); const k = jd.dataset.jd, has = JR.some(x => x.day === k); if (!has) { openEntry(newEntry({ day: k }), 1); return; } jDay = jDay === k ? null : k; drawJCal(); drawJList(); if (jDay && $("jTabs")) $("jTabs").scrollIntoView({ behavior: RM ? "auto" : "smooth", block: "start" }); }
  if (T.closest("#jAllDays")) { haptic(); jDay = null; drawJCal(); drawJList(); }
  const jf = T.closest("[data-jf]"); if (jf) { haptic(); jF = jf.dataset.jf; drawJList(); }
  const je = T.closest("[data-je]"); if (je) { const x = JR.find(y => y.id === je.dataset.je); if (x) openEntry(x); }
  if (!JE) return;
  if (T.closest("#jeX,#jeOk")) return closeEntry();
  const em = T.closest("[data-jem]"); if (em) { haptic(); const n = +em.dataset.jem; JE.mood = JE.mood === n ? null : n; $("jeM").innerHTML = moodRow(JE.mood, "jem"); $("jeM").classList.toggle("any", !JE.mood); jTouch(); }
  const tg = T.closest("[data-jg]"); if (tg) { haptic(); const t = tg.dataset.jg; JE.tags = JE.tags.includes(t) ? JE.tags.filter(y => y !== t) : [...JE.tags, t].slice(0, 8); jedTags(); jTouch(); }
  if (T.closest("#jeNt")) { const b = T.closest("#jeNt"); b.outerHTML = `<input id="jeNi" maxlength="18" placeholder="Tag name" class="chip" style="width:120px;font-size:16px;color:var(--ink)">`; const i = $("jeNi"), done = () => { const v = i.value.trim(); if (v && JE && !JE.tags.includes(v)) { JE.tags = [...JE.tags, v].slice(0, 8); jTouch(); } if (JE) jedTags(); }; i.focus(); i.onkeydown = ev => { if (ev.key === "Enter") { ev.preventDefault(); i.blur(); } }; i.onblur = done; }
  if (T.closest("#jeKb")) { const b = $("jeB"); b.focus(); }
  if (T.closest("#jeMic")) { const x = JE, t = await listen(); if (t && JE === x) { x.voice = true; await typeInto($("jeB"), t); } }
  if (T.closest("#jePin")) { haptic(); JE.pinned = !JE.pinned; jedFoot(); jTouch(); }
  if (T.closest("#jeSh")) { haptic(); JE.shared = !JE.shared; jedFoot(); jTouch(); toast(JE.shared ? "Your circles can read this entry, if you share your journal with them." : "Private. Only you can see it."); }
  if (T.closest("#jePh")) { const x = JE; pickPhoto(async f => { try { const im = await shrink(f, 1280), path = U.id + "/journal/" + Date.now() + ".jpg"; jUrl[path] = im.data; const old = x.photo_path; x.photo_path = path; if (JE === x) jedPhoto(); if (!DEMO) { const up = await sb.storage.from("photos").upload(path, toBlob(im.data), { contentType: "image/jpeg" }); if (up.error) throw new Error("Couldn't upload that photo."); if (old) sb.storage.from("photos").remove([old]).catch(() => {}); } haptic("ok"); jTouch(); } catch (er) { x.photo_path = null; if (JE === x) jedPhoto(); toast(er.message, 1); } }); }
  if (T.closest("#jePx")) { haptic(); const p = JE.photo_path; JE.photo_path = null; jedPhoto(); jTouch(); sb.storage.from("photos").remove([p]).catch(() => {}); }
  const ak = T.closest("#jeAsk"); if (ak) { haptic(); jConsent(() => jAsk("react", ak)); } const td = T.closest("#jeTidy"); if (td) { haptic(); jConsent(() => jAsk("tidy", td)); }
  const dl = T.closest("#jeDel"); if (dl) { if (!dl.dataset.sure) { dl.dataset.sure = 1; dl.textContent = "Tap again to delete"; haptic("err"); setTimeout(() => { if (dl.isConnected) { delete dl.dataset.sure; dl.textContent = "Delete"; } }, 3500); return; } const x = JE; clearTimeout(jSaveT); jSaveT = null; JR = JR.filter(y => y.id !== x.id); JE = null; cache(); document.body.classList.remove("jed-on"); $("jEd").className = ""; $("jEd").innerHTML = ""; drawJournal(); haptic("ok"); toast("Entry deleted"); await sb.from("journal_entries").delete().eq("id", x.id); if (x.photo_path) sb.storage.from("photos").remove([x.photo_path]).catch(() => {}); } });

/* ---------- coach: past chats ---------- */
let THR = [], curT = null;
async function openThread(id) { curT = id; CH = []; $("thread").innerHTML = `<div class="skel sm"></div>`; closeSheet(); const { data, error } = await sb.from("chat").select("id,role,content,thread_id").eq("thread_id", id).order("id", { ascending: false }).limit(80); if (curT !== id) return; if (error) toast("Couldn't open that chat.", 1); CH = (data || []).reverse(); cache(); drawThread(); window.scrollTo(0, document.body.scrollHeight); }
function newChat() { haptic(); if (sending) return; curT = null; CH = []; cache(); drawThread(); closeSheet(); window.scrollTo(0, 0); }
function drawThreads() { const b = $("thList"); if (!b) return; b.innerHTML = THR.length ? THR.map(t => `<div class="ch-r${t.id === curT ? " on" : ""}"><button type="button" data-th="${esc(t.id)}"><b>${esc(t.title)}</b><small>${t.id === curT ? "Open now" : ago(t.updated_at)}</small></button><button type="button" class="x" data-thd="${esc(t.id)}" aria-label="Delete chat">${IC.trash}</button></div>`).join("") : `<div class="fe-empty"><b>No past chats yet</b><small>Everything you ask your coach gets saved here.</small></div>`; }
document.addEventListener("click", async e => { const T = e.target; if (T.closest("#coNew")) newChat();
  if (T.closest("#coHist")) { haptic(); openSheet(`<h3 style="margin-top:0">Past chats</h3><div id="thList"></div>`, drawThreads, 1); }
  const o = T.closest("[data-th]"); if (o) { haptic(); openThread(o.dataset.th); }
  const d = T.closest("[data-thd]"); if (d) { if (!d.dataset.sure) { d.dataset.sure = 1; d.innerHTML = "Sure?"; d.style.color = "#ff8a72"; haptic("err"); setTimeout(() => d.isConnected && drawThreads(), 3000); return; } const id = d.dataset.thd; THR = THR.filter(t => t.id !== id); if (curT === id) { curT = null; CH = []; drawThread(); } cache(); drawThreads(); await sb.from("chat").delete().eq("thread_id", id); await sb.from("chat_threads").delete().eq("id", id); } });

/* ---------- moderation: warnings, lockouts, founder panel ---------- */
let MOD = null; const SHIELD = '<svg viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM12 8v5M12 16.5v.500"/></svg>';
const untilT = t => t ? new Date(t).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }) : "";
const NEXT = ["", "Next one is a 24 hour timeout.", "Next one is a 7 day suspension.", "Next one locks you out of social.", "You're locked out of social until we review it."];
const RULES_H = `<p>Talk how you talk. Swearing is fine.</p><p><b>Not fine:</b> slurs, racism, or going after people for their race, religion, sexuality, gender or disability. That goes for posts, comments, names, bios and shared journal entries.</p><p class="set-lbl">What happens</p><div class="set-g"><div class="set-row"><span>1st time<small>Warning. The post doesn't go up.</small></span></div><div class="set-row"><span>2nd time<small>24 hours without posting</small></span></div><div class="set-row"><span>3rd time<small>7 day suspension from social</small></span></div><div class="set-row"><span>4th time<small>Locked out of social until we review it. Bad enough and the whole account goes.</small></span></div></div><p class="mute small">Strikes drop off after 90 days. If the filter got it wrong, the founder can remove the strike. See something off? Hit Report.</p>`;
async function modMe() { try { const { data, error } = await sb.rpc("mod_me"); if (!error && data) MOD = data; } catch (e) {} drawModBar(); return MOD; }
function drawModBar() { let b = $("modBar"); const st = MOD && MOD.status; if (st === "banned") { lockScreen(); return; } const l = $("modLock"); if (l) l.remove(); if (!st || st === "ok") { if (b) b.remove(); return; } if (!b) { b = document.createElement("div"); b.id = "modBar"; b.className = "card modbar"; $("v-social").insertBefore(b, $("v-social").firstChild); }
  b.innerHTML = `<div class="mod-ic" style="width:46px;height:46px;border-radius:15px;margin:0;flex:none">${SHIELD}</div><div><b>${st === "timeout" ? "You're in a timeout" : "You're suspended from social"}</b><small>${st === "timeout" ? "You can still look around, check in and log." : "Your plan, food and journal still work."} ${MOD.until ? "Back " + esc(untilT(MOD.until)) + "." : "It stays that way until we review it."}</small></div>`; }
function lockScreen() { if ($("modLock")) return; const d = document.createElement("div"); d.id = "modLock"; d.innerHTML = `<div><div class="mod-ic">${SHIELD}</div><h2>This account is locked</h2><p>${MOD.reason ? esc(MOD.reason) : "It broke the community rules too many times."}</p><p>We look at every locked account. If this was a mistake, it gets opened again.</p><button class="btn ghost" type="button" id="mlOut">Sign out</button></div>`; document.body.appendChild(d); $("mlOut").onclick = async () => { d.remove(); await sb.auth.signOut(); location.reload(); }; }
function warnSheet() { const m = MOD || {}, n = Math.min(4, +m.strikes || 0), L = m.last || {}; haptic("err"); if (m.status === "banned") return lockScreen();
  const auto = L.type === "strike" || (L.type === "timeout" || L.type === "suspend") && n > 1;
  openSheet(`<div style="text-align:center"><div class="mod-ic">${SHIELD}</div><h3 style="margin:0">${m.status === "timeout" ? "24 hour timeout" : m.status === "suspended" ? "Suspended for now" : auto ? "That didn't go up" : "A warning from the founder"}</h3>${auto ? `<p class="mute">It had a slur or hate speech in it. Swearing is fine here. That isn't.</p>` : L.note ? `<p>${esc(L.note)}</p>` : `<p class="mute">Something you posted broke the community rules.</p>`}${n ? `<div class="mod-st" aria-label="${n} of 4 strikes">${[1, 2, 3, 4].map(i => `<i class="${i <= n ? "on" : ""}"></i>`).join("")}</div><p><b>Strike ${n}.</b> ${NEXT[n]}</p>` : ""}${m.status !== "ok" && m.until ? `<p>You can post again ${esc(untilT(m.until))}.</p>` : ""}<button class="btn acc big" type="button" id="wsOk">Got it</button><button class="btn text" type="button" id="crOpen">Read the rules</button></div>`, () => { $("wsOk").onclick = () => { haptic(); closeSheet(); }; });
  try { localStorage.setItem("gu_mod", String(L.id || 0)); } catch (e) {} }
/* a blocked post comes back as "no rows": find out why and say it straight */
async function modErr(er) { const s = String((er && er.message) || er || ""); if (!/MOD:|no\) rows|0 rows|contain|coerce|PGRST116/i.test(s + (er && er.code))) return false; await modMe(); if (MOD && (MOD.status !== "ok" || MOD.strikes)) { warnSheet(); return true; } return false; }
async function modBoot() { const m = await modMe(); if (!m || !m.last) return; let seen2 = 0; try { seen2 = +localStorage.getItem("gu_mod") || 0; } catch (e) {} if (m.last.id > seen2 && m.last.type !== "clear" && m.last.type !== "review") setTimeout(() => { if (!document.body.classList.contains("sheet-on")) warnSheet(); }, 1500); }
/* founder panel */
let ML = null, mTab = 0;
async function openMod() { haptic(); openSheet(`<h3 style="margin-top:0">Founder panel</h3><div class="seg" id="mSeg" style="--n:4"><i></i><button type="button">Flagged</button><button type="button">Reports</button><button type="button">People</button><button type="button">AI cost</button></div><div id="mBody"><div class="skel sm"></div></div>`, () => segTo($("mSeg"), mTab), 1); await loadMod(); }
async function loadMod() { const { data, error } = await sb.rpc("mod_list"); if (!$("mBody")) return; if (error) { $("mBody").innerHTML = `<p class="ferr">${esc(error.message)}</p>`; return; } await loadAtts((data.reports || []).map(x => x.att)); ML = data; drawMod(); }
const mBtn = (act, uid, ref, label, bad) => `<button type="button" class="chip${bad ? " bad" : ""}" data-ma="${act}" data-uid="${esc(uid || "")}" data-ref="${esc(ref || "")}"${bad ? " data-ask=1" : ""}>${label}</button>`;
const mPun = u => mBtn("warn", u, "", "Warn") + mBtn("timeout", u, "", "Timeout 24h", 1) + mBtn("suspend", u, "", "Suspend 7d", 1) + mBtn("ban", u, "", "Ban", 1);
function drawMod() { const b = $("mBody"); if (!b || !ML) return; const who = x => `<b>${esc(x.name || x.username || "Someone")}</b> ${x.username ? `<small>@${esc(x.username)}</small>` : ""}`, no = (t, s) => `<div class="fe-empty"><b>${t}</b><small>${s}</small></div>`, rm = x => x.ref && /post|comment/.test(x.source || "") ? mBtn(/comment/.test(x.source) ? "del_comment" : "del_post", "", x.ref, "Delete it", 1) : "";
  if (mTab === 0) { const L = ML.events.filter(x => (x.type === "strike" || x.type === "review")); b.innerHTML = L.length ? L.map(x => `<div class="mq" style="${x.seen ? "opacity:.6" : ""}">${who(x)} <small>· ${esc(x.source || "")} · ${ago(x.created_at)}</small><q>${esc(x.snippet || "")}</q><small>${x.type === "strike" ? (x.active ? "Blocked, strike given" : "Blocked, strike removed") : "It's up. Your call if it's hate or just how they talk."}</small><div class="ac" style="margin-top:10px">${x.type === "strike" ? (x.active ? mBtn("unstrike", "", x.id, "Remove strike") : "") : rm(x) + mBtn("warn", x.user_id, "", "Warn")}${mBtn("ban", x.user_id, "", "Ban", 1)}${x.seen ? "" : mBtn("seen", "", x.id, "Fine, clear it")}</div></div>`).join("") : no("All quiet", "Blocked slurs and borderline words show up here."); }
  if (mTab === 1) b.innerHTML = ML.reports.length ? ML.reports.map(x => `<div class="mq"><b>@${esc(x.username || "someone")}</b> <small>· reported by @${esc(x.by || "someone")} · ${ago(x.created_at)}</small><q>${x.body ? esc(x.body) : x.media_type === "story" ? "A story with no text" : x.att ? esc(attTxt(x.att)) : x.media_type ? "A " + esc(x.media_type) + ", no caption. Check it in the feed." : "Their profile"}</q>${x.att ? attHtml(x.att) : ""}<small>${esc(x.reason || "")}</small><div class="ac" style="margin-top:10px">${x.story_id ? `<button type="button" class="chip" data-mstory="${esc(x.story_id)}" data-uid="${esc(x.user_id)}">Watch it</button><button type="button" class="chip bad" data-mdel="${esc(x.story_id)}">Delete story</button>` : ""}${x.comment_id ? mBtn("del_comment", "", x.comment_id, "Delete comment", 1) : x.post_id ? mBtn("del_post", "", x.post_id, "Delete post", 1) : ""}${x.user_id ? mPun(x.user_id) : ""}${mBtn("close", "", x.id, "Close report")}</div></div>`).join("") : no("No open reports", "When someone hits Report it lands here.");
  if (mTab === 2) b.innerHTML = ML.people.length ? ML.people.map(x => `<div class="mq">${who(x)}<br><small>${esc({ timeout: "Timeout", suspended: "Suspended", banned: "Locked" }[x.status] || x.status)}${x.until ? " until " + esc(untilT(x.until)) : ""} · ${x.strikes} strike${x.strikes === 1 ? "" : "s"}${x.reason ? " · " + esc(x.reason) : ""}</small><div class="ac" style="margin-top:10px">${mBtn("clear", x.user_id, "", "Let them back in")}${x.status !== "banned" ? mBtn("ban", x.user_id, "", "Ban", 1) : ""}</div></div>`).join("") : no("Nobody's in trouble", "Timeouts, suspensions and bans show up here.");
  if (mTab === 3) drawSpend(b); }
const KINDN = { coach: "Coach message", plan: "Full plan", food: "Food photo", foodfix: "Typed food", scan: "Product scan", skin: "Skin check", meals: "Meal ideas", mealplan: "Meal plan", routine: "Routine help", journal: "Journal", checkin: "Weekly check-in", sleep: "Sleep times", business: "Business plan", voice: "Voice typing", sticker: "Sticker check", diag: "Test" };
const usd = n => { n = +n || 0; return n >= 1 ? "$" + n.toFixed(2) : n > 0 && n < .0001 ? "under 0.01¢" : (n * 100).toFixed(n >= .1 ? 0 : 2) + "¢"; };
async function drawSpend(b) { b.innerHTML = `<div class="skel sm"></div>`; const { data: s, error } = await sb.rpc("ai_spend"); if (mTab !== 3 || !b.isConnected) return; if (error) { b.innerHTML = `<p class="ferr">${esc(error.message)}</p>`; return; }
  b.innerHTML = `<div class="spend"><div><b>${usd(s.today)}</b><small>today</small></div><div><b>${usd(s.month)}</b><small>this month</small></div><div><b>${usd(s.total)}</b><small>all time</small></div></div>` + (s.kinds.length ? s.kinds.map(k => `<div class="mq spk"><span><b>${esc(KINDN[k.kind] || k.kind)}</b><small>${k.calls} time${k.calls === 1 ? "" : "s"} · ${usd(k.each)} each · ${(k.ms / 1000).toFixed(1)}s</small></span><b>${usd(k.usd)}</b></div>`).join("") + `<p class="mute small">This month, ${s.users} ${s.users === 1 ? "person" : "people"} used the AI. Worked out from list prices, so your bill can be slightly different.</p>` : `<div class="fe-empty"><b>Nothing spent yet</b><small>Every AI answer shows up here with its real cost.</small></div>`); }
async function sendReport(o) { const { error } = await sb.from("reports").insert(o); haptic(error ? "err" : "ok"); toast(error ? "Couldn't send that report." : "Reported. We'll take a look.", !!error); }
document.addEventListener("click", async e => { const T = e.target; if (T.closest("#stMod")) openMod(); if (T.closest("#crOpen")) { haptic(); openSheet(`<h3 style="margin-top:0">Community rules</h3>${RULES_H}`, null, 1); }
  const s = T.closest("#mSeg button"); if (s) { haptic(); mTab = [...s.parentElement.querySelectorAll("button")].indexOf(s); segTo($("mSeg"), mTab); drawMod(); }
  const a = T.closest("[data-ma]"); if (a) { if (a.dataset.ask && !a.dataset.sure) { a.dataset.sure = 1; a.dataset.l = a.textContent; a.textContent = "Tap again"; haptic("err"); setTimeout(() => { if (a.isConnected) { delete a.dataset.sure; a.textContent = a.dataset.l; } }, 3000); return; } a.disabled = true; const { error } = await sb.rpc("mod_act", { act: a.dataset.ma, uid: a.dataset.uid || null, ref: a.dataset.ref || null, note: null }); if (error) { haptic("err"); toast(error.message, 1); a.disabled = false; return; } haptic("ok"); toast("Done"); loadMod(); }
  const rc = T.closest("[data-rcm]"); if (rc) { if (!rc.dataset.sure) { rc.dataset.sure = 1; rc.textContent = "Tap again"; haptic("err"); return; } await sendReport({ comment_id: rc.dataset.rcm, user_id: rc.dataset.uid, reason: "reported a comment" }); rc.remove(); }
  const ru = T.closest("[data-rus]"); if (ru) { if (!ru.dataset.sure) { ru.dataset.sure = 1; ru.textContent = "Tap again to report"; haptic("err"); return; } await sendReport({ user_id: ru.dataset.rus, reason: "reported a profile" }); ru.remove(); } });


/* ---------- starter plan (used if the AI is unreachable) ---------- */
/* ================= v4: themes, streak, plan hub, workout player, challenges, packs, stories, tour ================= */
/* ---------- themes ---------- */
const THEMES = [["lab", "Lab", "#0c0d0c", "#141614", "#c6f432"], ["ember", "Ember", "#0f0b09", "#1a1310", "#ff7a3d"], ["ice", "Ice", "#080c0f", "#10171b", "#74dcff"], ["violet", "Violet", "#0c0a12", "#15121e", "#b69bff"], ["rose", "Rose", "#110a0d", "#1b1216", "#ff8db4"], ["mono", "Mono", "#0a0a0a", "#131313", "#ededea"], ["black", "Blackout", "#000000", "#0b0c0a", "#c6f432"], ["paper", "Paper", "#f3f3ec", "#ffffff", "#a4cf22"]];
const themeNow = () => { const t = document.documentElement.dataset.skin; return THEMES.some(x => x[0] === t) ? t : "lab"; };
function applyTheme(t) { const r = document.documentElement; if (t === "lab") delete r.dataset.skin; else r.dataset.skin = t; try { localStorage.setItem("gu_theme", t); } catch (e) {} const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = (THEMES.find(x => x[0] === t) || THEMES[0])[2]; }
applyTheme(themeNow());
function openThemes() { haptic(); const c = themeNow(); openSheet(`<h3 style="margin-top:0">Theme</h3><p class="mute small" style="margin-top:-6px">Tap one to try it. The whole app changes right away.</p><div class="thg">${THEMES.map(([k, n, bg, cd, ac]) => `<button type="button" class="thc${k === c ? " on" : ""}" data-theme="${k}" aria-pressed="${k === c}"><span class="thp" style="background:${bg}"><i style="background:${ac}"></i><em style="background:${cd}"></em><em style="background:${cd}"><u style="background:${ac}"></u></em></span><b>${n}</b></button>`).join("")}</div>`, null, 1); }
document.addEventListener("click", e => { if (e.target.closest("#stTheme")) { openThemes(); return; } const b = e.target.closest("[data-theme]"); if (!b) return; haptic("ok"); document.documentElement.classList.add("th-fade"); setTimeout(() => document.documentElement.classList.remove("th-fade"), 500); applyTheme(b.dataset.theme); document.querySelectorAll(".thc").forEach(x => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); }); });

/* ---------- streak: a past day keeps the checklist size it had that day, so editing your routine never breaks it ---------- */
const need = n => Math.max(1, Math.ceil(n * 0.8));
function lockedOn(k) { const r = D[k]; if (!r) return false; if (k !== today && r._n) return (r._d || 0) >= need(r._n); return N() > 0 && doneOf(k) >= LOCK(); }
function pctOn(k) { const r = D[k]; if (!r) return 0; if (k !== today && r._n) return Math.min(1, (r._d || 0) / r._n); return N() ? doneOf(k) / N() : 0; }
function stampDay(k) { if (N()) { D[k]._n = N(); D[k]._d = doneOf(k); } }
function freezeDays() { if (!N() || !U) return; const ch = Object.keys(D).filter(k => k < today && D[k] && !D[k]._n && doneOf(k) > 0); if (!ch.length) return; ch.forEach(stampDay); cache(); sb.from("days").upsert(ch.map(k => ({ user_id: U.id, day: k, data: D[k], updated_at: new Date().toISOString() }))).then(() => {}); }
const MILES = [3, 7, 14, 21, 30, 50, 75, 100, 150, 200, 365, 500, 1000];
const bestStreak = () => { const ks = Object.keys(D).filter(k => k <= today && lockedOn(k)).sort(); let b = 0, r = 0; ks.forEach((k, i) => { r = i && shift(ks[i - 1], 1) === k ? r + 1 : 1; b = Math.max(b, r); }); return Math.max(b, streak(), (SP && +SP.best_streak) || 0); };
function weekDots() { let h = ""; for (let i = 6; i >= 0; i--) { const k = shift(today, -i), on = lockedOn(k), p = pctOn(k); h += `<button type="button" class="sdot${on ? " on" : ""}${i ? "" : " nw"}" data-k7="${k}" aria-label="${k}, ${Math.round(p * 100)}%"><i style="--p:${Math.round(p * 100)}">${on ? '<svg viewBox="0 0 24 24"><path d="M5 13l4.5 4.5L19 7"/></svg>' : p ? Math.round(p * 100) : ""}</i><small>${kd(k).toLocaleDateString(undefined, { weekday: "short" }).slice(0, 2)}</small></button>`; } return `<div class="sdots">${h}</div>`; }
function streakLine() { const n = N(), d = doneOf(today), L = LOCK(); if (!n) return "Add things to your routine first. Your streak starts the day you finish most of them."; return lockedOn(today) ? `Today counts. You're at ${d} of ${n}.` : `Do ${L - d} more today and it counts. You're at ${d} of ${n}, you need ${L}.`; }
function streakCard() { const s = streak(), nx = MILES.find(m => m > s) || s + 100, pv = MILES.filter(m => m <= s).pop() || 0;
  return `<div class="card strk"><div class="strk-t"><div class="strk-n"><span class="flm${s ? "" : " off"}" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 2c1 4 6 6.500 6 12a6 6 0 0 1-12 0c0-2.500 1.200-4 2.400-5.200C9 11 10.500 11.500 11 11c1-1.500-.5-5 1-9z"/></svg></span><b>${s}</b><span>day<br>streak</span></div><button type="button" class="chip" data-streak>How it works</button></div><p class="strk-l">${streakLine()}</p>${weekDots()}<div class="strk-m"><i style="width:${Math.round((s - pv) / (nx - pv) * 100)}%"></i></div><div class="strk-f"><small>${nx - s} day${nx - s === 1 ? "" : "s"} to ${nx}</small><small>Best: ${bestStreak()}</small></div></div>`; }
function openStreak() { haptic(); const n = N(), L = LOCK();
  openSheet(`<h3 style="margin-top:0">How your streak counts</h3>${streakCard().replace('<button type="button" class="chip" data-streak>How it works</button>', "")}
    <ol class="steps-n strk-r"><li><b>Finish 80% of your checklist.</b> ${n ? `You have ${n} thing${n === 1 ? "" : "s"}, so that's ${L} of ${n}. You can skip ${n - L ? (n - L === 1 ? "one" : n - L) : "none"} and still be good.` : "Your checklist is empty right now, so nothing counts yet."}</li>
    <li><b>That day turns green and your streak goes up by 1.</b> ${n && n - L ? "You don't need a perfect day." : "With a short list that means all of it. Add more and you get some room."}</li>
    <li><b>Miss a day and it goes back to 0.</b> Your best streak stays saved.</li>
    <li><b>The day ends at 4 AM,</b> not midnight, so late nights still count.</li>
    <li><b>Forgot to tap something?</b> Go back to that day on Today and check it off. It counts.</li></ol>
    <p class="mute small">Changing your routine doesn't touch days you've already finished. Friends and circles see this same number.</p><button class="btn acc big" type="button" id="stkOk">Got it</button>`, null, 1); }
document.addEventListener("click", e => { if (e.target.closest("[data-streak],.streakchip")) { openStreak(); return; } if (e.target.closest("#stkOk")) { closeSheet(); return; } const k = e.target.closest("[data-k7]"); if (k) { haptic(); closeSheet(); if (VIEWS[cur] !== "today") goTab("today"); setSel(k.dataset.k7, -1); } });

/* ---------- plan hub ---------- */
const PI = { routine: '<path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 1.500-2M4 12l1 1 1.500-2M4 18l1 1 1.500-2"/>', train: '<path d="M3 10v4M6 7v10M18 7v10M21 10v4M6 12h12"/>', food: '<path d="M7 3v8a2 2 0 0 0 4 0V3M9 13v8M17 3c-2 1-3 4-3 7h3zm0 0v18"/>', skin: '<path d="M12 3s6.500 7 6.500 11.500a6.500 6.500 0 0 1-13 0C5.500 10 12 3 12 3z"/>', guides: '<path d="M12 6c-2-1.500-5-2-8-2v14c3 0 6 .5 8 2 2-1.500 5-2 8-2V4c-3 0-6 .5-8 2zM12 6v14"/>', shop: '<path d="M4 5h2l2 10h9l2-7H7"/><circle cx="9.500" cy="19" r="1.300"/><circle cx="16" cy="19" r="1.300"/>', products: '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M7 12h10"/>', hustle: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>', sched: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7v5l3 2"/>', moon: '<path d="M20 15A8 8 0 1 1 9 4a6.500 6.500 0 0 0 11 11z"/>', sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600L7 7M17 17l1.400 1.400M18.400 5.600L17 7M7 17l-1.400 1.400"/>', phone: '<rect x="7" y="3" width="10" height="18" rx="2.500"/><path d="M11 18h2"/>', cam: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="4"/>', leaf: '<path d="M5 19C5 9 12 5 20 5c0 8-4 15-12 14M5 19c2-4 5-7 9-9"/>', cash: '<rect x="3" y="6" width="18" height="12" rx="2.500"/><circle cx="12" cy="12" r="2.600"/>', run: '<circle cx="15" cy="5" r="2"/><path d="M7 21l3-5-2-3 3-5 4 3 3 1M10 16l4 1v4M5 11l3-3 3 0"/>', walk: '<circle cx="12" cy="5" r="2"/><path d="M9 21l2-6-2-3 1-4 3 1 3 3M11 15l3 2 1 4"/>', back: '<path d="M15 5l-7 7 7 7"/>', swap: '<path d="M4 8h13l-3-3M20 16H7l3 3"/>', play: '<path d="M7 5l12 7-12 7z"/>' };
const pic = (k, c) => `<svg class="ic ${c || ""}" viewBox="0 0 24 24">${PI[k] || ICONS[k] || PI.routine}</svg>`;
const SUBS = { routine: "Routine", train: "Training", skin: "Skin", guides: "Guides", shop: "Shopping list", sched: "Your day", food: "Food", products: "Products", hustle: "Hustle" };
let sub = null;
function planSeg(name) { sub = SUBS[name] ? name : null; $("planHub").hidden = !!sub; $("planSub").hidden = !sub; if (!sub) { drawHub(); return; }
  $("subT").textContent = SUBS[sub]; const pane = { food: "food", products: "prodPane", hustle: "hustlePane" }[sub] || "routine";
  PANES.forEach(p => { const el = $(p); el.hidden = p !== pane; if (p === pane) { el.classList.remove("pane-in"); void el.offsetWidth; el.classList.add("pane-in"); } }); $("skinCard").hidden = sub !== "skin";
  if (pane === "routine") drawSub(); if (sub === "food") drawFood(); if (sub === "products") drawProducts(); window.scrollTo(0, 0); }
const nameKey = s => String(s || "").trim().toLowerCase();
/* which workout is on which day (0 = Monday). Theirs if they set it, otherwise spread across the week */
const SPREAD = { 1: [2], 2: [0, 3], 3: [0, 2, 4], 4: [0, 1, 3, 4], 5: [0, 1, 2, 3, 4], 6: [0, 1, 2, 3, 4, 5], 7: [0, 1, 2, 3, 4, 5, 6] };
const wdOf = k => (kd(k).getDay() + 6) % 7;
function weekPlan() { const p = plan(), ws = (p.workouts || []).map(w => w.name).filter(Boolean), out = {}; if (!ws.length) return out; const mine = p.week; let i = 0;
  if (mine) { for (let d = 0; d < 7; d++) { const v = mine[d]; if (v && (ws.includes(v) || EXTRA[v])) out[d] = v; } return out; }
  (SPREAD[Math.max(1, Math.min(7, +((p.targets || {}).gym_days) || 3))]).forEach(d => { out[d] = ws[i++ % ws.length]; }); return out; }
const EXTRA = { Cardio: { name: "Cardio", focus: "20 to 40 min", exercises: [{ name: "Easy cardio", sets: "1 × 25 min", why: "Heart, lungs, mood", how: "Run, bike, swim or stairs. You should still be able to talk." }] }, Stretch: { name: "Stretch", focus: "10 to 15 min", exercises: [{ name: "Hip flexor stretch", sets: "2 × 45 sec each", why: "Hips", how: "Squeeze the back glute" }, { name: "Hamstring stretch", sets: "2 × 45 sec each", why: "Hamstrings", how: "Flat back, reach long" }, { name: "Doorway chest stretch", sets: "2 × 45 sec", why: "Chest, posture", how: "Elbows at shoulder height" }, { name: "Cat-cow", sets: "1 × 10", why: "Spine", how: "Slow, with your breath" }] }, Walk: { name: "Walk", focus: "30 min", exercises: [{ name: "Brisk walk", sets: "1 × 30 min", why: "Recovery, mood", how: "Phone down, steady pace" }] } };
const woOf = n => (plan().workouts || []).find(w => w.name === n) || EXTRA[n] || null;
function nextWo() { const w = weekPlan(); for (let i = day().gym && sel === today ? 1 : 0; i < 8; i++) { const k = shift(today, i), n = w[wdOf(k)]; if (n) return { n, i, k }; } return null; }
const dayN = i => i === 0 ? "Today" : i === 1 ? "Tomorrow" : kd(shift(today, i)).toLocaleDateString(undefined, { weekday: "long" });
function trainCard() { const wk = weekPlan(), wd = wdOf(today), ws = plan().workouts || []; if (!ws.length) return `<button type="button" class="card trn set" data-sec="training"><span class="trn-i">${pic("train")}</span><span><b>Set up your training</b><small>4 quick questions, then you get a week you can move around.</small></span>${chev}</button>`;
  const n = wk[wd], w = n && woOf(n), nx = nextWo(), done = !!(D[today] || {}).gym;
  return `<div class="card trn"><div class="kicker">This week</div><div class="wkr">${[0, 1, 2, 3, 4, 5, 6].map(d => { const k = shift(today, d - wd), g = (D[k] || {}).gym; return `<button type="button" class="wkd${d === wd ? " nw" : ""}${wk[d] ? " has" : ""}${g ? " ok" : ""}" data-wd="${d}"><small>${"MTWTFSS"[d]}</small><i>${g ? '<svg viewBox="0 0 24 24"><path d="M5 13l4.5 4.5L19 7"/></svg>' : wk[d] ? esc(wk[d].charAt(0).toUpperCase()) : ""}</i></button>`; }).join("")}</div>
    <div class="trn-b"><div><b>${done ? "Done for today" : w ? esc(w.name) : "Rest day"}</b><small>${done ? (nx ? "Next: " + esc(nx.n) + ", " + dayN(nx.i).toLowerCase() : "") : w ? esc(w.focus || "") + (w.focus ? " · " : "") + (w.exercises || []).length + " exercise" + ((w.exercises || []).length === 1 ? "" : "s") : nx ? "Next: " + esc(nx.n) + ", " + dayN(nx.i).toLowerCase() : "Tap a day to add something"}</small></div>${w && !done ? `<button type="button" class="btn acc sm" data-wo="${esc(n)}">${pic("play")}Start</button>` : `<button type="button" class="btn ghost sm" data-wopick>Train anyway</button>`}</div></div>`; }
function dayTrack() { const rows = schedMins(); if (!rows.length) return ""; const d = new Date(), m = d.getHours() * 60 + d.getMinutes(); let i = -1; rows.forEach((r, k) => { if (r.v <= m) i = k; });
  return `<div class="hub-h"><b>Your day</b><button type="button" class="linkbtn" data-sub="sched">See all</button></div><div class="dtrk hscroll" id="dtrk">${rows.map((r, k) => `<button type="button" class="dtk${k === i ? " nw" : ""}${k < i ? " past" : ""}" data-sub="sched"><small>${esc(r.time)}</small><span>${esc(r.text)}</span></button>`).join("")}</div>`; }
function hubTiles() { const p = plan(), hs = habits(), done = doneOf(today), F = totalsToday(), out = []; const T = (k, c, t, s, x) => out.push(`<button type="button" class="tile ${x || ""}" data-sub="${k}" style="--tc:${c}"><span class="ti">${pic(k)}</span><b>${t}</b><small>${s}</small></button>`);
  T("routine", "var(--acc)", "Routine", hs.length ? `${done} of ${hs.length} done today` : "Empty. Build yours");
  T("food", "#ffb054", "Food", F);
  T("train", "#ff7a5c", "Training", (p.workouts || []).length ? `${p.workouts.length} workouts` : "Not set up yet");
  T("skin", "#8fd6ae", "Skin", p.skincare ? `${(p.skincare.am || []).length} AM, ${(p.skincare.pm || []).length} PM steps` : knows("skin") ? "Scan or build a routine" : "Not set up yet");
  T("products", "#74c7ff", "Products", PR.length ? `${PR.length} scanned` : "Scan before you buy");
  T("hustle", "#c9a2ff", "Hustle", VN.length ? `${VN.length} plan${VN.length === 1 ? "" : "s"} going` : "Turn an idea into steps");
  if ((p.sections || []).length) T("guides", "#ffd166", "Guides", p.sections.map(x => x.title).slice(0, 2).join(", "));
  if ((p.shopping || []).length) { const g = p.shopping.filter(x => x.got).length; T("shop", "#ff9ec0", "Shopping", `${g} of ${p.shopping.length} got`); } return `<div class="tiles">${out.join("")}</div>`; }
function totalsToday() { try { const c = Math.round(sums(today).cal || 0), t = isMinor(P.answers) ? 0 : +(plan().targets || {}).calories || 0; return c ? c.toLocaleString() + (t ? " of " + t.toLocaleString() : "") + " cal" : "Log it or get ideas"; } catch (e) { return "Log it or get ideas"; } }
function drawHub() { const el = $("planHub"); if (!el || !P) return; const p = plan(), empty = !habits().length;
  el.innerHTML = `<div class="hub-top"><div><div class="kicker">${kd(today).toLocaleDateString(undefined, { weekday: "long" })}</div><h2>${esc(p.name || "Your plan")}</h2></div><button type="button" class="chip" id="hubEd">${PEN}Change it</button></div>
    ${empty ? `<div class="card hub-0"><b>Nothing here yet, and that's on purpose.</b><p class="mute small">Nobody else's plan gets copied to you. Build yours with the coach, or grab a pack below.</p><button class="btn acc" type="button" data-coachb>Build it with the coach</button></div>` : ""}
    ${trainCard()}${hubTiles()}${dayTrack()}
    <div class="hub-h"><b>Challenges</b><button type="button" class="linkbtn" data-chnew>+ New</button></div>${challHtml()}
    <div class="hub-h"><b>Add a pack</b><small class="mute">3 to 4 habits, pick what you want</small></div><div class="packs hscroll">${PACKS.map((k, i) => `<button type="button" class="pack" data-pack="${i}" style="--tc:${k.c}"><span class="pk-a">${pic(k.ic)}</span><b>${k.n}</b><small>${k.d}</small></button>`).join("")}</div>`;
  const nw = el.querySelector(".dtk.nw"), tr = $("dtrk"); if (nw && tr) tr.scrollLeft = Math.max(0, nw.offsetLeft - 18); }
/* what sits inside each tile */
function drawSub() { const p = plan(), el = $("routine"); let h = "";
  if (sub === "routine") h = routineHtml();
  if (sub === "sched") { const rows = schedMins(); h = rows.length ? `<div class="card">${edB("schedule")}<div class="tl2">${(() => { const d = new Date(), m = d.getHours() * 60 + d.getMinutes(); let i = -1; rows.forEach((r, k) => { if (r.v <= m) i = k; }); return rows.map((r, k) => `<div class="tl2r${k === i ? " nw" : ""}${k < i ? " past" : ""}"><b>${esc(r.time)}</b><i></i><span>${esc(r.text)}</span></div>`).join(""); })()}</div></div>` : `<div class="card hub-0"><b>No schedule yet</b><p class="mute small">Lay out your day so the app can tell you what's next.</p><button class="btn acc" type="button" data-ed="schedule">Make one</button></div>`; }
  if (sub === "train") { const ws = p.workouts || []; h = trainCard() + (ws.length ? `${p.training_style ? `<p class="mute small">${esc(p.training_style)}</p>` : ""}${ws.map((w, wi) => `<div class="card wo"><div class="wo-h"><div><b>${esc(w.name)}</b><small>${esc(w.focus || "")}</small></div><button type="button" class="btn acc sm" data-wo="${esc(w.name)}">${pic("play")}Start</button></div>${(w.exercises || []).map((x, xi) => { const l = lastSets(x.name); return `<div class="wox"><span><b>${esc(x.name)}</b><small>${esc(x.sets)}${l ? ` · last ${l}` : x.why ? " · " + esc(x.why) : ""}</small></span><button type="button" class="swp" data-swap="${wi}|${xi}" aria-label="Swap ${esc(x.name)}">${pic("swap")}</button></div>`; }).join("")}</div>`).join("")}${p.workout_notes ? `<p class="mute small">${esc(p.workout_notes)}</p>` : ""}<div class="sub-b">${edB("workouts")}<button type="button" class="chip" data-sec="training">Change my split</button></div>` : ""); }
  if (sub === "skin") h = p.skincare ? `<div class="card"><div class="wo-h"><div><b>Morning</b><small>${(p.skincare.am || []).length} steps</small></div><button type="button" class="btn acc sm" data-stepr="am">${pic("play")}Start</button></div>${O(p.skincare.am)}</div><div class="card"><div class="wo-h"><div><b>Night</b><small>${(p.skincare.pm || []).length} steps</small></div><button type="button" class="btn acc sm" data-stepr="pm">${pic("play")}Start</button></div>${O(p.skincare.pm)}</div>${p.skincare.notes ? `<p class="mute small">${esc(p.skincare.notes)}</p>` : ""}<div class="sub-b">${edB("skincare")}</div>` : knows("skin") ? "" : `<div class="card hub-0"><b>No skin routine yet</b><p class="mute small">Answer a few questions about your skin, or scan your face for a routine.</p><button class="btn acc" type="button" data-sec="skin">Set it up</button></div>`;
  if (sub === "guides") h = (p.sections || []).map((s, i) => ACC(s.title, s.subtitle, L(s.bullets), "s" + i)).join("") || `<p class="mute">No guides yet.</p>`;
  if (sub === "shop") h = `<div class="card">${(p.shopping || []).map((i, k) => `<button type="button" class="shp${i.got ? " ok" : ""}" data-shp="${k}" aria-pressed="${!!i.got}"><span class="box">${check}</span><span><b>${esc(i.item)}</b><small>${esc(i.why)}</small></span><em>${esc(i.price)}</em></button>`).join("") || `<p class="mute">Nothing to buy.</p>`}</div>`;
  el.innerHTML = h; }
function drawPlan() { drawSkinCard(); drawMenu(); if (sub) { if (!$("routine").hidden) drawSub(); $("skinCard").hidden = sub !== "skin"; } else drawHub(); }
function openWd(d) { haptic(); const wk = weekPlan(), cur_ = wk[d] || "", nm = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][d], o = (v, t, s) => `<button type="button" class="wopt${v === cur_ ? " on" : ""}" data-wset="${d}|${esc(v)}"><b>${esc(t)}</b><small>${esc(s || "")}</small></button>`;
  openSheet(`<h3 style="margin-top:0">${nm}</h3><p class="mute small" style="margin-top:-6px">What do you want on this day? It repeats every week.</p>${(plan().workouts || []).map(w => o(w.name, w.name, w.focus)).join("")}${Object.values(EXTRA).map(w => o(w.name, w.name, w.focus)).join("")}${o("", "Rest", "Nothing planned")}`, null, 1); }
function openHubEd() { haptic(); openSheet(`<h3 style="margin-top:0">Change your plan</h3><p class="mute small" style="margin-top:-6px">This plan is only on your account. Nobody else gets it or sees it.</p><div class="set-g"><button class="set-row" type="button" data-coachb><span>Talk it through with the coach<small>It asks, you pick what goes in</small></span>${chev}</button><button class="set-row" type="button" id="rebuild"><span>Change my answers<small>Goals, sleep, training, food, money, skin</small></span>${chev}</button><button class="set-row" type="button" data-sub="routine"><span>Edit it by hand<small>${habits().length} things in your routine</small></span>${chev}</button><button class="set-row danger" type="button" id="plWipe"><span>Empty my plan and start over<small>Keeps your streak, journal, photos and friends</small></span></button></div>`); }
document.addEventListener("click", e => { const T = e.target;
  if (T.closest("#subBack")) { haptic(); planSeg(null); return; }
  const s = T.closest("[data-sub]"); if (s) { haptic(); closeSheet(); planSeg(s.dataset.sub); return; }
  if (T.closest("#hubEd")) { openHubEd(); return; }
  const w = T.closest("[data-wd]"); if (w) { openWd(+w.dataset.wd); return; }
  const ws = T.closest("[data-wset]"); if (ws) { const [d, v] = [ws.dataset.wset.split("|")[0], ws.dataset.wset.split("|").slice(1).join("|")]; const k = weekPlan(); if (v) k[d] = v; else delete k[d]; setPlan({ week: k }); haptic("ok"); closeSheet(); return; }
  const sh = T.closest("[data-shp]"); if (sh) { const l = plan().shopping.slice(), i = +sh.dataset.shp; l[i] = Object.assign({}, l[i], { got: !l[i].got }); haptic(l[i].got ? "ok" : undefined); setPlan({ shopping: l }); return; }
  const pw = T.closest("#plWipe"); if (pw) { if (!pw.dataset.sure) { pw.dataset.sure = 1; haptic("err"); pw.querySelector("span").firstChild.textContent = "Tap again to empty it"; return; } freezeDays(); const keep = keepOnRebuild(P.plan); P.plan = Object.assign(BLANK(), keep.skin_scans ? { skin_scans: keep.skin_scans } : {}); P.answers = Object.assign({}, P.answers, { done: ["body"] }); saveProfile(); closeSheet(); sub = null; drawAll(); planSeg(null); toast("Your plan is empty. Build it how you want."); return; } });

/* ---------- challenges ---------- */
const CHAL = [["No soda or energy drinks", 7, "cup"], ["Phone out of the bedroom", 7, "phone"], ["10,000 steps", 7, "walk"], ["No fast food", 14, "food"], ["Read 10 pages", 14, "guides"], ["Up on the first alarm", 14, "sun"], ["No social media before noon", 7, "phone"], ["Don't buy anything you don't need", 14, "cash"], ["Post something every day", 14, "cam"], ["Stretch 10 minutes", 21, "leaf"], ["Journal every night", 21, "guides"], ["Work on your thing 1 hour", 30, "hustle"]];
const chals = () => (plan().chal || []);
function challHtml() { const l = chals(); if (!l.length) return `<div class="chs hscroll">${CHAL.slice(0, 7).map((c, i) => `<button type="button" class="chs-i" data-chadd="${i}">${pic(c[2])}<b>${c[0]}</b><small>${c[1]} days</small></button>`).join("")}</div>`;
  return l.map(c => { const n = Math.min(c.days, Math.round((kd(today) - kd(c.start)) / 864e5) + 1), hit = new Set(c.hits || []), over = n >= c.days && (hit.has(today) || shift(c.start, c.days - 1) < today); return `<div class="card chl"><div class="wo-h"><div><b>${esc(c.t)}</b><small>${over ? `Finished: ${hit.size} of ${c.days} days` : `Day ${n} of ${c.days} · ${hit.size} done`}</small></div><button type="button" class="cl-del" data-chx="${esc(c.id)}" aria-label="Remove challenge">${IC.x}</button></div><div class="chd" style="--n:${c.days > 21 ? 10 : 7}">${Array.from({ length: c.days }, (_, i) => { const k = shift(c.start, i); return `<i class="${hit.has(k) ? "on" : k < today ? "no" : k === today ? "nw" : ""}"></i>`; }).join("")}</div>${over ? "" : `<button type="button" class="btn ${hit.has(today) ? "ghost" : "acc"} sm" data-chhit="${esc(c.id)}">${hit.has(today) ? "Done today. Undo" : "I did it today"}</button>`}</div>`; }).join(""); }
function openChNew() { haptic(); openSheet(`<h3 style="margin-top:0">Start a challenge</h3><label class="field"><span>Make your own</span><input id="chT" maxlength="60" placeholder="e.g. No sugar"></label><div class="seg" id="chD" style="--n:4"><i></i>${[7, 14, 21, 30].map(d => `<button type="button">${d} days</button>`).join("")}</div><button class="btn acc big" type="button" id="chGo">Start it today</button><p class="set-lbl">Or pick one</p>${CHAL.map((c, i) => `<button type="button" class="wopt" data-chadd="${i}">${pic(c[2])}<b>${c[0]}</b><small>${c[1]} days</small></button>`).join("")}`, () => segTo($("chD"), 0), 1); }
function addChal(t, days) { if (chals().length >= 4) { toast("4 at a time is plenty. Finish or remove one first.", 1); return; } setPlan({ chal: [...chals(), { id: "h" + Date.now().toString(36), t, days, start: today, hits: [] }] }); closeSheet(); haptic("ok"); toast("Started. Day 1 is today."); }
document.addEventListener("click", e => { const T = e.target; if (T.closest("[data-chnew]")) { openChNew(); return; }
  const a = T.closest("[data-chadd]"); if (a) { const c = CHAL[+a.dataset.chadd]; addChal(c[0], c[1]); return; }
  const d = T.closest("#chD button"); if (d) { haptic(); segTo($("chD"), [...d.parentElement.querySelectorAll("button")].indexOf(d)); return; }
  if (T.closest("#chGo")) { const t = $("chT").value.trim(); if (!t) { haptic("err"); toast("Name it first.", 1); $("chT").focus(); return; } addChal(t, [7, 14, 21, 30][[...$("chD").querySelectorAll("button")].findIndex(b => b.classList.contains("on"))] || 7); return; }
  const h = T.closest("[data-chhit]"); if (h) { let full = false; setPlan({ chal: chals().map(c => { if (c.id !== h.dataset.chhit) return c; const s = new Set(c.hits || []); if (s.has(today)) s.delete(today); else { s.add(today); full = s.size === c.days; } return Object.assign({}, c, { hits: [...s] }); }) }); haptic("ok"); if (full) { confetti(); toast("Every single day. That's a clean sweep."); } return; }
  const x = T.closest("[data-chx]"); if (x) { if (!x.dataset.sure) { x.dataset.sure = 1; x.classList.add("sure"); haptic("err"); toast("Tap the X again to remove it."); return; } setPlan({ chal: chals().filter(c => c.id !== x.dataset.chx) }); haptic(); } });

/* ---------- packs: ready-made sets of habits. Nothing goes in until they pick it ---------- */
const PACKS = [
  { n: "Early riser", d: "Win the morning first", ic: "sun", c: "#ffb054", l: [["Up on the first alarm", "Morning", "Phone across the room so you have to stand up"], ["Water and daylight in 10 min", "Morning", "Big glass, then blinds open or step outside"], ["No phone for 30 min", "Morning", "Wash up and eat first"], ["Lay out tomorrow", "Night", "Clothes, bag and first task ready"]] },
  { n: "Sleep reset", d: "Fall asleep faster", ic: "moon", c: "#b69bff", l: [["Last caffeine before 1 PM", "Day", "It hangs around for hours"], ["Phone charging outside the bed", "Night", "One hour before lights out"], ["Same lights out every night", "Night", "Weekends too, within 30 minutes"], ["Room cool and dark", "Night", "Fan on, curtains closed"]] },
  { n: "Build muscle", d: "Lift, eat, recover", ic: "train", c: "#ff7a5c", l: [["Train or do planned rest", "Day", "Follow the week on your Plan page"], ["Protein at every meal", "Day", "Palm-sized portion or more"], ["Write down my lifts", "Day", "Use the workout player so it remembers"], ["Pack food for tomorrow", "Night", "One meal and one snack ready to go"]] },
  { n: "Clear skin", d: "Simple and daily", ic: "skin", c: "#8fd6ae", l: [["Wash face and moisturize", "Morning", "Gentle cleanser, light moisturizer"], ["SPF 30+", "Morning", "Even when it's cloudy"], ["Wash the day off", "Night", "Cleanse, then moisturize"], ["Hands off my face", "Day", "No picking, clean phone screen"]] },
  { n: "Study mode", d: "Grades without cramming", ic: "guides", c: "#74c7ff", l: [["2 focus blocks, 45 min each", "Day", "Phone in another room"], ["Review today's notes", "Day", "10 minutes, same day as class"], ["Check what's due this week", "Morning", "Pick the one that matters most"], ["Start one thing early", "Day", "Even just the first question"]] },
  { n: "Money reset", d: "Know where it goes", ic: "cash", c: "#9be37a", l: [["Log what I spent", "Night", "2 minutes, every purchase"], ["Wait 24 hours to buy", "Day", "Put it on a list first"], ["Food from home", "Day", "At least one meal I'd usually buy"], ["Move something to savings", "Day", "Even a dollar keeps the habit"]] },
  { n: "Phone detox", d: "Get hours back", ic: "phone", c: "#ff9ec0", l: [["Under 3 hours of screen time", "Night", "Check the number before bed"], ["No scrolling before noon", "Morning", "Messages are fine, feeds aren't"], ["One hour with phone away", "Day", "Different room, timer on"]] },
  { n: "Creator", d: "Post and get better", ic: "cam", c: "#ffd166", l: [["Post one thing", "Day", "Done beats perfect"], ["Film before noon", "Morning", "Best light, fresh head"], ["Write 3 hooks", "Night", "First line of tomorrow's video"], ["Reply for 15 min", "Day", "Comments on yours and others"]] },
  { n: "Side hustle", d: "An hour a day on yours", ic: "hustle", c: "#c9a2ff", l: [["1 hour on my thing", "Day", "Before anything fun"], ["Talk to one customer", "Day", "Message, call or ask in person"], ["Write tomorrow's one task", "Night", "The one that moves it forward"]] },
  { n: "Stand taller", d: "Posture and mobility", ic: "leaf", c: "#7fe0c8", l: [["Wall angels, 2 sets of 10", "Morning", "Low back flat on the wall"], ["Stand up every hour", "Day", "Walk for a minute"], ["10 min stretch", "Night", "Hips, chest and hamstrings"]] },
  { n: "Calm head", d: "Less noise, more sleep", ic: "moon", c: "#a8c0ff", l: [["5 slow breaths", "Morning", "In for 4, out for 6"], ["10 min walk, no phone", "Day", "Outside if you can"], ["Write one page", "Night", "Whatever's on your mind"]] },
  { n: "Runner", d: "Build your base", ic: "run", c: "#ff8f70", l: [["Run or walk day", "Day", "Easy pace, you can still talk"], ["Water before coffee", "Morning", "One big glass"], ["Calves and hips, 5 min", "Night", "Slow holds, no bouncing"]] }];
function openPack(i) { haptic(); const k = PACKS[i], have = habits().map(h => nameKey(h.text)); openSheet(`<div class="pk-h" style="--tc:${k.c}">${pic(k.ic)}</div><h3>${k.n}</h3><p class="mute small" style="margin-top:-4px">Tap off anything you don't want.</p>${k.l.map((x, j) => { const h = have.includes(nameKey(x[0])); return `<button type="button" class="pki${h ? " had" : " on"}" data-pki="${j}" ${h ? "disabled" : ""}><span class="box">${check}</span><span><b>${x[0]}</b><small>${h ? "Already in your routine" : x[1] + " · " + x[2]}</small></span></button>`; }).join("")}<button class="btn acc big" type="button" id="pkGo" data-i="${i}" style="margin-top:14px">Add to my routine</button>`, null, 1); }
document.addEventListener("click", e => { const p = e.target.closest("[data-pack]"); if (p) { openPack(+p.dataset.pack); return; } const k = e.target.closest("[data-pki]"); if (k) { haptic(); k.classList.toggle("on"); return; }
  const g = e.target.closest("#pkGo"); if (g) { const k = PACKS[+g.dataset.i], l = [...$("sheetBody").querySelectorAll(".pki.on")].map(b => k.l[+b.dataset.pki]); if (!l.length) { toast("Pick at least one.", 1); return; } freezeDays(); redoRoutine(byGroup([...habits(), ...l.map((x, j) => ({ id: "k" + Date.now().toString(36) + j, group: x[1], text: x[0], note: x[2] }))])); closeSheet(); haptic("ok"); toast(`Added ${l.length} to your routine`); } });

/* ---------- workout player ---------- */
const MOVES = { chest: [["Bench press", "Feet planted, bar to mid-chest"], ["Dumbbell bench press", "Lower slow, press up and in"], ["Incline dumbbell press", "Bench at 30 degrees"], ["Machine chest press", "Handles at mid-chest"], ["Push-ups", "Body straight, elbows at 45°"], ["Cable fly", "Soft elbows, squeeze"]], back: [["Lat pulldown", "Elbows to your pockets"], ["Pull-ups (assisted OK)", "Chest to the bar"], ["Seated cable row", "Chest up, squeeze"], ["One-arm dumbbell row", "Flat back, pull to the hip"], ["Table or band rows", "Pull your chest to it"]], legs: [["Back squat", "Knees track over toes"], ["Leg press", "Don't lock your knees"], ["Goblet squat", "Chest up, sit between your hips"], ["Bulgarian split squat", "Front heel stays down"], ["Bodyweight squats", "Sit back, chest up"], ["Walking lunges", "Long steps, upright"]], hams: [["Romanian deadlift", "Hips back, flat back"], ["Leg curl", "Slow on the way down"], ["Hip thrust", "Pause at the top"], ["Glute bridges", "Squeeze for a second"]], shoulders: [["Dumbbell shoulder press", "Don't arch your back"], ["Lateral raises", "Lead with your elbows"], ["Pike push-ups", "Hips high"], ["Machine shoulder press", "Back flat on the pad"]], arms: [["Dumbbell curls", "No swinging"], ["Hammer curls", "Thumbs up"], ["Triceps pushdown", "Elbows pinned"], ["Bench dips", "Shoulders down"]], core: [["Plank", "Squeeze glutes"], ["Hanging knee raises", "No swinging"], ["Dead bug", "Low back flat"], ["Side plank", "Hips high"], ["Cable crunch", "Round down, slow"]], calves: [["Standing calf raise", "Full stretch"], ["Seated calf raise", "Pause at the top"]], cardio: [["Easy run", "You should be able to talk"], ["Bike", "Steady effort"], ["Incline walk", "Don't hold the rails"], ["Jump rope", "Light on your feet"], ["Stairs", "Whole foot on the step"], ["Row machine", "Legs, then back, then arms"]], stretch: [["Hip flexor stretch", "Squeeze the back glute"], ["Hamstring stretch", "Flat back"], ["Cat-cow", "With your breath"], ["Doorway chest stretch", "Elbows at shoulder height"], ["World's greatest stretch", "Reach to the ceiling"]] };
const muscleOf = n => { n = nameKey(n); return /stretch|cat-cow|angels|mobility/.test(n) ? "stretch" : /run|walk(?!ing)|bike|cardio|rope|stair|swim|stride/.test(n) ? "cardio" : /calf|calves/.test(n) ? "calves" : /curl(?!.*leg)|tricep|dip|pushdown/.test(n) && !/leg/.test(n) ? "arms" : /shoulder|lateral|pike|overhead/.test(n) ? "shoulders" : /plank|crunch|knee raise|core|hollow|bug|ab /.test(n) ? "core" : /deadlift|ham|glute|hip thrust|leg curl/.test(n) ? "hams" : /squat|leg|lunge/.test(n) ? "legs" : /row|pull|lat |back/.test(n) ? "back" : "chest"; };
const setsOf = s => { const m = String(s || "").match(/(\d+)\s*[×x]\s*(.+)/); return m ? { n: Math.min(8, +m[1]), r: m[2].trim() } : { n: 1, r: String(s || "") }; };
const timed = r => /sec|min/.test(r), secsOf = r => { const m = String(r).match(/(\d+)(?:\s*[–-]\s*(\d+))?\s*(sec|min)/); return m ? +m[1] * (m[3] === "min" ? 60 : 1) : 0; };
function lastLog(n) { const k = Object.keys(D).filter(x => D[x] && D[x].wo && x <= today).sort().reverse(); for (const d of k) { const x = (D[d].wo.log || []).find(l => nameKey(l.e) === nameKey(n)); if (x && x.s && x.s.length) return x.s; } return null; }
const lastSets = n => { const s = lastLog(n); return s ? esc(s.map(x => (x[0] ? x[0] + "×" : "") + (x[1] || "")).slice(0, 4).join(", ")) : ""; };
let WO = null, woT = null;
const woKey = () => "gu_wo_" + (U ? U.id : "x"), woSave = () => { try { if (WO) localStorage.setItem(woKey(), JSON.stringify(WO)); else localStorage.removeItem(woKey()); } catch (e) {} };
function startWo(name) { const w = woOf(name); if (!w || !(w.exercises || []).length) { toast("That workout has no exercises yet.", 1); return; } haptic("ok"); closeSheet(); const old = store.get(woKey(), null);
  WO = old && old.name === name && old.day === today ? old : { name, day: today, t0: Date.now(), i: 0, ex: w.exercises.map(x => { const s = setsOf(x.sets), l = lastLog(x.name) || []; return { e: x.name, how: x.how || "", why: x.why || "", r: s.r, s: Array.from({ length: s.n }, (_, j) => ({ w: (l[j] || l[l.length - 1] || [""])[0] || "", r: timed(s.r) ? "" : (l[j] || l[l.length - 1] || [0, ""])[1] || "", ok: false })) }; }), rest: 0 }; woSave(); document.body.classList.add("wo-on"); drawWo(); clearInterval(woT); woT = setInterval(woTick, 250); }
function woTick() { if (!WO) return; const e = $("woClk"); if (e) { const s = Math.floor((Date.now() - WO.t0) / 1000); e.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); }
  const r = $("woRest"); if (!r) return; if (WO.rest && WO.rest > Date.now()) { const l = Math.ceil((WO.rest - Date.now()) / 1000); r.hidden = false; $("woRl").textContent = Math.floor(l / 60) + ":" + String(l % 60).padStart(2, "0"); $("woRb").style.width = Math.min(100, (WO.rest - Date.now()) / WO.rl * 100) + "%"; } else if (WO.rest) { WO.rest = 0; r.hidden = true; haptic("ok"); woSave(); if (WO.go) { const g = WO.go; WO.go = null; tickSet(g[0], g[1], 1); } } else r.hidden = true; }
function drawWo() { const o = $("woOv"); o.hidden = false; const x = WO.ex[WO.i], all = WO.ex.reduce((a, y) => a + y.s.length, 0), dn = WO.ex.reduce((a, y) => a + y.s.filter(s => s.ok).length, 0), T = timed(x.r), l = lastSets(x.e);
  o.innerHTML = `<div class="wo-top"><button type="button" class="ob-back" id="woX" aria-label="Close">${IC.x}</button><div class="wo-pb"><i style="width:${Math.round(dn / all * 100)}%"></i></div><b id="woClk">0:00</b></div>
    <div class="wo-dots">${WO.ex.map((y, i) => `<button type="button" data-woi="${i}" class="${i === WO.i ? "on" : ""}${y.s.every(s => s.ok) ? " ok" : ""}" aria-label="${esc(y.e)}"></button>`).join("")}</div>
    <div class="wo-b"><div class="kicker">${esc(WO.name)} · ${WO.i + 1} of ${WO.ex.length}</div><h2>${esc(x.e)}</h2><p class="mute">${esc(x.r)}${x.why ? " · " + esc(x.why) : ""}</p>${x.how ? `<p class="wo-how">${esc(x.how)}</p>` : ""}${l ? `<p class="wo-last">Last time: ${l}</p>` : ""}
      <div class="wo-s">${x.s.map((s, j) => `<div class="wor${s.ok ? " ok" : ""}"><em>${j + 1}</em>${T ? `<span class="wo-tm">${esc(x.r)}</span><button type="button" class="chip" data-wot="${j}">${pic("play")}Timer</button>` : `<label><input inputmode="decimal" type="number" data-wow="${j}" value="${esc(s.w)}" placeholder="0"><small>lb</small></label><label><input inputmode="numeric" type="number" data-wor="${j}" value="${esc(s.r)}" placeholder="${esc((x.r.match(/\d+/) || [""])[0])}"><small>reps</small></label>`}<button type="button" class="wok" data-wok="${j}" aria-pressed="${s.ok}" aria-label="Set ${j + 1} done">${check}</button></div>`).join("")}</div>
      <div class="wo-a"><button type="button" class="chip" id="woAdd">+ Set</button><button type="button" class="chip" id="woSwap">${pic("swap")}Swap exercise</button></div></div>
    <div class="wo-rest" id="woRest" hidden><i id="woRb"></i><span>${WO.go ? "Go" : "Rest"}</span><b id="woRl"></b><button type="button" class="chip" data-rst="15">+15s</button><button type="button" class="chip" data-rst="0">Skip</button></div>
    <div class="wo-f"><button type="button" class="btn ghost" id="woPrev" ${WO.i ? "" : "disabled"}>Back</button>${WO.i === WO.ex.length - 1 ? `<button type="button" class="btn acc" id="woEnd">Finish</button>` : `<button type="button" class="btn acc" id="woNext">Next</button>`}</div>`; woTick(); }
function tickSet(i, j, force) { const s = WO.ex[i].s[j]; s.ok = force ? true : !s.ok; const x = WO.ex[i]; if (s.ok) { haptic("ok"); if (!s.r && !timed(x.r)) s.r = (x.r.match(/\d+/) || [""])[0]; const last = i === WO.ex.length - 1 && x.s.every(y => y.ok); const n = x.s[j + 1]; if (n && !n.ok) { if (!n.w) n.w = s.w; } if (!last && muscleOf(x.e) !== "stretch") { WO.rl = (timed(x.r) ? 30 : 90) * 1000; WO.rest = Date.now() + WO.rl; } if (x.s.every(y => y.ok) && !last) setTimeout(() => { if (WO && WO.i === i) { WO.i++; woSave(); drawWo(); } }, 450); } woSave(); if (WO.i === i) drawWo(); }
function endWo() { const dn = WO.ex.map(x => ({ e: x.e, s: x.s.filter(s => s.ok).map(s => [+s.w || 0, timed(x.r) ? x.r : +s.r || 0]) })).filter(x => x.s.length); if (!dn.length) { haptic("err"); toast("Check off at least one set first.", 1); return; }
  const min = Math.max(1, Math.round((Date.now() - WO.t0) / 60000)), sets = dn.reduce((a, x) => a + x.s.length, 0), vol = Math.round(dn.reduce((a, x) => a + x.s.reduce((b, s) => b + s[0] * (+s[1] || 0), 0), 0)), k = WO.day, d = D[k] = D[k] || {}; d.gym = true; d.wo = { n: WO.name, min: Math.min(min, 300), sets, vol, log: dn }; habits().filter(y => y.id === "train" || /^(train|gym|lift|workout)\b/i.test(y.text)).forEach(y => { d[y.id] = true; }); saveDay(k); const nm = WO.name; WO = null; woSave(); clearInterval(woT); drawList(); drawRing(false); drawPlan(); haptic("ok"); confetti();
  $("woOv").innerHTML = `<div class="wo-done"><span class="wo-ck">${check}</span><h2>${esc(nm)} done</h2><div class="prof-n"><div><b>${min}</b><small>min</small></div><div><b>${sets}</b><small>sets</small></div><div><b>${vol ? vol.toLocaleString() : "-"}</b><small>lb moved</small></div></div><p class="mute small">Saved. Next time it shows what you lifted today.</p><button type="button" class="btn acc big" id="woOk">Done</button>${SP ? `<button type="button" class="btn text" id="woShare">Share it to your story</button>` : ""}</div>`; }
const woClose = () => { document.body.classList.remove("wo-on"); $("woOv").hidden = true; clearInterval(woT); };
let SWP = null;
function openSwap(name, cb) { haptic(); SWP = cb; const m = muscleOf(name); openSheet(`<h3 style="margin-top:0">Swap ${esc(name)}</h3><p class="mute small" style="margin-top:-6px">Same muscles, different move.</p>${MOVES[m].filter(x => nameKey(x[0]) !== nameKey(name)).map(x => `<button type="button" class="wopt" data-sw="${esc(x[0])}" data-h="${esc(x[1])}"><b>${esc(x[0])}</b><small>${esc(x[1])}</small></button>`).join("")}<label class="field"><span>Or type your own</span><input id="swT" maxlength="50" placeholder="Exercise name"></label><button class="btn ghost" type="button" id="swGo">Use mine</button>`, null, 1); }
/* simple step-by-step for skincare */
let ST = null;
function startSteps(k) { const s = (plan().skincare || {})[k] || []; if (!s.length) return; haptic("ok"); ST = { k, i: 0, l: s }; document.body.classList.add("wo-on"); drawSteps(); }
function drawSteps() { const o = $("woOv"); o.hidden = false; const n = ST.l.length; o.innerHTML = `<div class="wo-top"><button type="button" class="ob-back" id="stX" aria-label="Close">${IC.x}</button><div class="wo-pb"><i style="width:${Math.round(ST.i / n * 100)}%"></i></div><b>${ST.i + 1}/${n}</b></div><div class="wo-b stp"><span class="stp-i">${pic(ST.k === "am" ? "sun" : "moon")}</span><div class="kicker">${ST.k === "am" ? "Morning" : "Night"} skin</div><h2>${esc(ST.l[ST.i])}</h2>${ST.l[ST.i + 1] ? `<p class="mute">Then: ${esc(ST.l[ST.i + 1])}</p>` : ""}</div><div class="wo-f"><button type="button" class="btn ghost" id="stB" ${ST.i ? "" : "disabled"}>Back</button><button type="button" class="btn acc" id="stN">${ST.i === n - 1 ? "Done" : "Next"}</button></div>`; }
document.addEventListener("click", e => { const T = e.target;
  const w = T.closest("[data-wo]"); if (w) { startWo(w.dataset.wo); return; }
  if (T.closest("[data-wopick]")) { haptic(); openSheet(`<h3 style="margin-top:0">Pick a workout</h3>${[...(plan().workouts || []), ...Object.values(EXTRA)].map(x => `<button type="button" class="wopt" data-wo="${esc(x.name)}"><b>${esc(x.name)}</b><small>${esc(x.focus || "")}</small></button>`).join("")}`, null, 1); return; }
  const sp = T.closest("[data-swap]"); if (sp) { const [wi, xi] = sp.dataset.swap.split("|").map(Number); openSwap(plan().workouts[wi].exercises[xi].name, (n, h) => { const ws = plan().workouts.map((a, i) => i !== wi ? a : Object.assign({}, a, { exercises: a.exercises.map((x, j) => j !== xi ? x : Object.assign({}, x, { name: n, how: h || "", why: x.why })) })); setPlan({ workouts: ws }); }); return; }
  const sw = T.closest("[data-sw]"); if (sw && SWP) { SWP(sw.dataset.sw, sw.dataset.h); closeSheet(); haptic("ok"); return; }
  if (T.closest("#swGo") && SWP) { const v = $("swT").value.trim(); if (!v) { $("swT").focus(); return; } SWP(v, ""); closeSheet(); haptic("ok"); return; }
  const sr = T.closest("[data-stepr]"); if (sr) { startSteps(sr.dataset.stepr); return; }
  if (T.closest("#stX")) { ST = null; woClose(); return; } if (T.closest("#stB")) { haptic(); ST.i--; drawSteps(); return; }
  if (T.closest("#stN")) { haptic(); if (ST.i < ST.l.length - 1) { ST.i++; drawSteps(); } else { const g = ST.k === "am" ? "Morning" : "Night", h = habits().find(x => x.id === ST.k || (x.group === g && /skin|face|spf|cleans/i.test(x.text))); if (h) { (D[today] = D[today] || {})[h.id] = true; saveDay(today); drawList(); drawRing(false); } ST = null; woClose(); haptic("ok"); confetti(); toast(h ? "Skin done, and it's checked off on Today." : "Skin done."); drawPlan(); } return; }
  if (T.closest("#woOk")) { woClose(); return; } if (T.closest("#woShare")) { woClose(); openStoryEditor({ kind: "day" }); return; }
  if (!WO || !T.closest("#woOv")) return;
  if (T.closest("#woX")) { haptic(); woClose(); toast("Paused. Tap Start to pick it back up."); return; }
  const di = T.closest("[data-woi]"); if (di) { haptic(); WO.i = +di.dataset.woi; woSave(); drawWo(); return; }
  const ok = T.closest("[data-wok]"); if (ok) { tickSet(WO.i, +ok.dataset.wok); return; }
  const tm = T.closest("[data-wot]"); if (tm) { haptic(); const x = WO.ex[WO.i]; WO.rl = secsOf(x.r) * 1000 || 30000; WO.rest = Date.now() + WO.rl; WO.go = [WO.i, +tm.dataset.wot]; drawWo(); return; }
  const rs = T.closest("[data-rst]"); if (rs) { haptic(); if (+rs.dataset.rst) { WO.rest += 15000; WO.rl += 15000; } else { WO.rest = 0; WO.go = null; $("woRest").hidden = true; } return; }
  if (T.closest("#woAdd")) { haptic(); const s = WO.ex[WO.i].s; if (s.length < 10) s.push({ w: (s[s.length - 1] || {}).w || "", r: "", ok: false }); woSave(); drawWo(); return; }
  if (T.closest("#woSwap")) { const i = WO.i; openSwap(WO.ex[i].e, (n, h) => { WO.ex[i].e = n; WO.ex[i].how = h || ""; woSave(); drawWo(); }); return; }
  if (T.closest("#woPrev")) { haptic(); WO.i--; woSave(); drawWo(); return; } if (T.closest("#woNext")) { haptic(); WO.i++; woSave(); drawWo(); return; } if (T.closest("#woEnd")) endWo(); });
document.addEventListener("input", e => { if (!WO) return; const w = e.target.dataset && e.target.dataset.wow, r = e.target.dataset && e.target.dataset.wor; if (w != null) { WO.ex[WO.i].s[+w].w = e.target.value; woSave(); } if (r != null) { WO.ex[WO.i].s[+r].r = e.target.value; woSave(); } });

/* ================= v5: home, levels, quests, badges ================= */
let hTab = "day", grpSel = null, SPOTS = [], DMN = 0;
const XP_L = l => 75 * (l - 1) * l; // total XP you need to be at level l
const lvlOf = x => { let l = 1; while (XP_L(l + 1) <= x) l++; return l; };
const LVN = [[1, "Fresh start"], [3, "Warming up"], [5, "Showing up"], [8, "Consistent"], [12, "Dialed in"], [16, "Locked in"], [22, "Machine"], [30, "Different breed"], [40, "Legend"]];
const lvName = l => LVN.filter(x => x[0] <= l).pop()[1];
/* XP only comes from things that really got logged, so it can always be recounted from the days */
function xpDay(k) { const r = D[k] || {}, n = Math.min(15, k !== today && r._n ? r._d || 0 : doneOf(k)); let x = n * 10;
  if (lockedOn(k)) x += 50; if (n && pctOn(k) >= 1) x += 25; if (r.gym) x += 40; if (waterOz(r) >= goalOz()) x += 15; if ((r.log || []).length) x += 10; if (r.hz) x += 20;
  return x + (r.q || []).length * 25; }
function xpAll() { let x = 0; Object.keys(D).forEach(k => { if (k <= today) x += xpDay(k); }); new Set(JR.map(e => e.day)).forEach(() => x += 20); return x + W.length * 15; }
const xpToday = () => xpDay(today) + (JR.some(e => e.day === today) ? 20 : 0) + (W.some(w => w.d === today) ? 15 : 0);
/* quests: three a day, picked from what makes sense for this person, checked by the app itself */
const QI = { gym: "train", water: "drop", food: "food", journal: "book", morning: "sun", full: "star", hype: "heart", share: "cam", hustle: "hustle", spot: "pin", weigh: "scale" };
const QX = { cal: '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M9 3v4M15 3v4"/>', drop: '<path d="M12 3s6.5 7 6.5 11.5a6.5 6.5 0 0 1-13 0C5.500 10 12 3 12 3z"/>', book: '<path d="M6 3h11a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6zM6 3a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2M10 8h5M10 12h5"/>', star: '<path d="M12 3l2.700 5.700 6.300.800-4.600 4.300 1.200 6.200L12 17l-5.600 3 1.200-6.200L3 9.500l6.300-.8z"/>', heart: '<path d="M12 20s-7-4.400-7-10a4 4 0 0 1 7-2.600A4 4 0 0 1 19 10c0 5.600-7 10-7 10z"/>', pin: '<path d="M12 21s-7-6.200-7-11.500a7 7 0 0 1 14 0C19 14.800 12 21 12 21z"/><circle cx="12" cy="9.500" r="2.500"/>', scale: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M8 9a6 6 0 0 1 8 0l-3 3"/>', bed: '<path d="M3 18v-8M3 14h18v4M21 14v-1a3 3 0 0 0-3-3H8v4"/><circle cx="5.500" cy="10.500" r="1.500"/>', bolt: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>', cup: '<path d="M7 4h10v5a5 5 0 0 1-10 0zM7 6H4c0 3 1 5 3.500 5M17 6h3c0 3-1 5-3.500 5M12 14v4M8 20h8"/>', chat: '<path d="M4 5h16v11H9l-5 4z"/>', plus: '<path d="M12 5v14M5 12h14"/>', people: '<circle cx="9" cy="8" r="3.200"/><path d="M3 20c.6-3.400 3-5.500 6-5.500s5.400 2.100 6 5.500"/><circle cx="17" cy="9" r="2.400"/><path d="M16.500 14.600c2.400.3 4 2 4.500 4.900"/>', chart: '<path d="M4 19h16M5 15l4-5 4 3 6-8"/>', gear: '<circle cx="12" cy="12" r="3.200"/><path d="M12 3v2.500M12 18.500V21M3 12h2.500M18.500 12H21M5.600 5.600l1.800 1.800M16.600 16.600l1.800 1.800M18.400 5.600l-1.800 1.800M7.400 16.600l-1.800 1.800"/>', send: '<path d="M4 12l16-8-5 16-3.500-6.500z"/>', face: '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9.500v1M15 9.500v1M12 9.500v3.500h-1M9 15.500c1.800 1.400 4.200 1.400 6 0"/>', flame: '<path d="M12 2c1 4 6 6.500 6 12a6 6 0 0 1-12 0c0-2.500 1.200-4 2.400-5.200C9 11 10.500 11.500 11 11c1-1.500-.5-5 1-9z"/>' };
const xi = (k, c) => `<svg class="ic ${c || ""}" viewBox="0 0 24 24" aria-hidden="true">${QX[k] || PI[k] || ICONS[k] || QX.star}</svg>`;
const mornL = () => habits().filter(h => h.group === "Morning");
const QUESTS = {
  gym: { t: "Get your workout in", ok: () => (plan().workouts || []).length || +(plan().targets || {}).gym_days, v: r => [r.gym ? 1 : 0, 1] },
  water: { t: "Hit your water goal", ok: () => 1, v: r => [Math.min(goalOz(), waterOz(r)) / goalOz(), 1] },
  food: { t: "Log 2 meals", ok: () => 1, v: r => [Math.min(2, (r.log || []).length), 2] },
  journal: { t: "Do the 60 second check-in", ok: () => 1, v: () => [JR.some(e => e.day === today) ? 1 : 0, 1] },
  morning: { t: "Finish your morning", ok: () => mornL().length > 1, v: r => [mornL().filter(h => r[h.id]).length, mornL().length] },
  full: { t: "Go 100% today", ok: () => N() > 2, v: () => [doneOf(today), N()] },
  hype: { t: "Hype up 2 friends", ok: () => friendIds().length, v: r => [Math.min(2, r.hy || 0), 2] },
  share: { t: "Post something from today", ok: () => SP && friendIds().length, v: r => [r.sh ? 1 : 0, 1] },
  hustle: { t: "One move on your hustle", ok: () => VN.length, v: r => [r.hz ? 1 : 0, 1] },
  spot: { t: "Tell your people where you're at", ok: () => friendIds().length || (CIRCS || []).length, v: r => [r.sp ? 1 : 0, 1] } };
function questsToday() { const r = D[today] = D[today] || {}; if (Array.isArray(r.qs) && r.qs.length === 3 && r.qs.every(q => QUESTS[q])) return r.qs;
  let s = 7; for (const c of today + ((U && U.id) || "")) s = (s * 31 + c.charCodeAt(0)) >>> 0; const L = Object.keys(QUESTS).filter(k => QUESTS[k].ok()), out = [];
  while (out.length < 3 && L.length) { s = (s * 1103515245 + 12345) >>> 0; out.push(L.splice((s >>> 8) % L.length, 1)[0]); } r.qs = out; return out; }
/* something you did that isn't a checkbox (a like, a post, a hustle move) */
function didThing(k, n) { if (!U) return; const r = D[today] = D[today] || {}; const v = n ? (r[k] || 0) + n : 1; if (r[k] === v || (n && v > 9)) return; r[k] = v; saveDay(today); }
let xpWas = null, xpT = null;
function xpTick() { clearTimeout(xpT); xpT = setTimeout(() => { if (!U || !P) return; const r = D[today] = D[today] || {}, q = r.q = r.q || []; let won = null;
    questsToday().forEach(k => { const [a, b] = QUESTS[k].v(r); if (a >= b && !q.includes(k)) { q.push(k); won = QUESTS[k].t; } }); if (won) saveDay(today);
    const x = xpAll(), was = xpWas; xpWas = x; drawHero(); if (was === null || x <= was) { drawGrp(); return; }
    xpPop("+" + (x - was) + " XP", won); if (won) { haptic("ok"); drawGrp(); } let seen = 0; const key = "gu_lv_" + U.id; try { seen = +localStorage.getItem(key) || 0; localStorage.setItem(key, String(Math.max(seen, lvlOf(x)))); } catch (e) {}
    if (lvlOf(x) > lvlOf(was) && lvlOf(x) > seen) setTimeout(() => levelUp(lvlOf(x)), 900); syncStreak(); }, 260); }
function xpPop(a, b) { const e = document.createElement("div"); e.className = "xppop"; e.innerHTML = `${xi("bolt")}<b>${esc(a)}</b>${b ? `<span>${esc(b)}</span>` : ""}`; document.body.appendChild(e); setTimeout(() => e.remove(), b ? 2600 : 1500); }
function levelUp(l) { if (document.querySelector(".lvup") || document.body.matches(".jed-on,.wo-on,.st-on,.lkx-on")) return; const e = document.createElement("div"); e.className = "lvup"; e.innerHTML = `<div class="lvup-r"><i></i><i></i><i></i></div><div class="lvup-c"><small>Level up</small><b>${l}</b><h2>${lvName(l)}</h2><p>${(n => n + (n === 1 ? " day" : " days"))(Object.keys(D).filter(lockedOn).length)} locked in. ${xpAll().toLocaleString()} XP. You earned that.</p><button type="button" class="btn acc big">Keep going</button></div>`; document.body.appendChild(e); haptic("ok"); confetti(); setTimeout(confetti, 700); e.querySelector("button").onclick = () => { haptic(); e.classList.add("out"); setTimeout(() => e.remove(), 350); }; }
/* badges: all worked out from real days */
function badges() { const ks = Object.keys(D).filter(k => k <= today), lk = ks.filter(lockedOn).length, bs = bestStreak(), g = ks.filter(k => D[k].gym).length, w = ks.filter(k => waterOz(D[k]) >= goalOz()).length, f = ks.reduce((s, k) => s + (D[k].log || []).length, 0), jd = new Set(JR.map(x => x.day)).size, wd = JR.reduce((s, x) => s + words(x.body), 0), qn = ks.reduce((s, k) => s + (D[k].q || []).length, 0), pf = ks.filter(k => pctOn(k) >= 1).length, inc = VN.reduce((s, v) => s + hzSum(v), 0);
  return [["First lock-in", "Finish 80% of a day", "bolt", lk, 1], ["3 in a row", "3 day streak", "flame", bs, 3], ["One full week", "7 day streak", "flame", bs, 7], ["Two weeks deep", "14 day streak", "flame", bs, 14], ["30 straight", "30 day streak", "flame", bs, 30], ["Hundred club", "100 day streak", "cup", bs, 100], ["Clean sheet", "A 100% day", "star", pf, 1], ["Ten clean sheets", "10 days at 100%", "star", pf, 10], ["Gym regular", "10 workouts", "train", g, 10], ["Iron habit", "50 workouts", "train", g, 50], ["Hydrated", "Water goal 7 times", "drop", w, 7], ["Knows the numbers", "Log 25 meals", "food", f, 25], ["Honest with yourself", "Journal 7 days", "book", jd, 7], ["Wrote a chapter", "5,000 words", "book", wd, 5000], ["Quest runner", "10 quests", "cup", qn, 10], ["Side quest main", "50 quests", "cup", qn, 50], ["First dollar", "Log your first sale", "cash", inc, 1], ["First $100", "Earn $100", "cash", inc, 100], ["Crew", "3 friends", "people", friendIds().length, 3], ["Not alone", "Join a circle", "people", (CIRCS || []).length, 1]].map(([n, d, i, v, goal]) => ({ n, d, i, v: Math.min(v, goal), goal, on: v >= goal })); }
const bdgHtml = L => `<div class="bdgs">${L.map(b => `<div class="bdg${b.on ? " on" : ""}" title="${esc(b.d)}"><span>${xi(b.i)}</span><b>${esc(b.n)}</b><small>${b.on ? esc(b.d) : Math.floor(b.v).toLocaleString() + " / " + b.goal.toLocaleString()}</small></div>`).join("")}</div>`;
/* hero */
function drawHero() { const el = $("lvBox"); if (!el) return; const x = xpAll(), l = lvlOf(x), a = XP_L(l), b = XP_L(l + 1), n = N(), d = doneOf(sel), L = LOCK(), isT = sel === today;
  el.innerHTML = `<button type="button" class="lv-t" data-prog><span class="lv-n">${l}</span><span><b>${lvName(l)}</b><small>${(b - x).toLocaleString()} XP to level ${l + 1}</small></span></button><div class="xpbar"><i style="width:${Math.max(3, Math.round((x - a) / (b - a) * 100))}%"></i></div>
    <p class="hr-l">${!n ? "Add a few habits and this fills up." : d >= n ? "Everything's done. Perfect day." : lockedOn(sel) ? `<b>${isT ? "Today" : "This day"} counts.</b> ${n - d} left if you want 100%.` : `<b>${L - d} more</b> and ${isT ? "today" : "this day"} counts.`}</p>
    <div class="hr-c"><button type="button" class="chip streakchip"><i class="flame" aria-hidden="true"></i><b id="streak">${streak()}</b><span>day${streak() === 1 ? "" : "s"}</span></button><span class="chip hr-x">${xi("bolt")}<b>+${isT ? xpToday() : xpDay(sel)}</b></span></div>`; }
/* checklist, one part of the day at a time */
const grpsOf = () => [...new Set(habits().map(h => h.group || "Today"))];
const grpLeft = g => habits().filter(h => (h.group || "Today") === g && !day()[h.id]).length;
function autoGrp() { const G = grpsOf(), h = nowDay().getHours(), want = h < 12 ? "Morning" : h < 18 ? "Day" : "Night"; if (sel !== today) return G[0]; return G.find(g => g === want && grpLeft(g)) || G.find(grpLeft) || (questsToday().some(q => !((D[today] || {}).q || []).includes(q)) ? "Quests" : G[G.length - 1]); }
function drawGrp() { const el = $("grpTabs"); if (!el) return; const G = grpsOf(), isT = sel === today, qd = ((D[today] || {}).q || []).length; if (!grpSel || (grpSel !== "Quests" && !G.includes(grpSel)) || (grpSel === "Quests" && !isT)) grpSel = G.length ? autoGrp() : isT ? "Quests" : null;
  el.innerHTML = G.map(g => { const L = habits().filter(h => (h.group || "Today") === g), d = L.filter(h => day()[h.id]).length; return `<button type="button" data-grp="${esc(g)}" class="${grpSel === g ? "on" : ""}${d === L.length ? " dn" : ""}">${esc(g)}<small>${d}/${L.length}</small></button>`; }).join("") + (isT ? `<button type="button" data-grp="Quests" class="gq${grpSel === "Quests" ? " on" : ""}${qd >= 3 ? " dn" : ""}">${xi("star")}Quests<small>${Math.min(3, qd)}/3</small></button>` : "");
  const q = $("qList"); $("list").hidden = grpSel === "Quests"; q.hidden = grpSel !== "Quests"; if (!q.hidden) q.innerHTML = questsToday().map(k => { const Q = QUESTS[k], [a, b] = Q.v(D[today] || {}), on = a >= b; return `<button type="button" class="qst${on ? " on" : ""}" data-quest="${k}"><span class="qst-i">${on ? check : xi(QI[k])}</span><span><b>${Q.t}</b><span class="qst-b"><i style="width:${Math.round(a / b * 100)}%"></i></span></span><em>${on ? "Done" : "+25 XP"}</em></button>`; }).join(""); }
function drawList() { const hs = habits(); drawGrp(); let h = "";
  hs.filter(x => (x.group || "Today") === grpSel).sort((a, b) => !!day()[a.id] - !!day()[b.id]).forEach(x => { const on = !!day()[x.id]; h += `<button type="button" class="task${on ? " done" : ""}" data-id="${esc(x.id)}" aria-pressed="${on}"><span class="box">${check}</span><span class="tt">${esc(x.text)}${x.note ? `<small>${esc(x.note)}</small>` : ""}</span></button>`; });
  if (!hs.length) h = `<div class="card empty-list"><div class="el-ic"><svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/></svg></div><b>Your checklist is empty</b><p class="mute small">Answer a few questions and the AI builds a checklist made for your goals, schedule and skin. Or add your own.</p><button class="btn acc" type="button" id="elBuild">Build my checklist</button><button class="btn text" type="button" id="elOwn">Add my own</button></div>`;
  $("list").innerHTML = h; }
/* tiles: the rest of the day in six squares. Each opens its full card in a sheet */
function drawTiles() { const el = $("hmTiles"); if (!el) return; const s = sums(sel), T0 = macroT(), oz = waterOz(), G = goalOz(), nx = nextWo(), mine = SPOTS.find(x => x.me), je = JR.find(x => x.day === sel && x.mood), T = (k, c, ic, v, l, p, x) => `<div class="t6" style="--tc:${c};--p:${Math.round(Math.min(1, p || 0) * 100)}%"><button type="button" class="t6-m" data-t6="${k}" aria-label="${esc(l + " " + v)}"><span class="t6-i">${ic}</span><b>${v}</b><small>${l}</small></button>${x || ""}</div>`;
  el.innerHTML = T("food", "#ffb054", xi("food"), Math.round(T0 ? Math.abs(T0.cal - s.cal) : s.cal).toLocaleString(), T0 ? (s.cal > T0.cal ? "cal over" : "cal left") : "cal eaten", T0 ? s.cal / T0.cal : 0)
    + T("water", "#4fc3f7", xi("drop"), wShow(oz) + "<i>/" + wShow(G) + "</i>", WU() + " water", oz / G, `<button type="button" class="t6-p" data-t6w aria-label="Add ${wShow(wQuick()[0])} ${WU()}">+</button>`)
    + T("gym", "#ff8a72", xi("train"), day().gym ? "Done" : nx && nx.i === 0 ? esc(nx.n) : nx ? "Rest" : "Train", day().gym ? "workout" : nx && nx.i === 0 ? "today" : nx ? "next: " + esc(dayN(nx.i).slice(0, 3)) : "pick one", weekGym() / Math.max(1, +((plan().targets || {}).gym_days) || 3))
    + T("journal", je ? MOOD[je.mood][1] : "#b69bff", je ? face(je.mood) : xi("book"), je ? MOOD[je.mood][0] : "Check in", "journal", je ? 1 : 0)
    + T("spot", "#8fd6ae", xi("pin"), mine ? esc(mine.label) : "I'm at…", mine ? "till " + new Date(mine.until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "tell friends", mine ? 1 : 0)
    + T("sleep", "#9db4ff", xi("bed"), bedT() ? fmtT(bedT(), 1).replace(/ (AM|PM)/, "<i>$1</i>") : "Set it", bedT() ? "lights out" : "sleep", 0); }
function drawCrew() { const el = $("crewRow"); if (!el) return; const L = SPOTS.filter(s => !s.me); el.hidden = !L.length; if (!L.length) return; const go = () => { el.innerHTML = `<div class="sec-h"><b>Out right now</b><button type="button" class="linkbtn" data-t6="spot">See map</button></div><div class="crew hscroll">${L.map(s => { const u = SPmap[s.uid] || {}; return `<button type="button" class="crw" data-prof="${esc(s.uid)}">${AV(u, "sm")}<span><b>${esc((u.display_name || u.username || "Someone").split(" ")[0])}</b><small>${esc(s.label)} · ${ago(s.at)}</small></span></button>`; }).join("")}</div>`; }; go(); getPeople(L.map(s => s.uid).filter(i => !SPmap[i])).then(() => signUrls(L.map(s => (SPmap[s.uid] || {}).avatar_path))).then(go); }
/* full cards live in a hidden box and visit the sheet when their tile is tapped */
function vaultHome() { document.querySelectorAll("#sheetBody [data-vault]").forEach(n => $("vault").appendChild(n)); }
function vaultSheet(id, t, more) { openSheet(`<h3 style="margin-top:0">${t}</h3><div id="vHere"></div>${more || ""}`, () => { $("vHere").appendChild($(id)); }); }
function hmTab(t, quiet) { hTab = t; const i = ["day", "feed", "circles", "board"].indexOf(t); document.querySelectorAll("#hmSeg button").forEach((b, j) => b.classList.toggle("on", j === i)); $("hmDay").hidden = t !== "day"; $("hmSoc").hidden = t === "day"; const p = $(t === "day" ? "hmDay" : "hmSoc"); p.classList.remove("pane-in"); void p.offsetWidth; p.classList.add("pane-in"); if (t !== "day" && !quiet) socShow(t); if (t !== "day") modMe(); }
async function drawSocial() { if (!SP) { $("fStrip").innerHTML = ""; $("fStrip").hidden = true; } else { $("fStrip").hidden = false; signUrls([SP.avatar_path]).then(drawMe0); drawStrip(); } if (hTab !== "day") socShow(hTab); }
function drawMe0() { const b = $("meBtn"), u = SP && SP.avatar_path && urlCache[SP.avatar_path]; if (u) b.innerHTML = `<img src="${esc(u)}" alt="">`; }
const NOSP = `<div class="card soc-hero"><div class="soc-orbs"><i></i><i></i><i></i></div><h2>Level up together</h2><p class="mute">Make your profile once. Then you can post, message friends, share stories and climb the ranks.</p><button class="btn acc big" type="button" id="spMake">Make my profile</button></div>`;
function socShow(t) { if (t === "friends") { openFriends(); return; } socTab = t; if (hTab !== t) { hmTab(t, 1); } if (!SP) { $("socPane").innerHTML = NOSP; return; } if (t === "circles") drawCircles(); if (t === "feed") drawFeed(); if (t === "board") drawBoard(); }
function openFriends() { haptic(); if (!SP) { openSheet(NOSP); return; } openSheet(`<h3 style="margin-top:0">Friends</h3><div id="frPane"></div>`, drawFriends, 1); }
function go(v) { if (v !== "social") { if (VIEWS[cur] !== v) goTab(v); return; } if (VIEWS[cur] !== "today") goTab("today"); hmTab(socTab === "friends" ? "circles" : socTab); }
const QA = [["post", "New post", "cam", "#ff8db4"], ["story", "Story", "bolt", "#ffb054"], ["spot", "I'm at…", "pin", "#8fd6ae"], ["meal", "Snap a meal", "food", "#ffb054"], ["water", "Add water", "drop", "#4fc3f7"], ["workout", "Start workout", "train", "#ff8a72"], ["checkin", "Check in", "book", "#b69bff"], ["dm", "Message", "chat", "#74dcff"], ["money", "Log money", "cash", "#a9dc62"]];
function openQA() { haptic(); openSheet(`<h3 style="margin-top:0">What are you doing?</h3><div class="qa9">${QA.map(([k, n, i, c]) => `<button type="button" data-qa="${k}" style="--tc:${c}"><span>${xi(i)}</span>${n}</button>`).join("")}</div>`); }
function doQA(k) { closeSheet(); if (k === "post") { if (!SP) return openSheet(NOSP); go("social"); hmTab("feed"); openComposer(); } if (k === "story") { if (!SP) return openSheet(NOSP); if (VIEWS[cur] !== "today") goTab("today"); setTimeout(() => $("stMine") && $("stMine").click(), 350); } if (k === "spot") openSpot(); if (k === "meal") snapMeal(); if (k === "water") waterSheet(); if (k === "workout") { const n = nextWo(), w = n && n.i === 0 && (plan().workouts || []).find(x => x.name === n.n); if (w) startWo(w.name); else openSheet(`<h3 style="margin-top:0">Pick a workout</h3>${[...(plan().workouts || []), ...Object.values(EXTRA)].map(x => `<button type="button" class="wopt" data-wo="${esc(x.name)}"><b>${esc(x.name)}</b><small>${esc(x.focus || "")}</small></button>`).join("")}`, null, 1); } if (k === "checkin") openCk(); if (k === "dm") openDms(); if (k === "money") { if (VN.length) hzMoney(VN[0].id); else { planSeg("hustle"); goTab("plan"); toast("Start a hustle first, then log what it makes."); } } }
document.addEventListener("click", e => { const T = e.target;
  const hs = T.closest("#hmSeg button"); if (hs) { haptic(); hmTab(hs.dataset.h); return; }
  if (T.closest("#qaBtn")) { openQA(); return; } const q = T.closest("[data-qa]"); if (q) { haptic(); doQA(q.dataset.qa); return; }
  if (T.closest("[data-prog]")) { haptic(); closeSheet(); pgTab = "over"; goTab("progress"); return; }
  const g = T.closest("[data-grp]"); if (g) { haptic(); grpSel = g.dataset.grp; drawList(); $("list").classList.remove("pane-in"); void $("list").offsetWidth; $("list").classList.add("pane-in"); return; }
  if (T.closest("[data-t6w]")) { addWater(wQuick()[0]); drawTiles(); return; }
  const t = T.closest("[data-t6]"); if (t) { haptic(); const k = t.dataset.t6; if (k === "food") vaultSheet("foodCard", "Food"); if (k === "water") vaultSheet("waterCard", "Water"); if (k === "sleep") vaultSheet("alarmCard", "Sleep", `<p class="mute small">Your times drive the evening reminder and the "now" line on Home.</p>`); if (k === "gym") openGym(); if (k === "journal") { if (JR.some(x => x.day === sel && x.mood)) goTab("journal"); else openCk(); } if (k === "spot") openSpot(); return; }
  const qu = T.closest("[data-quest]"); if (qu) { haptic(); const k = qu.dataset.quest; if (qu.classList.contains("on")) { toast("Already done today."); return; } if (k === "gym") openGym(); if (k === "water") vaultSheet("waterCard", "Water"); if (k === "food") openAddFood(); if (k === "journal") openCk(); if (k === "morning" || k === "full") { grpSel = grpsOf().find(grpLeft) || grpSel; drawList(); } if (k === "hype") hmTab("feed"); if (k === "share") doQA("post"); if (k === "hustle") { planSeg("hustle"); goTab("plan"); } if (k === "spot") openSpot(); } });
function openGym() { const nx = nextWo(), w = nx && (plan().workouts || []).find(x => x.name === nx.n); openSheet(`<h3 style="margin-top:0">Training</h3><p class="mute" style="margin-top:-4px">${weekGym()} of ${+((plan().targets || {}).gym_days) || 3} this week${nx ? ` · next: ${esc(nx.n)}${nx.i ? ", " + esc(dayN(nx.i)) : ", today"}` : ""}</p>${w ? `<button type="button" class="btn acc big" data-wo="${esc(w.name)}">Start ${esc(w.name)}</button>` : ""}<button type="button" class="btn ghost" data-wopick style="margin-top:8px">Pick another workout</button><button type="button" class="btn ${day().gym ? "acc" : "ghost"}" id="gymMark" style="margin-top:8px">${day().gym ? "✓ Workout done" : "I already trained"}</button>`, () => { $("gymMark").onclick = () => { day().gym = !day().gym; saveDay(sel); haptic("ok"); closeSheet(); drawRing(false); }; }); }

let avNew = null;
/* ---------- your profile, everyone's profile: one place ---------- */
const lvlB = x => +x ? `<span class="lvb">Lv ${lvlOf(+x)}</span>` : "";
let pfTab = "posts", bnNew = null, pfGoals = [];
async function openProfile(id) { if (!id) return; haptic(); const me = id === U.id; if (me && !SP) { openSettings(); return; } await getPeople([id]); const u = me ? Object.assign({}, SPmap[id], SP) : SPmap[id]; if (!u) { toast("They haven't made a profile yet."); return; }
  await loadStories(); const lk = !me && !!u.locked, f = FR2.find(x => x.requester === id || x.addressee === id), fr = f && f.status === "accepted";
  const [po, cm] = await Promise.all([lk ? { data: [] } : sb.from("posts").select("*").eq("user_id", id).order("created_at", { ascending: false }).limit(30), me ? { data: [] } : sb.from("circle_members").select("circle_id").eq("user_id", id)]);
  const posts = (po && po.data) || [], both = ((cm && cm.data) || []).map(c => (CIRCS || []).find(x => x.id === c.circle_id)).filter(Boolean); await signUrls([u.avatar_path, u.banner_path, ...posts.map(x => x.media_path)]);
  const act = me ? `<button class="btn" type="button" id="spEdit">Edit profile</button><button class="btn ghost" type="button" id="pfFr">Friends</button><button class="btn ghost pf-g" type="button" id="pfSet" aria-label="Settings">${xi("gear")}</button>`
    : !f ? `<button class="btn acc" type="button" data-add="${esc(id)}">Add friend</button>` : fr ? `<button class="btn acc" type="button" data-dm="${esc(id)}">${xi("chat")}Message</button><button class="btn ghost" type="button" data-unf="${esc(f.id)}">Remove</button>` : f.addressee === U.id ? `<button class="btn acc" type="button" data-acc="${esc(f.id)}">Accept request</button>` : `<button class="btn ghost" type="button" disabled>Request sent</button>`;
  const bn = u.banner_path && urlCache[u.banner_path], xp = me ? xpAll() : +u.xp || 0, sp = SPOTS.find(s => s.uid === id);
  openSheet(`<div class="prof pfx"><div class="pfx-b${bn ? "" : " no"}"${bn ? ` style="background-image:url('${esc(bn).replace(/'/g, "%27")}')"` : ""}></div><div class="pfx-h">${hasSt(id) ? `<button type="button" class="fsa big${ringC(id)}" data-story="${esc(id)}" aria-label="Watch story">${AV(u, "xl")}</button>` : AV(u, "xl")}<div class="pfx-n"><h3>${esc(u.display_name || u.username)}</h3><small class="mute">@${esc(u.username)}${u.gender ? " · " + esc(u.gender) : ""}${u.public === false ? " · Private" : ""}</small><div class="pfx-t">${lk ? "" : lvlB(xp)}${FB(u)}</div></div></div>
    ${u.bio ? `<p class="pfx-bio">${esc(u.bio)}</p>` : ""}${(u.goals || []).length ? `<div class="pfx-gl">${u.goals.map(g => `<span>${xi("target")}${esc(g)}</span>`).join("")}</div>` : ""}${sp ? `<div class="pfx-gl"><span>${xi("pin")}At ${esc(sp.label)}</span></div>` : ""}
    <div class="prof-a">${act}</div>${lk ? `<div class="card prof-l">${IC.lock}<b>This profile is private</b><p class="mute small">${f && f.status === "pending" ? "You'll see their streak, posts and stories once they accept." : "Add them to see their streak, posts and stories."}</p></div>` : `<div class="prof-n four"><div><b>${me ? streak() : liveStreak(u)}</b><small>streak</small></div><div><b>${me ? bestStreak() : +u.best_streak || 0}</b><small>best</small></div><div><b>${xp.toLocaleString()}</b><small>XP</small></div><div><b>${me ? friendIds().length : posts.length >= 30 ? "30+" : posts.length}</b><small>${me ? "friends" : "posts"}</small></div></div>`}
    ${me && (!u.bio || !u.banner_path || !(u.goals || []).length) ? `<button type="button" class="pfx-add" id="spEdit">${xi("plus")}Add ${[!u.banner_path && "a banner", !u.bio && "a bio", !(u.goals || []).length && "your goals"].filter(Boolean).join(", ").replace(/, ([^,]*)$/, " and $1")}</button>` : ""}
    ${both.length ? `<p class="set-lbl">Circles together</p><div class="chips" style="justify-content:flex-start">${both.map(c => `<button type="button" class="chip" data-pcirc="${esc(c.id)}">${esc(c.name)}</button>`).join("")}</div>` : ""}
    ${me ? `<div class="seg" id="pfSeg" style="--n:2"><i></i><button type="button" data-p="posts">Posts</button><button type="button" data-p="badges">Badges</button></div>` : lk ? "" : `<p class="set-lbl">Posts</p>`}
    ${lk ? "" : `<div id="pfPosts">${posts.length ? `<div class="prof-g">${posts.map(x => { const url = x.media_path && urlCache[x.media_path]; return `<div class="pg${url ? "" : " tx"}">${url ? (x.media_type === "video" ? `<video src="${esc(url)}#t=0.1" muted playsinline preload="metadata" controls></video>` : `<img src="${esc(url)}" alt="${esc(x.caption || "")}" loading="lazy">`) : `<p>${esc(x.caption || "")}</p>`}<small>${ago(x.created_at)}</small></div>`; }).join("")}</div>` : `<div class="fe-empty"><b>${me ? "Nothing posted yet" : "No posts yet"}</b><small>${me ? "Your first one can be as simple as today's workout." : fr ? "They haven't posted." : "Nothing public."}</small></div>`}</div>${me ? `<div id="pfBad" hidden>${bdgHtml(badges().sort((a, b) => b.on - a.on || b.v / b.goal - a.v / a.goal))}</div>` : ""}`}
    <div style="margin-top:10px">${me ? "" : `<button class="btn text" type="button" data-rus="${esc(id)}">Report</button>`}</div></div>`, () => { if (me) pfShow(pfTab); }, 1); $("sheet").scrollTop = 0; }
function pfShow(t) { pfTab = t; if (!$("pfSeg")) return; segTo($("pfSeg"), t === "posts" ? 0 : 1); $("pfPosts").hidden = t !== "posts"; $("pfBad").hidden = t !== "badges"; }
const GENDERS = ["Man", "Woman", "Nonbinary"], GOALI = ["Get stronger", "Lose weight", "Build muscle", "Clear skin", "Better sleep", "Better grades", "Make money", "Start a business", "Read more", "Less screen time", "More confidence", "Be more social"];
function openProfileEdit() { haptic(); avNew = null; bnNew = null; const p = SP || {}, minor = isMinor(P && P.answers), bn = p.banner_path && urlCache[p.banner_path]; pfGoals = [...(p.goals || [])];
  openSheet(`<div class="set"><h3>${SP ? "Edit profile" : "Make your profile"}</h3>
    <button type="button" class="pfx-b ed${bn ? "" : " no"}" id="bnPick"${bn ? ` style="background-image:url('${esc(bn).replace(/'/g, "%27")}')"` : ""}><span class="chip">${IC.photo}${bn ? "Change banner" : "Add a banner"}</span></button>
    <button type="button" class="av-pick pfx-av" id="avPick">${SP ? AV(SP, "xl") : `<span class="av xl">+</span>`}<small>Change photo</small></button>
    <label class="field"><span>Username</span><input id="spU" value="${esc(p.username || "")}" placeholder="e.g. jay.wakora" autocapitalize="none" autocorrect="off" maxlength="20"></label>
    <label class="field"><span>Display name</span><input id="spN" value="${esc(p.display_name || (P && P.name) || "")}" maxlength="30"></label>
    <p class="set-lbl">Everything below is optional</p>
    <label class="field"><span>Bio</span><textarea id="spB" rows="2" maxlength="160" placeholder="Locked in. Day 1.">${esc(p.bio || "")}</textarea></label>
    <div class="field"><span>Gender</span><div class="chips pkc" id="spG">${[...GENDERS, ...(p.gender && !GENDERS.includes(p.gender) ? [p.gender] : [])].map(g => `<button type="button" class="chip${p.gender === g ? " on" : ""}" data-gn="${esc(g)}">${esc(g)}</button>`).join("")}<button type="button" class="chip" id="gnOwn">Type my own</button></div></div>
    <div class="field"><span>Goals people can see (up to 3)</span><div class="chips pkc" id="spGl"></div></div>
    ${minor ? `<p class="mute small">Under 18: your posts are friends-only and your profile stays private.</p>` : `<div class="set-g"><div class="set-row"><span>Private profile<small>Off: anyone in the app can see your profile, public posts and stories, and you're on the global board. On: friends only.</small></span>${tgl("spPriv", p.public === false)}</div></div>`}
    <button class="btn acc big" type="button" id="spSave" style="margin-top:16px"><span class="bl">${SP ? "Save" : "Create profile"}</span><span class="spin"></span></button></div>`, drawGl, 1); $("sheet").scrollTop = 0; }
function drawGl() { const e = $("spGl"); if (e) e.innerHTML = [...new Set([...pfGoals, ...GOALI])].map(g => `<button type="button" class="chip${pfGoals.includes(g) ? " on" : ""}" data-gl3="${esc(g)}">${esc(g)}</button>`).join("") + `<button type="button" class="chip" id="glOwn">Type my own</button>`; }
const ownChip = (b, max, cb) => { b.outerHTML = `<input class="chip" id="ownIn" maxlength="${max}" placeholder="Type it" style="width:150px;font-size:16px;color:var(--ink)">`; const i = $("ownIn"); i.focus(); let d = 0; const go = () => { if (d) return; d = 1; cb(i.value.trim()); }; i.onkeydown = ev => { if (ev.key === "Enter") { ev.preventDefault(); i.blur(); } }; i.onblur = go; };
document.addEventListener("click", async e => { const T = e.target;
  if (T.closest("#pfSet")) { openSettings(); return; } if (T.closest("#pfFr")) { openFriends(); return; } const ps = T.closest("#pfSeg button"); if (ps) { haptic(); pfShow(ps.dataset.p); return; }
  const gn = T.closest("[data-gn]"); if (gn) { haptic(); const on = gn.classList.contains("on"); document.querySelectorAll("#spG .chip").forEach(x => x.classList.remove("on")); if (!on) gn.classList.add("on"); return; }
  if (T.closest("#gnOwn")) { ownChip(T.closest("#gnOwn"), 24, v => { const box = $("spG"); if (!box) return; if ($("ownIn")) $("ownIn").remove(); if (v) document.querySelectorAll("#spG .chip").forEach(x => x.classList.remove("on")); box.insertAdjacentHTML("beforeend", (v ? `<button type="button" class="chip on" data-gn="${esc(v)}">${esc(v)}</button>` : "") + `<button type="button" class="chip" id="gnOwn">Type my own</button>`); }); return; }
  const gl = T.closest("[data-gl3]"); if (gl) { const g = gl.dataset.gl3; if (pfGoals.includes(g)) pfGoals = pfGoals.filter(x => x !== g); else if (pfGoals.length >= 3) { haptic("err"); toast("3 max. Take one off first."); return; } else pfGoals.push(g); haptic(); gl.classList.toggle("on", pfGoals.includes(g)); return; }
  if (T.closest("#glOwn")) { if (pfGoals.length >= 3) { toast("3 max. Take one off first."); return; } ownChip(T.closest("#glOwn"), 32, v => { if (v && !pfGoals.includes(v)) pfGoals.push(v); drawGl(); }); return; }
  if (T.closest("#bnPick")) { pickPhoto(async f => { try { const c = await cropTo(f, 1200, 480); bnNew = c; const b = $("bnPick"); b.style.backgroundImage = `url('${c}')`; b.classList.remove("no"); haptic("ok"); } catch (er) { toast(er.message, 1); } }); return; }
  if (T.closest("#avPick")) { pickPhoto(async f => { try { const sq = await square(f, 480); avNew = sq; $("avPick").innerHTML = `<img class="av xl" src="${sq.data}" alt=""><small>Change photo</small>`; haptic("ok"); } catch (er) { toast(er.message, 1); } }); return; }
  const sv = T.closest("#spSave"); if (!sv) return;
  const u = $("spU").value.trim().toLowerCase(); if (!/^[a-z0-9_.]{3,20}$/.test(u)) { haptic("err"); toast("Username: 3 to 20 letters, numbers, _ or .", 1); return; }
  busy(sv, true); const minor = isMinor(P && P.answers), isNew = !SP, gEl = document.querySelector("#spG .chip.on");
  const row = { id: U.id, username: u, display_name: $("spN").value.trim() || null, bio: $("spB").value.trim() || null, gender: gEl ? gEl.dataset.gn : null, goals: pfGoals.slice(0, 3), public: minor ? false : !$("spPriv").checked, minor, updated_at: new Date().toISOString(), streak: streak(), streak_on: today, best_streak: Math.max(streak(), (SP && SP.best_streak) || 0), xp: xpAll() };
  const put = async (kind, data) => { const path = U.id + "/" + kind + "-" + Date.now() + ".jpg", up = await sb.storage.from("social").upload(path, toBlob(data), { contentType: "image/jpeg" }); if (up.error) throw up.error; urlCache[path] = data; return path; };
  try { const old = []; if (avNew) { if (SP && SP.avatar_path) old.push(SP.avatar_path); row.avatar_path = await put("avatar", avNew.data); } if (bnNew) { if (SP && SP.banner_path) old.push(SP.banner_path); row.banner_path = await put("banner", bnNew); }
    const { error } = await sb.from("social_profiles").upsert(row).select().single(); if (error && await modErr(error)) return; if (error) throw new Error(/duplicate|unique/i.test(error.message) ? "That username is taken. Try another." : error.message);
    if (old.length) sb.storage.from("social").remove(old).catch(() => {}); SP = Object.assign({}, SP, row); SPmap[SP.id] = SP; closeSheet(); haptic("ok"); drawMe0(); drawSocial(); if (isNew) { dmPoll(); loadSpots(); } if (isNew) { confetti(); toast("You're in. Add some friends."); } else openProfile(U.id); }
  catch (er) { haptic("err"); toast(er.message, 1); } finally { busy(sv, false); } });
function cropTo(file, w, h) { return new Promise((res, rej) => { const url = URL.createObjectURL(file), im = new Image(); im.onload = () => { const k = Math.max(w / im.width, h / im.height), c = document.createElement("canvas"); c.width = w; c.height = h; const sw = w / k, sh = h / k; c.getContext("2d").drawImage(im, (im.width - sw) / 2, (im.height - sh) / 2, sw, sh, 0, 0, w, h); URL.revokeObjectURL(url); res(c.toDataURL("image/jpeg", .86)); }; im.onerror = () => rej(new Error("Couldn't read that photo")); im.src = url; }); }

/* ---------- hashtags ---------- */
const TAGRE = /(^|[\s(])#([\p{L}\p{N}_]{2,30})/gu;
const tagHtml = s => esc(s).replace(TAGRE, (m, a, t) => `${a}<button type="button" class="htag" data-tag="${t}">#${t}</button>`);
async function openTag(t) { haptic(); openSheet(`<h3 style="margin-top:0">#${esc(t)}</h3><div id="tagL"><div class="skel"></div></div>`, null, 1);
  const { data } = await sb.from("posts").select("*").ilike("caption", "%#" + t.replace(/[%_\\]/g, "\\$&") + "%").order("created_at", { ascending: false }).limit(60), rows = (data || []).filter(x => [...String(x.caption || "").matchAll(TAGRE)].some(m => m[2].toLowerCase() === t.toLowerCase()));
  await getPeople(rows.map(x => x.user_id).filter(i => !SPmap[i])); await signUrls([...rows.map(x => x.media_path), ...rows.map(x => (SPmap[x.user_id] || {}).avatar_path)]); if (!$("tagL")) return;
  $("tagL").innerHTML = rows.length ? `<p class="mute small">${rows.length} post${rows.length === 1 ? "" : "s"} you can see</p>` + rows.map(x => { const u = SPmap[x.user_id] || {}, url = x.media_path && urlCache[x.media_path]; return `<div class="tgp"><div class="tgp-h" data-prof="${esc(x.user_id)}">${AV(u, "sm")}<b>${esc(u.display_name || u.username || "Someone")}</b><small>${ago(x.created_at)}</small></div>${url ? (x.media_type === "video" ? `<video src="${esc(url)}" controls muted playsinline preload="metadata"></video>` : `<img src="${esc(url)}" alt="" loading="lazy">`) : ""}<p>${tagHtml(x.caption || "")}</p></div>`; }).join("") : `<div class="fe-empty"><b>Nothing here yet</b><small>Use #${esc(t)} in a post and it shows up.</small></div>`; }
document.addEventListener("click", e => { const b = e.target.closest("[data-tag]"); if (b) { e.stopPropagation(); openTag(b.dataset.tag); } const a = e.target.closest("[data-tagadd]"); if (a) { const c = $("pCap"); haptic(); c.value = (c.value.trimEnd() + " #" + a.dataset.tagadd + " ").trimStart(); c.focus(); a.remove(); } });

/* ---------- big videos: the phone shrinks them before they go up ---------- */
const VMAX = 48e6;
async function shrinkVideo(file, onP) { // plays the clip once and records it smaller. Takes as long as the clip
  const v = document.createElement("video"), url = URL.createObjectURL(file); v.src = url; v.playsInline = true; v.preload = "auto"; v.style.cssText = "position:fixed;left:-9999px;width:2px;height:2px"; document.body.appendChild(v);
  let ac = null, raf = 0; const done = () => { cancelAnimationFrame(raf); v.pause(); v.remove(); URL.revokeObjectURL(url); if (ac) ac.close().catch(() => {}); };
  try { await new Promise((ok, no) => { v.onloadedmetadata = ok; v.onerror = () => no(new Error("Couldn't read that video.")); setTimeout(() => no(new Error("Couldn't read that video.")), 20000); });
    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) throw new Error("This phone can't shrink videos here. Trim it under 48 MB and try again."); if (!(v.duration < 181)) throw new Error("3 minutes max. Trim it and try again.");
    const k = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight)), c = document.createElement("canvas"); c.width = Math.round(v.videoWidth * k / 2) * 2; c.height = Math.round(v.videoHeight * k / 2) * 2; const g = c.getContext("2d"), st = c.captureStream(30);
    try { ac = new (window.AudioContext || window.webkitAudioContext)(); await ac.resume(); const dst = ac.createMediaStreamDestination(); ac.createMediaElementSource(v).connect(dst); dst.stream.getAudioTracks().forEach(t => st.addTrack(t)); } catch (e) { v.muted = true; }
    const type = ["video/mp4", "video/webm;codecs=vp9,opus", "video/webm"].find(t => MediaRecorder.isTypeSupported(t)) || "", rec = new MediaRecorder(st, { mimeType: type || undefined, videoBitsPerSecond: Math.min(5e6, 40e6 * 8 / Math.max(8, v.duration)), audioBitsPerSecond: 128000 }), parts = []; rec.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
    const end = new Promise(r => rec.onstop = r), fin = new Promise((ok, no) => { v.onended = ok; v.onerror = no; }); const draw = () => { g.drawImage(v, 0, 0, c.width, c.height); onP(v.currentTime / v.duration); raf = requestAnimationFrame(draw); };
    await v.play(); rec.start(1000); draw(); await fin; rec.stop(); await end; const t = (type || "video/mp4").split(";")[0], b = new Blob(parts, { type: t }); if (!b.size || b.size > 50e6) throw new Error("Couldn't get that small enough. Trim it and try again."); return new File([b], "video." + (t.includes("webm") ? "webm" : "mp4"), { type: t }); } finally { done(); } }
let PF = null;
function openComposer() { haptic(); PF = null; const minor = isMinor(P && P.answers), used = [...new Set(FEED.flatMap(x => [...String(x.caption || "").matchAll(TAGRE)].map(m => m[2].toLowerCase())))].slice(0, 5), tags = [...new Set([...used, "lockedin", "gym", "dayone", "progress", "sidehustle", "mealprep"])].slice(0, 8);
  openSheet(`<div class="set"><h3>New post</h3><button type="button" class="pdrop" id="pPick"><svg class="ic" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 8"/></svg><b>Add a photo or video</b><small>Full size photos. Videos up to 3 minutes, even huge files.</small></button>
    <label class="field"><span>Caption</span><textarea id="pCap" maxlength="500" placeholder="Day 12. Showed up anyway. #lockedin"></textarea></label><div class="hscroll tagq">${tags.map(t => `<button type="button" class="chip" data-tagadd="${esc(t)}">#${esc(t)}</button>`).join("")}</div>
    ${minor ? `<p class="mute small">Your posts are visible to your friends.</p>` : `<div class="seg" id="pVis" style="--n:2"><i></i><button type="button" class="on" data-v="friends">Friends</button><button type="button" data-v="public">Everyone</button></div>`}
    <div class="upbar" id="upBar" hidden><i></i></div><p class="mute small" id="upTx" hidden></p><button class="btn acc big" type="button" id="pGo"><span class="bl">Post</span><span class="spin"></span></button></div>`, () => { const s = $("pVis"); if (s) segTo(s, 0); }, 1); }
document.addEventListener("click", async e => {
  const v = e.target.closest("#pVis button"); if (v) { segTo($("pVis"), [...v.parentElement.querySelectorAll("button")].indexOf(v)); haptic(); }
  if (e.target.closest("#pPick")) { const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/*,video/*"; inp.onchange = async () => { const f = inp.files[0]; if (!f) return;
      if (f.type.startsWith("video")) { if (f.size > 2e9) { toast("That one's over 2 GB. Trim it first.", 1); return; } PF = { file: f, type: "video", big: f.size > VMAX, url: URL.createObjectURL(f) }; }
      else { try { const im = await shrink(f, 2160); PF = { data: im.data, type: "image", url: im.data }; } catch (er) { toast(er.message, 1); return; } }
      if (!$("pPick")) return; $("pPick").innerHTML = PF.type === "video" ? `<video src="${PF.url}" playsinline muted autoplay loop></video>` : `<img src="${PF.url}" alt="">`; $("pPick").classList.add("has"); if (PF.big) { $("upTx").hidden = false; $("upTx").textContent = `${Math.round(f.size / 1e6)} MB. The app shrinks it first, which takes about as long as the video. Keep this open.`; } haptic("ok"); }; inp.click(); }
  const go = e.target.closest("#pGo"); if (!go) return; const cap = $("pCap").value.trim(); if (!PF && !cap) { haptic("err"); toast("Add a photo, video or caption.", 1); return; }
  busy(go, true); const bar = $("upBar"), fill = bar.firstElementChild; bar.hidden = false; fill.style.width = "10%"; const vis = $("pVis") ? ($("pVis").querySelector("button.on") || {}).dataset.v || "friends" : "friends";
  try { let path = null; if (PF) { if (PF.big) { const pv = $("pPick").querySelector("video"); if (pv) pv.pause(); PF.file = await shrinkVideo(PF.file, p => { fill.style.width = 5 + p * 60 + "%"; }); PF.big = false; }
      path = U.id + "/post-" + Date.now() + (PF.type === "video" ? "." + ((PF.file.name.split(".").pop() || "mp4").toLowerCase().replace(/[^a-z0-9]/g, "") || "mp4") : ".jpg");
      const body = PF.type === "video" ? PF.file : toBlob(PF.data); fill.style.width = "72%";
      const up = await sb.storage.from("social").upload(path, body, { contentType: PF.type === "video" ? (PF.file.type || "video/mp4") : "image/jpeg" }); if (up.error) throw up.error; urlCache[path] = PF.url; }
    fill.style.width = "90%"; const { data, error } = await sb.from("posts").insert({ user_id: U.id, caption: cap || null, media_path: path, media_type: PF ? PF.type : null, visibility: vis }).select().single(); if (error) { if (path) sb.storage.from("social").remove([path]).catch(() => {}); throw error; } pushNote({ type: "post", id: data.id });
    fill.style.width = "100%"; FEED.unshift(Object.assign(data || {}, { _likes: 0, _cm: 0 })); await wait(250); closeSheet(); haptic("ok"); confetti(); renderFeed(); didThing("sh"); toast("Posted"); }
  catch (er) { bar.hidden = true; if (!await modErr(er)) { haptic("err"); toast(er.message || "Upload failed", 1); } } busy(go, false); });

/* ---------- stickers + GIFs, used by comments and messages ----------
   att is one of: wk:name (built in), gif:url (KLIPY), st:id (someone's own sticker, checked by the server) */
const WKS = { locked: ["LOCKED IN", "zoom", "#c6f432", "#101210"], bigw: ["BIG W", "bounce", "#ffd84d", "#2a1c00"], l: ["take the L", "tilt", "#ff6a4d", "#fff"], lfg: ["LET'S GOOO", "shake", "#ff8db4", "#2b0714"], up: ["GET UP", "bounce", "#74dcff", "#04212c"], again: ["AGAIN.", "zoom", "#f1f3ec", "#101210"], respect: ["respect", "wave", "#b69bff", "#150a33"], cap: ["that's cap", "tilt", "#4d8dff", "#fff"], sheesh: ["SHEEESH", "stretch", "#ffb054", "#2b1500"], dayone: ["DAY ONE", "flip", "#8fd6ae", "#062014"], sleepy: ["go to sleep", "wave", "#9db4ff", "#0a1233"], caught: ["caught slacking", "shake", "#ffd84d", "#2a1c00"], proud: ["proud of you", "beat", "#ff8db4", "#2b0714"], noexc: ["NO EXCUSES", "zoom", "#ff5a4d", "#fff"], crying: ["I'M CRYING", "shake", "#74dcff", "#04212c"], bet: ["bet.", "bounce", "#c6f432", "#101210"] };
const wkHtml = k => { const w = WKS[k]; return w ? `<span class="wk wk-${w[1]}" style="--wb:${w[2]};--wi:${w[3]}"><b>${w[0]}</b></span>` : ""; };
let STK = {}, GP = null;
const gifOk = u => /^https:\/\/([a-z0-9-]+\.)*klipy\.(com|co)\/[A-Za-z0-9._~/%?=&+-]+$/.test(u);
function attHtml(a) { if (!a) return ""; if (a.startsWith("wk:")) return `<span class="att">${wkHtml(a.slice(3))}</span>`; if (a.startsWith("gif:")) { const u = a.slice(4); return gifOk(u) ? `<span class="att"><img src="${esc(u)}" alt="GIF" loading="lazy" referrerpolicy="no-referrer"></span>` : ""; } const s = STK[a.slice(3)], u = s && urlCache[s.path]; return `<span class="att">${u ? `<img src="${esc(u)}" alt="Sticker" data-stk3="${esc(s.id)}">` : `<i class="att-x">sticker removed</i>`}</span>`; }
const attTxt = a => !a ? "" : a.startsWith("gif:") ? "Sent a GIF" : a.startsWith("wk:") ? (WKS[a.slice(3)] || ["Sticker"])[0] : "Sent a sticker";
async function loadAtts(L) { const ids = [...new Set(L.filter(a => a && a.startsWith("st:")).map(a => a.slice(3)))].filter(i => !STK[i]); if (ids.length) { const { data } = await sb.from("stickers").select("*").in("id", ids); (data || []).forEach(s => STK[s.id] = s); } await signUrls(L.filter(a => a && a.startsWith("st:")).map(a => (STK[a.slice(3)] || {}).path)); }
/* the picker: opens under an input. pick(att) is called with what they chose */
function gifPanel(host, pick) { if (GP && GP.host === host && host.innerHTML) { host.innerHTML = ""; GP = null; return; } GP = { host, pick, tab: "stk", q: "", items: [], pos: "", n: 0 };
  host.innerHTML = `<div class="gp"><div class="gp-t">${[["stk", "Stickers"], ["gif", "GIFs"], ["meme", "Memes"]].map(([k, n]) => `<button type="button" data-gpt="${k}" class="${k === "stk" ? "on" : ""}">${n}</button>`).join("")}<button type="button" class="gp-up" data-gpup>${xi("plus")}Yours</button></div><input class="gp-q" id="gpQ" placeholder="Search KLIPY" enterkeyhint="search" autocomplete="off" hidden><div class="gp-b" id="gpB"></div></div>`; gpDraw(); }
async function gpDraw() { const g = GP, b = $("gpB"); if (!g || !b) return; $("gpQ").hidden = g.tab === "stk"; const my = ++g.n;
  if (g.tab === "stk") { const wk = Object.keys(WKS).map(k => `<button type="button" class="gp-i wkb" data-att="wk:${k}" aria-label="${esc(WKS[k][0])}">${wkHtml(k)}</button>`).join(""); b.innerHTML = `<div id="gpMine"></div><p class="set-lbl">Wakora pack</p><div class="gp-g">${wk}</div>`;
    const { data } = await sb.from("stickers").select("*").in("user_id", [U.id, ...friendIds()]).order("created_at", { ascending: false }).limit(60); const L = data || []; L.forEach(s => STK[s.id] = s); await signUrls(L.map(s => s.path)); if (GP !== g || my !== g.n || !$("gpMine")) return;
    $("gpMine").innerHTML = L.length ? `<p class="set-lbl">Yours and your friends'</p><div class="gp-g">${L.map(s => urlCache[s.path] ? `<button type="button" class="gp-i" data-att="st:${esc(s.id)}"><img src="${esc(urlCache[s.path])}" alt="Sticker" loading="lazy">${s.user_id === U.id ? `<em data-stkx="${esc(s.id)}" role="button" aria-label="Delete">×</em>` : ""}</button>` : "").join("")}</div>` : ""; return; }
  b.innerHTML = `<div class="gp-g">${"<i class='skel gp-s'></i>".repeat(6)}</div>`;
  try { const r = await ai("gifs", { q: g.q, kind: g.tab }); if (GP !== g || my !== g.n || !$("gpB")) return; if (r.off) { b.innerHTML = `<div class="fe-empty"><b>GIF search isn't switched on yet</b><small>${MEM && MEM.no === 1 ? "Founder: get a free key at partner.klipy.com, then add it in Supabase as a secret named KLIPY_KEY." : "Stickers work right now, and you can add your own GIF with + Yours."}</small></div>`; return; }
    g.items = r.items || []; g.pos = r.next || ""; b.innerHTML = g.items.length ? gpGifs(g.items) + (g.pos ? `<button type="button" class="btn text" data-gpmore>More</button>` : "") + `<p class="gp-by">Powered by KLIPY</p>` : `<div class="fe-empty"><b>Nothing for that</b><small>Try another word.</small></div>`; }
  catch (er) { if (GP === g && my === g.n && $("gpB")) b.innerHTML = `<p class="ferr">${esc(er.message)}</p>`; } }
const gpGifs = L => `<div class="gp-m">${L.filter(x => gifOk(x.s) && gifOk(x.b)).map(x => `<button type="button" class="gp-i" data-att="gif:${esc(x.b)}" style="aspect-ratio:${x.w > 1 ? x.w + "/" + x.h : "1"}"><img src="${esc(x.s)}" alt="${esc(x.t || "GIF")}" loading="lazy" referrerpolicy="no-referrer"></button>`).join("")}</div>`;
const b64Of = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1]); r.onerror = no; r.readAsDataURL(blob); });
function uploadSticker() { const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/*"; inp.onchange = async () => { const f = inp.files[0]; if (!f) return; const g = GP, b = $("gpB");
    try { let file; if (f.type === "image/gif") { if (f.size > 3e6) throw new Error("Keep GIFs under 3 MB."); file = await b64Of(f); } else { const url = URL.createObjectURL(f), im = new Image(); await new Promise((ok, no) => { im.onload = ok; im.onerror = () => no(new Error("Couldn't read that picture.")); im.src = url; }); const k = Math.min(1, 400 / Math.max(im.width, im.height)), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k)); c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url); file = c.toDataURL("image/png").split(",")[1]; }
      if (b) b.innerHTML = `<div class="gp-chk"><i></i><b>Checking your sticker</b><small>Every upload gets looked at before anyone sees it. A few seconds.</small></div>`; const r = await ai("sticker", { file });
      if (!r.ok) { haptic("err"); toast("That one can't go up" + (r.why ? ": " + r.why : "") + ".", 1); } else { STK[r.sticker.id] = r.sticker; haptic("ok"); toast("Sticker added"); } }
    catch (er) { haptic("err"); toast(er.message, 1); } if (GP === g && g) { g.tab = "stk"; document.querySelectorAll("[data-gpt]").forEach(x => x.classList.toggle("on", x.dataset.gpt === "stk")); gpDraw(); } }; inp.click(); }
let gpT = null;
document.addEventListener("input", e => { if (e.target.id !== "gpQ" || !GP) return; clearTimeout(gpT); const v = e.target.value.trim(); gpT = setTimeout(() => { if (GP) { GP.q = v; gpDraw(); } }, 450); });
document.addEventListener("click", async e => { const T = e.target;
  const x = T.closest("[data-stkx]"); if (x) { e.stopPropagation(); if (!x.dataset.sure) { x.dataset.sure = 1; x.textContent = "sure?"; haptic("err"); return; } await sb.rpc("sticker_del", { sid: x.dataset.stkx }); delete STK[x.dataset.stkx]; haptic("ok"); gpDraw(); return; }
  const s3 = T.closest("[data-stk3]"); if (s3 && MEM && MEM.no === 1) { if (!s3.dataset.sure) { s3.dataset.sure = 1; toast("Founder: tap it again to remove this sticker for everyone."); return; } await sb.rpc("sticker_del", { sid: s3.dataset.stk3 }); delete STK[s3.dataset.stk3]; s3.outerHTML = `<i class="att-x">sticker removed</i>`; haptic("ok"); return; }
  const t = T.closest("[data-gpt]"); if (t && GP) { haptic(); GP.tab = t.dataset.gpt; document.querySelectorAll("[data-gpt]").forEach(y => y.classList.toggle("on", y === t)); gpDraw(); return; }
  if (T.closest("[data-gpup]")) { haptic(); uploadSticker(); return; }
  const mo = T.closest("[data-gpmore]"); if (mo && GP) { const g = GP; mo.disabled = true; try { const r = await ai("gifs", { q: g.q, kind: g.tab, pos: g.pos }); if (GP !== g) return; g.pos = r.next || ""; mo.insertAdjacentHTML("beforebegin", gpGifs(r.items || [])); if (!g.pos) mo.remove(); } catch (er) { toast(er.message, 1); } mo.disabled = false; return; }
  const a = T.closest("[data-att]"); if (a && GP) { const p = GP.pick; haptic(); GP.host.innerHTML = ""; GP = null; p(a.dataset.att); } });

/* comments */
let CMP = null;
async function openComments(id) { haptic(); CMP = id; openSheet(`<h3>Comments</h3><div id="cmList"><div class="skel sm"></div></div><div class="cm-in"><button type="button" class="gifb" id="cmGif" aria-label="GIFs and stickers">GIF</button><input id="cmIn" maxlength="300" placeholder="Say something" enterkeyhint="send"><button class="btn acc sm" type="button" id="cmGo">Send</button></div><div id="cmGp"></div>`, null, 1);
  const { data } = await sb.from("post_comments").select("*").eq("post_id", id).order("created_at"); const rows = data || [], need = [...new Set(rows.map(r => r.user_id))].filter(u => !SPmap[u]);
  await getPeople(need); await Promise.all([signUrls(rows.map(r => (SPmap[r.user_id] || {}).avatar_path)), loadAtts(rows.map(r => r.att))]);
  if (CMP !== id || !$("cmList")) return; $("cmList").innerHTML = rows.length ? rows.map(cmRow).join("") : `<p class="mute small" id="cmNone">No comments yet. Be first.</p>`; }
const cmRow = r => { const u = SPmap[r.user_id] || {}, mine = r.user_id === U.id; return `<div class="cm"${mine ? "" : ""}><span data-prof="${esc(r.user_id)}">${AV(u, "sm")}</span><div><b>${esc(u.username || "someone")}</b> ${tagHtml(r.body || "")}${attHtml(r.att)}<small>${ago(r.created_at)}${r.id ? (mine ? ` · <button type="button" class="rlink" data-cmdel="${esc(r.id)}">Delete</button>` : ` · <button type="button" class="rlink" data-rcm="${esc(r.id)}" data-uid="${esc(r.user_id)}">Report</button>`) : ""}</small></div></div>`; };
async function sendComment(att) { const t = att ? "" : $("cmIn").value.trim(), pid = CMP; if ((!t && !att) || !pid) return; if (!att) $("cmIn").value = "";
  const row = { post_id: pid, user_id: U.id, body: t }; if (att) row.att = att; const { data, error } = await sb.from("post_comments").insert(row).select().single(); if (error) { if (!await modErr(error)) toast(error.message, 1); if (!att && $("cmIn")) $("cmIn").value = t; return; } pushNote({ type: "comment", id: data.id });
  haptic("ok"); await loadAtts([att]); const n = $("cmNone"); if (n) n.remove(); if ($("cmList")) { $("cmList").insertAdjacentHTML("beforeend", cmRow(data || Object.assign({ created_at: new Date().toISOString() }, row))); $("cmList").lastElementChild.scrollIntoView({ block: "nearest", behavior: RM ? "auto" : "smooth" }); } const x = FEED.find(y => y.id === pid); if (x) { x._cm = (x._cm || 0) + 1; renderFeed(); if (x.user_id !== U.id) didThing("hy", 1); } }
document.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.id === "cmIn") { e.preventDefault(); sendComment(); } if (e.key === "Enter" && !e.shiftKey && e.target.id === "dmIn" && matchMedia("(hover:hover)").matches) { e.preventDefault(); sendDm(); } });
document.addEventListener("click", async e => { const T = e.target; if (T.closest("#cmGo")) sendComment(); if (T.closest("#cmGif")) { haptic(); document.activeElement && document.activeElement.blur(); gifPanel($("cmGp"), a => sendComment(a)); $("cmGp").scrollIntoView({ block: "end", behavior: RM ? "auto" : "smooth" }); }
  const d = T.closest("[data-cmdel]"); if (d) { if (!d.dataset.sure) { d.dataset.sure = 1; d.textContent = "Tap again"; haptic("err"); return; } await sb.from("post_comments").delete().eq("id", d.dataset.cmdel); d.closest(".cm").remove(); haptic("ok"); const x = FEED.find(y => y.id === CMP); if (x && x._cm) { x._cm--; renderFeed(); } } });

/* ---------- messages: friends only ---------- */
let DM = null, dmT = null, INB = [];
async function dmPoll() { if (!U || !SP || document.visibilityState === "hidden") return; const { data, error } = await sb.rpc("dm_inbox"); if (error || !U) return; INB = data || []; DMN = INB.reduce((s, x) => s + (+x.unread || 0), 0); dmBadge(); if (DM === "") drawInbox(); }
function dmBadge() { const b = $("dmN"); if (b) { b.hidden = !DMN; b.textContent = DMN > 9 ? "9+" : DMN; } }
function dmShell() { let o = $("dmOv"); if (!o) { o = document.createElement("div"); o.id = "dmOv"; document.body.appendChild(o); } document.body.classList.add("jed-on"); requestAnimationFrame(() => o.classList.add("on")); return o; }
async function openDms() { haptic(); closeSheet(); if (!SP) { openSheet(NOSP); return; } DM = ""; clearInterval(dmT); dmShell().innerHTML = `<div class="dm-h"><button type="button" id="dmX" aria-label="Close">${xi("back")}</button><b>Messages</b><button type="button" id="dmNew" aria-label="New message">${xi("plus")}</button></div><div class="dm-l" id="dmL"><div class="skel sm"></div><div class="skel sm"></div></div>`; await dmPoll(); drawInbox(); }
async function drawInbox() { const L = INB; await getPeople([...L.map(x => x.o), ...friendIds()].filter(i => !SPmap[i])); await signUrls([...L.map(x => x.o), ...friendIds()].map(i => (SPmap[i] || {}).avatar_path)); if (DM !== "" || !$("dmL")) return; const fresh = friendIds().filter(i => !L.some(x => x.o === i));
  $("dmL").innerHTML = (L.length ? L.map(x => { const u = SPmap[x.o] || {}; return `<button type="button" class="dm-r${+x.unread ? " un" : ""}" data-dm="${esc(x.o)}">${AV(u)}<span><b>${esc(u.display_name || u.username || "Someone")}</b><small>${x.mine ? "You: " : ""}${esc((x.body || attTxt(x.att)).slice(0, 60))}</small></span><em>${ago(x.at)}${+x.unread ? `<i>${x.unread}</i>` : ""}</em></button>`; }).join("") : `<div class="fe-empty"><b>No messages yet</b><small>${fresh.length ? "Pick a friend and say something." : "Add friends first. You can only message people who accepted you."}</small></div>`) + (fresh.length ? `<p class="set-lbl">Start one</p><div class="hscroll dm-f">${fresh.map(i => { const u = SPmap[i] || {}; return `<button type="button" data-dm="${esc(i)}">${AV(u)}<small>${esc((u.display_name || u.username || "").split(" ")[0])}</small></button>`; }).join("")}</div>` : "") + (friendIds().length ? "" : `<button type="button" class="btn acc" id="dmAdd" style="margin-top:14px">Find friends</button>`); }
let DMR = [], dmTmp = [];
async function openDm(id) { haptic(); closeSheet(); await getPeople([id]); const u = SPmap[id]; if (!u) return; await signUrls([u.avatar_path]); DM = id; DMR = []; dmTmp = []; GP = null;
  dmShell().innerHTML = `<div class="dm-h"><button type="button" id="dmB" aria-label="Back">${xi("back")}</button><button type="button" class="dm-u" data-prof="${esc(id)}">${AV(u, "sm")}<span><b>${esc(u.display_name || u.username)}</b><small>${liveStreak(u) ? liveStreak(u) + " day streak" : "@" + esc(u.username)}</small></span></button></div><div class="dm-b" id="dmBox"><div class="skel sm"></div></div><div id="dmGp"></div><div class="dm-in" id="dmBar"><button type="button" class="gifb" id="dmGif" aria-label="GIFs and stickers">GIF</button><textarea id="dmIn" rows="1" maxlength="1000" placeholder="Message"></textarea><button type="button" class="dm-go" id="dmGo" aria-label="Send">${xi("send")}</button></div>`;
  await dmLoad(1); clearInterval(dmT); dmT = setInterval(() => dmLoad(), 4000); }
async function dmLoad(first) { const id = DM; if (!id || document.visibilityState === "hidden") return; const { data, error } = await sb.rpc("dm_thread", { o: id, before: null }); if (DM !== id || !$("dmBox")) return; if (error) { if (first) $("dmBox").innerHTML = `<p class="ferr">Couldn't load this. Check your connection.</p>`; return; }
  const rows = data.rows || [], sig = rows.map(r => r.id + (r.read_at ? 1 : 0)).join(); if (!first && sig === openDm.sig) return; openDm.sig = sig; await loadAtts(rows.map(r => r.att)); if (DM !== id || !$("dmBox")) return; DMR = rows; dmTmp = dmTmp.filter(t => t.bad || !rows.some(r => r.id === t.rid)); $("dmBar").hidden = !data.can; drawThreadB(!data.can, first);
  if (rows.some(r => r.user_id === id && !r.read_at)) { sb.rpc("dm_seen", { o: id }).then(() => dmPoll()); } }
function drawThreadB(shut, jump) { const b = $("dmBox"); if (!b) return; const low = jump || b.scrollHeight - b.scrollTop - b.clientHeight < 140, all = [...DMR, ...dmTmp]; let pd = "", h = ""; const last = DMR.filter(r => r.user_id === U.id).pop();
  all.forEach((r, i) => { const d = new Date(r.created_at), ds = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }), me = r.user_id === U.id, nx = all[i + 1]; if (ds !== pd) { h += `<p class="dm-d">${d.toDateString() === new Date().toDateString() ? "Today" : ds}</p>`; pd = ds; } h += `<div class="dm-m${me ? " me" : ""}${nx && nx.user_id === r.user_id ? " mid" : ""}${r.bad ? " bad" : ""}" data-m="${esc(r.id)}">${r.body ? `<p>${esc(r.body)}</p>` : ""}${attHtml(r.att)}${r.bad ? "<small>Not sent. Tap to retry.</small>" : last && r.id === last.id && !dmTmp.length ? `<small>${r.read_at ? "Seen" : "Sent"} ${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</small>` : ""}</div>`; });
  b.innerHTML = (h || `<div class="fe-empty"><b>Say something</b><small>Only you two can see this.</small></div>`) + (shut ? `<p class="mute small" style="text-align:center">You can only message friends. Add each other again to keep talking.</p>` : ""); if (low) b.scrollTop = b.scrollHeight; }
async function sendDm(att, again) { const id = DM, t = again ? again.body : att ? "" : $("dmIn").value.trim(); if (!id || (!t && !att)) return; if (!att && !again) { $("dmIn").value = ""; dmSize(); } haptic();
  const tmp = again || { id: "t" + Date.now(), user_id: U.id, body: t, att: att || null, created_at: new Date().toISOString() }; tmp.bad = false; if (!again) dmTmp.push(tmp); drawThreadB(0, 1); const row = { user_id: U.id, to_id: id, body: tmp.body }; if (tmp.att) row.att = tmp.att;
  const { data, error } = await sb.from("messages").insert(row).select().single(); if (error || !data) { tmp.bad = true; if (DM === id) drawThreadB(); if (await modErr(error)) dmTmp = dmTmp.filter(x => x !== tmp); else { haptic("err"); toast(/row-level/i.test((error && error.message) || "") ? "You can only message friends." : "Didn't send. Tap it to retry.", 1); } if (DM === id) drawThreadB(); return; }
  tmp.rid = data.id; if (DM === id) { DMR.push(data); dmTmp = dmTmp.filter(x => x !== tmp); openDm.sig = ""; drawThreadB(0, 1); } pushNote({ type: "dm", id: data.id }); }
const dmSize = () => { const b = $("dmIn"); if (b) { b.style.height = "auto"; b.style.height = Math.min(120, b.scrollHeight) + "px"; } };
function closeDms() { haptic(); DM = null; clearInterval(dmT); GP = null; document.body.classList.remove("jed-on"); const o = $("dmOv"); if (o) { o.classList.remove("on"); setTimeout(() => { if (DM === null) o.remove(); }, 280); } dmPoll(); }
document.addEventListener("input", e => { if (e.target.id === "dmIn") dmSize(); });
document.addEventListener("click", async e => { const T = e.target; if (T.closest("#dmBtn")) { openDms(); return; } if (T.closest("#dmX")) { closeDms(); return; } if (T.closest("#dmB")) { openDms(); return; } if (T.closest("#dmNew,#dmAdd")) { closeDms(); openFriends(); return; }
  const d = T.closest("[data-dm]"); if (d) { e.stopPropagation(); openDm(d.dataset.dm); return; } if (T.closest("#dmGo")) { sendDm(); if ($("dmIn")) $("dmIn").focus(); return; }
  if (T.closest("#dmGif")) { haptic(); document.activeElement && document.activeElement.blur(); gifPanel($("dmGp"), a => sendDm(a)); return; }
  const m = T.closest("#dmBox .dm-m"); if (m) { const t = dmTmp.find(x => x.id === m.dataset.m); if (t && t.bad) { sendDm(null, t); return; } const r = DMR.find(x => x.id === m.dataset.m); if (!r) return; haptic(); const old = m.querySelector(".dm-a"); document.querySelectorAll(".dm-a").forEach(x => x.remove()); if (!old) m.insertAdjacentHTML("beforeend", `<span class="dm-a"><button type="button" class="chip" data-dmact="${r.user_id === U.id ? "del" : "rep"}">${r.user_id === U.id ? "Delete for both" : "Report"}</button></span>`); }
  const a = T.closest("[data-dmact]"); if (a) { e.stopPropagation(); } });
document.addEventListener("click", async e => { const a = e.target.closest("[data-dmact]"); if (!a) return; e.stopImmediatePropagation(); const id = a.closest(".dm-m").dataset.m, r = DMR.find(x => x.id === id); if (!a.dataset.sure) { a.dataset.sure = 1; a.textContent = "Tap again"; haptic("err"); return; }
  if (a.dataset.dmact === "del") { await sb.from("messages").delete().eq("id", id); DMR = DMR.filter(x => x.id !== id); openDm.sig = ""; drawThreadB(); haptic("ok"); } else { await sendReport({ message_id: id, user_id: r && r.user_id, reason: "reported a message" }); a.remove(); } }, true);
setInterval(() => { if (curScr === "appScreen" && DM === null) dmPoll(); }, 45000);
addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && U) { if (DM) dmLoad(); else dmPoll(); } });
if (window.visualViewport) { const vv = visualViewport, fit = () => { const el = $("dmOv"); if (!el) return; const kb = innerHeight - vv.height > 120; el.style.height = kb ? vv.height + "px" : ""; el.style.top = kb ? vv.offsetTop + "px" : ""; el.style.bottom = kb ? "auto" : ""; const b = $("dmBox"); if (b && kb) b.scrollTop = b.scrollHeight; }; vv.addEventListener("resize", fit); vv.addEventListener("scroll", fit); }

/* ---------- lock with Face ID ----------
   A passkey made on this phone. It keeps people who pick up the phone out of the app. It isn't a second password: the account still has its own. */
const lkGet = () => { try { return JSON.parse(localStorage.getItem("gu_lock") || "null"); } catch (e) { return null; } };
const lkName = IOS ? "Face ID" : "fingerprint or face";
const rnd = n => crypto.getRandomValues(new Uint8Array(n)), toB = b => btoa(String.fromCharCode(...new Uint8Array(b))), unB = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
let lkOpen = false, lkAway = 0;
async function lkCan() { try { return !!(window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch (e) { return false; } }
async function lkSetup() { try { const c = await navigator.credentials.create({ publicKey: { challenge: rnd(32), rp: { name: "Wakora Lab" }, user: { id: rnd(16), name: (U && U.email) || "wakora", displayName: "Wakora Lab lock" }, pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }], authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" }, timeout: 60000 } }); if (!c) throw 0; localStorage.setItem("gu_lock", JSON.stringify({ id: toB(c.rawId), u: U.id })); haptic("ok"); toast("Locked. It'll ask next time you open the app."); return true; } catch (e) { haptic("err"); toast("That didn't go through. You can turn it on later in Settings.", 1); return false; } }
async function lkCheck() { const k = lkGet(); const r = await navigator.credentials.get({ publicKey: { challenge: rnd(32), allowCredentials: [{ type: "public-key", id: unB(k.id), transports: ["internal"] }], userVerification: "required", timeout: 60000 } }); return !!r && new Uint8Array(r.response.authenticatorData)[32] & 4; }
/* resolves once the person is in */
function lkGate() { const k = lkGet(); if (!k || !U || k.u !== U.id || document.querySelector(".lkx")) return Promise.resolve(); return new Promise(ok => { document.body.classList.add("lkx-on"); const o = document.createElement("div"); o.className = "lkx"; o.innerHTML = `<div class="lkx-c"><span class="lkx-i">${xi("face")}</span><h2>Locked</h2><p>${P && P.name ? esc(P.name) + "'s" : "Your"} lab. Nobody else gets in.</p><button type="button" class="btn acc big" id="lkGo">Unlock${IOS ? " with Face ID" : ""}</button><button type="button" class="btn text" id="lkPw">Use my password</button><form id="lkF" hidden><input type="password" id="lkP" autocomplete="current-password" placeholder="Your password"><button class="btn" type="submit"><span class="bl">Unlock</span><span class="spin"></span></button><button type="button" class="linkbtn" id="lkOut">Sign out instead</button></form></div>`; document.body.appendChild(o);
    const inn = () => { haptic("ok"); lkOpen = true; o.classList.add("out"); document.body.classList.remove("lkx-on"); setTimeout(() => o.remove(), 420); ok(); }; let busyL = 0;
    const tryIt = async auto => { if (busyL) return; busyL = 1; try { if (await lkCheck()) { inn(); return; } } catch (e) { if (!auto) { haptic("err"); o.querySelector(".lkx-i").classList.add("no"); setTimeout(() => o.querySelector(".lkx-i") && o.querySelector(".lkx-i").classList.remove("no"), 500); } } busyL = 0; };
    o.querySelector("#lkGo").onclick = () => { haptic(); tryIt(); }; o.querySelector("#lkPw").onclick = () => { haptic(); o.querySelector("#lkF").hidden = false; o.querySelector("#lkPw").hidden = true; o.querySelector("#lkP").focus(); };
    o.querySelector("#lkF").onsubmit = async ev => { ev.preventDefault(); const b = o.querySelector("#lkF .btn"); busy(b, true); const { error } = await sb.auth.signInWithPassword({ email: U.email, password: o.querySelector("#lkP").value }); busy(b, false); if (error) { haptic("err"); toast("That password isn't right.", 1); return; } inn(); };
    o.querySelector("#lkOut").onclick = async () => { try { localStorage.removeItem("gu_lock"); } catch (e) {} await sb.auth.signOut(); location.reload(); }; setTimeout(() => tryIt(1), 350); }); }
addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") { if (!document.querySelector(".lkx")) lkAway = Date.now(); } else if (lkAway && Date.now() - lkAway > 120000 && curScr === "appScreen") { lkAway = 0; lkGate(); } else lkAway = 0; });
/* asked once, after the first real open */
async function lkAsk() { if (DEMO || !U || lkGet()) return; let a = 0; try { a = localStorage.getItem("gu_lkask"); } catch (e) {} if (a || !(STANDALONE || !IOS) || !await lkCan() || document.body.matches(".sheet-on,.tour-on,.jed-on") || !store.get("gu_tour", 0)) return; try { localStorage.setItem("gu_lkask", "1"); } catch (e) {} lkSheet(); }
function lkSheet() { openSheet(`<div class="tr-ask"><span class="tr-i">${xi("face")}</span><h3>Lock the app with ${lkName}?</h3><p class="mute">Your journal, money and messages are in here. With this on, opening Wakora Lab needs your face.</p><button class="btn acc big" type="button" id="lkYes">Turn it on</button><button class="btn text" type="button" id="lkNo">No thanks</button><p class="mute small">${IOS ? "Your iPhone will ask to save a passkey. That's the lock. " : ""}You can change this in Settings.</p></div>`); }
document.addEventListener("click", async e => { const T = e.target; if (T.closest("#lkYes")) { closeSheet(); await lkSetup(); } if (T.closest("#lkNo")) { haptic(); closeSheet(); } });
document.addEventListener("change", async e => { if (e.target.id !== "stLock") return; const c = e.target; if (c.checked) { if (!await lkCan()) { c.checked = false; toast("This device doesn't have " + lkName + " set up.", 1); return; } c.checked = await lkSetup(); } else { try { if (await lkCheck()) { localStorage.removeItem("gu_lock"); haptic("ok"); toast("Lock is off"); return; } } catch (er) {} c.checked = true; toast("Unlock first to turn it off.", 1); } });

/* ---------- journal: a 60 second check-in, your entries, and what they add up to ---------- */
let jTab = "today", jCalOn = false, jRange = 30, CK = null;
const FACT = ["Sleep", "Training", "Food", "School", "Work", "Money", "Friends", "Family", "Love", "Phone", "Alone time", "Weather", "Health", "Progress"];
const ckOf = k => JR.find(x => x.day === k && x.kind === "checkin");
const ckPart = (x, l) => { const m = x && String(x.body).split("\n").find(s => s.startsWith(l + ": ")); return m ? m.slice(l.length + 2) : ""; };
const CKL = ["Best part", "Got in the way", "For tomorrow"];
const moodOn = k => { const L = JR.filter(x => x.day === k && x.mood); return L.length ? L.reduce((s, x) => s + x.mood, 0) / L.length : 0; };
function dayFacts(k) { const r = D[k] || {}, f = []; if (N() && doneOf(k)) f.push([xi("star"), `${doneOf(k)} of ${N()} habits`]); if (r.gym) f.push([xi("train"), "Trained"]); if (waterOz(r)) f.push([xi("drop"), wShow(waterOz(r)) + " " + WU()]); if ((r.log || []).length) f.push([xi("food"), `${r.log.length} meal${r.log.length > 1 ? "s" : ""}`]); const p = PR && 0; return f; }
function drawJournal() { if (!$("jBody")) return; if ($("hmTiles")) drawTiles(); $("jDate").textContent = kd(today).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }); segTo($("jSeg"), ["today", "list", "stats"].indexOf(jTab)); const b = $("jBody");
  if (jTab === "today") jDrawToday(b); else if (jTab === "list") { b.innerHTML = `<div class="jx-s"><div class="fsearch j-search"><svg class="ic" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><input id="jQ" placeholder="Search your journal" autocorrect="off" value="${esc(jQs)}"></div><button type="button" class="chip${jCalOn ? " on" : ""}" id="jCalB" aria-label="Calendar">${xi("cal")}</button></div><div class="card j-cal" id="jCal"${jCalOn ? "" : " hidden"}></div><div class="ptabs hscroll" id="jTabs"></div><div id="jList"></div>`; drawJCal(); drawJList(); } else jDrawStats(b); }
function jDrawToday(b) { const c = ckOf(today), y = ckOf(shift(today, -1)), yt = ckPart(y, "For tomorrow"), ya = y && y.tags.includes("did it") ? 1 : y && y.tags.includes("skipped it") ? 2 : 0, facts = dayFacts(today), st = jStreak(), free = JR.filter(x => x.day === today && x !== c), past = [365, 180, 90, 30].map(n => JR.find(x => x.day === shift(today, -n) && x.body.trim())).find(Boolean);
  let wk = ""; for (let i = 6; i >= 0; i--) { const k = shift(today, -i), m = Math.round(moodOn(k)); wk += `<button type="button" class="jx-d${i ? "" : " nw"}" data-jxd="${k}">${m ? face(m) : `<i>${kd(k).getDate()}</i>`}<small>${kd(k).toLocaleDateString(undefined, { weekday: "short" }).slice(0, 2)}</small></button>`; }
  b.innerHTML = `<div class="jx-w">${wk}</div>
    ${yt && !ya ? `<div class="card jx-y"><div class="kicker">Yesterday you said</div><p>${esc(yt)}</p><div class="pr"><button type="button" class="btn acc sm" data-jxy="1">Did it</button><button type="button" class="btn ghost sm" data-jxy="0">Didn't</button></div></div>` : ""}
    ${c ? `<div class="card jx-pg" style="--mc:${MOOD[c.mood || 3][1]}"><div class="jx-ph">${face(c.mood || 3, "md lgf")}<div><div class="kicker">Today's page</div><b>${MOOD[c.mood || 3][0]}</b><small>${c.tags.filter(t => t !== "did it" && t !== "skipped it").map(esc).join(" · ")}</small></div><button type="button" class="chip" data-ckgo>Edit</button></div>${CKL.map(l => ckPart(c, l) ? `<p><small>${l}</small>${esc(ckPart(c, l))}</p>` : "").join("")}${facts.length ? `<div class="jx-f">${facts.map(f => `<span>${f[0]}${esc(f[1])}</span>`).join("")}</div>` : ""}</div>`
      : `<button type="button" class="jx-go" data-ckgo><span class="jx-fs">${[1, 2, 3, 4, 5].map(n => face(n)).join("")}</span><b>How was today?</b><small>Five taps, about 60 seconds. Skip anything.</small><em>Check in${st ? ` · ${st} day${st > 1 ? "s" : ""} going` : ""}</em></button>`}
    <div class="jx-3"><button type="button" id="jWrite"><span>${VOICE_ON ? IC.mic : IC.pen}</span>${VOICE_ON ? "Talk" : "Write"}</button><button type="button" data-jt="dump"><span>${IC.cloud}</span>Brain dump</button><button type="button" id="jpGo"><span>${xi("star")}</span>Prompt</button><button type="button" id="jMore"><span>${xi("plus")}</span>More</button></div>
    <div class="card j-prompt" id="jPrompt"><div class="kicker">Something to think about</div><p>${esc(promptN())}</p><div class="pr"><button class="btn acc" type="button" id="jpGo2">Answer it</button><button class="btn ghost" type="button" id="jpNext">Another</button></div></div>
    ${free.length ? `<p class="set-lbl">Also today</p>${free.map(jCard).join("")}` : ""}${past ? `<p class="set-lbl">${kd(past.day).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}</p>${jCard(past)}` : ""}<p class="mute small" style="text-align:center">Private. Only you can read it unless you share an entry.</p>`; }
const jCard = x => `<button type="button" class="je" data-je="${esc(x.id)}"><div class="je-h">${x.mood ? face(x.mood) : ""}<b>${esc(jTitle(x))}</b><small>${new Date(x.created_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</small></div>${x.body && x.body.trim() !== jTitle(x) ? `<p>${esc(x.body.slice(0, 220))}</p>` : ""}</button>`;
/* what goes with your good days: needs enough entries to mean anything */
function moodDrivers() { const L = JR.filter(x => x.mood), by = {}; if (L.length < 5) return null; const avg = L.reduce((s, x) => s + x.mood, 0) / L.length, add = (t, m) => { (by[t] = by[t] || []).push(m); }; L.forEach(x => (x.tags || []).forEach(t => { if (!/did it|skipped it/.test(t)) add(t, x.mood); }));
  const ds = [...new Set(L.map(x => x.day))]; [["Gym days", k => (D[k] || {}).gym], ["Days you locked in", lockedOn], ["Water goal days", k => waterOz(D[k] || {}) >= goalOz()]].forEach(([n, f]) => ds.filter(f).forEach(k => add(n, moodOn(k)))); return { avg, L: Object.entries(by).filter(e => e[1].length >= 3).map(([t, a]) => ({ t, n: a.length, d: a.reduce((s, v) => s + v, 0) / a.length - avg })).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 7) }; }
function jDrawStats(b) { const d = moodDrivers(), ml = JR.filter(x => x.mood), ct = [0, 0, 0, 0, 0, 0]; ml.forEach(x => ct[x.mood]++); const mx = Math.max(1, ...ct);
  b.innerHTML = `<div class="j-stats">${[[jStreak(), "day streak"], [JR.filter(x => x.body.trim()).length, "entries"], [JR.reduce((s, x) => s + words(x.body), 0).toLocaleString(), "words"]].map(([a, c]) => `<div><b>${a}</b><small>${c}</small></div>`).join("")}</div>
    <div class="card"><div class="sec-h"><b>Mood</b><div class="rng" id="jRng">${[14, 30, 90].map(n => `<button type="button" data-jr="${n}" class="${jRange === n ? "on" : ""}">${n}d</button>`).join("")}</div></div><div id="jMc"></div></div>
    <div class="card"><b>What goes with your good days</b>${d && d.L.length ? `<p class="mute small">Compared to your usual day. It shows what goes together, not what causes what.</p>${d.L.map(x => `<div class="drv"><span>${esc(x.t)}<small>${x.n} times</small></span><i class="${x.d < 0 ? "lo" : ""}"><u style="width:${Math.min(50, Math.abs(x.d) / 2 * 50).toFixed(0)}%"></u></i><em>${x.d >= 0 ? "+" : "−"}${Math.abs(x.d).toFixed(1)}</em></div>`).join("")}` : `<p class="mute small">Check in on 5 days and this shows what your better days have in common. You're at ${Math.min(5, new Set(ml.map(x => x.day)).size)} of 5.</p>`}</div>
    ${ml.length ? `<div class="card"><b>How often</b><div class="mdist">${[1, 2, 3, 4, 5].map(n => `<div style="--mc:${MOOD[n][1]}"><i style="height:${Math.max(4, ct[n] / mx * 90)}px"></i>${face(n)}<small>${ct[n]}</small></div>`).join("")}</div></div>` : ""}
    <button type="button" class="btn" id="jWeek">${xi("star")}Read my week back to me</button>`; const L = []; for (let i = jRange - 1; i >= 0; i--) { const k = shift(today, -i), m = moodOn(k); L.push({ k, v: m || null }); } trendChart($("jMc"), L, { min: 1, max: 5, fmt: v => MOOD[Math.max(1, Math.min(5, Math.round(v)))][0], unit: "", empty: "Check in for a few days and your line starts here.", ticks: [1, 3, 5] }); }
/* the check-in: one thing per screen */
function openCk() { haptic(); const c = ckOf(today); CK = { i: 0, mood: c ? c.mood : 0, tags: c ? c.tags.filter(t => FACT.includes(t)) : [], t: CKL.map(l => ckPart(c, l)) }; let o = $("ckOv"); if (!o) { o = document.createElement("div"); o.id = "ckOv"; document.body.appendChild(o); } closeSheet(); document.body.classList.add("jed-on"); ckDraw(1); requestAnimationFrame(() => o.classList.add("on")); }
function ckDraw(dir) { const o = $("ckOv"), c = CK; if (!o || !c) return; const Q = [["How was today?", ""], ["What's behind it?", "Pick any that fit."], ["Best part of today?", "Small counts."], ["What got in the way?", "Say it straight. Nobody's reading this."], ["One thing for tomorrow", "You'll get asked about it."]][c.i], ph = ["Finally finished the essay", "Doomscrolled till 1", "Gym before class"][c.i - 2]; o.style.setProperty("--mc", c.mood ? MOOD[c.mood][1] : "var(--acc)");
  o.innerHTML = `<div class="ckf-h"><button type="button" id="ckX" aria-label="Close">${IC.x}</button><div class="ckf-p">${[0, 1, 2, 3, 4].map(i => `<i class="${i <= c.i ? "on" : ""}"></i>`).join("")}</div></div><div class="ckf-b ${dir < 0 ? "bk" : ""}"><h2>${Q[0]}</h2><p class="mute">${Q[1]}</p>${c.i === 0 ? `<div class="ckf-f">${[5, 4, 3, 2, 1].map(n => `<button type="button" data-ckm="${n}" class="${c.mood === n ? "on" : ""}" style="--mc:${MOOD[n][1]}">${face(n, "md lgf")}<b>${MOOD[n][0]}</b></button>`).join("")}</div>` : c.i === 1 ? `<div class="ckf-c">${FACT.map(t => `<button type="button" class="${c.tags.includes(t) ? "on" : ""}" data-ckt="${t}">${t}</button>`).join("")}</div>` : `<textarea id="ckT" maxlength="400" placeholder="${ph}">${esc(c.t[c.i - 2])}</textarea>${VOICE_ON ? `<button type="button" class="micb" data-mic="ckT" aria-label="Say it instead">${IC.mic}</button>` : ""}`}</div>
    <div class="ckf-n">${c.i ? `<button type="button" class="btn ghost" id="ckB" aria-label="Back">${xi("back")}</button><button type="button" class="btn acc big" id="ckN">${c.i === 4 ? "Done" : "Next"}</button>` : ""}</div>`; if (c.i > 1) setTimeout(() => $("ckT") && $("ckT").focus({ preventScroll: true }), 260); }
const ckKeep = () => { if (CK && CK.i > 1 && $("ckT")) CK.t[CK.i - 2] = $("ckT").value.trim().replace(/\s*\n\s*/g, " "); };
function ckSave() { const c = CK; if (!c || !c.mood) return; let x = ckOf(today); const body = CKL.map((l, i) => c.t[i] ? l + ": " + c.t[i] : "").filter(Boolean).join("\n"), keep = x ? x.tags.filter(t => !FACT.includes(t)) : []; if (x) Object.assign(x, { mood: c.mood, body, tags: [...c.tags, ...keep].slice(0, 12) }); else x = newEntry({ kind: "checkin", title: "Check-in", mood: c.mood, body, tags: c.tags.slice(0, 12) }); saveEntry(x).then(() => xpTick()); xpTick(); }
function ckClose() { CK = null; const o = $("ckOv"); document.body.classList.remove("jed-on"); if (o) { o.classList.remove("on"); setTimeout(() => { if (!CK) o.remove(); }, 280); } drawJournal(); drawTiles(); }
document.addEventListener("click", e => { const T = e.target; if (T.closest("[data-ckgo]")) { openCk(); return; }
  const js = T.closest("#jSeg button"); if (js) { haptic(); jTab = js.dataset.j; jDay = null; drawJournal(); return; } if (T.closest("#jCalB")) { haptic(); jCalOn = !jCalOn; $("jCal").hidden = !jCalOn; T.closest("#jCalB").classList.toggle("on", jCalOn); return; } const jr = T.closest("[data-jr]"); if (jr) { haptic(); jRange = +jr.dataset.jr; drawJournal(); return; }
  const xd = T.closest("[data-jxd]"); if (xd) { haptic(); const k = xd.dataset.jxd; if (k === today) { openCk(); return; } if (!JR.some(x => x.day === k)) { openEntry(newEntry({ day: k }), 1); return; } jTab = "list"; jDay = k; drawJournal(); return; }
  const yy = T.closest("[data-jxy]"); if (yy) { const y = ckOf(shift(today, -1)), ok = yy.dataset.jxy === "1"; if (y) { y.tags = [...y.tags, ok ? "did it" : "skipped it"].slice(0, 14); saveEntry(y); } haptic(ok ? "ok" : undefined); if (ok) confetti(); toast(ok ? "That's how it's done." : "Noted. Today's another shot."); drawJournal(); return; }
  if (T.closest("#jpGo2")) { openEntry(newEntry({ kind: "prompt", title: promptN().slice(0, 120) }), 1); return; }
  if (T.closest("#jWrite")) { if (VOICE_ON) talkEntry(); else openEntry(newEntry(), 1); return; }
  if (T.closest("#jMore")) { haptic(); openSheet(`<h3 style="margin-top:0">Write something</h3><div class="set-g">${Object.entries(JT).map(([k, [n, ic]]) => `<button type="button" class="set-row" data-jt="${k}"><span class="jx-r">${ic}${n}</span>${chev}</button>`).join("")}</div>`); return; }
  if (!CK) return; const m = T.closest("[data-ckm]"); if (m) { haptic("ok"); CK.mood = +m.dataset.ckm; document.querySelectorAll("[data-ckm]").forEach(b => b.classList.toggle("on", b === m)); $("ckOv").style.setProperty("--mc", MOOD[CK.mood][1]); ckSave(); setTimeout(() => { if (CK && CK.i === 0) { CK.i = 1; ckDraw(1); } }, 330); return; }
  const t = T.closest("[data-ckt]"); if (t) { haptic(); const g = t.dataset.ckt; CK.tags = CK.tags.includes(g) ? CK.tags.filter(x => x !== g) : [...CK.tags, g]; t.classList.toggle("on"); return; }
  if (T.closest("#ckB")) { haptic(); ckKeep(); CK.i--; ckDraw(-1); return; } if (T.closest("#ckX")) { haptic(); ckKeep(); ckSave(); ckClose(); return; }
  if (T.closest("#ckN")) { ckKeep(); if (CK.i < 4) { haptic(); CK.i++; ckDraw(1); } else { ckSave(); haptic("ok"); confetti(); ckClose(); } } });

/* ---------- progress: overview, trends, calendar, body ---------- */
let pgTab = "over", trM = "lock", trR = 30;
const PGT = ["over", "trend", "cal", "body"];
function pgShow(t) { pgTab = t; segTo($("pgSeg"), PGT.indexOf(t)); PGT.forEach(k => { const p = $("pg-" + k); p.hidden = k !== t; if (k === t) { p.classList.remove("pane-in"); void p.offsetWidth; p.classList.add("pane-in"); } });
  if (t === "over") { drawStats(); drawPgLv(); } if (t === "trend") drawTrend(); if (t === "cal") { drawCal("calInline"); } if (t === "body") { drawW(); drawCI(); } }
function drawPgLv() { const x = xpAll(), l = lvlOf(x), a = XP_L(l), b = XP_L(l + 1), B = badges(), got = B.filter(z => z.on).length, nxt = B.filter(z => !z.on).sort((p, q) => q.v / q.goal - p.v / p.goal).slice(0, 3); let wk = 0, pw = 0; for (let i = 0; i < 7; i++) { wk += xpDay(shift(today, -i)); pw += xpDay(shift(today, -7 - i)); }
  $("pgLv").innerHTML = `<div class="card pglv"><div class="pglv-t"><span class="lv-n big">${l}</span><div><div class="kicker">Level ${l}</div><b>${lvName(l)}</b><small>${x.toLocaleString()} XP total</small></div><button type="button" class="chip" id="xpHow">How XP works</button></div><div class="xpbar"><i style="width:${Math.max(2, Math.round((x - a) / (b - a) * 100))}%"></i></div><p class="mute small" style="margin:8px 0 0">${(b - x).toLocaleString()} XP to go. ${wk.toLocaleString()} this week${pw ? wk >= pw ? `, up from ${pw.toLocaleString()}.` : `, last week was ${pw.toLocaleString()}.` : "."}</p></div>`;
  $("pgBd").innerHTML = `<div class="sec-h"><b>Badges</b><button type="button" class="linkbtn" id="bdAll">${got} of ${B.length}, see all</button></div>${bdgHtml([...B.filter(z => z.on).slice(-3).reverse(), ...nxt].slice(0, 6))}`; }
const TRM = { lock: ["Checklist", "%", k => D[k] && (D[k]._n || pctOn(k)) ? pctOn(k) * 100 : null, { min: 0, max: 100, gap0: 1 }], xp: ["XP", " XP", k => D[k] ? xpDay(k) || null : null, { min: 0, gap0: 1 }], mood: ["Mood", "", k => moodOn(k) || null, { min: 1, max: 5, ticks: [1, 3, 5] }], weight: ["Weight", " lb", k => (W.find(w => w.d === k) || {}).v || null, {}], water: ["Water", "", k => D[k] && waterOz(D[k]) ? wShow(waterOz(D[k])) : null, { min: 0 }], cal: ["Calories", " cal", k => D[k] && (D[k].log || []).length ? sums(k).cal : null, { min: 0 }], pro: ["Protein", " g", k => D[k] && (D[k].log || []).length ? sums(k).p : null, { min: 0 }] };
function drawTrend() { const [n, u0, f, o] = TRM[trM], u = trM === "water" ? " " + WU() : u0; $("trdM").innerHTML = Object.entries(TRM).map(([k, v]) => `<button type="button" data-trm="${k}" aria-pressed="${k === trM}">${v[0]}</button>`).join(""); $("trdR").innerHTML = [7, 30, 90, 365].map(r => `<button type="button" data-trr="${r}" class="${r === trR ? "on" : ""}">${r === 365 ? "1y" : r + "d"}</button>`).join("");
  const ks = Object.keys(D).filter(k => k <= today && pctOn(k) > 0).sort(), first = ks[0] || today, L = []; for (let i = trR - 1; i >= 0; i--) { const k = shift(today, -i); let v = f(k); if (v == null && o.gap0 && k >= first && k < today) v = 0; L.push({ k, v: v == null ? null : +v }); }
  const fmt = v => trM === "mood" ? MOOD[Math.max(1, Math.min(5, Math.round(v)))][0] : (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString() : Math.round(v * 10) / 10 % 1 && trM === "weight" ? v.toFixed(1) : Math.round(v)) + u; $("trdT").textContent = n; trendChart($("trdC"), L, Object.assign({ fmt, unit: u, say: $("trdS"), empty: trM === "weight" ? "Log your weight on two different days and the line starts." : trM === "mood" ? "Check in on your journal a couple of days and the line starts." : "Two days of data and the line starts." }, o)); }
/* one line, one dashed trend line, tap or drag to read a day */
function linFit(P2) { const n = P2.length, mx = P2.reduce((s, p) => s + p[0], 0) / n, my = P2.reduce((s, p) => s + p[1], 0) / n; let a = 0, b = 0; P2.forEach(p => { a += (p[0] - mx) * (p[1] - my); b += (p[0] - mx) ** 2; }); const m = b ? a / b : 0; return [m, my - m * mx]; }
function trendChart(el, L, o) { const pts = L.map((p, i) => [i, p.v]).filter(p => p[1] != null); if (o.say) o.say.textContent = ""; if (pts.length < 2) { el.innerHTML = `<div class="fe-empty trd-e">${xi("chart")}<b>Not enough yet</b><small>${o.empty}</small></div>`; return; }
  const H = 190, Wd = 340, L0 = 8, R0 = 40, T0 = 12, B0 = 24, vs = pts.map(p => p[1]); let lo = o.min != null ? o.min : Math.min(...vs), hi = o.max != null ? o.max : Math.max(...vs); if (o.min == null) { const pad = Math.max(1, (hi - lo) * .2); lo -= pad; hi += pad; } if (hi <= lo) hi = lo + 1; if (o.max == null && o.min != null) hi *= 1.08;
  const X = i => L0 + i / Math.max(1, L.length - 1) * (Wd - L0 - R0), Y = v => T0 + (1 - (v - lo) / (hi - lo)) * (H - T0 - B0), F = n => n.toFixed(1), path = pts.map((p, i) => (i ? "L" : "M") + F(X(p[0])) + " " + F(Y(p[1]))).join(""), a = pts[0], z = pts[pts.length - 1], [m, c] = linFit(pts), cl = v => Math.max(lo, Math.min(hi, v)), tk = o.ticks || [lo, (lo + hi) / 2, hi], id = "tg" + Math.random().toString(36).slice(2, 7);
  const lab = i => kd(L[i].k).toLocaleDateString(undefined, { month: "short", day: "numeric" }), short = v => o.ticks ? o.fmt(v) : v >= 1000 ? (v / 1000).toFixed(1) + "k" : hi - lo < 10 ? v.toFixed(1) : String(Math.round(v));
  el.innerHTML = `<div class="trd"><svg viewBox="0 0 ${Wd} ${H}" role="img" aria-label="Chart from ${lab(0)} to ${lab(L.length - 1)}"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--acc)" stop-opacity=".32"/><stop offset="1" stop-color="var(--acc)" stop-opacity="0"/></linearGradient></defs>
    ${tk.map(v => `<line class="gd" x1="${L0}" x2="${Wd - R0}" y1="${F(Y(v))}" y2="${F(Y(v))}"/><text x="${Wd - R0 + 6}" y="${F(Y(v) + 4)}">${esc(short(v))}</text>`).join("")}
    <path class="ar" d="${path}L${F(X(z[0]))} ${H - B0}L${F(X(a[0]))} ${H - B0}Z" fill="url(#${id})"/><path class="ln" d="${path}" pathLength="1"/>${pts.length > 2 ? `<line class="tn" x1="${F(X(a[0]))}" x2="${F(X(z[0]))}" y1="${F(Y(cl(m * a[0] + c)))}" y2="${F(Y(cl(m * z[0] + c)))}"/>` : ""}${pts.length <= 16 ? pts.map(p => `<circle class="pt" cx="${F(X(p[0]))}" cy="${F(Y(p[1]))}" r="3"/>`).join("") : ""}<circle class="pz" cx="${F(X(z[0]))}" cy="${F(Y(z[1]))}" r="5"/>
    <text x="${L0}" y="${H - 5}">${lab(0)}</text><text x="${Wd - R0}" y="${H - 5}" text-anchor="end">${L[L.length - 1].k === today ? "Today" : lab(L.length - 1)}</text><g class="cu" hidden><line y1="${T0}" y2="${H - B0}"/><circle r="6"/></g></svg><div class="trd-tip" hidden></div></div><div class="trd-k"><span><i></i>Each day</span>${pts.length > 2 ? `<span><i class="d"></i>Trend</span>` : ""}</div>`;
  if (o.say) { const span = z[0] - a[0], ch = m * span, base = Math.abs(m * a[0] + c), rel = trM === "lock" && o.max === 100 ? Math.abs(ch) : Math.abs(ch) / Math.max(1e-6, trM === "mood" ? 4 : base) * 100, flat = pts.length < 3 || rel < (trM === "weight" ? .4 : 3), avg = vs.reduce((s, v) => s + v, 0) / vs.length;
    o.say.innerHTML = `<b>${esc(o.fmt(avg))}</b> on average. ${pts.length < 3 ? "One more day and you get a trend." : flat ? "Holding steady." : `The line is going <b>${ch > 0 ? "up" : "down"}</b>${trM === "mood" ? "" : ", about " + (trM === "lock" ? Math.round(Math.abs(ch)) + " points" : esc(o.fmt(Math.abs(ch))))} over ${span} days.`}`; }
  const sv = el.querySelector("svg"), cu = el.querySelector(".cu"), tip = el.querySelector(".trd-tip"); let was = -1; const at = e => { const r = sv.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * Wd; let b = pts[0]; pts.forEach(p => { if (Math.abs(X(p[0]) - x) < Math.abs(X(b[0]) - x)) b = p; }); if (b[0] !== was) { was = b[0]; haptic(); } cu.removeAttribute("hidden"); cu.querySelector("line").setAttribute("x1", X(b[0])); cu.querySelector("line").setAttribute("x2", X(b[0])); cu.querySelector("circle").setAttribute("cx", X(b[0])); cu.querySelector("circle").setAttribute("cy", Y(b[1])); tip.hidden = false; tip.innerHTML = `<b>${esc(o.fmt(b[1]))}</b> ${lab(b[0])}`; tip.style.left = Math.max(18, Math.min(82, X(b[0]) / Wd * 100)) + "%"; };
  sv.addEventListener("pointerdown", at); sv.addEventListener("pointermove", at); }
document.addEventListener("click", e => { const T = e.target; const s = T.closest("#pgSeg button"); if (s) { haptic(); pgShow(s.dataset.g); return; } const m = T.closest("[data-trm]"); if (m) { haptic(); trM = m.dataset.trm; drawTrend(); return; } const r = T.closest("[data-trr]"); if (r) { haptic(); trR = +r.dataset.trr; drawTrend(); return; }
  if (T.closest("#bdAll")) { haptic(); openSheet(`<h3 style="margin-top:0">Badges</h3>${bdgHtml(badges())}`, null, 1); }
  if (T.closest("#xpHow")) { haptic(); openSheet(`<h3 style="margin-top:0">How XP works</h3><p class="mute">You only get XP for things you actually logged. Undo one and the XP goes with it.</p><div class="set-g">${[["Each habit", 10], ["Locking in the day (80%)", 50], ["A 100% day", 25], ["A workout", 40], ["Each quest", 25], ["Journaling", 20], ["A move on your hustle", 20], ["Water goal", 15], ["Weigh-in", 15], ["Logging food", 10]].map(([a, b]) => `<div class="set-row"><span>${a}</span><b>+${b}</b></div>`).join("")}</div>`, null, 1); } });

/* ---------- hustle: find one, start it, log what it makes ---------- */
const HK = { local: "Local", online: "Online", creative: "Creative", free: "$0 to start", quick: "Quick start", solo: "Solo" };
/* name, one line, cost to start, hours a week, tags, first move, who to ask, things you need */
const HL = [
  ["Car interior detailing", "Clean cars in driveways. Everyone has one, nobody wants to do it.", "$40", "4-8", "local quick solo", "Do one family car, take before and after photos", "Neighbors, coworkers, your gym", "Vacuum, brushes, interior cleaner, towels"],
  ["Trash bin cleaning", "Rinse and deodorize bins right after pickup day.", "$30", "3-5", "local quick solo", "Offer your street a first clean at a low price", "The 20 houses around you", "Hose or pressure washer, cleaner"],
  ["Short video editing", "Cut long clips into short ones for creators and small shops.", "$0", "5-10", "online creative free solo", "Re-edit one clip for someone you like and send it", "Small creators, barbers, gyms", "Phone or laptop, a free editor"],
  ["Thrift flipping", "Find underpriced clothes, clean them up, sell them online.", "$30", "4-8", "online local solo", "Sell 5 things from your own closet first", "Buyers on resale apps", "Good photos, a steamer"],
  ["Tutoring", "Teach a class you already passed.", "$0", "3-6", "local online free quick", "Pick one class, write down 3 students who struggle in it", "Classmates, parents you know", "Notes, a quiet spot or a call"],
  ["Lawn and yard cleanups", "Mow, rake, haul. Steady once people know you show up.", "$50", "5-10", "local quick solo", "Knock on 15 doors on a Saturday morning", "Your block", "Mower or rental, bags, gloves"],
  ["Photos for local shops", "Restaurants and barbers need content every week.", "$0", "4-6", "local creative free", "Shoot 10 photos at one place for free, with their OK", "Food spots you already go to", "A decent phone"],
  ["Pet sitting and walks", "Walks, feeding, overnight stays when people travel.", "$0", "4-10", "local free quick solo", "Tell 10 people with dogs that you do this", "Neighbors, family friends", "Leash, bags, good references"],
  ["Moving help", "People always need two more arms and a truck.", "$0", "4-8", "local free quick", "Post one ad with your free days this weekend", "People moving this month", "Gloves, a friend, maybe a truck rental"],
  ["Sneaker cleaning", "Deep clean and restore shoes people don't want to toss.", "$35", "3-6", "local creative solo", "Clean one trashed pair and film it", "Classmates, your gym", "Brush kit, cleaner, whitener"],
  ["Simple websites", "One page sites for businesses that only have a social page.", "$0", "5-10", "online creative free solo", "Build a sample for one real shop near you", "Barbers, cleaners, food trucks", "A site builder, one good template"],
  ["Meal prep for friends", "Cook once on Sunday, feed five people.", "$60", "5-7", "local", "Cook for two friends at cost and get honest feedback. Check your area's home food rules first", "Gym friends, busy coworkers", "Containers, a cooler"],
  ["Social media for a shop", "Three posts a week for a place that never posts.", "$0", "4-6", "online creative free", "Make 3 sample posts for one shop", "Shops with a dead page", "Phone, a free design app"],
  ["Window washing", "Cheap gear and people see the result right away.", "$45", "4-8", "local quick solo", "Do your own house, then the ones on each side", "Homes and small storefronts", "Squeegee, bucket, ladder"],
  ["Used textbook resale", "Buy at the end of the term, sell at the start.", "$50", "2-4", "local online solo", "Ask 10 classmates for books they're done with", "Next term's students", "Shelf space, patience"],
  ["Beats, presets or templates", "Make it once, sell it again and again. Slow at first.", "$0", "5-10", "online creative free solo", "Put out one free pack and see who uses it", "Creators in your corner of the internet", "What you already use"],
  ["Mobile car wash", "You go to them. Offices are the easy win.", "$60", "5-10", "local solo", "Wash 3 cars at one office lot, with permission", "Offices, apartment lots", "Buckets, soap, water tank"],
  ["Tech help for older people", "Phones, printers, TVs, photos. Patience is the product.", "$0", "2-5", "local free quick solo", "Help one relative, ask them who else needs it", "Family friends, community centers", "Patience"],
  ["Event setup and cleanup", "Parties need hands before and after.", "$0", "4-8", "local free quick", "Ask one party rental place if they need help", "Rental companies, families", "Reliable friends"],
  ["Custom shirts, small runs", "Teams, clubs and birthdays need 12 shirts, not 200.", "$80", "4-8", "creative online local", "Mock up one design for a club you know", "Clubs, teams, family events", "A print shop that does small orders"] ].map((x, i) => ({ i, n: x[0], p: x[1], c: x[2], h: x[3], t: x[4].split(" "), f: x[5], w: x[6], k: x[7] }));
const HCOL = ["#ffb054", "#8fd6ae", "#ff8db4", "#74dcff", "#b69bff", "#a9dc62", "#ff8a72", "#9db4ff"];
let HZ = { v: "home", id: null, tab: "plan", f: null, i: 0, quiz: null }, hzAI = [];
const hzSaved = () => store.get("gu_hzs_" + (U ? U.id : ""), []), hzSaveL = l => store.set("gu_hzs_" + U.id, l);
const hzLog = v => (v.data && Array.isArray(v.data.log) && v.data.log) || [], hzSum = v => hzLog(v).reduce((s, x) => s + (+x.a || 0), 0), $$ = n => (n < 0 ? "−$" : "$") + Math.abs(Math.round(n * 100) / 100).toLocaleString(undefined, { minimumFractionDigits: n % 1 ? 2 : 0 });
const hzOut = v => Object.values((v.data && v.data.out) || {}).reduce((s, n) => s + n, 0);
const HST = [["Plan it", () => 1], ["Ask people", v => hzOut(v) > 0], ["First sale", v => hzLog(v).some(x => x.a > 0)], ["$100", v => hzSum(v) >= 100], ["$500", v => hzSum(v) >= 500], ["$1,000", v => hzSum(v) >= 1000]];
const hzStage = v => { let s = 0; HST.forEach((x, i) => { if (x[1](v)) s = i; }); return s; };
const hzSteps = v => { const d = v.data || {}; return [...(d.week1 || []).map((x, i) => ({ k: "w" + i, t: x.title || x, d: x.detail || "", g: "This week" })), ...(d.steps || []).map((x, i) => ({ k: "s" + i, t: x.title || x, d: x.detail || "", g: "Launch steps" }))]; };
const hzNext = v => hzSteps(v).find(s => !(v.done || []).includes(s.k));
async function hzPut(v) { cache(); const { error } = await sb.from("ventures").update({ data: v.data }).eq("id", v.id); if (error) toast("Couldn't sync that. Check your connection.", 1); }
function drawHustle() { const el = $("hustlePane"); if (!el) return; if (HZ.v === "one") { const v = VN.find(x => String(x.id) === String(HZ.id)); if (v) { hzOne(el, v); return; } HZ.v = "home"; } if (HZ.v === "quiz") { hzQuiz(el); return; } hzHome(el); }
function hzHome(el) { const tot = VN.reduce((s, v) => s + hzSum(v), 0), mo = today.slice(0, 7), m = VN.reduce((s, v) => s + hzLog(v).filter(x => String(x.d).startsWith(mo)).reduce((a, x) => a + +x.a, 0), 0), G = [100, 250, 500, 1000, 2500, 5000, 10000, 25000, 100000].find(g => g > tot) || tot * 2, nv = VN.find(hzNext), nx = nv && hzNext(nv), sv = hzSaved().map(i => HL[i]).filter(Boolean);
  el.innerHTML = `${VN.length ? `<div class="hz-m"><div class="hz-co" aria-hidden="true"><i></i><i></i><i></i></div><small>You've made</small><b>${$$(tot)}</b><span>${m ? $$(m) + " this month" : "Nothing logged this month yet"}</span><div class="xpbar"><i style="width:${Math.max(2, Math.max(0, tot) / G * 100)}%"></i></div><p>${$$(Math.max(0, G - tot))} to ${$$(G)}</p><button type="button" class="btn acc" data-hzmoney="${esc(VN[0].id)}">${xi("plus")}Log money</button></div>
      ${nx ? `<div class="card hz-n"><div class="kicker">Next move · ${esc((nv.data || {}).name || "Your hustle")}</div><b>${esc(nx.t)}</b>${nx.d ? `<p>${esc(nx.d)}</p>` : ""}<div class="pr"><button type="button" class="btn acc sm" data-hzdo="${esc(nv.id)}" data-k="${nx.k}">Done</button><button type="button" class="btn ghost sm" data-hzopen="${esc(nv.id)}">See the plan</button></div></div>` : ""}
      ${VN.map((v, i) => { const st = hzStage(v), S = hzSteps(v), dn = S.filter(s => (v.done || []).includes(s.k)).length; return `<button type="button" class="card hz-v" data-hzopen="${esc(v.id)}" style="--tc:${HCOL[i % 8]}"><div class="hz-vt"><b>${esc((v.data || {}).name || "Your hustle")}</b><em>${$$(hzSum(v))}</em></div><div class="hz-st">${HST.map((s, j) => `<i class="${j <= st ? "on" : ""}"></i>`).join("")}</div><small>${st < HST.length - 1 ? "Next: " + HST[st + 1][0].toLowerCase() : "You did the whole track"} · ${dn} of ${S.length} steps</small></button>`; }).join("")}`
    : `<div class="hz-hero"><div class="hz-co" aria-hidden="true"><i></i><i></i><i></i></div><h2>Make your first dollar</h2><p>Pick something small, get one person to pay you, then do it again. No course, no hype.</p><button type="button" class="btn acc big" id="hzQ">Find my match</button><button type="button" class="btn ghost" id="hzOwn">I already have an idea</button></div>`}
    <div class="sec-h" style="margin-top:22px"><b>${VN.length ? "Find another" : "Swipe through ideas"}</b><button type="button" class="linkbtn" id="hzQ">Take the quiz</button></div><div class="hscroll hz-f">${[[null, "All"], ...Object.entries(HK)].map(([k, n]) => `<button type="button" class="chip${HZ.f === k ? " on" : ""}" data-hzf="${k || ""}">${n}</button>`).join("")}</div><div class="hz-d noswipe" id="hzDeck"></div>
    <div class="hz-b"><button type="button" data-hzs="-1" aria-label="Skip">${IC.x}</button><button type="button" class="mid" data-hzinfo>Details</button><button type="button" class="ok" data-hzs="1" aria-label="Save">${xi("heart")}</button></div>
    ${sv.length ? `<p class="set-lbl">Saved</p><div class="hscroll hz-sv">${sv.map(x => `<button type="button" data-hzidea="${x.i}" style="--tc:${HCOL[x.i % 8]}"><b>${esc(x.n)}</b><small>${x.c} to start</small></button>`).join("")}</div>` : ""}
    <div class="card hz-ai"><b>Want ideas made for you?</b><p class="mute small">Tell the coach what you're into. It knows your schedule and budget if you filled those in.</p><textarea id="hzInt" rows="2" placeholder="cars, fashion, editing, helping people"></textarea><button class="btn" id="hzFind" type="button"><span class="bl">Find 5 for me</span><span class="spin"></span></button><div id="ideaList">${hzAI.map(hzAiRow).join("")}</div></div>${VN.length ? `<button type="button" class="btn text" id="hzOwn">Start one from my own idea</button>` : ""}`; hzDeck(); }
const hzAiRow = (x, i) => `<button type="button" class="idea" data-hzaix="${i}"><b>${esc(x.name)}</b><small>${esc(x.pitch)}</small><div class="tags"><span>${esc(x.cost)}</span><span>${esc(x.time)}</span></div>${x.why ? `<small style="display:block;margin-top:6px">${esc(x.why)}</small>` : ""}</button>`;
const hzL = () => HL.filter(x => (!HZ.f || x.t.includes(HZ.f)) && !hzSaved().includes(x.i));
function hzDeck() { const d = $("hzDeck"); if (!d) return; const L = hzL(); if (!L.length) { d.innerHTML = `<div class="fe-empty"><b>You went through all of these</b><small>Pick a saved one, or have the coach find more.</small></div>`; return; } HZ.i %= L.length;
  d.innerHTML = [2, 1, 0].filter(o => o < L.length).map(o => { const x = L[(HZ.i + o) % L.length]; return `<div class="hz-c" data-o="${o}" style="--o:${o};--tc:${HCOL[x.i % 8]}"><span class="hz-yes">SAVE</span><span class="hz-no">SKIP</span><div class="hz-ct">${x.t.filter(t => HK[t]).map(t => `<em>${HK[t]}</em>`).join("")}</div><h3>${esc(x.n)}</h3><p>${esc(x.p)}</p><div class="hz-ck"><span><small>To start</small><b>${x.c}</b></span><span><small>Hours a week</small><b>${x.h}</b></span></div><p class="hz-cf"><small>First move</small>${esc(x.f)}</p></div>`; }).join("");
  const c = d.querySelector('[data-o="0"]'); let x0 = 0, y0 = 0, dx = 0, on = 0; c.onpointerdown = e => { on = 1; x0 = e.clientX; y0 = e.clientY; dx = 0; c.setPointerCapture(e.pointerId); c.style.transition = "none"; }; c.onpointermove = e => { if (!on) return; dx = e.clientX - x0; c.style.transform = `translateX(${dx}px) rotate(${dx / 18}deg)`; c.style.setProperty("--y", Math.max(0, Math.min(1, dx / 90))); c.style.setProperty("--x", Math.max(0, Math.min(1, -dx / 90))); }; const up = e => { if (!on) return; on = 0; c.style.transition = ""; if (Math.abs(dx) > 90) hzSwipe(Math.sign(dx)); else { c.style.transform = ""; c.style.setProperty("--y", 0); c.style.setProperty("--x", 0); if (Math.abs(dx) < 6 && e.type === "pointerup" && Math.abs(e.clientY - y0) < 6) hzIdea(L[HZ.i].i); } }; c.onpointerup = up; c.onpointercancel = up; }
function hzSwipe(s) { const L = hzL(), x = L[HZ.i % L.length], c = $("hzDeck") && $("hzDeck").querySelector('[data-o="0"]'); if (!x || !c) return; haptic(s > 0 ? "ok" : undefined); c.style.transform = `translateX(${s * 130}%) rotate(${s * 18}deg)`; c.style.opacity = 0; setTimeout(() => { if (s > 0) { hzSaveL([x.i, ...hzSaved()].slice(0, 20)); toast("Saved " + x.n); drawHustle(); } else { HZ.i++; hzDeck(); } }, 260); }
function hzIdea(i) { const x = HL[i]; haptic(); openSheet(`<h3 style="margin-top:0">${esc(x.n)}</h3><p>${esc(x.p)}</p><div class="kv">${[["To start", x.c], ["Hours a week", x.h], ["First move", x.f], ["Who to ask", x.w], ["What you need", x.k]].map(a => `<div><small>${a[0]}</small>${esc(a[1])}</div>`).join("")}</div><p class="mute small">What you make depends on where you live and how many people you ask. Check your city's rules for anything with food, water or a truck.</p><div class="row2"><label class="field"><span>Budget</span><input id="hzBudget" placeholder="${x.c}"></label><label class="field"><span>Hours a week</span><input id="hzTime" placeholder="${x.h}"></label></div><button type="button" class="btn acc big" data-hzgo="${i}"><span class="bl">Build my plan</span><span class="spin"></span></button><button type="button" class="btn text" data-hztog="${i}">${hzSaved().includes(i) ? "Remove from saved" : "Save for later"}</button>`, null, 1); }
/* quiz: four taps, scored right here */
const HQ = [["How much can you spend to start?", [["Nothing", { free: 3 }], ["Under $50", { quick: 1 }], ["$50 or more", { local: 1 }]]], ["Where do you want to work?", [["Around my city", { local: 3 }], ["From my laptop or phone", { online: 3 }], ["Don't care", {}]]], ["What sounds least painful?", [["Making things look good", { creative: 3 }], ["Physical work", { local: 1, quick: 2 }], ["Helping people one on one", { free: 1, local: 1 }]]], ["How soon do you want the first dollar?", [["This week", { quick: 3 }], ["This month", { quick: 1 }], ["I'm building something longer", { creative: 1, online: 2 }]]]];
function hzQuiz(el) { const q = HZ.quiz = HZ.quiz || { i: 0, s: {} }; if (q.i < HQ.length) { const [t, o] = HQ[q.i]; el.innerHTML = `<div class="hz-qz"><div class="ckf-p">${HQ.map((_, i) => `<i class="${i <= q.i ? "on" : ""}"></i>`).join("")}</div><h2>${t}</h2>${o.map((x, i) => `<button type="button" class="hz-qo" data-hzqo="${i}">${x[0]}</button>`).join("")}<button type="button" class="btn text" data-hzhome>Never mind</button></div>`; return; }
  const R = HL.map(x => ({ x, s: x.t.reduce((s, t) => s + (q.s[t] || 0), 0) - (q.s.free && !x.t.includes("free") ? 4 : 0) })).sort((a, b) => b.s - a.s).slice(0, 4); el.innerHTML = `<div class="hz-qz"><h2>Your best matches</h2>${R.map((r, i) => `<button type="button" class="card hz-v" data-hzidea="${r.x.i}" style="--tc:${HCOL[r.x.i % 8]}"><div class="hz-vt"><b>${esc(r.x.n)}</b>${i ? "" : "<em>Top pick</em>"}</div><small>${esc(r.x.p)}</small></button>`).join("")}<button type="button" class="btn ghost" data-hzq0>Start over</button><button type="button" class="btn text" data-hzhome>Back to Hustle</button></div>`; }
/* one hustle */
function hzOne(el, v) { const d = v.data || {}, st = hzStage(v), S = hzSteps(v), log = hzLog(v), sales = log.filter(x => x.a > 0), chk = check, dl = kd(today), asked = (d.out || {})[today] || 0;
  let body = ""; if (HZ.tab === "plan") { let g = ""; body = S.map(s => { const on = (v.done || []).includes(s.k), h = s.g !== g ? `<h3 style="margin:18px 0 2px">${s.g}</h3>` : ""; g = s.g; return h + `<button type="button" class="vstep${on ? " done" : ""}" data-hzdo="${esc(v.id)}" data-k="${s.k}"><span class="box">${chk}</span><span><b>${esc(s.t)}</b>${s.d ? `<small>${esc(s.d)}</small>` : ""}</span></button>`; }).join("") + `<div class="kv" style="margin-top:18px">${[["Who pays", d.customer], ["What you sell", d.offer], ["Startup cost", d.startup_cost], ["Time", d.time_per_week], ["Fastest first $100", d.first_money]].filter(x => x[1]).map(x => `<div><small>${x[0]}</small>${esc(x[1])}</div>`).join("")}</div>${(d.tools || []).length ? `<h3 style="margin-top:16px">Tools</h3>${L(d.tools)}` : ""}${(d.risks || []).length ? `<h3>Watch out for</h3>${L(d.risks)}` : ""}<button class="btn text" type="button" data-hzdel="${esc(v.id)}" style="color:#ff8a72">Delete this hustle</button>`; }
  if (HZ.tab === "money") { const pts = []; for (let i = 7; i >= 0; i--) { const a = shift(today, -i * 7 - 6), b = shift(today, -i * 7); pts.push({ l: kd(b).toLocaleDateString(undefined, { month: "numeric", day: "numeric" }), v: log.filter(x => x.d >= a && x.d <= b).reduce((s, x) => s + +x.a, 0) }); } const mx = Math.max(1, ...pts.map(p => p.v)); body = `<button type="button" class="btn acc" data-hzmoney="${esc(v.id)}">${xi("plus")}Log money</button><p class="set-lbl">Last 8 weeks</p><div class="hz-w">${pts.map(p => `<div><b>${p.v > 0 ? $$(p.v) : ""}</b><i style="height:${Math.max(3, Math.max(0, p.v) / mx * 96)}px"></i><small>${p.l}</small></div>`).join("")}</div>${log.length ? `<p class="set-lbl">Everything</p>${log.slice().sort((a, b) => a.d < b.d ? 1 : -1).slice(0, 40).map(x => `<div class="hz-l"><span><b>${esc(x.n || (x.a > 0 ? "Sale" : "Cost"))}</b><small>${kd(x.d).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</small></span><em class="${x.a < 0 ? "neg" : ""}">${x.a > 0 ? "+" : ""}${$$(x.a)}</em><button type="button" data-hzx="${esc(x.id)}" aria-label="Remove">×</button></div>`).join("")}` : `<div class="fe-empty"><b>Nothing yet</b><small>Log every sale, even $5. Costs too, so the number is real.</small></div>`}`; }
  if (HZ.tab === "tools") body = `<div class="card"><b>People you asked today</b><p class="mute small">Most first sales are just asking more people. Aim for 5 a day.</p><div class="hz-ask">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= asked ? "on" : ""}"></i>`).join("")}<button type="button" class="btn acc sm" data-hzask="${esc(v.id)}">Asked one</button></div><small class="mute">${hzOut(v)} asked, ${sales.length} said yes</small></div>
    <div class="card"><b>What should I charge?</b><div class="hz-calc"><label class="field"><span>Price</span><input id="hcP" inputmode="decimal" value="${esc((d.calc || {}).p || "")}" placeholder="40"></label><label class="field"><span>Cost each</span><input id="hcC" inputmode="decimal" value="${esc((d.calc || {}).c || "")}" placeholder="5"></label><label class="field"><span>Minutes</span><input id="hcM" inputmode="numeric" value="${esc((d.calc || {}).m || "")}" placeholder="60"></label></div><div id="hcO"></div></div>
    <div class="card"><b>Words to send</b><p class="mute small">The coach writes it, you fix it so it sounds like you.</p><div class="chips" style="justify-content:flex-start">${["First message to a customer", "Reply when they say it's too much", "Follow up after no answer", "A post that gets buyers", "Ask for a review"].map(t => `<button type="button" class="chip" data-hzw="${esc(t)}">${t}</button>`).join("")}</div><div id="hzWo"></div></div>`;
  el.innerHTML = `<button type="button" class="linkbtn" data-hzhome style="margin:0 0 10px">‹ All hustles</button><div class="hz-o"><h2>${esc(d.name || "Your hustle")}</h2><p>${esc(d.pitch || "")}</p><div class="hz-3"><div><b>${$$(hzSum(v))}</b><small>made</small></div><div><b>${sales.length}</b><small>sales</small></div><div><b>${S.filter(s => (v.done || []).includes(s.k)).length}/${S.length}</b><small>steps</small></div></div><div class="hz-tr">${HST.map((s, i) => `<span class="${i <= st ? "on" : ""}${i === st + 1 ? " nx" : ""}"><i>${i <= st ? chk : i + 1}</i><small>${s[0]}</small></span>`).join("")}</div></div><div class="seg" id="hzTab" style="--n:3"><i></i><button type="button" data-ht="plan">Plan</button><button type="button" data-ht="money">Money</button><button type="button" data-ht="tools">Tools</button></div>${body}`; segTo($("hzTab"), ["plan", "money", "tools"].indexOf(HZ.tab)); hcDraw(); }
const hcN = id => parseFloat(String(($(id) || {}).value || "").replace(/[^0-9.]/g, "")) || 0;
function hcDraw() { const o = $("hcO"); if (!o) return; const p = hcN("hcP"), c = hcN("hcC"), m = hcN("hcM"); if (!p) { o.innerHTML = `<p class="mute small">Put in a price and see what it's really worth.</p>`; return; } const k = p - c; o.innerHTML = k <= 0 ? `<p class="ferr">You'd lose money on every one. Raise the price or cut the cost.</p>` : `<div class="hz-3"><div><b>${$$(k)}</b><small>you keep</small></div><div><b>${m ? $$(Math.round(k / m * 60)) : "–"}</b><small>an hour</small></div><div><b>${Math.ceil(100 / k)}</b><small>for $100</small></div></div>${m && k / m * 60 < 15 ? `<p class="mute small">That's low for your time. Charge more or get faster.</p>` : ""}`; }
function hzMoney(id) { haptic(); openSheet(`<h3 style="margin-top:0">Log money</h3>${VN.length > 1 ? `<div class="chips" id="hmV" style="justify-content:flex-start">${VN.map(v => `<button type="button" class="chip${v.id === id ? " on" : ""}" data-hmv3="${esc(v.id)}">${esc((v.data || {}).name || "Hustle")}</button>`).join("")}</div>` : ""}<div class="wamt"><input id="hmA" type="number" inputmode="decimal" step="any" min="0" placeholder="$0" aria-label="Amount"><div class="seg sm" id="hmK" style="--n:2"><i></i><button type="button">Made</button><button type="button">Spent</button></div></div><label class="field"><span>What for (optional)</span><input id="hmN" maxlength="50" placeholder="Honda interior"></label><button class="btn acc big" type="button" id="hmGo">Save</button>`, () => { segTo($("hmK"), 0); hzMoney.id = id; hzMoney.k = 0; setTimeout(() => $("hmA") && $("hmA").focus(), 300); }); }
async function hzBuild(b, idea) { busy(b, true); haptic(); try { const r = await ai("business", { idea, budget: ($("hzBudget") || {}).value || "", time: ($("hzTime") || {}).value || "" }); if (!r.venture) throw new Error("That didn't save. Try again."); VN.unshift(r.venture); cache(); haptic("ok"); closeSheet(); HZ = { v: "one", id: r.venture.id, tab: "plan", f: null, i: 0, quiz: null }; if (sub !== "hustle") planSeg("hustle"); drawHustle(); confetti(); window.scrollTo(0, 0); } catch (e) { haptic("err"); toast(e.message, 1); } if (b.isConnected) busy(b, false); }
document.addEventListener("input", e => { if (/^hc[PCM]$/.test(e.target.id)) { hcDraw(); const v = VN.find(x => x.id === HZ.id); if (!v) return; v.data = Object.assign({}, v.data, { calc: { p: hcN("hcP"), c: hcN("hcC"), m: hcN("hcM") } }); clearTimeout(hcDraw.t); hcDraw.t = setTimeout(() => hzPut(v), 1200); } });
document.addEventListener("click", async e => { const T = e.target, C = s => T.closest(s); let x;
  if (C("#hzQ")) { haptic(); HZ.v = "quiz"; HZ.quiz = null; drawHustle(); window.scrollTo(0, 0); return; } if (C("[data-hzq0]")) { haptic(); HZ.quiz = null; drawHustle(); return; } if (C("[data-hzhome]")) { haptic(); HZ.v = "home"; drawHustle(); window.scrollTo(0, 0); return; }
  if (x = C("[data-hzqo]")) { haptic(); const q = HZ.quiz; Object.entries(HQ[q.i][1][+x.dataset.hzqo][1]).forEach(([k, n]) => q.s[k] = (q.s[k] || 0) + n); q.i++; if (q.i >= HQ.length) haptic("ok"); drawHustle(); return; }
  if (C("#hzOwn")) { haptic(); openSheet(`<h3 style="margin-top:0">Your idea</h3><label class="field"><span>What is it?</span><textarea id="hzText" rows="3" placeholder="Detailing cars in my neighborhood"></textarea></label><div class="row2"><label class="field"><span>Budget</span><input id="hzBudget" placeholder="$100"></label><label class="field"><span>Hours a week</span><input id="hzTime" placeholder="8"></label></div><button class="btn acc big" id="hzGo" type="button"><span class="bl">Build my plan</span><span class="spin"></span></button>`, null, 1); return; }
  if (x = C("#hzGo")) { const t = $("hzText").value.trim(); if (!t) { haptic("err"); toast("Describe it first."); return; } hzBuild(x, t); return; } if (x = C("[data-hzgo]")) { const i = HL[+x.dataset.hzgo]; hzBuild(x, `${i.n}: ${i.p} First move: ${i.f}.`); return; }
  if (x = C("[data-hztog]")) { const i = +x.dataset.hztog, s = hzSaved(); hzSaveL(s.includes(i) ? s.filter(y => y !== i) : [i, ...s]); haptic("ok"); closeSheet(); drawHustle(); return; } if (x = C("[data-hzidea]")) { hzIdea(+x.dataset.hzidea); return; }
  if (x = C("[data-hzf]")) { haptic(); HZ.f = x.dataset.hzf || null; HZ.i = 0; document.querySelectorAll("[data-hzf]").forEach(b => b.classList.toggle("on", b === x)); hzDeck(); return; } if (x = C("[data-hzs]")) { hzSwipe(+x.dataset.hzs); return; } if (C("[data-hzinfo]")) { const l = hzL(); if (l.length) hzIdea(l[HZ.i % l.length].i); return; }
  if (x = C("#hzFind")) { busy(x, true); haptic(); try { const r = await ai("business", { mode: "ideas", interests: $("hzInt").value.trim() }); hzAI = r.ideas || []; haptic("ok"); if ($("ideaList")) $("ideaList").innerHTML = hzAI.map(hzAiRow).join(""); } catch (er) { haptic("err"); toast(er.message, 1); } busy(x, false); return; }
  if (x = C("[data-hzaix]")) { const i = hzAI[+x.dataset.hzaix]; haptic(); openSheet(`<h3 style="margin-top:0">${esc(i.name)}</h3><p>${esc(i.pitch)}</p><textarea id="hzText" hidden>${esc(i.name + ": " + i.pitch)}</textarea><div class="kv">${[["To start", i.cost], ["Time", i.time], ["Why you", i.why]].filter(a => a[1]).map(a => `<div><small>${a[0]}</small>${esc(a[1])}</div>`).join("")}</div><button class="btn acc big" id="hzGo" type="button" style="margin-top:14px"><span class="bl">Build my plan</span><span class="spin"></span></button>`); return; }
  if (x = C("[data-hzopen]")) { haptic(); const v = VN.find(y => String(y.id) === x.dataset.hzopen); HZ.v = "one"; HZ.id = v.id; HZ.tab = "plan"; drawHustle(); window.scrollTo(0, 0); return; } if (x = C("#hzTab button")) { haptic(); HZ.tab = x.dataset.ht; drawHustle(); return; }
  if (x = C("[data-hzdo]")) { const v = VN.find(y => String(y.id) === x.dataset.hzdo), k = x.dataset.k; if (!v) return; const on = (v.done || []).includes(k); v.done = on ? v.done.filter(y => y !== k) : [...(v.done || []), k]; haptic(on ? undefined : "ok"); if (!on) { sparks(x); didThing("hz"); } cache(); drawHustle(); sb.from("ventures").update({ done: v.done }).eq("id", v.id).then(r => { if (r.error) toast("Couldn't sync.", 1); }); return; }
  if (x = C("[data-hzask]")) { const v = VN.find(y => String(y.id) === x.dataset.hzask); const o = Object.assign({}, (v.data || {}).out); o[today] = (o[today] || 0) + 1; v.data = Object.assign({}, v.data, { out: o }); haptic("ok"); didThing("hz"); drawHustle(); if (o[today] === 5) { confetti(); toast("5 asks in a day. That's how it starts."); } hzPut(v); return; }
  if (x = C("[data-hzmoney]")) { hzMoney((VN.find(y => String(y.id) === x.dataset.hzmoney) || VN[0]).id); return; } if (x = C("[data-hmv3]")) { haptic(); hzMoney.id = VN.find(y => String(y.id) === x.dataset.hmv3).id; document.querySelectorAll("[data-hmv3]").forEach(b => b.classList.toggle("on", b === x)); return; }
  if (x = C("#hmK button")) { haptic(); hzMoney.k = [...x.parentElement.querySelectorAll("button")].indexOf(x); segTo($("hmK"), hzMoney.k); return; }
  if (C("#hmGo")) { const a = Math.round(parseFloat($("hmA").value) * 100) / 100; if (!(a > 0) || a > 1e6) { haptic("err"); toast("Put in an amount.", 1); return; } const v = VN.find(y => y.id === hzMoney.id), was = hzStage(v); v.data = Object.assign({}, v.data, { log: [...hzLog(v), { id: uuid().slice(0, 8), d: today, a: hzMoney.k ? -a : a, n: $("hmN").value.trim() }].slice(-500) }); closeSheet(); haptic("ok"); if (!hzMoney.k) { didThing("hz"); confetti(); } const st = hzStage(v); toast(hzMoney.k ? "Cost logged." : st > was ? "New stage: " + HST[st][0] : $$(a) + " logged. Keep going."); drawHustle(); xpTick(); hzPut(v); return; }
  if (x = C("[data-hzx]")) { if (!x.dataset.sure) { x.dataset.sure = 1; x.textContent = "sure?"; haptic("err"); return; } const v = VN.find(y => y.id === HZ.id); v.data = Object.assign({}, v.data, { log: hzLog(v).filter(y => y.id !== x.dataset.hzx) }); drawHustle(); hzPut(v); return; }
  if (x = C("[data-hzw]")) { const v = VN.find(y => y.id === HZ.id), o = $("hzWo"); haptic(); o.innerHTML = `<div class="skel"></div>`; try { const r = await ai("business", { mode: "script", what: x.dataset.hzw, venture: v.data }); haptic("ok"); if (!$("hzWo")) return; hzOne.w = r.items || []; $("hzWo").innerHTML = hzOne.w.map((y, i) => `<div class="mq"><small>${esc(y.label)}</small><p style="margin:6px 0 10px;white-space:pre-wrap">${esc(y.text)}</p><button type="button" class="chip" data-hzcp="${i}">Copy</button></div>`).join("") + (r.tip ? `<p class="mute small">${esc(r.tip)}</p>` : ""); } catch (er) { haptic("err"); if ($("hzWo")) $("hzWo").innerHTML = `<p class="ferr">${esc(er.message)}</p>`; } return; }
  if (x = C("[data-hzcp]")) { try { await navigator.clipboard.writeText(hzOne.w[+x.dataset.hzcp].text); haptic("ok"); x.textContent = "Copied"; } catch (er) { toast("Couldn't copy.", 1); } return; }
  if (x = C("[data-hzdel]")) { if (!x.dataset.sure) { x.dataset.sure = 1; x.textContent = "Tap again to delete it and its money log"; haptic("err"); return; } const id = VN.find(y => String(y.id) === x.dataset.hzdel).id; VN = VN.filter(y => y.id !== id); cache(); HZ.v = "home"; drawHustle(); sb.from("ventures").delete().eq("id", id).then(() => {}); } });

/* ---------- "I'm at": one tap, no setup. Tells friends or circles where you are for a few hours ---------- */
let SPO = null;
async function loadSpots() { if (!U || !SP) return; const { data, error } = await sb.rpc("spots_now"); if (!error) SPOTS = data || []; drawTiles(); drawCrew(); }
function openSpot() { if (isKid()) { toast("Places are for members 16 and up.", 1); return; } if (!SP) { openSheet(NOSP); return; } haptic(); const mine = SPOTS.find(s => s.me); if (mine && !openSpot.force) { openSheet(`<div class="spx-on"><span class="tr-i">${xi("pin")}</span><h3>You're at ${esc(mine.label)}</h3><p class="mute">${mine.note ? esc(mine.note) + ". " : ""}People you picked can see this until ${new Date(mine.until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.</p><button type="button" class="btn acc big" id="spxOff">I left</button><button type="button" class="btn ghost" id="spxNew" style="margin-top:8px">I'm somewhere else</button><button type="button" class="btn text" id="mapOpen">Open map and saved places</button></div>`); return; } openSpot.force = 0;
  const saved = (MYPL || []).map(p => p.name), cs = CIRCS || []; SPO = { l: "", h: 3, fr: friendIds().length > 0 || !cs.length, cs: [], pin: null };
  openSheet(`<h3 style="margin-top:0">I'm at…</h3><p class="mute small" style="margin-top:-6px">Your people get one ping. No tracking, it just turns off by itself.</p><div class="spx-g">${[...new Set([...saved, "Gym", "Library", "Work", "School", "Coffee shop", "Home"])].slice(0, 9).map(n => `<button type="button" data-spxl="${esc(n)}">${esc(n)}</button>`).join("")}</div>
    <label class="field"><input id="spxT" maxlength="30" placeholder="Or type a place"></label><label class="field"><input id="spxN" maxlength="80" placeholder="Add a note: leg day, pull up"></label>
    <p class="set-lbl">For how long</p><div class="seg" id="spxH" style="--n:4"><i></i>${[1, 3, 6, 12].map(h => `<button type="button" data-h="${h}">${h}h</button>`).join("")}</div>
    <p class="set-lbl">Who sees it</p><div class="set-g"><div class="set-row"><span>My friends<small>${friendIds().length} ${friendIds().length === 1 ? "person" : "people"}</small></span>${tgl("spxFr", SPO.fr)}</div>${cs.map(c => `<div class="set-row"><span>${esc(c.name)}<small>Circle</small></span>${tgl("spxC_" + c.id, !friendIds().length)}</div>`).join("")}${isMinor(P && P.answers) ? "" : `<div class="set-row"><span>Drop my exact pin<small>Only this once, from where you are now. Leave it off at home.</small></span>${tgl("spxP", false)}</div>`}</div>
    <button type="button" class="btn acc big" id="spxGo" style="margin-top:14px"><span class="bl">Tell them</span><span class="spin"></span></button><button type="button" class="btn text" id="mapOpen">Open map and saved places</button>`, () => segTo($("spxH"), 1), 1); }
const herePos = () => new Promise((ok, no) => { if (!navigator.geolocation) return no(new Error("This phone won't share its location.")); navigator.geolocation.getCurrentPosition(p => { MEPOS = p.coords; ok(p.coords); }, e => no(new Error(e.code === 1 ? geoHelp() : "Couldn't find you. Try again outside or near a window.")), { enableHighAccuracy: true, timeout: 12000, maximumAge: 20000 }); });
const geoHelp = () => IOS ? "Location is off. iPhone Settings, Privacy & Security, Location Services, Safari Websites, While Using." : "Location is blocked for this site. Allow it in your browser settings.";
document.addEventListener("change", async e => { if (e.target.id !== "spxP" || !SPO) return; if (!e.target.checked) { SPO.pin = null; return; } try { SPO.pin = await herePos(); haptic("ok"); } catch (er) { e.target.checked = false; haptic("err"); toast(er.message, 1); } });
document.addEventListener("click", async e => { const T = e.target; const l = T.closest("[data-spxl]"); if (l) { haptic(); $("spxT").value = l.dataset.spxl; document.querySelectorAll("[data-spxl]").forEach(b => b.classList.toggle("on", b === l)); return; }
  const h = T.closest("#spxH button"); if (h) { haptic(); SPO.h = +h.dataset.h; segTo($("spxH"), [1, 3, 6, 12].indexOf(SPO.h)); return; }
  if (T.closest("#spxOff")) { haptic("ok"); closeSheet(); SPOTS = SPOTS.filter(s => !s.me); drawTiles(); await sb.rpc("spot_clear"); (MYPL || []).filter(hereAt).forEach(p => ping(p, "leave", true)); toast("Got it. You're off the map."); return; }
  if (T.closest("#spxNew")) { openSpot.force = 1; openSpot(); return; }
  const g = T.closest("#spxGo"); if (g) { const t = $("spxT").value.trim(); if (!t) { haptic("err"); toast("Say where you are.", 1); return; } const fr = $("spxFr").checked, cs = (CIRCS || []).filter(c => { const x = $("spxC_" + c.id); return x && x.checked; }).map(c => c.id); if (!fr && !cs.length) { haptic("err"); toast("Pick who sees it.", 1); return; } if (LPAUSE) { await sb.from("loc_prefs").upsert({ user_id: U.id, paused: false }); LPAUSE = false; }
    busy(g, true); const { data, error } = await sb.rpc("spot_set", { l: t, n: $("spxN").value.trim(), la: SPO.pin ? SPO.pin.latitude : null, lo: SPO.pin ? SPO.pin.longitude : null, fr, cs, hrs: SPO.h }); busy(g, false); if (error) { haptic("err"); if (!await modErr(error)) toast(error.message, 1); return; } haptic("ok"); closeSheet(); pushNote({ type: "spot" }); didThing("sp"); toast(data && data.people ? `Told ${data.people} ${data.people === 1 ? "person" : "people"}.` : "You're on the map. Add friends so someone sees it."); loadSpots(); } });

/* ---------- map ---------- */
const accCol = () => getComputedStyle(document.documentElement).getPropertyValue("--acc").trim() || "#c6f432";
async function openMap() { haptic(); closeSheet(); if (isKid()) { toast("Places are for members 16 and up.", 1); return; }
  let o = $("mapOv"); if (!o) { o = document.createElement("div"); o.id = "mapOv"; o.innerHTML = `<div id="mapBox"></div><button type="button" class="mbtn mback" id="mapX" aria-label="Close map"><svg class="ic" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button><button type="button" class="mbtn mloc" id="mapMe" aria-label="Go to my location"><svg class="ic" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg></button><div class="mcross" id="mCross" hidden>${PIN}</div><div class="mpan" id="mPan"></div>`; document.body.appendChild(o); }
  document.body.classList.add("map-on"); MEDIT = null; $("mPan").innerHTML = `<div class="skel sm"></div>`;
  try { await Promise.all([loadLeaflet(), loadPlaces(), loadSpots()]); } catch (e) { toast("Couldn't load the map. Check your connection.", 1); closeMap(); return; }
  if (!MAP) { let c = null; try { c = JSON.parse(localStorage.getItem("gu_mapc")); } catch (e) {} MAP = window.L.map("mapBox", { zoomControl: false, attributionControl: true }).setView(c && c.length === 3 ? [c[0], c[1]] : [39.5, -98.35], c && c.length === 3 ? c[2] : 4); MAP.attributionControl.setPrefix(false); window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(MAP); MLAY = window.L.layerGroup().addTo(MAP); MAP.on("move", () => { if (MEDIT && MCENT) MCENT.setLatLng(MAP.getCenter()); }); MAP.on("moveend", () => { const m = MAP.getCenter(); try { localStorage.setItem("gu_mapc", JSON.stringify([+m.lat.toFixed(2), +m.lng.toFixed(2), Math.min(13, MAP.getZoom())])); } catch (e) {} }); }
  if (!MAP._ro) { MAP._ro = new ResizeObserver(() => { MAP.invalidateSize({ animate: false }); $("mCross").style.top = $("mapBox").clientHeight / 2 + "px"; }); MAP._ro.observe($("mapBox")); }
  MAP.invalidateSize({ animate: false }); drawMap(true); }
function drawMap(fit) { if (!MAP) return; MLAY.clearLayers(); $("mCross").hidden = true; MCENT = null; const pts = [], b = CIRC, ms = (b && b.members) || [], Lf = window.L, col = accCol(), pin = (ll, html) => { pts.push(ll); return Lf.marker(ll, { icon: Lf.divIcon({ className: "", html, iconSize: [0, 0] }) }).addTo(MLAY); };
  (MYPL || []).forEach(p => { Lf.circle([p.lat, p.lng], { radius: p.radius, color: col, weight: 1.5, fillOpacity: 0.12 }).addTo(MLAY); pin([p.lat, p.lng], `<div class="mpin"><b>${esc(p.name)}</b></div>`).on("click", () => editPlace(p)); });
  const sp = SPOTS.filter(s => !s.me); sp.filter(s => s.lat != null).forEach(s => { const u = SPmap[s.uid] || {}; pin([s.lat, s.lng], `<div class="mpin o here">${AV(u, "sm")}<b>${esc(s.label)}</b></div>`).on("click", () => openProfile(s.uid)); });
  ((b && b.extra && b.extra.places) || []).filter(p => p.lat != null && p.uid !== U.id && !sp.some(s => s.uid === p.uid && s.lat != null)).forEach(p => { const m = ms.find(x => x.id === p.uid); if (m) pin([p.lat, p.lng], `<div class="mpin o${p.kind === "arrive" ? " here" : ""}">${AV({ display_name: m.name, username: m.username, avatar_path: m.avatar }, "sm")}<b>${esc(p.name)}</b></div>`); });
  drawMe(); if (fit) { if (pts.length) MAP.fitBounds(pts, { padding: [60, 60], maxZoom: 15 }); else locate(true); }
  const L2 = MYPL || [], who = p => [p.friends && "friends", ...(CIRCS || []).filter(c => p.circles.includes(c.id)).map(c => c.name)].filter(Boolean).join(", ");
  $("mPan").innerHTML = `${sp.length ? `<div class="mrowh"><b>Out right now</b></div><div class="mhere">${sp.map(s => { const u = SPmap[s.uid] || {}; return `<button type="button" class="chip" ${s.lat != null ? `data-mgo="${s.lat},${s.lng}"` : `data-prof="${esc(s.uid)}"`}>${AV(u, "sm")}${esc((u.display_name || u.username || "Someone").split(" ")[0])} · ${esc(s.label)} · ${ago(s.at)}</button>`; }).join("")}</div>` : ""}
    <div class="mrowh"><b>My places</b><span class="mute small">Pause all ${tgl("locPause", LPAUSE)}</span></div>
    ${L2.length ? `<div class="set-g">${L2.map(p => `<button type="button" class="set-row" data-pl="${esc(p.id)}"><span>${esc(p.name)}<small>${hereAt(p) ? "You're here · " : ""}${who(p) ? "Tells " + esc(who(p)) : "Not shared with anyone"}</small></span>${chev}</button>`).join("")}</div>` : `<p class="mute small">Save a place like the gym and your people get told when you get there.</p>`}
    <button type="button" class="btn acc" id="plAdd" style="margin-top:12px">+ Add a place</button><button type="button" class="btn ghost" data-t6="spot" style="margin-top:8px">Just say where I'm at</button><p class="mute small" style="margin-top:10px">Saved places check you in while the app is open.${IOS ? " For it to work with the app closed, open a place and tap Make it automatic." : ""} Only the place name gets shared, unless you turn the pin on.</p>`; }
function locate(quiet) { herePos().then(p => { drawMe(); if (MAP) MAP.setView([p.latitude, p.longitude], 16); if (MEDIT) fitR(); geoWatch(true); }).catch(er => { if (!quiet || /off|blocked/.test(er.message)) toast(er.message + " You can still search or drag the map.", 1); }); }
function editPlace(p) { haptic(); MEDIT = p ? Object.assign({}, p) : { name: "", radius: 150, circles: openCid ? [openCid] : [], friends: friendIds().length > 0, show_pin: false }; const e = MEDIT;
  if (p) MAP.setView([p.lat, p.lng], 16); else if (MEPOS) MAP.setView([MEPOS.latitude, MEPOS.longitude], 16); else locate(true);
  MLAY.clearLayers(); $("mCross").hidden = false; MCENT = window.L.circle(MAP.getCenter(), { radius: e.radius, color: accCol(), weight: 2, fillOpacity: 0.15 }).addTo(MLAY);
  $("mPan").innerHTML = `<div class="mrowh"><b>${p ? "Edit place" : "New place"}</b><button type="button" class="linkbtn" id="plBack">Cancel</button></div>
    <div class="plq"><div class="fsearch"><svg class="ic" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><input id="plQ" type="search" enterkeyhint="search" placeholder="Search a place or address" autocomplete="off"></div><button type="button" class="btn sm" id="plHere">Use where I am</button></div><div id="plRes"></div><p class="mute small" style="margin:4px 0 10px">Or drag the map until the pin is on it.</p>
    <label class="field"><span>Name</span><input id="plN" maxlength="30" value="${esc(e.name)}" placeholder="Gym"></label><div class="chips" style="justify-content:flex-start">${["Gym", "Work", "School", "Library", "Home"].map(n => `<button type="button" class="chip" data-pln="${n}">${n}</button>`).join("")}</div>
    <p class="set-lbl">Size <span id="plRv">${FT(e.radius)}</span></p><input type="range" id="plR" class="mrange" min="50" max="800" step="10" value="${e.radius}" aria-label="Size">
    <p class="set-lbl">Who gets told</p><div class="set-g"><div class="set-row"><span>My friends<small>${friendIds().length} right now</small></span>${tgl("plFr", !!e.friends)}</div>${(CIRCS || []).map(c => `<div class="set-row"><span>${esc(c.name)}<small>Circle</small></span>${tgl("plc_" + c.id, e.circles.includes(c.id))}</div>`).join("")}
    ${isMinor(P && P.answers) ? "" : `<div class="set-row"><span>Show the pin on their map<small>Off: they only see the name. Leave it off for home.</small></span>${tgl("plPin", !!e.show_pin)}</div>`}</div>
    ${isMinor(P && P.answers) ? `<p class="mute small">Under 18: only your friends see your places, and nobody sees the spot on the map.</p>` : ""}
    <button type="button" class="btn acc big" id="plSave" style="margin-top:14px"><span class="bl">Save place</span><span class="spin"></span></button>
    ${p ? `<button type="button" class="btn ghost" id="plAuto" style="margin-top:8px">Make it automatic</button><button type="button" class="linkbtn danger" id="plDel" style="margin:14px auto 0;display:block">Delete place</button>` : ""}`; $("mPan").scrollTop = 0; }
/* search as you type (Photon, made for that). Pressing search falls back to OpenStreetMap's own search */
let plN2 = 0, plDeb = null;
async function plSearch(full) { const q = ($("plQ") || {}).value ? $("plQ").value.trim() : ""; if (q.length < 3) { if ($("plRes")) $("plRes").innerHTML = ""; return; } const my = ++plN2; $("plRes").innerHTML = `<p class="mute small">Searching…</p>`; const c = MAP.getCenter(), near = MAP.getZoom() > 6 ? `&lat=${c.lat.toFixed(2)}&lon=${c.lng.toFixed(2)}` : ""; let L3 = [];
  try { const r = await fetch(`https://photon.komoot.io/api/?limit=6&lang=en&q=${encodeURIComponent(q)}${near}`); if (r.ok) L3 = ((await r.json()).features || []).map(f => { const p = f.properties || {}, g = (f.geometry || {}).coordinates || []; return { n: p.name || [p.housenumber, p.street].filter(Boolean).join(" "), s: [p.name && p.street ? [p.housenumber, p.street].filter(Boolean).join(" ") : "", p.city || p.county, p.state].filter(Boolean).join(", "), a: g[1], o: g[0] }; }).filter(x => x.n && x.a != null); } catch (e) {}
  if (!L3.length && full) try { const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(q)}`); L3 = (await r.json()).map(x => { const a = String(x.display_name || "").split(", "); return { n: a[0], s: a.slice(1, 4).join(", "), a: +x.lat, o: +x.lon }; }); } catch (e) {}
  if (my !== plN2 || !$("plRes")) return; $("plRes").innerHTML = L3.length ? L3.map(x => { const d = MEPOS ? hav(MEPOS.latitude, MEPOS.longitude, x.a, x.o) : 0; return `<button type="button" class="plr" data-ll="${x.a},${x.o}"><b>${esc(x.n)}</b><small>${esc(x.s)}${d && d < 8e4 ? " · " + FT(d) : ""}</small></button>`; }).join("") : `<p class="mute small">${full ? "Nothing found. Try the street address, or drag the map." : "Nothing yet. Keep typing, or press search."}</p>`; }
document.addEventListener("input", e => { if (e.target.id === "plQ") { clearTimeout(plDeb); plDeb = setTimeout(() => plSearch(), 500); } });
document.addEventListener("click", async e => { const T = e.target, g = T.closest("[data-mgo]"); if (g) { haptic(); const [a, b] = g.dataset.mgo.split(",").map(Number); MAP.setView([a, b], 16); } if (T.closest("#plHere")) { haptic(); try { const p = await herePos(); MAP.setView([p.latitude, p.longitude], 17, { animate: false }); drawMe(); fitR(); haptic("ok"); } catch (er) { haptic("err"); toast(er.message, 1); } } });
setInterval(() => { if (curScr === "appScreen" && document.visibilityState === "visible" && VIEWS[cur] === "today") loadSpots(); }, 60000);


/* ---------- optional tour ---------- */
const TOUR = [
  { v: "today", h: "day", q: "#hero5", t: "This is your day", b: "The ring fills as you check things off. Finish 80% and the day counts. Everything you do earns XP." },
  { v: "today", h: "day", q: ".streakchip", t: "Your streak", b: "One more for every day you finish. Tap it any time to see how it counts." },
  { v: "today", h: "day", q: "#dayBox, #setupCard", t: "Your checklist", b: "One part of the day at a time, plus three quests that change daily. It starts empty because it should be yours, not a copy of someone else's." },
  { v: "plan", q: "#planHub .tiles, #planHub .trn", t: "Your plan", b: "Training, food, skin, side hustle. Tap a tile to open it. Press Start on a workout and it walks you through every set." },
  { v: "plan", q: ".packs", t: "Not sure what to add?", b: "Packs are small sets of habits. Pick one, keep what you like." },
  { v: "coach", q: "#composer", t: "Your coach", b: "Tell it what you want to change. It asks a few questions and hands you habits to add." },
  { v: "today", h: "day", q: "#fStrip, #qaBtn", t: "Stories and friends", b: "Share your day for 24 hours. Tap anyone's face for their profile or story. The + does everything else fast." },
  { v: "today", h: "circles", q: "#hmSeg", t: "Feed, Circles, Ranks", b: "Your people live here. Circles see each other's day and get told when someone misses. Ranks is the leaderboard." },
  { v: "journal", q: ".jx-go, .jx-pg", t: "Your journal", b: "Five taps, about a minute. After a week it shows you what your good days have in common." },
  { v: "today", q: "#meBtn", h: "day", t: "You", b: "Your profile, badges and settings. Themes, Face ID and this tour are behind the gear. That's it, go lock in." }];
let TR = -1;
function tourAsk() { if (store.get("gu_tour", 0)) return; openSheet(`<div class="tr-ask"><span class="tr-i">${pic("play")}</span><h3>Want a quick tour?</h3><p class="mute">10 taps, under a minute. It shows you where things are and how the streak works.</p><button class="btn acc big" type="button" id="trGo">Show me around</button><button class="btn text" type="button" id="trNo">No thanks, I'll explore</button><p class="mute small">You can always start it from Settings.</p></div>`); }
function startTour() { store.set("gu_tour", 1); closeSheet(); sub = null; planSeg(null); TR = 0; document.body.classList.add("tour-on"); $("tourOv").hidden = false; tourStep(); }
function endTour() { TR = -1; document.body.classList.remove("tour-on"); $("tourOv").hidden = true; }
async function tourStep() { const s = TOUR[TR], my = TR, o = $("tourOv"); o.classList.add("mv"); if (VIEWS[cur] !== s.v) { goTab(s.v); await wait(RM ? 120 : 480); if (SW) await wait(200); }
  if (s.h && hTab !== s.h) { hmTab(s.h); await wait(120); } if (TR !== my) return;
  const el = s.q.split(",").map(q => [...document.querySelectorAll(q.trim())].find(x => x.offsetWidth)).find(Boolean); let r = { left: innerWidth / 2 - 40, top: innerHeight / 3, width: 80, height: 40 };
  if (el) { if (s.v !== "coach") { const b = el.getBoundingClientRect(); window.scrollTo({ top: Math.max(0, scrollY + b.top - Math.max(90, (innerHeight - b.height) / 2 - 90)), behavior: "instant" }); await wait(80); } r = el.getBoundingClientRect(); } if (TR !== my) return;
  const p = 8, L0 = Math.max(6, r.left - p), T0 = Math.max(6, r.top - p), W0 = Math.min(innerWidth - 6 - L0, r.width + p * 2), H0 = Math.min(innerHeight * .5, r.height + p * 2), low = T0 + H0 / 2 > innerHeight / 2;
  const h = $("trH"); h.style.cssText = `left:${L0}px;top:${T0}px;width:${W0}px;height:${H0}px`; const c = $("trC"); c.style.cssText = low ? `bottom:${innerHeight - T0 + 16}px` : `top:${T0 + H0 + 16}px`;
  c.innerHTML = `<b>${s.t}</b><p>${s.b}</p><div class="tr-f"><small>${TR + 1} of ${TOUR.length}</small><span>${TR < TOUR.length - 1 ? '<button type="button" class="chip" id="trX">Skip</button>' : ""}<button type="button" class="btn acc sm" id="trN">${TR === TOUR.length - 1 ? "Done" : "Next"}</button></span></div>`; o.classList.remove("mv"); }
document.addEventListener("click", e => { const T = e.target; if (T.closest("#trGo,#stTour")) { startTour(); return; } if (T.closest("#trNo")) { store.set("gu_tour", 1); closeSheet(); return; } if (T.closest("#trX")) { haptic(); endTour(); return; } if (T.closest("#trN")) { haptic(); if (TR >= TOUR.length - 1) { endTour(); haptic("ok"); confetti(); } else { TR++; tourStep(); } } });

/* ---------- people: the server decides what you may see. locked = private and not a friend ---------- */
async function getPeople(ids) { ids = [...new Set(ids.filter(Boolean))]; if (!ids.length) return []; const { data, error } = await sb.rpc("people", { ids }); if (error) return ids.map(i => SPmap[i]).filter(Boolean); (data || []).forEach(x => SPmap[x.id] = x); return data || []; }

/* ---------- stories: 24 hours, photo, video or a background, with text, stickers, drawing and music ---------- */
const TRACKS = [["night-drive", "Night Drive", "Phonk"], ["grind", "Grind", "Trap"], ["no-days-off", "No Days Off", "Drill"], ["lock-in", "Lock In", "House"], ["late-study", "Late Study", "Lo-fi"], ["neon", "Neon", "Synth"], ["quiet-win", "Quiet Win", "Piano"], ["cold-morning", "Cold Morning", "Ambient"]];
const trk = id => TRACKS.find(t => t[0] === id);
const AUD = new Audio(); AUD.loop = true; AUD.preload = "none";
function playTrack(id, vol) { if (!trk(id)) { AUD.pause(); return; } const u = new URL("music/" + id + ".mp3", location.href).href; if (AUD.src !== u) AUD.src = u; AUD.volume = vol == null ? .85 : vol; const p = AUD.play(); if (p) p.catch(() => {}); }
let STO = {}, SEEN = new Set(), stoAt = 0;
async function loadStories(force) { if (!U || !SP) return; if (!force && Date.now() - stoAt < 20000) return; stoAt = Date.now();
  const [s, v] = await Promise.all([sb.from("stories").select("*").order("created_at").limit(300), sb.from("story_views").select("story_id").eq("user_id", U.id)]); if (s.error) return;
  const now = Date.now(), rows = s.data || [], old = rows.filter(x => x.user_id === U.id && new Date(x.expires_at) <= now); STO = {}; rows.filter(x => new Date(x.expires_at) > now).forEach(x => (STO[x.user_id] = STO[x.user_id] || []).push(x)); SEEN = new Set((v.data || []).map(x => x.story_id));
  if (old.length) { sb.storage.from("social").remove(old.flatMap(x => [x.media_path, x.overlay_path]).filter(Boolean)).catch(() => {}); old.forEach(x => sb.from("stories").delete().eq("id", x.id).then(() => {})); } }
const hasSt = id => !!(STO[id] || []).length, freshSt = id => (STO[id] || []).some(x => !SEEN.has(x.id));
const ringC = id => hasSt(id) ? (id !== U.id && freshSt(id) ? " sr new" : " sr") : "";
async function drawStrip() { const el = $("fStrip"); if (!el) return; await loadStories(); const fr = friendIds(), others = Object.keys(STO).filter(id => id !== U.id && !fr.includes(id)); await getPeople([...fr, ...others].filter(id => !SPmap[id] || SPmap[id].locked));
  const L = [...fr, ...others.slice(0, 12)].map(id => SPmap[id]).filter(Boolean).sort((a, b) => (freshSt(b.id) - freshSt(a.id)) || (hasSt(b.id) - hasSt(a.id)) || liveStreak(b) - liveStreak(a)); await signUrls([SP.avatar_path, ...L.map(x => x.avatar_path)]); if (!$("fStrip")) return;
  $("fStrip").innerHTML = `<button type="button" class="fst mine" id="stMine"><span class="fsa${ringC(U.id)}">${AV(SP)}<em class="plus">+</em></span><small>Your story</small></button>` + L.map(x => { const st = liveStreak(x); return `<button type="button" class="fst${st ? " hot" : ""}" ${hasSt(x.id) ? `data-story="${esc(x.id)}"` : `data-prof="${esc(x.id)}"`}><span class="fsa${ringC(x.id)}">${AV(x)}${st ? `<em>${st}</em>` : ""}</span><small>${esc((x.display_name || x.username || "").split(" ")[0])}</small></button>`; }).join("") + `<button type="button" class="fst add" id="fAdd"><span class="av">+</span><small>Add</small></button>`; }

/* viewer */
let SV = null, svT = null;
async function openStory(uid, at) { const l = STO[uid]; if (!l || !l.length) { openProfile(uid); return; } haptic(); const order = uid === U.id ? [uid] : [uid, ...[...document.querySelectorAll("#fStrip [data-story]")].map(b => b.dataset.story).filter(x => x !== uid && freshSt(x))]; let i = at != null ? at : l.findIndex(x => !SEEN.has(x.id)); if (i < 0 || (uid === U.id && at == null)) i = 0;
  SV = { order, o: 0, i, mute: false, hold: false }; if (l[i].music) playTrack(l[i].music); $("stv").hidden = false; document.body.classList.add("st-on"); closeSheet(); showStory(); }
function closeStory() { SV = null; cancelAnimationFrame(svT); AUD.pause(); $("stv").hidden = true; $("stv").innerHTML = ""; document.body.classList.remove("st-on"); drawStrip(); }
async function showStory() { if (!SV) return; cancelAnimationFrame(svT); const uid = SV.order[SV.o], l = STO[uid] || [], x = l[SV.i], u = SPmap[uid] || (uid === U.id ? SP : {}) || {}; if (!x) { closeStory(); return; } const me = uid === U.id, my = SV.k = {}; await signUrls([x.media_path, x.overlay_path, u.avatar_path]); if (!SV || SV.k !== my) return; const url = urlCache[x.media_path], ov = x.overlay_path && urlCache[x.overlay_path], tr = trk(x.music);
  $("stv").innerHTML = `<div class="sv-st">${x.media_type === "video" ? `<video id="svV" src="${esc(url || "")}" playsinline ${tr ? "muted" : ""}></video>` : `<img id="svI" src="${esc(url || "")}" alt="${esc(x.body || "Story")}">`}${ov ? `<img class="sv-ov" src="${esc(ov)}" alt="">` : ""}</div><div class="sv-tap"><button type="button" id="svP" aria-label="Previous"></button><button type="button" id="svN" aria-label="Next"></button></div>
    <div class="sv-top"><div class="sv-bars">${l.map((_, i) => `<i><u style="width:${i < SV.i ? 100 : 0}%"></u></i>`).join("")}</div><div class="sv-h"><button type="button" class="sv-u" data-svprof="${esc(uid)}">${AV(u, "sm")}<span><b>${me ? "Your story" : esc(u.display_name || u.username || "Someone")}</b><small>${ago(x.created_at)}${x.audience === "public" ? " · everyone" : ""}</small></span></button><button type="button" class="sv-b" id="svMute" aria-label="Sound">${SV.mute ? "🔇" : "🔊"}</button><button type="button" class="sv-b" id="svX" aria-label="Close">${IC.x}</button></div>${tr ? `<div class="sv-mu"><span class="eqz"><i></i><i></i><i></i></span>${tr[1]}</div>` : ""}</div>
    <div class="sv-bot">${me ? `<button type="button" class="chip" id="svSeen">Seen by…</button><button type="button" class="chip" id="svDel">${IC.trash}Delete</button>` : `<div class="sv-re">${["🔥", "💪", "👏", "❤️", "😂"].map(r => `<button type="button" data-react="${r}">${r}</button>`).join("")}</div><button type="button" class="chip" id="svRep">Report</button>`}</div>`;
  if (tr && !SV.mute) playTrack(x.music); else AUD.pause(); const v = $("svV"), bar = $("stv").querySelectorAll(".sv-bars u")[SV.i]; let dur = tr ? 9000 : 6000, t = 0, last = performance.now(), ready = !v && !url;
  if (v) { v.muted = !!tr || SV.mute; v.onloadedmetadata = () => { dur = Math.min(30, v.duration || 10) * 1000; ready = true; }; v.onerror = () => { ready = true; dur = 2500; toast("This phone can't play that video.", 1); }; v.play().catch(() => { v.muted = true; v.play().catch(() => {}); }); } else { const im = $("svI"); if (im.complete && im.naturalWidth) ready = true; im.onload = im.onerror = () => { ready = true; }; }
  if (!SEEN.has(x.id)) { SEEN.add(x.id); if (!me) sb.from("story_views").insert({ story_id: x.id, user_id: U.id }).then(() => {}); }
  if (me) sb.from("story_views").select("user_id,react").eq("story_id", x.id).then(r => { const b = $("svSeen"); if (SV && SV.k === my && b) { SV.seen = r.data || []; b.textContent = "Seen by " + SV.seen.length; } });
  const f = n => { if (!SV || SV.k !== my) return; if (ready && !SV.hold && !document.body.classList.contains("sheet-on")) t += n - last; last = n; if (v && ready && !SV.hold) t = Math.max(t, v.currentTime * 1000); bar.style.width = Math.min(100, t / dur * 100) + "%"; if (t >= dur) { stepStory(1); return; } svT = requestAnimationFrame(f); }; svT = requestAnimationFrame(f); }
function stepStory(d) { if (!SV) return; const l = STO[SV.order[SV.o]] || []; SV.i += d; if (SV.i < 0) { if (SV.o > 0) { SV.o--; SV.i = (STO[SV.order[SV.o]] || []).length - 1; } else SV.i = 0; } else if (SV.i >= l.length) { SV.o++; SV.i = 0; if (SV.o >= SV.order.length) { closeStory(); return; } } showStory(); }
document.addEventListener("click", async e => { const T = e.target; const s = T.closest("[data-story]"); if (s) { openStory(s.dataset.story); return; }
  if (T.closest("#stMine")) { haptic(); if (hasSt(U.id)) openSheet(`<h3 style="margin-top:0">Your story</h3><button type="button" class="wopt" id="smV"><b>Watch it</b><small>${STO[U.id].length} up right now</small></button><button type="button" class="wopt" id="smA"><b>Add another</b><small>Photo, video, text or your day</small></button>`); else openStoryPick(); return; }
  if (T.closest("#smV")) { openStory(U.id); return; } if (T.closest("#smA")) { openStoryPick(); return; }
  if (!SV) return; if (T.closest("#svX")) { haptic(); closeStory(); return; }
  if (T.closest("#svMute")) { SV.mute = !SV.mute; T.closest("#svMute").textContent = SV.mute ? "🔇" : "🔊"; const x = STO[SV.order[SV.o]][SV.i], v = $("svV"); if (x.music) { if (SV.mute) AUD.pause(); else playTrack(x.music); } else if (v) v.muted = SV.mute; return; }
  const pr = T.closest("[data-svprof]"); if (pr) { const id = pr.dataset.svprof; closeStory(); openProfile(id); return; }
  const re = T.closest("[data-react]"); if (re) { haptic("ok"); const x = STO[SV.order[SV.o]][SV.i]; re.classList.add("hit"); for (let k = 0; k < 7; k++) { const f = document.createElement("i"); f.className = "flt"; f.textContent = re.dataset.react; const b = re.getBoundingClientRect(); f.style.cssText = `left:${b.left + 6}px;top:${b.top - 10}px;--x:${(Math.random() * 90 - 45).toFixed(0)}px;--dl:${(k * .06).toFixed(2)}s`; document.body.appendChild(f); setTimeout(() => f.remove(), 1600); } await sb.from("story_views").upsert({ story_id: x.id, user_id: U.id, react: re.dataset.react }, { onConflict: "story_id,user_id" }); return; }
  if (T.closest("#svSeen")) { const L = SV.seen || []; await getPeople(L.map(x => x.user_id)); await signUrls(L.map(x => (SPmap[x.user_id] || {}).avatar_path)); openSheet(`<h3 style="margin-top:0">Seen by ${L.length}</h3>${L.map(x => frow(SPmap[x.user_id], x.react ? `<span style="font-size:24px">${esc(x.react)}</span>` : "")).join("") || `<p class="mute">Nobody yet.</p>`}`, null, 1); return; }
  const dl = T.closest("#svDel"); if (dl) { if (!dl.dataset.sure) { dl.dataset.sure = 1; dl.lastChild.textContent = "Tap again"; haptic("err"); return; } const x = STO[U.id][SV.i]; await sb.from("stories").delete().eq("id", x.id); sb.storage.from("social").remove([x.media_path, x.overlay_path].filter(Boolean)).catch(() => {}); STO[U.id] = STO[U.id].filter(y => y !== x); if (!STO[U.id].length) delete STO[U.id]; stoAt = Date.now(); closeStory(); toast("Story deleted"); return; }
  const rp = T.closest("#svRep"); if (rp) { if (!rp.dataset.sure) { rp.dataset.sure = 1; rp.textContent = "Tap again to report"; haptic("err"); return; } const id = SV.order[SV.o], x = STO[id][SV.i]; closeStory(); sendReport({ story_id: x.id, user_id: id, reason: "reported story" }); } });
(() => { const o = $("stv"); let x0 = 0, y0 = 0, t0 = 0, on = 0; o.addEventListener("pointerdown", e => { if (!SV || !e.target.closest(".sv-tap")) return; on = 1; x0 = e.clientX; y0 = e.clientY; t0 = Date.now(); SV.hold = true; const v = $("svV"); if (v) v.pause(); });
  const up = e => { if (!on || !SV) { on = 0; return; } on = 0; SV.hold = false; const v = $("svV"); if (v) v.play().catch(() => {}); const dy = e.clientY - y0, dx = e.clientX - x0; if (dy > 80 && dy > Math.abs(dx)) { closeStory(); return; } if (Math.abs(dx) > 60) { stepStory(dx < 0 ? 1 : -1); return; } if (Date.now() - t0 < 350 && e.type === "pointerup") stepStory(e.clientX < innerWidth * .33 ? -1 : 1); }; o.addEventListener("pointerup", up); o.addEventListener("pointercancel", up); o.addEventListener("contextmenu", e => e.preventDefault()); })();

document.addEventListener("click", async e => { const w = e.target.closest("[data-mstory]"); if (w) { const { data } = await sb.from("stories").select("*").eq("id", w.dataset.mstory).maybeSingle(); if (!data) { toast("That story is already gone."); return; } await getPeople([data.user_id]); STO[data.user_id] = [data]; stoAt = 0; openStory(data.user_id, 0); return; }
  const d = e.target.closest("[data-mdel]"); if (d) { if (!d.dataset.sure) { d.dataset.sure = 1; d.textContent = "Tap again"; haptic("err"); return; } const r = await sb.rpc("mod_del_story", { s: d.dataset.mdel }); toast(r.error ? "Couldn't delete it." : "Story deleted", !!r.error); if (!r.error) d.remove(); } });
/* editor. Everything is laid out on a 1080 x 1920 page, and text is drawn to its own little canvas, so what you see is what gets posted */
const SW_ = 1080, SH_ = 1920, SBG = [["#c6f432", "#5d7f00"], ["#ff7a3d", "#7a1330"], ["#74dcff", "#1b2f86"], ["#b69bff", "#3a1670"], ["#ff8db4", "#7a1f58"], ["#23261f", "#0a0b0a"], ["#f4f1e6", "#cfcab6"]];
const SCOL = ["#ffffff", "#0a0a0b", "#c6f432", "#ff5d4a", "#ffb054", "#ffe066", "#74dcff", "#b69bff", "#ff8db4", "#8fd6ae"];
const SFONT = [["Clean", "700", "Sora, system-ui, sans-serif"], ["Classic", "italic 600", "Georgia, 'Times New Roman', serif"], ["Marker", "400", "'Marker Felt', 'Chalkboard SE', 'Comic Sans MS', cursive"], ["Type", "600", "'Courier New', monospace"], ["Loud", "900", "Impact, 'Arial Black', 'Helvetica Neue', sans-serif"]];
const SSTY = ["Plain", "Box", "Glow", "Outline"];
let SE = null;
function openStoryPick() { if (!SP) { closeSheet(); openProfileEdit(); return; } openSheet(`<h3 style="margin-top:0">Add to your story</h3><p class="mute small" style="margin-top:-6px">Gone after 24 hours.</p><div class="spick"><button type="button" id="skP">${pic("cam")}<b>Photo or video</b></button><button type="button" id="skT"><span class="spk-a">Aa</span><b>Text</b></button><button type="button" id="skD">${pic("routine")}<b>My day</b><small>Your ring and streak</small></button></div>`); }
document.addEventListener("click", e => { const T = e.target; if (T.closest("#skT")) { closeSheet(); openStoryEditor({ kind: "text" }); return; } if (T.closest("#skD")) { closeSheet(); openStoryEditor({ kind: "day" }); return; }
  if (T.closest("#skP")) { const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/*,video/*"; inp.onchange = async () => { const f = inp.files[0]; if (!f) return; if (f.type.startsWith("video")) { if (f.size > 45e6) { toast("That video is over 45 MB. Trim it and try again.", 1); return; } closeSheet(); openStoryEditor({ kind: "video", file: f }); return; } try { const im = await shrink(f, 1920); const i = new Image(); i.onload = () => { closeSheet(); openStoryEditor({ kind: "photo", img: i }); }; i.onerror = () => toast("Couldn't read that photo", 1); i.src = im.data; } catch (er) { toast(er.message, 1); } }; inp.click(); } });
const mkCv = (w, h) => { const c = document.createElement("canvas"); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };
const dark = h => { const n = parseInt(h.slice(1), 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 < 140; };
function rr(g, x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function bgCanvas() { const c = mkCv(SW_, SH_), g = c.getContext("2d"); if (SE.kind === "photo") { const i = SE.img, r = i.width / i.height, sm = mkCv(24, 42), sg = sm.getContext("2d"), k0 = Math.max(24 / i.width, 42 / i.height); sg.drawImage(i, (24 - i.width * k0) / 2, (42 - i.height * k0) / 2, i.width * k0, i.height * k0); g.imageSmoothingQuality = "high"; g.drawImage(sm, 0, 0, SW_, SH_); g.fillStyle = "rgba(0,0,0,.28)"; g.fillRect(0, 0, SW_, SH_); const near = r < .75, k = near ? Math.max(SW_ / i.width, SH_ / i.height) : Math.min(SW_ / i.width, SH_ / i.height); g.drawImage(i, (SW_ - i.width * k) / 2, (SH_ - i.height * k) / 2, i.width * k, i.height * k); return c; }
  const b = SBG[SE.bg], l = g.createLinearGradient(0, 0, SW_ * .5, SH_); l.addColorStop(0, b[0]); l.addColorStop(1, b[1]); g.fillStyle = l; g.fillRect(0, 0, SW_, SH_); return c; }
function textCanvas(it) { const f = SFONT[it.font], fs = it.fs || 92, m = mkCv(4, 4).getContext("2d"), font = `${f[1]} ${fs}px ${f[2]}`; m.font = font; const max = 920, lines = []; String(it.t).split("\n").forEach(p => { let l = ""; p.split(" ").forEach(w => { while (m.measureText(w).width > max && w.length > 1) { let n = w.length - 1; while (n > 1 && m.measureText(w.slice(0, n)).width > max) n--; if (l) { lines.push(l); l = ""; } lines.push(w.slice(0, n)); w = w.slice(n); } const t = l ? l + " " + w : w; if (m.measureText(t).width > max && l) { lines.push(l); l = w; } else l = t; }); lines.push(l); });
  const W1 = Math.max(...lines.map(l => m.measureText(l).width)), lh = fs * 1.22, px = 44, c = mkCv(W1 + px * 2, lines.length * lh + px * 1.4), g = c.getContext("2d"); g.font = font; g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round"; const s = SSTY[it.sty];
  if (s === "Box") { g.fillStyle = it.c; rr(g, 0, 0, c.width, c.height, 34); g.fill(); g.fillStyle = dark(it.c) ? "#fff" : "#0a0a0b"; } else g.fillStyle = s === "Glow" ? "#fff" : it.c; lines.forEach((l, i) => { const x = c.width / 2, y = px * .7 + lh * (i + .5); if (s === "Glow") { g.shadowColor = it.c; for (const b of [40, 22]) { g.shadowBlur = b; g.fillText(l, x, y); } g.shadowBlur = 0; } if (s === "Outline") { g.strokeStyle = dark(it.c) ? "#fff" : "#0a0a0b"; g.lineWidth = fs * .16; g.strokeText(l, x, y); } if (s === "Plain") { g.shadowColor = "rgba(0,0,0,.35)"; g.shadowBlur = 14; } g.fillText(l, x, y); g.shadowBlur = 0; }); return c; }
const accHex = () => (THEMES.find(x => x[0] === themeNow()) || THEMES[0])[4];
function stickerCanvas(k) { const F = "Sora, system-ui, sans-serif"; if (k.startsWith("e:")) { const c = mkCv(260, 260), g = c.getContext("2d"); g.font = "200px system-ui, 'Apple Color Emoji', 'Noto Color Emoji'"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(k.slice(2), 130, 142); return c; }
  const pill = (big, small, bg, fg) => { const m = mkCv(4, 4).getContext("2d"); m.font = `700 88px ${F}`; const w1 = m.measureText(big).width; m.font = `600 44px ${F}`; const w2 = m.measureText(small).width, w = w1 + w2 + 130, c = mkCv(w, 150), g = c.getContext("2d"); g.fillStyle = bg; rr(g, 0, 0, w, 150, 75); g.fill(); g.fillStyle = fg; g.textBaseline = "middle"; g.font = `700 88px ${F}`; g.fillText(big, 52, 80); g.font = `600 44px ${F}`; g.fillText(small, 52 + w1 + 24, 82); return c; };
  if (k === "streak") return pill(String(streak()), "day streak 🔥", "#0a0a0b", "#ffffff"); if (k === "done") return pill(`${doneOf(today)}/${N()}`, "done today", "#c6f432", "#0a0a0b"); if (k === "time") return pill(new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }), "", "#ffffff", "#0a0a0b"); if (k === "gym") { const w = (D[today] || {}).wo; return pill(w ? w.n : "Trained", w ? `${w.sets} sets, ${w.min} min` : "today", "#ff5d4a", "#ffffff"); }
  const c = mkCv(860, 1060), g = c.getContext("2d"), a = accHex(), n = N(), d = doneOf(today), p = n ? d / n : 0; g.fillStyle = "rgba(10,11,10,.93)"; rr(g, 0, 0, 860, 1060, 70); g.fill(); g.lineWidth = 44; g.lineCap = "round"; g.strokeStyle = "#2a2e28"; g.beginPath(); g.arc(430, 400, 250, 0, 7); g.stroke(); if (p) { g.strokeStyle = a; g.beginPath(); g.arc(430, 400, 250, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p); g.stroke(); } g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = "#fff"; g.font = `700 150px ${F}`; g.fillText(Math.round(p * 100) + "%", 430, 390); g.font = `500 42px ${F}`; g.fillStyle = "#a3a69c"; g.fillText(`${d} of ${n} done`, 430, 500); g.fillStyle = "#fff"; g.font = `700 76px ${F}`; g.fillText(p >= .8 ? "Locked in." : "Still working.", 430, 770); g.font = `600 46px ${F}`; g.fillStyle = a; g.fillText(`${streak()} day streak`, 430, 860); g.font = `600 34px ${F}`; g.fillStyle = "#73766d"; g.fillText(kd(today).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }), 430, 960); return c; }
function openStoryEditor(o) { SE = { kind: o.kind, img: o.img, file: o.file, url: o.file ? URL.createObjectURL(o.file) : null, bg: o.kind === "day" ? 5 : 0, items: [], st: [], tool: null, col: "#ffffff", pen: 0, size: 16, music: null, aud: "friends", sel: null }; document.body.classList.add("st-on"); $("ste").hidden = false;
  $("ste").innerHTML = `<div class="se-st" id="seSt"><div class="se-pg" id="sePg"></div><div class="se-snap" id="seSnap"></div></div><div class="se-top"><button type="button" class="sv-b" id="seX" aria-label="Close">${IC.x}</button><span></span><button type="button" class="sv-b" data-set="text" aria-label="Text">Aa</button><button type="button" class="sv-b" data-set="stick" aria-label="Stickers">😀</button><button type="button" class="sv-b" data-set="draw" aria-label="Draw">${IC.pen}</button><button type="button" class="sv-b" data-set="music" aria-label="Music">♫</button>${SE.kind === "photo" || SE.kind === "video" ? "" : `<button type="button" class="sv-b" data-set="bg" aria-label="Background"><i class="se-bg"></i></button>`}</div><div class="se-draw" id="seDraw" hidden></div><div class="se-mu" id="seMu" hidden></div><div class="se-trash" id="seTr">${IC.trash}</div><div class="se-bot" id="seBot"></div>`; layStage(); if (o.kind === "day") addItem({ k: "stk", v: "day", x: .5, y: .46, s: 1 }); if (o.kind === "text") setTimeout(() => editText(null), 200); drawBot(); }
function layStage() { const pg = $("sePg"); if (!SE || !pg) return; const w = Math.min(innerWidth, innerHeight * 9 / 16), h = w * 16 / 9; SE.k = w / SW_; const b = $("seSt"); b.style.width = w + "px"; b.style.height = Math.min(innerHeight, h) + "px"; pg.style.width = w + "px"; pg.style.height = h + "px"; pg.innerHTML = ""; if (SE.kind === "video") { const v = document.createElement("video"); v.src = SE.url; v.autoplay = v.loop = v.muted = true; v.setAttribute("playsinline", ""); v.className = "se-base"; pg.appendChild(v); v.play().catch(() => {}); } else { const c = bgCanvas(); c.className = "se-base"; pg.appendChild(c); } SE.dc = mkCv(SW_, SH_); SE.dc.className = "se-ink"; pg.appendChild(SE.dc); reInk(); SE.items.forEach(it => { it.el = null; paintItem(it); }); }
addEventListener("resize", () => { if (SE && !document.body.classList.contains("sheet-on") && !$("seEdit")) layStage(); });
function drawBot() { const pub = SP && SP.public && !SP.minor; $("seBot").innerHTML = `<div class="se-aud"><button type="button" data-aud="friends" class="${SE.aud === "friends" ? "on" : ""}">Friends</button>${pub ? `<button type="button" data-aud="public" class="${SE.aud === "public" ? "on" : ""}">Everyone</button>` : ""}</div><button type="button" class="btn acc" id="seGo"><span class="bl">Share</span><span class="spin"></span></button>`; const m = $("seMu"), t = trk(SE.music); m.hidden = !t; if (t) m.innerHTML = `<span class="eqz"><i></i><i></i><i></i></span>${t[1]}<button type="button" id="seMx" aria-label="Remove music">${IC.x}</button>`; }
function addItem(it) { Object.assign(it, { r: it.r || 0 }); SE.items.push(it); paintItem(it); return it; }
function paintItem(it) { const c = it.k === "text" ? textCanvas(it) : stickerCanvas(it.v); it.cv = c; if (it.el) it.el.remove(); it.el = c; c.className = "se-it"; $("sePg").appendChild(c); placeItem(it); }
function placeItem(it) { const k = SE.k, c = it.cv; c.style.width = c.width * k + "px"; c.style.height = c.height * k + "px"; c.style.transform = `translate(${it.x * SW_ * k - c.width * k / 2}px,${it.y * SH_ * k - c.height * k / 2}px) rotate(${it.r}rad) scale(${it.s})`; }
/* drawing */
function ink(g, s) { if (!s.p.length) return; g.save(); g.lineCap = g.lineJoin = "round"; g.lineWidth = s.w; g.strokeStyle = g.fillStyle = s.c; if (s.pen === 1) g.globalAlpha = .45; if (s.pen === 2) { g.shadowColor = s.c; g.shadowBlur = s.w * 1.6; g.strokeStyle = g.fillStyle = "#fff"; } g.beginPath(); const p = s.p; if (p.length === 1) { g.arc(p[0][0], p[0][1], s.w / 2, 0, 7); g.fill(); } else { g.moveTo(p[0][0], p[0][1]); for (let i = 1; i < p.length - 1; i++) g.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2); g.lineTo(p[p.length - 1][0], p[p.length - 1][1]); g.stroke(); if (s.pen === 2) g.stroke(); } g.restore(); }
function reInk() { const g = SE.dc.getContext("2d"); g.clearRect(0, 0, SW_, SH_); SE.st.forEach(s => ink(g, s)); }
function drawTools() { const d = $("seDraw"), on = SE.tool === "draw"; d.hidden = !on; $("ste").classList.toggle("drawing", on); if (!on) return; d.innerHTML = `<div class="se-dt"><button type="button" class="chip" id="seUn">Undo</button><div class="se-pens">${["Pen", "Marker", "Neon"].map((p, i) => `<button type="button" data-pen="${i}" class="${SE.pen === i ? "on" : ""}">${p}</button>`).join("")}</div><button type="button" class="chip on" id="seDd">Done</button></div><input type="range" id="seSz" min="6" max="70" value="${SE.size}" aria-label="Brush size"><div class="se-cols">${SCOL.map(c => `<button type="button" data-col="${c}" class="${c === SE.col ? "on" : ""}" style="background:${c}" aria-label="Color"></button>`).join("")}</div>`; }
/* text entry */
function editText(it) { const x = SE.ed = it ? Object.assign({}, it) : { k: "text", t: "", font: 0, sty: 0, c: "#ffffff", x: .5, y: .4, s: 1, r: 0 }; SE.edOf = it; if (it) it.el.style.visibility = "hidden"; const o = document.createElement("div"); o.id = "seEdit"; o.className = "se-ed"; o.innerHTML = `<div class="se-dt"><div class="se-pens" id="seSty"></div><button type="button" class="chip on" id="seOk">Done</button></div><textarea id="seTx" maxlength="220" rows="2" placeholder="Type something" autocapitalize="sentences">${esc(x.t)}</textarea><div class="se-edf"><div class="se-pens hscroll" id="seFn"></div><div class="se-cols" id="seCo"></div></div>`; $("ste").appendChild(o); edPaint(); const ta = $("seTx"); ta.focus(); ta.oninput = () => { x.t = ta.value; ta.style.height = "auto"; ta.style.height = Math.min(innerHeight * .4, ta.scrollHeight) + "px"; }; ta.oninput(); }
function edPaint() { const x = SE.ed, f = SFONT[x.font], ta = $("seTx"), s = SSTY[x.sty]; $("seSty").innerHTML = SSTY.map((n, i) => `<button type="button" data-sty="${i}" class="${i === x.sty ? "on" : ""}">${n}</button>`).join(""); $("seFn").innerHTML = SFONT.map((n, i) => `<button type="button" data-fnt="${i}" class="${i === x.font ? "on" : ""}" style="font-family:${esc(n[2])}">${n[0]}</button>`).join(""); $("seCo").innerHTML = SCOL.map(c => `<button type="button" data-tcol="${c}" class="${c === x.c ? "on" : ""}" style="background:${c}" aria-label="Color"></button>`).join("");
  ta.style.font = `${f[1]} 32px ${f[2]}`; ta.style.color = s === "Box" ? (dark(x.c) ? "#fff" : "#0a0a0b") : s === "Glow" ? "#fff" : x.c; ta.style.background = s === "Box" ? x.c : "transparent"; ta.style.textShadow = s === "Glow" ? `0 0 14px ${x.c},0 0 30px ${x.c}` : s === "Outline" ? `0 0 2px ${dark(x.c) ? "#fff" : "#000"},0 0 3px ${dark(x.c) ? "#fff" : "#000"}` : "0 1px 6px rgba(0,0,0,.4)"; }
function edDone() { const x = SE.ed, of = SE.edOf; $("seEdit").remove(); SE.ed = SE.edOf = null; if (of) { if (!x.t.trim()) { of.el.remove(); SE.items = SE.items.filter(i => i !== of); return; } Object.assign(of, { t: x.t, font: x.font, sty: x.sty, c: x.c }); paintItem(of); } else if (x.t.trim()) addItem(x); window.scrollTo(0, 0); }
/* fingers: one drags, two pinch and turn, a tap on text edits it */
(() => { const o = $("ste"), P2 = new Map(); let it = null, st = null, moved = 0, g0 = null, base = null; const pos = e => { const b = $("sePg").getBoundingClientRect(); return [(e.clientX - b.left) / SE.k, (e.clientY - b.top) / SE.k]; };
  const hit = p => { for (let i = SE.items.length - 1; i >= 0; i--) { const a = SE.items[i], dx = p[0] - a.x * SW_, dy = p[1] - a.y * SH_, c = Math.cos(-a.r), s = Math.sin(-a.r), x = (dx * c - dy * s) / a.s, y = (dx * s + dy * c) / a.s; if (Math.abs(x) < a.cv.width / 2 + 24 && Math.abs(y) < a.cv.height / 2 + 24) return a; } return null; };
  const two = () => { const [a, b] = [...P2.values()]; return { d: Math.hypot(a[0] - b[0], a[1] - b[1]), a: Math.atan2(b[1] - a[1], b[0] - a[0]), c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; };
  o.addEventListener("pointerdown", e => { if (!SE || !e.target.closest(".se-st") || $("seEdit")) return; e.preventDefault(); try { o.setPointerCapture(e.pointerId); } catch (er) {} const p = pos(e); P2.set(e.pointerId, p); moved = 0; if (SE.tool === "draw") { if (P2.size === 1) { st = { c: SE.col, w: +SE.size, pen: SE.pen, p: [p] }; SE.st.push(st); reInk(); } return; }
    if (P2.size === 1) { it = hit(p); if (it) { SE.items = [...SE.items.filter(x => x !== it), it]; $("sePg").appendChild(it.el); base = { x: it.x, y: it.y, p }; o.classList.add("drag"); } } else if (P2.size === 2) { if (!it) it = hit(two().c) || SE.items[SE.items.length - 1] || null; if (it) { g0 = two(); base = { x: it.x, y: it.y, s: it.s, r: it.r }; } } });
  o.addEventListener("pointermove", e => { if (!SE || !P2.has(e.pointerId)) return; const p = pos(e), was = P2.get(e.pointerId); P2.set(e.pointerId, p); moved += Math.hypot(p[0] - was[0], p[1] - was[1]); if (st) { st.p.push(p); const g = SE.dc.getContext("2d"); if (st.pen === 0 && st.p.length > 2) { const q = st.p.slice(-3); ink(g, Object.assign({}, st, { p: q })); } else reInk(); return; } if (!it) return;
    if (P2.size >= 2 && g0) { const t = two(); it.s = Math.max(.25, Math.min(5, base.s * t.d / Math.max(20, g0.d))); it.r = base.r + t.a - g0.a; it.x = base.x + (t.c[0] - g0.c[0]) / SW_; it.y = base.y + (t.c[1] - g0.c[1]) / SH_; } else if (!g0) { it.x = base.x + (p[0] - base.p[0]) / SW_; it.y = base.y + (p[1] - base.p[1]) / SH_; const mid = Math.abs(it.x - .5) < .018; if (mid) it.x = .5; $("seSnap").classList.toggle("on", mid); const b = $("seTr").getBoundingClientRect(); $("seTr").classList.toggle("hot", Math.hypot(e.clientX - b.left - b.width / 2, e.clientY - b.top - b.height / 2) < 60); } placeItem(it); });
  const up = e => { if (!SE || !P2.has(e.pointerId)) return; P2.delete(e.pointerId); if (st) { if (!P2.size) { st = null; reInk(); } return; } if (P2.size) { return; } o.classList.remove("drag"); $("seSnap").classList.remove("on"); if (it) { if ($("seTr").classList.contains("hot")) { it.el.remove(); SE.items = SE.items.filter(x => x !== it); haptic("ok"); } else if (moved < 14 && e.type === "pointerup" && it.k === "text") { const a = it; setTimeout(() => editText(a), 30); } } $("seTr").classList.remove("hot"); it = null; g0 = null; }; o.addEventListener("pointerup", up); o.addEventListener("pointercancel", up); })();
function closeEditor() { if (SE && SE.url) URL.revokeObjectURL(SE.url); SE = null; AUD.pause(); $("ste").hidden = true; $("ste").innerHTML = ""; $("ste").classList.remove("drawing", "drag"); document.body.classList.remove("st-on"); }
const toBlobA = (c, t, q) => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error("Couldn't save that story")), t, q));
async function shareStory(btn) { busy(btn, true); const kind = SE.kind === "video" ? "video" : "image", id = U.id + "/story-" + Date.now(); const paths = []; try { const c = kind === "video" ? mkCv(SW_, SH_) : bgCanvas(), g = c.getContext("2d"); g.drawImage(SE.dc, 0, 0); SE.items.forEach(a => { g.save(); g.translate(a.x * SW_, a.y * SH_); g.rotate(a.r); g.scale(a.s, a.s); g.drawImage(a.cv, -a.cv.width / 2, -a.cv.height / 2); g.restore(); });
    const put = async (p, b, t) => { const r = await sb.storage.from("social").upload(p, b, { contentType: t }); if (r.error) throw r.error; paths.push(p); urlCache[p] = URL.createObjectURL(b); }; let media, over = null; if (kind === "video") { const ext = /quicktime/.test(SE.file.type) ? "mov" : /webm/.test(SE.file.type) ? "webm" : "mp4"; media = id + "." + ext; await put(media, SE.file, SE.file.type || "video/mp4"); if (SE.items.length || SE.st.length) { over = id + "-o.png"; await put(over, await toBlobA(c, "image/png"), "image/png"); } } else { media = id + ".jpg"; await put(media, await toBlobA(c, "image/jpeg", .88), "image/jpeg"); }
    const body = SE.items.filter(a => a.k === "text").map(a => a.t).join(" . ").slice(0, 600) || null; const { data, error } = await sb.from("stories").insert({ user_id: U.id, media_path: media, media_type: kind, overlay_path: over, music: SE.music, body, audience: SE.aud }).select().single(); if (error) throw error;
    (STO[U.id] = STO[U.id] || []).push(data); SEEN.add(data.id); stoAt = Date.now(); closeEditor(); haptic("ok"); confetti(); toast("Your story is up for 24 hours."); drawStrip(); }
  catch (er) { if (paths.length) sb.storage.from("social").remove(paths).catch(() => {}); if (await modErr(er)) { closeEditor(); return; } haptic("err"); toast(/row-level/i.test(er.message || "") ? "That didn't go through. 20 stories a day is the max." : er.message || "Couldn't share that.", 1); busy(btn, false); } }
function openMusic() { openSheet(`<h3 style="margin-top:0">Add music</h3><p class="mute small" style="margin-top:-6px">Tap to hear it. Made for Wakora, so nothing gets taken down.</p>${TRACKS.map(t => `<button type="button" class="wopt trk${SE.music === t[0] ? " on" : ""}" data-trk="${t[0]}"><span class="eqz"><i></i><i></i><i></i></span><b>${t[1]}</b><small>${t[2]}</small></button>`).join("")}<button class="btn acc big" type="button" id="trkOk" style="margin-top:12px">Use it</button>`, null, 1); }
document.addEventListener("click", e => { if (!SE) return; const T = e.target;
  if (T.closest("#seX")) { const b = T.closest("#seX"); if ((SE.items.length || SE.st.length || SE.kind === "photo" || SE.kind === "video") && !b.dataset.sure) { b.dataset.sure = 1; b.classList.add("sure"); haptic("err"); toast("Tap X again to throw it away."); return; } closeEditor(); return; }
  const s = T.closest("[data-set]"); if (s) { haptic(); const k = s.dataset.set; if (SE.tool === "draw") { SE.tool = null; drawTools(); if (k === "draw") return; } if (k === "text") editText(null); if (k === "draw") { SE.tool = "draw"; if (SE.col === "#ffffff" && SE.bg === 6) SE.col = "#0a0a0b"; drawTools(); } if (k === "music") openMusic(); if (k === "bg") { SE.bg = (SE.bg + 1) % SBG.length; layStage(); }
    if (k === "stick") openSheet(`<h3 style="margin-top:0">Stickers</h3><div class="stk">${[["streak", streak() + " day streak"], ["done", `${doneOf(today)}/${N()} today`], ["day", "My day card"], ["gym", "Workout"], ["time", "Time"]].map(x => `<button type="button" class="chip" data-stk="${x[0]}">${x[1]}</button>`).join("")}</div><div class="emo">${"🔥 💪 🔒 ⚡️ 🏆 🎯 💯 👑 🧠 📚 💸 📈 🏋️ 🏃 🥇 ⏰ 😤 😮‍💨 😂 😎 🥶 🫡 🙏 ❤️ 💀 👀 🚀 ✅ ❌ ☕️ 🍗 🥗 💧 🌙 ☀️ 🖤".split(" ").map(x => `<button type="button" data-stk="e:${x}">${x}</button>`).join("")}</div>`, null, 1); return; }
  const k = T.closest("[data-stk]"); if (k) { haptic("ok"); closeSheet(); addItem({ k: "stk", v: k.dataset.stk, x: .5, y: .5 + (Math.random() - .5) * .16, s: 1 }); return; }
  const tr = T.closest("[data-trk]"); if (tr) { haptic(); SE.music = tr.dataset.trk; playTrack(SE.music); document.querySelectorAll(".trk").forEach(x => x.classList.toggle("on", x === tr)); drawBot(); return; } if (T.closest("#trkOk")) { closeSheet(); return; } if (T.closest("#seMx")) { SE.music = null; AUD.pause(); drawBot(); haptic(); return; }
  const a = T.closest("[data-aud]"); if (a) { haptic(); SE.aud = a.dataset.aud; drawBot(); return; }
  const pn = T.closest("[data-pen]"); if (pn) { haptic(); SE.pen = +pn.dataset.pen; drawTools(); return; } const cl = T.closest("[data-col]"); if (cl) { haptic(); SE.col = cl.dataset.col; drawTools(); return; } if (T.closest("#seUn")) { haptic(); SE.st.pop(); reInk(); return; } if (T.closest("#seDd")) { haptic(); SE.tool = null; drawTools(); return; }
  if (SE.ed) { const st = T.closest("[data-sty]"), fn = T.closest("[data-fnt]"), tc = T.closest("[data-tcol]"); if (st) SE.ed.sty = +st.dataset.sty; if (fn) SE.ed.font = +fn.dataset.fnt; if (tc) SE.ed.c = tc.dataset.tcol; if (st || fn || tc) { haptic(); edPaint(); $("seTx").focus(); return; } if (T.closest("#seOk")) { haptic("ok"); edDone(); return; } }
  const go = T.closest("#seGo"); if (go) shareStory(go); });
document.addEventListener("input", e => { if (SE && e.target.id === "seSz") SE.size = +e.target.value; });

const FALLBACK = {
  summary: "A starter plan built on the basics that do most of the work: sleep, training, food and skincare. Rebuild it with AI any time from your account.",
  targets: { protein_g: 130, calories: 2600, sleep_hours: 8, wake: "6:30", bed: "10:30", gym_days: 3, goal: "Build the daily basics" },
  habits: [],
  schedule: [{ time: "6:30", text: "Wake up, water, skincare, SPF" }, { time: "7:00", text: "Breakfast with protein" }, { time: "12:00", text: "Lunch. Caffeine cutoff", flex: true }, { time: "5:30", text: "Train (3 days a week)", flex: true }, { time: "7:00", text: "Dinner" }, { time: "9:30", text: "Phone away, lights dim" }, { time: "10:00", text: "PM skincare, brush, floss" }, { time: "10:30", text: "Lights out" }],
  skincare: { am: ["Rinse or gentle cleanser", "Moisturizer", "SPF 30+"], pm: ["Gentle cleanser", "Moisturizer"], notes: "Keep it simple for 2 weeks before adding anything strong." },
  workouts: [{ name: "Workout A", exercises: [{ name: "Push-ups or bench press", sets: "3 × 8–12", why: "Chest and arms" }, { name: "Rows or pulldowns", sets: "3 × 8–12", why: "Back and posture" }, { name: "Squats", sets: "3 × 8–12", why: "Legs" }] },
    { name: "Workout B", exercises: [{ name: "Shoulder press", sets: "3 × 8–12", why: "Shoulders" }, { name: "Romanian deadlift", sets: "3 × 8–10", why: "Hamstrings" }, { name: "Plank", sets: "3 × 45 sec", why: "Core" }] }],
  workout_notes: "Alternate A and B, never two days in a row. Add a rep each session.",
  meals: {
    Breakfast: [
      { name: "Eggs + toast", desc: "3 eggs, 2 toast, fruit", protein: 30, cal: 550, prep_min: 8, how: ["Scramble 3 eggs in a hot pan with a little butter", "Toast 2 slices while they cook", "Add a banana or any fruit"], buy: "Breakfast sandwich + milk from any coffee shop or gas station" },
      { name: "Overnight oats", desc: "Oats, milk, Greek yogurt, berries", protein: 32, cal: 520, prep_min: 5, how: ["Mix 1/2 cup oats, 3/4 cup milk and 1/2 cup Greek yogurt in a jar", "Add berries and a spoon of honey", "Fridge overnight, eat cold"], buy: "Starbucks protein box or a pre-made oat cup at Trader Joe's" },
      { name: "Breakfast burrito", desc: "Eggs, cheese, potatoes, salsa", protein: 35, cal: 650, prep_min: 12, how: ["Scramble 3 eggs with cheese", "Microwave frozen hash browns or diced potatoes", "Roll in a large tortilla with salsa"], buy: "Frozen breakfast burritos (Costco, Trader Joe's), 2 min in the microwave" },
      { name: "Protein shake + banana", desc: "Fast, zero cooking", protein: 30, cal: 400, prep_min: 2, how: ["Blend 1 scoop protein with milk", "Add a banana and peanut butter if you're hungry"], buy: "Fairlife or Premier protein shake from any grocery store" },
      { name: "Greek yogurt bowl", desc: "Yogurt, granola, fruit, honey", protein: 28, cal: 450, prep_min: 3, how: ["1 cup Greek yogurt in a bowl", "Top with granola, fruit and honey"], buy: "Grab-and-go parfait cup at any grocery store" },
      { name: "Bagel + egg + cheese", desc: "Toasted bagel sandwich", protein: 25, cal: 520, prep_min: 7, how: ["Toast a bagel", "Fry 2 eggs and melt a cheese slice on top", "Stack it, add hot sauce"], buy: "Bagel shop or Dunkin' egg and cheese bagel" }],
    Lunch: [
      { name: "Chicken rice bowl", desc: "Chicken, rice, veg", protein: 45, cal: 700, prep_min: 10, how: ["Microwave a pouch of rice (90 sec)", "Add pre-cooked chicken strips", "Throw in frozen veg, microwave 2 min, add sauce"], buy: "Chipotle chicken bowl, double chicken" },
      { name: "Turkey wrap", desc: "Turkey, cheese, lettuce, tortilla", protein: 35, cal: 550, prep_min: 5, how: ["Lay 4 slices turkey and a cheese slice on a big tortilla", "Add lettuce, tomato and mustard or mayo", "Roll tight and cut in half"], buy: "Subway turkey footlong or a pre-made wrap from the deli" },
      { name: "Tuna or chicken salad sandwich", desc: "Canned protein, bread, chips on the side", protein: 35, cal: 600, prep_min: 5, how: ["Mix a can of tuna or chicken with mayo, salt and pepper", "Spread on 2 slices of bread with lettuce"], buy: "Deli sandwich from the grocery store" },
      { name: "Burrito bowl at home", desc: "Rice, beans, ground beef, salsa", protein: 40, cal: 750, prep_min: 15, how: ["Brown ground beef with taco seasoning", "Warm rice and black beans", "Bowl it with salsa, cheese and lettuce"], buy: "Chipotle or Qdoba bowl" },
      { name: "Grilled chicken salad", desc: "Big salad, real protein", protein: 40, cal: 500, prep_min: 8, how: ["Bagged salad mix in a bowl", "Add sliced rotisserie chicken", "Top with cheese, croutons and dressing"], buy: "Rotisserie chicken + salad kit from any grocery store" },
      { name: "Teriyaki chicken + rice", desc: "Takeout-style, easy at home", protein: 42, cal: 720, prep_min: 15, how: ["Cook bite-size chicken in a pan 6 to 8 min", "Pour in bottled teriyaki sauce", "Serve over rice with frozen broccoli"], buy: "Any teriyaki spot, chicken plate" }],
    Dinner: [
      { name: "Steak, potatoes, veg", desc: "Classic plate", protein: 45, cal: 800, prep_min: 25, how: ["Season a steak with salt and pepper", "Sear 3 to 4 min a side in a hot pan, rest 5 min", "Microwave or roast potatoes and frozen veg"], buy: "Steak bowl at a fast-casual spot" },
      { name: "Salmon + rice", desc: "Good fats for skin", protein: 38, cal: 650, prep_min: 18, how: ["Season salmon, bake at 400°F for 12 to 15 min", "Cook rice or use a rice pouch", "Add steamed broccoli and lemon"], buy: "Poke bowl with salmon" },
      { name: "Pasta with meat sauce", desc: "Big, cheap, filling", protein: 40, cal: 850, prep_min: 20, how: ["Boil pasta", "Brown ground beef or turkey, add jarred marinara", "Mix together, top with parmesan"], buy: "Frozen pasta meal plus a protein shake on the side" },
      { name: "Chicken stir-fry", desc: "Chicken, veg, rice or noodles", protein: 42, cal: 700, prep_min: 15, how: ["Cook sliced chicken in a hot pan", "Add frozen stir-fry veg and soy sauce", "Serve over rice or noodles"], buy: "Panda Express: double teriyaki chicken + veg" },
      { name: "Tacos", desc: "Ground beef or chicken, tortillas", protein: 38, cal: 700, prep_min: 15, how: ["Brown meat with taco seasoning", "Warm tortillas in a dry pan", "Top with cheese, lettuce, salsa"], buy: "Taco shop: 3 carne asada or chicken tacos" },
      { name: "Sheet-pan chicken + potatoes", desc: "One pan, little cleanup", protein: 45, cal: 750, prep_min: 35, how: ["Toss chicken thighs and chopped potatoes in oil and seasoning", "Spread on a sheet pan", "Bake at 425°F for 30 min"], buy: "Rotisserie chicken + microwave potatoes" }],
    Snacks: [
      { name: "Greek yogurt", desc: "Plain or flavored cup", protein: 15, cal: 150, prep_min: 0, how: ["Grab a cup, add honey or fruit if you want"], buy: "Any grocery store, single cups" },
      { name: "PB sandwich", desc: "Peanut butter on bread", protein: 15, cal: 450, prep_min: 2, how: ["2 slices bread, 2 tbsp peanut butter", "Add banana slices or jam"], buy: "Uncrustables (frozen aisle)" },
      { name: "Beef jerky", desc: "High protein, no prep", protein: 15, cal: 120, prep_min: 0, how: ["Open the bag"], buy: "Any gas station or grocery store" },
      { name: "String cheese + apple", desc: "Quick, light", protein: 8, cal: 180, prep_min: 1, how: ["2 string cheese and an apple"], buy: "Any grocery store" },
      { name: "Protein bar", desc: "Keep one in your bag", protein: 20, cal: 220, prep_min: 0, how: ["Pick one with 15 g+ protein and under 10 g sugar"], buy: "Quest, Barebells or Kirkland bars" },
      { name: "Hard-boiled eggs", desc: "Make a batch for the week", protein: 12, cal: 140, prep_min: 12, how: ["Boil eggs 10 min", "Ice water 5 min, peel, keep in the fridge"], buy: "Pre-peeled eggs (Costco, Trader Joe's)" },
      { name: "Cottage cheese + fruit", desc: "Slow protein, good before bed", protein: 14, cal: 180, prep_min: 1, how: ["1/2 cup cottage cheese", "Top with pineapple or berries"], buy: "Good Culture cups" },
      { name: "Trail mix", desc: "Nuts, raisins, chocolate", protein: 7, cal: 300, prep_min: 0, how: ["A small handful (1/4 cup) is a serving"], buy: "Any grocery or gas station" },
      { name: "Hummus + pretzels", desc: "Crunchy, filling", protein: 7, cal: 260, prep_min: 1, how: ["Single-serve hummus cup with a handful of pretzels or carrots"], buy: "Snack packs at any grocery store" },
      { name: "Chocolate milk", desc: "Easy post-gym", protein: 13, cal: 250, prep_min: 0, how: ["One bottle after training"], buy: "Fairlife chocolate milk" }]
  },
  sections: [{ title: "Sleep", subtitle: "The main lever", bullets: ["Same wake time every day", "Phone out of the bedroom", "Cool, dark room"] }],
  shopping: [{ item: "SPF 30+ sunscreen", why: "Protects skin every day", price: "$15" }],
  timeline: [{ when: "Week 1", what: "Routine set up, sleep schedule locked in" }, { when: "Month 1", what: "Habits feel automatic" }, { when: "Month 3", what: "Visible changes in skin and build" }]
};


/* ingredients for the starter meals */
const ING = {
  "Eggs + toast": ["3 large eggs", "2 slices bread", "1 tsp butter", "1 banana or any fruit", "Salt + pepper"],
  "Overnight oats": ["1/2 cup rolled oats", "3/4 cup milk", "1/2 cup Greek yogurt", "1/2 cup berries", "1 tsp honey"],
  "Breakfast burrito": ["3 eggs", "1 large flour tortilla", "1/4 cup shredded cheese", "1/2 cup hash browns or diced potato", "Salsa"],
  "Protein shake + banana": ["1 scoop protein powder", "1 1/2 cups milk", "1 banana", "1 tbsp peanut butter (optional)"],
  "Greek yogurt bowl": ["1 cup Greek yogurt", "1/3 cup granola", "1/2 cup fruit", "1 tsp honey"],
  "Bagel + egg + cheese": ["1 bagel", "2 eggs", "1 slice cheese", "Hot sauce (optional)"],
  "Chicken rice bowl": ["1 rice pouch (or 1 cup cooked rice)", "6 oz cooked chicken strips", "1 cup frozen mixed veg", "2 tbsp teriyaki or any sauce"],
  "Turkey wrap": ["1 large tortilla", "4 slices turkey", "1 slice cheese", "Lettuce + tomato", "Mustard or mayo"],
  "Tuna or chicken salad sandwich": ["1 can tuna or chicken", "1 tbsp mayo", "2 slices bread", "Lettuce", "Salt + pepper"],
  "Burrito bowl at home": ["6 oz ground beef", "1 packet taco seasoning (or 1 tbsp)", "1 cup cooked rice", "1/2 cup black beans", "Salsa, cheese, lettuce"],
  "Grilled chicken salad": ["2 cups salad mix", "6 oz rotisserie chicken", "2 tbsp shredded cheese", "Croutons", "2 tbsp dressing"],
  "Teriyaki chicken + rice": ["6 oz chicken breast or thigh", "3 tbsp teriyaki sauce", "1 cup cooked rice", "1 cup frozen broccoli"],
  "Steak, potatoes, veg": ["8 oz steak", "1 large potato", "1 cup frozen veg", "1 tsp oil", "Salt + pepper"],
  "Salmon + rice": ["6 oz salmon fillet", "1 cup cooked rice", "1 cup broccoli", "Lemon", "Salt, pepper, garlic powder"],
  "Pasta with meat sauce": ["3 oz dry pasta", "5 oz ground beef or turkey", "1 cup jarred marinara", "Parmesan"],
  "Chicken stir-fry": ["6 oz chicken, sliced", "2 cups frozen stir-fry veg", "2 tbsp soy sauce", "1 cup rice or noodles", "1 tsp oil"],
  "Tacos": ["6 oz ground beef or chicken", "Taco seasoning", "3 small tortillas", "Cheese, lettuce, salsa"],
  "Sheet-pan chicken + potatoes": ["2 chicken thighs", "2 medium potatoes", "1 tbsp olive oil", "Garlic powder, paprika, salt"],
  "Greek yogurt": ["1 cup Greek yogurt", "Honey or fruit (optional)"], "PB sandwich": ["2 slices bread", "2 tbsp peanut butter", "Banana or jam"],
  "Beef jerky": ["1 bag beef jerky (about 2 oz)"], "String cheese + apple": ["2 string cheese", "1 apple"], "Protein bar": ["1 protein bar (15 g+ protein)"],
  "Hard-boiled eggs": ["2 eggs", "Pinch of salt"], "Cottage cheese + fruit": ["1/2 cup cottage cheese", "1/2 cup pineapple or berries"],
  "Trail mix": ["1/4 cup trail mix"], "Hummus + pretzels": ["1 hummus cup", "1 handful pretzels or baby carrots"], "Chocolate milk": ["1 bottle (12 oz) chocolate milk"] };
Object.values(FALLBACK.meals).forEach(arr => arr.forEach(x => { if (!x.ingredients && ING[x.name]) x.ingredients = ING[x.name]; }));

/* ---------- demo mode (?demo) for testing without a server ---------- */
function makeDemo() {
  const db = store.get("gu_demo_db", { profiles: [], days: [], weights: [], products: [], chat: [], checkins: [], ventures: [] }); db.ventures = db.ventures || [];
  ["social_profiles", "friendships", "posts", "post_likes", "post_comments", "reports", "pact_signs", "circle_members", "circles", "places", "place_events", "loc_prefs", "journal_entries", "chat_threads", "mod_demo", "stories", "story_views", "stickers", "messages"].forEach(t => db[t] = db[t] || []);
  if (!db.social_profiles.some(r => r.id === "u1")) { const d0 = dkey(nowDay()); db.social_profiles.push({ id: "u1", username: "maya.fit", display_name: "Maya", streak: 23, best_streak: 31, streak_on: d0, public: true }, { id: "u2", username: "dre_lifts", display_name: "Dre", streak: 14, best_streak: 20, streak_on: d0, public: true }, { id: "u3", username: "kai.glow", display_name: "Kai", streak: 6, best_streak: 9, streak_on: d0, public: true }, { id: "u4", username: "lena", display_name: "Lena", streak: 41, best_streak: 41, streak_on: d0, public: true });
    db.friendships.push({ id: 1, requester: "u1", addressee: "demo-user", status: "accepted" }, { id: 2, requester: "u2", addressee: "demo-user", status: "accepted" }, { id: 3, requester: "u3", addressee: "demo-user", status: "pending" });
    db.posts.push({ id: "p1", user_id: "u1", caption: "Week 6. Skin finally calming down and I'm sleeping 8 hours.", media_path: null, media_type: null, visibility: "friends", created_at: new Date(Date.now() - 3600e3 * 3).toISOString() }, { id: "p2", user_id: "u2", caption: "Hit a new bench PR. Streak alive 🔥", media_path: null, visibility: "public", created_at: new Date(Date.now() - 3600e3 * 20).toISOString() });
    db.post_likes.push({ post_id: "p1", user_id: "u2" }); db.post_comments.push({ id: "c1", post_id: "p2", user_id: "u1", body: "Let's go!!", created_at: new Date().toISOString() }); }
  const save = () => store.set("gu_demo_db", db);
  const user = { id: "demo-user", email: "demo@wakora.app" };
  function q(t) { let rows = () => db[t], f = [], ord = null, lim = null, single = 0, op = null, payload = null;
    const api = { select() { return api; }, eq(k, v) { f.push(r => r[k] === v || (k === "id" && t === "profiles" && r.id === v)); return api; }, gte(k, v) { f.push(r => r[k] >= v); return api; },
      in(k, arr) { f.push(r => arr.includes(r[k])); return api; }, ilike(k, pat) { const re = new RegExp("^" + pat.replace(/%/g, ".*") + "$", "i"); f.push(r => re.test(r[k] || "")); return api; },
      order(k, o) { ord = [k, o && o.ascending === false ? -1 : 1]; return api; }, limit(n) { lim = n; return api; }, maybeSingle() { single = 1; return api; }, single() { single = 1; return api; },
      upsert(p) { op = "upsert"; payload = p; return api; }, insert(p) { op = "insert"; payload = p; return api; }, update(p) { op = "update"; payload = p; return api; }, delete() { op = "delete"; return api; },
      then(res) { let out;
        if ((op === "upsert" || op === "insert") && /posts|post_comments|social_profiles|messages/.test(t) && /badslur/i.test(JSON.stringify(payload))) { db.mod_demo.push({}); save(); return Promise.resolve({ data: null, error: { message: "Cannot coerce the result to a single JSON object", code: "PGRST116" } }).then(res); }
        if (op === "upsert" || op === "insert") { (Array.isArray(payload) ? payload : [payload]).forEach(p => { const keyF = t === "profiles" ? r => r.id === p.id : t === "days" || t === "weights" ? r => r.day === p.day : r => !!p.id && r.id === p.id; const i = db[t].findIndex(keyF);
          const row = Object.assign({ id: p.id || Math.random().toString(36).slice(2), created_at: new Date().toISOString() }, t === "friendships" ? { status: "pending" } : t === "stories" ? { expires_at: new Date(Date.now() + 864e5).toISOString() } : t === "places" ? { token: "demo" } : {}, p); if (t === "social_profiles" && db[t].some(r => r.username === row.username && r.id !== row.id)) { out = { data: null, error: { message: "duplicate key" } }; return; } if (i >= 0) db[t][i] = Object.assign(db[t][i], row); else db[t].push(row); (out = out || { rows: [] }).rows = (out.rows || []).concat([i >= 0 ? db[t][i] : row]); }); save(); out = out && out.error ? out : { data: single ? ((out && out.rows) || [])[0] || null : (out && out.rows) || null, error: null }; }
        else if (op === "update") { db[t].filter(r => f.every(g => g(r))).forEach(r => Object.assign(r, payload)); save(); out = { data: null, error: null }; }
        else if (op === "delete") { db[t] = db[t].filter(r => !f.every(g => g(r))); save(); out = { data: null, error: null }; }
        else { let r = rows().filter(x => f.every(g => g(x))); if (ord) r = r.slice().sort((a, b) => (a[ord[0]] > b[ord[0]] ? 1 : -1) * ord[1]); if (lim) r = r.slice(0, lim); out = { data: single ? (r[0] || null) : r, error: null }; }
        return Promise.resolve(out).then(res); } };
    return api; }
  if (!db.social_profiles.some(r => r.id === "u5")) { const d1 = dkey(nowDay()); ["nova", "ty.builds", "sora.k", "marcus_w", "ines", "theo", "priya.s"].forEach((n, i) => db.social_profiles.push({ id: "u" + (5 + i), username: n, display_name: n.split(/[._]/)[0].replace(/^./, c => c.toUpperCase()), streak: [52, 19, 17, 9, 8, 3, 1][i], best_streak: [60, 30, 17, 22, 8, 12, 5][i], streak_on: d1, public: i !== 3, bio: i ? null : "Day one mindset." })); }
  const demoImg = (t, a, b) => { const c = document.createElement("canvas"); c.width = 540; c.height = 960; const g = c.getContext("2d"), l = g.createLinearGradient(0, 0, 300, 960); l.addColorStop(0, a); l.addColorStop(1, b); g.fillStyle = l; g.fillRect(0, 0, 540, 960); g.fillStyle = "#fff"; g.font = "700 44px sans-serif"; g.textAlign = "center"; g.fillText(t, 270, 470); return c.toDataURL("image/jpeg", .8); };
  setTimeout(() => { db.stories = db.stories.filter(x => x.user_id !== "demo-user" || urlCache[x.media_path]); db.stories = [...db.stories.filter(x => x.user_id === "demo-user"), ...[["s1", "u1", "5 AM club, day 23", "#ff7a3d", "#4a1330", "lock-in"], ["s2", "u1", "Meal prep done", "#8fd6ae", "#123", null], ["s3", "u5", "Library till 9", "#74dcff", "#1b2f86", "late-study"]].map(x => { urlCache["demo/" + x[0]] = demoImg(x[2], x[3], x[4]); return { id: x[0], user_id: x[1], media_path: "demo/" + x[0], media_type: "image", overlay_path: null, music: x[5], body: x[2], audience: "public", created_at: new Date(Date.now() - 36e5).toISOString(), expires_at: new Date(Date.now() + 8e7).toISOString() }; })]; }, 0);
  const card = p => { const fr = db.friendships.some(f => f.status === "accepted" && [f.requester, f.addressee].includes(p.id) && [f.requester, f.addressee].includes(user.id)); return p.id === user.id || p.public || fr ? Object.assign({}, p) : { id: p.id, username: p.username, display_name: p.display_name, avatar_path: p.avatar_path, public: false, locked: true }; };
  const rpc = async (name, args) => { await wait(250);
    const dmF = o => db.friendships.some(f => f.status === "accepted" && [f.requester, f.addressee].includes(o) && [f.requester, f.addressee].includes(user.id)); if (!db.dmseed) { db.dmseed = 1; const at = m => new Date(Date.now() - m * 6e4).toISOString(); db.messages.push({ id: "m1", user_id: "u1", to_id: user.id, body: "you training today?", created_at: at(64), read_at: at(60) }, { id: "m2", user_id: user.id, to_id: "u1", body: "leg day at 6, pull up", created_at: at(58), read_at: at(50) }, { id: "m3", user_id: "u1", to_id: user.id, body: "", att: "wk:lfg", created_at: at(7), read_at: null }, { id: "m4", user_id: "u1", to_id: user.id, body: "bringing dre", created_at: at(6), read_at: null }); db.spots = [{ uid: "u1", label: "Gym", note: "leg day", lat: 33.8247, lng: -118.0391, at: at(12), until: at(-120), friends: true }, { uid: "u2", label: "Library", note: null, lat: null, lng: null, at: at(40), until: at(-60), friends: true }]; Object.assign(db.social_profiles.find(p => p.id === "u1"), { xp: 5230, bio: "Nursing student. 5 AM club, no days off.", gender: "Woman", goals: ["Get stronger", "Better grades"] }); Object.assign(db.social_profiles.find(p => p.id === "u2"), { xp: 2100, goals: ["Build muscle"] }); save(); }
    if (name === "dm_inbox") { const o = {}; db.messages.filter(m => [m.user_id, m.to_id].includes(user.id)).sort((a, b) => a.created_at < b.created_at ? -1 : 1).forEach(m => { const k = m.user_id === user.id ? m.to_id : m.user_id; o[k] = { o: k, body: m.body, att: m.att, at: m.created_at, mine: m.user_id === user.id, unread: ((o[k] || {}).unread || 0) + (m.to_id === user.id && !m.read_at ? 1 : 0) }; }); return { data: Object.values(o).sort((a, b) => a.at < b.at ? 1 : -1), error: null }; }
    if (name === "dm_thread") return { data: { can: dmF(args.o), rows: db.messages.filter(m => [m.user_id, m.to_id].includes(args.o)).sort((a, b) => a.created_at < b.created_at ? -1 : 1) }, error: null };
    if (name === "dm_seen") { db.messages.filter(m => m.user_id === args.o).forEach(m => m.read_at = m.read_at || new Date().toISOString()); save(); return { data: null, error: null }; }
    if (name === "sticker_del") { db.stickers = db.stickers.filter(x => x.id !== args.sid); save(); return { data: { ok: true }, error: null }; }
    if (name === "spots_now") return { data: (db.spots || []).slice(), error: null }; if (name === "spot_clear") { db.spots = db.spots.filter(x => !x.me); save(); return { data: null, error: null }; }
    if (name === "spot_set") { db.spots = [...db.spots.filter(x => !x.me), { uid: user.id, me: true, label: args.l, note: args.n, lat: args.la, lng: args.lo, at: new Date().toISOString(), until: new Date(Date.now() + args.hrs * 36e5).toISOString() }]; save(); return { data: { ok: true, people: 2 }, error: null }; }
    if (name === "people") return { data: db.social_profiles.filter(p => args.ids.includes(p.id)).map(card), error: null };
    if (name === "find_people") return { data: db.social_profiles.filter(p => p.id !== user.id && p.username.startsWith(args.q)).map(card), error: null };
    if (name === "global_board") { const r = db.social_profiles.filter(p => p.public).sort((a, b) => b.streak - a.streak).map((p, i) => Object.assign({ rank: i + 1 }, p)); return { data: { total: r.length, mine: (r.find(x => x.id === user.id) || {}).rank, rows: r }, error: null }; }
    if (name === "mod_me") { const n = db.mod_demo.length, st = n >= 4 ? "banned" : n === 3 ? "suspended" : n === 2 ? "timeout" : "ok"; return { data: { status: st, until: n > 1 ? new Date(Date.now() + (n > 2 ? 7 : 1) * 864e5).toISOString() : null, reason: null, strikes: n, last: n ? { id: n, type: "strike", kind: "race", source: "post" } : null }, error: null }; }
    if (name === "mod_act") return { data: { ok: true }, error: null };
    if (name === "ai_spend") return { data: { today: .0042, month: .213, total: .213, users: 3, kinds: [{ kind: "coach", calls: 41, usd: .0902, each: .0022, ms: 2900 }, { kind: "food", calls: 22, usd: .0286, each: .0013, ms: 5200 }, { kind: "foodfix", calls: 60, usd: .024, each: .0004, ms: 2100 }] } };
    if (name === "mod_list") { const at = h => new Date(Date.now() - h * 36e5).toISOString(); return { data: { events: [{ id: 9, user_id: "u3", type: "strike", source: "comment", snippet: "(blocked comment)", active: true, seen: false, created_at: at(1), username: "kai.glow", name: "Kai" }, { id: 8, user_id: "u2", type: "review", source: "post", snippet: "(borderline post)", ref: "p2", active: true, seen: false, created_at: at(5), username: "dre_lifts", name: "Dre" }], reports: [{ id: 3, reason: "reported from feed", created_at: at(7), post_id: "p1", user_id: "u1", body: "Week 6. Skin finally calming down.", username: "maya.fit", by: "lena" }], people: [{ user_id: "u3", status: "timeout", until: at(-20), strikes: 2, username: "kai.glow", name: "Kai" }] }, error: null }; }
    if (name === "check_invite") { const c = String((args && args.c) || "").toUpperCase(); return { data: c === "BADBAD" ? { ok: false } : { ok: true, by: "Maya", no: 12 }, error: null }; }
    if (name === "my_membership") return { data: { no: location.search.includes("founder") ? 1 : 7, code: "SAM7KX", joined: new Date().toISOString(), by: "Maya", people: [{ no: 31, at: new Date(Date.now() - 864e5).toISOString(), name: "Kai", username: "kai.glow" }, { no: 44, at: new Date(Date.now() - 3600e3).toISOString(), name: "Lena", username: "lena" }] }, error: null };
    const cs = db.demo_circles = db.demo_circles || [], dd = n => { const x = new Date(); x.setDate(x.getDate() + n); return dkey(x); };
    if (name === "my_circles") return { data: cs.map(c => ({ id: c.id, name: c.name, code: c.code, mine: true, count: c.members.length, locked: c.members.filter(m => m.done >= 4).length, faces: c.members.map(m => ({ name: m.name, username: m.username })), pact: c.pact ? { title: c.pact.title, starts: c.pact.starts, ends: c.pact.ends } : null })), error: null };
    if (name === "create_circle") { const c = { id: "c" + Date.now(), name: args.n, code: "CIR" + String(Date.now()).slice(-3), members: [
        { id: user.id, me: true, role: "owner", name: "Sam", username: "sam.glows", no: 7, total: 5, done: 3, streak: 4, gym: true, water: 6, cal: 1850, journal: "Solid day. Hit the gym before class.", share: { streak: true, checklist: true, journal: false, gym: true, water: true, food: false, week: true } },
        { id: "u1", role: "member", name: "Maya", username: "maya.fit", no: 12, total: 6, done: 6, streak: 23, gym: true, water: 9, journal: "Woke at 5. Meal prepped for the week. Feeling locked in.", share: {} },
        { id: "u2", role: "member", name: "Dre", username: "dre_lifts", no: 19, total: 5, done: 2, streak: 14, gym: false, share: {} }] }; cs.push(c); save(); return { data: { id: c.id, code: c.code }, error: null }; }
    if (name === "join_circle") return { data: { ok: false, error: "That circle code doesn't exist." }, error: null };
    if (name === "start_pact") { const c = cs.find(x => x.id === args.cid); c.pact = { id: "p" + Date.now(), title: args.t, rules: args.r, starts: dd(-4), ends: dd(args.days - 5), signed: [] }; save(); return { data: { id: c.pact.id }, error: null }; }
    if (name === "edit_pact" || name === "sign_pact") { const c = cs.find(x => x.pact && x.pact.id === args.pid); if (name === "edit_pact") { const s0 = kd(c.pact.starts); s0.setDate(s0.getDate() + args.days - 1); Object.assign(c.pact, { title: args.t, rules: args.r, ends: dkey(s0), signed: [], sig: null, re: true }); } else { c.pact.signed = [user.id]; c.pact.sig = args.s; } save(); return { data: { ok: true }, error: null }; }
    if (name === "circle_extra") { const c = cs.find(x => x.id === args.cid), now = Date.now(), iso = m => new Date(now - m * 6e4).toISOString(); return { data: { signs: c && c.pact ? [...(c.pact.sig ? [{ id: user.id, sig: c.pact.sig, at: iso(0) }] : []), ...(c.pact.re ? [] : [{ id: "u1", sig: "M20 70L32 30L44 72L58 32L70 74M86 60L98 52L104 66L112 54L124 62L140 50L156 64L176 48L200 62L240 46", at: iso(300) }])] : [], places: [{ id: "x1", uid: "u1", name: "Gym", kind: "arrive", at: iso(24), lat: 33.8247, lng: -118.0391, r: 150 }, { id: "x2", uid: "u2", name: "Work", kind: "leave", at: iso(95), lat: null, lng: null }] }, error: null }; }
    if (name === "circle_board") { const c = cs.find(x => x.id === args.cid); if (!c) return { data: null, error: { message: "nope" } };
      const signs = (db.pact_signs || []).filter(x => c.pact && x.pact_id === c.pact.id).map(x => x.user_id);
      const members = c.members.map(m => Object.assign({}, m, { checklist: m.me || m.id === "u1" ? [{ t: "Wake by 6:30", ok: true }, { t: "Gym", ok: !!m.gym }, { t: "Skincare AM", ok: true }, { t: "No phone in bed", ok: false }] : null, journal: m.me ? null : m.journal || null, week: [3, 4, 5, 2, 5, 4, m.done], kept: c.pact ? (m.done >= 4 ? 4 : 2) : 0 }));
      return { data: { circle: { id: c.id, name: c.name, code: c.code, owner: user.id, mine: true }, pact: c.pact ? Object.assign({}, c.pact, { signed: [...new Set([...(c.pact.signed || []), ...signs, ...(c.pact.re ? [] : ["u1"])])] }) : null, members }, error: null }; }
    return { data: null, error: { message: "unknown rpc" } }; };
  return { rpc, from: q, auth: { getSession: async () => ({ data: { session: store.get("gu_demo_in", 0) ? { user } : null } }), signInWithPassword: async () => { await wait(700); store.set("gu_demo_in", 1); return { data: { user }, error: null }; }, signUp: async () => { await wait(700); store.set("gu_demo_in", 1); return { data: { user, session: { user } }, error: null }; }, signOut: async () => { store.set("gu_demo_in", 0); }, updateUser: async () => ({ error: null }), resetPasswordForEmail: async () => ({ error: null }), onAuthStateChange() {} }, storage: { from: () => ({ upload: async () => ({ error: null }), remove: async () => ({ error: null }), createSignedUrls: async paths => ({ data: paths.map(p => ({ path: p, signedUrl: null })) }) }) }, _db: db, _save: save };
}
async function demoAI(action, p) { const db = store.get("gu_demo_db", {}); db.ventures = db.ventures || []; const save = () => store.set("gu_demo_db", db); await wait(1200);
  if (action === "plan") { const pl = Object.assign(starterPlan(p.answers), { summary: "Demo plan for " + (p.answers.name || "you") + "." }); sb.from("profiles").upsert({ id: U.id, name: p.answers.name, answers: p.answers, plan: pl }); return { plan: pl }; }
  if (action === "scan") { const row = { id: Math.random().toString(36).slice(2), status: "Want", data: { name: "Azelaic Acid 10%", brand: "The Ordinary", category: "Skincare", verdict: "Buy", score: 9, why: "Fades dark marks and calms breakouts.", howTo: "AM after toner.", watch: "Can tingle at first.", price: "$15" } }; sb.from("products").insert(row); return { product: row }; }
  if (action === "sleep") return { sleep: { wake: "6:30 AM", bed: "10:30 PM", sleep_hours: 8, why: "Demo: fits a 9am start with time for your morning routine.", tips: ["Same wake time daily", "Phone out of reach", "Light right after waking"] } };
  if (action === "gifs") return { items: [], off: true };
  if (action === "sticker") { if (location.search.includes("badpic")) return { ok: false, why: "nudity" }; const s = { id: uuid(), user_id: "demo-user", path: "stickers/" + Date.now(), created_at: new Date().toISOString() }; urlCache[s.path] = "data:image/" + (p.file.startsWith("R0lG") ? "gif" : "png") + ";base64," + p.file; db.stickers = db.stickers || []; sb._db.stickers.push(s); return { ok: true, sticker: s }; }
  if (action === "business" && p.mode === "script") return { items: [{ label: "Text to someone you know", text: "Hey [name], I'm doing interior details this weekend. $40, takes about an hour, I come to you. Want Saturday or Sunday?" }, { label: "Neighbor you don't know", text: "Hi, I'm Sam from down the street. I clean car interiors on weekends for $40. Here's one I did yesterday. Want me to do yours Saturday?" }], tip: "Send it to 5 people today, not one." };
  if (action === "business" && p.mode === "ideas") return { ideas: [{ name: "Mobile car detailing", pitch: "Clean cars at people's homes on weekends.", cost: "$80", time: "8 h/week", earn: "$200–600", why: "Low cost, you can start this Saturday." }, { name: "Short-form video editing", pitch: "Edit reels for local businesses.", cost: "$0", time: "6 h/week", earn: "$150–500", why: "Uses a free app and your phone." }] };
  if (action === "business") { const v = { id: "v" + Date.now(), done: [], data: { name: "Demo Detailing Co.", pitch: "Weekend car detailing at customers' homes.", customer: "Busy car owners nearby", offer: "Interior + exterior detail, $60", startup_cost: "$80", time_per_week: "8 hours", first_money: "Detail 2 neighbors' cars this weekend at a launch price.", steps: [{ title: "Buy basic supplies", detail: "Soap, microfiber, vacuum." }, { title: "Post before/after", detail: "On IG and Nextdoor." }], week1: ["Buy supplies", "Do a free detail on a friend's car", "Post photos"], tools: ["Canva", "Google Forms"], risks: ["Weather"], metrics: ["Cars per week"] } }; db.ventures.unshift(v); save(); return { venture: v }; }
  if (action === "meals") return { meals: [{ name: "Demo " + p.slot + " idea " + Date.now() % 100, desc: "Quick and high protein", protein: 30, cal: 450, prep_min: 5, how: ["Step one", "Step two"], buy: "Any grocery store" }, { name: "Another " + p.slot.toLowerCase() + " idea", desc: "Grab and go", protein: 20, cal: 300, prep_min: 0, how: ["Open and eat"], buy: "Gas station" }] };
  if (action === "skin") return { skin: { skin_type: "Combination", summary: "Demo read: mostly clear skin with some oil on the T-zone and a few dark marks on the cheeks. Under-eyes look a little tired.", photo_quality: "good", strengths: ["Even tone on the forehead", "No active redness", "Healthy barrier"], concerns: [{ area: "Cheeks", issue: "Dark marks", level: "Moderate", note: "A few flat brown spots from old breakouts.", fix: "Daily SPF plus azelaic acid or niacinamide fades them over 8 to 12 weeks." }, { area: "Nose and forehead", issue: "Shine and pores", level: "Mild", note: "Oil shows on the T-zone.", fix: "Gentle cleanser twice a day and a light gel moisturizer." }, { area: "Under-eyes", issue: "Dark circles", level: "Mild", note: "Some shadowing under both eyes.", fix: "Sleep 7.5+ hours and a caffeine eye cream in the morning." }], am: ["Gentle cleanser", "Niacinamide serum", "Light moisturizer", "SPF 50"], pm: ["Gentle cleanser", "Azelaic acid 10%", "Moisturizer"], weekly: ["BHA exfoliant once a week"], look_for: [{ type: "Sunscreen", ingredient: "SPF 50", why: "Stops dark marks from getting darker" }, { type: "Serum", ingredient: "Azelaic acid", why: "Fades marks and calms breakouts" }], habits: ["Clean pillowcase twice a week"], see_derm: "", notes: "Give it 8 weeks before judging results." } };
  if (action === "food") return { food: { name: "Chicken burrito bowl", confidence: "medium", cal: 780, protein: 58, carbs: 71, fat: 22, items: [{ name: "Grilled chicken", amount: "6 oz", cal: 280, protein: 40, carbs: 0, fat: 8 }, { name: "White rice", amount: "1 cup", cal: 210, protein: 4, carbs: 45, fat: 0 }, { name: "Black beans", amount: "1/2 cup", cal: 110, protein: 7, carbs: 20, fat: 0 }, { name: "Cheese + salsa", amount: "1/4 cup", cal: 180, protein: 7, carbs: 6, fat: 14 }], tip: "Solid protein. Ask for extra veggies to stay full longer." } };
  if (action === "foodfix") return { food: { name: "Chicken burrito bowl + Coke", said: "Half the rice, no beans, added a Coke", items: [{ name: "Grilled chicken", amount: "6 oz", cal: 280, protein: 40, carbs: 0, fat: 8 }, { name: "White rice", amount: "1/2 cup", cal: 105, protein: 2, carbs: 22, fat: 0 }, { name: "Cheese + salsa", amount: "1/4 cup", cal: 180, protein: 7, carbs: 6, fat: 14 }, { name: "Coke", amount: "12 oz can", cal: 140, protein: 0, carbs: 39, fat: 0 }] } };
  if (action === "routine") return p.mode === "ideas" ? { ideas: [{ text: "Walk 10 min after dinner", group: "Night", note: "Right after you eat, phone in your pocket.", why: "Helps your sleep goal and costs nothing." }, { text: "Pack your gym bag", group: "Night", note: "Shoes, water, shaker by the door.", why: "You train 4 days, this removes the excuse." }, { text: "Plan tomorrow's top 3", group: "Night", note: "Write them in your journal.", why: "Keeps your main goal moving." }] } : { better: p.item + ", 10 minutes", how: "Do it right after you brush your teeth so you never have to remember it.", why: "Tying it to something you already do makes it stick." };
  if (action === "mealplan") return { meals: tailorMeals(p.answers, p.targets) };
  if (action === "voice") return { text: $("frSay") && document.body.classList.contains("sheet-on") ? "I left half the rice, didn't touch the beans, and I had a Coke with it." : "Okay so today was actually pretty good. I got up on the first alarm, which never happens, and I got my lift in before class. I was tired as hell by the end but I still did it." };
  if (action === "journal") return p.mode === "week" ? { week: { headline: "You kept showing up", summary: "Most of what you wrote was about getting up on time and training even when you were tired. That's the pattern worth keeping.", wins: ["Up on the first alarm", "Trained before class"], patterns: ["You feel best on days you train early"], question: "What makes the early days easier?", focus: "Set clothes out the night before", care: "" } } : p.mode === "tidy" ? { title: "First alarm", body: p.text } : { reply: "Getting up on the first alarm and still lifting while tired is a real win. Sounds like you surprised yourself a bit.", question: "What was different about this morning?", care: "" };
  if (action === "coach") { const th = p.thread || "t" + Date.now(), q = sb._db.chat.filter(x => x.thread_id === th && x.role === "user").length, bld = /build my routine/i.test(p.message) || q > 0, reply = bld ? (q ? 'Good. Start small with these two.\nROUTINE: [{"text":"Up at 7, no snooze","group":"Morning","note":"Phone across the room"},{"text":"Lift 3 days this week","group":"Day","note":"Mon, Wed, Fri after class"}]' : "Let's do it. What's the one thing you most want to change right now?") : "Demo reply: keep your wake time fixed, even on weekends. That one change fixes most sleep problems.", facts = bld && q ? { goals: ["Build muscle"], train_where: "Gym", train_days: "3" } : null; if (!p.thread) sb._db.chat_threads.push({ id: th, title: p.message.slice(0, 60), updated_at: new Date().toISOString() }); sb._db.chat.push({ id: Date.now(), role: "user", content: p.message, thread_id: th }, { id: Date.now() + 1, role: "assistant", content: reply, thread_id: th }); sb._save(); return { reply, facts, thread: th, title: p.message.slice(0, 60) }; }
  if (action === "checkin") return { checkin: { id: "c" + Date.now(), day: today, lb: p.lb, feedback: "Demo feedback: weight is moving the right way. This week: hit protein 6 of 7 days, lights out by 10, and keep SPF daily." } };
}

boot();
})();
