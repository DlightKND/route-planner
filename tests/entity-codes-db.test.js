import {it,expect} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
const migration=readFileSync(new URL('../supabase/migrations/20270101020000_entity_codes.sql',import.meta.url),'utf8');

// Схема — только то, что трогает миграция: три таблицы с создателем и датой, профили, роль.
async function setup(){
 const db=new PGlite();
 await db.exec(`create schema dlight_private;create schema auth;create role authenticated;create role anon;
  create table auth.session(uid uuid,role text);
  create function auth.uid() returns uuid language sql stable as $$ select uid from auth.session limit 1 $$;
  create table public.profiles(id uuid primary key,role text);
  create function public.user_role() returns text language sql stable as $$ select role from auth.session limit 1 $$;
  create table public.jobs(id uuid primary key default gen_random_uuid(),number bigint generated always as identity,created_by uuid,created_at timestamptz default now(),notes text);
  create table public.service_orders(id uuid primary key default gen_random_uuid(),number bigint generated always as identity,created_by uuid,created_at timestamptz default now(),title text);
  create table public.trips(id uuid primary key default gen_random_uuid(),number bigint generated always as identity,created_by uuid,created_at timestamptz default now(),status text default 'planned');
  create table public.trigger_log(name text);
  create function public.forbid() returns trigger language plpgsql as $$ begin insert into public.trigger_log values(tg_table_name);raise exception 'row trigger fired on %',tg_table_name; end $$;
  create trigger jobs_guard before update on public.jobs for each row execute function public.forbid();
  create trigger orders_guard before update on public.service_orders for each row execute function public.forbid();
  create trigger trips_guard before update on public.trips for each row execute function public.forbid();
  insert into public.profiles values('00000000-0000-0000-0000-00000000000a','admin'),('00000000-0000-0000-0000-00000000000e','engineer');
  insert into public.jobs(created_at,notes) values('2026-11-10 07:00+02','a'),('2026-11-10 21:30+02','b'),('2026-11-10 23:30+02','c'),('2026-11-09 23:59+02','z');
  insert into public.service_orders(created_at,title) values('2026-11-10 09:00+02','t1'),('2026-11-10 08:00+02','t0');
  insert into public.trips(created_at) values('2026-12-31 23:10+02');`);
 return db;
}
const rows=async(db,sql)=>(await db.query(sql)).rows;

it('renumbers existing records by creation day in Kyiv without firing row triggers',async()=>{
 const db=await setup();try{
  await db.exec(migration);
  expect((await rows(db,'select count(*)::int n from public.trigger_log'))[0].n).toBe(0);
  expect((await rows(db,`select notes,code from public.jobs order by number`)).map(r=>[r.notes,r.code])).toEqual([
   ['a','С-З-101126-01'],['b','С-З-101126-02'],['c','С-З-101126-03'],['z','С-З-091126-01']]);
  // Порядок внутри дня — по времени создания, не по прежнему номеру.
  expect((await rows(db,`select title,code from public.service_orders order by code`)).map(r=>[r.title,r.code])).toEqual([['t0','С-Д-101126-01'],['t1','С-Д-101126-02']]);
  expect((await rows(db,`select code from public.trips`))[0].code).toBe('С-В-311226-01');
  // Прежний номер остаётся.
  expect((await rows(db,`select number from public.jobs where notes='a'`))[0].number).toBe(1);
 }finally{await db.close();}
},20000);

it('numbers new records by the creator department, keeps numbers immutable and guards the department',async()=>{
 const db=await setup();try{
  await db.exec(migration);
  await db.exec(`drop trigger jobs_guard on public.jobs;drop trigger trips_guard on public.trips;`);
  await db.exec(`insert into public.jobs(created_at,notes) values('2026-11-10 12:00+02','d')`);
  expect((await rows(db,`select code from public.jobs where notes='d'`))[0].code).toBe('С-З-101126-04');
  await db.exec(`insert into public.departments values('М','Монтаж');update public.profiles set department_code='М' where role='engineer';
   insert into public.jobs(created_by,created_at,notes) values('00000000-0000-0000-0000-00000000000e','2026-11-10 13:00+02','e'),('00000000-0000-0000-0000-00000000000e','2026-11-10 14:00+02','f')`);
  expect((await rows(db,`select code from public.jobs where notes in ('e','f') order by created_at`)).map(r=>r.code)).toEqual(['М-З-101126-01','М-З-101126-02']);
  await db.exec(`insert into public.trips(created_at) values('2026-12-31 23:50+02')`);
  expect((await rows(db,`select code from public.trips order by created_at desc limit 1`))[0].code).toBe('С-В-311226-02');
  await db.exec(`update public.jobs set code='X',department_code='М' where notes='d'`);
  expect((await rows(db,`select code,department_code from public.jobs where notes='d'`))[0]).toEqual({code:'С-З-101126-04',department_code:'С'});
  // Инженер не меняет себе отдел; администратор — меняет.
  await db.exec(`insert into auth.session values('00000000-0000-0000-0000-00000000000e','engineer')`);
  await expect(db.exec(`update public.profiles set department_code='С' where role='engineer'`)).rejects.toThrow(/администратор/);
  await db.exec(`update auth.session set uid='00000000-0000-0000-0000-00000000000a',role='admin'`);
  await db.exec(`update public.profiles set department_code='С' where role='engineer'`);
  await expect(db.exec(`insert into public.departments values('Сервис','x')`)).rejects.toThrow();
 }finally{await db.close();}
},20000);

// Справочник номеров из второй миграции: отдаёт id, вид, прежний и новый номер — только сотрудникам.
const texts=readFileSync(new URL('../supabase/migrations/20270101030000_entity_code_texts.sql',import.meta.url),'utf8');
const directory=texts.slice(texts.indexOf('create or replace function public.entity_code_directory()'),texts.indexOf('-- dlight_private.accept_trip_period'));
it('gives staff the whole directory of numbers as one array and nothing to others',async()=>{
 const db=await setup();try{
  await db.exec(migration);
  await db.exec(`alter table public.profiles add column active boolean default true;
   create function public.is_staff() returns boolean language sql stable as $$ select exists(select 1 from public.profiles where id=auth.uid() and active) $$;`);
  await db.exec(directory);
  await db.exec(`insert into auth.session values('00000000-0000-0000-0000-00000000000e','engineer')`);
  const list=(await rows(db,'select public.entity_code_directory() d'))[0].d;
  expect(list).toHaveLength(7);
  expect(list).toContainEqual({id:expect.any(String),kind:'trip',number:1,code:'С-В-311226-01'});
  expect(Object.keys(list[0]).sort()).toEqual(['code','id','kind','number']);
  await db.exec(`update public.profiles set active=false where role='engineer'`);
  expect((await rows(db,'select public.entity_code_directory() d'))[0].d).toEqual([]);
 }finally{await db.close();}
},20000);
