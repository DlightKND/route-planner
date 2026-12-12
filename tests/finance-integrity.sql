-- Run after the integrity migration in a transaction on the audited dataset.
-- Every test uses transaction-local fixtures. Roll back even on success.
begin;
set local jit = off;
do $test$
declare
  task uuid;
  person uuid;
  wid uuid;
  trip uuid;
  circle uuid;
  v jsonb;
  op text := gen_random_uuid()::text;
  body jsonb;
begin
  perform set_config('request.jwt.claim.sub',(select id::text from public.profiles where active and role='admin' limit 1),true);
  select id into strict task from public.service_orders where number=60 and work_mode='depot';
  select id into strict wid from fin.task_works where task_id=task;
  person := (fin.task_participants(task))[1];
  v := public.fin_task_fact_view(task);
  assert v->>'depot_accepted'='false' and v->>'fact_revision'='0';
  begin
    perform public.fin_task_close(op,task,null,0);
    raise exception 'closed without depot acceptance';
  exception when sqlstate '55000' then assert sqlerrm like '%депо%' or sqlerrm like '%depot_fact_required%'; end;
  begin
    perform public.fin_work_fact_save(op,task,null,'[]','[]',0,' ');
    raise exception 'zero hours without explanation';
  exception when sqlstate '22023' then assert sqlerrm like '%нулевого%' or sqlerrm like '%zero_reason_required%'; end;
  body := jsonb_build_array(jsonb_build_object('work_id',wid,'hours',jsonb_build_object(person,8),'revenue_override',123));
  perform public.fin_work_fact_save(op,task,null,body,'[]',0,null);
  perform public.fin_work_fact_save(op,task,null,body,'[]',0,null);
  assert (public.fin_task_fact_view(task)->>'fact_revision')::integer=1;
  begin
    perform public.fin_work_fact_save(gen_random_uuid()::text,task,null,'[]','[]',0,'test');
    raise exception 'stale save accepted';
  exception when serialization_failure then null; end;
  perform public.fin_task_close(gen_random_uuid()::text,task,null,1);
  v := public.fin_task_economics_view(task);
  assert (v#>>'{economics,fact,labor_revenue}')::numeric=123;
  assert (v->'plan_fact')=(select result->'plan_fact' from fin.task_closures where task_id=task);
  select id into strict trip from public.trips where number=4 and deleted_at is null;
  select id into strict circle from fin.trip_circles where trip_id=trip and state='fixed';
  v := public.fin_trip_view(trip);
  assert (v#>>'{circles,0,drive_hours}')::numeric=2.099;
  assert (v#>>'{plan_income,total}')::numeric=12104.69;
  assert not fin.in_fact_scope(task,trip,wid);
  update fin.trip_circles set route_km=500,route_source='manual' where id=circle;
  assert (select router_km=303.62 from fin.trip_circles where id=circle);
  begin
    perform public.fin_stage5_circle_route_apply(circle,510,4,'ors');
    raise exception 'manual bill overwritten';
  exception when sqlstate '55000' then null; end;
  assert fin.allocate_amount(1200,array[130,30])=array[975,225]::numeric[];
  assert (fin.circle_income(130,3,2,2,0,400,1200)->>'total')::numeric = 7200;
end $test$;
rollback;
