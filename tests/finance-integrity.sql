-- Run after the integrity and acceptance migrations in a transaction on the audited dataset.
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
  begin
    perform public.fin_work_fact_save(op,task,null,body,'[]',0,null);
    raise exception 'undocumented override accepted';
  exception when sqlstate '22023' then assert sqlerrm like '%причин%' or sqlerrm like '%reason_required%'; end;
  body := jsonb_set(body,'{0,reason}','"контроль тарифа"');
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

-- The same accepted hours must be visible to the reviewer and the settlement.
do $review$
declare
  trip uuid := (select id from public.trips where number=7 and deleted_at is null);
  gps jsonb := public.fin_gps_review_view(trip);
  draft jsonb := public.fin_trip_accept_preview(trip);
  sid uuid;
begin
  begin
    perform fin.assert_review_version(trip,null);
    raise exception 'missing review version accepted';
  exception when sqlstate 'PT409' then null; end;
  assert gps->>'review_version'=draft->>'review_version';
  assert (select (x->>'hours')::numeric from jsonb_array_elements(gps->'tasks') x where x->>'number'='14')=3.583;
  select (i->>'stay_id')::uuid into strict sid from jsonb_array_elements(draft->'issues') i
    where i->>'kind'='missing_crew' and (i->>'hours')::numeric=3.583;
  assert exists(select from jsonb_array_elements(gps->'stays') s where s->>'id'=sid::text
    and (s->>'missing_crew')::boolean and (s->>'open')::boolean);
  begin
    perform public.fin_stay_decide(gen_random_uuid()::text,sid,'ignore','[]',null,null,'stale');
    raise exception 'stale GPS decision accepted';
  exception when sqlstate 'PT409' then assert sqlerrm like 'Сверка изменилась%'; end;
  begin
    perform public.fin_stay_tasks_set(gen_random_uuid()::text,sid,'[]','stale');
    raise exception 'stale split accepted';
  exception when sqlstate 'PT409' then assert sqlerrm like 'Сверка изменилась%'; end;
  begin
    perform public.fin_trip_accept(gen_random_uuid()::text,trip,0,'{}','stale');
    raise exception 'stale trip acceptance';
  exception when sqlstate 'PT409' then assert sqlerrm like 'Сверка изменилась%'; end;
  declare
    who uuid[] := (select fin.trip_crew(t) from public.trips t where t.id=trip);
    picked jsonb := (select jsonb_build_array(jsonb_build_object('task_id',id)) from public.service_orders where number=14);
    result jsonb;
  begin
    begin
      perform public.fin_stay_decide(gen_random_uuid()::text,sid,'task',picked,null,'{}',gps->>'review_version');
      raise exception 'empty crew accepted';
    exception when sqlstate '22023' then assert sqlerrm like '%исполнител%' or sqlerrm like '%missing_crew%'; end;
    result := public.fin_stay_decide(gen_random_uuid()::text,sid,'task',picked,null,who,gps->>'review_version');
    assert (result->>'presence_hours')::numeric=3.583;
    draft:=public.fin_trip_accept_preview(trip);
    assert gps->>'review_version'<>draft->>'review_version';
    assert (draft->'person_hours'->>((picked#>>'{0,task_id}')||'|'||who[1]))::numeric=3.583;
    assert not exists(select from jsonb_array_elements(draft->'issues') i where i->>'kind'='missing_crew');
    raise sqlstate 'ZZ001';
  exception when sqlstate 'ZZ001' then null; end;
end $review$;

-- Journal, GPS review and acceptance must agree for real reconstructed
-- visits. Raw points and earlier manager/engineer decisions must survive.
do $fragments$
declare
  trip uuid; ids uuid[]; gps jsonb; snap jsonb; draft jsonb; n integer;
begin
  for trip in select t.id from public.trips t where t.deleted_at is null
    and dlight_private.responsibility_manager('trip',t.id)
    and exists(select from fin.gps_fragment_ids(t.id))
  loop
    ids:=array(select fin.gps_fragment_ids(trip));
    select count(*) into n from public.trip_stays where trip_id=trip;
    assert not exists(select from public.trip_stays where id=any(ids)
      and (status<>'detected' or manual_origin or mgr_at is not null or eng_at is not null
        or presence_evidence is not null or task_allocations_explicit));
    snap:=public.trip_journal_read(trip);
    gps:=public.fin_gps_review_view(trip);
    draft:=fin.trip_settlement_draft(trip,null);
    assert jsonb_array_length(snap->'stays')=n-cardinality(ids);
    assert not exists(select from jsonb_array_elements(snap->'stays') r where (r->>'id')::uuid=any(ids));
    assert (gps#>>'{counts,total}')::int=n-cardinality(ids);
    -- The tab may have kept a raw fragment and still have a current token.
    begin
      perform public.fin_stay_decide(gen_random_uuid()::text,ids[1],'ignore','[]',null,null,gps->>'review_version');
      raise exception 'decision accepted on a nested GPS fragment';
    exception when sqlstate 'PT409' then
      assert sqlerrm like 'Интервал уже входит%';
    end;
    assert gps->>'review_version'=fin.review_version(trip);
    assert not exists(select from fin.stay_decisions where stay_id=any(ids));
    assert not exists(select from jsonb_array_elements(gps->'stays') r where (r->>'id')::uuid=any(ids));
    assert (draft->>'stays_undecided')::int=(select count(*) from jsonb_array_elements(gps->'stays') r
      where r#>>'{split,state}'='undecided');
  end loop;
end $fragments$;


-- Recreate a draft inside a subtransaction, then discard it before golden fixtures.
do $launch$
declare
  trip uuid := (select id from public.trips where number=4 and deleted_at is null);
  cid uuid := (select id from fin.trip_circles where trip_id=trip and state='fixed');
  task uuid := (select task_id from fin.trip_circles where id=cid);
  launches integer := (select count(*) from fin.plan_history where trip_id=trip and kind='launch');
  rev integer;
begin
  begin
    update public.trips set status='planned',started_at=null,finished_at=null where id=trip;
    update fin.trip_plans set state='draft',launched_at=null where trip_id=trip returning revision into rev;
    update fin.trip_circles set state='draft',fixed_at=null where trip_id=trip and state='fixed';
    begin
      update public.trips set status='in_progress' where id=trip;
      raise exception 'status without snapshot allowed';
    exception when sqlstate '55000' then assert sqlerrm like '%план%' or sqlerrm like '%plan_required%'; end;
    begin
      update fin.trip_circles set route_km=0,route_source='manual' where trip_id=trip and state='draft';
      perform public.trip_start(trip);
      raise exception 'incomplete circle allowed';
    exception when sqlstate '55000' then assert sqlerrm like '%круг%' or sqlerrm like '%incomplete_circle%'; end;
    begin
      perform public.fin_circle_save(gen_random_uuid()::text,trip,task,
        (select revision from fin.trip_circles where id=cid),'{"reset_router_km":true}');
      assert (select route_km=303.62 and route_source='router' from fin.trip_circles where id=cid);
      begin
        perform public.fin_trip_launch(gen_random_uuid()::text,trip,rev,true);
        raise exception 'stale plan launched after circle edit';
      exception when serialization_failure then null; end;
      raise sqlstate 'ZZ001';
    exception when sqlstate 'ZZ001' then null; end;
    begin
      perform public.fin_trip_launch(gen_random_uuid()::text,trip,rev,true);
      assert (select state='running' and launched_at is not null from fin.trip_plans where trip_id=trip);
      raise sqlstate 'ZZ001';
    exception when sqlstate 'ZZ001' then null; end;
    assert public.trip_start(trip)='started';
    assert public.trip_start(trip)='wrong_status';
    assert (select state='running' and launched_at is not null and route_km_snapshot>0 from fin.trip_plans where trip_id=trip);
    assert (select count(*)=launches+1 from fin.plan_history where trip_id=trip and kind='launch');
    raise sqlstate 'ZZ001';
  exception when sqlstate 'ZZ001' then null; end;
end $launch$;

-- Historic cases exercise the full RPC chain only in a subtransaction.
-- Data here are test inputs and must never drive a real acceptance.
do $journey$
declare
  trip uuid := (select id from public.trips where number=11 and deleted_at is null);
  task uuid := (select id from public.service_orders where number=12);
  job uuid := (select job_id from public.service_orders where id=task);
  person uuid; wid uuid;
  draft jsonb := public.fin_trip_accept_preview(trip);
  op text:=gen_random_uuid()::text;
  sd integer;
  ver text:=draft->>'review_version';
  body jsonb;
  rev integer;
  settled jsonb;
begin
  begin
    settled := public.fin_trip_accept(op,trip,0,'{}',ver);
    assert settled=public.fin_trip_accept(op,trip,0,'{}',ver);
    select revision into strict sd from fin.trip_settlements where trip_id=trip;
    select profile_id into strict person from fin.task_presence where task_id=task and trip_id=trip and hours=4.550;
    select cw.work_id into strict wid from fin.trip_circle_works cw join fin.trip_circles c on c.id=cw.circle_id
      where c.trip_id=trip and c.task_id=task and c.state<>'cancelled' order by cw.work_id limit 1;
    assert fin.distribute_by_norms(task,trip)='[]'::jsonb;
    select (public.fin_task_fact_view(task)->>'fact_revision')::int into rev;
    body := jsonb_build_array(jsonb_build_object('work_id',wid,'hours',jsonb_build_object(person,4.551),'done',true,'reason','Тест ручного назначения'));
    begin
      perform public.fin_work_fact_save(gen_random_uuid()::text,task,trip,body,'[]',rev,null);
      raise exception '0.001 h overdraw allowed';
    exception when sqlstate '22023' then assert sqlerrm like '%больше%' or sqlerrm like '%person_limit%'; end;
    body := jsonb_set(body,array['0','hours',person::text],'4.549'::jsonb);
    perform public.fin_work_fact_save(gen_random_uuid()::text,task,trip,body,'[]',rev,null);
    assert (public.fin_task_fact_view(task)->>'remainder_hours')::numeric=0.001;
    begin
      perform public.fin_task_close(gen_random_uuid()::text,task,null,rev+1);
      raise exception '0.001 h remainder lost';
    exception when sqlstate '22023' then assert sqlerrm like '%распределено%' or sqlerrm like '%reason_required%'; end;
    body := jsonb_set(body,array['0','hours',person::text],'4.550'::jsonb);
    perform public.fin_work_fact_save(gen_random_uuid()::text,task,trip,body,'[]',rev+1,null);
    perform public.fin_task_close(gen_random_uuid()::text,task,'Проверка итога',rev+2);
    assert (select (r#>>'{fact,man_hours}')::numeric=4.55 and (r->>'closed')::boolean
      from jsonb_array_elements(public.fin_request_view(job)#>'{plan_fact,tasks}') r where r->>'task_id'=task::text);
    begin
      perform public.fin_trip_income_correct(gen_random_uuid()::text,trip,sd,'{"km":1}','Проверка блокировки');
      raise exception 'changed income after closure';
    exception when sqlstate '55000' then assert sqlerrm like '%закрыто%' or sqlerrm like '%task_closed%'; end;
    begin
      perform public.fin_task_reopen(gen_random_uuid()::text,task,' ');
      raise exception 'reopen without reason';
    exception when sqlstate '22023' then assert sqlerrm like '%причин%' or sqlerrm like '%reason_required%'; end;
    perform public.fin_task_reopen(gen_random_uuid()::text,task,'Проверка повторного открытия');
    assert (public.fin_task_fact_view(task)->>'fact_revision')::int=rev+3;
    assert not (public.fin_task_economics_view(task)->>'closed')::boolean;
    raise sqlstate 'ZZ001';
  exception when sqlstate 'ZZ001' then null; end;
  assert not exists(select from fin.trip_settlements where trip_id=trip);
end $journey$;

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

  update fin.trip_settlements set income_delta='{"km":500,"per_diem":300}'::jsonb where trip_id=trip;
  split := fin.trip_split(trip);
  assert (select array_agg((x->>'income_delta_km')::numeric) from jsonb_array_elements(split)x)=array[133.93,110.12,160.71,95.24];
  assert (select array_agg((x->>'income_delta_per_diem')::numeric) from jsonb_array_elements(split)x)=array[231.50,29.73,21.42,17.35];

  select id into strict circle from fin.trip_circles where trip_id=trip and task_id=task and state='draft';
  insert into fin.task_works(task_id,title,position,labor_hours,norm_hours) values(task,'Seal',1,6,6) returning id into w1;
  insert into fin.task_works(task_id,title,position,labor_hours,norm_hours) values(task,'Test',2,3,3) returning id into w2;
  insert into fin.task_works(task_id,title,position,labor_hours,norm_hours) values(task,'Other trip',3,10,10) returning id into outside;
  insert into fin.task_materials(task_id,work_id,title,qty_plan) values(task,outside,'Outside material',1) returning id into material;
  insert into fin.trip_circle_works(circle_id,work_id) values(circle,w1),(circle,w2);
  insert into fin.task_presence(trip_id,task_id,profile_id,hours) values(trip,task,person,6.29);
  assert fin.distribute_by_norms(task,trip)='[]'::jsonb;
  insert into fin.task_work_crew(work_id,profile_id) values(w1,person),(w2,person);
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
  insert into fin.task_materials(task_id,work_id,title,qty_plan) values(task,w1,'Shared',3) returning id into material;
  body:=jsonb_build_array(jsonb_build_object('material_id',material,'work_id',w1,'qty',1),
                          jsonb_build_object('material_id',material,'work_id',w2,'qty',2));
  perform public.fin_work_fact_save(gen_random_uuid()::text,task,trip,'[]',body,0,null);
  assert (select count(*)=2 and sum(qty)=3 from fin.material_usage where material_id=material and trip_id=trip);
  assert (select count(*)=2 and sum((m#>>'{plan,qty}')::numeric)=3 and sum((m#>>'{fact,qty}')::numeric)=3
          from jsonb_array_elements(fin.task_plan_fact(task)->'works') w
          cross join lateral jsonb_array_elements(w->'materials') m where m->>'id'=material::text);
end $golden$;

-- GPS editor. Anonymous fixtures, no writes to historical trips.
do $gps_edit$
declare
 t public.trips; d jsonb; leg jsonb; k text; e jsonb; out_doc jsonb; next_leg jsonb;
 ev jsonb; intervals jsonb; iv jsonb; reverse_route jsonb; second jsonb;
begin
 assert not has_table_privilege('authenticated','fin.gps_edit_log','select');
 assert not has_function_privilege('anon','public.gps_edit_apply(uuid,text,integer,jsonb,text,text)','execute');
 assert has_function_privilege('authenticated','public.gps_edit_preview(uuid,text,integer,jsonb)','execute');
 t.id:=gen_random_uuid();t.fact_km:=300.4;t.fact_km_source:='track';
 t.started_at:='2026-12-03T08:00Z';t.finished_at:='2026-12-03T20:00Z';
 leg:='{"kind":"road","km":219,"fromTs":"2026-12-03T12:30Z","toTs":"2026-12-03T14:00Z","gapFromTs":"2026-12-03T11:00Z","gapToTs":"2026-12-03T14:00Z",
        "fromPt":{"lat":48,"lng":33},"toPt":{"lat":48.02,"lng":33},"line":[[33,48],[34,48],[33,48.02]]}';
 d:=jsonb_build_object('km',300.4,'verdict','чисто','presence','{"version":1,"usable":true,"motion_intervals":[]}'::jsonb,
    'segments',jsonb_build_array('{"kind":"track","km":81.4}'::jsonb,leg));
 k:=fin.gps_leg_id(leg);
 assert fin.gps_risk(leg);
 e:=jsonb_build_object('parts','[]'::jsonb,'road',jsonb_build_object('key',k,'mode','route',
     'line','[[33,48],[33.127,48.01],[33,48.02]]'::jsonb,'via','[[33.127,48.01]]'::jsonb,'km',19,'sec',1200));
 out_doc:=fin.gps_calculate(t,d,e);
 next_leg:=out_doc#>'{track,segments,1}';
 assert next_leg->'gps_original'=leg and fin.gps_leg_id(next_leg)=k;
 assert next_leg->'line'=e#>'{road,line}' and out_doc#>'{track,segments,0}'=d#>'{segments,0}';
 assert (out_doc#>>'{summary,km}')::numeric=100.4 and (out_doc#>>'{summary,fact_km}')::numeric=100.4;
 assert out_doc#>>'{summary,stay_id}' is null;
 assert fin.gps_path(next_leg,'{"mode":"reset"}',d,1)=leg;
 t.fact_km:=104;t.fact_km_source:='odometer';
 second:=leg||'{"fromTs":"2026-12-03T15:00Z","toTs":"2026-12-03T16:00Z","km":12}'::jsonb;
 out_doc:=fin.gps_calculate(t,jsonb_set(d,'{segments,2}',second),e);
 assert out_doc#>'{track,segments,2}'=second and (out_doc#>>'{summary,km}')::numeric=112.4;
 assert (out_doc#>>'{summary,fact_km}')::numeric=104;
 begin
  perform fin.gps_calculate(t,d,jsonb_set(e,'{road,sec}','6000'));
  raise exception 'Impossible duration accepted';
 exception when raise_exception then assert sqlerrm like 'Путь не помещается%'; end;
 begin
  perform fin.gps_calculate(t,jsonb_set(d,'{segments,2}',leg),e);
  raise exception 'Ambiguous leg accepted';
 exception when sqlstate 'PT409' then null; end;
 ev:='{"gps_intervals":[{"from":"2026-12-03T10:00Z","to":"2026-12-03T10:40Z"}],
       "recovery_parts":[{"key":"a","side":"before","from":"2026-12-03T09:45Z","to":"2026-12-03T10:00Z"},
                         {"key":"b","side":"after","from":"2026-12-03T10:40Z","to":"2026-12-03T11:00Z"}]}';
 intervals:=dlight_private.presence_intervals(ev,'{"a":5,"b":10}');
 assert dlight_private.interval_minutes(intervals)=55;
 assert (intervals#>>'{1,from}')::timestamptz='2026-12-03T09:55Z'::timestamptz and
        (intervals#>>'{2,to}')::timestamptz='2026-12-03T10:50Z'::timestamptz;
 -- A five-minute translation keeps both ends of the recovered interval.
 iv:=fin.gps_retime('[{"source":"ors","from":"2026-12-03T10:00Z","to":"2026-12-03T10:30Z"}]',
       '2026-12-03T10:00Z','2026-12-03T10:30Z','2026-12-03T10:05Z','2026-12-03T10:35Z');
 assert dlight_private.interval_minutes(iv)=30 and (iv#>>'{0,from}')::timestamptz='2026-12-03T10:05Z'::timestamptz
   and (iv#>>'{0,to}')::timestamptz='2026-12-03T10:35Z'::timestamptz;
 -- Anonymised shape of the three consecutive fixes before the December gap.
 reverse_route:=fin.gps_reverse('{"segments":[
   {"kind":"track","km":1.36566481,"fromTs":"2026-12-03T11:42:37Z","toTs":"2026-12-03T11:46:43Z","fromPt":{"lat":48.029,"lng":33},"toPt":{"lat":48.018,"lng":33.007}},
   {"kind":"track","km":1.94114648,"fromTs":"2026-12-03T11:46:43Z","toTs":"2026-12-03T11:50:53Z","fromPt":{"lat":48.018,"lng":33.007},"toPt":{"lat":48.005,"lng":33}},
   {"kind":"track","km":0.55973862,"fromTs":"2026-12-03T11:50:53Z","toTs":"2026-12-03T11:52:31Z","fromPt":{"lat":48.005,"lng":33},"toPt":{"lat":48,"lng":33}},
   {"kind":"road","km":176.0003,"gapFromTs":"2026-12-03T11:52:31Z","fromTs":"2026-12-03T13:00:14.900Z","toTs":"2026-12-03T15:52:37Z","fromPt":{"lat":48,"lng":33},"toPt":{"lat":48.029,"lng":33}}
 ]}',3);
 assert round((reverse_route->>'km')::numeric,2)=3.87;
end $gps_edit$;

-- Only generated ids and reserved negative fixture numbers are used here.
-- No live trip is a target. Exercise the public API with the actual DB role.
do $gps_control$
declare
 task_id uuid:=gen_random_uuid(); admin_id uuid; engineer_id uuid;
 t uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); k text; src text; e jsonb; d jsonb; a jsonb; b jsonb; ans jsonb;
 start_at timestamptz:='2026-12-03T11:00Z'; end_at timestamptz:='2026-12-03T14:00Z';
 version text; rev integer; op text:=gen_random_uuid()::text;
begin
 select id into admin_id from public.profiles where active and role='admin' order by id limit 1;
 select id into engineer_id from public.profiles where active and role='engineer' order by id limit 1;
 assert admin_id is not null;
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 insert into public.service_orders(id,number,title) overriding system value
 values(task_id,-9223372036854775000,'Контрольная задача GPS');
 insert into public.trips(id,number,service_order_id,started_at,finished_at,workbench_revision,status,fact_km,fact_km_source)
 overriding system value values(t,-9223372036854775000,task_id,start_at-interval '3 hours',end_at,1,'finished',300.4,'track');
 src:=dlight_private.trip_position_digest(t,end_at);
 e:='{"gps_intervals":[{"from":"2026-12-03T10:00Z","to":"2026-12-03T11:00Z"}],"recovery_parts":[{"key":"part","from":"2026-12-03T11:00Z","to":"2026-12-03T12:30Z","gap_from":"2026-12-03T11:00Z","gap_to":"2026-12-03T14:00Z","side":"after","minutes":90}]}';
 insert into public.trip_stays(id,trip_id,stay_from,stay_to,presence_evidence,status,recovery_key,recovery_acceptance,minutes_mgr,accepted_intervals)
 values(s,t,start_at-interval '1 hour',start_at+interval '90 minutes',e,'approved','site','{"part":90}',150,dlight_private.presence_intervals(e,'{"part":90}'));
 d:='{"trackKm":81.4,"roadKm":219,"lineKm":0,"km":300.4,"verdict":"чисто","segments":[{"kind":"track","km":81.4,"fromTs":"2026-12-03T08:00Z","toTs":"2026-12-03T10:00Z"},{"kind":"road","km":219,"fromPt":{"lat":48,"lng":33},"toPt":{"lat":48.02,"lng":33},"fromTs":"2026-12-03T12:30Z","toTs":"2026-12-03T14:00Z","gapFromTs":"2026-12-03T11:00Z","gapToTs":"2026-12-03T14:00Z","ms":5400000,"driveSeconds":5400,"line":[[33,48],[34,48],[33,48.02]]}],"presence":{"source_to":"2026-12-03T14:00Z","version":1,"usable":true,"stays":[],"motion_intervals":[{"source":"ors","from":"2026-12-03T12:30Z","to":"2026-12-03T14:00Z"}]}}';
 d:=jsonb_set(d,'{presence,source_digest}',to_jsonb(src));
 insert into public.trip_tracks(trip_id,km,data) values(t,300.4,d);
 k:=fin.gps_leg_id(d->'segments'->1);
 assert jsonb_array_length(fin.gps_issues(t))=1;
 version:=fin.review_version(t);
 select workbench_revision into rev from public.trips where id=t;
 assert public.fin_gps_review_view(t)#>>'{editor,legs,0,key}'=k;
 e:=jsonb_build_object('road',jsonb_build_object('key',k,'mode','manual','km',19,'source','Путевой лист','confirmed',true),
  'stay_id',s,'parts','[{"key":"part","from":"2026-12-03T11:00Z","to":"2026-12-03T12:00Z"}]'::jsonb);
 if engineer_id is not null then
 perform set_config('request.jwt.claim.sub',engineer_id::text,true);
 begin perform public.fin_gps_review_view(t);raise exception 'engineer finance';exception when insufficient_privilege then null;end;
 begin perform public.gps_edit_preview(t,version,rev,e);raise exception 'role';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 end if;
 begin perform public.fin_trip_accept('accept-risk',t,0,'{}',version);raise exception 'risk not blocked';
 exception when sqlstate '55000' then assert sqlerrm like 'Сначала проверьте%';end;
 begin perform public.gps_edit_preview(t,version,rev,jsonb_set(e,'{parts,0,from}','"2026-12-03T10:55Z"'));raise exception 'gps overlap';
 exception when raise_exception then assert sqlerrm like 'Границы стоянки%';end;
 set local role authenticated;
 a:=public.gps_edit_preview(t,version,rev,e);
 reset role;
 begin perform public.gps_edit_apply(t,version,rev,jsonb_set(e,'{road,km}','23'),op,a->>'preview');raise exception 'forged edit';
 exception when sqlstate 'PT409' then null;end;
 assert not exists(select from fin.gps_edit_log where trip_id=t);
 insert into fin.trip_settlements(trip_id,fact_days,fact_nights,fact_km,people_count) values(t,1,0,300.4,1);
 begin perform public.gps_edit_apply(t,version,rev,e,op,a->>'preview');raise exception 'settled';
 exception when sqlstate '55000' then null;end;
 delete from fin.trip_settlements where trip_id=t;
 a:=public.gps_edit_preview(t,version,rev,e);
 assert (a#>>'{summary,km}')::numeric=100.4;
 assert (a#>>'{summary,minutes}')::numeric=120;
 assert (select data=d from public.trip_tracks where trip_id=t);
 set local role authenticated;
 ans:=public.gps_edit_apply(t,version,rev,e,op,a->>'preview');
 assert ans=public.gps_edit_apply(t,version,rev,e,op,a->>'preview');
 assert ans=public.gps_edit_result(t,op);
 reset role;
 assert (select count(*)=1 from fin.gps_edit_log where trip_id=t);
 assert (select fact_km=100.4 from public.trips where id=t);
 assert (public.fin_trip_accept_preview(t,0)->>'fact_km')::numeric=100.4;
 assert (select status='detected' from public.trip_stays where id=s);
 assert (select data#>>'{segments,1,line}' is null and (data#>>'{presence,drive_minutes}')::numeric=120 from public.trip_tracks where trip_id=t);
 assert fin.gps_issues(t)='[]';
 begin perform public.gps_edit_preview(t,version,rev,e); raise exception 'stale';exception when sqlstate 'PT409' then null;end;
 rev:=(ans->>'trip_revision')::int;
 b:=dlight_private.track_rebuild_save(t,rev,end_at,src,d,null,null,null);
 assert b->>'gps_preserved'='true' and b->>'gps_conflict'='false';
 assert (select fact_km=100.4 from public.trips where id=t);
 b:=dlight_private.track_rebuild_save(t,rev,end_at,src,jsonb_set(d,'{segments,1,line,1,0}','34.1'),null,null,null);
 assert b->>'gps_conflict'='true' and fin.gps_issues(t)#>>'{0,kind}'='gps_change';
 assert (select km=100.4 from public.trip_tracks where trip_id=t);
 rev:=(b->>'revision')::int;
 begin perform public.fin_trip_accept('accept-conflict',t,0,'{}',fin.review_version(t));raise exception 'accept conflict';
 exception when sqlstate '55000' then assert sqlerrm like 'Сначала проверьте%';end;
 b:=dlight_private.track_rebuild_save(t,rev,end_at,src,d,null,null,null);
 assert b->>'gps_conflict'='false';
 rev:=(b->>'revision')::int;
 update public.trips set fact_km=104,fact_km_source='odometer' where id=t returning workbench_revision into rev;
 e:=jsonb_build_object('road',jsonb_build_object('key',k,'mode','reset'),'stay_id',s,'parts','[{"key":"part","reset":true}]'::jsonb);
 version:=fin.review_version(t);
 a:=public.gps_edit_preview(t,version,rev,e);
 ans:=public.gps_edit_apply(t,version,rev,e,gen_random_uuid()::text,a->>'preview');
 assert (select fact_km=104 from public.trips where id=t);
 assert (select km=300.4 and data->'segments'=d->'segments' from public.trip_tracks where trip_id=t);
 assert not exists(select from fin.gps_edit_state where trip_id=t);
 rev:=(ans->>'trip_revision')::int;
 version:=fin.review_version(t);
 e:=jsonb_build_object('road',jsonb_build_object('key',k,'mode','defer'),'parts','[]'::jsonb);
 a:=public.gps_edit_preview(t,version,rev,e);
 assert a#>>'{summary,pending}'='true';
 ans:=public.gps_edit_apply(t,version,rev,e,gen_random_uuid()::text,a->>'preview');
 assert (select fact_km=104 from public.trips where id=t);
 assert fin.gps_issues(t)#>>'{0,kind}'='gps_road';
end $gps_control$;
rollback;
