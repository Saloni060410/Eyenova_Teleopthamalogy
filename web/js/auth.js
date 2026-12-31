/* Signing in and out, and changing the password. The server checks the password and keeps the session. */
const APP_NAME = 'Teleophthalmology';

function login(note) {
  showShell(); S.turn++;
  shell().innerHTML = '<div class="sh-login"><form class="sh-lbox" id="frmLogin" novalidate><h1>' + APP_NAME + '</h1>' +
    '<div class="sh-mut">Sign in to continue</div>' +
    (note ? '<div class="sh-msg ok">' + esc(note) + '</div>' : '') +
    '<label class="f">User ID<input type="text" id="txtLoginUserId" autocomplete="username" autocapitalize="off" spellcheck="false"></label><div class="sh-err" id="lblLoginUserIdError"></div>' +
    '<label class="f">Password<input type="password" id="txtLoginPassword" autocomplete="current-password"></label><div class="sh-err" id="lblLoginPasswordError"></div><div class="sh-err" id="lblLoginError" role="alert"></div>' +
    '<div class="acts"><button class="sh-btn" id="btnLogin" type="submit">Login</button></div></form></div>';
  $('txtLoginUserId').focus();
  $('frmLogin').onsubmit = async e => {
    e.preventDefault();
    const u = $('txtLoginUserId').value.trim(), p = $('txtLoginPassword').value;
    $('lblLoginUserIdError').textContent = u ? '' : 'Enter your User ID.'; $('lblLoginPasswordError').textContent = p ? '' : 'Enter your password.'; $('lblLoginError').textContent = '';
    $('txtLoginUserId').classList.toggle('bad', !u); $('txtLoginPassword').classList.toggle('bad', !p);
    if (!u || !p) return;
    $('btnLogin').disabled = true;
    try {
      S.sess = (await api('POST', '/login', { username:u, password:p })).user;
      go('dash');
    } catch (err) { $('lblLoginError').textContent = err.message; $('txtLoginPassword').value = ''; }
    finally { if ($('btnLogin')) $('btnLogin').disabled = false; }
  };
}

async function logout() {
  try { await api('POST', '/logout'); }
  catch (e) { toast('Could not log out: ' + e.message); return; }
  S.sess = null; setPatient(null); S.intakePat = null; S.openCase = null; S.tmFilter = null; fileCache.clear(); closeModal(); login();
}

/* shown over the current screen when the session has ended; resolves once the same user is signed in again */
let asking = null;
function signInAgain() {
  return asking || (asking = new Promise(done => {
    const user = S.sess, box = document.createElement('div');
    box.id = 'pnlSignInAgain';
    box.innerHTML = '<form class="mbox" novalidate><h2>Please sign in again</h2><p class="sh-mut">You were signed out. What you have entered is still here.</p>' +
      '<label class="f">Password for ' + esc(user.username) + '<input type="password" id="txtAgainPassword" autocomplete="current-password"></label><div class="sh-err" id="lblAgainError"></div>' +
      '<button class="sh-btn" type="submit">Sign in</button></form>';
    document.body.appendChild(box);
    $('txtAgainPassword').focus();
    box.querySelector('form').onsubmit = async e => {
      e.preventDefault();
      try { S.sess = (await api('POST', '/login', { username:user.username, password:$('txtAgainPassword').value })).user; box.remove(); asking = null; done(); }
      catch (err) { $('lblAgainError').textContent = err.message; }
    };
  }));
}

function password() {
  setPatient(null);
  const field = (id, label, auto) => '<label class="f" style="max-width:320px;margin-bottom:10px">' + label + '<input type="password" id="' + id + '" autocomplete="' + auto + '"></label>';
  frame('Change password', '<div class="sh-card"><form id="frmPassword" novalidate>' + field('txtPasswordNow', 'Current password', 'current-password') +
    field('txtPasswordNew', 'New password', 'new-password') + field('txtPasswordAgain', 'New password again', 'new-password') +
    '<button class="sh-btn" type="submit">Change password</button></form><div id="pnlPasswordMessage"></div></div>');
  $('frmPassword').onsubmit = async e => {
    e.preventDefault();
    const now = $('txtPasswordNow').value, next = $('txtPasswordNew').value, host = $('pnlPasswordMessage');
    const bad = !now ? 'Enter your current password.' : pwProblem(next) || (next !== $('txtPasswordAgain').value ? 'The two new passwords are not the same.' : '');
    if (bad) return msg(host, 'err', bad);
    try { await api('POST', '/me/password', { current:now, next }); $('frmPassword').reset(); msg(host, 'ok', 'Password changed.'); }
    catch (err) { msg(host, 'err', esc(err.message)); }
  };
}
