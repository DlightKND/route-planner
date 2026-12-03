-- Block 1: Direct manager order closure (in_progress -> completed),
-- manager-wide work results review queue with mine/curator_id flags,
-- and personal inbox notifications on submitted / returned work results.
begin;

-- 1. Allow managers/curators to complete an order directly from in_progress.
-- Non-managers remain restricted to assigned/paused -> in_progress and in_progress -> paused/review.
-- Existing guards (work items, remaining qty, active trips, and pending submitted trip results) stay enforced.
create or replace function dlight_private.order_transition(
  p_id uuid,
  p_expected integer,
  p_status text,
  p_reason text
) returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  o public.service_orders;
  allowed text[];
  request_id uuid;
  request_state public.job_status;
begin
  if not dlight_private.order_access(p_id) then
    raise exception 'Нет доступа к заданию';
  end if;
  -- Request finance writes lock jobs before service_orders. Keep that order
  -- here too, or concurrent edits and task starts can deadlock.
  if p_status = 'in_progress' then
    select job_id into request_id from public.service_orders where id = p_id;
    if request_id is not null then
      select status into request_state from public.jobs where id = request_id and deleted_at is null for update;
      if not found then
        raise exception 'Заявка удалена или недоступна';
      end if;
    end if;
  end if;
  select * into o from public.service_orders where id = p_id for update;
  if p_expected is distinct from o.revision then
    raise exception 'Задание изменено другим пользователем. Обнови данные';
  end if;
  if p_status = o.status then
    return o.revision;
  end if;
  allowed := case o.status
    when 'draft' then array['assigned','cancelled']
    when 'assigned' then array['draft','in_progress','cancelled']
    when 'in_progress' then array['paused','review','completed']
    when 'paused' then array['in_progress','review','cancelled']
    when 'review' then array['in_progress','completed']
    else '{}'
  end;
  if not (p_status = any(allowed)) then
    raise exception 'Недопустимый переход статуса задания';
  end if;
  if not dlight_private.responsibility_manager('order', p_id)
    and not ((o.status in ('assigned','paused') and p_status = 'in_progress')
      or (o.status = 'in_progress' and p_status in ('paused','review')))
  then
    raise exception 'Этот переход выполняет диспетчер';
  end if;
  if p_status = 'in_progress' and o.job_id is not null and request_state = 'open' then
    raise exception 'Сначала подготовь заявку: переведи её в «Запланирована» или «В работе»';
  end if;
  if p_status = 'in_progress' and o.job_id is not null and request_state in ('done','cancelled') then
    raise exception 'Завершённая или отменённая заявка не может перейти в работу';
  end if;
  if o.owner_id = auth.uid() and o.curator_id is distinct from auth.uid() and length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'Владелец указывает причину вмешательства';
  end if;
  if p_status in ('paused','cancelled') and length(trim(coalesce(p_reason, ''))) = 0 then
    raise exception 'Укажи причину';
  end if;
  if p_status in ('assigned','in_progress')
    and (o.lead_engineer is null or cardinality(o.engineer_ids) = 0 or o.date_from is null or o.date_to is null
      or not exists(select 1 from public.service_order_items where order_id = p_id))
  then
    raise exception 'Укажи команду, ответственного, период и состав работ';
  end if;
  if p_status in ('review','completed') and not exists(select 1 from public.service_order_items where order_id = p_id) then
    raise exception 'Сначала уточни состав работ';
  end if;
  if p_status = 'completed' and exists(
    select 1 from public.service_order_items where order_id = p_id and done_qty + transferred_qty < planned_qty
  ) then
    raise exception 'Есть невыполненные работы. Выполни или перенеси остаток';
  end if;
  if p_status in ('completed','cancelled') and exists(
    select 1 from public.trips t
    where t.deleted_at is null and t.status not in ('done','cancelled')
      and (t.service_order_id = p_id or exists(
        select 1 from public.trip_service_orders l where l.trip_id = t.id and l.order_id = p_id
      ))
  ) then
    raise exception 'Сначала заверши или отмени связанные выезды';
  end if;
  insert into public.service_order_history(order_id, actor_id, reason, snapshot)
  values(
    p_id,
    auth.uid(),
    'Статус: ' || o.status || ' → ' || p_status || case when coalesce(p_reason, '') = '' then '' else ' · ' || p_reason end,
    dlight_private.order_snapshot(p_id)
  );
  update public.service_orders
  set status = p_status, revision = revision + 1, updated_at = now()
  where id = p_id
  returning revision into p_expected;
  return p_expected;
end
$function$;

-- 2. Manager-wide review queue: expose all pending submitted reports accessible via
-- responsibility_manager('order', o.id), tagged with mine & curator_id for «Мои / Все» filter.
create or replace function dlight_private.order_trip_review_queue()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(jsonb_agg(to_jsonb(waiting) order by waiting.at desc), '[]'::jsonb)
  from (
    select * from (
      select
        o.id as order_id,
        o.number,
        o.title,
        t.id as trip_id,
        t.vehicle_label,
        t.date_from,
        v.recorded_at as at,
        false as standalone,
        o.curator_id,
        (o.curator_id = auth.uid()) as mine
      from public.service_orders o
      join public.trip_service_orders l on l.order_id = o.id
      join public.trips t on t.id = l.trip_id and t.deleted_at is null and t.status <> 'cancelled'
      cross join lateral (
        select state, recorded_at
        from dlight_private.order_trip_result_versions
        where order_id = o.id and trip_id = t.id
        order by sequence desc
        limit 1
      ) v
      where auth.uid() is not null
        and o.status in ('in_progress', 'paused', 'review')
        and v.state = 'submitted'
        and dlight_private.responsibility_manager('order', o.id)
        and dlight_private.responsibility_access('trip', t.id)
      union all
      select
        o.id,
        o.number,
        o.title,
        s.id,
        'Работа без поездки',
        s.work_date,
        v.recorded_at,
        true,
        o.curator_id,
        (o.curator_id = auth.uid()) as mine
      from public.service_orders o
      join dlight_private.order_work_sessions s on s.order_id = o.id
      cross join lateral (
        select state, recorded_at
        from dlight_private.order_trip_result_versions
        where order_id = o.id and trip_id = s.id
        order by sequence desc
        limit 1
      ) v
      where auth.uid() is not null
        and o.status in ('in_progress', 'paused', 'review')
        and v.state = 'submitted'
        and dlight_private.responsibility_manager('order', o.id)
    ) queue
    order by at desc, order_id, trip_id
    limit 101
  ) waiting
$function$;

-- 3. Personal inbox notifications on submitted (to curator) and returned (to engineer) work results.
create or replace function dlight_private.order_trip_result_versions_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  o public.service_orders;
  visit_label text := '';
  order_label text := '';
  reason_text text := '';
  recipient uuid;
begin
  if new.state not in ('submitted', 'returned') then
    return null;
  end if;

  select * into o from public.service_orders where id = new.order_id;
  if not found then
    return null;
  end if;

  order_label := case when o.number is not null then 'Задание №' || o.number::text || ' · ' else '' end
    || coalesce(nullif(btrim(o.title), ''), 'Задание');

  select coalesce(nullif(btrim(t.vehicle_label), ''), '')
  into visit_label
  from public.trips t
  where t.id = new.trip_id;

  if visit_label = '' and exists(
    select 1 from dlight_private.order_work_sessions s where s.id = new.trip_id and s.order_id = new.order_id
  ) then
    visit_label := 'Работа без поездки';
  end if;

  if new.state = 'submitted' then
    perform dlight_private.enqueue_curator_notice(
      'order',
      new.order_id,
      'Результат работ на приёмке',
      order_label || case when visit_label <> '' then ' · ' || visit_label else '' end,
      new.actor_id
    );
  elsif new.state = 'returned' then
    reason_text := btrim(coalesce(new.payload->>'correction', ''));
    select v.actor_id into recipient
    from dlight_private.order_trip_result_versions v
    where v.order_id = new.order_id
      and v.trip_id = new.trip_id
      and v.state = 'submitted'
      and v.sequence < new.sequence
    order by v.sequence desc
    limit 1;

    if recipient is null or recipient is not distinct from new.actor_id
      or not exists(select 1 from public.profiles p where p.id = recipient and p.active)
    then
      recipient := o.lead_engineer;
    end if;

    if recipient is null or recipient is not distinct from new.actor_id
      or not exists(select 1 from public.profiles p where p.id = recipient and p.active)
    then
      select p.id into recipient
      from public.profiles p
      where p.id = any(coalesce(o.engineer_ids, '{}'::uuid[]))
        and p.active
        and p.id is distinct from new.actor_id
      order by p.id
      limit 1;
    end if;

    if recipient is not null and recipient is distinct from new.actor_id
      and exists(select 1 from public.profiles p where p.id = recipient and p.active)
    then
      insert into public.entity_push_events(entity_kind, entity_id, recipient_id, title, body)
      values(
        'order',
        new.order_id,
        recipient,
        left('Результат возвращён на доработку', 120),
        left(
          order_label
            || case when visit_label <> '' then ' · ' || visit_label else '' end
            || case when reason_text <> '' then ' — ' || reason_text else '' end,
          500
        )
      );
    end if;
  end if;

  return null;
end
$function$;

revoke all on function dlight_private.order_trip_result_versions_notify() from public, anon, authenticated;

drop trigger if exists order_trip_result_versions_inbox_notify on dlight_private.order_trip_result_versions;
create trigger order_trip_result_versions_inbox_notify
  after insert on dlight_private.order_trip_result_versions
  for each row execute function dlight_private.order_trip_result_versions_notify();

commit;
