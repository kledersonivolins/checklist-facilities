// Backend real: Supabase (Postgres + Auth + Storage + Edge Functions).
// Todas as regras de acesso são garantidas no banco (RLS + RPC); o app só chama a API.
import { CONFIG } from '../config.js';

class NetworkError extends Error { constructor(m) { super(m || 'Sem conexão com o servidor.'); this.name = 'NetworkError'; this.offline = true; } }
const isNet = (e) => !navigator.onLine || /Failed to fetch|NetworkError|Load failed|network|fetch failed|ERR_INTERNET/i.test(e?.message || '');
function raise(error) {
  if (!error) return;
  if (isNet(error)) throw new NetworkError();
  const e = new Error(error.message || 'Erro no servidor'); e.code = error.code; throw e;
}
let sb;
const signedUrls = new Map();

export const supabaseBackend = {
  mode: 'supabase',
  NetworkError,
  async init() {
    sb = window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, storage: window.localStorage },
    });
  },
  async getSession() {
    const { data } = await sb.auth.getSession();
    const s = data?.session; return s ? { userId: s.user.id, email: s.user.email } : null;
  },
  async signInPassword(email, password) {
    try {
      const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw new Error(error.message === 'Invalid login credentials' ? 'E-mail ou senha incorretos.' : error.message);
    } catch (e) { if (isNet(e)) throw new NetworkError(); throw e; }
  },
  async signInPin(company, code, pin) {
    let res;
    try {
      res = await fetch(`${CONFIG.supabaseUrl}/functions/v1/pin-login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseAnonKey },
        body: JSON.stringify({ company, code, pin }),
      });
    } catch { throw new NetworkError(); }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || 'Falha no login por PIN.');
    const { error } = await sb.auth.verifyOtp({ token_hash: body.token_hash, type: 'email' });
    raise(error);
  },
  async signUpCompany({ companyName, slug, fullName, email, password }) {
    const { data, error } = await sb.auth.signUp({
      email: email.trim(), password,
      options: { data: { pending_company: { companyName, slug, fullName } } },
    });
    raise(error);
    if (!data.session) return { needsConfirm: true }; // confirmação de e-mail ativada: empresa é criada no 1º login
    await this.createCompanyForMe({ companyName, slug, fullName });
    return { needsConfirm: false };
  },
  async createCompanyForMe({ companyName, slug, fullName }) {
    const { error } = await sb.rpc('create_company', { p_name: companyName, p_slug: slug, p_full_name: fullName });
    raise(error);
  },
  async signOut() { await sb.auth.signOut(); },

  async me() {
    const { data: u, error: e0 } = await sb.auth.getUser();
    if (e0) { if (isNet(e0)) throw new NetworkError(); return null; }
    if (!u?.user) return null;
    const uid = u.user.id;
    const [{ data: profile, error: e1 }, { data: pa }] = await Promise.all([
      sb.from('profiles').select('*').eq('id', uid).maybeSingle(),
      sb.from('platform_admins').select('user_id').eq('user_id', uid).maybeSingle(),
    ]);
    raise(e1);
    let company = null, plan = null;
    if (profile) {
      const { data: c, error } = await sb.from('companies').select('*').eq('id', profile.company_id).single(); raise(error);
      company = c;
      if (c.plan_id) { const { data: p } = await sb.from('plans').select('*').eq('id', c.plan_id).maybeSingle(); plan = p; }
    }
    return { user: { id: uid, email: u.user.email, pendingCompany: u.user.user_metadata?.pending_company }, profile, company, plan, isPlatformAdmin: !!pa };
  },

  async select(table, q = {}) {
    let qb = sb.from(table).select(q.select || '*');
    for (const [k, v] of Object.entries(q.eq || {})) qb = qb.eq(k, v);
    for (const [k, v] of Object.entries(q.in || {})) qb = qb.in(k, v);
    for (const [k, v] of Object.entries(q.gte || {})) qb = qb.gte(k, v);
    for (const [k, v] of Object.entries(q.lte || {})) qb = qb.lte(k, v);
    for (const [k, v] of Object.entries(q.is || {})) qb = qb.is(k, v);
    if (q.order) qb = qb.order(q.order[0], { ascending: q.order[1] !== false });
    if (q.limit) qb = qb.limit(q.limit);
    try { const { data, error } = await qb; raise(error); return data; }
    catch (e) { if (isNet(e)) throw new NetworkError(); throw e; }
  },
  async insert(table, row) {
    try { const { data, error } = await sb.from(table).insert(row).select().single(); raise(error); return data; }
    catch (e) { if (isNet(e)) throw new NetworkError(); throw e; }
  },
  async update(table, id, patch) {
    try { const { data, error } = await sb.from(table).update(patch).eq('id', id).select().single(); raise(error); return data; }
    catch (e) { if (isNet(e)) throw new NetworkError(); throw e; }
  },
  async remove(table, id) {
    try { const { error } = await sb.from(table).delete().eq('id', id); raise(error); }
    catch (e) { if (isNet(e)) throw new NetworkError(); throw e; }
  },
  async rpc(name, args) {
    try { const { data, error } = await sb.rpc(name, args || {}); raise(error); return data; }
    catch (e) { if (isNet(e)) throw new NetworkError(); throw e; }
  },
  async uploadPhoto(path, blob) {
    try {
      const { error } = await sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
      if (error && !/exists|Duplicate/i.test(error.message)) raise(error);
      return path;
    } catch (e) { if (isNet(e)) throw new NetworkError(); throw e; }
  },
  async photoUrl(path) {
    const hit = signedUrls.get(path);
    if (hit && hit.exp > Date.now()) return hit.url;
    const { data, error } = await sb.storage.from('photos').createSignedUrl(path, 3600);
    if (error) return null;
    signedUrls.set(path, { url: data.signedUrl, exp: Date.now() + 3500e3 });
    return data.signedUrl;
  },
  async uploadLogo(companyId, blob) {
    const path = `${companyId}/logo-${Date.now()}.${blob.type === 'image/png' ? 'png' : 'jpg'}`;
    const { error } = await sb.storage.from('branding').upload(path, blob, { contentType: blob.type, upsert: true });
    raise(error);
    return sb.storage.from('branding').getPublicUrl(path).data.publicUrl;
  },
  async adminUsers(action, body) {
    const { data: s } = await sb.auth.getSession();
    let res;
    try {
      res = await fetch(`${CONFIG.supabaseUrl}/functions/v1/admin-users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseAnonKey, Authorization: `Bearer ${s?.session?.access_token}` },
        body: JSON.stringify({ action, ...body }),
      });
    } catch { throw new NetworkError(); }
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || 'Falha na operação');
    return out;
  },
};
