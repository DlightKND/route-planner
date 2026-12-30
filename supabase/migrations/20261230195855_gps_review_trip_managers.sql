-- GPS-запись: стоянки сверяет и GPS правит менеджер выезда — администратор, логист,
-- владелец или куратор выезда (dlight_private.responsibility_manager), а не только
-- администратор. Приёмка выезда (accept_trip_period) остаётся за администратором.
--
-- Тела функций не переписываются заново: в текущем определении ровно одна проверка
-- роли «только admin» заменяется на admin, logist, engineer. Проверка ответственности
-- в функциях остаётся и ограничивает доступ своими выездами. Сверке добавлена такая
-- же проверка на чтение, а деньги (plan_income, fact_cost) не администратору не отдаются.
do $migration$
declare
  v_fn regprocedure;
  v_def text;
  v_old constant text := 'require_role(array[''admin''])';
  v_new constant text := 'require_role(array[''admin'',''logist'',''engineer''])';
  v_count integer;
begin
  foreach v_fn in array array[
    'public.fin_gps_review_view(uuid)'::regprocedure,
    'public.fin_stay_decide(text,uuid,text,jsonb,jsonb,uuid[],text)'::regprocedure,
    'public.fin_stay_tasks_set(text,uuid,jsonb,text)'::regprocedure,
    'dlight_private.gps_edit(uuid,text,integer,jsonb,text,text)'::regprocedure,
    'dlight_private.gps_edit_result(uuid,text)'::regprocedure
  ] loop
    v_def := pg_get_functiondef(v_fn);
    v_count := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
    if v_count <> 1 then
      raise exception '%: ожидалась одна проверка «только admin», найдено %', v_fn, v_count;
    end if;
    if position('responsibility_manager' in v_def) = 0 then
      raise exception '%: нет проверки ответственности за выезд', v_fn;
    end if;
    v_def := replace(v_def, v_old, v_new);

    if v_fn = 'public.fin_gps_review_view(uuid)'::regprocedure then
      if position('v_settled := exists(' in v_def) = 0
         or position('''money'', case when v_draft ? ''error''' in v_def) = 0 then
        raise exception '%: не найдено место для проверки чтения или денег', v_fn;
      end if;
      v_def := replace(v_def, 'v_settled := exists(',
        'if not coalesce(dlight_private.responsibility_manager(''trip'', p_trip_id), false) then
    perform fin.raise_error(''forbidden'', ''Сверку видит менеджер выезда.'', ''trip_id'', ''42501'');
  end if;
  v_settled := exists(');
      v_def := replace(v_def, '''money'', case when v_draft ? ''error''',
        '''money'', case when fin.actor_role() <> ''admin'' then null when v_draft ? ''error''');
    end if;

    execute v_def;
  end loop;
end
$migration$;
