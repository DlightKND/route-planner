-- Preview and commit must agree on the source of the mileage. An import can
-- set fact_km_source='track' before any GPS validation has taken place.
create function fin.trip_mileage_state(t public.trips) returns text
language plpgsql stable security invoker set search_path='' as $$
declare tr public.trip_tracks;
begin
 if t.status='finished' then
   select * into tr from public.trip_tracks where trip_id=t.id;
   if not found and dlight_private.gps_initial_status(t.id)='building' then
     return 'building';
   end if;
 end if;
 if t.fact_km is null or t.fact_km<0 or t.fact_km::text in ('NaN','Infinity','-Infinity')
    or t.fact_km_source is null or t.fact_km_source not in ('track','odometer') then
   return 'missing';
 end if;
 -- Older confirmed trips have already posted their mileage to the vehicle.
 if t.fact_km_source='odometer' or t.status='done' then return 'ready'; end if;
 if round(tr.km::numeric,1)=t.fact_km and tr.data#>>'{presence,version}'='1'
    and tr.data#>>'{presence,usable}'='true' and tr.data#>>'{presence,source_digest}' is not null
    and tr.data#>>'{presence,source_to}' is not null
    and coalesce(tr.data->>'verdict','')<>'' and tr.data->>'verdict' not like 'трек недостоверен%' then
   return 'ready';
 end if;
 return 'missing';
end $$;
revoke all on function fin.trip_mileage_state(public.trips) from public,anon,authenticated;

-- Check the original GPS input of reviewed pre-v2 snapshots too. A change of
-- algorithm alone is not a change to the data. Keep the original edit guards.
create or replace function fin.gps_issues(tid uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare d jsonb; issues jsonb:='[]'; st fin.gps_edit_state;
  digest text; cutoff timestamptz; changed boolean; pending boolean;
begin
 select data into d from public.trip_tracks where trip_id=tid;
 select * into st from fin.gps_edit_state where trip_id=tid;
 digest:=d#>>'{presence,source_digest}';
 pending:=not exists(select from fin.trip_settlements where trip_id=tid);
 if st.trip_id is not null or (pending and (d#>>'{presence,algorithm}'='2'
    or (digest is not null and d#>>'{presence,usable}'='true'
        and exists(select from public.trips t where t.id=tid and t.status='finished')))) then
   cutoff:=(d#>>'{presence,source_to}')::timestamptz;
   changed:=digest is distinct from (case
      when digest like 'v2:%' or d#>>'{presence,algorithm}'='2'
        then dlight_private.trip_position_digest(tid,cutoff)
      else dlight_private.gps_digest_v1(tid,cutoff) end)
     or (pending and exists(select from public.vehicle_positions p join public.trips t on t.id=tid
        where p.trip_id=tid and p.ts>cutoff and p.ts<=t.finished_at));
   if st.conflict or changed then
     issues:=issues||jsonb_build_object('kind','gps_change','text',case when st.trip_id is null
       then 'GPS-запись изменилась. Повторите достройку перед приёмкой.'
       else 'Основание правки изменилось. Проверьте сохранённый вариант и повторите достройку.' end);
   end if;
 end if;
 if d#>>'{presence,usable}'='true' and d#>>'{presence,version}'='1' and digest is not null
   and coalesce(d->>'verdict','')<>'' and d->>'verdict' not like 'трек недостоверен%' and
   exists(select from jsonb_array_elements(d->'segments') s where s->>'kind'='road'
   and (s->>'gps_mode'='defer' or (fin.gps_risk(s) and s->>'gps_checked' is distinct from 'true'))) then
   issues:=issues||jsonb_build_object('kind','gps_road','text','Проверьте объезд или уточните неизвестный пробег в GPS-записи.');
 end if;
 return issues;
end $$;

-- Keep the public signatures, operation replay, authorisation, review version
-- and all settlement checks. Abort on an unexpected predecessor.
do $$
declare src text; needle text;
begin
 src:=pg_get_functiondef('fin.trip_settlement_draft(uuid,integer)'::regprocedure);
 needle:=$a$'fact_km_source', v_trip.fact_km_source,$a$;
 if strpos(src,needle)=0 then raise exception 'Unexpected settlement draft'; end if;
 execute replace(src,needle,needle||$a$
    'mileage_state', fin.trip_mileage_state(v_trip),$a$);

 src:=pg_get_functiondef('public.fin_trip_accept(text,uuid,integer,uuid[],text)'::regprocedure);
 needle:=$a$if v_trip.fact_km is null or v_trip.fact_km < 0 or v_trip.fact_km::text in ('NaN', 'Infinity', '-Infinity')
     or v_trip.fact_km_source is null or v_trip.fact_km_source not in ('track', 'odometer') then$a$;
 if strpos(src,needle)=0 then raise exception 'Unexpected acceptance guard'; end if;
 execute replace(src,needle,$a$if fin.trip_mileage_state(v_trip)<>'ready' then$a$);
end $$;
