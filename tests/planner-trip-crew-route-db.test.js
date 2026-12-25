import {beforeAll,afterAll,beforeEach,afterEach,it,expect} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';

// Миграция 20261225160000 (п. 1 плана графика, С3 и С6): выезд без экипажа ставится по команде заданий,
// задание без точки маршрута — работой перед обратной дорогой. Раскладка по часам здесь подменена простой
// заглушкой: проверяется, какие отрезки отдаёт planner_project_baseline, а не как их ставит planner_place.
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
let db;
const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
const baseline=async()=>(await q('select dlight_private.planner_project_baseline() data'))[0].data;
const keys=groups=>groups.map(g=>g.source_key);
beforeAll(async()=>{
 db=new PGlite();await db.exec(`
 create schema dlight_private;create schema fin;
 create table public.profiles(id uuid primary key);
 create table public.jobs(id uuid primary key,lat double precision,lng double precision);
 create function public.job_point(p_job uuid) returns table(lat double precision,lng double precision) language sql stable as $$select lat,lng from public.jobs where id=p_job$$;
 create table public.service_orders(id uuid primary key,job_id uuid,status text default 'assigned',lead_engineer uuid,engineer_ids uuid[] default '{}',date_from date,revision integer default 0,created_at timestamptz default now(),hours numeric default 2);
 create table public.trips(id uuid primary key,status text default 'assigned',date_from date,lead_engineer uuid,engineer_ids uuid[] default '{}',deleted_at timestamptz,route_stops jsonb default '[]',route_plan jsonb default '{}',day_plan jsonb,workbench_revision integer default 0);
 create table public.trip_service_orders(trip_id uuid,order_id uuid,ordinal integer default 0);
 create table public.planner_layouts(source_key text primary key,people uuid[],parts jsonb,manual boolean,basis text,revision integer default 1);
 create table dlight_private.planner_trip_origins(trip_id uuid primary key,start_date date not null);
 create function fin.chain_hours_value(p_order uuid) returns numeric language sql stable as $$select hours from public.service_orders where id=p_order$$;
 -- Как на проде (dlight_private.planner_trip_task_crew): команда всех неотменённых заданий выезда.
 create function dlight_private.planner_trip_task_crew(p_trip uuid) returns uuid[] language sql stable as $$
  select coalesce(array_agg(distinct person order by person),'{}')
  from public.trip_service_orders link join public.service_orders task on task.id=link.order_id
  cross join lateral unnest(array[task.lead_engineer]||coalesce(task.engineer_ids,'{}')) person
  where link.trip_id=p_trip and task.status<>'cancelled' and person is not null$$;
 -- Заглушка раскладки: отрезки подряд с 8:00 дня начала, по одной части на отрезок.
 create function dlight_private.planner_place(p_segments jsonb,p_date date,p_hour numeric,p_people uuid[],p_open boolean,p_cuts jsonb default '[]') returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(s.value||jsonb_build_object('parts',jsonb_build_array(jsonb_build_object('id','p'||s.ordinality,'date',p_date,'start',8+s.ordinality,'end',9+s.ordinality,'offset',0))) order by s.ordinality),'[]')
  from jsonb_array_elements(p_segments) with ordinality s$$;
 `);
 await db.exec(readFileSync(new URL('../supabase/migrations/20261225160000_planner_trip_crew_route.sql',import.meta.url),'utf8'));
},30000);
afterAll(async()=>db?.close());
beforeEach(async()=>{
 await db.exec('begin');
 await q('insert into public.profiles values($1),($2),($3)',[id(1),id(2),id(3)]);
 await q('insert into public.jobs values($1,50,30),($2,51,31),($3,52,32)',[id(10),id(11),id(12)]);
 // Маршрут: депо → объект id(10) → объект id(11) → депо, две дороги по часу и обратная.
 const stops=[{lat:49,lng:29},{lat:50,lng:30},{lat:51,lng:31},{lat:49,lng:29}],plan={legs:[{h:1,a:'d',b:'1'},{h:1,a:'1',b:'2'},{h:1,a:'2',b:'d'}]};
 await q("insert into public.trips(id,date_from,lead_engineer,engineer_ids,route_stops,route_plan) values($1,'2026-10-05',$2,$3,$4,$5)",[id(20),id(1),[id(1)],stops,plan]);
 await q("insert into public.service_orders(id,job_id,lead_engineer,engineer_ids) values($1,$2,$3,$4),($5,$6,$3,$4)",[id(30),id(10),id(1),[id(1)],id(31),id(11)]);
 await q('insert into public.trip_service_orders values($1,$2,0),($1,$3,1)',[id(20),id(30),id(31)]);
});
afterEach(async()=>{await db.exec('rollback');});

it('keeps a trip with crew exactly as before: no new keys, so fingerprints of manual layouts stay valid',async()=>{
 const groups=await baseline();
 expect(keys(groups)).toEqual([`road:${id(20)}:0`,`work:${id(30)}:${id(20)}`,`road:${id(20)}:1`,`work:${id(31)}:${id(20)}`,`road:${id(20)}:2`]);
 for(const g of groups){expect(g).not.toHaveProperty('crew_missing');expect(g).not.toHaveProperty('off_route');expect(g.people).toEqual([id(1)]);}
});

it('places a trip without crew by the crew of its tasks and marks every segment',async()=>{
 await q("update public.trips set lead_engineer=null,engineer_ids='{}' where id=$1",[id(20)]);
 await q('update public.service_orders set lead_engineer=$1,engineer_ids=$2 where id=$3',[id(2),[id(2),id(3)],id(31)]);
 const groups=await baseline(),roads=groups.filter(g=>g.kind==='road');
 expect(groups).toHaveLength(5);expect(groups.every(g=>g.crew_missing===true)).toBe(true);
 expect(roads.every(g=>JSON.stringify(g.people)===JSON.stringify([id(1),id(2),id(3)]))).toBe(true);
 expect([...groups.find(g=>g.order_id===id(31)).people].sort()).toEqual([id(2),id(3)]);
});

it('still skips a trip without crew whose tasks have no team either',async()=>{
 await q("update public.trips set lead_engineer=null,engineer_ids='{}'");await q("update public.service_orders set lead_engineer=null,engineer_ids='{}'");
 expect(await baseline()).toEqual([]);
});

it('puts a linked task off the route before the return road instead of dropping it',async()=>{
 await q('update public.service_orders set job_id=$1 where id=$2',[id(12),id(31)]);
 const groups=await baseline(),off=groups.find(g=>g.order_id===id(31));
 expect(keys(groups)).toEqual([`road:${id(20)}:0`,`work:${id(30)}:${id(20)}`,`road:${id(20)}:1`,`work:${id(31)}:${id(20)}`,`road:${id(20)}:2`]);
 expect(off).toMatchObject({kind:'work',trip_id:id(20),off_route:true,hours:2,people:[id(1)]});
 expect(groups.find(g=>g.order_id===id(30))).not.toHaveProperty('off_route');
 // Отменённое задание по-прежнему не встаёт никуда.
 await q("update public.service_orders set status='cancelled' where id=$1",[id(31)]);
 expect((await baseline()).some(g=>g.order_id===id(31))).toBe(false);
});
