import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const file = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('Trip save and equipment carry-over guard regressions (20261217081000)', () => {
  let db;
  const q = async (sql, args = []) => (await db.query(sql, args)).rows;
  const as = async (n) => {
    await db.exec('reset role');
    await q("select set_config('test.uid', $1, false)", [n ? id(n) : '']);
    await db.exec('set role authenticated');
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
      alter table public.profiles add column full_name text, add column created_at timestamptz not null default now();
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
        add column mileage_logged numeric default 0,
        add column fact_km_source text;
      alter table settings
        add column repair_warranty_days integer default 90,
        add column tariffs jsonb default '{}',
        add column costs jsonb default '{"km":18,"hour":350,"day":360,"night":900}',
        add column tariff_profiles jsonb default '[]',
        add column currency text default 'грн',
        add column company_timezone text default 'Europe/Kyiv',
        add column day_start numeric default 7,
        add column day_end numeric default 16,
        add column tolerance_h numeric default 1,
        add column track_max_kmh numeric default 300,
        add column track_min_seconds integer default 60,
        add column depot_radius_m integer default 1000,
        add column depot_exit_margin_m integer default 100,
        add column depot_outside_minutes integer default 10;

      create table public.vehicles(id uuid primary key default gen_random_uuid(), name text, plate text, odometer numeric default 0, wialon_id text, cost_per_km numeric);
      create table public.equipment(
        id uuid primary key default gen_random_uuid(),
        client_id uuid references public.clients(id),
        model text,
        serial text,
        deleted_at timestamptz,
        last_visit date,
        last_service date
      );
      create table public.repair_warranties(id uuid primary key default gen_random_uuid(), equipment_id uuid, origin_job_id uuid, covers text, until date);
      create table public.work_catalog(
        id uuid primary key default gen_random_uuid(),
        name text, norm_hours numeric, is_maintenance boolean default false,
        warranty_eligible boolean default false, applicable_kinds text[],
        model_ids uuid[] default '{}', materials jsonb default '[]',
        procedure text default '', manuals jsonb default '[]'
      );
      create table public.job_works(
        id uuid primary key default gen_random_uuid(), job_id uuid, work_id uuid,
        hours numeric, materials jsonb, billable boolean, billable_reason text,
        revenue numeric, created_at timestamptz default now(), title text,
        revenue_override numeric, tariff_profile text, approved_at timestamptz, approved_by uuid
      );
      create table public.job_parts(
        id uuid primary key default gen_random_uuid(), job_id uuid, name text, sku text,
        unit text, qty numeric, price numeric, cost numeric, billable boolean default true,
        approved_at timestamptz, approved_by uuid, created_at timestamptz default now(), created_by uuid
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
      create or replace function public.trg_trip_odometer() returns trigger language plpgsql as $$ begin return new; end $$;
      create trigger trips_odometer before update of status on public.trips for each row execute function public.trg_trip_odometer();

      alter table vehicle_positions alter column id add generated by default as identity;
      alter table vehicle_positions
        add column vehicle_id uuid, add column speed numeric,
        add column status text, add column moving boolean, add column mileage numeric;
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
      create function public.record_equipment_service(
        p_equipment uuid, p_date date, p_hours numeric, p_job uuid, p_trip uuid, p_note text
      ) returns void language plpgsql as $$
      declare ok boolean;
      begin
        select exists(select 1 from public.jobs j where j.id = p_job and j.equipment_id = p_equipment) into ok;
      end $$;
    `);

    const ordered = [
      '20260922060059_trip_workbench',
      '20260923040807_service_orders',
      '20260923131435_request_task_trip_links',
      '20260923142916_trip_cost_allocation',
      '20260923153219_employee_org_structure',
      '20260923154823_stock_catalog',
      '20260923184850_service_order_material_snapshots',
      '20260923205517_restore_task_link_invariants',
      '20260923230626_legacy_finance_to_task_items',
      '20260923230641_legacy_finance_dualwrite',
      '20260924051759_carry_task_financial_snapshots',
      '20260924072037_task_work_financial_snapshots',
      '20260924074648_task_work_catalog_and_warranty',
      '20260924095729_request_write_rpc',
      '20260924112132_request_parts_write_rpc',
      '20260924114345_seed_task_request_access',
      '20260924122723_request_finance_canonical_write',
      '20260924131009_preserve_request_finance_approvals',
      '20260924135338_audited_request_finance_void',
      '20260924135441_index_request_finance_audit',
      '20260924135617_lock_voided_request_approvals',
      '20260924212623_preserve_legacy_task_finance_on_assignment',
      '20260927191955_service_order_deadline_requests',
      '20260927192658_block_task_closure_with_active_trips',
      '20260928045827_archive_legacy_trip_task_history',
      '20260928114946_sync_request_status_on_task_start',
      '20260928191920_preserve_started_request_on_stale_replay',
      '20260928223431_guard_legacy_manager_team_replay',
      '20260928230503_freeze_legacy_finance_on_active_task',
    ];
    for (const m of ordered) {
      await db.exec(file(`../supabase/migrations/${m}.sql`));
      if (m === '20260923040807_service_orders') {
        await db.exec('grant select on trips to authenticated;');
      }
    }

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
    await db.exec(`
      create function public.entity_finance_config(p_kind text, p_id uuid) returns jsonb language sql as $$ select '{}'::jsonb $$;
      create function public.entity_status_intervene(p_kind text, p_id uuid, p_status text, p_reason text)
      returns void language plpgsql security definer set search_path='' as $$
      begin
        if p_kind = 'job' then
          update public.jobs set status = p_status::public.job_status where id = p_id;
        end if;
      end $$;
    `);

    const postResp = [
      '20261004195344_independent_request_task_stages',
      '20261006061627_legacy_personal_schedule_read',
      '20261022110733_manager_task_organization',
      '20261006101607_unassigned_tracking_journal',
      '20261008174209_unassigned_track_merge',
      '20261027051721_canonical_planner_layouts',
      '20261029094806_planner_sequence_ergonomics',
      '20261029095701_planner_trip_auto_reset',
    ];
    for (const m of postResp) {
      await db.exec(file(`../supabase/migrations/${m}.sql`));
      if (m === '20261008174209_unassigned_track_merge') {
        await db.exec(`${file('../supabase/migrations/20261012135646_trip_track_presence_recovery.sql').split('CREATE OR REPLACE FUNCTION public.trip_detect_stays')[0]}\ncommit;`);
      }
    }
    await db.exec(`
      create or replace function public.register_equipment_visit(p_job uuid) returns void language sql as $$ select null $$;
      create or replace function public.register_repair_warranty(p_job uuid, p_days integer default null) returns date language sql as $$ select null::date $$;
      grant select, insert, update on public.jobs to authenticated;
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
    // Seed one historical pre-migration trip + shadow task + pre-migration job/task without equipment
    await q("insert into public.profiles(id, role, active, full_name) values ($1,'admin',true,'Диспетчер'),($2,'logist',true,'Логист'),($3,'engineer',true,'Инженер')", [id(1), id(2), id(3)]);
    await q("insert into public.clients(id, name, lat, lng) values ($1, 'Клиент 1', 50.0, 36.2)", [id(20)]);
    await q("insert into public.equipment(id, client_id, model, serial) values ($1,$3,'Манипулятор А','SN-1'),($2,$3,'Кран Б','SN-2')", [id(31), id(32), id(20)]);
    await q("insert into public.vehicles(id, name, plate) values ($1, 'Газель 1', 'AX1234AA')", [id(40)]);
    // Pre-migration job & task WITHOUT equipment + pre-migration trip that created a legacy shadow task
    await q("insert into public.jobs(id, client_id, notes) values ($1, $2, 'Старая заявка без техники')", [id(90), id(20)]);
    await q("insert into public.service_orders(id, job_id, title, status, work_mode) values ($1, $2, 'Старое задание без техники', 'draft', 'onsite')", [id(91), id(90)]);
    await q("insert into public.trips(id, vehicle_id, status, notes, created_by) values ($1, $2, 'planned', 'Исторический выезд', $3)", [id(92), id(40), id(1)]);
    await db.exec(file('../supabase/migrations/20261204184602_finance_backup.sql'));
    await db.exec(file('../supabase/migrations/20261205060219_finance_backup_legacy_summary.sql'));

    const finMigrations = [
      '20261207100000_fin_stage2_m1_route_plan',
      '20261207100100_fin_stage2_m2_cut_legacy',
      '20261207110100_fin_stage3_schema_and_catalogs',
      '20261207120000_fin_stage4_task_estimate',
      '20261207130000_fin_stage5_trip_circles',
      '20261209120000_fin_stage6_settlement',
      '20261210090000_fin_stage7_task_fact',
      '20261210110000_fin_stage8_review_queue',
      '20261210130000_fin_stage6b_gps_review',
      '20261211090000_fin_trip_link_sync',
      '20261211120000_fin_request_plan_fact',
      '20261211150000_fin_task_plan_fact',
      '20261212090000_fin_period_finance',
      '20261213192508_fin_audit_integrity',
      '20261213192637_fin_acceptance_guards',
      '20261215155409_linked_plan',
      '20261215160341_linked_review',
      '20261216090000_job_title',
      '20261216160000_task_trash',
      '20261216191922_equipment_carry',
      '20261217060139_flow_workflow',
      '20261217081000_fix_trip_save_and_equipment_guards',
      '20261217095500_fix_economics_plan_fact',
      '20261218060456_plan_fact_statistics',
      '20261219114322_related_fact_hours_km',
      '20261221140000_fin_task_summaries_person_hours',
    ];
    for (const m of finMigrations) {
      try {
        await db.exec(file(`../supabase/migrations/${m}.sql`));
      } catch (e) {
        throw new Error(`${m}: ${e.message}`);
      }
    }
    await db.exec(`
      insert into fin.tariff_profiles(id, name, active, default_for_paid, work_rate_paid)
      values ('00000000-0000-4000-8000-000000000501', 'Стандарт', true, true, 1000)
      on conflict do nothing;
      insert into fin.cost_rates(valid_from, labor_cost) values (current_date, 400);
    `);
  }, 60000);

  afterAll(async () => {
    await db?.close();
  });

  it('saves a new trip via trip_plan_save_tasks for both 1-machine and 2-machine requests without creating shadow or seed tasks', async () => {
    await as(1);
    const [{ jid: j1 }] = await q(
      "select (public.job_request_save_canonical(null, $1::jsonb)->>'job_id')::uuid as jid",
      [JSON.stringify({ client_id: id(20), equipment_id: id(31), equipment_ids: [id(31)], title: 'Одна машина' })],
    );
    const [{ jid: j2 }] = await q(
      "select (public.job_request_save_canonical(null, $1::jsonb)->>'job_id')::uuid as jid",
      [JSON.stringify({ client_id: id(20), equipment_id: id(31), equipment_ids: [id(31), id(32)], title: 'Две машины' })],
    );
    const [{ oid: o1 }] = await q(
      "select public.service_order_save_one(null, null, $1::jsonb, $2, '[]'::jsonb) as oid",
      [JSON.stringify({ title: 'ТО-1', work_mode: 'onsite', date_from: '2026-12-18', date_to: '2026-12-18', lead_engineer: id(3), engineer_ids: [id(3)], equipment_id: id(31) }), j1],
    );
    const [{ oid: o2 }] = await q(
      "select public.service_order_save_one(null, null, $1::jsonb, $2, '[]'::jsonb) as oid",
      [JSON.stringify({ title: 'Ремонт крана', work_mode: 'onsite', date_from: '2026-12-18', date_to: '2026-12-18', lead_engineer: id(3), engineer_ids: [id(3)], equipment_id: id(32) }), j2],
    );

    const beforeOrders = await q('select count(*)::int as n from public.service_orders');
    const [{ tid }] = await q(
      "select public.trip_plan_save_tasks(null, 0, $1::jsonb, $2::uuid[], 'Создание выезда', null) as tid",
      [JSON.stringify({ date_from: '2026-12-18', date_to: '2026-12-18', vehicle_id: id(40), lead_engineer: id(3), engineer_ids: [id(3)], status: 'planned', notes: 'Новый выезд' }), [o1, o2]],
    );
    expect(tid).toBeTruthy();

    await db.exec('reset role');
    const afterOrders = await q('select count(*)::int as n from public.service_orders');
    expect(afterOrders[0].n).toBe(beforeOrders[0].n);

    const [trip] = await q('select service_order_id from public.trips where id = $1', [tid]);
    expect(trip.service_order_id).toBeNull();

    const links = await q('select order_id, link_source from public.trip_service_orders where trip_id = $1 order by ordinal', [tid]);
    expect(links).toEqual([
      { order_id: o1, link_source: 'dispatcher' },
      { order_id: o2, link_source: 'dispatcher' },
    ]);
    expect(await q('select id from public.service_orders where legacy_trip_id = $1', [tid])).toHaveLength(0);
    expect(await q('select id from public.service_orders where seed_request_id = $1', [j2])).toHaveLength(0);

    await as(1);
    const [{ ov: tripOv }] = await q("select public.fin_flow_overview('trip', $1) as ov", [tid]);
    expect(tripOv.tasks.map((t) => t.id).sort()).toEqual([o1, o2].sort());
    const [{ ov: jobOv }] = await q("select public.fin_flow_overview('job', $1) as ov", [j2]);
    expect(jobOv.trips.map((t) => t.id)).toContain(tid);
  });

  it('excludes historical legacy shadow tasks from fin.machine_queue while keeping real pre-migration records', async () => {
    await db.exec('reset role');
    const shadows = await q('select id from public.service_orders where legacy_trip_id = $1', [id(92)]);
    expect(shadows).toHaveLength(1);

    const [{ q: queue }] = await q('select fin.machine_queue() as q');
    expect(queue.some((item) => item.id === shadows[0].id)).toBe(false);
    expect(queue.every((item) => item.client_id !== null)).toBe(true);
    expect(queue.some((item) => item.kind === 'job' && item.id === id(90))).toBe(true);
    expect(queue.some((item) => item.kind === 'order' && item.id === id(91))).toBe(true);

    await as(1);
    const [{ alerts }] = await q('select public.fin_flow_alerts() as alerts');
    expect(alerts.machines).toBe(queue.length);
  });

  it('permits trashing, restoring, and cancelling pre-migration tasks and jobs without equipment', async () => {
    await as(1);
    // Moving pre-migration task to trash and restoring it must succeed
    await q('select public.service_order_trash($1)', [id(91)]);
    const bin = await q('select id, deleted_status from public.trash_orders()');
    expect(bin).toContainEqual({ id: id(91), deleted_status: 'draft' });
    await q("select public.trash_restore('orders', $1)", [id(91)]);

    // Advancing a pre-migration task without equipment to assigned must still be blocked
    await db.exec('reset role');
    const [{ revision }] = await q('select revision from public.service_orders where id = $1', [id(91)]);
    const advanceErr = await fails("update public.service_orders set status = 'assigned' where id = $1", [id(91)]);
    expect(advanceErr.message).toContain('Укажите технику задания до смены стадии');

    // Cancelling pre-migration task via RPC and cancelling pre-migration job must succeed
    await as(1);
    await q("select public.service_order_transition($1, $2, 'cancelled', 'Неактуально')", [id(91), revision]);
    await q("update public.jobs set status = 'cancelled' where id = $1", [id(90)]);

    await db.exec('reset role');
    const [{ q: queue }] = await q('select fin.machine_queue() as q');
    expect(queue.some((item) => item.id === id(90) || item.id === id(91))).toBe(false);
  });

  it('writes off carry-over balances when cancelling a request via fin_job_finish and request_finance_save', async () => {
    const createJobWithRemainder = async (title) => {
      await as(1);
      const [{ jid }] = await q(
        "select (public.job_request_save_canonical(null, $1::jsonb)->>'job_id')::uuid as jid",
        [JSON.stringify({ client_id: id(20), equipment_id: id(31), equipment_ids: [id(31)], title })],
      );
      await db.exec('reset role');
      const [{ oid }] = await q(
        "insert into public.service_orders(job_id, equipment_id, title, work_mode) values ($1, $2, 'Депо', 'depot') returning id as oid",
        [jid, id(31)],
      );
      await q('insert into fin.task_fact_state(task_id, depot_accepted) values ($1, true)', [oid]);
      const [{ wid }] = await q(
        "insert into fin.task_works(task_id, title, labor_hours, norm_hours, crew_size, status) values ($1, 'Насос', 4, 4, 1, 'planned') returning id as wid",
        [oid],
      );
      const [{ fid }] = await q('insert into fin.work_facts(task_id, work_id) values ($1, $2) returning id as fid', [oid, wid]);
      await q('insert into fin.work_fact_hours values ($1, $2, 1.5)', [fid, id(1)]);
      await as(1);
      await q('select public.fin_task_close($1, $2, null, 0)', [`close-${title}`, oid]);
      return { jid, wid };
    };

    // Path A: fin_job_finish(..., 'cancelled')
    const a = await createJobWithRemainder('CancelA');
    const bareCancelErr = await fails("update public.jobs set status = 'cancelled' where id = $1", [a.jid]);
    expect(bareCancelErr.message).toContain('Остались работы');
    await q("select public.fin_job_finish($1, $2::uuid[], 'Клиент отменил заявку', null, 'cancelled')", [a.jid, [a.wid]]);
    await db.exec('reset role');
    expect((await q('select status from public.jobs where id = $1', [a.jid]))[0].status).toBe('cancelled');
    expect((await q('select off_reason from fin.work_carry where source_id = $1', [a.wid]))[0].off_reason).toBe('Клиент отменил заявку');

    // Path B: job_request_save_canonical with status='cancelled' + writeoff_ids
    const b = await createJobWithRemainder('CancelB');
    await as(1);
    await q(
      'select public.job_request_save_canonical($1, $2::jsonb)',
      [b.jid, JSON.stringify({
        client_id: id(20),
        equipment_id: id(31),
        equipment_ids: [id(31)],
        title: 'CancelB',
        status: 'cancelled',
        writeoff_ids: [b.wid],
        writeoff_reason: 'Отмена через карточку',
      })],
    );
    await db.exec('reset role');
    expect((await q('select status from public.jobs where id = $1', [b.jid]))[0].status).toBe('cancelled');
    expect((await q('select off_reason from fin.work_carry where source_id = $1', [b.wid]))[0].off_reason).toBe('Отмена через карточку');
  });

  it('preserves all original tests/equipment-carry.sql invariants on top of the hotfix migration', async () => {
    await db.exec('reset role');
    await q("select set_config('test.uid', $1, false)", [id(777)]);
    const body = file('./equipment-carry.sql').replace(/^\s*begin;\s*/im, '').replace(/\s*rollback;\s*$/im, '');
    await db.exec('begin');
    try {
      await db.exec('alter table public.service_orders alter column number set generated by default; delete from fin.work_carry; delete from fin.tariff_profiles; delete from fin.cost_rates;');
      await db.exec(body);
    } finally {
      await db.exec('rollback');
    }
  });

  it('reflects manual revenue_override across task, request, and overview plan-fact and clamps carry-over bill >= 0', async () => {
    await as(1);
    const [{ jid }] = await q(
      "select (public.job_request_save_canonical(null, $1::jsonb)->>'job_id')::uuid as jid",
      [JSON.stringify({ client_id: id(20), equipment_id: id(31), equipment_ids: [id(31)], title: 'Override test' })],
    );
    const [{ oid }] = await q(
      "select public.service_order_save_one(null, null, $1::jsonb, $2, '[]'::jsonb) as oid",
      [JSON.stringify({ title: 'Депо override', work_mode: 'depot', date_from: '2026-12-20', date_to: '2026-12-20', lead_engineer: id(3), engineer_ids: [id(3)], equipment_id: id(31) }), jid],
    );
    await db.exec('reset role');
    const [{ id: w1 }] = await q(
      "insert into fin.task_works(task_id, title, labor_hours, crew_size, norm_hours, position) values ($1, 'Основная', 4, 1, 4, 1) returning id",
      [oid],
    );
    const [{ id: w2 }] = await q(
      "insert into fin.task_works(task_id, title, labor_hours, crew_size, norm_hours, position) values ($1, 'Гарантийная', 2, 1, 2, 2) returning id",
      [oid],
    );
    const [{ id: w3 }] = await q(
      "insert into fin.task_works(task_id, title, labor_hours, crew_size, norm_hours, position) values ($1, 'Фикс 0ч', 3, 1, 3, 3) returning id",
      [oid],
    );
    await q('insert into fin.task_work_crew(work_id, profile_id) values ($1,$4),($2,$4),($3,$4)', [w1, w2, w3, id(3)]);
    await q("insert into fin.payment_terms(scope_kind, scope_id, warranty) values ('work', $1, true)", [w2]);

    await as(1);
    const [{ ts: ts0 }] = await q('select public.fin_task_summaries(array[$1::uuid]) as ts', [oid]);
    expect(ts0.items[oid].depot_accepted).toBe(false);
    expect(ts0.items[oid].fact_hours_by_person).toEqual({});
    // 1) revenue_override > plan (6500 > 4000), warranty override (2500 on 0 plan), 0-hour done work (3000)
    await q("select public.fin_work_fact_save('op-ov-0001', $1, null, $2::jsonb, '[]'::jsonb, 0, null)", [
      oid,
      JSON.stringify([
        { work_id: w1, done: false, hours: { [id(3)]: 2 }, revenue_override: 6500, reason: 'Доп согласование' },
        { work_id: w2, done: true, hours: { [id(3)]: 1 }, revenue_override: 2500, reason: 'Сверх гарантии' },
        { work_id: w3, done: true, hours: {}, revenue_override: null, reason: null },
      ]),
    ]);
    const [{ ev: ev1 }] = await q('select public.fin_task_economics_view($1) as ev', [oid]);
    const [{ rv: rv1 }] = await q('select public.fin_request_view($1) as rv', [jid]);
    const [{ ov: ov1 }] = await q("select public.fin_flow_overview('order', $1) as ov", [oid]);
    expect(ev1.plan_fact.works[0].fact.income).toBe(6500);
    expect(ev1.plan_fact.works[1].fact.income).toBe(2500);
    expect(ev1.plan_fact.works[2].fact.income).toBe(3000);
    expect(ev1.economics.fact.labor_revenue).toBe(12000);
    expect(rv1.plan_fact.fact.labor_revenue).toBe(12000);
    expect(ov1.fact.income).toBe(12000);
    const [{ ts: ts1 }] = await q('select public.fin_task_summaries(array[$1::uuid]) as ts', [oid]);
    expect(ts1.items[oid].depot_accepted).toBe(true);
    expect(Number(ts1.items[oid].fact_hours_by_person[id(3)])).toBe(3);

    // 2) Discount & zero override with done=true must stay exact, and unchecking 0h done removes its fact
    await q("select public.fin_work_fact_save('op-ov-0002', $1, null, $2::jsonb, '[]'::jsonb, 1, null)", [
      oid,
      JSON.stringify([
        { work_id: w1, done: true, hours: { [id(3)]: 2 }, revenue_override: 1500, reason: 'Скидка' },
        { work_id: w2, done: true, hours: { [id(3)]: 1 }, revenue_override: 0, reason: 'Без доплаты' },
        { work_id: w3, done: false, hours: {}, revenue_override: null, reason: null },
      ]),
    ]);
    const [{ ev: ev2 }] = await q('select public.fin_task_economics_view($1) as ev', [oid]);
    expect(ev2.plan_fact.works[0].fact.income).toBe(1500);
    expect(ev2.plan_fact.works[1].fact.income).toBe(0);
    expect(ev2.plan_fact.works[2].fact).toBeNull();
    expect(ev2.economics.fact.labor_revenue).toBe(1500);

    // 3) Closing with unfinished w1 where revenue_override=6500 > price=4000 must succeed with carry bill = 0
    await q("select public.fin_work_fact_save('op-ov-0003', $1, null, $2::jsonb, '[]'::jsonb, 2, null)", [
      oid,
      JSON.stringify([
        { work_id: w1, done: false, hours: { [id(3)]: 2 }, revenue_override: 6500, reason: 'Аванс сверх плана' },
        { work_id: w2, done: true, hours: { [id(3)]: 1 }, revenue_override: 0, reason: null },
        { work_id: w3, done: true, hours: {}, revenue_override: null, reason: null },
      ]),
    ]);
    await q("select public.fin_task_close('op-ov-close', $1, null, 3)", [oid]);
    await db.exec('reset role');
    const [carry] = await q('select hours, bill, base_bill from fin.work_carry where source_id = $1', [w1]);
    expect(Number(carry.hours)).toBe(2);
    expect(Number(carry.bill)).toBe(0);
    expect(Number(carry.base_bill)).toBe(0);
  });

  it('deducts carried plans in fin_period_finance and excludes cancelled trips from fin.task_economics fact', async () => {
    await as(1);
    const [{ jid }] = await q(
      "select (public.job_request_save_canonical(null, $1::jsonb)->>'job_id')::uuid as jid",
      [JSON.stringify({ client_id: id(20), equipment_id: id(32), equipment_ids: [id(32)], title: 'Period carry test' })],
    );
    const [{ oid: o1 }] = await q(
      "select public.service_order_save_one(null, null, $1::jsonb, $2, '[]'::jsonb) as oid",
      [JSON.stringify({ title: 'Выезд 1', work_mode: 'onsite', date_from: '2026-11-10', date_to: '2026-11-10', lead_engineer: id(3), engineer_ids: [id(3)], equipment_id: id(32) }), jid],
    );
    await db.exec('reset role');
    const [{ id: w1 }] = await q(
      "insert into fin.task_works(task_id, title, labor_hours, crew_size, norm_hours, position) values ($1, 'Работа период', 4, 1, 4, 1) returning id",
      [o1],
    );
    await q('insert into fin.task_work_crew(work_id, profile_id) values ($1, $2)', [w1, id(3)]);
    const [{ id: m1 }] = await q(
      "insert into fin.task_materials(task_id, work_id, title, unit, qty_plan, sale_price, unit_cost) values ($1, $2, 'Сальник', 'шт', 2, 300, 180) returning id",
      [o1, w1],
    );

    await as(1);
    const [{ tid: t1 }] = await q(
      "select public.trip_plan_save_tasks(null, 0, $1::jsonb, $2::uuid[], 'План 1', null) as tid",
      [JSON.stringify({ date_from: '2026-11-10', date_to: '2026-11-10', vehicle_id: id(40), lead_engineer: id(3), engineer_ids: [id(3)], status: 'planned', route_plan: { km: 100 } }), [o1]],
    );
    await db.exec('reset role');
    const [c1] = await q('select id from fin.trip_circles where trip_id = $1 and task_id = $2', [t1, o1]);
    await q('insert into fin.trip_circle_works(circle_id, work_id) values ($1, $2) on conflict do nothing', [c1.id, w1]);
    await q('update fin.trip_circles set route_km = 100, duration_hours = 4, income_km = 2500, income_total = 2500, share_km_pct = 100, share_duration_pct = 100, cost_km = 1500, cost_total = 1500 where id = $1', [c1.id]);
    await q(`insert into fin.trip_settlements(trip_id, fact_km, fact_days, fact_nights, people_count, fact_cost, income_delta, accepted_by)
      values ($1, 100, 1, 0, 1, '{"km":1500,"per_diem":0,"lodging":0,"total":1500}'::jsonb, '{}'::jsonb, $2)`, [t1, id(1)]);
    await q('insert into fin.task_presence(trip_id, task_id, profile_id, hours) values ($1, $2, $3, 2)', [t1, o1, id(3)]);

    await as(1);
    await q("select public.fin_work_fact_save('op-per-0001', $1, $2, $3::jsonb, $4::jsonb, 0, null)", [
      o1, t1,
      JSON.stringify([{ work_id: w1, done: false, hours: { [id(3)]: 2 }, revenue_override: null, reason: null }]),
      JSON.stringify([{ material_id: m1, work_id: w1, qty: 1 }]),
    ]);
    await q("select public.fin_task_close('op-per-close1', $1, 'Перенос', 1)", [o1]);

    // Second task picks up carried 2h + 1 material
    const [{ oid: o2 }] = await q(
      "select public.service_order_save_one(null, null, $1::jsonb, $2, '[]'::jsonb) as oid",
      [JSON.stringify({ title: 'Выезд 2', work_mode: 'onsite', date_from: '2026-11-11', date_to: '2026-11-11', lead_engineer: id(3), engineer_ids: [id(3)], equipment_id: id(32) }), jid],
    );
    const [{ tid: t2 }] = await q(
      "select public.trip_plan_save_tasks(null, 0, $1::jsonb, $2::uuid[], 'План 2', null) as tid",
      [JSON.stringify({ date_from: '2026-11-11', date_to: '2026-11-11', vehicle_id: id(40), lead_engineer: id(3), engineer_ids: [id(3)], status: 'planned', route_plan: { km: 100 } }), [o2]],
    );
    await db.exec('reset role');
    const [{ id: w2 }] = await q('select id from fin.task_works where task_id = $1', [o2]);
    const [{ id: m2 }] = await q('select id from fin.task_materials where task_id = $1', [o2]);
    const [c2] = await q('select id from fin.trip_circles where trip_id = $1 and task_id = $2', [t2, o2]);
    await q('insert into fin.trip_circle_works(circle_id, work_id) values ($1, $2) on conflict do nothing', [c2.id, w2]);
    await q('update fin.trip_circles set route_km = 100, duration_hours = 2, income_km = 2500, income_total = 2500, share_km_pct = 100, share_duration_pct = 100, cost_km = 1500, cost_total = 1500 where id = $1', [c2.id]);
    await q(`insert into fin.trip_settlements(trip_id, fact_km, fact_days, fact_nights, people_count, fact_cost, income_delta, accepted_by)
      values ($1, 100, 1, 0, 1, '{"km":1500,"per_diem":0,"lodging":0,"total":1500}'::jsonb, '{}'::jsonb, $2)`, [t2, id(1)]);
    await q('insert into fin.task_presence(trip_id, task_id, profile_id, hours) values ($1, $2, $3, 2)', [t2, o2, id(3)]);

    await as(1);
    await q("select public.fin_work_fact_save('op-per-0002', $1, $2, $3::jsonb, $4::jsonb, 0, null)", [
      o2, t2,
      JSON.stringify([{ work_id: w2, done: true, hours: { [id(3)]: 2 }, revenue_override: null, reason: null }]),
      JSON.stringify([{ material_id: m2, work_id: w2, qty: 1 }]),
    ]);
    await q("select public.fin_task_close('op-per-close2', $1, null, 1)", [o2]);

    const [{ pf }] = await q("select public.fin_period_finance('2026-11-01', '2026-11-30', null) as pf");
    // No double counting of carried work (4000, not 6000) or carried material (600, not 900)
    expect(pf.plan.work).toBe(4000);
    expect(pf.plan.labor).toBe(1600);
    expect(pf.plan.parts).toBe(600);
    expect(pf.plan.parts_cost).toBe(360);
    expect(pf.plan.road).toBe(5000);
    expect(pf.fact.work).toBe(4000);
    expect(pf.fact.parts).toBe(600);
    expect(pf.fact.road).toBe(5000);
    expect(pf.tasks).toHaveLength(pf.tasks_total);
    expect(pf.trips).toHaveLength(pf.trips_total);
    for(const side of ['plan','fact']){
      const total=(list,key)=>list.reduce((n,r)=>n+Number(r[side]?.[key]||0),0);
      for(const k of ['work','labor','parts','parts_cost'])expect(total(pf.tasks,k)).toBeCloseTo(pf[side][k],2);
      const splits=pf.trips.flatMap(t=>t.parts);
      expect(total(splits,'income')).toBeCloseTo(pf[side].road,2);
      expect(total(splits,'cost')).toBeCloseTo(pf[side].travel_cost,2);
    }
    await as(3);
    const [{ov}]=await q("select public.fin_flow_overview('order', $1) as ov",[o2]);
    expect(ov.progress[0].works[0].fact).toBeGreaterThanOrEqual(0);
    expect(ov.progress[0].trips).not.toHaveLength(0);
    expect(JSON.stringify(ov.progress)).not.toMatch(/cost|income|price|revenue|labor|amount|rate/);
    await fails("select public.fin_period_finance('2026-11-01','2026-11-30',null)");
    await as(1);

    // Cancelling a settled trip must also remove its transport fact from live fin.task_economics
    const [{ oid: o3 }] = await q(
      "select public.service_order_save_one(null, null, $1::jsonb, $2, '[]'::jsonb) as oid",
      [JSON.stringify({ title: 'Отмена выезда', work_mode: 'onsite', date_from: '2026-11-12', date_to: '2026-11-12', lead_engineer: id(3), engineer_ids: [id(3)], equipment_id: id(32) }), jid],
    );
    const [{ tid: t3 }] = await q(
      "select public.trip_plan_save_tasks(null, 0, $1::jsonb, $2::uuid[], 'План 3', null) as tid",
      [JSON.stringify({ date_from: '2026-11-12', date_to: '2026-11-12', vehicle_id: id(40), lead_engineer: id(3), engineer_ids: [id(3)], status: 'planned', route_plan: { km: 50 } }), [o3]],
    );
    await db.exec('reset role');
    await q('update fin.trip_circles set route_km = 50, duration_hours = 1, income_km = 1200, income_total = 1200, share_km_pct = 100, share_duration_pct = 100, cost_km = 800, cost_total = 800 where trip_id = $1 and task_id = $2', [t3, o3]);
    await q(`insert into fin.trip_settlements(trip_id, fact_km, fact_days, fact_nights, people_count, fact_cost, income_delta, accepted_by)
      values ($1, 50, 1, 0, 1, '{"km":800,"per_diem":0,"lodging":0,"total":800}'::jsonb, '{}'::jsonb, $2)`, [t3, id(1)]);
    await q("update public.trips set status = 'cancelled' where id = $1", [t3]);

    await as(1);
    const [{ ev: ev3 }] = await q('select public.fin_task_economics_view($1) as ev', [o3]);
    expect(ev3.economics.fact.transport_income).toBe(0);
    expect(ev3.economics.fact.transport_cost).toBe(0);
    expect(ev3.plan_fact.trips).toHaveLength(0);
  });
});
