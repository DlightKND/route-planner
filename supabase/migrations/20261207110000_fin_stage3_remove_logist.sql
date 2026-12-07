-- Этап 3 (миграция 3A): удаление устаревшей роли logist из enum user_role, RLS-политик и функций.
-- Соответствует docs/finance/decisions-20261204.md №9 и docs/finance/implementation-plan.md (этап 3).

begin;

do $guard$
begin
  if exists (select 1 from public.profiles where role::text = 'logist') then
    raise exception 'Нельзя удалить роль logist: в public.profiles остались активные или архивные записи с ролью logist';
  end if;
end
$guard$;

create or replace function pg_temp._strip_logist(p_sql text)
returns text
language plpgsql
as $$
declare
  s text := p_sql;
  prev text;
begin
  if s is null then
    return null;
  end if;

  -- Удаление специальных ветвей допуска для logist в entity_responsibility_assign
  s := regexp_replace(s, '\mand\s+not\s*\([^()]*''logist''[^()]*\)', '', 'gi');

  -- Удаление 'logist' из текстовых массивных констант вида '{admin,logist}' / '{admin,logist,engineer}'
  loop
    prev := s;
    s := regexp_replace(s, '\{([^{}]*?),\s*"?logist"?([^{}]*?)\}', '{\1\2}', 'gi');
    s := regexp_replace(s, '\{\s*"?logist"?\s*,([^{}]*?)\}', '{\1}', 'gi');
    exit when s = prev;
  end loop;

  -- Удаление 'logist' из списков IN (...) и ARRAY[...]
  loop
    prev := s;
    s := regexp_replace(s, ',\s*''logist''(?:\s*::\s*(?:character\s+varying|[a-zA-Z_][a-zA-Z0-9_.]*))?', '', 'gi');
    s := regexp_replace(s, '''logist''(?:\s*::\s*(?:character\s+varying|[a-zA-Z_][a-zA-Z0-9_.]*))?\s*,\s*', '', 'gi');
    exit when s = prev;
  end loop;

  -- Удаление отдельных OR-сравнений, если оптимизатор развернул IN (...) в OR
  s := regexp_replace(s, '\s+or\s+\([^()]*''logist''[^()]*\)', '', 'gi');
  s := regexp_replace(s, '\([^()]*''logist''[^()]*\)\s+or\s+', '', 'gi');
  s := regexp_replace(s, '\s+or\s+[a-zA-Z0-9_.()]+\s*=\s*''logist''(?:\s*::\s*[a-zA-Z0-9_.]+)?', '', 'gi');
  s := regexp_replace(s, '[a-zA-Z0-9_.()]+\s*=\s*''logist''(?:\s*::\s*[a-zA-Z0-9_.]+)?\s+or\s+', '', 'gi');

  return s;
end
$$;

do $migrate$
declare
  v_has_enum boolean;
  v_pol record;
  v_fn record;
  v_col record;
  v_roles_sql text;
  v_qual_sql text;
  v_check_sql text;
  v_pol_sql text;
  v_cleaned_fn text;
  v_saved_search_path text := current_setting('search_path');
begin
  -- 1. Сохраняем и снимаем зависимые RLS-политики (использующие logist или public.user_role)
  create temp table _saved_policies (
    schemaname text not null,
    tablename text not null,
    policyname text not null,
    permissive text not null,
    cmd text not null,
    roles name[] not null,
    qual text,
    with_check text
  ) on commit drop;

  insert into _saved_policies(schemaname, tablename, policyname, permissive, cmd, roles, qual, with_check)
  select p.schemaname, p.tablename, p.policyname, p.permissive, p.cmd, p.roles, p.qual, p.with_check
  from pg_policies p
  where p.schemaname in ('public', 'dlight_private')
    and (
      coalesce(p.qual, '') ~* '\mlogist\M'
      or coalesce(p.with_check, '') ~* '\mlogist\M'
      or exists (
        select 1
        from pg_policy gp
        join pg_class pc on pc.oid = gp.polrelid
        join pg_namespace pn on pn.oid = pc.relnamespace
        join pg_depend d on d.objid = gp.oid
        where pn.nspname = p.schemaname
          and pc.relname = p.tablename
          and gp.polname = p.policyname
          and (
            d.refobjid = to_regtype('public.user_role')
            or exists (
              select 1
              from pg_attribute a
              where a.attrelid = d.refobjid
                and a.attnum = d.refobjsubid
                and a.atttypid = to_regtype('public.user_role')
            )
          )
      )
    );

  for v_pol in select * from _saved_policies loop
    execute format('drop policy %I on %I.%I', v_pol.policyname, v_pol.schemaname, v_pol.tablename);
  end loop;

  -- 2. Сохраняем и снимаем функции с параметром или возвращаемым типом public.user_role
  create temp table _saved_type_fns (
    schema_name text not null,
    fn_name text not null,
    identity_args text not null,
    fn_def text not null,
    exec_pub boolean not null,
    exec_anon boolean not null,
    exec_auth boolean not null,
    exec_srv boolean not null
  ) on commit drop;

  insert into _saved_type_fns(schema_name, fn_name, identity_args, fn_def, exec_pub, exec_anon, exec_auth, exec_srv)
  select n.nspname, p.proname, pg_get_function_identity_arguments(p.oid), pg_get_functiondef(p.oid),
         has_function_privilege('public', p.oid, 'EXECUTE'),
         has_function_privilege('anon', p.oid, 'EXECUTE'),
         has_function_privilege('authenticated', p.oid, 'EXECUTE'),
         has_function_privilege('service_role', p.oid, 'EXECUTE')
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'dlight_private')
    and p.prokind in ('f', 'p')
    and to_regtype('public.user_role') is not null
    and (
      p.prorettype = to_regtype('public.user_role')
      or to_regtype('public.user_role') = any(p.proargtypes::oid[])
      or (p.proallargtypes is not null and to_regtype('public.user_role') = any(p.proallargtypes))
    );

  for v_fn in select * from _saved_type_fns loop
    execute format('drop function %I.%I(%s)', v_fn.schema_name, v_fn.fn_name, v_fn.identity_args);
  end loop;

  -- 3. Пересоздаём enum public.user_role без значения 'logist'
  select exists (
    select 1
    from pg_type t
    join pg_namespace n on n.oid = t.typnamespace
    join pg_enum e on e.enumtypid = t.oid
    where n.nspname = 'public'
      and t.typname = 'user_role'
      and t.typtype = 'e'
      and e.enumlabel = 'logist'
  ) into v_has_enum;

  if v_has_enum then
    create temp table _saved_defaults (
      schema_name text not null,
      table_name text not null,
      col_name text not null,
      col_default text not null
    ) on commit drop;

    insert into _saved_defaults(schema_name, table_name, col_name, col_default)
    select n.nspname, c.relname, a.attname, pg_get_expr(d.adbin, d.adrelid)
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where n.nspname in ('public', 'dlight_private')
      and c.relkind in ('r', 'p')
      and not a.attisdropped
      and a.atttypid = 'public.user_role'::regtype;

    for v_col in select * from _saved_defaults loop
      execute format('alter table %I.%I alter column %I drop default', v_col.schema_name, v_col.table_name, v_col.col_name);
    end loop;

    create temp table _role_cols (
      schema_name text not null,
      table_name text not null,
      col_name text not null
    ) on commit drop;

    insert into _role_cols(schema_name, table_name, col_name)
    select n.nspname, c.relname, a.attname
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'dlight_private')
      and c.relkind in ('r', 'p')
      and not a.attisdropped
      and a.atttypid = 'public.user_role'::regtype;

    create type public.user_role_v2 as enum ('admin', 'engineer');

    for v_col in select * from _role_cols loop
      execute format(
        'alter table %I.%I alter column %I type public.user_role_v2 using %I::text::public.user_role_v2',
        v_col.schema_name, v_col.table_name, v_col.col_name, v_col.col_name
      );
    end loop;

    drop type public.user_role;
    alter type public.user_role_v2 rename to user_role;

    perform set_config('search_path', 'public, pg_temp', true);
    for v_col in select * from _saved_defaults loop
      execute format(
        'alter table %I.%I alter column %I set default %s',
        v_col.schema_name, v_col.table_name, v_col.col_name,
        replace(v_col.col_default, '''logist''', '''engineer''')
      );
    end loop;
  end if;

  -- 4. Восстанавливаем функции, зависевшие от типа public.user_role, и их привилегии
  for v_fn in select * from _saved_type_fns loop
    v_cleaned_fn := pg_temp._strip_logist(v_fn.fn_def);
    execute v_cleaned_fn;
    execute format('revoke all on function %I.%I(%s) from public, anon, authenticated', v_fn.schema_name, v_fn.fn_name, v_fn.identity_args);
    if v_fn.exec_pub then
      execute format('grant execute on function %I.%I(%s) to public', v_fn.schema_name, v_fn.fn_name, v_fn.identity_args);
    end if;
    if v_fn.exec_anon then
      execute format('grant execute on function %I.%I(%s) to anon', v_fn.schema_name, v_fn.fn_name, v_fn.identity_args);
    end if;
    if v_fn.exec_auth then
      execute format('grant execute on function %I.%I(%s) to authenticated', v_fn.schema_name, v_fn.fn_name, v_fn.identity_args);
    end if;
    if v_fn.exec_srv then
      execute format('grant execute on function %I.%I(%s) to service_role', v_fn.schema_name, v_fn.fn_name, v_fn.identity_args);
    end if;
  end loop;

  -- 5. Восстанавливаем RLS-политики без роли logist
  perform set_config('search_path', 'public, pg_temp', true);
  for v_pol in select * from _saved_policies loop
    select string_agg(quote_ident(r.role_name), ', ') into v_roles_sql from unnest(v_pol.roles) as r(role_name);
    v_qual_sql := pg_temp._strip_logist(v_pol.qual);
    v_check_sql := pg_temp._strip_logist(v_pol.with_check);
    v_pol_sql := format(
      'create policy %I on %I.%I as %s for %s to %s',
      v_pol.policyname, v_pol.schemaname, v_pol.tablename, lower(v_pol.permissive), lower(v_pol.cmd), coalesce(v_roles_sql, 'public')
    );
    if v_qual_sql is not null then
      v_pol_sql := v_pol_sql || ' using (' || v_qual_sql || ')';
    end if;
    if v_check_sql is not null then
      v_pol_sql := v_pol_sql || ' with check (' || v_check_sql || ')';
    end if;
    execute v_pol_sql;
  end loop;
  perform set_config('search_path', v_saved_search_path, true);

  -- 6. Очищаем все остальные функции public и dlight_private от упоминаний роли logist
  for v_fn in
    select p.oid, n.nspname, p.proname
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'dlight_private')
      and p.prokind in ('f', 'p')
      and p.prosrc ~* '\mlogist\M'
  loop
    v_cleaned_fn := pg_temp._strip_logist(pg_get_functiondef(v_fn.oid));
    if v_cleaned_fn ~* '\mlogist\M' then
      raise exception 'Не удалось автоматически очистить logist из функции %.%', v_fn.nspname, v_fn.proname;
    end if;
    execute v_cleaned_fn;
  end loop;
end
$migrate$;

-- 7. Финальная проверка: никаких следов logist не осталось
do $check$
declare
  leftovers text;
begin
  if exists (
    select 1
    from pg_type t
    join pg_namespace n on n.oid = t.typnamespace
    join pg_enum e on e.enumtypid = t.oid
    where n.nspname = 'public'
      and t.typname = 'user_role'
      and e.enumlabel = 'logist'
  ) then
    raise exception 'В enum public.user_role всё ещё присутствует значение logist';
  end if;

  select string_agg(p.schemaname || '.' || p.tablename || '.' || p.policyname, ', ' order by 1)
    into leftovers
  from pg_policies p
  where p.schemaname in ('public', 'dlight_private')
    and (coalesce(p.qual, '') ~* '\mlogist\M' or coalesce(p.with_check, '') ~* '\mlogist\M');
  if leftovers is not null then
    raise exception 'В RLS-политиках остались ссылки на logist: %', leftovers;
  end if;

  select string_agg(n.nspname || '.' || p.proname, ', ' order by 1)
    into leftovers
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'dlight_private')
    and p.prosrc ~* '\mlogist\M';
  if leftovers is not null then
    raise exception 'В функциях остались ссылки на logist: %', leftovers;
  end if;
end
$check$;

notify pgrst, 'reload schema';
commit;
