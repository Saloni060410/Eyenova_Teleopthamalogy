/* Patient card, search by name or mobile, and the Patient ID box. */
const patCard = p => '<div class="sh-card" style="margin:10px 0;background:#f4fafb"><b style="font-size:17px">' + esc(patName(p)) + '</b> <span class="sh-chip" style="background:#0b3a5b;color:#fff">' + esc(p.pid) + '</span><div class="sh-mut" style="margin-top:4px">' +
  [p.age ? 'Age ' + esc(p.age) : '', esc(p.sex || ''), esc(p.village), 'Mobile ' + esc(p.mobile), p.a4 ? 'Aadhaar XXXX XXXX ' + esc(p.a4) : ''].filter(Boolean).join(' · ') + '</div></div>';
function searchUI(host, onSelect) {
  host.innerHTML = '<div class="sh-row"><label class="f">Name<input type="text" class="qn"></label><label class="f">Surname<input type="text" class="qs"></label><label class="f">Village<input type="text" class="qv"></label><label class="f">Mobile number<input type="text" class="qm" inputmode="numeric"></label><button class="sh-btn qb" type="button">Search</button></div><div class="qr"></div>';
  const run = async () => {
    const v = c => host.querySelector(c).value.trim().toLowerCase(), n = v('.qn'), s = v('.qs'), vi = v('.qv'), m = v('.qm').replace(/\D/g, '');
    const out = host.querySelector('.qr');
    if (!n && !s && !vi && !m) { msg(out, 'info', 'Type at least one of name, surname, village or mobile number.'); return; }
    let list; try { list = await listPatients(); } catch (e) { msg(out, 'err', esc(e.message)); return; }
    list = list.filter(p => (!n || p.name.toLowerCase().includes(n)) && (!s || p.surname.toLowerCase().includes(s)) && (!vi || p.village.toLowerCase().includes(vi)) && (!m || p.mobile.includes(m))).sort((a, b) => b.created - a.created);
    if (!list.length) { msg(out, 'info', 'No matching patient found.'); return; }
    out.innerHTML = '<div class="sh-scroll" style="margin-top:12px"><table class="sh-t"><tr><th>Patient ID</th><th>Name</th><th>Village</th><th>Mobile</th><th></th></tr>' +
      list.slice(0, 50).map(p => '<tr><td>' + esc(p.pid) + '</td><td>' + esc(patName(p)) + '</td><td>' + esc(p.village) + '</td><td>' + esc(p.mobile) + '</td><td><button class="sh-btn sm" data-p="' + esc(p.pid) + '">Select Patient</button></td></tr>').join('') + '</table></div>' +
      (list.length > 50 ? '<div class="sh-mut">Showing the first 50 of ' + list.length + '. Narrow the search.</div>' : '');
    out.querySelectorAll('[data-p]').forEach(b => b.onclick = () => onSelect(list.find(p => p.pid === b.dataset.p)));
  };
  host.querySelector('.qb').onclick = run;
  host.querySelectorAll('input').forEach(i => i.onkeydown = e => { if (e.key === 'Enter' && !i.getAttribute('aria-activedescendant')) run(); });      // Enter on a marked suggestion only chooses it
}
/* a Patient ID box with Find and an optional name / mobile search; calls onChange(patient|null) */
function mountPicker(host, onChange) {
  host.innerHTML = '<div class="sh-card"><div class="sh-row"><label class="f" style="max-width:300px">Patient ID<input type="text" class="pi" placeholder="1612202601" autocapitalize="characters"></label><button class="sh-btn pf">Find</button><button class="sh-btn ghost ps">Search by name / mobile</button></div>' +
    '<div class="pm"></div><div class="pr" hidden></div><div class="pd"></div></div>';
  const q = c => host.querySelector(c), show = p => { q('.pd').innerHTML = p ? patCard(p) : ''; q('.pr').hidden = true; if (p) q('.pi').value = p.pid; setPatient(p); onChange(p); };
  const find = async () => {
    const id = q('.pi').value.trim().toUpperCase(); if (!id) { msg(q('.pm'), 'err', 'Enter a Patient ID.'); return; }
    try { const p = await getPatient(id); if (!p) { show(null); msg(q('.pm'), 'err', 'No patient with ID ' + esc(id) + '. Register the patient first, or search by name or mobile.'); return; } msg(q('.pm'), '', ''); show(p); }
    catch (e) { msg(q('.pm'), 'err', esc(e.message)); }
  };
  q('.pf').onclick = find; q('.pi').onkeydown = e => { if (e.key === 'Enter') find(); };
  q('.ps').onclick = () => { const r = q('.pr'); r.hidden = !r.hidden; if (!r.hidden && !r.firstChild) { searchUI(r, p => { msg(q('.pm'), '', ''); show(p); }); } };
  if (S.pat) { setPatient(null); const c = document.querySelector('.sh-chip'); if (c) c.remove(); }   // every screen starts with no patient chosen
  onChange(null);
}
