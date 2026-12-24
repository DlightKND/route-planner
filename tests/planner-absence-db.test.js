import {beforeAll,afterAll,it,expect} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
// Отсутствие (этап 2): закрытые дни с причиной, запрос инженера, подтверждение, отмена и возврат дня.
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const ADMIN=1,ANNA=2,IVAN=3,LOGIST=4;
let db;
const as=async(n,sql,args=[])=>{await db.exec('reset role');await db.query("select set_config('test.uid',$1,false)",[n?id(n):'']);await db.exec('set role authenticated');try{return (await db.query(sql,args)).rows;}finally{await db.exec('reset role');}};
const apply=(n,changes,op=crypto.randomUUID(),reason='Отсутствие в графике')=>as(n,'select public.planner_absence_apply($1,$2,$3) data',[op,JSON.stringify(changes),reason]).then(r=>r[0].data);
const day=async(n,date)=>(await db.query('select start_h::float8 start_h,end_h::float8 end_h,tol_h::float8 tol_h,absence,absence_prev,proposed_end_h::float8 proposed_end_h,proposed_absence,proposed_by from public.staff_day where engineer=$1 and date=$2',[id(n),date])).rows[0]||null;
const window=async(n,date)=>(await db.query('select dlight_private.planner_window($1,$2) w',[[id(n)],date])).rows[0].w;
const fails=async(promise,text)=>{let error;try{await promise;}catch(e){error=e;}expect(error?.message||'').toContain(text);};

beforeAll(async()=>{
 db=new PGlite();await db.exec(`
 create role anon;create role authenticated;create schema auth;create schema dlight_private;
 grant usage on schema dlight_private to authenticated;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create table public.profiles(id uuid primary key,role text,active boolean default true,full_name text);
 create function public.user_role() returns text language sql stable security definer set search_path='' as $$select role from public.profiles where id=auth.uid() and active$$;
 create function public.is_money_manager() returns boolean language sql stable security definer set search_path to 'public','pg_temp' as $$
  select exists(select 1 from public.profiles p where p.id=auth.uid() and p.active and p.role in ('admin','logist'))$$;
 create table public.settings(id boolean primary key default true,day_start numeric,day_end numeric,tolerance_h numeric);
 insert into public.settings values(true,7,16,1);
 create table public.planner_operations(id uuid primary key,actor_id uuid not null references public.profiles(id),payload_hash text not null,result jsonb not null,created_at timestamptz not null default now());
 create table public.planner_layout_history(id bigint generated always as identity primary key,operation_id uuid not null references public.planner_operations(id),source_key text not null,actor_id uuid not null references public.profiles(id),reason text not null,before_plan jsonb,after_plan jsonb not null,created_at timestamptz not null default now());
 create table public.staff_day(engineer uuid not null references public.profiles(id) on delete cascade,date date not null,
  start_h numeric check(start_h is null or start_h between 0 and 24),end_h numeric check(end_h is null or end_h between 0 and 24),tol_h numeric check(tol_h is null or tol_h between 0 and 8),
  proposed_end_h numeric check(proposed_end_h is null or proposed_end_h between 0 and 24),proposed_by uuid references public.profiles(id),proposed_at timestamptz,primary key(engineer,date));
 alter table public.staff_day enable row level security;
 grant select,insert,update,delete on public.staff_day to authenticated;
 create policy staff_day_read on public.staff_day for select to authenticated using(engineer=(select auth.uid()) or (select public.user_role()) is not null);
 create policy staff_day_manager_write on public.staff_day for all to authenticated using((select public.is_money_manager())) with check((select public.is_money_manager()));
 create policy staff_day_engineer_insert on public.staff_day for insert to authenticated with check(engineer=(select auth.uid()) and proposed_by=(select auth.uid()) and proposed_end_h is not null and start_h is null and end_h is null and tol_h is null);
 create policy staff_day_engineer_update on public.staff_day for update to authenticated using(engineer=(select auth.uid())) with check(engineer=(select auth.uid()) and proposed_by=(select auth.uid()));
 create function public.guard_staff_day() returns trigger language plpgsql security definer set search_path to 'public','pg_temp' as $$
 begin
  if public.is_money_manager() then return new; end if;
  if auth.uid()<>new.engineer then raise exception 'Недостаточно прав'; end if;
  if tg_op='UPDATE' and (new.start_h is distinct from old.start_h or new.end_h is distinct from old.end_h or new.tol_h is distinct from old.tol_h) then raise exception 'Инженер может предложить только новый конец дня'; end if;
  if new.proposed_by is distinct from auth.uid() or new.proposed_end_h is null then raise exception 'Некорректное предложение'; end if;
  new.proposed_at=coalesce(new.proposed_at,now()); return new;
 end $$;
 create trigger staff_day_guard before insert or update on public.staff_day for each row execute function public.guard_staff_day();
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
 insert into public.profiles(id,role,full_name) values('${id(ADMIN)}','admin','Админ'),('${id(ANNA)}','engineer','Анна'),('${id(IVAN)}','engineer','Иван'),('${id(LOGIST)}','logist','Логист');
 insert into public.profiles(id,role,active,full_name) values('${id(5)}','engineer',false,'Уволен');`);
 await db.exec(readFileSync(new URL('../supabase/migrations/20261224120000_planner_absence.sql',import.meta.url),'utf8'));
});
afterAll(async()=>{await db?.close();});

it('closes the working days of a vacation, skips the weekend and keeps the hours for later',async()=>{
 // Пятница 9.10 — понедельник 12.10: суббота и воскресенье в диапазоне не трогаются.
 await as(ADMIN,"insert into public.staff_day(engineer,date,start_h,end_h,tol_h) values($1,'2026-10-12',8,17,2)",[id(IVAN)]);
 const result=await apply(ADMIN,[{action:'set',engineer:id(IVAN),from:'2026-10-09',to:'2026-10-12',absence:'vacation'}]);
 expect(result.days.map(d=>d.date)).toEqual(['2026-10-09','2026-10-12']);
 expect(result.days[0]).toMatchObject({engineer:id(IVAN),before:null,after:{start_h:0,end_h:0,tol_h:0,absence:'vacation',absence_prev:{row:false,start_h:null,end_h:null,tol_h:null}}});
 expect(await day(IVAN,'2026-10-12')).toMatchObject({start_h:0,end_h:0,tol_h:0,absence:'vacation',absence_prev:{row:true,start_h:8,end_h:17,tol_h:2}});
 expect(await day(IVAN,'2026-10-10')).toBe(null);
 for(const date of ['2026-10-09','2026-10-10','2026-10-11','2026-10-12'])expect(await window(IVAN,date)).toBe(null);
 expect(await window(ANNA,'2026-10-09')).toEqual({start:7,end:16,ceiling:17});
 const history=(await db.query("select source_key,before_plan,after_plan->'day'->>'absence' absence from public.planner_layout_history where source_key like 'absence:%' order by id")).rows;
 expect(history.map(h=>[h.source_key,h.absence])).toEqual([['absence:'+id(IVAN)+':2026-10-09','vacation'],['absence:'+id(IVAN)+':2026-10-12','vacation']]);
 // Снять отсутствие: пятница — снова обычный день (строки нет), понедельник — прежние 8–17 и 2 ч сверхурочных.
 const cleared=await apply(ADMIN,[{action:'clear',engineer:id(IVAN),from:'2026-10-09',to:'2026-10-12'}]);
 expect(cleared.days.map(d=>[d.date,d.after])).toEqual([['2026-10-09',null],['2026-10-12',expect.objectContaining({start_h:8,end_h:17,tol_h:2,absence:null,absence_prev:null})]]);
 expect(await day(IVAN,'2026-10-09')).toBe(null);
 expect(await window(IVAN,'2026-10-12')).toEqual({start:8,end:17,ceiling:19});
});

it('marks an absence from an hour: the day ends then, and the reason stays',async()=>{
 const result=await apply(ADMIN,[{action:'set',engineer:id(ANNA),from:'2026-10-06',absence:'dayoff',from_h:12}]);
 expect(result.days[0].after).toMatchObject({start_h:7,end_h:12,tol_h:0,absence:'dayoff'});
 expect(await window(ANNA,'2026-10-06')).toEqual({start:7,end:12,ceiling:12});
 await fails(apply(ADMIN,[{action:'set',engineer:id(ANNA),from:'2026-10-07',absence:'dayoff',from_h:18}]),'внутри рабочего дня');
 await fails(apply(ADMIN,[{action:'set',engineer:id(ANNA),from:'2026-10-07',to:'2026-10-08',absence:'dayoff',from_h:12}]),'только на один день');
 await fails(apply(ADMIN,[{action:'set',engineer:id(ANNA),from:'2026-10-10',to:'2026-10-11',absence:'vacation'}]),'нет рабочих часов');
 await fails(apply(ADMIN,[{action:'set',engineer:id(ANNA),from:'2026-10-07',absence:'holiday'}]),'причину');
 await apply(ADMIN,[{action:'clear',engineer:id(ANNA),from:'2026-10-06'}]);
 expect(await day(ANNA,'2026-10-06')).toBe(null);
});

it('lets an engineer only request an absence for themselves; the admin accepts or declines',async()=>{
 await fails(apply(ANNA,[{action:'set',engineer:id(ANNA),from:'2026-10-13',absence:'sick'}]),'администратор');
 await fails(apply(ANNA,[{action:'request',engineer:id(IVAN),from:'2026-10-13',absence:'sick'}]),'администратор');
 await fails(apply(ADMIN,[{action:'request',engineer:id(ANNA),from:'2026-10-13',absence:'sick'}]),'сразу');
 const asked=await apply(ANNA,[{action:'request',engineer:id(ANNA),from:'2026-10-13',to:'2026-10-14',absence:'sick'}]);
 expect(asked.days.map(d=>d.after)).toEqual([expect.objectContaining({proposed_absence:'sick',proposed_by:id(ANNA),start_h:null,absence:null}),expect.objectContaining({proposed_absence:'sick'})]);
 // Запрос не меняет окно, пока его не подтвердили.
 expect(await window(ANNA,'2026-10-13')).toEqual({start:7,end:16,ceiling:17});
 const accepted=await apply(ADMIN,[{action:'accept',engineer:id(ANNA),from:'2026-10-13',to:'2026-10-14'}]);
 expect(accepted.days.map(d=>d.after)).toEqual([expect.objectContaining({absence:'sick',start_h:0,end_h:0,proposed_absence:null,proposed_by:null}),expect.objectContaining({absence:'sick'})]);
 expect(await window(ANNA,'2026-10-14')).toBe(null);
 // Снятие подтверждённого запроса не оставляет пустых строк: своих часов у дня не было.
 expect((await day(ANNA,'2026-10-13')).absence_prev).toEqual({row:false,start_h:null,end_h:null,tol_h:null});
 await apply(ADMIN,[{action:'clear',engineer:id(ANNA),from:'2026-10-13',to:'2026-10-14'}]);
 expect(await day(ANNA,'2026-10-13')).toBe(null);expect(await window(ANNA,'2026-10-13')).toEqual({start:7,end:16,ceiling:17});
 // Запрос на половину дня, отмена своего запроса, отклонение администратором.
 await apply(IVAN,[{action:'request',engineer:id(IVAN),from:'2026-10-15',absence:'other',from_h:14}]);
 expect(await day(IVAN,'2026-10-15')).toMatchObject({proposed_absence:'other',proposed_end_h:14});
 await fails(apply(ANNA,[{action:'cancel',engineer:id(IVAN),from:'2026-10-15'}]),'администратор');
 await apply(IVAN,[{action:'cancel',engineer:id(IVAN),from:'2026-10-15'}]);
 expect(await day(IVAN,'2026-10-15')).toBe(null);
 await apply(IVAN,[{action:'request',engineer:id(IVAN),from:'2026-10-16',absence:'dayoff'}]);
 await apply(ADMIN,[{action:'decline',engineer:id(IVAN),from:'2026-10-16'}]);
 expect(await day(IVAN,'2026-10-16')).toBe(null);
 await fails(apply(ADMIN,[{action:'accept',engineer:id(IVAN),from:'2026-10-16'}]),'Запроса отсутствия');
 // Логист отсутствие не ставит.
 await fails(apply(LOGIST,[{action:'set',engineer:id(IVAN),from:'2026-10-19',absence:'vacation'}]),'администратор');
});

it('keeps the old end-of-day request working and stops direct absence writes by an engineer',async()=>{
 await as(ANNA,"insert into public.staff_day(engineer,date,proposed_end_h,proposed_by) values($1,'2026-10-20',18,$1)",[id(ANNA)]);
 expect(await day(ANNA,'2026-10-20')).toMatchObject({proposed_end_h:18,proposed_by:id(ANNA)});
 await fails(as(ANNA,"update public.staff_day set absence='vacation',absence_prev='{}' where engineer=$1 and date='2026-10-20'",[id(ANNA)]),'только запросить');
 await fails(as(ANNA,"insert into public.staff_day(engineer,date,start_h,end_h,proposed_end_h,proposed_by) values($1,'2026-10-21',0,0,18,$1)",[id(ANNA)]),'');
});

it('undoes and redoes a change only while the day is as it was left',async()=>{
 const first=await apply(ADMIN,[{action:'set',engineer:id(IVAN),from:'2026-10-26',absence:'vacation'}]);
 const [{before,after}]=first.days;
 const undo=await apply(ADMIN,[{action:'restore',engineer:id(IVAN),from:'2026-10-26',row:before,expected:after}]);
 expect(undo.days[0].after).toBe(null);
 expect(await day(IVAN,'2026-10-26')).toBe(null);
 // Повтор: та же операция ещё раз возвращает прежний ответ, а чужой ответ с тем же номером запрещён.
 const op=crypto.randomUUID(),redo=[{action:'restore',engineer:id(IVAN),from:'2026-10-26',row:after,expected:null}];
 const again=await apply(ADMIN,redo,op);
 expect(await apply(ADMIN,redo,op)).toEqual(again);
 await fails(apply(ADMIN,[{action:'clear',engineer:id(IVAN),from:'2026-10-26'}],op),'уже использован');
 expect(await day(IVAN,'2026-10-26')).toMatchObject({absence:'vacation'});
 await fails(apply(ADMIN,[{action:'restore',engineer:id(IVAN),from:'2026-10-26',row:null,expected:null}]),'уже изменился');
 // Инженер возвращает только свой запрос.
 const asked=await apply(ANNA,[{action:'request',engineer:id(ANNA),from:'2026-10-27',absence:'dayoff'}]);
 await apply(ANNA,[{action:'restore',engineer:id(ANNA),from:'2026-10-27',row:asked.days[0].before,expected:asked.days[0].after}]);
 expect(await day(ANNA,'2026-10-27')).toBe(null);
 await fails(apply(ANNA,[{action:'restore',engineer:id(IVAN),from:'2026-10-26',row:null,expected:after}]),'администратор');
 await fails(apply(ANNA,[{action:'restore',engineer:id(ANNA),from:'2026-10-28',row:{start_h:0,end_h:0,tol_h:0,absence:'vacation',absence_prev:{}},expected:null}]),'только свой запрос');
});
