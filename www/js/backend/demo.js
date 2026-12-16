// =====================================================================
// Backend de DEMONSTRAÇÃO: um "servidor" simulado dentro do navegador
// (IndexedDB). Reproduz as regras do Supabase: isolamento por empresa
// (como o RLS), permissões por perfil, RPCs, limites de plano e PIN com hash.
// Também simula falta de rede: com o aparelho offline, toda chamada falha
// como falharia uma chamada HTTP real.
// =====================================================================
import { uuid, dateKey, addDays, weekStart, parseDate } from '../util.js';
import { itemIsDue } from '../logic.js';

const DB_NAME = 'cf-demo-server';
let dbp, state, me = null;

function openDb() {
  return (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('state'); r.result.createObjectStore('files'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
}
async function idbOp(store, mode, fn) {
  const db = await openDb();
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode); const req = fn(t.objectStore(store));
    t.oncomplete = () => res(req?.result); t.onerror = () => rej(t.error);
  });
}
const save = () => idbOp('state', 'readwrite', (s) => s.put(state, 'db'));

class NetworkError extends Error { constructor() { super('Sem conexão com o servidor.'); this.name = 'NetworkError'; this.offline = true; } }
class ApiError extends Error {}
const fail = (m) => { throw new ApiError(m); };

async function net() {
  if (!navigator.onLine || localStorage.getItem('cf-force-offline') === '1') throw new NetworkError();
  await new Promise((r) => setTimeout(r, 40)); // latência simulada
}

// ---------- hash (PBKDF2-SHA512) para senhas e PINs do modo demo ----------
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
async function pbkdf2(secret, saltB64, iterations = 100000) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveBits']);
  const salt = Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0));
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-512', salt, iterations }, key, 512));
}
async function hashSecret(secret) {
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  return `pbkdf2$100000$${salt}$${await pbkdf2(secret, salt)}`;
}
async function verifySecret(secret, stored) {
  if (!stored) return false;
  const [, it, salt, hash] = stored.split('$');
  return (await pbkdf2(secret, salt, Number(it))) === hash;
}

// ---------- "RLS" ----------
const T = (name) => (state.tables[name] ||= []);
const myProfile = () => me && T('profiles').find((p) => p.id === me.id && p.active);
const isPlatform = () => me && T('platform_admins').some((p) => p.user_id === me.id);
const isAdminOf = (cid) => { const p = myProfile(); return p && p.company_id === cid && p.role === 'admin'; };
const isManagerOf = (cid) => { const p = myProfile(); return p && p.company_id === cid && ['admin', 'leader'].includes(p.role); };

function visible(table, row) {
  if (!me) return false;
  const p = myProfile();
  switch (table) {
    case 'plans': return true;
    case 'platform_admins': return row.user_id === me.id;
    case 'companies': return isPlatform() || (p && row.id === p.company_id);
    case 'profiles': return isPlatform() || row.id === me.id || (p && row.company_id === p.company_id);
    case 'notifications': return row.user_id === me.id;
    case 'consents': return row.user_id === me.id;
    case 'profile_pins': case 'auth_users': return false;
    default: return !!p && row.company_id === p.company_id;
  }
}

function applyQuery(rows, q = {}) {
  let out = rows;
  for (const [k, v] of Object.entries(q.eq || {})) out = out.filter((r) => r[k] === v);
  for (const [k, v] of Object.entries(q.in || {})) out = out.filter((r) => v.includes(r[k]));
  for (const [k, v] of Object.entries(q.gte || {})) out = out.filter((r) => r[k] >= v);
  for (const [k, v] of Object.entries(q.lte || {})) out = out.filter((r) => r[k] <= v);
  if (q.is) for (const [k, v] of Object.entries(q.is)) out = out.filter((r) => (r[k] ?? null) === v);
  if (q.order) {
    const [col, asc = true] = q.order;
    out = [...out].sort((a, b) => (a[col] > b[col] ? 1 : a[col] < b[col] ? -1 : 0) * (asc ? 1 : -1));
  }
  if (q.limit) out = out.slice(0, q.limit);
  return out.map((r) => structuredClone(r));
}

function checkPlanLimit(table, row, wasActive) {
  const company = T('companies').find((c) => c.id === row.company_id);
  if (!company) fail('Empresa inválida.');
  if (['suspended', 'canceled'].includes(company.status)) fail(`Assinatura da empresa está ${company.status}.`);
  if (!row.active || wasActive) return;
  const plan = T('plans').find((p) => p.id === company.plan_id);
  const lim = table === 'rooms' ? plan?.max_rooms : plan?.max_users;
  const n = T(table).filter((r) => r.company_id === row.company_id && r.active && r.id !== row.id).length;
  if (lim != null && n >= lim) fail(`Limite de ${table === 'rooms' ? 'salas' : 'usuários'} do plano atingido (${lim}).`);
}

const DEFAULTS = {
  rooms: () => ({ qr_token: Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, '0')).join(''),
                  qr_enabled: true, sort: 0, active: true, responsible_id: null, responsible_name: null, created_at: new Date().toISOString() }),
  items: () => ({ critical: false, sort: 0, active: true, weekday: null, month_day: null, created_at: new Date().toISOString() }),
  shifts: () => ({ sort: 0, active: true }),
  holidays: () => ({}),
  plans: () => ({ description: null, price_cents: null, currency: 'BRL', max_rooms: null, max_users: null, is_default: false, active: true, created_at: new Date().toISOString() }),
  consents: () => ({ accepted_at: new Date().toISOString() }),
};

function canInsert(table, row) {
  if (['shifts', 'rooms', 'items', 'holidays'].includes(table)) return isAdminOf(row.company_id);
  if (table === 'plans') return isPlatform();
  if (table === 'consents') return row.user_id === me.id;
  return false;
}
function canUpdate(table, old, patch) {
  if (['shifts', 'rooms', 'items', 'holidays'].includes(table)) return isAdminOf(old.company_id) && (!patch.company_id || patch.company_id === old.company_id);
  if (table === 'plans') return isPlatform();
  if (table === 'notifications') return old.user_id === me.id;
  if (table === 'companies') {
    if (isPlatform()) return true;
    if (!isAdminOf(old.id)) return false;
    for (const f of ['plan_id', 'status', 'subscription_until', 'slug']) if (f in patch && patch[f] !== old[f]) fail('Somente o administrador do sistema altera plano, status, validade ou código.');
    return true;
  }
  if (table === 'profiles') {
    if ('company_id' in patch && patch.company_id !== old.company_id) fail('Alteração não permitida.');
    if (isAdminOf(old.company_id)) {
      if (old.id === me.id && ((patch.role && patch.role !== 'admin') || patch.active === false)) fail('Você não pode remover seu próprio acesso de administrador.');
      return true;
    }
    if (old.id !== me.id) return false;
    for (const f of ['role', 'active', 'login_code', 'email']) if (f in patch && patch[f] !== old[f]) fail('Somente o administrador altera perfil, status ou matrícula.');
    return true;
  }
  return false;
}

function validateRow(table, row) {
  if (table === 'items') {
    if (!T('rooms').some((r) => r.id === row.room_id && r.company_id === row.company_id)) fail('Sala inválida para esta empresa.');
    if (!row.shift_ids?.length) fail('Selecione ao menos um turno.');
    if (row.shift_ids.some((sid) => !T('shifts').some((s) => s.id === sid && s.company_id === row.company_id))) fail('Turno inválido para esta empresa.');
    if (row.frequency === 'weekly' && row.weekday == null) fail('Informe o dia da semana.');
    if (row.frequency === 'monthly' && row.month_day == null) fail('Informe o dia do mês.');
  }
  if (table === 'rooms' && row.responsible_id && !T('profiles').some((p) => p.id === row.responsible_id && p.company_id === row.company_id)) fail('Responsável inválido para esta empresa.');
  if (table === 'companies') {
    for (const c of ['primary_color', 'accent_color']) if (row[c] && !/^#[0-9a-fA-F]{6}$/.test(row[c])) fail('Cor inválida.');
  }
  if (table === 'holidays' && T('holidays').some((h) => h.company_id === row.company_id && h.date === row.date && h.id !== row.id)) fail('Já existe feriado nesta data.');
  if (table === 'shifts' && T('shifts').some((s) => s.company_id === row.company_id && s.code === row.code && s.id !== row.id)) fail('Código de turno já usado.');
  if (table === 'profiles' && row.login_code && T('profiles').some((p) => p.company_id === row.company_id && p.login_code?.toLowerCase() === row.login_code.toLowerCase() && p.id !== row.id)) fail('Matrícula já usada nesta empresa.');
}

function notifyManagers(companyId, title, body, data) {
  for (const p of T('profiles').filter((x) => x.company_id === companyId && x.active && ['leader', 'admin'].includes(x.role))) {
    T('notifications').push({ id: uuid(), company_id: companyId, user_id: p.id, type: 'shift_pending', title, body, data, read_at: null, created_at: new Date().toISOString() });
  }
}

function doCloseShift(roomId, date, shiftId, by, byName, auto) {
  const existing = T('shift_closures').find((c) => c.room_id === roomId && c.date === date && c.shift_id === shiftId);
  if (existing) return existing;
  const room = T('rooms').find((r) => r.id === roomId);
  const company = T('companies').find((c) => c.id === room.company_id);
  const holidays = T('holidays').filter((h) => h.company_id === company.id);
  const due = T('items').filter((i) => i.room_id === roomId && itemIsDue(i, shiftId, date, company, holidays));
  const marked = new Set(T('marks').filter((m) => m.date === date && m.shift_id === shiftId).map((m) => m.item_id));
  const missing = due.filter((i) => !marked.has(i.id));
  const closure = { id: uuid(), company_id: company.id, room_id: roomId, date, shift_id: shiftId, closed_by: by, closed_by_name: byName,
    closed_at: new Date().toISOString(), auto, total_items: due.length, done_count: due.length - missing.length, pending_count: missing.length };
  T('shift_closures').push(closure);
  for (const i of missing) {
    if (!T('pendencies').some((p) => p.item_id === i.id && p.date === date && p.shift_id === shiftId)) {
      T('pendencies').push({ id: uuid(), company_id: company.id, room_id: roomId, item_id: i.id, date, shift_id: shiftId, closure_id: closure.id,
        status: 'open', resolved_by: null, resolved_by_name: null, resolved_at: null, resolution_note: null, created_at: closure.closed_at });
    }
  }
  if (missing.length) {
    const shift = T('shifts').find((s) => s.id === shiftId);
    const [y, m, d] = date.split('-');
    notifyManagers(company.id, 'Turno fechado com pendências', `${room.name} — ${shift.name} (${d}/${m}/${y}): ${missing.length} item(ns) sem marcação.`,
      { room_id: roomId, date, shift_id: shiftId, closure_id: closure.id });
  }
  return closure;
}

const RPC = {
  async create_company({ p_name, p_slug, p_full_name }) {
    if (!me) fail('Não autenticado.');
    if (T('profiles').some((p) => p.id === me.id)) fail('Usuário já pertence a uma empresa.');
    const slug = p_slug.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{2,39}$/.test(slug)) fail('Código da empresa inválido (use letras minúsculas, números e hífen).');
    if (T('companies').some((c) => c.slug === slug)) fail('Código da empresa já está em uso.');
    const plan = T('plans').find((p) => p.is_default && p.active);
    const c = { id: uuid(), name: p_name.trim(), slug, logo_url: null, primary_color: '#1d5fa8', accent_color: '#2e9d6a', plan_id: plan?.id || null,
      status: 'trial', subscription_until: null, timezone: 'America/Sao_Paulo', gray_sundays: true, gray_saturdays: false, created_at: new Date().toISOString() };
    T('companies').push(c);
    const u = T('auth_users').find((x) => x.id === me.id);
    T('profiles').push({ id: me.id, company_id: c.id, full_name: p_full_name.trim(), email: u.email, role: 'admin', login_code: null, has_pin: false, notify_shift_start: false, active: true, created_at: new Date().toISOString() });
    T('shifts').push({ id: uuid(), company_id: c.id, code: 'M', name: 'Manhã', start_time: '06:00', end_time: '12:00', sort: 1, active: true },
                     { id: uuid(), company_id: c.id, code: 'T', name: 'Tarde', start_time: '12:00', end_time: '18:00', sort: 2, active: true });
    return c.id;
  },

  async sync_mark({ p }) {
    const prof = myProfile(); if (!prof) fail('Usuário inativo ou sem empresa.');
    const company = T('companies').find((c) => c.id === prof.company_id);
    if (['suspended', 'canceled'].includes(company.status)) fail('Assinatura da empresa inativa.');
    const item = T('items').find((i) => i.id === p.item_id);
    if (!item || item.company_id !== prof.company_id) fail('Item inválido.');
    if (!item.shift_ids.includes(p.shift_id)) fail('Turno inválido para o item.');
    if (!['done', 'not_done', 'na'].includes(p.status)) fail('Status inválido.');
    const today = dateKey();
    if (p.date > addDays(today, 1) || p.date < addDays(today, -31)) fail('Data fora do período permitido.');
    if (item.critical && p.status === 'done' && !p.photo_path) fail('Item crítico: foto obrigatória.');
    if (p.photo_path && p.photo_path.split('/')[0] !== prof.company_id) fail('Caminho de foto inválido.');
    let markedAt = p.marked_at && new Date(p.marked_at) <= new Date(Date.now() + 600000) ? p.marked_at : new Date().toISOString();
    const existing = T('marks').find((m) => m.item_id === item.id && m.date === p.date && m.shift_id === p.shift_id);
    let outcome;
    if (!existing || new Date(markedAt) >= new Date(existing.marked_at)) {
      outcome = 'applied';
      const afterClose = T('shift_closures').some((c) => c.room_id === item.room_id && c.date === p.date && c.shift_id === p.shift_id);
      const row = { id: p.id, company_id: prof.company_id, room_id: item.room_id, item_id: item.id, date: p.date, shift_id: p.shift_id, status: p.status,
        note: p.note || null, photo_path: p.photo_path || (existing && existing.status === p.status ? existing.photo_path : null),
        marked_by: me.id, marked_by_name: prof.full_name, marked_at: markedAt, received_at: new Date().toISOString(), device_id: p.device_id || null, after_close: afterClose };
      if (existing) Object.assign(existing, row); else T('marks').push(row);
      for (const pe of T('pendencies').filter((x) => x.item_id === item.id && x.date === p.date && x.shift_id === p.shift_id && x.status === 'open')) {
        Object.assign(pe, { status: 'resolved', resolved_by: me.id, resolved_by_name: prof.full_name, resolved_at: new Date().toISOString(),
          resolution_note: 'Marcado após o fechamento do turno (sincronização).' });
      }
    } else outcome = 'superseded';
    const hist = T('mark_history');
    hist.push({ id: hist.length + 1, client_id: p.id, company_id: prof.company_id, room_id: item.room_id, item_id: item.id, date: p.date, shift_id: p.shift_id,
      status: p.status, note: p.note || null, photo_path: p.photo_path || null, marked_by: me.id, marked_by_name: prof.full_name, marked_at: markedAt,
      received_at: new Date().toISOString(), device_id: p.device_id || null, outcome });
    return { outcome, mark: structuredClone(T('marks').find((m) => m.item_id === item.id && m.date === p.date && m.shift_id === p.shift_id)) };
  },

  async close_shift({ p_room, p_date, p_shift }) {
    const prof = myProfile();
    if (!prof || !T('rooms').some((r) => r.id === p_room && r.company_id === prof.company_id) || !T('shifts').some((s) => s.id === p_shift && s.company_id === prof.company_id)) fail('Sala ou turno inválido.');
    if (p_date > addDays(dateKey(), 1)) fail('Não é possível fechar turno futuro.');
    return structuredClone(doCloseShift(p_room, p_date, p_shift, me.id, prof.full_name, false));
  },

  async resolve_pendency({ p_id, p_note }) {
    const prof = myProfile(); if (!prof || !['admin', 'leader'].includes(prof.role)) fail('Somente líder ou administrador.');
    const pe = T('pendencies').find((x) => x.id === p_id && x.company_id === prof.company_id && x.status === 'open');
    if (!pe) fail('Pendência não encontrada ou já resolvida.');
    Object.assign(pe, { status: 'resolved', resolved_by: me.id, resolved_by_name: prof.full_name, resolved_at: new Date().toISOString(), resolution_note: p_note?.trim() || null });
    return structuredClone(pe);
  },

  async sign_week({ p_room, p_week_start, p_signature, p_note }) {
    const prof = myProfile(); if (!prof || !['admin', 'leader'].includes(prof.role)) fail('Somente líder ou administrador assina a semana.');
    if (!T('rooms').some((r) => r.id === p_room && r.company_id === prof.company_id)) fail('Sala inválida.');
    if (p_week_start > dateKey()) fail('Semana ainda não começou.');
    if (parseDate(p_week_start).getDay() !== 1) fail('Semana deve começar na segunda-feira.');
    if (!/^data:image\/png;base64,/.test(p_signature)) fail('Assinatura inválida.');
    if (T('week_signatures').some((s) => s.room_id === p_room && s.week_start === p_week_start)) fail('Esta semana já foi assinada.');
    const row = { id: uuid(), company_id: prof.company_id, room_id: p_room, week_start: p_week_start, signer_id: me.id, signer_name: prof.full_name,
      signed_at: new Date().toISOString(), signature_png: p_signature, note: p_note?.trim() || null };
    T('week_signatures').push(row);
    return structuredClone(row);
  },

  async set_user_pin({ p_user, p_pin }) {
    const target = T('profiles').find((p) => p.id === p_user); if (!target) fail('Usuário não encontrado.');
    if (!isAdminOf(target.company_id)) fail('Somente o administrador define PIN.');
    if (!/^[0-9]{4,6}$/.test(p_pin)) fail('PIN deve ter de 4 a 6 dígitos.');
    const pins = T('profile_pins'); const ex = pins.find((x) => x.user_id === p_user);
    const h = await hashSecret(p_pin);
    if (ex) Object.assign(ex, { pin_hash: h, failed_attempts: 0, locked_until: null }); else pins.push({ user_id: p_user, pin_hash: h, failed_attempts: 0, locked_until: null });
    target.has_pin = true;
    return null;
  },

  async company_usage() {
    const p = myProfile(); if (!p) return { rooms: 0, users: 0 };
    return { rooms: T('rooms').filter((r) => r.company_id === p.company_id && r.active).length,
             users: T('profiles').filter((r) => r.company_id === p.company_id && r.active).length };
  },
};

// Fechamento automático (equivalente ao pg_cron): executado quando o "servidor" recebe chamadas.
function closeOverdueShifts() {
  const now = new Date(); const today = dateKey(now);
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  let changed = false;
  for (const c of T('companies').filter((x) => ['trial', 'active'].includes(x.status))) {
    for (const r of T('rooms').filter((x) => x.company_id === c.id && x.active)) {
      for (const s of T('shifts').filter((x) => x.company_id === c.id && x.active)) {
        if (time > s.end_time.slice(0, 5) && !T('shift_closures').some((x) => x.room_id === r.id && x.shift_id === s.id && x.date === today)) {
          doCloseShift(r.id, today, s.id, null, 'Fechamento automático', true); changed = true;
        }
      }
    }
  }
  return changed;
}

// =====================================================================
// Interface pública (mesma do backend Supabase)
// =====================================================================
export const demoBackend = {
  mode: 'demo',
  NetworkError,

  async init() {
    state = await idbOp('state', 'readonly', (s) => s.get('db'));
    if (!state) { state = await buildSeed(); await save(); }
    const sid = localStorage.getItem('cf-demo-session');
    me = sid ? { id: sid } : null;
  },
  async resetDemo() {
    await idbOp('files', 'readwrite', (s) => s.clear());
    state = await buildSeed(); await save();
  },

  async getSession() {
    if (!me) return null;
    const u = state.tables.auth_users.find((x) => x.id === me.id);
    return u ? { userId: u.id, email: u.email } : null;
  },
  async signInPassword(email, password) {
    await net();
    const u = T('auth_users').find((x) => x.email === email.trim().toLowerCase());
    if (!u || !(await verifySecret(password, u.pw_hash))) fail('E-mail ou senha incorretos.');
    me = { id: u.id }; localStorage.setItem('cf-demo-session', u.id);
  },
  async signInPin(companySlug, code, pin) {
    await net();
    const c = T('companies').find((x) => x.slug === companySlug.trim().toLowerCase() && ['trial', 'active'].includes(x.status));
    const p = c && T('profiles').find((x) => x.company_id === c.id && x.active && x.login_code?.toLowerCase() === code.trim().toLowerCase());
    const pinRow = p && T('profile_pins').find((x) => x.user_id === p.id);
    if (!pinRow) fail('Código, matrícula ou PIN incorretos.');
    if (pinRow.locked_until && new Date(pinRow.locked_until) > new Date()) fail('PIN bloqueado temporariamente. Tente mais tarde.');
    if (!(await verifySecret(pin, pinRow.pin_hash))) {
      pinRow.failed_attempts++;
      if (pinRow.failed_attempts >= 5) pinRow.locked_until = new Date(Date.now() + 15 * 60000).toISOString();
      await save(); fail('Código, matrícula ou PIN incorretos.');
    }
    pinRow.failed_attempts = 0; pinRow.locked_until = null; await save();
    me = { id: p.id }; localStorage.setItem('cf-demo-session', p.id);
  },
  async signUpCompany({ companyName, slug, fullName, email, password }) {
    await net();
    email = email.trim().toLowerCase();
    if (T('auth_users').some((u) => u.email === email)) fail('E-mail já cadastrado.');
    if (password.length < 8) fail('Senha deve ter ao menos 8 caracteres.');
    const id = uuid();
    T('auth_users').push({ id, email, pw_hash: await hashSecret(password) });
    me = { id };
    try { await RPC.create_company({ p_name: companyName, p_slug: slug, p_full_name: fullName }); }
    catch (e) { state.tables.auth_users = T('auth_users').filter((u) => u.id !== id); me = null; throw e; }
    localStorage.setItem('cf-demo-session', id);
    await save();
    return { needsConfirm: false };
  },
  async createCompanyForMe({ companyName, slug, fullName }) {
    await net(); await RPC.create_company({ p_name: companyName, p_slug: slug, p_full_name: fullName }); await save();
  },
  async signOut() { me = null; localStorage.removeItem('cf-demo-session'); },

  async me() {
    await net();
    if (!me) return null;
    const u = T('auth_users').find((x) => x.id === me.id);
    const profile = T('profiles').find((p) => p.id === me.id) || null;
    const company = profile ? T('companies').find((c) => c.id === profile.company_id) : null;
    const plan = company ? T('plans').find((p) => p.id === company.plan_id) : null;
    return { user: { id: u.id, email: u.email }, profile: structuredClone(profile), company: structuredClone(company), plan: structuredClone(plan), isPlatformAdmin: isPlatform() };
  },

  async select(table, q) {
    await net();
    if (closeOverdueShifts()) await save();
    return applyQuery(T(table).filter((r) => visible(table, r)), q);
  },
  async insert(table, row) {
    await net();
    const full = { id: uuid(), ...(DEFAULTS[table]?.() || {}), ...row };
    if (!canInsert(table, full)) fail('Permissão negada.');
    validateRow(table, full);
    if (table === 'rooms') checkPlanLimit('rooms', full, false);
    if (table === 'plans' && full.is_default) for (const p of T('plans')) p.is_default = false;
    T(table).push(full); await save();
    return structuredClone(full);
  },
  async update(table, id, patch) {
    await net();
    const old = T(table).find((r) => r.id === id);
    if (!old || !visible(table, old) || !canUpdate(table, old, patch)) fail('Permissão negada.');
    const next = { ...old, ...patch };
    validateRow(table, next);
    if (table === 'rooms' || table === 'profiles') if ('active' in patch) checkPlanLimit(table, next, old.active);
    if (table === 'plans' && patch.is_default) for (const p of T('plans')) p.is_default = false;
    Object.assign(old, patch); await save();
    return structuredClone(old);
  },
  async remove(table, id) {
    await net();
    if (table !== 'holidays') fail('Registros não são apagados: use ativar/desativar.');
    const row = T(table).find((r) => r.id === id);
    if (!row || !isAdminOf(row.company_id)) fail('Permissão negada.');
    state.tables[table] = T(table).filter((r) => r.id !== id); await save();
  },
  async rpc(name, args) {
    await net();
    if (!RPC[name]) fail('Função desconhecida: ' + name);
    const out = await RPC[name](args || {}); await save();
    return out;
  },

  async uploadPhoto(path, blob) {
    await net();
    const p = myProfile(); if (!p || path.split('/')[0] !== p.company_id) fail('Permissão negada para a foto.');
    await idbOp('files', 'readwrite', (s) => s.put(blob, 'photos/' + path));
    return path;
  },
  async photoUrl(path) {
    const p = myProfile(); if (!p || path.split('/')[0] !== p.company_id) return null;
    const blob = await idbOp('files', 'readonly', (s) => s.get('photos/' + path));
    return blob ? URL.createObjectURL(blob) : null;
  },
  async uploadLogo(companyId, blob) {
    await net();
    if (!isAdminOf(companyId)) fail('Permissão negada.');
    return await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
  },

  async adminUsers(action, body) {
    await net();
    const admin = myProfile(); if (!admin || admin.role !== 'admin') fail('Somente administradores.');
    if (action === 'create') {
      if (!['admin', 'leader', 'executor'].includes(body.role) || !body.full_name?.trim()) fail('Nome e perfil são obrigatórios.');
      const usesPin = !body.email;
      if (usesPin && (!body.login_code || !/^[0-9]{4,6}$/.test(body.pin || ''))) fail('Sem e-mail, informe matrícula e PIN (4 a 6 dígitos).');
      if (!usesPin && (body.password || '').length < 8) fail('Senha deve ter ao menos 8 caracteres.');
      const email = usesPin ? `${uuid()}@pin.invalid` : body.email.trim().toLowerCase();
      if (T('auth_users').some((u) => u.email === email)) fail('E-mail já cadastrado.');
      const id = uuid();
      const profile = { id, company_id: admin.company_id, full_name: body.full_name.trim(), email: usesPin ? null : email, role: body.role,
        login_code: body.login_code?.trim() || null, has_pin: false, notify_shift_start: false, active: true, created_at: new Date().toISOString() };
      validateRow('profiles', profile);
      checkPlanLimit('profiles', profile, false);
      T('auth_users').push({ id, email, pw_hash: await hashSecret(usesPin ? uuid() : body.password) });
      T('profiles').push(profile);
      if (body.pin) await RPC.set_user_pin({ p_user: id, p_pin: body.pin });
      await save();
      return { profile: structuredClone(profile) };
    }
    if (action === 'reset_password') {
      const t = T('profiles').find((p) => p.id === body.user_id && p.company_id === admin.company_id);
      if (!t) fail('Usuário não encontrado.');
      if ((body.password || '').length < 8) fail('Senha deve ter ao menos 8 caracteres.');
      T('auth_users').find((u) => u.id === t.id).pw_hash = await hashSecret(body.password);
      await save(); return { ok: true };
    }
    fail('Ação desconhecida.');
  },
};

// =====================================================================
// Dados de exemplo: 2 salas, 10 itens, 1 semana de marcações
// =====================================================================
function canvasBlob(draw, w, h, type = 'image/jpeg') {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  return new Promise((res) => c.toBlob(res, type, 0.7));
}
function canvasDataUrl(draw, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  return c.toDataURL('image/png');
}
function rng(seed) { return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }; }

async function buildSeed() {
  const now = new Date();
  const today = dateKey(now);
  const id = () => uuid();
  const tables = {};
  const t = (n) => (tables[n] ||= []);

  const planId = id();
  t('plans').push({ id: planId, name: 'Plano de demonstração', description: 'Preço e limites a definir pelo administrador do sistema.',
    price_cents: null, currency: 'BRL', max_rooms: null, max_users: null, is_default: true, active: true, created_at: now.toISOString() });

  const C = id(), C2 = id();
  t('companies').push(
    { id: C, name: 'Facilities Exemplo Ltda', slug: 'demo', logo_url: null, primary_color: '#1d5fa8', accent_color: '#2e9d6a', plan_id: planId,
      status: 'active', subscription_until: null, timezone: 'America/Sao_Paulo', gray_sundays: true, gray_saturdays: false, created_at: now.toISOString() },
    { id: C2, name: 'Outra Empresa (teste de isolamento)', slug: 'outra', logo_url: null, primary_color: '#7a3e9d', accent_color: '#d9822b', plan_id: planId,
      status: 'trial', subscription_until: null, timezone: 'America/Sao_Paulo', gray_sundays: true, gray_saturdays: true, created_at: now.toISOString() });

  const pw = await hashSecret('demo1234');
  const U = { admin: id(), leader: id(), e1: id(), e2: id(), root: id(), admin2: id() };
  t('auth_users').push(
    { id: U.admin, email: 'admin@demo.com', pw_hash: pw }, { id: U.leader, email: 'lider@demo.com', pw_hash: pw },
    { id: U.e1, email: `${U.e1}@pin.invalid`, pw_hash: pw }, { id: U.e2, email: `${U.e2}@pin.invalid`, pw_hash: pw },
    { id: U.root, email: 'root@plataforma.com', pw_hash: pw }, { id: U.admin2, email: 'admin@outra.com', pw_hash: pw });
  t('platform_admins').push({ user_id: U.root });
  const prof = (uid, cid, name, email, role, code) => ({ id: uid, company_id: cid, full_name: name, email, role, login_code: code, has_pin: !!code,
    notify_shift_start: false, active: true, created_at: now.toISOString() });
  t('profiles').push(
    prof(U.admin, C, 'Ana Paula Ribeiro', 'admin@demo.com', 'admin', null),
    prof(U.leader, C, 'Roberto Lima', 'lider@demo.com', 'leader', null),
    prof(U.e1, C, 'Maria Silva', null, 'executor', 'E01'),
    prof(U.e2, C, 'João Santos', null, 'executor', 'E02'),
    prof(U.admin2, C2, 'Paula Costa', 'admin@outra.com', 'admin', null));
  t('profile_pins').push({ user_id: U.e1, pin_hash: await hashSecret('1234'), failed_attempts: 0, locked_until: null },
                         { user_id: U.e2, pin_hash: await hashSecret('5678'), failed_attempts: 0, locked_until: null });

  const M = id(), Tt = id();
  t('shifts').push({ id: M, company_id: C, code: 'M', name: 'Manhã', start_time: '06:00', end_time: '12:00', sort: 1, active: true },
                   { id: Tt, company_id: C, code: 'T', name: 'Tarde', start_time: '12:00', end_time: '18:00', sort: 2, active: true },
                   { id: id(), company_id: C2, code: 'M', name: 'Manhã', start_time: '07:00', end_time: '13:00', sort: 1, active: true });

  const R1 = id(), R2 = id();
  const tok = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, '0')).join('');
  t('rooms').push(
    { id: R1, company_id: C, name: 'Recepção', responsible_name: 'Carla Souza', responsible_id: null, qr_token: tok(), qr_enabled: true, sort: 1, active: true, created_at: now.toISOString() },
    { id: R2, company_id: C, name: 'Banheiro Social — 1º andar', responsible_name: 'Marcos Oliveira', responsible_id: null, qr_token: tok(), qr_enabled: true, sort: 2, active: true, created_at: now.toISOString() },
    { id: id(), company_id: C2, name: 'Sala Reservada (outra empresa)', responsible_name: 'Paula', responsible_id: null, qr_token: tok(), qr_enabled: true, sort: 1, active: true, created_at: now.toISOString() });

  const since = parseDate(addDays(today, -7)).toISOString(); // início do uso (1 semana de dados)
  tables.companies[0].created_at = since;
  const it = (room, sort, description, frequency, shifts, extra = {}) => ({ id: id(), company_id: C, room_id: room, description, frequency,
    weekday: null, month_day: null, shift_ids: shifts, critical: false, sort, active: true, created_at: since, ...extra });
  t('items').push(
    it(R1, 1, 'Varrer e passar pano úmido no piso', 'daily', [M, Tt]),
    it(R1, 2, 'Limpar balcão, mesas e cadeiras', 'daily', [M, Tt]),
    it(R1, 3, 'Esvaziar lixeiras e trocar sacos', 'daily', [M, Tt]),
    it(R1, 4, 'Limpar vidros e portas de vidro', 'weekly', [M], { weekday: 5 }),
    it(R1, 5, 'Limpar luminárias, forro e saídas de ar', 'monthly', [Tt], { month_day: 15 }),
    it(R2, 1, 'Higienizar vasos sanitários e mictórios', 'daily', [M, Tt], { critical: true }),
    it(R2, 2, 'Repor papel higiênico, papel toalha e sabonete', 'daily', [M, Tt]),
    it(R2, 3, 'Limpar pias, espelhos e bancadas', 'daily', [M, Tt]),
    it(R2, 4, 'Lavar paredes e divisórias', 'weekly', [Tt], { weekday: 3 }),
    it(R2, 5, 'Desinfecção geral com produto clorado', 'weekly', [M], { weekday: 1, critical: true }));

  const y = now.getFullYear();
  t('holidays').push({ id: id(), company_id: C, date: `${y}-12-25`, name: 'Natal' }, { id: id(), company_id: C, date: `${y + 1}-01-01`, name: 'Confraternização Universal' },
                     { id: id(), company_id: C, date: `${y}-01-01`, name: 'Confraternização Universal' });

  // fotos de exemplo
  const photoBlob = async (label, color) => canvasBlob((g, w, h) => {
    g.fillStyle = color; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,.85)'; g.fillRect(20, h - 110, w - 40, 90);
    g.fillStyle = '#1b1f24'; g.font = 'bold 26px sans-serif'; g.fillText('Foto de exemplo', 40, h - 70);
    g.font = '20px sans-serif'; g.fillText(label, 40, h - 38);
  }, 640, 480);
  const files = [];

  // uma semana de marcações (7 dias anteriores a hoje)
  const company = tables.companies[0]; const hol = t('holidays');
  const rand = rng(20261216);
  const fromDay = addDays(today, -7);
  const notes = { not_done: ['Falta de produto de limpeza', 'Sala ocupada durante o turno', 'Equipamento com defeito'], na: ['Sala interditada para reforma'] };
  for (let dk = fromDay; dk < today; dk = addDays(dk, 1)) {
    for (const s of [t('shifts')[0], t('shifts')[1]]) {
      for (const room of [R1, R2]) {
        const execId = room === R1 ? U.e1 : U.e2, execName = room === R1 ? 'Maria Silva' : 'João Santos';
        const due = t('items').filter((i) => i.room_id === room && itemIsDue(i, s.id, dk, company, hol));
        if (!due.length) continue;
        let minute = 20;
        for (const i of due) {
          const r = rand();
          if (r < 0.05) continue; // ficou sem marcação -> pendência
          const status = r < 0.11 ? 'not_done' : r < 0.14 ? 'na' : 'done';
          const [hh] = s.start_time.split(':').map(Number);
          const at = parseDate(dk); at.setHours(hh + 1, minute); minute += 7;
          let photo = null;
          if (i.critical && status === 'done' || status === 'not_done') {
            photo = `${C}/${dk}/${uuid()}.jpg`;
            files.push([photo, await photoBlob(`${i.description.slice(0, 38)} — ${dk.split('-').reverse().join('/')}`, status === 'done' ? '#5c8fbf' : '#b5654f')]);
          }
          const mark = { id: id(), company_id: C, room_id: room, item_id: i.id, date: dk, shift_id: s.id, status,
            note: status === 'done' ? null : notes[status][Math.floor(rand() * notes[status].length)], photo_path: photo,
            marked_by: execId, marked_by_name: execName, marked_at: at.toISOString(), received_at: at.toISOString(), device_id: 'demo-seed', after_close: false };
          t('marks').push(mark);
          t('mark_history').push({ id: t('mark_history').length + 1, client_id: mark.id, ...Object.fromEntries(Object.entries(mark).filter(([k]) => !['id', 'after_close'].includes(k))), outcome: 'applied' });
        }
        // fechamento do turno
        state = { tables }; me = { id: execId };
        const cl = doCloseShift(room, dk, s.id, execId, execName, false);
        const closedAt = parseDate(dk); closedAt.setHours(Number(s.end_time.slice(0, 2)) - 1, 50); cl.closed_at = closedAt.toISOString();
      }
    }
  }
  me = null;
  // notificações antigas já lidas, exceto as 2 mais recentes
  const notif = t('notifications').sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const byUser = {};
  for (const n of notif) { byUser[n.user_id] = (byUser[n.user_id] || 0) + 1; if (byUser[n.user_id] > 2) n.read_at = now.toISOString(); }

  // assinatura: Recepção assinada na semana anterior; Banheiro sem assinatura (fica destacado)
  const prevWeek = addDays(weekStart(today), -7);
  const sig = canvasDataUrl((g, w, h) => {
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.strokeStyle = '#1b2a4a'; g.lineWidth = 3; g.lineCap = 'round'; g.beginPath();
    g.moveTo(20, 70); g.bezierCurveTo(60, 10, 80, 110, 120, 50); g.bezierCurveTo(150, 15, 170, 95, 210, 60); g.bezierCurveTo(240, 40, 270, 80, 330, 45); g.stroke();
  }, 360, 120);
  const signedAt = parseDate(addDays(prevWeek, 7)); signedAt.setHours(8, 40);
  t('week_signatures').push({ id: id(), company_id: C, room_id: R1, week_start: prevWeek, signer_id: U.leader, signer_name: 'Roberto Lima',
    signed_at: signedAt.toISOString(), signature_png: sig, note: null });

  for (const [p, b] of files) await idbOp('files', 'readwrite', (s) => s.put(b, 'photos/' + p));
  return { tables, seededAt: today };
}
