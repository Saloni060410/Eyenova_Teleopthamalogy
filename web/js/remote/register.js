/* Remote doctor: register a new patient. */
function reg() {
  frame('Create Patient',
    '<div class="sh-card"><h2>Create Patient ID</h2><form id="frmRegister" novalidate><div class="sh-row"><label class="f">First name *<input type="text" id="txtRegFirstName" autocomplete="off"></label><label class="f">Surname *<input type="text" id="txtRegSurname" autocomplete="off"></label>' +
    '<label class="f" style="max-width:110px;min-width:90px">Age<input type="number" id="txtRegAge" min="0" max="120"></label><label class="f" style="max-width:150px">Sex<select id="cmbRegSex"><option value="">-</option><option>Male</option><option>Female</option><option>Other</option></select></label></div>' +
    '<div class="sh-row" style="margin-top:10px"><label class="f">Village / town *<input type="text" id="txtRegVillage" autocomplete="off"></label><label class="f">Mobile number *<input type="text" id="txtRegMobile" inputmode="numeric" maxlength="14"></label><label class="f">Aadhaar number (optional)<input type="text" id="txtRegAadhaar" inputmode="numeric" maxlength="14" autocomplete="off"></label></div>' +
    '<div class="sh-err" id="lblRegError"></div><div class="sh-row"><button class="sh-btn" type="submit">Create Patient ID</button></div></form><div id="pnlRegResult"></div></div>' +
    '');
  /* suggestions while typing; anything else may still be typed */
  let help = regHelp([]); regSuggest($('txtRegFirstName'), () => help.first); regSuggest($('txtRegSurname'), () => help.sur); regSuggest($('txtRegVillage'), () => help.vil);
  const learn = () => listPatients().then(ps => { help = regHelp(ps); }).catch(() => {}); learn(); $('frmRegister').addEventListener('reset', learn);      // after each new patient the lists are read again
  $('frmRegister').onsubmit = async e => {
    e.preventDefault();
    const n = $('txtRegFirstName').value.trim(), s = $('txtRegSurname').value.trim(), v = $('txtRegVillage').value.trim(), m = $('txtRegMobile').value.replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, ''), a = $('txtRegAadhaar').value.replace(/[\s-]/g, ''), age = $('txtRegAge').value.trim();
    const bad = !n ? 'Enter the first name.' : !s ? 'Enter the surname.' : !v ? 'Enter the village or town.' : !/^[6-9]\d{9}$/.test(m) ? 'Enter a 10-digit mobile number.' :
      a && !/^\d{12}$/.test(a) ? 'Aadhaar must be 12 digits, or leave it empty.' : age && (+age < 0 || +age > 120) ? 'Age must be between 0 and 120.' : '';
    $('lblRegError').textContent = bad; if (bad) return;
    const button = $('frmRegister').querySelector('button[type=submit]');
    button.disabled = true;
    try {
      const p = await createPatient({ name:n, surname:s, age, sex:$('cmbRegSex').value, village:v, mobile:m, aadhaar:a });
      setPatient(p);
      msg($('pnlRegResult'), 'ok', 'Patient registered. Patient ID: <span class="sh-big">' + esc(p.pid) + '</span>' + patCard(p));
      $('frmRegister').reset();
      if (document.body.classList.contains('phone')) { const b = document.createElement('button'); b.type = 'button'; b.className = 'sh-btn navy ri-wide'; b.id = 'btnRegStartIntake'; b.textContent = 'Start patient intake ▶'; b.onclick = () => { S.intakePat = p; go('rintake'); }; $('pnlRegResult').prepend(b); b.scrollIntoView({ block:'center' }); b.focus({ preventScroll:true }); }
    } catch (err) {
      const dup = err.data && err.data.patient;
      if (dup) { msg($('pnlRegResult'), 'err', esc(err.message) + patCard(dup) + '<button class="sh-btn" id="btnRegSelectExisting">Select Patient</button>'); $('btnRegSelectExisting').onclick = () => { setPatient(dup); toast('Patient selected'); reg(); }; }
      else msg($('pnlRegResult'), 'err', err.status === 409 ? esc(err.message) : 'Could not save: ' + esc(err.message || err));
    } finally { button.disabled = false; }
  };
}

/* ---------- daily queue and follow-up patients (staff) ---------- */
