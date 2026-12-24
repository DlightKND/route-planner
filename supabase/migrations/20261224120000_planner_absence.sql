-- События в графике, этап 2: отсутствие (п. 24 и 28).
-- Отсутствие — рабочий день человека, закрытый с причиной (отпуск, больничный, отгул, другое),
-- или конец дня раньше обычного («отсутствие с 12:00»). Закрытый день уже не даёт фонда
-- и не занимается автоматикой: planner_window возвращает пустое окно, как у выходного.
-- Прежние часы дня хранятся в absence_prev и возвращаются, когда отсутствие снимают.
-- Инженер отсутствие не ставит, а запрашивает (proposed_absence); администратор подтверждает
-- или отклоняет. Пишется всё одной функцией public.planner_absence_apply.

alter table public.staff_day
 add column absence text check (absence in ('vacation','sick','dayoff','other')),
 add column absence_prev jsonb check (absence_prev is null or jsonb_typeof(absence_prev)='object'),
 add column proposed_absence text check (proposed_absence in ('vacation','sick','dayoff','other')),
 add constraint staff_day_absence_prev check ((absence is null)=(absence_prev is null));

-- Инженер по-прежнему может только запросить изменение своего дня: новый конец дня
-- или отсутствие. Отменить можно только свой запрос.
create or replace function public.guard_staff_day() returns trigger
language plpgsql security definer set search_path to 'public','pg_temp' as $$
begin
  if public.is_money_manager() then return new; end if;
  if auth.uid()<>new.engineer then raise exception 'Недостаточно прав'; end if;
  if tg_op='UPDATE' and (new.start_h is distinct from old.start_h or new.end_h is distinct from old.end_h or new.tol_h is distinct from old.tol_h
     or new.absence is distinct from old.absence or new.absence_prev is distinct from old.absence_prev) then
    raise exception 'Инженер может только запросить изменение дня'; end if;
  if tg_op='INSERT' and (new.start_h is not null or new.end_h is not null or new.tol_h is not null or new.absence is not null or new.absence_prev is not null) then
    raise exception 'Инженер может только запросить изменение дня'; end if;
  if new.proposed_end_h is null and new.proposed_absence is null then
    if tg_op='UPDATE' and old.proposed_by=auth.uid() then new.proposed_by:=null;new.proposed_at:=null;return new; end if;
    raise exception 'Некорректное предложение';
  end if;
  if new.proposed_by is distinct from auth.uid() then raise exception 'Некорректное предложение'; end if;
  new.proposed_at=coalesce(new.proposed_at,now()); return new;
end $$;

-- День в ответе и в истории: все поля строки, кроме ключа; null — строки нет.
create function dlight_private.staff_day_state(r public.staff_day) returns jsonb
language sql immutable set search_path='' as $$
 select case when r.engineer is null then null else to_jsonb(r)-'engineer'-'date' end
$$;

-- Изменение отсутствия одной операцией. Каждое изменение — человек и диапазон дат:
--  set     — отметить отсутствие (администратор); from_h — только на один день: отсутствие с этого часа;
--  clear   — снять отсутствие, вернуть прежние часы дня (администратор);
--  request — запросить отсутствие себе; from_h — как у set;
--  cancel  — отменить свой запрос; decline — отклонить запрос (администратор);
--  accept  — подтвердить запрос (администратор);
--  restore — вернуть день к состоянию row, если сейчас он такой, как expected (отмена и повтор).
-- Отсутствие ставится только на рабочие дни. Повтор той же операции возвращает её прежний результат.
create function dlight_private.planner_absence_apply(p_operation uuid,p_changes jsonb,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 me uuid:=auth.uid(); role text:=public.user_role(); manager boolean; payload text; operation public.planner_operations;
 cfg jsonb; change jsonb; action text; person uuid; d date; d_from date; d_to date; v_reason text; v_from numeric;
 cur public.staff_day; saved public.staff_day; existed boolean; base jsonb; ns numeric; ne numeric; touched integer;
 days jsonb:='[]'; target jsonb; expected jsonb; state jsonb;
begin
 if me is null or role is null then raise exception 'Нужно войти в приложение'; end if;
 if p_operation is null or jsonb_typeof(p_changes) is distinct from 'array' or jsonb_array_length(p_changes) not between 1 and 100 then raise exception 'Некорректное изменение графика'; end if;
 if length(btrim(coalesce(p_reason,''))) not between 1 and 1000 then raise exception 'Укажите действие с графиком'; end if;
 manager:=role='admin';payload:=md5(p_changes::text||p_reason);
 perform set_config('dlight.change_reason',p_reason,true);
 -- Тот же замок, что у брусков и событий: правки графика идут по одной.
 perform pg_advisory_xact_lock(19192026,2610);
 select * into operation from public.planner_operations where id=p_operation;
 if found then
  if operation.actor_id<>me or operation.payload_hash<>payload then raise exception 'Идентификатор операции уже использован'; end if;
  return operation.result;
 end if;
 insert into public.planner_operations(id,actor_id,payload_hash,result) values(p_operation,me,payload,'{}');
 select to_jsonb(s) into cfg from public.settings s where id=true;
 for change in select value from jsonb_array_elements(p_changes) loop
  if jsonb_typeof(change) is distinct from 'object' then raise exception 'Некорректное изменение отсутствия'; end if;
  action:=change->>'action';
  if action is null or action not in ('set','clear','request','cancel','accept','decline','restore') then raise exception 'Некорректное изменение отсутствия'; end if;
  if coalesce(change->>'engineer','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Укажите сотрудника'; end if;
  person:=(change->>'engineer')::uuid;
  if not exists(select 1 from public.profiles p where p.id=person and p.active) then raise exception 'Сотрудник не найден или отключён'; end if;
  if coalesce(change->>'from','') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(change->>'to',change->>'from') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Укажите даты отсутствия'; end if;
  d_from:=(change->>'from')::date;d_to:=coalesce(change->>'to',change->>'from')::date;
  if to_char(d_from,'YYYY-MM-DD')<>change->>'from' or to_char(d_to,'YYYY-MM-DD')<>coalesce(change->>'to',change->>'from') or d_to<d_from or d_to-d_from>92 then
   raise exception 'Отсутствие — не длиннее 93 дней, дата окончания не раньше начала'; end if;
  if not manager and (person<>me or action not in ('request','cancel','restore')) then raise exception 'Отсутствие отмечает администратор; себе его можно только запросить'; end if;
  if manager and action in ('request','cancel') then raise exception 'Администратор отмечает отсутствие сразу'; end if;
  v_reason:=change->>'absence';
  if action in ('set','request') and (v_reason is null or v_reason not in ('vacation','sick','dayoff','other')) then raise exception 'Укажите причину отсутствия'; end if;
  v_from:=case when change ? 'from_h' and jsonb_typeof(change->'from_h')='number' then (change->>'from_h')::numeric end;
  if change ? 'from_h' and jsonb_typeof(change->'from_h')<>'null' and v_from is null then raise exception 'Некорректное время отсутствия'; end if;
  if v_from is not null and (action not in ('set','request') or d_from<>d_to or v_from<=0 or v_from>=24 or mod(v_from*4,1)<>0) then
   raise exception 'Отсутствие с определённого часа — только на один день, с шагом 15 минут'; end if;
  touched:=0;d:=d_from;
  while d<=d_to loop
   select * into cur from public.staff_day where engineer=person and date=d for update;existed:=found;
   if not existed then cur:=null; end if;
   saved:=null;state:=null;
   if action='restore' then
    if d_from<>d_to then raise exception 'День для отмены — один'; end if;
    target:=change->'row';expected:=change->'expected';
    if jsonb_typeof(target) not in ('object','null') or jsonb_typeof(expected) not in ('object','null') then raise exception 'Некорректное изменение отсутствия'; end if;
    if coalesce(dlight_private.staff_day_state(cur)-'proposed_at','null'::jsonb) is distinct from coalesce(case when jsonb_typeof(expected)='object' then expected-'proposed_at'-'engineer'-'date' end,'null'::jsonb) then
     raise exception 'День уже изменился. Отмена недоступна'; end if;
    if not manager and (
      (target->>'start_h')::numeric is distinct from cur.start_h or (target->>'end_h')::numeric is distinct from cur.end_h or (target->>'tol_h')::numeric is distinct from cur.tol_h
      or (target->>'absence') is distinct from cur.absence or coalesce(target->>'proposed_by',me::text)<>me::text) then
     raise exception 'Инженер может вернуть только свой запрос'; end if;
    if jsonb_typeof(target)='null' then
     if existed then delete from public.staff_day where engineer=person and date=d; end if;
    else
     insert into public.staff_day(engineer,date,start_h,end_h,tol_h,absence,absence_prev,proposed_end_h,proposed_absence,proposed_by,proposed_at)
      values(person,d,(target->>'start_h')::numeric,(target->>'end_h')::numeric,(target->>'tol_h')::numeric,target->>'absence',
       case when jsonb_typeof(target->'absence_prev')='object' then target->'absence_prev' end,(target->>'proposed_end_h')::numeric,target->>'proposed_absence',
       (target->>'proposed_by')::uuid,(target->>'proposed_at')::timestamptz)
      on conflict(engineer,date) do update set start_h=excluded.start_h,end_h=excluded.end_h,tol_h=excluded.tol_h,absence=excluded.absence,absence_prev=excluded.absence_prev,
       proposed_end_h=excluded.proposed_end_h,proposed_absence=excluded.proposed_absence,proposed_by=excluded.proposed_by,proposed_at=excluded.proposed_at
      returning * into saved;
    end if;
    touched:=touched+1;
   else
    -- Часы дня без отсутствия: до отметки — сама строка, после — сохранённые прежние часы.
    -- row — у дня были свои часы; иначе при снятии отсутствия строка удаляется, если в ней нет запросов.
    base:=case when cur.absence is not null then cur.absence_prev
     else jsonb_build_object('row',existed and (cur.start_h is not null or cur.end_h is not null or cur.tol_h is not null),'start_h',cur.start_h,'end_h',cur.end_h,'tol_h',cur.tol_h) end;
    ns:=coalesce((base->>'start_h')::numeric,(cfg->>'day_start')::numeric,7);ne:=coalesce((base->>'end_h')::numeric,(cfg->>'day_end')::numeric,16);
    if (base->>'start_h' is null and base->>'end_h' is null and extract(dow from d) in (0,6)) or ne<=ns then
     d:=d+1;continue;
    end if;
    if action in ('accept') then
     if cur.proposed_absence is null then d:=d+1;continue; end if;
     v_reason:=cur.proposed_absence;v_from:=cur.proposed_end_h;
    end if;
    if action in ('set','accept') then
     if v_from is not null and not (v_from>ns and v_from<ne) then raise exception 'Отсутствие должно начаться внутри рабочего дня'; end if;
     insert into public.staff_day(engineer,date,start_h,end_h,tol_h,absence,absence_prev)
      values(person,d,case when v_from is null then 0 else ns end,coalesce(v_from,0),0,v_reason,base)
      on conflict(engineer,date) do update set start_h=excluded.start_h,end_h=excluded.end_h,tol_h=excluded.tol_h,absence=excluded.absence,absence_prev=excluded.absence_prev,
       proposed_end_h=null,proposed_absence=null,proposed_by=null,proposed_at=null
      returning * into saved;
     if action='accept' then v_reason:=null;v_from:=null; end if;
    elsif action='clear' then
     if cur.absence is null then d:=d+1;continue; end if;
     if not coalesce((base->>'row')::boolean,true) and cur.proposed_end_h is null and cur.proposed_absence is null then
      delete from public.staff_day where engineer=person and date=d;
     else
      update public.staff_day set start_h=(base->>'start_h')::numeric,end_h=(base->>'end_h')::numeric,tol_h=(base->>'tol_h')::numeric,absence=null,absence_prev=null
       where engineer=person and date=d returning * into saved;
     end if;
    elsif action='request' then
     if cur.absence is not null then d:=d+1;continue; end if;
     if v_from is not null and not (v_from>ns and v_from<ne) then raise exception 'Отсутствие должно начаться внутри рабочего дня'; end if;
     insert into public.staff_day(engineer,date,proposed_end_h,proposed_absence,proposed_by,proposed_at)
      values(person,d,v_from,v_reason,me,now())
      on conflict(engineer,date) do update set proposed_end_h=excluded.proposed_end_h,proposed_absence=excluded.proposed_absence,proposed_by=excluded.proposed_by,proposed_at=excluded.proposed_at
      returning * into saved;
    else -- cancel, decline
     if cur.proposed_absence is null then d:=d+1;continue; end if;
     if action='cancel' and cur.proposed_by is distinct from me then raise exception 'Отменить можно только свой запрос'; end if;
     if cur.start_h is null and cur.end_h is null and cur.tol_h is null and cur.absence is null then
      delete from public.staff_day where engineer=person and date=d;
     else
      update public.staff_day set proposed_end_h=null,proposed_absence=null,proposed_by=null,proposed_at=null
       where engineer=person and date=d returning * into saved;
     end if;
    end if;
    touched:=touched+1;
   end if;
   state:=dlight_private.staff_day_state(saved);
   days:=days||jsonb_build_array(jsonb_build_object('engineer',person,'date',d,'before',dlight_private.staff_day_state(cur),'after',state));
   insert into public.planner_layout_history(operation_id,source_key,actor_id,reason,before_plan,after_plan)
    values(p_operation,'absence:'||person||':'||d,me,p_reason,jsonb_build_object('day',dlight_private.staff_day_state(cur)),jsonb_build_object('day',state));
   d:=d+1;
  end loop;
  if touched=0 then
   raise exception '%',case when action in ('set','request') then 'В эти дни у сотрудника нет рабочих часов'
    when action='clear' then 'В эти дни отсутствие не отмечено' else 'Запроса отсутствия в эти дни нет' end;
  end if;
 end loop;
 update public.planner_operations set result=jsonb_build_object('days',days) where id=p_operation;
 return jsonb_build_object('days',days);
end $$;
create function public.planner_absence_apply(p_operation uuid,p_changes jsonb,p_reason text) returns jsonb
language sql set search_path='' as $$select dlight_private.planner_absence_apply(p_operation,p_changes,p_reason)$$;
revoke all on function dlight_private.staff_day_state(public.staff_day),dlight_private.planner_absence_apply(uuid,jsonb,text),public.planner_absence_apply(uuid,jsonb,text) from public,anon,authenticated;
grant execute on function dlight_private.staff_day_state(public.staff_day),dlight_private.planner_absence_apply(uuid,jsonb,text),public.planner_absence_apply(uuid,jsonb,text) to authenticated;
