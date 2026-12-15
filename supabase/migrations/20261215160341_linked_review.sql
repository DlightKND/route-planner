-- Read-only reconciliation is requested on demand, never on the GPS timer.
-- Keep each reason separate. A task can legitimately occur in two lists.
create function fin.flow_review() returns jsonb language sql stable set search_path='' as $$
 with links as materialized (
   select t.id trip_id,t.number trip,t.status trip_status,o.id task_id,o.number task,
          o.status task_status,o.lead_engineer,j.id job_id,j.number job,j.status job_status,j.deleted_at
   from public.trips t cross join lateral fin.flow_members(t.id) x(id)
   join public.service_orders o on o.id=x.id left join public.jobs j on j.id=o.job_id
   where t.deleted_at is null and t.status in ('done','finished','in_progress')
 ), flags as (
   select trip_id,trip,task_id,task,task_status,job_id,job,job_status,
     case when trip_status='in_progress' then 'active' else 'drafts' end kind
   from links where (trip_status='in_progress' and
       (task_status<>'in_progress' or lead_engineer is null or job_status is distinct from 'in_progress' or deleted_at is not null))
     or (trip_status in ('done','finished') and task_status='draft')
   union all
   select null,null,o.id,o.number,o.status,j.id,j.number,j.status,'unfinished'
   from public.service_orders o join public.jobs j on j.id=o.job_id
   where j.deleted_at is null and j.status in ('done','cancelled') and o.status not in ('completed','cancelled')
   union all
   select trip_id,trip,null,null,null,null,null,null,'unsigned'
   from links l where trip_status='done' and not exists(
     select from fin.trip_settlements s where s.trip_id=l.trip_id)
   group by trip_id,trip
 )
 select coalesce(jsonb_object_agg(kind,items),'{}') from (
   select kind,jsonb_agg(jsonb_strip_nulls(to_jsonb(f)-'kind') order by trip,job,task) items
   from flags f group by kind
 ) grouped
$$;
revoke all on function fin.flow_review() from public,anon,authenticated;

create function public.fin_flow_review() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform fin.require_role(array['admin','logist']);
 return fin.flow_review();
end $$;
revoke all on function public.fin_flow_review() from public,anon,authenticated;
grant execute on function public.fin_flow_review() to authenticated;
notify pgrst,'reload schema';
