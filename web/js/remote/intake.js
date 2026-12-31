
function rintake() { return document.body.classList.contains('phone') ? rintakePhone() : rintakeDesk(); }
/* saves a case for the ophthalmologist (used by the phone and the laptop screen). v(k): text of a field, P: the photos (intakePhotos), urls: picture addresses to release. Returns the case. */
async function sendCase(pat, P, v, progress) {
  const imp = dx.rank(v('chief'), v('systemic'), v('ocular')).slice(0, 5), data = P.data();
  const photos = await packPhotos({ photoAntR:data.photoAntR, photoAntL:data.photoAntL, extras:data.extras }, progress);
  /* the same key is sent again if the first answer got lost on the way, so that one intake never becomes two cases */
  P.key = P.key || newKey();
  const c = await api('POST', '/cases', { key:P.key, pid:pat.pid, chief:v('chief'), systemic:v('systemic'), ocular:v('ocular'), lens:data.lens, impressions:imp, ...photos });
  P.urls.forEach(u => URL.revokeObjectURL(u));
  return c;
}
/* patient intake on a laptop, Mac or tablet: everything on one page */
function rintakeDesk() {
  S.onBack = null; S.unsaved = null;
  const FLD = [['chief', 'Chief complaints'], ['systemic', 'Systemic illness History'], ['ocular', 'Ocular surgical history']];
  frame('Patient Intake · Remote', '<div id="pnlRemotePatientPicker"></div>' +
    FLD.map(([k, t]) => '<div class="sh-card"><div style="font:700 14px Arial;margin-bottom:6px">' + t + ':</div><textarea id="txtRemote' + k + '" rows="' + (k === 'chief' ? 3 : 2) + '" style="width:100%;font:12px Arial;padding:8px;border:1px solid #b7cdd6;border-radius:8px"></textarea><div class="rchips" data-k="' + k + '">' + phrases.items(k).map(x => '<span class="chip">' + esc(x) + '</span>').join('') + '</div></div>').join('') +
    '<div class="sh-card"><div style="font:700 14px Arial;margin-bottom:6px">Photos</div>' + intakePhotosHTML(false) + '<div class="sh-mut" style="margin-top:8px">Take photo opens a guided camera: follow the words on the screen, the pictures are taken by themselves. A photo that fails a check should be taken again. If it looks good to you, press Use It and the specialist is told.</div></div>' +
    '<div class="sh-card"><div id="pnlRemoteIntakeMessage"></div><button class="sh-btn navy" id="btnRemoteSubmit" disabled>Submit to ophthalmologist</button></div>');
  let pat = null, P = null;
  const upd = () => { $('btnRemoteSubmit').disabled = !(pat && P && !P.missing() && $('txtRemotechief').value.trim()); };
  mountPicker($('pnlRemotePatientPicker'), p => { pat = p; upd(); });
  shell().querySelectorAll('.rchips').forEach(box => box.onclick = e => { const c = e.target.closest('.chip'); if (!c) return; const t = $('txtRemote' + box.dataset.k); t.value = t.value.trim() ? t.value.replace(/[,\s]+$/, '') + ', ' + c.textContent : c.textContent; upd(); });
  ['chief'].forEach(k => $('txtRemote' + k).oninput = upd);
  P = intakePhotos(false, upd); upd();
  $('btnRemoteSubmit').onclick = async () => {
    $('btnRemoteSubmit').disabled = true;
    try {
      const c = await sendCase(pat, P, k => $('txtRemote' + k).value.trim(), n => msg($('pnlRemoteIntakeMessage'), 'info', 'Sending picture ' + n + '…'));
      msg($('pnlRemoteIntakeMessage'), 'ok', 'Submitted. Case <b>' + c.no + '</b> is in the ophthalmologist’s telemedicine queue. You can follow it under Queue.');
      setTimeout(() => go('rqueue'), 1800);
    } catch (e) { msg($('pnlRemoteIntakeMessage'), 'err', 'Could not submit: ' + esc(e.message || e)); $('btnRemoteSubmit').disabled = false; }
  };
}
/* patient intake on a phone: four short steps with one fixed bar (Back / Next) at the bottom */
function rintakePhone() {
  const FLD = [['chief', 'Chief complaints', 'What troubles the patient?'], ['systemic', 'Systemic illness History', 'Diabetes, blood pressure …'], ['ocular', 'Ocular surgical history', 'Earlier eye operations …']], STEP = ['Patient', 'Complaints', 'Photos', 'Send'];
  let pat = null, busy = false, step = 1, sent = false, mine = [], P = null; const part = (n, k) => shell().querySelector('[data-' + n + '="' + k + '"]'), val = k => $('txtRemote' + k).value.trim();
  frame('Patient Intake', '<div class="ri" id="pnlRemoteIntake"><ol class="ri-steps">' + STEP.map((t, i) => '<li data-go="' + (i + 1) + '"><button type="button"><i>' + (i + 1) + '</i><span>' + t + '</span></button></li>').join('') + '</ol>' +
    '<section data-step="1"><div id="pnlRemotePatient"></div><div id="pnlRemoteFind"><label class="ri-lab" for="txtRemoteFind">Find a patient you registered</label><input type="search" id="txtRemoteFind" placeholder="Name, mobile or Patient ID" autocomplete="off"><div id="pnlRemoteFound"></div><button type="button" class="sh-btn ghost ri-wide" id="btnRemoteNewPatient">+ New patient</button></div></section>' +
    '<section data-step="2">' + FLD.map(([k, t, hint], i) => { const inner = '<textarea id="txtRemote' + k + '" rows="' + (i ? 2 : 3) + '" placeholder="' + hint + '"></textarea><div class="rchips" data-k="' + k + '">' + phrases.items(k).map(x => '<button type="button" class="chip">' + esc(x) + '</button>').join('') + '</div>'; return i ? '<details class="ri-more"><summary>' + t + ' <span class="sh-mut" data-note="' + k + '">optional</span></summary>' + inner + '</details>' : '<label class="ri-lab" for="txtRemote' + k + '">' + t + ' *</label>' + inner; }).join('') + '</section>' +
    '<section data-step="3">' + intakePhotosHTML(true) + '</section>' +
    '<section data-step="4"><div id="pnlRemoteSummary"></div><div id="pnlRemoteIntakeMessage"></div></section>' +
    '<div class="ri-bar"><div class="ri-need" id="lblRemoteNeed" role="status"></div><div><button type="button" class="sh-btn ghost" id="btnRemoteBack">◀ Back</button><button type="button" class="sh-btn" id="btnRemoteNext">Next ▶</button><button type="button" class="sh-btn navy" id="btnRemoteSubmit" hidden>Send to doctor</button></div></div></div>');
  const root = $('pnlRemoteIntake');
  /* what is still missing in a step, in words; empty when the step is complete */
  const missing = n => n === 1 ? (pat ? '' : 'Choose a patient') : n === 2 ? (val('chief') ? '' : 'Write or tap the chief complaint') : n === 3 ? (P ? P.missing() : 'Take the photos') : [1, 2, 3].map(missing).find(Boolean) || '';
  const dirty = () => !sent && !!(val('chief') || val('systemic') || val('ocular') || (P && P.any()));
  /* updates the step marks, the bar and the summary */
  const upd = () => {
    if (!root.isConnected) return; root.querySelectorAll('section').forEach(s => { s.hidden = +s.dataset.step !== step; }); root.querySelectorAll('.ri-steps li').forEach(li => { const n = +li.dataset.go; li.className = n === step ? 'now' : n < 4 && !missing(n) ? 'done' : ''; li.querySelector('i').textContent = n !== step && n < 4 && !missing(n) ? '✓' : n; });
    $('btnRemoteNext').hidden = step === 4; $('btnRemoteSubmit').hidden = step !== 4; $('btnRemoteSubmit').disabled = !!missing(4) || busy; $('btnRemoteNext').classList.toggle('wait', !!missing(step)); $('lblRemoteNeed').textContent = step === 4 ? (missing(4) ? 'Still missing: ' + missing(4) : '') : ''; $('btnRemoteBack').textContent = step === 1 ? '◀ Dashboard' : '◀ Back';
    FLD.slice(1).forEach(([k]) => { part('note', k).textContent = val(k) ? '✓ filled' : 'optional'; });
    if (step === 4) summary();
  };
  const show = n => { step = n; upd(); shell().scrollTop = 0; };
  /* leaves the screen, after asking when something would be lost */
  const leave = () => { if (dirty() && !confirm('Leave this intake? What you wrote and the photos will be lost.')) return false; sent = true; go('dash'); return true; };
  $('btnRemoteNext').onclick = () => { const m = missing(step); if (m) { $('lblRemoteNeed').textContent = m; if (step === 3) P.showMissing(); if (navigator.vibrate) navigator.vibrate(40); return; } show(step + 1); };
  $('btnRemoteBack').onclick = () => { if (step > 1) show(step - 1); else leave(); };
  root.querySelectorAll('.ri-steps li').forEach(li => li.onclick = () => { const n = +li.dataset.go; for (let i = 1; i < n; i++) if (missing(i)) { show(i); $('lblRemoteNeed').textContent = missing(i); return; } show(n); });
  if ($('btnShellBack')) $('btnShellBack').onclick = leave;
  /* the back button of the phone: closes the camera or viewer, or goes one step back, instead of leaving the website */
  const guard = () => { try { window.history.pushState({ intake:1 }, ''); } catch (e) {} };
  S.onBack = () => { if (!root.isConnected) return; const open = $('btnEyeClose') || $('btnEyeViewerClose'); if (open) { open.click(); guard(); } else if (step > 1) { show(step - 1); guard(); } else if (!leave()) guard(); }; guard();
  S.unsaved = () => root.isConnected && dirty();

  /* ---- step 1: patient ---- */
  const pick = p => { pat = p; setPatient(p); $('pnlRemotePatient').innerHTML = p ? '<div class="ri-lab">Patient</div>' + patCard(p) + '<button type="button" class="sh-btn ghost sm" id="btnRemoteChange">Change patient</button>' : ''; $('pnlRemoteFind').hidden = !!p; if (p) $('btnRemoteChange').onclick = () => { pick(null); found(); }; upd(); };
  /* lists the patients of this remote doctor: the newest first, or those that match the search box */
  const found = () => {
    const q = $('txtRemoteFind').value.trim().toLowerCase(), d = q.replace(/[\s-]/g, ''), list = mine.filter(p => !q || patName(p).toLowerCase().includes(q) || (p.village || '').toLowerCase().includes(q) || (/^\d+$/.test(d) && (p.mobile.includes(d) || p.pid.includes(d)))).slice(0, q ? 20 : 5);
    $('pnlRemoteFound').innerHTML = (mine.length && !q ? '<div class="sh-mut" style="margin:10px 0 2px">Newest patients</div>' : '') + (list.map(p => '<button type="button" class="ri-pat" data-pid="' + esc(p.pid) + '"><b>' + esc(patName(p)) + '</b><span>' + [p.age ? 'Age ' + esc(p.age) : '', esc(p.village), esc(p.mobile)].filter(Boolean).join(' · ') + '</span><span>ID ' + esc(p.pid) + '</span></button>').join('') || '<div class="sh-msg info">' + (mine.length ? 'No patient matches. You see only the patients you registered yourself.' : 'You have not registered any patient yet. Press “New patient”.') + '</div>');
    root.querySelectorAll('[data-pid]').forEach(b => b.onclick = () => { pick(mine.find(p => p.pid === b.dataset.pid)); show(2); });
  };
  $('txtRemoteFind').oninput = found; $('btnRemoteNewPatient').onclick = () => { if (!dirty() || confirm('Register a new patient? What you wrote and the photos will be lost.')) { sent = true; go('reg'); } };
  const ready = S.intakePat; S.intakePat = null; setPatient(null); const oldChip = document.querySelector('.sh-top .sh-chip'); if (oldChip) oldChip.remove();
  listPatients().then(ps => { if (!root.isConnected) return; mine = ps.sort((a, b) => b.created - a.created); if (!pat) found(); }).catch(e => { if (root.isConnected) msg($('pnlRemoteFound'), 'err', esc(e.message || e)); });

  /* ---- step 2: complaints; a tapped phrase is added, tapped again it is taken out ---- */
  const parts = k => val(k).split(/\s*,\s*/).filter(Boolean), marks = k => part('k', k).querySelectorAll('.chip').forEach(c => c.classList.toggle('on', parts(k).some(x => x.toLowerCase() === c.textContent.toLowerCase())));
  FLD.forEach(([k]) => { $('txtRemote' + k).oninput = () => { marks(k); upd(); }; part('k', k).onclick = e => { const c = e.target.closest('.chip'); if (!c) return; const t = c.textContent, L = parts(k), i = L.findIndex(x => x.toLowerCase() === t.toLowerCase()); if (i >= 0) L.splice(i, 1); else L.push(t); $('txtRemote' + k).value = L.join(', '); marks(k); upd(); }; });

  /* ---- step 3: photos ---- */
  P = intakePhotos(true, upd);

  /* ---- step 4: check and send ---- */
  function summary() {
    const row = (n, t, body) => '<div class="ri-sum"><div><b>' + t + '</b><button type="button" class="ri-link" data-edit="' + n + '">Change</button></div>' + body + '</div>', none = '<span class="sh-mut">Not written</span>';
    $('pnlRemoteSummary').innerHTML = row(1, 'Patient', pat ? esc(patName(pat)) + (pat.age ? ', ' + esc(pat.age) : '') + '<br><span class="sh-mut">' + esc(pat.village) + ' · ID ' + esc(pat.pid) + '</span>' : none) + FLD.map(([k, t]) => row(2, t, val(k) ? esc(val(k)) : none)).join('') + row(3, 'Photos', P.summary());
    root.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => show(+b.dataset.edit));
  }
  $('btnRemoteSubmit').onclick = async () => {
    if (missing(4) || busy) return; busy = true; $('btnRemoteSubmit').disabled = true; $('btnRemoteSubmit').textContent = 'Sending…'; msg($('pnlRemoteIntakeMessage'), '', '');
    try {
      const c = await sendCase(pat, P, val, n => msg($('pnlRemoteIntakeMessage'), 'info', 'Sending picture ' + n + '…'));
      sent = true; setPatient(null); root.innerHTML = '<div class="ri-done"><div class="tick">✓</div><h2>Sent to the ophthalmologist</h2><p>Case <b>' + c.no + '</b><br>' + esc(patName(pat)) + '</p><button type="button" class="sh-btn ri-wide" id="btnRemoteAnother">New intake</button><button type="button" class="sh-btn ghost ri-wide" id="btnRemoteQueue">See my queue</button></div>';
      shell().scrollTop = 0; $('btnRemoteAnother').onclick = () => go('rintake'); $('btnRemoteQueue').onclick = () => go('rqueue'); if ($('btnShellBack')) $('btnShellBack').onclick = () => go('dash'); S.onBack = () => { if (root.isConnected) go('dash'); };
    } catch (e) { busy = false; $('btnRemoteSubmit').disabled = false; $('btnRemoteSubmit').textContent = 'Send to doctor'; msg($('pnlRemoteIntakeMessage'), 'err', 'Not sent. Your work is still here; check the internet and press Send again.<br><span class="sh-mut">' + esc(e.message || e) + '</span>'); }
  };
  found(); if (ready) { pick(ready); show(2); } else upd();
}
/* the phone's back button and a page refresh, for screens that set S.onBack / S.unsaved (patient intake) */
window.addEventListener('popstate', () => { if (S.cur === 'rintake' && S.onBack) S.onBack(); });
window.addEventListener('beforeunload', e => { if (S.cur === 'rintake' && S.unsaved && S.unsaved()) { e.preventDefault(); e.returnValue = ''; } });
/* remote doctor: queue and case */
