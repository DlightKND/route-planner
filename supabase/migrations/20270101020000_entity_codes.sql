-- Единая нумерация заявок, заданий и выездов (01.01.2027).
-- Номер: отдел — вид записи — дата создания ДДММГГ — номер за день, например «С-З-101126-01»
-- (первая заявка сервиса за 10.11.2026). З — заявка, Д — задание, В — выезд. Счётчик свой
-- у каждого отдела, вида записи и дня; дата — день создания по Киеву. Отдел записи — отдел
-- сотрудника, который её создал. Прежний сквозной номер (public.*.number) остаётся внутренним
-- и для поиска; на экране показывается code.
begin;

-- ---------- Отделы ----------
create table if not exists public.departments (
  code text primary key check (code ~ '^[А-ЯЁA-Z]{1,3}$'),
  name text not null check (length(btrim(name)) between 1 and 80),
  created_at timestamptz not null default now()
);
comment on table public.departments is 'Отделы: код отдела — первая часть номера заявки, задания и выезда.';
insert into public.departments(code,name) values ('С','Сервис') on conflict (code) do nothing;
alter table public.departments enable row level security;
drop policy if exists departments_read on public.departments;
create policy departments_read on public.departments for select to authenticated using (true);
drop policy if exists departments_admin_write on public.departments;
create policy departments_admin_write on public.departments for all to authenticated
  using (coalesce(public.user_role()='admin',false)) with check (coalesce(public.user_role()='admin',false));
grant select on public.departments to authenticated;
grant insert, update, delete on public.departments to authenticated;

-- Отдел сотрудника. Меняет только администратор.
alter table public.profiles add column if not exists department_code text not null default 'С'
  references public.departments(code) on update cascade;
comment on column public.profiles.department_code is 'Отдел сотрудника: из него берётся отдел новых заявок, заданий и выездов.';
create or replace function dlight_private.guard_profile_department() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.department_code is distinct from old.department_code
     and auth.uid() is not null and coalesce(public.user_role(),'')<>'admin' then
    raise exception 'Отдел сотрудника меняет администратор' using errcode='42501';
  end if;
  return new;
end $$;
drop trigger if exists profiles_department_guard on public.profiles;
create trigger profiles_department_guard before update of department_code on public.profiles
  for each row execute function dlight_private.guard_profile_department();

-- ---------- Номера ----------
create table if not exists public.entity_code_counters (
  department_code text not null references public.departments(code) on update cascade,
  kind text not null check (kind in ('З','Д','В')),
  on_day date not null,
  last integer not null check (last>0),
  primary key (department_code,kind,on_day)
);
comment on table public.entity_code_counters is 'Последний выданный номер за день по отделу и виду записи.';
alter table public.entity_code_counters enable row level security;
revoke all on public.entity_code_counters from anon, authenticated;

alter table public.jobs add column if not exists department_code text not null default 'С' references public.departments(code) on update cascade;
alter table public.service_orders add column if not exists department_code text not null default 'С' references public.departments(code) on update cascade;
alter table public.trips add column if not exists department_code text not null default 'С' references public.departments(code) on update cascade;
alter table public.jobs add column if not exists code text;
alter table public.service_orders add column if not exists code text;
alter table public.trips add column if not exists code text;

create or replace function dlight_private.entity_code(p_department text,p_kind text,p_day date,p_seq integer) returns text
language sql immutable set search_path='' as $$
  select p_department||'-'||p_kind||'-'||to_char(p_day,'DDMMYY')||'-'||lpad(p_seq::text,2,'0')
$$;

-- Новая запись получает номер при создании; номер не меняется.
create or replace function dlight_private.assign_entity_code() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  v_kind text := case tg_table_name when 'jobs' then 'З' when 'service_orders' then 'Д' when 'trips' then 'В' end;
  v_day date;
  v_seq integer;
begin
  if tg_op='UPDATE' then
    new.code := old.code;
    new.department_code := old.department_code;
    return new;
  end if;
  select p.department_code into new.department_code from public.profiles p
    where p.id=coalesce(new.created_by,auth.uid());
  new.department_code := coalesce(new.department_code,'С');
  v_day := (coalesce(new.created_at,now()) at time zone 'Europe/Kyiv')::date;
  insert into public.entity_code_counters as c(department_code,kind,on_day,last)
    values (new.department_code,v_kind,v_day,1)
    on conflict (department_code,kind,on_day) do update set last=c.last+1
    returning c.last into v_seq;
  new.code := dlight_private.entity_code(new.department_code,v_kind,v_day,v_seq);
  return new;
end $$;

-- ---------- Перенумерация созданных записей: по дате создания, без срабатывания строковых триггеров ----------
alter table public.jobs disable trigger user;
alter table public.service_orders disable trigger user;
alter table public.trips disable trigger user;

create temporary table entity_code_backfill on commit drop as
with source as (
  select 'jobs'::text tbl,j.id,'З'::text kind,coalesce(p.department_code,'С') department_code,
    (j.created_at at time zone 'Europe/Kyiv')::date as on_day,j.created_at,j.number
  from public.jobs j left join public.profiles p on p.id=j.created_by
  union all
  select 'service_orders',o.id,'Д',coalesce(p.department_code,'С'),(o.created_at at time zone 'Europe/Kyiv')::date,o.created_at,o.number
  from public.service_orders o left join public.profiles p on p.id=o.created_by
  union all
  select 'trips',t.id,'В',coalesce(p.department_code,'С'),(t.created_at at time zone 'Europe/Kyiv')::date,t.created_at,t.number
  from public.trips t left join public.profiles p on p.id=t.created_by
)
select tbl,id,kind,department_code,on_day,
  row_number() over (partition by department_code,kind,on_day order by created_at,number)::integer seq
from source;

update public.jobs j set department_code=b.department_code,code=dlight_private.entity_code(b.department_code,b.kind,b.on_day,b.seq)
  from entity_code_backfill b where b.tbl='jobs' and b.id=j.id;
update public.service_orders o set department_code=b.department_code,code=dlight_private.entity_code(b.department_code,b.kind,b.on_day,b.seq)
  from entity_code_backfill b where b.tbl='service_orders' and b.id=o.id;
update public.trips t set department_code=b.department_code,code=dlight_private.entity_code(b.department_code,b.kind,b.on_day,b.seq)
  from entity_code_backfill b where b.tbl='trips' and b.id=t.id;

insert into public.entity_code_counters(department_code,kind,on_day,last)
  select department_code,kind,on_day,max(seq) from entity_code_backfill group by 1,2,3
  on conflict (department_code,kind,on_day) do update set last=greatest(public.entity_code_counters.last,excluded.last);

alter table public.jobs enable trigger user;
alter table public.service_orders enable trigger user;
alter table public.trips enable trigger user;

alter table public.jobs alter column code set not null;
alter table public.service_orders alter column code set not null;
alter table public.trips alter column code set not null;
create unique index if not exists jobs_code_key on public.jobs(code);
create unique index if not exists service_orders_code_key on public.service_orders(code);
create unique index if not exists trips_code_key on public.trips(code);

-- Триггер номера ставится после перенумерации; имя с «0» — раньше остальных BEFORE-триггеров.
drop trigger if exists "0_entity_code" on public.jobs;
create trigger "0_entity_code" before insert or update of code,department_code on public.jobs
  for each row execute function dlight_private.assign_entity_code();
drop trigger if exists "0_entity_code" on public.service_orders;
create trigger "0_entity_code" before insert or update of code,department_code on public.service_orders
  for each row execute function dlight_private.assign_entity_code();
drop trigger if exists "0_entity_code" on public.trips;
create trigger "0_entity_code" before insert or update of code,department_code on public.trips
  for each row execute function dlight_private.assign_entity_code();

comment on column public.jobs.code is 'Номер заявки: отдел-З-ДДММГГ-номер за день, например «С-З-101126-01». Назначается при создании и не меняется.';
comment on column public.service_orders.code is 'Номер задания: отдел-Д-ДДММГГ-номер за день. Назначается при создании и не меняется.';
comment on column public.trips.code is 'Номер выезда: отдел-В-ДДММГГ-номер за день. Назначается при создании и не меняется.';
comment on column public.jobs.number is 'Прежний сквозной номер заявки: внутренний порядок и поиск; на экране — code.';
comment on column public.service_orders.number is 'Прежний сквозной номер задания: внутренний порядок и поиск; на экране — code.';
comment on column public.trips.number is 'Прежний сквозной номер выезда: внутренний порядок и поиск; на экране — code.';

commit;
