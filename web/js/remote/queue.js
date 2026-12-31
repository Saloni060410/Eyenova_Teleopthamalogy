
/* remote doctor: queue and case */
async function rqueue() {
  const turn = S.turn, host = () => $('pnlRemoteQueue');
  let pts = {}, rows = [];
  const load = async () => { const [ps, cs] = await Promise.all([listPatients(), listCases()]); pts = {}; ps.forEach(p => pts[p.pid] = p); rows = cs; };
  await load();
  if (turn !== S.turn) return;
  frame('Queue · Remote', '<div class="sh-card" id="pnlRemoteQueue"></div><div id="pnlRemoteCase"></div>');
  const open = id => {
    const c = rows.find(x => x.id === id), p = c && pts[c.pid], host = $('pnlRemoteCase');
    if (!c) return;
    host.innerHTML = '<div class="sh-card"><h2>' + esc(c.no) + ' ' + pill(c.status) + '</h2>' +
      (c.status === 'New' ? '<div class="sh-msg info">Waiting for the ophthalmologist.</div>' : c.status === 'Call for exam' ? '<div class="sh-msg info"><b>The ophthalmologist asks you to call the patient for a physical examination.</b>' + (c.note ? '<br>' + esc(c.note) : '') + '</div>' : '') + '</div>' +
      (c.status === 'Prescribed' ? '<div id="pnlPrintWrap">' + rxSheet(c, p) + '<div class="noprint" style="margin-top:10px"><button class="sh-btn navy" id="btnRxSheetPrint">Print / Save as PDF</button></div></div>' : '');
    if ($('btnRxSheetPrint')) $('btnRxSheetPrint').onclick = printSheet; host.scrollIntoView({ behavior:'smooth' });
  };
  const table = () => {
    host().innerHTML = rows.length ? '<table class="sh-t mcards"><tr><th>Case</th><th>Patient</th><th>Submitted</th><th>Status</th><th></th></tr>' + rows.map(c => '<tr><td>' + esc(c.no) + '</td><td>' + esc(pts[c.pid] ? patName(pts[c.pid]) : c.pid) + '</td><td>' + fmtDT(c.ts) + '</td><td>' + pill(c.status) + '</td><td><button class="sh-btn sm" data-c="' + c.id + '">Open</button></td></tr>').join('') + '</table>' : '<span class="sh-mut">No cases yet. Use Patient Intake to send one.</span>';
    host().querySelectorAll('[data-c]').forEach(b => b.onclick = () => open(b.dataset.c));
  };
  table();
  if (S.openCase) { open(S.openCase); S.openCase = null; }
  refreshEvery(async () => { await load(); if (turn === S.turn) table(); });
}
