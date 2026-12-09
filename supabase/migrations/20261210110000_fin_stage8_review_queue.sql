-- Этап 8: перепроверка всего, что закрыто по старым правилам.
--
-- Флаг «Перепроверка» ставится на подтверждённые выезды (done без приёмки),
-- завершённые задания без снимка закрытия и выполненные заявки. Старые итоги
-- берутся из finance_backup_20261204.legacy_totals. Флаг снимается сам:
--   выезд  — при новой приёмке (fin.trip_settlements);
--   задание — при закрытии (fin.task_closures);
--   заявка — когда закрыты все её неотменённые задания.
-- Флаги проверки данных этапа 4 (разделение задания, привязка материала)
-- снимаются вручную: «Проверено».

begin;

-- 1. Флаги перепроверки -------------------------------------------------------------------------
create function fin.legacy_snapshot(p_kind text, p_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v jsonb;
begin
  if to_regclass('finance_backup_20261204.legacy_totals') is null then
    return null;
  end if;
  execute 'select jsonb_build_object(
      ''revenue'', coalesce(legacy_fact_revenue, snapshot_revenue),
      ''cost'', coalesce(legacy_fact_cost, snapshot_cost),
      ''plan_revenue'', coalesce(legacy_plan_revenue, snapshot_plan_revenue),
      ''plan_cost'', coalesce(legacy_plan_cost, snapshot_plan_cost),
      ''km'', coalesce(legacy_km, km),
      ''hours'', coalesce(legacy_hours, hours),
      ''status'', status,
      ''captured_at'', captured_at)
    from finance_backup_20261204.legacy_totals where entity_kind = $1 and entity_id = $2'
    into v using p_kind, p_id;
  return v;
end
$$;

insert into fin.review_flags(entity_kind, entity_id, reason, legacy_snapshot)
select 'trip'::fin.review_entity_kind, t.id, 'Подтверждён по старым правилам — примите выезд заново', fin.legacy_snapshot('trip', t.id)
from public.trips t
where t.deleted_at is null and t.status = 'done'
  and not exists(select 1 from fin.trip_settlements s where s.trip_id = t.id)
  and not exists(select 1 from fin.review_flags f where f.entity_kind = 'trip' and f.entity_id = t.id and f.resolved_at is null);

insert into fin.review_flags(entity_kind, entity_id, reason, legacy_snapshot)
select 'task'::fin.review_entity_kind, o.id, 'Завершено по старым правилам — примите факт и закройте заново', fin.legacy_snapshot('order', o.id)
from public.service_orders o
where o.status = 'completed'
  and not exists(select 1 from fin.task_closures c where c.task_id = o.id)
  and not exists(select 1 from fin.review_flags f where f.entity_kind = 'task' and f.entity_id = o.id
    and f.resolved_at is null and f.reason like 'Завершено по старым правилам%');

insert into fin.review_flags(entity_kind, entity_id, reason, legacy_snapshot)
select 'job'::fin.review_entity_kind, j.id, 'Выполнена по старым правилам — итоги пересчитаются после закрытия заданий', fin.legacy_snapshot('job', j.id)
from public.jobs j
where j.deleted_at is null and j.status = 'done'
  and not exists(select 1 from fin.review_flags f where f.entity_kind = 'job' and f.entity_id = j.id and f.resolved_at is null);

-- 2. Автоснятие флагов ------------------------------------------------------------------------
create function fin.is_rereview_reason(p_reason text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_reason like 'Подтверждён по старым правилам%'
      or p_reason like 'Завершено по старым правилам%'
      or p_reason like 'Выполнена по старым правилам%'
$$;

create function fin.review_resolve_entity(p_kind fin.review_entity_kind, p_id uuid, p_actor uuid)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_n integer;
begin
  update fin.review_flags
     set resolved_at = now(), resolved_by = p_actor, updated_at = now(), updated_by = p_actor, revision = revision + 1
   where entity_kind = p_kind and entity_id = p_id and resolved_at is null and fin.is_rereview_reason(reason);
  get diagnostics v_n = row_count;
  return v_n;
end
$$;

create function fin.on_trip_settlement_resolve()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform fin.review_resolve_entity('trip', new.trip_id, new.accepted_by);
  return new;
end
$$;

create trigger fin_trip_settlement_resolve_review
after insert on fin.trip_settlements
for each row execute function fin.on_trip_settlement_resolve();

create function fin.on_task_closure_resolve()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job uuid;
begin
  perform fin.review_resolve_entity('task', new.task_id, new.closed_by);
  select job_id into v_job from public.service_orders where id = new.task_id;
  if v_job is not null and not exists(
    select 1 from public.service_orders o
    where o.job_id = v_job and o.status <> 'cancelled'
      and not exists(select 1 from fin.task_closures c where c.task_id = o.id)) then
    perform fin.review_resolve_entity('job', v_job, new.closed_by);
  end if;
  return new;
end
$$;

create trigger fin_task_closure_resolve_review
after insert on fin.task_closures
for each row execute function fin.on_task_closure_resolve();

-- 3. RPC: очередь ------------------------------------------------------------------------------
create function public.fin_review_queue()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_items jsonb := '[]'::jsonb;
  v_f record;
  v_new jsonb;
  v_title text;
  v_number bigint;
  v_date date;
  v_extra jsonb;
  v_draft jsonb;
  v_econ jsonb;
  v_tot jsonb;
  v_total integer;
  v_open integer;
begin
  for v_f in
    select * from fin.review_flags where resolved_at is null
    order by case entity_kind when 'trip' then 1 when 'task' then 2 else 3 end, created_at, id
  loop
    v_new := null; v_extra := '{}'::jsonb; v_title := null; v_number := null; v_date := null;
    if v_f.entity_kind = 'trip' then
      select t.number, t.date_from, nullif(t.notes, '') into v_number, v_date, v_title
      from public.trips t where t.id = v_f.entity_id;
      begin
        v_draft := fin.trip_settlement_draft(v_f.entity_id, null);
        v_new := jsonb_build_object('revenue', (v_draft->>'plan_income')::numeric, 'cost', (v_draft->'fact_cost'->>'total')::numeric,
          'km', (v_draft->>'fact_km')::numeric,
          'hours', (select coalesce(sum((t->>'hours')::numeric), 0) from jsonb_array_elements(v_draft->'tasks') t));
        v_extra := jsonb_build_object('stays_undecided', (v_draft->>'stays_undecided')::integer,
          'issues', jsonb_array_length(v_draft->'issues'), 'tasks', v_draft->'task_count');
      exception when others then
        v_extra := jsonb_build_object('error', sqlerrm);
      end;
    elsif v_f.entity_kind = 'task' then
      select o.number, o.date_from, o.title into v_number, v_date, v_title from public.service_orders o where o.id = v_f.entity_id;
      begin
        v_econ := fin.task_economics(v_f.entity_id);
        v_new := jsonb_build_object('revenue', (v_econ->'fact'->>'income')::numeric, 'cost', (v_econ->'fact'->>'cost')::numeric,
          'hours', (v_econ->'hours'->>'distributed')::numeric);
        v_extra := jsonb_build_object('presence_hours', (v_econ->'hours'->>'presence')::numeric,
          'unfinished_works', (v_econ->>'unfinished_works')::integer,
          'unaccepted_trips', (select count(*) from jsonb_array_elements(fin.task_sources(v_f.entity_id)) s where not (s->>'accepted')::boolean),
          'data_check', not fin.is_rereview_reason(v_f.reason));
      exception when others then
        v_extra := jsonb_build_object('error', sqlerrm);
      end;
    else
      select j.number, coalesce(j.scheduled_date, j.created_at::date), nullif(j.notes, '') into v_number, v_date, v_title
      from public.jobs j where j.id = v_f.entity_id;
      v_tot := fin.request_totals(v_f.entity_id);
      v_new := jsonb_build_object('revenue', (v_tot->'fact'->>'income')::numeric, 'cost', (v_tot->'fact'->>'cost')::numeric);
      v_extra := jsonb_build_object('tasks_total', (v_tot->>'tasks_total')::integer, 'tasks_closed', (v_tot->>'tasks_closed')::integer);
    end if;
    v_items := v_items || jsonb_build_object(
      'flag_id', v_f.id,
      'kind', v_f.entity_kind::text,
      'entity_id', v_f.entity_id,
      'number', v_number,
      'title', coalesce(v_title, ''),
      'date', v_date,
      'reason', v_f.reason,
      'rereview', fin.is_rereview_reason(v_f.reason),
      'legacy', v_f.legacy_snapshot,
      'new', v_new,
      'diff', case when v_new is null or v_f.legacy_snapshot is null then null else jsonb_build_object(
        'revenue', round(coalesce((v_new->>'revenue')::numeric, 0) - coalesce((v_f.legacy_snapshot->>'revenue')::numeric, 0), 2),
        'cost', round(coalesce((v_new->>'cost')::numeric, 0) - coalesce((v_f.legacy_snapshot->>'cost')::numeric, 0), 2)) end,
      'extra', v_extra
    );
  end loop;
  select count(*), count(*) filter (where resolved_at is null) into v_total, v_open from fin.review_flags;
  return jsonb_build_object('items', v_items, 'open', v_open, 'total', v_total);
end
$$;

-- Открытые флаги по сущностям — для бейджа «На перепроверке» на карточках.
create function public.fin_review_open_ids()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
begin
  return jsonb_build_object(
    'trip', coalesce((select jsonb_agg(distinct entity_id) from fin.review_flags where resolved_at is null and entity_kind = 'trip'), '[]'::jsonb),
    'task', coalesce((select jsonb_agg(distinct entity_id) from fin.review_flags where resolved_at is null and entity_kind = 'task'), '[]'::jsonb),
    'job', coalesce((select jsonb_agg(distinct entity_id) from fin.review_flags where resolved_at is null and entity_kind = 'job'), '[]'::jsonb)
  );
end
$$;

-- Ручное снятие: флаги проверки данных и заявки без заданий.
create function public.fin_review_resolve(p_operation_id text, p_flag_id uuid, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fin.require_role(array['admin']);
  v_payload jsonb := jsonb_build_object('flag_id', p_flag_id, 'note', p_note);
  v_replay jsonb;
  v_f fin.review_flags;
  v_result jsonb;
begin
  v_replay := fin.op_replay(p_operation_id, 'fin_review_resolve', v_payload);
  if v_replay is not null then
    return v_replay;
  end if;
  select * into v_f from fin.review_flags where id = p_flag_id for update;
  if not found then
    perform fin.raise_error('not_found', 'Флаг не найден.', 'flag_id', 'P0002');
  end if;
  if v_f.resolved_at is not null then
    perform fin.raise_error('already_resolved', 'Флаг уже снят.', 'flag_id', '55000');
  end if;
  if v_f.entity_kind = 'trip' and fin.is_rereview_reason(v_f.reason) then
    perform fin.raise_error('use_trip_accept', 'Выезд снимается с перепроверки приёмкой.', 'flag_id', '55000');
  end if;
  if v_f.entity_kind = 'task' and fin.is_rereview_reason(v_f.reason) then
    perform fin.raise_error('use_task_close', 'Задание снимается с перепроверки закрытием в «Приёмке факта».', 'flag_id', '55000');
  end if;
  if v_f.entity_kind = 'job' and fin.is_rereview_reason(v_f.reason) and exists(
    select 1 from public.service_orders o where o.job_id = v_f.entity_id and o.status <> 'cancelled'
      and not exists(select 1 from fin.task_closures c where c.task_id = o.id)) then
    perform fin.raise_error('tasks_open', 'Сначала закройте задания заявки.', 'flag_id', '55000');
  end if;
  update fin.review_flags
     set resolved_at = now(), resolved_by = v_uid, updated_at = now(), updated_by = v_uid, revision = revision + 1
   where id = p_flag_id;
  v_result := jsonb_build_object('flag_id', p_flag_id, 'resolved', true);
  perform fin.log_audit(v_f.entity_kind::text, v_f.entity_id, 'review_resolve', coalesce(p_note, ''), to_jsonb(v_f), v_result);
  return fin.op_record(p_operation_id, 'fin_review_resolve', v_payload, v_result);
end
$$;

-- 4. Привилегии ---------------------------------------------------------------------------------
revoke all on function
  fin.legacy_snapshot(text, uuid),
  fin.is_rereview_reason(text),
  fin.review_resolve_entity(fin.review_entity_kind, uuid, uuid),
  fin.on_trip_settlement_resolve(),
  fin.on_task_closure_resolve()
from public, anon, authenticated;

revoke all on function
  public.fin_review_queue(),
  public.fin_review_open_ids(),
  public.fin_review_resolve(text, uuid, text)
from public, anon, authenticated;

grant execute on function
  public.fin_review_queue(),
  public.fin_review_open_ids(),
  public.fin_review_resolve(text, uuid, text)
to authenticated, service_role;

commit;
