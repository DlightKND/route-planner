-- GPS record → existing trip, when the trip was started without a vehicle.
--
-- A trip started with no vehicle gets no GPS: the car's telemetry lands in the
-- GPS journal as a separate record. The link dialog only offered trips of the
-- same vehicle, so such a trip could never be chosen. Now:
--   * trips without a vehicle that cover the record's dates are offered too;
--   * linking assigns the record's vehicle to the trip;
--   * a new mode «replace» covers a trip that was started and finished but has
--     no measured GPS at all: the record becomes its track (points, km, start
--     and end), as «import» does for a trip that was never started.
-- A trip that already has GPS, a track, stays or a fact mileage stays
-- «supplement»: two measured journeys are never merged silently.

create or replace function dlight_private.gps_existing_trip_mode(p_trip public.trips)
returns text language sql stable security invoker set search_path='' as $$
 select case
  when not exists(select 1 from public.vehicle_positions where trip_id=p_trip.id)
   and not exists(select 1 from public.trip_tracks where trip_id=p_trip.id)
   and not exists(select 1 from public.trip_stays where trip_id=p_trip.id)
   and not exists(select 1 from public.unassigned_tracks where trip_id=p_trip.id)
   and p_trip.fact_km is null
  then case
   when p_trip.status in ('planned','assigned') and p_trip.started_at is null and p_trip.finished_at is null then 'import'
   when p_trip.status='finished' then 'replace'
   else 'supplement' end
  else 'supplement' end
$$;

drop function public.gps_existing_trip_options(uuid);
drop function dlight_private.gps_existing_trip_options(uuid);

create function dlight_private.gps_existing_trip_options(p_track uuid)
returns table(id uuid,number bigint,date_from date,date_to date,status text,link_mode text,vehicle_missing boolean)
language plpgsql stable security definer set search_path='' as $$
declare source public.unassigned_tracks; zone text;
begin
 if auth.uid() is null or coalesce(public.user_role(),'') not in ('admin','logist') then
  raise exception 'GPS-запись привязывает диспетчер';
 end if;
 select * into source from public.unassigned_tracks where unassigned_tracks.id=p_track;
 if not found or source.state not in ('review','recording') then return; end if;
 zone:=coalesce((select company_timezone from public.settings where settings.id=true),'Europe/Kyiv');
 return query select t.id,t.number,t.date_from,t.date_to,t.status::text,
   dlight_private.gps_existing_trip_mode(t),t.vehicle_id is null
  from public.trips t where (t.vehicle_id=source.vehicle_id or t.vehicle_id is null) and t.deleted_at is null
  and t.status in ('planned','assigned','in_progress','finished','done')
  and t.date_from<=(source.started_at at time zone zone)::date
  and t.date_to>=(coalesce(source.ended_at,source.last_ts) at time zone zone)::date
  and dlight_private.responsibility_manager('trip',t.id)
  order by t.vehicle_id is null,t.date_from desc,t.id;
end $$;

create function public.gps_existing_trip_options(p_track uuid)
returns table(id uuid,number bigint,date_from date,date_to date,status text,link_mode text,vehicle_missing boolean)
language sql stable security invoker set search_path='' as $$
 select * from dlight_private.gps_existing_trip_options(p_track)
$$;

create or replace function dlight_private.gps_existing_trip_link(
 p_track uuid,p_expected integer,p_points integer,p_trip uuid,p_mode text,p_reason text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare source public.unassigned_tracks; target public.trips; preview jsonb; result jsonb; mode text; reason text;
 km numeric; vehicle_assigned boolean:=false;
begin
 if auth.uid() is null or coalesce(public.user_role(),'') not in ('admin','logist') then
  raise exception 'GPS-запись привязывает диспетчер';
 end if;
 select * into source from public.unassigned_tracks where id=p_track for update;
 if not found then raise exception 'GPS-запись не найдена'; end if;
 if not coalesce(dlight_private.responsibility_manager('trip',p_trip),false) then
  raise exception 'Нет права управлять целевым выездом';
 end if;
 if source.state='linked' and source.trip_id=p_trip and source.resolved_by=auth.uid()
  and source.revision=p_expected+1 then return source.resolution; end if;
 if source.revision is distinct from p_expected or source.state not in ('review','recording') then
  raise exception 'GPS-запись изменилась. Обновите журнал' using errcode='40001';
 end if;
 if source.state='recording' and source.last_ts>now()-interval '5 minutes' then
  raise exception 'GPS-запись ещё продолжается';
 end if;
 select * into target from public.trips where id=p_trip for update;
 select options.link_mode into mode from dlight_private.gps_existing_trip_options(p_track) options where options.id=target.id;
 if mode is null then raise exception 'Выберите выезд той же машины или выезд без машины, который покрывает даты GPS-записи'; end if;
 if mode is distinct from p_mode then
  raise exception 'В выезде изменились фактические данные. Откройте выбор выезда заново' using errcode='40001';
 end if;
 reason:=btrim(coalesce(p_reason,''));
 if length(reason) not between 3 and 1000 then raise exception 'Укажите основание привязки'; end if;
 preview:=dlight_private.unassigned_quote(p_track);
 if p_points is distinct from (preview->>'points')::integer or coalesce(p_points,0)<1 then
  raise exception 'GPS изменился или в записи нет точек. Обновите журнал';
 end if;
 if exists(
  select 1 from dlight_private.unassigned_points(p_track) p
  join public.vehicle_positions v on v.vehicle_id=p.vehicle_id and v.ts=p.ts
  where v.trip_id is not null and v.trip_id<>p_trip
 ) then raise exception 'Часть GPS уже относится к другому выезду'; end if;

 -- The trip was started without a vehicle: the record tells which car it was.
 if target.vehicle_id is null then
  perform set_config('dlight.via_rpc','1',true);
  update public.trips set vehicle_id=source.vehicle_id where id=target.id;
  vehicle_assigned:=true;
 end if;

 if mode='import' then
  result:=dlight_private.unassigned_resolve(p_track,p_expected,'link',
   jsonb_build_object('trip',p_trip,'points',p_points,'reason',reason));
  return result||jsonb_build_object('link_mode','import','vehicle_assigned',vehicle_assigned);
 end if;

 if mode='replace' then
  -- Same import as unassigned_resolve, for a trip whose start and finish were
  -- pressed but which never got GPS. Its button times are kept in the result.
  km:=(preview->>'km')::numeric;
  perform set_config('dlight.via_rpc','1',true);
  insert into public.vehicle_positions(vehicle_id,trip_id,ts,lat,lng,speed,status,moving,mileage)
   select vehicle_id,p_trip,ts,lat,lng,speed,status,status='moving',null from dlight_private.unassigned_points(p_track)
   on conflict(vehicle_id,ts) do update set trip_id=excluded.trip_id;
  update public.trips set started_at=source.started_at,finished_at=coalesce(source.ended_at,source.last_ts),
   fact_km=km,fact_km_source='track' where id=p_trip;
  if source.source_ranges is not null then
   insert into public.trip_tracks(trip_id,km,data,updated_at)
   with p as(select *,lag(ts) over w prev_ts,lag(lat) over w prev_lat,lag(lng) over w prev_lng from dlight_private.unassigned_points(p_track) window w as(partition by part order by ts)),
   g as(select *,extract(epoch from ts-prev_ts) dt,public.depot_distance_km(prev_lat,prev_lng,lat,lng) distance from p)
   select p_trip,km,jsonb_build_object('km',km,'trackKm',km,'roadKm',0,'lineKm',0,'jitterKm',0,'checks',0,'weakChecks',0,'verdict','Объединённые GPS-участки без достройки','reasons','{}'::jsonb,'source_ranges',source.source_ranges,
    'points',coalesce((select jsonb_agg(jsonb_build_object('ts',ts,'lat',lat,'lng',lng,'status',status,'part',part) order by part,ts) from p),'[]'::jsonb),
    'segments',coalesce(jsonb_agg(jsonb_build_object('kind','track','km',distance,'minutes',dt/60,'ms',dt*1000,'fromTs',prev_ts,'toTs',ts,'fromPt',jsonb_build_object('lat',prev_lat,'lng',prev_lng),'toPt',jsonb_build_object('lat',lat,'lng',lng))) filter(where dt>0 and dt<=300 and distance/(dt/3600)<=coalesce((select track_max_kmh from public.settings where id=true),300)),'[]'::jsonb)),now() from g;
  end if;
  perform public.trip_detect_stays(p_trip);
  result:=preview||jsonb_build_object('km',km,'trip_id',p_trip,'reason',reason,'link_mode','replace',
   'vehicle_assigned',vehicle_assigned,'previous',jsonb_build_object('started_at',target.started_at,'finished_at',target.finished_at));
 else
  result:=preview||jsonb_build_object('trip_id',p_trip,'reason',reason,'link_mode','supplement','vehicle_assigned',vehicle_assigned);
 end if;
 update public.unassigned_tracks set state='linked',trip_id=p_trip,ended_at=coalesce(ended_at,last_ts),
  resolution=result,resolved_by=auth.uid(),resolved_at=now(),revision=revision+1 where id=p_track;
 insert into public.unassigned_track_events(track_id,action,actor_id,reason,snapshot)
  values(p_track,'link',auth.uid(),reason,result);
 return result;
end $$;

revoke all on function dlight_private.gps_existing_trip_mode(public.trips),
 dlight_private.gps_existing_trip_options(uuid),public.gps_existing_trip_options(uuid),
 dlight_private.gps_existing_trip_link(uuid,integer,integer,uuid,text,text),
 public.gps_existing_trip_link(uuid,integer,integer,uuid,text,text) from public,anon,authenticated;
grant execute on function dlight_private.gps_existing_trip_options(uuid),public.gps_existing_trip_options(uuid),
 dlight_private.gps_existing_trip_link(uuid,integer,integer,uuid,text,text),
 public.gps_existing_trip_link(uuid,integer,integer,uuid,text,text) to authenticated;
notify pgrst,'reload schema';
