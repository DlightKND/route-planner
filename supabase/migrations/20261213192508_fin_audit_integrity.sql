-- Audit of stages 5–7. Keep the original migrations and existing RPC grants.
-- Fail if a function was edited independently. Never silently skip a correction.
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

-- route_km is billed for the round trip. Layout adds drive_hours on BOTH sides.
create function fin.round_trip_legs(legs jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(legs) = 'array' then coalesce(
    jsonb_array_length(legs) = 2
    and legs->0->>'a' = legs->1->>'b' and legs->0->>'b' = legs->1->>'a'
    and legs->0->>'a' <> legs->0->>'b'
    and (legs->0->>'h')::numeric > 0 and (legs->1->>'h')::numeric > 0
    and (legs->0->>'km')::numeric > 0 and (legs->1->>'km')::numeric > 0, false)
    else false end
$$;
revoke all on function fin.round_trip_legs(jsonb) from public, anon, authenticated;

alter table fin.trip_circles
  add column router_km numeric(10,2) check (router_km >= 0),
  add column route_needs_review boolean not null default true;

-- Do not overwrite the routing suggestion when editing the billable amount.
create function fin.keep_router_km() returns trigger language plpgsql set search_path = '' as $$
declare legs jsonb;
begin
  if tg_op = 'UPDATE' and (new.route_source, new.route_km, new.drive_hours)
      is not distinct from (old.route_source, old.route_km, old.drive_hours) then
    return new;
  end if;
  if new.route_source = 'manual' then
    new.route_needs_review := new.router_km is null or (tg_op = 'UPDATE' and old.route_needs_review);
  elsif new.route_source = 'router' then
    select coalesce(p.route_legs_snapshot, t.route_plan->'legs') into legs
      from public.trips t join fin.trip_plans p on p.trip_id = t.id where t.id = new.trip_id;
    new.router_km := case when fin.round_trip_legs(legs)
      then round((legs->0->>'km')::numeric + (legs->1->>'km')::numeric, 2) end;
    new.route_needs_review := new.router_km is null or abs(new.route_km - new.router_km) > 0.02;
  else
    new.router_km := new.route_km;
    new.route_needs_review := new.route_source <> 'ors' or new.route_km <= 0;
  end if;
  return new;
end $$;
revoke all on function fin.keep_router_km() from public, anon, authenticated;
create trigger keep_router_km before insert or update of route_km, route_source, drive_hours
  on fin.trip_circles for each row execute function fin.keep_router_km();

select pg_temp.fin_patch(fn, ' / 60.0', ' / 120.0', n)
from (values ('fin.circle_compute',1), ('fin.ensure_draft_circles',2), ('fin.add_running_circle',1),
  ('public.fin_circle_save',1), ('public.fin_circle_add_running',1), ('public.fin_replan',1),
  ('public.fin_stage5_circle_route_apply',1)) as f(fn,n);
select pg_temp.fin_patch('fin.ensure_draft_circles',
  $a$and nullif(v_trip.route_plan->>'km', '')::numeric > 0 then$a$,
  $b$and fin.round_trip_legs(v_trip.route_plan->'legs')
       and nullif(v_trip.route_plan->>'km', '')::numeric > 0 then$b$);
select pg_temp.fin_patch('fin.ensure_draft_circles', $a$v_trip.route_plan->>'drive_h'$a$,
  $b$v_trip.route_plan->'legs'->0->>'h'$b$);
select pg_temp.fin_patch('public.fin_trip_view',
  $a$v_router_km_sum + (v_comp->>'route_km')::numeric$a$, 'v_router_km_sum + v_circle.router_km');
select pg_temp.fin_patch('public.fin_trip_view',
  'v_router_km_sum + v_circle.route_km', 'v_router_km_sum + v_circle.router_km');
select pg_temp.fin_patch('public.fin_trip_view', $a$'revision', v_circle.revision,$a$,
  $b$'revision', v_circle.revision,
        'router_km', v_circle.router_km,
        'route_needs_review', v_circle.route_needs_review,$b$, 2);
select pg_temp.fin_patch('public.fin_trip_view', $a$'router_km_sum', v_router_km_sum,$a$,
  $b$'router_km_sum', v_router_km_sum,
    'plan_margin', case when not v_hide_money then round(v_inc_total - (v_plan_cost->>'total')::numeric, 2) end,$b$);

-- Service routing is a plan change. Lock the plan before the circle and preserve both snapshots.
select pg_temp.fin_patch('public.fin_stage5_circles_to_backfill',
  $a$and (coalesce(p_include_all, false) or c.route_source = 'haversine')$a$,
  $b$and (coalesce(p_include_all, false) or c.route_needs_review)
      and c.route_source <> 'manual' and t.status <> 'cancelled'
      and not exists (select 1 from fin.trip_settlements s where s.trip_id = t.id)
      and not exists (select 1 from fin.trip_circles x join fin.task_closures k on k.task_id = x.task_id
                      where x.trip_id = t.id and x.state <> 'cancelled')$b$);
select pg_temp.fin_patch('public.fin_stage5_circle_route_apply',
  'select * into v_c from fin.trip_circles where id = p_circle_id for update;',
  $b$perform 1 from public.trips t join fin.trip_plans p on p.trip_id = t.id
    where t.id = (select trip_id from fin.trip_circles where id = p_circle_id)
      and t.deleted_at is null and t.status <> 'cancelled' for update of t,p;
  if not found then
    perform fin.raise_error('invalid_trip', 'Недоступный выезд.', 'circle_id', '55000');
  end if;
  select * into v_c from fin.trip_circles where id = p_circle_id for update;$b$);
select pg_temp.fin_patch('public.fin_stage5_circle_route_apply', 'select coalesce(array_agg(cw.work_id',
  $b$if v_c.state = 'cancelled' or v_c.route_source = 'manual'
     or exists(select 1 from fin.trip_settlements where trip_id = v_c.trip_id)
     or exists(select 1 from fin.trip_circles x join fin.task_closures k on k.task_id = x.task_id
               where x.trip_id = v_c.trip_id and x.state <> 'cancelled') then
    perform fin.raise_error('protected_plan', 'Круг недоступен для автоматического пересчёта.', 'circle_id', '55000');
  end if;
  if v_src not in ('router','ors','haversine') or p_route_km is null or p_route_km < 0 or p_drive_hours < 0 then
    perform fin.raise_error('invalid_route', 'Проверьте данные маршрута.', 'route_km', '22023');
  end if;
  insert into fin.plan_history(trip_id, plan_version, kind, reason, snapshot, created_by)
    select trip_id, plan_version, 'replan', 'До уточнения маршрута', fin.trip_snapshot_payload(trip_id), auth.uid()
    from fin.trip_plans where trip_id = v_c.trip_id;
  select coalesce(array_agg(cw.work_id$b$);
select pg_temp.fin_patch('public.fin_stage5_circle_route_apply', 'set route_km =',
  'set revision = revision + 1, route_km =');
select pg_temp.fin_patch('public.fin_stage5_circle_route_apply', 'perform fin.trip_shares(v_c.trip_id);',
  $b$update fin.trip_plans set revision = revision + 1, plan_version = plan_version + 1, updated_at = now()
    where trip_id = v_c.trip_id;
  update fin.trip_circles c set plan_version = p.plan_version
    from fin.trip_plans p where p.trip_id = v_c.trip_id and c.trip_id = p.trip_id and c.state <> 'cancelled';
  perform fin.trip_shares(v_c.trip_id);
  insert into fin.plan_history(trip_id, plan_version, kind, reason, snapshot, created_by)
    select trip_id, plan_version, 'replan', 'Уточнён маршрут', fin.trip_snapshot_payload(trip_id), auth.uid()
    from fin.trip_plans where trip_id = v_c.trip_id;$b$);

-- Allocate money and distance with the unrounded weights. Percentages are display data.
select pg_temp.fin_patch('fin.trip_split', 'v_ids uuid[];', 'v_ids uuid[]; v_km_pct numeric[]; v_dur_pct numeric[];');
select pg_temp.fin_patch('fin.trip_split', 'into v_ids, v_km_w, v_dur_w, v_inc',
  $b$, array_agg(c.route_km order by c.ordinal, c.created_at, c.id),
      array_agg(c.duration_hours order by c.ordinal, c.created_at, c.id)
    into v_ids, v_km_pct, v_dur_pct, v_inc, v_km_w, v_dur_w$b$);
select pg_temp.fin_patch('fin.trip_split', 'v_d_km :=',
  'if (select sum(x) from unnest(v_km_w) x) = 0 then v_km_w := v_dur_w; end if;
  v_d_km :=');
select pg_temp.fin_patch('fin.trip_split', 'v_km_w[v_i]', 'v_km_pct[v_i]');
select pg_temp.fin_patch('fin.trip_split', 'v_dur_w[v_i]', 'v_dur_pct[v_i]');

create function fin.distance_share(p_trip uuid, p_task uuid, p_km numeric)
returns numeric language sql stable set search_path = '' as $$
  with weights as (
    select array_agg(task_id order by ordinal,created_at,id) ids,
           array_agg(case when total > 0 then route_km else duration_hours end order by ordinal,created_at,id) w
    from (select c.*,sum(route_km) over () total from fin.trip_circles c
          where c.trip_id = p_trip and c.state <> 'cancelled') circles
  )
  select (fin.allocate_amount(coalesce(p_km,0),w))[array_position(ids,p_task)] from weights
$$;
revoke all on function fin.distance_share(uuid,uuid,numeric) from public, anon, authenticated;
select pg_temp.fin_patch('fin.task_plan_fact', 'round(v_c.trip_route_km * coalesce(v_c.share_km_pct, 0) / 100, 2)',
  'fin.distance_share(v_c.trip_id,p_task_id,v_c.trip_route_km)');
select pg_temp.fin_patch('fin.task_plan_fact',
  $a$round(coalesce(v_c.trip_fact_km, 0) * coalesce((v_split->>'share_km_pct')::numeric, 0) / 100, 2)$a$,
  'fin.distance_share(v_c.trip_id,p_task_id,v_c.trip_fact_km)');
select pg_temp.fin_patch('fin.request_plan_fact', 'v_tr.route_km * coalesce(c.share_km_pct, 0) / 100',
  'fin.distance_share(v_tr.id,c.task_id,v_tr.route_km)');
select pg_temp.fin_patch('fin.request_plan_fact',
  $a$coalesce(v_tr.fact_km, 0) * coalesce((v_row->>'share_km_pct')::numeric, 0) / 100$a$,
  $b$fin.distance_share(v_tr.id,(v_row->>'task_id')::uuid,v_tr.fact_km)$b$);

-- Preserve the first known plan rates. Never infer the old price from a later catalog.
create table fin.work_plan_rates (
  work_id uuid primary key references fin.task_works(id) on delete cascade,
  work_rate numeric not null, labor_cost numeric not null,
  captured_at timestamptz not null default now()
);
alter table fin.work_plan_rates enable row level security;
revoke all on fin.work_plan_rates from public, anon, authenticated;
grant select on fin.work_plan_rates to service_role;
create function fin.capture_plan_rates() returns trigger language plpgsql set search_path = '' as $$
declare cid uuid;
begin
  if tg_table_name = 'trip_circles' then cid := new.id; else cid := new.circle_id; end if;
  insert into fin.work_plan_rates(work_id,work_rate,labor_cost)
    select cw.work_id,(w.plan->>'effective_work_rate')::numeric,(w.plan->>'labor_cost')::numeric
    from fin.trip_circle_works cw join fin.trip_circles c on c.id = cw.circle_id
    cross join lateral (select fin.work_plan(cw.work_id) as plan) w
    where c.id = cid and c.state = 'fixed'
    on conflict do nothing;
  return new;
end $$;
revoke all on function fin.capture_plan_rates() from public, anon, authenticated;
create trigger capture_plan_rates after update of state on fin.trip_circles
  for each row when (new.state = 'fixed') execute function fin.capture_plan_rates();
create trigger capture_work_rates after insert on fin.trip_circle_works
  for each row execute function fin.capture_plan_rates();
select pg_temp.fin_patch('fin.work_plan', 'v_plan_revenue := round(v_plan_man_hours * v_rate, 2);',
  $b$select coalesce(r.work_rate,v_rate),coalesce(r.labor_cost,v_labor_cost)
    into v_rate,v_labor_cost from (select 1) stub
    left join fin.work_plan_rates r on r.work_id = p_work_id;
  v_plan_revenue := round(v_plan_man_hours * v_rate, 2);$b$);

-- An accepted trip only authorizes the works selected in that trip's circle.
create function fin.in_fact_scope(p_task uuid, p_trip uuid, p_work uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists(
    select 1 from fin.task_works w join public.service_orders o on o.id = w.task_id
    where w.id = p_work and w.task_id = p_task and o.status <> 'cancelled'
      and case when p_trip is null then o.work_mode = 'depot'
        else exists(select 1 from fin.trip_circle_works cw join fin.trip_circles c on c.id = cw.circle_id
          join public.trips t on t.id = c.trip_id and t.deleted_at is null and t.status <> 'cancelled'
          where cw.work_id = w.id and c.task_id = p_task and c.trip_id = p_trip and c.state <> 'cancelled')
        end)
$$;
revoke all on function fin.in_fact_scope(uuid,uuid,uuid) from public, anon, authenticated;
select pg_temp.fin_patch('fin.distribute_by_norms', 'where w.task_id = p_task_id',
  'where w.task_id = p_task_id and fin.in_fact_scope(p_task_id,p_trip_id,w.id)', 3);

create table fin.task_fact_state (
  task_id uuid primary key references public.service_orders(id) on delete cascade,
  revision integer not null default 0 check (revision >= 0),
  depot_accepted boolean not null default false,
  zero_reason text
);
alter table fin.task_fact_state enable row level security;
revoke all on fin.task_fact_state from public, anon, authenticated;
grant select on fin.task_fact_state to service_role;
insert into fin.task_fact_state(task_id, depot_accepted)
  select distinct f.task_id,true from fin.work_facts f join fin.work_fact_hours h on f.id = h.work_fact_id
  where f.trip_id is null and h.hours > 0;

select pg_temp.fin_patch('public.fin_task_fact_view', $a$'people', fin.person_limits(p_task_id, v_trip),$a$,
  $b$'work_ids', coalesce((select jsonb_agg(w.id order by w.position,w.id)
        from fin.task_works w where w.task_id = p_task_id and fin.in_fact_scope(p_task_id,v_trip,w.id)), '[]'::jsonb),
      'people', fin.person_limits(p_task_id, v_trip),$b$);
select pg_temp.fin_patch('public.fin_task_fact_view', 'v_econ := fin.task_economics(p_task_id);',
  'v_econ := coalesce(v_closure.result,fin.task_economics(p_task_id));');
select pg_temp.fin_patch('public.fin_task_fact_view', $a$'editable', not v_hide_money$a$,
  $b$'fact_revision', coalesce((select revision from fin.task_fact_state where task_id = p_task_id),0),
    'depot_accepted', coalesce((select depot_accepted from fin.task_fact_state where task_id = p_task_id),false),
    'zero_reason', case when not v_hide_money then (select zero_reason from fin.task_fact_state where task_id = p_task_id) end,
    'editable', v_task.status <> 'cancelled' and not v_hide_money$b$);
select pg_temp.fin_patch('public.fin_task_economics_view', $a$'plan_fact', fin.task_plan_fact(p_task_id)$a$,
  $b$'is_depot', coalesce(v_task.work_mode = 'depot',false),
    'depot_accepted', coalesce((select depot_accepted from fin.task_fact_state where task_id = p_task_id),false),
    'plan_fact', coalesce(v_closure.result->'plan_fact',fin.task_plan_fact(p_task_id))$b$);

-- Material details share the exact same sale/cost rules as the task summary.
select pg_temp.fin_patch('fin.task_plan_fact', $a$'fact_people', v_people,$a$,
  $b$'fact_people', v_people,
      'materials', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id',m.id,'title',m.title,'unit',m.unit,
          'plan',jsonb_build_object('qty',m.qty_plan,'cost',round(m.qty_plan*m.unit_cost,2),
            'sale',round(m.qty_plan * fin.material_unit_sale(m.sale_price,m.unit_cost,
              coalesce((v_terms->>'warranty')::boolean,false),
              coalesce((v_terms->>'materials_at_cost')::boolean,false)),2)),
          'fact',case when a.qty is not null then jsonb_build_object('qty',a.qty,'sale',a.sale,'cost',a.cost) end
        ) order by m.created_at,m.id)
        from fin.task_materials m left join lateral (
          select sum(u.qty) qty,sum((fin.material_money(u.id)->>'sale')::numeric) sale,
                 sum((fin.material_money(u.id)->>'cost')::numeric) cost
          from fin.material_usage u where u.material_id=m.id and u.work_id=m.work_id
        ) a on true where m.work_id=v_w.id
      ),'[]'::jsonb),$b$);
select pg_temp.fin_patch('fin.request_totals', $a$'fact', jsonb_build_object($a$,
  $b$'fact', jsonb_build_object(
      'man_hours', coalesce((select sum((result->'fact'->>'man_hours')::numeric) from tasks),0),
      'result', coalesce((select sum((result->'fact'->>'income')::numeric - (result->'fact'->>'cost')::numeric) from tasks),0),$b$);

-- Replace the two write signatures atomically. The operation replay check precedes the revision check.
drop function public.fin_work_fact_save(text,uuid,uuid,jsonb,jsonb);
drop function public.fin_task_close(text,uuid,text);
create function public.fin_work_fact_save(
  p_operation_id text,
  p_task_id uuid,
  p_trip_id uuid,
  p_works jsonb,
  p_materials jsonb default '[]'::jsonb,
  p_revision integer default null,
  p_zero_reason text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('task_id', p_task_id, 'trip_id', p_trip_id, 'revision', p_revision, 'zero_reason', p_zero_reason, 'works', p_works, 'materials', coalesce(p_materials, '[]'::jsonb));
  v_replay jsonb;
  v_task public.service_orders;
  v_item jsonb;
  v_h record;
  v_fact_id uuid;
  v_mat fin.task_materials;
  v_work_id uuid;
  v_over record;
  v_has_hours boolean;
  v_reason text := nullif(btrim(p_zero_reason),'');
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
  perform fin.assert_revision(coalesce((select revision from fin.task_fact_state where task_id = p_task_id),0),
    p_revision,'fact_revision');
  if v_task.status = 'cancelled' or (p_trip_id is null and v_task.work_mode is distinct from 'depot') then
    perform fin.raise_error('invalid_source', 'Недопустимый источник часов.', 'trip_id', '22023');
  end if;
  if p_trip_id is not null and not exists(
    select 1 from fin.trip_circles c join fin.trip_settlements s on s.trip_id = c.trip_id
    join public.trips t on t.id = c.trip_id and t.deleted_at is null and t.status <> 'cancelled'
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
    if v_work_id is null or not fin.in_fact_scope(p_task_id,p_trip_id,v_work_id) then
      perform fin.raise_error('work_not_in_task', 'Работа не входит в выбранный источник.', 'works', '22023');
    end if;
    if exists(select 1 from jsonb_each_text(coalesce(v_item->'hours','{}'::jsonb)) e
              where nullif(e.value,'')::numeric is null or e.value::numeric < 0 or e.value::numeric >= 'Infinity'::numeric) then
      perform fin.raise_error('invalid_hours', 'Проверьте часы исполнителя.', 'hours', '22023');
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
    if nullif(v_item->>'revenue_override', '')::numeric < 0 or nullif(v_item->>'revenue_override','')::numeric >= 'Infinity'::numeric then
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
        if not exists(select 1 from public.profiles where id = v_h.key::uuid)
          or (p_trip_id is null and not coalesce(v_h.key::uuid = any(fin.task_participants(p_task_id)),false)) then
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
    where (pe->>'remainder')::numeric < 0
    limit 1;
    if found then
      perform fin.raise_error('person_limit',
        format('%s: распределено больше, чем присутствовал на выезде, на %s ч.', v_over.name, round(-v_over.rem, 3)),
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
    if v_work_id is distinct from v_mat.work_id or not fin.in_fact_scope(p_task_id,p_trip_id,v_work_id) then
      perform fin.raise_error('work_not_in_task', 'Работа материала не относится к заданию.', 'materials', '22023');
    end if;
    if round((v_item->>'qty')::numeric, 3) > 0 then
      insert into fin.material_usage(task_id, material_id, work_id, trip_id, qty, updated_by)
      values (p_task_id, v_mat.id, v_work_id, p_trip_id, round((v_item->>'qty')::numeric, 3), v_uid);
    end if;
  end loop;

  if p_trip_id is null then
    select exists(select 1 from fin.work_facts f join fin.work_fact_hours h on h.work_fact_id = f.id
      where f.task_id = p_task_id and f.trip_id is null and h.hours > 0) into v_has_hours;
    if not v_has_hours and v_reason is null then
      perform fin.raise_error('zero_reason_required','Укажите часы в депо или причину нулевого факта.', 'zero_reason','22023');
    end if;
  end if;
  insert into fin.task_fact_state as s(task_id,revision,depot_accepted,zero_reason)
    values (p_task_id,1,p_trip_id is null,case when not v_has_hours then v_reason end)
    on conflict(task_id) do update set revision=s.revision+1,
      depot_accepted=s.depot_accepted or excluded.depot_accepted,
      zero_reason=case when p_trip_id is null then excluded.zero_reason else s.zero_reason end;
  v_result := jsonb_build_object('fact_revision',p_revision+1,'task_id', p_task_id, 'trip_id', p_trip_id, 'people', fin.person_limits(p_task_id, p_trip_id));
  perform fin.log_audit('task', p_task_id, 'work_fact_save', '', null, v_payload);
  return fin.op_record(p_operation_id, 'fin_work_fact_save', v_payload, v_result);
end
$$;
create function public.fin_task_close(p_operation_id text, p_task_id uuid, p_reason text default null, p_revision integer default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('task_id', p_task_id, 'reason', p_reason, 'revision', p_revision);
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
  perform fin.assert_revision(coalesce((select revision from fin.task_fact_state where task_id = p_task_id),0),
    p_revision,'fact_revision');
  v_view := public.fin_task_fact_view(p_task_id);
  if v_task.work_mode = 'depot' and not (v_view->>'depot_accepted')::boolean then
    perform fin.raise_error('depot_fact_required','Сначала сохраните факт в депо.', 'task_id','55000');
  end if;
  if (v_view->>'unaccepted_trips')::integer > 0 then
    perform fin.raise_error('trips_not_accepted',
      format('Не принято выездов с этим заданием: %s. Сначала примите их в сверке.', v_view->>'unaccepted_trips'), 'task_id', '55000');
  end if;
  v_remainder := (v_view->>'remainder_hours')::numeric;
  v_unfinished := (v_view->>'unfinished_works')::integer;
  if (v_remainder > 0 or v_unfinished > 0) and v_reason is null then
    perform fin.raise_error('reason_required',
      concat_ws(' ',
        case when v_remainder > 0 then format('Не распределено %s ч присутствия.', round(v_remainder, 3)) end,
        case when v_unfinished > 0 then format('Не завершено работ: %s.', v_unfinished) end,
        'Укажите причину закрытия.'),
      'reason', '22023');
  end if;
  v_econ := fin.task_economics(p_task_id) || jsonb_build_object(
    'plan_fact',fin.task_plan_fact(p_task_id),'zero_reason',v_view->'zero_reason');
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
revoke all on function public.fin_work_fact_save(text,uuid,uuid,jsonb,jsonb,integer,text),
  public.fin_task_close(text,uuid,text,integer) from public,anon;
grant execute on function public.fin_work_fact_save(text,uuid,uuid,jsonb,jsonb,integer,text),
  public.fin_task_close(text,uuid,text,integer) to authenticated,service_role;
select pg_temp.fin_patch('public.fin_task_reopen','delete from fin.task_closures where task_id = p_task_id;',
  $b$delete from fin.task_closures where task_id = p_task_id;
  insert into fin.task_fact_state as s(task_id,revision) values (p_task_id,1)
    on conflict(task_id) do update set revision = s.revision+1;$b$);

-- One-time correction of the inspected transfer, never a rule for new trips.
-- Only untouched records with unambiguous links qualify. No settlements are created.
with links as (
  select x.order_id, (array_agg(x.job_id))[1] job_id
  from public.service_order_jobs x join public.jobs j on j.id = x.job_id and j.deleted_at is null
  group by x.order_id having count(*) = 1
)
update public.service_orders o set job_id = l.job_id, revision = o.revision + 1, updated_at = now()
  from links l where l.order_id = o.id and o.status = 'draft' and o.job_id is null
  and o.number in (1,2,3,5,6,7) and not exists(select 1 from fin.task_works w where w.task_id = o.id);

do $repair$
declare r record; first_h numeric;
begin
  for r in
    select c.*, p.route_legs_snapshot legs, t.number trip_no, o.number task_no
    from fin.trip_circles c join fin.trip_plans p on p.trip_id=c.trip_id
    join public.trips t on t.id=c.trip_id join public.service_orders o on o.id=c.task_id
    where c.revision=1 and p.plan_version=1 and c.plan_version=1
      and t.number in (1,4,5,6,7,8,9,10,11,12,13,15,16,17,19)
      and t.deleted_at is null and t.status <> 'cancelled' and o.status <> 'cancelled'
      and c.state <> 'cancelled' and c.route_source in ('router','haversine')
      and not exists(select 1 from fin.trip_settlements where trip_id=c.trip_id)
      and not exists(select 1 from fin.trip_circles x join fin.task_closures k on k.task_id=x.task_id
                     where x.trip_id=c.trip_id and x.state <> 'cancelled')
    order by t.number,c.ordinal,c.id for update of t,p,c
  loop
    if r.route_source = 'router' and not fin.round_trip_legs(r.legs) then
      continue;
    end if;
    if (r.trip_no,r.task_no) in ((6,36),(8,42),(8,44),(10,38))
       and r.work_hours=0 and not exists(select 1 from fin.trip_circle_works where circle_id=r.id)
       and not exists(select 1 from fin.work_facts where task_id=r.task_id)
       and not exists(select 1 from fin.trip_circles where task_id=r.task_id and id<>r.id and state<>'cancelled') then
      insert into fin.plan_history(trip_id,plan_version,kind,reason,snapshot)
        values (r.trip_id,r.plan_version,'replan','До восстановления работ',fin.trip_snapshot_payload(r.trip_id));
      insert into fin.trip_circle_works(circle_id,work_id)
        select r.id,w.id from fin.task_works w where w.task_id=r.task_id and w.status='done' and w.done_at is not null;
    end if;
    first_h := case when r.route_source='router' then (r.legs->0->>'h')::numeric else r.route_km/120.0 end;
    perform public.fin_stage5_circle_route_apply(r.id,r.route_km,first_h,r.route_source);
  end loop;
end $repair$;

-- Existing plans have no reliable historical labour tariff. Snapshot the known baseline.
insert into fin.work_plan_rates(work_id,work_rate,labor_cost)
  select distinct on (cw.work_id) cw.work_id,(w.plan->>'effective_work_rate')::numeric,
    coalesce(p.labor_cost_snapshot,(w.plan->>'labor_cost')::numeric)
  from fin.trip_circle_works cw join fin.trip_circles c on c.id=cw.circle_id
  join fin.trip_plans p on p.trip_id=c.trip_id
  cross join lateral (select fin.work_plan(cw.work_id) as plan) w
  where c.state='fixed' order by cw.work_id,p.launched_at,c.id
  on conflict do nothing;

-- Preserve an explicit mismatch between saved distance and valid legs for manual review.
select pg_temp.fin_patch('public.fin_stage5_circles_to_backfill',
  $a$and c.route_source <> 'manual'$a$,
  $b$and c.route_source <> 'manual' and not (c.route_source='router' and c.router_km is not null
        and abs(c.route_km-c.router_km)>0.02)$b$);
drop function pg_temp.fin_patch(text,text,text,integer);
notify pgrst, 'reload schema';
