import {orderMachines} from './fin/equipment.js';
import {prepareFlow,showFlow,renderProgress} from './fin/linked-overview.js';
import {mountTaskPlanFact} from './fin/task-plan-fact.js';
import {finPercent,finWindow} from './fin/format.js';
import {taskSituation,tripNeedsReview} from './fin/situation.js';
import {openPaymentTerms} from './fin/payment-terms.js';
import {enrichTaskSummaries,mountTaskEstimate} from './fin/task-estimate.js';
import {renderTaskCirclesReadOnly} from './fin/trip-plan.js';
import {resolveEntityDraft} from './entity-draft-resolution.js';
import {planningDate,planningPeriod,planningWarnings} from './core/planning-dates.js';
import { infoHint } from './info-hints.js';
import {frameOrderWorkspace} from './workspace-ui.js';
import {relatedStatus,relatedTable,relatedTone,relatedTripRows,relatedWorkRows,wireRelatedTable} from './workflow-related-table.js';
// Service assignments are independent from requests and travel lifecycle.
import { mountEntityActivity, placeActivity } from './entity-activity.js';
import { mountEntityResponsibility } from './entity-responsibility.js';
import { createEntityTabs } from './entity-tabs.js';
import { mountEntityActions, openEntityPanel } from './entity-actions.js';
import { cardHTML, counted, menuHTML, rangeText, recHTML, spanText, stateHTML, valueHTML, esc as escape } from './dispatcher/section.js';
import { createStatusList } from './dispatcher/lists.js';
import { codeSearchText, jobCode, orderCode, orderLabel, rememberCodes, requestLabel, tripLabel } from './entity-codes.js';
export const ORDER_STATUS={draft:'Черновик',assigned:'Назначено',in_progress:'В работе',paused:'Приостановлено',review:'На проверке',completed:'Завершено',cancelled:'Отменено'};
export const ORDER_NEXT={draft:['assigned','cancelled'],assigned:['draft','in_progress','cancelled'],in_progress:['paused','review','completed'],paused:['in_progress','review','cancelled'],review:['in_progress','completed'],completed:[],cancelled:[]};
export function orderTransitionBlocker(o,status){
 const worksCount=o?.fin_summary?.works_count??(Array.isArray(o?.fin_summary?.works)?o.fin_summary.works.length:0);
 if(['paused','cancelled','review','completed'].includes(status)&&(o.trip_service_orders||[]).some(x=>x.trips?.status==='in_progress'&&!x.trips.deleted_at))return 'Сначала завершите активный выезд или измените его состав.';
 if(status==='in_progress'&&['done','cancelled'].includes(o.jobs?.status))return 'Исходная заявка завершена или отменена.';
 if(['assigned','in_progress'].includes(status)&&(!o.lead_engineer||!(o.engineer_ids||[]).length||!o.date_from||!o.date_to||!worksCount))return 'Для назначения и начала работы нужны команда, ответственный инженер, период и состав работ.';
 if(['review','completed'].includes(status)&&!worksCount)return 'Сначала добавь работы в смету задания.';
 if(['completed','cancelled'].includes(status)&&(o.trip_service_orders||[]).some(x=>x.trips&&!x.trips.deleted_at&&!['done','cancelled'].includes(x.trips.status)))return 'Сначала заверши или отмени связанные выезды.';
 return '';
}
export const visibleTripCount=o=>(o?.trip_service_orders||[]).filter(x=>x?.trips&&!x.trips.deleted_at).length;
export function nextOrderStates(status,manager){return (ORDER_NEXT[status]||[]).filter(s=>manager||(['assigned','paused'].includes(status)&&s==='in_progress')||(status==='in_progress'&&['paused','review'].includes(s)));}
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=v=>Number(v||0).toLocaleString('ru-RU',{maximumFractionDigits:2});
export const orderActionLabel=(current,next)=>next==='in_progress'?(current==='paused'?'Возобновить':current==='review'?'Вернуть в работу':'Начать работу'):next==='completed'&&current==='in_progress'?'Завершить задание':ORDER_ACTION[next];
const ORDER_ACTION={assigned:'Назначить',draft:'Вернуть в черновик',in_progress:'Начать работу',paused:'Приостановить',review:'Передать на проверку',completed:'Подтвердить выполнение',cancelled:'Отменить задание'};
export function orderProgress(summary){
 const works=Array.isArray(summary?.works)?summary.works:(Array.isArray(summary)?summary.filter(i=>i&&i.kind!=='material'):[]);
 const total=summary?.works_count??works.length;
 const done=summary?.done_works_count??works.filter(w=>w.status==='done').length;
 const understaffed=summary?.understaffed_count??works.filter(w=>w.understaffed).length;
 const materials=summary?.materials_count??(Array.isArray(summary?.materials)?summary.materials.length:0);
 return (total?`${done} из ${total} работ выполнено${understaffed?' · неполная бригада: '+understaffed:''}`:'Работы не добавлены')+(materials?` · материалов ${materials}`:'');
}
export const WORK_MODES={onsite:'На объектах',depot:'В депо',remote:'Удалённо'};
const modes=WORK_MODES;
const historicalClosedDraft=o=>o.status==='draft'&&o.jobs?.status==='done'&&o.seed_request_id===o.job_id&&o.seed_request_id!=null&&(o.created_by==null||o.legacy_trip_id!=null);
const humanDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')?value.slice(8,10)+'.'+value.slice(5,7)+'.'+value.slice(0,4):value||'';
const historicalClosedNote='Заявка закрыта в старой системе. Задание осталось черновиком: подтверждённый результат работ не переносился.';
export function createServiceOrders(ctx){
 const $=id=>document.getElementById(id);let orders=[],current=null,items=[],selectedJob=null,allJobs=[],stockCatalog=[],workCatalog=[],stockLoaded=false,stockError='',dirty=false,scope=null,query='',crewFilter='',showHistorical=false,loaded=false,boardList=null,pausedCount=0;
 let taskEstimate=null,taskCircles=null,taskFinance=null;
 let entityTabs=null,tabEntity=null,tabValue=null,loadedUser=null;
 let backCard=null;
 const reportAllowed=o=>!!o?.id&&(manager(o)&&historicalClosedDraft(o)||['in_progress','paused','review'].includes(o.status)&&(manager(o)||o.status!=='review'&&o.engineer_ids?.includes(ctx.userId())));
 const api=()=>ctx.db();const manager=(o=null)=>ctx.canWrite()||!!(o?.id&&[o.owner_id,o.curator_id].includes(ctx.userId()));
 const name=id=>ctx.profiles().find(p=>p.id===id)?.full_name||'Сотрудник';
 const jobName=id=>allJobs.find(j=>j.id===id)?.clients?.name||current?.jobs?.clients?.name||'Заявка';
 const fail=e=>ctx.notify(e.message||String(e),'err');
 async function rpc(fn,args){const {data,error}=await api().rpc(fn,args);if(error)throw error;return data;}
 function attachSummaries(rows,known){
  return enrichTaskSummaries(api(),ctx.role?.(),rows,known);
 }
 async function load(jobId,known){
  const query=api().from('service_orders').select('id,number,code,title,status,closed_with_remainder_at,work_mode,date_from,date_to,lead_engineer,engineer_ids,owner_id,curator_id,revision,created_by,legacy_trip_id,job_id,seed_request_id,jobs!service_orders_job_id_fkey(number,code,status,clients(name),due_date),trip_service_orders(trip_id,trips(id,date_from,date_to,status,vehicle_label,engineer_ids,deleted_at))').order('created_at',{ascending:false});
  if(jobId)query.eq('job_id',jobId);
  const {data,error}=await query;
  if(error)throw error;
  rememberCodes(data);
  if(jobId)return attachSummaries(data||[],known);
  orders=await attachSummaries(data||[]);loaded=true;return orders;
 }
 async function loadStock(){if(stockLoaded)return;const {data,error}=await api().from('stock_catalog').select('id,name,sku,unit,price,cost,active,current_since').order('name');if(error){stockError=error.message;throw error;}stockError='';stockCatalog=data||[];stockLoaded=true;}
 async function loadWorkCatalog(){if(workCatalog.length)return;const {data,error}=await api().rpc('fin_catalog_list',{p_include_inactive:false});if(error)throw error;workCatalog=Array.isArray(data?.items)?data.items:[];}
 function invalidateCaches(){workCatalog=[];stockCatalog=[];stockLoaded=false;stockError='';}
 function belongs(o,jid){return o.job_id===jid;}
 function wireChildren(root){root.querySelectorAll('[data-order-open]').forEach(b=>b.onclick=e=>{e.stopPropagation();open(b.dataset.orderOpen,b.dataset.orderOrigin);});root.querySelectorAll('[data-order-new]').forEach(b=>b.onclick=e=>{e.stopPropagation();open(null,b.dataset.orderNew);});root.querySelectorAll('[data-order-scope]').forEach(b=>b.onclick=e=>{e.stopPropagation();scope=b.dataset.orderScope;ctx.showBoard();});}
 // Свежий список заданий для страниц заявки и выезда (кэш модуля).
 async function reload(){try{await load();}catch(e){ctx.notify('Не удалось загрузить задания: '+e.message,'err');}}
 const taskButton=(task,origin,label=task.title,action='data-order-open')=>`<button type="button" class="btn ghost related-record-link" ${action}="${esc(task.id)}" data-order-origin="${esc(origin)}">${esc(label)}</button>`;
 function taskTable(tasks,origin,trip,requestLabel,{circles=null}={}){
  const actions=trip?'':(manager()? `<button class="btn amber" type="button" data-order-new="${esc(origin)}">Создать задание</button>`:'')+
    `<button type="button" data-order-scope="${esc(origin)}" hidden>Канбан заданий заявки</button>`;
  // В заявке — объём: работы и плановые чел·ч; в выезде с планом кругов — «Задания и круги» (км, дни и ночи, доли).
  const request=!trip,wide=trip&&circles;
  const columns=wide?['Задание / круг','Исполнители','Км к выставлению','Дни и ночи','Доли','Состояние']:request?['Задание','Исполнители','Сроки','Работы','План, чел·ч','Факт, чел·ч','Состояние']:['Задание','Исполнители','Сроки','Состояние'];
  const statusCell=columns.length-2;
  return relatedTable({idPrefix:trip?'trip-linked-task':'request-linked-task',title:trip?(circles?'Задания и круги':'Задания выезда'):'Задания',searchLabel:'Найти задание',placeholder:'Номер, название или исполнитель',
   columns,actions,empty:'Заданий пока нет.',numeric:request?[3,4,5]:[],sums:request?{4:'чел·ч',5:'чел·ч'}:{},
   filter:requestLabel?`<button type="button" class="chip related-review-filter" data-related-clear-request aria-label="Снять фильтр по заявке">${esc(requestLabel)} ×</button>`:'',rows:tasks.map(task=>{
    const summary=task.fin_summary||{works:[],materials:[]},crew=(task.engineer_ids||[]).map(name);
    const works=summary.works_count??(summary.works?.length||0),done=summary.done_works_count??(summary.works||[]).filter(w=>w.status==='done').length;
    const circle=wide?circles.find(c=>c.task_id===task.id&&c.state!=='cancelled'):null;
    const period=`<span class="order-child-period">${esc(planningPeriod(task.date_from,task.date_to))}</span>${request&&task.jobs?.due_date?`<small>SLA заявки ${esc(planningDate(task.jobs.due_date))}</small>`:''}`;
    const plan=summary.plan_man_hours!=null&&works?num(summary.plan_man_hours):'—';
    // Факт — из приёмки факта (сводка задания), у закрытого — из итога заявки.
    const factHours=summary.fact_man_hours??task.financial?.fact?.man_hours??null;
    return {id:task.id,label:'задание '+orderCode(task),search:[codeSearchText('order',task),task.title,...crew].join(' '),works,sums:{4:works?summary.plan_man_hours??'':'',5:factHours??''},
     cells:[`${taskButton(task,origin,orderLabel(task))}${ctx.reviewBadge?.('task',task.id)||''}<small>${esc(task.title||'Без названия')}</small>`,
      crew.length?`<span class="related-crew">${crew.map(person=>`<span>${esc(person)}</span>`).join('')}</span>`:esc('Команда не назначена'),
      ...(wide?circleCells(circle):[period,...(request?[works?`${done} из ${works}`:'—',plan,factHours==null?'—':num(factHours)]:[])]),
      `${relatedStatus(ORDER_STATUS[task.status]||task.status,relatedTone(task.status))}${historicalClosedDraft(task)?`<small aria-label="${esc(historicalClosedNote)}">${esc(historicalClosedNote)}</small>`:''}`],
     actions:relatedTaskAction(task,trip),
     // Раскрытие — дерево работ; у задания с кругом в выезде — сам круг.
     detail:circle?`<div data-fin-inline-circle="${esc(task.id)}" data-fin-surface></div>`:'',
     children:circle?[]:relatedWorkRows(summary,{planCell:request?3:null,factCell:request?4:null,statusCell,columns:columns.length-1})};
   })});
 }
 function fillTripCircles(root,circles,{hideMoney=false,currency='грн'}={}){
  const slots=[...(root?.querySelectorAll('[data-related-trip-circle]')||[])];if(!slots.length)return false;
  const money=v=>v==null?'—':Number(v).toLocaleString('ru-RU',{maximumFractionDigits:0})+' '+currency;
  for(const slot of slots){
   const c=circles.find(x=>String(x.trip_id)===slot.dataset.relatedTripCircle&&x.state!=='cancelled');
   slot.hidden=!c;if(!c){slot.innerHTML='';continue;}
   slot.innerHTML=`<h4>Круг задания</h4><dl class="related-trip-facts"><div><dt>Окно</dt><dd>${esc(finWindow(c.departure_local,c.return_local))}</dd></div><div><dt>Км к выставлению</dt><dd>${esc(c.route_km==null?'—':Number(c.route_km).toLocaleString('ru-RU',{maximumFractionDigits:2})+' км')}</dd></div><div><dt>Дни и ночи</dt><dd>${esc((c.days??'—')+' / '+(c.nights??'—'))}</dd></div><div><dt>Доли</dt><dd>${esc(finPercent(c.share_km_pct)+' км · '+finPercent(c.share_duration_pct)+' длит.')}</dd></div>${hideMoney?'':`<div><dt>Приход · себестоимость</dt><dd>${esc(money(c.income?.total)+' · '+money(c.plan_cost_split?.total))}</dd></div>`}</dl>`;
  }
  return true;
 }
 function circleCells(c){
  if(!c)return ['—','—','<small>Круг не спланирован</small>'];
  const km=c.route_km==null?'—':Number(c.route_km).toLocaleString('ru-RU',{maximumFractionDigits:2})+' км';
  return [esc(km)+`<small>${esc(finWindow(c.departure_local,c.return_local))}</small>`,esc(`${c.days??'—'} дн. · ${c.nights??'—'} ноч.`),
   `${esc(finPercent(c.share_km_pct)+' по пробегу')}<small>${esc(finPercent(c.share_duration_pct)+' по длительности')}</small>`];
 }
 function relatedTaskAction(task,trip){
  // Кнопка — только когда нужно действие; номер задания уже ведёт в задание, стрелка раскрывает работы.
  if(trip||task.status==='cancelled'||(task.financial?.closed??(task.status==='completed')))return '';
  const accepted=task.financial?.trip_fact??(task.trip_service_orders||[]).map(x=>x.trips).some(t=>t&&!t.deleted_at&&t.status==='done');
  if(accepted&&!['draft','paused'].includes(task.status))return `<button type="button" class="btn" data-related-order-fact="${esc(task.id)}">${manager(task)?'К приёмке работ':'Отчитаться о работах'}</button>`;
  return '';
 }
 function renderTaskTable(root,tasks,origin='',trip=null,requestLabel='',options={}){
  root.innerHTML=taskTable(tasks,origin,trip,requestLabel,options);
  wireRelatedTable(root,`${ctx.userId()}:${trip||origin}`);wireChildren(root);
  root.querySelectorAll('[data-related-order-fact]').forEach(button=>button.onclick=async()=>{if(await open(button.dataset.relatedOrderFact,origin,{pane:'scope',trip})!==false)taskEstimate?.setMode('actual');});
  // Круг задания в выезде открывается при первом раскрытии строки.
  const loadDetails=control=>{
   const detail=[...root.querySelectorAll('.related-detail')].find(row=>row.id===control.dataset.relatedFor);
   const host=detail?.querySelector('[data-fin-inline-circle]');
   if(!host||host.dataset.loaded)return;
   host.dataset.loaded='yes';
   options.onCircleOpen?.(host,host.dataset.finInlineCircle);
  };
  root.addEventListener('click',event=>{
   const control=event.target.closest('[data-related-toggle][aria-expanded=true]');
   if(control)void loadDetails(control);
  },{signal:relatedListener(root)});
  root.querySelectorAll('[data-related-toggle][aria-expanded=true]').forEach(loadDetails);
 }
 const relatedListeners=new WeakMap();
 function relatedListener(root){
  relatedListeners.get(root)?.abort();
  const controller=new root.ownerDocument.defaultView.AbortController();relatedListeners.set(root,controller);
  return controller.signal;
 }
 function travelTable(trips,tasks,{origin='',order=null,visits=new Map()}={}){
  const linked=id=>tasks.filter(task=>(task.trip_service_orders||[]).some(link=>(link.trip_id||link.trips?.id)===id));
  const canPlan=task=>task.work_mode==='onsite'&&!['completed','cancelled','review'].includes(task.status);
  const actions=order?'':manager()&&tasks.some(canPlan)?'<button type="button" class="btn amber" data-related-plan>Запланировать выезд</button>':'';
  // Присутствие заданий на объектах по выезду — из сводок заданий (приёмка выезда).
  const onSite=(trip,list=linked(trip.id))=>{
   const hours=list.map(task=>(task.fin_summary?.presence||[]).find(p=>p.trip_id===trip.id)?.hours).filter(h=>h!=null);
   return hours.length?Math.round(hours.reduce((a,h)=>a+Number(h),0)*1000)/1000:null;
  };
  const rows=relatedTripRows(trips,{people:name,status:ctx.tripStatus,visits,presence:trip=>onSite(trip),
   open:(trip,label)=>`<button type="button" class="btn ghost related-record-link" data-order-trip="${esc(trip.id)}">${esc(label)}</button>`,
   openGPS:trip=>ctx.openJournalTrip?`<button type="button" class="btn ghost related-record-link" data-related-gps="${esc(trip.id)}">Журнал GPS</button>`:'',
   linkedTasks:id=>linked(id).map(task=>({link:taskButton(task,origin,orderLabel(task)),title:task.title,label:ORDER_STATUS[task.status]||task.status,tone:relatedTone(task.status),
    hours:onSite({id},[task])})),
   // Кнопка строки — только действие: сверить GPS или принять работы. Номер выезда уже ведёт в выезд.
   report:trip=>{
    const visit=visits.get(trip.id);
    const review=tripNeedsReview(trip,visit);
    if(review&&manager()&&ctx.openJournalTrip)return `<button class="btn" type="button" data-related-gps="${esc(trip.id)}">Сверить данные GPS</button>`;
    const linkedTasks=linked(trip.id);
    const closed=task=>task.financial?.closed??(task.status==='completed');
    const pending=!review&&['done','finished'].includes(trip.status)
     ?linkedTasks.filter(task=>!closed(task)&&(reportAllowed(task)||(manager(task)&&task.financial?.closed===false&&task.status==='completed'))):[];
    if(!pending.length)return '';
    return `<button class="btn" type="button" data-related-trip-result="${esc(trip.id)}"${pending.length===1?` data-related-report-order="${esc(pending[0].id)}"`:''}>${manager()?'К приёмке работ':'Отчитаться о работах'}</button>`;
   }});
  return relatedTable({idPrefix:order?'task-linked-trip':'request-linked-trip',title:'Выезды',searchLabel:'Найти выезд',placeholder:'Номер, техника или инженер',
   columns:['Выезд','Исполнители','Даты','Км','На объектах, чел·ч','Состояние'],numeric:[3,4],sums:{4:'чел·ч'},rows,actions,review:rows.some(row=>row.review),kind:'trip',
   empty:order?.work_mode&&order.work_mode!=='onsite'?'Для этого задания поездка не требуется.':'Связанных выездов пока нет.'});
 }
 function wireTravel(root,tasks,{origin='',order=null}={}){
  wireRelatedTable(root,`${ctx.userId()}:${order?.id||origin}`);
  wireChildren(root);
  root.querySelectorAll('[data-order-trip]').forEach(button=>button.onclick=async()=>{if(!order||await leave())ctx.openTrip(button.dataset.orderTrip);});
  root.querySelectorAll('[data-related-gps]').forEach(button=>button.onclick=async()=>{if(!order||await leave())ctx.openJournalTrip?.(button.dataset.relatedGps);});
  root.querySelectorAll('[data-related-trip-result]').forEach(button=>button.onclick=async()=>{
   const trip=button.dataset.relatedTripResult;
   if(button.hasAttribute('data-related-view-result')){
    if(!order||await leave())return ctx.openTrip(trip,{pane:'economy'});
    return;
   }
   const target=order?.id||button.dataset.relatedReportOrder;
   return target?openResult(target,origin,trip):ctx.recordTripResult?.(trip,origin);
  });
  const plan=root.querySelector('[data-related-plan]');
  if(plan)plan.onclick=()=>ctx.openTrip(null,{plannedOrderIds:tasks.filter(task=>task.work_mode==='onsite'&&!['completed','cancelled','review'].includes(task.status)).map(task=>task.id)});
 }
 let requestPanelGeneration=0;
 async function requestPanel(id,finance=null,known){
  const generation=++requestPanelGeneration,box=$('jobOrders'),tripsBox=$('jobLinkedTrips'),costBox=$('jobTaskCosts');
  const stillCurrent=()=>generation===requestPanelGeneration;
  const loading='<p class="hint">Загрузка…</p>';
  if(box){box.hidden=!id;box.innerHTML=id?loading:'';}
  if(tripsBox)tripsBox.innerHTML=id?loading:'';
  if(costBox)costBox.innerHTML='';
  if(!id)return {tasks:[],remaining:false};
  let tasks,planFact;
  try{
   const [orders,view]=await Promise.all([load(id,known),finance]);
   planFact=view?.plan_fact;
   const byId=new Map((planFact?.tasks||[]).map(t=>[t.task_id,t]));
   tasks=orders.filter(o=>belongs(o,id)).map(o=>({...o,financial:byId.get(o.id)}));
   if(!stillCurrent())return;
   renderTaskTable(box,tasks,id);
  }catch(e){
   if(stillCurrent()){if(box)box.textContent='Не удалось загрузить задания: '+e.message;if(tripsBox)tripsBox.textContent='Не удалось загрузить связанные выезды.';}
   return;
  }
  const canonical=tasks.flatMap(task=>(task.trip_service_orders||[]).map(link=>link.trips));
  const renderTrips=async()=>{
   try{
    const {data,error}=await api().from('trip_jobs').select('trips(id,number,code,date_from,date_to,status,vehicle_label,engineer_ids,deleted_at)').eq('job_id',id);
    if(error)throw error;
    if(!stillCurrent())return;
    const distinct=new Map([...canonical,...(data||[]).map(link=>link.trips)].filter(trip=>trip?.id&&!trip.deleted_at).map(trip=>[trip.id,trip]));
    const trips=[...distinct.values()].sort((a,b)=>(b.date_from||'').localeCompare(a.date_from||''));
    const visits=new Map((planFact?.trips||[]).map(t=>[t.trip_id,t]));
    if(tripsBox){tripsBox.innerHTML=travelTable(trips,tasks,{origin:id,visits});wireTravel(tripsBox,tasks,{origin:id});}
    return trips.some(t=>tripNeedsReview(t,visits.get(t.id)));
   }catch(e){if(stillCurrent()&&tripsBox)tripsBox.textContent='Не удалось загрузить выезды: '+e.message;}
  };
  const pendingGPS=renderTrips();
  return {tasks,remaining:false,pendingGPS};
 }
 function progress(o){return o.fin_summary?orderProgress(o.fin_summary):'Состав работ не уточнён';}
 // ---------- Доска заданий: список, канбан и «По статусам» по шаблону раздела (src/dispatcher) ----------
 const ORDER_STATUSES=[
  {key:'draft',label:'Черновик',empty:'Черновиков нет',emptyCol:'Черновиков нет'},
  {key:'assigned',label:'Назначено',empty:'Назначенных заданий нет',emptyCol:'Назначенных нет'},
  {key:'in_progress',label:'В работе',tone:'info',empty:'Заданий в работе нет',emptyCol:'Нет заданий'},
  {key:'paused',label:'Приостановлено',tone:'warning',empty:'Приостановленных заданий нет',emptyCol:'Нет заданий',hidden:()=>!pausedCount},
  {key:'review',label:'На проверке',tone:'warning',chipTone:'warning',empty:'Заданий на проверке нет',emptyCol:'Проверять нечего'},
  {key:'completed',label:'Завершено',tone:'success',final:true,limit:2,empty:'Завершённых заданий нет',emptyCol:'Завершённых нет'},
  {key:'cancelled',label:'Отменено',final:true,limit:0,empty:'Отменённых заданий нет',emptyCol:'Отменённых нет'}
 ];
 const ORDER_FORMS=['задание','задания','заданий'];
 const team=o=>(o.engineer_ids||[]).length?counted(o.engineer_ids.length,['человек','человека','человек']):'команды нет';
 const client=o=>o.jobs?.clients?.name||jobName(o.job_id);
 function note(o){
  if(ctx.reviewBadge?.('task',o.id))return ['на перепроверке','warning'];
  if(historicalClosedDraft(o))return ['старая заявка закрыта, факт не перенесён','warning'];
  if(o.status==='review')return ['ждёт приёмки факта',''];
  if(o.status==='draft'||o.status==='assigned'){
   const noDate=!o.date_from||!o.date_to,noCrew=!(o.engineer_ids||[]).length||!o.lead_engineer,works=o.fin_summary?.works_count??0;
   if(noDate&&noCrew)return ['нет даты и команды','warning'];if(noCrew)return ['команда не назначена','warning'];if(noDate)return ['нет даты','warning'];
   if(!works)return ['работы не добавлены','warning'];return ['',''];
  }
  if(o.status==='in_progress'||o.status==='paused'){const total=o.fin_summary?.works_count||0,done=o.fin_summary?.done_works_count||0;return total?[done+' из '+total+' работ выполнено','']:['',''];}
  return ['',''];
 }
 function row(o){
  const status=ORDER_STATUSES.find(s=>s.key===o.status)||{label:ORDER_STATUS[o.status]||o.status},[text,tone]=note(o),trips=visibleTripCount(o);
  return {id:o.id,
   cells:[recHTML({no:orderCode(o),title:o.title||'Без названия',open:`data-order-open="${escape(o.id)}"`,sub:escape([client(o),(modes[o.work_mode]||'').toLowerCase()].filter(Boolean).join(' · '))}),stateHTML(status.label,status.tone,text,tone),
    o.date_from||o.date_to?valueHTML(rangeText(o.date_from,o.date_to),spanText(o.date_from,o.date_to)):'—',valueHTML(team(o),trips?counted(trips,['выезд','выезда','выездов']):''),o.job_id?escape(jobCode(o.jobs,o.job_id)):'—'],
   meta:[rangeText(o.date_from,o.date_to),client(o),(o.engineer_ids||[]).length?team(o):''].filter(Boolean).join(' · ')};
 }
 function card(o){
  const [text,tone]=note(o),next=nextOrderStates(o.status,manager(o));
  const items=next.length?`<label class="dp-field">Изменить стадию<select data-order-status="${o.id}" aria-label="Статус задания ${escape(orderCode(o))}"><option value="${o.status}">${esc(ORDER_STATUS[o.status])}</option>${next.map(s=>`<option value="${s}" ${orderTransitionBlocker(o,s)?'disabled':''}>${esc(ORDER_STATUS[s])}</option>`).join('')}</select></label>`:'';
  return cardHTML({id:o.id,no:orderCode(o),title:o.title||'Без названия',open:`data-order-open="${escape(o.id)}"`,note:text,noteTone:tone,
   lines:[[client(o),(modes[o.work_mode]||'').toLowerCase()].filter(Boolean).join(' · '),[rangeText(o.date_from,o.date_to),(o.engineer_ids||[]).length?team(o):''].filter(Boolean).join(' · ')],
   menu:items?menuHTML({label:'Действия с заданием '+orderCode(o),items}):''});
 }
 const list=()=>boardList||=createStatusList({section:$('plOrders'),key:'orders',label:'Задания',statuses:ORDER_STATUSES,forms:ORDER_FORMS,filtersLabel:'Фильтры заданий',
  columns:[{label:'Задание'},{label:'Статус',cls:'dp-c-state'},{label:'Даты',cls:'dp-c-nowrap'},{label:'Команда'},{label:'Заявка',cls:'dp-c-num'}],
  status:o=>o.status,sortKey:o=>['completed','cancelled'].includes(o.status)?(o.date_to||o.date_from||o.created_at||''):(o.date_from||''),
  row,card,open:id=>open(id,scope),
  none:()=>({title:'Заданий пока нет',text:manager()?'Задания создаются на странице заявки или кнопкой «Создать задание».':'Назначенных вам заданий пока нет.'}),
  reset:()=>{query='';crewFilter='';showHistorical=false;scope=null;$('orderSearch').value='';$('orderEngineer').value='';$('orderHistorical').checked=false;paint();},
  after:(box,{board:kanban})=>{
   box.querySelectorAll('[data-order-status]').forEach(el=>el.onchange=()=>transition(orders.find(o=>o.id===el.dataset.orderStatus),el.value,true));
   if(kanban)ctx.wireDrag(box,(id,status)=>{const o=orders.find(o=>o.id===id);if(o)return transition(o,status,true);},id=>manager(orders.find(o=>o.id===id)||null),id=>{const o=orders.find(o=>o.id===id);if(!o)return [];const next=new Set([o.status,...nextOrderStates(o.status,manager(o))]);return Object.keys(ORDER_STATUS).filter(s=>next.has(s)).map(s=>[s,ORDER_STATUS[s]]);});
  }});
 function paint(){
  if(!loaded)return;
  const base=orders.filter(o=>o.job_id&&(showHistorical||!historicalClosedDraft(o)));
  const records=base.filter(o=>(!scope||belongs(o,scope))&&(!crewFilter||o.engineer_ids.includes(crewFilter))&&(!query||(codeSearchText('order',o)+' '+o.title+' '+client(o)).toLowerCase().includes(query)));
  pausedCount=records.filter(o=>o.status==='paused').length;
  const scopeLabel=scope?requestLabel(orders.find(o=>o.job_id===scope)?.jobs,scope):'';
  $('orderScopeClear').hidden=!scope;$('orderScopeText').textContent=scopeLabel;
  if($('orderHistoricalNote')){const n=orders.filter(o=>o.job_id&&historicalClosedDraft(o)).length;$('orderHistoricalNote').textContent=n?'Исторических черновиков закрытых заявок: '+n+'. Это не подтверждённый факт выполнения.':'';}
  const hidden=[...(crewFilter?['инженер «'+name(crewFilter)+'»']:[]),...(showHistorical?['исторические черновики']:[])];
  const drafts=base.filter(o=>o.status==='draft').length,review=base.filter(o=>o.status==='review').length;
  list().render({records,total:base.length,query:$('orderSearch').value.trim(),filters:[...(scope?['заявка '+jobCode(orders.find(o=>o.job_id===scope)?.jobs,scope)]:[]),...hidden],hiddenCount:hidden.length,
   summary:[counted(base.length,ORDER_FORMS),drafts?counted(drafts,['черновик','черновика','черновиков']):'',review?review+' на проверке':''].filter(Boolean).join(' · ')});
  $('orderAdd').hidden=!manager();
 }
 async function board(){const l=list();if(!loaded)l.loading('Загрузка заданий…');try{await ctx.ensureRefs();await load();
  const ef=$('orderEngineer');if(!ef.dataset.ready){ef.innerHTML='<option value="">Вся команда</option>'+ctx.profiles().filter(p=>p.role==='engineer'&&p.active!==false).map(p=>`<option value="${p.id}">${esc(p.full_name)}</option>`).join('');ef.dataset.ready='1';}
  paint();
 }catch(e){const box=$('orderList');box.innerHTML=`<div class="dp-card"><div class="dp-empty"><strong>Не удалось загрузить задания</strong><p>${esc(e.message)}</p><div class="dp-empty-acts"><button type="button" class="btn sm" id="orderRetry">Повторить загрузку</button></div></div></div>`;$('orderRetry').onclick=board;}}
 function scopeTo(jobId){scope=jobId||null;ctx.showBoard();}
 // Корзина: задание без выездов и факта можно удалить, отменённое — тоже. Сервер проверяет связи.
 async function trashOrder(o){
  if(!await ctx.confirm('Переместить задание '+orderCode(o)+' в корзину? Оно удалится автоматически через 7 дней. Вернуть его можно из корзины на вкладке «Задания».',{danger:true,okText:'В корзину'}))return;
  try{await rpc('service_order_trash',{p_id:o.id});dirty=false;ctx.notify(orderLabel(o)+' перемещено в корзину');ctx.showBoard?.();await board();}catch(e){fail(e);}
 }
 async function transition(o,status,onBoard=false){if(status===o.status)return;
 if(status==='completed'){if(onBoard)await open(o.id,scope,{pane:'scope'});else entityTabs?.select('scope');taskEstimate?.setMode('actual');ctx.notify('Задание закрывается в «Приёмке факта»: распределите часы и нажмите «Закрыть задание».','info');return;}if(!nextOrderStates(o.status,manager(o)).includes(status)){ctx.notify('Этот переход недоступен. Используй следующий этап задания.','warn');if(onBoard)await board();return;}
 const blocker=orderTransitionBlocker(o,status);if(blocker){ctx.notify(blocker,'warn');if(onBoard)await board();return;}
 if(!onBoard&&dirty){ctx.notify('Сначала сохрани изменения задания.','warn');return;}
 let reason='';const intervention=(o.owner_id===ctx.userId()&&o.curator_id!==ctx.userId())||
 (status==='in_progress'&&o.jobs?.status!=='in_progress'&&o.jobs?.owner_id===ctx.userId()&&o.jobs?.curator_id!==ctx.userId());if(['paused','cancelled'].includes(status)||intervention){reason=await ctx.reason(intervention?'Причина вмешательства владельца':'Причина '+(status==='paused'?'приостановки':'отмены'));if(reason===null){if(onBoard)await board();return;}if(intervention&&reason.trim().length<5){ctx.notify('Укажи причину вмешательства не короче пяти символов.','warn');if(onBoard)await board();return;}}
 try{await rpc('service_order_transition',{p_id:o.id,p_expected:o.revision,p_status:status,p_reason:reason});ctx.notify('Задание: '+ORDER_STATUS[status]);ctx.onAfterTransition?.(o,status);if(onBoard)await board();else await open(o.id,scope);}catch(e){fail(e);if(onBoard)await board();}}
 async function open(id,origin=null,{pane:requestedPane,equipmentId,focus}={}){if(ctx.beforeOpen&&!await ctx.beforeOpen())return false;if(loadedUser!==ctx.userId()){dirty=false;backCard=null;}if(hasDraft()&&!await leave())return false;scope=origin||null;await ctx.ensureRefs();
 const source=ctx.cardOrigin?.();
 if(source?.name!=='order')backCard=(source?.id&&['job','trip'].includes(source.name))||source?.name==='schedule'||(source?.name==='planner'&&source?.sub==='tracking')||source?.name==='gpsRecord'?source:null;
 try{const jr=await api().from('jobs').select('id,number,code,title,notes,client_id,equipment_id,equipment_ids,at_depot,due_date,clients(name)').is('deleted_at',null).order('created_at',{ascending:false});if(jr.error)throw jr.error;allJobs=jr.data||[];if(ctx.role?.()!=='logist'){try{await loadStock();}catch(e){stockError=e.message;}try{await loadWorkCatalog();}catch(e){ctx.notify('Справочник работ временно недоступен: '+e.message,'warn');}}
 if(id){const {data,error}=await api().from('service_orders').select('*,equipment(model,serial),jobs!service_orders_job_id_fkey(number,code,status,due_date,clients(name)),trip_service_orders(trip_id,trips(id,number,code,date_from,date_to,status,vehicle_label,engineer_ids,deleted_at))').eq('id',id).single();if(error)throw error;[current]=await attachSummaries([data]);}else current={id:null,status:'draft',title:'',job_id:scope||null,work_mode:allJobs.find(j=>j.id===scope)?.at_depot?'depot':'onsite',engineer_ids:[],trip_service_orders:[],fin_summary:null};
 loadedUser=ctx.userId();items=[];selectedJob=current.job_id||(!id?scope:null);dirty=false;render(requestedPane,equipmentId,focus);ctx.showOrder();return true;
 }catch(e){fail(e);return false;}}
 function field(label,html){return `<label>${label}${html}</label>`;}
 function render(requestedPane,equipmentId,focus){taskFinance?.destroy();taskFinance=null;taskEstimate?.destroy();taskEstimate=null;taskCircles?.destroy();taskCircles=null;document.querySelectorAll('dialog.entity-panel-dialog').forEach(d=>{if(d.querySelector('#orderResponsibility,#orderDeadlinePanel,#orderTripPicker'))d.close();});if(entityTabs){tabValue=entityTabs.value;entityTabs.destroy();entityTabs=null;}const o=current,edit=manager(o)&&['draft','assigned'].includes(o.status),primary=nextOrderStates(o.status,manager(o)).find(s=>s===({draft:'assigned',assigned:'in_progress',paused:'in_progress',review:'completed'}[o.status]));
 $('orderEditor').innerHTML=`<div class="crumbs"><button class="crumb" id="orderBack">${backCard?.name==='trip'?'Назад к выезду':backCard?.name==='job'?'Назад к заявке':backCard?.name==='schedule'?'Назад к планировщику':backCard?.sub==='tracking'||backCard?.name==='gpsRecord'?'Назад к журналу GPS':scope?'Заявка → задания':'Диспетчер → задания'}</button>${o.job_id?`<button class="crumb" id="orderRequest">${esc(requestLabel(o.jobs?.code?o.jobs:allJobs.find(j=>j.id===o.job_id)||o.jobs,o.job_id))}</button>`:''}<span>› ${o.id?esc(orderLabel(o)):'Новое задание'}</span></div>
  <div class="trip-head"><div><h2>${o.id?esc(orderLabel(o)):'Новое задание'}${o.title?' · '+esc(o.title):''}${o.id?(ctx.reviewBadge?.('task',o.id)||''):''}</h2><div class="hint">${esc(jobName(o.job_id))}${o.id?' · '+esc([o.equipment?.model,o.equipment?.serial].filter(Boolean).join(' · ')||(o.equipment_id?'':'Укажите технику')):''}</div><div class="entity-head-meta"><span class="design-status" data-state="${o.status}">${ORDER_STATUS[o.status]}</span><span>${esc(modes[o.work_mode])}</span>${o.id?`<span>${esc(humanDate(o.date_from)||'Без периода')}${o.date_to?' — '+esc(humanDate(o.date_to)):''}</span>${o.owner_id&&o.owner_id!==o.curator_id?`<span>Владелец: ${esc(name(o.owner_id))}</span>`:''}`:''}</div></div><div class="acts entity-header-actions">${o.id?`${primary?`<button class="btn amber" data-order-next="${primary}" title="${esc(orderTransitionBlocker(o,primary))}">${orderActionLabel(o.status,primary)}</button>`:''}<button id="orderMore" type="button" class="btn" aria-label="Другие действия">⋯</button>`:''}</div></div>
 ${o.id?`<p class="sr-only" id="orderTransitionHint" role="status">${[...new Set(nextOrderStates(o.status,manager(o)).map(s=>orderTransitionBlocker(o,s)).filter(Boolean))].map(esc).join(' ')}</p>`:''}
 <div class="entity-toolbar order-toolbar"><nav class="entity-tabs" role="tablist" aria-label="Разделы задания" ${o.id?'':'hidden'}>${(o.id?[['overview','Обзор'],['scope','Работы'],['travel','Выезды'],['plan-fact','План/факт']]:[['scope','Работы']]).map(([key,label])=>`<button type="button" id="orderTab-${key}" role="tab" aria-label="${key==='travel'?'Выезды':label}" data-entity-tab="${key}" aria-controls="orderPane-${key}">${label}</button>`).join('')}</nav><div class="order-savebar"><span id="orderSaveState" role="status">Сохранено</span>${edit?'<button class="btn'+(o.id?'':' amber')+'" id="orderSave">'+(o.id?'Сохранить задание':'Создать задание')+'</button>':''}</div><p class="err" id="orderError" role="alert"></p></div>
 ${historicalClosedDraft(o)?`<p class="wb-note" role="note">${historicalClosedNote}</p>`:''}
 ${o.legacy_trip_id?'<p class="wb-note">Задание создано из существующего выезда. Состав работ и результат не восстановлены автоматически; их нужно уточнить.</p>':''}
 ${o.id?`<section id="orderApprovalBanner" class="entity-pending" hidden></section>`:''}

 <div class="order-grid"><section class="card" id="orderOrganization"><h3>Организация работы</h3><fieldset ${edit?'':'disabled'}>
 ${field('Название','<input type="text" id="orderTitle" maxlength="200" value="'+esc(o.title)+'">')}
 <div class="row">${field('Дата с','<input type="date" id="orderFrom" value="'+esc(o.date_from||'')+'">')}${field('Дата по','<input type="date" id="orderTo" value="'+esc(o.date_to||'')+'">')}</div>
 ${field('Место выполнения','<select id="orderMode">'+Object.entries(modes).map(([k,v])=>`<option value="${k}" ${o.work_mode===k?'selected':''}>${v}</option>`).join('')+'</select>')}
 ${field('Команда задания '+infoHint('Команда выполняет это задание. Инженеры заявки и команда выезда назначаются отдельно.', 'О поле «Команда задания»'),'<select multiple id="orderCrew" aria-label="Команда задания">'+ctx.profiles().filter(p=>p.role==='engineer'&&(p.active!==false||o.engineer_ids.includes(p.id))).map(p=>`<option value="${esc(p.id)}" ${o.engineer_ids.includes(p.id)?'selected':''}>${esc(p.full_name)}</option>`).join('')+'</select>')}
 ${field('Ответственный инженер '+infoHint('Ответственный инженер ведёт выполнение; куратор принимает результат и решения по заданию.', 'О поле «Ответственный инженер»'),'<select id="orderLead"><option value="">Выбрать</option>'+o.engineer_ids.map(id=>`<option value="${id}" ${o.lead_engineer===id?'selected':''}>${esc(name(id))}</option>`).join('')+'</select>')}
 ${field('Инструкции','<textarea id="orderInstructions">'+esc(o.instructions||'')+'</textarea>')}</fieldset></section>
 <section class="card" id="orderComposition"><h3>Заявка и состав задания ${infoHint('Работы и материалы этого задания. Выберите одну машину из заявки. Остатки по ней попадут в смету автоматически.', 'О разделе «Заявка и состав задания»')}</h3><div id="orderJobs"></div>${edit&&!o.id?'<label>Заявка<select id="orderJobPick" aria-label="Заявка задания"><option value="">Выбрать заявку</option>'+allJobs.map(j=>`<option value="${j.id}" ${j.id===selectedJob?'selected':''}>${esc(j.clients?.name||'Заявка')} · ${esc(j.notes||'').slice(0,90)}</option>`).join('')+'</select></label>':''}${!o.id?'<div id="orderMachineField"></div>':''}<div id="orderItems" class="order-items"></div><div id="orderMaterialTotals" class="order-material-totals"></div>${edit&&!o.id?'<div class="order-line-adds"><button class="btn sm" id="orderItemAdd" '+(selectedJob?'':'disabled')+'>+ Работа</button><button class="btn sm ghost" id="orderMaterialAdd" '+(selectedJob&&stockLoaded?'':'disabled')+'>+ Материал</button></div>':''}${stockError?'<p class="hint" role="status">Справочник материалов временно недоступен: '+esc(stockError)+'</p>':''}</section></div>
 ${o.id?`<section class="card" id="orderResponsibility"></section><section class="card" id="orderDeadlinePanel"><h3>Предложения по сроку</h3><p class="hint">Текущий срок: ${esc(humanDate(o.date_to)||'не указан')} · куратор: ${esc(o.curator_id?name(o.curator_id):'не назначен')}</p>
 ${!manager(o)&&o.engineer_ids?.includes(ctx.userId())&&['assigned','in_progress','paused','review'].includes(o.status)?'<div class="row"><label>Предложить новый срок<input id="orderDeadlineDate" type="date" value="'+esc(o.date_to||'')+'"></label><label>Причина<input id="orderDeadlineReason" type="text" maxlength="1000" placeholder="Почему нужен новый срок"></label><button class="btn sm" id="orderDeadlineSend">Отправить куратору</button></div>':''}
 <p id="orderDeadlineError" class="err" role="alert"></p><div id="orderDeadlineRequests" class="order-items"><p class="hint">Загружаю предложения…</p></div></section>`:''}
 ${o.id?`<section id="orderTravel"><div id="orderTrips">${travelTable((o.trip_service_orders||[]).map(link=>link.trips).filter(trip=>trip&&!trip.deleted_at),[o],
 {origin:scope||'',order:o,visits:new Map()})}</div><section id="orderTaskCirclesHost" data-fin-surface></section>${manager(o)&&o.work_mode==='onsite'&&!['completed','cancelled','review'].includes(o.status)?'<div class="order-line-adds"><button class="btn amber" id="orderTripAdd">Запланировать выезд</button><button class="btn" id="orderTripExisting" hidden>Добавить в существующий выезд</button></div><div id="orderTripPicker" hidden></div>':''}</section>
 <section class="entity-activity" id="orderHistory"><div id="orderActivity"></div></section>`:''}`;
 const editor=$('orderEditor'),grid=$('orderOrganization').parentElement;
 const panes=o.id?{overview:[$('orderApprovalBanner'),$('orderHistory')],scope:[grid],travel:[$('orderTravel')],'plan-fact':[]}:{scope:[grid]};
 for(const [key,nodes] of Object.entries(panes)){const panel=document.createElement('div');panel.id='orderPane-'+key;panel.dataset.entityPanel=key;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby','orderTab-'+key);nodes.filter(Boolean).forEach(node=>panel.append(node));editor.append(panel);}
 if(o.id){const auxiliary=document.createElement('div');auxiliary.id='orderAuxiliary';auxiliary.className='order-auxiliary';auxiliary.hidden=true;[$('orderDeadlinePanel'),$('orderResponsibility')].forEach(node=>auxiliary.append(node));editor.append(auxiliary);}
 const identity=o.id||'new';
 const wanted=({works:'scope',trips:'travel',history:'overview'})[requestedPane]||requestedPane||(identity===tabEntity?tabValue:o.id?'overview':'scope'),initial=wanted;
 let finance=null;
 if(o.id){
  const host=document.createElement('section'),pane=$('orderPane-plan-fact');
  host.className='fin-pf';host.setAttribute('data-fin-task-economics','');host.setAttribute('data-fin-surface','');
  pane.prepend(host);
  if(ctx.role?.()==='admin')taskFinance=finance=mountTaskPlanFact({root:host,db:api(),userId:ctx.userId(),taskId:o.id,currency:ctx.currency?.()||'грн',...focus,
   onOpenGps:async trip=>{if(await leave())ctx.openJournalTrip(trip);},
   onOpenTrip:async(trip,focus)=>{if(await leave())ctx.openTrip(trip,{pane:'economy',focus});},
   onOpenWork:async id=>{
    const estimate=taskEstimate;
    entityTabs?.select('scope');
    if(await estimate?.ensureLoaded()&&estimate===taskEstimate&&tabValue==='scope')estimate.focusWork(id);
   },
   onOpenFact:()=>{entityTabs?.select('scope');taskEstimate?.setMode('actual');$('orderPane-scope')?.scrollIntoView?.({block:'start'});}});
 }
 tabEntity=identity;entityTabs=createEntityTabs(editor,{initial,scrollOnChange:false,onChange:value=>{tabValue=value;placeActivity($('orderHistory'),editor.querySelector('[data-entity-panel="'+value+'"]'));if(value==='plan-fact')void finance?.load();if(value==='scope'||value==='travel')void taskEstimate?.ensureLoaded();ctx.onOrderViewChange?.();}});tabValue=entityTabs.value;
 if(tabValue==='plan-fact')void finance?.load();
 if(!edit)$('orderOrganization').hidden=true;
 renderJobsAndItems(edit);$('orderBack').onclick=async()=>{if(!await leave())return;return backCard?ctx.returnToCard(backCard):ctx.showBoard();};if($('orderRequest'))$('orderRequest').onclick=async()=>{if(await leave())ctx.openJob(o.job_id);};
 $('orderEditor').querySelectorAll('input,textarea,select').forEach(el=>{if(!el.closest('#orderDeadlinePanel,#orderResponsibility,[data-fin-surface]'))el.addEventListener('input',mark);});$('orderEditor').querySelectorAll('select').forEach(el=>{if(!el.closest('#orderDeadlinePanel,#orderResponsibility,[data-fin-surface]'))el.addEventListener('change',mark);});
 $('orderCrew').onchange=()=>{const crew=[...$('orderCrew').options].filter(o=>o.selected).map(o=>o.value),prev=$('orderLead').value;$('orderLead').innerHTML='<option value="">Выбрать</option>'+crew.map(id=>`<option value="${id}" ${id===prev?'selected':''}>${esc(name(id))}</option>`).join('');mark();};
 if($('orderSave'))$('orderSave').onclick=save;
 const paintMachines=()=>orderMachines($('orderMachineField'),api(),allJobs.find(j=>j.id===selectedJob),ctx.equipment?.()||[]);
 paintMachines();
 if($('orderMachineField'))$('orderMachineField').addEventListener('change',mark);
 if(equipmentId&&$('orderMachine')){
   $('orderMachine').value=equipmentId;
   $('orderMachine').dispatchEvent(new window.Event('change'));
 }
 if($('orderJobPick'))$('orderJobPick').onchange=()=>{selectedJob=$('orderJobPick').value||null;paintMachines();if($('orderItemAdd'))$('orderItemAdd').disabled=!selectedJob;if($('orderMaterialAdd'))$('orderMaterialAdd').disabled=!selectedJob||!stockLoaded;mark();renderJobsAndItems(edit);};
 if($('orderItemAdd'))$('orderItemAdd').onclick=()=>{readPlanItems();if(!selectedJob){ctx.notify('Сначала выбери заявку','warn');return;}items.push({kind:'work',catalog_id:null,title:'',labor_hours:1,crew_size:1,billable:true,billable_reason:''});mark();renderJobsAndItems(edit);};
 if($('orderMaterialAdd'))$('orderMaterialAdd').onclick=()=>{readPlanItems();if(!selectedJob){ctx.notify('Сначала выбери заявку','warn');return;}if(!stockLoaded){ctx.notify(stockError||'Справочник материалов пока недоступен','warn');return;}items.push({kind:'material',stock_id:null,title:'',unit:'шт',qty_plan:1});mark();renderJobsAndItems(edit);};
 $('orderEditor').querySelectorAll('[data-order-next]').forEach(b=>b.onclick=()=>transition(o,b.dataset.orderNext));
 if(o.id)wireTravel($('orderTrips'),[o],{origin:scope||'',order:o});
 if($('orderTripExisting'))$('orderTripExisting').onclick=()=>chooseExistingTrip(o);
 if($('orderTripAdd'))$('orderTripAdd').onclick=()=>perform(async()=>{if(dirty)throw Error('Сначала сохрани задание');await ctx.openTrip(null,{plannedOrderIds:[o.id],seedOrder:o});});
 if(o.id){mountEntityActivity({root:$('orderActivity'),db:api(),entity:'order',id:o.id,userId:ctx.userId,people:ctx.profiles,canPin:()=>manager(o),label:orderLabel(o),related:[...(o.job_id?[{entity:'job',id:o.job_id,label:requestLabel(o.jobs,o.job_id)}]:[]),...(o.trip_service_orders||[]).map(x=>x.trips).filter(t=>t&&!t.deleted_at).map(t=>({entity:'trip',id:t.id,label:tripLabel(t)}))],onOpenResult:()=>{entityTabs?.select('scope');$('orderTaskEstimateHost')?.scrollIntoView?.({block:'start'});}});mountEntityResponsibility({root:$('orderResponsibility'),showHistory:false,db:api(),kind:'order',id:o.id,record:o,people:ctx.profiles,userId:ctx.userId,role:ctx.role,beforeAssign:()=>settleDraft('Перед передачей ответственности'),onChange:async data=>{if(ctx.canWrite()||[data.owner_id,data.curator_id].includes(ctx.userId())){if(!await open(o.id,scope)){ctx.notify('Ответственность передана. Откройте задание заново для загрузки актуальной версии.','warn');ctx.showBoard();}}else ctx.showBoard();},onError:e=>{if($('orderError'))$('orderError').textContent=e.message;fail(e);}});deadlineRequests(o.id);
  if($('orderDeadlineSend'))$('orderDeadlineSend').onclick=()=>perform(async()=>{if(dirty)throw Error('Сначала сохрани изменения задания');const date=$('orderDeadlineDate').value,reason=$('orderDeadlineReason').value.trim();if(!date||reason.length<5)throw Error('Укажи новый срок и причину не короче пяти символов');await rpc('service_order_deadline_propose',{p_order:o.id,p_date_to:date,p_reason:reason});await deadlineRequests(o.id);$('orderDeadlineReason').value='';ctx.notify('Предложение отправлено куратору');});
  mountEntityActions({trigger:$('orderMore'),items:()=>[
   ...nextOrderStates(o.status,manager(o)).filter(s=>!$('orderEditor').querySelector('[data-order-next="'+s+'"]:not([hidden])')).map(s=>({label:orderActionLabel(o.status,s),onSelect:()=>transition(o,s),disabled:dirty||!!orderTransitionBlocker(o,s),danger:s==='cancelled'})),
   {label:manager(o)?'Изменить срок':'Предложить срок',hidden:!['draft','assigned','in_progress','paused','review'].includes(o.status),onSelect:trigger=>manager(o)?openOrganization('dates',trigger):openEntityPanel({title:'Предложить срок',panel:$('orderDeadlinePanel'),trigger,confirmDiscard:()=>ctx.confirmLeave()})},
   {label:'Предложения по сроку',onSelect:trigger=>openEntityPanel({title:'Предложения по сроку',panel:$('orderDeadlinePanel'),trigger,confirmDiscard:()=>ctx.confirmLeave()})},
   {label:'Ответственность',onSelect:trigger=>openEntityPanel({title:'Ответственность',panel:$('orderResponsibility'),trigger,confirmDiscard:()=>ctx.confirmLeave()})},
   ...($('orderTripExisting')?[{label:'Добавить в существующий выезд',onSelect:trigger=>chooseExistingTrip(o,trigger),disabled:dirty}]:[]),
   ...(manager(o)&&selectedJob?[{label:'Дополнительное задание',onSelect:()=>open(null,selectedJob),disabled:dirty}]:[]),
   ...(selectedJob?[{label:'Открыть заявку',onSelect:async()=>{if(await leave())ctx.openJob(selectedJob);}}]:[]),
   {label:'Удалить в корзину',hidden:!(ctx.canWrite()&&['draft','assigned','cancelled'].includes(o.status)),disabled:dirty,danger:true,onSelect:()=>trashOrder(o)}
  ]});
 }updateSaveState();frameOrderWorkspace({record:o,editable:edit,people:ctx.profiles()});renderPlanning(o);if(o.id)placeActivity($('orderHistory'),editor.querySelector('[data-entity-panel="'+entityTabs.value+'"]'));
 if(o.id){
  prepareFlow($('orderPane-overview'),o.id);
  const estimateHost=document.createElement('section');
  estimateHost.id='orderTaskEstimateHost';
  estimateHost.setAttribute('data-fin-surface','');
  // Задание могли открыть сразу на «Работах»: комментарии уже стоят в этой вкладке,
  // смета должна оказаться над ними, а не после.
  const scopePane=$('orderPane-scope'),history=$('orderHistory');
  if(history?.parentNode===scopePane)scopePane.insertBefore(estimateHost,history);else scopePane.append(estimateHost);
  if(ctx.role()==='logist'){
   estimateHost.className='fin-pf';
   taskFlow(o);
   return;
  }
  taskEstimate=mountTaskEstimate({
   root:estimateHost,
   db:api(),
   taskId:o.id,
   stockCatalog,
   workCatalog,
   onViewChange:view=>{
    if(current!==o||!view)return;
    current.fin_summary={
     task_id:o.id,
     chain_hours:Number(view.chain?.hours??view.totals?.duration_hours??0),
     chain_person_name:view.chain?.person_name||null,
     works_count:view.totals?.works_count??(view.works?.length||0),
     done_works_count:view.totals?.done_works_count??0,
     understaffed_count:view.totals?.understaffed_count??0,
     materials_count:view.totals?.materials_count??0,
     plan_man_hours:Number(view.totals?.plan_man_hours??0),
     has_warranty:(view.works||[]).some(w=>!!w.terms?.warranty),
     has_service:false,
     works:(view.works||[]).map(w=>({
      id:w.id,catalog_id:w.catalog_id,title:w.title,
      labor_hours:w.labor_hours,crew_size:w.crew_size,
      norm_hours:w.norm_hours,norm_raised:w.norm_raised,
      team_size:w.team_size,plan_man_hours:w.plan_man_hours,
      status:w.status,warranty:!!w.terms?.warranty,understaffed:!!w.flag_understaffed
     })),
     materials:(view.works||[]).flatMap(w=>(w.materials||[]).map(m=>({
      id:m.id,work_id:w.id,stock_id:m.stock_id,
      title:m.title,unit:m.unit,qty_plan:m.qty_plan
     })))
    };
    taskCircles?.destroy();
    taskCircles=null;
    const circlesHost=$('orderTaskCirclesHost');
    // Макет v17: круг задания показывается внутри строки выезда, отдельной карточки «Круги в выездах» нет.
    const circles=Array.isArray(view.circles)?view.circles:[];
    const inline=fillTripCircles($('orderTravel'),circles,{hideMoney:!!view.hide_money,currency:view.currency||'грн'});
    if(circlesHost)circlesHost.hidden=inline||!circles.length;
    if(circlesHost&&!circlesHost.hidden){
     taskCircles=renderTaskCirclesReadOnly({
      root:circlesHost,
      circles:Array.isArray(view.circles)?view.circles:[],
      hideMoney:!!view.hide_money,
      currency:view.currency||'грн',
      tripNumbers:new Map((current?.trip_service_orders||[]).map(x=>x.trips).filter(Boolean).map(t=>[String(t.id),t.number])),
      onOpenTrip:async tid=>{if(await leave())await ctx.openTrip(tid,{pane:'economy'});}
     });
    }
    updateSaveState();
   },
   onTermsChanged:()=>taskFlow(o),
   onFactChanged:async change=>{
    if(current!==o)return;
    void ctx.onReviewChanged?.();
    if(change?.closed!==undefined){
     await open(o.id,scope,{pane:'scope'});
     taskEstimate?.setMode('actual');
     if(change.closed&&current?.id===o.id)await ctx.afterOrderResult?.(current);
    }else{
     if(entityTabs.value==='plan-fact')void finance?.load();
     taskFlow(o);
    }
   }
  });
  if(['scope','travel'].includes(tabValue))void taskEstimate.ensureLoaded();
  taskFlow(o);
 }
 }

 function taskFlow(o,{reloadEstimate=false}={}){
  if(!o?.id||current!==o)return;
  const role=ctx.role(),db=api(),estimate=taskEstimate;
  if(reloadEstimate&&estimate?.getView())void estimate.load();
  async function load(){
   if(role!=='engineer')return null;
   const {data,error}=await db.rpc('fin_task_fact_view',{p_task_id:o.id});
   if(error||!data)throw error||Error('Нет данных задания');
   return {closed:data.closed,plan_fact:{trips:data.sources?.filter(s=>s.trip_id)||[]}};
  }
  void showFlow({
   panel:$('orderPane-overview'),db,id:o.id,kind:'order',load,
   isCurrent:()=>current===o&&ctx.role()===role&&taskEstimate===estimate,
   resolve:(view,fact)=>{
    if(role!=='admin')renderProgress($('orderPane-plan-fact').querySelector('[data-fin-task-economics]'),view,['works','trips']);
    if(role==='logist'){
     renderProgress($('orderTaskEstimateHost'),view,['works']);
     return {situation:{stage:'work',title:ORDER_STATUS[o.status],hint:o.title,
       action:{label:'Открыть работы',key:'estimate',tab:'scope'}},onAction:()=>entityTabs.select('scope')};
    }
    return taskOverview(o,view.workflow||fact,role);
   },
   plan:()=>entityTabs.select('plan-fact'),
   edit:trigger=>openPaymentTerms({
    db,scopeKind:'task',scopeId:o.id,trigger,
    onSaved:()=>{
      if(current!==o)return;
      taskFlow(o,{reloadEstimate:true});
    }
   }),
   open:async(key,id)=>{if(key==='works')return entityTabs.select('scope');if(await leave())return key==='jobs'?ctx.openJob(id):ctx.openTrip(id);}
  });
 }
 function taskOverview(o,economics,role){
  const trips=(o.trip_service_orders||[]).map(x=>x.trips).filter(t=>t&&!t.deleted_at);
  const table=$('orderTrips');
  if(table&&trips.length&&economics){
   const visits=new Map((economics.plan_fact?.trips||[]).map(t=>[t.trip_id,t]));
   const tasks=[{...o,financial:{closed:economics.closed}}];
   // frameOrderWorkspace mounts the live trip buttons in the table header.
   const actions=table.querySelector('.order-line-adds');
   const searching=table.ownerDocument.activeElement===table.querySelector('[data-related-search]');
   table.innerHTML=travelTable(trips,tasks,{origin:scope||'',order:o,visits});
   if(actions)table.querySelector('.related-header-actions')?.append(actions);
   wireTravel(table,tasks,{origin:scope||'',order:o});
   if(searching)table.querySelector('[data-related-search]')?.focus({preventScroll:true});
   const view=taskEstimate?.getView();
   if(view)fillTripCircles(table,view.circles||[],{hideMoney:!!view.hide_money,currency:view.currency||'грн'});
  }
  const state=$('orderOverviewState');
  const situation=taskSituation({status:o.status,trips,economics,role});
  const start=state?.querySelector('[data-order-next="in_progress"]');
  // Legacy assignments can already have accepted hours or a pending GPS
  // review. Keep reconciliation and closure ahead of a fresh start.
  const ready=start&&!orderTransitionBlocker(o,'in_progress')&&['assigned','paused'].includes(o.status)
    &&['plan','wait','hold'].includes(situation.stage)&&!trips.some(t=>t.status==='finished');
  return {situation:ready?{stage:'start',native:true,
    title:o.status==='paused'?'Возобновите задание':'Задание готово к запуску',
    hint:o.status==='paused'?'Ставка сохранена с момента запуска.':'При запуске зафиксируем ставки работ. Связанная заявка будет в работе.',
    secondary:{label:'Открыть смету',key:'estimate',tab:'scope'}}:situation,
   onAction:async({key,value,tab})=>{
    if(key==='gps'){if(value&&await leave())ctx.openJournalTrip(value);return;}
    entityTabs?.select(tab||'scope');
    if(key==='fact')taskEstimate?.setMode('actual');else if(key==='estimate')taskEstimate?.setMode('estimate');
   }};
 }
 async function openWork(id,workId){
  if(!await open(id,null,{pane:'scope'})||!workId)return;
  const estimate=taskEstimate;
  if(await estimate?.ensureLoaded()&&estimate===taskEstimate&&tabValue==='scope')estimate.focusWork(workId);
 }
 async function settleDraft(title='Перед изменением плана'){
  const id=current?.id,planChanged=dirty;if(!dirty)return {record:current};
  const choice=await resolveEntityDraft({title,message:'Сохранить текущие изменения задания перед действием?',saveLabel:'Сохранить и продолжить'});if(choice==='cancel')return false;
  if(choice==='save'){if(!await save())return false;}
  else{dirty=false;if(!await open(id,scope))return false;}
  return current?.id===id?{record:current,saved:choice==='save'&&planChanged}:false;
 }
 function requestDue(){return current?.jobs?.due_date||allJobs.find(j=>j.id===selectedJob)?.due_date||null;}
 function renderPlanning(o){
  const doc=$('orderEditor').ownerDocument;
  if(o.id){
   const editable=manager(o)&&['draft','assigned','in_progress','paused','review'].includes(o.status);
   const editButton=$('orderEditData');
   editButton.hidden=!editable;
   editButton.onclick=()=>openOrganization(null,editButton);
   const warnings=planningWarnings({requestDue:requestDue(),from:o.date_from,to:o.date_to,
     trips:(o.trip_service_orders||[]).map(x=>x.trips).filter(Boolean)});
   if(['completed','cancelled'].includes(o.status))warnings.push('План закрытого задания доступен для просмотра. Новые работы согласуйте с куратором.');
   if(warnings.length){
    const notice=doc.createElement('div');
    notice.className='planning-warnings workflow-planning-warnings';
    notice.setAttribute('role','status');
    notice.innerHTML=warnings.map(x=>'<p>'+esc(x)+'</p>').join('');
    $('orderHistory').before(notice);
   }
   return;
  }
  const summary=doc.createElement('section');
  summary.className='card order-planning-summary';
  summary.innerHTML=`<div class="workspace-section-head"><h3>Планирование задания</h3></div>
    <dl class="planning-summary-data">
      <div><dt>Период задания</dt><dd></dd></div>
      <div><dt>Срок заявки (SLA)</dt><dd></dd></div>
      <div><dt>Команда задания</dt><dd></dd></div>
    </dl><div class="planning-warnings" role="status"></div>`;
  $('orderEditor').querySelector('.workspace-main').prepend(summary);
  const [period,due,crew]=summary.querySelectorAll('dd');
  const refresh=()=>{
   const from=$('orderFrom').value,to=$('orderTo').value;
   period.textContent=planningPeriod(from,to);
   due.textContent=planningDate(requestDue())||'Не задан';
   crew.textContent=[...$('orderCrew').selectedOptions].map(person=>person.textContent).join(', ')||'Не назначена';
   summary.querySelector('.planning-warnings').innerHTML=planningWarnings({requestDue:requestDue(),from,to}).map(x=>'<p>'+esc(x)+'</p>').join('');
  };
  refresh();
  $('orderJobPick')?.addEventListener('change',refresh);
  $('orderFrom').addEventListener('input',refresh);
  $('orderTo').addEventListener('input',refresh);
  $('orderCrew').addEventListener('change',refresh);
 }
 async function openOrganization(focus,trigger){
  if(!current?.id||!manager(current)||!['draft','assigned','in_progress','paused','review'].includes(current.status))return;
  if(!await settleDraft())return;const o=current,uid=ctx.userId(),panel=document.createElement('section');panel.hidden=true;panel.className='order-organization-editor';
  const metaEditable=!focus&&planEditable(o);
  panel.innerHTML=(!metaEditable?'':field('Название задания','<input id="orderPlanTitle" type="text" required maxlength="200" value="'+esc(o.title||'')+'">')+field('Место выполнения','<select id="orderPlanMode">'+Object.entries(modes).map(([k,v])=>'<option value="'+k+'" '+(o.work_mode===k?'selected':'')+'>'+v+'</option>').join('')+'</select>'))+'<p class="hint">Изменение периода и команды записывается в историю. Состав выездов и подтверждённые трудозатраты ведутся отдельно.</p><p>Срок заявки (SLA): <b>'+esc(planningDate(requestDue())||'Не задан')+'</b></p><div class="row">'+field('Начало задания','<input id="orderPlanFrom" type="date" value="'+esc(o.date_from||'')+'">')+field('Окончание задания','<input id="orderPlanTo" type="date" value="'+esc(o.date_to||'')+'">')+'</div>'+field('Команда задания','<select id="orderPlanCrew" multiple aria-label="Команда задания">'+ctx.profiles().filter(p=>p.role==='engineer'&&(p.active!==false||o.engineer_ids.includes(p.id))).map(p=>`<option value="${esc(p.id)}" `+(o.engineer_ids.includes(p.id)?'selected':'')+'>'+esc(p.full_name||'Сотрудник')+'</option>').join('')+'</select>')+field('Ответственный инженер','<select id="orderPlanLead"></select>')+field('Причина изменения','<textarea id="orderPlanReason" minlength="5" maxlength="1000" placeholder="Почему меняем период или команду"></textarea>')+'<div class="planning-warnings" role="status"></div>'+(!metaEditable?'':field('Инструкции','<textarea id="orderPlanInstructions" maxlength="4000">'+esc(o.instructions||'')+'</textarea>'));
  document.body.append(panel);const lead=panel.querySelector('#orderPlanLead'),crew=panel.querySelector('#orderPlanCrew');const fillLead=()=>{const selected=lead.value||o.lead_engineer;lead.innerHTML='<option value="">Выберите ответственного</option>'+[...crew.selectedOptions].map(p=>'<option value="'+esc(p.value)+'" '+(selected===p.value?'selected':'')+'>'+esc(p.textContent)+'</option>').join('');};fillLead();crew.onchange=fillLead;
  const warn=()=>panel.querySelector('.planning-warnings').innerHTML=planningWarnings({requestDue:requestDue(),from:panel.querySelector('#orderPlanFrom').value,to:panel.querySelector('#orderPlanTo').value,trips:(o.trip_service_orders||[]).map(x=>x.trips).filter(Boolean)}).map(x=>'<p>'+esc(x)+'</p>').join('');panel.addEventListener('input',warn);warn();
  const dialog=openEntityPanel({title:focus==='crew'?'Изменить команду задания':focus==='dates'?'Изменить период задания':'Изменить задание',panel,trigger,inlineHost:$('orderEditor'),dispose:true,confirmDiscard:()=>ctx.confirmLeave(),onSave:async()=>{if(current?.id!==o.id||ctx.userId()!==uid)throw Error('Карточка или сеанс изменились. Откройте задание заново.');
   const value=id=>panel.querySelector(id)?.value,from=value('#orderPlanFrom')||null,to=value('#orderPlanTo')||null,people=[...crew.selectedOptions].map(p=>p.value),leader=lead.value||null,reason=value('#orderPlanReason').trim();
   const meta={title:(value('#orderPlanTitle')??o.title??'').trim(),work_mode:value('#orderPlanMode')??o.work_mode,instructions:value('#orderPlanInstructions')??(o.instructions||'')};
   const metaChanged=metaEditable&&(meta.title!==o.title||meta.work_mode!==o.work_mode||meta.instructions!==(o.instructions||''));
   const planChanged=from!==(o.date_from||null)||to!==(o.date_to||null)||leader!==(o.lead_engineer||null)||[...people].sort().join()!==[...(o.engineer_ids||[])].sort().join();
   if(!meta.title)throw Error('Укажите название задания');if(planChanged&&reason.length<5)throw Error('Укажите причину изменения периода или команды, не короче пяти символов');
   let expected=o.revision;
   if(metaChanged){
    await rpc('service_order_save_one',{p_id:o.id,p_expected:expected,p_data:{...meta,date_from:o.date_from,date_to:o.date_to,engineer_ids:o.engineer_ids,lead_engineer:o.lead_engineer},p_job:selectedJob,p_items:[]});
    const {data:fresh,error}=await api().from('service_orders').select('revision').eq('id',o.id).single();if(error)throw error;expected=fresh.revision;o.revision=expected;
   }
   if(planChanged)await rpc('service_order_organization_save',{p_id:o.id,p_expected:expected,p_date_from:from,p_date_to:to,p_engineer_ids:people,p_lead_engineer:leader,p_reason:reason});
   return true;},onSaved:async()=>{if(await open(o.id,scope))ctx.notify('Задание сохранено');else ctx.notify('Задание сохранено. Обновите карточку, чтобы увидеть актуальную версию.','warn');}});dialog.querySelector(focus==='crew'?'#orderPlanCrew':focus==='dates'?'#orderPlanTo':metaEditable?'#orderPlanTitle':'#orderPlanFrom')?.focus({preventScroll:true});
 }
 async function deadlineRequests(id){const box=$('orderDeadlineRequests');if(!box)return;try{const {data,error}=await api().from('service_order_deadline_requests').select('id,proposed_date_to,reason,status,created_by,created_at,decided_by,decision_note').eq('order_id',id).order('created_at',{ascending:false});if(error)throw error;if(current?.id!==id)return;const canDecide=ctx.role()==='admin'||current.curator_id===ctx.userId();const pending=(data||[]).filter(r=>r.status==='open');const banner=$('orderApprovalBanner');if(banner){banner.hidden=!pending.length;banner.innerHTML=`<span>Изменение срока · ожидает решения: ${pending.length}</span><button class="btn sm" type="button" data-open-deadline>Открыть</button>`;banner.querySelector('button').onclick=()=>openEntityPanel({title:'Предложения по сроку',panel:$('orderDeadlinePanel'),trigger:banner.querySelector('button'),confirmDiscard:()=>ctx.confirmLeave()});}box.innerHTML=(data||[]).map(r=>`<div class="order-child"><b>${esc(humanDate(r.proposed_date_to))}</b> · ${esc(r.status==='open'?'Ожидает решения':r.status==='accepted'?'Принято':'Отклонено')}<div class="hint">${esc(name(r.created_by))} · ${esc(r.reason)}</div>${r.decision_note?`<div class="hint">Решение: ${esc(r.decision_note)}</div>`:''}${r.status==='open'&&canDecide?`<div class="row"><button class="btn sm" data-deadline-accept="${r.id}">Принять и изменить срок</button><button class="btn sm ghost" data-deadline-decline="${r.id}">Отклонить</button></div>`:''}</div>`).join('')||'<p class="hint">Предложений по сроку нет.</p>';box.querySelectorAll('[data-deadline-accept],[data-deadline-decline]').forEach(b=>b.onclick=()=>perform(async()=>{if(dirty)throw Error('Сначала сохрани изменения задания');const accept=!!b.dataset.deadlineAccept,request=b.dataset.deadlineAccept||b.dataset.deadlineDecline;const note=await ctx.reason(accept?'Комментарий к согласованию (можно оставить пустым)':'Причина отказа');if(note===null)return;if(!accept&&note.trim().length<5)throw Error('Укажи причину отказа не короче пяти символов');await rpc('service_order_deadline_decide',{p_request:request,p_accept:accept,p_note:note});await open(id,scope);ctx.notify(accept?'Новый срок согласован':'Предложение отклонено');}));}catch(e){if(current?.id===id)box.innerHTML=`<p class="err">Не удалось загрузить предложения: ${esc(e.message)}</p>`;}}
 function mark(){dirty=true;updateSaveState();}
 async function openResult(id,origin=null,trip=null){const source=ctx.cardOrigin?.();if(current?.id!==id||loadedUser!==ctx.userId()||source&&source.name!=='order'){if(await open(id,origin,{pane:'scope',trip})===false)return false;}else entityTabs?.select('scope');taskEstimate?.setMode('actual');return true;}
 async function eligibleOrdersForRequest(id){await load();return orders.filter(o=>(id==null||o.job_id===id)&&reportAllowed(o));}
 async function chooseExistingTrip(o,trigger=$('orderMore')){
 const box=$('orderTripPicker');if(dirty){ctx.notify('Сначала сохрани задание.','warn');return;}
 let picker=box.closest('dialog');if(!picker){box.hidden=true;picker=openEntityPanel({title:'Выбор поездки',panel:box,trigger});picker.classList.add('entity-trip-picker-dialog');}
 box.innerHTML='<p class="hint">Загружаю доступные планы выездов…</p>';
 try{
  const {data,error}=await api().from('trips').select('id,date_from,date_to,vehicle_label,engineer_ids,owner_id,curator_id,status,trip_service_orders(service_orders(number,code,title,jobs!service_orders_job_id_fkey(clients(name))))').is('deleted_at',null).order('date_from');if(error)throw error;if(current?.id!==o.id||!box.isConnected||!picker.open)return;
  const linked=new Set((o.trip_service_orders||[]).map(x=>x.trip_id||x.trips?.id)),matches=t=>!!o.lead_engineer&&(t.engineer_ids||[]).includes(o.lead_engineer);
  const choices=(data||[]).filter(t=>['planned','assigned'].includes(t.status)&&!linked.has(t.id)&&(ctx.canManageTrip?ctx.canManageTrip(t):manager()||[t.owner_id,t.curator_id].includes(ctx.userId()))).sort((a,b)=>Number(matches(b))-Number(matches(a)));
  box.innerHTML=`<div class="trip-choice-context"><p class="design-eyebrow">${esc(orderLabel(o))}</p><h2>${esc(o.title||'Выбор выезда')}</h2><p>После выбора откроется изменённый план. Связь появится после его сохранения.</p></div><div class="trip-choice-filters"><label>Дата поездки<input type="date" data-trip-choice-date></label><label><input type="checkbox" data-trip-choice-crew ${o.lead_engineer?'':'disabled'}> С ответственным инженером${o.lead_engineer?' · '+esc(name(o.lead_engineer)):''}</label></div><div class="trip-choice-list"></div><p class="hint">Нет подходящей поездки? Измени дату или состав команды либо создай новый выезд из задания.</p>`;
  const paint=()=>{
   const date=box.querySelector('[data-trip-choice-date]').value,crew=box.querySelector('[data-trip-choice-crew]').checked,list=box.querySelector('.trip-choice-list'),visible=choices.filter(t=>(!date||t.date_from<=date&&(t.date_to||t.date_from)>=date)&&(!crew||matches(t)));
   list.innerHTML=visible.map(t=>`<article class="trip-choice-card"><div class="trip-choice-card-head"><div><p class="design-eyebrow">${esc(humanDate(t.date_from)||'Дата не задана')}${t.date_to?' — '+esc(humanDate(t.date_to)):''}</p><h3>${esc(t.vehicle_label||'Автомобиль не выбран')}</h3></div><span class="design-status">${matches(t)?'Экипаж подходит':'Проверь экипаж'}</span></div><p>${esc((t.engineer_ids||[]).map(name).join(', ')||'Команда не назначена')}</p><p class="hint">${esc((t.trip_service_orders||[]).map(x=>x.service_orders).filter(Boolean).map(x=>orderCode(x)+' '+x.title+' · '+(x.jobs?.clients?.name||'')).join('; ')||'Задания ещё не выбраны')}</p><div class="trip-choice-action"><span class="hint">${matches(t)?'Ответственный инженер включён в поездку.':'Назначение задания не изменит экипаж автоматически.'}</span><button type="button" class="btn" data-existing-trip="${esc(t.id)}">Выбрать выезд</button></div></article>`).join('')||'<p class="activity-empty">Подходящих планов нет. Измени фильтры или создай новый выезд.</p>';
   list.querySelectorAll('[data-existing-trip]').forEach(button=>button.onclick=async()=>{if(dirty){ctx.notify('Сначала сохрани задание.','warn');return;}const id=button.dataset.existingTrip;picker.close();await ctx.openTrip(id,{includeOrderId:o.id});});
  };
  box.querySelectorAll('.trip-choice-filters input').forEach(input=>input.addEventListener('change',paint));paint();
 }catch(e){if(!picker.open)return;box.innerHTML='<p class="err">Не удалось загрузить выезды: '+esc(e.message)+'</p><button type="button" class="btn sm" data-trip-retry>Повторить</button>';box.querySelector('[data-trip-retry]').onclick=()=>chooseExistingTrip(o);}
 }

 function updateSaveState(){if($('orderSave')&&current?.id){$('orderSave').classList.toggle('amber',dirty);$('orderSave').hidden=!dirty;}if($('orderEditor'))$('orderEditor').querySelectorAll('[data-order-next],#orderTripAdd,#orderTripExisting').forEach(b=>{const blocker=b.dataset.orderNext?orderTransitionBlocker(current,b.dataset.orderNext):'';b.disabled=dirty||!!blocker;if(b.dataset.orderNext)b.title=blocker;});if($('orderTransitionHint')&&current?.id){$('orderTransitionHint').textContent=[...new Set(nextOrderStates(current.status,manager(current)).map(s=>orderTransitionBlocker(current,s)).filter(Boolean))].join(' ');}if($('orderSaveState')){$('orderSaveState').textContent=!current?.id?'Новое задание':dirty?'Есть несохранённые изменения':'Сохранено';$('orderSaveState').dataset.saved=String(!!current?.id&&!dirty);}const savebar=$('orderSaveState')?.closest('.order-savebar');if(savebar){savebar.hidden=false;savebar.style.display='';}}
 function readPlanItems(){document.querySelectorAll('[data-order-item]').forEach(row=>{const i=items[+row.dataset.orderItem];const kind=row.querySelector('[data-i-kind]')?.value||i.kind||'work';i.kind=kind;if(kind==='work'){i.catalog_id=row.querySelector('[data-i-catalog]')?.value||null;i.title=i.catalog_id?(workCatalog.find(x=>x.id===i.catalog_id)?.name||''):row.querySelector('[data-i-title]')?.value||'';i.labor_hours=row.querySelector('[data-i-labor]')?.value??1;i.crew_size=row.querySelector('[data-i-crew]')?.value??1;i.billable=row.querySelector('[data-i-billable]')?.checked!==false;i.billable_reason=row.querySelector('[data-i-billable-reason]')?.value||'';}else{i.stock_id=row.querySelector('[data-i-stock]')?.value||null;i.qty_plan=row.querySelector('[data-i-qty]')?.value??1;}});}
 function renderJobsAndItems(edit){$('orderJobs').innerHTML=selectedJob?`<div class="order-job-row"><button class="btn sm ghost" data-job-link="${selectedJob}">Открыть заявку ↗</button></div>`:'<p class="hint">Сначала выбери заявку.</p>';
 if(!$('orderItems'))return;
 $('orderItems').innerHTML=current?.id?'':(items.map((i,n)=>{const kind=i.kind||'work',selected=stockCatalog.find(c=>c.id===i.stock_id),catalogOptions=stockCatalog.filter(c=>c.active&&c.id!==i.stock_id).map(c=>`<option value="${c.id}">${esc(c.name)}${c.sku?' · '+esc(c.sku):''}</option>`).join(''),savedLabel=(i.title||'')+(selected&&!selected.active?' · архив':'');return `<fieldset class="order-item-row ${kind==='material'?'is-material':''}" data-order-item="${n}" ${edit?'':'disabled'}><div class="order-item-fields"><div class="order-item-top"><select data-i-kind aria-label="Тип строки задания"><option value="work" ${kind==='work'?'selected':''}>Работа</option><option value="material" ${kind==='material'?'selected':''}>Материал</option></select>${kind==='material'?`<select data-i-stock aria-label="Материал из склада"><option value="">Выбрать материал</option>${i.stock_id?`<option value="${i.stock_id}" selected>${esc(savedLabel)}</option>`:''}${catalogOptions}</select><label class="order-item-qty">Количество<input type="number" data-i-qty min="0.001" step="0.001" value="${esc(i.qty_plan??1)}"></label>`:`<input type="text" data-i-title aria-label="Работа" placeholder="Название работы" maxlength="300" value="${esc(i.title||'')}" ${i.catalog_id?'readonly':''}><label class="order-item-qty">Объём, чел·ч<input type="number" data-i-labor min="0.001" step="0.001" value="${esc(i.labor_hours??1)}" ${i.catalog_id?'readonly':''}></label><label class="order-item-qty">Регламент, чел.<input type="number" data-i-crew min="1" max="100" step="1" value="${esc(i.crew_size??1)}" ${i.catalog_id?'readonly':''}></label>`}${edit?`<button type="button" class="btn sm ghost" data-item-remove="${n}" aria-label="Убрать строку">×</button>`:''}</div>${kind==='work'?`<label>Работа из справочника<select data-i-catalog><option value="">Своя работа</option>${workCatalog.map(c=>`<option value="${c.id}" ${i.catalog_id===c.id?'selected':''}>${esc(c.name)} (${num(c.norm_hours)} н/ч · ${c.crew_size||1} чел.)</option>`).join('')}</select></label>${i.catalog_id?`<div class="hint">${workCatalog.find(c=>c.id===i.catalog_id)?.warranty_eligible?'Допускает гарантийное обслуживание':'Не отмечена как гарантийная работа'}</div>`:''}<label class="order-work-billable"><input type="checkbox" data-i-billable ${i.billable===false?'':'checked'}> Оплачиваемая работа</label>${i.billable===false?`<label>Причина гарантийной работы<input data-i-billable-reason maxlength="300" value="${esc(i.billable_reason||'')}"></label>`:''}`:`<div class="order-item-snapshot">${esc(i.unit||'шт')}</div>`}</div></fieldset>`;}).join('')||'<p class="hint">Добавьте работы и материалы, затем создайте задание.</p>');
 renderMaterialTotals();
 $('orderJobs').querySelectorAll('[data-job-link]').forEach(b=>b.onclick=async()=>{if(await leave()){ctx.openJob(b.dataset.jobLink);}});
 $('orderItems').querySelectorAll('[data-item-remove]').forEach(b=>b.onclick=()=>{readPlanItems();items.splice(+b.dataset.itemRemove,1);mark();renderJobsAndItems(edit);});
 $('orderItems').querySelectorAll('[data-i-kind]').forEach(el=>el.addEventListener('change',()=>{readPlanItems();const i=items[+el.closest('[data-order-item]').dataset.orderItem];if(el.value==='material'){i.kind='material';i.catalog_id=null;i.stock_id=null;i.title='';i.unit='шт';i.qty_plan=1;}else{i.kind='work';i.catalog_id=null;i.stock_id=null;i.title='';i.labor_hours=1;i.crew_size=1;i.billable=true;i.billable_reason='';}mark();renderJobsAndItems(edit);}));
 $('orderItems').querySelectorAll('[data-i-stock]').forEach(el=>el.addEventListener('change',()=>{readPlanItems();const i=items[+el.closest('[data-order-item]').dataset.orderItem],c=stockCatalog.find(x=>x.id===el.value);i.stock_id=c?.id||null;i.title=c?.name||'';i.unit=c?.unit||'шт';mark();renderJobsAndItems(edit);}));
 $('orderItems').querySelectorAll('[data-i-catalog]').forEach(el=>el.addEventListener('change',()=>{readPlanItems();const i=items[+el.closest('[data-order-item]').dataset.orderItem],c=workCatalog.find(x=>x.id===el.value);i.catalog_id=c?.id||null;if(c){i.title=c.name;i.labor_hours=Number(c.labor_hours||1);i.crew_size=Number(c.crew_size||1);}mark();renderJobsAndItems(edit);}));
 $('orderItems').querySelectorAll('[data-i-billable]').forEach(el=>el.addEventListener('change',()=>{readPlanItems();const i=items[+el.closest('[data-order-item]').dataset.orderItem];i.billable=el.checked;if(!el.checked&&!(i.billable_reason||'').trim())i.billable_reason='Гарантийный ремонт';mark();renderJobsAndItems(edit);}));
 $('orderEditor').querySelectorAll('#orderItems input,#orderItems select').forEach(el=>{el.oninput=mark;el.onchange=mark;});}
 function renderMaterialTotals(){
  const box=$('orderMaterialTotals');if(box){box.innerHTML='';box.hidden=true;}
 }
 async function perform(fn){const box=$('orderDeadlinePanel')?.closest('dialog')?$('orderDeadlineError'):$('orderError');box.textContent='';let validationError=null;const buttons=[...$('orderEditor').querySelectorAll('button'),...($('orderDeadlinePanel')?.closest('dialog')?.querySelectorAll('button')||[])].map(b=>({button:b,disabled:b.disabled}));buttons.forEach(({button})=>button.disabled=true);try{await fn();return true;}catch(e){validationError=e;box.textContent=e.message||String(e);box.scrollIntoView?.({block:'center'});return false;}finally{buttons.forEach(({button,disabled})=>{if(button.isConnected)button.disabled=disabled;});if(validationError?.orderPane)entityTabs?.select(validationError.orderPane);if(validationError?.orderField){const field=$(validationError.orderField);for(let parent=field?.parentElement;parent;parent=parent.parentElement){if(parent.tagName==='DETAILS')parent.open=true;}field?.focus();}}}
 // The server changes the plan (name, place, works) only in a draft, assigned or paused task.
 function planEditable(o){return ['draft','assigned','paused'].includes(o?.status);}
 function planItemsFor(list){return (list||[]).map(i=>i.kind==='material'?{kind:'material',stock_id:i.stock_id||null,title:i.title,unit:i.unit||'шт',qty_plan:Number(i.qty_plan||1)}:{kind:'work',catalog_id:i.catalog_id||null,title:i.title,labor_hours:Number(i.labor_hours||1),crew_size:Math.max(1,parseInt(i.crew_size??1,10)||1),billable:i.billable!==false,billable_reason:i.billable_reason||''});}
 function formError(message,pane,field){const e=new Error(message);e.orderPane=pane;e.orderField=field;return e;}
 async function save(){return await perform(async()=>{readPlanItems();if(!selectedJob)throw formError('Выбери одну заявку','scope','orderJobPick');if(!$('orderTitle').value.trim())throw formError('Укажи название задания','scope','orderTitle');if(!current.id&&items.some(i=>i.kind==='material'&&!i.stock_id))throw formError('Для каждой строки материала выбери позицию из справочника','scope');if(!current.id&&!$('orderMachine')?.value)throw formError('Укажите технику задания','scope','orderMachine');
 const data={equipment_id:current.equipment_id||$('orderMachine')?.value,title:$('orderTitle').value,work_mode:$('orderMode').value,date_from:$('orderFrom').value,date_to:$('orderTo').value,engineer_ids:[...$('orderCrew').options].filter(o=>o.selected).map(o=>o.value),lead_engineer:$('orderLead').value||null,instructions:$('orderInstructions').value};
 const planItems=current.id?[]:planItemsFor(items);
 const wasNew=!current.id;
 const id=await rpc('service_order_save_one',{p_id:current.id,p_expected:current.revision??null,p_data:data,p_job:selectedJob,p_items:planItems});
 dirty=false;if(!await open(id,scope,{pane:wasNew?'scope':undefined}))throw Error('План задания сохранён. Не удалось загрузить актуальную версию. Обновите карточку перед следующим действием.');ctx.notify('Задание сохранено');});}
 let leaveFlight=null;
 const inlineEditor=()=>$('orderEditor')?.querySelector('dialog.entity-inline-editor[open]');
 const hasDraft=()=>!!(dirty||taskEstimate?.isFactDirty()||inlineEditor());
 function leave(){
  if(!hasDraft())return Promise.resolve(true);
  if(leaveFlight)return leaveFlight;
  leaveFlight=(async()=>{
   const editor=inlineEditor();
   if(editor&&!await editor.discardDraft())return false;
   if((dirty||taskEstimate?.isFactDirty())&&!await ctx.confirmLeave())return false;
   dirty=false;
   return true;
  })().finally(()=>{leaveFlight=null;});
  return leaveFlight;
 }
 async function tripParent(t){const el=$('tripOrderParent');if(!el)return;el.innerHTML='';if(!t?.id)return;try{const {data,error}=await api().from('trip_service_orders').select('order_id,service_orders(id,number,code,title,job_id)').eq('trip_id',t.id);if(error)throw error;const linked=(data||[]).map(x=>x.service_orders).filter(o=>o?.job_id);if(!linked.length){el.innerHTML='<span class="hint">Задания пока не связаны</span>';return;}el.innerHTML='<span class="hint">Задания выезда:</span> '+linked.map(o=>`<button type="button" class="crumb" data-trip-order="${o.id}">${esc(orderCode(o))} · ${esc(o.title)}</button>`).join('');el.querySelectorAll('[data-trip-order]').forEach(b=>b.onclick=()=>open(b.dataset.tripOrder,null));}catch(e){el.innerHTML='<span class="hint">Не удалось загрузить задания выезда: '+esc(e.message)+'</span>';}}
 function init(){ $('orderHistorical').onchange=e=>{showHistorical=e.target.checked;paint();};$('orderSearch').oninput=e=>{query=e.target.value.trim().toLowerCase();paint();};$('orderEngineer').onchange=e=>{crewFilter=e.target.value;paint();};$('orderScopeClear').onclick=()=>{scope=null;paint();};$('orderAdd').onclick=()=>open(null,scope);}
 async function openFact(id){const ok=await open(id,null,{pane:'scope'});if(ok===false)return false;taskEstimate?.setMode('actual');return true;}
 return {init,board,open,openFact,openWork,openResult,invalidateCaches,eligibleOrdersForRequest,reload,scopeTo,repaint:()=>boardList?.repaint(),requestPanel,renderTaskTable,tripParent,leave,isDirty:hasDraft,currentId:()=>current?.id,
  selectPane(pane='overview'){
   entityTabs?.select(({works:'scope',trips:'travel',history:'overview'})[pane]||pane);
  },
  cardLocation:()=>({id:current?.id,scope,pane:entityTabs?.value}),loaded:()=>loaded};
}
