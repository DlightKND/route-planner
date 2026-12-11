-- Единый путь плана выезда: связи «выезд — задание» и финансовые круги
-- не расходятся, каким бы путём ни сохраняли план.
--
-- Старый путь (dlight_private.trip_plan_save_tasks: «Изменить» выезда, карта)
-- пишет только public.trip_service_orders. Отложенный триггер на эту таблицу
-- в конце транзакции приводит круги в соответствие:
--   * задание добавлено, а кругов по нему в выезде не было —
--       черновик плана: черновой круг (fin.ensure_draft_circles);
--       запущенный план: фиксированный круг, как fin_circle_add_running;
--   * задание убрано —
--       черновой круг удаляется;
--       фиксированный круг отменяется с причиной; если по заданию уже есть
--       стоянки GPS, правка отклоняется (как в fin_circle_cancel).
-- Закрытый план (выезд принят) не трогается. Повторно вернуть отменённое
-- задание — по-прежнему fin_circle_add_running. Собственные операции этапа 5
-- сами создают и отменяют круги: к концу их транзакции триггер ничего не делает.

begin;

-- 1. Фиксированный круг для запущенного плана (та же логика, что fin_circle_add_running).
create function fin.add_running_circle(p_trip_id uuid, p_task_id uuid, p_actor uuid, p_reason text)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_trip public.trips;
  v_task public.service_orders;
  v_plan fin.trip_plans;
  v_before jsonb;
  v_work_ids uuid[];
  v_route_km numeric(10,2);
  v_drive_hours numeric(10,3);
  v_comp jsonb;
  v_cid uuid;
begin
  select * into v_trip from public.trips where id = p_trip_id;
  select * into v_task from public.service_orders where id = p_task_id;
  select * into v_plan from fin.trip_plans where trip_id = p_trip_id for update;
  v_before := fin.trip_snapshot_payload(p_trip_id);
  v_work_ids := fin.circle_default_work_ids(p_task_id);
  v_route_km := round(greatest(0, coalesce(fin.default_haversine_circle_km(p_task_id), 0)), 2);
  v_drive_hours := round(case when v_route_km > 0 then v_route_km / 60.0 else 0 end, 3);
  v_comp := fin.circle_compute(p_trip_id, p_task_id, null, v_work_ids, v_route_km, v_drive_hours,
    fin.circle_work_date(v_trip, v_task), 'haversine');

  insert into fin.trip_circles(
    trip_id, task_id, ordinal, state, plan_version,
    route_km, drive_hours, work_hours, people_count, work_date,
    days, nights, departure_at, return_at, duration_hours, layout_pieces,
    route_source, payer_profile_id, warranty,
    km_rate_snapshot, day_rate_snapshot, night_rate_snapshot,
    income_km, income_per_diem, income_lodging, income_total,
    fixed_at, updated_by
  ) values (
    p_trip_id, p_task_id,
    (select coalesce(max(ordinal) + 1, 0) from fin.trip_circles where trip_id = p_trip_id),
    'fixed'::fin.circle_state, v_plan.plan_version,
    (v_comp->>'route_km')::numeric, (v_comp->>'drive_hours')::numeric, (v_comp->>'work_hours')::numeric,
    (v_comp->>'people_count')::integer, (v_comp->>'work_date')::date,
    (v_comp->>'days')::integer, (v_comp->>'nights')::integer,
    (v_comp->>'departure_at')::timestamptz, (v_comp->>'return_at')::timestamptz,
    (v_comp->>'duration_hours')::numeric, v_comp->'layout_pieces',
    v_comp->>'route_source',
    nullif(v_comp->>'payer_profile_id', '')::uuid,
    coalesce((v_comp->>'warranty')::boolean, false),
    (v_comp->>'km_rate')::numeric, (v_comp->>'day_rate')::numeric, (v_comp->>'night_rate')::numeric,
    (v_comp->'income'->>'km')::numeric, (v_comp->'income'->>'per_diem')::numeric,
    (v_comp->'income'->>'lodging')::numeric, (v_comp->'income'->>'total')::numeric,
    now(), p_actor
  )
  returning id into v_cid;

  if cardinality(v_work_ids) > 0 then
    insert into fin.trip_circle_works(circle_id, work_id)
    select v_cid, wid from unnest(v_work_ids) as wid
    on conflict do nothing;
  end if;

  perform fin.trip_shares(p_trip_id);
  update fin.trip_plans set updated_at = now(), updated_by = p_actor, revision = revision + 1 where trip_id = p_trip_id;
  insert into fin.plan_history(trip_id, plan_version, kind, reason, snapshot, created_by)
  values (p_trip_id, v_plan.plan_version, 'add_circle'::fin.plan_history_kind, p_reason, fin.trip_snapshot_payload(p_trip_id), p_actor);
  -- Аудит требует автора: служебные записи без входа пользователя остаются в plan_history.
  if auth.uid() is not null then
    perform fin.log_audit('trip_circle', v_cid, 'add_running', p_reason, v_before, fin.trip_snapshot_payload(p_trip_id));
  end if;
  return v_cid;
end
$$;

-- 2. Синхронизация одной связи в конце транзакции.
create function fin.on_trip_link_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip_id uuid := coalesce(new.trip_id, old.trip_id);
  v_task_id uuid := coalesce(new.order_id, old.order_id);
  v_actor uuid := auth.uid();
  v_trip public.trips;
  v_task public.service_orders;
  v_plan fin.trip_plans;
  v_circle fin.trip_circles;
  v_linked boolean;
  v_reason text;
  v_before jsonb;
begin
  select * into v_trip from public.trips where id = v_trip_id;
  if not found or v_trip.deleted_at is not null or v_trip.status = 'cancelled' then
    return null;
  end if;
  select * into v_task from public.service_orders where id = v_task_id;
  v_linked := exists(select 1 from public.trip_service_orders where trip_id = v_trip_id and order_id = v_task_id);
  select * into v_plan from fin.trip_plans where trip_id = v_trip_id;
  if found and v_plan.state = 'closed'::fin.trip_plan_state then
    return null;
  end if;

  if v_linked then
    -- Добавление: круг создаётся, только если по заданию в выезде кругов ещё не было.
    if v_task.id is null or v_task.status = 'cancelled'
       or exists(select 1 from fin.trip_circles where trip_id = v_trip_id and task_id = v_task_id) then
      return null;
    end if;
    if v_plan.trip_id is null or v_plan.state = 'draft'::fin.trip_plan_state then
      perform fin.ensure_draft_circles(v_trip_id);
    else
      perform fin.add_running_circle(v_trip_id, v_task_id, v_actor, 'Задание добавлено в выезд');
    end if;
    return null;
  end if;

  -- Удаление: активный круг по заданию больше не нужен.
  select * into v_circle from fin.trip_circles
   where trip_id = v_trip_id and task_id = v_task_id and state <> 'cancelled'::fin.circle_state
   for update;
  if not found then
    return null;
  end if;
  if v_circle.state = 'draft'::fin.circle_state then
    delete from fin.trip_circles where id = v_circle.id;
    perform fin.trip_shares(v_trip_id);
    return null;
  end if;
  if exists(
    select 1 from public.trip_stays s
    where s.trip_id = v_trip_id and coalesce(s.status, 'detected') <> 'rejected'
      and (s.service_order_id = v_task_id
        or exists(select 1 from fin.stay_task_hours h where h.stay_id = s.id and h.task_id = v_task_id))
  ) then
    perform fin.raise_error('circle_has_stays',
      'Нельзя убрать задание из запущенного выезда: по нему уже есть стоянки GPS. Сначала разберите стоянки в сверке GPS.',
      'task_id');
  end if;
  v_reason := 'Задание убрано из выезда';
  v_before := fin.trip_snapshot_payload(v_trip_id);
  update fin.trip_circles
     set state = 'cancelled'::fin.circle_state, cancel_reason = v_reason, cancelled_at = now(), cancelled_by = v_actor,
         updated_at = now(), updated_by = v_actor, revision = revision + 1
   where id = v_circle.id;
  perform fin.trip_shares(v_trip_id);
  update fin.trip_plans set updated_at = now(), updated_by = v_actor, revision = revision + 1 where trip_id = v_trip_id;
  insert into fin.plan_history(trip_id, plan_version, kind, reason, snapshot, created_by)
  values (v_trip_id, v_plan.plan_version, 'cancel_circle'::fin.plan_history_kind, v_reason, fin.trip_snapshot_payload(v_trip_id), v_actor);
  if auth.uid() is not null then
    perform fin.log_audit('trip_circle', v_circle.id, 'cancel_unlinked', v_reason, v_before, fin.trip_snapshot_payload(v_trip_id));
  end if;
  return null;
end
$$;

create constraint trigger fin_trip_link_sync
after insert or delete on public.trip_service_orders
deferrable initially deferred
for each row execute function fin.on_trip_link_change();

-- 3. Привилегии.
revoke all on function fin.add_running_circle(uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function fin.on_trip_link_change() from public, anon, authenticated;

commit;
