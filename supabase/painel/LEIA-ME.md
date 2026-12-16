# Instalar o Checklist Facilities no Supabase pelo painel

Projeto: `https://uanchyibinpuykczdpke.supabase.co`

## 1. Banco de dados

1. No painel do Supabase, abra **SQL Editor → New query**.
2. Cole todo o conteúdo de `1-instalar.sql` e clique em **Run**.
3. O resultado deve terminar com sucesso. Esse script cria:
   - as tabelas, com RLS em todas;
   - as funções;
   - os buckets de fotos e de logo;
   - o agendamento do fechamento automático dos turnos.
   Rode o script **uma vez só**, em projeto novo.

## 2. Funções (Edge Functions)

Repita os passos abaixo para cada função:

1. Vá em **Edge Functions → Deploy a new function → Via Editor**.
2. Dê o nome da função, apague o código de exemplo e cole o conteúdo do arquivo correspondente:

| Nome da função | Arquivo |
|---|---|
| `pin-login` | `2-funcao-pin-login.ts` |
| `admin-users` | `2-funcao-admin-users.ts` |

3. Clique em **Deploy**.
4. Na função **pin-login**, abra **Details** e **desligue "Enforce JWT verification"**. O executor entra só com o PIN, ainda sem sessão. Na `admin-users`, deixe essa opção ligada.

Não é preciso configurar nenhum segredo. O Supabase já fornece `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` às funções.

## 3. Login

1. Vá em **Authentication → URL Configuration**.
2. Preencha:
   - **Site URL:** `https://checklist-facilities.vercel.app`
   - **Redirect URLs:** `https://checklist-facilities.vercel.app/**`

## 4. Chave pública para o app

1. Vá em **Project Settings → API Keys**.
2. Copie a chave **anon** (ou a **publishable**, que começa com `sb_publishable_`) e mande para o Claude.

Nunca use a chave **service_role** no app.

## 5. Administrador do sistema

1. Vá em **Authentication → Users → Add user** e crie o seu usuário com e-mail e senha.
2. No SQL Editor, rode:
   ```sql
   insert into public.platform_admins (user_id)
   select id from auth.users where email = 'SEU-EMAIL-AQUI';
   ```
3. No app, entre com esse usuário e cadastre os planos: nome, preço e limites, marcando um deles como padrão. O app não vem com valores definidos.
