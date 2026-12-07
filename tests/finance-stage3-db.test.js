import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const file=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const golden=JSON.parse(readFileSync(new URL('./fixtures/finance-golden.json',import.meta.url),'utf8'));

describe('Stage 3 SQL migrations 3A (remove logist) and 3B (fin schema, catalogs, tariffs, terms)',()=>{
  let db;
  const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
  const as=async n=>{
    await db.exec('reset role');
    await q("select set_config('test.uid',$1,false)",[n?id(n):'']);
    await db.exec('set role authenticated');
  };
  const fails=async(sql,args=[])=>{
    let err=null;
    try{await q(sql,args);}catch(e){err=e;}
    expect(err,'Expected SQL statement to throw').toBeTruthy();
    return err;
  };

  beforeAll(async()=>{
    db=new PGlite();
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
      alter table jobs add column status public.job_status not null default 'open', add column owner_id uuid, add column curator_id uuid;
      alter table trips add column owner_id uuid, add column curator_id uuid, add column day_plan jsonb, add column mileage_logged numeric default 0;
      alter table settings add column repair_warranty_days integer default 90, add column tariffs jsonb default '{}', add column costs jsonb default '{"hour":350,"km":18,"day":360,"night":900}', add column tariff_profiles jsonb default '[]', add column currency text default 'грн', add column company_timezone text default 'Europe/Kyiv', add column day_start numeric default 7, add column day_end numeric default 16, add column tolerance_h numeric default 1;

      create table public.vehicles(id uuid primary key default gen_random_uuid(), name text, plate text, odometer numeric default 0);
      create table public.equipment(id uuid primary key default gen_random_uuid(), last_visit date, last_service date);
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
    const respSql=file('../supabase/migrations/20261004180339_entity_responsibility.sql');
    for(const fn of ['responsibility_access','responsibility_manager','order_access','record_status_intervention','responsibility_assign']){
      const pos=respSql.indexOf(`function dlight_private.${fn}(`)>=0?respSql.indexOf(`function dlight_private.${fn}(`):respSql.indexOf(`function public.${fn}(`);
      if(pos<0)continue;
      const start=respSql.lastIndexOf('create ',pos);
      await db.exec(respSql.slice(start,respSql.indexOf('$$;',pos)+3));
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
    await db.exec(file('../supabase/migrations/20261012135646_trip_track_presence_recovery.sql').split('CREATE OR REPLACE FUNCTION public.trip_detect_stays')[0]+'\ncommit;');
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

    const auditSql=file('../supabase/migrations/20261201120000_audit_hardening_and_performance.sql');
    const paStart=auditSql.indexOf('-- 6.5d planner_apply');
    const paEnd=auditSql.indexOf('end $$;',paStart)+'end $$;'.length;
    await db.exec(`do $$ begin\n${auditSql.slice(paStart,paEnd)}\n`);

    await db.exec(`
      do $$
      declare def text := pg_get_functiondef('public.trip_plan_save(uuid,integer,jsonb,uuid[],text,jsonb)'::regprocedure);
      begin
        def := replace(def, 'auth.uid() is null or coalesce(public.user_role(),'''') not in (''admin'',''logist'')',
          'auth.uid() is null or (p_trip is null and public.user_role() not in (''admin'',''logist'')) or (p_trip is not null and not dlight_private.responsibility_manager(''trip'',p_trip))');
        execute def;
      end $$;
    `);

    // Seed settings profiles + costs + catalog + backup payment_terms before Stage 2 cut
    await q("insert into profiles(id,full_name,role,active) values($1,'Админ','admin',true),($2,'Инженер','engineer',true)",[id(1),id(2)]);
    await q("insert into vehicles(id,name,plate,cost_per_km) values($1,'Gazel','AA1234BB',null),($2,'MAN','BB9999AA',24.50)",[id(70),id(71)]);
    await q("insert into clients(id,name,lat,lng,default_profile) values($1,'Агро Точка 1',50,30,'client'),($2,'База Точка 2',51,31,null)",[id(20),id(21)]);
    await q("insert into equipment(id) values($1)",[id(80)]);
    await q("insert into work_catalog(id,name,norm_hours,is_maintenance,warranty_eligible) values($1,'ТО-1',2,true,false),($2,'Ремонт узла',3,false,true)",[id(81),id(82)]);
    await q("insert into jobs(id,client_id,equipment_id,status,assigned_engineer,engineer_ids,scheduled_date) values($1,$2,$3,'open',$4,$5,'2026-12-01'),($6,$7,$3,'open',$4,$5,'2026-12-02')",[id(10),id(20),id(80),id(2),[id(2)],id(11),id(21)]);
    await q("insert into service_orders(id,title,job_id,status,work_mode,engineer_ids,lead_engineer,owner_id,curator_id) values($1,'Выездное задание',$2,'assigned','onsite',$3,$4,$5,$5),($6,'В депо',$7,'assigned','depot',$3,$4,$5,$5)",[id(30),id(10),[id(2)],id(2),id(1),id(31),id(11)]);
    await q("insert into service_order_jobs(order_id,job_id) values($1,$2),($3,$4)",[id(30),id(10),id(31),id(11)]);
    await q("insert into service_order_items(id,order_id,job_id,title,unit,planned_qty,done_qty,kind,work_catalog_id,billable) values($1,$2,$3,'ТО-1','ч',2,0,'work',$4,true),($5,$2,$3,'Ремонт узла','ч',3,0,'work',$6,false)",[id(40),id(30),id(10),id(81),id(41),id(82)]);

    await q(`
      update public.settings set
        costs = '{"km":18,"hour":350,"day":360,"night":900}'::jsonb,
        tariff_profiles = $1::jsonb
      where id = true
    `,[JSON.stringify([
      {id:'client',name:'Клієнт',def_paid:true,def_warranty:false,work_paid:{rate:1050},work_warr:{rate:400},work_depot:{rate:950},road:{km_rate:29,day_rate:900,night_rate:1500}},
      {id:'warranty-dept',name:'Гарантийный отдел',def_paid:false,def_warranty:true,work_paid:{rate:450},work_warr:{rate:0},work_depot:{rate:400},road:{km_rate:16,day_rate:360,night_rate:900}},
      {id:'service-legacy',name:'DLight | Відділ сервісу',def_paid:false,def_warranty:false,work_paid:{rate:650},work_warr:{rate:0},work_depot:{rate:600},road:{km_rate:20,day_rate:500,night_rate:1000},costs:{km:99,hour:888},materials_at_cost:true}
    ])]);

    // Backup payment_terms (Stage 1)
    await db.exec(`
      create schema finance_backup_20261204;
      create table finance_backup_20261204.dlight_private__payment_terms(
        scope text not null, owner_id uuid not null, subject text not null, terms jsonb not null
      );
    `);
    await q("insert into finance_backup_20261204.dlight_private__payment_terms values('job',$1,'',$2::jsonb),('work',$3,$4,$5::jsonb),('trip',$6,'',$7::jsonb)",[
      id(11), JSON.stringify({warranty:'paid',payer:'service-legacy'}),
      id(30), id(41), JSON.stringify({warranty:'warranty'}),
      id(50), JSON.stringify({warranty:'paid'})
    ]);

    // Unassigned tracks + telemetry points for unassigned_quote test
    await q("insert into public.unassigned_tracks(id,vehicle_id,started_at,last_ts,ended_at,state) values($1,$2,'2026-12-01T08:00:00Z','2026-12-01T08:02:00Z','2026-12-01T08:02:00Z','review'),($3,$4,'2026-12-01T09:00:00Z','2026-12-01T09:02:00Z','2026-12-01T09:02:00Z','review')",[
      id(90), id(70), id(91), id(71)
    ]);
    await q("insert into public.vehicle_telemetry_archive(vehicle_id,ts,lat,lng,speed,status) values($1,'2026-12-01T08:00:00Z',50.0,30.0,60,'moving'),($1,'2026-12-01T08:02:00Z',50.02,30.02,60,'moving'),($2,'2026-12-01T09:00:00Z',50.0,30.0,60,'moving'),($2,'2026-12-01T09:02:00Z',50.02,30.02,60,'moving')",[
      id(70), id(71)
    ]);

    // Apply Stage 2 M1 & M2 first
    await db.exec(file('../supabase/migrations/20261207100000_fin_stage2_m1_route_plan.sql'));
    await db.exec(file('../supabase/migrations/20261207100100_fin_stage2_m2_cut_legacy.sql'));
  }, 60000);

  afterAll(async()=>{await db?.close();});

  it('aborts migration 3A when a logist profile exists, then removes logist from enum, policies, and functions',async()=>{
    await db.exec('reset role');
    // Verify guard aborts cleanly inside rollback transaction when logist row exists
    await q("insert into profiles(id,full_name,role,active) values($1,'Временный логист','logist',false)",[id(99)]);
    let guardErr=null;
    try{
      await db.exec(file('../supabase/migrations/20261207110000_fin_stage3_remove_logist.sql'));
    }catch(e){guardErr=e;}
    try{await db.exec('rollback');}catch{}
    expect(String(guardErr)).toContain('logist');
    await q('delete from profiles where id=$1',[id(99)]);

    // Now apply Migration 3A cleanly
    await db.exec(file('../supabase/migrations/20261207110000_fin_stage3_remove_logist.sql'));

    const labels=(await q(`
      select e.enumlabel from pg_enum e join pg_type t on t.oid=e.enumtypid
      join pg_namespace n on n.oid=t.typnamespace
      where n.nspname='public' and t.typname='user_role' order by e.enumsortorder
    `)).map(r=>r.enumlabel);
    expect(labels).toEqual(['admin','engineer']);

    // Verify employee_org_save works with admin/engineer and rejects logist
    await as(1);
    await q("select public.employee_org_save($1,'Инженер обновлённый','engineer'::public.user_role,'Инженер',null)",[id(2)]);
    await fails("select public.employee_org_save($1,'X','logist'::public.user_role,'',null)",[id(2)]);
    await db.exec('reset role');
  });

  it('applies migration 3B, migrates data with Decisions #7/#8, drops settings cols, and blocks direct fin access',async()=>{
    await db.exec('reset role');
    await db.exec(file('../supabase/migrations/20261207110100_fin_stage3_schema_and_catalogs.sql'));

    // settings financial columns dropped
    const settingsCols=(await q("select column_name from information_schema.columns where table_schema='public' and table_name='settings'")).map(r=>r.column_name);
    expect(settingsCols).not.toContain('tariffs');
    expect(settingsCols).not.toContain('costs');
    expect(settingsCols).not.toContain('tariff_profiles');

    // Migrated tariff_profiles check ("Клієнт": 29 / 900 / 1500 / 1050)
    const profiles=await q('select * from fin.tariff_profiles order by name');
    const clientTp=profiles.find(p=>p.name==='Клієнт');
    expect(clientTp).toBeTruthy();
    expect(Number(clientTp.km_rate)).toBe(29);
    expect(Number(clientTp.day_rate)).toBe(900);
    expect(Number(clientTp.night_rate)).toBe(1500);
    expect(Number(clientTp.work_rate_paid)).toBe(1050);
    expect(clientTp.default_for_paid).toBe(true);

    // Client default_profile remapped from 'client' to UUID string
    const c1=(await q('select default_profile from public.clients where id=$1',[id(20)]))[0];
    expect(c1.default_profile).toBe(clientTp.id);

    // Company cost_rates single row migrated; legacy per-profile costs (99/888) ignored
    const rates=await q('select * from fin.cost_rates');
    expect(rates).toHaveLength(1);
    expect(Number(rates[0].km_cost)).toBe(18);
    expect(Number(rates[0].labor_cost)).toBe(350);
    expect(Number(rates[0].day_cost)).toBe(360);
    expect(Number(rates[0].night_cost)).toBe(900);

    // work_catalog migrated with crew_size=1 and labor_hours=norm_hours
    const wc=(await q('select * from fin.work_catalog where id=$1',[id(81)]))[0];
    expect(Number(wc.labor_hours)).toBe(2);
    expect(wc.crew_size).toBe(1);
    expect(Number(wc.norm_hours)).toBe(2);
    expect(wc.is_service).toBe(true);

    // payment_terms migrated for job & work (skipped trip)
    const pt=await q('select scope_kind::text, scope_id, warranty, payer_profile_id from fin.payment_terms order by scope_kind');
    expect(pt).toHaveLength(2);
    expect(pt.find(r=>r.scope_kind==='job'&&r.scope_id===id(11)).warranty).toBe(false);
    expect(pt.find(r=>r.scope_kind==='work'&&r.scope_id===id(41)).warranty).toBe(true);

    // Direct access to fin.* blocked for authenticated & anon
    await as(1);
    const rlsErr=await fails('select * from fin.tariff_profiles');
    expect(String(rlsErr)).toMatch(/permission denied/i);
    await db.exec('reset role');
  });

  it('implements catalog RPC with generated norm_hours, idempotency, revision lock, legacy mirror & field targets',async()=>{
    await as(1);
    // Golden norm examples: 12/2=6, 3/1=3, 10/3=3.333
    for(const ex of golden.catalog.norm_examples){
      const res=(await q("select public.fin_catalog_save($1, null, null, $2::jsonb) r",[
        `op-norm-${ex.labor_hours}-${ex.crew_size}`,
        JSON.stringify({name:`Норма ${ex.labor_hours}/${ex.crew_size}`,labor_hours:ex.labor_hours,crew_size:ex.crew_size,warranty_eligible:true})
      ]))[0].r;
      expect(Number(res.item.norm_hours)).toBe(ex.norm_hours);
    }

    const saved=(await q("select public.fin_catalog_save('op-cat-save-1', null, null, $1::jsonb) r",[
      JSON.stringify({name:'Калибровка датчика',labor_hours:10,crew_size:3,warranty_eligible:false,is_service:true})
    ]))[0].r;
    expect(Number(saved.item.norm_hours)).toBe(3.333);

    // Legacy public.work_catalog mirror synced
    await db.exec('reset role');
    const legacyRow=(await q('select name, norm_hours from public.work_catalog where id=$1',[saved.item.id]))[0];
    expect(legacyRow.name).toBe('Калибровка датчика');
    expect(Number(legacyRow.norm_hours)).toBe(3.333);

    // Replay same operation_id + payload returns cached result without bumping revision
    await as(1);
    const replay=(await q("select public.fin_catalog_save('op-cat-save-1', null, null, $1::jsonb) r",[
      JSON.stringify({name:'Калибровка датчика',labor_hours:10,crew_size:3,warranty_eligible:false,is_service:true})
    ]))[0].r;
    expect(replay.item.revision).toBe(1);

    // Different payload with same operation_id fails cleanly
    const conflictOp=await fails("select public.fin_catalog_save('op-cat-save-1', null, null, $1::jsonb)",[
      JSON.stringify({name:'Другая работа',labor_hours:10,crew_size:3})
    ]);
    expect(conflictOp.code).toBe('40001');

    // Update + stale revision check + field target validation
    const upd=(await q("select public.fin_catalog_save('op-cat-upd-1', $1::uuid, 1, $2::jsonb) r",[
      saved.item.id, JSON.stringify({name:'Калибровка v2',labor_hours:10,crew_size:3})
    ]))[0].r;
    expect(upd.item.revision).toBe(2);

    const staleErr=await fails("select public.fin_catalog_save('op-cat-upd-2', $1::uuid, 1, $2::jsonb)",[
      saved.item.id, JSON.stringify({name:'Stale',labor_hours:10,crew_size:3})
    ]);
    expect(staleErr.code).toBe('40001');
    expect(JSON.parse(staleErr.detail).code).toBe('revision_conflict');

    const fieldErr=await fails("select public.fin_catalog_save('op-cat-bad-1', null, null, $1::jsonb)",[
      JSON.stringify({name:'Плохие часы',labor_hours:0,crew_size:1})
    ]);
    expect(JSON.parse(fieldErr.detail).target).toBe('labor_hours');

    // Engineer can read list but cannot save
    await as(2);
    const catList=(await q('select public.fin_catalog_list(false) r'))[0].r;
    expect(catList.items.some(x=>x.id===saved.item.id)).toBe(true);
    const engErr=await fails("select public.fin_catalog_save('op-cat-eng-1', null, null, $1::jsonb)",[
      JSON.stringify({name:'Запрет',labor_hours:2,crew_size:1})
    ]);
    expect(engErr.code).toBe('42501');
    await db.exec('reset role');
  });

  it('enforces tariff default uniqueness and append-only cost_rates with target errors',async()=>{
    await as(1);
    const listBefore=(await q('select public.fin_tariffs_list(true) r'))[0].r;
    const prevPaid=listBefore.profiles.find(p=>p.default_for_paid);
    expect(prevPaid).toBeTruthy();

    // Creating new profile with default_for_paid moves flag off old profile atomically
    const newTp=(await q("select public.fin_tariff_save('op-tp-new-1', null, null, $1::jsonb) r",[
      JSON.stringify({name:'Договорной ВИП',km_rate:35,day_rate:1000,night_rate:1800,work_rate_paid:1400,work_rate_warranty:500,work_rate_depot:1200,materials_at_cost:false,default_for_paid:true,default_for_warranty:false})
    ]))[0].r;
    expect(newTp.item.default_for_paid).toBe(true);
    expect(newTp.view.profiles.filter(p=>p.default_for_paid)).toHaveLength(1);
    expect(newTp.view.profiles.find(p=>p.id===prevPaid.id).default_for_paid).toBe(false);

    // Restore Клієнт as default_for_paid (note revision was bumped to 2 when cleared!)
    const prevUpdated=newTp.view.profiles.find(p=>p.id===prevPaid.id);
    await q("select public.fin_tariff_save('op-tp-restore-1', $1::uuid, $2, $3::jsonb)",[
      prevUpdated.id, prevUpdated.revision,
      JSON.stringify({name:prevUpdated.name,km_rate:29,day_rate:900,night_rate:1500,work_rate_paid:1050,work_rate_warranty:400,work_rate_depot:950,default_for_paid:true})
    ]);

    // Cost rates append-only enforcement
    const crDupErr=await fails("select public.fin_cost_rates_save('op-cr-dup', '2026-01-01', $1::jsonb)",[
      JSON.stringify({km_cost:20,day_cost:400,night_cost:950,labor_cost:400})
    ]);
    expect(JSON.parse(crDupErr.detail).target).toBe('valid_from');

    const crOldErr=await fails("select public.fin_cost_rates_save('op-cr-old', '2025-12-31', $1::jsonb)",[
      JSON.stringify({km_cost:20,day_cost:400,night_cost:950,labor_cost:400})
    ]);
    expect(JSON.parse(crOldErr.detail).target).toBe('valid_from');

    const crOk=(await q("select public.fin_cost_rates_save('op-cr-new', '2026-06-01', $1::jsonb) r",[
      JSON.stringify({km_cost:22,day_cost:450,night_cost:1100,labor_cost:420})
    ]))[0].r;
    expect(Number(crOk.item.km_cost)).toBe(22);
    expect(crOk.view.cost_rates_history).toHaveLength(2);
    await db.exec('reset role');
  });

  it('resolves payment_terms across job->task->work->circle, handles warranty flip, resets & engineer redaction',async()=>{
    await as(1);
    const readJob10=(await q("select public.fin_terms_read('job',$1) r",[id(10)]))[0].r;
    expect(readJob10.warranty).toBe(false);
    expect(readJob10.payer_name).toBe('Клієнт');
    expect(readJob10.editable).toBe(true);
    expect(readJob10.hide_money).toBe(false);
    expect(Number(readJob10.effective_work_rate)).toBe(1050);

    // Job 10 has task 30 which has work 41 overridden to warranty -> exception listed
    expect(readJob10.exceptions.some(e=>e.scope_kind==='work'&&e.scope_id===id(41))).toBe(true);

    // Task 30 inherits from Job 10 ("Из заявки №...")
    const readTask30=(await q("select public.fin_terms_read('task',$1) r",[id(30)]))[0].r;
    expect(readTask30.origin_label).toMatch(/^Из заявки №\d+/);
    expect(readTask30.warranty).toBe(false);
    expect(readTask30.is_overridden).toBe(false);

    // Flip Task 30 to warranty=true without payer -> payer switches to default_for_warranty profile!
    const setTask30=(await q("select public.fin_terms_set('op-terms-1','task',$1,0,true,null,null,'Гарантия по акту') r",[id(30)]))[0].r;
    expect(setTask30.warranty).toBe(true);
    expect(setTask30.payer_name).toBe('Гарантийный отдел');
    expect(setTask30.is_overridden).toBe(true);

    // Reset Task 30 back to inherited (null, null, null) -> monotonic revision=2 and inherits Клієнт again
    const resetTask30=(await q("select public.fin_terms_set('op-terms-2','task',$1,1,null,null,null,'Вернули') r",[id(30)]))[0].r;
    expect(resetTask30.local.revision).toBe(2);
    expect(resetTask30.warranty).toBe(false);
    expect(resetTask30.payer_name).toBe('Клієнт');
    expect(resetTask30.is_overridden).toBe(false);

    // Direct call to internal fin.* by authenticated must be denied; schema owner executes internal circle resolution
    const finDirectErr=await fails('select fin.resolve_circle_terms($1,$2::uuid[],null) r',[id(30),[id(40)]]);
    expect(String(finDirectErr)).toMatch(/permission denied/i);

    await db.exec('reset role');
    // Circle on Task 30 with only paid work (40) -> inherits paid Клієнт; adding warranty work (41) switches circle to warranty!
    const paidCircle=(await q('select fin.resolve_circle_terms($1,$2::uuid[],null) r',[id(30),[id(40)]]))[0].r;
    expect(paidCircle.warranty).toBe(false);
    expect(paidCircle.payer_name).toBe('Клієнт');

    const warrCircle=(await q('select fin.resolve_circle_terms($1,$2::uuid[],null) r',[id(30),[id(40),id(41)]]))[0].r;
    expect(warrCircle.warranty).toBe(true);
    expect(warrCircle.warranty_source).toBe('circle_warranty_work');
    expect(warrCircle.payer_name).toBe('Гарантийный отдел');
    expect(warrCircle.origin_label).toBe('По гарантийной работе');

    // Depot task 31 on Job 11 (inherited payer service-legacy has depot rate 600) -> work_rate_depot applies
    await as(1);
    const readTask31=(await q("select public.fin_terms_read('task',$1) r",[id(31)]))[0].r;
    expect(Number(readTask31.effective_work_rate)).toBe(600);

    // Engineer reads task 30 without money & cannot mutate
    await as(2);
    const engTask=(await q("select public.fin_terms_read('task',$1) r",[id(30)]))[0].r;
    expect(engTask.hide_money).toBe(true);
    expect(engTask.editable).toBe(false);
    expect(engTask.effective_work_rate).toBeNull();
    expect(engTask.special_rate).toBeNull();
    const engSetErr=await fails("select public.fin_terms_set('op-tm-eng','task',$1,2,true,null,null,'x')",[id(30)]);
    expect(engSetErr.code).toBe('42501');

    // Also test unassigned_quote reads fin.cost_rates vs vehicles.cost_per_km
    await as(1);
    const quoteFallback=(await q('select dlight_private.unassigned_quote($1) r',[id(90)]))[0].r;
    // Track is 2026-12-01 -> matches 2026-06-01 rate of 22 km_cost
    expect(Number(quoteFallback.rate)).toBe(22);
    expect(Number(quoteFallback.cost)).toBeCloseTo(Number(quoteFallback.km)*22,2);

    const quoteVehicleOverride=(await q('select dlight_private.unassigned_quote($1) r',[id(91)]))[0].r;
    expect(Number(quoteVehicleOverride.rate)).toBe(24.5);
    await db.exec('reset role');
  });
});
