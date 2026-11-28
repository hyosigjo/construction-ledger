// 로컬 서버: 앱 화면을 띄우고, data/ 폴더를 저장소로 쓰는 API를 제공합니다.
//   node server.mjs            → http://localhost:8787  (data 폴더: ./data)
//   PORT=9000 DATA_DIR=/path node server.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FileStore } from './lib/store.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || process.argv[2] || 8787);
const store = new FileStore(process.env.DATA_DIR || join(root, 'data'));
await store.ensure();

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.md': 'text/markdown; charset=utf-8' };
const STORES = new Set(['meta', 'sites', 'workers', 'logs', 'done']);

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' && typeof body !== 'string' ? JSON.stringify(body) : body);
}
function readBody(req) {
  return new Promise((resolve, reject) => { const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => resolve(Buffer.concat(chunks))); req.on('error', reject); });
}

async function api(req, res, parts) {
  const [kind, name, id] = parts; // store/:name/:id  |  receipts/:id  |  health
  if (kind === 'health') return send(res, 200, { ok: true, mode: 'file', dataDir: store.dir });
  if (kind === 'store' && STORES.has(name)) {
    if (req.method === 'GET' && !id) return send(res, 200, await store.all(name));
    if (req.method === 'GET') { const o = await store.get(name, id); return o ? send(res, 200, o) : send(res, 404, { error: 'not found' }); }
    if (req.method === 'PUT' && id) { const obj = JSON.parse((await readBody(req)).toString('utf8') || '{}'); obj.id = id; await store.put(name, obj); return send(res, 200, obj); }
    if (req.method === 'DELETE' && id) { await store.del(name, id); return send(res, 200, { ok: true }); }
    if (req.method === 'DELETE') { await store.clear(name); return send(res, 200, { ok: true }); }
  }
  if (kind === 'receipts') {
    if (req.method === 'GET' && !name) return send(res, 200, await store.listReceipts());
    if (req.method === 'GET') { const r = await store.getReceipt(name); if (!r) return send(res, 404, { error: 'not found' }); res.writeHead(200, { 'Content-Type': r.contentType, 'Cache-Control': 'no-store' }); return res.end(r.buffer); }
    if (req.method === 'PUT' && name) { const buf = await readBody(req); await store.putReceipt(name, buf, req.headers['content-type'] || 'image/jpeg'); return send(res, 200, { ok: true, id: name }); }
    if (req.method === 'DELETE' && name) { await store.delReceipt(name); return send(res, 200, { ok: true }); }
    if (req.method === 'DELETE') { await store.clear('receipts'); return send(res, 200, { ok: true }); }
  }
  send(res, 404, { error: 'unknown api' });
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const p = decodeURIComponent(url.pathname);
    if (p.startsWith('/api/')) return await api(req, res, p.slice(5).split('/').filter(Boolean));
    const file = join(root, normalize(p === '/' ? '/index.html' : p));
    if (!file.startsWith(root) || file.includes(join(root, 'data'))) return send(res, 403, 'forbidden', 'text/plain');
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  } catch (e) {
    if (e.code === 'ENOENT') return send(res, 404, 'not found', 'text/plain');
    console.error(e); send(res, 500, { error: e.message });
  }
}).listen(port, '127.0.0.1', () => console.log(`현장 관리장부: http://localhost:${port}  (데이터: ${store.dir})`));
