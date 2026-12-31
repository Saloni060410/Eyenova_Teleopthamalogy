/* The guided camera: it watches the eye, says what to change and keeps the sharpest picture. */
const EYE_CLICKS = { hold:2000, most:6000, relax:9000, near:170 };      // guided capture: how long the eye is watched (ms), how long at most while the camera looks for focus (ms), after how long a picture is taken even when no eye is recognised (ms); near: width of the iris in camera pixels that is so large that a blurred picture means "too near"
/* Guided camera, like the face registration of a phone. kind: 'eye' or 'ant', side: 'Right' or 'Left'.
   The normal camera picture is shown, never enlarged. The app finds the eye inside the circle (eyeHunt), follows it with a box and crops it: lid to lid for the eye photo, the front of the eye for the anterior segment photo.
   The eye is watched for two seconds while the phone is held still. The autofocus of a phone keeps readjusting, so the sharpness of the eye is measured in every look
   and only the sharpest camera picture is kept. While nothing is sharp enough yet, it waits a little longer. Pictures are not joined: that mixed in blurred ones and took about 10 seconds.
   Nothing has to be perfect; "Take now" starts at once, and after a while it goes on even when no eye is recognised, so that nobody gets stuck ('manual').
   Front camera: the screen turns white and lights the eye; the preview is a mirror, the photo itself is not mirrored. A web page cannot raise the phone's brightness, so the person is asked to.
   Returns { file, raw, how, full, centred }: file = the picture cut to the eye, exactly as the camera gave it, raw = null (there is no second version), full = the whole camera picture, how = 'guided' or 'manual'; null when cancelled; throws when the camera cannot be opened. */
async function eyeCamera(kind, side, opt) {
  const K = EYE_FRAME[kind], md = navigator.mediaDevices; if (!md || !md.getUserMedia || !window.isSecureContext) throw Object.assign(new Error('This browser cannot open the camera here.'), { name:'NoCamera' });
  const facing = 'environment'; let stream = null, lamp = null;      // back camera only
  const open = async () => { stream = (await opt.check.openBackCamera(opt.lens)).stream; };      // the main back camera, the one the clip-on lens sits on; for the iPhone's own macro its Ultra Wide camera
  await open();
  const box = document.createElement('div'), marks = Array.from({ length:60 }, (_, i) => '<line x1="50" y1="1" x2="50" y2="5" transform="rotate(' + i * 6 + ' 50 50)"/>').join(''); box.id = 'pnlEyeCamera'; box.className = 'ring';
  box.innerHTML = '<video id="vidEye" autoplay playsinline muted></video><div class="ec-hole" id="pnlEyeHole"><svg class="ec-marks" id="pnlEyeMarks" viewBox="0 0 100 100" aria-hidden="true">' + marks + '</svg></div><div class="ec-box" id="pnlEyeBox" hidden><i></i><i></i><i></i><i></i></div>' +
    '<div class="ec-top"><b>' + K.title + ' · ' + side + ' eye</b><button type="button" id="btnEyeClose" aria-label="Close">✕</button></div><div class="ec-tip"></div>' +
    '<div class="ec-say" id="lblEyeSay" role="status" aria-live="polite">Starting the camera…</div><div class="ec-foot"><button type="button" id="btnEyeTorch" hidden>💡 Light</button><button type="button" id="btnEyeAnyway">● Take now</button></div>';
  document.body.appendChild(box);
  const vid = $('vidEye'), hole = $('pnlEyeHole'), say = $('lblEyeSay'), frameBox = $('pnlEyeBox'), small = document.createElement('canvas'), sx = small.getContext('2d', { willReadFrequently:true });
  let torch = false, finish, timer = null, live = true, began = Date.now(), blind = 0, force = false, late = false, step = null, eye = null, lost = 0, hint = '', widths = [], steadyAt = 0; const done = new Promise(r => { finish = r; });
  const front = () => facing === 'user';
  /* camera pixels per screen pixel, and the circle in camera pixels (the picture fills the screen, so its edges are cut) */
  const scale = () => { const v = vid.getBoundingClientRect(); return Math.min(vid.videoWidth / v.width, vid.videoHeight / v.height); };
  const zone = () => { const v = vid.getBoundingClientRect(), f = hole.getBoundingClientRect(), k = scale(), m = front() ? -1 : 1; return { x:vid.videoWidth / 2 + m * (f.left + f.width / 2 - v.left - v.width / 2) * k, y:vid.videoHeight / 2 + (f.top + f.height / 2 - v.top - v.height / 2) * k, w:f.width * k }; };
  /* a rectangle around (x, y), moved so that it lies inside the camera picture: Safari draws nothing when a part lies outside */
  const inside = (x, y, w, h) => { const q = Math.min(1, vid.videoWidth / w, vid.videoHeight / h); w *= q; h *= q; return { x:Math.max(0, Math.min(vid.videoWidth - w, x - w / 2)), y:Math.max(0, Math.min(vid.videoHeight - h, y - h / 2)), w, h }; };
  const take = (x, y, w, h, W) => { const a = inside(x, y, w, h), H = Math.max(24, Math.round(W * a.h / a.w)); small.width = W; small.height = H; sx.drawImage(vid, a.x, a.y, a.w, a.h, 0, 0, W, H); return { d:sx.getImageData(0, 0, W, H).data, W, H, x:a.x, y:a.y, w:a.w }; };
  const dress = () => {
    const f = front(); box.classList.toggle('front', f); vid.style.transform = f ? 'scaleX(-1)' : ''; box.querySelector('.ec-tip').innerHTML = opt.tip;
    if (f) { if (!document.fullscreenElement && box.requestFullscreen) box.requestFullscreen({ navigationUI:'hide' }).catch(() => {}); } else if (document.fullscreenElement === box) document.exitFullscreen().catch(() => {});
    if (!lamp && navigator.wakeLock) navigator.wakeLock.request('screen').then(l => { if (live) lamp = l; else l.release(); }).catch(() => {});      // the screen stays on
  };
  const start = async () => {
    vid.srcObject = stream; await vid.play().catch(() => {}); began = Date.now(); step = eye = null; widths = []; steadyAt = 0; force = false; torch = false; const t = stream.getVideoTracks()[0], c = t.getCapabilities ? t.getCapabilities() : {};
    if (c.focusMode && c.focusMode.includes('continuous')) t.applyConstraints({ advanced:[{ focusMode:'continuous' }] }).catch(() => {}); $('btnEyeTorch').hidden = !c.torch; $('btnEyeTorch').classList.remove('on'); dress();
  };
  /* the box that follows the eye on the screen */
  const follow = () => {
    frameBox.hidden = !eye || kind === 'ant'; if (frameBox.hidden) return; const v = vid.getBoundingClientRect(), k = scale(), w = 2 * eye.r / K.iris[1] / k, h = w * K.ratio, x = v.left + v.width / 2 + (front() ? -1 : 1) * (eye.x - vid.videoWidth / 2) / k, y = v.top + v.height / 2 + (eye.y - vid.videoHeight / 2) / k;
    Object.assign(frameBox.style, { width:w + 'px', height:h + 'px', transform:'translate(' + (x - w / 2) + 'px,' + (y - h / 2) + 'px)' });
  };
  /* takes one whole camera picture and keeps it when the eye in it is sharper than in the best one so far. Two canvases are used in turn, so that the phone's memory stays free */
  let best = null, spare = document.createElement('canvas');
  const grab = () => {
    const c = spare, g = c.getContext('2d'), z = zone(), at = eye || { x:z.x, y:z.y, r:0 }; if (c.width !== vid.videoWidth || c.height !== vid.videoHeight) { c.width = vid.videoWidth; c.height = vid.videoHeight; } g.drawImage(vid, 0, 0);
    let sharp; if (eye) sharp = opt.check.eyeFocus(c, eye, kind, opt.cfg); else { const m = Math.min(480, c.width, c.height); sharp = burstSharp(g.getImageData((c.width - m) / 2 | 0, (c.height - m) / 2 | 0, m, m).data, m, m) / 1000; }      // without an eye: never better than a picture with one
    if (!best || sharp > best.sharp) { spare = best ? best.c : document.createElement('canvas'); best = { c, sharp, eye:eye && { x:at.x, y:at.y, r:at.r } }; } return sharp;
  };
  const jpg = async (c, name) => new File([await new Promise(r => c.toBlob(r, 'image/jpeg', 0.96))], name + '.jpg', { type:'image/jpeg' });
  /* cuts the best picture to the eye, with the camera's own pixels */
  const keep = async how => {
    live = false; clearTimeout(timer); if (navigator.vibrate) navigator.vibrate(60); frameBox.hidden = true; box.classList.add('flash'); setTimeout(() => box.classList.remove('flash'), 180); vid.pause(); say.textContent = 'Done'; spare.width = 0;
    const full = best.c, e = best.eye, z = zone(), w = e ? 2 * e.r / K.iris[1] : z.w, a = inside(e ? e.x : z.x, e ? e.y : z.y, w, e ? w * K.ratio : w), o = document.createElement('canvas'); o.width = Math.round(a.w); o.height = Math.round(a.h);
    o.getContext('2d').drawImage(full, Math.round(a.x), Math.round(a.y), o.width, o.height, 0, 0, o.width, o.height); const file = await jpg(o, kind + '-' + side.toLowerCase()); o.width = 0; finish({ file, raw:null, how, full, centred:!!e, cut:{ x:Math.round(a.x), y:Math.round(a.y) } });
  };
  let spot = null, seeing = false, looked = 0;
  const antHunt = () => {
    /* finding the cornea takes the phone about a second; while the picture is being taken that time is better spent looking for the sharpest moment */
    if (!seeing && Date.now() - looked > 350 && !(step && spot && Date.now() - spot.at < 1800)) { seeing = true; opt.check.locate(vid, vid.videoWidth, vid.videoHeight, spot && spot.c, eyeSpots).then(c => { spot = c ? { c, at:Date.now() } : null; }).catch(() => { spot = null; }).finally(() => { seeing = false; looked = Date.now(); }); }
    if (!spot || Date.now() - spot.at > 3000) return null;
    const z = zone(), c = spot.c; if (Math.hypot(c.cx - z.x, c.cy - z.y) > z.w * 0.46) return null;
    const v = take(c.cx, c.cy, c.major * 1.7, c.major * 1.2, 160);
    return { x:c.cx, y:c.cy, r:c.major / 2, look:eyeLook(v.d, v.W, v.H, 12, 46) };
  };
  /* close-ups: the live size is often read while the picture is out of focus, and then an eye reads about 15% too big. So the eye is measured again in the sharpest picture, before that picture is accepted */
  let measuring = false, closer = 0;
  const measure = async (need, limit) => {
    measuring = true; const b = best; let c = null; try { c = await opt.check.locate(b.c, b.c.width, b.c.height, { cx:b.eye.x, cy:b.eye.y, major:2 * b.eye.r }); } catch (e) { /* the final check decides */ }
    measuring = false; if (!live) return; const now = Date.now(); if (!c) { keep('guided'); return; }
    if (c.major < need) { closer = 2 * b.eye.r * 1.03 * need / c.major; spare = b.c; step = best = null; late = false; began = now; say.textContent = hint = 'Move a little closer'; return; }
    b.eye = { x:c.cx, y:c.cy, r:c.major / 2 }; b.sharp = opt.check.eyeFocus(b.c, b.eye, kind, opt.cfg); spot = { c, at:now }; if (step) step.seen = now;
    if (b.sharp >= limit || step.time >= EYE_CLICKS.most) keep('guided');      // otherwise: go on looking for a sharper one
  };
  /* one look at the live picture. step: { from, seen, time } of the picture that is being taken; time: how long the eye was watched (ms) */
  const look = () => {
    if (measuring) return;
    const now = Date.now(), e = kind === 'ant' ? antHunt() : eyeHunt(take, zone(), eye, now - (step ? step.seen : began) > 3000); if (e) { eye = e; lost = 0; widths.push(e.r); if (widths.length > 6) widths.shift(); } else if (++lost > 3) eye = null; follow(); const seen = !!e, l = e ? e.look : null, lum = l ? l.lum : 0, wide = e ? 2 * e.r : 0, frac = wide / Math.max(vid.videoWidth, vid.videoHeight), need = (kind === 'ant' ? opt.cfg : opt.cfg.whole_eye).min_cornea_px, big = wide >= Math.max(need * (step ? 1 : 1.06), closer), near = kind === 'ant' ? wide > vid.videoWidth : frac > opt.cfg.whole_eye.cornea_width_frac[1], crisp = seen && l.sharp >= EYE_LIMIT.sharp * 0.6, enough = 1.2 * (kind === 'ant' ? opt.cfg : opt.cfg.whole_eye).focus.min_sharpness;
    if (now - (step ? step.seen : began) > EYE_CLICKS.relax) late = true;      // from now on without waiting; but never while the eye is seen too small or cut off, because that photo would only be refused
    const mid = widths.slice().sort((a, b) => a - b)[widths.length >> 1], steady = !!step || (widths.length >= 5 && widths.every(r => Math.abs(r - mid) < mid * 0.12)); if (seen && !steadyAt) steadyAt = now;
    const good = seen && big && !near && lum > 32 && (steady || now - steadyAt > 2500), ok = good || force || (late && !(seen && (!big || near))); let text = '';
    if (step && !ok && now - step.seen > 1500) { step = null; best = null; began = now; }      // the eye was lost: start again
    if (ok) {
      if (!step) step = { from:now, seen:now, time:0 }; step.time += Math.min(700, now - step.seen); step.seen = now; const sharp = grab();
      /* sharp enough: two seconds are enough. Otherwise the camera is still looking for focus: a little longer */
      if (step.time >= (best.sharp >= enough || !best.eye ? EYE_CLICKS.hold : EYE_CLICKS.most)) { if (kind === 'ant' && best.eye && !force) measure(need, enough / 1.2); else keep(best.eye ? 'guided' : 'manual'); return; }
      text = sharp >= enough || !eye ? 'Hold still…' : 'Hold still, the camera is focusing…'; box.dataset.focus = sharp.toFixed(1) + ' of ' + enough.toFixed(0) + ', best ' + best.sharp.toFixed(1);
    } else if (!seen) text = 'Put one open eye inside the circle'; else if (lum <= 32) text = front() ? 'Too dark. Turn the phone brightness up' : 'Too dark. Switch on a light'; else if (!big) text = 'Move a little closer'; else if (near) text = 'Too close. Move back a little'; else text = crisp ? 'Found the eye. Hold still…' : wide > EYE_CLICKS.near ? 'Blurred: too near. Move back 2 to 3 cm' : 'Hold still, the picture is getting sharp';
    const part = step ? Math.min(1, step.time / EYE_CLICKS.hold) : 0; [...$('pnlEyeMarks').children].forEach((m, i) => m.classList.toggle('on', i < part * 60));
    box.dataset.state = ok ? 'ok' : seen ? 'near' : 'none'; if (ok || text === hint) { if (say.innerHTML !== text) say.innerHTML = text; } hint = text;      // an instruction must be the same twice, so that the text does not flicker
    box.dataset.why = (seen ? 'iris ' + wide.toFixed(0) + ' px, sharp ' + l.sharp.toFixed(1) + ', light ' + lum.toFixed(0) : 'no eye') + ', camera ' + vid.videoWidth + ' x ' + vid.videoHeight;
    /* a locked or covered camera gives one flat colour */
    const d = sx.getImageData(0, 0, small.width, small.height).data; let lo = 255, hi = 0; for (let i = 0; i < d.length; i += 164) { lo = Math.min(lo, d[i]); hi = Math.max(hi, d[i]); } blind = !seen && hi - lo < 12 ? blind + 1 : 0; if (blind > 12) { say.textContent = 'The camera shows no picture. Open its cover or privacy switch.'; began = Date.now(); if (step) step.seen = began; force = false; }
  };
  const tick = () => { if (!live) return; const t0 = performance.now(); try { if (vid.videoWidth) look(); } catch (e) { box.dataset.why = 'error ' + (e && e.message); } if (live) timer = setTimeout(tick, Math.max(25, 120 - (performance.now() - t0))); };
  const cancel = () => finish(null), key = e => { if (e.key === 'Escape') cancel(); }; document.addEventListener('keydown', key);
  $('btnEyeClose').onclick = cancel; $('btnEyeAnyway').onclick = () => { force = true; };
  $('btnEyeTorch').onclick = () => { torch = !torch; stream.getVideoTracks()[0].applyConstraints({ advanced:[{ torch }] }).catch(() => {}); $('btnEyeTorch').classList.toggle('on', torch); };

  await start(); const watch = setInterval(() => { if (!S.sess || S.cur !== 'rintake') cancel(); }, 500);
  /* the picture is on the screen at once; the eye finder may still be loading behind it */
  const shut = () => { live = false; clearTimeout(timer); clearInterval(watch); document.removeEventListener('keydown', key); stream.getTracks().forEach(t => t.stop()); if (lamp) lamp.release().catch(() => {}); if (document.fullscreenElement === box) document.exitFullscreen().catch(() => {}); box.remove(); };
  say.textContent = 'Getting the eye finder ready…';
  try { opt.cfg = await Promise.race([opt.ready, done]); } catch (e) { shut(); throw e; }
  /* the first search is heavy: it starts after the picture has been drawn. Not at all when the screen was closed while loading */
  if (opt.cfg) requestAnimationFrame(() => { timer = setTimeout(tick, 60); });
  const res = await done; shut(); return res;
}

/* Reads a photo file into a canvas, at most max pixels long. */
async function eyeCanvas(blob, max) { const u = URL.createObjectURL(blob); try { const im = new Image(); await new Promise((ok, no) => { im.onload = ok; im.onerror = () => no(new Error('The photo could not be opened.')); im.src = u; }); const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k); c.getContext('2d', { willReadFrequently:true }).drawImage(im, 0, 0, c.width, c.height); return c; } finally { URL.revokeObjectURL(u); } }
