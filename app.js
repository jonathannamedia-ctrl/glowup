/* Glow Up app. Multi-user: Supabase auth + database, AI through the "ai" edge function. */
(() => {
"use strict";
const $ = id => document.getElementById(id);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const RM = false; // animations are part of the app; iOS Reduce Motion used to switch them all off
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

async function ai(action, payload) {
  if (DEMO) return demoAI(action, payload);
  const { data, error } = await sb.functions.invoke("ai", { body: { action, ...payload } });
  if (error) { let m = error.message; try { const j = await error.context.json(); m = j.error || m; } catch (e) {} throw new Error(m); }
  if (data && data.error) throw new Error(data.error);
  return data;
}

/* ---------- state ---------- */
let U = null, P = null, D = {}, W = [], PR = [], CH = [], CI = [], VN = [];
const habits = () => (P && P.plan && Array.isArray(P.plan.habits) && P.plan.habits.length ? P.plan.habits : FALLBACK.habits);
const plan = () => (P && P.plan) || FALLBACK;
const cacheKey = () => "gu_c_" + (U ? U.id : "x");
function cache() { store.set(cacheKey(), { P, D, W, PR, CH: CH.slice(-40), CI, VN }); }

async function loadAll() {
  const c = store.get(cacheKey(), null);
  if (c) ({ P = null, D = {}, W = [], PR = [], CH = [], CI = [], VN = [] } = c);
  const since = shift(today, -200);
  const [p, d, w, pr, ch, ci, vn] = await Promise.all([
    sb.from("profiles").select("*").eq("id", U.id).maybeSingle(),
    sb.from("days").select("day,data").gte("day", since),
    sb.from("weights").select("day,lb").order("day"),
    sb.from("products").select("*").order("created_at", { ascending: false }),
    sb.from("chat").select("id,role,content").order("id", { ascending: false }).limit(60),
    sb.from("checkins").select("*").order("created_at", { ascending: false }).limit(30),
    sb.from("ventures").select("*").order("created_at", { ascending: false }),
  ]);
  if (vn && !vn.error) VN = vn.data || [];
  if (p.error && !c) throw p.error;
  if (!p.error) P = p.data;
  if (!d.error) { D = {}; (d.data || []).forEach(r => { D[r.day] = r.data || {}; }); }
  if (!w.error) W = (w.data || []).map(r => ({ d: r.day, v: +r.lb }));
  if (!pr.error) PR = pr.data || [];
  if (!ch.error) CH = (ch.data || []).reverse();
  if (!ci.error) CI = ci.data || [];
  cache();
}
const pending = {};
function saveDay(k) { D[k] = D[k] || {}; cache(); clearTimeout(pending[k]);
  pending[k] = setTimeout(() => sb.from("days").upsert({ user_id: U.id, day: k, data: D[k], updated_at: new Date().toISOString() }).then(r => { if (r.error) toast("Couldn't sync. It'll retry next change.", 1); }), 350); }

/* ---------- haptics ---------- */
/* iPhone Safari has no vibrate API, but toggling a hidden <input switch> plays the system "tick" (iOS 17.4+). Android uses vibrate. */
const hapLbl = (() => { const l = document.createElement("label"); l.setAttribute("aria-hidden", "true"); l.style.cssText = "position:fixed;left:-200px;top:0;width:1px;height:1px;opacity:0;pointer-events:none";
  const i = document.createElement("input"); i.type = "checkbox"; i.setAttribute("switch", ""); i.tabIndex = -1; l.appendChild(i); document.body.appendChild(l); return l; })();
function haptic(kind) { try {
  if (navigator.vibrate) { navigator.vibrate(kind === "err" ? [18, 50, 18] : kind === "ok" ? [12, 40, 24] : 9); return; }
  hapLbl.click(); if (kind === "err" || kind === "ok") setTimeout(() => hapLbl.click(), 110);
} catch (e) {} }
/* light tick on every selection-style tap across the app */
document.addEventListener("click", e => { if (hapLbl.contains(e.target)) return;
  if (e.target.closest(".task,.meal,.tabbar a,#seg button,#gymBtn,.dbtn,.sugg button,.nav-back,.ob-back,.ob-skip,#welLogin,.swap,.eye")) haptic(); }, true);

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
  $("spT").innerHTML = "GLOW UP".split("").map((c, k) => `<span style="animation-delay:${(1.1 + k * 0.08).toFixed(3)}s">${c === " " ? "&nbsp;" : c}</span>`).join("");
  try { await Promise.race([Promise.all([document.fonts ? document.fonts.ready : 0, upd]), wait(1200)]); } catch (e) {}
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  sp.classList.add("go");
  await wait(3000);
  sp.classList.add("out");
  await wait(700);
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
    else { U = session.user; await loadAll(); next = () => enter(); }
  } catch (e) { next = () => { showWelcome(); toast("Couldn't reach the server. Check your connection.", 1); }; }
  await splashDone;
  next();
  document.body.classList.remove("booting");
}
function enter(how) { if (!P || !P.plan) startOnboarding(P && P.answers, how || 1); else { show("appScreen", how); drawAll(); } }

/* ---------- welcome ---------- */
let carT = null, carI = 0, carHeld = false;
function showWelcome(how) { show("welScreen", how); setSlide(0, true); clearInterval(carT); carHeld = false;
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
  $("modeBtn").innerHTML = up ? "Have an account? <b>Sign in</b>" : "New here? <b>Create an account</b>";
  authErr("");
  if (!quiet) { const a = $("authScreen"); a.classList.remove("stg"); void a.offsetWidth; a.classList.add("stg"); } }
function authErr(msg, field) { $("liErr").textContent = msg || ""; ["flEmail", "flPass"].forEach(f => $(f).classList.toggle("bad", !!msg && f === field));
  if (msg) { haptic("err"); const f = $("loginForm"); f.classList.remove("shake"); void f.offsetWidth; f.classList.add("shake"); } }
function busy(b, on) { b.classList.toggle("busy", on); b.disabled = on; }
function meter() { const p = $("liPass").value; let s = 0; if (p.length >= 8) s++; if (p.length >= 12) s++; if (/[A-Z]/.test(p) && /[a-z]/.test(p)) s++; if (/\d|[^\w]/.test(p)) s++; $("pwMeter").dataset.s = p ? Math.max(1, s) : 0; }
$("liPass").addEventListener("input", () => { meter(); if ($("liErr").textContent) authErr(""); });
$("liEmail").addEventListener("input", () => { if ($("liErr").textContent) authErr(""); });
$("liEye").addEventListener("click", () => { const i = $("liPass"), sh = i.type === "password"; i.type = sh ? "text" : "password"; $("liEye").setAttribute("aria-label", sh ? "Hide password" : "Show password"); $("liEye").style.color = sh ? "var(--acc)" : ""; });
$("modeBtn").addEventListener("click", () => setMode(!SIGNUP));
$("authBack").addEventListener("click", () => { document.activeElement && document.activeElement.blur(); showWelcome(-1); });
$("loginForm").addEventListener("submit", async e => { e.preventDefault(); document.activeElement && document.activeElement.blur();
  const email = $("liEmail").value.trim(), password = $("liPass").value;
  if (!/^\S+@\S+\.\S+$/.test(email)) return authErr("Enter a valid email.", "flEmail");
  if (!password) return authErr("Enter your password.", "flPass");
  if (SIGNUP && password.length < 8) return authErr("Use at least 8 characters.", "flPass");
  const b = $("liBtn"); busy(b, true); haptic();
  const { data, error } = SIGNUP ? await sb.auth.signUp({ email, password }) : await sb.auth.signInWithPassword({ email, password });
  busy(b, false);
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
  { ic: "user", sec: "About you", t: "First, what should we call you?", s: "Your plan is built only for you.", f: [{ k: "name", type: "text", ph: "First name", req: 1, big: 1 }] },
  { ic: "user", sec: "About you", t: "How old are you?", s: "Plans are different for teens and adults.", f: [{ k: "age", type: "number", ph: "Age", req: 1, big: 1 }] },
  { ic: "body", sec: "About you", t: "Tell us about your body.", s: "Optional, but it makes your food targets accurate.", f: [{ k: "sex", type: "choice", label: "Sex", o: ["Male", "Female", "Prefer not to say"], wide: 1 }, { k: "height", type: "text", label: "Height", ph: "5'10\"", half: 1 }, { k: "weight", type: "number", label: "Weight (lb)", half: 1 }] },
  { ic: "target", sec: "Your goals", t: "What do you want to change?", s: "Pick everything that matters to you.", f: [{ k: "goals", type: "multi", o: GOALS, req: 1 }] },
  { ic: "cal", sec: "Your day", t: "Anything fixed in your week?", s: "Work, school, shifts. The AI plans your sleep around this.", f: [{ k: "schedule", type: "textarea", ph: "e.g. work 9 to 5, classes Mon/Wed 8am, shifts change weekly" }] },
  { ic: "clock", sec: "Your day", t: "Your sleep window.", s: "Let the AI pick times that fit your week, or set your own.", sleepAI: 1, f: [{ k: "wake", type: "time", label: "Wake up", half: 1 }, { k: "bed", type: "time", label: "Lights out", half: 1 }] },
  { ic: "gym", sec: "Training", t: "Where can you train?", f: [{ k: "train_where", type: "choice", o: ["Gym", "Home only", "Not training yet"] }] },
  { ic: "gym", sec: "Training", t: "How many days a week?", s: "Be realistic. Consistency beats volume.", f: [{ k: "train_days", type: "choice", o: ["2", "3", "4", "5"] }], when: a => a.train_where !== "Not training yet" },
  { ic: "gym", sec: "Training", t: "What kind of training do you like?", s: "Your workouts get built around this and your goal.", f: [{ k: "train_style", type: "multi", o: ["Lifting / bodybuilding", "Calisthenics / bodyweight", "Athletic / sports", "Running / cardio", "Yoga / mobility", "Not sure, pick for me"] }], when: a => a.train_where !== "Not training yet" },
  { ic: "gym", sec: "Training", t: "Your training experience?", f: [{ k: "train_level", type: "choice", o: ["New", "Some", "Experienced"] }], when: a => a.train_where !== "Not training yet" },
  { ic: "food", sec: "Food", t: "How do you usually eat?", f: [{ k: "cooking", type: "multi", o: ["I cook", "Family cooks", "Eat out a lot"] }, { k: "appetite", type: "choice", label: "Appetite", o: ["Small", "Normal", "Big"], wide: 1 }] },
  { ic: "food", sec: "Food", t: "Any foods to avoid?", s: "Optional. Allergies, dislikes, budget.", f: [{ k: "avoid", type: "text", label: "Won't eat", ph: "e.g. seafood, pork, none" }, { k: "budget", type: "number", label: "Food budget per week ($)" }] },
  { ic: "drop", sec: "Skin", t: "What's your skin type?", f: [{ k: "skin_type", type: "choice", o: ["Oily", "Dry", "Combination", "Normal", "Not sure"] }] },
  { ic: "drop", sec: "Skin", t: "Any skin concerns?", f: [{ k: "skin", type: "multi", o: ["Acne", "Dark marks", "Scars / texture", "Redness", "Under-eye circles", "Puffy eyes", "Dryness", "None"] }, { k: "products", type: "textarea", label: "Products you already use (optional)", ph: "e.g. a cleanser, moisturizer, sunscreen" }] },
  { ic: "moon", sec: "Habits", t: "Any habits holding you back?", s: "Be honest. Nobody else sees this.", f: [{ k: "habits", type: "multi", o: ["Caffeine after noon", "Phone in bed", "Soda / sweets", "Late-night snacks", "Vape / nicotine", "Staying up late", "None of these"] }] },
  { ic: "hair", sec: "Style", t: "Your hair type?", f: [{ k: "hair", type: "choice", o: ["Straight", "Wavy", "Curly", "Coily", "Short / buzzed"] }] },
  { ic: "spark", sec: "Style", t: "Want help with anything else?", s: "Optional extras for your plan.", f: [{ k: "extras", type: "multi", o: ["Teeth", "Scent", "Posture", "Wardrobe", "Looking good on camera"] }, { k: "notes", type: "textarea", label: "Anything else we should know?", ph: "Optional" }] },
];
let ob = { i: 0, a: {} };
const live = () => STEPS.filter(st => !st.when || st.when(ob.a));
const isAuto = st => st.f.length === 1 && st.f[0].type === "choice";
const isOpt = st => !st.f.some(f => f.req) && !isAuto(st);
function startOnboarding(prev, how) { ob = { i: 0, a: Object.assign({}, prev || {}) }; show("obScreen", how); drawStep(0); }
function drawStep(dir) {
  const L = live(), st = L[ob.i], a = ob.a, n = L.length;
  $("obBar").style.width = ((ob.i + 1) / n * 100) + "%";
  $("obBack").style.visibility = ob.i || (P && P.plan) ? "visible" : "hidden";
  $("obSkip").style.visibility = isOpt(st) && ob.i < n - 1 ? "visible" : "hidden";
  $("obFoot").classList.toggle("gone", isAuto(st));
  $("obNext").querySelector(".bl").textContent = ob.i === n - 1 ? "Build my plan" : "Continue";
  let d = 0.5; const nd = () => (d += 0.06).toFixed(2) + "s";
  const fld = f => {
    const lab = f.label ? `<span>${esc(f.label)}</span>` : "";
    if (f.type === "choice" || f.type === "multi") {
      const short = f.o.every(o => o.length <= 2), cls = short ? "nums" : f.type === "multi" && f.o.length > 4 ? "grid" : "list";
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
  if (ob.i < L.length - 1) { ob.i++; drawStep(1); } else buildPlan(); }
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
  try { const r = await ai("plan", { answers: ob.a }); P = Object.assign({}, P, { id: U.id, name: ob.a.name, answers: ob.a, plan: r.plan }); }
  catch (e) { failed = e;
    P = Object.assign({}, P, { id: U.id, name: ob.a.name, answers: ob.a, plan: FALLBACK });
    await sb.from("profiles").upsert({ id: U.id, name: ob.a.name, answers: ob.a, plan: FALLBACK, updated_at: new Date().toISOString() }); }
  const left = 7000 - (Date.now() - t0); if (left > 0) await wait(left);
  clearInterval(pi); clearInterval(si); cache();
  for (; k < lis.length; k++) { lis[k].className = "ok"; if (k + 1 < lis.length) lis[k + 1].className = "act"; await wait(550); }
  setP(100); await wait(900);
  scr.classList.add("ready");
  $("bTitle").textContent = "Your plan is ready" + (ob.a.name ? ", " + ob.a.name + "." : ".");
  $("bSub").textContent = failed ? "The AI was busy, so you got a starter plan. Rebuild it later from your account." : "Built around your goals, your schedule and your body.";
  await wait(900); $("bSteps").hidden = true; $("bGo").hidden = false;
}
$("bGo").addEventListener("click", () => { haptic("ok"); show("appScreen", "up"); drawAll(); setTimeout(confetti, 250); });

/* ---------- routing ---------- */
const VIEWS = ["today", "plan", "coach", "hustle", "products", "progress"];
let cur = -1;
function route() {
  if ($("appScreen").hidden) return;
  const h = location.hash.slice(1), v = VIEWS.includes(h) ? h : "today", i = VIEWS.indexOf(v);
  VIEWS.forEach(n => $("v-" + n).classList.toggle("on", n === v));
  const tabs = document.querySelectorAll(".tabbar a"); tabs.forEach(a => a.classList.toggle("on", a.dataset.v === v));
  const a = tabs[i], p = $("pill"); if (a && a.offsetWidth) { p.style.width = a.offsetWidth + "px"; p.style.transform = "translateX(" + (a.offsetLeft - 6) + "px)"; }
  $("composer").hidden = v !== "coach";
  if (v === "today") drawRing(true);
  if (v === "progress") { drawStats(); drawCal("calInline"); drawW(); }
  if (v === "coach") setTimeout(() => window.scrollTo(0, document.body.scrollHeight), 50);
  else if (cur !== i) window.scrollTo(0, 0);
  cur = i;
}
addEventListener("hashchange", route);
addEventListener("resize", () => { const a = document.querySelectorAll(".tabbar a")[cur]; if (a) { $("pill").style.width = a.offsetWidth + "px"; $("pill").style.transform = "translateX(" + (a.offsetLeft - 6) + "px)"; } });

/* ---------- today ---------- */
let sel = today, shown = 0;
const day = () => (D[sel] = D[sel] || {});
const N = () => habits().length;
const LOCK = () => Math.max(1, Math.ceil(N() * 0.8));
const doneOf = k => { const r = D[k]; return r ? habits().filter(h => r[h.id]).length : 0; };
function streak() { let n = 0, d = kd(today); if (doneOf(today) < LOCK()) d.setDate(d.getDate() - 1); for (;;) { if (doneOf(dkey(d)) < LOCK()) break; n++; d.setDate(d.getDate() - 1); } return n; }
function weekGym() { const d = kd(today), m = new Date(d); m.setDate(d.getDate() - ((d.getDay() + 6) % 7)); let n = 0; for (let x = new Date(m); x <= d; x.setDate(x.getDate() + 1)) { const r = D[dkey(x)]; if (r && r.gym) n++; } return n; }
const check = '<svg viewBox="0 0 16 16"><path d="M3 8.5l3 3 7-7"/></svg>';
function drawHead() {
  const d = kd(sel), isT = sel === today, hr = new Date().getHours(), nm = (P && P.name) || "";
  $("dateLbl").textContent = d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  $("hello").textContent = isT ? (hr < 12 ? "Morning" : hr < 17 ? "Afternoon" : "Evening") + (nm ? ", " + nm + "." : ".") : "Editing a past day";
  $("dTxt").textContent = isT ? "Today" : sel === shift(today, -1) ? "Yesterday" : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  $("dNext").disabled = isT; $("backToday").hidden = isT; $("nowCard").hidden = !isT; $("v-today").classList.toggle("past", !isT);
  $("meBtn").textContent = (nm || (U && U.email) || "?").trim().charAt(0).toUpperCase();
  const t = plan().targets || {};
  $("tipP").textContent = t.protein_g ? t.protein_g + " g" + (t.calories ? " · ~" + Number(t.calories).toLocaleString() + " cal" : "") : "–";
  $("tipB").textContent = bedT() ? "Lights out " + fmtT(bedT(), 1) : "–";
}
function drawList() {
  let h = "", g = "";
  const hs = habits();
  hs.forEach(x => { const grp = x.group || "Today"; if (grp !== g) { const n = hs.filter(y => (y.group || "Today") === grp), d = n.filter(y => day()[y.id]).length; h += `<div class="grp"><span>${esc(grp)}</span><span>${d}/${n.length}</span></div>`; g = grp; }
    const on = !!day()[x.id]; h += `<button type="button" class="task${on ? " done" : ""}" data-id="${esc(x.id)}" aria-pressed="${on}"><span class="box">${check}</span><span class="tt">${esc(x.text)}</span></button>`; });
  $("list").innerHTML = h;
}
function drawRing(anim) {
  const done = doneOf(sel), n = N(), p = n ? done / n : 0, fg = $("ringfg");
  if (anim) { fg.style.transition = "none"; fg.style.strokeDashoffset = 540.4; fg.getBoundingClientRect(); fg.style.transition = ""; }
  requestAnimationFrame(() => { fg.style.strokeDashoffset = 540.4 * (1 - p); });
  const target = Math.round(p * 100), from = anim ? 0 : shown, t0 = performance.now();
  (function tick(t) { const k = RM ? 1 : Math.min(1, (t - t0) / 700); $("pct").textContent = Math.round(from + (target - from) * (1 - (1 - k) ** 3)) + "%"; if (k < 1) requestAnimationFrame(tick); else shown = target; })(t0);
  $("cnt").textContent = done + " of " + n;
  $("v-today").classList.toggle("locked", n > 0 && done === n);
  $("streak").textContent = streak();
  $("gymWeek").textContent = weekGym() + "/" + ((plan().targets || {}).gym_days || 3);
  const gb = $("gymBtn"); gb.classList.toggle("on", !!day().gym); gb.textContent = day().gym ? "✓ Gym done" : sel === today ? "Gym today" : "Gym that day";
  const ws = (plan().workouts || []).map(w => w.name).filter(Boolean); const before = Object.keys(D).filter(k => k < sel && D[k] && D[k].gym).length + (day().gym ? 1 : 0);
  $("nextW").textContent = ws.length ? ws[before % ws.length] : "Training";
}
function sparks(el) { if (RM || !el) return; const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  for (let k = 0; k < 10; k++) { const s = document.createElement("i"); s.className = "spark"; const a = k / 10 * Math.PI * 2, d = 24 + Math.random() * 18;
    s.style.cssText = `left:${cx}px;top:${cy}px;--x:${Math.cos(a) * d}px;--y:${Math.sin(a) * d}px`; document.body.appendChild(s); setTimeout(() => s.remove(), 600); } }
function confetti() { if (RM) return; const cols = ["#c9d3ff", "#9db0ff", "#6f86ff", "#eeece6", "#8fd6ae"];
  for (let k = 0; k < 60; k++) { const c = document.createElement("i"); c.className = "conf";
    c.style.cssText = `left:${Math.random() * 100}vw;background:${cols[k % 5]};--x:${((Math.random() - .5) * 160).toFixed(0)}px;--r:${(Math.random() * 720 - 360).toFixed(0)}deg;--d:${(1.6 + Math.random() * 1.2).toFixed(2)}s;--w:${(Math.random() * .25).toFixed(2)}s`;
    document.body.appendChild(c); setTimeout(() => c.remove(), 3300); } }
$("list").addEventListener("click", e => { const b = e.target.closest(".task"); if (!b) return; const id = b.dataset.id, before = doneOf(sel);
  day()[id] = !day()[id]; saveDay(sel);
  b.classList.toggle("done", !!day()[id]); b.setAttribute("aria-pressed", !!day()[id]); b.classList.remove("pop"); void b.offsetWidth; b.classList.add("pop");
  if (day()[id]) { sparks(b.querySelector(".box")); if (before === N() - 1) setTimeout(confetti, 350); }
  const grp = (habits().find(x => x.id === id) || {}).group || "Today", n = habits().filter(x => (x.group || "Today") === grp);
  b.parentElement.querySelectorAll(".grp").forEach(x => { if (x.firstElementChild.textContent === grp) x.lastElementChild.textContent = n.filter(t => day()[t.id]).length + "/" + n.length; });
  drawRing(false); });
$("gymBtn").addEventListener("click", () => { day().gym = !day().gym; saveDay(sel); drawRing(false); });
function setSel(k, dir) { if (k > today) k = today; sel = k; drawHead(); drawList(); drawRing(true);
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
const ACC = (t, s, b) => `<details class="accd"><summary><span><b>${esc(t)}</b><small>${esc(s || "")}</small></span><span class="plus">+</span></summary><div class="body">${b}</div></details>`;
function drawPlan() {
  const p = plan(); $("planSum").textContent = p.summary || "";
  let h = "";
  if (p.schedule && p.schedule.length) h += ACC("Daily schedule", "Fixed mornings and nights, flexible middle", `<div class="tl">${p.schedule.map(r => `<div class="row${r.flex ? " flex" : ""}"><b>${esc(r.time)}</b><span>${esc(r.text)}</span></div>`).join("")}</div><p class="mute small">Dashed rows move around work and school.</p>`);
  if (p.skincare) h += ACC("Skincare", "Morning and night", S("AM", O(p.skincare.am)) + S("PM", O(p.skincare.pm)) + (p.skincare.notes ? `<p class="mute small">${esc(p.skincare.notes)}</p>` : ""));
  if (p.workouts && p.workouts.length) h += ACC("Training", ((p.targets || {}).gym_days || 3) + " days a week" + (p.training_style ? " · matched to you" : ""), (p.training_style ? `<p class="small" style="color:var(--acc2)">${esc(p.training_style)}</p>` : "") + p.workouts.map(w => S(w.name + (w.focus ? " · " + w.focus : ""), (w.exercises || []).map(x => `<div class="ex"><b>${esc(x.name)}</b><span>${esc(x.sets)}</span><small>${esc(x.why)}</small>${x.how ? `<span class="how">Form: ${esc(x.how)}</span>` : ""}</div>`).join(""))).join("") + (p.workout_notes ? `<p class="mute small">${esc(p.workout_notes)}</p>` : ""));
  (p.sections || []).forEach(s => { h += ACC(s.title, s.subtitle, L(s.bullets)); });
  if (p.shopping && p.shopping.length) h += ACC("Shopping list", "Cheapest first", p.shopping.map(i => `<div class="item"><span><b style="font-family:Inter;font-weight:600">${esc(i.item)}</b><small>${esc(i.why)}</small></span><b>${esc(i.price)}</b></div>`).join(""));
  $("routine").innerHTML = h;
  drawMenu();
}
$("seg").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; const r = b.dataset.s === "food";
  $("seg").classList.toggle("r", r); $("seg").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); $("routine").hidden = r; $("food").hidden = !r; });
function drawMenu() {
  const m = plan().meals || {}, picks = (D[today] && D[today].meals) || [];
  $("menu").innerHTML = Object.entries(m).map(([k, arr]) => `<div class="grp"><span>${esc(k)}</span></div><div class="mgrid">` + (arr || []).map((x, i) => { const id = k + "|" + i;
    return `<button type="button" class="meal${picks.includes(id) ? " on" : ""}" data-id="${esc(id)}"><b>${esc(x.name)}</b><span class="m">${esc(x.protein)} g<br>${esc(x.cal)} cal</span>${x.desc ? `<small>${esc(x.desc)}</small>` : ""}<span class="pm">${x.prep_min ? "⏱ " + esc(x.prep_min) + " min · " : ""}Tap for how to make it</span></button>`; }).join("") + "</div>").join("");
  totals();
}
function totals() { const m = plan().meals || {}, picks = (D[today] && D[today].meals) || [], t = plan().targets || {}; let Pp = 0, C = 0;
  picks.forEach(id => { const [k, i] = id.split("|"), x = (m[k] || [])[+i]; if (x) { Pp += +x.protein || 0; C += +x.cal || 0; } });
  const tp = +t.protein_g || 140, tc = +t.calories || 2500;
  $("pLbl").textContent = "Protein · " + tp + " g"; $("cLbl").textContent = "Calories · " + tc.toLocaleString();
  $("tP").textContent = Pp + " g"; $("tC").textContent = C.toLocaleString();
  $("bP").style.width = Math.min(100, Pp / tp * 100) + "%"; $("bC").style.width = Math.min(100, C / tc * 100) + "%"; }
$("menu").addEventListener("click", e => { const b = e.target.closest(".meal"); if (!b) return; openMeal(b.dataset.id); });
function mealOf(id) { const [k, i] = id.split("|"); return ((plan().meals || {})[k] || [])[+i]; }
function openMeal(id) { const x = mealOf(id); if (!x) return; const on = ((D[today] && D[today].meals) || []).includes(id);
  const how = Array.isArray(x.how) ? x.how : x.how ? [x.how] : [];
  openSheet(`<div class="rec"><p class="eyebrow">${esc(id.split("|")[0])}</p><h3 style="font-size:24px">${esc(x.name)}</h3>${x.desc ? `<p class="mute">${esc(x.desc)}</p>` : ""}
    <div class="meta"><span class="chip"><b>${esc(x.protein)} g</b> protein</span><span class="chip"><b>${esc(x.cal)}</b> cal</span>${x.prep_min ? `<span class="chip">⏱ <b>${esc(x.prep_min)} min</b></span>` : ""}</div>
    ${how.length ? `<h3>How to make it</h3><ol class="steps-n">${how.map(t => `<li>${esc(t)}</li>`).join("")}</ol>` : `<p class="mute small">Ask your coach for steps, or rebuild your plan to get recipes.</p>`}
    ${x.buy ? `<div class="buy"><svg class="ic" viewBox="0 0 24 24"><path d="M5 7h14l-1.5 12h-11z"/><path d="M9 7a3 3 0 0 1 6 0"/></svg><div><b>No time? Grab it</b><div class="mute small">${esc(x.buy)}</div></div></div>` : ""}
    <button class="btn acc big" type="button" id="mealTog" data-id="${esc(id)}">${on ? "Remove from today" : "Add to today"}</button></div>`); }
document.addEventListener("click", e => { if (e.target.closest("#mealTog")) { const id = e.target.closest("#mealTog").dataset.id; haptic("ok"); toggleMeal(id); closeSheet(); } });
function toggleMeal(id) { const r = D[today] = D[today] || {}; let p = r.meals || [];
  p = p.includes(id) ? p.filter(x => x !== id) : [...p, id]; r.meals = p; saveDay(today); drawMenu(); }
$("mReset").addEventListener("click", () => { const r = D[today] = D[today] || {}; r.meals = []; saveDay(today); drawMenu(); });

/* ---------- coach ---------- */
const SUGG = ["What should I eat before the gym?", "How do I sleep better?", "Check my routine", "How do I fix my posture?"];
function bubble(role, text) { return `<div class="msg ${role === "user" ? "u" : "a"}">${esc(text)}</div>`; }
function drawThread() { const t = $("thread");
  t.innerHTML = CH.length ? CH.map(m => bubble(m.role, m.content)).join("") : `<div class="card"><b>Ask me anything about your plan.</b><p class="mute small">I know your goals, schedule and routine.</p><div class="sugg">${SUGG.map(s => `<button type="button">${esc(s)}</button>`).join("")}</div></div>`; }
$("thread").addEventListener("click", e => { const b = e.target.closest(".sugg button"); if (b) { $("chatIn").value = b.textContent; sendChat(); } });
const ci = $("chatIn"); ci.addEventListener("input", () => { ci.style.height = "auto"; ci.style.height = Math.min(120, ci.scrollHeight) + "px"; });
ci.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && !/iPhone|iPad|Android/.test(navigator.userAgent)) { e.preventDefault(); sendChat(); } });
$("composer").addEventListener("submit", e => { e.preventDefault(); sendChat(); });
let sending = false;
async function sendChat() { const msg = ci.value.trim(); if (!msg || sending) return; sending = true; $("sendBtn").disabled = true;
  if (!CH.length) $("thread").innerHTML = ""; CH.push({ role: "user", content: msg }); ci.value = ""; ci.style.height = "auto";
  $("thread").insertAdjacentHTML("beforeend", bubble("user", msg) + `<div class="msg a" id="typing"><span class="typing"><i></i><i></i><i></i></span></div>`); window.scrollTo(0, document.body.scrollHeight);
  try { const r = await ai("coach", { message: msg }); CH.push({ role: "assistant", content: r.reply }); $("typing").outerHTML = bubble("assistant", r.reply); }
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
    ${Number.isFinite(sc) ? `<div class="score"><b>${sc}</b><div class="mb"><i style="width:${Math.max(0, Math.min(10, sc)) * 10}%"></i></div><span class="mute small">for you</span></div>` : ""}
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
  try { const r = await ai("scan", { image: img.b64, type: "image/jpeg" }); PR.unshift(r.product); cache(); pf = "All"; ov.remove(); location.hash = "#products"; drawProducts(); toast("Verdict: " + ((r.product.data || {}).verdict || "done")); }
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
  W = W.filter(w => w.d !== today); W.push({ d: today, v }); W.sort((a, b) => a.d < b.d ? -1 : 1); cache(); $("wIn").value = ""; drawW(); drawStats();
  const { error } = await sb.from("weights").upsert({ user_id: U.id, day: today, lb: v }); if (error) toast("Couldn't save weigh-in.", 1); });
function countUp(el, to, suf) { const t0 = performance.now(), Dd = RM ? 1 : 900; (function f(t) { const k = Math.min(1, (t - t0) / Dd); el.textContent = Math.round(to * (1 - (1 - k) ** 3)) + suf; if (k < 1) requestAnimationFrame(f); })(t0); }
function drawStats() { const keys = Object.keys(D).filter(k => k <= today && doneOf(k) > 0).sort();
  const locked = keys.filter(k => doneOf(k) >= LOCK()).length, avg = keys.length ? Math.round(keys.reduce((a, k) => a + doneOf(k), 0) / keys.length / N() * 100) : 0;
  let best = 0, run = 0; keys.forEach((k, i) => { const prev = i && shift(keys[i - 1], 1) === k; run = doneOf(k) >= LOCK() ? (prev && run ? run + 1 : 1) : 0; best = Math.max(best, run); });
  const gyms = Object.keys(D).filter(k => D[k] && D[k].gym).length, st = streak(), w0 = W[0], wl = W[W.length - 1];
  const items = [["Current streak", st, " days", 1], ["Best streak", best, " days"], ["Days locked in", locked, ""], ["Average day", avg, "%"], ["Gym sessions", gyms, ""], ["Weight change", w0 && wl ? Math.round((wl.v - w0.v) * 10) / 10 : 0, " lb"]];
  $("stats").innerHTML = items.map(([l, v, u, hot], i) => `<div class="stat${hot ? " hot" : ""}" style="animation-delay:${i * 60}ms"><small>${l}</small><b data-v="${v}" data-u="${u}">0</b></div>`).join("");
  $("stats").querySelectorAll("b").forEach((b, i) => setTimeout(() => { const v = +b.dataset.v; if (Number.isInteger(v)) countUp(b, v, b.dataset.u); else b.textContent = (v > 0 ? "+" : "") + v + b.dataset.u; }, i * 60)); }
function drawCI() { $("ciList").innerHTML = CI.length ? CI.map(c => `<div class="ci"><div class="mute small">${esc(c.day)}${c.lb ? " · " + esc(c.lb) + " lb" : ""}${c.photo_path ? " · with photo" : ""}</div>${esc(c.feedback)}</div>`).join("") : '<p class="mute small">No check-ins yet. Do one each Sunday from the Coach tab.</p>'; }
let calM = {};
function drawCal(id) { const el = $(id); if (!el) return; const base = calM[id] || kd(sel), y = base.getFullYear(), m = base.getMonth(), first = new Date(y, m, 1), days = new Date(y, m + 1, 0).getDate(), lead = first.getDay(), nextOk = new Date(y, m + 1, 1) <= kd(today);
  let h = `<div class="cal-h"><button type="button" class="dbtn" data-cm="-1" data-w="${id}" aria-label="Previous month"><svg class="ic" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button><b>${first.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</b><button type="button" class="dbtn" data-cm="1" data-w="${id}" aria-label="Next month"${nextOk ? "" : " disabled"}><svg class="ic" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button></div><div class="cal">`;
  h += ["S", "M", "T", "W", "T", "F", "S"].map(x => `<div class="wd">${x}</div>`).join("");
  for (let i = 0; i < lead; i++) h += '<div class="cd empty"></div>';
  for (let d = 1; d <= days; d++) { const k = dkey(new Date(y, m, d)), n = doneOf(k), fut = k > today, a = n / (N() || 1);
    const bg = n ? `background:rgba(157,176,255,${(0.15 + a * 0.85).toFixed(2)});color:${a > 0.55 ? "#0a0a0b" : "var(--ink)"}` : "";
    h += `<button type="button" class="cd${fut ? " future" : ""}${k === today ? " today" : ""}${k === sel ? " sel" : ""}${n && n === N() ? " full" : ""}" data-k="${k}" ${fut ? "disabled" : ""} style="${bg};animation-delay:${d * 12}ms" aria-label="${k}, ${n} of ${N()} done">${d}</button>`; }
  el.innerHTML = h + "</div>"; }
document.addEventListener("click", e => { const cm = e.target.closest("[data-cm]"); if (cm) { const w = cm.dataset.w, b = calM[w] || kd(sel); calM[w] = new Date(b.getFullYear(), b.getMonth() + (+cm.dataset.cm), 1); drawCal(w); return; }
  const c = e.target.closest(".cd[data-k]"); if (!c || c.disabled) return; const k = c.dataset.k; closeSheet(); if (location.hash !== "#today") location.hash = "#today"; setSel(k, k < sel ? -1 : 1); });

/* ---------- sheet + account ---------- */
function openSheet(html, after) { $("sheetBody").innerHTML = html; calM.calSheet = null; if (after) after(); document.body.classList.add("sheet-on"); }
function closeSheet() { document.body.classList.remove("sheet-on"); }
$("sheetBg").addEventListener("click", closeSheet);
document.addEventListener("keydown", e => { if (e.key === "Escape") closeSheet(); });
$("meBtn").addEventListener("click", () => openSheet(`<h3>${esc((P && P.name) || "Your account")}</h3><p class="mute small">${esc(U && U.email)}</p>
  <button class="btn ghost" type="button" id="rebuild" style="margin:8px 0">Rebuild my plan</button><p class="mute small">Answer the questions again and the AI writes a new plan. Your history stays.</p>
  <button class="btn ghost" type="button" id="signout" style="margin:14px 0 6px">Sign out</button><p class="mute small" style="text-align:center">Version ${esc(window.BUILD)}</p>`));
document.addEventListener("click", async e => { if (e.target.id === "rebuild") { closeSheet(); startOnboarding(P && P.answers); }
  if (e.target.id === "signout") { closeSheet(); await sb.auth.signOut(); try { localStorage.removeItem(cacheKey()); } catch (er) {} U = null; P = null; D = {}; W = []; PR = []; CH = []; CI = []; showWelcome("up"); } });

function drawAll() { today = dkey(nowDay()); sel = today; drawHead(); drawList(); drawRing(true); drawNow(); drawAlarm(); drawPlan(); drawThread(); drawProducts(); drawCI(); drawW(); drawHustle();
  $("timeline").innerHTML = (plan().timeline || []).map(r => `<div class="row"><b>${esc(r.when)}</b><span>${esc(r.what)}</span></div>`).join(""); }

/* ---------- times ---------- */
/* plan times can be "5:30", "10:00", "6:30 AM" or "22:00"; bedtimes without AM/PM are evening */
function hm(t, isBed) { const p = parseT(t || ""); if (!p) return null; let h = p.h; if (!p.ap && h < 12 && isBed && h >= 6) h += 12; return { h, m: p.m }; }
function fmtT(t, isBed) { const x = hm(t, isBed); if (!x) return t || "–"; return (x.h % 12 || 12) + ":" + String(x.m).padStart(2, "0") + " " + (x.h >= 12 ? "PM" : "AM"); }
function to24(t, isBed) { const x = hm(t, isBed); return x ? String(x.h).padStart(2, "0") + ":" + String(x.m).padStart(2, "0") : ""; }
const wakeT = () => (P && P.answers && P.answers.alarm) || (plan().targets || {}).wake || (P && P.answers && P.answers.wake) || "";
const bedT = () => (P && P.answers && P.answers.bedtime) || (plan().targets || {}).bed || (P && P.answers && P.answers.bed) || "";

/* ---------- alarm ---------- */
/* iPhone web apps can't ring alarms on their own, so "Set alarm" runs a one-time Shortcut ("Glow Up Alarm") that creates a real Clock alarm. */
const SC_NAME = "Glow Up Alarm";
function drawAlarm() { $("alTime").textContent = wakeT() ? fmtT(wakeT()) : "Not set"; $("alBed").textContent = bedT() ? "Lights out " + fmtT(bedT(), 1) : ""; }
const runSC = t => { location.href = "shortcuts://run-shortcut?name=" + encodeURIComponent(SC_NAME) + "&input=text&text=" + encodeURIComponent(t); };
$("alSet").addEventListener("click", () => { haptic();
  if (!wakeT()) { toast("Tap Ask AI to get a wake time first."); return; }
  const t = fmtT(wakeT()); let ready = false; try { ready = localStorage.getItem("gu_sc") === "1"; } catch (e) {}
  if (ready) runSC(t); else openSheet(alarmHelp(t)); });
function alarmHelp(t) { return `<h3>One-time alarm setup</h3><p class="mute small">iPhone only lets apps make real alarms through Shortcuts. Set it up once (about a minute). After that, this button puts your alarm in the Clock app every time.</p>
  <ol class="steps-n"><li>Open the <b>Shortcuts</b> app and tap <b>+</b></li><li>Search for the action <b>Create Alarm</b> and add it</li><li>Tap the time in that action and choose <b>Shortcut Input</b></li><li>Tap the label and type <b>Glow Up</b></li><li>Rename the shortcut to exactly <b>${SC_NAME}</b> and tap Done</li></ol>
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

/* ---------- side hustle ---------- */
let hzMode = "idea", openV = null;
$("hzSeg").addEventListener("click", e => { const b = e.target.closest("button"); if (!b) return; hzMode = b.dataset.m; $("hzSeg").classList.toggle("r", hzMode === "ideas");
  $("hzSeg").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b)); $("hzIdea").hidden = hzMode !== "idea"; $("hzIdeas").hidden = hzMode === "idea"; haptic(); });
$("hzFind").addEventListener("click", async () => { const b = $("hzFind"); busy(b, true); haptic();
  try { const r = await ai("business", { mode: "ideas", interests: $("hzInt").value.trim() }); haptic("ok");
    $("ideaList").innerHTML = (r.ideas || []).map((x, i) => `<button type="button" class="idea" style="animation-delay:${(i * 0.12).toFixed(2)}s" data-idea="${esc(x.name + ": " + x.pitch)}"><b>${esc(x.name)}</b><small>${esc(x.pitch)}</small><div class="tags"><span>${esc(x.cost)}</span><span>${esc(x.time)}</span><span>${esc(x.earn)}</span></div>${x.why ? `<small style="display:block;margin-top:6px">${esc(x.why)}</small>` : ""}</button>`).join("") + `<p class="mute small">Tap one to build its plan.</p>`; }
  catch (e) { haptic("err"); toast(e.message, 1); }
  busy(b, false); });
$("ideaList").addEventListener("click", e => { const b = e.target.closest(".idea"); if (!b) return; $("hzText").value = b.dataset.idea; $("hzSeg").querySelector('[data-m="idea"]').click(); $("hzGo").click(); });
$("hzGo").addEventListener("click", async () => { const idea = $("hzText").value.trim(); if (!idea) { haptic("err"); toast("Describe your idea first."); $("hzText").focus(); return; }
  const b = $("hzGo"); busy(b, true); haptic();
  try { const r = await ai("business", { idea, budget: $("hzBudget").value.trim(), time: $("hzTime").value.trim() }); VN.unshift(r.venture); cache(); haptic("ok"); $("hzText").value = ""; openV = r.venture.id; drawHustle(); confetti(); }
  catch (e) { haptic("err"); toast(e.message, 1); }
  busy(b, false); });
function drawHustle() { const chk = '<svg viewBox="0 0 16 16"><path d="M3 8.5l3 3 7-7"/></svg>';
  $("vlist").innerHTML = VN.map(v => { const d = v.data || {}, steps = d.steps || [], wk = d.week1 || [], done = v.done || [], tot = steps.length + wk.length, n = done.length, isOpen = openV === v.id;
    const st = (arr, pre) => arr.map((x, i) => { const key = pre + i, on = done.includes(key); return `<button type="button" class="vstep${on ? " done" : ""}" data-v="${esc(v.id)}" data-k="${key}"><span class="box">${chk}</span><span><b>${esc(x.title || x)}</b>${x.detail ? `<small>${esc(x.detail)}</small>` : ""}</span></button>`; }).join("");
    return `<div class="card vent"><div class="vh"><div><h3 style="margin:0">${esc(d.name || "Your hustle")}</h3><p class="mute small" style="margin:4px 0 0">${esc(d.pitch || "")}</p></div><button class="chip" type="button" data-vopen="${esc(v.id)}">${isOpen ? "Close" : "Open"}</button></div>
      <div class="pbar"><i style="width:${tot ? Math.round(n / tot * 100) : 0}%"></i></div><small class="mute">${n} of ${tot} done</small>
      ${isOpen ? `<div class="kv">${[["Who pays", d.customer], ["What you sell", d.offer], ["Startup cost", d.startup_cost], ["Time", d.time_per_week], ["Fastest first $100", d.first_money]].filter(x => x[1]).map(x => `<div><small>${x[0]}</small>${esc(x[1])}</div>`).join("")}</div>
        ${wk.length ? `<h3 style="margin-top:16px">This week</h3>${st(wk, "w")}` : ""}${steps.length ? `<h3 style="margin-top:16px">Launch steps</h3>${st(steps, "s")}` : ""}
        ${(d.tools || []).length ? `<h3 style="margin-top:16px">Tools</h3>${L(d.tools)}` : ""}${(d.metrics || []).length ? `<h3>Track</h3>${L(d.metrics)}` : ""}${(d.risks || []).length ? `<h3>Watch out for</h3>${L(d.risks)}` : ""}
        <button class="btn text" type="button" data-vdel="${esc(v.id)}" style="color:#ff8a72">Delete this plan</button>` : ""}</div>`; }).join(""); }
$("vlist").addEventListener("click", e => {
  const o = e.target.closest("[data-vopen]"); if (o) { haptic(); openV = openV === o.dataset.vopen ? null : o.dataset.vopen; drawHustle(); return; }
  const s2 = e.target.closest(".vstep"); if (s2) { const v = VN.find(x => x.id === s2.dataset.v); if (!v) return; const k = s2.dataset.k; v.done = (v.done || []).includes(k) ? v.done.filter(x => x !== k) : [...(v.done || []), k];
    haptic(v.done.includes(k) ? "ok" : undefined); cache(); drawHustle(); sb.from("ventures").update({ done: v.done }).eq("id", v.id).then(r => { if (r.error) toast("Couldn't sync.", 1); }); return; }
  const dl = e.target.closest("[data-vdel]"); if (dl) { if (dl.dataset.sure) { VN = VN.filter(x => x.id !== dl.dataset.vdel); cache(); drawHustle(); sb.from("ventures").delete().eq("id", dl.dataset.vdel).then(() => {}); } else { dl.dataset.sure = 1; dl.textContent = "Tap again to delete"; haptic("err"); } }
});

/* ---------- starter plan (used if the AI is unreachable) ---------- */
const FALLBACK = {
  summary: "A starter plan built on the basics that do most of the work: sleep, training, food and skincare. Rebuild it with AI any time from your account.",
  targets: { protein_g: 130, calories: 2600, sleep_hours: 8, wake: "6:30", bed: "10:30", gym_days: 3, goal: "Build the daily basics" },
  habits: [{ id: "wake", group: "Morning", text: "Up on time, no snooze" }, { id: "am", group: "Morning", text: "AM skincare + SPF" }, { id: "water", group: "Morning", text: "Glass of water" },
    { id: "protein", group: "Day", text: "Hit your protein" }, { id: "meals", group: "Day", text: "3 real meals" }, { id: "caf", group: "Day", text: "No caffeine after 12pm" }, { id: "move", group: "Day", text: "Train or walk 30 min" },
    { id: "phone", group: "Night", text: "Phone away 1 hour before bed" }, { id: "pm", group: "Night", text: "PM skincare" }, { id: "teeth", group: "Night", text: "Brush + floss" }, { id: "bed", group: "Night", text: "Lights out on time" }],
  schedule: [{ time: "6:30", text: "Wake up, water, skincare, SPF" }, { time: "7:00", text: "Breakfast with protein" }, { time: "12:00", text: "Lunch. Caffeine cutoff", flex: true }, { time: "5:30", text: "Train (3 days a week)", flex: true }, { time: "7:00", text: "Dinner" }, { time: "9:30", text: "Phone away, lights dim" }, { time: "10:00", text: "PM skincare, brush, floss" }, { time: "10:30", text: "Lights out" }],
  skincare: { am: ["Rinse or gentle cleanser", "Moisturizer", "SPF 30+"], pm: ["Gentle cleanser", "Moisturizer"], notes: "Keep it simple for 2 weeks before adding anything strong." },
  workouts: [{ name: "Workout A", exercises: [{ name: "Push-ups or bench press", sets: "3 × 8–12", why: "Chest and arms" }, { name: "Rows or pulldowns", sets: "3 × 8–12", why: "Back and posture" }, { name: "Squats", sets: "3 × 8–12", why: "Legs" }] },
    { name: "Workout B", exercises: [{ name: "Shoulder press", sets: "3 × 8–12", why: "Shoulders" }, { name: "Romanian deadlift", sets: "3 × 8–10", why: "Hamstrings" }, { name: "Plank", sets: "3 × 45 sec", why: "Core" }] }],
  workout_notes: "Alternate A and B, never two days in a row. Add a rep each session.",
  meals: { Breakfast: [{ name: "Eggs + toast", desc: "3 eggs, 2 toast, fruit", protein: 30, cal: 550, prep_min: 8, how: ["Scramble 3 eggs in a hot pan with a little butter", "Toast 2 slices while they cook", "Add a banana or any fruit"], buy: "No time: a breakfast sandwich and milk from any coffee shop or gas station" }], Lunch: [{ name: "Chicken rice bowl", desc: "Chicken, rice, veg", protein: 45, cal: 700, prep_min: 10, how: ["Microwave a pouch of rice (90 sec)", "Add pre-cooked chicken strips", "Throw in frozen veg, microwave 2 min, add sauce"], buy: "Grab it: Chipotle chicken bowl, double chicken" }], Dinner: [{ name: "Protein + carb + veg", desc: "Any lean protein, rice or potatoes, vegetables", protein: 40, cal: 750 }], Snacks: [{ name: "Greek yogurt", desc: "", protein: 15, cal: 150 }, { name: "PB sandwich", desc: "", protein: 15, cal: 450 }] },
  sections: [{ title: "Sleep", subtitle: "The main lever", bullets: ["Same wake time every day", "Phone out of the bedroom", "Cool, dark room"] }],
  shopping: [{ item: "SPF 30+ sunscreen", why: "Protects skin every day", price: "$15" }],
  timeline: [{ when: "Week 1", what: "Routine set up, sleep schedule locked in" }, { when: "Month 1", what: "Habits feel automatic" }, { when: "Month 3", what: "Visible changes in skin and build" }]
};

/* ---------- demo mode (?demo) for testing without a server ---------- */
function makeDemo() {
  const db = store.get("gu_demo_db", { profiles: [], days: [], weights: [], products: [], chat: [], checkins: [], ventures: [] }); db.ventures = db.ventures || [];
  const save = () => store.set("gu_demo_db", db);
  const user = { id: "demo-user", email: "demo@glowup.app" };
  function q(t) { let rows = () => db[t], f = [], ord = null, lim = null, single = 0, op = null, payload = null;
    const api = { select() { return api; }, eq(k, v) { f.push(r => r[k] === v || (k === "id" && t === "profiles" && r.id === v)); return api; }, gte(k, v) { f.push(r => r[k] >= v); return api; },
      order(k, o) { ord = [k, o && o.ascending === false ? -1 : 1]; return api; }, limit(n) { lim = n; return api; }, maybeSingle() { single = 1; return api; }, single() { single = 1; return api; },
      upsert(p) { op = "upsert"; payload = p; return api; }, insert(p) { op = "insert"; payload = p; return api; }, update(p) { op = "update"; payload = p; return api; }, delete() { op = "delete"; return api; },
      then(res) { let out;
        if (op === "upsert" || op === "insert") { (Array.isArray(payload) ? payload : [payload]).forEach(p => { const keyF = t === "profiles" ? r => r.id === p.id : t === "days" || t === "weights" ? r => r.day === p.day : () => false; const i = db[t].findIndex(keyF);
          const row = Object.assign({ id: p.id || Math.random().toString(36).slice(2), created_at: new Date().toISOString() }, p); if (i >= 0) db[t][i] = Object.assign(db[t][i], row); else db[t].push(row); }); save(); out = { data: null, error: null }; }
        else if (op === "update") { db[t].filter(r => f.every(g => g(r))).forEach(r => Object.assign(r, payload)); save(); out = { data: null, error: null }; }
        else if (op === "delete") { db[t] = db[t].filter(r => !f.every(g => g(r))); save(); out = { data: null, error: null }; }
        else { let r = rows().filter(x => f.every(g => g(x))); if (ord) r = r.slice().sort((a, b) => (a[ord[0]] > b[ord[0]] ? 1 : -1) * ord[1]); if (lim) r = r.slice(0, lim); out = { data: single ? (r[0] || null) : r, error: null }; }
        return Promise.resolve(out).then(res); } };
    return api; }
  return { from: q, auth: { getSession: async () => ({ data: { session: store.get("gu_demo_in", 0) ? { user } : null } }), signInWithPassword: async () => { await wait(700); store.set("gu_demo_in", 1); return { data: { user }, error: null }; }, signUp: async () => { await wait(700); store.set("gu_demo_in", 1); return { data: { user, session: { user } }, error: null }; }, signOut: async () => { store.set("gu_demo_in", 0); }, updateUser: async () => ({ error: null }), resetPasswordForEmail: async () => ({ error: null }), onAuthStateChange() {} }, storage: { from: () => ({ upload: async () => ({ error: null }) }) }, _db: db, _save: save };
}
async function demoAI(action, p) { const db = store.get("gu_demo_db", {}); db.ventures = db.ventures || []; const save = () => store.set("gu_demo_db", db); await wait(1200);
  if (action === "plan") { const pl = Object.assign({}, FALLBACK, { summary: "Demo plan for " + (p.answers.name || "you") + "." }); sb.from("profiles").upsert({ id: U.id, name: p.answers.name, answers: p.answers, plan: pl }); return { plan: pl }; }
  if (action === "scan") { const row = { id: Math.random().toString(36).slice(2), status: "Want", data: { name: "Azelaic Acid 10%", brand: "The Ordinary", category: "Skincare", verdict: "Buy", score: 9, why: "Fades dark marks and calms breakouts.", howTo: "AM after toner.", watch: "Can tingle at first.", price: "$15" } }; sb.from("products").insert(row); return { product: row }; }
  if (action === "sleep") return { sleep: { wake: "6:30 AM", bed: "10:30 PM", sleep_hours: 8, why: "Demo: fits a 9am start with time for your morning routine.", tips: ["Same wake time daily", "Phone out of reach", "Light right after waking"] } };
  if (action === "business" && p.mode === "ideas") return { ideas: [{ name: "Mobile car detailing", pitch: "Clean cars at people's homes on weekends.", cost: "$80", time: "8 h/week", earn: "$200–600", why: "Low cost, you can start this Saturday." }, { name: "Short-form video editing", pitch: "Edit reels for local businesses.", cost: "$0", time: "6 h/week", earn: "$150–500", why: "Uses a free app and your phone." }] };
  if (action === "business") { const v = { id: "v" + Date.now(), done: [], data: { name: "Demo Detailing Co.", pitch: "Weekend car detailing at customers' homes.", customer: "Busy car owners nearby", offer: "Interior + exterior detail, $60", startup_cost: "$80", time_per_week: "8 hours", first_money: "Detail 2 neighbors' cars this weekend at a launch price.", steps: [{ title: "Buy basic supplies", detail: "Soap, microfiber, vacuum." }, { title: "Post before/after", detail: "On IG and Nextdoor." }], week1: ["Buy supplies", "Do a free detail on a friend's car", "Post photos"], tools: ["Canva", "Google Forms"], risks: ["Weather"], metrics: ["Cars per week"] } }; db.ventures.unshift(v); save(); return { venture: v }; }
  if (action === "coach") return { reply: "Demo reply: keep your wake time fixed, even on weekends. That one change fixes most sleep problems." };
  if (action === "checkin") return { checkin: { id: "c" + Date.now(), day: today, lb: p.lb, feedback: "Demo feedback: weight is moving the right way. This week: hit protein 6 of 7 days, lights out by 10, and keep SPF daily." } };
}

boot();
})();
