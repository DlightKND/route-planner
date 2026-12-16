begin;

-- Корзина заданий. Как у заявок и выездов: удалённое задание лежит 7 дней,
-- его можно вернуть или удалить навсегда. Отмена остаётся отдельной стадией.
--
-- В корзину попадает только задание без выездов, стоянок и факта работ
-- (черновик, назначенное или отменённое). На время корзины задание считается
-- отменённым — все расчёты и планировщик уже пропускают отменённые задания,
-- а прежняя стадия хранится в deleted_status и возвращается при восстановлении.
alter table public.service_orders
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_status text;
create index if not exists service_orders_deleted_at_idx
  on public.service_orders (deleted_at) where deleted_at is not null;

-- Обычное чтение не видит удалённые задания: в досках, заявках, карточках
-- клиента и уведомлениях они исчезают без правок каждого запроса.
drop policy if exists orders_not_deleted on public.service_orders;
create policy orders_not_deleted on public.service_orders as restrictive
  for select to authenticated using (deleted_at is null);

create or replace function public.service_order_trash(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare o public.service_orders;
begin
  if coalesce(public.user_role(),'') not in ('admin','logist') then
    raise exception 'Недостаточно прав для удаления задания';
  end if;
  select * into o from public.service_orders where id = p_id for update;
  if not found or o.deleted_at is not null then
    raise exception 'Задание не найдено или уже в корзине';
  end if;
  if o.status not in ('draft','assigned','cancelled') then
    raise exception 'В корзину можно убрать черновик, назначенное или отменённое задание. Начатое задание сначала отмените или закройте';
  end if;
  if exists(select from public.trip_service_orders where order_id = p_id)
     or exists(select from public.trips where service_order_id = p_id)
     or exists(select from public.trip_stays where service_order_id = p_id) then
    raise exception 'Задание связано с выездом. Сначала уберите его из выезда — или оставьте задание отменённым';
  end if;
  if exists(select from fin.work_facts where task_id = p_id)
     or exists(select from fin.material_usage where task_id = p_id)
     or exists(select from fin.task_closures where task_id = p_id)
     or exists(select from fin.stay_task_hours where task_id = p_id)
     or exists(select from fin.task_presence where task_id = p_id)
     or exists(select from fin.trip_circles where task_id = p_id) then
    raise exception 'По заданию уже есть факт работ. Его можно только отменить';
  end if;
  update public.service_orders
     set deleted_status = status, status = 'cancelled', deleted_at = now(),
         revision = revision + 1, updated_at = now()
   where id = p_id;
end;
$$;

create or replace function public.trash_orders()
returns table(id uuid, number bigint, title text, deleted_at timestamptz, deleted_status text,
              job_number bigint, client_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(public.user_role(),'') not in ('admin','logist') then
    raise exception 'Недостаточно прав для просмотра корзины';
  end if;
  return query
    select o.id, o.number, o.title, o.deleted_at, o.deleted_status, j.number, c.name
      from public.service_orders o
      left join public.jobs j on j.id = o.job_id
      left join public.clients c on c.id = j.client_id
     where o.deleted_at is not null
     order by o.deleted_at desc;
end;
$$;

CREATE OR REPLACE FUNCTION public.trash_restore(p_kind text, p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if coalesce(public.user_role(),'') not in ('admin','logist') then
    raise exception 'Недостаточно прав для восстановления';
  end if;
  if p_kind = 'jobs' then
    update public.jobs set deleted_at = null where id = p_id and deleted_at is not null;
  elsif p_kind = 'trips' then
    update public.trips set deleted_at = null where id = p_id and deleted_at is not null;
  elsif p_kind = 'orders' then
    -- Прежняя стадия возвращается через обычные проверки: закрытая заявка
    -- не примет назначенное задание обратно.
    update public.service_orders
       set status = coalesce(deleted_status, 'cancelled'), deleted_status = null, deleted_at = null,
           revision = revision + 1, updated_at = now()
     where id = p_id and deleted_at is not null;
  else
    raise exception 'Неизвестный раздел корзины: %', p_kind;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.trash_delete_forever(p_kind text, p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if coalesce(public.user_role(),'') not in ('admin','logist') then
    raise exception 'Недостаточно прав для окончательного удаления';
  end if;
  if p_kind = 'jobs' then
    delete from public.jobs where id = p_id and deleted_at is not null;
  elsif p_kind = 'trips' then
    perform 1 from public.trips where id=p_id and deleted_at is not null for update;
    if not found then raise exception 'Выезд не находится в корзине'; end if;
    -- Исторические точки принадлежат выезду, хотя FK раньше только отвязывал
    -- их. При окончательном удалении корзина не оставляет анонимный трек.
    delete from public.vehicle_positions where trip_id = p_id;
    update public.vehicle_state set trip_id = null where trip_id = p_id;
    delete from public.trips where id = p_id and deleted_at is not null;
  elsif p_kind = 'orders' then
    perform 1 from public.service_orders where id=p_id and deleted_at is not null for update;
    if not found then raise exception 'Задание не находится в корзине'; end if;
    delete from public.planner_layouts where order_id = p_id;
    delete from public.service_orders where id = p_id and deleted_at is not null;
  else
    raise exception 'Неизвестный раздел корзины: %', p_kind;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.trash_purge_due()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  n_jobs integer := 0;
  n_trips integer := 0;
  n_orders integer := 0;
  skipped_jobs integer := 0;
  skipped_trips integer := 0;
  skipped_orders integer := 0;
  purged_job_ids uuid[] := '{}';
  purged_trip_ids uuid[] := '{}';
  purged_order_ids uuid[] := '{}';
  purged_photo_paths text[] := '{}';
  rec record;
  rec_photos text[];
  has_vehicle_state boolean := to_regclass('public.vehicle_state') is not null;
  has_job_photos boolean := to_regclass('public.job_photos') is not null;
begin
  if current_user not in ('postgres', 'supabase_admin', 'service_role')
     and coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'trash_purge_due вызывается только служебной функцией';
  end if;

  for rec in
    select id from public.trips
    where deleted_at <= now() - interval '7 days'
    order by deleted_at, id
  loop
    begin
      delete from public.vehicle_positions where trip_id = rec.id;
      if has_vehicle_state then
        execute 'update public.vehicle_state set trip_id = null where trip_id = $1' using rec.id;
      end if;
      delete from public.trips where id = rec.id;
      n_trips := n_trips + 1;
      purged_trip_ids := array_append(purged_trip_ids, rec.id);
    exception when foreign_key_violation then
      skipped_trips := skipped_trips + 1;
    end;
  end loop;

  for rec in
    select id from public.service_orders
    where deleted_at <= now() - interval '7 days'
    order by deleted_at, id
  loop
    begin
      delete from public.planner_layouts where order_id = rec.id;
      delete from public.service_orders where id = rec.id;
      n_orders := n_orders + 1;
      purged_order_ids := array_append(purged_order_ids, rec.id);
    exception when foreign_key_violation then
      skipped_orders := skipped_orders + 1;
    end;
  end loop;

  for rec in
    select id from public.jobs
    where deleted_at <= now() - interval '7 days'
    order by deleted_at, id
  loop
    begin
      rec_photos := '{}';
      if has_job_photos then
        execute $q$
          select coalesce(array_agg(path) filter (where path is not null and btrim(path) <> ''), '{}')
          from public.job_photos where job_id = $1
        $q$ into rec_photos using rec.id;
      end if;
      delete from public.jobs where id = rec.id;
      n_jobs := n_jobs + 1;
      purged_job_ids := array_append(purged_job_ids, rec.id);
      if cardinality(rec_photos) > 0 then
        purged_photo_paths := purged_photo_paths || rec_photos;
      end if;
    exception when foreign_key_violation then
      skipped_jobs := skipped_jobs + 1;
    end;
  end loop;

  return jsonb_build_object(
    'jobs', n_jobs,
    'trips', n_trips,
    'orders', n_orders,
    'skipped_jobs', skipped_jobs,
    'skipped_trips', skipped_trips,
    'skipped_orders', skipped_orders,
    'purged_job_ids', to_jsonb(purged_job_ids),
    'purged_trip_ids', to_jsonb(purged_trip_ids),
    'purged_order_ids', to_jsonb(purged_order_ids),
    'purged_photo_paths', to_jsonb(purged_photo_paths)
  );
end;
$function$;

revoke all on function public.service_order_trash(uuid) from public, anon;
revoke all on function public.trash_orders() from public, anon;
grant execute on function public.service_order_trash(uuid) to authenticated;
grant execute on function public.trash_orders() to authenticated;

commit;
