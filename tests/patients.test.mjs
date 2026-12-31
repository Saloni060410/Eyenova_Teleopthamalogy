import test from 'node:test';
import assert from 'node:assert/strict';
import { reset, close, signedIn } from './helpers.mjs';

test.before(reset);
test.after(close);

const person = { name: 'Sita', surname: 'Bisen', age: '52', sex: 'Female', village: 'Amgaon', mobile: '+91 98765 43210', aadhaar: '1234 5678 9012' };

test('the remote doctor registers a patient and finds them again', async () => {
  const remote = await signedIn('remotedoctor');
  const r = await remote('POST', '/patients', person);
  assert.equal(r.status, 201);
  assert.match(r.body.patient.pid, /^\d{8}01$/);
  assert.equal(r.body.patient.mobile, '9876543210');
  assert.equal(r.body.patient.a4, '9012');
  assert.equal(JSON.stringify(r.body).includes('123456789012'), false);
  assert.equal((await remote('GET', '/patients')).body.patients.length, 1);
  assert.equal((await remote('GET', '/patients/' + r.body.patient.pid)).body.patient.name, 'Sita');
});

test('the same patient is not registered twice', async () => {
  const remote = await signedIn('remotedoctor');
  const r = await remote('POST', '/patients', person);
  assert.equal(r.status, 409);
  assert.equal(r.body.patient.name, 'Sita');
});

test('missing or wrong details are refused', async () => {
  const remote = await signedIn('remotedoctor');
  for (const bad of [{ name: '' }, { mobile: '123' }, { age: '200' }, { aadhaar: '12' }])
    assert.equal((await remote('POST', '/patients', { ...person, ...bad })).status, 400);
});

test('the ophthalmologist sees patients but does not register them', async () => {
  const doctor = await signedIn('doctor');
  assert.equal((await doctor('GET', '/patients')).body.patients.length, 1);
  assert.equal((await doctor('POST', '/patients', { ...person, name: 'Gita' })).status, 403);
});
