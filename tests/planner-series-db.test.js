import {beforeAll,afterAll,it,expect} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
// События графика, этап 2b: серия событий («это и следующие») и автоматика, которая обходит события.
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const ADMIN=1,ENGINEER=2,OTHER=3,SERIES=id(800),MINE=id(801);
const key=e=>'event:'+e,ev=n=>id(900+n);
let db;
const as=async(n,sql,args=[])=>{await db.exec('reset role');await db.query("select set_config('test.uid',$1,false)",[n?id(n):'']);await db.exec('set role authenticated');try{return (await db.query(sql,args)).rows;}finally{await db.exec('reset role');}};
const apply=(n,changes,op=crypto.randomUUID(),reason='Событие в графике')=>as(n,'select public.planner_event_apply($1,$2,$3) data',[op,JSON.stringify(changes),reason]).then(r=>r[0].data);
const rule={freq:'weekly',until:'2026-10-26'};
const change=(e,{revision=0,people=[id(ADMIN)],date='2026-10-05',start=9,end=10,event={kind:'meeting',title:'Планёрка',series_id:SERIES,series:rule},...rest}={})=>({source_key:key(e),expected_revision:revision,people,parts:[{id:'event',date,start,end,offset:0}],event,...rest});
const rows=()=>db.query("select id,date::text,start_h::float8 s,end_h::float8 e,title,deleted_at is not null deleted,series_id,series from public.planner_events order by date,id").then(r=>r.rows);
const place=(segments,date,hour,people)=>db.query('select dlight_private.planner_place($1,$2,$3,$4,false) p',[JSON.stringify(segments),date,hour,people]).then(r=>r.rows[0].p);

beforeAll(async()=>{
 db=new PGlite();await db.exec(`
 create role anon;create role authenticated;create schema auth;create schema dlight_private;
 grant usage on schema dlight_private to authenticated;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create table public.profiles(id uuid primary key,role text,active boolean default true,full_name text);
 create function public.user_role() returns text language sql stable security definer set search_path='' as $$select role from public.profiles where id=auth.uid() and active$$;
 create table public.jobs(id uuid primary key,owner_id uuid,curator_id uuid,assigned_engineer uuid,engineer_ids uuid[] default '{}');
 create function dlight_private.responsibility_access(p_kind text,p_id uuid) returns boolean language sql stable security definer set search_path='' as $$select public.user_role() in ('admin','logist')$$;
 create table public.planner_operations(id uuid primary key,actor_id uuid not null references public.profiles(id),payload_hash text not null,result jsonb not null,created_at timestamptz not null default now());
 create table public.planner_layout_history(id bigint generated always as identity primary key,operation_id uuid not null references public.planner_operations(id),source_key text not null,actor_id uuid not null references public.profiles(id),reason text not null,before_plan jsonb,after_plan jsonb not null,created_at timestamptz not null default now());
 create table public.planner_layouts(source_key text primary key);grant select on public.planner_layouts to authenticated;
 alter table public.planner_layout_history enable row level security;grant select on public.planner_layout_history to authenticated;
 create policy planner_history_read on public.planner_layout_history for select to authenticated using(exists(select 1 from public.planner_layouts l where l.source_key=planner_layout_history.source_key));
 create function dlight_private.planner_snapshot(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path to '' as $function$
declare groups jsonb; all_groups jsonb; durations jsonb; overdue jsonb; today date;
begin
 groups:='[]';durations:='{}';overdue:='[]';
 return jsonb_build_object('groups',groups,'order_plan_hours',durations,'overdue',overdue);
end $function$;
 create function public.planner_snapshot(p_from date,p_to date) returns jsonb language sql set search_path to '' as $$select dlight_private.planner_snapshot(p_from,p_to)$$;
 grant execute on function dlight_private.planner_snapshot(date,date),public.planner_snapshot(date,date) to authenticated;
 create table public.settings(id boolean primary key default true,day_start numeric,day_end numeric,tolerance_h numeric);
 insert into public.settings values(true,7,16,1);
 create table public.staff_day(engineer uuid,date date,start_h numeric,end_h numeric,tol_h numeric,primary key(engineer,date));
 create function dlight_private.planner_window(p_people uuid[], p_date date, p_open boolean default false) returns jsonb language plpgsql stable security definer set search_path to '' as $function$
declare cfg jsonb; staff public.staff_day; person uuid; a numeric:=0; z numeric:=24; ordinary numeric:=24; ds numeric; de numeric; tol numeric;
begin
 select to_jsonb(s) into cfg from public.settings s where id=true;
 foreach person in array p_people loop
  select * into staff from public.staff_day where engineer=person and date=p_date;
  if staff.start_h is null and staff.end_h is null and extract(dow from p_date) in (0,6) and not p_open then return null; end if;
  ds:=coalesce(staff.start_h,(cfg->>'day_start')::numeric,7);
  de:=coalesce(staff.end_h,(cfg->>'day_end')::numeric,16);
  tol:=greatest(0,coalesce(staff.tol_h,(cfg->>'tolerance_h')::numeric,0));
  if de<=ds then return null; end if;
  a:=greatest(a,ds);ordinary:=least(ordinary,de);z:=least(z,de+tol,24);
 end loop;
 if cardinality(p_people)=0 or z<=a then return null; end if;
 return jsonb_build_object('start',a,'end',ordinary,'ceiling',z);
end $function$;
 insert into public.profiles(id,role,full_name) values('${id(ADMIN)}','admin','Админ'),('${id(ENGINEER)}','engineer','Анна'),('${id(OTHER)}','engineer','Иван');`);
 await db.exec(readFileSync(new URL('../supabase/migrations/20261224035957_planner_events.sql',import.meta.url),'utf8'));
 await db.exec(readFileSync(new URL('../supabase/migrations/20261224110709_planner_event_series.sql',import.meta.url),'utf8'));
});
afterAll(async()=>{await db?.close();});

it('creates a weekly series in one operation and returns the rule with each event',async()=>{
 const dates=['2026-10-05','2026-10-12','2026-10-19','2026-10-26'];
 const result=await apply(ADMIN,dates.map((date,i)=>change(ev(i),{date})));
 expect(result.layouts.map(l=>l.parts[0].date)).toEqual(dates);
 expect(result.before).toEqual([null,null,null,null]);
 expect(result.layouts[0].event).toMatchObject({series_id:SERIES,series:rule});
 const snap=await as(ADMIN,"select public.planner_snapshot('2026-10-01','2026-10-31') data").then(r=>r[0].data);
 expect(snap.events.map(e=>e.event.series_id)).toEqual([SERIES,SERIES,SERIES,SERIES]);
 await expect(apply(ADMIN,[change(id(950),{event:{kind:'meeting',title:'Без правила',series_id:SERIES}})])).rejects.toThrow('Некорректная серия событий');
 await expect(apply(ADMIN,[change(id(951),{event:{kind:'meeting',title:'Плохое правило',series_id:SERIES,series:{freq:'yearly',until:'2026-12-31'}}})])).rejects.toThrow('Некорректная серия событий');
 await expect(apply(ADMIN,Array.from({length:201},(_,i)=>change(id(2000+i),{event:{kind:'office',title:'Много'}})))).rejects.toThrow('Некорректное изменение графика');
});

it('changes this and the following events of a series: same date shift, new time and title',async()=>{
 const result=await apply(ADMIN,[change(ev(1),{revision:1,date:'2026-10-13',start:10,end:11,event:{kind:'meeting',title:'Планёрка отдела'},scope:'following'})]);
 expect(result.layouts.map(l=>[l.event_id,l.parts[0].date,l.parts[0].start,l.event.title])).toEqual([[ev(1),'2026-10-13',10,'Планёрка отдела'],[ev(2),'2026-10-20',10,'Планёрка отдела'],[ev(3),'2026-10-27',10,'Планёрка отдела']]);
 expect(result.before.map(b=>[b.event_id,b.parts[0].date,b.revision])).toEqual([[ev(1),'2026-10-12',1],[ev(2),'2026-10-19',1],[ev(3),'2026-10-26',1]]);
 expect((await rows()).map(r=>[r.date,r.s,r.title])).toEqual([['2026-10-05',9,'Планёрка'],['2026-10-13',10,'Планёрка отдела'],['2026-10-20',10,'Планёрка отдела'],['2026-10-27',10,'Планёрка отдела']]);
 // Серию правят отдельной операцией; обычное событие «следующих» не имеет.
 await expect(apply(ADMIN,[change(ev(1),{revision:2,scope:'following',event:{}}),change(ev(0),{revision:1,event:{}})])).rejects.toThrow('отдельной операцией');
 await apply(ADMIN,[change(id(960),{event:{kind:'office',title:'Отчёт',series_id:null,series:null}})]);
 await expect(apply(ADMIN,[change(id(960),{revision:1,scope:'following',event:{}})])).rejects.toThrow('не входит в серию');
 await expect(apply(ADMIN,[change(ev(1),{revision:2,scope:'all',event:{}})])).rejects.toThrow('Некорректное изменение серии');
});

it('deletes this and the following events, and the before states bring them back',async()=>{
 const removed=await apply(ADMIN,[{source_key:key(ev(2)),expected_revision:2,delete:true,scope:'following'}]);
 expect(removed.layouts.map(l=>[l.event_id,l.deleted])).toEqual([[ev(2),true],[ev(3),true]]);
 expect((await rows()).filter(r=>!r.deleted&&r.series_id===SERIES).map(r=>r.date)).toEqual(['2026-10-05','2026-10-13']);
 // Отмена: прежние состояния с ожидаемой ревизией после удаления.
 const back=removed.before.map((b,i)=>({source_key:b.source_key,expected_revision:removed.layouts[i].revision,people:b.people,parts:b.parts,event:{kind:b.event.kind,title:b.event.title,job_id:b.event.job_id,note:b.event.note,series_id:b.event.series_id,series:b.event.series}}));
 const restored=await apply(ADMIN,back);
 expect(restored.layouts.map(l=>[l.event_id,l.deleted,l.parts[0].date])).toEqual([[ev(2),false,'2026-10-20'],[ev(3),false,'2026-10-27']]);
});

it('lets an engineer repeat their own office time but not change the admin series',async()=>{
 const mine={kind:'office',title:'Отчёты',series_id:MINE,series:{freq:'workdays',until:'2026-10-07'}};
 await apply(ENGINEER,['2026-10-05','2026-10-06','2026-10-07'].map((date,i)=>change(id(970+i),{people:[id(ENGINEER)],date,start:8,end:9,event:mine})));
 const moved=await apply(ENGINEER,[change(id(971),{revision:1,people:[id(ENGINEER)],date:'2026-10-06',start:15,end:16,event:{},scope:'following'})]);
 expect(moved.layouts.map(l=>[l.parts[0].date,l.parts[0].start])).toEqual([['2026-10-06',15],['2026-10-07',15]]);
 await expect(apply(ENGINEER,[change(ev(0),{revision:1,people:[id(ENGINEER)],event:{},scope:'following'})])).rejects.toThrow('администратор или автор');
});

it('places automatic work around the events of its people',async()=>{
 await apply(ADMIN,[change(id(980),{people:[id(OTHER)],date:'2026-11-02',start:11,end:12,event:{kind:'training',title:'Обучение',series_id:null,series:null}}),
  change(id(981),{people:[id(OTHER)],date:'2026-11-03',start:7,end:9,event:{kind:'warehouse',title:'Склад',series_id:null,series:null}})]);
 const work=(people,hours=4)=>[{source_key:'work:x',kind:'work',people,hours}];
 // Обучение 11–12: работа 9–11 и 12–14, а не поверх обучения.
 expect((await place(work([id(OTHER)]),'2026-11-02',9,[id(OTHER)]))[0].parts.map(p=>[p.date,+p.start,+p.end])).toEqual([['2026-11-02',9,11],['2026-11-02',12,14]]);
 // Склад с начала дня: работа начинается после него.
 expect((await place(work([id(OTHER)]),'2026-11-03',0,[id(OTHER)]))[0].parts.map(p=>[p.date,+p.start,+p.end])).toEqual([['2026-11-03',9,13]]);
 // Событие другого человека работу не двигает.
 expect((await place(work([id(ENGINEER)]),'2026-11-02',9,[id(ENGINEER)]))[0].parts.map(p=>[+p.start,+p.end])).toEqual([[9,13]]);
 // Длинная работа: остаток дня до потолка, затем следующий день; событие посреди — пропуск.
 expect((await place(work([id(OTHER)],10),'2026-11-02',9,[id(OTHER)]))[0].parts.map(p=>[p.date,+p.start,+p.end])).toEqual([['2026-11-02',9,11],['2026-11-02',12,17],['2026-11-03',9,12]]);
 // Удалённое событие больше не мешает.
 await apply(ADMIN,[{source_key:key(id(980)),expected_revision:1,delete:true}]);
 expect((await place(work([id(OTHER)]),'2026-11-02',9,[id(OTHER)]))[0].parts.map(p=>[+p.start,+p.end])).toEqual([[9,13]]);
});
