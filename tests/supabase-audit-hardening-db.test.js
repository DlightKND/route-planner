import {beforeAll,afterAll,beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {transformSync} from 'esbuild';
import {PGlite} from '@electric-sql/pglite';
import {calculateEntityFinance} from '../src/scoped-finance.js';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const file=p=>readFileSync(new URL(p,import.meta.url),'utf8');

describe('Consolidated Supabase audit hardening migration (PGlite)',()=>{
  let db;
  const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
  const as=async n=>{
    await q("select set_config('test.uid',$1,true)",[n?id(n):'']);
    await q("select set_config('request.jwt.claim.role','authenticated',true)");
    await db.exec('set local role authenticated');
  };
  const rejected=async(call,pattern)=>{
    await db.exec('savepoint denied');
    await expect(call()).rejects.toThrow(pattern);
    await db.exec('rollback to savepoint denied; release savepoint denied');
  };

  beforeAll(async()=>{
    db=new PGlite();
    await db.exec(file('./fixtures/trip-workbench-base.sql'));
    await db.exec(`
      create role service_role;
      grant usage on schema public,auth to service_role;
      create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role',true),''), current_user) $$;
      create function public.is_staff() returns boolean language sql stable security definer set search_path=public as $$ select public.user_role() is not null $$;
      create schema dlight_private;
      alter function job_point(uuid) set search_path=public;
      alter table jobs add column status public.job_status not null default 'open', add column owner_id uuid, add column curator_id uuid;
      alter table trips add column owner_id uuid, add column curator_id uuid, add column workbench_revision integer not null default 0;
      alter table clients add column phone text, add column contact_person text, add column is_base boolean default false, add column deleted_at timestamptz, add column default_profile text;
      create table trip_revision_history(id bigint generated always as identity primary key,trip_id uuid,revision integer,recorded_at timestamptz default now(),actor_id uuid,reason text,snapshot jsonb);
      create table trip_job_history(trip_id uuid,job_id uuid);
      create table job_photos(id uuid primary key default gen_random_uuid(),job_id uuid references public.jobs(id) on delete cascade,path text);
      create table vehicles(id uuid primary key default gen_random_uuid(),name text,plate text);
      alter table trip_revision_history enable row level security;
      grant select on trip_revision_history to authenticated;
    `);
    await db.exec(file('../supabase/migrations/20260923040807_service_orders.sql'));
    await db.exec(`
      alter table service_orders add column job_id uuid references jobs(id) on delete restrict,
        add column seed_request_id uuid references jobs(id) on delete restrict,
        add column owner_id uuid, add column curator_id uuid, add column closed_with_remainder_at timestamptz;
      alter table service_order_items add column if not exists kind text default 'work',
        add column if not exists billable boolean not null default true,
        add column if not exists legacy_snapshot jsonb not null default '{}',
        add column if not exists request_finance_void_event_id bigint,
        add column if not exists financial_revenue_snapshot numeric,
        add column if not exists financial_cost_snapshot numeric,
        add column if not exists unit_price_snapshot numeric,
        add column if not exists unit_cost_snapshot numeric,
        add column if not exists tariff_profile text,
        add column if not exists created_at timestamptz,
        add column if not exists transferred_qty numeric not null default 0;
      create table trip_service_orders(trip_id uuid references trips(id),order_id uuid references service_orders(id),primary key(trip_id,order_id));
      alter table trip_service_orders enable row level security;
      grant select on trip_service_orders to authenticated;
      grant select,update on jobs to authenticated;
      grant select on trips,profiles,clients to authenticated;
      alter table jobs enable row level security;
      alter table trips enable row level security;
      create policy jobs_update_assigned_team on public.jobs for update to authenticated using (auth.uid()=any(engineer_ids)) with check (auth.uid()=any(engineer_ids));
    `);
    await db.exec(file('../supabase/migrations/20260923213431_entity_activity_comments.sql'));
    await db.exec(file('../supabase/migrations/20260929044833_historical_draft_result.sql'));
    const responsibility=file('../supabase/migrations/20261004180339_entity_responsibility.sql');
    for(const name of ['responsibility_access','responsibility_manager','order_access']){
      const start=responsibility.indexOf(`function dlight_private.${name}(`);
      const prefix=responsibility.lastIndexOf('create ',start);
      await db.exec(responsibility.slice(prefix,responsibility.indexOf('$$;',start)+3));
    }
    await db.exec(`
      create policy test_jobs_read on jobs for select to authenticated using(dlight_private.responsibility_access('job',id));
      create policy jobs_responsibility_update on jobs for update to authenticated using(dlight_private.responsibility_manager('job',id)) with check(dlight_private.responsibility_manager('job',id));
      create policy test_links_read on trip_service_orders for select to authenticated using(dlight_private.order_access(order_id));
    `);
    await db.exec(file('../supabase/migrations/20261009204255_entity_activity_results_pins.sql'));
    await db.exec(file('../supabase/migrations/20261009204257_entity_result_parent_purge_cascade.sql'));
    await db.exec(`
      alter table trip_stays add column crew_ids uuid[], add column crew_source text;
      create table public.trip_tracks(trip_id uuid primary key references public.trips(id) on delete cascade,data jsonb,updated_at timestamptz);
      alter table public.settings add column tariffs jsonb, add column costs jsonb, add column tariff_profiles jsonb, add column currency text;
      alter table public.trips add column plan_econ_snapshot jsonb;
      create table public.trip_cost_allocation_runs(id uuid primary key,trip_id uuid,current boolean,source_revision int,source_track_updated_at timestamptz,fact_km numeric);
      create table public.trip_cost_allocations(run_id uuid,cost_type text,service_order_id uuid,stay_id uuid,quantity numeric,amount numeric);
      create table public.gps_record_comments(id uuid primary key,track_id uuid,author_id uuid,body text);
    `);
    await db.exec(
      file('../supabase/migrations/20261012135646_trip_track_presence_recovery.sql')
        .split('CREATE OR REPLACE FUNCTION public.trip_detect_stays')[0] + '\ncommit;'
    );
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
    await db.exec(file('../supabase/migrations/20261121052044_scoped_finance_workspace.sql'));
    await db.exec(file('../supabase/migrations/20261121052046_planned_road_tariffs.sql'));
    await db.exec(file('../supabase/migrations/20261121052048_finance_work_group_names.sql'));
    await db.exec(file('../supabase/migrations/20261121123433_preserve_request_remainder_work_details.sql'));
    await db.exec(file('../supabase/migrations/20261123184724_comment_attachments.sql'));
    await db.exec(file('../supabase/migrations/20261123223413_request_trip_numbers.sql'));
    await db.exec(file('../supabase/migrations/20261124102346_tariff_payers.sql'));
    await db.exec(file('../supabase/migrations/20261126090234_customers.sql'));
    await db.exec(file('../supabase/migrations/20261128095339_order_work_sessions.sql'));
    // Apply the consolidated audit hardening migration under test!
    await db.exec(file('../supabase/migrations/20261201120000_audit_hardening_and_performance.sql'));
  },60000);

  afterAll(async()=>{await db?.close();});

  beforeEach(async()=>{
    await db.exec('begin');
    await q("insert into profiles values($1,'admin',true),($2,'logist',true),($3,'engineer',true),($4,'engineer',true),($5,'admin',false),($6,'engineer',true),($7,'engineer',true)",[1,2,3,4,5,6,7].map(id));
    await q("insert into clients(id,name,lat,lng) values($1,'Клиент А',50,30),($2,'Клиент Б',50.2,30.2)",[id(20),id(21)]);
    await q("insert into vehicles(id,name,plate) values($1,'Ford Transit','AA1234BB')",[id(80)]);
    await q("insert into jobs(id,client_id,status,engineer_ids,owner_id,curator_id) values($1,$3,'in_progress',$4,$5,$5),($2,$6,'in_progress',$4,$5,$5)",[id(10),id(11),id(20),[id(3),id(4)],id(6),id(21)]);
    await q("insert into service_orders(id,title,job_id,status,engineer_ids,lead_engineer,owner_id,curator_id) values($1,'Диагностика',$2,'in_progress',$3,$4,$5,$5)",[id(30),id(10),[id(3),id(4)],id(3),id(6)]);
    await q('insert into service_order_jobs(order_id,job_id) values($1,$2)',[id(30),id(10)]);
    await q("insert into service_order_items(id,order_id,job_id,title,kind,planned_qty,unit,financial_revenue_snapshot,financial_cost_snapshot,unit_price_snapshot,unit_cost_snapshot) values($1,$2,$3,'Осмотр','work',2,'ч',2500,1234,100,50)",[id(40),id(30),id(10)]);
    await q("insert into trips(id,date_from,date_to,vehicle_id,vehicle_label,status,engineer_ids,lead_engineer,owner_id,curator_id,plan_econ_snapshot,tariffs_snapshot,fact_km) values($1,'2026-10-05','2026-10-05',$2,'Ford Transit AA1234BB','in_progress',$3,$4,$5,$5,$6,$7,20)",
      [id(50),id(80),[id(3),id(4)],id(3),id(6),JSON.stringify({km:20,rTravel:400,legs:[{a:'50.00000,30.00000',b:'50.10000,30.10000',km:20}]}),JSON.stringify({costs:{km:8},tariffs:{km:20}})]);
    await q('insert into trip_jobs(trip_id,job_id,ord) values($1,$2,1),($1,$3,2)',[id(50),id(10),id(11)]);
    await q('insert into trip_service_orders(trip_id,order_id) values($1,$2)',[id(50),id(30)]);
  });

  afterEach(async()=>{await db.exec('rollback');});

  it('returns non-economy Plan/Fact model for assigned engineer while keeping full economy for managers and null for strangers',async()=>{
    const read=(scope,entity)=>q('select public.entity_finance_read($1,$2) m',[scope,id(entity)]).then(r=>r[0].m);

    // Stranger engineer gets null
    await as(7);
    expect(await read('order',30)).toBeNull();
    expect(await read('trip',50)).toBeNull();

    // Assigned engineer gets hide_economy=true with zero money fields leaked
    await as(3);
    const engOrder=await read('order',30);
    expect(engOrder).not.toBeNull();
    expect(engOrder.hide_economy).toBe(true);
    expect(engOrder.editable).toBe(false);
    expect(engOrder.pricing).toEqual({});
    expect(engOrder.corrections).toEqual({});
    expect(engOrder.extra_parts_cost).toBe(0);
    expect(engOrder.lines[0]).toMatchObject({id:id(40),title:'Осмотр',order_title:'Диагностика',plan_qty:2,editable:false});
    for(const secret of ['base_revenue','base_cost','hour_cost','rates','terms','tariff_profile']){
      expect(engOrder.lines[0]).not.toHaveProperty(secret);
    }
    expect(engOrder.trips[0].plan_editable).toBe(false);
    for(const secret of ['plan_cost','plan_revenue','approved_cost','legacy_fact_cost']){
      expect(engOrder.trips[0]).not.toHaveProperty(secret);
    }
    // calculateEntityFinance handles the sanitized engineer model cleanly (order & trip scopes)
    const engCalc=calculateEntityFinance(engOrder);
    expect(engCalc.works).toHaveLength(1);
    const engTrip=await read('trip',50);
    expect(engTrip.hide_economy).toBe(true);
    expect(calculateEntityFinance(engTrip).mileage[0].actual).toBe(20);

    // Curator/manager still gets full economy
    await as(6);
    const mgrOrder=await read('order',30);
    expect(mgrOrder.hide_economy).toBe(false);
    expect(mgrOrder.lines[0].base_revenue).toBe(1250);
  });

  it('trash_purge_due skips RESTRICT-blocked rows and returns purged_photo_paths only for actually deleted jobs',async()=>{
    const oldTs='2026-01-01T00:00:00Z';
    // Job 10 has a RESTRICT-linked service_order (30) -> blocked; Job 12 has no links -> purgeable
    await q("insert into jobs(id,client_id,status,deleted_at) values($1,$2,'open',$3)",[id(12),id(20),oldTs]);
    await q('update jobs set deleted_at=$1 where id=$2',[oldTs,id(10)]);
    await q("insert into job_photos(job_id,path) values($1,'blocked/1.jpg'),($2,'deleted/2.jpg')",[id(10),id(12)]);
    // Trip 50 has trip_service_orders (no cascade) -> blocked; Trip 51 has nothing -> purgeable
    await q("insert into trips(id,status,deleted_at) values($1,'planned',$2)",[id(51),oldTs]);
    await q('update trips set deleted_at=$1 where id=$2',[oldTs,id(50)]);

    // Authenticated user cannot invoke trash_purge_due
    await as(1);
    await rejected(()=>q('select public.trash_purge_due()'),/permission denied|служебной/);

    // Service role / postgres purges only unblocked rows and reports skipped + exact purged photo paths
    await db.exec('reset role');
    const [res]=await q('select public.trash_purge_due() r');
    expect(res.r.jobs).toBe(1);
    expect(res.r.skipped_jobs).toBe(1);
    expect(res.r.trips).toBe(1);
    expect(res.r.skipped_trips).toBe(1);
    expect(res.r.purged_job_ids).toEqual([id(12)]);
    expect(res.r.purged_trip_ids).toEqual([id(51)]);
    expect(res.r.purged_photo_paths).toEqual(['deleted/2.jpg']);
    expect((await q('select id from jobs where id=$1',[id(10)]))).toHaveLength(1);
    expect((await q('select id from jobs where id=$1',[id(12)]))).toHaveLength(0);
  });

  it('service_order_request_remainders keeps child parts visible after parent work remainder is transferred',async()=>{
    await q("update service_orders set status='completed', closed_with_remainder_at=now() where id=$1",[id(30)]);
    // Parent work: planned 2, done 1, transferred 1 -> parent has 0 remaining!
    await q('update service_order_items set done_qty=1, transferred_qty=1 where id=$1',[id(40)]);
    // Child part: planned 4, done 1, transferred 1 -> 2 remaining, must NOT be hidden!
    await q("insert into service_order_items(id,order_id,job_id,parent_work_id,title,kind,planned_qty,done_qty,transferred_qty,unit) values($1,$2,$3,$4,'Фильтр','material',4,1,1,'шт')",
      [id(45),id(30),id(10),id(40)]);

    await as(1);
    const rows=await q('select id,title,qty from public.service_order_request_remainders($1)',[id(10)]);
    expect(rows).toEqual([{id:id(45),title:'Фильтр',qty:'2'}]);
  });

  it('trip_presence_save checks accepted_intervals instead of bounding box, allowing A->B->A visits while blocking real overlap',async()=>{
    // Stay A: two intervals [09:00-10:00] and [12:00-13:00] (bounding box 09:00-13:00)
    const evA={gps_intervals:[{from:'2026-10-05T09:00:00Z',to:'2026-10-05T10:00:00Z'},{from:'2026-10-05T12:00:00Z',to:'2026-10-05T13:00:00Z'}],recovery_parts:[]};
    // Stay B: single interval [10:15-11:45] strictly between A's two visits!
    const evB={gps_intervals:[{from:'2026-10-05T10:15:00Z',to:'2026-10-05T11:45:00Z'}],recovery_parts:[]};
    // Stay C: overlaps Stay A's second visit [11:30-12:30]
    const evC={gps_intervals:[{from:'2026-10-05T11:30:00Z',to:'2026-10-05T12:30:00Z'}],recovery_parts:[]};

    await q(`insert into trip_stays(id,trip_id,job_id,stay_from,stay_to,presence_evidence,status) values
      ($1,$4,$5,'2026-10-05T09:00:00Z','2026-10-05T13:00:00Z',$7,'detected'),
      ($2,$4,$6,'2026-10-05T10:15:00Z','2026-10-05T11:45:00Z',$8,'detected'),
      ($3,$4,$6,'2026-10-05T11:30:00Z','2026-10-05T12:30:00Z',$9,'detected')`,
      [id(60),id(61),id(62),id(50),id(10),id(11),JSON.stringify(evA),JSON.stringify(evB),JSON.stringify(evC)]);

    await as(6);
    // Alternating A -> B -> A succeeds!
    const [rev]=await q('select public.trip_presence_save($1,0,$2,$3) rev',[id(50),JSON.stringify([
      {id:id(60),job_id:id(10),crew_ids:[id(3)],minutes_mgr:120,status:'approved'},
      {id:id(61),job_id:id(11),crew_ids:[id(3)],minutes_mgr:90,status:'approved'},
      {id:id(62),job_id:id(11),crew_ids:[id(3)],minutes_mgr:null,status:'rejected'},
    ]),'Сверка чередующихся визитов']);
    expect(rev.rev).toBe(1);

    // Genuine interval overlap with Stay C still raises!
    await rejected(()=>q('select public.trip_presence_save($1,1,$2,$3)',[id(50),JSON.stringify([
      {id:id(62),job_id:id(11),crew_ids:[id(3)],minutes_mgr:60,status:'approved'},
    ]),'Проверка пересечения']),/Пересечение присутствия одного инженера/);
  });

  it('blocks assigned engineers from soft-deleting jobs or changing manager fields via direct UPDATE, and blocks direct DELETE on customers',async()=>{
    await as(3);
    await rejected(()=>q('update public.jobs set deleted_at=now() where id=$1',[id(10)]),/диспетчер или куратор/);
    await rejected(()=>q('update public.jobs set client_id=$1 where id=$2',[id(21),id(10)]),/диспетчер или куратор/);
    await rejected(()=>q('update public.jobs set engineer_ids=$1 where id=$2',[[id(3)],id(10)]),/диспетчер или куратор/);
    // Manager CAN soft-delete
    await as(1);
    await q('update public.jobs set deleted_at=now() where id=$1',[id(10)]);
    expect((await q('select deleted_at from public.jobs where id=$1',[id(10)]))[0].deleted_at).not.toBeNull();

    // Direct DELETE on public.customers is denied even for admin (must use soft_delete_customer)
    await q("insert into public.customers(id,name) values($1,'ООО Тест')",[id(90)]);
    await rejected(()=>q('delete from public.customers where id=$1',[id(90)]),/permission denied/);
    const [stamp]=await q('select public.soft_delete_customer($1) s',[id(90)]);
    expect(stamp.s).not.toBeNull();
  });

  it('hardens comment-files MIME allowlist, comment_file_orphans(), and work session create/delete/result idempotency',async()=>{
    const [bucket]=await q("select allowed_mime_types from storage.buckets where id='comment-files'");
    expect(bucket.allowed_mime_types).toContain('application/pdf');
    expect(bucket.allowed_mime_types).not.toContain('text/html');
    expect(bucket.allowed_mime_types).not.toContain('image/svg+xml');

    // Work session create + delete with aligned lock order
    await as(3);
    const [s1]=await q("select public.service_order_work_session_create($1,2,'Работа в цеху','2026-10-05',$2) id",[id(30),id(95)]);
    expect(s1.id).toBe(id(95));
    await q('select public.service_order_work_session_delete($1,$2)',[id(30),id(95)]);

    // Work session result write idempotency (second call with same operation_id returns same receipt)
    const [s2]=await q("select public.service_order_work_session_create($1,2,'Повторный тест','2026-10-05',$2) id",[id(30),id(96)]);
    const payload=JSON.stringify({items:[{id:id(40),qty:1,hours:2,note:'Осталась проверка'}]});
    const [r1]=await q("select public.service_order_trip_result_write($1,$2,0,1,null,$3,'submitted',$4::jsonb) r",[id(30),s2.id,id(97),payload]);
    const [r2]=await q("select public.service_order_trip_result_write($1,$2,0,1,null,$3,'submitted',$4::jsonb) r",[id(30),s2.id,id(97),payload]);
    expect(r2.r).toEqual(r1.r);
  });
});

describe('Hardened Edge Functions (trash-purge & ors)',()=>{
  it('trash-purge rejects GET and empty/bad secret, purges DB before Storage, and removes only purged_photo_paths + orphans',async()=>{
    const source=file('../supabase/functions/trash-purge/index.ts');
    const code=transformSync(source.replace(/^import .*createClient.*\n/m,''),{loader:'ts',format:'iife',target:'es2022'}).code;
    const order=[];
    const removed={};
    let handler;
    const setup=(secret='purge-secret')=>{
      order.length=0;
      for(const k of Object.keys(removed))delete removed[k];
      const rpc=vi.fn(async name=>{
        order.push('rpc:'+name);
        if(name==='trash_purge_due')return {data:{jobs:1,trips:0,skipped_jobs:1,purged_photo_paths:['deleted/2.jpg']},error:null};
        if(name==='order_result_photo_orphans')return {data:['work/orphan.jpg'],error:null};
        if(name==='comment_file_orphans')return {data:['job/old/file.pdf'],error:null};
        return {data:[],error:null};
      });
      const storage={from:bucket=>({remove:async paths=>{order.push('storage:'+bucket);removed[bucket]=paths;return {error:null};}})};
      const env={TRASH_PURGE_SECRET:secret,SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'srv'};
      runInNewContext(code,{Deno:{env:{get:k=>env[k]},serve:fn=>handler=fn},createClient:()=>({rpc,storage}),Response,Request,Date});
      return handler;
    };

    // Empty secret rejected even if header is empty!
    const hEmpty=setup('');
    expect((await hEmpty(new Request('https://test.invalid/trash-purge',{method:'POST'}))).status).toBe(403);

    const h=setup('purge-secret');
    expect((await h(new Request('https://test.invalid/trash-purge',{method:'GET',headers:{'x-trash-secret':'purge-secret'}}))).status).toBe(405);
    expect((await h(new Request('https://test.invalid/trash-purge',{method:'POST',headers:{'x-trash-secret':'wrong'}}))).status).toBe(403);

    const res=await h(new Request('https://test.invalid/trash-purge',{method:'POST',headers:{'x-trash-secret':'purge-secret'}}));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({jobs:1,skipped_jobs:1,filesRemoved:1,workPhotosRemoved:1,commentFilesRemoved:1});
    // DB purge MUST happen BEFORE any Storage removal!
    expect(order).toEqual([
      'rpc:trash_purge_due','storage:job-photos',
      'rpc:order_result_photo_orphans','storage:order-result-photos',
      'rpc:comment_file_orphans','storage:comment-files',
    ]);
    expect(removed).toEqual({
      'job-photos':['deleted/2.jpg'],
      'order-result-photos':['work/orphan.jpg'],
      'comment-files':['job/old/file.pdf'],
    });
  });

  it('ors rejects empty Authorization before calling is_staff and honors ALLOWED_ORIGINS when set',async()=>{
    const source=file('../supabase/functions/ors/index.ts');
    const code=transformSync(source.replace(/^import .*createClient.*\n/m,''),{loader:'ts',format:'iife',target:'es2022'}).code;
    let handler;
    const rpc=vi.fn(async()=>({data:true,error:null}));
    const client=vi.fn(()=>({rpc}));
    const env={ORS_KEY:'k',ALLOWED_ORIGINS:'https://dlightknd.github.io',SUPABASE_URL:'https://example.supabase.co',SUPABASE_ANON_KEY:'anon'};
    runInNewContext(code,{Deno:{env:{get:k=>env[k]},serve:fn=>handler=fn},createClient:client,fetch:vi.fn(),Response,Request,AbortSignal,console:{error:()=>{},info:()=>{}},setTimeout,Date});

    const unauth=await handler(new Request('https://example.supabase.co/functions/v1/ors',{
      method:'POST',headers:{Origin:'https://dlightknd.github.io','Content-Type':'application/json'},body:'{}'
    }));
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get('Access-Control-Allow-Origin')).toBe('https://dlightknd.github.io');
    expect(unauth.headers.get('Vary')).toBe('Origin');
    expect(client).not.toHaveBeenCalled();

    const evilOrigin=await handler(new Request('https://example.supabase.co/functions/v1/ors',{
      method:'OPTIONS',headers:{Origin:'https://evil.invalid'}
    }));
    expect(evilOrigin.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});

describe('GPS existing trip link & retention cleanup (PGlite)',()=>{
  let db;
  const q=async(sql,args=[])=>(await db.query(sql,args)).rows;

  beforeAll(async()=>{
    db=new PGlite();
    await db.exec(file('./fixtures/unassigned-tracking-base.sql'));
    await db.exec(`
      grant usage on schema public,auth to service_role;
      create or replace function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role',true),''), current_user) $$;
      alter table public.trips add column if not exists workbench_revision integer not null default 0,
        add column if not exists vehicle_label text,
        add column if not exists number bigint generated always as identity,
        add column if not exists lead_engineer uuid,
        add column if not exists engineer_ids uuid[] default '{}',
        add column if not exists deleted_at timestamptz;
      alter table public.jobs add column if not exists client_id uuid, add column if not exists equipment_id uuid, add column if not exists due_date date,
        add column if not exists assigned_engineer uuid, add column if not exists engineer_ids uuid[] default '{}', add column if not exists deleted_at timestamptz;
      alter table public.trip_tracks add column if not exists km numeric, add column if not exists data jsonb, add column if not exists updated_at timestamptz;
    `);
    await db.exec(file('../supabase/migrations/20261006101607_unassigned_tracking_journal.sql'));
    await db.exec(file('../supabase/migrations/20261008174209_unassigned_track_merge.sql'));
    await db.exec(file('../supabase/migrations/20261123085411_gps_existing_trip_link.sql'));
    await db.exec(file('../supabase/migrations/20261130115409_gps_link_trip_without_vehicle.sql'));
    await db.exec(file('../supabase/migrations/20261201120000_audit_hardening_and_performance.sql'));
  },60000);

  afterAll(async()=>{await db?.close();});

  it('populates vehicle_label, bumps workbench_revision and tags vehicle_telemetry_archive on gps_existing_trip_link replace',async()=>{
    await db.exec('begin');
    await q("insert into profiles values($1,'admin',true)",[id(1)]);
    await q("select set_config('test.uid',$1,true)",[id(1)]);
    await q("insert into vehicles(id,name) values($1,'Sprinter 01')",[id(10)]);
    await q("insert into unassigned_tracks(id,vehicle_id,started_at,last_ts,ended_at,state) values($1,$2,'2026-10-05T07:00:00Z','2026-10-05T07:30:00Z','2026-10-05T07:30:00Z','review')",
      [id(100),id(10)]);
    await q("insert into vehicle_telemetry_archive(vehicle_id,ts,lat,lng,status) values($1,'2026-10-05T07:00:00Z',50,30,'moving'),($1,'2026-10-05T07:30:00Z',50.05,30.05,'moving')",
      [id(10)]);
    await q("insert into trips(id,date_from,date_to,vehicle_id,vehicle_label,status,owner_id,curator_id,started_at,finished_at) values($1,'2026-10-05','2026-10-05',null,null,'finished',$2,$2,'2026-10-05T06:50:00Z','2026-10-05T08:00:00Z')",
      [id(50),id(1)]);

    await db.exec('set local role authenticated');
    const [res]=await q("select public.gps_existing_trip_link($1,0,2,$2,'replace','Привязка GPS к выезду без машины') r",[id(100),id(50)]);
    expect(res.r.link_mode).toBe('replace');
    expect(res.r.vehicle_assigned).toBe(true);

    await db.exec('reset role');
    const [trip]=await q('select vehicle_id,vehicle_label,workbench_revision from public.trips where id=$1',[id(50)]);
    expect(trip.vehicle_id).toBe(id(10));
    expect(trip.vehicle_label).toBe('Sprinter 01');
    expect(trip.workbench_revision).toBeGreaterThanOrEqual(2);

    const archiveRows=await q('select trip_id from public.vehicle_telemetry_archive where vehicle_id=$1 order by ts',[id(10)]);
    expect(archiveRows.map(r=>r.trip_id)).toEqual([id(50),id(50)]);

    // Retention cleanup prunes telemetry older than 365 days while preserving recent rows
    await q("insert into vehicle_telemetry_archive(vehicle_id,ts,lat,lng,status) values($1,'2020-01-01T00:00:00Z',50,30,'moving')",[id(10)]);
    const [cleaned]=await q('select dlight_private.run_retention_cleanup() r');
    expect(cleaned.r.vehicle_telemetry_archive).toBe(1);
    expect((await q('select count(*)::int c from public.vehicle_telemetry_archive where vehicle_id=$1',[id(10)]))[0].c).toBe(2);
    await db.exec('rollback');
  });
});
