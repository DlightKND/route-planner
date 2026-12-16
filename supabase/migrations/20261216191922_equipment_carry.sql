-- A request owns a nonempty set. equipment_id remains the first entry for older clients.
-- NULLs on pre-migration records are intentional: only a dispatcher may resolve them.
alter table fin.task_materials add column carry_material_id uuid;
alter table public.jobs add column equipment_ids uuid[] not null default '{}';
alter table public.service_orders add column equipment_id uuid references public.equipment(id) on delete restrict;
create index service_order_machine on public.service_orders(job_id,equipment_id);
create index jobs_machine_ids on public.jobs using gin(equipment_ids);
alter table public.jobs disable trigger jobs_activity_history;
update public.jobs set equipment_ids=array[equipment_id] where equipment_id is not null;
alter table public.jobs enable trigger jobs_activity_history;
update public.service_orders o set equipment_id=j.equipment_id from public.jobs j
 where o.job_id=j.id and j.equipment_id is not null;

-- A handoff is either unclaimed, assigned to exactly one work, or written off.
create table fin.work_carry (
 source_id uuid primary key references fin.task_works(id) on delete restrict,
 root_id uuid not null references fin.task_works(id) on delete restrict,
 job_id uuid not null references public.jobs(id) on delete restrict,
 equipment_id uuid not null references public.equipment(id) on delete restrict,
 target_id uuid unique references fin.task_works(id) on delete set null,
 hours numeric(10,3) not null check(hours>0 and hours<10000000),
 crew int not null check(crew between 1 and 100),
 bill numeric(16,2) not null check(bill>=0), rate numeric(14,2) not null,
 base_hours numeric(10,3) not null, base_bill numeric(16,2) not null,
 payer text check(payer in ('own','client')), reason text, materials jsonb not null, terms jsonb not null,
 off_at timestamptz, off_by uuid, off_reason text,
 check (off_at is null or (target_id is null and off_by is not null and nullif(btrim(off_reason),'') is not null))
);
create index work_carry_pick on fin.work_carry(job_id,equipment_id) where off_at is null and target_id is null;
create table fin.carry_history (
 id bigint generated always as identity primary key, root_id uuid not null, job_id uuid not null,
 happened timestamptz not null default clock_timestamp(), actor uuid default auth.uid(), note text not null
);
create index carry_history_root on fin.carry_history(root_id,id);
alter table fin.work_carry enable row level security;
alter table fin.carry_history enable row level security;
revoke all on fin.work_carry,fin.carry_history from public,anon,authenticated;

-- Fail closed on definition drift. Change the established RPCs without bypassing role,
-- optimistic revision, transition, GPS acceptance, offline replay or history checks.
create function pg_temp.edit_equipment_fn(sig regprocedure,old_text text,new_text text)
returns void language plpgsql as $$
declare body text:=pg_get_functiondef(sig);
begin
 if array_length(string_to_array(body,old_text),1)<>2 or strpos(body,old_text)=0 then
   raise exception 'Expected one match in % for %',sig,old_text;
 end if;
 execute replace(body,old_text,new_text);
end $$;

create function fin.machine_job_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and old.status<>new.status and cardinality(old.equipment_ids)=0 then
   raise exception 'Укажите технику заявки до смены стадии';
 end if;
 if tg_op='INSERT' and cardinality(new.equipment_ids)=0 and new.equipment_id is not null then
   new.equipment_ids:=array[new.equipment_id];
 end if;
 if tg_op='INSERT' or new.equipment_ids is distinct from old.equipment_ids or new.client_id is distinct from old.client_id or new.equipment_id is distinct from old.equipment_id then
   if tg_op='UPDATE' and fin.actor_role() is distinct from 'admin' then raise exception 'Технику меняет диспетчер'; end if;
   if cardinality(new.equipment_ids)=0 or array_ndims(new.equipment_ids)<>1 or array_lower(new.equipment_ids,1)<>1
     or cardinality(new.equipment_ids)<>(select count(*) from public.equipment e where e.id=any(new.equipment_ids)
           and e.client_id=new.client_id and e.deleted_at is null) then raise exception 'Выберите технику клиента без повторов'; end if;
   if new.equipment_id is distinct from new.equipment_ids[1] then raise exception 'Обновите список техники заявки'; end if;
   if exists(select from public.service_orders o where o.job_id=new.id and o.equipment_id is not null
      and not(o.equipment_id=any(new.equipment_ids))) then raise exception 'Техника уже используется в задании'; end if;
 end if;
 if new.status in ('done','cancelled') and (tg_op='INSERT' or new.status<>old.status) then
   if exists(select from public.service_orders where job_id=new.id and deleted_at is null and equipment_id is null) then
    raise exception 'Сначала укажите технику всех заданий';
   end if;
   if exists(select from fin.work_carry where job_id=new.id and target_id is null and off_at is null) then
    raise exception 'Остались работы. Подтвердите списание с причиной в карточке заявки';
   end if;
 end if;
 return new;
end $$;
create trigger equipment_job before insert or update of equipment_id,equipment_ids,status,client_id on public.jobs
 for each row execute function fin.machine_job_guard();

create function fin.machine_task_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare ids uuid[];
begin
 if tg_op='UPDATE' then
   if old.equipment_id is null and new.status<>old.status then raise exception 'Укажите технику задания до смены стадии'; end if;
   if old.equipment_id is not null and (old.equipment_id is distinct from new.equipment_id or new.job_id is distinct from old.job_id) then
     raise exception 'Техника задания зафиксирована';
   end if;
   if new.equipment_id is not distinct from old.equipment_id and old.job_id is not distinct from new.job_id then return new; end if;
   if fin.actor_role() is distinct from 'admin' then raise exception 'Привязка доступна диспетчеру'; end if;
 end if;
 if new.job_id is null then
   if tg_op='INSERT' or not exists(select from public.equipment where id=new.equipment_id and deleted_at is null) then raise exception 'Выберите заявку и технику'; end if;
 else
   select equipment_ids into ids from public.jobs where id=new.job_id and deleted_at is null for update;
   if new.equipment_id is null and cardinality(ids)=1 then new.equipment_id:=ids[1]; end if;
   if not coalesce(new.equipment_id=any(ids),false) then raise exception 'Выберите одну единицу техники из заявки'; end if;
 end if;
 return new;
end $$;
create trigger equipment_task before insert or update of equipment_id,job_id,status on public.service_orders
 for each row execute function fin.machine_task_guard();

select pg_temp.edit_equipment_fn('dlight_private.order_save(uuid,integer,jsonb,uuid[],jsonb)',
 'instructions, created_by, job_id)','instructions, created_by, job_id, equipment_id)');
select pg_temp.edit_equipment_fn('dlight_private.order_save(uuid,integer,jsonb,uuid[],jsonb)',
 E'      p_jobs[1]\n    );', $q$      p_jobs[1], nullif(p_data->>'equipment_id','')::uuid
    );$q$);

create function fin.write_carry(jid uuid,ids uuid[],why text) returns void language plpgsql set search_path='' as $$
declare a fin.work_carry; details jsonb:='[]'; who uuid:=auth.uid();
begin
 if nullif(btrim(why),'') is null or length(why)>1000 or coalesce(cardinality(ids),0)=0 then raise exception 'Укажите причину списания'; end if;
 for a in select * from fin.work_carry where job_id=jid and source_id=any(ids) and target_id is null and off_at is null order by source_id for update loop
   update fin.work_carry set off_at=now(),off_by=who,off_reason=btrim(why) where source_id=a.source_id;
   details:=details||jsonb_build_object('source',a.source_id,'equipment',a.equipment_id,'hours',a.hours,'title',(select title from fin.task_works where id=a.source_id),'materials',(select coalesce(jsonb_agg(x-array['sale_price','unit_cost']),'[]') from jsonb_array_elements(a.materials) x));
   insert into fin.carry_history(root_id,job_id,note) values(a.root_id,jid,'Списана · '||a.hours||' чел·ч · '||btrim(why));
 end loop;
 if jsonb_array_length(details)<>cardinality(ids) then raise exception 'Состав остатков изменился. Обновите заявку'; end if;
 insert into public.job_history(job_id,actor_id,event,changed_fields,snapshot)
 select jid,who,'Списание остатков · '||btrim(why),jsonb_build_object('remainders',details),to_jsonb(j) from public.jobs j where j.id=jid;
end $$;
create function public.fin_carry_writeoff(p_job_id uuid,p_source uuid,p_reason text) returns void
 language plpgsql security definer set search_path='' as $$
begin
 perform fin.require_role(array['admin']);
 perform 1 from public.jobs where id=p_job_id and deleted_at is null and status not in ('done','cancelled') for update;
 if not found or not coalesce(dlight_private.responsibility_manager('job',p_job_id),false) then raise exception 'Нет доступа к списанию'; end if;
 perform fin.write_carry(p_job_id,array[p_source],p_reason);
end $$;

select pg_temp.edit_equipment_fn('dlight_private.request_finance_save(uuid,jsonb,jsonb,jsonb)',
 'client_id, equipment_id, status,','client_id, equipment_id, equipment_ids, status,');
select pg_temp.edit_equipment_fn('dlight_private.request_finance_save(uuid,jsonb,jsonb,jsonb)',
 $q$      nullif(p_rec->>'equipment_id', '')::uuid,$q$,
 $q$      nullif(p_rec->>'equipment_id', '')::uuid,
      array(select jsonb_array_elements_text(p_rec->'equipment_ids')::uuid),$q$);
select pg_temp.edit_equipment_fn('dlight_private.request_finance_save(uuid,jsonb,jsonb,jsonb)',
 '    update public.jobs
       set client_id', $q$
    if p_rec ? 'equipment_ids' and p_rec ? 'previous_equipment_ids'
      and to_jsonb(job.equipment_ids)<>p_rec->'previous_equipment_ids'
      and to_jsonb(job.equipment_ids)<>p_rec->'equipment_ids' then raise exception 'Техника заявки изменилась. Обновите карточку'; end if;
    if job.status<>'done' and p_rec->>'status'='done' and p_rec ? 'writeoff_ids' then
      perform fin.write_carry(jid,array(select jsonb_array_elements_text(p_rec->'writeoff_ids')::uuid),p_rec->>'writeoff_reason');
    end if;
    update public.jobs
       set equipment_ids=case when p_rec ? 'equipment_ids' then array(select jsonb_array_elements_text(p_rec->'equipment_ids')::uuid)
         when cardinality(job.equipment_ids)<=1 then array_remove(array[nullif(p_rec->>'equipment_id','')::uuid],null)
         else job.equipment_ids end,
           client_id$q$);

create function public.fin_machine_assign(p_kind text,p_id uuid,p_equipment_ids uuid[]) returns void
 language plpgsql security definer set search_path='' as $$
begin
 perform fin.require_role(array['admin']);
 if p_kind='job' then
   update public.jobs set equipment_ids=p_equipment_ids,equipment_id=p_equipment_ids[1]
     where id=p_id and deleted_at is null and cardinality(equipment_ids)=0;
 elsif p_kind='order' and cardinality(p_equipment_ids)=1 and p_equipment_ids[1] is not null then
   update public.service_orders set equipment_id=p_equipment_ids[1],revision=revision+1,updated_at=now()
     where id=p_id and deleted_at is null and equipment_id is null;
 else raise exception 'Укажите технику'; end if;
 if not found then raise exception 'Запись изменилась. Обновите проверку'; end if;
 if p_kind='order' then
   insert into public.service_order_history(order_id,actor_id,reason,snapshot)
    values(p_id,auth.uid(),'Привязана техника',dlight_private.order_snapshot(p_id));
 end if;
end $$;

create function fin.machine_queue() returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(q) order by q.kind,q.number),'[]') from (
 select 'job' kind,j.id,j.number,j.title,j.client_id,null::uuid parent,null::bigint parent_number,'{}'::uuid[] choices
 from public.jobs j where j.deleted_at is null and cardinality(j.equipment_ids)=0
 union all
 select 'order',o.id,o.number,o.title,j.client_id,o.job_id,j.number,j.equipment_ids from public.service_orders o left join public.jobs j on j.id=o.job_id
 where o.deleted_at is null and o.equipment_id is null) q
$$;
select pg_temp.edit_equipment_fn('public.fin_flow_review()','return fin.flow_review();',
 $q$return fin.flow_review()||jsonb_build_object('machines',fin.machine_queue());$q$);
select pg_temp.edit_equipment_fn('public.fin_flow_alerts()','return jsonb_build_object(',
 $q$return jsonb_build_object('machines',jsonb_array_length(fin.machine_queue()),$q$);
select pg_temp.edit_equipment_fn('public.record_equipment_service(uuid,date,numeric,uuid,uuid,text)',
 'j.equipment_id = p_equipment','p_equipment=any(j.equipment_ids) and exists(select from public.service_orders o where o.job_id=j.id and o.equipment_id=p_equipment and o.deleted_at is null)');

create or replace function public.register_equipment_visit(p_job uuid) returns void
 language plpgsql security definer set search_path='' as $$
declare rec record;
begin
 if not public.is_staff() then raise exception 'Нужен вход в систему'; end if;
 for rec in select o.equipment_id,coalesce(max(o.date_to),max(j.scheduled_date),current_date) d,
     bool_or(wc.is_service and w.status='done') maint
    from public.jobs j join public.service_orders o on o.job_id=j.id
    left join fin.task_works w on w.task_id=o.id left join fin.work_catalog wc on wc.id=w.catalog_id
    where j.id=p_job and j.status='done' and o.status='completed' and o.deleted_at is null group by o.equipment_id loop
   update public.equipment set last_visit=greatest(last_visit,rec.d),
    last_service=case when rec.maint then greatest(last_service,rec.d) else last_service end where id=rec.equipment_id;
 end loop;
end $$;
create or replace function public.register_repair_warranty(p_job uuid,p_days integer default null) returns date
 language plpgsql security definer set search_path='' as $$
declare days integer; result date;
begin
 if not public.is_staff() then raise exception 'Нужен вход в систему'; end if;
 perform 1 from public.jobs where id=p_job and status='done' for update;
 if not found then return null; end if;
 days:=coalesce(nullif(p_days,0),(select repair_warranty_days from public.settings where id=true),0);
 if days<=0 then return null; end if;
 insert into public.repair_warranties(equipment_id,origin_job_id,covers,until)
 select o.equipment_id,p_job,left(string_agg(w.title,', ' order by o.number,w.position,w.id),300),current_date+days
 from public.service_orders o join fin.task_works w on w.task_id=o.id
 where o.job_id=p_job and o.status='completed' and o.deleted_at is null and o.equipment_id is not null
   and w.status='done' and not coalesce((fin.resolve_terms('work',w.id)->>'warranty')::boolean,false)
   and not exists(select from public.repair_warranties r where r.origin_job_id=p_job and r.equipment_id=o.equipment_id)
 group by o.equipment_id;
 if found then result:=current_date+days; end if;
 return result;
end $$;

-- Lock the commercial quantity, independent of the headcount actually assigned.
select pg_temp.edit_equipment_fn('fin.work_plan(uuid)','  v_plan_cost := round(v_plan_man_hours',
 $q$  if exists(select from fin.work_carry where target_id=p_work_id) then
    select hours,bill,rate into v_plan_man_hours,v_plan_revenue,v_rate from fin.work_carry where target_id=p_work_id;
  end if;
  v_plan_cost := round(v_plan_man_hours$q$);
select pg_temp.edit_equipment_fn('fin.work_plan(uuid)', $a$'has_fact', v_has_fact,$a$,
 $q$'carry_from',(select o.number from fin.work_carry c join fin.task_works w on w.id=c.source_id join public.service_orders o on o.id=w.task_id where c.target_id=p_work_id),
    'has_fact', v_has_fact,$q$);
select pg_temp.edit_equipment_fn('fin.flow_price_task(uuid)', 'where task_id=tid and status=',
 'where task_id=tid and not exists(select from fin.work_carry c where c.target_id=fin.task_works.id) and status=');

-- Bill one work once. Keep per-visit rates and manual amounts when apportioning its income.
create function fin.visit_amounts(wid uuid) returns table(id uuid,hours numeric,raw numeric,cost numeric)
 language sql stable set search_path='' as $$
 select f.id,h.qty,coalesce(f.revenue_override,round(h.qty*coalesce((fr.terms->>'effective_work_rate')::numeric,
    (fin.resolve_terms('work',wid)->>'effective_work_rate')::numeric,0),2)),
    round(h.qty*coalesce(fr.labor_cost,(fin.current_cost_rates()).labor_cost,0),2)
 from fin.work_facts f left join fin.flow_fact_rates fr on fr.work_id=f.work_id and fr.trip_id is not distinct from f.trip_id
 cross join lateral (select coalesce(sum(hours),0) qty from fin.work_fact_hours where work_fact_id=f.id) h
 where f.work_id=wid
$$;
create function fin.work_settlement(wid uuid) returns jsonb language sql stable set search_path='' as $$
 with src as materialized (
 select w.status='done' done,fin.work_plan(w.id) p from fin.task_works w where w.id=wid
 ), vals as (
 select done,(p->>'plan_man_hours')::numeric plan,(p->>'plan_revenue')::numeric price,
 (p->>'effective_work_rate')::numeric rate,totals.*
 from src cross join (select coalesce(sum(hours),0) fact,coalesce(sum(raw),0) raw,coalesce(sum(cost),0) cost
   from fin.visit_amounts(wid)) totals)
 select jsonb_build_object('plan',plan,'fact',fact,'price',price,'rate',rate,'done',done,
  'income',case when done or fact>=plan then price else least(price,raw) end,
  'cost',cost,'remaining',case when done then 0 else greatest(0,plan-fact) end)
 from vals
$$;
-- Round cumulative shares so they always sum to the exact price, including a zero-hour completion.
create function fin.fact_share(fid uuid,wid uuid) returns numeric language sql stable set search_path='' as $$
 with weights as (select id,case when sum(raw) over()>0 then raw else hours end h from fin.visit_amounts(wid)),
 totals as (select id,sum(h) over(order by id) cum,h,sum(h) over() total,row_number() over(order by id) rn from weights),
 a as materialized (select (fin.work_settlement(wid)->>'income')::numeric income)
 select case when total=0 then case when rn=1 then income else 0 end
 else round(income*cum/total,2)-round(income*(cum-h)/total,2) end from totals cross join a where id=fid
$$;
select pg_temp.edit_equipment_fn('fin.work_fact_money(uuid)', $a$'revenue', round(v_revenue, 2),$a$,
 $q$'revenue', case when exists(select from fin.task_closures cl where cl.task_id=v_f.task_id and not (cl.result ? 'equipment_version'))
     then round(v_revenue,2) else fin.fact_share(v_f.id,v_f.work_id) end,$q$);
select pg_temp.edit_equipment_fn('public.fin_task_fact_view(uuid)', $a$'id', w.id, 'title', w.title,$a$,
 $q$'id', w.id, 'title', w.title, 'settlement',case when not v_hide_money and not exists(select from fin.task_closures where task_id=p_task_id) then fin.work_settlement(w.id) end,$q$);

create function fin.release_work(tid uuid,decisions jsonb) returns void language plpgsql set search_path='' as $$
declare a public.service_orders; w fin.task_works; calc jsonb; opt jsonb; base numeric; amt numeric; qty numeric;
 extra numeric; paid numeric; rate numeric; payer text; reason text; root uuid; mats jsonb;
begin
 select * into strict a from public.service_orders where id=tid;
 if a.equipment_id is null then raise exception 'Укажите технику задания'; end if;
 perform 1 from public.jobs where id=a.job_id for update;
 for w in select * from fin.task_works where task_id=tid order by id for update loop
   if w.status='done' then
     -- A zero-hour completion still earns its budget, without creating any hours.
     if not exists(select from fin.work_facts where work_id=w.id) then
       insert into fin.work_facts(task_id,work_id,updated_by) values(tid,w.id,auth.uid());
     end if;
     continue;
   end if;
   if a.job_id is null then raise exception 'Для переноса незавершённой работы требуется заявка'; end if;
   calc:=fin.work_settlement(w.id); opt:=decisions->w.id::text;
   base:=(calc->>'remaining')::numeric;
   if opt ? 'base' and (opt->>'base')::numeric<>base then raise exception 'План изменился. Загрузите задание заново'; end if;
   qty:=round(coalesce((opt->>'hours')::numeric,base),3);
   if qty<=0 or qty>=10000000 then raise exception 'Переоценка объёма · укажите оставшиеся чел·ч для «%»',w.title; end if;
   payer:=case when qty>base then opt->>'payer' end; reason:=nullif(btrim(opt->>'reason'),'');
   if qty>base and coalesce(payer,'') not in ('own','client') then raise exception 'Выберите плательщика для «%»',w.title; end if;
   if (payer='client' or qty<base) and reason is null then raise exception 'Укажите причину изменения объёма для «%»',w.title; end if;
   rate:=(calc->>'rate')::numeric;
   amt:=(calc->>'price')::numeric-(calc->>'income')::numeric;
   extra:=greatest(0,qty-base);
   paid:=case when qty<base then least(amt,round(qty*rate,2)) else amt end;
   select coalesce(jsonb_agg(to_jsonb(m)||jsonb_build_object('qty_plan',left_qty)) filter(where left_qty>0),'[]') into mats
    from fin.task_materials m cross join lateral (
     select m.qty_plan-coalesce(sum(u.qty),0) left_qty from fin.material_usage u where u.material_id=m.id
    ) s where m.work_id=w.id;
   root:=coalesce((select root_id from fin.work_carry where target_id=w.id),w.id);
   insert into fin.work_carry(source_id,root_id,job_id,equipment_id,hours,crew,bill,rate,base_hours,base_bill,payer,reason,materials,terms)
    values(w.id,root,a.job_id,a.equipment_id,qty,w.crew_size,paid+case when payer='client' then round(extra*rate,2) else 0 end,
      rate,least(qty,base),paid,payer,reason,mats,fin.resolve_terms('work',w.id));
   insert into fin.carry_history(root_id,job_id,note) values(root,a.job_id,
    concat('№',a.number,' · остаток ',qty,' чел·ч',case payer when 'own' then ' · за свой счёт' when 'client' then ' · согласовано с клиентом' else '' end,
    case when reason is not null then ' · '||reason else '' end));
 end loop;
end $$;
-- Extend the original signature in place of adding an ambiguous PostgREST overload.
do $migration$
declare sig regprocedure:='public.fin_task_close(text,uuid,text,integer)'; body text:=pg_get_functiondef(sig);
begin
 body:=replace(body,'p_revision integer DEFAULT NULL::integer)', 'p_revision integer DEFAULT NULL::integer, p_carry jsonb DEFAULT null)');
 body:=replace(body,$a$'revision', p_revision);$a$,$a$'revision', p_revision)||case when p_carry is null then '{}'::jsonb else jsonb_build_object('carry',p_carry) end;$a$);
 body:=replace(body,'(v_remainder > 0 or v_unfinished > 0)','v_remainder > 0');
 body:=replace(body,'  v_econ := fin.task_economics(p_task_id)', $a$  perform fin.release_work(p_task_id,p_carry);
  v_econ := jsonb_build_object('equipment_version',1) || fin.task_economics(p_task_id)$a$);
 if body like '%(v_remainder > 0 or v_unfinished > 0)%' or body not like '%p_carry jsonb%' or body not like '%fin.release_work(%' or body not like '%jsonb_build_object(''carry'',p_carry)%' then raise exception 'Unexpected task close definition'; end if;
 drop function public.fin_task_close(text,uuid,text,integer);
 execute body;
end $migration$;
revoke all on function public.fin_task_close(text,uuid,text,integer,jsonb) from public,anon;
grant execute on function public.fin_task_close(text,uuid,text,integer,jsonb) to authenticated;
select pg_temp.edit_equipment_fn('public.fin_task_reopen(text,uuid,text)','  delete from fin.task_closures',
 $q$  perform 1 from public.jobs where id=v_task.job_id for update;
  if exists(select from fin.work_carry c join fin.task_works w on w.id=c.source_id where w.task_id=p_task_id and (c.target_id is not null or c.off_at is not null)) then
    raise exception 'Остаток уже списан или передан в другое задание';
  end if;
  with removed as (delete from fin.work_carry c using fin.task_works w where c.source_id=w.id and w.task_id=p_task_id returning c.*)
  insert into fin.carry_history(root_id,job_id,note) select root_id,job_id,'Переоткрытие №'||v_task.number||' · остаток отозван' from removed;
  delete from fin.task_closures$q$);


create function fin.take_carry() returns trigger language plpgsql security definer set search_path='' as $$
declare c fin.work_carry; w fin.task_works; wid uuid; pos integer:=0;
begin
 if new.job_id is null then return new; end if;
 perform 1 from public.jobs where id=new.job_id for update;
 for c in select * from fin.work_carry where job_id=new.job_id and equipment_id=new.equipment_id
       and off_at is null and target_id is null order by source_id for update loop
   select * into strict w from fin.task_works where id=c.source_id;
   pos:=pos+1;
   insert into fin.task_works(task_id,catalog_id,title,labor_hours,crew_size,norm_hours,position,updated_by)
   values(new.id,w.catalog_id,w.title,c.hours,c.crew,greatest(.001,round(c.hours/c.crew,3)),pos,auth.uid()) returning id into wid;
   insert into fin.task_work_crew(work_id,profile_id) select wid,p from unnest(fin.task_participants(new.id)) p limit c.crew;
   insert into fin.task_materials(task_id,work_id,stock_id,title,unit,qty_plan,sale_price,unit_cost,updated_by,carry_material_id)
    select new.id,wid,s.id,m.title,m.unit,m.qty_plan,m.sale_price,m.unit_cost,auth.uid(),m.id
     from jsonb_populate_recordset(null::fin.task_materials,c.materials) m left join public.stock_catalog s on s.id=m.stock_id;
   update fin.work_carry set target_id=wid where source_id=c.source_id;
   insert into fin.flow_rates(scope_kind,scope_id,terms) values('work',wid,c.terms||jsonb_build_object('scope_id',wid,'effective_work_rate',c.rate))
    on conflict(scope_kind,scope_id) do update set terms=excluded.terms;
   insert into fin.work_plan_rates(work_id,work_rate,labor_cost) values(wid,c.rate,coalesce((fin.current_cost_rates()).labor_cost,0))
    on conflict(work_id) do update set work_rate=excluded.work_rate;
   insert into fin.carry_history(root_id,job_id,note) values(c.root_id,c.job_id,'Передана в №'||new.number||' · '||c.hours||' чел·ч');
 end loop;
 return new;
end $$;
create trigger take_carry after insert on public.service_orders for each row execute function fin.take_carry();

create function fin.return_carry() returns trigger language plpgsql security definer set search_path='' as $$
declare c fin.work_carry;
begin
 select * into c from fin.work_carry where target_id=old.id for update;
 if not found then return old; end if;
 perform 1 from public.jobs where id=c.job_id for update;
 if fin.work_has_fact(old.id) or exists(select from fin.material_usage where work_id=old.id) then
   raise exception 'Нельзя вернуть остаток с принятым фактом';
 end if;
 update fin.work_carry set target_id=null where source_id=c.source_id;
 delete from fin.flow_rates where scope_kind='work' and scope_id=old.id;
 insert into fin.carry_history(root_id,job_id,note)
 values(c.root_id,c.job_id,'Возврат из №'||(select number from public.service_orders where id=old.task_id)||' · '||c.hours||' чел·ч');
 return old;
end $$;
create trigger return_carry before delete on fin.task_works for each row execute function fin.return_carry();
create function fin.cancel_carry() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.status='cancelled' and old.status<>'cancelled' then
   delete from fin.task_works w using fin.work_carry c where c.target_id=w.id and w.task_id=new.id;
 end if;
 return new;
end $$;
create trigger cancel_carry before update of status on public.service_orders for each row execute function fin.cancel_carry();

-- Only original work plus approved additions count in request totals.
create function fin.carry_net(tid uuid,p jsonb) returns jsonb language plpgsql stable set search_path='' as $$
declare c fin.work_carry; part jsonb; k text; subcost numeric; matcost numeric; sale numeric;
begin
 for c in select c1.* from fin.work_carry c1 join fin.task_works w on w.id=c1.target_id where w.task_id=tid loop
   subcost:=round(c.base_hours*(fin.work_plan(c.target_id)->>'labor_cost')::numeric,2);
   select coalesce(sum(round(m.qty_plan*m.unit_cost,2)),0),
          coalesce(sum(round(m.qty_plan*fin.material_unit_sale(m.sale_price,m.unit_cost,
           coalesce((c.terms->>'warranty')::boolean,false),coalesce((c.terms->>'materials_at_cost')::boolean,false)),2)),0)
     into matcost,sale from fin.task_materials m where m.work_id=c.target_id
      and exists(select from jsonb_array_elements(c.materials) orig where orig->>'id'=m.carry_material_id::text);
   part:=jsonb_build_object('labor_revenue',c.base_bill,'labor_cost',subcost,'man_hours',c.base_hours,
    'materials_sale',sale,'materials_cost',matcost,'cost',subcost+matcost,'income',c.base_bill+sale);
   for k in select jsonb_object_keys(part) loop
     p:=jsonb_set(p,array[k],to_jsonb((p->>k)::numeric-(part->>k)::numeric));
   end loop;
 end loop;
 return p;
end $$;
select pg_temp.edit_equipment_fn('fin.request_plan_fact(uuid)','    v_work := v_closed',
 $q$    v_econ:=jsonb_set(v_econ,'{plan}',fin.carry_net(v_t.id,v_econ->'plan'));
    v_work := v_closed$q$);
select pg_temp.edit_equipment_fn('fin.request_totals(uuid)','o.status, cl.result, cl.closed_at',
 $q$o.status, case when cl.result is not null then jsonb_set(cl.result,'{plan}',fin.carry_net(o.id,cl.result->'plan')) end result, cl.closed_at$q$);

create function fin.machine_works(jid uuid,visible uuid[],money boolean) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
 'id',w.id,'title',w.title,'equipment_id',o.equipment_id,'machine',concat_ws(' · ',e.model,nullif(e.serial,'')),
 'task',o.id,'number',o.number,'source',c.source_id,'crew',coalesce(c.crew,w.crew_size),
 'hours',coalesce(c.hours,(fin.work_plan(w.id)->>'plan_man_hours')::numeric),
 'status',case when c.off_at is not null then 'off' when c.payer is not null then 'extra' when c.source_id is not null then 'pool'
   when w.status='done' then 'done' when o.status in ('in_progress','paused','review') then 'active' else 'plan' end,
 'materials',(select jsonb_agg(jsonb_build_object('title',m->>'title','qty',m->'qty_plan','unit',m->>'unit')) from jsonb_array_elements(c.materials) m),
 'income',case when money then c.bill end,'rate',case when money then c.rate end,
 'history',case when money then (select jsonb_agg(jsonb_build_object('at',h.happened,'note',h.note,'actor',p.full_name) order by h.id)
 from fin.carry_history h left join public.profiles p on p.id=h.actor where h.root_id=coalesce(back.root_id,w.id)) end)
 order by o.equipment_id,o.number,w.position,w.id),'[]')
 from public.service_orders o join fin.task_works w on w.task_id=o.id
 left join public.equipment e on e.id=o.equipment_id
 left join fin.work_carry c on c.source_id=w.id
 left join fin.work_carry back on back.target_id=w.id
 where o.job_id=jid and o.id=any(visible) and o.deleted_at is null and o.status<>'cancelled' and c.target_id is null
$$;
select pg_temp.edit_equipment_fn('public.fin_flow_overview(text,uuid)','and coalesce(dlight_private.order_access(id),false);',
 'and o.deleted_at is null and coalesce(dlight_private.order_access(id),false);');
select pg_temp.edit_equipment_fn('public.fin_flow_overview(text,uuid)','return summary||jsonb_build_object(',
 $q$if p_kind='job' then
    summary:=summary||jsonb_build_object('machine_works',fin.machine_works(p_id,ids,money));
 elsif p_kind='order' then
    info:=info||jsonb_build_object('machine',(select concat_ws(' · ',e.model,nullif(e.serial,'')) from public.service_orders o join public.equipment e on e.id=o.equipment_id where o.id=p_id));
 end if;
 return summary||jsonb_build_object($q$);

create function public.fin_carry_list(p_job_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare money boolean:=fin.actor_role()='admin'; visible uuid[];
begin
 perform fin.require_role(array['admin','logist','engineer']);
 if not coalesce(dlight_private.responsibility_access('job',p_job_id),false) then raise exception 'Нет доступа к заявке'; end if;
 select array_agg(id) into visible from public.service_orders where job_id=p_job_id and dlight_private.order_access(id);
 return (select jsonb_build_object('equipment_ids',equipment_ids,'client_id',client_id,'items',
  (select coalesce(jsonb_agg(case when money then v else v-array['history','income','rate'] end),'[]')
   from jsonb_array_elements(fin.machine_works(p_job_id,visible,money)) v where v->>'status' in ('pool','extra')))
  from public.jobs where id=p_job_id and deleted_at is null);
end $$;
revoke all on function public.fin_carry_list(uuid), public.fin_carry_writeoff(uuid,uuid,text), public.fin_machine_assign(text,uuid,uuid[]) from public,anon;
grant execute on function public.fin_carry_list(uuid), public.fin_carry_writeoff(uuid,uuid,text), public.fin_machine_assign(text,uuid,uuid[]) to authenticated;
do $$
declare f regprocedure;
begin
 for f in select oid::regprocedure from pg_proc where pronamespace='fin'::regnamespace and proname in
 ('machine_job_guard','machine_task_guard','machine_queue','write_carry','visit_amounts','work_settlement','fact_share','release_work','take_carry','return_carry','cancel_carry','carry_net','machine_works')
 loop execute format('revoke all on function %s from public,anon,authenticated',f); end loop;
end $$;

-- Same close confirmation for drag/drop and quick status changes. A stale list aborts the whole write.
create function public.fin_job_finish(p_job uuid,p_sources uuid[],p_reason text,p_intervention text) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform fin.require_role(array['admin','logist','engineer']);
 perform 1 from public.jobs where id=p_job and deleted_at is null and status not in ('done','cancelled') for update;
 if not found then raise exception 'Обновите заявку'; end if;
 if not coalesce(dlight_private.responsibility_access('job',p_job),false) then raise exception 'Нет доступа к заявке'; end if;
 perform fin.write_carry(p_job,p_sources,p_reason);
 if nullif(btrim(p_intervention),'') is not null then
   perform public.entity_status_intervene('job',p_job,'done',p_intervention);
 else
   update public.jobs set status='done' where id=p_job;
 end if;
end $$;
revoke all on function public.fin_job_finish(uuid,uuid[],text,text) from public,anon;
grant execute on function public.fin_job_finish(uuid,uuid[],text,text) to authenticated;
create function fin.carry_quantity_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select from fin.work_carry where target_id=new.id) then
   if new.labor_hours is distinct from old.labor_hours then
    raise exception 'Объём остатка зафиксирован. Уточните его при сдаче работ';
   end if;
   if old.crew_size<>new.crew_size then
     new.norm_hours:=greatest(.001,round(new.labor_hours/new.crew_size,3));
     update fin.work_carry set crew=new.crew_size where target_id=new.id;
   end if;
 end if;
 return new;
end $$;
revoke all on function fin.carry_quantity_guard() from public,anon,authenticated;
create trigger carry_quantity before update of labor_hours,crew_size on fin.task_works for each row execute function fin.carry_quantity_guard();
notify pgrst, 'reload schema';
