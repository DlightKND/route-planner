import {showFlow} from './fin/linked-overview.js';
import {mountTaskPlanFact} from './fin/task-plan-fact.js';
import {finPercent,finWindow} from './fin/format.js';
import {applySituation,taskSituation,tripNeedsReview} from './fin/situation.js';
import {mountPaymentTerms} from './fin/payment-terms.js';
import {fetchTaskSummaries,mountTaskEstimate} from './fin/task-estimate.js';
import {renderTaskCirclesReadOnly} from './fin/trip-plan.js';
import {resolveEntityDraft} from './entity-draft-resolution.js';
import {planningDate,planningPeriod,planningWarnings} from './core/planning-dates.js';
import { infoHint } from './info-hints.js';
import {frameOrderWorkspace,setOverviewSecondary} from './workspace-ui.js';
import {relatedTable,relatedTripRows,relatedWorkPreview,wireRelatedTable} from './workflow-related-table.js';
// Service assignments are independent from requests and travel lifecycle.
import { mountEntityActivity, placeActivity } from './entity-activity.js';
import { mountEntityResponsibility } from './entity-responsibility.js';
import { createEntityTabs } from './entity-tabs.js';
import { mountEntityActions, openEntityPanel } from './entity-actions.js';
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
const modes={onsite:'На объектах',depot:'В депо',remote:'Удалённо'};
const historicalClosedDraft=o=>o.status==='draft'&&o.jobs?.status==='done'&&o.seed_request_id===o.job_id&&o.seed_request_id!=null&&(o.created_by==null||o.legacy_trip_id!=null);
const humanDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')?value.slice(8,10)+'.'+value.slice(5,7)+'.'+value.slice(0,4):value||'';
const historicalClosedNote='Заявка закрыта в старой системе. Задание осталось черновиком: подтверждённый результат работ не переносился.';
export function createServiceOrders(ctx){
 const $=id=>document.getElementById(id);let orders=[],current=null,items=[],selectedJob=null,allJobs=[],stockCatalog=[],workCatalog=[],stockLoaded=false,stockError='',dirty=false,scope=null,query='',crewFilter='',showClosed=false,showHistorical=false,viewMode='kanban',loaded=false;
 const visibleStates=Object.fromEntries(Object.keys(ORDER_STATUS).map(s=>[s,!['completed','cancelled'].includes(s)]));
 let taskEstimate=null,orderPaymentTerms=null,taskCircles=null;
 let entityTabs=null,tabEntity=null,tabValue=null,loadedUser=null;
 let backCard=null;
 const reportAllowed=o=>!!o?.id&&(manager(o)&&historicalClosedDraft(o)||['in_progress','paused','review'].includes(o.status)&&(manager(o)||o.status!=='review'&&o.engineer_ids?.includes(ctx.userId())));
 const api=()=>ctx.db();const manager=(o=null)=>ctx.canWrite()||!!(o?.id&&[o.owner_id,o.curator_id].includes(ctx.userId()));
 const name=id=>ctx.profiles().find(p=>p.id===id)?.full_name||'Сотрудник';
 const jobName=id=>allJobs.find(j=>j.id===id)?.clients?.name||current?.jobs?.clients?.name||'Заявка';
 const fail=e=>ctx.notify(e.message||String(e),'err');
 async function rpc(fn,args){const {data,error}=await api().rpc(fn,args);if(error)throw error;return data;}
 async function attachSummaries(rows){
  const ids=(rows||[]).map(r=>r?.id).filter(Boolean);
  if(!ids.length)return rows||[];
  try{
   const summaries=await fetchTaskSummaries(api(),ids);
   for(const row of rows)if(row?.id&&summaries.has(row.id))row.fin_summary=summaries.get(row.id);
  }catch(e){console.warn('fin_task_summaries:',e);}
  return rows;
 }
 async function load(){const {data,error}=await api().from('service_orders').select('id,number,title,status,closed_with_remainder_at,work_mode,date_from,date_to,lead_engineer,engineer_ids,owner_id,curator_id,revision,created_by,legacy_trip_id,job_id,seed_request_id,jobs!service_orders_job_id_fkey(status,clients(name),due_date),trip_service_orders(trip_id,trips(id,date_from,date_to,status,vehicle_label,engineer_ids,deleted_at))').order('created_at',{ascending:false});if(error)throw error;orders=await attachSummaries(data||[]);loaded=true;return orders;}
 async function loadStock(){if(stockLoaded)return;const {data,error}=await api().from('stock_catalog').select('id,name,sku,unit,price,cost,active,current_since').order('name');if(error){stockError=error.message;throw error;}stockError='';stockCatalog=data||[];stockLoaded=true;}
 async function loadWorkCatalog(){if(workCatalog.length)return;const {data,error}=await api().rpc('fin_catalog_list',{p_include_inactive:false});if(error)throw error;workCatalog=Array.isArray(data?.items)?data.items:[];}
 function invalidateCaches(){workCatalog=[];stockCatalog=[];stockLoaded=false;stockError='';}
 function belongs(o,jid){return o.job_id===jid;}
 function childHtml(jobId,expanded=false){const rows=orders.filter(o=>belongs(o,jobId));return `<details class="order-children" ${expanded?'open':''}><summary>Задания · ${rows.length}</summary>${rows.map(o=>`<button type="button" class="order-child" data-order-open="${o.id}" data-order-origin="${jobId}"><span class="workspace-record-id">ЗАДАНИЕ №${o.number}</span><strong>${esc(o.title)}</strong><span class="order-child-period">${esc(planningPeriod(o.date_from,o.date_to))}</span><span>${esc(ORDER_STATUS[o.status])} · выездов ${visibleTripCount(o)}${historicalClosedDraft(o)?' · старая заявка закрыта, факт не перенесён':''}</span><span class="workspace-task-footer"><span>${esc((o.engineer_ids||[]).map(name).join(', ')||'Команда не назначена')}</span><b>Открыть →</b></span></button>`).join('')}${manager()?`<button class="btn sm" type="button" data-order-new="${jobId}">+ Создать задание</button>`:''}<button type="button" class="btn sm ghost" data-order-scope="${jobId}">Канбан заданий заявки</button></details>`;}
 function wireChildren(root){root.querySelectorAll('[data-order-open]').forEach(b=>b.onclick=e=>{e.stopPropagation();open(b.dataset.orderOpen,b.dataset.orderOrigin);});root.querySelectorAll('[data-order-new]').forEach(b=>b.onclick=e=>{e.stopPropagation();open(null,b.dataset.orderNew);});root.querySelectorAll('[data-order-scope]').forEach(b=>b.onclick=e=>{e.stopPropagation();scope=b.dataset.orderScope;ctx.showBoard();});root.querySelectorAll('.order-children').forEach(d=>d.addEventListener('dragstart',e=>{e.preventDefault();e.stopPropagation();}));}
 async function attachJobs(root){try{await load();root.querySelectorAll('.kcard[data-kid]').forEach(card=>{card.querySelector('.order-children')?.remove();card.insertAdjacentHTML('beforeend',childHtml(card.dataset.kid));});wireChildren(root);}catch(e){ctx.notify('Не удалось загрузить задания: '+e.message,'err');}}
 const taskButton=(task,origin,label=task.title,action='data-order-open')=>`<button type="button" class="btn ghost related-record-link" ${action}="${esc(task.id)}" data-order-origin="${esc(origin)}">${esc(label)}</button>`;
 function taskTable(tasks,origin,trip,requestLabel,{circles=null}={}){
  const actions=trip?'':(manager()? `<button class="btn amber" type="button" data-order-new="${esc(origin)}">Создать задание</button>`:'')+
    `<button type="button" data-order-scope="${esc(origin)}" hidden>Канбан заданий заявки</button>`;
  return relatedTable({idPrefix:trip?'trip-linked-task':'request-linked-task',title:trip?(circles?'Задания и круги':'Задания выезда'):'Задания',searchLabel:'Найти задание',placeholder:'Номер, название или исполнитель',
   // В выезде с планом кругов — «Задания и круги» (макет v17): км к выставлению, дни и ночи, доли.
   columns:trip&&circles?['Задание / круг','Исполнители','Км к выставлению','Дни и ночи','Доли','Состояние']:['Задание','Исполнители','Сроки','Состояние'],actions,empty:'Заданий пока нет.',
   filter:requestLabel?`<button type="button" class="chip related-review-filter" data-related-clear-request aria-label="Снять фильтр по заявке">${esc(requestLabel)} ×</button>`:'',rows:tasks.map(task=>{
    const summary=task.fin_summary||{works:[],materials:[]},crew=(task.engineer_ids||[]).map(name);
    const works=summary.works_count??(summary.works?.length||0);
    return {id:task.id,label:'задание №'+task.number,search:[task.number,task.title,...crew].join(' '),works,
     cells:[`${taskButton(task,origin,'Задание №'+task.number)}${ctx.reviewBadge?.('task',task.id)||''}<small>${esc(task.title||'Без названия')}</small>`,
      crew.length?`<span class="related-crew">${crew.map(person=>`<span>${esc(person)}</span>`).join('')}</span>`:esc('Команда не назначена'),...(trip&&circles?circleCells(circles.find(c=>c.task_id===task.id&&c.state!=='cancelled')):[`<span class="order-child-period">${esc(planningPeriod(task.date_from,task.date_to))}</span>${task.jobs?.due_date?`<small>SLA ${esc(planningDate(task.jobs.due_date))}</small>`:''}`]),
      `<span class="related-status">${esc(ORDER_STATUS[task.status]||task.status)}</span>${historicalClosedDraft(task)?`<small aria-label="${esc(historicalClosedNote)}">${esc(historicalClosedNote)}</small>`:''}`],
     actions:relatedTaskAction(task,trip),
     detail:`${trip&&circles?.some(c=>c.task_id===task.id&&c.state!=='cancelled')?`<div data-fin-inline-circle="${esc(task.id)}" data-fin-surface></div>`:''}<div data-related-work-details="${esc(task.id)}">${relatedWorkPreview(summary,{catalog:workCatalog,tripScoped:!!trip,open:taskButton(task,origin,'Открыть работы','data-related-order-works')})}</div>`};
   })});
 }
 // Действие строки задания по стадии (макет v17, finRelatedAction): в выезде — «Открыть задание»;
 // иначе «К приёмке работ» после принятого выезда, «Посмотреть результат» у закрытого, «Открыть работы».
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
  const id=esc(task.id);
  if(trip)return `<button type="button" class="btn" data-related-order-open="${id}">Открыть задание</button>`;
  if(task.financial?.closed??(task.status==='completed'))return `<button type="button" class="btn" data-related-order-view="${id}">Посмотреть результат</button>`;
  if(task.status==='cancelled')return '';
  const accepted=task.financial?.trip_fact??(task.trip_service_orders||[]).map(x=>x.trips).some(t=>t&&!t.deleted_at&&t.status==='done');
  if(accepted&&!['draft','paused'].includes(task.status))return `<button type="button" class="btn" data-related-order-fact="${id}">${manager(task)?'К приёмке работ':'Отчитаться о работах'}</button>`;
  return `<button type="button" class="btn" data-related-order-scope="${id}">Открыть работы</button>`;
 }
 function renderTaskTable(root,tasks,origin='',trip=null,requestLabel='',options={}){
  root.innerHTML=taskTable(tasks,origin,trip,requestLabel,options);
  wireRelatedTable(root,`${ctx.userId()}:${trip||origin}`);wireChildren(root);
  const bindWorks=node=>node.querySelector('[data-related-order-works]').onclick=()=>{
   const id=node.dataset.relatedWorkDetails;
   return open(id,origin,{pane:'scope',trip});
  };
  root.querySelectorAll('[data-related-work-details]').forEach(bindWorks);
  root.querySelectorAll('[data-related-order-view]').forEach(button=>button.onclick=()=>open(button.dataset.relatedOrderView,origin,{pane:'plan-fact',trip}));
  root.querySelectorAll('[data-related-order-open]').forEach(button=>button.onclick=()=>open(button.dataset.relatedOrderOpen,origin,{pane:'overview',trip}));
  root.querySelectorAll('[data-related-order-scope]').forEach(button=>button.onclick=()=>open(button.dataset.relatedOrderScope,origin,{pane:'scope',trip}));
  root.querySelectorAll('[data-related-order-fact]').forEach(button=>button.onclick=async()=>{if(await open(button.dataset.relatedOrderFact,origin,{pane:'scope',trip})!==false)taskEstimate?.setMode('actual');});
  const loadDetails=control=>{
   const detail=control.closest('tr').nextElementSibling.querySelector('[data-related-work-details]');
   const task=tasks.find(row=>row.id===detail?.dataset.relatedWorkDetails);
   if(!task||detail.dataset.loaded)return;
   detail.innerHTML=relatedWorkPreview(task.fin_summary||{works:[],materials:[]},{catalog:workCatalog,open:taskButton(task,origin,'Открыть работы','data-related-order-works'),tripScoped:!!trip});
   detail.dataset.loaded='yes';bindWorks(detail);
   const circleHost=detail.parentElement.querySelector('[data-fin-inline-circle]');
   if(circleHost)options.onCircleOpen?.(circleHost,task.id);
   root.querySelector('.related-records')?._wireNestedDetails?.(detail);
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
  const rows=relatedTripRows(trips,{people:name,status:ctx.tripStatus,visits,
   sla:id=>{const due=linked(id).map(task=>task.jobs?.due_date).filter(Boolean).sort()[0];return due?planningDate(due):'';},
   open:(trip,label)=>`<button type="button" class="btn ghost related-record-link" data-order-trip="${esc(trip.id)}">${esc(label)}</button>`,
   openGPS:trip=>ctx.openJournalTrip?`<button type="button" class="btn ghost related-record-link" data-related-gps="${esc(trip.id)}">Журнал GPS</button>`:'—',
   linkedTasks:id=>linked(id).map(task=>`<div class="related-task-reference">${taskButton(task,origin)}<span class="related-status">${esc(ORDER_STATUS[task.status]||task.status)}</span></div>`).join(''),
   report:trip=>{
    const visit=visits.get(trip.id);
    const review=tripNeedsReview(trip,visit);
    if(review&&manager()&&ctx.openJournalTrip)return `<button class="btn" type="button" data-related-gps="${esc(trip.id)}">Сверить данные GPS</button>`;
    const linkedTasks=linked(trip.id);
    const closed=task=>task.financial?.closed??(task.status==='completed');
    const pending=!review&&['done','finished'].includes(trip.status)
     ?linkedTasks.filter(task=>!closed(task)&&(reportAllowed(task)||(manager(task)&&task.financial?.closed===false&&task.status==='completed'))):[];
    const canReport=pending.length>0;
    const canView=visit?.accepted===true||linkedTasks.some(closed);
    if(!canReport&&!canView)return trip.status==='cancelled'?'':`<button class="btn" type="button" data-order-trip="${esc(trip.id)}" data-related-trip-plan>Открыть план выезда</button>`;
    return `<button class="btn" type="button" data-related-trip-result="${esc(trip.id)}"${canReport&&pending.length===1?` data-related-report-order="${esc(pending[0].id)}"`:''}${canReport?'':' data-related-view-result'}>${canReport?(manager()?'К приёмке работ':'Отчитаться о работах'):'Посмотреть результат'}</button>`;
   }});
  return relatedTable({idPrefix:order?'task-linked-trip':'request-linked-trip',title:'Выезды',searchLabel:'Найти выезд',placeholder:'Номер, техника или инженер',
   columns:['Выезд','Исполнители','Сроки','Состояние'],rows,actions,review:rows.some(row=>row.review),kind:'trip',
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
 async function requestPanel(id,finance=null){
  const generation=++requestPanelGeneration,box=$('jobOrders'),tripsBox=$('jobLinkedTrips'),costBox=$('jobTaskCosts');
  const stillCurrent=()=>generation===requestPanelGeneration;
  const loading='<p class="hint">Загрузка…</p>';
  if(box){box.hidden=!id;box.innerHTML=id?loading:'';}
  if(tripsBox)tripsBox.innerHTML=id?loading:'';
  if(costBox)costBox.innerHTML='';
  if(!id)return {tasks:[],remaining:false};
  let tasks,planFact;
  try{
   const [orders,view]=await Promise.all([load(),finance]);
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
    const {data,error}=await api().from('trip_jobs').select('trips(id,number,date_from,date_to,status,vehicle_label,engineer_ids,deleted_at)').eq('job_id',id);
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
 function card(o){const summary=o.fin_summary,planned=summary?.works_count||0,done=summary?.done_works_count||0,blocker=o.status==='draft'?orderTransitionBlocker(o,'assigned'):'';
 return `<article class="kcard" data-kid="${o.id}"><div class="workspace-record-id">ЗАДАНИЕ №${o.number} · ${esc(ORDER_STATUS[o.status])}${ctx.reviewBadge?.('task',o.id)||''}</div><button class="order-card-title" data-order-open="${o.id}" ${scope?`data-order-origin="${scope}"`:''}>${esc(o.title)}</button><div class="hint">Заявка: ${esc(o.jobs?.clients?.name||jobName(o.job_id))} · ${esc(modes[o.work_mode])}</div><div class="hint">${esc(humanDate(o.date_from)||'Дата не задана')}${o.date_to?' — '+esc(humanDate(o.date_to)):''}</div><div class="workspace-card-progress">${esc(progress(o))}${planned?`<meter min="0" max="${planned}" value="${done}" aria-label="Завершённые позиции задания"></meter>`:''}</div><div class="hint">${esc((o.engineer_ids||[]).map(name).join(', ')||'Команда не назначена')} · выездов ${visibleTripCount(o)}</div>${blocker?`<p class="workspace-card-warning">${esc(blocker)}</p>`:''}${historicalClosedDraft(o)?`<p class="order-history-note" role="note">${historicalClosedNote}</p>`:''}<footer class="workspace-card-footer"><button class="btn sm" data-order-open="${o.id}" ${scope?`data-order-origin="${scope}"`:''}>Открыть задание →</button><details class="workspace-card-details"><summary aria-label="Действия с заданием">⋯</summary><label class="order-status-label">Изменить стадию<select data-order-status="${o.id}" aria-label="Статус задания №${o.number}"><option value="${o.status}">${esc(ORDER_STATUS[o.status])}</option>${nextOrderStates(o.status,manager(o)).map(s=>`<option value="${s}" ${orderTransitionBlocker(o,s)?'disabled':''}>${esc(ORDER_STATUS[s])}</option>`).join('')}</select></label></details></footer></article>`;}

 async function board(){const box=$('orderList');box.innerHTML='<p class="hint">Загрузка заданий…</p>';try{await ctx.ensureRefs();await load();
 const pool=orders.filter(o=>o.job_id&&(!scope||belongs(o,scope))&&(showHistorical||!historicalClosedDraft(o))&&(!crewFilter||o.engineer_ids.includes(crewFilter))&&(!query||(o.title+' '+o.number+' '+jobName(o.job_id)).toLowerCase().includes(query)));
 const states=Object.keys(ORDER_STATUS).filter(s=>visibleStates[s]);
 const chips=$('orderStatusChips');if(chips){chips.innerHTML=Object.keys(ORDER_STATUS).map(s=>`<button type="button" class="chip${visibleStates[s]?' on':''}" data-os="${s}" aria-pressed="${visibleStates[s]}">${ORDER_STATUS[s]}<b class="chip-n">${pool.filter(o=>o.status===s).length}</b></button>`).join('');chips.querySelectorAll('[data-os]').forEach(b=>b.onclick=()=>{visibleStates[b.dataset.os]=!visibleStates[b.dataset.os];showClosed=visibleStates.completed&&visibleStates.cancelled;$('orderClosed').checked=showClosed;return board();});}
 $('orderScope').hidden=!scope;$('orderScopeText').textContent=scope?'Задания выбранной заявки':'';if($('orderHistoricalNote')){const n=orders.filter(o=>o.job_id&&historicalClosedDraft(o)).length;$('orderHistoricalNote').textContent=n?'Исторических черновиков закрытых заявок: '+n+'. Это не подтверждённый факт выполнения.':'';}
 const ef=$('orderEngineer');if(!ef.dataset.ready){ef.innerHTML='<option value="">Вся команда</option>'+ctx.profiles().filter(p=>p.role==='engineer'&&p.active!==false).map(p=>`<option value="${p.id}">${esc(p.full_name)}</option>`).join('');ef.dataset.ready='1';}
 const listView=viewMode==='list';box.className=listView?'klist':'kanban';
 if($('orderBoardOptionsSummary'))$('orderBoardOptionsSummary').textContent='Фильтры';
 box.innerHTML=listView?pool.filter(o=>states.includes(o.status)).sort((a,b)=>(a.date_from||'9999').localeCompare(b.date_from||'9999')).map(card).join(''):states.map(s=>`<section class="kcol" data-kst="${s}"><div class="kcol-h"><span>${ORDER_STATUS[s]}</span><span class="cnt">${pool.filter(o=>o.status===s).length}</span></div><div class="kcol-b">${pool.filter(o=>o.status===s).map(card).join('')||'<div class="kempty">Заданий нет</div>'}</div></section>`).join('');
 if(!box.innerHTML)box.innerHTML='<p class="hint">По выбранным условиям заданий нет.</p>';
 wireChildren(box);box.querySelectorAll('[data-order-status]').forEach(el=>el.onchange=()=>transition(orders.find(o=>o.id===el.dataset.orderStatus),el.value,true));ctx.wireDrag(box,(id,status)=>{const o=orders.find(o=>o.id===id);if(o)return transition(o,status,true);},id=>manager(orders.find(o=>o.id===id)||null),id=>{const o=orders.find(o=>o.id===id);if(!o)return [];const next=new Set([o.status,...nextOrderStates(o.status,manager(o))]);return Object.keys(ORDER_STATUS).filter(s=>next.has(s)).map(s=>[s,ORDER_STATUS[s]]);});
 $('orderAdd').hidden=!manager();
 }catch(e){box.innerHTML=`<p class="err">${esc(e.message)}</p><button class="btn" id="orderRetry">Повторить загрузку</button>`;$('orderRetry').onclick=board;}}
 async function transition(o,status,onBoard=false){if(status===o.status)return;
 if(status==='completed'){if(onBoard)await open(o.id,scope,{pane:'scope'});else entityTabs?.select('scope');taskEstimate?.setMode('actual');ctx.notify('Задание закрывается в «Приёмке факта»: распределите часы и нажмите «Закрыть задание».','info');return;}if(!nextOrderStates(o.status,manager(o)).includes(status)){ctx.notify('Этот переход недоступен. Используй следующий этап задания.','warn');if(onBoard)await board();return;}
 const blocker=orderTransitionBlocker(o,status);if(blocker){ctx.notify(blocker,'warn');if(onBoard)await board();return;}
 if(!onBoard&&dirty){ctx.notify('Сначала сохрани изменения задания.','warn');return;}
 let reason='';const intervention=(o.owner_id===ctx.userId()&&o.curator_id!==ctx.userId())||
 (status==='in_progress'&&o.jobs?.status!=='in_progress'&&o.jobs?.owner_id===ctx.userId()&&o.jobs?.curator_id!==ctx.userId());if(['paused','cancelled'].includes(status)||intervention){reason=await ctx.reason(intervention?'Причина вмешательства владельца':'Причина '+(status==='paused'?'приостановки':'отмены'));if(reason===null){if(onBoard)await board();return;}if(intervention&&reason.trim().length<5){ctx.notify('Укажи причину вмешательства не короче пяти символов.','warn');if(onBoard)await board();return;}}
 try{await rpc('service_order_transition',{p_id:o.id,p_expected:o.revision,p_status:status,p_reason:reason});ctx.notify('Задание: '+ORDER_STATUS[status]);ctx.onAfterTransition?.(o,status);if(onBoard)await board();else await open(o.id,scope);}catch(e){fail(e);if(onBoard)await board();}}
 async function open(id,origin=null,{pane:requestedPane}={}){if(ctx.beforeOpen&&!await ctx.beforeOpen())return false;if(loadedUser!==ctx.userId()){dirty=false;backCard=null;}if(hasDraft()&&!await leave())return false;scope=origin||null;await ctx.ensureRefs();
 const source=ctx.cardOrigin?.();
 if(source?.name!=='order')backCard=(source?.id&&['job','trip'].includes(source.name))||source?.name==='schedule'||(source?.name==='planner'&&source?.sub==='tracking')||source?.name==='gpsRecord'?source:null;
 try{const jr=await api().from('jobs').select('id,number,notes,at_depot,due_date,clients(name)').is('deleted_at',null).order('created_at',{ascending:false});if(jr.error)throw jr.error;allJobs=jr.data||[];try{await loadStock();}catch(e){stockError=e.message;}try{await loadWorkCatalog();}catch(e){ctx.notify('Справочник работ временно недоступен: '+e.message,'warn');}
 if(id){const {data,error}=await api().from('service_orders').select('*,jobs!service_orders_job_id_fkey(number,status,due_date,clients(name),equipment(model)),trip_service_orders(trip_id,trips(id,number,date_from,date_to,status,vehicle_label,engineer_ids,deleted_at))').eq('id',id).single();if(error)throw error;[current]=await attachSummaries([data]);}else current={id:null,status:'draft',title:'',job_id:scope||null,work_mode:allJobs.find(j=>j.id===scope)?.at_depot?'depot':'onsite',engineer_ids:[],trip_service_orders:[],fin_summary:null};
 loadedUser=ctx.userId();items=[];selectedJob=current.job_id||(!id?scope:null);dirty=false;render(requestedPane);ctx.showOrder();return true;
 }catch(e){fail(e);return false;}}
 function field(label,html){return `<label>${label}${html}</label>`;}
 function render(requestedPane){taskEstimate?.destroy();taskEstimate=null;orderPaymentTerms?.destroy();orderPaymentTerms=null;taskCircles?.destroy();taskCircles=null;document.querySelectorAll('dialog.entity-panel-dialog').forEach(d=>{if(d.querySelector('#orderResponsibility,#orderDeadlinePanel,#orderTripPicker'))d.close();});if(entityTabs){tabValue=entityTabs.value;entityTabs.destroy();entityTabs=null;}const o=current,edit=manager(o)&&['draft','assigned'].includes(o.status),primary=nextOrderStates(o.status,manager(o)).find(s=>s===({draft:'assigned',assigned:'in_progress',paused:'in_progress',review:'completed'}[o.status]));
 $('orderEditor').innerHTML=`<div class="crumbs"><button class="crumb" id="orderBack">${backCard?.name==='trip'?'Назад к выезду':backCard?.name==='job'?'Назад к заявке':backCard?.name==='schedule'?'Назад к планировщику':backCard?.sub==='tracking'||backCard?.name==='gpsRecord'?'Назад к журналу GPS':scope?'Заявка → задания':'Диспетчер → задания'}</button>${o.job_id?`<button class="crumb" id="orderRequest">Заявка${(o.jobs?.number??allJobs.find(j=>j.id===o.job_id)?.number)!=null?' №'+esc(o.jobs?.number??allJobs.find(j=>j.id===o.job_id)?.number):''}</button>`:''}<span>› ${o.id?'Задание №'+o.number:'Новое задание'}</span></div>
  <div class="trip-head"><div><h2>${o.id?'Задание №'+o.number:'Новое задание'}${o.title?' · '+esc(o.title):''}${o.id?(ctx.reviewBadge?.('task',o.id)||''):''}</h2><div class="hint">${esc(jobName(o.job_id))}${o.jobs?.equipment?.model?' · '+esc(o.jobs.equipment.model):''}</div><div class="entity-head-meta"><span class="design-status" data-state="${o.status}">${ORDER_STATUS[o.status]}</span><span>${esc(modes[o.work_mode])}</span>${o.id?`<span>${esc(humanDate(o.date_from)||'Без периода')}${o.date_to?' — '+esc(humanDate(o.date_to)):''}</span>${o.owner_id&&o.owner_id!==o.curator_id?`<span>Владелец: ${esc(name(o.owner_id))}</span>`:''}`:''}</div></div><div class="acts entity-header-actions">${o.id?`${primary?`<button class="btn amber" data-order-next="${primary}" title="${esc(orderTransitionBlocker(o,primary))}">${orderActionLabel(o.status,primary)}</button>`:''}<button id="orderMore" type="button" class="btn" aria-label="Другие действия">⋯</button>`:''}</div></div>
 ${o.id?`<p class="sr-only" id="orderTransitionHint" role="status">${[...new Set(nextOrderStates(o.status,manager(o)).map(s=>orderTransitionBlocker(o,s)).filter(Boolean))].map(esc).join(' ')}</p>`:''}
 <div class="entity-toolbar order-toolbar"><nav class="entity-tabs" role="tablist" aria-label="Разделы задания" ${o.id?'':'hidden'}>${(o.id?[['overview','Обзор'],['scope','Работы'],['travel','Выезды'],['plan-fact','План/факт']]:[['scope','Работы']]).map(([key,label])=>`<button type="button" id="orderTab-${key}" role="tab" aria-label="${key==='travel'?'Выезды':label}" data-entity-tab="${key}" aria-controls="orderPane-${key}">${label}</button>`).join('')}</nav><div class="order-savebar"><span id="orderSaveState" role="status">Сохранено</span>${edit?'<button class="btn'+(o.id?'':' amber')+'" id="orderSave">'+(o.id?'Сохранить задание':'Создать задание')+'</button>':''}</div><p class="err" id="orderError" role="alert"></p></div>
 ${historicalClosedDraft(o)?`<p class="wb-note" role="note">${historicalClosedNote}</p>`:''}
 ${o.legacy_trip_id?'<p class="wb-note">Задание создано из существующего выезда. Состав работ и результат не восстановлены автоматически; их нужно уточнить.</p>':''}
 ${o.id?`<section class="order-brief" id="orderBrief" aria-label="Брифинг инженера"><div class="order-brief-head"><h3>Описание задания</h3><span class="hint">${esc(modes[o.work_mode])} · выездов ${visibleTripCount(o)}</span></div><p>${esc(o.instructions||'Инструкции не указаны.')}</p><div class="order-team-meta"><span>Команда: ${esc((o.engineer_ids||[]).map(name).join(', ')||'не назначена')}</span><span>Ответственный: ${esc(o.lead_engineer?name(o.lead_engineer):'не назначен')}</span><span>Куратор: ${esc(o.curator_id?name(o.curator_id):'не назначен')}</span></div></section><section id="orderApprovalBanner" class="entity-pending" hidden></section>`:''}

 <div class="order-grid"><section class="card" id="orderOrganization"><h3>Организация работы</h3><fieldset ${edit?'':'disabled'}>
 ${field('Название','<input type="text" id="orderTitle" maxlength="200" value="'+esc(o.title)+'">')}
 <div class="row">${field('Дата с','<input type="date" id="orderFrom" value="'+esc(o.date_from||'')+'">')}${field('Дата по','<input type="date" id="orderTo" value="'+esc(o.date_to||'')+'">')}</div>
 ${field('Место выполнения','<select id="orderMode">'+Object.entries(modes).map(([k,v])=>`<option value="${k}" ${o.work_mode===k?'selected':''}>${v}</option>`).join('')+'</select>')}
 ${field('Команда задания '+infoHint('Команда выполняет это задание. Инженеры заявки и команда выезда назначаются отдельно.', 'О поле «Команда задания»'),'<select multiple id="orderCrew" aria-label="Команда задания">'+ctx.profiles().filter(p=>p.role==='engineer'&&(p.active!==false||o.engineer_ids.includes(p.id))).map(p=>`<option value="${esc(p.id)}" ${o.engineer_ids.includes(p.id)?'selected':''}>${esc(p.full_name)}</option>`).join('')+'</select>')}
 ${field('Ответственный инженер '+infoHint('Ответственный инженер ведёт выполнение; куратор принимает результат и решения по заданию.', 'О поле «Ответственный инженер»'),'<select id="orderLead"><option value="">Выбрать</option>'+o.engineer_ids.map(id=>`<option value="${id}" ${o.lead_engineer===id?'selected':''}>${esc(name(id))}</option>`).join('')+'</select>')}
 ${field('Инструкции','<textarea id="orderInstructions">'+esc(o.instructions||'')+'</textarea>')}</fieldset></section>
 <section class="card" id="orderComposition"><h3>Заявка и состав задания ${infoHint('Работы и материалы этого задания. Клиент, техника и место остаются в заявке.', 'О разделе «Заявка и состав задания»')}</h3><div id="orderJobs"></div>${edit&&!o.id?'<label>Заявка<select id="orderJobPick" aria-label="Заявка задания"><option value="">Выбрать заявку</option>'+allJobs.map(j=>`<option value="${j.id}" ${j.id===selectedJob?'selected':''}>${esc(j.clients?.name||'Заявка')} · ${esc(j.notes||'').slice(0,90)}</option>`).join('')+'</select></label>':''}<div id="orderItems" class="order-items"></div><div id="orderMaterialTotals" class="order-material-totals"></div>${edit&&!o.id?'<div class="order-line-adds"><button class="btn sm" id="orderItemAdd" '+(selectedJob?'':'disabled')+'>+ Работа</button><button class="btn sm ghost" id="orderMaterialAdd" '+(selectedJob&&stockLoaded?'':'disabled')+'>+ Материал</button></div>':''}${stockError?'<p class="hint" role="status">Справочник материалов временно недоступен: '+esc(stockError)+'</p>':''}</section></div>
 ${o.id?`<section class="card" id="orderResponsibility"></section><section class="card" id="orderDeadlinePanel"><h3>Предложения по сроку</h3><p class="hint">Текущий срок: ${esc(humanDate(o.date_to)||'не указан')} · куратор: ${esc(o.curator_id?name(o.curator_id):'не назначен')}</p>
 ${!manager(o)&&o.engineer_ids?.includes(ctx.userId())&&['assigned','in_progress','paused','review'].includes(o.status)?'<div class="row"><label>Предложить новый срок<input id="orderDeadlineDate" type="date" value="'+esc(o.date_to||'')+'"></label><label>Причина<input id="orderDeadlineReason" type="text" maxlength="1000" placeholder="Почему нужен новый срок"></label><button class="btn sm" id="orderDeadlineSend">Отправить куратору</button></div>':''}
 <p id="orderDeadlineError" class="err" role="alert"></p><div id="orderDeadlineRequests" class="order-items"><p class="hint">Загружаю предложения…</p></div></section>`:''}
 ${o.id?`<section id="orderTravel"><div id="orderTrips">${travelTable((o.trip_service_orders||[]).map(link=>link.trips).filter(trip=>trip&&!trip.deleted_at),[o],
 {origin:scope||'',order:o,visits:new Map()})}</div><section id="orderTaskCirclesHost" data-fin-surface></section>${manager(o)&&o.work_mode==='onsite'&&!['completed','cancelled','review'].includes(o.status)?'<div class="order-line-adds"><button class="btn amber" id="orderTripAdd">Запланировать выезд</button><button class="btn" id="orderTripExisting" hidden>Добавить в существующий выезд</button></div><div id="orderTripPicker" hidden></div>':''}</section>
 <section class="entity-activity" id="orderHistory"><div id="orderActivity"></div></section>`:''}`;
 const editor=$('orderEditor'),grid=$('orderOrganization').parentElement;
 let termsHost=null;
 if(o.id){termsHost=document.createElement('section');termsHost.id='orderPaymentTermsHost';termsHost.setAttribute('data-fin-surface','');}
 const panes=o.id?{overview:[$('orderApprovalBanner'),$('orderBrief'),termsHost,$('orderHistory')],scope:[grid],travel:[$('orderTravel')],'plan-fact':[]}:{scope:[grid]};
 for(const [key,nodes] of Object.entries(panes)){const panel=document.createElement('div');panel.id='orderPane-'+key;panel.dataset.entityPanel=key;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby','orderTab-'+key);nodes.filter(Boolean).forEach(node=>panel.append(node));editor.append(panel);}
 if(o.id&&termsHost){orderPaymentTerms=mountPaymentTerms({root:termsHost,db:api(),scopeKind:'task',scopeId:o.id,onSaved:()=>{termsHost.closest('dialog')?.close();taskFlow(o);void taskEstimate?.reload();void finance?.load();}});void orderPaymentTerms.load();}
 if(o.id){const auxiliary=document.createElement('div');auxiliary.id='orderAuxiliary';auxiliary.className='order-auxiliary';auxiliary.hidden=true;[$('orderDeadlinePanel'),$('orderResponsibility')].forEach(node=>auxiliary.append(node));editor.append(auxiliary);}
 const identity=o.id||'new';
 const wanted=({works:'scope',trips:'travel',history:'overview'})[requestedPane]||requestedPane||(identity===tabEntity?tabValue:o.id?'overview':'scope'),initial=wanted;
 let finance=null;
 if(o.id){
  const host=document.createElement('section'),pane=$('orderPane-plan-fact');
  host.className='fin-pf';host.setAttribute('data-fin-task-economics','');host.setAttribute('data-fin-surface','');
  pane.prepend(host);
  if(ctx.role?.()!=='engineer')finance=mountTaskPlanFact({root:host,db:api(),taskId:o.id,currency:'грн',
   onOpenTrip:async trip=>{if(await leave())ctx.openTrip(trip,{pane:'economy'});},
   onOpenWork:id=>{entityTabs?.select('scope');taskEstimate?.focusWork(id);},
   onOpenFact:()=>{entityTabs?.select('scope');taskEstimate?.setMode('actual');$('orderPane-scope')?.scrollIntoView?.({block:'start'});}});
  else host.innerHTML='<section class="fin-pf-card"><p class="fin-pf-empty">Деньги задания видит диспетчер. Свои часы можно посмотреть в «Приёмке факта» на вкладке «Работы».</p></section>';
 }
 tabEntity=identity;entityTabs=createEntityTabs(editor,{initial,scrollOnChange:false,onChange:value=>{tabValue=value;placeActivity($('orderHistory'),editor.querySelector('[data-entity-panel="'+value+'"]'));if(value==='plan-fact')void finance?.load();ctx.onOrderViewChange?.();}});tabValue=entityTabs.value;
 if(tabValue==='plan-fact')void finance?.load();
 if(!edit)$('orderOrganization').hidden=true;
 renderJobsAndItems(edit);$('orderBack').onclick=async()=>{if(!await leave())return;return backCard?ctx.returnToCard(backCard):ctx.showBoard();};if($('orderRequest'))$('orderRequest').onclick=async()=>{if(await leave())ctx.openJob(o.job_id);};
 $('orderEditor').querySelectorAll('input,textarea,select').forEach(el=>{if(!el.closest('#orderDeadlinePanel,#orderResponsibility,[data-fin-surface]'))el.addEventListener('input',mark);});$('orderEditor').querySelectorAll('select').forEach(el=>{if(!el.closest('#orderDeadlinePanel,#orderResponsibility,[data-fin-surface]'))el.addEventListener('change',mark);});
 $('orderCrew').onchange=()=>{const crew=[...$('orderCrew').options].filter(o=>o.selected).map(o=>o.value),prev=$('orderLead').value;$('orderLead').innerHTML='<option value="">Выбрать</option>'+crew.map(id=>`<option value="${id}" ${id===prev?'selected':''}>${esc(name(id))}</option>`).join('');mark();};
 if($('orderSave'))$('orderSave').onclick=save;
 if($('orderJobPick'))$('orderJobPick').onchange=()=>{selectedJob=$('orderJobPick').value||null;if($('orderItemAdd'))$('orderItemAdd').disabled=!selectedJob;if($('orderMaterialAdd'))$('orderMaterialAdd').disabled=!selectedJob||!stockLoaded;mark();renderJobsAndItems(edit);};
 if($('orderItemAdd'))$('orderItemAdd').onclick=()=>{readPlanItems();if(!selectedJob){ctx.notify('Сначала выбери заявку','warn');return;}items.push({kind:'work',catalog_id:null,title:'',labor_hours:1,crew_size:1,billable:true,billable_reason:''});mark();renderJobsAndItems(edit);};
 if($('orderMaterialAdd'))$('orderMaterialAdd').onclick=()=>{readPlanItems();if(!selectedJob){ctx.notify('Сначала выбери заявку','warn');return;}if(!stockLoaded){ctx.notify(stockError||'Справочник материалов пока недоступен','warn');return;}items.push({kind:'material',stock_id:null,title:'',unit:'шт',qty_plan:1});mark();renderJobsAndItems(edit);};
 $('orderEditor').querySelectorAll('[data-order-next]').forEach(b=>b.onclick=()=>transition(o,b.dataset.orderNext));
 if(o.id)wireTravel($('orderTrips'),[o],{origin:scope||'',order:o});
 if($('orderTripExisting'))$('orderTripExisting').onclick=()=>chooseExistingTrip(o);
 if($('orderTripAdd'))$('orderTripAdd').onclick=()=>perform(async()=>{if(dirty)throw Error('Сначала сохрани задание');await ctx.openTrip(null,{plannedOrderIds:[o.id],seedOrder:o});});
 if(o.id){mountEntityActivity({root:$('orderActivity'),db:api(),entity:'order',id:o.id,userId:ctx.userId,people:ctx.profiles,canPin:()=>manager(o),label:'Задание №'+o.number,related:[...(o.job_id?[{entity:'job',id:o.job_id,label:'Заявка №'+(o.jobs?.number??'')}]:[]),...(o.trip_service_orders||[]).map(x=>x.trips).filter(t=>t&&!t.deleted_at).map(t=>({entity:'trip',id:t.id,label:'Выезд №'+(t.number??'')}))],onOpenResult:()=>{entityTabs?.select('scope');$('orderTaskEstimateHost')?.scrollIntoView?.({block:'start'});}});mountEntityResponsibility({root:$('orderResponsibility'),showHistory:false,db:api(),kind:'order',id:o.id,record:o,people:ctx.profiles,userId:ctx.userId,role:ctx.role,beforeAssign:()=>settleDraft('Перед передачей ответственности'),onChange:async data=>{if(ctx.canWrite()||[data.owner_id,data.curator_id].includes(ctx.userId())){if(!await open(o.id,scope)){ctx.notify('Ответственность передана. Откройте задание заново для загрузки актуальной версии.','warn');ctx.showBoard();}}else ctx.showBoard();},onError:e=>{if($('orderError'))$('orderError').textContent=e.message;fail(e);}});deadlineRequests(o.id);
  if($('orderDeadlineSend'))$('orderDeadlineSend').onclick=()=>perform(async()=>{if(dirty)throw Error('Сначала сохрани изменения задания');const date=$('orderDeadlineDate').value,reason=$('orderDeadlineReason').value.trim();if(!date||reason.length<5)throw Error('Укажи новый срок и причину не короче пяти символов');await rpc('service_order_deadline_propose',{p_order:o.id,p_date_to:date,p_reason:reason});await deadlineRequests(o.id);$('orderDeadlineReason').value='';ctx.notify('Предложение отправлено куратору');});
  mountEntityActions({trigger:$('orderMore'),items:()=>[
   ...nextOrderStates(o.status,manager(o)).filter(s=>!$('orderEditor').querySelector('[data-order-next="'+s+'"]:not([hidden])')).map(s=>({label:orderActionLabel(o.status,s),onSelect:()=>transition(o,s),disabled:dirty||!!orderTransitionBlocker(o,s),danger:s==='cancelled'})),
   {label:manager(o)?'Изменить срок':'Предложить срок',hidden:!['draft','assigned','in_progress','paused','review'].includes(o.status),onSelect:trigger=>manager(o)?openOrganization('dates',trigger):openEntityPanel({title:'Предложить срок',panel:$('orderDeadlinePanel'),trigger,confirmDiscard:()=>ctx.confirmLeave()})},
   {label:'Предложения по сроку',onSelect:trigger=>openEntityPanel({title:'Предложения по сроку',panel:$('orderDeadlinePanel'),trigger,confirmDiscard:()=>ctx.confirmLeave()})},
   {label:'Ответственность',onSelect:trigger=>openEntityPanel({title:'Ответственность',panel:$('orderResponsibility'),trigger,confirmDiscard:()=>ctx.confirmLeave()})},
   ...($('orderTripExisting')?[{label:'Добавить в существующий выезд',onSelect:trigger=>chooseExistingTrip(o,trigger),disabled:dirty}]:[]),
   ...(manager(o)&&selectedJob?[{label:'Дополнительное задание',onSelect:()=>open(null,selectedJob),disabled:dirty}]:[]),
   ...(selectedJob?[{label:'Открыть заявку',onSelect:async()=>{if(await leave())ctx.openJob(selectedJob);}}]:[])
  ]});
 }updateSaveState();frameOrderWorkspace({record:o,editable:edit,people:ctx.profiles()});renderPlanning(o);void refreshSituation(o);if(o.id)placeActivity($('orderHistory'),editor.querySelector('[data-entity-panel="'+entityTabs.value+'"]'));
 if(o.id){
  const estimateHost=document.createElement('section');
  estimateHost.id='orderTaskEstimateHost';
  estimateHost.setAttribute('data-fin-surface','');
  $('orderPane-scope').append(estimateHost);
  taskEstimate=mountTaskEstimate({
   root:estimateHost,
   db:api(),
   taskId:o.id,
   stockCatalog,
   workCatalog,
   onViewChange:view=>{
    if(current?.id!==o.id||!view)return;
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
    $('orderOverviewState')?.querySelector('.workflow-overview-actions > .workflow-overview-action:not([data-order-next])')?.remove();
    updateSaveState();void refreshSituation(current);
   },
   onTermsChanged:()=>{void orderPaymentTerms?.load();taskFlow(current);},
   onNavigateTab:tab=>{entityTabs?.select(tab);},
   onFactChanged:async change=>{void finance?.load();void refreshSituation(current);void ctx.onReviewChanged?.();if(change?.closed!==undefined){await open(o.id,scope,{pane:'scope'});taskEstimate?.setMode('actual');}}
  });
  void taskEstimate.load();
 }
 }
 // «Текущая ситуация» диспетчера — по финансовой стадии (сверка → приёмка → закрытие).
 let situationGeneration=0;
 function taskFlow(o){
   if(!o?.id||current!==o)return;
   void showFlow({panel:$('orderPane-overview'),db:api(),id:o.id,kind:'order',plan:()=>entityTabs.select('plan-fact'),
    edit:()=>{const panel=$('orderPaymentTermsHost');openEntityPanel({title:'Тариф задания',panel,trigger:document.activeElement});panel.querySelector('[data-fin-action="terms-edit"]')?.click();},
    open:async(key,id)=>{if(key==='works')return entityTabs.select('scope');if(await leave())return key==='jobs'?ctx.openJob(id):ctx.openTrip(id);}});
 }
 async function refreshSituation(o){
  taskFlow(o);
  const generation=++situationGeneration;
  const role=ctx.role?.();
  if(!['admin','engineer'].includes(role)||!o?.id)return;
  let economics=null;
  if(role==='admin'){try{const {data,error}=await api().rpc('fin_task_economics_view',{p_task_id:o.id});if(!error)economics=data;}catch{economics=null;}}
  if(role==='engineer'){
   try{
    const {data,error}=await api().rpc('fin_task_fact_view',{p_task_id:o.id});
    if(!error&&data)economics={closed:data.closed,plan_fact:{trips:data.sources?.filter(s=>s.trip_id)||[]}};
   }catch{economics=null;}
  }
  if(current!==o||generation!==situationGeneration)return;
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
  applySituation({state,panes:$('orderEditor'),situation:ready?{stage:'start',native:true,
    title:o.status==='paused'?'Возобновите задание':'Задание готово к запуску',
    hint:o.status==='paused'?'Ставка сохранена с момента запуска.':'При запуске зафиксируем ставки работ. Связанная заявка будет в работе.',
    secondary:{label:'Открыть смету',key:'estimate',tab:'scope'}}:situation,
   native:[...(state?.querySelectorAll('.workflow-overview-actions > .workflow-overview-action, .workflow-overview-actions > [data-order-next]')||[])],
   onAction:async({key,value,tab})=>{
    if(key==='gps'){if(value&&await leave())ctx.openJournalTrip(value);return;}
    entityTabs?.select(tab||'scope');
    if(key==='fact')taskEstimate?.setMode('actual');else if(key==='estimate')taskEstimate?.setMode('estimate');
   }});
 }
 async function openWork(id){await open(id,null,{pane:'scope'});}
 async function settleDraft(title='Перед изменением плана'){
  const id=current?.id,planChanged=dirty;if(!dirty)return {record:current};
  const choice=await resolveEntityDraft({title,message:'Сохранить текущие изменения задания перед действием?',saveLabel:'Сохранить и продолжить'});if(choice==='cancel')return false;
  if(choice==='save'){if(!await save())return false;}
  else{dirty=false;if(!await open(id,scope))return false;}
  return current?.id===id?{record:current,saved:choice==='save'&&planChanged}:false;
 }
 function requestDue(){return current?.jobs?.due_date||allJobs.find(j=>j.id===selectedJob)?.due_date||null;}
 function renderPlanning(o){
  const doc=$('orderEditor').ownerDocument,summary=doc.createElement('section');summary.className='card order-planning-summary';const due=requestDue(),editable=!!o.id&&manager(o)&&['draft','assigned','in_progress','paused','review'].includes(o.status),canPropose=!manager(o)&&o.engineer_ids?.includes(ctx.userId())&&['assigned','in_progress','paused','review'].includes(o.status);
  summary.innerHTML='<div class="workspace-section-head"><h3>Планирование задания</h3></div><dl class="planning-summary-data"><div><dt>Период задания</dt><dd>'+esc(planningPeriod(o.date_from,o.date_to))+'</dd>'+(editable?'<button type="button" class="btn sm ghost" data-order-edit-dates>Изменить срок</button>':canPropose?'<button type="button" class="btn sm ghost" data-order-propose-date>Предложить срок</button>':'')+'</div><div><dt>Срок заявки (SLA)</dt><dd>'+esc(planningDate(due)||'Не задан')+'</dd></div><div><dt>Команда задания</dt><dd>'+esc((o.engineer_ids||[]).map(name).join(', ')||'Не назначена')+'</dd>'+(editable?'<button type="button" class="btn sm ghost" data-order-edit-crew>Изменить команду</button>':'')+'</div></dl><div class="planning-warnings" role="status"></div>'+(o.id&&!editable&&!canPropose&&['completed','cancelled'].includes(o.status)?'<p class="hint">План закрытого задания доступен для просмотра. Новые работы согласуйте с куратором.</p>':'');
  const warnings=planningWarnings({requestDue:due,from:o.date_from,to:o.date_to,trips:(o.trip_service_orders||[]).map(x=>x.trips).filter(Boolean)});summary.querySelector('.planning-warnings').innerHTML=warnings.map(x=>'<p>'+esc(x)+'</p>').join('');
  const planningPane=$('orderPane-overview')||$('orderEditor').querySelector('.workspace-main');
  // Saved tasks show dates and crew in the header (mockup v65); only warnings stay in the overview.
  if(o.id){const closedNote=!editable&&!canPropose&&['completed','cancelled'].includes(o.status)?['План закрытого задания доступен для просмотра. Новые работы согласуйте с куратором.']:[];warnings.push(...closedNote);if(warnings.length){const notice=doc.createElement('div');notice.className='planning-warnings workflow-planning-warnings';notice.setAttribute('role','status');notice.innerHTML=warnings.map(x=>'<p>'+esc(x)+'</p>').join('');$('orderBrief').after(notice);}}else planningPane.prepend(summary);
  if(o.id){
   const state=$('orderOverviewState'),previous=state.querySelector('.workflow-overview-action');
   const go=previous||doc.createElement('button');
   if(!previous&&!['cancelled','draft'].includes(o.status)){
    go.type='button';go.className='btn amber workflow-overview-action';
    go.textContent=o.status==='completed'?'Посмотреть результат':'Открыть работы';
    go.onclick=()=>entityTabs.select(o.status==='completed'?'plan-fact':'scope');(state.querySelector('.workflow-overview-actions')||state).append(go);
   }
   const reviewTrip=manager(o)&&(o.trip_service_orders||[]).map(x=>x.trips).find(t=>t?.status==='finished');
   setOverviewSecondary(state,reviewTrip&&!['completed','cancelled'].includes(o.status)?{label:'Сверить данные GPS',onClick:async()=>{if(await leave())ctx.openJournalTrip(reviewTrip.id);}}:null);
   const editButton=$('orderEditData');if(editButton){editButton.hidden=!editable;editButton.onclick=()=>openOrganization(null,editButton);}
  }
  summary.querySelector('[data-order-edit-dates]')?.addEventListener('click',e=>openOrganization('dates',e.currentTarget));summary.querySelector('[data-order-edit-crew]')?.addEventListener('click',e=>openOrganization('crew',e.currentTarget));summary.querySelector('[data-order-propose-date]')?.addEventListener('click',e=>openEntityPanel({title:'Предложить срок',panel:$('orderDeadlinePanel'),trigger:e.currentTarget,confirmDiscard:()=>ctx.confirmLeave()}));
  if(!o.id){const refresh=()=>{summary.querySelector('.planning-summary-data>div:first-child dd').textContent=planningPeriod($('orderFrom').value,$('orderTo').value);summary.querySelector('.planning-summary-data>div:nth-child(3) dd').textContent=[...$('orderCrew').selectedOptions].map(o=>o.textContent).join(', ')||'Не назначена';summary.querySelector('.planning-summary-data>div:nth-child(2) dd').textContent=planningDate(requestDue())||'Не задан';summary.querySelector('.planning-warnings').innerHTML=planningWarnings({requestDue:requestDue(),from:$('orderFrom').value,to:$('orderTo').value}).map(x=>'<p>'+esc(x)+'</p>').join('');};$('orderJobPick')?.addEventListener('change',refresh);$('orderFrom').addEventListener('input',refresh);$('orderTo').addEventListener('input',refresh);$('orderCrew').addEventListener('change',refresh);}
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
  const {data,error}=await api().from('trips').select('id,date_from,date_to,vehicle_label,engineer_ids,owner_id,curator_id,status,trip_service_orders(service_orders(number,title,jobs!service_orders_job_id_fkey(clients(name))))').is('deleted_at',null).order('date_from');if(error)throw error;if(current?.id!==o.id||!box.isConnected||!picker.open)return;
  const linked=new Set((o.trip_service_orders||[]).map(x=>x.trip_id||x.trips?.id)),matches=t=>!!o.lead_engineer&&(t.engineer_ids||[]).includes(o.lead_engineer);
  const choices=(data||[]).filter(t=>['planned','assigned'].includes(t.status)&&!linked.has(t.id)&&(ctx.canManageTrip?ctx.canManageTrip(t):manager()||[t.owner_id,t.curator_id].includes(ctx.userId()))).sort((a,b)=>Number(matches(b))-Number(matches(a)));
  box.innerHTML=`<div class="trip-choice-context"><p class="design-eyebrow">Задание №${esc(o.number)}</p><h2>${esc(o.title||'Выбор выезда')}</h2><p>После выбора откроется изменённый план. Связь появится после его сохранения.</p></div><div class="trip-choice-filters"><label>Дата поездки<input type="date" data-trip-choice-date></label><label><input type="checkbox" data-trip-choice-crew ${o.lead_engineer?'':'disabled'}> С ответственным инженером${o.lead_engineer?' · '+esc(name(o.lead_engineer)):''}</label></div><div class="trip-choice-list"></div><p class="hint">Нет подходящей поездки? Измени дату или состав команды либо создай новый выезд из задания.</p>`;
  const paint=()=>{
   const date=box.querySelector('[data-trip-choice-date]').value,crew=box.querySelector('[data-trip-choice-crew]').checked,list=box.querySelector('.trip-choice-list'),visible=choices.filter(t=>(!date||t.date_from<=date&&(t.date_to||t.date_from)>=date)&&(!crew||matches(t)));
   list.innerHTML=visible.map(t=>`<article class="trip-choice-card"><div class="trip-choice-card-head"><div><p class="design-eyebrow">${esc(humanDate(t.date_from)||'Дата не задана')}${t.date_to?' — '+esc(humanDate(t.date_to)):''}</p><h3>${esc(t.vehicle_label||'Автомобиль не выбран')}</h3></div><span class="design-status">${matches(t)?'Экипаж подходит':'Проверь экипаж'}</span></div><p>${esc((t.engineer_ids||[]).map(name).join(', ')||'Команда не назначена')}</p><p class="hint">${esc((t.trip_service_orders||[]).map(x=>x.service_orders).filter(Boolean).map(x=>'№'+x.number+' '+x.title+' · '+(x.jobs?.clients?.name||'')).join('; ')||'Задания ещё не выбраны')}</p><div class="trip-choice-action"><span class="hint">${matches(t)?'Ответственный инженер включён в поездку.':'Назначение задания не изменит экипаж автоматически.'}</span><button type="button" class="btn" data-existing-trip="${esc(t.id)}">Выбрать выезд</button></div></article>`).join('')||'<p class="activity-empty">Подходящих планов нет. Измени фильтры или создай новый выезд.</p>';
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
 async function save(){return await perform(async()=>{readPlanItems();if(!selectedJob)throw formError('Выбери одну заявку','scope','orderJobPick');if(!$('orderTitle').value.trim())throw formError('Укажи название задания','scope','orderTitle');if(!current.id&&items.some(i=>i.kind==='material'&&!i.stock_id))throw formError('Для каждой строки материала выбери позицию из справочника','scope');const data={title:$('orderTitle').value,work_mode:$('orderMode').value,date_from:$('orderFrom').value,date_to:$('orderTo').value,engineer_ids:[...$('orderCrew').options].filter(o=>o.selected).map(o=>o.value),lead_engineer:$('orderLead').value||null,instructions:$('orderInstructions').value};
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
 async function tripParent(t){const el=$('tripOrderParent');if(!el)return;el.innerHTML='';if(!t?.id)return;try{const {data,error}=await api().from('trip_service_orders').select('order_id,service_orders(id,number,title,job_id)').eq('trip_id',t.id);if(error)throw error;const linked=(data||[]).map(x=>x.service_orders).filter(o=>o?.job_id);if(!linked.length){el.innerHTML='<span class="hint">Задания пока не связаны</span>';return;}el.innerHTML='<span class="hint">Задания выезда:</span> '+linked.map(o=>`<button type="button" class="crumb" data-trip-order="${o.id}">№${o.number} · ${esc(o.title)}</button>`).join('');el.querySelectorAll('[data-trip-order]').forEach(b=>b.onclick=()=>open(b.dataset.tripOrder,null));}catch(e){el.innerHTML='<span class="hint">Не удалось загрузить задания выезда: '+esc(e.message)+'</span>';}}
 function init(){ if($('orderViewMode'))$('orderViewMode').onchange=e=>{viewMode=e.target.value;return board();};if($('orderHistorical'))$('orderHistorical').onchange=e=>{showHistorical=e.target.checked;return board();};$('orderSearch').oninput=e=>{query=e.target.value.trim().toLowerCase();board();};$('orderEngineer').onchange=e=>{crewFilter=e.target.value;board();};$('orderClosed').onchange=e=>{showClosed=e.target.checked;visibleStates.completed=showClosed;visibleStates.cancelled=showClosed;return board();};$('orderScopeClear').onclick=()=>{scope=null;board();};$('orderAdd').onclick=()=>open(null,scope);}
 async function openFact(id){const ok=await open(id,null,{pane:'scope'});if(ok===false)return false;taskEstimate?.setMode('actual');return true;}
 return {init,board,open,openFact,openWork,openResult,invalidateCaches,eligibleOrdersForRequest,attachJobs,requestPanel,renderTaskTable,tripParent,leave,isDirty:hasDraft,currentId:()=>current?.id,
  selectPane(pane='overview'){
   entityTabs?.select(({works:'scope',trips:'travel',history:'overview'})[pane]||pane);
  },
  cardLocation:()=>({id:current?.id,scope,pane:entityTabs?.value}),loaded:()=>loaded};
}
