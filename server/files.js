/* Picture files. A file is named by the SHA-256 of its bytes and sent in parts, because a web request is limited in size.
 *   GET /files/:id           what is stored (size, parts, type), or 404
 *   PUT /files/:id?part=&parts=&type=   one part (remote doctor); the file exists once every part is in
 *   GET /files/:id/:part     the bytes of one part */
import { createHash } from 'node:crypto';
import { one, transaction } from './db.js';
import { fail, json } from './http.js';
import { requireUser } from './auth.js';

export const PART_BYTES = 3 * 1024 * 1024;
const MOST_PARTS = 12, TYPES = ['image/jpeg', 'image/png'];

/* the file, if this user may see it: the ophthalmologist all of them, the remote doctor the ones they sent */
async function findFile(user, id) {
  const f = await one('select * from tele.files where id = $1', [id]);
  return f && (user.role === 'doctor' || f.created_by === user.id) ? f : null;
}

async function info(request, [id]) {
  const f = await findFile(await requireUser(request), id);
  if (!f) fail(404, 'No such file.');
  return json({ size: f.size, parts: f.parts, type: f.type });
}

async function savePart(request, [id], url) {
  const user = await requireUser(request, 'remote');
  const part = Number(url.searchParams.get('part')), parts = Number(url.searchParams.get('parts')), type = url.searchParams.get('type');
  if (!Number.isInteger(parts) || parts < 1 || parts > MOST_PARTS || !Number.isInteger(part) || part < 0 || part >= parts || !TYPES.includes(type))
    fail(400, 'The file could not be read.');
  const data = Buffer.from(await request.arrayBuffer());
  if (!data.length || data.length > PART_BYTES) fail(413, 'This part of the file is too large.');

  return transaction(async q => {
    await q('select pg_advisory_xact_lock(hashtext($1))', [id]);
    if ((await q('select 1 from tele.files where id = $1', [id])).length) return json({ complete: true });
    await q('insert into tele.file_parts (file_id, seq, data) values ($1, $2, $3) on conflict (file_id, seq) do update set data = excluded.data', [id, part, data]);
    const have = await q('select data from tele.file_parts where file_id = $1 and seq < $2 order by seq', [id, parts]);
    if (have.length < parts) return json({ complete: false });
    const hash = createHash('sha256'); let size = 0;
    have.forEach(r => { hash.update(r.data); size += r.data.length; });
    if (hash.digest('hex') !== id) {
      await q('delete from tele.file_parts where file_id = $1', [id]);
      return json({ error: 'The file arrived damaged. Send it again.' }, 400);
    }
    await q('delete from tele.file_parts where file_id = $1 and seq >= $2', [id, parts]);
    await q('insert into tele.files (id, type, size, parts, created_by) values ($1, $2, $3, $4, $5)', [id, type, size, parts, user.id]);
    return json({ complete: true });
  });
}

async function readPart(request, [id, part]) {
  const f = await findFile(await requireUser(request), id);
  const row = f && await one('select data from tele.file_parts where file_id = $1 and seq = $2', [id, +part]);
  if (!row) fail(404, 'No such file.');
  return new Response(row.data, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' } });
}

export const fileRoutes = [
  ['GET', /^\/files\/([0-9a-f]{64})$/, info],
  ['PUT', /^\/files\/([0-9a-f]{64})$/, savePart],
  ['GET', /^\/files\/([0-9a-f]{64})\/(\d{1,2})$/, readPart],
];
