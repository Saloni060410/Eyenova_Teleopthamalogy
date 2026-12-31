/* The frame around every screen: who is signed in, the menu, the heading. */
const shell = () => $('pnlShell');
function showShell() { document.documentElement.classList.add('sh-on'); shell().classList.remove('pr-receipt'); }

function setPatient(p) {
  S.pat = p || null; S.pid = p ? p.pid : null;
}

const MENU = {
  doctor:[['dash', 'Patient queue'], ['patients', 'Patient list']],
  remote:[['dash', 'Dashboard'], ['patients', 'Patient list']],
};

function frame(title, body, back = true) {
  const pc = S.pat ? '<span class="sh-chip">Patient: ' + esc(patName(S.pat)) + ' · ' + esc(S.pat.pid) + ' <button id="btnShellClear" title="Clear patient">✕</button></span>' : '';
  const menu = MENU[S.sess.role].map(([k, t]) => '<button class="sh-btn ghost sm' + (k === S.cur ? ' on' : '') + '" data-menu="' + k + '">' + t + '</button>').join('');
  shell().innerHTML = '<header class="sh-top"><nav class="sh-menu">' + menu + '</nav><div class="sh-user">' + pc +
    '<span>' + esc(S.sess.name) + '</span><button class="sh-btn ghost sm" id="btnShellPassword">Password</button><button class="sh-btn ghost sm" id="btnShellLogout">Log out</button></div></header>' +
    '<main class="sh-main"><div class="sh-head">' + (back ? '<button class="sh-btn ghost" id="btnShellBack">◀ ' + MENU[S.sess.role][0][1] + '</button>' : '') + '<h1>' + title + '</h1></div>' + body + '</main>';
  shell().querySelectorAll('[data-menu]').forEach(b => b.onclick = () => go(b.dataset.menu));
  $('btnShellPassword').onclick = () => go('password');
  $('btnShellLogout').onclick = logout;
  if ($('btnShellBack')) $('btnShellBack').onclick = () => go('dash');
  if ($('btnShellClear')) $('btnShellClear').onclick = () => { setPatient(null); go(S.cur); };
  shell().scrollTop = 0; tabify(shell());
}

/* runs load() every 30 seconds for as long as the same screen is up, so that new cases and answers appear by themselves */
let refresher = 0;
function refreshEvery(load) {
  const turn = S.turn;
  clearInterval(refresher);
  refresher = setInterval(async () => {
    if (turn !== S.turn || !S.sess) return clearInterval(refresher);
    if (document.hidden) return;
    try { await load(); } catch (e) { /* tried again in 30 seconds */ }
  }, 30000);
}
