/* ophthalmologist: one case, the possible diagnoses, then the final diagnosis and prescription */
async function tmcase() {
  const turn = S.turn;
  frame('Case', '<div class="sh-card"><div id="pnlTmLoading" class="sh-mut">Loading the case…</div></div>');
  const c = await getCase(S.caseId), p = await getPatient(c.pid), u = { mobile:c.remoteMobile }, decided = c.status !== 'New';
  Object.assign(c, await unpackPhotos({ photoAntR:c.photoAntR, photoAntL:c.photoAntL, extras:c.extras }, n => { if (turn === S.turn && $('pnlTmLoading')) $('pnlTmLoading').textContent = 'Loading picture ' + n + '…'; }));
  if (turn !== S.turn) return;
  const txt = (t, v) => '<div style="margin-bottom:8px"><b>' + t + ':</b><div style="white-space:pre-wrap">' + (esc(v) || '<span class="sh-mut">Not written</span>') + '</div></div>';
  const TA = 'width:100%;font:12px Arial;padding:8px;border:1px solid #b7cdd6;border-radius:8px', shots = [['Left anterior', c.photoAntL], ['Right anterior', c.photoAntR]].filter(x => x[1]);
  const crops = shots.flatMap(([t, ph]) => (ph.views || []).map(v => [t + ' · ' + v.label, v])), opts = (c.extras || []).map(x => [x.label + ' · ' + (x.eye === 'L' ? 'left' : 'right') + ' eye', x.photo]);
  const small = list => '<div class="wz-thumbs">' + list.map(([t, ph]) => '<div class="wz-th wz-view"><img alt="' + esc(t) + '" data-more="1" src="' + imgUrl(ph) + '"><div>' + esc(t) + '</div></div>').join('') + '</div>';
  const imps = dx.rank(c.chief, c.systemic, c.ocular).slice(0, 8);
  frame('Case ' + esc(c.no), '<div class="sh-card"><div class="sh-row"><h2 style="margin:0">' + esc(p ? patName(p) : c.pid) + '</h2>' + pill(c.status) + '</div><div class="sh-mut" style="margin-top:4px">' + (p ? [p.age ? 'Age ' + esc(p.age) : '', esc(p.sex || ''), esc(p.village), 'Mobile ' + esc(p.mobile)].filter(Boolean).join(' · ') + ' · ' : '') + 'Patient ID ' + esc(c.pid) + ' · sent by ' + esc(c.remoteName) + ' on ' + fmtDT(c.ts) + '</div></div>' +
    '<div class="sh-card">' + txt('Chief complaints', c.chief) + txt('Systemic illness History', c.systemic) + txt('Ocular surgical history', c.ocular) + '</div>' +
    '<div class="sh-card"><h2>Photos</h2>' + (c.lens ? '<div class="sh-mut" style="margin-bottom:8px">Macro lens ' + esc(c.lens) + '</div>' : '') + '<div class="sh-grid2" style="grid-template-columns:1fr 1fr">' + shots.map(([t, ph], i) => '<div><div class="sh-mut"><b>' + t + (c.side ? ' · ' + esc(c.side) + ' eye' : '') + '</b> ' + esc(eyeHow(ph.how || (t.includes('nterior') ? c.howAnt : c.howEye))) + '</div>' + (ph.check && ph.check.used_anyway ? '<div class="sh-msg err">The village doctor used this photo although these checks failed: ' + esc(ph.check.failed.join(', ')) + '</div>' : '') + '<img alt="' + t + '" data-big="' + i + '" src="' + imgUrl(ph) + '" style="max-width:100%;max-height:260px;border-radius:8px;border:1px solid var(--sh-line);cursor:zoom-in"><div style="margin-top:6px"><button class="sh-btn sm" data-open="' + i + '">Open: original and enhanced</button></div></div>').join('') + '</div>' + (opts.length ? '<div style="margin-top:12px"><b>Optional photos</b>' + small(opts) + '</div>' : '') + (crops.length ? '<div style="margin-top:12px"><b>Crops and enhanced close-ups</b>' + small(crops) + '</div>' : '') + '</div>' +
    '<div class="sh-card" id="pnlTmPossible"><h2>Possible diagnosis</h2><div class="sh-mut" style="margin-bottom:6px">Suggestions only. The final diagnosis is the doctor\'s.</div>' +
      '<b>From the complaints and history</b> <span class="sh-mut">(Diagnosis Excel)</span>' + (imps.length ? '<table class="sh-t">' + imps.map((n, i) => '<tr><td style="width:30px"><b>' + (i + 1) + '</b></td><td>' + esc(n) + '</td></tr>').join('') + '</table>' : '<div class="sh-mut">No suggestion from the complaints entered.</div>') +
      '<div style="margin-top:12px"><b>From the close-up photos</b> <span class="sh-mut">(computer suggestion)</span></div><div id="pnlTmChecks"></div></div>' +
    '<div id="pnlTmActions"></div>');
  shell().querySelectorAll('[data-more]').forEach(im => im.onclick = () => { modal('<img alt="" src="' + im.src + '" style="max-width:100%"><div style="margin-top:10px"><button class="sh-btn ghost" id="mx">Close</button></div>'); $('mx').onclick = closeModal; });
  /* the computer suggestion on each close-up, only where its files (folder "ai") are on the website */
  const host = $('pnlTmChecks'), close = shots.filter(x => x[0].includes('nterior') && x[1].buf), none = () => { host.innerHTML = '<div class="sh-mut">No photo suggestion is available for this case.</div>'; };
  if (!close.length) none();
  else fetch(CHECK_DIR + CHECK_MODEL, { method:'HEAD' }).then(async r => { if (!r.ok) return none(); for (const [t, ph] of close) { if (!host.isConnected) return; host.insertAdjacentHTML('beforeend', '<div style="margin-top:8px"><div class="sh-mut" style="margin-bottom:6px"><b>' + t + '</b></div><div></div></div>'); await checkShow(host.lastElementChild.lastElementChild, ph); } }).catch(none);
  shell().querySelectorAll('[data-big], [data-open]').forEach(b => b.onclick = () => { const i = +(b.dataset.big || b.dataset.open), q = shots[i]; if (q[1] && q[1].buf) eyeViewer(q[1], q[0] + (c.side ? ' · ' + c.side + ' eye' : '') + (p ? ' · ' + patName(p) : '')); else toast('This photo could not be loaded.'); });
  const act = $('pnlTmActions');
  if (decided) {
    const digits = String((u && u.mobile) || '').replace(/\D/g, ''), text = 'The answer for telemedicine case ' + c.no + ' is ready. Please sign in to see it.';
    act.innerHTML = '<div class="sh-card"><h2>' + (c.status === 'Prescribed' ? 'Prescription sent' : 'Sent for physical examination') + '</h2>' +
      (c.status === 'Prescribed' ? txt('Final diagnosis', c.dx) + txt('Rx', c.rx) + txt('Advice', c.adv) : txt('Note for the remote doctor', c.note)) +
      '<div class="sh-mut">' + fmtDT(c.doneTs) + ' by ' + esc(c.doneBy) + '. This case is finished.</div></div>' +
      '<div class="sh-card"><h2>Tell the remote doctor</h2>' + (digits ? '<a class="sh-btn" target="_blank" rel="noopener" href="https://wa.me/' + (digits.length === 10 ? '91' + digits : digits) + '?text=' + encodeURIComponent(text) + '">Open WhatsApp with the message</a><div class="sh-mut" style="margin-top:6px">WhatsApp opens with the message ready to send from your account. The app cannot send it by itself.</div>' : '<div class="sh-msg info">' + esc(c.remoteName) + ' has not saved a mobile number yet. The remote doctor can add it on their dashboard.</div>') + '</div>';
    return;
  }
  act.innerHTML = '<div class="sh-card"><h2>Final diagnosis by doctor</h2><div class="sh-mut" style="margin-bottom:8px">Choose one. The case ends when you send.</div><div class="sh-row"><button class="sh-btn" id="btnTmFinalDiagnosis">Final diagnosis</button><button class="sh-btn ghost" id="btnTmPhysicalExam">Physical examination</button></div></div><div id="pnlTmBody"></div>';
  const body = $('pnlTmBody'), pick = which => { $('btnTmFinalDiagnosis').className = 'sh-btn' + (which === 'F' ? '' : ' ghost'); $('btnTmPhysicalExam').className = 'sh-btn' + (which === 'P' ? '' : ' ghost'); };
  $('btnTmPhysicalExam').onclick = () => {
    pick('P');
    body.innerHTML = '<div class="sh-card"><h2>Physical examination</h2><label class="f"><span>Note for the remote doctor (optional)</span><input type="text" id="txtTmNote"></label><div style="margin-top:12px"><button class="sh-btn navy" id="btnTmSendPhysicalExam">Send for physical examination</button></div></div>';
    $('btnTmSendPhysicalExam').onclick = async () => { $('btnTmSendPhysicalExam').disabled = true; try { await api('POST', '/cases/' + c.id + '/answer', { status:'Call for exam', note:$('txtTmNote').value.trim() }); toast('Sent. The remote doctor will see it in their queue.'); go('dash'); } catch (e) { toast(e.message); $('btnTmSendPhysicalExam').disabled = false; } };
  };
  $('btnTmFinalDiagnosis').onclick = () => {
    pick('F');
    body.innerHTML = '<div class="sh-card"><h2>Choose the final diagnosis</h2>' +
      (imps.length ? '<table class="sh-t">' + imps.map(n => '<tr><td>' + esc(n) + '</td><td style="width:40px"><input type="checkbox" data-d="' + esc(n) + '"></td></tr>').join('') + '</table>' : '') +
      '<label class="f" style="margin-top:10px"><span>Other diagnosis (type it if it is not in the list)</span><input type="text" id="txtTmOtherDx"></label><div style="margin-top:10px"><button class="sh-btn" id="btnTmConfirmFinal">Confirm final diagnosis</button></div></div><div id="pnlTmCompose"></div>';
    $('btnTmConfirmFinal').onclick = () => {
      const other = $('txtTmOtherDx').value.trim(), names = [...body.querySelectorAll('[data-d]:checked')].map(x => x.dataset.d).concat(other ? [other] : []); if (!names.length) { toast('Tick or type a diagnosis.'); return; }
      const diagnosis = names.join(' + '), ph = dx.rxPhrases(names), box = $('pnlTmCompose');
      box.innerHTML = '<div class="sh-card"><h2>Final diagnosis: ' + esc(diagnosis) + '</h2><div class="sh-grid2" style="grid-template-columns:1fr 1fr"><div><div style="font:700 14px Arial">Rx</div><textarea id="txtTmRx" rows="6" style="' + TA + '"></textarea><div class="rchips" data-t="rx">' + ph.rx.map(x => '<span class="chip">' + esc(x) + '</span>').join('') + '<span class="chip" data-nl="1">↵ new line</span></div></div>' +
        '<div><div style="font:700 14px Arial">Advice</div><textarea id="txtTmAdvice" rows="6" style="' + TA + '"></textarea><div class="rchips" data-t="adv">' + ph.adv.map(x => '<span class="chip">' + esc(x) + '</span>').join('') + '</div></div></div>' +
        '<div style="margin-top:12px"><button class="sh-btn navy" id="btnTmSendPrescription">Send prescription</button></div><div id="pnlTmMessage"></div></div>';
      box.querySelectorAll('.rchips').forEach(cb => cb.onclick = e => { const ch = e.target.closest('.chip'); if (!ch) return; const t = $(cb.dataset.t === 'rx' ? 'txtTmRx' : 'txtTmAdvice'), v = t.value; if (ch.dataset.nl) t.value = v.replace(/\n+$/, '') + '\n'; else t.value = !v.trim() ? ch.textContent : cb.dataset.t === 'rx' ? (/\n$/.test(v) ? v + ch.textContent : v + ' ' + ch.textContent) : v.replace(/\n+$/, '') + '\n' + ch.textContent; });
      $('btnTmSendPrescription').onclick = async () => {
        const rx = $('txtTmRx').value.trim(), adv = $('txtTmAdvice').value.trim(); if (!rx && !adv) { msg($('pnlTmMessage'), 'err', 'Write the Rx or the advice first.'); return; }
        $('btnTmSendPrescription').disabled = true; try { await api('POST', '/cases/' + c.id + '/answer', { status:'Prescribed', dx:diagnosis, rx, adv }); toast('Prescription sent to the remote doctor.'); go('dash'); } catch (e) { msg($('pnlTmMessage'), 'err', esc(e.message)); $('btnTmSendPrescription').disabled = false; }
      };
      box.scrollIntoView({ behavior:'smooth' });
    };
  };
}
