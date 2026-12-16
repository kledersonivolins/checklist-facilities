// Relatórios: % de conclusão por sala, item, turno e período; pendências e não conformidades com fotos; exportação.
import * as api from '../api.js';
import { $, $$, html, raw, toast, errMsg, modal, addDays, dateKey, nowTime, fmtDate, fmtDateTime } from '../util.js';
import { computeStats, pct } from '../logic.js';
import { loadBase, pageHead, isManager, freqText } from './common.js';
import { loadGridData } from './grid-model.js';

export async function render(el, { me, query, nav }) {
  if (!isManager(me)) return nav('/home');
  const today = dateKey();
  const from = query.from || addDays(today, -6), to = query.to || today;
  const roomF = query.room || '', shiftF = query.shift || '';
  const base = await loadBase({ includeInactive: true });
  const rooms = base.allRooms.filter((r) => !roomF || r.id === roomF);
  const shifts = base.shifts.filter((s) => !shiftF || s.id === shiftF);
  const q = { gte: { date: from }, lte: { date: to } };
  if (roomF) q.eq = { room_id: roomF };
  const [marks, closures, pends] = await Promise.all([api.select('marks', q), api.select('shift_closures', q), api.select('pendencies', q)]);
  const fm = marks.filter((m) => !shiftF || m.shift_id === shiftF);
  const items = base.allItems.filter((i) => rooms.some((r) => r.id === i.room_id) && (i.active !== false || fm.some((m) => m.item_id === i.id)));
  const stats = computeStats({ rooms, items, shifts, marks: fm, closures, company: base.company, holidays: base.holidays, from, to, today, time: nowTime() });
  const nm = (arr, id) => arr.find((x) => x.id === id);
  const row = (name, a, extra = {}) => ({ name, ...extra, ...a, pct: pct(a) });
  const blank = { expected: 0, done: 0, not_done: 0, na: 0, missing: 0 };
  const rep = {
    company: base.company, from, to, stats, totalPct: pct(stats.total),
    roomLabel: roomF ? nm(base.allRooms, roomF)?.name : 'Todas', shiftLabel: shiftF ? nm(base.shifts, shiftF)?.name : 'Todos',
    byRoom: rooms.map((r) => row(r.name, stats.byRoom[r.id] || blank)),
    byItem: items.map((i) => row(i.description, stats.byItem[i.id] || blank, { room: nm(base.allRooms, i.room_id)?.name, freq: freqText(i) })),
    byShift: shifts.map((s) => row(s.name, stats.byShift[s.id] || blank)),
    byDay: Object.keys(stats.byDay).sort().map((d) => row(fmtDate(d), stats.byDay[d])),
    pendencies: pends.filter((p) => !shiftF || p.shift_id === shiftF).map((p) => ({ ...p, roomName: nm(base.allRooms, p.room_id)?.name, itemName: nm(base.allItems, p.item_id)?.description, shiftName: nm(base.allShifts, p.shift_id)?.name })),
    nonConformities: fm.filter((m) => m.status === 'not_done').map((m) => ({ ...m, roomName: nm(base.allRooms, m.room_id)?.name, itemName: nm(base.allItems, m.item_id)?.description, shiftName: nm(base.allShifts, m.shift_id)?.name })),
    marks: fm.sort((a, b) => (a.date + a.marked_at > b.date + b.marked_at ? 1 : -1)).map((m) => ({ ...m, roomName: nm(base.allRooms, m.room_id)?.name, itemName: nm(base.allItems, m.item_id)?.description, shiftName: nm(base.allShifts, m.shift_id)?.name })),
  };

  const pctCell = (v) => raw(v == null ? '<td>—</td>' : `<td><div class="pct"><div class="bar"><span style="width:${v}%" class="${v >= 90 ? 'good' : v >= 70 ? 'mid' : 'bad'}"></span></div><b>${String(v).replace('.', ',')}%</b></div></td>`);
  const table = (title, rows, firstCol, extraCols = []) => html`
    <section class="card"><h2>${title}</h2><div class="table-wrap"><table class="table">
      <thead><tr><th>${firstCol}</th>${raw(extraCols.map((c) => `<th>${c[0]}</th>`).join(''))}<th>Previstos</th><th>Feitos</th><th>Não feitos</th><th>N/A</th><th>Sem marcação</th><th>% conclusão</th></tr></thead>
      <tbody>${rows.map((r) => raw(html`<tr><td>${r.name}</td>${raw(extraCols.map((c) => html`<td>${r[c[1]]}</td>`).join(''))}<td>${r.expected}</td><td>${r.done}</td><td>${r.not_done}</td><td>${r.na}</td><td>${r.missing}</td>${pctCell(r.pct)}</tr>`))}</tbody>
    </table></div></section>`;

  el.innerHTML = html`
    ${pageHead('Relatórios', 'Conclusão = feitos ÷ (previstos − não aplicáveis). Domingos e feriados não contam.',
      '<button class="btn" id="xlsx">⬇ Excel</button><button class="btn" id="pdf">⬇ PDF da grade</button>')}
    <form class="filters card" id="f">
      <label>De<input type="date" name="from" value="${from}" required></label>
      <label>Até<input type="date" name="to" value="${to}" required></label>
      <label>Sala<select name="room"><option value="">Todas</option>${raw(base.allRooms.map((r) => html`<option value="${r.id}" ${r.id === roomF ? 'selected' : ''}>${r.name}</option>`).join(''))}</select></label>
      <label>Turno<select name="shift"><option value="">Todos</option>${raw(base.shifts.map((s) => html`<option value="${s.id}" ${s.id === shiftF ? 'selected' : ''}>${s.name}</option>`).join(''))}</select></label>
      <div class="row"><button class="btn btn-primary">Aplicar</button>
        <button type="button" class="btn btn-ghost" data-range="7">7 dias</button><button type="button" class="btn btn-ghost" data-range="30">30 dias</button><button type="button" class="btn btn-ghost" data-range="month">Mês atual</button></div>
    </form>
    <div class="tiles">
      <div class="tile big"><b>${rep.totalPct == null ? '—' : String(rep.totalPct).replace('.', ',') + '%'}</b><span>conclusão no período</span></div>
      <div class="tile"><b>${stats.total.done}</b><span>feitos</span></div>
      <div class="tile ${stats.total.not_done ? 'warn' : ''}"><b>${stats.total.not_done}</b><span>não feitos</span></div>
      <div class="tile"><b>${stats.total.na}</b><span>não aplicáveis</span></div>
      <div class="tile ${stats.total.missing ? 'warn' : ''}"><b>${stats.total.missing}</b><span>sem marcação</span></div>
    </div>
    ${raw(table('Por sala', rep.byRoom, 'Sala'))}
    ${raw(table('Por turno', rep.byShift, 'Turno'))}
    ${raw(table('Por item', rep.byItem, 'Item', [['Sala', 'room'], ['Periodicidade', 'freq']]))}
    ${raw(table('Por dia', rep.byDay, 'Data'))}
    <section class="card"><h2>Pendências (${rep.pendencies.length})</h2>
      ${rep.pendencies.length ? raw(html`<div class="table-wrap"><table class="table"><thead><tr><th>Data</th><th>Turno</th><th>Sala</th><th>Item</th><th>Situação</th></tr></thead><tbody>
        ${rep.pendencies.map((p) => raw(html`<tr><td>${fmtDate(p.date)}</td><td>${p.shiftName}</td><td>${p.roomName}</td><td>${p.itemName}</td><td>${p.status === 'open' ? 'Aberta' : `Resolvida por ${p.resolved_by_name} (${fmtDateTime(p.resolved_at)})`}</td></tr>`))}</tbody></table></div>`) : raw('<p class="muted">Nenhuma.</p>')}
    </section>
    <section class="card"><h2>Não conformidades (${rep.nonConformities.length})</h2>
      ${rep.nonConformities.length ? raw(html`<div class="nc-list">${rep.nonConformities.map((m) => raw(html`<div class="nc">
        <div><b>${m.itemName}</b><br><span class="small muted">${m.roomName} · ${fmtDate(m.date)} · ${m.shiftName} · ${m.marked_by_name}</span>${m.note ? raw(html`<p class="ci-note">“${m.note}”</p>`) : ''}</div>
        ${m.photo_path ? raw(html`<img class="nc-photo" data-path="${m.photo_path}" alt="Foto">`) : ''}</div>`))}</div>`) : raw('<p class="muted">Nenhuma.</p>')}
    </section>`;

  const f = $('#f', el);
  f.onsubmit = (e) => { e.preventDefault(); const d = new FormData(f); nav(`/reports?${new URLSearchParams([...d.entries()].filter(([, v]) => v))}`); };
  for (const b of $$('[data-range]', el)) b.onclick = () => {
    const r = b.dataset.range;
    f.to.value = today; f.from.value = r === 'month' ? today.slice(0, 8) + '01' : addDays(today, -(Number(r) - 1)); f.requestSubmit();
  };
  for (const img of $$('img[data-path]', el)) api.photoUrl(img.dataset.path).then((u) => { if (u) { img.src = u; img.onclick = () => modal({ title: 'Foto', wide: true, body: html`<img class="photo-full" src="${u}" alt="Foto">` }); } });
  $('#xlsx', el).onclick = async (e) => {
    e.target.disabled = true;
    try {
      rep.grids = [];
      for (const r of rooms.filter((x) => x.active !== false)) rep.grids.push(await loadGridData(base, r.id, from.slice(0, 7)));
      await (await import('../export.js')).reportXlsx(rep);
    } catch (err) { toast(errMsg(err), 'error'); }
    e.target.disabled = false;
  };
  $('#pdf', el).onclick = async (e) => {
    e.target.disabled = true;
    try {
      const ex = await import('../export.js');
      for (const r of rooms.filter((x) => x.active !== false)) await ex.gridPdf(await loadGridData(base, r.id, from.slice(0, 7)));
    } catch (err) { toast(errMsg(err), 'error'); }
    e.target.disabled = false;
  };
}
