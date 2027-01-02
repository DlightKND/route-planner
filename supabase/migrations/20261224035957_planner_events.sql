-- События графика, этап 1: время людей вне выездов — офис, совещание, обучение, склад, отсутствие.
-- Событие — отдельная запись. В графике оно такой же брусок, как часть задания: source_key 'event:<id>',
-- одна часть на одну дату. Пересечение с работой не запрещено: его показывает клиент («Двойная занятость»).
-- Права: админ — для всех; остальные — только себе и только офис, совещание, обучение, склад.
-- Писать можно только через public.planner_event_apply; читать — админ и логист всё, остальные — свои.

create table public.planner_events (
 id uuid primary key default gen_random_uuid(),
 kind text not null check (kind in ('office','meeting','training','warehouse','absence')),
 title text not null check (length(btrim(title)) between 1 and 200),
 people uuid[] not null check (cardinality(people) between 1 and 30),
 date date not null,
 start_h numeric(5,2) not null,
 end_h numeric(5,2) not null,
 job_id uuid references public.jobs(id) on delete set null,
 note text check (note is null or length(note)<=2000),
 revision integer not null default 1,
 created_by uuid not null references public.profiles(id),
 created_at timestamptz not null default now(),
 updated_by uuid references public.profiles(id),
 updated_at timestamptz not null default now(),
 deleted_at timestamptz,
 constraint planner_events_time check (start_h>=0 and end_h<=24 and end_h-start_h>=.25 and mod(start_h*4,1)=0 and mod(end_h*4,1)=0)
);
create index planner_events_date on public.planner_events(date) where deleted_at is null;
create index planner_events_people on public.planner_events using gin(people);
alter table public.planner_events enable row level security;
revoke all on public.planner_events from public,anon,authenticated;
grant select on public.planner_events to authenticated;
create policy planner_events_read on public.planner_events for select to authenticated using(
 deleted_at is null and (public.user_role() in ('admin','logist') or auth.uid()=any(people) or created_by=auth.uid())
);

-- Событие в форме группы графика: так его читает и правит тот же клиентский механизм, что и бруски заданий.
create function dlight_private.planner_event_group(e public.planner_events) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object(
  'source_key','event:'||e.id,'kind','event','event_id',e.id,'order_id',null,'trip_id',null,
  'people',to_jsonb(e.people),'revision',e.revision,'manual',true,'deleted',e.deleted_at is not null,
  'parts',jsonb_build_array(jsonb_build_object('id','event','date',e.date,'start',e.start_h,'end',e.end_h,'offset',0)),
  'event',jsonb_build_object('kind',e.kind,'title',e.title,'job_id',e.job_id,'note',e.note,'created_by',e.created_by,'updated_at',e.updated_at))
$$;
revoke all on function dlight_private.planner_event_group(public.planner_events) from public,anon,authenticated;

-- Изменение событий одной операцией: создание (expected_revision 0), перенос, растяжение, состав, поля, удаление (delete:true),
-- возврат удалённого (обычное изменение удалённого события). Повтор той же операции возвращает её прежний результат.
create function dlight_private.planner_event_apply(p_operation uuid,p_changes jsonb,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 me uuid:=auth.uid(); role text:=public.user_role(); manager boolean; payload text; operation public.planner_operations;
 change jsonb; fields jsonb; part jsonb; event_id uuid; prev public.planner_events; saved public.planner_events;
 v_kind text; v_title text; v_people uuid[]; v_date date; v_start numeric; v_end numeric; v_job uuid; v_note text;
 result_rows jsonb:='[]';
begin
 if me is null or role is null then raise exception 'Нужно войти в приложение'; end if;
 if p_operation is null or jsonb_typeof(p_changes) is distinct from 'array' or jsonb_array_length(p_changes) not between 1 and 50 then raise exception 'Некорректное изменение графика'; end if;
 if length(btrim(coalesce(p_reason,''))) not between 1 and 1000 then raise exception 'Укажите действие с графиком'; end if;
 manager:=role='admin';payload:=md5(p_changes::text||p_reason);
 perform set_config('dlight.change_reason',p_reason,true);
 -- Тот же замок, что у переноса брусков: правки графика идут по одной.
 perform pg_advisory_xact_lock(19192026,2610);
 select * into operation from public.planner_operations where id=p_operation;
 if found then
  if operation.actor_id<>me or operation.payload_hash<>payload then raise exception 'Идентификатор операции уже использован'; end if;
  return operation.result;
 end if;
 if (select count(distinct x->>'source_key') from jsonb_array_elements(p_changes) x)<>jsonb_array_length(p_changes) then raise exception 'Событие повторяется в операции'; end if;
 insert into public.planner_operations(id,actor_id,payload_hash,result) values(p_operation,me,payload,'{}');
 for change in select value from jsonb_array_elements(p_changes) order by value->>'source_key' loop
  if jsonb_typeof(change) is distinct from 'object' or coalesce(change->>'source_key','') !~ '^event:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Некорректное событие'; end if;
  event_id:=substr(change->>'source_key',7)::uuid;prev:=null;
  select * into prev from public.planner_events where id=event_id for update;
  if prev.id is not null then
   if prev.revision is distinct from (change->>'expected_revision')::integer then raise exception 'Событие изменено другим пользователем. Обновите график'; end if;
   if not manager and (prev.created_by<>me or prev.people<>array[me]) then raise exception 'Изменять это событие может администратор или автор'; end if;
  elsif coalesce((change->>'expected_revision')::integer,0)<>0 or coalesce((change->>'delete')::boolean,false) then
   raise exception 'Событие уже удалено или изменено. Обновите график';
  end if;
  if coalesce((change->>'delete')::boolean,false) then
   if prev.deleted_at is not null then raise exception 'Событие уже удалено. Обновите график'; end if;
   update public.planner_events set deleted_at=now(),revision=revision+1,updated_by=me,updated_at=now() where id=event_id returning * into saved;
  else
   fields:=coalesce(change->'event','{}');
   if jsonb_typeof(fields) is distinct from 'object' then raise exception 'Некорректное событие'; end if;
   v_kind:=coalesce(fields->>'kind',prev.kind);v_title:=btrim(coalesce(fields->>'title',prev.title,''));
   v_job:=case when fields ? 'job_id' then nullif(fields->>'job_id','')::uuid else prev.job_id end;
   v_note:=case when fields ? 'note' then nullif(btrim(coalesce(fields->>'note','')),'') else prev.note end;
   if v_kind is null or v_kind not in ('office','meeting','training','warehouse','absence') then raise exception 'Укажите тип события'; end if;
   if not manager and v_kind='absence' then raise exception 'Отсутствие отмечает администратор'; end if;
   if length(v_title) not between 1 and 200 then raise exception 'Укажите название события до 200 знаков'; end if;
   if v_note is not null and length(v_note)>2000 then raise exception 'Комментарий к событию — до 2000 знаков'; end if;
   if v_job is not null and not (manager or dlight_private.responsibility_access('job',v_job)) then raise exception 'Нет доступа к заявке'; end if;
   if jsonb_typeof(change->'people') is distinct from 'array' or jsonb_array_length(change->'people') not between 1 and 30 then raise exception 'Укажите участников события'; end if;
   select coalesce(array_agg(distinct x::uuid),'{}') into v_people from jsonb_array_elements_text(change->'people') x;
   if cardinality(v_people)<>jsonb_array_length(change->'people') then raise exception 'Участник повторяется'; end if;
   if exists(select 1 from unnest(v_people) p where not exists(select 1 from public.profiles pr where pr.id=p and pr.active)) then raise exception 'Участник не найден или отключён'; end if;
   if not manager and v_people<>array[me] then raise exception 'Событие можно поставить только себе'; end if;
   if jsonb_typeof(change->'parts') is distinct from 'array' or jsonb_array_length(change->'parts')<>1 then raise exception 'У события одна часть на одну дату'; end if;
   part:=change->'parts'->0;
   if jsonb_typeof(part) is distinct from 'object' or part->>'date' is null or part->>'start' is null or part->>'end' is null then raise exception 'Укажите дату и время события'; end if;
   v_date:=(part->>'date')::date;v_start:=(part->>'start')::numeric;v_end:=(part->>'end')::numeric;
   if to_char(v_date,'YYYY-MM-DD')<>part->>'date' or v_start<0 or v_end>24 or v_end-v_start<.25 or mod(v_start*4,1)<>0 or mod(v_end*4,1)<>0 then raise exception 'Время события — с шагом 15 минут в пределах суток, не короче 15 минут'; end if;
   if prev.id is null then
    insert into public.planner_events(id,kind,title,people,date,start_h,end_h,job_id,note,created_by,updated_by)
     values(event_id,v_kind,v_title,v_people,v_date,v_start,v_end,v_job,v_note,me,me) returning * into saved;
   else
    update public.planner_events set kind=v_kind,title=v_title,people=v_people,date=v_date,start_h=v_start,end_h=v_end,job_id=v_job,note=v_note,
     deleted_at=null,revision=revision+1,updated_by=me,updated_at=now() where id=event_id returning * into saved;
   end if;
  end if;
  insert into public.planner_layout_history(operation_id,source_key,actor_id,reason,before_plan,after_plan)
   values(p_operation,change->>'source_key',me,p_reason,case when prev.id is null then null else to_jsonb(prev) end,to_jsonb(saved));
  result_rows:=result_rows||jsonb_build_array(dlight_private.planner_event_group(saved));
 end loop;
 update public.planner_operations set result=jsonb_build_object('layouts',result_rows) where id=p_operation;
 return jsonb_build_object('layouts',result_rows);
end $$;
create function public.planner_event_apply(p_operation uuid,p_changes jsonb,p_reason text) returns jsonb
language sql set search_path='' as $$select dlight_private.planner_event_apply(p_operation,p_changes,p_reason)$$;
revoke all on function dlight_private.planner_event_apply(uuid,jsonb,text),public.planner_event_apply(uuid,jsonb,text) from public,anon,authenticated;
grant execute on function dlight_private.planner_event_apply(uuid,jsonb,text),public.planner_event_apply(uuid,jsonb,text) to authenticated;

-- История события («История изменений» в панели) видна тем, кто видит само событие.
-- Отдельная разрешающая политика: прежняя (по planner_layouts) не меняется.
create policy planner_history_read_events on public.planner_layout_history for select to authenticated using(
 source_key like 'event:%' and exists(select 1 from public.planner_events e
  where e.id=case when planner_layout_history.source_key ~ '^event:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then substr(planner_layout_history.source_key,7)::uuid end)
);

-- Снимок графика отдаёт события периода, видимые пользователю.
do $patch$
declare source text; patched text;
begin
 source:=pg_get_functiondef('dlight_private.planner_snapshot(date,date)'::regprocedure);
 patched:=replace(source,'return jsonb_build_object(''groups'',groups,''order_plan_hours'',durations,''overdue'',overdue);',
'return jsonb_build_object(''groups'',groups,''order_plan_hours'',durations,''overdue'',overdue,''events'',(
  select coalesce(jsonb_agg(dlight_private.planner_event_group(e) order by e.date,e.start_h,e.id),''[]'')
  from public.planner_events e
  where e.deleted_at is null and e.date between p_from and p_to
   and (public.user_role() in (''admin'',''logist'') or auth.uid()=any(e.people) or e.created_by=auth.uid())));');
 if patched=source then raise exception 'planner_snapshot: events patch did not apply'; end if;
 execute patched;
end $patch$;
