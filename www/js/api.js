// Camada de dados do app: escolhe o backend, mantém cache local para uso
// offline e uma fila (outbox) de marcações/fechamentos que sincroniza
// quando a conexão volta — sem perder nada.
import { MODE } from './config.js';
import { idb } from './idb.js';
import { uuid, errMsg } from './util.js';

let backend;
export const state = { me: null, online: navigator.onLine, syncing: false, pending: 0, rejected: [], lastSync: null };
const listeners = new Set();
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = () => listeners.forEach((fn) => { try { fn(state); } catch (e) { console.error(e); } });
export const isNetErr = (e) => e?.name === 'NetworkError' || e?.offline;
function setOnline(v) { if (state.online !== v) { state.online = v; emit(); } }
const results = new Map();

export function deviceId() {
  let id = localStorage.getItem('cf-device-id');
  if (!id) { id = uuid(); localStorage.setItem('cf-device-id', id); }
  return id;
}

export async function initApi() {
  backend = MODE === 'demo' ? (await import('./backend/demo.js')).demoBackend : (await import('./backend/supabase.js')).supabaseBackend;
  await backend.init();
  window.addEventListener('online', () => { setOnline(true); sync(); });
  window.addEventListener('offline', () => setOnline(false));
  setInterval(() => sync(), 30000);
  await refreshPending();
}
export const getBackend = () => backend;

// ---------------- sessão ----------------
export const getSession = () => backend.getSession();
export async function signInPassword(e, p) { await backend.signInPassword(e, p); }
export async function signInPin(c, code, pin) { await backend.signInPin(c, code, pin); }
export const signUpCompany = (d) => backend.signUpCompany(d);
export const createCompanyForMe = (d) => backend.createCompanyForMe(d);
export async function signOut() {
  await backend.signOut();
  state.me = null;
  // dados em cache são apagados (aparelho pode ser compartilhado); a fila de envio é preservada
  await idb.clear('cache');
}

export async function loadMe() {
  const s = await backend.getSession();
  if (!s) { state.me = null; return null; }
  try {
    const me = await backend.me();
    state.me = me; setOnline(true);
    if (me) await idb.set('meta', 'me:' + s.userId, me);
  } catch (e) {
    if (!isNetErr(e)) throw e;
    setOnline(false);
    state.me = (await idb.get('meta', 'me:' + s.userId)) || null;
  }
  return state.me;
}

// ---------------- leitura com cache offline ----------------
export async function select(table, q = {}) {
  const key = `q:${state.me?.user?.id || 'anon'}:${table}:${JSON.stringify(q)}`;
  try {
    const rows = await backend.select(table, q);
    setOnline(true);
    idb.set('cache', key, rows).catch(() => {});
    return rows;
  } catch (e) {
    if (!isNetErr(e)) throw e;
    setOnline(false);
    return (await idb.get('cache', key)) || [];
  }
}

// ---------------- escrita direta (exige conexão) ----------------
async function online(fn) {
  try { const r = await fn(); setOnline(true); return r; }
  catch (e) {
    if (isNetErr(e)) { setOnline(false); throw new Error('Sem conexão. Esta ação precisa de internet.'); }
    throw e;
  }
}
export const insert = (t, row) => online(() => backend.insert(t, row));
export const update = (t, id, patch) => online(() => backend.update(t, id, patch));
export const remove = (t, id) => online(() => backend.remove(t, id));
export const rpc = (n, a) => online(() => backend.rpc(n, a));
export const uploadLogo = (cid, blob) => online(() => backend.uploadLogo(cid, blob));
export const adminUsers = (a, b) => online(() => backend.adminUsers(a, b));
export async function photoUrl(path) { try { return await backend.photoUrl(path); } catch { return null; } }

// ---------------- fila offline (outbox) ----------------
const outKey = (id) => `${String(Date.now()).padStart(15, '0')}-${id}`;

export async function queueMark({ item, date, shiftId, status, note, photoBlob }) {
  const id = uuid();
  const entry = {
    id, type: 'mark', userId: state.me.user.id, companyId: state.me.company.id, roomId: item.room_id, createdAt: new Date().toISOString(),
    payload: { id, item_id: item.id, date, shift_id: shiftId, status, note: note || null, photo_path: null,
               marked_at: new Date().toISOString(), device_id: deviceId() },
    photoBlob: photoBlob || null, markedByName: state.me.profile.full_name,
  };
  await idb.set('outbox', outKey(id), entry);
  await refreshPending();
  sync();
  return entry;
}

export async function queueCloseShift({ roomId, date, shiftId }) {
  const id = uuid();
  await idb.set('outbox', outKey(id), { id, type: 'close', userId: state.me.user.id, roomId, createdAt: new Date().toISOString(),
    payload: { p_room: roomId, p_date: date, p_shift: shiftId } });
  await refreshPending();
  await sync();
  return results.get(id) || { queued: true };
}

export async function outboxEntries() { return (await idb.all('outbox')).sort((a, b) => (a.key < b.key ? -1 : 1)); }

async function refreshPending() {
  const all = await outboxEntries();
  state.pending = all.filter((e) => !e.value.rejected).length;
  state.rejected = all.filter((e) => e.value.rejected);
  emit();
}

export async function discardRejected(key) { await idb.del('outbox', key); await refreshPending(); }

let syncPromise = null;
let syncAgain = false;
export function sync() {
  if (!state.me?.user) return Promise.resolve();
  // Marcação feita durante um envio em andamento entra na mesma rodada, sem esperar 30 s.
  if (syncPromise) { syncAgain = true; return syncPromise; }
  syncPromise = (async () => {
    do { syncAgain = false; await doSync(); } while (syncAgain && state.online);
  })().finally(() => { syncPromise = null; });
  return syncPromise;
}
async function doSync() {
  const entries = await outboxEntries();
  const mine = entries.filter((e) => e.value.userId === state.me.user.id && !e.value.rejected);
  if (!mine.length) return;
  state.syncing = true; emit();
  try {
    for (const { key, value: en } of mine) {
      try {
        if (en.type === 'mark') {
          if (en.photoBlob && !en.payload.photo_path) {
            const path = `${en.companyId}/${en.payload.date}/${en.id}.jpg`;
            await backend.uploadPhoto(path, en.photoBlob);
            en.payload.photo_path = path;
            await idb.set('outbox', key, en); // progresso salvo: não reenvia a foto
          }
          const r = await backend.rpc('sync_mark', { p: en.payload });
          results.set(en.id, r);
          if (r?.mark) await rememberSynced(r.mark); // mantém a visão offline coerente com o servidor
        } else if (en.type === 'close') {
          results.set(en.id, await backend.rpc('close_shift', en.payload));
        }
        await idb.del('outbox', key);
        setOnline(true);
      } catch (e) {
        if (isNetErr(e)) { setOnline(false); break; }
        en.rejected = errMsg(e);
        await idb.set('outbox', key, en);
      }
    }
    state.lastSync = new Date().toISOString();
  } finally {
    state.syncing = false;
    await refreshPending();
  }
}

async function rememberSynced(mark) {
  const k = `synced:${state.me.user.id}:${mark.room_id}:${mark.date}`;
  const cur = (await idb.get('cache', k)) || {};
  cur[`${mark.item_id}|${mark.shift_id}`] = mark;
  await idb.set('cache', k, cur);
}

/** Marcações efetivas de uma sala/data: servidor (ou cache) + fila local ainda não enviada. */
export async function marksFor(roomId, date) {
  const server = await select('marks', { eq: { room_id: roomId, date } });
  const map = new Map(server.map((m) => [`${m.item_id}|${m.shift_id}`, { ...m, synced: true }]));
  const recent = (await idb.get('cache', `synced:${state.me?.user?.id}:${roomId}:${date}`)) || {};
  for (const [k, m] of Object.entries(recent)) { const cur = map.get(k); if (!cur || m.marked_at > cur.marked_at) map.set(k, { ...m, synced: true }); }
  for (const { value: en } of await outboxEntries()) {
    if (en.type !== 'mark' || en.roomId !== roomId || en.payload.date !== date || en.rejected) continue;
    const k = `${en.payload.item_id}|${en.payload.shift_id}`;
    const cur = map.get(k);
    if (!cur || en.payload.marked_at >= cur.marked_at) {
      map.set(k, { ...en.payload, marked_by: en.userId, marked_by_name: en.markedByName, synced: false,
                   localPhoto: en.photoBlob ? URL.createObjectURL(en.photoBlob) : null });
    }
  }
  return map;
}
export async function pendingCloses(roomId, date) {
  return (await outboxEntries()).filter((e) => e.value.type === 'close' && e.value.roomId === roomId && e.value.payload.p_date === date && !e.value.rejected)
    .map((e) => e.value.payload.p_shift);
}
