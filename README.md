# Checklist Facilities — checklist de limpeza e manutenção (SaaS)

Substitui a folha plastificada da sala: itens com periodicidade e turnos, grade do mês,
assinatura semanal do líder e responsável pela sala. Multiempresa (dados isolados por RLS),
personalizável (nome, logo e cores do cliente), web + APK Android, funciona offline.

> "Checklist Facilities" é um nome provisório e neutro. Troque em `www/js/config.js`,
> `capacitor.config.json` e `www/manifest.webmanifest`.

## Estrutura

```
www/                     app (HTML + JavaScript puro, sem framework) — publicado no Vercel (ou Netlify) e empacotado no APK
  js/app.js              rotas (hash), layout, tema da empresa, notificações e lembretes
  js/api.js              camada de dados: cache offline + fila de envio (outbox) + sincronização
  js/backend/supabase.js backend real (Supabase)
  js/backend/demo.js     backend de demonstração no navegador (mesmas regras, dados de exemplo)
  js/views/*.js          telas
  js/export.js           PDF (layout da grade) e Excel (.xlsx)
  termos.html, privacidade.html   documentos LGPD (modelos para revisão jurídica)
supabase/migrations/     esquema, RLS em todas as tabelas, RPCs, Storage
supabase/functions/      Edge Functions: pin-login, admin-users
supabase/seed_demo.sql   dados de exemplo para o Supabase (2 salas, 10 itens, 1 semana)
android/                 projeto Capacitor (Android)
tests/sql/               testes de RLS/regras no Postgres
tests/e2e/               teste ponta a ponta (Playwright)
```

## Rodar localmente (modo demonstração)

Sem Supabase configurado, o app entra em **modo demonstração**: os dados de exemplo ficam
só no navegador/aparelho.

```bash
npm run serve        # http://localhost:8080
```

Acessos: `admin@demo.com` / `lider@demo.com` (senha `demo1234`); executor por PIN: empresa
`demo`, matrícula `E01`, PIN `1234`; administrador do sistema: `root@plataforma.com`;
outra empresa (para ver o isolamento): `admin@outra.com`.

## Supabase (produção)

1. Crie um projeto no Supabase (região São Paulo, se disponível).
2. Rode as migrações (`supabase db push` ou cole os dois arquivos de `supabase/migrations/` no SQL Editor, em ordem).
3. Publique as funções e defina os segredos:
   ```bash
   supabase functions deploy pin-login --no-verify-jwt
   supabase functions deploy admin-users
   supabase secrets set ALLOWED_ORIGINS="https://SEU-SITE.vercel.app,https://localhost"
   ```
4. Auth → URL Configuration: coloque a URL do site (Vercel). Se quiser cadastro sem confirmação de e-mail, desligue "Confirm email".
5. Ative a extensão **pg_cron** e agende o fechamento automático dos turnos:
   ```sql
   select cron.schedule('fechar-turnos', '*/15 * * * *', 'select private.close_overdue_shifts()');
   ```
6. Crie o administrador do sistema (depois de criar o usuário em Auth → Users):
   ```sql
   insert into public.platform_admins (user_id) values ('UUID-DO-USUARIO');
   ```
   Em seguida, no app, cadastre os planos (nome, preço, limites) e marque um como padrão.
7. Em `www/js/config.js`, preencha `supabaseUrl`, `supabaseAnonKey` e `publicAppUrl`.
8. Opcional: crie a empresa pelo app e rode `supabase/seed_demo.sql` para ter os dados de exemplo.

## Vercel

Site estático, sem build: `vercel.json` publica a pasta `www/` (sem instalação nem build) e define os cabeçalhos de segurança.

1. No Vercel: **Add New → Project → Import** este repositório do GitHub.
2. Deixe *Framework Preset* em **Other** e *Root Directory* na raiz (`./`). As demais opções vêm do `vercel.json`.
3. **Deploy**. Cada push na branch `main` publica de novo em produção.

## Netlify (alternativa)

Site estático, sem build: `netlify.toml` publica a pasta `www/`.

```bash
netlify deploy --dir=www          # rascunho
netlify deploy --dir=www --prod   # produção
```

## Android (Capacitor)

Requisitos: Node 24+, JDK 21, Android SDK (plataforma 37).

```bash
npx cap sync android
cd android && ./gradlew assembleDebug      # APK de teste: app/build/outputs/apk/debug/app-debug.apk
cd android && ./gradlew bundleRelease      # AAB (sem assinatura): app/build/outputs/bundle/release/app-release.aab
```

Para a Play Store, troque o `appId` em `capacitor.config.json` e `android/app/build.gradle` por um domínio seu,
crie a chave de upload e assine o AAB:

```bash
keytool -genkey -v -keystore upload.jks -keyalg RSA -keysize 4096 -validity 10000 -alias upload
jarsigner -keystore upload.jks android/app/build/outputs/bundle/release/app-release.aab upload
```

Guarde `upload.jks` e a senha fora do repositório. Na Play Console, use a assinatura de apps do Google Play.

## Testes

```bash
npm run test:sql     # Postgres local (porta 54329): RLS, PIN, conflito, limites, assinatura
npm run serve & npm run test:e2e   # fluxo completo no navegador (modo demonstração)
```

## Regras principais

- **Isolamento:** toda tabela tem `company_id` e RLS; funções auxiliares ficam no schema `private` (fora da API).
- **Escrita sensível só por RPC:** marcações (`sync_mark`), fechamento (`close_shift`), assinatura (`sign_week`), pendência (`resolve_pendency`).
- **PIN:** bcrypt (`pgcrypto`) numa tabela sem nenhuma policy; 5 erros bloqueiam por 15 min.
- **Offline:** marcações e fechamentos vão para uma fila no IndexedDB, com a foto. Ao reconectar, enviam em ordem. Se houver conflito, vence o `marked_at` mais recente e `mark_history` guarda todas as marcações.
- **Foto:** reduzida para no máximo 1280 px e JPEG 70% antes do envio. Itens críticos exigem foto para "feito".
- **Desativar, não apagar:** salas, itens, turnos e usuários não têm DELETE. Só feriados podem ser removidos.
- **Planos:** preço e limites são `null` até o administrador do sistema definir. `null` em limite significa ilimitado.
