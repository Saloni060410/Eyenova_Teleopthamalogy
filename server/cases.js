/* Cases: the remote doctor sends one, the ophthalmologist answers it once, with a prescription or a call for examination. */
import { query, one, transaction } from './db.js';
import { fail, json, readJson, text } from './http.js';
import { requireUser } from './auth.js';
import { findPatient, nextNumber } from './patients.js';

const PHOTOS = ['photoAntR', 'photoAntL'];
const SELECT = `select c.*, r.name as remote_name, r.mobile as remote_mobile, d.name as doctor_name
  from tele.cases c join tele.users r on r.id = c.remote_user left join tele.users d on d.id = c.answered_by`;

/* a case without its pictures, as the lists show it */
const summary = c => ({ id: String(c.id), no: c.no, pid: c.pid, remoteUid: c.remote_user, remoteName: c.remote_name, ts: c.created_at.getTime(),
  status: c.status, chief: c.chief, systemic: c.systemic, ocular: c.ocular, lens: c.lens,
  dx: c.dx, rx: c.rx, adv: c.advice, note: c.note, doneBy: c.doctor_name, doneTs: c.answered_at && c.answered_at.getTime() });

async function findCase(user, id) {
  const c = await one(SELECT + ' where c.id = $1', [+id]);
  return c && (user.role === 'doctor' || c.remote_user === user.id) ? c : null;
}

/* every picture a case refers to: values of the form { file: <sha-256> } */
function fileIds(value, out = []) {
  if (Array.isArray(value)) value.forEach(v => fileIds(v, out));
  else if (value && typeof value === 'object') {
    if (typeof value.file === 'string') out.push(value.file);
    else Object.values(value).forEach(v => fileIds(v, out));
  }
  return out;
}

async function list(request) {
  const user = await requireUser(request);
  const rows = await query(SELECT + ' where $1::int is null or c.remote_user = $1 order by c.created_at desc', [user.role === 'doctor' ? null : user.id]);
  return json({ cases: rows.map(summary) });
}

async function read(request, [id]) {
  const c = await findCase(await requireUser(request), id);
  if (!c) fail(404, 'No such case.');
  return json({ case: { ...summary(c), impressions: c.impressions, ...c.photos, remoteMobile: c.remote_mobile } });
}

async function send(request) {
  const user = await requireUser(request, 'remote'), body = await readJson(request);
  const key = text(body.key, 64) || null;
  const sent = () => key && one('select id, no from tele.cases where remote_user = $1 and send_key = $2', [user.id, key]);
  const before = await sent();
  if (before) return json({ id: String(before.id), no: before.no });
  const patient = await findPatient(user, body.pid);
  if (!patient) fail(400, 'Choose a patient.');
  const chief = text(body.chief);
  if (!chief) fail(400, 'Write the chief complaint.');
  const photos = { photoAntR: body.photoAntR || null, photoAntL: body.photoAntL || null, extras: Array.isArray(body.extras) ? body.extras.slice(0, 20) : [] };
  if (!PHOTOS.some(k => photos[k] && photos[k].buf && photos[k].buf.file)) fail(400, 'Take the anterior segment photo of one eye.');
  const ids = [...new Set(fileIds(photos))];
  const known = await query('select id from tele.files where id = any($1) and created_by = $2', [ids, user.id]);
  if (known.length !== ids.length) fail(400, 'A photo did not arrive. Send the case again.');
  const impressions = (Array.isArray(body.impressions) ? body.impressions : []).slice(0, 5).map(v => text(v, 120));

  const insert = () => transaction(async q => {
    const no = 'TM-' + String(await nextNumber(q, 'case')).padStart(4, '0');
    return (await q(
      `insert into tele.cases (no, pid, remote_user, chief, systemic, ocular, lens, impressions, photos, send_key)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id, no`,
      [no, patient.pid, user.id, chief, text(body.systemic), text(body.ocular), text(body.lens, 40), JSON.stringify(impressions), JSON.stringify(photos), key]))[0];
  });
  let made;
  // the same key arriving twice at once: the second insert is refused and gets the first case
  try { made = await insert(); } catch (e) { const first = e.code === '23505' && await sent(); if (!first) throw e; return json({ id: String(first.id), no: first.no }); }
  return json({ id: String(made.id), no: made.no }, 201);
}

async function answer(request, [id]) {
  const user = await requireUser(request, 'doctor'), body = await readJson(request);
  let values;
  if (body.status === 'Prescribed') {
    const dx = text(body.dx, 500), rx = text(body.rx), adv = text(body.adv);
    if (!dx) fail(400, 'Tick or type a diagnosis.');
    if (!rx && !adv) fail(400, 'Write the Rx or the advice first.');
    values = ['Prescribed', dx, rx, adv, null];
  } else if (body.status === 'Call for exam') {
    values = ['Call for exam', null, null, null, text(body.note, 1000)];
  } else fail(400, 'Choose a final diagnosis or a physical examination.');
  const done = await query(
    `update tele.cases set status = $2, dx = $3, rx = $4, advice = $5, note = $6, answered_by = $7, answered_at = now()
     where id = $1 and status = 'New' returning id`, [+id, ...values, user.id]);
  if (!done.length) fail(await findCase(user, id) ? 409 : 404, 'This case is already finished or does not exist.');
  return json({ ok: true });
}

export const caseRoutes = [
  ['GET', /^\/cases$/, list],
  ['GET', /^\/cases\/(\d{1,9})$/, read],
  ['POST', /^\/cases$/, send],
  ['POST', /^\/cases\/(\d{1,9})\/answer$/, answer],
];
