-- События графика, этап 2b: повтор событий и обход событий автоматикой (п. 20, 27).
-- Повтор — серия обычных событий: у каждого события серии series_id и правило series ({freq, until}).
-- Событие серии двигают, правят и удаляют отдельно, как любое другое. Изменение со scope 'following'
-- применяется к событию и ко всем следующим событиям серии: тот же сдвиг даты, новое время, тип, название,
-- люди, заявка и заметка; удаление — так же. Такое изменение — единственное в операции.
-- Ответ planner_event_apply — layouts и before (состояния до операции, в том же порядке): по ним клиент
-- отменяет и следующие события, которых нет в загруженном периоде.
-- Автоматика (planner_place) не ставит работу на время событий людей сегмента: часть останавливается
-- до события и продолжается после него.

alter table public.planner_events
 add column series_id uuid,
 add column series jsonb check (series is null or (jsonb_typeof(series)='object' and series->>'freq' in ('workdays','weekly','biweekly','monthly') and coalesce(series->>'until','') ~ '^\d{4}-\d{2}-\d{2}$')),
 add constraint planner_events_series check ((series_id is null)=(series is null));
create index planner_events_series on public.planner_events(series_id,date) where series_id is not null and deleted_at is null;

create or replace function dlight_private.planner_event_group(e public.planner_events) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object(
  'source_key','event:'||e.id,'kind','event','event_id',e.id,'order_id',null,'trip_id',null,
  'people',to_jsonb(e.people),'revision',e.revision,'manual',true,'deleted',e.deleted_at is not null,
  'parts',jsonb_build_array(jsonb_build_object('id','event','date',e.date,'start',e.start_h,'end',e.end_h,'offset',0)),
  'event',jsonb_build_object('kind',e.kind,'title',e.title,'job_id',e.job_id,'note',e.note,'created_by',e.created_by,'updated_at',e.updated_at,
   'series_id',e.series_id,'series',e.series))
$$;

create or replace function dlight_private.planner_event_apply(p_operation uuid,p_changes jsonb,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 me uuid:=auth.uid(); role text:=public.user_role(); manager boolean; payload text; operation public.planner_operations;
 change jsonb; fields jsonb; part jsonb; event_id uuid; prev public.planner_events; saved public.planner_events; occ public.planner_events;
 v_kind text; v_title text; v_people uuid[]; v_date date; v_start numeric; v_end numeric; v_job uuid; v_note text;
 v_series_id uuid; v_series jsonb; removing boolean; following boolean; shift integer;
 result_rows jsonb:='[]'; before_rows jsonb:='[]';
begin
 if me is null or role is null then raise exception 'Нужно войти в приложение'; end if;
 if p_operation is null or jsonb_typeof(p_changes) is distinct from 'array' or jsonb_array_length(p_changes) not between 1 and 200 then raise exception 'Некорректное изменение графика'; end if;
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
 if exists(select 1 from jsonb_array_elements(p_changes) x where x ? 'scope' and x->>'scope' is distinct from 'following') then raise exception 'Некорректное изменение серии'; end if;
 if jsonb_array_length(p_changes)>1 and exists(select 1 from jsonb_array_elements(p_changes) x where x->>'scope'='following') then raise exception 'Изменение серии — отдельной операцией'; end if;
 insert into public.planner_operations(id,actor_id,payload_hash,result) values(p_operation,me,payload,'{}');
 for change in select value from jsonb_array_elements(p_changes) order by value->>'source_key' loop
  if jsonb_typeof(change) is distinct from 'object' or coalesce(change->>'source_key','') !~ '^event:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Некорректное событие'; end if;
  event_id:=substr(change->>'source_key',7)::uuid;prev:=null;
  removing:=coalesce((change->>'delete')::boolean,false);following:=change->>'scope'='following';
  select * into prev from public.planner_events where id=event_id for update;
  if prev.id is not null then
   if prev.revision is distinct from (change->>'expected_revision')::integer then raise exception 'Событие изменено другим пользователем. Обновите график'; end if;
   if not manager and (prev.created_by<>me or prev.people<>array[me]) then raise exception 'Изменять это событие может администратор или автор'; end if;
  elsif coalesce((change->>'expected_revision')::integer,0)<>0 or removing then
   raise exception 'Событие уже удалено или изменено. Обновите график';
  end if;
  if following and (prev.id is null or prev.series_id is null or prev.deleted_at is not null) then raise exception 'Событие не входит в серию. Обновите график'; end if;
  if removing then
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
   -- Серия: series_id и правило вместе; без них в изменении — прежние.
   if fields ? 'series_id' then
    if jsonb_typeof(fields->'series_id')='null' then v_series_id:=null;
    elsif coalesce(fields->>'series_id','') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then v_series_id:=(fields->>'series_id')::uuid;
    else raise exception 'Некорректная серия событий'; end if;
    v_series:=case when jsonb_typeof(fields->'series')='object' then jsonb_build_object('freq',fields#>>'{series,freq}','until',fields#>>'{series,until}') end;
   else v_series_id:=prev.series_id;v_series:=prev.series; end if;
   if (v_series_id is null)<>(v_series is null) or v_series is not null and (v_series->>'freq' is null or v_series->>'freq' not in ('workdays','weekly','biweekly','monthly')
      or coalesce(v_series->>'until','') !~ '^\d{4}-\d{2}-\d{2}$' or to_char((v_series->>'until')::date,'YYYY-MM-DD')<>v_series->>'until') then raise exception 'Некорректная серия событий'; end if;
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
    insert into public.planner_events(id,kind,title,people,date,start_h,end_h,job_id,note,series_id,series,created_by,updated_by)
     values(event_id,v_kind,v_title,v_people,v_date,v_start,v_end,v_job,v_note,v_series_id,v_series,me,me) returning * into saved;
   else
    update public.planner_events set kind=v_kind,title=v_title,people=v_people,date=v_date,start_h=v_start,end_h=v_end,job_id=v_job,note=v_note,
     series_id=v_series_id,series=v_series,deleted_at=null,revision=revision+1,updated_by=me,updated_at=now() where id=event_id returning * into saved;
   end if;
  end if;
  insert into public.planner_layout_history(operation_id,source_key,actor_id,reason,before_plan,after_plan)
   values(p_operation,change->>'source_key',me,p_reason,case when prev.id is null then null else to_jsonb(prev) end,to_jsonb(saved));
  result_rows:=result_rows||jsonb_build_array(dlight_private.planner_event_group(saved));
  before_rows:=before_rows||jsonb_build_array(case when prev.id is null then null else dlight_private.planner_event_group(prev) end);
  -- «Это и следующие»: следующие события серии — тем же изменением, дата — с тем же сдвигом.
  if following then
   shift:=case when removing then 0 else v_date-prev.date end;
   for occ in select * from public.planner_events where series_id=prev.series_id and deleted_at is null and id<>prev.id and date>prev.date order by date,id for update loop
    if not manager and (occ.created_by<>me or occ.people<>array[me]) then raise exception 'Изменять событие серии может администратор или автор'; end if;
    if removing then
     update public.planner_events set deleted_at=now(),revision=revision+1,updated_by=me,updated_at=now() where id=occ.id returning * into saved;
    else
     update public.planner_events set kind=v_kind,title=v_title,people=v_people,date=occ.date+shift,start_h=v_start,end_h=v_end,job_id=v_job,note=v_note,
      series_id=v_series_id,series=v_series,revision=revision+1,updated_by=me,updated_at=now() where id=occ.id returning * into saved;
    end if;
    insert into public.planner_layout_history(operation_id,source_key,actor_id,reason,before_plan,after_plan)
     values(p_operation,'event:'||occ.id,me,p_reason,to_jsonb(occ),to_jsonb(saved));
    result_rows:=result_rows||jsonb_build_array(dlight_private.planner_event_group(saved));
    before_rows:=before_rows||jsonb_build_array(dlight_private.planner_event_group(occ));
   end loop;
  end if;
 end loop;
 update public.planner_operations set result=jsonb_build_object('layouts',result_rows,'before',before_rows) where id=p_operation;
 return jsonb_build_object('layouts',result_rows,'before',before_rows);
end $$;

-- Автоматика обходит события: часть сегмента не ложится на время события кого-то из его людей.
-- Остальное — как раньше: рабочее окно дня (planner_window), разрезы выезда, конец «не позже».
create or replace function dlight_private.planner_place(p_segments jsonb, p_date date, p_hour numeric, p_people uuid[], p_open boolean, p_cuts jsonb default '[]'::jsonb)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare output jsonb:='[]'; segment jsonb; parts jsonb; w jsonb; cut jsonb; cuts jsonb; ci integer:=0; placed numeric:=0; used numeric; remaining numeric; take numeric; next_cut numeric; guard integer:=0; cursor_date date:=p_date; clock numeric:=p_hour;
 finish_d date; finish_h numeric; kept jsonb; part jsonb; who uuid[]; busy_from numeric; busy_to numeric;
begin
 if cursor_date is null or cardinality(p_people)=0 then return output; end if;
 select coalesce(jsonb_agg(c order by (c->>'after')::numeric),'[]') into cuts
  from jsonb_array_elements(coalesce(p_cuts,'[]')) c where (c->>'after')::numeric>0;
 for segment in select value from jsonb_array_elements(p_segments) loop
  parts:='[]';used:=0;remaining:=(segment->>'hours')::numeric;
  who:=case when jsonb_typeof(segment->'people')='array' then array(select x::uuid from jsonb_array_elements_text(segment->'people') x) else p_people end;
  if nullif(segment->>'not_before','') is not null and (segment->>'not_before')::date>cursor_date then cursor_date:=(segment->>'not_before')::date;clock:=0; end if;
  while remaining>0.000001 and guard<6000 loop
   guard:=guard+1;
   if ci<jsonb_array_length(cuts) and placed>=(cuts->ci->>'after')::numeric-.000001 then
    cut:=cuts->ci;cursor_date:=(cut#>>'{at,d}')::date;clock:=(cut#>>'{at,t}')::numeric;ci:=ci+1;
   end if;
   w:=dlight_private.planner_window(case when segment ? 'clock_people' then array(select x::uuid from jsonb_array_elements_text(segment->'clock_people') x) else p_people end,cursor_date,p_open);
   if w is null or clock>=(w->>'ceiling')::numeric-.000001 then cursor_date:=cursor_date+1;clock:=0;continue; end if;
   clock:=greatest(clock,(w->>'start')::numeric);
   next_cut:=case when ci<jsonb_array_length(cuts) then (cuts->ci->>'after')::numeric-placed else remaining end;
   take:=least(remaining,(w->>'ceiling')::numeric-clock,next_cut);
   if take<=.000001 then exit; end if;
   -- Событие кого-то из людей сегмента: часть — до его начала, дальше — после его конца.
   select e.start_h,e.end_h into busy_from,busy_to from public.planner_events e
    where e.deleted_at is null and e.date=cursor_date and e.people && who and e.end_h>clock+.000001 and e.start_h<clock+take-.000001
    order by e.start_h,e.end_h desc limit 1;
   if found then
    if busy_from<=clock+.000001 then clock:=busy_to;continue; end if;
    take:=busy_from-clock;
   end if;
   parts:=parts||jsonb_build_array(jsonb_build_object('id',segment->>'source_key'||':'||used::text,'date',cursor_date,'start',round(clock,6),'end',round(clock+take,6),'offset',round(used,6)));
   clock:=clock+take;placed:=placed+take;used:=used+take;remaining:=remaining-take;
  end loop;
  if remaining>.000001 then segment:=segment||jsonb_build_object('incomplete',true); end if;
  finish_d:=nullif(segment->>'finish_d','')::date;finish_h:=nullif(segment->>'finish_h','')::numeric;
  if finish_d is not null and jsonb_array_length(cuts)=0 and jsonb_array_length(parts)>0
     and (finish_d,finish_h)>((parts->0->>'date')::date,(parts->0->>'start')::numeric)
     and (finish_d,finish_h)<((parts->(jsonb_array_length(parts)-1)->>'date')::date,(parts->(jsonb_array_length(parts)-1)->>'end')::numeric) then
   kept:='[]';
   for part in select value from jsonb_array_elements(parts) loop
    if ((part->>'date')::date,(part->>'start')::numeric)>=(finish_d,finish_h) then exit; end if;
    if (part->>'date')::date=finish_d and (part->>'end')::numeric>finish_h then part:=part||jsonb_build_object('end',round(finish_h,6)); end if;
    kept:=kept||jsonb_build_array(part);
   end loop;
   parts:=kept;cursor_date:=finish_d;clock:=finish_h;
  end if;
  output:=output||jsonb_build_array((segment-'hours'-'clock_people'-'finish_d'-'finish_h')||jsonb_build_object('parts',parts));
 end loop;
 return output;
end $function$;
