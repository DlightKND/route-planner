-- Этап 1 плана «Новые финансы DLIGHT»: бэкап перед вырезанием старой экономики.
-- Миграция только добавляет схему finance_backup_20261204 и ничего не меняет в рабочих таблицах.
--
-- Что сохраняется:
--   1. Полные копии таблиц, которые удаляются или становятся кандидатами на удаление
--      (список — docs/finance/inventory-20261204.md), и таблиц, у которых удаляются колонки
--      (trips, trip_stays, settings): копия всей строки надёжнее, чем отдельные колонки по id.
--   2. Определения всех функций, триггеров, представлений и политик схем public и dlight_private.
--   3. legacy_totals: старые цифры по каждой заявке, заданию и выезду, снятые старыми серверными
--      функциями, пока они ещё есть: сырая модель экономики (entity_finance_read), ручные корректировки
--      итогов и серверные снимки сумм.
--   4. manifest: число строк в оригинале и в копии для сверки.
-- Доступ к схеме — только у владельца (postgres) и service_role.

create schema if not exists finance_backup_20261204;
revoke all on schema finance_backup_20261204 from public, anon, authenticated;
grant usage on schema finance_backup_20261204 to service_role;
comment on schema finance_backup_20261204 is
  'Бэкап старой финансовой логики перед вырезанием (этап 1, 04.12.2026). Только чтение. Удаляется на этапе 9 после очереди перепроверки.';

-- 1. Копии таблиц -----------------------------------------------------------------------------

create table finance_backup_20261204.manifest (
  source text primary key,
  copy text not null,
  reason text not null,
  source_rows bigint not null,
  copy_rows bigint not null,
  copied_at timestamptz not null default now()
);

do $backup$
declare
  item record;
  copied bigint;
  original bigint;
begin
  for item in
    select * from (values
      ('public', 'trip_cost_allocation_runs', 'удаляется'),
      ('public', 'trip_cost_allocations', 'удаляется'),
      ('public', 'trip_stay_task_allocations', 'удаляется; станет черновиками решений по стоянкам на этапе 6'),
      ('public', 'gps_road_cut_drafts', 'удаляется'),
      ('dlight_private', 'journal_road_state', 'удаляется'),
      ('dlight_private', 'journal_road_events', 'кандидат'),
      ('dlight_private', 'payment_terms', 'удаляется; переносится в fin.payment_terms на этапе 3'),
      ('dlight_private', 'payment_term_changes', 'кандидат'),
      ('public', 'service_order_extra_part_costs', 'удаляется'),
      ('public', 'request_finance_void_events', 'удаляется'),
      ('public', 'request_finance_correction_links', 'удаляется'),
      ('public', 'job_works', 'удаляется'),
      ('public', 'job_parts', 'удаляется'),
      ('public', 'service_order_items', 'остаётся составом задания; снимаются финансовые колонки и триггеры'),
      ('public', 'work_catalog', 'переносится в fin.work_catalog на этапе 3'),
      ('dlight_private', 'finance_adjustments', 'кандидат; ручные корректировки итогов, только бэкап и legacy_totals'),
      ('dlight_private', 'finance_adjustment_events', 'кандидат'),
      ('dlight_private', 'order_trip_result_versions', 'удаляется: старая приёмка результата'),
      ('dlight_private', 'order_work_sessions', 'удаляется: старая приёмка результата'),
      ('public', 'service_order_result_events', 'удаляется: старая приёмка результата'),
      ('public', 'trips', 'удаляются финансовые колонки'),
      ('public', 'trip_stays', 'колонки присутствия переезжают в fin.stay_decisions на этапе 6'),
      ('public', 'settings', 'удаляются tariffs, costs, tariff_profiles')
    ) as t(schema_name, table_name, reason)
  loop
    execute format('create table finance_backup_20261204.%I as table %I.%I',
      item.schema_name || '__' || item.table_name, item.schema_name, item.table_name);
    execute format('select count(*) from %I.%I', item.schema_name, item.table_name) into original;
    execute format('select count(*) from finance_backup_20261204.%I', item.schema_name || '__' || item.table_name) into copied;
    insert into finance_backup_20261204.manifest(source, copy, reason, source_rows, copy_rows)
    values (item.schema_name || '.' || item.table_name, 'finance_backup_20261204.' || item.schema_name || '__' || item.table_name,
            item.reason, original, copied);
  end loop;
end
$backup$;

-- 2. Определения ------------------------------------------------------------------------------

create table finance_backup_20261204.definitions as
select 'function'::text as kind, n.nspname as schema_name, p.proname as name,
       pg_get_function_identity_arguments(p.oid) as identity, pg_get_functiondef(p.oid) as definition
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('public', 'dlight_private') and p.prokind in ('f', 'p')
union all
select 'trigger', n.nspname, t.tgname, c.relname, pg_get_triggerdef(t.oid)
from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('public', 'dlight_private') and not t.tgisinternal
union all
select 'view', n.nspname, c.relname, '', pg_get_viewdef(c.oid)
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('public', 'dlight_private') and c.relkind in ('v', 'm')
union all
select 'policy', p.schemaname, p.policyname, p.tablename,
       format('policy %I on %I.%I as %s for %s to %s using (%s) with check (%s)', p.policyname, p.schemaname, p.tablename,
              p.permissive, p.cmd, array_to_string(p.roles, ','), coalesce(p.qual, ''), coalesce(p.with_check, ''))
from pg_policies p
where p.schemaname in ('public', 'dlight_private');

insert into finance_backup_20261204.manifest(source, copy, reason, source_rows, copy_rows)
select 'definitions:' || kind, 'finance_backup_20261204.definitions', 'определения старых объектов', count(*), count(*)
from finance_backup_20261204.definitions group by kind;

-- 3. Старые цифры -----------------------------------------------------------------------------

create table finance_backup_20261204.legacy_totals (
  entity_kind text not null check (entity_kind in ('job', 'order', 'trip')),
  entity_id uuid not null,
  number bigint,
  status text,
  closed boolean not null,
  -- Серверные снимки сумм: у выезда — trips.econ_snapshot и plan_econ_snapshot,
  -- у задания и заявки — сумма financial_*_snapshot по строкам service_order_items.
  snapshot_plan_revenue numeric,
  snapshot_plan_cost numeric,
  snapshot_revenue numeric,
  snapshot_cost numeric,
  km numeric,
  hours numeric,
  -- Ручные корректировки итогов (dlight_private.finance_adjustments): в старом интерфейсе они
  -- заменяли посчитанные итоги, ключи plan:revenue, plan:cost, fact:revenue, fact:cost.
  corrections jsonb not null default '{}',
  -- Сырая модель экономики, как её отдавал сервер менеджеру (dlight_private.entity_finance_read).
  model jsonb,
  captured_at timestamptz not null default now(),
  primary key (entity_kind, entity_id)
);

do $legacy$
declare
  manager uuid;
begin
  -- Старые функции чтения отдают экономику только менеджеру: читаем от имени первого активного admin.
  select id into manager from public.profiles where role = 'admin' and active order by created_at limit 1;
  if manager is null then
    raise exception 'Нет активного администратора для чтения старой экономики';
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', manager, 'role', 'authenticated')::text, true);

  insert into finance_backup_20261204.legacy_totals
    (entity_kind, entity_id, number, status, closed, snapshot_plan_revenue, snapshot_plan_cost,
     snapshot_revenue, snapshot_cost, km, hours, corrections, model)
  select 'trip', t.id, t.number, t.status::text, t.status::text = 'done',
         nullif(t.plan_econ_snapshot ->> 'revenue', '')::numeric,
         nullif(t.plan_econ_snapshot ->> 'cost', '')::numeric,
         nullif(t.econ_snapshot ->> 'revenue', '')::numeric,
         nullif(t.econ_snapshot ->> 'cost', '')::numeric,
         coalesce(t.fact_km, nullif(t.econ_snapshot ->> 'factKm', '')::numeric, nullif(t.econ_snapshot ->> 'km', '')::numeric),
         nullif(t.econ_snapshot ->> 'totalHours', '')::numeric,
         coalesce((select jsonb_object_agg(a.subject, a.value) from dlight_private.finance_adjustments a
                   where a.scope = 'trip' and a.owner_id = t.id), '{}'),
         dlight_private.entity_finance_read('trip', t.id)
  from public.trips t
  where t.deleted_at is null;

  insert into finance_backup_20261204.legacy_totals
    (entity_kind, entity_id, number, status, closed, snapshot_revenue, snapshot_cost, km, hours, corrections, model)
  select 'order', o.id, o.number, o.status, o.status = 'completed' or o.closed_with_remainder_at is not null,
         (select sum(i.financial_revenue_snapshot) from public.service_order_items i where i.order_id = o.id),
         (select sum(i.financial_cost_snapshot) from public.service_order_items i where i.order_id = o.id),
         null, null,
         coalesce((select jsonb_object_agg(a.subject, a.value) from dlight_private.finance_adjustments a
                   where a.scope = 'order' and a.owner_id = o.id), '{}'),
         dlight_private.entity_finance_read('order', o.id)
  from public.service_orders o;

  insert into finance_backup_20261204.legacy_totals
    (entity_kind, entity_id, number, status, closed, snapshot_revenue, snapshot_cost, km, hours, corrections, model)
  select 'job', j.id, j.number, j.status::text, j.status::text = 'done',
         (select sum(i.financial_revenue_snapshot) from public.service_order_items i
            join public.service_orders o on o.id = i.order_id where o.job_id = j.id),
         (select sum(i.financial_cost_snapshot) from public.service_order_items i
            join public.service_orders o on o.id = i.order_id where o.job_id = j.id),
         null, null,
         coalesce((select jsonb_object_agg(a.subject, a.value) from dlight_private.finance_adjustments a
                   where a.scope = 'job' and a.owner_id = j.id), '{}'),
         dlight_private.entity_finance_read('job', j.id)
  from public.jobs j
  where j.deleted_at is null;

  -- Часы и км задания и заявки берутся из той же модели, что видел менеджер.
  update finance_backup_20261204.legacy_totals l
  set hours = (select sum(nullif(line ->> 'fact_hours', '')::numeric) from jsonb_array_elements(l.model -> 'lines') line),
      km = (select sum(nullif(trip ->> 'allocated_km', '')::numeric) from jsonb_array_elements(l.model -> 'trips') trip)
  where l.entity_kind in ('order', 'job') and l.model is not null;

  perform set_config('request.jwt.claims', '', true);
end
$legacy$;

insert into finance_backup_20261204.manifest(source, copy, reason, source_rows, copy_rows)
select 'legacy_totals:' || entity_kind, 'finance_backup_20261204.legacy_totals', 'старые цифры для очереди перепроверки',
       count(*), count(*) filter (where model is not null and coalesce((model ->> 'hide_economy')::boolean, false) = false)
from finance_backup_20261204.legacy_totals group by entity_kind;

-- 4. Доступ -----------------------------------------------------------------------------------

revoke all on all tables in schema finance_backup_20261204 from public, anon, authenticated;
grant select on all tables in schema finance_backup_20261204 to service_role;
