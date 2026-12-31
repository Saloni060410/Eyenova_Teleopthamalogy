
/* remote doctor: dashboard */
async function remoteDash() {
  const turn = S.turn, mine = await listCases();
  if (turn !== S.turn) return;
  const ready = mine.filter(c => c.status !== 'New').length;
  frame('Remote Ophthalmology', '<div class="sh-cards" style="margin-bottom:16px"><button class="sh-tile" data-go="reg"><b>Create Patient</b><span>Register a new patient and get the Patient ID</span></button><button class="sh-tile primary" data-go="rintake"><b>Patient Intake</b><span>Complaints, history and eye photos, sent to the ophthalmologist</span></button>' +
    '<button class="sh-tile" data-go="rqueue"><b>Queue</b><span>' + mine.length + ' case(s) · ' + ready + ' answered</span></button><button class="sh-tile" data-go="patients"><b>Patient list</b><span>Your patients and their cases</span></button></div>' +
    '<div class="sh-card"><h2>My mobile number for WhatsApp alerts</h2><div class="sh-row"><label class="f" style="max-width:260px">Mobile number<input type="text" id="txtRemoteMobile" inputmode="numeric" value="' + esc(S.sess.mobile || '') + '"></label><button class="sh-btn" id="btnRemoteMobileSave">Save</button></div><div id="pnlRemoteMobileMessage"></div><div class="sh-mut">The ophthalmologist can open WhatsApp with a ready message to this number when your prescription is ready.</div></div>', false);
  shell().querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
  $('btnRemoteMobileSave').onclick = async () => { const m = $('txtRemoteMobile').value.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, ''); if (m && !/^[6-9]\d{9}$/.test(m)) { msg($('pnlRemoteMobileMessage'), 'err', 'Enter a 10-digit mobile number.'); return; } try { S.sess.mobile = (await api('PUT', '/me/mobile', { mobile:m })).mobile; msg($('pnlRemoteMobileMessage'), 'ok', m ? 'Saved.' : 'Number removed.'); } catch (e) { msg($('pnlRemoteMobileMessage'), 'err', esc(e.message)); } };
}
