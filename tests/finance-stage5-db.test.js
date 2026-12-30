import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import {
  coordinatePairKey,
  parseCliOptions,
  parseOrsGeojsonSummary,
} from '../scripts/backfill-stage5-circles-ors.mjs';

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const file = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('Stage 5 SQL migration (fin trip plans, circles, layout, shares, replan, ORS backfill)', () => {
  let db;
  const q = async (sql, args = []) => (await db.query(sql, args)).rows;

  const as = async (n) => {
    await db.exec('reset role');
    await q("select set_config('test.uid', $1, false)", [n ? id(n) : '']);
    await db.exec('set role authenticated');
  };

  const asRole = async (roleName, uidNum = null) => {
    await db.exec('reset role');
    await q("select set_config('test.uid', $1, false)", [uidNum ? id(uidNum) : '']);
    await db.exec(`set role ${roleName}`);
  };

  const fails = async (sql, args = []) => {
    let err = null;
    try {
      await q(sql, args);
    } catch (e) {
      err = e;
    }
    expect(err, `Expected SQL statement to fail: ${sql}`).toBeTruthy();
    return err;
  };

  const op = (name) => `op-${name}-${Math.random().toString(16).slice(2, 10)}`;

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(file('./fixtures/trip-workbench-base.sql'));
    await db.exec(`
      create role service_role;
      grant usage on schema public, auth to service_role;
      create function auth.role() returns text language sql stable as $$
        select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), current_user)
      $$;
      create schema dlight_private;
      create type public.user_role as enum ('admin', 'logist', 'engineer');
      alter table public.profiles add column full_name text;
      alter table public.profiles alter column role type public.user_role using role::public.user_role;
      create or replace function public.user_role() returns text
      language sql stable security definer set search_path = public as $$
        select role::text from profiles where id = auth.uid() and active
      $$;
      alter table public.profiles enable row level security;
      grant select, update on public.profiles to authenticated;
      create policy profiles_admin_all on public.profiles for all to authenticated
        using (public.user_role() = 'admin') with check (public.user_role() = 'admin');
      create policy profiles_mgr_read on public.profiles for select to authenticated
        using (public.user_role() in ('admin', 'logist'));

      create function public.is_staff() returns boolean
      language sql stable security definer set search_path = public as $$
        select public.user_role() is not null
      $$;
      create function public.is_owner_or_mgr(p_owner uuid) returns boolean
      language sql stable as $$
        select public.user_role() in ('admin', 'logist') or p_owner = auth.uid()
      $$;
      alter function job_point(uuid) set search_path = public;

      alter table clients
        add column default_profile text,
        add column phone text,
        add column contact_person text,
        add column is_base boolean default false,
        add column deleted_at timestamptz;
      alter table jobs
        add column status public.job_status not null default 'open',
        add column owner_id uuid,
        add column curator_id uuid,
        add column created_at timestamptz not null default now();
      alter table trips
        add column owner_id uuid,
        add column curator_id uuid,
        add column day_plan jsonb,
        add column mileage_logged numeric default 0;
      alter table settings
        add column repair_warranty_days integer default 90,
        add column tariffs jsonb default '{}',
        add column costs jsonb default '{"km":18,"hour":350,"day":360,"night":900}',
        add column tariff_profiles jsonb default '[]',
        add column currency text default 'грн',
        add column company_timezone text default 'Europe/Kyiv',
        add column day_start numeric default 7,
        add column day_end numeric default 16,
        add column tolerance_h numeric default 1;

      create table public.vehicles(id uuid primary key default gen_random_uuid(), name text, plate text, odometer numeric default 0);
      create table public.equipment(id uuid primary key default gen_random_uuid(), last_visit date, last_service date);
      create table public.repair_warranties(id uuid primary key default gen_random_uuid(), equipment_id uuid, origin_job_id uuid, covers text, until date);
      create table public.work_catalog(
        id uuid primary key default gen_random_uuid(),
        name text,
        norm_hours numeric,
        is_maintenance boolean default false,
        warranty_eligible boolean default false,
        applicable_kinds text[],
        model_ids uuid[] default '{}',
        materials jsonb default '[]',
        procedure text default '',
        manuals jsonb default '[]'
      );

      create table public.job_works(
        id uuid primary key default gen_random_uuid(),
        job_id uuid,
        work_id uuid,
        hours numeric,
        materials jsonb,
        billable boolean,
        billable_reason text,
        revenue numeric,
        created_at timestamptz default now(),
        title text,
        revenue_override numeric,
        tariff_profile text,
        approved_at timestamptz,
        approved_by uuid
      );
      create table public.job_parts(
        id uuid primary key default gen_random_uuid(),
        job_id uuid,
        name text,
        sku text,
        unit text,
        qty numeric,
        price numeric,
        cost numeric,
        billable boolean default true,
        approved_at timestamptz,
        approved_by uuid,
        created_at timestamptz default now(),
        created_by uuid
      );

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

      create or replace function public.trg_trip_odometer() returns trigger
      language plpgsql security definer set search_path to 'public', 'pg_temp' as $$
      declare km numeric; delta numeric;
      begin
        if new.status is distinct from 'done' or old.status is not distinct from 'done' or new.vehicle_id is null then return new; end if;
        km := round(coalesce(new.fact_km, nullif(new.econ_snapshot->>'km', '')::numeric, 0));
        delta := km - coalesce(new.mileage_logged, 0);
        if delta > 0 then
          update vehicles set odometer = coalesce(odometer, 0) + delta where id = new.vehicle_id;
          new.mileage_logged := km;
        end if;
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
      create view public.job_totals as select j.id, coalesce(sum(w.revenue), 0) as total from public.jobs j left join public.job_works w on w.job_id = j.id group by j.id;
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
      alter table public.service_orders
        add column if not exists owner_id uuid references public.profiles(id) on delete set null,
        add column if not exists curator_id uuid references public.profiles(id) on delete set null;
      create table if not exists public.entity_status_interventions(
        id bigint generated always as identity primary key,
        entity_kind text, entity_id uuid, actor_id uuid, reason text, previous_status text, next_status text, created_at timestamptz default now()
      );
      create table if not exists public.entity_push_events(
        id bigint generated always as identity primary key,
        entity_kind text, entity_id uuid, recipient_id uuid, title text, body text, created_at timestamptz default now()
      );
      create table if not exists public.staff_day(engineer uuid, date date, start_h numeric, end_h numeric, tol_h numeric);
    `);

    const respSql = file('../supabase/migrations/20261004180339_entity_responsibility.sql');
    for (const fn of ['responsibility_access', 'responsibility_manager', 'order_access', 'record_status_intervention', 'responsibility_assign']) {
      const pos = respSql.indexOf(`function dlight_private.${fn}(`) >= 0
        ? respSql.indexOf(`function dlight_private.${fn}(`)
        : respSql.indexOf(`function public.${fn}(`);
      if (pos < 0) continue;
      const start = respSql.lastIndexOf('create ', pos);
      await db.exec(respSql.slice(start, respSql.indexOf('$$;', pos) + 3));
    }
    await db.exec(`create function public.entity_finance_config(p_kind text, p_id uuid) returns jsonb language sql as $$ select '{}'::jsonb $$;`);
    await db.exec(file('../supabase/migrations/20261004195344_independent_request_task_stages.sql'));
    await db.exec(file('../supabase/migrations/20261006061627_legacy_personal_schedule_read.sql'));
    await db.exec(file('../supabase/migrations/20261022110733_manager_task_organization.sql'));

    await db.exec(`
      alter table vehicles add column wialon_id text, add column cost_per_km numeric;
      alter table settings
        add column track_max_kmh numeric default 300,
        add column track_min_seconds integer default 60,
        add column depot_radius_m integer default 1000,
        add column depot_exit_margin_m integer default 100,
        add column depot_outside_minutes integer default 10;
      alter table trips add column fact_km_source text;
      alter table vehicle_positions alter column id add generated by default as identity;
      alter table vehicle_positions
        add column vehicle_id uuid,
        add column speed numeric,
        add column status text,
        add column moving boolean,
        add column mileage numeric;
      create unique index positions_vehicle_ts on vehicle_positions(vehicle_id, ts);
      create table public.vehicle_state(
        vehicle_id uuid primary key, ts timestamptz, lat float8, lng float8, speed numeric, status text, moving boolean, mileage numeric,
        trip_id uuid, lost_since timestamptz, updated_at timestamptz, current_depot_id uuid, depot_state text default 'unknown',
        depot_inside_since timestamptz, depot_outside_since timestamptz, depot_distance_km numeric, depot_state_updated_at timestamptz
      );
      create table public.vehicle_depot_events(
        id bigint generated by default as identity, vehicle_id uuid, depot_id uuid, kind text,
        position_ts timestamptz, lat float8, lng float8, distance_km numeric, trip_id uuid
      );
      create table public.trip_tracking_sessions(
        id uuid primary key default gen_random_uuid(),
        trip_id uuid not null unique references public.trips(id) on delete cascade,
        vehicle_id uuid not null references public.vehicles(id) on delete cascade,
        depot_id uuid, state text not null default 'armed',
        planned_start_at timestamptz not null, capture_from timestamptz not null,
        actual_started_at timestamptz, start_source text, finish_candidate_at timestamptz,
        created_at timestamptz not null default now(), updated_at timestamptz not null default now()
      );
      create table public.trip_tracking_points(
        session_id uuid not null references public.trip_tracking_sessions(id) on delete cascade,
        vehicle_id uuid not null, ts timestamptz not null, lat float8 not null, lng float8 not null,
        speed numeric default 0, status text, primary key(session_id, ts)
      );
      create function public.depot_distance_km(a_lat float8, a_lng float8, b_lat float8, b_lng float8)
      returns numeric language sql immutable as $$
        select (6371.0088 * 2 * asin(least(1, sqrt(
          power(sin(radians(b_lat - a_lat) / 2), 2)
          + cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(b_lng - a_lng) / 2), 2)
        ))))::numeric
      $$;
      create function public.trip_fact_km(uuid) returns numeric language sql as $$ select 0::numeric $$;
    `);

    await db.exec(file('../supabase/migrations/20261006101607_unassigned_tracking_journal.sql'));
    await db.exec(file('../supabase/migrations/20261008174209_unassigned_track_merge.sql'));
    await db.exec(`${file('../supabase/migrations/20261012135646_trip_track_presence_recovery.sql').split('CREATE OR REPLACE FUNCTION public.trip_detect_stays')[0]}\ncommit;`);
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

    // Seed baseline profiles, depot, sites, vehicles, settings & backup before Stage 2..4
    await q(
      "insert into profiles(id, full_name, role, active) values ($1,'Диспетчер','admin',true),($2,'Иваненко О.','engineer',true),($3,'Петренко В.','engineer',true),($4,'Сторонний','engineer',true)",
      [id(1), id(2), id(3), id(4)],
    );
    await q(
      "insert into vehicles(id, name, plate, cost_per_km) values ($1,'Ford Transit','AA1001KT',null),($2,'MAN TGE','AA2002KT',25.00)",
      [id(70), id(71)],
    );
    await q(
      "insert into clients(id, name, lat, lng, is_base, default_profile) values ($1,'База Длайт',50.4501,30.5234,true,null),($2,'Клиент Киев-Запад',50.4800,30.1200,false,'client'),($3,'Клиент Житомир',50.2547,28.6587,false,'client')",
      [id(20), id(21), id(22)],
    );
    await q('insert into equipment(id) values ($1)', [id(80)]);
    await q(
      "insert into work_catalog(id, name, norm_hours, is_maintenance, warranty_eligible) values ($1,'Диагностика',2,false,false),($2,'ТО-1',4,true,false)",
      [id(81), id(82)],
    );
    await q(
      `update public.settings set
        costs = '{"km":18,"hour":350,"day":360,"night":900}'::jsonb,
        tariff_profiles = $1::jsonb
      where id = true`,
      [JSON.stringify([
        {
          id: 'client',
          name: 'Клієнт',
          def_paid: true,
          def_warranty: false,
          work_paid: { rate: 1050 },
          work_warr: { rate: 400 },
          work_depot: { rate: 950 },
          road: { km_rate: 23, day_rate: 470, night_rate: 1150 },
        },
        {
          id: 'warranty-dept',
          name: 'Гарантийный отдел',
          def_paid: false,
          def_warranty: true,
          work_paid: { rate: 450 },
          work_warr: { rate: 0 },
          work_depot: { rate: 400 },
          road: { km_rate: 16, day_rate: 360, night_rate: 900 },
        },
      ])],
    );

    await db.exec(`
      create schema finance_backup_20261204;
      create table finance_backup_20261204.dlight_private__payment_terms(
        scope text not null, owner_id uuid not null, subject text not null, terms jsonb not null
      );
    `);

    // Seed pre-existing jobs, tasks, and historical trips BEFORE Stage 5 migration runs
    await q(
      "insert into jobs(id, client_id, equipment_id, status, assigned_engineer, engineer_ids, scheduled_date, owner_id, curator_id) values ($1,$2,$3,'in_progress',$4,$5,'2026-11-10',$6,$6),($7,$8,$3,'open',$4,$5,'2026-11-12',$6,$6)",
      [id(10), id(21), id(80), id(2), [id(2), id(3)], id(1), id(11), id(22)],
    );
    await q(
      "insert into service_orders(id, title, job_id, status, work_mode, date_from, date_to, lead_engineer, engineer_ids, owner_id, curator_id) values ($1,'Ист. задание 1',$2,'in_progress','onsite','2026-11-10','2026-11-10',$3,$4,$5,$5),($6,'Ист. задание 2',$7,'assigned','onsite','2026-11-12','2026-11-12',$3,$4,$5,$5)",
      [id(30), id(10), id(2), [id(2), id(3)], id(1), id(31), id(11)],
    );
    await q('insert into service_order_jobs(order_id, job_id) values ($1,$2),($3,$4)', [id(30), id(10), id(31), id(11)]);
    await q(
      "insert into service_order_items(id, order_id, job_id, title, unit, planned_qty, done_qty, kind, work_catalog_id, billable) values ($1,$2,$3,'Диагностика','ч',4,0,'work',$4,true),($5,$6,$7,'ТО-1','ч',2,0,'work',$8,true)",
      [id(40), id(30), id(10), id(81), id(41), id(31), id(11), id(82)],
    );

    // 3 historical trips BEFORE Stage 2->5: done (501), in_progress (502), planned (503)
    await q(
      `insert into trips(id, vehicle_id, vehicle_label, date_from, date_to, lead_engineer, engineer_ids, status, started_at, finished_at, econ_snapshot, owner_id, curator_id) values
       ($1, $4, 'Ford Transit', '2026-11-05', '2026-11-05', $5, $6, 'done', '2026-11-05T07:00:00Z', '2026-11-05T15:00:00Z', '{"km":88,"driveH":1.4,"legs":[]}'::jsonb, $7, $7),
       ($2, $4, 'Ford Transit', '2026-11-10', '2026-11-11', $5, $6, 'in_progress', '2026-11-10T07:00:00Z', null, null, $7, $7),
       ($3, $4, 'Ford Transit', '2026-11-12', '2026-11-12', $5, $6, 'planned', null, null, null, $7, $7)`,
      [id(501), id(502), id(503), id(70), id(2), [id(2), id(3)], id(1)],
    );
    await q(
      "insert into trip_service_orders(trip_id, order_id, ordinal, link_source) values ($1,$2,0,'dispatcher'),($3,$2,0,'dispatcher'),($3,$4,1,'dispatcher'),($5,$4,0,'dispatcher')",
      [id(501), id(30), id(502), id(31), id(503)],
    );

    // Apply Stage 2 -> Stage 3 -> Stage 4 -> Stage 5 sequentially
    await db.exec(file('../supabase/migrations/20261207100000_fin_stage2_m1_route_plan.sql'));
    await db.exec(file('../supabase/migrations/20261207100100_fin_stage2_m2_cut_legacy.sql'));
    await db.exec(file('../supabase/migrations/20261207110100_fin_stage3_schema_and_catalogs.sql'));
    await db.exec(file('../supabase/migrations/20261207120000_fin_stage4_task_estimate.sql'));
    await db.exec(file('../supabase/migrations/20261207130000_fin_stage5_trip_circles.sql'));
  }, 60000);

  afterAll(async () => {
    await db?.close();
  });

  it('1. backfills historical finished/running/planned trips, enforces RLS, and restricts service_role backfill RPCs', async () => {
    await db.exec('reset role');

    const plans = await q('select trip_id, state::text as state, route_km_snapshot from fin.trip_plans where trip_id = any($1) order by trip_id', [[id(501), id(502), id(503)]]);
    expect(plans.map((p) => [p.trip_id, p.state])).toEqual([
      [id(501), 'closed'],
      [id(502), 'running'],
      [id(503), 'draft'],
    ]);
    expect(Number(plans[0].route_km_snapshot)).toBe(88);

    const circles501 = await q('select state::text as state, route_source, route_km from fin.trip_circles where trip_id = $1', [id(501)]);
    expect(circles501).toHaveLength(1);
    expect(circles501[0].state).toBe('fixed');
    expect(circles501[0].route_source).toBe('router');
    expect(Number(circles501[0].route_km)).toBe(88);

    const circles502 = await q('select state::text as state, route_source, route_km from fin.trip_circles where trip_id = $1 order by ordinal', [id(502)]);
    expect(circles502).toHaveLength(2);
    expect(circles502.every((c) => c.state === 'fixed' && c.route_source === 'haversine' && Number(c.route_km) > 0)).toBe(true);

    const circles503 = await q('select state::text as state, route_source from fin.trip_circles where trip_id = $1', [id(503)]);
    expect(circles503).toHaveLength(1);
    expect(circles503[0].state).toBe('draft');
    expect(circles503[0].route_source).toBe('haversine');

    const hist = await q('select trip_id, kind::text as kind, reason from fin.plan_history where trip_id = any($1) order by trip_id', [[id(501), id(502), id(503)]]);
    expect(hist).toHaveLength(2);
    expect(hist.every((h) => h.kind === 'launch' && h.reason === 'Восстановлено при миграции')).toBe(true);

    // Direct fin access and service_role RPCs must be blocked for authenticated and anon
    await as(1);
    await fails('select * from fin.trip_plans');
    await fails('select * from fin.trip_circles');
    await fails('select * from fin.trip_circle_works');
    await fails('select * from fin.plan_history');
    await fails('select public.fin_stage5_circles_to_backfill(10, false, null)');
    await fails("select public.fin_stage5_circle_route_apply($1, 100, 1.5, 'ors')", [id(502)]);

    await asRole('anon');
    await fails('select * from fin.trip_circles');
    await fails('select public.fin_trip_view($1)', [id(501)]);
    await db.exec('reset role');
  });

  it('2. matches all 10 golden layout_cases and handles staff_day custom shifts and day-off fallback', async () => {
    await db.exec('reset role');

    // Note: verify golden fixture keys dynamically from finance-golden.json
    const golden = JSON.parse(readFileSync(new URL('./fixtures/finance-golden.json', import.meta.url), 'utf8'));
    const cases = golden.layout_cases.filter((tc) => Boolean(tc.work_date));
    expect(cases).toHaveLength(10);

    const byCase = new Map();
    for (const tc of cases) {
      const workDate = tc.work_date;
      const driveH = tc.drive_hours;
      const workH = tc.work_hours;
      const expected = tc.expected;
      const [{ layout }] = await q(
        'select fin.circle_layout($1::date, $2::numeric, $3::numeric) as layout',
        [workDate, driveH, workH],
      );
      expect(layout.days, `days mismatch for ${tc.case}`).toBe(expected.days);
      expect(layout.nights, `nights mismatch for ${tc.case}`).toBe(expected.nights);
      expect(layout.departure_iso, `dep mismatch for ${tc.case}`).toBe(expected.departure);
      expect(layout.return_iso, `ret mismatch for ${tc.case}`).toBe(expected.return);
      expect(Number(layout.duration_hours), `dur mismatch for ${tc.case}`).toBeCloseTo(
        Number(expected.duration_hours),
        3,
      );
      expect(Array.isArray(layout.pieces)).toBe(true);
      expect(layout.pieces.length).toBeGreaterThan(0);

      if (Array.isArray(expected.pieces)) {
        const formatHr = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
        const grouped = new Map();
        for (const p of layout.pieces) {
          if (!grouped.has(p.date)) grouped.set(p.date, { date: p.date });
          grouped.get(p.date)[p.kind] = [formatHr(Number(p.start_h)), formatHr(Number(p.end_h))];
        }
        expect([...grouped.values()]).toEqual(expected.pieces);
      }

      byCase.set(tc.case, layout);
    }

    const monoEntry = golden.layout_cases.find((tc) => Array.isArray(tc.compare));
    expect(monoEntry).toBeTruthy();
    const first = byCase.get(monoEntry.compare[0]);
    const second = byCase.get(monoEntry.compare[1]);
    expect(second.nights).toBeGreaterThanOrEqual(first.nights);

    // Monotonicity check: increasing work hours or drive hours never decreases duration_hours or days
    const series = [3, 7, 7.5, 8, 8.5, 9, 12, 17.5, 20];
    let prevDur = -1;
    let prevDays = 0;
    for (const wh of series) {
      const [{ l }] = await q("select fin.circle_layout('2026-11-16'::date, 1, $1::numeric) as l", [wh]);
      expect(Number(l.duration_hours)).toBeGreaterThanOrEqual(prevDur);
      expect(l.days).toBeGreaterThanOrEqual(prevDays);
      prevDur = Number(l.duration_hours);
      prevDays = l.days;
    }

    // staff_day: custom shift (8..18 = 10h) fits 1 + 9 + 1? Wait: 1 + 9 = 10 fits on one day when 8..18, return moves next day -> 2 days, 1 night (vs 3 days on 7..16)
    await q(
      "insert into public.staff_day(engineer, date, start_h, end_h) values ($1, '2026-12-10', 8, 18), ($1, '2026-12-11', null, 18), ($1, '2026-12-12', 0, 0) on conflict do nothing",
      [id(2)],
    );
    const [{ custom }] = await q(
      "select fin.circle_layout('2026-12-10'::date, 1::numeric, 9::numeric, $1::uuid[], $2::uuid) as custom",
      [[id(2)], id(2)],
    );
    expect(custom.days).toBe(2);
    expect(custom.nights).toBe(1);
    expect(custom.departure_iso).toBe('2026-12-10T08:00');
    expect(custom.return_iso).toBe('2026-12-11T08:00');

    // Day-off row (0, 0) on 2026-12-12 falls back to default bounds (7..16) instead of crashing or skipping calendar days
    const [{ dayoff }] = await q(
      "select fin.circle_layout('2026-12-12'::date, 1::numeric, 3::numeric, $1::uuid[], $2::uuid) as dayoff",
      [[id(2)], id(2)],
    );
    expect(dayoff.days).toBe(1);
    expect(dayoff.nights).toBe(0);
    expect(dayoff.departure_iso).toBe('2026-12-12T07:00');
    expect(dayoff.return_iso).toBe('2026-12-12T12:00');
  });

  it('3. computes exact demo_v17.trip_58 golden figures, splits, metadata, and fin_task_view.circles', async () => {
    await db.exec('reset role');
    const [{ client_tp: clientTpId, warr_tp: warrTpId }] = await q(`
      select
        (select id from fin.tariff_profiles where default_for_paid) as client_tp,
        (select id from fin.tariff_profiles where default_for_warranty) as warr_tp
    `);
    expect(clientTpId).toBeTruthy();
    expect(warrTpId).toBeTruthy();

    // Job for trip 58
    await q(
      "insert into jobs(id, client_id, equipment_id, status, assigned_engineer, engineer_ids, scheduled_date, owner_id, curator_id) values ($1,$2,$3,'in_progress',$4,$5,'2026-11-16',$6,$6)",
      [id(5800), id(21), id(80), id(2), [id(2), id(3)], id(1)],
    );

    const tasks = [
      { id: id(58202), title: 'Задача 202 (гарантия)', hours: 9, crew: [id(2), id(3)], warranty: true, km: 90, drive: 0.726 },
      { id: id(58204), title: 'Задача 204', hours: 4, crew: [id(2), id(3)], warranty: false, km: 74, drive: 0.597 },
      { id: id(58205), title: 'Задача 205', hours: 2, crew: [id(2), id(3)], warranty: false, km: 108, drive: 0.871 },
      { id: id(58206), title: 'Задача 206 (1 чел)', hours: 2, crew: [id(2)], warranty: false, km: 64, drive: 0.516 },
    ];

    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      await q(
        "insert into service_orders(id, title, job_id, status, work_mode, date_from, date_to, lead_engineer, engineer_ids, owner_id, curator_id) values ($1,$2,$3,'assigned','onsite','2026-11-16','2026-11-16',$4,$5,$6,$6)",
        [t.id, t.title, id(5800), t.crew[0], t.crew, id(1)],
      );
      await q('insert into service_order_jobs(order_id, job_id) values ($1,$2)', [t.id, id(5800)]);
      await q(
        "insert into fin.task_works(id, task_id, title, labor_hours, crew_size, norm_hours, position) values ($1,$2,$3,$4,$5,$4,0)",
        [id(5900 + i), t.id, t.title, t.hours, t.crew.length],
      );
      for (const pid of t.crew) {
        await q('insert into fin.task_work_crew(work_id, profile_id) values ($1,$2)', [id(5900 + i), pid]);
      }
      if (t.warranty) {
        await q(
          "insert into fin.payment_terms(scope_kind, scope_id, warranty, payer_profile_id, reason) values ('task'::fin.terms_scope_kind, $1, true, $2, 'Гарантия по заданию')",
          [t.id, warrTpId],
        );
      }
    }

    await q(
      "insert into trips(id, vehicle_id, vehicle_label, date_from, date_to, lead_engineer, engineer_ids, status, route_plan, owner_id, curator_id) values ($1,$2,'Ford Transit','2026-11-16','2026-11-17',$3,$4,'planned',$5::jsonb,$6,$6)",
      [id(58), id(70), id(2), [id(2), id(3)], JSON.stringify({ km: 120, drive_h: 1.5, legs: [] }), id(1)],
    );

    await as(1);
    await q(
      'select public.fin_trip_plan_save($1, $2, 1, $3::jsonb)',
      [op('58-plan'), id(58), JSON.stringify({
        task_ids: tasks.map((t) => t.id),
        circles: tasks.map((t, idx) => ({
          task_id: t.id,
          ordinal: idx,
          route_km: t.km,
          drive_hours: t.drive,
          work_date: '2026-11-16',
          route_source: 'ors',
        })),
      })],
    );

    const [{ view }] = await q('select public.fin_trip_view($1) as view', [id(58)]);

    expect(Number(view.route_km)).toBe(120);
    expect(Number(view.router_km_sum)).toBe(336);
    expect(Number(view.km_savings)).toBe(216);
    expect(view.depot).toMatchObject({ name: 'База Длайт', lat: 50.4501, lng: 30.5234 });
    expect(view.attached_tasks).toHaveLength(4);
    expect(view.attached_tasks[0]).toMatchObject({ task_id: id(58202), site_lat: 50.48, site_lng: 30.12, has_circle: true });

    expect(view.plan_income).toEqual({ km: 7098, per_diem: 4510, lodging: 3600, total: 15208 });
    expect(view.plan_cost).toMatchObject({ days: 2, nights: 1, people_count: 2, km: 2160, per_diem: 1440, lodging: 1800, total: 5400 });

    const [c202, c204, c205, c206] = view.circles;

    // Circle #202
    expect(c202).toMatchObject({
      days: 3,
      nights: 2,
      people_count: 2,
      departure_local: '2026-11-15T15:16',
      return_local: '2026-11-17T07:44',
      warranty: true,
      income: { km: 1440, per_diem: 2160, lodging: 3600, total: 7200 },
      share_km_pct: 26.79,
      share_duration_pct: 77.17,
      plan_cost_split: { km: 578.57, per_diem: 1111.24, lodging: 1389.05, total: 3078.86 },
      site_lat: 50.48,
      site_lng: 30.12,
    });
    expect(Number(c202.duration_hours)).toBeCloseTo(40.452, 3);

    // Circle #204
    expect(c204).toMatchObject({
      days: 1,
      nights: 0,
      people_count: 2,
      income: { km: 1702, per_diem: 940, lodging: 0, total: 2642 },
      share_km_pct: 22.02,
      share_duration_pct: 9.91,
      plan_cost_split: { km: 475.71, per_diem: 142.68, lodging: 178.35 },
    });
    expect(Number(c204.duration_hours)).toBeCloseTo(5.194, 3);

    // Circle #205
    expect(c205).toMatchObject({
      days: 1,
      nights: 0,
      people_count: 2,
      income: { km: 2484, per_diem: 940, lodging: 0, total: 3424 },
      share_km_pct: 32.14,
      share_duration_pct: 7.14,
      plan_cost_split: { km: 694.29, per_diem: 102.79, lodging: 128.49 },
    });
    expect(Number(c205.duration_hours)).toBeCloseTo(3.742, 3);

    // Circle #206
    expect(c206).toMatchObject({
      days: 1,
      nights: 0,
      people_count: 1,
      income: { km: 1472, per_diem: 470, lodging: 0, total: 1942 },
      share_km_pct: 19.05,
      share_duration_pct: 5.78,
      plan_cost_split: { km: 411.43, per_diem: 83.29, lodging: 104.11 },
    });
    expect(Number(c206.duration_hours)).toBeCloseTo(3.032, 3);

    // Penny reconciliation across all 4 circles
    const sumField = (fn) => Math.round(view.circles.reduce((acc, c) => acc + Number(fn(c)), 0) * 100) / 100;
    expect(sumField((c) => c.share_km_pct)).toBe(100);
    expect(sumField((c) => c.share_duration_pct)).toBe(100);
    expect(sumField((c) => c.plan_cost_split.km)).toBe(2160);
    expect(sumField((c) => c.plan_cost_split.per_diem)).toBe(1440);
    expect(sumField((c) => c.plan_cost_split.lodging)).toBe(1800);
    expect(sumField((c) => c.plan_cost_split.total)).toBe(5400);

    // fin_task_view(task202) preserves Stage 4 keys AND adds Stage 5 circles
    const [{ task_view: taskView }] = await q('select public.fin_task_view($1) as task_view', [id(58202)]);
    expect(taskView.works).toHaveLength(1);
    expect(taskView.works[0].id).toBe(id(5900));
    expect(Number(taskView.chain.hours)).toBe(9);
    expect(taskView.totals).toBeTruthy();
    expect(taskView.terms).toBeTruthy();
    expect(taskView.next_step).toBeTruthy();
    expect(Array.isArray(taskView.circles)).toBe(true);
    expect(taskView.circles).toHaveLength(1);
    expect(taskView.circles[0]).toMatchObject({
      trip_id: id(58),
      days: 3,
      nights: 2,
      departure_local: '2026-11-15T15:16',
      return_local: '2026-11-17T07:44',
      income: { km: 1440, per_diem: 2160, lodging: 3600, total: 7200 },
      share_km_pct: 26.79,
      share_duration_pct: 77.17,
      plan_cost_split: { km: 578.57, per_diem: 1111.24, lodging: 1389.05, total: 3078.86 },
    });
  });

  it('4. isolates task hourly special_rate from circle km_rate while honoring circle-level special_rate', async () => {
    await as(1);
    const [{ view: vBefore }] = await q('select public.fin_trip_view($1) as view', [id(58)]);
    const c204 = vBefore.circles.find((c) => c.task_id === id(58204));
    expect(Number(c204.rates.km_rate)).toBe(23);

    // Set hourly work special_rate on task 204 -> circle km_rate MUST stay 23 (NOT 1500!)
    await q(
      "select public.fin_terms_set($1, 'task', $2, 0, null, null, 1500, 'Спеццена за час работы')",
      [op('t204-sp'), id(58204)],
    );
    const [{ view: vAfterTaskRate }] = await q('select public.fin_trip_view($1) as view', [id(58)]);
    const c204AfterTask = vAfterTaskRate.circles.find((c) => c.task_id === id(58204));
    expect(Number(c204AfterTask.rates.km_rate)).toBe(23);
    expect(c204AfterTask.income.km).toBe(1702);

    // Now set circle-level special km rate -> circle km_rate overrides to 30 and updates km income (74 * 30 = 2220)
    await q(
      "select public.fin_terms_set($1, 'circle', $2, 0, null, null, 30, 'Спецтариф дороги по кругу')",
      [op('c204-sp'), c204.id],
    );
    const [{ view: vAfterCircleRate }] = await q('select public.fin_trip_view($1) as view', [id(58)]);
    const c204AfterCircle = vAfterCircleRate.circles.find((c) => c.task_id === id(58204));
    expect(Number(c204AfterCircle.rates.km_rate)).toBe(30);
    expect(c204AfterCircle.income.km).toBe(2220);

    // Reset circle override back to clean golden state before Launch tests
    await q(
      "select public.fin_terms_set($1, 'circle', $2, 1, null, null, null, 'Сброс перед запуском')",
      [op('c204-reset'), c204.id],
    );
  });

  it('5. guards fin_trip_launch on vehicle_confirmed and freezes immutable snapshot against catalog/rate mutations', async () => {
    await as(1);
    const [{ view: vDraft }] = await q('select public.fin_trip_view($1) as view', [id(58)]);
    expect(vDraft.vehicle_confirmed).toBe(false);
    expect(vDraft.can_launch).toBe(false);

    // Launch without confirming vehicle fails with vehicle_not_confirmed
    const launchErr = await fails('select public.fin_trip_launch($1, $2, $3, false)', [op('l-fail'), id(58), vDraft.revision]);
    expect(String(launchErr.detail || launchErr.message)).toContain('vehicle_not_confirmed');

    // Launch with confirm succeeds
    const [{ launched }] = await q(
      'select public.fin_trip_launch($1, $2, $3, true) as launched',
      [op('l-ok'), id(58), vDraft.revision],
    );
    expect(launched.state).toBe('running');
    expect(launched.stage).toBe('running');
    expect(launched.editable).toBe(false);
    expect(launched.vehicle_confirmed).toBe(true);
    expect(launched.history).toHaveLength(1);
    expect(launched.history[0].kind).toBe('launch');
    expect(launched.circles.every((c) => c.state === 'fixed')).toBe(true);

    const fixedC204 = launched.circles.find((c) => c.task_id === id(58204));

    // Post-launch write guards
    const errCircleTerms = await fails(
      "select public.fin_terms_set($1, 'circle', $2, 0, null, null, 99, 'Попытка после старта')",
      [op('lock-t'), fixedC204.id],
    );
    expect(String(errCircleTerms.detail || errCircleTerms.message)).toContain('fixed_circle');

    await fails(
      'select public.fin_work_remove($1, $2, 1)',
      [op('lock-w'), id(5900)],
    );
    await fails(
      'select public.fin_circle_save($1, $2, $3, $4, $5::jsonb)',
      [op('lock-cs'), id(58), id(58204), fixedC204.revision, JSON.stringify({ route_km: 999 })],
    );

    // Mutate tariffs, cost rates, and vehicle cost_per_km -> snapshot on launched trip 58 MUST stay frozen!
    await db.exec('reset role');
    await q('update fin.tariff_profiles set km_rate = 99, day_rate = 999, night_rate = 2500');
    await q('update fin.cost_rates set km_cost = 55, day_cost = 800, night_cost = 1900');
    await q('update public.vehicles set cost_per_km = 77 where id = $1', [id(70)]);

    await as(1);
    const [{ view: vFrozen }] = await q('select public.fin_trip_view($1) as view', [id(58)]);
    expect(vFrozen.plan_income).toEqual({ km: 7098, per_diem: 4510, lodging: 3600, total: 15208 });
    expect(vFrozen.plan_cost).toMatchObject({ km: 2160, per_diem: 1440, lodging: 1800, total: 5400 });
    expect(vFrozen.cost_rates).toMatchObject({ km_cost: 18, day_cost: 360, night_cost: 900 });
    const frozenC202 = vFrozen.circles.find((c) => c.task_id === id(58202));
    expect(frozenC202.rates).toEqual({ km_rate: 16, day_rate: 360, night_rate: 900 });
    expect(frozenC202.terms.km_rate).toBe(16);
    expect(frozenC202.income).toEqual({ km: 1440, per_diem: 2160, lodging: 3600, total: 7200 });
    expect(frozenC202.plan_cost_split).toEqual({ km: 578.57, per_diem: 1111.24, lodging: 1389.05, total: 3078.86 });

    // Restore original rates for subsequent tests
    await db.exec('reset role');
    await q('update fin.tariff_profiles set km_rate = 23, day_rate = 470, night_rate = 1150 where default_for_paid');
    await q('update fin.tariff_profiles set km_rate = 16, day_rate = 360, night_rate = 900 where default_for_warranty');
    await q('update fin.cost_rates set km_cost = 18, day_cost = 360, night_cost = 900');
    await q('update public.vehicles set cost_per_km = null where id = $1', [id(70)]);
  });

  it('6. handles running trip fin_circle_add_running isolation, fin_circle_cancel stay guard, and fin_replan history/idempotency', async () => {
    await db.exec('reset role');
    // Create task 600 + circle trip 60 and launch cleanly
    await q(
      "insert into jobs(id, client_id, equipment_id, status, assigned_engineer, engineer_ids, scheduled_date, owner_id, curator_id) values ($1,$2,$3,'in_progress',$4,$5,'2026-11-20',$6,$6)",
      [id(6000), id(21), id(80), id(2), [id(2), id(3)], id(1)],
    );
    const makeTask = async (tid, title, hours, km, driveH) => {
      await q(
        "insert into service_orders(id, title, job_id, status, work_mode, date_from, date_to, lead_engineer, engineer_ids, owner_id, curator_id) values ($1,$2,$3,'assigned','onsite','2026-11-20','2026-11-20',$4,$5,$6,$6)",
        [tid, title, id(6000), id(2), [id(2), id(3)], id(1)],
      );
      await q('insert into service_order_jobs(order_id, job_id) values ($1,$2)', [tid, id(6000)]);
      await q(
        'insert into fin.task_works(id, task_id, title, labor_hours, crew_size, norm_hours) values ($1,$2,$3,$4,2,$4)',
        [tid.replace('8000-00000000', '8000-00000099'), tid, title, hours],
      );
      return { tid, hours, km, driveH };
    };
    const tA = await makeTask(id(601), 'Работа A', 4, 100, 1);
    const tB = await makeTask(id(602), 'Работа B', 3, 50, 1);
    const tC = await makeTask(id(603), 'Доп работа C', 2, 50, 1);

    await q(
      "insert into trips(id, vehicle_id, vehicle_label, date_from, date_to, lead_engineer, engineer_ids, status, route_plan, owner_id, curator_id) values ($1,$2,'Ford Transit','2026-11-20','2026-11-20',$3,$4,'planned',$5::jsonb,$6,$6)",
      [id(60), id(70), id(2), [id(2), id(3)], JSON.stringify({ km: 140, drive_h: 2, legs: [] }), id(1)],
    );

    await as(1);
    await q(
      'select public.fin_trip_plan_save($1, $2, 1, $3::jsonb)',
      [op('60-save'), id(60), JSON.stringify({
        task_ids: [tA.tid, tB.tid],
        circles: [
          { task_id: tA.tid, route_km: tA.km, drive_hours: tA.driveH },
          { task_id: tB.tid, route_km: tB.km, drive_hours: tB.driveH },
        ],
      })],
    );
    const [{ view: launched60 }] = await q('select public.fin_trip_launch($1, $2, 2, true) as view', [op('60-launch'), id(60)]);
    const origCircleA = launched60.circles.find((c) => c.task_id === tA.tid);
    const origCircleB = launched60.circles.find((c) => c.task_id === tB.tid);

    // Modify tariff rate AFTER launch to verify fin_circle_add_running does NOT recalculate origCircleA/origCircleB
    await db.exec('reset role');
    await q('update fin.tariff_profiles set km_rate = 40 where default_for_paid');

    await as(1);
    const [{ view: afterAdd }] = await q(
      'select public.fin_circle_add_running($1, $2, $3, $4, $5::jsonb) as view',
      [op('60-add'), id(60), launched60.revision, tC.tid, JSON.stringify({ route_km: tC.km, drive_hours: tC.driveH, reason: 'Добавили попутную заявку' })],
    );
    const keptA = afterAdd.circles.find((c) => c.task_id === tA.tid);
    const addedC = afterAdd.circles.find((c) => c.task_id === tC.tid);
    expect(keptA.income).toEqual(origCircleA.income);
    expect(keptA.rates).toEqual(origCircleA.rates);
    expect(addedC.state).toBe('fixed');
    expect(Number(addedC.rates.km_rate)).toBe(40);
    expect(Math.round(afterAdd.circles.reduce((s, c) => s + Number(c.share_km_pct), 0) * 100) / 100).toBe(100);
    expect(afterAdd.history[0].kind).toBe('add_circle');

    // Reset tariff km_rate back to 23
    await db.exec('reset role');
    await q('update fin.tariff_profiles set km_rate = 23 where default_for_paid');

    // Attach non-rejected GPS stay to task A -> cancel MUST fail with circle_has_stays
    await q(
      "insert into public.trip_stays(trip_id, job_id, service_order_id, stay_from, stay_to, status) values ($1, $2, $3, '2026-11-20T09:00:00Z', '2026-11-20T11:00:00Z', 'detected')",
      [id(60), id(6000), tA.tid],
    );

    await as(1);
    await fails('select public.fin_circle_cancel($1, $2, $3, $4)', [op('cc-noreason'), origCircleB.id, afterAdd.circles.find((c) => c.id === origCircleB.id).revision, '   ']);
    const stayErr = await fails('select public.fin_circle_cancel($1, $2, $3, $4)', [op('cc-stay'), keptA.id, keptA.revision, 'Попытка отмены']);
    expect(String(stayErr.detail || stayErr.message)).toContain('circle_has_stays');

    // Cancel circle C (which has NO stays) -> zeros its shares/costs & redistributes remaining shares to 100%
    const [{ view: afterCancel }] = await q(
      'select public.fin_circle_cancel($1, $2, $3, $4) as view',
      [op('cc-ok'), addedC.id, addedC.revision, 'Клиент перенёс визит'],
    );
    const cancelledC = afterCancel.circles.find((c) => c.id === addedC.id);
    expect(cancelledC.state).toBe('cancelled');
    expect(cancelledC.cancel_reason).toBe('Клиент перенёс визит');
    expect(Number(cancelledC.share_km_pct)).toBe(0);
    expect(Number(cancelledC.plan_cost_split.total)).toBe(0);
    expect(afterCancel.history[0].kind).toBe('cancel_circle');
    expect(Math.round(afterCancel.circles.reduce((s, c) => s + Number(c.share_km_pct), 0) * 100) / 100).toBe(100);

    // Replan guards: empty reason, stale revision (40001), removing task A with stays, duplicate task_id
    await fails('select public.fin_replan($1, $2, $3, $4, $5::jsonb)', [op('rp-nores'), id(60), afterCancel.revision, '', '{}']);
    const revErr = await fails('select public.fin_replan($1, $2, $3, $4, $5::jsonb)', [op('rp-stale'), id(60), afterCancel.revision - 1, 'Причина', '{}']);
    expect(String(revErr.code)).toBe('40001');
    const rmStayErr = await fails(
      'select public.fin_replan($1, $2, $3, $4, $5::jsonb)',
      [op('rp-stay'), id(60), afterCancel.revision, 'Убрать A', JSON.stringify({ circles: [{ task_id: tB.tid, route_km: 50, drive_hours: 1 }] })],
    );
    expect(String(rmStayErr.detail || rmStayErr.message)).toContain('circle_has_stays');
    const dupErr = await fails(
      'select public.fin_replan($1, $2, $3, $4, $5::jsonb)',
      [op('rp-dup'), id(60), afterCancel.revision, 'Дубль', JSON.stringify({ circles: [{ task_id: tA.tid }, { task_id: tA.tid }] })],
    );
    expect(String(dupErr.detail || dupErr.message)).toContain('duplicate_task');

    // Add circle-level terms on keptA before replan -> verify replan preserves circle ID & payment_terms on tA
    await db.exec('reset role');
    await q(
      "insert into fin.payment_terms(scope_kind, scope_id, special_rate, reason) values ('circle'::fin.terms_scope_kind, $1, 31, 'Фикс км до переплана')",
      [keptA.id],
    );
    await as(1);
    const replanOpId = op('rp-ok');
    const replanPatch = JSON.stringify({
      route_km: 180,
      circles: [
        { task_id: tA.tid, route_km: 110, drive_hours: 1.5 },
        { task_id: tC.tid, route_km: 70, drive_hours: 1 },
      ],
    });
    const [{ view: replanned }] = await q(
      'select public.fin_replan($1, $2, $3, $4, $5::jsonb) as view',
      [replanOpId, id(60), afterCancel.revision, 'Уточнили маршрут на месте', replanPatch],
    );
    expect(replanned.plan_version).toBe(2);
    expect(Number(replanned.route_km)).toBe(180);
    expect(replanned.history[0].kind).toBe('replan');
    expect(replanned.history[0].snapshot.previous).toBeTruthy();
    expect(replanned.history[0].snapshot.current).toBeTruthy();

    const replannedA = replanned.circles.find((c) => c.task_id === tA.tid && c.state === 'fixed');
    expect(replannedA.id).toBe(keptA.id);
    expect(Number(replannedA.rates.km_rate)).toBe(31);
    expect(replannedA.plan_version).toBe(2);

    // Idempotent replay returns same result, mismatching payload throws operation_conflict (40001)
    const [{ view: replayView }] = await q(
      'select public.fin_replan($1, $2, $3, $4, $5::jsonb) as view',
      [replanOpId, id(60), afterCancel.revision, 'Уточнили маршрут на месте', replanPatch],
    );
    expect(replayView.revision).toBe(replanned.revision);
    const conflictErr = await fails(
      'select public.fin_replan($1, $2, $3, $4, $5::jsonb)',
      [replanOpId, id(60), afterCancel.revision, 'Другая причина', replanPatch],
    );
    expect(String(conflictErr.code)).toBe('40001');
  });

  it('7. falls back to duration shares when sum(route_km)=0 and equal shares when sum(duration_hours)=0', async () => {
    await db.exec('reset role');
    const [{ shares: durFallback }] = await q(
      `select fin.trip_shares_for_rows(
        $1::jsonb,
        '{"km":100,"per_diem":200,"lodging":0}'::jsonb
      ) as shares`,
      [JSON.stringify([
        { id: id(701), ordinal: 0, route_km: 0, duration_hours: 30 },
        { id: id(702), ordinal: 1, route_km: 0, duration_hours: 10 },
      ])],
    );
    expect(Number(durFallback[id(701)].share_km_pct)).toBe(75);
    expect(Number(durFallback[id(702)].share_km_pct)).toBe(25);
    expect(Number(durFallback[id(701)].cost_km)).toBe(75);
    expect(Number(durFallback[id(702)].cost_km)).toBe(25);

    const [{ shares: eqFallback }] = await q(
      `select fin.trip_shares_for_rows(
        $1::jsonb,
        '{"km":100,"per_diem":100,"lodging":0}'::jsonb
      ) as shares`,
      [JSON.stringify([
        { id: id(701), ordinal: 0, route_km: 0, duration_hours: 0 },
        { id: id(702), ordinal: 1, route_km: 0, duration_hours: 0 },
        { id: id(703), ordinal: 2, route_km: 0, duration_hours: 0 },
      ])],
    );
    const sumPct = [id(701), id(702), id(703)].reduce((s, k) => s + Number(eqFallback[k].share_km_pct), 0);
    const sumCost = [id(701), id(702), id(703)].reduce((s, k) => s + Number(eqFallback[k].cost_km), 0);
    expect(Math.round(sumPct * 100) / 100).toBe(100);
    expect(Math.round(sumCost * 100) / 100).toBe(100);
  });

  it('8. masks all money and history snapshots for assigned engineers and blocks writes / unassigned access', async () => {
    await as(2); // assigned engineer on trip 60 and task 58202
    const [{ view: engTrip }] = await q('select public.fin_trip_view($1) as view', [id(60)]);
    expect(engTrip.hide_money).toBe(true);
    expect(engTrip.editable).toBe(false);
    expect(engTrip.cost_rates).toEqual({ valid_from: null, km_cost: null, day_cost: null, night_cost: null, labor_cost: null });
    expect(engTrip.plan_income).toEqual({ km: null, per_diem: null, lodging: null, total: null });
    expect(engTrip.plan_cost).toMatchObject({ km: null, per_diem: null, lodging: null, total: null });
    for (const c of engTrip.circles) {
      expect(c.rates).toEqual({ km_rate: null, day_rate: null, night_rate: null });
      expect(c.income).toEqual({ km: null, per_diem: null, lodging: null, total: null });
      expect(c.plan_cost_split).toEqual({ km: null, per_diem: null, lodging: null, total: null });
      expect(c.terms.km_rate).toBeNull();
      expect(c.terms.local.special_rate).toBeNull();
    }
    expect(engTrip.history.length).toBeGreaterThan(0);
    expect(engTrip.history.every((h) => h.snapshot === null)).toBe(true);

    const [{ task_view: engTask }] = await q('select public.fin_task_view($1) as task_view', [id(58202)]);
    expect(engTask.hide_money).toBe(true);
    expect(engTask.circles[0].rates).toEqual({ km_rate: null, day_rate: null, night_rate: null });
    expect(engTask.circles[0].income).toEqual({ km: null, per_diem: null, lodging: null, total: null });
    expect(engTask.circles[0].plan_cost_split).toEqual({ km: null, per_diem: null, lodging: null, total: null });

    // Engineer blocked from all 6 Stage 5 write RPCs
    await fails('select public.fin_trip_plan_save($1, $2, 1, $3::jsonb)', [op('e-ps'), id(503), '{}']);
    await fails('select public.fin_circle_save($1, $2, $3, 0, $4::jsonb)', [op('e-cs'), id(503), id(31), '{}']);
    await fails('select public.fin_trip_launch($1, $2, 1, true)', [op('e-ln'), id(503)]);
    await fails('select public.fin_circle_add_running($1, $2, 1, $3, $4::jsonb)', [op('e-add'), id(60), id(602), '{}']);
    await fails('select public.fin_circle_cancel($1, $2, 1, $3)', [op('e-cc'), engTrip.circles[0].id, 'Нельзя']);
    await fails('select public.fin_replan($1, $2, 1, $3, $4::jsonb)', [op('e-rp'), id(60), 'Нельзя', '{}']);

    // Unassigned engineer 4 gets 42501 on fin_trip_view
    await as(4);
    const unauthErr = await fails('select public.fin_trip_view($1)', [id(60)]);
    expect(String(unauthErr.code)).toBe('42501');
    await db.exec('reset role');
  });

  it('9. applies service_role ORS backfill RPCs cleanly and validates CLI script utilities', async () => {
    await asRole('service_role');
    const [{ rows }] = await q('select public.fin_stage5_circles_to_backfill(50, false, $1) as rows', [id(502)]);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows[0].depot_lat).toBe(50.4501);
    expect(rows[0].depot_lng).toBe(30.5234);

    const target = rows[0];
    const [{ applied }] = await q(
      "select public.fin_stage5_circle_route_apply($1, 134.5, 1.85, 'ors') as applied",
      [target.circle_id],
    );
    expect(applied).toMatchObject({
      circle_id: target.circle_id,
      trip_id: id(502),
      route_km: 134.5,
      drive_hours: 1.85,
      route_source: 'ors',
    });

    await db.exec('reset role');
    const [{ route_source: newSrc, route_km: newKm }] = await q(
      'select route_source, route_km from fin.trip_circles where id = $1',
      [target.circle_id],
    );
    expect(newSrc).toBe('ors');
    expect(Number(newKm)).toBe(134.5);

    // Pure JS helpers from CLI script
    expect(parseCliOptions(['--dry-run', '--delay-ms=2000', '--limit=50', '--all'])).toEqual({
      dryRun: true,
      delayMs: 2000,
      limit: 50,
      includeAll: true,
      tripId: null,
      help: false,
    });
    expect(rows.map(coordinatePairKey).sort()).toEqual([
      '30.52340,50.45010->28.65870,50.25470',
      '30.52340,50.45010->30.12000,50.48000',
    ]);
    expect(
      parseOrsGeojsonSummary({
        features: [{ properties: { summary: { distance: 123456, duration: 5400 } } }],
      }),
    ).toEqual({ route_km: 123.46, drive_hours: 0.75 });
  });

  it('applies the later finance migrations and restores a billed distance from its own routing source', async () => {
    // Use a local Postgres database. No live accounts or historical trip numbers.
    await db.exec('reset role');
    for (const name of [
      '20261209120000_fin_stage6_settlement',
      '20261210090000_fin_stage7_task_fact',
      '20261210110000_fin_stage8_review_queue',
      '20261210130000_fin_stage6b_gps_review',
      '20261211090000_fin_trip_link_sync',
      '20261211120000_fin_request_plan_fact',
      '20261211150000_fin_task_plan_fact',
      '20261212090000_fin_period_finance',
      '20261213192508_fin_audit_integrity',
      '20261213192637_fin_acceptance_guards'
    ]) {
      try {
        await db.exec(file('../supabase/migrations/' + name + '.sql'));
      } catch (e) {
        throw new Error([name, e.message, e.detail, e.where, e.position].filter(Boolean).join(' / '));
      }
    }
    await as(1);
    const trip = id(503);
    const [{ view }] = await q('select public.fin_trip_view($1) as view', [trip]);
    const saveCircle = async (circle, data) => {
      const [{ result }] = await q('select public.fin_circle_save($1,$2,$3,$4,$5::jsonb) as result',
        [op('bill'), trip, circle.task_id, circle.revision, JSON.stringify(data)]);
      return result.circles.find(c => c.id === circle.id);
    };
    const route = await saveCircle(view.circles[0], {route_source:'ors', route_km:90, drive_hours:0.726});
    const manual = await saveCircle(route, {route_source:'manual', route_km:96.25, drive_hours:0.726});
    expect(manual).toMatchObject({route_km:96.25, router_km:90, route_source:'manual'});
    const reset = await saveCircle(manual, {reset_router_km:true});
    expect(reset).toMatchObject({route_km:90, router_km:90, route_source:'ors', drive_hours:0.726});
    const err = await fails('select public.fin_trip_launch($1,$2,$3,true)', [op('stale-launch'),trip,view.revision]);
    expect(err.code).toBe('40001');
    await db.exec('reset role');
    const [{ stats }] = await q(`select jsonb_build_object(
      'can_freeze',has_function_privilege('authenticated','fin.freeze_trip_plan(uuid,integer,boolean)','execute'),
      'can_accept_anonymously',has_function_privilege('anon','public.fin_trip_accept(text,uuid,integer,uuid[],text)','execute'),
      'can_edit_rates',has_table_privilege('authenticated','fin.work_plan_rates','update'),
      'can_change_facts',has_table_privilege('authenticated','fin.task_fact_state','update')
    ) as stats`);
    expect(Object.values(stats)).toEqual([false,false,false,false]);
    await as(2);
    const [{ view: engineer }] = await q('select public.fin_trip_view($1) as view', [trip]);
    expect(engineer.hide_money).toBe(true);
    expect(engineer.plan_margin).toBeNull();
    await fails('select public.fin_circle_save($1,$2,$3,$4,$5::jsonb)',
      [op('denied'),trip,reset.task_id,reset.revision,'{"reset_router_km":true}']);
    await db.exec('reset role');
  }, 60000);

  it('splits the verified cost, distance and income correction of trip 58 per task after all migrations', async () => {
    // Use the four frozen circles created above. Rounding their percentages
    // first would still give the correct grand total but change every cost row.
    const trip = JSON.parse(file('./fixtures/finance-golden.json')).demo_v17.trip_58;
    const fact = trip.fact_verified;
    const correction = trip.income_correction;
    await db.exec('reset role; begin');
    try {
      await q(`insert into fin.trip_settlements
        (trip_id,accepted_by,fact_km,fact_days,fact_nights,people_count,fact_cost)
        values ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
        [id(58), id(1), fact.km, fact.days, fact.nights, trip.people, JSON.stringify(fact.cost)]);
      const distribution = async () => (await q('select fin.trip_split($1) as rows', [id(58)]))[0].rows;
      const rows = await distribution();
      expect(rows).toHaveLength(trip.tasks.length);
      for (const task of trip.tasks) {
        const taskId = id(58000 + task);
        const row = rows.find(r => r.task_id === taskId);
        expect(row).toBeDefined();
        expect(row.fact_income).toBe(row.plan_income);
        for (const [key, amounts] of Object.entries(fact.cost_split)) {
          expect(row['cost_' + key]).toBe(amounts[task]);
        }
        const [{ km }] = await q('select fin.distance_share($1,$2,$3) as km', [id(58), taskId, fact.km]);
        expect(Number(km)).toBe(fact.km_split[task]);
      }
      await q(`update fin.trip_settlements set income_delta=$2::jsonb, income_delta_reason='Контрольная правка'
        where trip_id=$1`, [id(58), JSON.stringify(correction.delta)]);
      const adjusted = await distribution();
      for (const task of trip.tasks) {
        const row = adjusted.find(r => r.task_id === id(58000 + task));
        for (const [key, amounts] of Object.entries(correction.split)) {
          expect(row['income_delta_' + key]).toBe(amounts[task]);
        }
      }
    } finally {
      await db.exec('rollback');
    }
  });

  it('moves an unstarted task to the trash, hides it, restores its stage and deletes it forever', async () => {
    await db.exec('reset role');
    await db.exec(file('../supabase/migrations/20261216160000_task_trash.sql'));
    const linked = id(58000 + JSON.parse(file('./fixtures/finance-golden.json')).demo_v17.trip_58.tasks[0]);
    const [{ job_id }] = await q('select job_id from public.service_orders where id=$1', [linked]);
    const [{ id: task }] = await q(`insert into public.service_orders(title,status,work_mode,job_id)
      values ('Черновик для корзины','draft','onsite',$1) returning id`, [job_id]);
    await as(1);
    const linkedErr = await fails('select public.service_order_trash($1)', [linked]);
    expect(linkedErr.message).toMatch(/выезд|только отменить|начатое/i);
    await q('select public.service_order_trash($1)', [task]);
    expect(await q('select id from public.service_orders where id=$1', [task])).toHaveLength(0);
    const bin = await q('select id, deleted_status from public.trash_orders()');
    expect(bin).toEqual([{ id: task, deleted_status: 'draft' }]);
    await q("select public.trash_restore('orders',$1)", [task]);
    expect(await q('select status, deleted_at from public.service_orders where id=$1', [task])).toEqual([{ status: 'draft', deleted_at: null }]);
    await q('select public.service_order_trash($1)', [task]);
    await q("select public.trash_delete_forever('orders',$1)", [task]);
    await db.exec('reset role');
    expect(await q('select id from public.service_orders where id=$1', [task])).toHaveLength(0);
    await as(2);
    await fails('select public.trash_orders()');
    await db.exec('reset role');
  });
  it('reuses plan and acceptance data without exposing economics to operational roles', async () => {
    const linked = file('../supabase/migrations/20261215155409_linked_plan.sql');
    // Only the overview's read dependencies. This fixture predates the equipment UI.
    await db.exec(linked.slice(linked.indexOf('create table fin.flow_versions'),linked.indexOf('alter table fin.work_plan_rates')));
    await db.exec(linked.slice(linked.indexOf('create function fin.flow_members'),linked.indexOf('-- Lock the same parent rows')));
    await db.exec(`
      alter table public.equipment add column if not exists model text, add column if not exists serial text;
      alter table public.service_orders add column if not exists equipment_id uuid;
      alter table public.clients add column if not exists contact_person text, add column if not exists phone text;
      alter table public.jobs add column if not exists notes text;
      create function fin.machine_works(uuid,uuid[],boolean) returns jsonb language sql as $$select '[]'::jsonb$$;
    `);
    await db.exec(file('../supabase/migrations/20261217060139_flow_workflow.sql'));
    const order=id(58000+JSON.parse(file('./fixtures/finance-golden.json')).demo_v17.trip_58.tasks[0]);
    const [{job_id:job}]=await q('select job_id from public.service_orders where id=$1',[order]);
    const read=async(kind,key)=>(await q('select public.fin_flow_overview($1,$2) as v',[kind,key]))[0].v;
    await as(1);
    const task=await read('order',order);
    const request=await read('job',job);
    const [{econ,totals}]=await q('select public.fin_task_economics_view($1) as econ,public.fin_request_view($2) as totals',[order,job]);
    expect(task.plan).toEqual(econ.economics.plan);
    expect(task.workflow.closed).toBe(econ.closed);
    expect(task.workflow.plan_fact.work_count).toBe(econ.plan_fact.works.length);
    expect(task.workflow.plan_fact.works_without_fact).toBe(econ.plan_fact.works_without_fact);
    expect(task.workflow.plan_fact.trips).toEqual(econ.plan_fact.trips.map(({trip_id,status,accepted})=>({trip_id,status,accepted})));
    expect(request.plan).toEqual(totals.plan_fact.plan);
    expect(task.tasks.find(row=>row.id===order).amount).toEqual(econ.economics.plan.income);
    for(const row of totals.plan_fact.tasks){
      expect(request.tasks.find(t=>t.id===row.task_id).amount).toEqual(row.plan.income);
    }
    expect(request.workflow.plan_fact.tasks).toEqual(totals.plan_fact.tasks.map(({task_id,closed,work_fact,trip_fact})=>({task_id,closed,work_fact,trip_fact})));
    await db.exec('reset role');
    await db.exec('begin');
    await q("update public.profiles set role='logist' where id=$1",[id(1)]);
    await as(1);
    for(const [kind,key] of [['order',order],['job',job]]){
      const v=await read(kind,key);
      expect(v).toMatchObject({workflow:null,money:false,plan:null,fact:null,terms:null});
      expect(v.tasks.every(row=>row.amount===null)).toBe(true);
    }
    await db.exec('rollback');
  });
  describe('GPS settlement',()=>{
    beforeAll(async()=>{
      await db.exec(`reset role;
        alter table public.trip_stays add column if not exists created_at timestamptz default now(), add column if not exists manual_origin boolean not null default false,
          add column if not exists eng_at timestamptz,add column if not exists eng_by uuid;
        alter table public.settings add column if not exists track_max_kmh numeric default 300;
        alter table public.trip_tracks add column if not exists km numeric;
        alter table public.trips add column if not exists fact_km_note text;
        create function dlight_private.gps_initial_status(uuid) returns text language sql stable as
          $$select current_setting('test.gps_status',true)$$;`);
      const audit=file('../supabase/migrations/20261201120000_audit_hardening_and_performance.sql');
      const begin=audit.indexOf('-- 6.4 trip_presence_save');
      await db.exec(audit.slice(begin,audit.indexOf('end $$;',begin)+7));
      for(const name of [
        '20261017104214_gps_anchor_serialization',
        '20261023134505_recover_unbound_idle_stops',
        '20261214093433_fin_gps_review_conflict',
        '20261214094426_fin_gps_recovery_fragments',
        '20261214143401_fin_gps_nested_decision_guard',
        '20261215054123_gps_interval_editor',
        '20261229081014_gps_reconstruction',
        '20261229172748_accept_reviewed_mileage',
        '20261229223949_effective_trip_return',
        '20261230074051_gps_review_reopen'
      ]){
        try{
          let sql=file('../supabase/migrations/'+name+'.sql');
          // This fixture omits the journal and workbench snapshot readers.
          if(name.endsWith('recovery_fragments'))sql=sql.slice(0,sql.indexOf('select pg_temp.gps_patch(fn::regprocedure'))+
            sql.slice(sql.indexOf("select pg_temp.gps_patch('public.fin_gps_review_view"));
          await db.exec(sql);
        }catch(e){throw Error([name,e.message,e.position,e.where].join(' / '));}
      }
    },30000);

    const trip=id(58);
    const preview=async()=>(await q('select public.fin_trip_accept_preview($1,0) v',[trip]))[0].v;
    const finish=async()=>q(`update trips set status='finished',started_at='2026-10-12 08:00Z',
      finished_at='2026-10-12 12:00Z',fact_km=80,fact_km_source='track' where id=$1`,[trip]);
    const saveTrack=async(legacy=false)=>{
      await q(`insert into vehicle_positions(trip_id,ts,lat,lng) values
        ($1,'2026-10-12 08:00Z',50,30),($1,'2026-10-12 11:30Z',50,31)`,[trip]);
      await q(`insert into trip_tracks(trip_id,km,data)
        select $1,80.04,jsonb_build_object('km',80.04,'verdict','чисто','segments','[]'::jsonb,
          'presence',jsonb_build_object('version',1,'usable',true,'source_to',cutoff,
          'source_digest',case when $2 then dlight_private.gps_digest_v1($1,cutoff)
            else dlight_private.trip_position_digest($1,cutoff) end)
          ||case when $2 then '{}'::jsonb else '{"algorithm":2}'::jsonb end)
        from (select '2026-10-12 11:30Z'::timestamptz cutoff) src`,[trip,legacy]);
    };

    const weekend=async()=>{
      await db.exec('reset role; begin');
      await q(`update trips set status='finished',started_at='2026-11-13 07:00Z',
        finished_at='2026-11-16 02:30Z',fact_km=80,fact_km_source='odometer' where id=$1`,[trip]);
      await q(`insert into vehicle_positions(trip_id,vehicle_id,ts,lat,lng,status,moving,speed) values
        ($1,$2,'2026-11-13 17:00Z',50.48,30.12,'moving',true,50),
        ($1,$2,'2026-11-13 19:21Z',50.45,30.52,'moving',true,20),
        ($1,$2,'2026-11-13 19:26:36Z',50.45,30.52,'idle',false,5)`,[trip,id(70)]);
      await q(`insert into vehicle_depot_events(vehicle_id,trip_id,depot_id,kind,position_ts)
        values($1,$2,$3,'enter','2026-11-13 19:21Z')`,[id(70),trip,id(20)]);
    };
    const periodPreview=async(local=null,nights=null)=>
      (await q('select public.fin_trip_accept_preview($1,$2,$3) v',[trip,nights,local]))[0].v;
    it('counts a Friday return once despite Monday closure and an idle weekend',async()=>{
      await weekend();
      try{
        await as(1);
        const v=await periodPreview();
        expect(v).toMatchObject({fact_days:1,fact_nights:0,default_nights:0,period:{source:'gps'},fact_cost:{lodging:0}});
        expect(Date.parse(v.period.returned_at)).toBe(Date.parse('2026-11-13T19:26:36Z'));
        expect(v.fact_cost.per_diem).toBe(v.people_count*v.rates.day_cost);
        const [row]=await q('select public.trip_effective_periods($1) p',[[trip]]);
        expect(row.p[trip]).toEqual(v.period);
        await db.exec('reset role');
        await q(`insert into vehicle_positions(trip_id,vehicle_id,ts,lat,lng,status,moving,speed)
          values($1,$2,'2026-11-15 21:00Z',50.45,30.52,'idle',false,0)`,[trip,id(70)]);
        await as(1);
        expect((await periodPreview()).period).toEqual(v.period);
        const extended=await periodPreview('2026-11-14T00:15');
        expect(extended).toMatchObject({fact_days:2,fact_nights:1,period:{source:'manual'}});
        expect(extended.fact_cost.lodging).toBe(extended.people_count*extended.rates.night_cost);
        expect(extended.fact_cost.per_diem).toBe(2*v.fact_cost.per_diem);
        expect((await periodPreview('2026-11-14T00:15',0)).fact_cost.lodging).toBe(0);
        expect((await periodPreview()).period).toEqual(v.period);
      }finally{await db.exec('rollback');}
    });

    it('does not infer a return for a car that never left the depot or one that drove out again',async()=>{
      await weekend();
      try{
        await db.exec('savepoint at_base');
        await q("delete from vehicle_positions where trip_id=$1 and ts<'2026-11-13 19:00Z'",[trip]);
        await as(1);
        expect((await periodPreview()).period.source).toBe('recorded');
        await db.exec('rollback to savepoint at_base; reset role');
        await q(`insert into vehicle_depot_events(vehicle_id,trip_id,depot_id,kind,position_ts)
          values($1,$2,$3,'exit','2026-11-13 19:25Z')`,[id(70),trip,id(20)]);
        await as(1);
        expect((await periodPreview()).fact_days).toBe(4);
      }finally{await db.exec('rollback');}
    });

    it('preserves time away from base, checks later work and invalidates stale previews',async()=>{
      await weekend();
      try{
        await as(1);
        const old=await periodPreview();
        await db.exec('reset role');
        await q(`insert into vehicle_positions(trip_id,vehicle_id,ts,lat,lng,status,moving,speed) values
          ($1,$2,'2026-11-14 11:30Z',50.48,30.12,'moving',true,30),
          ($1,$2,'2026-11-14 11:40Z',50.48,30.12,'idle',false,0)`,[trip,id(70)]);
        await as(1);
        const v=await periodPreview();
        expect(v).toMatchObject({fact_days:4,fact_nights:3,period:{source:'recorded'}});
        expect(v.review_version).not.toBe(old.review_version);
        await db.exec('savepoint stale_period');
        expect((await fails('select public.fin_trip_accept($1,$2,0,$3,$4)',
          [op('stale'),trip,[],old.review_version])).code).toBe('PT409');
        await db.exec('rollback to savepoint stale_period; reset role');
        await q(`insert into trip_stays(trip_id,stay_from,stay_to,status,minutes_mgr,crew_ids)
          values ($1,'2026-11-15 09:00Z','2026-11-15 10:00Z','approved',60,$2)`,[trip,[id(2)]]);
        await as(1);
        for(const local of ['2026-11-12T11:00','2026-11-14T12:00','2026-11-15T11:59','2026-11-16T04:31']){
          await db.exec('savepoint invalid_period');
          expect((await fails('select public.fin_trip_accept_preview($1,null,$2)',[trip,local])).code).toBe('22023');
          await db.exec('rollback to savepoint invalid_period');
        }
        expect((await periodPreview('2026-11-15T12:00')).fact_days).toBe(3);
      }finally{await db.exec('rollback');}
    });

    it('posts GPS time through the existing acceptance call and ignores subsequent telemetry',async()=>{
      await weekend();
      try{
        await as(1);
        const [row]=await q('select public.fin_trip_accept_preview($1) v',[trip]);
        const v=row.v;
        expect(v).toMatchObject({period:{source:'gps'},fact_days:1,fact_nights:0});
        const [{a}]=await q('select public.fin_trip_accept($1,$2,$3,$4,$5) a',
          [op('auto-period'),trip,v.fact_nights,v.tasks.map(t=>t.task_id),v.review_version]);
        expect(a).toMatchObject({period:v.period,fact_cost:v.fact_cost});
        await db.exec('reset role');
        await q(`insert into vehicle_positions(trip_id,vehicle_id,ts,lat,lng,status,moving,speed)
          values ($1,$2,'2026-11-14 11:30Z',50.48,30.12,'moving',true,30)`,[trip,id(70)]);
        await as(1);
        expect((await periodPreview()).period).toEqual(v.period);
      }finally{await db.exec('rollback');}
    });

    it('commits only the reviewed return, preserves the raw GPS window and freezes the posted period',async()=>{
      await weekend();
      try{
        await q('delete from vehicle_depot_events where trip_id=$1',[trip]);
        await as(1);
        expect((await periodPreview()).fact_days).toBe(4);
        const time='2026-11-13T21:30',v=await periodPreview(time);
        expect(v.fact_days).toBe(1);
        const args=[op('return'),trip,0,v.tasks.map(t=>t.task_id),v.review_version,time];
        const accept='select public.fin_trip_accept($1,$2,$3,$4,$5,$6) a';
        const [{a}]=await q(accept,args);
        expect(a).toMatchObject({period:v.period,fact_days:1,fact_nights:0,fact_cost:v.fact_cost});
        expect((await q(accept,args))[0].a).toEqual(a);
        await db.exec('savepoint wrong_replay');
        expect(await fails(accept,[...args.slice(0,-1),'2026-11-14T12:00'])).toBeTruthy();
        await db.exec('rollback to savepoint wrong_replay; reset role');
        await q('delete from vehicle_positions where trip_id=$1',[trip]);
        const [t]=await q('select finished_at,fin.trip_period(t) period from trips t where id=$1',[trip]);
        expect(Date.parse(t.finished_at)).toBe(Date.parse('2026-11-16T02:30Z'));
        expect(t.period).toEqual(v.period);
        await as(1);
        expect((await q('select public.fin_trip_fact_view($1) v',[trip]))[0].v.period).toEqual(v.period);
      }finally{await db.exec('rollback');}
    });

    it('distinguishes an initial build, an unverified import and a confirmed odometer', async()=>{
      await db.exec('reset role; begin');
      try{
        await finish();
        await as(1);
        const v=await preview();
        expect(v.mileage_state).toBe('missing');
        await db.exec('savepoint raw_import');
        expect((await fails('select public.fin_trip_accept($1,$2,0,$3,$4)',
          [op('raw'),trip,[],v.review_version])).message).toMatch(/трек/);
        await db.exec("rollback to savepoint raw_import; set local test.gps_status='building'");
        expect((await preview()).mileage_state).toBe('building');
        await db.exec("reset role; set local test.gps_status='review'");
        await q("update trips set fact_km_source='odometer' where id=$1",[trip]);
        await as(1);
        expect(await preview()).toMatchObject({mileage_state:'ready',fact_km:80,fact_km_source:'odometer'});
      }finally{await db.exec('rollback');}
    });

    it('keeps a reviewed legacy track, rejects changed input and posts the saved hours once',async()=>{
      await db.exec('reset role; begin');
      try{
        await finish();
        await saveTrack(true);
        const tasks=await q('select * from fin.trip_task_rows($1)',[trip]);
        await q('insert into public.trip_jobs(trip_id,job_id,ord) values($1,$2,0) on conflict do nothing',[trip,tasks[0].job_id]);
        const [{id:stay}]=await q(`insert into trip_stays(trip_id,job_id,stay_from,stay_to,minutes_raw,crew_ids)
          values($1,$2,'2026-10-12 09:00Z','2026-10-12 10:30Z',90,$3) returning id`,[trip,tasks[0].job_id,[id(2)]]);
        await as(1);
        await q("select public.fin_stay_decide($1,$2,'task',$3,null,$4,$5)",[
          op('decide'),stay,JSON.stringify([{task_id:tasks[0].task_id}]),[id(2)],(await preview()).review_version]);
        const v=await preview();
        expect(v).toMatchObject({mileage_state:'ready',fact_km:80,issues:[],stays_undecided:0});
        const accept='select public.fin_trip_accept($1,$2,0,$3,$4) result';
        const args=[op('legacy'),trip,v.tasks.filter(t=>!t.hours).map(t=>t.task_id),v.review_version];
        await db.exec('savepoint stale');
        for(const change of [
          "update vehicle_positions set lat=51 where trip_id=$1",
          "insert into vehicle_positions(trip_id,ts,lat,lng) values($1,'2026-10-12 11:55Z',50,31)"
        ]){
          await db.exec('reset role');await q(change,[trip]);await as(1);
          expect((await preview()).issues[0].kind).toBe('gps_change');
          expect((await fails(accept,args)).message).toMatch(/GPS/);
          await db.exec('rollback to savepoint stale');
        }
        const result=await q(accept,args);
        expect(await q(accept,args)).toEqual(result);
        await db.exec('reset role');
        expect(await q('select hours::float8 from fin.task_presence where trip_id=$1',[trip])).toEqual([{hours:1.5}]);
        expect(await q(`select s.fact_km::float8, tr.km::float8, d.revision from fin.trip_settlements s
          join trip_tracks tr using(trip_id) join fin.stay_decisions d using(trip_id) where s.trip_id=$1`,[trip]))
          .toEqual([{fact_km:80,km:80.04,revision:1}]);
      }finally{await db.exec('rollback');}
    });

    const reviewGPS=async()=>(await q('select public.fin_gps_review_view($1) v',[trip]))[0].v;
    const reopenPreview=async()=>(await q('select public.fin_trip_reopen_preview($1) v',[trip]))[0].v;
    const reopen='select public.fin_trip_reopen($1,$2,$3,$4) v';
    const acceptDraft=async()=>{
      const v=(await q('select public.fin_trip_accept_preview($1) v',[trip]))[0].v;
      return (await q('select public.fin_trip_accept($1,$2,$3,$4,$5) a',
        [op('accept-gps'),trip,v.fact_nights,v.tasks.filter(t=>!t.hours).map(t=>t.task_id),v.review_version]))[0].a;
    };
    const prepareLegacy=async()=>{
      await db.exec('reset role; begin');
      await finish();
      await saveTrack(true);
      const tasks=await q('select * from fin.trip_task_rows($1)',[trip]);
      const {task_id:task,job_id:job}=tasks[0];
      await q('insert into public.trip_jobs(trip_id,job_id,ord) values($1,$2,0) on conflict do nothing',[trip,job]);
      const evidence={version:1,gps_intervals:[{from:'2026-10-12T09:00:00Z',to:'2026-10-12T09:30:00Z'}],
        recovery_parts:[{from:'2026-10-12T09:30:00Z',to:'2026-10-12T10:00:00Z',key:'old',side:'after',minutes:30}]};
      await q(`insert into public.trip_stays(trip_id,job_id,stay_from,stay_to,minutes_raw,crew_ids,presence_evidence) values
        ($1,$2,'2026-10-12 09:00Z','2026-10-12 10:00Z',30,$3,$4),
        ($1,null,'2026-10-12 10:05Z','2026-10-12 10:30Z',25,$3,null),
        ($1,$2,'2026-10-12 11:00Z','2026-10-12 11:30Z',30,$3,null)`,[trip,job,[id(2)],evidence]);
      await q('update trip_stays set service_order_id=$2 where trip_id=$1 and job_id is not null',[trip,task]);
      return {job,task,tasks};
    };

    it('prepares legacy recovered and raw stops, leaves orphans unbilled and preserves an explicit override',async()=>{
      const {task}=await prepareLegacy();
      try{
        await as(1);
        const first=await reviewGPS();
        expect(first.counts).toMatchObject({total:3,open:0,decided:3});
        expect(first.stays[0]).toMatchObject({automatic:true,decision:'task',minutes:60,recovery:'full'});
        expect(first.stays[1]).toMatchObject({automatic:true,decision:'ignore',open:false});
        expect(first.stays[2]).toMatchObject({automatic:true,decision:'task',minutes:30});
        const v=await preview();
        expect(v.tasks.find(t=>t.task_id===task).hours).toBe(1.5);
        expect(v.stays_undecided).toBe(0);
        await q("select public.fin_stay_decide($1,$2,'ignore','[]',null,null,$3)",
          [op('custom'),first.stays[2].id,v.review_version]);
        expect((await reviewGPS()).stays[2]).toMatchObject({status:'rejected',automatic:false});
        await acceptDraft();
        await db.exec('reset role');
        expect(await q('select hours::float8 from fin.task_presence where trip_id=$1',[trip])).toEqual([{hours:1}]);
      }finally{await db.exec('rollback');}
    });

    it('splits a shared job by planned hours, without billing other jobs or losing a minute',async()=>{
      const {job,task,tasks}=await prepareLegacy();
      try{
        const second=tasks[1].task_id;
        await q('update service_orders set job_id=$1 where id=$2',[job,second]);
        await q('update trip_stays set service_order_id=null where trip_id=$1',[trip]);
        await q('update fin.trip_circles set work_hours=case when task_id=$2 then 1 when task_id=$3 then 2 else 0 end where trip_id=$1',[trip,task,second]);
        await as(1);
        const v=await reviewGPS();
        expect(v.stays[0]).toMatchObject({decision:'split',automatic:true,open:false});
        expect(v.stays[0].split.rows.map(r=>r.hours)).toEqual([0.333,0.667]);
        expect(v.stays[1].decision).toBe('ignore');
        const result=await acceptDraft();
        expect(result.tasks.filter(t=>t.hours).map(t=>t.hours).sort()).toEqual([0.5,1]);
      }finally{await db.exec('rollback');}
    });

    it('reopens atomically, rejects stale, unauthorized and repeated transitions, then replaces presence exactly once',async()=>{
      const {task,job}=await prepareLegacy();
      try{
        await as(1);
        await acceptDraft();
        const old=await reopenPreview();
        await db.exec('reset role');
        await q(`update fin.trip_settlements set revision=2,income_delta='{"km":15}',income_delta_reason='Правка' where trip_id=$1`,[trip]);
        await q('insert into fin.task_closures(task_id,closed_by) values ($1,$2)',[task,id(1)]);
        await q("update public.service_orders set status='completed' where id=$1",[task]);
        await q("update public.jobs set status='done' where id=$1",[job]);
        await as(1);
        const current=await reopenPreview();
        expect(current.tasks.map(o=>o.id)).toEqual([task]);
        expect(current.jobs.map(j=>j.id)).toEqual([job]);
        const args=[op('reopen'),trip,'Проверить время на объекте',current];
        for(const [actor,reason,expected,code] of [[2,args[2],current,'42501'],[1,' ',current,'22023'],[1,args[2],old,'PT409']]){
          await as(actor);
          await db.exec('savepoint invalid_reopen');
          expect((await fails(reopen,[op('no'),trip,reason,expected])).code).toBe(code);
          await db.exec('rollback to savepoint invalid_reopen');
        }
        await as(1);
        const result=await q(reopen,args);
        expect(await q(reopen,args)).toEqual(result);
        expect((await reviewGPS())).toMatchObject({settled:false,editable:true,trip:{status:'finished'},counts:{open:0}});
        await db.exec('reset role');
        expect(await q('select * from fin.task_presence where trip_id=$1',[trip])).toHaveLength(0);
        expect(await q('select status from service_orders where id=$1',[task])).toEqual([{status:'review'}]);
        expect(await q('select status from jobs where id=$1',[job])).toEqual([{status:'in_progress'}]);
        expect(await q("select reason from fin.audit_log where entity_id=$1 and action='trip_reopen'",[trip])).toEqual([{reason:args[2]}]);
        await as(1);
        await acceptDraft();
        await db.exec('reset role');
        const [settled]=await q('select revision,income_delta,income_delta_reason from fin.trip_settlements where trip_id=$1',[trip]);
        expect(settled).toEqual({revision:3,income_delta:{km:15},income_delta_reason:'Правка'});
        expect(await q('select hours::float8 from fin.task_presence where trip_id=$1',[trip])).toEqual([{hours:1.5}]);
        expect(await q('select * from fin.trip_rechecks where trip_id=$1',[trip])).toHaveLength(0);
      }finally{await db.exec('rollback');}
    });

    it('keeps a corrected return and zero lodging when reopened and can reset both to the GPS default',async()=>{
      await weekend();
      try{
        await as(1);
        const local='2026-11-14T00:15',v=await periodPreview(local);
        await q('select public.fin_trip_accept($1,$2,0,$3,$4,$5)',
          [op('manual'),trip,v.tasks.map(t=>t.task_id),v.review_version,local]);
        await q(reopen,[op('period'),trip,'Проверить дату возвращения',await reopenPreview()]);
        expect(await periodPreview()).toMatchObject({fact_days:2,fact_nights:0,period:{source:'manual',returned_at:v.period.returned_at}});
        const auto=await periodPreview('auto');
        expect(auto).toMatchObject({fact_days:1,fact_nights:0});
        const [{a}]=await q('select public.fin_trip_accept($1,$2,0,$3,$4,$5) a',
          [op('reset'),trip,auto.tasks.map(t=>t.task_id),auto.review_version,'auto']);
        expect(a.period).toEqual(auto.period);
      }finally{await db.exec('rollback');}
    });

    it('protects accepted stops, keeps work and prevents closing a task with too few corrected hours',async()=>{
      const {task}=await prepareLegacy();
      try{
        await as(1);
        const [periods]=await q('select public.trip_effective_periods($1) p',[[trip]]);
        expect(periods.p[trip].auto_stays).toBe(3);
        await acceptDraft();
        await db.exec('savepoint locked');
        expect((await fails("select public.trip_presence_save($1,0,'[]','Редактирование')",[trip])).code).toBe('55000');
        await db.exec('rollback to savepoint locked; reset role');
        const [{id:fact}]=await q(`insert into fin.work_facts(task_id,trip_id,work_id)
          select $1,$2,id from fin.task_works where task_id=$1 limit 1 returning id`,[task,trip]);
        await q('insert into fin.work_fact_hours(work_fact_id,profile_id,hours) values($1,$2,1.5)',[fact,id(2)]);
        await as(1);
        await q(reopen,[op('hours'),trip,'Исправить часы присутствия',await reopenPreview()]);
        const v=await reviewGPS();
        await q("select public.fin_stay_decide($1,$2,'ignore','[]',null,null,$3)",
          [op('shorter'),v.stays[2].id,v.review_version]);
        await acceptDraft();
        await db.exec('reset role');
        expect(await q('select hours::float8 from fin.task_presence where trip_id=$1',[trip])).toEqual([{hours:1}]);
        expect(await q('select hours::float8 from fin.work_fact_hours where work_fact_id=$1',[fact])).toEqual([{hours:1.5}]);
        expect((await fails('insert into fin.task_closures(task_id,closed_by) values ($1,$2)',[task,id(1)])).code).toBe('55000');
      }finally{await db.exec('rollback');}
    });

    it('previews GPS defaults and commits the same hours in one trip acceptance', async () => {
      await db.exec('begin');
      try{
        const tasks=await q('select * from fin.trip_task_rows($1)',[trip]);
        const {task_id:task,job_id:job}=tasks[0];
        await q('insert into public.trip_jobs(trip_id,job_id,ord) values($1,$2,0) on conflict do nothing',[trip,job]);
        await finish();
        await saveTrack();
        const period=(a,b)=>({from:'2026-10-12T'+a+':00Z',to:'2026-10-12T'+b+':00Z'});
        const add=async(key,link,part,gps=[])=>{
          const e={version:1,algorithm:2,job_ids:link?[job]:[],gps_intervals:gps,recovery_parts:[{...part,key,side:'after',minutes:30}]};
          if(!link)e.origin={kind:'gps_idle'};
          return (await q(`insert into public.trip_stays(trip_id,job_id,service_order_id,stay_from,stay_to,minutes_raw,crew_ids,
             recovery_key,presence_evidence) values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
            [trip,link?job:null,link?task:null,gps[0]?.from||part.from,part.to,gps.length?30:0,[id(2),id(3)],key,e]))[0].id;
        };
        const work=await add('work',true,period('09:30','10:00'),[period('09:00','09:30')]);
        await add('idle',false,period('11:00','11:30'));
        await as(1);
        const review=async()=>(await q('select public.fin_gps_review_view($1) v',[trip]))[0].v;
        const v=await review();
        expect(v.counts).toMatchObject({total:2,open:0});
        expect(v.stays[0]).toMatchObject({id:work,status:'detected',automatic:true,decision:'task',minutes:60,split:{hours:1}});
        expect(v.stays[1]).toMatchObject({automatic:true,decision:'ignore'});
        const [{preview}]=await q('select public.fin_trip_accept_preview($1,0) preview',[trip]);
        expect(preview.stays_undecided).toBe(0);
        expect(preview.tasks.find(t=>t.task_id===task).hours).toBe(1);
        const accept='select public.fin_trip_accept($1,$2,0,$3,$4) result';
        const args=[op('accept'),trip,tasks.slice(1).map(t=>t.task_id),v.review_version];
        await db.exec('savepoint incomplete');
        const error=await fails(accept,[op('nozero'),trip,[],v.review_version]);
        await db.exec('rollback to savepoint incomplete');
        expect(error.message).toMatch(/нул|час|задани/i);
        expect((await review()).stays[0].status).toBe('detected');
        const result=await q(accept,args);
        expect(await q(accept,args)).toEqual(result);
        const final=await review();
        expect(final.settled).toBe(true);
        expect(final.stays[0]).toMatchObject({status:'approved',minutes:60,automatic:false});
        expect(final.stays[1].status).toBe('rejected');
        await db.exec('reset role');
        expect(await q('select hours::float8 from fin.task_presence where trip_id=$1',[trip])).toEqual([{hours:1},{hours:1}]);
      }finally{await db.exec('rollback');}
    },30000);
  });
});
