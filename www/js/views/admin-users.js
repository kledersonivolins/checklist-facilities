// Funcionários e permissões
import * as api from '../api.js';
import { $, $$, html, raw, toast, modal, formData, ROLE_LABEL } from '../util.js';
import { pageHead } from './common.js';

export async function render(el, ctx) {
  const { me, nav } = ctx;
  if (me.profile.role !== 'admin') return nav('/home');
  const users = await api.select('profiles', { order: ['full_name', true] });
  el.innerHTML = html`
    ${pageHead('Funcionários e permissões', `Executores podem entrar com matrícula + PIN. Código da empresa: <b>${me.company.slug}</b>`, '<button class="btn btn-primary" id="new">+ Novo funcionário</button>')}
    <div class="table-wrap card"><table class="table">
      <thead><tr><th>Nome</th><th>Perfil</th><th>Acesso</th><th>Situação</th><th></th></tr></thead>
      <tbody>${users.map((u) => raw(html`<tr class="${u.active ? '' : 'inactive'}">
        <td><b>${u.full_name}</b>${u.id === me.user.id ? ' (você)' : ''}</td><td>${ROLE_LABEL[u.role]}</td>
        <td>${u.email || ''}${u.login_code ? raw(html`<br><span class="small">Matrícula ${u.login_code}${u.has_pin ? ' · PIN definido' : ' · sem PIN'}</span>`) : ''}</td>
        <td>${u.active ? raw('<span class="badge badge-ok">Ativo</span>') : raw('<span class="badge">Inativo</span>')}</td>
        <td class="row wrap"><button class="btn btn-sm" data-edit="${u.id}">Editar</button>
          <button class="btn btn-sm" data-pin="${u.id}">Definir PIN</button>
          ${u.email ? raw(`<button class="btn btn-sm" data-pw="${u.id}">Nova senha</button>`) : ''}
          ${u.id !== me.user.id ? raw(`<button class="btn btn-sm btn-ghost" data-toggle="${u.id}">${u.active ? 'Desativar' : 'Ativar'}</button>`) : ''}</td></tr>`))}</tbody>
    </table></div>`;
  const roleSel = (v) => raw(['executor', 'leader', 'admin'].map((r) => `<option value="${r}" ${r === v ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`).join(''));

  $('#new', el).onclick = () => {
    const body = document.createElement('div');
    body.innerHTML = html`<form class="stack" id="uf">
      <label>Nome completo<input name="full_name" required maxlength="80"></label>
      <label>Perfil<select name="role">${roleSel('executor')}</select></label>
      <fieldset class="seg"><legend>Forma de acesso</legend>
        <label><input type="radio" name="mode" value="pin" checked> Matrícula + PIN</label><label><input type="radio" name="mode" value="email"> E-mail + senha</label></fieldset>
      <div data-mode="pin" class="stack"><label>Matrícula<input name="login_code" pattern="[A-Za-z0-9._\\-]{2,30}" placeholder="ex.: E03"></label>
        <label>PIN (4 a 6 dígitos)<input name="pin" inputmode="numeric" pattern="[0-9]{4,6}" maxlength="6"></label>
        <p class="small muted">O PIN é guardado apenas como hash (bcrypt). Anote e entregue ao funcionário.</p></div>
      <div data-mode="email" class="stack" hidden><label>E-mail<input name="email" type="email"></label><label>Senha inicial<input name="password" type="password" minlength="8"></label>
        <label>Matrícula (opcional, para também usar PIN)<input name="login_code2" pattern="[A-Za-z0-9._\\-]{2,30}"></label></div></form>`;
    const sw = () => { const m = $('input[name=mode]:checked', body).value; for (const d of $$('[data-mode]', body)) d.hidden = d.dataset.mode !== m;
      $('input[name=login_code]', body).required = $('input[name=pin]', body).required = m === 'pin'; $('input[name=email]', body).required = $('input[name=password]', body).required = m === 'email'; };
    for (const r of $$('input[name=mode]', body)) r.onchange = sw; sw();
    modal({ title: 'Novo funcionário', body, actions: [{ label: 'Cancelar', cls: 'btn-ghost' }, { label: 'Criar', cls: 'btn-primary', onClick: async (b) => {
      const f = $('#uf', b); if (!f.reportValidity()) return false;
      const d = formData(f);
      const payload = d.mode === 'pin' ? { full_name: d.full_name, role: d.role, login_code: d.login_code, pin: d.pin }
        : { full_name: d.full_name, role: d.role, email: d.email, password: d.password, login_code: d.login_code2 || undefined };
      await api.adminUsers('create', payload);
      toast('Funcionário criado.', 'success'); render(el, ctx);
    } }] });
  };
  for (const b of $$('[data-edit]', el)) b.onclick = () => {
    const u = users.find((x) => x.id === b.dataset.edit);
    modal({ title: 'Editar funcionário', body: html`<form class="stack" id="ef">
        <label>Nome<input name="full_name" required value="${u.full_name}"></label>
        <label>Perfil<select name="role" ${u.id === me.user.id ? 'disabled' : ''}>${roleSel(u.role)}</select></label>
        <label>Matrícula<input name="login_code" value="${u.login_code || ''}" pattern="[A-Za-z0-9._\\-]{2,30}"></label></form>`,
      actions: [{ label: 'Cancelar', cls: 'btn-ghost' }, { label: 'Salvar', cls: 'btn-primary', onClick: async (bd) => {
        const f = $('#ef', bd); if (!f.reportValidity()) return false;
        const d = formData(f); const patch = { full_name: d.full_name.trim(), login_code: d.login_code.trim() || null };
        if (u.id !== me.user.id) patch.role = d.role;
        await api.update('profiles', u.id, patch); toast('Salvo.', 'success'); render(el, ctx);
      } }] });
  };
  for (const b of $$('[data-pin]', el)) b.onclick = () => {
    const u = users.find((x) => x.id === b.dataset.pin);
    if (!u.login_code) return toast('Defina uma matrícula antes do PIN (Editar).', 'error');
    modal({ title: `PIN de ${u.full_name}`, body: '<label>Novo PIN (4 a 6 dígitos)<input name="pin" inputmode="numeric" pattern="[0-9]{4,6}" maxlength="6" required></label>',
      actions: [{ label: 'Cancelar', cls: 'btn-ghost' }, { label: 'Salvar PIN', cls: 'btn-primary', onClick: async (bd) => {
        const i = $('input', bd); if (!i.reportValidity()) return false;
        await api.rpc('set_user_pin', { p_user: u.id, p_pin: i.value }); toast('PIN definido.', 'success'); render(el, ctx);
      } }] });
  };
  for (const b of $$('[data-pw]', el)) b.onclick = () => {
    const u = users.find((x) => x.id === b.dataset.pw);
    modal({ title: `Nova senha — ${u.full_name}`, body: '<label>Nova senha (mín. 8)<input name="pw" type="password" minlength="8" required></label>',
      actions: [{ label: 'Cancelar', cls: 'btn-ghost' }, { label: 'Salvar', cls: 'btn-primary', onClick: async (bd) => {
        const i = $('input', bd); if (!i.reportValidity()) return false;
        await api.adminUsers('reset_password', { user_id: u.id, password: i.value }); toast('Senha alterada.', 'success');
      } }] });
  };
  for (const b of $$('[data-toggle]', el)) b.onclick = async () => {
    const u = users.find((x) => x.id === b.dataset.toggle);
    try { await api.update('profiles', u.id, { active: !u.active }); render(el, ctx); } catch (e) { toast(e.message, 'error'); }
  };
}
