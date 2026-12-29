/* Live camera screen for the intake photos (left eye, right eye, anterior).
 *
 * Opens the back camera only, checks the live picture several times a second and shows one message
 * at a time. When every rule has passed for about a second it takes the full-resolution picture,
 * checks it again with all rules, and accepts it or says why to retake.
 */
import { BASE, cv, loadOpenCV, loadConfig } from './libs.js';
import { loadEyeFinder, checkAnterior } from './anterior.js';
import { checkWholeEye } from './wholeeye.js';

const PREVIEW_LONG_SIDE = 640;   // live checks run on a smaller copy of the camera picture
const HOLD_MS = 1000;            // all rules must pass this long before the photo is taken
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

async function check(kind, source, w, h, cfg, lens, final) {
  const { canvas, mat } = frameToMat(source, w, h);
  try { return { canvas, result: isAnt(kind) ? await checkAnterior(mat, cfg, lens, final) : await checkWholeEye(mat, cfg, final) }; }
  finally { mat.delete(); }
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
  return result;
}

/* ------------------------------------------------------------ the full list of rules */

const LABELS = {
  eye_found: 'Eye found', looks_like_eye: 'Looks like an eye (pupil, white)', distance: 'Distance', resolution: 'Eye big enough (pixels)', position: 'Centred',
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
.s2 .stage{position:relative;flex:1;min-height:0}.s2 video,.s2 canvas.ov{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}
.s2 .msg{position:absolute;left:10px;right:10px;top:10px;padding:12px 14px;border-radius:10px;background:rgba(160,90,0,.92);font-size:18px;font-weight:700;text-align:center}
.s2 .msg.ok{background:rgba(20,120,60,.92)}.s2 .msg.err{background:rgba(170,30,30,.95)}
.s2 .bot{display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:8px 12px calc(env(safe-area-inset-bottom) + 8px);background:#0b2533}
.s2 .bot .shoot{flex-basis:100%;padding:14px;font-size:18px;font-weight:700;background:#1e8e4e;color:#fff}.s2 .bot .shoot:disabled{opacity:.5}
.s2 .s2p{position:absolute;left:0;right:0;bottom:0;max-height:55%;overflow:auto;background:rgba(0,0,0,.82);font-size:12px;padding:8px 10px}
.s2 .s2p table{width:100%;border-collapse:collapse}.s2 .s2p td{padding:2px 4px;border-bottom:1px solid #333;vertical-align:top}
.s2 .s2p .y{color:#6fdc8c}.s2 .s2p .n{color:#ff7b7b}.s2 .s2p .m{color:#9bb}
.s2 .sheet{position:absolute;z-index:3;left:0;right:0;bottom:0;max-height:78%;overflow:auto;background:#0a141c;word-break:break-word;padding:10px 12px 12px;border-radius:14px 14px 0 0}
.s2 .sheet .again{width:100%;margin-top:10px;padding:12px;font-size:17px;font-weight:700;background:#1e8e4e;color:#fff}
`;

/** Opens the camera screen. Resolves with { file, w, h, check } for an accepted photo, or null if closed. */
export function takePhoto({ kind, lens, title }) {
  if (!document.getElementById('s2css')) { const s = document.createElement('style'); s.id = 's2css'; s.textContent = CSS; document.head.appendChild(s); }
  const root = document.createElement('div'); root.className = 's2';
  root.innerHTML = '<div class="top"><b></b><button data-x>Close</button></div><div class="stage"><video playsinline muted autoplay></video><canvas class="ov"></canvas><div class="msg">Loading the eye check… The first time this downloads about 50 MB.</div><div class="s2p" hidden></div><div class="sheet" hidden></div></div>' +
    '<div class="bot"><button data-c class="shoot" disabled>Take photo</button><button data-p>Show measurements</button><button data-d>Download test record</button></div>';
  root.querySelector('.top b').textContent = title + (isAnt(kind) ? ' · lens +' + lens : '');
  document.body.appendChild(root);
  const $ = s => root.querySelector(s), video = $('video'), ov = $('canvas.ov'), msgEl = $('.msg'), panel = $('.s2p'), sheet = $('.sheet');
  const say = (t, cls = '') => { msgEl.textContent = t; msgEl.className = 'msg ' + cls; };

  return new Promise(resolve => {
    let stream = null, closed = false, busy = false, review = false, passSince = 0, camera = '', last = null, fps = 0, holdUntil = 0;
    const finish = v => { if (closed) return; closed = true; if (stream) stream.getTracks().forEach(t => t.stop()); root.remove(); resolve(v); };
    $('[data-x]').onclick = () => finish(null);
    $('[data-p]').onclick = () => { panel.hidden = !panel.hidden; $('[data-p]').textContent = panel.hidden ? 'Show measurements' : 'Hide measurements'; };
    $('[data-d]').onclick = () => { if (!downloadLog()) alertInMsg('No test attempts recorded yet.'); };
    const alertInMsg = t => { say(t, 'err'); holdUntil = performance.now() + 2000; };

    function drawOverlay(r, ok) {
      const cw = ov.clientWidth, ch = ov.clientHeight, dpr = devicePixelRatio || 1;
      ov.width = cw * dpr; ov.height = ch * dpr;
      const g = ov.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, cw, ch);
      if (!r || !video.videoWidth) return;
      const s = Math.min(cw / video.videoWidth, ch / video.videoHeight), ox = (cw - video.videoWidth * s) / 2, oy = (ch - video.videoHeight * s) / 2, k = s * video.videoWidth / r.w;
      g.lineWidth = 3; g.strokeStyle = ok ? '#3ddc84' : '#ffb020';
      (r.corneas || [r.cornea]).filter(Boolean).forEach(c => { g.beginPath(); g.ellipse(ox + c.cx * k, oy + c.cy * k, c.major * k / 2, c.minor * k / 2, c.angle * Math.PI / 180, 0, 2 * Math.PI); g.stroke(); });
    }

    function showPanel(r, extra) {
      if (panel.hidden) return;
      const esc = v => String(v === null || v === undefined ? '–' : typeof v === 'object' ? JSON.stringify(v) : v).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
      panel.innerHTML = '<div class="m">' + esc(camera) + ' · ' + video.videoWidth + '×' + video.videoHeight + ' · live check ' + r.w + '×' + r.h + ' · ' + fps.toFixed(1) + ' checks/s' + (extra ? ' · ' + esc(extra) : '') + '</div><table>' +
        r.rows.map(x => '<tr><td class="' + (x.ok ? 'y' : 'n') + '">' + (x.ok ? '✓' : '✗') + ' ' + esc(x.name) + '</td><td>' + esc(x.value) + '</td><td class="m">' + esc(x.limit) + '</td></tr>').join('') + '</table>';
    }

    async function finalCheck(trigger) {
      busy = true; say('Hold still. Checking the photo…', 'ok');
      const { canvas, result } = await check(kind, video, video.videoWidth, video.videoHeight, cfg, lens, true);
      logAttempt(kind, lens, camera, trigger, result);
      showPanel(result, 'full photo, ' + trigger);
      if (result.passed) {
        say('Photo OK.', 'ok');
        canvas.toBlob(b => finish({ file: new File([b], 'camera-' + kind + '.jpg', { type: 'image/jpeg' }), w: result.w, h: result.h,
          check: { passed: true, message: result.message, results: result.results, rows: result.rows } }), 'image/jpeg', 0.95);
        return;
      }
      // Not accepted: stop the live check and show every rule, so the worker sees everything to fix at once.
      review = true; passSince = 0;
      say('Retake: ' + (result.problems.length > 1 ? result.problems.length + ' things to fix (list below)' : result.message), 'err');
      sheet.innerHTML = ruleListHTML(result.rows, { dark: true }) + '<button class="again">Retake</button>';
      sheet.hidden = false; $('[data-c]').disabled = true;
      sheet.querySelector('.again').onclick = () => { sheet.hidden = true; sheet.innerHTML = ''; review = false; $('[data-c]').disabled = false; busy = false; };
    }
    // Take photo: checks the current picture at full size with every rule. Accepted if it passes, otherwise says why to retake.
    // It also takes the photo by itself once every rule has passed for about a second.
    $('[data-c]').onclick = async () => {
      if (closed || review || !video.videoWidth) return;
      while (busy) await new Promise(r => setTimeout(r, 30));
      if (!closed) finalCheck('button');
    };

    let cfg;
    async function loop() {
      if (closed) return;
      if (!busy && !review && video.readyState >= 2 && video.videoWidth) {
        busy = true;
        const t0 = performance.now(), s = PREVIEW_LONG_SIDE / Math.max(video.videoWidth, video.videoHeight);
        const pw = Math.round(video.videoWidth * Math.min(1, s)), ph = Math.round(video.videoHeight * Math.min(1, s));
        try {
          const { result } = await check(kind, video, pw, ph, cfg, lens, false);
          last = result; fps = 0.8 * fps + 0.2 * (1000 / (performance.now() - t0));
          drawOverlay(result, result.passed); showPanel(result);
          const now = performance.now();
          if (result.passed) {
            passSince = passSince || now;
            if (now >= holdUntil) say('Good. Hold still…', 'ok');
            busy = false;
            if (now - passSince >= HOLD_MS && now >= holdUntil) { await finalCheck('auto'); }
          } else { passSince = 0; if (now >= holdUntil) say(result.message); busy = false; }
        } catch (e) { busy = false; say('Check failed: ' + (e.message || e), 'err'); }
      }
      if (!closed) setTimeout(loop, 30);
    }

    (async () => {
      try {
        [cfg] = await Promise.all([prepare(kind), (async () => { const c = await openBackCamera(); stream = c.stream; camera = c.label; })()]);
        if (closed) return finish(null);
        video.srcObject = stream; await video.play().catch(() => {});
        $('[data-c]').disabled = false;
        say(isAnt(kind) ? 'Point the camera at the ' + (kind === 'antL' ? 'left ' : kind === 'antR' ? 'right ' : '') + 'eye.' : 'Point the camera at the ' + (kind === 'eyeL' ? 'left' : 'right') + ' eye, with its eyelids.');
        loop();
      } catch (e) { if (stream) stream.getTracks().forEach(t => t.stop()); say(e.message || String(e), 'err'); }
    })();
  });
}
