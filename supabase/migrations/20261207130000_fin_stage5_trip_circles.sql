-- Этап 5: круги и план выезда (fin.trip_plans, fin.trip_circles, fin.trip_circle_works, fin.plan_history),
-- чистые расчётные функции (fin.circle_layout, fin.circle_income, fin.trip_cost_plan, fin.trip_shares),
-- RPC управления планом и кругами (fin_trip_view, fin_trip_plan_save, fin_circle_save, fin_trip_launch,
-- fin_circle_add_running, fin_circle_cancel, fin_replan), расширение fin_task_view и миграционный перенос.

begin;

-- 1. Типы и таблицы этапа 5 -----------------------------------------------------------------------
create type fin.trip_plan_state as enum ('draft', 'running', 'closed');
create type fin.circle_state as enum ('draft', 'fixed', 'cancelled');
create type fin.plan_history_kind as enum ('launch', 'add_circle', 'cancel_circle', 'replan');

create table fin.trip_plans (
  trip_id uuid primary key references public.trips(id) on delete cascade,
  state fin.trip_plan_state not null default 'draft',
  plan_version integer not null default 1 check (plan_version >= 1),
  launched_at timestamptz,
  launched_by uuid references public.profiles(id) on delete set null,
  vehicle_confirmed boolean not null default false,
  vehicle_id uuid references public.vehicles(id) on delete set null,
  vehicle_label text not null default '',
  km_cost_snapshot numeric(14,2) check (km_cost_snapshot is null or km_cost_snapshot >= 0),
  day_cost_snapshot numeric(14,2) check (day_cost_snapshot is null or day_cost_snapshot >= 0),
  night_cost_snapshot numeric(14,2) check (night_cost_snapshot is null or night_cost_snapshot >= 0),
  labor_cost_snapshot numeric(14,2) check (labor_cost_snapshot is null or labor_cost_snapshot >= 0),
  cost_rate_valid_from date,
  route_km_snapshot numeric(10,2) check (route_km_snapshot is null or route_km_snapshot >= 0),
  route_drive_h_snapshot numeric(10,3) check (route_drive_h_snapshot is null or route_drive_h_snapshot >= 0),
  route_stops_snapshot jsonb,
  route_legs_snapshot jsonb,
  date_from_snapshot date,
  date_to_snapshot date,
  crew_snapshot uuid[],
  days_snapshot integer check (days_snapshot is null or days_snapshot >= 0),
  nights_snapshot integer check (nights_snapshot is null or nights_snapshot >= 0),
  people_count_snapshot integer check (people_count_snapshot is null or people_count_snapshot >= 0),
  plan_cost_km numeric(14,2) check (plan_cost_km is null or plan_cost_km >= 0),
  plan_cost_per_diem numeric(14,2) check (plan_cost_per_diem is null or plan_cost_per_diem >= 0),
  plan_cost_lodging numeric(14,2) check (plan_cost_lodging is null or plan_cost_lodging >= 0),
  plan_cost_total numeric(14,2) check (plan_cost_total is null or plan_cost_total >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  revision integer not null default 1 check (revision >= 1)
);

create index fin_trip_plans_state_idx on fin.trip_plans(state);

create table fin.trip_circles (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  task_id uuid not null references public.service_orders(id) on delete restrict,
  ordinal integer not null default 0 check (ordinal >= 0),
  state fin.circle_state not null default 'draft',
  plan_version integer not null default 1 check (plan_version >= 1),
  route_km numeric(10,2) not null default 0 check (route_km >= 0),
  drive_hours numeric(10,3) not null default 0 check (drive_hours >= 0),
  work_hours numeric(10,3) not null default 0 check (work_hours >= 0),
  people_count integer not null default 1 check (people_count >= 1),
  work_date date not null,
  days integer not null default 1 check (days >= 1),
  nights integer not null default 0 check (nights >= 0),
  departure_at timestamptz not null,
  return_at timestamptz not null,
  duration_hours numeric(10,3) not null default 0 check (duration_hours >= 0),
  layout_pieces jsonb not null default '[]'::jsonb,
  route_source text not null default 'ors' check (route_source in ('ors', 'haversine', 'manual', 'router')),
  payer_profile_id uuid references fin.tariff_profiles(id) on delete set null,
  warranty boolean not null default false,
  km_rate_snapshot numeric(14,2),
  day_rate_snapshot numeric(14,2),
  night_rate_snapshot numeric(14,2),
  income_km numeric(14,2),
  income_per_diem numeric(14,2),
  income_lodging numeric(14,2),
  income_total numeric(14,2),
  share_km_pct numeric(7,2),
  share_duration_pct numeric(7,2),
  cost_km numeric(14,2),
  cost_per_diem numeric(14,2),
  cost_lodging numeric(14,2),
  cost_total numeric(14,2),
  cancel_reason text,
  cancelled_at timestamptz,
  cancelled_by uuid references public.profiles(id) on delete set null,
  fixed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  revision integer not null default 1 check (revision >= 1)
);

create index fin_trip_circles_trip_idx on fin.trip_circles(trip_id, ordinal, created_at, id);
create index fin_trip_circles_task_idx on fin.trip_circles(task_id, trip_id);
create unique index fin_trip_circles_trip_task_active_uidx
  on fin.trip_circles(trip_id, task_id)
  where state <> 'cancelled'::fin.circle_state;

create table fin.trip_circle_works (
  circle_id uuid not null references fin.trip_circles(id) on delete cascade,
  work_id uuid not null references fin.task_works(id) on delete cascade,
  primary key (circle_id, work_id)
);

create index fin_trip_circle_works_work_idx on fin.trip_circle_works(work_id);

create table fin.plan_history (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  plan_version integer not null check (plan_version >= 1),
  kind fin.plan_history_kind not null,
  reason text not null default '',
  snapshot jsonb not null default '{}'::jsonb,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index fin_plan_history_trip_idx on fin.plan_history(trip_id, plan_version desc, created_at desc);

alter table fin.trip_plans enable row level security;
alter table fin.trip_circles enable row level security;
alter table fin.trip_circle_works enable row level security;
alter table fin.plan_history enable row level security;

revoke all on fin.trip_plans, fin.trip_circles, fin.trip_circle_works, fin.plan_history
  from public, anon, authenticated;
grant select on fin.trip_plans, fin.trip_circles, fin.trip_circle_works, fin.plan_history
  to service_role;

-- Запрещаем удалять работу задания, если она входит в зафиксированный круг
create function fin.guard_fixed_circle_work_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (
    select 1
    from fin.trip_circle_works cw
    join fin.trip_circles c on c.id = cw.circle_id
    where cw.work_id = old.id
      and c.state = 'fixed'::fin.circle_state
  ) then
    perform fin.raise_error(
      'fixed_circle_work',
      'Работа зафиксирована в круге запущенного выезда и не может быть удалена.',
      'work_id'
    );
  end if;
  return old;
end
$$;

create trigger fin_task_works_fixed_circle_guard
  before delete on fin.task_works
  for each row execute function fin.guard_fixed_circle_work_delete();

-- 2. Вспомогательные и чистые расчётные функции этапа 5 -----------------------------------------
create function fin.company_timezone()
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (select nullif(btrim(to_jsonb(s)->>'company_timezone'), '') from public.settings s where s.id = true),
    'Europe/Kyiv'
  )
$$;

create function fin.trip_crew(p_trip public.trips)
returns uuid[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    array(
      select x
      from (
        select x, min(ord) as first_ord
        from unnest(array[p_trip.lead_engineer] || coalesce(p_trip.engineer_ids, '{}'::uuid[])) with ordinality as u(x, ord)
        where x is not null
        group by x
      ) s
      order by s.first_ord
    ),
    '{}'::uuid[]
  )
$$;

create function fin.day_bounds_for(
  p_date date,
  p_crew uuid[] default '{}'::uuid[],
  p_lead uuid default null
) returns table(start_h numeric, end_h numeric)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_def_start numeric := 7;
  v_def_end numeric := 16;
  v_ref uuid := coalesce(p_lead, case when cardinality(coalesce(p_crew, '{}'::uuid[])) > 0 then p_crew[1] else null end);
  v_sd public.staff_day;
  v_sd_start numeric;
  v_sd_end numeric;
begin
  select
    coalesce(nullif(to_jsonb(s)->>'day_start', '')::numeric, 7),
    coalesce(nullif(to_jsonb(s)->>'day_end', '')::numeric, 16)
    into v_def_start, v_def_end
  from public.settings s
  where s.id = true;

  if v_def_start is null or v_def_end is null or v_def_end <= v_def_start then
    v_def_start := 7;
    v_def_end := 16;
  end if;

  if v_ref is not null and p_date is not null then
    select * into v_sd
    from public.staff_day sd
    where sd.engineer = v_ref and sd.date = p_date;
    if found and (v_sd.start_h is not null or v_sd.end_h is not null) then
      v_sd_start := coalesce(v_sd.start_h, v_def_start);
      v_sd_end := coalesce(v_sd.end_h, v_def_end);
      if v_sd_end > v_sd_start then
        start_h := v_sd_start;
        end_h := v_sd_end;
        return next;
        return;
      end if;
    end if;
  end if;

  start_h := v_def_start;
  end_h := v_def_end;
  return next;
end
$$;

create function fin.clock_ts(p_date date, p_hour numeric, p_tz text default null)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select ((p_date::timestamp + make_interval(secs => (coalesce(p_hour, 0) * 3600.0)::double precision))
          at time zone coalesce(nullif(btrim(p_tz), ''), fin.company_timezone()))
$$;

create function fin.format_local_iso(p_ts timestamptz, p_tz text default null)
returns text
language sql
stable
set search_path = ''
as $$
  select to_char(
    date_trunc('minute', (p_ts at time zone coalesce(nullif(btrim(p_tz), ''), fin.company_timezone())) + interval '30 seconds'),
    'YYYY-MM-DD"T"HH24:MI'
  )
$$;

create function fin.circle_layout(
  p_work_date date,
  p_drive_hours numeric,
  p_work_hours numeric,
  p_crew uuid[] default '{}'::uuid[],
  p_lead uuid default null
) returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_anchor date := coalesce(p_work_date, current_date);
  v_drive numeric := round(greatest(0, coalesce(p_drive_hours, 0)), 3);
  v_work numeric := round(greatest(0, coalesce(p_work_hours, 0)), 3);
  v_tz text := fin.company_timezone();
  v_eps constant numeric := 0.0005;

  v_a_start numeric;
  v_a_end numeric;
  v_a_len numeric;

  v_d date;
  v_d_start numeric;
  v_d_end numeric;
  v_d_len numeric;

  v_cur_h numeric;
  v_rem numeric;
  v_take numeric;
  v_avail numeric;

  v_next_start numeric;
  v_next_end numeric;
  v_next_len numeric;

  v_fwd_pieces jsonb := '[]'::jsonb;
  v_work_pieces jsonb := '[]'::jsonb;
  v_ret_pieces jsonb := '[]'::jsonb;
  v_all_pieces jsonb := '[]'::jsonb;

  v_dep_date date;
  v_dep_h numeric;
  v_ret_date date;
  v_ret_h numeric;

  v_dep_ts timestamptz;
  v_ret_ts timestamptz;
  v_days integer;
  v_nights integer;
  v_dur numeric(10,3);
  v_i integer := 0;
begin
  select b.start_h, b.end_h into v_a_start, v_a_end
  from fin.day_bounds_for(v_anchor, p_crew, p_lead) b;
  v_a_len := greatest(0.25, v_a_end - v_a_start);

  if v_drive <= v_eps and v_work <= v_eps then
    v_dep_date := v_anchor;
    v_dep_h := v_a_start;
    v_ret_date := v_anchor;
    v_ret_h := v_a_start;
    v_dep_ts := fin.clock_ts(v_dep_date, v_dep_h, v_tz);
    v_ret_ts := fin.clock_ts(v_ret_date, v_ret_h, v_tz);
    return jsonb_build_object(
      'work_date', v_anchor,
      'days', 1,
      'nights', 0,
      'departure_at', v_dep_ts,
      'return_at', v_ret_ts,
      'departure_iso', fin.format_local_iso(v_dep_ts, v_tz),
      'return_iso', fin.format_local_iso(v_ret_ts, v_tz),
      'duration_hours', 0.000,
      'pieces', '[]'::jsonb
    );
  end if;

  if v_drive + v_work <= v_a_len + v_eps then
    -- Дорога туда и вся работа помещаются в день work_date
    v_d := v_anchor;
    v_cur_h := v_a_start;
    v_dep_date := v_anchor;
    v_dep_h := v_a_start;

    if v_drive > v_eps then
      v_fwd_pieces := v_fwd_pieces || jsonb_build_array(jsonb_build_object(
        'date', v_d::text,
        'kind', 'drive',
        'start_h', round(v_cur_h, 3),
        'end_h', round(v_cur_h + v_drive, 3),
        'hours', round(v_drive, 3)
      ));
      v_cur_h := v_cur_h + v_drive;
    end if;

    if v_work > v_eps then
      v_work_pieces := v_work_pieces || jsonb_build_array(jsonb_build_object(
        'date', v_d::text,
        'kind', 'work',
        'start_h', round(v_cur_h, 3),
        'end_h', round(v_cur_h + v_work, 3),
        'hours', round(v_work, 3)
      ));
      v_cur_h := v_cur_h + v_work;
    end if;
    v_d_end := v_a_end;
  else
    -- 1) Дорога туда откатывается назад перед началом работы в день work_date
    if v_drive > v_eps then
      v_rem := v_drive;
      v_d := v_anchor - 1;
      v_i := 0;
      while v_rem > v_eps loop
        v_i := v_i + 1;
        if v_i > 120 then
          exit;
        end if;
        select b.start_h, b.end_h into v_d_start, v_d_end
        from fin.day_bounds_for(v_d, p_crew, p_lead) b;
        v_d_len := greatest(0.25, v_d_end - v_d_start);
        v_take := least(v_rem, v_d_len);
        v_fwd_pieces := jsonb_build_array(jsonb_build_object(
          'date', v_d::text,
          'kind', 'drive',
          'start_h', round(v_d_end - v_take, 3),
          'end_h', round(v_d_end, 3),
          'hours', round(v_take, 3)
        )) || v_fwd_pieces;
        v_dep_date := v_d;
        v_dep_h := v_d_end - v_take;
        v_rem := round(v_rem - v_take, 6);
        v_d := v_d - 1;
      end loop;
    else
      v_dep_date := v_anchor;
      v_dep_h := v_a_start;
    end if;

    -- 2) Работа укладывается вперёд от day_start в день work_date
    v_d := v_anchor;
    v_cur_h := v_a_start;
    v_d_start := v_a_start;
    v_d_end := v_a_end;
    if v_work > v_eps then
      v_rem := v_work;
      v_i := 0;
      while v_rem > v_eps loop
        v_i := v_i + 1;
        if v_i > 120 then
          exit;
        end if;
        select b.start_h, b.end_h into v_d_start, v_d_end
        from fin.day_bounds_for(v_d, p_crew, p_lead) b;
        v_d_len := greatest(0.25, v_d_end - v_d_start);
        v_take := least(v_rem, v_d_len);
        v_work_pieces := v_work_pieces || jsonb_build_array(jsonb_build_object(
          'date', v_d::text,
          'kind', 'work',
          'start_h', round(v_d_start, 3),
          'end_h', round(v_d_start + v_take, 3),
          'hours', round(v_take, 3)
        ));
        v_cur_h := v_d_start + v_take;
        v_rem := round(v_rem - v_take, 6);
        if v_rem > v_eps then
          v_d := v_d + 1;
        end if;
      end loop;
    end if;
  end if;

  -- 3) Обратная дорога от (v_d, v_cur_h):
  -- Если дорога <= длины следующего рабочего дня и не влезает в остаток сегодняшнего дня,
  -- вся обратная дорога переносится целиком на следующий день.
  -- Если дорога > длины рабочего дня, выезд обратно начинается сегодня в остаток дня и доезжает в следующие дни.
  if v_drive > v_eps then
    v_rem := v_drive;
    v_avail := greatest(0, v_d_end - v_cur_h);
    select b.start_h, b.end_h into v_next_start, v_next_end
    from fin.day_bounds_for(v_d + 1, p_crew, p_lead) b;
    v_next_len := greatest(0.25, v_next_end - v_next_start);

    if v_avail + v_eps < v_rem and v_rem <= v_next_len + v_eps then
      v_d := v_d + 1;
      v_cur_h := v_next_start;
      select b.start_h, b.end_h into v_d_start, v_d_end
      from fin.day_bounds_for(v_d, p_crew, p_lead) b;
      v_avail := greatest(0, v_d_end - v_cur_h);
    elsif v_avail <= v_eps then
      v_d := v_d + 1;
      v_cur_h := v_next_start;
      select b.start_h, b.end_h into v_d_start, v_d_end
      from fin.day_bounds_for(v_d, p_crew, p_lead) b;
      v_avail := greatest(0, v_d_end - v_cur_h);
    end if;

    v_i := 0;
    while v_rem > v_eps loop
      v_i := v_i + 1;
      if v_i > 120 then
        exit;
      end if;
      v_take := least(v_rem, v_avail);
      if v_take > v_eps then
        v_ret_pieces := v_ret_pieces || jsonb_build_array(jsonb_build_object(
          'date', v_d::text,
          'kind', 'return',
          'start_h', round(v_cur_h, 3),
          'end_h', round(v_cur_h + v_take, 3),
          'hours', round(v_take, 3)
        ));
        v_ret_date := v_d;
        v_ret_h := v_cur_h + v_take;
        v_rem := round(v_rem - v_take, 6);
      end if;
      if v_rem > v_eps then
        v_d := v_d + 1;
        select b.start_h, b.end_h into v_d_start, v_d_end
        from fin.day_bounds_for(v_d, p_crew, p_lead) b;
        v_cur_h := v_d_start;
        v_avail := greatest(0.25, v_d_end - v_d_start);
      end if;
    end loop;
  else
    v_ret_date := v_d;
    v_ret_h := v_cur_h;
  end if;

  v_all_pieces := coalesce(v_fwd_pieces, '[]'::jsonb) || coalesce(v_work_pieces, '[]'::jsonb) || coalesce(v_ret_pieces, '[]'::jsonb);
  v_days := greatest(1, (v_ret_date - v_dep_date) + 1);
  v_nights := greatest(0, v_days - 1);
  v_dur := round(((v_ret_date - v_dep_date)::numeric * 24.0) + (v_ret_h - v_dep_h), 3);
  v_dep_ts := fin.clock_ts(v_dep_date, v_dep_h, v_tz);
  v_ret_ts := fin.clock_ts(v_ret_date, v_ret_h, v_tz);

  return jsonb_build_object(
    'work_date', v_anchor,
    'days', v_days,
    'nights', v_nights,
    'departure_at', v_dep_ts,
    'return_at', v_ret_ts,
    'departure_iso', fin.format_local_iso(v_dep_ts, v_tz),
    'return_iso', fin.format_local_iso(v_ret_ts, v_tz),
    'duration_hours', greatest(0, v_dur),
    'pieces', v_all_pieces
  );
end
$$;

create function fin.circle_income(
  p_route_km numeric,
  p_days integer,
  p_nights integer,
  p_people_count integer,
  p_km_rate numeric,
  p_day_rate numeric,
  p_night_rate numeric
) returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_km numeric(14,2) := round(greatest(0, coalesce(p_route_km, 0)) * greatest(0, coalesce(p_km_rate, 0)), 2);
  v_pd numeric(14,2) := round(greatest(0, coalesce(p_people_count, 0)) * greatest(0, coalesce(p_days, 0)) * greatest(0, coalesce(p_day_rate, 0)), 2);
  v_lg numeric(14,2) := round(greatest(0, coalesce(p_people_count, 0)) * greatest(0, coalesce(p_nights, 0)) * greatest(0, coalesce(p_night_rate, 0)), 2);
  v_total numeric(14,2) := round(v_km + v_pd + v_lg, 2);
begin
  return jsonb_build_object(
    'km', v_km,
    'per_diem', v_pd,
    'lodging', v_lg,
    'total', v_total
  );
end
$$;

create function fin.allocate_amount(
  p_total numeric,
  p_weights numeric[]
) returns numeric[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_n integer := coalesce(cardinality(p_weights), 0);
  v_target numeric(14,2) := round(coalesce(p_total, 0), 2);
  v_weights numeric[];
  v_sum numeric := 0;
  v_out numeric[];
  v_rounded_sum numeric := 0;
  v_best_idx integer := 1;
  v_best_w numeric := -1;
  v_i integer;
  v_w numeric;
  v_val numeric(14,2);
begin
  if v_n = 0 then
    return '{}'::numeric[];
  end if;

  v_weights := array_fill(0::numeric, array[v_n]);
  v_out := array_fill(0::numeric(14,2), array[v_n]);

  for v_i in 1..v_n loop
    v_w := greatest(0, coalesce(p_weights[v_i], 0));
    v_weights[v_i] := v_w;
    v_sum := v_sum + v_w;
  end loop;

  if v_sum <= 0 then
    v_weights := array_fill(1::numeric, array[v_n]);
    v_sum := v_n::numeric;
  end if;

  for v_i in 1..v_n loop
    v_w := v_weights[v_i];
    if v_w > v_best_w then
      v_best_w := v_w;
      v_best_idx := v_i;
    end if;
    v_val := round((v_target * v_w) / v_sum, 2);
    v_out[v_i] := v_val;
    v_rounded_sum := v_rounded_sum + v_val;
  end loop;

  if v_target <> v_rounded_sum then
    v_out[v_best_idx] := round(v_out[v_best_idx] + (v_target - v_rounded_sum), 2);
  end if;

  return v_out;
end
$$;

create function fin.trip_effective_cost_rates(
  p_trip_id uuid,
  p_on_date date default current_date
) returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_t public.trips;
  v_cr fin.cost_rates;
  v_veh_km_cost numeric;
begin
  select * into v_t from public.trips where id = p_trip_id;
  v_cr := fin.current_cost_rates(coalesce(p_on_date, v_t.date_from, current_date));
  if v_t.vehicle_id is not null then
    select nullif(to_jsonb(v)->>'cost_per_km', '')::numeric
      into v_veh_km_cost
    from public.vehicles v
    where v.id = v_t.vehicle_id;
  end if;

  return jsonb_build_object(
    'valid_from', v_cr.valid_from,
    'km_cost', round(greatest(0, coalesce(v_veh_km_cost, v_cr.km_cost, 0)), 2),
    'day_cost', round(greatest(0, coalesce(v_cr.day_cost, 0)), 2),
    'night_cost', round(greatest(0, coalesce(v_cr.night_cost, 0)), 2),
    'labor_cost', round(greatest(0, coalesce(v_cr.labor_cost, 0)), 2),
    'km_cost_from_vehicle', (v_veh_km_cost is not null)
  );
end
$$;

create function fin.trip_cost_plan(
  p_route_km numeric,
  p_date_from date,
  p_date_to date,
  p_people_count integer,
  p_km_cost numeric,
  p_day_cost numeric,
  p_night_cost numeric
) returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_days integer := case
    when p_date_from is not null and p_date_to is not null and p_date_to >= p_date_from
      then (p_date_to - p_date_from) + 1
    else 1
  end;
  v_nights integer := greatest(0, v_days - 1);
  v_people integer := greatest(0, coalesce(p_people_count, 0));
  v_km numeric(14,2) := round(greatest(0, coalesce(p_route_km, 0)) * greatest(0, coalesce(p_km_cost, 0)), 2);
  v_pd numeric(14,2) := round(v_people * v_days * greatest(0, coalesce(p_day_cost, 0)), 2);
  v_lg numeric(14,2) := round(v_people * v_nights * greatest(0, coalesce(p_night_cost, 0)), 2);
begin
  return jsonb_build_object(
    'days', v_days,
    'nights', v_nights,
    'people_count', v_people,
    'km', v_km,
    'per_diem', v_pd,
    'lodging', v_lg,
    'total', round(v_km + v_pd + v_lg, 2)
  );
end
$$;

create function fin.circle_default_work_ids(p_task_id uuid)
returns uuid[]
language sql
stable
set search_path = ''
as $$
  select coalesce(
    array(
      select w.id
      from fin.task_works w
      where w.task_id = p_task_id
        and w.status <> 'done'::fin.work_status
      order by w.position, w.created_at, w.id
    ),
    '{}'::uuid[]
  )
$$;

create function fin.circle_work_date(
  p_trip public.trips,
  p_task public.service_orders
) returns date
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_task.date_from, p_task.date_to, p_trip.date_from, current_date)
$$;

create function fin.default_haversine_circle_km(p_task_id uuid)
returns numeric
language plpgsql
stable
set search_path = ''
as $$
declare
  v_depot_lat double precision;
  v_depot_lng double precision;
  v_pt record;
  v_km numeric;
begin
  select c.lat, c.lng
    into v_depot_lat, v_depot_lng
  from public.clients c
  where coalesce(to_jsonb(c)->>'is_base', 'false')::boolean = true
    and c.lat is not null
    and c.lng is not null
    and (to_jsonb(c)->>'deleted_at' is null or to_jsonb(c)->>'deleted_at' = '')
  order by c.id
  limit 1;

  select o.job_id into v_pt from public.service_orders o where o.id = p_task_id;
  if v_depot_lat is null or v_pt.job_id is null then
    return 0::numeric(10,2);
  end if;

  select jp.lat, jp.lng into v_pt from public.job_point(v_pt.job_id) jp;
  if v_pt.lat is null or v_pt.lng is null then
    return 0::numeric(10,2);
  end if;

  v_km := coalesce(public.depot_distance_km(v_depot_lat, v_depot_lng, v_pt.lat, v_pt.lng), 0) * 2.0;
  return round(greatest(0, v_km), 2);
end
$$;

create function fin.circle_compute(
  p_trip_id uuid,
  p_task_id uuid,
  p_circle_id uuid default null,
  p_work_ids uuid[] default null,
  p_route_km numeric default null,
  p_drive_hours numeric default null,
  p_work_date date default null,
  p_route_source text default 'ors'
) returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_trip public.trips;
  v_task public.service_orders;
  v_work_ids uuid[];
  v_work_hours numeric(10,3);
  v_crew uuid[];
  v_trip_crew uuid[];
  v_people_count integer;
  v_lead uuid;
  v_work_date date;
  v_route_km numeric(10,2);
  v_drive_hours numeric(10,3);
  v_layout jsonb;
  v_terms jsonb;
  v_payer_id uuid;
  v_warranty boolean;
  v_km_rate numeric(14,2);
  v_day_rate numeric(14,2);
  v_night_rate numeric(14,2);
  v_income jsonb;
begin
  select * into v_trip from public.trips where id = p_trip_id;
  if not found then
    perform fin.raise_error('not_found', 'Выезд не найден.', 'trip_id', 'P0002');
  end if;
  select * into v_task from public.service_orders where id = p_task_id;
  if not found then
    perform fin.raise_error('not_found', 'Задание не найдено.', 'task_id', 'P0002');
  end if;

  v_work_ids := coalesce(p_work_ids, fin.circle_default_work_ids(p_task_id));
  if cardinality(v_work_ids) > 0 then
    v_work_hours := fin.chain_hours_value(p_task_id, v_work_ids);
    select coalesce(
      array(
        select distinct c.profile_id
        from fin.task_work_crew c
        where c.work_id = any(v_work_ids)
        order by c.profile_id
      ),
      '{}'::uuid[]
    ) into v_crew;
  else
    v_work_hours := 0;
    v_crew := '{}'::uuid[];
  end if;

  if cardinality(v_crew) = 0 then
    v_crew := fin.task_participants(p_task_id);
  end if;
  v_trip_crew := fin.trip_crew(v_trip);
  if cardinality(v_crew) = 0 then
    v_crew := v_trip_crew;
  end if;
  v_people_count := greatest(1, cardinality(v_crew));
  v_lead := coalesce(v_trip.lead_engineer, v_trip_crew[1], v_task.lead_engineer, v_crew[1]);

  v_work_date := coalesce(p_work_date, fin.circle_work_date(v_trip, v_task));
  v_route_km := round(greatest(0, coalesce(p_route_km, 0)), 2);
  v_drive_hours := round(greatest(0, coalesce(p_drive_hours, case when v_route_km > 0 then v_route_km / 60.0 else 0 end)), 3);

  v_layout := fin.circle_layout(v_work_date, v_drive_hours, v_work_hours, v_crew, v_lead);
  v_terms := fin.resolve_circle_terms(p_task_id, v_work_ids, p_circle_id);

  v_payer_id := nullif(v_terms->>'payer_profile_id', '')::uuid;
  v_warranty := coalesce((v_terms->>'warranty')::boolean, false);
  -- Для дорожной ставки круга специальная почасовая ставка работ задания не используется:
  -- берём только локальную спецставку самого круга (за км) или km_rate плательщика.
  v_km_rate := round(greatest(0, coalesce(
    nullif(v_terms->'local'->>'special_rate', '')::numeric,
    nullif(v_terms->>'km_rate', '')::numeric,
    0
  )), 2);
  v_day_rate := round(greatest(0, coalesce(nullif(v_terms->>'day_rate', '')::numeric, 0)), 2);
  v_night_rate := round(greatest(0, coalesce(nullif(v_terms->>'night_rate', '')::numeric, 0)), 2);

  v_income := fin.circle_income(
    v_route_km,
    (v_layout->>'days')::integer,
    (v_layout->>'nights')::integer,
    v_people_count,
    v_km_rate,
    v_day_rate,
    v_night_rate
  );

  return jsonb_build_object(
    'trip_id', p_trip_id,
    'task_id', p_task_id,
    'circle_id', p_circle_id,
    'work_ids', to_jsonb(v_work_ids),
    'work_date', v_work_date,
    'route_km', v_route_km,
    'drive_hours', v_drive_hours,
    'work_hours', v_work_hours,
    'people_count', v_people_count,
    'route_source', coalesce(nullif(btrim(p_route_source), ''), 'ors'),
    'days', (v_layout->>'days')::integer,
    'nights', (v_layout->>'nights')::integer,
    'departure_at', v_layout->'departure_at',
    'return_at', v_layout->'return_at',
    'departure_iso', v_layout->>'departure_iso',
    'return_iso', v_layout->>'return_iso',
    'duration_hours', (v_layout->>'duration_hours')::numeric(10,3),
    'layout_pieces', v_layout->'pieces',
    'payer_profile_id', v_payer_id,
    'warranty', v_warranty,
    'km_rate', v_km_rate,
    'day_rate', v_day_rate,
    'night_rate', v_night_rate,
    'income', v_income,
    'terms', v_terms
  );
end
$$;

create function fin.trip_shares_for_rows(
  p_rows jsonb,
  p_plan_cost jsonb
) returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_km_raw numeric[];
  v_dur_raw numeric[];
  v_sum_km numeric := 0;
  v_sum_dur numeric := 0;
  v_km_weights numeric[];
  v_dur_weights numeric[];
  v_share_km numeric[];
  v_share_dur numeric[];
  v_cost_km numeric[];
  v_cost_pd numeric[];
  v_cost_lg numeric[];
  v_n integer := 0;
  v_i integer;
  v_r record;
  v_out jsonb := '{}'::jsonb;
  v_total_km_cost numeric(14,2) := round(coalesce((p_plan_cost->>'km')::numeric, 0), 2);
  v_total_pd_cost numeric(14,2) := round(coalesce((p_plan_cost->>'per_diem')::numeric, 0), 2);
  v_total_lg_cost numeric(14,2) := round(coalesce((p_plan_cost->>'lodging')::numeric, 0), 2);
  v_c_km numeric(14,2);
  v_c_pd numeric(14,2);
  v_c_lg numeric(14,2);
begin
  v_ids := '{}'::uuid[];
  v_km_raw := '{}'::numeric[];
  v_dur_raw := '{}'::numeric[];

  for v_r in
    select
      (e->>'id')::uuid as id,
      greatest(0, coalesce((e->>'route_km')::numeric, 0)) as route_km,
      greatest(0, coalesce((e->>'duration_hours')::numeric, 0)) as duration_hours
    from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) with ordinality as u(e, ord)
    order by coalesce((e->>'ordinal')::integer, 0), u.ord
  loop
    v_n := v_n + 1;
    v_ids := array_append(v_ids, v_r.id);
    v_km_raw := array_append(v_km_raw, v_r.route_km);
    v_dur_raw := array_append(v_dur_raw, v_r.duration_hours);
    v_sum_km := v_sum_km + v_r.route_km;
    v_sum_dur := v_sum_dur + v_r.duration_hours;
  end loop;

  if v_n = 0 then
    return '{}'::jsonb;
  end if;

  -- Если сумма длительностей = 0 — делим поровну; если сумма км = 0 — падаем на длительности (иначе поровну)
  if v_sum_dur > 0 then
    v_dur_weights := v_dur_raw;
  else
    v_dur_weights := array_fill(1::numeric, array[v_n]);
  end if;

  if v_sum_km > 0 then
    v_km_weights := v_km_raw;
  else
    v_km_weights := v_dur_weights;
  end if;

  v_share_km := fin.allocate_amount(100.00, v_km_weights);
  v_share_dur := fin.allocate_amount(100.00, v_dur_weights);
  v_cost_km := fin.allocate_amount(v_total_km_cost, v_km_weights);
  v_cost_pd := fin.allocate_amount(v_total_pd_cost, v_dur_weights);
  v_cost_lg := fin.allocate_amount(v_total_lg_cost, v_dur_weights);

  for v_i in 1..v_n loop
    v_c_km := v_cost_km[v_i];
    v_c_pd := v_cost_pd[v_i];
    v_c_lg := v_cost_lg[v_i];
    v_out := v_out || jsonb_build_object(
      v_ids[v_i]::text,
      jsonb_build_object(
        'share_km_pct', v_share_km[v_i],
        'share_duration_pct', v_share_dur[v_i],
        'cost_km', v_c_km,
        'cost_per_diem', v_c_pd,
        'cost_lodging', v_c_lg,
        'cost_total', round(v_c_km + v_c_pd + v_c_lg, 2)
      )
    );
  end loop;

  return v_out;
end
$$;

create function fin.trip_shares(p_trip_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_trip public.trips;
  v_plan fin.trip_plans;
  v_crew uuid[];
  v_people integer;
  v_rates jsonb;
  v_route_km numeric(10,2);
  v_route_drive_h numeric(10,3);
  v_plan_cost jsonb;
  v_rows jsonb;
  v_alloc jsonb;
  v_c record;
  v_item jsonb;
begin
  select * into v_trip from public.trips where id = p_trip_id;
  if not found then
    return;
  end if;
  select * into v_plan from fin.trip_plans where trip_id = p_trip_id;
  if not found then
    return;
  end if;

  if v_plan.state in ('running'::fin.trip_plan_state, 'closed'::fin.trip_plan_state)
     and v_plan.plan_cost_km is not null then
    v_plan_cost := jsonb_build_object(
      'days', coalesce(v_plan.days_snapshot, 1),
      'nights', coalesce(v_plan.nights_snapshot, 0),
      'people_count', coalesce(v_plan.people_count_snapshot, 0),
      'km', coalesce(v_plan.plan_cost_km, 0),
      'per_diem', coalesce(v_plan.plan_cost_per_diem, 0),
      'lodging', coalesce(v_plan.plan_cost_lodging, 0),
      'total', coalesce(v_plan.plan_cost_total, 0)
    );
  else
    v_crew := fin.trip_crew(v_trip);
    v_people := cardinality(v_crew);
    v_rates := fin.trip_effective_cost_rates(p_trip_id, coalesce(v_trip.date_from, current_date));
    v_route_km := round(greatest(0, coalesce(nullif(v_trip.route_plan->>'km', '')::numeric, v_plan.route_km_snapshot, 0)), 2);
    v_route_drive_h := round(greatest(0, coalesce(nullif(v_trip.route_plan->>'drive_h', '')::numeric, v_plan.route_drive_h_snapshot, 0)), 3);
    v_plan_cost := fin.trip_cost_plan(
      v_route_km,
      v_trip.date_from,
      v_trip.date_to,
      v_people,
      (v_rates->>'km_cost')::numeric,
      (v_rates->>'day_cost')::numeric,
      (v_rates->>'night_cost')::numeric
    );
    update fin.trip_plans
       set km_cost_snapshot = (v_rates->>'km_cost')::numeric,
           day_cost_snapshot = (v_rates->>'day_cost')::numeric,
           night_cost_snapshot = (v_rates->>'night_cost')::numeric,
           labor_cost_snapshot = (v_rates->>'labor_cost')::numeric,
           cost_rate_valid_from = (v_rates->>'valid_from')::date,
           route_km_snapshot = v_route_km,
           route_drive_h_snapshot = v_route_drive_h,
           days_snapshot = (v_plan_cost->>'days')::integer,
           nights_snapshot = (v_plan_cost->>'nights')::integer,
           people_count_snapshot = (v_plan_cost->>'people_count')::integer,
           plan_cost_km = (v_plan_cost->>'km')::numeric,
           plan_cost_per_diem = (v_plan_cost->>'per_diem')::numeric,
          plan_cost_lodging = (v_plan_cost->>'lodging')::numeric,
           plan_cost_total = (v_plan_cost->>'total')::numeric
     where trip_id = p_trip_id;
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'ordinal', c.ordinal,
        'route_km', c.route_km,
        'duration_hours', c.duration_hours
      )
      order by c.ordinal, c.created_at, c.id
    ),
    '[]'::jsonb
  )
    into v_rows
  from fin.trip_circles c
  where c.trip_id = p_trip_id
    and c.state <> 'cancelled'::fin.circle_state;

  v_alloc := fin.trip_shares_for_rows(v_rows, v_plan_cost);

  for v_c in
    select id, state
    from fin.trip_circles
    where trip_id = p_trip_id
  loop
    if v_c.state = 'cancelled'::fin.circle_state then
      update fin.trip_circles
         set share_km_pct = 0,
             share_duration_pct = 0,
             cost_km = 0,
             cost_per_diem = 0,
             cost_lodging = 0,
             cost_total = 0
       where id = v_c.id;
    else
      v_item := v_alloc->(v_c.id::text);
      if v_item is not null then
        update fin.trip_circles
           set share_km_pct = (v_item->>'share_km_pct')::numeric,
               share_duration_pct = (v_item->>'share_duration_pct')::numeric,
               cost_km = (v_item->>'cost_km')::numeric,
               cost_per_diem = (v_item->>'cost_per_diem')::numeric,
               cost_lodging = (v_item->>'cost_lodging')::numeric,
               cost_total = (v_item->>'cost_total')::numeric
         where id = v_c.id;
      end if;
    end if;
  end loop;
end
$$;

create function fin.trip_stage(
  p_plan_state fin.trip_plan_state,
  p_trip public.trips,
  p_vehicle_confirmed boolean,
  p_active_circles integer
) returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_trip.status = 'cancelled' or p_plan_state = 'closed'::fin.trip_plan_state
      or p_trip.status in ('finished', 'done') then 'closed'
    when p_plan_state = 'running'::fin.trip_plan_state or p_trip.status = 'in_progress' then 'running'
    when p_trip.vehicle_id is not null
         and coalesce(p_vehicle_confirmed, false)
         and p_trip.date_from is not null
         and p_trip.date_to is not null
         and cardinality(fin.trip_crew(p_trip)) > 0
         and coalesce(p_active_circles, 0) > 0 then 'ready_to_launch'
    else 'draft'
  end
$$;

create function fin.mask_terms_for_engineer(p_terms jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_terms is null then null
    else (p_terms
      || jsonb_build_object(
        'special_rate', null,
        'effective_work_rate', null,
        'km_rate', null,
        'day_rate', null,
        'night_rate', null
      ))
      || case when p_terms ? 'local' then jsonb_build_object(
        'local', (p_terms->'local') || jsonb_build_object('special_rate', null)
      ) else '{}'::jsonb end
      || case when p_terms ? 'inherited' then jsonb_build_object(
        'inherited', (p_terms->'inherited') || jsonb_build_object('special_rate', null)
      ) else '{}'::jsonb end
  end
$$;

create function fin.ensure_draft_circles(p_trip_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_trip public.trips;
  v_plan fin.trip_plans;
  v_row record;
  v_work_ids uuid[];
  v_km numeric(10,2);
  v_dh numeric(10,3);
  v_comp jsonb;
  v_cid uuid;
begin
  select * into v_trip from public.trips where id = p_trip_id;
  if not found then
    return;
  end if;

  insert into fin.trip_plans(trip_id, vehicle_id, vehicle_label)
  values (p_trip_id, v_trip.vehicle_id, coalesce(v_trip.vehicle_label, ''))
  on conflict (trip_id) do nothing;

  select * into v_plan from fin.trip_plans where trip_id = p_trip_id;
  if v_plan.state <> 'draft'::fin.trip_plan_state then
    return;
  end if;

  for v_row in
    select tso.order_id as task_id, tso.ordinal, o.status
    from public.trip_service_orders tso
    join public.service_orders o on o.id = tso.order_id
    where tso.trip_id = p_trip_id
      and o.status <> 'cancelled'
      and not exists (
        select 1 from fin.trip_circles c
        where c.trip_id = p_trip_id
          and c.task_id = tso.order_id
      )
    order by tso.ordinal, o.created_at, o.id
  loop
    v_work_ids := fin.circle_default_work_ids(v_row.task_id);
    if (select count(*) from public.trip_service_orders where trip_id = p_trip_id) = 1
       and nullif(v_trip.route_plan->>'km', '')::numeric > 0 then
      v_km := round((v_trip.route_plan->>'km')::numeric, 2);
      v_dh := round(greatest(0, coalesce(nullif(v_trip.route_plan->>'drive_h', '')::numeric, v_km / 60.0)), 3);
      v_comp := fin.circle_compute(p_trip_id, v_row.task_id, null, v_work_ids, v_km, v_dh, null, 'router');
    else
      v_km := fin.default_haversine_circle_km(v_row.task_id);
      v_dh := round(case when v_km > 0 then v_km / 60.0 else 0 end, 3);
      v_comp := fin.circle_compute(p_trip_id, v_row.task_id, null, v_work_ids, v_km, v_dh, null, 'haversine');
    end if;

    insert into fin.trip_circles(
      trip_id, task_id, ordinal, state, plan_version,
      route_km, drive_hours, work_hours, people_count, work_date,
      days, nights, departure_at, return_at, duration_hours, layout_pieces,
      route_source, payer_profile_id, warranty,
      km_rate_snapshot, day_rate_snapshot, night_rate_snapshot,
      income_km, income_per_diem, income_lodging, income_total
    ) values (
      p_trip_id, v_row.task_id, coalesce(v_row.ordinal, 0), 'draft'::fin.circle_state, v_plan.plan_version,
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
      (v_comp->'income'->>'lodging')::numeric, (v_comp->'income'->>'total')::numeric
    )
    returning id into v_cid;

    if cardinality(v_work_ids) > 0 then
      insert into fin.trip_circle_works(circle_id, work_id)
      select v_cid, wid
      from unnest(v_work_ids) as wid
      on conflict do nothing;
    end if;
  end loop;

  perform fin.trip_shares(p_trip_id);
end
$$;

create function fin.trip_snapshot_payload(p_trip_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'trip_plan', (select to_jsonb(tp) from fin.trip_plans tp where tp.trip_id = p_trip_id),
    'circles', coalesce((
      select jsonb_agg(
        to_jsonb(c) || jsonb_build_object(
          'work_ids', coalesce((
            select jsonb_agg(cw.work_id order by cw.work_id)
            from fin.trip_circle_works cw
            where cw.circle_id = c.id
          ), '[]'::jsonb)
        )
        order by c.ordinal, c.created_at, c.id
      )
      from fin.trip_circles c
      where c.trip_id = p_trip_id
    ), '[]'::jsonb)
  )
$$;

create function fin.sync_trip_draft_circles(p_trip_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_c fin.trip_circles;
  v_wids uuid[];
  v_comp jsonb;
begin
  for v_c in
    select *
    from fin.trip_circles
    where trip_id = p_trip_id
      and state = 'draft'::fin.circle_state
    order by ordinal, created_at, id
  loop
    select coalesce(array_agg(cw.work_id order by tw.position, tw.created_at, tw.id), '{}'::uuid[])
      into v_wids
    from fin.trip_circle_works cw
    join fin.task_works tw on tw.id = cw.work_id
    where cw.circle_id = v_c.id;

    v_comp := fin.circle_compute(
      p_trip_id,
      v_c.task_id,
      v_c.id,
      v_wids,
      v_c.route_km,
      v_c.drive_hours,
      v_c.work_date,
      v_c.route_source
    );

    update fin.trip_circles
       set work_hours = (v_comp->>'work_hours')::numeric,
           people_count = (v_comp->>'people_count')::integer,
           days = (v_comp->>'days')::integer,
           nights = (v_comp->>'nights')::integer,
           departure_at = (v_comp->>'departure_at')::timestamptz,
           return_at = (v_comp->>'return_at')::timestamptz,
           duration_hours = (v_comp->>'duration_hours')::numeric,
           layout_pieces = v_comp->'layout_pieces',
           payer_profile_id = nullif(v_comp->>'payer_profile_id', '')::uuid,
           warranty = coalesce((v_comp->>'warranty')::boolean, false),
           km_rate_snapshot = (v_comp->>'km_rate')::numeric,
           day_rate_snapshot = (v_comp->>'day_rate')::numeric,
           night_rate_snapshot = (v_comp->>'night_rate')::numeric,
           income_km = (v_comp->'income'->>'km')::numeric,
           income_per_diem = (v_comp->'income'->>'per_diem')::numeric,
           income_lodging = (v_comp->'income'->>'lodging')::numeric,
           income_total = (v_comp->'income'->>'total')::numeric
     where id = v_c.id;
  end loop;

  perform fin.trip_shares(p_trip_id);
end
$$;

create function fin.task_circles_json(p_task_id uuid, p_hide_money boolean default false)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_tz text := fin.company_timezone();
  v_res jsonb := '[]'::jsonb;
  v_c record;
  v_work_ids uuid[];
  v_comp jsonb;
  v_trip public.trips;
  v_plan fin.trip_plans;
  v_rows jsonb;
  v_plan_cost jsonb;
  v_alloc jsonb;
  v_share jsonb;
  v_rates jsonb;
  v_crew uuid[];
  v_tp_name text;
begin
  for v_c in
    select c.*, t.status as trip_status, t.date_from as trip_date_from, t.date_to as trip_date_to,
           coalesce(tp.state, 'draft'::fin.trip_plan_state) as plan_state
    from fin.trip_circles c
    join public.trips t on t.id = c.trip_id
    left join fin.trip_plans tp on tp.trip_id = c.trip_id
    where c.task_id = p_task_id
      and t.deleted_at is null
    order by c.work_date desc, c.ordinal, c.created_at, c.id
  loop
    select coalesce(array_agg(cw.work_id order by cw.work_id), '{}'::uuid[])
      into v_work_ids
    from fin.trip_circle_works cw
    where cw.circle_id = v_c.id;

    if v_c.state = 'draft'::fin.circle_state then
      v_comp := fin.circle_compute(
        v_c.trip_id, v_c.task_id, v_c.id, v_work_ids,
        v_c.route_km, v_c.drive_hours, v_c.work_date, v_c.route_source
      );
      select * into v_trip from public.trips where id = v_c.trip_id;
      v_crew := fin.trip_crew(v_trip);
      v_rates := fin.trip_effective_cost_rates(v_c.trip_id, coalesce(v_trip.date_from, current_date));
      v_plan_cost := fin.trip_cost_plan(
        coalesce(nullif(v_trip.route_plan->>'km', '')::numeric, 0),
        v_trip.date_from, v_trip.date_to, cardinality(v_crew),
        (v_rates->>'km_cost')::numeric, (v_rates->>'day_cost')::numeric, (v_rates->>'night_cost')::numeric
      );
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', oc.id,
        'ordinal', oc.ordinal,
        'route_km', oc.route_km,
        'duration_hours', case
          when oc.id = v_c.id then (v_comp->>'duration_hours')::numeric
          when oc.state = 'draft'::fin.circle_state then (fin.circle_compute(
            oc.trip_id, oc.task_id, oc.id,
            coalesce((select array_agg(ocw.work_id) from fin.trip_circle_works ocw where ocw.circle_id = oc.id), '{}'::uuid[]),
            oc.route_km, oc.drive_hours, oc.work_date, oc.route_source
          )->>'duration_hours')::numeric
          else oc.duration_hours
        end
      ) order by oc.ordinal, oc.created_at, oc.id), '[]'::jsonb)
        into v_rows
      from fin.trip_circles oc
      where oc.trip_id = v_c.trip_id and oc.state <> 'cancelled'::fin.circle_state;

      v_alloc := fin.trip_shares_for_rows(v_rows, v_plan_cost);
      v_share := coalesce(v_alloc->(v_c.id::text), jsonb_build_object(
        'share_km_pct', 0, 'share_duration_pct', 0, 'cost_km', 0, 'cost_per_diem', 0, 'cost_lodging', 0, 'cost_total', 0
      ));
      select tp.name into v_tp_name from fin.tariff_profiles tp where tp.id = nullif(v_comp->>'payer_profile_id', '')::uuid;

      v_res := v_res || jsonb_build_array(jsonb_build_object(
        'circle_id', v_c.id,
        'trip_id', v_c.trip_id,
        'trip_status', v_c.trip_status,
        'trip_date_from', v_c.trip_date_from,
        'trip_date_to', v_c.trip_date_to,
        'plan_state', v_c.plan_state::text,
        'state', v_c.state::text,
        'plan_version', v_c.plan_version,
        'revision', v_c.revision,
        'work_ids', v_comp->'work_ids',
        'route_km', (v_comp->>'route_km')::numeric,
        'drive_hours', (v_comp->>'drive_hours')::numeric,
        'work_hours', (v_comp->>'work_hours')::numeric,
        'people_count', (v_comp->>'people_count')::integer,
        'work_date', v_comp->>'work_date',
        'days', (v_comp->>'days')::integer,
        'nights', (v_comp->>'nights')::integer,
        'departure_at', v_comp->'departure_at',
        'return_at', v_comp->'return_at',
        'departure_local', v_comp->>'departure_iso',
        'return_local', v_comp->>'return_iso',
        'duration_hours', (v_comp->>'duration_hours')::numeric,
        'layout_pieces', v_comp->'layout_pieces',
        'route_source', v_comp->>'route_source',
        'warranty', coalesce((v_comp->>'warranty')::boolean, false),
        'payer_profile_id', nullif(v_comp->>'payer_profile_id', '')::uuid,
        'payer_name', v_tp_name,
        'rates', case when p_hide_money then jsonb_build_object('km_rate', null, 'day_rate', null, 'night_rate', null)
          else jsonb_build_object(
            'km_rate', (v_comp->>'km_rate')::numeric,
            'day_rate', (v_comp->>'day_rate')::numeric,
            'night_rate', (v_comp->>'night_rate')::numeric
          ) end,
        'income', case when p_hide_money then jsonb_build_object('km', null, 'per_diem', null, 'lodging', null, 'total', null)
          else v_comp->'income' end,
        'share_km_pct', (v_share->>'share_km_pct')::numeric,
        'share_duration_pct', (v_share->>'share_duration_pct')::numeric,
        'plan_cost_split', case when p_hide_money then jsonb_build_object('km', null, 'per_diem', null, 'lodging', null, 'total', null)
          else jsonb_build_object(
            'km', (v_share->>'cost_km')::numeric,
            'per_diem', (v_share->>'cost_per_diem')::numeric,
            'lodging', (v_share->>'cost_lodging')::numeric,
            'total', (v_share->>'cost_total')::numeric
          ) end,
        'cancel_reason', v_c.cancel_reason,
        'cancelled_at', v_c.cancelled_at
      ));
    else
      select tp.name into v_tp_name from fin.tariff_profiles tp where tp.id = v_c.payer_profile_id;
      v_res := v_res || jsonb_build_array(jsonb_build_object(
        'circle_id', v_c.id,
        'trip_id', v_c.trip_id,
        'trip_status', v_c.trip_status,
        'trip_date_from', v_c.trip_date_from,
        'trip_date_to', v_c.trip_date_to,
        'plan_state', v_c.plan_state::text,
        'state', v_c.state::text,
        'plan_version', v_c.plan_version,
        'revision', v_c.revision,
        'work_ids', to_jsonb(v_work_ids),
        'route_km', v_c.route_km,
        'drive_hours', v_c.drive_hours,
        'work_hours', v_c.work_hours,
        'people_count', v_c.people_count,
        'work_date', v_c.work_date,
        'days', v_c.days,
        'nights', v_c.nights,
        'departure_at', v_c.departure_at,
        'return_at', v_c.return_at,
        'departure_local', fin.format_local_iso(v_c.departure_at, v_tz),
        'return_local', fin.format_local_iso(v_c.return_at, v_tz),
        'duration_hours', v_c.duration_hours,
        'layout_pieces', v_c.layout_pieces,
        'route_source', v_c.route_source,
        'warranty', v_c.warranty,
        'payer_profile_id', v_c.payer_profile_id,
        'payer_name', v_tp_name,
        'rates', case when p_hide_money then jsonb_build_object('km_rate', null, 'day_rate', null, 'night_rate', null)
          else jsonb_build_object(
            'km_rate', v_c.km_rate_snapshot,
            'day_rate', v_c.day_rate_snapshot,
            'night_rate', v_c.night_rate_snapshot
          ) end,
        'income', case when p_hide_money then jsonb_build_object('km', null, 'per_diem', null, 'lodging', null, 'total', null)
          else jsonb_build_object(
            'km', v_c.income_km,
            'per_diem', v_c.income_per_diem,
            'lodging', v_c.income_lodging,
            'total', v_c.income_total
          ) end,
        'share_km_pct', coalesce(v_c.share_km_pct, 0),
        'share_duration_pct', coalesce(v_c.share_duration_pct, 0),
        'plan_cost_split', case when p_hide_money then jsonb_build_object('km', null, 'per_diem', null, 'lodging', null, 'total', null)
          else jsonb_build_object(
            'km', coalesce(v_c.cost_km, 0),
            'per_diem', coalesce(v_c.cost_per_diem, 0),
            'lodging', coalesce(v_c.cost_lodging, 0),
            'total', coalesce(v_c.cost_total, 0)
          ) end,
        'cancel_reason', v_c.cancel_reason,
        'cancelled_at', v_c.cancelled_at
      ));
    end if;
  end loop;

  return v_res;
end
$$;

-- 3. Публичные RPC этапа 5 -----------------------------------------------------------------------
create function public.fin_trip_view(p_trip_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin', 'engineer']);
  v_role text := fin.actor_role();
  v_hide_money boolean := (v_role = 'engineer');
  v_tz text := fin.company_timezone();
  v_trip public.trips;
  v_plan fin.trip_plans;
  v_has_plan boolean := false;
  v_plan_state fin.trip_plan_state;
  v_currency text;
  v_crew uuid[];
  v_people integer;
  v_eff_rates jsonb;
  v_route_km numeric(10,2);
  v_route_drive_h numeric(10,3);
  v_plan_cost jsonb;
  v_draft_rows jsonb := '[]'::jsonb;
  v_circle record;
  v_wids uuid[];
  v_comp jsonb;
  v_draft_by_id jsonb := '{}'::jsonb;
  v_share_rows jsonb := '[]'::jsonb;
  v_alloc jsonb := '{}'::jsonb;
  v_share jsonb;
  v_circles_json jsonb := '[]'::jsonb;
  v_active_count integer := 0;
  v_router_km_sum numeric(10,2) := 0;
  v_inc_km numeric(14,2) := 0;
  v_inc_pd numeric(14,2) := 0;
  v_inc_lg numeric(14,2) := 0;
  v_inc_total numeric(14,2) := 0;
  v_tp_name text;
  v_works_detail jsonb;
  v_terms jsonb;
  v_item jsonb;
  v_depot jsonb;
  v_attached_tasks jsonb := '[]'::jsonb;
  v_history jsonb := '[]'::jsonb;
  v_stage text;
  v_stage_label text;
  v_next_title text;
  v_next_hint text;
  v_compact_text text;
  v_veh_confirmed boolean;
  v_veh_id uuid;
  v_veh_label text;
  v_date_from date;
  v_date_to date;
  v_days integer;
  v_nights integer;
begin
  if p_trip_id is null then
    perform fin.raise_error('invalid_trip', 'Не указан выезд.', 'trip_id', '22023');
  end if;

  select * into v_trip from public.trips where id = p_trip_id and deleted_at is null;
  if not found then
    perform fin.raise_error('not_found', 'Выезд не найден.', 'trip_id', 'P0002');
  end if;

  if v_role <> 'admin' and not coalesce(dlight_private.responsibility_access('trip', p_trip_id), false) then
    perform fin.raise_error('forbidden', 'Нет доступа к этому выезду.', 'trip_id', '42501');
  end if;

  select coalesce(nullif(btrim(currency), ''), 'грн')
    into v_currency
  from public.settings where id = true;
  v_currency := coalesce(v_currency, 'грн');

  select jsonb_build_object(
    'id', c.id,
    'name', coalesce(nullif(btrim(c.name), ''), 'База'),
    'lat', c.lat,
    'lng', c.lng
  )
    into v_depot
  from public.clients c
  where coalesce(to_jsonb(c)->>'is_base', 'false')::boolean = true
    and c.lat is not null
    and c.lng is not null
    and (to_jsonb(c)->>'deleted_at' is null or to_jsonb(c)->>'deleted_at' = '')
  order by c.id
  limit 1;
  v_depot := coalesce(v_depot, jsonb_build_object('id', null, 'name', null, 'lat', null, 'lng', null));

  select * into v_plan from fin.trip_plans where trip_id = p_trip_id;
  v_has_plan := found;
  v_plan_state := case
    when v_has_plan then v_plan.state
    when v_trip.status in ('finished', 'done', 'cancelled') then 'closed'::fin.trip_plan_state
    when v_trip.status = 'in_progress' or v_trip.started_at is not null then 'running'::fin.trip_plan_state
    else 'draft'::fin.trip_plan_state
  end;

  if v_plan_state in ('running'::fin.trip_plan_state, 'closed'::fin.trip_plan_state) and v_has_plan then
    v_veh_confirmed := true;
    v_veh_id := coalesce(v_plan.vehicle_id, v_trip.vehicle_id);
    v_veh_label := coalesce(nullif(v_plan.vehicle_label, ''), v_trip.vehicle_label, '');
    v_date_from := coalesce(v_plan.date_from_snapshot, v_trip.date_from);
    v_date_to := coalesce(v_plan.date_to_snapshot, v_trip.date_to);
    v_crew := coalesce(v_plan.crew_snapshot, fin.trip_crew(v_trip));
    v_people := coalesce(v_plan.people_count_snapshot, cardinality(v_crew));
    v_route_km := round(greatest(0, coalesce(v_plan.route_km_snapshot, nullif(v_trip.route_plan->>'km', '')::numeric, 0)), 2);
    v_route_drive_h := round(greatest(0, coalesce(v_plan.route_drive_h_snapshot, nullif(v_trip.route_plan->>'drive_h', '')::numeric, 0)), 3);
    v_eff_rates := jsonb_build_object(
      'valid_from', v_plan.cost_rate_valid_from,
      'km_cost', coalesce(v_plan.km_cost_snapshot, 0),
      'day_cost', coalesce(v_plan.day_cost_snapshot, 0),
      'night_cost', coalesce(v_plan.night_cost_snapshot, 0),
      'labor_cost', coalesce(v_plan.labor_cost_snapshot, 0)
    );
    v_plan_cost := fin.trip_cost_plan(
      v_route_km, v_date_from, v_date_to, v_people,
      (v_eff_rates->>'km_cost')::numeric,
      (v_eff_rates->>'day_cost')::numeric,
      (v_eff_rates->>'night_cost')::numeric
    );
    if v_plan.plan_cost_total is not null then
      v_plan_cost := jsonb_build_object(
        'days', coalesce(v_plan.days_snapshot, (v_plan_cost->>'days')::integer),
        'nights', coalesce(v_plan.nights_snapshot, (v_plan_cost->>'nights')::integer),
        'people_count', v_people,
        'km', v_plan.plan_cost_km,
        'per_diem', v_plan.plan_cost_per_diem,
        'lodging', v_plan.plan_cost_lodging,
        'total', v_plan.plan_cost_total
      );
    end if;
  else
    v_veh_confirmed := coalesce(v_plan.vehicle_confirmed, false);
    v_veh_id := v_trip.vehicle_id;
    select coalesce(nullif(btrim(v.name), ''), v_trip.vehicle_label, '')
      into v_veh_label
    from public.vehicles v where v.id = v_trip.vehicle_id;
    v_veh_label := coalesce(v_veh_label, v_trip.vehicle_label, '');
    v_date_from := v_trip.date_from;
    v_date_to := v_trip.date_to;
    v_crew := fin.trip_crew(v_trip);
    v_people := cardinality(v_crew);
    v_route_km := round(greatest(0, coalesce(nullif(v_trip.route_plan->>'km', '')::numeric, v_plan.route_km_snapshot, 0)), 2);
    v_route_drive_h := round(greatest(0, coalesce(nullif(v_trip.route_plan->>'drive_h', '')::numeric, v_plan.route_drive_h_snapshot, 0)), 3);
    v_eff_rates := fin.trip_effective_cost_rates(p_trip_id, coalesce(v_date_from, current_date));
    v_plan_cost := fin.trip_cost_plan(
      v_route_km, v_date_from, v_date_to, v_people,
      (v_eff_rates->>'km_cost')::numeric,
      (v_eff_rates->>'day_cost')::numeric,
      (v_eff_rates->>'night_cost')::numeric
    );
  end if;

  v_days := coalesce((v_plan_cost->>'days')::integer, 1);
  v_nights := coalesce((v_plan_cost->>'nights')::integer, 0);

  -- Первый проход: живой расчёт draft кругов + подготовка массива долей
  for v_circle in
    select
      c.*,
      o.number as task_number,
      o.title as task_title,
      o.job_id,
      j.number as job_number,
      cl.name as client_name,
      pt.lat as site_lat,
      pt.lng as site_lng
    from fin.trip_circles c
    join public.service_orders o on o.id = c.task_id
    left join public.jobs j on j.id = o.job_id
    left join public.clients cl on cl.id = j.client_id
    left join lateral public.job_point(o.job_id) pt on true
    where c.trip_id = p_trip_id
    order by c.ordinal, c.created_at, c.id
  loop
    select coalesce(array_agg(cw.work_id order by tw.position, tw.created_at, tw.id), '{}'::uuid[])
      into v_wids
    from fin.trip_circle_works cw
    left join fin.task_works tw on tw.id = cw.work_id
    where cw.circle_id = v_circle.id;

    if v_circle.state = 'draft'::fin.circle_state then
      v_comp := fin.circle_compute(
        p_trip_id, v_circle.task_id, v_circle.id, v_wids,
        v_circle.route_km, v_circle.drive_hours, v_circle.work_date, v_circle.route_source
      );
      v_draft_by_id := v_draft_by_id || jsonb_build_object(v_circle.id::text, v_comp);
      v_share_rows := v_share_rows || jsonb_build_array(jsonb_build_object(
        'id', v_circle.id,
        'ordinal', v_circle.ordinal,
        'route_km', (v_comp->>'route_km')::numeric,
        'duration_hours', (v_comp->>'duration_hours')::numeric
      ));
    elsif v_circle.state = 'fixed'::fin.circle_state then
      v_share_rows := v_share_rows || jsonb_build_array(jsonb_build_object(
        'id', v_circle.id,
        'ordinal', v_circle.ordinal,
        'route_km', v_circle.route_km,
        'duration_hours', v_circle.duration_hours
      ));
    end if;
  end loop;

  if v_plan_state = 'draft'::fin.trip_plan_state then
    v_alloc := fin.trip_shares_for_rows(v_share_rows, v_plan_cost);
  end if;

  -- Второй проход: сборка кругов и суммарного прихода
  for v_circle in
    select
      c.*,
      o.number as task_number,
      o.title as task_title,
      o.job_id,
      j.number as job_number,
      cl.name as client_name,
      pt.lat as site_lat,
      pt.lng as site_lng
    from fin.trip_circles c
    join public.service_orders o on o.id = c.task_id
    left join public.jobs j on j.id = o.job_id
    left join public.clients cl on cl.id = j.client_id
    left join lateral public.job_point(o.job_id) pt on true
    where c.trip_id = p_trip_id
    order by c.ordinal, c.created_at, c.id
  loop
    select coalesce(array_agg(cw.work_id order by tw.position, tw.created_at, tw.id), '{}'::uuid[])
      into v_wids
    from fin.trip_circle_works cw
    left join fin.task_works tw on tw.id = cw.work_id
    where cw.circle_id = v_circle.id;

    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', tw.id,
          'title', tw.title,
          'norm_hours', tw.norm_hours,
          'labor_hours', tw.labor_hours,
          'crew_size', tw.crew_size,
          'status', tw.status::text,
          'selected', (tw.id = any(v_wids))
        )
        order by tw.position, tw.created_at, tw.id
      ),
      '[]'::jsonb
    )
      into v_works_detail
    from fin.task_works tw
    where tw.task_id = v_circle.task_id;

    if v_circle.state = 'draft'::fin.circle_state then
      v_comp := v_draft_by_id->(v_circle.id::text);
      v_terms := v_comp->'terms';
      v_share := coalesce(v_alloc->(v_circle.id::text), jsonb_build_object(
        'share_km_pct', 0, 'share_duration_pct', 0, 'cost_km', 0, 'cost_per_diem', 0, 'cost_lodging', 0, 'cost_total', 0
      ));
      select tp.name into v_tp_name from fin.tariff_profiles tp where tp.id = nullif(v_comp->>'payer_profile_id', '')::uuid;

      v_active_count := v_active_count + 1;
      v_router_km_sum := round(v_router_km_sum + (v_comp->>'route_km')::numeric, 2);
      v_inc_km := round(v_inc_km + (v_comp->'income'->>'km')::numeric, 2);
      v_inc_pd := round(v_inc_pd + (v_comp->'income'->>'per_diem')::numeric, 2);
      v_inc_lg := round(v_inc_lg + (v_comp->'income'->>'lodging')::numeric, 2);

      v_item := jsonb_build_object(
        'id', v_circle.id,
        'trip_id', v_circle.trip_id,
        'task_id', v_circle.task_id,
        'task_number', v_circle.task_number,
        'task_title', v_circle.task_title,
        'client_name', v_circle.client_name,
        'job_id', v_circle.job_id,
        'job_number', v_circle.job_number,
        'ordinal', v_circle.ordinal,
        'state', v_circle.state::text,
        'plan_version', v_circle.plan_version,
        'revision', v_circle.revision,
        'work_ids', to_jsonb(v_wids),
        'works', v_works_detail,
        'work_date', v_comp->>'work_date',
        'route_km', (v_comp->>'route_km')::numeric,
        'drive_hours', (v_comp->>'drive_hours')::numeric,
        'work_hours', (v_comp->>'work_hours')::numeric,
        'people_count', (v_comp->>'people_count')::integer,
        'days', (v_comp->>'days')::integer,
        'nights', (v_comp->>'nights')::integer,
        'departure_at', v_comp->'departure_at',
        'return_at', v_comp->'return_at',
        'departure_local', v_comp->>'departure_iso',
        'return_local', v_comp->>'return_iso',
        'duration_hours', (v_comp->>'duration_hours')::numeric,
        'layout_pieces', v_comp->'layout_pieces',
        'route_source', v_comp->>'route_source',
        'site_lat', v_circle.site_lat,
        'site_lng', v_circle.site_lng,
        'warranty', coalesce((v_comp->>'warranty')::boolean, false),
        'payer_profile_id', nullif(v_comp->>'payer_profile_id', '')::uuid,
        'payer_name', v_tp_name,
        'terms', case when v_hide_money then fin.mask_terms_for_engineer(v_terms) else v_terms end,
        'rates', case when v_hide_money then jsonb_build_object('km_rate', null, 'day_rate', null, 'night_rate', null)
          else jsonb_build_object(
            'km_rate', (v_comp->>'km_rate')::numeric,
            'day_rate', (v_comp->>'day_rate')::numeric,
            'night_rate', (v_comp->>'night_rate')::numeric
          ) end,
        'income', case when v_hide_money then jsonb_build_object('km', null, 'per_diem', null, 'lodging', null, 'total', null)
          else v_comp->'income' end,
        'share_km_pct', (v_share->>'share_km_pct')::numeric,
        'share_duration_pct', (v_share->>'share_duration_pct')::numeric,
        'plan_cost_split', case when v_hide_money then jsonb_build_object('km', null, 'per_diem', null, 'lodging', null, 'total', null)
          else jsonb_build_object(
            'km', (v_share->>'cost_km')::numeric,
            'per_diem', (v_share->>'cost_per_diem')::numeric,
            'lodging', (v_share->>'cost_lodging')::numeric,
            'total', (v_share->>'cost_total')::numeric
          ) end,
        'cancel_reason', v_circle.cancel_reason,
        'cancelled_at', v_circle.cancelled_at,
        'fixed_at', v_circle.fixed_at
      );
    else
      v_terms := fin.resolve_circle_terms(v_circle.task_id, v_wids, v_circle.id);
      select tp.name into v_tp_name from fin.tariff_profiles tp where tp.id = v_circle.payer_profile_id;
      v_terms := coalesce(v_terms, '{}'::jsonb) || jsonb_build_object(
        'warranty', v_circle.warranty,
        'payer_profile_id', v_circle.payer_profile_id,
        'payer_name', v_tp_name,
        'km_rate', v_circle.km_rate_snapshot,
        'day_rate', v_circle.day_rate_snapshot,
        'night_rate', v_circle.night_rate_snapshot
      );
      if v_terms ? 'local' then
        v_terms := v_terms || jsonb_build_object(
          'local',
          (v_terms->'local') || jsonb_build_object(
            'warranty', v_circle.warranty,
            'payer_profile_id', v_circle.payer_profile_id,
            'special_rate', case
              when nullif(v_terms->'local'->>'special_rate', '') is not null
                then v_circle.km_rate_snapshot
              else null
            end
          )
        );
      end if;

      if v_circle.state = 'fixed'::fin.circle_state then
        v_active_count := v_active_count + 1;
        v_router_km_sum := round(v_router_km_sum + v_circle.route_km, 2);
        v_inc_km := round(v_inc_km + coalesce(v_circle.income_km, 0), 2);
        v_inc_pd := round(v_inc_pd + coalesce(v_circle.income_per_diem, 0), 2);
        v_inc_lg := round(v_inc_lg + coalesce(v_circle.income_lodging, 0), 2);
      end if;

      v_item := jsonb_build_object(
        'id', v_circle.id,
        'trip_id', v_circle.trip_id,
        'task_id', v_circle.task_id,
        'task_number', v_circle.task_number,
        'task_title', v_circle.task_title,
        'client_name', v_circle.client_name,
        'job_id', v_circle.job_id,
        'job_number', v_circle.job_number,
        'ordinal', v_circle.ordinal,
        'state', v_circle.state::text,
        'plan_version', v_circle.plan_version,
        'revision', v_circle.revision,
        'work_ids', to_jsonb(v_wids),
        'works', v_works_detail,
        'work_date', v_circle.work_date,
        'route_km', v_circle.route_km,
        'drive_hours', v_circle.drive_hours,
        'work_hours', v_circle.work_hours,
        'people_count', v_circle.people_count,
        'days', v_circle.days,
        'nights', v_circle.nights,
        'departure_at', v_circle.departure_at,
        'return_at', v_circle.return_at,
        'departure_local', fin.format_local_iso(v_circle.departure_at, v_tz),
        'return_local', fin.format_local_iso(v_circle.return_at, v_tz),
        'duration_hours', v_circle.duration_hours,
        'layout_pieces', v_circle.layout_pieces,
        'route_source', v_circle.route_source,
        'site_lat', v_circle.site_lat,
        'site_lng', v_circle.site_lng,
        'warranty', v_circle.warranty,
        'payer_profile_id', v_circle.payer_profile_id,
        'payer_name', v_tp_name,
        'terms', case when v_hide_money then fin.mask_terms_for_engineer(v_terms) else v_terms end,
        'rates', case when v_hide_money then jsonb_build_object('km_rate', null, 'day_rate', null, 'night_rate', null)
          else jsonb_build_object(
            'km_rate', v_circle.km_rate_snapshot,
            'day_rate', v_circle.day_rate_snapshot,
            'night_rate', v_circle.night_rate_snapshot
          ) end,
        'income', case when v_hide_money then jsonb_build_object('km', null, 'per_diem', null, 'lodging', null, 'total', null)
          else jsonb_build_object(
            'km', coalesce(v_circle.income_km, 0),
            'per_diem', coalesce(v_circle.income_per_diem, 0),
            'lodging', coalesce(v_circle.income_lodging, 0),
            'total', coalesce(v_circle.income_total, 0)
          ) end,
        'share_km_pct', coalesce(v_circle.share_km_pct, 0),
        'share_duration_pct', coalesce(v_circle.share_duration_pct, 0),
        'plan_cost_split', case when v_hide_money then jsonb_build_object('km', null, 'per_diem', null, 'lodging', null, 'total', null)
          else jsonb_build_object(
            'km', coalesce(v_circle.cost_km, 0),
            'per_diem', coalesce(v_circle.cost_per_diem, 0),
            'lodging', coalesce(v_circle.cost_lodging, 0),
            'total', coalesce(v_circle.cost_total, 0)
          ) end,
        'cancel_reason', v_circle.cancel_reason,
        'cancelled_at', v_circle.cancelled_at,
        'fixed_at', v_circle.fixed_at
      );
    end if;

    v_circles_json := v_circles_json || jsonb_build_array(v_item);
  end loop;

  v_inc_total := round(v_inc_km + v_inc_pd + v_inc_lg, 2);

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'task_id', tso.order_id,
        'task_number', o.number,
        'task_title', o.title,
        'client_name', cl.name,
        'job_id', o.job_id,
        'work_date', fin.circle_work_date(v_trip, o),
        'site_lat', pt.lat,
        'site_lng', pt.lng,
        'has_circle', exists (
          select 1 from fin.trip_circles c
          where c.trip_id = p_trip_id
            and c.task_id = tso.order_id
            and c.state <> 'cancelled'::fin.circle_state
        )
      )
      order by tso.ordinal, o.created_at, o.id
    ),
    '[]'::jsonb
  )
    into v_attached_tasks
  from public.trip_service_orders tso
  join public.service_orders o on o.id = tso.order_id
  left join public.jobs j on j.id = o.job_id
  left join public.clients cl on cl.id = j.client_id
  left join lateral public.job_point(o.job_id) pt on true
  where tso.trip_id = p_trip_id
    and o.status <> 'cancelled';

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', h.id,
        'plan_version', h.plan_version,
        'kind', h.kind::text,
        'reason', h.reason,
        'created_by', h.created_by,
        'created_at', h.created_at,
        'snapshot', case when v_hide_money then null else h.snapshot end
      )
      order by h.created_at desc, h.plan_version desc, h.id desc
    ),
    '[]'::jsonb
  )
    into v_history
  from fin.plan_history h
  where h.trip_id = p_trip_id;

  v_stage := fin.trip_stage(v_plan_state, v_trip, v_veh_confirmed, v_active_count);
  v_stage_label := case v_stage
    when 'draft' then 'Подготовка плана выезда'
    when 'ready_to_launch' then 'Готов к запуску'
    when 'running' then 'Выезд в работе'
    else 'Закрыт'
  end;
  v_next_title := case
    when v_stage = 'draft' and v_active_count = 0 then 'Привяжите хотя бы одно задание (круг)'
    when v_stage = 'draft' and v_veh_id is null then 'Выберите машину для выезда'
    when v_stage = 'draft' and not v_veh_confirmed then 'Подтвердите выбранную машину'
    when v_stage = 'draft' then 'Заполните даты выезда и бригаду'
    when v_stage = 'ready_to_launch' then 'Можно запускать выезд'
    when v_stage = 'running' then 'План зафиксирован — принимайте выезд после возврата'
    else 'План выезда зафиксирован и закрыт'
  end;
  v_next_hint := case
    when v_stage = 'draft' and not v_veh_confirmed and v_veh_id is not null
      then 'Подтверждение автомобиля нужно для расчёта плановой себестоимости км и запуска.'
    when v_stage = 'ready_to_launch'
      then 'Запуск заморозит круги, плановые тарифы, доли и себестоимость в снимок.'
    when v_stage = 'running'
      then 'Можно добавить новый круг на маршруте, отменить круг без стоянок или перепланировать маршрут с причиной.'
    else 'Снимок плана и кругов доступен только для чтения.'
  end;
  v_compact_text := case when v_hide_money
    then format('%s · %s кругов · %s км', v_stage_label, v_active_count, trim(to_char(v_route_km, 'FM999999990.##')))
    else format('%s · Приход %s %s · Себестоимость %s %s',
      v_stage_label,
      trim(to_char(v_inc_total, 'FM999999990.##')),
      v_currency,
      trim(to_char((v_plan_cost->>'total')::numeric, 'FM999999990.##')),
      v_currency
    )
  end;

  return jsonb_build_object(
    'trip_id', p_trip_id,
    'role', v_role,
    'hide_money', v_hide_money,
    'currency', v_currency,
    'status', v_trip.status::text,
    'state', v_plan_state::text,
    'stage', v_stage,
    'editable', (v_role = 'admin' and v_plan_state = 'draft'::fin.trip_plan_state),
    'can_launch', (v_role = 'admin' and v_stage = 'ready_to_launch'),
    'can_replan', (v_role = 'admin' and v_plan_state = 'running'::fin.trip_plan_state),
    'revision', coalesce(v_plan.revision, 1),
    'plan_version', coalesce(v_plan.plan_version, 1),
    'launched_at', v_plan.launched_at,
    'launched_by', v_plan.launched_by,
    'vehicle_confirmed', v_veh_confirmed,
    'vehicle_id', v_veh_id,
    'vehicle_label', v_veh_label,
    'date_from', v_date_from,
    'date_to', v_date_to,
    'lead_engineer', v_trip.lead_engineer,
    'engineer_ids', to_jsonb(coalesce(v_trip.engineer_ids, '{}'::uuid[])),
    'crew', to_jsonb(v_crew),
    'people_count', v_people,
    'days', v_days,
    'nights', v_nights,
    'depot', v_depot,
    'attached_tasks', v_attached_tasks,
    'route_km', v_route_km,
    'route_drive_h', v_route_drive_h,
    'router_km_sum', v_router_km_sum,
    'km_savings', round(v_router_km_sum - v_route_km, 2),
    'active_circle_count', v_active_count,
    'cost_rates', case when v_hide_money then jsonb_build_object(
      'valid_from', null, 'km_cost', null, 'day_cost', null, 'night_cost', null, 'labor_cost', null
    ) else v_eff_rates end,
    'plan_income', case when v_hide_money then jsonb_build_object(
      'km', null, 'per_diem', null, 'lodging', null, 'total', null
    ) else jsonb_build_object(
      'km', v_inc_km, 'per_diem', v_inc_pd, 'lodging', v_inc_lg, 'total', v_inc_total
    ) end,
    'plan_cost', case when v_hide_money then jsonb_build_object(
      'days', v_days, 'nights', v_nights, 'people_count', v_people,
      'km', null, 'per_diem', null, 'lodging', null, 'total', null
    ) else v_plan_cost end,
    'circles', v_circles_json,
    'history', v_history,
    'stage_meta', jsonb_build_object(
      'stage', v_stage,
      'label', v_stage_label,
      'next_title', v_next_title,
      'next_hint', v_next_hint,
      'compact_text', v_compact_text
    )
  );
end
$$;

create function public.fin_trip_plan_save(
  p_operation_id text,
  p_trip_id uuid,
  p_revision integer,
  p_patch jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('trip_id', p_trip_id, 'revision', p_revision, 'patch', coalesce(p_patch, '{}'::jsonb));
  v_replay jsonb := fin.op_replay(p_operation_id, 'fin_trip_plan_save', v_payload);
  v_trip public.trips;
  v_plan fin.trip_plans;
  v_before jsonb;
  v_veh_id uuid;
  v_veh_label text;
  v_veh_confirmed boolean;
  v_route_plan jsonb;
  v_route_stops jsonb;
  v_km numeric;
  v_dh numeric;
  v_task_ids uuid[];
  v_tid uuid;
  v_ord integer;
  v_c jsonb;
  v_result jsonb;
begin
  if v_replay is not null then
    return v_replay;
  end if;
  if p_trip_id is null then
    perform fin.raise_error('invalid_trip', 'Не указан выезд.', 'trip_id', '22023');
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    perform fin.raise_error('invalid_patch', 'Некорректные параметры плана.', 'patch', '22023');
  end if;

  select * into v_trip from public.trips where id = p_trip_id and deleted_at is null for update;
  if not found then
    perform fin.raise_error('not_found', 'Выезд не найден.', 'trip_id', 'P0002');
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
    perform fin.raise_error('trip_already_launched', 'Выезд уже запущен. Для изменения плана используйте перепланирование.', 'state');
  end if;

  perform fin.assert_revision(v_plan.revision, p_revision, 'revision');
  v_before := fin.trip_snapshot_payload(p_trip_id);

  v_veh_id := v_trip.vehicle_id;
  v_veh_label := coalesce(v_trip.vehicle_label, '');
  v_veh_confirmed := v_plan.vehicle_confirmed;

  if p_patch ? 'vehicle_id' then
    v_veh_id := nullif(p_patch->>'vehicle_id', '')::uuid;
    if v_veh_id is not null then
      select coalesce(nullif(btrim(v.name), ''), v_veh_label)
        into v_veh_label
      from public.vehicles v
      where v.id = v_veh_id;
      if not found then
        perform fin.raise_error('invalid_vehicle', 'Указанный автомобиль не найден.', 'vehicle_id', '22023');
      end if;
    else
      v_veh_label := '';
    end if;
    if v_veh_id is distinct from v_trip.vehicle_id then
      v_veh_confirmed := false;
    end if;
  end if;

  if p_patch ? 'vehicle_label' then
    v_veh_label := btrim(coalesce(p_patch->>'vehicle_label', ''));
  end if;

  if p_patch ? 'vehicle_confirmed' then
    v_veh_confirmed := coalesce((p_patch->>'vehicle_confirmed')::boolean, false);
    if v_veh_confirmed and v_veh_id is null then
      perform fin.raise_error('missing_vehicle', 'Нельзя подтвердить автомобиль, пока он не выбран.', 'vehicle_id');
    end if;
  end if;

  v_route_plan := coalesce(v_trip.route_plan, '{}'::jsonb);
  if p_patch ? 'route_km' then
    v_km := nullif(p_patch->>'route_km', '')::numeric;
    if v_km is null or v_km < 0 then
      perform fin.raise_error('invalid_km', 'Километраж маршрута должен быть неотрицательным.', 'route_km', '22023');
    end if;
    v_route_plan := v_route_plan || jsonb_build_object('km', round(v_km, 2));
  end if;

  if p_patch ? 'route_drive_h' then
    v_dh := nullif(p_patch->>'route_drive_h', '')::numeric;
    if v_dh is null or v_dh < 0 then
      perform fin.raise_error('invalid_drive_hours', 'Часы в пути должны быть неотрицательными.', 'route_drive_h', '22023');
    end if;
    v_route_plan := v_route_plan || jsonb_build_object('drive_h', round(v_dh, 3));
  end if;

  if p_patch ? 'route_legs' then
    if jsonb_typeof(p_patch->'route_legs') <> 'array' then
      perform fin.raise_error('invalid_route_legs', 'Участки маршрута должны быть массивом.', 'route_legs', '22023');
    end if;
    v_route_plan := v_route_plan || jsonb_build_object('legs', p_patch->'route_legs');
  end if;

  v_route_stops := case when p_patch ? 'route_stops' then p_patch->'route_stops' else v_trip.route_stops end;

  perform set_config('dlight.via_rpc', '1', true);
  perform set_config('dlight.change_reason', 'Обновление финансового плана выезда', true);
  update public.trips
     set vehicle_id = v_veh_id,
         vehicle_label = v_veh_label,
         route_plan = nullif(jsonb_strip_nulls(v_route_plan), '{}'::jsonb),
         route_stops = coalesce(v_route_stops, route_stops),
         date_from = case when p_patch ? 'date_from' then nullif(p_patch->>'date_from', '')::date else date_from end,
         date_to = case when p_patch ? 'date_to' then nullif(p_patch->>'date_to', '')::date else date_to end
   where id = p_trip_id
   returning * into v_trip;

  if v_trip.date_from is not null and v_trip.date_to is not null and v_trip.date_to < v_trip.date_from then
    perform fin.raise_error('invalid_dates', 'Дата окончания раньше даты начала.', 'date_to', '22023');
  end if;

  if p_patch ? 'task_ids' then
    if jsonb_typeof(p_patch->'task_ids') <> 'array' then
      perform fin.raise_error('invalid_tasks', 'Список заданий должен быть массивом.', 'task_ids', '22023');
    end if;
    select coalesce(array_agg(x::uuid), '{}'::uuid[])
      into v_task_ids
    from jsonb_array_elements_text(p_patch->'task_ids') as x;

    delete from fin.trip_circles
    where trip_id = p_trip_id
      and state = 'draft'::fin.circle_state
      and not (task_id = any(v_task_ids));

    delete from public.trip_service_orders
    where trip_id = p_trip_id
      and not (order_id = any(v_task_ids));

    v_ord := 0;
    foreach v_tid in array v_task_ids loop
      if not exists (select 1 from public.service_orders o where o.id = v_tid and o.status <> 'cancelled') then
        perform fin.raise_error('invalid_task', 'Задание не найдено или отменено.', 'task_ids', 'P0002');
      end if;
      insert into public.trip_service_orders(trip_id, order_id, ordinal, link_source, created_by)
      values (p_trip_id, v_tid, v_ord, 'dispatcher', v_uid)
      on conflict (trip_id, order_id) do update set ordinal = excluded.ordinal;
      v_ord := v_ord + 1;
    end loop;
  end if;

  perform fin.ensure_draft_circles(p_trip_id);

  if p_patch ? 'circles' and jsonb_typeof(p_patch->'circles') = 'array' then
    v_ord := 0;
    for v_c in select value from jsonb_array_elements(p_patch->'circles') loop
      v_tid := nullif(v_c->>'task_id', '')::uuid;
      if v_tid is not null then
        update fin.trip_circles
           set ordinal = coalesce((v_c->>'ordinal')::integer, v_ord),
               route_km = coalesce((v_c->>'route_km')::numeric, route_km),
               drive_hours = coalesce((v_c->>'drive_hours')::numeric, drive_hours),
               work_date = coalesce(nullif(v_c->>'work_date', '')::date, work_date),
               route_source = coalesce(nullif(v_c->>'route_source', ''), route_source),
               updated_at = now(),
               updated_by = v_uid
         where trip_id = p_trip_id
           and task_id = v_tid
           and state = 'draft'::fin.circle_state;
        v_ord := v_ord + 1;
      end if;
    end loop;
  end if;

  update fin.trip_plans
     set vehicle_confirmed = v_veh_confirmed,
         vehicle_id = v_veh_id,
         vehicle_label = v_veh_label,
         updated_at = now(),
         updated_by = v_uid,
         revision = v_plan.revision + 1
   where trip_id = p_trip_id;

  perform fin.sync_trip_draft_circles(p_trip_id);

  v_result := public.fin_trip_view(p_trip_id);
  perform fin.log_audit(
    'trip_plan',
    p_trip_id,
    'save',
    coalesce(nullif(btrim(p_patch->>'reason'), ''), 'Сохранение плана выезда'),
    v_before,
    fin.trip_snapshot_payload(p_trip_id)
  );
  return fin.op_record(p_operation_id, 'fin_trip_plan_save', v_payload, v_result);
end
$$;

create function public.fin_circle_save(
  p_operation_id text,
  p_trip_id uuid,
  p_task_id uuid,
  p_revision integer,
  p_data jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object(
    'trip_id', p_trip_id, 'task_id', p_task_id, 'revision', p_revision, 'data', coalesce(p_data, '{}'::jsonb)
  );
  v_replay jsonb := fin.op_replay(p_operation_id, 'fin_circle_save', v_payload);
  v_trip public.trips;
  v_task public.service_orders;
  v_plan fin.trip_plans;
  v_circle fin.trip_circles;
  v_has_circle boolean := false;
  v_before jsonb;
  v_work_ids uuid[];
  v_route_km numeric(10,2);
  v_drive_hours numeric(10,3);
  v_work_date date;
  v_ordinal integer;
  v_source text;
  v_comp jsonb;
  v_cid uuid;
  v_result jsonb;
begin
  if v_replay is not null then
    return v_replay;
  end if;
  if p_trip_id is null or p_task_id is null then
    perform fin.raise_error('invalid_args', 'Не указаны выезд и задание.', 'task_id', '22023');
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    perform fin.raise_error('invalid_data', 'Некорректные данные круга.', 'data', '22023');
  end if;

  select * into v_trip from public.trips where id = p_trip_id and deleted_at is null for update;
  if not found then
    perform fin.raise_error('not_found', 'Выезд не найден.', 'trip_id', 'P0002');
  end if;
  select * into v_task from public.service_orders where id = p_task_id;
  if not found then
    perform fin.raise_error('not_found', 'Задание не найдено.', 'task_id', 'P0002');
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
    perform fin.raise_error(
      'trip_already_launched',
      'После запуска выезда редактирование черновика круга запрещено; добавьте круг или выполните перепланирование.',
      'state'
    );
  end if;

  if not exists (
    select 1 from public.trip_service_orders l
    where l.trip_id = p_trip_id and l.order_id = p_task_id
  ) then
    if coalesce((p_data->>'attach_task')::boolean, false) then
      if v_task.status = 'cancelled' then
        perform fin.raise_error('task_cancelled', 'Отменённое задание нельзя добавить в выезд.', 'task_id');
      end if;
      insert into public.trip_service_orders(trip_id, order_id, ordinal, link_source, created_by)
      values (
        p_trip_id,
        p_task_id,
        coalesce((select max(ordinal) + 1 from public.trip_service_orders where trip_id = p_trip_id), 0),
        'dispatcher',
        v_uid
      )
      on conflict do nothing;
    else
      perform fin.raise_error('task_not_in_trip', 'Задание не привязано к этому выезду.', 'task_id');
    end if;
  end if;

  select * into v_circle
  from fin.trip_circles
  where trip_id = p_trip_id
    and task_id = p_task_id
    and state = 'draft'::fin.circle_state
  for update;
  v_has_circle := found;

  perform fin.assert_revision(case when v_has_circle then v_circle.revision else 0 end, p_revision, 'revision');
  v_before := case when v_has_circle then to_jsonb(v_circle) else null end;

  if p_data ? 'work_ids' then
    if jsonb_typeof(p_data->'work_ids') <> 'array' then
      perform fin.raise_error('invalid_works', 'Список работ круга должен быть массивом.', 'work_ids', '22023');
    end if;
    select coalesce(array_agg(distinct x::uuid), '{}'::uuid[])
      into v_work_ids
    from jsonb_array_elements_text(p_data->'work_ids') as x;
    if exists (
      select 1 from unnest(v_work_ids) as wid
      where not exists (select 1 from fin.task_works tw where tw.id = wid and tw.task_id = p_task_id)
    ) then
      perform fin.raise_error('invalid_works', 'В круг передана чужая или удалённая работа задания.', 'work_ids', '22023');
    end if;
  elsif v_has_circle then
    select coalesce(array_agg(cw.work_id order by cw.work_id), '{}'::uuid[])
      into v_work_ids
    from fin.trip_circle_works cw where cw.circle_id = v_circle.id;
  else
    v_work_ids := fin.circle_default_work_ids(p_task_id);
  end if;

  v_route_km := round(greatest(0, coalesce(
    case when p_data ? 'route_km' then nullif(p_data->>'route_km', '')::numeric else null end,
    case when v_has_circle then v_circle.route_km else null end,
    fin.default_haversine_circle_km(p_task_id)
  )), 2);

  if p_data ? 'drive_hours' then
    v_drive_hours := round(greatest(0, coalesce(nullif(p_data->>'drive_hours', '')::numeric, 0)), 3);
  elsif v_has_circle and not (p_data ? 'route_km') then
    v_drive_hours := v_circle.drive_hours;
  else
    v_drive_hours := round(case when v_route_km > 0 then v_route_km / 60.0 else 0 end, 3);
  end if;

  v_work_date := coalesce(
    case when p_data ? 'work_date' then nullif(p_data->>'work_date', '')::date else null end,
    case when v_has_circle then v_circle.work_date else null end,
    fin.circle_work_date(v_trip, v_task)
  );
  v_ordinal := coalesce(
    (p_data->>'ordinal')::integer,
    case when v_has_circle then v_circle.ordinal else null end,
    (select ordinal from public.trip_service_orders where trip_id = p_trip_id and order_id = p_task_id),
    0
  );
  v_source := coalesce(
    nullif(btrim(p_data->>'route_source'), ''),
    case when v_has_circle then v_circle.route_source else 'ors' end
  );

  v_comp := fin.circle_compute(
    p_trip_id, p_task_id, case when v_has_circle then v_circle.id else null end,
    v_work_ids, v_route_km, v_drive_hours, v_work_date, v_source
  );

  if v_has_circle then
    v_cid := v_circle.id;
    update fin.trip_circles
       set ordinal = v_ordinal,
           route_km = (v_comp->>'route_km')::numeric,
           drive_hours = (v_comp->>'drive_hours')::numeric,
           work_hours = (v_comp->>'work_hours')::numeric,
           people_count = (v_comp->>'people_count')::integer,
           work_date = (v_comp->>'work_date')::date,
           days = (v_comp->>'days')::integer,
           nights = (v_comp->>'nights')::integer,
           departure_at = (v_comp->>'departure_at')::timestamptz,
           return_at = (v_comp->>'return_at')::timestamptz,
           duration_hours = (v_comp->>'duration_hours')::numeric,
           layout_pieces = v_comp->'layout_pieces',
           route_source = v_comp->>'route_source',
           payer_profile_id = nullif(v_comp->>'payer_profile_id', '')::uuid,
           warranty = coalesce((v_comp->>'warranty')::boolean, false),
           km_rate_snapshot = (v_comp->>'km_rate')::numeric,
           day_rate_snapshot = (v_comp->>'day_rate')::numeric,
           night_rate_snapshot = (v_comp->>'night_rate')::numeric,
           income_km = (v_comp->'income'->>'km')::numeric,
           income_per_diem = (v_comp->'income'->>'per_diem')::numeric,
           income_lodging = (v_comp->'income'->>'lodging')::numeric,
           income_total = (v_comp->'income'->>'total')::numeric,
           updated_at = now(),
           updated_by = v_uid,
           revision = v_circle.revision + 1
     where id = v_cid;
  else
    insert into fin.trip_circles(
      trip_id, task_id, ordinal, state, plan_version,
      route_km, drive_hours, work_hours, people_count, work_date,
      days, nights, departure_at, return_at, duration_hours, layout_pieces,
      route_source, payer_profile_id, warranty,
      km_rate_snapshot, day_rate_snapshot, night_rate_snapshot,
      income_km, income_per_diem, income_lodging, income_total,
      updated_by
    ) values (
      p_trip_id, p_task_id, v_ordinal, 'draft'::fin.circle_state, v_plan.plan_version,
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
      v_uid
    )
    returning id into v_cid;
  end if;

  delete from fin.trip_circle_works where circle_id = v_cid;
  if cardinality(v_work_ids) > 0 then
    insert into fin.trip_circle_works(circle_id, work_id)
    select v_cid, wid
    from unnest(v_work_ids) as wid
    on conflict do nothing;
  end if;

  perform fin.trip_shares(p_trip_id);

  update fin.trip_plans
     set updated_at = now(),
         updated_by = v_uid
   where trip_id = p_trip_id;

  v_result := public.fin_trip_view(p_trip_id);
  perform fin.log_audit(
    'trip_circle',
    v_cid,
    case when v_has_circle then 'update' else 'create' end,
    coalesce(nullif(btrim(p_data->>'reason'), ''), 'Сохранение круга выезда'),
    v_before,
    (select to_jsonb(c) from fin.trip_circles c where c.id = v_cid)
  );
  return fin.op_record(p_operation_id, 'fin_circle_save', v_payload, v_result);
end
$$;

create function public.fin_trip_launch(
  p_operation_id text,
  p_trip_id uuid,
  p_revision integer,
  p_confirm_vehicle boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object(
    'trip_id', p_trip_id, 'revision', p_revision, 'confirm_vehicle', coalesce(p_confirm_vehicle, false)
  );
  v_replay jsonb := fin.op_replay(p_operation_id, 'fin_trip_launch', v_payload);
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
  v_result jsonb;
begin
  if v_replay is not null then
    return v_replay;
  end if;
  if p_trip_id is null then
    perform fin.raise_error('invalid_trip', 'Не указан выезд.', 'trip_id', '22023');
  end if;

  select * into v_trip from public.trips where id = p_trip_id and deleted_at is null for update;
  if not found then
    perform fin.raise_error('not_found', 'Выезд не найден.', 'trip_id', 'P0002');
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

  select coalesce(nullif(btrim(v.name), ''), v_trip.vehicle_label, '')
    into v_veh_label
  from public.vehicles v where v.id = v_trip.vehicle_id;
  v_veh_label := coalesce(v_veh_label, v_trip.vehicle_label, '');

  v_eff_rates := fin.trip_effective_cost_rates(p_trip_id, v_trip.date_from);
  v_route_km := round(greatest(0, coalesce(nullif(v_trip.route_plan->>'km', '')::numeric, v_plan.route_km_snapshot, 0)), 2);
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

  v_result := public.fin_trip_view(p_trip_id);
  perform fin.log_audit('trip_plan', p_trip_id, 'launch', 'Запуск выезда', v_before, v_snap);
  return fin.op_record(p_operation_id, 'fin_trip_launch', v_payload, v_result);
end
$$;

create function public.fin_circle_add_running(
  p_operation_id text,
  p_trip_id uuid,
  p_revision integer,
  p_task_id uuid,
  p_data jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object(
    'trip_id', p_trip_id, 'revision', p_revision, 'task_id', p_task_id, 'data', coalesce(p_data, '{}'::jsonb)
  );
  v_replay jsonb := fin.op_replay(p_operation_id, 'fin_circle_add_running', v_payload);
  v_trip public.trips;
  v_task public.service_orders;
  v_plan fin.trip_plans;
  v_before jsonb;
  v_work_ids uuid[];
  v_route_km numeric(10,2);
  v_drive_hours numeric(10,3);
  v_work_date date;
  v_ordinal integer;
  v_source text;
  v_comp jsonb;
  v_cid uuid;
  v_reason text;
  v_snap jsonb;
  v_result jsonb;
begin
  if v_replay is not null then
    return v_replay;
  end if;
  if p_trip_id is null or p_task_id is null then
    perform fin.raise_error('invalid_args', 'Не указаны выезд и задание.', 'task_id', '22023');
  end if;
  if p_data is not null and jsonb_typeof(p_data) <> 'object' then
    perform fin.raise_error('invalid_data', 'Некорректные данные нового круга.', 'data', '22023');
  end if;

  select * into v_trip from public.trips where id = p_trip_id and deleted_at is null for update;
  if not found then
    perform fin.raise_error('not_found', 'Выезд не найден.', 'trip_id', 'P0002');
  end if;
  select * into v_plan from fin.trip_plans where trip_id = p_trip_id for update;
  if not found or v_plan.state <> 'running'::fin.trip_plan_state then
    perform fin.raise_error('trip_not_running', 'Добавление круга доступно только в запущенном выезде.', 'state');
  end if;

  perform fin.assert_revision(v_plan.revision, p_revision, 'revision');

  select * into v_task from public.service_orders where id = p_task_id;
  if not found or v_task.status = 'cancelled' then
    perform fin.raise_error('invalid_task', 'Задание не найдено или отменено.', 'task_id', 'P0002');
  end if;

  if exists (
    select 1 from fin.trip_circles
    where trip_id = p_trip_id
      and task_id = p_task_id
      and state <> 'cancelled'::fin.circle_state
  ) then
    perform fin.raise_error('circle_exists', 'По этому заданию в выезде уже есть активный круг.', 'task_id');
  end if;

  v_before := fin.trip_snapshot_payload(p_trip_id);
  v_reason := coalesce(nullif(btrim(p_data->>'reason'), ''), 'Добавление круга на маршруте');

  insert into public.trip_service_orders(trip_id, order_id, ordinal, link_source, created_by)
  values (
    p_trip_id,
    p_task_id,
    coalesce((select max(ordinal) + 1 from public.trip_service_orders where trip_id = p_trip_id), 0),
    'dispatcher',
    v_uid
  )
  on conflict do nothing;

  if coalesce(p_data, '{}'::jsonb) ? 'work_ids' then
    if jsonb_typeof(p_data->'work_ids') <> 'array' then
      perform fin.raise_error('invalid_works', 'Список работ круга должен быть массивом.', 'work_ids', '22023');
    end if;
    select coalesce(array_agg(distinct x::uuid), '{}'::uuid[])
      into v_work_ids
    from jsonb_array_elements_text(p_data->'work_ids') as x;
    if exists (
      select 1 from unnest(v_work_ids) as wid
      where not exists (select 1 from fin.task_works tw where tw.id = wid and tw.task_id = p_task_id)
    ) then
      perform fin.raise_error('invalid_works', 'В круг передана чужая работа задания.', 'work_ids', '22023');
    end if;
  else
    v_work_ids := fin.circle_default_work_ids(p_task_id);
  end if;

  v_route_km := round(greatest(0, coalesce(
    nullif(p_data->>'route_km', '')::numeric,
    fin.default_haversine_circle_km(p_task_id)
  )), 2);
  v_drive_hours := round(greatest(0, coalesce(
    nullif(p_data->>'drive_hours', '')::numeric,
    case when v_route_km > 0 then v_route_km / 60.0 else 0 end
  )), 3);
  v_work_date := coalesce(nullif(p_data->>'work_date', '')::date, fin.circle_work_date(v_trip, v_task));
  v_ordinal := coalesce(
    (p_data->>'ordinal')::integer,
    (select coalesce(max(ordinal) + 1, 0) from fin.trip_circles where trip_id = p_trip_id)
  );
  v_source := coalesce(nullif(btrim(p_data->>'route_source'), ''), 'ors');

  -- Считается и фиксируется ТОЛЬКО новый круг; прежние фиксированные круги не пересчитываются.
  v_comp := fin.circle_compute(
    p_trip_id, p_task_id, null, v_work_ids, v_route_km, v_drive_hours, v_work_date, v_source
  );

  insert into fin.trip_circles(
    trip_id, task_id, ordinal, state, plan_version,
    route_km, drive_hours, work_hours, people_count, work_date,
    days, nights, departure_at, return_at, duration_hours, layout_pieces,
    route_source, payer_profile_id, warranty,
    km_rate_snapshot, day_rate_snapshot, night_rate_snapshot,
    income_km, income_per_diem, income_lodging, income_total,
    fixed_at, updated_by
  ) values (
    p_trip_id, p_task_id, v_ordinal, 'fixed'::fin.circle_state, v_plan.plan_version,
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
    now(), v_uid
  )
  returning id into v_cid;

  if cardinality(v_work_ids) > 0 then
    insert into fin.trip_circle_works(circle_id, work_id)
    select v_cid, wid
    from unnest(v_work_ids) as wid
    on conflict do nothing;
  end if;

  -- Обновляем только доли и распределение себестоимости по зафиксированным кругам
  perform fin.trip_shares(p_trip_id);

  update fin.trip_plans
     set updated_at = now(),
         updated_by = v_uid,
         revision = v_plan.revision + 1
   where trip_id = p_trip_id;

  v_snap := fin.trip_snapshot_payload(p_trip_id);
  insert into fin.plan_history(trip_id, plan_version, kind, reason, snapshot, created_by)
  values (p_trip_id, v_plan.plan_version, 'add_circle'::fin.plan_history_kind, v_reason, v_snap, v_uid);

  v_result := public.fin_trip_view(p_trip_id);
  perform fin.log_audit('trip_circle', v_cid, 'add_running', v_reason, v_before, v_snap);
  return fin.op_record(p_operation_id, 'fin_circle_add_running', v_payload, v_result);
end
$$;

create function public.fin_circle_cancel(
  p_operation_id text,
  p_circle_id uuid,
  p_revision integer,
  p_reason text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object(
    'circle_id', p_circle_id, 'revision', p_revision, 'reason', btrim(coalesce(p_reason, ''))
  );
  v_replay jsonb := fin.op_replay(p_operation_id, 'fin_circle_cancel', v_payload);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_circle fin.trip_circles;
  v_plan fin.trip_plans;
  v_task public.service_orders;
  v_before jsonb;
  v_snap jsonb;
  v_result jsonb;
begin
  if v_replay is not null then
    return v_replay;
  end if;
  if p_circle_id is null then
    perform fin.raise_error('invalid_circle', 'Не указан круг.', 'circle_id', '22023');
  end if;
  if length(v_reason) = 0 then
    perform fin.raise_error('reason_required', 'Укажите причину отмены круга.', 'reason', '22023');
  end if;

  select * into v_circle from fin.trip_circles where id = p_circle_id for update;
  if not found then
    perform fin.raise_error('not_found', 'Круг выезда не найден.', 'circle_id', 'P0002');
  end if;
  if v_circle.state = 'cancelled'::fin.circle_state then
    perform fin.raise_error('already_cancelled', 'Этот круг уже отменён.', 'state');
  end if;

  select * into v_plan from fin.trip_plans where trip_id = v_circle.trip_id for update;
  if found and v_plan.state = 'closed'::fin.trip_plan_state then
    perform fin.raise_error('trip_closed', 'Нельзя отменить круг в закрытом выезде.', 'state');
  end if;

  perform fin.assert_revision(v_circle.revision, p_revision, 'revision');
  select * into v_task from public.service_orders where id = v_circle.task_id;

  -- Нельзя отменять круг, если к заданию на этом выезде уже отнесены GPS-стоянки
  if exists (
    select 1
    from public.trip_stays s
    where s.trip_id = v_circle.trip_id
      and (
        s.service_order_id = v_circle.task_id
        or (s.service_order_id is null and v_task.job_id is not null and s.job_id = v_task.job_id)
      )
      and coalesce(s.status, 'detected') <> 'rejected'
  ) then
    perform fin.raise_error('circle_has_stays', 'Нельзя отменить круг: к заданию уже привязаны стоянки GPS.', 'circle_id');
  end if;

  v_before := fin.trip_snapshot_payload(v_circle.trip_id);

  update fin.trip_circles
     set state = 'cancelled'::fin.circle_state,
         cancel_reason = v_reason,
         cancelled_at = now(),
         cancelled_by = v_uid,
         share_km_pct = 0,
         share_duration_pct = 0,
         cost_km = 0,
         cost_per_diem = 0,
         cost_lodging = 0,
         cost_total = 0,
         updated_at = now(),
         updated_by = v_uid,
         revision = v_circle.revision + 1
   where id = p_circle_id;

  perform fin.trip_shares(v_circle.trip_id);

  if v_plan.trip_id is not null then
    update fin.trip_plans
       set updated_at = now(),
           updated_by = v_uid,
           revision = v_plan.revision + 1
     where trip_id = v_circle.trip_id;
  end if;

  v_snap := fin.trip_snapshot_payload(v_circle.trip_id);
  insert into fin.plan_history(trip_id, plan_version, kind, reason, snapshot, created_by)
  values (
    v_circle.trip_id,
    coalesce(v_plan.plan_version, v_circle.plan_version),
    'cancel_circle'::fin.plan_history_kind,
    v_reason,
    v_snap,
    v_uid
  );

  v_result := public.fin_trip_view(v_circle.trip_id);
  perform fin.log_audit('trip_circle', p_circle_id, 'cancel', v_reason, v_before, v_snap);
  return fin.op_record(p_operation_id, 'fin_circle_cancel', v_payload, v_result);
end
$$;

create function public.fin_replan(
  p_operation_id text,
  p_trip_id uuid,
  p_revision integer,
  p_reason text,
  p_patch jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_payload jsonb := jsonb_build_object(
    'trip_id', p_trip_id, 'revision', p_revision, 'reason', v_reason, 'patch', coalesce(p_patch, '{}'::jsonb)
  );
  v_replay jsonb := fin.op_replay(p_operation_id, 'fin_replan', v_payload);
  v_trip public.trips;
  v_plan fin.trip_plans;
  v_old_snapshot jsonb;
  v_new_version integer;
  v_route_plan jsonb;
  v_prev_start_km numeric;
  v_km numeric;
  v_dh numeric;
  v_veh_id uuid;
  v_veh_label text;
  v_crew uuid[];
  v_eff_rates jsonb;
  v_plan_cost jsonb;
  v_c jsonb;
  v_tid uuid;
  v_wids uuid[];
  v_ord integer := 0;
  v_comp jsonb;
  v_cid uuid;
  v_existing fin.trip_circles;
  v_task_list uuid[] := '{}'::uuid[];
  v_snap jsonb;
  v_result jsonb;
begin
  if v_replay is not null then
    return v_replay;
  end if;
  if p_trip_id is null then
    perform fin.raise_error('invalid_trip', 'Не указан выезд.', 'trip_id', '22023');
  end if;
  if length(v_reason) = 0 then
    perform fin.raise_error('reason_required', 'Укажите причину перепланирования.', 'reason', '22023');
  end if;
  if p_patch is not null and jsonb_typeof(p_patch) <> 'object' then
    perform fin.raise_error('invalid_patch', 'Некорректные параметры перепланирования.', 'patch', '22023');
  end if;

  select * into v_trip from public.trips where id = p_trip_id and deleted_at is null for update;
  if not found then
    perform fin.raise_error('not_found', 'Выезд не найден.', 'trip_id', 'P0002');
  end if;
  select * into v_plan from fin.trip_plans where trip_id = p_trip_id for update;
  if not found or v_plan.state <> 'running'::fin.trip_plan_state then
    perform fin.raise_error('trip_not_running', 'Перепланирование доступно только для запущенного выезда.', 'state');
  end if;

  perform fin.assert_revision(v_plan.revision, p_revision, 'revision');

  v_old_snapshot := fin.trip_snapshot_payload(p_trip_id);
  v_new_version := v_plan.plan_version + 1;

  v_veh_id := v_trip.vehicle_id;
  v_veh_label := coalesce(v_trip.vehicle_label, '');
  if coalesce(p_patch, '{}'::jsonb) ? 'vehicle_id' then
    v_veh_id := nullif(p_patch->>'vehicle_id', '')::uuid;
    if v_veh_id is null then
      perform fin.raise_error('missing_vehicle', 'В запущенном выезде должен быть указан автомобиль.', 'vehicle_id');
    end if;
    select coalesce(nullif(btrim(v.name), ''), v_veh_label)
      into v_veh_label
    from public.vehicles v where v.id = v_veh_id;
    if not found then
      perform fin.raise_error('invalid_vehicle', 'Указанный автомобиль не найден.', 'vehicle_id', '22023');
    end if;
  end if;

  v_route_plan := coalesce(v_trip.route_plan, '{}'::jsonb);
  v_prev_start_km := coalesce(nullif(v_route_plan->>'start_km', '')::numeric, nullif(v_route_plan->>'km', '')::numeric);
  if coalesce(p_patch, '{}'::jsonb) ? 'route_km' then
    v_km := nullif(p_patch->>'route_km', '')::numeric;
    if v_km is null or v_km < 0 then
      perform fin.raise_error('invalid_km', 'Километраж маршрута должен быть неотрицательным.', 'route_km', '22023');
    end if;
    v_route_plan := v_route_plan || jsonb_build_object('km', round(v_km, 2));
  end if;
  if coalesce(p_patch, '{}'::jsonb) ? 'route_drive_h' then
    v_dh := nullif(p_patch->>'route_drive_h', '')::numeric;
    if v_dh is null or v_dh < 0 then
      perform fin.raise_error('invalid_drive_hours', 'Часы в пути должны быть неотрицательными.', 'route_drive_h', '22023');
    end if;
    v_route_plan := v_route_plan || jsonb_build_object('drive_h', round(v_dh, 3));
  end if;
  if coalesce(p_patch, '{}'::jsonb) ? 'route_legs' then
    if jsonb_typeof(p_patch->'route_legs') <> 'array' then
      perform fin.raise_error('invalid_route_legs', 'Участки маршрута должны быть массивом.', 'route_legs', '22023');
    end if;
    v_route_plan := v_route_plan || jsonb_build_object('legs', p_patch->'route_legs');
  end if;
  if v_prev_start_km is not null and nullif(v_route_plan->>'start_km', '') is null then
    v_route_plan := v_route_plan || jsonb_build_object('start_km', v_prev_start_km);
  end if;

  perform set_config('dlight.via_rpc', '1', true);
  perform set_config('dlight.change_reason', v_reason, true);
  update public.trips
     set vehicle_id = v_veh_id,
         vehicle_label = v_veh_label,
         date_from = case when coalesce(p_patch, '{}'::jsonb) ? 'date_from' then nullif(p_patch->>'date_from', '')::date else date_from end,
         date_to = case when coalesce(p_patch, '{}'::jsonb) ? 'date_to' then nullif(p_patch->>'date_to', '')::date else date_to end,
         lead_engineer = case when coalesce(p_patch, '{}'::jsonb) ? 'lead_engineer' then nullif(p_patch->>'lead_engineer', '')::uuid else lead_engineer end,
         engineer_ids = case when coalesce(p_patch, '{}'::jsonb) ? 'engineer_ids'
           then coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(p_patch->'engineer_ids') x), '{}'::uuid[])
           else engineer_ids end,
         route_stops = case when coalesce(p_patch, '{}'::jsonb) ? 'route_stops' then p_patch->'route_stops' else route_stops end,
         route_plan = nullif(jsonb_strip_nulls(v_route_plan), '{}'::jsonb)
   where id = p_trip_id
   returning * into v_trip;

  if v_trip.date_from is null or v_trip.date_to is null or v_trip.date_to < v_trip.date_from then
    perform fin.raise_error('invalid_dates', 'Некорректные даты выезда.', 'date_to', '22023');
  end if;

  v_crew := fin.trip_crew(v_trip);
  if cardinality(v_crew) = 0 then
    perform fin.raise_error('missing_crew', 'В выезде должен оставаться хотя бы один инженер.', 'crew');
  end if;

  if coalesce(p_patch, '{}'::jsonb) ? 'circles' then
    if jsonb_typeof(p_patch->'circles') <> 'array' or jsonb_array_length(p_patch->'circles') = 0 then
      perform fin.raise_error('no_circles', 'При перепланировании должен оставаться хотя бы один круг.', 'circles', '22023');
    end if;

    v_task_list := '{}'::uuid[];
    for v_c in select value from jsonb_array_elements(p_patch->'circles') loop
      v_tid := nullif(v_c->>'task_id', '')::uuid;
      if v_tid is null or not exists (select 1 from public.service_orders o where o.id = v_tid and o.status <> 'cancelled') then
        perform fin.raise_error('invalid_task', 'В перепланировании указано недоступное задание.', 'circles', 'P0002');
      end if;
      if v_tid = any(v_task_list) then
        perform fin.raise_error('duplicate_task', 'В списке кругов указано повторяющееся задание.', 'circles', '22023');
      end if;
      v_task_list := array_append(v_task_list, v_tid);
    end loop;

    for v_existing in
      select c.*
      from fin.trip_circles c
      where c.trip_id = p_trip_id
        and c.state <> 'cancelled'::fin.circle_state
        and not (c.task_id = any(v_task_list))
    loop
      if exists (
        select 1
        from public.trip_stays s
        left join public.service_orders o on o.id = v_existing.task_id
        where s.trip_id = p_trip_id
          and (
            s.service_order_id = v_existing.task_id
            or (s.service_order_id is null and o.job_id is not null and s.job_id = o.job_id)
          )
          and coalesce(s.status, 'detected') <> 'rejected'
      ) then
        perform fin.raise_error('circle_has_stays', 'Нельзя убрать круг из маршрута: к заданию уже привязаны стоянки GPS.', 'circles');
      end if;
    end loop;

    -- Удаляем только снятые активные круги (и их локальные условия); сохранённые круги обновляем на месте.
    delete from fin.payment_terms pt
    where pt.scope_kind = 'circle'::fin.terms_scope_kind
      and pt.scope_id in (
        select c.id
        from fin.trip_circles c
        where c.trip_id = p_trip_id
          and c.state <> 'cancelled'::fin.circle_state
          and not (c.task_id = any(v_task_list))
      );

    delete from fin.trip_circles c
    where c.trip_id = p_trip_id
      and c.state <> 'cancelled'::fin.circle_state
      and not (c.task_id = any(v_task_list));

    v_ord := 0;
    for v_c in select value from jsonb_array_elements(p_patch->'circles') loop
      v_tid := nullif(v_c->>'task_id', '')::uuid;

      insert into public.trip_service_orders(trip_id, order_id, ordinal, link_source, created_by)
      values (p_trip_id, v_tid, coalesce((v_c->>'ordinal')::integer, v_ord), 'dispatcher', v_uid)
      on conflict (trip_id, order_id) do update set ordinal = excluded.ordinal;

      select * into v_existing
      from fin.trip_circles c
      where c.trip_id = p_trip_id
        and c.task_id = v_tid
        and c.state <> 'cancelled'::fin.circle_state
      for update;

      if v_c ? 'work_ids' then
        select coalesce(array_agg(distinct x::uuid), '{}'::uuid[])
          into v_wids
        from jsonb_array_elements_text(v_c->'work_ids') as x;
        if exists (
          select 1 from unnest(v_wids) as wid
          where not exists (select 1 from fin.task_works tw where tw.id = wid and tw.task_id = v_tid)
        ) then
          perform fin.raise_error('invalid_works', 'В круг передана чужая работа задания.', 'work_ids', '22023');
        end if;
      elsif v_existing.id is not null then
        select coalesce(array_agg(cw.work_id order by cw.work_id), '{}'::uuid[])
          into v_wids
        from fin.trip_circle_works cw
        where cw.circle_id = v_existing.id;
      else
        v_wids := fin.circle_default_work_ids(v_tid);
      end if;

      v_km := round(greatest(0, coalesce(
        nullif(v_c->>'route_km', '')::numeric,
        case when v_existing.id is not null then v_existing.route_km else null end,
        fin.default_haversine_circle_km(v_tid)
      )), 2);
      v_dh := round(greatest(0, coalesce(
        nullif(v_c->>'drive_hours', '')::numeric,
        case when v_existing.id is not null and not (v_c ? 'route_km') then v_existing.drive_hours else null end,
        case when v_km > 0 then v_km / 60.0 else 0 end
      )), 3);
      v_comp := fin.circle_compute(
        p_trip_id,
        v_tid,
        v_existing.id,
        v_wids,
        v_km,
        v_dh,
        coalesce(nullif(v_c->>'work_date', '')::date, case when v_existing.id is not null then v_existing.work_date else null end),
        coalesce(nullif(btrim(v_c->>'route_source'), ''), case when v_existing.id is not null then v_existing.route_source else 'ors' end)
      );

      if v_existing.id is not null then
        v_cid := v_existing.id;
        update fin.trip_circles
           set ordinal = coalesce((v_c->>'ordinal')::integer, v_ord),
               state = 'fixed'::fin.circle_state,
               plan_version = v_new_version,
               route_km = (v_comp->>'route_km')::numeric,
               drive_hours = (v_comp->>'drive_hours')::numeric,
               work_hours = (v_comp->>'work_hours')::numeric,
               people_count = (v_comp->>'people_count')::integer,
               work_date = (v_comp->>'work_date')::date,
               days = (v_comp->>'days')::integer,
               nights = (v_comp->>'nights')::integer,
               departure_at = (v_comp->>'departure_at')::timestamptz,
               return_at = (v_comp->>'return_at')::timestamptz,
               duration_hours = (v_comp->>'duration_hours')::numeric,
               layout_pieces = v_comp->'layout_pieces',
               route_source = v_comp->>'route_source',
               payer_profile_id = nullif(v_comp->>'payer_profile_id', '')::uuid,
               warranty = coalesce((v_comp->>'warranty')::boolean, false),
               km_rate_snapshot = (v_comp->>'km_rate')::numeric,
               day_rate_snapshot = (v_comp->>'day_rate')::numeric,
               night_rate_snapshot = (v_comp->>'night_rate')::numeric,
               income_km = (v_comp->'income'->>'km')::numeric,
               income_per_diem = (v_comp->'income'->>'per_diem')::numeric,
               income_lodging = (v_comp->'income'->>'lodging')::numeric,
               income_total = (v_comp->'income'->>'total')::numeric,
               fixed_at = coalesce(fixed_at, now()),
               updated_at = now(),
               updated_by = v_uid,
               revision = v_existing.revision + 1
         where id = v_cid;
      else
        insert into fin.trip_circles(
          trip_id, task_id, ordinal, state, plan_version,
          route_km, drive_hours, work_hours, people_count, work_date,
          days, nights, departure_at, return_at, duration_hours, layout_pieces,
          route_source, payer_profile_id, warranty,
          km_rate_snapshot, day_rate_snapshot, night_rate_snapshot,
          income_km, income_per_diem, income_lodging, income_total,
          fixed_at, updated_by
        ) values (
          p_trip_id, v_tid, coalesce((v_c->>'ordinal')::integer, v_ord), 'fixed'::fin.circle_state, v_new_version,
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
          now(), v_uid
        )
        returning id into v_cid;
      end if;

      delete from fin.trip_circle_works where circle_id = v_cid;
      if cardinality(v_wids) > 0 then
        insert into fin.trip_circle_works(circle_id, work_id)
        select v_cid, wid
        from unnest(v_wids) as wid
        on conflict do nothing;
      end if;

      v_ord := v_ord + 1;
    end loop;

    delete from public.trip_service_orders tso
    where tso.trip_id = p_trip_id
      and not (tso.order_id = any(v_task_list))
      and not exists (
        select 1 from public.trip_stays s
        where s.trip_id = p_trip_id and s.service_order_id = tso.order_id
      );
  else
    for v_existing in
      select * from fin.trip_circles
      where trip_id = p_trip_id
        and state = 'fixed'::fin.circle_state
      order by ordinal, created_at, id
    loop
      select coalesce(array_agg(cw.work_id order by cw.work_id), '{}'::uuid[])
        into v_wids
      from fin.trip_circle_works cw where cw.circle_id = v_existing.id;

      v_comp := fin.circle_compute(
        p_trip_id, v_existing.task_id, v_existing.id, v_wids,
        v_existing.route_km, v_existing.drive_hours, v_existing.work_date, v_existing.route_source
      );

      update fin.trip_circles
         set plan_version = v_new_version,
             work_hours = (v_comp->>'work_hours')::numeric,
             people_count = (v_comp->>'people_count')::integer,
             days = (v_comp->>'days')::integer,
             nights = (v_comp->>'nights')::integer,
             departure_at = (v_comp->>'departure_at')::timestamptz,
             return_at = (v_comp->>'return_at')::timestamptz,
             duration_hours = (v_comp->>'duration_hours')::numeric,
             layout_pieces = v_comp->'layout_pieces',
             payer_profile_id = nullif(v_comp->>'payer_profile_id', '')::uuid,
             warranty = coalesce((v_comp->>'warranty')::boolean, false),
             km_rate_snapshot = (v_comp->>'km_rate')::numeric,
             day_rate_snapshot = (v_comp->>'day_rate')::numeric,
             night_rate_snapshot = (v_comp->>'night_rate')::numeric,
             income_km = (v_comp->'income'->>'km')::numeric,
             income_per_diem = (v_comp->'income'->>'per_diem')::numeric,
             income_lodging = (v_comp->'income'->>'lodging')::numeric,
             income_total = (v_comp->'income'->>'total')::numeric,
             updated_at = now(),
             updated_by = v_uid,
             revision = v_existing.revision + 1
       where id = v_existing.id;
    end loop;
  end if;

  v_eff_rates := fin.trip_effective_cost_rates(p_trip_id, v_trip.date_from);
  v_km := round(greatest(0, coalesce(nullif(v_trip.route_plan->>'km', '')::numeric, v_plan.route_km_snapshot, 0)), 2);
  v_dh := round(greatest(0, coalesce(nullif(v_trip.route_plan->>'drive_h', '')::numeric, v_plan.route_drive_h_snapshot, 0)), 3);
  v_plan_cost := fin.trip_cost_plan(
    v_km, v_trip.date_from, v_trip.date_to, cardinality(v_crew),
    (v_eff_rates->>'km_cost')::numeric,
    (v_eff_rates->>'day_cost')::numeric,
    (v_eff_rates->>'night_cost')::numeric
  );

  update fin.trip_plans
     set plan_version = v_new_version,
         vehicle_id = v_veh_id,
         vehicle_label = v_veh_label,
         km_cost_snapshot = (v_eff_rates->>'km_cost')::numeric,
         day_cost_snapshot = (v_eff_rates->>'day_cost')::numeric,
         night_cost_snapshot = (v_eff_rates->>'night_cost')::numeric,
         labor_cost_snapshot = (v_eff_rates->>'labor_cost')::numeric,
         cost_rate_valid_from = (v_eff_rates->>'valid_from')::date,
         route_km_snapshot = v_km,
         route_drive_h_snapshot = v_dh,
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

  perform fin.trip_shares(p_trip_id);

  v_snap := fin.trip_snapshot_payload(p_trip_id);
  insert into fin.plan_history(trip_id, plan_version, kind, reason, snapshot, created_by)
  values (
    p_trip_id,
    v_new_version,
    'replan'::fin.plan_history_kind,
    v_reason,
    jsonb_build_object('previous', v_old_snapshot, 'current', v_snap),
    v_uid
  );

  v_result := public.fin_trip_view(p_trip_id);
  perform fin.log_audit('trip_plan', p_trip_id, 'replan', v_reason, v_old_snapshot, v_snap);
  return fin.op_record(p_operation_id, 'fin_replan', v_payload, v_result);
end
$$;

-- 4. Аддитивное расширение public.fin_task_view полем circles -----------------------------------
alter function public.fin_task_view(uuid) set schema fin;
alter function fin.fin_task_view(uuid) rename to task_view_stage4;
revoke all on function fin.task_view_stage4(uuid) from public, anon, authenticated;

create function public.fin_task_view(p_task_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin', 'engineer']);
  v_hide_money boolean := (fin.actor_role() = 'engineer');
  v_base jsonb := fin.task_view_stage4(p_task_id);
begin
  return v_base || jsonb_build_object(
    'circles', fin.task_circles_json(p_task_id, v_hide_money)
  );
end
$$;

-- 5. Миграционный перенос существующих выездов ----------------------------------------------------
do $migrate_stage5$
declare
  v_trip public.trips;
  v_plan_state fin.trip_plan_state;
  v_crew uuid[];
  v_eff_rates jsonb;
  v_route_km numeric(10,2);
  v_route_dh numeric(10,3);
  v_plan_cost jsonb;
  v_row record;
  v_work_ids uuid[];
  v_km numeric(10,2);
  v_dh numeric(10,3);
  v_comp jsonb;
  v_cid uuid;
  v_cstate fin.circle_state;
  v_snap jsonb;
begin
  for v_trip in
    select *
    from public.trips
    where deleted_at is null
    order by created_at, id
  loop
    v_plan_state := case
      when v_trip.status in ('finished', 'done', 'cancelled') then 'closed'::fin.trip_plan_state
      when v_trip.status = 'in_progress' or v_trip.started_at is not null then 'running'::fin.trip_plan_state
      else 'draft'::fin.trip_plan_state
    end;
    v_crew := fin.trip_crew(v_trip);
    v_eff_rates := fin.trip_effective_cost_rates(v_trip.id, coalesce(v_trip.date_from, current_date));
    v_route_km := round(greatest(0, coalesce(
      nullif(v_trip.route_plan->>'start_km', '')::numeric,
      nullif(v_trip.route_plan->>'km', '')::numeric,
      0
    )), 2);
    v_route_dh := round(greatest(0, coalesce(nullif(v_trip.route_plan->>'drive_h', '')::numeric, case when v_route_km > 0 then v_route_km / 60.0 else 0 end)), 3);
    v_plan_cost := fin.trip_cost_plan(
      v_route_km, v_trip.date_from, v_trip.date_to, cardinality(v_crew),
      (v_eff_rates->>'km_cost')::numeric,
      (v_eff_rates->>'day_cost')::numeric,
      (v_eff_rates->>'night_cost')::numeric
    );

    insert into fin.trip_plans(
      trip_id, state, plan_version, launched_at, vehicle_confirmed, vehicle_id, vehicle_label,
      km_cost_snapshot, day_cost_snapshot, night_cost_snapshot, labor_cost_snapshot, cost_rate_valid_from,
      route_km_snapshot, route_drive_h_snapshot, route_stops_snapshot, route_legs_snapshot,
      date_from_snapshot, date_to_snapshot, crew_snapshot,
      days_snapshot, nights_snapshot, people_count_snapshot,
      plan_cost_km, plan_cost_per_diem, plan_cost_lodging, plan_cost_total
    ) values (
      v_trip.id,
      v_plan_state,
      1,
      case when v_plan_state <> 'draft'::fin.trip_plan_state then coalesce(v_trip.started_at, v_trip.created_at) else null end,
      (v_plan_state <> 'draft'::fin.trip_plan_state or v_trip.vehicle_id is not null),
      v_trip.vehicle_id,
      coalesce(v_trip.vehicle_label, ''),
      (v_eff_rates->>'km_cost')::numeric,
      (v_eff_rates->>'day_cost')::numeric,
      (v_eff_rates->>'night_cost')::numeric,
      (v_eff_rates->>'labor_cost')::numeric,
      (v_eff_rates->>'valid_from')::date,
      v_route_km,
      v_route_dh,
      v_trip.route_stops,
      v_trip.route_plan->'legs',
      v_trip.date_from,
      v_trip.date_to,
      v_crew,
      (v_plan_cost->>'days')::integer,
      (v_plan_cost->>'nights')::integer,
      (v_plan_cost->>'people_count')::integer,
      (v_plan_cost->>'km')::numeric,
      (v_plan_cost->>'per_diem')::numeric,
      (v_plan_cost->>'lodging')::numeric,
      (v_plan_cost->>'total')::numeric
    )
    on conflict (trip_id) do nothing;

    v_cstate := case
      when v_trip.status = 'cancelled' then 'cancelled'::fin.circle_state
      when v_plan_state <> 'draft'::fin.trip_plan_state then 'fixed'::fin.circle_state
      else 'draft'::fin.circle_state
    end;

    for v_row in
      select tso.order_id as task_id, tso.ordinal
      from public.trip_service_orders tso
      join public.service_orders o on o.id = tso.order_id
      -- Задание без живой заявки не имеет условий оплаты; круг для него не строим.
      join public.jobs j on j.id = o.job_id and j.deleted_at is null
      where tso.trip_id = v_trip.id
      order by tso.ordinal, o.created_at, o.id
    loop
      if exists (
        select 1 from fin.trip_circles c
        where c.trip_id = v_trip.id and c.task_id = v_row.task_id
      ) then
        continue;
      end if;

      v_work_ids := fin.circle_default_work_ids(v_row.task_id);
      if (select count(*) from public.trip_service_orders where trip_id = v_trip.id) = 1
         and v_route_km > 0 then
        v_km := v_route_km;
        v_dh := v_route_dh;
        v_comp := fin.circle_compute(v_trip.id, v_row.task_id, null, v_work_ids, v_km, v_dh, null, 'router');
      else
        v_km := fin.default_haversine_circle_km(v_row.task_id);
        v_dh := round(case when v_km > 0 then v_km / 60.0 else 0 end, 3);
        v_comp := fin.circle_compute(v_trip.id, v_row.task_id, null, v_work_ids, v_km, v_dh, null, 'haversine');
      end if;

      insert into fin.trip_circles(
        trip_id, task_id, ordinal, state, plan_version,
        route_km, drive_hours, work_hours, people_count, work_date,
        days, nights, departure_at, return_at, duration_hours, layout_pieces,
        route_source, payer_profile_id, warranty,
        km_rate_snapshot, day_rate_snapshot, night_rate_snapshot,
        income_km, income_per_diem, income_lodging, income_total,
        fixed_at,
        cancel_reason,
        cancelled_at
      ) values (
        v_trip.id, v_row.task_id, coalesce(v_row.ordinal, 0), v_cstate, 1,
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
        case when v_cstate = 'fixed'::fin.circle_state then coalesce(v_trip.started_at, v_trip.created_at) else null end,
        case when v_cstate = 'cancelled'::fin.circle_state then 'Восстановлено при миграции' else null end,
        case when v_cstate = 'cancelled'::fin.circle_state then v_trip.created_at else null end
      )
      returning id into v_cid;

      if cardinality(v_work_ids) > 0 then
        insert into fin.trip_circle_works(circle_id, work_id)
        select v_cid, wid
        from unnest(v_work_ids) as wid
        on conflict do nothing;
      end if;
    end loop;

    perform fin.trip_shares(v_trip.id);

    if v_plan_state <> 'draft'::fin.trip_plan_state
       and not exists (select 1 from fin.plan_history h where h.trip_id = v_trip.id) then
      v_snap := fin.trip_snapshot_payload(v_trip.id);
      insert into fin.plan_history(trip_id, plan_version, kind, reason, snapshot)
      values (v_trip.id, 1, 'launch'::fin.plan_history_kind, 'Восстановлено при миграции', v_snap);
    end if;
  end loop;
end
$migrate_stage5$;

create function public.fin_stage5_circles_to_backfill(
  p_limit integer default 200,
  p_include_all boolean default false,
  p_trip_id uuid default null
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_depot_lat double precision;
  v_depot_lng double precision;
  v_rows jsonb;
begin
  if current_user not in ('postgres', 'supabase_admin', 'service_role')
     and coalesce(auth.role(), '') is distinct from 'service_role' then
    perform fin.raise_error('forbidden', 'Доступно только для service_role.', null, '42501');
  end if;

  select c.lat, c.lng
    into v_depot_lat, v_depot_lng
  from public.clients c
  where coalesce(to_jsonb(c)->>'is_base', 'false')::boolean = true
    and c.lat is not null
    and c.lng is not null
    and (to_jsonb(c)->>'deleted_at' is null or to_jsonb(c)->>'deleted_at' = '')
  order by c.id
  limit 1;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'circle_id', s.id,
        'trip_id', s.trip_id,
        'task_id', s.task_id,
        'route_source', s.route_source,
        'route_km', s.route_km,
        'drive_hours', s.drive_hours,
        'depot_lat', v_depot_lat,
        'depot_lng', v_depot_lng,
        'site_lat', s.site_lat,
        'site_lng', s.site_lng
      )
      order by s.created_at, s.id
    ),
    '[]'::jsonb
  )
    into v_rows
  from (
    select
      c.*,
      pt.lat as site_lat,
      pt.lng as site_lng
    from fin.trip_circles c
    join public.trips t on t.id = c.trip_id
    join public.service_orders o on o.id = c.task_id
    left join lateral public.job_point(o.job_id) pt on true
    where t.deleted_at is null
      and c.state <> 'cancelled'::fin.circle_state
      and (p_trip_id is null or c.trip_id = p_trip_id)
      and (coalesce(p_include_all, false) or c.route_source = 'haversine')
      and pt.lat is not null
      and pt.lng is not null
    order by c.created_at, c.id
    limit greatest(1, least(coalesce(p_limit, 200), 2000))
  ) s;

  return v_rows;
end
$$;

create function public.fin_stage5_circle_route_apply(
  p_circle_id uuid,
  p_route_km numeric,
  p_drive_hours numeric,
  p_route_source text default 'ors'
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c fin.trip_circles;
  v_wids uuid[];
  v_comp jsonb;
  v_km numeric(10,2) := round(greatest(0, coalesce(p_route_km, 0)), 2);
  v_dh numeric(10,3) := round(greatest(0, coalesce(p_drive_hours, case when p_route_km > 0 then p_route_km / 60.0 else 0 end)), 3);
  v_src text := coalesce(nullif(btrim(p_route_source), ''), 'ors');
begin
  if current_user not in ('postgres', 'supabase_admin', 'service_role')
     and coalesce(auth.role(), '') is distinct from 'service_role' then
    perform fin.raise_error('forbidden', 'Доступно только для service_role.', null, '42501');
  end if;

  select * into v_c from fin.trip_circles where id = p_circle_id for update;
  if not found then
    perform fin.raise_error('not_found', 'Круг выезда не найден.', 'circle_id', 'P0002');
  end if;

  select coalesce(array_agg(cw.work_id order by cw.work_id), '{}'::uuid[])
    into v_wids
  from fin.trip_circle_works cw
  where cw.circle_id = v_c.id;

  v_comp := fin.circle_compute(
    v_c.trip_id, v_c.task_id, v_c.id, v_wids,
    v_km, v_dh, v_c.work_date, v_src
  );

  update fin.trip_circles
     set route_km = (v_comp->>'route_km')::numeric,
         drive_hours = (v_comp->>'drive_hours')::numeric,
         work_hours = (v_comp->>'work_hours')::numeric,
         people_count = (v_comp->>'people_count')::integer,
         days = (v_comp->>'days')::integer,
         nights = (v_comp->>'nights')::integer,
         departure_at = (v_comp->>'departure_at')::timestamptz,
         return_at = (v_comp->>'return_at')::timestamptz,
         duration_hours = (v_comp->>'duration_hours')::numeric,
         layout_pieces = v_comp->'layout_pieces',
         route_source = v_src,
         income_km = round(v_km * coalesce(v_c.km_rate_snapshot, (v_comp->>'km_rate')::numeric, 0), 2),
         income_per_diem = round(
           (v_comp->>'people_count')::integer * (v_comp->>'days')::integer
           * coalesce(v_c.day_rate_snapshot, (v_comp->>'day_rate')::numeric, 0), 2
         ),
         income_lodging = round(
           (v_comp->>'people_count')::integer * (v_comp->>'nights')::integer
           * coalesce(v_c.night_rate_snapshot, (v_comp->>'night_rate')::numeric, 0), 2
         ),
         income_total = round(
           v_km * coalesce(v_c.km_rate_snapshot, (v_comp->>'km_rate')::numeric, 0)
           + (v_comp->>'people_count')::integer * (v_comp->>'days')::integer
             * coalesce(v_c.day_rate_snapshot, (v_comp->>'day_rate')::numeric, 0)
           + (v_comp->>'people_count')::integer * (v_comp->>'nights')::integer
             * coalesce(v_c.night_rate_snapshot, (v_comp->>'night_rate')::numeric, 0),
           2
         ),
         updated_at = now()
   where id = v_c.id;

  perform fin.trip_shares(v_c.trip_id);

  return jsonb_build_object(
    'circle_id', v_c.id,
    'trip_id', v_c.trip_id,
    'route_km', v_km,
    'drive_hours', v_dh,
    'route_source', v_src
  );
end
$$;

-- 6. Привилегии на новые функции ------------------------------------------------------------------
revoke all on function
  fin.guard_fixed_circle_work_delete(),
  fin.company_timezone(),
  fin.trip_crew(public.trips),
  fin.day_bounds_for(date, uuid[], uuid),
  fin.clock_ts(date, numeric, text),
  fin.format_local_iso(timestamptz, text),
  fin.circle_layout(date, numeric, numeric, uuid[], uuid),
  fin.circle_income(numeric, integer, integer, integer, numeric, numeric, numeric),
  fin.allocate_amount(numeric, numeric[]),
  fin.trip_effective_cost_rates(uuid, date),
  fin.trip_cost_plan(numeric, date, date, integer, numeric, numeric, numeric),
  fin.circle_default_work_ids(uuid),
  fin.circle_work_date(public.trips, public.service_orders),
  fin.default_haversine_circle_km(uuid),
  fin.circle_compute(uuid, uuid, uuid, uuid[], numeric, numeric, date, text),
  fin.trip_shares_for_rows(jsonb, jsonb),
  fin.trip_shares(uuid),
  fin.trip_stage(fin.trip_plan_state, public.trips, boolean, integer),
  fin.mask_terms_for_engineer(jsonb),
  fin.ensure_draft_circles(uuid),
  fin.trip_snapshot_payload(uuid),
  fin.sync_trip_draft_circles(uuid),
  fin.task_circles_json(uuid, boolean),
  fin.task_view_stage4(uuid)
from public, anon, authenticated;

revoke all on function
  public.fin_trip_view(uuid),
  public.fin_trip_plan_save(text, uuid, integer, jsonb),
  public.fin_circle_save(text, uuid, uuid, integer, jsonb),
  public.fin_trip_launch(text, uuid, integer, boolean),
  public.fin_circle_add_running(text, uuid, integer, uuid, jsonb),
  public.fin_circle_cancel(text, uuid, integer, text),
  public.fin_replan(text, uuid, integer, text, jsonb),
  public.fin_task_view(uuid)
from public, anon, authenticated;

grant execute on function
  public.fin_trip_view(uuid),
  public.fin_trip_plan_save(text, uuid, integer, jsonb),
  public.fin_circle_save(text, uuid, uuid, integer, jsonb),
  public.fin_trip_launch(text, uuid, integer, boolean),
  public.fin_circle_add_running(text, uuid, integer, uuid, jsonb),
  public.fin_circle_cancel(text, uuid, integer, text),
  public.fin_replan(text, uuid, integer, text, jsonb),
  public.fin_task_view(uuid)
to authenticated, service_role;

revoke all on function
  public.fin_stage5_circles_to_backfill(integer, boolean, uuid),
  public.fin_stage5_circle_route_apply(uuid, numeric, numeric, text)
from public, anon, authenticated;

grant execute on function
  public.fin_stage5_circles_to_backfill(integer, boolean, uuid),
  public.fin_stage5_circle_route_apply(uuid, numeric, numeric, text)
to service_role;

-- 7. Самопроверка этапа 5 ------------------------------------------------------------------------
do $check_stage5$
declare
  leftovers text;
begin
  select string_agg(c.relname, ', ' order by 1)
    into leftovers
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'fin' and c.relkind in ('r', 'p') and not c.relrowsecurity;
  if leftovers is not null then
    raise exception 'На таблицах fin не включён RLS: %', leftovers;
  end if;

  if has_schema_privilege('anon', 'fin', 'USAGE')
     or has_schema_privilege('authenticated', 'fin', 'USAGE') then
    raise exception 'У anon или authenticated есть USAGE на схему fin';
  end if;

  select string_agg(c.relname, ', ' order by 1)
    into leftovers
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'fin'
    and c.relkind in ('r', 'p')
    and (
      has_table_privilege('anon', c.oid, 'SELECT')
      or has_table_privilege('authenticated', c.oid, 'SELECT')
      or has_table_privilege('authenticated', c.oid, 'INSERT')
      or has_table_privilege('authenticated', c.oid, 'UPDATE')
      or has_table_privilege('authenticated', c.oid, 'DELETE')
    );
  if leftovers is not null then
    raise exception 'У anon или authenticated есть прямые привилегии на таблицы fin: %', leftovers;
  end if;
end
$check_stage5$;

notify pgrst, 'reload schema';
commit;
