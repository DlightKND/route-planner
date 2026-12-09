-- Этап 7: факт задания, закрытие, итоги заявки.
--
-- Источник часов факта — принятый выезд (fin.task_presence) или депо (без лимита).
-- По каждому источнику менеджер раскладывает часы людей по работам задания
-- (fin.work_facts + fin.work_fact_hours), отмечает материалы (fin.material_usage)
-- и завершённость работ. Закрытие задания (fin.task_closures) фиксирует снимок итогов;
-- итоги заявки считаются только по закрытым заданиям.

begin;

-- 1. Таблицы -----------------------------------------------------------------------------------
create table fin.work_facts (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.service_orders(id) on delete cascade,
  work_id uuid not null,
  trip_id uuid references public.trips(id) on delete restrict,
  revenue_override numeric(14,2) check (revenue_override is null or revenue_override >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  foreign key (work_id, task_id) references fin.task_works(id, task_id) on delete cascade,
  unique nulls not distinct (work_id, trip_id)
);
create index fin_work_facts_task_idx on fin.work_facts(task_id, trip_id);

create table fin.work_fact_hours (
  work_fact_id uuid not null references fin.work_facts(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete restrict,
  hours numeric(10,3) not null check (hours > 0),
  primary key (work_fact_id, profile_id)
);

create table fin.material_usage (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.service_orders(id) on delete cascade,
  material_id uuid not null references fin.task_materials(id) on delete cascade,
  work_id uuid not null,
  trip_id uuid references public.trips(id) on delete restrict,
  qty numeric(12,3) not null check (qty > 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  foreign key (work_id, task_id) references fin.task_works(id, task_id) on delete cascade,
  unique nulls not distinct (material_id, trip_id)
);
create index fin_material_usage_task_idx on fin.material_usage(task_id, trip_id);

create table fin.task_closures (
  task_id uuid primary key references public.service_orders(id) on delete cascade,
  closed_at timestamptz not null default now(),
  closed_by uuid references public.profiles(id) on delete set null,
  reason text,
  result jsonb not null default '{}'::jsonb
);

alter table fin.work_facts enable row level security;
alter table fin.work_fact_hours enable row level security;
alter table fin.material_usage enable row level security;
alter table fin.task_closures enable row level security;
revoke all on fin.work_facts, fin.work_fact_hours, fin.material_usage, fin.task_closures from public, anon, authenticated;
grant select on fin.work_facts, fin.work_fact_hours, fin.material_usage, fin.task_closures to service_role;

-- 2. Источники часов задания --------------------------------------------------------------------

-- Принятые выезды задания (источники с лимитом) и депо (без лимита).
create function fin.task_sources(p_task_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_task public.service_orders;
  v_out jsonb := '[]'::jsonb;
  v_r record;
begin
  select * into v_task from public.service_orders where id = p_task_id;
  for v_r in
    select c.trip_id, t.date_from, t.date_to, t.number as trip_number, s.accepted_at,
           (s.trip_id is not null) as accepted,
           coalesce(p_task_id = any(s.zero_tasks_confirmed), false) as zero_confirmed
    from fin.trip_circles c
    join public.trips t on t.id = c.trip_id and t.deleted_at is null and t.status <> 'cancelled'
    left join fin.trip_settlements s on s.trip_id = c.trip_id
    where c.task_id = p_task_id and c.state <> 'cancelled'::fin.circle_state
    order by coalesce(t.date_from, current_date), c.trip_id
  loop
    v_out := v_out || jsonb_build_object(
      'kind', 'trip', 'trip_id', v_r.trip_id, 'trip_number', v_r.trip_number,
      'date_from', v_r.date_from, 'date_to', v_r.date_to,
      'accepted', v_r.accepted, 'accepted_at', v_r.accepted_at, 'zero_confirmed', v_r.zero_confirmed);
  end loop;
  if coalesce(v_task.work_mode = 'depot', false) or exists(select 1 from fin.work_facts f where f.task_id = p_task_id and f.trip_id is null) then
    v_out := v_out || jsonb_build_object('kind', 'depot', 'trip_id', null, 'accepted', true);
  end if;
  return v_out;
end
$$;

-- Лимиты по людям для источника: доступно (присутствие), распределено, остаток.
create function fin.person_limits(p_task_id uuid, p_trip_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with present as (
    select p.profile_id, p.hours from fin.task_presence p
    where p_trip_id is not null and p.task_id = p_task_id and p.trip_id = p_trip_id
  ), used as (
    select h.profile_id, sum(h.hours) as hours
    from fin.work_facts f join fin.work_fact_hours h on h.work_fact_id = f.id
    where f.task_id = p_task_id and f.trip_id is not distinct from p_trip_id
    group by h.profile_id
  ), people as (
    select profile_id from present union select profile_id from used
    union select x from unnest(case when p_trip_id is null then fin.task_participants(p_task_id) else '{}'::uuid[] end) x
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'profile_id', pe.profile_id,
    'full_name', coalesce(pr.full_name, 'Сотрудник'),
    'available', case when p_trip_id is null then null else round(coalesce(pp.hours, 0), 3) end,
    'distributed', round(coalesce(u.hours, 0), 3),
    'remainder', case when p_trip_id is null then null else round(coalesce(pp.hours, 0) - coalesce(u.hours, 0), 3) end
  ) order by coalesce(pr.full_name, ''), pe.profile_id), '[]'::jsonb)
  from people pe
  left join present pp on pp.profile_id = pe.profile_id
  left join used u on u.profile_id = pe.profile_id
  left join public.profiles pr on pr.id = pe.profile_id
$$;

-- Черновик «Разложить по нормам»: часы человека делятся между его работами пропорционально нормам.
-- Работы человека — где он в бригаде; если ни в одной — все незавершённые работы задания.
create function fin.distribute_by_norms(p_task_id uuid, p_trip_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_person jsonb;
  v_pid uuid;
  v_avail numeric;
  v_ids uuid[];
  v_weights numeric[];
  v_parts numeric[];
  v_out jsonb := '[]'::jsonb;
  v_i integer;
  v_sum numeric;
begin
  if p_trip_id is null then
    return '[]'::jsonb;
  end if;
  for v_person in select value from jsonb_array_elements(fin.person_limits(p_task_id, p_trip_id)) loop
    v_pid := (v_person->>'profile_id')::uuid;
    v_avail := coalesce((v_person->>'available')::numeric, 0);
    if v_avail <= 0 then
      continue;
    end if;
    select array_agg(w.id order by w.position, w.created_at, w.id), array_agg(w.norm_hours order by w.position, w.created_at, w.id)
      into v_ids, v_weights
    from fin.task_works w
    where w.task_id = p_task_id
      and exists(select 1 from fin.task_work_crew c where c.work_id = w.id and c.profile_id = v_pid);
    if v_ids is null then
      select array_agg(w.id order by w.position, w.created_at, w.id), array_agg(w.norm_hours order by w.position, w.created_at, w.id)
        into v_ids, v_weights
      from fin.task_works w where w.task_id = p_task_id and w.status = 'planned'::fin.work_status;
    end if;
    if v_ids is null then
      select array_agg(w.id order by w.position, w.created_at, w.id), array_agg(w.norm_hours order by w.position, w.created_at, w.id)
        into v_ids, v_weights
      from fin.task_works w where w.task_id = p_task_id;
    end if;
    if v_ids is null then
      continue;
    end if;
    -- Делим до тысячных: остаток округления уходит в наибольшую долю.
    select sum(x) into v_sum from unnest(v_weights) x;
    v_parts := array(select round(v_avail * x / nullif(v_sum, 0), 3) from unnest(v_weights) x);
    v_parts[1] := round(v_parts[1] + (v_avail - (select sum(x) from unnest(v_parts) x)), 3);
    for v_i in 1..cardinality(v_ids) loop
      if v_parts[v_i] > 0 then
        v_out := v_out || jsonb_build_object('work_id', v_ids[v_i], 'profile_id', v_pid, 'hours', v_parts[v_i]);
      end if;
    end loop;
  end loop;
  return v_out;
end
$$;

-- 3. Деньги факта -------------------------------------------------------------------------------
create function fin.work_fact_money(p_fact_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_f fin.work_facts;
  v_hours numeric;
  v_terms jsonb;
  v_rate numeric;
  v_cost numeric;
  v_revenue numeric;
begin
  select * into v_f from fin.work_facts where id = p_fact_id;
  if not found then
    return jsonb_build_object('man_hours', 0, 'revenue', 0, 'cost', 0);
  end if;
  select coalesce(sum(h.hours), 0) into v_hours from fin.work_fact_hours h where h.work_fact_id = p_fact_id;
  v_terms := fin.resolve_terms('work'::fin.terms_scope_kind, v_f.work_id);
  v_rate := round(coalesce((v_terms->>'effective_work_rate')::numeric, 0), 2);
  v_cost := round(coalesce((fin.current_cost_rates()).labor_cost, 0), 2);
  v_revenue := coalesce(v_f.revenue_override, round(v_hours * v_rate, 2));
  return jsonb_build_object(
    'man_hours', round(v_hours, 3),
    'rate', v_rate,
    'revenue', round(v_revenue, 2),
    'revenue_override', v_f.revenue_override,
    'cost', round(v_hours * v_cost, 2),
    'warranty', coalesce((v_terms->>'warranty')::boolean, false)
  );
end
$$;

create function fin.material_money(p_usage_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_u fin.material_usage;
  v_m fin.task_materials;
  v_terms jsonb;
  v_unit_sale numeric;
begin
  select * into v_u from fin.material_usage where id = p_usage_id;
  if not found then
    return jsonb_build_object('sale', 0, 'cost', 0);
  end if;
  select * into v_m from fin.task_materials where id = v_u.material_id;
  v_terms := fin.resolve_terms('work'::fin.terms_scope_kind, v_u.work_id);
  v_unit_sale := fin.material_unit_sale(v_m.sale_price, v_m.unit_cost,
    coalesce((v_terms->>'warranty')::boolean, false), coalesce((v_terms->>'materials_at_cost')::boolean, false));
  return jsonb_build_object(
    'qty', v_u.qty,
    'unit_sale', v_unit_sale,
    'sale', round(v_u.qty * v_unit_sale, 2),
    'cost', round(v_u.qty * v_m.unit_cost, 2),
    'warranty', coalesce((v_terms->>'warranty')::boolean, false)
  );
end
$$;

-- 4. Экономика задания -------------------------------------------------------------------------
create function fin.task_economics(p_task_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_plan_lab_rev numeric := 0;
  v_plan_lab_cost numeric := 0;
  v_plan_hours numeric := 0;
  v_plan_mat_sale numeric := 0;
  v_plan_mat_cost numeric := 0;
  v_plan_tr_inc numeric := 0;
  v_plan_tr_cost numeric := 0;
  v_fact_lab_rev numeric := 0;
  v_fact_lab_cost numeric := 0;
  v_fact_hours numeric := 0;
  v_fact_mat_sale numeric := 0;
  v_fact_mat_cost numeric := 0;
  v_fact_tr_inc numeric := 0;
  v_fact_tr_cost numeric := 0;
  v_presence numeric := 0;
  v_unfinished integer := 0;
  v_works integer := 0;
  v_w record;
  v_m record;
  v_plan jsonb;
  v_money jsonb;
  v_row jsonb;
  v_t record;
  v_terms jsonb;
begin
  for v_w in select * from fin.task_works where task_id = p_task_id loop
    v_works := v_works + 1;
    if v_w.status <> 'done'::fin.work_status then
      v_unfinished := v_unfinished + 1;
    end if;
    v_plan := fin.work_plan(v_w.id);
    v_plan_lab_rev := v_plan_lab_rev + coalesce((v_plan->>'plan_revenue')::numeric, 0);
    v_plan_lab_cost := v_plan_lab_cost + coalesce((v_plan->>'plan_cost')::numeric, 0);
    v_plan_hours := v_plan_hours + coalesce((v_plan->>'plan_man_hours')::numeric, 0);
    v_terms := v_plan->'terms';
    for v_m in select * from fin.task_materials where work_id = v_w.id loop
      v_plan_mat_sale := v_plan_mat_sale + round(v_m.qty_plan * fin.material_unit_sale(v_m.sale_price, v_m.unit_cost,
        coalesce((v_terms->>'warranty')::boolean, false), coalesce((v_terms->>'materials_at_cost')::boolean, false)), 2);
      v_plan_mat_cost := v_plan_mat_cost + round(v_m.qty_plan * v_m.unit_cost, 2);
    end loop;
  end loop;

  for v_t in select f.id from fin.work_facts f where f.task_id = p_task_id loop
    v_money := fin.work_fact_money(v_t.id);
    v_fact_lab_rev := v_fact_lab_rev + (v_money->>'revenue')::numeric;
    v_fact_lab_cost := v_fact_lab_cost + (v_money->>'cost')::numeric;
    v_fact_hours := v_fact_hours + (v_money->>'man_hours')::numeric;
  end loop;
  for v_t in select u.id from fin.material_usage u where u.task_id = p_task_id loop
    v_money := fin.material_money(v_t.id);
    v_fact_mat_sale := v_fact_mat_sale + (v_money->>'sale')::numeric;
    v_fact_mat_cost := v_fact_mat_cost + (v_money->>'cost')::numeric;
  end loop;

  select coalesce(sum(c.income_total), 0), coalesce(sum(c.cost_total), 0) into v_plan_tr_inc, v_plan_tr_cost
  from fin.trip_circles c
  join public.trips t on t.id = c.trip_id and t.deleted_at is null and t.status <> 'cancelled'
  where c.task_id = p_task_id and c.state <> 'cancelled'::fin.circle_state;

  for v_t in
    select distinct c.trip_id from fin.trip_circles c join fin.trip_settlements s on s.trip_id = c.trip_id
    where c.task_id = p_task_id and c.state <> 'cancelled'::fin.circle_state
  loop
    for v_row in select value from jsonb_array_elements(fin.trip_split(v_t.trip_id)) loop
      if (v_row->>'task_id')::uuid = p_task_id then
        v_fact_tr_inc := v_fact_tr_inc + (v_row->>'fact_income')::numeric;
        v_fact_tr_cost := v_fact_tr_cost + (v_row->>'cost_total')::numeric;
      end if;
    end loop;
  end loop;

  select coalesce(sum(hours), 0) into v_presence from fin.task_presence where task_id = p_task_id;

  return jsonb_build_object(
    'plan', jsonb_build_object(
      'labor_revenue', round(v_plan_lab_rev, 2), 'labor_cost', round(v_plan_lab_cost, 2), 'man_hours', round(v_plan_hours, 3),
      'materials_sale', round(v_plan_mat_sale, 2), 'materials_cost', round(v_plan_mat_cost, 2),
      'transport_income', round(v_plan_tr_inc, 2), 'transport_cost', round(v_plan_tr_cost, 2),
      'income', round(v_plan_lab_rev + v_plan_mat_sale + v_plan_tr_inc, 2),
      'cost', round(v_plan_lab_cost + v_plan_mat_cost + v_plan_tr_cost, 2)),
    'fact', jsonb_build_object(
      'labor_revenue', round(v_fact_lab_rev, 2), 'labor_cost', round(v_fact_lab_cost, 2), 'man_hours', round(v_fact_hours, 3),
      'materials_sale', round(v_fact_mat_sale, 2), 'materials_cost', round(v_fact_mat_cost, 2),
      'transport_income', round(v_fact_tr_inc, 2), 'transport_cost', round(v_fact_tr_cost, 2),
      'income', round(v_fact_lab_rev + v_fact_mat_sale + v_fact_tr_inc, 2),
      'cost', round(v_fact_lab_cost + v_fact_mat_cost + v_fact_tr_cost, 2)),
    'hours', jsonb_build_object(
      'presence', round(v_presence, 3),
      'distributed', round(v_fact_hours, 3),
      'remainder', round(greatest(0, v_presence - coalesce((
        select sum(h.hours) from fin.work_facts f join fin.work_fact_hours h on h.work_fact_id = f.id
        where f.task_id = p_task_id and f.trip_id is not null), 0)), 3)),
    'works', v_works,
    'unfinished_works', v_unfinished
  );
end
$$;

-- Итоги заявки: только закрытые задания.
create function fin.request_totals(p_job_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with tasks as (
    select o.id, o.number, o.title, o.status, cl.result, cl.closed_at, cl.reason
    from public.service_orders o
    left join fin.task_closures cl on cl.task_id = o.id
    where o.job_id = p_job_id and o.status <> 'cancelled'
  )
  select jsonb_build_object(
    'tasks_total', (select count(*) from tasks),
    'tasks_closed', (select count(*) from tasks where result is not null),
    'plan', jsonb_build_object(
      'income', coalesce((select sum((result->'plan'->>'income')::numeric) from tasks where result is not null), 0),
      'cost', coalesce((select sum((result->'plan'->>'cost')::numeric) from tasks where result is not null), 0)),
    'fact', jsonb_build_object(
      'income', coalesce((select sum((result->'fact'->>'income')::numeric) from tasks where result is not null), 0),
      'cost', coalesce((select sum((result->'fact'->>'cost')::numeric) from tasks where result is not null), 0),
      'labor_revenue', coalesce((select sum((result->'fact'->>'labor_revenue')::numeric) from tasks where result is not null), 0),
      'materials_sale', coalesce((select sum((result->'fact'->>'materials_sale')::numeric) from tasks where result is not null), 0),
      'transport_income', coalesce((select sum((result->'fact'->>'transport_income')::numeric) from tasks where result is not null), 0)),
    'tasks', coalesce((select jsonb_agg(jsonb_build_object(
      'task_id', id, 'number', number, 'title', coalesce(title, ''), 'status', status,
      'closed', result is not null, 'closed_at', closed_at, 'reason', reason,
      'plan_income', (result->'plan'->>'income')::numeric, 'fact_income', (result->'fact'->>'income')::numeric,
      'plan_cost', (result->'plan'->>'cost')::numeric, 'fact_cost', (result->'fact'->>'cost')::numeric
    ) order by number) from tasks), '[]'::jsonb)
  )
$$;

-- 5. RPC: экран «Приёмка факта» -----------------------------------------------------------------
create function public.fin_task_fact_view(p_task_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin', 'engineer']);
  v_hide_money boolean := (fin.actor_role() = 'engineer');
  v_task public.service_orders;
  v_sources jsonb;
  v_src jsonb;
  v_out_sources jsonb := '[]'::jsonb;
  v_works jsonb;
  v_econ jsonb;
  v_closure fin.task_closures;
  v_unaccepted integer := 0;
  v_remainder numeric := 0;
  v_trip uuid;
begin
  select * into v_task from public.service_orders where id = p_task_id;
  if not found then
    perform fin.raise_error('not_found', 'Задание не найдено.', 'task_id', 'P0002');
  end if;
  if v_hide_money and not (v_uid = any(fin.task_participants(p_task_id))) then
    perform fin.raise_error('forbidden', 'У вас нет доступа к этому заданию.', 'task_id', '42501');
  end if;
  v_sources := fin.task_sources(p_task_id);
  for v_src in select value from jsonb_array_elements(v_sources) loop
    v_trip := nullif(v_src->>'trip_id', '')::uuid;
    if not (v_src->>'accepted')::boolean then
      v_unaccepted := v_unaccepted + 1;
      v_out_sources := v_out_sources || v_src;
      continue;
    end if;
    v_out_sources := v_out_sources || (v_src || jsonb_build_object(
      'people', fin.person_limits(p_task_id, v_trip),
      'facts', coalesce((
        select jsonb_agg(jsonb_build_object(
          'work_id', f.work_id,
          'revenue_override', case when v_hide_money then null else f.revenue_override end,
          'hours', coalesce((select jsonb_object_agg(h.profile_id, h.hours) from fin.work_fact_hours h where h.work_fact_id = f.id), '{}'::jsonb),
          'money', case when v_hide_money then null else fin.work_fact_money(f.id) end))
        from fin.work_facts f where f.task_id = p_task_id and f.trip_id is not distinct from v_trip), '[]'::jsonb),
      'materials', coalesce((
        select jsonb_agg(jsonb_build_object('material_id', u.material_id, 'work_id', u.work_id, 'qty', u.qty,
          'money', case when v_hide_money then null else fin.material_money(u.id) end))
        from fin.material_usage u where u.task_id = p_task_id and u.trip_id is not distinct from v_trip), '[]'::jsonb),
      'suggestion', fin.distribute_by_norms(p_task_id, v_trip)
    ));
    if v_trip is not null then
      select v_remainder + coalesce(sum(greatest(0, (p->>'remainder')::numeric)), 0) into v_remainder
      from jsonb_array_elements(fin.person_limits(p_task_id, v_trip)) p;
    end if;
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', w.id, 'title', w.title, 'status', w.status::text, 'norm_hours', w.norm_hours, 'labor_hours', w.labor_hours,
    'crew', coalesce((select jsonb_agg(c.profile_id) from fin.task_work_crew c where c.work_id = w.id), '[]'::jsonb),
    'warranty', coalesce((fin.resolve_terms('work'::fin.terms_scope_kind, w.id)->>'warranty')::boolean, false),
    'materials', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'unit', m.unit, 'qty_plan', m.qty_plan) order by m.created_at, m.id)
      from fin.task_materials m where m.work_id = w.id), '[]'::jsonb)
  ) order by w.position, w.created_at, w.id), '[]'::jsonb)
  into v_works
  from fin.task_works w where w.task_id = p_task_id;

  select * into v_closure from fin.task_closures where task_id = p_task_id;
  v_econ := fin.task_economics(p_task_id);

  return jsonb_build_object(
    'task_id', p_task_id,
    'number', v_task.number,
    'status', v_task.status,
    'is_depot', coalesce(v_task.work_mode = 'depot', false),
    'editable', not v_hide_money and v_closure.task_id is null and coalesce(dlight_private.responsibility_manager('order', p_task_id), false),
    'hide_money', v_hide_money,
    'sources', v_out_sources,
    'works', v_works,
    'unaccepted_trips', v_unaccepted,
    'remainder_hours', round(v_remainder, 3),
    'unfinished_works', (v_econ->>'unfinished_works')::integer,
    'closed', v_closure.task_id is not null,
    'closure', case when v_closure.task_id is null then null else jsonb_build_object(
      'closed_at', v_closure.closed_at, 'closed_by', v_closure.closed_by, 'reason', v_closure.reason) end,
    'economics', case when v_hide_money then jsonb_build_object('hours', v_econ->'hours') else v_econ end
  );
end
$$;

-- 6. RPC: сохранить факт источника --------------------------------------------------------------
-- p_works: [{work_id, hours:{profile_id: hours}, revenue_override, done}]
-- p_materials: [{material_id, qty, work_id?}]
create function public.fin_work_fact_save(
  p_operation_id text,
  p_task_id uuid,
  p_trip_id uuid,
  p_works jsonb,
  p_materials jsonb default '[]'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('task_id', p_task_id, 'trip_id', p_trip_id, 'works', p_works, 'materials', coalesce(p_materials, '[]'::jsonb));
  v_replay jsonb;
  v_task public.service_orders;
  v_item jsonb;
  v_h record;
  v_fact_id uuid;
  v_mat fin.task_materials;
  v_work_id uuid;
  v_over record;
  v_result jsonb;
begin
  v_replay := fin.op_replay(p_operation_id, 'fin_work_fact_save', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;
  select * into v_task from public.service_orders where id = p_task_id for update;
  if not found then
    perform fin.raise_error('not_found', 'Задание не найдено.', 'task_id', 'P0002');
  end if;
  if not coalesce(dlight_private.responsibility_manager('order', p_task_id), false) then
    perform fin.raise_error('forbidden', 'Факт принимает менеджер задания.', 'task_id', '42501');
  end if;
  if exists(select 1 from fin.task_closures where task_id = p_task_id) then
    perform fin.raise_error('task_closed', 'Задание закрыто — переоткройте его, чтобы изменить факт.', 'task_id', '55000');
  end if;
  if p_trip_id is not null and not exists(
    select 1 from fin.trip_circles c join fin.trip_settlements s on s.trip_id = c.trip_id
    where c.trip_id = p_trip_id and c.task_id = p_task_id and c.state <> 'cancelled'::fin.circle_state) then
    perform fin.raise_error('trip_not_accepted', 'Выезд ещё не принят — часы появятся после приёмки.', 'trip_id', '55000');
  end if;
  if jsonb_typeof(coalesce(p_works, '[]'::jsonb)) <> 'array' or jsonb_typeof(coalesce(p_materials, '[]'::jsonb)) <> 'array' then
    perform fin.raise_error('invalid_payload', 'Некорректный факт.', 'works', '22023');
  end if;

  delete from fin.work_facts where task_id = p_task_id and trip_id is not distinct from p_trip_id;
  delete from fin.material_usage where task_id = p_task_id and trip_id is not distinct from p_trip_id;

  for v_item in select value from jsonb_array_elements(coalesce(p_works, '[]'::jsonb)) loop
    v_work_id := nullif(v_item->>'work_id', '')::uuid;
    if v_work_id is null or not exists(select 1 from fin.task_works w where w.id = v_work_id and w.task_id = p_task_id) then
      perform fin.raise_error('work_not_in_task', 'Работа не относится к заданию.', 'works', '22023');
    end if;
    if v_item ? 'done' then
      update fin.task_works
         set status = case when (v_item->>'done')::boolean then 'done'::fin.work_status else 'planned'::fin.work_status end,
             done_at = case when (v_item->>'done')::boolean then coalesce(done_at, now()) else null end,
             done_by = case when (v_item->>'done')::boolean then coalesce(done_by, v_uid) else null end,
             updated_at = now(), updated_by = v_uid
       where id = v_work_id
         and status is distinct from case when (v_item->>'done')::boolean then 'done'::fin.work_status else 'planned'::fin.work_status end;
    end if;
    if not exists(select 1 from jsonb_each_text(coalesce(v_item->'hours', '{}'::jsonb)) e where nullif(e.value, '')::numeric > 0)
       and nullif(v_item->>'revenue_override', '') is null then
      continue;
    end if;
    if nullif(v_item->>'revenue_override', '')::numeric < 0 then
      perform fin.raise_error('invalid_revenue', 'Приход не может быть отрицательным.', 'revenue_override', '22023');
    end if;
    insert into fin.work_facts(task_id, work_id, trip_id, revenue_override, updated_by)
    values (p_task_id, v_work_id, p_trip_id, round(nullif(v_item->>'revenue_override', '')::numeric, 2), v_uid)
    returning id into v_fact_id;
    for v_h in select key, value from jsonb_each_text(coalesce(v_item->'hours', '{}'::jsonb)) loop
      if nullif(v_h.value, '')::numeric is null or v_h.value::numeric < 0 then
        perform fin.raise_error('invalid_hours', 'Часы не могут быть отрицательными.', 'hours', '22023');
      end if;
      if round(v_h.value::numeric, 3) > 0 then
        if not exists(select 1 from public.profiles where id = v_h.key::uuid) then
          perform fin.raise_error('invalid_person', 'Неизвестный исполнитель.', 'hours', '22023');
        end if;
        insert into fin.work_fact_hours(work_fact_id, profile_id, hours) values (v_fact_id, v_h.key::uuid, round(v_h.value::numeric, 3));
      end if;
    end loop;
  end loop;

  -- Лимит по исполнителю: не больше часов присутствия на этом выезде.
  if p_trip_id is not null then
    select pe->>'full_name' as name, (pe->>'remainder')::numeric as rem into v_over
    from jsonb_array_elements(fin.person_limits(p_task_id, p_trip_id)) pe
    where (pe->>'remainder')::numeric < -0.001
    limit 1;
    if found then
      perform fin.raise_error('person_limit',
        format('%s: распределено больше, чем присутствовал на выезде, на %s ч.', v_over.name, round(-v_over.rem, 2)),
        'hours', '22023');
    end if;
  end if;

  for v_item in select value from jsonb_array_elements(coalesce(p_materials, '[]'::jsonb)) loop
    select * into v_mat from fin.task_materials where id = nullif(v_item->>'material_id', '')::uuid and task_id = p_task_id;
    if not found then
      perform fin.raise_error('material_not_in_task', 'Материал не из сметы задания.', 'materials', '22023');
    end if;
    if nullif(v_item->>'qty', '')::numeric is null or (v_item->>'qty')::numeric < 0 then
      perform fin.raise_error('invalid_qty', 'Количество не может быть отрицательным.', 'materials', '22023');
    end if;
    v_work_id := coalesce(nullif(v_item->>'work_id', '')::uuid, v_mat.work_id);
    if not exists(select 1 from fin.task_works w where w.id = v_work_id and w.task_id = p_task_id) then
      perform fin.raise_error('work_not_in_task', 'Работа материала не относится к заданию.', 'materials', '22023');
    end if;
    if round((v_item->>'qty')::numeric, 3) > 0 then
      insert into fin.material_usage(task_id, material_id, work_id, trip_id, qty, updated_by)
      values (p_task_id, v_mat.id, v_work_id, p_trip_id, round((v_item->>'qty')::numeric, 3), v_uid);
    end if;
  end loop;

  v_result := jsonb_build_object('task_id', p_task_id, 'trip_id', p_trip_id, 'people', fin.person_limits(p_task_id, p_trip_id));
  perform fin.log_audit('task', p_task_id, 'work_fact_save', '', null, v_payload);
  return fin.op_record(p_operation_id, 'fin_work_fact_save', v_payload, v_result);
end
$$;

-- 7. RPC: закрыть и переоткрыть задание --------------------------------------------------------
create function public.fin_task_close(p_operation_id text, p_task_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('task_id', p_task_id, 'reason', p_reason);
  v_replay jsonb;
  v_task public.service_orders;
  v_view jsonb;
  v_econ jsonb;
  v_remainder numeric;
  v_unfinished integer;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_result jsonb;
begin
  v_replay := fin.op_replay(p_operation_id, 'fin_task_close', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;
  select * into v_task from public.service_orders where id = p_task_id for update;
  if not found then
    perform fin.raise_error('not_found', 'Задание не найдено.', 'task_id', 'P0002');
  end if;
  if not coalesce(dlight_private.responsibility_manager('order', p_task_id), false) then
    perform fin.raise_error('forbidden', 'Закрывает менеджер задания.', 'task_id', '42501');
  end if;
  if exists(select 1 from fin.task_closures where task_id = p_task_id) then
    perform fin.raise_error('task_closed', 'Задание уже закрыто.', 'task_id', '55000');
  end if;
  if v_task.status = 'cancelled' then
    perform fin.raise_error('task_cancelled', 'Отменённое задание не закрывается.', 'task_id', '55000');
  end if;
  v_view := public.fin_task_fact_view(p_task_id);
  if (v_view->>'unaccepted_trips')::integer > 0 then
    perform fin.raise_error('trips_not_accepted',
      format('Не принято выездов с этим заданием: %s. Сначала примите их в сверке.', v_view->>'unaccepted_trips'), 'task_id', '55000');
  end if;
  v_remainder := (v_view->>'remainder_hours')::numeric;
  v_unfinished := (v_view->>'unfinished_works')::integer;
  if (v_remainder > 0.001 or v_unfinished > 0) and v_reason is null then
    perform fin.raise_error('reason_required',
      concat_ws(' ',
        case when v_remainder > 0.001 then format('Не распределено %s ч присутствия.', round(v_remainder, 2)) end,
        case when v_unfinished > 0 then format('Не завершено работ: %s.', v_unfinished) end,
        'Укажите причину закрытия.'),
      'reason', '22023');
  end if;
  v_econ := fin.task_economics(p_task_id);
  insert into fin.task_closures(task_id, closed_by, reason, result)
  values (p_task_id, v_uid, v_reason, v_econ || jsonb_build_object('remainder_hours', v_remainder, 'unfinished_works', v_unfinished));

  if v_task.status <> 'completed' then
    insert into public.service_order_history(order_id, actor_id, reason, snapshot)
    values (p_task_id, v_uid, 'Статус: ' || v_task.status || ' → completed · закрытие задания' || coalesce(' · ' || v_reason, ''),
      dlight_private.order_snapshot(p_task_id));
    perform set_config('dlight.fin_task_close', '1', true);
    update public.service_orders set status = 'completed', revision = revision + 1, updated_at = now() where id = p_task_id;
  end if;

  v_result := jsonb_build_object('task_id', p_task_id, 'closed', true, 'result', v_econ);
  perform fin.log_audit('task', p_task_id, 'task_close', coalesce(v_reason, ''), null, v_result);
  return fin.op_record(p_operation_id, 'fin_task_close', v_payload, v_result);
end
$$;

create function public.fin_task_reopen(p_operation_id text, p_task_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('task_id', p_task_id, 'reason', p_reason);
  v_replay jsonb;
  v_task public.service_orders;
  v_closure fin.task_closures;
  v_result jsonb;
begin
  v_replay := fin.op_replay(p_operation_id, 'fin_task_reopen', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;
  if length(btrim(coalesce(p_reason, ''))) = 0 then
    perform fin.raise_error('reason_required', 'Укажите причину переоткрытия.', 'reason', '22023');
  end if;
  select * into v_task from public.service_orders where id = p_task_id for update;
  if not found then
    perform fin.raise_error('not_found', 'Задание не найдено.', 'task_id', 'P0002');
  end if;
  if not coalesce(dlight_private.responsibility_manager('order', p_task_id), false) then
    perform fin.raise_error('forbidden', 'Переоткрывает менеджер задания.', 'task_id', '42501');
  end if;
  select * into v_closure from fin.task_closures where task_id = p_task_id for update;
  if not found then
    perform fin.raise_error('task_not_closed', 'Задание не закрыто.', 'task_id', '55000');
  end if;
  delete from fin.task_closures where task_id = p_task_id;
  if v_task.status = 'completed' then
    insert into public.service_order_history(order_id, actor_id, reason, snapshot)
    values (p_task_id, v_uid, 'Статус: completed → review · переоткрытие · ' || btrim(p_reason), dlight_private.order_snapshot(p_task_id));
    update public.service_orders set status = 'review', revision = revision + 1, updated_at = now() where id = p_task_id;
  end if;
  v_result := jsonb_build_object('task_id', p_task_id, 'closed', false);
  perform fin.log_audit('task', p_task_id, 'task_reopen', btrim(p_reason), jsonb_build_object('closure', to_jsonb(v_closure)), v_result);
  return fin.op_record(p_operation_id, 'fin_task_reopen', v_payload, v_result);
end
$$;

-- 8. RPC: экономика задания и итоги заявки -------------------------------------------------------
create function public.fin_task_economics_view(p_task_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_closure fin.task_closures;
begin
  if not exists(select 1 from public.service_orders where id = p_task_id) then
    perform fin.raise_error('not_found', 'Задание не найдено.', 'task_id', 'P0002');
  end if;
  select * into v_closure from fin.task_closures where task_id = p_task_id;
  return jsonb_build_object(
    'task_id', p_task_id,
    'closed', v_closure.task_id is not null,
    'closed_at', v_closure.closed_at,
    'reason', v_closure.reason,
    'economics', coalesce(v_closure.result, fin.task_economics(p_task_id)),
    'live', v_closure.task_id is null
  );
end
$$;

create function public.fin_request_view(p_job_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
begin
  if not exists(select 1 from public.jobs where id = p_job_id and deleted_at is null) then
    perform fin.raise_error('not_found', 'Заявка не найдена.', 'job_id', 'P0002');
  end if;
  return jsonb_build_object('job_id', p_job_id) || fin.request_totals(p_job_id);
end
$$;

-- 9. Завершение задания — только через закрытие ------------------------------------------------
create or replace function dlight_private.order_transition(p_id uuid, p_expected integer, p_status text, p_reason text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.service_orders;
  allowed text[];
  request_id uuid;
  request_state public.job_status;
begin
  if not dlight_private.order_access(p_id) then
    raise exception 'Нет доступа к заданию';
  end if;
  if p_status = 'completed' then
    raise exception 'Задание закрывается в «Приёмке факта»: кнопка «Закрыть задание».';
  end if;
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
    when 'draft' then array['assigned', 'cancelled']
    when 'assigned' then array['draft', 'in_progress', 'cancelled']
    when 'in_progress' then array['paused', 'review', 'completed']
    when 'paused' then array['in_progress', 'review', 'cancelled']
    when 'review' then array['in_progress', 'completed']
    else '{}'
  end;
  if not (p_status = any(allowed)) then
    raise exception 'Недопустимый переход статуса задания';
  end if;
  if not dlight_private.responsibility_manager('order', p_id)
    and not ((o.status in ('assigned', 'paused') and p_status = 'in_progress')
      or (o.status = 'in_progress' and p_status in ('paused', 'review')))
  then
    raise exception 'Этот переход выполняет диспетчер';
  end if;
  if p_status = 'in_progress' and o.job_id is not null and request_state = 'open' then
    raise exception 'Сначала подготовь заявку: переведи её в «Запланирована» или «В работе»';
  end if;
  if p_status = 'in_progress' and o.job_id is not null and request_state in ('done', 'cancelled') then
    raise exception 'Завершённая или отменённая заявка не может перейти в работу';
  end if;
  if o.owner_id = auth.uid() and o.curator_id is distinct from auth.uid() and length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'Владелец указывает причину вмешательства';
  end if;
  if p_status in ('paused', 'cancelled') and length(trim(coalesce(p_reason, ''))) = 0 then
    raise exception 'Укажи причину';
  end if;
  if p_status in ('assigned', 'in_progress')
    and (o.lead_engineer is null or cardinality(o.engineer_ids) = 0 or o.date_from is null or o.date_to is null
      or not exists(select 1 from fin.task_works where task_id = p_id))
  then
    raise exception 'Укажи команду, ответственного, период и состав работ';
  end if;
  if p_status = 'review' and not exists(select 1 from fin.task_works where task_id = p_id) then
    raise exception 'Сначала уточни состав работ';
  end if;
  if p_status = 'cancelled' and exists(
    select 1 from public.trips t
    where t.deleted_at is null and t.status not in ('done', 'cancelled')
      and (t.service_order_id = p_id or exists(
        select 1 from public.trip_service_orders l where l.trip_id = t.id and l.order_id = p_id
      ))
  ) then
    raise exception 'Сначала заверши или отмени связанные выезды';
  end if;

  insert into public.service_order_history(order_id, actor_id, reason, snapshot)
  values (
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
$$;

-- 10. Привилегии --------------------------------------------------------------------------------
revoke all on function
  fin.task_sources(uuid),
  fin.person_limits(uuid, uuid),
  fin.distribute_by_norms(uuid, uuid),
  fin.work_fact_money(uuid),
  fin.material_money(uuid),
  fin.task_economics(uuid),
  fin.request_totals(uuid)
from public, anon, authenticated;

revoke all on function
  public.fin_task_fact_view(uuid),
  public.fin_work_fact_save(text, uuid, uuid, jsonb, jsonb),
  public.fin_task_close(text, uuid, text),
  public.fin_task_reopen(text, uuid, text),
  public.fin_task_economics_view(uuid),
  public.fin_request_view(uuid)
from public, anon, authenticated;

grant execute on function
  public.fin_task_fact_view(uuid),
  public.fin_work_fact_save(text, uuid, uuid, jsonb, jsonb),
  public.fin_task_close(text, uuid, text),
  public.fin_task_reopen(text, uuid, text),
  public.fin_task_economics_view(uuid),
  public.fin_request_view(uuid)
to authenticated, service_role;

commit;
