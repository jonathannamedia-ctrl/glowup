// Puts the web app into www/ for the iPhone build: same files, plus the native bridge, minus the web-only parts.
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
const R = new URL("..", import.meta.url).pathname, O = new URL("./www/", import.meta.url).pathname;
rmSync(O, { recursive: true, force: true }); mkdirSync(O);
for (const f of ["index.html", "app.js", "config.js", "version.txt", "icon-192.png", "icon-512.png", "apple-touch-icon.png", "fonts", "icons", "vendor", "music"]) cpSync(R + f, O + f, { recursive: true });
await build({ entryPoints: [new URL("./native.js", import.meta.url).pathname], bundle: true, minify: true, format: "iife", target: "safari16", outfile: O + "native.js" });
cpSync(new URL("./node_modules/@supabase/supabase-js/dist/umd/supabase.js", import.meta.url).pathname, O + "vendor/supabase.js");
cpSync(new URL("./node_modules/qrcode-generator/qrcode.js", import.meta.url).pathname, O + "vendor/qrcode.js");
let h = readFileSync(O + "index.html", "utf8"), n = 0;
const sub = (a, b) => { if (!h.includes(a)) throw new Error("index.html changed, can't find: " + a); h = h.replace(a, b); n++; };
sub('<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js"></script>', '<script src="native.js"></script><script src="vendor/supabase.js"></script>');
sub('<link rel="manifest" id="lnkMan" href="manifest.json">', "");
sub('href="site/privacy.html"', 'href="https://jonathannamedia-ctrl.github.io/glowup/site/privacy.html"');
writeFileSync(O + "index.html", h);
let a = readFileSync(O + "app.js", "utf8"); const q = "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js"; if (!a.includes(q)) throw new Error("app.js: qr link moved");
writeFileSync(O + "app.js", a.replace(q, "vendor/qrcode.js"));
console.log("www ready,", n, "changes");
