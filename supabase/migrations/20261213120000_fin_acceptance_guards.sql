-- Finance acceptance. This migration makes no review decisions and posts no facts.
-- Both entry points call the same locked implementation after their own role checks.
-- Unlinked GPS trips retain their operational start path.

create function fin.freeze_trip_plan(p_trip_id uuid, p_revision integer, p_confirm_vehicle boolean)
returns void language plpgsql set search_path = '' as $function$
declare
  v_uid uuid := auth.uid();
  v_trip public.trips;
  v_plan fin.trip_plans;
  v_before jsonb;
  v_crew uuid[];
  v_veh_confirmed boolean;
  v_veh_label text;
  v_eff_rates jsonb;
  v_route_km numeric(10,2);
  v_route_drive_h numeric(10,3);
  v_plan_cost jsonb;
  v_active_circles integer;
  v_snap jsonb;
begin
  select * into v_trip from public.trips where id = p_trip_id and deleted_at is null for update;
  if not found then
    perform fin.raise_error('not_found', 'Выезд не найден.', 'trip_id', 'P0002');
  end if;

  if v_trip.status not in ('planned','assigned') then
    perform fin.raise_error('wrong_status','Запустить можно только запланированный выезд.', 'status','55000');
  end if;

  insert into fin.trip_plans(trip_id, vehicle_id, vehicle_label, state)
  values (
    p_trip_id,
    v_trip.vehicle_id,
    coalesce(v_trip.vehicle_label, ''),
    case
      when v_trip.status in ('finished', 'done', 'cancelled') then 'closed'::fin.trip_plan_state
      when v_trip.status = 'in_progress' or v_trip.started_at is not null then 'running'::fin.trip_plan_state
      else 'draft'::fin.trip_plan_state
    end
  )
  on conflict (trip_id) do nothing;

  select * into v_plan from fin.trip_plans where trip_id = p_trip_id for update;
  if v_plan.state <> 'draft'::fin.trip_plan_state then
    perform fin.raise_error('already_launched', 'Выезд уже запущен.', 'state');
  end if;

  perform fin.assert_revision(v_plan.revision, p_revision, 'revision');
  v_before := fin.trip_snapshot_payload(p_trip_id);

  v_veh_confirmed := v_plan.vehicle_confirmed or coalesce(p_confirm_vehicle, false);
  if v_trip.vehicle_id is null then
    perform fin.raise_error('missing_vehicle', 'Для запуска выезда выберите автомобиль.', 'vehicle_id');
  end if;
  if not v_veh_confirmed then
    perform fin.raise_error('vehicle_not_confirmed', 'Подтвердите выбранный автомобиль перед запуском выезда.', 'vehicle_confirmed');
  end if;
  if v_trip.date_from is null or v_trip.date_to is null or v_trip.date_to < v_trip.date_from then
    perform fin.raise_error('missing_dates', 'Укажите корректные даты выезда перед запуском.', 'date_from');
  end if;

  v_crew := fin.trip_crew(v_trip);
  if cardinality(v_crew) = 0 then
    perform fin.raise_error('missing_crew', 'Назначьте хотя бы одного инженера на выезд перед запуском.', 'crew');
  end if;

  perform fin.ensure_draft_circles(p_trip_id);
  perform fin.sync_trip_draft_circles(p_trip_id);

  select count(*)::integer
    into v_active_circles
  from fin.trip_circles
  where trip_id = p_trip_id
    and state <> 'cancelled'::fin.circle_state;

  if coalesce(v_active_circles, 0) = 0 then
    perform fin.raise_error('no_circles', 'Добавьте хотя бы одно задание (круг) перед запуском выезда.', 'circles');
  end if;

  if exists (
    select from fin.trip_circles c
    where c.trip_id=p_trip_id and c.state <> 'cancelled'
      and (c.state <> 'draft' or c.route_km <= 0 or c.route_km >= 'Infinity'::numeric
        or not exists(select from fin.trip_circle_works cw join fin.task_works w on w.id=cw.work_id
                      where cw.circle_id=c.id and w.task_id=c.task_id and w.status='planned'))
  ) then
    perform fin.raise_error('incomplete_circle','Укажите работы и километры каждого круга на вкладке «Задания».','circles','55000');
  end if;
  select coalesce(nullif(btrim(v.name), ''), v_trip.vehicle_label, '')
    into v_veh_label
  from public.vehicles v where v.id = v_trip.vehicle_id;
  v_veh_label := coalesce(v_veh_label, v_trip.vehicle_label, '');

  v_eff_rates := fin.trip_effective_cost_rates(p_trip_id, v_trip.date_from);
  v_route_km := round(greatest(0, coalesce(nullif(v_trip.route_plan->>'km', '')::numeric, v_plan.route_km_snapshot, 0)), 2);
  if v_route_km <= 0 or v_route_km >= 'Infinity'::numeric then
    perform fin.raise_error('missing_route','Сначала рассчитайте маршрут выезда.', 'route_km','55000');
  end if;
  v_route_drive_h := round(greatest(0, coalesce(nullif(v_trip.route_plan->>'drive_h', '')::numeric, v_plan.route_drive_h_snapshot, 0)), 3);
  v_plan_cost := fin.trip_cost_plan(
    v_route_km, v_trip.date_from, v_trip.date_to, cardinality(v_crew),
    (v_eff_rates->>'km_cost')::numeric,
    (v_eff_rates->>'day_cost')::numeric,
    (v_eff_rates->>'night_cost')::numeric
  );

  -- Заморозка плана выезда
  update fin.trip_plans
     set state = 'running'::fin.trip_plan_state,
         launched_at = coalesce(v_trip.started_at, now()),
         launched_by = v_uid,
         vehicle_confirmed = true,
         vehicle_id = v_trip.vehicle_id,
         vehicle_label = v_veh_label,
         km_cost_snapshot = (v_eff_rates->>'km_cost')::numeric,
         day_cost_snapshot = (v_eff_rates->>'day_cost')::numeric,
         night_cost_snapshot = (v_eff_rates->>'night_cost')::numeric,
         labor_cost_snapshot = (v_eff_rates->>'labor_cost')::numeric,
         cost_rate_valid_from = (v_eff_rates->>'valid_from')::date,
         route_km_snapshot = v_route_km,
         route_drive_h_snapshot = v_route_drive_h,
         route_stops_snapshot = v_trip.route_stops,
         route_legs_snapshot = v_trip.route_plan->'legs',
         date_from_snapshot = v_trip.date_from,
         date_to_snapshot = v_trip.date_to,
         crew_snapshot = v_crew,
         days_snapshot = (v_plan_cost->>'days')::integer,
         nights_snapshot = (v_plan_cost->>'nights')::integer,
         people_count_snapshot = (v_plan_cost->>'people_count')::integer,
         plan_cost_km = (v_plan_cost->>'km')::numeric,
         plan_cost_per_diem = (v_plan_cost->>'per_diem')::numeric,
         plan_cost_lodging = (v_plan_cost->>'lodging')::numeric,
         plan_cost_total = (v_plan_cost->>'total')::numeric,
         updated_at = now(),
         updated_by = v_uid,
         revision = v_plan.revision + 1
   where trip_id = p_trip_id;

  -- Заморозка всех активных кругов
  update fin.trip_circles
     set state = 'fixed'::fin.circle_state,
         plan_version = v_plan.plan_version,
         fixed_at = now(),
         updated_at = now(),
         updated_by = v_uid,
         revision = revision + 1
   where trip_id = p_trip_id
     and state = 'draft'::fin.circle_state;

  perform fin.trip_shares(p_trip_id);

  if v_trip.status in ('planned', 'assigned') then
    perform set_config('dlight.via_rpc', '1', true);
    perform set_config('dlight.change_reason', 'Запуск выезда', true);
    update public.trips
       set status = 'in_progress',
           started_at = coalesce(started_at, now()),
           route_plan = case
             when route_plan is not null and nullif(route_plan->>'km', '') is not null
               and nullif(route_plan->>'start_km', '') is null
               then route_plan || jsonb_build_object('start_km', (route_plan->>'km')::numeric)
             else route_plan
           end
     where id = p_trip_id;
  end if;

  v_snap := fin.trip_snapshot_payload(p_trip_id);
  insert into fin.plan_history(trip_id, plan_version, kind, reason, snapshot, created_by)
  values (p_trip_id, v_plan.plan_version, 'launch'::fin.plan_history_kind, 'Запуск выезда', v_snap, v_uid);

  perform fin.log_audit('trip_plan', p_trip_id, 'launch', 'Запуск выезда', v_before, v_snap);
  update public.trip_reschedules set status='cancelled',dec_at=now()
    where trip_id=p_trip_id and status='pending';
end
$function$;
revoke all on function fin.freeze_trip_plan(uuid,integer,boolean) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION public.fin_trip_launch(p_operation_id text, p_trip_id uuid, p_revision integer, p_confirm_vehicle boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object(
    'trip_id', p_trip_id, 'revision', p_revision, 'confirm_vehicle', coalesce(p_confirm_vehicle, false)
  );
  v_replay jsonb := fin.op_replay(p_operation_id, 'fin_trip_launch', v_payload);
  v_result jsonb;
begin
  if v_replay is not null then return v_replay; end if;
  if not coalesce(dlight_private.responsibility_manager('trip',p_trip_id),false) then
    perform fin.raise_error('forbidden','План запускает ответственный менеджер выезда.','trip_id','42501');
  end if;
  perform fin.freeze_trip_plan(p_trip_id,p_revision,p_confirm_vehicle);
  v_result := public.fin_trip_view(p_trip_id);
  return fin.op_record(p_operation_id, 'fin_trip_launch', v_payload, v_result);
end
$function$;

CREATE OR REPLACE FUNCTION public.trip_start(p_trip uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare t trips;
begin
  begin
    select * into t from trips where id=p_trip and deleted_at is null for update nowait;
  exception when lock_not_available then return 'busy'; end;
  if not found then return 'not_found'; end if;
  if not coalesce(public.user_role() is not null and (dlight_private.responsibility_manager('trip',p_trip) or public.is_owner_or_mgr(t.lead_engineer) or auth.uid()=any(t.engineer_ids)),false) then raise exception 'Это не ваш выезд'; end if;
  if t.status not in ('planned','assigned') then return 'wrong_status'; end if;
  if exists(select from public.trip_service_orders so join public.service_orders o on o.id=so.order_id
            where so.trip_id=p_trip and o.status<>'cancelled')
    or exists(select from fin.trip_circles c where c.trip_id=p_trip and c.state<>'cancelled') then
    perform fin.freeze_trip_plan(p_trip,coalesce((select revision from fin.trip_plans where trip_id=p_trip),1), true);
    return 'started';
  end if;
  perform set_config('dlight.via_rpc','1',true);
  update trips set status='in_progress',started_at=coalesce(started_at,now()) where id=p_trip;
  update trip_reschedules set status='cancelled',dec_at=now() where trip_id=p_trip and status='pending';
  return 'started';
end $function$;

-- A status-only transition must never outrun the financial snapshot.
create function fin.guard_linked_start() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if (exists(select from public.trip_service_orders so join public.service_orders o on o.id=so.order_id
            where so.trip_id=new.id and o.status<>'cancelled')
      or exists(select from fin.trip_circles c where c.trip_id=new.id and c.state<>'cancelled'))
    and not exists(select from fin.trip_plans p where p.trip_id=new.id and p.state='running'
                   and p.launched_at is not null and exists(select from fin.trip_circles c
                     where c.trip_id=new.id and c.state='fixed')) then
    perform fin.raise_error('plan_required','Сначала зафиксируйте план выезда.','trip_id','55000');
  end if;
  return new;
end $$;
revoke all on function fin.guard_linked_start() from public,anon,authenticated;
create trigger fin_guard_linked_start before update of status on public.trips
  for each row when (new.status='in_progress' and old.status in ('planned','assigned'))
  execute function fin.guard_linked_start();

create or replace function pg_temp.fin_patch(fn text, needle text, replacement text, expected integer default 1)
returns void language plpgsql set search_path = '' as $$
declare
  src text := pg_get_functiondef(fn::regproc);
begin
  if (length(src) - length(replace(src, needle, ''))) / length(needle) <> expected then
    raise exception 'Unexpected definition of % (%)', fn, needle;
  end if;
  execute replace(src, needle, replacement);
end $$;

-- One effective crew for both the GPS list and the settlement, with no implicit
-- assignment to everyone on the trip. Keep unresolved hours visible in the draft.
create function fin.stay_people(s public.trip_stays, task uuid) returns uuid[]
language sql stable set search_path='' as $$
  select array(select distinct p.id from public.profiles p
               where p.id=any(coalesce(nullif(s.crew_ids,'{}'::uuid[]),fin.task_participants(task)))
               order by p.id)
$$;
revoke all on function fin.stay_people(public.trip_stays,uuid) from public,anon,authenticated;

-- Optimistic snapshot includes manual splits and person changes, which can happen
-- independently of the GPS workbench revision. Ordered aggregates keep it stable.
create function fin.review_version(tid uuid) returns text language sql stable set search_path='' as $$
  select md5(jsonb_build_array(t.status,t.workbench_revision,t.fact_km,t.fact_km_source,
    extract(epoch from t.started_at),extract(epoch from t.finished_at),t.date_from,t.date_to,
    t.lead_engineer,t.engineer_ids,
    (select p.revision from fin.trip_plans p where p.trip_id=t.id),
    (select jsonb_agg(jsonb_build_array(c.id,c.revision,c.state,c.income_total,c.task_id,o.job_id,
       fin.task_participants(o.id)) order by c.id) from fin.trip_circles c
       join public.service_orders o on o.id=c.task_id where c.trip_id=t.id),
    (select jsonb_agg(jsonb_build_array(s.id,s.status,s.job_id,s.crew_ids,s.minutes_mgr,s.minutes_raw,
       s.recovery_acceptance,extract(epoch from s.stay_from),extract(epoch from s.stay_to),d.revision,
       (select jsonb_agg(jsonb_build_array(h.task_id,h.hours) order by h.task_id)
         from fin.stay_task_hours h where h.stay_id=s.id)) order by s.id)
     from public.trip_stays s left join fin.stay_decisions d on d.stay_id=s.id where s.trip_id=t.id)
  )::text) from public.trips t where t.id=tid
$$;
revoke all on function fin.review_version(uuid) from public,anon,authenticated;
create function fin.assert_review_version(tid uuid, expected text) returns void
language plpgsql set search_path='' as $$
begin
  if expected is null or expected is distinct from fin.review_version(tid) then
    perform fin.raise_error('revision_conflict','Сверка изменилась. Обновите выезд и проверьте стоянки.', 'review_version','40001');
  end if;
end $$;
revoke all on function fin.assert_review_version(uuid,text) from public,anon,authenticated;

select pg_temp.fin_patch('fin.stay_split',
$a$abs(v_sum - v_hours) > 0.001$a$,
$b$abs(v_sum - v_hours) > 0.0005$b$);

select pg_temp.fin_patch('fin.trip_settlement_draft',
$a$      if cardinality(v_crew) = 0 then
        v_crew := fin.task_participants((v_row->>'task_id')::uuid);
      end if;
$a$,
$b$      v_crew := fin.stay_people(v_stay,v_key::uuid);
      if (v_row->>'hours')::numeric>0 and cardinality(v_crew)=0 then
        v_issues := v_issues || jsonb_build_object('kind','missing_crew','stay_id',v_stay.id,
          'stay_from',v_stay.stay_from,'task_id',v_key,'hours',(v_row->>'hours')::numeric,
          'text','Укажите исполнителей этой стоянки в сверке GPS.');
      end if;
$b$);

select pg_temp.fin_patch('fin.trip_settlement_draft',
$a$'person_hours', v_person$a$,
$b$'person_hours', v_person, 'review_version', fin.review_version(p_trip_id)$b$);

select pg_temp.fin_patch('public.fin_gps_review_view',
$a$      'hours', coalesce((select round(sum(h.hours), 3) from fin.stay_task_hours h
                          join public.trip_stays s on s.id = h.stay_id and s.status = 'approved'
                         where h.task_id = r.task_id and s.trip_id = p_trip_id), 0)
$a$,
$b$      'hours', coalesce((select round(sum((a->>'hours')::numeric),3)
          from public.trip_stays s cross join lateral (select fin.stay_split(s) split) d
          cross join lateral jsonb_array_elements(d.split->'rows') a
          where s.trip_id=p_trip_id and d.split->>'state'='ok' and (a->>'task_id')::uuid=r.task_id),0)
$b$);

select pg_temp.fin_patch('public.fin_gps_review_view',
$a$'open', x.open$a$,
$b$'open', x.open, 'missing_crew', x.missing_crew$b$);

select pg_temp.fin_patch('public.fin_gps_review_view',
$a$  cross join lateral (select sp.split as split,
    -- Разобрана: отклонена или подтверждена с распределением по заданиям.
    not (s.status = 'rejected' or (s.status = 'approved' and sp.split->>'state' = 'ok')) as open) x
$a$,
$b$  cross join lateral (select exists(select from jsonb_array_elements(sp.split->'rows') e
    where sp.split->>'state'='ok' and (e->>'hours')::numeric>0
      and cardinality(fin.stay_people(s,(e->>'task_id')::uuid))=0) missing) mc
  cross join lateral (select sp.split as split,mc.missing as missing_crew,
    (mc.missing or sp.split->>'state' not in ('ok','rejected')) as open) x
$b$);

select pg_temp.fin_patch('public.fin_gps_review_view',
$a$'settled', v_settled,$a$,
$b$'settled', v_settled, 'review_version',fin.review_version(p_trip_id),$b$);

-- Add the version to each decision RPC. Lock the trip before the stay for
-- all paths. Check replay first, so a lost response can be retried safely.

drop function public.fin_stay_decide(text,uuid,text,jsonb,jsonb,uuid[]);
CREATE OR REPLACE FUNCTION public.fin_stay_decide(p_operation_id text, p_stay_id uuid, p_decision text, p_task_hours jsonb DEFAULT '[]'::jsonb, p_recovery jsonb DEFAULT NULL::jsonb, p_crew uuid[] DEFAULT NULL::uuid[], p_review_version text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('stay_id', p_stay_id, 'decision', p_decision,
    'task_hours', coalesce(p_task_hours, '[]'::jsonb), 'recovery', p_recovery, 'crew', to_jsonb(p_crew));
  v_replay jsonb;
  v_stay public.trip_stays;
  v_trip public.trips;
  v_tasks uuid[];
  v_rows jsonb := coalesce(p_task_hours, '[]'::jsonb);
  v_acceptance jsonb;
  v_minutes numeric;
  v_hours numeric;
  v_sum numeric := 0;
  v_item jsonb;
  v_crew uuid[];
  v_job uuid;
  v_first_task uuid;
  v_revision integer;
  v_status text;
  v_recovery text;
  v_before jsonb;
  v_result jsonb;
begin
  v_payload := v_payload || jsonb_build_object('review_version',p_review_version);
  v_replay := fin.op_replay(p_operation_id, 'fin_stay_decide', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;
  if p_decision not in ('task', 'split', 'ignore') then
    perform fin.raise_error('invalid_decision', 'Неизвестное решение по стоянке.', 'decision', '22023');
  end if;
  perform 1 from public.trips t where t.id=(select s.trip_id from public.trip_stays s where s.id=p_stay_id) for update;
  select * into v_stay from public.trip_stays where id = p_stay_id for update;
  if not found then
    perform fin.raise_error('not_found', 'Стоянка не найдена.', 'stay_id', 'P0002');
  end if;
  select * into v_trip from public.trips where id = v_stay.trip_id and deleted_at is null;
  if not found then
    perform fin.raise_error('not_found', 'Выезд не найден.', 'trip_id', 'P0002');
  end if;
  if not coalesce(dlight_private.responsibility_manager('trip', v_trip.id), false) then
    perform fin.raise_error('forbidden', 'Сверяет только менеджер выезда.', 'stay_id', '42501');
  end if;
  perform fin.assert_review_version(v_stay.trip_id,p_review_version);
  if exists(select 1 from fin.trip_settlements s where s.trip_id = v_trip.id) then
    perform fin.raise_error('trip_accepted', 'Выезд уже принят — сверка закрыта.', 'trip_id', '55000');
  end if;
  if v_trip.status not in ('in_progress', 'finished', 'done') then
    perform fin.raise_error('trip_not_started', 'Сверка доступна после начала выезда.', 'trip_id', '55000');
  end if;

  select coalesce(array_agg(r.task_id order by r.ordinal), '{}'::uuid[]) into v_tasks from fin.trip_task_rows(v_trip.id) r;
  if jsonb_typeof(v_rows) <> 'array' then
    perform fin.raise_error('invalid_task_hours', 'Некорректное распределение.', 'task_hours', '22023');
  end if;
  if (select count(distinct x->>'task_id') from jsonb_array_elements(v_rows) x) <> jsonb_array_length(v_rows) then
    perform fin.raise_error('duplicate_task', 'Задание указано дважды.', 'task_hours', '22023');
  end if;
  for v_item in select value from jsonb_array_elements(v_rows) loop
    if nullif(v_item->>'task_id', '') is null or not ((v_item->>'task_id')::uuid = any(v_tasks)) then
      perform fin.raise_error('task_not_in_trip', 'Задание не входит в выезд.', 'task_hours', '22023');
    end if;
  end loop;

  -- Присутствие: GPS-часть + принятая достройка; у «не учитывать» достройка = 0.
  if p_decision = 'ignore' then
    v_acceptance := fin.recovery_acceptance(v_stay, jsonb_build_object('mode', 'reject'));
    v_recovery := case when jsonb_array_length(coalesce(v_stay.presence_evidence->'recovery_parts', '[]'::jsonb)) = 0 then 'none' else 'reject' end;
  else
    v_acceptance := fin.recovery_acceptance(v_stay, p_recovery);
    v_recovery := case when jsonb_array_length(coalesce(v_stay.presence_evidence->'recovery_parts', '[]'::jsonb)) = 0 then 'none'
      else coalesce(p_recovery->>'mode', 'full') end;
  end if;
  if v_stay.presence_evidence is not null then
    v_minutes := dlight_private.interval_minutes(dlight_private.presence_intervals(v_stay.presence_evidence, v_acceptance));
  else
    v_minutes := coalesce(v_stay.minutes_mgr, v_stay.minutes_raw::numeric,
      greatest(0, extract(epoch from (v_stay.stay_to - v_stay.stay_from)) / 60));
  end if;
  v_minutes := round(greatest(0, coalesce(v_minutes, 0)), 3);
  v_hours := round(v_minutes / 60.0, 3);

  if p_decision = 'ignore' then
    v_status := 'rejected';
    v_rows := '[]'::jsonb;
  else
    v_status := 'approved';
    if jsonb_array_length(v_rows) = 0 then
      perform fin.raise_error('task_required', 'Выберите задание для стоянки.', 'task_hours', '22023');
    end if;
    if p_decision = 'task' then
      if jsonb_array_length(v_rows) <> 1 then
        perform fin.raise_error('one_task', 'Для одного задания выберите ровно одно.', 'task_hours', '22023');
      end if;
      v_rows := jsonb_build_array(jsonb_build_object('task_id', v_rows->0->>'task_id', 'hours', v_hours));
    else
      for v_item in select value from jsonb_array_elements(v_rows) loop
        if (v_item->>'hours')::numeric is null or (v_item->>'hours')::numeric < 0 or (v_item->>'hours')::numeric >= 'Infinity'::numeric then
          perform fin.raise_error('invalid_hours', 'Часы не могут быть отрицательными.', 'task_hours', '22023');
        end if;
        v_sum := v_sum + round((v_item->>'hours')::numeric, 3);
      end loop;
      if abs(v_sum - v_hours) > 0.0005 then
        perform fin.raise_error('hours_mismatch',
          format('Сумма по заданиям (%s ч) должна равняться времени стоянки (%s ч).', round(v_sum, 3), round(v_hours, 3)),
          'task_hours', '22023');
      end if;
    end if;
    v_first_task := (v_rows->0->>'task_id')::uuid;
    select o.job_id into v_job from public.service_orders o where o.id = v_first_task;
  end if;

  -- For a positive stay require the saved people or the submitted selection.
  -- The full trip crew may differ from those present at this stop.
  v_crew := coalesce(p_crew,v_stay.crew_ids,'{}'::uuid[]);
  if p_decision<>'ignore' and v_hours>0 and (cardinality(v_crew)=0
     or (select count(*) from public.profiles p where p.id=any(v_crew))<>cardinality(v_crew)) then
    perform fin.raise_error('missing_crew','Подтвердите исполнителей стоянки.','crew','22023');
  end if;
  if p_decision='ignore' then
    v_crew := coalesce(nullif(v_crew,'{}'::uuid[]),fin.trip_crew(v_trip));
  end if;

  -- Существующая проверка присутствия пишет trip_stays (GPS-часть, границы, пересечения).
  v_revision := public.trip_presence_save(
    v_trip.id,
    v_trip.workbench_revision,
    jsonb_build_array(jsonb_build_object(
      'id', v_stay.id,
      'status', v_status,
      'job_id', coalesce(v_job, v_stay.job_id),
      'minutes_mgr', v_minutes,
      'crew_ids', to_jsonb(v_crew),
      'recovery_acceptance', v_acceptance)),
    'Сверка GPS-записи');

  select coalesce(jsonb_agg(jsonb_build_object('task_id', task_id, 'hours', hours)), '[]'::jsonb) into v_before
  from fin.stay_task_hours where stay_id = p_stay_id;
  delete from fin.stay_task_hours where stay_id = p_stay_id;
  insert into fin.stay_task_hours(stay_id, task_id, hours, updated_by)
  select p_stay_id, (x->>'task_id')::uuid, round((x->>'hours')::numeric, 3), v_uid
  from jsonb_array_elements(v_rows) x
  where round((x->>'hours')::numeric, 3) > 0;

  insert into fin.stay_decisions(stay_id, trip_id, decision, presence_hours, recovery, decided_by, decided_at)
  values (p_stay_id, v_trip.id, p_decision::fin.stay_decision, v_hours, v_recovery, v_uid, now())
  on conflict (stay_id) do update
    set decision = excluded.decision, presence_hours = excluded.presence_hours, recovery = excluded.recovery,
        decided_by = excluded.decided_by, decided_at = excluded.decided_at, revision = fin.stay_decisions.revision + 1;

  v_result := jsonb_build_object('stay_id', p_stay_id, 'decision', p_decision, 'presence_hours', v_hours,
    'minutes', v_minutes, 'trip_revision', v_revision, 'rows', v_rows);
  perform fin.log_audit('stay', p_stay_id, 'stay_decide', '', jsonb_build_object('rows', v_before), v_result);
  return fin.op_record(p_operation_id, 'fin_stay_decide', v_payload, v_result);
end
$function$;
revoke all on function public.fin_stay_decide(text,uuid,text,jsonb,jsonb,uuid[],text) from public,anon;
grant execute on function public.fin_stay_decide(text,uuid,text,jsonb,jsonb,uuid[],text) to authenticated,service_role;

drop function public.fin_stay_tasks_set(text,uuid,jsonb);
CREATE OR REPLACE FUNCTION public.fin_stay_tasks_set(p_operation_id text, p_stay_id uuid, p_task_hours jsonb, p_review_version text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('stay_id', p_stay_id, 'task_hours', coalesce(p_task_hours, '[]'::jsonb));
  v_replay jsonb;
  v_stay public.trip_stays;
  v_hours numeric;
  v_sum numeric := 0;
  v_all uuid[];
  v_item jsonb;
  v_before jsonb;
  v_result jsonb;
begin
  v_payload := v_payload || jsonb_build_object('review_version',p_review_version);
  v_replay := fin.op_replay(p_operation_id, 'fin_stay_tasks_set', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;
  perform 1 from public.trips t where t.id=(select s.trip_id from public.trip_stays s where s.id=p_stay_id) for update;
  select * into v_stay from public.trip_stays where id = p_stay_id for update;
  if not found then
    perform fin.raise_error('not_found', 'Стоянка не найдена.', 'stay_id', 'P0002');
  end if;
  if not coalesce(dlight_private.responsibility_manager('trip', v_stay.trip_id), false) then
    perform fin.raise_error('forbidden', 'Распределяет только менеджер выезда.', 'stay_id', '42501');
  end if;
  perform fin.assert_review_version(v_stay.trip_id,p_review_version);
  if exists(select 1 from fin.trip_settlements s where s.trip_id = v_stay.trip_id) then
    perform fin.raise_error('trip_accepted', 'Выезд уже принят — распределение стоянок закрыто.', 'trip_id', '55000');
  end if;
  if v_stay.status is distinct from 'approved' then
    perform fin.raise_error('stay_not_approved', 'Сначала подтвердите присутствие на стоянке.', 'stay_id', '55000');
  end if;
  if jsonb_typeof(coalesce(p_task_hours, '[]'::jsonb)) <> 'array' then
    perform fin.raise_error('invalid_task_hours', 'Некорректное распределение.', 'task_hours', '22023');
  end if;
  v_hours := fin.stay_presence_hours(v_stay);
  select coalesce(array_agg(r.task_id), '{}'::uuid[]) into v_all from fin.trip_task_rows(v_stay.trip_id) r;
  if (select count(distinct x->>'task_id') from jsonb_array_elements(coalesce(p_task_hours, '[]'::jsonb)) x)
     <> jsonb_array_length(coalesce(p_task_hours, '[]'::jsonb)) then
    perform fin.raise_error('duplicate_task', 'Задание указано дважды.', 'task_hours', '22023');
  end if;
  for v_item in select value from jsonb_array_elements(coalesce(p_task_hours, '[]'::jsonb)) loop
    if nullif(v_item->>'task_id', '') is null or not ((v_item->>'task_id')::uuid = any(v_all)) then
      perform fin.raise_error('task_not_in_trip', 'Задание не входит в выезд.', 'task_hours', '22023');
    end if;
    if (v_item->>'hours')::numeric is null or (v_item->>'hours')::numeric < 0 or (v_item->>'hours')::numeric >= 'Infinity'::numeric then
      perform fin.raise_error('invalid_hours', 'Часы не могут быть отрицательными.', 'task_hours', '22023');
    end if;
    v_sum := v_sum + round((v_item->>'hours')::numeric, 3);
  end loop;
  if jsonb_array_length(coalesce(p_task_hours, '[]'::jsonb)) > 0 and abs(v_sum - v_hours) > 0.0005 then
    perform fin.raise_error('hours_mismatch',
      format('Сумма по заданиям (%s ч) должна равняться принятому времени стоянки (%s ч).', round(v_sum, 3), round(v_hours, 3)),
      'task_hours', '22023');
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('task_id', task_id, 'hours', hours)), '[]'::jsonb) into v_before
  from fin.stay_task_hours where stay_id = p_stay_id;
  delete from fin.stay_task_hours where stay_id = p_stay_id;
  insert into fin.stay_task_hours(stay_id, task_id, hours, updated_by)
  select p_stay_id, (x->>'task_id')::uuid, round((x->>'hours')::numeric, 3), v_uid
  from jsonb_array_elements(coalesce(p_task_hours, '[]'::jsonb)) x
  where round((x->>'hours')::numeric, 3) > 0;

  select * into v_stay from public.trip_stays where id = p_stay_id;
  v_result := jsonb_build_object('stay_id', p_stay_id, 'split', fin.stay_split(v_stay));
  perform fin.log_audit('stay', p_stay_id, 'stay_tasks_set', '', jsonb_build_object('rows', v_before), v_result);
  return fin.op_record(p_operation_id, 'fin_stay_tasks_set', v_payload, v_result);
end
$function$;
revoke all on function public.fin_stay_tasks_set(text,uuid,jsonb,text) from public,anon;
grant execute on function public.fin_stay_tasks_set(text,uuid,jsonb,text) to authenticated,service_role;

drop function public.fin_trip_accept(text,uuid,integer,uuid[]);
CREATE OR REPLACE FUNCTION public.fin_trip_accept(p_operation_id text, p_trip_id uuid, p_fact_nights integer, p_zero_tasks_confirmed uuid[] DEFAULT '{}'::uuid[], p_review_version text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('trip_id', p_trip_id, 'fact_nights', p_fact_nights,
    'zero', to_jsonb(coalesce(p_zero_tasks_confirmed, '{}'::uuid[])));
  v_replay jsonb;
  v_trip public.trips;
  v_draft jsonb;
  v_zero uuid[];
  v_t jsonb;
  v_result jsonb;
begin
  v_payload := v_payload || jsonb_build_object('review_version',p_review_version);
  v_replay := fin.op_replay(p_operation_id, 'fin_trip_accept', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;
  select * into v_trip from public.trips where id = p_trip_id and deleted_at is null for update;
  if not found then
    perform fin.raise_error('not_found', 'Выезд не найден.', 'trip_id', 'P0002');
  end if;
  if not coalesce(dlight_private.responsibility_manager('trip', p_trip_id), false) then
    perform fin.raise_error('forbidden', 'Принимает только менеджер выезда.', 'trip_id', '42501');
  end if;
  if exists(select 1 from fin.trip_settlements where trip_id = p_trip_id) then
    perform fin.raise_error('trip_accepted', 'Выезд уже принят.', 'trip_id', '55000');
  end if;
  if v_trip.status not in ('finished', 'done') then
    perform fin.raise_error('wrong_status', 'Принять можно только завершённый выезд.', 'trip_id', '55000');
  end if;
  if v_trip.fact_km is null or v_trip.fact_km < 0 or v_trip.fact_km::text in ('NaN', 'Infinity', '-Infinity')
     or v_trip.fact_km_source is null or v_trip.fact_km_source not in ('track', 'odometer') then
    perform fin.raise_error('fact_km_missing', 'Сначала проверьте и достройте GPS-трек либо укажите пробег по одометру.', 'fact_km', '55000');
  end if;
  if p_fact_nights is null or p_fact_nights < 0 or p_fact_nights > 366 then
    perform fin.raise_error('invalid_nights', 'Укажите число ночей.', 'fact_nights', '22023');
  end if;

  perform fin.assert_review_version(p_trip_id,p_review_version);
  v_draft := fin.trip_settlement_draft(p_trip_id, p_fact_nights);
  if (v_draft->>'stays_undecided')::integer > 0 then
    perform fin.raise_error('stays_undecided',
      format('Не решено стоянок: %s. Подтвердите или отклоните каждую.', v_draft->>'stays_undecided'), 'stays', '55000');
  end if;
  if exists(select from jsonb_array_elements(v_draft->'issues') i where i->>'kind'='missing_crew')
     or exists(select from jsonb_array_elements(v_draft->'tasks') t
       where (t->>'hours')::numeric>0 and jsonb_array_length(t->'people')=0) then
    perform fin.raise_error('missing_crew','Есть часы без исполнителей. Вернитесь к стоянкам и укажите состав.', 'crew','55000');
  end if;
  if jsonb_array_length(v_draft->'issues') > 0 then
    perform fin.raise_error('stays_unsplit',
      format('Стоянок без распределения по заданиям: %s.', jsonb_array_length(v_draft->'issues')), 'stays', '55000');
  end if;
  if (v_draft->>'task_count')::integer = 0 then
    perform fin.raise_error('no_tasks', 'У выезда нет заданий.', 'trip_id', '55000');
  end if;
  if p_fact_nights > (v_draft->>'fact_days')::integer then
    perform fin.raise_error('invalid_nights', 'Ночей не может быть больше, чем дней выезда.', 'fact_nights', '22023');
  end if;

  v_zero := coalesce(p_zero_tasks_confirmed, '{}'::uuid[]);
  for v_t in select value from jsonb_array_elements(v_draft->'tasks') loop
    if (v_t->>'hours')::numeric = 0 and not ((v_t->>'task_id')::uuid = any(v_zero)) then
      perform fin.raise_error('zero_task_unconfirmed',
        format('Задание №%s без часов: подтвердите, что работ по нему не было.', v_t->>'number'),
        'zero_tasks_confirmed', '55000');
    end if;
  end loop;

  insert into fin.trip_settlements(trip_id, accepted_by, fact_km, fact_days, fact_nights, people_count, rates, fact_cost,
    zero_tasks_confirmed)
  values (p_trip_id, v_uid, round(v_trip.fact_km, 2), (v_draft->>'fact_days')::integer, p_fact_nights,
    (v_draft->>'people_count')::integer, v_draft->'rates', v_draft->'fact_cost',
    array(select z from unnest(v_zero) z where exists(
      select 1 from jsonb_array_elements(v_draft->'tasks') t where (t->>'task_id')::uuid = z and (t->>'hours')::numeric = 0)));

  insert into fin.task_presence(trip_id, task_id, profile_id, hours)
  select p_trip_id, split_part(e.key, '|', 1)::uuid, split_part(e.key, '|', 2)::uuid, round(e.value::numeric, 3)
  from jsonb_each_text(v_draft->'person_hours') e where e.value::numeric>0;

  update fin.trip_plans set state = 'closed'::fin.trip_plan_state, updated_at = now()
  where trip_id = p_trip_id and state <> 'closed'::fin.trip_plan_state;

  if v_trip.status = 'finished' then
    perform set_config('dlight.via_rpc', '1', true);
    update public.trips set status = 'done' where id = p_trip_id;
  end if;

  v_result := jsonb_build_object(
    'trip_id', p_trip_id,
    'status', 'done',
    'fact_days', v_draft->'fact_days',
    'fact_nights', p_fact_nights,
    'fact_cost', v_draft->'fact_cost',
    'tasks', (select coalesce(jsonb_agg(jsonb_build_object('task_id', t->'task_id', 'number', t->'number', 'title', t->'title', 'hours', t->'hours')), '[]'::jsonb)
              from jsonb_array_elements(v_draft->'tasks') t)
  );
  perform fin.log_audit('trip', p_trip_id, 'trip_accept', '', null, v_result);
  return fin.op_record(p_operation_id, 'fin_trip_accept', v_payload, v_result);
end
$function$;
revoke all on function public.fin_trip_accept(text,uuid,integer,uuid[],text) from public,anon;
grant execute on function public.fin_trip_accept(text,uuid,integer,uuid[],text) to authenticated,service_role;

-- A suggested split may only use the person's own selected work. If no
-- assignment matches, leave the pool intact for a documented manual decision.
create or replace function fin.distribute_by_norms(p_task_id uuid,p_trip_id uuid)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  person record;
  work_ids uuid[];
  weights numeric[];
  amounts numeric[];
  result jsonb := '[]'::jsonb;
  i integer;
begin
  if p_trip_id is null then return result; end if;
  for person in select profile_id,hours from fin.task_presence
    where task_id=p_task_id and trip_id=p_trip_id and hours>0 order by profile_id
  loop
    select array_agg(w.id order by w.position,w.created_at,w.id),
           array_agg(w.norm_hours order by w.position,w.created_at,w.id)
      into work_ids,weights
      from fin.task_works w join fin.task_work_crew c on c.work_id=w.id
      where w.task_id=p_task_id and c.profile_id=person.profile_id
        and fin.in_fact_scope(p_task_id,p_trip_id,w.id);
    if work_ids is null then continue; end if;
    -- One cent of the scaled amount corresponds to 0.001 h. The original
    -- allocator puts the rounding residual on the largest weight.
    amounts:=fin.allocate_amount(person.hours*10,weights);
    if exists(select from unnest(amounts) n where n<0) then
      -- With many tiny shares, rounding up could exhaust the largest share.
      -- Floor the thousandths first, then place the remainder on the largest.
      select array_agg(trunc(person.hours*1000*w/total)/100 order by ord) into amounts
      from unnest(weights) with ordinality u(w,ord)
      cross join (select sum(z) total from unnest(weights) z) v;
      i:=array_position(weights,(select max(z) from unnest(weights) z));
      amounts[i]:=amounts[i]+person.hours*10-(select sum(z) from unnest(amounts) z);
    end if;
    for i in 1..cardinality(work_ids) loop
      if amounts[i]>0 then
        result:=result||jsonb_build_object('work_id',work_ids[i],'profile_id',person.profile_id,'hours',round(amounts[i]/10,3));
      end if;
    end loop;
  end loop;
  return result;
end $$;
-- A material in the estimate can be consumed by more than one work on a trip.
alter table fin.material_usage
  drop constraint material_usage_material_id_trip_id_key,
  add constraint material_usage_per_work unique nulls not distinct(material_id,trip_id,work_id);

select pg_temp.fin_patch('fin.task_plan_fact',
$a$from fin.material_usage u where u.material_id=m.id and u.work_id=m.work_id$a$,
$b$from fin.material_usage u where u.material_id=m.id and u.work_id=v_w.id$b$);

select pg_temp.fin_patch('fin.task_plan_fact',
$a$'plan',jsonb_build_object('qty',m.qty_plan,'cost',round(m.qty_plan*m.unit_cost,2),
            'sale',round(m.qty_plan * fin.material_unit_sale(m.sale_price,m.unit_cost,
              coalesce((v_terms->>'warranty')::boolean,false),
              coalesce((v_terms->>'materials_at_cost')::boolean,false)),2)),
$a$,
$b$'plan',case when m.work_id<>v_w.id then jsonb_build_object('qty',0,'sale',0,'cost',0) else jsonb_build_object('qty',m.qty_plan,'cost',round(m.qty_plan*m.unit_cost,2),
            'sale',round(m.qty_plan * fin.material_unit_sale(m.sale_price,m.unit_cost,
              coalesce((v_terms->>'warranty')::boolean,false),
              coalesce((v_terms->>'materials_at_cost')::boolean,false)),2)) end,
$b$);

select pg_temp.fin_patch('fin.task_plan_fact',
$a$a on true where m.work_id=v_w.id$a$,
$b$a on true where m.task_id=p_task_id and (m.work_id=v_w.id or a.qty is not null)$b$);

select pg_temp.fin_patch('public.fin_work_fact_save',
$a$v_has_hours boolean;$a$,
$b$v_has_hours boolean;
  v_before jsonb;
  v_change text;
  v_exception boolean;$b$);

select pg_temp.fin_patch('public.fin_work_fact_save',
$a$  delete from fin.work_facts where task_id = p_task_id and trip_id is not distinct from p_trip_id;$a$,
$b$  if (select count(distinct q->>'work_id') from jsonb_array_elements(p_works) q)<>jsonb_array_length(p_works) then
    perform fin.raise_error('duplicate_work','Повтор работы в факте.','works','22023');
  end if;
  -- The responsible manager has already been checked.
  select v into v_before from jsonb_array_elements(public.fin_task_fact_view(p_task_id)->'sources') v
    where (v->>'trip_id')::uuid is not distinct from p_trip_id;
  select nullif(btrim(q->>'reason'),'') into v_change from jsonb_array_elements(p_works) q
    where nullif(btrim(q->>'reason'),'') is not null limit 1;
  if exists(select from jsonb_array_elements(p_materials) u
            join fin.task_materials m on m.id=(u->>'material_id')::uuid
            group by m.id,coalesce((u->>'work_id')::uuid,m.work_id) having count(*)>1) then
    perform fin.raise_error('duplicate_material','Материал повторяется в одной работе.','materials','22023');
  end if;
  select exists (
    select 1 from (select work_id,revenue_override from fin.work_facts
                  where task_id=p_task_id and trip_id is not distinct from p_trip_id) f
      full join (select (q->>'work_id')::uuid work_id,round(nullif(q->>'revenue_override','')::numeric,2) revenue_override
                 from jsonb_array_elements(p_works) q) t using(work_id)
    where f.revenue_override is distinct from t.revenue_override
  ) into v_exception;
  if v_exception and v_change is null then
    perform fin.raise_error('reason_required','Укажите причину изменения прихода.','change_reason','22023');
  end if;
  delete from fin.work_facts where task_id = p_task_id and trip_id is not distinct from p_trip_id;$b$);

select pg_temp.fin_patch('public.fin_work_fact_save',
$a$        insert into fin.work_fact_hours($a$,
$b$        if not exists(select from fin.task_work_crew c where c.work_id=v_work_id and c.profile_id=v_h.key::uuid)
           and v_change is null then
          perform fin.raise_error('reason_required','Исполнитель вне команды работы. Укажите причину.','change_reason','22023');
        end if;
        insert into fin.work_fact_hours($b$);

select pg_temp.fin_patch('public.fin_work_fact_save',
$a$if v_work_id is distinct from v_mat.work_id or not fin.in_fact_scope(p_task_id,p_trip_id,v_work_id) then$a$,
$b$if not fin.in_fact_scope(p_task_id,p_trip_id,v_mat.work_id)
       or not fin.in_fact_scope(p_task_id,p_trip_id,v_work_id) then$b$);

select pg_temp.fin_patch('public.fin_work_fact_save',
$a$or (v_item->>'qty')::numeric < 0 then$a$,
$b$or (v_item->>'qty')::numeric < 0 or (v_item->>'qty')::numeric >= 'Infinity'::numeric then$b$);

select pg_temp.fin_patch('public.fin_work_fact_save',
$a$'work_fact_save', '', null, v_payload$a$,
$b$'work_fact_save', coalesce(v_change,v_reason,''), v_before, v_payload$b$);

select pg_temp.fin_patch('public.fin_task_close',
$a$  v_view := public.fin_task_fact_view(p_task_id);$a$,
$b$  -- Serialize closing against trip income corrections and retain one consistent snapshot.
  perform 1 from fin.trip_settlements s join fin.trip_circles c on c.trip_id=s.trip_id
    where c.task_id=p_task_id and c.state<>'cancelled' order by s.trip_id for update of s;
  v_view := public.fin_task_fact_view(p_task_id);$b$);

-- Retain the origin of the proposed distance across a manual billing change.
-- Clients can restore the proposal without another ORS request. Unknown
-- historical routes stay unknown and never acquire an invented provenance.
alter table fin.trip_circles add column router_source text;
select pg_temp.fin_patch('fin.keep_router_km',
$a$  if new.route_source = 'manual' then$a$,
$b$  if new.route_source <> 'manual' then
    new.router_source := new.route_source;
  elsif tg_op='UPDATE' and old.route_source<>'manual' then
    new.router_source := old.route_source;
  end if;
  if new.route_source = 'manual' then$b$);
select pg_temp.fin_patch('public.fin_circle_save',
$a$  v_comp := fin.circle_compute($a$,
$b$  if coalesce((p_data->>'reset_router_km')::boolean,false) then
    if not v_has_circle or v_circle.router_km is null or v_circle.router_km<=0 then
      perform fin.raise_error('missing_route','Нет сохранённого расчёта маршрута.','route_km','22023');
    end if;
    v_route_km := v_circle.router_km;
    v_source := coalesce(v_circle.router_source,v_circle.route_source);
    v_drive_hours := v_circle.drive_hours;
  end if;
  if v_route_km >= 'Infinity'::numeric or v_drive_hours >= 'Infinity'::numeric then
    perform fin.raise_error('invalid_route','Проверьте километры и длительность пути.','route_km','22023');
  end if;
  v_comp := fin.circle_compute($b$);
select pg_temp.fin_patch('public.fin_circle_save',
$a$  update fin.trip_plans
     set updated_at = now(),$a$,
$b$  update fin.trip_plans
     set revision=revision+1, updated_at = now(),$b$);

-- The editor and the server must agree on when a draft can be launched.
select pg_temp.fin_patch('public.fin_trip_view',
$a$  v_stage_label := case v_stage$a$,
$b$  if v_stage='ready_to_launch' and (coalesce(v_route_km,0)<=0 or exists(
    select from fin.trip_circles c where c.trip_id=p_trip_id and c.state<>'cancelled'
      and (c.state<>'draft' or c.route_km<=0 or c.route_km>='Infinity'::numeric
        or not exists(select from fin.trip_circle_works cw join fin.task_works w on w.id=cw.work_id
                      where cw.circle_id=c.id and w.task_id=c.task_id and w.status='planned'))
  )) then
    v_stage:='draft';
  end if;
  v_stage_label := case v_stage$b$);
select pg_temp.fin_patch('public.fin_trip_view',
$a$    when v_stage = 'draft' then 'Заполните даты выезда и бригаду'$a$,
$b$    when v_stage='draft' and coalesce(v_route_km,0)<=0 then 'Рассчитайте маршрут выезда'
    when v_stage='draft' and cardinality(fin.trip_crew(v_trip))>0 and v_trip.date_from is not null and v_trip.date_to is not null
      then 'Проверьте работы и километры каждого круга в заданиях'
    when v_stage = 'draft' then 'Заполните даты выезда и бригаду'$b$);

select pg_temp.fin_patch('public.fin_trip_income_correct',
  'if v_val is null or v_val < 0 then',
  'if v_val is null or v_val < 0 or v_val >= ''Infinity''::numeric then');

drop function pg_temp.fin_patch(text,text,text,integer);
notify pgrst,'reload schema';
