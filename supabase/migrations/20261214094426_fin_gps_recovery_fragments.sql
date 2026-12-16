-- Exact matches only. An untouched legacy gap which is a recovery part of
-- a rebuilt visit is already decided in that visit. Keep the raw record for
-- history. Do not infer identity from overlapping times or rounded minutes.
create function fin.gps_fragment_ids(tid uuid) returns setof uuid
language sql stable set search_path='' as $$
  select distinct s.id
  from public.trip_stays p
  cross join lateral jsonb_array_elements(p.presence_evidence->'recovery_parts') part
  join public.trip_stays s on s.trip_id=p.trip_id and s.id<>p.id
    and s.stay_from=(part->>'from')::timestamptz and s.stay_to=(part->>'to')::timestamptz
  where p.trip_id=tid and p.recovery_key is not null and not coalesce(p.manual_origin,false)
    and s.job_id=p.job_id and s.vehicle_id=p.vehicle_id
    and s.service_order_id is not distinct from p.service_order_id
    and p.presence_evidence->'job_ids' ? s.job_id::text
    and s.created_at<=p.created_at and s.stay_to>s.stay_from
    and s.status='detected' and s.crew_source='snapshot'
    and s.presence_evidence is null and s.recovery_key is null and s.accepted_intervals is null
    and coalesce(s.recovery_acceptance,'{}'::jsonb)='{}'::jsonb
    and not coalesce(s.manual_origin,false) and not coalesce(s.task_allocations_explicit,false)
    and s.mgr_at is null and s.mgr_by is null and s.minutes_mgr is null
    and s.eng_at is null and s.eng_by is null and s.minutes_eng is null
    and coalesce(s.note,'')=''
    and not exists(select 1 from fin.stay_decisions d where d.stay_id=s.id)
    and not exists(select 1 from fin.stay_task_hours h where h.stay_id=s.id)
$$;
revoke all on function fin.gps_fragment_ids(uuid) from public,anon,authenticated;

-- Use the same filter in the fast journal, detailed history, GPS decisions
-- and settlement (including the review queue). Leave historical snapshots
-- untouched. Fail atomically if a dependency has changed since review.
create or replace function pg_temp.gps_patch(fn regprocedure, needle text, replacement text)
returns void language plpgsql set search_path='' as $$
declare src text := pg_get_functiondef(fn);
begin
  if (length(src)-length(replace(src,needle,'')))/length(needle) <> 1 then
    raise exception 'Unexpected definition of %',fn;
  end if;
  execute replace(src,needle,replacement);
end $$;

select pg_temp.gps_patch(fn::regprocedure,
  'from public.trip_stays s where trip_id=p_trip)',
  'from public.trip_stays s where trip_id=p_trip and s.id not in (select fin.gps_fragment_ids(p_trip)))')
from (values ('dlight_private.trip_journal_snapshot_read(uuid)'),('public.trip_workbench_read(uuid)')) as readers(fn);

select pg_temp.gps_patch('public.fin_gps_review_view(uuid)',
  'where s.trip_id = p_trip_id;',
  'where s.trip_id = p_trip_id and s.id not in (select fin.gps_fragment_ids(p_trip_id));');

select pg_temp.gps_patch('fin.trip_settlement_draft(uuid,integer)',
  'select * from public.trip_stays where trip_id = p_trip_id order by stay_from nulls last, id',
  'select * from public.trip_stays where trip_id = p_trip_id
       and id not in (select fin.gps_fragment_ids(p_trip_id)) order by stay_from nulls last, id');

-- Old browser tabs can still have an obsolete fragment selected. Reject
-- the whole batch before saving history or processing any of the rows.
select pg_temp.gps_patch('public.trip_presence_save(uuid,integer,jsonb,text)',
  $old$perform set_config('dlight.change_reason', p_reason, true);$old$,
  $new$if exists(
          select 1 from jsonb_array_elements(p_stays) el
          where (el->>'id')::uuid in (select fin.gps_fragment_ids(p_trip))
        ) then
          perform fin.raise_error('revision_conflict',
            'Интервал уже входит в составную стоянку. Обновите сверку.', 'review_version','PT409');
        end if;
        perform set_config('dlight.change_reason', p_reason, true);$new$);

-- No permission changes to the patched routines. No update, deletion or
-- automatic approval of a stay. Only detected rows can leave the queue.
drop function pg_temp.gps_patch(regprocedure,text,text);
