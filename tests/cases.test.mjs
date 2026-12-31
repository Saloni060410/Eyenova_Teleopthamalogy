import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { reset, close, signedIn, client } from './helpers.mjs';

test.before(reset);
test.after(close);

const PART = 3 * 1024 * 1024;
const bytes = new Uint8Array(randomBytes(PART + 1000));      // a picture that needs two parts
const id = createHash('sha256').update(bytes).digest('hex');
const put = (call, part, data = bytes.subarray(part * PART, (part + 1) * PART)) =>
  call('PUT', `/files/${id}?part=${part}&parts=2&type=image/jpeg`, data, { 'content-type': 'application/octet-stream' });
const photo = { buf: { file: id }, type: 'image/jpeg', w: 100, h: 100, views: [] };
let remote, doctor, pid, caseId;

test('a picture goes up in parts and comes back the same', async () => {
  remote = await signedIn('remotedoctor'); doctor = await signedIn('doctor');
  assert.equal((await put(remote, 0)).body.complete, false);
  assert.equal((await remote('GET', '/files/' + id)).status, 404);
  assert.equal((await put(remote, 1)).body.complete, true);
  const info = (await doctor('GET', '/files/' + id)).body;
  assert.deepEqual([info.parts, info.size], [2, bytes.length]);
  const back = Buffer.concat([(await doctor('GET', `/files/${id}/0`)).body, (await doctor('GET', `/files/${id}/1`)).body]);
  assert.ok(back.equals(Buffer.from(bytes)));
});

test('a damaged picture is refused, and nobody else can read pictures', async () => {
  const other = createHash('sha256').update('x').digest('hex');
  const r = await remote('PUT', `/files/${other}?part=0&parts=1&type=image/jpeg`, new Uint8Array([1, 2, 3]));
  assert.equal(r.status, 400);
  assert.equal((await client()('GET', `/files/${id}/0`)).status, 401);
  assert.equal((await put(doctor, 0)).status, 403);
});

test('the remote doctor sends a case', async () => {
  pid = (await remote('POST', '/patients', { name: 'Ram', surname: 'Patle', village: 'Amgaon', mobile: '9876543210' })).body.patient.pid;
  assert.equal((await remote('POST', '/cases', { pid, chief: 'Redness' })).status, 400);
  assert.equal((await remote('POST', '/cases', { pid, chief: 'Redness', photoAntR: { buf: { file: 'a'.repeat(64) } } })).status, 400);
  const body = { key: 'intake-1', pid, chief: 'Redness', lens: '+30 D', impressions: ['Acute Conjunctivitis'], photoAntR: photo, extras: [] };
  const r = await remote('POST', '/cases', body);
  assert.equal(r.status, 201);
  assert.equal(r.body.no, 'TM-0001');
  caseId = r.body.id;
  // the same intake sent again (the first answer got lost) makes no second case
  assert.deepEqual((await remote('POST', '/cases', body)).body, r.body);
  assert.equal((await remote('GET', '/cases')).body.cases.length, 1);
  assert.equal((await remote('GET', '/cases')).body.cases[0].status, 'New');
});

test('only the ophthalmologist answers it, and only once', async () => {
  const rx = { status: 'Prescribed', dx: 'Acute Conjunctivitis', rx: 'Ed. Dew Eye', adv: 'Review in 5 days' };
  assert.equal((await remote('POST', `/cases/${caseId}/answer`, rx)).status, 403);
  const full = (await doctor('GET', '/cases/' + caseId)).body.case;
  assert.equal(full.photoAntR.buf.file, id);
  assert.deepEqual(full.impressions, ['Acute Conjunctivitis']);
  assert.equal((await doctor('POST', `/cases/${caseId}/answer`, { status: 'Prescribed', dx: 'x' })).status, 400);
  assert.equal((await doctor('POST', `/cases/${caseId}/answer`, rx)).status, 200);
  assert.equal((await doctor('POST', `/cases/${caseId}/answer`, { status: 'Call for exam' })).status, 409);
  const after = (await remote('GET', '/cases/' + caseId)).body.case;
  assert.deepEqual([after.status, after.rx, after.doneBy], ['Prescribed', 'Ed. Dew Eye', 'Doctor']);
});
