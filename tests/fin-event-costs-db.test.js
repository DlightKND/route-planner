import {beforeAll,afterAll,it,expect} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
// График, этап 3а: время событий по заявке — в её затратах (fin_event_costs).
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const ADMIN=1,ENGINEER=2,OTHER=3,JOB=id(500),JOB2=id(501),GONE=id(502);
let db;
const as=async(n,sql,args=[])=>{await db.exec('reset role');await db.query("select set_config('test.uid',$1,false)",[n?id(n):'']);await db.exec('set role authenticated');try{return (await db.query(sql,args)).rows;}finally{await db.exec('reset role');}};
// Внутренняя функция с заданным «сейчас»: 07.10.2026 12:30 по Киеву.
const costs=(job,from=null,to=null,people=null,now='2026-10-07 12:30')=>db.query('select fin.event_costs($1,$2,$3,$4,$5) c',[job,from,to,people,now]).then(r=>r.rows[0].c);
const event=(n,{kind='office',title='Офис',people=[id(ENGINEER)],date='2026-10-06',start=9,end=10.5,job=JOB,deleted=false}={})=>
 db.query('insert into public.planner_events(id,kind,title,people,date,start_h,end_h,job_id,deleted_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9)',
  [id(900+n),kind,title,people,date,start,end,job,deleted?'2026-10-01T00:00:00Z':null]);

beforeAll(async()=>{
 db=new PGlite();await db.exec(`
 create role anon;create role authenticated;create role service_role;create schema auth;create schema fin;
 grant usage on schema fin to authenticated;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create table public.profiles(id uuid primary key,role text,active boolean default true,full_name text);
 create table public.jobs(id uuid primary key,number bigint,deleted_at timestamptz);
 create table public.planner_events(id uuid primary key,kind text not null,title text not null,people uuid[] not null,date date not null,
  start_h numeric(5,2) not null,end_h numeric(5,2) not null,job_id uuid references public.jobs(id),series_id uuid,deleted_at timestamptz);
 alter table public.planner_events enable row level security;
 create table fin.cost_rates(id uuid primary key default gen_random_uuid(),valid_from date not null unique,km_cost numeric default 0,day_cost numeric default 0,night_cost numeric default 0,labor_cost numeric(14,2) not null default 0);
 create function fin.current_cost_rates(p_on_date date default current_date) returns fin.cost_rates language plpgsql stable set search_path='' as $$
 declare v_row fin.cost_rates;
 begin
  select * into v_row from fin.cost_rates where valid_from<=coalesce(p_on_date,current_date) order by valid_from desc limit 1;
  if not found then select * into v_row from fin.cost_rates order by valid_from asc limit 1; end if;
  return v_row;
 end $$;
 create function fin.raise_error(p_code text,p_message text,p_target text default null,p_sqlstate text default 'P0001') returns void language plpgsql immutable set search_path='' as $$
 begin raise exception '%',p_message using errcode=coalesce(nullif(btrim(p_sqlstate),''),'P0001'),hint=p_code; end $$;
 create function fin.require_role(p_allowed text[]) returns uuid language plpgsql stable security definer set search_path='' as $$
 declare v_role text;
 begin
  select role into v_role from public.profiles where id=auth.uid() and active;
  if v_role is null or not v_role=any(p_allowed) then perform fin.raise_error('forbidden','Недостаточно прав.',null,'42501'); end if;
  return auth.uid();
 end $$;
 insert into public.profiles values('${id(ADMIN)}','admin',true,'Админ'),('${id(ENGINEER)}','engineer',true,'Иван'),('${id(OTHER)}','engineer',true,'Анна');
 insert into public.jobs values('${JOB}',101,null),('${JOB2}',102,null),('${GONE}',103,'2026-10-01');
 insert into fin.cost_rates(valid_from,labor_cost) values('2026-01-01',700),('2026-10-07',800);
 `);
 await db.exec(readFileSync('supabase/migrations/20261224135517_fin_event_costs.sql','utf8'));
 // Прошедшее, идущее сейчас и будущее время; отсутствие, удалённое и другая заявка не входят.
 await event(1,{title:'Отчёт по выезду',date:'2026-10-06',start:9,end:10.5});
 await event(2,{kind:'meeting',title:'Разбор с клиентом',people:[id(ENGINEER),id(OTHER)],date:'2026-10-07',start:12,end:13});
 await event(3,{kind:'training',title:'Подготовка документов',date:'2026-10-08',start:9,end:11});
 await event(4,{kind:'absence',title:'Отгул',date:'2026-10-06',start:0,end:24});
 await event(5,{title:'Удалено',deleted:true});
 await event(6,{title:'Другая заявка',job:JOB2,people:[id(OTHER)],date:'2026-10-06',start:14,end:15});
 await event(7,{title:'Без заявки',job:null});
});
afterAll(()=>db?.close());

it('counts request event hours with the labor cost rate of each date; a finished event is the fact',async()=>{
 const c=await costs(JOB);
 expect(c.events.map(e=>[e.title,e.state,+e.hours,+e.past_hours,+e.rate,+e.plan_cost,+e.fact_cost])).toEqual([
  ['Отчёт по выезду','done',1.5,1.5,700,1050,1050],
  // Двое людей, идёт сейчас — пока план; с 07.10 ставка 800.
  ['Разбор с клиентом','now',2,0,800,1600,0],
  ['Подготовка документов','ahead',2,0,800,1600,0]]);
 expect(c.plan).toEqual({hours:5.5,cost:4250});
 expect(c.fact).toEqual({hours:1.5,cost:1050});
 expect(+c.pending_hours).toBe(4);
 // В 13:00 разбор закончился и вошёл в факт целиком.
 const after=await costs(JOB,null,null,null,'2026-10-07 13:00');
 expect(after.events.map(e=>e.state)).toEqual(['done','done','ahead']);
 expect(after.fact).toEqual({hours:3.5,cost:2650});
 expect(c.events[1].people.map(p=>p.name)).toEqual(['Анна','Иван']);
 expect(c.events[0].job_number).toBe(101);
});

it('reads a period and counts only the chosen people',async()=>{
 const all=await costs(null,'2026-10-06','2026-10-07');
 expect(all.events.map(e=>e.title)).toEqual(['Отчёт по выезду','Другая заявка','Разбор с клиентом']);
 const anna=await costs(null,'2026-10-01','2026-10-31',[id(OTHER)]);
 expect(anna.events.map(e=>[e.title,+e.hours,e.people.length])).toEqual([['Другая заявка',1,1],['Разбор с клиентом',1,1]]);
 expect(anna.plan).toEqual({hours:2,cost:1500});
 const none=await costs(null,'2026-11-01','2026-11-30');
 expect(none).toEqual({events:[],plan:{hours:0,cost:0},fact:{hours:0,cost:0},pending_hours:0});
});

it('is for admins only and checks the request and the period',async()=>{
 const [{c}]=await as(ADMIN,'select public.fin_event_costs($1) c',[JOB]);
 expect(c.job_id).toBe(JOB);
 expect(c.events).toHaveLength(3);
 await expect(as(ENGINEER,'select public.fin_event_costs($1)',[JOB])).rejects.toThrow('Недостаточно прав.');
 await expect(as(ADMIN,'select public.fin_event_costs($1)',[GONE])).rejects.toThrow('Заявка не найдена.');
 await expect(as(ADMIN,'select public.fin_event_costs(null,$1,$2)',['2026-10-07','2026-10-01'])).rejects.toThrow('Укажите заявку или период не длиннее года.');
 await expect(as(ADMIN,'select fin.event_costs($1,null,null,null,now()::timestamp)',[JOB])).rejects.toThrow();
 const [{c:p}]=await as(ADMIN,'select public.fin_event_costs(null,$1,$2,$3) c',['2026-10-01','2026-10-31',[id(OTHER)]]);
 expect(p.events.map(e=>e.title)).toEqual(['Другая заявка','Разбор с клиентом']);
});
