// Inicialização, roteamento por hash, layout (cabeçalho/menu), tema da empresa,
// notificações e lembretes. JavaScript puro, sem framework.
import { CONFIG, MODE } from './config.js';
import * as api from './api.js';
import { $, esc, html, raw, toast, errMsg, contrastText, mix, nowTime, dateKey } from './util.js';

const routes = {
  login: () => import('./views/login.js'),
  signup: () => import('./views/login.js'),
  consent: () => import('./views/consent.js'),
  'no-company': () => import('./views/consent.js'),
  home: () => import('./views/home.js'),
  room: () => import('./views/checklist.js'),
  qr: () => import('./views/checklist.js'),
  scan: () => import('./views/scan.js'),
  grid: () => import('./views/grid.js'),
  pendencies: () => import('./views/pendencies.js'),
  reports: () => import('./views/reports.js'),
  notifications: () => import('./views/notifications.js'),
  sync: () => import('./views/sync.js'),
  profile: () => import('./views/sync.js'),
  'admin/rooms': () => import('./views/admin-rooms.js'),
  'admin/items': () => import('./views/admin-items.js'),
  'admin/shifts': () => import('./views/admin-misc.js'),
  'admin/users': () => import('./views/admin-users.js'),
  'admin/company': () => import('./views/admin-misc.js'),
  platform: () => import('./views/platform.js'),
};
const PUBLIC = new Set(['login', 'signup']);

export function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, qs] = h.split('?');
  const parts = path.split('/').filter(Boolean);
  let name = parts[0] || 'home', arg = parts[1];
  if (name === 'admin' || name === 'platform') { name = parts[1] ? `${parts[0]}/${parts[1]}` : parts[0]; arg = parts[2]; }
  if (name === 'admin') name = 'admin/rooms';
  return { name, arg, query: Object.fromEntries(new URLSearchParams(qs || '')) };
}
export const nav = (path) => { if (location.hash === '#' + path) render(); else location.hash = path; };

function applyTheme(company) {
  const r = document.documentElement.style;
  const p = company?.primary_color || '#1d5fa8', a = company?.accent_color || '#2e9d6a';
  r.setProperty('--primary', p); r.setProperty('--primary-ink', contrastText(p)); r.setProperty('--primary-soft', mix(p, 0.88));
  r.setProperty('--accent', a); r.setProperty('--accent-ink', contrastText(a)); r.setProperty('--accent-soft', mix(a, 0.85));
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', p);
  document.title = company ? `${company.name} · ${CONFIG.appName}` : CONFIG.appName;
}

function navItems(me) {
  if (me.isPlatformAdmin && !me.profile) return [['platform', '⚙', 'Plataforma']];
  const role = me.profile.role;
  const items = [['home', '⌂', 'Início']];
  if (role === 'executor') items.push(['scan', '▣', 'Ler QR'], ['sync', '⟳', 'Sincronização']);
  else items.push(['grid', '▦', 'Grade mensal'], ['pendencies', '!', 'Pendências'], ['reports', '%', 'Relatórios']);
  if (role !== 'executor') items.push(['scan', '▣', 'Ler QR']);
  if (role === 'admin') items.push(['admin/rooms', '⌗', 'Salas e itens'], ['admin/users', '☺', 'Funcionários'], ['admin/shifts', '◷', 'Turnos'], ['admin/company', '✎', 'Empresa e plano']);
  if (me.isPlatformAdmin) items.push(['platform', '⚙', 'Plataforma']);
  if (role !== 'executor') items.push(['sync', '⟳', 'Sincronização']);
  return items;
}

function shell(me, current) {
  const c = me.company;
  const logo = c?.logo_url ? html`<img src="${c.logo_url}" alt="Logo ${c.name}" class="brand-logo">`
    : html`<span class="brand-initials" aria-hidden="true">${(c?.name || CONFIG.appName).split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span>`;
  const items = navItems(me);
  const mobile = items.slice(0, 4);
  return html`
  <header class="topbar">
    <a class="brand" href="#/home">${raw(logo)}<span class="brand-name">${c?.name || CONFIG.appName}</span></a>
    <div class="top-actions">
      <a href="#/sync" id="sync-badge" class="sync-badge" title="Sincronização"></a>
      ${me.profile && me.profile.role !== 'executor' ? raw(`<a href="#/notifications" class="icon-btn bell" aria-label="Notificações">🔔<span id="bell-count" class="count" hidden></span></a>`) : ''}
      <a href="#/profile" class="user-chip" title="Meu perfil"><span>${(me.profile?.full_name || me.user.email || '').split(' ')[0]}</span></a>
    </div>
  </header>
  ${MODE === 'demo' ? raw('<div class="demo-banner">Modo demonstração — dados de exemplo salvos apenas neste aparelho.</div>') : ''}
  <div class="layout">
    <nav class="sidenav" aria-label="Menu">
      ${items.map(([r, i, l]) => raw(`<a href="#/${r}" class="${current === r || current.startsWith(r + '/') ? 'active' : ''}"><span class="ni">${i}</span>${esc(l)}</a>`))}
    </nav>
    <main id="view" tabindex="-1"></main>
  </div>
  <nav class="bottomnav" aria-label="Menu principal">
    ${mobile.map(([r, i, l]) => raw(`<a href="#/${r}" class="${current === r ? 'active' : ''}"><span class="ni">${i}</span><span>${esc(l.split(' ')[0])}</span></a>`))}
    <a href="#/profile" class="${current === 'profile' ? 'active' : ''}"><span class="ni">☰</span><span>Mais</span></a>
  </nav>`;
}

export function updateSyncBadge() {
  const el = $('#sync-badge'); if (!el) return;
  const s = api.state;
  el.className = 'sync-badge ' + (!s.online ? 'off' : s.pending ? 'pending' : s.rejected.length ? 'error' : 'ok');
  el.textContent = !s.online ? `Offline${s.pending ? ' · ' + s.pending : ''}` : s.syncing ? 'Sincronizando…' : s.pending ? `${s.pending} a enviar` : s.rejected.length ? `${s.rejected.length} recusada(s)` : 'Online';
}

let renderSeq = 0;
export async function render() {
  const seq = ++renderSeq;
  const { name, arg, query } = parseHash();
  const app = $('#app');
  let me = api.state.me;
  if (!PUBLIC.has(name)) {
    if (!me) me = await api.loadMe().catch((e) => { toast(errMsg(e), 'error'); return null; });
    if (!me) { if (name === 'qr' && arg) sessionStorage.setItem('cf-after-login', location.hash); return nav('/login'); }
    if (!me.profile && !me.isPlatformAdmin && name !== 'no-company') return nav('/no-company');
    if (me.profile && name !== 'consent' && !(await hasConsent(me))) return nav('/consent');
  }
  if (seq !== renderSeq) return;
  applyTheme(me?.company);
  const loader = routes[name] || routes.home;
  const mod = await loader();
  if (seq !== renderSeq) return;
  const bare = PUBLIC.has(name) || name === 'consent' || name === 'no-company';
  if (bare) { app.innerHTML = '<main id="view" class="bare"></main>'; }
  else { app.innerHTML = shell(me, name); updateSyncBadge(); updateBell(); }
  const view = $('#view');
  view.innerHTML = '<div class="loading">Carregando…</div>';
  try { await mod.render(view, { name, arg, query, me, nav, rerender: render }); }
  catch (e) { console.error(e); view.innerHTML = html`<div class="card error-card"><h2>Não foi possível carregar</h2><p>${errMsg(e)}</p></div>`; }
  if (!bare) view.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

async function hasConsent(me) {
  const key = `cf-consent:${me.user.id}:${CONFIG.termsVersion}:${CONFIG.privacyVersion}`;
  if (localStorage.getItem(key)) return true;
  const rows = await api.select('consents', { eq: { user_id: me.user.id, terms_version: CONFIG.termsVersion, privacy_version: CONFIG.privacyVersion } });
  if (rows.length) { localStorage.setItem(key, '1'); return true; }
  return !api.state.online && !!localStorage.getItem(`cf-consent-any:${me.user.id}`);
}

// ---------------- notificações ----------------
let lastUnread = null;
async function updateBell() {
  const me = api.state.me;
  if (!me?.profile || me.profile.role === 'executor') return;
  const rows = await api.select('notifications', { eq: { user_id: me.user.id }, is: { read_at: null }, order: ['created_at', false] }).catch(() => []);
  const el = $('#bell-count');
  if (el) { el.hidden = !rows.length; el.textContent = rows.length > 9 ? '9+' : rows.length; }
  if (lastUnread !== null && rows.length > lastUnread) for (const n of rows.slice(0, rows.length - lastUnread)) showSystemNotification(n.title, n.body);
  lastUnread = rows.length;
}
export { updateBell };

// Plugin nativo (só no APK): notificações locais
function localNotifications() {
  if (!window.Capacitor?.isNativePlatform?.()) return null;
  return window.Capacitor.Plugins?.LocalNotifications || window.capacitorExports?.registerPlugin?.('LocalNotifications') || null;
}

export async function showSystemNotification(title, body) {
  const LN = localNotifications();
  if (LN) { try { await LN.schedule({ notifications: [{ id: Math.floor(Math.random() * 1e9), title, body }] }); return; } catch {} }
  if ('Notification' in window && Notification.permission === 'granted') {
    try { const reg = await navigator.serviceWorker?.getRegistration(); if (reg) reg.showNotification(title, { body, icon: 'img/icon-192.png' }); else new Notification(title, { body }); } catch {}
  } else toast(`${title}: ${body}`, 'info', 6000);
}

// Lembrete opcional do executor no início do turno
async function scheduleShiftReminders() {
  const me = api.state.me;
  const LN = localNotifications();
  if (!me?.profile) return;
  const shifts = await api.select('shifts', { eq: { active: true }, order: ['sort', true] }).catch(() => []);
  if (LN) {
    try {
      await LN.cancel({ notifications: shifts.map((_, i) => ({ id: 7000 + i })) });
      if (!me.profile.notify_shift_start) return;
      const perm = await LN.requestPermissions();
      if (perm.display !== 'granted') return;
      await LN.schedule({ notifications: shifts.map((s, i) => {
        const [hour, minute] = s.start_time.split(':').map(Number);
        return { id: 7000 + i, title: `Início do turno: ${s.name}`, body: 'Abra o checklist da sua sala.', schedule: { on: { hour, minute }, repeats: true, allowWhileIdle: true } };
      }) });
    } catch (e) { console.warn('Lembretes', e); }
    return;
  }
  // Web: funciona enquanto o app estiver aberto
  clearInterval(window.__cfReminder);
  if (!me.profile.notify_shift_start) return;
  window.__cfReminder = setInterval(() => {
    const t = nowTime();
    for (const s of shifts) {
      const k = `cf-reminded:${dateKey()}:${s.id}`;
      if (t === s.start_time.slice(0, 5) && !localStorage.getItem(k)) { localStorage.setItem(k, '1'); showSystemNotification(`Início do turno: ${s.name}`, 'Abra o checklist da sua sala.'); }
    }
  }, 30000);
}
export { scheduleShiftReminders };

// ---------------- boot ----------------
async function boot() {
  document.documentElement.dataset.mode = MODE;
  try { await api.initApi(); }
  catch (e) { $('#app').innerHTML = html`<div class="card error-card"><h2>Erro ao iniciar</h2><p>${errMsg(e)}</p></div>`; return; }
  api.onChange(() => updateSyncBadge());
  let wasOffline = !api.state.online;
  api.onChange((s) => { if (wasOffline && s.online) toast('Conexão restabelecida. Sincronizando…', 'success'); wasOffline = !s.online; });
  window.addEventListener('hashchange', render);
  await render();
  if (api.state.me) { api.sync(); scheduleShiftReminders(); }
  setInterval(updateBell, 60000);
  if ('serviceWorker' in navigator && !window.Capacitor?.isNativePlatform?.() && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
boot();
