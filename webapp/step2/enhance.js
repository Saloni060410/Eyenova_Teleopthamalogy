/* The extra pictures made from a photo that has passed the check: the anterior crops and level C sharpening.
 * The photo itself is never changed; these are added beside it. Crops keep the photo's own pixels (no resizing),
 * and nothing is smoothed or painted in: only the brightness channel is sharpened.
 */
import { cv, loadOpenCV } from './libs.js';
import { boxAround } from './anterior.js';

/* Level C (saloni's pick): unsharp mask on lightness only. sigma 1.5 px was chosen on photos about 1600 px long,
   so it grows with bigger photos to look the same. Differences under `floor` (grain) are left alone. */
const C = { sigma: 1.5, amount: 1.8, floor: 2, forLongSide: 1600 };

/** Sharpens an ImageData in place. */
export function sharpen(image, sigma) {
  const rgba = cv.matFromImageData(image), rgb = new cv.Mat(), lab = new cv.Mat();
  cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB); rgba.delete();
  cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
  const n = image.width * image.height, L = new cv.Mat(image.height, image.width, cv.CV_32F), blur = new cv.Mat();
  { const l = L.data32F, d = lab.data; for (let i = 0; i < n; i++) l[i] = d[i * 3]; }
  cv.GaussianBlur(L, blur, new cv.Size(0, 0), sigma, sigma, cv.BORDER_DEFAULT);
  { const l = L.data32F, b = blur.data32F, d = lab.data;
    for (let i = 0; i < n; i++) { const e = l[i] - b[i]; if (e >= C.floor || e <= -C.floor) { const v = l[i] + C.amount * e; d[i * 3] = v < 0 ? 0 : v > 255 ? 255 : v | 0; } } }
  cv.cvtColor(lab, rgb, cv.COLOR_Lab2RGB);
  const out = image.data, d = rgb.data; for (let i = 0; i < n; i++) { out[i * 4] = d[i * 3]; out[i * 4 + 1] = d[i * 3 + 1]; out[i * 4 + 2] = d[i * 3 + 2]; }
  rgb.delete(); lab.delete(); L.delete(); blur.delete();
  return image;
}

const toBlob = canvas => new Promise((ok, no) => canvas.toBlob(b => b ? ok(b) : no(new Error('The picture could not be saved.')), 'image/jpeg', 0.95));

/* One box of the photo, sharpened, as a JPEG. */
async function piece(source, box, sigma, label) {
  const c = document.createElement('canvas'); c.width = box.w; c.height = box.h;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(source, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  x.putImageData(sharpen(x.getImageData(0, 0, box.w, box.h), sigma), 0, 0);
  const blob = await toBlob(c); c.width = 0;
  return { label, blob, w: box.w, h: box.h };
}

/* The two anterior crops around the cornea: the eye, and the cornea with the iris. */
async function crops(source, cornea, sigma, note) {
  const W = source.width, H = source.height, d = cornea.major;
  return [
    await piece(source, boxAround(cornea.cx, cornea.cy, 3.3 * d, 3.3 * d / 1.5, W, H), sigma, 'Eye crop' + note),
    await piece(source, boxAround(cornea.cx, cornea.cy, 1.3 * d, 1.3 * d * 0.94, W, H), sigma, 'Cornea and iris close-up' + note),
  ];
}

/**
 * kind 'antL' / 'antR': eye crop and close-up, sharpened. With a combined burst photo they come from it, plus the
 * close-up of the single shot to compare. kind 'eyeL' / 'eyeR': the whole photo, sharpened only.
 * cornea: from the check, in the photo's pixels. Returns [{ label, blob, w, h }].
 */
export async function makeViews({ kind, photo, combined, cornea }) {
  await loadOpenCV();
  const bitmap = b => createImageBitmap(b, { imageOrientation: 'from-image' });
  const one = await bitmap(photo), sigma = C.sigma * Math.max(1, Math.max(one.width, one.height) / C.forLongSide);
  const whole = { x: 0, y: 0, w: one.width, h: one.height };
  try {
    if (!kind.startsWith('ant') || !cornea) return [await piece(one, whole, sigma, 'Sharpened')];
    if (!combined) return await crops(one, cornea, sigma, ', sharpened');
    const many = await bitmap(combined);
    const out = await crops(many, cornea, sigma, ', 10 shots combined, sharpened'); many.close();
    out.push((await crops(one, cornea, sigma, ', single shot, sharpened'))[1]);
    return out;
  } finally { one.close(); }
}
