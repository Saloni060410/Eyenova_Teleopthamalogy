/* The backend: takes a Request for /api/..., returns a Response. */
import { json, HttpError } from './http.js';
import { authRoutes } from './auth.js';
import { patientRoutes } from './patients.js';
import { caseRoutes } from './cases.js';
import { fileRoutes } from './files.js';
import { one } from './db.js';

const health = async () => { await one('select count(*) from tele.users'); return json({ ok: true }); };

const routes = [
  ['GET', /^\/health$/, health],
  ...authRoutes,
  ...patientRoutes,
  ...caseRoutes,
  ...fileRoutes,
];

export async function handle(request) {
  try {
    const url = new URL(request.url);
    // on Vercel the path arrives in the query (see vercel.json); the local server passes the real path
    const path = url.searchParams.has('__path') ? '/' + url.searchParams.get('__path') : url.pathname.replace(/^\/api/, '') || '/';
    // a page of another site cannot set this header without the browser asking first
    if (request.method !== 'GET' && request.headers.get('x-requested-with') !== 'tele') return json({ error: 'Request refused.' }, 403);
    for (const [method, pattern, handler] of routes) {
      const m = method === request.method && pattern.exec(path);
      if (m) return await handler(request, m.slice(1), url);
    }
    return json({ error: 'Not found.' }, 404);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
    console.error(e);
    return json({ error: 'The server could not do that. Try again.' }, 500);
  }
}
