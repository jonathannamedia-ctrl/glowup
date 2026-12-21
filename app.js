/* Glow Up app. Multi-user: Supabase auth + database, AI through the "ai" edge function. */
(() => {
"use strict";
const $ = id => document.getElementById(id);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const RM = matchMedia("(prefers-reduced-motion:reduce)").matches;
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
let U = null, P = null, D = {}, W = [], PR = [], CH = [], CI = [];
const habits = () => (P && P.plan && Array.isArray(P.plan.habits) && P.plan.habits.length ? P.plan.habits : FALLBACK.habits);
const plan = () => (P && P.plan) || FALLBACK;
const cacheKey = () => "gu_c_" + (U ? U.id : "x");
function cache() { store.set(cacheKey(), { P, D, W, PR, CH: CH.slice(-40), CI }); }

async function loadAll() {
  const c = store.get(cacheKey(), null);
  if (c) ({ P = null, D = {}, W = [], PR = [], CH = [], CI = [] } = c);
  const since = shift(today, -200);
  const [p, d, w, pr, ch, ci] = await Promise.all([
    sb.from("profiles").select("*").eq("id", U.id).maybeSingle(),
    sb.from("days").select("day,data").gte("day", since),
    sb.from("weights").select("day,lb").order("day"),
    sb.from("products").select("*").order("created_at", { ascending: false }),
    sb.from("chat").select("id,role,content").order("id", { ascending: false }).limit(60),
    sb.from("checkins").select("*").order("created_at", { ascending: false }).limit(30),
  ]);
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

/* ---------- screens ---------- */
const SCREENS = ["authScreen", "obScreen", "buildScreen", "appScreen"];
function show(id) { SCREENS.forEach(s => { $(s).hidden = s !== id; }); $("tabbar").hidden = id !== "appScreen"; $("composer").hidden = true; window.scrollTo(0, 0); if (id === "appScreen") route(); }

/* ---------- splash ---------- */
let seen = false; try { seen = !!sessionStorage.getItem("gu_spl"); sessionStorage.setItem("gu_spl", "1"); } catch (e) {}
async function splash() {
  const sp = $("splash");
  if (seen) { sp.remove(); return; }
  $("spT").innerHTML = "GLOW UP".split("").map((c, k) => `<span style="animation-delay:${(0.7 + k * 0.055).toFixed(3)}s">${c === " " ? "&nbsp;" : c}</span>`).join("");
  try { await Promise.race([Promise.all([document.fonts ? document.fonts.ready : 0, upd]), wait(1200)]); } catch (e) {}
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  sp.classList.add("go");
  await wait(RM ? 400 : 1950);
  sp.classList.add("out");
  await wait(RM ? 150 : 450);
  sp.remove();
}

/* ---------- boot ---------- */
async function boot() {
  const splashDone = splash();
  let next;
  try {
    if (TH && !DEMO) {
      const { data: vd, error: ve } = await sb.auth.verifyOtp({ token_hash: TH, type: TT || "recovery" });
      history.replaceState(null, "", location.pathname);
      if (ve) { await splashDone; showLogin(); document.body.classList.remove("booting"); toast("That link expired or was already used. Tap Forgot password to get a fresh one.", 1); return; }
    }
    const { data: { session } } = await sb.auth.getSession();
    if (location.hash.includes("access_token") || location.hash.includes("error")) history.replaceState(null, "", location.pathname + location.search);
    if (session && (AUTHTYPE === "invite" || AUTHTYPE === "recovery")) { U = session.user; next = () => showSetPass(); }
    else if (!session) next = () => showLogin();
    else { U = session.user; await loadAll(); next = () => enter(); }
  } catch (e) { next = () => { showLogin(); toast("Couldn't reach the server. Check your connection.", 1); }; }
  await splashDone;
  next();
  document.body.classList.remove("booting");
}
function enter() { if (!P || !P.plan) startOnboarding(P && P.answers); else { show("appScreen"); drawAll(); } }

/* ---------- auth ---------- */
function showLogin() { $("authLogin").hidden = false; $("authSet").hidden = true; show("authScreen"); }
function showSetPass() { $("authLogin").hidden = true; $("authSet").hidden = false; show("authScreen"); }
let SIGNUP = false;
function setMode(up) { SIGNUP = up; $("authTitle").textContent = up ? "Start your glow up." : "Lock in."; $("authSub").textContent = up ? "Make an account. Your plan is built from your answers." : "Sign in to your plan.";
  $("liBtn").textContent = up ? "Create account" : "Sign in"; $("liPass").autocomplete = up ? "new-password" : "current-password"; $("liPass").minLength = up ? 8 : 0;
  $("forgotBtn").hidden = up; $("modeBtn").innerHTML = up ? "Have an account? <b>Sign in</b>" : "New here? <b>Create an account</b>"; }
$("modeBtn").addEventListener("click", () => setMode(!SIGNUP));
$("loginForm").addEventListener("submit", async e => { e.preventDefault(); const b = $("liBtn"); b.disabled = true; b.textContent = SIGNUP ? "Creating…" : "Signing in…";
  const creds = { email: $("liEmail").value.trim(), password: $("liPass").value };
  const { data, error } = SIGNUP ? await sb.auth.signUp(creds) : await sb.auth.signInWithPassword(creds);
  b.disabled = false; b.textContent = SIGNUP ? "Create account" : "Sign in";
  if (error) { toast(/invalid login/i.test(error.message) ? "Wrong email or password." : /already registered|already exists/i.test(error.message) ? "That email already has an account. Sign in instead." : error.message, 1); return; }
  if (SIGNUP && !data.session) { toast("Check your email to confirm your account, then sign in."); setMode(false); return; }
  if (SIGNUP) setMode(false);
  U = data.user; $("liPass").value = ""; try { await loadAll(); } catch (err) { toast("Signed in, but couldn't load your data.", 1); } enter(); });
$("forgotBtn").addEventListener("click", async () => { const em = $("liEmail").value.trim(); if (!em) { toast("Type your email above first, then tap Forgot password."); $("liEmail").focus(); return; }
  const b = $("forgotBtn"); b.disabled = true; b.textContent = "Sending…";
  const { error } = await sb.auth.resetPasswordForEmail(em, { redirectTo: location.origin + location.pathname });
  b.disabled = false; b.textContent = "Forgot password?";
  if (error) toast(/rate|limit|seconds/i.test(error.message) ? "Too many emails sent. Wait a bit and try again." : error.message, 1);
  else toast("If that email has an account, a reset link is on the way. Check spam too."); });
$("setForm").addEventListener("submit", async e => { e.preventDefault();
  const { error } = await sb.auth.updateUser({ password: $("spPass").value });
  if (error) { toast(error.message, 1); return; }
  $("spPass").value = ""; toast("Password saved."); try { await loadAll(); } catch (err) {} enter(); });
if (!DEMO) sb.auth.onAuthStateChange((ev, s) => { if (ev === "PASSWORD_RECOVERY") { U = s && s.user; showSetPass(); } if (ev === "SIGNED_OUT") { U = null; showLogin(); } });

/* ---------- onboarding ---------- */
const GOALS = ["Build muscle", "Lose fat", "Clear skin", "Fade dark marks", "Fix my sleep", "Fix under-eyes", "Better hair", "Better style", "Whiter teeth", "Better posture", "More confidence"];
const STEPS = [
  { t: "What should we call you?", s: "Your plan is built only for you.", f: [{ k: "name", type: "text", ph: "First name", req: 1 }] },
  { t: "The basics", s: "So the plan fits your body.", f: [{ k: "age", type: "number", label: "Age", req: 1 }, { k: "height", type: "text", label: "Height", ph: "5'10\"" }, { k: "weight", type: "number", label: "Weight (lb)" }, { k: "sex", type: "choice", label: "Sex", o: ["Male", "Female", "Prefer not to say"] }] },
  { t: "What do you want to change?", s: "Pick everything that matters to you.", f: [{ k: "goals", type: "multi", o: GOALS, req: 1 }] },
  { t: "Your day", s: "Your schedule gets built around this.", f: [{ k: "wake", type: "time", label: "Wake-up time you want" }, { k: "bed", type: "time", label: "Bedtime you want" }, { k: "schedule", type: "textarea", label: "Work, school, anything fixed", ph: "e.g. job shifts are random, classes Mon/Wed, I'm busy 6:30–9am" }] },
  { t: "Training", f: [{ k: "train_where", type: "choice", label: "Where can you train?", o: ["Gym", "Home only", "Not training yet"] }, { k: "train_days", type: "choice", label: "Days per week", o: ["2", "3", "4", "5"] }, { k: "train_level", type: "choice", label: "Experience", o: ["New", "Some", "Experienced"] }] },
  { t: "Food", f: [{ k: "cooking", type: "multi", label: "How you eat", o: ["I cook", "Family cooks", "Eat out a lot"] }, { k: "budget", type: "number", label: "Food budget per week ($)" }, { k: "appetite", type: "choice", label: "Appetite", o: ["Small", "Normal", "Big"] }, { k: "avoid", type: "text", label: "Foods you won't eat", ph: "e.g. tuna, pork, none" }] },
  { t: "Skin", f: [{ k: "skin_type", type: "choice", label: "Skin type", o: ["Oily", "Dry", "Combination", "Normal", "Not sure"] }, { k: "skin", type: "multi", label: "Concerns", o: ["Acne", "Dark marks", "Scars / texture", "Redness", "Under-eye circles", "Puffy eyes", "Dryness", "None"] }, { k: "products", type: "textarea", label: "Products you already use", ph: "e.g. CeraVe cleanser, Beauty of Joseon SPF" }] },
  { t: "Habits", s: "Be honest. This shapes your plan, nobody else sees it.", f: [{ k: "habits", type: "multi", o: ["Caffeine after noon", "Phone in bed", "Soda / sweets", "Late-night snacks", "Vape / nicotine", "Staying up late", "None of these"] }] },
  { t: "Hair & style", f: [{ k: "hair", type: "choice", label: "Hair type", o: ["Straight", "Wavy", "Curly", "Coily", "Short / buzzed"] }, { k: "extras", type: "multi", label: "Also help me with", o: ["Teeth", "Scent", "Posture", "Wardrobe", "Looking good on camera"] }, { k: "notes", type: "textarea", label: "Anything else?", ph: "Optional" }] },
];
let ob = { i: 0, a: {}, dir: 1 };
function startOnboarding(prev) { ob = { i: 0, a: Object.assign({}, prev || {}), dir: 1 }; show("obScreen"); drawStep(); }
function drawStep() {
  const st = STEPS[ob.i], a = ob.a;
  $("obBar").style.width = ((ob.i + 1) / STEPS.length * 100) + "%";
  $("obCount").textContent = (ob.i + 1) + "/" + STEPS.length;
  $("obBack").style.visibility = ob.i ? "visible" : (P && P.plan ? "visible" : "hidden");
  $("obNext").textContent = ob.i === STEPS.length - 1 ? "Build my plan" : "Continue";
  const fld = f => {
    const lab = f.label ? `<span>${esc(f.label)}</span>` : "";
    if (f.type === "choice" || f.type === "multi") return `<div class="field">${lab}<div class="opts" data-k="${f.k}" data-type="${f.type}">${f.o.map(o => { const on = f.type === "multi" ? (a[f.k] || []).includes(o) : a[f.k] === o; return `<button type="button" class="opt${on ? " on" : ""}" data-v="${esc(o)}" aria-pressed="${on}">${esc(o)}</button>`; }).join("")}</div></div>`;
    if (f.type === "textarea") return `<label class="field">${lab}<textarea data-k="${f.k}" placeholder="${esc(f.ph || "")}">${esc(a[f.k] || "")}</textarea></label>`;
    return `<label class="field">${lab}<input data-k="${f.k}" type="${f.type === "number" ? "number" : f.type === "time" ? "time" : "text"}" ${f.type === "number" ? 'inputmode="decimal"' : ""} placeholder="${esc(f.ph || "")}" value="${esc(a[f.k] || "")}"></label>`;
  };
  const el = $("obStep");
  el.innerHTML = `<div class="ob-step ${ob.dir > 0 ? "enter" : "back"}"><h1>${esc(st.t)}</h1>${st.s ? `<p class="mute">${esc(st.s)}</p>` : ""}${st.f.map(fld).join("")}</div>`;
}
$("obStep").addEventListener("click", e => { const b = e.target.closest(".opt"); if (!b) return; const box = b.parentElement, k = box.dataset.k, v = b.dataset.v;
  if (box.dataset.type === "multi") { let arr = ob.a[k] || []; arr = arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v];
    if (v.startsWith("None")) arr = arr.includes(v) ? [v] : []; else arr = arr.filter(x => !x.startsWith("None")); ob.a[k] = arr; }
  else ob.a[k] = v;
  box.querySelectorAll(".opt").forEach(o => { const on = box.dataset.type === "multi" ? (ob.a[k] || []).includes(o.dataset.v) : ob.a[k] === o.dataset.v; o.classList.toggle("on", on); o.setAttribute("aria-pressed", on); }); });
function readStep() { $("obStep").querySelectorAll("[data-k]").forEach(el => { if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") ob.a[el.dataset.k] = el.value.trim(); }); }
$("obNext").addEventListener("click", () => { readStep(); const st = STEPS[ob.i];
  const miss = st.f.find(f => f.req && (!ob.a[f.k] || (Array.isArray(ob.a[f.k]) && !ob.a[f.k].length)));
  if (miss) { toast(miss.type === "multi" ? "Pick at least one." : "Fill this in to continue."); return; }
  if (ob.i < STEPS.length - 1) { ob.i++; ob.dir = 1; drawStep(); window.scrollTo(0, 0); } else buildPlan(); });
$("obBack").addEventListener("click", () => { readStep(); if (ob.i) { ob.i--; ob.dir = -1; drawStep(); } else if (P && P.plan) { show("appScreen"); drawAll(); } });

const BUILD_MSGS = ["Reading your answers…", "Planning your sleep…", "Building your training…", "Picking your meals…", "Choosing your skincare…", "Putting it together…"];
async function buildPlan() {
  show("buildScreen"); let m = 0; $("buildMsg").textContent = BUILD_MSGS[0];
  const iv = setInterval(() => { m = Math.min(m + 1, BUILD_MSGS.length - 1); const el = $("buildMsg"); el.style.opacity = 0; setTimeout(() => { el.textContent = BUILD_MSGS[m]; el.style.opacity = 1; }, 250); }, 3500);
  try { const r = await ai("plan", { answers: ob.a }); P = Object.assign({}, P, { id: U.id, name: ob.a.name, answers: ob.a, plan: r.plan }); }
  catch (e) {
    toast("AI couldn't build your plan (" + e.message + "). Using a starter plan; try Rebuild later.", 1);
    P = Object.assign({}, P, { id: U.id, name: ob.a.name, answers: ob.a, plan: FALLBACK });
    await sb.from("profiles").upsert({ id: U.id, name: ob.a.name, answers: ob.a, plan: FALLBACK, updated_at: new Date().toISOString() });
  }
  clearInterval(iv); cache(); show("appScreen"); drawAll(); confetti();
}

/* ---------- routing ---------- */
const VIEWS = ["today", "plan", "coach", "products", "progress"];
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
  $("tipB").textContent = t.bed ? "Lights out " + t.bed : "–";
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
  if (p.workouts && p.workouts.length) h += ACC("Training", ((p.targets || {}).gym_days || 3) + " days a week", p.workouts.map(w => S(w.name, (w.exercises || []).map(x => `<div class="ex"><b>${esc(x.name)}</b><span>${esc(x.sets)}</span><small>${esc(x.why)}</small></div>`).join(""))).join("") + (p.workout_notes ? `<p class="mute small">${esc(p.workout_notes)}</p>` : ""));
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
    return `<button type="button" class="meal${picks.includes(id) ? " on" : ""}" data-id="${esc(id)}"><b>${esc(x.name)}</b><span class="m">${esc(x.protein)} g<br>${esc(x.cal)} cal</span>${x.desc ? `<small>${esc(x.desc)}</small>` : ""}</button>`; }).join("") + "</div>").join("");
  totals();
}
function totals() { const m = plan().meals || {}, picks = (D[today] && D[today].meals) || [], t = plan().targets || {}; let Pp = 0, C = 0;
  picks.forEach(id => { const [k, i] = id.split("|"), x = (m[k] || [])[+i]; if (x) { Pp += +x.protein || 0; C += +x.cal || 0; } });
  const tp = +t.protein_g || 140, tc = +t.calories || 2500;
  $("pLbl").textContent = "Protein · " + tp + " g"; $("cLbl").textContent = "Calories · " + tc.toLocaleString();
  $("tP").textContent = Pp + " g"; $("tC").textContent = C.toLocaleString();
  $("bP").style.width = Math.min(100, Pp / tp * 100) + "%"; $("bC").style.width = Math.min(100, C / tc * 100) + "%"; }
$("menu").addEventListener("click", e => { const b = e.target.closest(".meal"); if (!b) return; const r = D[today] = D[today] || {}; let p = r.meals || []; const id = b.dataset.id;
  p = p.includes(id) ? p.filter(x => x !== id) : [...p, id]; r.meals = p; b.classList.toggle("on", p.includes(id)); saveDay(today); totals(); });
$("mReset").addEventListener("click", () => { const r = D[today] = D[today] || {}; r.meals = []; saveDay(today); drawMenu(); });

/* ---------- coach ---------- */
const SUGG = ["What should I eat before the gym?", "Why are my under-eyes dark?", "Check my routine", "How do I fix my posture?"];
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
  if (e.target.id === "signout") { closeSheet(); await sb.auth.signOut(); try { localStorage.removeItem(cacheKey()); } catch (er) {} U = null; P = null; D = {}; W = []; PR = []; CH = []; CI = []; showLogin(); } });

function drawAll() { today = dkey(nowDay()); sel = today; drawHead(); drawList(); drawRing(true); drawNow(); drawPlan(); drawThread(); drawProducts(); drawCI(); drawW();
  $("timeline").innerHTML = (plan().timeline || []).map(r => `<div class="row"><b>${esc(r.when)}</b><span>${esc(r.what)}</span></div>`).join(""); }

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
  meals: { Breakfast: [{ name: "Eggs + toast", desc: "3 eggs, 2 toast, fruit", protein: 30, cal: 550 }], Lunch: [{ name: "Chicken rice bowl", desc: "Chicken, rice, veg", protein: 45, cal: 700 }], Dinner: [{ name: "Protein + carb + veg", desc: "Any lean protein, rice or potatoes, vegetables", protein: 40, cal: 750 }], Snacks: [{ name: "Greek yogurt", desc: "", protein: 15, cal: 150 }, { name: "PB sandwich", desc: "", protein: 15, cal: 450 }] },
  sections: [{ title: "Sleep", subtitle: "The main lever", bullets: ["Same wake time every day", "Phone out of the bedroom", "Cool, dark room"] }],
  shopping: [{ item: "SPF 30+ sunscreen", why: "Protects skin every day", price: "$15" }],
  timeline: [{ when: "Week 1", what: "Routine set up, sleep schedule locked in" }, { when: "Month 1", what: "Habits feel automatic" }, { when: "Month 3", what: "Visible changes in skin and build" }]
};

/* ---------- demo mode (?demo) for testing without a server ---------- */
function makeDemo() {
  const db = store.get("gu_demo_db", { profiles: [], days: [], weights: [], products: [], chat: [], checkins: [] });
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
  return { from: q, auth: { getSession: async () => ({ data: { session: { user } } }), signInWithPassword: async () => ({ data: { user }, error: null }), signUp: async () => ({ data: { user, session: { user } }, error: null }), signOut: async () => {}, updateUser: async () => ({ error: null }), resetPasswordForEmail: async () => ({ error: null }), onAuthStateChange() {} }, storage: { from: () => ({ upload: async () => ({ error: null }) }) }, _db: db, _save: save };
}
async function demoAI(action, p) { await wait(1200);
  if (action === "plan") { const pl = Object.assign({}, FALLBACK, { summary: "Demo plan for " + (p.answers.name || "you") + "." }); sb.from("profiles").upsert({ id: U.id, name: p.answers.name, answers: p.answers, plan: pl }); return { plan: pl }; }
  if (action === "scan") { const row = { id: Math.random().toString(36).slice(2), status: "Want", data: { name: "Azelaic Acid 10%", brand: "The Ordinary", category: "Skincare", verdict: "Buy", score: 9, why: "Fades dark marks and calms breakouts.", howTo: "AM after toner.", watch: "Can tingle at first.", price: "$15" } }; sb.from("products").insert(row); return { product: row }; }
  if (action === "coach") return { reply: "Demo reply: keep your wake time fixed, even on weekends. That one change fixes most sleep problems." };
  if (action === "checkin") return { checkin: { id: "c" + Date.now(), day: today, lb: p.lb, feedback: "Demo feedback: weight is moving the right way. This week: hit protein 6 of 7 days, lights out by 10, and keep SPF daily." } };
}

boot();
})();
