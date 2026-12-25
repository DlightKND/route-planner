-- Пункт 1 плана «Архитектура планировщика графика» (25.12.2026): выезд без экипажа и задание вне маршрута
-- больше не пропадают из раскладки.
--
-- 1. Выезд без ведущего и инженеров раньше пропускался целиком, а его задания не попадали и в раскладку
--    заданий без выезда. Теперь его ставим по команде его заданий (planner_trip_task_crew — то же правило,
--    что у planner_trip_defaults) и помечаем crew_missing у его брусков.
-- 2. Работа ставилась в выезд только при совпадении точки объекта с точкой маршрута (около 2 м). Задание,
--    не совпавшее ни с одной точкой, пропадало. Теперь оно встаёт перед обратной дорогой с пометкой off_route.
--
-- Признаки добавляются только к таким брускам: отпечаток (basis) остальных групп не меняется, и ручные
-- размещения не становятся устаревшими.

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
  crew_missing boolean;
  off_route jsonb;
begin
  for trip in
    select * from public.trips
    where deleted_at is null and status <> 'cancelled' and date_from is not null
    order by date_from, id
  loop
    crew := array(select distinct x from unnest(array[trip.lead_engineer] || coalesce(trip.engineer_ids, '{}')) x where x is not null);
    -- Выезд без экипажа не пропадает из графика: его ставим по команде его заданий, как planner_trip_defaults,
    -- и помечаем crew_missing. Без команды и у заданий рисовать некому — такой выезд видит только рабочий обзор.
    crew_missing := cardinality(crew) = 0;
    if crew_missing then crew := dlight_private.planner_trip_task_crew(trip.id); end if;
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
        ) || case when crew_missing then '{"crew_missing":true}'::jsonb else '{}'::jsonb end);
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
            ) || case when crew_missing then '{"crew_missing":true}'::jsonb else '{}'::jsonb end || case
              when trip.day_plan ? 'start' then '{}'::jsonb
              else jsonb_build_object('clock_people', to_jsonb(case when cardinality(taskcrew) > 0 then taskcrew else crew end))
            end
          );
        end if;
        encountered := encountered || assignment.id;
      end loop;
    end loop;

    -- Задание выезда, чей объект не совпал ни с одной точкой маршрута, не пропадает: работа встаёт перед
    -- обратной дорогой и помечается off_route. Флаг — только у таких работ: отпечаток остальных не меняется.
    for assignment in
      select o.*
      from public.trip_service_orders l
      join public.service_orders o on o.id = l.order_id
      where l.trip_id = trip.id and o.status <> 'cancelled' and not (o.id = any(encountered))
      order by l.ordinal, o.created_at, o.id
    loop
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
        off_route := jsonb_build_object(
          'source_key', 'work:' || assignment.id || ':' || trip.id,
          'kind', 'work',
          'order_id', assignment.id,
          'trip_id', trip.id,
          'people', to_jsonb(case when cardinality(taskcrew) > 0 then taskcrew else crew end),
          'hours', hours,
          'order_revision', assignment.revision,
          'trip_revision', trip.workbench_revision,
          'needs_assignment', cardinality(taskcrew) = 0,
          'off_route', true
        ) || case when crew_missing then '{"crew_missing":true}'::jsonb else '{}'::jsonb end || case
          when trip.day_plan ? 'start' then '{}'::jsonb
          else jsonb_build_object('clock_people', to_jsonb(case when cardinality(taskcrew) > 0 then taskcrew else crew end))
        end;
        if jsonb_array_length(segments) > 0 and segments->-1->>'kind' = 'road' then
          segments := jsonb_insert(segments, array[(jsonb_array_length(segments) - 1)::text], off_route);
        else
          segments := segments || jsonb_build_array(off_route);
        end if;
      end if;
      encountered := encountered || assignment.id;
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
