-- Keep the existing RPCs, grants, revision checks and GPS editor. Fail
-- atomically if a predecessor has been changed out of sequence.
create function pg_temp.gps_v2(fn regprocedure,needle text,replacement text)
returns void language plpgsql set search_path='' as $$
declare src text:=pg_get_functiondef(fn);
begin
 if (length(src)-length(replace(src,needle,'')))/length(needle)<>1 then
    raise exception 'Unexpected definition of %',fn; end if;
 execute replace(src,needle,replacement);
end $$;

-- Existing manually edited tracks retain the digest used at their review.
create function dlight_private.gps_digest_v1(p_trip uuid,p_to timestamptz)
returns text language sql stable set search_path='' as $$
 select md5(coalesce(string_agg(p.ts::text||':'||p.lat::text||':'||p.lng::text||':'||coalesce(p.status::text,''),'|' order by p.ts,p.id),''))
 from public.vehicle_positions p where p.trip_id=p_trip and p.ts<=p_to and p.lat is not null and p.lng is not null
$$;
revoke all on function dlight_private.gps_digest_v1(uuid,timestamptz) from public,anon,authenticated;

create or replace function dlight_private.trip_position_digest(p_trip uuid,p_to timestamptz)
returns text language sql stable set search_path='' as $$
 select 'v2:'||md5(coalesce(string_agg(jsonb_build_array(extract(epoch from p.ts),p.lat,p.lng,p.status,p.speed,p.moving)::text,
  '|' order by p.ts,p.id),''))
 from public.vehicle_positions p where p.trip_id=p_trip and p.ts<=p_to and p.lat is not null and p.lng is not null
$$;

-- Prove a gap using raw messages, never the truncated client list of drops.
-- Every skipped fix must be impossible from the SAME last reliable anchor.
-- A road estimate or a "bad GPS" flag by itself is insufficient.
create function dlight_private.gps_clear_gap(tid uuid,a timestamptz,b timestamptz)
returns boolean language sql stable set search_path='' as $$
 select exists(
  select from public.vehicle_positions l join public.vehicle_positions r on r.trip_id=l.trip_id and r.ts=b
  cross join public.settings cfg
  where l.trip_id=tid and l.ts=a and b>a and cfg.id=true
    and public.km_between(l.lat,l.lng,r.lat,r.lng)*3600 <= coalesce(cfg.track_max_kmh,300)*extract(epoch from b-a)
    and not exists(
      select from public.vehicle_positions x where x.trip_id=tid and x.ts>a and x.ts<b
      and x.lat is not null and x.lng is not null
      and public.km_between(l.lat,l.lng,x.lat,x.lng)*3600 <= coalesce(cfg.track_max_kmh,300)*extract(epoch from x.ts-a)))
$$;
revoke all on function dlight_private.gps_clear_gap(uuid,timestamptz,timestamptz) from public,anon,authenticated;

select pg_temp.gps_v2('dlight_private.idle_stop_origin(uuid,timestamptz,float8,float8,jsonb,jsonb)',
 $a$select * into next_point from public.vehicle_positions where trip_id=p_trip and ts>event_at order by ts limit 1;$a$,
 $a$if not dlight_private.gps_clear_gap(p_trip,event_at,gap_to) then return false;end if;
 select * into next_point from public.vehicle_positions where trip_id=p_trip and ts=gap_to;$a$);
select pg_temp.gps_v2('dlight_private.idle_stop_origin(uuid,timestamptz,float8,float8,jsonb,jsonb)',
 $a$p.status='idle'$a$,$a$p.status='idle' and p.moving is not true and coalesce(p.speed,0)<=5$a$);

select pg_temp.gps_v2('dlight_private.validate_presence_evidence(uuid,timestamptz,float8,float8,jsonb)',
 $a$if exists(select 1 from (
    select ts,lead(ts) over(order by ts) next_ts from public.vehicle_positions
    where trip_id=p_trip and ts between a and b and public.km_between(lat,lng,p_lat,p_lng)*1000<=rad
   ) samples where next_ts>ts and next_ts-ts<=interval '5 minutes') then
    raise exception 'Достройка перекрывает наблюдаемые GPS-интервалы';
  end if;$a$,
 $a$if not dlight_private.gps_clear_gap(p_trip,g_from,g_to) then
    raise exception 'Достройка перекрывает наблюдаемые GPS-интервалы';
  end if;
  if p_e->>'algorithm'='2' and not exists(
    select from public.vehicle_positions l join public.vehicle_positions h on h.trip_id=l.trip_id and h.ts=g_to
    where l.trip_id=p_trip and l.ts=g_from
    and (r->>'side' not in ('after','between') or
       (l.moving is not true and l.status is distinct from 'moving' and coalesce(l.speed,0)<=5
        and public.km_between(l.lat,l.lng,p_lat,p_lng)*1000<=rad))
    and (r->>'side' not in ('before','between') or
       (h.moving is not true and h.status is distinct from 'moving' and coalesce(h.speed,0)<=5
        and public.km_between(h.lat,h.lng,p_lat,p_lng)*1000<=rad))
    and (r->>'side'<>'between' or public.km_between(l.lat,l.lng,h.lat,h.lng)<=.15)
    and exists(select from public.vehicle_positions w where w.trip_id=p_trip and w.ts>=g_from-interval '5 minutes' and w.ts<g_from)
    and exists(select from public.vehicle_positions w where w.trip_id=p_trip and w.ts>g_to and w.ts<=g_to+interval '5 minutes')
  ) then raise exception 'Опоры стоянки не подтверждены соседними GPS-сообщениями'; end if;$a$);

-- A client may not turn a drive inside a customer's search radius into
-- measured work. Hard outliers inside a cluster are checked against the
-- previous reliable fix, just as on the mileage pass.
create function dlight_private.gps_stationary(tid uuid,a timestamptz,b timestamptz)
returns boolean language plpgsql stable set search_path='' as $$
declare first_fix public.vehicle_positions; last_fix public.vehicle_positions; p public.vehicle_positions; nxt public.vehicle_positions;
 speed_limit numeric; outbound float8; inbound float8;
begin
 select coalesce(track_max_kmh,300) into speed_limit from public.settings where id;
 for p in select * from public.vehicle_positions where trip_id=tid and ts between a and b
   and lat is not null and lng is not null order by ts,id loop
  if last_fix.ts is not null and public.km_between(last_fix.lat,last_fix.lng,p.lat,p.lng)*3600 >
     speed_limit*extract(epoch from p.ts-last_fix.ts) then continue; end if;
  -- Check a possible isolated bounce with the next raw fix. A repeated
  -- observation or high telemetry speed corroborates the excursion.
  outbound:=public.km_between(last_fix.lat,last_fix.lng,p.lat,p.lng);
  if outbound>=1 and outbound*3600>=140*extract(epoch from p.ts-last_fix.ts)
     and p.ts-last_fix.ts<interval '3 minutes' then
    select * into nxt from public.vehicle_positions where trip_id=tid and ts>p.ts and ts<=b
      and lat is not null and lng is not null order by ts,id limit 1;
    inbound:=public.km_between(p.lat,p.lng,nxt.lat,nxt.lng);
    if nxt.ts-last_fix.ts<=interval '3 minutes' and inbound>=1
       and inbound*3600>=140*extract(epoch from nxt.ts-p.ts)
       and greatest(0,last_fix.speed,p.speed,nxt.speed)<100
       and public.km_between(last_fix.lat,last_fix.lng,nxt.lat,nxt.lng)<=.5 then continue; end if;
  end if;
  if first_fix.ts is null then first_fix:=p; end if;
  if p.moving or p.status='moving' or p.speed>5 or p.ts-last_fix.ts>interval '5 minutes'
    or public.km_between(first_fix.lat,first_fix.lng,p.lat,p.lng)>.15 then return false; end if;
  last_fix:=p;
 end loop;
 return first_fix.ts is not distinct from a and last_fix.ts is not distinct from b;
end $$;
revoke all on function dlight_private.gps_stationary(uuid,timestamptz,timestamptz) from public,anon,authenticated;

select pg_temp.gps_v2('dlight_private.validate_presence_evidence(uuid,timestamptz,float8,float8,jsonb)',
 $a$if cnt<2 or max_gap>interval '5 minutes'$a$,
 $a$if p_e->>'algorithm'='2' and not dlight_private.gps_stationary(p_trip,a,b) then
    raise exception 'GPS не подтверждает неподвижность машины на стоянке'; end if;
  if cnt<2 or max_gap>interval '5 minutes'$a$);

-- Automatic recalculation has no authority over a human decision.
create function dlight_private.gps_reviewed(s public.trip_stays)
returns boolean language sql stable set search_path='' as $$
 select s.status='approved' or (s.status='rejected' and s.note is distinct from 'Предложение снято после повторной валидации трека')
   or coalesce(s.crew_source='manager',false) or coalesce(s.manual_origin,false) or coalesce(s.task_allocations_explicit,false)
   or s.mgr_at is not null or s.mgr_by is not null or s.eng_at is not null or s.eng_by is not null or s.minutes_eng is not null
   or (s.status='detected' and s.minutes_mgr is not null)
   or exists(select from fin.stay_decisions d where d.stay_id=s.id)
   or exists(select from fin.stay_task_hours h where h.stay_id=s.id)
$$;
revoke all on function dlight_private.gps_reviewed(public.trip_stays) from public,anon,authenticated;

select pg_temp.gps_v2('dlight_private.track_rebuild_save(uuid,integer,timestamptz,text,jsonb,numeric,text,text)',
 $a$if p_to is null or p_digest$a$,
 $a$if exists(select from fin.trip_settlements where trip_id=p_trip) then
    raise exception 'Выезд принят.' using errcode='55000'; end if;
 if p_to is null or p_digest$a$);

select pg_temp.gps_v2('dlight_private.track_rebuild_save(uuid,integer,timestamptz,text,jsonb,numeric,text,text)',
 $a$perform set_config('dlight.change_reason'$a$,
 $a$if exists(
     select from public.trip_stays s
     cross join lateral jsonb_array_elements(coalesce(s.accepted_intervals,
       jsonb_build_array(jsonb_build_object('from',s.stay_from,'to',s.stay_to)))) i
     cross join lateral jsonb_array_elements(p_track#>'{presence,motion_intervals}') m
     where s.trip_id=p_trip and s.status='approved'
       and (i->>'from')::timestamptz < (m->>'to')::timestamptz
       and (m->>'from')::timestamptz < (i->>'to')::timestamptz
 ) then raise exception 'Новый трек затрагивает подтверждённое присутствие. Сохранён прежний расчёт';end if;
 if old_track.data#>>'{presence,algorithm}'='2' and p_track#>>'{presence,algorithm}' is distinct from '2' then
    raise exception 'Обнови страницу перед повторной достройкой GPS'; end if;
 perform set_config('dlight.change_reason'$a$);

select pg_temp.gps_v2('dlight_private.track_rebuild_save(uuid,integer,timestamptz,text,jsonb,numeric,text,text)',
 $a$s.recovery_key=key or$a$,
 $a$s.recovery_key=key or (s.stay_from=a and s.presence_evidence is null) or$a$);

select pg_temp.gps_v2('dlight_private.track_rebuild_save(uuid,integer,timestamptz,text,jsonb,numeric,text,text)',
 $a$if keep_review then$a$,
 $a$if not keep_review and dlight_private.gps_reviewed(old_stay) then
       raise sqlstate 'GP409'; end if;
     if keep_review then$a$);

select pg_temp.gps_v2('dlight_private.track_rebuild_save(uuid,integer,timestamptz,text,jsonb,numeric,text,text)',
 $a$minutes_raw=round(gps)::int,presence_evidence=e$a$,
 $a$job_id=jid,lat=site_lat,lng=site_lng,minutes_raw=round(gps)::int,presence_evidence=e$a$);

select pg_temp.gps_v2('dlight_private.track_rebuild_save(uuid,integer,timestamptz,text,jsonb,numeric,text,text)',
 $a$if dlight_private.interval_minutes(old_stay.presence_evidence->'gps_intervals')=0 then$a$,
 $a$if dlight_private.gps_reviewed(old_stay) then raise sqlstate 'GP409'; end if;
   if dlight_private.interval_minutes(old_stay.presence_evidence->'gps_intervals')=0
     or (p_track#>>'{presence,algorithm}'='2' and exists(
       select from jsonb_array_elements(old_stay.presence_evidence->'gps_intervals') g
       where not dlight_private.gps_stationary(p_trip,(g->>'from')::timestamptz,(g->>'to')::timestamptz))) then$a$);

select pg_temp.gps_v2('dlight_private.track_rebuild_save(uuid,integer,timestamptz,text,jsonb,numeric,text,text)',
 $a$'fact_updated',fact_changed);$a$,
 $a$'fact_updated',fact_changed);
exception when sqlstate 'GP409' then
 return jsonb_build_object('revision',p_expected,'stays_changed',0,'gps_preserved',true,
        'gps_conflict',true,'fact_updated',false);$a$);

-- A withdrawn machine hypothesis can reappear when a route is available
-- again. Preserve its GPS minimum and never resurrect a manager rejection.
select pg_temp.gps_v2('dlight_private.track_rebuild_save(uuid,integer,timestamptz,text,jsonb,numeric,text,text)',
 $a$if old_stay.presence_evidence is distinct from e then$a$,
 $a$if old_stay.presence_evidence is distinct from e or
      (old_stay.status='rejected' and not dlight_private.gps_reviewed(old_stay)) then$a$);
select pg_temp.gps_v2('dlight_private.track_rebuild_save(uuid,integer,timestamptz,text,jsonb,numeric,text,text)',
 $a$set status='rejected',minutes_mgr=0,recovery_acceptance$a$,
 $a$set status='rejected',minutes_mgr=null,recovery_acceptance$a$);
select pg_temp.gps_v2('dlight_private.track_rebuild_save(uuid,integer,timestamptz,text,jsonb,numeric,text,text)',
 $a$jsonb_build_object('version',1,'gps_intervals',jsonb_build_array(old_observation)$a$,
 $a$jsonb_build_object('version',1,'algorithm',e->'algorithm','gps_intervals',jsonb_build_array(old_observation)$a$);

-- Finance review: derive an editable default without recording a manager
-- decision. Preview, review and final acceptance use the same split.
create function fin.gps_default(s public.trip_stays)
returns jsonb language plpgsql stable set search_path='' as $$
declare choices uuid[]; mins numeric; hours numeric; crew uuid[]; accepted jsonb;
begin
 if s.status is distinct from 'detected' or s.presence_evidence->>'algorithm' is distinct from '2'
   or s.recovery_key is null or dlight_private.gps_reviewed(s) then return null; end if;
 if s.job_id is null and s.presence_evidence#>>'{origin,kind}'='gps_idle' then
   return jsonb_build_object('state','rejected','automatic',true,'hours',0,'rows','[]'::jsonb);
 end if;
 if s.job_id is null or s.presence_evidence->'job_ids' is distinct from jsonb_build_array(s.job_id)
    or not (exists(select from public.trip_jobs where trip_id=s.trip_id and job_id=s.job_id)
      or exists(select from public.trip_job_history where trip_id=s.trip_id and job_id=s.job_id))
    then return null; end if;
 select array_agg(r.task_id) into choices from fin.trip_task_rows(s.trip_id) r
   where r.job_id=s.job_id and (s.service_order_id is null or s.service_order_id=r.task_id);
 if cardinality(choices) is distinct from 1 then return null; end if;
 crew:=fin.stay_people(s,choices[1]);
 if coalesce(cardinality(crew),0)=0 or (cardinality(s.crew_ids)>0 and cardinality(s.crew_ids)<>cardinality(crew)) then
   return null; end if;
 accepted:=fin.recovery_acceptance(s,'{"mode":"full"}');
 mins:=round(dlight_private.interval_minutes(dlight_private.presence_intervals(s.presence_evidence,accepted)),3);
 if mins is null or mins<=0 then return null; end if;
 hours:=round(mins/60,3);
 return jsonb_build_object('state','ok','automatic',true,'minutes',mins,'hours',hours,'crew',crew,
   'rows',jsonb_build_array(jsonb_build_object('task_id',choices[1],'hours',hours,'explicit',false)));
end $$;
revoke all on function fin.gps_default(public.trip_stays) from public,anon,authenticated;

select pg_temp.gps_v2('fin.stay_split(public.trip_stays)',
 $a$if p_stay.status is distinct from 'approved' then$a$,
 $a$if p_stay.status='detected' then
    v_explicit:=fin.gps_default(p_stay);
    if v_explicit is not null then return v_explicit; end if;
  end if;
  if p_stay.status is distinct from 'approved' then$a$);

select pg_temp.gps_v2('public.fin_gps_review_view(uuid)',
 $a$'crew_ids', to_jsonb(coalesce(s.crew_ids, '{}'::uuid[])),$a$,
 $a$'crew_ids', coalesce(x.split->'crew',to_jsonb(coalesce(s.crew_ids, '{}'::uuid[]))),
      'automatic',coalesce((x.split->>'automatic')::boolean,false),$a$);
select pg_temp.gps_v2('public.fin_gps_review_view(uuid)',
 $a$'minutes', case when s.status = 'approved'$a$,
 $a$'minutes', case when x.split?'minutes' then (x.split->>'minutes')::numeric when s.status = 'approved'$a$);
select pg_temp.gps_v2('public.fin_gps_review_view(uuid)',
 $a$'accepted', coalesce((s.recovery_acceptance->>(p->>'key'))::numeric, null)$a$,
 $a$'basis',p->>'basis','accepted',case when x.split?'automatic' and x.split->>'state'='ok'
       then (p->>'minutes')::numeric else (s.recovery_acceptance->>(p->>'key'))::numeric end$a$);
select pg_temp.gps_v2('public.fin_gps_review_view(uuid)',
 $a$'decision', d.decision,$a$,
 $a$'decision',case when x.split?'automatic' then case when x.split->>'state'='ok' then 'task' else 'ignore' end
       else d.decision::text end,$a$);
select pg_temp.gps_v2('public.fin_gps_review_view(uuid)',
 $a$'recovery', d.recovery,$a$,
 $a$'recovery',case when x.split?'automatic' then 'full' else d.recovery end,$a$);
select pg_temp.gps_v2('public.fin_gps_review_view(uuid)',
 $a$'presence_hours', coalesce(d.presence_hours, fin.stay_presence_hours(s)),$a$,
 $a$'presence_hours', coalesce(d.presence_hours,(x.split->>'hours')::numeric,fin.stay_presence_hours(s)),$a$);

-- Only the existing acceptance transaction may commit these defaults.
-- Reuse its signed decision path, including attribution, crew, overlap and
-- access checks. A failure later in acceptance rolls back all decisions.
create function fin.apply_gps_defaults(tid uuid)
returns void language plpgsql set search_path='' as $$
declare s public.trip_stays; proposal jsonb; crew uuid[];
begin
 for s in select * from public.trip_stays where trip_id=tid and status='detected'
    and id not in (select fin.gps_fragment_ids(tid)) order by stay_from,id for update loop
  proposal:=fin.gps_default(s);
  if proposal is null then continue; end if;
  crew:=array(select value::uuid from jsonb_array_elements_text(proposal->'crew'));
  perform public.fin_stay_decide(gen_random_uuid()::text,s.id,
    case when proposal->>'state'='ok' then 'task' else 'ignore' end,
    proposal->'rows','{"mode":"full"}'::jsonb,nullif(crew,'{}'::uuid[]),fin.review_version(tid));
 end loop;
end $$;
revoke all on function fin.apply_gps_defaults(uuid) from public,anon,authenticated;
select pg_temp.gps_v2('public.fin_trip_accept(text,uuid,integer,uuid[],text)',
 $a$v_draft := fin.trip_settlement_draft(p_trip_id, p_fact_nights);$a$,
 $a$perform fin.apply_gps_defaults(p_trip_id);
  v_draft := fin.trip_settlement_draft(p_trip_id, p_fact_nights);$a$);

-- Keep earlier edits readable. Fresh snapshots include speed and motion.
select pg_temp.gps_v2('fin.gps_issues(uuid)',
 $a$dlight_private.trip_position_digest(tid,(d#>>'{presence,source_to}')::timestamptz)$a$,
 $a$(case when d#>>'{presence,source_digest}' like 'v2:%' then
        dlight_private.trip_position_digest(tid,(d#>>'{presence,source_to}')::timestamptz)
        else dlight_private.gps_digest_v1(tid,(d#>>'{presence,source_to}')::timestamptz) end)$a$);
select pg_temp.gps_v2('fin.gps_issues(uuid)',
 $a$if st.conflict or$a$,
 $a$if st.trip_id is null and d#>>'{presence,algorithm}'='2'
   and not exists(select from fin.trip_settlements where trip_id=tid)
   and (d#>>'{presence,source_digest}' is distinct from
      dlight_private.trip_position_digest(tid,(d#>>'{presence,source_to}')::timestamptz)
    or exists(select from public.vehicle_positions p join public.trips t on t.id=tid
      where p.trip_id=tid and p.ts>(d#>>'{presence,source_to}')::timestamptz and p.ts<=t.finished_at)) then
    issues:=issues||jsonb_build_object('kind','gps_change','text','GPS-запись изменилась. Повторите достройку перед приёмкой.');
 end if;
 if st.conflict or$a$);
select pg_temp.gps_v2('dlight_private.gps_edit(uuid,text,integer,jsonb,text,text)',
 $a$dlight_private.trip_position_digest(t.id,(old_d#>>'{presence,source_to}')::timestamptz)$a$,
 $a$(case when old_d#>>'{presence,source_digest}' like 'v2:%' then
        dlight_private.trip_position_digest(t.id,(old_d#>>'{presence,source_to}')::timestamptz)
        else dlight_private.gps_digest_v1(t.id,(old_d#>>'{presence,source_to}')::timestamptz) end)$a$);
drop function pg_temp.gps_v2(regprocedure,text,text);
notify pgrst,'reload schema';
