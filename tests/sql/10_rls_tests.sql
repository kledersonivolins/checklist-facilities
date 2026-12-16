-- Testes de isolamento multiempresa (RLS) e regras de negócio das RPCs.
-- Executar após 00_supabase_stub.sql e as migrações. Qualquer falha aborta com erro.
\set ON_ERROR_STOP 1
create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as $$
begin if not coalesce(cond,false) then raise exception 'FALHOU: %', msg; end if; raise notice 'ok - %', msg; end $$;
create or replace function pg_temp.as_user(u uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', u::text, true); execute 'set local role authenticated'; end $$;

-- ---------- preparação (como superusuário / service_role) ----------
insert into public.plans (id, name, max_rooms, max_users, is_default) values
  ('00000000-0000-0000-0000-0000000000a1', 'Plano teste', 2, 4, true);
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'admin-a@teste.local'),
  ('11111111-1111-1111-1111-111111111112', 'lider-a@teste.local'),
  ('11111111-1111-1111-1111-111111111113', 'exec-a@teste.local'),
  ('22222222-2222-2222-2222-222222222221', 'admin-b@teste.local'),
  ('99999999-9999-9999-9999-999999999999', 'root@teste.local');
insert into public.platform_admins values ('99999999-9999-9999-9999-999999999999');

begin;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select public.create_company('Empresa A', 'empresa-a', 'Ana Admin');
commit;
begin;
select pg_temp.as_user('22222222-2222-2222-2222-222222222221');
select public.create_company('Empresa B', 'empresa-b', 'Bruno Admin');
commit;

-- funcionários da empresa A (Edge Function faria isto com service_role)
insert into public.profiles (id, company_id, full_name, email, role, login_code)
select '11111111-1111-1111-1111-111111111112', id, 'Lia Líder', 'lider-a@teste.local', 'leader', 'L01' from public.companies where slug='empresa-a';
insert into public.profiles (id, company_id, full_name, email, role, login_code)
select '11111111-1111-1111-1111-111111111113', id, 'Edu Executor', 'exec-a@teste.local', 'executor', 'E01' from public.companies where slug='empresa-a';
select public.set_user_pin('11111111-1111-1111-1111-111111111113', '4321');

-- ---------- admin A cadastra sala e itens ----------
begin;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into public.rooms (id, company_id, name, responsible_name)
  select 'aaaaaaaa-0000-0000-0000-000000000001', private.my_company_id(), 'Recepção', 'Ana';
insert into public.items (id, company_id, room_id, description, frequency, shift_ids, critical, sort)
  select 'aaaaaaaa-1111-0000-0000-000000000001', private.my_company_id(), 'aaaaaaaa-0000-0000-0000-000000000001',
         'Limpar piso', 'daily', array_agg(id), false, 1 from public.shifts where company_id = private.my_company_id();
insert into public.items (id, company_id, room_id, description, frequency, shift_ids, critical, sort)
  select 'aaaaaaaa-1111-0000-0000-000000000002', private.my_company_id(), 'aaaaaaaa-0000-0000-0000-000000000001',
         'Higienizar banheiro', 'daily', array_agg(id), true, 2 from public.shifts where company_id = private.my_company_id();
commit;

-- ---------- isolamento: admin B não enxerga nem altera dados de A ----------
begin;
select pg_temp.as_user('22222222-2222-2222-2222-222222222221');
select pg_temp.ok((select count(*) from public.rooms) = 0, 'B não vê salas de A');
select pg_temp.ok((select count(*) from public.items) = 0, 'B não vê itens de A');
select pg_temp.ok((select count(*) from public.companies) = 1, 'B vê só a própria empresa');
select pg_temp.ok((select count(*) from public.profiles) = 1, 'B vê só os próprios funcionários');
update public.rooms set name = 'hack' where id = 'aaaaaaaa-0000-0000-0000-000000000001';
select pg_temp.ok((select count(*) from public.rooms where name='hack') = 0, 'B não altera sala de A');
commit;

select id as company_a from public.companies where slug='empresa-a' \gset
begin;
select set_config('test.company_a', :'company_a', true);
select pg_temp.as_user('22222222-2222-2222-2222-222222222221');
do $$ begin
  insert into public.rooms (company_id, name) values (current_setting('test.company_a')::uuid, 'invasão');
  raise exception 'FALHOU: B inseriu sala em A';
exception when insufficient_privilege or check_violation then raise notice 'ok - B não insere sala em A';
end $$;
do $$ begin
  perform public.sync_mark(jsonb_build_object('id', gen_random_uuid(), 'item_id','aaaaaaaa-1111-0000-0000-000000000001',
     'date', current_date, 'shift_id', (select id from public.shifts limit 1), 'status','done', 'marked_at', now()));
  raise exception 'FALHOU: B marcou item de A';
exception when raise_exception then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok - B não marca item de A (%)', sqlerrm;
end $$;
commit;

-- ---------- PIN nunca visível pela API ----------
begin;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
do $$ begin
  perform * from public.profile_pins;
  raise exception 'FALHOU: profile_pins legível';
exception when insufficient_privilege then raise notice 'ok - profile_pins inacessível';
end $$;
commit;
select pg_temp.ok((select pin_hash like '$2a$%' from public.profile_pins limit 1), 'PIN armazenado como hash bcrypt');
select pg_temp.ok(public.verify_pin('empresa-a', 'E01', '4321') = '11111111-1111-1111-1111-111111111113', 'PIN correto autentica');
select pg_temp.ok(public.verify_pin('empresa-a', 'E01', '0000') is null, 'PIN errado é recusado');
select pg_temp.ok(public.verify_pin('empresa-b', 'E01', '4321') is null, 'PIN não vale em outra empresa');

-- ---------- executor marca; conflito offline: o mais recente vence ----------
begin;
select pg_temp.as_user('11111111-1111-1111-1111-111111111113');
select public.sync_mark(jsonb_build_object('id', 'cccccccc-0000-0000-0000-000000000001', 'item_id','aaaaaaaa-1111-0000-0000-000000000001',
   'date', current_date, 'shift_id', (select id from public.shifts where code='M'), 'status','done',
   'marked_at', now() - interval '5 minutes', 'device_id','aparelho-1'));
-- marcação mais antiga chegando depois (veio de outro aparelho offline): perde
select pg_temp.ok(public.sync_mark(jsonb_build_object('id', 'cccccccc-0000-0000-0000-000000000002', 'item_id','aaaaaaaa-1111-0000-0000-000000000001',
   'date', current_date, 'shift_id', (select id from public.shifts where code='M'), 'status','not_done', 'note','sem produto',
   'marked_at', now() - interval '30 minutes', 'device_id','aparelho-2'))->>'outcome' = 'superseded', 'marcação mais antiga perde o conflito');
select pg_temp.ok((select status from public.marks where item_id='aaaaaaaa-1111-0000-0000-000000000001') = 'done', 'status final é o mais recente');
select pg_temp.ok((select count(*) from public.mark_history where item_id='aaaaaaaa-1111-0000-0000-000000000001') = 2, 'histórico guarda as duas');
-- item crítico sem foto é recusado
do $$ begin
  perform public.sync_mark(jsonb_build_object('id', gen_random_uuid(), 'item_id','aaaaaaaa-1111-0000-0000-000000000002',
     'date', current_date, 'shift_id', (select id from public.shifts where code='M'), 'status','done', 'marked_at', now()));
  raise exception 'FALHOU: crítico sem foto aceito';
exception when raise_exception then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok - crítico exige foto (%)', sqlerrm;
end $$;
-- executor não acessa escrita direta em marks
do $$ begin
  insert into public.marks (id, company_id, room_id, item_id, date, shift_id, status, marked_by, marked_by_name, marked_at)
  values (gen_random_uuid(), private.my_company_id(), 'aaaaaaaa-0000-0000-0000-000000000001','aaaaaaaa-1111-0000-0000-000000000001',
          current_date, (select id from public.shifts where code='T'), 'done', auth.uid(), 'x', now());
  raise exception 'FALHOU: insert direto em marks';
exception when insufficient_privilege then raise notice 'ok - escrita direta em marks bloqueada';
end $$;
-- executor não assina semana
do $$ begin
  perform public.sign_week('aaaaaaaa-0000-0000-0000-000000000001', date_trunc('week', current_date)::date, 'data:image/png;base64,AAAA');
  raise exception 'FALHOU: executor assinou';
exception when raise_exception then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok - executor não assina (%)', sqlerrm;
end $$;
-- fechamento do turno gera pendência do item crítico não marcado
select pg_temp.ok((public.close_shift('aaaaaaaa-0000-0000-0000-000000000001', current_date, (select id from public.shifts where code='M'))).pending_count
                  = case when private.is_off_day(private.my_company_id(), current_date) then 0 else 1 end, 'fechamento conta pendências');
commit;

-- ---------- líder: notificação, pendência, assinatura ----------
begin;
select pg_temp.as_user('11111111-1111-1111-1111-111111111112');
select pg_temp.ok((select count(*) from public.pendencies where status='open')
                  = (select count(*) from public.notifications), 'líder recebe aviso quando há pendência');
select public.resolve_pendency(id, 'Feito pelo líder') from public.pendencies where status='open';
select pg_temp.ok((select count(*) from public.pendencies where status='open') = 0, 'líder resolve pendência');
select pg_temp.ok((public.sign_week('aaaaaaaa-0000-0000-0000-000000000001', date_trunc('week', current_date)::date,
                   'data:image/png;base64,iVBORw0KGgo=')).signer_name = 'Lia Líder', 'líder assina semana com nome');
do $$ begin
  perform public.sign_week('aaaaaaaa-0000-0000-0000-000000000001', date_trunc('week', current_date)::date, 'data:image/png;base64,AA');
  raise exception 'FALHOU: assinou duas vezes';
exception when raise_exception then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok - assinatura é única/imutável (%)', sqlerrm;
end $$;
-- líder não muda o próprio papel
do $$ begin
  update public.profiles set role = 'admin' where id = auth.uid();
  raise exception 'FALHOU: líder virou admin';
exception when raise_exception then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok - líder não altera o próprio papel';
end $$;
commit;

-- ---------- limites de plano e campos comerciais ----------
begin;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into public.rooms (company_id, name) select private.my_company_id(), 'Sala 2';
do $$ begin
  insert into public.rooms (company_id, name) select private.my_company_id(), 'Sala 3';
  raise exception 'FALHOU: limite de salas ignorado';
exception when raise_exception then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok - limite de salas do plano (%)', sqlerrm;
end $$;
do $$ begin
  update public.companies set status = 'active' where id = private.my_company_id();
  raise exception 'FALHOU: admin cliente alterou status';
exception when raise_exception then
  if sqlerrm like 'FALHOU%' then raise; end if; raise notice 'ok - admin cliente não altera status/plano';
end $$;
update public.companies set primary_color = '#aa3300', name = 'Empresa A Ltda' where id = private.my_company_id();
select pg_temp.ok((select primary_color from public.companies) = '#aa3300', 'admin cliente altera cores e nome');
commit;

-- ---------- administrador do sistema ----------
begin;
select pg_temp.as_user('99999999-9999-9999-9999-999999999999');
select pg_temp.ok((select count(*) from public.companies) = 2, 'admin do sistema vê todas as empresas');
update public.plans set price_cents = null, max_rooms = 10 where is_default;
update public.companies set status = 'active' where slug = 'empresa-b';
select pg_temp.ok((select status from public.companies where slug='empresa-b') = 'active', 'admin do sistema altera status');
commit;

-- ---------- fechamento automático ----------
select private.close_overdue_shifts() >= 0;
select pg_temp.ok(true, 'TODOS OS TESTES SQL PASSARAM');
