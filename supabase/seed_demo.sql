-- =====================================================================
-- Dados de exemplo no Supabase: 2 salas, 10 itens e 1 semana de marcações.
-- Uso: crie a conta da empresa pelo app (tela "Criar conta da empresa"),
-- troque o código abaixo pelo código da empresa e rode no SQL Editor.
-- =====================================================================
do $$
declare
  v_slug text := 'demo';          -- <<< código da empresa criada no app
  v_company uuid; v_admin uuid; v_admin_name text;
  v_m uuid; v_t uuid; r1 uuid; r2 uuid;
  d date; s record; it record; v_status text; n int := 0;
begin
  select c.id into v_company from public.companies c where c.slug = v_slug;
  if v_company is null then raise exception 'Empresa % não encontrada', v_slug; end if;
  select id, full_name into v_admin, v_admin_name from public.profiles where company_id = v_company and role = 'admin' order by created_at limit 1;
  select id into v_m from public.shifts where company_id = v_company and code = 'M';
  select id into v_t from public.shifts where company_id = v_company and code = 'T';

  insert into public.rooms (company_id, name, responsible_name, sort) values (v_company, 'Recepção', 'Carla Souza', 1) returning id into r1;
  insert into public.rooms (company_id, name, responsible_name, sort) values (v_company, 'Banheiro Social — 1º andar', 'Marcos Oliveira', 2) returning id into r2;

  insert into public.items (company_id, room_id, description, frequency, weekday, month_day, shift_ids, critical, sort, created_at) values
    (v_company, r1, 'Varrer e passar pano úmido no piso', 'daily', null, null, array[v_m, v_t], false, 1, current_date - 7),
    (v_company, r1, 'Limpar balcão, mesas e cadeiras', 'daily', null, null, array[v_m, v_t], false, 2, current_date - 7),
    (v_company, r1, 'Esvaziar lixeiras e trocar sacos', 'daily', null, null, array[v_m, v_t], false, 3, current_date - 7),
    (v_company, r1, 'Limpar vidros e portas de vidro', 'weekly', 5, null, array[v_m], false, 4, current_date - 7),
    (v_company, r1, 'Limpar luminárias, forro e saídas de ar', 'monthly', null, 15, array[v_t], false, 5, current_date - 7),
    (v_company, r2, 'Higienizar vasos sanitários e mictórios', 'daily', null, null, array[v_m, v_t], true, 1, current_date - 7),
    (v_company, r2, 'Repor papel higiênico, papel toalha e sabonete', 'daily', null, null, array[v_m, v_t], false, 2, current_date - 7),
    (v_company, r2, 'Limpar pias, espelhos e bancadas', 'daily', null, null, array[v_m, v_t], false, 3, current_date - 7),
    (v_company, r2, 'Lavar paredes e divisórias', 'weekly', 3, null, array[v_t], false, 4, current_date - 7),
    (v_company, r2, 'Desinfecção geral com produto clorado', 'weekly', 1, null, array[v_m], true, 5, current_date - 7);

  for d in select generate_series(current_date - 7, current_date - 1, interval '1 day')::date loop
    for s in select * from public.shifts where company_id = v_company and code in ('M','T') loop
      for it in select i.* from public.items i where i.company_id = v_company and i.room_id in (r1, r2)
                  and s.id = any(i.shift_ids) and not private.is_off_day(v_company, d)
                  and private.item_due_on(i.frequency, i.weekday, i.month_day, d) loop
        n := n + 1;
        continue when n % 19 = 0;                       -- algumas ficam sem marcação (viram pendência)
        v_status := case when n % 13 = 0 then 'not_done' when n % 23 = 0 then 'na' else 'done' end;
        -- itens críticos "feitos" no exemplo ficam como "não aplicável" (o exemplo não tem fotos reais)
        if it.critical and v_status = 'done' then v_status := 'na'; end if;
        insert into public.marks (id, company_id, room_id, item_id, date, shift_id, status, note, marked_by, marked_by_name, marked_at, device_id)
        values (gen_random_uuid(), v_company, it.room_id, it.id, d, s.id, v_status,
                case v_status when 'not_done' then 'Falta de produto de limpeza' when 'na' then 'Exemplo sem foto' end,
                v_admin, v_admin_name, (d + s.start_time + interval '50 minutes'), 'seed');
      end loop;
      perform private.do_close_shift(r1, d, s.id, v_admin, v_admin_name, false);
      perform private.do_close_shift(r2, d, s.id, v_admin, v_admin_name, false);
    end loop;
  end loop;
  raise notice 'Exemplo criado: 2 salas, 10 itens, % marcações avaliadas.', n;
end $$;
