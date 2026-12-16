// Regras de negócio compartilhadas (mesmas regras das funções SQL).
import { parseDate, dateKey, addDays, daysInMonth } from './util.js';

export function isOffDay(company, holidays, dk) {
  if (holidays.some((h) => h.date === dk)) return true;
  const dow = parseDate(dk).getDay();
  return (company.gray_sundays && dow === 0) || (company.gray_saturdays && dow === 6);
}
export function holidayName(holidays, dk) { return holidays.find((h) => h.date === dk)?.name; }

export function itemDueOn(item, dk) {
  const d = parseDate(dk);
  if (item.frequency === 'daily') return true;
  if (item.frequency === 'weekly') return d.getDay() === Number(item.weekday);
  if (item.frequency === 'monthly') {
    const last = daysInMonth(d.getFullYear(), d.getMonth() + 1);
    return d.getDate() === Math.min(Number(item.month_day), last);
  }
  return false;
}
export function itemIsDue(item, shiftId, dk, company, holidays) {
  return item.active !== false && item.shift_ids.includes(shiftId) && !isOffDay(company, holidays, dk) && itemDueOn(item, dk);
}

export function currentShift(shifts, time) {
  const act = shifts.filter((s) => s.active !== false).sort((a, b) => a.sort - b.sort);
  return act.find((s) => time >= s.start_time.slice(0, 5) && time < s.end_time.slice(0, 5))
      || act.find((s) => time < s.start_time.slice(0, 5)) || act[act.length - 1];
}
export const shiftEnded = (shift, dk, today, time) => dk < today || (dk === today && time >= shift.end_time.slice(0, 5));

export const markKey = (itemId, dk, shiftId) => `${itemId}|${dk}|${shiftId}`;

/**
 * Estatísticas de conclusão. Considera apenas turnos já encerrados ou fechados (e o dia de hoje até agora).
 * Retorna linhas por sala, item, turno e dia.
 */
export function computeStats({ rooms, items, shifts, marks, closures, company, holidays, from, to, today, time }) {
  const markMap = new Map(marks.map((m) => [markKey(m.item_id, m.date, m.shift_id), m]));
  const closed = new Set(closures.map((c) => `${c.room_id}|${c.date}|${c.shift_id}`));
  const blank = () => ({ expected: 0, done: 0, not_done: 0, na: 0, missing: 0 });
  const total = blank(), byRoom = {}, byItem = {}, byShift = {}, byDay = {};
  const roomIds = new Set(rooms.map((r) => r.id));
  const end = to > today ? today : to;
  for (let dk = from; dk <= end; dk = addDays(dk, 1)) {
    if (isOffDay(company, holidays, dk)) continue;
    for (const s of shifts) {
      for (const it of items) {
        if (!roomIds.has(it.room_id) || !itemIsDue(it, s.id, dk, company, holidays)) continue;
        if (it.created_at && dk < it.created_at.slice(0, 10)) continue; // item ainda não existia
        const m = markMap.get(markKey(it.id, dk, s.id));
        const ended = shiftEnded(s, dk, today, time) || closed.has(`${it.room_id}|${dk}|${s.id}`);
        if (!m && !ended) continue; // turno em andamento sem marcação: ainda não conta
        const k = m ? m.status : 'missing';
        for (const agg of [total, (byRoom[it.room_id] ||= blank()), (byItem[it.id] ||= blank()),
                           (byShift[s.id] ||= blank()), (byDay[dk] ||= blank())]) {
          agg.expected++; agg[k]++;
        }
      }
    }
  }
  return { total, byRoom, byItem, byShift, byDay };
}
export function pct(a) {
  const base = a.expected - a.na;
  return base > 0 ? Math.round((a.done / base) * 1000) / 10 : null;
}

export function monthWeeks(year, month) {
  // semanas (segunda a domingo) que cruzam o mês; retorna [{start, days:[dk...]}] só com dias do mês
  const n = daysInMonth(year, month); const weeks = [];
  for (let d = 1; d <= n; d++) {
    const dk = dateKey(new Date(year, month - 1, d));
    const dow = (new Date(year, month - 1, d).getDay() + 6) % 7;
    if (dow === 0 || !weeks.length) weeks.push({ start: addDays(dk, -dow), days: [] });
    weeks[weeks.length - 1].days.push(dk);
  }
  return weeks;
}
