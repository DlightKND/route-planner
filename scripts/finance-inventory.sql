-- Инвентаризация старой финансовой логики перед вырезанием (этап 0 плана новых финансов).
-- Только чтение: запрос ничего не меняет в базе. Результат — один JSON-документ;
-- отчёт по нему для владельца лежит в docs/finance/inventory-20261204.md.
-- Запуск: Supabase SQL editor или execute_sql на нужном проекте.
--
-- PL/pgSQL-тела не попадают в pg_depend, поэтому зависимости функций ищутся
-- двумя способами: pg_depend (представления, триггеры, внешние ключи, политики,
-- значения по умолчанию) и поиск имени по слову в теле функции (prosrc).

with
-- Что удаляется по бэкенд-архитектуре ('delete') и кандидаты из согласования 04.12 ('candidate').
target_tables(schema_name, table_name, verdict, note) as (values
  ('public', 'trip_cost_allocation_runs', 'delete', ''),
  ('public', 'trip_cost_allocations', 'delete', ''),
  ('public', 'trip_stay_task_allocations', 'delete', 'данные → черновики fin.stay_decisions на этапе 6'),
  ('public', 'gps_road_cut_drafts', 'delete', ''),
  ('dlight_private', 'journal_road_state', 'delete', ''),
  ('dlight_private', 'payment_terms', 'delete', 'данные → fin.payment_terms на этапе 3'),
  ('public', 'service_order_extra_part_costs', 'delete', ''),
  ('public', 'request_finance_void_events', 'delete', ''),
  ('public', 'request_finance_correction_links', 'delete', ''),
  ('public', 'job_works', 'delete', ''),
  ('public', 'job_parts', 'delete', ''),
  ('public', 'service_order_items', 'delete-after-transfer', 'только чтение с этапа 2, удаляется после переноса на этапе 4'),
  ('public', 'work_catalog', 'delete-after-transfer', 'только чтение с этапа 2, удаляется после переноса на этапе 3'),
  ('dlight_private', 'finance_adjustments', 'candidate', 'ручные правки прихода и расхода выездов; только бэкап и legacy_totals'),
  ('dlight_private', 'finance_adjustment_events', 'candidate', ''),
  ('dlight_private', 'payment_term_changes', 'candidate', ''),
  ('dlight_private', 'journal_road_events', 'candidate', ''),
  ('dlight_private', 'order_trip_result_versions', 'candidate', 'старая приёмка результата задания'),
  ('dlight_private', 'order_work_sessions', 'candidate', 'старая приёмка результата задания'),
  ('public', 'service_order_result_events', 'candidate', 'старая приёмка результата задания')
),
target_columns(schema_name, table_name, column_name, verdict, note) as (values
  ('public', 'trips', 'econ_snapshot', 'delete', ''),
  ('public', 'trips', 'econ_snapshot_prev', 'delete', ''),
  ('public', 'trips', 'plan_econ_snapshot', 'delete', ''),
  ('public', 'trips', 'tariffs_snapshot', 'delete', ''),
  ('public', 'trips', 'road_km_by_payer', 'delete', ''),
  ('public', 'trips', 'plan_baseline', 'candidate', ''),
  ('public', 'trips', 'overrides', 'candidate', ''),
  ('public', 'trips', 'day_plan', 'candidate', ''),
  ('public', 'settings', 'tariffs', 'delete-after-transfer', 'переезжает в fin.tariff_profiles на этапе 3'),
  ('public', 'settings', 'costs', 'delete-after-transfer', 'переезжает в fin.cost_rates на этапе 3'),
  ('public', 'settings', 'tariff_profiles', 'delete-after-transfer', 'переезжает в fin.tariff_profiles на этапе 3'),
  ('public', 'trip_stays', 'minutes_eng', 'candidate-stage-6', 'не раньше этапа 6, после переноса в fin.stay_decisions'),
  ('public', 'trip_stays', 'minutes_mgr', 'candidate-stage-6', 'не раньше этапа 6'),
  ('public', 'trip_stays', 'status', 'candidate-stage-6', 'не раньше этапа 6'),
  ('public', 'trip_stays', 'service_order_id', 'candidate-stage-6', 'не раньше этапа 6'),
  ('public', 'trip_stays', 'task_allocations_explicit', 'candidate-stage-6', 'не раньше этапа 6')
),
-- Имена функций, которые относятся к финансам по названию.
finance_name_pattern as (
  select '(journal_road|econ|financ|tariff|allocation|payment_term|cost|revenue|trip_presence_save_tasks|request_parts|extra_part|work_remainder|result_version|work_session)'::text as re
),
fn as (
  select p.oid, n.nspname as schema_name, p.proname as name,
         pg_get_function_identity_arguments(p.oid) as args,
         p.prosrc as src,
         p.proname ~* (select re from finance_name_pattern) as finance_by_name
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'dlight_private') and p.prokind in ('f', 'p')
),
table_report as (
  select t.schema_name, t.table_name, t.verdict, t.note,
         c.oid is not null as exists,
         coalesce(c.reltuples::bigint, 0) as approx_rows,
         (select coalesce(jsonb_agg(distinct format('%I.%I.%I', cn.nspname, cr.relname, con.conname)), '[]')
            from pg_constraint con join pg_class cr on cr.oid = con.conrelid join pg_namespace cn on cn.oid = cr.relnamespace
           where con.contype = 'f' and con.confrelid = c.oid and con.conrelid <> c.oid) as incoming_fks,
         (select coalesce(jsonb_agg(distinct tg.tgname), '[]') from pg_trigger tg where tg.tgrelid = c.oid and not tg.tgisinternal) as own_triggers,
         (select coalesce(jsonb_agg(distinct format('%I.%I', vn.nspname, v.relname)), '[]')
            from pg_depend d join pg_rewrite rw on rw.oid = d.objid join pg_class v on v.oid = rw.ev_class join pg_namespace vn on vn.oid = v.relnamespace
           where d.refobjid = c.oid and v.oid <> c.oid) as dependent_views,
         (select coalesce(jsonb_agg(jsonb_build_object('fn', fn.schema_name || '.' || fn.name, 'finance_by_name', fn.finance_by_name) order by fn.name), '[]')
            from fn where fn.src ~* ('\m' || t.table_name || '\M')) as functions_mentioning,
         (select coalesce(jsonb_agg(j.jobname), '[]') from cron.job j where j.command ~* ('\m' || t.table_name || '\M')) as cron_jobs
  from target_tables t
  left join pg_namespace n on n.nspname = t.schema_name
  left join pg_class c on c.relnamespace = n.oid and c.relname = t.table_name and c.relkind in ('r', 'p')
),
column_report as (
  select tc.schema_name, tc.table_name, tc.column_name, tc.verdict, tc.note,
         a.attnum is not null as exists,
         (select coalesce(jsonb_agg(distinct format('%I.%I', vn.nspname, v.relname)), '[]')
            from pg_depend d join pg_rewrite rw on rw.oid = d.objid join pg_class v on v.oid = rw.ev_class join pg_namespace vn on vn.oid = v.relnamespace
           where d.refobjid = c.oid and d.refobjsubid = a.attnum and v.oid <> c.oid) as dependent_views,
         (select coalesce(jsonb_agg(distinct pol.polname), '[]') from pg_policy pol
           where pol.polrelid = c.oid and (pg_get_expr(pol.polqual, pol.polrelid) ~* ('\m' || tc.column_name || '\M')
                 or pg_get_expr(pol.polwithcheck, pol.polrelid) ~* ('\m' || tc.column_name || '\M'))) as policies,
         (select coalesce(jsonb_agg(distinct tg.tgname), '[]') from pg_trigger tg
           where tg.tgrelid = c.oid and not tg.tgisinternal and tg.tgattr::int2[] @> array[a.attnum]) as column_triggers,
         (select coalesce(jsonb_agg(jsonb_build_object('fn', fn.schema_name || '.' || fn.name, 'finance_by_name', fn.finance_by_name) order by fn.name), '[]')
            from fn where fn.src ~* ('\m' || tc.column_name || '\M') and fn.src ~* ('\m' || tc.table_name || '\M')) as functions_mentioning
  from target_columns tc
  join pg_namespace n on n.nspname = tc.schema_name
  join pg_class c on c.relnamespace = n.oid and c.relname = tc.table_name
  left join pg_attribute a on a.attrelid = c.oid and a.attname = tc.column_name and not a.attisdropped
),
finance_functions as (
  select f.schema_name, f.name, f.args,
         (select coalesce(jsonb_agg(distinct format('%I.%I', tn.nspname, tr.relname) || ':' || tg.tgname), '[]')
            from pg_trigger tg join pg_class tr on tr.oid = tg.tgrelid join pg_namespace tn on tn.oid = tr.relnamespace
           where tg.tgfoid = f.oid) as used_by_triggers,
         (select coalesce(jsonb_agg(distinct other.schema_name || '.' || other.name), '[]')
            from fn other where other.oid <> f.oid and not other.finance_by_name and other.src ~* ('\m' || f.name || '\M')) as called_by_non_finance,
         (select coalesce(jsonb_agg(j.jobname), '[]') from cron.job j where j.command ~* ('\m' || f.name || '\M')) as cron_jobs,
         has_function_privilege('authenticated', f.oid, 'execute') as rpc_exposed
  from fn f where f.finance_by_name
),
-- Нефинансовые по названию функции, в теле которых есть удаляемые объекты: «финансовые нити».
finance_threads as (
  select f.schema_name, f.name,
         (select jsonb_agg(distinct x.obj) from (
            select t.table_name as obj from target_tables t where f.src ~* ('\m' || t.table_name || '\M')
            union select tc.column_name from target_columns tc where tc.verdict not like 'candidate-stage-6' and f.src ~* ('\m' || tc.column_name || '\M')
            union select ff.name from fn ff where ff.finance_by_name and ff.oid <> f.oid and f.src ~* ('\m' || ff.name || '\M')
          ) x) as touches,
         (select coalesce(jsonb_agg(distinct format('%I.%I', tn.nspname, tr.relname) || ':' || tg.tgname), '[]')
            from pg_trigger tg join pg_class tr on tr.oid = tg.tgrelid join pg_namespace tn on tn.oid = tr.relnamespace
           where tg.tgfoid = f.oid) as used_by_triggers
  from fn f where not f.finance_by_name
),
logist_refs as (
  select 'function' as kind, f.schema_name || '.' || f.name as object from fn f where f.src ~* '\mlogist\M'
  union all
  select 'policy', format('%I.%I', pn.nspname, pc.relname) || ':' || pol.polname
  from pg_policy pol join pg_class pc on pc.oid = pol.polrelid join pg_namespace pn on pn.oid = pc.relnamespace
  where coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') || coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') ~* '\mlogist\M'
  union all
  select 'enum', 'public.user_role' from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'user_role' and e.enumlabel = 'logist'
  union all
  select 'profiles', count(*)::text || ' profiles with role logist' from public.profiles where role::text = 'logist'
)
select jsonb_build_object(
  'generated_at', now(),
  'database', current_database(),
  'tables', (select jsonb_agg(to_jsonb(r) order by r.verdict, r.schema_name, r.table_name) from table_report r),
  'columns', (select jsonb_agg(to_jsonb(r) order by r.table_name, r.column_name) from column_report r),
  'finance_functions', (select jsonb_agg(to_jsonb(r) order by r.schema_name, r.name) from finance_functions r),
  'finance_threads', (select coalesce(jsonb_agg(to_jsonb(r) order by r.schema_name, r.name), '[]') from finance_threads r where r.touches is not null),
  'logist', (select coalesce(jsonb_agg(to_jsonb(r)), '[]') from logist_refs r)
) as inventory;
