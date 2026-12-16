import * as api from '../api.js';
import { $, $$, html, raw, toast, errMsg, modal, fmtDate, fmtDateTime, addDays, dateKey, STATUS_LABEL } from '../util.js';
import { loadBase, pageHead, isManager } from './common.js';

export async function render(el, { me, query, nav }) {
  if (!isManager(me)) return nav('/home');
  const base = await loadBase({ includeInactive: true });
  const status = query.status || 'open';
  const from = query.from || addDays(dateKey(), -30);
  const q = { order: ['date', false], gte: { date: from } };
  if (status !== 'all') q.eq = { status };
  const rows = await api.select('pendencies', q);
  const nc = await api.select('marks', { eq: { status: 'not_done' }, gte: { date: from }, order: ['date', false] });
  const name = (arr, id) => arr.find((x) => x.id === id);
  el.innerHTML = html`
    ${pageHead('Pendências e não conformidades', 'Itens não marcados ao fechar o turno e itens marcados como “não feito”.')}
    <form class="filters card" id="f">
      <label>Situação<select name="status">${raw(['open', 'resolved', 'all'].map((s) => `<option value="${s}" ${s === status ? 'selected' : ''}>${{ open: 'Abertas', resolved: 'Resolvidas', all: 'Todas' }[s]}</option>`).join(''))}</select></label>
      <label>Desde<input type="date" name="from" value="${from}"></label>
      <button class="btn">Filtrar</button>
    </form>
    <h2 class="section-title">Pendências (${rows.length})</h2>
    ${rows.length ? raw(html`<div class="table-wrap"><table class="table"><thead><tr><th>Data</th><th>Turno</th><th>Sala</th><th>Item</th><th>Situação</th><th></th></tr></thead><tbody>
      ${rows.map((p) => raw(html`<tr><td>${fmtDate(p.date)}</td><td>${name(base.allShifts, p.shift_id)?.name}</td><td>${name(base.allRooms, p.room_id)?.name}</td>
        <td>${name(base.allItems, p.item_id)?.description}</td>
        <td>${p.status === 'open' ? raw('<span class="badge badge-warn">Aberta</span>') : raw(html`<span class="badge badge-ok">Resolvida</span><br><small>${p.resolved_by_name} · ${fmtDateTime(p.resolved_at)}${p.resolution_note ? ' — ' + p.resolution_note : ''}</small>`)}</td>
        <td>${p.status === 'open' ? raw(`<button class="btn btn-sm btn-primary" data-resolve="${p.id}">Resolver</button>`) : ''} <a class="btn btn-sm" href="#/grid?room=${p.room_id}&month=${p.date.slice(0, 7)}">Grade</a></td></tr>`))}
      </tbody></table></div>`) : raw('<p class="muted">Nenhuma pendência no filtro.</p>')}
    <h2 class="section-title">Não conformidades (${nc.length})</h2>
    ${nc.length ? raw(html`<div class="nc-list">${nc.map((m) => raw(html`<div class="card nc">
        <div><b>${name(base.allItems, m.item_id)?.description}</b><br><span class="small muted">${name(base.allRooms, m.room_id)?.name} · ${fmtDate(m.date)} · ${name(base.allShifts, m.shift_id)?.name} · ${m.marked_by_name} ${fmtDateTime(m.marked_at).slice(11)}</span>
        ${m.note ? raw(html`<p class="ci-note">“${m.note}”</p>`) : ''}</div>
        ${m.photo_path ? raw(html`<img class="nc-photo" data-path="${m.photo_path}" alt="Foto da não conformidade">`) : ''}</div>`))}</div>`) : raw('<p class="muted">Nenhuma não conformidade no período.</p>')}`;
  $('#f', el).onsubmit = (e) => { e.preventDefault(); nav(`/pendencies?status=${e.target.status.value}&from=${e.target.from.value}`); };
  for (const img of $$('img[data-path]', el)) api.photoUrl(img.dataset.path).then((u) => { if (u) { img.src = u; img.onclick = () => modal({ title: 'Foto', wide: true, body: html`<img class="photo-full" src="${u}" alt="Foto">` }); } });
  for (const b of $$('[data-resolve]', el)) b.onclick = () => {
    modal({ title: 'Resolver pendência', body: '<label>Como foi resolvida? (opcional)<textarea name="note" rows="3" maxlength="300"></textarea></label>',
      actions: [{ label: 'Cancelar', cls: 'btn-ghost' }, { label: 'Marcar como resolvida', cls: 'btn-primary', onClick: async (bd) => {
        await api.rpc('resolve_pendency', { p_id: b.dataset.resolve, p_note: $('textarea', bd).value }); toast('Pendência resolvida.', 'success');
        render(el, { me, query, nav });
      } }] });
  };
}
