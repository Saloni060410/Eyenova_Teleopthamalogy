/* Computer suggestion on a close-up, shown to the ophthalmologist only (model: ai/eye-check-1.onnx). */
const CHECK_DIR = 'ai/', CHECK_MODEL = 'eye-check-1.onnx';
/* What the check can name, in the order of the model. likely / possible: limits of the score, set so that about 2 and 6 of 100 other eyes are named wrongly. low + old: a weaker score also counts when the original model (class number old) agrees. */
const CHECK_FIND = [
  { name:'Cataract', what:'the pupil looks grey or white', likely:0.94, possible:0.19, low:-0.76, old:0 },
  { name:'Pterygium', what:'a growth from the white of the eye towards the cornea', likely:0.73, possible:0.11, low:-0.56, old:3 },
  { name:'Red eye', what:'red vessels on the white of the eye', likely:1.27, possible:0.14, low:-0.78, old:1 },
  { name:'Blood patch on the white of the eye', what:'subconjunctival haemorrhage', likely:0.68, possible:-0.03 },
  { name:'White patch on the cornea', what:'ulcer, infection or scar', likely:0.98, possible:-0.10 },
  { name:'Lump or dark spot', what:'growth, cyst or pigment spot', likely:1.63, possible:0.61 }
];
const CHECK_SIZE = 224;      // the model looks at squares of this many pixels
let checkReady = null;
/* Loads the engine and the model once. Works only on the website, because a double-clicked file may not load them. */
function checkLoad() {
  if (location.protocol === 'file:') return Promise.reject(new Error('The photo check works only on the website.'));
  if (!checkReady) checkReady = (async () => {
    const dir = new URL(CHECK_DIR, location.href).href;
    if (!window.ort) await new Promise((ok, no) => { const t = document.createElement('script'); t.src = dir + 'ort.wasm.min.js'; t.onload = ok; t.onerror = () => no(new Error('The photo check could not be loaded. Is the folder “ai” uploaded?')); document.head.appendChild(t); });
    window.ort.env.wasm.wasmPaths = new URL('vendor/ort/', location.href).href; window.ort.env.wasm.numThreads = 1;      // the same engine files the photo rules use, so they download once
    const r = await fetch(dir + CHECK_MODEL); if (!r.ok) throw new Error('The photo check could not be loaded. Is the folder “ai” uploaded?');
    return window.ort.InferenceSession.create(await r.arrayBuffer());
  })().catch(e => { checkReady = null; throw e; });      // after a failure the next try starts again
  return checkReady;
}
/* Looks at one photo. photo: { buf, type }. Returns { eye, finds:[{ name, what, sure, heat }], pic }: eye false when it does not look like an eye and nothing stands out; finds: strongest first; heat: 7 x 7 map of where; pic: { c, x, y, s } the photo and the square that heat belongs to. */
async function eyeCheck(photo) {
  const net = await checkLoad(), c = await eyeCanvas(new Blob([photo.buf], { type:photo.type }), 1200), W = c.width, H = c.height;
  const small = document.createElement('canvas'), sw = 160, sh = Math.max(24, Math.round(160 * H / W)); small.width = sw; small.height = sh; const q = small.getContext('2d'); q.drawImage(c, 0, 0, sw, sh);
  const l = eyeLook(q.getImageData(0, 0, sw, sh).data, sw, sh, 14, 62), most = Math.min(W, H), s1 = l.found ? Math.min(most, 2.9 * l.r * W / sw) : most * 0.75, mx = l.found ? l.x * W / sw : W / 2, my = l.found ? l.y * H / sh : H / 2;
  const fit = (m, s, end) => Math.max(0, Math.min(end - s, m - s / 2)), cuts = [{ x:fit(mx, s1, W), y:fit(my, s1, H), s:s1 }, { x:fit(l.found ? mx : W / 2, most, W), y:fit(l.found ? my : H / 2, most, H), s:most }];      // close to the iris, and the widest square
  const N = CHECK_SIZE, n = N * N, x = new Float32Array(4 * 3 * n), M = [0.485, 0.456, 0.406], D = [0.229, 0.224, 0.225];
  /* each square is looked at twice: as it is and mirrored */
  cuts.forEach((a, i) => { const d = checkShrink(c, a, N); for (let y = 0; y < N; y++) for (let u = 0; u < N; u++) for (let k = 0; k < 3; k++) { const v = (d[(y * N + u) * 4 + k] / 255 - M[k]) / D[k]; x[(i * 2) * 3 * n + k * n + y * N + u] = v; x[(i * 2 + 1) * 3 * n + k * n + y * N + N - 1 - u] = v; } });
  await new Promise(r => setTimeout(r, 30));      // lets the page show its message first
  const o = await net.run({ x:new window.ort.Tensor('float32', x, [4, 3, N, N]) }), S = o.s.data, K = o.k.data, F = o.cam.data, ns = o.s.dims[1], nk = o.k.dims[1], mean = (a, w, j) => (a[j] + a[w + j] + a[2 * w + j] + a[3 * w + j]) / 4;
  const finds = CHECK_FIND.map((f, j) => { const s = mean(S, ns, j), also = f.old !== undefined && s > f.low && mean(K, nk, f.old) > 0.6; return { name:f.name, what:f.what, score:s, sure:s > f.likely, over:(s - f.possible) / (f.likely - f.possible), hit:s > f.possible || also, heat:Array.from(F.slice(j * 49, j * 49 + 49)) }; });
  return { eye:mean(K, nk, 5) < 0.5 || finds.some(f => f.hit && f.sure), finds:finds.filter(f => f.hit).sort((a, b) => b.over - a.over), all:finds.map(f => f.score), pic:Object.assign({ c }, cuts[0]) };
}
/* Makes the square a of canvas c exactly N x N pixels by averaging, so that every browser gives the model the same picture. */
function checkShrink(c, a, N) {
  const s = Math.max(1, Math.round(a.s)), t = document.createElement('canvas'); t.width = t.height = Math.max(N, s); const g = t.getContext('2d', { willReadFrequently:true }); g.drawImage(c, a.x, a.y, a.s, a.s, 0, 0, t.width, t.width);
  const w = t.width, d = g.getImageData(0, 0, w, w).data, o = new Float32Array(N * N * 4), f = w / N;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const y0 = y * f | 0, y1 = Math.max(y0 + 1, (y + 1) * f | 0), x0 = x * f | 0, x1 = Math.max(x0 + 1, (x + 1) * f | 0); let r = 0, b = 0, e = 0, m = 0; for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) { const p = (j * w + i) * 4; r += d[p]; e += d[p + 1]; b += d[p + 2]; m++; } const k = (y * N + x) * 4; o[k] = r / m; o[k + 1] = e / m; o[k + 2] = b / m; }
  return o;
}
/* Draws the photo with the place that led to a finding marked in yellow. */
function checkMark(cv, pic, heat) {
  const k = Math.min(1, 640 / pic.c.width), g = cv.getContext('2d'); cv.width = Math.round(pic.c.width * k); cv.height = Math.round(pic.c.height * k); g.drawImage(pic.c, 0, 0, cv.width, cv.height); if (!heat) return;
  const h = document.createElement('canvas'); h.width = h.height = 7; const q = h.getContext('2d'), d = q.createImageData(7, 7), top = Math.max(...heat), low = top - (top - Math.min(...heat)) * 0.5;
  heat.forEach((v, i) => { d.data[i * 4] = 255; d.data[i * 4 + 1] = 214; d.data[i * 4 + 2] = 0; d.data[i * 4 + 3] = Math.max(0, (v - low) / (top - low || 1)) * 165; }); q.putImageData(d, 0, 0); g.imageSmoothingQuality = 'high'; g.drawImage(h, pic.x * k, pic.y * k, pic.s * k, pic.s * k);
}
/* Runs the check and shows the result in box. */
async function checkShow(box, photo) {
  const old = 'The first time this loads about 35 MB, then it stays in the browser.'; msg(box, 'info', 'Checking the photo… ' + old); let r;
  try { r = await eyeCheck(photo); } catch (e) { if (box.isConnected) { msg(box, 'info', esc(e && e.message || 'The photo check did not work.')); if (location.protocol !== 'file:') { const b = document.createElement('button'); b.type = 'button'; b.className = 'sh-btn ghost sm'; b.textContent = 'Try again'; b.onclick = () => checkShow(box, photo); box.appendChild(b); } } return; }
  if (!box.isConnected) return;
  const limit = '<div class="sh-mut" style="margin-top:8px">A computer suggestion, not a diagnosis. It can miss things and can be wrong. It does <b>not</b> look for a foreign body, glaucoma, uveitis or lid problems. The doctor decides.</div>';
  if (!r.eye) { box.innerHTML = '<div class="sh-msg info">The check does not recognise a clear eye in this photo, so it gives no suggestion.</div>' + limit; return; }
  if (!r.finds.length) { box.innerHTML = '<div class="sh-msg info"><b>Nothing found.</b> No sign of: ' + CHECK_FIND.map(f => f.name.toLowerCase()).join(', ') + '. This does not mean that the eye is healthy.</div>' + limit; return; }
  box.innerHTML = '<div class="ck"><canvas aria-label="Photo with the place marked"></canvas><div>' + r.finds.slice(0, 3).map((f, i) => '<button type="button" class="ck-f" data-f="' + i + '"><b>' + (f.sure ? 'Likely: ' : 'Possible: ') + f.name + '</b><span>' + f.what + '</span></button>').join('') + '<div class="sh-mut">Press a line to see where. The yellow area is rough.</div></div></div>' + limit;
  const cv = box.querySelector('canvas'), pick = i => { checkMark(cv, r.pic, r.finds[i].heat); box.querySelectorAll('.ck-f').forEach((b, j) => b.classList.toggle('on', j === i)); }; box.querySelectorAll('.ck-f').forEach((b, i) => b.onclick = () => pick(i)); pick(0);
}
