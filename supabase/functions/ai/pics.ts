// Turns an uploaded sticker into one picture the AI can check. A GIF becomes a grid of its most different frames,
// so one bad frame hidden in the middle still gets seen.
// deno-lint-ignore-file no-explicit-any
export type Pic = { ext: string; type: string; w: number; h: number; moving: boolean };
const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
export function sniff(b: Uint8Array): Pic | string {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 40) return "That file is empty.";
  if (/^GIF8[79]a$/.test(ascii(b, 0, 6))) return { ext: "gif", type: "image/gif", w: dv.getUint16(6, true), h: dv.getUint16(8, true), moving: true };
  if (b[0] === 0x89 && ascii(b, 1, 3) === "PNG") {
    if (ascii(b, 0, Math.min(b.length, 4096)).includes("acTL")) return "Moving PNGs don't work here. Use a GIF.";
    return { ext: "png", type: "image/png", w: dv.getUint32(16), h: dv.getUint32(20), moving: false };
  }
  if (b[0] === 0xff && b[1] === 0xd8) return { ext: "jpg", type: "image/jpeg", w: 0, h: 0, moving: false };
  return "Use a GIF, PNG or JPG.";
}
export function sheet(bytes: Uint8Array, GifReader: any, jpeg: any): Uint8Array | string {
  let r: any; try { r = new GifReader(bytes); } catch { return "That GIF looks broken. Try another one."; }
  const W = r.width, H = r.height, n = r.numFrames();
  if (!n) return "That GIF looks broken. Try another one.";
  if (W > 800 || H > 800 || n > 150 || W * H * n > 30_000_000) return "That GIF is too big. Keep it short and under 480 pixels wide.";
  const TW = 224, k = Math.min(TW / W, TW / H), tw = Math.max(1, Math.round(W * k)), th = Math.max(1, Math.round(H * k));
  const px = new Uint8Array(W * H * 4), thumbs: Uint8Array[] = []; let hold: Uint8Array | null = null, last: any = null;
  for (let i = 0; i < n; i++) {
    const f = r.frameInfo(i);
    if (last) { // clean up after the frame before, the way a browser does
      if (last.disposal === 2) for (let y = last.y; y < Math.min(H, last.y + last.height); y++) px.fill(0, (y * W + last.x) * 4, (y * W + Math.min(W, last.x + last.width)) * 4);
      else if (last.disposal === 3 && hold) px.set(hold);
    }
    if (f.disposal === 3) hold = px.slice();
    try { r.decodeAndBlitFrameRGBA(i, px); } catch { return "That GIF looks broken. Try another one."; }
    last = f;
    const t = new Uint8Array(tw * th * 3);
    for (let y = 0; y < th; y++) { const sy = Math.min(H - 1, ((y + .5) / k) | 0) * W; for (let x = 0; x < tw; x++) { const s = (sy + Math.min(W - 1, ((x + .5) / k) | 0)) * 4, d = (y * tw + x) * 3, a = px[s + 3]; t[d] = a ? px[s] : 128; t[d + 1] = a ? px[s + 1] : 128; t[d + 2] = a ? px[s + 2] : 128; } }
    thumbs.push(t);
  }
  // pick the frames that look least like the ones already picked
  const dist = (a: Uint8Array, b: Uint8Array) => { let s = 0; const st = Math.max(3, Math.floor(a.length / 1500 / 3) * 3); for (let i = 0; i < a.length; i += st) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]); return s; };
  const pick = [0], near = thumbs.map((t) => dist(t, thumbs[0]));
  while (pick.length < Math.min(12, n)) { let b = 0; near.forEach((v, i) => { if (v > near[b]) b = i; }); if (!near[b]) break; pick.push(b); thumbs.forEach((t, i) => { near[i] = Math.min(near[i], dist(t, thumbs[b])); }); }
  pick.sort((a, b) => a - b);
  const cols = Math.min(4, pick.length), rows = Math.ceil(pick.length / cols), SW = cols * (tw + 4), SH = rows * (th + 4), out = new Uint8Array(SW * SH * 4).fill(255);
  pick.forEach((p, i) => { const ox = (i % cols) * (tw + 4) + 2, oy = Math.floor(i / cols) * (th + 4) + 2, t = thumbs[p];
    for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) { const d = ((oy + y) * SW + ox + x) * 4, s = (y * tw + x) * 3; out[d] = t[s]; out[d + 1] = t[s + 1]; out[d + 2] = t[s + 2]; } });
  return new Uint8Array(jpeg.encode({ data: out, width: SW, height: SH }, 82).data);
}
// KLIPY answers in Tenor's format: keep only what the app needs, and only addresses on their own site
export function gifList(j: any) {
  const ok = (u: unknown) => typeof u === "string" && u.length < 480 && /^https:\/\/([a-z0-9-]+\.)*klipy\.(com|co)\/[A-Za-z0-9._~/%?=&+-]+$/.test(u) ? u : null;
  const L = (Array.isArray(j?.results) ? j.results : []).map((x: any) => {
    const m = x?.media_formats ?? {}, get = (...ks: string[]) => { for (const k of ks) { const f = m[k]; if (f && ok(f.url)) return f; } return null; };
    const small = get("tinygif", "nanogif", "tinygif_transparent", "mediumgif", "gif", "tinywebp_transparent", "webp"), big = get("mediumgif", "gif", "tinygif", "gif_transparent", "tinygif_transparent", "webp");
    if (!small || !big) return null; const d = Array.isArray(small.dims) ? small.dims : [];
    return { s: small.url, b: big.url, w: +d[0] || 1, h: +d[1] || 1, t: String(x.content_description ?? x.title ?? "").slice(0, 80) };
  }).filter(Boolean);
  return { items: L, next: String(j?.next ?? "").slice(0, 60) };
}
