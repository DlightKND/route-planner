-- Closing the recorder and returning from a trip are separate events.
-- Preserve the raw window for GPS verification. Old settlements stay frozen.
alter table fin.trip_settlements add column fact_period jsonb;

create function fin.trip_period(t public.trips, p_return_local text default null)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  zone_name text:=fin.company_timezone();
  recorded timestamptz:=t.finished_at;
  first_day date:=coalesce((t.started_at at time zone zone_name)::date,t.date_from);
  last_day date;
  bounds jsonb;
  days integer;
  final_point public.vehicle_positions;
  depot public.clients;
  radius_km float8;
  last_drive timestamptz;
  last_work timestamptz;
  earliest timestamptz:=t.started_at;
  suggested timestamptz:=recorded;
  actual timestamptz;
  wall timestamp;
  origin text:='recorded';
  editable boolean:=false;
begin
  select s.fact_period,s.fact_days into bounds,days from fin.trip_settlements s where s.trip_id=t.id;
  if found then
    if bounds is not null then return bounds; end if;
    origin:='settled';
  elsif t.status in ('finished','done') and recorded>t.started_at then
    editable:=true;
    select max(p.ts) into last_drive from public.vehicle_positions p
      where p.trip_id=t.id and p.ts between t.started_at and recorded
      and (p.moving or p.status='moving' or p.speed>5);
    -- Include recovered drives and manual visits even if raw points stop early.
    select greatest(last_drive,max((i->>'to')::timestamptz)) into last_drive
      from public.trip_tracks tr cross join lateral jsonb_array_elements(
        case when jsonb_typeof(tr.data#>'{presence,motion_intervals}')='array'
          then tr.data#>'{presence,motion_intervals}' else '[]'::jsonb end) i
      where tr.trip_id=t.id;
    select max(s.stay_to) into last_work from public.trip_stays s where s.trip_id=t.id
      and (s.status='approved' or (s.status='detected' and s.job_id is not null
        and fin.gps_default(s)->>'state'='ok'));
    earliest:=least(recorded,greatest(t.started_at,last_drive,last_work));

    -- A gap alone is not proof of a return. Require a departure and a final
    -- stop inside the same depot zone, with no later movement or work.
    select * into final_point from public.vehicle_positions p
      where p.trip_id=t.id and p.vehicle_id=t.vehicle_id and p.ts between t.started_at and recorded
      and p.lat is not null and p.lng is not null order by p.ts desc,p.id desc limit 1;
    -- Legacy done trips without a settlement keep their recorded end unless
    -- the manager explicitly corrects it at first financial acceptance.
    if t.status='finished' and final_point.ts>=earliest and not coalesce(final_point.moving,false)
       and final_point.status is distinct from 'moving' and coalesce(final_point.speed,0)<=5
       and (final_point.status='idle' or final_point.moving is false or final_point.speed<=5) then
      select cfg.depot_radius_m/1000.0 into radius_km from public.settings cfg where cfg.id;
      select c.* into depot from public.clients c
       where c.is_base and c.deleted_at is null and c.lat is not null and c.lng is not null
        and public.depot_distance_km(final_point.lat,final_point.lng,c.lat,c.lng)<=radius_km
        and (select e.kind from public.vehicle_depot_events e where e.trip_id=t.id
          and e.vehicle_id=t.vehicle_id and e.depot_id=c.id
          and e.position_ts between t.started_at and final_point.ts
          order by e.position_ts desc,e.kind desc limit 1)='enter'
        and exists(select from public.vehicle_positions p where p.trip_id=t.id
          and p.vehicle_id=t.vehicle_id and p.ts between t.started_at and final_point.ts
          and public.depot_distance_km(p.lat,p.lng,c.lat,c.lng)>radius_km)
       order by public.depot_distance_km(final_point.lat,final_point.lng,c.lat,c.lng),c.id limit 1;
      if found then
        -- Keep the first parked fix after the final entry and last movement.
        -- Long runs of weekend idle samples must not extend a trip.
        select min(p.ts) into suggested from public.vehicle_positions p
          where p.trip_id=t.id and p.vehicle_id=t.vehicle_id
          and p.ts>=greatest(earliest,(select max(e.position_ts) from public.vehicle_depot_events e
            where e.trip_id=t.id and e.vehicle_id=t.vehicle_id and e.depot_id=depot.id
              and e.kind='enter' and e.position_ts between t.started_at and final_point.ts))
          and p.ts<=final_point.ts and p.lat is not null and p.lng is not null
          and not coalesce(p.moving,false) and p.status is distinct from 'moving' and coalesce(p.speed,0)<=5
          and (p.status='idle' or p.moving is false or p.speed<=5)
          and public.depot_distance_km(p.lat,p.lng,depot.lat,depot.lng)<=radius_km;
        suggested:=coalesce(suggested,recorded);
        if suggested<recorded then origin:='gps'; end if;
      end if;
    end if;
  end if;
  actual:=suggested;
  if p_return_local is not null then
    if not editable or p_return_local!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$' then
      raise exception 'Укажите дату и время возвращения завершённого выезда.' using errcode='22023';
    end if;
    wall:=p_return_local::timestamp;
    actual:=wall at time zone zone_name;
    if to_char(actual at time zone zone_name,'YYYY-MM-DD"T"HH24:MI')<>p_return_local
       or (actual-interval '1 hour') at time zone zone_name=wall
       or (actual+interval '1 hour') at time zone zone_name=wall then
      raise exception 'Это время пропущено или повторяется при переводе часов. Выберите другое время.' using errcode='22023';
    end if;
    -- The editor has minute precision. Keep the exact evidence at an edge.
    if date_trunc('minute',recorded)=actual then actual:=recorded;
    elsif date_trunc('minute',earliest)=actual then actual:=earliest; end if;
    if actual<=t.started_at or actual>recorded then
      raise exception 'Возвращение должно быть после начала выезда и не позже закрытия записи.' using errcode='22023';
    end if;
    if actual<earliest then
      raise exception 'После этого времени есть движение или работа. Проверьте GPS-запись.' using errcode='22023';
    end if;
    origin:='manual';
  end if;
  last_day:=coalesce((actual at time zone zone_name)::date,t.date_to,first_day);
  return jsonb_build_object('started_at',t.started_at,'recorded_at',recorded,'returned_at',actual,
    'suggested_at',suggested,'earliest_at',earliest,'source',origin,'timezone',zone_name,
    'days',coalesce(days,greatest(1,last_day-first_day+1)));
end $$;
revoke all on function fin.trip_period(public.trips,text) from public,anon,authenticated;

create or replace function fin.trip_fact_days(p_trip public.trips)
returns integer language sql stable security invoker set search_path='' as $$
  select (fin.trip_period(p_trip)->>'days')::integer
$$;

-- Batch projection for the GPS register and the record timeline. Return no
-- positions, amounts or crew details. Match the journal's access boundary.
create function dlight_private.trip_periods(p_trips uuid[]) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(t.id,fin.trip_period(t)),'{}')
  from public.trips t where t.id=any(p_trips) and t.deleted_at is null
    and t.status in ('finished','done') and auth.uid() is not null and public.user_role() is not null
    and (dlight_private.responsibility_manager('trip',t.id) or auth.uid()=t.lead_engineer or auth.uid()=any(t.engineer_ids))
$$;
create function public.trip_effective_periods(p_trips uuid[]) returns jsonb
language sql stable security invoker set search_path='' as $$
  select dlight_private.trip_periods(p_trips)
$$;
revoke all on function public.trip_effective_periods(uuid[]),dlight_private.trip_periods(uuid[]) from public,anon,authenticated;
grant execute on function public.trip_effective_periods(uuid[]),dlight_private.trip_periods(uuid[]) to authenticated;

-- Lift the existing, guarded settlement and approval bodies into a single
-- implementation for both signatures. The original RPCs still work with the
-- suggested period. A preview never saves a manual correction.
create function pg_temp.return_patch(src text, needle text, replacement text)
returns text language plpgsql set search_path='' as $$
begin
  if (length(src)-length(replace(src,needle,'')))/length(needle)<>1 then
    raise exception 'Unexpected predecessor for trip return: %',needle;
  end if;
  return replace(src,needle,replacement);
end $$;

do $$
declare src text;
begin
  -- Invalidate previews if, for example, telemetry arrived after opening one.
  src:=pg_get_functiondef('fin.review_version(uuid)'::regprocedure);
  execute pg_temp.return_patch(src,'t.status,t.workbench_revision,',
    $a$t.status,t.workbench_revision,
    (select jsonb_build_array(extract(epoch from (b->>'returned_at')::timestamptz),
      extract(epoch from (b->>'earliest_at')::timestamptz),b->'timezone',b->'days')
      from fin.trip_period(t) b),$a$);

  select prosrc into strict src from pg_proc where oid='fin.trip_settlement_draft(uuid,integer)'::regprocedure;
  src:=pg_temp.return_patch(src,'v_days integer;', 'v_period jsonb; v_days integer;');
  src:=pg_temp.return_patch(src,'v_days := fin.trip_fact_days(v_trip);',
    $a$v_period := fin.trip_period(v_trip,p_return_local);
  v_days := (v_period->>'days')::integer;$a$);
  src:=pg_temp.return_patch(src,$a$'fact_days', v_days,$a$,$a$'period', v_period, 'fact_days', v_days,$a$);
  execute format($f$create function fin.trip_settlement_draft(p_trip_id uuid,p_fact_nights integer,p_return_local text)
    returns jsonb language plpgsql stable security invoker set search_path='' as %L$f$,src);

  select prosrc into strict src from pg_proc where oid='public.fin_trip_accept(text,uuid,integer,uuid[],text)'::regprocedure;
  if strpos(src,'fin.require_role(array[''admin''])')=0 or strpos(src,'fin.assert_review_version')=0
    or strpos(src,'responsibility_manager')=0 or strpos(src,'fin.trip_mileage_state')=0 then
    raise exception 'Missing trip acceptance guards';
  end if;
  src:=pg_temp.return_patch(src,'v_replay := fin.op_replay(',
    $a$if p_return_local is not null then
    v_payload := v_payload || jsonb_build_object('return_local',p_return_local);
  end if;
  v_replay := fin.op_replay($a$);
  src:=pg_temp.return_patch(src,'fin.trip_settlement_draft(p_trip_id, p_fact_nights)',
    'fin.trip_settlement_draft(p_trip_id, p_fact_nights,p_return_local)');
  src:=pg_temp.return_patch(src,'fin.trip_settlements(trip_id, accepted_by, fact_km,',
    'fin.trip_settlements(trip_id, accepted_by, fact_period, fact_km,');
  src:=pg_temp.return_patch(src,'values (p_trip_id, v_uid, round(v_trip.fact_km, 2),',
    $a$values (p_trip_id, v_uid, v_draft->'period', round(v_trip.fact_km, 2),$a$);
  src:=pg_temp.return_patch(src,$a$'fact_days', v_draft->'fact_days',$a$,
    $a$'period', v_draft->'period', 'fact_days', v_draft->'fact_days',$a$);
  execute format($f$create function dlight_private.accept_trip_period(p_operation_id text,p_trip_id uuid,
    p_fact_nights integer,p_zero_tasks_confirmed uuid[],p_review_version text,p_return_local text)
    returns jsonb language plpgsql security definer set search_path='' as %L$f$,src);

  src:=pg_get_functiondef('public.fin_trip_fact_view(uuid)'::regprocedure);
  if strpos(src,'''fact_days'', v_s.fact_days')=0 then raise exception 'Unexpected fact view'; end if;
  execute replace(src,$a$'fact_days', v_s.fact_days$a$,$a$'period', v_s.fact_period, 'fact_days', v_s.fact_days$a$);
end $$;
drop function pg_temp.return_patch(text,text,text);
revoke all on function fin.trip_settlement_draft(uuid,integer,text) from public,anon,authenticated;

create or replace function fin.trip_settlement_draft(p_trip_id uuid,p_fact_nights integer default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  select fin.trip_settlement_draft(p_trip_id,p_fact_nights,null)
$$;

create function dlight_private.preview_trip_period(p_trip_id uuid,p_fact_nights integer,p_return_local text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=fin.require_role(array['admin']);
begin
  return fin.trip_settlement_draft(p_trip_id,p_fact_nights,p_return_local)||jsonb_build_object(
    'accepted',exists(select from fin.trip_settlements where trip_id=p_trip_id),
    'can_manage',coalesce(dlight_private.responsibility_manager('trip',p_trip_id),false));
end $$;

create or replace function public.fin_trip_accept_preview(p_trip_id uuid,p_fact_nights integer default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  select dlight_private.preview_trip_period(p_trip_id,p_fact_nights,null)
$$;
create function public.fin_trip_accept_preview(p_trip_id uuid,p_fact_nights integer,p_return_local text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select dlight_private.preview_trip_period(p_trip_id,p_fact_nights,p_return_local)
$$;

create or replace function public.fin_trip_accept(p_operation_id text,p_trip_id uuid,p_fact_nights integer,
  p_zero_tasks_confirmed uuid[] default '{}',p_review_version text default null)
returns jsonb language sql security invoker set search_path='' as $$
  select dlight_private.accept_trip_period(p_operation_id,p_trip_id,p_fact_nights,p_zero_tasks_confirmed,p_review_version,null)
$$;
create function public.fin_trip_accept(p_operation_id text,p_trip_id uuid,p_fact_nights integer,
  p_zero_tasks_confirmed uuid[],p_review_version text,p_return_local text)
returns jsonb language sql security invoker set search_path='' as $$
  select dlight_private.accept_trip_period(p_operation_id,p_trip_id,p_fact_nights,p_zero_tasks_confirmed,p_review_version,p_return_local)
$$;

revoke all on function dlight_private.preview_trip_period(uuid,integer,text),
  dlight_private.accept_trip_period(text,uuid,integer,uuid[],text,text),
  public.fin_trip_accept_preview(uuid,integer,text),public.fin_trip_accept(text,uuid,integer,uuid[],text,text)
  from public,anon,authenticated;
grant execute on function dlight_private.preview_trip_period(uuid,integer,text),
  dlight_private.accept_trip_period(text,uuid,integer,uuid[],text,text),
  public.fin_trip_accept_preview(uuid,integer,text),public.fin_trip_accept(text,uuid,integer,uuid[],text,text)
  to authenticated;
notify pgrst,'reload schema';
