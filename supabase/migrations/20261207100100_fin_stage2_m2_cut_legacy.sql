begin;

-- Этап 2 плана «Новые финансы DLIGHT», шаг 2 из 2: вырезание старой экономики.
-- Применяется только после выкладки клиента, который больше не вызывает удаляемое.
-- Всё удаляемое сохранено в схеме finance_backup_20261204 (этап 1).
--
-- Что НЕ трогается здесь намеренно:
--   * service_order_items — состав задания; её финансовые колонки уходят на этапе 4,
--     здесь снимаются только финансовые триггеры;
--   * dlight_private.request_finance_save — это сохранение заявки и её состава работ;
--   * settings.tariffs/costs/tariff_profiles — переносятся в fin на этапе 3;
--   * work_catalog — переносится на этапе 3;
--   * колонки присутствия trip_stays — переезжают в fin.stay_decisions на этапе 6.

-- Точечная правка функции по точному фрагменту текста: фрагмент обязан встретиться ровно один раз.
create function pg_temp.finance_patch(p_fn regprocedure, p_find text, p_replace text) returns void
language plpgsql as $$
declare def text := pg_get_functiondef(p_fn); hits integer;
begin
  hits := (length(def) - length(replace(def, p_find, ''))) / length(p_find);
  if hits <> 1 then raise exception 'finance_patch %: фрагмент найден % раз', p_fn, hits; end if;
  execute replace(def, p_find, p_replace);
end $$;

-- 1. Представления на удаляемых данных ------------------------------------------------------------
drop view if exists public.trip_econ_check;
drop view if exists public.job_totals;

-- 2. Финансовые триггеры на остающихся таблицах -------------------------------------------------
drop trigger if exists service_order_items_legacy_finance_guard on public.service_order_items;
drop trigger if exists service_order_items_request_finance_guard on public.service_order_items;
drop trigger if exists service_order_items_work_financial_snapshots on public.service_order_items;
drop trigger if exists trip_stays_task_allocation_sync on public.trip_stays;
drop trigger if exists trg_recalc_job_works_money on public.jobs;
drop trigger if exists order_trip_result_pending_guard on public.service_orders;
drop trigger if exists gps_road_cut_drafts_follow_link on public.unassigned_tracks;

-- 3. Финансовые нити в рабочих функциях -----------------------------------------------------------

-- Остатки заявки: условия оплаты переносятся в fin.payment_terms на этапе 3.
select pg_temp.finance_patch('dlight_private.create_order_with_remainders(uuid,jsonb,jsonb,jsonb,uuid)'::regprocedure,
$f$
  insert into dlight_private.payment_terms(scope,owner_id,subject,terms)
    select 'work',target,child.id::text,settings.terms
    from public.service_order_items child
    join public.service_order_items source on source.id=child.source_item_id
    join dlight_private.payment_terms settings on settings.scope='work'
      and settings.owner_id=source.order_id and settings.subject=source.id::text
    where child.order_id=target and child.from_request_remainder and child.kind='work';$f$, '');

-- Дополнение GPS-трека: без сверки разбивки дороги по плательщикам.
select pg_temp.finance_patch('dlight_private.gps_supplement_apply(uuid,uuid,integer,integer,text,text,jsonb)'::regprocedure,
$f$ if exists(select 1 from dlight_private.journal_road_state
     where trip_id=p_trip and (sections<>'{}'::jsonb or cuts<>'{}'::jsonb)) then
  road_before:=dlight_private.journal_road_model(p_trip)->'sections';
 end if;
$f$, '');
select pg_temp.finance_patch('dlight_private.gps_supplement_apply(uuid,uuid,integer,integer,text,text,jsonb)'::regprocedure,
$f$ if road_before is not null then
  road_after:=dlight_private.journal_road_model(p_trip)->'sections';
  if road_after is distinct from road_before then
   raise exception 'Новый трек изменил бы уже исправленные участки дороги. Требуется отдельная сверка распределения';
  end if;
 end if;
$f$, '');
select pg_temp.finance_patch('dlight_private.gps_supplement_apply(uuid,uuid,integer,integer,text,text,jsonb)'::regprocedure,
$f$ update public.gps_road_cut_drafts set supplemental=false
  where track_id=p_track and trip_id=p_trip;
$f$, '');

-- «Работ не было»: отчётов по выезду больше нет, остаётся проверка подтверждённых посещений.
select pg_temp.finance_patch('dlight_private.trip_gps_no_work_save(uuid,integer,text,boolean)'::regprocedure,
$f$
    or exists(select 1 from dlight_private.order_trip_result_versions where trip_id=p_trip and state in ('submitted','accepted'))$f$, '');

-- Привязка заданий к выезду: без долевого деления стоянок (его заменит fin.stay_task_hours на этапе 6).
select pg_temp.finance_patch('dlight_private.trip_plan_save_tasks(uuid,integer,jsonb,uuid[],text,jsonb)'::regprocedure,
$f$
        or exists(select 1 from public.trip_stay_task_allocations a
          where a.stay_id=s.id and not(a.service_order_id=any(orders))))$f$, ')');
select pg_temp.finance_patch('dlight_private.trip_plan_save_tasks(uuid,integer,jsonb,uuid[],text,jsonb)'::regprocedure,
$f$  delete from public.trip_stay_task_allocations a using public.trip_stays s
    where s.id=a.stay_id and s.trip_id=tid and not exists(
      select 1 from public.trip_service_orders tso where tso.trip_id=tid and tso.order_id=a.service_order_id
    );
$f$, '');
select pg_temp.finance_patch('dlight_private.trip_plan_save_tasks(uuid,integer,jsonb,uuid[],text,jsonb)'::regprocedure,
$f$
      perform dlight_private.trip_stay_task_allocations_save(tid,(s->>'id')::uuid,
        coalesce(s->'task_allocations','[]'::jsonb),p_reason);$f$, '');

-- Комментарий в планировщике ссылается на удаляемую функцию.
select pg_temp.finance_patch('dlight_private.planner_apply'::regproc::regprocedure,
'matching order_trip_result_write_core: trips', 'matching the task write paths: trips');

-- Личный график: только route_plan.
select pg_temp.finance_patch('dlight_private.legacy_personal_schedule_read(uuid[])'::regprocedure,
$f$,
    'econ_snapshot',jsonb_build_object('driveH',t.route_plan->'drive_h',
      'legs',coalesce((select jsonb_agg(jsonb_build_object(
        'a',l->'a','b',l->'b','h',l->'h') order by n)
        from jsonb_array_elements(coalesce(t.route_plan->'legs','[]')) with ordinality x(l,n)),'[]'))$f$, '');

-- Сохранение плана выезда: без денег, маршрут — только route_plan.
create or replace function public.trip_plan_save(p_trip uuid, p_expected integer, p_plan jsonb, p_jobs uuid[], p_reason text, p_stays jsonb default null::jsonb)
 returns uuid
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare t public.trips; v public.trips; tid uuid; k text; jobs uuid[]:=coalesce(p_jobs,'{}'); prev_start_km numeric;
begin
  if auth.uid() is null or (p_trip is null and public.user_role() not in ('admin','logist')) or (p_trip is not null and not dlight_private.responsibility_manager('trip',p_trip)) then raise exception 'Изменяет только менеджер'; end if;
  if jsonb_typeof(p_plan) is distinct from 'object' then raise exception 'Некорректный план'; end if;
  for k in select jsonb_object_keys(p_plan) loop
    if k <> all(array['date_from','date_to','vehicle_id','vehicle_label','lead_engineer','engineer_ids','status','notes',
      'route_stops','route_geometry','route_plan','main_job_id','remaining_route']) then
      raise exception 'Поле % не относится к плану',k;
    end if;
  end loop;
  if p_plan ? 'route_plan' and jsonb_typeof(p_plan->'route_plan') not in ('object','null') then raise exception 'Некорректный план маршрута'; end if;
  if p_trip is null then
    if p_expected is distinct from 0 then raise exception 'Неверная версия'; end if;
    insert into public.trips(created_by) values(auth.uid()) returning * into t;
  else
    select * into t from public.trips where id=p_trip and deleted_at is null for update;
    if not found then raise exception 'Выезд не найден'; end if;
    if t.workbench_revision is distinct from p_expected then raise exception 'Выезд изменён в другой вкладке. Обнови карточку.' using errcode='40001'; end if;
    if length(btrim(coalesce(p_reason,'')))=0 then raise exception 'Укажи причину изменения'; end if;
  end if;
  tid:=t.id;
  prev_start_km:=coalesce(nullif(t.route_plan->>'start_km','')::numeric, nullif(t.route_plan->>'km','')::numeric);
  select * into v from jsonb_populate_record(t,p_plan);
  if v.route_plan is not null then
    v.route_plan := nullif(jsonb_strip_nulls(v.route_plan), '{}'::jsonb);
  end if;
  -- После старта план меняется на оставшийся маршрут; км плана на момент старта сохраняются для одометра.
  if t.started_at is not null and prev_start_km is not null then
    v.route_plan := coalesce(v.route_plan, '{}'::jsonb) || jsonb_build_object('start_km', prev_start_km);
  end if;
  if v.date_from is not null and v.date_to<v.date_from then raise exception 'Конец раньше начала'; end if;
  if v.status is distinct from t.status and v.status not in ('planned','assigned') then raise exception 'Изменение статуса выполняется отдельно от плана'; end if;
  if t.started_at is not null and v.status is distinct from t.status then raise exception 'Статус начатого выезда сохраняется'; end if;
  if t.started_at is not null and v.vehicle_id is distinct from t.vehicle_id then raise exception 'Смена автомобиля начатого выезда требует отдельного переназначения трека'; end if;
  if exists(select 1 from unnest(jobs) j where j is null or not exists(select 1 from public.jobs x where x.id=j and x.deleted_at is null and not coalesce(x.at_depot,false))) then raise exception 'Недоступная заявка'; end if;
  if cardinality(jobs)<>(select count(distinct j) from unnest(jobs) j) then raise exception 'Повтор заявки'; end if;
  if v.main_job_id is not null and not(v.main_job_id=any(jobs)) then raise exception 'Основная заявка должна входить в план'; end if;
  if p_trip is not null and t.owner_id=auth.uid() and t.curator_id is distinct from auth.uid() and v.status is distinct from t.status then perform dlight_private.record_status_intervention('trip',p_trip,v.status::text,p_reason); end if;
  perform set_config('dlight.change_reason',coalesce(nullif(btrim(p_reason),''),'Создание плана'),true);
  -- Snapshot before any membership edits, including the previous set of jobs.
  update public.trips set date_from=v.date_from,date_to=v.date_to,vehicle_id=v.vehicle_id,vehicle_label=v.vehicle_label,
    lead_engineer=v.lead_engineer,engineer_ids=v.engineer_ids,status=v.status,notes=v.notes,
    route_stops=v.route_stops,route_geometry=v.route_geometry,route_plan=v.route_plan,remaining_route=v.remaining_route,
    workbench_revision=workbench_revision+1 where id=tid;
  delete from public.trip_jobs where trip_id=tid and not(job_id=any(jobs));
  insert into public.trip_jobs(trip_id,job_id,ord)
    select tid,j,ord::integer-1 from unnest(jobs) with ordinality u(j,ord)
    on conflict(trip_id,job_id) do update set ord=excluded.ord where public.trip_jobs.ord is distinct from excluded.ord;
  -- Deleting the old main job fires a legacy trigger; set the new main last.
  update public.trips set main_job_id=v.main_job_id where id=tid and main_job_id is distinct from v.main_job_id;
  if t.plan_baseline is null and v.status='assigned' and t.started_at is null then
    update public.trips x set plan_baseline=jsonb_build_object('source','before_execution','captured_at',now(),'plan',dlight_private.trip_snapshot(x)) where id=tid;
  end if;
  if p_stays is not null then
    perform public.trip_presence_save(tid,(select workbench_revision from public.trips where id=tid),p_stays,p_reason);
  end if;
  return tid;
end $function$;

-- Старый писатель заявки из офлайн-очереди: работает через тот же писатель, что и редактор.
create or replace function public.job_request_save(p_id uuid, p_rec jsonb, p_works jsonb default null::jsonb, p_parts jsonb default null::jsonb)
 returns jsonb
 language sql
 set search_path to ''
as $function$
  select dlight_private.request_finance_save(p_id,p_rec,p_works,p_parts)
$function$;

-- Визит оборудования: обслуживание определяется по составу заданий заявки.
create or replace function public.register_equipment_visit(p_job uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare eq uuid; vdate date; st text; has_maint boolean;
begin
  if not public.is_staff() then raise exception 'Нужен вход в систему'; end if;
  select equipment_id, coalesce(scheduled_date, current_date), status
    into eq, vdate, st from jobs where id = p_job;
  if eq is null or st <> 'done' then return; end if;
  update equipment set last_visit = greatest(coalesce(last_visit,'1900-01-01'::date), vdate)
   where id = eq;
  select exists(select 1 from service_order_items i
                  join service_orders o on o.id = i.order_id
                  join work_catalog wc on wc.id = i.work_catalog_id
                 where i.job_id = p_job and i.kind = 'work' and wc.is_maintenance
                   and o.status <> 'cancelled'
                   and (coalesce(i.done_qty,0) > 0 or o.status = 'completed'))
    into has_maint;
  if has_maint then
    update equipment set last_service = greatest(coalesce(last_service,'1900-01-01'::date), vdate)
     where id = eq;
  end if;
end; $function$;

-- Гарантия на ремонт: платные работы берутся из состава заданий заявки.
-- На этапе 3 признак гарантийности переедет в fin.payment_terms.
create or replace function public.register_repair_warranty(p_job uuid, p_days integer default null::integer)
 returns date
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  eq       uuid;
  st       text;
  days     integer;
  covers   text;
  until    date;
begin
  if not public.is_staff() then raise exception 'Нужен вход в систему'; end if;

  select equipment_id, status into eq, st from public.jobs where id = p_job;
  if eq is null or st <> 'done' then return null; end if;

  -- Уже есть — второй раз не заводим. Заявку закрывают повторно чаще, чем
  -- кажется: автосохранение, очередь после офлайна, перетаскивание обратно.
  if exists (select 1 from public.repair_warranties where origin_job_id = p_job) then
    return null;
  end if;

  -- Срок: переданный менеджером со страницы заявки, иначе общий из настроек.
  days := coalesce(nullif(p_days, 0), (select repair_warranty_days from public.settings where id = true), 0);
  if days is null or days <= 0 then return null; end if;

  -- Гарантия на ремонт даётся за платную работу. Гарантийная работа — это
  -- уже исполнение прежней гарантии, и новую она не порождает: иначе
  -- обязательство продлевалось бы само собой без конца.
  select string_agg(coalesce(nullif(btrim(i.title), ''), wc.name), ', ' order by i.created_at, i.id)
    into covers
    from public.service_order_items i
    join public.service_orders o on o.id = i.order_id
    left join public.work_catalog wc on wc.id = i.work_catalog_id
   where i.job_id = p_job and i.kind = 'work' and o.status <> 'cancelled'
     and coalesce(i.billable, true);
  if covers is null then return null; end if;

  until := current_date + days;
  insert into public.repair_warranties (equipment_id, origin_job_id, covers, until)
  values (eq, p_job, left(covers, 300), until);
  return until;
end; $function$;

-- Служебная выдача прав: представления job_totals больше нет, служебные RPC (включая PR #283) остаются закрытыми.
create or replace function public.lock_down_grants()
 returns text
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare r record; n int := 0; v int := 0;
begin
  -- 1. Сначала выдать тем, кому положено.
  execute 'grant execute on all functions in schema public to authenticated';
  execute 'grant execute on all functions in schema public to service_role';

  -- 2. Снять EXECUTE с PUBLIC — именно этот грант PostgreSQL ставит
  --    автоматически на каждую новую функцию, и именно его не убирает
  --    revoke ... from anon.
  execute 'revoke execute on all functions in schema public from public';
  execute 'revoke execute on all functions in schema public from anon';

  -- 3. Служебные функции не положены даже залогиненному.
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace nsp on nsp.oid = p.pronamespace
     where nsp.nspname = 'public'
       and p.proname in (
         'veh_ingest', 'veh_link_lost',
         'push_due', 'push_ok', 'push_fail', 'push_mark',
         'trip_detect_stays',
         'purge_old_positions_cron', 'trips_autoclose_stale',
         'active_trip_for_vehicle', 'trash_purge_due', 'comment_file_orphans',
         'lock_down_grants')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', r.sig);
    n := n + 1;
  end loop;

  -- 4. Таблицы.
  execute 'revoke all on all tables in schema public from anon';

  -- 5. Вью. SECURITY DEFINER-вью читает в обход RLS, поэтому грант на неё
  --    равносилен отмене политики базовой таблицы. Служебные закрываем
  --    полностью; прикладные (их читает приложение) оставляем.
  for r in
    select c.oid::regclass as rel
      from pg_class c join pg_namespace nsp on nsp.oid = c.relnamespace
     where nsp.nspname = 'public' and c.relkind = 'v'
       and c.relname not in ('settings_public')   -- нужна приложению
  loop
    execute format('revoke all on %s from public, anon, authenticated', r.rel);
    v := v + 1;
  end loop;

  -- Прикладные вью — только чтение и только залогиненным.
  execute 'revoke all on public.settings_public from public, anon';
  execute 'grant select on public.settings_public to authenticated';

  return format('готово. служебных функций закрыто: %s, служебных вью: %s', n, v);
end; $function$;

-- 4. Фото результата работ уходят вместе со старой приёмкой результата -------------------------
drop policy if exists order_result_photos_upload on storage.objects;
drop policy if exists order_result_photos_read on storage.objects;
-- Пустой бакет order-result-photos удаляется вручную в панели Storage:
-- Supabase запрещает прямое удаление из storage.buckets.

-- 5. Внешние ключи и таблицы удаляются ДО DROP FUNCTION, чтобы триггеры на удаляемых таблицах не блокировали удаление функций
-- Сначала снимаем функцию, принимающую rowtype order_work_sessions, чтобы удаление таблицы прошло без CASCADE.
drop function if exists dlight_private.order_session_presence(dlight_private.order_work_sessions);
-- Колонки legacy_job_work_id/legacy_job_part_id/legacy_part_id остаются как исторические ссылки.
alter table public.service_order_items drop constraint if exists service_order_items_legacy_job_work_id_fkey;
alter table public.service_order_items drop constraint if exists service_order_items_legacy_job_part_id_fkey;
alter table public.stock_catalog drop constraint if exists stock_catalog_legacy_part_id_fkey;

drop table if exists public.trip_cost_allocations;
drop table if exists public.trip_cost_allocation_runs;
drop table if exists public.trip_stay_task_allocations;
drop table if exists public.gps_road_cut_drafts;
drop table if exists dlight_private.journal_road_state;
drop table if exists dlight_private.journal_road_events;
drop table if exists dlight_private.payment_term_changes;
drop table if exists dlight_private.payment_terms;
drop table if exists public.service_order_extra_part_costs;
drop table if exists public.request_finance_correction_links;
drop table if exists public.request_finance_void_events;
drop table if exists public.job_works;
drop table if exists public.job_parts;
drop table if exists dlight_private.finance_adjustment_events;
drop table if exists dlight_private.finance_adjustments;
drop table if exists dlight_private.order_result_photo_refs;
drop table if exists public.service_order_result_events;
drop table if exists dlight_private.order_trip_result_versions;
drop table if exists dlight_private.order_work_sessions;

-- 6. Функции старой экономики и старой приёмки результата --------------------------------------
do $drop$
declare fn regprocedure;
begin
  for fn in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname || '.' || p.proname) = any(array[
      -- экономика, учёт дороги, деление затрат, финансы заявки
      'dlight_private.entity_finance_adjust','dlight_private.entity_finance_read','dlight_private.entity_finance_read_planned_road',
      'dlight_private.finance_entities','dlight_private.finance_lines','dlight_private.finance_local','dlight_private.finance_planned_road',
      'dlight_private.finance_planned_road_save','dlight_private.finance_road_contribution','dlight_private.finance_valid_amount',
      'dlight_private.freeze_legacy_finance_on_active_task','dlight_private.guard_legacy_task_finance','dlight_private.guard_request_finance_task_item',
      'dlight_private.journal_road_exceptions','dlight_private.journal_road_model','dlight_private.journal_road_proportions',
      'dlight_private.journal_road_read','dlight_private.journal_road_save','dlight_private.journal_road_sections','dlight_private.journal_road_split_preview',
      'dlight_private.request_finance_approve','dlight_private.request_finance_link_correction','dlight_private.request_finance_void',
      'dlight_private.task_work_financial_snapshots',
      'dlight_private.trip_stay_task_allocation_sync','dlight_private.trip_stay_task_allocation_touch',
      'dlight_private.trip_stay_task_allocations_guard','dlight_private.trip_stay_task_allocations_save',
      'public.entity_finance_adjust','public.entity_finance_config','public.entity_finance_read',
      'public.job_request_finance_approve','public.job_request_finance_link_correction','public.job_request_finance_void',
      'public.journal_road_exceptions','public.journal_road_read','public.journal_road_save','public.journal_road_split_preview',
      'public.service_order_trip_cost_summary','public.trip_cost_allocation_save','public.trip_econ','public.trip_econ_rwork',
      'public.trip_presence_save_tasks','public.guard_job_work_money','public.recalc_job_works_money','public.rebuild_road_km',
      'dlight_private.sync_job_work_to_task','dlight_private.sync_job_part_to_task',
      'dlight_private.gps_road_cut_draft_save','public.gps_road_cut_draft_save','dlight_private.gps_road_cut_drafts_follow_link',
      -- платёжные условия (строятся заново в fin на этапе 3)
      'dlight_private.entity_payment_terms_read','dlight_private.entity_payment_terms_save',
      'public.entity_payment_terms_read','public.entity_payment_terms_save',
      'dlight_private.payment_local','dlight_private.payment_work_terms','dlight_private.payment_job_model',
      'dlight_private.payment_order_model','dlight_private.payment_trip_model','dlight_private.payment_trip_jobs',
      'dlight_private.tariff_default_payer','dlight_private.tariff_profile_exists','dlight_private.tariff_profile_list',
      -- старая приёмка результата, работа без поездки, фото результата
      'dlight_private.order_extra_parts_normalize','dlight_private.order_trip_result_versions_notify',
      'dlight_private.order_trip_result_read','dlight_private.order_trip_result_write','dlight_private.order_trip_result_write_core',
      'dlight_private.order_trip_result_write_with_parts','dlight_private.order_trip_result_pending_guard',
      'dlight_private.order_trip_result_check_no_work','dlight_private.order_trip_review_queue',
      'dlight_private.order_result','dlight_private.record_order_result','dlight_private.order_result_apply_totals',
      'dlight_private.order_result_parts_snapshot','dlight_private.order_activity_snapshot_parts','dlight_private.order_trip_snapshot_parts',
      'dlight_private.order_historical_result','dlight_private.order_visit_is_session','dlight_private.order_visit_access',
      'dlight_private.order_trip_presence','dlight_private.register_order_result_photos','dlight_private.order_photo_storage_access',
      'public.service_order_trip_results','public.service_order_trip_result_write','public.service_order_trip_review_queue',
      'public.service_order_result','public.service_order_record_result','public.service_order_historical_result',
      'public.service_order_work_session_create','public.service_order_work_session_delete',
      'public.order_result_photo_orphans','public.entity_activity_results'])
    order by n.nspname = 'public' desc   -- сначала обёртки в public, потом то, что они вызывают
  loop
    execute format('drop function %s', fn);
  end loop;
end
$drop$;

-- 7. Финансовые колонки выезда ------------------------------------------------------------------------
alter table public.trips
  drop column if exists econ_snapshot,
  drop column if exists econ_snapshot_prev,
  drop column if exists plan_econ_snapshot,
  drop column if exists tariffs_snapshot,
  drop column if exists road_km_by_payer,
  drop column if exists overrides;
drop function if exists dlight_private.route_plan_from_econ(jsonb);

-- 8. Проверка: в рабочих функциях не осталось ссылок на удалённое -------------------------------------
do $check$
declare leftovers text;
begin
  select string_agg(n.nspname || '.' || p.proname || ' → ' || o.name, ', ' order by 1) into leftovers
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  join unnest(array['trip_cost_allocation','trip_stay_task_allocations','gps_road_cut_drafts','journal_road_',
    'payment_terms','service_order_extra_part_costs','request_finance_void_events','request_finance_void(','request_finance_correction',
    'job_works','job_parts','finance_adjustment','order_trip_result','order_work_sessions','service_order_result_events',
    'order_result_photo_refs','econ_snapshot','tariffs_snapshot','road_km_by_payer','job_totals','trip_econ',
    'entity_finance_','payment_local','payment_work_terms','tariff_profile_exists','order_visit_is_session']) o(name)
    on p.prosrc like '%' || o.name || '%'
  where n.nspname in ('public', 'dlight_private');
  if leftovers is not null then raise exception 'Остались ссылки на удалённое: %', leftovers; end if;
end
$check$;

notify pgrst,'reload schema';
commit;
