import * as api from '../api.js';
import { html, raw, dateKey, fmtDate, nowTime, WEEKDAYS, parseDate, addDays, weekStart } from '../util.js';
import { itemIsDue, isOffDay, currentShift, holidayName } from '../logic.js';
import { loadBase, progressBar, pageHead, isManager } from './common.js';

export async function render(el, { me, nav }) {
  if (me.isPlatformAdmin && !me.profile) return nav('/platform');
  const today = dateKey(), time = nowTime();
  const base = await loadBase();
  const { rooms, items, shifts, company, holidays } = base;
  const cur = currentShift(shifts, time);
  const marks = await api.select('marks', { eq: { date: today } });
  const closures = await api.select('shift_closures', { eq: { date: today } });
  const outbox = (await api.outboxEntries()).map((e) => e.value).filter((e) => e.type === 'mark' && e.payload.date === today && !e.rejected);
  const marked = new Set([...marks.map((m) => `${m.item_id}|${m.shift_id}`), ...outbox.map((e) => `${e.payload.item_id}|${e.payload.shift_id}`)]);
  const off = isOffDay(company, holidays, today);
  const d = parseDate(today);

  const roomCard = (r) => {
    const rows = shifts.map((s) => {
      const due = items.filter((i) => i.room_id === r.id && itemIsDue(i, s.id, today, company, holidays));
      const done = due.filter((i) => marked.has(`${i.id}|${s.id}`)).length;
      const closed = closures.some((c) => c.room_id === r.id && c.shift_id === s.id);
      return { s, due: due.length, done, closed };
    }).filter((x) => x.due);
    return html`
    <a class="card room-card" href="#/room/${r.id}${cur ? '?shift=' + cur.id : ''}">
      <div class="room-card-head"><h3>${r.name}</h3>${r.responsible_name ? raw(`<span class="muted small">Resp.: ${r.responsible_name}</span>`) : ''}</div>
      ${rows.length ? rows.map(({ s, due, done, closed }) => raw(html`<div class="shift-row ${s.id === cur?.id ? 'current' : ''}">
          <span class="shift-name">${s.name}${s.id === cur?.id ? ' (agora)' : ''}</span>${progressBar(done, due, s.name)}
          <span class="small">${done}/${due}${closed ? ' · fechado' : ''}</span></div>`)) : raw('<p class="muted small">Nenhum item previsto hoje.</p>')}
    </a>`;
  };

  let mgr = '';
  if (isManager(me)) {
    const [pend, sigs, notes] = await Promise.all([
      api.select('pendencies', { eq: { status: 'open' } }),
      api.select('week_signatures', { gte: { week_start: addDays(weekStart(today), -28) } }),
      api.select('notifications', { eq: { user_id: me.user.id }, is: { read_at: null } }),
    ]);
    const lastWeek = addDays(weekStart(today), -7);
    const unsigned = rooms.filter((r) => !sigs.some((s) => s.room_id === r.id && s.week_start === lastWeek));
    mgr = html`<div class="tiles">
      <a class="tile ${pend.length ? 'warn' : ''}" href="#/pendencies"><b>${pend.length}</b><span>pendências abertas</span></a>
      <a class="tile ${unsigned.length ? 'warn' : ''}" href="#/grid?room=${unsigned[0]?.id || ''}&month=${lastWeek.slice(0, 7)}"><b>${unsigned.length}</b><span>sala(s) sem assinatura na semana passada</span></a>
      <a class="tile" href="#/notifications"><b>${notes.length}</b><span>notificações novas</span></a>
      <a class="tile" href="#/reports"><b>%</b><span>relatórios</span></a>
    </div>`;
  }

  el.innerHTML = html`
    ${pageHead(`Olá, ${me.profile.full_name.split(' ')[0]}`, `${WEEKDAYS[d.getDay()]}, ${fmtDate(today)}${cur ? ' · Turno atual: ' + cur.name : ''}`,
      `<a class="btn btn-primary" href="#/scan">▣ Ler QR code</a>`)}
    ${off ? raw(html`<div class="notice">Hoje é dia não útil${holidayName(holidays, today) ? ' (' + holidayName(holidays, today) + ')' : ''}: nenhum item previsto.</div>`) : ''}
    ${raw(mgr)}
    <h2 class="section-title">Salas</h2>
    <div class="grid-cards">${rooms.length ? rooms.map((r) => raw(roomCard(r))) : raw('<p class="muted">Nenhuma sala cadastrada.</p>')}</div>`;
}
