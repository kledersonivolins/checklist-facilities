// Sincronização (fila offline) e perfil do usuário.
import * as api from '../api.js';
import { MODE, CONFIG } from '../config.js';
import { $, $$, html, raw, toast, errMsg, fmtDateTime, fmtDate, confirmDialog, ROLE_LABEL, STATUS_LABEL } from '../util.js';
import { pageHead } from './common.js';

export async function render(el, ctx) {
  const { me, nav, name } = ctx;
  const entries = await api.outboxEntries();
  const s = api.state;
  const mine = entries.filter((e) => e.value.userId === me.user.id);
  const others = entries.length - mine.length;
  el.innerHTML = html`
    ${pageHead(name === 'profile' ? 'Meu perfil' : 'Sincronização', '')}
    ${name === 'profile' ? raw(profileBlock(me)) : ''}
    <section class="card">
      <h2>Fila de envio</h2>
      <p>Situação: <b>${s.online ? 'Online' : 'Offline'}</b>${s.lastSync ? ` · última sincronização ${fmtDateTime(s.lastSync)}` : ''}</p>
      <p>${mine.length ? `${mine.filter((e) => !e.value.rejected).length} registro(s) aguardando envio neste aparelho.` : 'Tudo sincronizado. Nenhum registro pendente neste aparelho.'}
        ${others ? raw(html`<br><span class="small muted">${others} registro(s) de outro usuário deste aparelho serão enviados quando ele entrar.</span>`) : ''}</p>
      <button class="btn btn-primary" id="sync" ${s.online ? '' : 'disabled'}>Sincronizar agora</button>
      ${mine.length ? raw(html`<ul class="outbox">${mine.map(({ key, value: e }) => raw(html`<li class="${e.value?.rejected || e.rejected ? 'rejected' : ''}">
        <b>${e.type === 'mark' ? 'Marcação' : 'Fechamento de turno'}</b> · ${fmtDate(e.payload.date || e.payload.p_date)} · ${e.type === 'mark' ? STATUS_LABEL[e.payload.status] : ''} · criado ${fmtDateTime(e.createdAt)}
        ${e.photoBlob ? ' · com foto' : ''}
        ${e.rejected ? raw(html`<br><span class="error-text">Recusado pelo servidor: ${e.rejected}</span> <button class="btn btn-sm" data-discard="${key}">Descartar</button>`) : ''}</li>`))}</ul>`) : ''}
    </section>`;
  $('#sync', el).onclick = async () => { await api.sync(); toast(api.state.pending ? 'Ainda há registros pendentes.' : 'Sincronizado.', api.state.pending ? 'info' : 'success'); render(el, ctx); };
  for (const b of $$('[data-discard]', el)) b.onclick = async () => { if (await confirmDialog('Descartar este registro recusado?', 'Descartar')) { await api.discardRejected(b.dataset.discard); render(el, ctx); } };
  if (name === 'profile') bindProfile(el, ctx, mine.filter((e) => !e.value.rejected).length);
}

function profileBlock(me) {
  return html`<section class="card">
    <h2>${me.profile?.full_name || me.user.email}</h2>
    <p>${me.profile ? ROLE_LABEL[me.profile.role] : 'Administrador do sistema'}${me.company ? ' · ' + me.company.name : ''}</p>
    ${me.profile?.email ? raw(html`<p class="small muted">${me.profile.email}</p>`) : ''}
    ${me.profile?.login_code ? raw(html`<p class="small muted">Matrícula: ${me.profile.login_code} · Código da empresa: ${me.company.slug}</p>`) : ''}
    ${me.profile ? raw(html`<label class="check"><input type="checkbox" id="remind" ${me.profile.notify_shift_start ? 'checked' : ''}> Lembrete no início de cada turno</label>`) : ''}
    <div class="row wrap">
      <a class="btn btn-ghost" href="termos.html" target="_blank">Termos de uso</a>
      <a class="btn btn-ghost" href="privacidade.html" target="_blank">Privacidade</a>
      ${MODE === 'demo' ? raw('<button class="btn btn-ghost" id="reset">Restaurar dados de exemplo</button>') : ''}
      <button class="btn btn-danger" id="logout">Sair</button>
    </div>
    <p class="small muted">${CONFIG.appName} · ${MODE === 'demo' ? 'modo demonstração' : 'conectado ao servidor'}</p>
  </section>`;
}

function bindProfile(el, { me, nav }, pending) {
  const r = $('#remind', el);
  if (r) r.onchange = async () => {
    try {
      await api.update('profiles', me.profile.id, { notify_shift_start: r.checked });
      me.profile.notify_shift_start = r.checked;
      if (r.checked && 'Notification' in window && Notification.permission === 'default' && !window.Capacitor?.isNativePlatform?.()) await Notification.requestPermission();
      (await import('../app.js')).scheduleShiftReminders();
      toast(r.checked ? 'Lembrete ativado.' : 'Lembrete desativado.', 'success');
    } catch (e) { r.checked = !r.checked; toast(errMsg(e), 'error'); }
  };
  $('#logout', el).onclick = async () => {
    if (pending && !(await confirmDialog(`Há ${pending} registro(s) ainda não enviado(s). Eles ficam guardados neste aparelho e serão enviados quando você entrar de novo com conexão. Sair mesmo assim?`, 'Sair'))) return;
    await api.signOut(); nav('/login');
  };
  const rs = $('#reset', el);
  if (rs) rs.onclick = async () => {
    if (!(await confirmDialog('Apagar tudo neste aparelho e recriar os dados de exemplo?', 'Restaurar'))) return;
    await api.getBackend().resetDemo(); await api.signOut(); location.reload();
  };
}
