// Teste ponta a ponta do fluxo completo no modo demonstração (Playwright, Chromium).
// Uso: node tests/e2e/flow.test.js [baseUrl]   (servidor estático servindo www/)
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.argv[2] || 'http://localhost:8080/';
const OUT = process.env.OUT_DIR || path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
const results = [];
let step = 0;
async function check(name, fn) {
  step++;
  try { await fn(); results.push(['OK', name]); console.log(`✔ ${step}. ${name}`); }
  catch (e) { results.push(['FALHOU', name, e.message]); console.log(`✘ ${step}. ${name}\n    ${e.message.split('\n')[0]}`); throw e; }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'America/Sao_Paulo', locale: 'pt-BR', acceptDownloads: true });
  await ctx.clock.install({ time: new Date('2026-12-16T09:30:00-03:00') }); // quarta-feira, turno da manhã
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_INTERNET_DISCONNECTED/.test(m.text())) errors.push(m.text()); });
  const shot = (n) => p.screenshot({ path: path.join(OUT, n + '.png'), fullPage: false });
  const view = () => p.textContent('#view');
  const go = async (hash) => { await p.evaluate((h) => { location.hash = h; }, hash); await p.waitForTimeout(700); };
  const toastText = async () => (await p.$$eval('.toast', (t) => t.map((x) => x.textContent).join(' | ')));

  async function loginEmail(email) {
    await go('#/login');
    await p.fill('#f-email input[name=email]', email);
    await p.fill('#f-email input[name=password]', 'demo1234');
    await p.click('#f-email button[type=submit]');
    await p.waitForTimeout(1500);
    if (p.url().includes('#/consent')) { await p.check('#f input[name=ok]'); await p.click('#f button'); await p.waitForTimeout(900); }
  }
  async function logout() {
    await go('#/profile');
    await p.click('#logout');
    await p.waitForTimeout(300);
    if (await p.$('.modal')) { await p.click('.modal .btn-primary'); }
    await p.waitForTimeout(700);
  }
  async function markByText(text, status) {
    const li = p.locator('.check-item', { hasText: text });
    await li.locator(`[data-status=${status}]`).click();
    await p.waitForTimeout(500);
  }

  // imagem grande para testar compressão
  const big = path.join(OUT, 'foto-grande.jpg');
  {
    const tp = await browser.newPage({ viewport: { width: 2400, height: 1800 } });
    await tp.setContent('<body style="margin:0;background:linear-gradient(45deg,#6a9,#39c,#c93);font:120px sans-serif;color:#fff;display:grid;place-items:center;height:100vh">Banheiro limpo</body>');
    await tp.screenshot({ path: big, type: 'jpeg', quality: 95 }); await tp.close();
  }

  await p.goto(BASE);
  await p.waitForSelector('#f-email', { timeout: 20000 });

  // ---------------- EXECUTOR ----------------
  await check('Executor entra com código da empresa + matrícula + PIN', async () => {
    await p.click('[data-tab=pin]');
    await p.fill('#f-pin input[name=company]', 'demo');
    await p.fill('#f-pin input[name=code]', 'E01');
    await p.fill('#f-pin input[name=pin]', '0000');
    await p.click('#f-pin button[type=submit]');
    await p.waitForTimeout(1200);
    assert((await toastText()).includes('incorretos'), 'PIN errado deveria ser recusado');
    await p.fill('#f-pin input[name=pin]', '1234');
    await p.click('#f-pin button[type=submit]');
    await p.waitForTimeout(1500);
    assert(p.url().includes('#/consent'), 'deveria pedir aceite LGPD no primeiro acesso; url=' + p.url());
  });
  await check('Aceite dos Termos e Política de privacidade no primeiro acesso', async () => {
    await shot('01-aceite-lgpd');
    await p.check('#f input[name=ok]'); await p.click('#f button'); await p.waitForTimeout(1000);
    assert((await view()).includes('Olá, Maria'), 'home do executor');
    await shot('02-inicio-executor');
  });

  await check('Abrir sala e ver itens do dia e do turno (manhã)', async () => {
    await p.click('.room-card:has-text("Recepção")'); await p.waitForTimeout(900);
    const t = await view();
    assert(t.includes('Recepção') && t.includes('Varrer e passar pano'), 'itens diários');
    assert(!t.includes('Limpar vidros'), 'item semanal de sexta não deve aparecer na quarta');
    assert(!t.includes('Limpar luminárias'), 'item mensal (tarde, dia 15) não deve aparecer');
    assert((await p.$$('.check-item')).length === 3, 'manhã de quarta: 3 itens na Recepção');
  });

  await check('Marcar feito, não feito (com observação) e não aplicável', async () => {
    await markByText('Varrer e passar pano', 'done');
    await markByText('Esvaziar lixeiras', 'na');
    const li = p.locator('.check-item', { hasText: 'Limpar balcão' });
    await li.locator('[data-more]').click(); await p.waitForSelector('.modal');
    await p.check('.modal input[value=not_done]');
    await p.fill('.modal textarea[name=note]', 'Faltou produto multiuso');
    await p.click('.modal .btn-primary'); await p.waitForTimeout(800);
    const t = await view();
    assert(t.includes('Faltou produto multiuso'), 'observação gravada');
    assert(t.includes('3 de 3'), 'progresso 3/3; texto=' + t.slice(0, 400));
    assert(t.includes('Maria Silva'), 'nome de quem marcou');
    await shot('03-checklist-marcado');
  });

  await check('Item crítico exige foto; foto é comprimida antes do envio', async () => {
    await go('#/home'); await p.click('.room-card:has-text("Banheiro")'); await p.waitForTimeout(900);
    // tentativa sem foto
    p.once('filechooser', () => {}); // ignora o seletor aberto automaticamente
    await markByText('Higienizar vasos', 'done');
    await p.waitForSelector('.modal');
    await p.click('.modal .btn-primary'); await p.waitForTimeout(400);
    assert((await toastText()).includes('foto'), 'deveria exigir foto');
    const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('.modal #take')]);
    await fc.setFiles(big); await p.waitForTimeout(1500);
    const info = await p.textContent('.modal #photo-info');
    console.log('    ' + info);
    const m = info.match(/\((\d+) KB → (\d+) KB, (\d+)×(\d+)\)/);
    assert(m && Number(m[2]) < Number(m[1]) && Math.max(Number(m[3]), Number(m[4])) <= 1280, 'compressão: ' + info);
    await p.click('.modal .btn-primary'); await p.waitForTimeout(1200);
    const li = p.locator('.check-item', { hasText: 'Higienizar vasos' });
    assert(await li.locator('.thumb-btn').count() === 1, 'miniatura da foto');
    await markByText('Repor papel', 'done');
  });

  await check('Modo offline: continua marcando, dados ficam no aparelho', async () => {
    await ctx.setOffline(true); await p.waitForTimeout(400);
    await markByText('Limpar pias', 'done');
    const badge = await p.textContent('#sync-badge');
    assert(/Offline/.test(badge), 'indicador offline: ' + badge);
    assert((await view()).includes('a enviar'), 'marcação aguardando envio');
    const outbox = await p.evaluate(() => new Promise((res) => { const r = indexedDB.open('cf-local'); r.onsuccess = () => { const q = r.result.transaction('outbox').objectStore('outbox').count(); q.onsuccess = () => res(q.result); }; }));
    assert(outbox === 1, 'fila local com 1 registro; tem ' + outbox);
    await shot('04-offline-marcando');
  });

  await check('App abre sem internet (recarregar offline) e mantém a fila', async () => {
    await p.reload(); await p.waitForTimeout(2500);
    const t = await view();
    assert(t.includes('Banheiro') || t.includes('Olá'), 'app carregou offline: ' + t.slice(0, 200));
    assert(/Offline/.test(await p.textContent('#sync-badge')), 'continua offline');
  });

  await check('Fechar turno offline fica na fila; ao reconectar sincroniza sem perda', async () => {
    await go('#/home'); await p.click('.room-card:has-text("Banheiro")'); await p.waitForTimeout(900);
    await p.click('#close-shift'); await p.waitForSelector('.modal');
    const msg = await p.textContent('.modal-body');
    assert(msg.includes('Todos os itens foram marcados'), 'banheiro completo: ' + msg);
    await p.click('.modal .btn-primary'); await p.waitForTimeout(800);
    assert((await view()).includes('Fechamento aguardando conexão'), 'fechamento em fila');
    await ctx.setOffline(false); await p.evaluate(() => window.dispatchEvent(new Event('online')));
    await p.waitForTimeout(2500);
    const outbox = await p.evaluate(() => new Promise((res) => { const r = indexedDB.open('cf-local'); r.onsuccess = () => { const q = r.result.transaction('outbox').objectStore('outbox').count(); q.onsuccess = () => res(q.result); }; }));
    assert(outbox === 0, 'fila esvaziada; restam ' + outbox);
    await go('#/room/' + (await p.evaluate(() => location.hash.split('/')[2]?.split('?')[0])));
    await p.reload(); await p.waitForTimeout(1500);
    const t = await view();
    assert(t.includes('Turno fechado'), 'turno fechado no servidor');
    assert(!t.includes('a enviar'), 'nada pendente');
  });

  await check('Fechar turno com item não marcado gera pendência', async () => {
    await go('#/home'); await p.click('.room-card:has-text("Recepção")'); await p.waitForTimeout(800);
    await p.click('[data-shift]:has-text("Tarde")'); await p.waitForTimeout(800);
    await markByText('Varrer e passar pano', 'done');
    await p.click('#close-shift'); await p.waitForSelector('.modal');
    assert((await p.textContent('.modal-body')).includes('2 item(ns) sem marcação'), 'aviso de pendências');
    await p.click('.modal .btn-primary'); await p.waitForTimeout(1200);
    assert((await toastText()).includes('2 pendência'), 'toast de pendências: ' + await toastText());
  });

  await check('Conflito offline: a marcação mais recente vence e o histórico guarda as duas', async () => {
    // simula outro aparelho que marcou "não feito" 1 hora antes, mas só sincronizou agora
    await go('#/home'); await p.click('.room-card:has-text("Recepção")'); await p.waitForTimeout(800);
    await p.evaluate(async () => {
      const api = await import('./js/api.js');
      const items = await api.select('items');
      const shifts = await api.select('shifts');
      const it = items.find((i) => i.description.startsWith('Varrer'));
      const e = await api.queueMark({ item: it, date: '2026-12-16', shiftId: shifts.find((s) => s.code === 'M').id, status: 'not_done', note: 'marcação antiga de outro aparelho' });
      // reescreve a hora da marcação para 1h antes (como se tivesse sido feita offline em outro celular)
      const all = await new Promise((res) => { const r = indexedDB.open('cf-local'); r.onsuccess = () => res(r.result); });
      await api.sync();
      return e.id;
    });
    // o teste acima marca agora (mais recente) - então fazemos o caso inverso explicitamente:
    const outcome = await p.evaluate(async () => {
      const be = (await import('./js/api.js')).getBackend();
      const items = await be.select('items'); const shifts = await be.select('shifts');
      const it = items.find((i) => i.description.startsWith('Varrer'));
      const r = await be.rpc('sync_mark', { p: { id: crypto.randomUUID(), item_id: it.id, date: '2026-12-16', shift_id: shifts.find((s) => s.code === 'M').id,
        status: 'na', note: 'outro aparelho (offline, mais antigo)', marked_at: new Date(Date.now() - 3600e3).toISOString(), device_id: 'aparelho-2' } });
      const hist = await be.select('mark_history', { eq: { item_id: it.id, date: '2026-12-16', shift_id: shifts.find((s) => s.code === 'M').id } });
      return { outcome: r.outcome, final: r.mark.status, hist: hist.map((h) => h.outcome) };
    });
    assert(outcome.outcome === 'superseded' && outcome.final === 'not_done', 'mais antiga perde: ' + JSON.stringify(outcome));
    assert(outcome.hist.length === 3 && outcome.hist.filter((x) => x === 'superseded').length === 1, 'histórico completo: ' + JSON.stringify(outcome));
  });

  await check('Executor não vê menus de gestão (grade, relatórios, cadastros)', async () => {
    const nav = await p.textContent('.sidenav');
    assert(!nav.includes('Relatórios') && !nav.includes('Funcionários'), 'menu restrito: ' + nav);
    await go('#/reports'); assert(!p.url().includes('reports'), 'relatórios bloqueado');
  });
  await check('Executor sai da conta', async () => { await logout(); assert(p.url().includes('#/login'), 'voltou ao login'); });

  // ---------------- LÍDER ----------------
  await check('Líder recebe aviso de turno fechado com pendências', async () => {
    await loginEmail('lider@demo.com');
    const bell = await p.textContent('#bell-count');
    assert(Number(bell) >= 1, 'contador de notificações: ' + bell);
    await go('#/notifications');
    const t = await view();
    assert(t.includes('Turno fechado com pendências') && t.includes('Recepção — Tarde (16/12/2026): 2 item(ns)'), 'notificação recente: ' + t.slice(0, 500));
    await shot('05-notificacoes-lider');
  });

  await check('Lista de pendências e resolução pelo líder', async () => {
    await go('#/pendencies');
    const before = (await p.$$('[data-resolve]')).length;
    assert(before >= 2, 'pendências abertas: ' + before);
    await p.click('[data-resolve]'); await p.waitForSelector('.modal');
    await p.fill('.modal textarea', 'Executado pela equipe volante');
    await p.click('.modal .btn-primary'); await p.waitForTimeout(1000);
    assert((await p.$$('[data-resolve]')).length === before - 1, 'uma pendência resolvida');
    assert((await view()).includes('Não conformidades'), 'lista de não conformidades');
    await shot('06-pendencias');
  });

  await check('Grade mensal: domingos/feriados em cinza; toque na célula mostra quem marcou e quando', async () => {
    await go('#/grid'); await p.waitForTimeout(800);
    const offCount = await p.$$eval('th.day.off', (x) => x.length);
    assert(offCount >= 4 + 1, 'domingos + Natal em cinza: ' + offCount);
    const xmas = await p.getAttribute('th.day[title*="25/12/2026"]', 'class');
    assert(xmas.includes('off'), 'Natal em cinza');
    await shot('07-grade-mensal');
    await p.click('td.c-done >> nth=0'); await p.waitForSelector('.modal');
    const t = await p.textContent('.modal-body');
    assert(t.includes('Marcado por') && /\d\d\/\d\d\/2026 \d\d:\d\d/.test(t), 'detalhe da célula: ' + t);
    await shot('08-detalhe-celula');
    await p.click('.modal [data-close]');
    // histórico de conflito visível
    const cell = p.locator(`td.c[data-d="2026-12-16"]`).first();
    await cell.click(); await p.waitForSelector('.modal');
    const h = await p.textContent('.modal-body');
    assert(h.includes('Histórico de marcações') && h.includes('substituída'), 'histórico com conflito: ' + h.slice(0, 300));
    await p.click('.modal [data-close]');
  });

  await check('Semana sem assinatura fica destacada; líder assina na tela', async () => {
    const room2 = await p.$eval('#room option:nth-child(2)', (o) => o.value);
    await go(`#/grid?room=${room2}&month=2026-12`); await p.waitForTimeout(800);
    const unsigned = await p.$$eval('td.sig.unsigned', (x) => x.length);
    assert(unsigned >= 1, 'semana passada sem assinatura destacada');
    await p.click('td.sig.unsigned [data-sign]'); await p.waitForSelector('.modal canvas');
    await p.click('.modal .btn-primary'); await p.waitForTimeout(300);
    assert((await toastText()).includes('assinatura'), 'exige desenho');
    const box = await (await p.$('.modal canvas')).boundingBox();
    await p.mouse.move(box.x + 30, box.y + 120); await p.mouse.down();
    for (let i = 0; i < 12; i++) await p.mouse.move(box.x + 40 + i * 25, box.y + 60 + Math.sin(i) * 40, { steps: 3 });
    await p.mouse.up();
    await p.click('.modal .btn-primary'); await p.waitForTimeout(1200);
    assert((await p.$$('td.sig.unsigned')).length === unsigned - 1, 'semana assinada');
    const sig = await p.textContent('td.sig.signed');
    assert(sig.includes('Roberto Lima') && /\d\d\/12\/2026/.test(sig), 'nome e data na assinatura: ' + sig);
    await shot('09-grade-assinada');
  });

  await check('Exportar grade em PDF (layout da grade mensal)', async () => {
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#pdf')]);
    const f = path.join(OUT, dl.suggestedFilename()); await dl.saveAs(f);
    const head = fs.readFileSync(f).subarray(0, 5).toString();
    assert(head === '%PDF-' && fs.statSync(f).size > 5000, 'PDF válido ' + f);
    console.log('    ' + path.basename(f) + ' ' + fs.statSync(f).size + ' bytes');
  });

  await check('Relatórios: % por sala, item, turno e período', async () => {
    await go('#/reports?from=2026-12-09&to=2026-12-16'); await p.waitForTimeout(1200);
    const t = await view();
    for (const s of ['Por sala', 'Por turno', 'Por item', 'Por dia', 'Pendências', 'Não conformidades']) assert(t.includes(s), 'seção ' + s);
    const pct = await p.textContent('.tile.big b');
    assert(/\d+,?\d*%/.test(pct), 'percentual geral: ' + pct);
    console.log('    conclusão geral no período: ' + pct);
    await shot('10-relatorios');
  });

  await check('Exportar relatório em Excel (.xlsx)', async () => {
    const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('#xlsx')]);
    const f = path.join(OUT, dl.suggestedFilename()); await dl.saveAs(f);
    const head = fs.readFileSync(f).subarray(0, 2).toString();
    assert(head === 'PK' && fs.statSync(f).size > 8000, 'xlsx válido');
    console.log('    ' + path.basename(f) + ' ' + fs.statSync(f).size + ' bytes');
  });
  await check('Líder não acessa cadastros do administrador', async () => {
    await go('#/admin/users'); assert(!p.url().includes('admin/users'), 'bloqueado');
  });
  await logout();

  // ---------------- ADMINISTRADOR DA EMPRESA ----------------
  await check('Admin cadastra sala, item (crítico/semanal), turno e vê QR code', async () => {
    await loginEmail('admin@demo.com');
    await go('#/admin/rooms');
    await p.click('#new'); await p.fill('.modal input[name=name]', 'Copa'); await p.fill('.modal input[name=responsible_name]', 'Sandra');
    await p.click('.modal .btn-primary'); await p.waitForTimeout(800);
    assert((await view()).includes('Copa'), 'sala criada');
    await p.click('tr:has-text("Copa") [data-qr]'); await p.waitForSelector('.modal svg');
    await shot('11-qr-code'); await p.click('.modal [data-close]');
    await p.click('tr:has-text("Copa") a:has-text("editar")'); await p.waitForTimeout(800);
    await p.click('#new'); await p.fill('.modal input[name=description]', 'Higienizar geladeira');
    await p.selectOption('.modal select[name=frequency]', 'weekly'); await p.selectOption('.modal select[name=weekday]', '3');
    await p.check('.modal input[name=critical]');
    await p.click('.modal .btn-primary'); await p.waitForTimeout(800);
    const t = await view();
    assert(t.includes('Higienizar geladeira') && t.includes('Semanal (Quarta)') && t.includes('Sim (foto)'), 'item criado: ' + t.slice(0, 300));
  });

  await check('Desativar em vez de apagar (sala some do checklist, histórico fica)', async () => {
    await go('#/admin/rooms');
    await p.click('tr:has-text("Copa") [data-toggle]'); await p.waitForTimeout(800);
    assert((await p.textContent('tr:has-text("Copa")')).includes('Inativa'), 'inativa');
    await go('#/home'); assert(!(await view()).includes('Copa'), 'não aparece no início');
    await go('#/admin/rooms'); await p.click('tr:has-text("Copa") [data-toggle]'); await p.waitForTimeout(600);
  });

  await check('Admin cria executor com PIN (guardado como hash)', async () => {
    await go('#/admin/users');
    await p.click('#new'); await p.fill('.modal input[name=full_name]', 'Carlos Pereira');
    await p.fill('.modal input[name=login_code]', 'E09'); await p.fill('.modal input[name=pin]', '2468');
    const t0 = Date.now();
    await p.click('.modal .btn-primary');
    await p.waitForSelector('main :text("Carlos Pereira")', { timeout: 15000 });
    console.log(`    salvo em ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    assert((await view()).includes('Carlos Pereira'), 'funcionário criado');
    const stored = await p.evaluate(() => new Promise((res) => { const r = indexedDB.open('cf-demo-server'); r.onsuccess = () => { const q = r.result.transaction('state').objectStore('state').get('db'); q.onsuccess = () => res(JSON.stringify(q.result.tables.profile_pins)); }; }));
    assert(!stored.includes('"2468"') && stored.includes('pbkdf2$'), 'PIN não fica em texto puro');
  });

  await check('Personalização: nome, cores e logo da empresa cliente', async () => {
    await go('#/admin/company');
    await p.setInputFiles('#logo', path.join(__dirname, '../../www/img/icon-192.png'));
    await p.waitForTimeout(1800);
    await p.fill('#cf input[name=name]', 'Limpeza Modelo S.A.');
    await p.evaluate(() => { const i = document.querySelector('#cf input[name=primary_color]'); i.value = '#0b7a75'; });
    await p.click('#cf button.btn-primary'); await p.waitForTimeout(1500);
    const brand = await p.textContent('.brand-name');
    const color = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim());
    assert(brand.includes('Limpeza Modelo') && color === '#0b7a75', `marca aplicada: ${brand} ${color}`);
    assert(await p.$('.brand-logo'), 'logo no cabeçalho');
    await shot('12-empresa-personalizada');
  });
  await logout();

  // ---------------- ISOLAMENTO ----------------
  await check('Isolamento: outra empresa não vê dados da empresa demo', async () => {
    await loginEmail('admin@outra.com');
    const t = await view();
    assert(t.includes('Sala Reservada') && !t.includes('Recepção') && !t.includes('Banheiro'), 'isolado: ' + t.slice(0, 300));
    const leaked = await p.evaluate(async () => {
      const be = (await import('./js/api.js')).getBackend();
      return { marks: (await be.select('marks')).length, profiles: (await be.select('profiles')).map((x) => x.full_name) };
    });
    assert(leaked.marks === 0 && leaked.profiles.length === 1, 'consulta direta isolada: ' + JSON.stringify(leaked));
  });
  await logout();

  // ---------------- ADMINISTRADOR DO SISTEMA ----------------
  await check('Admin do sistema configura planos (preço e limites) sem valores pré-definidos', async () => {
    await loginEmail('root@plataforma.com');
    assert(p.url().includes('#/platform'), 'painel da plataforma');
    const t = await view();
    assert(t.includes('A definir') && t.includes('Ilimitado'), 'plano demo sem valores inventados');
    await p.click('[data-plan]'); await p.waitForSelector('.modal');
    await p.fill('.modal input[name=max_rooms]', '3');
    await p.click('.modal .btn-primary'); await p.waitForTimeout(1000);
    await shot('13-plataforma');
  });
  await logout();
  await check('Limite de salas do plano é aplicado', async () => {
    await loginEmail('admin@demo.com');
    await go('#/admin/rooms');
    await p.click('#new'); await p.fill('.modal input[name=name]', 'Sala extra'); await p.click('.modal .btn-primary'); await p.waitForTimeout(1000);
    assert((await toastText()).includes('Limite de salas do plano atingido'), 'limite: ' + await toastText());
    await p.click('.modal [data-close]');
  });

  // ---------------- CELULAR ----------------
  await check('Layout no celular (360×740)', async () => {
    await p.setViewportSize({ width: 360, height: 740 });
    await go('#/home'); await p.click('.room-card >> nth=0'); await p.waitForTimeout(800);
    await shot('14-celular-checklist');
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert(!overflow, 'sem rolagem horizontal');
    await go('#/grid'); await p.waitForTimeout(800); await shot('15-celular-grade');
  });

  await check('Sem erros de JavaScript no console', async () => { assert(!errors.length, errors.join('\n')); });
  await browser.close();
  console.log(`\n${results.filter((r) => r[0] === 'OK').length}/${results.length} verificações OK`);
})().catch(async (e) => { console.error('\nINTERROMPIDO:', e.message); process.exit(1); });
