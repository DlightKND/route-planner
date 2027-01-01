-- Единая нумерация, шаг 2 (01.01.2027): сервер называет записи новыми номерами.
-- 1) public.entity_code_directory() — справочник номеров для интерфейса: id, вид записи, прежний номер
--    и новый номер любой заявки, задания и выезда. Сотрудник встречает номера в расчётах, проверках
--    и уведомлениях даже у записей, которых не видит в своих списках; названия и клиенты не отдаются.
-- 2) Тексты ошибок, подсказок, подписей и записей истории — с новым номером («Задание DLS-TSK-20/11/26-01»)
--    вместо «Задание №86». Меняются только строки текста; правила и расчёты те же.
--    Записи истории, сделанные до перехода, остаются с прежними номерами.
-- 3) fin.flow_snapshot кладёт code рядом с number, чтобы строки сравнения тарифов (fin.flow_quote)
--    подписывались новым номером; сохранённые ранее снимки подписываются прежним.


-- Один массив jsonb, а не набор строк: ответ RPC с набором строк обрезается на 1000 записях.
create or replace function public.entity_code_directory()
returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'number',x.number,'code',x.code)),'[]'::jsonb)
  from (
    select j.id,'job'::text kind,j.number,j.code from public.jobs j
    union all
    select o.id,'order',o.number,o.code from public.service_orders o
    union all
    select t.id,'trip',t.number,t.code from public.trips t
  ) x
  where coalesce(public.is_staff(),false)
$$;
comment on function public.entity_code_directory() is 'Номера заявок, заданий и выездов для интерфейса: id, вид, прежний номер, новый номер.';
revoke all on function public.entity_code_directory() from public, anon;
grant execute on function public.entity_code_directory() to authenticated;

-- Тексты функций: каждая функция берётся из базы и проверяется по md5 — та ли это версия, для которой
-- готовилась правка; затем в ней заменяются только строки текста (каждая ровно один раз) и функция
-- пересоздаётся. Если функцию успели изменить, миграция останавливается и ничего не меняет.
do $patch$
declare f record; d text; e text[]; n integer;
begin
  for f in select * from (values
    ($e$dlight_private.accept_trip_period(text,uuid,integer,uuid[],text,text)$e$,'13df795af98992feff787514b777bde6',array[
      [$e$format('Задание №%s без часов: подтвердите, что работ по нему не было.', v_t->>'number')$e$,$e$format('Задание %s без часов: подтвердите, что работ по нему не было.', coalesce((select o.code from public.service_orders o where o.id=(v_t->>'task_id')::uuid),'№'||(v_t->>'number')))$e$]]),
    ($e$dlight_private.trip_reopen(text,uuid,text,jsonb)$e$,'b092b4577667ed93a8eba24241896d8e',array[
      [$e$raise exception 'Нет доступа к заявке №%.',j.number$e$,$e$raise exception 'Нет доступа к заявке %.',j.code$e$],
      [$e$raise exception 'Сначала проверьте статус задания №%.',dep->>'number'$e$,$e$raise exception 'Сначала проверьте статус задания %.',coalesce((select o.code from public.service_orders o where o.id=(dep->>'id')::uuid),'№'||(dep->>'number'))$e$]]),
    ($e$fin.check_task_hours_before_close()$e$,'6d4b6ea1b2e40b1e2a20eccbd2b6caac',array[
      [$e$declare n integer;$e$,$e$declare n text;$e$],
      [$e$select t.number into n from public.trips t$e$,$e$select t.code into n from public.trips t$e$],
      [$e$group by t.id,t.number,h.profile_id$e$,$e$group by t.id,t.number,t.code,h.profile_id$e$],
      [$e$'В выезде №% распределено$e$,$e$'В выезде % распределено$e$]]),
    ($e$fin.flow_assert_trip(uuid)$e$,'30c7909af1b78d1ff8bea815836bc432',array[
      [$e$declare bad bigint;$e$,$e$declare bad text;$e$],
      [$e$select o.number into bad$e$,$e$select o.code into bad$e$],
      [$e$Задание №% и его заявка$e$,$e$Задание % и его заявка$e$]]),
    ($e$fin.flow_close_issue(uuid)$e$,'e3336f4a4c848180bb138ff2b0018fcf',array[
      [$e$'Сначала закройте задание №'||o.number$e$,$e$'Сначала закройте задание '||o.code$e$],
      [$e$'Сначала примите выезд №'||t.number$e$,$e$'Сначала примите выезд '||t.code$e$]]),
    ($e$fin.flow_job_guard()$e$,'7f14b43faa040de923f38aad6b597926',array[
      [$e$заявки №%',new.number$e$,$e$заявки %',new.code$e$]]),
    ($e$fin.flow_live_terms(fin.terms_scope_kind,uuid)$e$,'3dfd91084fdf6cf59d53d6b898bb6daa',array[
      [$e$'Из заявки №' || coalesce(to_jsonb(v_job)->>'number', v_task.number::text, '—')$e$,$e$'Из заявки ' || coalesce(to_jsonb(v_job)->>'code', v_task.code, '—')$e$],
      [$e$'Из задания №' || coalesce(v_task.number::text, '—')$e$,$e$'Из задания ' || coalesce(v_task.code, '—')$e$]]),
    ($e$fin.flow_order_guard()$e$,'7c0435544dd2aae92fe955b4eba92026',array[
      [$e$busy bigint$e$,$e$busy text$e$],
      [$e$select t.number into busy$e$,$e$select t.code into busy$e$],
      [$e$'Задание №% обязательно для активного выезда №%.$e$,$e$'Задание % обязательно для активного выезда %.$e$],
      [$e$new.number,busy$e$,$e$new.code,busy$e$],
      [$e$'Задание №% требует заявку, ответственного, период и работы',new.number$e$,$e$'Задание % требует заявку, ответственного, период и работы',new.code$e$]]),
    ($e$fin.flow_quote(jsonb)$e$,'78cfbcee8a387bdc5281dc146ab770db',array[
      [$e$'label','№'||(o->>'number')||' · '||(w->>'title')$e$,$e$'label',coalesce(o->>'code','№'||(o->>'number'))||' · '||(w->>'title')$e$],
      [$e$'label','№'||(o->>'number')||' · Материалы'$e$,$e$'label',coalesce(o->>'code','№'||(o->>'number'))||' · Материалы'$e$],
      [$e$'label','Выезд №'||(c->>'number')||' · №'||(o->>'number')||' · '||label$e$,$e$'label','Выезд '||coalesce(c->>'code','№'||(c->>'number'))||' · '||coalesce(o->>'code','№'||(o->>'number'))||' · '||label$e$]]),
    ($e$fin.flow_snapshot(uuid)$e$,'2733f3777ffb75ca48270264517a1327',array[
      [$e$jsonb_build_object('id',o.id,'number',o.number,'status',o.status,$e$,$e$jsonb_build_object('id',o.id,'number',o.number,'code',o.code,'status',o.status,$e$],
      [$e$jsonb_build_object('number',t.number,'status',t.status,$e$,$e$jsonb_build_object('number',t.number,'code',t.code,'status',t.status,$e$]]),
    ($e$fin.release_work(uuid,jsonb)$e$,'a95c3e278d893ec6f22c1107c4fc9272',array[
      [$e$concat('№',a.number,' · остаток '$e$,$e$concat(a.code,' · остаток '$e$]]),
    ($e$fin.resolve_circle_terms(uuid,uuid[],uuid)$e$,'28f01781643ae67c2ab8d89fb981329f',array[
      [$e$'Из задания №' || coalesce(v_task.number::text, '—')$e$,$e$'Из задания ' || coalesce(v_task.code, '—')$e$]]),
    ($e$fin.return_carry()$e$,'a4e6a7a89d5fea3431286506f24ece68',array[
      [$e$'Возврат из №'||(select number from public.service_orders where id=old.task_id)||$e$,$e$'Возврат из '||(select code from public.service_orders where id=old.task_id)||$e$]]),
    ($e$fin.take_carry()$e$,'e120f53168b6fb2705027efc2d72f404',array[
      [$e$'Передана в №'||new.number||$e$,$e$'Передана в '||new.code||$e$]]),
    ($e$public.fin_launch_group(uuid,text,jsonb,text,text)$e$,'0d34c57262e9576a9c5da8c292c94dd7',array[
      [$e$'Закрытая заявка №'||j.number$e$,$e$'Закрытая заявка '||j.code$e$],
      [$e$'Нужна заявка для задания №'||o.number$e$,$e$'Нужна заявка для задания '||o.code$e$],
      [$e$'Проверьте статус задания №'||o.number$e$,$e$'Проверьте статус задания '||o.code$e$],
      [$e$'Заполните период задания №'||o.number$e$,$e$'Заполните период задания '||o.code$e$],
      [$e$'Добавьте работы в задание №'||o.number$e$,$e$'Добавьте работы в задание '||o.code$e$],
      [$e$'Задание №'||o.number||' должен подготовить диспетчер'$e$,$e$'Задание '||o.code||' должен подготовить диспетчер'$e$],
      [$e$'Выберите ответственного за задание №%',o.number$e$,$e$'Выберите ответственного за задание %',o.code$e$],
      [$e$'Назначение при запуске выезда №'||t.number$e$,$e$'Назначение при запуске выезда '||t.code$e$]]),
    ($e$public.fin_task_reopen(text,uuid,text)$e$,'746d291570985837940470b74b2d4081',array[
      [$e$'Переоткрытие №'||v_task.number||'$e$,$e$'Переоткрытие '||v_task.code||'$e$]]),
    ($e$public.fin_terms_read(text,uuid)$e$,'d0d1515c37bcbb390ba69c8c5eb8b7d1',array[
      [$e$select o.id, o.number, o.title$e$,$e$select o.id, o.number, o.code, o.title$e$],
      [$e$'label', 'Задание №' || v_task_row.number,$e$,$e$'label', 'Задание ' || v_task_row.code,$e$],
      [$e$'label', 'Задание №' || v_task_row.number || ' · '$e$,$e$'label', 'Задание ' || v_task_row.code || ' · '$e$]]),
    ($e$public.soft_delete_client(uuid)$e$,'9fc1ff8919995c46271ca37178d7c687',array[
      [$e$select string_agg('№'||number, ', ' order by number) into blockers from public.client_active_tasks(p_id);$e$,$e$select string_agg(o.code, ', ' order by a.number) into blockers from public.client_active_tasks(p_id) a join public.service_orders o on o.id=a.id;$e$]]),
    ($e$public.soft_delete_equipment(uuid)$e$,'c8b0337c935b4eeb04cff09dbb8460f5',array[
      [$e$string_agg(coalesce('№'||j.number::text,'без номера'), ', ' order by j.number)$e$,$e$string_agg(j.code, ', ' order by j.number)$e$]])
  ) v(sig,hash,edits) loop
    d := pg_get_functiondef(f.sig::regprocedure);
    if md5(d) <> f.hash then
      raise exception 'Функция % изменилась после подготовки миграции, правка не применена', f.sig;
    end if;
    foreach e slice 1 in array f.edits loop
      n := (length(d) - length(replace(d, e[1], ''))) / length(e[1]);
      if n <> 1 then
        raise exception 'В функции % строка для замены встречается % раз: %', f.sig, n, left(e[1], 80);
      end if;
      d := replace(d, e[1], e[2]);
    end loop;
    execute d;
  end loop;
end $patch$;

