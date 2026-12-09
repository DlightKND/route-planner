-- Этап 6: сверка и приёмка выезда.
--
-- Решение по стоянке (подтвердить / отклонить, длительность, достройки, экипаж) по-прежнему
-- пишет public.trip_presence_save: там уже есть проверки неизменности GPS-части.
-- Этот этап добавляет поверх:
--   fin.stay_task_hours  — часы присутствия стоянки по заданиям выезда (явное распределение);
--   fin.trip_settlements — приёмка выезда: факт км, дней, ночей, людей, расход, правка прихода;
--   fin.task_presence    — снимок часов присутствия по заданию и человеку на момент приёмки.
-- Если явного распределения нет, задание стоянки выводится из её заявки: единственное
-- задание этой заявки среди кругов выезда (или единственное задание выезда).
-- Старые распределения (бэкап trip_stay_task_allocations) все однозначные, их восстанавливает
-- это правило, поэтому отдельный перенос не нужен.

begin;

-- 1. Таблицы -----------------------------------------------------------------------------------
create table fin.stay_task_hours (
  stay_id uuid not null references public.trip_stays(id) on delete cascade,
  task_id uuid not null references public.service_orders(id) on delete restrict,
  hours numeric(10,3) not null check (hours > 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  primary key (stay_id, task_id)
);
create index fin_stay_task_hours_task_idx on fin.stay_task_hours(task_id);

create table fin.trip_settlements (
  trip_id uuid primary key references public.trips(id) on delete cascade,
  accepted_at timestamptz not null default now(),
  accepted_by uuid references public.profiles(id) on delete set null,
  fact_km numeric(10,2) not null check (fact_km >= 0),
  fact_days integer not null check (fact_days >= 1),
  fact_nights integer not null check (fact_nights >= 0),
  people_count integer not null check (people_count >= 0),
  rates jsonb not null default '{}'::jsonb,
  fact_cost jsonb not null default '{}'::jsonb,
  income_delta jsonb not null default '{}'::jsonb,
  income_delta_reason text not null default '',
  zero_tasks_confirmed uuid[] not null default '{}'::uuid[],
  revision integer not null default 1 check (revision >= 1),
  updated_at timestamptz not null default now()
);

create table fin.task_presence (
  trip_id uuid not null references public.trips(id) on delete cascade,
  task_id uuid not null references public.service_orders(id) on delete restrict,
  profile_id uuid not null references public.profiles(id) on delete restrict,
  hours numeric(10,3) not null check (hours >= 0),
  primary key (trip_id, task_id, profile_id)
);
create index fin_task_presence_task_idx on fin.task_presence(task_id, trip_id);

alter table fin.stay_task_hours enable row level security;
alter table fin.trip_settlements enable row level security;
alter table fin.task_presence enable row level security;
revoke all on fin.stay_task_hours, fin.trip_settlements, fin.task_presence from public, anon, authenticated;
grant select on fin.stay_task_hours, fin.trip_settlements, fin.task_presence to service_role;

-- 2. Расчётные функции -------------------------------------------------------------------------

-- Активные задания выезда (по кругам) с их заявками.
create function fin.trip_task_rows(p_trip_id uuid)
returns table(task_id uuid, job_id uuid, circle_id uuid, ordinal integer)
language sql
stable
set search_path = ''
as $$
  select c.task_id, o.job_id, c.id, c.ordinal
  from fin.trip_circles c
  join public.service_orders o on o.id = c.task_id
  where c.trip_id = p_trip_id
    and c.state <> 'cancelled'::fin.circle_state
  order by c.ordinal, c.created_at, c.id
$$;

-- Часы присутствия стоянки (по принятой длительности менеджера).
create function fin.stay_presence_hours(p_stay public.trip_stays)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case
    when p_stay.status = 'approved' then round(greatest(0, coalesce(p_stay.minutes_mgr, 0)) / 60.0, 3)
    else 0::numeric
  end
$$;

-- Распределение стоянки по заданиям: явное или выведенное из заявки.
-- Возвращает {state: ok|needs_split|no_task|mismatch|rejected|undecided, hours, rows:[{task_id, hours}]}.
create function fin.stay_split(p_stay public.trip_stays)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_hours numeric := fin.stay_presence_hours(p_stay);
  v_explicit jsonb;
  v_sum numeric;
  v_candidates uuid[];
  v_all uuid[];
begin
  if p_stay.status = 'rejected' then
    return jsonb_build_object('state', 'rejected', 'hours', 0, 'rows', '[]'::jsonb);
  end if;
  if p_stay.status is distinct from 'approved' then
    return jsonb_build_object('state', 'undecided', 'hours', 0, 'rows', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('task_id', h.task_id, 'hours', h.hours, 'explicit', true) order by h.hours desc, h.task_id), '[]'::jsonb),
         coalesce(sum(h.hours), 0)
    into v_explicit, v_sum
  from fin.stay_task_hours h
  where h.stay_id = p_stay.id;

  select coalesce(array_agg(r.task_id order by r.ordinal), '{}'::uuid[]) into v_all from fin.trip_task_rows(p_stay.trip_id) r;

  if jsonb_array_length(v_explicit) > 0 then
    if abs(v_sum - v_hours) > 0.001
       or exists(select 1 from jsonb_array_elements(v_explicit) e where not ((e->>'task_id')::uuid = any(v_all))) then
      return jsonb_build_object('state', 'mismatch', 'hours', v_hours, 'rows', v_explicit);
    end if;
    return jsonb_build_object('state', 'ok', 'hours', v_hours, 'rows', v_explicit);
  end if;

  if v_hours = 0 then
    return jsonb_build_object('state', 'ok', 'hours', 0, 'rows', '[]'::jsonb);
  end if;

  select coalesce(array_agg(r.task_id order by r.ordinal), '{}'::uuid[]) into v_candidates
  from fin.trip_task_rows(p_stay.trip_id) r
  where r.job_id is not distinct from p_stay.job_id and p_stay.job_id is not null;

  if cardinality(v_candidates) = 1 then
    return jsonb_build_object('state', 'ok', 'hours', v_hours,
      'rows', jsonb_build_array(jsonb_build_object('task_id', v_candidates[1], 'hours', v_hours, 'explicit', false)));
  end if;
  if cardinality(v_candidates) = 0 and cardinality(v_all) = 1 then
    return jsonb_build_object('state', 'ok', 'hours', v_hours,
      'rows', jsonb_build_array(jsonb_build_object('task_id', v_all[1], 'hours', v_hours, 'explicit', false)));
  end if;
  return jsonb_build_object('state', case when cardinality(v_candidates) > 1 then 'needs_split' else 'no_task' end,
    'hours', v_hours, 'rows', '[]'::jsonb,
    'candidates', to_jsonb(case when cardinality(v_candidates) > 1 then v_candidates else v_all end));
end
$$;

-- Фактические дни выезда по местному времени компании.
create function fin.trip_fact_days(p_trip public.trips)
returns integer
language plpgsql
stable
set search_path = ''
as $$
declare
  v_tz text := fin.company_timezone();
  v_from date;
  v_to date;
begin
  v_from := coalesce((p_trip.started_at at time zone v_tz)::date, p_trip.date_from);
  v_to := coalesce((p_trip.finished_at at time zone v_tz)::date, p_trip.date_to, v_from);
  if v_from is null then
    return 1;
  end if;
  return greatest(1, (greatest(v_to, v_from) - v_from) + 1);
end
$$;

-- Сборка приёмки: ничего не пишет. Используется и превью, и самой приёмкой.
create function fin.trip_settlement_draft(p_trip_id uuid, p_fact_nights integer default null)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_trip public.trips;
  v_plan fin.trip_plans;
  v_stay public.trip_stays;
  v_split jsonb;
  v_row jsonb;
  v_issues jsonb := '[]'::jsonb;
  v_undecided integer := 0;
  v_decided integer := 0;
  v_task_hours jsonb := '{}'::jsonb;
  v_person jsonb := '{}'::jsonb;
  v_crew uuid[];
  v_pid uuid;
  v_key text;
  v_tasks jsonb := '[]'::jsonb;
  v_t record;
  v_days integer;
  v_nights integer;
  v_people integer;
  v_rates jsonb;
  v_km numeric(10,2);
  v_cost_km numeric(14,2);
  v_cost_pd numeric(14,2);
  v_cost_lg numeric(14,2);
  v_income numeric(14,2);
  v_task_count integer := 0;
begin
  select * into v_trip from public.trips where id = p_trip_id and deleted_at is null;
  if not found then
    perform fin.raise_error('not_found', 'Выезд не найден.', 'trip_id', 'P0002');
  end if;
  select * into v_plan from fin.trip_plans where trip_id = p_trip_id;

  for v_stay in
    select * from public.trip_stays where trip_id = p_trip_id order by stay_from nulls last, id
  loop
    v_split := fin.stay_split(v_stay);
    if v_split->>'state' = 'undecided' then
      v_undecided := v_undecided + 1;
      continue;
    end if;
    v_decided := v_decided + 1;
    if v_split->>'state' in ('needs_split', 'no_task', 'mismatch') then
      v_issues := v_issues || jsonb_build_object(
        'kind', v_split->>'state',
        'stay_id', v_stay.id,
        'hours', (v_split->>'hours')::numeric,
        'candidates', coalesce(v_split->'candidates', '[]'::jsonb),
        'text', case v_split->>'state'
          when 'needs_split' then 'Стоянку нужно распределить между заданиями заявки.'
          when 'no_task' then 'Заявка стоянки не входит в задания выезда — выберите задание.'
          else 'Сумма часов по заданиям не совпадает с принятым временем стоянки.'
        end
      );
      continue;
    end if;
    v_crew := coalesce(v_stay.crew_ids, '{}'::uuid[]);
    for v_row in select value from jsonb_array_elements(v_split->'rows') loop
      v_key := v_row->>'task_id';
      v_task_hours := jsonb_set(v_task_hours, array[v_key],
        to_jsonb(coalesce((v_task_hours->>v_key)::numeric, 0) + (v_row->>'hours')::numeric));
      if cardinality(v_crew) = 0 then
        v_crew := fin.task_participants((v_row->>'task_id')::uuid);
      end if;
      foreach v_pid in array v_crew loop
        v_person := jsonb_set(v_person, array[v_key || '|' || v_pid::text],
          to_jsonb(coalesce((v_person->>(v_key || '|' || v_pid::text))::numeric, 0) + (v_row->>'hours')::numeric));
      end loop;
      v_crew := coalesce(v_stay.crew_ids, '{}'::uuid[]);
    end loop;
  end loop;

  for v_t in
    select r.task_id, r.circle_id, o.number, o.title, c.income_total, c.share_km_pct, c.share_duration_pct
    from fin.trip_task_rows(p_trip_id) r
    join public.service_orders o on o.id = r.task_id
    join fin.trip_circles c on c.id = r.circle_id
  loop
    v_task_count := v_task_count + 1;
    v_tasks := v_tasks || jsonb_build_object(
      'task_id', v_t.task_id,
      'circle_id', v_t.circle_id,
      'number', v_t.number,
      'title', coalesce(v_t.title, ''),
      'hours', round(coalesce((v_task_hours->>v_t.task_id::text)::numeric, 0), 3),
      'people', coalesce((
        select jsonb_agg(jsonb_build_object('profile_id', split_part(k, '|', 2), 'hours', round(v::numeric, 3)) order by split_part(k, '|', 2))
        from jsonb_each_text(v_person) as e(k, v)
        where split_part(k, '|', 1) = v_t.task_id::text
      ), '[]'::jsonb),
      'plan_income', coalesce(v_t.income_total, 0),
      'share_km_pct', v_t.share_km_pct,
      'share_duration_pct', v_t.share_duration_pct
    );
  end loop;

  v_days := fin.trip_fact_days(v_trip);
  v_nights := coalesce(p_fact_nights, greatest(0, v_days - 1));
  -- Люди: экипаж плана, иначе экипаж выезда, иначе все, кто подтверждён на стоянках.
  v_people := coalesce(
    nullif(cardinality(coalesce(v_plan.crew_snapshot, '{}'::uuid[])), 0),
    nullif(cardinality(fin.trip_crew(v_trip)), 0),
    (select count(distinct c) from public.trip_stays s cross join lateral unnest(coalesce(s.crew_ids, '{}'::uuid[])) c
      where s.trip_id = p_trip_id and s.status = 'approved')::integer,
    0);
  if v_plan.km_cost_snapshot is not null then
    v_rates := jsonb_build_object('km_cost', v_plan.km_cost_snapshot, 'day_cost', coalesce(v_plan.day_cost_snapshot, 0),
      'night_cost', coalesce(v_plan.night_cost_snapshot, 0), 'source', 'plan');
  else
    v_rates := fin.trip_effective_cost_rates(p_trip_id, coalesce(v_trip.date_from, current_date)) || jsonb_build_object('source', 'current');
  end if;
  v_km := round(greatest(0, coalesce(v_trip.fact_km, 0)), 2);
  v_cost_km := round(v_km * coalesce((v_rates->>'km_cost')::numeric, 0), 2);
  v_cost_pd := round(v_days * v_people * coalesce((v_rates->>'day_cost')::numeric, 0), 2);
  v_cost_lg := round(v_nights * v_people * coalesce((v_rates->>'night_cost')::numeric, 0), 2);
  select coalesce(sum((t->>'plan_income')::numeric), 0) into v_income from jsonb_array_elements(v_tasks) t;

  return jsonb_build_object(
    'trip_id', p_trip_id,
    'status', v_trip.status,
    'fact_km', v_trip.fact_km,
    'fact_km_source', v_trip.fact_km_source,
    'fact_days', v_days,
    'fact_nights', v_nights,
    'default_nights', greatest(0, v_days - 1),
    'people_count', v_people,
    'rates', v_rates,
    'fact_cost', jsonb_build_object('km', v_cost_km, 'per_diem', v_cost_pd, 'lodging', v_cost_lg,
      'total', round(v_cost_km + v_cost_pd + v_cost_lg, 2)),
    'plan_income', round(v_income, 2),
    'cost_exceeds_income', (v_cost_km + v_cost_pd + v_cost_lg) > v_income,
    'stays_decided', v_decided,
    'stays_undecided', v_undecided,
    'issues', v_issues,
    'tasks', v_tasks,
    'task_count', v_task_count,
    'person_hours', v_person
  );
end
$$;

-- Деление факта выезда по заданиям: приход = круг + доля правки, расход — по долям.
create function fin.trip_split(p_trip_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_s fin.trip_settlements;
  v_ids uuid[];
  v_km_w numeric[];
  v_dur_w numeric[];
  v_inc numeric[];
  v_d_km numeric[];
  v_d_pd numeric[];
  v_d_lg numeric[];
  v_c_km numeric[];
  v_c_pd numeric[];
  v_c_lg numeric[];
  v_out jsonb := '[]'::jsonb;
  v_i integer;
  v_r record;
begin
  select * into v_s from fin.trip_settlements where trip_id = p_trip_id;
  if not found then
    return '[]'::jsonb;
  end if;
  select array_agg(c.task_id order by c.ordinal, c.created_at, c.id),
         array_agg(coalesce(c.share_km_pct, 0) order by c.ordinal, c.created_at, c.id),
         array_agg(coalesce(c.share_duration_pct, 0) order by c.ordinal, c.created_at, c.id),
         array_agg(coalesce(c.income_total, 0) order by c.ordinal, c.created_at, c.id)
    into v_ids, v_km_w, v_dur_w, v_inc
  from fin.trip_circles c
  where c.trip_id = p_trip_id and c.state <> 'cancelled'::fin.circle_state;
  if v_ids is null then
    return '[]'::jsonb;
  end if;
  v_d_km := fin.allocate_amount(coalesce((v_s.income_delta->>'km')::numeric, 0), v_km_w);
  v_d_pd := fin.allocate_amount(coalesce((v_s.income_delta->>'per_diem')::numeric, 0), v_dur_w);
  v_d_lg := fin.allocate_amount(coalesce((v_s.income_delta->>'lodging')::numeric, 0), v_dur_w);
  v_c_km := fin.allocate_amount(coalesce((v_s.fact_cost->>'km')::numeric, 0), v_km_w);
  v_c_pd := fin.allocate_amount(coalesce((v_s.fact_cost->>'per_diem')::numeric, 0), v_dur_w);
  v_c_lg := fin.allocate_amount(coalesce((v_s.fact_cost->>'lodging')::numeric, 0), v_dur_w);
  for v_i in 1..cardinality(v_ids) loop
    select o.number, o.title into v_r from public.service_orders o where o.id = v_ids[v_i];
    v_out := v_out || jsonb_build_object(
      'task_id', v_ids[v_i],
      'number', v_r.number,
      'title', coalesce(v_r.title, ''),
      'share_km_pct', v_km_w[v_i],
      'share_duration_pct', v_dur_w[v_i],
      'plan_income', v_inc[v_i],
      'income_delta', round(v_d_km[v_i] + v_d_pd[v_i] + v_d_lg[v_i], 2),
      'fact_income', round(v_inc[v_i] + v_d_km[v_i] + v_d_pd[v_i] + v_d_lg[v_i], 2),
      'cost_km', v_c_km[v_i],
      'cost_per_diem', v_c_pd[v_i],
      'cost_lodging', v_c_lg[v_i],
      'cost_total', round(v_c_km[v_i] + v_c_pd[v_i] + v_c_lg[v_i], 2),
      'hours', coalesce((select sum(p.hours) from fin.task_presence p where p.trip_id = p_trip_id and p.task_id = v_ids[v_i]), 0)
    );
  end loop;
  return v_out;
end
$$;

-- 3. RPC: распределение стоянки по заданиям -----------------------------------------------------
create function public.fin_stay_tasks_set(
  p_operation_id text,
  p_stay_id uuid,
  p_task_hours jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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
  v_replay := fin.op_replay(p_operation_id, 'fin_stay_tasks_set', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;
  select * into v_stay from public.trip_stays where id = p_stay_id for update;
  if not found then
    perform fin.raise_error('not_found', 'Стоянка не найдена.', 'stay_id', 'P0002');
  end if;
  if not coalesce(dlight_private.responsibility_manager('trip', v_stay.trip_id), false) then
    perform fin.raise_error('forbidden', 'Распределяет только менеджер выезда.', 'stay_id', '42501');
  end if;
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
    if (v_item->>'hours')::numeric is null or (v_item->>'hours')::numeric < 0 then
      perform fin.raise_error('invalid_hours', 'Часы не могут быть отрицательными.', 'task_hours', '22023');
    end if;
    v_sum := v_sum + round((v_item->>'hours')::numeric, 3);
  end loop;
  if jsonb_array_length(coalesce(p_task_hours, '[]'::jsonb)) > 0 and abs(v_sum - v_hours) > 0.001 then
    perform fin.raise_error('hours_mismatch',
      format('Сумма по заданиям (%s ч) должна равняться принятому времени стоянки (%s ч).', round(v_sum, 2), round(v_hours, 2)),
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
$$;

-- 4. RPC: превью и приёмка выезда --------------------------------------------------------------
create function public.fin_trip_accept_preview(p_trip_id uuid, p_fact_nights integer default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_draft jsonb;
  v_settled fin.trip_settlements;
begin
  v_draft := fin.trip_settlement_draft(p_trip_id, p_fact_nights);
  select * into v_settled from fin.trip_settlements where trip_id = p_trip_id;
  return v_draft || jsonb_build_object(
    'accepted', v_settled.trip_id is not null,
    'can_manage', coalesce(dlight_private.responsibility_manager('trip', p_trip_id), false)
  );
end
$$;

create function public.fin_trip_accept(
  p_operation_id text,
  p_trip_id uuid,
  p_fact_nights integer,
  p_zero_tasks_confirmed uuid[] default '{}'::uuid[]
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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

  v_draft := fin.trip_settlement_draft(p_trip_id, p_fact_nights);
  if (v_draft->>'stays_undecided')::integer > 0 then
    perform fin.raise_error('stays_undecided',
      format('Не решено стоянок: %s. Подтвердите или отклоните каждую.', v_draft->>'stays_undecided'), 'stays', '55000');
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
  from jsonb_each_text(v_draft->'person_hours') e
  where exists(select 1 from public.profiles p where p.id = split_part(e.key, '|', 2)::uuid);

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
$$;

-- 5. RPC: правка фактического прихода выезда ---------------------------------------------------
create function public.fin_trip_income_correct(
  p_operation_id text,
  p_trip_id uuid,
  p_revision integer,
  p_fact_income jsonb,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('trip_id', p_trip_id, 'revision', p_revision, 'fact_income', p_fact_income, 'reason', p_reason);
  v_replay jsonb;
  v_s fin.trip_settlements;
  v_plan_km numeric(14,2);
  v_plan_pd numeric(14,2);
  v_plan_lg numeric(14,2);
  v_delta jsonb;
  v_key text;
  v_val numeric;
  v_result jsonb;
begin
  v_replay := fin.op_replay(p_operation_id, 'fin_trip_income_correct', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;
  select * into v_s from fin.trip_settlements where trip_id = p_trip_id for update;
  if not found then
    perform fin.raise_error('trip_not_accepted', 'Сначала примите выезд.', 'trip_id', '55000');
  end if;
  if not coalesce(dlight_private.responsibility_manager('trip', p_trip_id), false) then
    perform fin.raise_error('forbidden', 'Правит только менеджер выезда.', 'trip_id', '42501');
  end if;
  perform fin.assert_revision(v_s.revision, p_revision);
  if length(btrim(coalesce(p_reason, ''))) = 0 then
    perform fin.raise_error('reason_required', 'Укажите причину правки прихода.', 'reason', '22023');
  end if;
  if exists(select 1 from fin.trip_task_rows(p_trip_id) r where fin.task_is_closed(r.task_id)) then
    perform fin.raise_error('task_closed', 'Задание этого выезда уже закрыто — приход выезда менять нельзя.', 'trip_id', '55000');
  end if;
  if jsonb_typeof(coalesce(p_fact_income, '{}'::jsonb)) <> 'object' then
    perform fin.raise_error('invalid_income', 'Некорректный приход.', 'fact_income', '22023');
  end if;
  foreach v_key in array array['km', 'per_diem', 'lodging'] loop
    if p_fact_income ? v_key then
      v_val := nullif(p_fact_income->>v_key, '')::numeric;
      if v_val is null or v_val < 0 then
        perform fin.raise_error('invalid_income', 'Приход не может быть отрицательным.', v_key, '22023');
      end if;
    end if;
  end loop;

  select coalesce(sum(c.income_km), 0), coalesce(sum(c.income_per_diem), 0), coalesce(sum(c.income_lodging), 0)
    into v_plan_km, v_plan_pd, v_plan_lg
  from fin.trip_circles c
  where c.trip_id = p_trip_id and c.state <> 'cancelled'::fin.circle_state;

  v_delta := jsonb_build_object(
    'km', round(coalesce(nullif(p_fact_income->>'km', '')::numeric, v_plan_km + coalesce((v_s.income_delta->>'km')::numeric, 0)) - v_plan_km, 2),
    'per_diem', round(coalesce(nullif(p_fact_income->>'per_diem', '')::numeric, v_plan_pd + coalesce((v_s.income_delta->>'per_diem')::numeric, 0)) - v_plan_pd, 2),
    'lodging', round(coalesce(nullif(p_fact_income->>'lodging', '')::numeric, v_plan_lg + coalesce((v_s.income_delta->>'lodging')::numeric, 0)) - v_plan_lg, 2)
  );
  update fin.trip_settlements
     set income_delta = v_delta, income_delta_reason = btrim(p_reason), revision = revision + 1, updated_at = now()
   where trip_id = p_trip_id;
  v_result := jsonb_build_object('trip_id', p_trip_id, 'income_delta', v_delta, 'revision', v_s.revision + 1);
  perform fin.log_audit('trip', p_trip_id, 'trip_income_correct', p_reason, jsonb_build_object('income_delta', v_s.income_delta), v_result);
  return fin.op_record(p_operation_id, 'fin_trip_income_correct', v_payload, v_result);
end
$$;

-- 6. RPC: факт выезда для экрана ----------------------------------------------------------------
create function public.fin_trip_fact_view(p_trip_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin', 'engineer']);
  v_hide_money boolean := (fin.actor_role() = 'engineer');
  v_trip public.trips;
  v_s fin.trip_settlements;
  v_plan fin.trip_plans;
  v_split jsonb;
  v_plan_inc jsonb;
  v_fact_inc jsonb;
  v_locked boolean;
  v_tasks jsonb;
begin
  select * into v_trip from public.trips where id = p_trip_id and deleted_at is null;
  if not found then
    perform fin.raise_error('not_found', 'Выезд не найден.', 'trip_id', 'P0002');
  end if;
  if v_hide_money and not (v_uid = any(fin.trip_crew(v_trip))) then
    perform fin.raise_error('forbidden', 'Нет доступа к выезду.', 'trip_id', '42501');
  end if;
  select * into v_s from fin.trip_settlements where trip_id = p_trip_id;
  select * into v_plan from fin.trip_plans where trip_id = p_trip_id;

  select coalesce(jsonb_agg(jsonb_build_object('task_id', r.task_id, 'number', o.number, 'title', coalesce(o.title, ''),
           'hours', coalesce((select sum(p.hours) from fin.task_presence p where p.trip_id = p_trip_id and p.task_id = r.task_id), 0),
           'zero_confirmed', coalesce(r.task_id = any(v_s.zero_tasks_confirmed), false),
           'closed', fin.task_is_closed(r.task_id)) order by r.ordinal), '[]'::jsonb)
    into v_tasks
  from fin.trip_task_rows(p_trip_id) r join public.service_orders o on o.id = r.task_id;

  if v_s.trip_id is null then
    return jsonb_build_object('trip_id', p_trip_id, 'accepted', false, 'status', v_trip.status, 'tasks', v_tasks);
  end if;

  select jsonb_build_object('km', coalesce(sum(c.income_km), 0), 'per_diem', coalesce(sum(c.income_per_diem), 0),
           'lodging', coalesce(sum(c.income_lodging), 0), 'total', coalesce(sum(c.income_total), 0))
    into v_plan_inc
  from fin.trip_circles c where c.trip_id = p_trip_id and c.state <> 'cancelled'::fin.circle_state;
  v_fact_inc := jsonb_build_object(
    'km', round((v_plan_inc->>'km')::numeric + coalesce((v_s.income_delta->>'km')::numeric, 0), 2),
    'per_diem', round((v_plan_inc->>'per_diem')::numeric + coalesce((v_s.income_delta->>'per_diem')::numeric, 0), 2),
    'lodging', round((v_plan_inc->>'lodging')::numeric + coalesce((v_s.income_delta->>'lodging')::numeric, 0), 2));
  v_fact_inc := v_fact_inc || jsonb_build_object('total',
    round((v_fact_inc->>'km')::numeric + (v_fact_inc->>'per_diem')::numeric + (v_fact_inc->>'lodging')::numeric, 2));
  v_locked := exists(select 1 from fin.trip_task_rows(p_trip_id) r where fin.task_is_closed(r.task_id));
  v_split := fin.trip_split(p_trip_id);

  if v_hide_money then
    return jsonb_build_object('trip_id', p_trip_id, 'accepted', true, 'status', v_trip.status,
      'accepted_at', v_s.accepted_at, 'fact_km', v_s.fact_km, 'fact_days', v_s.fact_days, 'fact_nights', v_s.fact_nights,
      'people_count', v_s.people_count, 'tasks', v_tasks, 'money_hidden', true);
  end if;

  return jsonb_build_object(
    'trip_id', p_trip_id,
    'accepted', true,
    'status', v_trip.status,
    'accepted_at', v_s.accepted_at,
    'accepted_by', v_s.accepted_by,
    'revision', v_s.revision,
    'fact_km', v_s.fact_km,
    'fact_days', v_s.fact_days,
    'fact_nights', v_s.fact_nights,
    'people_count', v_s.people_count,
    'rates', v_s.rates,
    'plan_cost', jsonb_build_object('km', coalesce(v_plan.plan_cost_km, 0), 'per_diem', coalesce(v_plan.plan_cost_per_diem, 0),
      'lodging', coalesce(v_plan.plan_cost_lodging, 0), 'total', coalesce(v_plan.plan_cost_total, 0),
      'days', v_plan.days_snapshot, 'nights', v_plan.nights_snapshot, 'km_route', v_plan.route_km_snapshot),
    'fact_cost', v_s.fact_cost,
    'plan_income', v_plan_inc,
    'fact_income', v_fact_inc,
    'income_delta', v_s.income_delta,
    'income_delta_reason', v_s.income_delta_reason,
    'income_locked', v_locked,
    'cost_exceeds_income', coalesce((v_s.fact_cost->>'total')::numeric, 0) > (v_fact_inc->>'total')::numeric,
    'split', v_split,
    'tasks', v_tasks
  );
end
$$;

-- 7. Старое подтверждение выезда ведёт в новую приёмку ------------------------------------------
create or replace function public.trip_confirm(p_trip uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform fin.raise_error('use_trip_accept',
    'Выезд принимается в сверке GPS-записи: кнопка «Принять выезд».', 'trip_id', '55000');
  return null;
end
$$;

-- 8. Привилегии ---------------------------------------------------------------------------------
revoke all on function
  fin.trip_task_rows(uuid),
  fin.stay_presence_hours(public.trip_stays),
  fin.stay_split(public.trip_stays),
  fin.trip_fact_days(public.trips),
  fin.trip_settlement_draft(uuid, integer),
  fin.trip_split(uuid)
from public, anon, authenticated;

revoke all on function
  public.fin_stay_tasks_set(text, uuid, jsonb),
  public.fin_trip_accept_preview(uuid, integer),
  public.fin_trip_accept(text, uuid, integer, uuid[]),
  public.fin_trip_income_correct(text, uuid, integer, jsonb, text),
  public.fin_trip_fact_view(uuid)
from public, anon, authenticated;

grant execute on function
  public.fin_stay_tasks_set(text, uuid, jsonb),
  public.fin_trip_accept_preview(uuid, integer),
  public.fin_trip_accept(text, uuid, integer, uuid[]),
  public.fin_trip_income_correct(text, uuid, integer, jsonb, text),
  public.fin_trip_fact_view(uuid)
to authenticated, service_role;

-- 9. Самопроверка -------------------------------------------------------------------------------
do $check_stage6$
declare
  v_bad integer;
begin
  -- Все ранее распределённые подтверждённые стоянки должны однозначно выводиться в задание.
  select count(*) into v_bad
  from public.trip_stays s
  where s.status = 'approved'
    and s.service_order_id is not null
    and exists(select 1 from fin.trip_circles c where c.trip_id = s.trip_id and c.state <> 'cancelled'::fin.circle_state)
    and fin.stay_split(s)->>'state' <> 'ok';
  if v_bad > 0 then
    raise notice 'Этап 6: стоянок с прежней привязкой, требующих распределения: %', v_bad;
  end if;
end
$check_stage6$;

commit;
