-- A tracker may report the first movement, then delay the next fix.
-- This exception never relaxes the rules for observed (locked) GPS time.
-- Same limits as parkedResume in trip-presence-recovery.js.
create function dlight_private.gps_parked_job(tid uuid, a timestamptz, b timestamptz, source_end timestamptz)
returns uuid language sql stable set search_path='' as $$
  with fixes as (
    select l.lat x,l.lng y,h.lat u,h.lng v,coalesce(cfg.stay_radius_m,300) radius
    from public.vehicle_positions l
    join public.vehicle_positions h on h.trip_id=l.trip_id and h.ts=b
    join public.trips t on t.id=l.trip_id
    join public.settings cfg on cfg.id
    cross join lateral (select * from public.vehicle_positions w
      where w.trip_id=tid and w.ts<a order by w.ts desc limit 1) prev
    cross join lateral (select * from public.vehicle_positions w
      where w.trip_id=tid and w.ts>b order by w.ts limit 1) res
    cross join lateral (select * from public.vehicle_positions w
      where w.trip_id=tid and w.ts>res.ts order by w.ts limit 1) nxt
    where l.trip_id=tid and l.ts=a and b-a>interval '5 minutes'
      and b-a between coalesce(cfg.stay_min_minutes,10)*interval '1 minute' and interval '12 hours'
      and l.status='idle' and l.moving is not true and coalesce(l.speed,0) between 0 and 5
      and h.speed between 0 and 10
      and public.km_between(l.lat,l.lng,h.lat,h.lng)<0.030
      and not exists(select from public.vehicle_positions x where x.trip_id=tid and x.ts>a and x.ts<b)
      and prev.ts>=t.started_at and nxt.ts<=source_end and nxt.ts<=t.finished_at
      and a-prev.ts<=interval '5 minutes'
      and res.ts-b>interval '5 minutes' and res.ts-b<=interval '10 minutes'
      and public.km_between(h.lat,h.lng,res.lat,res.lng)<=0.150
      and nxt.ts-res.ts<=interval '5 minutes'
      and public.km_between(prev.lat,prev.lng,l.lat,l.lng)*3600<=coalesce(cfg.track_max_kmh,300)*extract(epoch from a-prev.ts)
      and public.km_between(h.lat,h.lng,res.lat,res.lng)*3600<=coalesce(cfg.track_max_kmh,300)*extract(epoch from res.ts-b)
      and public.km_between(res.lat,res.lng,nxt.lat,nxt.lng)*3600<=coalesce(cfg.track_max_kmh,300)*extract(epoch from nxt.ts-res.ts)
  ), candidates as (
    select ids.job_id,public.km_between(f.x,f.y,p.lat,p.lng)*1000 dx,
      public.km_between(f.u,f.v,p.lat,p.lng)*1000 dy,f.radius
    from fixes f cross join (select job_id from public.trip_jobs where trip_id=tid
      union select job_id from public.trip_job_history where trip_id=tid) ids
    cross join lateral public.job_point(ids.job_id) p where p.lat is not null and p.lng is not null
  )
  select (array_agg(job_id))[1] from candidates where least(dx,dy)<=radius
    having count(*)=1 and bool_and(greatest(dx,dy)<=radius)
$$;
revoke all on function dlight_private.gps_parked_job(uuid,timestamptz,timestamptz,timestamptz) from public,anon,authenticated;

-- Keep the existing coordinate, overlap, left anchor and raw gap checks.
-- Only the next-fix test may be replaced by the independent parked proof.
do $$
declare
 src text:=pg_get_functiondef('dlight_private.validate_presence_evidence(uuid,timestamptz,float8,float8,jsonb)'::regprocedure);
 needle text:=$a$and exists(select from public.vehicle_positions w where w.trip_id=p_trip and w.ts>g_to and w.ts<=g_to+interval '5 minutes')$a$;
begin
 if (length(src)-length(replace(src,needle,'')))/length(needle)<>1 then
    raise exception 'Unexpected presence validator';
 end if;
 execute replace(src,needle,$a$and case when r->>'basis'='parked' then
      r->>'side'='after' and jsonb_array_length(p_e->'job_ids')=1 and exists(
        select from public.job_point((p_e#>>'{job_ids,0}')::uuid) pt
        where dlight_private.gps_parked_job(p_trip,g_from,g_to,p_to)=(p_e#>>'{job_ids,0}')::uuid
          and public.km_between(pt.lat,pt.lng,p_lat,p_lng)<0.001)
      else exists(select from public.vehicle_positions w where w.trip_id=p_trip and w.ts>g_to and w.ts<=g_to+interval '5 minutes') end$a$);
end $$;

-- Existing drafts may contain reviewed routes. Only add an isolated, previously
-- skipped interval at an already identified job. Do not recalculate directions,
-- change any stay, touch a settled trip, or overwrite a conflicting edit.
do $$
declare
 t public.trips;
 d jsonb;
 pres jsonb;
 source jsonb;
 old_basis text;
 skip jsonb;
 site jsonb;
 part jsonb;
 ev jsonb;
 proposal jsonb;
 a timestamptz;
 b timestamptz;
 jid uuid;
 cutoff timestamptz;
 key text;
 start_iso text;
 end_iso text;
 remaining jsonb;
 recovered int;
begin
 for t in select tr.* from public.trips tr join public.trip_tracks track on track.trip_id=tr.id
   where tr.status='finished' and tr.deleted_at is null and tr.finished_at is not null
     and track.data#>>'{presence,algorithm}'='2' and track.data#>>'{presence,usable}'='true'
     and jsonb_typeof(track.data#>'{presence,skipped}')='array'
     and not exists(select from fin.trip_settlements st where st.trip_id=tr.id)
     and not exists(select from fin.gps_edit_state g where g.trip_id=tr.id and g.conflict)
   order by tr.id for update of tr
 loop
  select data into d from public.trip_tracks where trip_id=t.id for update;
  pres:=d->'presence';
  cutoff:=(pres->>'source_to')::timestamptz;
  if cutoff is null or pres->>'source_digest' is distinct from dlight_private.trip_position_digest(t.id,cutoff)
    or exists(select from public.vehicle_positions p where p.trip_id=t.id and p.ts>cutoff and p.ts<=t.finished_at)
    or jsonb_typeof(pres->'stays') is distinct from 'array' or jsonb_typeof(pres->'quality') is distinct from 'object'
    or (select count(*) from (select job_id from public.trip_jobs where trip_id=t.id
          union select job_id from public.trip_job_history where trip_id=t.id) j)<>1 then continue; end if;
  select basis into old_basis from fin.gps_edit_state where trip_id=t.id for update;
  if old_basis is not null then
   -- Undo the editor's chronological sort for fingerprint comparison only.
   -- The saved GPS and the manually edited geometry remain byte-for-byte intact.
   source:=jsonb_set(d,'{segments}',(select jsonb_agg(coalesce(s->'gps_original',s) order by n)
      from jsonb_array_elements(d->'segments') with ordinality x(s,n)));
   source:=jsonb_set(source,'{presence,motion_intervals}',(select jsonb_agg(m order by m->>'source',n)
      from jsonb_array_elements(pres->'motion_intervals') with ordinality x(m,n)));
   if old_basis is distinct from fin.gps_basis(source) then continue; end if;
  end if;
  recovered:=0;
  remaining:='[]';
  for skip in select value from jsonb_array_elements(pres->'skipped') loop
   a:=(skip->>'from')::timestamptz;
   b:=(skip->>'to')::timestamptz;
   jid:=dlight_private.gps_parked_job(t.id,a,b,cutoff);
   select s into site from jsonb_array_elements(pres->'stays') s
      cross join lateral public.job_point(jid) pt
      where s->>'job_id'=jid::text and s#>'{presence_evidence,job_ids}'=jsonb_build_array(jid)
       and public.km_between((s->>'lat')::float8,(s->>'lng')::float8,pt.lat,pt.lng)<0.001 limit 1;
   if jid is null or site is null or a<t.started_at or b>least(cutoff,t.finished_at)
      or skip->>'reason' is distinct from 'Недостаточно соседних GPS-точек для проверки опор'
      or exists(select from public.trip_stays s where s.trip_id=t.id and s.stay_from<=b and coalesce(s.stay_to,s.stay_from)>=a)
      or exists(select from jsonb_array_elements(d->'segments') s
          where (s->>'fromTs')::timestamptz<b and (s->>'toTs')::timestamptz>a)
      or exists(select from jsonb_array_elements(pres->'motion_intervals') m
          where (m->>'from')::timestamptz<b and (m->>'to')::timestamptz>a) then
     remaining:=remaining||skip;
     continue;
   end if;
   key:=site#>>'{presence_evidence,site_key}';
   start_iso:=to_char(a at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
   end_iso:=to_char(b at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
   select jsonb_build_object('key',concat_ws('|',skip->>'from',skip->>'to',key,'after'),
      'from',start_iso,'to',end_iso,'side','after','basis','parked','minutes',trim_scale(round(extract(epoch from b-a)/60,3)),
      'gap_from',skip->'from','gap_to',skip->'to',
      'anchor_from',jsonb_build_object('lat',l.lat,'lng',l.lng,'ts',skip->'from'),
      'anchor_to',jsonb_build_object('lat',h.lat,'lng',h.lng,'ts',skip->'to'))
    into strict part from public.vehicle_positions l join public.vehicle_positions h on h.trip_id=l.trip_id and h.ts=b
    where l.trip_id=t.id and l.ts=a;
   ev:=jsonb_build_object('version',1,'algorithm',2,'site_key',key,'job_ids',jsonb_build_array(jid),
       'gps_intervals','[]'::jsonb,'recovery_parts',jsonb_build_array(part));
   perform dlight_private.validate_presence_evidence(t.id,cutoff,(site->>'lat')::float8,(site->>'lng')::float8,ev);
   proposal:=jsonb_build_object('key',key||'|'||start_iso,'job_id',jid,'lat',site->'lat','lng',site->'lng',
      'stay_from',start_iso,'stay_to',end_iso,'gps_minutes',0,'recovered_minutes',part->'minutes','presence_evidence',ev);
   perform set_config('dlight.change_reason','Восстановление пропущенной стоянки после остановки GPS',true);
   insert into public.trip_stays(trip_id,job_id,vehicle_id,lat,lng,stay_from,stay_to,minutes_raw,status,presence_evidence,recovery_key)
    values(t.id,jid,t.vehicle_id,(site->>'lat')::float8,(site->>'lng')::float8,a,b,0,'detected',ev,proposal->>'key');
   pres:=jsonb_set(pres,'{stays}',(select jsonb_agg(s order by s#>'{presence_evidence,origin}' is not null,
       (s->>'stay_from')::timestamptz) from jsonb_array_elements((pres->'stays')||proposal) s));
   recovered:=recovered+1;
  end loop;
  if recovered=0 then continue; end if;
  pres:=pres||jsonb_build_object('skipped',remaining,'drive_complete',jsonb_array_length(remaining)=0,
   'quality',(pres->'quality')||jsonb_build_object('recovered',(pres#>>'{quality,recovered}')::int+recovered,
     'unresolved',jsonb_array_length(remaining)));
  update public.trip_tracks set data=jsonb_set(d,'{presence}',pres),updated_at=now() where trip_id=t.id;
  if old_basis is not null then
   update fin.gps_edit_state set basis=fin.gps_basis(jsonb_set(source,'{presence}',
      pres||jsonb_build_object('motion_intervals',source#>'{presence,motion_intervals}')))
      where trip_id=t.id and basis=old_basis;
  end if;
 end loop;
end $$;
