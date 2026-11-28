// IndexedDB 저장 계층 — 모든 데이터는 이 기기(브라우저) 안에만 저장됩니다.
const DB_NAME = 'construction-mgr';
const DB_VER = 1;
const STORES = ['meta', 'sites', 'workers', 'logs', 'receipts', 'done'];

let _db = null;

function openDB() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = (e) => {
      const d = e.target.result;
      for (const s of STORES) {
        if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => { _db = req.result; resolve(_db); };
    req.onerror = () => reject(req.error);
  });
}

function tx(store, mode, fn) {
  return openDB().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    const r = fn(s);
    t.oncomplete = () => resolve(r && r.result !== undefined ? r.result : r);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

const db = {
  all(store) {
    return openDB().then((d) => new Promise((resolve, reject) => {
      const r = d.transaction(store, 'readonly').objectStore(store).getAll();
      r.onsuccess = () => resolve(r.result || []);
      r.onerror = () => reject(r.error);
    }));
  },
  get(store, id) {
    return openDB().then((d) => new Promise((resolve, reject) => {
      const r = d.transaction(store, 'readonly').objectStore(store).get(id);
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => reject(r.error);
    }));
  },
  put(store, obj) { return tx(store, 'readwrite', (s) => s.put(obj)).then(() => obj); },
  del(store, id) { return tx(store, 'readwrite', (s) => s.delete(id)); },
  clear(store) { return tx(store, 'readwrite', (s) => s.clear()); },
  STORES,
};

window.db = db;
