/* Enhancement: level C sharpening, strongest on the lids, lashes, iris and cornea; lighter on the skin (saloni, 31 Dec).
 * The check runs on an enhanced copy (check.js), and the anterior crops and sharpened views are made the same way.
 * The photo itself is never changed. Crops keep the photo's own pixels (no resizing), and nothing is smoothed or
 * painted in: only the brightness channel is sharpened.
 */
import { cv, loadOpenCV } from './libs.js';
import { boxAround } from './anterior.js';

/* Level C (saloni's pick): unsharp mask on lightness only. sigma 1.5 px was chosen on photos about 1600 px long,
   so it grows with bigger photos to look the same. Differences under `floor` (grain) are left alone. */
const C = { sigma: 1.5, amount: 1.8, floor: 2, forLongSide: 1600 };

/* What is enhanced most: an oval around the cornea that takes in the eye, its lids and lashes, `across` cornea radii to each
   side and `down` radii up and down. Inside it: level C plus a little local contrast, which brings out the iris lines
   without adding grain (wide blur of 1/`wide` of the cornea width, never more than `most` grey levels, so the edge of
   the iris gets no halo). It fades out up to `end` times the oval; the skin outside gets only `around`. */
const EYE = { across: 2.6, down: 1.8, end: 1.35, around: 0.6, local: 0.8, wide: 40, most: 20 };

/* Lightness minus its wide blur. Blurred on a smaller copy: the blur is wide, and a big photo would be slow. */
function wideDetail(L, width, height, sigma) {
  const f = Math.min(1, 3 / sigma), small = new cv.Mat(), back = new cv.Mat();
  cv.resize(L, small, new cv.Size(Math.max(1, Math.round(width * f)), Math.max(1, Math.round(height * f))), 0, 0, cv.INTER_AREA);
  cv.GaussianBlur(small, small, new cv.Size(0, 0), sigma * f, sigma * f, cv.BORDER_DEFAULT);
  cv.resize(small, back, new cv.Size(width, height), 0, 0, cv.INTER_LINEAR);
  small.delete();
  return back;
}

/** Sharpens an ImageData in place. eye: { cx, cy, major } of the cornea in its pixels; without it, level C everywhere. */
export function sharpen(image, sigma, eye) {
  const rgba = cv.matFromImageData(image), rgb = new cv.Mat(), lab = new cv.Mat();
  cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB); rgba.delete();
  cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
  const n = image.width * image.height, L = new cv.Mat(image.height, image.width, cv.CV_32F), blur = new cv.Mat();
  { const l = L.data32F, d = lab.data; for (let i = 0; i < n; i++) l[i] = d[i * 3]; }
  cv.GaussianBlur(L, blur, new cv.Size(0, 0), sigma, sigma, cv.BORDER_DEFAULT);
  const wide = eye ? wideDetail(L, image.width, image.height, eye.major / EYE.wide) : null;
  { const l = L.data32F, b = blur.data32F, d = lab.data, w = wide && wide.data32F, W = image.width, r = eye ? eye.major / 2 : 1;
    for (let i = 0; i < n; i++) {
      let near = 0;      // 1 on the eye, lids and lashes, 0 on the skin around them
      if (eye) { const t = (EYE.end - Math.hypot((i % W - eye.cx) / (EYE.across * r), ((i / W | 0) - eye.cy) / (EYE.down * r))) / (EYE.end - 1); near = t >= 1 ? 1 : t <= 0 ? 0 : t * t * (3 - 2 * t); }
      const e = l[i] - b[i];
      let add = e >= C.floor || e <= -C.floor ? (eye ? EYE.around + (C.amount - EYE.around) * near : C.amount) * e : 0;
      if (near) add += EYE.local * near * Math.max(-EYE.most, Math.min(EYE.most, l[i] - w[i]));
      if (add) { const v = l[i] + add; d[i * 3] = v < 0 ? 0 : v > 255 ? 255 : v | 0; }
    } }
  if (wide) wide.delete();
  cv.cvtColor(lab, rgb, cv.COLOR_Lab2RGB);
  const out = image.data, d = rgb.data; for (let i = 0; i < n; i++) { out[i * 4] = d[i * 3]; out[i * 4 + 1] = d[i * 3 + 1]; out[i * 4 + 2] = d[i * 3 + 2]; }
  rgb.delete(); lab.delete(); L.delete(); blur.delete();
  return image;
}

const toBlob = canvas => new Promise((ok, no) => canvas.toBlob(b => b ? ok(b) : no(new Error('The picture could not be saved.')), 'image/jpeg', 0.95));

/* Sharpening a very large picture takes more memory than a phone has, so a view is at most this many pixels. */
const VIEW_PIXELS = 12.5e6;      // a 12 megapixel phone photo is never shrunk

/* One box of the photo, sharpened, as a JPEG. */
async function piece(source, box, sigma, label, cornea) {
  const s = Math.min(1, Math.sqrt(VIEW_PIXELS / (box.w * box.h))), w = Math.round(box.w * s), h = Math.round(box.h * s);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(source, box.x, box.y, box.w, box.h, 0, 0, w, h);
  const eye = cornea && { cx: (cornea.cx - box.x) * s, cy: (cornea.cy - box.y) * s, major: cornea.major * s };
  x.putImageData(sharpen(x.getImageData(0, 0, w, h), sigma * s, eye), 0, 0);
  const blob = await toBlob(c); c.width = 0;
  return { label, blob, w, h };
}

/* The two anterior crops around the cornea: the eye, and the cornea with the iris. */
async function crops(source, cornea, sigma, note) {
  const W = source.width, H = source.height, d = cornea.major;
  return [
    await piece(source, boxAround(cornea.cx, cornea.cy, 3.3 * d, 3.3 * d / 1.5, W, H), sigma, 'Eye crop' + note, cornea),
    await piece(source, boxAround(cornea.cx, cornea.cy, 1.3 * d, 1.3 * d * 0.94, W, H), sigma, 'Cornea and iris close-up' + note, cornea),
  ];
}

const sigmaFor = (w, h) => C.sigma * Math.max(1, Math.max(w, h) / C.forLongSide);

/** Level C on a whole ImageData, in place (the picture on the intake screen and the enhanced view). */
export async function levelC(image, eye) { await loadOpenCV(); return sharpen(image, sigmaFor(image.width, image.height), eye); }

/**
 * kind 'antL' / 'antR': eye crop and close-up, sharpened. kind 'eyeL' / 'eyeR': the whole photo, sharpened.
 * cornea: from the check, in the photo's pixels. Returns [{ label, blob, w, h }].
 */
export async function makeViews({ kind, photo, cornea }) {
  await loadOpenCV();
  const one = await createImageBitmap(photo, { imageOrientation: 'from-image' }), sigma = sigmaFor(one.width, one.height);
  try {
    if (kind.startsWith('ant') && cornea) return await crops(one, cornea, sigma, ', sharpened');
    return [await piece(one, { x: 0, y: 0, w: one.width, h: one.height }, sigma, 'Sharpened', cornea)];
  } finally { one.close(); }
}
