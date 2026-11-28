// 저장 계층 — 두 가지 모드
//  · file   : 같은 주소에 /api 가 있으면(node server.mjs 로 띄운 경우) data/ 폴더 파일에 저장. 클로드·CLI와 같은 데이터를 봄.
//  · browser: 그 외(GitHub Pages, 휴대폰)에서는 이 기기의 브라우저(IndexedDB) 안에만 저장.
const DB_NAME = 'construction-mgr';
const DB_VER = 1;
const STORES = ['meta', 'sites', 'workers', 'logs', 'receipts', 'done'];

// ── 브라우저(IndexedDB) ──
let _idb = null;
function openDB() {
  if (_idb) return Promise.resolve(_idb);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = (e) => { const d = e.target.result; for (const s of STORES) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' }); };
    req.onsuccess = () => { _idb = req.result; resolve(_idb); };
    req.onerror = () => reject(req.error);
  });
}
function tx(store, mode, fn) {
  return openDB().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction(store, mode); const r = fn(t.objectStore(store));
    t.oncomplete = () => resolve(r && r.result !== undefined ? r.result : r);
    t.onerror = () => reject(t.error); t.onabort = () => reject(t.error);
  }));
}
const browserStore = {
  all: (store) => openDB().then((d) => new Promise((res, rej) => { const r = d.transaction(store, 'readonly').objectStore(store).getAll(); r.onsuccess = () => res(r.result || []); r.onerror = () => rej(r.error); })),
  get: (store, id) => openDB().then((d) => new Promise((res, rej) => { const r = d.transaction(store, 'readonly').objectStore(store).get(id); r.onsuccess = () => res(r.result || null); r.onerror = () => rej(r.error); })),
  put: (store, obj) => tx(store, 'readwrite', (s) => s.put(obj)).then(() => obj),
  del: (store, id) => tx(store, 'readwrite', (s) => s.delete(id)),
  clear: (store) => tx(store, 'readwrite', (s) => s.clear()),
};

// ── 파일(API) ──
const API = 'api';
async function j(url, opts) {
  const r = await fetch(url, Object.assign({ cache: 'no-store' }, opts));
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`저장 서버 오류 ${r.status}`);
  return r;
}
const fileStore = {
  async all(store) {
    if (store === 'receipts') { const list = await (await j(`${API}/receipts`)).json(); return Promise.all(list.map((x) => this.get('receipts', x.id))); }
    return (await j(`${API}/store/${store}`)).json();
  },
  async get(store, id) {
    if (store === 'receipts') { const r = await j(`${API}/receipts/${id}`); return r ? { id, blob: await r.blob() } : null; }
    const r = await j(`${API}/store/${store}/${id}`); return r ? r.json() : null;
  },
  async put(store, obj) {
    if (store === 'receipts') { await j(`${API}/receipts/${obj.id}`, { method: 'PUT', body: obj.blob, headers: { 'Content-Type': obj.blob.type || 'image/jpeg' } }); return obj; }
    await j(`${API}/store/${store}/${obj.id}`, { method: 'PUT', body: JSON.stringify(obj), headers: { 'Content-Type': 'application/json' } }); return obj;
  },
  del(store, id) { return j(store === 'receipts' ? `${API}/receipts/${id}` : `${API}/store/${store}/${id}`, { method: 'DELETE' }); },
  clear(store) { return j(store === 'receipts' ? `${API}/receipts` : `${API}/store/${store}`, { method: 'DELETE' }); },
};

let impl = browserStore;
const db = {
  mode: 'browser',
  dataDir: '',
  STORES,
  async init() {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 1500);
      const r = await fetch(`${API}/health`, { cache: 'no-store', signal: ctl.signal }); clearTimeout(t);
      if (r.ok) { const h = await r.json(); if (h && h.mode === 'file') { impl = fileStore; db.mode = 'file'; db.dataDir = h.dataDir || ''; } }
    } catch { /* 정적 호스팅(휴대폰) — 브라우저 저장 */ }
    return db.mode;
  },
  all: (s) => impl.all(s), get: (s, id) => impl.get(s, id), put: (s, o) => impl.put(s, o), del: (s, id) => impl.del(s, id), clear: (s) => impl.clear(s),
};
window.db = db;
