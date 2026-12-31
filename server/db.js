/* One pool of Postgres connections. DATABASE_URL says where the database is. */
import pg from 'pg';

let pool = null;
function getPool() {
  if (pool) return pool;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set.');
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  // Hosted Postgres poolers use their own certificate authority; the connection is encrypted, the certificate is not checked.
  pool = new pg.Pool({ connectionString: url, max: 3, idleTimeoutMillis: 10000, ssl: local ? false : { rejectUnauthorized: false } });
  pool.on('error', e => console.error('database connection lost', e.message));
  return pool;
}

export const query = async (text, values) => (await getPool().query(text, values)).rows;
export const one = async (text, values) => (await query(text, values))[0] || null;

/* Runs work(q) in one transaction; q is like query(). */
export async function transaction(work) {
  const c = await getPool().connect();
  try {
    await c.query('begin');
    const out = await work(async (t, v) => (await c.query(t, v)).rows);
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export const close = async () => { if (pool) { await pool.end(); pool = null; } };
