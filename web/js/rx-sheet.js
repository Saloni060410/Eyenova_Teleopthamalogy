/* Status label, picture address and the printable prescription. */
const pill = s => '<span class="sh-pill ' + ({ New:'new', Prescribed:'ok', 'Call for exam':'call' }[s] || '') + '">' + esc(s) + '</span>';
const imgUrl = p => URL.createObjectURL(new Blob([p.buf], { type:p.type }));
function rxSheet(c, p) {
  return '<div id="pnlRxSheet">' +
    '<div class="rxp"><div>Name: <b>' + esc(p ? patName(p) : '') + '</b></div><div>Age: <b>' + esc(p ? [p.age, p.sex].filter(Boolean).join(' / ') : '') + '</b></div><div>Address: <b>' + esc(p ? p.village : '') + '</b></div><div>Date: <b>' + fmtD(c.doneTs || c.ts) + '</b></div></div>' +
    [['Chief complaints', c.chief], ['Systemic illness History', c.systemic], ['Ocular surgical history', c.ocular], ['Impressions', c.dx], ['Rx', c.rx], ['Advice', c.adv]].filter(x => String(x[1] || '').trim()).map(x => '<div class="rxs"><b>' + x[0] + ':</b><div>' + esc(x[1]) + '</div></div>').join('') +
    '<div class="rxs sh-mut">Remote ophthalmology consultation · case ' + esc(c.no) + ' · prescribed by ' + esc(c.doneBy) + '</div></div>';
}
function printSheet() { shell().classList.add('pr-receipt'); const done = () => { shell().classList.remove('pr-receipt'); window.removeEventListener('afterprint', done); }; window.addEventListener('afterprint', done); window.print(); }
