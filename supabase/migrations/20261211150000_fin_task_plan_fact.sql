-- Пункт 5 аудита: «План/факт» задания по макету v17.
-- fin.task_plan_fact(task): работы (норма, трудозатраты, приход, себестоимость
-- план/факт), доли задания в выездах (пробег, приход и себестоимость по статьям)
-- и итоги по километрам. fin_task_economics_view отдаёт её в поле plan_fact.
-- fin.trip_split дополнена разбивкой ручной правки прихода по статьям
-- (новые ключи, прежние не меняются).
begin;

create or replace function fin.trip_split(p_trip_id uuid)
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
      'income_delta_km', v_d_km[v_i],
      'income_delta_per_diem', v_d_pd[v_i],
      'income_delta_lodging', v_d_lg[v_i],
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

create function fin.task_plan_fact(p_task_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_works jsonb := '[]'::jsonb;
  v_trips jsonb := '[]'::jsonb;
  v_w record;
  v_m record;
  v_f record;
  v_c record;
  v_row jsonb;
  v_plan jsonb;
  v_terms jsonb;
  v_money jsonb;
  v_mat_sale numeric;
  v_mat_cost numeric;
  v_f_hours numeric;
  v_f_rev numeric;
  v_f_cost numeric;
  v_f_mat_sale numeric;
  v_f_mat_cost numeric;
  v_has_fact boolean;
  v_people jsonb;
  v_split jsonb;
  v_any_trip_fact boolean := false;
  v_unaccepted integer := 0;
  v_no_fact integer := 0;
begin
  for v_w in select * from fin.task_works where task_id = p_task_id order by position, created_at, id loop
    v_plan := fin.work_plan(v_w.id);
    v_terms := v_plan->'terms';
    v_mat_sale := 0; v_mat_cost := 0;
    for v_m in select * from fin.task_materials where work_id = v_w.id loop
      v_mat_sale := v_mat_sale + round(v_m.qty_plan * fin.material_unit_sale(v_m.sale_price, v_m.unit_cost,
        coalesce((v_terms->>'warranty')::boolean, false), coalesce((v_terms->>'materials_at_cost')::boolean, false)), 2);
      v_mat_cost := v_mat_cost + round(v_m.qty_plan * v_m.unit_cost, 2);
    end loop;
    v_f_hours := 0; v_f_rev := 0; v_f_cost := 0; v_f_mat_sale := 0; v_f_mat_cost := 0;
    v_has_fact := false;
    for v_f in select id from fin.work_facts where work_id = v_w.id loop
      v_has_fact := true;
      v_money := fin.work_fact_money(v_f.id);
      v_f_hours := v_f_hours + (v_money->>'man_hours')::numeric;
      v_f_rev := v_f_rev + (v_money->>'revenue')::numeric;
      v_f_cost := v_f_cost + (v_money->>'cost')::numeric;
    end loop;
    for v_f in select id from fin.material_usage where work_id = v_w.id loop
      v_has_fact := true;
      v_money := fin.material_money(v_f.id);
      v_f_mat_sale := v_f_mat_sale + (v_money->>'sale')::numeric;
      v_f_mat_cost := v_f_mat_cost + (v_money->>'cost')::numeric;
    end loop;
    if not v_has_fact then
      v_no_fact := v_no_fact + 1;
    end if;
    select coalesce(jsonb_agg(distinct coalesce(p.full_name, 'Сотрудник')), '[]'::jsonb) into v_people
    from fin.work_facts f join fin.work_fact_hours h on h.work_fact_id = f.id
    left join public.profiles p on p.id = h.profile_id
    where f.work_id = v_w.id;
    v_works := v_works || jsonb_build_object(
      'work_id', v_w.id, 'title', v_w.title, 'status', v_w.status::text, 'catalog_id', v_w.catalog_id,
      'norm_hours', v_w.norm_hours,
      'team', coalesce((select jsonb_agg(t->>'full_name') from jsonb_array_elements(v_plan->'team') t), '[]'::jsonb),
      'fact_people', v_people,
      'plan', jsonb_build_object(
        'man_hours', round(coalesce((v_plan->>'plan_man_hours')::numeric, 0), 3),
        'labor_revenue', round(coalesce((v_plan->>'plan_revenue')::numeric, 0), 2),
        'labor_cost', round(coalesce((v_plan->>'plan_cost')::numeric, 0), 2),
        'materials_sale', v_mat_sale, 'materials_cost', v_mat_cost,
        'income', round(coalesce((v_plan->>'plan_revenue')::numeric, 0) + v_mat_sale, 2),
        'cost', round(coalesce((v_plan->>'plan_cost')::numeric, 0) + v_mat_cost, 2)),
      'fact', case when v_has_fact then jsonb_build_object(
        'man_hours', round(v_f_hours, 3), 'labor_revenue', round(v_f_rev, 2), 'labor_cost', round(v_f_cost, 2),
        'materials_sale', round(v_f_mat_sale, 2), 'materials_cost', round(v_f_mat_cost, 2),
        'income', round(v_f_rev + v_f_mat_sale, 2), 'cost', round(v_f_cost + v_f_mat_cost, 2)) end);
  end loop;

  for v_c in
    select c.*, t.number as trip_number, t.status as trip_status, t.date_from, t.date_to,
           round(greatest(0, coalesce(p.route_km_snapshot, nullif(t.route_plan->>'km', '')::numeric, 0)), 2) as trip_route_km,
           s.trip_id is not null as accepted, s.fact_km as trip_fact_km
    from fin.trip_circles c
    join public.trips t on t.id = c.trip_id and t.deleted_at is null and t.status <> 'cancelled'
    left join fin.trip_plans p on p.trip_id = t.id
    left join fin.trip_settlements s on s.trip_id = t.id
    where c.task_id = p_task_id and c.state <> 'cancelled'::fin.circle_state
    order by t.date_from nulls last, t.number, c.ordinal
  loop
    v_split := null;
    if v_c.accepted then
      v_any_trip_fact := true;
      select value into v_split from jsonb_array_elements(fin.trip_split(v_c.trip_id))
      where (value->>'task_id')::uuid = p_task_id limit 1;
    else
      v_unaccepted := v_unaccepted + 1;
    end if;
    v_trips := v_trips || jsonb_build_object(
      'trip_id', v_c.trip_id, 'number', v_c.trip_number, 'status', v_c.trip_status,
      'date_from', v_c.date_from, 'date_to', v_c.date_to, 'accepted', v_c.accepted,
      'circle_km', v_c.route_km,
      'plan', jsonb_build_object(
        'km', round(v_c.trip_route_km * coalesce(v_c.share_km_pct, 0) / 100, 2),
        'income', coalesce(v_c.income_total, 0), 'cost', coalesce(v_c.cost_total, 0),
        'income_parts', jsonb_build_object('km', coalesce(v_c.income_km, 0), 'per_diem', coalesce(v_c.income_per_diem, 0), 'lodging', coalesce(v_c.income_lodging, 0)),
        'cost_parts', jsonb_build_object('km', coalesce(v_c.cost_km, 0), 'per_diem', coalesce(v_c.cost_per_diem, 0), 'lodging', coalesce(v_c.cost_lodging, 0))),
      'fact', case when v_split is not null then jsonb_build_object(
        'km', round(coalesce(v_c.trip_fact_km, 0) * coalesce((v_split->>'share_km_pct')::numeric, 0) / 100, 2),
        'income', (v_split->>'fact_income')::numeric, 'cost', (v_split->>'cost_total')::numeric,
        'income_parts', jsonb_build_object(
          'km', round(coalesce(v_c.income_km, 0) + coalesce((v_split->>'income_delta_km')::numeric, 0), 2),
          'per_diem', round(coalesce(v_c.income_per_diem, 0) + coalesce((v_split->>'income_delta_per_diem')::numeric, 0), 2),
          'lodging', round(coalesce(v_c.income_lodging, 0) + coalesce((v_split->>'income_delta_lodging')::numeric, 0), 2)),
        'cost_parts', jsonb_build_object('km', (v_split->>'cost_km')::numeric, 'per_diem', (v_split->>'cost_per_diem')::numeric,
          'lodging', (v_split->>'cost_lodging')::numeric)) end);
  end loop;

  return jsonb_build_object(
    'works', v_works,
    'trips', v_trips,
    'plan_km', coalesce((select sum((r->'plan'->>'km')::numeric) from jsonb_array_elements(v_trips) r), 0),
    'fact_km', case when v_any_trip_fact then (select sum((r->'fact'->>'km')::numeric) from jsonb_array_elements(v_trips) r
                                               where r->'fact' <> 'null'::jsonb) end,
    'circle_km', coalesce((select sum((r->>'circle_km')::numeric) from jsonb_array_elements(v_trips) r), 0),
    'unaccepted_trips', v_unaccepted,
    'works_without_fact', v_no_fact);
end
$$;

create or replace function public.fin_task_economics_view(p_task_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_closure fin.task_closures;
  v_task public.service_orders;
begin
  select * into v_task from public.service_orders where id = p_task_id;
  if not found then
    perform fin.raise_error('not_found', 'Задание не найдено.', 'task_id', 'P0002');
  end if;
  select * into v_closure from fin.task_closures where task_id = p_task_id;
  return jsonb_build_object(
    'task_id', p_task_id,
    'number', v_task.number,
    'status', v_task.status,
    'closed', v_closure.task_id is not null,
    'closed_at', v_closure.closed_at,
    'reason', v_closure.reason,
    'economics', coalesce(v_closure.result, fin.task_economics(p_task_id)),
    'live', v_closure.task_id is null,
    'plan_fact', fin.task_plan_fact(p_task_id)
  );
end
$$;

revoke all on function fin.task_plan_fact(uuid) from public, anon, authenticated;
revoke all on function fin.trip_split(uuid) from public, anon, authenticated;
revoke all on function public.fin_task_economics_view(uuid) from public, anon;
grant execute on function public.fin_task_economics_view(uuid) to authenticated, service_role;

commit;
