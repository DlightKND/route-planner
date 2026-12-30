-- A visit may have been produced by the live tracker or any reconstruction
-- version. Preview never writes a manager decision. Existing signed decisions
-- always take priority, including decisions restored for another review.
create or replace function fin.gps_default(s public.trip_stays)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  ignored constant jsonb:='{"state":"rejected","automatic":true,"hours":0,"rows":[]}';
  job uuid:=s.job_id;
  chosen uuid;
  people uuid[];
  choices uuid[];
  mins numeric;
  hours numeric;
  parts jsonb;
begin
  if s.status is distinct from 'detected'
    or exists(select from fin.stay_decisions d where d.stay_id=s.id)
    or exists(select from fin.stay_task_hours h where h.stay_id=s.id) then return null; end if;
  -- An assigned order is stronger than an inferred job. Never charge the
  -- only task on the trip for a stop that does not belong to it.
  if s.service_order_id is not null then
    select r.task_id,r.job_id into chosen,job from fin.trip_task_rows(s.trip_id) r
      where r.task_id=s.service_order_id and (s.job_id is null or r.job_id=s.job_id);
    job:=coalesce(job,s.job_id);
  end if;
  if job is null or not (exists(select from public.trip_jobs where trip_id=s.trip_id and job_id=job)
      or exists(select from public.trip_job_history where trip_id=s.trip_id and job_id=job)) then
    return ignored;
  end if;
  select array_agg(r.task_id order by r.ordinal,r.task_id) into choices
    from fin.trip_task_rows(s.trip_id) r where r.job_id=job and (chosen is null or r.task_id=chosen);
  if choices is null then return ignored; end if;

  if s.presence_evidence is not null then
    mins:=dlight_private.interval_minutes(dlight_private.presence_intervals(
      s.presence_evidence,fin.recovery_acceptance(s,'{"mode":"full"}')));
  else
    mins:=coalesce(s.minutes_mgr,s.minutes_raw,extract(epoch from s.stay_to-s.stay_from)/60);
  end if;
  mins:=round(mins,3);
  hours:=round(mins/60,3);
  if coalesce(hours,0)<=0 then return ignored; end if;

  people:=nullif(s.crew_ids,'{}'::uuid[]);
  if people is null and cardinality(choices)=1 then people:=nullif(fin.stay_people(s,choices[1]),'{}'::uuid[]); end if;
  if people is null then select fin.trip_crew(t) into people from public.trips t where t.id=s.trip_id; end if;
  if coalesce(cardinality(people),0)=0 or (select count(*) from public.profiles where id=any(people))<>cardinality(people)
    then return null; end if;

  -- Share a single visit between tasks of this job only. Respect planned
  -- hours, or split evenly when no hours are planned. Rounding cumulative
  -- boundaries keeps the total exact even for a very short visit.
  with weights as (
    select c.task_id,c.ordinal,greatest(0,c.work_hours) w from fin.trip_circles c
     where c.trip_id=s.trip_id and c.task_id=any(choices) and c.state<>'cancelled'
  ), scaled as (
    select task_id,ordinal,case when sum(w) over()>0 then w else 1 end weight from weights
  ), edges as (
    select task_id,ordinal,round(hours*sum(weight) over(order by ordinal,task_id)/sum(weight) over(),3) edge from scaled
  ), rows as (
    select task_id,ordinal,edge-lag(edge,1,0::numeric) over(order by ordinal,task_id) part from edges
  )
  select jsonb_agg(jsonb_build_object('task_id',task_id,'hours',part,'explicit',false) order by ordinal,task_id)
    into parts from rows where part>0;
  return jsonb_build_object('state','ok','automatic',true,'minutes',mins,'hours',hours,'crew',people,'rows',parts);
end $$;

-- Pending financial settings for the next acceptance only. The previous
-- settlement and hours also remain in the permanent audit log.
create table fin.trip_rechecks(
  trip_id uuid primary key references public.trips(id) on delete cascade,
  previous jsonb not null
);
alter table fin.trip_rechecks enable row level security;
revoke all on fin.trip_rechecks from public,anon,authenticated;
create policy no_direct_access on fin.trip_rechecks for all to public using(false) with check(false);

create function pg_temp.gps_review_patch(fn regprocedure,needle text,replacement text)
returns void language plpgsql set search_path='' as $$
declare src text:=pg_get_functiondef(fn);
begin
  if (length(src)-length(replace(src,needle,'')))/length(needle)<>1 then
    raise exception 'Unexpected predecessor % for %',needle,fn;
  end if;
  execute replace(src,needle,replacement);
end $$;

select pg_temp.gps_review_patch('fin.apply_gps_defaults(uuid)',
  $a$case when proposal->>'state'='ok' then 'task' else 'ignore' end$a$,
  $a$case when proposal->>'state'<>'ok' then 'ignore' when jsonb_array_length(proposal->'rows')>1 then 'split' else 'task' end$a$);
-- The legacy presence editor must respect the same settlement boundary.
select pg_temp.gps_review_patch('public.trip_presence_save(uuid,integer,jsonb,text)',
  $a$if t.workbench_revision is distinct from p_expected then$a$,
  $a$if exists(select from fin.trip_settlements where trip_id=p_trip) then
          raise exception 'Сначала верните выезд на проверку.' using errcode='55000';
        end if;
        if t.workbench_revision is distinct from p_expected then$a$);
-- Keep the journal badge consistent with the decision screen. Carry only
-- a count, without exposing assignments, crew or money in the register.
select pg_temp.gps_review_patch('dlight_private.trip_periods(uuid[])',
  $a$jsonb_object_agg(t.id,fin.trip_period(t))$a$,
  $a$jsonb_object_agg(t.id,fin.trip_period(t)||case when t.status='finished' and public.user_role()='admin'
     then coalesce((select jsonb_build_object('auto_stays',count(*)) from public.trip_stays s
       where s.trip_id=t.id and s.status='detected' and s.id not in (select fin.gps_fragment_ids(t.id))
       and fin.gps_default(s) is not null having count(*)>0),'{}'::jsonb) else '{}'::jsonb end)$a$);
select pg_temp.gps_review_patch('public.fin_gps_review_view(uuid)',
  $a$case when x.split->>'state'='ok' then 'task' else 'ignore' end$a$,
  $a$case when x.split->>'state'<>'ok' then 'ignore' when jsonb_array_length(x.split->'rows')>1 then 'split' else 'task' end$a$);
select pg_temp.gps_review_patch('public.fin_gps_review_view(uuid)',
  $a$and cardinality(fin.stay_people(s,(e->>'task_id')::uuid))=0$a$,
  $a$and coalesce(jsonb_array_length(sp.split->'crew'),cardinality(fin.stay_people(s,(e->>'task_id')::uuid)))=0$a$);
select pg_temp.gps_review_patch('fin.trip_settlement_draft(uuid,integer,text)',
  $a$v_crew := fin.stay_people(v_stay,v_key::uuid);$a$,
  $a$v_crew := case when v_split?'crew' then array(select value::uuid from jsonb_array_elements_text(v_split->'crew'))
        else fin.stay_people(v_stay,v_key::uuid) end;$a$);

-- A revised attribution, new evidence, task weights and a changed settlement
-- all invalidate both the displayed defaults and the confirmation to reopen.
select pg_temp.gps_review_patch('fin.review_version(uuid)',
  $a$t.status,t.workbench_revision,$a$,
  $a$t.status,t.workbench_revision,
    (select s.revision from fin.trip_settlements s where s.trip_id=t.id),$a$);
select pg_temp.gps_review_patch('fin.review_version(uuid)',
  $a$c.id,c.revision,c.state,c.income_total,c.task_id,o.job_id,$a$,
  $a$c.id,c.revision,c.state,c.income_total,c.task_id,o.job_id,c.work_hours,c.ordinal,o.status,
       (select f.revision from fin.task_fact_state f where f.task_id=c.task_id),
       (select extract(epoch from f.closed_at) from fin.task_closures f where f.task_id=c.task_id),$a$);
select pg_temp.gps_review_patch('fin.review_version(uuid)',
  $a$s.id,s.status,s.job_id,s.crew_ids,$a$,
  $a$s.id,s.status,s.job_id,s.service_order_id,s.presence_evidence,s.crew_ids,$a$);

-- Do not double post money or lose a previous explicit correction.
select pg_temp.gps_review_patch('fin.trip_period(public.trips,text)',
  $a$  actual:=suggested;
  if p_return_local is not null then$a$,
  $a$  actual:=suggested;
  if editable and p_return_local is null then
    select (r.previous#>>'{fact_period,returned_at}')::timestamptz into actual
      from fin.trip_rechecks r where r.trip_id=t.id and r.previous#>>'{fact_period,source}'='manual';
    if actual>t.started_at and actual between earliest and recorded then origin:='manual';
    else actual:=suggested; end if;
  end if;
  if p_return_local is not null and p_return_local<>'auto' then$a$);
select pg_temp.gps_review_patch('fin.trip_settlement_draft(uuid,integer,text)',
  $a$v_nights := coalesce(p_fact_nights, greatest(0, v_days - 1));$a$,
  $a$v_nights := coalesce(p_fact_nights,
    (select (previous->>'fact_nights')::integer from fin.trip_rechecks where trip_id=p_trip_id
       and p_return_local is null and (previous->>'fact_days')::integer=v_days),
    greatest(0, v_days - 1));$a$);
select pg_temp.gps_review_patch('dlight_private.accept_trip_period(text,uuid,integer,uuid[],text,text)',
  $a$  insert into fin.task_presence(trip_id, task_id, profile_id, hours)$a$,
  $a$  update fin.trip_settlements s set
    income_delta=coalesce(r.previous->'income_delta','{}'::jsonb),
    income_delta_reason=r.previous->>'income_delta_reason',
    revision=(r.previous->>'revision')::integer+1
    from fin.trip_rechecks r where r.trip_id=p_trip_id and s.trip_id=r.trip_id;
  delete from fin.trip_rechecks where trip_id=p_trip_id;
  insert into fin.task_presence(trip_id, task_id, profile_id, hours)$a$);
drop function pg_temp.gps_review_patch(regprocedure,text,text);

-- Return only the dependencies that a manager is about to reopen. The
-- server compares this list again after locking, including cancellations.
create function dlight_private.trip_reopen_preview(p_trip_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  uid uuid:=fin.require_role(array['admin']);
  t public.trips;
  tasks jsonb;
  requests jsonb;
begin
  select * into t from public.trips where id=p_trip_id and deleted_at is null;
  if uid is null or not found or not coalesce(dlight_private.responsibility_manager('trip',p_trip_id),false) then
    raise exception 'Вернуть выезд может только менеджер выезда.' using errcode='42501';
  end if;
  if t.status not in ('done','finished') or (t.status<>'done' and
       not exists(select from fin.trip_settlements where trip_id=p_trip_id)) then
    raise exception 'Эта запись уже на проверке или выезд ещё не завершён.' using errcode='55000';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'number',o.number,'status',o.status,
    'closed',c.task_id is not null) order by o.number,o.id),'[]') into tasks
    from public.service_orders o left join fin.task_closures c on c.task_id=o.id
    where o.id in (select r.task_id from fin.trip_task_rows(t.id) r)
      and (c.task_id is not null or o.status in ('completed','cancelled'));
  select coalesce(jsonb_agg(jsonb_build_object('id',j.id,'number',j.number,'status',j.status)
    order by j.number,j.id),'[]') into requests from public.jobs j
    where j.status in ('done','cancelled') and j.id in (
      select r.job_id from fin.trip_task_rows(t.id) r join fin.task_closures c on c.task_id=r.task_id);
  return jsonb_build_object('trip_id',t.id,'number',t.number,'review_version',fin.review_version(t.id),
    'tasks',tasks,'jobs',requests,'has_work',exists(select from fin.work_facts where trip_id=t.id));
end $$;

create function dlight_private.trip_reopen(p_operation_id text,p_trip_id uuid,p_reason text,p_expected jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=fin.require_role(array['admin']);
  reason text:=btrim(p_reason);
  payload jsonb:=jsonb_build_object('trip_id',p_trip_id,'reason',reason,'expected',p_expected);
  t public.trips;
  j public.jobs;
  settlement fin.trip_settlements;
  previous jsonb;
  preview jsonb;
  dep jsonb;
  result jsonb;
begin
  result:=fin.op_replay(p_operation_id,'fin_trip_reopen',payload);
  if result is not null then return result; end if;
  if length(coalesce(reason,'')) not between 5 and 1000 then
    raise exception 'Укажите причину возврата от 5 до 1000 символов.' using errcode='22023';
  end if;
  select * into t from public.trips where id=p_trip_id and deleted_at is null for update;
  if uid is null or not found or not coalesce(dlight_private.responsibility_manager('trip',p_trip_id),false) then
    raise exception 'Вернуть выезд может только менеджер выезда.' using errcode='42501';
  end if;
  -- Task closure takes the order lock before the settlement lock.
  perform 1 from public.service_orders o where o.id in
    (select r.task_id from fin.trip_task_rows(t.id) r) order by o.id for update;
  perform 1 from public.jobs x where x.id in
    (select r.job_id from fin.trip_task_rows(t.id) r join fin.task_closures c on c.task_id=r.task_id)
    order by x.id for update;
  select * into settlement from fin.trip_settlements where trip_id=t.id for update;
  preview:=dlight_private.trip_reopen_preview(t.id);
  if p_expected is distinct from preview then
    raise exception 'Состав выезда или расчёт изменился. Откройте возврат ещё раз.' using errcode='PT409';
  end if;
  -- The caller explicitly confirms the listed documents. Each transition
  -- goes through its existing business guards; the entire return is atomic.
  for dep in select value from jsonb_array_elements(preview->'jobs') loop
    select * into strict j from public.jobs where id=(dep->>'id')::uuid;
    if j.deleted_at is not null or not coalesce(dlight_private.responsibility_manager('job',j.id),false) then
      raise exception 'Нет доступа к заявке №%.',j.number using errcode='42501';
    end if;
    if j.owner_id=uid and j.curator_id is distinct from uid then
      perform dlight_private.record_status_intervention('job',j.id,'in_progress',reason);
    end if;
    update public.jobs set status='in_progress' where id=j.id;
  end loop;
  for dep in select value from jsonb_array_elements(preview->'tasks') loop
    if dep->>'status'='cancelled' or not (dep->>'closed')::boolean then
      raise exception 'Сначала проверьте статус задания №%.',dep->>'number' using errcode='55000';
    end if;
    perform public.fin_task_reopen(gen_random_uuid()::text,(dep->>'id')::uuid,reason);
  end loop;

  previous:=jsonb_build_object('settlement',to_jsonb(settlement),'status',t.status,
    'presence',(select coalesce(jsonb_agg(h order by h.task_id,h.profile_id),'[]') from fin.task_presence h where h.trip_id=t.id),
    'tasks',preview->'tasks','jobs',preview->'jobs');
  if settlement.trip_id is not null then
    insert into fin.trip_rechecks(trip_id,previous) values(t.id,to_jsonb(settlement));
  end if;
  delete from fin.task_presence where trip_id=t.id;
  delete from fin.trip_settlements where trip_id=t.id;
  -- Invalidate any task fact editor that was open during the return. Work
  -- allocations remain editable after acceptance and are never erased.
  insert into fin.task_fact_state as f(task_id,revision)
    select distinct r.task_id,1 from fin.trip_task_rows(t.id) r
    on conflict(task_id) do update set revision=f.revision+1;
  if t.status='done' and t.owner_id=uid and t.curator_id is distinct from uid then
    perform dlight_private.record_status_intervention('trip',t.id,'finished',reason);
  end if;
  perform set_config('dlight.via_rpc','1',true);
  perform set_config('dlight.change_reason',reason,true);
  update public.trips set status='finished',workbench_revision=workbench_revision+1 where id=t.id;
  result:=jsonb_build_object('trip_id',t.id,'status','finished','tasks',preview->'tasks','jobs',preview->'jobs');
  perform fin.log_audit('trip',t.id,'trip_reopen',reason,previous,result);
  return fin.op_record(p_operation_id,'fin_trip_reopen',payload,result);
end $$;

create function public.fin_trip_reopen_preview(p_trip_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select dlight_private.trip_reopen_preview(p_trip_id)
$$;
create function public.fin_trip_reopen(p_operation_id text,p_trip_id uuid,p_reason text,p_expected jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select dlight_private.trip_reopen(p_operation_id,p_trip_id,p_reason,p_expected)
$$;
revoke all on function dlight_private.trip_reopen_preview(uuid),dlight_private.trip_reopen(text,uuid,text,jsonb),
  public.fin_trip_reopen_preview(uuid),public.fin_trip_reopen(text,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function dlight_private.trip_reopen_preview(uuid),dlight_private.trip_reopen(text,uuid,text,jsonb),
  public.fin_trip_reopen_preview(uuid),public.fin_trip_reopen(text,uuid,text,jsonb) to authenticated;

-- A corrected stay can reduce an engineer's hours. Keep the manager's work
-- breakdown, but do not close a task with more hours than the new presence.
create function fin.check_task_hours_before_close()
returns trigger language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
  select t.number into n from public.trips t
    join fin.work_facts w on w.trip_id=t.id join fin.work_fact_hours h on h.work_fact_id=w.id
    left join fin.task_presence p on p.trip_id=t.id and p.task_id=w.task_id and p.profile_id=h.profile_id
    where w.task_id=new.task_id
    group by t.id,t.number,h.profile_id,p.hours having sum(h.hours)>coalesce(p.hours,0)
    order by t.number limit 1;
  if found then
    raise exception 'В выезде №% распределено больше часов, чем подтверждено. Исправьте часы работ.',n using errcode='55000';
  end if;
  return new;
end $$;
revoke all on function fin.check_task_hours_before_close() from public,anon,authenticated;
create trigger check_task_hours_before_close before insert on fin.task_closures
  for each row execute function fin.check_task_hours_before_close();
notify pgrst,'reload schema';
