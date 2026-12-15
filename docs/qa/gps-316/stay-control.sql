-- Контрольный выезд для #316. Выполнять целиком на проверочной базе после миграций.
-- Требуются тестовые профили администратора и инженера. Идентификаторы выбираются локально.
-- Часовой пояс контрольного дня в Киеве UTC+02. Изменения откатываются в конце сценария.
begin;
set local lock_timeout='2s';set local statement_timeout='12s';set local jit=off;set local plpgsql.check_asserts=on;
do $check$
declare tid uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); jid uuid:=gen_random_uuid(); task uuid:=gen_random_uuid();
  client uuid:=gen_random_uuid(); administrator uuid; worker uuid; ev jsonb; data jsonb; view1 jsonb; outcome jsonb; op text:=gen_random_uuid()::text;
  edit jsonb; ver text; rev int; road jsonb; shot jsonb; root_digest text; old_plan jsonb; before_rows jsonb;
begin
 select id into administrator from public.profiles where active and role='admin' order by id limit 1;
 select id into worker from public.profiles where active and role='engineer' order by id limit 1;
 assert administrator is not null and worker is not null;
 perform set_config('request.jwt.claim.sub',administrator::text,true);
 insert into public.clients(id,name,lat,lng) values(client,'QA GPS 316',48.0,33.0);
 insert into public.jobs(id,number,client_id) overriding system value values(jid,-9223372036854775016,client);
 insert into public.service_orders(id,number,title,job_id,engineer_ids) overriding system value values(task,-9223372036854775016,'Контроль GPS 316',jid,array[worker]);
 insert into public.trips(id,number,service_order_id,started_at,finished_at,date_from,date_to,engineer_ids,status,fact_km,fact_km_source)
 overriding system value values(tid,-9223372036854775016,task,'2026-12-03T07:00+02:00','2026-12-03T13:00+02:00','2026-12-03','2026-12-03',array[worker],'finished',300.4,'track');
 insert into public.trip_jobs(trip_id,job_id) values(tid,jid) on conflict do nothing;
 if not exists(select from fin.trip_task_rows(tid)) then
  insert into fin.trip_plans(trip_id) values(tid) on conflict do nothing;
  insert into fin.trip_circles(trip_id,task_id,work_date,departure_at,return_at) values(tid,task,'2026-12-03','2026-12-03T07:00+02:00','2026-12-03T13:00+02:00');
 end if;
 assert (select count(*) from fin.trip_task_rows(tid))=1,'tasks';
 root_digest:=dlight_private.trip_position_digest(tid,'2026-12-03T13:00+02:00');
 road:='{"kind":"road","km":219,"fromPt":{"lat":48,"lng":33},"toPt":{"lat":48.02,"lng":33},"fromTs":"2026-12-03T11:00+02:00","toTs":"2026-12-03T13:00+02:00","gapFromTs":"2026-12-03T10:40+02:00","gapToTs":"2026-12-03T13:00+02:00","line":[[33,48],[34,48],[33,48.02]]}';
 data:=jsonb_build_object('km',300.4,'trackKm',81.4,'roadKm',219,'lineKm',0,'verdict','чисто','segments',jsonb_build_array('{"kind":"track","km":81.4,"fromTs":"2026-12-03T07:00+02:00","toTs":"2026-12-03T09:00+02:00"}'::jsonb,road),
 'presence',jsonb_build_object('version',1,'usable',true,'stays','[]'::jsonb,'motion_intervals','[{"source":"gps","from":"2026-12-03T09:35+02:00","to":"2026-12-03T09:42+02:00"},{"source":"ors","from":"2026-12-03T11:00+02:00","to":"2026-12-03T13:00+02:00"}]'::jsonb,'source_to','2026-12-03T13:00+02:00','source_digest',root_digest));
 ev:='{"version":1,"gps_intervals":[{"from":"2026-12-03T10:00+02:00","to":"2026-12-03T10:40+02:00"}],"recovery_parts":[{"key":"before","side":"before","gap_from":"2026-12-03T09:00+02:00","gap_to":"2026-12-03T10:00+02:00","from":"2026-12-03T09:45+02:00","to":"2026-12-03T10:00+02:00","minutes":15},{"key":"after","side":"after","gap_from":"2026-12-03T10:40+02:00","gap_to":"2026-12-03T13:00+02:00","from":"2026-12-03T10:40+02:00","to":"2026-12-03T11:00+02:00","minutes":20}]}';
 insert into public.trip_stays(id,trip_id,stay_from,stay_to,presence_evidence,status,recovery_key,crew_ids,job_id,minutes_raw) values(sid,tid,'2026-12-03T09:45+02:00','2026-12-03T11:00+02:00',ev,'detected','sample',array[worker],jid,40);
 insert into public.trip_tracks(trip_id,km,data) values(tid,300.4,data);
 ver:=fin.review_version(tid);
 set local role authenticated;
 outcome:=public.fin_stay_decide(op,sid,'task',jsonb_build_array(jsonb_build_object('task_id',task)),'{"mode":"partial","parts":{"before":5,"after":10}}',array[worker],ver);
 view1:=public.fin_gps_review_view(tid);
 reset role;
 assert (outcome->>'minutes')::numeric=55,'minutes';
 assert (view1#>>'{stays,0,recovery_parts,0,accepted}')::numeric=5 and (view1#>>'{stays,0,recovery_parts,1,accepted}')::numeric=10,'parts';
 assert (view1#>>'{stays,0,crew_ids,0}')::uuid=worker and (view1#>>'{tasks,0,hours}')::numeric=0.917,'saved task and crew';
 assert (select stay_from='2026-12-03T09:55+02:00' and stay_to='2026-12-03T10:50+02:00' from public.trip_stays where id=sid),'accepted bounds';
 assert (select (stay_from at time zone 'Europe/Kyiv')::time=time '09:55' and
               (stay_to at time zone 'Europe/Kyiv')::time=time '10:50' from public.trip_stays where id=sid),'Kyiv local time';
 select plan_baseline,workbench_revision into old_plan,rev from trips where id=tid;
 select jsonb_agg(to_jsonb(h)) into before_rows from fin.stay_task_hours h where h.stay_id=sid;
 ver:=fin.review_version(tid);
 edit:=jsonb_build_object('road',jsonb_build_object('key',fin.gps_leg_id(road),'mode','manual','km',19,'source','Путевой лист','confirmed',true),'parts','[]'::jsonb);
 set local role authenticated;
 shot:=public.gps_edit_preview(tid,ver,rev,edit);
 outcome:=public.gps_edit_apply(tid,ver,rev,edit,gen_random_uuid()::text,shot->>'preview');
 view1:=public.fin_gps_review_view(tid);
 reset role;
 assert (view1#>>'{tasks,0,hours}')::numeric=0.917 and (view1#>>'{trip,fact_km}')::numeric=100.4,'fact and hours';
 assert (select plan_baseline is not distinct from old_plan from public.trips where id=tid),'plan unchanged';
 assert (select jsonb_agg(to_jsonb(h)) from fin.stay_task_hours h where h.stay_id=sid)=before_rows,'hours unchanged';
 rev:=(outcome->>'trip_revision')::int;
 outcome:=dlight_private.track_rebuild_save(tid,rev,'2026-12-03T13:00+02:00',root_digest,data,null,null,null);
 assert outcome->>'gps_preserved'='true','rebuild';
 assert (select jsonb_agg(to_jsonb(h)) from fin.stay_task_hours h where h.stay_id=sid)=before_rows,'hours after rebuild';
 ver:=fin.review_version(tid);
 select workbench_revision into rev from public.trips where id=tid;
 edit:=jsonb_build_object('stay_id',sid,'parts','[{"key":"before","from":"2026-12-03T09:40+02:00","to":"2026-12-03T09:55+02:00"}]'::jsonb);
 begin
   perform public.gps_edit_preview(tid,ver,rev,edit);
   raise exception 'overlap accepted';
 exception when raise_exception then assert sqlerrm like 'Время занято%', 'unexpected overlap error'; end;
 edit:=jsonb_build_object('stay_id',sid,'parts','[{"key":"after","from":"2026-12-03T10:45+02:00","to":"2026-12-03T11:05+02:00"}]'::jsonb);
 set local role authenticated;
 shot:=public.gps_edit_preview(tid,ver,rev,edit);
 outcome:=public.gps_edit_apply(tid,ver,rev,edit,gen_random_uuid()::text,shot->>'preview');
 reset role;
 assert (select status='detected' and crew_ids=array[worker] and job_id=jid and recovery_acceptance='{"before":5}'::jsonb and presence_evidence->'gps_intervals'=ev->'gps_intervals' and (presence_evidence#>>'{recovery_parts,1,from}')::timestamptz='2026-12-03T10:45+02:00' and (presence_evidence#>>'{recovery_parts,1,to}')::timestamptz='2026-12-03T11:05+02:00' from trip_stays where id=sid),'stay boundaries';
 assert exists(select 1 from fin.gps_edit_log l where l.trip_id=tid and l.previous->'hours'=before_rows and (l.result#>>'{summary,minutes}')::numeric=75),'previous split in history';
 assert not exists(select from fin.stay_task_hours h where h.stay_id=sid),'old credit';
 assert (select km=100.4 and (x.data#>>'{segments,1,fromTs}')::timestamptz='2026-12-03T11:05+02:00' from trip_tracks x where x.trip_id=tid),'retimed road';
 perform set_config('test.gps_check',jsonb_build_object('minutes',view1#>'{stays,0,minutes}','hours',view1#>'{tasks,0,hours}','km',view1#>'{trip,fact_km}','kyiv','09:55–10:50','before',view1#>'{stays,0,recovery_parts,0,accepted}','after',view1#>'{stays,0,recovery_parts,1,accepted}','unchanged_plan',true,'unchanged_crew',true,'after_rebuild',true,'same_duration_shift',true,'overlap_rejected',true,'hours_in_log',true)::text,true);
end $check$;
select current_setting('test.gps_check')::jsonb as verified;
rollback;
