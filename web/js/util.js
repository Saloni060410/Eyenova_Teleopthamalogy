/* Small helpers used by every screen. */
const $ = id => document.getElementById(id);
const esc = t => String(t == null ? '' : t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const ROLE = { doctor:'Doctor', remote:'Remote doctor' };
/* what is signed in and on screen */
const S = { sess:null, pid:null, pat:null, cur:null, turn:0 };
const fmtD = ts => new Date(ts).toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' });
const fmtT = ts => new Date(ts).toLocaleTimeString('en-IN', { hour:'2-digit', minute:'2-digit', second:'2-digit' });
const fmtDT = ts => fmtD(ts) + ', ' + fmtT(ts);
function toast(m) { const t = document.createElement('div'); t.className = 'sh-toast'; t.textContent = m; document.body.appendChild(t); setTimeout(() => t.remove(), 3200); }
const msg = (host, type, text) => { host.innerHTML = text ? '<div class="sh-msg ' + type + '">' + text + '</div>' : ''; };
const patName = p => p.name + ' ' + p.surname;
const pwProblem = pw => pw.length < 8 ? 'Password must be at least 8 characters.' : (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) ? 'Password must contain letters and numbers.' : '';

/* file-input buttons also work from the keyboard */
function tabify(root) {
  (root || document).querySelectorAll('label.sh-btn').forEach(l => {
    const inp = l.querySelector('input[type=file]'); if (!inp || l.dataset.tb) return; l.dataset.tb = '1'; l.tabIndex = 0; l.setAttribute('role', 'button');
    l.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inp.click(); } });
  });
}
function modal(html, onClose) {
  const m = $('pnlModal'); m.innerHTML = '<div class="mbox">' + html + '</div>'; m.classList.add('on');
  m.onclick = e => { if (e.target === m) closeModal(); };
  m._close = onClose; tabify(m); return m;
}
function closeModal() { const m = $('pnlModal'); m.classList.remove('on'); m.innerHTML = ''; if (m._close) { const f = m._close; m._close = null; f(); } }
