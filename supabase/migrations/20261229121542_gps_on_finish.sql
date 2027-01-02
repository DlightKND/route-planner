-- Only a newly completed, previously unbuilt trip can start an automatic build.
-- pg_net sends after COMMIT. No HTTP wait, manager session or browser is needed.
create schema gps_worker;
revoke all on schema gps_worker from public, anon, authenticated, service_role;
grant usage on schema gps_worker to service_role;
create table gps_worker.jobs (
  trip_id uuid primary key references public.trips(id) on delete cascade,
  finished_at timestamptz not null,
  state text not null default 'waiting' check (state in ('waiting','sent','running','saved','review','skipped')),
  ticket uuid unique,
  due_at timestamptz default now(),
  attempts int not null default 0,
  slices int not null default 0,
  issue text,
  revision int, source_to timestamptz, digest text,
  routes jsonb
);
alter table gps_worker.jobs enable row level security;
revoke all on gps_worker.jobs from public, anon, authenticated, service_role;
create index gps_jobs_due on gps_worker.jobs(due_at) where due_at is not null;

-- Share exactly the validated snapshot and write transaction. Keep the existing
-- private and public RPCs (including their grants) manager-only. The extracted
-- invoker bodies are callable solely by the owner from the two guarded entry paths.
do $$
declare
  guard constant text := $g$if auth.uid() is null or not dlight_private.responsibility_manager('trip',p_trip) then raise exception 'Проверяет трек только менеджер выезда';end if;$g$;
  sig text; src text;
begin
  foreach sig in array array['track_rebuild_context(uuid)',
   'track_rebuild_save(uuid,integer,timestamptz,text,jsonb,numeric,text,text)'] loop
    src:=pg_get_functiondef(('dlight_private.'||sig)::regprocedure);
    if strpos(src,guard)=0 then raise exception 'Unexpected GPS guard in %',sig; end if;
    execute replace(replace(replace(src,guard,''),'SECURITY DEFINER','SECURITY INVOKER'),
      'FUNCTION dlight_private.track_rebuild_', 'FUNCTION gps_worker.track_rebuild_');
  end loop;
end $$;
revoke all on function gps_worker.track_rebuild_context(uuid),
  gps_worker.track_rebuild_save(uuid,integer,timestamptz,text,jsonb,numeric,text,text)
  from public,anon,authenticated,service_role;

create or replace function dlight_private.track_rebuild_context(p_trip uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not coalesce(dlight_private.responsibility_manager('trip',p_trip),false) then
    raise exception 'Проверяет трек только менеджер выезда';
  end if;
  return gps_worker.track_rebuild_context(p_trip);
end $$;

create or replace function dlight_private.track_rebuild_save(p_trip uuid,p_expected integer,p_to timestamptz,
  p_digest text,p_track jsonb,p_fact_km numeric,p_fact_source text,p_fact_note text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not coalesce(dlight_private.responsibility_manager('trip',p_trip),false) then
    raise exception 'Проверяет трек только менеджер выезда';
  end if;
  return gps_worker.track_rebuild_save(p_trip,p_expected,p_to,p_digest,p_track,p_fact_km,p_fact_source,p_fact_note);
end $$;

-- Each dispatch gets a different single-use bearer ticket. The HTTP request
-- contains neither personal data nor a reusable database or routing key.
create function gps_worker.dispatch(p_trip uuid default null) returns void
language plpgsql set search_path='' as $$
declare j gps_worker.jobs; token uuid; base_url text;
begin
  for j in select * from gps_worker.jobs
      where due_at<=clock_timestamp() and (p_trip is null or trip_id=p_trip)
      order by due_at limit 8 for update skip locked loop
    if j.attempts>=5 or j.slices>=12 then
      update gps_worker.jobs set state='review',issue=coalesce(issue,'timeout'),ticket=null,due_at=null,routes=null
        where trip_id=j.trip_id;
      continue;
    end if;
    token:=gen_random_uuid();
    update gps_worker.jobs set state='sent',ticket=token,attempts=attempts+1,
      due_at=clock_timestamp()+interval '3 minutes' where trip_id=j.trip_id;
    begin
      select coalesce((select decrypted_secret from vault.decrypted_secrets
        where name='supabase_functions_url' limit 1),'https://anqfbljgfimoaziztdxe.supabase.co/functions/v1') into base_url;
      perform net.http_post(url:=base_url||'/gps-on-finish',body:='{}'::jsonb,
        headers:=jsonb_build_object('Content-Type','application/json','x-gps-job',token),timeout_milliseconds:=115000);
    exception when others then
      -- A temporarily unavailable dispatcher must never roll back trip_finish.
      update gps_worker.jobs set state='waiting',issue='dispatch',ticket=null,
        due_at=clock_timestamp()+interval '1 minute' where trip_id=j.trip_id;
    end;
  end loop;
end $$;
revoke all on function gps_worker.dispatch(uuid) from public,anon,authenticated,service_role;

create function gps_worker.on_finish() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select from public.trip_tracks where trip_id=new.id)
    or exists(select from fin.trip_settlements where trip_id=new.id)
    or (new.vehicle_id is null and not exists(select from public.vehicle_positions where trip_id=new.id)) then
    return new;
  end if;
  insert into gps_worker.jobs(trip_id,finished_at) values(new.id,new.finished_at)
    on conflict(trip_id) do nothing;
  if found then perform gps_worker.dispatch(new.id); end if;
  return new;
end $$;
revoke all on function gps_worker.on_finish() from public,anon,authenticated,service_role;
create trigger gps_first_build after update of status on public.trips
  for each row when(old.status='in_progress' and new.status='finished' and new.finished_at is not null and new.deleted_at is null)
  execute function gps_worker.on_finish();

-- Do not materialize the legacy gap-as-stop heuristic alongside the new
-- proposals. Keep the existing fallback for trips outside the queue.
do $$
declare f text:=pg_get_functiondef('public.trip_finish(uuid)'::regprocedure);
begin
  if strpos(f,'perform public.trip_detect_stays(p_trip);')=0 then raise exception 'Unexpected trip_finish'; end if;
  execute replace(f,'perform public.trip_detect_stays(p_trip);',
    'if not exists(select from gps_worker.jobs where trip_id=p_trip) then perform public.trip_detect_stays(p_trip); end if;');
end $$;

-- This legacy scheduled closer runs without an auth.uid(). Its user-facing
-- mileage reader returns NULL in that case, even for an explicit odometer.
do $$
declare fn regprocedure:=to_regprocedure('public.trips_autoclose_stale()'); src text;
begin
  if fn is null then return; end if;
  src:=pg_get_functiondef(fn);
  if strpos(src,'fact_km = public.trip_fact_km(id)')=0 then raise exception 'Unexpected scheduled closer'; end if;
  execute replace(src,'fact_km = public.trip_fact_km(id)',
    $fix$fact_km = case when fact_km_source='odometer' then fact_km else public.trip_fact_km(id) end$fix$);
end $$;

-- Only the service RPC can advance an issued ticket. A lost HTTP response
-- cannot trigger a second save. Claim, continuation and finish are fenced
-- by the ticket, the trip revision, the GPS digest and its latest timestamp.
create function gps_worker.step(p_ticket uuid,p_action text,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  j gps_worker.jobs; t public.trips; snapshot jsonb; config jsonb; samples jsonb;
  answer jsonb; issue_code text; next_state text; partial boolean:=false;
begin
  if auth.uid() is not null then raise insufficient_privilege; end if;
  select * into j from gps_worker.jobs where ticket=p_ticket and due_at>clock_timestamp() for update;
  if not found or (p_action='claim' and j.state<>'sent') or (p_action<>'claim' and j.state<>'running') then
    return null;
  end if;
  select * into t from public.trips where id=j.trip_id for update;
  if not found or t.deleted_at is not null or t.status<>'finished' or t.finished_at is distinct from j.finished_at
     or exists(select from public.trip_tracks where trip_id=j.trip_id)
     or exists(select from fin.trip_settlements where trip_id=j.trip_id)
     or dlight_private.trip_gps_no_work_current(j.trip_id) then
    next_state:='skipped';
  elsif p_action='claim' then
    snapshot:=gps_worker.track_rebuild_context(t.id);
    select jsonb_build_object('stay_radius_m',stay_radius_m,'stay_min_minutes',stay_min_minutes,
      'track_slack',track_slack,'track_max_kmh',track_max_kmh) into config from public.settings where id;
    select jsonb_agg(jsonb_build_object('lat',lat,'lng',lng,'ts',ts,'status',status,'moving',moving,'speed',speed) order by ts,id)
      into samples from public.vehicle_positions where trip_id=t.id and lat is not null and lng is not null
      and ts between t.started_at and t.finished_at and ts<=(snapshot->>'source_to')::timestamptz;
    if coalesce(jsonb_array_length(samples),0)<2 then
      issue_code:='no_gps';
    else
      update gps_worker.jobs set state='running',revision=t.workbench_revision,
        source_to=(snapshot->>'source_to')::timestamptz,digest=snapshot->>'source_digest',
        due_at=clock_timestamp()+interval '3 minutes' where trip_id=t.id;
      return jsonb_build_object('state','running','settings',config,'points',samples,
        'routes',coalesce(j.routes,'[]'::jsonb),'context',jsonb_set(snapshot,'{trip}',jsonb_build_object(
          'started_at',t.started_at,'finished_at',t.finished_at,'route_stops',t.route_stops)));
    end if;
  elsif p_action='save' then
    if t.workbench_revision is distinct from j.revision or j.source_to is distinct from
        (select max(ts) from public.vehicle_positions where trip_id=t.id and lat is not null and lng is not null) then
      issue_code:='changed';
    elsif p_payload#>>'{track,presence,algorithm}' is distinct from '2'
        or (p_payload#>>'{track,presence,usable}') is distinct from 'true'
        or coalesce((p_payload#>>'{track,presence,quality,accepted}')::integer,0)<2 then
      issue_code:='unreliable';
    else
      begin
        -- NULL keeps an explicitly entered odometer authoritative. The same
        -- SQL validation as the manager action checks all supplied evidence.
        answer:=gps_worker.track_rebuild_save(t.id,j.revision,j.source_to,j.digest,p_payload->'track',
          case when t.fact_km_source is distinct from 'odometer' then (p_payload->>'km')::numeric end,
          case when t.fact_km_source is distinct from 'odometer' then 'track' end,p_payload->>'note');
        next_state:=case when (answer->>'gps_preserved')::boolean then 'skipped' else 'saved' end;
      exception when serialization_failure then issue_code:='changed';
      when raise_exception or sqlstate '55000' then
        issue_code:='validation'; next_state:='review';
      end;
    end if;
  elsif p_action='continue' then
    partial:=true;
  elsif p_action='retry' then
    issue_code:=case when p_payload->>'reason'='unreliable' then 'unreliable' else 'routing' end;
  else
    raise exception 'Unknown GPS operation';
  end if;

  if next_state is null then
    next_state:=case when partial and j.slices<11 then 'waiting'
      when partial or j.attempts>=5 or (issue_code in ('no_gps','unreliable') and j.attempts>=3) then 'review'
      else 'waiting' end;
  end if;
  update gps_worker.jobs set state=next_state,issue=issue_code,ticket=null,
    attempts=attempts-case when partial then 1 else 0 end,slices=slices+case when partial then 1 else 0 end,
    routes=case when next_state='waiting' then coalesce(p_payload->'routes',routes) end,
    due_at=case when next_state='waiting' then clock_timestamp()+case
      when partial or j.attempts=1 then interval '1 minute'
      when j.attempts=2 then interval '3 minutes'
      when j.attempts=3 then interval '10 minutes' else interval '30 minutes' end end
    where trip_id=j.trip_id;
  return jsonb_build_object('state',next_state);
end $$;
create function public.trip_gps_build_step(p_ticket uuid,p_action text,p_payload jsonb default '{}')
returns jsonb language sql security invoker set search_path='' as $$
  select gps_worker.step(p_ticket,p_action,p_payload)
$$;
revoke all on function gps_worker.step(uuid,text,jsonb),public.trip_gps_build_step(uuid,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function gps_worker.step(uuid,text,jsonb),public.trip_gps_build_step(uuid,text,jsonb) to service_role;

-- An engineer or manager may see progress, never a ticket, route cache or
-- coordinates through this API. Polling is read only and cannot enqueue work.
create function dlight_private.gps_initial_status(p_trip uuid) returns text
language sql stable security definer set search_path='' as $$
  select case when j.state in ('sent','running') then 'building'
              when j.state='waiting' and j.issue in ('no_gps','unreliable') then 'waiting_gps'
              when j.state='waiting' and j.issue is not null then 'retrying'
              when j.state='waiting' then 'building'
              else j.state end
  from gps_worker.jobs j join public.trips t on t.id=j.trip_id
  where t.id=p_trip and t.deleted_at is null and t.status='finished'
    and auth.uid() is not null and public.user_role() is not null
    and (dlight_private.responsibility_manager('trip',t.id) or auth.uid()=t.lead_engineer or auth.uid()=any(t.engineer_ids))
$$;
create function public.trip_gps_build_status(p_trip uuid) returns text
language sql stable security invoker set search_path='' as $$select dlight_private.gps_initial_status(p_trip)$$;
revoke all on function dlight_private.gps_initial_status(uuid),public.trip_gps_build_status(uuid)
  from public,anon,authenticated;
grant execute on function dlight_private.gps_initial_status(uuid),public.trip_gps_build_status(uuid) to authenticated;

-- The first call is part of the closing transaction. Cron only rescues
-- failed dispatches, late GPS, expired leases or unfinished routing batches.
select cron.schedule('gps-first-build-retry','* * * * *','select gps_worker.dispatch()');
notify pgrst, 'reload schema';
