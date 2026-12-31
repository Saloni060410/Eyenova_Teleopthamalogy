
/* ophthalmologist: the patient queue, new cases first */
const STATUSES = ['All', 'New', 'Prescribed', 'Call for exam'];
async function tm() {
  const turn = S.turn;
  let pts = {}, rows = [];
  const load = async () => {
    const [ps, cs] = await Promise.all([listPatients(), listCases()]);
    pts = {}; ps.forEach(p => pts[p.pid] = p);
    rows = cs.sort((a, b) => (a.status === 'New' ? 0 : 1) - (b.status === 'New' ? 0 : 1) || b.ts - a.ts);
  };
  await load();
  if (turn !== S.turn) return;
  frame('Patient queue', '<div class="sh-row" id="pnlTmFilter" style="margin-bottom:14px"></div><div class="sh-card" id="pnlTmQueue"></div>', false);
  const table = () => {
    const want = S.tmFilter || 'All', shown = rows.filter(c => want === 'All' || c.status === want);
    $('pnlTmFilter').innerHTML = STATUSES.map(s => '<button class="sh-btn sm' + (s === want ? '' : ' ghost') + '" data-status="' + s + '">' + s + ' · ' + rows.filter(c => s === 'All' || c.status === s).length + '</button>').join('');
    $('pnlTmFilter').querySelectorAll('[data-status]').forEach(b => b.onclick = () => { S.tmFilter = b.dataset.status; table(); });
    $('pnlTmQueue').innerHTML = shown.length ? '<table class="sh-t mcards"><tr><th>Case</th><th>Patient</th><th>Remote doctor</th><th>Complaint</th><th>Submitted</th><th>Status</th><th></th></tr>' + shown.map(c => '<tr><td>' + esc(c.no) + '</td><td>' + esc(pts[c.pid] ? patName(pts[c.pid]) : c.pid) + '</td><td>' + esc(c.remoteName) + '</td><td>' + esc(c.chief.slice(0, 50)) + '</td><td>' + fmtDT(c.ts) + '</td><td>' + pill(c.status) + '</td><td><button class="sh-btn sm" data-c="' + c.id + '">Open</button></td></tr>').join('') + '</table>' : '<span class="sh-mut">' + (rows.length ? 'No case with this status.' : 'No cases yet.') + '</span>';
    $('pnlTmQueue').querySelectorAll('[data-c]').forEach(b => b.onclick = () => { S.caseId = b.dataset.c; go('tmcase'); });
  };
  table();
  refreshEvery(async () => { await load(); if (turn === S.turn) table(); });
}
