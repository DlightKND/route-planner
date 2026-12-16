-- Isolated database with an active admin JWT stub. Never run the fixture on production.
begin;
do $$
declare uid uuid:=auth.uid(); c uuid:=gen_random_uuid(); e uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
 jid uuid; tid uuid; t2 uuid; w uuid; f uuid; m uuid; side uuid; src uuid; target uuid;
 i int; a jsonb; q jsonb; args jsonb; before_plan numeric;
begin
 insert into public.profiles(id,role,active,full_name) values(uid,'admin',true,'Dispatcher');
 insert into public.clients(id,name) values(c,'Equipment fixture');
 insert into public.equipment(id,client_id,model) values(e,c,'A'),(b,c,'B');
 insert into fin.tariff_profiles(id,name,active,default_for_paid,work_rate_paid) values(gen_random_uuid(),'A',true,true,1050);
 insert into fin.cost_rates(valid_from,labor_cost) values(current_date,420);
 args:=jsonb_build_object('client_id',c,'equipment_id',e,'equipment_ids',jsonb_build_array(e,b),'title','Demo');
 jid:=(public.job_request_save_canonical(null,args)->>'job_id')::uuid;
 assert (select equipment_ids=array[e,b] from public.jobs where id=jid);
 begin
  insert into public.service_orders(job_id,title) values(jid,'Missing');
  raise exception 'accepted missing machine';
 exception when others then if sqlerrm not like 'Выберите одну%' then raise; end if; end;
 insert into public.service_orders(job_id,equipment_id,number,title,work_mode) values(jid,e,501,'Test','depot') returning id into tid;
 insert into fin.task_fact_state(task_id,depot_accepted) values(tid,true);
 for i in 1..4 loop
  insert into fin.task_works(task_id,title,labor_hours,norm_hours,crew_size,status)
  values(tid,'W'||i,5,2.5,2,case when i%2=1 then 'done'::fin.work_status else 'planned'::fin.work_status end) returning id into w;
  insert into fin.work_facts(task_id,work_id) values(tid,w) returning id into f;
  insert into fin.work_fact_hours values(f,uid,case when i<=2 then 2.5 else 7.5 end);
  q:=fin.work_fact_money(f);
  assert (q->>'revenue')::numeric=case when i=2 then 2625 else 5250 end,q::text;
  assert (q->>'cost')::numeric=case when i<=2 then 1050 else 3150 end,q::text;
  if i=2 then
   src:=w;
   insert into fin.task_materials(task_id,work_id,title,unit,qty_plan,sale_price,unit_cost) values(tid,w,'Filter','pc',4,25,20) returning id into m;
   insert into fin.material_usage(task_id,material_id,work_id,qty) values(tid,m,w,1);
  end if;
 end loop;
 begin
  perform public.fin_task_close('denied-001',tid,null,0);
  raise exception 'missing reevaluation';
 exception when others then if sqlerrm not like '%Переоценка%' then raise; end if; end;
 begin
  perform public.fin_task_close('no-reason',tid,null,0,jsonb_build_object(w::text,jsonb_build_object('hours',2,'payer','client')));
  raise exception 'missing client reason';
 exception when others then if sqlerrm not like '%причину изменения%' then raise; end if; end;
 begin
  perform public.fin_task_close('client-001',tid,null,0,jsonb_build_object(w::text,jsonb_build_object('hours',2,'payer','client','reason','Agreed')));
  assert (select bill=2100 from fin.work_carry where source_id=w);
  raise exception 'undo branch' using errcode='P0030';
 exception when sqlstate 'P0030' then null; end;
 a:=jsonb_build_object(w::text,jsonb_build_object('hours',2,'payer','own'));
 q:=public.fin_task_close('close-0001',tid,null,0,a);
 assert public.fin_task_close('close-0001',tid,null,0,a)=q;
 assert (select count(*)=2 and sum(bill)=2625 from fin.work_carry);
 before_plan:=(fin.request_plan_fact(jid)#>>'{plan,income}')::numeric;
 insert into public.service_orders(job_id,equipment_id,number,title) values(jid,b,502,'B') returning id into side;
 assert not exists(select from fin.task_works where task_id=side);
 t2:=public.service_order_save_one(null,null,jsonb_build_object('title','Carry','work_mode','depot','equipment_id',e),jid,'[]');
 select target_id into target from fin.work_carry where source_id=src;
 assert (select labor_hours=2.5 and crew_size=2 and norm_hours=1.25 from fin.task_works where id=target) and target is not null;
 assert (select qty_plan=3 from fin.task_materials where work_id=target);
 assert (fin.request_plan_fact(jid)#>>'{plan,income}')::numeric=before_plan;
 assert (fin.work_plan(target)->>'plan_revenue')::numeric=2625;
 assert (select (fin.work_plan(target_id)->>'plan_revenue')::numeric=0 from fin.work_carry where source_id=w);
 update fin.tariff_profiles set work_rate_paid=1800 where name='A';
 perform fin.flow_price_task(t2);
 assert (fin.work_plan(target)->>'plan_revenue')::numeric=2625;
 assert (fin.work_plan(target)->>'effective_work_rate')::numeric=1050;
 assert (select jsonb_array_length(public.fin_carry_list(jid)->'items')=0);
 begin
  insert into fin.task_fact_state(task_id,depot_accepted) values(t2,true);
  insert into fin.work_facts(task_id,work_id) values(t2,target) returning id into f;
  insert into fin.work_fact_hours values(f,uid,1);
  perform public.fin_task_close('carry-002',t2,null,0);
  assert (select hours=1.5 and bill=1575 and root_id=src from fin.work_carry where source_id=target);
  assert (fin.work_fact_money(f)->>'revenue')::numeric=1050;
  raise exception 'undo branch' using errcode='P0030';
 exception when sqlstate 'P0030' then null; end;
 perform public.fin_work_remove('return-001',target,(select revision from fin.task_works where id=target));
 assert (select target_id is null from fin.work_carry where source_id=src);
 update public.service_orders set status='cancelled' where id in (side,t2);
 assert not exists(select from fin.work_carry where target_id is not null);
 assert jsonb_array_length(public.fin_carry_list(jid)->'items')=2;
 begin
  perform public.fin_job_finish(jid,array[src],'Stale list',null);
  raise exception 'accepted incomplete list';
 exception when others then if sqlerrm not like 'Остались работы%' then raise; end if; end;
 assert not exists(select from fin.work_carry where off_at is not null);
 begin
  update public.jobs set status='done' where id=jid;
  raise exception 'missing confirmation';
 exception when others then if sqlerrm not like 'Остались работы%' then raise; end if; end;
 perform public.job_request_save_canonical(jid,args||jsonb_build_object('status','done','writeoff_ids',array[src,w],'writeoff_reason','Refused'));
 assert (select count(*)=2 from fin.work_carry where off_at is not null and off_by=uid);
 assert (select status='done' from public.jobs where id=jid);
end $$;
rollback;
