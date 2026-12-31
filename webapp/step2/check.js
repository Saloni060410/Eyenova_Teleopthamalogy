/* Photo check for the intake photos (left and right eye photo, left and right anterior photo).
 *
 * The camera screen itself is in the page (eyeCamera). This module holds what it and the page need:
 * the back camera, the eye-finding model, the rules of rules_config.json and the test record.
 *
 * Two finders work together: the model draws the outlines the rules measure, and the OpenCV Haar detector
 * in the page (eyeSeek) must also see an eye there, which stops round objects from passing as eyes.
 */
import { BASE, cv, loadOpenCV, loadConfig } from './libs.js';
import { loadEyeFinder, checkAnterior, findEye, fitCornea, focusValue, boxAround } from './anterior.js';
import { checkWholeEye } from './wholeeye.js';
import { levelC } from './enhance.js';

const LOG_KEY = 'eyenovaStep2Log';
const FRONT_CAMERA = 'The front camera is open. This photo must be taken with the back camera. Close this screen, switch to the back camera and try again.';

const isAnt = kind => kind.startsWith('ant');   // antL, antR: anterior close-up; eyeL, eyeR: whole eye
const loaded = {};
export async function prepare(kind) {
  await loadOpenCV();
  const cfg = await loadConfig();
  loaded.model = loaded.model || loadEyeFinder(BASE + 'step2/eye_finder.onnx').catch(e => { loaded.model = null; throw e; });
  await loaded.model;
  return cfg;
}

/* ------------------------------------------------------------ back camera only */

/** lens 'iphone': the phone's own macro, which is its Ultra Wide camera. Any other lens: the main camera, under the clip-on lens. */
export async function openBackCamera(lens) {
  if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) || !window.isSecureContext) throw new Error('This browser cannot open the camera here.');
  const size = { width: { ideal: 4032 }, height: { ideal: 3024 } };
  const open = video => navigator.mediaDevices.getUserMedia({ video, audio: false });
  const name = lens === 'iphone' ? /^back ultra wide camera$/i : /^back camera$/i;
  const find = async () => (await navigator.mediaDevices.enumerateDevices()).find(d => d.kind === 'videoinput' && name.test(d.label.trim()));
  // Opening takes a while, so the camera is opened once where it can be: straight by the id it had last time.
  const key = 'eyenovaCamera:' + (lens === 'iphone' ? 'ultrawide' : 'main'), shut = s => s.getTracks().forEach(t => t.stop());
  const known = ((await find().catch(() => null)) || {}).deviceId || localStorage.getItem(key);
  let stream = null;
  if (known) {
    stream = await open({ deviceId: { exact: known }, ...size }).catch(() => null);      // an old id: found again below
    if (stream && !name.test(stream.getVideoTracks()[0].label.trim())) { shut(stream); stream = null; }
  }
  let main = stream && { deviceId: known };
  if (!stream) {
    try { stream = await open({ facingMode: { exact: 'environment' }, ...size }); }
    catch (e) {
      if (e.name === 'NotAllowedError') throw new Error('The camera is blocked. Allow the camera for this page in the browser settings.');
      if (e.name === 'OverconstrainedError' || e.name === 'NotFoundError') throw new Error('No back camera was found. Use a phone and its back camera.');
      throw new Error('The camera could not be opened.');
    }
    // iPhone: name the camera, because the multi-camera switches lenses by itself.
    main = await find();
    if (lens === 'iphone' && !main) { shut(stream); throw new Error('The iPhone macro camera was not found on this phone. Choose the power of the clip-on macro lens instead.'); }
    if (main && stream.getVideoTracks()[0].getSettings().deviceId !== main.deviceId) {
      shut(stream);
      stream = await open({ deviceId: { exact: main.deviceId }, ...size });
    }
  }
  // Check which camera really opened.
  const track = stream.getVideoTracks()[0], st = track.getSettings(), label = track.label || '';
  const front = st.facingMode === 'user' || /front|facetime|user/i.test(label);
  const back = st.facingMode === 'environment' || /back|rear|environment/i.test(label);
  if (front || !back) { shut(stream); throw new Error(FRONT_CAMERA); }
  if (main) localStorage.setItem(key, main.deviceId);
  return { stream, label: label || 'back camera' };
}

/* ------------------------------------------------------------ testing record (CSV) */

function readLog() { try { return JSON.parse(localStorage.getItem(LOG_KEY)) || []; } catch (e) { return []; } }
function addLog(row) { const l = readLog(); l.push(row); localStorage.setItem(LOG_KEY, JSON.stringify(l.slice(-2000))); }
export function logCount() { return readLog().length; }
export function clearLog() { localStorage.removeItem(LOG_KEY); }
export function downloadLog() {
  const rows = readLog(); if (!rows.length) return false;
  const keys = [...new Set(rows.flatMap(r => Object.keys(r)))];
  const cell = v => { const s = v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const csv = [keys.join(','), ...rows.map(r => keys.map(k => cell(r[k])).join(','))].join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = 'eyenova_step2_tests_' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.csv'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000); return true;
}
const PHOTO_NAMES = { ant: 'anterior', antL: 'left anterior', antR: 'right anterior', eyeL: 'left eye', eyeR: 'right eye' };
/** Marks the last attempt for this photo as used by the doctor although it failed, for tuning the limits. */
export function logUsedAnyway(kind) {
  const l = readLog(), name = PHOTO_NAMES[kind];
  for (let i = l.length - 1; i >= 0; i--) if (l[i].photo === name) { l[i].used_anyway = 'yes'; localStorage.setItem(LOG_KEY, JSON.stringify(l)); return; }
}
function logAttempt(kind, lens, camera, trigger, r) {
  const row = { time: new Date().toISOString(), photo: PHOTO_NAMES[kind] || kind, enhanced: r.enhanced ? 'yes' : 'no', lens: lens === 'iphone' ? 'iPhone macro' : isAnt(kind) ? '+' + lens : '', camera, trigger,
    width: r.w, height: r.h, passed: r.passed ? 'yes' : 'no', message: r.message };
  r.rows.forEach(x => { row[x.name] = x.value; });
  addLog(row);
}

/* ------------------------------------------------------------ checking a picture */

function frameToMat(source, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(source, 0, 0, w, h);
  return { canvas: c, mat: cv.matFromImageData(x.getImageData(0, 0, w, h)) };
}

async function check(kind, source, w, h, cfg, lens, final, hint, spots) {
  const { canvas, mat } = frameToMat(source, w, h);
  try { return { canvas, result: isAnt(kind) ? await checkAnterior(mat, cfg, lens, final, hint, spots) : await checkWholeEye(mat, cfg, final, hint, spots) }; }
  finally { mat.delete(); }
}

const corneaOf = r => r.cornea || (r.corneas && r.corneas[0]) || null;

/** What the phone wrote into a JPEG (EXIF): the camera's name, when the picture was taken (a Date) and the digital
 *  zoom. Anything the phone did not write is '' , null or 1. */
export async function photoInfo(file) {
  const info = { lens: '', taken: null, zoom: 1 };
  try {
    const v = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
    if (v.getUint16(0) !== 0xFFD8) return info;
    for (let o = 2; o + 4 < v.byteLength;) {
      const m = v.getUint16(o), len = v.getUint16(o + 2);
      if (m === 0xFFE1 && v.getUint32(o + 4) === 0x45786966) {          // "Exif"
        const t = o + 10, le = v.getUint16(t) === 0x4949, u16 = x => v.getUint16(x, le), u32 = x => v.getUint32(x, le);
        const str = (n, off) => { let r = ''; for (let i = 0; i < n - 1 && t + off + i < v.byteLength; i++) r += String.fromCharCode(v.getUint8(t + off + i)); return r; };
        const find = (ifd, tag) => { const n = u16(t + ifd); for (let i = 0; i < n; i++) { const e = t + ifd + 2 + i * 12; if (u16(e) === tag) return e; } return 0; };
        const ex = find(u32(t + 4), 0x8769); if (!ex) return info;
        const sub = u32(ex + 8), text = tag => { const e = find(sub, tag); if (!e) return ''; const n = u32(e + 4); return n <= 4 ? str(n, e + 8 - t) : str(n, u32(e + 8)); };
        info.lens = text(0xA434);                                          // LensModel
        const d = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(text(0x9003));      // DateTimeOriginal, the phone's own time
        if (d) info.taken = new Date(d[1], d[2] - 1, d[3], d[4], d[5], d[6]);
        const z = find(sub, 0xA404);                                        // DigitalZoomRatio
        if (z) { const at = t + u32(z + 8), den = u32(at + 4); if (den && u32(at)) info.zoom = u32(at) / den; }
        return info;
      }
      if ((m & 0xFF00) !== 0xFF00) break; o += 2 + len;
    }
  } catch (e) { /* no EXIF */ }
  return info;
}
/** The camera name alone, for the test record. */
export async function lensModel(file) { return (await photoInfo(file)).lens; }

/* A photo from the phone's own camera app comes as a file, so what the live camera guarantees is checked here:
 * taken just now (no old picture from the gallery), with the back camera, without zoom. A phone that writes no
 * camera name or zoom into the photo cannot be checked for those. */
const APP_MINUTES = 5;
export async function cameraAppProblem(file) {
  const { lens, taken, zoom } = await photoInfo(file), when = taken ? taken.getTime() : file.lastModified;
  if (Math.abs(Date.now() - when) > APP_MINUTES * 60000) return 'This photo is not new. Take it now with the camera app.';
  if (/front|facetime/i.test(lens)) return 'This was taken with the front camera. Use the back camera.';
  if (zoom > 1.05) return 'This photo was zoomed (' + zoom.toFixed(1) + '×). Set the camera app to 1× and take it again.';
  return '';
}

/* A camera app can save 50 megapixels, and checking that took 2.9 GB of memory. So every rule works on a copy of at
 * most this many pixels. The photo itself is not touched, and sizes in pixels are still those of the full photo. */
const CHECK_PIXELS = 2e6;

/* The close-up is cropped to the eye before it is checked (saloni, 31 Dec): this many cornea widths across and down,
   which takes in the lids. */
const EYE_CROP = { across: 3.3, down: 2.2 };

/**
 * Checks one picture (canvas or ImageBitmap) with every rule and records the attempt. In this order (saloni, 31 Dec):
 * the eye is found, the close-up is cropped to it, the crop is sharpened around the cornea (enhance.js) and the rules
 * run on that. The result then has crop (in the photo's pixels) and the pictures cropped and sharpened (JPEG Blobs).
 * realEye(picture, cornea): how strongly the Haar detector sees an eye on the cornea the model found.
 * eyeSpots(picture): where the Haar detector sees eyes, a second opinion for the model (see findEye).
 */
export async function checkPicture(kind, picture, lens, { camera = '', trigger = 'live', realEye, eyeSpots, release = false } = {}) {
  const cfg = await prepare(kind);
  const W = picture.width, H = picture.height;
  /* a part of a picture as a new canvas of at most CHECK_PIXELS */
  const copy = (from, box = { x: 0, y: 0, w: from.width, h: from.height }) => {
    const s = Math.min(1, Math.sqrt(CHECK_PIXELS / (box.w * box.h))), c = document.createElement('canvas'); c.width = Math.round(box.w * s); c.height = Math.round(box.h * s);
    const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(from, box.x, box.y, box.w, box.h, 0, 0, c.width, c.height);
    return c;
  };
  const jpeg = c => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('The picture could not be saved.')), 'image/jpeg', 0.92));
  const source = copy(picture), k0 = source.width / W;      // the whole photo, as taken; the photo itself is not enhanced
  const spots = eyeSpots && eyeSpots(source), seen = await locate(source, source.width, source.height, null, eyeSpots);
  let box = { x: 0, y: 0, w: W, h: H }, part = source, hint = seen;
  if (seen && isAnt(kind)) {      // the crop is taken from the photo's own pixels
    const cx = seen.cx / k0, cy = seen.cy / k0, d = seen.major / k0;
    box = boxAround(cx, cy, EYE_CROP.across * d, EYE_CROP.down * d, W, H);
    part = copy(picture, box);
    const s = part.width / box.w;
    hint = { cx: (cx - box.x) * s, cy: (cy - box.y) * s, major: d * s };
  }
  const cropped = part !== source;
  if (release && Math.min(W, H) > 0 && W * H > CHECK_PIXELS) picture.close();      // the full-size copy in memory is not needed while checking
  const w = part.width, h = part.height, k = w / box.w;
  let asTaken = source, pictures = null;      // the eye detector looks at the whole picture as it was taken
  if (seen) {
    if (!cropped) asTaken = copy(source);
    if (cropped) pictures = { cropped: await jpeg(part) };
    const x = part.getContext('2d', { willReadFrequently: true }), image = x.getImageData(0, 0, w, h);
    x.putImageData(await levelC(image, hint), 0, 0);
    if (cropped) pictures.sharpened = await jpeg(part);
  }
  // Sharpening raises the focus score, so an enhanced picture has its own limit (rules_config.json).
  const limit = f => seen ? { ...f, min_sharpness: f.min_sharpness_enhanced } : f;
  const used = { ...cfg, photo_scale: k, focus: limit(cfg.focus), whole_eye: { ...cfg.whole_eye, focus: limit(cfg.whole_eye.focus) } };
  const { canvas, result } = await check(kind, part, w, h, used, lens, true, hint, cropped ? null : spots);
  canvas.width = 0;
  result.enhanced = !!seen;
  /* back to the full photo's pixels */
  const e = corneaOf(result);
  result.eye = e && { ...e, cx: box.x + e.cx / k, cy: box.y + e.cy / k, major: e.major / k, minor: e.minor / k };
  result.w = W; result.h = H;
  if (cropped) Object.assign(result, pictures, { crop: box });
  const far = result.rows.find(x => x.name === 'distance');      // how much of the whole photo the cornea fills, not of the crop
  if (far && result.eye) { far.value = result.results.distance = Math.round(1000 * result.eye.major / Math.max(W, H)) / 1000; }
  const found = result.rows.find(x => x.name === 'eye_found');
  if (realEye && result.eye && found && found.ok) {
    const { min_haar_hits: need, min_confidence: sure } = cfg.real_eye, conf = result.results.eye_found.confidence;
    const c = result.eye, hits = realEye(asTaken, { ...c, cx: c.cx * k0, cy: c.cy * k0, major: c.major * k0, minor: c.minor * k0 }), ok = hits >= need && conf >= sure;
    // A blurred eye also makes the model unsure: then the blur is the thing to fix.
    const blurred = result.problems.some(([name]) => name === 'focus'), why = hits >= need && blurred ? cfg.messages.blurred_eye : cfg.messages.real_eye;
    result.rows.splice(1, 0, { name: 'real_eye', key: 'real_eye', value: [hits, conf], limit: '≥ ' + need + ', ≥ ' + sure, ok, msg: ok ? '' : why });
    result.results.real_eye = hits;
    if (!ok) { result.problems.unshift(['real_eye', why]); result.passed = false; result.message = why; }
  }
  source.width = 0; part.width = 0; asTaken.width = 0;
  logAttempt(kind, lens, camera, trigger, result);
  return result;
}

/** Checks a photo file from the gallery (eye photos only). */
export async function checkFile(kind, file, lens, finders) {
  const cam = await lensModel(file);
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try { return await checkPicture(kind, bmp, lens, { camera: cam || 'gallery', trigger: 'gallery', release: true, ...finders }); }
  finally { bmp.close(); }
}

/** The cornea in the live picture, from a small copy of it, in the picture's own pixels; null when there is none.
 *  hint: the last answer, which saves one run of the model. */
export async function locate(source, w, h, hint, eyeSpots) {
  const s = Math.min(1, 640 / Math.max(w, h)), pw = Math.round(w * s), ph = Math.round(h * s);
  const { canvas, mat } = frameToMat(source, pw, ph);
  try {
    const { masks, confidence } = await findEye(mat, hint && { cx: hint.cx * s, cy: hint.cy * s, major: hint.major * s }, !hint && eyeSpots && eyeSpots(canvas)), c = fitCornea(masks.cornea, pw, ph);
    return c && confidence >= 0.8 ? { cx: c.cx / s, cy: c.cy / s, major: c.major / s } : null;
  } finally { mat.delete(); canvas.width = 0; }
}

/** How sharp the eye is in one camera picture (a canvas), measured like the "In focus" rule. eye: { x, y, r } of the cornea, in its pixels. */
export function eyeFocus(canvas, eye, kind, cfg) {
  const q = 0.8 * 2 * eye.r, x = Math.max(0, Math.floor(eye.x - q)), y = Math.max(0, Math.floor(eye.y - q)), w = Math.min(canvas.width, Math.ceil(eye.x + q)) - x, h = Math.min(canvas.height, Math.ceil(eye.y + q)) - y;
  if (w < 40 || h < 40) return 0;
  const rgba = cv.matFromImageData(canvas.getContext('2d').getImageData(x, y, w, h)), gray = new cv.Mat();
  try { cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY); return focusValue(gray, { cx: eye.x - x, cy: eye.y - y, major: 2 * eye.r, minor: 2 * eye.r, angle: 0 }, kind === 'ant' ? cfg : cfg.whole_eye); }
  finally { rgba.delete(); gray.delete(); }
}

/* ------------------------------------------------------------ the full list of rules */

export const ruleName = name => LABELS[name] || name;

const LABELS = {
  eye_found: 'Eye found', real_eye: 'Looks like a real eye', distance: 'Distance', resolution: 'Eye big enough (pixels)', cornea_in: 'Whole cornea in the photo', position: 'Centred',
  in_frame: 'Whole eye in the photo', straight: 'Looking straight', gaze: 'Looking straight (gaze)', eyelid: 'Eyelid open',
  focus: 'In focus (sharp)', brightness: 'Brightness', washed_out: 'Not washed out', shadow: 'No dark shadow',
  glare: 'No glare on the eye', colour: 'Colour',
};
const escHTML = v => String(v === null || v === undefined ? '–' : typeof v === 'object' ? Object.values(v).join(', ') : v)
  .replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** HTML list of every rule: ✓ or ✗, what to fix, the measured value and the limit. */
export function ruleListHTML(rows, { dark = false } = {}) {
  if (!rows || !rows.length) return '';
  const bad = rows.filter(x => !x.ok).length, ok = dark ? '#6fdc8c' : '#1b7a3d', no = dark ? '#ff8a8a' : '#b42318', mut = dark ? '#9bb' : '#667';
  const head = bad ? bad + ' of ' + rows.length + ' checks failed' : 'All ' + rows.length + ' checks passed';
  return '<div style="font:600 13px -apple-system,Arial;margin:6px 0 4px">' + head + '</div>' +
    '<table style="width:100%;table-layout:fixed;border-collapse:collapse;font:12px -apple-system,Arial">' + rows.map(x =>
      '<tr style="border-top:1px solid ' + (dark ? '#333' : '#e3e8ec') + '"><td style="width:42%;padding:3px 4px;vertical-align:top;color:' + (x.ok ? ok : no) + '">' + (x.ok ? '✓' : '✗') + ' ' + escHTML(LABELS[x.name] || x.name) + '</td>' +
      '<td style="padding:3px 4px;overflow-wrap:anywhere">' + (x.ok ? '' : '<b style="font-size:13px;color:' + no + '">' + escHTML(x.msg) + '</b><br>') + '<span style="color:' + mut + '">' + escHTML(x.value) + ' (limit ' + escHTML(x.limit) + ')</span></td></tr>').join('') +
    '</table>' + (rows.length === 1 && !rows[0].ok && rows[0].name === 'eye_found' ? '<div style="font:12px -apple-system,Arial;color:' + mut + '">The other checks need the eye to be found first.</div>' : '');
}
