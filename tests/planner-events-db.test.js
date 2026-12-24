import {beforeAll,afterAll,it,expect} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
// События графика (этап 1): права, ревизии, удаление и возврат, повтор операции, видимость в снимке.
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const ADMIN=1,ENGINEER=2,OTHER=3,LOGIST=4,EVENT=id(900),SECOND=id(901),JOB=id(700);
const key=e=>'event:'+e;
let db;
const as=async(n,sql,args=[])=>{await db.exec('reset role');await db.query("select set_config('test.uid',$1,false)",[n?id(n):'']);await db.exec('set role authenticated');try{return (await db.query(sql,args)).rows;}finally{await db.exec('reset role');}};
const apply=(n,changes,op=crypto.randomUUID(),reason='Событие в графике')=>as(n,'select public.planner_event_apply($1,$2,$3) data',[op,JSON.stringify(changes),reason]).then(r=>r[0].data);
const snapshot=n=>as(n,"select public.planner_snapshot('2026-10-01','2026-10-31') data").then(r=>r[0].data);
const change=(e,{revision=0,people=[id(ADMIN)],date='2026-10-05',start=9,end=10,event={kind:'meeting',title:'Планёрка'},...rest}={})=>({source_key:key(e),expected_revision:revision,people,parts:[{id:'event',date,start,end,offset:0}],event,...rest});

beforeAll(async()=>{
 db=new PGlite();await db.exec(`
 create role anon;create role authenticated;create schema auth;create schema dlight_private;
 grant usage on schema dlight_private to authenticated;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create table public.profiles(id uuid primary key,role text,active boolean default true,full_name text);
 create function public.user_role() returns text language sql stable security definer set search_path='' as $$select role from public.profiles where id=auth.uid() and active$$;
 create table public.jobs(id uuid primary key,owner_id uuid,curator_id uuid,assigned_engineer uuid,engineer_ids uuid[] default '{}');
 create function dlight_private.responsibility_access(p_kind text,p_id uuid) returns boolean language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and (public.user_role() in ('admin','logist') or (p_kind='job' and exists(select 1 from public.jobs j where j.id=p_id and (auth.uid() in (j.owner_id,j.curator_id,j.assigned_engineer) or auth.uid()=any(j.engineer_ids)))))$$;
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
 insert into public.profiles(id,role,full_name) values('${id(ADMIN)}','admin','Админ'),('${id(ENGINEER)}','engineer','Анна'),('${id(OTHER)}','engineer','Иван'),('${id(LOGIST)}','logist','Логист');
 insert into public.profiles(id,role,active,full_name) values('${id(5)}','engineer',false,'Уволен');
 insert into public.jobs(id,owner_id) values('${JOB}','${id(ADMIN)}');`);
 await db.exec(readFileSync(new URL('../supabase/migrations/20261224035957_planner_events.sql',import.meta.url),'utf8'));
 // Этап 2b меняет planner_event_apply (серии): прежние правила этапа 1 проверяются на новой функции.
 await db.exec(readFileSync(new URL('../supabase/migrations/20261224110709_planner_event_series.sql',import.meta.url),'utf8'));
});
afterAll(async()=>{await db?.close();});

it('lets the admin plan an event for several people and shows it only to those who may see it',async()=>{
 const result=await apply(ADMIN,[change(EVENT,{people:[id(ADMIN),id(ENGINEER)],event:{kind:'meeting',title:'Планёрка',job_id:JOB,note:'Повестка'}})]);
 expect(result.layouts).toHaveLength(1);
 expect(result.layouts[0]).toMatchObject({source_key:key(EVENT),kind:'event',event_id:EVENT,revision:1,manual:true,deleted:false,people:[id(ADMIN),id(ENGINEER)],parts:[{id:'event',date:'2026-10-05',start:9,end:10,offset:0}],event:{kind:'meeting',title:'Планёрка',job_id:JOB,note:'Повестка',created_by:id(ADMIN)}});
 for(const n of [ADMIN,ENGINEER,LOGIST])expect((await snapshot(n)).events.map(e=>e.event_id)).toEqual([EVENT]);
 expect((await snapshot(OTHER)).events).toEqual([]);
 expect(await as(OTHER,'select id from public.planner_events')).toEqual([]);
 expect(await as(ENGINEER,'select id from public.planner_events')).toEqual([{id:EVENT}]);
 const history=(await db.query('select source_key,before_plan,after_plan->>\'title\' title from public.planner_layout_history where source_key=$1',[key(EVENT)])).rows;
 expect(history).toEqual([{source_key:key(EVENT),before_plan:null,title:'Планёрка'}]);
});

it('shows the history of an event to those who see the event',async()=>{
 const rows=n=>as(n,'select source_key,reason from public.planner_layout_history where source_key=$1',[key(EVENT)]);
 for(const n of [ADMIN,ENGINEER,LOGIST])expect(await rows(n)).toEqual([{source_key:key(EVENT),reason:'Событие в графике'}]);
 expect(await rows(OTHER)).toEqual([]);
});

it('moves and stretches with the expected revision, and refuses a stale one',async()=>{
 const moved=await apply(ADMIN,[change(EVENT,{revision:1,people:[id(ADMIN),id(ENGINEER)],start:10,end:11.5,event:{}})]);
 expect(moved.layouts[0]).toMatchObject({revision:2,parts:[{start:10,end:11.5}],event:{kind:'meeting',title:'Планёрка',job_id:JOB,note:'Повестка'}});
 await expect(apply(ADMIN,[change(EVENT,{revision:1,people:[id(ADMIN)],event:{}})])).rejects.toThrow('Событие изменено другим пользователем');
 await expect(apply(ADMIN,[change(EVENT,{revision:2,people:[id(ADMIN)],start:10.1,end:11,event:{}})])).rejects.toThrow('шагом 15 минут');
 await expect(apply(ADMIN,[change(EVENT,{revision:2,people:[id(ADMIN)],start:10,end:10.1,event:{}})])).rejects.toThrow('шагом 15 минут');
 await expect(apply(ADMIN,[change(EVENT,{revision:2,people:[id(ADMIN),id(5)],event:{}})])).rejects.toThrow('Участник не найден или отключён');
 await expect(apply(ADMIN,[change(EVENT,{revision:2,people:[id(ADMIN),id(ADMIN)],event:{}})])).rejects.toThrow('Участник повторяется');
 await expect(apply(ADMIN,[change(EVENT,{revision:2,event:{title:'  '}})])).rejects.toThrow('Укажите название');
 await expect(apply(ADMIN,[change(EVENT,{revision:2,event:{kind:'party'}})])).rejects.toThrow('Укажите тип события');
});

it('keeps engineers to their own office time and leaves absence to the admin',async()=>{
 await expect(apply(ENGINEER,[change(SECOND,{people:[id(OTHER)],event:{kind:'office',title:'Отчёт'}})])).rejects.toThrow('только себе');
 await expect(apply(ENGINEER,[change(SECOND,{people:[id(ENGINEER)],event:{kind:'absence',title:'Отпуск'}})])).rejects.toThrow('Отсутствие отмечает администратор');
 await expect(apply(ENGINEER,[change(SECOND,{people:[id(ENGINEER)],event:{kind:'office',title:'Отчёт',job_id:JOB}})])).rejects.toThrow('Нет доступа к заявке');
 const own=await apply(ENGINEER,[change(SECOND,{people:[id(ENGINEER)],date:'2026-10-06',start:14,end:16,event:{kind:'office',title:'Отчёт по выезду'}})]);
 expect(own.layouts[0]).toMatchObject({people:[id(ENGINEER)],event:{kind:'office',created_by:id(ENGINEER)}});
 await expect(apply(ENGINEER,[change(EVENT,{revision:2,people:[id(ENGINEER)],event:{}})])).rejects.toThrow('администратор или автор');
 await expect(apply(OTHER,[change(SECOND,{revision:1,people:[id(OTHER)],event:{}})])).rejects.toThrow('администратор или автор');
});

it('deletes softly, restores on the next revision and replays one operation once',async()=>{
 const op=crypto.randomUUID(),deleted=await apply(ENGINEER,[{source_key:key(SECOND),expected_revision:1,delete:true}],op);
 expect(deleted.layouts[0]).toMatchObject({deleted:true,revision:2});
 expect(await apply(ENGINEER,[{source_key:key(SECOND),expected_revision:1,delete:true}],op)).toEqual(deleted);
 await expect(apply(ENGINEER,[{source_key:key(SECOND),expected_revision:2,delete:true}],op)).rejects.toThrow('Идентификатор операции уже использован');
 expect((await snapshot(ENGINEER)).events.map(e=>e.event_id)).toEqual([EVENT]);
 await expect(apply(ENGINEER,[{source_key:key(SECOND),expected_revision:2,delete:true}])).rejects.toThrow('уже удалено');
 const restored=await apply(ENGINEER,[change(SECOND,{revision:2,people:[id(ENGINEER)],date:'2026-10-06',start:14,end:16,event:{}})]);
 expect(restored.layouts[0]).toMatchObject({deleted:false,revision:3,event:{title:'Отчёт по выезду'}});
 expect((await snapshot(ENGINEER)).events.map(e=>e.event_id).sort()).toEqual([EVENT,SECOND].sort());
 await expect(apply(ADMIN,[{source_key:'event:not-a-uuid',expected_revision:0}])).rejects.toThrow('Некорректное событие');
 await expect(apply(ADMIN,[{source_key:key(id(999)),expected_revision:0,delete:true}])).rejects.toThrow('уже удалено или изменено');
});

it('writes only through the function',async()=>{
 await expect(as(ADMIN,"insert into public.planner_events(kind,title,people,date,start_h,end_h,created_by) values('office','x','{}','2026-10-05',9,10,$1)",[id(ADMIN)])).rejects.toThrow('permission denied');
 await expect(as(ADMIN,'update public.planner_events set title=$1',['x'])).rejects.toThrow('permission denied');
 await expect(as(0,'select public.planner_event_apply($1,$2,$3)',[crypto.randomUUID(),'[]','x'])).rejects.toThrow();
});
