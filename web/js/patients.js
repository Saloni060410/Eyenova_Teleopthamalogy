/* Patient list: every registered patient the signed-in user may see, with their cases. */
async function patients() {
  setPatient(null);
  const turn = S.turn, [list, cases] = await Promise.all([listPatients(), listCases()]);
  if (turn !== S.turn) return;
  list.sort((a, b) => b.created - a.created);
  const mine = pid => cases.filter(c => c.pid === pid), remote = S.sess.role === 'remote';
  frame('Patient list', '<div class="sh-card"><label class="f" style="max-width:420px">Search by name, village, mobile number or Patient ID<input type="search" id="txtListSearch" autocomplete="off"></label><div id="pnlList" style="margin-top:12px"></div></div><div id="pnlListPatient"></div>');
  const open = pid => {
    const p = list.find(x => x.pid === pid), host = $('pnlListPatient'), rows = mine(pid);
    host.innerHTML = '<div class="sh-card">' + patCard(p) +
      (rows.length ? '<table class="sh-t mcards" style="margin-top:12px"><tr><th>Case</th><th>Complaint</th><th>Submitted</th><th>Status</th><th></th></tr>' + rows.map(c => '<tr><td>' + esc(c.no) + '</td><td>' + esc(c.chief.slice(0, 60)) + '</td><td>' + fmtDT(c.ts) + '</td><td>' + pill(c.status) + '</td><td><button class="sh-btn sm" data-c="' + c.id + '">Open</button></td></tr>').join('') + '</table>' : '<p class="sh-mut">No case has been sent for this patient.</p>') +
      (remote ? '<div style="margin-top:12px"><button class="sh-btn navy" id="btnListIntake">Start patient intake</button></div>' : '') + '</div>';
    host.querySelectorAll('[data-c]').forEach(b => b.onclick = () => {
      if (remote) { S.openCase = b.dataset.c; go('rqueue'); } else { S.caseId = b.dataset.c; go('tmcase'); }
    });
    if ($('btnListIntake')) $('btnListIntake').onclick = () => { S.intakePat = p; go('rintake'); };
    host.scrollIntoView({ behavior:'smooth' });
  };
  const table = () => {
    const q = $('txtListSearch').value.trim().toLowerCase();
    const shown = list.filter(p => !q || [patName(p), p.village, p.mobile, p.pid].join(' ').toLowerCase().includes(q));
    $('pnlList').innerHTML = shown.length ? '<table class="sh-t mcards"><tr><th>Patient ID</th><th>Name</th><th>Age / Sex</th><th>Village</th><th>Mobile</th><th>Cases</th><th></th></tr>' + shown.map(p => '<tr><td>' + esc(p.pid) + '</td><td>' + esc(patName(p)) + '</td><td>' + esc([p.age, p.sex].filter(Boolean).join(' / ')) + '</td><td>' + esc(p.village) + '</td><td>' + esc(p.mobile) + '</td><td>' + mine(p.pid).length + '</td><td><button class="sh-btn sm" data-p="' + esc(p.pid) + '">Open</button></td></tr>').join('') + '</table>' : '<span class="sh-mut">' + (list.length ? 'No patient matches.' : 'No patients yet.') + '</span>';
    $('pnlList').querySelectorAll('[data-p]').forEach(b => b.onclick = () => open(b.dataset.p));
  };
  $('txtListSearch').oninput = table;
  table();
}
