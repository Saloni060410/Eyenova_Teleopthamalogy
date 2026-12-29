/* Eye photo check: one eye at a time (left, then right), the whole eye with its eyelids.
 * Phone copy of pipeline/whole_eye.py.
 *
 * The same eye-finding model and rules as the anterior photo run on the photo, with the "whole_eye"
 * values from rules_config.json, plus two checks of its own: the whole eye is in the photo (the
 * white of the eye is not cut off at the photo edge) and the patient looks straight (the cornea
 * sits in the middle of the visible white). The app cannot tell a left eye from a right eye; the
 * health worker picks "Take left" or "Take right".
 */
import { findEye, fitCornea, Photo, RULE } from './anterior.js';

const r3 = v => Math.round(v * 1000) / 1000;

function mergedConfig(cfg) {
  const r = { ...cfg };
  for (const [k, v] of Object.entries(cfg.whole_eye)) if (k !== 'messages') r[k] = v;
  r.messages = { ...cfg.messages, ...cfg.whole_eye.messages };
  return r;
}

/** The visible white's box [x0, y0, x1, y1], and which way the eye lies (0: across, x; 1: up-down, y). */
function whiteExtent(p) {
  const m = p.masks.conjunctiva, w = p.w; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < m.length; i++) if (m[i]) { const x = i % w, y = (i / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x0 === Infinity) return [null, 0];
  return [[x0, y0, x1, y1], x1 - x0 >= y1 - y0 ? 0 : 1];
}

export async function checkWholeEye(rgba, cfg, final) {
  const r = mergedConfig(cfg), { masks, confidence } = await findEye(rgba);
  const p = new Photo(rgba, masks, fitCornea(masks.cornea, rgba.cols, rgba.rows), confidence);
  let box = null, axis = 0;

  const distance = () => {
    const [lo, hi] = r.cornea_width_frac, fr = r3(p.cornea.major / Math.max(p.w, p.h)), lim = lo + '–' + hi + ' of the long side';
    if (fr < lo) return [false, 'too_far', fr, lim];
    if (fr > hi) return [false, 'too_close', fr, lim];
    return [true, null, fr, lim];
  };
  const inFrame = () => {   // both ends of the white, along the eye's long side, stay off the photo edge
    const lim = '≥ ' + r.min_edge_margin + ' from the edge';
    if (!box) return [true, null, null, lim];
    const size = axis === 0 ? p.w : p.h, m = r3(Math.min(box[axis], size - 1 - box[axis + 2]) / size);
    return [m >= r.min_edge_margin, 'cut_off', m, lim];
  };
  const gaze = () => {      // where the cornea sits between the ends of the visible white
    const [a, b] = r.gaze_centre, lim = a + '–' + b;
    if (!box) return [true, null, 0.5, lim];
    const lo = box[axis], hi = box[axis + 2], c = axis === 0 ? p.cornea.cx : p.cornea.cy, t = r3((c - lo) / Math.max(hi - lo, 1));
    return [t >= a && t <= b, 'not_straight', t, lim];
  };

  const CHECKS = [
    ['eye_found', () => RULE.eyeFound(p, r)], ['looks_like_eye', () => RULE.looksLikeEye(p, r)], ['distance', distance], ['in_frame', inFrame],
    ['resolution', () => RULE.resolution(p, r)], ['position', () => RULE.position(p, r)],
    ['straight', () => RULE.straight(p, r)], ['gaze', gaze], ['eyelid', () => RULE.eyelid(p, r)],
    ['focus', () => RULE.focus(p, r)], ['brightness', () => RULE.brightness(p, r)], ['washed_out', () => RULE.washedOut(p, r)],
    ['shadow', () => RULE.shadow(p, r)], ['glare', () => RULE.glare(p, r)], ['colour', () => RULE.colour(p, r)],
  ];
  const results = {}, rows = [], problems = []; let message = null;
  try {
    [box, axis] = whiteExtent(p);
    for (const [name, fn] of CHECKS) {
      if (name === 'resolution' && !final) continue;
      const [ok, key, value, limit] = fn();
      const msg = ok ? '' : r.messages[key];
      rows.push({ name, value, limit, ok, msg });
      results[name] = value;
      if (!ok) problems.push([name, msg]);
      if (!ok && !message) message = msg;
      if (!ok && (name === 'eye_found' || name === 'looks_like_eye')) break;
    }
  } finally { p.free(); }
  return { passed: !message, message: message || 'Photo OK.', results, rows, problems, corneas: p.cornea ? [p.cornea] : [], w: p.w, h: p.h };
}
