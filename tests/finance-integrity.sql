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
  v := fin.circle_layout('2026-11-16',0.726,9);
  assert (v->>'duration_hours')::numeric=40.452 and (v->>'days')::integer=3 and (v->>'nights')::integer=2;
  assert (fin.circle_income(90,3,2,2,16,360,900)->>'total')::numeric = 7200;
end $test$;

-- Exercise the actual split RPC with the four circles from demo_v17.trip_58,
-- not a reconstruction from percentages in the test runner.
do $golden$
declare
  trip uuid := (select id from public.trips where number=4 and deleted_at is null);
  task uuid := (select id from public.service_orders where number=1);
  person uuid := auth.uid();
  circle uuid;
  w1 uuid; w2 uuid; outside uuid; material uuid;
  split jsonb;
  suggestions jsonb;
  body jsonb;
begin
  update fin.trip_circles set state='cancelled' where trip_id=trip;
  insert into fin.trip_circles(trip_id,task_id,state,ordinal,route_km,duration_hours,work_date,departure_at,return_at)
    select trip,o.id,'draft',x.idx,x.km,x.duration,'2026-11-16',now(),now()+x.duration*interval '1 hour'
    from (values (1,1,90,40.452),(2,2,74,5.194),(3,3,108,3.742),(4,5,64,3.032)) x(idx,n,km,duration)
    join public.service_orders o on o.number=x.n;
  perform fin.trip_shares(trip);
  insert into fin.trip_settlements(trip_id,accepted_by,fact_km,fact_days,fact_nights,people_count,fact_cost)
    values(trip,person,104.5,2,1,2,'{"km":1881,"per_diem":1440,"lodging":1800}');
  split := fin.trip_split(trip);
  assert jsonb_array_length(split)=4 and (split#>>'{0,share_km_pct}')::numeric=26.79;
  assert (split#>>'{0,share_duration_pct}')::numeric=77.17;
  assert (select array_agg((x->>'cost_km')::numeric) from jsonb_array_elements(split)x)=array[503.84,414.27,604.60,358.29];
  assert (select array_agg((x->>'cost_per_diem')::numeric) from jsonb_array_elements(split)x)=array[1111.24,142.68,102.79,83.29];
  assert (select array_agg((x->>'cost_lodging')::numeric) from jsonb_array_elements(split)x)=array[1389.05,178.35,128.49,104.11];
  assert (select array_agg(fin.distance_share(trip,(x->>'task_id')::uuid,104.5)) from jsonb_array_elements(split)x)
         =array[27.99,23.01,33.60,19.90];

  select id into strict circle from fin.trip_circles where trip_id=trip and task_id=task and state='draft';
  insert into fin.task_works(task_id,title,position,labor_hours,norm_hours) values(task,'Seal',1,6,6) returning id into w1;
  insert into fin.task_works(task_id,title,position,labor_hours,norm_hours) values(task,'Test',2,3,3) returning id into w2;
  insert into fin.task_works(task_id,title,position,labor_hours,norm_hours) values(task,'Other trip',3,10,10) returning id into outside;
  insert into fin.task_materials(task_id,work_id,title,qty_plan) values(task,outside,'Outside material',1) returning id into material;
  insert into fin.trip_circle_works(circle_id,work_id) values(circle,w1),(circle,w2);
  insert into fin.task_presence(trip_id,task_id,profile_id,hours) values(trip,task,person,6.29);
  suggestions := fin.distribute_by_norms(task,trip);
  assert jsonb_array_length(suggestions)=2 and (suggestions#>>'{0,hours}')::numeric=4.193 and (suggestions#>>'{1,hours}')::numeric=2.097;
  body := jsonb_build_array(jsonb_build_object('work_id',outside,'hours',jsonb_build_object(person,1)));
  begin
    perform public.fin_work_fact_save(gen_random_uuid()::text,task,trip,body,'[]',0,null);
    raise exception 'out-of-scope work accepted';
  exception when sqlstate '22023' then assert sqlerrm like '%работ%' or sqlerrm like '%Работ%' or sqlerrm like '%work_not_in_task%'; end;
  body := jsonb_build_array(jsonb_build_object('material_id',material,'work_id',w1,'qty',1));
  begin
    perform public.fin_work_fact_save(gen_random_uuid()::text,task,trip,'[]',body,0,null);
    raise exception 'forged material link accepted';
  exception when sqlstate '22023' then assert sqlerrm like '%работ%' or sqlerrm like '%Работ%' or sqlerrm like '%work_not_in_task%'; end;
end $golden$;
rollback;
