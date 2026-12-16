// Utilitários de DOM, datas e UI (sem framework).
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// Template tag que escapa interpolações (use raw() para HTML confiável)
export function html(strings, ...vals) {
  return strings.reduce((out, s, i) => {
    if (i === 0) return s;
    const v = vals[i - 1];
    const str = v && v.__raw ? v.s : Array.isArray(v) ? v.map((x) => (x && x.__raw ? x.s : esc(x))).join('') : esc(v);
    return out + str + s;
  }, '');
}
export const raw = (s) => ({ __raw: true, s: String(s ?? '') });

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// ---------- datas (sempre no fuso do aparelho) ----------
export const pad = (n) => String(n).padStart(2, '0');
export const dateKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseDate = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (k, n) => { const d = parseDate(k); d.setDate(d.getDate() + n); return dateKey(d); };
export const weekStart = (k) => { const d = parseDate(k); const dow = (d.getDay() + 6) % 7; d.setDate(d.getDate() - dow); return dateKey(d); };
export const daysInMonth = (y, m) => new Date(y, m, 0).getDate(); // m = 1..12
export const fmtDate = (k) => { if (!k) return ''; const [y, m, d] = k.slice(0, 10).split('-'); return `${d}/${m}/${y}`; };
export const fmtDateTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
export const WD_SHORT = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
export const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
export const nowTime = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

export const STATUS_LABEL = { done: 'Feito', not_done: 'Não feito', na: 'Não aplicável' };
export const FREQ_LABEL = { daily: 'Diária', weekly: 'Semanal', monthly: 'Mensal' };
export const ROLE_LABEL = { admin: 'Administrador', leader: 'Líder / supervisor', executor: 'Executor' };

export function slugify(s) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}
export function fmtMoney(cents, currency = 'BRL') {
  if (cents == null) return 'A definir';
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency });
}

// ---------- UI ----------
export function toast(msg, type = 'info', ms = 3500) {
  let box = $('#toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('aria-live', 'polite'); document.body.append(box); }
  const t = document.createElement('div');
  t.className = `toast toast-${type}`;
  t.textContent = msg;
  box.append(t);
  setTimeout(() => t.remove(), ms);
}

export function modal({ title, body, actions = [], wide = false, onClose }) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `<div class="modal ${wide ? 'modal-wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <header class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" data-close aria-label="Fechar">✕</button></header>
      <div class="modal-body"></div>
      <footer class="modal-foot"></footer></div>`;
  const bodyEl = $('.modal-body', wrap);
  if (typeof body === 'string') bodyEl.innerHTML = body; else if (body) bodyEl.append(body);
  const foot = $('.modal-foot', wrap);
  const close = (v) => { wrap.remove(); onClose && onClose(v); };
  for (const a of actions) {
    const b = document.createElement('button');
    b.className = `btn ${a.cls || ''}`; b.textContent = a.label; b.type = 'button';
    b.onclick = async () => {
      if (a.onClick) {
        b.disabled = true;
        try { const r = await a.onClick(bodyEl, b); if (r !== false) close(r); }
        catch (e) { toast(errMsg(e), 'error'); }
        finally { b.disabled = false; }
      } else close();
    };
    foot.append(b);
  }
  if (!actions.length) foot.remove();
  $('[data-close]', wrap).onclick = () => close();
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  document.body.append(wrap);
  const first = $('input,select,textarea', bodyEl); if (first) setTimeout(() => first.focus(), 30);
  return { el: wrap, body: bodyEl, close };
}

export function confirmDialog(message, okLabel = 'Confirmar') {
  return new Promise((resolve) => {
    modal({ title: 'Confirmação', body: `<p>${esc(message)}</p>`,
      actions: [{ label: 'Cancelar', cls: 'btn-ghost', onClick: () => resolve(false) },
                { label: okLabel, cls: 'btn-primary', onClick: () => resolve(true) }],
      onClose: (v) => { if (v === undefined) resolve(false); } });
  });
}

export function errMsg(e) {
  if (!e) return 'Erro desconhecido';
  if (e.name === 'NetworkError' || e.offline) return 'Sem conexão com o servidor.';
  return e.message || String(e);
}

export function formData(form) {
  const o = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') {
      if (el.dataset.multi) { (o[el.name] ||= []); if (el.checked) o[el.name].push(el.value); }
      else o[el.name] = el.checked;
    } else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; }
    else o[el.name] = el.value;
  }
  return o;
}

// Carrega script de terceiros (vendorizado) só quando necessário
const loaded = {};
export function loadScript(src) {
  return (loaded[src] ||= new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Falha ao carregar ' + src));
    document.head.append(s);
  }));
}

export function contrastText(hex) {
  const n = parseInt(hex.slice(1), 16); const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const L = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return L > 0.6 ? '#1b1f24' : '#ffffff';
}
export function mix(hex, white = 0.85) {
  const n = parseInt(hex.slice(1), 16); const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    .map((v) => Math.round(v + (255 - v) * white));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}

export function download(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
