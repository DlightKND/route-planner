-- Пункт 9 аудита: блок «02 Финансы» статистики графика (эталон v13).
-- fin_period_finance(from, to, engineers): итоги по выездам периода (дата начала
-- в периоде) и выбранной команде. Каждый выезд и каждое задание считаются один раз.
--   План: работы и запчасти — по плану заданий этих выездов, дорога — по кругам выездов.
--   Факт: работы и запчасти — по закрытым заданиям (зафиксированный результат),
--         дорога — по принятым выездам (деление выезда между заданиями).
-- Выручка = работы + дорога + запчасти; себестоимость — по тем же составляющим.
begin;

create function public.fin_period_finance(p_from date, p_to date, p_engineer_ids uuid[] default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_trip record;
  v_task record;
  v_row jsonb;
  v_econ jsonb;
  v_trips_total integer := 0;
  v_trips_accepted integer := 0;
  v_tasks_total integer := 0;
  v_tasks_closed integer := 0;
  p_work numeric := 0; p_road numeric := 0; p_parts numeric := 0;
  p_labor numeric := 0; p_travel numeric := 0; p_parts_cost numeric := 0;
  f_work numeric := 0; f_road numeric := 0; f_parts numeric := 0;
  f_labor numeric := 0; f_travel numeric := 0; f_parts_cost numeric := 0;
  v_trip_ids uuid[] := '{}';
begin
  if p_from is null or p_to is null or p_to < p_from then
    perform fin.raise_error('invalid_period', 'Укажите период.', 'period', 'P0001');
  end if;
  if p_to - p_from > 400 then
    perform fin.raise_error('invalid_period', 'Период не длиннее года.', 'period', 'P0001');
  end if;

  for v_trip in
    select t.id, s.trip_id is not null as accepted
    from public.trips t
    left join fin.trip_settlements s on s.trip_id = t.id
    where t.deleted_at is null and t.status <> 'cancelled'
      and t.date_from between p_from and p_to
      and (p_engineer_ids is null or cardinality(p_engineer_ids) = 0
           or coalesce(t.engineer_ids, '{}') && p_engineer_ids or t.lead_engineer = any(p_engineer_ids))
  loop
    v_trips_total := v_trips_total + 1;
    v_trip_ids := v_trip_ids || v_trip.id;
    select p_road + coalesce(sum(c.income_total), 0), p_travel + coalesce(sum(c.cost_total), 0)
      into p_road, p_travel
    from fin.trip_circles c
    join public.service_orders o on o.id = c.task_id and o.status <> 'cancelled'
    where c.trip_id = v_trip.id and c.state <> 'cancelled'::fin.circle_state;
    if v_trip.accepted then
      v_trips_accepted := v_trips_accepted + 1;
      for v_row in select value from jsonb_array_elements(fin.trip_split(v_trip.id)) loop
        f_road := f_road + coalesce((v_row->>'fact_income')::numeric, 0);
        f_travel := f_travel + coalesce((v_row->>'cost_total')::numeric, 0);
      end loop;
    end if;
  end loop;

  for v_task in
    select distinct o.id, cl.result
    from fin.trip_circles c
    join public.service_orders o on o.id = c.task_id and o.status <> 'cancelled'
    left join fin.task_closures cl on cl.task_id = o.id
    where c.trip_id = any(v_trip_ids) and c.state <> 'cancelled'::fin.circle_state
  loop
    v_tasks_total := v_tasks_total + 1;
    v_econ := case when v_task.result is not null and v_task.result ? 'plan' then v_task.result else fin.task_economics(v_task.id) end;
    p_work := p_work + coalesce((v_econ->'plan'->>'labor_revenue')::numeric, 0);
    p_labor := p_labor + coalesce((v_econ->'plan'->>'labor_cost')::numeric, 0);
    p_parts := p_parts + coalesce((v_econ->'plan'->>'materials_sale')::numeric, 0);
    p_parts_cost := p_parts_cost + coalesce((v_econ->'plan'->>'materials_cost')::numeric, 0);
    if v_task.result is not null and v_task.result ? 'fact' then
      v_tasks_closed := v_tasks_closed + 1;
      f_work := f_work + coalesce((v_task.result->'fact'->>'labor_revenue')::numeric, 0);
      f_labor := f_labor + coalesce((v_task.result->'fact'->>'labor_cost')::numeric, 0);
      f_parts := f_parts + coalesce((v_task.result->'fact'->>'materials_sale')::numeric, 0);
      f_parts_cost := f_parts_cost + coalesce((v_task.result->'fact'->>'materials_cost')::numeric, 0);
    end if;
  end loop;

  return jsonb_build_object(
    'from', p_from, 'to', p_to,
    'trips_total', v_trips_total, 'trips_accepted', v_trips_accepted,
    'tasks_total', v_tasks_total, 'tasks_closed', v_tasks_closed,
    'plan', fin.period_totals(p_work, p_road, p_parts, p_labor, p_travel, p_parts_cost),
    'fact', case when v_trips_accepted > 0 or v_tasks_closed > 0
      then fin.period_totals(f_work, f_road, f_parts, f_labor, f_travel, f_parts_cost) end,
    'complete', v_trips_total > 0 and v_trips_accepted = v_trips_total and v_tasks_closed = v_tasks_total);
end
$$;

-- Итоги одной стороны (план или факт): составляющие, выручка, себестоимость, прибыль, маржа.
create function fin.period_totals(p_work numeric, p_road numeric, p_parts numeric, p_labor numeric, p_travel numeric, p_parts_cost numeric)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'work', round(p_work, 2), 'road', round(p_road, 2), 'parts', round(p_parts, 2),
    'labor', round(p_labor, 2), 'travel_cost', round(p_travel, 2), 'parts_cost', round(p_parts_cost, 2),
    'revenue', round(p_work + p_road + p_parts, 2),
    'cost', round(p_labor + p_travel + p_parts_cost, 2),
    'profit', round(p_work + p_road + p_parts - p_labor - p_travel - p_parts_cost, 2),
    'margin', case when p_work + p_road + p_parts > 0
      then round((p_work + p_road + p_parts - p_labor - p_travel - p_parts_cost) / (p_work + p_road + p_parts) * 100, 1) end);
$$;

revoke all on function fin.period_totals(numeric, numeric, numeric, numeric, numeric, numeric) from public, anon, authenticated;
revoke all on function public.fin_period_finance(date, date, uuid[]) from public, anon;
grant execute on function public.fin_period_finance(date, date, uuid[]) to authenticated, service_role;

commit;
