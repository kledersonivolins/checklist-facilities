// Cadastro de itens do checklist por sala
import * as api from '../api.js';
import { $, $$, html, raw, toast, modal, formData, WEEKDAYS } from '../util.js';
import { pageHead, freqText } from './common.js';

export async function render(el, ctx) {
  const { me, nav, query } = ctx;
  if (me.profile.role !== 'admin') return nav('/home');
  const [rooms, shifts] = await Promise.all([api.select('rooms', { order: ['sort', true] }), api.select('shifts', { order: ['sort', true] })]);
  if (!rooms.length) { el.innerHTML = '<p class="muted">Cadastre uma sala primeiro. <a href="#/admin/rooms">Ir para salas</a></p>'; return; }
  const roomId = rooms.some((r) => r.id === query.room) ? query.room : rooms[0].id;
  const items = await api.select('items', { eq: { room_id: roomId }, order: ['sort', true] });
  const sname = (ids) => shifts.filter((s) => ids.includes(s.id)).map((s) => s.name).join(' e ');
  el.innerHTML = html`
    ${pageHead('Itens do checklist', 'Defina descrição, periodicidade, turnos e ordem. Itens críticos exigem foto.', '<button class="btn btn-primary" id="new">+ Novo item</button>')}
    <div class="filters card"><label>Sala<select id="room">${raw(rooms.map((r) => html`<option value="${r.id}" ${r.id === roomId ? 'selected' : ''}>${r.name}${r.active ? '' : ' (inativa)'}</option>`).join(''))}</select></label>
      <a class="btn btn-ghost" href="#/admin/rooms">← Salas</a></div>
    <div class="table-wrap card"><table class="table">
      <thead><tr><th>Ordem</th><th>Descrição</th><th>Periodicidade</th><th>Turnos</th><th>Crítico</th><th>Situação</th><th></th></tr></thead>
      <tbody>${items.map((it, idx) => raw(html`<tr class="${it.active ? '' : 'inactive'}">
        <td class="nowrap"><button class="icon-btn" data-up="${idx}" aria-label="Subir" ${idx === 0 ? 'disabled' : ''}>▲</button><button class="icon-btn" data-down="${idx}" aria-label="Descer" ${idx === items.length - 1 ? 'disabled' : ''}>▼</button> ${it.sort}</td>
        <td>${it.description}</td><td>${freqText(it)}</td><td>${sname(it.shift_ids)}</td><td>${it.critical ? 'Sim (foto)' : 'Não'}</td>
        <td>${it.active ? raw('<span class="badge badge-ok">Ativo</span>') : raw('<span class="badge">Inativo</span>')}</td>
        <td class="row"><button class="btn btn-sm" data-edit="${it.id}">Editar</button><button class="btn btn-sm btn-ghost" data-toggle="${it.id}">${it.active ? 'Desativar' : 'Ativar'}</button></td></tr>`))}</tbody>
    </table></div>`;
  $('#room', el).onchange = (e) => nav(`/admin/items?room=${e.target.value}`);

  const edit = (it = {}) => {
    const body = document.createElement('div');
    body.innerHTML = html`<form class="stack" id="itf">
      <label>Descrição<input name="description" required maxlength="160" value="${it.description || ''}"></label>
      <label>Periodicidade<select name="frequency">${raw(['daily', 'weekly', 'monthly'].map((f) => `<option value="${f}" ${f === (it.frequency || 'daily') ? 'selected' : ''}>${{ daily: 'Diária', weekly: 'Semanal', monthly: 'Mensal' }[f]}</option>`).join(''))}</select></label>
      <label data-for="weekly">Dia da semana<select name="weekday">${raw(WEEKDAYS.map((w, i) => `<option value="${i}" ${Number(it.weekday) === i ? 'selected' : ''}>${w}</option>`).join(''))}</select></label>
      <label data-for="monthly">Dia do mês<input name="month_day" type="number" min="1" max="31" value="${it.month_day || 1}"></label>
      <fieldset class="seg"><legend>Turnos</legend>${raw(shifts.map((s) => html`<label><input type="checkbox" data-multi="1" name="shift_ids" value="${s.id}" ${(it.shift_ids || shifts.map((x) => x.id)).includes(s.id) ? 'checked' : ''}> ${s.name}</label>`).join(''))}</fieldset>
      <label class="check"><input type="checkbox" name="critical" ${it.critical ? 'checked' : ''}> Item crítico (foto obrigatória ao marcar “feito”)</label>
      <label>Ordem<input name="sort" type="number" value="${it.sort ?? items.length + 1}"></label></form>`;
    const sync = () => { const f = $('select[name=frequency]', body).value; for (const l of $$('[data-for]', body)) l.hidden = l.dataset.for !== f; };
    $('select[name=frequency]', body).onchange = sync; sync();
    modal({ title: it.id ? 'Editar item' : 'Novo item', body, actions: [{ label: 'Cancelar', cls: 'btn-ghost' }, { label: 'Salvar', cls: 'btn-primary', onClick: async (b) => {
      const f = $('#itf', b); if (!f.reportValidity()) return false;
      const d = formData(f);
      if (!d.shift_ids?.length) { toast('Selecione ao menos um turno.', 'error'); return false; }
      const row = { description: d.description.trim(), frequency: d.frequency, weekday: d.frequency === 'weekly' ? Number(d.weekday) : null,
        month_day: d.frequency === 'monthly' ? Number(d.month_day) : null, shift_ids: d.shift_ids, critical: d.critical, sort: Number(d.sort) || 0 };
      if (it.id) await api.update('items', it.id, row); else await api.insert('items', { ...row, room_id: roomId, company_id: me.company.id });
      toast('Item salvo.', 'success'); render(el, ctx);
    } }] });
  };
  $('#new', el).onclick = () => edit();
  for (const b of $$('[data-edit]', el)) b.onclick = () => edit(items.find((i) => i.id === b.dataset.edit));
  for (const b of $$('[data-toggle]', el)) b.onclick = async () => { const it = items.find((i) => i.id === b.dataset.toggle); try { await api.update('items', it.id, { active: !it.active }); render(el, ctx); } catch (e) { toast(e.message, 'error'); } };
  const move = async (idx, dir) => {
    const list = [...items]; const [x] = list.splice(idx, 1); list.splice(idx + dir, 0, x);
    try { for (let i = 0; i < list.length; i++) if (list[i].sort !== i + 1) await api.update('items', list[i].id, { sort: i + 1 }); render(el, ctx); } catch (e) { toast(e.message, 'error'); }
  };
  for (const b of $$('[data-up]', el)) b.onclick = () => move(Number(b.dataset.up), -1);
  for (const b of $$('[data-down]', el)) b.onclick = () => move(Number(b.dataset.down), 1);
}
