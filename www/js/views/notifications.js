import * as api from '../api.js';
import { $, $$, html, raw, fmtDateTime, toast } from '../util.js';
import { pageHead } from './common.js';

export async function render(el, { me, nav }) {
  const rows = await api.select('notifications', { eq: { user_id: me.user.id }, order: ['created_at', false], limit: 100 });
  const perm = 'Notification' in window ? Notification.permission : 'unsupported';
  el.innerHTML = html`
    ${pageHead('Notificações', 'Avisos de turnos fechados com itens pendentes.', rows.some((r) => !r.read_at) ? '<button class="btn" id="all">Marcar todas como lidas</button>' : '')}
    ${perm === 'default' && !window.Capacitor?.isNativePlatform?.() ? raw('<div class="notice">Quer receber avisos no sistema do aparelho enquanto o app estiver aberto? <button class="btn btn-sm" id="perm">Permitir notificações</button></div>') : ''}
    <ul class="notif-list">${rows.map((n) => raw(html`<li class="card ${n.read_at ? '' : 'unread'}">
      <div><b>${n.title}</b><p>${n.body}</p><small class="muted">${fmtDateTime(n.created_at)}</small></div>
      <div class="row">${n.data?.room_id ? raw(`<a class="btn btn-sm" href="#/grid?room=${n.data.room_id}&month=${(n.data.date || '').slice(0, 7)}">Ver grade</a> <a class="btn btn-sm" href="#/pendencies">Pendências</a>`) : ''}
      ${n.read_at ? '' : raw(`<button class="btn btn-sm btn-ghost" data-read="${n.id}">Lida</button>`)}</div></li>`))}</ul>
    ${rows.length ? '' : raw('<p class="muted">Sem notificações.</p>')}`;
  const markRead = async (ids) => { for (const id of ids) await api.update('notifications', id, { read_at: new Date().toISOString() }); (await import('../app.js')).updateBell(); render(el, { me, nav }); };
  for (const b of $$('[data-read]', el)) b.onclick = () => markRead([b.dataset.read]).catch((e) => toast(e.message, 'error'));
  const all = $('#all', el); if (all) all.onclick = () => markRead(rows.filter((r) => !r.read_at).map((r) => r.id)).catch((e) => toast(e.message, 'error'));
  const p = $('#perm', el); if (p) p.onclick = async () => { await Notification.requestPermission(); render(el, { me, nav }); };
}
