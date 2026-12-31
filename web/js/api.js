/* Talking to the backend (/api). Everything is stored there; the browser keeps only the sign-in cookie. */
const OFFLINE = 'No connection. Check the internet and try again.';

async function request(method, path, body, raw) {
  for (;;) {
    const headers = { 'x-requested-with':'tele' };
    if (body !== undefined) headers['content-type'] = raw ? 'application/octet-stream' : 'application/json';
    let r;
    try { r = await fetch('/api' + path, { method, headers, body: body === undefined || raw ? body : JSON.stringify(body) }); }
    catch (e) { throw new Error(OFFLINE); }
    /* the sign-in ran out in the middle of the work: sign in again and carry on, nothing on the screen is lost */
    if (r.status === 401 && S.sess && path !== '/login') { await signInAgain(); continue; }
    if (!r.ok) {
      const data = await r.json().catch(() => ({})), e = new Error(data.error || 'The server could not do this (' + r.status + '). Try again.');
      e.status = r.status; e.data = data; throw e;
    }
    return r;
  }
}
const api = async (method, path, body) => (await request(method, path, body)).json();

const listPatients = async () => (await api('GET', '/patients')).patients;
const getPatient = async pid => { try { return (await api('GET', '/patients/' + encodeURIComponent(pid))).patient; } catch (e) { if (e.status === 404) return null; throw e; } };
const createPatient = async data => (await api('POST', '/patients', data)).patient;
const listCases = async () => (await api('GET', '/cases')).cases;
const getCase = async id => (await api('GET', '/cases/' + encodeURIComponent(id))).case;
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');

/* ---------- pictures ----------
   A picture is stored once, named by the SHA-256 of its bytes, and sent in parts of 3 MB. In a case, the bytes
   (ArrayBuffer) are replaced by { file: <name> }. */
const PART_BYTES = 3 * 1024 * 1024;
const fileCache = new Map();
const hex = buf => Array.from(new Uint8Array(buf), x => x.toString(16).padStart(2, '0')).join('');
const isFile = v => v && typeof v === 'object' && typeof v.file === 'string';

/* a copy of value with every ArrayBuffer (or, the other way, every { file }) replaced by what swap() gives for it */
async function swapAll(value, matches, swap) {
  if (matches(value)) return swap(value);
  if (Array.isArray(value)) { const out = []; for (const v of value) out.push(await swapAll(v, matches, swap)); return out; }
  if (value && typeof value === 'object' && !(value instanceof ArrayBuffer)) { const out = {}; for (const k in value) out[k] = await swapAll(value[k], matches, swap); return out; }
  return value;
}

async function upload(buf, type) {
  const id = hex(await crypto.subtle.digest('SHA-256', buf));
  try { await api('GET', '/files/' + id); return { file:id }; } catch (e) { if (e.status !== 404) throw e; }
  const parts = Math.max(1, Math.ceil(buf.byteLength / PART_BYTES)), kind = type === 'image/png' ? type : 'image/jpeg';
  for (let i = 0; i < parts; i++) {
    const path = '/files/' + id + '?part=' + i + '&parts=' + parts + '&type=' + kind, data = buf.slice(i * PART_BYTES, (i + 1) * PART_BYTES);
    /* a weak connection: each part gets three tries */
    for (let n = 1; ; n++) {
      try { await request('PUT', path, data, true); break; }
      catch (e) { if (n >= 3 || (e.status && e.status < 500 && e.status !== 400)) throw e; await new Promise(done => setTimeout(done, 1500 * n)); }
    }
  }
  return { file:id };
}

/* sends every picture in value; progress(n) is called before picture n */
async function packPhotos(value, progress) {
  const types = new Map();
  (function find(v) { if (!v || typeof v !== 'object') return; if (v.buf instanceof ArrayBuffer) types.set(v.buf, v.type); Object.values(v).forEach(find); })(value);
  let n = 0;
  return swapAll(value, v => v instanceof ArrayBuffer, async buf => { if (progress) progress(++n); return upload(buf, types.get(buf)); });
}

/* fetches every picture in value; progress(n) is called before picture n */
async function unpackPhotos(value, progress) {
  let n = 0;
  return swapAll(value, isFile, async ({ file }) => {
    if (fileCache.has(file)) return fileCache.get(file);
    if (progress) progress(++n);
    const { parts, size } = await api('GET', '/files/' + file), out = new Uint8Array(size);
    for (let i = 0, at = 0; i < parts; i++) { const part = new Uint8Array(await (await request('GET', '/files/' + file + '/' + i)).arrayBuffer()); out.set(part, at); at += part.length; }
    fileCache.set(file, out.buffer);
    return out.buffer;
  });
}
