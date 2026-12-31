
/* ---------- step 2: the eye photos, used by both intake screens below ----------
   An eye or anterior photo is kept only when every rule passes; otherwise it must be taken again. */
const lensNow = () => localStorage.getItem('teleLens') || '30';
const step2 = () => import('/step2/check.js');
/* The photo checker (about 15 MB) is downloaded and started as soon as a patient button is pressed, so that the camera
   opens without waiting for it. */
let checkerAsked = false;
function fetchChecker() {
  if (checkerAsked) return; checkerAsked = true;
  Promise.all(['vendor/ort/ort-wasm-simd-threaded.wasm', 'vendor/ort/ort-wasm-simd-threaded.mjs', 'vendor/ort/ort.wasm.min.mjs', 'vendor/opencv/opencv.js', 'step2/eye_finder.onnx']
    .map(u => fetch(u).then(r => r.ok ? r.arrayBuffer() : Promise.reject())))
    .then(step2).then(c => c.prepare('antR')).catch(() => { checkerAsked = false; });
}
const levelC = async (image, eye) => (await import('/step2/enhance.js')).levelC(image, eye);
/* How strongly the eye detector (eyeSeek) sees an eye on the cornea the model found. c: that cornea, in the picture's pixels.
   The part around the cornea is cut out first, at three widths, so that the size of the eye in the photo does not matter. */
function realEye(picture, c) {
  const W = 340; let best = 0;
  for (const [wide, ratio] of [[1.5, 0.94], [2.6, 0.75], [4, 0.7]]) {
    const k = W / (c.major * wide), H = Math.round(W * ratio);
    for (const pad of [0, 0.35]) {
      const t = document.createElement('canvas'); t.width = Math.round(W * (1 + 2 * pad)); t.height = Math.round(H * (1 + 2 * pad));
      const q = t.getContext('2d', { willReadFrequently:true }); q.fillStyle = '#7a6250'; q.fillRect(0, 0, t.width, t.height);
      const cx = t.width / 2, cy = t.height / 2;
      q.save(); q.beginPath(); q.rect(W * pad, H * pad, W, H); q.clip(); q.drawImage(picture, cx - c.cx * k, cy - c.cy * k, picture.width * k, picture.height * k); q.restore();
      const d = q.getImageData(0, 0, t.width, t.height).data, g = new Float32Array(t.width * t.height); for (let i = 0; i < g.length; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
      for (const e of eyeSeek(g, t.width, t.height, 22, Math.min(t.width, t.height) * 0.98)) if (Math.hypot(e.x - cx, e.y - cy) < c.major * k * 0.7) best = Math.max(best, e.n);
      if (best >= 5) return best;
    }
  }
  return best;
}
/* Where the OpenCV Haar detector sees eyes in a whole picture: [{ x, y, w }], best first. A second opinion for the model, which can miss an eye that is small in the picture. */
function eyeSpots(picture) {
  const k = Math.min(1, 420 / Math.max(picture.width, picture.height)), t = document.createElement('canvas'); t.width = Math.round(picture.width * k); t.height = Math.round(picture.height * k);
  const q = t.getContext('2d', { willReadFrequently:true }); q.drawImage(picture, 0, 0, t.width, t.height); const d = q.getImageData(0, 0, t.width, t.height).data, g = new Float32Array(t.width * t.height); for (let i = 0; i < g.length; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return eyeSeek(g, t.width, t.height, 24, Math.min(t.width, t.height) * 0.95).filter(e => e.n >= 3).slice(0, 3).map(e => ({ x:e.x / k, y:e.y / k, w:e.w / k }));
}
const EYES = { R:'right', L:'left' };
const PHOTO_KEYS = ['antR', 'antL'];      // the close-up of each eye; the whole-eye photo was taken out
const OPT_VIEWS = ['Lower lid pulled down', 'Upper lid flipped (everted)', 'Looking up', 'Looking down', 'Looking left', 'Looking right', 'Other'];
/* 31 Dec: "Take photo" opens the live camera that guides and checks, on phones too. false opens the phone's own
   camera app on phones instead. */
const LIVE_CAMERA = true;
const appInput = k => '<input type="file" accept="image/jpeg" capture="environment" hidden data-app="' + k + '">';
const cmOf = (v, ant) => v === 'iphone' ? (ant === undefined ? '3 to 5' : ant ? '3' : '5') : String(Math.round(1000 / v) / 10), lensName = v => v === 'iphone' ? 'iPhone (built in)' : '+' + v + ' D', lensLabel = v => lensName(v) + ' (about ' + cmOf(v) + ' cm)';
const capital = s => s[0].toUpperCase() + s.slice(1);

/* the lens choice, the eye buttons, the anterior segment photo of each eye and the extra views. phone: the four-step screen */
function intakePhotosHTML(phone) {
  const card = (k, title, sub) => {
    const file = '<input type="file" accept="image/jpeg,image/png" hidden data-ph="' + k + '">';
    return phone ? '<div class="ri-photo" data-box="' + k + '"><b>' + title + ' *</b><div class="sh-mut">' + sub + '</div><div data-pv="' + k + '"></div><div data-pm="' + k + '"></div><button type="button" class="sh-btn ri-wide" data-cam="' + k + '">📷 Take photo</button>' + (LIVE_CAMERA ? '' : appInput(k) + '<div class="sh-mut" data-tip="' + k + '" style="margin-top:6px"></div>') + '<label class="ri-link">or select from gallery' + file + '</label>' + '<div data-pr="' + k + '"></div></div>'
      : '<div data-box="' + k + '"><div class="sh-mut" style="margin-bottom:6px"><b>' + title + '</b></div><div class="sh-row" style="gap:6px"><button class="sh-btn ghost sm" data-cam="' + k + '">Take photo</button>' + '<label class="sh-btn ghost sm" style="margin:0">Select from gallery' + file + '</label>' + '</div><div data-pv="' + k + '" style="margin-top:8px"></div><div data-pm="' + k + '"></div><div data-pr="' + k + '"></div></div>';
  };
  const cards = s => card('ant' + s, 'Anterior segment photo', 'Close-up with the macro lens: cornea, pupil, iris');
  const sides = '<button type="button" class="sh-btn" data-side="R">Right eye</button><button type="button" class="sh-btn ghost" data-side="L">Left eye</button>';
  const lens = '<label class="ri-lens"><span>Macro lens</span><select id="ri-lens">' + ['10', '20', '25', '30', '40', '50', 'iphone'].map(v => '<option value="' + v + '"' + (lensNow() === v ? ' selected' : '') + '>' + (v === 'iphone' ? 'iPhone macro lens' : lensName(v) + ' · ' + cmOf(v) + ' cm') + '</option>').join('') + '</select></label>';
  const views = '<div class="sh-row"><label class="f">View<select id="op-t">' + OPT_VIEWS.map(o => '<option>' + o + '</option>').join('') + '</select></label><label class="f">Eye<select id="op-e"><option value="R">Right eye</option><option value="L">Left eye</option></select></label></div>' +
    '<div class="ri-two" style="margin-top:10px"><label class="sh-btn ghost sm ri-file">📷 Take photo<input type="file" accept="image/*" capture="environment" hidden id="op-cam"></label><label class="sh-btn ghost sm ri-file">From gallery<input type="file" accept="image/jpeg,image/png" hidden id="op-gal"></label></div><div id="op-m" style="margin-top:8px"></div><div id="op-list" class="wz-thumbs"></div>';
  const record = '<div class="ri-record"><button type="button" id="ri-log">Download test record</button><button type="button" id="ri-logx">Clear</button><span id="ri-logn"></span></div>';
  return (phone ? '<div class="ri-lab">Which eye? *</div><div class="ri-two">' + sides + '</div>' : '<div class="sh-row" style="align-items:center"><b>Which eye?</b> ' + sides + '</div>') +
    '<div class="sh-mut" style="margin:6px 0 ' + (phone ? '10px' : '12px') + '">The patient’s own right or left. A photo of one eye is enough; add the other eye if it has a problem too.</div>' + lens +
    ['R', 'L'].map(s => '<div data-eye="' + s + '">' + (phone ? cards(s) : '<div class="sh-grid2" style="grid-template-columns:repeat(auto-fit,minmax(270px,1fr))">' + cards(s) + '</div>') + '</div>').join('') +
    '<details class="ri-more" open><summary>Optional photos <span class="sh-mut" id="op-n">not required</span></summary>' + views + '</details>' + record;
}

/* wires what intakePhotosHTML made. changed() is called whenever a photo is kept or removed. */
function intakePhotos(phone, changed) {
  const ph = { antR:null, antL:null }, extras = [], urls = [], seq = {}, failedShot = {}; let busy = false, side = 'R';
  /* late results (a check still running when the screen is left) must not land in the next patient's screen */
  const host = $('ri-lens'), alive = () => host.isConnected, q = s => (alive() && shell().querySelector(s)) || document.createElement('div'), qa = s => shell().querySelectorAll(s);
  const pm = k => q('[data-pm="' + k + '"]'), pv = k => q('[data-pv="' + k + '"]'), camBtn = k => q('[data-cam="' + k + '"]');
  const lens = () => host.value;
  const urlOf = p => { const u = imgUrl(p); urls.push(u); return u; };
  const zoomable = im => im.onclick = () => { modal('<img alt="" src="' + im.src + '" style="max-width:100%"><div style="margin-top:10px"><button class="sh-btn ghost" id="mx">Close</button></div>'); $('mx').onclick = closeModal; };
  const camText = (k, again) => { camBtn(k).textContent = (phone ? '📷 ' : '') + (again ? 'Take again' : 'Take photo'); if (phone) camBtn(k).classList.toggle('ghost', again); };
  const marks = () => {
    for (const s of ['R', 'L']) q('[data-side="' + s + '"]').textContent = capital(EYES[s]) + ' eye' + (ph['ant' + s] ? ' ✓' : '');
  };
  const update = () => { if (!alive()) return; marks(); changed(); };
  const showSide = s => { side = s; for (const e of ['R', 'L']) { q('[data-eye="' + e + '"]').hidden = e !== s; q('[data-side="' + e + '"]').classList.toggle('ghost', e !== s); } };
  qa('[data-side]').forEach(b => b.onclick = () => showSide(b.dataset.side)); showSide('R');

  const logInfo = async () => { const n = (await step2()).logCount(); if (alive()) $('ri-logn').textContent = n + ' test attempt(s) recorded'; };
  $('ri-log').onclick = async () => { if (!(await step2()).downloadLog()) $('ri-logn').textContent = 'No test attempts recorded yet.'; };
  $('ri-logx').onclick = async () => { if (window.confirm('Delete all recorded test attempts on this phone?')) { (await step2()).clearLog(); logInfo(); } };
  logInfo().catch(() => {});

  const clear = k => { seq[k] = (seq[k] || 0) + 1; ph[k] = null; failedShot[k] = null; pv(k).innerHTML = ''; q('[data-pr="' + k + '"]').innerHTML = ''; camText(k, false); update(); };
  /* photos that passed for another lens are taken again */
  /* without the live camera there is no "move closer", so the distance is written under each button */
  const tips = () => qa('[data-tip]').forEach(d => { const own = lens() === 'iphone'; d.textContent = (own ? 'Take any clip-on lens off. ' : 'Macro lens on. ') + 'Hold the phone about ' + cmOf(lens(), d.dataset.tip.startsWith('ant')) + ' cm from the eye. Use 1×, no zoom.' + (!own && /iPhone/.test(navigator.userAgent) ? ' Keep the flower (macro) button off.' : ''); });
  tips();
  fetchChecker();
  $('ri-lens').onchange = () => { tips(); localStorage.setItem('teleLens', lens()); PHOTO_KEYS.forEach(k => { if (ph[k] || failedShot[k]) { clear(k); msg(pm(k), 'info', 'The lens was changed. Take this photo again.'); } }); };
  const preview = (k, f) => { const u = URL.createObjectURL(f); urls.push(u); pv(k).innerHTML = '<img alt="" src="' + u + '" style="display:block;max-width:100%;max-height:220px;border-radius:8px;border:1px solid var(--sh-line);margin-bottom:8px">'; pv(k).querySelectorAll('img').forEach(zoomable); };
  const showRules = async (k, rows) => { const html = rows && rows.length ? (await step2()).ruleListHTML(rows) : ''; if (alive()) q('[data-pr="' + k + '"]').innerHTML = html; };
  const pause = () => new Promise(r => setTimeout(r, 30));      // lets the page show its message first
  const sizeOf = async f => { const b = await createImageBitmap(f, { imageOrientation:'from-image' }), s = { w:b.width, h:b.height }; b.close(); return s; };
  /* one box of the full picture as a JPEG file; got.cut remembers where it was */
  const cutBox = async (full, box, name, got) => {
    const o = document.createElement('canvas'); o.width = box.w; o.height = box.h; got.cut = { x:box.x, y:box.y };
    o.getContext('2d').drawImage(full, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
    return new File([await new Promise((ok, no) => o.toBlob(b => b ? ok(b) : no(new Error('not saved')), 'image/jpeg', 0.96))], name + '.jpg', { type:'image/jpeg' });
  };
  const cutAround = async (full, c, ant, name, got) => {
    const w = Math.min(full.width, Math.round(c.major * (ant ? 2.6 : 4.5))), h = Math.min(full.height, Math.round(w * (ant ? 0.85 : 0.7))), o = document.createElement('canvas'); o.width = w; o.height = h;
    got.cut = { x:Math.max(0, Math.min(full.width - w, c.cx - w / 2)), y:Math.max(0, Math.min(full.height - h, c.cy - h / 2)) };
    o.getContext('2d').drawImage(full, got.cut.x, got.cut.y, w, h, 0, 0, w, h);
    return new File([await new Promise((ok, no) => o.toBlob(b => b ? ok(b) : no(new Error('not saved')), 'image/jpeg', 0.96))], name + '.jpg', { type:'image/jpeg' });
  };
  /* two captioned pictures on the card, so that the doctor can compare them and decide to use the photo or take it again */
  const beside = (img, src, first, second) => {
    const two = img.cloneNode(), cap = t => { const d = document.createElement('div'); d.className = 'sh-mut ri-cap'; d.textContent = t; return d; };
    img.style.maxHeight = two.style.maxHeight = '180px'; two.alt = second; two.src = src; zoomable(two);
    img.alt = first; img.before(cap(first)); img.after(cap(second), two);
  };
  /* what the check looked at: the photo cropped to the eye, and that crop sharpened */
  const showPair = (k, cropped, sharpened) => {
    const img = pv(k).querySelector('img'); if (!img) return;
    const url = b => { const u = URL.createObjectURL(b); urls.push(u); return u; };
    img.src = url(cropped); beside(img, url(sharpened), 'Cropped to the eye', 'Cropped and sharpened');
  };
  /* when no eye was found there is no crop: the photo as taken, and the same picture sharpened */
  const showSharp = async (k, blob) => {
    const img = pv(k).querySelector('img'), mine = seq[k]; if (!img) return;
    try {
      const c = await eyeCanvas(blob, 1200), g = c.getContext('2d');
      g.putImageData(await levelC(g.getImageData(0, 0, c.width, c.height)), 0, 0);
      if (img.isConnected && mine === seq[k]) beside(img, c.toDataURL('image/jpeg', 0.92), 'As taken', 'Sharpened');
    } catch (e) {}
  };
  /* every picture made from one photo, before it is kept or refused, so that all can be seen before the doctor decides.
     Gives the photo as it would be kept (not yet marked ok) and a note if the extra views failed. */
  const prepared = async (k, got, res) => {
    const ant = k.startsWith('ant'); let file = got.file, single = got.raw, own = null, views = [], failed = '';
    /* the full frame; for a gallery photo, or one the camera already freed, it is read again from the saved copy */
    const full = got.full || (got.whole ? (own = await createImageBitmap(got.whole, { imageOrientation:'from-image' })) : null);
    try {
      /* the photo kept is the crop that was checked, at full size; without one, the live finder never saw the eye and
         the pictures were cut at the circle, so the checked frame is cut around the cornea the model found instead */
      if (full && res.crop) file = single = await cutBox(full, res.crop, k, got);
      else if (full && !got.centred && res.eye) file = single = await cutAround(full, res.eye, ant, k, got);
      /* where the cornea is in the kept photo (the check saw the whole frame): the sharpening is strongest there */
      const cut = got.cut || { x:0, y:0 }, eye = res.eye && { cx:res.eye.cx - cut.x, cy:res.eye.cy - cut.y, major:res.eye.major };
      try {
        const whole = got.whole ? got.whole : full ? new File([await new Promise((ok, no) => full.toBlob(b => b ? ok(b) : no(new Error('not saved')), 'image/jpeg', 0.95))], k + '-whole.jpg', { type:'image/jpeg' }) : null;
        const made = await (await import('/step2/enhance.js')).makeViews({ kind:k, photo:ant ? whole : file, cornea:ant ? res.eye : eye });
        if (ant) made.push({ label:'Whole frame, as taken', blob:whole });
        views = await Promise.all(made.map(async v => ({ label:v.label, buf:await v.blob.arrayBuffer(), type:'image/jpeg' })));
      } catch (e) { failed = ' The extra views could not be made: ' + (e.message || e); }
      const size = await sizeOf(file), buf = await file.arrayBuffer(), raw = single ? { buf:await single.arrayBuffer(), type:single.type } : null;
      return { failed, photo:{ buf, type:file.type || 'image/jpeg', name:file.name, size:file.size, w:size.w, h:size.h, raw, how:got.how, views, eye:eye && { cx:eye.cx / size.w, cy:eye.cy / size.w, major:eye.major / size.w } } };
    } finally { if (own) own.close(); }
  };
  /* all of them on the card: cropped and sharpened, the enhanced view and the crops */
  const showPictures = async (k, photo, res) => {
    const ant = k.startsWith('ant'), blob = new Blob([photo.buf], { type:photo.type });
    preview(k, blob);
    const small = res.cropped ? photo.views.filter(v => !v.label.startsWith('Eye crop')) : photo.views;      // that one is the "Cropped and sharpened" picture above
    pv(k).insertAdjacentHTML('beforeend', '<div class="ri-two"><button type="button" class="sh-btn ghost' + (phone ? '' : ' sm') + '" data-see="' + k + '">See the enhanced view</button></div><div class="wz-thumbs">' + small.map(v => '<div class="wz-th wz-view"><img alt="' + esc(v.label) + '" src="' + urlOf(v) + '"><div>' + esc(v.label) + '</div></div>').join('') + '</div>');
    pv(k).querySelectorAll('.wz-th img').forEach(zoomable);
    q('[data-see="' + k + '"]').onclick = () => eyeViewer(photo, EYE_FRAME[ant ? 'ant' : 'eye'].title + ' · ' + EYES[k.slice(-1)] + ' eye');
    if (res.sharpened) showPair(k, blob, res.sharpened); else await showSharp(k, blob);      // kept as taken; the sharpened picture is for looking
  };
  /* a photo that is kept (it passed, or the doctor chose to use it): with the frame it came from and the sharpened views made beside it.
     made: from prepared(), when the pictures were already shown */
  const accept = async (k, got, res, made) => {
    const mine = seq[k], eyeName = EYES[k.slice(-1)];
    const { ruleName } = await step2();
    if (!made) { preview(k, got.file); msg(pm(k), 'info', (res.passed ? 'Photo passed.' : 'Keeping this photo.') + ' Making the crops…'); made = await prepared(k, got, res); }
    if (mine !== seq[k] || !alive()) return;
    const p = ph[k] = { ...made.photo, ok:true, check:{ passed:res.passed, results:res.results, rows:res.rows, used_anyway:!res.passed, failed:res.rows.filter(x => !x.ok).map(x => ruleName(x.name)) } };
    await showPictures(k, p, res);
    msg(pm(k), made.failed ? 'err' : res.passed ? 'ok' : 'info', (res.passed ? '✓ Good photo. ' : '✓ Used as you chose. The specialist will see which checks failed. ') + capital(eyeName) + ' eye, ' + p.w + ' × ' + p.h + '.' + esc(made.failed)); camText(k, true); await showRules(k, res.rows); update(); logInfo();
  };
  /* a photo that failed: every picture is shown first, then the doctor takes it again or uses it all the same. got: as for accept */
  const refused = async (k, r, got) => {
    clear(k); const mine = seq[k]; preview(k, got.file); msg(pm(k), 'info', 'Making the pictures…');
    const made = await prepared(k, got, r);
    if (mine !== seq[k] || !alive()) return;
    failedShot[k] = { got, res:r, made }; camText(k, true);
    await showPictures(k, made.photo, r);
    msg(pm(k), 'err', 'Retake this photo. ' + esc(r.problems && r.problems.length > 1 ? r.problems.length + ' things to fix (see the list).' : r.message) + '<div style="margin-top:8px">If the pictures look good to you, you can use it.</div><button type="button" class="sh-btn ghost' + (phone ? ' ri-wide' : ' sm') + '" data-use="' + k + '" style="margin-top:6px">Use It</button>' + esc(made.failed));
    await showRules(k, r.rows); if (phone) pv(k).scrollIntoView({ behavior:'smooth', block:'start' }); logInfo();      // the pictures, then Use It
  };
  const useAnyway = async k => {
    const f = failedShot[k]; if (!f || busy) return; busy = true;
    try {
      clear(k); (await step2()).logUsedAnyway(k);
      await accept(k, f.got, f.res, f.made);
    } catch (e) { msg(pm(k), 'err', 'The photo could not be kept: ' + esc(e.message || e)); } finally { busy = false; }
  };
  /* on the message box, so that the button still works after the camera was opened and closed again */
  qa('[data-pm]').forEach(m => m.onclick = e => { const b = e.target.closest('[data-use]'); if (b) useAnyway(b.dataset.use); });
  /* the guided camera (eyeCamera); the photo it gives is checked with every rule */
  qa('[data-cam]').forEach(btn => btn.onclick = async () => {
    const k = btn.dataset.cam, m = pm(k), before = m.innerHTML; if (busy) return;
    if (phone && !LIVE_CAMERA) { q('[data-app="' + k + '"]').click(); return; }
    busy = true;
    try {
      msg(m, 'info', 'Starting the camera…');
      const check = await step2(), ready = check.prepare(k), ant = k.startsWith('ant');      // loads while the camera opens
      ready.catch(() => {});      // reported by eyeCamera, or by the camera's own error
      const got = await eyeCamera(ant ? 'ant' : 'eye', capital(EYES[k.slice(-1)]), { check, ready, lens:lens(),
        tip:(lens() === 'iphone' ? 'Take any clip-on lens off. Hold' : 'With the macro lens on, hold') + ' the phone about <b>' + cmOf(lens(), ant) + ' cm</b> from the eye' + (ant ? '.' : ', so that the whole eye and its eyelids fit.') });
      if (!got) { m.innerHTML = before; return; }
      clear(k); msg(m, 'info', 'Checking the photo…'); await pause();
      const res = await check.checkPicture(k, got.full, lens(), { camera:'live camera', trigger:got.how, realEye, eyeSpots });
      if (!alive()) return;
      if (res.passed) await accept(k, got, res);
      else {      // the whole frame is kept as a JPEG, which needs far less memory than the camera picture
        got.whole = new File([await new Promise((ok, no) => got.full.toBlob(b => b ? ok(b) : no(new Error('not saved')), 'image/jpeg', 0.95))], k + '-whole.jpg', { type:'image/jpeg' });
        got.full.width = 0; got.full = null;
        await refused(k, res, got);
      }
      if (got.full) got.full.width = 0;
    } catch (e) {
      msg(m, 'err', e && e.name === 'NoCamera' ? 'This browser cannot open the camera here. Open the page from its web address (https) on the phone.' : 'The photo could not be taken: ' + esc(e && e.message || e));
    } finally { busy = false; }
  });
  /* the phone's own camera app (phones only): no live guidance, so the photo is checked with every rule afterwards */
  qa('[data-app]').forEach(inp => inp.onchange = async () => {
    const k = inp.dataset.app, f = inp.files[0]; inp.value = ''; if (!f || busy) return; busy = true; clear(k);
    let full = null;
    try {
      preview(k, f); camText(k, true); msg(pm(k), 'info', 'Checking the photo… (the first time this downloads about 15 MB)');
      const check = await step2(), wrong = await check.cameraAppProblem(f);
      if (wrong) { clear(k); msg(pm(k), 'err', 'Photo not kept. ' + esc(wrong)); return; }
      const res = await check.checkFile(k, f, lens(), { trigger:'camera app', realEye, eyeSpots });
      if (!alive()) return;
      if (!res.passed) { await refused(k, res, { file:f, how:'app', whole:f }); return; }
      /* from here as with the live camera: cut around the cornea, and the whole photo kept beside the close-up */
      full = await createImageBitmap(f, { imageOrientation:'from-image' });      // the eye is cut from the full-size photo
      await accept(k, { file:f, how:'app', full, whole:f }, res);
    } catch (e) { msg(pm(k), 'err', 'The photo could not be checked: ' + esc(e.message || e)); } finally { if (full) full.close(); busy = false; }
  });
  /* gallery (anterior too since 31 Dec, ): checked as soon as it is chosen */
  qa('[data-ph]').forEach(inp => inp.onchange = async () => {
    const k = inp.dataset.ph, f = inp.files[0]; inp.value = ''; if (!f || busy) return; busy = true; clear(k);
    let full = null;
    try {
      preview(k, f); msg(pm(k), 'info', 'Checking the photo… (the first time this downloads about 15 MB)');
      const basic = await checkPhoto(f, 'eye');   // file type, size, light, blur
      if (!basic.ok && !basic.soft) { clear(k); msg(pm(k), 'err', 'Photo not kept. ' + esc(basic.msg)); return; }      // light and blur are judged after enhancing, by checkFile
      const res = await (await step2()).checkFile(k, f, lens(), { realEye, eyeSpots });
      /* a close-up is kept as with the camera: cut around the cornea, with the whole photo beside it */
      const ant = k.startsWith('ant'), got = { file:f, how:'gallery', whole:ant ? f : null };
      if (!res.passed) { await refused(k, res, got); return; }
      if (ant) full = await createImageBitmap(f, { imageOrientation:'from-image' });
      await accept(k, { ...got, full }, res);
    } catch (e) { msg(pm(k), 'err', 'The photo could not be checked: ' + esc(e.message || e)); } finally { if (full) full.close(); busy = false; }
  });

  const listExtras = () => {
    $('op-list').innerHTML = extras.map((x, i) => '<div class="wz-th"><img alt="" src="' + x.url + '"><div><b>' + esc(x.label) + '</b> · ' + EYES[x.eye] + ' eye</div><button type="button" class="sh-btn ghost sm" data-rx="' + i + '">Remove</button></div>').join('');
    $('op-n').textContent = extras.length ? '✓ ' + extras.length + ' added' : 'not required'; $('op-list').querySelectorAll('img').forEach(zoomable);
    qa('[data-rx]').forEach(b => b.onclick = () => { extras.splice(+b.dataset.rx, 1); listExtras(); update(); });
  };
  const addExtra = async f => {
    msg($('op-m'), 'info', 'Checking the photo…'); const b = await checkPhoto(f, 'eye'), label = $('op-t').value, eye = $('op-e').value;
    const add = photo => {
      const u = URL.createObjectURL(f); urls.push(u);
      extras.push({ label, eye, photo, url:u });
      msg($('op-m'), 'ok', esc(label) + ' (' + EYES[eye] + ' eye) added.'); listExtras(); update();
    };
    if (b.ok) return add(b);
    msg($('op-m'), 'err', 'Photo not added. ' + esc(b.msg) + (b.soft ? '<div style="margin-top:6px"><button type="button" class="sh-btn ghost sm" id="op-use">Use It</button></div>' : ''));
    if (b.soft) $('op-use').onclick = () => add(b.soft);
  };
  ['op-cam', 'op-gal'].forEach(id => $(id).onchange = () => { const f = $(id).files[0]; $(id).value = ''; if (f) addExtra(f); });
  marks();

  /* one eye is enough. With neither taken, the one of the eye on the screen is missing */
  const missingKey = () => ph.antR || ph.antL ? '' : 'ant' + side;
  return {
    ph, extras, urls,
    any:() => PHOTO_KEYS.some(k => ph[k]) || extras.length > 0,
    missing:() => { const k = missingKey(); return k ? 'Take the ' + EYES[k.slice(-1)] + ' eye anterior segment photo' : ''; },
    showMissing:() => { const k = missingKey(); if (k) showSide(k.slice(-1)); },
    summary:() => '<div class="sh-mut">Macro lens ' + lensLabel(lens()) + '</div>' + ['R', 'L'].filter(s => ph['ant' + s]).map(s => '<div style="margin-top:8px"><b>' + capital(EYES[s]) + ' eye</b></div><div class="ri-two"><img alt="' + EYE_FRAME.ant.title + '" src="' + urlOf(ph['ant' + s]) + '"></div>').join('') + (extras.length ? '<div class="sh-mut" style="margin-top:8px">Optional photos: ' + extras.map(x => esc(x.label) + ' (' + EYES[x.eye] + ')').join(', ') + '</div>' : ''),
    data:() => ({ lens:lensName(lens()), photoAntL:ph.antL, photoAntR:ph.antR, extras:extras.map(x => ({ label:x.label, eye:x.eye, photo:x.photo })) }),
  };
}
/* remote doctor: patient intake. Only a phone (iPhone or Android phone) gets the four-step screen; laptop, Mac and tablet keep the full page. */
