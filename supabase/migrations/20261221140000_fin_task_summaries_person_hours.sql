-- Расширение сводок заданий (fin_task_summaries): добавляем разбивку ручных
-- фактических часов по инженерам (fact_hours_by_person) и флаг приёмки факта
-- невыездной работы (depot_accepted), чтобы статистика блока 01 учитывала
-- введённый вручную факт для депо/удалённых заданий. Только чтение; права и сигнатура прежние.
CREATE OR REPLACE FUNCTION public.fin_task_summaries(p_task_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      (select count(*)::integer from fin.task_work_crew c where c.work_id = w.id) as team_size,
      (select round(sum(h.hours), 3)
         from fin.work_facts f
         join fin.work_fact_hours h on h.work_fact_id = f.id
        where f.work_id = w.id) as fact_man_hours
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
            'fact_man_hours', we.fact_man_hours,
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
      coalesce((select count(*)::integer from mat_rows mr where mr.task_id = s.id), 0) as materials_count,
      (select round(sum(we.fact_man_hours), 3) from work_enriched we where we.task_id = s.id) as fact_man_hours,
      coalesce((select tfs.depot_accepted from fin.task_fact_state tfs where tfs.task_id = s.id), false) as depot_accepted,
      coalesce(
        (
          select jsonb_object_agg(ph.profile_id::text, ph.hours)
          from (
            select h.profile_id, round(sum(h.hours), 3) as hours
            from fin.work_facts f
            join fin.work_fact_hours h on h.work_fact_id = f.id
            where f.task_id = s.id
            group by h.profile_id
          ) ph
        ),
        '{}'::jsonb
      ) as fact_hours_by_person,
      coalesce(
        (
          select jsonb_agg(jsonb_build_object('trip_id', tp.trip_id, 'hours', tp.hours) order by tp.trip_id)
          from (
            select p.trip_id, round(sum(p.hours), 3) as hours
            from fin.task_presence p
            where p.task_id = s.id
            group by p.trip_id
          ) tp
        ),
        '[]'::jsonb
      ) as presence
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
    'fact_man_hours', pt.fact_man_hours,
    'depot_accepted', pt.depot_accepted,
    'fact_hours_by_person', pt.fact_hours_by_person,
    'presence', pt.presence,
    'has_warranty', pt.has_warranty,
    'has_service', pt.has_service,
    'works', pt.works,
    'materials', pt.materials
  )), '{}'::jsonb)
    into v_items
  from per_task pt;

  return jsonb_build_object('items', v_items);
end
$function$;
