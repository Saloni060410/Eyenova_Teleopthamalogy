/* Joins several pictures of one eye into one photo (the anterior burst). No AI: every pixel comes from what the camera saw.
 *
 * Copied from the camera code of https://eyenovahospital.netlify.app (functions eyeBox, burst*), unchanged apart from
 * the export line. The first picture decides shape, colour and brightness; the others may only add fine detail and
 * take away grain, and places where they disagree (blink, moved reflection) are left out. In a test on three shots
 * taken from different angles it still left faint ring marks, so the single shot is always kept beside the result.
 */
function eyeBox(a, W, H, r) {
  const t = new Float32Array(a.length), o = new Float32Array(a.length); r = Math.max(1, r | 0);
  for (let y = 0; y < H; y++) { let s = 0, c = 0; const k = y * W; for (let x = 0; x < Math.min(r, W); x++) { s += a[k + x]; c++; } for (let x = 0; x < W; x++) { if (x + r < W) { s += a[k + x + r]; c++; } if (x - r - 1 >= 0) { s -= a[k + x - r - 1]; c--; } t[k + x] = s / c; } }
  for (let x = 0; x < W; x++) { let s = 0, c = 0; for (let y = 0; y < Math.min(r, H); y++) { s += t[y * W + x]; c++; } for (let y = 0; y < H; y++) { if (y + r < H) { s += t[(y + r) * W + x]; c++; } if (y - r - 1 >= 0) { s -= t[(y - r - 1) * W + x]; c--; } o[y * W + x] = s / c; } }
  return o;
}
/* Brightness (0-255) of RGBA pixels, made f times smaller by averaging. */
function burstGray(d, W, H, f) {
  const w = W / f | 0, h = H / f | 0, o = new Float32Array(w * h), q = 1 / (f * f);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let j = 0; j < f; j++) { let k = ((y * f + j) * W + x * f) * 4; for (let i = 0; i < f; i++, k += 4) s += 0.3 * d[k] + 0.59 * d[k + 1] + 0.11 * d[k + 2]; } o[y * w + x] = s * q; }
  return { d:o, w, h };
}
/* Finds how far the square at (x, y) with side s moved from picture a to picture b; starts at (u, v), looks r pixels around it. Returns [u, v, fit] with parts of a pixel. */
function burstMatch(a, b, x, y, s, u, v, r) {
  const n = 2 * r + 1, e = new Float64Array(n * n), st = s > 24 ? 2 : 1; let best = Infinity, bi = 0;
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
    let c = 0, m = 0; for (let yy = 0; yy < s; yy += st) { const ya = y + yy, yb = ya + v + j; if (ya < 0 || ya >= a.h || yb < 0 || yb >= b.h) continue; for (let xx = 0; xx < s; xx += st) { const xa = x + xx, xb = xa + u + i; if (xa < 0 || xa >= a.w || xb < 0 || xb >= b.w) continue; const t = a.d[ya * a.w + xa] - b.d[yb * b.w + xb]; c += t * t; m++; } }
    const k = (j + r) * n + i + r; e[k] = m > s * s / st / st / 3 ? c / m + 0.02 * (i * i + j * j) : 1e9; if (e[k] < best) { best = e[k]; bi = k; }
  }
  const i = bi % n, j = bi / n | 0, part = (l, c, h) => { const q = l - 2 * c + h; return q > 1e-6 && l < 1e8 && h < 1e8 ? Math.max(-0.5, Math.min(0.5, (l - h) / (2 * q))) : 0; };
  return [u + i - r + (i > 0 && i < n - 1 ? part(e[bi - 1], e[bi], e[bi + 1]) : 0), v + j - r + (j > 0 && j < n - 1 ? part(e[bi - n], e[bi], e[bi + n]) : 0), best];
}
/* Brightness of a, seen through the affine map m: value at (x, y) = a at (m0 x + m1 y + m2, m3 x + m4 y + m5). Outside the picture: -1. */
function burstWarp(a, m) {
  const o = new Float32Array(a.w * a.h); for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) { const X = m[0] * x + m[1] * y + m[2], Y = m[3] * x + m[4] * y + m[5], i = Math.floor(X), j = Math.floor(Y); if (i < 0 || j < 0 || i >= a.w - 1 || j >= a.h - 1) { o[y * a.w + x] = -1; continue; } const u = X - i, v = Y - j, k = j * a.w + i; o[y * a.w + x] = (a.d[k] * (1 - u) + a.d[k + 1] * u) * (1 - v) + (a.d[k + a.w] * (1 - u) + a.d[k + a.w + 1] * u) * v; }
  return { d:o, w:a.w, h:a.h };
}
/* Fits the affine map through point pairs [x, y, X, Y]; pairs that disagree with the others lose their weight. */
function burstFit(P) {
  let w = P.map(() => 1), m = null;
  for (let r = 0; r < 8; r++) {
    const A = [0, 0, 0, 0, 0, 0], bx = [0, 0, 0], by = [0, 0, 0]; P.forEach((p, i) => { const q = w[i], x = p[0], y = p[1]; A[0] += q * x * x; A[1] += q * x * y; A[2] += q * x; A[3] += q * y * y; A[4] += q * y; A[5] += q; bx[0] += q * x * p[2]; bx[1] += q * y * p[2]; bx[2] += q * p[2]; by[0] += q * x * p[3]; by[1] += q * y * p[3]; by[2] += q * p[3]; });
    const [a, b, c, d, e, f] = A, D = a * (d * f - e * e) - b * (b * f - c * e) + c * (b * e - c * d); if (Math.abs(D) < 1e-6) return null;
    const I = [(d * f - e * e) / D, (c * e - b * f) / D, (b * e - c * d) / D, (a * f - c * c) / D, (b * c - a * e) / D, (a * d - b * b) / D], s = v => [I[0] * v[0] + I[1] * v[1] + I[2] * v[2], I[1] * v[0] + I[3] * v[1] + I[4] * v[2], I[2] * v[0] + I[4] * v[1] + I[5] * v[2]]; m = [...s(bx), ...s(by)];
    const err = P.map(p => Math.hypot(m[0] * p[0] + m[1] * p[1] + m[2] - p[2], m[3] * p[0] + m[4] * p[1] + m[5] - p[3])), mid = err.slice().sort((x, y) => x - y)[err.length >> 1], t = Math.max(0.6, mid * 2.5); w = err.map(v => v < t ? (1 - (v / t) ** 2) ** 2 : 0);
  }
  return m;
}
/* Finds how a whole picture has to be moved, turned, tilted and sized to lie on the reference (all measured on brightness made 8 and 4 times smaller). iris0, iris1: [x, y, r] of the iris in full-size pixels, or null; they give the first guess. */
function burstPlace(a8, b8, a4, b4, iris0, iris1) {
  let m = [1, 0, 0, 0, 1, 0]; if (iris0 && iris1) { const s = Math.max(0.8, Math.min(1.25, iris1[2] / iris0[2])); m = [s, 0, (iris1[0] - s * iris0[0]) / 8, 0, s, (iris1[1] - s * iris0[1]) / 8]; }
  const go = (a, b, side, step, r) => {
    const v = burstWarp(b, m), P = []; for (let y = 2; y + side < a.h - 2; y += step) for (let x = 2; x + side < a.w - 2; x += step) {
      /* flat places say nothing about the position */
      let s = 0, q = 0, n = 0; for (let j = 0; j < side; j += 2) for (let i = 0; i < side; i += 2) { const t = a.d[(y + j) * a.w + x + i]; s += t; q += t * t; n++; } if (q / n - (s / n) ** 2 < 12) continue;
      const f = burstMatch(a, v, x, y, side, 0, 0, r); if (f[2] > 1e8 || Math.abs(f[0]) > r - 0.6 || Math.abs(f[1]) > r - 0.6) continue; const cx = x + side / 2, cy = y + side / 2, X = cx + f[0], Y = cy + f[1]; P.push([cx, cy, m[0] * X + m[1] * Y + m[2], m[3] * X + m[4] * Y + m[5]]);
    }
    if (P.length >= 6) { const f = burstFit(P); if (f && f[0] * f[4] - f[1] * f[3] > 0.5 && f[0] * f[4] - f[1] * f[3] < 2) m = f; }
  };
  /* without an iris: first the shift of the whole picture */
  if (!(iris0 && iris1)) { const g = burstMatch(a8, b8, 0, 0, Math.max(a8.w, a8.h), 0, 0, 12); m[2] = g[0]; m[5] = g[1]; }
  go(a8, b8, 24, 12, 7); go(a8, b8, 20, 10, 4); m = [m[0], m[1], m[2] * 2, m[3], m[4], m[5] * 2]; go(a4, b4, 28, 18, 4); return [m[0], m[1], m[2] * 4, m[3], m[4], m[5] * 4];
}
/* Joins pictures of the same eye taken from slightly different angles. shots: array of RGBA pixels, all W x H; the first is the sharpest and decides what the photo shows. irises: [x, y, r] per picture or null. tell(n): called before each picture.
   1. burstPlace lays each picture on the first one, 2. tiles of 64 pixels correct what is left (the eye is not flat), 3. every pixel is averaged over the pictures that agree with the first one there; the locally sharpest pictures count most,
   so that iris, white of the eye and lids can each come from the picture that had them in focus (focus stacking). A blink, a moved eye or a moved reflection does not agree and is left out.
   At the end the overall look is taken from the first picture alone (see safety below). Returns { d, used }: the pixels, and how many pictures were used per pixel on average (1 = nothing could be added). */
async function burstMerge(shots, W, H, irises, tell) {
  const ref = shots[0], n = W * H, sum = new Float32Array(n * 3), wt = new Float32Array(n), cnt = new Float32Array(n), iris = irises || [], a1 = burstGray(ref, W, H, 1), a4 = burstGray(ref, W, H, 4), a8 = burstGray(ref, W, H, 8), T = 64, tx = Math.ceil(W / T) + 1, ty = Math.ceil(H / T) + 1, R = Math.max(8, Math.round(W / 90));
  /* local sharpness: mean size of the fine differences around each pixel, to the power of 3 */
  const crisp = L => { const e = new Float32Array(n); for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) { const i = y * W + x; e[i] = Math.min(30, Math.abs(4 * L[i] - L[i - 2] - L[i + 2] - L[i - 2 * W] - L[i + 2 * W])); } const s = eyeBox(e, W, H, R); for (let i = 0; i < n; i++) { const v = s[i] + 0.4; s[i] = v * v * v; } return s; };
  const c0 = crisp(a1.d); for (let i = 0; i < n; i++) { const q = c0[i]; wt[i] = q; cnt[i] = 1; sum[i * 3] = q * ref[i * 4]; sum[i * 3 + 1] = q * ref[i * 4 + 1]; sum[i * 3 + 2] = q * ref[i * 4 + 2]; }
  const end = performance.now() + 15000; let no = 1;      // a slow phone joins fewer pictures instead of making people wait
  for (const s of shots.slice(1)) {
    if (performance.now() > end) break; if (tell) tell(++no); await new Promise(r => setTimeout(r, 0));
    const b1 = burstGray(s, W, H, 1), b4 = burstGray(s, W, H, 4), b8 = burstGray(s, W, H, 8), M = burstPlace(a8, b8, a4, b4, iris[0], iris[no - 1]), v1 = burstWarp(b1, M), v4 = burstGray4(v1), U = new Float32Array(tx * ty), V = new Float32Array(tx * ty);
    for (let j = 0; j < ty; j++) for (let i = 0; i < tx; i++) { const m = burstMatch(a4, v4, i * 16 - 12, j * 16 - 12, 24, 0, 0, 3), f = burstMatch(a1, v1, i * T - 24, j * T - 24, 48, Math.round(m[0] * 4), Math.round(m[1] * 4), 3); U[j * tx + i] = f[0]; V[j * tx + i] = f[1]; }
    /* a tile that jumps away from its neighbours is wrong: the middle value of the 3 x 3 tiles around is used */
    const mid = A => { const o = new Float32Array(A.length); for (let j = 0; j < ty; j++) for (let i = 0; i < tx; i++) { const q = []; for (let y = Math.max(0, j - 1); y <= Math.min(ty - 1, j + 1); y++) for (let x = Math.max(0, i - 1); x <= Math.min(tx - 1, i + 1); x++) q.push(A[y * tx + x]); q.sort((x, y) => x - y); const m = q[q.length >> 1], c = A[j * tx + i]; o[j * tx + i] = Math.abs(c - m) > 1.5 ? m : c; } return o; }, u = mid(U), v = mid(V);
    const w3 = new Float32Array(n * 3), L = new Float32Array(n), df = new Float32Array(n), c = new Float32Array(4), e = new Float32Array(4), cub = (t, o) => { const t2 = t * t, t3 = t2 * t; o[0] = 0.5 * (-t3 + 2 * t2 - t); o[1] = 0.5 * (3 * t3 - 5 * t2 + 2); o[2] = 0.5 * (-3 * t3 + 4 * t2 + t); o[3] = 0.5 * (t3 - t2); };
    for (let y = 0; y < H; y++) { const fy = y / T, j = fy | 0, qy = fy - j; for (let x = 0; x < W; x++) {
      const fx = x / T, i = fx | 0, qx = fx - i, k = j * tx + i, p = y * W + x, k00 = (1 - qx) * (1 - qy), k10 = qx * (1 - qy), k01 = (1 - qx) * qy, k11 = qx * qy, x1 = x + u[k] * k00 + u[k + 1] * k10 + u[k + tx] * k01 + u[k + tx + 1] * k11, y1 = y + v[k] * k00 + v[k + 1] * k10 + v[k + tx] * k01 + v[k + tx + 1] * k11, X = M[0] * x1 + M[1] * y1 + M[2], Y = M[3] * x1 + M[4] * y1 + M[5], x0 = Math.floor(X), y0 = Math.floor(Y); if (x0 < 1 || y0 < 1 || x0 > W - 3 || y0 > H - 3) { df[p] = 999; L[p] = a1.d[p]; continue; }
      cub(X - x0, c); cub(Y - y0, e); let r = 0, gg = 0, b = 0; for (let m = 0; m < 4; m++) { let o = ((y0 - 1 + m) * W + x0 - 1) * 4; for (let l = 0; l < 4; l++, o += 4) { const q = e[m] * c[l]; r += q * s[o]; gg += q * s[o + 1]; b += q * s[o + 2]; } }
      w3[p * 3] = r; w3[p * 3 + 1] = gg; w3[p * 3 + 2] = b; L[p] = 0.3 * r + 0.59 * gg + 0.11 * b; df[p] = L[p] - a1.d[p];
    } }
    /* the light changes a little with the angle: one factor for the whole picture, nothing local */
    const rt = []; for (let i = 0; i < n; i += 41) if (df[i] < 900 && a1.d[i] > 12 && a1.d[i] < 235) rt.push(a1.d[i] / Math.max(4, L[i])); rt.sort((x, y) => x - y); if (rt.length < 200) continue; const gain = rt[rt.length >> 1]; if (gain < 0.7 || gain > 1.4) continue;
    for (let i = 0; i < n; i++) if (df[i] < 900) { L[i] *= gain; df[i] = L[i] - a1.d[i]; }
    /* grain of this pair, then: where do the two pictures show the same? A place counts only when its whole surroundings agree, and the border fades softly */
    const smp = []; for (let i = 0; i < n; i += 37) if (df[i] < 900) smp.push(Math.abs(df[i])); smp.sort((x, y) => x - y); const sg = Math.max(0.8, smp[smp.length >> 1] / 0.6745), near = eyeBox(df, W, H, 3), lim = sg * 0.45 + 1.5, bad = new Float32Array(n); let same = 0;
    for (let i = 0; i < n; i++) { bad[i] = df[i] > 900 || Math.abs(near[i]) > lim * 1.8 || Math.abs(df[i]) > sg * 6 + 12 ? 1 : 0; same += 1 - bad[i]; }
    if (same < n * 0.5) continue;      // a blink or a different place: the whole picture is left out
    const edge = eyeBox(eyeBox(bad, W, H, 7), W, H, 5), cs = crisp(L);
    for (let i = 0; i < n; i++) { const e = 1 - edge[i] * 5; if (e <= 0 || bad[i]) continue; const t = near[i] / lim, g = e * Math.exp(-0.5 * t * t), q = g * cs[i]; wt[i] += q; cnt[i] += g; sum[i * 3] += q * w3[i * 3] * gain; sum[i * 3 + 1] += q * w3[i * 3 + 1] * gain; sum[i * 3 + 2] += q * w3[i * 3 + 2] * gain; }
  }
  /* safety: shape, colour and brightness of every place come from the first picture; the others may only add fine detail and take away grain. So nothing that the first picture does not show can appear (no spot, ring or line). */
  const out = new Uint8ClampedArray(n * 4).fill(255), r0 = Math.max(4, Math.round(W / 240)); let used = 0; for (let i = 0; i < n; i++) used += cnt[i];
  for (let c = 0; c < 3; c++) { const m = new Float32Array(n), t = new Float32Array(n); for (let i = 0; i < n; i++) { m[i] = sum[i * 3 + c] / wt[i]; t[i] = ref[i * 4 + c] - m[i]; } const back = eyeBox(eyeBox(t, W, H, r0), W, H, r0); for (let i = 0; i < n; i++) out[i * 4 + c] = m[i] + back[i]; }
  return { d:out, used:used / n };
}
/* a brightness picture made 4 times smaller; places outside (-1) stay below 0 only when most of the square is outside */
function burstGray4(a) { const w = a.w / 4 | 0, h = a.h / 4 | 0, o = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) s += a.d[(y * 4 + j) * a.w + x * 4 + i]; o[y * w + x] = s / 16; } return { d:o, w, h }; }
/* How sharp the green channel of an RGBA picture is (bigger is sharper). */
function burstSharp(d, W, H) { let s = 0, m = 0; for (let y = 2; y < H - 2; y += 2) for (let x = 2; x < W - 2; x += 2) { const i = (y * W + x) * 4 + 1, w = W * 8; s += Math.min(24, Math.abs(4 * d[i] - d[i - 8] - d[i + 8] - d[i - w] - d[i + w])); m++; } return s / Math.max(1, m); }

export { burstMerge, burstSharp };
