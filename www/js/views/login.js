import { CONFIG, MODE } from '../config.js';
import * as api from '../api.js';
import { $, html, raw, toast, errMsg, formData, slugify } from '../util.js';

export async function render(el, { name, nav }) {
  if (name === 'signup') return signup(el, nav);
  const lastCompany = localStorage.getItem('cf-last-company') || '';
  el.innerHTML = html`
  <div class="auth-wrap">
    <div class="auth-card card">
      <h1 class="auth-title">${CONFIG.appName}</h1>
      <p class="muted">Checklist de limpeza e manutenção</p>
      <div class="tabs" role="tablist">
        <button role="tab" class="tab active" data-tab="email" aria-selected="true">E-mail e senha</button>
        <button role="tab" class="tab" data-tab="pin" aria-selected="false">Equipe (PIN)</button>
      </div>
      <form id="f-email" class="stack" autocomplete="on">
        <label>E-mail<input name="email" type="email" required autocomplete="username" inputmode="email"></label>
        <label>Senha<input name="password" type="password" required autocomplete="current-password"></label>
        <button class="btn btn-primary btn-block" type="submit">Entrar</button>
      </form>
      <form id="f-pin" class="stack" hidden autocomplete="off">
        <label>Código da empresa<input name="company" required value="${lastCompany}" autocapitalize="none" placeholder="ex.: minha-empresa"></label>
        <label>Matrícula<input name="code" required autocapitalize="characters" placeholder="ex.: E01"></label>
        <label>PIN<input name="pin" type="password" inputmode="numeric" pattern="[0-9]{4,6}" minlength="4" maxlength="6" required placeholder="4 a 6 dígitos"></label>
        <button class="btn btn-primary btn-block" type="submit">Entrar</button>
      </form>
      <p class="center small"><a href="#/signup">Criar conta da empresa</a></p>
      ${MODE === 'demo' ? raw(`<details class="demo-hint"><summary>Acessos de demonstração</summary>
        <ul><li>Administrador: <b>admin@demo.com</b> / demo1234</li><li>Líder: <b>lider@demo.com</b> / demo1234</li>
        <li>Executor (PIN): empresa <b>demo</b>, matrícula <b>E01</b>, PIN <b>1234</b> (ou E02 / 5678)</li>
        <li>Administrador do sistema: <b>root@plataforma.com</b> / demo1234</li>
        <li>Outra empresa (isolamento): <b>admin@outra.com</b> / demo1234</li></ul></details>`) : ''}
      <p class="center small legal-links"><a href="termos.html" target="_blank">Termos de uso</a> · <a href="privacidade.html" target="_blank">Política de privacidade</a></p>
    </div>
  </div>`;
  for (const b of el.querySelectorAll('[data-tab]')) b.onclick = () => {
    for (const x of el.querySelectorAll('[data-tab]')) { x.classList.toggle('active', x === b); x.setAttribute('aria-selected', x === b); }
    $('#f-email', el).hidden = b.dataset.tab !== 'email'; $('#f-pin', el).hidden = b.dataset.tab !== 'pin';
  };
  if (localStorage.getItem('cf-last-login') === 'pin') el.querySelector('[data-tab=pin]').click();
  const after = async (kind) => {
    localStorage.setItem('cf-last-login', kind);
    api.state.me = null;
    const me = await api.loadMe();
    if (me?.user?.pendingCompany && !me.profile) {
      await api.createCompanyForMe(me.user.pendingCompany); api.state.me = null; await api.loadMe();
    }
    api.sync();
    const back = sessionStorage.getItem('cf-after-login'); sessionStorage.removeItem('cf-after-login');
    (await import('../app.js')).scheduleShiftReminders();
    nav(back ? back.slice(1) : '/home');
  };
  $('#f-email', el).onsubmit = async (e) => {
    e.preventDefault(); const b = e.submitter; b.disabled = true;
    const d = formData(e.target);
    try { await api.signInPassword(d.email, d.password); await after('email'); }
    catch (err) { toast(errMsg(err), 'error'); } finally { b.disabled = false; }
  };
  $('#f-pin', el).onsubmit = async (e) => {
    e.preventDefault(); const b = e.submitter; b.disabled = true;
    const d = formData(e.target);
    try { await api.signInPin(d.company, d.code, d.pin); localStorage.setItem('cf-last-company', d.company.trim().toLowerCase()); await after('pin'); }
    catch (err) { toast(errMsg(err), 'error'); } finally { b.disabled = false; }
  };
}

function signup(el, nav) {
  el.innerHTML = html`
  <div class="auth-wrap">
    <div class="auth-card card">
      <h1 class="auth-title">Criar conta da empresa</h1>
      <p class="muted">Você será o administrador da empresa e poderá cadastrar salas, itens e funcionários.</p>
      <form id="f" class="stack">
        <label>Nome da empresa<input name="companyName" required minlength="2"></label>
        <label>Código da empresa <small class="muted">(usado no login por PIN da equipe)</small>
          <input name="slug" required pattern="[a-z0-9][a-z0-9\\-]{2,39}" title="Letras minúsculas, números e hífen (3 a 40)"></label>
        <label>Seu nome<input name="fullName" required></label>
        <label>E-mail<input name="email" type="email" required autocomplete="username"></label>
        <label>Senha<input name="password" type="password" minlength="8" required autocomplete="new-password"></label>
        <label class="check"><input type="checkbox" name="accept" required> Li e aceito os <a href="termos.html" target="_blank">Termos de uso</a> e a <a href="privacidade.html" target="_blank">Política de privacidade</a>.</label>
        <button class="btn btn-primary btn-block" type="submit">Criar conta</button>
      </form>
      <p class="center small"><a href="#/login">Já tenho conta</a></p>
    </div>
  </div>`;
  const f = $('#f', el);
  f.companyName.oninput = () => { if (!f.slug.dataset.touched) f.slug.value = slugify(f.companyName.value); };
  f.slug.oninput = () => { f.slug.dataset.touched = '1'; };
  f.onsubmit = async (e) => {
    e.preventDefault(); const b = e.submitter; b.disabled = true;
    const d = formData(f);
    try {
      const r = await api.signUpCompany(d);
      if (r.needsConfirm) { toast('Enviamos um link de confirmação para o seu e-mail. Confirme e depois entre.', 'success', 8000); nav('/login'); return; }
      api.state.me = null; await api.loadMe();
      const { CONFIG: C } = await import('../config.js');
      await api.insert('consents', { user_id: api.state.me.user.id, company_id: api.state.me.company?.id, terms_version: C.termsVersion, privacy_version: C.privacyVersion, user_agent: navigator.userAgent.slice(0, 200) });
      localStorage.setItem(`cf-consent:${api.state.me.user.id}:${C.termsVersion}:${C.privacyVersion}`, '1');
      toast('Empresa criada! Comece cadastrando as salas.', 'success');
      nav('/admin/rooms');
    } catch (err) { toast(errMsg(err), 'error'); } finally { b.disabled = false; }
  };
}
