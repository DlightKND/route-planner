-- Isolated PostgreSQL fixture only. auth.uid() resolves to an active test admin.
begin;
do $$
declare
 a uuid:=auth.uid(); b uuid:=gen_random_uuid(); job1 uuid:=gen_random_uuid(); job2 uuid:=gen_random_uuid();
 t1 uuid:=gen_random_uuid(); t2 uuid:=gen_random_uuid(); parked uuid:=gen_random_uuid(); car uuid:=gen_random_uuid();
 w1 uuid:=gen_random_uuid(); w2 uuid:=gen_random_uuid(); w3 uuid:=gen_random_uuid(); cid uuid; tr uuid:=gen_random_uuid();
 p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); q jsonb; r jsonb; v jsonb; params jsonb; fact uuid; original jsonb; saved jsonb;
 sid uuid; dep timestamptz:=now()-interval '35 minutes'; extra uuid:=gen_random_uuid(); tx uuid:=gen_random_uuid();
begin
 insert into public.profiles(id,role,active,full_name) values(a,'admin',true,'Admin'),(b,'engineer',true,'Crew');
 insert into fin.tariff_profiles(id,name,active,default_for_paid,work_rate_paid,km_rate,day_rate)
 values(p1,'A',true,true,100,10,40),(p2,'B',true,false,200,20,60);
 insert into fin.cost_rates(valid_from,labor_cost,km_cost) values(current_date,10,2);
 insert into public.jobs(id,number,status) values(job1,301,'open'),(job2,302,'planned');
 insert into public.service_orders(id,number,title,status,job_id,date_from,date_to,lead_engineer,engineer_ids)
 values(t1,501,'One','assigned',job1,current_date,current_date,b,array[b]),
 (t2,502,'Two','draft',job2,current_date,current_date,null,'{}'),
 (parked,503,'Parked','assigned',job1,current_date,current_date,b,array[b]);
 insert into fin.task_works(id,task_id,title,labor_hours,norm_hours) values(w1,t1,'One',4,4),(w2,t2,'Two',3,3),(w3,parked,'Parked',2,2);
 insert into fin.task_work_crew(work_id,profile_id) values(w1,b),(w2,b),(w3,b);
 insert into public.vehicles(id,name) values(car,'Test');
 insert into public.trips(id,number,status,vehicle_id,lead_engineer,engineer_ids,date_from,date_to,route_plan)
 values(tr,702,'assigned',car,b,array[b],current_date,current_date,'{"km":100,"drive_h":2}');
 insert into public.trip_service_orders(trip_id,order_id,ordinal) values(tr,t1,1),(tr,t2,2);
 insert into fin.trip_plans(trip_id,vehicle_id) values(tr,car);
 insert into fin.trip_circles(trip_id,ordinal,task_id,route_km,drive_hours,work_date,route_source)
 values(tr,1,t1,60,1,current_date,'manual'),(tr,2,t2,40,1,current_date,'manual');
 insert into fin.trip_circle_works(circle_id,work_id) select id,case when task_id=t1 then w1 else w2 end from fin.trip_circles where trip_id=tr;
 perform fin.sync_trip_draft_circles(tr);
 params:=jsonb_build_object('revision',0,'payer_profile_id',p2);
 q:=public.fin_price_change(job1,params);
 assert not (q->>'locked')::boolean;
 assert (q#>>'{planned,total}')::numeric=2460, q::text;
 assert not exists(select from fin.payment_terms);
 assert not exists(select from fin.flow_versions);
 -- A GPS start with unfinished documents buffers the physical movement.
 insert into public.trip_tracking_sessions(trip_id,vehicle_id,planned_start_at,capture_from)
 values(tr,car,dep,dep) returning id into sid;
 insert into public.trip_tracking_points(session_id,vehicle_id,ts,lat,lng,status)
 values(sid,car,dep,50,30,'moving'),(sid,car,dep+interval '2 minutes',50.01,30.01,'moving');
 assert fin.flow_gps_start(tr,sid,car,dep);
 assert (select count(*)=2 from public.trip_tracking_points where session_id=sid);
 assert (select status='assigned' from public.trips where id=tr);
 assert jsonb_array_length(public.fin_flow_alerts()->'gps')=1;
 update public.trip_tracking_sessions set state='cancelled' where id=sid;
 assert not exists(select from fin.flow_departures where session_id=sid);
 update public.trip_tracking_sessions set state='armed' where id=sid;
 assert fin.flow_gps_start(tr,sid,car,dep);
 v:=public.fin_launch_group(tr);
 begin
   perform public.fin_launch_group(tr,v->>'token','{}','','missing-assignment');
   raise exception 'missing assignment accepted';
 exception when others then if sqlerrm not like 'Выберите ответственного%' then raise; end if; end;
 assert not exists(select from public.jobs where status='in_progress');
 assert not exists(select from fin.flow_versions);
 update public.service_orders set revision=revision+1 where id=t1;
 begin
   perform public.fin_launch_group(tr,v->>'token',jsonb_build_object(t2,b),'','stale-assignment');
   raise exception 'stale assignment accepted';
 exception when serialization_failure then null; end;
 v:=public.fin_launch_group(tr);
 r:=public.fin_launch_group(tr,v->>'token',jsonb_build_object(t2,b),'','confirmed-001');
 assert (r->>'count')::int=2;
 assert public.fin_launch_group(tr,v->>'token',jsonb_build_object(t2,b),'','confirmed-001')=r;
 assert (select count(*)=2 from public.jobs where status='in_progress');
 assert (select count(*)=2 from public.service_orders where status='in_progress');
 assert (select status='assigned' from public.service_orders where id=parked);
 assert (select count(*)=2 from fin.flow_versions where kind='start');
 assert (public.fin_terms_read('job',job1)->>'editable')::boolean;
 assert (public.fin_terms_read('task',parked)->>'editable')::boolean;
 assert not (public.fin_terms_read('task',t1)->>'editable')::boolean;
 assert not (public.fin_terms_read('work',w1)->>'editable')::boolean;
 assert not exists(select from fin.work_facts);
 assert (select started_at=dep from public.trips where id=tr);
 assert (select count(*)=2 from public.vehicle_positions where trip_id=tr);
 assert not exists(select from fin.flow_departures);
 assert (select actual_started_at=dep and start_source='depot_exit' from public.trip_tracking_sessions where id=sid);
 select snapshot into original from fin.flow_versions where job_id=job1;
 select to_jsonb(c) into saved from fin.trip_circles c where task_id=t2;
 begin
   update public.service_orders set status='paused' where id=t1;
   raise exception 'paused on active trip';
 exception when others then if sqlerrm not like 'Задание №%обязательно%' then raise; end if; end;
 begin
   update public.jobs set status='done' where id=job1;
   raise exception 'premature request closure';
 exception when others then if sqlerrm not like 'Сначала закройте%' then raise; end if; end;
 q:=public.fin_price_change(job1,params);
 assert (q#>>'{planned,total}')::numeric=1440,q::text;
 assert (q#>>'{started,total}')::numeric=2460,q::text;
 r:=public.fin_price_change(job1,params,'planned',q->>'token','plan-only-001');
 assert (r#>>'{change,total}')::numeric=1440;
 assert (fin.work_plan(w1)->>'effective_work_rate')::numeric=100;
 assert (fin.work_plan(w3)->>'effective_work_rate')::numeric=200;
 insert into fin.work_facts(task_id,work_id,trip_id) values(t1,w1,tr) returning id into fact;
 insert into fin.work_fact_hours(work_fact_id,profile_id,hours) values(fact,b,1);
 params:=params||'{"revision":1}';
 q:=public.fin_price_change(job1,params);
 begin
   perform public.fin_price_change(job1,params,'started',q->>'token','need-reason-001');
   raise exception 'missing reason accepted';
 exception when others then if sqlerrm not like 'Укажите причину%' then raise; end if; end;
 r:=public.fin_price_change(job1,params||'{"reason":"Change remaining hours"}','started',q->>'token','change-start-001');
 assert (r#>>'{change,total}')::numeric=2360,r::text;
 assert (fin.work_plan(w1)->>'plan_revenue')::numeric=700;
 assert (fin.work_fact_money(fact)->>'revenue')::numeric=100;
 assert (select to_jsonb(c)=saved from fin.trip_circles c where task_id=t2);
 assert (select snapshot=original from fin.flow_versions where job_id=job1 and version=1);
 assert (public.fin_flow_overview('job',job1)#>>'{plan,income}')::numeric=2360;
 assert (public.fin_flow_overview('order',t1)#>>'{plan,income}')::numeric=1960;
 assert (public.fin_flow_overview('trip',tr)#>>'{plan,income}')::numeric=1700;
 -- A second trip for the same task must not double bill labour.
 insert into public.trips(id,number,status,vehicle_id,lead_engineer,engineer_ids,date_from,date_to,route_plan)
 values(extra,703,'planned',car,b,array[b],current_date+1,current_date+1,'{"km":30,"drive_h":1}');
 insert into public.trip_service_orders(trip_id,order_id,ordinal) values(extra,t1,1);
 insert into fin.trip_plans(trip_id,vehicle_id) values(extra,car);
 insert into fin.trip_circles(trip_id,ordinal,task_id,route_km,drive_hours,work_date,route_source)
 values(extra,1,t1,30,1,current_date+1,'manual') returning id into cid;
 insert into fin.trip_circle_works(circle_id,work_id) values(cid,w1);
 perform fin.sync_trip_draft_circles(extra);
 assert (public.fin_flow_overview('order',t1)#>>'{plan,income}')::numeric=2620;
 assert jsonb_array_length(public.fin_flow_overview('order',t1)->'trips')=2;
 update public.trips set status='finished',finished_at=now() where id=tr;
 assert (select status='in_progress' from public.service_orders where id=t1);
 update public.service_orders set status='paused' where id=t1;
 params:=jsonb_build_object('revision',2,'payer_profile_id',p1);
 q:=public.fin_price_change(job1,params);
 assert (q#>>'{planned,total}')::numeric=2500,q::text;
 assert (q#>>'{started,total}')::numeric=2200,q::text;
 update public.service_orders set revision=revision+1 where id=t1;
 begin
   perform public.fin_price_change(job1,params,'planned',q->>'token','stale-price-001');
   raise exception 'stale price accepted';
 exception when serialization_failure then null; end;
 q:=public.fin_price_change(job1,params);
 perform public.fin_price_change(job1,params,'planned',q->>'token','phase-price-001');
 assert (select income_total=1260 from fin.trip_circles where trip_id=tr and task_id=t1);
 assert (select income_total=340 from fin.trip_circles where trip_id=extra and task_id=t1);
 assert (fin.work_plan(w1)->>'plan_revenue')::numeric=700;
 -- A manual work rate survives a parent edit. A job-only start keeps its
 -- draft child in the schedule, without pinning its inherited work yet.
 insert into public.jobs(id,number,status) values(tx,303,'planned');
 insert into public.service_orders(id,number,title,status,job_id) values(gen_random_uuid(),504,'Draft','draft',tx) returning id into parked;
 insert into fin.task_works(id,task_id,title,labor_hours,norm_hours) values(gen_random_uuid(),parked,'Individual',1,1) returning id into w3;
 perform public.fin_terms_set('work-special-001','work',w3,0,null,null,321,'Индивидуальная ставка');
 params:=jsonb_build_object('revision',0,'payer_profile_id',p2);
 q:=public.fin_price_change(tx,params);
 perform public.fin_price_change(tx,params,'planned',q->>'token','tx-draft-001');
 assert (fin.work_plan(w3)->>'effective_work_rate')::numeric=321;
 assert (fin.resolve_terms('task',parked)->>'effective_work_rate')::numeric=200;
 update public.jobs set status='in_progress' where id=tx;
 assert (select status='draft' from public.service_orders where id=parked);
 assert not exists(select from fin.flow_rates where scope_id=parked);
 assert (select count(*)=1 from fin.flow_versions where job_id=tx);
 assert not exists(select from fin.flow_versions where job_id=tx and kind<>'start');
 -- A legacy trip with multiple tasks appears once in the settlement list.
 update public.jobs set status='cancelled' where id=tx;
 insert into public.trip_service_orders(trip_id,order_id,ordinal) values(tr,parked,3);
 update public.trips set status='done' where id=tr;
 q:=public.fin_flow_review();
 assert jsonb_array_length(q->'unsigned')=1 and q#>>'{unsigned,0,trip_id}'=tr::text;
 assert q#>>'{unfinished,0,task_id}'=parked::text and q#>>'{drafts,0,job_id}'=tx::text;
 assert not (q?'active');
 assert (select status='draft' from public.service_orders where id=parked);
end $$;
select 'linked-plan OK';
rollback;
