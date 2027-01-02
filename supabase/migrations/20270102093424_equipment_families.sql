-- Семейства и производители техники (19.12.2026).
--
-- Тип техники и производитель у модели были свободным текстом: в каталоге
-- рядом жили «Кран-манипулятор» и «Кран-маніпулятор», «Hiab» и «Hiab (Cargotec)»,
-- а применимость работ «по типам» сравнивалась с этим текстом буквально.
-- Теперь это справочники («папки»): семейство и производитель выбираются
-- из списка, вручную пишется только название модели.
--
-- Текстовые поля equipment_models.kind и .manufacturer остаются и всегда
-- равны названиям из справочников: их читают карточки техники, подписи
-- и применимость работ (fin.work_catalog.applicable_kinds хранит названия).
-- Переименование папки обновляет модели и применимость работ.

create table if not exists public.equipment_families (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  -- Подставляется в новую модель семейства как базовый интервал ТО.
  service_interval_hours numeric check (service_interval_hours is null or service_interval_hours >= 0),
  created_at timestamptz not null default now()
);
create unique index if not exists equipment_families_name_key on public.equipment_families (lower(btrim(name)));

create table if not exists public.equipment_manufacturers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  created_at timestamptz not null default now()
);
create unique index if not exists equipment_manufacturers_name_key on public.equipment_manufacturers (lower(btrim(name)));

alter table public.equipment_models
  add column if not exists family_id uuid references public.equipment_families(id) on delete restrict,
  add column if not exists manufacturer_id uuid references public.equipment_manufacturers(id) on delete restrict;
create index if not exists equipment_models_family_idx on public.equipment_models (family_id);
create index if not exists equipment_models_manufacturer_idx on public.equipment_models (manufacturer_id);

-- Читают все сотрудники, правят — как модели.
alter table public.equipment_families enable row level security;
alter table public.equipment_manufacturers enable row level security;
drop policy if exists equipment_families_read on public.equipment_families;
create policy equipment_families_read on public.equipment_families for select using (is_staff());
drop policy if exists equipment_families_write on public.equipment_families;
create policy equipment_families_write on public.equipment_families for all
  using (user_role() = any (array['admin', 'logist'])) with check (user_role() = any (array['admin', 'logist']));
drop policy if exists equipment_manufacturers_read on public.equipment_manufacturers;
create policy equipment_manufacturers_read on public.equipment_manufacturers for select using (is_staff());
drop policy if exists equipment_manufacturers_write on public.equipment_manufacturers;
create policy equipment_manufacturers_write on public.equipment_manufacturers for all
  using (user_role() = any (array['admin', 'logist'])) with check (user_role() = any (array['admin', 'logist']));
grant select, insert, update, delete on public.equipment_families, public.equipment_manufacturers to authenticated;

-- Названия семейств — по-украински, как в документах клиентов.
create or replace function public.equipment_family_name(raw text)
returns text language sql immutable as $$
  select case btrim(coalesce(raw, ''))
    when 'Кран-манипулятор' then 'Кран-маніпулятор'
    when 'Причіп інш.' then 'Причіп інший'
    else btrim(coalesce(raw, ''))
  end
$$;

-- Перенос существующих названий в справочники.
insert into public.equipment_families (name)
select distinct public.equipment_family_name(kind) from public.equipment_models
where length(public.equipment_family_name(kind)) > 0
on conflict ((lower(btrim(name)))) do nothing;

insert into public.equipment_manufacturers (name)
select distinct btrim(manufacturer) from public.equipment_models
where length(btrim(coalesce(manufacturer, ''))) > 0
on conflict ((lower(btrim(name)))) do nothing;

update public.equipment_models m set family_id = f.id
from public.equipment_families f
where m.family_id is null and lower(f.name) = lower(public.equipment_family_name(m.kind));

update public.equipment_models m set manufacturer_id = x.id
from public.equipment_manufacturers x
where m.manufacturer_id is null and lower(x.name) = lower(btrim(m.manufacturer));

-- Базовый интервал семейства — самый частый ненулевой интервал его моделей.
update public.equipment_families f set service_interval_hours = s.hours
from (
  select family_id, mode() within group (order by service_interval_hours) hours
  from public.equipment_models where family_id is not null and service_interval_hours > 0
  group by family_id
) s
where f.id = s.family_id and f.service_interval_hours is null;

-- Применимость работ — по новым названиям.
update fin.work_catalog
set applicable_kinds = array(select public.equipment_family_name(k) from unnest(applicable_kinds) k)
where applicable_kinds is not null and exists (
  select 1 from unnest(applicable_kinds) k where public.equipment_family_name(k) <> k
);

-- Текст у модели всегда равен названию из справочника.
create or replace function public.equipment_models_sync_names()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.family_id is not null then
    select name into new.kind from public.equipment_families where id = new.family_id;
  end if;
  if new.manufacturer_id is not null then
    select name into new.manufacturer from public.equipment_manufacturers where id = new.manufacturer_id;
  end if;
  return new;
end
$$;
drop trigger if exists equipment_models_sync_names on public.equipment_models;
create trigger equipment_models_sync_names
  before insert or update of family_id, manufacturer_id, kind, manufacturer on public.equipment_models
  for each row execute function public.equipment_models_sync_names();

update public.equipment_models set family_id = family_id where family_id is not null or manufacturer_id is not null;

-- Переименовали папку — меняются модели и применимость работ.
create or replace function public.equipment_family_renamed()
returns trigger language plpgsql security definer set search_path = public, fin as $$
begin
  if new.name is distinct from old.name then
    update public.equipment_models set kind = new.name where family_id = new.id;
    update fin.work_catalog set applicable_kinds = array_replace(applicable_kinds, old.name, new.name)
    where old.name = any (applicable_kinds);
  end if;
  return new;
end
$$;
drop trigger if exists equipment_family_renamed on public.equipment_families;
create trigger equipment_family_renamed after update of name on public.equipment_families
  for each row execute function public.equipment_family_renamed();

create or replace function public.equipment_manufacturer_renamed()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.name is distinct from old.name then
    update public.equipment_models set manufacturer = new.name where manufacturer_id = new.id;
  end if;
  return new;
end
$$;
drop trigger if exists equipment_manufacturer_renamed on public.equipment_manufacturers;
create trigger equipment_manufacturer_renamed after update of name on public.equipment_manufacturers
  for each row execute function public.equipment_manufacturer_renamed();

revoke all on function public.equipment_family_renamed() from public, anon, authenticated;

-- Объединить две папки: модели переходят в целевую, исходная удаляется.
-- Для семейств заодно меняется применимость работ (там хранится название).
create or replace function public.equipment_folder_merge(p_kind text, p_from uuid, p_to uuid)
returns integer language plpgsql security definer set search_path = public, fin as $$
declare
  v_from text;
  v_to text;
  v_n integer := 0;
begin
  if coalesce(user_role(), '') not in ('admin', 'logist') then
    raise exception 'Объединять папки может только администратор' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from = p_to then
    return 0;
  end if;
  if p_kind = 'family' then
    select name into v_from from public.equipment_families where id = p_from;
    select name into v_to from public.equipment_families where id = p_to;
    if v_from is null or v_to is null then raise exception 'Семейство не найдено'; end if;
    update public.equipment_models set family_id = p_to where family_id = p_from;
    get diagnostics v_n = row_count;
    update fin.work_catalog
    set applicable_kinds = array(select distinct k from unnest(array_replace(applicable_kinds, v_from, v_to)) k)
    where v_from = any (applicable_kinds);
    delete from public.equipment_families where id = p_from;
  elsif p_kind = 'maker' then
    select name into v_from from public.equipment_manufacturers where id = p_from;
    select name into v_to from public.equipment_manufacturers where id = p_to;
    if v_from is null or v_to is null then raise exception 'Производитель не найден'; end if;
    update public.equipment_models set manufacturer_id = p_to where manufacturer_id = p_from;
    get diagnostics v_n = row_count;
    delete from public.equipment_manufacturers where id = p_from;
  else
    raise exception 'Неизвестный вид папки: %', p_kind;
  end if;
  return v_n;
end
$$;
revoke all on function public.equipment_folder_merge(text, uuid, uuid) from public, anon;
grant execute on function public.equipment_folder_merge(text, uuid, uuid) to authenticated;
