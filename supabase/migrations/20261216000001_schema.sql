-- =====================================================================
-- Checklist de Limpeza e Manutenção (SaaS multiempresa)
-- Esquema principal: tabelas, funções auxiliares, RLS e Storage.
-- Todas as tabelas do schema public têm RLS habilitado.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
grant usage on schema private to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Planos (configurados pelo administrador do sistema; sem valores fixos)
-- ---------------------------------------------------------------------
create table public.plans (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  description   text,
  price_cents   integer check (price_cents is null or price_cents >= 0),  -- null = a definir
  currency      text not null default 'BRL',
  max_rooms     integer check (max_rooms is null or max_rooms > 0),       -- null = sem limite
  max_users     integer check (max_users is null or max_users > 0),       -- null = sem limite
  is_default    boolean not null default false,  -- plano atribuído a novas empresas
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);
create unique index plans_one_default on public.plans (is_default) where is_default;

create table public.platform_admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Empresas clientes (tenants)
-- ---------------------------------------------------------------------
create table public.companies (
  id                 uuid primary key default gen_random_uuid(),
  name               text not null check (length(trim(name)) > 1),
  slug               text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,39}$'), -- código da empresa (login por PIN)
  logo_url           text,
  primary_color      text not null default '#1d5fa8' check (primary_color ~ '^#[0-9a-fA-F]{6}$'),
  accent_color       text not null default '#2e9d6a' check (accent_color  ~ '^#[0-9a-fA-F]{6}$'),
  plan_id            uuid references public.plans(id),
  status             text not null default 'trial' check (status in ('trial','active','suspended','canceled')),
  subscription_until date,
  timezone           text not null default 'America/Sao_Paulo',
  gray_sundays       boolean not null default true,
  gray_saturdays     boolean not null default false,
  created_at         timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Perfis (funcionários). id = auth.users.id
-- ---------------------------------------------------------------------
create table public.profiles (
  id                 uuid primary key references auth.users(id) on delete cascade,
  company_id         uuid not null references public.companies(id),
  full_name          text not null,
  email              text,
  role               text not null check (role in ('admin','leader','executor')),
  login_code         text check (login_code ~ '^[A-Za-z0-9._-]{2,30}$'), -- matrícula p/ login por PIN
  has_pin            boolean not null default false,
  notify_shift_start boolean not null default false,
  active             boolean not null default true,
  created_at         timestamptz not null default now(),
  unique (company_id, login_code)
);
create index on public.profiles (company_id);

-- Segredos do PIN ficam numa tabela sem nenhuma policy: invisível pela API.
create table public.profile_pins (
  user_id         uuid primary key references public.profiles(id) on delete cascade,
  pin_hash        text not null,           -- bcrypt (pgcrypto crypt/gen_salt('bf'))
  failed_attempts integer not null default 0,
  locked_until    timestamptz,
  updated_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Cadastros
-- ---------------------------------------------------------------------
create table public.shifts (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  code       text not null check (code ~ '^[A-Z0-9]{1,3}$'),
  name       text not null,
  start_time time not null,
  end_time   time not null,
  sort       integer not null default 0,
  active     boolean not null default true,
  unique (company_id, code)
);

create table public.rooms (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies(id),
  name             text not null,
  responsible_name text,
  responsible_id   uuid references public.profiles(id),
  qr_token         text not null unique default encode(extensions.gen_random_bytes(9), 'hex'),
  qr_enabled       boolean not null default true,
  sort             integer not null default 0,
  active           boolean not null default true,
  created_at       timestamptz not null default now()
);
create index on public.rooms (company_id);

create table public.items (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id),
  room_id     uuid not null references public.rooms(id),
  description text not null,
  frequency   text not null check (frequency in ('daily','weekly','monthly')),
  weekday     smallint check (weekday between 0 and 6),   -- semanal: 0=domingo .. 6=sábado
  month_day   smallint check (month_day between 1 and 31),-- mensal: dia do mês
  shift_ids   uuid[] not null default '{}',               -- turnos em que o item aparece
  critical    boolean not null default false,             -- exige foto ao marcar "feito"
  sort        integer not null default 0,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  check (frequency <> 'weekly'  or weekday   is not null),
  check (frequency <> 'monthly' or month_day is not null),
  check (cardinality(shift_ids) > 0)
);
create index on public.items (room_id);
create index on public.items (company_id);

create table public.holidays (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  date       date not null,
  name       text not null,
  unique (company_id, date)
);

-- ---------------------------------------------------------------------
-- Operação
-- ---------------------------------------------------------------------
create table public.marks (
  id             uuid primary key,               -- gerado no aparelho
  company_id     uuid not null references public.companies(id),
  room_id        uuid not null references public.rooms(id),
  item_id        uuid not null references public.items(id),
  date           date not null,
  shift_id       uuid not null references public.shifts(id),
  status         text not null check (status in ('done','not_done','na')),
  note           text,
  photo_path     text,
  marked_by      uuid not null references public.profiles(id),
  marked_by_name text not null,
  marked_at      timestamptz not null,           -- hora da marcação no aparelho
  received_at    timestamptz not null default now(),
  device_id      text,
  after_close    boolean not null default false,
  unique (item_id, date, shift_id)
);
create index on public.marks (company_id, date);
create index on public.marks (room_id, date);

-- Histórico completo: toda marcação recebida fica registrada (inclusive a que perdeu o conflito).
create table public.mark_history (
  id             bigint generated always as identity primary key,
  client_id      uuid not null,
  company_id     uuid not null references public.companies(id),
  room_id        uuid not null,
  item_id        uuid not null,
  date           date not null,
  shift_id       uuid not null,
  status         text not null,
  note           text,
  photo_path     text,
  marked_by      uuid not null,
  marked_by_name text not null,
  marked_at      timestamptz not null,
  received_at    timestamptz not null default now(),
  device_id      text,
  outcome        text not null check (outcome in ('applied','superseded'))
);
create index on public.mark_history (item_id, date, shift_id);
create index on public.mark_history (company_id, date);

create table public.shift_closures (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies(id),
  room_id        uuid not null references public.rooms(id),
  date           date not null,
  shift_id       uuid not null references public.shifts(id),
  closed_by      uuid references public.profiles(id),
  closed_by_name text not null,
  closed_at      timestamptz not null default now(),
  auto           boolean not null default false,
  total_items    integer not null,
  done_count     integer not null,
  pending_count  integer not null,
  unique (room_id, date, shift_id)
);
create index on public.shift_closures (company_id, date);

create table public.pendencies (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies(id),
  room_id         uuid not null references public.rooms(id),
  item_id         uuid not null references public.items(id),
  date            date not null,
  shift_id        uuid not null references public.shifts(id),
  closure_id      uuid references public.shift_closures(id),
  status          text not null default 'open' check (status in ('open','resolved')),
  resolved_by     uuid references public.profiles(id),
  resolved_by_name text,
  resolved_at     timestamptz,
  resolution_note text,
  created_at      timestamptz not null default now(),
  unique (item_id, date, shift_id)
);
create index on public.pendencies (company_id, status);

create table public.week_signatures (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies(id),
  room_id        uuid not null references public.rooms(id),
  week_start     date not null check (extract(isodow from week_start) = 1), -- segunda-feira
  signer_id      uuid not null references public.profiles(id),
  signer_name    text not null,
  signed_at      timestamptz not null default now(),
  signature_png  text not null check (signature_png like 'data:image/png;base64,%' and length(signature_png) < 400000),
  note           text,
  unique (room_id, week_start)
);

create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  type       text not null,
  title      text not null,
  body       text,
  data       jsonb not null default '{}',
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
create index on public.notifications (user_id, read_at);

create table public.consents (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id) on delete cascade,
  company_id      uuid references public.companies(id),
  terms_version   text not null,
  privacy_version text not null,
  accepted_at     timestamptz not null default now(),
  user_agent      text
);
create index on public.consents (user_id);

-- =====================================================================
-- Funções auxiliares (schema private: não expostas pela API REST)
-- =====================================================================
create or replace function private.my_company_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select company_id from public.profiles where id = (select auth.uid()) and active
$$;

create or replace function private.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = (select auth.uid()) and active
$$;

create or replace function private.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins where user_id = (select auth.uid()))
$$;

create or replace function private.is_company_admin(p_company uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles
                 where id = (select auth.uid()) and company_id = p_company and role = 'admin' and active)
$$;

create or replace function private.is_company_manager(p_company uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles
                 where id = (select auth.uid()) and company_id = p_company and role in ('admin','leader') and active)
$$;

grant execute on all functions in schema private to authenticated;

-- Dia "cinza" (domingo/sábado configurável ou feriado): nenhum item é devido.
create or replace function private.is_off_day(p_company uuid, p_date date) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.holidays h where h.company_id = p_company and h.date = p_date)
      or exists (select 1 from public.companies c where c.id = p_company and (
            (c.gray_sundays   and extract(dow from p_date) = 0) or
            (c.gray_saturdays and extract(dow from p_date) = 6)))
$$;

-- Item devido na data (periodicidade), sem considerar dia cinza.
create or replace function private.item_due_on(p_frequency text, p_weekday smallint, p_month_day smallint, p_date date)
returns boolean language sql immutable set search_path = '' as $$
  select case p_frequency
    when 'daily'   then true
    when 'weekly'  then extract(dow from p_date) = p_weekday
    when 'monthly' then extract(day from p_date) =
                        least(p_month_day, extract(day from (date_trunc('month', p_date) + interval '1 month - 1 day'))::int)
    else false end
$$;

-- =====================================================================
-- Gatilhos de integridade e limites de plano
-- =====================================================================
create or replace function private.check_plan_limits() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_limit int; v_count int; v_status text;
begin
  select c.status into v_status from public.companies c where c.id = new.company_id;
  if v_status in ('suspended','canceled') then
    raise exception 'Assinatura da empresa está %.', v_status using errcode = 'P0001';
  end if;
  if not new.active then return new; end if;
  if tg_op = 'UPDATE' and old.active then return new; end if;

  if tg_table_name = 'rooms' then
    select p.max_rooms into v_limit from public.companies c join public.plans p on p.id = c.plan_id where c.id = new.company_id;
    select count(*) into v_count from public.rooms where company_id = new.company_id and active and id <> new.id;
    if v_limit is not null and v_count >= v_limit then
      raise exception 'Limite de salas do plano atingido (%).', v_limit using errcode = 'P0001';
    end if;
  else
    select p.max_users into v_limit from public.companies c join public.plans p on p.id = c.plan_id where c.id = new.company_id;
    select count(*) into v_count from public.profiles where company_id = new.company_id and active and id <> new.id;
    if v_limit is not null and v_count >= v_limit then
      raise exception 'Limite de usuários do plano atingido (%).', v_limit using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;

create trigger rooms_plan_limit    before insert or update of active on public.rooms    for each row execute function private.check_plan_limits();
create trigger profiles_plan_limit before insert or update of active on public.profiles for each row execute function private.check_plan_limits();

-- Itens: sala e turnos precisam ser da mesma empresa.
create or replace function private.check_item_refs() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.rooms r where r.id = new.room_id and r.company_id = new.company_id) then
    raise exception 'Sala inválida para esta empresa.';
  end if;
  if exists (select 1 from unnest(new.shift_ids) s(id)
             where not exists (select 1 from public.shifts t where t.id = s.id and t.company_id = new.company_id)) then
    raise exception 'Turno inválido para esta empresa.';
  end if;
  return new;
end $$;
create trigger items_refs before insert or update on public.items for each row execute function private.check_item_refs();

-- Responsável da sala deve ser da mesma empresa.
create or replace function private.check_room_refs() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.responsible_id is not null and not exists
     (select 1 from public.profiles p where p.id = new.responsible_id and p.company_id = new.company_id) then
    raise exception 'Responsável inválido para esta empresa.';
  end if;
  return new;
end $$;
create trigger rooms_refs before insert or update on public.rooms for each row execute function private.check_room_refs();

-- Empresa: campos comerciais só pelo administrador do sistema.
create or replace function private.guard_company_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if private.is_platform_admin() or (select auth.uid()) is null then return new; end if;
  if new.plan_id is distinct from old.plan_id or new.status is distinct from old.status
     or new.subscription_until is distinct from old.subscription_until or new.slug is distinct from old.slug then
    raise exception 'Somente o administrador do sistema altera plano, status, validade ou código.';
  end if;
  return new;
end $$;
create trigger companies_guard before update on public.companies for each row execute function private.guard_company_update();

-- Perfil: empresa nunca muda; usuário comum só altera nome e preferência de lembrete.
create or replace function private.guard_profile_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then return new; end if; -- service_role / jobs
  if new.company_id <> old.company_id or new.id <> old.id or new.has_pin <> old.has_pin then
    raise exception 'Alteração não permitida.';
  end if;
  if private.is_company_admin(old.company_id) then
    if old.id = (select auth.uid()) and (new.role <> 'admin' or not new.active) then
      raise exception 'Você não pode remover seu próprio acesso de administrador.';
    end if;
    return new;
  end if;
  if new.role <> old.role or new.active <> old.active or new.login_code is distinct from old.login_code
     or new.email is distinct from old.email then
    raise exception 'Somente o administrador altera perfil, status ou matrícula.';
  end if;
  return new;
end $$;
create trigger profiles_guard before update on public.profiles for each row execute function private.guard_profile_update();

-- =====================================================================
-- RLS
-- =====================================================================
alter table public.plans           enable row level security;
alter table public.platform_admins enable row level security;
alter table public.companies       enable row level security;
alter table public.profiles        enable row level security;
alter table public.profile_pins    enable row level security;  -- sem policies: inacessível pela API
alter table public.shifts          enable row level security;
alter table public.rooms           enable row level security;
alter table public.items           enable row level security;
alter table public.holidays        enable row level security;
alter table public.marks           enable row level security;
alter table public.mark_history    enable row level security;
alter table public.shift_closures  enable row level security;
alter table public.pendencies      enable row level security;
alter table public.week_signatures enable row level security;
alter table public.notifications   enable row level security;
alter table public.consents        enable row level security;

-- Planos: todos os autenticados leem; só admin do sistema escreve.
create policy plans_read  on public.plans for select to authenticated using (true);
create policy plans_write on public.plans for all    to authenticated
  using (private.is_platform_admin()) with check (private.is_platform_admin());

create policy pa_read on public.platform_admins for select to authenticated using (user_id = (select auth.uid()));

-- Empresas
create policy companies_read on public.companies for select to authenticated
  using (id = private.my_company_id() or private.is_platform_admin());
create policy companies_update on public.companies for update to authenticated
  using (private.is_company_admin(id) or private.is_platform_admin())
  with check (private.is_company_admin(id) or private.is_platform_admin());

-- Perfis
create policy profiles_read on public.profiles for select to authenticated
  using (company_id = private.my_company_id() or id = (select auth.uid()) or private.is_platform_admin());
create policy profiles_update on public.profiles for update to authenticated
  using (private.is_company_admin(company_id) or id = (select auth.uid()))
  with check (private.is_company_admin(company_id) or id = (select auth.uid()));
-- inserção/remoção de usuários só pela Edge Function (service_role)

-- Cadastros da empresa: leitura por todos da empresa; escrita só pelo admin. Sem DELETE (desativar).
do $$
declare t text;
begin
  foreach t in array array['shifts','rooms','items'] loop
    execute format('create policy %1$s_read on public.%1$s for select to authenticated using (company_id = private.my_company_id())', t);
    execute format('create policy %1$s_insert on public.%1$s for insert to authenticated with check (private.is_company_admin(company_id))', t);
    execute format('create policy %1$s_update on public.%1$s for update to authenticated using (private.is_company_admin(company_id)) with check (private.is_company_admin(company_id))', t);
  end loop;
end $$;

create policy holidays_read   on public.holidays for select to authenticated using (company_id = private.my_company_id());
create policy holidays_write  on public.holidays for all    to authenticated
  using (private.is_company_admin(company_id)) with check (private.is_company_admin(company_id));

-- Marcações: leitura pela empresa; escrita apenas via RPC sync_mark.
create policy marks_read on public.marks for select to authenticated using (company_id = private.my_company_id());
create policy mark_history_read on public.mark_history for select to authenticated using (company_id = private.my_company_id());
create policy closures_read on public.shift_closures for select to authenticated using (company_id = private.my_company_id());

create policy pendencies_read on public.pendencies for select to authenticated using (company_id = private.my_company_id());
-- resolução via RPC resolve_pendency

create policy signatures_read on public.week_signatures for select to authenticated using (company_id = private.my_company_id());
-- assinatura via RPC sign_week (imutável)

create policy notifications_read   on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy notifications_update on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy consents_read   on public.consents for select to authenticated using (user_id = (select auth.uid()));
create policy consents_insert on public.consents for insert to authenticated with check (user_id = (select auth.uid()));

-- Privilégios de tabela (RLS filtra as linhas)
grant select on all tables in schema public to authenticated;
grant insert, update on public.shifts, public.rooms, public.items, public.companies, public.profiles,
                        public.notifications, public.plans to authenticated;
grant insert, update, delete on public.holidays, public.plans to authenticated;
grant insert on public.consents to authenticated;
revoke all on public.profile_pins from authenticated, anon;
revoke all on all tables in schema public from anon;
