import {beforeAll,afterAll,beforeEach,afterEach,it,expect} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
// График, этап 3б: часть задания передают другому участнику команды (люди у части бруска).
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
let db,transactional=false;const q=async(sql,args=[])=>{if(transactional)await db.exec('savepoint test_statement');try{const rows=(await db.query(sql,args)).rows;if(transactional)await db.exec('release savepoint test_statement');return rows;}catch(error){if(transactional)await db.exec('rollback to savepoint test_statement;release savepoint test_statement');throw error;}};
const as=async n=>{await db.exec('reset role');await q("select set_config('test.uid',$1,true)",[id(n)]);await db.exec('set local role authenticated');};
const snapshot=async()=>JSON.parse(JSON.stringify((await q("select planner_snapshot('2026-10-01','2026-11-30') data"))[0].data));
const save=(g,parts=g.parts,operation=crypto.randomUUID(),extra={})=>q('select planner_apply($1,$2,$3,$4) data',[operation,[{source_key:g.source_key,expected_revision:g.revision,placement_token:g.placement_token,order_revision:g.order_revision,trip_revision:g.trip_revision,people:g.people,parts,manual:true,...extra}],'Передача части',[]]);
const work=(data,order=id(20))=>data.groups.find(g=>g.kind==='work'&&g.order_id===order);
// Задание 08:00–10:00 делят на две части по часу; вторую делает только Иван (id 3).
const halves=(g,people)=>{const p=g.parts[0];return [{...p,end:p.start+1},{...p,id:'second',start:p.start+1,offset:1,...(people?{people}:{})}];};
beforeAll(async()=>{
 db=new PGlite();await db.exec(`
 create role anon;create role authenticated;create schema auth;create schema dlight_private;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create table profiles(id uuid primary key,role text,active boolean default true);
 create function public.user_role() returns text language sql stable security definer set search_path='' as $$select role from public.profiles where id=auth.uid() and active$$;
 create table jobs(id uuid primary key,lat double precision,lng double precision,owner_id uuid,curator_id uuid,due_date date);
 create function public.job_point(p_job uuid) returns table(lat double precision,lng double precision) language sql stable as $$select lat,lng from public.jobs where id=p_job$$;
 create table service_orders(id uuid primary key,title text,status text default 'assigned',work_mode text default 'onsite',job_id uuid,lead_engineer uuid,engineer_ids uuid[] default '{}',owner_id uuid,curator_id uuid,date_from date,date_to date,revision integer default 0,created_at timestamptz default now());
 create table trips(id uuid primary key,status text default 'assigned',date_from date,date_to date,lead_engineer uuid,engineer_ids uuid[] default '{}',owner_id uuid,curator_id uuid,deleted_at timestamptz,started_at timestamptz,finished_at timestamptz,route_stops jsonb default '[]',econ_snapshot jsonb default '{}',plan_econ_snapshot jsonb,day_plan jsonb,workbench_revision integer default 0);
 create table trip_service_orders(trip_id uuid,order_id uuid,ordinal integer default 0);
 create table service_order_history(id bigserial primary key,order_id uuid,recorded_at timestamptz default now(),reason text,snapshot jsonb);
 create table service_order_items(id uuid primary key,order_id uuid,kind text,unit text,planned_qty numeric,transferred_qty numeric default 0,request_finance_void_event_id uuid,legacy_snapshot jsonb default '{}');
 create table staff_day(engineer uuid,date date,start_h numeric,end_h numeric,tol_h numeric);
 create table settings(id boolean primary key,day_start numeric,day_end numeric,tolerance_h numeric);insert into settings values(true,7,16,1);
 create function dlight_private.responsibility_manager(kind text,entity uuid) returns boolean language sql stable security definer set search_path='' as $$select coalesce(public.user_role() in ('admin','logist') or (kind='order' and exists(select 1 from public.service_orders where id=entity and auth.uid() in (owner_id,curator_id))) or (kind='trip' and exists(select 1 from public.trips where id=entity and auth.uid() in (owner_id,curator_id))),false)$$;
 create function dlight_private.order_access(entity uuid) returns boolean language sql stable security definer set search_path='' as $$select dlight_private.responsibility_manager('order',entity) or exists(select 1 from public.service_orders where id=entity and auth.uid()=any(engineer_ids))$$;
 create function dlight_private.responsibility_access(kind text,entity uuid) returns boolean language sql stable security definer set search_path='' as $$select dlight_private.responsibility_manager(kind,entity) or (kind='trip' and exists(select 1 from public.trips where id=entity and (auth.uid()=lead_engineer or auth.uid()=any(engineer_ids))))$$;
 grant usage on schema public,auth,dlight_private to authenticated;grant execute on all functions in schema public,auth,dlight_private to authenticated;
 `);
 await db.exec(readFileSync(new URL('../supabase/migrations/20261027051721_canonical_planner_layouts.sql',import.meta.url),'utf8'));
 await db.exec(readFileSync(new URL('../supabase/migrations/20261029094806_planner_sequence_ergonomics.sql',import.meta.url),'utf8'));
 await db.exec(readFileSync(new URL('../supabase/migrations/20261029095701_planner_trip_auto_reset.sql',import.meta.url),'utf8'));
 await db.exec(readFileSync(new URL('../supabase/migrations/20261124111315_planner_undated_trips.sql',import.meta.url),'utf8'));
 await db.exec(readFileSync(new URL('../supabase/migrations/20261124124714_planner_task_dates_conflicts.sql',import.meta.url),'utf8'));
 await db.exec(readFileSync(new URL('../supabase/migrations/20261124124716_overtime_default_zero.sql',import.meta.url),'utf8'));
 await db.exec(readFileSync(new URL('../supabase/migrations/20261124134528_planner_trip_weekends.sql',import.meta.url),'utf8'));
 await db.exec(readFileSync(new URL('../supabase/migrations/20261124141616_planner_progress.sql',import.meta.url),'utf8'));
 await db.exec(readFileSync(new URL('../supabase/migrations/20261124141702_planner_progress_early_only.sql',import.meta.url),'utf8'));
 await db.exec(readFileSync(new URL('../supabase/migrations/20261124142021_planner_snapshot_overdue.sql',import.meta.url),'utf8'));
 await db.exec(readFileSync(new URL('../supabase/migrations/20261124145531_planner_stop_task_dates.sql',import.meta.url),'utf8'));
 await db.exec(readFileSync(new URL('../supabase/migrations/20261224215331_planner_part_people.sql',import.meta.url),'utf8'));
 // The fixture scenarios were written with one approved overtime hour per day.
 await db.exec('update settings set tolerance_h=1 where id');
},30000);
afterAll(async()=>db?.close());
beforeEach(async()=>{await db.exec('begin');transactional=true;await q("insert into profiles values($1,'admin',true),($2,'engineer',true),($3,'engineer',true),($4,'engineer',true)",[1,2,3,4].map(id));await q('insert into jobs values($1,50,36,null,null)',[id(10)]);await q("insert into service_orders(id,title,job_id,engineer_ids,date_from,date_to) values($1,'Ремонт',$2,$3,'2026-10-26','2026-10-27')",[id(20),id(10),[id(2),id(3)]]);await q("insert into trips(id,date_from,date_to,lead_engineer,engineer_ids,route_stops,econ_snapshot) values($1,'2026-10-26','2026-10-27',$2,$3,$4,$5)",[id(30),id(2),[id(2),id(3)],[{type:'place',lat:49,lng:35},{type:'job',lat:50,lng:36},{type:'place',lat:49,lng:35}],{driveH:2,legs:[{a:'depot',b:'job',h:1},{a:'job',b:'depot',h:1}]}]);await q('insert into trip_service_orders values($1,$2,0)',[id(30),id(20)]);await q("insert into service_order_items(id,order_id,kind,unit,planned_qty) values($1,$2,'work','ч',2)",[id(40),id(20)]);await as(1);});
afterEach(async()=>{await db.exec('rollback');transactional=false;await db.exec('reset role');});

it('keeps a part for a part of the crew; the whole crew is not stored on the part',async()=>{
 let g=work(await snapshot());expect([...g.people].sort()).toEqual([id(2),id(3)]);expect(g.parts[0]).toMatchObject({date:'2026-10-26',start:8,end:10});
 await save(g,halves(g,[id(3)]));g=work(await snapshot());
 expect(g.parts.map(p=>[p.start,p.end,p.people??null])).toEqual([[8,9,null],[9,10,[id(3)]]]);
 // Список, равный всей команде, не хранится: часть снова у всех.
 await save(g,g.parts.map(p=>p.id==='second'?{...p,people:[id(3),id(2)]}:p));g=work(await snapshot());
 expect(g.parts.every(p=>!('people' in p))).toBe(true);
 await db.exec('reset role');expect([...(await q('select people from planner_layouts where order_id=$1',[id(20)]))[0].people].sort()).toEqual([id(2),id(3)]);
});

it('refuses a person outside the crew, an empty list, repeats and a road part, without a partial commit',async()=>{
 const g=work(await snapshot()),road=(await snapshot()).groups.find(x=>x.kind==='road');
 for(const people of [[id(4)],[],[id(3),id(3)],[id(3),id(4)],'x'])await expect(save(g,halves(g,people))).rejects.toThrow(/только участнику команды/);
 await expect(save(road,road.parts.map(p=>({...p,people:[id(2)]})))).rejects.toThrow(/Дорогу выезда едут все/);
 await db.exec('reset role');expect(await q('select * from planner_layouts')).toHaveLength(0);expect(await q('select * from planner_operations')).toHaveLength(0);
});

it('checks collisions by the people of each part: the freed person can take other work at that time',async()=>{
 await db.exec('reset role');
 await q("insert into service_orders(id,title,job_id,engineer_ids,date_from,date_to,work_mode) values($1,'Склад',$2,$3,'2026-10-26','2026-10-26','depot'),($4,'Склад 2',$2,$5,'2026-10-26','2026-10-26','depot')",[id(21),id(10),[id(2)],id(22),[id(3)]]);
 await q("insert into service_order_items(id,order_id,kind,unit,planned_qty) values($1,$2,'work','ч',1),($3,$4,'work','ч',1)",[id(41),id(21),id(42),id(22)]);
 await as(1);let data=await snapshot();const main=work(data);
 await save(main,halves(main,[id(3)]));data=await snapshot();
 // Анна (id 2) в 09:00–10:00 свободна: её склад туда встаёт; Иван (id 3) занят своей частью — его склад нет.
 const anna=work(data,id(21)),ivan=work(data,id(22)),at=g=>g.parts.map((p,i)=>({...p,date:'2026-10-26',start:9+i,end:10+i}));
 await save(anna,at(anna));expect(work(await snapshot(),id(21)).parts[0]).toMatchObject({start:9,end:10});
 await expect(save(ivan,at(ivan))).rejects.toThrow(/Пересечение/);
 // И наоборот: часть нельзя отдать тому, кто в это время занят.
 const busy=work(await snapshot());await expect(save(busy,busy.parts.map(p=>p.id==='second'?{...p,people:[id(2)]}:p))).rejects.toThrow(/Пересечение/);
});

it('lets two tasks of one trip go in parallel when their parts are done by different people',async()=>{
 await db.exec('reset role');
 await q("insert into service_orders(id,title,job_id,engineer_ids,date_from,date_to) values($1,'Наладка',$2,$3,'2026-10-26','2026-10-27')",[id(23),id(10),[id(2),id(3)]]);
 await q('insert into trip_service_orders values($1,$2,1)',[id(30),id(23)]);
 await q("insert into service_order_items(id,order_id,kind,unit,planned_qty) values($1,$2,'work','ч',2)",[id(43),id(23)]);
 await as(1);let data=await snapshot();
 const first=work(data),second=work(data,id(23));expect(first.parts[0]).toMatchObject({start:8,end:10});expect(second.parts[0]).toMatchObject({start:10,end:12});
 // Первое — только Анна, второе — только Иван, оба 08:00–10:00.
 await save(first,first.parts.map(p=>({...p,people:[id(2)]})));
 data=await snapshot();const next=work(data,id(23));await save(next,next.parts.map(p=>({...p,start:8,end:10,people:[id(3)]})));
 data=await snapshot();
 expect(work(data).parts.map(p=>[p.start,p.end,p.people])).toEqual([[8,10,[id(2)]]]);
 expect(work(data,id(23)).parts.map(p=>[p.start,p.end,p.people])).toEqual([[8,10,[id(3)]]]);
 // Дорога обратно — после всей работы выезда, а не после второго задания раньше времени.
 const roads=data.groups.filter(g=>g.kind==='road');expect(roads.at(-1).parts[0].start).toBeGreaterThanOrEqual(10);
});

it('still shifts a manual part of the same trip when the same person would be in two places',async()=>{
 await db.exec('reset role');
 await q("insert into service_orders(id,title,job_id,engineer_ids,date_from,date_to) values($1,'Наладка',$2,$3,'2026-10-26','2026-10-27')",[id(23),id(10),[id(2),id(3)]]);
 await q('insert into trip_service_orders values($1,$2,1)',[id(30),id(23)]);
 await q("insert into service_order_items(id,order_id,kind,unit,planned_qty) values($1,$2,'work','ч',2)",[id(43),id(23)]);
 await as(1);let data=await snapshot();const first=work(data);
 await save(first,first.parts.map(p=>({...p,people:[id(2)]})));
 data=await snapshot();const next=work(data,id(23));
 // Второе задание — тоже Анне в 08:00–10:00: на сервере это пересечение.
 await expect(save(next,next.parts.map(p=>({...p,start:8,end:10,people:[id(2)]})))).rejects.toThrow(/Пересечение/);
});
