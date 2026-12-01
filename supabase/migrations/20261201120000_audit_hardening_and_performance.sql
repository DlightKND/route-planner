-- Consolidated Supabase Audit Hardening, Integrity & Performance Migration (01.12.2026)
--
-- Covers:
--   1. Function privilege hardening (REVOKE FROM public, anon) & search_path hardening
--   2. Security guards: engineer jobs UPDATE guard (blocks deleted_at / manager fields),
--      customers direct DELETE block, RLS on dlight_private.planner_trip_origins
--   3. Storage hardening: job-photos bucket declaration & delete policy restriction,
--      comment-files allowed_mime_types allowlist, comment_file_orphans() cleanup RPC
--   4. RLS performance (InitPlan short-circuiting & TO authenticated) eliminating
--      per-row SECURITY DEFINER / set_config fanout on service_orders, trips, trip_stays
--   5. Missing FK & hot-query indexes (telemetry archive, unassigned_tracks, push events)
--   6. Data integrity & concurrency fixes:
--      - trash_purge_due(): row-by-row RESTRICT-safe purge returning purged_photo_paths
--      - entity_finance_read(): non-economy Plan/Fact mode (hide_economy=true) for engineers
--      - service_order_request_remainders(): account for parent.transferred_qty
--      - trip_presence_save(): interval-level engineer overlap check (accepted_intervals)
--      - Deadlock & session idempotency fixes (order_work_sessions, order_trip_result_write*,
--        planner_apply deterministic lock order)
--      - gps_existing_trip_link(): populate vehicle_label, bump workbench_revision, update
--        vehicle_telemetry_archive.trip_id + one-time backfill for missing vehicle_label
--      - Migrate remaining numeric trips.overrides->>'cost' into finance_adjustments
--   7. Retention cleanup job + staggered, pre-checked, header-authenticated push crons

begin;

-- ============================================================================
-- 1. FUNCTION GRANTS, SEARCH_PATH & VEHICLE STATE SYNC TRIGGER
-- ============================================================================

do $$
begin
  if to_regclass('public.trip_tracking_sessions') is not null
     and to_regclass('public.push_subs') is not null
     and to_regclass('public.push_log') is not null
     and to_regprocedure('public.trip_planned_start_at(public.trips)') is not null then
    execute $fn$
      create or replace function public.push_due(p_kind text default 'trip_today')
      returns table(sub_id uuid,endpoint text,p256dh text,auth text,user_id uuid,trip_id uuid,title text,body text)
      language plpgsql stable security definer set search_path = '' as $body$
      begin
        if current_user not in ('postgres', 'supabase_admin', 'service_role')
           and coalesce(auth.role(), '') is distinct from 'service_role' then
          raise exception 'push_due вызывается только служебной функцией';
        end if;
        return query
        with due as (
          select t.*, public.trip_planned_start_at(t) as planned_at, coalesce(s.shift_hours, 8) as shift_h
          from public.trips t cross join public.settings s
          where s.id = true and t.deleted_at is null and t.status in ('planned','assigned') and t.started_at is null
        ), recipients as (
          select d.*, d.lead_engineer as recipient, 'engineer'::text as recipient_kind
          from due d where d.lead_engineer is not null
          union all
          select d.*, p.id as recipient, 'manager'::text as recipient_kind
          from due d join public.profiles p on p.id = d.curator_id and p.active
        )
        select ps.id, ps.endpoint, ps.p256dh, ps.auth, r.recipient, r.id,
          case p_kind
            when 'trip_today' then 'Выезд сегодня'
            when 'trip_start_late' then 'Выезд не начат'
            when 'trip_escalated' then 'Выезд просрочен на сутки'
            when 'trip_move' then 'Машина покинула депо'
            else 'Выезд не начат' end,
          coalesce(v.name, r.vehicle_label, 'Машина') || ' · ' || to_char(r.date_from, 'DD.MM') ||
          case p_kind
            when 'trip_today' then '. Пора начинать выезд.'
            when 'trip_start_late' then '. Машина не покинула депо за рабочий день.'
            when 'trip_escalated' then '. Требуется начать, отменить или переназначить трек.'
            when 'trip_move' then ' движется вне депо, а выезд не начат.'
            else ' до сих пор не начала выезд.' end
        from recipients r
        join public.push_subs ps on ps.user_id = r.recipient and ps.fails < 5
        left join public.vehicles v on v.id = r.vehicle_id
        where r.planned_at is not null
          and (
            (p_kind = 'trip_today' and r.recipient_kind = 'engineer' and now() >= r.planned_at and now() < r.planned_at + interval '24 hours') or
            (p_kind = 'trip_start_late' and r.recipient_kind = 'engineer' and now() >= r.planned_at + make_interval(secs => round(r.shift_h * 3600))) or
            (p_kind = 'trip_late' and now() >= r.planned_at + make_interval(secs => round(r.shift_h * 3600))) or
            (p_kind = 'trip_escalated' and now() >= r.planned_at + interval '24 hours') or
            (p_kind = 'trip_move' and r.recipient_kind = 'engineer' and r.move_alert_sent)
          )
          and not exists(select 1 from public.push_log l where l.trip_id = r.id and l.user_id = r.recipient and l.kind = p_kind)

        union all

        select ps.id, ps.endpoint, ps.p256dh, ps.auth, t.lead_engineer, t.id,
          case when p_kind = 'trip_auto_started' then 'Выезд начат автоматически' else 'Машина вернулась в депо' end,
          coalesce(v.name, t.vehicle_label, 'Машина') || case when p_kind = 'trip_auto_started'
            then ' достаточно долго находилась вне депо. Старт восстановлен по первой точке выхода.'
            else '. Завершить выезд?' end
        from public.trip_tracking_sessions x
        join public.trips t on t.id = x.trip_id
        join public.push_subs ps on ps.user_id = t.lead_engineer and ps.fails < 5
        left join public.vehicles v on v.id = t.vehicle_id
        where t.lead_engineer is not null and (
            (p_kind = 'trip_auto_started' and x.start_source = 'depot_exit' and x.state in ('active','finish_candidate')) or
            (p_kind = 'trip_finish_candidate' and x.state = 'finish_candidate')
          ) and not exists(select 1 from public.push_log l where l.trip_id = t.id and l.user_id = t.lead_engineer and l.kind = p_kind);
      end $body$;
    $fn$;
    revoke all on function public.push_due(text) from public, anon, authenticated;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      grant execute on function public.push_due(text) to service_role;
    end if;
  end if;
end $$;

do $$
begin
  if to_regprocedure('public.active_trip_for_vehicle(uuid)') is not null then
    alter function public.active_trip_for_vehicle(uuid) set search_path = '';
    revoke all on function public.active_trip_for_vehicle(uuid) from public, anon, authenticated;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      grant execute on function public.active_trip_for_vehicle(uuid) to service_role;
    end if;
  end if;
  if to_regprocedure('public.register_equipment_visit(uuid)') is not null then
    revoke all on function public.register_equipment_visit(uuid) from public, anon;
    grant execute on function public.register_equipment_visit(uuid) to authenticated;
  end if;
  if to_regprocedure('public.soft_delete_customer(uuid)') is not null then
    revoke all on function public.soft_delete_customer(uuid) from public, anon;
    grant execute on function public.soft_delete_customer(uuid) to authenticated;
  end if;
  if to_regprocedure('public.register_repair_warranty(uuid,integer)') is not null then
    revoke all on function public.register_repair_warranty(uuid,integer) from public, anon;
    grant execute on function public.register_repair_warranty(uuid,integer) to authenticated;
  end if;
  if to_regprocedure('public.is_money_manager()') is not null then
    revoke all on function public.is_money_manager() from public, anon;
    grant execute on function public.is_money_manager() to authenticated;
  end if;
end $$;

-- Close pg_temp shadowing on legacy SECURITY DEFINER functions that set search_path = public
do $$
declare fn record;
begin
  for fn in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef
      and p.proconfig is not null
      and 'search_path=public' = any(p.proconfig)
  loop
    execute format('alter function %s set search_path = public, pg_temp', fn.sig);
  end loop;
end $$;

-- Track vehicle_id reassignment as well in sync_vehicle_active_trip
do $$
begin
  if to_regclass('public.trip_tracking_sessions') is not null
     and to_regclass('public.vehicle_state') is not null then
    execute $fn$
      create or replace function public.sync_vehicle_active_trip()
      returns trigger
      language plpgsql
      security definer
      set search_path = ''
      as $body$
      begin
        if tg_op = 'UPDATE' and old.vehicle_id is distinct from new.vehicle_id then
          update public.vehicle_state
             set trip_id = null
           where vehicle_id = old.vehicle_id
             and trip_id = old.trip_id;
        end if;
        if new.state in ('active','finish_candidate') then
          update public.vehicle_state
             set trip_id = new.trip_id
           where vehicle_id = new.vehicle_id
             and trip_id is distinct from new.trip_id;
        elsif tg_op = 'UPDATE'
              and old.state in ('active','finish_candidate')
              and new.state in ('closed','cancelled','reassigned') then
          update public.vehicle_state
             set trip_id = null
           where vehicle_id = new.vehicle_id
             and trip_id = new.trip_id;
        end if;
        return new;
      end $body$;
    $fn$;
    drop trigger if exists trip_tracking_vehicle_state_sync on public.trip_tracking_sessions;
    create trigger trip_tracking_vehicle_state_sync
      after insert or update of state, trip_id, vehicle_id on public.trip_tracking_sessions
      for each row execute function public.sync_vehicle_active_trip();
  end if;
end $$;

-- ============================================================================
-- 2. SECURITY GUARDS: JOBS ENGINEER UPDATE, CUSTOMERS DELETE, PRIVATE RLS
-- ============================================================================

create or replace function dlight_private.jobs_engineer_update_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  is_mgr boolean;
begin
  if current_user <> 'authenticated' then
    return new;
  end if;
  if to_regprocedure('dlight_private.responsibility_manager(text,uuid)') is not null then
    is_mgr := coalesce(dlight_private.responsibility_manager('job', old.id), false);
  else
    is_mgr := coalesce(public.user_role() in ('admin', 'logist'), false);
  end if;
  if is_mgr then
    return new;
  end if;
  if new.deleted_at is distinct from old.deleted_at then
    raise exception 'Удалять заявку может только диспетчер или куратор';
  end if;
  if new.client_id is distinct from old.client_id
     or new.equipment_id is distinct from old.equipment_id
     or new.due_date is distinct from old.due_date
     or new.assigned_engineer is distinct from old.assigned_engineer
     or new.engineer_ids is distinct from old.engineer_ids then
    raise exception 'Эти поля заявки изменяет диспетчер или куратор';
  end if;
  return new;
end $$;
revoke all on function dlight_private.jobs_engineer_update_guard() from public, anon, authenticated;

drop trigger if exists jobs_engineer_update_guard on public.jobs;
create trigger jobs_engineer_update_guard
  before update on public.jobs
  for each row execute function dlight_private.jobs_engineer_update_guard();

do $$
begin
  if to_regclass('public.customers') is not null then
    revoke delete on public.customers from public, anon, authenticated;
    drop policy if exists customers_read on public.customers;
    create policy customers_read on public.customers for select to authenticated
      using ((select public.user_role()) is not null);
    drop policy if exists customers_write on public.customers;
    drop policy if exists customers_insert on public.customers;
    drop policy if exists customers_update on public.customers;
    create policy customers_insert on public.customers for insert to authenticated
      with check ((select public.user_role()) in ('admin', 'logist'));
    create policy customers_update on public.customers for update to authenticated
      using ((select public.user_role()) in ('admin', 'logist'))
      with check ((select public.user_role()) in ('admin', 'logist'));
  end if;

  if to_regclass('dlight_private.planner_trip_origins') is not null then
    alter table dlight_private.planner_trip_origins enable row level security;
  end if;
end $$;

-- ============================================================================
-- 3. STORAGE HARDENING: JOB-PHOTOS, COMMENT-FILES & ORPHAN CLEANUP
-- ============================================================================

do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
    values (
      'job-photos', 'job-photos', false, 5242880,
      array['image/jpeg','image/png','image/webp']
    )
    on conflict (id) do update
      set public = false,
          file_size_limit = coalesce(storage.buckets.file_size_limit, 5242880),
          allowed_mime_types = coalesce(storage.buckets.allowed_mime_types, array['image/jpeg','image/png','image/webp']);

    update storage.buckets
       set allowed_mime_types = array[
         'image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif',
         'application/pdf','text/plain','text/csv',
         'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
         'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
         'application/zip','application/x-zip-compressed'
       ]
     where id = 'comment-files';
  end if;

  if to_regclass('storage.objects') is not null then
    if exists (
      select 1 from pg_policies
      where schemaname = 'storage' and tablename = 'objects' and policyname = 'job_photos_obj_del'
    ) then
      drop policy job_photos_obj_del on storage.objects;
      create policy job_photos_obj_del on storage.objects
        for delete to authenticated
        using (
          bucket_id = 'job-photos'
          and (
            (select public.user_role()) in ('admin', 'logist')
            or owner = (select auth.uid())
          )
        );
    end if;
  end if;
end $$;

do $$
begin
  if to_regclass('storage.objects') is not null
     and to_regclass('public.comment_attachments') is not null then
    execute $fn$
      create or replace function public.comment_file_orphans()
      returns setof text
      language plpgsql security definer set search_path = '' as $body$
      begin
        if current_user not in ('postgres', 'supabase_admin', 'service_role')
           and coalesce(auth.role(), '') is distinct from 'service_role' then
          raise exception 'comment_file_orphans вызывается только служебной функцией';
        end if;

        -- Remove attachment metadata whose parent comment was deleted
        delete from public.comment_attachments a
        where (a.comment_kind = 'job' and not exists(select 1 from public.job_comments c where c.id = a.comment_id))
           or (a.comment_kind = 'order' and not exists(select 1 from public.service_order_comments c where c.id = a.comment_id))
           or (a.comment_kind = 'trip' and not exists(select 1 from public.trip_comments c where c.id = a.comment_id))
           or (a.comment_kind = 'gps' and not exists(select 1 from public.gps_record_comments c where c.id = a.comment_id));

        return query
        select o.name
        from storage.objects o
        where o.bucket_id = 'comment-files'
          and o.created_at < now() - interval '7 days'
          and not exists (select 1 from public.comment_attachments a where a.path = o.name)
        order by o.created_at, o.id
        limit 500;
      end $body$;
    $fn$;
    revoke all on function public.comment_file_orphans() from public, anon, authenticated;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      grant execute on function public.comment_file_orphans() to service_role;
    end if;
  end if;
end $$;

-- ============================================================================
-- 4. RLS PERFORMANCE OPTIMIZATION (INITPLAN + TO AUTHENTICATED)
-- ============================================================================

do $$
declare
  has_owner_cols boolean;
begin
  if to_regclass('public.service_orders') is not null
     and to_regprocedure('dlight_private.order_access(uuid)') is not null then
    select exists(
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'service_orders' and column_name = 'owner_id'
    ) into has_owner_cols;

    drop policy if exists orders_read on public.service_orders;
    if has_owner_cols then
      create policy orders_read on public.service_orders for select to authenticated
        using (
          (select public.user_role()) in ('admin', 'logist')
          or ((select public.user_role()) is not null and (
            (select auth.uid()) = any(engineer_ids)
            or (select auth.uid()) in (owner_id, curator_id, lead_engineer)
          ))
          or dlight_private.order_access(id)
        );
    else
      create policy orders_read on public.service_orders for select to authenticated
        using (
          (select public.user_role()) in ('admin', 'logist')
          or ((select public.user_role()) is not null and (select auth.uid()) = any(engineer_ids))
          or dlight_private.order_access(id)
        );
    end if;

    if to_regclass('public.service_order_jobs') is not null then
      drop policy if exists order_jobs_read on public.service_order_jobs;
      create policy order_jobs_read on public.service_order_jobs for select to authenticated
        using ((select public.user_role()) in ('admin', 'logist') or dlight_private.order_access(order_id));
    end if;
    if to_regclass('public.service_order_items') is not null then
      drop policy if exists order_items_read on public.service_order_items;
      create policy order_items_read on public.service_order_items for select to authenticated
        using ((select public.user_role()) in ('admin', 'logist') or dlight_private.order_access(order_id));
    end if;
    if to_regclass('public.service_order_history') is not null then
      drop policy if exists order_history_read on public.service_order_history;
      create policy order_history_read on public.service_order_history for select to authenticated
        using ((select public.user_role()) in ('admin', 'logist') or dlight_private.order_access(order_id));
    end if;
    if to_regclass('public.service_order_comments') is not null then
      drop policy if exists service_order_comments_read on public.service_order_comments;
      create policy service_order_comments_read on public.service_order_comments for select to authenticated
        using ((select public.user_role()) in ('admin', 'logist') or dlight_private.order_access(order_id));
      drop policy if exists service_order_comments_add on public.service_order_comments;
      create policy service_order_comments_add on public.service_order_comments for insert to authenticated
        with check (
          author_id = (select auth.uid())
          and ((select public.user_role()) in ('admin', 'logist') or dlight_private.order_access(order_id))
        );
    end if;
    if to_regclass('public.service_order_result_events') is not null then
      drop policy if exists service_order_result_events_read on public.service_order_result_events;
      create policy service_order_result_events_read on public.service_order_result_events for select to authenticated
        using ((select public.user_role()) in ('admin', 'logist') or dlight_private.order_access(order_id));
    end if;
    if to_regclass('public.service_order_extra_part_costs') is not null
       and to_regprocedure('dlight_private.responsibility_manager(text,uuid)') is not null then
      drop policy if exists order_extra_part_costs_manager_read on public.service_order_extra_part_costs;
      create policy order_extra_part_costs_manager_read on public.service_order_extra_part_costs for select to authenticated
        using ((select public.user_role()) in ('admin', 'logist') or dlight_private.responsibility_manager('order', order_id));
    end if;
  end if;

  -- Trips, stays, positions, reschedules & jobs
  select exists(
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'trips' and column_name = 'owner_id'
  ) into has_owner_cols;

  drop policy if exists trips_responsibility_read on public.trips;
  drop policy if exists trips_read on public.trips;
  if has_owner_cols then
    create policy trips_read on public.trips for select to authenticated
      using (
        (select public.user_role()) in ('admin', 'logist')
        or ((select public.user_role()) is not null and (
          (select auth.uid()) in (lead_engineer, owner_id, curator_id)
          or (select auth.uid()) = any(coalesce(engineer_ids, '{}'::uuid[]))
        ))
      );
    drop policy if exists trips_responsibility_update on public.trips;
    create policy trips_responsibility_update on public.trips for update to authenticated
      using (
        (select public.user_role()) in ('admin', 'logist')
        or ((select public.user_role()) is not null and (select auth.uid()) in (owner_id, curator_id))
      )
      with check (
        (select public.user_role()) in ('admin', 'logist')
        or ((select public.user_role()) is not null and (select auth.uid()) in (owner_id, curator_id))
      );
  else
    create policy trips_read on public.trips for select to authenticated
      using (
        (select public.user_role()) in ('admin', 'logist')
        or ((select public.user_role()) is not null and (
          lead_engineer = (select auth.uid())
          or (select auth.uid()) = any(coalesce(engineer_ids, '{}'::uuid[]))
        ))
      );
  end if;

  if to_regclass('public.trip_stays') is not null then
    drop policy if exists trip_stays_responsibility_read on public.trip_stays;
    if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'trip_stays' and policyname = 'stay_read')
       or has_owner_cols then
      drop policy if exists stay_read on public.trip_stays;
      if has_owner_cols then
        create policy stay_read on public.trip_stays for select to authenticated
          using (
            (select public.user_role()) in ('admin', 'logist')
            or ((select public.user_role()) is not null and exists (
              select 1 from public.trips t
              where t.id = trip_stays.trip_id
                and ((select auth.uid()) in (t.lead_engineer, t.owner_id, t.curator_id)
                     or (select auth.uid()) = any(coalesce(t.engineer_ids, '{}'::uuid[])))
            ))
          );
      else
        create policy stay_read on public.trip_stays for select to authenticated
          using (
            (select public.user_role()) in ('admin', 'logist')
            or ((select public.user_role()) is not null and exists (
              select 1 from public.trips t
              where t.id = trip_stays.trip_id
                and (t.lead_engineer = (select auth.uid())
                     or (select auth.uid()) = any(coalesce(t.engineer_ids, '{}'::uuid[])))
            ))
          );
      end if;
    end if;
  end if;

  if to_regclass('public.vehicle_positions') is not null
     and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'vehicle_positions' and policyname = 'vpos_read') then
    drop policy vpos_read on public.vehicle_positions;
    if has_owner_cols then
      create policy vpos_read on public.vehicle_positions for select to authenticated
        using (
          (select public.user_role()) in ('admin', 'logist')
          or ((select public.user_role()) is not null and trip_id is not null and exists (
            select 1 from public.trips t
            where t.id = vehicle_positions.trip_id
              and ((select auth.uid()) in (t.lead_engineer, t.owner_id, t.curator_id)
                   or (select auth.uid()) = any(coalesce(t.engineer_ids, '{}'::uuid[])))
          ))
        );
    else
      create policy vpos_read on public.vehicle_positions for select to authenticated
        using (
          (select public.user_role()) in ('admin', 'logist')
          or ((select public.user_role()) is not null and trip_id is not null and exists (
            select 1 from public.trips t
            where t.id = vehicle_positions.trip_id
              and (t.lead_engineer = (select auth.uid())
                   or (select auth.uid()) = any(coalesce(t.engineer_ids, '{}'::uuid[])))
          ))
        );
    end if;
  end if;

  if to_regclass('public.trip_reschedules') is not null then
    drop policy if exists trip_reschedules_responsibility_read on public.trip_reschedules;
    if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'trip_reschedules' and policyname = 'resched_read')
       or has_owner_cols then
      drop policy if exists resched_read on public.trip_reschedules;
      if has_owner_cols then
        create policy resched_read on public.trip_reschedules for select to authenticated
          using (
            (select public.user_role()) in ('admin', 'logist')
            or ((select public.user_role()) is not null and exists (
              select 1 from public.trips t
              where t.id = trip_reschedules.trip_id
                and ((select auth.uid()) in (t.lead_engineer, t.owner_id, t.curator_id)
                     or (select auth.uid()) = any(coalesce(t.engineer_ids, '{}'::uuid[])))
            ))
          );
      else
        create policy resched_read on public.trip_reschedules for select to authenticated
          using (
            (select public.user_role()) in ('admin', 'logist')
            or ((select public.user_role()) is not null and exists (
              select 1 from public.trips t
              where t.id = trip_reschedules.trip_id
                and (t.lead_engineer = (select auth.uid())
                     or (select auth.uid()) = any(coalesce(t.engineer_ids, '{}'::uuid[])))
            ))
          );
      end if;
    end if;
  end if;

  -- Jobs policies
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'jobs' and policyname = 'jobs_responsibility_update') then
    drop policy jobs_responsibility_update on public.jobs;
    create policy jobs_responsibility_update on public.jobs for update to authenticated
      using (
        (select public.user_role()) in ('admin', 'logist')
        or ((select public.user_role()) is not null and (select auth.uid()) in (owner_id, curator_id))
      )
      with check (
        (select public.user_role()) in ('admin', 'logist')
        or ((select public.user_role()) is not null and (select auth.uid()) in (owner_id, curator_id))
      );
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'jobs' and policyname = 'jobs_update_assigned_team') then
    drop policy jobs_update_assigned_team on public.jobs;
    create policy jobs_update_assigned_team on public.jobs for update to authenticated
      using ((select public.user_role()) is not null and (select auth.uid()) = any(engineer_ids))
      with check ((select public.user_role()) is not null and (select auth.uid()) = any(engineer_ids));
  end if;

  -- Legacy {public} policies -> TO authenticated + InitPlan
  if to_regclass('public.vehicle_depot_events') is not null then
    drop policy if exists vehicle_depot_events_staff_read on public.vehicle_depot_events;
    create policy vehicle_depot_events_staff_read on public.vehicle_depot_events for select to authenticated
      using ((select public.user_role()) is not null);
  end if;
  if to_regclass('public.trip_tracking_sessions') is not null then
    drop policy if exists trip_tracking_sessions_staff_read on public.trip_tracking_sessions;
    create policy trip_tracking_sessions_staff_read on public.trip_tracking_sessions for select to authenticated
      using ((select public.user_role()) is not null);
  end if;
  if to_regclass('public.trip_tracking_points') is not null then
    drop policy if exists trip_tracking_points_staff_read on public.trip_tracking_points;
    create policy trip_tracking_points_staff_read on public.trip_tracking_points for select to authenticated
      using ((select public.user_role()) is not null);
  end if;
  if to_regclass('public.vehicle_odometer_log') is not null then
    drop policy if exists vehicle_odometer_log_staff_read on public.vehicle_odometer_log;
    create policy vehicle_odometer_log_staff_read on public.vehicle_odometer_log for select to authenticated
      using ((select public.user_role()) is not null);
  end if;
  if to_regclass('public.staff_day') is not null then
    drop policy if exists staff_day_read on public.staff_day;
    create policy staff_day_read on public.staff_day for select to authenticated
      using (engineer = (select auth.uid()) or (select public.user_role()) is not null);
    drop policy if exists staff_day_manager_write on public.staff_day;
    if to_regprocedure('public.is_money_manager()') is not null then
      create policy staff_day_manager_write on public.staff_day for all to authenticated
        using ((select public.is_money_manager()))
        with check ((select public.is_money_manager()));
    else
      create policy staff_day_manager_write on public.staff_day for all to authenticated
        using ((select public.user_role()) in ('admin', 'logist'))
        with check ((select public.user_role()) in ('admin', 'logist'));
    end if;
    drop policy if exists staff_day_engineer_insert on public.staff_day;
    create policy staff_day_engineer_insert on public.staff_day for insert to authenticated
      with check (
        engineer = (select auth.uid()) and proposed_by = (select auth.uid())
        and proposed_end_h is not null and start_h is null and end_h is null and tol_h is null
      );
    drop policy if exists staff_day_engineer_update on public.staff_day;
    create policy staff_day_engineer_update on public.staff_day for update to authenticated
      using (engineer = (select auth.uid()))
      with check (engineer = (select auth.uid()) and proposed_by = (select auth.uid()));
  end if;
end $$;

-- ============================================================================
-- 5. MISSING FK & HOT-QUERY INDEXES
-- ============================================================================

do $$
begin
  if to_regclass('public.vehicle_telemetry_archive') is not null then
    create index if not exists vehicle_telemetry_archive_trip_id_idx
      on public.vehicle_telemetry_archive(trip_id) where trip_id is not null;
    create index if not exists vehicle_telemetry_archive_ts_idx
      on public.vehicle_telemetry_archive(ts);
  end if;
  if to_regclass('public.trip_tracking_points') is not null then
    create index if not exists trip_tracking_points_vehicle_ts_idx
      on public.trip_tracking_points(vehicle_id, ts desc);
    create index if not exists trip_tracking_points_ts_idx
      on public.trip_tracking_points(ts);
  end if;
  if to_regclass('public.vehicle_depot_events') is not null then
    create index if not exists vehicle_depot_events_trip_id_idx
      on public.vehicle_depot_events(trip_id) where trip_id is not null;
    create index if not exists vehicle_depot_events_depot_id_idx
      on public.vehicle_depot_events(depot_id) where depot_id is not null;
  end if;
  if to_regclass('public.unassigned_tracks') is not null then
    create index if not exists unassigned_tracks_trip_id_idx
      on public.unassigned_tracks(trip_id) where trip_id is not null;
    create index if not exists unassigned_tracks_vehicle_started_idx
      on public.unassigned_tracks(vehicle_id, started_at desc);
    create index if not exists unassigned_tracks_engineer_id_idx
      on public.unassigned_tracks(engineer_id) where engineer_id is not null;
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'unassigned_tracks' and column_name = 'merged_into'
    ) then
      create index if not exists unassigned_tracks_merged_into_idx
        on public.unassigned_tracks(merged_into) where merged_into is not null;
    end if;
  end if;
  if to_regclass('public.trip_cost_allocations') is not null then
    create index if not exists trip_cost_allocations_stay_id_idx
      on public.trip_cost_allocations(stay_id) where stay_id is not null;
  end if;
  if to_regclass('public.gps_manual_visit_drafts') is not null then
    create index if not exists gps_manual_visit_drafts_job_id_idx
      on public.gps_manual_visit_drafts(job_id) where job_id is not null;
  end if;
  if to_regclass('public.vehicle_odometer_log') is not null then
    create index if not exists vehicle_odometer_log_vehicle_created_idx
      on public.vehicle_odometer_log(vehicle_id, created_at desc);
  end if;
  if to_regclass('public.entity_push_events') is not null then
    create index if not exists entity_push_events_created_at_idx
      on public.entity_push_events(created_at desc);
  end if;
end $$;

-- ============================================================================
-- 6. DATA INTEGRITY, ENGINEER PLAN/FACT & CONCURRENCY FIXES
-- ============================================================================

-- 6.1 RESTRICT-safe trash_purge_due(): skips blocked rows instead of rolling back
--     the whole batch, and returns purged_photo_paths ONLY for actually deleted jobs.
create or replace function public.trash_purge_due()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  n_jobs integer := 0;
  n_trips integer := 0;
  skipped_jobs integer := 0;
  skipped_trips integer := 0;
  purged_job_ids uuid[] := '{}';
  purged_trip_ids uuid[] := '{}';
  purged_photo_paths text[] := '{}';
  rec record;
  rec_photos text[];
  has_vehicle_state boolean := to_regclass('public.vehicle_state') is not null;
  has_job_photos boolean := to_regclass('public.job_photos') is not null;
begin
  if current_user not in ('postgres', 'supabase_admin', 'service_role')
     and coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'trash_purge_due вызывается только служебной функцией';
  end if;

  for rec in
    select id from public.trips
    where deleted_at <= now() - interval '7 days'
    order by deleted_at, id
  loop
    begin
      delete from public.vehicle_positions where trip_id = rec.id;
      if has_vehicle_state then
        execute 'update public.vehicle_state set trip_id = null where trip_id = $1' using rec.id;
      end if;
      delete from public.trips where id = rec.id;
      n_trips := n_trips + 1;
      purged_trip_ids := array_append(purged_trip_ids, rec.id);
    exception when foreign_key_violation then
      skipped_trips := skipped_trips + 1;
    end;
  end loop;

  for rec in
    select id from public.jobs
    where deleted_at <= now() - interval '7 days'
    order by deleted_at, id
  loop
    begin
      rec_photos := '{}';
      if has_job_photos then
        execute $q$
          select coalesce(array_agg(path) filter (where path is not null and btrim(path) <> ''), '{}')
          from public.job_photos where job_id = $1
        $q$ into rec_photos using rec.id;
      end if;
      delete from public.jobs where id = rec.id;
      n_jobs := n_jobs + 1;
      purged_job_ids := array_append(purged_job_ids, rec.id);
      if cardinality(rec_photos) > 0 then
        purged_photo_paths := purged_photo_paths || rec_photos;
      end if;
    exception when foreign_key_violation then
      skipped_jobs := skipped_jobs + 1;
    end;
  end loop;

  return jsonb_build_object(
    'jobs', n_jobs,
    'trips', n_trips,
    'skipped_jobs', skipped_jobs,
    'skipped_trips', skipped_trips,
    'purged_job_ids', to_jsonb(purged_job_ids),
    'purged_trip_ids', to_jsonb(purged_trip_ids),
    'purged_photo_paths', to_jsonb(purged_photo_paths)
  );
end;
$$;
revoke all on function public.trash_purge_due() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.trash_purge_due() to service_role;
  end if;
end $$;

-- 6.2 Engineer non-economy Plan/Fact in entity_finance_read / entity_finance_read_planned_road
do $$
begin
  if to_regprocedure('dlight_private.entity_finance_read(text,uuid)') is not null then
    execute $fn$
      create or replace function dlight_private.entity_finance_read(p_scope text, p_id uuid) returns jsonb
      language plpgsql stable security definer set search_path = '' as $body$
      declare
        order_ids uuid[];
        job_id uuid;
        status text;
        adjustments jsonb;
        roads jsonb;
        extras numeric;
        pricing jsonb;
        is_mgr boolean;
        raw_lines jsonb;
        safe_lines jsonb;
        safe_trips jsonb;
      begin
        if p_scope is null or p_scope not in ('job','order','trip') then
          raise exception 'Карточка экономики недоступна';
        end if;
        is_mgr := coalesce(dlight_private.responsibility_manager(p_scope, p_id), false);
        if not is_mgr and coalesce(dlight_private.responsibility_access(p_scope, p_id), false) is not true then
          return null;
        end if;
        if p_scope = 'job' then
          select j.status::text, j.id into status, job_id from public.jobs j where j.id = p_id and deleted_at is null;
        elsif p_scope = 'order' then
          select o.status::text, o.job_id into status, job_id from public.service_orders o where o.id = p_id;
        else
          select t.status::text into status from public.trips t where t.id = p_id and deleted_at is null;
        end if;
        if status is null then return null; end if;

        select coalesce(array_agg(e), '{}') into order_ids from dlight_private.finance_entities(p_scope, p_id) e;
        select coalesce(jsonb_agg(dlight_private.finance_road_contribution(t.id, p_scope, p_id, job_id) order by t.date_from, t.id), '[]') into roads
          from public.trips t
          where t.deleted_at is null and t.status <> 'cancelled' and (
            (p_scope = 'trip' and t.id = p_id)
            or (p_scope <> 'trip' and (
              exists(select 1 from public.trip_service_orders where trip_id = t.id and order_id = any(order_ids))
              or (p_scope = 'job' and exists(select 1 from public.trip_jobs link where link.trip_id = t.id and link.job_id = p_id))
            ))
          );
        raw_lines := dlight_private.finance_lines(order_ids, case when p_scope = 'trip' then p_id end, p_scope);
        select jsonb_build_object('currency', s.currency, 'tariffs', s.tariffs, 'profiles', s.tariff_profiles)
          into pricing from public.settings s where s.id = true;

        if not is_mgr then
          -- Non-economy Plan/Fact projection for engineers: labor hours, quantities & mileage only.
          select coalesce(jsonb_agg(
            (line - 'base_revenue' - 'base_cost' - 'hour_cost' - 'rates' - 'terms' - 'tariff_profile')
            || jsonb_build_object('editable', false)
            order by position
          ), '[]'::jsonb) into safe_lines
          from jsonb_array_elements(raw_lines) with ordinality as entry(line, position);

          select coalesce(jsonb_agg(
            (trip - 'plan_cost' - 'plan_revenue' - 'approved_cost' - 'legacy_fact_cost')
            || jsonb_build_object('road', null)
            order by position
          ), '[]'::jsonb) into safe_trips
          from jsonb_array_elements(roads) with ordinality as entry(trip, position);

          return jsonb_build_object(
            'scope', p_scope,
            'id', p_id,
            'editable', false,
            'hide_economy', true,
            'currency', coalesce(pricing->>'currency', 'грн'),
            'pricing', '{}'::jsonb,
            'corrections', '{}'::jsonb,
            'trips', safe_trips,
            'extra_parts_cost', 0,
            'lines', safe_lines
          );
        end if;

        select coalesce(jsonb_object_agg(subject, value), '{}') into adjustments
          from dlight_private.finance_adjustments where scope = p_scope and owner_id = p_id;
        select coalesce(sum(cost), 0) into extras from public.service_order_extra_part_costs
          where order_id = any(order_ids) and (p_scope <> 'trip' or trip_id = p_id);

        return jsonb_build_object(
          'scope', p_scope,
          'id', p_id,
          'editable', status <> 'cancelled',
          'hide_economy', false,
          'currency', coalesce(pricing->>'currency', 'грн'),
          'pricing', pricing,
          'corrections', adjustments,
          'trips', roads,
          'extra_parts_cost', extras,
          'lines', raw_lines
        );
      end $body$;
    $fn$;
  end if;

  if to_regprocedure('dlight_private.entity_finance_read_planned_road(text,uuid)') is not null then
    execute $fn$
      create or replace function dlight_private.entity_finance_read_planned_road(p_scope text, p_id uuid) returns jsonb
      language plpgsql stable security definer set search_path = '' as $body$
      declare
        result jsonb := dlight_private.entity_finance_read(p_scope, p_id);
        hide_econ boolean;
        trips jsonb;
        lines jsonb;
      begin
        if result is null then return null; end if;
        hide_econ := coalesce((result->>'hide_economy')::boolean, false);

        select coalesce(jsonb_agg(trip || jsonb_build_object(
          'number', t.number,
          'plan_legs', case
            when trip->>'plan_km' is null then '[]'::jsonb
            when hide_econ then coalesce((
              select jsonb_agg((leg - 'rates') order by leg_pos)
              from jsonb_array_elements(dlight_private.finance_planned_road((trip->>'id')::uuid)) with ordinality as l(leg, leg_pos)
            ), '[]'::jsonb)
            else dlight_private.finance_planned_road((trip->>'id')::uuid)
          end,
          'plan_editable', (not hide_econ) and t.status <> 'cancelled' and dlight_private.responsibility_manager('trip', t.id)
        ) order by position), '[]') into trips
        from jsonb_array_elements(result->'trips') with ordinality as entry(trip, position)
          join public.trips t on t.id = (trip->>'id')::uuid;

        select coalesce(jsonb_agg(line || jsonb_build_object('order_title', o.title) order by position), '[]') into lines
        from jsonb_array_elements(result->'lines') with ordinality as entry(line, position)
          join public.service_orders o on o.id = (line->>'order_id')::uuid;

        return result || jsonb_build_object('trips', trips, 'lines', lines);
      end $body$;
    $fn$;
  end if;
end $$;

-- 6.3 service_order_request_remainders(): subtract parent.transferred_qty
do $$
begin
  if to_regprocedure('public.service_order_request_remainders(uuid)') is not null
     and exists (
       select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'service_order_items' and column_name = 'parent_work_id'
     ) then
    execute $fn$
      create or replace function public.service_order_request_remainders(p_job uuid)
      returns table(id uuid, number bigint, title text, unit text, planned text, qty text)
      language sql stable security invoker set search_path = '' as $body$
        select i.id, o.number::bigint, i.title, i.unit, i.planned_qty::text,
          (i.planned_qty - i.done_qty - i.transferred_qty)::text
        from public.service_orders o
        join public.service_order_items i on i.order_id = o.id and i.job_id = o.job_id
        where o.job_id = p_job and o.status = 'completed' and o.closed_with_remainder_at is not null
          and i.planned_qty > i.done_qty + i.transferred_qty
          and i.request_finance_void_event_id is null and i.legacy_snapshot->>'request_finance_voided_at' is null
          and not exists (
            select 1 from public.service_order_items parent
            where parent.id = i.parent_work_id and parent.order_id = o.id and parent.job_id = p_job
              and parent.planned_qty > parent.done_qty + parent.transferred_qty
              and parent.request_finance_void_event_id is null
              and parent.legacy_snapshot->>'request_finance_voided_at' is null
          )
        order by o.number, i.title, i.id
      $body$;
    $fn$;
  end if;
end $$;

-- 6.4 trip_presence_save(): interval-level engineer overlap check using accepted_intervals
do $$
begin
  if to_regprocedure('public.trip_presence_save(uuid,integer,jsonb,text)') is not null
     and to_regprocedure('dlight_private.presence_intervals(jsonb,jsonb)') is not null then
    execute $fn$
      create or replace function public.trip_presence_save(p_trip uuid, p_expected integer, p_stays jsonb, p_reason text)
      returns integer
      language plpgsql security definer set search_path = '' as $body$
      declare
        t public.trips; s jsonb; crew uuid[]; mins numeric; sid uuid; jid uuid; result integer;
        original public.trip_stays; acceptance jsonb; intervals jsonb; gps numeric; a timestamptz; b timestamptz;
      begin
        if auth.uid() is null or not dlight_private.responsibility_manager('trip', p_trip) then raise exception 'Изменяет только менеджер'; end if;
        if length(btrim(coalesce(p_reason, ''))) = 0 then raise exception 'Укажи причину проверки'; end if;
        select * into t from public.trips where id = p_trip and deleted_at is null for update;
        if not found then raise exception 'Выезд не найден'; end if;
        if t.workbench_revision is distinct from p_expected then raise exception 'Выезд изменён. Обнови карточку.' using errcode = '40001'; end if;
        if jsonb_typeof(p_stays) is distinct from 'array' then raise exception 'Некорректное присутствие'; end if;
        if (select count(distinct x->>'id') from jsonb_array_elements(p_stays) x) <> jsonb_array_length(p_stays) then raise exception 'Повтор стоянки'; end if;
        perform set_config('dlight.change_reason', p_reason, true);
        insert into public.trip_revision_history(trip_id, revision, actor_id, reason, snapshot)
          select p_trip, t.workbench_revision, auth.uid(), p_reason, jsonb_build_object('stays', coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb))
          from public.trip_stays x where x.trip_id = p_trip;
        for s in select value from jsonb_array_elements(p_stays) loop
          sid := (s->>'id')::uuid; jid := nullif(s->>'job_id', '')::uuid;
          select * into original from public.trip_stays where id = sid and trip_id = p_trip for update;
          if not found then raise exception 'Чужая стоянка'; end if;
          if coalesce(s->>'status', '') not in ('approved', 'rejected') then raise exception 'Нужен результат проверки каждой стоянки'; end if;
          select coalesce(array_agg(distinct x::uuid), '{}'::uuid[]) into crew from jsonb_array_elements_text(coalesce(s->'crew_ids', '[]'::jsonb)) x;
          mins := (s->>'minutes_mgr')::numeric; acceptance := original.recovery_acceptance; intervals := original.accepted_intervals; a := original.stay_from; b := original.stay_to;
          if original.presence_evidence is not null then
            if s ? 'presence_evidence' or s ? 'gps_minutes' or s ? 'accepted_intervals' or s ? 'stay_from' or s ? 'stay_to' then
              raise exception 'GPS-часть и границы задаёт проверка трека';
            end if;
            gps := dlight_private.interval_minutes(original.presence_evidence->'gps_intervals');
            if s ? 'recovery_acceptance' then acceptance := s->'recovery_acceptance';
            elsif s->>'status' = 'approved' and mins is distinct from dlight_private.interval_minutes(dlight_private.presence_intervals(original.presence_evidence, acceptance)) then
              if jsonb_array_length(original.presence_evidence->'recovery_parts') = 1 then
                acceptance := jsonb_build_object(original.presence_evidence->'recovery_parts'->0->>'key', mins - gps);
              else
                raise exception 'Укажи длительность каждой восстановленной части';
              end if;
            end if;
            intervals := dlight_private.presence_intervals(original.presence_evidence, acceptance);
            if s->>'status' = 'approved' and (mins is null or abs(mins - dlight_private.interval_minutes(intervals)) > .001) then
              raise exception 'Итог должен включать всю достоверную GPS-часть и выбранные достройки';
            end if;
            if s->>'status' = 'approved' and jsonb_array_length(intervals) > 0 then
              select min((x->>'from')::timestamptz), max((x->>'to')::timestamptz) into a, b from jsonb_array_elements(intervals) x;
            end if;
          end if;
          if s->>'status' = 'approved' then
            if jid is null or not (exists(select 1 from public.trip_jobs where trip_id = p_trip and job_id = jid) or exists(select 1 from public.trip_job_history where trip_id = p_trip and job_id = jid)) then
              raise exception 'Заявка не относится к выезду';
            end if;
            if cardinality(crew) = 0 or exists(select 1 from unnest(crew) c where not exists(select 1 from public.profiles where id = c)) then
              raise exception 'Проверь состав команды';
            end if;
            if mins is null or mins::text in ('NaN','Infinity','-Infinity') or mins < 0 or b is null or mins > extract(epoch from (b - a))/60 + 1 then
              raise exception 'Проверь длительность';
            end if;
          end if;
          update public.trip_stays
             set job_id = jid, minutes_mgr = mins, status = s->>'status', crew_ids = crew, crew_source = 'manager',
                 mgr_by = auth.uid(), mgr_at = now(), note = p_reason,
                 recovery_acceptance = acceptance, accepted_intervals = intervals, stay_from = a, stay_to = b
           where id = sid;
        end loop;

        -- Compare actual accepted intervals instead of whole stay_from..stay_to bounding boxes,
        -- so alternating visits (A -> B -> A) are accepted while genuine engineer overlaps still fail.
        if exists (
          with approved as (
            select id, crew_ids, stay_from, stay_to, accepted_intervals
            from public.trip_stays
            where trip_id = p_trip and status = 'approved'
          ), spans as (
            select a.id, a.crew_ids,
              (iv->>'from')::timestamptz as iv_from,
              (iv->>'to')::timestamptz as iv_to
            from approved a
            cross join lateral jsonb_array_elements(a.accepted_intervals) iv
            where jsonb_typeof(a.accepted_intervals) = 'array' and jsonb_array_length(a.accepted_intervals) > 0
            union all
            select a.id, a.crew_ids, a.stay_from, a.stay_to
            from approved a
            where jsonb_typeof(a.accepted_intervals) is distinct from 'array' or jsonb_array_length(a.accepted_intervals) = 0
          )
          select 1 from spans a join spans b on a.id < b.id
          where a.crew_ids && b.crew_ids
            and a.iv_from < b.iv_to and b.iv_from < a.iv_to
        ) then
          raise exception 'Пересечение присутствия одного инженера';
        end if;

        update public.trips set workbench_revision = workbench_revision + 1 where id = p_trip returning workbench_revision into result;
        return result;
      end $body$;
    $fn$;
    revoke all on function public.trip_presence_save(uuid,integer,jsonb,text) from public, anon, authenticated;
    grant execute on function public.trip_presence_save(uuid,integer,jsonb,text) to authenticated;
  end if;
end $$;

-- 6.5 Deadlock & work-session idempotency fixes
do $$
begin
  -- 6.5a service_order_work_session_delete: lock order_work_sessions -> jobs -> service_orders
  if to_regclass('dlight_private.order_work_sessions') is not null
     and to_regprocedure('public.service_order_work_session_delete(uuid,uuid)') is not null then
    execute $fn$
      create or replace function public.service_order_work_session_delete(p_order uuid, p_session uuid)
      returns void language plpgsql security definer set search_path = '' as $body$
      declare
        s dlight_private.order_work_sessions;
        request_id uuid;
      begin
        if dlight_private.order_access(p_order) is not true then raise exception 'Нет доступа к заданию'; end if;
        -- Match order_trip_result_write_core lock order: session -> job -> service_order
        select * into s from dlight_private.order_work_sessions where id = p_session and order_id = p_order for update;
        if not found then raise exception 'Работа без поездки не найдена'; end if;
        select job_id into request_id from public.service_orders where id = p_order;
        if request_id is not null then
          perform 1 from public.jobs where id = request_id for update;
        end if;
        perform 1 from public.service_orders where id = p_order for update;
        if not (coalesce(dlight_private.responsibility_manager('order', p_order), false) or s.created_by = auth.uid()) then
          raise exception 'Удаляет автор или куратор задания';
        end if;
        if exists(select 1 from dlight_private.order_trip_result_versions v where v.order_id = p_order and v.trip_id = p_session) then
          raise exception 'По этой работе уже есть отчёт';
        end if;
        delete from dlight_private.order_work_sessions where id = p_session;
      end $body$;
    $fn$;
    revoke all on function public.service_order_work_session_delete(uuid,uuid) from public, anon;
    grant execute on function public.service_order_work_session_delete(uuid,uuid) to authenticated;
  end if;

  -- 6.5b order_trip_result_write & order_trip_result_write_with_parts: lock work session when standalone
  if to_regclass('dlight_private.order_work_sessions') is not null
     and to_regprocedure('dlight_private.order_trip_result_write(uuid,uuid,integer,integer,uuid,uuid,text,jsonb)') is not null then
    execute $fn$
      create or replace function dlight_private.order_trip_result_write(
        p_order uuid, p_trip uuid, p_order_revision integer, p_trip_revision integer,
        p_expected_event uuid, p_operation uuid, p_action text, p_result jsonb
      ) returns jsonb language plpgsql security definer set search_path = '' as $body$
      declare
        receipt jsonb;
        photos jsonb;
        already_recorded boolean;
      begin
        if dlight_private.order_access(p_order) is not true or dlight_private.order_visit_access(p_order, p_trip) is not true then
          raise exception 'Нет доступа к заданию или выезду';
        end if;
        if dlight_private.order_visit_is_session(p_order, p_trip) then
          perform 1 from dlight_private.order_work_sessions where id = p_trip and order_id = p_order for update;
        else
          perform 1 from public.trips where id = p_trip for update;
        end if;
        select exists(select 1 from dlight_private.order_trip_result_versions where operation_id = p_operation)
          into already_recorded;
        receipt := dlight_private.order_trip_result_write_with_parts(
          p_order, p_trip, p_order_revision, p_trip_revision, p_expected_event, p_operation, p_action, p_result
        );
        if already_recorded or p_action = 'returned' then return receipt; end if;
        if p_result ? 'photos' then
          photos := dlight_private.register_order_result_photos(p_order, p_trip, p_result->'photos');
        else
          select payload->'photos' into photos from dlight_private.order_trip_result_versions
            where operation_id = p_expected_event and order_id = p_order and trip_id = p_trip;
          if photos is null then return receipt; end if;
        end if;
        update dlight_private.order_trip_result_versions set payload = payload || jsonb_build_object('photos', photos)
          where operation_id = p_operation;
        return receipt;
      end $body$;
    $fn$;
  end if;

  if to_regclass('dlight_private.order_work_sessions') is not null
     and to_regprocedure('dlight_private.order_trip_result_write_with_parts(uuid,uuid,integer,integer,uuid,uuid,text,jsonb)') is not null then
    execute $fn$
      create or replace function dlight_private.order_trip_result_write_with_parts(
        p_order uuid, p_trip uuid, p_order_revision integer, p_trip_revision integer,
        p_expected_event uuid, p_operation uuid, p_action text, p_result jsonb
      ) returns jsonb language plpgsql security definer set search_path = '' as $body$
      declare
        receipt jsonb;
        version dlight_private.order_trip_result_versions;
        already_recorded boolean;
        extra_parts jsonb;
        cost_total numeric;
      begin
        if dlight_private.order_access(p_order) is not true or dlight_private.order_visit_access(p_order, p_trip) is not true then
          raise exception 'Нет доступа к заданию или выезду';
        end if;
        if dlight_private.order_visit_is_session(p_order, p_trip) then
          perform 1 from dlight_private.order_work_sessions where id = p_trip and order_id = p_order for update;
        else
          perform 1 from public.trips where id = p_trip for update;
        end if;
        select exists(select 1 from dlight_private.order_trip_result_versions where operation_id = p_operation)
          into already_recorded;
        receipt := dlight_private.order_trip_result_write_core(
          p_order, p_trip, p_order_revision, p_trip_revision, p_expected_event, p_operation, p_action, p_result
        );
        if already_recorded or p_action = 'returned' then return receipt; end if;
        select * into version from dlight_private.order_trip_result_versions where operation_id = p_operation;

        if p_result ? 'extra_parts' then
          extra_parts := dlight_private.order_extra_parts_normalize(p_order, p_result->'extra_parts');
        else
          select payload->'extra_parts' into extra_parts from dlight_private.order_trip_result_versions
            where operation_id = p_expected_event and order_id = p_order and trip_id = p_trip;
          if extra_parts is null then return receipt; end if;
          extra_parts := dlight_private.order_extra_parts_normalize(p_order, extra_parts);
        end if;

        update dlight_private.order_trip_result_versions set payload = payload || jsonb_build_object('extra_parts', extra_parts)
          where sequence = version.sequence;
        if p_action = 'accepted' then
          update public.service_order_result_events set snapshot = snapshot || jsonb_build_object('extra_parts', (
            select coalesce(jsonb_agg(part - 'unit_cost' order by ordinality), '[]'::jsonb)
            from jsonb_array_elements(extra_parts) with ordinality items(part, ordinality)
          )) where id = version.activity_id;
          select coalesce(round(sum((part->>'qty')::numeric * (part->>'unit_cost')::numeric), 2), 0)
            into cost_total from jsonb_array_elements(extra_parts) part;
          insert into public.service_order_extra_part_costs(order_id, trip_id, cost) values(p_order, p_trip, cost_total)
            on conflict (order_id, trip_id) do update set cost = excluded.cost;
        end if;
        return receipt;
      end $body$;
    $fn$;
  end if;

  -- 6.5c Add missing IF NOT FOUND check in order_trip_result_write_core after locking order_work_sessions
  if to_regprocedure('dlight_private.order_trip_result_write_core(uuid,uuid,integer,integer,uuid,uuid,text,jsonb)') is not null then
    declare
      core_def text;
      needle text := 'select * into s from dlight_private.order_work_sessions where id=p_trip and order_id=p_order for update;';
    begin
      core_def := pg_get_functiondef('dlight_private.order_trip_result_write_core(uuid,uuid,integer,integer,uuid,uuid,text,jsonb)'::regprocedure);
      if position(needle in core_def) > 0 and position('Работа без поездки не найдена' in core_def) = 0 then
        execute replace(
          core_def,
          needle,
          needle || E'\n    if not found then raise exception ''Работа без поездки не найдена''; end if;'
        );
      end if;
    end;
  end if;

  -- 6.5d planner_apply: acquire trip locks BEFORE service_order locks (deterministic order by id)
  if to_regprocedure('dlight_private.planner_apply(uuid,jsonb,text,jsonb)') is not null then
    declare
      pa_def text;
      pa_needle text := 'insert into public.planner_operations(id,actor_id,payload_hash,result) values(p_operation,auth.uid(),payload,''{}'');';
      pa_prelock text := $pl$insert into public.planner_operations(id,actor_id,payload_hash,result) values(p_operation,auth.uid(),payload,'{}');
 -- Deterministic lock order matching order_trip_result_write_core: trips -> service_orders
 perform 1 from public.trips where id in (
   select distinct (g->>'trip_id')::uuid
   from jsonb_array_elements(projected) g
   join jsonb_array_elements(p_changes) c on c->>'source_key' = g->>'source_key'
   where g->>'trip_id' is not null
 ) order by id for update;
 perform 1 from public.service_orders where id in (
   select distinct (g->>'order_id')::uuid
   from jsonb_array_elements(projected) g
   join jsonb_array_elements(p_changes) c on c->>'source_key' = g->>'source_key'
   where g->>'order_id' is not null
 ) order by id for update;$pl$;
    begin
      pa_def := pg_get_functiondef('dlight_private.planner_apply(uuid,jsonb,text,jsonb)'::regprocedure);
      if position(pa_needle in pa_def) > 0 and position('Deterministic lock order' in pa_def) = 0 then
        execute replace(pa_def, pa_needle, pa_prelock);
      end if;
    end;
  end if;
end $$;

-- 6.6 gps_existing_trip_link(): populate vehicle_label, bump workbench_revision, update telemetry archive
do $$
begin
  if to_regprocedure('dlight_private.gps_existing_trip_link(uuid,integer,integer,uuid,text,text)') is not null then
    execute $fn$
      create or replace function dlight_private.gps_existing_trip_link(
        p_track uuid, p_expected integer, p_points integer, p_trip uuid, p_mode text, p_reason text
      ) returns jsonb language plpgsql security definer set search_path = '' as $body$
      declare
        source public.unassigned_tracks;
        target public.trips;
        preview jsonb;
        result jsonb;
        mode text;
        reason text;
        km numeric;
        vehicle_assigned boolean := false;
        v_label text;
      begin
        if auth.uid() is null or coalesce(public.user_role(), '') not in ('admin', 'logist') then
          raise exception 'GPS-запись привязывает диспетчер';
        end if;
        select * into source from public.unassigned_tracks where id = p_track for update;
        if not found then raise exception 'GPS-запись не найдена'; end if;
        if not coalesce(dlight_private.responsibility_manager('trip', p_trip), false) then
          raise exception 'Нет права управлять целевым выездом';
        end if;
        if source.state = 'linked' and source.trip_id = p_trip and source.resolved_by = auth.uid()
           and source.revision = p_expected + 1 then
          return source.resolution;
        end if;
        if source.revision is distinct from p_expected or source.state not in ('review', 'recording') then
          raise exception 'GPS-запись изменилась. Обновите журнал' using errcode = '40001';
        end if;
        if source.state = 'recording' and source.last_ts > now() - interval '5 minutes' then
          raise exception 'GPS-запись ещё продолжается';
        end if;
        select * into target from public.trips where id = p_trip for update;
        select options.link_mode into mode from dlight_private.gps_existing_trip_options(p_track) options where options.id = target.id;
        if mode is null then
          raise exception 'Выберите выезд той же машины или выезд без машины, который покрывает даты GPS-записи';
        end if;
        if mode is distinct from p_mode then
          raise exception 'В выезде изменились фактические данные. Откройте выбор выезда заново' using errcode = '40001';
        end if;
        reason := btrim(coalesce(p_reason, ''));
        if length(reason) not between 3 and 1000 then raise exception 'Укажите основание привязки'; end if;
        preview := dlight_private.unassigned_quote(p_track);
        if p_points is distinct from (preview->>'points')::integer or coalesce(p_points, 0) < 1 then
          raise exception 'GPS изменился или в записи нет точек. Обновите журнал';
        end if;
        if exists(
          select 1 from dlight_private.unassigned_points(p_track) p
          join public.vehicle_positions v on v.vehicle_id = p.vehicle_id and v.ts = p.ts
          where v.trip_id is not null and v.trip_id <> p_trip
        ) then
          raise exception 'Часть GPS уже относится к другому выезду';
        end if;

        if target.vehicle_id is null then
          select nullif(btrim(concat_ws(' ',
            nullif(btrim(coalesce(to_jsonb(v)->>'name', '')), ''),
            nullif(btrim(coalesce(to_jsonb(v)->>'plate', '')), '')
          )), '') into v_label
          from public.vehicles v where v.id = source.vehicle_id;

          perform set_config('dlight.via_rpc', '1', true);
          update public.trips
             set vehicle_id = source.vehicle_id,
                 vehicle_label = coalesce(nullif(btrim(vehicle_label), ''), v_label, vehicle_label),
                 workbench_revision = workbench_revision + 1
           where id = target.id;
          vehicle_assigned := true;
        end if;

        if mode = 'import' then
          result := dlight_private.unassigned_resolve(p_track, p_expected, 'link',
            jsonb_build_object('trip', p_trip, 'points', p_points, 'reason', reason));
          result := result || jsonb_build_object('link_mode', 'import', 'vehicle_assigned', vehicle_assigned);
          update public.unassigned_tracks set resolution = result where id = p_track;
          return result;
        end if;

        if mode = 'replace' then
          km := (preview->>'km')::numeric;
          perform set_config('dlight.via_rpc', '1', true);
          insert into public.vehicle_positions(vehicle_id, trip_id, ts, lat, lng, speed, status, moving, mileage)
            select vehicle_id, p_trip, ts, lat, lng, speed, status, status = 'moving', null
            from dlight_private.unassigned_points(p_track)
            on conflict(vehicle_id, ts) do update set trip_id = excluded.trip_id;
          update public.vehicle_telemetry_archive a
             set trip_id = p_trip
            from dlight_private.unassigned_points(p_track) p
           where a.vehicle_id = p.vehicle_id and a.ts = p.ts and (a.trip_id is null or a.trip_id = p_trip);
          update public.trips
             set started_at = source.started_at,
                 finished_at = coalesce(source.ended_at, source.last_ts),
                 fact_km = km,
                 fact_km_source = 'track',
                 workbench_revision = workbench_revision + 1
           where id = p_trip;
          if source.source_ranges is not null then
            insert into public.trip_tracks(trip_id, km, data, updated_at)
            with p as (
              select *, lag(ts) over w prev_ts, lag(lat) over w prev_lat, lag(lng) over w prev_lng
              from dlight_private.unassigned_points(p_track)
              window w as (partition by part order by ts)
            ),
            g as (
              select *, extract(epoch from ts - prev_ts) dt, public.depot_distance_km(prev_lat, prev_lng, lat, lng) distance
              from p
            )
            select p_trip, km, jsonb_build_object(
              'km', km, 'trackKm', km, 'roadKm', 0, 'lineKm', 0, 'jitterKm', 0, 'checks', 0, 'weakChecks', 0,
              'verdict', 'Объединённые GPS-участки без достройки', 'reasons', '{}'::jsonb, 'source_ranges', source.source_ranges,
              'points', coalesce((select jsonb_agg(jsonb_build_object('ts', ts, 'lat', lat, 'lng', lng, 'status', status, 'part', part) order by part, ts) from p), '[]'::jsonb),
              'segments', coalesce(jsonb_agg(jsonb_build_object('kind', 'track', 'km', distance, 'minutes', dt/60, 'ms', dt*1000, 'fromTs', prev_ts, 'toTs', ts, 'fromPt', jsonb_build_object('lat', prev_lat, 'lng', prev_lng), 'toPt', jsonb_build_object('lat', lat, 'lng', lng)))
                filter (where dt > 0 and dt <= 300 and distance / (dt / 3600) <= coalesce((select track_max_kmh from public.settings where id = true), 300)), '[]'::jsonb)
            ), now() from g;
          end if;
          perform public.trip_detect_stays(p_trip);
          result := preview || jsonb_build_object(
            'km', km, 'trip_id', p_trip, 'reason', reason, 'link_mode', 'replace',
            'vehicle_assigned', vehicle_assigned,
            'previous', jsonb_build_object('started_at', target.started_at, 'finished_at', target.finished_at)
          );
        else
          result := preview || jsonb_build_object(
            'trip_id', p_trip, 'reason', reason, 'link_mode', 'supplement', 'vehicle_assigned', vehicle_assigned
          );
        end if;
        update public.unassigned_tracks
           set state = 'linked', trip_id = p_trip, ended_at = coalesce(ended_at, last_ts),
               resolution = result, resolved_by = auth.uid(), resolved_at = now(), revision = revision + 1
         where id = p_track;
        insert into public.unassigned_track_events(track_id, action, actor_id, reason, snapshot)
          values(p_track, 'link', auth.uid(), reason, result);
        return result;
      end $body$;
    $fn$;
  end if;

  -- One-time backfill for live trips that have vehicle_id set but blank vehicle_label
  if to_regclass('public.vehicles') is not null then
    perform set_config('dlight.via_rpc', '1', true);
    update public.trips t
       set vehicle_label = btrim(concat_ws(' ',
         nullif(btrim(coalesce(to_jsonb(v)->>'name', '')), ''),
         nullif(btrim(coalesce(to_jsonb(v)->>'plate', '')), '')
       ))
      from public.vehicles v
     where t.vehicle_id = v.id
       and nullif(btrim(coalesce(t.vehicle_label, '')), '') is null
       and nullif(btrim(coalesce(to_jsonb(v)->>'name', '')), '') is not null;
  end if;
end $$;

-- 6.7 Safely migrate remaining numeric trips.overrides->>'cost' into finance_adjustments
do $$
begin
  if to_regclass('dlight_private.finance_adjustments') is not null
     and to_regclass('dlight_private.finance_adjustment_events') is not null then
    with manual as (
      select t.id,
             round((btrim(t.overrides->>'cost'))::numeric, 2) as amount,
             coalesce(t.curator_id, t.owner_id) as actor
      from public.trips t
      where t.deleted_at is null
        and t.status <> 'cancelled'
        and btrim(coalesce(t.overrides->>'cost', '')) ~ '^[0-9]+(\.[0-9]+)?$'
        and (btrim(t.overrides->>'cost'))::numeric between 0 and 999999999999
    ), subjects as (
      select m.*, s.subject
      from manual m
      cross join (values ('plan:cost'), ('fact:cost')) s(subject)
      where not exists (
        select 1 from dlight_private.finance_adjustments a
        where a.scope = 'trip' and a.owner_id = m.id and a.subject = s.subject
      )
    ), added as (
      insert into dlight_private.finance_adjustments(scope, owner_id, subject, value)
      select 'trip', id, subject, jsonb_build_object('value', amount, 'reason', 'Ручной расход из старой карточки выезда')
      from subjects
      returning owner_id, subject, value
    )
    insert into dlight_private.finance_adjustment_events(scope, owner_id, subject, actor_id, previous, new_value)
    select 'trip', a.owner_id, a.subject, s.actor, '{}'::jsonb, a.value
    from added a join subjects s on s.id = a.owner_id and s.subject = a.subject
    where s.actor is not null;
  end if;
end $$;

-- ============================================================================
-- 7. RETENTION CLEANUP & STAGGERED, PRE-CHECKED, HEADER-AUTHENTICATED CRONS
-- ============================================================================

create or replace function dlight_private.run_retention_cleanup()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  n_cron integer := 0;
  n_telemetry integer := 0;
  n_tracking integer := 0;
  n_push integer := 0;
  n_plan_hist integer := 0;
  n_plan_ops integer := 0;
begin
  if current_user not in ('postgres', 'supabase_admin', 'service_role')
     and coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'run_retention_cleanup вызывается только служебной функцией';
  end if;

  if to_regclass('cron.job_run_details') is not null then
    execute 'delete from cron.job_run_details where end_time < now() - interval ''14 days''';
    get diagnostics n_cron = row_count;
  end if;

  if to_regclass('public.vehicle_telemetry_archive') is not null then
    execute 'delete from public.vehicle_telemetry_archive where ts < now() - interval ''365 days''';
    get diagnostics n_telemetry = row_count;
  end if;

  if to_regclass('public.trip_tracking_points') is not null then
    execute 'delete from public.trip_tracking_points where ts < now() - interval ''365 days''';
    get diagnostics n_tracking = row_count;
  end if;

  if to_regclass('public.entity_push_events') is not null then
    execute 'delete from public.entity_push_events where created_at < now() - interval ''30 days''';
    get diagnostics n_push = row_count;
  end if;

  if to_regclass('public.planner_layout_history') is not null then
    execute 'delete from public.planner_layout_history where created_at < now() - interval ''180 days''';
    get diagnostics n_plan_hist = row_count;
  end if;

  if to_regclass('public.planner_operations') is not null then
    execute $q$
      delete from public.planner_operations o
      where o.created_at < now() - interval '180 days'
        and not exists (select 1 from public.planner_layout_history h where h.operation_id = o.id)
    $q$;
    get diagnostics n_plan_ops = row_count;
  end if;

  return jsonb_build_object(
    'cron_run_details', n_cron,
    'vehicle_telemetry_archive', n_telemetry,
    'trip_tracking_points', n_tracking,
    'entity_push_events', n_push,
    'planner_layout_history', n_plan_hist,
    'planner_operations', n_plan_ops
  );
end $$;
revoke all on function dlight_private.run_retention_cleanup() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function dlight_private.run_retention_cleanup() to service_role;
  end if;
end $$;

do $$
declare
  base_url_expr text := $u$coalesce((select decrypted_secret from vault.decrypted_secrets where name='supabase_functions_url' limit 1), 'https://anqfbljgfimoaziztdxe.supabase.co/functions/v1')$u$;
begin
  if to_regclass('cron.job') is null then
    return;
  end if;

  -- Daily retention cleanup at 03:30 UTC
  perform cron.unschedule(jobid) from cron.job where jobname = 'retention-cleanup-daily';
  perform cron.schedule('retention-cleanup-daily', '30 3 * * *', 'select dlight_private.run_retention_cleanup()');

  if to_regclass('vault.decrypted_secrets') is null then
    return;
  end if;

  -- Trash purge (uses Vault URL with prod fallback)
  if exists (select 1 from vault.decrypted_secrets where name = 'trash_purge_secret') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'trash-purge-daily';
    perform cron.schedule(
      'trash-purge-daily', '10 3 * * *',
      format($cron$select net.http_post(
        url := %s || '/trash-purge',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-trash-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'trash_purge_secret' limit 1)
        ),
        body := '{}'::jsonb
      )$cron$, base_url_expr)
    );
  end if;

  -- Push crons: staggered schedules, SQL pre-check to skip idle HTTP calls, secret in x-push-secret header
  if exists (select 1 from vault.decrypted_secrets where name = 'push_secret') then
    perform cron.unschedule(jobid) from cron.job where jobname in (
      'trip-today-push', 'trip-start-late-push', 'trip-escalated-push',
      'trip-auto-started-push', 'trip-finish-candidate-push', 'entity-curator-push'
    );

    perform cron.schedule('trip-today-push', '1,16,31,46 * * * *',
      format($cron$select net.http_post(
        url := %s || '/push-send?kind=trip_today',
        headers := jsonb_build_object('Content-Type','application/json','x-push-secret',(select decrypted_secret from vault.decrypted_secrets where name='push_secret' limit 1)),
        body := '{}'::jsonb
      ) where exists (select 1 from public.push_due('trip_today') limit 1)$cron$, base_url_expr));

    perform cron.schedule('trip-start-late-push', '4,19,34,49 * * * *',
      format($cron$select net.http_post(
        url := %s || '/push-send?kind=trip_start_late',
        headers := jsonb_build_object('Content-Type','application/json','x-push-secret',(select decrypted_secret from vault.decrypted_secrets where name='push_secret' limit 1)),
        body := '{}'::jsonb
      ) where exists (select 1 from public.push_due('trip_start_late') limit 1)$cron$, base_url_expr));

    perform cron.schedule('trip-escalated-push', '7,22,37,52 * * * *',
      format($cron$select net.http_post(
        url := %s || '/push-send?kind=trip_escalated',
        headers := jsonb_build_object('Content-Type','application/json','x-push-secret',(select decrypted_secret from vault.decrypted_secrets where name='push_secret' limit 1)),
        body := '{}'::jsonb
      ) where exists (select 1 from public.push_due('trip_escalated') limit 1)$cron$, base_url_expr));

    perform cron.schedule('trip-auto-started-push', '10,25,40,55 * * * *',
      format($cron$select net.http_post(
        url := %s || '/push-send?kind=trip_auto_started',
        headers := jsonb_build_object('Content-Type','application/json','x-push-secret',(select decrypted_secret from vault.decrypted_secrets where name='push_secret' limit 1)),
        body := '{}'::jsonb
      ) where exists (select 1 from public.push_due('trip_auto_started') limit 1)$cron$, base_url_expr));

    perform cron.schedule('trip-finish-candidate-push', '13,28,43,58 * * * *',
      format($cron$select net.http_post(
        url := %s || '/push-send?kind=trip_finish_candidate',
        headers := jsonb_build_object('Content-Type','application/json','x-push-secret',(select decrypted_secret from vault.decrypted_secrets where name='push_secret' limit 1)),
        body := '{}'::jsonb
      ) where exists (select 1 from public.push_due('trip_finish_candidate') limit 1)$cron$, base_url_expr));

    perform cron.schedule('entity-curator-push', '*/2 * * * *',
      format($cron$select net.http_post(
        url := %s || '/push-send?kind=entity',
        headers := jsonb_build_object('Content-Type','application/json','x-push-secret',(select decrypted_secret from vault.decrypted_secrets where name='push_secret' limit 1)),
        body := '{}'::jsonb
      ) where exists (select 1 from public.entity_push_due() limit 1)$cron$, base_url_expr));
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
