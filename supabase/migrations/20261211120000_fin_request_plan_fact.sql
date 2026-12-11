-- Пункт 4 аудита: «План/факт» заявки по макету v17.
-- План считается по всем неотменённым заданиям, факт — по тем, где он уже есть
-- (закрытые задания — из зафиксированного результата, открытые — живые цифры).
-- Выезды показывают доли заданий этой заявки: пробег, приход, расход.
-- fin.request_totals не меняется: на неё опирается очередь перепроверки.
begin;

create function fin.request_plan_fact(p_job_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_keys text[] := array['labor_revenue', 'labor_cost', 'man_hours', 'materials_sale', 'materials_cost',
                         'transport_income', 'transport_cost', 'income', 'cost'];
  v_k text;
  v_plan jsonb := '{}'::jsonb;
  v_fact jsonb := '{}'::jsonb;
  v_tasks jsonb := '[]'::jsonb;
  v_trips jsonb := '[]'::jsonb;
  v_t record;
  v_tr record;
  v_row jsonb;
  v_econ jsonb;
  v_closed boolean;
  v_work boolean;
  v_trip boolean;
  v_known boolean;
  v_works integer;
  v_unfinished integer;
  v_work_pending boolean := false;
  v_trip_pending boolean := false;
  v_any_work boolean := false;
  v_any_trip boolean := false;
  v_plan_km numeric;
  v_plan_inc numeric;
  v_plan_cost numeric;
  v_fact_km numeric;
  v_fact_inc numeric;
  v_fact_cost numeric;
begin
  foreach v_k in array v_keys loop
    v_plan := v_plan || jsonb_build_object(v_k, 0);
    v_fact := v_fact || jsonb_build_object(v_k, 0);
  end loop;

  for v_t in
    select o.id, o.number, o.title, o.status, cl.result
    from public.service_orders o
    left join fin.task_closures cl on cl.task_id = o.id
    where o.job_id = p_job_id and o.status <> 'cancelled'
    order by o.number
  loop
    v_closed := v_t.result is not null and v_t.result ? 'plan';
    v_econ := case when v_closed then v_t.result else fin.task_economics(v_t.id) end;
    v_work := v_closed
      or exists(select 1 from fin.work_facts f where f.task_id = v_t.id)
      or exists(select 1 from fin.material_usage u where u.task_id = v_t.id);
    v_trip := exists(
      select 1 from fin.trip_circles c
      join fin.trip_settlements s on s.trip_id = c.trip_id
      join public.trips t on t.id = c.trip_id and t.deleted_at is null and t.status <> 'cancelled'
      where c.task_id = v_t.id and c.state <> 'cancelled'::fin.circle_state);
    v_known := v_work or v_trip;
    v_works := coalesce((v_econ->>'works')::integer, 0);
    v_unfinished := coalesce((v_econ->>'unfinished_works')::integer, 0);
    if not v_closed and v_works > 0 and (v_unfinished > 0 or not v_work) then
      v_work_pending := true;
    end if;
    v_any_work := v_any_work or v_work;
    foreach v_k in array v_keys loop
      v_plan := jsonb_set(v_plan, array[v_k], to_jsonb((v_plan->>v_k)::numeric + coalesce((v_econ->'plan'->>v_k)::numeric, 0)));
      if v_known then
        v_fact := jsonb_set(v_fact, array[v_k], to_jsonb((v_fact->>v_k)::numeric + coalesce((v_econ->'fact'->>v_k)::numeric, 0)));
      end if;
    end loop;
    v_tasks := v_tasks || jsonb_build_object(
      'task_id', v_t.id, 'number', v_t.number, 'title', coalesce(v_t.title, ''), 'status', v_t.status,
      'closed', v_closed, 'work_fact', v_work, 'trip_fact', v_trip,
      'plan', jsonb_build_object('man_hours', coalesce((v_econ->'plan'->>'man_hours')::numeric, 0),
        'income', coalesce((v_econ->'plan'->>'income')::numeric, 0), 'cost', coalesce((v_econ->'plan'->>'cost')::numeric, 0)),
      'fact', case when v_known then jsonb_build_object(
        'man_hours', case when v_work then coalesce((v_econ->'fact'->>'man_hours')::numeric, 0) end,
        'income', coalesce((v_econ->'fact'->>'income')::numeric, 0), 'cost', coalesce((v_econ->'fact'->>'cost')::numeric, 0)) end);
  end loop;

  for v_tr in
    select t.id, t.number, t.status, t.date_from, t.date_to,
           coalesce(nullif(t.vehicle_label, ''), nullif(v.name, ''), v.plate, '') as vehicle,
           round(greatest(0, coalesce(p.route_km_snapshot, nullif(t.route_plan->>'km', '')::numeric, 0)), 2) as route_km,
           s.trip_id is not null as accepted, s.fact_km
    from public.trips t
    left join public.vehicles v on v.id = t.vehicle_id
    left join fin.trip_plans p on p.trip_id = t.id
    left join fin.trip_settlements s on s.trip_id = t.id
    where t.deleted_at is null and t.status <> 'cancelled'
      and exists(
        select 1 from fin.trip_circles c
        join public.service_orders o on o.id = c.task_id and o.job_id = p_job_id and o.status <> 'cancelled'
        where c.trip_id = t.id and c.state <> 'cancelled'::fin.circle_state)
    order by t.date_from nulls last, t.number
  loop
    select round(coalesce(sum(v_tr.route_km * coalesce(c.share_km_pct, 0) / 100), 0), 2),
           coalesce(sum(c.income_total), 0), coalesce(sum(c.cost_total), 0)
      into v_plan_km, v_plan_inc, v_plan_cost
    from fin.trip_circles c
    join public.service_orders o on o.id = c.task_id and o.job_id = p_job_id and o.status <> 'cancelled'
    where c.trip_id = v_tr.id and c.state <> 'cancelled'::fin.circle_state;
    v_fact_km := null; v_fact_inc := null; v_fact_cost := null;
    if v_tr.accepted then
      v_any_trip := true;
      v_fact_km := 0; v_fact_inc := 0; v_fact_cost := 0;
      for v_row in select value from jsonb_array_elements(fin.trip_split(v_tr.id)) loop
        if exists(select 1 from public.service_orders o
                  where o.id = (v_row->>'task_id')::uuid and o.job_id = p_job_id and o.status <> 'cancelled') then
          v_fact_km := v_fact_km + coalesce(v_tr.fact_km, 0) * coalesce((v_row->>'share_km_pct')::numeric, 0) / 100;
          v_fact_inc := v_fact_inc + coalesce((v_row->>'fact_income')::numeric, 0);
          v_fact_cost := v_fact_cost + coalesce((v_row->>'cost_total')::numeric, 0);
        end if;
      end loop;
      v_fact_km := round(v_fact_km, 2);
    else
      v_trip_pending := true;
    end if;
    v_trips := v_trips || jsonb_build_object(
      'trip_id', v_tr.id, 'number', v_tr.number, 'status', v_tr.status, 'date_from', v_tr.date_from, 'date_to', v_tr.date_to,
      'vehicle', v_tr.vehicle, 'accepted', v_tr.accepted,
      'plan', jsonb_build_object('km', v_plan_km, 'income', v_plan_inc, 'cost', v_plan_cost),
      'fact', case when v_tr.accepted then jsonb_build_object('km', v_fact_km, 'income', v_fact_inc, 'cost', v_fact_cost) end);
  end loop;

  return jsonb_build_object(
    'plan', v_plan,
    'fact', case when v_any_work or v_any_trip then v_fact end,
    'plan_km', coalesce((select sum((r->'plan'->>'km')::numeric) from jsonb_array_elements(v_trips) r), 0),
    'fact_km', case when v_any_trip then (select sum((r->'fact'->>'km')::numeric) from jsonb_array_elements(v_trips) r
                                          where r->'fact' <> 'null'::jsonb) end,
    'work_fact', v_any_work,
    'trip_fact', v_any_trip,
    'work_pending', v_work_pending,
    'trip_pending', v_trip_pending,
    'tasks', v_tasks,
    'trips', v_trips);
end
$$;

create or replace function public.fin_request_view(p_job_id uuid)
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
  return jsonb_build_object('job_id', p_job_id) || fin.request_totals(p_job_id)
    || jsonb_build_object('plan_fact', fin.request_plan_fact(p_job_id));
end
$$;

revoke all on function fin.request_plan_fact(uuid) from public, anon, authenticated;
revoke all on function public.fin_request_view(uuid) from public, anon;
grant execute on function public.fin_request_view(uuid) to authenticated, service_role;

commit;
