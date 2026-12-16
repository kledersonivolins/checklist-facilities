// Painel do administrador do sistema: planos (preço e limites) e empresas clientes.
import * as api from '../api.js';
import { $, $$, html, raw, toast, modal, formData, fmtMoney, fmtDate, errMsg } from '../util.js';
import { pageHead } from './common.js';

export async function render(el, ctx) {
  const { me, nav } = ctx;
  if (!me.isPlatformAdmin) return nav('/home');
  const [plans, companies] = await Promise.all([api.select('plans', { order: ['created_at', true] }), api.select('companies', { order: ['created_at', false] })]);
  const statusL = { trial: 'Avaliação', active: 'Ativa', suspended: 'Suspensa', canceled: 'Cancelada' };
  el.innerHTML = html`${pageHead('Administração do sistema', 'Planos, preços, limites e empresas clientes. Nenhum valor vem pré-definido.', '<button class="btn btn-primary" id="newplan">+ Novo plano</button>')}
    <section class="card"><h2>Planos</h2><div class="table-wrap"><table class="table">
      <thead><tr><th>Plano</th><th>Preço mensal</th><th>Máx. salas</th><th>Máx. usuários</th><th>Padrão p/ novas empresas</th><th>Situação</th><th></th></tr></thead>
      <tbody>${plans.map((p) => raw(html`<tr class="${p.active ? '' : 'inactive'}"><td><b>${p.name}</b><br><small class="muted">${p.description || ''}</small></td><td>${fmtMoney(p.price_cents, p.currency)}</td>
        <td>${p.max_rooms ?? 'Ilimitado'}</td><td>${p.max_users ?? 'Ilimitado'}</td><td>${p.is_default ? 'Sim' : ''}</td><td>${p.active ? 'Ativo' : 'Inativo'}</td>
        <td><button class="btn btn-sm" data-plan="${p.id}">Editar</button></td></tr>`))}</tbody></table></div></section>
    <section class="card"><h2>Empresas clientes (${companies.length})</h2><div class="table-wrap"><table class="table">
      <thead><tr><th>Empresa</th><th>Código</th><th>Plano</th><th>Situação</th><th>Validade</th><th>Desde</th><th></th></tr></thead>
      <tbody>${companies.map((c) => raw(html`<tr><td><span class="swatch" style="background:${c.primary_color}"></span> ${c.name}</td><td>${c.slug}</td>
        <td>${plans.find((p) => p.id === c.plan_id)?.name || '—'}</td><td>${statusL[c.status]}</td><td>${c.subscription_until ? fmtDate(c.subscription_until) : '—'}</td>
        <td>${fmtDate(c.created_at.slice(0, 10))}</td><td><button class="btn btn-sm" data-company="${c.id}">Gerenciar</button></td></tr>`))}</tbody></table></div></section>`;

  const editPlan = (p = {}) => modal({ title: p.id ? 'Editar plano' : 'Novo plano', body: html`<form class="stack" id="pf">
      <label>Nome<input name="name" required value="${p.name || ''}"></label>
      <label>Descrição<input name="description" value="${p.description || ''}"></label>
      <label>Preço mensal (R$) — deixe vazio para “a definir”<input name="price" inputmode="decimal" pattern="[0-9]+([.,][0-9]{1,2})?" value="${p.price_cents == null ? '' : (p.price_cents / 100).toFixed(2).replace('.', ',')}"></label>
      <label>Máximo de salas — vazio = ilimitado<input name="max_rooms" type="number" min="1" value="${p.max_rooms ?? ''}"></label>
      <label>Máximo de usuários — vazio = ilimitado<input name="max_users" type="number" min="1" value="${p.max_users ?? ''}"></label>
      <label class="check"><input type="checkbox" name="is_default" ${p.is_default ? 'checked' : ''}> Plano padrão para novas empresas</label>
      <label class="check"><input type="checkbox" name="active" ${p.active !== false ? 'checked' : ''}> Ativo</label></form>`,
    actions: [{ label: 'Cancelar', cls: 'btn-ghost' }, { label: 'Salvar', cls: 'btn-primary', onClick: async (b) => {
      const f = $('#pf', b); if (!f.reportValidity()) return false;
      const d = formData(f);
      const row = { name: d.name.trim(), description: d.description.trim() || null, price_cents: d.price ? Math.round(Number(d.price.replace(',', '.')) * 100) : null,
        max_rooms: d.max_rooms ? Number(d.max_rooms) : null, max_users: d.max_users ? Number(d.max_users) : null, is_default: d.is_default, active: d.active };
      if (row.is_default) for (const o of plans.filter((x) => x.is_default && x.id !== p.id)) await api.update('plans', o.id, { is_default: false });
      if (p.id) await api.update('plans', p.id, row); else await api.insert('plans', row);
      toast('Plano salvo.', 'success'); render(el, ctx);
    } }] });
  $('#newplan', el).onclick = () => editPlan();
  for (const b of $$('[data-plan]', el)) b.onclick = () => editPlan(plans.find((p) => p.id === b.dataset.plan));
  for (const b of $$('[data-company]', el)) b.onclick = () => {
    const c = companies.find((x) => x.id === b.dataset.company);
    modal({ title: c.name, body: html`<form class="stack" id="cf">
        <label>Plano<select name="plan_id"><option value="">—</option>${raw(plans.map((p) => html`<option value="${p.id}" ${p.id === c.plan_id ? 'selected' : ''}>${p.name}</option>`).join(''))}</select></label>
        <label>Situação<select name="status">${raw(Object.entries(statusL).map(([k, v]) => `<option value="${k}" ${k === c.status ? 'selected' : ''}>${v}</option>`).join(''))}</select></label>
        <label>Assinatura válida até<input type="date" name="subscription_until" value="${c.subscription_until || ''}"></label></form>`,
      actions: [{ label: 'Cancelar', cls: 'btn-ghost' }, { label: 'Salvar', cls: 'btn-primary', onClick: async (bd) => {
        const d = formData($('#cf', bd));
        await api.update('companies', c.id, { plan_id: d.plan_id || null, status: d.status, subscription_until: d.subscription_until || null });
        toast('Empresa atualizada.', 'success'); render(el, ctx);
      } }] });
  };
}
