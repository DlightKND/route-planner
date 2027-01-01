-- Единая нумерация, шаг 2 (01.01.2027): сервер называет записи новыми номерами.
-- 1) public.entity_code_directory() — справочник номеров для интерфейса: id, вид записи, прежний номер
--    и новый номер любой заявки, задания и выезда. Сотрудник встречает номера в расчётах, проверках
--    и уведомлениях даже у записей, которых не видит в своих списках; названия и клиенты не отдаются.
-- 2) Тексты ошибок, подсказок, подписей и записей истории — с новым номером («Задание DLS-TSK-20/11/26-01»)
--    вместо «Задание №86». Меняются только строки текста; правила и расчёты те же.
--    Записи истории, сделанные до перехода, остаются с прежними номерами.
-- 3) fin.flow_snapshot кладёт code рядом с number, чтобы строки сравнения тарифов (fin.flow_quote)
--    подписывались новым номером; сохранённые ранее снимки подписываются прежним.

begin;

-- Один массив jsonb, а не набор строк: ответ RPC с набором строк обрезается на 1000 записях.
create or replace function public.entity_code_directory()
returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'number',x.number,'code',x.code)),'[]'::jsonb)
  from (
    select j.id,'job'::text kind,j.number,j.code from public.jobs j
    union all
    select o.id,'order',o.number,o.code from public.service_orders o
    union all
    select t.id,'trip',t.number,t.code from public.trips t
  ) x
  where coalesce(public.is_staff(),false)
$$;
comment on function public.entity_code_directory() is 'Номера заявок, заданий и выездов для интерфейса: id, вид, прежний номер, новый номер.';
revoke all on function public.entity_code_directory() from public, anon;
grant execute on function public.entity_code_directory() to authenticated;

-- dlight_private.accept_trip_period
CREATE OR REPLACE FUNCTION dlight_private.accept_trip_period(p_operation_id text, p_trip_id uuid, p_fact_nights integer, p_zero_tasks_confirmed uuid[], p_review_version text, p_return_local text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('trip_id', p_trip_id, 'fact_nights', p_fact_nights,
    'zero', to_jsonb(coalesce(p_zero_tasks_confirmed, '{}'::uuid[])));
  v_replay jsonb;
  v_trip public.trips;
  v_draft jsonb;
  v_zero uuid[];
  v_t jsonb;
  v_result jsonb;
begin
  v_payload := v_payload || jsonb_build_object('review_version',p_review_version);
  if p_return_local is not null then
    v_payload := v_payload || jsonb_build_object('return_local',p_return_local);
  end if;
  v_replay := fin.op_replay(p_operation_id, 'fin_trip_accept', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;
  select * into v_trip from public.trips where id = p_trip_id and deleted_at is null for update;
  if not found then
    perform fin.raise_error('not_found', 'Выезд не найден.', 'trip_id', 'P0002');
  end if;
  if not coalesce(dlight_private.responsibility_manager('trip', p_trip_id), false) then
    perform fin.raise_error('forbidden', 'Принимает только менеджер выезда.', 'trip_id', '42501');
  end if;
  if exists(select 1 from fin.trip_settlements where trip_id = p_trip_id) then
    perform fin.raise_error('trip_accepted', 'Выезд уже принят.', 'trip_id', '55000');
  end if;
  if v_trip.status not in ('finished', 'done') then
    perform fin.raise_error('wrong_status', 'Принять можно только завершённый выезд.', 'trip_id', '55000');
  end if;
  if fin.trip_mileage_state(v_trip)<>'ready' then
    perform fin.raise_error('fact_km_missing', 'Сначала проверьте и достройте GPS-трек либо укажите пробег по одометру.', 'fact_km', '55000');
  end if;
  if p_fact_nights is null or p_fact_nights < 0 or p_fact_nights > 366 then
    perform fin.raise_error('invalid_nights', 'Укажите число ночей.', 'fact_nights', '22023');
  end if;

  perform fin.assert_review_version(p_trip_id,p_review_version);
 if fin.gps_issues(p_trip_id)<>'[]'::jsonb then raise exception 'Сначала проверьте исправления дороги в GPS-записи.' using errcode='55000'; end if;
  perform fin.apply_gps_defaults(p_trip_id);
  v_draft := fin.trip_settlement_draft(p_trip_id, p_fact_nights,p_return_local);
  if (v_draft->>'stays_undecided')::integer > 0 then
    perform fin.raise_error('stays_undecided',
      format('Не решено стоянок: %s. Подтвердите или отклоните каждую.', v_draft->>'stays_undecided'), 'stays', '55000');
  end if;
  if exists(select from jsonb_array_elements(v_draft->'issues') i where i->>'kind'='missing_crew')
     or exists(select from jsonb_array_elements(v_draft->'tasks') t
       where (t->>'hours')::numeric>0 and jsonb_array_length(t->'people')=0) then
    perform fin.raise_error('missing_crew','Есть часы без исполнителей. Вернитесь к стоянкам и укажите состав.', 'crew','55000');
  end if;
  if jsonb_array_length(v_draft->'issues') > 0 then
    perform fin.raise_error('stays_unsplit',
      format('Стоянок без распределения по заданиям: %s.', jsonb_array_length(v_draft->'issues')), 'stays', '55000');
  end if;
  if (v_draft->>'task_count')::integer = 0 then
    perform fin.raise_error('no_tasks', 'У выезда нет заданий.', 'trip_id', '55000');
  end if;
  if p_fact_nights > (v_draft->>'fact_days')::integer then
    perform fin.raise_error('invalid_nights', 'Ночей не может быть больше, чем дней выезда.', 'fact_nights', '22023');
  end if;

  v_zero := coalesce(p_zero_tasks_confirmed, '{}'::uuid[]);
  for v_t in select value from jsonb_array_elements(v_draft->'tasks') loop
    if (v_t->>'hours')::numeric = 0 and not ((v_t->>'task_id')::uuid = any(v_zero)) then
      perform fin.raise_error('zero_task_unconfirmed',
        format('Задание %s без часов: подтвердите, что работ по нему не было.', coalesce((select o.code from public.service_orders o where o.id=(v_t->>'task_id')::uuid),'№'||(v_t->>'number'))),
        'zero_tasks_confirmed', '55000');
    end if;
  end loop;

  insert into fin.trip_settlements(trip_id, accepted_by, fact_period, fact_km, fact_days, fact_nights, people_count, rates, fact_cost,
    zero_tasks_confirmed)
  values (p_trip_id, v_uid, v_draft->'period', round(v_trip.fact_km, 2), (v_draft->>'fact_days')::integer, p_fact_nights,
    (v_draft->>'people_count')::integer, v_draft->'rates', v_draft->'fact_cost',
    array(select z from unnest(v_zero) z where exists(
      select 1 from jsonb_array_elements(v_draft->'tasks') t where (t->>'task_id')::uuid = z and (t->>'hours')::numeric = 0)));

  update fin.trip_settlements s set
    income_delta=coalesce(r.previous->'income_delta','{}'::jsonb),
    income_delta_reason=r.previous->>'income_delta_reason',
    revision=(r.previous->>'revision')::integer+1
    from fin.trip_rechecks r where r.trip_id=p_trip_id and s.trip_id=r.trip_id;
  delete from fin.trip_rechecks where trip_id=p_trip_id;
  insert into fin.task_presence(trip_id, task_id, profile_id, hours)
  select p_trip_id, split_part(e.key, '|', 1)::uuid, split_part(e.key, '|', 2)::uuid, round(e.value::numeric, 3)
  from jsonb_each_text(v_draft->'person_hours') e where e.value::numeric>0;

  update fin.trip_plans set state = 'closed'::fin.trip_plan_state, updated_at = now()
  where trip_id = p_trip_id and state <> 'closed'::fin.trip_plan_state;

  if v_trip.status = 'finished' then
    perform set_config('dlight.via_rpc', '1', true);
    update public.trips set status = 'done' where id = p_trip_id;
  end if;

  v_result := jsonb_build_object(
    'trip_id', p_trip_id,
    'status', 'done',
    'period', v_draft->'period', 'fact_days', v_draft->'fact_days',
    'fact_nights', p_fact_nights,
    'fact_cost', v_draft->'fact_cost',
    'tasks', (select coalesce(jsonb_agg(jsonb_build_object('task_id', t->'task_id', 'number', t->'number', 'title', t->'title', 'hours', t->'hours')), '[]'::jsonb)
              from jsonb_array_elements(v_draft->'tasks') t)
  );
  perform fin.log_audit('trip', p_trip_id, 'trip_accept', '', null, v_result);
  return fin.op_record(p_operation_id, 'fin_trip_accept', v_payload, v_result);
end
$function$;

-- dlight_private.trip_reopen
CREATE OR REPLACE FUNCTION dlight_private.trip_reopen(p_operation_id text, p_trip_id uuid, p_reason text, p_expected jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  uid uuid:=fin.require_role(array['admin']);
  reason text:=btrim(p_reason);
  payload jsonb:=jsonb_build_object('trip_id',p_trip_id,'reason',reason,'expected',p_expected);
  t public.trips;
  j public.jobs;
  settlement fin.trip_settlements;
  previous jsonb;
  preview jsonb;
  dep jsonb;
  result jsonb;
begin
  result:=fin.op_replay(p_operation_id,'fin_trip_reopen',payload);
  if result is not null then return result; end if;
  if length(coalesce(reason,'')) not between 5 and 1000 then
    raise exception 'Укажите причину возврата от 5 до 1000 символов.' using errcode='22023';
  end if;
  select * into t from public.trips where id=p_trip_id and deleted_at is null for update;
  if uid is null or not found or not coalesce(dlight_private.responsibility_manager('trip',p_trip_id),false) then
    raise exception 'Вернуть выезд может только менеджер выезда.' using errcode='42501';
  end if;
  -- Task closure takes the order lock before the settlement lock.
  perform 1 from public.service_orders o where o.id in
    (select r.task_id from fin.trip_task_rows(t.id) r) order by o.id for update;
  perform 1 from public.jobs x where x.id in
    (select r.job_id from fin.trip_task_rows(t.id) r join fin.task_closures c on c.task_id=r.task_id)
    order by x.id for update;
  select * into settlement from fin.trip_settlements where trip_id=t.id for update;
  preview:=dlight_private.trip_reopen_preview(t.id);
  if p_expected is distinct from preview then
    raise exception 'Состав выезда или расчёт изменился. Откройте возврат ещё раз.' using errcode='PT409';
  end if;
  -- The caller explicitly confirms the listed documents. Each transition
  -- goes through its existing business guards; the entire return is atomic.
  for dep in select value from jsonb_array_elements(preview->'jobs') loop
    select * into strict j from public.jobs where id=(dep->>'id')::uuid;
    if j.deleted_at is not null or not coalesce(dlight_private.responsibility_manager('job',j.id),false) then
      raise exception 'Нет доступа к заявке %.',j.code using errcode='42501';
    end if;
    if j.owner_id=uid and j.curator_id is distinct from uid then
      perform dlight_private.record_status_intervention('job',j.id,'in_progress',reason);
    end if;
    update public.jobs set status='in_progress' where id=j.id;
  end loop;
  for dep in select value from jsonb_array_elements(preview->'tasks') loop
    if dep->>'status'='cancelled' or not (dep->>'closed')::boolean then
      raise exception 'Сначала проверьте статус задания %.',coalesce((select o.code from public.service_orders o where o.id=(dep->>'id')::uuid),'№'||(dep->>'number')) using errcode='55000';
    end if;
    perform public.fin_task_reopen(gen_random_uuid()::text,(dep->>'id')::uuid,reason);
  end loop;

  previous:=jsonb_build_object('settlement',to_jsonb(settlement),'status',t.status,
    'presence',(select coalesce(jsonb_agg(h order by h.task_id,h.profile_id),'[]') from fin.task_presence h where h.trip_id=t.id),
    'tasks',preview->'tasks','jobs',preview->'jobs');
  if settlement.trip_id is not null then
    insert into fin.trip_rechecks(trip_id,previous) values(t.id,to_jsonb(settlement));
  end if;
  delete from fin.task_presence where trip_id=t.id;
  delete from fin.trip_settlements where trip_id=t.id;
  -- Invalidate any task fact editor that was open during the return. Work
  -- allocations remain editable after acceptance and are never erased.
  insert into fin.task_fact_state as f(task_id,revision)
    select distinct r.task_id,1 from fin.trip_task_rows(t.id) r
    on conflict(task_id) do update set revision=f.revision+1;
  if t.status='done' and t.owner_id=uid and t.curator_id is distinct from uid then
    perform dlight_private.record_status_intervention('trip',t.id,'finished',reason);
  end if;
  perform set_config('dlight.via_rpc','1',true);
  perform set_config('dlight.change_reason',reason,true);
  update public.trips set status='finished',workbench_revision=workbench_revision+1 where id=t.id;
  result:=jsonb_build_object('trip_id',t.id,'status','finished','tasks',preview->'tasks','jobs',preview->'jobs');
  perform fin.log_audit('trip',t.id,'trip_reopen',reason,previous,result);
  return fin.op_record(p_operation_id,'fin_trip_reopen',payload,result);
end $function$;

-- fin.check_task_hours_before_close
CREATE OR REPLACE FUNCTION fin.check_task_hours_before_close()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare n text;
begin
  select t.code into n from public.trips t
    join fin.work_facts w on w.trip_id=t.id join fin.work_fact_hours h on h.work_fact_id=w.id
    left join fin.task_presence p on p.trip_id=t.id and p.task_id=w.task_id and p.profile_id=h.profile_id
    where w.task_id=new.task_id
    group by t.id,t.number,t.code,h.profile_id,p.hours having sum(h.hours)>coalesce(p.hours,0)
    order by t.number limit 1;
  if found then
    raise exception 'В выезде % распределено больше часов, чем подтверждено. Исправьте часы работ.',n using errcode='55000';
  end if;
  return new;
end $function$;

-- fin.flow_assert_trip
CREATE OR REPLACE FUNCTION fin.flow_assert_trip(tid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare bad text;
begin
 perform 1 from public.service_orders where id in (select fin.flow_members(tid)) order by id for update;
 select o.code into bad from fin.flow_members(tid) x(id)
 join public.service_orders o on o.id=x.id left join public.jobs j on j.id=o.job_id
 where o.status<>'in_progress' or o.lead_engineer is null or j.status is distinct from 'in_progress' or j.deleted_at is not null
 order by o.number limit 1;
 if found then raise exception 'Проверьте состав выезда. Задание % и его заявка должны быть в работе',bad; end if;
end $function$;

-- fin.flow_close_issue
CREATE OR REPLACE FUNCTION fin.flow_close_issue(jid uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select coalesce(
  (select 'Сначала закройте задание '||o.code from public.service_orders o
   where o.job_id=jid and o.status not in ('completed','cancelled') order by o.number limit 1),
  (select 'Сначала примите выезд '||t.code from public.service_orders o
   cross join lateral fin.flow_trips(o.id) x(id) join public.trips t on t.id=x.id
   where o.job_id=jid and t.deleted_at is null and t.status<>'cancelled'
     and (t.status<>'done' or not exists(select from fin.trip_settlements s where s.trip_id=t.id))
   order by t.number limit 1))
$function$;

-- fin.flow_job_guard
CREATE OR REPLACE FUNCTION fin.flow_job_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare issue text;
begin
 if new.status='in_progress' and (tg_op='INSERT' or old.status is distinct from new.status) then
   perform fin.flow_baseline(new.id);
 elsif tg_op='UPDATE' and (new.status is distinct from old.status or new.deleted_at is distinct from old.deleted_at) then
   if new.status='done' then
     issue:=fin.flow_close_issue(new.id);
     if issue is not null then raise exception '%',issue; end if;
   end if;
   if (new.status in ('open','planned','cancelled') or new.deleted_at is not null)
    and exists(select from public.service_orders o where o.job_id=new.id and o.status in ('in_progress','paused','review')) then
    raise exception 'Сначала завершите начатые задания заявки %',new.code;
   end if;
 end if;
 return new;
end $function$;

-- fin.flow_live_terms
CREATE OR REPLACE FUNCTION fin.flow_live_terms(p_kind fin.terms_scope_kind, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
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
      v_parent := fin.flow_live_terms('job'::fin.terms_scope_kind, v_job_id);
      v_inh_warranty := coalesce((v_parent->>'warranty')::boolean, false);
      v_inh_warranty_source := v_parent->>'warranty_source';
      v_inh_payer_id := nullif(v_parent->>'payer_profile_id', '')::uuid;
      v_inh_payer_source := v_parent->>'payer_source';
      v_inh_special_rate := nullif(v_parent->>'special_rate', '')::numeric;
      v_inh_special_source := v_parent->>'special_rate_source';
      v_origin_label := 'Из заявки ' || coalesce(to_jsonb(v_job)->>'code', v_task.code, '—');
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
    v_parent := fin.flow_live_terms('task'::fin.terms_scope_kind, v_task_id);
    v_inh_warranty := coalesce((v_parent->>'warranty')::boolean, false);
    v_inh_warranty_source := v_parent->>'warranty_source';
    v_inh_payer_id := nullif(v_parent->>'payer_profile_id', '')::uuid;
    v_inh_payer_source := v_parent->>'payer_source';
    v_inh_special_rate := nullif(v_parent->>'special_rate', '')::numeric;
    v_inh_special_source := v_parent->>'special_rate_source';
    v_origin_label := 'Из задания ' || coalesce(v_task.code, '—');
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
$function$;

-- fin.flow_order_guard
CREATE OR REPLACE FUNCTION fin.flow_order_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j public.jobs; busy text;
begin
 if tg_op='UPDATE' and old.status=new.status and old.job_id is not distinct from new.job_id
    and old.lead_engineer is not distinct from new.lead_engineer then return new; end if;
 if tg_op='UPDATE' and old.job_id is not null and old.job_id is distinct from new.job_id and
    (old.status not in ('assigned','draft') or exists(select from fin.flow_trips(old.id))) then
    raise exception 'Нельзя перенести начатое или связанное задание в другую заявку';
 end if;
 if new.job_id is not null then
   select * into j from public.jobs where id=new.job_id and deleted_at is null for update;
   if (not found or j.status in ('done','cancelled')) and new.status not in ('completed','cancelled') then
     raise exception 'Заявка закрыта или недоступна. Сначала откройте заявку';
   end if;
 end if;
 if new.status<>'in_progress' or new.lead_engineer is null then
   perform 1 from public.trips where id in (select fin.flow_trips(new.id)) order by id for update;
   select t.code into busy from fin.flow_trips(new.id) x(id) join public.trips t on t.id=x.id
     where t.status='in_progress' and t.deleted_at is null limit 1;
   if found then raise exception 'Задание % обязательно для активного выезда %. Сначала завершите маршрут или измените состав',new.code,busy; end if;
 end if;
 if new.status='in_progress' then
   if j.id is null or new.lead_engineer is null or new.date_from is null or new.date_to is null
     or not exists(select from fin.task_works where task_id=new.id) then
     raise exception 'Задание % требует заявку, ответственного, период и работы',new.code;
   end if;
   if j.status<>'in_progress' then
     update public.jobs set status='in_progress' where id=j.id;
   end if;
   perform fin.flow_pin_task(new.id);
 elsif new.status='completed' and not exists(select from fin.task_closures where task_id=new.id) then
   raise exception 'Закрывайте задание через приёмку факта';
 end if;
 return new;
end $function$;

-- fin.flow_quote
CREATE OR REPLACE FUNCTION fin.flow_quote(s jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('total',s#>'{plan,income}','cost',s#>'{plan,cost}',
   'rows',coalesce((select jsonb_agg(a order by a->>'key') from (
    select jsonb_build_object('key','w'||(w->>'id'),'label',coalesce(o->>'code','№'||(o->>'number'))||' · '||(w->>'title'),
      'qty',(w->>'plan_man_hours')::numeric,'unit','ч','amount',w->'plan_revenue') a
     from jsonb_array_elements(s->'tasks') o cross join lateral jsonb_array_elements(nullif(o->'works','null')) w
    union all
    select jsonb_build_object('key','m'||(o->>'id'),'label',coalesce(o->>'code','№'||(o->>'number'))||' · Материалы','amount',o#>'{plan,materials_sale}')
     from jsonb_array_elements(s->'tasks') o where (o#>>'{plan,materials_sale}')::numeric>0
    union all
    select jsonb_build_object('key',(c->>'id')||k,'label','Выезд '||coalesce(c->>'code','№'||(c->>'number'))||' · '||coalesce(o->>'code','№'||(o->>'number'))||' · '||label,
      'amount',c->k,'qty',qty,'unit',unit)
     from jsonb_array_elements(s->'tasks') o cross join lateral jsonb_array_elements(nullif(o->'circles','null')) c
     cross join lateral (values('income_km','Дорога',(c->>'route_km')::numeric,'км'),
       ('income_per_diem','Суточные',(c->>'days')::numeric*(c->>'people_count')::numeric,'дн.'),
       ('income_lodging','Ночлег',(c->>'nights')::numeric*(c->>'people_count')::numeric,'ноч.')) a(k,label,qty,unit)
     where qty>0
   ) lines),'[]'::jsonb))
$function$;

-- fin.flow_snapshot
CREATE OR REPLACE FUNCTION fin.flow_snapshot(jid uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('terms',fin.resolve_terms('job',jid),
   'plan',fin.request_plan_fact(jid)->'plan',
   'tasks',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'number',o.number,'code',o.code,'status',o.status,
     'title',o.title,'revision',o.revision,'terms',fin.resolve_terms('task',o.id),
     'plan',coalesce(cl.result->'plan',fin.task_economics(o.id)->'plan'),
     'works',(select jsonb_agg(fin.work_plan(w.id) order by w.id) from fin.task_works w where w.task_id=o.id),
     'materials',(select jsonb_agg(to_jsonb(m) order by m.id) from fin.task_materials m where m.task_id=o.id),
     'circles',(select jsonb_agg((to_jsonb(c)-'layout_pieces'-'updated_at')||
       jsonb_build_object('number',t.number,'code',t.code,'status',t.status,'accepted',s.trip_id is not null,
         'works',(select jsonb_agg(cw.work_id order by cw.work_id) from fin.trip_circle_works cw where cw.circle_id=c.id))
       order by c.id) from fin.trip_circles c join public.trips t on t.id=c.trip_id
       left join fin.trip_settlements s on s.trip_id=t.id
       where c.task_id=o.id and c.state<>'cancelled' and t.deleted_at is null and t.status<>'cancelled'))
     order by o.number,o.id) from public.service_orders o left join fin.task_closures cl on cl.task_id=o.id
     where o.job_id=jid and o.status<>'cancelled'),'[]'::jsonb))
$function$;

-- fin.release_work
CREATE OR REPLACE FUNCTION fin.release_work(tid uuid, decisions jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare a public.service_orders; w fin.task_works; calc jsonb; opt jsonb; base numeric; amt numeric; qty numeric;
 extra numeric; paid numeric; rate numeric; payer text; reason text; root uuid; mats jsonb;
begin
 select * into strict a from public.service_orders where id=tid;
 if a.equipment_id is null then raise exception 'Укажите технику задания'; end if;
 perform 1 from public.jobs where id=a.job_id for update;
 for w in select * from fin.task_works where task_id=tid order by id for update loop
   if w.status='done' then
     -- A zero-hour completion still earns its budget, without creating any hours.
     if not exists(select from fin.work_facts where work_id=w.id) then
       insert into fin.work_facts(task_id,work_id,updated_by) values(tid,w.id,auth.uid());
     end if;
     continue;
   end if;
   if a.job_id is null then raise exception 'Для переноса незавершённой работы требуется заявка'; end if;
   calc:=fin.work_settlement(w.id); opt:=decisions->w.id::text;
   base:=(calc->>'remaining')::numeric;
   if opt ? 'base' and (opt->>'base')::numeric<>base then raise exception 'План изменился. Загрузите задание заново'; end if;
   qty:=round(coalesce((opt->>'hours')::numeric,base),3);
   if qty<=0 or qty>=10000000 then raise exception 'Переоценка объёма · укажите оставшиеся чел·ч для «%»',w.title; end if;
   payer:=case when qty>base then opt->>'payer' end; reason:=nullif(btrim(opt->>'reason'),'');
   if qty>base and coalesce(payer,'') not in ('own','client') then raise exception 'Выберите плательщика для «%»',w.title; end if;
   if (payer='client' or qty<base) and reason is null then raise exception 'Укажите причину изменения объёма для «%»',w.title; end if;
   rate:=(calc->>'rate')::numeric;
   amt:=greatest(0,(calc->>'price')::numeric-(calc->>'income')::numeric);
   extra:=greatest(0,qty-base);
   paid:=case when qty<base then least(amt,round(qty*rate,2)) else amt end;
   select coalesce(jsonb_agg(to_jsonb(m)||jsonb_build_object('qty_plan',left_qty)) filter(where left_qty>0),'[]') into mats
    from fin.task_materials m cross join lateral (
     select m.qty_plan-coalesce(sum(u.qty),0) left_qty from fin.material_usage u where u.material_id=m.id
    ) s where m.work_id=w.id;
   root:=coalesce((select root_id from fin.work_carry where target_id=w.id),w.id);
   insert into fin.work_carry(source_id,root_id,job_id,equipment_id,hours,crew,bill,rate,base_hours,base_bill,payer,reason,materials,terms)
    values(w.id,root,a.job_id,a.equipment_id,qty,w.crew_size,paid+case when payer='client' then round(extra*rate,2) else 0 end,
      rate,least(qty,base),paid,payer,reason,mats,fin.resolve_terms('work',w.id));
   insert into fin.carry_history(root_id,job_id,note) values(root,a.job_id,
    concat(a.code,' · остаток ',qty,' чел·ч',case payer when 'own' then ' · за свой счёт' when 'client' then ' · согласовано с клиентом' else '' end,
    case when reason is not null then ' · '||reason else '' end));
 end loop;
end $function$;

-- fin.resolve_circle_terms
CREATE OR REPLACE FUNCTION fin.resolve_circle_terms(p_task_id uuid, p_work_ids uuid[], p_circle_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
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
  v_task_terms := fin.flow_live_terms('task'::fin.terms_scope_kind, p_task_id);

  if p_circle_id is not null then
    select * into v_local from fin.payment_terms
    where scope_kind = 'circle'::fin.terms_scope_kind and scope_id = p_circle_id;
    v_has_local := found;
  end if;

  foreach v_w_id in array coalesce(p_work_ids, array[]::uuid[]) loop
    v_w_terms := fin.flow_live_terms('work'::fin.terms_scope_kind, v_w_id);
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
    v_origin_label := 'Из задания ' || coalesce(v_task.code, '—');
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
$function$;

-- fin.return_carry
CREATE OR REPLACE FUNCTION fin.return_carry()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c fin.work_carry;
begin
 select * into c from fin.work_carry where target_id=old.id for update;
 if not found then return old; end if;
 perform 1 from public.jobs where id=c.job_id for update;
 if fin.work_has_fact(old.id) or exists(select from fin.material_usage where work_id=old.id) then
   raise exception 'Нельзя вернуть остаток с принятым фактом';
 end if;
 update fin.work_carry set target_id=null where source_id=c.source_id;
 delete from fin.flow_rates where scope_kind='work' and scope_id=old.id;
 insert into fin.carry_history(root_id,job_id,note)
 values(c.root_id,c.job_id,'Возврат из '||(select code from public.service_orders where id=old.task_id)||' · '||c.hours||' чел·ч');
 return old;
end $function$;

-- fin.take_carry
CREATE OR REPLACE FUNCTION fin.take_carry()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c fin.work_carry; w fin.task_works; wid uuid; pos integer:=0;
begin
 if new.job_id is null then return new; end if;
 perform 1 from public.jobs where id=new.job_id for update;
 for c in select * from fin.work_carry where job_id=new.job_id and equipment_id=new.equipment_id
       and off_at is null and target_id is null order by source_id for update loop
   select * into strict w from fin.task_works where id=c.source_id;
   pos:=pos+1;
   insert into fin.task_works(task_id,catalog_id,title,labor_hours,crew_size,norm_hours,position,updated_by)
   values(new.id,w.catalog_id,w.title,c.hours,c.crew,greatest(.001,round(c.hours/c.crew,3)),pos,auth.uid()) returning id into wid;
   insert into fin.task_work_crew(work_id,profile_id) select wid,p from unnest(fin.task_participants(new.id)) p limit c.crew;
   insert into fin.task_materials(task_id,work_id,stock_id,title,unit,qty_plan,sale_price,unit_cost,updated_by,carry_material_id)
    select new.id,wid,s.id,m.title,m.unit,m.qty_plan,m.sale_price,m.unit_cost,auth.uid(),m.id
     from jsonb_populate_recordset(null::fin.task_materials,c.materials) m left join public.stock_catalog s on s.id=m.stock_id;
   update fin.work_carry set target_id=wid where source_id=c.source_id;
   insert into fin.flow_rates(scope_kind,scope_id,terms) values('work',wid,c.terms||jsonb_build_object('scope_id',wid,'effective_work_rate',c.rate))
    on conflict(scope_kind,scope_id) do update set terms=excluded.terms;
   insert into fin.work_plan_rates(work_id,work_rate,labor_cost) values(wid,c.rate,coalesce((fin.current_cost_rates()).labor_cost,0))
    on conflict(work_id) do update set work_rate=excluded.work_rate;
   insert into fin.carry_history(root_id,job_id,note) values(c.root_id,c.job_id,'Передана в '||new.code||' · '||c.hours||' чел·ч');
 end loop;
 return new;
end $function$;

-- public.fin_launch_group
CREATE OR REPLACE FUNCTION public.fin_launch_group(p_trip uuid, p_token text DEFAULT NULL::text, p_assignments jsonb DEFAULT '{}'::jsonb, p_reason text DEFAULT ''::text, p_operation_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=fin.require_role(array['admin','logist','engineer']);
 t public.trips; o public.service_orders; j public.jobs; dep fin.flow_departures;
 payload jsonb:=jsonb_build_array(p_trip,p_token,p_assignments,p_reason);
 tasks jsonb:='[]'; jobs jsonb:='[]'; crew jsonb; problems text[]:='{}';
 needs_reason boolean; mgr boolean; rev int; token text; lead uuid; res jsonb; v text; n int:=0;
begin
 select * into t from public.trips where id=p_trip and deleted_at is null for update;
 if not found or not coalesce(dlight_private.responsibility_access('trip',p_trip),false) then raise exception 'Выезд недоступен'; end if;
 if p_operation_id is not null then
   res:=fin.op_replay(p_operation_id,'fin_launch_group',payload);
   if res is not null then return res; end if;
   if p_token is null then raise exception 'Сначала проверьте состав'; end if;
 end if;
 if t.status not in ('planned','assigned') then raise exception 'Выезд уже запущен или закрыт'; end if;
 select * into dep from fin.flow_departures where trip_id=p_trip and vehicle_id=t.vehicle_id for update;
 select revision into rev from fin.trip_plans where trip_id=p_trip for update;
 perform 1 from public.vehicles where id=t.vehicle_id for update;
 perform 1 from fin.trip_circles where trip_id=t.id order by id for update;
 perform 1 from fin.task_works where task_id in (select fin.flow_members(p_trip)) order by id for update;
 if exists(select from fin.trip_circles where trip_id=t.id and state='draft' and route_km<=0) then
    problems:=array_append(problems,'Проверьте расстояние и маршрут каждого круга во вкладке «План/факт»');
 end if;
 needs_reason:=coalesce(t.owner_id=uid and t.curator_id is distinct from uid,false);
 if exists(select from fin.flow_members(p_trip)) then
   if t.vehicle_id is null then problems:=array_append(problems,'Выберите автомобиль'); end if;
   if t.date_from is null or t.date_to is null then problems:=array_append(problems,'Заполните даты выезда'); end if;
   if cardinality(fin.trip_crew(t))=0 then problems:=array_append(problems,'Назначьте команду выезда'); end if;
   if coalesce((t.route_plan->>'km')::numeric,(select route_km_snapshot from fin.trip_plans where trip_id=p_trip),0)<=0 then
     problems:=array_append(problems,'Рассчитайте маршрут выезда'); end if;
 end if;
 if exists(select from public.trips b where b.id<>t.id and b.vehicle_id=t.vehicle_id and b.status='in_progress' and b.deleted_at is null) then
   problems:=array_append(problems,'Автомобиль уже в активном выезде');
 end if;
 for j in select * from public.jobs where id in (select job_id from public.service_orders where id in (select fin.flow_members(p_trip))) order by id for update loop
   jobs:=jobs||jsonb_build_object('id',j.id,'number',j.number,'status',j.status,
     'other',(select coalesce(jsonb_agg(number order by number),'[]') from public.service_orders
     where job_id=j.id and id not in (select fin.flow_members(p_trip)) and status in ('draft','assigned') and dlight_private.order_access(id)));
   if j.deleted_at is not null or j.status in ('cancelled','done') then problems:=array_append(problems,'Закрытая заявка '||j.code); end if;
   if j.owner_id=uid and j.curator_id is distinct from uid and j.status<>'in_progress' then needs_reason:=true; end if;
 end loop;
 for o in select * from public.service_orders where id in (select fin.flow_members(p_trip)) order by id for update loop
   mgr:=coalesce(dlight_private.responsibility_manager('order',o.id),false);
   if o.job_id is null then problems:=array_append(problems,'Нужна заявка для задания '||o.code); end if;
   if o.status in ('cancelled','completed','review') then problems:=array_append(problems,'Проверьте статус задания '||o.code); end if;
   if o.date_from is null or o.date_to is null then problems:=array_append(problems,'Заполните период задания '||o.code); end if;
   if not exists(select from fin.task_works where task_id=o.id and status='planned') then problems:=array_append(problems,'Добавьте работы в задание '||o.code); end if;
   if not mgr and (o.status='draft' or o.lead_engineer is null or not coalesce(dlight_private.order_access(o.id),false)) then
     problems:=array_append(problems,'Задание '||o.code||' должен подготовить диспетчер');
   end if;
   if o.status<>'in_progress' then
     n:=n+1;
     if o.owner_id=uid and o.curator_id is distinct from uid then needs_reason:=true; end if;
   end if;
   tasks:=tasks||jsonb_build_object('id',o.id,'number',o.number,'job_id',o.job_id,'title',o.title,'status',o.status,
     'revision',o.revision,'lead',o.lead_engineer,'can_assign',mgr,
     'person',(select full_name from public.profiles where id=o.lead_engineer));
 end loop;
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',full_name) order by full_name,id),'[]') into crew
 from public.profiles where active and id=any(fin.trip_crew(t));
 token:=md5(jsonb_build_array(jobs,tasks,rev,t.workbench_revision,t.vehicle_id,dep.departed_at,crew,
   (select jsonb_agg(jsonb_build_array(id,revision,state) order by id) from fin.trip_circles where trip_id=p_trip),
   (select jsonb_agg(jsonb_build_array(w.id,w.revision,w.status) order by w.id) from fin.task_works w where w.task_id in (select fin.flow_members(p_trip))),
   (select jsonb_agg(jsonb_build_array(id,revision) order by id) from fin.tariff_profiles),
   (select jsonb_agg(jsonb_build_array(id,revision) order by id) from fin.payment_terms where scope_id in
    (select fin.flow_members(p_trip) union select job_id from public.service_orders where id in (select fin.flow_members(p_trip)))))::text);
 if p_operation_id is null then
   return jsonb_build_object('token',token,'number',t.number,'jobs',jobs,'tasks',tasks,'count',n,'crew',crew,
     'vehicle',coalesce((select nullif(concat_ws(' · ',nullif(name,''),nullif(plate,'')),'') from public.vehicles where id=t.vehicle_id),t.vehicle_label),'revision',rev,
     'problems',problems,'needs_reason',needs_reason,'departed',dep.departed_at);
 end if;
 if p_token is distinct from token then raise exception 'Состав изменён другим диспетчером. Откройте проверку заново' using errcode='40001'; end if;
 if cardinality(problems)>0 then raise exception '%',array_to_string(problems,' · '); end if;
 if needs_reason and length(btrim(coalesce(p_reason,'')))<5 then raise exception 'Укажите причину вмешательства'; end if;
 for o in select * from public.service_orders where id in (select fin.flow_members(p_trip)) order by id loop
   if o.lead_engineer is null then
     lead:=(p_assignments->>o.id::text)::uuid;
     if not coalesce(lead=any(fin.trip_crew(t)),false) or not exists(select from public.profiles where id=lead and active)
       or not coalesce(dlight_private.responsibility_manager('order',o.id),false) then raise exception 'Выберите ответственного за задание %',o.code; end if;
     insert into public.service_order_history(order_id,actor_id,reason,snapshot)
       values(o.id,uid,'Назначение при запуске выезда '||t.code,dlight_private.order_snapshot(o.id));
     update public.service_orders set lead_engineer=lead,engineer_ids=case when lead=any(engineer_ids) then engineer_ids else array_append(engineer_ids,lead) end,
       revision=revision+1,updated_at=now() where id=o.id returning * into o;
   end if;
   if o.status='draft' then o.revision:=dlight_private.order_transition(o.id,o.revision,'assigned',p_reason); end if;
   if o.status<>'in_progress' then perform dlight_private.order_transition(o.id,o.revision,'in_progress',p_reason); end if;
 end loop;
 perform fin.flow_assert_trip(p_trip);
 if dep.departed_at is not null then update public.trips set started_at=dep.departed_at where id=p_trip; end if;
 if t.owner_id=uid and t.curator_id is distinct from uid then
   perform dlight_private.record_status_intervention('trip',p_trip,'in_progress',p_reason);
 end if;
 -- A missing link, failed route validation or stale revision aborts every transition.
 v:=public.trip_start(p_trip);
 if v is distinct from 'started' then raise exception 'Запуск отклонён. Обновите выезд'; end if;
 return fin.op_record(p_operation_id,'fin_launch_group',payload,jsonb_build_object('status',v,'count',n));
end $function$;

-- public.fin_task_reopen
CREATE OR REPLACE FUNCTION public.fin_task_reopen(p_operation_id text, p_task_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('task_id', p_task_id, 'reason', p_reason);
  v_replay jsonb;
  v_task public.service_orders;
  v_closure fin.task_closures;
  v_result jsonb;
begin
  v_replay := fin.op_replay(p_operation_id, 'fin_task_reopen', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;
  if length(btrim(coalesce(p_reason, ''))) = 0 then
    perform fin.raise_error('reason_required', 'Укажите причину переоткрытия.', 'reason', '22023');
  end if;
  select * into v_task from public.service_orders where id = p_task_id for update;
  if not found then
    perform fin.raise_error('not_found', 'Задание не найдено.', 'task_id', 'P0002');
  end if;
  if not coalesce(dlight_private.responsibility_manager('order', p_task_id), false) then
    perform fin.raise_error('forbidden', 'Переоткрывает менеджер задания.', 'task_id', '42501');
  end if;
  select * into v_closure from fin.task_closures where task_id = p_task_id for update;
  if not found then
    perform fin.raise_error('task_not_closed', 'Задание не закрыто.', 'task_id', '55000');
  end if;
  perform 1 from public.jobs where id=v_task.job_id for update;
  if exists(select from fin.work_carry c join fin.task_works w on w.id=c.source_id where w.task_id=p_task_id and (c.target_id is not null or c.off_at is not null)) then
    raise exception 'Остаток уже списан или передан в другое задание';
  end if;
  with removed as (delete from fin.work_carry c using fin.task_works w where c.source_id=w.id and w.task_id=p_task_id returning c.*)
  insert into fin.carry_history(root_id,job_id,note) select root_id,job_id,'Переоткрытие '||v_task.code||' · остаток отозван' from removed;
  delete from fin.task_closures where task_id = p_task_id;
  insert into fin.task_fact_state as s(task_id,revision) values (p_task_id,1)
    on conflict(task_id) do update set revision = s.revision+1;
  if v_task.status = 'completed' then
    insert into public.service_order_history(order_id, actor_id, reason, snapshot)
    values (p_task_id, v_uid, 'Статус: completed → review · переоткрытие · ' || btrim(p_reason), dlight_private.order_snapshot(p_task_id));
    update public.service_orders set status = 'review', revision = revision + 1, updated_at = now() where id = p_task_id;
  end if;
  v_result := jsonb_build_object('task_id', p_task_id, 'closed', false);
  perform fin.log_audit('task', p_task_id, 'task_reopen', btrim(p_reason), jsonb_build_object('closure', to_jsonb(v_closure)), v_result);
  return fin.op_record(p_operation_id, 'fin_task_reopen', v_payload, v_result);
end
$function$;

-- public.fin_terms_read
CREATE OR REPLACE FUNCTION public.fin_terms_read(p_scope_kind text, p_scope_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      select o.id, o.number, o.code, o.title
      from public.service_orders o
      where o.job_id = p_scope_id
      order by o.number, o.id
    loop
      v_child := fin.resolve_terms('task'::fin.terms_scope_kind, v_task_row.id);
      if coalesce((v_child->>'is_overridden')::boolean, false) then
        v_exceptions := v_exceptions || jsonb_build_array(jsonb_build_object(
          'scope_kind', 'task',
          'scope_id', v_task_row.id,
          'label', 'Задание ' || v_task_row.code,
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
            'label', 'Задание ' || v_task_row.code || ' · ' || coalesce(v_work_row.title, 'Работа'),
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
    'editable', v_editable and
   case when v_kind='job' then v_status not in ('done','cancelled')
     when v_kind='circle' then not exists(
       select from fin.trip_circles c join public.service_orders o on o.id=c.task_id
       join public.jobs j on j.id=o.job_id where c.id=p_scope_id
       and (o.status in ('review','completed','cancelled') or j.status in ('done','cancelled')))
     else v_status in ('assigned','draft') and not coalesce((v_resolved->>'locked')::boolean,false)
       and not exists(select from public.service_orders o join public.jobs j on j.id=o.job_id
         where o.id=v_access_id and j.status in ('done','cancelled'))
   end,
    'hide_money', v_role = 'engineer',
    'profiles', v_profiles,
    'exceptions', v_exceptions
  );
end
$function$;

-- public.soft_delete_client
CREATE OR REPLACE FUNCTION public.soft_delete_client(p_id uuid)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare ts timestamptz := clock_timestamp(); blockers text;
begin
  if coalesce(public.user_role(),'') not in ('admin','logist') then
    raise exception 'Недостаточно прав для удаления';
  end if;
  select string_agg(o.code, ', ' order by a.number) into blockers from public.client_active_tasks(p_id) a join public.service_orders o on o.id=a.id;
  if blockers is not null then
    raise exception 'У клиента активные задания: %. Отмените или завершите их.', blockers;
  end if;
  update clients   set deleted_at = ts where id = p_id       and deleted_at is null;
  update equipment set deleted_at = ts where client_id = p_id and deleted_at is null;
  update jobs      set deleted_at = ts where client_id = p_id and deleted_at is null;
  return ts;
end; $function$;

-- public.soft_delete_equipment
CREATE OR REPLACE FUNCTION public.soft_delete_equipment(p_id uuid)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare ts timestamptz := clock_timestamp(); blockers text;
begin
  if coalesce(public.user_role(),'') not in ('admin','logist') then
    raise exception 'Недостаточно прав для удаления';
  end if;
  select string_agg(j.code, ', ' order by j.number) into blockers
    from jobs j
   where j.equipment_id=p_id and j.deleted_at is null and j.status not in ('done','cancelled');
  if blockers is not null then
    raise exception 'На технику открыты заявки: %. Закройте или отмените их.', blockers;
  end if;
  update equipment set deleted_at = ts where id = p_id and deleted_at is null;
  return ts;
end; $function$;

commit;
