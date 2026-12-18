-- Preserve role checks and grants. Both totals and their sources use the same
-- snapshot, deduplication, carry adjustment and accepted transport splits.
begin;
CREATE OR REPLACE FUNCTION public.fin_period_finance(p_from date, p_to date, p_engineer_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  task_rows jsonb[] := '{}'; trip_rows jsonb[] := '{}';
  splits jsonb; parts jsonb;
begin
  if p_from is null or p_to is null or p_to < p_from then
    perform fin.raise_error('invalid_period', 'Укажите период.', 'period', 'P0001');
  end if;
  if p_to - p_from > 400 then
    perform fin.raise_error('invalid_period', 'Период не длиннее года.', 'period', 'P0001');
  end if;

  for v_trip in
    select t.id,t.number,t.status,t.date_from,t.vehicle_label, s.trip_id is not null as accepted
    from public.trips t
    left join fin.trip_settlements s on s.trip_id = t.id
    where t.deleted_at is null and t.status <> 'cancelled'
      and t.date_from between p_from and p_to
      and (p_engineer_ids is null or cardinality(p_engineer_ids) = 0
           or coalesce(t.engineer_ids, '{}') && p_engineer_ids or t.lead_engineer = any(p_engineer_ids))
  loop
    v_trips_total := v_trips_total + 1;
    v_trip_ids := v_trip_ids || v_trip.id;
    splits:=case when v_trip.accepted then fin.trip_split(v_trip.id) else '[]'::jsonb end;
    -- A cancelled order never adds to the plan. Preserve every accepted
    -- share in the fact, even if the order was later cancelled.
    select p_road + coalesce(sum(c.income_total) filter(where o.status<>'cancelled'), 0),
      p_travel + coalesce(sum(c.cost_total) filter(where o.status<>'cancelled'), 0),
      coalesce(jsonb_agg(jsonb_build_object(
        'task_id',o.id,'number',o.number,'job_id',o.job_id,
        'plan',case when o.status<>'cancelled' then jsonb_build_object(
          'income',coalesce(c.income_total,0),'cost',coalesce(c.cost_total,0))
          else jsonb_build_object('income',0,'cost',0) end,
        'fact',case when s.item is not null then jsonb_build_object(
          'income',s.item->'fact_income','cost',s.item->'cost_total') end)
        order by c.ordinal,c.created_at,c.id),'[]'::jsonb)
      into p_road,p_travel,parts
    from fin.trip_circles c
    join public.service_orders o on o.id = c.task_id
    left join lateral (select z.value as item from jsonb_array_elements(splits) z
                       where z.value->>'task_id'=o.id::text limit 1) s on true
    where c.trip_id = v_trip.id and c.state <> 'cancelled'::fin.circle_state
      and (o.status<>'cancelled' or s.item is not null);
    trip_rows:=array_append(trip_rows,jsonb_build_object(
      'id',v_trip.id,'number',v_trip.number,'status',v_trip.status,'date',v_trip.date_from,
      'title',v_trip.vehicle_label,'accepted',v_trip.accepted,'parts',parts));
    if v_trip.accepted then
      v_trips_accepted := v_trips_accepted + 1;
      for v_row in select value from jsonb_array_elements(splits) loop
        f_road := f_road + coalesce((v_row->>'fact_income')::numeric, 0);
        f_travel := f_travel + coalesce((v_row->>'cost_total')::numeric, 0);
      end loop;
    end if;
  end loop;

  for v_task in
    select distinct o.id,o.number,o.title,o.job_id,o.work_mode,cl.result
    from fin.trip_circles c
    join public.service_orders o on o.id = c.task_id and o.status <> 'cancelled'
    left join fin.task_closures cl on cl.task_id = o.id
    where c.trip_id = any(v_trip_ids) and c.state <> 'cancelled'::fin.circle_state
  loop
    v_tasks_total := v_tasks_total + 1;
    v_econ := case when v_task.result is not null and v_task.result ? 'plan' then v_task.result else fin.task_economics(v_task.id) end;
    v_econ := jsonb_set(v_econ, '{plan}', fin.carry_net(v_task.id, v_econ->'plan'));
    task_rows:=array_append(task_rows,jsonb_build_object(
      'id',v_task.id,'number',v_task.number,'title',v_task.title,'job_id',v_task.job_id,
      'closed',v_task.result is not null and v_task.result ? 'fact',
      'can_accept',v_task.result is null and coalesce((v_econ->>'works')::integer,0)>0 and
        (v_task.work_mode='depot' or exists(
          select 1 from fin.trip_circles c join fin.trip_settlements s on s.trip_id=c.trip_id
          join public.trips t on t.id=c.trip_id and t.deleted_at is null and t.status<>'cancelled'
          where c.task_id=v_task.id and c.state<>'cancelled'::fin.circle_state)),
      'plan',jsonb_build_object('work',v_econ#>'{plan,labor_revenue}','labor',v_econ#>'{plan,labor_cost}',
        'parts',v_econ#>'{plan,materials_sale}','parts_cost',v_econ#>'{plan,materials_cost}'),
      'fact',case when v_task.result is not null and v_task.result ? 'fact' then
        jsonb_build_object('work',v_task.result#>'{fact,labor_revenue}','labor',v_task.result#>'{fact,labor_cost}',
        'parts',v_task.result#>'{fact,materials_sale}','parts_cost',v_task.result#>'{fact,materials_cost}') end));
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
    'trips',to_jsonb(trip_rows),'tasks',to_jsonb(task_rows),
    'trips_total', v_trips_total, 'trips_accepted', v_trips_accepted,
    'tasks_total', v_tasks_total, 'tasks_closed', v_tasks_closed,
    'plan', fin.period_totals(p_work, p_road, p_parts, p_labor, p_travel, p_parts_cost),
    'fact', case when v_trips_accepted > 0 or v_tasks_closed > 0
      then fin.period_totals(f_work, f_road, f_parts, f_labor, f_travel, f_parts_cost) end,
    'complete', v_trips_total > 0 and v_trips_accepted = v_trips_total and v_tasks_closed = v_tasks_total);
end
$function$;

do $patch$
declare
  body text;
  marker text;
begin
  body:=pg_get_functiondef('fin.request_plan_fact(uuid)'::regprocedure);
  marker:=$m$'closed', v_closed, 'work_fact', v_work, 'trip_fact', v_trip,$m$;
  if strpos(body,marker)=0 then raise exception 'Unexpected request plan contract'; end if;
  execute replace(body,marker,marker||$m$
      'can_accept',not v_closed and v_works>0 and (v_trip or exists(
        select 1 from public.service_orders u where u.id=v_t.id and u.work_mode='depot')),$m$);

  -- Project only physical quantities for access-filtered orders and trips.
  body:=pg_get_functiondef('public.fin_flow_overview(text,uuid)'::regprocedure);
  marker:=$m$return summary||jsonb_build_object('id',p_id$m$;
  if strpos(body,marker)=0 then raise exception 'Unexpected overview contract'; end if;
  execute replace(body,marker,$m$
 if fin.actor_role()='engineer' and p_kind in ('order','job') then
   summary:=summary||jsonb_build_object('progress',coalesce((
    select jsonb_agg(jsonb_build_object(
     'id',o.id,'number',o.number,'title',o.title,'closed',cl.task_id is not null,
     'works',(select coalesce(jsonb_agg(jsonb_build_object('title',w->>'title',
       'plan',w#>'{plan,man_hours}','fact',w#>'{fact,man_hours}')),'[]'::jsonb)
       from jsonb_array_elements(x.p->'works') w),
     'trips',(select coalesce(jsonb_agg(jsonb_build_object('id',t->>'trip_id','number',t->'number',
       'plan',t#>'{plan,km}','fact',t#>'{fact,km}','accepted',t->'accepted')),'[]'::jsonb)
       from jsonb_array_elements(x.p->'trips') t where (t->>'trip_id')::uuid=any(trips)))
     order by o.number,o.id)
    from public.service_orders o left join fin.task_closures cl on cl.task_id=o.id
    cross join lateral (select coalesce(cl.result->'plan_fact',fin.task_plan_fact(o.id)) p offset 0) x
    where o.id=any(ids) and o.status<>'cancelled'),'[]'::jsonb));
 end if;
 $m$||marker);
end $patch$;
notify pgrst, 'reload schema';
commit;
