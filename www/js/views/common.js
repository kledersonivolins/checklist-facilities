// Dados-base da empresa (com cache offline via api.select)
import * as api from '../api.js';
import { html, raw, esc, FREQ_LABEL, WEEKDAYS } from '../util.js';

export async function loadBase({ includeInactive = false } = {}) {
  const [rooms, items, shifts, holidays] = await Promise.all([
    api.select('rooms', { order: ['sort', true] }),
    api.select('items', { order: ['sort', true] }),
    api.select('shifts', { order: ['sort', true] }),
    api.select('holidays', { order: ['date', true] }),
  ]);
  const f = (a) => (includeInactive ? a : a.filter((x) => x.active !== false));
  const company = api.state.me.company;
  return { rooms: f(rooms), items: f(items), shifts: f(shifts), holidays, company, allRooms: rooms, allItems: items, allShifts: shifts };
}

export function freqText(it) {
  if (it.frequency === 'weekly') return `Semanal (${WEEKDAYS[it.weekday]})`;
  if (it.frequency === 'monthly') return `Mensal (dia ${it.month_day})`;
  return FREQ_LABEL[it.frequency];
}
export const statusIcon = { done: '✓', not_done: '✗', na: 'NA' };

export function progressBar(done, total, label = '') {
  const p = total ? Math.round((done / total) * 100) : 0;
  return raw(`<div class="progress" role="progressbar" aria-valuenow="${p}" aria-valuemin="0" aria-valuemax="100" aria-label="${esc(label)}"><span style="width:${p}%"></span></div>`);
}
export function pageHead(title, sub = '', actions = '') {
  return raw(html`<div class="page-head"><div><h1>${title}</h1>${sub ? raw(`<p class="muted">${sub}</p>`) : ''}</div><div class="page-actions">${raw(actions)}</div></div>`);
}
export const isManager = (me) => ['admin', 'leader'].includes(me.profile?.role);
