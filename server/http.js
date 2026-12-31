/* Small helpers for request and response. */
export class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
export const fail = (status, message, extra) => { throw new HttpError(status, message, extra); };

export const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });

export async function readJson(request, most = 512 * 1024) {
  const text = await request.text();
  if (text.length > most) fail(413, 'The request is too large.');
  try { const v = JSON.parse(text || '{}'); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch {}
  return fail(400, 'The request could not be read.');
}

/* A string field of a JSON body, trimmed and limited in length. */
export const text = (v, most = 4000) => String(v == null ? '' : v).trim().slice(0, most);
