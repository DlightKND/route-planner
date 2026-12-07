import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const file=p=>readFileSync(new URL(p,import.meta.url),'utf8');

describe('Stage 2 SQL migrations M1 (route_plan) and M2 (legacy finance cut)',()=>{
  let db;
  const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
  const as=async n=>{
    await db.exec('reset role');
    await q("select set_config('test.uid',$1,false)",[n?id(n):'']);
    await db.exec('set role authenticated');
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
      create function public.is_staff() returns boolean language sql stable security definer set search_path=public as $$ select public.user_role() is not null $$;
      create function public.is_owner_or_mgr(p_owner uuid) returns boolean language sql stable as $$ select public.user_role() in ('admin','logist') or p_owner=auth.uid() $$;
      alter function job_point(uuid) set search_path=public;

      alter table profiles add column full_name text;
      alter table clients add column default_profile text, add column phone text, add column contact_person text, add column is_base boolean default false, add column deleted_at timestamptz;
      alter table jobs add column status public.job_status not null default 'open', add column owner_id uuid, add column curator_id uuid;
      alter table trips add column owner_id uuid, add column curator_id uuid, add column day_plan jsonb, add column mileage_logged numeric default 0;
      alter table settings add column repair_warranty_days integer default 90, add column tariffs jsonb default '{}', add column costs jsonb default '{"hour":750,"km":10}', add column tariff_profiles jsonb default '[]', add column currency text default 'грн', add column company_timezone text default 'Europe/Kyiv', add column day_start numeric default 7, add column day_end numeric default 16, add column tolerance_h numeric default 1;

      create table public.vehicles(id uuid primary key default gen_random_uuid(), name text, plate text, odometer numeric default 0);
      create table public.equipment(id uuid primary key default gen_random_uuid(), last_visit date, last_service date);
      create table public.repair_warranties(id uuid primary key default gen_random_uuid(), equipment_id uuid, origin_job_id uuid, covers text, until date);
      create table public.work_catalog(id uuid primary key default gen_random_uuid(), name text, norm_hours numeric, is_maintenance boolean default false, warranty_eligible boolean default false, applicable_kinds text[]);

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
    for(const fn of ['responsibility_access','responsibility_manager','order_access','record_status_intervention']){
      const pos=respSql.indexOf(`function dlight_private.${fn}(`);
      if(pos<0)continue;
      const start=respSql.lastIndexOf('create ',pos);
      await db.exec(respSql.slice(start,respSql.indexOf('$$;',pos)+3));
    }
    await db.exec(`create function public.entity_finance_config(p_kind text,p_id uuid) returns jsonb language sql as $$ select '{}'::jsonb $$;`);
    await db.exec(file('../supabase/migrations/20261004195344_independent_request_task_stages.sql'));
    await db.exec(file('../supabase/migrations/20261006061627_legacy_personal_schedule_read.sql'));

    // Prepare unassigned_tracks + recovery/tracking prerequisites for M2 patched RPCs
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
    await db.exec(file('../supabase/migrations/20261012135646_trip_track_presence_recovery.sql').split('CREATE OR REPLACE FUNCTION public.trip_detect_stays')[0]+'\ncommit;');
    await db.exec(file('../supabase/migrations/20261027051721_canonical_planner_layouts.sql'));
    await db.exec(file('../supabase/migrations/20261029094806_planner_sequence_ergonomics.sql'));
    await db.exec(file('../supabase/migrations/20261029095701_planner_trip_auto_reset.sql'));

    // Minimal stubs needed by later order/gps migrations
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

    // Patch trip_plan_save manager check like entity_responsibility did
    await db.exec(`
      do $$
      declare def text := pg_get_functiondef('public.trip_plan_save(uuid,integer,jsonb,uuid[],text,jsonb)'::regprocedure);
      begin
        def := replace(def, 'auth.uid() is null or coalesce(public.user_role(),'''') not in (''admin'',''logist'')',
          'auth.uid() is null or (p_trip is null and public.user_role() not in (''admin'',''logist'')) or (p_trip is not null and not dlight_private.responsibility_manager(''trip'',p_trip))');
        execute def;
      end $$;
    `);

    // Seed realistic data before Stage 2 M1 + M2
    await q("insert into profiles values($1,'admin',true),($2,'engineer',true)",[id(1),id(2)]);
    await q("insert into vehicles(id,name,plate,odometer) values($1,'Gazel','AA1234BB',10000)",[id(70)]);
    await q("insert into clients(id,name,lat,lng) values($1,'Агро',50,30)",[id(20)]);
    await q("insert into equipment(id) values($1)",[id(80)]);
    await q("insert into work_catalog(id,name,norm_hours,is_maintenance) values($1,'ТО-1',2,true),($2,'Ремонт узла',3,false)",[id(81),id(82)]);
    await q("insert into jobs(id,client_id,equipment_id,status,assigned_engineer,engineer_ids,scheduled_date) values($1,$2,$3,'open',$4,$5,'2026-12-01')",[id(10),id(20),id(80),id(2),[id(2)]]);
    await q("insert into service_orders(id,title,job_id,status,engineer_ids,lead_engineer) values($1,'ТО',$2,'completed',$3,$4)",[id(30),id(10),[id(2)],id(2)]);
    await q("insert into service_order_jobs(order_id,job_id) values($1,$2)",[id(30),id(10)]);
    await q("insert into service_order_items(id,order_id,job_id,title,unit,planned_qty,done_qty,kind,work_catalog_id,billable) values($1,$2,$3,'ТО-1','ч',2,2,'work',$4,false),($5,$2,$3,'Ремонт узла','ч',3,3,'work',$6,true)",[id(40),id(30),id(10),id(81),id(41),id(82)]);

    // Trip 50: normal unstarted trip with plan_econ_snapshot
    await q("insert into trips(id,vehicle_id,status,date_from,date_to,lead_engineer,engineer_ids,owner_id,curator_id,econ_snapshot,plan_econ_snapshot,tariffs_snapshot) values($1,$2,'planned','2026-12-02','2026-12-02',$3,$4,$5,$5,$6,$7,$8)",[
      id(50),id(70),id(2),[id(2)],id(1),
      {km:100,driveH:2,legs:[{a:'A',b:'B',h:1},{a:'B',b:'A',h:1}],revenue:5000},
      {km:120,driveH:2.5,legs:[{a:'A',b:'B',h:1.25},{a:'B',b:'A',h:1.25}],revenue:6000},
      {costs:{hour:750,km:10}}
    ]);
    // Trip 51: started trip with plan_econ_snapshot='{}' (empty JSON object edge case!) & finished_at nullable
    await q("insert into trips(id,vehicle_id,status,date_from,date_to,started_at,finished_at,fact_km,econ_snapshot,plan_econ_snapshot,route_stops) values($1,$2,'finished','2026-11-15','2026-11-15','2026-11-15T06:00:00Z','2026-11-15T14:00:00Z',null,$3,'{}',$4)",[
      id(51),id(70),
      {km:145,driveH:2.5,legs:[{a:'50.00000,30.00000',b:'50.50000,30.50000',h:1.25},{a:'50.50000,30.50000',b:'50.00000,30.00000',h:1.25}],revenue:9999},
      [{type:'start',lat:50,lng:30,name:'Депо'},{type:'job',lat:50.5,lng:30.5,name:'Агро'}]
    ]);
    await q('insert into trip_jobs values($1,$2,0)',[id(51),id(10)]);
    await q('insert into trip_service_orders values($1,$2,0)',[id(50),id(30)]);
  },60000);

  afterAll(async()=>{await db?.close();});

  const rev=async tid=>(await q('select workbench_revision from public.trips where id=$1',[tid]))[0].workbench_revision;

  it('applies M1 cleanly, handles plan_econ_snapshot={} + started_at start_km + odometer + planner + schedule',async()=>{
    await db.exec('reset role');
    await db.exec(file('../supabase/migrations/20261207100000_fin_stage2_m1_route_plan.sql'));

    const trips=await q('select id, route_plan from public.trips order by id');
    const t50=trips.find(r=>r.id===id(50));
    const t51=trips.find(r=>r.id===id(51));
    expect(t50.route_plan).toEqual({km:120,drive_h:2.5,legs:[{a:'A',b:'B',h:1.25},{a:'B',b:'A',h:1.25}]});
    expect(t51.route_plan).toEqual({
      km:145,
      drive_h:2.5,
      legs:[{a:'50.00000,30.00000',b:'50.50000,30.50000',h:1.25},{a:'50.50000,30.50000',b:'50.00000,30.00000',h:1.25}],
      start_km:145,
    });

    // Legacy client still saves econ_snapshot during M1
    const r50=await rev(id(50));
    await as(1);
    await q("select public.trip_plan_save($1,$2,$3,$4,'Обычное обновление')",[
      id(50),r50,{date_from:'2026-12-03',date_to:'2026-12-03',econ_snapshot:{km:180,driveH:3.2,legs:[]}},[id(10)]
    ]);
    await db.exec('reset role');
    const updated50=(await q('select route_plan,workbench_revision from public.trips where id=$1',[id(50)]))[0];
    expect(updated50.route_plan).toEqual({km:180,drive_h:3.2,legs:[]});

    // Updating a started trip with route_plan=null or {km:null} must preserve start_km!
    const r51a=await rev(id(51));
    await as(1);
    await q("select public.trip_plan_save($1,$2,$3,$4,'Маршрут пересчитан')",[
      id(51),r51a,{route_plan:{km:null}},[id(10)]
    ]);
    await db.exec('reset role');
    expect((await q('select route_plan from public.trips where id=$1',[id(51)]))[0].route_plan).toEqual({start_km:145});

    const r51b=await rev(id(51));
    await as(1);
    await q("select public.trip_plan_save($1,$2,$3,$4,'Маршрут очищен')",[
      id(51),r51b,{route_plan:null},[id(10)]
    ]);
    await db.exec('reset role');
    expect((await q('select route_plan from public.trips where id=$1',[id(51)]))[0].route_plan).toEqual({start_km:145});

    // Odometer uses start_km when fact_km is null
    await q("update public.trips set status='done' where id=$1",[id(51)]);
    expect(Number((await q('select odometer from public.vehicles where id=$1',[id(70)]))[0].odometer)).toBe(10145);

    // Personal schedule returns both route_plan and legacy econ_snapshot during M1
    await as(2);
    const sched=(await q('select public.legacy_personal_schedule_read($1::uuid[]) res',[[id(51)]]))[0].res;
    expect(sched).toHaveLength(1);
    expect(sched[0].econ_snapshot).toBeTruthy();

    // Planner snapshot reads road duration & legs from route_plan
    await as(1);
    const snap=(await q("select public.planner_snapshot('2026-12-01','2026-12-31') s"))[0].s;
    expect(snap.groups.some(g=>g.kind==='road')).toBe(true);
    await db.exec('reset role');
  });

  it('applies M2 cleanly, drops all legacy objects without trigger/leftover crashes, and preserves security grants',async()=>{
    await db.exec('reset role');
    await db.exec(file('../supabase/migrations/20261207100100_fin_stage2_m2_cut_legacy.sql'));

    // Verify all 19 dropped tables and 2 views are gone
    const tables=[
      'public.trip_cost_allocations','public.trip_cost_allocation_runs','public.trip_stay_task_allocations',
      'public.gps_road_cut_drafts','dlight_private.journal_road_state','dlight_private.journal_road_events',
      'dlight_private.payment_term_changes','dlight_private.payment_terms','public.service_order_extra_part_costs',
      'public.request_finance_correction_links','public.request_finance_void_events','public.job_works',
      'public.job_parts','dlight_private.finance_adjustment_events','dlight_private.finance_adjustments',
      'dlight_private.order_result_photo_refs','public.service_order_result_events',
      'dlight_private.order_trip_result_versions','dlight_private.order_work_sessions',
      'public.trip_econ_check','public.job_totals'
    ];
    for(const rel of tables){
      expect((await q('select to_regclass($1) reg',[rel]))[0].reg).toBeNull();
    }

    // Verify dropped columns on public.trips are gone
    const tripCols=(await q("select column_name from information_schema.columns where table_schema='public' and table_name='trips'")).map(r=>r.column_name);
    for(const col of ['econ_snapshot','econ_snapshot_prev','plan_econ_snapshot','tariffs_snapshot','road_km_by_payer','overrides']){
      expect(tripCols).not.toContain(col);
    }
    expect(tripCols).toContain('route_plan');

    // trip_plan_save now rejects econ_snapshot and accepts route_plan while keeping start_km on started trips
    const r50=await rev(id(50));
    await as(1);
    await expect(q("select public.trip_plan_save($1,$2,$3,$4,'bad')",[
      id(50),r50,{econ_snapshot:{km:10}},[id(10)]
    ])).rejects.toThrow(/не относится к плану/);
    await q("select public.trip_plan_save($1,$2,$3,$4,'clean save')",[
      id(50),r50,{route_plan:{km:210,drive_h:3.5,legs:[]}},[id(10)]
    ]);
    await db.exec('reset role');
    expect((await q('select route_plan from public.trips where id=$1',[id(50)]))[0].route_plan).toEqual({km:210,drive_h:3.5,legs:[]});

    // Personal schedule no longer includes econ_snapshot
    await as(2);
    const sched=(await q('select public.legacy_personal_schedule_read($1::uuid[]) res',[[id(51)]]))[0].res;
    expect(sched[0].econ_snapshot).toBeUndefined();
    expect(sched[0].route_plan).toBeTruthy();

    // register_equipment_visit & register_repair_warranty use service_order_items cleanly
    await db.exec('reset role');
    await q("update jobs set status='done' where id=$1",[id(10)]);
    await as(1);
    await q('select public.register_equipment_visit($1)',[id(10)]);
    await q('select public.register_repair_warranty($1, 180)',[id(10)]);
    await db.exec('reset role');
    const eq=(await q('select last_visit,last_service from public.equipment where id=$1',[id(80)]))[0];
    expect(eq.last_service).toBeTruthy();
    const warr=(await q('select covers from public.repair_warranties where origin_job_id=$1',[id(10)]))[0];
    expect(warr.covers).toBe('Ремонт узла');

    // lock_down_grants() leaves active_trip_for_vehicle, trash_purge_due, and comment_file_orphans revoked from authenticated
    const lockMsg=(await q('select public.lock_down_grants() msg'))[0].msg;
    expect(lockMsg).toContain('готово.');
    for(const sig of ['public.active_trip_for_vehicle(uuid)','public.trash_purge_due()','public.comment_file_orphans()']){
      expect((await q("select has_function_privilege('authenticated',$1,'EXECUTE') allowed",[sig]))[0].allowed).toBe(false);
    }
    expect((await q("select has_function_privilege('authenticated','public.trip_plan_save(uuid,integer,jsonb,uuid[],text,jsonb)','EXECUTE') allowed"))[0].allowed).toBe(true);
  });
});
