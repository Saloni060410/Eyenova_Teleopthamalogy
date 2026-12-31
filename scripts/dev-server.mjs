/* Runs the app on this computer: dist/ (npm run build) and /api. Needs DATABASE_URL and APP_SECRET. */
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { handle } from '../server/app.js';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url)), PORT = Number(process.env.PORT) || 3000;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream' };
// the same headers as vercel.json
const HEADERS = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp', 'x-robots-tag': 'noindex, nofollow' };

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  if (url.pathname.startsWith('/api/')) {
    const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Readable.toWeb(req);
    const answer = await handle(new Request(url, { method: req.method, headers: req.headers, body, duplex: 'half' }));
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    return res.end(Buffer.from(await answer.arrayBuffer()));
  }
  const file = join(DIST, normalize(url.pathname === '/' ? '/index.html' : url.pathname));
  try {
    if (!file.startsWith(DIST) || !(await stat(file)).isFile()) throw new Error('no file');
    res.writeHead(200, { ...HEADERS, 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404, HEADERS).end('Not found');
  }
}).listen(PORT, () => console.log('http://localhost:' + PORT));
