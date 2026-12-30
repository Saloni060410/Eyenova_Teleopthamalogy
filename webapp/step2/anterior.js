/* Anterior segment photo check: the phone copy of pipeline/check_photo.py and pipeline/rules.py.
 *
 * Same model file (eye_finder.onnx), same rules, same order, same rules_config.json,
 * so a photo gets the same answer here and in Colab. Change both together.
 */
import { ort, cv } from './libs.js';

const W = 384, H = 288;          // model input size
let session = null;

export async function loadEyeFinder(url) {
  session = await ort.InferenceSession.create(url, { executionProviders: ['wasm'] });
}

/* ------------------------------------------------------------ model + cornea oval */

/* One run of the model on an RGBA image (cv.Mat). Returns masks at the image's own size. */
async function runModel(rgba) {
  const w = rgba.cols, h = rgba.rows;
  const s = Math.min(W / w, H / h), nw = Math.round(w * s), nh = Math.round(h * s);
  const px = Math.floor((W - nw) / 2), py = Math.floor((H - nh) / 2);
  const rgb = new cv.Mat(), small = new cv.Mat();
  cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
  cv.resize(rgb, small, new cv.Size(nw, nh), 0, 0, cv.INTER_AREA);
  const input = new Float32Array(3 * W * H);            // black letterbox, RGB 0-255, channels first
  const d = small.data;
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
    const i = (y * nw + x) * 3, o = (y + py) * W + x + px;
    input[o] = d[i]; input[W * H + o] = d[i + 1]; input[2 * W * H + o] = d[i + 2];
  }
  rgb.delete(); small.delete();
  const out = await session.run({ rgb: new ort.Tensor('float32', input, [1, 3, H, W]) });
  const prob = out.masks.data;                           // 3 x H x W, 0-1

  const masks = {}, names = ['conjunctiva', 'cornea', 'pupil'];
  let confSum = 0, confN = 0;
  for (let c = 0; c < 3; c++) {
    const crop = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++) crop.set(prob.subarray(c * W * H + (y + py) * W + px, c * W * H + (y + py) * W + px + nw), y * nw);
    const a = cv.matFromArray(nh, nw, cv.CV_32F, crop), b = new cv.Mat();
    cv.resize(a, b, new cv.Size(w, h), 0, 0, cv.INTER_LINEAR);
    const p = b.data32F, m = new Uint8Array(w * h);
    for (let i = 0; i < m.length; i++) if (p[i] > 0.5) { m[i] = 1; if (c === 1) { confSum += p[i]; confN++; } }
    masks[names[c]] = m; a.delete(); b.delete();
  }
  return { masks, confidence: confN ? confSum / confN : 0 };
}

/* The box of size w x h centred on (cx, cy), kept inside a W x H picture. */
export function boxAround(cx, cy, w, h, W, H) {
  w = Math.min(pyRound(w), W); h = Math.min(pyRound(h), H);
  return { x: Math.min(Math.max(pyRound(cx - w / 2), 0), W - w), y: Math.min(Math.max(pyRound(cy - h / 2), 0), H - h), w, h };
}
const sameBox = (a, b) => !!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/* The model on one box of the picture. The cornea is in the whole picture's coordinates. */
async function lookAt(rgba, box) {
  const view = rgba.roi(new cv.Rect(box.x, box.y, box.w, box.h)), part = view.clone(); view.delete();
  const r = await runModel(part); part.delete();
  let cornea = fitCornea(r.masks.cornea, box.w, box.h);
  if (cornea && !(cornea.minor >= 8)) cornea = null;      // a speck, not an eye
  if (cornea) { cornea.cx += box.x; cornea.cy += box.y; }
  return { ...r, box, cornea };
}

/**
 * Finds the eye. The model learned from close-up pictures, so when the eye is small in the photo one run makes the
 * cornea 2 to 3 times too big. It therefore looks again at a box around what it found, until the size stops changing.
 * The white of the eye comes from one wider look, so that all of it is inside. hint: { cx, cy, major } from the
 * previous live frame, used instead of the first run. Returns masks at the photo's own size.
 * spots: [{ x, y, w }] where the page's Haar detector sees an eye (middle and width of the eye region), best first.
 * When the eye is small the first run can land on something else; then the model looks again at those spots.
 */
export async function findEye(rgba, hint, spots) {
  const first = await searchEye(rgba, hint), fits = (r, s) => {
    const c = r.cornea, q = c ? c.major / s.w : 0;
    return !!c && r.confidence >= 0.8 && Math.hypot(c.cx - s.x, c.cy - s.y) < 0.35 * s.w && q > 0.2 && q < 0.75;
  };
  if (!spots || !spots.length || spots.some(s => fits(first, s))) return first;
  for (const s of spots) { const r = await searchEye(rgba, { cx: s.x, cy: s.y, major: 0.42 * s.w }); if (fits(r, s)) return r; }
  return first;
}
async function searchEye(rgba, hint) {
  const W = rgba.cols, H = rgba.rows, full = { x: 0, y: 0, w: W, h: H };
  const tight = c => boxAround(c.cx, c.cy, 1.8 * c.major, 1.35 * c.major, W, H);
  let whole = null, best = null;
  if (hint) { const r = await lookAt(rgba, tight(hint)); if (r.cornea) best = r; }
  if (!best) {
    whole = await lookAt(rgba, full);
    if (!whole.cornea) return { masks: whole.masks, confidence: whole.confidence };
    best = whole;
  }
  for (let i = 0; i < 5; i++) {
    const box = tight(best.cornea);
    if (sameBox(box, best.box)) break;
    const r = await lookAt(rgba, box);
    if (!r.cornea) break;
    const change = Math.abs(r.cornea.major - best.cornea.major) / best.cornea.major;
    best = r;
    if (change < 0.06) break;
  }
  const wideBox = boxAround(best.cornea.cx, best.cornea.cy, 3.3 * best.cornea.major, 2.2 * best.cornea.major, W, H);
  const wide = sameBox(wideBox, best.box) ? best : sameBox(wideBox, full) && whole ? whole : await lookAt(rgba, wideBox);
  const paste = (mask, box) => {
    if (sameBox(box, full)) return mask;
    const out = new Uint8Array(W * H);
    for (let y = 0; y < box.h; y++) out.set(mask.subarray(y * box.w, (y + 1) * box.w), (y + box.y) * W + box.x);
    return out;
  };
  return { masks: { conjunctiva: paste(wide.masks.conjunctiva, wide.box), cornea: paste(best.masks.cornea, best.box), pupil: paste(best.masks.pupil, best.box) },
    confidence: best.confidence, cornea: best.cornea };
}

/** Oval fitted to the biggest cornea blob; points on the photo border are left out. */
export function fitCornea(mask, w, h) {
  const m = cv.matFromArray(h, w, cv.CV_8U, mask), cs = new cv.MatVector(), hier = new cv.Mat();
  cv.findContours(m, cs, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
  let best = -1, bestA = -1;
  for (let i = 0; i < cs.size(); i++) { const c = cs.get(i), a = cv.contourArea(c); if (a > bestA) { bestA = a; best = i; } c.delete(); }
  let res = null;
  if (best >= 0) {
    const c = cs.get(best), p = c.data32S, all = [], keep = [];
    for (let i = 0; i < p.length; i += 2) {
      const x = p[i], y = p[i + 1]; all.push(x, y);
      if (x > 2 && x < w - 3 && y > 2 && y < h - 3) keep.push(x, y);
    }
    const pts = keep.length / 2 >= 20 ? keep : all;
    if (pts.length / 2 >= 5) {
      const pm = cv.matFromArray(pts.length / 2, 1, cv.CV_32FC2, pts);
      const e = cv.fitEllipse(pm); pm.delete();
      const a = e.size.width, b = e.size.height;
      res = { cx: e.center.x, cy: e.center.y, major: Math.max(a, b), minor: Math.min(a, b), angle: a < b ? e.angle + 90 : e.angle };
    }
    c.delete();
  }
  m.delete(); cs.delete(); hier.delete();
  return res;
}

/* ------------------------------------------------------------ photo helpers */

const pyRound = v => { const f = Math.floor(v), r = v - f; return r > 0.5 || (r === 0.5 && f % 2 !== 0) ? f + 1 : f; }; // Python's round()

function ovalMask(w, h, c, scale = 1, k = 1) {
  const m = cv.Mat.zeros(h, w, cv.CV_8U);
  cv.ellipse(m, new cv.Point(pyRound(c.cx * scale), pyRound(c.cy * scale)),
    new cv.Size(pyRound(c.major * scale * k / 2), pyRound(c.minor * scale * k / 2)), c.angle, 0, 360, new cv.Scalar(1), -1);
  const out = m.data.slice(); m.delete(); return out;
}

export class Photo {
  constructor(rgba, masks, cornea, confidence) {
    this.rgba = rgba; this.w = rgba.cols; this.h = rgba.rows;
    // Pixel data is copied out: when OpenCV's memory grows, an old view into it silently becomes empty.
    const g = new cv.Mat(); cv.cvtColor(rgba, g, cv.COLOR_RGBA2GRAY); this.grayMat = g; this.gray = g.data.slice();
    this.masks = masks; this.cornea = cornea; this.confidence = confidence;
  }
  oval() { return this._oval || (this._oval = ovalMask(this.w, this.h, this.cornea)); }
  iris() { if (!this._iris) { const o = this.oval(), p = this.masks.pupil; this._iris = o.map((v, i) => v && !p[i] ? 1 : 0); } return this._iris; }
  convert(code) { this._cv = this._cv || {}; if (!this._cv[code]) { const rgb = new cv.Mat(), m = new cv.Mat(); cv.cvtColor(this.rgba, rgb, cv.COLOR_RGBA2RGB); cv.cvtColor(rgb, m, code); rgb.delete(); this._cv[code] = m.data.slice(); m.delete(); } return this._cv[code]; }
  free() { this.grayMat.delete(); }
}

const r3 = v => Math.round(v * 1000) / 1000, r1 = v => Math.round(v * 10) / 10, r4 = v => Math.round(v * 10000) / 10000;
const sumMask = m => { let s = 0; for (let i = 0; i < m.length; i++) s += m[i]; return s; };
function fracWhere(region, test) { let n = 0, k = 0; for (let i = 0; i < region.length; i++) if (region[i]) { n++; if (test(i)) k++; } return n ? k / n : 0; }

/* ------------------------------------------------------------ the rules (same order as rules.py) */
// Each returns [passed, message_key, value, limit shown in the testing panel].

function eyeFound(p, cfg) {
  const r = cfg.eye_found, area = sumMask(p.masks.cornea) / (p.w * p.h);
  const ok = p.cornea !== null && area >= r.min_cornea_area_frac && p.confidence >= r.min_confidence;
  return [ok, 'eye_found', { cornea_area_frac: r4(area), confidence: r3(p.confidence) }, 'area ≥ ' + r.min_cornea_area_frac + ', confidence ≥ ' + r.min_confidence];
}

function distance(p, cfg, lens) {
  const [lo, hi] = cfg.lenses[lens].cornea_width_frac, frac = p.cornea.major / Math.max(p.w, p.h);
  return [true, null, r3(frac), 'none, usually ' + lo + '–' + hi];   // measured only: a sharp eye with enough pixels is fine at any distance
}

function resolution(p, cfg) {
  const px = p.cornea.major / (cfg.photo_scale || 1);      // in the full photo's pixels, also when a smaller copy is checked
  return [px >= cfg.min_cornea_px, 'low_resolution', Math.round(px), '≥ ' + cfg.min_cornea_px + ' px'];
}

// How much of the cornea's width lies outside the left or right edge (a photo taken too close). Top and bottom are left out:
// the lids cover them anyway, and good close-ups fill the height. The anterior photo only; the eye photo checks its white.
function corneaIn(p, cfg) {
  const { cx, major } = p.cornea, r = major / 2, out = Math.max(0, r - cx, cx + r - p.w) / major;
  return [out <= cfg.max_cornea_cut, 'cut_off', r3(out), '≤ ' + cfg.max_cornea_cut + ' of its width'];
}

function position(p, cfg) {
  const [lo, hi] = cfg.centre_box, x = p.cornea.cx / p.w, y = p.cornea.cy / p.h, lim = 'centre ' + lo + '–' + hi;
  // Back camera, no mirroring: an eye left of centre in the picture means move the phone left.
  if (x < lo) return [false, 'move_left', r3(x), lim];
  if (x > hi) return [false, 'move_right', r3(x), lim];
  if (y < lo) return [false, 'move_up', r3(y), lim];
  if (y > hi) return [false, 'move_down', r3(y), lim];
  return [true, null, [r3(x), r3(y)], lim];
}

function straight(p, cfg) { const v = p.cornea.minor / p.cornea.major; return [v >= cfg.min_roundness, 'not_straight', r3(v), 'roundness ≥ ' + cfg.min_roundness]; }

function eyelid(p, cfg) {
  const lim = '≥ ' + cfg.min_visible_cornea + ' visible';
  const m = cv.matFromArray(p.h, p.w, cv.CV_8U, p.masks.conjunctiva), cs = new cv.MatVector(), hier = new cv.Mat();
  cv.findContours(m, cs, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
  const pts = [];
  for (let i = 0; i < cs.size(); i++) { const c = cs.get(i); pts.push(...c.data32S); c.delete(); }
  m.delete(); cs.delete(); hier.delete();
  if (!pts.length) return [false, 'eyelid', 0, lim];
  const pm = cv.matFromArray(pts.length / 2, 1, cv.CV_32SC2, pts), hull = new cv.Mat(), open = cv.Mat.zeros(p.h, p.w, cv.CV_8U);
  cv.convexHull(pm, hull, false, true);
  const hv = new cv.MatVector(); hv.push_back(hull);
  cv.fillPoly(open, hv, new cv.Scalar(1));
  const o = p.oval(), od = open.data; let inside = 0, total = 0;
  for (let i = 0; i < o.length; i++) if (o[i]) { total++; if (od[i]) inside++; }
  pm.delete(); hull.delete(); open.delete(); hv.delete();
  const v = inside / Math.max(total, 1);
  return [v >= cfg.min_visible_cornea, 'eyelid', r3(v), lim];
}

/* Where to cut at or a little before v, so that the enlarged pixels fall where they would in the whole photo (v * s nearly whole). */
function cutStart(v, s) {
  let best = 0, off = 2;
  for (let i = Math.floor(v); i > 0 && i > v - 65; i--) { const e = Math.abs(i * s - Math.round(i * s)); if (e < off - 1e-9) { off = e; best = i; } }
  return best;
}

/** Sharpness of the iris and the cornea edge: fine detail (grain calmed) compared with coarse detail, with the cornea scaled to a fixed width. */
export function focusValue(grayMat, c, cfg) {
  const f = cfg.focus, s = f.cornea_width_px / c.major, small = new cv.Mat();
  // Only the part around the cornea is resized: a small eye would blow the whole photo up to over 1 GB.
  const r = 0.75 * c.major, W = grayMat.cols, H = grayMat.rows, x0 = cutStart(c.cx - r, s), y0 = cutStart(c.cy - r, s);
  const part = grayMat.roi(new cv.Rect(x0, y0, Math.min(W, Math.ceil(c.cx + r)) - x0, Math.min(H, Math.ceil(c.cy + r)) - y0));
  c = { ...c, cx: c.cx - x0, cy: c.cy - y0 };
  cv.resize(part, small, new cv.Size(0, 0), s, s, cv.INTER_AREA); part.delete();
  const outer = ovalMask(small.cols, small.rows, c, s, f.ring[1]), inner = ovalMask(small.cols, small.rows, c, s, f.ring[0]);
  const ring = outer.map((v, i) => v && !inner[i] ? 1 : 0), inside = ovalMask(small.cols, small.rows, c, s, 0.85);
  // light spots are left out: the edge of a spot is sharp even when the eye is not
  const g8 = small.data.slice(), hist = new Array(256).fill(0); let n = 0;
  for (let i = 0; i < g8.length; i++) if (inside[i]) { hist[g8[i]]++; n++; }
  const dark = n ? medianFromHist(hist, n) : 0, calm = new cv.Mat(), spots = cv.Mat.zeros(small.rows, small.cols, cv.CV_8U), wide = cv.Mat.ones(13, 13, cv.CV_8U);
  small.convertTo(small, cv.CV_32F); cv.GaussianBlur(small, calm, new cv.Size(0, 0), f.fine_blur);
  const k = calm.data32F, sp = spots.data; for (let i = 0; i < g8.length; i++) if (g8[i] >= f.spot_level || (inside[i] && k[i] >= dark + f.spot_above_iris)) sp[i] = 1;
  cv.dilate(spots, spots, wide); const lit = spots.data; n = 0; for (let i = 0; i < ring.length; i++) { if (lit[i]) ring[i] = 0; n += ring[i]; }
  spots.delete(); wide.delete();
  const spread = g => {      // how much detail there is in the ring
    const lap = new cv.Mat(); cv.Laplacian(g, lap, cv.CV_32F);
    const L = lap.data32F; let s1 = 0, s2 = 0;
    for (let i = 0; i < ring.length; i++) if (ring[i]) { s1 += L[i]; s2 += L[i] * L[i]; }
    lap.delete(); return s2 / n - (s1 / n) ** 2;
  };
  let v = 0; if (n >= 200) { v = spread(calm); cv.GaussianBlur(small, calm, new cv.Size(0, 0), f.coarse_blur); v /= spread(calm) + f.floor; }
  small.delete(); calm.delete(); return v;
}

function focus(p, cfg) {
  const f = cfg.focus, v = focusValue(p.grayMat, p.cornea, cfg);
  return [v >= f.min_sharpness, 'focus', r1(v), '≥ ' + f.min_sharpness];
}

function brightness(p, cfg) {
  const o = p.oval(), cj = p.masks.conjunctiva, pu = p.masks.pupil, g = p.gray; let n = 0, s = 0;
  for (let i = 0; i < g.length; i++) if ((o[i] || cj[i]) && !pu[i]) { n++; s += g[i]; }
  const m = n ? s / n : 0, [lo, hi] = cfg.brightness_range, lim = lo + '–' + hi;
  if (m < lo) return [false, 'too_dark', r1(m), lim];
  if (m > hi) return [false, 'too_bright', r1(m), lim];
  return [true, null, r1(m), lim];
}

function washedOut(p, cfg) { const r = cfg.washed_out, g = p.gray, v = fracWhere(p.iris(), i => g[i] >= r.level); return [v <= r.max_frac, 'too_bright', r3(v), '≤ ' + r.max_frac]; }
/** The photo's pixels on the white of the eye. */
function whitePixels(p) { const o = p.oval(), cj = p.masks.conjunctiva, w = []; for (let i = 0; i < o.length; i++) if (cj[i] && !o[i]) w.push(i); return w; }
/** The value that a quarter of the numbers lie below (whole numbers from lo up; same as numpy.percentile 25 'lower'). */
function lowQuarter(list, lo) { const h = new Array(512).fill(0); for (const v of list) h[v - lo]++; const k = Math.floor((list.length - 1) * 0.25); let c = 0; for (let v = 0; v < h.length; v++) { c += h[v]; if (c > k) return v + lo; } }

/** A real shadow: much of the cornea is dark, and part of the white too. A dark iris beside a bright white is its own colour. */
function shadow(p, cfg) {
  const r = cfg.shadow, g = p.gray, v = fracWhere(p.iris(), i => g[i] <= r.level), w = whitePixels(p), side = w.length >= 100 ? lowQuarter(w.map(i => g[i]), 0) : null;
  return [v <= r.max_frac || (side !== null && side >= r.min_white), 'too_dark', [r3(v), side], '≤ ' + r.max_frac + ', or white ≥ ' + r.min_white];
}

function glare(p, cfg) {
  const r = cfg.glare, hsv = p.convert(cv.COLOR_RGB2HSV);
  const v = fracWhere(p.oval(), i => hsv[i * 3 + 2] >= r.level && hsv[i * 3 + 1] <= r.max_saturation);
  return [v <= r.max_frac, 'glare', r3(v), '≤ ' + r.max_frac];
}

/** Only the palest part of the white counts, and more red than yellow always passes: a red eye is a finding, not coloured light. */
function colour(p, cfg) {
  const white = whitePixels(p), lim = 'yellow/blue ±' + cfg.colour.max_abs_b + ', or more red';
  if (white.length < 100) return [true, null, null, lim];   // not enough white visible to judge
  const lab = p.convert(cv.COLOR_RGB2Lab), hist = new Array(256).fill(0);
  for (const i of white) hist[lab[i * 3]]++;
  const med = medianFromHist(hist, white.length), bright = white.filter(i => lab[i * 3] >= med), cut = lowQuarter(bright.map(i => lab[i * 3 + 1]), 0);
  let n = 0, a = 0, b = 0;
  for (const i of bright) if (lab[i * 3 + 1] <= cut) { n++; a += lab[i * 3 + 1] - 128; b += lab[i * 3 + 2] - 128; }
  a /= n; b /= n;
  return [Math.abs(b) <= cfg.colour.max_abs_b || (b > 0 && b <= a), 'colour', [r1(b), r1(a)], lim];
}

export function medianFromHist(hist, n) {            // same as numpy.median for whole numbers
  const at = k => { let c = 0; for (let v = 0; v < hist.length; v++) { c += hist[v]; if (c > k) return v; } };
  return n % 2 ? at((n - 1) / 2) : (at(n / 2 - 1) + at(n / 2)) / 2;
}

export const RULE = { eyeFound, distance, resolution, position, straight, eyelid, focus, brightness, washedOut, shadow, glare, colour };

const RULES = [
  ['eye_found', eyeFound], ['distance', distance], ['resolution', resolution], ['cornea_in', corneaIn], ['position', position],
  ['straight', straight], ['eyelid', eyelid], ['focus', focus], ['brightness', brightness],
  ['washed_out', washedOut], ['shadow', shadow], ['glare', glare], ['colour', colour],
];

/**
 * Checks one frame or photo (RGBA cv.Mat). final=false is the live preview: it skips the resolution rule.
 * Returns { passed, message, results, rows, cornea }. message comes from the first failing rule,
 * as in Python; rows has every rule (also the ones after it) for the testing panel.
 */
export async function checkAnterior(rgba, cfg, lens, final, hint, spots) {
  const { masks, confidence } = await findEye(rgba, hint, spots);
  const cornea = fitCornea(masks.cornea, rgba.cols, rgba.rows);
  const p = new Photo(rgba, masks, cornea, confidence);
  const results = {}, rows = [], problems = []; let message = null;
  try {
    for (const [name, rule] of RULES) {
      if (name === 'resolution' && !final) continue;
      if (name !== 'eye_found' && !cornea) break;          // nothing to measure without a cornea
      const [ok, key, value, limit] = name === 'distance' ? rule(p, cfg, lens) : rule(p, cfg);
      const msg = ok ? '' : cfg.messages[key];
      rows.push({ name, key, value, limit, ok, msg });
      results[name] = value;
      if (!ok) problems.push([name, msg]);
      if (!ok && !message) message = msg;
      if (!ok && name === 'eye_found') break;
    }
  } finally { p.free(); }
  return { passed: !message, message: message || 'Photo OK.', results, rows, problems, cornea, w: rgba.cols, h: rgba.rows };
}
