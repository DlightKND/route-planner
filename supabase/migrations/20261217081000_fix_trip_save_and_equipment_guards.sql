-- Fix trip creation and pre-migration cancellation regressions introduced with
-- equipment binding and work carry-over (20261216191922_equipment_carry.sql):
-- 1. Stop creating legacy shadow rows in public.service_orders when inserting a
--    new trip without service_order_id (modern trips link tasks via
--    public.trip_service_orders).
-- 2. Prevent trip_jobs_order from synthesizing a seed task during
--    dlight_private.trip_plan_save_tasks, which writes explicit task links right
--    after public.trip_plan_save returns (avoids failing on multi-machine jobs).
-- 3. Exclude historical legacy shadow rows (legacy_trip_id IS NOT NULL /
--    job_id IS NULL) and cancelled records from fin.machine_queue().
-- 4. Permit cancelling and trashing/restoring pre-migration jobs and tasks
--    without equipment_id, and allow writing off carry-over balances when a
--    request is cancelled as well as closed.
begin;

create function pg_temp.edit_equipment_fix_fn(sig regprocedure, old_text text, new_text text)
returns void language plpgsql as $$
declare body text := pg_get_functiondef(sig);
begin
  if array_length(string_to_array(body, old_text), 1) <> 2 or strpos(body, old_text) = 0 then
    raise exception 'Expected one match in % for %', sig, old_text;
  end if;
  execute replace(body, old_text, new_text);
end $$;

-- 1. Drop the legacy NOT NULL requirement on trips.service_order_id and stop
--    creating legacy shadow rows when service_order_id is null. Modern trips
--    link tasks through public.trip_service_orders. Keep immutability and
--    validation for explicitly parented trips.
alter table public.trips alter column service_order_id drop not null;

create or replace function dlight_private.trip_order_parent() returns trigger
language plpgsql security definer set search_path='' as $$
declare o public.service_orders;
begin
  if tg_op='UPDATE' then
    if new.service_order_id is distinct from old.service_order_id then
      raise exception 'Перенос выезда между заданиями запрещён';
    end if;
    return new;
  end if;
  if new.service_order_id is not null then
    select * into o from public.service_orders where id=new.service_order_id for update;
    if not found or o.work_mode<>'onsite' or o.status in ('completed','cancelled','review') then
      raise exception 'Задание недоступно для нового выезда';
    end if;
  end if;
  return new;
end $$;
revoke all on function dlight_private.trip_order_parent() from public,anon,authenticated;

-- 2. Skip automatic seed-task creation while trip_plan_save_tasks owns the
--    explicit trip_service_orders set for the transaction.
create or replace function dlight_private.trip_order_job() returns trigger
language plpgsql security definer set search_path='' as $$
declare tid uuid; jid uuid; oid uuid;
begin
  if tg_op='UPDATE' and new.trip_id=old.trip_id and new.job_id=old.job_id then
    update public.trip_service_orders tso set ordinal=coalesce(new.ord,0)
    from public.service_orders o where tso.trip_id=new.trip_id and tso.order_id=o.id and o.job_id=new.job_id;
    return new;
  end if;

  if tg_op='DELETE' or (tg_op='UPDATE' and (new.trip_id is distinct from old.trip_id or new.job_id is distinct from old.job_id)) then
    tid:=old.trip_id; jid:=old.job_id;
    if not exists(select 1 from public.trip_jobs where trip_id=tid and job_id=jid) then
      delete from public.trip_service_orders tso using public.service_orders o
      where tso.trip_id=tid and tso.order_id=o.id and o.job_id=jid;
    end if;
    if tg_op='DELETE' then return old; end if;
  end if;

  if current_setting('dlight.trip_tasks_managed',true)='1' then return new; end if;

  tid:=new.trip_id; jid:=new.job_id;
  -- A task-aware editor has already selected the work for this request.
  if exists(select 1 from public.trip_service_orders tso join public.service_orders o on o.id=tso.order_id
            where tso.trip_id=tid and o.job_id=jid) then return new; end if;
  oid:=dlight_private.ensure_request_seed(jid);
  insert into public.trip_service_orders(trip_id,order_id,ordinal,link_source,created_by)
  values(tid,oid,coalesce(new.ord,0),'legacy_job_sync',auth.uid()) on conflict do nothing;
  return new;
end $$;
revoke all on function dlight_private.trip_order_job() from public,anon,authenticated;

select pg_temp.edit_equipment_fix_fn(
  'dlight_private.trip_plan_save_tasks(uuid,integer,jsonb,uuid[],text,jsonb)',
  '  tid:=public.trip_plan_save(p_trip,p_expected,p_plan,requests,p_reason,p_stays);',
  E'  perform set_config(\'dlight.trip_tasks_managed\',\'1\',true);\n  tid:=public.trip_plan_save(p_trip,p_expected,p_plan,requests,p_reason,p_stays);\n  perform set_config(\'dlight.trip_tasks_managed\',\'\',true);'
);

-- 3. Exclude historical legacy shadow tasks and cancelled records from the
--    missing-equipment review queue.
create or replace function fin.machine_queue() returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(q) order by q.kind,q.number),'[]') from (
    select 'job' kind,j.id,j.number,j.title,j.client_id,null::uuid parent,null::bigint parent_number,'{}'::uuid[] choices
    from public.jobs j
    where j.deleted_at is null and j.status<>'cancelled' and cardinality(j.equipment_ids)=0
    union all
    select 'order',o.id,o.number,o.title,j.client_id,o.job_id,j.number,j.equipment_ids
    from public.service_orders o
    join public.jobs j on j.id=o.job_id
    where o.deleted_at is null and o.legacy_trip_id is null and o.status<>'cancelled'
      and o.equipment_id is null and j.deleted_at is null
  ) q
$$;
revoke all on function fin.machine_queue() from public,anon,authenticated;

-- 4. Allow cancelling/trashing/restoring pre-migration records without
--    equipment, and support carry-over write-offs on request cancellation.
create or replace function fin.machine_task_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare ids uuid[];
begin
  if tg_op='UPDATE' then
    if old.equipment_id is null and new.equipment_id is null and new.status<>old.status and new.status<>'cancelled'
       and not (old.deleted_at is not null and new.deleted_at is null and new.status is not distinct from old.deleted_status) then
      raise exception 'Укажите технику задания до смены стадии';
    end if;
    if old.equipment_id is not null and (old.equipment_id is distinct from new.equipment_id or new.job_id is distinct from old.job_id) then
      raise exception 'Техника задания зафиксирована';
    end if;
    if new.equipment_id is not distinct from old.equipment_id and old.job_id is not distinct from new.job_id then
      return new;
    end if;
    if fin.actor_role() is distinct from 'admin' then
      raise exception 'Привязка доступна диспетчеру';
    end if;
  end if;
  if new.job_id is null then
    if tg_op='INSERT' or not exists(select from public.equipment where id=new.equipment_id and deleted_at is null) then
      raise exception 'Выберите заявку и технику';
    end if;
  else
    select equipment_ids into ids from public.jobs where id=new.job_id and deleted_at is null for update;
    if new.equipment_id is null and cardinality(ids)=1 then new.equipment_id:=ids[1]; end if;
    if not coalesce(new.equipment_id=any(ids),false) then
      raise exception 'Выберите одну единицу техники из заявки';
    end if;
  end if;
  return new;
end $$;
revoke all on function fin.machine_task_guard() from public,anon,authenticated;

create or replace function fin.machine_job_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' and old.status<>new.status and new.status<>'cancelled'
     and cardinality(old.equipment_ids)=0 and cardinality(new.equipment_ids)=0 then
    raise exception 'Укажите технику заявки до смены стадии';
  end if;
  if tg_op='INSERT' and cardinality(new.equipment_ids)=0 and new.equipment_id is not null then
    new.equipment_ids:=array[new.equipment_id];
  end if;
  if tg_op='INSERT' or new.equipment_ids is distinct from old.equipment_ids or new.client_id is distinct from old.client_id or new.equipment_id is distinct from old.equipment_id then
    if tg_op='UPDATE' and fin.actor_role() is distinct from 'admin' then
      raise exception 'Технику меняет диспетчер';
    end if;
    if cardinality(new.equipment_ids)=0 or array_ndims(new.equipment_ids)<>1 or array_lower(new.equipment_ids,1)<>1
       or cardinality(new.equipment_ids)<>(select count(*) from public.equipment e where e.id=any(new.equipment_ids)
             and e.client_id=new.client_id and e.deleted_at is null) then
      raise exception 'Выберите технику клиента без повторов';
    end if;
    if new.equipment_id is distinct from new.equipment_ids[1] then
      raise exception 'Обновите список техники заявки';
    end if;
    if exists(select from public.service_orders o where o.job_id=new.id and o.equipment_id is not null
        and not(o.equipment_id=any(new.equipment_ids))) then
      raise exception 'Техника уже используется в задании';
    end if;
  end if;
  if new.status in ('done','cancelled') and (tg_op='INSERT' or new.status<>old.status) then
    if new.status='done' and exists(select from public.service_orders where job_id=new.id and deleted_at is null and status<>'cancelled' and equipment_id is null) then
      raise exception 'Сначала укажите технику всех заданий';
    end if;
    if exists(select from fin.work_carry where job_id=new.id and target_id is null and off_at is null) then
      raise exception 'Остались работы. Подтвердите списание с причиной в карточке заявки';
    end if;
  end if;
  return new;
end $$;
revoke all on function fin.machine_job_guard() from public,anon,authenticated;

select pg_temp.edit_equipment_fix_fn(
  'dlight_private.request_finance_save(uuid,jsonb,jsonb,jsonb)',
  $q$if job.status<>'done' and p_rec->>'status'='done' and p_rec ? 'writeoff_ids' then$q$,
  $q$if job.status not in ('done','cancelled') and p_rec->>'status' in ('done','cancelled') and p_rec ? 'writeoff_ids' then$q$
);

drop function public.fin_job_finish(uuid,uuid[],text,text);
create function public.fin_job_finish(p_job uuid,p_sources uuid[],p_reason text,p_intervention text,p_status text default 'done') returns void
language plpgsql security definer set search_path='' as $$
begin
  perform fin.require_role(array['admin','logist','engineer']);
  if coalesce(p_status,'') not in ('done','cancelled') then
    raise exception 'Недопустимый итоговый статус заявки';
  end if;
  perform 1 from public.jobs where id=p_job and deleted_at is null and status not in ('done','cancelled') for update;
  if not found then raise exception 'Обновите заявку'; end if;
  if not coalesce(dlight_private.responsibility_access('job',p_job),false) then
    raise exception 'Нет доступа к заявке';
  end if;
  perform fin.write_carry(p_job,p_sources,p_reason);
  if nullif(btrim(p_intervention),'') is not null then
    perform public.entity_status_intervene('job',p_job,p_status,p_intervention);
  elsif p_status='cancelled' then
    update public.jobs set status='cancelled' where id=p_job;
  else
    update public.jobs set status='done' where id=p_job;
  end if;
end $$;
revoke all on function public.fin_job_finish(uuid,uuid[],text,text,text) from public,anon;
grant execute on function public.fin_job_finish(uuid,uuid[],text,text,text) to authenticated;

notify pgrst, 'reload schema';
commit;
