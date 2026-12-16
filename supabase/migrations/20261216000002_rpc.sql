-- =====================================================================
-- Funções RPC (regras de negócio que precisam ser atômicas no servidor)
-- =====================================================================

-- Cria a empresa do usuário recém-cadastrado e o torna administrador.
create or replace function public.create_company(p_name text, p_slug text, p_full_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_company uuid; v_plan uuid; v_email text;
begin
  if (select auth.uid()) is null then raise exception 'Não autenticado.'; end if;
  if exists (select 1 from public.profiles where id = (select auth.uid())) then
    raise exception 'Usuário já pertence a uma empresa.';
  end if;
  select id into v_plan from public.plans where is_default and active limit 1;
  select email into v_email from auth.users where id = (select auth.uid());
  insert into public.companies (name, slug, plan_id) values (trim(p_name), lower(trim(p_slug)), v_plan)
    returning id into v_company;
  insert into public.profiles (id, company_id, full_name, email, role)
    values ((select auth.uid()), v_company, trim(p_full_name), v_email, 'admin');
  insert into public.shifts (company_id, code, name, start_time, end_time, sort) values
    (v_company, 'M', 'Manhã', '06:00', '12:00', 1),
    (v_company, 'T', 'Tarde', '12:00', '18:00', 2);
  return v_company;
end $$;

-- Grava uma marcação vinda do aparelho (online ou fila offline).
-- Conflito: vence a marcação com marked_at mais recente; o histórico guarda todas.
create or replace function public.sync_mark(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_me public.profiles;
  v_item public.items;
  v_existing public.marks;
  v_marked_at timestamptz := (p->>'marked_at')::timestamptz;
  v_date date := (p->>'date')::date;
  v_shift uuid := (p->>'shift_id')::uuid;
  v_status text := p->>'status';
  v_photo text := nullif(p->>'photo_path', '');
  v_closed boolean;
  v_outcome text;
begin
  select * into v_me from public.profiles where id = v_uid and active;
  if v_me.id is null then raise exception 'Usuário inativo ou sem empresa.'; end if;
  if exists (select 1 from public.companies where id = v_me.company_id and status in ('suspended','canceled')) then
    raise exception 'Assinatura da empresa inativa.';
  end if;

  select * into v_item from public.items where id = (p->>'item_id')::uuid;
  if v_item.id is null or v_item.company_id <> v_me.company_id then raise exception 'Item inválido.'; end if;
  if not (v_shift = any (v_item.shift_ids)) then raise exception 'Turno inválido para o item.'; end if;
  if v_status not in ('done','not_done','na') then raise exception 'Status inválido.'; end if;
  if v_date > current_date + 1 or v_date < current_date - 31 then raise exception 'Data fora do período permitido.'; end if;
  if v_item.critical and v_status = 'done' and v_photo is null then
    raise exception 'Item crítico: foto obrigatória.';
  end if;
  if v_photo is not null and split_part(v_photo, '/', 1) <> v_me.company_id::text then
    raise exception 'Caminho de foto inválido.';
  end if;
  if v_marked_at is null or v_marked_at > now() + interval '10 minutes' then v_marked_at := now(); end if;

  select * into v_existing from public.marks
    where item_id = v_item.id and date = v_date and shift_id = v_shift for update;

  if v_existing.id is null or v_marked_at >= v_existing.marked_at then
    v_outcome := 'applied';
    select exists (select 1 from public.shift_closures where room_id = v_item.room_id and date = v_date and shift_id = v_shift)
      into v_closed;
    insert into public.marks as m (id, company_id, room_id, item_id, date, shift_id, status, note, photo_path,
                              marked_by, marked_by_name, marked_at, device_id, after_close)
    values ((p->>'id')::uuid, v_me.company_id, v_item.room_id, v_item.id, v_date, v_shift, v_status,
            nullif(p->>'note',''), v_photo, v_uid, v_me.full_name, v_marked_at, p->>'device_id', v_closed)
    on conflict (item_id, date, shift_id) do update set
      id = excluded.id, status = excluded.status, note = excluded.note,
      photo_path = coalesce(excluded.photo_path, case when excluded.status = m.status then m.photo_path end),
      marked_by = excluded.marked_by, marked_by_name = excluded.marked_by_name, marked_at = excluded.marked_at,
      received_at = now(), device_id = excluded.device_id, after_close = excluded.after_close;

    -- marcação tardia (ex.: sincronizou depois do fechamento) resolve a pendência aberta
    update public.pendencies set status = 'resolved', resolved_by = v_uid, resolved_by_name = v_me.full_name,
           resolved_at = now(), resolution_note = 'Marcado após o fechamento do turno (sincronização).'
     where item_id = v_item.id and date = v_date and shift_id = v_shift and status = 'open';
  else
    v_outcome := 'superseded';
  end if;

  insert into public.mark_history (client_id, company_id, room_id, item_id, date, shift_id, status, note, photo_path,
                                   marked_by, marked_by_name, marked_at, device_id, outcome)
  values ((p->>'id')::uuid, v_me.company_id, v_item.room_id, v_item.id, v_date, v_shift, v_status, nullif(p->>'note',''),
          v_photo, v_uid, v_me.full_name, v_marked_at, p->>'device_id', v_outcome);

  return jsonb_build_object('outcome', v_outcome,
    'mark', (select to_jsonb(m) from public.marks m where item_id = v_item.id and date = v_date and shift_id = v_shift));
end $$;

-- Lógica de fechamento (interna): registra o fechamento, cria pendências e avisa líderes.
create or replace function private.do_close_shift(p_room uuid, p_date date, p_shift uuid, p_by uuid, p_by_name text, p_auto boolean)
returns public.shift_closures language plpgsql security definer set search_path = '' as $$
declare v_room public.rooms; v_closure public.shift_closures; v_due uuid[]; v_total int; v_done int; v_pending int; v_shift_name text;
begin
  select * into v_room from public.rooms where id = p_room;
  select * into v_closure from public.shift_closures where room_id = p_room and date = p_date and shift_id = p_shift;
  if v_closure.id is not null then return v_closure; end if;

  select coalesce(array_agg(i.id), '{}') into v_due from public.items i
   where i.room_id = p_room and i.active and p_shift = any(i.shift_ids)
     and not private.is_off_day(v_room.company_id, p_date)
     and private.item_due_on(i.frequency, i.weekday, i.month_day, p_date);

  v_total := cardinality(v_due);
  select count(*) into v_done from public.marks m
    where m.item_id = any(v_due) and m.date = p_date and m.shift_id = p_shift;
  v_pending := v_total - v_done;

  insert into public.shift_closures (company_id, room_id, date, shift_id, closed_by, closed_by_name, auto,
                                     total_items, done_count, pending_count)
  values (v_room.company_id, p_room, p_date, p_shift, p_by, p_by_name, p_auto, v_total, v_done, v_pending)
  returning * into v_closure;

  insert into public.pendencies (company_id, room_id, item_id, date, shift_id, closure_id)
    select v_room.company_id, p_room, d.item_id, p_date, p_shift, v_closure.id from unnest(v_due) d(item_id)
     where not exists (select 1 from public.marks m where m.item_id = d.item_id and m.date = p_date and m.shift_id = p_shift)
    on conflict do nothing;

  if v_pending > 0 then
    select name into v_shift_name from public.shifts where id = p_shift;
    insert into public.notifications (company_id, user_id, type, title, body, data)
      select v_room.company_id, pr.id, 'shift_pending',
             'Turno fechado com pendências',
             format('%s — %s (%s): %s item(ns) sem marcação.', v_room.name, v_shift_name, to_char(p_date, 'DD/MM/YYYY'), v_pending),
             jsonb_build_object('room_id', p_room, 'date', p_date, 'shift_id', p_shift, 'closure_id', v_closure.id)
        from public.profiles pr
       where pr.company_id = v_room.company_id and pr.active and pr.role in ('leader','admin');
  end if;
  return v_closure;
end $$;

-- Fechamento manual do turno (executor, líder ou admin da empresa).
create or replace function public.close_shift(p_room uuid, p_date date, p_shift uuid)
returns public.shift_closures language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles;
begin
  select * into v_me from public.profiles where id = (select auth.uid()) and active;
  if v_me.id is null or not exists (select 1 from public.rooms where id = p_room and company_id = v_me.company_id)
     or not exists (select 1 from public.shifts where id = p_shift and company_id = v_me.company_id) then
    raise exception 'Sala ou turno inválido.';
  end if;
  if p_date > current_date + 1 then raise exception 'Não é possível fechar turno futuro.'; end if;
  return private.do_close_shift(p_room, p_date, p_shift, v_me.id, v_me.full_name, false);
end $$;

-- Fechamento automático dos turnos vencidos (agendar com pg_cron a cada 15 min).
create or replace function private.close_overdue_shifts() returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  for r in
    select ro.id room_id, s.id shift_id, (now() at time zone c.timezone)::date as local_date
      from public.rooms ro
      join public.companies c on c.id = ro.company_id and c.status in ('trial','active')
      join public.shifts s on s.company_id = ro.company_id and s.active
     where ro.active
       and (now() at time zone c.timezone)::time > s.end_time
       and not exists (select 1 from public.shift_closures sc
                        where sc.room_id = ro.id and sc.shift_id = s.id and sc.date = (now() at time zone c.timezone)::date)
  loop
    perform private.do_close_shift(r.room_id, r.local_date, r.shift_id, null, 'Fechamento automático', true);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function private.close_overdue_shifts() from authenticated;
revoke execute on function private.do_close_shift(uuid, date, uuid, uuid, text, boolean) from authenticated;

-- Líder/admin resolve uma pendência.
create or replace function public.resolve_pendency(p_id uuid, p_note text)
returns public.pendencies language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles; v_row public.pendencies;
begin
  select * into v_me from public.profiles where id = (select auth.uid()) and active and role in ('admin','leader');
  if v_me.id is null then raise exception 'Somente líder ou administrador.'; end if;
  update public.pendencies set status = 'resolved', resolved_by = v_me.id, resolved_by_name = v_me.full_name,
         resolved_at = now(), resolution_note = nullif(trim(p_note), '')
   where id = p_id and company_id = v_me.company_id and status = 'open'
  returning * into v_row;
  if v_row.id is null then raise exception 'Pendência não encontrada ou já resolvida.'; end if;
  return v_row;
end $$;

-- Assinatura semanal do líder (imutável).
create or replace function public.sign_week(p_room uuid, p_week_start date, p_signature text, p_note text default null)
returns public.week_signatures language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles; v_row public.week_signatures;
begin
  select * into v_me from public.profiles where id = (select auth.uid()) and active and role in ('admin','leader');
  if v_me.id is null then raise exception 'Somente líder ou administrador assina a semana.'; end if;
  if not exists (select 1 from public.rooms where id = p_room and company_id = v_me.company_id) then
    raise exception 'Sala inválida.';
  end if;
  if p_week_start > current_date then raise exception 'Semana ainda não começou.'; end if;
  insert into public.week_signatures (company_id, room_id, week_start, signer_id, signer_name, signature_png, note)
  values (v_me.company_id, p_room, p_week_start, v_me.id, v_me.full_name, p_signature, nullif(trim(p_note), ''))
  returning * into v_row;
  return v_row;
exception when unique_violation then
  raise exception 'Esta semana já foi assinada.';
end $$;

-- PIN: definir (admin da mesma empresa ou service_role) — guarda apenas o hash bcrypt.
create or replace function public.set_user_pin(p_user uuid, p_pin text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_company uuid;
begin
  select company_id into v_company from public.profiles where id = p_user;
  if v_company is null then raise exception 'Usuário não encontrado.'; end if;
  if (select auth.uid()) is not null and not private.is_company_admin(v_company) then
    raise exception 'Somente o administrador define PIN.';
  end if;
  if p_pin !~ '^[0-9]{4,6}$' then raise exception 'PIN deve ter de 4 a 6 dígitos.'; end if;
  insert into public.profile_pins (user_id, pin_hash) values (p_user, extensions.crypt(p_pin, extensions.gen_salt('bf', 10)))
  on conflict (user_id) do update set pin_hash = excluded.pin_hash, failed_attempts = 0, locked_until = null, updated_at = now();
  update public.profiles set has_pin = true where id = p_user;
end $$;

-- PIN: verificar (somente service_role, chamado pela Edge Function pin-login).
-- 5 tentativas erradas bloqueiam por 15 minutos.
create or replace function public.verify_pin(p_company_slug text, p_login_code text, p_pin text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_user uuid; v_pin public.profile_pins;
begin
  select p.id into v_user from public.profiles p join public.companies c on c.id = p.company_id
   where c.slug = lower(trim(p_company_slug)) and lower(p.login_code) = lower(trim(p_login_code))
     and p.active and c.status in ('trial','active');
  if v_user is null then return null; end if;
  select * into v_pin from public.profile_pins where user_id = v_user for update;
  if v_pin.user_id is null then return null; end if;
  if v_pin.locked_until is not null and v_pin.locked_until > now() then
    raise exception 'PIN bloqueado temporariamente. Tente mais tarde.';
  end if;
  if v_pin.pin_hash = extensions.crypt(p_pin, v_pin.pin_hash) then
    update public.profile_pins set failed_attempts = 0, locked_until = null where user_id = v_user;
    return v_user;
  end if;
  update public.profile_pins set failed_attempts = failed_attempts + 1,
         locked_until = case when failed_attempts + 1 >= 5 then now() + interval '15 minutes' end
   where user_id = v_user;
  return null;
end $$;
revoke execute on function public.verify_pin(text, text, text) from public, anon, authenticated;

-- Contagem de uso x limites do plano (tela de assinatura).
create or replace function public.company_usage()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'rooms', (select count(*) from public.rooms where company_id = private.my_company_id() and active),
    'users', (select count(*) from public.profiles where company_id = private.my_company_id() and active))
$$;

grant execute on function public.create_company(text, text, text), public.sync_mark(jsonb),
  public.close_shift(uuid, date, uuid), public.resolve_pendency(uuid, text), public.sign_week(uuid, date, text, text),
  public.set_user_pin(uuid, text), public.company_usage() to authenticated;
revoke execute on function public.create_company(text, text, text), public.sync_mark(jsonb),
  public.close_shift(uuid, date, uuid), public.resolve_pendency(uuid, text), public.sign_week(uuid, date, text, text),
  public.set_user_pin(uuid, text), public.company_usage() from anon;
grant execute on function public.verify_pin(text, text, text), public.set_user_pin(uuid, text) to service_role;

-- =====================================================================
-- Storage: fotos (privado, pasta = company_id) e logos (público)
-- =====================================================================
insert into storage.buckets (id, name, public) values ('photos', 'photos', false) on conflict (id) do nothing;
insert into storage.buckets (id, name, public) values ('branding', 'branding', true) on conflict (id) do nothing;

create policy photos_read on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = private.my_company_id()::text);
create policy photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = private.my_company_id()::text);

create policy branding_read on storage.objects for select to authenticated using (bucket_id = 'branding');
create policy branding_write on storage.objects for insert to authenticated
  with check (bucket_id = 'branding' and private.is_company_admin(((storage.foldername(name))[1])::uuid));
create policy branding_update on storage.objects for update to authenticated
  using (bucket_id = 'branding' and private.is_company_admin(((storage.foldername(name))[1])::uuid));

-- =====================================================================
-- Agendamento (habilite a extensão pg_cron no painel do Supabase e rode):
--   select cron.schedule('fechar-turnos', '*/15 * * * *', 'select private.close_overdue_shifts()');
-- =====================================================================
