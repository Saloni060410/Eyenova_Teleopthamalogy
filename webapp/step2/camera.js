/* Live camera screen for the intake photos (left eye, right eye, anterior).
 *
 * Opens the back camera only, checks the live picture several times a second and shows one steady message
 * at a time, with a guide frame that goes red, yellow, green. When every rule has passed for about a second
 * (the bar fills) it takes the full-resolution picture, checks it again with all rules, and accepts it or says
 * why to retake. For the anterior photo it then takes 10 more quick shots round the circle and combines them.
 * The camera is never zoomed.
 */
import { BASE, cv, loadOpenCV, loadConfig } from './libs.js';
import { loadEyeFinder, checkAnterior, findEye, fitCornea, focusValue, boxAround } from './anterior.js';
import { checkWholeEye } from './wholeeye.js';
import { burstMerge, burstSharp } from './burst.js';

const PREVIEW_LONG_SIDE = 640;   // live checks run on a smaller copy of the camera picture
const HOLD_MS = 1000;            // all rules must pass, with the eye held still, this long before the photo is taken
const STILL = 0.05;              // "still": the cornea moved less than this share of the long side between two checks
const BURST = { steps: 10, stepMs: 500, maxW: 1600, maxH: 1400 };   // anterior: extra shots round the circle, and the area around the cornea that is combined
const LOG_KEY = 'eyenovaStep2Log';
const FRONT_CAMERA = 'The front camera is open. This photo must be taken with the back camera. Close this screen, switch to the back camera and try again.';

const isAnt = kind => kind.startsWith('ant');   // ant, antL, antR: anterior close-up; eyeL, eyeR: whole eye
const loaded = {};
async function prepare(kind) {
  await loadOpenCV();
  const cfg = await loadConfig();
  loaded.model = loaded.model || loadEyeFinder(BASE + 'step2/eye_finder.onnx');   // one model for both photos
  await loaded.model;
  return cfg;
}

/* ------------------------------------------------------------ back camera only */

async function openBackCamera() {
  if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) || !window.isSecureContext) throw new Error('This browser cannot open the camera here.');
  const size = { width: { ideal: 4032 }, height: { ideal: 3024 } };
  const open = video => navigator.mediaDevices.getUserMedia({ video, audio: false });
  let stream;
  try { stream = await open({ facingMode: { exact: 'environment' }, ...size }); }
  catch (e) {
    if (e.name === 'NotAllowedError') throw new Error('The camera is blocked. Allow the camera for this page in the browser settings.');
    if (e.name === 'OverconstrainedError' || e.name === 'NotFoundError') throw new Error('No back camera was found. Use a phone and its back camera.');
    throw new Error('The camera could not be opened.');
  }
  // iPhone: use the main "Back Camera" (the macro lens clips over it), not the multi-camera that switches lenses by itself.
  const main = (await navigator.mediaDevices.enumerateDevices()).find(d => d.kind === 'videoinput' && /^back camera$/i.test(d.label.trim()));
  if (main && stream.getVideoTracks()[0].getSettings().deviceId !== main.deviceId) {
    stream.getTracks().forEach(t => t.stop());
    stream = await open({ deviceId: { exact: main.deviceId }, ...size });
  }
  // Check which camera really opened.
  const track = stream.getVideoTracks()[0], st = track.getSettings(), label = track.label || '';
  const front = st.facingMode === 'user' || /front|facetime|user/i.test(label);
  const back = st.facingMode === 'environment' || /back|rear|environment/i.test(label);
  if (front || !back) { stream.getTracks().forEach(t => t.stop()); throw new Error(FRONT_CAMERA); }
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
function logAttempt(kind, lens, camera, trigger, r) {
  const row = { time: new Date().toISOString(), photo: { ant: 'anterior', antL: 'left anterior', antR: 'right anterior', eyeL: 'left eye', eyeR: 'right eye' }[kind] || kind, lens: isAnt(kind) ? '+' + lens : '', camera, trigger,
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

async function check(kind, source, w, h, cfg, lens, final, hint) {
  const { canvas, mat } = frameToMat(source, w, h);
  try { return { canvas, result: isAnt(kind) ? await checkAnterior(mat, cfg, lens, final, hint) : await checkWholeEye(mat, cfg, final, hint) }; }
  finally { mat.delete(); }
}

const corneaOf = r => r.cornea || (r.corneas && r.corneas[0]) || null;

/* The live picture is small, which would make a sharp eye look blurred, so live sharpness is measured on the
   camera's own pixels around the cornea. */
function liveFocus(result, video, cfg, kind) {
  const c = corneaOf(result), row = result.rows.find(x => x.name === 'focus');
  if (!c || !row) return;
  const k = video.videoWidth / result.w, d = c.major * k;
  const box = boxAround(c.cx * k, c.cy * k, 1.4 * d, 1.4 * d, video.videoWidth, video.videoHeight);
  const cut = document.createElement('canvas'); cut.width = box.w; cut.height = box.h;
  const x = cut.getContext('2d', { willReadFrequently: true }); x.drawImage(video, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  const rgba = cv.matFromImageData(x.getImageData(0, 0, box.w, box.h)), gray = new cv.Mat();
  cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
  const min = isAnt(kind) ? cfg.focus.min_laplacian_var : (cfg.whole_eye.focus || cfg.focus).min_laplacian_var;
  const v = focusValue(gray, { ...c, cx: c.cx * k - box.x, cy: c.cy * k - box.y, major: d, minor: c.minor * k }, cfg);
  rgba.delete(); gray.delete(); cut.width = 0;
  row.value = Math.round(v * 10) / 10; row.ok = v >= min; row.key = 'focus'; row.msg = row.ok ? '' : cfg.messages.focus;
  const first = result.rows.find(x => !x.ok);
  result.passed = !first; result.message = first ? first.msg : 'Photo OK.';
  result.problems = result.rows.filter(x => !x.ok).map(x => [x.name, x.msg]);
}

/** Reads the camera name the phone wrote into a JPEG (EXIF LensModel, e.g. "iPhone 14 Pro back triple camera 6.86mm f/1.78"). '' if none. */
export async function lensModel(file) {
  try {
    const v = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
    if (v.getUint16(0) !== 0xFFD8) return '';
    for (let o = 2; o + 4 < v.byteLength;) {
      const m = v.getUint16(o), len = v.getUint16(o + 2);
      if (m === 0xFFE1 && v.getUint32(o + 4) === 0x45786966) {          // "Exif"
        const t = o + 10, le = v.getUint16(t) === 0x4949, u16 = x => v.getUint16(x, le), u32 = x => v.getUint32(x, le);
        const str = (n, off) => { let r = ''; for (let i = 0; i < n - 1 && t + off + i < v.byteLength; i++) r += String.fromCharCode(v.getUint8(t + off + i)); return r; };
        const find = (ifd, tag) => { const n = u16(t + ifd); for (let i = 0; i < n; i++) { const e = t + ifd + 2 + i * 12; if (u16(e) === tag) return e; } return 0; };
        const ex = find(u32(t + 4), 0x8769); if (!ex) return '';
        const e = find(u32(ex + 8), 0xA434); if (!e) return '';
        const n = u32(e + 4); return n <= 4 ? str(n, e + 8 - t) : str(n, u32(e + 8));
      }
      if ((m & 0xFF00) !== 0xFF00) break; o += 2 + len;
    }
  } catch (e) { /* no EXIF */ }
  return '';
}

/** Checks a photo file. source: 'gallery' (eye photo from the gallery) or 'camera app' (taken with the iPhone Camera app). */
export async function checkFile(kind, file, lens, source = 'gallery') {
  const cfg = await prepare(kind);
  const cam = await lensModel(file);
  if (source === 'camera app' && /front/i.test(cam)) {
    const r = { passed: false, message: 'This photo was taken with the front camera. Switch to the back camera and take it again.', rows: [], problems: [], w: 0, h: 0 };
    logAttempt(kind, lens, cam, source, r); return r;
  }
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const { result } = await check(kind, bmp, bmp.width, bmp.height, cfg, lens, true);
  bmp.close();
  logAttempt(kind, lens, cam || source, source, result);
  result.eye = corneaOf(result);
  return result;
}

/* ------------------------------------------------------------ the full list of rules */

const LABELS = {
  eye_found: 'Eye found', distance: 'Distance', resolution: 'Eye big enough (pixels)', position: 'Centred',
  in_frame: 'Whole eye in the photo', straight: 'Looking straight', gaze: 'Looking straight (gaze)', eyelid: 'Eyelid open',
  focus: 'In focus (sharp)', brightness: 'Brightness', washed_out: 'Not washed out', shadow: 'No dark shadow',
  glare: 'No glare on the eye', colour: 'Colour',
};
const escHTML = v => String(v === null || v === undefined ? '–' : typeof v === 'object' ? JSON.stringify(v) : v)
  .replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** HTML list of every rule: ✓ or ✗, what to fix, the measured value and the limit. */
export function ruleListHTML(rows, { dark = false } = {}) {
  if (!rows || !rows.length) return '';
  const bad = rows.filter(x => !x.ok).length, ok = dark ? '#6fdc8c' : '#1b7a3d', no = dark ? '#ff8a8a' : '#b42318', mut = dark ? '#9bb' : '#667';
  const head = bad ? bad + ' of ' + rows.length + ' checks failed' : 'All ' + rows.length + ' checks passed';
  return '<div style="font:600 13px -apple-system,Arial;margin:6px 0 4px">' + head + '</div>' +
    '<table style="width:100%;border-collapse:collapse;font:12px -apple-system,Arial">' + rows.map(x =>
      '<tr style="border-top:1px solid ' + (dark ? '#333' : '#e3e8ec') + '"><td style="padding:3px 4px;white-space:nowrap;color:' + (x.ok ? ok : no) + '">' + (x.ok ? '✓' : '✗') + ' ' + escHTML(LABELS[x.name] || x.name) + '</td>' +
      '<td style="padding:3px 4px">' + (x.ok ? '' : '<b style="color:' + no + '">' + escHTML(x.msg) + '</b><br>') + '<span style="color:' + mut + '">' + escHTML(x.value) + ' (limit ' + escHTML(x.limit) + ')</span></td></tr>').join('') +
    '</table>' + (rows.length === 1 && !rows[0].ok && rows[0].name === 'eye_found' ? '<div style="font:12px -apple-system,Arial;color:' + mut + '">The other checks need the eye to be found first.</div>' : '');
}

/* ------------------------------------------------------------ the screen */

const CSS = `
.s2{position:fixed;inset:0;z-index:9999;background:#000;color:#fff;font:15px -apple-system,Arial,sans-serif;display:flex;flex-direction:column}
.s2 .top{display:flex;align-items:center;gap:10px;padding:calc(env(safe-area-inset-top) + 8px) 12px 8px;background:#0b2533}
.s2 .top b{flex:1}.s2 button{font:inherit;border:0;border-radius:8px;padding:8px 12px;background:#e8f1f5;color:#0b2533}
.s2 .stage{position:relative;flex:1;min-height:0;overflow:hidden}.s2 video,.s2 canvas.ov{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}
.s2 .frame{position:absolute;left:50%;top:45%;transform:translate(-50%,-50%);box-sizing:border-box;border:5px solid #ff6b5e;border-radius:18px;box-shadow:0 0 0 200vmax rgba(0,0,0,.5);transition:border-color .2s;pointer-events:none}
.s2 .frame.ring{border-radius:50%}
.s2 .stage[data-state="near"] .frame{border-color:#ffc233}.s2 .stage[data-state="ok"] .frame{border-color:#35d07f}
.s2 .frame svg{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);overflow:visible}
.s2 .frame .aim{fill:none;stroke:rgba(255,255,255,.9);stroke-width:2;stroke-dasharray:6 5}
.s2 .frame .marks line{stroke:rgba(255,255,255,.45);stroke-width:3;stroke-linecap:round}.s2 .frame .marks line.on{stroke:#35d07f;stroke-width:5}
.s2 .frame .dot{fill:#ffc233;stroke:#fff;stroke-width:2}.s2 .frame .orbit{transition:transform .4s ease}
.s2 .holdbar{position:absolute;left:8%;right:8%;bottom:-24px;height:9px;border-radius:5px;background:rgba(255,255,255,.28);overflow:hidden}
.s2 .frame.ring .holdbar{left:22%;right:22%;bottom:-30px}
.s2 .holdbar i{display:block;height:100%;width:0;background:#35d07f;transition:width .3s linear}
.s2 .say{position:absolute;z-index:2;left:10px;right:10px;bottom:10px;text-align:center;font-size:22px;line-height:1.3;font-weight:700;text-shadow:0 1px 4px #000,0 0 8px #000}
.s2 .say span{font-size:28px;margin-right:6px;vertical-align:-2px}
.s2 .say.err{background:rgba(170,30,30,.95);border-radius:10px;padding:10px 12px;font-size:18px}
.s2 .bot{display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:8px 12px calc(env(safe-area-inset-bottom) + 8px);background:#0b2533}
.s2 .bot .shoot{flex-basis:100%;padding:14px;font-size:18px;font-weight:700;background:#1e8e4e;color:#fff}.s2 .bot .shoot:disabled{opacity:.5}
.s2 .s2p{position:absolute;z-index:2;left:0;right:0;top:0;max-height:45%;overflow:auto;background:rgba(0,0,0,.82);font-size:12px;padding:8px 10px}
.s2 .s2p table{width:100%;border-collapse:collapse}.s2 .s2p td{padding:2px 4px;border-bottom:1px solid #333;vertical-align:top}
.s2 .s2p .y{color:#6fdc8c}.s2 .s2p .n{color:#ff7b7b}.s2 .s2p .m{color:#9bb}
.s2 .sheet{position:absolute;z-index:3;left:0;right:0;bottom:0;max-height:78%;overflow:auto;background:#0a141c;word-break:break-word;padding:10px 12px 12px;border-radius:14px 14px 0 0}
.s2 .sheet .again{width:100%;margin-top:10px;padding:12px;font-size:17px;font-weight:700;background:#1e8e4e;color:#fff}
`;

const ICON = { eye_found: '👁', too_far: '⊕', too_close: '⊖', low_resolution: '⊕', cut_off: '⤢', move_left: '←', move_right: '→', move_up: '↑', move_down: '↓',
  not_straight: '👁', eyelid: '👁', focus: '◎', too_dark: '💡', too_bright: '☀', glare: '☀', colour: '🎨', ok: '✓' };

/* Where the cornea should sit in the guide: its width as a share of the photo's long side, for this lens. */
function irisShare(cfg, kind, lens) {
  if (isAnt(kind)) { const [lo, hi] = cfg.lenses[lens].cornea_width_frac; return Math.sqrt(lo * hi); }
  return Math.min(0.36, Math.max(0.14, 0.00875 * Number(lens)));   // stays inside the eye photo's distance rule
}

/* Draws the guide in the frame. eye photo: an eye outline with an iris circle. anterior: a circle with 64 marks, a dot and the iris circle. */
function drawFrame(frame, ant, cw, ch, iris) {
  const svg = (w, h, inner) => '<svg width="' + w + '" height="' + h + '" viewBox="' + -w / 2 + ' ' + -h / 2 + ' ' + w + ' ' + h + '">' + inner + '</svg>';
  let w, h, inner;
  if (ant) {
    w = h = Math.round(Math.min(0.82 * cw, 0.56 * ch));
    const R = w / 2, r = Math.min(iris, 0.8 * w) / 2;
    const marks = Array.from({ length: 64 }, (_, i) => '<line x1="0" y1="' + (-R - 6) + '" x2="0" y2="' + (-R - 16) + '" transform="rotate(' + i * 360 / 64 + ')"/>').join('');
    inner = svg(w, h, '<circle class="aim" r="' + r + '"/><g class="marks">' + marks + '</g><g transform="rotate(0)"><circle class="dot" cy="' + (-R - 11) + '" r="10" style="display:none"/></g>');
  } else {
    const d = Math.min(iris, 0.88 * cw / 2.6, 0.55 * ch / 1.6);
    w = Math.round(Math.min(0.94 * cw, 3.0 * d)); h = Math.round(Math.min(0.7 * ch, 1.9 * d));
    inner = svg(w, h, '<path class="aim" d="M ' + -1.3 * d + ' 0 Q 0 ' + -1.25 * d + ' ' + 1.3 * d + ' 0 Q 0 ' + 1.15 * d + ' ' + -1.3 * d + ' 0 Z"/><circle class="aim" r="' + d / 2 + '"/>');
  }
  frame.style.width = w + 'px'; frame.style.height = h + 'px';
  frame.innerHTML = inner + '<div class="holdbar"><i></i></div>';
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const newCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d', { willReadFrequently: true })]; };
const jpeg = c => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('The photo could not be saved.')), 'image/jpeg', 0.95));
/* Sharpness of the middle of a picture, around the cornea. */
function sharpness(ctx, w, h) { const m = Math.min(420, w, h); return burstSharp(ctx.getImageData((w - m) / 2 | 0, (h - m) / 2 | 0, m, m).data, m, m); }

/* The cornea in a picture (canvas or video), from a small copy of it. Coordinates are the picture's own. */
async function locate(source, w, h) {
  const s = Math.min(1, PREVIEW_LONG_SIDE / Math.max(w, h)), pw = Math.round(w * s), ph = Math.round(h * s);
  const { mat } = frameToMat(source, pw, ph);
  try {
    const { masks } = await findEye(mat), c = fitCornea(masks.cornea, pw, ph);
    return c && { cx: c.cx / s, cy: c.cy / s, major: c.major / s, minor: c.minor / s };
  } finally { mat.delete(); }
}

/* Puts the combined area back into the whole photo, fading in over its border so that no edge shows. */
function paste(base, pixels, box) {
  const [part, px] = newCanvas(box.w, box.h), img = new ImageData(pixels, box.w, box.h), F = Math.min(48, box.w >> 3, box.h >> 3);
  for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) {
    // distance to each side of the area that is not also a side of the photo
    const near = Math.min(box.x > 0 ? x : F, box.y > 0 ? y : F, box.x + box.w < base.width ? box.w - 1 - x : F, box.y + box.h < base.height ? box.h - 1 - y : F);
    if (near < F) img.data[(y * box.w + x) * 4 + 3] = Math.round(255 * near / F);
  }
  px.putImageData(img, 0, 0);
  const [out, ox] = newCanvas(base.width, base.height); ox.drawImage(base, 0, 0); ox.drawImage(part, box.x, box.y); part.width = 0;
  return out;
}

/**
 * The anterior burst. lead: the full-size photo that passed the check, cornea: its cornea. Takes BURST.steps
 * more shots of the area around the cornea while the worker follows the dot, keeping the sharpest of each step,
 * then combines them with the lead. Returns { blob, frames, used } or null.
 */
async function burst(video, lead, cornea, ui) {
  const vw = lead.width, vh = lead.height, W = Math.min(Math.round(2 * cornea.major), BURST.maxW, vw), H = Math.min(Math.round(1.7 * cornea.major), BURST.maxH, vh);
  const boxAt = c => boxAround(c.cx, c.cy, W, H, vw, vh), first = boxAt(cornea);
  const inBox = (c, b) => [c.cx - b.x, c.cy - b.y, c.major / 2];
  const ref = lead.getContext('2d').getImageData(first.x, first.y, W, H).data;
  const shots = [ref], irises = [inBox(cornea, first)];
  let at = cornea;
  for (let step = 0; step < BURST.steps && !ui.closed(); step++) {
    ui.step(step);
    for (let tries = 0; tries < 3 && !ui.closed(); tries++) {
      const box = boxAt(at), t0 = performance.now();
      let best = null, spare = null;
      do {
        const [c, x] = spare || newCanvas(W, H); spare = null;
        x.drawImage(video, box.x, box.y, W, H, 0, 0, W, H);
        const s = sharpness(x, W, H);
        if (!best || s > best.s) { spare = best && best.shot; best = { s, shot: [c, x] }; } else spare = [c, x];
        await sleep(70);
      } while (performance.now() - t0 < BURST.stepMs);
      const c = await locate(best.shot[0], W, H);
      if (c) {
        shots.push(best.shot[1].getImageData(0, 0, W, H).data); irises.push([c.cx, c.cy, c.major / 2]);
        at = { ...at, cx: box.x + c.cx, cy: box.y + c.cy };       // follow the eye
        best.shot[0].width = 0; if (spare) spare[0].width = 0;
        if (navigator.vibrate) navigator.vibrate(25);
        break;
      }
      ui.lost();
      const again = await locate(video, vw, vh);                  // look for the eye in the whole picture, then retry this step
      if (again) at = again;
    }
    ui.done(step);
  }
  if (ui.closed() || shots.length < 2) return null;
  const m = await burstMerge(shots, W, H, irises, n => ui.joining(n, shots.length));
  const out = paste(lead, m.d, first), blob = await jpeg(out); out.width = 0;
  return { blob, frames: shots.length, used: Math.round(m.used * 10) / 10 };
}

/**
 * Opens the camera screen. Resolves with { file, w, h, check, cornea, combined } for an accepted photo, or null if
 * closed. file is the single photo that passed; combined (anterior only) is that photo with the cornea area
 * joined from the burst: { blob, frames, used }.
 */
export function takePhoto({ kind, lens, title }) {
  if (!document.getElementById('s2css')) { const s = document.createElement('style'); s.id = 's2css'; s.textContent = CSS; document.head.appendChild(s); }
  const ant = isAnt(kind);
  const root = document.createElement('div'); root.className = 's2';
  root.innerHTML = '<div class="top"><b></b><button data-x>Close</button></div><div class="stage" data-state="none"><video playsinline muted autoplay></video><canvas class="ov"></canvas><div class="frame' + (ant ? ' ring' : '') + '" hidden></div><div class="say" role="status" aria-live="polite">Loading the eye check… The first time this downloads about 50 MB.</div><div class="s2p" hidden></div><div class="sheet" hidden></div></div>' +
    '<div class="bot"><button data-c class="shoot" disabled>Take photo</button><button data-p>Show measurements</button><button data-d>Download test record</button></div>';
  root.querySelector('.top b').textContent = title + ' · lens +' + lens;
  document.body.appendChild(root);
  const $ = s => root.querySelector(s), stage = $('.stage'), video = $('video'), ov = $('canvas.ov'), frame = $('.frame'), sayEl = $('.say'), panel = $('.s2p'), sheet = $('.sheet');
  const say = (text, icon, cls = '') => {
    sayEl.className = 'say ' + cls; sayEl.textContent = '';
    if (icon) { const i = document.createElement('span'); i.setAttribute('aria-hidden', 'true'); i.textContent = icon; sayEl.appendChild(i); }
    sayEl.appendChild(document.createTextNode(text));
  };

  return new Promise(resolve => {
    let stream = null, closed = false, busy = false, review = false, camera = '', fps = 0, holdUntil = 0, cfg;
    const finish = v => { if (closed) return; closed = true; window.removeEventListener('resize', layout); if (stream) stream.getTracks().forEach(t => t.stop()); root.remove(); resolve(v); };
    $('[data-x]').onclick = () => finish(null);
    $('[data-p]').onclick = () => { panel.hidden = !panel.hidden; $('[data-p]').textContent = panel.hidden ? 'Show measurements' : 'Hide measurements'; };
    $('[data-d]').onclick = () => { if (!downloadLog()) { say('No test attempts recorded yet.', '', 'err'); holdUntil = performance.now() + 2000; shown = null; } };

    function layout() {
      if (closed || !cfg || !video.videoWidth) return;
      const cw = stage.clientWidth, ch = stage.clientHeight, k = Math.min(cw / video.videoWidth, ch / video.videoHeight);
      drawFrame(frame, ant, cw, ch, irisShare(cfg, kind, lens) * Math.max(video.videoWidth, video.videoHeight) * k);
      frame.hidden = false; setBar(0);
    }
    const setBar = p => { const i = frame.querySelector('.holdbar i'); if (i) i.style.width = Math.round(100 * Math.min(1, p)) + '%'; };

    /* Steady instructions: a new message needs the same reading twice in a row (or three different ones), so it does
       not flicker when a value sits near its limit. */
    let shown = null, waiting = null, differ = 0;
    function steady(next) {
      if (shown && next.key !== shown.key) {
        differ++;
        if (next.key !== waiting && differ < 3) { waiting = next.key; return; }
      }
      waiting = null; differ = 0; shown = next;
      stage.dataset.state = next.state; say(next.text, ICON[next.key] || '');
    }

    /* The cornea outline, shown with the measurements. */
    function drawOverlay(r) {
      const cw = ov.clientWidth, ch = ov.clientHeight, dpr = devicePixelRatio || 1;
      ov.width = cw * dpr; ov.height = ch * dpr;
      const g = ov.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, cw, ch);
      const c = r && corneaOf(r);
      if (panel.hidden || !c || !video.videoWidth) return;
      const s = Math.min(cw / video.videoWidth, ch / video.videoHeight), ox = (cw - video.videoWidth * s) / 2, oy = (ch - video.videoHeight * s) / 2, k = s * video.videoWidth / r.w;
      g.lineWidth = 2; g.strokeStyle = '#fff'; g.beginPath(); g.ellipse(ox + c.cx * k, oy + c.cy * k, c.major * k / 2, c.minor * k / 2, c.angle * Math.PI / 180, 0, 2 * Math.PI); g.stroke();
    }

    function showPanel(r, extra) {
      if (panel.hidden) return;
      const esc = v => String(v === null || v === undefined ? '–' : typeof v === 'object' ? JSON.stringify(v) : v).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
      panel.innerHTML = '<div class="m">' + esc(camera) + ' · ' + video.videoWidth + '×' + video.videoHeight + ' · live check ' + r.w + '×' + r.h + ' · ' + fps.toFixed(1) + ' checks/s' + (extra ? ' · ' + esc(extra) : '') + '</div><table>' +
        r.rows.map(x => '<tr><td class="' + (x.ok ? 'y' : 'n') + '">' + (x.ok ? '✓' : '✗') + ' ' + esc(x.name) + '</td><td>' + esc(x.value) + '</td><td class="m">' + esc(x.limit) + '</td></tr>').join('') + '</table>';
    }

    /* The full-size frame to check: the sharpest of three quick ones, judged around the cornea seen last. */
    async function grabFull() {
      const vw = video.videoWidth, vh = video.videoHeight, c = hint && hint.cornea, k = c ? vw / hint.w : 1;
      const box = c ? boxAround(c.cx * k, c.cy * k, Math.min(420, vw), Math.min(420, vh), vw, vh) : boxAround(vw / 2, vh / 2, Math.min(420, vw), Math.min(420, vh), vw, vh);
      let best = null, spare = null;
      for (let i = 0; i < 3; i++) {
        const [cn, x] = spare || newCanvas(vw, vh); x.drawImage(video, 0, 0, vw, vh);
        const s = burstSharp(x.getImageData(box.x, box.y, box.w, box.h).data, box.w, box.h);
        if (!best || s > best.s) { spare = best && best.shot; best = { s, shot: [cn, x] }; } else spare = [cn, x];
        if (i < 2) await sleep(60);
      }
      if (spare) spare[0].width = 0;
      return best.shot[0];
    }

    function retake(r) {
      review = true; held = 0; setBar(0);
      stage.dataset.state = 'near'; say('', '');
      sheet.innerHTML = '<div style="font:700 17px -apple-system,Arial">Retake: ' + escHTML(r.problems.length > 1 ? r.problems.length + ' things to fix' : r.message) + '</div>' + ruleListHTML(r.rows, { dark: true }) + '<button class="again">Retake</button>';
      sheet.hidden = false; $('[data-c]').disabled = true;
      sheet.querySelector('.again').onclick = () => { sheet.hidden = true; sheet.innerHTML = ''; review = false; shown = null; $('[data-c]').disabled = false; busy = false; };
    }

    async function finalCheck(trigger) {
      busy = true; $('[data-c]').disabled = true; setBar(1); stage.dataset.state = 'ok'; say('Hold still. Checking the photo…', '✓');
      try {
        const lead = await grabFull();
        const { result } = await check(kind, lead, lead.width, lead.height, cfg, lens, true);
        logAttempt(kind, lens, camera, trigger, result);
        showPanel(result, 'full photo, ' + trigger);
        if (closed) return;
        // Not accepted: stop the live check and show every rule, so the worker sees everything to fix at once.
        if (!result.passed) return retake(result);
        const file = new File([await jpeg(lead)], 'camera-' + kind + '.jpg', { type: 'image/jpeg' }), cornea = corneaOf(result);
        let combined = null;
        if (ant) {
          if (navigator.vibrate) navigator.vibrate(60);
          setBar(0); frame.querySelector('.holdbar').style.visibility = 'hidden';
          const marks = [...frame.querySelectorAll('.marks line')], dot = frame.querySelector('.dot');
          const ui = {
            closed: () => closed,
            step: i => { dot.style.display = ''; dot.parentNode.style.transform = 'rotate(' + i * 360 / BURST.steps + 'deg)'; stage.dataset.state = 'ok';
              say((i ? 'Move the phone slowly towards the dot · ' : 'Good. Hold still · ') + (i + 1) + ' of ' + BURST.steps, ''); },
            done: i => marks.forEach((m, j) => m.classList.toggle('on', j < (i + 1) / BURST.steps * marks.length)),
            lost: () => { stage.dataset.state = 'near'; say('Keep the eye inside the circle.', '👁'); },
            joining: (n, of) => { dot.style.display = 'none'; say('Done. Making one photo from ' + of + ' shots… ' + n + ' of ' + of, ''); },
          };
          try { combined = await burst(video, lead, cornea, ui); }
          catch (e) { console.warn('burst', e); }       // the photo that passed is kept even if combining fails
        }
        const w = lead.width, h = lead.height; lead.width = 0;
        say('Photo OK.', '✓');
        finish({ file, w, h, cornea, combined, check: { passed: true, message: result.message, results: result.results, rows: result.rows } });
      } catch (e) { busy = false; $('[data-c]').disabled = false; say('Check failed: ' + (e.message || e), '', 'err'); holdUntil = performance.now() + 2500; shown = null; }
    }
    // Take photo: checks the current picture at full size with every rule. Accepted if it passes, otherwise says why to retake.
    // It also takes the photo by itself once every rule has passed, with the eye still, until the bar is full.
    $('[data-c]').onclick = async () => {
      if (closed || review || !video.videoWidth) return;
      $('[data-c]').disabled = true; wanted = true;
    };

    let held = 0, passes = 0, hint = null, ticks = 0, before = 0, wanted = false;
    async function loop() {
      if (closed) return;
      if (!busy && !review && video.readyState >= 2 && video.videoWidth) {
        busy = true;
        if (wanted) { wanted = false; await finalCheck('button'); }
        else {
          const t0 = performance.now(), s = PREVIEW_LONG_SIDE / Math.max(video.videoWidth, video.videoHeight);
          const pw = Math.round(video.videoWidth * Math.min(1, s)), ph = Math.round(video.videoHeight * Math.min(1, s));
          try {
            // Start from where the cornea was in the last frame; now and then look at the whole picture again.
            const { result, canvas } = await check(kind, video, pw, ph, cfg, lens, false, ++ticks % 8 ? hint && hint.cornea : null);
            canvas.width = 0;
            liveFocus(result, video, cfg, kind);
            if (closed) return;
            const now = performance.now(), dt = Math.min(600, before ? now - before : 0); before = now;
            fps = 0.8 * fps + 0.2 * (1000 / (now - t0));
            const c = corneaOf(result), bad = result.rows.find(x => !x.ok), found = !!c && !(bad && bad.name === 'eye_found');
            const moved = found && hint && hint.cornea ? Math.hypot(c.cx - hint.cornea.cx, c.cy - hint.cornea.cy) / Math.max(pw, ph) : 0;
            hint = found ? { cornea: c, w: pw } : null;
            drawOverlay(result); showPanel(result);
            if (now >= holdUntil) steady(result.passed ? { state: 'ok', key: 'ok', text: 'Good. Hold still…' } : { state: found ? 'near' : 'none', key: bad.key, text: result.message });
            if (!shown || shown.state !== 'ok') { held = 0; passes = 0; }
            else if (moved >= STILL) { held = 0; passes = 0; }
            else if (result.passed) { held += dt; passes++; }
            setBar(held / HOLD_MS);
            busy = false;
            if (held >= HOLD_MS && passes >= 2 && result.passed && now >= holdUntil) { busy = true; held = 0; passes = 0; await finalCheck('auto'); }
          } catch (e) { busy = false; shown = null; say('Check failed: ' + (e.message || e), '', 'err'); }
        }
      }
      if (!closed) setTimeout(loop, 30);
    }

    (async () => {
      try {
        [cfg] = await Promise.all([prepare(kind), (async () => { const c = await openBackCamera(); stream = c.stream; camera = c.label; })()]);
        if (closed) return finish(null);
        video.srcObject = stream; await video.play().catch(() => {});
        video.addEventListener('resize', layout); window.addEventListener('resize', layout); layout();
        $('[data-c]').disabled = false;
        say(ant ? 'Put the ' + (kind === 'antL' ? 'left ' : kind === 'antR' ? 'right ' : '') + 'eye in the circle.' : 'Fit the ' + (kind === 'eyeL' ? 'left' : 'right') + ' eye and its eyelids in the outline.', '👁');
        loop();
      } catch (e) { if (stream) stream.getTracks().forEach(t => t.stop()); say(e.message || String(e), '', 'err'); }
    })();
  });
}
