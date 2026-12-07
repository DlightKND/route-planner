begin;

-- Этап 2 плана «Новые финансы DLIGHT», шаг 1 из 2. Только добавляет.
--
-- В trips.econ_snapshot вместе с деньгами жил план маршрута: км, часы дороги и
-- участки (legs). Его читают планировщик (бруски дороги), личный график инженера
-- и одометр машины. Перед удалением старой экономики маршрут переезжает в
-- отдельную колонку trips.route_plan без денег.
--
-- Миграция совместима с текущим клиентом: trip_plan_save по-прежнему принимает
-- econ_snapshot и сам выводит из него route_plan. Ключи econ_snapshot, overrides,
-- tariffs_snapshot и road_km_by_payer удаляются шагом 2 после выкладки клиента.

alter table public.trips add column if not exists route_plan jsonb;
comment on column public.trips.route_plan is
  'План маршрута выезда без денег: {km, drive_h, legs:[{a,b,h,...}], start_km}. km/drive_h/legs — актуальный план, его обновляет trip_plan_save; start_km — км плана на момент старта выезда (для одометра, если нет факта по треку). До этапа 2 новых финансов хранился внутри econ_snapshot.';

create or replace function dlight_private.route_plan_from_econ(p_econ jsonb)
returns jsonb language sql immutable set search_path to '' as $$
  select nullif(jsonb_strip_nulls(jsonb_build_object(
    'km', p_econ->'km', 'drive_h', p_econ->'driveH', 'legs', p_econ->'legs')), '{}'::jsonb)
$$;
revoke all on function dlight_private.route_plan_from_econ(jsonb) from public, anon, authenticated;

-- Перенос без записи в историю выезда: это не правка плана, а смена места хранения.
-- Источник — актуальный план (plan_econ_snapshot обновляется при каждом сохранении),
-- иначе единственный снимок. У начатых выездов start_km — км замороженного при старте
-- econ_snapshot: одометр раньше брал именно их.
alter table public.trips disable trigger zz_trip_revision;
update public.trips
set route_plan = nullif(
  coalesce(
    dlight_private.route_plan_from_econ(plan_econ_snapshot),
    dlight_private.route_plan_from_econ(econ_snapshot),
    '{}'::jsonb
  )
  || case
       when started_at is not null and nullif(econ_snapshot->>'km','') is not null
       then jsonb_build_object('start_km', (econ_snapshot->>'km')::numeric)
       else '{}'::jsonb
     end,
  '{}'::jsonb
)
where route_plan is null and coalesce(plan_econ_snapshot, econ_snapshot) is not null;
alter table public.trips enable trigger zz_trip_revision;

-- Сохранение плана выезда: принимает route_plan; от старого клиента берёт его из econ_snapshot.
create or replace function public.trip_plan_save(p_trip uuid, p_expected integer, p_plan jsonb, p_jobs uuid[], p_reason text, p_stays jsonb default null::jsonb)
 returns uuid
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare t public.trips; v public.trips; tid uuid; k text; jobs uuid[]:=coalesce(p_jobs,'{}'); route jsonb; prev_start_km numeric;
begin
  if auth.uid() is null or (p_trip is null and public.user_role() not in ('admin','logist')) or (p_trip is not null and not dlight_private.responsibility_manager('trip',p_trip)) then raise exception 'Изменяет только менеджер'; end if;
  if jsonb_typeof(p_plan) is distinct from 'object' then raise exception 'Некорректный план'; end if;
  for k in select jsonb_object_keys(p_plan) loop
    if k <> all(array['date_from','date_to','vehicle_id','vehicle_label','lead_engineer','engineer_ids','status','notes',
      'route_stops','route_geometry','route_plan','overrides','econ_snapshot','tariffs_snapshot','main_job_id','road_km_by_payer','remaining_route']) then
      raise exception 'Поле % не относится к плану',k;
    end if;
  end loop;
  if p_trip is null then
    if p_expected is distinct from 0 then raise exception 'Неверная версия'; end if;
    insert into public.trips(created_by) values(auth.uid()) returning * into t;
  else
    select * into t from public.trips where id=p_trip and deleted_at is null for update;
    if not found then raise exception 'Выезд не найден'; end if;
    if t.workbench_revision is distinct from p_expected then raise exception 'Выезд изменён в другой вкладке. Обнови карточку.' using errcode='40001'; end if;
    if length(btrim(coalesce(p_reason,'')))=0 then raise exception 'Укажи причину изменения'; end if;
  end if;
  tid:=t.id;
  prev_start_km:=coalesce(nullif(t.route_plan->>'start_km','')::numeric, nullif(t.route_plan->>'km','')::numeric);
  select * into v from jsonb_populate_record(t,p_plan);
  route:=case when p_plan ? 'route_plan' then p_plan->'route_plan'
    when p_plan ? 'econ_snapshot' then dlight_private.route_plan_from_econ(p_plan->'econ_snapshot')
    else t.route_plan end;
  if route is not null and jsonb_typeof(route) is distinct from 'object' then
    if jsonb_typeof(route) = 'null' then route := null;
    else raise exception 'Некорректный план маршрута'; end if;
  end if;
  if route is not null then
    route := nullif(jsonb_strip_nulls(route), '{}'::jsonb);
  end if;
  -- После старта план меняется на оставшийся маршрут; км плана на момент старта сохраняются для одометра.
  if t.started_at is not null and prev_start_km is not null then
    route := coalesce(route, '{}'::jsonb) || jsonb_build_object('start_km', prev_start_km);
  end if;
  if v.date_from is not null and v.date_to<v.date_from then raise exception 'Конец раньше начала'; end if;
  if v.status is distinct from t.status and v.status not in ('planned','assigned') then raise exception 'Изменение статуса выполняется отдельно от плана'; end if;
  if t.started_at is not null and v.status is distinct from t.status then raise exception 'Статус начатого выезда сохраняется'; end if;
  if t.started_at is not null and v.vehicle_id is distinct from t.vehicle_id then raise exception 'Смена автомобиля начатого выезда требует отдельного переназначения трека'; end if;
  if exists(select 1 from unnest(jobs) j where j is null or not exists(select 1 from public.jobs x where x.id=j and x.deleted_at is null and not coalesce(x.at_depot,false))) then raise exception 'Недоступная заявка'; end if;
  if cardinality(jobs)<>(select count(distinct j) from unnest(jobs) j) then raise exception 'Повтор заявки'; end if;
  if v.main_job_id is not null and not(v.main_job_id=any(jobs)) then raise exception 'Основная заявка должна входить в план'; end if;
  if t.started_at is not null and t.tariffs_snapshot is distinct from v.tariffs_snapshot then raise exception 'Ставки начатого выезда зафиксированы'; end if;
  if p_trip is not null and t.owner_id=auth.uid() and t.curator_id is distinct from auth.uid() and v.status is distinct from t.status then perform dlight_private.record_status_intervention('trip',p_trip,v.status::text,p_reason); end if;
  perform set_config('dlight.change_reason',coalesce(nullif(btrim(p_reason),''),'Создание плана'),true);
  -- Snapshot before any membership edits, including the previous set of jobs.
  update public.trips set date_from=v.date_from,date_to=v.date_to,vehicle_id=v.vehicle_id,vehicle_label=v.vehicle_label,
    lead_engineer=v.lead_engineer,engineer_ids=v.engineer_ids,status=v.status,notes=v.notes,
    route_stops=v.route_stops,route_geometry=v.route_geometry,route_plan=route,overrides=v.overrides,
    econ_snapshot=case when t.started_at is null then v.econ_snapshot else t.econ_snapshot end,
    plan_econ_snapshot=v.econ_snapshot,tariffs_snapshot=v.tariffs_snapshot,road_km_by_payer=v.road_km_by_payer,remaining_route=v.remaining_route,
    workbench_revision=workbench_revision+1 where id=tid;
  delete from public.trip_jobs where trip_id=tid and not(job_id=any(jobs));
  insert into public.trip_jobs(trip_id,job_id,ord)
    select tid,j,ord::integer-1 from unnest(jobs) with ordinality u(j,ord)
    on conflict(trip_id,job_id) do update set ord=excluded.ord where public.trip_jobs.ord is distinct from excluded.ord;
  -- Deleting the old main job fires a legacy trigger; set the new main last.
  update public.trips set main_job_id=v.main_job_id where id=tid and main_job_id is distinct from v.main_job_id;
  if t.plan_baseline is null and v.status='assigned' and t.started_at is null then
    update public.trips x set plan_baseline=jsonb_build_object('source','before_execution','captured_at',now(),'plan',dlight_private.trip_snapshot(x)) where id=tid;
  end if;
  if p_stays is not null then
    perform public.trip_presence_save(tid,(select workbench_revision from public.trips where id=tid),p_stays,p_reason);
  end if;
  return tid;
end $function$;

-- Одометр: плановые км маршрута, если факта по треку нет.
create or replace function public.trg_trip_odometer()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare km numeric; delta numeric;
begin
  if new.status is distinct from 'done' then return new; end if;
  if old.status is not distinct from 'done' then return new; end if;  -- уже был done
  if new.vehicle_id is null then return new; end if;

  -- Факт, если он есть. Нет факта (машина без датчика, трек не писался) —
  -- падаем на плановый километраж маршрута на момент старта.
  km := round(coalesce(new.fact_km, nullif(new.route_plan->>'start_km','')::numeric, nullif(new.route_plan->>'km','')::numeric, 0));
  delta := km - coalesce(new.mileage_logged, 0);

  if delta > 0 then
    update vehicles set odometer = coalesce(odometer,0) + delta where id = new.vehicle_id;
    new.mileage_logged := km;
  end if;
  return new;
end; $function$;

-- Личный график инженера по историческим выездам: участки дороги из route_plan.
-- Ключ econ_snapshot оставлен до шага 2, чтобы работал клиент, выложенный до этого шага.
create or replace function dlight_private.legacy_personal_schedule_read(p_trips uuid[])
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',t.id,'status',t.status,'date_from',t.date_from,'date_to',t.date_to,
    'started_at',t.started_at,'finished_at',t.finished_at,
    'lead_engineer',null,'engineer_ids','[]'::jsonb,'schedule_only',true,
    'day_plan',t.day_plan,
    'route_stops',coalesce((select jsonb_agg(jsonb_build_object(
      'type',s->'type','lat',s->'lat','lng',s->'lng') order by n)
      from jsonb_array_elements(coalesce(t.route_stops,'[]')) with ordinality x(s,n)),'[]'),
    'route_plan',jsonb_build_object('drive_h',t.route_plan->'drive_h',
      'legs',coalesce((select jsonb_agg(jsonb_build_object(
        'a',l->'a','b',l->'b','h',l->'h') order by n)
        from jsonb_array_elements(coalesce(t.route_plan->'legs','[]')) with ordinality x(l,n)),'[]')),
    'econ_snapshot',jsonb_build_object('driveH',t.route_plan->'drive_h',
      'legs',coalesce((select jsonb_agg(jsonb_build_object(
        'a',l->'a','b',l->'b','h',l->'h') order by n)
        from jsonb_array_elements(coalesce(t.route_plan->'legs','[]')) with ordinality x(l,n)),'[]'))
  ) order by t.id),'[]'::jsonb)
  from public.trips t
  where auth.uid() is not null
    and exists(select 1 from public.profiles p where p.id=auth.uid() and p.active and p.role='engineer')
    and t.id=any(coalesce(p_trips,'{}'::uuid[]))
    and t.deleted_at is null and t.status in ('finished','done')
    and t.lead_engineer is null and cardinality(coalesce(t.engineer_ids,'{}'::uuid[]))=0
    and exists(select 1 from public.service_orders o where o.legacy_trip_id=t.id)
    and exists(select 1 from public.trip_jobs l join public.jobs j on j.id=l.job_id
      where l.trip_id=t.id and j.deleted_at is null
        and (j.assigned_engineer=auth.uid() or auth.uid()=any(coalesce(j.engineer_ids,'{}'::uuid[]))))
$function$;

-- Планировщик: участки и часы дороги из route_plan.
do $patch$
declare def text := pg_get_functiondef('dlight_private.planner_project_baseline'::regproc);
  a text := $a$legs:=coalesce(trip.plan_econ_snapshot->'legs',trip.econ_snapshot->'legs','[]');$a$;
  b text := $b$coalesce((trip.plan_econ_snapshot->>'driveH')::numeric,(trip.econ_snapshot->>'driveH')::numeric,0)$b$;
begin
  if (length(def)-length(replace(def,a,'')))/length(a)<>1 or (length(def)-length(replace(def,b,'')))/length(b)<>1 then
    raise exception 'planner_project_baseline: фрагменты маршрута не найдены однозначно';
  end if;
  def := replace(def, a, $r$legs:=coalesce(trip.route_plan->'legs','[]');$r$);
  def := replace(def, b, $r$coalesce((trip.route_plan->>'drive_h')::numeric,0)$r$);
  execute def;
end
$patch$;

notify pgrst,'reload schema';
commit;
