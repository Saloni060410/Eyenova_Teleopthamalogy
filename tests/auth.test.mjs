import test from 'node:test';
import assert from 'node:assert/strict';
import { reset, close, client, signedIn, PASSWORD } from './helpers.mjs';

test.before(reset);
test.after(close);

test('nothing is visible without signing in', async () => {
  assert.equal((await client()('GET', '/me')).status, 401);
});

test('sign in, see who you are, sign out', async () => {
  const call = client();
  const r = await call('POST', '/login', { username: 'RemoteDoctor', password: PASSWORD.remotedoctor });
  assert.equal(r.status, 200);
  assert.equal(r.body.user.role, 'remote');
  assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  assert.equal((await call('GET', '/me')).body.user.username, 'remotedoctor');
  await call('POST', '/logout');
  assert.equal((await call('GET', '/me')).status, 401);
});

test('a request from another site is refused', async () => {
  const r = await client()('POST', '/login', { username: 'doctor', password: PASSWORD.doctor }, { 'x-requested-with': '' });
  assert.equal(r.status, 403);
});

test('five wrong passwords lock the account for a while', async () => {
  const call = client();
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/login', { username: 'doctor', password: 'wrong' })).status, 401);
  assert.equal((await call('POST', '/login', { username: 'doctor', password: PASSWORD.doctor })).status, 429);
});

test('changing the password', async () => {
  const call = await signedIn('remotedoctor'), other = await signedIn('remotedoctor');
  assert.equal((await call('POST', '/me/password', { current: 'nope', next: 'another123' })).status, 400);
  assert.equal((await call('POST', '/me/password', { current: PASSWORD.remotedoctor, next: 'short' })).status, 400);
  assert.equal((await call('POST', '/me/password', { current: PASSWORD.remotedoctor, next: 'another123' })).status, 200);
  assert.equal((await call('GET', '/me')).status, 200);
  assert.equal((await other('GET', '/me')).status, 401);
});
