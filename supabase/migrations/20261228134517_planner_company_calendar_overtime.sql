-- Общие исключения из пятидневки. Нет строки = стандартный календарь.
-- Личные смены, в том числе старые индивидуальные выходные, не переписываем.
create table dlight_private.planner_calendar (
 date date primary key,
 working boolean not null
);
create table dlight_private.planner_overtime (
 id uuid primary key default gen_random_uuid(),
 source_key text not null,
 person uuid not null references public.profiles(id),
 date date not null,
 start numeric not null,
 "end" numeric not null,
 approved_by uuid not null references public.profiles(id),
 approved_at timestamptz not null default now(),
 check (0<=start and start<"end" and "end"<=24)
);
create index planner_overtime_assignment on dlight_private.planner_overtime(source_key,person,date);
alter table dlight_private.planner_calendar enable row level security;
alter table dlight_private.planner_overtime enable row level security;
revoke all on dlight_private.planner_calendar, dlight_private.planner_overtime from public,anon,authenticated;

-- Рабочее окно автоматики. Никакое согласование сверхурочных его не расширяет.
create or replace function dlight_private.planner_window(p_people uuid[],p_date date,p_open boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare cfg jsonb; staff public.staff_day; person uuid; a numeric:=0; z numeric:=24; ordinary numeric:=24;
 ds numeric; de numeric; tol numeric; working_day boolean;
begin
 select working into working_day from dlight_private.planner_calendar where date=p_date;
 if working_day is false then return null; end if;
 select to_jsonb(s) into cfg from public.settings s where id=true;
 foreach person in array p_people loop
  select * into staff from public.staff_day where engineer=person and date=p_date;
  if working_day is null and staff.start_h is null and staff.end_h is null and extract(dow from p_date) in (0,6) and not p_open then return null; end if;
  ds:=coalesce(staff.start_h,(cfg->>'day_start')::numeric,7);
  de:=coalesce(staff.end_h,(cfg->>'day_end')::numeric,16);
  tol:=greatest(0,coalesce(staff.tol_h,(cfg->>'tolerance_h')::numeric,0));
  if de<=ds then return null; end if;
  a:=greatest(a,ds);ordinary:=least(ordinary,de);z:=least(z,de+tol,24);
 end loop;
 if cardinality(p_people)=0 or z<=a then return null; end if;
 return jsonb_build_object('start',a,'end',ordinary,'ceiling',z);
end $$;

-- Храним весь календарный интервал отсутствия, включая субботу и праздник.
-- Часть дня возможна только внутри открытой смены. Снятие и отмена доступны
-- даже после закрытия даты для компании.
do $patch$
declare source text; patched text;
begin
 source:=pg_get_functiondef('dlight_private.planner_absence_apply(uuid,jsonb,text)'::regprocedure);
 patched:=replace(source,$old$    if (base->>'start_h' is null and base->>'end_h' is null and extract(dow from d) in (0,6)) or ne<=ns then
     d:=d+1;continue;
    end if;$old$,$new$    if action in ('set','request','accept') and
       (case when action='accept' then cur.proposed_absence is not null and cur.proposed_end_h is not null else v_from is not null end)
       and (ne<=ns or not coalesce((select working from dlight_private.planner_calendar where date=d),
         base->>'start_h' is not null or base->>'end_h' is not null or extract(dow from d) not in (0,6))) then
      raise exception 'Отсутствие с определённого часа возможно только в рабочий день';
    end if;$new$);
 if patched=source then raise exception 'planner_absence_apply: unexpected calendar guard'; end if;
 execute patched;
end $patch$;

-- Сначала обычная выборка с правами и ограничением периода. Согласования видны
-- только по заданиям, дорогам и событиям, доступным в этом же снимке.
create function dlight_private.planner_calendar_snapshot(p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare plan jsonb; days jsonb; approvals jsonb;
begin
 if auth.uid() is null or public.user_role() is null then raise exception 'Нужно войти в приложение'; end if;
 plan:=dlight_private.planner_snapshot(p_from,p_to);
 select coalesce(jsonb_object_agg(date,working),'{}') into days from dlight_private.planner_calendar;
 select coalesce(jsonb_agg(to_jsonb(o) order by o.date,o.start,o.id),'[]') into approvals
 from dlight_private.planner_overtime o
 where o.source_key in (select g->>'source_key' from jsonb_array_elements(coalesce(plan->'groups','[]')||coalesce(plan->'events','[]')) g);
 return plan||jsonb_build_object('calendar',days,'overtime',approvals);
end $$;

create or replace function public.planner_snapshot(p_from date,p_to date)
returns jsonb language sql security invoker set search_path='' as $$
 select dlight_private.planner_calendar_snapshot(p_from,p_to)
$$;

-- Одна транзакция для перемещения и точного согласования. Действующие проверки
-- ревизий, пересечений, ответственных и истории остаются в planner_apply.
create function dlight_private.planner_calendar_apply(p_operation uuid,p_actions jsonb,p_reason text,p_move jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid:=auth.uid(); payload text; operation public.planner_operations; rev jsonb:='[]'; response jsonb:='{}';
 c jsonb; action text; d date; old_day boolean; new_day boolean; slot dlight_private.planner_overtime;
 before_row jsonb; after_row jsonb; k text; groups jsonb; event_groups jsonb;
begin
 if me is null or public.user_role() is distinct from 'admin' then raise exception 'Календарь и сверхурочную работу согласует администратор'; end if;
 if p_operation is null or jsonb_typeof(p_actions) is distinct from 'array' or jsonb_array_length(p_actions) not between 1 and 1000
   or length(btrim(coalesce(p_reason,''))) not between 1 and 1000 then raise exception 'Некорректное изменение календаря'; end if;
 payload:=md5(jsonb_build_array('calendar',p_actions,p_move,p_reason)::text);
 perform pg_advisory_xact_lock(19192026,2610);
 select * into operation from public.planner_operations where id=p_operation;
 if found then
  if operation.actor_id<>me or operation.payload_hash<>payload then raise exception 'Идентификатор операции уже использован'; end if;
  return operation.result;
 end if;
 insert into public.planner_operations(id,actor_id,payload_hash,result) values(p_operation,me,payload,'{}');
 perform set_config('dlight.change_reason',p_reason,true);
 if p_move is not null then
  if p_move->>'kind'='event' then
   response:=dlight_private.planner_event_apply(gen_random_uuid(),p_move->'changes',p_reason);
  elsif p_move->>'kind'='layout' then
   response:=dlight_private.planner_apply(gen_random_uuid(),p_move->'changes',p_reason,coalesce(p_move->'windows','[]'));
  else raise exception 'Неизвестный вид переноса'; end if;
 end if;
 for c in select value from jsonb_array_elements(p_actions) loop
  action:=c->>'action';before_row:=null;after_row:=null;
  if action='calendar' then
   if p_move is not null or jsonb_array_length(p_actions)<>1 or coalesce(c->>'date','') !~ '^\d{4}-\d{2}-\d{2}$'
    or not (c ?& array['working','expected']) or jsonb_typeof(c->'working') not in ('boolean','null')
    then raise exception 'Некорректная дата календаря'; end if;
   d:=(c->>'date')::date;new_day:=(c->>'working')::boolean;
   select working into old_day from dlight_private.planner_calendar where date=d;
   if old_day is distinct from (c->>'expected')::boolean then raise exception 'Дата уже изменена. Обновите график'; end if;
   if new_day is null then delete from dlight_private.planner_calendar where date=d;
   else insert into dlight_private.planner_calendar values(d,new_day) on conflict(date) do update set working=excluded.working; end if;
   k:='calendar:'||d;
   before_row:=jsonb_build_object('working',old_day);after_row:=jsonb_build_object('working',new_day);
   rev:=jsonb_build_array(jsonb_build_object('action','calendar','date',d,'working',old_day,'expected',new_day));
  elsif action='approve' then
   if jsonb_typeof(c->'start') is distinct from 'number' or jsonb_typeof(c->'end') is distinct from 'number'
    or coalesce(c->>'date','') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Укажите дату и время работы'; end if;
   d:=(c->>'date')::date;
   if groups is null then
    groups:=dlight_private.planner_project();
    select coalesce(jsonb_agg(dlight_private.planner_event_group(e)),'[]') into event_groups
     from public.planner_events e where e.deleted_at is null and 'event:'||e.id in
      (select x->>'source_key' from jsonb_array_elements(p_actions) x);
    groups:=groups||event_groups;
   end if;
   if not exists(
    select 1 from jsonb_array_elements(groups) g cross join lateral jsonb_array_elements(g->'parts') p
    where g->>'source_key'=c->>'source_key' and not coalesce((g->>'booking')::boolean,false)
    and p->>'date'=c->>'date' and coalesce(p->'people',g->'people') ? (c->>'person')
    and (p->>'start')::numeric<=(c->>'start')::numeric+.000001 and (p->>'end')::numeric>=(c->>'end')::numeric-.000001
   ) then raise exception 'Назначение или исполнитель изменились. Обновите график'; end if;
   if exists(select from dlight_private.planner_overtime a where a.source_key=c->>'source_key' and a.date=d
    and a.person=(c->>'person')::uuid and a.start<(c->>'end')::numeric and a."end">(c->>'start')::numeric)
    then raise exception 'Сверхурочная работа уже согласована. Обновите график'; end if;
   insert into dlight_private.planner_overtime(source_key,person,date,start,"end",approved_by)
    values(c->>'source_key',(c->>'person')::uuid,d,(c->>'start')::numeric,(c->>'end')::numeric,me) returning * into slot;
   k:='overtime:'||slot.id;after_row:=to_jsonb(slot);
   rev:=jsonb_build_array(jsonb_build_object('action','revoke','id',slot.id))||rev;
  elsif action='revoke' then
   delete from dlight_private.planner_overtime where id=(c->>'id')::uuid returning * into slot;
   if not found then raise exception 'Согласование уже отменено. Обновите график'; end if;
   k:='overtime:'||slot.id;before_row:=to_jsonb(slot);after_row:='{}';
   rev:=jsonb_build_array(before_row||jsonb_build_object('action','approve'))||rev;
  else raise exception 'Неизвестное действие с календарём'; end if;
  insert into public.planner_layout_history(operation_id,source_key,actor_id,reason,before_plan,after_plan)
   values(p_operation,k,me,p_reason,before_row,after_row);
 end loop;
 response:=response||jsonb_build_object('reverse_actions',rev);
 update public.planner_operations set result=response where id=p_operation;
 return response;
end $$;

create function public.planner_calendar_apply(p_operation uuid,p_actions jsonb,p_reason text,p_move jsonb default null)
returns jsonb language sql security invoker set search_path='' as $$
 select dlight_private.planner_calendar_apply(p_operation,p_actions,p_reason,p_move)
$$;
revoke all on function dlight_private.planner_calendar_snapshot(date,date),
 dlight_private.planner_calendar_apply(uuid,jsonb,text,jsonb),public.planner_calendar_apply(uuid,jsonb,text,jsonb)
 from public,anon,authenticated;
grant execute on function dlight_private.planner_calendar_snapshot(date,date),
 dlight_private.planner_calendar_apply(uuid,jsonb,text,jsonb),public.planner_calendar_apply(uuid,jsonb,text,jsonb)
 to authenticated;
