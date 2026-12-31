/* Test setup: an empty database and the two users. TEST_DATABASE_URL names a database that may be wiped. */
import { readFile } from 'node:fs/promises';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgresql://postgres@127.0.0.1:5432/tele_test';
const { query, close } = await import('../server/db.js');
const { handle } = await import('../server/app.js');
const { hashPassword } = await import('../server/auth.js');

export { query, close };
export const PASSWORD = { doctor: 'doctorpass1', remotedoctor: 'remotepass1' };

export async function reset() {
  await query('drop schema if exists tele cascade');
  await query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  for (const [username, name, role] of [['doctor', 'Doctor', 'doctor'], ['remotedoctor', 'Remote Doctor', 'remote']])
    await query('insert into tele.users (username, name, role, password_hash) values ($1, $2, $3, $4)', [username, name, role, await hashPassword(PASSWORD[username])]);
}

/* A browser-like caller that keeps the session cookie. body: an object is sent as JSON, bytes as they are. */
export function client() {
  let cookie = '';
  return async function call(method, path, body, headers = {}) {
    const bytes = body instanceof Uint8Array;
    const res = await handle(new Request('http://localhost/api' + path, {
      method, body: body === undefined ? undefined : bytes ? body : JSON.stringify(body),
      headers: { 'x-requested-with': 'tele', ...(cookie && { cookie }), ...headers } }));
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = res.headers.get('content-type') || '';
    return { status: res.status, body: type.includes('json') ? await res.json() : new Uint8Array(await res.arrayBuffer()), headers: res.headers };
  };
}

export async function signedIn(username) {
  const call = client();
  const r = await call('POST', '/login', { username, password: PASSWORD[username] });
  if (r.status !== 200) throw new Error('sign-in failed: ' + JSON.stringify(r.body));
  return call;
}
