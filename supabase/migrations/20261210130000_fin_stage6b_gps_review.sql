-- Этап 6 (доведение): сверка GPS-записи одной страницей.
--
-- Решение по стоянке принимается одной операцией fin_stay_decide: задание
-- (или несколько с часами), судьба достройки (целиком / частично / отклонить)
-- и состав. Присутствие по-прежнему пишется в trip_stays через существующую
-- проверку public.trip_presence_save — GPS-часть неизменна, пересечения
-- инженеров запрещены. Финансовый слой хранит решение и часы по заданиям.

begin;

-- 1. Решения по стоянкам --------------------------------------------------------------------------
create type fin.stay_decision as enum ('task', 'split', 'ignore');

create table fin.stay_decisions (
  stay_id uuid primary key references public.trip_stays(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  decision fin.stay_decision not null,
  presence_hours numeric(10,3) not null default 0 check (presence_hours >= 0),
  recovery text check (recovery in ('full', 'partial', 'reject', 'none')),
  decided_by uuid,
  decided_at timestamptz not null default now(),
  revision integer not null default 1
);
create index fin_stay_decisions_trip_idx on fin.stay_decisions(trip_id);
alter table fin.stay_decisions enable row level security;
revoke all on fin.stay_decisions from public, anon, authenticated;

-- Перенос уже принятых решений из старой сверки.
insert into fin.stay_decisions(stay_id, trip_id, decision, presence_hours, recovery, decided_by, decided_at)
select s.id, s.trip_id,
  case when s.status = 'rejected' then 'ignore'::fin.stay_decision
       when (select count(*) from fin.stay_task_hours h where h.stay_id = s.id) > 1 then 'split'::fin.stay_decision
       else 'task'::fin.stay_decision end,
  fin.stay_presence_hours(s),
  case when jsonb_array_length(coalesce(s.presence_evidence->'recovery_parts', '[]'::jsonb)) = 0 then 'none' else null end,
  s.mgr_by, coalesce(s.mgr_at, now())
from public.trip_stays s
join public.trips t on t.id = s.trip_id and t.deleted_at is null
where s.status in ('approved', 'rejected');

-- 2. Достройка: принятие частей по режиму ---------------------------------------------------------
create function fin.recovery_acceptance(p_stay public.trip_stays, p_recovery jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_parts jsonb := coalesce(p_stay.presence_evidence->'recovery_parts', '[]'::jsonb);
  v_mode text := coalesce(p_recovery->>'mode', 'full');
  v_minutes numeric;
  v_part jsonb;
  v_result jsonb := '{}'::jsonb;
begin
  if jsonb_array_length(v_parts) = 0 then
    return coalesce(p_stay.recovery_acceptance, '{}'::jsonb);
  end if;
  if v_mode not in ('full', 'partial', 'reject') then
    perform fin.raise_error('invalid_recovery', 'Выберите: целиком, частично или отклонить.', 'recovery', '22023');
  end if;
  if v_mode = 'partial' and jsonb_typeof(p_recovery->'parts') = 'object' then
    for v_part in select value from jsonb_array_elements(v_parts) loop
      v_minutes := coalesce((p_recovery->'parts'->>(v_part->>'key'))::numeric, 0);
      if v_minutes < 0 or v_minutes > (v_part->>'minutes')::numeric + 0.001 then
        perform fin.raise_error('invalid_recovery', 'Принятая часть достройки длиннее самой достройки.', 'recovery', '22023');
      end if;
      v_result := v_result || jsonb_build_object(v_part->>'key', round(v_minutes, 3));
    end loop;
    return v_result;
  end if;
  if v_mode = 'partial' then
    if jsonb_array_length(v_parts) <> 1 then
      perform fin.raise_error('recovery_parts', 'Укажите принятые минуты по каждой части достройки.', 'recovery', '22023');
    end if;
    v_minutes := (p_recovery->>'minutes')::numeric;
    if v_minutes is null or v_minutes < 0 or v_minutes > (v_parts->0->>'minutes')::numeric + 0.001 then
      perform fin.raise_error('invalid_recovery', 'Принятая часть достройки должна быть от 0 до её длительности.', 'recovery', '22023');
    end if;
    return jsonb_build_object(v_parts->0->>'key', round(v_minutes, 3));
  end if;
  for v_part in select value from jsonb_array_elements(v_parts) loop
    v_result := v_result || jsonb_build_object(v_part->>'key',
      case when v_mode = 'full' then (v_part->>'minutes')::numeric else 0 end);
  end loop;
  return v_result;
end
$$;

-- 3. RPC: решение по стоянке -------------------------------------------------------------------
create function public.fin_stay_decide(
  p_operation_id text,
  p_stay_id uuid,
  p_decision text,
  p_task_hours jsonb default '[]'::jsonb,
  p_recovery jsonb default null,
  p_crew uuid[] default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
  v_replay := fin.op_replay(p_operation_id, 'fin_stay_decide', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;
  if p_decision not in ('task', 'split', 'ignore') then
    perform fin.raise_error('invalid_decision', 'Неизвестное решение по стоянке.', 'decision', '22023');
  end if;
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
        if (v_item->>'hours')::numeric is null or (v_item->>'hours')::numeric < 0 then
          perform fin.raise_error('invalid_hours', 'Часы не могут быть отрицательными.', 'task_hours', '22023');
        end if;
        v_sum := v_sum + round((v_item->>'hours')::numeric, 3);
      end loop;
      if abs(v_sum - v_hours) > 0.001 then
        perform fin.raise_error('hours_mismatch',
          format('Сумма по заданиям (%s ч) должна равняться времени стоянки (%s ч).', round(v_sum, 2), round(v_hours, 2)),
          'task_hours', '22023');
      end if;
    end if;
    v_first_task := (v_rows->0->>'task_id')::uuid;
    select o.job_id into v_job from public.service_orders o where o.id = v_first_task;
  end if;

  v_crew := coalesce(nullif(p_crew, '{}'::uuid[]), nullif(v_stay.crew_ids, '{}'::uuid[]), nullif(fin.trip_crew(v_trip), '{}'::uuid[]), '{}'::uuid[]);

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
$$;

-- 4. RPC: страница сверки GPS-записи ------------------------------------------------------------
create function public.fin_gps_review_view(p_trip_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_trip public.trips;
  v_tasks jsonb;
  v_stays jsonb;
  v_draft jsonb;
  v_settled boolean;
  v_total integer;
  v_decided integer;
begin
  select * into v_trip from public.trips where id = p_trip_id and deleted_at is null;
  if not found then
    perform fin.raise_error('not_found', 'Выезд не найден.', 'trip_id', 'P0002');
  end if;
  v_settled := exists(select 1 from fin.trip_settlements s where s.trip_id = p_trip_id);

  select coalesce(jsonb_agg(jsonb_build_object(
      'task_id', r.task_id, 'job_id', r.job_id, 'circle_id', r.circle_id,
      'number', o.number, 'title', coalesce(o.title, ''),
      'hours', coalesce((select round(sum(h.hours), 3) from fin.stay_task_hours h
                          join public.trip_stays s on s.id = h.stay_id and s.status = 'approved'
                         where h.task_id = r.task_id and s.trip_id = p_trip_id), 0)
    ) order by r.ordinal), '[]'::jsonb)
    into v_tasks
  from fin.trip_task_rows(p_trip_id) r
  join public.service_orders o on o.id = r.task_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id,
      'stay_from', s.stay_from,
      'stay_to', s.stay_to,
      'lat', s.lat,
      'lng', s.lng,
      'status', s.status,
      'job_id', s.job_id,
      'crew_ids', to_jsonb(coalesce(s.crew_ids, '{}'::uuid[])),
      'manual', coalesce(s.manual_origin, false),
      'gps_minutes', case when s.presence_evidence is null then null
        else round(dlight_private.interval_minutes(s.presence_evidence->'gps_intervals'), 3) end,
      'minutes', case when s.status = 'approved' then s.minutes_mgr
        when s.presence_evidence is not null then round(dlight_private.interval_minutes(s.presence_evidence->'gps_intervals'), 3)
        else s.minutes_raw end,
      'recovery_parts', coalesce((select jsonb_agg(jsonb_build_object(
          'key', p->>'key', 'from', p->>'from', 'to', p->>'to', 'minutes', (p->>'minutes')::numeric,
          'accepted', coalesce((s.recovery_acceptance->>(p->>'key'))::numeric, null)))
        from jsonb_array_elements(coalesce(s.presence_evidence->'recovery_parts', '[]'::jsonb)) p), '[]'::jsonb),
      'decision', d.decision,
      'recovery', d.recovery,
      'presence_hours', coalesce(d.presence_hours, fin.stay_presence_hours(s)),
      'split', x.split,
      'open', x.open
    ) order by s.stay_from, s.id), '[]'::jsonb),
    count(*), count(*) filter (where not x.open)
    into v_stays, v_total, v_decided
  from public.trip_stays s
  left join fin.stay_decisions d on d.stay_id = s.id
  cross join lateral (select fin.stay_split(s) as split) sp
  cross join lateral (select sp.split as split,
    -- Разобрана: отклонена или подтверждена с распределением по заданиям.
    not (s.status = 'rejected' or (s.status = 'approved' and sp.split->>'state' = 'ok')) as open) x
  where s.trip_id = p_trip_id;

  begin
    v_draft := fin.trip_settlement_draft(p_trip_id, null);
  exception when others then
    v_draft := jsonb_build_object('error', sqlerrm);
  end;

  return jsonb_build_object(
    'trip', jsonb_build_object('id', v_trip.id, 'number', v_trip.number, 'status', v_trip.status,
      'started_at', v_trip.started_at, 'finished_at', v_trip.finished_at, 'date_from', v_trip.date_from,
      'date_to', v_trip.date_to, 'fact_km', v_trip.fact_km, 'vehicle_id', v_trip.vehicle_id,
      'workbench_revision', v_trip.workbench_revision),
    'settled', v_settled,
    'editable', not v_settled and v_trip.status in ('in_progress', 'finished', 'done')
      and coalesce(dlight_private.responsibility_manager('trip', p_trip_id), false),
    'can_accept', not v_settled and v_trip.status in ('finished', 'done'),
    'counts', jsonb_build_object('total', v_total, 'decided', v_decided, 'open', v_total - v_decided),
    'tasks', v_tasks,
    'tasks_without_hours', (select coalesce(jsonb_agg(t), '[]'::jsonb) from jsonb_array_elements(v_tasks) t where (t->>'hours')::numeric = 0),
    'stays', v_stays,
    'money', case when v_draft ? 'error' then v_draft else jsonb_build_object(
      'plan_income', v_draft->'plan_income',
      'fact_cost', v_draft->'fact_cost',
      'cost_exceeds_income', v_draft->'cost_exceeds_income',
      'issues', v_draft->'issues') end
  );
end
$$;

-- 5. Привилегии ---------------------------------------------------------------------------------
revoke all on function fin.recovery_acceptance(public.trip_stays, jsonb) from public, anon, authenticated;
revoke all on function public.fin_stay_decide(text, uuid, text, jsonb, jsonb, uuid[]) from public, anon, authenticated;
revoke all on function public.fin_gps_review_view(uuid) from public, anon, authenticated;
grant execute on function public.fin_stay_decide(text, uuid, text, jsonb, jsonb, uuid[]) to authenticated, service_role;
grant execute on function public.fin_gps_review_view(uuid) to authenticated, service_role;

commit;
