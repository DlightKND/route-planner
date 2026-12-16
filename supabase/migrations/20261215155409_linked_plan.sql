-- Financial and operational boundary for request -> task <-> trip.
-- No backdating of historical baselines. Only the first live transition records v1.
-- Compare the same public amounts on both sides of the cutover. Any mismatch
-- aborts the entire migration, including new triggers and rate snapshots.
create temporary table linked_plan_before on commit drop as
 select o.id, coalesce(cl.result,fin.task_economics(o.id)) as amounts
 from public.service_orders o join public.jobs j on j.id=o.job_id
 left join fin.task_closures cl on cl.task_id=o.id where j.deleted_at is null;

create table fin.flow_versions (
 job_id uuid not null, version integer not null, kind text not null,
 actor uuid, recorded_at timestamptz not null default now(), reason text not null,
 previous jsonb, snapshot jsonb not null, primary key(job_id,version)
);
create table fin.flow_rates (
 scope_kind fin.terms_scope_kind not null, scope_id uuid not null,
 terms jsonb not null, primary key(scope_kind,scope_id)
);
-- Rates for saved facts must survive an edit (fin_work_fact_save replaces rows).
create table fin.flow_fact_rates (
 work_id uuid references fin.task_works(id) on delete cascade, trip_id uuid,
 terms jsonb not null, labor_cost numeric not null,
 unique nulls not distinct (work_id,trip_id)
);
create table fin.flow_departures (
 trip_id uuid primary key references public.trips(id) on delete cascade,
 vehicle_id uuid not null, departed_at timestamptz not null, session_id uuid not null
);
alter table fin.work_plan_rates add column protected_hours numeric not null default 0,
 add column protected_income numeric not null default 0;
alter table fin.flow_versions enable row level security;
alter table fin.flow_rates enable row level security;
alter table fin.flow_fact_rates enable row level security;
alter table fin.flow_departures enable row level security;
revoke all on fin.flow_versions,fin.flow_rates,fin.flow_fact_rates,fin.flow_departures from public,anon,authenticated;

-- Keep the existing inheritance and warranty algorithm as the single source
-- of candidate prices. A future circle can inherit new terms even when its
-- task's labour has already started.
alter function fin.resolve_terms(fin.terms_scope_kind,uuid) rename to flow_live_terms;
do $$
declare src text;
begin
 src:=pg_get_functiondef('fin.flow_live_terms(fin.terms_scope_kind,uuid)'::regprocedure);
 execute replace(src,'fin.resolve_terms(','fin.flow_live_terms(');
 src:=pg_get_functiondef('fin.resolve_circle_terms(uuid,uuid[],uuid)'::regprocedure);
 execute replace(src,'fin.resolve_terms(','fin.flow_live_terms(');
end $$;

create function fin.resolve_terms(p_kind fin.terms_scope_kind,p_id uuid)
returns jsonb language plpgsql stable set search_path='' as $$
declare frozen jsonb; live jsonb; c fin.trip_circles;
begin
 select terms into frozen from fin.flow_rates where scope_kind=p_kind and scope_id=p_id;
 if found then return frozen||'{"locked":true}'::jsonb; end if;
 live:=fin.flow_live_terms(p_kind,p_id);
 if p_kind='circle' then
   select * into c from fin.trip_circles where id=p_id and state='fixed';
   if found then
     return live||jsonb_build_object('locked',true,'payer_profile_id',c.payer_profile_id,
       'payer_name',(select name from fin.tariff_profiles where id=c.payer_profile_id),
       'warranty',c.warranty,'km_rate',c.km_rate_snapshot,'day_rate',c.day_rate_snapshot,'night_rate',c.night_rate_snapshot);
   end if;
 end if;
 return live;
end $$;

create function fin.flow_pin_task(tid uuid) returns void language plpgsql set search_path='' as $$
declare w record; t jsonb; r numeric;
begin
 insert into fin.flow_rates values ('task',tid,fin.flow_live_terms('task',tid)) on conflict do nothing;
 for w in select id from fin.task_works where task_id=tid order by id loop
   t:=fin.flow_live_terms('work',w.id);
   insert into fin.work_plan_rates(work_id,work_rate,labor_cost)
     values(w.id,(t->>'effective_work_rate')::numeric,coalesce((fin.current_cost_rates()).labor_cost,0))
     on conflict do nothing;
   select work_rate into r from fin.work_plan_rates where work_id=w.id;
   insert into fin.flow_rates values ('work',w.id,t||jsonb_build_object('effective_work_rate',r)) on conflict do nothing;
 end loop;
end $$;

create function fin.flow_fact_capture() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into fin.flow_fact_rates values(new.work_id,new.trip_id,fin.resolve_terms('work',new.work_id),
 coalesce((select labor_cost from fin.work_plan_rates where work_id=new.work_id),(fin.current_cost_rates()).labor_cost,0))
 on conflict do nothing;
 return new;
end $$;
-- Preserve the exact rates used by the former live fact calculator at cutover.
insert into fin.flow_fact_rates
 select w,t,fin.resolve_terms('work',w),coalesce((fin.current_cost_rates()).labor_cost,0)
 from (select work_id w,trip_id t from fin.work_facts union select work_id,trip_id from fin.material_usage) f
 where w is not null;
create trigger flow_fact_capture before insert on fin.work_facts for each row execute function fin.flow_fact_capture();
create trigger flow_material_capture before insert on fin.material_usage for each row execute function fin.flow_fact_capture();

-- Preserve the original calculators (including revenue overrides). Refuse a
-- different upstream body instead of installing an incomplete modification.
do $$
declare src text; a text; b text;
begin
 src:=pg_get_functiondef('fin.work_fact_money(uuid)'::regprocedure);
 a:='v_rate := round(coalesce((v_terms';
 b:='v_revenue := coalesce(v_f.revenue_override';
 if strpos(src,a)=0 or strpos(src,b)=0 then raise exception 'Unexpected work_fact_money'; end if;
 execute replace(replace(src,a,$q$
 v_terms:=coalesce((select terms from fin.flow_fact_rates where work_id=v_f.work_id and trip_id is not distinct from v_f.trip_id),v_terms);
 $q$||a),b,$q$
 v_cost:=coalesce((select labor_cost from fin.flow_fact_rates where work_id=v_f.work_id and trip_id is not distinct from v_f.trip_id),v_cost);
 $q$||b);
 src:=pg_get_functiondef('fin.material_money(uuid)'::regprocedure);
 a:='v_unit_sale := fin.material_unit_sale';
 if strpos(src,a)=0 then raise exception 'Unexpected material_money'; end if;
 execute replace(src,a,$q$
 v_terms:=coalesce((select terms from fin.flow_fact_rates where work_id=v_u.work_id and trip_id is not distinct from v_u.trip_id),v_terms);
 $q$||a);
 src:=pg_get_functiondef('fin.work_plan(uuid)'::regprocedure);
 a:='v_plan_revenue := round(v_plan_man_hours * v_rate, 2);';
 if strpos(src,a)=0 then raise exception 'Unexpected work_plan'; end if;
 execute replace(src,a,$q$
 select round(coalesce(r.protected_income,0)+greatest(0,v_plan_man_hours-coalesce(r.protected_hours,0))*v_rate,2)
 into v_plan_revenue from (select 1) stub left join fin.work_plan_rates r on r.work_id=p_work_id;
 $q$);
end $$;

create function fin.flow_snapshot(jid uuid) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('terms',fin.resolve_terms('job',jid),
   'plan',fin.request_plan_fact(jid)->'plan',
   'tasks',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'number',o.number,'status',o.status,
     'title',o.title,'revision',o.revision,'terms',fin.resolve_terms('task',o.id),
     'plan',coalesce(cl.result->'plan',fin.task_economics(o.id)->'plan'),
     'works',(select jsonb_agg(fin.work_plan(w.id) order by w.id) from fin.task_works w where w.task_id=o.id),
     'materials',(select jsonb_agg(to_jsonb(m) order by m.id) from fin.task_materials m where m.task_id=o.id),
     'circles',(select jsonb_agg((to_jsonb(c)-'layout_pieces'-'updated_at')||
       jsonb_build_object('number',t.number,'status',t.status,'accepted',s.trip_id is not null,
         'works',(select jsonb_agg(cw.work_id order by cw.work_id) from fin.trip_circle_works cw where cw.circle_id=c.id))
       order by c.id) from fin.trip_circles c join public.trips t on t.id=c.trip_id
       left join fin.trip_settlements s on s.trip_id=t.id
       where c.task_id=o.id and c.state<>'cancelled' and t.deleted_at is null and t.status<>'cancelled'))
     order by o.number,o.id) from public.service_orders o left join fin.task_closures cl on cl.task_id=o.id
     where o.job_id=jid and o.status<>'cancelled'),'[]'::jsonb))
$$;

create function fin.flow_baseline(jid uuid) returns void language plpgsql set search_path='' as $$
begin
 if exists(select from fin.flow_versions where job_id=jid) then return; end if;
 insert into fin.flow_versions(job_id,version,kind,actor,reason,snapshot)
 values(jid,1,'start',auth.uid(),'Первый запуск',fin.flow_snapshot(jid)) on conflict do nothing;
end $$;

-- Exclude a deliberately cancelled circle even if its old planner link remains.
create function fin.flow_members(tid uuid) returns setof uuid language sql stable set search_path='' as $$
 select c.task_id from fin.trip_circles c where c.trip_id=tid and c.state<>'cancelled'
 union
 select l.order_id from public.trip_service_orders l where l.trip_id=tid
 and not exists(select from fin.trip_circles c where c.trip_id=tid and c.task_id=l.order_id)
$$;

create function fin.flow_trips(oid uuid) returns setof uuid language sql stable set search_path='' as $$
 select c.trip_id from fin.trip_circles c where c.task_id=oid and c.state<>'cancelled'
 union
 select l.trip_id from public.trip_service_orders l where l.order_id=oid
 and not exists(select from fin.trip_circles c where c.trip_id=l.trip_id and c.task_id=oid)
$$;

create function fin.flow_close_issue(jid uuid) returns text language sql stable set search_path='' as $$
 select coalesce(
  (select 'Сначала закройте задание №'||o.number from public.service_orders o
   where o.job_id=jid and o.status not in ('completed','cancelled') order by o.number limit 1),
  (select 'Сначала примите выезд №'||t.number from public.service_orders o
   cross join lateral fin.flow_trips(o.id) x(id) join public.trips t on t.id=x.id
   where o.job_id=jid and t.deleted_at is null and t.status<>'cancelled'
     and (t.status<>'done' or not exists(select from fin.trip_settlements s where s.trip_id=t.id))
   order by t.number limit 1))
$$;

-- Lock the same parent rows as tariff changes. Re-read state after waiting.
create function fin.flow_job_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare issue text;
begin
 if new.status='in_progress' and (tg_op='INSERT' or old.status is distinct from new.status) then
   perform fin.flow_baseline(new.id);
 elsif tg_op='UPDATE' and (new.status is distinct from old.status or new.deleted_at is distinct from old.deleted_at) then
   if new.status='done' then
     issue:=fin.flow_close_issue(new.id);
     if issue is not null then raise exception '%',issue; end if;
   end if;
   if (new.status in ('open','planned','cancelled') or new.deleted_at is not null)
    and exists(select from public.service_orders o where o.job_id=new.id and o.status in ('in_progress','paused','review')) then
    raise exception 'Сначала завершите начатые задания заявки №%',new.number;
   end if;
 end if;
 return new;
end $$;
create trigger flow_job_guard after insert or update of status,deleted_at on public.jobs
 for each row execute function fin.flow_job_guard();

create function fin.flow_order_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare j public.jobs; busy bigint;
begin
 if tg_op='UPDATE' and old.status=new.status and old.job_id is not distinct from new.job_id
    and old.lead_engineer is not distinct from new.lead_engineer then return new; end if;
 if tg_op='UPDATE' and old.job_id is not null and old.job_id is distinct from new.job_id and
    (old.status not in ('assigned','draft') or exists(select from fin.flow_trips(old.id))) then
    raise exception 'Нельзя перенести начатое или связанное задание в другую заявку';
 end if;
 if new.job_id is not null then
   select * into j from public.jobs where id=new.job_id and deleted_at is null for update;
   if (not found or j.status in ('done','cancelled')) and new.status not in ('completed','cancelled') then
     raise exception 'Заявка закрыта или недоступна. Сначала откройте заявку';
   end if;
 end if;
 if new.status<>'in_progress' or new.lead_engineer is null then
   perform 1 from public.trips where id in (select fin.flow_trips(new.id)) order by id for update;
   select t.number into busy from fin.flow_trips(new.id) x(id) join public.trips t on t.id=x.id
     where t.status='in_progress' and t.deleted_at is null limit 1;
   if found then raise exception 'Задание №% обязательно для активного выезда №%. Сначала завершите маршрут или измените состав',new.number,busy; end if;
 end if;
 if new.status='in_progress' then
   if j.id is null or new.lead_engineer is null or new.date_from is null or new.date_to is null
     or not exists(select from fin.task_works where task_id=new.id) then
     raise exception 'Задание №% требует заявку, ответственного, период и работы',new.number;
   end if;
   if j.status<>'in_progress' then
     update public.jobs set status='in_progress' where id=j.id;
   end if;
   perform fin.flow_pin_task(new.id);
 elsif new.status='completed' and not exists(select from fin.task_closures where task_id=new.id) then
   raise exception 'Закрывайте задание через приёмку факта';
 end if;
 return new;
end $$;
create trigger flow_order_guard after insert or update of status,job_id,lead_engineer on public.service_orders
 for each row execute function fin.flow_order_guard();

-- Keep order_access, owner intervention, crew, schedule and revision checks.
do $$
declare src text:=pg_get_functiondef('dlight_private.order_transition(uuid,integer,text,text)'::regprocedure);
 a text:='if p_status = ''in_progress'' and o.job_id is not null and request_state = ''open'' then';
begin
 if strpos(src,a)=0 or strpos(src,'Сначала подготовь заявку')=0 then raise exception 'Unexpected order_transition'; end if;
 execute replace(src, a||chr(10)||'    raise exception ''Сначала подготовь заявку: переведи её в «Запланирована» или «В работе»'';',
 $q$if p_status = 'in_progress' and request_state in ('open','planned') and exists(
   select from public.jobs where id=o.job_id and owner_id=auth.uid() and curator_id is distinct from auth.uid()) then
   perform dlight_private.record_status_intervention('job',o.job_id,'in_progress',p_reason);$q$);
end $$;

create function fin.flow_assert_trip(tid uuid) returns void language plpgsql set search_path='' as $$
declare bad bigint;
begin
 perform 1 from public.service_orders where id in (select fin.flow_members(tid)) order by id for update;
 select o.number into bad from fin.flow_members(tid) x(id)
 join public.service_orders o on o.id=x.id left join public.jobs j on j.id=o.job_id
 where o.status<>'in_progress' or o.lead_engineer is null or j.status is distinct from 'in_progress' or j.deleted_at is not null
 order by o.number limit 1;
 if found then raise exception 'Проверьте состав выезда. Задание №% и его заявка должны быть в работе',bad; end if;
end $$;
create function fin.flow_trip_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare dep fin.flow_departures;
begin
 if new.status='in_progress' and (tg_op='INSERT' or old.status<>'in_progress') then
   perform fin.flow_assert_trip(new.id);
   select * into dep from fin.flow_departures where trip_id=new.id for update;
   if found then
     if dep.vehicle_id<>new.vehicle_id or dep.departed_at is distinct from new.started_at then
       raise exception 'Согласуйте время старта по GPS в карточке выезда';
     end if;
     update public.trip_tracking_sessions set start_source='depot_exit',actual_started_at=dep.departed_at
      where id=dep.session_id and trip_id=new.id;
     insert into public.vehicle_positions(vehicle_id,trip_id,ts,lat,lng,speed,status,moving,mileage)
      select p.vehicle_id,new.id,p.ts,p.lat,p.lng,p.speed,p.status,p.status='moving',null
      from public.trip_tracking_points p where p.session_id=dep.session_id and p.ts>=dep.departed_at
      on conflict(vehicle_id,ts) do nothing;
     delete from fin.flow_departures where trip_id=new.id;
   end if;
 elsif new.status='cancelled' or new.deleted_at is not null or (tg_op='UPDATE' and old.vehicle_id is distinct from new.vehicle_id) then
   delete from fin.flow_departures where trip_id=new.id;
 end if;
 return new;
end $$;
create trigger zz_flow_trip_guard after insert or update of status,vehicle_id,deleted_at on public.trips
 for each row execute function fin.flow_trip_guard();

-- An abandoned tracking session must not supply the departure of a later trip.
create function fin.flow_session_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' or new.state in ('cancelled','reassigned','closed')
   or old.vehicle_id is distinct from new.vehicle_id or old.trip_id is distinct from new.trip_id then
   delete from fin.flow_departures where session_id=old.id and trip_id=old.trip_id;
 end if;
 return null;
end $$;
create trigger flow_session_guard after delete or update of state,vehicle_id,trip_id on public.trip_tracking_sessions
 for each row execute function fin.flow_session_guard();

create function fin.flow_link_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select from public.trips where id=new.trip_id and status='in_progress' and deleted_at is null for update) then
   perform fin.flow_assert_trip(new.trip_id);
 end if;
 return new;
end $$;
create trigger zz_flow_link after insert or update of order_id,trip_id on public.trip_service_orders
 for each row execute function fin.flow_link_guard();
create trigger zz_flow_circle after insert or update of task_id,trip_id,state on fin.trip_circles
 for each row execute function fin.flow_link_guard();

-- Keep automatic departures for unlinked trips and confirmed, fully ready
-- plans. A blocked launch rolls back only its own subtransaction, never the
-- telemetry point or the armed session. Never write engineer time here.
create function fin.flow_gps_start(tid uuid,sid uuid,vid uuid,departed timestamptz)
returns boolean language plpgsql set search_path='' as $$
declare rev int;
begin
 if not exists(select from fin.flow_members(tid)) then return false; end if;
 if exists(select from fin.flow_departures where trip_id=tid) then return true; end if;
 begin
   select revision into rev from fin.trip_plans where trip_id=tid and vehicle_confirmed and state='draft';
   if found and not exists(select from public.trips t where t.vehicle_id=vid and t.status='in_progress' and t.deleted_at is null) then
     perform fin.flow_assert_trip(tid);
     update public.trips set started_at=departed where id=tid and vehicle_id=vid and status in ('planned','assigned');
     if found then
       insert into fin.flow_departures values(tid,vid,departed,sid);
       perform fin.freeze_trip_plan(tid,rev,true);
       return true;
     end if;
   end if;
 exception when others then
   raise log 'GPS departure pending for trip %, SQLSTATE %',tid,sqlstate;
 end;
 insert into fin.flow_departures values(tid,vid,departed,sid) on conflict do nothing;
 return true;
end $$;
do $$
declare src text:=pg_get_functiondef('public.vehicle_depot_track()'::regprocedure);
 a text:='and candidate_count=1 and sess.trip_id=candidate.id then';
begin
 if strpos(src,a)=0 then raise exception 'Unexpected GPS trigger'; end if;
 execute replace(src,a,a||$q$
   if fin.flow_gps_start(sess.trip_id,sess.id,new.vehicle_id,coalesce(ds.depot_outside_since,new.ts)) then return new; end if;
 $q$);
end $$;

-- Existing work is pinned without assigning historical dates or altering
-- a single status, settlement, closure, or already captured work rate.
do $$
declare t record;
begin
 for t in select o.id from public.service_orders o join public.jobs j on j.id=o.job_id
  where j.deleted_at is null and o.status in ('in_progress','paused','review','completed','cancelled')
 loop perform fin.flow_pin_task(t.id); end loop;
end $$;

-- Keep a fixed circle's own rates during a scheduling-only replan.
-- The explicit price operation above is the only way to change inherited
-- transport rates, including when two customers share the same vehicle.
do $$
declare src text:=pg_get_functiondef('fin.circle_compute(uuid,uuid,uuid,uuid[],numeric,numeric,date,text)'::regprocedure);
 a text:='v_income := fin.circle_income(';
begin
 if strpos(src,a)=0 then raise exception 'Unexpected circle_compute'; end if;
 execute replace(src,a,$q$
 if exists(select from fin.trip_circles where id=p_circle_id and state='fixed') then
   select km_rate_snapshot,day_rate_snapshot,night_rate_snapshot,payer_profile_id,warranty
   into v_km_rate,v_day_rate,v_night_rate,v_payer_id,v_warranty
   from fin.trip_circles where id=p_circle_id;
 end if;
 $q$||a);
end $$;
create function fin.flow_added_work() returns trigger language plpgsql security definer set search_path='' as $$
declare t jsonb; parent jsonb;
begin
 select terms into parent from fin.flow_rates where scope_kind='task' and scope_id=new.task_id;
 if found then
   t:=fin.flow_live_terms('work',new.id);
   t:=t|| (parent-array['scope_id','scope_kind','local','inherited','origin_label','is_overridden']);
   insert into fin.flow_rates values ('work',new.id,t) on conflict do nothing;
   insert into fin.work_plan_rates(work_id,work_rate,labor_cost)
     values(new.id,(t->>'effective_work_rate')::numeric,coalesce((fin.current_cost_rates()).labor_cost,0)) on conflict do nothing;
 end if;
 return new;
end $$;
create trigger flow_added_work after insert on fin.task_works for each row execute function fin.flow_added_work();


-- Limit a price change to a request. Never call trip-wide share recalculation
-- for a price edit: kilometres, hours and other customers' shares are unchanged.
create function fin.flow_price_circle(cid uuid, reprice boolean) returns boolean language plpgsql set search_path='' as $$
declare c fin.trip_circles; a jsonb; k numeric; d numeric; n numeric; inc jsonb;
begin
 select * into c from fin.trip_circles where id=cid;
 if not found or c.state='cancelled' or (c.state='fixed' and not reprice) then return false; end if;
 a:=fin.flow_live_terms('circle',cid);
 k:=coalesce((a#>>'{local,special_rate}')::numeric,(a->>'km_rate')::numeric,0);
 d:=(a->>'day_rate')::numeric; n:=(a->>'night_rate')::numeric;
 inc:=fin.circle_income(c.route_km,c.days,c.nights,c.people_count,k,d,n);
 if (c.km_rate_snapshot,c.day_rate_snapshot,c.night_rate_snapshot,c.income_total,c.payer_profile_id,c.warranty)
   is not distinct from (k,d,n,(inc->>'total')::numeric,(a->>'payer_profile_id')::uuid,(a->>'warranty')::boolean) then return false; end if;
 update fin.trip_circles set km_rate_snapshot=k,day_rate_snapshot=d,night_rate_snapshot=n,
   payer_profile_id=(a->>'payer_profile_id')::uuid,warranty=(a->>'warranty')::boolean,
   income_km=(inc->>'km')::numeric,income_per_diem=(inc->>'per_diem')::numeric,
   income_lodging=(inc->>'lodging')::numeric,income_total=(inc->>'total')::numeric,
   revision=revision+1,updated_by=auth.uid(),updated_at=now() where id=cid;
 return true;
end $$;

create function fin.flow_price_task(tid uuid) returns void language plpgsql set search_path='' as $$
declare w record; h numeric; a jsonb; rate numeric; oldrate fin.work_plan_rates;
begin
 if exists(select from fin.payment_terms where scope_kind='task' and scope_id=tid
    and (payer_profile_id is not null or warranty is true or special_rate is not null)) then return; end if;
 update fin.flow_rates set terms=fin.flow_live_terms('task',tid) where scope_kind='task' and scope_id=tid;
 for w in select id from fin.task_works where task_id=tid and status='planned'
   and not exists(select from fin.payment_terms where scope_kind='work' and scope_id=fin.task_works.id
     and (payer_profile_id is not null or warranty is true or special_rate is not null))
   and not exists(select from fin.work_facts f where f.work_id=fin.task_works.id and f.revenue_override is not null)
   order by id loop
   select * into oldrate from fin.work_plan_rates where work_id=w.id;
   select coalesce(sum(x.hours),0) into h from fin.work_facts f join fin.work_fact_hours x on x.work_fact_id=f.id where f.work_id=w.id;
   if h>0 and h>=(fin.work_plan(w.id)->>'plan_man_hours')::numeric then continue; end if;
   a:=fin.flow_live_terms('work',w.id); rate:=(a->>'effective_work_rate')::numeric;
   update fin.work_plan_rates set work_rate=rate,
     protected_hours=greatest(h,protected_hours),
     protected_income=protected_income+round(greatest(h-protected_hours,0)*oldrate.work_rate,2)
     where work_id=w.id;
   update fin.flow_rates set terms=a where scope_kind='work' and scope_id=w.id;
 end loop;
end $$;

-- Keep the read-only state of the existing payment form aligned with the
-- write checks. An active job still has the two replan choices.
do $$
declare src text:=pg_get_functiondef('public.fin_terms_read(text,uuid)'::regprocedure);
 a text:='''editable'', v_editable,';
begin
 if strpos(src,a)=0 then raise exception 'Unexpected fin_terms_read'; end if;
 execute replace(src,a,$q$'editable', v_editable and
   case when v_kind='job' then v_status not in ('done','cancelled')
     when v_kind='circle' then not exists(
       select from fin.trip_circles c join public.service_orders o on o.id=c.task_id
       join public.jobs j on j.id=o.job_id where c.id=p_scope_id
       and (o.status in ('review','completed','cancelled') or j.status in ('done','cancelled')))
     else v_status in ('assigned','draft') and not coalesce((v_resolved->>'locked')::boolean,false)
       and not exists(select from public.service_orders o join public.jobs j on j.id=o.job_id
         where o.id=v_access_id and j.status in ('done','cancelled'))
   end,$q$);
end $$;

-- Existing clients use the same pricing boundary; only this private implementation
-- performs the actual upsert/revision check/audit.
alter function public.fin_terms_set(text,text,uuid,integer,boolean,uuid,numeric,text) set schema fin;
revoke all on function fin.fin_terms_set(text,text,uuid,integer,boolean,uuid,numeric,text) from public,anon,authenticated;

create function fin.flow_reprice(jid uuid, p jsonb, started boolean, op text) returns jsonb
language plpgsql set search_path='' as $$
declare o record; c record; changed uuid[]:='{}'; tid uuid; ver int; reason text:=btrim(coalesce(p->>'reason',''));
begin
 -- Keep legacy drafts that already have a fact frozen. A common task is
 -- processed once, independently of the number of journeys.
 for o in select id from public.service_orders where job_id=jid and (status not in ('draft','assigned')
   or exists(select from fin.work_facts where task_id=public.service_orders.id)
   or exists(select from fin.trip_circles where task_id=public.service_orders.id and state='fixed')) loop
   perform fin.flow_pin_task(o.id);
 end loop;
 perform fin.fin_terms_set(op,'job',jid,(p->>'revision')::int,(p->>'warranty')::boolean,
    (p->>'payer_profile_id')::uuid,(p->>'special_rate')::numeric,reason);
 if started then
   for o in select id from public.service_orders where job_id=jid and status in ('in_progress','paused')
     and not exists(select from fin.task_closures where task_id=public.service_orders.id) loop
     perform fin.flow_price_task(o.id);
   end loop;
 end if;
 for c in select x.* from fin.trip_circles x join public.service_orders so on so.id=x.task_id
   join public.trips t on t.id=x.trip_id
   where so.job_id=jid and so.status not in ('review','completed','cancelled')
     and t.deleted_at is null and t.status in ('planned','assigned','in_progress')
     and (x.state='draft' and t.status<>'in_progress' or started and x.state='fixed' and t.status='in_progress')
     and not exists(select from fin.trip_settlements s where s.trip_id=x.trip_id)
     and not exists(select from fin.task_closures cl where cl.task_id=so.id)
     and not exists(select from fin.payment_terms pt where
      ((pt.scope_kind='circle' and pt.scope_id=x.id) or (pt.scope_kind='task' and pt.scope_id=so.id))
      and (pt.warranty is true or pt.payer_profile_id is not null or (pt.scope_kind='circle' and pt.special_rate is not null)))
   order by x.trip_id,x.id loop
   if fin.flow_price_circle(c.id,started) then changed:=array_append(changed,c.id); end if;
 end loop;
 for tid in select distinct trip_id from fin.trip_circles where id=any(changed) loop
   update fin.trip_plans set revision=revision+1,updated_at=now(),updated_by=auth.uid(),
     plan_version=plan_version+case when state='running' then 1 else 0 end
    where trip_id=tid returning plan_version into ver;
   if exists(select from fin.trip_plans where trip_id=tid and state='running') then
     update fin.trip_circles set plan_version=ver where trip_id=tid and id=any(changed);
     insert into fin.plan_history(trip_id,plan_version,kind,reason,snapshot,created_by)
     values(tid,ver,'replan',reason,fin.trip_snapshot_payload(tid),auth.uid());
   end if;
 end loop;
 return fin.flow_snapshot(jid);
end $$;

create function fin.flow_quote(s jsonb) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('total',s#>'{plan,income}','cost',s#>'{plan,cost}',
   'rows',coalesce((select jsonb_agg(a order by a->>'key') from (
    select jsonb_build_object('key','w'||(w->>'id'),'label','№'||(o->>'number')||' · '||(w->>'title'),
      'qty',(w->>'plan_man_hours')::numeric,'unit','ч','amount',w->'plan_revenue') a
     from jsonb_array_elements(s->'tasks') o cross join lateral jsonb_array_elements(nullif(o->'works','null')) w
    union all
    select jsonb_build_object('key','m'||(o->>'id'),'label','№'||(o->>'number')||' · Материалы','amount',o#>'{plan,materials_sale}')
     from jsonb_array_elements(s->'tasks') o where (o#>>'{plan,materials_sale}')::numeric>0
    union all
    select jsonb_build_object('key',(c->>'id')||k,'label','Выезд №'||(c->>'number')||' · №'||(o->>'number')||' · '||label,
      'amount',c->k,'qty',qty,'unit',unit)
     from jsonb_array_elements(s->'tasks') o cross join lateral jsonb_array_elements(nullif(o->'circles','null')) c
     cross join lateral (values('income_km','Дорога',(c->>'route_km')::numeric,'км'),
       ('income_per_diem','Суточные',(c->>'days')::numeric*(c->>'people_count')::numeric,'дн.'),
       ('income_lodging','Ночлег',(c->>'nights')::numeric*(c->>'people_count')::numeric,'ноч.')) a(k,label,qty,unit)
     where qty>0
   ) lines),'[]'::jsonb))
$$;

create function public.fin_price_change(p_job uuid,p_terms jsonb,p_mode text default 'preview',
 p_token text default null,p_operation_id text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor_id uuid:=fin.require_role(array['admin']); j public.jobs; prev jsonb; nxt jsonb; res jsonb;
 before_quote jsonb; planned jsonb; full_quote jsonb; token text; locked boolean; why text; ver int;
 payload jsonb:=jsonb_build_object('job',p_job,'terms',p_terms,'mode',p_mode,'token',p_token);
begin
 if p_mode is null or p_mode not in ('preview','planned','started','legacy') or p_terms is null then raise exception 'Неверный режим тарифа'; end if;
 select * into j from public.jobs where id=p_job and deleted_at is null for update;
 if not found then raise exception 'Заявка не найдена'; end if;
 if p_mode<>'preview' then
   res:=fin.op_replay(p_operation_id,'fin_price_change',payload);
   if res is not null then return res; end if;
 end if;
 if j.status in ('done','cancelled') then raise exception 'Закрытая заявка защищена'; end if;
 perform 1 from public.service_orders where job_id=p_job order by id for update;
 perform 1 from fin.task_works w join public.service_orders o on o.id=w.task_id where o.job_id=p_job order by w.id for update of w;
 perform 1 from public.trips where id in (select x from public.service_orders o cross join lateral fin.flow_trips(o.id) x where o.job_id=p_job)
   order by id for update;
 perform 1 from fin.trip_circles c join public.service_orders o on o.id=c.task_id where o.job_id=p_job order by c.id for update of c;
 perform 1 from fin.tariff_profiles order by id for share;
 locked:=j.status='in_progress' or exists(select from public.service_orders o where o.job_id=p_job and
   (o.status not in ('draft','assigned','cancelled') or exists(select from fin.trip_circles c where c.task_id=o.id and c.state='fixed')));
 if p_mode='legacy' and locked then raise exception 'План зафиксирован. Сравните варианты смены тарифа в заявке'; end if;
 prev:=fin.flow_snapshot(p_job);
 token:=md5(jsonb_build_array(prev,p_terms-'reason',j.status,
   (select jsonb_agg(to_jsonb(tp) order by tp.id) from fin.tariff_profiles tp),
   (select jsonb_agg(to_jsonb(f) order by f.task_id) from fin.task_fact_state f join public.service_orders o on o.id=f.task_id where o.job_id=p_job),
   (select max(version) from fin.flow_versions where job_id=p_job))::text);
 if p_mode='preview' then
   -- Isolated subtransactions use exactly the same pricing engine as commit.
   -- Roll back all side effects, including audit and idempotency records.
   before_quote:=fin.flow_quote(prev);
   begin
     planned:=fin.flow_quote(fin.flow_reprice(p_job,p_terms,false,gen_random_uuid()::text));
     raise sqlstate 'PZ001';
   exception when sqlstate 'PZ001' then null; end;
   if locked then
     begin
       full_quote:=fin.flow_quote(fin.flow_reprice(p_job,p_terms||'{"reason":"Предпросмотр"}',true,gen_random_uuid()::text));
       raise sqlstate 'PZ001';
     exception when sqlstate 'PZ001' then null; end;
   end if;
   return jsonb_build_object('token',token,'locked',locked,'before',before_quote,'planned',planned,'started',full_quote);
 end if;
 if p_mode<>'legacy' and p_token is distinct from token then raise exception 'План изменён. Повторите сравнение тарифа' using errcode='40001'; end if;
 why:=btrim(coalesce(p_terms->>'reason',''));
 if p_mode='started' and length(why)<5 then raise exception 'Укажите причину перепланирования (от 5 символов)'; end if;
 nxt:=fin.flow_reprice(p_job,p_terms,p_mode='started',gen_random_uuid()::text);
 select coalesce(max(version),0)+1 into ver from fin.flow_versions where job_id=p_job;
 if locked then
   insert into fin.flow_versions(job_id,version,kind,reason,actor,previous,snapshot)
    values(p_job,ver,p_mode,coalesce(nullif(why,''),'Изменение тарифа для запланированного'),actor_id,prev,nxt);
 end if;
 res:=public.fin_terms_read('job',p_job)||jsonb_build_object('change',fin.flow_quote(nxt));
 return fin.op_record(p_operation_id,'fin_price_change',payload,res);
end $$;

create function public.fin_terms_set(p_operation_id text,p_scope_kind text,p_scope_id uuid,p_revision integer,
 p_warranty boolean,p_payer_profile_id uuid,p_special_rate numeric,p_reason text default '')
returns jsonb language plpgsql security definer set search_path='' as $$
declare tid uuid; o public.service_orders; res jsonb; c record; u uuid:=fin.require_role(array['admin']);
begin
 if p_scope_kind='job' then
   return public.fin_price_change(p_scope_id,jsonb_build_object('revision',p_revision,'warranty',p_warranty,
     'payer_profile_id',p_payer_profile_id,'special_rate',p_special_rate,'reason',p_reason),'legacy',null,p_operation_id);
 end if;
 tid:=(fin.resolve_terms(p_scope_kind::fin.terms_scope_kind,p_scope_id)->>'task_id')::uuid;
 select * into o from public.service_orders where id=tid for update;
 if o.status in ('completed','review','cancelled') or (p_scope_kind<>'circle' and
   (o.status in ('in_progress','paused') or exists(select from fin.flow_rates where scope_kind='task' and scope_id=tid)))
   or exists(select from public.jobs where id=o.job_id and status in ('cancelled','done')) then
   raise exception 'Условия зафиксированы. Для изменения плана откройте тариф заявки';
 end if;
 res:=fin.fin_terms_set(p_operation_id,p_scope_kind,p_scope_id,p_revision,p_warranty,p_payer_profile_id,p_special_rate,p_reason);
 for c in select id from fin.trip_circles where task_id=tid and state='draft' loop
   if fin.flow_price_circle(c.id,false) then
     update fin.trip_plans set revision=revision+1 where trip_id=(select trip_id from fin.trip_circles where id=c.id);
   end if;
 end loop;
 return res;
end $$;


-- A single launch covers exactly the member set, including several requests.
-- An engineer can start assigned tasks within existing permissions, never
-- appoint a lead, release a draft, or return submitted work from review.
create function public.fin_launch_group(p_trip uuid,p_token text default null,
 p_assignments jsonb default '{}',p_reason text default '',p_operation_id text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=fin.require_role(array['admin','logist','engineer']);
 t public.trips; o public.service_orders; j public.jobs; dep fin.flow_departures;
 payload jsonb:=jsonb_build_array(p_trip,p_token,p_assignments,p_reason);
 tasks jsonb:='[]'; jobs jsonb:='[]'; crew jsonb; problems text[]:='{}';
 needs_reason boolean; mgr boolean; rev int; token text; lead uuid; res jsonb; v text; n int:=0;
begin
 select * into t from public.trips where id=p_trip and deleted_at is null for update;
 if not found or not coalesce(dlight_private.responsibility_access('trip',p_trip),false) then raise exception 'Выезд недоступен'; end if;
 if p_operation_id is not null then
   res:=fin.op_replay(p_operation_id,'fin_launch_group',payload);
   if res is not null then return res; end if;
   if p_token is null then raise exception 'Сначала проверьте состав'; end if;
 end if;
 if t.status not in ('planned','assigned') then raise exception 'Выезд уже запущен или закрыт'; end if;
 select * into dep from fin.flow_departures where trip_id=p_trip and vehicle_id=t.vehicle_id for update;
 select revision into rev from fin.trip_plans where trip_id=p_trip for update;
 perform 1 from public.vehicles where id=t.vehicle_id for update;
 perform 1 from fin.trip_circles where trip_id=t.id order by id for update;
 perform 1 from fin.task_works where task_id in (select fin.flow_members(p_trip)) order by id for update;
 if exists(select from fin.trip_circles where trip_id=t.id and state='draft' and route_km<=0) then
    problems:=array_append(problems,'Проверьте расстояние и маршрут каждого круга во вкладке «План/факт»');
 end if;
 needs_reason:=coalesce(t.owner_id=uid and t.curator_id is distinct from uid,false);
 if exists(select from fin.flow_members(p_trip)) then
   if t.vehicle_id is null then problems:=array_append(problems,'Выберите автомобиль'); end if;
   if t.date_from is null or t.date_to is null then problems:=array_append(problems,'Заполните даты выезда'); end if;
   if cardinality(fin.trip_crew(t))=0 then problems:=array_append(problems,'Назначьте команду выезда'); end if;
   if coalesce((t.route_plan->>'km')::numeric,(select route_km_snapshot from fin.trip_plans where trip_id=p_trip),0)<=0 then
     problems:=array_append(problems,'Рассчитайте маршрут выезда'); end if;
 end if;
 if exists(select from public.trips b where b.id<>t.id and b.vehicle_id=t.vehicle_id and b.status='in_progress' and b.deleted_at is null) then
   problems:=array_append(problems,'Автомобиль уже в активном выезде');
 end if;
 for j in select * from public.jobs where id in (select job_id from public.service_orders where id in (select fin.flow_members(p_trip))) order by id for update loop
   jobs:=jobs||jsonb_build_object('id',j.id,'number',j.number,'status',j.status,
     'other',(select coalesce(jsonb_agg(number order by number),'[]') from public.service_orders
     where job_id=j.id and id not in (select fin.flow_members(p_trip)) and status in ('draft','assigned') and dlight_private.order_access(id)));
   if j.deleted_at is not null or j.status in ('cancelled','done') then problems:=array_append(problems,'Закрытая заявка №'||j.number); end if;
   if j.owner_id=uid and j.curator_id is distinct from uid and j.status<>'in_progress' then needs_reason:=true; end if;
 end loop;
 for o in select * from public.service_orders where id in (select fin.flow_members(p_trip)) order by id for update loop
   mgr:=coalesce(dlight_private.responsibility_manager('order',o.id),false);
   if o.job_id is null then problems:=array_append(problems,'Нужна заявка для задания №'||o.number); end if;
   if o.status in ('cancelled','completed','review') then problems:=array_append(problems,'Проверьте статус задания №'||o.number); end if;
   if o.date_from is null or o.date_to is null then problems:=array_append(problems,'Заполните период задания №'||o.number); end if;
   if not exists(select from fin.task_works where task_id=o.id and status='planned') then problems:=array_append(problems,'Добавьте работы в задание №'||o.number); end if;
   if not mgr and (o.status='draft' or o.lead_engineer is null or not coalesce(dlight_private.order_access(o.id),false)) then
     problems:=array_append(problems,'Задание №'||o.number||' должен подготовить диспетчер');
   end if;
   if o.status<>'in_progress' then
     n:=n+1;
     if o.owner_id=uid and o.curator_id is distinct from uid then needs_reason:=true; end if;
   end if;
   tasks:=tasks||jsonb_build_object('id',o.id,'number',o.number,'job_id',o.job_id,'title',o.title,'status',o.status,
     'revision',o.revision,'lead',o.lead_engineer,'can_assign',mgr,
     'person',(select full_name from public.profiles where id=o.lead_engineer));
 end loop;
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',full_name) order by full_name,id),'[]') into crew
 from public.profiles where active and id=any(fin.trip_crew(t));
 token:=md5(jsonb_build_array(jobs,tasks,rev,t.workbench_revision,t.vehicle_id,dep.departed_at,crew,
   (select jsonb_agg(jsonb_build_array(id,revision,state) order by id) from fin.trip_circles where trip_id=p_trip),
   (select jsonb_agg(jsonb_build_array(w.id,w.revision,w.status) order by w.id) from fin.task_works w where w.task_id in (select fin.flow_members(p_trip))),
   (select jsonb_agg(jsonb_build_array(id,revision) order by id) from fin.tariff_profiles),
   (select jsonb_agg(jsonb_build_array(id,revision) order by id) from fin.payment_terms where scope_id in
    (select fin.flow_members(p_trip) union select job_id from public.service_orders where id in (select fin.flow_members(p_trip)))))::text);
 if p_operation_id is null then
   return jsonb_build_object('token',token,'number',t.number,'jobs',jobs,'tasks',tasks,'count',n,'crew',crew,
     'vehicle',coalesce((select nullif(concat_ws(' · ',nullif(name,''),nullif(plate,'')),'') from public.vehicles where id=t.vehicle_id),t.vehicle_label),'revision',rev,
     'problems',problems,'needs_reason',needs_reason,'departed',dep.departed_at);
 end if;
 if p_token is distinct from token then raise exception 'Состав изменён другим диспетчером. Откройте проверку заново' using errcode='40001'; end if;
 if cardinality(problems)>0 then raise exception '%',array_to_string(problems,' · '); end if;
 if needs_reason and length(btrim(coalesce(p_reason,'')))<5 then raise exception 'Укажите причину вмешательства'; end if;
 for o in select * from public.service_orders where id in (select fin.flow_members(p_trip)) order by id loop
   if o.lead_engineer is null then
     lead:=(p_assignments->>o.id::text)::uuid;
     if not coalesce(lead=any(fin.trip_crew(t)),false) or not exists(select from public.profiles where id=lead and active)
       or not coalesce(dlight_private.responsibility_manager('order',o.id),false) then raise exception 'Выберите ответственного за задание №%',o.number; end if;
     insert into public.service_order_history(order_id,actor_id,reason,snapshot)
       values(o.id,uid,'Назначение при запуске выезда №'||t.number,dlight_private.order_snapshot(o.id));
     update public.service_orders set lead_engineer=lead,engineer_ids=case when lead=any(engineer_ids) then engineer_ids else array_append(engineer_ids,lead) end,
       revision=revision+1,updated_at=now() where id=o.id returning * into o;
   end if;
   if o.status='draft' then o.revision:=dlight_private.order_transition(o.id,o.revision,'assigned',p_reason); end if;
   if o.status<>'in_progress' then perform dlight_private.order_transition(o.id,o.revision,'in_progress',p_reason); end if;
 end loop;
 perform fin.flow_assert_trip(p_trip);
 if dep.departed_at is not null then update public.trips set started_at=dep.departed_at where id=p_trip; end if;
 if t.owner_id=uid and t.curator_id is distinct from uid then
   perform dlight_private.record_status_intervention('trip',p_trip,'in_progress',p_reason);
 end if;
 -- A missing link, failed route validation or stale revision aborts every transition.
 v:=public.trip_start(p_trip);
 if v is distinct from 'started' then raise exception 'Запуск отклонён. Обновите выезд'; end if;
 return fin.op_record(p_operation_id,'fin_launch_group',payload,jsonb_build_object('status',v,'count',n));
end $$;


-- Return a role-filtered graph, never arbitrary snapshots through the API.
create function public.fin_flow_overview(p_kind text,p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=fin.require_role(array['admin','engineer','logist']); money boolean:=fin.actor_role()='admin';
 ids uuid[]; trips uuid[]; jobs uuid[]; jid uuid; data jsonb; finplan jsonb; actual jsonb; terms jsonb;
 info jsonb; hist jsonb; locked boolean:=false; issue text; stat text; summary jsonb;
begin
 if p_kind is null or p_id is null or p_kind not in ('job','order','trip') or not coalesce(dlight_private.responsibility_access(p_kind,p_id),false)
    and not (p_kind='order' and coalesce(dlight_private.order_access(p_id),false)) then raise exception 'Нет доступа к карточке'; end if;
 select array_agg(id) into ids from public.service_orders o where
   (case p_kind when 'job' then job_id=p_id when 'order' then id=p_id else id in (select fin.flow_members(p_id)) end)
   and coalesce(dlight_private.order_access(id),false);
 jobs:=case when p_kind='job' then array[p_id] else array(select distinct job_id from public.service_orders where id=any(ids)
   and dlight_private.responsibility_access('job',job_id)) end;
 trips:=case when p_kind='trip' then array[p_id] else array(select distinct x from unnest(ids) i cross join lateral fin.flow_trips(i) x
   where dlight_private.responsibility_access('trip',x)) end;
 jid:=jobs[1];
 if p_kind='job' then
   select j.status,jsonb_build_object('description',j.notes,'client',c.name,'machine',concat_ws(' · ',e.model,nullif(e.serial,'')),
     'contact',c.contact_person,'phone',c.phone) into stat,info from public.jobs j left join public.clients c on c.id=j.client_id
     left join public.equipment e on e.id=j.equipment_id where j.id=p_id and j.deleted_at is null;
   if money then
     data:=fin.request_plan_fact(p_id); finplan:=data->'plan'; actual:=data->'fact'; terms:=fin.resolve_terms('job',p_id);
     issue:=fin.flow_close_issue(p_id);
   end if;
   locked:=stat in ('in_progress','done','cancelled') or exists(select from fin.flow_versions where job_id=p_id)
     or exists(select from public.service_orders o where o.job_id=p_id and
       (o.status not in ('draft','assigned','cancelled') or exists(select from fin.trip_circles c where c.task_id=o.id and c.state='fixed')));
 elsif p_kind='order' then
   select o.status,jsonb_build_object('description',coalesce(nullif(o.instructions,''),o.title),'lead',p.full_name,'client',c.name,
     'from',o.date_from,'to',o.date_to,'hours',(select sum((fin.work_plan(w.id)->>'plan_man_hours')::numeric) from fin.task_works w where w.task_id=o.id))
   into stat,info from public.service_orders o left join public.profiles p on p.id=o.lead_engineer
   left join public.jobs j on j.id=o.job_id left join public.clients c on c.id=j.client_id where o.id=p_id;
   if money then
     data:=coalesce((select result from fin.task_closures where task_id=p_id),fin.task_economics(p_id));
     finplan:=data->'plan'; terms:=fin.resolve_terms('task',p_id);
     if stat='completed' or exists(select from fin.work_facts where task_id=p_id) or exists(select from fin.material_usage where task_id=p_id)
       or exists(select from fin.trip_settlements where trip_id=any(trips)) then actual:=data->'fact'; end if;
   end if;
   locked:=exists(select from fin.flow_rates where scope_kind='task' and scope_id=p_id);
 else
   select t.status,jsonb_build_object('description',t.notes,'vehicle',coalesce(nullif(v.name,''),t.vehicle_label),
    'team',(select string_agg(full_name,', ' order by full_name) from public.profiles where id=any(fin.trip_crew(t))),
    'km',coalesce(nullif(t.route_plan->>'km','')::numeric,p.route_km_snapshot),
    'points',case when jsonb_typeof(t.route_stops)='array' then jsonb_array_length(t.route_stops) end,
    'departed',d.departed_at,'version',p.plan_version)
   into stat,info from public.trips t left join public.vehicles v on v.id=t.vehicle_id
   left join fin.trip_plans p on p.trip_id=t.id left join fin.flow_departures d on d.trip_id=t.id
   where t.id=p_id and t.deleted_at is null;
   locked:=stat in ('in_progress','finished','done');
   if money then
     data:=public.fin_trip_view(p_id);
     finplan:=jsonb_build_object('income',data#>'{plan_income,total}','cost',data#>'{plan_cost,total}');
     if exists(select from fin.trip_settlements where trip_id=p_id) then
       select jsonb_build_object('income',coalesce(sum((x->>'fact_income')::numeric),0),
         'cost',(select fact_cost->'total' from fin.trip_settlements where trip_id=p_id)) into actual from jsonb_array_elements(fin.trip_split(p_id)) x;
     end if;
     select jsonb_build_object('payer_name',string_agg(distinct tp.name,', '),'router',data->'router_km_sum','savings',data->'km_savings')
      into terms from fin.trip_circles c left join fin.tariff_profiles tp on tp.id=c.payer_profile_id where c.trip_id=p_id and c.state<>'cancelled';
     select jsonb_agg(jsonb_build_object('kind',h.kind,'reason',h.reason,'version',h.plan_version,'at',h.created_at,'by',pr.full_name,
       'plan',jsonb_build_object('income',(select sum((c->>'income_total')::numeric) from jsonb_array_elements(h.snapshot->'circles') c where c->>'state'<>'cancelled'),
         'cost',h.snapshot#>'{trip_plan,plan_cost_total}')) order by h.plan_version,h.created_at) into hist
     from fin.plan_history h left join public.profiles pr on pr.id=h.created_by where h.trip_id=p_id;
   end if;
 end if;
 if info is null then raise exception 'Карточка недоступна'; end if;
 if money and p_kind<>'trip' then
   select jsonb_agg(jsonb_build_object('version',h.version,'kind',h.kind,'at',h.recorded_at,'reason',h.reason,
     'by',p.full_name,'plan',case when p_kind='job' then h.snapshot->'plan' else
       (select obj->'plan' from jsonb_array_elements(h.snapshot->'tasks') obj where obj->>'id'=p_id::text) end,
     'previous',case when p_kind='job' then h.previous->'plan' else
       (select obj->'plan' from jsonb_array_elements(h.previous->'tasks') obj where obj->>'id'=p_id::text) end)
      order by h.version) into hist from fin.flow_versions h left join public.profiles p on p.id=h.actor where h.job_id=jid;
 end if;
 select jsonb_build_object(
   'jobs',(select jsonb_agg(jsonb_build_object('id',j.id,'number',j.number,'title',c.name,'detail',j.notes,'status',j.status)
      order by j.number) from public.jobs j left join public.clients c on c.id=j.client_id where j.id=any(jobs) and j.deleted_at is null),
   'tasks',(select jsonb_agg(jsonb_build_object('id',o.id,'number',o.number,'title',o.title,'status',o.status,'parent',o.job_id,
     'detail',coalesce(p.full_name,'Ответственный не назначен'),'missing',o.lead_engineer is null,
     'amount',case when money then coalesce(cl.result,fin.task_economics(o.id))#>'{plan,income}' end)
     order by o.number) from public.service_orders o left join public.profiles p on p.id=o.lead_engineer
     left join fin.task_closures cl on cl.task_id=o.id where o.id=any(ids)),
   'trips',(select jsonb_agg(jsonb_build_object('id',t.id,'number',t.number,'title',coalesce(nullif(v.name,''),t.vehicle_label),
     'status',t.status,'detail',t.date_from,'accepted',s.trip_id is not null,'departed',dep.departed_at,
     'amount',case when money then (select sum(c.income_total) from fin.trip_circles c where c.trip_id=t.id and c.task_id=any(ids) and c.state<>'cancelled') end)
     order by t.number) from public.trips t left join public.vehicles v on v.id=t.vehicle_id left join fin.trip_settlements s on s.trip_id=t.id
     left join fin.flow_departures dep on dep.trip_id=t.id where t.id=any(trips) and t.deleted_at is null),
   'works',case when p_kind='order' then (select jsonb_agg(jsonb_build_object('id',w.id,'title',w.title,'status',w.status,
     'detail',(a->>'plan_man_hours')||' чел·ч','amount',case when money then a->'plan_revenue' end) order by w.position,w.id)
      from fin.task_works w cross join lateral fin.work_plan(w.id) a where w.task_id=p_id) end
 ) into summary;
 return summary||jsonb_build_object('id',p_id,'status',stat,'info',info,'locked',locked,'money',money,'history',hist,
   'plan',finplan,'fact',actual,'terms',terms,'close_issue',issue,'job_id',jid);
end $$;

create function public.fin_flow_alerts() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform fin.require_role(array['admin','logist']);
 return jsonb_build_object(
   'gps',(select jsonb_agg(jsonb_build_object('id',t.id,'number',t.number,'departed',d.departed_at) order by d.departed_at)
      from fin.flow_departures d join public.trips t on t.id=d.trip_id where t.status in ('planned','assigned') and t.deleted_at is null),
   'review',(select jsonb_agg(jsonb_build_object('id',o.id,'number',o.number,'trip_id',t.id,'trip',t.number,'job',j.number) order by t.number,o.number)
      from public.trips t cross join lateral fin.flow_members(t.id) x(id) join public.service_orders o on o.id=x.id
      left join public.jobs j on j.id=o.job_id where t.deleted_at is null and t.status in ('done','finished') and o.status='draft'));
end $$;

do $$
declare fn regprocedure;
begin
 for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='fin' and (p.proname like 'flow\_%' or p.proname='resolve_terms')
 loop execute format('revoke all on function %s from public,anon,authenticated',fn); end loop;
end $$;
revoke all on function public.fin_flow_overview(text,uuid),public.fin_flow_alerts(),public.fin_price_change(uuid,jsonb,text,text,text),
 public.fin_launch_group(uuid,text,jsonb,text,text),public.fin_terms_set(text,text,uuid,integer,boolean,uuid,numeric,text) from public,anon,authenticated;
grant execute on function public.fin_flow_overview(text,uuid),public.fin_flow_alerts(),public.fin_price_change(uuid,jsonb,text,text,text),
 public.fin_launch_group(uuid,text,jsonb,text,text),public.fin_terms_set(text,text,uuid,integer,boolean,uuid,numeric,text) to authenticated;
do $$
declare changed integer;
begin
 with after_cutover as materialized (
   select o.id,coalesce(cl.result,fin.task_economics(o.id)) as amounts
   from public.service_orders o join public.jobs j on j.id=o.job_id
   left join fin.task_closures cl on cl.task_id=o.id where j.deleted_at is null
 )
 select count(*) into changed from pg_temp.linked_plan_before b full join after_cutover a using(id)
 where b.id is null or a.id is null
   or (b.amounts->'plan',b.amounts->'fact') is distinct from (a.amounts->'plan',a.amounts->'fact');
 if changed<>0 then raise exception 'Cutover cancelled: plan or fact differs on % task(s)',changed; end if;
end $$;
notify pgrst,'reload schema';
