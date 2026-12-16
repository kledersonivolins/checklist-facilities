// Grade mensal (igual à folha de papel): linhas = itens, colunas = dias × turnos,
// assinatura semanal do líder e responsável pela sala.
import * as api from '../api.js';
import { $, $$, html, raw, esc, toast, errMsg, modal, fmtDate, fmtDateTime, MONTHS, WD_SHORT, STATUS_LABEL, dateKey } from '../util.js';
import { signaturePad } from '../signature.js';
import { loadBase, freqText, isManager, pageHead } from './common.js';
import { loadGridData, cellState, CELL_TEXT, dayInfo, weekStatus } from './grid-model.js';

export async function render(el, { query, me, nav }) {
  const base = await loadBase();
  if (!base.rooms.length) { el.innerHTML = '<p class="muted">Nenhuma sala cadastrada.</p>'; return; }
  const roomId = base.allRooms.some((r) => r.id === query.room) ? query.room : base.rooms[0].id;
  const month = /^\d{4}-\d{2}$/.test(query.month || '') ? query.month : dateKey().slice(0, 7);
  const g = await loadGridData(base, roomId, month);
  const S = g.shifts;

  const head1 = g.days.map((dk) => {
    const di = dayInfo(g, dk);
    return `<th colspan="${S.length}" class="day ${di.off ? 'off' : ''} ${dk === g.today ? 'today' : ''}" title="${esc(fmtDate(dk) + (di.holiday ? ' — ' + di.holiday : ''))}">${Number(dk.slice(8))}<small>${WD_SHORT[di.dow]}</small></th>`;
  }).join('');
  const head2 = g.days.map((dk) => S.map((s, i) => `<th class="sh ${dayInfo(g, dk).off ? 'off' : ''} ${i === 0 ? 'dstart' : ''}">${esc(s.code)}</th>`).join('')).join('');
  const body = g.items.map((it) => `<tr><th class="item-col" scope="row"><span>${esc(it.description)}</span><small>${esc(freqText(it))}${it.critical ? ' · crítico' : ''}${it.active === false ? ' · inativo' : ''}</small></th>${
    g.days.map((dk) => S.map((s, i) => { const c = cellState(g, it, dk, s);
      return `<td class="c c-${c.code || 'empty'} ${i === 0 ? 'dstart' : ''} ${c.mark && c.mark.synced === false ? 'unsynced' : ''}" data-i="${it.id}" data-d="${dk}" data-s="${s.id}" ${['off', 'nd'].includes(c.code) ? '' : 'tabindex="0" role="button"'} aria-label="${esc(it.description)} ${fmtDate(dk)} ${esc(s.name)}: ${c.code ? esc(STATUS_LABEL[c.code] || c.code) : 'sem marcação'}">${CELL_TEXT[c.code] || ''}</td>`; }).join('')).join('')}</tr>`).join('');
  const sigRow = g.weeks.map((w) => {
    const ws = weekStatus(g, w);
    const span = w.days.length * S.length;
    let inner;
    if (ws.sig) inner = `<img src="${esc(ws.sig.signature_png)}" alt="Assinatura de ${esc(ws.sig.signer_name)}"><span>${esc(ws.sig.signer_name)}<br>${esc(fmtDateTime(ws.sig.signed_at))}</span>`;
    else if (!ws.started) inner = '<span class="muted">—</span>';
    else inner = `<span>${ws.ended ? '<b>Sem assinatura</b>' : 'Semana em andamento'}</span>${isManager(me) ? `<button class="btn btn-sm ${ws.ended ? 'btn-primary' : ''}" data-sign="${w.start}">Assinar semana</button>` : ''}`;
    return `<td colspan="${span}" class="sig ${!ws.sig && ws.ended ? 'unsigned' : ''} ${ws.sig ? 'signed' : ''}">${inner}</td>`;
  }).join('');

  const [y, m] = month.split('-').map(Number);
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  el.innerHTML = html`
    ${pageHead('Grade mensal', 'Toque em uma célula para ver quem marcou e quando.',
      `<button class="btn" id="pdf">⬇ PDF</button><button class="btn" id="xlsx">⬇ Excel</button>`)}
    <div class="filters card">
      <label>Sala<select id="room">${raw(base.allRooms.map((r) => html`<option value="${r.id}" ${r.id === roomId ? 'selected' : ''}>${r.name}${r.active === false ? ' (inativa)' : ''}</option>`).join(''))}</select></label>
      <div class="month-nav"><a class="btn btn-sm" href="#/grid?room=${roomId}&month=${prev}" aria-label="Mês anterior">‹</a>
        <label>Mês<input type="month" id="month" value="${month}"></label>
        <a class="btn btn-sm" href="#/grid?room=${roomId}&month=${next}" aria-label="Próximo mês">›</a></div>
    </div>
    <div class="sheet card">
      <div class="sheet-head">
        <div><b>${g.company.name}</b><br>Checklist de limpeza — <b>${g.room.name}</b></div>
        <div class="right">${MONTHS[m - 1]} de ${y}</div>
      </div>
      <div class="grid-scroll">
        <table class="grid-table">
          <thead><tr><th class="item-col" rowspan="2">Item / periodicidade</th>${raw(head1)}</tr><tr>${raw(head2)}</tr></thead>
          <tbody>${raw(body)}</tbody>
          <tfoot><tr><th class="item-col">Assinatura do líder (semana)</th>${raw(sigRow)}</tr></tfoot>
        </table>
      </div>
      <p class="resp">Responsável pela sala: <b>${g.room.responsible_name || '—'}</b></p>
      <p class="legend small">
        <span class="lg c-done">✓</span> Feito <span class="lg c-not_done">✗</span> Não feito <span class="lg c-na">NA</span> Não aplicável
        <span class="lg c-open">!</span> Pendência aberta <span class="lg c-resolved">R</span> Pendência resolvida
        <span class="lg c-missing">–</span> Sem marcação <span class="lg c-off"></span> Domingo/feriado <span class="lg c-nd"></span> Não previsto
      </p>
    </div>`;

  $('#room', el).onchange = (e) => nav(`/grid?room=${e.target.value}&month=${month}`);
  $('#month', el).onchange = (e) => e.target.value && nav(`/grid?room=${roomId}&month=${e.target.value}`);
  for (const td of $$('td.c[tabindex]', el)) {
    const open = () => cellDetail(g, td.dataset, me);
    td.onclick = open; td.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } };
  }
  for (const b of $$('[data-sign]', el)) b.onclick = () => signWeek(g, b.dataset.sign, me, () => render(el, { query: { room: roomId, month }, me, nav }));
  $('#pdf', el).onclick = async (e) => { e.target.disabled = true; try { (await import('../export.js')).gridPdf(g); } catch (err) { toast(errMsg(err), 'error'); } e.target.disabled = false; };
  $('#xlsx', el).onclick = async (e) => { e.target.disabled = true; try { await (await import('../export.js')).gridXlsx([g]); } catch (err) { toast(errMsg(err), 'error'); } e.target.disabled = false; };
}

async function cellDetail(g, { i, d, s }, me) {
  const item = g.items.find((x) => x.id === i), shift = g.shifts.find((x) => x.id === s);
  const c = cellState(g, item, d, shift);
  const m = c.mark, p = c.pend;
  let hist = [];
  if (isManager(me)) hist = await api.select('mark_history', { eq: { item_id: i, date: d, shift_id: s }, order: ['received_at', false] });
  const photo = m?.photo_path ? await api.photoUrl(m.photo_path) : null;
  modal({ title: `${fmtDate(d)} · ${shift.name}`, wide: !!photo, body: html`
    <p><b>${item.description}</b><br><span class="muted small">${freqText(item)}${item.critical ? ' · crítico' : ''}</span></p>
    ${m ? raw(html`<dl class="kv">
        <dt>Situação</dt><dd><span class="pill c-${m.status}">${STATUS_LABEL[m.status]}</span>${m.synced === false ? ' (aguardando envio)' : ''}</dd>
        <dt>Marcado por</dt><dd>${m.marked_by_name}</dd>
        <dt>Data e hora</dt><dd>${fmtDateTime(m.marked_at)}</dd>
        ${m.received_at ? raw(html`<dt>Recebido no servidor</dt><dd>${fmtDateTime(m.received_at)}${m.after_close ? ' (após o fechamento)' : ''}</dd>`) : ''}
        ${m.note ? raw(html`<dt>Observação</dt><dd>${m.note}</dd>`) : ''}
      </dl>`) : raw(`<p>${c.code === 'future' ? 'Ainda não chegou este dia.' : 'Sem marcação.'}</p>`)}
    ${photo ? raw(html`<img class="photo-full" src="${photo}" alt="Foto de comprovação">`) : ''}
    ${p ? raw(html`<div class="notice ${p.status === 'open' ? 'warn' : ''}"><b>Pendência ${p.status === 'open' ? 'aberta' : 'resolvida'}</b>${p.status === 'resolved' ? raw(html`<br>Por ${p.resolved_by_name} em ${fmtDateTime(p.resolved_at)}${p.resolution_note ? ' — ' + p.resolution_note : ''}`) : ''}</div>`) : ''}
    ${hist.length > 1 ? raw(html`<h3 class="small">Histórico de marcações (${hist.length})</h3><ul class="hist">${raw(hist.map((h) => html`<li><b>${STATUS_LABEL[h.status]}</b> · ${h.marked_by_name} · ${fmtDateTime(h.marked_at)} ${h.outcome === 'superseded' ? raw('<span class="badge">substituída (conflito)</span>') : ''}${h.note ? ' — ' + h.note : ''}</li>`).join(''))}</ul>`) : ''}
  ` });
}

function signWeek(g, weekStart, me, done) {
  const w = g.weeks.find((x) => x.start === weekStart);
  const body = document.createElement('div');
  body.innerHTML = html`<p>Sala <b>${g.room.name}</b> — semana de <b>${fmtDate(weekStart)}</b> a <b>${fmtDate(weekStatus(g, w).end)}</b>.</p>
    <p class="small muted">Assine com o dedo ou o mouse. A assinatura é gravada com seu nome (${me.profile.full_name}), data e hora, e não pode ser alterada.</p>
    <canvas class="sig-pad" aria-label="Área de assinatura"></canvas>
    <button type="button" class="btn btn-sm btn-ghost" id="clr">Limpar</button>
    <label>Observação (opcional)<input name="note" maxlength="300"></label>`;
  const m = modal({ title: 'Assinatura semanal', body, actions: [
    { label: 'Cancelar', cls: 'btn-ghost' },
    { label: 'Assinar', cls: 'btn-primary', onClick: async (b) => {
      if (pad.isEmpty()) { toast('Faça a assinatura na área indicada.', 'error'); return false; }
      await api.rpc('sign_week', { p_room: g.room.id, p_week_start: weekStart, p_signature: pad.toDataURL(), p_note: $('input[name=note]', b).value });
      toast('Semana assinada.', 'success'); done();
    } }] });
  const pad = signaturePad($('canvas', m.body));
  $('#clr', m.body).onclick = () => pad.clear();
}
