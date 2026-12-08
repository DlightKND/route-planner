import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const file = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const golden = JSON.parse(readFileSync(new URL('./fixtures/finance-golden.json', import.meta.url), 'utf8'));

describe('Stage 4 SQL migration (task estimate, fin.task_works/crew/materials, chain_hours, drop legacy items)', () => {
  let db;
  let inTx = false;
  const q = async (sql, args = []) => (await db.query(sql, args)).rows;
  const as = async n => {
    await db.exec('reset role');
    await q("select set_config('test.uid',$1,false)", [n ? id(n) : '']);
    await db.exec('set role authenticated');
  };
  const fails = async (sql, args = []) => {
    let err = null;
    if (inTx) await db.exec('savepoint sp_fail');
    try {
      await q(sql, args);
    } catch (e) {
      err = e;
      if (inTx) await db.exec('rollback to savepoint sp_fail');
    }
    if (inTx) await db.exec('release savepoint sp_fail');
    expect(err, 'Expected SQL statement to throw').toBeTruthy();
    return err;
  };

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(file('./fixtures/trip-workbench-base.sql'));
    await db.exec(`
      create role service_role;
      grant usage on schema public,auth to service_role;
      create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role',true),''), current_user) $$;
      create schema dlight_private;
      create type public.user_role as enum ('admin','logist','engineer');
      alter table public.profiles add column full_name text;
      alter table public.profiles alter column role type public.user_role using role::public.user_role;
      create or replace function public.user_role() returns text language sql stable security definer set search_path=public as $$ select role::text from profiles where id=auth.uid() and active $$;
      alter table public.profiles enable row level security;
      grant select,update on public.profiles to authenticated;
      create policy profiles_admin_all on public.profiles for all to authenticated using (public.user_role()='admin') with check (public.user_role()='admin');
      create policy profiles_mgr_read on public.profiles for select to authenticated using (public.user_role() in ('admin','logist'));

      create function public.is_staff() returns boolean language sql stable security definer set search_path=public as $$ select public.user_role() is not null $$;
      create function public.is_owner_or_mgr(p_owner uuid) returns boolean language sql stable as $$ select public.user_role() in ('admin','logist') or p_owner=auth.uid() $$;
      alter function job_point(uuid) set search_path=public;

      alter table clients add column default_profile text, add column phone text, add column contact_person text, add column is_base boolean default false, add column deleted_at timestamptz;
      alter table jobs add column status public.job_status not null default 'open', add column owner_id uuid, add column curator_id uuid, add column created_at timestamptz default now();
      alter table trips add column owner_id uuid, add column curator_id uuid, add column day_plan jsonb, add column mileage_logged numeric default 0;
      alter table settings add column repair_warranty_days integer default 90, add column tariffs jsonb default '{}', add column costs jsonb default '{"hour":350,"km":18,"day":360,"night":900}', add column tariff_profiles jsonb default '[]', add column currency text default 'грн', add column company_timezone text default 'Europe/Kyiv', add column day_start numeric default 7, add column day_end numeric default 16, add column tolerance_h numeric default 1;

      create table public.vehicles(id uuid primary key default gen_random_uuid(), name text, plate text, odometer numeric default 0);
      create table public.equipment(id uuid primary key default gen_random_uuid(), last_visit date, last_service date, warranty_until date);
      create table public.repair_warranties(id uuid primary key default gen_random_uuid(), equipment_id uuid, origin_job_id uuid, covers text, until date);
      create table public.work_catalog(id uuid primary key default gen_random_uuid(), name text, norm_hours numeric, is_maintenance boolean default false, warranty_eligible boolean default false, applicable_kinds text[], model_ids uuid[] default '{}', materials jsonb default '[]', procedure text default '', manuals jsonb default '[]');

      create table public.job_works(id uuid primary key default gen_random_uuid(), job_id uuid, work_id uuid, hours numeric, materials jsonb, billable boolean, billable_reason text, revenue numeric, created_at timestamptz default now(), title text, revenue_override numeric, tariff_profile text, approved_at timestamptz, approved_by uuid);
      create table public.job_parts(id uuid primary key default gen_random_uuid(), job_id uuid, name text, sku text, unit text, qty numeric, price numeric, cost numeric, billable boolean default true, approved_at timestamptz, approved_by uuid, created_at timestamptz default now(), created_by uuid);

      create table public.push_subs(id uuid primary key, user_id uuid references public.profiles(id), endpoint text, p256dh text, auth text, fails integer not null default 0);
      create table public.push_log(id uuid primary key default gen_random_uuid(), trip_id uuid, user_id uuid, kind text, on_date date, sent_at timestamptz default now(), ok boolean, note text);
      create table public.trip_tracks(trip_id uuid primary key references public.trips(id) on delete cascade, data jsonb, updated_at timestamptz);
      create table public.job_photos(id uuid primary key default gen_random_uuid(), job_id uuid references public.jobs(id) on delete cascade, path text);
      create table public.gps_record_comments(id uuid primary key, track_id uuid, trip_id uuid, author_id uuid, body text);

      create view public.settings_public as select id, currency, day_start, day_end from public.settings;

      create or replace function public.veh_ingest() returns void language sql as $$ select null $$;
      create or replace function public.veh_link_lost() returns void language sql as $$ select null $$;
      create or replace function public.push_due() returns void language sql as $$ select null $$;
      create or replace function public.push_ok() returns void language sql as $$ select null $$;
      create or replace function public.push_fail() returns void language sql as $$ select null $$;
      create or replace function public.push_mark() returns void language sql as $$ select null $$;
      create or replace function public.purge_old_positions_cron() returns void language sql as $$ select null $$;
      create or replace function public.trips_autoclose_stale() returns void language sql as $$ select null $$;
      create or replace function public.active_trip_for_vehicle(p_vehicle uuid) returns uuid language sql as $$ select null::uuid $$;
      create or replace function public.trash_purge_due() returns jsonb language sql as $$ select '{}'::jsonb $$;
      create or replace function public.comment_file_orphans() returns text[] language sql as $$ select '{}'::text[] $$;

      create or replace function public.trg_trip_odometer() returns trigger language plpgsql security definer set search_path to 'public','pg_temp' as $$
      declare km numeric; delta numeric;
      begin
        if new.status is distinct from 'done' or old.status is not distinct from 'done' or new.vehicle_id is null then return new; end if;
        km := round(coalesce(new.fact_km, nullif(new.econ_snapshot->>'km','')::numeric, 0));
        delta := km - coalesce(new.mileage_logged, 0);
        if delta > 0 then update vehicles set odometer = coalesce(odometer,0)+delta where id=new.vehicle_id; new.mileage_logged := km; end if;
        return new;
      end $$;
      create trigger trips_odometer before update of status on public.trips for each row execute function public.trg_trip_odometer();

      create or replace function public.guard_job_work_money() returns trigger language plpgsql as $$ begin return new; end $$;
      create trigger trg_guard_job_work_money before insert or update on public.job_works for each row execute function public.guard_job_work_money();
      create or replace function public.recalc_job_works_money() returns trigger language plpgsql as $$ begin return new; end $$;
      create trigger trg_recalc_job_works_money after update on public.jobs for each row execute function public.recalc_job_works_money();
      create or replace function public.rebuild_road_km() returns void language sql as $$ select null $$;
      create or replace function public.trip_econ() returns jsonb language sql as $$ select '{}'::jsonb $$;
      create or replace function public.trip_econ_rwork() returns jsonb language sql as $$ select '{}'::jsonb $$;
      create or replace function public.lock_down_grants() returns text language sql as $$ select 'old' $$;

      create view public.trip_econ_check as select id, econ_snapshot from public.trips;
      create view public.job_totals as select j.id, coalesce(sum(w.revenue),0) as total from public.jobs j left join public.job_works w on w.job_id=j.id group by j.id;
    `);

    await db.exec(file('../supabase/migrations/20260922060059_trip_workbench.sql'));
    await db.exec(file('../supabase/migrations/20260923040807_service_orders.sql'));
    await db.exec('grant select on trips to authenticated;');
    await db.exec(file('../supabase/migrations/20260923131435_request_task_trip_links.sql'));
    await db.exec(file('../supabase/migrations/20260923142916_trip_cost_allocation.sql'));
    await db.exec(file('../supabase/migrations/20260923153219_employee_org_structure.sql'));
    await db.exec(file('../supabase/migrations/20260923154823_stock_catalog.sql'));
    await db.exec(file('../supabase/migrations/20260923184850_service_order_material_snapshots.sql'));
    await db.exec(file('../supabase/migrations/20260923205517_restore_task_link_invariants.sql'));
    await db.exec(file('../supabase/migrations/20260923230626_legacy_finance_to_task_items.sql'));
    await db.exec(file('../supabase/migrations/20260923230641_legacy_finance_dualwrite.sql'));
    await db.exec(file('../supabase/migrations/20260924051759_carry_task_financial_snapshots.sql'));
    await db.exec(file('../supabase/migrations/20260924072037_task_work_financial_snapshots.sql'));
    await db.exec(file('../supabase/migrations/20260924074648_task_work_catalog_and_warranty.sql'));
    await db.exec(file('../supabase/migrations/20260924095729_request_write_rpc.sql'));
    await db.exec(file('../supabase/migrations/20260924112132_request_parts_write_rpc.sql'));
    await db.exec(file('../supabase/migrations/20260924114345_seed_task_request_access.sql'));
    await db.exec(file('../supabase/migrations/20260924122723_request_finance_canonical_write.sql'));
    await db.exec(file('../supabase/migrations/20260924131009_preserve_request_finance_approvals.sql'));
    await db.exec(file('../supabase/migrations/20260924135338_audited_request_finance_void.sql'));
    await db.exec(file('../supabase/migrations/20260924135441_index_request_finance_audit.sql'));
    await db.exec(file('../supabase/migrations/20260924135617_lock_voided_request_approvals.sql'));
    await db.exec(file('../supabase/migrations/20260924212623_preserve_legacy_task_finance_on_assignment.sql'));
    await db.exec(file('../supabase/migrations/20260927191955_service_order_deadline_requests.sql'));
    await db.exec(file('../supabase/migrations/20260927192658_block_task_closure_with_active_trips.sql'));
    await db.exec(file('../supabase/migrations/20260928045827_archive_legacy_trip_task_history.sql'));
    await db.exec(file('../supabase/migrations/20260928114946_sync_request_status_on_task_start.sql'));
    await db.exec(file('../supabase/migrations/20260928191920_preserve_started_request_on_stale_replay.sql'));
    await db.exec(file('../supabase/migrations/20260928223431_guard_legacy_manager_team_replay.sql'));
    await db.exec(file('../supabase/migrations/20260928230503_freeze_legacy_finance_on_active_task.sql'));
    await db.exec(`
      alter table public.service_orders add column if not exists owner_id uuid references public.profiles(id) on delete set null, add column if not exists curator_id uuid references public.profiles(id) on delete set null;
      create table if not exists public.entity_status_interventions(id bigint generated always as identity primary key, entity_kind text, entity_id uuid, actor_id uuid, reason text, previous_status text, next_status text, created_at timestamptz default now());
      create table if not exists public.entity_push_events(id bigint generated always as identity primary key, entity_kind text, entity_id uuid, recipient_id uuid, title text, body text, created_at timestamptz default now());
      create table if not exists public.staff_day(engineer uuid, date date, start_h numeric, end_h numeric, tol_h numeric);
    `);
    const respSql = file('../supabase/migrations/20261004180339_entity_responsibility.sql');
    for (const fn of ['responsibility_access', 'responsibility_manager', 'order_access', 'record_status_intervention', 'responsibility_assign']) {
      const pos = respSql.indexOf(`function dlight_private.${fn}(`) >= 0 ? respSql.indexOf(`function dlight_private.${fn}(`) : respSql.indexOf(`function public.${fn}(`);
      if (pos < 0) continue;
      const start = respSql.lastIndexOf('create ', pos);
      await db.exec(respSql.slice(start, respSql.indexOf('$$;', pos) + 3));
    }
    await db.exec(`create function public.entity_finance_config(p_kind text,p_id uuid) returns jsonb language sql as $$ select '{}'::jsonb $$;`);
    await db.exec(file('../supabase/migrations/20261004195344_independent_request_task_stages.sql'));
    await db.exec(file('../supabase/migrations/20261006061627_legacy_personal_schedule_read.sql'));
    await db.exec(`
      alter table vehicles add column wialon_id text, add column cost_per_km numeric;
      alter table settings add column track_max_kmh numeric default 300, add column track_min_seconds integer default 60, add column depot_radius_m integer default 1000, add column depot_exit_margin_m integer default 100, add column depot_outside_minutes integer default 10;
      alter table trips add column fact_km_source text;
      alter table vehicle_positions alter column id add generated by default as identity;
      alter table vehicle_positions add column vehicle_id uuid, add column speed numeric, add column status text, add column moving boolean, add column mileage numeric;
      create unique index positions_vehicle_ts on vehicle_positions(vehicle_id,ts);
      create table public.vehicle_state(vehicle_id uuid primary key, ts timestamptz, lat float8, lng float8, speed numeric, status text, moving boolean, mileage numeric, trip_id uuid, lost_since timestamptz, updated_at timestamptz, current_depot_id uuid, depot_state text default 'unknown', depot_inside_since timestamptz, depot_outside_since timestamptz, depot_distance_km numeric, depot_state_updated_at timestamptz);
      create table public.vehicle_depot_events(id bigint generated by default as identity, vehicle_id uuid, depot_id uuid, kind text, position_ts timestamptz, lat float8, lng float8, distance_km numeric, trip_id uuid);
      create table public.trip_tracking_sessions(id uuid primary key default gen_random_uuid(), trip_id uuid not null unique references public.trips(id) on delete cascade, vehicle_id uuid not null references public.vehicles(id) on delete cascade, depot_id uuid, state text not null default 'armed', planned_start_at timestamptz not null, capture_from timestamptz not null, actual_started_at timestamptz, start_source text, finish_candidate_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
      create table public.trip_tracking_points(session_id uuid not null references public.trip_tracking_sessions(id) on delete cascade, vehicle_id uuid not null, ts timestamptz not null, lat float8 not null, lng float8 not null, speed numeric default 0, status text, primary key(session_id,ts));
      create function public.depot_distance_km(a_lat float8,a_lng float8,b_lat float8,b_lng float8) returns numeric language sql immutable as $$
        select (6371.0088*2*asin(least(1,sqrt(power(sin(radians(b_lat-a_lat)/2),2)+cos(radians(a_lat))*cos(radians(b_lat))*power(sin(radians(b_lng-a_lng)/2),2)))))::numeric $$;
      create function public.trip_fact_km(uuid) returns numeric language sql as $$ select 0::numeric $$;
    `);
    await db.exec(file('../supabase/migrations/20261006101607_unassigned_tracking_journal.sql'));
    await db.exec(file('../supabase/migrations/20261008174209_unassigned_track_merge.sql'));
    await db.exec(file('../supabase/migrations/20261012135646_trip_track_presence_recovery.sql').split('CREATE OR REPLACE FUNCTION public.trip_detect_stays')[0] + '\ncommit;');
    await db.exec(file('../supabase/migrations/20261022110733_manager_task_organization.sql'));
    await db.exec(file('../supabase/migrations/20261027051721_canonical_planner_layouts.sql'));
    await db.exec(file('../supabase/migrations/20261029094806_planner_sequence_ergonomics.sql'));
    await db.exec(file('../supabase/migrations/20261029095701_planner_trip_auto_reset.sql'));
    await db.exec(`
      create or replace function public.register_equipment_visit(p_job uuid) returns void language sql as $$ select null $$;
      create or replace function public.register_repair_warranty(p_job uuid, p_days integer default null) returns date language sql as $$ select null::date $$;
    `);
    await db.exec(file('../supabase/migrations/20260923213431_entity_activity_comments.sql'));
    await db.exec(file('../supabase/migrations/20260929044833_historical_draft_result.sql'));
    await db.exec(file('../supabase/migrations/20261009204255_entity_activity_results_pins.sql'));
    await db.exec(file('../supabase/migrations/20261121052030_request_work_remainders.sql'));
    await db.exec(file('../supabase/migrations/20261121052032_order_trip_results.sql'));
    await db.exec(file('../supabase/migrations/20261121052034_order_work_plan.sql'));
    await db.exec(file('../supabase/migrations/20261121052035_order_work_parts.sql'));
    await db.exec(file('../supabase/migrations/20261121052037_order_extra_parts.sql'));
    await db.exec(file('./fixtures/order-photo-storage.sql'));
    await db.exec('alter table storage.buckets add column if not exists file_size_limit bigint, add column if not exists allowed_mime_types text[];');
    await db.exec('alter table storage.objects add column if not exists owner uuid;');
    await db.exec(file('../supabase/migrations/20261121052038_order_result_photos.sql'));
    await db.exec(file('../supabase/migrations/20261121052040_entity_payment_terms.sql'));
    await db.exec(file('../supabase/migrations/20261121052041_journal_road_sections.sql'));
    await db.exec(file('../supabase/migrations/20261121052043_journal_road_split_preview.sql'));
    await db.exec(file('../supabase/migrations/20261121052044_scoped_finance_workspace.sql'));
    await db.exec(file('../supabase/migrations/20261121052046_planned_road_tariffs.sql'));
    await db.exec(file('../supabase/migrations/20261121123433_preserve_request_remainder_work_details.sql'));
    await db.exec(file('../supabase/migrations/20261122154729_workflow_gps_no_work.sql'));
    await db.exec(file('../supabase/migrations/20261123145742_gps_road_cut_drafts.sql'));
    await db.exec(file('../supabase/migrations/20261123152046_gps_supplement_accounting.sql'));
    await db.exec(file('../supabase/migrations/20261123223413_request_trip_numbers.sql'));
    await db.exec(file('../supabase/migrations/20261126080418_request_parts_from_catalog.sql'));
    await db.exec(file('../supabase/migrations/20261128095339_order_work_sessions.sql'));
    await db.exec(file('../supabase/migrations/20261203133034_gps_settlement_and_work_review.sql'));

    const auditSql = file('../supabase/migrations/20261201120000_audit_hardening_and_performance.sql');
    const paStart = auditSql.indexOf('-- 6.5d planner_apply');
    const paEnd = auditSql.indexOf('end $$;', paStart) + 'end $$;'.length;
    await db.exec(`do $$ begin\n${auditSql.slice(paStart, paEnd)}\n`);

    await db.exec(`
      do $$
      declare def text := pg_get_functiondef('public.trip_plan_save(uuid,integer,jsonb,uuid[],text,jsonb)'::regprocedure);
      begin
        def := replace(def, 'auth.uid() is null or coalesce(public.user_role(),'''') not in (''admin'',''logist'')',
          'auth.uid() is null or (p_trip is null and public.user_role() not in (''admin'',''logist'')) or (p_trip is not null and not dlight_private.responsibility_manager(''trip'',p_trip))');
        execute def;
      end $$;
    `);

    // Seed profiles, clients, equipment, stock, multi-point task, billable=false work, unlinked material, material-only task
    await q(
      "insert into profiles(id,full_name,role,active) values($1,'Админ','admin',true),($2,'Анна Смирнова','engineer',true),($3,'Иван Коваленко','engineer',true),($4,'Олег Мастер','engineer',true)",
      [id(1), id(2), id(3), id(4)]
    );
    await q("insert into vehicles(id,name,plate) values($1,'Gazel','AA1234BB')", [id(70)]);
    await q("insert into clients(id,name,lat,lng,default_profile) values($1,'Агро Схід',50,30,'client'),($2,'Колос Південь',51,31,null)", [id(20), id(21)]);
    await q("insert into equipment(id,warranty_until) values($1,'2027-06-01'),($2,null)", [id(80), id(85)]);
    await q("insert into work_catalog(id,name,norm_hours,is_maintenance,warranty_eligible) values($1,'ТО-1',2,true,false),($2,'Тест',3,false,true)", [id(81), id(82)]);
    await q("insert into stock_catalog(id,name,sku,unit,price,cost,active) values($1,'Кольцо уплотнительное','RING-01','шт',1200,780,true),($2,'Фильтр гидравлический','FILT-02','шт',800,520,true)", [id(90), id(91)]);
    await q(
      "insert into jobs(id,client_id,equipment_id,status,assigned_engineer,engineer_ids,scheduled_date) values($1,$2,$3,'open',$4,$5,'2026-12-01'),($6,$7,$8,'open',$4,$5,'2026-12-02'),($9,$2,$3,'open',$4,$5,'2026-12-03')",
      [id(10), id(20), id(80), id(2), [id(2), id(3)], id(11), id(21), id(85), id(12)]
    );

    // Multi-point order id(30) spanning jobs id(10) (client 20) and id(11) (client 21), plus trip + stay on job id(11)
    await q(
      "insert into service_orders(id,title,job_id,status,work_mode,date_from,date_to,engineer_ids,lead_engineer,owner_id,curator_id) values($1,'Многоточечное задание',$2,'assigned','onsite','2026-12-05','2026-12-06',$3,$4,$5,$5),($6,'Только материалы',$7,'draft','depot','2026-12-07','2026-12-07',$8,$4,$5,$5)",
      [id(30), id(10), [id(2), id(3)], id(2), id(1), id(31), id(12), [id(2)]]
    );
    await q('insert into service_order_jobs(order_id,job_id) values($1,$2),($1,$3),($4,$5)', [id(30), id(10), id(11), id(31), id(12)]);
    await q(
      "insert into trips(id,date_from,date_to,status,vehicle_id,lead_engineer,engineer_ids,econ_snapshot) values($1,'2026-12-05','2026-12-06','planned',$2,$3,$4,'{\"km\":100,\"drive_h\":1,\"work_h\":5,\"legs\":[]}'::jsonb)",
      [id(50), id(70), id(2), [id(2), id(3)]]
    );
    await q('insert into trip_service_orders(trip_id,order_id,ordinal) values($1,$2,0)', [id(50), id(30)]);
    await db.exec('alter table public.trip_stays disable trigger trip_stays_task_link');
    await q("insert into trip_stays(id,trip_id,job_id,service_order_id,stay_from,stay_to,minutes_raw,status,crew_ids,crew_source) values($1,$2,$3,$4,'2026-12-05T08:00:00Z','2026-12-05T09:00:00Z',60,'detected',$5,'snapshot')", [
      id(60), id(50), id(11), id(30), [id(2)]
    ]);
    await db.exec('alter table public.trip_stays enable trigger trip_stays_task_link');

    // Legacy service_order_items:
    // - id(40): client 20, work_catalog id(81), billable=true (has Stage 3 payment_terms override later)
    // - id(41): client 21, billable=false (warranty work, moves to split task)
    // - id(42): client 20, unlinked material (parent_work_id null -> attaches to first work)
    // - id(43): order id(31), material-only task
    await q(
      "insert into service_order_items(id,order_id,job_id,title,unit,planned_qty,done_qty,kind,work_catalog_id,stock_catalog_id,unit_price_snapshot,unit_cost_snapshot,billable,billable_reason) values($1,$2,$3,'ТО-1','ч',2,0,'work',$4,null,null,null,true,''),($5,$2,$6,'Тест узла','ч',3,0,'work',$7,null,null,null,false,'Гарантийный случай'),($8,$2,$3,'Кольцо','шт',2,0,'material',null,$9,1200,780,true,''),($10,$11,$12,'Фильтр','шт',1,0,'material',null,$13,800,520,true,'')",
      [id(40), id(30), id(10), id(81), id(41), id(11), id(82), id(42), id(90), id(43), id(31), id(12), id(91)]
    );

    await q(
      `update public.settings set costs = '{"km":18,"hour":350,"day":360,"night":900}'::jsonb, tariff_profiles = $1::jsonb where id = true`,
      [JSON.stringify([
        { id: 'client', name: 'Клиент', def_paid: true, def_warranty: false, work_paid: { rate: 550 }, work_warr: { rate: 400 }, work_depot: { rate: 500 }, road: { km_rate: 23, day_rate: 470, night_rate: 1150 } },
        { id: 'warranty-dept', name: 'Гарантийный отдел', def_paid: false, def_warranty: true, work_paid: { rate: 400 }, work_warr: { rate: 400 }, work_depot: { rate: 400 }, road: { km_rate: 16, day_rate: 360, night_rate: 900 } }
      ])]
    );

    await db.exec('create schema finance_backup_20261204; create table finance_backup_20261204.dlight_private__payment_terms(scope text not null, owner_id uuid not null, subject text not null, terms jsonb not null);');
    await db.exec(file('../supabase/migrations/20261207100000_fin_stage2_m1_route_plan.sql'));
    await db.exec(file('../supabase/migrations/20261207100100_fin_stage2_m2_cut_legacy.sql'));
    await db.exec(file('../supabase/migrations/20261207110000_fin_stage3_remove_logist.sql'));
    await db.exec(file('../supabase/migrations/20261207110100_fin_stage3_schema_and_catalogs.sql'));

    // Set a Stage 3 work-level payment term on id(40) before running Stage 4 so we verify preservation
    await as(1);
    await q("select public.fin_terms_set('s3-work-term', 'work', $1, 0, false, null, 777, 'Сохранено на этапе 3')", [id(40)]);
    await db.exec('reset role');

    // Apply Stage 4 migration
    await db.exec(file('../supabase/migrations/20261207120000_fin_stage4_task_estimate.sql'));
  }, 60000);

  afterAll(async () => {
    await db?.close();
  });

  it('drops public.service_order_items and public.work_catalog, enables RLS on fin.task_* and migrates multi-point + legacy data', async () => {
    await db.exec('reset role');
    const dropped = await q("select to_regclass('public.service_order_items') as items, to_regclass('public.work_catalog') as cat");
    expect(dropped[0].items).toBeNull();
    expect(dropped[0].cat).toBeNull();

    // RLS enabled and direct access denied to authenticated
    await as(1);
    await fails('select * from fin.task_works');
    await fails('select * from fin.task_work_crew');
    await fails('select * from fin.task_materials');
    await db.exec('reset role');

    // Multi-point order id(30) split into 2 single-point orders
    const splitOrders = await q("select * from public.service_orders where id=$1 or legacy_snapshot->>'split_from_order_id'=$2 order by id", [id(30), id(30)]);
    expect(splitOrders).toHaveLength(2);
    const splitChild = splitOrders.find(o => o.id !== id(30));
    expect(splitChild.job_id).toBe(id(11));

    // Stay migrated to splitChild and trip linked
    const stay = (await q('select service_order_id from public.trip_stays where id=$1', [id(60)]))[0];
    expect(stay.service_order_id).toBe(splitChild.id);
    const tripLinks = await q('select order_id from public.trip_service_orders where trip_id=$1', [id(50)]);
    expect(tripLinks.map(r => r.order_id).sort()).toEqual([id(30), splitChild.id].sort());

    // Preserved work id(40) kept its Stage 3 payment_terms override (special_rate=777)
    const pt40 = (await q("select special_rate from fin.payment_terms where scope_kind='work' and scope_id=$1", [id(40)]))[0];
    expect(Number(pt40.special_rate)).toBe(777);

    // billable=false migrated work id(41) got warranty=true payment term in fin.payment_terms and lives in splitChild
    const w41 = (await q('select task_id from fin.task_works where id=$1', [id(41)]))[0];
    expect(w41.task_id).toBe(splitChild.id);
    const pt41 = (await q("select warranty, reason from fin.payment_terms where scope_kind='work' and scope_id=$1", [id(41)]))[0];
    expect(pt41.warranty).toBe(true);
    expect(pt41.reason).toBe('Гарантийный случай');

    // Unlinked material id(42) attached to first work (id(40)) + review flag
    const m42 = (await q('select work_id from fin.task_materials where id=$1', [id(42)]))[0];
    expect(m42.work_id).toBe(id(40));

    // Material-only task id(31) received draft work + review flag
    const works31 = await q('select id from fin.task_works where task_id=$1', [id(31)]);
    expect(works31).toHaveLength(1);
    const m43 = (await q('select work_id from fin.task_materials where id=$1', [id(43)]))[0];
    expect(m43.work_id).toBe(works31[0].id);

    const flags = await q("select entity_id, reason from fin.review_flags where resolved_at is null");
    expect(flags.filter(f => f.entity_id === id(30)).length).toBeGreaterThanOrEqual(2);
    expect(flags.filter(f => f.entity_id === splitChild.id).length).toBeGreaterThanOrEqual(1);
    expect(flags.filter(f => f.entity_id === id(31)).length).toBeGreaterThanOrEqual(1);
  });

  it('matches golden crew_vs_regulation, raise_norm/reset_norm, and chain_example', async () => {
    await db.exec('begin');
    inTx = true;
    try {
      await as(1);
      // Create job and task with 3 participants
      const taskId = (await q("select public.service_order_save(null, null, $1::jsonb, $2::uuid[], '[]'::jsonb) as id", [
        JSON.stringify({ title: 'Регламент-тест', work_mode: 'onsite', date_from: '2026-11-20', date_to: '2026-11-20', lead_engineer: id(2), engineer_ids: [id(2), id(3), id(4)], instructions: '' }),
        [id(10)]
      ]))[0].id;

      // Add manual work labor=12, regulation=2
      const wRes = (await q("select public.fin_work_save('cat-reg-1', $1, null, 0, $2::jsonb) as r", [
        taskId,
        JSON.stringify({ title: 'Замена уплотнения', labor_hours: 12, crew_size: 2 })
      ]))[0].r;
      const wId = wRes.work_id;

      // Check all 3 cases from golden.catalog.crew_vs_regulation
      const teamSets = [
        [id(2), id(3)],
        [id(2), id(3), id(4)],
        [id(2)]
      ];
      for (let i = 0; i < golden.catalog.crew_vs_regulation.length; i++) {
        const expected = golden.catalog.crew_vs_regulation[i];
        const curView = (await q('select public.fin_task_view($1) as v', [taskId]))[0].v;
        const curRev = curView.works.find(w => w.id === wId).revision;
        const crewRes = (await q('select public.fin_work_crew_set($1, $2, $3, $4::uuid[]) as r', [`crew-reg-0${i}`, wId, curRev, teamSets[i]]))[0].r;
        const w = crewRes.view.works.find(x => x.id === wId);
        expect(Number(w.norm_hours)).toBe(expected.norm_hours);
        expect(Number(w.plan_man_hours)).toBe(expected.plan_man_hours);
        expect(w.flag_understaffed).toBe(expected.flag_understaffed);
        if (expected.raise_norm_to != null) {
          expect(Number(w.raise_norm_to)).toBe(expected.raise_norm_to);
          // Raise norm to 12 and verify understaffed cleared
          const raised = (await q("select public.fin_work_raise_norm('raise-norm-1', $1, $2) as r", [wId, w.revision]))[0].r;
          const wr = raised.view.works.find(x => x.id === wId);
          expect(Number(wr.norm_hours)).toBe(expected.raise_norm_to);
          expect(wr.norm_raised).toBe(true);
          expect(wr.flag_understaffed).toBe(false);
          // Reset norm back to 6
          const reset = (await q("select public.fin_work_save('reset-norm-1', $1, $2, $3, '{\"reset_norm\":true}'::jsonb) as r", [taskId, wId, wr.revision]))[0].r;
          const w0 = reset.view.works.find(x => x.id === wId);
          expect(Number(w0.norm_hours)).toBe(expected.norm_hours);
          expect(w0.norm_raised).toBe(false);
        }
      }

      // Test chain_example: work1 [2,3]=3h, work2 [2,3]=3h, work3 [4]=4h -> max person = 6h
      const taskChain = (await q("select public.service_order_save(null, null, $1::jsonb, $2::uuid[], '[]'::jsonb) as id", [
        JSON.stringify({ title: 'Цепочка', work_mode: 'onsite', date_from: '2026-11-21', date_to: '2026-11-21', lead_engineer: id(2), engineer_ids: [id(2), id(3), id(4)], instructions: '' }),
        [id(10)]
      ]))[0].id;
      const cw1 = (await q("select public.fin_work_save('chain-w1', $1, null, 0, '{\"title\":\"W1\",\"labor_hours\":6,\"crew_size\":2}'::jsonb) as r", [taskChain]))[0].r.work_id;
      const cw2 = (await q("select public.fin_work_save('chain-w2', $1, null, 0, '{\"title\":\"W2\",\"labor_hours\":6,\"crew_size\":2}'::jsonb) as r", [taskChain]))[0].r.work_id;
      const cw3 = (await q("select public.fin_work_save('chain-w3', $1, null, 0, '{\"title\":\"W3\",\"labor_hours\":4,\"crew_size\":1}'::jsonb) as r", [taskChain]))[0].r.work_id;
      await q("select public.fin_work_crew_set('chain-c1', $1, 1, $2::uuid[])", [cw1, [id(2), id(3)]]);
      await q("select public.fin_work_crew_set('chain-c2', $1, 1, $2::uuid[])", [cw2, [id(2), id(3)]]);
      await q("select public.fin_work_crew_set('chain-c3', $1, 1, $2::uuid[])", [cw3, [id(4)]]);

      const chainView = (await q('select public.fin_task_view($1) as v', [taskChain]))[0].v;
      expect(Number(chainView.chain.hours)).toBe(golden.catalog.chain_example.duration);
    } finally {
      inTx = false;
      await db.exec('rollback');
    }
  });

  it('matches golden demo_v17 task_202_estimate exact numbers, resolve_circle_terms, and materials_at_cost', async () => {
    await db.exec('begin');
    inTx = true;
    try {
      await as(1);
      // Add catalog items seal (12/2) and test (3/1, warranty_eligible=true)
      const sealCat = (await q("select public.fin_catalog_save('cat-seal', null, 0, '{\"name\":\"Замена уплотнения\",\"labor_hours\":12,\"crew_size\":2,\"warranty_eligible\":false}'::jsonb) as r"))[0].r.item;
      const testCat = (await q("select public.fin_catalog_save('cat-test', null, 0, '{\"name\":\"Испытание под давлением\",\"labor_hours\":3,\"crew_size\":1,\"warranty_eligible\":true}'::jsonb) as r"))[0].r.item;

      // Seed Task #202 with crew Анна Смирнова (id 2) & Иван Коваленко (id 3)
      const task202 = (await q("select public.service_order_save(null, null, $1::jsonb, $2::uuid[], '[]'::jsonb) as id", [
        JSON.stringify({ title: 'Задача 202', work_mode: 'onsite', date_from: '2026-11-16', date_to: '2026-11-16', lead_engineer: id(2), engineer_ids: [id(2), id(3)], instructions: '' }),
        [id(10)]
      ]))[0].id;

      const wSealId = (await q('select public.fin_work_save($1, $2, null, 0, $3::jsonb) as r', ['t202-seal', task202, JSON.stringify({ catalog_id: sealCat.id })]))[0].r.work_id;
      const wTestId = (await q('select public.fin_work_save($1, $2, null, 0, $3::jsonb) as r', ['t202-test', task202, JSON.stringify({ catalog_id: testCat.id })]))[0].r.work_id;

      // test assigned only to Иван Коваленко (id 3) and marked warranty=true
      await q("select public.fin_work_crew_set('t202-crew', $1, 1, $2::uuid[])", [wTestId, [id(3)]]);
      await q("select public.fin_terms_set('t202-warr', 'work', $1, 0, true, null, null, 'Гарантия по каталогу')", [wTestId]);

      // Materials under seal: Кольцо (2 × 1200 / 780) + Фильтр (1 × 800 / 520)
      await q('select public.fin_material_save($1, $2, $3, null, 0, $4::jsonb)', ['t202-mat-1', task202, wSealId, JSON.stringify({ stock_id: id(90), qty_plan: 2 })]);
      await q('select public.fin_material_save($1, $2, $3, null, 0, $4::jsonb)', ['t202-mat-2', task202, wSealId, JSON.stringify({ stock_id: id(91), qty_plan: 1 })]);

      const view = (await q('select public.fin_task_view($1) as v', [task202]))[0].v;
      const g202 = golden.demo_v17.task_202_estimate;

      const vSeal = view.works.find(w => w.id === wSealId);
      const vTest = view.works.find(w => w.id === wTestId);
      expect(Number(vSeal.norm_hours)).toBe(g202.works[0].norm_hours);
      expect(Number(vSeal.plan_man_hours)).toBe(g202.works[0].plan_man_hours);
      expect(Number(vSeal.effective_work_rate)).toBe(g202.works[0].rate);
      expect(Number(vSeal.plan_revenue)).toBe(g202.works[0].plan_revenue);
      expect(Number(vSeal.plan_cost)).toBe(g202.works[0].plan_cost);

      expect(Number(vTest.norm_hours)).toBe(g202.works[1].norm_hours);
      expect(Number(vTest.plan_man_hours)).toBe(g202.works[1].plan_man_hours);
      expect(Number(vTest.effective_work_rate)).toBe(g202.works[1].rate);
      expect(Number(vTest.plan_revenue)).toBe(g202.works[1].plan_revenue);
      expect(Number(vTest.plan_cost)).toBe(g202.works[1].plan_cost);

      expect(Number(view.chain.hours)).toBe(g202.chain.hours);
      expect(view.chain.person_name).toBe(g202.chain.person);

      expect(Number(view.totals.plan_work_revenue)).toBe(6600 + 1200);
      expect(Number(view.totals.plan_work_cost)).toBe(4200 + 1050);
      expect(Number(view.totals.materials_plan_sale)).toBe(g202.materials_total.sale);
      expect(Number(view.totals.materials_plan_cost)).toBe(g202.materials_total.cost);

      // fin.resolve_circle_terms selects warranty-dept when any work has warranty=true
      await db.exec('reset role');
      const circleTerms = (await q('select fin.resolve_circle_terms($1, $2::uuid[]) as t', [task202, [wSealId, wTestId]]))[0].t;
      expect(circleTerms.warranty).toBe(true);
      expect(circleTerms.payer_name).toBe('Гарантийный отдел');

      // Test materials_at_cost tariff profile: sale unit price switches to unit_cost
      await as(1);
      const atCostProfile = (await q("select public.fin_tariff_save('atcost-tp', null, 0, $1::jsonb) as r", [
        JSON.stringify({ name: 'По себестоимости', work_rate_paid: 500, work_rate_warranty: 0, work_rate_depot: 450, km_rate: 15, day_rate: 300, night_rate: 800, materials_at_cost: true, active: true })
      ]))[0].r.item;
      await q('select public.fin_terms_set($1, $2, $3, 0, false, $4, null, $5)', ['m-atcost', 'work', wSealId, atCostProfile.id, 'По себестоимости']);
      const viewAtCost = (await q('select public.fin_task_view($1) as v', [task202]))[0].v;
      const mRing = viewAtCost.works.find(w => w.id === wSealId).materials.find(m => m.stock_id === id(90));
      expect(Number(mRing.sale_price)).toBe(1200);
      expect(Number(mRing.effective_unit_sale)).toBe(780);
      expect(Number(mRing.plan_sale)).toBe(1560);
    } finally {
      inTx = false;
      await db.exec('rollback');
    }
  });

  it('enforces revision conflicts, idempotency, participant sync trigger, has_fact lock, engineer masking, planner & equipment RPCs', async () => {
    await db.exec('begin');
    inTx = true;
    try {
      await as(1);
      const taskId = (await q("select public.service_order_save(null, null, $1::jsonb, $2::uuid[], '[]'::jsonb) as id", [
        JSON.stringify({ title: 'Проверки', work_mode: 'onsite', date_from: '2026-12-10', date_to: '2026-12-10', lead_engineer: id(2), engineer_ids: [id(2), id(3)], instructions: '' }),
        [id(10)]
      ]))[0].id;

      // Add work idempotently
      const r1 = (await q("select public.fin_work_save('idem-op-1', $1, null, 0, '{\"title\":\"Монтаж\",\"labor_hours\":10,\"crew_size\":2}'::jsonb) as r", [taskId]))[0].r;
      const r2 = (await q("select public.fin_work_save('idem-op-1', $1, null, 0, '{\"title\":\"Монтаж\",\"labor_hours\":10,\"crew_size\":2}'::jsonb) as r", [taskId]))[0].r;
      expect(r2.work_id).toBe(r1.work_id);

      // Non-participant rejected in crew_set
      await fails('select public.fin_work_crew_set($1, $2, 1, $3::uuid[])', ['bad-crew', r1.work_id, [id(4)]]);
      // Stale revision rejected with 40001
      const revErr = await fails('select public.fin_work_crew_set($1, $2, 99, $3::uuid[])', ['stale-rev', r1.work_id, [id(2)]]);
      expect(String(revErr.code || revErr)).toContain('40001');

      // Reduce crew to [id(2)] and raise norm -> then drop id(2) from task crew via service_order_organization_save to verify trigger resets norm_raised
      await q("select public.fin_work_crew_set('crew-one-p', $1, 1, $2::uuid[])", [r1.work_id, [id(2)]]);
      await q("select public.fin_work_raise_norm('norm-up-1', $1, 2)", [r1.work_id]);
      const orgRev = (await q('select revision from public.service_orders where id=$1', [taskId]))[0].revision;
      await q("select public.service_order_organization_save($1, $2, '2026-12-10', '2026-12-10', $3::uuid[], $4, 'Смена состава')", [
        taskId, orgRev, [id(3)], id(3)
      ]);
      await db.exec('reset role');
      const trigWork = (await q('select norm_hours, norm_raised from fin.task_works where id=$1', [r1.work_id]))[0];
      expect(trigWork.norm_raised).toBe(false);
      expect(Number(trigWork.norm_hours)).toBe(5);
      const trigCrew = await q('select profile_id from fin.task_work_crew where work_id=$1', [r1.work_id]);
      expect(trigCrew).toHaveLength(0);

      // Engineer RBAC & money masking
      await as(3);
      const engView = (await q('select public.fin_task_view($1) as v', [taskId]))[0].v;
      expect(engView.hide_money).toBe(true);
      expect(engView.editable).toBe(false);
      expect(engView.totals.plan_work_revenue).toBeNull();
      expect(engView.works[0].effective_work_rate).toBeNull();
      const engSum = (await q('select public.fin_task_summaries($1::uuid[]) as s', [[taskId]]))[0].s;
      expect(engSum.items[taskId].works_count).toBe(1);
      await fails("select public.fin_work_save('eng-block', $1, null, 0, '{\"title\":\"X\",\"labor_hours\":2,\"crew_size\":1}'::jsonb)", [taskId]);

      // has_fact lock: mark work as done directly as postgres and confirm crew_set / remove / participant drop all fail
      await db.exec('reset role');
      await q("update fin.task_works set status = 'done'::fin.work_status where id = $1", [r1.work_id]);
      await q('insert into fin.task_work_crew(work_id, profile_id) values($1, $2)', [r1.work_id, id(3)]);
      await as(1);
      await fails('select public.fin_work_crew_set($1, $2, 3, $3::uuid[])', ['fact-crew-lock', r1.work_id, [id(3)]]);
      await fails('select public.fin_work_remove($1, $2, 3)', ['fact-rem-lock', r1.work_id]);
      const orgRev2 = (await q('select revision from public.service_orders where id=$1', [taskId]))[0].revision;
      await fails("select public.service_order_organization_save($1, $2, '2026-12-10', '2026-12-10', $3::uuid[], $4, 'Попытка убрать')", [
        taskId, orgRev2, [id(4)], id(4)
      ]);

      // Equipment warranty & planner_snapshot sanity
      const sug = (await q("select public.suggest_warranty($1, $2, '2026-12-10') as s", [id(80), id(82)]))[0].s;
      expect(sug.billable).toBe(false);
      expect(sug.reasons.length).toBeGreaterThanOrEqual(1);
      const snap = (await q("select public.planner_snapshot('2026-12-01', '2026-12-31') as p"))[0].p;
      expect(Array.isArray(snap.groups)).toBe(true);
    } finally {
      inTx = false;
      await db.exec('rollback');
    }
  });
});
