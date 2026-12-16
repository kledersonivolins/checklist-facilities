// Cadastro de salas/áreas + QR code
import * as api from '../api.js';
import { CONFIG } from '../config.js';
import { $, $$, html, raw, esc, toast, modal, formData, loadScript } from '../util.js';
import { pageHead } from './common.js';

export async function render(el, ctx) {
  const { me, nav } = ctx;
  if (me.profile.role !== 'admin') return nav('/home');
  const [rooms, items, users] = await Promise.all([api.select('rooms', { order: ['sort', true] }), api.select('items'), api.select('profiles', { order: ['full_name', true] })]);
  el.innerHTML = html`
    ${pageHead('Salas e áreas', 'Desative em vez de apagar: o histórico é preservado.', '<button class="btn btn-primary" id="new">+ Nova sala</button>')}
    <div class="table-wrap card"><table class="table">
      <thead><tr><th>Ordem</th><th>Sala</th><th>Responsável</th><th>Itens</th><th>QR</th><th>Situação</th><th></th></tr></thead>
      <tbody>${rooms.map((r) => raw(html`<tr class="${r.active ? '' : 'inactive'}">
        <td>${r.sort}</td><td><b>${r.name}</b></td><td>${r.responsible_name || '—'}</td>
        <td><a href="#/admin/items?room=${r.id}">${items.filter((i) => i.room_id === r.id && i.active).length} ativo(s) — editar</a></td>
        <td>${r.qr_enabled ? raw(`<button class="btn btn-sm" data-qr="${r.id}">Ver QR</button>`) : 'Desligado'}</td>
        <td>${r.active ? raw('<span class="badge badge-ok">Ativa</span>') : raw('<span class="badge">Inativa</span>')}</td>
        <td class="row"><button class="btn btn-sm" data-edit="${r.id}">Editar</button>
          <button class="btn btn-sm btn-ghost" data-toggle="${r.id}">${r.active ? 'Desativar' : 'Ativar'}</button></td></tr>`))}</tbody>
    </table></div>
    ${rooms.length ? '' : raw('<p class="muted">Cadastre a primeira sala para começar.</p>')}`;

  const edit = (r = {}) => {
    const body = html`<form class="stack" id="rf">
      <label>Nome da sala/área<input name="name" required value="${r.name || ''}" maxlength="80"></label>
      <label>Nome do responsável pela sala<input name="responsible_name" value="${r.responsible_name || ''}" maxlength="80"></label>
      <label>Ou vincular a um funcionário<select name="responsible_id"><option value="">—</option>${raw(users.filter((u) => u.active).map((u) => html`<option value="${u.id}" ${u.id === r.responsible_id ? 'selected' : ''}>${u.full_name}</option>`).join(''))}</select></label>
      <label>Ordem<input name="sort" type="number" value="${r.sort ?? rooms.length + 1}"></label>
      <label class="check"><input type="checkbox" name="qr_enabled" ${r.qr_enabled !== false ? 'checked' : ''}> Permitir abrir o checklist pelo QR code</label></form>`;
    const m = modal({ title: r.id ? 'Editar sala' : 'Nova sala', body, actions: [{ label: 'Cancelar', cls: 'btn-ghost' }, { label: 'Salvar', cls: 'btn-primary', onClick: async (b) => {
      const f = $('#rf', b); if (!f.reportValidity()) return false;
      const d = formData(f);
      const u = users.find((x) => x.id === d.responsible_id);
      const row = { name: d.name.trim(), responsible_name: d.responsible_name.trim() || u?.full_name || null, responsible_id: d.responsible_id || null, sort: Number(d.sort) || 0, qr_enabled: d.qr_enabled };
      if (r.id) await api.update('rooms', r.id, row); else await api.insert('rooms', { ...row, company_id: me.company.id });
      toast('Sala salva.', 'success'); render(el, ctx);
    } }] });
    $('select[name=responsible_id]', m.body).onchange = (e) => { const u = users.find((x) => x.id === e.target.value); if (u) $('input[name=responsible_name]', m.body).value = u.full_name; };
  };
  $('#new', el).onclick = () => edit();
  for (const b of $$('[data-edit]', el)) b.onclick = () => edit(rooms.find((r) => r.id === b.dataset.edit));
  for (const b of $$('[data-toggle]', el)) b.onclick = async () => {
    const r = rooms.find((x) => x.id === b.dataset.toggle);
    try { await api.update('rooms', r.id, { active: !r.active }); render(el, ctx); } catch (e) { toast(e.message, 'error'); }
  };
  for (const b of $$('[data-qr]', el)) b.onclick = () => showQr(rooms.find((r) => r.id === b.dataset.qr), me.company);
}

export async function showQr(room, company) {
  await loadScript('js/vendor/qrcode.js');
  const baseUrl = (CONFIG.publicAppUrl || (location.protocol.startsWith('http') && !window.Capacitor?.isNativePlatform?.() ? location.origin + location.pathname : '')).replace(/index\.html$/, '');
  const text = baseUrl ? `${baseUrl}#/qr/${room.qr_token}` : room.qr_token;
  const qr = window.qrcode(0, 'M'); qr.addData(text); qr.make();
  const svg = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  modal({ title: `QR code — ${room.name}`, body: html`<div class="qr-print" id="qrp">
      <p class="qr-company">${company.name}</p><div class="qr-svg">${raw(svg)}</div><p class="qr-room">${room.name}</p>
      <p class="small">Leia com o app para abrir o checklist desta sala.</p><p class="small muted">Código: ${room.qr_token}</p></div>`,
    actions: [{ label: 'Fechar', cls: 'btn-ghost' }, { label: 'Imprimir', cls: 'btn-primary', onClick: () => {
      const w = window.open('', '_blank');
      if (!w) { toast('Permita pop-ups para imprimir.', 'error'); return false; }
      w.document.write(`<html><head><title>QR ${esc(room.name)}</title><style>body{font-family:sans-serif;text-align:center;padding:30px}.qr-svg svg{width:320px;height:320px}.qr-room{font-size:26px;font-weight:bold}</style></head><body>${$('#qrp').innerHTML}</body></html>`);
      w.document.close(); w.focus(); w.print(); return false;
    } }] });
}
