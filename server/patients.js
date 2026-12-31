/* Patients. The remote doctor registers them and sees the ones they registered; the ophthalmologist sees all. */
import { createHmac } from 'node:crypto';
import { query, one, transaction } from './db.js';
import { fail, json, readJson, text } from './http.js';
import { requireUser } from './auth.js';

/* The Aadhaar number itself is never stored: only its last four digits, and a keyed fingerprint to find duplicates. */
const fingerprint = aadhaar => createHmac('sha256', process.env.APP_SECRET || 'tele-local-only').update('aadhaar:' + aadhaar).digest('base64');

export const patientOut = p => ({ pid: p.pid, name: p.name, surname: p.surname, age: p.age == null ? '' : String(p.age), sex: p.sex,
  village: p.village, mobile: p.mobile, a4: p.aadhaar_last4, by: p.created_by, created: p.created_at.getTime() });

/* The next number for a key, without two requests getting the same one. */
export const nextNumber = async (q, key) => (await q(
  'insert into tele.counters (k, n) values ($1, 1) on conflict (k) do update set n = tele.counters.n + 1 returning n', [key]))[0].n;

/* today's date in India as ddmmyyyy, the start of a Patient ID */
const today = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric' })
  .format(new Date()).replace(/\//g, '');

export async function findPatient(user, pid) {
  const p = await one('select * from tele.patients where pid = $1', [String(pid || '').toUpperCase()]);
  return p && (user.role === 'doctor' || p.created_by === user.id) ? p : null;
}

async function list(request) {
  const user = await requireUser(request);
  const rows = await query('select * from tele.patients where $1::int is null or created_by = $1 order by created_at desc', [user.role === 'doctor' ? null : user.id]);
  return json({ patients: rows.map(patientOut) });
}

async function read(request, [pid]) {
  const p = await findPatient(await requireUser(request), pid);
  if (!p) fail(404, 'No patient with this ID.');
  return json({ patient: patientOut(p) });
}

async function register(request) {
  const user = await requireUser(request, 'remote'), body = await readJson(request);
  const name = text(body.name, 80), surname = text(body.surname, 80), village = text(body.village, 120);
  const mobile = text(body.mobile, 20).replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, '');
  const aadhaar = text(body.aadhaar, 20).replace(/[\s-]/g, ''), age = text(body.age, 4);
  const sex = ['Male', 'Female', 'Other'].includes(body.sex) ? body.sex : '';
  const bad = !name ? 'Enter the first name.' : !surname ? 'Enter the surname.' : !village ? 'Enter the village or town.'
    : !/^[6-9]\d{9}$/.test(mobile) ? 'Enter a 10-digit mobile number.'
    : aadhaar && !/^\d{12}$/.test(aadhaar) ? 'Aadhaar must be 12 digits, or leave it empty.'
    : age && !(/^\d{1,3}$/.test(age) && +age <= 120) ? 'Age must be between 0 and 120.' : '';
  if (bad) fail(400, bad);

  const hash = aadhaar ? fingerprint(aadhaar) : null;
  const made = await transaction(async q => {
    await q('lock table tele.patients in share row exclusive mode');      // two registrations at once cannot both pass the duplicate check
    const dup = (await q('select * from tele.patients where aadhaar_hash = $1 or (mobile = $2 and lower(name) = lower($3) and lower(surname) = lower($4)) limit 1',
      [hash, mobile, name, surname]))[0];
    if (dup) return { dup };
    const day = today(), pid = day + String(await nextNumber(q, 'pid-' + day)).padStart(2, '0');
    return { patient: (await q(
      `insert into tele.patients (pid, name, surname, age, sex, village, mobile, aadhaar_last4, aadhaar_hash, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning *`,
      [pid, name, surname, age === '' ? null : +age, sex, village, mobile, aadhaar.slice(-4), hash, user.id]))[0] };
  });
  if (made.dup) {
    if (made.dup.created_by !== user.id) fail(409, 'This patient is already registered. Please contact the clinic.');
    fail(409, 'This patient is already registered' + (hash && made.dup.aadhaar_hash === hash ? ' (same Aadhaar number)' : '') + ':', { patient: patientOut(made.dup) });
  }
  return json({ patient: patientOut(made.patient) }, 201);
}

export const patientRoutes = [
  ['GET', /^\/patients$/, list],
  ['GET', /^\/patients\/([A-Za-z0-9]+)$/, read],
  ['POST', /^\/patients$/, register],
];
