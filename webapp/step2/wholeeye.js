/* Eye photo check: a close-up of both eyes only. Phone copy of pipeline/two_eyes.py.
 *
 * The photo is split in two along its long side, so each half holds one eye. The same eye-finding
 * model and rules as the anterior photo run on each half, plus checks on the pair. A whole-face
 * photo fails as "move closer", because the eyes are too small. Thresholds: "whole_eye" in
 * rules_config.json, which replaces the anterior values it names.
 */
import { cv } from './libs.js';
import { findEye, fitCornea, Photo, RULE } from './anterior.js';

const r3 = v => Math.round(v * 1000) / 1000;

function mergedConfig(cfg) {
  const r = { ...cfg };
  for (const [k, v] of Object.entries(cfg.whole_eye)) if (k !== 'messages') r[k] = v;
  r.messages = { ...cfg.messages, ...cfg.whole_eye.messages };
  return r;
}

/** Run an anterior rule on both eyes; the first eye that fails gives the message. */
function each(eyes, rule, r) {
  const out = eyes.map(e => rule(e.p, r)), bad = out.find(o => !o[0]);
  return [!bad, bad ? bad[1] : null, out.map(o => o[2]), out[0][3]];
}

export async function checkWholeEye(rgba, cfg, final) {
  const r = mergedConfig(cfg), W = rgba.cols, H = rgba.rows, axis = W >= H ? 0 : 1;   // axis 0: side by side (x), 1: one above the other (y)
  const rects = axis === 0 ? [new cv.Rect(0, 0, W >> 1, H), new cv.Rect(W >> 1, 0, W - (W >> 1), H)]
                           : [new cv.Rect(0, 0, W, H >> 1), new cv.Rect(0, H >> 1, W, H - (H >> 1))];
  const eyes = [];
  for (const rc of rects) {
    const view = rgba.roi(rc), half = view.clone(); view.delete();
    const { masks, confidence } = await findEye(half);
    eyes.push({ p: new Photo(half, masks, fitCornea(masks.cornea, rc.width, rc.height), confidence), half, ox: rc.x, oy: rc.y });
  }
  const centres = eyes.map(e => e.p.cornea ? [e.p.cornea.cx + e.ox, e.p.cornea.cy + e.oy] : null);

  const distance = () => {
    const [lo, hi] = r.cornea_width_frac, fr = eyes.map(e => r3(e.p.cornea.major / Math.max(W, H))), lim = lo + '–' + hi + ' of the long side';
    if (Math.min(...fr) < lo) return [false, 'too_far', fr, lim];
    if (Math.max(...fr) > hi) return [false, 'too_close', fr, lim];
    return [true, null, fr, lim];
  };
  const resolution = () => { const px = Math.min(...eyes.map(e => e.p.cornea.major)); return [px >= r.min_cornea_px, 'low_resolution', Math.round(px), '≥ ' + r.min_cornea_px + ' px']; };
  const position = () => {
    const [lo, hi] = r.centre_box, x = (centres[0][0] + centres[1][0]) / 2 / W, y = (centres[0][1] + centres[1][1]) / 2 / H, v = [r3(x), r3(y)], lim = 'centre ' + lo + '–' + hi;
    for (const [q, low, high] of [[x, 'move_left', 'move_right'], [y, 'move_up', 'move_down']]) {
      if (q < lo) return [false, low, v, lim];
      if (q > hi) return [false, high, v, lim];
    }
    return [true, null, v, lim];
  };
  const level = () => {
    const [a, b] = centres, t = Math.abs(b[1 - axis] - a[1 - axis]) / Math.max(Math.abs(b[axis] - a[axis]), 1);
    return [t <= r.max_tilt, 'tilted', r3(t), '≤ ' + r.max_tilt];
  };
  const gaze = () => {   // where the cornea sits between the ends of the visible white, along the eye's long axis
    const ts = eyes.map(e => {
      const m = e.p.masks.conjunctiva, w = e.p.w; let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < m.length; i++) if (m[i]) { const q = axis === 0 ? i % w : (i / w) | 0; if (q < lo) lo = q; if (q > hi) hi = q; }
      if (lo === Infinity) return 0.5;
      return r3(((axis === 0 ? e.p.cornea.cx : e.p.cornea.cy) - lo) / Math.max(hi - lo, 1));
    });
    const [lo, hi] = r.gaze_centre;
    return [ts.every(t => t >= lo && t <= hi), 'not_straight', ts, lo + '–' + hi];
  };

  const CHECKS = [
    ['eye_found', () => each(eyes, RULE.eyeFound, r)], ['distance', distance], ['resolution', resolution],
    ['position', position], ['level', level], ['straight', () => each(eyes, RULE.straight, r)], ['gaze', gaze],
    ['eyelid', () => each(eyes, RULE.eyelid, r)], ['focus', () => each(eyes, RULE.focus, r)],
    ['brightness', () => each(eyes, RULE.brightness, r)], ['washed_out', () => each(eyes, RULE.washedOut, r)],
    ['shadow', () => each(eyes, RULE.shadow, r)], ['glare', () => each(eyes, RULE.glare, r)], ['colour', () => each(eyes, RULE.colour, r)],
  ];
  const results = {}, rows = [], problems = []; let message = null;
  try {
    for (const [name, fn] of CHECKS) {
      if (name === 'resolution' && !final) continue;
      if (name !== 'eye_found' && centres.includes(null)) break;
      const [ok, key, value, limit] = fn();
      const msg = ok ? '' : r.messages[key];
      rows.push({ name, value, limit, ok, msg });
      results[name] = value;
      if (!ok) problems.push([name, msg]);
      if (!ok && !message) message = msg;
      if (!ok && name === 'eye_found') break;
    }
  } finally { eyes.forEach(e => { e.p.free(); e.half.delete(); }); }
  const corneas = eyes.map(e => e.p.cornea && { ...e.p.cornea, cx: e.p.cornea.cx + e.ox, cy: e.p.cornea.cy + e.oy });
  return { passed: !message, message: message || 'Photo OK.', results, rows, problems, corneas, w: W, h: H };
}
