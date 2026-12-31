/* Finds an eye in a small picture (OpenCV Haar cascade and an iris rule) and enhances views of it. */
/* What is cropped around the iris, which is always about 12 mm wide. iris: width of the iris as a share of the crop [least, best, most; least and most are for photos from the gallery], ratio: height / width of the crop.
   eye: from lid to lid; ant: cornea with the white beside it. Used by the camera (which crops and never zooms) and by photos from the gallery. */
const EYE_FRAME = {
  eye:{ title:'Eye photo', iris:[0.21, 0.29, 0.38], ratio:0.70, tip:'Put one open eye inside the circle. Start about 20 cm away, then come as near as the picture stays sharp. The app cuts out the eye, lid to lid.' },
  ant:{ title:'Anterior segment photo', iris:[0.22, 0.44, 0.64], ratio:0.85, tip:'Put the wide open eye inside the circle. Start about 20 cm away, then come as near as the picture stays sharp. The app cuts out the front of the eye.' }
};
/* Limits for a good picture: mean brightness of the frame (0-255), share of burnt-out pixels, sharpness (see eyeLook); hits: how often the detector must agree; green: weight of the green picture; mark, again: how sure a photo from the gallery must be (see eyeCrop). */
const EYE_LIMIT = { dark:62, bright:205, burnt:0.10, sharp:5.5, hits:4, green:0.8, mark:940, again:75 };

/* Finds the eye (eyeSeek) and inside it the iris in a small RGBA picture and measures the picture. d: pixels, W x H, rMin / rMax: iris radius to look for (pixels).
   The iris is a dark disc with a lighter ring to its left and right (the lids hide its top and bottom). Returns { found, x, y, r, score, lum, burnt, sharp }. */
function eyeLook(d, W, H, rMin, rMax) {
  const gray = new Float32Array(W * H); for (let i = 0; i < gray.length; i++) gray[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  const eyes = eyeSeek(gray, W, H, Math.max(36, W * 0.24), Math.min(W * 0.95, H * 1.35)), hits = eyes[0] ? eyes[0].n : 0, eye = hits ? eyes[0] : null, zone = eye ? { x0:eye.x - eye.w * 0.55, x1:eye.x + eye.w * 0.55, y0:eye.y - eye.w * 0.35, y1:eye.y + eye.w * 0.35 } : { x0:0, x1:W, y0:0, y1:H };
  if (eye) { rMin = Math.max(rMin, eye.w * 0.19); rMax = Math.min(rMax, eye.w * 0.7); }
  const n = W * H, g = new Float32Array(n), u = new Float32Array(n), v2 = new Float32Array(n); let sum = 0, burnt = 0;
  for (let i = 0; i < n; i++) { const a = d[i * 4], b = d[i * 4 + 1], c = d[i * 4 + 2]; g[i] = 0.45 * a + 0.4 * b + 0.15 * c; u[i] = 0.1 * a + 0.2 * b + 0.7 * c; v2[i] = 0.2 * a + 0.7 * b + 0.1 * c; sum += g[i]; if (a > 250 && b > 250 && c > 245) burnt++; }
  /* looks for the iris in one kind of light (ch) */
  const iris = ch => {
  /* summed table: the mean of any small square in four look-ups. */
    const S = new Float64Array((W + 1) * (H + 1)); for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += ch[y * W + x]; S[(y + 1) * (W + 1) + x + 1] = S[y * (W + 1) + x + 1] + row; } }
  const mean = (x, y, k) => { const x0 = Math.max(0, x - k | 0), y0 = Math.max(0, y - k | 0), x1 = Math.min(W, (x + k | 0) + 1), y1 = Math.min(H, (y + k | 0) + 1); if (x1 <= x0 || y1 <= y0) return -1; return (S[y1 * (W + 1) + x1] - S[y0 * (W + 1) + x1] - S[y1 * (W + 1) + x0] + S[y0 * (W + 1) + x0]) / ((x1 - x0) * (y1 - y0)); };
  const all = Array.from(ch).sort((a, b) => a - b), light = Math.max(25, all[n * 0.95 | 0]);      // how bright the brightest parts are, so that dark photos are judged by the same rule
  const ANG = [-32, -18, -4, 10, 24, 38].map(a => a * Math.PI / 180), SA = ANG.map(Math.sin), CA = ANG.map(Math.cos);
  /* how well a circle fits: for each side the median step from dark (inside) to light (outside) */
  const fit = (x, y, r) => {
    const k = Math.max(1, r * 0.09), side = []; let good = 0;
    for (const s of [-1, 1]) { const v = []; for (let i = 0; i < ANG.length; i++) { const a = mean(x + s * CA[i] * r * 0.84, y + SA[i] * r * 0.84, k), m = mean(x + s * CA[i] * r * 0.62, y + SA[i] * r * 0.62, k), b = mean(x + s * CA[i] * r * 1.17, y + SA[i] * r * 1.17, k); if (a < 0 || b < 0) return null; const e = b - Math.max(a, m); v.push(e); if (e > light * 0.07) good++; } v.sort((p, q) => p - q); side.push((v[2] + v[3]) / 2); }
    const lo = Math.min(side[0], side[1]), hi = Math.max(side[0], side[1]);      // one side may be covered by a growth (pterygium), so the better side counts too
    return { score:(0.45 * lo + 0.55 * Math.min(hi, light * 0.6)) / light * 100, good:good / (2 * ANG.length) };
  };
  let best = null; const step = Math.max(2, Math.round(rMin * 0.28));
  for (let r = rMin; r <= rMax; r *= 1.13) for (let y = Math.max(r * 0.7, zone.y0) | 0; y < Math.min(H - r * 0.7, zone.y1); y += step) for (let x = Math.max(r * 1.3, zone.x0) | 0; x < Math.min(W - r * 1.3, zone.x1); x += step) { const f = fit(x, y, r); if (f && f.good > 0.5 && (!best || f.score > best.f.score)) best = { x, y, r, f }; }
  if (best) for (let s = step / 2; s >= 0.5; s /= 2) for (const [dx, dy, dr] of [[s, 0, 1], [-s, 0, 1], [0, s, 1], [0, -s, 1], [0, 0, 1.05], [0, 0, 0.95]]) { const f = fit(best.x + dx, best.y + dy, best.r * dr); if (f && f.score > best.f.score) best = { x:best.x + dx, y:best.y + dy, r:best.r * dr, f }; }
  return best;
  };
  /* mostly blue light first: the white of the eye is bright in it, skin, lashes and iris are dark. A red eye or a growth has little blue, so green light is tried as well; the clearer one counts */
  const inBlue = iris(u), inGreen = iris(v2), best = inGreen && (!inBlue || inGreen.f.score * EYE_LIMIT.green > inBlue.f.score) ? inGreen : inBlue;
  /* sharpness: strongest fine edges around the iris (or the middle), measured against the brightness, so that a dark picture is not called blurred */
  const cx = best ? best.x : W / 2, cy = best ? best.y : H / 2, q = best ? best.r * 1.7 : W * 0.3, e = [];
  for (let y = Math.max(1, cy - q | 0); y < Math.min(H - 1, cy + q); y++) for (let x = Math.max(1, cx - q | 0); x < Math.min(W - 1, cx + q); x++) { const i = y * W + x; e.push(Math.abs(4 * g[i] - g[i - 1] - g[i + 1] - g[i - W] - g[i + W])); }
  e.sort((a, b) => a - b); const lum = sum / n, sharp = e.length ? e[e.length * 0.97 | 0] / Math.max(30, lum) * 60 : 0;
  return { found:!!best && ((hits >= EYE_LIMIT.hits && best.f.score > 9 && best.f.good >= 0.58) || (hits > 0 && best.f.score > 30 && best.f.good >= 0.8)), iris:!!best && best.f.score > 13 && best.f.good >= 0.58, hits, ew:eye ? eye.w : 0, ex:eye ? eye.x : 0, ey:eye ? eye.y : 0, x:best ? best.x : 0, y:best ? best.y : 0, r:best ? best.r : 0, score:best ? best.f.score : 0, good:best ? best.f.good : 0, lum, burnt:burnt / n, sharp };
}

/* Finds and follows one eye in the live picture. take(x, y, w, h, W): the part of the camera picture as { d, W, H }, x: centre etc. in camera pixels. zone: { x, y, w } the circle (centre, width). old: the last result or null. loose: true = also accept an eye that is hard to recognise (half open, light iris, growth); used when nothing was found for a while.
   Returns { x, y, r, look } (iris in camera pixels, look: result of eyeLook), or null when there is no eye. */
function eyeHunt(take, zone, old, loose) {
  const close = (x, y, w) => { const v = take(x, y, w, w * 0.7, 160), l = eyeLook(v.d, v.W, v.H, 12, 46), k = v.w / v.W; return { x:v.x + l.x * k, y:v.y + l.y * k, r:l.r * k, look:l }; }, inside = e => Math.hypot(e.x - zone.x, e.y - zone.y) < zone.w * 0.46;
  if (old) { const e = close(old.x, old.y, 2 * old.r * 3.4); if ((e.look.found || e.look.iris) && inside(e) && e.r > old.r * 0.7 && e.r < old.r * 1.4) { e.r = old.r * 0.5 + e.r * 0.5; return e; } }
  const v = take(zone.x, zone.y, zone.w, zone.w, 240), g = new Float32Array(v.W * v.H), k = v.w / v.W; for (let i = 0; i < g.length; i++) g[i] = 0.299 * v.d[i * 4] + 0.587 * v.d[i * 4 + 1] + 0.114 * v.d[i * 4 + 2];
  const list = eyeSeek(g, v.W, v.H, 24, v.W * 0.95).filter(e => e.n >= (loose ? 1 : 2)).map(e => ({ x:v.x + e.x * k, y:v.y + e.y * k, w:e.w * k, m:e.n * (1.2 - Math.hypot(v.x + e.x * k - zone.x, v.y + e.y * k - zone.y) / zone.w) })).sort((a, b) => b.m - a.m).slice(0, loose ? 6 : 3); let best = null;
  for (const c of list) for (const f of [1.5, 2.1]) { const e = close(c.x, c.y, c.w * f), l = e.look; const m = l.score * Math.min(l.hits + (loose ? 3 : 0), 25); if ((l.found || (loose && l.iris && l.score > 18)) && inside(e) && (!best || m > best.m)) { best = e; best.m = m; } }
  return best;
}

/* Box blur of a one-channel picture (radius r), used by the filters below. */
function eyeBox(a, W, H, r) {
  const t = new Float32Array(a.length), o = new Float32Array(a.length); r = Math.max(1, r | 0);
  for (let y = 0; y < H; y++) { let s = 0, c = 0; const k = y * W; for (let x = 0; x < Math.min(r, W); x++) { s += a[k + x]; c++; } for (let x = 0; x < W; x++) { if (x + r < W) { s += a[k + x + r]; c++; } if (x - r - 1 >= 0) { s -= a[k + x - r - 1]; c--; } t[k + x] = s / c; } }
  for (let x = 0; x < W; x++) { let s = 0, c = 0; for (let y = 0; y < Math.min(r, H); y++) { s += t[y * W + x]; c++; } for (let y = 0; y < H; y++) { if (y + r < H) { s += t[(y + r) * W + x]; c++; } if (y - r - 1 >= 0) { s -= t[(y - r - 1) * W + x]; c--; } o[y * W + x] = s / c; } }
  return o;
}
/* Raises local contrast tile by tile, with a limit so that grain is not blown up (CLAHE). p: 0-1. */
function eyeContrast(p, W, H, tiles, limit) {
  const BN = 128, tx = tiles, ty = Math.max(2, Math.round(tiles * H / W)), tw = W / tx, th = H / ty, maps = [];
  for (let j = 0; j < ty; j++) for (let i = 0; i < tx; i++) {
    const h = new Float32Array(BN); let c = 0; for (let y = j * th | 0; y < Math.min(H, (j + 1) * th | 0); y++) for (let x = i * tw | 0; x < Math.min(W, (i + 1) * tw | 0); x++) { h[Math.min(BN - 1, p[y * W + x] * BN | 0)]++; c++; }
    const cap = limit * c / BN; let extra = 0; for (let k = 0; k < BN; k++) if (h[k] > cap) { extra += h[k] - cap; h[k] = cap; } let s = 0; const m = new Float32Array(BN); for (let k = 0; k < BN; k++) { s += h[k] + extra / BN; m[k] = s / c; } maps.push(m);
  }
  const o = new Float32Array(p.length);
  for (let y = 0; y < H; y++) { const fy = Math.max(0, Math.min(ty - 1, y / th - 0.5)), y0 = fy | 0, y1 = Math.min(ty - 1, y0 + 1), wy = fy - y0; for (let x = 0; x < W; x++) { const fx = Math.max(0, Math.min(tx - 1, x / tw - 0.5)), x0 = fx | 0, x1 = Math.min(tx - 1, x0 + 1), wx = fx - x0, k = Math.min(BN - 1, p[y * W + x] * BN | 0); o[y * W + x] = (maps[y0 * tx + x0][k] * (1 - wx) + maps[y0 * tx + x1][k] * wx) * (1 - wy) + (maps[y1 * tx + x0][k] * (1 - wx) + maps[y1 * tx + x1][k] * wx) * wy; } }
  return o;
}
/* The views the ophthalmologist can choose. */
const EYE_VIEWS = [['clear', 'Clean & sharp', 'The photo, sharpened, the iris and cornea more than the rest. Nothing is smoothed or painted in. Compare with the original on the left.'], ['vessels', 'Blood vessels', 'Green light only, like the red-free filter of a slit lamp: vessels and growths on the white of the eye stand out.'], ['pupil', 'Pupil and lens', 'Dark parts are lifted evenly over the whole picture, to look at the pupil. Nothing is stretched locally, so a black pupil stays the darkest part.']];
/* Makes one view. d: RGBA pixels, W x H, view: name from EYE_VIEWS. Returns new RGBA pixels. No view smooths the photo, paints anything in or fills reflections, because that could hide or invent a finding. */
function eyeEnhance(d, W, H, view) {
  const n = W * H, out = new Uint8ClampedArray(n * 4), f = Math.max(1, W / 700), L = new Float32Array(n);
  if (view === 'vessels') {
    const g = L; for (let i = 0; i < n; i++) g[i] = d[i * 4 + 1] / 255;
    const base = eyeBox(eyeBox(g, W, H, W / 14), W, H, W / 14), v = new Float32Array(n); for (let i = 0; i < n; i++) v[i] = Math.max(0, Math.min(1, 0.5 * Math.pow(g[i] / Math.max(0.03, base[i]), 1.25) * (0.55 + 0.45 * Math.min(1, base[i] * 2.2))));
    const c = eyeContrast(v, W, H, 7, 2.6), b = eyeBox(c, W, H, Math.round(2 * f)); for (let i = 0; i < n; i++) { const x = (0.35 * v[i] + 0.65 * c[i] + 0.5 * (c[i] - b[i])) * 255; out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = x; out[i * 4 + 3] = 255; } return out;
  }
  /* pupil: one brightness curve for the whole photo. lo: the darkest tone is never cut off to black, because that would draw dark marks that are not there */
  const h = new Uint32Array(256); for (let i = 0; i < n; i++) { L[i] = (0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2]) / 255; h[Math.min(255, L[i] * 255 | 0)]++; }
  const at = q => { let c = 0; for (let k = 0; k < 256; k++) { c += h[k]; if (c >= q * n) return k / 255; } return 1; }, lo = at(0.0005) * 0.55, hi = Math.max(lo + 0.15, at(0.992) * 1.06), mid = Math.max(0.02, Math.min(0.98, (at(0.5) - lo) / (hi - lo))), gm = Math.max(0.42, Math.min(0.75, Math.log(0.62) / Math.log(mid)));
  for (let i = 0; i < n; i++) {
    let l = Math.pow(Math.min(1.15, Math.max(0, (L[i] - lo) / (hi - lo))), gm); if (l > 0.8) l = 0.8 + (l - 0.8) * 0.55; const o = Math.max(0.09, L[i]) * 255, r = d[i * 4] / o, g = d[i * 4 + 1] / o, b = d[i * 4 + 2] / o, top = Math.max(r, g, b, 0.01), k = Math.min(l, 1 / top);
    /* the three colours are scaled together, so red stays as red as it was */
    out[i * 4] = r * k * 255; out[i * 4 + 1] = g * k * 255; out[i * 4 + 2] = b * k * 255; out[i * 4 + 3] = 255;
  }
  return out;
}

/* A standard eye detector (OpenCV haarcascade_eye_tree_eyeglasses, trained on many real faces; its licence allows free use) as a table of numbers: light and dark boxes to compare, stage by stage. Used by eyeSeek. */
let eyeTable = null;
function eyeCascade() {
  if (eyeTable) return eyeTable; const [f, s] = EYE_CASCADE_DATA.trim().split('#');
  return eyeTable = { f:f.split(';').map(q => q.split('/').map(r => r.split(',').map(Number))), s:s.split('|').map(x => { const w = x.split('~'); return { t:+w[0], w:w.slice(1).map(q => { const p = q.split(';').map(n => n.split(',').map(Number)); return { n:p.slice(0, -1), l:p[p.length - 1] }; }) }; }) };
}
/* Looks for eyes in a grey picture (0-255). min / max: width of the eye region to look for. Returns [{ x, y, w }] (middle and width), joined where they overlap, with the number of hits (n). */
function eyeSeek(g, W, H, min, max) {
  const C = eyeCascade(), hits = [];
  /* even out the brightness first, like the detector was trained */
  const hist = new Float64Array(256); for (let i = 0; i < g.length; i++) hist[g[i] | 0]++; let c = 0; const map = hist.map(v => { c += v; return c / g.length * 255; }), e = new Float32Array(g.length); for (let i = 0; i < g.length; i++) e[i] = map[g[i] | 0];
  for (let win = min; win <= max; win *= 1.09) {
    const k = win / 20, w = Math.round(W / k), h = Math.round(H / k); if (w < 22 || h < 21) break;
    const S = new Float64Array((w + 1) * (h + 1)), Q = new Float64Array((w + 1) * (h + 1)), I = eyeShrink(e, W, H, w, h);
    for (let y = 0; y < h; y++) { let a = 0, b = 0; for (let x = 0; x < w; x++) { const v = I[y * w + x]; a += v; b += v * v; S[(y + 1) * (w + 1) + x + 1] = S[y * (w + 1) + x + 1] + a; Q[(y + 1) * (w + 1) + x + 1] = Q[y * (w + 1) + x + 1] + b; } }
    const box = (T, x, y, a, b) => T[(y + b) * (w + 1) + x + a] - T[y * (w + 1) + x + a] - T[(y + b) * (w + 1) + x] + T[y * (w + 1) + x];
    for (let y = 0; y <= h - 20; y++) for (let x = y & 1; x <= w - 20; x += 2) {      // every second place is enough: a real eye is hit many times
      const s = box(S, x + 1, y + 1, 18, 18), v = 324 * box(Q, x + 1, y + 1, 18, 18) - s * s; if (v < 324 * 324 * 16) continue; const nf = 1 / Math.sqrt(v); let ok = true;
      for (const st of C.s) { let sum = 0; for (const wk of st.w) { let i = 0; do { const n = wk.n[i], F = C.f[n[2]]; let q = 0; for (const r of F) q += r[4] * box(S, x + r[0], y + r[1], r[2], r[3]); i = q * nf < n[3] ? n[0] : n[1]; } while (i > 0); sum += wk.l[-i]; } if (sum < st.t) { ok = false; break; } }
      if (ok) hits.push({ x:(x + 10) * W / w, y:(y + 10) * H / h, w:win });
    }
  }
  const out = []; hits.forEach(p => { const o = out.find(q => Math.abs(q.x - p.x) < q.w * 0.25 && Math.abs(q.y - p.y) < q.w * 0.25 && Math.abs(Math.log(q.w / p.w)) < 0.45); if (o) { o.x = (o.x * o.n + p.x) / (o.n + 1); o.y = (o.y * o.n + p.y) / (o.n + 1); o.w = (o.w * o.n + p.w) / (o.n + 1); o.n++; } else out.push(Object.assign({ n:1 }, p)); });
  return out.sort((a, b) => b.n - a.n);
}
/* Makes a grey picture smaller by averaging. */
function eyeShrink(g, W, H, w, h) { const o = new Float32Array(w * h), fx = W / w, fy = H / h; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const x0 = x * fx | 0, x1 = Math.max(x0 + 1, Math.min(W, Math.ceil((x + 1) * fx))), y0 = y * fy | 0, y1 = Math.max(y0 + 1, Math.min(H, Math.ceil((y + 1) * fy))); let s = 0; for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) s += g[j * W + i]; o[y * w + x] = s / ((x1 - x0) * (y1 - y0)); } return o; }

/* How sharp the middle of a full-size picture is: mean size of its finest differences, strong ones limited so that a light reflection does not decide. */
function burstSharp(d, W, H) { let s = 0, m = 0; for (let y = 2; y < H - 2; y += 2) for (let x = 2; x < W - 2; x += 2) { const i = (y * W + x) * 4 + 1, w = W * 8; s += Math.min(24, Math.abs(4 * d[i] - d[i - 8] - d[i + 8] - d[i - w] - d[i + w])); m++; } return s / Math.max(1, m); }
