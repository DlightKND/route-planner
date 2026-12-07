-- Этап 3 (миграция 3B): схема fin, справочники, ставки себестоимости, платёжные условия,
-- перенос данных и очистка устаревших финансовых полей settings.
-- Соответствует docs/finance/backend-architecture.md, decisions-20261204.md и implementation-plan.md (этап 3).

begin;

-- 1. Схема fin и базовые типы --------------------------------------------------------------------
create schema if not exists fin;
revoke all on schema fin from public, anon, authenticated;
grant usage on schema fin to service_role;

comment on schema fin is 'Серверная финансовая схема DLIGHT (этапы 3–9). Доступ из клиента только через public.fin_* RPC.';

create type fin.terms_scope_kind as enum ('job', 'task', 'work', 'circle');
create type fin.review_entity_kind as enum ('job', 'task', 'trip');

-- 2. Таблицы этапа 3 -----------------------------------------------------------------------------
create table fin.operations (
  operation_id text primary key check (length(btrim(operation_id)) between 8 and 128),
  actor uuid not null references public.profiles(id) on delete restrict,
  rpc text not null check (length(btrim(rpc)) between 1 and 120),
  payload_hash text not null check (length(payload_hash) = 32),
  result jsonb not null,
  created_at timestamptz not null default now()
);
create index fin_operations_actor_idx on fin.operations(actor, created_at desc);

create table fin.audit_log (
  id bigint generated always as identity primary key,
  entity_kind text not null check (length(btrim(entity_kind)) between 1 and 64),
  entity_id uuid not null,
  action text not null check (length(btrim(action)) between 1 and 64),
  actor uuid not null references public.profiles(id) on delete restrict,
  reason text not null default '',
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now()
);
create index fin_audit_log_entity_idx on fin.audit_log(entity_kind, entity_id, created_at desc);

create table fin.review_flags (
  id uuid primary key default gen_random_uuid(),
  entity_kind fin.review_entity_kind not null,
  entity_id uuid not null,
  reason text not null default '',
  legacy_snapshot jsonb,
  resolved_at timestamptz,
  resolved_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  revision integer not null default 1
);
create index fin_review_flags_open_idx
  on fin.review_flags(entity_kind, entity_id)
  where resolved_at is null;

create table fin.tariff_profiles (
  id uuid primary key default gen_random_uuid(),
  legacy_code text unique,
  name text not null check (length(btrim(name)) between 1 and 200),
  km_rate numeric(14,2) not null default 0 check (km_rate >= 0),
  day_rate numeric(14,2) not null default 0 check (day_rate >= 0),
  night_rate numeric(14,2) not null default 0 check (night_rate >= 0),
  work_rate_paid numeric(14,2) not null default 0 check (work_rate_paid >= 0),
  work_rate_warranty numeric(14,2) not null default 0 check (work_rate_warranty >= 0),
  work_rate_depot numeric(14,2) not null default 0 check (work_rate_depot >= 0),
  materials_at_cost boolean not null default false,
  default_for_paid boolean not null default false,
  default_for_warranty boolean not null default false,
  requisites text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  revision integer not null default 1,
  check (active or (not default_for_paid and not default_for_warranty))
);
create unique index fin_tariff_profiles_default_paid_uidx
  on fin.tariff_profiles(default_for_paid)
  where default_for_paid;
create unique index fin_tariff_profiles_default_warranty_uidx
  on fin.tariff_profiles(default_for_warranty)
  where default_for_warranty;

create table fin.cost_rates (
  id uuid primary key default gen_random_uuid(),
  valid_from date not null unique,
  km_cost numeric(14,2) not null default 0 check (km_cost >= 0),
  day_cost numeric(14,2) not null default 0 check (day_cost >= 0),
  night_cost numeric(14,2) not null default 0 check (night_cost >= 0),
  labor_cost numeric(14,2) not null default 0 check (labor_cost >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  revision integer not null default 1
);

create table fin.work_catalog (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 300),
  labor_hours numeric(10,3) not null check (labor_hours > 0),
  crew_size integer not null default 1 check (crew_size >= 1),
  norm_hours numeric(10,3) generated always as (round(labor_hours / crew_size, 3)) stored,
  warranty_eligible boolean not null default false,
  is_service boolean not null default false,
  applicable_kinds text[] not null default '{}',
  model_ids uuid[] not null default '{}',
  materials jsonb not null default '[]',
  procedure text not null default '',
  manuals jsonb not null default '[]',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  revision integer not null default 1
);
create index fin_work_catalog_active_name_idx
  on fin.work_catalog(name)
  where active;

create table fin.payment_terms (
  id uuid primary key default gen_random_uuid(),
  scope_kind fin.terms_scope_kind not null,
  scope_id uuid not null,
  warranty boolean,
  payer_profile_id uuid references fin.tariff_profiles(id) on delete restrict,
  special_rate numeric(14,2) check (special_rate is null or special_rate >= 0),
  reason text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  revision integer not null default 1,
  unique (scope_kind, scope_id)
);
create index fin_payment_terms_payer_idx
  on fin.payment_terms(payer_profile_id)
  where payer_profile_id is not null;

-- RLS включён на всех таблицах fin: прямой доступ пользователям полностью запрещён
alter table fin.operations enable row level security;
alter table fin.audit_log enable row level security;
alter table fin.review_flags enable row level security;
alter table fin.tariff_profiles enable row level security;
alter table fin.cost_rates enable row level security;
alter table fin.work_catalog enable row level security;
alter table fin.payment_terms enable row level security;

revoke all on all tables in schema fin from public, anon, authenticated;
grant select on all tables in schema fin to service_role;

-- 3. Общий каркас RPC, структурные ошибки, идемпотентность и аудит ----------------------------
create function fin.raise_error(
  p_code text,
  p_message text,
  p_target text default null,
  p_sqlstate text default 'P0001'
) returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  raise exception '%', p_message
    using errcode = coalesce(nullif(btrim(p_sqlstate), ''), 'P0001'),
          detail = jsonb_build_object('code', p_code, 'target', p_target)::text,
          hint = p_code;
end
$$;

create function fin.actor_role() returns text
language sql
stable
set search_path = ''
as $$
  select p.role::text
  from public.profiles p
  where p.id = auth.uid() and p.active
$$;

create function fin.require_role(p_allowed text[]) returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
begin
  if v_uid is null then
    perform fin.raise_error('unauthenticated', 'Требуется авторизация.', null, '42501');
  end if;
  v_role := fin.actor_role();
  if v_role is null then
    perform fin.raise_error('inactive_user', 'Учётная запись неактивна или не найдена.', null, '42501');
  end if;
  if not (v_role = any(coalesce(p_allowed, array[]::text[]))) then
    perform fin.raise_error('forbidden', 'Недостаточно прав для этого действия.', null, '42501');
  end if;
  return v_uid;
end
$$;

create function fin.op_replay(
  p_operation_id text,
  p_rpc text,
  p_payload jsonb
) returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_op_id text := btrim(coalesce(p_operation_id, ''));
  v_uid uuid := auth.uid();
  v_hash text := md5(coalesce(p_payload, '{}'::jsonb)::text);
  v_existing fin.operations;
begin
  if length(v_op_id) not between 8 and 128 then
    perform fin.raise_error('invalid_operation_id', 'Некорректный идентификатор операции.', 'operation_id', '22023');
  end if;
  select * into v_existing from fin.operations where operation_id = v_op_id;
  if not found then
    return null;
  end if;
  if v_existing.actor is distinct from v_uid
     or v_existing.rpc is distinct from p_rpc
     or v_existing.payload_hash is distinct from v_hash then
    perform fin.raise_error(
      'operation_conflict',
      'Операция с таким идентификатором уже выполнена с другими параметрами.',
      'operation_id',
      '40001'
    );
  end if;
  return v_existing.result;
end
$$;

create function fin.op_record(
  p_operation_id text,
  p_rpc text,
  p_payload jsonb,
  p_result jsonb
) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_op_id text := btrim(coalesce(p_operation_id, ''));
  v_uid uuid := auth.uid();
  v_hash text := md5(coalesce(p_payload, '{}'::jsonb)::text);
begin
  insert into fin.operations(operation_id, actor, rpc, payload_hash, result)
  values (v_op_id, v_uid, p_rpc, v_hash, coalesce(p_result, '{}'::jsonb));
  return p_result;
end
$$;

create function fin.assert_revision(
  p_actual integer,
  p_expected integer,
  p_target text default 'revision'
) returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_expected is null or p_actual is distinct from p_expected then
    perform fin.raise_error(
      'revision_conflict',
      'Данные изменились другим пользователем. Обновите экран и повторите попытку.',
      p_target,
      '40001'
    );
  end if;
end
$$;

create function fin.log_audit(
  p_entity_kind text,
  p_entity_id uuid,
  p_action text,
  p_reason text,
  p_before jsonb,
  p_after jsonb
) returns void
language plpgsql
set search_path = ''
as $$
begin
  insert into fin.audit_log(entity_kind, entity_id, action, actor, reason, before, after)
  values (p_entity_kind, p_entity_id, p_action, auth.uid(), btrim(coalesce(p_reason, '')), p_before, p_after);
end
$$;

create function fin.current_cost_rates(p_on_date date default current_date)
returns fin.cost_rates
language plpgsql
stable
set search_path = ''
as $$
declare
  v_target date := coalesce(p_on_date, current_date);
  v_row fin.cost_rates;
begin
  select * into v_row
  from fin.cost_rates
  where valid_from <= v_target
  order by valid_from desc
  limit 1;
  if not found then
    select * into v_row
    from fin.cost_rates
    order by valid_from asc
    limit 1;
  end if;
  return v_row;
end
$$;

create function fin._sync_legacy_work_catalog(p_row fin.work_catalog)
returns void
language plpgsql
set search_path = ''
as $$
declare
  cols text[] := array['id', 'name', 'norm_hours'];
  vals text[] := array[
    quote_literal(p_row.id::text) || '::uuid',
    quote_literal(p_row.name),
    quote_literal(p_row.norm_hours::text) || '::numeric'
  ];
  updates text[] := array[
    'name = excluded.name',
    'norm_hours = excluded.norm_hours'
  ];
  c record;
begin
  if to_regclass('public.work_catalog') is null then
    return;
  end if;

  for c in
    select column_name
    from information_schema.columns
    where table_schema = 'public' and table_name = 'work_catalog'
  loop
    if c.column_name = 'warranty_eligible' then
      cols := array_append(cols, 'warranty_eligible');
      vals := array_append(vals, quote_literal(p_row.warranty_eligible::text) || '::boolean');
      updates := array_append(updates, 'warranty_eligible = excluded.warranty_eligible');
    elsif c.column_name = 'is_maintenance' then
      cols := array_append(cols, 'is_maintenance');
      vals := array_append(vals, quote_literal(p_row.is_service::text) || '::boolean');
      updates := array_append(updates, 'is_maintenance = excluded.is_maintenance');
    elsif c.column_name = 'applicable_kinds' then
      cols := array_append(cols, 'applicable_kinds');
      vals := array_append(vals, quote_literal(p_row.applicable_kinds::text) || '::text[]');
      updates := array_append(updates, 'applicable_kinds = excluded.applicable_kinds');
    elsif c.column_name = 'model_ids' then
      cols := array_append(cols, 'model_ids');
      vals := array_append(vals, quote_literal(p_row.model_ids::text) || '::uuid[]');
      updates := array_append(updates, 'model_ids = excluded.model_ids');
    elsif c.column_name = 'materials' then
      cols := array_append(cols, 'materials');
      vals := array_append(vals, quote_literal(p_row.materials::text) || '::jsonb');
      updates := array_append(updates, 'materials = excluded.materials');
    elsif c.column_name = 'procedure' then
      cols := array_append(cols, 'procedure');
      vals := array_append(vals, quote_literal(p_row.procedure));
      updates := array_append(updates, 'procedure = excluded.procedure');
    elsif c.column_name = 'manuals' then
      cols := array_append(cols, 'manuals');
      vals := array_append(vals, quote_literal(p_row.manuals::text) || '::jsonb');
      updates := array_append(updates, 'manuals = excluded.manuals');
    end if;
  end loop;

  execute format(
    'insert into public.work_catalog(%s) values(%s) on conflict(id) do update set %s',
    array_to_string(cols, ', '),
    array_to_string(vals, ', '),
    array_to_string(updates, ', ')
  );
end
$$;

-- 4. Чистые расчётные функции платёжных условий -----------------------------------------------
create function fin.default_payer_profile(p_job_id uuid, p_warranty boolean)
returns table(profile_id uuid, source text)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_client_profile text;
  v_found uuid;
begin
  if coalesce(p_warranty, false) then
    select tp.id into v_found
    from fin.tariff_profiles tp
    where tp.active and tp.default_for_warranty
    order by tp.name, tp.id
    limit 1;
    if v_found is not null then
      return query select v_found, 'default_warranty'::text;
      return;
    end if;
    return query select null::uuid, null::text;
    return;
  end if;

  if p_job_id is not null then
    select nullif(btrim(to_jsonb(c)->>'default_profile'), '')
      into v_client_profile
    from public.jobs j
    join public.clients c on c.id = j.client_id
    where j.id = p_job_id and j.deleted_at is null;

    if v_client_profile is not null then
      select tp.id into v_found
      from fin.tariff_profiles tp
      where tp.active and (tp.id::text = v_client_profile or tp.legacy_code = v_client_profile)
      order by tp.id
      limit 1;
      if v_found is not null then
        return query select v_found, 'client'::text;
        return;
      end if;
    end if;
  end if;

  select tp.id into v_found
  from fin.tariff_profiles tp
  where tp.active and tp.default_for_paid
  order by tp.name, tp.id
  limit 1;
  if v_found is not null then
    return query select v_found, 'default_paid'::text;
    return;
  end if;

  return query select null::uuid, null::text;
end
$$;

create or replace function fin.resolve_circle_terms(
  p_task_id uuid,
  p_work_ids uuid[],
  p_circle_id uuid default null
) returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_task public.service_orders;
  v_task_terms jsonb;
  v_local fin.payment_terms;
  v_has_local boolean := false;
  v_w_id uuid;
  v_w_terms jsonb;
  v_warr_work_id uuid;
  v_warr_work_payer uuid;
  v_inh_warranty boolean;
  v_inh_warranty_source text;
  v_inh_payer_id uuid;
  v_inh_payer_source text;
  v_inh_special_rate numeric;
  v_eff_warranty boolean;
  v_eff_warranty_source text;
  v_eff_payer_id uuid;
  v_eff_payer_source text;
  v_eff_special_rate numeric;
  v_eff_special_source text;
  v_changed_w_or_p boolean := false;
  v_tp fin.tariff_profiles;
  v_is_depot boolean := false;
  v_eff_work_rate numeric;
  v_origin_label text;
  v_is_overridden boolean := false;
  v_inh_tp_name text;
begin
  select * into v_task from public.service_orders where id = p_task_id;
  if not found then
    perform fin.raise_error('not_found', 'Задание не найдено.', 'scope_id', 'P0002');
  end if;
  v_is_depot := coalesce(v_task.work_mode = 'depot', false);
  v_task_terms := fin.resolve_terms('task'::fin.terms_scope_kind, p_task_id);

  if p_circle_id is not null then
    select * into v_local from fin.payment_terms
    where scope_kind = 'circle'::fin.terms_scope_kind and scope_id = p_circle_id;
    v_has_local := found;
  end if;

  foreach v_w_id in array coalesce(p_work_ids, array[]::uuid[]) loop
    v_w_terms := fin.resolve_terms('work'::fin.terms_scope_kind, v_w_id);
    if coalesce((v_w_terms->>'warranty')::boolean, false) then
      v_warr_work_id := v_w_id;
      v_warr_work_payer := nullif(v_w_terms->>'payer_profile_id', '')::uuid;
      exit;
    end if;
  end loop;

  if v_warr_work_id is not null and not coalesce((v_task_terms->>'warranty')::boolean, false) then
    v_inh_warranty := true;
    v_inh_warranty_source := 'circle_warranty_work';
    if v_warr_work_payer is not null then
      v_inh_payer_id := v_warr_work_payer;
    else
      select d.profile_id into v_inh_payer_id from fin.default_payer_profile(v_task.job_id, true) d;
    end if;
    v_inh_payer_source := 'circle_warranty_work';
    v_inh_special_rate := null;
    v_origin_label := 'По гарантийной работе';
  else
    v_inh_warranty := coalesce((v_task_terms->>'warranty')::boolean, false);
    v_inh_warranty_source := v_task_terms->>'warranty_source';
    v_inh_payer_id := nullif(v_task_terms->>'payer_profile_id', '')::uuid;
    v_inh_payer_source := v_task_terms->>'payer_source';
    v_inh_special_rate := nullif(v_task_terms->>'special_rate', '')::numeric;
    v_origin_label := 'Из задания №' || coalesce(v_task.number::text, '—');
  end if;

  if v_inh_payer_id is not null then
    select tp.name into v_inh_tp_name from fin.tariff_profiles tp where tp.id = v_inh_payer_id;
  end if;

  v_eff_warranty := case when v_has_local and v_local.warranty is not null then v_local.warranty else v_inh_warranty end;
  v_eff_warranty_source := case when v_has_local and v_local.warranty is not null then 'circle' else v_inh_warranty_source end;

  if v_has_local and v_local.payer_profile_id is not null then
    v_eff_payer_id := v_local.payer_profile_id;
    v_eff_payer_source := 'circle';
  elsif v_has_local and v_local.warranty is not null and v_local.warranty is distinct from v_inh_warranty then
    select d.profile_id, coalesce(d.source, 'circle')
      into v_eff_payer_id, v_eff_payer_source
    from fin.default_payer_profile(v_task.job_id, v_eff_warranty) d;
  else
    v_eff_payer_id := v_inh_payer_id;
    v_eff_payer_source := v_inh_payer_source;
  end if;

  v_changed_w_or_p := v_has_local and (
    (v_local.warranty is not null and v_local.warranty is distinct from v_inh_warranty)
    or (v_local.payer_profile_id is not null and v_local.payer_profile_id is distinct from v_inh_payer_id)
  );

  if v_has_local and v_local.special_rate is not null then
    v_eff_special_rate := v_local.special_rate;
    v_eff_special_source := 'circle';
  elsif not v_changed_w_or_p then
    v_eff_special_rate := v_inh_special_rate;
    v_eff_special_source := case when v_inh_special_rate is not null then v_task_terms->>'special_rate_source' else null end;
  else
    v_eff_special_rate := null;
    v_eff_special_source := null;
  end if;

  if v_eff_payer_id is not null then
    select * into v_tp from fin.tariff_profiles where id = v_eff_payer_id;
  end if;

  v_eff_work_rate := coalesce(
    v_eff_special_rate,
    case
      when v_tp.id is null then 0
      when v_eff_warranty then v_tp.work_rate_warranty
      when v_is_depot and v_tp.work_rate_depot > 0 then v_tp.work_rate_depot
      else v_tp.work_rate_paid
    end,
    0
  );

  v_is_overridden := v_has_local and (
    (v_local.warranty is not null and v_local.warranty is distinct from v_inh_warranty)
    or (v_local.payer_profile_id is not null and v_local.payer_profile_id is distinct from v_inh_payer_id)
    or (v_local.special_rate is not null and v_local.special_rate is distinct from v_inh_special_rate)
  );

  return jsonb_build_object(
    'scope_kind', 'circle',
    'scope_id', p_circle_id,
    'job_id', v_task.job_id,
    'task_id', p_task_id,
    'is_depot', v_is_depot,
    'warranty', v_eff_warranty,
    'warranty_source', v_eff_warranty_source,
    'payer_profile_id', v_eff_payer_id,
    'payer_name', v_tp.name,
    'payer_source', v_eff_payer_source,
    'special_rate', v_eff_special_rate,
    'special_rate_source', v_eff_special_source,
    'effective_work_rate', round(coalesce(v_eff_work_rate, 0), 2),
    'km_rate', coalesce(v_tp.km_rate, 0),
    'day_rate', coalesce(v_tp.day_rate, 0),
    'night_rate', coalesce(v_tp.night_rate, 0),
    'materials_at_cost', coalesce(v_tp.materials_at_cost, false),
    'origin_label', v_origin_label,
    'is_overridden', v_is_overridden,
    'local', case
      when v_has_local then jsonb_build_object(
        'warranty', v_local.warranty,
        'payer_profile_id', v_local.payer_profile_id,
        'special_rate', v_local.special_rate,
        'reason', v_local.reason,
        'revision', v_local.revision
      )
      else jsonb_build_object(
        'warranty', null,
        'payer_profile_id', null,
        'special_rate', null,
        'reason', '',
        'revision', 0
      )
    end,
    'inherited', jsonb_build_object(
      'warranty', v_inh_warranty,
      'payer_profile_id', v_inh_payer_id,
      'payer_name', v_inh_tp_name,
      'special_rate', v_inh_special_rate
    )
  );
end
$$;

create or replace function fin.resolve_terms(
  p_kind fin.terms_scope_kind,
  p_id uuid
) returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_job public.jobs;
  v_task public.service_orders;
  v_parent jsonb;
  v_local fin.payment_terms;
  v_has_local boolean := false;
  v_job_id uuid;
  v_task_id uuid;
  v_is_depot boolean := false;
  v_origin_label text := '';
  v_inh_warranty boolean := false;
  v_inh_warranty_source text := 'default';
  v_inh_payer_id uuid;
  v_inh_payer_source text;
  v_inh_special_rate numeric;
  v_inh_special_source text;
  v_inh_tp_name text;
  v_eff_warranty boolean;
  v_eff_warranty_source text;
  v_eff_payer_id uuid;
  v_eff_payer_source text;
  v_eff_special_rate numeric;
  v_eff_special_source text;
  v_changed_w_or_p boolean := false;
  v_tp fin.tariff_profiles;
  v_eff_work_rate numeric;
  v_is_overridden boolean := false;
  v_circle_work_ids uuid[];
begin
  if p_kind is null or p_id is null then
    perform fin.raise_error('invalid_scope', 'Не указан уровень платёжных условий.', 'scope_kind', '22023');
  end if;

  if p_kind = 'circle'::fin.terms_scope_kind then
    if to_regclass('fin.trip_circles') is null then
      perform fin.raise_error('not_found', 'Круг не найден.', 'scope_id', 'P0002');
    end if;
    execute 'select task_id from fin.trip_circles where id = $1' into v_task_id using p_id;
    if v_task_id is null then
      perform fin.raise_error('not_found', 'Круг не найден.', 'scope_id', 'P0002');
    end if;
    if to_regclass('fin.trip_circle_works') is not null then
      execute 'select coalesce(array_agg(work_id order by work_id), array[]::uuid[]) from fin.trip_circle_works where circle_id = $1'
        into v_circle_work_ids using p_id;
    else
      v_circle_work_ids := array[]::uuid[];
    end if;
    return fin.resolve_circle_terms(v_task_id, v_circle_work_ids, p_id);
  end if;

  select * into v_local
  from fin.payment_terms
  where scope_kind = p_kind and scope_id = p_id;
  v_has_local := found;

  if p_kind = 'job'::fin.terms_scope_kind then
    select * into v_job from public.jobs where id = p_id and deleted_at is null;
    if not found then
      perform fin.raise_error('not_found', 'Заявка не найдена.', 'scope_id', 'P0002');
    end if;
    v_job_id := v_job.id;
    v_is_depot := coalesce(v_job.at_depot, false);
    v_inh_warranty := false;
    v_inh_warranty_source := 'default';
    select d.profile_id, d.source into v_inh_payer_id, v_inh_payer_source
      from fin.default_payer_profile(v_job_id, false) d;
    v_inh_special_rate := null;
    v_inh_special_source := null;
    v_origin_label := '';
  elsif p_kind = 'task'::fin.terms_scope_kind then
    select * into v_task from public.service_orders where id = p_id;
    if not found or v_task.job_id is null then
      perform fin.raise_error('not_found', 'Задание не найдено.', 'scope_id', 'P0002');
    end if;
    select * into v_job from public.jobs where id = v_task.job_id and deleted_at is null;
    if not found then
      perform fin.raise_error('not_found', 'Связанная заявка не найдена.', 'scope_id', 'P0002');
    end if;
    v_job_id := v_job.id;
    v_task_id := v_task.id;
    v_is_depot := coalesce(v_task.work_mode = 'depot', false);
    v_parent := fin.resolve_terms('job'::fin.terms_scope_kind, v_job_id);
    v_inh_warranty := coalesce((v_parent->>'warranty')::boolean, false);
    v_inh_warranty_source := v_parent->>'warranty_source';
    v_inh_payer_id := nullif(v_parent->>'payer_profile_id', '')::uuid;
    v_inh_payer_source := v_parent->>'payer_source';
    v_inh_special_rate := nullif(v_parent->>'special_rate', '')::numeric;
    v_inh_special_source := v_parent->>'special_rate_source';
    v_origin_label := 'Из заявки №' || coalesce(to_jsonb(v_job)->>'number', v_task.number::text, '—');
  elsif p_kind = 'work'::fin.terms_scope_kind then
    if to_regclass('fin.task_works') is not null then
      execute 'select task_id from fin.task_works where id = $1' into v_task_id using p_id;
    end if;
    if v_task_id is null then
      select i.order_id into v_task_id
      from public.service_order_items i
      where i.id = p_id and i.kind = 'work';
    end if;
    if v_task_id is null then
      perform fin.raise_error('not_found', 'Работа задания не найдена.', 'scope_id', 'P0002');
    end if;
    select * into v_task from public.service_orders where id = v_task_id;
    if not found then
      perform fin.raise_error('not_found', 'Задание не найдено.', 'scope_id', 'P0002');
    end if;
    v_job_id := v_task.job_id;
    v_is_depot := coalesce(v_task.work_mode = 'depot', false);
    v_parent := fin.resolve_terms('task'::fin.terms_scope_kind, v_task_id);
    v_inh_warranty := coalesce((v_parent->>'warranty')::boolean, false);
    v_inh_warranty_source := v_parent->>'warranty_source';
    v_inh_payer_id := nullif(v_parent->>'payer_profile_id', '')::uuid;
    v_inh_payer_source := v_parent->>'payer_source';
    v_inh_special_rate := nullif(v_parent->>'special_rate', '')::numeric;
    v_inh_special_source := v_parent->>'special_rate_source';
    v_origin_label := 'Из задания №' || coalesce(v_task.number::text, '—');
  end if;

  if v_inh_payer_id is not null then
    select tp.name into v_inh_tp_name from fin.tariff_profiles tp where tp.id = v_inh_payer_id;
  end if;

  v_eff_warranty := case when v_has_local and v_local.warranty is not null then v_local.warranty else v_inh_warranty end;
  v_eff_warranty_source := case when v_has_local and v_local.warranty is not null then p_kind::text else v_inh_warranty_source end;

  if v_has_local and v_local.payer_profile_id is not null then
    v_eff_payer_id := v_local.payer_profile_id;
    v_eff_payer_source := p_kind::text;
  elsif v_has_local and v_local.warranty is not null and v_local.warranty is distinct from v_inh_warranty then
    select d.profile_id, coalesce(d.source, p_kind::text)
      into v_eff_payer_id, v_eff_payer_source
    from fin.default_payer_profile(v_job_id, v_eff_warranty) d;
  elsif p_kind = 'job'::fin.terms_scope_kind and coalesce(v_eff_warranty, false) and not v_inh_warranty then
    select d.profile_id, coalesce(d.source, 'job')
      into v_eff_payer_id, v_eff_payer_source
    from fin.default_payer_profile(v_job_id, true) d;
  else
    v_eff_payer_id := v_inh_payer_id;
    v_eff_payer_source := v_inh_payer_source;
  end if;

  v_changed_w_or_p := v_has_local and (
    (v_local.warranty is not null and v_local.warranty is distinct from v_inh_warranty)
    or (v_local.payer_profile_id is not null and v_local.payer_profile_id is distinct from v_inh_payer_id)
  );

  if v_has_local and v_local.special_rate is not null then
    v_eff_special_rate := v_local.special_rate;
    v_eff_special_source := p_kind::text;
  elsif not v_changed_w_or_p then
    v_eff_special_rate := v_inh_special_rate;
    v_eff_special_source := v_inh_special_source;
  else
    v_eff_special_rate := null;
    v_eff_special_source := null;
  end if;

  if v_eff_payer_id is not null then
    select * into v_tp from fin.tariff_profiles where id = v_eff_payer_id;
  end if;

  v_eff_work_rate := coalesce(
    v_eff_special_rate,
    case
      when v_tp.id is null then 0
      when v_eff_warranty then v_tp.work_rate_warranty
      when v_is_depot and v_tp.work_rate_depot > 0 then v_tp.work_rate_depot
      else v_tp.work_rate_paid
    end,
    0
  );

  if p_kind = 'job'::fin.terms_scope_kind then
    v_is_overridden := v_has_local and (
      v_local.warranty is not null
      or v_local.payer_profile_id is not null
      or v_local.special_rate is not null
    );
  else
    v_is_overridden := v_has_local and (
      (v_local.warranty is not null and v_local.warranty is distinct from v_inh_warranty)
      or (v_local.payer_profile_id is not null and v_local.payer_profile_id is distinct from v_inh_payer_id)
      or (v_local.special_rate is not null and v_local.special_rate is distinct from v_inh_special_rate)
    );
  end if;

  return jsonb_build_object(
    'scope_kind', p_kind::text,
    'scope_id', p_id,
    'job_id', v_job_id,
    'task_id', v_task_id,
    'is_depot', v_is_depot,
    'warranty', v_eff_warranty,
    'warranty_source', v_eff_warranty_source,
    'payer_profile_id', v_eff_payer_id,
    'payer_name', v_tp.name,
    'payer_source', v_eff_payer_source,
    'special_rate', v_eff_special_rate,
    'special_rate_source', v_eff_special_source,
    'effective_work_rate', round(coalesce(v_eff_work_rate, 0), 2),
    'km_rate', coalesce(v_tp.km_rate, 0),
    'day_rate', coalesce(v_tp.day_rate, 0),
    'night_rate', coalesce(v_tp.night_rate, 0),
    'materials_at_cost', coalesce(v_tp.materials_at_cost, false),
    'origin_label', v_origin_label,
    'is_overridden', v_is_overridden,
    'local', case
      when v_has_local then jsonb_build_object(
        'warranty', v_local.warranty,
        'payer_profile_id', v_local.payer_profile_id,
        'special_rate', v_local.special_rate,
        'reason', v_local.reason,
        'revision', v_local.revision
      )
      else jsonb_build_object(
        'warranty', null,
        'payer_profile_id', null,
        'special_rate', null,
        'reason', '',
        'revision', 0
      )
    end,
    'inherited', jsonb_build_object(
      'warranty', v_inh_warranty,
      'payer_profile_id', v_inh_payer_id,
      'payer_name', v_inh_tp_name,
      'special_rate', v_inh_special_rate
    )
  );
end
$$;

-- 5. Публичные RPC-обёртки (public.fin_*) -------------------------------------------------------
create function public.fin_catalog_list(p_include_inactive boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_items jsonb;
begin
  perform fin.require_role(array['admin', 'engineer']);
  select coalesce(
    jsonb_agg(to_jsonb(wc) order by wc.active desc, wc.name, wc.id),
    '[]'::jsonb
  )
    into v_items
  from fin.work_catalog wc
  where coalesce(p_include_inactive, false) or wc.active;

  return jsonb_build_object('items', v_items);
end
$$;

create function public.fin_catalog_save(
  p_operation_id text,
  p_id uuid,
  p_revision integer,
  p_data jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('id', p_id, 'revision', p_revision, 'data', coalesce(p_data, '{}'::jsonb));
  v_replay jsonb;
  v_name text;
  v_labor_hours numeric;
  v_crew_size integer;
  v_warranty_eligible boolean;
  v_is_service boolean;
  v_applicable_kinds text[];
  v_model_ids uuid[];
  v_materials jsonb;
  v_procedure text;
  v_manuals jsonb;
  v_active boolean;
  v_existing fin.work_catalog;
  v_row fin.work_catalog;
  v_result jsonb;
begin
  v_replay := fin.op_replay(p_operation_id, 'fin_catalog_save', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;

  if jsonb_typeof(coalesce(p_data, '{}'::jsonb)) <> 'object' then
    perform fin.raise_error('invalid_payload', 'Некорректные данные работы.', null, '22023');
  end if;

  v_name := btrim(coalesce(p_data->>'name', ''));
  if length(v_name) not between 1 and 300 then
    perform fin.raise_error('invalid_name', 'Укажите название работы (1–300 символов).', 'name', '22023');
  end if;

  begin
    v_labor_hours := nullif(btrim(coalesce(p_data->>'labor_hours', '')), '')::numeric;
  exception when invalid_text_representation then
    perform fin.raise_error('invalid_labor_hours', 'Укажите трудоёмкость в человеко-часах числом больше 0.', 'labor_hours', '22023');
  end;
  if v_labor_hours is null or v_labor_hours <= 0 then
    perform fin.raise_error('invalid_labor_hours', 'Трудоёмкость в человеко-часах должна быть больше 0.', 'labor_hours', '22023');
  end if;
  v_labor_hours := round(v_labor_hours, 3);

  begin
    v_crew_size := coalesce(nullif(btrim(coalesce(p_data->>'crew_size', '')), '')::integer, 1);
  exception when invalid_text_representation or numeric_value_out_of_range then
    perform fin.raise_error('invalid_crew_size', 'Регламент исполнителей должен быть целым числом от 1 до 100.', 'crew_size', '22023');
  end;
  if v_crew_size < 1 or v_crew_size > 100 then
    perform fin.raise_error('invalid_crew_size', 'Регламент исполнителей должен быть от 1 до 100.', 'crew_size', '22023');
  end if;

  v_warranty_eligible := coalesce((p_data->>'warranty_eligible')::boolean, false);
  v_is_service := coalesce((p_data->>'is_service')::boolean, false);
  v_active := coalesce((p_data->>'active')::boolean, true);
  v_procedure := btrim(coalesce(p_data->>'procedure', ''));

  v_applicable_kinds := case
    when jsonb_typeof(p_data->'applicable_kinds') = 'array' then array(
      select btrim(x)
      from jsonb_array_elements_text(p_data->'applicable_kinds') x
      where length(btrim(x)) > 0
    )
    else array[]::text[]
  end;

  begin
    v_model_ids := case
      when jsonb_typeof(p_data->'model_ids') = 'array' then array(
        select btrim(x)::uuid
        from jsonb_array_elements_text(p_data->'model_ids') x
        where length(btrim(x)) > 0
      )
      else array[]::uuid[]
    end;
  exception when invalid_text_representation then
    perform fin.raise_error('invalid_model_ids', 'Некорректный список моделей техники.', 'model_ids', '22023');
  end;

  v_materials := case when jsonb_typeof(p_data->'materials') = 'array' then p_data->'materials' else '[]'::jsonb end;
  v_manuals := case when jsonb_typeof(p_data->'manuals') = 'array' then p_data->'manuals' else '[]'::jsonb end;

  if p_id is null then
    insert into fin.work_catalog(
      name, labor_hours, crew_size, warranty_eligible, is_service,
      applicable_kinds, model_ids, materials, procedure, manuals, active, updated_by
    )
    values (
      v_name, v_labor_hours, v_crew_size, v_warranty_eligible, v_is_service,
      v_applicable_kinds, v_model_ids, v_materials, v_procedure, v_manuals, v_active, v_actor
    )
    returning * into v_row;

    perform fin.log_audit('work_catalog', v_row.id, 'create', '', null, to_jsonb(v_row));
  else
    select * into v_existing from fin.work_catalog where id = p_id for update;
    if not found then
      perform fin.raise_error('not_found', 'Работа в каталоге не найдена.', 'id', 'P0002');
    end if;
    perform fin.assert_revision(v_existing.revision, p_revision, 'revision');

    update fin.work_catalog
       set name = v_name,
           labor_hours = v_labor_hours,
           crew_size = v_crew_size,
           warranty_eligible = v_warranty_eligible,
           is_service = v_is_service,
           applicable_kinds = v_applicable_kinds,
           model_ids = v_model_ids,
           materials = v_materials,
           procedure = v_procedure,
           manuals = v_manuals,
           active = v_active,
           updated_at = now(),
           updated_by = v_actor,
           revision = v_existing.revision + 1
     where id = p_id
     returning * into v_row;

    perform fin.log_audit('work_catalog', v_row.id, 'update', '', to_jsonb(v_existing), to_jsonb(v_row));
  end if;

  perform fin._sync_legacy_work_catalog(v_row);

  v_result := jsonb_build_object(
    'item', to_jsonb(v_row),
    'list', coalesce((select jsonb_agg(to_jsonb(wc) order by wc.active desc, wc.name, wc.id) from fin.work_catalog wc), '[]'::jsonb)
  );
  return fin.op_record(p_operation_id, 'fin_catalog_save', v_payload, v_result);
end
$$;

create function public.fin_tariffs_list(p_include_inactive boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_currency text;
  v_profiles jsonb;
  v_current fin.cost_rates;
  v_history jsonb;
begin
  perform fin.require_role(array['admin']);
  select coalesce(nullif(btrim(s.currency), ''), 'грн') into v_currency
  from public.settings s where s.id = true;

  select coalesce(
    jsonb_agg(to_jsonb(tp) order by tp.active desc, tp.default_for_paid desc, tp.default_for_warranty desc, tp.name, tp.id),
    '[]'::jsonb
  )
    into v_profiles
  from fin.tariff_profiles tp
  where coalesce(p_include_inactive, false) or tp.active;

  v_current := fin.current_cost_rates(current_date);

  select coalesce(
    jsonb_agg(to_jsonb(cr) order by cr.valid_from desc, cr.created_at desc),
    '[]'::jsonb
  )
    into v_history
  from fin.cost_rates cr;

  return jsonb_build_object(
    'currency', coalesce(v_currency, 'грн'),
    'profiles', v_profiles,
    'current_cost_rates', case when v_current.id is not null then to_jsonb(v_current) else null end,
    'cost_rates_history', v_history
  );
end
$$;

create function public.fin_tariff_save(
  p_operation_id text,
  p_id uuid,
  p_revision integer,
  p_data jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('id', p_id, 'revision', p_revision, 'data', coalesce(p_data, '{}'::jsonb));
  v_replay jsonb;
  v_name text;
  v_km_rate numeric;
  v_day_rate numeric;
  v_night_rate numeric;
  v_paid_rate numeric;
  v_warr_rate numeric;
  v_depot_rate numeric;
  v_mat_cost boolean;
  v_def_paid boolean;
  v_def_warr boolean;
  v_requisites text;
  v_active boolean;
  v_existing fin.tariff_profiles;
  v_row fin.tariff_profiles;
  v_result jsonb;
begin
  v_replay := fin.op_replay(p_operation_id, 'fin_tariff_save', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;

  if jsonb_typeof(coalesce(p_data, '{}'::jsonb)) <> 'object' then
    perform fin.raise_error('invalid_payload', 'Некорректные данные тарифного профиля.', null, '22023');
  end if;

  v_name := btrim(coalesce(p_data->>'name', ''));
  if length(v_name) not between 1 and 200 then
    perform fin.raise_error('invalid_name', 'Укажите название тарифа.', 'name', '22023');
  end if;

  begin
    v_km_rate := round(coalesce(nullif(btrim(coalesce(p_data->>'km_rate', '')), '')::numeric, 0), 2);
  exception when invalid_text_representation then
    perform fin.raise_error('invalid_rate', 'Некорректная ставка за км.', 'km_rate', '22023');
  end;
  if v_km_rate < 0 then perform fin.raise_error('invalid_rate', 'Ставка за км не может быть отрицательной.', 'km_rate', '22023'); end if;

  begin
    v_day_rate := round(coalesce(nullif(btrim(coalesce(p_data->>'day_rate', '')), '')::numeric, 0), 2);
  exception when invalid_text_representation then
    perform fin.raise_error('invalid_rate', 'Некорректная ставка за сутки.', 'day_rate', '22023');
  end;
  if v_day_rate < 0 then perform fin.raise_error('invalid_rate', 'Ставка за сутки не может быть отрицательной.', 'day_rate', '22023'); end if;

  begin
    v_night_rate := round(coalesce(nullif(btrim(coalesce(p_data->>'night_rate', '')), '')::numeric, 0), 2);
  exception when invalid_text_representation then
    perform fin.raise_error('invalid_rate', 'Некорректная ставка за ночь.', 'night_rate', '22023');
  end;
  if v_night_rate < 0 then perform fin.raise_error('invalid_rate', 'Ставка за ночь не может быть отрицательной.', 'night_rate', '22023'); end if;

  begin
    v_paid_rate := round(coalesce(nullif(btrim(coalesce(p_data->>'work_rate_paid', '')), '')::numeric, 0), 2);
  exception when invalid_text_representation then
    perform fin.raise_error('invalid_rate', 'Некорректная платная ставка.', 'work_rate_paid', '22023');
  end;
  if v_paid_rate < 0 then perform fin.raise_error('invalid_rate', 'Ставка за час (платно) не может быть отрицательной.', 'work_rate_paid', '22023'); end if;

  begin
    v_warr_rate := round(coalesce(nullif(btrim(coalesce(p_data->>'work_rate_warranty', '')), '')::numeric, 0), 2);
  exception when invalid_text_representation then
    perform fin.raise_error('invalid_rate', 'Некорректная гарантийная ставка.', 'work_rate_warranty', '22023');
  end;
  if v_warr_rate < 0 then perform fin.raise_error('invalid_rate', 'Ставка за час (гарантия) не может быть отрицательной.', 'work_rate_warranty', '22023'); end if;

  begin
    v_depot_rate := round(coalesce(nullif(btrim(coalesce(p_data->>'work_rate_depot', '')), '')::numeric, 0), 2);
  exception when invalid_text_representation then
    perform fin.raise_error('invalid_rate', 'Некорректная ставка в депо.', 'work_rate_depot', '22023');
  end;
  if v_depot_rate < 0 then perform fin.raise_error('invalid_rate', 'Ставка в депо не может быть отрицательной.', 'work_rate_depot', '22023'); end if;

  v_mat_cost := coalesce((p_data->>'materials_at_cost')::boolean, false);
  v_def_paid := coalesce((p_data->>'default_for_paid')::boolean, false);
  v_def_warr := coalesce((p_data->>'default_for_warranty')::boolean, false);
  v_active := coalesce((p_data->>'active')::boolean, true);
  v_requisites := btrim(coalesce(p_data->>'requisites', ''));

  if not v_active and (v_def_paid or v_def_warr) then
    perform fin.raise_error('inactive_default', 'Неактивный профиль не может быть выбран по умолчанию.', 'active', '22023');
  end if;

  if p_id is not null then
    select * into v_existing from fin.tariff_profiles where id = p_id for update;
    if not found then
      perform fin.raise_error('not_found', 'Тарифный профиль не найден.', 'id', 'P0002');
    end if;
    perform fin.assert_revision(v_existing.revision, p_revision, 'revision');
  end if;

  if v_def_paid then
    update fin.tariff_profiles
       set default_for_paid = false,
           updated_at = now(),
           updated_by = v_actor,
           revision = revision + 1
     where default_for_paid and id is distinct from p_id;
  end if;
  if v_def_warr then
    update fin.tariff_profiles
       set default_for_warranty = false,
           updated_at = now(),
           updated_by = v_actor,
           revision = revision + 1
     where default_for_warranty and id is distinct from p_id;
  end if;

  if p_id is null then
    insert into fin.tariff_profiles(
      name, km_rate, day_rate, night_rate,
      work_rate_paid, work_rate_warranty, work_rate_depot,
      materials_at_cost, default_for_paid, default_for_warranty,
      requisites, active, updated_by
    )
    values (
      v_name, v_km_rate, v_day_rate, v_night_rate,
      v_paid_rate, v_warr_rate, v_depot_rate,
      v_mat_cost, v_def_paid, v_def_warr,
      v_requisites, v_active, v_actor
    )
    returning * into v_row;

    perform fin.log_audit('tariff_profile', v_row.id, 'create', '', null, to_jsonb(v_row));
  else
    update fin.tariff_profiles
       set name = v_name,
           km_rate = v_km_rate,
           day_rate = v_day_rate,
           night_rate = v_night_rate,
           work_rate_paid = v_paid_rate,
           work_rate_warranty = v_warr_rate,
           work_rate_depot = v_depot_rate,
           materials_at_cost = v_mat_cost,
           default_for_paid = v_def_paid,
           default_for_warranty = v_def_warr,
           requisites = v_requisites,
           active = v_active,
           updated_at = now(),
           updated_by = v_actor,
           revision = v_existing.revision + 1
     where id = p_id
     returning * into v_row;

    perform fin.log_audit('tariff_profile', v_row.id, 'update', '', to_jsonb(v_existing), to_jsonb(v_row));
  end if;

  v_result := jsonb_build_object('item', to_jsonb(v_row), 'view', public.fin_tariffs_list(true));
  return fin.op_record(p_operation_id, 'fin_tariff_save', v_payload, v_result);
end
$$;

create function public.fin_cost_rates_save(
  p_operation_id text,
  p_valid_from date,
  p_data jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('valid_from', p_valid_from, 'data', coalesce(p_data, '{}'::jsonb));
  v_replay jsonb;
  v_max_date date;
  v_km_cost numeric;
  v_day_cost numeric;
  v_night_cost numeric;
  v_labor_cost numeric;
  v_row fin.cost_rates;
  v_result jsonb;
begin
  v_replay := fin.op_replay(p_operation_id, 'fin_cost_rates_save', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;

  if p_valid_from is null then
    perform fin.raise_error('invalid_valid_from', 'Укажите дату начала действия ставок.', 'valid_from', '22023');
  end if;

  perform 1 from fin.cost_rates for update;
  select max(valid_from) into v_max_date from fin.cost_rates;
  if v_max_date is not null and p_valid_from <= v_max_date then
    perform fin.raise_error(
      'invalid_valid_from',
      'Дата действия должна быть позже последней сохранённой (' || to_char(v_max_date, 'DD.MM.YYYY') || '). Ставки себестоимости не изменяются задним числом.',
      'valid_from',
      '22023'
    );
  end if;

  begin
    v_km_cost := round(coalesce(nullif(btrim(coalesce(p_data->>'km_cost', '')), '')::numeric, 0), 2);
  exception when invalid_text_representation then
    perform fin.raise_error('invalid_cost', 'Некорректная себестоимость за км.', 'km_cost', '22023');
  end;
  if v_km_cost < 0 then perform fin.raise_error('invalid_cost', 'Себестоимость за км не может быть отрицательной.', 'km_cost', '22023'); end if;

  begin
    v_day_cost := round(coalesce(nullif(btrim(coalesce(p_data->>'day_cost', '')), '')::numeric, 0), 2);
  exception when invalid_text_representation then
    perform fin.raise_error('invalid_cost', 'Некорректные суточные.', 'day_cost', '22023');
  end;
  if v_day_cost < 0 then perform fin.raise_error('invalid_cost', 'Суточные не могут быть отрицательными.', 'day_cost', '22023'); end if;

  begin
    v_night_cost := round(coalesce(nullif(btrim(coalesce(p_data->>'night_cost', '')), '')::numeric, 0), 2);
  exception when invalid_text_representation then
    perform fin.raise_error('invalid_cost', 'Некорректная стоимость ночи.', 'night_cost', '22023');
  end;
  if v_night_cost < 0 then perform fin.raise_error('invalid_cost', 'Стоимость ночи не может быть отрицательной.', 'night_cost', '22023'); end if;

  begin
    v_labor_cost := round(coalesce(nullif(btrim(coalesce(p_data->>'labor_cost', '')), '')::numeric, 0), 2);
  exception when invalid_text_representation then
    perform fin.raise_error('invalid_cost', 'Некорректная себестоимость чел·ч.', 'labor_cost', '22023');
  end;
  if v_labor_cost < 0 then perform fin.raise_error('invalid_cost', 'Себестоимость чел·ч не может быть отрицательной.', 'labor_cost', '22023'); end if;

  insert into fin.cost_rates(valid_from, km_cost, day_cost, night_cost, labor_cost, updated_by)
  values (p_valid_from, v_km_cost, v_day_cost, v_night_cost, v_labor_cost, v_actor)
  returning * into v_row;

  perform fin.log_audit('cost_rates', v_row.id, 'create', '', null, to_jsonb(v_row));

  v_result := jsonb_build_object('item', to_jsonb(v_row), 'view', public.fin_tariffs_list(true));
  return fin.op_record(p_operation_id, 'fin_cost_rates_save', v_payload, v_result);
end
$$;

create function public.fin_terms_read(
  p_scope_kind text,
  p_scope_id uuid
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin', 'engineer']);
  v_role text := fin.actor_role();
  v_kind fin.terms_scope_kind;
  v_resolved jsonb;
  v_access_kind text;
  v_access_id uuid;
  v_status text;
  v_editable boolean := false;
  v_profiles jsonb;
  v_exceptions jsonb := '[]'::jsonb;
  v_task_row record;
  v_work_row record;
  v_child jsonb;
  v_circle_state text;
  v_currency text;
begin
  if p_scope_kind not in ('job', 'task', 'work', 'circle') then
    perform fin.raise_error('invalid_scope', 'Некорректный уровень платёжных условий.', 'scope_kind', '22023');
  end if;
  if p_scope_id is null then
    perform fin.raise_error('invalid_scope', 'Не указан идентификатор карточки.', 'scope_id', '22023');
  end if;

  v_kind := p_scope_kind::fin.terms_scope_kind;
  v_resolved := fin.resolve_terms(v_kind, p_scope_id);

  if v_kind = 'job'::fin.terms_scope_kind then
    v_access_kind := 'job';
    v_access_id := p_scope_id;
    select status::text into v_status from public.jobs where id = p_scope_id and deleted_at is null;
    v_editable := v_role = 'admin' and coalesce(v_status, '') <> 'cancelled';
  elsif v_kind = 'task'::fin.terms_scope_kind then
    v_access_kind := 'order';
    v_access_id := p_scope_id;
    select status into v_status from public.service_orders where id = p_scope_id;
    v_editable := v_role = 'admin' and coalesce(v_status, '') <> 'cancelled';
  elsif v_kind = 'work'::fin.terms_scope_kind then
    v_access_kind := 'order';
    v_access_id := (v_resolved->>'task_id')::uuid;
    select status into v_status from public.service_orders where id = v_access_id;
    v_editable := v_role = 'admin' and coalesce(v_status, '') <> 'cancelled';
  else
    v_access_kind := 'trip';
    execute 'select trip_id, state::text from fin.trip_circles where id = $1'
      into v_access_id, v_circle_state using p_scope_id;
    v_editable := v_role = 'admin' and coalesce(v_circle_state, '') = 'draft';
  end if;

  if coalesce(dlight_private.responsibility_access(v_access_kind, v_access_id), false) is not true then
    perform fin.raise_error('forbidden', 'Условия оплаты этой карточки недоступны.', null, '42501');
  end if;

  -- Дочерние исключения для заявки и задания
  if v_kind = 'job'::fin.terms_scope_kind then
    for v_task_row in
      select o.id, o.number, o.title
      from public.service_orders o
      where o.job_id = p_scope_id
      order by o.number, o.id
    loop
      v_child := fin.resolve_terms('task'::fin.terms_scope_kind, v_task_row.id);
      if coalesce((v_child->>'is_overridden')::boolean, false) then
        v_exceptions := v_exceptions || jsonb_build_array(jsonb_build_object(
          'scope_kind', 'task',
          'scope_id', v_task_row.id,
          'label', 'Задание №' || v_task_row.number,
          'warranty', (v_child->>'warranty')::boolean,
          'payer_name', v_child->>'payer_name'
        ));
      end if;
      if to_regclass('fin.task_works') is not null then
        for v_work_row in execute 'select id, title from fin.task_works where task_id = $1 order by position, id' using v_task_row.id loop
          v_child := fin.resolve_terms('work'::fin.terms_scope_kind, v_work_row.id);
          if coalesce((v_child->>'is_overridden')::boolean, false) then
            v_exceptions := v_exceptions || jsonb_build_array(jsonb_build_object(
              'scope_kind', 'work',
              'scope_id', v_work_row.id,
              'task_id', v_task_row.id,
              'label', 'Задание №' || v_task_row.number || ' · ' || coalesce(v_work_row.title, 'Работа'),
              'warranty', (v_child->>'warranty')::boolean,
              'payer_name', v_child->>'payer_name'
            ));
          end if;
        end loop;
      else
        for v_work_row in
          select i.id, i.title
          from public.service_order_items i
          where i.order_id = v_task_row.id and i.kind = 'work'
          order by i.title, i.id
        loop
          v_child := fin.resolve_terms('work'::fin.terms_scope_kind, v_work_row.id);
          if coalesce((v_child->>'is_overridden')::boolean, false) then
            v_exceptions := v_exceptions || jsonb_build_array(jsonb_build_object(
              'scope_kind', 'work',
              'scope_id', v_work_row.id,
              'task_id', v_task_row.id,
              'label', 'Задание №' || v_task_row.number || ' · ' || coalesce(v_work_row.title, 'Работа'),
              'warranty', (v_child->>'warranty')::boolean,
              'payer_name', v_child->>'payer_name'
            ));
          end if;
        end loop;
      end if;
    end loop;
  elsif v_kind = 'task'::fin.terms_scope_kind then
    if to_regclass('fin.task_works') is not null then
      for v_work_row in execute 'select id, title from fin.task_works where task_id = $1 order by position, id' using p_scope_id loop
        v_child := fin.resolve_terms('work'::fin.terms_scope_kind, v_work_row.id);
        if coalesce((v_child->>'is_overridden')::boolean, false) then
          v_exceptions := v_exceptions || jsonb_build_array(jsonb_build_object(
            'scope_kind', 'work',
            'scope_id', v_work_row.id,
            'label', coalesce(v_work_row.title, 'Работа'),
            'warranty', (v_child->>'warranty')::boolean,
            'payer_name', v_child->>'payer_name'
          ));
        end if;
      end loop;
    else
      for v_work_row in
        select i.id, i.title
        from public.service_order_items i
        where i.order_id = p_scope_id and i.kind = 'work'
        order by i.title, i.id
      loop
        v_child := fin.resolve_terms('work'::fin.terms_scope_kind, v_work_row.id);
        if coalesce((v_child->>'is_overridden')::boolean, false) then
          v_exceptions := v_exceptions || jsonb_build_array(jsonb_build_object(
            'scope_kind', 'work',
            'scope_id', v_work_row.id,
            'label', coalesce(v_work_row.title, 'Работа'),
            'warranty', (v_child->>'warranty')::boolean,
            'payer_name', v_child->>'payer_name'
          ));
        end if;
      end loop;
    end if;
  end if;

  select coalesce(nullif(btrim(s.currency), ''), 'грн') into v_currency
  from public.settings s where s.id = true;

  if v_role = 'engineer' then
    v_resolved := v_resolved
      || jsonb_build_object(
        'special_rate', null,
        'effective_work_rate', null,
        'km_rate', null,
        'day_rate', null,
        'night_rate', null,
        'local', (v_resolved->'local') || jsonb_build_object('special_rate', null),
        'inherited', (v_resolved->'inherited') || jsonb_build_object('special_rate', null)
      );
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', tp.id,
      'name', tp.name,
      'default_for_paid', tp.default_for_paid,
      'default_for_warranty', tp.default_for_warranty
    ) order by tp.name, tp.id), '[]'::jsonb)
      into v_profiles
    from fin.tariff_profiles tp
    where tp.active;
  else
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', tp.id,
      'name', tp.name,
      'default_for_paid', tp.default_for_paid,
      'default_for_warranty', tp.default_for_warranty,
      'materials_at_cost', tp.materials_at_cost,
      'work_rate_paid', tp.work_rate_paid,
      'work_rate_warranty', tp.work_rate_warranty,
      'work_rate_depot', tp.work_rate_depot,
      'km_rate', tp.km_rate,
      'day_rate', tp.day_rate,
      'night_rate', tp.night_rate
    ) order by tp.name, tp.id), '[]'::jsonb)
      into v_profiles
    from fin.tariff_profiles tp
    where tp.active;
  end if;

  return v_resolved || jsonb_build_object(
    'currency', coalesce(v_currency, 'грн'),
    'editable', v_editable,
    'hide_money', v_role = 'engineer',
    'profiles', v_profiles,
    'exceptions', v_exceptions
  );
end
$$;

create function public.fin_terms_set(
  p_operation_id text,
  p_scope_kind text,
  p_scope_id uuid,
  p_revision integer,
  p_warranty boolean,
  p_payer_profile_id uuid,
  p_special_rate numeric,
  p_reason text default ''
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object(
    'scope_kind', p_scope_kind,
    'scope_id', p_scope_id,
    'revision', p_revision,
    'warranty', p_warranty,
    'payer_profile_id', p_payer_profile_id,
    'special_rate', p_special_rate,
    'reason', btrim(coalesce(p_reason, ''))
  );
  v_replay jsonb;
  v_kind fin.terms_scope_kind;
  v_before_resolved jsonb;
  v_existing fin.payment_terms;
  v_actual_rev integer := 0;
  v_status text;
  v_circle_state text;
  v_rate numeric;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_result jsonb;
begin
  v_replay := fin.op_replay(p_operation_id, 'fin_terms_set', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;

  if p_scope_kind not in ('job', 'task', 'work', 'circle') then
    perform fin.raise_error('invalid_scope', 'Некорректный уровень платёжных условий.', 'scope_kind', '22023');
  end if;
  if p_scope_id is null then
    perform fin.raise_error('invalid_scope', 'Не указан идентификатор карточки.', 'scope_id', '22023');
  end if;
  v_kind := p_scope_kind::fin.terms_scope_kind;

  -- Проверяем существование и статус сущности (и блокируем от гонок)
  v_before_resolved := fin.resolve_terms(v_kind, p_scope_id);

  if v_kind = 'job'::fin.terms_scope_kind then
    select status::text into v_status from public.jobs where id = p_scope_id and deleted_at is null for update;
    if v_status = 'cancelled' then
      perform fin.raise_error('readonly_entity', 'Условия отменённой заявки изменить нельзя.', null, '42501');
    end if;
  elsif v_kind in ('task'::fin.terms_scope_kind, 'work'::fin.terms_scope_kind) then
    select status into v_status from public.service_orders where id = (v_before_resolved->>'task_id')::uuid for update;
    if v_status = 'cancelled' then
      perform fin.raise_error('readonly_entity', 'Условия отменённого задания изменить нельзя.', null, '42501');
    end if;
  else
    execute 'select state::text from fin.trip_circles where id = $1 for update' into v_circle_state using p_scope_id;
    if v_circle_state is distinct from 'draft' then
      perform fin.raise_error(
        'fixed_circle',
        'Условия зафиксированного круга меняются только через «Перепланировать».',
        null,
        '42501'
      );
    end if;
  end if;

  if p_payer_profile_id is not null and not exists (
    select 1 from fin.tariff_profiles where id = p_payer_profile_id and active
  ) then
    perform fin.raise_error('invalid_payer', 'Выберите активный профиль плательщика.', 'payer_profile_id', '22023');
  end if;

  if p_special_rate is not null then
    if p_special_rate < 0 then
      perform fin.raise_error('invalid_special_rate', 'Спецставка не может быть отрицательной.', 'special_rate', '22023');
    end if;
    v_rate := round(p_special_rate, 2);
  else
    v_rate := null;
  end if;

  select * into v_existing
  from fin.payment_terms
  where scope_kind = v_kind and scope_id = p_scope_id
  for update;
  if found then
    v_actual_rev := v_existing.revision;
  end if;
  perform fin.assert_revision(v_actual_rev, p_revision, 'revision');

  if v_existing.id is null then
    insert into fin.payment_terms(scope_kind, scope_id, warranty, payer_profile_id, special_rate, reason, updated_by, revision)
    values (v_kind, p_scope_id, p_warranty, p_payer_profile_id, v_rate, v_reason, v_actor, 1);
  else
    update fin.payment_terms
       set warranty = p_warranty,
           payer_profile_id = p_payer_profile_id,
           special_rate = v_rate,
           reason = v_reason,
           updated_at = now(),
           updated_by = v_actor,
           revision = v_existing.revision + 1
     where id = v_existing.id;
  end if;

  v_result := public.fin_terms_read(p_scope_kind, p_scope_id);

  perform fin.log_audit(
    'payment_terms:' || p_scope_kind,
    p_scope_id,
    case when p_warranty is null and p_payer_profile_id is null and v_rate is null then 'reset' else 'set' end,
    v_reason,
    v_before_resolved,
    v_result
  );

  return fin.op_record(p_operation_id, 'fin_terms_set', v_payload, v_result);
end
$$;

-- Привилегии на функции: внутренние функции fin запрещены клиентам, public.fin_* доступны только authenticated
revoke all on all functions in schema fin from public, anon, authenticated;

revoke all on function
  public.fin_catalog_list(boolean),
  public.fin_catalog_save(text, uuid, integer, jsonb),
  public.fin_tariffs_list(boolean),
  public.fin_tariff_save(text, uuid, integer, jsonb),
  public.fin_cost_rates_save(text, date, jsonb),
  public.fin_terms_read(text, uuid),
  public.fin_terms_set(text, text, uuid, integer, boolean, uuid, numeric, text)
from public, anon, authenticated;

grant execute on function
  public.fin_catalog_list(boolean),
  public.fin_catalog_save(text, uuid, integer, jsonb),
  public.fin_tariffs_list(boolean),
  public.fin_tariff_save(text, uuid, integer, jsonb),
  public.fin_cost_rates_save(text, date, jsonb),
  public.fin_terms_read(text, uuid),
  public.fin_terms_set(text, text, uuid, integer, boolean, uuid, numeric, text)
to authenticated;

-- 6. Перенос справочников и условий из старых таблиц и бэкапа -----------------------------------
do $migrate_data$
declare
  v_raw_costs jsonb;
  v_raw_profiles jsonb;
  v_wc record;
  v_wc_json jsonb;
  v_model_ids uuid[];
  v_warranty_default_id uuid;
  v_paid_default_id uuid;
  v_service_profile_id uuid;
  v_migrated_terms integer := 0;
begin
  -- 6.1 Тарифные профили из settings.tariff_profiles (собственные ставки себестоимости профилей игнорируются по решению №8)
  select s.costs, coalesce(s.tariff_profiles, '[]'::jsonb)
    into v_raw_costs, v_raw_profiles
  from public.settings s
  where s.id = true;

  if jsonb_typeof(v_raw_profiles) = 'array' and jsonb_array_length(v_raw_profiles) > 0 then
    with raw as (
      select
        p,
        ordinality as ord,
        nullif(btrim(coalesce(p->>'id', '')), '') as raw_id,
        coalesce(nullif(btrim(coalesce(p->>'name', '')), ''), 'Тариф') as name,
        greatest(0, round(coalesce(nullif(p->'road'->>'km_rate', '')::numeric, 0), 2)) as km_rate,
        greatest(0, round(coalesce(nullif(p->'road'->>'day_rate', '')::numeric, 0), 2)) as day_rate,
        greatest(0, round(coalesce(nullif(p->'road'->>'night_rate', '')::numeric, 0), 2)) as night_rate,
        greatest(0, round(coalesce(nullif(p->'work_paid'->>'rate', '')::numeric, 0), 2)) as work_rate_paid,
        greatest(0, round(coalesce(nullif(p->'work_warr'->>'rate', '')::numeric, 0), 2)) as work_rate_warranty,
        greatest(0, round(coalesce(nullif(p->'work_depot'->>'rate', '')::numeric, 0), 2)) as work_rate_depot,
        coalesce((p->>'materials_at_cost')::boolean, false) as materials_at_cost,
        coalesce((p->>'def_paid')::boolean, false) as want_paid,
        coalesce((p->>'def_warranty')::boolean, false) as want_warr,
        btrim(coalesce(p->>'requisites', '')) as requisites
      from jsonb_array_elements(v_raw_profiles) with ordinality as elem(p, ordinality)
    ),
    ranked as (
      select *,
        case when raw_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          then raw_id::uuid else gen_random_uuid() end as new_id,
        want_paid and row_number() over (partition by want_paid order by ord) = 1 as default_for_paid,
        want_warr and row_number() over (partition by want_warr order by ord) = 1 as default_for_warranty
      from raw
    )
    insert into fin.tariff_profiles(
      id, legacy_code, name, km_rate, day_rate, night_rate,
      work_rate_paid, work_rate_warranty, work_rate_depot,
      materials_at_cost, default_for_paid, default_for_warranty, requisites, active
    )
    select
      new_id, raw_id, name, km_rate, day_rate, night_rate,
      work_rate_paid, work_rate_warranty, work_rate_depot,
      materials_at_cost, default_for_paid, default_for_warranty, requisites, true
    from ranked;
  end if;

  -- Обновляем clients.default_profile с legacy_code на UUID fin.tariff_profiles
  update public.clients c
     set default_profile = tp.id::text
    from fin.tariff_profiles tp
   where nullif(btrim(coalesce(c.default_profile, '')), '') is not null
     and tp.legacy_code = c.default_profile
     and c.default_profile is distinct from tp.id::text;

  -- 6.2 Единая ставка себестоимости компании из settings.costs
  insert into fin.cost_rates(valid_from, km_cost, day_cost, night_cost, labor_cost)
  values (
    date '2026-01-01',
    greatest(0, round(coalesce(nullif(v_raw_costs->>'km', '')::numeric, 0), 2)),
    greatest(0, round(coalesce(nullif(v_raw_costs->>'day', '')::numeric, 0), 2)),
    greatest(0, round(coalesce(nullif(v_raw_costs->>'night', '')::numeric, 0), 2)),
    greatest(0, round(coalesce(nullif(v_raw_costs->>'hour', '')::numeric, 0), 2))
  )
  on conflict (valid_from) do nothing;

  -- 6.3 Каталог работ: labor_hours = старые norm_hours, crew_size = 1
  if to_regclass('public.work_catalog') is not null then
    for v_wc in select * from public.work_catalog loop
      v_wc_json := to_jsonb(v_wc);
      v_model_ids := case
        when jsonb_typeof(v_wc_json->'model_ids') = 'array' then array(
          select x::uuid
          from jsonb_array_elements_text(v_wc_json->'model_ids') x
          where length(btrim(x)) > 0
        )
        else array[]::uuid[]
      end;

      insert into fin.work_catalog(
        id, name, labor_hours, crew_size, warranty_eligible, is_service,
        applicable_kinds, model_ids, materials, procedure, manuals, active
      )
      values (
        v_wc.id,
        coalesce(nullif(btrim(v_wc.name), ''), 'Работа'),
        case when coalesce(v_wc.norm_hours, 0) > 0 then round(v_wc.norm_hours, 3) else 1.000 end,
        1,
        coalesce(v_wc.warranty_eligible, false),
        coalesce((v_wc_json->>'is_maintenance')::boolean, false),
        case
          when jsonb_typeof(v_wc_json->'applicable_kinds') = 'array' then array(
            select x from jsonb_array_elements_text(v_wc_json->'applicable_kinds') x where length(btrim(x)) > 0
          )
          else array[]::text[]
        end,
        v_model_ids,
        case when jsonb_typeof(v_wc_json->'materials') = 'array' then v_wc_json->'materials' else '[]'::jsonb end,
        coalesce(v_wc_json->>'procedure', ''),
        case when jsonb_typeof(v_wc_json->'manuals') = 'array' then v_wc_json->'manuals' else '[]'::jsonb end,
        true
      )
      on conflict (id) do nothing;
    end loop;
  end if;

  -- 6.4 Платёжные условия из бэкапа dlight_private.payment_terms (только job, task, work; trip станет кругами на этапе 5)
  if to_regclass('finance_backup_20261204.dlight_private__payment_terms') is not null then
    select id into v_paid_default_id from fin.tariff_profiles where active and default_for_paid order by id limit 1;
    select id into v_warranty_default_id from fin.tariff_profiles where active and default_for_warranty order by id limit 1;
    select id into v_service_profile_id from fin.tariff_profiles
      where active and (legacy_code = 'service' or name ~* 'серв[иі]с') order by id limit 1;

    execute $migrate_terms$
      insert into fin.payment_terms(scope_kind, scope_id, warranty, payer_profile_id, special_rate, reason)
      with src as (
        select
          case pt.scope
            when 'job' then 'job'::fin.terms_scope_kind
            when 'order' then 'task'::fin.terms_scope_kind
            when 'work' then 'work'::fin.terms_scope_kind
            else null::fin.terms_scope_kind
          end as scope_kind,
          case pt.scope
            when 'work' then
              case when pt.subject ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                then pt.subject::uuid else null end
            else pt.owner_id
          end as scope_id,
          case pt.terms->>'warranty'
            when 'warranty' then true
            when 'paid' then false
            else null
          end as warranty,
          nullif(btrim(coalesce(pt.terms->>'payer', '')), '') as raw_payer
        from finance_backup_20261204.dlight_private__payment_terms pt
        where pt.scope in ('job', 'order', 'work')
      ),
      valid_src as (
        select s.*,
          coalesce(
            (select tp.id from fin.tariff_profiles tp
              where tp.id::text = s.raw_payer or tp.legacy_code = s.raw_payer
              order by tp.id limit 1),
            case
              when s.raw_payer = 'warranty-dept' then $1
              when s.raw_payer = 'service' then $2
              when s.raw_payer like 'client:%' then $3
              else null
            end
          ) as mapped_payer
        from src s
        where s.scope_kind is not null
          and s.scope_id is not null
          and (
            (s.scope_kind = 'job' and exists(select 1 from public.jobs j where j.id = s.scope_id and j.deleted_at is null))
            or (s.scope_kind = 'task' and exists(select 1 from public.service_orders o where o.id = s.scope_id))
            or (s.scope_kind = 'work' and exists(select 1 from public.service_order_items i where i.id = s.scope_id and i.kind = 'work'))
          )
      )
      select
        scope_kind,
        scope_id,
        warranty,
        mapped_payer,
        null::numeric(14,2),
        'Перенос из этапа 1 (payment_terms)'
      from valid_src
      where warranty is not null or mapped_payer is not null
      on conflict (scope_kind, scope_id) do nothing
    $migrate_terms$ using v_warranty_default_id, v_service_profile_id, v_paid_default_id;
    get diagnostics v_migrated_terms = row_count;
  end if;
end
$migrate_data$;

-- 7. Перевод dlight_private.unassigned_quote с settings.costs на fin.cost_rates -------------------
do $uq_wrap$
begin
  if to_regclass('public.unassigned_tracks') is not null
     and to_regprocedure('dlight_private.unassigned_points(uuid)') is not null then
    execute $uq$
      create or replace function dlight_private.unassigned_quote(p_track uuid)
      returns jsonb
      language plpgsql
      stable
      security definer
      set search_path = ''
      as $$
      declare
        q public.unassigned_tracks;
        km numeric;
        cnt integer;
        gaps integer;
        rejected integer;
        rate numeric;
        v_tz text;
        v_on_date date;
        v_rates fin.cost_rates;
      begin
        if auth.uid() is null or coalesce(public.user_role(), '') <> 'admin' then
          raise exception 'Только диспетчер разбирает непривязанные поездки';
        end if;
        select * into q from public.unassigned_tracks where id = p_track;
        if not found then
          raise exception 'Поездка не найдена';
        end if;
        with points as (
          select ts, lat, lng,
                 lag(ts) over w as prev_ts,
                 lag(lat) over w as prev_lat,
                 lag(lng) over w as prev_lng
          from dlight_private.unassigned_points(p_track)
          window w as (partition by part order by ts)
        ),
        segments as (
          select *,
                 extract(epoch from ts - prev_ts) as dt,
                 public.depot_distance_km(prev_lat, prev_lng, lat, lng) as distance
          from points
        )
        select round(coalesce(sum(distance) filter (
                 where dt > 0 and dt <= 300
                   and distance / (dt / 3600) <= coalesce((select track_max_kmh from public.settings where id = true), 300)
               ), 0), 2),
               count(*),
               count(*) filter (where dt > 300),
               count(*) filter (
                 where dt > 0
                   and distance / (dt / 3600) > coalesce((select track_max_kmh from public.settings where id = true), 300)
               )
          into km, cnt, gaps, rejected
        from segments;

        select coalesce(nullif(btrim(to_jsonb(s)->>'company_timezone'), ''), 'Europe/Kyiv')
          into v_tz
        from public.settings s where s.id = true;
        v_on_date := (q.started_at at time zone coalesce(v_tz, 'Europe/Kyiv'))::date;
        v_rates := fin.current_cost_rates(v_on_date);

        select coalesce(nullif(to_jsonb(v)->>'cost_per_km', '')::numeric, v_rates.km_cost)
          into rate
        from public.vehicles v
        where v.id = q.vehicle_id;

        if not found then
          rate := v_rates.km_cost;
        end if;

        return jsonb_build_object(
          'track_id', q.id,
          'revision', q.revision,
          'km', km,
          'points', cnt,
          'gaps', gaps,
          'rejected', rejected,
          'rate', rate,
          'cost', case when rate is not null then round(km * rate, 2) end,
          'source_ranges', q.source_ranges,
          'started_at', q.started_at,
          'ended_at', coalesce(q.ended_at, q.last_ts)
        );
      end
      $$;
    $uq$;
    execute 'revoke all on function dlight_private.unassigned_quote(uuid) from public, anon, authenticated';
    execute 'grant execute on function dlight_private.unassigned_quote(uuid) to authenticated';
  end if;
end
$uq_wrap$;

-- 8. Удаление устаревших финансовых колонок settings ---------------------------------------------
alter table public.settings
  drop column if exists tariffs,
  drop column if exists costs,
  drop column if exists tariff_profiles;

-- 9. Самопроверка этапа 3 ------------------------------------------------------------------------
do $check$
declare
  leftovers text;
begin
  -- 1. Колонки удалены
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'settings'
      and column_name in ('tariffs', 'costs', 'tariff_profiles')
  ) then
    raise exception 'В public.settings остались устаревшие финансовые колонки';
  end if;

  -- 2. В функциях public/dlight_private нет ссылок на settings.tariffs/costs/tariff_profiles
  select string_agg(n.nspname || '.' || p.proname, ', ' order by 1)
    into leftovers
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'dlight_private')
    and p.prosrc ~* '(settings|s)\.(tariffs|costs|tariff_profiles)\M';
  if leftovers is not null then
    raise exception 'В функциях остались ссылки на settings.tariffs/costs/tariff_profiles: %', leftovers;
  end if;

  -- 3. RLS включён на всех таблицах схемы fin
  select string_agg(c.relname, ', ' order by 1)
    into leftovers
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'fin'
    and c.relkind in ('r', 'p')
    and not c.relrowsecurity;
  if leftovers is not null then
    raise exception 'На таблицах fin не включён RLS: %', leftovers;
  end if;

  -- 4. У anon и authenticated нет прямого доступа к схеме и таблицам fin
  if has_schema_privilege('anon', 'fin', 'USAGE')
     or has_schema_privilege('authenticated', 'fin', 'USAGE') then
    raise exception 'У anon или authenticated есть USAGE на схему fin';
  end if;

  select string_agg(c.relname, ', ' order by 1)
    into leftovers
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'fin'
    and c.relkind in ('r', 'p')
    and (
      has_table_privilege('anon', c.oid, 'SELECT')
      or has_table_privilege('authenticated', c.oid, 'SELECT')
      or has_table_privilege('authenticated', c.oid, 'INSERT')
      or has_table_privilege('authenticated', c.oid, 'UPDATE')
      or has_table_privilege('authenticated', c.oid, 'DELETE')
    );
  if leftovers is not null then
    raise exception 'У anon или authenticated есть прямые привилегии на таблицы fin: %', leftovers;
  end if;
end
$check$;

notify pgrst, 'reload schema';
commit;
