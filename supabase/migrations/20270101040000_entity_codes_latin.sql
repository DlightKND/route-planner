-- Единая нумерация, шаг 3 (01.01.2027): латинские обозначения, дата с дробями и номер у GPS-записи.
-- Номер: отдел — вид — день ДД/ММ/ГГ по Киеву — номер за день:
--   DLS-REQ-20/11/26-01 — заявка, DLS-TSK-… — задание, DLS-TRP-… — выезд, DLS-GPS-… — GPS-запись.
-- Отдел «Сервис» теперь DLS: кириллическая «С» и латинская «C» выглядят одинаково, поэтому в номере
-- только латиница. GPS-запись выезда (trips.gps_code) получает номер в день начала выезда,
-- запись без выезда и дополнительная (unassigned_tracks.code) — в день начала записи.
-- Все записи перенумерованы заново тем же порядком: внутри дня — по времени, затем по прежнему номеру.

begin;

-- Отдел DLS вместо С. Строки перевешиваются явно: каскад по ключу запустил бы триггер номера,
-- который не даёт менять отдел записи.
alter table public.departments drop constraint if exists departments_code_check;
insert into public.departments(code,name) values ('DLS','Сервис') on conflict (code) do nothing;

alter table public.jobs disable trigger user;
alter table public.service_orders disable trigger user;
alter table public.trips disable trigger user;

update public.profiles set department_code='DLS' where department_code='С';
update public.jobs set department_code='DLS' where department_code='С';
update public.service_orders set department_code='DLS' where department_code='С';
update public.trips set department_code='DLS' where department_code='С';
delete from public.entity_code_counters;
delete from public.departments where code='С';
alter table public.departments add constraint departments_code_check check (code ~ '^[A-Z]{1,4}$');

alter table public.profiles alter column department_code set default 'DLS';
alter table public.jobs alter column department_code set default 'DLS';
alter table public.service_orders alter column department_code set default 'DLS';
alter table public.trips alter column department_code set default 'DLS';

alter table public.entity_code_counters drop constraint if exists entity_code_counters_kind_check;
alter table public.entity_code_counters add constraint entity_code_counters_kind_check check (kind in ('REQ','TSK','TRP','GPS'));

alter table public.trips add column if not exists gps_code text;
alter table public.unassigned_tracks add column if not exists department_code text not null default 'DLS'
  references public.departments(code) on update cascade;
alter table public.unassigned_tracks add column if not exists code text;

create or replace function dlight_private.entity_code(p_department text,p_kind text,p_day date,p_seq integer) returns text
language sql immutable set search_path='' as $$
  select p_department||'-'||p_kind||'-'||to_char(p_day,'DD/MM/YY')||'-'||lpad(p_seq::text,2,'0')
$$;

-- Следующий номер дня: счётчик свой у отдела, вида и дня.
create or replace function dlight_private.next_entity_code(p_department text,p_kind text,p_day date) returns text
language plpgsql security definer set search_path='' as $$
declare v_seq integer;
begin
  insert into public.entity_code_counters as c(department_code,kind,on_day,last)
    values (p_department,p_kind,p_day,1)
    on conflict (department_code,kind,on_day) do update set last=c.last+1
    returning c.last into v_seq;
  return dlight_private.entity_code(p_department,p_kind,p_day,v_seq);
end $$;
revoke all on function dlight_private.next_entity_code(text,text,date) from public, anon, authenticated;

create or replace function dlight_private.assign_entity_code() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  v_kind text := case tg_table_name when 'jobs' then 'REQ' when 'service_orders' then 'TSK'
    when 'trips' then 'TRP' when 'unassigned_tracks' then 'GPS' end;
begin
  if tg_op='UPDATE' then
    -- Номер и отдел записи не меняются. У выезда номер GPS-записи появляется, когда выезд начался.
    new.code := old.code;
    new.department_code := old.department_code;
    if tg_table_name='trips' then
      new.gps_code := old.gps_code;
      if old.gps_code is null and new.started_at is not null then
        new.gps_code := dlight_private.next_entity_code(new.department_code,'GPS',(new.started_at at time zone 'Europe/Kyiv')::date);
      end if;
    end if;
    return new;
  end if;
  if tg_table_name='unassigned_tracks' then
    -- Запись GPS пишет устройство машины, создателя у неё нет: отдел — по умолчанию.
    new.department_code := coalesce(new.department_code,'DLS');
    new.code := dlight_private.next_entity_code(new.department_code,'GPS',
      (coalesce(new.started_at,new.created_at,now()) at time zone 'Europe/Kyiv')::date);
    return new;
  end if;
  select p.department_code into new.department_code from public.profiles p
    where p.id=coalesce(new.created_by,auth.uid());
  new.department_code := coalesce(new.department_code,'DLS');
  new.code := dlight_private.next_entity_code(new.department_code,v_kind,
    (coalesce(new.created_at,now()) at time zone 'Europe/Kyiv')::date);
  if tg_table_name='trips' then
    new.gps_code := case when new.started_at is not null then
      dlight_private.next_entity_code(new.department_code,'GPS',(new.started_at at time zone 'Europe/Kyiv')::date) end;
  end if;
  return new;
end $$;

-- Перенумерация без срабатывания других триггеров строк.
alter table public.unassigned_tracks disable trigger user;

create temporary table entity_code_backfill on commit drop as
with source as (
  select 'jobs'::text tbl,j.id,'REQ'::text kind,j.department_code,
    (j.created_at at time zone 'Europe/Kyiv')::date as on_day,j.created_at as at_ts,j.number
  from public.jobs j
  union all
  select 'service_orders',o.id,'TSK',o.department_code,(o.created_at at time zone 'Europe/Kyiv')::date,o.created_at,o.number
  from public.service_orders o
  union all
  select 'trips',t.id,'TRP',t.department_code,(t.created_at at time zone 'Europe/Kyiv')::date,t.created_at,t.number
  from public.trips t
  union all
  select 'trips_gps',t.id,'GPS',t.department_code,(t.started_at at time zone 'Europe/Kyiv')::date,t.started_at,t.number
  from public.trips t where t.started_at is not null
  union all
  select 'unassigned_tracks',u.id,'GPS',u.department_code,(u.started_at at time zone 'Europe/Kyiv')::date,u.started_at,null::bigint
  from public.unassigned_tracks u
)
select tbl,id,kind,department_code,on_day,
  row_number() over (partition by department_code,kind,on_day order by at_ts,number nulls last,tbl,id)::integer seq
from source;

update public.jobs j set code=dlight_private.entity_code(b.department_code,b.kind,b.on_day,b.seq)
  from entity_code_backfill b where b.tbl='jobs' and b.id=j.id;
update public.service_orders o set code=dlight_private.entity_code(b.department_code,b.kind,b.on_day,b.seq)
  from entity_code_backfill b where b.tbl='service_orders' and b.id=o.id;
update public.trips t set code=dlight_private.entity_code(b.department_code,b.kind,b.on_day,b.seq)
  from entity_code_backfill b where b.tbl='trips' and b.id=t.id;
update public.trips t set gps_code=dlight_private.entity_code(b.department_code,b.kind,b.on_day,b.seq)
  from entity_code_backfill b where b.tbl='trips_gps' and b.id=t.id;
update public.unassigned_tracks u set code=dlight_private.entity_code(b.department_code,b.kind,b.on_day,b.seq)
  from entity_code_backfill b where b.tbl='unassigned_tracks' and b.id=u.id;

insert into public.entity_code_counters(department_code,kind,on_day,last)
  select department_code,kind,on_day,max(seq) from entity_code_backfill group by 1,2,3;

alter table public.jobs enable trigger user;
alter table public.service_orders enable trigger user;
alter table public.trips enable trigger user;
alter table public.unassigned_tracks enable trigger user;

alter table public.unassigned_tracks alter column code set not null;
create unique index if not exists unassigned_tracks_code_key on public.unassigned_tracks(code);
create unique index if not exists trips_gps_code_key on public.trips(gps_code);

drop trigger if exists "0_entity_code" on public.trips;
create trigger "0_entity_code" before insert or update of code,department_code,gps_code,started_at on public.trips
  for each row execute function dlight_private.assign_entity_code();
drop trigger if exists "0_entity_code" on public.unassigned_tracks;
create trigger "0_entity_code" before insert or update of code,department_code on public.unassigned_tracks
  for each row execute function dlight_private.assign_entity_code();

-- Справочник номеров: и GPS-записи. Запись выезда — ключ «trip:<id выезда>», как в журнале GPS.
create or replace function public.entity_code_directory()
returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'number',x.number,'code',x.code)),'[]'::jsonb)
  from (
    select j.id::text id,'job'::text kind,j.number,j.code from public.jobs j
    union all
    select o.id::text,'order',o.number,o.code from public.service_orders o
    union all
    select t.id::text,'trip',t.number,t.code from public.trips t
    union all
    select 'trip:'||t.id,'gps',null,t.gps_code from public.trips t where t.gps_code is not null
    union all
    select u.id::text,'gps',null,u.code from public.unassigned_tracks u
  ) x
  where coalesce(public.is_staff(),false)
$$;
revoke all on function public.entity_code_directory() from public, anon;
grant execute on function public.entity_code_directory() to authenticated;

comment on table public.departments is 'Отделы: код отдела (латиница) — первая часть номера записи.';
comment on column public.jobs.code is 'Номер заявки: отдел-REQ-ДД/ММ/ГГ-номер за день, например «DLS-REQ-20/11/26-01». Назначается при создании и не меняется.';
comment on column public.service_orders.code is 'Номер задания: отдел-TSK-ДД/ММ/ГГ-номер за день. Назначается при создании и не меняется.';
comment on column public.trips.code is 'Номер выезда: отдел-TRP-ДД/ММ/ГГ-номер за день. Назначается при создании и не меняется.';
comment on column public.trips.gps_code is 'Номер GPS-записи выезда: отдел-GPS-ДД/ММ/ГГ-номер за день начала выезда. Назначается, когда выезд начался.';
comment on column public.unassigned_tracks.code is 'Номер GPS-записи: отдел-GPS-ДД/ММ/ГГ-номер за день начала записи. Назначается при создании и не меняется.';
comment on column public.unassigned_tracks.department_code is 'Отдел GPS-записи: первая часть номера.';

commit;
