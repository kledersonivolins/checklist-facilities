// Checklist do dia de uma sala: marcar feito / não feito / não aplicável, observação, foto e fechar turno.
import * as api from '../api.js';
import { $, $$, html, raw, esc, toast, errMsg, modal, confirmDialog, dateKey, nowTime, fmtDate, fmtDateTime, STATUS_LABEL, WEEKDAYS, parseDate } from '../util.js';
import { itemIsDue, isOffDay, currentShift, holidayName } from '../logic.js';
import { compressImage } from '../photo.js';
import { loadBase, freqText, progressBar, isManager } from './common.js';

export async function render(el, ctx) {
  const { name, arg, query, me, nav } = ctx;
  const base = await loadBase();
  let room;
  if (name === 'qr') {
    room = base.rooms.find((r) => r.qr_token === arg && r.qr_enabled);
    if (!room) { el.innerHTML = '<div class="card error-card"><h2>QR code inválido</h2><p>Esta sala não existe, está desativada ou pertence a outra empresa.</p></div>'; return; }
    history.replaceState(null, '', `#/room/${room.id}`);
  } else room = base.rooms.find((r) => r.id === arg);
  if (!room) { el.innerHTML = '<div class="card error-card"><h2>Sala não encontrada</h2></div>'; return; }

  const today = dateKey();
  const { items, shifts, company, holidays } = base;
  let shift = shifts.find((s) => s.id === query.shift) || currentShift(shifts, nowTime());
  const st = { room, shift };

  async function draw() {
    const marks = await api.marksFor(room.id, today);
    const closures = await api.select('shift_closures', { eq: { room_id: room.id, date: today } });
    const queuedCloses = await api.pendingCloses(room.id, today);
    const due = items.filter((i) => i.room_id === room.id && itemIsDue(i, st.shift.id, today, company, holidays));
    const done = due.filter((i) => marks.get(`${i.id}|${st.shift.id}`)).length;
    const closure = closures.find((c) => c.shift_id === st.shift.id);
    const closeQueued = queuedCloses.includes(st.shift.id);
    const off = isOffDay(company, holidays, today);
    const d = parseDate(today);

    el.innerHTML = html`
    <div class="page-head">
      <div><h1>${room.name}</h1>
        <p class="muted">${WEEKDAYS[d.getDay()]}, ${fmtDate(today)}${room.responsible_name ? ' · Responsável: ' + room.responsible_name : ''}</p></div>
      <div class="page-actions">${isManager(me) ? raw(`<a class="btn" href="#/grid?room=${room.id}">▦ Grade do mês</a>`) : ''}</div>
    </div>
    <div class="tabs shift-tabs" role="tablist">${shifts.map((s) => raw(html`<button class="tab ${s.id === st.shift.id ? 'active' : ''}" data-shift="${s.id}" role="tab" aria-selected="${s.id === st.shift.id}">${s.name} <small>${s.start_time.slice(0, 5)}–${s.end_time.slice(0, 5)}</small></button>`))}</div>
    <div class="checklist-summary card">
      <div>${progressBar(done, due.length, 'Progresso do turno')}<span><b>${done}</b> de <b>${due.length}</b> itens marcados</span></div>
      ${closure ? raw(html`<span class="badge ${closure.pending_count ? 'badge-warn' : 'badge-ok'}">Turno fechado ${fmtDateTime(closure.closed_at)} por ${closure.closed_by_name}${closure.pending_count ? ` · ${closure.pending_count} pendência(s)` : ''}</span>`)
        : closeQueued ? raw('<span class="badge badge-warn">Fechamento aguardando conexão</span>') : ''}
    </div>
    ${off ? raw(html`<div class="notice">Dia não útil${holidayName(holidays, today) ? ' (' + holidayName(holidays, today) + ')' : ''}: nenhum item previsto.</div>`) : ''}
    <ul class="check-list">
      ${due.map((it) => raw(itemRow(it, marks.get(`${it.id}|${st.shift.id}`))))}
    </ul>
    ${!due.length && !off ? raw('<p class="muted">Nenhum item previsto para este turno hoje.</p>') : ''}
    ${due.length && !closure && !closeQueued ? raw(`<div class="close-bar"><button class="btn btn-accent btn-block" id="close-shift">Fechar turno ${esc(st.shift.name)}</button></div>`) : ''}
    <input type="file" id="photo-input" accept="image/*" capture="environment" hidden>`;

    for (const b of $$('[data-shift]', el)) b.onclick = () => { st.shift = shifts.find((s) => s.id === b.dataset.shift); history.replaceState(null, '', `#/room/${room.id}?shift=${st.shift.id}`); draw(); };
    for (const li of $$('.check-item', el)) {
      const it = items.find((i) => i.id === li.dataset.item);
      for (const b of $$('[data-status]', li)) b.onclick = () => quickMark(it, b.dataset.status);
      $('[data-more]', li).onclick = () => openMarkDialog(it, marks.get(`${it.id}|${st.shift.id}`));
      const ph = $('[data-photo]', li); if (ph) ph.onclick = () => showPhoto(ph.dataset.photo, ph.dataset.local);
    }
    const cb = $('#close-shift', el);
    if (cb) cb.onclick = () => closeShift(due, marks);
  }

  function itemRow(it, m) {
    const by = m ? html`<span class="mark-info">${STATUS_LABEL[m.status]} · ${m.marked_by_name || ''} · ${fmtDateTime(m.marked_at).slice(11)}${m.synced ? '' : raw(' <span class="badge badge-warn" title="Salvo no aparelho, aguardando envio">⏳ a enviar</span>')}</span>` : '';
    return html`<li class="check-item card status-${m?.status || 'none'}" data-item="${it.id}">
      <div class="ci-main">
        <div class="ci-text"><b>${it.description}</b>
          <span class="ci-tags"><span class="tag">${freqText(it)}</span>${it.critical ? raw('<span class="tag tag-crit">Crítico · foto obrigatória</span>') : ''}</span>
          ${raw(by)}
          ${m?.note ? raw(html`<span class="ci-note">“${m.note}”</span>`) : ''}
        </div>
        ${m?.photo_path || m?.localPhoto ? raw(html`<button class="thumb-btn" data-photo="${m.photo_path || ''}" data-local="${m.localPhoto || ''}" aria-label="Ver foto">📷</button>`) : ''}
      </div>
      <div class="ci-actions" role="group" aria-label="Marcar ${it.description}">
        <button class="st st-done ${m?.status === 'done' ? 'on' : ''}" data-status="done" aria-pressed="${m?.status === 'done'}">✓ Feito</button>
        <button class="st st-not ${m?.status === 'not_done' ? 'on' : ''}" data-status="not_done" aria-pressed="${m?.status === 'not_done'}">✗ Não feito</button>
        <button class="st st-na ${m?.status === 'na' ? 'on' : ''}" data-status="na" aria-pressed="${m?.status === 'na'}">N/A</button>
        <button class="st st-more" data-more aria-label="Observação e foto">✎ Obs./foto</button>
      </div>
    </li>`;
  }

  async function quickMark(it, status) {
    if (it.critical && status === 'done') return openMarkDialog(it, null, status);
    try {
      await api.queueMark({ item: it, date: today, shiftId: st.shift.id, status });
      toast(api.state.online ? 'Marcado.' : 'Marcado no aparelho. Será enviado quando houver conexão.', api.state.online ? 'success' : 'info', 2000);
      draw();
    } catch (e) { toast(errMsg(e), 'error'); }
  }

  function openMarkDialog(it, current, preStatus) {
    let photo = null;
    const body = document.createElement('div');
    body.innerHTML = html`
      <p><b>${it.description}</b></p>
      <fieldset class="seg"><legend>Situação</legend>
        ${['done', 'not_done', 'na'].map((s) => raw(html`<label><input type="radio" name="status" value="${s}" ${(preStatus || current?.status || 'done') === s ? 'checked' : ''}> ${STATUS_LABEL[s]}</label>`))}
      </fieldset>
      <label>Observação (opcional)<textarea name="note" rows="3" maxlength="500">${current?.note || ''}</textarea></label>
      <div class="photo-pick">
        <button type="button" class="btn" id="take">📷 Tirar / escolher foto</button>
        <span id="photo-info" class="small muted">${it.critical ? 'Item crítico: foto obrigatória para “Feito”.' : 'Foto opcional.'}</span>
        <img id="preview" alt="Pré-visualização da foto" hidden>
      </div>`;
    const input = document.createElement('input'); input.type = 'file'; input.accept = 'image/*'; input.setAttribute('capture', 'environment'); input.hidden = true;
    body.append(input);
    $('#take', body).onclick = () => input.click();
    input.onchange = async () => {
      const f = input.files[0]; if (!f) return;
      try {
        const c = await compressImage(f);
        photo = c.blob;
        const img = $('#preview', body); img.src = URL.createObjectURL(c.blob); img.hidden = false;
        $('#photo-info', body).textContent = `Foto pronta (${Math.round(c.originalSize / 1024)} KB → ${Math.round(c.size / 1024)} KB, ${c.width}×${c.height}).`;
      } catch { toast('Não foi possível ler a imagem.', 'error'); }
    };
    modal({ title: 'Registrar item', body, actions: [
      { label: 'Cancelar', cls: 'btn-ghost' },
      { label: 'Salvar', cls: 'btn-primary', onClick: async (b) => {
        const status = $('input[name=status]:checked', b).value;
        const note = $('textarea[name=note]', b).value.trim();
        if (it.critical && status === 'done' && !photo) { toast('Item crítico: tire uma foto para marcar como feito.', 'error'); return false; }
        await api.queueMark({ item: it, date: today, shiftId: st.shift.id, status, note, photoBlob: photo });
        toast(api.state.online ? 'Registrado.' : 'Registrado no aparelho. Será enviado quando houver conexão.', 'success', 2200);
        draw();
      } }] });
    if (it.critical && preStatus === 'done') setTimeout(() => input.click(), 50);
  }

  async function showPhoto(path, local) {
    const url = local || (path ? await api.photoUrl(path) : null);
    if (!url) return toast('Foto indisponível offline.', 'info');
    modal({ title: 'Foto', body: `<img class="photo-full" src="${esc(url)}" alt="Foto da marcação">`, wide: true });
  }

  async function closeShift(due, marks) {
    const missing = due.filter((i) => !marks.get(`${i.id}|${st.shift.id}`));
    const msg = missing.length
      ? `${missing.length} item(ns) sem marcação vão virar pendência para o líder: ${missing.map((i) => i.description).join('; ')}. Fechar o turno ${st.shift.name}?`
      : `Todos os itens foram marcados. Fechar o turno ${st.shift.name}?`;
    if (!(await confirmDialog(msg, 'Fechar turno'))) return;
    try {
      const r = await api.queueCloseShift({ roomId: room.id, date: today, shiftId: st.shift.id });
      if (r.queued) toast('Fechamento salvo no aparelho. Será enviado quando houver conexão.', 'info', 4000);
      else toast(r.pending_count ? `Turno fechado. ${r.pending_count} pendência(s) enviada(s) ao líder.` : 'Turno fechado sem pendências.', 'success', 4000);
      draw();
    } catch (e) { toast(errMsg(e), 'error'); }
  }

  await draw();

  // Quando a fila termina de enviar, atualiza os selos "a enviar" desta sala.
  let lastPending = api.state.pending;
  const off = api.onChange((s) => {
    if (!location.hash.startsWith(`#/room/${room.id}`)) { off(); return; }
    if (!s.syncing && s.pending < lastPending) draw().catch(() => {});
    lastPending = s.pending;
  });
}
