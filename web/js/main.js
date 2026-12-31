/* Screens, who may open them, and start-up. */
const SCREENS = {
  dash:    { open: () => S.sess.role === 'remote' ? remoteDash() : tm() },
  patients:{ open: () => patients() },
  password:{ open: () => password() },
  reg:     { open: () => reg(), role:'remote' },
  rintake: { open: () => rintake(), role:'remote' },
  rqueue:  { open: () => rqueue(), role:'remote' },
  tmcase:  { open: () => tmcase(), role:'doctor' },
};

/* phone layout: only iPhone and Android phones, never a laptop (also not with a touch screen), Mac or tablet */
const isPhone = /iPhone|iPod/.test(navigator.userAgent) || (/Android/.test(navigator.userAgent) && /Mobile/.test(navigator.userAgent)) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 500);

async function go(name) {
  if (!S.sess) return login();
  const screen = SCREENS[name];
  if (!screen || (screen.role && screen.role !== S.sess.role)) { toast('This screen is not available for your login.'); return; }
  S.cur = name; S.turn++;
  const turn = S.turn;
  if (name === 'rintake' || name === 'reg') fetchChecker();      // "Patient Intake" and "Create Patient"
  if (name === 'dash') setPatient(null);
  showShell();
  try { await screen.open(); }
  catch (e) { if (S.sess && turn === S.turn) frame('Something went wrong', '<div class="sh-msg err">' + esc(e.message || e) + '</div>'); }
}

function fatal(e) { shell().innerHTML = '<div class="sh-login"><div class="sh-lbox"><h1>Cannot start</h1><div class="sh-msg err">' + esc(e.message || e) + '</div><button class="sh-btn" onclick="location.reload()">Try again</button></div></div>'; }

async function init() {
  document.body.classList.toggle('phone', isPhone);
  showShell();
  try {
    const load = async url => { const r = await fetch(url); if (!r.ok) throw new Error('The app could not be loaded completely. Check the internet and try again.'); return r.json(); };
    dx.load(await load('data/diagnosis-rules.json'));
    phrases.load(await load('data/phrases.json'));
    try { S.sess = (await api('GET', '/me')).user; } catch (e) { if (e.status !== 401) throw e; }
  } catch (e) { return fatal(e); }
  if (S.sess) go('dash'); else login();
}
init();
