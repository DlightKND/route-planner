-- Isolated PostgreSQL fixture with an empty database, no user JWT and
-- fin.audit_log.actor NOT NULL, as on the production GPS ingest connection.
begin;
do $$
declare
 b uuid:=gen_random_uuid(); j uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); w uuid:=gen_random_uuid();
 car uuid:=gen_random_uuid(); tr uuid:=gen_random_uuid(); cid uuid; sid uuid;
 dep timestamptz:=now()-interval '15 minutes';
begin
 assert auth.uid() is null;
 insert into public.profiles(id,role,active,full_name) values(b,'engineer',true,'Fixture');
 insert into fin.tariff_profiles(id,name,active,default_for_paid,work_rate_paid,km_rate,day_rate)
 values(gen_random_uuid(),'A',true,true,100,10,40);
 insert into fin.cost_rates(valid_from,labor_cost,km_cost) values(current_date,10,2);
 insert into public.jobs(id,number,status) values(j,303,'planned');
 insert into public.service_orders(id,number,title,status,job_id,date_from,date_to,lead_engineer,engineer_ids)
 values(o,508,'Test','assigned',j,current_date,current_date,b,array[b]);
 insert into fin.task_works(id,task_id,title,labor_hours,norm_hours) values(w,o,'Test',2,2);
 insert into fin.task_work_crew(work_id,profile_id) values(w,b);
 insert into public.vehicles(id,name) values(car,'Test');
 insert into public.trips(id,number,status,vehicle_id,lead_engineer,engineer_ids,date_from,date_to,route_plan)
 values(tr,703,'assigned',car,b,array[b],current_date,current_date,'{"km":20,"drive_h":1}');
 insert into public.trip_service_orders(trip_id,order_id,ordinal) values(tr,o,1);
 insert into fin.trip_plans(trip_id,vehicle_id,vehicle_confirmed) values(tr,car,true);
 insert into fin.trip_circles(trip_id,ordinal,task_id,route_km,drive_hours,work_date,route_source)
 values(tr,1,o,20,1,current_date,'manual') returning id into cid;
 insert into fin.trip_circle_works(circle_id,work_id) values(cid,w);
 perform fin.sync_trip_draft_circles(tr);
 update public.service_orders set status='in_progress' where id=o;
 insert into public.trip_tracking_sessions(trip_id,vehicle_id,planned_start_at,capture_from)
 values(tr,car,dep,dep) returning id into sid;
 insert into public.trip_tracking_points(session_id,vehicle_id,ts,lat,lng,status)
 values(sid,car,dep,50,30,'moving'),(sid,car,dep+interval '1 minute',50.01,30.01,'moving');
 assert fin.flow_gps_start(tr,sid,car,dep);
 assert (select status='in_progress' and started_at=dep from public.trips where id=tr);
 assert not exists(select from fin.flow_departures where trip_id=tr);
 assert (select count(*)=2 from public.vehicle_positions where trip_id=tr);
 assert not exists(select from fin.work_facts where task_id=o);
 assert (select count(*)=1 from fin.plan_history where trip_id=tr and kind='launch'
    and created_by is null and snapshot->>'launch_source'='depot_exit'
    and snapshot->>'session_id'=sid::text and snapshot?'before_launch');
end $$;
select 'linked GPS device OK';
rollback;
