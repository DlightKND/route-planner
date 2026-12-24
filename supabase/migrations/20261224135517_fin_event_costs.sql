-- График, этап 3а: время событий по заявке — в её затратах.
-- Событие графика со связью с заявкой (planner_events.job_id) — офис, совещание, обучение, склад — тратит часы людей
-- на эту заявку. Часы = длительность × число людей; отсутствие не считается. Себестоимость часа — ставка
-- fin.cost_rates.labor_cost на дату события (fin.current_cost_rates), прихода у событий нет.
-- Замера у событий нет: событие, которое уже закончилось (Europe/Kyiv), — факт «по графику» целиком; идущее и будущее —
-- ещё план (state: done, now, ahead).
-- Читает заявка (p_job_id) или период (p_from..p_to; при выборе людей — только их часы). Только админ, как
-- fin_request_view и fin_period_finance. Таблицы и прежние функции не меняются.

begin;

create function fin.event_costs(p_job_id uuid, p_from date, p_to date, p_people uuid[], p_now timestamp)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with ev as (
    select e.id, e.job_id, e.kind, e.title, e.date, e.start_h, e.end_h, e.series_id,
      case when p_people is null then e.people
        else array(select x from unnest(e.people) x where x = any(p_people)) end as people,
      coalesce((fin.current_cost_rates(e.date)).labor_cost, 0) as rate,
      case
        when e.date < p_now::date or (e.date = p_now::date and e.end_h <= extract(epoch from p_now::time) / 3600) then 'done'
        when e.date = p_now::date and e.start_h <= extract(epoch from p_now::time) / 3600 then 'now'
        else 'ahead'
      end as state
    from public.planner_events e
    where e.deleted_at is null and e.kind <> 'absence' and e.job_id is not null
      and (p_job_id is null or e.job_id = p_job_id)
      and (p_from is null or e.date >= p_from) and (p_to is null or e.date <= p_to)
      and (p_people is null or e.people && p_people)
  ), rows as (
    select ev.*, round((ev.end_h - ev.start_h) * cardinality(ev.people), 2) as hours,
      case when ev.state = 'done' then round((ev.end_h - ev.start_h) * cardinality(ev.people), 2) else 0 end as past_hours
    from ev
  ), priced as (
    select r.*, round(r.hours * r.rate, 2) as plan_cost, round(r.past_hours * r.rate, 2) as fact_cost
    from rows r
  )
  select jsonb_build_object(
    'events', coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'job_id', r.job_id, 'job_number', j.number, 'kind', r.kind, 'title', r.title,
      'date', r.date, 'start_h', r.start_h, 'end_h', r.end_h, 'series_id', r.series_id, 'state', r.state,
      'people', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) order by p.full_name, p.id), '[]'::jsonb)
        from public.profiles p where p.id = any(r.people)),
      'hours', r.hours, 'past_hours', r.past_hours, 'rate', r.rate, 'plan_cost', r.plan_cost, 'fact_cost', r.fact_cost)
      order by r.date, r.start_h, r.id), '[]'::jsonb),
    'plan', jsonb_build_object('hours', coalesce(sum(r.hours), 0), 'cost', coalesce(sum(r.plan_cost), 0)),
    'fact', jsonb_build_object('hours', coalesce(sum(r.past_hours), 0), 'cost', coalesce(sum(r.fact_cost), 0)),
    'pending_hours', coalesce(sum(r.hours - r.past_hours), 0))
  from priced r
  left join public.jobs j on j.id = r.job_id
$$;

create function public.fin_event_costs(p_job_id uuid default null, p_from date default null, p_to date default null, p_people uuid[] default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
begin
  if p_job_id is null and (p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400) then
    perform fin.raise_error('invalid_period', 'Укажите заявку или период не длиннее года.', 'period', 'P0001');
  end if;
  if p_job_id is not null and not exists(select 1 from public.jobs where id = p_job_id and deleted_at is null) then
    perform fin.raise_error('not_found', 'Заявка не найдена.', 'job_id', 'P0002');
  end if;
  return jsonb_build_object('job_id', p_job_id, 'from', p_from, 'to', p_to)
    || fin.event_costs(p_job_id, p_from, p_to, p_people, now() at time zone 'Europe/Kyiv');
end
$$;

revoke all on function fin.event_costs(uuid, date, date, uuid[], timestamp) from public, anon, authenticated;
revoke all on function public.fin_event_costs(uuid, date, date, uuid[]) from public, anon;
grant execute on function public.fin_event_costs(uuid, date, date, uuid[]) to authenticated, service_role;

commit;
