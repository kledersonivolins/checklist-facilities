// Turnos; Empresa (marca, cores, dias cinza, feriados) e plano/uso.
import * as api from '../api.js';
import { $, $$, html, raw, toast, modal, formData, fmtDate, fmtMoney, errMsg } from '../util.js';
import { pageHead } from './common.js';

export async function render(el, ctx) {
  if (ctx.me.profile.role !== 'admin') return ctx.nav('/home');
  return ctx.name === 'admin/shifts' ? shifts(el, ctx) : company(el, ctx);
}

async function shifts(el, ctx) {
  const { me } = ctx;
  const rows = await api.select('shifts', { order: ['sort', true] });
  el.innerHTML = html`${pageHead('Turnos', 'O horário de término define quando o turno fecha automaticamente.', '<button class="btn btn-primary" id="new">+ Novo turno</button>')}
    <div class="table-wrap card"><table class="table"><thead><tr><th>Código</th><th>Nome</th><th>Início</th><th>Fim</th><th>Situação</th><th></th></tr></thead>
    <tbody>${rows.map((s) => raw(html`<tr class="${s.active ? '' : 'inactive'}"><td>${s.code}</td><td>${s.name}</td><td>${s.start_time.slice(0, 5)}</td><td>${s.end_time.slice(0, 5)}</td>
      <td>${s.active ? 'Ativo' : 'Inativo'}</td><td class="row"><button class="btn btn-sm" data-edit="${s.id}">Editar</button><button class="btn btn-sm btn-ghost" data-toggle="${s.id}">${s.active ? 'Desativar' : 'Ativar'}</button></td></tr>`))}</tbody></table></div>`;
  const edit = (s = {}) => modal({ title: s.id ? 'Editar turno' : 'Novo turno', body: html`<form class="stack" id="sf">
      <label>Código (ex.: M, T, N)<input name="code" required pattern="[A-Z0-9]{1,3}" value="${s.code || ''}"></label>
      <label>Nome<input name="name" required value="${s.name || ''}"></label>
      <label>Início<input name="start_time" type="time" required value="${(s.start_time || '').slice(0, 5)}"></label>
      <label>Fim<input name="end_time" type="time" required value="${(s.end_time || '').slice(0, 5)}"></label>
      <label>Ordem<input name="sort" type="number" value="${s.sort ?? rows.length + 1}"></label></form>`,
    actions: [{ label: 'Cancelar', cls: 'btn-ghost' }, { label: 'Salvar', cls: 'btn-primary', onClick: async (b) => {
      const f = $('#sf', b); if (!f.reportValidity()) return false;
      const d = formData(f); const row = { code: d.code.toUpperCase(), name: d.name, start_time: d.start_time, end_time: d.end_time, sort: Number(d.sort) || 0 };
      if (s.id) await api.update('shifts', s.id, row); else await api.insert('shifts', { ...row, company_id: me.company.id });
      toast('Turno salvo.', 'success'); shifts(el, ctx);
    } }] });
  $('#new', el).onclick = () => edit();
  for (const b of $$('[data-edit]', el)) b.onclick = () => edit(rows.find((s) => s.id === b.dataset.edit));
  for (const b of $$('[data-toggle]', el)) b.onclick = async () => { const s = rows.find((x) => x.id === b.dataset.toggle); try { await api.update('shifts', s.id, { active: !s.active }); shifts(el, ctx); } catch (e) { toast(errMsg(e), 'error'); } };
}

async function company(el, ctx) {
  const { me } = ctx;
  const c = me.company;
  const [holidays, usage] = await Promise.all([api.select('holidays', { order: ['date', true] }), api.rpc('company_usage').catch(() => null)]);
  const plan = me.plan;
  el.innerHTML = html`${pageHead('Empresa e plano', 'Personalize a identidade visual. Use apenas a marca da sua própria empresa.')}
    <section class="card"><h2>Identidade visual</h2>
      <form class="stack" id="cf">
        <label>Nome da empresa<input name="name" required value="${c.name}"></label>
        <div class="row wrap">
          <label>Cor principal<input name="primary_color" type="color" value="${c.primary_color}"></label>
          <label>Cor de destaque<input name="accent_color" type="color" value="${c.accent_color}"></label>
        </div>
        <div class="row wrap logo-row">${c.logo_url ? raw(html`<img src="${c.logo_url}" class="logo-preview" alt="Logo atual">`) : raw('<span class="muted small">Sem logo</span>')}
          <label class="btn">Enviar logo (PNG/JPG)<input type="file" id="logo" accept="image/png,image/jpeg" hidden></label>
          ${c.logo_url ? raw('<button type="button" class="btn btn-ghost" id="rmlogo">Remover logo</button>') : ''}</div>
        <h3>Dias em cinza na grade</h3>
        <label class="check"><input type="checkbox" name="gray_sundays" ${c.gray_sundays ? 'checked' : ''}> Domingos</label>
        <label class="check"><input type="checkbox" name="gray_saturdays" ${c.gray_saturdays ? 'checked' : ''}> Sábados</label>
        <p class="small muted">Código da empresa (login por PIN): <b>${c.slug}</b></p>
        <button class="btn btn-primary">Salvar</button>
      </form></section>
    <section class="card"><h2>Feriados</h2>
      <form class="row wrap" id="hf"><input type="date" name="date" required><input name="name" required placeholder="Nome do feriado"><button class="btn">Adicionar</button></form>
      <ul class="simple-list">${holidays.map((h) => raw(html`<li>${fmtDate(h.date)} — ${h.name} <button class="btn btn-sm btn-ghost" data-del="${h.id}">Remover</button></li>`))}</ul></section>
    <section class="card"><h2>Assinatura</h2>
      <dl class="kv"><dt>Plano</dt><dd>${plan?.name || '—'}</dd><dt>Valor mensal</dt><dd>${plan ? fmtMoney(plan.price_cents, plan.currency) : '—'}</dd>
        <dt>Situação</dt><dd>${{ trial: 'Período de avaliação', active: 'Ativa', suspended: 'Suspensa', canceled: 'Cancelada' }[c.status]}${c.subscription_until ? ' até ' + fmtDate(c.subscription_until) : ''}</dd>
        <dt>Salas ativas</dt><dd>${usage?.rooms ?? '—'} de ${plan?.max_rooms ?? 'ilimitado'}</dd>
        <dt>Usuários ativos</dt><dd>${usage?.users ?? '—'} de ${plan?.max_users ?? 'ilimitado'}</dd></dl>
      <p class="small muted">Planos e valores são definidos pelo administrador do sistema.</p></section>`;
  const f = $('#cf', el);
  const refresh = async () => { api.state.me = null; await api.loadMe(); ctx.rerender(); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const d = formData(f);
    try { await api.update('companies', c.id, { name: d.name.trim(), primary_color: d.primary_color, accent_color: d.accent_color, gray_sundays: d.gray_sundays, gray_saturdays: d.gray_saturdays });
      toast('Empresa atualizada.', 'success'); refresh(); } catch (err) { toast(errMsg(err), 'error'); }
  };
  $('#logo', el).onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    if (file.size > 1.5e6) return toast('Logo muito grande (máx. 1,5 MB).', 'error');
    try { const url = await api.uploadLogo(c.id, await shrinkLogo(file)); await api.update('companies', c.id, { logo_url: url }); toast('Logo atualizado.', 'success'); refresh(); }
    catch (err) { toast(errMsg(err), 'error'); }
  };
  const rm = $('#rmlogo', el); if (rm) rm.onclick = async () => { await api.update('companies', c.id, { logo_url: null }); refresh(); };
  $('#hf', el).onsubmit = async (e) => {
    e.preventDefault(); const d = formData(e.target);
    try { await api.insert('holidays', { company_id: c.id, date: d.date, name: d.name.trim() }); company(el, ctx); } catch (err) { toast(errMsg(err), 'error'); }
  };
  for (const b of $$('[data-del]', el)) b.onclick = async () => { try { await api.remove('holidays', b.dataset.del); company(el, ctx); } catch (err) { toast(errMsg(err), 'error'); } };
}

async function shrinkLogo(file) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, 400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return await new Promise((r) => c.toBlob(r, 'image/png'));
}
