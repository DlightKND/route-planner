-- Reuse the same plan and closure snapshot for the overview and its next action.
-- CREATE OR REPLACE preserves the existing execute grants and card access checks.
CREATE OR REPLACE FUNCTION public.fin_flow_overview(p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=fin.require_role(array['admin','engineer','logist']); money boolean:=fin.actor_role()='admin';
 ids uuid[]; trips uuid[]; jobs uuid[]; jid uuid; data jsonb; finplan jsonb; actual jsonb; terms jsonb;
 info jsonb; hist jsonb; locked boolean:=false; issue text; stat text; summary jsonb;
 workflow jsonb; pf jsonb;
begin
 if p_kind is null or p_id is null or p_kind not in ('job','order','trip') or not coalesce(dlight_private.responsibility_access(p_kind,p_id),false)
    and not (p_kind='order' and coalesce(dlight_private.order_access(p_id),false)) then raise exception 'Нет доступа к карточке'; end if;
 select array_agg(id) into ids from public.service_orders o where
   (case p_kind when 'job' then job_id=p_id when 'order' then id=p_id else id in (select fin.flow_members(p_id)) end)
   and o.deleted_at is null and coalesce(dlight_private.order_access(id),false);
 jobs:=case when p_kind='job' then array[p_id] else array(select distinct job_id from public.service_orders where id=any(ids)
   and dlight_private.responsibility_access('job',job_id)) end;
 trips:=case when p_kind='trip' then array[p_id] else array(select distinct x from unnest(ids) i cross join lateral fin.flow_trips(i) x
   where dlight_private.responsibility_access('trip',x)) end;
 jid:=jobs[1];
 if p_kind='job' then
   select j.status,jsonb_build_object('description',j.notes,'client',c.name,'machine',concat_ws(' · ',e.model,nullif(e.serial,'')),
     'contact',c.contact_person,'phone',c.phone) into stat,info from public.jobs j left join public.clients c on c.id=j.client_id
     left join public.equipment e on e.id=j.equipment_id where j.id=p_id and j.deleted_at is null;
   if money then
     data:=fin.request_plan_fact(p_id); finplan:=data->'plan'; actual:=data->'fact'; terms:=fin.resolve_terms('job',p_id);
     issue:=fin.flow_close_issue(p_id);
     pf:=data;
     workflow:=jsonb_build_object('tasks',(
       select jsonb_agg(jsonb_build_object('task_id',t->'task_id','closed',t->'closed',
         'trip_fact',t->'trip_fact','work_fact',t->'work_fact') order by n)
       from jsonb_array_elements(pf->'tasks') with ordinality as a(t,n)));
   end if;
   locked:=stat in ('in_progress','done','cancelled') or exists(select from fin.flow_versions where job_id=p_id)
     or exists(select from public.service_orders o where o.job_id=p_id and
       (o.status not in ('draft','assigned','cancelled') or exists(select from fin.trip_circles c where c.task_id=o.id and c.state='fixed')));
 elsif p_kind='order' then
   select o.status,jsonb_build_object('description',coalesce(nullif(o.instructions,''),o.title),'lead',p.full_name,'client',c.name,
     'from',o.date_from,'to',o.date_to,'hours',(select sum((fin.work_plan(w.id)->>'plan_man_hours')::numeric) from fin.task_works w where w.task_id=o.id))
   into stat,info from public.service_orders o left join public.profiles p on p.id=o.lead_engineer
   left join public.jobs j on j.id=o.job_id left join public.clients c on c.id=j.client_id where o.id=p_id;
   if money then
     data:=public.fin_task_economics_view(p_id);
     pf:=data->'plan_fact';
     workflow:=jsonb_build_object(
       'work_count',jsonb_array_length(pf->'works'),'works_without_fact',pf->'works_without_fact');
     finplan:=data#>'{economics,plan}'; terms:=fin.resolve_terms('task',p_id);
     if stat='completed' or exists(select from fin.work_facts where task_id=p_id) or exists(select from fin.material_usage where task_id=p_id)
       or exists(select from fin.trip_settlements where trip_id=any(trips)) then actual:=data#>'{economics,fact}'; end if;
   end if;
   locked:=exists(select from fin.flow_rates where scope_kind='task' and scope_id=p_id);
 else
   select t.status,jsonb_build_object('description',t.notes,'vehicle',coalesce(nullif(v.name,''),t.vehicle_label),
    'team',(select string_agg(full_name,', ' order by full_name) from public.profiles where id=any(fin.trip_crew(t))),
    'km',coalesce(nullif(t.route_plan->>'km','')::numeric,p.route_km_snapshot),
    'points',case when jsonb_typeof(t.route_stops)='array' then jsonb_array_length(t.route_stops) end,
    'departed',d.departed_at,'version',p.plan_version)
   into stat,info from public.trips t left join public.vehicles v on v.id=t.vehicle_id
   left join fin.trip_plans p on p.trip_id=t.id left join fin.flow_departures d on d.trip_id=t.id
   where t.id=p_id and t.deleted_at is null;
   locked:=stat in ('in_progress','finished','done');
   if money then
     data:=public.fin_trip_view(p_id);
     finplan:=jsonb_build_object('income',data#>'{plan_income,total}','cost',data#>'{plan_cost,total}');
     if exists(select from fin.trip_settlements where trip_id=p_id) then
       select jsonb_build_object('income',coalesce(sum((x->>'fact_income')::numeric),0),
         'cost',(select fact_cost->'total' from fin.trip_settlements where trip_id=p_id)) into actual from jsonb_array_elements(fin.trip_split(p_id)) x;
     end if;
     select jsonb_build_object('payer_name',string_agg(distinct tp.name,', '),'router',data->'router_km_sum','savings',data->'km_savings')
      into terms from fin.trip_circles c left join fin.tariff_profiles tp on tp.id=c.payer_profile_id where c.trip_id=p_id and c.state<>'cancelled';
     select jsonb_agg(jsonb_build_object('kind',h.kind,'reason',h.reason,'version',h.plan_version,'at',h.created_at,'by',pr.full_name,
       'plan',jsonb_build_object('income',(select sum((c->>'income_total')::numeric) from jsonb_array_elements(h.snapshot->'circles') c where c->>'state'<>'cancelled'),
         'cost',h.snapshot#>'{trip_plan,plan_cost_total}')) order by h.plan_version,h.created_at) into hist
     from fin.plan_history h left join public.profiles pr on pr.id=h.created_by where h.trip_id=p_id;
   end if;
 end if;
 if info is null then raise exception 'Карточка недоступна'; end if;
 if money and p_kind<>'trip' then
   workflow:=jsonb_build_object('plan_fact',workflow||jsonb_build_object('trips',(
     select jsonb_agg(jsonb_build_object('trip_id',t->'trip_id','status',t->'status','accepted',t->'accepted') order by n)
     from jsonb_array_elements(pf->'trips') with ordinality as a(t,n))));
   if p_kind='order' then
     workflow:=workflow||jsonb_build_object(
       'closed',data->'closed','is_depot',data->'is_depot','depot_accepted',data->'depot_accepted',
       'economics',jsonb_build_object('hours',jsonb_build_object('remainder',data#>'{economics,hours,remainder}')));
   end if;
   select jsonb_agg(jsonb_build_object('version',h.version,'kind',h.kind,'at',h.recorded_at,'reason',h.reason,
     'by',p.full_name,'plan',case when p_kind='job' then h.snapshot->'plan' else
       (select obj->'plan' from jsonb_array_elements(h.snapshot->'tasks') obj where obj->>'id'=p_id::text) end,
     'previous',case when p_kind='job' then h.previous->'plan' else
       (select obj->'plan' from jsonb_array_elements(h.previous->'tasks') obj where obj->>'id'=p_id::text) end)
      order by h.version) into hist from fin.flow_versions h left join public.profiles p on p.id=h.actor where h.job_id=jid;
 end if;
 select jsonb_build_object(
   'jobs',(select jsonb_agg(jsonb_build_object('id',j.id,'number',j.number,'title',c.name,'detail',j.notes,'status',j.status)
      order by j.number) from public.jobs j left join public.clients c on c.id=j.client_id where j.id=any(jobs) and j.deleted_at is null),
   'tasks',(select jsonb_agg(jsonb_build_object('id',o.id,'number',o.number,'title',o.title,'status',o.status,'parent',o.job_id,
     'detail',coalesce(p.full_name,'Ответственный не назначен'),'missing',o.lead_engineer is null,
     'amount',case
       when money and p_kind='order' then finplan->'income'
       when money and p_kind='job' then (select t#>'{plan,income}' from jsonb_array_elements(pf->'tasks') t where t->>'task_id'=o.id::text)
       when money then coalesce(cl.result,fin.task_economics(o.id))#>'{plan,income}' end)
     order by o.number) from public.service_orders o left join public.profiles p on p.id=o.lead_engineer
     left join fin.task_closures cl on cl.task_id=o.id where o.id=any(ids)),
   'trips',(select jsonb_agg(jsonb_build_object('id',t.id,'number',t.number,'title',coalesce(nullif(v.name,''),t.vehicle_label),
     'status',t.status,'detail',t.date_from,'accepted',s.trip_id is not null,'departed',dep.departed_at,
     'amount',case when money then (select sum(c.income_total) from fin.trip_circles c where c.trip_id=t.id and c.task_id=any(ids) and c.state<>'cancelled') end)
     order by t.number) from public.trips t left join public.vehicles v on v.id=t.vehicle_id left join fin.trip_settlements s on s.trip_id=t.id
     left join fin.flow_departures dep on dep.trip_id=t.id where t.id=any(trips) and t.deleted_at is null),
   'works',case when p_kind='order' then (select jsonb_agg(jsonb_build_object('id',w.id,'title',w.title,'status',w.status,
     'detail',(a->>'plan_man_hours')||' чел·ч','amount',case when money then a->'plan_revenue' end) order by w.position,w.id)
      from fin.task_works w cross join lateral fin.work_plan(w.id) a where w.task_id=p_id) end
 ) into summary;
 if p_kind='job' then
    summary:=summary||jsonb_build_object('machine_works',fin.machine_works(p_id,ids,money));
 elsif p_kind='order' then
    info:=info||jsonb_build_object('machine',(select concat_ws(' · ',e.model,nullif(e.serial,'')) from public.service_orders o join public.equipment e on e.id=o.equipment_id where o.id=p_id));
 end if;
 return summary||jsonb_build_object('id',p_id,'status',stat,'info',info,'locked',locked,'money',money,'history',hist,'workflow',workflow,
   'plan',finplan,'fact',actual,'terms',terms,'close_issue',issue,'job_id',jid);
end $function$;
