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

/** Runs the model on an RGBA image (cv.Mat). Returns masks at the image's own size. */
export async function findEye(rgba) {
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
    const g = new cv.Mat(); cv.cvtColor(rgba, g, cv.COLOR_RGBA2GRAY); this.grayMat = g; this.gray = g.data;
    this.masks = masks; this.cornea = cornea; this.confidence = confidence;
  }
  oval() { return this._oval || (this._oval = ovalMask(this.w, this.h, this.cornea)); }
  iris() { if (!this._iris) { const o = this.oval(), p = this.masks.pupil; this._iris = o.map((v, i) => v && !p[i] ? 1 : 0); } return this._iris; }
  convert(code) { this._cv = this._cv || {}; if (!this._cv[code]) { const rgb = new cv.Mat(), m = new cv.Mat(); cv.cvtColor(this.rgba, rgb, cv.COLOR_RGBA2RGB); cv.cvtColor(rgb, m, code); rgb.delete(); this._cv[code] = m; } return this._cv[code].data; }
  free() { this.grayMat.delete(); Object.values(this._cv || {}).forEach(m => m.delete()); }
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

// Share of white-of-eye pixels just outside the cornea, on both sides (same as white_sides in rules.py)
function whiteSides(p) {
  const c = p.cornea, w = p.w, h = p.h, r = c.major / 2, conj = p.masks.conjunctiva;
  const band = (dx, dy) => {
    let [x0, x1] = dx ? [c.cx + dx * r * 1.05, c.cx + dx * r * 1.6] : [c.cx - r * 0.5, c.cx + r * 0.5];
    let [y0, y1] = dy ? [c.cy + dy * r * 1.05, c.cy + dy * r * 1.6] : [c.cy - r * 0.5, c.cy + r * 0.5];
    if (x0 > x1) [x0, x1] = [x1, x0];
    if (y0 > y1) [y0, y1] = [y1, y0];
    const X0 = Math.max(0, Math.trunc(x0)), X1 = Math.min(w, Math.trunc(x1)), Y0 = Math.max(0, Math.trunc(y0)), Y1 = Math.min(h, Math.trunc(y1));
    if (X1 <= X0 || Y1 <= Y0) return 1;
    let s = 0; for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) s += conj[y * w + x] ? 1 : 0;
    return s / ((X1 - X0) * (Y1 - Y0));
  };
  return Math.max(Math.min(band(-1, 0), band(1, 0)), Math.min(band(0, -1), band(0, 1)));
}

// A pupil inside the cornea near its centre, and white of the eye on both sides: a coin or cap has neither
function looksLikeEye(p, cfg) {
  const r = cfg.looks_like_eye, oval = p.oval(), pup = p.masks.pupil, w = p.w;
  let n = 0, k = 0, sx = 0, sy = 0;
  for (let i = 0; i < oval.length; i++) if (oval[i]) { n++; if (pup[i]) { k++; sx += i % w; sy += (i / w) | 0; } }
  const frac = n ? k / n : 0, off = k ? Math.hypot(sx / k - p.cornea.cx, sy / k - p.cornea.cy) / p.cornea.major : 1, white = whiteSides(p);
  const ok = frac >= r.min_pupil_frac && off <= r.max_pupil_offset && white >= r.min_white_sides;
  return [ok, 'not_an_eye', { pupil: r3(frac), pupil_offset: r3(off), white_sides: r3(white) },
    'pupil ≥ ' + r.min_pupil_frac + ' of cornea, off-centre ≤ ' + r.max_pupil_offset + ', white both sides ≥ ' + r.min_white_sides];
}

function distance(p, cfg, lens) {
  const [lo, hi] = cfg.lenses[lens].cornea_width_frac, frac = p.cornea.major / Math.max(p.w, p.h);
  const lim = lo + '–' + hi + ' of the long side';
  if (frac < lo) return [false, 'too_far', r3(frac), lim];
  if (frac > hi) return [false, 'too_close', r3(frac), lim];
  return [true, null, r3(frac), lim];
}

function resolution(p, cfg) { return [p.cornea.major >= cfg.min_cornea_px, 'low_resolution', Math.round(p.cornea.major), '≥ ' + cfg.min_cornea_px + ' px']; }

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

function focus(p, cfg) {
  const f = cfg.focus, c = p.cornea, s = f.cornea_width_px / c.major, small = new cv.Mat();
  cv.resize(p.grayMat, small, new cv.Size(0, 0), s, s, cv.INTER_AREA);
  const outer = ovalMask(small.cols, small.rows, c, s, f.ring[1]), inner = ovalMask(small.cols, small.rows, c, s, f.ring[0]);
  const lap = new cv.Mat(); cv.Laplacian(small, lap, cv.CV_64F);
  const L = lap.data64F; let n = 0, s1 = 0, s2 = 0;
  for (let i = 0; i < outer.length; i++) if (outer[i] && !inner[i]) { n++; s1 += L[i]; s2 += L[i] * L[i]; }
  small.delete(); lap.delete();
  const v = n ? s2 / n - (s1 / n) ** 2 : 0;
  return [v >= f.min_laplacian_var, 'focus', r1(v), '≥ ' + f.min_laplacian_var];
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
function shadow(p, cfg) { const r = cfg.shadow, g = p.gray, v = fracWhere(p.iris(), i => g[i] <= r.level); return [v <= r.max_frac, 'too_dark', r3(v), '≤ ' + r.max_frac]; }

function glare(p, cfg) {
  const r = cfg.glare, hsv = p.convert(cv.COLOR_RGB2HSV);
  const v = fracWhere(p.oval(), i => hsv[i * 3 + 2] >= r.level && hsv[i * 3 + 1] <= r.max_saturation);
  return [v <= r.max_frac, 'glare', r3(v), '≤ ' + r.max_frac];
}

function colour(p, cfg) {
  const o = p.oval(), cj = p.masks.conjunctiva, white = [];
  for (let i = 0; i < o.length; i++) if (cj[i] && !o[i]) white.push(i);
  const lim = '|b*| ≤ ' + cfg.colour.max_abs_b;
  if (white.length < 100) return [true, null, null, lim];   // not enough white visible to judge
  const lab = p.convert(cv.COLOR_RGB2Lab), hist = new Array(256).fill(0);
  for (const i of white) hist[lab[i * 3]]++;
  const med = medianFromHist(hist, white.length);
  let n = 0, s = 0;
  for (const i of white) if (lab[i * 3] >= med) { n++; s += lab[i * 3 + 2] - 128; }
  const b = s / n;
  return [Math.abs(b) <= cfg.colour.max_abs_b, 'colour', r1(b), lim];
}

export function medianFromHist(hist, n) {            // same as numpy.median for whole numbers
  const at = k => { let c = 0; for (let v = 0; v < hist.length; v++) { c += hist[v]; if (c > k) return v; } };
  return n % 2 ? at((n - 1) / 2) : (at(n / 2 - 1) + at(n / 2)) / 2;
}

export const RULE = { eyeFound, looksLikeEye, distance, resolution, position, straight, eyelid, focus, brightness, washedOut, shadow, glare, colour };

const RULES = [
  ['eye_found', eyeFound], ['looks_like_eye', looksLikeEye], ['distance', distance], ['resolution', resolution], ['position', position],
  ['straight', straight], ['eyelid', eyelid], ['focus', focus], ['brightness', brightness],
  ['washed_out', washedOut], ['shadow', shadow], ['glare', glare], ['colour', colour],
];

/**
 * Checks one frame or photo (RGBA cv.Mat). final=false is the live preview: it skips the resolution rule.
 * Returns { passed, message, results, rows, cornea }. message comes from the first failing rule,
 * as in Python; rows has every rule (also the ones after it) for the testing panel.
 */
export async function checkAnterior(rgba, cfg, lens, final) {
  const { masks, confidence } = await findEye(rgba);
  const cornea = fitCornea(masks.cornea, rgba.cols, rgba.rows);
  const p = new Photo(rgba, masks, cornea, confidence);
  const results = {}, rows = [], problems = []; let message = null;
  try {
    for (const [name, rule] of RULES) {
      if (name === 'resolution' && !final) continue;
      if (name !== 'eye_found' && !cornea) break;          // nothing to measure without a cornea
      const [ok, key, value, limit] = name === 'distance' ? rule(p, cfg, lens) : rule(p, cfg);
      const msg = ok ? '' : cfg.messages[key];
      rows.push({ name, value, limit, ok, msg });
      results[name] = value;
      if (!ok) problems.push([name, msg]);
      if (!ok && !message) message = msg;
      if (!ok && (name === 'eye_found' || name === 'looks_like_eye')) break;
    }
  } finally { p.free(); }
  return { passed: !message, message: message || 'Photo OK.', results, rows, problems, cornea, w: rgba.cols, h: rgba.rows };
}
