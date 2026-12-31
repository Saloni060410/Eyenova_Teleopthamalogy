/* Creates the tables and the two users.
 *   DATABASE_URL=... DOCTOR_PASSWORD=... REMOTE_PASSWORD=... npm run db:setup
 * A user that already exists is left as it is. */
import { readFile } from 'node:fs/promises';
import { query, close } from '../server/db.js';
import { hashPassword, passwordProblem } from '../server/auth.js';

await query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
for (const [username, name, role, env] of [['doctor', 'Doctor', 'doctor', 'DOCTOR_PASSWORD'], ['remotedoctor', 'Remote Doctor', 'remote', 'REMOTE_PASSWORD']]) {
  const password = process.env[env];
  if (!password) { console.log(env + ' is not set: user "' + username + '" not created.'); continue; }
  const bad = passwordProblem(password);
  if (bad) throw new Error(env + ': ' + bad);
  const added = await query('insert into tele.users (username, name, role, password_hash) values ($1, $2, $3, $4) on conflict (username) do nothing returning id',
    [username, name, role, await hashPassword(password)]);
  console.log('user "' + username + '" ' + (added.length ? 'created' : 'already there'));
}
await close();
