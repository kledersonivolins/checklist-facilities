import { CONFIG } from '../config.js';
import * as api from '../api.js';
import { $, html, toast, errMsg, formData, slugify } from '../util.js';

export async function render(el, { name, me, nav }) {
  if (name === 'no-company') return noCompany(el, me, nav);
  el.innerHTML = html`
  <div class="auth-wrap">
    <div class="auth-card card">
      <h1 class="auth-title">Termos e privacidade</h1>
      <p>Olá, <b>${me.profile.full_name}</b>. Antes do primeiro uso, leia e aceite os documentos abaixo.
         Tratamos seus dados conforme a Lei Geral de Proteção de Dados (Lei nº 13.709/2018).</p>
      <ul class="doc-list">
        <li><a href="termos.html" target="_blank">Termos de uso (versão ${CONFIG.termsVersion})</a></li>
        <li><a href="privacidade.html" target="_blank">Política de privacidade (versão ${CONFIG.privacyVersion})</a></li>
      </ul>
      <p class="small muted">Dados tratados: nome, e-mail ou matrícula, registros de marcação (data, hora, autoria), fotos de comprovação e assinaturas.
        Você pode solicitar acesso, correção ou exclusão ao administrador da sua empresa.</p>
      <form id="f" class="stack">
        <label class="check"><input type="checkbox" name="ok" required> Li e aceito os Termos de uso e a Política de privacidade.</label>
        <button class="btn btn-primary btn-block" type="submit">Aceitar e continuar</button>
      </form>
      <p class="center small"><a href="#" id="out">Sair</a></p>
    </div>
  </div>`;
  $('#out', el).onclick = async (e) => { e.preventDefault(); await api.signOut(); nav('/login'); };
  $('#f', el).onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api.insert('consents', { user_id: me.user.id, company_id: me.company?.id, terms_version: CONFIG.termsVersion,
        privacy_version: CONFIG.privacyVersion, user_agent: navigator.userAgent.slice(0, 200) });
      localStorage.setItem(`cf-consent:${me.user.id}:${CONFIG.termsVersion}:${CONFIG.privacyVersion}`, '1');
      localStorage.setItem(`cf-consent-any:${me.user.id}`, '1');
      nav('/home');
    } catch (err) { toast(errMsg(err), 'error'); }
  };
}

function noCompany(el, me, nav) {
  el.innerHTML = html`
  <div class="auth-wrap"><div class="auth-card card">
    <h1 class="auth-title">Conta sem empresa</h1>
    <p>Seu usuário (${me.user.email}) ainda não está ligado a uma empresa. Peça acesso ao administrador da sua empresa ou crie uma nova.</p>
    <form id="f" class="stack">
      <label>Nome da empresa<input name="companyName" required></label>
      <label>Código da empresa<input name="slug" required pattern="[a-z0-9][a-z0-9\\-]{2,39}"></label>
      <label>Seu nome<input name="fullName" required></label>
      <button class="btn btn-primary btn-block">Criar empresa</button>
    </form>
    <p class="center small"><a href="#" id="out">Sair</a></p>
  </div></div>`;
  const f = $('#f', el);
  f.companyName.oninput = () => { f.slug.value = slugify(f.companyName.value); };
  $('#out', el).onclick = async (e) => { e.preventDefault(); await api.signOut(); nav('/login'); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    try { await api.createCompanyForMe(formData(f)); api.state.me = null; await api.loadMe(); nav('/consent'); }
    catch (err) { toast(errMsg(err), 'error'); }
  };
}
