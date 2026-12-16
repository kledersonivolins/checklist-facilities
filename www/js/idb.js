// IndexedDB mínimo: object stores chave/valor.
const DB_NAME = 'cf-local';
const STORES = ['cache', 'outbox', 'meta'];
let dbp;
function open() {
  return (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => { for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}
async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then((v) => { out = v; });
    t.oncomplete = () => res(out instanceof IDBRequest ? out.result : out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
export const idb = {
  get: (store, key) => tx(store, 'readonly', (s) => s.get(key)),
  set: (store, key, val) => tx(store, 'readwrite', (s) => { s.put(val, key); }),
  del: (store, key) => tx(store, 'readwrite', (s) => { s.delete(key); }),
  all: async (store) => {
    const db = await open();
    return new Promise((res, rej) => {
      const out = []; const t = db.transaction(store, 'readonly');
      const c = t.objectStore(store).openCursor();
      c.onsuccess = () => { const cur = c.result; if (cur) { out.push({ key: cur.key, value: cur.value }); cur.continue(); } else res(out); };
      c.onerror = () => rej(c.error);
    });
  },
  clear: (store) => tx(store, 'readwrite', (s) => { s.clear(); }),
};
