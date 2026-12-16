// Modelo da grade mensal (usado pela tela, PDF e Excel).
import * as api from '../api.js';
import { dateKey, daysInMonth, pad, nowTime } from '../util.js';
import { isOffDay, itemDueOn, monthWeeks, shiftEnded, holidayName } from '../logic.js';

export async function loadGridData(base, roomId, month) {
  const [y, m] = month.split('-').map(Number);
  const from = `${month}-01`, to = `${month}-${pad(daysInMonth(y, m))}`;
  const room = base.allRooms.find((r) => r.id === roomId);
  const [marks, pends, sigs, closures] = await Promise.all([
    api.select('marks', { eq: { room_id: roomId }, gte: { date: from }, lte: { date: to } }),
    api.select('pendencies', { eq: { room_id: roomId }, gte: { date: from }, lte: { date: to } }),
    api.select('week_signatures', { eq: { room_id: roomId }, gte: { week_start: addD(from, -6) }, lte: { week_start: to } }),
    api.select('shift_closures', { eq: { room_id: roomId }, gte: { date: from }, lte: { date: to } }),
  ]);
  // marcações ainda na fila local também aparecem
  for (const { value: en } of await api.outboxEntries()) {
    if (en.type === 'mark' && en.roomId === roomId && en.payload.date >= from && en.payload.date <= to && !en.rejected) {
      const i = marks.findIndex((x) => x.item_id === en.payload.item_id && x.date === en.payload.date && x.shift_id === en.payload.shift_id);
      const local = { ...en.payload, marked_by_name: en.markedByName, synced: false };
      if (i < 0) marks.push(local); else if (en.payload.marked_at >= marks[i].marked_at) marks[i] = local;
    }
  }
  const markedItems = new Set(marks.map((x) => x.item_id));
  const items = base.allItems.filter((i) => i.room_id === roomId && (i.active !== false || markedItems.has(i.id))).sort((a, b) => a.sort - b.sort);
  const days = []; for (let d = 1; d <= daysInMonth(y, m); d++) days.push(`${month}-${pad(d)}`);
  return {
    room, items, shifts: base.shifts, company: base.company, holidays: base.holidays, month, year: y, monthNum: m, days,
    weeks: monthWeeks(y, m),
    marks: new Map(marks.map((x) => [`${x.item_id}|${x.date}|${x.shift_id}`, x])),
    pends: new Map(pends.map((x) => [`${x.item_id}|${x.date}|${x.shift_id}`, x])),
    closures: new Set(closures.map((c) => `${c.date}|${c.shift_id}`)),
    sigs: new Map(sigs.map((s) => [s.week_start, s])),
    today: dateKey(), time: nowTime(),
  };
}
function addD(k, n) { const [y, m, d] = k.split('-').map(Number); const x = new Date(y, m - 1, d + n); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; }

export function dayInfo(g, dk) {
  return { off: isOffDay(g.company, g.holidays, dk), holiday: holidayName(g.holidays, dk), dow: new Date(dk + 'T12:00').getDay() };
}

/** Estado da célula: off | nd (não previsto) | done | not_done | na | open (pendência) | resolved | missing | future | '' */
export function cellState(g, item, dk, shift) {
  if (isOffDay(g.company, g.holidays, dk)) return { code: 'off' };
  if (!item.shift_ids.includes(shift.id) || !itemDueOn(item, dk)) return { code: 'nd' };
  if (item.created_at && dk < item.created_at.slice(0, 10)) return { code: 'nd' }; // item ainda não existia
  const key = `${item.id}|${dk}|${shift.id}`;
  const mark = g.marks.get(key), pend = g.pends.get(key);
  if (mark) return { code: mark.status, mark, pend };
  if (pend) return { code: pend.status === 'open' ? 'open' : 'resolved', pend };
  if (dk > g.today) return { code: 'future' };
  if (shiftEnded(shift, dk, g.today, g.time) || g.closures.has(`${dk}|${shift.id}`)) return { code: 'missing' };
  return { code: '' };
}
export const CELL_TEXT = { done: '✓', not_done: '✗', na: 'NA', open: '!', resolved: 'R', missing: '–', off: '', nd: '', future: '', '': '' };

export function weekStatus(g, w) {
  const sig = g.sigs.get(w.start);
  const end = addD(w.start, 6);
  const since = (g.company.created_at || '').slice(0, 10);
  // semanas anteriores ao início da empresa não são cobradas
  return { sig, ended: end < g.today && end >= since, started: w.start <= g.today && end >= since, end };
}
