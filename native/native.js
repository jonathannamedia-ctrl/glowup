/* The iPhone app's side of things. Loaded before app.js, which looks for window.WK. */
import { registerPlugin } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Haptics } from "@capacitor/haptics";
import { PushNotifications } from "@capacitor/push-notifications";
import { Share } from "@capacitor/share";
import { SplashScreen } from "@capacitor/splash-screen";
import { StatusBar, Style } from "@capacitor/status-bar";
const P = registerPlugin("Wakora"), quiet = p => Promise.resolve(p).catch(() => {});

const WK = window.WK = { web: "https://jonathannamedia-ctrl.github.io/glowup/", push: "default", loc: "ask", faceOk: false, token: null, icon: "" };
WK.haptic = k => quiet(k === "ok" ? Haptics.notification({ type: "SUCCESS" }) : k === "err" ? Haptics.notification({ type: "ERROR" }) : Haptics.impact({ style: "LIGHT" }));
WK.info = async () => { const i = await quiet(P.info()); if (i) { WK.loc = i.loc; WK.faceOk = i.face; WK.icon = i.icon; if (i.battery >= 0) WK.bat = { level: i.battery, charging: i.charging }; } return i; };
WK.face = () => P.face().then(r => !!r.ok, () => false);
WK.setIcon = n => P.icon({ name: n });
WK.settings = () => quiet(P.settings());
WK.locAsk = always => P.ask({ always: !!always }).then(r => WK.loc = r.loc);
WK.locStart = o => quiet(P.start(o));
WK.locStop = () => quiet(P.stop());
WK.fences = list => quiet(P.fences({ list }));

/* notifications from Apple */
const st = s => s === "granted" ? "granted" : s === "denied" ? "denied" : "default";
let tokOk; const tok = new Promise(ok => tokOk = ok);
PushNotifications.addListener("registration", t => { WK.token = t.value; tokOk(t.value); });
PushNotifications.addListener("registrationError", () => tokOk(null));
PushNotifications.addListener("pushNotificationActionPerformed", a => { const u = (a.notification.data || {}).url; if (u) { WK.opened = u; window.dispatchEvent(new CustomEvent("wk-open", { detail: u })); } });
WK.pushGet = async () => { await quiet(PushNotifications.register()); return Promise.race([tok, new Promise(ok => setTimeout(() => ok(null), 12000))]); };
WK.pushAsk = async () => { WK.push = st((await PushNotifications.requestPermissions()).receive); return WK.push; };
WK.pushClear = () => quiet(PushNotifications.removeAllDeliveredNotifications());
WK.ready = Promise.all([PushNotifications.checkPermissions().then(r => WK.push = st(r.receive)).catch(() => {}), WK.info()]);
App.addListener("resume", () => { quiet(PushNotifications.checkPermissions().then(r => WK.push = st(r.receive))); WK.info(); });

/* location through the app, so iOS asks once instead of twice */
const W = new Map(); let wn = 0, last = null;
const pos = f => ({ coords: { latitude: f.latitude, longitude: f.longitude, accuracy: f.accuracy, speed: f.speed >= 0 ? f.speed : null, heading: f.heading >= 0 ? f.heading : null, altitude: null, altitudeAccuracy: null }, timestamp: f.t });
const err = c => ({ code: c, message: "", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
const want = () => quiet(P.watch({ on: W.size > 0 && document.visibilityState === "visible" }));
P.addListener("fix", f => { last = f; [...W.values()].forEach(w => w.ok(pos(f))); });
P.addListener("nofix", e => { [...W.values()].forEach(w => w.no && w.no(err(e.code))); });
document.addEventListener("visibilitychange", want);
const add = async (id, ok, no) => { W.set(id, { ok, no }); if (WK.loc === "ask") await WK.locAsk(false); if (WK.loc === "no") { if (W.delete(id) && no) no(err(1)); return; } want(); };
const geo = {
  watchPosition(ok, no) { const id = ++wn; add(id, ok, no); return id; },
  clearWatch(id) { W.delete(id); want(); },
  getCurrentPosition(ok, no, o = {}) { if (last && Date.now() - last.t < (o.maximumAge || 0)) { ok(pos(last)); return; } const id = ++wn, end = f => x => { clearTimeout(t); if (W.delete(id)) { want(); f && f(x); } }; const t = setTimeout(() => end(no)(err(3)), Math.max(o.timeout || 20000, 20000)); add(id, end(ok), end(no)); }
};
Object.defineProperty(navigator, "geolocation", { value: geo, configurable: true });
Object.defineProperty(navigator, "standalone", { value: true, configurable: true });

/* the page is the app: no pinch zoom, white status bar text, splash off once it's drawn */
quiet(StatusBar.setStyle({ style: Style.Dark }));
document.documentElement.classList.add("wk");
const off = () => requestAnimationFrame(() => requestAnimationFrame(() => quiet(SplashScreen.hide({ fadeOutDuration: 150 }))));
document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", off) : off();
setTimeout(off, 4000);
if (!navigator.share) navigator.share = d => Share.share({ title: d.title, text: d.text, url: d.url });
