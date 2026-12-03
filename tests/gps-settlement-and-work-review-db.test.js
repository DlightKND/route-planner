import {beforeAll,afterAll,beforeEach,afterEach,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const file=p=>readFileSync(new URL(p,import.meta.url),'utf8');
let db;
const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
const as=async n=>{await q("select set_config('test.uid',$1,true)",[n?id(n):'']);await db.exec('set local role authenticated');};
const rejected=async(call,pattern)=>{await db.exec('savepoint denied');await expect(call()).rejects.toThrow(pattern);await db.exec('rollback to savepoint denied; release savepoint denied');};

beforeAll(async()=>{
  db=new PGlite();
  await db.exec(file('./fixtures/trip-workbench-base.sql'));
  await db.exec(`create schema dlight_private;alter function job_point(uuid) set search_path=public;
    alter table jobs add column status public.job_status not null default 'open',add column owner_id uuid,add column curator_id uuid;
    alter table trips add column owner_id uuid,add column curator_id uuid,add column workbench_revision integer not null default 0;
    alter table trip_stays add column crew_ids uuid[],add column crew_source text;
    create table trip_revision_history(id bigint generated always as identity primary key,trip_id uuid,revision integer,recorded_at timestamptz default now(),actor_id uuid,reason text,snapshot jsonb);
    alter table trip_revision_history enable row level security;grant select on trip_revision_history to authenticated;`);
  await db.exec(file('../supabase/migrations/20260922190447_service_orders.sql'));
  await db.exec(`alter table service_orders add column job_id uuid references jobs(id),add column seed_request_id uuid references jobs(id),add column owner_id uuid,add column curator_id uuid;
    alter table service_order_items add column kind text default 'work',add column billable boolean not null default true,
      add column legacy_snapshot jsonb not null default '{}',add column request_finance_void_event_id bigint,
      add column financial_revenue_snapshot numeric,add column financial_cost_snapshot numeric,
      add column unit_price_snapshot numeric,add column unit_cost_snapshot numeric;
    create table trip_service_orders(trip_id uuid references trips(id),order_id uuid references service_orders(id),primary key(trip_id,order_id));
    alter table trip_service_orders enable row level security;grant select on trip_service_orders to authenticated;
    grant select on jobs,trips,profiles to authenticated;
    alter table jobs enable row level security;alter table trips enable row level security;`);
  await db.exec(file('../supabase/migrations/20260923212724_entity_activity_comments.sql'));
  await db.exec(file('../supabase/migrations/20260929050000_historical_draft_result.sql'));
  const responsibility=file('../supabase/migrations/20260929110000_entity_responsibility.sql');
  for(const name of ['responsibility_access','responsibility_manager','order_access']){
    const start=responsibility.indexOf(`function dlight_private.${name}(`);
    const prefix=responsibility.lastIndexOf('create ',start);
    await db.exec(responsibility.slice(prefix,responsibility.indexOf('$$;',start)+3));
  }
  const pushStart=responsibility.indexOf('create table public.entity_push_events');
  const pushEnd=responsibility.indexOf('create function dlight_private.status_intervention_notify()');
  await db.exec(responsibility.slice(pushStart,pushEnd));
  await db.exec(`create policy test_jobs_read on jobs for select to authenticated using(dlight_private.responsibility_access('job',id));
    create policy test_trips_read on trips for select to authenticated using(dlight_private.responsibility_access('trip',id));
    create policy test_links_read on trip_service_orders for select to authenticated using(dlight_private.order_access(order_id));`);
  await db.exec(file('../supabase/migrations/20261004191211_independent_request_task_stages.sql'));
  await db.exec(file('../supabase/migrations/20261009144527_entity_activity_results_pins.sql'));
  await db.exec(file('../supabase/migrations/20261120085354_order_trip_results.sql'));
  await db.exec(file('../supabase/migrations/20261120134312_order_work_plan.sql'));
  await db.exec(file('../supabase/migrations/20261120141912_order_work_parts.sql'));
  await db.exec(file('../supabase/migrations/20261120145437_order_extra_parts.sql'));
  await db.exec(file('./fixtures/order-photo-storage.sql'));
  await db.exec(file('../supabase/migrations/20261120150932_order_result_photos.sql'));
  await db.exec(file('../supabase/migrations/20261128090000_order_work_sessions.sql'));
  await db.exec(file('../supabase/migrations/20261202120000_gps_settlement_and_work_review.sql'));
},30000);

afterAll(async()=>{await db?.close();});

const addConfirmedVisit=async(trip=50,job=10)=>{
  await db.exec('reset role');
  await q("update trips set status='done' where id=$1",[id(trip)]);
  await q(`insert into trip_stays(trip_id,job_id,stay_from,stay_to,minutes_mgr,status,crew_ids,crew_source)
    values($1,$2,'2026-10-05T08:00:00Z','2026-10-05T10:00:00Z',120,'approved',$3,'manager')`,[id(trip),id(job),[id(3)]]);
};

const visitResult=async({order=30,trip=50,expected=0,gps=0,prior=null,operation=100,action='submitted',
  items=[{id:id(40),qty:2,hours:2,note:''}],reason='',correction=''}={})=>
  (await q('select public.service_order_trip_result_write($1,$2,$3,$4,$5,$6,$7,$8) saved',
    [id(order),typeof trip==='string'?trip:id(trip),expected,gps,prior?id(prior):null,id(operation),action,
      {items,reason,correction}]))[0].saved;

const reviewQueue=()=>q('select public.service_order_trip_review_queue() queue').then(r=>r[0].queue);
const pushEvents=()=>q('select entity_kind,entity_id,recipient_id,title,body from public.entity_push_events order by created_at,id');

beforeEach(async()=>{
  await db.exec('begin');
  await q("insert into profiles values($1,'admin',true),($2,'logist',true),($3,'engineer',true),($4,'engineer',true),($5,'engineer',true)",[1,2,3,6,7].map(id));
  await q("insert into clients values($1,'Клиент',50,30)",[id(20)]);
  await q("insert into jobs(id,client_id,status,engineer_ids,owner_id,curator_id) values($1,$2,'in_progress',$3,$4,$4)",[id(10),id(20),[id(3)],id(6)]);
  await q("insert into service_orders(id,title,job_id,status,engineer_ids,lead_engineer,owner_id,curator_id) values($1,'Диагностика',$2,'in_progress',$3,$4,$5,$5)",
    [id(30),id(10),[id(3)],id(3),id(6)]);
  await q('insert into service_order_jobs(order_id,job_id) values($1,$2)',[id(30),id(10)]);
  await q("insert into service_order_items(id,order_id,job_id,title,planned_qty,unit) values($1,$2,$3,'Осмотр',2,'ч')",[id(40),id(30),id(10)]);
  await q("insert into trips(id,status,vehicle_label,date_from,engineer_ids,lead_engineer,owner_id,curator_id) values($1,'in_progress','AA1234BB','2026-10-05',$2,$3,$4,$4)",
    [id(50),[id(3)],id(3),id(6)]);
  await q('insert into trip_service_orders values($1,$2)',[id(50),id(30)]);
});

afterEach(async()=>{await db.exec('rollback');});

it('allows managers to complete an order directly from in_progress while preserving engineer and pending-visit guards',async()=>{
  await addConfirmedVisit(50);
  await as(3);
  await visitResult();
  // Engineer cannot complete directly from in_progress
  await rejected(()=>q('select public.service_order_transition($1,$2,$3,$4)',[id(30),0,'completed','']),/выполняет диспетчер/);

  // Manager cannot complete while a submitted visit awaits review or work is incomplete
  await as(6);
  await rejected(()=>q('select public.service_order_transition($1,$2,$3,$4)',[id(30),0,'completed','']),/невыполненные работы/);

  // Accept full work result (done_qty = 2 = planned_qty)
  await visitResult({prior:100,operation:101,action:'accepted'});
  // Submit a second standalone session that is still pending review -> guard still blocks completed
  const sessionId=(await q('select public.service_order_work_session_create($1,$2,$3,$4,$5) s',[id(30),1,'Завершающая проверка','2026-10-06',id(90)]))[0].s;
  await as(3);
  await visitResult({trip:sessionId,expected:1,gps:1,operation:102,action:'submitted',items:[{id:id(40),qty:0,hours:1,note:''}]});
  await as(6);
  await rejected(()=>q('select public.service_order_transition($1,$2,$3,$4)',[id(30),1,'completed','']),/Сначала рассмотрите результаты выездов/);

  // Return or accept the pending session -> direct in_progress -> completed succeeds!
  await visitResult({trip:sessionId,expected:1,gps:1,prior:102,operation:103,action:'returned',correction:'Не требуется'});
  const nextRev=(await q('select public.service_order_transition($1,$2,$3,$4) rev',[id(30),1,'completed','']))[0].rev;
  expect(nextRev).toBe(2);
  expect((await q('select status from public.service_orders where id=$1',[id(30)]))[0].status).toBe('completed');
});

it('exposes all pending submitted reports to managers with mine and curator_id flags while hiding them from engineers',async()=>{
  await addConfirmedVisit(50);
  await as(3);
  await visitResult();
  expect(await reviewQueue()).toEqual([]);

  // Curator sees item with mine: true
  await as(6);
  expect(await reviewQueue()).toMatchObject([{
    order_id:id(30),trip_id:id(50),curator_id:id(6),mine:true,standalone:false
  }]);

  // Admin and logist (non-curators) see item with mine: false
  await as(1);
  expect(await reviewQueue()).toMatchObject([{
    order_id:id(30),trip_id:id(50),curator_id:id(6),mine:false,standalone:false
  }]);
  await as(2);
  expect(await reviewQueue()).toMatchObject([{
    order_id:id(30),trip_id:id(50),curator_id:id(6),mine:false,standalone:false
  }]);

  // Another unrelated engineer sees []
  await as(7);
  expect(await reviewQueue()).toEqual([]);

  // Logist can accept the report and clear the queue
  await as(2);
  await visitResult({prior:100,operation:101,action:'accepted'});
  expect(await reviewQueue()).toEqual([]);
});

it('enqueues inbox notifications to curator on submitted and to engineer on returned',async()=>{
  const num=(await q('select number from public.service_orders where id=$1',[id(30)]))[0].number;
  await addConfirmedVisit(50);
  await as(3);
  await visitResult();

  await as(6);
  expect(await pushEvents()).toMatchObject([{
    entity_kind:'order',
    entity_id:id(30),
    recipient_id:id(6),
    title:'Результат работ на приёмке',
    body:`Задание №${num} · Диагностика · AA1234BB`
  }]);

  // Curator returns with correction reason -> submitting engineer receives inbox notice
  await visitResult({prior:100,operation:101,action:'returned',correction:'Приложите фото счётчика'});
  await as(3);
  expect(await pushEvents()).toMatchObject([{
    entity_kind:'order',
    entity_id:id(30),
    recipient_id:id(3),
    title:'Результат возвращён на доработку',
    body:`Задание №${num} · Диагностика · AA1234BB — Приложите фото счётчика`
  }]);
});
