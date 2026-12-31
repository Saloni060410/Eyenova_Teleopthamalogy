/* Sign-in: passwords are stored as scrypt hashes, a session is a random token in an HttpOnly cookie,
 * and only the SHA-256 of that token is kept in the database. */
import { randomBytes, scrypt as scryptCb, createHash, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { query, one } from './db.js';
import { fail, json, readJson } from './http.js';

const scrypt = promisify(scryptCb);
const HOURS = 12, MAX_FAILS = 5, LOCK_SECONDS = 60;
const sha256 = v => createHash('sha256').update(v).digest('hex');

export async function hashPassword(password) {
  const salt = randomBytes(16);
  return 'scrypt$' + salt.toString('base64') + '$' + (await scrypt(password, salt, 32)).toString('base64');
}
export async function checkPassword(password, stored) {
  const [kind, salt, hash] = String(stored).split('$');
  if (kind !== 'scrypt' || !hash) return false;
  const want = Buffer.from(hash, 'base64'), got = await scrypt(password, Buffer.from(salt, 'base64'), want.length);
  return timingSafeEqual(want, got);
}
export const passwordProblem = pw => pw.length < 8 ? 'Password must be at least 8 characters.'
  : (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) ? 'Password must contain letters and numbers.' : '';

const cookieOf = request => (/(?:^|;\s*)tele_session=([A-Za-z0-9_-]+)/.exec(request.headers.get('cookie') || '') || [])[1];
const setCookie = (request, token, maxAge) => {
  const secure = new URL(request.url).protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
  return 'tele_session=' + token + '; Path=/; HttpOnly; SameSite=Strict' + (secure ? '; Secure' : '') + (maxAge === 0 ? '; Max-Age=0' : '');
};
const publicUser = u => ({ uid: u.id, username: u.username, name: u.name, role: u.role, mobile: u.mobile });

/* The signed-in user, or a 401. role: 'doctor' or 'remote' when only that role may go on. */
export async function requireUser(request, role) {
  const token = cookieOf(request);
  const user = token && await one(
    'select u.* from tele.sessions s join tele.users u on u.id = s.user_id where s.token_hash = $1 and s.expires_at > now()', [sha256(token)]);
  if (!user) fail(401, 'Please sign in.');
  if (role && user.role !== role) fail(403, 'This is not available for your role.');
  return user;
}

async function login(request) {
  const body = await readJson(request);
  const username = String(body.username || '').trim().toLowerCase(), password = String(body.password || '').slice(0, 200);
  const user = await one('select *, extract(epoch from locked_until - now()) as wait from tele.users where username = $1', [username]);
  if (user && user.wait > 0) fail(429, 'Too many wrong attempts. Try again in ' + Math.ceil(user.wait) + ' seconds.');
  if (!user || !(await checkPassword(password, user.password_hash))) {
    if (user) await query(
      `update tele.users set fails = case when fails + 1 >= $2 then 0 else fails + 1 end,
         locked_until = case when fails + 1 >= $2 then now() + make_interval(secs => $3) else locked_until end where id = $1`,
      [user.id, MAX_FAILS, LOCK_SECONDS]);
    fail(401, 'User ID or password is incorrect.');
  }
  const token = randomBytes(32).toString('base64url');
  await query('delete from tele.sessions where expires_at < now()');
  await query('insert into tele.sessions (token_hash, user_id, expires_at) values ($1, $2, now() + make_interval(hours => $3))', [sha256(token), user.id, HOURS]);
  await query('update tele.users set fails = 0, locked_until = null where id = $1', [user.id]);
  return json({ user: publicUser(user) }, 200, { 'set-cookie': setCookie(request, token) });
}

async function logout(request) {
  const token = cookieOf(request);
  if (token) await query('delete from tele.sessions where token_hash = $1', [sha256(token)]);
  return json({ ok: true }, 200, { 'set-cookie': setCookie(request, '', 0) });
}

async function me(request) {
  return json({ user: publicUser(await requireUser(request)) });
}

/* Changing the password ends every other session of that user. */
async function changePassword(request) {
  const user = await requireUser(request), body = await readJson(request);
  const current = String(body.current || ''), next = String(body.next || '').slice(0, 200);
  if (!(await checkPassword(current, user.password_hash))) fail(400, 'The current password is not correct.');
  const bad = passwordProblem(next);
  if (bad) fail(400, bad);
  await query('update tele.users set password_hash = $2 where id = $1', [user.id, await hashPassword(next)]);
  await query('delete from tele.sessions where user_id = $1 and token_hash <> $2', [user.id, sha256(cookieOf(request))]);
  return json({ ok: true });
}

/* The remote doctor's mobile number, for the WhatsApp message of the ophthalmologist. */
async function saveMobile(request) {
  const user = await requireUser(request), body = await readJson(request);
  const m = String(body.mobile || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  if (m && !/^[6-9]\d{9}$/.test(m)) fail(400, 'Enter a 10-digit mobile number.');
  await query('update tele.users set mobile = $2 where id = $1', [user.id, m]);
  return json({ mobile: m });
}

export const authRoutes = [
  ['POST', /^\/login$/, login],
  ['POST', /^\/logout$/, logout],
  ['GET', /^\/me$/, me],
  ['POST', /^\/me\/password$/, changePassword],
  ['PUT', /^\/me\/mobile$/, saveMobile],
];
