-- Fix economics and plan-fact calculation regressions across requests, tasks,
-- trips, and period finance:
-- 1. Respect explicit manager revenue_override in fin.work_settlement (do not
--    cap or replace manual revenue with planned price when done=true, fact>=plan,
--    revenue_override > price, or warranty price=0).
-- 2. Clamp carry-over remaining bill to >= 0 in fin.release_work when manual
--    revenue_override on an unfinished work already exceeds planned price.
-- 3. Apply fin.carry_net in public.fin_period_finance so carried works and
--    materials are not double-counted in period plan totals.
-- 4. Filter out deleted/cancelled trips in fin.task_economics transport fact
--    to match fin.task_plan_fact and fin.request_plan_fact.
-- 5. Persist a 0-hour fin.work_facts row in public.fin_work_fact_save when a
--    work is marked done=true with 0 hours and has no other fact rows yet, so
--    plan-fact matches closure revenue immediately before fin_task_close.
begin;

create function pg_temp.edit_econ_fix_fn(sig regprocedure, old_text text, new_text text)
returns void language plpgsql as $$
declare body text := pg_get_functiondef(sig);
begin
  if array_length(string_to_array(body, old_text), 1) <> 2 or strpos(body, old_text) = 0 then
    raise exception 'Expected one match in % for %', sig, old_text;
  end if;
  execute replace(body, old_text, new_text);
end $$;

-- 1. Respect explicit revenue_override in work settlement while preserving the
--    commercial quote cap (price / least(price, raw)) for rate-based billing.
create or replace function fin.work_settlement(wid uuid) returns jsonb
language sql stable set search_path='' as $$
 with src as materialized (
  select w.status='done' done,
         fin.work_plan(w.id) p,
         exists(select 1 from fin.work_facts f where f.work_id=w.id and f.revenue_override is not null) has_override
  from fin.task_works w where w.id=wid
 ), vals as (
  select done, has_override,
         (p->>'plan_man_hours')::numeric plan,
         (p->>'plan_revenue')::numeric price,
         (p->>'effective_work_rate')::numeric rate,
         totals.*
  from src cross join (
    select coalesce(sum(hours),0) fact, coalesce(sum(raw),0) raw, coalesce(sum(cost),0) cost
    from fin.visit_amounts(wid)
  ) totals
 )
 select jsonb_build_object(
  'plan', plan, 'fact', fact, 'price', price, 'rate', rate, 'done', done,
  'income', case
    when has_override then raw
    when done or fact>=plan then price
    else least(price, raw)
  end,
  'cost', cost,
  'remaining', case when done then 0 else greatest(0, plan-fact) end
 )
 from vals
$$;
revoke all on function fin.work_settlement(uuid) from public,anon,authenticated;

-- 2. Clamp remaining carry-over bill to >= 0 when manual revenue_override > price.
select pg_temp.edit_econ_fix_fn(
  'fin.release_work(uuid,jsonb)',
  $q$amt:=(calc->>'price')::numeric-(calc->>'income')::numeric;$q$,
  $q$amt:=greatest(0,(calc->>'price')::numeric-(calc->>'income')::numeric);$q$
);

-- 3. Prevent double-counting carried works/materials in period plan totals.
select pg_temp.edit_econ_fix_fn(
  'public.fin_period_finance(date,date,uuid[])',
  $q$v_econ := case when v_task.result is not null and v_task.result ? 'plan' then v_task.result else fin.task_economics(v_task.id) end;$q$,
  $q$v_econ := case when v_task.result is not null and v_task.result ? 'plan' then v_task.result else fin.task_economics(v_task.id) end;
    v_econ := jsonb_set(v_econ, '{plan}', fin.carry_net(v_task.id, v_econ->'plan'));$q$
);

-- 4. Exclude deleted or cancelled trips from task transport fact.
select pg_temp.edit_econ_fix_fn(
  'fin.task_economics(uuid)',
  $q$select distinct c.trip_id from fin.trip_circles c join fin.trip_settlements s on s.trip_id = c.trip_id$q$,
  $q$select distinct c.trip_id from fin.trip_circles c join fin.trip_settlements s on s.trip_id = c.trip_id
    join public.trips t on t.id = c.trip_id and t.deleted_at is null and t.status <> 'cancelled'$q$
);

-- 5. Keep 0-hour completed works visible in live plan-fact immediately on save.
select pg_temp.edit_econ_fix_fn(
  'public.fin_work_fact_save(text,uuid,uuid,jsonb,jsonb,integer,text)',
  $q$and nullif(v_item->>'revenue_override', '') is null then$q$,
  $q$and nullif(v_item->>'revenue_override', '') is null
       and not (coalesce((v_item->>'done')::boolean, false) and not exists(select 1 from fin.work_facts where work_id = v_work_id)) then$q$
);

notify pgrst, 'reload schema';
commit;
