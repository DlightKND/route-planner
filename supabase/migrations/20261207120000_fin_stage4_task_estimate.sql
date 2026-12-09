-- Этап 4: смета задания (fin.task_works, fin.task_work_crew, fin.task_materials),
-- расчётные функции fin.work_plan и fin.chain_hours, RPC сметы и fin_task_view,
-- разделение многоточечных заданий, перенос смет из service_order_items,
-- перевод планировщика и гарантийного учёта на fin, удаление service_order_items и public.work_catalog.

begin;

-- 1. Таблицы и типы этапа 4 ----------------------------------------------------------------------
create type fin.work_status as enum ('planned', 'done');

create table fin.task_works (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.service_orders(id) on delete cascade,
  catalog_id uuid references fin.work_catalog(id) on delete set null,
  title text not null check (length(btrim(title)) between 1 and 300),
  labor_hours numeric(10,3) not null check (labor_hours > 0),
  crew_size integer not null default 1 check (crew_size between 1 and 100),
  norm_hours numeric(10,3) not null check (norm_hours > 0),
  norm_raised boolean not null default false,
  position integer not null default 0,
  status fin.work_status not null default 'planned',
  done_at timestamptz,
  done_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  revision integer not null default 1,
  unique (id, task_id)
);

create index fin_task_works_task_pos_idx
  on fin.task_works(task_id, position, id);

create index fin_task_works_catalog_idx
  on fin.task_works(catalog_id)
  where catalog_id is not null;

create table fin.task_work_crew (
  work_id uuid not null references fin.task_works(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key (work_id, profile_id)
);

create index fin_task_work_crew_profile_idx
  on fin.task_work_crew(profile_id);

create table fin.task_materials (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.service_orders(id) on delete cascade,
  work_id uuid not null,
  stock_id uuid references public.stock_catalog(id) on delete set null,
  title text not null check (length(btrim(title)) between 1 and 300),
  unit text not null default 'шт' check (length(btrim(unit)) between 1 and 40),
  qty_plan numeric(12,3) not null check (qty_plan > 0),
  sale_price numeric(14,2) not null default 0 check (sale_price >= 0),
  unit_cost numeric(14,2) not null default 0 check (unit_cost >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  revision integer not null default 1,
  foreign key (work_id, task_id) references fin.task_works(id, task_id) on delete cascade
);

create index fin_task_materials_task_idx
  on fin.task_materials(task_id, work_id, id);

create index fin_task_materials_work_idx
  on fin.task_materials(work_id, id);

-- RLS включён: прямой доступ клиентам запрещён
alter table fin.task_works enable row level security;
alter table fin.task_work_crew enable row level security;
alter table fin.task_materials enable row level security;

revoke all on fin.task_works, fin.task_work_crew, fin.task_materials from public, anon, authenticated;
grant select on fin.task_works, fin.task_work_crew, fin.task_materials to service_role;

-- 2. Вспомогательные и расчётные функции этапа 4 --------------------------------------------------
create function fin.task_participants(p_task_id uuid)
returns uuid[]
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (
      select array(
        select x
        from (
          select x, min(ord) as first_ord
          from unnest(array[o.lead_engineer] || coalesce(o.engineer_ids, '{}'::uuid[])) with ordinality as u(x, ord)
          where x is not null
          group by x
        ) s
        order by s.first_ord
      )
      from public.service_orders o
      where o.id = p_task_id
    ),
    '{}'::uuid[]
  )
$$;

create function fin.work_has_fact(p_work_id uuid)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v_status fin.work_status;
  v_has boolean := false;
begin
  select w.status into v_status from fin.task_works w where w.id = p_work_id;
  if v_status = 'done'::fin.work_status then
    return true;
  end if;
  if to_regclass('fin.work_facts') is not null then
    execute 'select exists(select 1 from fin.work_facts where work_id = $1)' into v_has using p_work_id;
  end if;
  return coalesce(v_has, false);
end
$$;

create function fin.task_is_closed(p_task_id uuid)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v_status text;
  v_has boolean := false;
begin
  select o.status into v_status from public.service_orders o where o.id = p_task_id;
  if v_status in ('completed', 'cancelled') then
    return true;
  end if;
  if to_regclass('fin.task_closures') is not null then
    execute 'select exists(select 1 from fin.task_closures where task_id = $1)' into v_has using p_task_id;
  end if;
  return coalesce(v_has, false);
end
$$;

create function fin.material_unit_sale(
  p_sale_price numeric,
  p_unit_cost numeric,
  p_warranty boolean,
  p_materials_at_cost boolean
) returns numeric
language sql
immutable
set search_path = ''
as $$
  select case
    when coalesce(p_materials_at_cost, false) then round(coalesce(p_unit_cost, 0), 2)
    else round(coalesce(p_sale_price, 0), 2)
  end
$$;

-- Переписываем fin.resolve_terms: работа читается напрямую из fin.task_works без service_order_items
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
    if not found then
      perform fin.raise_error('not_found', 'Задание не найдено.', 'scope_id', 'P0002');
    end if;
    v_task_id := v_task.id;
    v_is_depot := coalesce(v_task.work_mode = 'depot', false);
    if v_task.job_id is not null then
      select * into v_job from public.jobs where id = v_task.job_id and deleted_at is null;
    end if;
    if v_task.job_id is not null and found then
      v_job_id := v_job.id;
      v_parent := fin.resolve_terms('job'::fin.terms_scope_kind, v_job_id);
      v_inh_warranty := coalesce((v_parent->>'warranty')::boolean, false);
      v_inh_warranty_source := v_parent->>'warranty_source';
      v_inh_payer_id := nullif(v_parent->>'payer_profile_id', '')::uuid;
      v_inh_payer_source := v_parent->>'payer_source';
      v_inh_special_rate := nullif(v_parent->>'special_rate', '')::numeric;
      v_inh_special_source := v_parent->>'special_rate_source';
      v_origin_label := 'Из заявки №' || coalesce(to_jsonb(v_job)->>'number', v_task.number::text, '—');
    else
      -- Черновик без заявки или задание удалённой заявки: наследовать нечего,
      -- условия только собственные, по умолчанию — без плательщика.
      v_job_id := null;
      v_inh_warranty := false;
      v_inh_warranty_source := 'default';
      v_inh_payer_id := null;
      v_inh_payer_source := null;
      v_inh_special_rate := null;
      v_inh_special_source := null;
      v_origin_label := 'Без заявки';
    end if;
  elsif p_kind = 'work'::fin.terms_scope_kind then
    select w.task_id into v_task_id from fin.task_works w where w.id = p_id;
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

-- Чистая расчётная функция строки сметы (backend-architecture.md)
create function fin.work_plan(p_work_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_w fin.task_works;
  v_team_ids uuid[] := '{}'::uuid[];
  v_team jsonb := '[]'::jsonb;
  v_team_size integer := 0;
  v_terms jsonb;
  v_cost fin.cost_rates;
  v_labor_cost numeric := 0;
  v_rate numeric := 0;
  v_catalog_norm numeric(10,3);
  v_flag_understaffed boolean;
  v_raise_norm_to numeric(10,3);
  v_can_raise_norm boolean;
  v_plan_man_hours numeric(10,3);
  v_plan_revenue numeric(14,2);
  v_plan_cost numeric(14,2);
  v_has_fact boolean;
begin
  select * into v_w from fin.task_works where id = p_work_id;
  if not found then
    perform fin.raise_error('not_found', 'Работа в смете не найдена.', 'work_id', 'P0002');
  end if;

  select
    coalesce(array_agg(c.profile_id order by coalesce(p.full_name, ''), c.profile_id), '{}'::uuid[]),
    coalesce(jsonb_agg(jsonb_build_object(
      'id', c.profile_id,
      'full_name', coalesce(p.full_name, 'Сотрудник')
    ) order by coalesce(p.full_name, ''), c.profile_id), '[]'::jsonb)
  into v_team_ids, v_team
  from fin.task_work_crew c
  join public.profiles p on p.id = c.profile_id
  where c.work_id = p_work_id;

  v_team_size := coalesce(cardinality(v_team_ids), 0);
  v_terms := fin.resolve_terms('work'::fin.terms_scope_kind, p_work_id);
  v_cost := fin.current_cost_rates();
  v_labor_cost := round(coalesce(v_cost.labor_cost, 0), 2);
  v_rate := round(coalesce((v_terms->>'effective_work_rate')::numeric, 0), 2);
  v_catalog_norm := round(v_w.labor_hours / v_w.crew_size, 3);
  v_flag_understaffed := (v_team_size < v_w.crew_size) and not v_w.norm_raised;

  if v_team_size > 0 and v_team_size < v_w.crew_size and not v_w.norm_raised then
    v_raise_norm_to := round(v_w.labor_hours / v_team_size, 3);
    v_can_raise_norm := v_raise_norm_to > v_w.norm_hours;
  else
    v_raise_norm_to := null;
    v_can_raise_norm := false;
  end if;

  v_plan_man_hours := round(
    case
      when not v_w.norm_raised and v_team_size < v_w.crew_size
        then greatest(v_w.labor_hours, v_w.norm_hours * v_team_size)
      else v_w.norm_hours * v_team_size
    end,
    3
  );

  v_plan_revenue := round(v_plan_man_hours * v_rate, 2);
  v_plan_cost := round(v_plan_man_hours * v_labor_cost, 2);
  v_has_fact := fin.work_has_fact(p_work_id);

  return jsonb_build_object(
    'work_id', v_w.id,
    'id', v_w.id,
    'task_id', v_w.task_id,
    'catalog_id', v_w.catalog_id,
    'title', v_w.title,
    'labor_hours', v_w.labor_hours,
    'crew_size', v_w.crew_size,
    'norm_hours', v_w.norm_hours,
    'catalog_norm_hours', v_catalog_norm,
    'norm_raised', v_w.norm_raised,
    'position', v_w.position,
    'status', v_w.status::text,
    'done_at', v_w.done_at,
    'has_fact', v_has_fact,
    'team', v_team,
    'team_ids', to_jsonb(v_team_ids),
    'team_size', v_team_size,
    'plan_man_hours', v_plan_man_hours,
    'flag_understaffed', v_flag_understaffed,
    'can_raise_norm', v_can_raise_norm,
    'raise_norm_to', v_raise_norm_to,
    'effective_work_rate', v_rate,
    'labor_cost', v_labor_cost,
    'plan_revenue', v_plan_revenue,
    'plan_cost', v_plan_cost,
    'revision', v_w.revision,
    'terms', v_terms
  );
end
$$;

-- Самая длинная цепочка нормочасов по исполнителям задания
create function fin.chain_hours(
  p_task_id uuid,
  p_work_ids uuid[] default null
) returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_per_person jsonb := '[]'::jsonb;
  v_top record;
  v_fallback numeric(10,3) := 0;
begin
  with by_person as (
    select
      c.profile_id,
      coalesce(p.full_name, 'Сотрудник') as full_name,
      round(sum(w.norm_hours), 3) as hours
    from fin.task_works w
    join fin.task_work_crew c on c.work_id = w.id
    join public.profiles p on p.id = c.profile_id
    where w.task_id = p_task_id
      and (p_work_ids is null or w.id = any(p_work_ids))
    group by c.profile_id, p.full_name
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'profile_id', bp.profile_id,
    'full_name', bp.full_name,
    'hours', bp.hours
  ) order by bp.hours desc, bp.full_name asc, bp.profile_id asc), '[]'::jsonb)
    into v_per_person
  from by_person bp;

  if jsonb_array_length(v_per_person) > 0 then
    select
      (elem->>'profile_id')::uuid as profile_id,
      elem->>'full_name' as full_name,
      (elem->>'hours')::numeric(10,3) as hours
    into v_top
    from jsonb_array_elements(v_per_person) elem
    limit 1;

    return jsonb_build_object(
      'hours', v_top.hours,
      'person_id', v_top.profile_id,
      'person_name', v_top.full_name,
      'people_count', jsonb_array_length(v_per_person),
      'per_person', v_per_person
    );
  end if;

  select round(coalesce(sum(w.norm_hours), 0), 3)
    into v_fallback
  from fin.task_works w
  where w.task_id = p_task_id
    and (p_work_ids is null or w.id = any(p_work_ids));

  return jsonb_build_object(
    'hours', coalesce(v_fallback, 0),
    'person_id', null,
    'person_name', null,
    'people_count', 0,
    'per_person', '[]'::jsonb
  );
end
$$;

create function fin.chain_hours_value(
  p_task_id uuid,
  p_work_ids uuid[] default null
) returns numeric
language sql
stable
set search_path = ''
as $$
  select coalesce((fin.chain_hours(p_task_id, p_work_ids)->>'hours')::numeric, 0)
$$;

-- Синхронизация команд работ при изменении состава участников задания
create function fin.sync_task_work_crew_on_participants_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_participants uuid[] := fin.task_participants(new.id);
  v_bad_work uuid;
  v_work record;
begin
  select w.id into v_bad_work
  from fin.task_works w
  join fin.task_work_crew c on c.work_id = w.id
  where w.task_id = new.id
    and not (c.profile_id = any(v_participants))
    and fin.work_has_fact(w.id)
  limit 1;

  if v_bad_work is not null then
    perform fin.raise_error(
      'work_has_fact',
      'Нельзя убрать исполнителя из задания: по нему уже принят факт работы.',
      'engineer_ids',
      '42501'
    );
  end if;

  for v_work in
    select distinct w.id, w.labor_hours, w.crew_size, w.norm_raised
    from fin.task_works w
    join fin.task_work_crew c on c.work_id = w.id
    where w.task_id = new.id
      and not (c.profile_id = any(v_participants))
  loop
    delete from fin.task_work_crew c
    where c.work_id = v_work.id
      and not (c.profile_id = any(v_participants));

    if v_work.norm_raised then
      update fin.task_works
         set norm_raised = false,
             norm_hours = round(v_work.labor_hours / v_work.crew_size, 3),
             updated_at = now(),
             revision = revision + 1
       where id = v_work.id;
    else
      update fin.task_works
         set updated_at = now(),
             revision = revision + 1
       where id = v_work.id;
    end if;
  end loop;

  return new;
end
$$;

create trigger fin_sync_task_work_crew
  after update of engineer_ids, lead_engineer on public.service_orders
  for each row
  execute function fin.sync_task_work_crew_on_participants_change();

-- 3. Разделение многоточечных заданий и перенос данных из service_order_items ------------------
do $migrate_stage4$
declare
  v_order public.service_orders;
  v_primary_client uuid;
  v_client record;
  v_new_id uuid;
  v_client_job_ids uuid[];
  v_migrated_work record;
begin
  -- 3.1 Разделение многоточечных заданий (например №3 и №7), у которых заявки относятся к >= 2 разных client_id
  if to_regclass('public.service_order_jobs') is not null then
    for v_order in
      select o.*
      from public.service_orders o
      where (
        select count(distinct j.client_id)
        from (
          select oj.job_id from public.service_order_jobs oj where oj.order_id = o.id
          union
          select o.job_id where o.job_id is not null
        ) links
        join public.jobs j on j.id = links.job_id
        where j.client_id is not null
      ) >= 2
      order by o.number, o.id
    loop
      select j.client_id into v_primary_client
      from (
        select o2.job_id, 0 as prio from public.service_orders o2 where o2.id = v_order.id and o2.job_id is not null
        union all
        select oj.job_id, 1 as prio from public.service_order_jobs oj where oj.order_id = v_order.id
      ) links
      join public.jobs j on j.id = links.job_id
      where j.client_id is not null
      order by links.prio, j.created_at, j.id
      limit 1;

      for v_client in
        select
          j.client_id,
          coalesce(nullif(btrim(c.name), ''), 'Точка') as client_name,
          array_agg(j.id order by j.created_at, j.id) as job_ids,
          min(j.created_at) as first_created
        from (
          select oj.job_id from public.service_order_jobs oj where oj.order_id = v_order.id
          union
          select v_order.job_id where v_order.job_id is not null
        ) links
        join public.jobs j on j.id = links.job_id
        left join public.clients c on c.id = j.client_id
        where j.client_id is not null and j.client_id is distinct from v_primary_client
        group by j.client_id, c.name
        order by first_created, j.client_id
      loop
        v_client_job_ids := v_client.job_ids;
        insert into public.service_orders(
          title, status, work_mode, date_from, date_to,
          lead_engineer, engineer_ids, owner_id, curator_id,
          instructions, result_note, created_by, job_id, seed_request_id,
          legacy_snapshot
        )
        values (
          left(v_order.title || ' · ' || v_client.client_name, 200),
          v_order.status,
          v_order.work_mode,
          v_order.date_from,
          v_order.date_to,
          v_order.lead_engineer,
          v_order.engineer_ids,
          v_order.owner_id,
          v_order.curator_id,
          v_order.instructions,
          v_order.result_note,
          v_order.created_by,
          v_client_job_ids[1],
          null,
          coalesce(v_order.legacy_snapshot, '{}'::jsonb) || jsonb_build_object('split_from_order_id', v_order.id, 'split_client_id', v_client.client_id)
        )
        returning id into v_new_id;

        insert into public.service_order_jobs(order_id, job_id, snapshot)
        select v_new_id, j.id, to_jsonb(j) || jsonb_build_object('client_name', c.name)
        from public.jobs j
        left join public.clients c on c.id = j.client_id
        where j.id = any(v_client_job_ids)
        on conflict (order_id, job_id) do nothing;

        if to_regclass('public.service_order_items') is not null then
          -- Очищаем перекрёстные parent_work_id перед переносом строк в новое одноточечное задание
          if exists (
            select 1 from information_schema.columns
            where table_schema = 'public' and table_name = 'service_order_items' and column_name = 'parent_work_id'
          ) then
            execute $clr_pw$
              update public.service_order_items i
                 set parent_work_id = null
               where i.order_id = $1
                 and i.parent_work_id is not null
                 and exists (
                   select 1 from public.service_order_items p
                   where p.id = i.parent_work_id
                     and (i.job_id = any($2)) is distinct from (p.job_id = any($2))
                 )
            $clr_pw$ using v_order.id, v_client_job_ids;
          end if;

          update public.service_order_items
             set order_id = v_new_id
           where order_id = v_order.id
             and job_id = any(v_client_job_ids);
        end if;

        delete from public.service_order_jobs
         where order_id = v_order.id
           and job_id = any(v_client_job_ids);

        if to_regclass('public.trip_service_orders') is not null then
          insert into public.trip_service_orders(trip_id, order_id, ordinal, link_source, created_by)
          select tso.trip_id, v_new_id, tso.ordinal + 1000, tso.link_source, tso.created_by
          from public.trip_service_orders tso
          where tso.order_id = v_order.id
          on conflict (trip_id, order_id) do nothing;
        end if;

        if to_regclass('public.trip_stays') is not null then
          update public.trip_stays
             set service_order_id = v_new_id
           where service_order_id = v_order.id
             and job_id = any(v_client_job_ids);
        end if;

        insert into fin.payment_terms(scope_kind, scope_id, warranty, payer_profile_id, special_rate, reason)
        select 'task'::fin.terms_scope_kind, v_new_id, pt.warranty, pt.payer_profile_id, pt.special_rate,
               coalesce(nullif(btrim(pt.reason), ''), 'Скопировано при разделении многоточечного задания')
        from fin.payment_terms pt
        where pt.scope_kind = 'task'::fin.terms_scope_kind and pt.scope_id = v_order.id
        on conflict (scope_kind, scope_id) do nothing;

        insert into fin.review_flags(entity_kind, entity_id, reason, legacy_snapshot)
        values (
          'task'::fin.review_entity_kind,
          v_new_id,
          'Многоточечное задание разделено по точкам при миграции этапа 4',
          jsonb_build_object('source_order_id', v_order.id, 'client_id', v_client.client_id)
        );
      end loop;

      insert into fin.review_flags(entity_kind, entity_id, reason, legacy_snapshot)
      values (
        'task'::fin.review_entity_kind,
        v_order.id,
        'Многоточечное задание разделено по точкам при миграции этапа 4',
        jsonb_build_object('primary_client_id', v_primary_client)
      );
    end loop;
  end if;

  -- 3.2 Перенос работ из public.service_order_items (сохраняем i.id, чтобы не потерять условия этапа 3)
  if to_regclass('public.service_order_items') is not null then
    insert into fin.task_works(
      id, task_id, catalog_id, title, labor_hours, crew_size, norm_hours, norm_raised,
      position, status, done_at, done_by, created_at, updated_at
    )
    select
      i.id,
      i.order_id,
      case when i.work_catalog_id is not null and exists(select 1 from fin.work_catalog wc where wc.id = i.work_catalog_id)
        then i.work_catalog_id else null end,
      left(coalesce(nullif(btrim(i.title), ''), wc.name, 'Работа'), 300),
      greatest(
        0.001,
        round(
          coalesce(
            nullif((to_jsonb(i)->>'planned_labor_hours')::numeric, 0),
            case
              when lower(btrim(coalesce(i.unit, ''))) in ('ч','н-ч','н/ч','час','часа','часов','год','година','години','годин','h','hr','hour','hours')
                then coalesce(nullif(greatest(0, i.planned_qty - coalesce(i.transferred_qty, 0)), 0), nullif(i.planned_qty, 0))
              when wc.id is not null and wc.norm_hours > 0
                then wc.norm_hours * greatest(1, coalesce(i.planned_qty, 1))
              else null
            end,
            1
          ) * coalesce(wc.crew_size, 1),
          3
        )
      ),
      coalesce(wc.crew_size, 1),
      greatest(
        0.001,
        round(
          coalesce(
            nullif((to_jsonb(i)->>'planned_labor_hours')::numeric, 0),
            case
              when lower(btrim(coalesce(i.unit, ''))) in ('ч','н-ч','н/ч','час','часа','часов','год','година','години','годин','h','hr','hour','hours')
                then coalesce(nullif(greatest(0, i.planned_qty - coalesce(i.transferred_qty, 0)), 0), nullif(i.planned_qty, 0))
              when wc.id is not null and wc.norm_hours > 0
                then wc.norm_hours * greatest(1, coalesce(i.planned_qty, 1))
              else null
            end,
            1
          ),
          3
        )
      ),
      false,
      (row_number() over (partition by i.order_id order by coalesce(nullif(to_jsonb(i)->>'created_at', '')::timestamptz, o.created_at), i.id) - 1)::integer,
      case
        when o.status = 'completed'
          or (coalesce(i.done_qty, 0) > 0 and coalesce(i.done_qty, 0) + coalesce(i.transferred_qty, 0) >= i.planned_qty)
          then 'done'::fin.work_status
        else 'planned'::fin.work_status
      end,
      case
        when o.status = 'completed'
          or (coalesce(i.done_qty, 0) > 0 and coalesce(i.done_qty, 0) + coalesce(i.transferred_qty, 0) >= i.planned_qty)
          then o.updated_at
        else null
      end,
      null,
      coalesce(nullif(to_jsonb(i)->>'created_at', '')::timestamptz, o.created_at),
      o.updated_at
    from public.service_order_items i
    join public.service_orders o on o.id = i.order_id
    left join fin.work_catalog wc on wc.id = i.work_catalog_id
    where coalesce(to_jsonb(i)->>'kind', 'work') <> 'material'
      and nullif(to_jsonb(i)->>'request_finance_void_event_id', '') is null
      and nullif(to_jsonb(i)->'legacy_snapshot'->>'request_finance_voided_at', '') is null
    on conflict (id) do nothing;

    -- Старый признак billable = false переносится в fin.payment_terms (если условие для работы ещё не создано)
    insert into fin.payment_terms(scope_kind, scope_id, warranty, payer_profile_id, special_rate, reason)
    select
      'work'::fin.terms_scope_kind,
      tw.id,
      true,
      null,
      null,
      coalesce(nullif(btrim(to_jsonb(i)->>'billable_reason'), ''), 'Перенесено из сметы задания')
    from public.service_order_items i
    join fin.task_works tw on tw.id = i.id
    where coalesce((to_jsonb(i)->>'billable')::boolean, true) = false
    on conflict (scope_kind, scope_id) do nothing;

    -- Команда каждой перенесённой работы — все участники задания
    insert into fin.task_work_crew(work_id, profile_id)
    select tw.id, u.profile_id
    from fin.task_works tw
    cross join lateral unnest(fin.task_participants(tw.task_id)) as u(profile_id)
    where exists (select 1 from public.profiles p where p.id = u.profile_id)
    on conflict (work_id, profile_id) do nothing;

    -- Для заданий, где были только материалы без единой работы, создаём черновую работу
    for v_order in
      select distinct o.*
      from public.service_order_items i
      join public.service_orders o on o.id = i.order_id
      where to_jsonb(i)->>'kind' = 'material'
        and nullif(to_jsonb(i)->>'request_finance_void_event_id', '') is null
        and nullif(to_jsonb(i)->'legacy_snapshot'->>'request_finance_voided_at', '') is null
        and not exists (select 1 from fin.task_works tw where tw.task_id = o.id)
      order by o.number, o.id
    loop
      insert into fin.task_works(
        task_id, catalog_id, title, labor_hours, crew_size, norm_hours, position, status, done_at
      )
      values (
        v_order.id, null, 'Работы по заданию', 1.000, 1, 1.000, 0,
        case when v_order.status = 'completed' then 'done'::fin.work_status else 'planned'::fin.work_status end,
        case when v_order.status = 'completed' then v_order.updated_at else null end
      )
      returning id into v_migrated_work;

      insert into fin.task_work_crew(work_id, profile_id)
      select v_migrated_work.id, u.profile_id
      from unnest(fin.task_participants(v_order.id)) as u(profile_id)
      where exists (select 1 from public.profiles p where p.id = u.profile_id)
      on conflict (work_id, profile_id) do nothing;

      insert into fin.review_flags(entity_kind, entity_id, reason, legacy_snapshot)
      values (
        'task'::fin.review_entity_kind,
        v_order.id,
        'Материалы перенесены без работ: создана черновая работа для проверки',
        null::jsonb
      );
    end loop;

    -- Перенос материалов с привязкой к работе (или к первой работе задания с флагом проверки)
    insert into fin.task_materials(
      id, task_id, work_id, stock_id, title, unit, qty_plan, sale_price, unit_cost, created_at, updated_at
    )
    select
      i.id,
      i.order_id,
      coalesce(
        (
          select tw.id from fin.task_works tw
          where tw.task_id = i.order_id
            and tw.id = nullif(to_jsonb(i)->>'parent_work_id', '')::uuid
          limit 1
        ),
        (
          select tw.id from fin.task_works tw
          where tw.task_id = i.order_id
          order by tw.position, tw.id
          limit 1
        )
      ),
      case when sc.id is not null then sc.id else null end,
      left(coalesce(nullif(btrim(i.title), ''), sc.name, 'Материал'), 300),
      left(coalesce(nullif(btrim(i.unit), ''), sc.unit, 'шт'), 40),
      greatest(0.001, round(coalesce(nullif(i.planned_qty, 0), 1), 3)),
      greatest(0, round(coalesce(nullif(to_jsonb(i)->>'unit_price_snapshot', '')::numeric, sc.price, 0), 2)),
      greatest(0, round(coalesce(nullif(to_jsonb(i)->>'unit_cost_snapshot', '')::numeric, sc.cost, 0), 2)),
      coalesce(nullif(to_jsonb(i)->>'created_at', '')::timestamptz, now()),
      now()
    from public.service_order_items i
    left join public.stock_catalog sc on sc.id = nullif(to_jsonb(i)->>'stock_catalog_id', '')::uuid
    where to_jsonb(i)->>'kind' = 'material'
      and nullif(to_jsonb(i)->>'request_finance_void_event_id', '') is null
      and nullif(to_jsonb(i)->'legacy_snapshot'->>'request_finance_voided_at', '') is null
      and exists (select 1 from fin.task_works tw where tw.task_id = i.order_id)
    on conflict (id) do nothing;

    -- Флаг проверки для материалов, перенесённых без явной привязки к работе
    insert into fin.review_flags(entity_kind, entity_id, reason, legacy_snapshot)
    select distinct
      'task'::fin.review_entity_kind,
      i.order_id,
      'Материал перенесён без привязки к работе и прикреплён к первой работе — проверьте привязку',
      null::jsonb
    from public.service_order_items i
    where to_jsonb(i)->>'kind' = 'material'
      and nullif(to_jsonb(i)->>'request_finance_void_event_id', '') is null
      and nullif(to_jsonb(i)->'legacy_snapshot'->>'request_finance_voided_at', '') is null
      and not exists (
        select 1 from fin.task_works tw
        where tw.task_id = i.order_id
          and tw.id = nullif(to_jsonb(i)->>'parent_work_id', '')::uuid
      )
      and exists (select 1 from fin.task_works tw where tw.task_id = i.order_id)
      and not exists (
        select 1 from fin.review_flags rf
        where rf.entity_kind = 'task'::fin.review_entity_kind
          and rf.entity_id = i.order_id
          and rf.resolved_at is null
          and rf.reason = 'Материал перенесён без привязки к работе и прикреплён к первой работе — проверьте привязку'
      );
  end if;
end
$migrate_stage4$;

-- 4. Публичные RPC этапа 4 -----------------------------------------------------------------------
create function public.fin_task_view(p_task_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin', 'engineer']);
  v_role text := fin.actor_role();
  v_hide_money boolean := (v_role = 'engineer');
  v_task public.service_orders;
  v_currency text;
  v_editable boolean;
  v_terms jsonb;
  v_chain jsonb;
  v_works jsonb := '[]'::jsonb;
  v_work record;
  v_plan jsonb;
  v_mats jsonb;
  v_mat record;
  v_eff_unit_sale numeric(14,2);
  v_mat_sale numeric(14,2);
  v_mat_cost numeric(14,2);
  v_mat_sale_total numeric(14,2) := 0;
  v_mat_cost_total numeric(14,2) := 0;
  v_mat_count integer := 0;
  v_works_count integer := 0;
  v_done_count integer := 0;
  v_understaffed_count integer := 0;
  v_plan_man_hours numeric(10,3) := 0;
  v_plan_work_rev numeric(14,2) := 0;
  v_plan_work_cost numeric(14,2) := 0;
  v_participants jsonb;
  v_flags jsonb;
  v_has_active_trips boolean := false;
  v_has_any_trips boolean := false;
  v_stage text;
  v_stage_label text;
  v_next_title text;
  v_next_hint text;
  v_compact_text text;
  v_action jsonb := null;
  v_secondary jsonb := null;
  v_w_warranty boolean;
  v_w_mat_cost boolean;
  v_mat_total_for_work numeric;
begin
  if p_task_id is null then
    perform fin.raise_error('invalid_task', 'Не указано задание.', 'task_id', '22023');
  end if;
  select * into v_task from public.service_orders where id = p_task_id;
  if not found then
    perform fin.raise_error('not_found', 'Задание не найдено.', 'task_id', 'P0002');
  end if;
  if coalesce(dlight_private.order_access(p_task_id), false) is not true then
    perform fin.raise_error('forbidden', 'У вас нет доступа к этому заданию.', null, '42501');
  end if;

  select coalesce(nullif(btrim(s.currency), ''), 'грн') into v_currency
  from public.settings s where s.id = true;
  v_currency := coalesce(v_currency, 'грн');

  v_editable := (v_role = 'admin') and not fin.task_is_closed(p_task_id);
  v_terms := fin.resolve_terms('task'::fin.terms_scope_kind, p_task_id);
  if v_hide_money then
    v_terms := v_terms || jsonb_build_object(
      'special_rate', null,
      'effective_work_rate', null,
      'km_rate', null,
      'day_rate', null,
      'night_rate', null,
      'local', (v_terms->'local') || jsonb_build_object('special_rate', null),
      'inherited', (v_terms->'inherited') || jsonb_build_object('special_rate', null)
    );
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', u.profile_id,
    'full_name', coalesce(p.full_name, 'Сотрудник'),
    'is_lead', u.profile_id = v_task.lead_engineer
  ) order by u.ord), '[]'::jsonb)
    into v_participants
  from unnest(fin.task_participants(p_task_id)) with ordinality as u(profile_id, ord)
  join public.profiles p on p.id = u.profile_id;

  for v_work in
    select w.*
    from fin.task_works w
    where w.task_id = p_task_id
    order by w.position, w.created_at, w.id
  loop
    v_works_count := v_works_count + 1;
    if v_work.status = 'done'::fin.work_status then
      v_done_count := v_done_count + 1;
    end if;

    v_plan := fin.work_plan(v_work.id);
    if coalesce((v_plan->>'flag_understaffed')::boolean, false) then
      v_understaffed_count := v_understaffed_count + 1;
    end if;

    v_plan_man_hours := v_plan_man_hours + coalesce((v_plan->>'plan_man_hours')::numeric, 0);
    v_plan_work_rev := v_plan_work_rev + coalesce((v_plan->>'plan_revenue')::numeric, 0);
    v_plan_work_cost := v_plan_work_cost + coalesce((v_plan->>'plan_cost')::numeric, 0);

    v_w_warranty := coalesce((v_plan->'terms'->>'warranty')::boolean, false);
    v_w_mat_cost := coalesce((v_plan->'terms'->>'materials_at_cost')::boolean, false);

    v_mats := '[]'::jsonb;
    for v_mat in
      select m.*
      from fin.task_materials m
      where m.work_id = v_work.id
      order by m.created_at, m.id
    loop
      v_mat_count := v_mat_count + 1;
      v_eff_unit_sale := fin.material_unit_sale(v_mat.sale_price, v_mat.unit_cost, v_w_warranty, v_w_mat_cost);
      v_mat_sale := round(v_mat.qty_plan * v_eff_unit_sale, 2);
      v_mat_cost := round(v_mat.qty_plan * v_mat.unit_cost, 2);
      v_mat_sale_total := v_mat_sale_total + v_mat_sale;
      v_mat_cost_total := v_mat_cost_total + v_mat_cost;

      v_mats := v_mats || jsonb_build_array(jsonb_build_object(
        'id', v_mat.id,
        'task_id', v_mat.task_id,
        'work_id', v_mat.work_id,
        'stock_id', v_mat.stock_id,
        'title', v_mat.title,
        'unit', v_mat.unit,
        'qty_plan', v_mat.qty_plan,
        'sale_price', case when v_hide_money then null else v_mat.sale_price end,
        'effective_unit_sale', case when v_hide_money then null else v_eff_unit_sale end,
        'unit_cost', case when v_hide_money then null else v_mat.unit_cost end,
        'plan_sale', case when v_hide_money then null else v_mat_sale end,
        'plan_cost', case when v_hide_money then null else v_mat_cost end,
        'revision', v_mat.revision
      ));
    end loop;

    if v_hide_money then
      v_plan := v_plan || jsonb_build_object(
        'effective_work_rate', null,
        'labor_cost', null,
        'plan_revenue', null,
        'plan_cost', null,
        'terms', (v_plan->'terms') || jsonb_build_object(
          'special_rate', null,
          'effective_work_rate', null,
          'km_rate', null,
          'day_rate', null,
          'night_rate', null,
          'local', ((v_plan->'terms')->'local') || jsonb_build_object('special_rate', null),
          'inherited', ((v_plan->'terms')->'inherited') || jsonb_build_object('special_rate', null)
        )
      );
    end if;

    v_works := v_works || jsonb_build_array(v_plan || jsonb_build_object('materials', v_mats));
  end loop;

  v_chain := fin.chain_hours(p_task_id);

  select
    coalesce(bool_or(t.deleted_at is null and t.status <> 'cancelled'), false),
    coalesce(bool_or(t.deleted_at is null and t.status not in ('done', 'cancelled')), false)
  into v_has_any_trips, v_has_active_trips
  from public.trip_service_orders l
  join public.trips t on t.id = l.trip_id
  where l.order_id = p_task_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', rf.id,
    'reason', rf.reason,
    'created_at', rf.created_at
  ) order by rf.created_at, rf.id), '[]'::jsonb)
    into v_flags
  from fin.review_flags rf
  where rf.entity_kind = 'task'::fin.review_entity_kind
    and rf.entity_id = p_task_id
    and rf.resolved_at is null;

  if v_task.status = 'cancelled' then
    v_stage := 'cancelled';
    v_stage_label := 'Отменено';
    v_next_title := 'Проверьте сохранённые результаты';
    v_next_hint := 'Принятые данные сохранены и доступны для просмотра.';
    v_compact_text := 'Задание отменено';
  elsif v_task.status = 'completed' or fin.task_is_closed(p_task_id) then
    v_stage := 'closed';
    v_stage_label := 'Закрыто';
    v_next_title := 'Посмотрите принятый результат';
    v_next_hint := 'Смета и сохранённые показатели доступны на вкладках задания.';
    v_compact_text := 'Задание закрыто';
    v_action := jsonb_build_object('label', 'Открыть план/факт', 'target_tab', 'plan-fact');
  elsif v_task.status = 'paused' then
    v_stage := 'estimate';
    v_stage_label := 'Приостановлено';
    v_next_title := 'Проверьте сохранённые результаты';
    v_next_hint := 'Работы приостановлены. Смета открыта для проверки.';
    v_compact_text := 'Работы приостановлены';
    v_action := jsonb_build_object('label', 'Открыть смету', 'target_tab', 'scope');
  elsif v_works_count = 0 then
    v_stage := 'estimate';
    v_stage_label := 'Смета';
    v_next_title := 'Заполните смету задания';
    v_next_hint := 'Добавьте работы из каталога или вручную и назначьте исполнителей.';
    v_compact_text := 'В смете пока нет работ';
    v_action := jsonb_build_object('label', 'Открыть смету', 'target_tab', 'scope');
  elsif v_understaffed_count > 0 then
    v_stage := 'estimate';
    v_stage_label := 'Смета';
    v_next_title := 'Проверьте смету задания';
    v_next_hint := 'Есть работы с неполной командой: назначьте исполнителей или увеличьте норму.';
    v_compact_text := 'Недостаточно исполнителей · ' || v_understaffed_count;
    v_action := jsonb_build_object('label', 'Открыть смету', 'target_tab', 'scope');
  elsif v_task.work_mode = 'depot' then
    v_stage := 'in_progress';
    v_stage_label := 'В депо';
    v_next_title := 'Выполнение в депо';
    v_next_hint := 'Смета готова. Выезд для этого задания не требуется.';
    v_compact_text := 'В смете · ' || v_works_count || ' работ · в депо';
    v_action := jsonb_build_object('label', 'Открыть смету', 'target_tab', 'scope');
  elsif not v_has_any_trips then
    v_stage := 'estimate';
    v_stage_label := 'Смета';
    v_next_title := 'Запланируйте выезд по заданию';
    v_next_hint := 'Смета готова (' || v_works_count || ' работ). Перейдите во вкладку «Выезды», чтобы включить задание в поездку.';
    v_compact_text := 'В смете · ' || v_works_count || ' работ';
    v_action := jsonb_build_object('label', 'Открыть выезды', 'target_tab', 'travel');
    v_secondary := jsonb_build_object('label', 'Открыть смету', 'target_tab', 'scope');
  else
    v_stage := 'in_progress';
    v_stage_label := 'В работе';
    v_next_title := 'Проверьте смету и ход выезда';
    v_next_hint := 'Смета и привязанные выезды доступны во вкладках задания.';
    v_compact_text := 'В смете · ' || v_works_count || ' работ';
    v_action := jsonb_build_object('label', 'Открыть смету', 'target_tab', 'scope');
  end if;

  v_mat_total_for_work := v_mat_sale_total;

  return jsonb_build_object(
    'task', jsonb_build_object(
      'id', v_task.id,
      'number', v_task.number,
      'title', v_task.title,
      'status', v_task.status,
      'work_mode', v_task.work_mode,
      'date_from', v_task.date_from,
      'date_to', v_task.date_to,
      'job_id', v_task.job_id,
      'revision', v_task.revision,
      'participants', v_participants
    ),
    'currency', v_currency,
    'hide_money', v_hide_money,
    'editable', v_editable,
    'terms', v_terms,
    'works', v_works,
    'chain', v_chain,
    'totals', jsonb_build_object(
      'works_count', v_works_count,
      'done_works_count', v_done_count,
      'understaffed_count', v_understaffed_count,
      'duration_hours', coalesce((v_chain->>'hours')::numeric, 0),
      'plan_man_hours', round(v_plan_man_hours, 3),
      'plan_work_revenue', case when v_hide_money then null else round(v_plan_work_rev, 2) end,
      'plan_work_cost', case when v_hide_money then null else round(v_plan_work_cost, 2) end,
      'materials_count', v_mat_count,
      'materials_plan_sale', case when v_hide_money then null else round(v_mat_sale_total, 2) end,
      'materials_plan_cost', case when v_hide_money then null else round(v_mat_cost_total, 2) end,
      'plan_revenue_total', case when v_hide_money then null else round(v_plan_work_rev + v_mat_total_for_work, 2) end,
      'plan_cost_total', case when v_hide_money then null else round(v_plan_work_cost + v_mat_cost_total, 2) end
    ),
    'stage', v_stage,
    'next_step', jsonb_build_object(
      'stage', v_stage,
      'stage_label', v_stage_label,
      'title', v_next_title,
      'hint', v_next_hint,
      'compact_text', v_compact_text,
      'action', v_action,
      'secondary', v_secondary,
      'progress', jsonb_build_object(
        'works_count', v_works_count,
        'done_works_count', v_done_count,
        'understaffed_count', v_understaffed_count
      )
    ),
    'review_flags', v_flags
  );
end
$$;

-- Пакетная сводка без денежных сумм для списков, карты, календаря и оборудования
create function public.fin_task_summaries(p_task_ids uuid[] default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin', 'engineer']);
  v_items jsonb := '{}'::jsonb;
begin
  with scoped as (
    select o.id
    from public.service_orders o
    where (p_task_ids is null or o.id = any(p_task_ids))
      and coalesce(dlight_private.order_access(o.id), false)
  ),
  work_rows as (
    select
      w.id,
      w.task_id,
      w.catalog_id,
      w.title,
      w.labor_hours,
      w.crew_size,
      w.norm_hours,
      w.norm_raised,
      w.position,
      w.status::text as status,
      coalesce(wc.is_service, false) as is_service,
      coalesce((fin.resolve_terms('work'::fin.terms_scope_kind, w.id)->>'warranty')::boolean, false) as warranty,
      (select count(*)::integer from fin.task_work_crew c where c.work_id = w.id) as team_size
    from fin.task_works w
    join scoped s on s.id = w.task_id
    left join fin.work_catalog wc on wc.id = w.catalog_id
  ),
  work_enriched as (
    select
      wr.*,
      round(
        case
          when not wr.norm_raised and wr.team_size < wr.crew_size
            then greatest(wr.labor_hours, wr.norm_hours * wr.team_size)
          else wr.norm_hours * wr.team_size
        end,
        3
      ) as plan_man_hours,
      ((wr.team_size < wr.crew_size) and not wr.norm_raised) as understaffed
    from work_rows wr
  ),
  mat_rows as (
    select
      m.id,
      m.task_id,
      m.work_id,
      m.stock_id,
      m.title,
      m.unit,
      m.qty_plan
    from fin.task_materials m
    join scoped s on s.id = m.task_id
  ),
  per_task as (
    select
      s.id as task_id,
      fin.chain_hours(s.id) as chain,
      coalesce(
        (
          select jsonb_agg(jsonb_build_object(
            'id', we.id,
            'catalog_id', we.catalog_id,
            'title', we.title,
            'labor_hours', we.labor_hours,
            'crew_size', we.crew_size,
            'norm_hours', we.norm_hours,
            'norm_raised', we.norm_raised,
            'team_size', we.team_size,
            'plan_man_hours', we.plan_man_hours,
            'status', we.status,
            'warranty', we.warranty,
            'is_service', we.is_service,
            'understaffed', we.understaffed
          ) order by we.position, we.id)
          from work_enriched we where we.task_id = s.id
        ),
        '[]'::jsonb
      ) as works,
      coalesce(
        (
          select jsonb_agg(jsonb_build_object(
            'id', mr.id,
            'work_id', mr.work_id,
            'stock_id', mr.stock_id,
            'title', mr.title,
            'unit', mr.unit,
            'qty_plan', mr.qty_plan
          ) order by mr.work_id, mr.id)
          from mat_rows mr where mr.task_id = s.id
        ),
        '[]'::jsonb
      ) as materials,
      coalesce((select count(*)::integer from work_enriched we where we.task_id = s.id), 0) as works_count,
      coalesce((select count(*)::integer from work_enriched we where we.task_id = s.id and we.status = 'done'), 0) as done_works_count,
      coalesce((select count(*)::integer from work_enriched we where we.task_id = s.id and we.understaffed), 0) as understaffed_count,
      coalesce((select round(sum(we.plan_man_hours), 3) from work_enriched we where we.task_id = s.id), 0) as plan_man_hours,
      coalesce((select bool_or(we.warranty) from work_enriched we where we.task_id = s.id), false) as has_warranty,
      coalesce((select bool_or(we.is_service) from work_enriched we where we.task_id = s.id), false) as has_service,
      coalesce((select count(*)::integer from mat_rows mr where mr.task_id = s.id), 0) as materials_count
    from scoped s
  )
  select coalesce(jsonb_object_agg(pt.task_id::text, jsonb_build_object(
    'task_id', pt.task_id,
    'chain_hours', coalesce((pt.chain->>'hours')::numeric, 0),
    'chain_person_name', pt.chain->>'person_name',
    'works_count', pt.works_count,
    'done_works_count', pt.done_works_count,
    'understaffed_count', pt.understaffed_count,
    'materials_count', pt.materials_count,
    'plan_man_hours', pt.plan_man_hours,
    'has_warranty', pt.has_warranty,
    'has_service', pt.has_service,
    'works', pt.works,
    'materials', pt.materials
  )), '{}'::jsonb)
    into v_items
  from per_task pt;

  return jsonb_build_object('items', v_items);
end
$$;

create function public.fin_work_save(
  p_operation_id text,
  p_task_id uuid,
  p_work_id uuid,
  p_revision integer,
  p_data jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('task_id', p_task_id, 'work_id', p_work_id, 'revision', p_revision, 'data', coalesce(p_data, '{}'::jsonb));
  v_replay jsonb;
  v_task public.service_orders;
  v_existing fin.task_works;
  v_cat_id uuid;
  v_wc fin.work_catalog;
  v_title text;
  v_labor numeric;
  v_crew_size integer;
  v_norm numeric;
  v_norm_raised boolean;
  v_pos integer;
  v_reset_norm boolean := coalesce((p_data->>'reset_norm')::boolean, false);
  v_participants uuid[];
  v_profile_ids uuid[];
  v_row fin.task_works;
  v_result jsonb;
begin
  v_replay := fin.op_replay(p_operation_id, 'fin_work_save', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;

  if jsonb_typeof(coalesce(p_data, '{}'::jsonb)) <> 'object' then
    perform fin.raise_error('invalid_payload', 'Некорректные данные работы.', null, '22023');
  end if;

  if p_work_id is not null then
    select * into v_existing from fin.task_works where id = p_work_id for update;
    if not found then
      perform fin.raise_error('not_found', 'Работа в смете не найдена.', 'work_id', 'P0002');
    end if;
    if p_task_id is not null and p_task_id is distinct from v_existing.task_id then
      perform fin.raise_error('invalid_task', 'Работа относится к другому заданию.', 'task_id', '22023');
    end if;
    select * into v_task from public.service_orders where id = v_existing.task_id for update;
  else
    if p_task_id is null then
      perform fin.raise_error('invalid_task', 'Не указано задание.', 'task_id', '22023');
    end if;
    select * into v_task from public.service_orders where id = p_task_id for update;
    if not found then
      perform fin.raise_error('not_found', 'Задание не найдено.', 'task_id', 'P0002');
    end if;
  end if;

  if fin.task_is_closed(v_task.id) then
    perform fin.raise_error('readonly_task', 'Закрытое или отменённое задание нельзя изменять.', null, '42501');
  end if;

  if p_work_id is null then
    v_cat_id := nullif(btrim(coalesce(p_data->>'catalog_id', '')), '')::uuid;
    if v_cat_id is not null then
      select * into v_wc from fin.work_catalog where id = v_cat_id and active;
      if not found then
        perform fin.raise_error('invalid_catalog', 'Работа не найдена в активном каталоге.', 'catalog_id', '22023');
      end if;
      v_title := coalesce(nullif(btrim(coalesce(p_data->>'title', '')), ''), v_wc.name);
      v_labor := v_wc.labor_hours;
      v_crew_size := v_wc.crew_size;
    else
      v_title := btrim(coalesce(p_data->>'title', ''));
      if length(v_title) not between 1 and 300 then
        perform fin.raise_error('invalid_title', 'Укажите название работы (1–300 символов).', 'title', '22023');
      end if;

      begin
        v_crew_size := coalesce(nullif(btrim(coalesce(p_data->>'crew_size', '')), '')::integer, 1);
      exception when invalid_text_representation or numeric_value_out_of_range then
        perform fin.raise_error('invalid_crew_size', 'Регламент исполнителей должен быть целым числом от 1 до 100.', 'crew_size', '22023');
      end;
      if v_crew_size < 1 or v_crew_size > 100 then
        perform fin.raise_error('invalid_crew_size', 'Регламент исполнителей должен быть от 1 до 100.', 'crew_size', '22023');
      end if;

      begin
        if nullif(btrim(coalesce(p_data->>'labor_hours', '')), '') is not null then
          v_labor := round((p_data->>'labor_hours')::numeric, 3);
        elsif nullif(btrim(coalesce(p_data->>'norm_hours', '')), '') is not null then
          v_labor := round((p_data->>'norm_hours')::numeric * v_crew_size, 3);
        else
          v_labor := null;
        end if;
      exception when invalid_text_representation then
        perform fin.raise_error('invalid_labor_hours', 'Укажите положительную трудоёмкость в человеко-часах.', 'labor_hours', '22023');
      end;
      if v_labor is null or v_labor <= 0 then
        perform fin.raise_error('invalid_labor_hours', 'Трудоёмкость работы должна быть больше 0.', 'labor_hours', '22023');
      end if;
    end if;

    v_norm := round(v_labor / v_crew_size, 3);
    select coalesce(max(position), -1) + 1 into v_pos from fin.task_works where task_id = v_task.id;

    insert into fin.task_works(
      task_id, catalog_id, title, labor_hours, crew_size, norm_hours, norm_raised, position, updated_by
    )
    values (
      v_task.id, v_cat_id, v_title, v_labor, v_crew_size, v_norm, false, v_pos, v_actor
    )
    returning * into v_row;

    v_participants := fin.task_participants(v_task.id);
    if jsonb_typeof(p_data->'profile_ids') = 'array' then
      begin
        v_profile_ids := array(
          select distinct x::uuid
          from jsonb_array_elements_text(p_data->'profile_ids') x
          where length(btrim(x)) > 0
        );
      exception when invalid_text_representation then
        perform fin.raise_error('invalid_crew_member', 'Некорректный идентификатор исполнителя.', 'profile_ids', '22023');
      end;
      if exists (select 1 from unnest(v_profile_ids) u where not (u = any(v_participants))) then
        perform fin.raise_error('invalid_crew_member', 'Исполнитель должен быть участником задания.', 'profile_ids', '22023');
      end if;
    else
      v_profile_ids := v_participants;
    end if;

    insert into fin.task_work_crew(work_id, profile_id)
    select v_row.id, u
    from unnest(coalesce(v_profile_ids, '{}'::uuid[])) u
    on conflict (work_id, profile_id) do nothing;

    perform fin.log_audit('task_work', v_row.id, 'create', '', null, to_jsonb(v_row));
  else
    perform fin.assert_revision(v_existing.revision, p_revision, 'revision');

    if v_reset_norm then
      v_title := v_existing.title;
      v_cat_id := v_existing.catalog_id;
      v_labor := v_existing.labor_hours;
      v_crew_size := v_existing.crew_size;
      v_norm := round(v_labor / v_crew_size, 3);
      v_norm_raised := false;
    else
      v_cat_id := case
        when p_data ? 'catalog_id' then nullif(btrim(coalesce(p_data->>'catalog_id', '')), '')::uuid
        else v_existing.catalog_id
      end;
      if fin.work_has_fact(v_existing.id) and v_cat_id is distinct from v_existing.catalog_id then
        perform fin.raise_error('work_has_fact', 'Нельзя менять работу из каталога после приёмки факта.', 'catalog_id', '42501');
      end if;

      v_title := case
        when p_data ? 'title' then btrim(coalesce(p_data->>'title', ''))
        else v_existing.title
      end;
      if length(v_title) not between 1 and 300 then
        perform fin.raise_error('invalid_title', 'Укажите название работы (1–300 символов).', 'title', '22023');
      end if;

      begin
        v_crew_size := case
          when p_data ? 'crew_size' then coalesce(nullif(btrim(coalesce(p_data->>'crew_size', '')), '')::integer, 1)
          else v_existing.crew_size
        end;
      exception when invalid_text_representation or numeric_value_out_of_range then
        perform fin.raise_error('invalid_crew_size', 'Регламент исполнителей должен быть целым числом от 1 до 100.', 'crew_size', '22023');
      end;
      if v_crew_size < 1 or v_crew_size > 100 then
        perform fin.raise_error('invalid_crew_size', 'Регламент исполнителей должен быть от 1 до 100.', 'crew_size', '22023');
      end if;

      begin
        if p_data ? 'labor_hours' then
          v_labor := round((p_data->>'labor_hours')::numeric, 3);
        elsif p_data ? 'norm_hours' and v_existing.catalog_id is null then
          v_labor := round((p_data->>'norm_hours')::numeric * v_crew_size, 3);
        else
          v_labor := v_existing.labor_hours;
        end if;
      exception when invalid_text_representation then
        perform fin.raise_error('invalid_labor_hours', 'Укажите положительную трудоёмкость в человеко-часах.', 'labor_hours', '22023');
      end;
      if v_labor is null or v_labor <= 0 then
        perform fin.raise_error('invalid_labor_hours', 'Трудоёмкость работы должна быть больше 0.', 'labor_hours', '22023');
      end if;

      if v_labor is distinct from v_existing.labor_hours or v_crew_size is distinct from v_existing.crew_size then
        v_norm := round(v_labor / v_crew_size, 3);
        v_norm_raised := false;
      else
        v_norm := v_existing.norm_hours;
        v_norm_raised := v_existing.norm_raised;
      end if;
    end if;

    update fin.task_works
       set catalog_id = v_cat_id,
           title = v_title,
           labor_hours = v_labor,
           crew_size = v_crew_size,
           norm_hours = v_norm,
           norm_raised = v_norm_raised,
           updated_at = now(),
           updated_by = v_actor,
           revision = v_existing.revision + 1
     where id = v_existing.id
     returning * into v_row;

    perform fin.log_audit(
      'task_work',
      v_row.id,
      case when v_reset_norm then 'reset_norm' else 'update' end,
      '',
      to_jsonb(v_existing),
      to_jsonb(v_row)
    );
  end if;

  update public.service_orders set revision = revision + 1, updated_at = now() where id = v_task.id;

  v_result := jsonb_build_object('work_id', v_row.id, 'view', public.fin_task_view(v_task.id));
  return fin.op_record(p_operation_id, 'fin_work_save', v_payload, v_result);
end
$$;

create function public.fin_work_remove(
  p_operation_id text,
  p_work_id uuid,
  p_revision integer
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('work_id', p_work_id, 'revision', p_revision);
  v_replay jsonb;
  v_existing fin.task_works;
  v_task public.service_orders;
  v_in_fixed_circle boolean := false;
  v_result jsonb;
begin
  v_replay := fin.op_replay(p_operation_id, 'fin_work_remove', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;

  if p_work_id is null then
    perform fin.raise_error('invalid_work', 'Не указана работа.', 'work_id', '22023');
  end if;

  select * into v_existing from fin.task_works where id = p_work_id for update;
  if not found then
    perform fin.raise_error('not_found', 'Работа в смете не найдена.', 'work_id', 'P0002');
  end if;

  select * into v_task from public.service_orders where id = v_existing.task_id for update;
  perform fin.assert_revision(v_existing.revision, p_revision, 'revision');

  if fin.task_is_closed(v_task.id) then
    perform fin.raise_error('readonly_task', 'Закрытое или отменённое задание нельзя изменять.', null, '42501');
  end if;

  if fin.work_has_fact(v_existing.id) then
    perform fin.raise_error('work_has_fact', 'Нельзя удалить работу, по которой уже принят факт.', null, '42501');
  end if;

  if to_regclass('fin.trip_circle_works') is not null and to_regclass('fin.trip_circles') is not null then
    execute $chk_circle$
      select exists(
        select 1 from fin.trip_circle_works cw
        join fin.trip_circles c on c.id = cw.circle_id
        where cw.work_id = $1 and c.state::text = 'fixed'
      )
    $chk_circle$ into v_in_fixed_circle using p_work_id;
    if v_in_fixed_circle then
      perform fin.raise_error('fixed_circle', 'Работа включена в зафиксированный круг выезда.', null, '42501');
    end if;
  end if;

  delete from fin.payment_terms where scope_kind = 'work'::fin.terms_scope_kind and scope_id = v_existing.id;
  delete from fin.task_works where id = v_existing.id;

  perform fin.log_audit('task_work', v_existing.id, 'delete', '', to_jsonb(v_existing), null);
  update public.service_orders set revision = revision + 1, updated_at = now() where id = v_task.id;

  v_result := jsonb_build_object('removed_id', v_existing.id, 'view', public.fin_task_view(v_task.id));
  return fin.op_record(p_operation_id, 'fin_work_remove', v_payload, v_result);
end
$$;

create function public.fin_work_crew_set(
  p_operation_id text,
  p_work_id uuid,
  p_revision integer,
  p_profile_ids uuid[]
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := fin.require_role(array['admin']);
  v_clean_ids uuid[];
  v_payload jsonb;
  v_replay jsonb;
  v_existing fin.task_works;
  v_task public.service_orders;
  v_participants uuid[];
  v_old_ids uuid[];
  v_bad uuid;
  v_result jsonb;
begin
  select coalesce(array(
    select u.pid
    from (
      select pid, min(ord) as first_ord
      from unnest(coalesce(p_profile_ids, '{}'::uuid[])) with ordinality as t(pid, ord)
      where pid is not null
      group by pid
    ) u
    order by u.first_ord
  ), '{}'::uuid[]) into v_clean_ids;

  v_payload := jsonb_build_object('work_id', p_work_id, 'revision', p_revision, 'profile_ids', to_jsonb(v_clean_ids));
  v_replay := fin.op_replay(p_operation_id, 'fin_work_crew_set', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;

  if p_work_id is null then
    perform fin.raise_error('invalid_work', 'Не указана работа.', 'work_id', '22023');
  end if;

  select * into v_existing from fin.task_works where id = p_work_id for update;
  if not found then
    perform fin.raise_error('not_found', 'Работа в смете не найдена.', 'work_id', 'P0002');
  end if;

  select * into v_task from public.service_orders where id = v_existing.task_id for update;
  perform fin.assert_revision(v_existing.revision, p_revision, 'revision');

  if fin.task_is_closed(v_task.id) then
    perform fin.raise_error('readonly_task', 'Закрытое или отменённое задание нельзя изменять.', null, '42501');
  end if;

  if fin.work_has_fact(v_existing.id) then
    perform fin.raise_error('work_has_fact', 'Нельзя менять команду работы, по которой уже принят факт.', 'profile_ids', '42501');
  end if;

  v_participants := fin.task_participants(v_task.id);
  select u into v_bad from unnest(v_clean_ids) u where not (u = any(v_participants)) limit 1;
  if v_bad is not null then
    perform fin.raise_error('invalid_crew_member', 'Исполнитель должен входить в участники задания.', 'profile_ids', '22023');
  end if;

  select coalesce(array_agg(c.profile_id order by c.profile_id), '{}'::uuid[])
    into v_old_ids
  from fin.task_work_crew c
  where c.work_id = v_existing.id;

  delete from fin.task_work_crew where work_id = v_existing.id;
  insert into fin.task_work_crew(work_id, profile_id)
  select v_existing.id, u
  from unnest(v_clean_ids) u
  on conflict (work_id, profile_id) do nothing;

  if v_existing.norm_raised and cardinality(v_clean_ids) is distinct from cardinality(v_old_ids) then
    update fin.task_works
       set norm_raised = false,
           norm_hours = round(v_existing.labor_hours / v_existing.crew_size, 3),
           updated_at = now(),
           updated_by = v_actor,
           revision = v_existing.revision + 1
     where id = v_existing.id;
  else
    update fin.task_works
       set updated_at = now(),
           updated_by = v_actor,
           revision = v_existing.revision + 1
     where id = v_existing.id;
  end if;

  perform fin.log_audit(
    'task_work',
    v_existing.id,
    'crew_set',
    '',
    jsonb_build_object('profile_ids', to_jsonb(v_old_ids)),
    jsonb_build_object('profile_ids', to_jsonb(v_clean_ids))
  );

  v_result := jsonb_build_object('work_id', v_existing.id, 'view', public.fin_task_view(v_task.id));
  return fin.op_record(p_operation_id, 'fin_work_crew_set', v_payload, v_result);
end
$$;

create function public.fin_work_raise_norm(
  p_operation_id text,
  p_work_id uuid,
  p_revision integer
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('work_id', p_work_id, 'revision', p_revision);
  v_replay jsonb;
  v_existing fin.task_works;
  v_task public.service_orders;
  v_team_size integer;
  v_new_norm numeric(10,3);
  v_row fin.task_works;
  v_result jsonb;
begin
  v_replay := fin.op_replay(p_operation_id, 'fin_work_raise_norm', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;

  if p_work_id is null then
    perform fin.raise_error('invalid_work', 'Не указана работа.', 'work_id', '22023');
  end if;

  select * into v_existing from fin.task_works where id = p_work_id for update;
  if not found then
    perform fin.raise_error('not_found', 'Работа в смете не найдена.', 'work_id', 'P0002');
  end if;

  select * into v_task from public.service_orders where id = v_existing.task_id for update;
  perform fin.assert_revision(v_existing.revision, p_revision, 'revision');

  if fin.task_is_closed(v_task.id) then
    perform fin.raise_error('readonly_task', 'Закрытое или отменённое задание нельзя изменять.', null, '42501');
  end if;

  if v_existing.norm_raised then
    perform fin.raise_error('norm_already_raised', 'Норма этой работы уже увеличена.', 'norm_hours', '22023');
  end if;

  select count(*)::integer into v_team_size from fin.task_work_crew where work_id = v_existing.id;
  if v_team_size <= 0 or v_team_size >= v_existing.crew_size then
    perform fin.raise_error('not_understaffed', 'Увеличение нормы доступно только при назначенной неполной команде.', 'norm_hours', '22023');
  end if;

  v_new_norm := round(v_existing.labor_hours / v_team_size, 3);
  if v_new_norm <= v_existing.norm_hours then
    perform fin.raise_error('not_understaffed', 'Норма уже покрывает трудоёмкость для текущей команды.', 'norm_hours', '22023');
  end if;

  update fin.task_works
     set norm_hours = v_new_norm,
         norm_raised = true,
         updated_at = now(),
         updated_by = v_actor,
         revision = v_existing.revision + 1
   where id = v_existing.id
   returning * into v_row;

  perform fin.log_audit(
    'task_work',
    v_row.id,
    'raise_norm',
    'Увеличена норма при неполной команде',
    to_jsonb(v_existing),
    to_jsonb(v_row)
  );

  v_result := jsonb_build_object(
    'work_id', v_row.id,
    'norm_hours', v_row.norm_hours,
    'view', public.fin_task_view(v_task.id)
  );
  return fin.op_record(p_operation_id, 'fin_work_raise_norm', v_payload, v_result);
end
$$;

create function public.fin_material_save(
  p_operation_id text,
  p_task_id uuid,
  p_work_id uuid,
  p_material_id uuid,
  p_revision integer,
  p_data jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object(
    'task_id', p_task_id, 'work_id', p_work_id, 'material_id', p_material_id,
    'revision', p_revision, 'data', coalesce(p_data, '{}'::jsonb)
  );
  v_replay jsonb;
  v_existing fin.task_materials;
  v_work fin.task_works;
  v_task public.service_orders;
  v_stock_id uuid;
  v_stock public.stock_catalog;
  v_title text;
  v_unit text;
  v_qty numeric(12,3);
  v_sale numeric(14,2);
  v_cost numeric(14,2);
  v_row fin.task_materials;
  v_result jsonb;
begin
  v_replay := fin.op_replay(p_operation_id, 'fin_material_save', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;

  if jsonb_typeof(coalesce(p_data, '{}'::jsonb)) <> 'object' then
    perform fin.raise_error('invalid_payload', 'Некорректные данные материала.', null, '22023');
  end if;

  if p_material_id is not null then
    select * into v_existing from fin.task_materials where id = p_material_id for update;
    if not found then
      perform fin.raise_error('not_found', 'Материал в смете не найден.', 'material_id', 'P0002');
    end if;
    if p_task_id is not null and p_task_id is distinct from v_existing.task_id then
      perform fin.raise_error('invalid_task', 'Материал относится к другому заданию.', 'task_id', '22023');
    end if;
    select * into v_task from public.service_orders where id = v_existing.task_id for update;
    perform fin.assert_revision(v_existing.revision, p_revision, 'revision');
    select * into v_work from fin.task_works
     where id = coalesce(p_work_id, v_existing.work_id) and task_id = v_existing.task_id;
    if not found then
      perform fin.raise_error('not_found', 'Работа задания не найдена.', 'work_id', 'P0002');
    end if;
  else
    if p_task_id is null or p_work_id is null then
      perform fin.raise_error('invalid_work', 'Укажите работу задания для материала.', 'work_id', '22023');
    end if;
    select * into v_task from public.service_orders where id = p_task_id for update;
    if not found then
      perform fin.raise_error('not_found', 'Задание не найдено.', 'task_id', 'P0002');
    end if;
    select * into v_work from fin.task_works where id = p_work_id and task_id = p_task_id;
    if not found then
      perform fin.raise_error('not_found', 'Работа не принадлежит заданию.', 'work_id', 'P0002');
    end if;
  end if;

  if fin.task_is_closed(v_task.id) then
    perform fin.raise_error('readonly_task', 'Закрытое или отменённое задание нельзя изменять.', null, '42501');
  end if;

  v_stock_id := case
    when p_data ? 'stock_id' then nullif(btrim(coalesce(p_data->>'stock_id', '')), '')::uuid
    when v_existing.id is not null then v_existing.stock_id
    else null
  end;

  if v_stock_id is not null then
    select * into v_stock from public.stock_catalog where id = v_stock_id;
    if not found then
      perform fin.raise_error('invalid_stock', 'Позиция склада не найдена.', 'stock_id', '22023');
    end if;
    if (v_existing.id is null or v_existing.stock_id is distinct from v_stock_id) and not v_stock.active then
      perform fin.raise_error('invalid_stock', 'Позиция склада в архиве.', 'stock_id', '22023');
    end if;
  end if;

  v_title := coalesce(
    nullif(btrim(coalesce(p_data->>'title', '')), ''),
    case when v_stock.id is not null then v_stock.name else v_existing.title end,
    ''
  );
  if length(v_title) not between 1 and 300 then
    perform fin.raise_error('invalid_title', 'Укажите наименование материала.', 'title', '22023');
  end if;

  v_unit := coalesce(
    nullif(btrim(coalesce(p_data->>'unit', '')), ''),
    case when v_stock.id is not null then v_stock.unit else v_existing.unit end,
    'шт'
  );
  if length(v_unit) not between 1 and 40 then
    perform fin.raise_error('invalid_unit', 'Укажите единицу измерения материала.', 'unit', '22023');
  end if;

  begin
    v_qty := round(coalesce(nullif(btrim(coalesce(p_data->>'qty_plan', '')), '')::numeric, v_existing.qty_plan), 3);
  exception when invalid_text_representation then
    perform fin.raise_error('invalid_qty', 'Количество должно быть числом больше 0.', 'qty_plan', '22023');
  end;
  if v_qty is null or v_qty <= 0 then
    perform fin.raise_error('invalid_qty', 'Количество материала должно быть больше 0.', 'qty_plan', '22023');
  end if;

  begin
    if nullif(btrim(coalesce(p_data->>'sale_price', '')), '') is not null then
      v_sale := round((p_data->>'sale_price')::numeric, 2);
    elsif v_existing.id is null or (v_stock.id is not null and v_stock.id is distinct from v_existing.stock_id) then
      v_sale := round(coalesce(v_stock.price, 0), 2);
    else
      v_sale := v_existing.sale_price;
    end if;
  exception when invalid_text_representation then
    perform fin.raise_error('invalid_price', 'Цена продажи должна быть числом >= 0.', 'sale_price', '22023');
  end;
  if v_sale is null or v_sale < 0 then
    perform fin.raise_error('invalid_price', 'Цена продажи не может быть отрицательной.', 'sale_price', '22023');
  end if;

  begin
    if nullif(btrim(coalesce(p_data->>'unit_cost', '')), '') is not null then
      v_cost := round((p_data->>'unit_cost')::numeric, 2);
    elsif v_existing.id is null or (v_stock.id is not null and v_stock.id is distinct from v_existing.stock_id) then
      v_cost := round(coalesce(v_stock.cost, 0), 2);
    else
      v_cost := v_existing.unit_cost;
    end if;
  exception when invalid_text_representation then
    perform fin.raise_error('invalid_cost', 'Себестоимость должна быть числом >= 0.', 'unit_cost', '22023');
  end;
  if v_cost is null or v_cost < 0 then
    perform fin.raise_error('invalid_cost', 'Себестоимость материала не может быть отрицательной.', 'unit_cost', '22023');
  end if;

  if v_existing.id is null then
    insert into fin.task_materials(
      task_id, work_id, stock_id, title, unit, qty_plan, sale_price, unit_cost, updated_by
    )
    values (
      v_task.id, v_work.id, v_stock_id, v_title, v_unit, v_qty, v_sale, v_cost, v_actor
    )
    returning * into v_row;

    perform fin.log_audit('task_material', v_row.id, 'create', '', null, to_jsonb(v_row));
  else
    update fin.task_materials
       set work_id = v_work.id,
           stock_id = v_stock_id,
           title = v_title,
           unit = v_unit,
           qty_plan = v_qty,
           sale_price = v_sale,
           unit_cost = v_cost,
           updated_at = now(),
           updated_by = v_actor,
           revision = v_existing.revision + 1
     where id = v_existing.id
     returning * into v_row;

    perform fin.log_audit('task_material', v_row.id, 'update', '', to_jsonb(v_existing), to_jsonb(v_row));
  end if;

  update public.service_orders set revision = revision + 1, updated_at = now() where id = v_task.id;

  v_result := jsonb_build_object('material_id', v_row.id, 'view', public.fin_task_view(v_task.id));
  return fin.op_record(p_operation_id, 'fin_material_save', v_payload, v_result);
end
$$;

create function public.fin_material_remove(
  p_operation_id text,
  p_material_id uuid,
  p_revision integer
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('material_id', p_material_id, 'revision', p_revision);
  v_replay jsonb;
  v_existing fin.task_materials;
  v_task public.service_orders;
  v_has_usage boolean := false;
  v_result jsonb;
begin
  v_replay := fin.op_replay(p_operation_id, 'fin_material_remove', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;

  if p_material_id is null then
    perform fin.raise_error('invalid_material', 'Не указан материал.', 'material_id', '22023');
  end if;

  select * into v_existing from fin.task_materials where id = p_material_id for update;
  if not found then
    perform fin.raise_error('not_found', 'Материал в смете не найден.', 'material_id', 'P0002');
  end if;

  select * into v_task from public.service_orders where id = v_existing.task_id for update;
  perform fin.assert_revision(v_existing.revision, p_revision, 'revision');

  if fin.task_is_closed(v_task.id) then
    perform fin.raise_error('readonly_task', 'Закрытое или отменённое задание нельзя изменять.', null, '42501');
  end if;

  if to_regclass('fin.material_usage') is not null then
    execute 'select exists(select 1 from fin.material_usage where material_id = $1 and qty > 0)'
      into v_has_usage using p_material_id;
    if v_has_usage then
      perform fin.raise_error('material_has_fact', 'Нельзя удалить материал с зафиксированным расходом.', null, '42501');
    end if;
  end if;

  delete from fin.task_materials where id = v_existing.id;
  perform fin.log_audit('task_material', v_existing.id, 'delete', '', to_jsonb(v_existing), null);
  update public.service_orders set revision = revision + 1, updated_at = now() where id = v_task.id;

  v_result := jsonb_build_object('removed_id', v_existing.id, 'view', public.fin_task_view(v_task.id));
  return fin.op_record(p_operation_id, 'fin_material_remove', v_payload, v_result);
end
$$;

-- 5. Переписываем существующие RPC/триггеры без ссылок на service_order_items и public.work_catalog
create or replace function public.fin_terms_read(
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
      for v_work_row in
        select w.id, w.title
        from fin.task_works w
        where w.task_id = v_task_row.id
        order by w.position, w.id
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
    end loop;
  elsif v_kind = 'task'::fin.terms_scope_kind then
    for v_work_row in
      select w.id, w.title
      from fin.task_works w
      where w.task_id = p_scope_id
      order by w.position, w.id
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

  select coalesce(nullif(btrim(s.currency), ''), 'грн') into v_currency
  from public.settings s where s.id = true;

  if v_role = 'engineer' then
    v_resolved := v_resolved || jsonb_build_object(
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

create or replace function public.fin_catalog_save(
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

  v_result := jsonb_build_object(
    'item', to_jsonb(v_row),
    'list', coalesce((select jsonb_agg(to_jsonb(wc) order by wc.active desc, wc.name, wc.id) from fin.work_catalog wc), '[]'::jsonb)
  );
  return fin.op_record(p_operation_id, 'fin_catalog_save', v_payload, v_result);
end
$$;

drop function if exists fin._sync_legacy_work_catalog(fin.work_catalog);

-- Визит и обслуживание оборудования переводятся на fin.task_works + fin.work_catalog
create or replace function public.register_equipment_visit(p_job uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  eq uuid;
  vdate date;
  st text;
  has_maint boolean;
begin
  if not public.is_staff() then raise exception 'Нужен вход в систему'; end if;
  select equipment_id, coalesce(scheduled_date, current_date), status::text
    into eq, vdate, st
  from public.jobs
  where id = p_job;
  if eq is null or st <> 'done' then return; end if;

  update public.equipment
     set last_visit = greatest(coalesce(last_visit, '1900-01-01'::date), vdate)
   where id = eq;

  select exists(
    select 1
    from fin.task_works tw
    join public.service_orders o on o.id = tw.task_id
    join fin.work_catalog wc on wc.id = tw.catalog_id
    where o.job_id = p_job
      and wc.is_service
      and o.status <> 'cancelled'
      and (tw.status = 'done'::fin.work_status or o.status = 'completed')
  ) into has_maint;

  if has_maint then
    update public.equipment
       set last_service = greatest(coalesce(last_service, '1900-01-01'::date), vdate)
     where id = eq;
  end if;
end
$$;

create or replace function public.register_repair_warranty(p_job uuid, p_days integer default null::integer)
returns date
language plpgsql
security definer
set search_path = ''
as $$
declare
  eq uuid;
  st text;
  days integer;
  covers text;
  until_date date;
begin
  if not public.is_staff() then raise exception 'Нужен вход в систему'; end if;

  select equipment_id, status::text into eq, st from public.jobs where id = p_job;
  if eq is null or st <> 'done' then return null; end if;

  if exists (select 1 from public.repair_warranties where origin_job_id = p_job) then
    return null;
  end if;

  days := coalesce(nullif(p_days, 0), (select repair_warranty_days from public.settings where id = true), 0);
  if days is null or days <= 0 then return null; end if;

  select string_agg(coalesce(nullif(btrim(tw.title), ''), wc.name), ', ' order by tw.position, tw.created_at, tw.id)
    into covers
    from fin.task_works tw
    join public.service_orders o on o.id = tw.task_id
    left join fin.work_catalog wc on wc.id = tw.catalog_id
   where o.job_id = p_job
     and o.status <> 'cancelled'
     and not coalesce((fin.resolve_terms('work'::fin.terms_scope_kind, tw.id)->>'warranty')::boolean, false);

  if covers is null then return null; end if;

  until_date := current_date + days;
  insert into public.repair_warranties (equipment_id, origin_job_id, covers, until)
  values (eq, p_job, left(covers, 300), until_date);
  return until_date;
end
$$;

create or replace function public.suggest_warranty(
  p_equipment uuid,
  p_work uuid,
  p_date date default null
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_date date := coalesce(p_date, current_date);
  v_wc fin.work_catalog;
  v_eq_json jsonb;
  v_factory_until date;
  v_repair record;
  v_reasons text[] := '{}'::text[];
begin
  if not public.is_staff() then
    raise exception 'Нужен вход в систему';
  end if;
  if p_work is null or p_equipment is null then
    return jsonb_build_object('billable', true, 'reasons', '[]'::jsonb);
  end if;

  select * into v_wc from fin.work_catalog where id = p_work;
  if not found or not v_wc.warranty_eligible then
    return jsonb_build_object('billable', true, 'reasons', '[]'::jsonb);
  end if;

  select to_jsonb(e) into v_eq_json from public.equipment e where e.id = p_equipment;
  if v_eq_json is not null then
    v_factory_until := nullif(btrim(coalesce(v_eq_json->>'factory_warranty_until', v_eq_json->>'warranty_until', '')), '')::date;
    if v_factory_until is not null and v_factory_until >= v_date then
      v_reasons := array_append(v_reasons, 'Заводская гарантия до ' || to_char(v_factory_until, 'DD.MM.YYYY'));
    end if;
  end if;

  for v_repair in
    select rw.covers, rw.until
    from public.repair_warranties rw
    where rw.equipment_id = p_equipment and rw.until >= v_date
    order by rw.until desc
  loop
    v_reasons := array_append(
      v_reasons,
      'Гарантия на ремонт до ' || to_char(v_repair.until, 'DD.MM.YYYY')
        || case when coalesce(btrim(v_repair.covers), '') <> '' then ' (' || v_repair.covers || ')' else '' end
    );
  end loop;

  return jsonb_build_object(
    'billable', cardinality(v_reasons) = 0,
    'reasons', to_jsonb(v_reasons)
  );
end
$$;

-- Планировщик берёт длительность задания из fin.chain_hours
create or replace function dlight_private.planner_project_baseline()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  output jsonb := '[]';
  segments jsonb;
  trip public.trips;
  assignment public.service_orders;
  lay public.planner_layouts;
  crew uuid[];
  taskcrew uuid[];
  points jsonb;
  legs jsonb;
  stop jsonb;
  point_count integer;
  i integer;
  seq integer;
  road numeric;
  hours numeric;
  allocated integer;
  matched uuid[];
  encountered uuid[];
  pos record;
  segment jsonb;
  projected jsonb;
  item jsonb;
  start_day date;
  start_hour numeric;
  fingerprint text;
  owners uuid[];
  attempt integer;
  busy_end numeric;
  busy_date date;
begin
  for trip in
    select * from public.trips
    where deleted_at is null and status <> 'cancelled' and date_from is not null
    order by date_from, id
  loop
    crew := array(select distinct x from unnest(array[trip.lead_engineer] || coalesce(trip.engineer_ids, '{}')) x where x is not null);
    if cardinality(crew) = 0 then continue; end if;
    segments := '[]'; encountered := '{}'; points := coalesce(trip.route_stops, '[]');
    point_count := jsonb_array_length(points); legs := coalesce(trip.route_plan->'legs', '[]'); seq := 0;

    for i in 1..greatest(2, point_count - 1, jsonb_array_length(legs)) loop
      road := coalesce((legs->(i - 1)->>'h')::numeric, coalesce((trip.route_plan->>'drive_h')::numeric, 0) / greatest(2, point_count - 1));
      if road > 0 then
        segments := segments || jsonb_build_array(jsonb_build_object(
          'source_key', 'road:' || trip.id || ':' || seq,
          'kind', 'road',
          'order_id', null,
          'trip_id', trip.id,
          'people', to_jsonb(crew),
          'hours', road,
          'order_revision', null,
          'trip_revision', trip.workbench_revision,
          'route_key', coalesce(legs->(i - 1)->>'a', '') || '>' || coalesce(legs->(i - 1)->>'b', '')
        ));
        seq := seq + 1;
      end if;
      stop := points->i;
      for assignment in
        select o.*
        from public.trip_service_orders l
        join public.service_orders o on o.id = l.order_id
        where l.trip_id = trip.id and o.status <> 'cancelled'
        order by l.ordinal, o.created_at, o.id
      loop
        if assignment.id = any(encountered) then continue; end if;
        select * into pos from public.job_point(assignment.job_id);
        if point_count > 2
          and not (i = 1 and (select count(*) from public.trip_service_orders where trip_id = trip.id) = 1)
          and (pos.lat is null or stop->>'lat' is null
            or abs(pos.lat - (stop->>'lat')::double precision) > .00002
            or abs(pos.lng - (stop->>'lng')::double precision) > .00002)
        then
          continue;
        end if;

        hours := fin.chain_hours_value(assignment.id);
        select greatest(1, count(*)) into allocated
        from public.trip_service_orders l
        join public.trips t on t.id = l.trip_id
        where l.order_id = assignment.id and t.deleted_at is null and t.status <> 'cancelled';

        if trip.day_plan is null or trip.day_plan = '{}' then
          hours := hours / allocated;
        end if;
        taskcrew := array(select distinct x from unnest(array[assignment.lead_engineer] || coalesce(assignment.engineer_ids, '{}')) x where x is not null);
        if hours > 0 then
          segments := segments || jsonb_build_array(
            jsonb_build_object(
              'source_key', 'work:' || assignment.id || ':' || trip.id,
              'kind', 'work',
              'order_id', assignment.id,
              'trip_id', trip.id,
              'people', to_jsonb(case when cardinality(taskcrew) > 0 then taskcrew else crew end),
              'hours', hours,
              'order_revision', assignment.revision,
              'trip_revision', trip.workbench_revision,
              'needs_assignment', cardinality(taskcrew) = 0
            ) || case
              when trip.day_plan ? 'start' then '{}'::jsonb
              else jsonb_build_object('clock_people', to_jsonb(case when cardinality(taskcrew) > 0 then taskcrew else crew end))
            end
          );
        end if;
        encountered := encountered || assignment.id;
      end loop;
    end loop;

    start_day := coalesce(nullif(trip.day_plan#>>'{start,d}', '')::date, (select start_date from dlight_private.planner_trip_origins where trip_id = trip.id), trip.date_from);
    start_hour := coalesce(nullif(trip.day_plan#>>'{start,t}', '')::numeric, 0);
    projected := dlight_private.planner_place(segments, start_day, start_hour, case when trip.day_plan ? 'start' then array[coalesce(trip.lead_engineer, crew[1])] else crew end, true, coalesce(trip.day_plan->'cuts', '[]'));
    output := output || projected;
  end loop;

  for assignment in
    select * from public.service_orders o
    where o.status <> 'cancelled' and o.date_from is not null
      and not exists(
        select 1 from public.trip_service_orders l
        join public.trips t on t.id = l.trip_id
        where l.order_id = o.id and t.deleted_at is null and t.status <> 'cancelled'
      )
    order by date_from, id
  loop
    crew := array(select distinct x from unnest(array[assignment.lead_engineer] || coalesce(assignment.engineer_ids, '{}')) x where x is not null);
    if cardinality(crew) = 0 then continue; end if;

    hours := fin.chain_hours_value(assignment.id);
    if hours <= 0 then continue; end if;

    segments := jsonb_build_array(jsonb_build_object(
      'source_key', 'work:' || assignment.id || ':base',
      'kind', 'work',
      'order_id', assignment.id,
      'trip_id', null,
      'people', to_jsonb(crew),
      'hours', hours,
      'order_revision', assignment.revision,
      'trip_revision', null
    ));
    start_day := assignment.date_from; start_hour := 0;
    for attempt in 1..2000 loop
      projected := dlight_private.planner_place(segments, start_day, start_hour, crew, false);
      select (b->>'date')::date, (b->>'end')::numeric into busy_date, busy_end
      from jsonb_array_elements(projected) candidate
      cross join lateral jsonb_array_elements(candidate->'parts') p
      cross join lateral jsonb_array_elements(output) prior
      cross join lateral jsonb_array_elements(coalesce((select l.parts from public.planner_layouts l where l.source_key = prior->>'source_key' and l.manual), prior->'parts')) b
      where p->>'date' = b->>'date' and (p->>'start')::numeric < (b->>'end')::numeric and (b->>'start')::numeric < (p->>'end')::numeric
        and exists(select 1 from jsonb_array_elements_text(coalesce((select to_jsonb(l.people) from public.planner_layouts l where l.source_key = prior->>'source_key' and l.manual), prior->'people')) x where x.value::uuid = any(crew))
      order by b->>'date', (b->>'end')::numeric limit 1;
      if not found then exit; end if;
      start_day := busy_date; start_hour := ceil(busy_end * 4) / 4;
    end loop;
    output := output || projected;
  end loop;

  projected := '[]';
  for segment in select value from jsonb_array_elements(output) loop
    fingerprint := md5((segment - 'parts' - 'order_revision' - 'trip_revision')::text || coalesce((select round(sum((p->>'end')::numeric - (p->>'start')::numeric), 6)::text from jsonb_array_elements(segment->'parts') p), ''));
    segment := segment || jsonb_build_object('auto_parts', segment->'parts', 'auto_people', segment->'people');
    select * into lay from public.planner_layouts where source_key = segment->>'source_key';
    if found and lay.manual then
      segment := segment || jsonb_build_object('parts', lay.parts, 'people', to_jsonb(lay.people), 'manual', true, 'stale', lay.basis <> fingerprint, 'revision', lay.revision);
    else
      segment := segment || jsonb_build_object('manual', false, 'stale', false, 'revision', coalesce(lay.revision, 0));
    end if;
    projected := projected || jsonb_build_array(segment || jsonb_build_object('basis', fingerprint, 'placement_token', md5((segment->'parts')::text || (segment->'people')::text)));
  end loop;
  return projected;
end
$$;

create or replace function dlight_private.order_snapshot(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select to_jsonb(o) || jsonb_build_object(
    'works', coalesce((
      select jsonb_agg(
        to_jsonb(w) || jsonb_build_object(
          'crew', coalesce((select jsonb_agg(c.profile_id order by c.profile_id) from fin.task_work_crew c where c.work_id = w.id), '[]'::jsonb),
          'materials', coalesce((select jsonb_agg(to_jsonb(m) order by m.created_at, m.id) from fin.task_materials m where m.work_id = w.id), '[]'::jsonb)
        )
        order by w.position, w.created_at, w.id
      )
      from fin.task_works w
      where w.task_id = p_id
    ), '[]'::jsonb),
    'job_ids', coalesce((select jsonb_agg(job_id) from public.service_order_jobs where order_id = p_id), '[]'::jsonb)
  )
  from public.service_orders o
  where o.id = p_id
$$;

create or replace function dlight_private.order_save(
  p_id uuid,
  p_expected integer,
  p_data jsonb,
  p_jobs uuid[],
  p_items jsonb
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  oid uuid := coalesce(p_id, gen_random_uuid());
  oldrow public.service_orders;
  item jsonb;
  jid uuid;
  crew uuid[];
  lead uuid;
  snap jsonb;
  item_kind text;
  catalog_id uuid;
  stock_id uuid;
  wc fin.work_catalog;
  sc public.stock_catalog;
  w_title text;
  w_labor numeric(10,3);
  w_crew_size integer;
  w_norm numeric(10,3);
  w_id uuid;
  first_work_id uuid;
  w_pos integer := 0;
  w_billable boolean;
  w_reason text;
  participants uuid[];
begin
  if auth.uid() is null or coalesce(public.user_role(), '') not in ('admin') then
    raise exception 'Только диспетчер меняет план задания';
  end if;
  if jsonb_typeof(p_data) is distinct from 'object' or jsonb_typeof(coalesce(p_items, '[]'::jsonb)) is distinct from 'array' then
    raise exception 'Некорректное задание';
  end if;
  if cardinality(coalesce(p_jobs, '{}')) = 0 then
    raise exception 'Выбери хотя бы одну заявку';
  end if;

  if p_id is not null then
    select * into oldrow from public.service_orders where id = p_id for update;
    if not found then raise exception 'Задание не найдено'; end if;
    if p_expected is distinct from oldrow.revision then raise exception 'Задание изменено другим пользователем. Обнови данные'; end if;
    if oldrow.status not in ('draft', 'assigned', 'paused') then
      raise exception 'План можно менять в черновике, назначенном или приостановленном задании';
    end if;
    snap := dlight_private.order_snapshot(oid);
  end if;

  if exists(select 1 from unnest(p_jobs) j where not exists(select 1 from public.jobs where id = j and deleted_at is null)) then
    raise exception 'Заявка удалена или недоступна';
  end if;

  select coalesce(array_agg(distinct v::uuid), '{}')
    into crew
  from jsonb_array_elements_text(coalesce(p_data->'engineer_ids', '[]')) v;
  lead := nullif(p_data->>'lead_engineer', '')::uuid;
  if (cardinality(crew) > 0 and lead is null) or (lead is not null and not (lead = any(crew))) then
    raise exception 'Выбери ответственного из команды';
  end if;
  if exists(select 1 from unnest(crew) c where not exists(select 1 from public.profiles where id = c and active and role::text = 'engineer')) then
    raise exception 'В команде есть недоступный инженер';
  end if;

  if p_id is null then
    insert into public.service_orders(id, title, work_mode, date_from, date_to, lead_engineer, engineer_ids, instructions, created_by, job_id)
    values (
      oid,
      trim(p_data->>'title'),
      p_data->>'work_mode',
      nullif(p_data->>'date_from', '')::date,
      nullif(p_data->>'date_to', '')::date,
      lead,
      crew,
      coalesce(p_data->>'instructions', ''),
      auth.uid(),
      p_jobs[1]
    );
  else
    update public.service_orders
       set title = trim(p_data->>'title'),
           work_mode = p_data->>'work_mode',
           date_from = nullif(p_data->>'date_from', '')::date,
           date_to = nullif(p_data->>'date_to', '')::date,
           lead_engineer = lead,
           engineer_ids = crew,
           instructions = coalesce(p_data->>'instructions', ''),
           revision = revision + 1,
           updated_at = now()
     where id = oid;
  end if;

  if (p_data->>'work_mode') <> 'onsite' and exists(select 1 from public.trips where service_order_id = oid and deleted_at is null and status <> 'cancelled') then
    raise exception 'У задания есть выезды. Место выполнения нельзя сменить';
  end if;
  if exists(select 1 from public.trips t join public.trip_jobs tj on tj.trip_id = t.id where t.service_order_id = oid and not (tj.job_id = any(p_jobs))) then
    raise exception 'Заявка уже входит в выезд задания';
  end if;

  foreach jid in array p_jobs loop
    insert into public.service_order_jobs(order_id, job_id, snapshot)
    select oid, j.id, to_jsonb(j) || jsonb_build_object('client_name', c.name)
    from public.jobs j left join public.clients c on c.id = j.client_id
    where j.id = jid
    on conflict do nothing;
  end loop;
  delete from public.service_order_jobs where order_id = oid and not (job_id = any(p_jobs));

  -- При создании задания принимаем стартовые строки работ/материалов напрямую в fin.task_works / fin.task_materials
  if p_id is null and jsonb_array_length(coalesce(p_items, '[]'::jsonb)) > 0 then
    participants := fin.task_participants(oid);
    for item in select * from jsonb_array_elements(p_items) loop
      item_kind := coalesce(nullif(item->>'kind', ''), 'work');
      if item_kind <> 'work' then continue; end if;

      catalog_id := coalesce(nullif(item->>'catalog_id', '')::uuid, nullif(item->>'work_catalog_id', '')::uuid);
      if catalog_id is not null then
        select * into wc from fin.work_catalog where id = catalog_id and active;
        if not found then raise exception 'Работа больше не доступна в каталоге'; end if;
        w_title := wc.name;
        w_crew_size := wc.crew_size;
        w_labor := wc.labor_hours;
      else
        w_title := btrim(coalesce(item->>'title', ''));
        if length(w_title) = 0 then raise exception 'Укажите название работы'; end if;
        w_crew_size := greatest(1, coalesce(nullif(item->>'crew_size', '')::integer, 1));
        w_labor := greatest(
          0.001,
          round(
            coalesce(
              nullif(item->>'labor_hours', '')::numeric,
              coalesce(nullif(item->>'planned_qty', '')::numeric, 1) * w_crew_size
            ),
            3
          )
        );
      end if;
      w_norm := round(w_labor / w_crew_size, 3);

      insert into fin.task_works(
        task_id, catalog_id, title, labor_hours, crew_size, norm_hours, position, updated_by
      )
      values (
        oid, catalog_id, left(w_title, 300), w_labor, w_crew_size, w_norm, w_pos, auth.uid()
      )
      returning id into w_id;
      w_pos := w_pos + 1;
      if first_work_id is null then first_work_id := w_id; end if;

      insert into fin.task_work_crew(work_id, profile_id)
      select w_id, u from unnest(participants) u
      on conflict (work_id, profile_id) do nothing;

      w_billable := coalesce((item->>'billable')::boolean, true);
      w_reason := btrim(coalesce(item->>'billable_reason', ''));
      if not w_billable then
        if catalog_id is not null and not coalesce(wc.warranty_eligible, false) then
          raise exception 'Работа из каталога не допускает гарантийное обслуживание';
        end if;
        insert into fin.payment_terms(scope_kind, scope_id, warranty, reason, updated_by)
        values ('work'::fin.terms_scope_kind, w_id, true, w_reason, auth.uid())
        on conflict (scope_kind, scope_id) do nothing;
      end if;
    end loop;

    for item in select * from jsonb_array_elements(p_items) loop
      item_kind := coalesce(nullif(item->>'kind', ''), 'work');
      if item_kind <> 'material' then continue; end if;
      if first_work_id is null then
        insert into fin.task_works(task_id, title, labor_hours, crew_size, norm_hours, position, updated_by)
        values (oid, 'Работы по заданию', 1.000, 1, 1.000, 0, auth.uid())
        returning id into first_work_id;
        insert into fin.task_work_crew(work_id, profile_id)
        select first_work_id, u from unnest(participants) u
        on conflict (work_id, profile_id) do nothing;
      end if;
      stock_id := coalesce(nullif(item->>'stock_id', '')::uuid, nullif(item->>'stock_catalog_id', '')::uuid);
      if stock_id is null then raise exception 'Выбери материал из склада'; end if;
      select * into sc from public.stock_catalog where id = stock_id and active for share;
      if not found then raise exception 'Материал больше не доступен в каталоге'; end if;

      insert into fin.task_materials(
        task_id, work_id, stock_id, title, unit, qty_plan, sale_price, unit_cost, updated_by
      )
      values (
        oid, first_work_id, sc.id, sc.name, sc.unit,
        greatest(0.001, round(coalesce(nullif(item->>'qty_plan', '')::numeric, nullif(item->>'planned_qty', '')::numeric, 1), 3)),
        sc.price, sc.cost, auth.uid()
      );
    end loop;
  end if;

  if oldrow.status = 'assigned' and (
    lead is null or cardinality(crew) = 0
    or nullif(p_data->>'date_from', '') is null
    or nullif(p_data->>'date_to', '') is null
    or not exists(select 1 from fin.task_works where task_id = oid)
  ) then
    raise exception 'Назначенное задание требует команды, периода и состава работ';
  end if;

  insert into public.service_order_history(order_id, actor_id, reason, snapshot)
  values (
    oid,
    auth.uid(),
    case when p_id is null then 'Создано задание' else 'Изменён план задания' end,
    coalesce(snap, dlight_private.order_snapshot(oid))
  );
  return oid;
end
$$;

create or replace function dlight_private.order_transition(
  p_id uuid,
  p_expected integer,
  p_status text,
  p_reason text
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.service_orders;
  allowed text[];
  request_id uuid;
  request_state public.job_status;
begin
  if not dlight_private.order_access(p_id) then
    raise exception 'Нет доступа к заданию';
  end if;
  if p_status = 'in_progress' then
    select job_id into request_id from public.service_orders where id = p_id;
    if request_id is not null then
      select status into request_state from public.jobs where id = request_id and deleted_at is null for update;
      if not found then
        raise exception 'Заявка удалена или недоступна';
      end if;
    end if;
  end if;
  select * into o from public.service_orders where id = p_id for update;
  if p_expected is distinct from o.revision then
    raise exception 'Задание изменено другим пользователем. Обнови данные';
  end if;
  if p_status = o.status then
    return o.revision;
  end if;
  allowed := case o.status
    when 'draft' then array['assigned', 'cancelled']
    when 'assigned' then array['draft', 'in_progress', 'cancelled']
    when 'in_progress' then array['paused', 'review', 'completed']
    when 'paused' then array['in_progress', 'review', 'cancelled']
    when 'review' then array['in_progress', 'completed']
    else '{}'
  end;
  if not (p_status = any(allowed)) then
    raise exception 'Недопустимый переход статуса задания';
  end if;
  if not dlight_private.responsibility_manager('order', p_id)
    and not ((o.status in ('assigned', 'paused') and p_status = 'in_progress')
      or (o.status = 'in_progress' and p_status in ('paused', 'review')))
  then
    raise exception 'Этот переход выполняет диспетчер';
  end if;
  if p_status = 'in_progress' and o.job_id is not null and request_state = 'open' then
    raise exception 'Сначала подготовь заявку: переведи её в «Запланирована» или «В работе»';
  end if;
  if p_status = 'in_progress' and o.job_id is not null and request_state in ('done', 'cancelled') then
    raise exception 'Завершённая или отменённая заявка не может перейти в работу';
  end if;
  if o.owner_id = auth.uid() and o.curator_id is distinct from auth.uid() and length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'Владелец указывает причину вмешательства';
  end if;
  if p_status in ('paused', 'cancelled') and length(trim(coalesce(p_reason, ''))) = 0 then
    raise exception 'Укажи причину';
  end if;
  if p_status in ('assigned', 'in_progress')
    and (o.lead_engineer is null or cardinality(o.engineer_ids) = 0 or o.date_from is null or o.date_to is null
      or not exists(select 1 from fin.task_works where task_id = p_id))
  then
    raise exception 'Укажи команду, ответственного, период и состав работ';
  end if;
  if p_status in ('review', 'completed') and not exists(select 1 from fin.task_works where task_id = p_id) then
    raise exception 'Сначала уточни состав работ';
  end if;
  if p_status in ('completed', 'cancelled') and exists(
    select 1 from public.trips t
    where t.deleted_at is null and t.status not in ('done', 'cancelled')
      and (t.service_order_id = p_id or exists(
        select 1 from public.trip_service_orders l where l.trip_id = t.id and l.order_id = p_id
      ))
  ) then
    raise exception 'Сначала заверши или отмени связанные выезды';
  end if;

  insert into public.service_order_history(order_id, actor_id, reason, snapshot)
  values (
    p_id,
    auth.uid(),
    'Статус: ' || o.status || ' → ' || p_status || case when coalesce(p_reason, '') = '' then '' else ' · ' || p_reason end,
    dlight_private.order_snapshot(p_id)
  );
  update public.service_orders
     set status = p_status, revision = revision + 1, updated_at = now()
   where id = p_id
   returning revision into p_expected;
  return p_expected;
end
$$;

-- Запись карточки заявки без service_order_items / work_catalog
create or replace function dlight_private.request_finance_save(
  p_id uuid,
  p_rec jsonb,
  p_works jsonb,
  p_parts jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  jid uuid := p_id;
  job public.jobs;
  manager boolean;
begin
  if auth.uid() is null then raise exception 'Требуется вход в приложение'; end if;
  if jsonb_typeof(p_rec) is distinct from 'object' then raise exception 'Некорректные данные заявки'; end if;
  manager := coalesce(public.user_role() in ('admin'), false);
  if jid is null and not manager then raise exception 'Только диспетчер создаёт заявку'; end if;

  if jid is null then
    insert into public.jobs(
      client_id, equipment_id, status, scheduled_date, time_window, due_date,
      assigned_engineer, engineer_ids, notes, at_depot, depot_id, created_by
    )
    values (
      (p_rec->>'client_id')::uuid,
      nullif(p_rec->>'equipment_id', '')::uuid,
      coalesce(nullif(p_rec->>'status', '')::public.job_status, 'open'::public.job_status),
      nullif(p_rec->>'scheduled_date', '')::date,
      coalesce(p_rec->>'time_window', ''),
      nullif(p_rec->>'due_date', '')::date,
      nullif(p_rec->>'assigned_engineer', '')::uuid,
      coalesce(array(select value::uuid from jsonb_array_elements_text(coalesce(p_rec->'engineer_ids', '[]'::jsonb))), '{}'::uuid[]),
      coalesce(p_rec->>'notes', ''),
      coalesce((p_rec->>'at_depot')::boolean, false),
      nullif(p_rec->>'depot_id', '')::uuid,
      auth.uid()
    )
    returning id into jid;
  else
    select * into job from public.jobs where id = jid for update;
    if not found or job.deleted_at is not null then raise exception 'Заявка не найдена или недоступна'; end if;
    if not manager and (
      public.user_role() <> 'engineer'
      or not (auth.uid() = any(coalesce(job.engineer_ids, '{}'::uuid[])) or job.assigned_engineer = auth.uid())
    ) then
      raise exception 'Нет доступа к заявке';
    end if;
    if not manager and not (
      auth.uid() = any(coalesce(array(select value::uuid from jsonb_array_elements_text(coalesce(p_rec->'engineer_ids', '[]'::jsonb))), '{}'::uuid[]))
      or auth.uid() = nullif(p_rec->>'assigned_engineer', '')::uuid
    ) then
      raise exception 'Нельзя снять с себя доступ к заявке';
    end if;

    update public.jobs
       set client_id = (p_rec->>'client_id')::uuid,
           equipment_id = nullif(p_rec->>'equipment_id', '')::uuid,
           status = coalesce(nullif(p_rec->>'status', '')::public.job_status, status),
           scheduled_date = nullif(p_rec->>'scheduled_date', '')::date,
           time_window = coalesce(p_rec->>'time_window', ''),
           due_date = nullif(p_rec->>'due_date', '')::date,
           assigned_engineer = nullif(p_rec->>'assigned_engineer', '')::uuid,
           engineer_ids = coalesce(array(select value::uuid from jsonb_array_elements_text(coalesce(p_rec->'engineer_ids', '[]'::jsonb))), '{}'::uuid[]),
           notes = coalesce(p_rec->>'notes', ''),
           at_depot = coalesce((p_rec->>'at_depot')::boolean, false),
           depot_id = nullif(p_rec->>'depot_id', '')::uuid
     where id = jid;
  end if;

  return jsonb_build_object('job_id', jid, 'works', null, 'parts', null);
end
$$;

-- 6. Удаление устаревших таблиц, триггеров и функций ---------------------------------------------
drop trigger if exists release_cancelled_order_remainders on public.service_orders;

drop function if exists public.service_order_request_remainders(uuid);
drop function if exists public.service_order_close_with_remainder(uuid, integer, text);
drop function if exists dlight_private.close_order_with_remainder(uuid, integer, text);
drop function if exists public.service_order_create_with_remainders(uuid, jsonb, jsonb, jsonb, uuid);
drop function if exists dlight_private.create_order_with_remainders(uuid, jsonb, jsonb, jsonb, uuid);
drop function if exists public.service_order_carry(uuid, integer, text);
drop function if exists dlight_private.order_carry(uuid, integer, text);
drop function if exists public.service_order_work_part_save(uuid, uuid, uuid, integer);
drop function if exists dlight_private.order_work_part_save(uuid, uuid, uuid, integer);
drop function if exists public.service_order_work_plan_save(uuid, uuid, integer, numeric);
drop function if exists dlight_private.order_work_plan_save(uuid, uuid, integer, numeric);
drop function if exists dlight_private.release_cancelled_order_remainders();
-- Функция принимает строку service_order_items; новый planner_project_baseline её не вызывает.
drop function if exists dlight_private.planner_work_hours(public.service_order_items);

drop table if exists public.service_order_items;

drop function if exists dlight_private.guard_request_remainder_quantity();
drop function if exists dlight_private.order_part_clear_on_kind_change();
drop function if exists dlight_private.order_work_plan_clear_for_material();

drop table if exists public.work_catalog;

-- 7. Привилегии на новые функции ------------------------------------------------------------------
revoke all on function
  fin.task_participants(uuid),
  fin.work_has_fact(uuid),
  fin.task_is_closed(uuid),
  fin.material_unit_sale(numeric, numeric, boolean, boolean),
  fin.work_plan(uuid),
  fin.chain_hours(uuid, uuid[]),
  fin.chain_hours_value(uuid, uuid[]),
  fin.sync_task_work_crew_on_participants_change()
from public, anon, authenticated;

revoke all on function
  public.fin_task_view(uuid),
  public.fin_task_summaries(uuid[]),
  public.fin_work_save(text, uuid, uuid, integer, jsonb),
  public.fin_work_remove(text, uuid, integer),
  public.fin_work_crew_set(text, uuid, integer, uuid[]),
  public.fin_work_raise_norm(text, uuid, integer),
  public.fin_material_save(text, uuid, uuid, uuid, integer, jsonb),
  public.fin_material_remove(text, uuid, integer),
  public.suggest_warranty(uuid, uuid, date)
from public, anon, authenticated;

grant execute on function
  public.fin_task_view(uuid),
  public.fin_task_summaries(uuid[]),
  public.fin_work_save(text, uuid, uuid, integer, jsonb),
  public.fin_work_remove(text, uuid, integer),
  public.fin_work_crew_set(text, uuid, integer, uuid[]),
  public.fin_work_raise_norm(text, uuid, integer),
  public.fin_material_save(text, uuid, uuid, uuid, integer, jsonb),
  public.fin_material_remove(text, uuid, integer),
  public.suggest_warranty(uuid, uuid, date)
to authenticated, service_role;

-- 8. Самопроверка этапа 4 ------------------------------------------------------------------------
do $check_stage4$
declare
  leftovers text;
begin
  if to_regclass('public.service_order_items') is not null then
    raise exception 'Таблица public.service_order_items не удалена';
  end if;
  if to_regclass('public.work_catalog') is not null then
    raise exception 'Таблица public.work_catalog не удалена';
  end if;

  select string_agg(n.nspname || '.' || p.proname, ', ' order by 1)
    into leftovers
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'dlight_private', 'fin')
    and (
      p.prosrc ~* '\mservice_order_items\M'
      or p.prosrc ~* 'public\.work_catalog\M'
    );
  if leftovers is not null then
    raise exception 'Остались ссылки на service_order_items или public.work_catalog: %', leftovers;
  end if;

  select string_agg(c.relname, ', ' order by 1)
    into leftovers
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'fin' and c.relkind in ('r', 'p') and not c.relrowsecurity;
  if leftovers is not null then
    raise exception 'На таблицах fin не включён RLS: %', leftovers;
  end if;
end
$check_stage4$;

notify pgrst, 'reload schema';
commit;
