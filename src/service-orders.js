import {mountOrderTripResults} from './order-trip-results.js';
import {editPaymentTerms,mountPaymentCard,readPaymentModel,savePaymentModel} from './payment-terms.js';
import {mountEntityFinance} from './scoped-finance.js';
import {setButtonBusy} from './ui/button-state.js';
import {resolveEntityDraft} from './entity-draft-resolution.js';
import {planningDate,planningPeriod,planningWarnings} from './core/planning-dates.js';
import { infoHint } from './info-hints.js';
import {frameOrderWorkspace,setOverviewSecondary} from './workspace-ui.js';
import {relatedTable,relatedTripRows,relatedWorkPreview,wireRelatedTable} from './workflow-related-table.js';
// Service assignments are independent from requests and travel lifecycle.
import { mountEntityActivity } from './entity-activity.js';
import { mountEntityResponsibility } from './entity-responsibility.js';
import { createEntityTabs } from './entity-tabs.js';
import { mountEntityActions, openEntityPanel } from './entity-actions.js';
export const ORDER_STATUS={draft:'Черновик',assigned:'Назначено',in_progress:'В работе',paused:'Приостановлено',review:'На проверке',completed:'Завершено',cancelled:'Отменено'};
export const ORDER_NEXT={draft:['assigned','cancelled'],assigned:['draft','in_progress','cancelled'],in_progress:['paused','review','completed'],paused:['in_progress','review','cancelled'],review:['in_progress','completed'],completed:[],cancelled:[]};
export function orderTransitionBlocker(o,status){
 const rows=o.service_order_items||[];
 if(status==='in_progress'&&o.jobs?.status==='open')return 'Сначала подготовь заявку: переведи её в «Запланирована» или «В работе».';
 if(status==='in_progress'&&['done','cancelled'].includes(o.jobs?.status))return 'Исходная заявка завершена или отменена.';
 if(['assigned','in_progress'].includes(status)&&(!o.lead_engineer||!(o.engineer_ids||[]).length||!o.date_from||!o.date_to||!rows.length))return 'Для назначения и начала работы нужны команда, ответственный инженер, период и состав задания.';
 if(['review','completed'].includes(status)&&!rows.length)return 'Сначала добавь работы или материалы в состав задания.';
 if(status==='completed'&&rows.some(i=>Number(i.done_qty||0)+Number(i.transferred_qty||0)<Number(i.planned_qty)))return 'Есть невыполненный остаток: внеси результат или перенеси остаток.';
 if(['completed','cancelled'].includes(status)&&(o.trip_service_orders||[]).some(x=>x.trips&&!x.trips.deleted_at&&!['done','cancelled'].includes(x.trips.status)))return 'Сначала заверши или отмени связанные выезды.';
 return '';
}
export const remainingQty=i=>i.request_finance_void_event_id?0:Math.max(0,Number(i.planned_qty)-Number(i.done_qty||0)-Number(i.transferred_qty||0));
export const visibleTripCount=o=>(o?.trip_service_orders||[]).filter(x=>x?.trips&&!x.trips.deleted_at).length;
const isFinanceVoided=i=>!!(i?.request_finance_void_event_id||i?.legacy_snapshot?.request_finance_voided_at);
const unfinished=items=>items.filter(item=>!isFinanceVoided(item)&&remainingQty(item)>0);
function canCloseWithRemainder(order){
 const items=order.service_order_items||[];
 return !!order.job_id&&['in_progress','paused','review'].includes(order.status)
  &&items.some(item=>!isFinanceVoided(item)&&item.kind!=='material'&&Number(item.done_qty)>0)
  &&unfinished(items).length>0
  &&!order.trip_service_orders?.some(link=>link.trips&&!link.trips.deleted_at&&!['done','cancelled'].includes(link.trips.status));
}
export function materialTotals(items=[],status=''){return items.filter(i=>!isFinanceVoided(i)&&i.kind==='material').reduce((a,i)=>{const price=Number(i.unit_price_snapshot||0),cost=Number(i.unit_cost_snapshot||0),billable=i.billable!==false,planned=status==='cancelled'?Number(i.done_qty||0):Math.max(0,Number(i.planned_qty||0)-Number(i.transferred_qty||0));a.planRevenue+=billable?planned*price:0;a.planCost+=planned*cost;a.factRevenue+=billable?Number(i.done_qty||0)*price:0;a.factCost+=Number(i.done_qty||0)*cost;return a;},{planRevenue:0,planCost:0,factRevenue:0,factCost:0});}
export function workTotals(items=[],status=''){return items.filter(i=>!isFinanceVoided(i)&&i.kind!=='material').reduce((a,i)=>{const revenue=i.financial_revenue_snapshot,cost=i.financial_cost_snapshot,plannedQty=Number(i.planned_qty||0),doneQty=Number(i.done_qty||0),planQty=status==='cancelled'?doneQty:Math.max(0,plannedQty-Number(i.transferred_qty||0));if(revenue==null||cost==null||!Number.isFinite(Number(revenue))||!Number.isFinite(Number(cost))||plannedQty<=0){a.unpriced+=1;return a;}const revenueRate=Number(revenue)/plannedQty,costRate=Number(cost)/plannedQty;a.planRevenue+=planQty*revenueRate;a.planCost+=planQty*costRate;a.factRevenue+=doneQty*revenueRate;a.factCost+=doneQty*costRate;return a;},{planRevenue:0,planCost:0,factRevenue:0,factCost:0,unpriced:0});}
export function nextOrderStates(status,manager){return (ORDER_NEXT[status]||[]).filter(s=>manager||(['assigned','paused'].includes(status)&&s==='in_progress')||(status==='in_progress'&&['paused','review'].includes(s)));}
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=v=>Number(v||0).toLocaleString('ru-RU',{maximumFractionDigits:2});
const remainderNumber=value=>{
 const [whole,fraction='']=String(value).split('.');
 const decimals=fraction.replace(/0+$/,'');
 return Number(whole).toLocaleString('ru-RU')+(decimals?','+decimals:'');
};
export const orderActionLabel=(current,next)=>next==='in_progress'?(current==='paused'?'Возобновить':current==='review'?'Вернуть в работу':'Начать работу'):next==='completed'&&current==='in_progress'?'Завершить задание':ORDER_ACTION[next];
const ORDER_ACTION={assigned:'Назначить',draft:'Вернуть в черновик',in_progress:'Начать работу',paused:'Приостановить',review:'Передать на проверку',completed:'Подтвердить выполнение',cancelled:'Отменить задание'};
export function orderProgress(list=[]){
 const active=list.filter(i=>!isFinanceVoided(i)),works=active.filter(i=>i.kind!=='material'&&Number(i.planned_qty)>0),materials=active.filter(i=>i.kind==='material');
 const done=works.filter(i=>Number(i.done_qty||0)>=Number(i.planned_qty)).length,partial=works.filter(i=>Number(i.done_qty||0)>0&&Number(i.done_qty)<Number(i.planned_qty)).length,carried=works.filter(i=>Number(i.transferred_qty||0)>0).length;
 return (works.length?`${done} из ${works.length} работ выполнено${partial?' · частично '+partial:''}${carried?' · остаток перенесён по '+carried+' работам':''}`:'Работы не добавлены')+(materials.length?` · материалов использовано ${materials.filter(i=>Number(i.done_qty||0)>0).length} из ${materials.length}`:'');
}
const modes={onsite:'На объектах',depot:'В депо',remote:'Удалённо'};
const historicalClosedDraft=o=>o.status==='draft'&&o.jobs?.status==='done'&&o.seed_request_id===o.job_id&&o.seed_request_id!=null&&(o.created_by==null||o.legacy_trip_id!=null);
const humanDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')?value.slice(8,10)+'.'+value.slice(5,7)+'.'+value.slice(0,4):value||'';
const historicalClosedNote='Заявка закрыта в старой системе. Задание осталось черновиком: подтверждённый результат работ не переносился.';
export function createServiceOrders(ctx){
 const $=id=>document.getElementById(id);let orders=[],current=null,items=[],selectedJob=null,allJobs=[],stockCatalog=[],workCatalog=[],tariffProfiles=[],stockLoaded=false,stockError='',dirty=false,scope=null,query='',crewFilter='',showClosed=false,showHistorical=false,viewMode='kanban',loaded=false;
 const visibleStates=Object.fromEntries(Object.keys(ORDER_STATUS).map(s=>[s,!['completed','cancelled'].includes(s)]));
 let remainderGeneration=0,remainderLoading=false,remainderRows=[],remainderAttempt=null;
 let visitResults=null,visitError='',visitPanel=null,sessionsSupported=false;
 let entityTabs=null,tabEntity=null,tabValue=null,resultDialog=null,reportDirty=false,resultAttempt=null,resultExpected=null,loadedUser=null;
 let backCard=null;
 const actualDate=()=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));return `${p.year}-${p.month}-${p.day}`;};
 const reportAllowed=o=>!!o?.id&&(manager(o)&&historicalClosedDraft(o)||['in_progress','paused','review'].includes(o.status)&&(manager(o)||o.status!=='review'&&o.engineer_ids?.includes(ctx.userId())));
 const draftKey=o=>`dlight:result-draft:${ctx.userId()}:${o.id}`;
 const storage=()=>window.sessionStorage;
 const confirmDiscard=()=>ctx.confirm?ctx.confirm('Закрыть окно? Несохранённый результат останется в черновике.',{title:'Черновик результата',okText:'Закрыть',cancelText:'Продолжить ввод'}):ctx.confirmLeave();
 const api=()=>ctx.db();const manager=(o=null)=>ctx.canWrite()||!!(o?.id&&[o.owner_id,o.curator_id].includes(ctx.userId()));
 const name=id=>ctx.profiles().find(p=>p.id===id)?.full_name||'Сотрудник';
 const jobName=id=>allJobs.find(j=>j.id===id)?.clients?.name||current?.jobs?.clients?.name||'Заявка';
 const fail=e=>ctx.notify(e.message||String(e),'err');
 async function rpc(fn,args){const {data,error}=await api().rpc(fn,args);if(error)throw error;return data;}
 async function load(){const {data,error}=await api().from('service_orders').select('id,number,title,status,closed_with_remainder_at,work_mode,date_from,date_to,lead_engineer,engineer_ids,owner_id,curator_id,revision,created_by,legacy_trip_id,job_id,seed_request_id,jobs!service_orders_job_id_fkey(status,clients(name),due_date),service_order_items(*),trip_service_orders(trip_id,trips(id,date_from,date_to,status,vehicle_label,engineer_ids,deleted_at))').order('created_at',{ascending:false});if(error)throw error;orders=data||[];loaded=true;return orders;}
 async function loadStock(){if(stockLoaded)return;const {data,error}=await api().from('stock_catalog').select('id,name,sku,unit,price,cost,active,current_since').order('name');if(error){stockError=error.message;throw error;}stockError='';stockCatalog=data||[];stockLoaded=true;}
 async function loadWorkCatalog(){if(workCatalog.length)return;const works=await api().from('work_catalog').select('id,name,norm_hours,warranty_eligible,applicable_kinds').order('name');if(works.error)throw works.error;workCatalog=works.data||[];if(!manager())return;const settings=await api().from('settings').select('tariff_profiles').eq('id',true).single();if(settings.error)throw settings.error;tariffProfiles=settings.data?.tariff_profiles||[];}
 function invalidateCaches(){workCatalog=[];stockCatalog=[];stockLoaded=false;stockError='';tariffProfiles=[];}
 function belongs(o,jid){return o.job_id===jid;}
 async function loadRemainders({preserve=false}={}){
  const box=$('orderRequestRemainders'),jobId=selectedJob,generation=++remainderGeneration;
  remainderLoading=false;remainderRows=[];
  if(!box)return;
  const checked=new Map(preserve?[...box.querySelectorAll('[data-remainder-item]:checked')].map(input=>[input.value,input.dataset.qty]):[]);
  box.hidden=!jobId;box.textContent='';
  if(!jobId)return;
  remainderLoading=true;box.textContent='Проверяем остаток по заявке…';
  try{
   const rows=await rpc('service_order_request_remainders',{p_job:jobId});
   if(generation!==remainderGeneration||box!==$('orderRequestRemainders'))return;
   remainderRows=Array.isArray(rows)?rows:[];
   box.hidden=!remainderRows.length;
   box.innerHTML=remainderRows.length?`<fieldset class="request-work-remainders"><legend>Остаток работ по заявке</legend>
    <p class="hint">Выберите работы для нового задания. Норма труда и доступные запчасти переносятся пропорционально остатку.</p>
    ${remainderRows.map(row=>`<label><input type="checkbox" data-remainder-item data-qty="${esc(row.qty)}" value="${esc(row.id)}" ${checked.get(row.id)===String(row.qty)?'checked':''}>
     <span><strong>${esc(row.title)} · осталось ${remainderNumber(row.qty)} из ${remainderNumber(row.planned)} ${esc(row.unit)}</strong>
     <small>Из задания №${esc(row.number)}</small></span></label>`).join('')}</fieldset>`:'';
   box.querySelectorAll('[data-remainder-item]').forEach(input=>input.onchange=mark);
  }catch(error){
   if(generation!==remainderGeneration||box!==$('orderRequestRemainders'))return;
   box.innerHTML='<p class="err">Не удалось проверить остаток: '+esc(error.message)+'</p><button type="button" class="btn sm" data-remainder-retry>Повторить</button>';
   box.querySelector('button').onclick=()=>loadRemainders();
  }finally{if(generation===remainderGeneration)remainderLoading=false;}
 }
 function childHtml(jobId,expanded=false){const rows=orders.filter(o=>belongs(o,jobId));return `<details class="order-children" ${expanded?'open':''}><summary>Задания · ${rows.length}</summary>${rows.map(o=>`<button type="button" class="order-child" data-order-open="${o.id}" data-order-origin="${jobId}"><span class="workspace-record-id">ЗАДАНИЕ №${o.number}</span><strong>${esc(o.title)}</strong><span class="order-child-period">${esc(planningPeriod(o.date_from,o.date_to))}</span><span>${esc(ORDER_STATUS[o.status])} · выездов ${visibleTripCount(o)}${historicalClosedDraft(o)?' · старая заявка закрыта, факт не перенесён':''}</span><span class="workspace-task-footer"><span>${esc((o.engineer_ids||[]).map(name).join(', ')||'Команда не назначена')}</span><b>Открыть →</b></span></button>`).join('')}${manager()?`<button class="btn sm" type="button" data-order-new="${jobId}">+ Создать задание</button>`:''}<button type="button" class="btn sm ghost" data-order-scope="${jobId}">Канбан заданий заявки</button></details>`;}
 function wireChildren(root){root.querySelectorAll('[data-order-open]').forEach(b=>b.onclick=e=>{e.stopPropagation();open(b.dataset.orderOpen,b.dataset.orderOrigin);});root.querySelectorAll('[data-order-new]').forEach(b=>b.onclick=e=>{e.stopPropagation();open(null,b.dataset.orderNew);});root.querySelectorAll('[data-order-scope]').forEach(b=>b.onclick=e=>{e.stopPropagation();scope=b.dataset.orderScope;ctx.showBoard();});root.querySelectorAll('.order-children').forEach(d=>d.addEventListener('dragstart',e=>{e.preventDefault();e.stopPropagation();}));}
 async function attachJobs(root){try{await load();root.querySelectorAll('.kcard[data-kid]').forEach(card=>{card.querySelector('.order-children')?.remove();card.insertAdjacentHTML('beforeend',childHtml(card.dataset.kid));});wireChildren(root);}catch(e){ctx.notify('Не удалось загрузить задания: '+e.message,'err');}}
 const taskButton=(task,origin,label=task.title,action='data-order-open')=>`<button type="button" class="btn ghost related-record-link" ${action}="${esc(task.id)}" data-order-origin="${esc(origin)}">${esc(label)}</button>`;
 function taskTable(tasks,origin,trip,requestLabel){
  const actions=trip?'':(manager()? `<button class="btn amber" type="button" data-order-new="${esc(origin)}">Создать задание</button>`:'')+
    `<button type="button" data-order-scope="${esc(origin)}" hidden>Канбан заданий заявки</button>`;
  return relatedTable({idPrefix:trip?'trip-linked-task':'request-linked-task',title:trip?'Задания выезда':'Задания',searchLabel:'Найти задание',placeholder:'Номер, название или исполнитель',
   columns:['Задание','Исполнители','Сроки','Состояние'],actions,empty:'Заданий пока нет.',
   filter:requestLabel?`<button type="button" class="chip related-review-filter" data-related-clear-request aria-label="Снять фильтр по заявке">${esc(requestLabel)} ×</button>`:'',rows:tasks.map(task=>{
    const work=(task.service_order_items||[]).filter(item=>!isFinanceVoided(item)),crew=(task.engineer_ids||[]).map(name);
    const works=work.filter(item=>item.kind!=='material').length;
    const tripContext=trip?'<small data-related-trip-context="'+esc(task.id)+'">Загружаем присутствие и результат…</small>':'';
    return {id:task.id,label:'задание №'+task.number,search:[task.number,task.title,...crew].join(' '),works,
     cells:[`${taskButton(task,origin)}<small>№${esc(task.number)} · работ ${works}</small>`,
      crew.length?`<span class="related-crew">${crew.map(person=>`<span>${esc(person)}</span>`).join('')}</span>`:esc('Команда не назначена'),`<span class="order-child-period">${esc(planningPeriod(task.date_from,task.date_to))}</span>${task.jobs?.due_date?`<small>SLA ${esc(planningDate(task.jobs.due_date))}</small>`:''}`,
      `<span class="related-status">${esc(ORDER_STATUS[task.status]||task.status)}</span>${historicalClosedDraft(task)?`<small aria-label="${esc(historicalClosedNote)}">${esc(historicalClosedNote)}</small>`:''}${tripContext}`],
     // Mockup v65: a completed task offers its result; an open one, the report.
     actions:task.status==='completed'?`<button type="button" class="btn" data-related-order-view="${esc(task.id)}">Посмотреть результат</button>`:
      reportAllowed(task)?`<button type="button" class="btn" data-related-order-result="${esc(task.id)}">Отчитаться о работах</button>`:'',
     detail:`<div data-related-work-details="${esc(task.id)}">${relatedWorkPreview(work,{catalog:workCatalog,tripScoped:!!trip,open:taskButton(task,origin,'Открыть работы','data-related-order-works')})}</div>`};
   })});
 }
 function renderTaskTable(root,tasks,origin='',trip=null,requestLabel=''){
  root.innerHTML=taskTable(tasks,origin,trip,requestLabel);
  wireRelatedTable(root,`${ctx.userId()}:${trip||origin}`);wireChildren(root);
  const results=new Map();
  const resultFor=id=>{
   if(!results.has(id))results.set(id,rpc('service_order_trip_results',{p_order:id}));
   return results.get(id);
  };
  for(const status of root.querySelectorAll('[data-related-trip-context]')){
   resultFor(status.dataset.relatedTripContext).then(result=>{
    if(!status.isConnected)return;
    const visit=result?.trips?.find(row=>row.id===trip),available=visit?.presence?.available,accepted=visit?.versions?.at(-1)?.result;
    const presence=visit?.presence?.confirmed
     ?available==null?'Посещения подтверждены':'Доступно '+num(available)+' чел·ч'
     :visit?'Данные GPS на проверке':'Присутствие не зафиксировано';
    const fact=accepted?'Принято '+num(accepted.hours)+' чел·ч':visit?.state==='submitted'?'Отчёт на приёмке':'Результат не принят';
    status.textContent=presence+' · '+fact;
    const action=status.closest('tr').querySelector('[data-related-order-result]');
    if(accepted&&action){
     const oid=action.dataset.relatedOrderResult;
     action.textContent='Посмотреть результат';
     action.onclick=()=>open(oid,origin,{pane:'plan-fact',trip});
    }
   }).catch(()=>{if(status.isConnected)status.textContent='Сведения о выезде недоступны';});
  }
  const bindWorks=node=>node.querySelector('[data-related-order-works]').onclick=()=>{
   const id=node.dataset.relatedWorkDetails;
   return open(id,origin,{pane:'scope',trip});
  };
  root.querySelectorAll('[data-related-work-details]').forEach(bindWorks);
  root.querySelectorAll('[data-related-order-result]').forEach(button=>button.onclick=()=>openResult(button.dataset.relatedOrderResult,origin,trip));
  root.querySelectorAll('[data-related-order-view]').forEach(button=>button.onclick=()=>open(button.dataset.relatedOrderView,origin,{pane:'plan-fact',trip}));
  const loadDetails=async control=>{
   const detail=control.closest('tr').nextElementSibling.querySelector('[data-related-work-details]');
   const task=tasks.find(row=>row.id===detail?.dataset.relatedWorkDetails);
   if(!task||detail.dataset.loaded)return;
   detail.dataset.loaded='pending';
   try{
    const result=await resultFor(task.id);
    if(!detail.isConnected)return;
    const accepted=trip?(result?.trips||[]).find(row=>row.id===trip)?.versions?.at(-1)?.result?.items:
     Object.entries(result?.accepted_hours||{}).map(([id,hours])=>({id,hours}));
    const items=(task.service_order_items||[]).filter(item=>!isFinanceVoided(item));
    detail.innerHTML=relatedWorkPreview(items,{catalog:workCatalog,open:taskButton(task,origin,'Открыть работы','data-related-order-works'),accepted:accepted?.length?accepted:undefined,tripScoped:!!trip});
    detail.dataset.loaded='yes';bindWorks(detail);
    root.querySelector('.related-records')?._wireNestedDetails?.(detail);
   }catch{delete detail.dataset.loaded;}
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
    if(trip.status==='finished'&&!visit?.presence?.confirmed&&manager()&&ctx.openJournalTrip)return `<button class="btn" type="button" data-related-gps="${esc(trip.id)}">Сверить данные GPS</button>`;
    const linkedTasks=linked(trip.id),results=visit?.results;
    const accepted=task=>results?.get(task.id)?.versions?.length>0;
    const pending=['done','finished'].includes(trip.status)?linkedTasks.filter(task=>reportAllowed(task)&&!accepted(task)):[];
    const canReport=pending.length>0;
    const canView=linkedTasks.some(accepted);
    if(!canReport&&!canView)return '';
    return `<button class="btn" type="button" data-related-trip-result="${esc(trip.id)}"${canReport&&pending.length===1?` data-related-report-order="${esc(pending[0].id)}"`:''}${canReport?'':' data-related-view-result'}>${canReport?'Отчитаться о работах':'Посмотреть результат'}</button>`;
   }});
  return relatedTable({idPrefix:order?'task-linked-trip':'request-linked-trip',title:'Выезды',searchLabel:'Найти выезд',placeholder:'Номер, техника или инженер',
   columns:['Выезд','Техника / команда','Часы по посещениям','Состояние'],rows,actions,review:true,totalHours:true,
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
   return target?open(target,origin,{pane:'scope',trip}):ctx.recordTripResult?.(trip,origin);
  });
  const plan=root.querySelector('[data-related-plan]');
  if(plan)plan.onclick=()=>ctx.openTrip(null,{plannedOrderIds:tasks.filter(task=>task.work_mode==='onsite'&&!['completed','cancelled','review'].includes(task.status)).map(task=>task.id)});
 }
 let requestPanelGeneration=0;
 async function requestPanel(id){
  const generation=++requestPanelGeneration,box=$('jobOrders'),tripsBox=$('jobLinkedTrips'),costBox=$('jobTaskCosts');
  const stillCurrent=()=>generation===requestPanelGeneration;
  const loading='<p class="hint">Загрузка…</p>';
  box.hidden=!id;
  box.innerHTML=id?loading:'';
  tripsBox.innerHTML=id?loading:'';
  costBox.innerHTML='';
  if(!id)return {tasks:[],remaining:false};
  let tasks;
  try{
   tasks=(await load()).filter(o=>belongs(o,id));
   if(!stillCurrent())return;
   renderTaskTable(box,tasks,id);
  }catch(e){
   if(stillCurrent()){box.textContent='Не удалось загрузить задания: '+e.message;tripsBox.textContent='Не удалось загрузить связанные выезды.';}
   return;
  }
  const plan=manager()?tasks.map(task=>{
   const works=workTotals(task.service_order_items,task.status),materials=materialTotals(task.service_order_items,task.status);
   return {number:task.number,title:task.title,unpriced:works.unpriced,plan:works.planRevenue+materials.planRevenue,fact:works.factRevenue+materials.factRevenue};
  }):[];
  if(plan.length)costBox.innerHTML=`<section class="card"><h3>Приход по заданиям</h3><table class="workflow-related-table"><thead><tr><th scope="col">Задание</th><th scope="col">План</th><th scope="col">Факт</th></tr></thead><tbody>${plan.map(row=>`<tr><td>№${esc(row.number)} · ${esc(row.title)}${row.unpriced?'<small class="hint"> · есть работы без цены</small>':''}</td><td>${num(row.plan)} ₴</td><td>${num(row.fact)} ₴</td></tr>`).join('')}</tbody></table></section>`;
  const canonical=tasks.flatMap(task=>(task.trip_service_orders||[]).map(link=>link.trips));
  const renderTrips=async()=>{
   try{
    const {data,error}=await api().from('trip_jobs').select('trips(id,date_from,date_to,status,vehicle_label,engineer_ids,deleted_at)').eq('job_id',id);
    if(error)throw error;
    if(!stillCurrent())return;
    const distinct=new Map([...canonical,...(data||[]).map(link=>link.trips)].filter(trip=>trip?.id&&!trip.deleted_at).map(trip=>[trip.id,trip]));
    const trips=[...distinct.values()].sort((a,b)=>(b.date_from||'').localeCompare(a.date_from||''));
    const visitRows=trips.length?await Promise.allSettled(tasks.filter(task=>task.trip_service_orders?.length)
     .map(async task=>({orderId:task.id,visits:(await rpc('service_order_trip_results',{p_order:task.id}))?.trips||[]}))):[];
    if(!stillCurrent())return;
    const visits=new Map();
    for(const result of visitRows)if(result.status==='fulfilled')for(const visit of result.value.visits){
     const entry=visits.get(visit.id)||{label:visit.label,results:new Map()};
     entry.results.set(result.value.orderId,visit);
     if(visit.presence?.confirmed)entry.presence={confirmed:true,base:visit.presence.base};
     visits.set(visit.id,entry);
    }
    tripsBox.innerHTML=travelTable(trips,tasks,{origin:id,visits});
    wireTravel(tripsBox,tasks,{origin:id});
    return trips.some(trip=>trip.status==='finished'&&!visits.get(trip.id)?.presence?.confirmed);
   }catch(e){if(stillCurrent())tripsBox.textContent='Не удалось загрузить выезды: '+e.message;}
  };
  const renderCosts=async()=>{
   if(!ctx.tripCostSummary||!tasks.length)return;
   try{
    const rows=(await Promise.all(tasks.map(o=>ctx.tripCostSummary(o.id)))).flat();
    if(!stillCurrent()||!rows.length)return;
    const totals=rows.reduce((a,x)=>({km:a.km+Number(x.distance_km||0),distance:a.distance+Number(x.distance_cost||0),hours:a.hours+Number(x.labor_hours||0),labor:a.labor+Number(x.labor_cost||0)}),{km:0,distance:0,hours:0,labor:0});
    costBox.insertAdjacentHTML('beforeend',`<div class="order-trip-cost-summary"><b>Выездные затраты заданий · ${num(totals.distance+totals.labor)} ₴</b><span>${num(totals.km)} км · ${num(totals.distance)} ₴</span><span>${num(totals.hours)} чел.-ч · ${num(totals.labor)} ₴</span></div>`);
   }catch(e){if(stillCurrent())costBox.insertAdjacentHTML('beforeend','<p class="hint">Сводка выездных затрат временно недоступна: '+esc(e.message)+'</p>');}
  };
  const pendingGPS=renderTrips();
  void renderCosts();
  let remaining=false;
  if(manager()&&tasks.some(task=>task.closed_with_remainder_at)){
   try{remaining=(await rpc('service_order_request_remainders',{p_job:id}))?.length>0;}
   catch(error){if(stillCurrent())box.insertAdjacentHTML('beforeend','<p class="hint">Остаток временно недоступен. Повторите проверку при создании задания.</p>');}
  }
  return {tasks,remaining,pendingGPS};
 }
 function progress(o){const list=o.service_order_items||[];const imported=list.filter(i=>i.legacy_job_work_id||i.legacy_job_part_id).length;const base=list.length?orderProgress(list):'Состав работ не уточнён';return imported?`${base} · ${imported} исторических строк${list.some(i=>Number(i.done_qty||0)>0)?'':', факт не переносился'}`:base;}
 function card(o){const rows=(o.service_order_items||[]).filter(i=>!isFinanceVoided(i)),planned=rows.length,done=rows.filter(i=>Number(i.done_qty||0)>=Number(i.planned_qty||0)).length,blocker=o.status==='draft'?orderTransitionBlocker(o,'assigned'):'';
 return `<article class="kcard" data-kid="${o.id}"><div class="workspace-record-id">ЗАДАНИЕ №${o.number} · ${esc(ORDER_STATUS[o.status])}</div><button class="order-card-title" data-order-open="${o.id}" ${scope?`data-order-origin="${scope}"`:''}>${esc(o.title)}</button><div class="hint">Заявка: ${esc(o.jobs?.clients?.name||jobName(o.job_id))} · ${esc(modes[o.work_mode])}</div><div class="hint">${esc(humanDate(o.date_from)||'Дата не задана')}${o.date_to?' — '+esc(humanDate(o.date_to)):''}</div><div class="workspace-card-progress">${esc(progress(o))}${planned?`<meter min="0" max="${planned}" value="${done}" aria-label="Завершённые позиции задания"></meter>`:''}</div><div class="hint">${esc((o.engineer_ids||[]).map(name).join(', ')||'Команда не назначена')} · выездов ${visibleTripCount(o)}</div>${blocker?`<p class="workspace-card-warning">${esc(blocker)}</p>`:''}${historicalClosedDraft(o)?`<p class="order-history-note" role="note">${historicalClosedNote}</p>`:''}<footer class="workspace-card-footer"><button class="btn sm" data-order-open="${o.id}" ${scope?`data-order-origin="${scope}"`:''}>Открыть задание →</button><details class="workspace-card-details"><summary aria-label="Действия с заданием">⋯</summary><label class="order-status-label">Изменить стадию<select data-order-status="${o.id}" aria-label="Статус задания №${o.number}"><option value="${o.status}">${esc(ORDER_STATUS[o.status])}</option>${nextOrderStates(o.status,manager(o)).map(s=>`<option value="${s}" ${orderTransitionBlocker(o,s)?'disabled':''}>${esc(ORDER_STATUS[s])}</option>`).join('')}</select></label></details></footer></article>`;}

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
 async function transition(o,status,onBoard=false){if(status===o.status)return;if(!nextOrderStates(o.status,manager(o)).includes(status)){ctx.notify('Этот переход недоступен. Используй следующий этап задания.','warn');if(onBoard)await board();return;}
 const blocker=orderTransitionBlocker(o,status);if(blocker){ctx.notify(blocker,'warn');if(onBoard)await board();return;}
 if(!onBoard&&(dirty||reportDirty)){ctx.notify('Сначала сохрани изменения задания.','warn');return;}
 let reason='';const intervention=o.owner_id===ctx.userId()&&o.curator_id!==ctx.userId();if(['paused','cancelled'].includes(status)||intervention){reason=await ctx.reason(intervention?'Причина вмешательства владельца':'Причина '+(status==='paused'?'приостановки':'отмены'));if(reason===null){if(onBoard)await board();return;}if(intervention&&reason.trim().length<5){ctx.notify('Укажи причину вмешательства не короче пяти символов.','warn');if(onBoard)await board();return;}}
 try{await rpc('service_order_transition',{p_id:o.id,p_expected:o.revision,p_status:status,p_reason:reason});ctx.notify('Задание: '+ORDER_STATUS[status]);ctx.onAfterTransition?.(o,status);if(onBoard)await board();else await open(o.id,scope);}catch(e){fail(e);if(onBoard)await board();}}
 async function open(id,origin=null,{pane:requestedPane,trip:requestedTrip,returning=false}={}){if(ctx.beforeOpen&&!await ctx.beforeOpen())return false;if(loadedUser!==ctx.userId()){dirty=false;reportDirty=false;backCard=null;}if((dirty||reportDirty)&&!await leave())return false;scope=origin||null;await ctx.ensureRefs();
 const source=ctx.cardOrigin?.();
 if(!returning&&source?.name!=='order')backCard=(source?.id&&['job','trip'].includes(source.name))||source?.name==='schedule'||(source?.name==='planner'&&source?.sub==='tracking')||source?.name==='gpsRecord'?source:null;
 try{const jr=await api().from('jobs').select('id,notes,at_depot,due_date,clients(name)').is('deleted_at',null).order('created_at',{ascending:false});if(jr.error)throw jr.error;allJobs=jr.data||[];try{await loadStock();}catch(e){stockError=e.message;}try{await loadWorkCatalog();}catch(e){ctx.notify('Справочник работ временно недоступен: '+e.message,'warn');}
 if(id){const {data,error}=await api().from('service_orders').select('*,jobs!service_orders_job_id_fkey(status,due_date,clients(name),equipment(model)),service_order_items(*),trip_service_orders(trip_id,trips(id,date_from,date_to,status,vehicle_label,engineer_ids,deleted_at))').eq('id',id).single();if(error)throw error;current=data;}else current={id:null,status:'draft',title:'',job_id:scope||null,work_mode:allJobs.find(j=>j.id===scope)?.at_depot?'depot':'onsite',engineer_ids:[],service_order_items:[],trip_service_orders:[]};
 visitResults=null;visitError='';visitPanel=null;sessionsSupported=false;
 if(id){
  // Trips report only for on-site tasks; work without a trip (a session) can report for any task.
  try{const result=await rpc('service_order_trip_results',{p_order:id});sessionsSupported=!!result?.sessions_supported;
   const sessions=(result?.trips||[]).some(trip=>trip.standalone);
   if(current.work_mode==='onsite'&&(result?.has_links||result?.has_receipts)||sessions)visitResults=result;}
  catch(error){if(!['PGRST202','42883'].includes(error.code))visitError=error.message||'Не удалось загрузить результаты выездов';}
 }
 if(id&&manager(current)&&!ctx.canWrite()){
  const finance=await rpc('entity_finance_config',{p_kind:'order',p_id:id});
  tariffProfiles=finance?.tariff_profiles||[];
 }
 resultDialog?.close();resultDialog=null;loadedUser=ctx.userId();items=(current.service_order_items||[]).map(i=>({...i}));selectedJob=current.job_id||(!id?scope:null);dirty=false;reportDirty=false;resultAttempt=null;remainderAttempt=null;remainderRows=[];remainderLoading=false;remainderGeneration++;render(requestedPane,requestedTrip);ctx.showOrder();if(!id)await loadRemainders();return true;
 }catch(e){fail(e);return false;}}
 function field(label,html){return `<label>${label}${html}</label>`;}
 function render(requestedPane,requestedTrip){document.querySelectorAll('dialog.entity-panel-dialog').forEach(d=>{if(d.querySelector('#orderResponsibility,#orderDeadlinePanel,#orderExecution,#orderTripPicker,#orderReviewPanel'))d.close();});if(entityTabs){tabValue=entityTabs.value;entityTabs.destroy();entityTabs=null;}const o=current,base=!!o.seed_request_id&&o.seed_request_id===o.job_id,edit=manager(o)&&['draft','assigned'].includes(o.status),historicalResult=manager(o)&&historicalClosedDraft(o),report=reportAllowed(o),primary=nextOrderStates(o.status,manager(o)).find(s=>s===({draft:'assigned',assigned:'in_progress',paused:'in_progress',review:'completed'}[o.status]));
 $('orderEditor').innerHTML=`<div class="crumbs"><button class="crumb" id="orderBack">${backCard?.name==='trip'?'Назад к выезду':backCard?.name==='job'?'Назад к заявке':backCard?.name==='schedule'?'Назад к планировщику':backCard?.sub==='tracking'||backCard?.name==='gpsRecord'?'Назад к журналу GPS':scope?'Заявка → задания':'Диспетчер → задания'}</button>${o.job_id?`<button class="crumb" id="orderRequest">Исходная заявка</button>`:''}<span>› ${o.id?'Задание №'+o.number:'Новое задание'}</span></div>
 <div class="trip-head"><div><h2>${o.id?'Задание №'+o.number:'Новое сервисное задание'}${o.title?' · '+esc(o.title):''}</h2><div class="hint">${esc(jobName(o.job_id))}${o.jobs?.equipment?.model?' · '+esc(o.jobs.equipment.model):''}</div><div class="entity-head-meta"><span class="design-status" data-state="${o.status}">${ORDER_STATUS[o.status]}</span><span>${esc(modes[o.work_mode])}</span>${o.id?`<span>${esc(humanDate(o.date_from)||'Без периода')}${o.date_to?' — '+esc(humanDate(o.date_to)):''}</span>${o.owner_id&&o.owner_id!==o.curator_id?`<span>Владелец: ${esc(name(o.owner_id))}</span>`:''}`:''}</div></div><div class="acts entity-header-actions">${o.id?`${report&&(!primary||o.status==='in_progress'||historicalResult)?'<button class="btn amber" id="orderRecordResult">Отчитаться о работах</button>':primary?`<button class="btn amber" data-order-next="${primary}" title="${esc(orderTransitionBlocker(o,primary))}">${orderActionLabel(o.status,primary)}</button>`:''}<button id="orderMore" type="button" class="btn" aria-label="Другие действия">⋯</button>`:''}</div></div>
 ${o.id?`<p class="hint" role="status">${[...new Set(nextOrderStates(o.status,manager(o)).map(s=>orderTransitionBlocker(o,s)).filter(Boolean))].map(esc).join(' ')}</p>`:''}
 <div class="entity-toolbar order-toolbar"><nav class="entity-tabs" role="tablist" aria-label="Разделы задания">${(o.id?[['overview','Обзор'],['scope','Работы'],['travel','Выезды'],['plan-fact','План/факт']]:[['scope','Работы']]).map(([key,label])=>`<button type="button" id="orderTab-${key}" role="tab" aria-label="${key==='travel'?'Выезды':label}" data-entity-tab="${key}" aria-controls="orderPane-${key}">${label}</button>`).join('')}</nav><div class="order-savebar"><span id="orderSaveState" role="status">Сохранено</span>${edit?'<button class="btn'+(o.id?'':' amber')+'" id="orderSave">'+(o.id?'Сохранить задание':'Создать задание')+'</button>':''}</div><p class="err" id="orderError" role="alert"></p></div>
 ${historicalClosedDraft(o)?`<p class="wb-note" role="note">${historicalClosedNote}${historicalResult?' Если факт известен, внеси его по строкам ниже и укажи основание.':''}</p>`:''}
 ${o.legacy_trip_id?'<p class="wb-note">Задание создано из существующего выезда. Состав работ и результат не восстановлены автоматически; их нужно уточнить.</p>':''}
 ${o.id?`<section class="order-brief" id="orderBrief" aria-label="Брифинг инженера"><div class="order-brief-head"><h3>Описание задания</h3><span class="hint">${esc(modes[o.work_mode])} · выездов ${visibleTripCount(o)}</span></div><p>${esc(o.instructions||'Инструкции не указаны.')}</p><div class="order-team-meta"><span>Команда: ${esc((o.engineer_ids||[]).map(name).join(', ')||'не назначена')}</span><span>Ответственный: ${esc(o.lead_engineer?name(o.lead_engineer):'не назначен')}</span><span>Куратор: ${esc(o.curator_id?name(o.curator_id):'не назначен')}</span></div></section><section id="orderApprovalBanner" class="entity-pending" hidden></section>`:''}

 <div class="order-grid"><section class="card" id="orderOrganization"><h3>Организация работы</h3><fieldset ${edit?'':'disabled'}>
 ${field('Название','<input type="text" id="orderTitle" maxlength="200" value="'+esc(o.title)+'">')}
 <div class="row">${field('Дата с','<input type="date" id="orderFrom" value="'+esc(o.date_from||'')+'">')}${field('Дата по','<input type="date" id="orderTo" value="'+esc(o.date_to||'')+'">')}</div>
 ${field('Место выполнения','<select id="orderMode">'+Object.entries(modes).map(([k,v])=>`<option value="${k}" ${o.work_mode===k?'selected':''}>${v}</option>`).join('')+'</select>')}
 ${field('Команда задания '+infoHint('Команда выполняет это задание. Инженеры заявки и команда выезда назначаются отдельно.', 'О поле «Команда задания»'),'<select multiple id="orderCrew" aria-label="Команда задания">'+ctx.profiles().filter(p=>p.role==='engineer'&&(p.active!==false||o.engineer_ids.includes(p.id))).map(p=>`<option value="${p.id}" ${o.engineer_ids.includes(p.id)?'selected':''}>${esc(p.full_name)}</option>`).join('')+'</select>')}
 ${field('Ответственный инженер '+infoHint('Ответственный инженер ведёт выполнение; куратор принимает результат и решения по заданию.', 'О поле «Ответственный инженер»'),'<select id="orderLead"><option value="">Выбрать</option>'+o.engineer_ids.map(id=>`<option value="${id}" ${o.lead_engineer===id?'selected':''}>${esc(name(id))}</option>`).join('')+'</select>')}
 ${field('Инструкции','<textarea id="orderInstructions">'+esc(o.instructions||'')+'</textarea>')}</fieldset></section>
 <section class="card" id="orderComposition"><h3>Заявка и состав задания ${infoHint('Работы и материалы этого задания. Клиент, техника и место остаются в заявке.', 'О разделе «Заявка и состав задания»')}</h3><div id="orderJobs"></div>${edit&&!o.id?'<label>Заявка<select id="orderJobPick" aria-label="Заявка задания"><option value="">Выбрать заявку</option>'+allJobs.map(j=>`<option value="${j.id}" ${j.id===selectedJob?'selected':''}>${esc(j.clients?.name||'Заявка')} · ${esc(j.notes||'').slice(0,90)}</option>`).join('')+'</select></label>':''}${edit&&!o.id?'<div id="orderRequestRemainders" hidden></div>':''}<div id="orderItems" class="order-items"></div><div id="orderMaterialTotals" class="order-material-totals"></div>${edit&&!base?'<div class="order-line-adds"><button class="btn sm" id="orderItemAdd" '+(selectedJob?'':'disabled')+'>+ Работа</button><button class="btn sm ghost" id="orderMaterialAdd" '+(selectedJob&&stockLoaded?'':'disabled')+'>+ Материал</button></div>':''}${stockError?'<p class="hint" role="status">Справочник материалов временно недоступен: '+esc(stockError)+'</p>':''}</section></div>
 ${o.id?`<section class="card" id="orderResponsibility"></section><section class="card" id="orderDeadlinePanel"><h3>Предложения по сроку</h3><p class="hint">Текущий срок: ${esc(humanDate(o.date_to)||'не указан')} · куратор: ${esc(o.curator_id?name(o.curator_id):'не назначен')}</p>
 ${!manager(o)&&o.engineer_ids?.includes(ctx.userId())&&['assigned','in_progress','paused','review'].includes(o.status)?'<div class="row"><label>Предложить новый срок<input id="orderDeadlineDate" type="date" value="'+esc(o.date_to||'')+'"></label><label>Причина<input id="orderDeadlineReason" type="text" maxlength="1000" placeholder="Почему нужен новый срок"></label><button class="btn sm" id="orderDeadlineSend">Отправить куратору</button></div>':''}
 <p id="orderDeadlineError" class="err" role="alert"></p><div id="orderDeadlineRequests" class="order-items"><p class="hint">Загружаю предложения…</p></div></section>`:''}
 ${o.id?`<section id="orderExecution"><p class="hint">Внеси суммарный результат. Присутствие на объекте учитывается в выезде отдельно.</p>${field('Дата выполнения','<input id="orderResultDate" type="date" required value="'+actualDate()+'">')}<div id="orderResults" class="order-items"></div>${field('Итог и замечания','<textarea id="orderResultNote" maxlength="4000" '+(report?'':'disabled')+'>'+esc(o.result_note||'')+'</textarea>')}${historicalResult?field('Основание исторического факта (обязательно)','<textarea id="orderResultBasis" maxlength="1000" placeholder="По акту, журналу работ или другому подтверждению"></textarea>'):''}<p class="err" id="orderResultError" role="alert"></p>${report?'<div class="entity-dialog-foot"><span id="orderResultDraftState" class="hint" role="status"></span><button type="button" class="btn ghost" id="orderResultLater">Продолжить позже</button><button type="button" class="btn amber" id="orderResultSave">Сохранить результат</button><button type="button" class="btn" id="orderResultSubmitReview">Передать на проверку</button></div>':''}${manager(o)&&['in_progress','paused','review'].includes(o.status)?'<button class="btn sm" id="orderCarry" hidden>Закрыть с остатком</button>':''}</section>
 <section id="orderTravel"><div id="orderTrips">${travelTable((o.trip_service_orders||[]).map(link=>link.trips).filter(trip=>trip&&!trip.deleted_at),[o],
 {origin:scope||'',order:o,visits:new Map((visitResults?.trips||[]).map(visit=>[visit.id,{...visit,results:new Map([[o.id,visit]])}]))})}</div>${manager(o)&&o.work_mode==='onsite'&&!['completed','cancelled','review'].includes(o.status)?'<div class="order-line-adds"><button class="btn amber" id="orderTripAdd">Запланировать выезд</button><button class="btn" id="orderTripExisting" hidden>Добавить в существующий выезд</button></div><div id="orderTripPicker" hidden></div>':''}</section>
 <section class="entity-activity" id="orderHistory"><div id="orderActivity"></div></section>`:''}`;
 const editor=$('orderEditor'),grid=$('orderOrganization').parentElement;
 const panes=o.id?{overview:[$('orderApprovalBanner'),$('orderBrief'),$('orderHistory')],scope:[grid],travel:[$('orderTravel')],'plan-fact':[]}:{scope:[grid]};
 for(const [key,nodes] of Object.entries(panes)){const panel=document.createElement('div');panel.id='orderPane-'+key;panel.dataset.entityPanel=key;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby','orderTab-'+key);nodes.filter(Boolean).forEach(node=>panel.append(node));editor.append(panel);}
 if(o.id){const auxiliary=document.createElement('div');auxiliary.id='orderAuxiliary';auxiliary.className='order-auxiliary';auxiliary.hidden=true;[$('orderExecution'),$('orderDeadlinePanel'),$('orderResponsibility')].forEach(node=>auxiliary.append(node));editor.append(auxiliary);}
 const identity=o.id||'new';
 const wanted=({works:'scope',trips:'travel',history:'overview'})[requestedPane]||requestedPane||(identity===tabEntity?tabValue:o.id?'overview':'scope'),initial=wanted;
 let finance=null;
 if(o.id){
  const host=document.createElement('section'),pane=$('orderPane-plan-fact'),user=loadedUser;
  host.className='scoped-finance';pane.prepend(host);
  const fallbackModel=()=>{
   const active=items.filter(item=>!isFinanceVoided(item)&&item.kind!=='material');
   const visits=visitResults?.trips||[],pendingTrips=visits.filter(t=>t.state==='submitted').length;
   const lines=active.map(item=>{
    const catalogRow=item.work_catalog_id?workCatalog.find(w=>w.id===item.work_catalog_id):null;
    const planHours=item.planned_labor_hours!=null?Number(item.planned_labor_hours):catalogRow?.norm_hours!=null?Number(catalogRow.norm_hours)*Number(item.planned_qty||0):null;
    const sources=visits.map(v=>{const latest=v.versions?.at(-1)?.result?.items?.find(r=>r.id===item.id);return latest&&Number(latest.hours)>0?{id:v.id,label:v.label,date:v.date_from,hours:Number(latest.hours),qty:Number(latest.qty||0)}:null;}).filter(Boolean);
    const factHours=visitResults?.accepted_hours?.[item.id]!=null?Number(visitResults.accepted_hours[item.id]):sources.length?sources.reduce((s,x)=>s+x.hours,0):null;
    return {id:item.id,order_id:o.id,number:o.number,kind:'work',title:item.title,unit:item.unit||'ч',plan_qty:Number(item.planned_qty||0),fact_qty:Number(item.done_qty||0),snapshot_qty:Number(item.planned_qty||0),plan_hours:planHours,fact_hours:factHours,pending_count:pendingTrips,sources,editable:false};
   });
   const trips=(o.trip_service_orders||[]).map(x=>x.trips).filter(t=>t&&!t.deleted_at).map(t=>{
    const visit=visits.find(v=>v.id===t.id);
    return {id:t.id,date_from:t.date_from,date_to:t.date_to,vehicle_label:t.vehicle_label,status:t.status,label:visit?.label,plan_km:null,legacy_fact_km:t.fact_km??null,plan_legs:[],road:null,presence:visit?.presence||null,editable:false,plan_editable:false};
   });
   return {scope:'order',id:o.id,currency:'грн',editable:false,hide_economy:true,corrections:{},pricing:{},lines,trips};
  };
  finance=mountEntityFinance(host,{db:api,scope:'order',id:o.id,hideEconomy:!manager(o),fallbackModel,
   current:()=>current===o&&host.isConnected&&user===ctx.userId(),
   onTrip:async row=>{if(await leave())ctx.openTrip(row.id,{pane:'economy'});},
   onGPS:async trip=>{if(await leave())ctx.openJournalTrip?.(trip,{pane:'settlement'});},
   onReport:trip=>open(o.id,scope,{pane:'scope',trip})});
 }
 tabEntity=identity;entityTabs=createEntityTabs(editor,{initial,scrollOnChange:false,onChange:value=>{tabValue=value;if(value==='plan-fact')void finance?.load();ctx.onOrderViewChange?.();}});tabValue=entityTabs.value;
 if(tabValue==='plan-fact')void finance?.load();
 if(!edit)$('orderOrganization').hidden=true;
 renderJobsAndItems(edit,report);$('orderBack').onclick=async()=>{if(!await leave())return;return backCard?ctx.returnToCard(backCard):ctx.showBoard();};if($('orderRequest'))$('orderRequest').onclick=async()=>{if(await leave())ctx.openJob(o.job_id);};
 $('orderEditor').querySelectorAll('input,textarea,select').forEach(el=>{if(!el.closest('#orderDeadlinePanel,#orderResponsibility,#orderExecution'))el.addEventListener('input',mark);});$('orderEditor').querySelectorAll('select').forEach(el=>{if(!el.closest('#orderDeadlinePanel,#orderResponsibility,#orderExecution'))el.addEventListener('change',mark);});
 $('orderCrew').onchange=()=>{const crew=[...$('orderCrew').options].filter(o=>o.selected).map(o=>o.value),prev=$('orderLead').value;$('orderLead').innerHTML='<option value="">Выбрать</option>'+crew.map(id=>`<option value="${id}" ${id===prev?'selected':''}>${esc(name(id))}</option>`).join('');mark();};
 if($('orderSave'))$('orderSave').onclick=save;if($('orderResultSave'))$('orderResultSave').onclick=saveResult;if($('orderRecordResult'))$('orderRecordResult').onclick=()=>openResult(o.id);
 if($('orderJobPick'))$('orderJobPick').onchange=()=>{selectedJob=$('orderJobPick').value||null;items=items.map(i=>({...i,job_id:selectedJob}));if($('orderItemAdd'))$('orderItemAdd').disabled=!selectedJob;mark();renderJobsAndItems(edit,report);void loadRemainders();};
 if($('orderItemAdd'))$('orderItemAdd').onclick=()=>{readPlanItems();if(!selectedJob){ctx.notify('Сначала выбери заявку','warn');return;}items.push({job_id:selectedJob,kind:'work',title:'',unit:'ч',planned_qty:1,done_qty:0,transferred_qty:0,billable:true,billable_reason:'',tariff_profile:null,work_catalog_id:null});mark();renderJobsAndItems(edit,report);};
 if($('orderMaterialAdd'))$('orderMaterialAdd').onclick=()=>{readPlanItems();if(!selectedJob){ctx.notify('Сначала выбери заявку','warn');return;}if(!stockLoaded){ctx.notify(stockError||'Справочник материалов пока недоступен','warn');return;}items.push({job_id:selectedJob,kind:'material',stock_catalog_id:null,title:'',unit:'шт',planned_qty:1,done_qty:0,transferred_qty:0});mark();renderJobsAndItems(edit,report);};
 $('orderEditor').querySelectorAll('[data-order-next]').forEach(b=>b.onclick=()=>transition(o,b.dataset.orderNext));
 if(o.id)wireTravel($('orderTrips'),[o],{origin:scope||'',order:o});
 if($('orderCarry'))$('orderCarry').onclick=()=>perform(async()=>{if(dirty||reportDirty)throw Error('Сначала сохрани результат');if(!canCloseWithRemainder(o))throw Error('Проверьте выполненные работы и связанные выезды');const reason=await ctx.reason('Причина закрытия задания с остатком');if(reason===null)return;await rpc('service_order_close_with_remainder',{p_order:o.id,p_expected:o.revision,p_reason:reason});if(await open(o.id,scope,{pane:'overview'}))ctx.notify('Задание закрыто. Остаток доступен в заявке.');});
 if($('orderTripExisting'))$('orderTripExisting').onclick=()=>chooseExistingTrip(o);
 if($('orderTripAdd'))$('orderTripAdd').onclick=()=>perform(async()=>{if(dirty||reportDirty)throw Error('Сначала сохрани задание');await ctx.openTrip(null,{plannedOrderIds:[o.id],seedOrder:o});});
 if(o.id){mountEntityActivity({root:$('orderActivity'),db:api(),entity:'order',id:o.id,userId:ctx.userId,people:ctx.profiles,canPin:()=>manager(o),onOpenResult:entry=>{if(entry?.snapshot?.trip_id&&visitResults){showVisitResult(entry.snapshot.trip_id);return;}if(o.status==='review'&&manager(o))openReview(o);else{entityTabs.select('scope');$('orderTripResults')?.scrollIntoView?.({block:'start'});}}});mountEntityResponsibility({root:$('orderResponsibility'),showHistory:false,db:api(),kind:'order',id:o.id,record:o,people:ctx.profiles,userId:ctx.userId,role:ctx.role,beforeAssign:()=>settleDraft('Перед передачей ответственности'),onChange:async data=>{if(ctx.canWrite()||[data.owner_id,data.curator_id].includes(ctx.userId())){if(!await open(o.id,scope)){ctx.notify('Ответственность передана. Откройте задание заново для загрузки актуальной версии.','warn');ctx.showBoard();}}else ctx.showBoard();},onError:e=>{if($('orderError'))$('orderError').textContent=e.message;fail(e);}});deadlineRequests(o.id);
  if($('orderDeadlineSend'))$('orderDeadlineSend').onclick=()=>perform(async()=>{if(dirty||reportDirty)throw Error('Сначала сохрани изменения задания');const date=$('orderDeadlineDate').value,reason=$('orderDeadlineReason').value.trim();if(!date||reason.length<5)throw Error('Укажи новый срок и причину не короче пяти символов');await rpc('service_order_deadline_propose',{p_order:o.id,p_date_to:date,p_reason:reason});await deadlineRequests(o.id);$('orderDeadlineReason').value='';ctx.notify('Предложение отправлено куратору');});
  const hasPendingVisitReview=()=>!!visitResults?.trips?.some(trip=>trip.linked&&trip.status!=='cancelled'&&trip.state==='submitted');
  mountEntityActions({trigger:$('orderMore'),items:()=>[
   ...nextOrderStates(o.status,manager(o)).filter(s=>(s!==primary||o.status==='in_progress')&&!$('orderEditor').querySelector('[data-order-next="'+s+'"]')).map(s=>({label:orderActionLabel(o.status,s),onSelect:()=>transition(o,s),disabled:dirty||reportDirty||!!orderTransitionBlocker(o,s)||(s==='completed'&&hasPendingVisitReview()),danger:s==='cancelled'})),
   ...(report?[{label:'Отчитаться о работах',onSelect:()=>openResult(o.id),disabled:dirty}]:[]),
   {label:manager(o)?'Изменить срок':'Предложить срок',hidden:!['draft','assigned','in_progress','paused','review'].includes(o.status),onSelect:trigger=>manager(o)?openOrganization('dates',trigger):openEntityPanel({title:'Предложить срок',panel:$('orderDeadlinePanel'),trigger,confirmDiscard:()=>ctx.confirmLeave()})},
   {label:edit?'Плановые данные и состав работ':'Плановые данные задания',hidden:!o.id||!!visitPanel||!$('orderEditor').querySelector('.workspace-composition-editor'),onSelect:trigger=>{const d=$('orderEditor').querySelector('.workspace-composition-editor')||document.querySelector('dialog .workspace-composition-editor');if(!d)return;d.open=true;const dlg=openEntityPanel({title:edit?'Плановые данные и состав работ':'Плановые данные задания',panel:d,trigger,confirmDiscard:async()=>true});dlg?.addEventListener('close',()=>{d.open=false;},{once:true});}},
   {label:'Предложения по сроку',onSelect:trigger=>openEntityPanel({title:'Предложения по сроку',panel:$('orderDeadlinePanel'),trigger,confirmDiscard:()=>ctx.confirmLeave()})},
   {label:'Ответственность',onSelect:trigger=>openEntityPanel({title:'Ответственность',panel:$('orderResponsibility'),trigger,confirmDiscard:()=>ctx.confirmLeave()})},
   ...($('orderTripExisting')?[{label:'Добавить в существующий выезд',onSelect:trigger=>chooseExistingTrip(o,trigger),disabled:dirty||reportDirty}]:[]),
   ...($('orderCarry')?[{label:'Закрыть с остатком',onSelect:()=>$('orderCarry').onclick(),disabled:dirty||reportDirty||!canCloseWithRemainder(o)||hasPendingVisitReview()}]:[]),
   ...(manager(o)&&selectedJob?[{label:'Дополнительное задание',onSelect:()=>open(null,selectedJob),disabled:dirty||reportDirty}]:[]),
   ...(selectedJob?[{label:'Открыть заявку',onSelect:async()=>{if(await leave())ctx.openJob(selectedJob);}}]:[])
  ]});restoreResultDraft();
 }updateSaveState();frameOrderWorkspace({record:o,editable:edit,people:ctx.profiles()});renderPlanning(o);
 const paymentHost=o.id?document.createElement('section'):null;
 const paymentUser=loadedUser;
 let paymentModel=null;
 const paymentCurrent=()=>current===o&&ctx.userId()===paymentUser&&paymentHost?.isConnected;
 const savePayment=async(view,terms)=>{
  if(!paymentCurrent())throw Error('Откройте актуальное задание');
  await savePaymentModel(api(),view,terms);
 };
 const paintPayment=()=>mountPaymentCard({root:paymentHost,model:paymentModel,save:savePayment,
  onOpen:row=>showWork(row.work),onChange:()=>{if(paymentCurrent()){visitPanel?.setPaymentModel(paymentModel);if(tabValue==='plan-fact')void finance?.load();}}});
 if(paymentHost){
  paymentHost.className='card entity-payment-terms';paymentHost.hidden=true;$('orderOverviewState').after(paymentHost);
  void readPaymentModel(api(),'order',o.id).then(model=>{
   if(!paymentCurrent()||!model)return;
   paymentModel=model;paintPayment();visitPanel?.setPaymentModel(model);
  }).catch(error=>{
   if(!paymentCurrent())return;
   paymentHost.hidden=false;paymentHost.innerHTML=`<p class="err" role="alert">${esc(error.message||'Условия оплаты недоступны')}</p>`;
  });
 }
 // Every saved task shows its works table (mockup v65): with trips it reports per trip, without them for the task.
 if(o.id){
  const panel=document.createElement('section');panel.id='orderTripResults';panel.className=visitError?'card order-trip-results':'order-trip-results';
  $('orderPane-scope').prepend(panel);
  if(!visitError){
   let manualResult=editor.querySelector('.workflow-work-result');
   if(visitResults){
    manualResult?.remove();
    if(!edit)$('orderComposition').hidden=true;
   }else if(!manualResult&&(report||o.status==='review'&&manager(o))){
    // A task without trips reports and is reviewed from the header of its works table (mockup v65).
    manualResult=document.createElement('button');
    manualResult.type='button';manualResult.className='btn amber workflow-work-result';
    if(o.status==='review'&&manager(o)){manualResult.dataset.openResultReview='';manualResult.textContent='Проверить результат';manualResult.onclick=()=>openReview(o);}
    else manualResult.textContent='Отчитаться о работах без выезда';
   }
   // The button outlives renders: bind it to the current task and its result model every time.
   if(manualResult&&!manualResult.hasAttribute('data-open-result-review'))manualResult.onclick=()=>sessionsSupported?openStandalone(o,manualResult):openResult(o.id);
   const user=loadedUser;
   visitPanel=mountOrderTripResults({root:panel,order:o,items:items.filter(item=>!isFinanceVoided(item)),catalog:workCatalog,
    data:visitResults,manualResult,user,manager:manager(o),mayReport:['in_progress','paused','review'].includes(o.status)&&(manager(o)||o.engineer_ids?.includes(user)),requestedTrip,onSelectTrip:()=>ctx.onOrderViewChange?.(),
    savePayment,onPaymentChange:paintPayment,
    onTrips:()=>entityTabs?.select('travel'),
    onEditTerms:trigger=>{if(paymentModel)editPaymentTerms({doc:document,model:paymentModel,save:savePayment,trigger,onSaved:()=>{if(!paymentCurrent())return;paintPayment();visitPanel?.setPaymentModel(paymentModel);if(tabValue==='plan-fact')void finance?.load();}});},
    onAddWork:manager(o)&&['draft','assigned','paused','in_progress','review'].includes(o.status)?trigger=>addWork(o,trigger):null,
    onStandalone:sessionsSupported?trigger=>openStandalone(o,trigger):null,
    onDeleteSession:sessionsSupported?(session,trigger)=>deleteSession(o,session,trigger):null,
    preparePhoto:ctx.preparePhoto,
    uploadPhoto:async(path,blob)=>{
     if(current!==o||ctx.userId()!==user||!panel.isConnected)throw Error('Откройте актуальный отчёт');
     const {error}=await api().storage.from('order-result-photos').upload(path,blob,{contentType:'image/jpeg',upsert:false});
     if(error&&String(error.statusCode)!=='409'&&error.error!=='Duplicate')throw error;
    },
    downloadPhoto:async path=>{
     if(current!==o||ctx.userId()!==user||!panel.isConnected)throw Error('Откройте актуальный отчёт');
     const {data,error}=await api().storage.from('order-result-photos').download(path);
     if(error)throw error;
     return data;
    },
    onWrite:payload=>{
     if(current?.id!==o.id||ctx.userId()!==user||dirty||!panel.isConnected)throw Error('Карточка или сеанс изменились. Обновите задание');
     return rpc('service_order_trip_result_write',payload).then(result=>{if(['submitted','accepted'].includes(payload.p_action))void ctx.afterOrderResult?.(o);return result;});
    },
    onPlanWrite:async payload=>{
     if(current?.id!==o.id||ctx.userId()!==user||dirty||reportDirty||!panel.isConnected)throw Error('Сохраните изменения задания или обновите карточку');
     const saved=await rpc('service_order_work_plan_save',payload);
     if(current===o&&!reportDirty)resultExpected=saved.revision;
     return saved;
    },
    onPartWrite:async payload=>{
     if(current!==o||ctx.userId()!==user||dirty||reportDirty||!panel.isConnected)throw Error('Сохраните изменения задания или обновите карточку');
     const revision=await rpc('service_order_work_part_save',payload);
     if(current===o&&!reportDirty)resultExpected=revision;
     return revision;
    },
    onReturnReason:()=>ctx.reason('Причина возврата результата'),
    onTrip:async id=>{if(await leave())ctx.openTrip(id);},onGPS:async id=>{if(await leave())(ctx.openJournalTrip?ctx.openJournalTrip(id):ctx.openTrip(id));},
    onReload:async(id,action)=>{
     if(current?.id!==o.id||ctx.userId()!==user||!panel.isConnected)return;
     if(!await open(o.id,scope,{pane:'scope',trip:id}))throw Error('Результат сохранён. Обновите карточку');
     ctx.notify({accepted:'Результат принят',submitted:'Результат передан на приёмку',returned:'Результат возвращён на доработку'}[action]);
    }});
   const pending=visitResults?.trips.some(trip=>trip.linked&&trip.status!=='cancelled'&&trip.state==='submitted');
   if(pending){
    editor.querySelectorAll('[data-summary-carry]').forEach(button=>{button.disabled=true;});
    editor.querySelectorAll('[data-order-next=completed]').forEach(button=>{
     if(manager(o)&&o.status==='review'){
      button.disabled=false;
      button.textContent='Проверить результат';
      button.onclick=()=>openReview(o);
     }else button.disabled=true;
    });
   }
  }else{
   panel.innerHTML='<p class="err" role="alert">'+esc(visitError)+'</p><button type="button" class="btn">Обновить результаты</button>';
   panel.querySelector('button').onclick=()=>open(o.id,scope,{pane:'scope',trip:requestedTrip});
  }
 }
 }
 function showVisitResult(trip){
  entityTabs.select('scope');
  if(trip)visitPanel?.select(trip);
  $('orderTripResults')?.scrollIntoView({block:'nearest'});
 }
 function showWork(id){
  entityTabs?.select('scope');visitPanel?.showWork(id);
 }
 async function openWork(id,work){if(await open(id,null,{pane:'scope'}))showWork(work);}
 async function settleDraft(title='Перед изменением плана'){
  const id=current?.id,planChanged=dirty,resultChanged=reportDirty;if(!dirty&&!reportDirty)return {record:current};
  const choice=await resolveEntityDraft({title,message:reportDirty?'Сохранить план перед действием? Введённый результат останется в черновике этого браузера для отдельной проверки.':'Сохранить текущие изменения задания перед действием?',saveLabel:'Сохранить и продолжить'});if(choice==='cancel')return false;
  if(choice==='save'){if(reportDirty)storeResultDraft();reportDirty=false;if(dirty&&!await save()){reportDirty=resultChanged;updateSaveState();return false;}reportDirty=false;updateSaveState();}
  else{if(reportDirty)try{storage().removeItem(draftKey(current));}catch{/* The mounted draft can still be discarded. */}dirty=false;reportDirty=false;if(!await open(id,scope))return false;}
  return current?.id===id?{record:current,saved:choice==='save'&&planChanged,draftSaved:choice==='save'&&resultChanged}:false;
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
   const reviewTrip=manager(o)&&(o.trip_service_orders||[]).map(x=>x.trips).find(t=>t?.status==='finished'&&!visitResults?.trips?.find(v=>v.id===t.id)?.presence?.confirmed);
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
  panel.innerHTML=(!metaEditable?'':field('Название задания','<input id="orderPlanTitle" type="text" required maxlength="200" value="'+esc(o.title||'')+'">')+field('Место выполнения','<select id="orderPlanMode">'+Object.entries(modes).map(([k,v])=>'<option value="'+k+'" '+(o.work_mode===k?'selected':'')+'>'+v+'</option>').join('')+'</select>'))+'<p class="hint">Изменение периода и команды записывается в историю. Состав выездов и подтверждённые трудозатраты ведутся отдельно.</p><p>Срок заявки (SLA): <b>'+esc(planningDate(requestDue())||'Не задан')+'</b></p><div class="row">'+field('Начало задания','<input id="orderPlanFrom" type="date" value="'+esc(o.date_from||'')+'">')+field('Окончание задания','<input id="orderPlanTo" type="date" value="'+esc(o.date_to||'')+'">')+'</div>'+field('Команда задания','<select id="orderPlanCrew" multiple aria-label="Команда задания">'+ctx.profiles().filter(p=>p.role==='engineer'&&(p.active!==false||o.engineer_ids.includes(p.id))).map(p=>'<option value="'+esc(p.id)+'" '+(o.engineer_ids.includes(p.id)?'selected':'')+'>'+esc(p.full_name||'Сотрудник')+'</option>').join('')+'</select>')+field('Ответственный инженер','<select id="orderPlanLead"></select>')+field('Причина изменения','<textarea id="orderPlanReason" minlength="5" maxlength="1000" placeholder="Почему меняем период или команду"></textarea>')+'<div class="planning-warnings" role="status"></div>'+(!metaEditable?'':field('Инструкции','<textarea id="orderPlanInstructions" maxlength="4000">'+esc(o.instructions||'')+'</textarea>'));
  document.body.append(panel);const lead=panel.querySelector('#orderPlanLead'),crew=panel.querySelector('#orderPlanCrew');const fillLead=()=>{const selected=lead.value||o.lead_engineer;lead.innerHTML='<option value="">Выберите ответственного</option>'+[...crew.selectedOptions].map(p=>'<option value="'+esc(p.value)+'" '+(selected===p.value?'selected':'')+'>'+esc(p.textContent)+'</option>').join('');};fillLead();crew.onchange=fillLead;
  const warn=()=>panel.querySelector('.planning-warnings').innerHTML=planningWarnings({requestDue:requestDue(),from:panel.querySelector('#orderPlanFrom').value,to:panel.querySelector('#orderPlanTo').value,trips:(o.trip_service_orders||[]).map(x=>x.trips).filter(Boolean)}).map(x=>'<p>'+esc(x)+'</p>').join('');panel.addEventListener('input',warn);warn();
  const dialog=openEntityPanel({title:focus==='crew'?'Изменить команду задания':focus==='dates'?'Изменить период задания':'Изменить задание',panel,trigger,dispose:true,confirmDiscard:()=>ctx.confirmLeave(),onSave:async()=>{if(current?.id!==o.id||ctx.userId()!==uid)throw Error('Карточка или сеанс изменились. Откройте задание заново.');
   const value=id=>panel.querySelector(id)?.value,from=value('#orderPlanFrom')||null,to=value('#orderPlanTo')||null,people=[...crew.selectedOptions].map(p=>p.value),leader=lead.value||null,reason=value('#orderPlanReason').trim();
   const meta={title:(value('#orderPlanTitle')??o.title??'').trim(),work_mode:value('#orderPlanMode')??o.work_mode,instructions:value('#orderPlanInstructions')??(o.instructions||'')};
   const metaChanged=metaEditable&&(meta.title!==o.title||meta.work_mode!==o.work_mode||meta.instructions!==(o.instructions||''));
   const planChanged=from!==(o.date_from||null)||to!==(o.date_to||null)||leader!==(o.lead_engineer||null)||[...people].sort().join()!==[...(o.engineer_ids||[])].sort().join();
   if(!meta.title)throw Error('Укажите название задания');if(planChanged&&reason.length<5)throw Error('Укажите причину изменения периода или команды, не короче пяти символов');
   let expected=o.revision;
   if(metaChanged){
    // Name, place and instructions go through the plan save with the plan as it stands; period and team keep their own history.
    await rpc('service_order_save_one',{p_id:o.id,p_expected:expected,p_data:{...meta,date_from:o.date_from,date_to:o.date_to,engineer_ids:o.engineer_ids,lead_engineer:o.lead_engineer},p_job:selectedJob,p_items:planItemsFor(items)});
    const {data:fresh,error}=await api().from('service_orders').select('revision').eq('id',o.id).single();if(error)throw error;expected=fresh.revision;o.revision=expected;
   }
   if(planChanged)await rpc('service_order_organization_save',{p_id:o.id,p_expected:expected,p_date_from:from,p_date_to:to,p_engineer_ids:people,p_lead_engineer:leader,p_reason:reason});
   return true;},onSaved:async()=>{if(await open(o.id,scope))ctx.notify('Задание сохранено');else ctx.notify('Задание сохранено. Обновите карточку, чтобы увидеть актуальную версию.','warn');}});dialog.querySelector(focus==='crew'?'#orderPlanCrew':focus==='dates'?'#orderPlanTo':metaEditable?'#orderPlanTitle':'#orderPlanFrom')?.focus({preventScroll:true});
 }
 async function deadlineRequests(id){const box=$('orderDeadlineRequests');if(!box)return;try{const {data,error}=await api().from('service_order_deadline_requests').select('id,proposed_date_to,reason,status,created_by,created_at,decided_by,decision_note').eq('order_id',id).order('created_at',{ascending:false});if(error)throw error;if(current?.id!==id)return;const canDecide=ctx.role()==='admin'||current.curator_id===ctx.userId();const pending=(data||[]).filter(r=>r.status==='open');const banner=$('orderApprovalBanner');if(banner){banner.hidden=!pending.length;banner.innerHTML=`<span>Изменение срока · ожидает решения: ${pending.length}</span><button class="btn sm" type="button" data-open-deadline>Открыть</button>`;banner.querySelector('button').onclick=()=>openEntityPanel({title:'Предложения по сроку',panel:$('orderDeadlinePanel'),trigger:banner.querySelector('button'),confirmDiscard:()=>ctx.confirmLeave()});}box.innerHTML=(data||[]).map(r=>`<div class="order-child"><b>${esc(humanDate(r.proposed_date_to))}</b> · ${esc(r.status==='open'?'Ожидает решения':r.status==='accepted'?'Принято':'Отклонено')}<div class="hint">${esc(name(r.created_by))} · ${esc(r.reason)}</div>${r.decision_note?`<div class="hint">Решение: ${esc(r.decision_note)}</div>`:''}${r.status==='open'&&canDecide?`<div class="row"><button class="btn sm" data-deadline-accept="${r.id}">Принять и изменить срок</button><button class="btn sm ghost" data-deadline-decline="${r.id}">Отклонить</button></div>`:''}</div>`).join('')||'<p class="hint">Предложений по сроку нет.</p>';box.querySelectorAll('[data-deadline-accept],[data-deadline-decline]').forEach(b=>b.onclick=()=>perform(async()=>{if(dirty||reportDirty)throw Error('Сначала сохрани изменения задания');const accept=!!b.dataset.deadlineAccept,request=b.dataset.deadlineAccept||b.dataset.deadlineDecline;const note=await ctx.reason(accept?'Комментарий к согласованию (можно оставить пустым)':'Причина отказа');if(note===null)return;if(!accept&&note.trim().length<5)throw Error('Укажи причину отказа не короче пяти символов');await rpc('service_order_deadline_decide',{p_request:request,p_accept:accept,p_note:note});await open(id,scope);ctx.notify(accept?'Новый срок согласован':'Предложение отклонено');}));}catch(e){if(current?.id===id)box.innerHTML=`<p class="err">Не удалось загрузить предложения: ${esc(e.message)}</p>`;}}
 function mark(){dirty=true;updateSaveState();}
 function resultValues(){return {items:[...$('orderResults')?.querySelectorAll('[data-result-item]')||[]].map(row=>({id:row.dataset.resultItem,done_qty:row.querySelector('[data-result-qty]').value,result_note:row.querySelector('[data-result-note]').value})),note:$('orderResultNote')?.value||'',date:$('orderResultDate')?.value||'',basis:$('orderResultBasis')?.value||''};}
 function storeResultDraft(){if(!current?.id||loadedUser!==ctx.userId()||!reportAllowed(current))return;try{storage().setItem(draftKey(current),JSON.stringify({revision:resultExpected??current.revision,values:resultValues(),attempt:resultAttempt}));}catch{/* A blocked browser store must not discard the mounted form. */}}
 function markReport(){reportDirty=true;storeResultDraft();updateSaveState();}
 function restoreResultDraft(){resultExpected=current.revision;let draft;try{draft=JSON.parse(storage().getItem(draftKey(current))||'null');}catch{return;}if(!draft?.values||!reportAllowed(current))return;
  const rows=[...$('orderResults').querySelectorAll('[data-result-item]')];if(!Array.isArray(draft.values.items)||draft.values.items.some(i=>!rows.some(r=>r.dataset.resultItem===i.id)))return;
  for(const row of rows){const value=draft.values.items.find(i=>i.id===row.dataset.resultItem);if(value){row.querySelector('[data-result-qty]').value=value.done_qty;row.querySelector('[data-result-note]').value=value.result_note||'';}}
  $('orderResultNote').value=draft.values.note||'';$('orderResultDate').value=draft.values.date||actualDate();if($('orderResultBasis'))$('orderResultBasis').value=draft.values.basis||'';reportDirty=true;resultAttempt=draft.attempt||null;resultExpected=draft.revision;
  if(resultExpected!==current.revision){const error=$('orderResultError');error.textContent='Задание изменилось после создания черновика. Сохранение старой версии защищено от перезаписи. ';const reset=document.createElement('button');reset.type='button';reset.className='btn';reset.textContent='Загрузить текущий результат';reset.onclick=async()=>{if(!await (ctx.confirm?ctx.confirm('Загрузить текущий результат? Несохранённый черновик будет удалён.',{title:'Обновление результата',okText:'Загрузить',cancelText:'Оставить черновик',danger:true}):ctx.confirmLeave()))return;for(const row of rows){const item=items.find(i=>i.id===row.dataset.resultItem);row.querySelector('[data-result-qty]').value=item.done_qty??0;row.querySelector('[data-result-note]').value=item.result_note||'';}$('orderResultNote').value=current.result_note||'';$('orderResultDate').value=actualDate();if($('orderResultBasis'))$('orderResultBasis').value='';resultExpected=current.revision;resultAttempt=null;reportDirty=false;try{storage().removeItem(draftKey(current));}catch{/* Mounted fields remain current. */}error.textContent='';updateSaveState();};error.append(reset);}
 }
 async function openResult(id,origin=null,trip=null){const source=ctx.cardOrigin?.();if(current?.id!==id||loadedUser!==ctx.userId()||source&&source.name!=='order'){if(!await open(id,origin,{trip}))return;}if(visitResults||visitError){showVisitResult(trip);return;}if(current.status==='review'&&manager(current)){return openReview(current);}if(sessionsSupported&&reportAllowed(current)){if(dirty){ctx.notify('Сначала сохрани состав задания.','warn');return;}return openStandalone(current,$('orderRecordResult')||$('orderMore'));}if(!reportAllowed(current)){ctx.notify('Результат сейчас доступен только для просмотра.','warn');return;}if(dirty){ctx.notify('Сначала сохрани состав задания.','warn');return;}if(resultDialog?.open)return resultDialog;
  resultDialog=openEntityPanel({title:'Отчёт о работах без выезда',panel:$('orderExecution'),trigger:$('orderPane-scope').hidden?$('orderRecordResult')||$('orderMore'):$('orderPane-scope').querySelector('.workflow-work-result')||$('orderMore'),confirmDiscard});resultDialog?.classList.add('entity-result-dialog');if(resultDialog){resultDialog.querySelector('.entity-dialog-head h3').textContent='Отчёт о работах без выезда · задание №'+current.number;$('orderResultLater').onclick=()=>resultDialog?.querySelector('.entity-dialog-head button').click();$('orderResultSubmitReview').onclick=async()=>{if($('orderResultSubmitReview').disabled)return;resultDialog.close();await transition(current,'review');};updateSaveState();}resultDialog?.addEventListener('close',()=>{if(reportDirty)storeResultDraft();resultDialog=null;},{once:true});return resultDialog;
 }
 function openReview(o){
  const pendingTrip=visitResults?.trips.find(trip=>trip.linked&&trip.status!=='cancelled'&&trip.state==='submitted');
  if(pendingTrip&&manager(o)){showVisitResult(pendingTrip.id);return;}
  if(o.id!==current?.id||o.status!=='review'||!manager(o))return;
  $('orderReviewPanel')?.remove();const panel=document.createElement('section');panel.id='orderReviewPanel';panel.className='order-review-workspace';
  const active=items.filter(i=>!isFinanceVoided(i)),trips=(o.trip_service_orders||[]).map(x=>x.trips).filter(t=>t&&!t.deleted_at),pending=trips.filter(t=>!['done','cancelled'].includes(t.status)),remainder=active.filter(i=>remainingQty(i)>0),blocker=orderTransitionBlocker(o,'completed');
  panel.innerHTML=`<div class="review-record-context"><p class="design-eyebrow">Задание №${esc(o.number)} · на проверке</p><h2>${esc(o.title||'Результат задания')}</h2><p class="hint">${esc(jobName(o.job_id))} · ${esc(name(o.lead_engineer))}</p></div><section class="review-engineer-note"><h3>Результат инженера</h3><p>${esc(o.result_note||'Итоговый комментарий не указан.')}</p></section><section class="review-quantity-table"><h3>План, итог и остаток</h3>${active.map(i=>`<div><strong>${esc(i.title)}</strong><span>${num(i.done_qty)} / ${num(i.planned_qty)} ${esc(i.unit)}</span><b>${remainingQty(i)>0?'Остаток '+num(remainingQty(i))+' '+esc(i.unit):'Готово'}</b></div>`).join('')}</section><section class="review-blockers"><h3>Перед принятием</h3>${pending.map(t=>`<div class="review-blocker"><div><b>Выезд не завершён</b><p>${esc(t.vehicle_label||humanDate(t.date_from)||'Связанный выезд')} · ${esc(ctx.tripStatus(t.status))}</p></div><button type="button" class="btn" data-review-trip="${esc(t.id)}">Открыть выезд</button></div>`).join('')}${remainder.length?`<div class="review-blocker"><div><b>Есть количественный остаток</b><p>${remainder.length} позиций: прими решение по каждой строке или перенеси остаток.</p></div><button type="button" class="btn" data-review-carry>Закрыть с остатком</button></div>`:''}${!blocker?'<p class="review-ready">Остаток закрыт; связанные выезды завершены или отменены.</p>':''}</section><div class="entity-dialog-foot"><button type="button" class="btn" data-review-return>Вернуть в работу</button><button type="button" class="btn amber" data-review-accept ${blocker||dirty||reportDirty?'disabled':''} ${blocker?'title="'+esc(blocker)+'"':''}>${blocker?'Принять · заблокировано':'Принять результат'}</button></div>`;
  $('orderAuxiliary').append(panel);const dialog=openEntityPanel({title:'Проверка результата',panel,trigger:document.activeElement?.closest?.('[data-open-result-review]')||$('orderMore')});dialog.classList.add('entity-review-dialog');dialog.addEventListener('close',()=>panel.remove(),{once:true});
  panel.querySelectorAll('[data-review-trip]').forEach(button=>button.onclick=()=>{dialog.close();ctx.openTrip(button.dataset.reviewTrip);});
  const closeWithRemainder=panel.querySelector('[data-review-carry]');
  if(closeWithRemainder){closeWithRemainder.disabled=!canCloseWithRemainder(o)||dirty||reportDirty;closeWithRemainder.onclick=()=>{dialog.close();$('orderCarry')?.click();};}
  dialog.querySelector('[data-review-return]').onclick=()=>{dialog.close();void transition(o,'in_progress');};
  dialog.querySelector('[data-review-accept]').onclick=()=>{if(blocker||dirty||reportDirty)return;dialog.close();void transition(o,'completed');};
 }
 async function eligibleOrdersForRequest(id){await load();return orders.filter(o=>(id==null||o.job_id===id)&&reportAllowed(o));}
 async function chooseExistingTrip(o,trigger=$('orderMore')){
 const box=$('orderTripPicker');if(dirty||reportDirty){ctx.notify('Сначала сохрани задание.','warn');return;}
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
   list.querySelectorAll('[data-existing-trip]').forEach(button=>button.onclick=async()=>{if(dirty||reportDirty){ctx.notify('Сначала сохрани задание.','warn');return;}const id=button.dataset.existingTrip;picker.close();await ctx.openTrip(id,{includeOrderId:o.id});});
  };
  box.querySelectorAll('.trip-choice-filters input').forEach(input=>input.addEventListener('change',paint));paint();
 }catch(e){if(!picker.open)return;box.innerHTML='<p class="err">Не удалось загрузить выезды: '+esc(e.message)+'</p><button type="button" class="btn sm" data-trip-retry>Повторить</button>';box.querySelector('[data-trip-retry]').onclick=()=>chooseExistingTrip(o);}
 }

 function updateSaveState(){const pendingVisit=!!visitResults?.trips?.some(trip=>trip.linked&&trip.status!=='cancelled'&&trip.state==='submitted');if($('orderSave')&&current?.id){$('orderSave').classList.toggle('amber',dirty);$('orderSave').hidden=!dirty;}if($('orderEditor'))$('orderEditor').querySelectorAll('[data-order-next],#orderTripAdd,#orderTripExisting,#orderCarry,[data-summary-carry]').forEach(b=>b.disabled=dirty||reportDirty||!!(b.dataset.orderNext&&orderTransitionBlocker(current,b.dataset.orderNext))||(b.dataset.orderNext==='completed'&&pendingVisit)||((b.id==='orderCarry'||b.hasAttribute('data-summary-carry'))&&(!canCloseWithRemainder(current)||pendingVisit)));if($('orderSaveState')){$('orderSaveState').textContent=!current?.id?'Новое задание':dirty?'Есть несохранённые изменения':reportDirty?'Черновик результата':'Сохранено';$('orderSaveState').dataset.saved=String(!!current?.id&&!dirty&&!reportDirty);}if($('orderResultDraftState'))$('orderResultDraftState').textContent=reportDirty?'Черновик сохранён в этом сеансе':'';const savebar=$('orderSaveState')?.closest('.order-savebar');if(savebar){savebar.hidden=false;savebar.style.display='';}
 const review=$('orderResultSubmitReview');if(review){review.hidden=!nextOrderStates(current.status,manager(current)).includes('review');review.disabled=dirty||reportDirty||!!orderTransitionBlocker(current,'review');}
 const resultState=$('orderResultSavedState');if(resultState){resultState.dataset.state=reportDirty?'draft':'saved';resultState.innerHTML='<strong>'+(reportDirty?'Есть несохранённые изменения':'Сохранённый результат')+'</strong><p>'+(reportDirty?'Введённые значения остаются черновиком до сохранения. Передача на проверку станет доступна после сохранения.':'Укажи общий выполненный объём. Сохранение результата и передача на проверку — отдельные действия.')+'</p>';}
 for(const row of $('orderResults')?.querySelectorAll('[data-result-item]')||[]){const item=items.find(i=>i.id===row.dataset.resultItem),input=row.querySelector('[data-result-qty]');if(!item||!input)continue;let preview=row.querySelector('[data-result-projection]');if(!preview){preview=document.createElement('p');preview.dataset.resultProjection='';preview.className='result-projection';row.append(preview);}const value=Number(input.value),valid=input.value!==''&&Number.isFinite(value)&&value>=0&&value<=Number(item.planned_qty)-Number(item.transferred_qty||0);preview.textContent=valid?'После сохранения останется: '+num(remainingQty({...item,done_qty:value}))+' '+item.unit:'Проверь введённый объём';}
 }
 function readPlanItems(){document.querySelectorAll('[data-order-item]').forEach(row=>{const i=items[+row.dataset.orderItem];if(i.from_request_remainder||i.legacy_job_work_id||i.legacy_job_part_id||i.legacy_snapshot?.request_finance_generation===1||isFinanceVoided(i))return;const kind=row.querySelector('[data-i-kind]')?.value||i.kind||'work';i.kind=kind;i.planned_qty=row.querySelector('[data-i-qty]').value;i.job_id=selectedJob;if(kind==='work'){i.work_catalog_id=row.querySelector('[data-i-work]')?.value||null;i.title=i.work_catalog_id?(workCatalog.find(x=>x.id===i.work_catalog_id)?.name||''):row.querySelector('[data-i-title]')?.value||'';i.unit=row.querySelector('[data-i-unit]')?.value||'ч';i.billable=row.querySelector('[data-i-billable]')?.checked!==false;i.billable_reason=row.querySelector('[data-i-billable-reason]')?.value||'';i.tariff_profile=row.querySelector('[data-i-profile]')?.value||null;}else{i.stock_catalog_id=row.querySelector('[data-i-stock]')?.value||null;}});}
 function renderJobsAndItems(edit,report){const base=!!current?.seed_request_id&&current.seed_request_id===current.job_id;$('orderJobs').innerHTML=selectedJob?`<div class="order-job-row"><button class="btn sm ghost" data-job-link="${selectedJob}">Открыть заявку ↗</button>${base?'<span class="hint">Согласованный состав</span>':''}</div>`:'<p class="hint">Сначала выбери заявку.</p>';
 $('orderItems').innerHTML=items.map((i,n)=>{const kind=i.kind||'work',selected=stockCatalog.find(c=>c.id===i.stock_catalog_id),catalogOptions=stockCatalog.filter(c=>c.active&&c.id!==i.stock_catalog_id).map(c=>`<option value="${c.id}">${esc(c.name)}${c.sku?' · '+esc(c.sku):''}</option>`).join(''),savedLabel=i.title+(i.sku_snapshot?' · '+i.sku_snapshot:'')+(selected&&!selected.active?' · архив':''),requestFinance=i.legacy_snapshot?.request_finance_generation===1,financeVoided=isFinanceVoided(i),legacy=!!(i.legacy_job_work_id||i.legacy_job_part_id||i.from_request_remainder)||requestFinance||financeVoided,missingWorkSnapshot=i.financial_revenue_snapshot==null||i.financial_cost_snapshot==null||!Number.isFinite(Number(i.financial_revenue_snapshot))||!Number.isFinite(Number(i.financial_cost_snapshot))||Number(i.planned_qty)<=0;return `<fieldset class="order-item-row ${kind==='material'?'is-material':''}" data-order-item="${n}" ${edit&&!legacy&&!base?'':'disabled'}>${!edit||legacy||base?`<div class="order-item-read"><b>${kind==='material'?'Материал · ':''}${esc(i.title)}</b><span>${num(i.planned_qty)} ${esc(i.unit||'ч')}${financeVoided?' · аннулирована':''}</span>${manager(current)?`<small class="hint">${kind==='work'?(missingWorkSnapshot?'Нет финансового снимка':`Выручка плана ${num(i.financial_revenue_snapshot)} ₴ · себестоимость ${num(i.financial_cost_snapshot)} ₴`):`Продажа ${num(i.unit_price_snapshot)} ₴/ед. · себестоимость ${num(i.unit_cost_snapshot)} ₴/ед.`}</small>`:''}</div>`:''}<div class="order-item-fields" ${!edit||legacy||base?'hidden':''}><div class="order-item-top"><select data-i-kind aria-label="Тип строки задания" ${i.done_qty||i.transferred_qty||i.source_item_id||legacy?'disabled':''}><option value="work" ${kind==='work'?'selected':''}>Работа</option><option value="material" ${kind==='material'?'selected':''}>Материал</option></select>${kind==='material'?`<select data-i-stock aria-label="Материал из склада"><option value="">Выбрать материал</option>${i.stock_catalog_id?`<option value="${i.stock_catalog_id}" selected>${esc(savedLabel)}</option>`:''}${catalogOptions}</select>`:`<input type="text" data-i-title aria-label="Работа" placeholder="Название работы" maxlength="500" value="${esc(i.title)}">`}<label class="order-item-qty">Объём<input type="number" data-i-qty min="0.001" step="any" value="${esc(i.planned_qty)}"></label>${edit&&!legacy&&!base&&!i.done_qty&&!i.transferred_qty&&!i.source_item_id?`<button type="button" class="btn sm ghost" data-item-remove="${n}" aria-label="Убрать строку">×</button>`:''}</div>${financeVoided?`<div class="hint">Аннулирована в заявке: ${esc(i.legacy_snapshot?.request_finance_void_reason||'')}</div>`:requestFinance?'<div class="hint">Финансовая строка редактируется в заявке.</div>':i.from_request_remainder?'<div class="hint">Из остатка по заявке</div>':legacy?'<div class="hint">Историческая строка из заявки: состав и финансы будут доступны для изменения через аудированную корректировку заявки.</div>':''}${kind==='work'?`<label>Работа из справочника<select data-i-work><option value="">Своя работа</option>${workCatalog.map(c=>`<option value="${c.id}" ${i.work_catalog_id===c.id?'selected':''}>${esc(c.name)}</option>`).join('')}</select></label>${i.work_catalog_id?`<div class="hint">${workCatalog.find(c=>c.id===i.work_catalog_id)?.warranty_eligible?'Допускает гарантийное обслуживание':'Не отмечена как гарантийная работа'}</div>`:''}<label class="order-item-unit">Единица<input type="text" data-i-unit maxlength="40" value="${esc(i.unit||'ч')}"></label><label class="order-work-billable"><input type="checkbox" data-i-billable ${i.billable===false?'':'checked'}> Оплачиваемая работа</label>${i.billable===false?`<label>Причина гарантийной работы<input data-i-billable-reason maxlength="500" value="${esc(i.billable_reason||'')}"></label>`:''}<label>Профиль тарифа<select data-i-profile><option value="">По умолчанию заявки/системы</option>${tariffProfiles.map(p=>`<option value="${esc(p.id)}" ${i.tariff_profile===p.id?'selected':''}>${esc(p.name)} · ${num(i.billable===false?p.work_warr?.rate:p.work_paid?.rate||p.work_depot?.rate||0)} ₴/ч</option>`).join('')}</select></label>${missingWorkSnapshot?'<small class="hint">Нет финансового снимка: суммы этой работы не включены в сводку.</small>':`<div class="order-item-snapshot">План ${num(i.financial_revenue_snapshot)} ₴ · себестоимость ${num(i.financial_cost_snapshot)} ₴</div>`}`:`<div class="order-item-snapshot">${i.sku_snapshot?'Артикул '+esc(i.sku_snapshot)+' · ':''}${num(i.unit_price_snapshot)} ₴/ед. · себестоимость ${num(i.unit_cost_snapshot)} ₴/ед. · ${esc(i.unit||'шт')}</div>`}</div></fieldset>`;}).join('')||'<p class="hint">Состав задания пока не определён.</p>';
 renderMaterialTotals();
 if($('orderResults')){
  const active=items.filter(item=>item.id&&!isFinanceVoided(item));
  const workIds=new Set(active.filter(item=>item.kind==='work').map(item=>item.id));
  const renderResult=item=>`<div data-result-item="${esc(item.id)}"><b>${item.kind==='material'?'Материал · ':''}${esc(item.title)}</b><div class="hint">Поручено ${num(item.planned_qty)} ${esc(item.unit)} · ранее ${num(item.done_qty)} · осталось ${num(remainingQty(item))}${Number(item.transferred_qty)>0?' · перенесено '+num(item.transferred_qty):''}</div><div class="row"><label class="order-result-qty">${item.kind==='material'?'Использовано всего':'Выполнено всего'}<input type="number" inputmode="decimal" min="0" max="${Number(item.planned_qty)-Number(item.transferred_qty||0)}" step="any" required data-result-qty value="${esc(item.done_qty??0)}" ${report?'':'disabled'}></label><label>Комментарий<input type="text" maxlength="1000" data-result-note value="${esc(item.result_note)}" ${report?'':'disabled'}></label></div></div>`;
  $('orderResults').innerHTML=active.filter(item=>!workIds.has(item.parent_work_id)).map(item=>{
   const parts=active.filter(part=>part.parent_work_id===item.id);
   return renderResult(item)+(parts.length?`<details class="order-trip-materials order-manual-parts"><summary>Запчасти · ${parts.length}</summary>${parts.map(renderResult).join('')}</details>`:'');
  }).join('');
 }
 if($('orderExtra'))$('orderExtra').onclick=()=>open(null,selectedJob);
 $('orderJobs').querySelectorAll('[data-job-link]').forEach(b=>b.onclick=async()=>{if(await leave()){ctx.openJob(b.dataset.jobLink);}});
 $('orderItems').querySelectorAll('[data-item-remove]').forEach(b=>b.onclick=()=>{readPlanItems();items.splice(+b.dataset.itemRemove,1);mark();renderJobsAndItems(edit,report);});
 $('orderItems').querySelectorAll('[data-i-kind]').forEach(el=>el.addEventListener('change',()=>{readPlanItems();const i=items[+el.closest('[data-order-item]').dataset.orderItem];if(el.value==='material'){i.kind='material';i.stock_catalog_id=null;i.title='';i.unit='шт';}else{i.kind='work';i.stock_catalog_id=null;i.title='';i.unit='ч';}mark();renderJobsAndItems(edit,report);}));
 $('orderItems').querySelectorAll('[data-i-stock]').forEach(el=>el.addEventListener('change',()=>{readPlanItems();const i=items[+el.closest('[data-order-item]').dataset.orderItem],c=stockCatalog.find(x=>x.id===el.value);i.stock_catalog_id=c?.id||null;i.title=c?.name||'';i.unit=c?.unit||'шт';i.sku_snapshot=c?.sku||'';i.unit_price_snapshot=c?.price??null;i.unit_cost_snapshot=c?.cost??null;mark();renderJobsAndItems(edit,report);}));
 $('orderItems').querySelectorAll('[data-i-work]').forEach(el=>el.addEventListener('change',()=>{readPlanItems();const i=items[+el.closest('[data-order-item]').dataset.orderItem],c=workCatalog.find(x=>x.id===el.value);i.work_catalog_id=c?.id||null;if(c){i.title=c.name;i.unit='ч';if(Number(c.norm_hours)>0)i.planned_qty=Number(c.norm_hours);}mark();renderJobsAndItems(edit,report);}));
 $('orderItems').querySelectorAll('[data-i-billable]').forEach(el=>el.addEventListener('change',()=>{readPlanItems();const i=items[+el.closest('[data-order-item]').dataset.orderItem];i.billable=el.checked;if(!el.checked&&!(i.billable_reason||'').trim())i.billable_reason='Гарантийный ремонт';mark();renderJobsAndItems(edit,report);}));
 $('orderEditor').querySelectorAll('#orderItems input,#orderItems select').forEach(el=>{el.oninput=()=>{mark();if(el.matches('[data-i-qty]')){readPlanItems();renderMaterialTotals();}};el.onchange=mark;});$('orderExecution')?.querySelectorAll('input,textarea').forEach(el=>{el.oninput=markReport;el.onchange=markReport;});}
 function renderMaterialTotals(){
  const box=$('orderMaterialTotals');if(!box)return;box.hidden=!manager(current);if(box.hidden)return;
  const m=materialTotals(items,current?.status),w=workTotals(items,current?.status),extraPartCost=Number(visitResults?.extra_part_cost||0);
  const hasMaterials=items.some(i=>i.kind==='material')||extraPartCost>0,hasWorks=items.some(i=>i.kind!=='material');
  box.innerHTML=`${hasWorks?`<div><span>Работы · план</span><b>${num(w.planRevenue)} ₴ · себестоимость ${num(w.planCost)} ₴</b></div><div><span>Работы · факт</span><b>${num(w.factRevenue)} ₴ · себестоимость ${num(w.factCost)} ₴</b></div>${w.unpriced?`<small class="hint">Без финансового снимка: ${w.unpriced} ${w.unpriced===1?'работа':'работы'} — суммы не включены.</small>`:''}`:''}${hasMaterials?`<div><span>Материалы · план</span><b>${num(m.planRevenue)} ₴ · себестоимость ${num(m.planCost)} ₴</b></div><div><span>Использовано · факт</span><b>${num(m.factRevenue)} ₴ · себестоимость ${num(m.factCost+extraPartCost)} ₴</b></div>`:''}`;
 }
 async function perform(fn){const box=$('orderDeadlinePanel')?.closest('dialog')?$('orderDeadlineError'):$('orderError');box.textContent='';let validationError=null;const buttons=[...$('orderEditor').querySelectorAll('button'),...($('orderDeadlinePanel')?.closest('dialog')?.querySelectorAll('button')||[])].map(b=>({button:b,disabled:b.disabled}));buttons.forEach(({button})=>button.disabled=true);try{await fn();return true;}catch(e){validationError=e;box.textContent=e.message||String(e);box.scrollIntoView?.({block:'center'});return false;}finally{buttons.forEach(({button,disabled})=>{if(button.isConnected)button.disabled=disabled;});if(validationError?.orderPane)entityTabs?.select(validationError.orderPane);if(validationError?.orderField){const field=$(validationError.orderField);for(let parent=field?.parentElement;parent;parent=parent.parentElement){if(parent.tagName==='DETAILS')parent.open=true;}field?.focus();}}}
 // Work without a trip (mockup v65): actual labour and its basis first, then the per-work report
 // in the works table, exactly as for a trip.
 async function openStandalone(o,trigger){
  if(current!==o||!['in_progress','paused','review'].includes(o.status)||!(manager(o)||o.engineer_ids?.includes(ctx.userId())))return;
  if(!await settleDraft())return;
  const uid=ctx.userId(),operation=crypto.randomUUID(),today=new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Kyiv'});
  const panel=document.createElement('section');panel.hidden=true;panel.className='order-standalone-work';
  panel.innerHTML='<p class="hint">Для работы в мастерской или удалённо. Часы распределите по работам в таблице, как в отчёте по выезду.</p>'
   +'<div class="row">'+field('Дата работы','<input id="orderStandaloneDate" type="date" required max="'+today+'" value="'+today+'">')
   +field('Фактический труд, чел·ч','<input id="orderStandaloneHours" type="text" inputmode="decimal" required placeholder="Например, 8">')+'</div>'
   +field('Основание ручного учёта','<textarea id="orderStandaloneBasis" required minlength="5" maxlength="1000" placeholder="Например: работали в мастерской, акт №12"></textarea>');
  document.body.append(panel);
  const hours=panel.querySelector('#orderStandaloneHours'),basis=panel.querySelector('#orderStandaloneBasis'),date=panel.querySelector('#orderStandaloneDate');
  let created=null;
  openEntityPanel({title:'Работа без поездки · задание №'+o.number,panel,trigger,dispose:true,saveLabel:'Перейти к отчёту',saveHint:'',confirmDiscard:()=>ctx.confirmLeave(),onSave:async()=>{
   if(current!==o||ctx.userId()!==uid)throw Error('Карточка или сеанс изменились. Откройте задание заново.');
   const amount=Number(hours.value.trim().replace(',','.'));
   if(!Number.isFinite(amount)||amount<=0||Math.round(amount*100)!==amount*100)throw Error('Укажите фактический труд, чел·ч');
   if(basis.value.trim().length<5)throw Error('Укажите основание ручного учёта');
   created=await rpc('service_order_work_session_create',{p_order:o.id,p_hours:amount,p_basis:basis.value.trim(),p_date:date.value,p_operation:operation});
   return true;
  },onSaved:async()=>{if(created&&await open(o.id,scope,{pane:'scope',trip:created}))ctx.notify('Распределите часы по работам');}});
  hours.focus({preventScroll:true});
 }
 async function deleteSession(o,session,trigger){
  if(current!==o)return;
  if(!await ctx.confirm?.('Отчёта по ней ещё нет, запись можно удалить.',{title:'Удалить работу без поездки?',okText:'Удалить',cancelText:'Оставить'}))return;
  try{await rpc('service_order_work_session_delete',{p_order:o.id,p_session:session});}
  catch(error){ctx.notify(error.message||'Не удалось удалить запись');trigger?.focus();return;}
  if(await open(o.id,scope,{pane:'scope'}))ctx.notify('Запись удалена');
 }
 // The server changes the plan (name, place, works) only in a draft, assigned or paused task.
 function planEditable(o){return ['draft','assigned','paused'].includes(o?.status);}
 async function addWork(o,trigger){
  if(!manager(o)||!planEditable(o)||current!==o)return;
  if(!await settleDraft())return;
  try{await loadWorkCatalog();}catch{/* A custom work can still be added. */}
  const uid=ctx.userId(),panel=document.createElement('section');panel.hidden=true;panel.className='order-add-work';
  panel.innerHTML=field('Работа','<select id="orderAddWorkCatalog"><option value="">Своя работа</option>'+workCatalog.map(c=>'<option value="'+esc(c.id)+'">'+esc(c.name)+(Number(c.norm_hours)>0?' · '+num(c.norm_hours)+' н-ч':'')+'</option>').join('')+'</select>')
   +field('Название','<input id="orderAddWorkTitle" type="text" required maxlength="500">')
   +'<div class="row">'+field('Количество','<input id="orderAddWorkQty" type="text" inputmode="decimal" required value="1">')+field('Единица','<input id="orderAddWorkUnit" type="text" required maxlength="40" value="ч">')+'</div>'
   +'<p class="hint">Плановые нормо-часы можно уточнить в строке работы после добавления.</p>';
  document.body.append(panel);
  const pick=panel.querySelector('#orderAddWorkCatalog'),title=panel.querySelector('#orderAddWorkTitle'),qty=panel.querySelector('#orderAddWorkQty'),unit=panel.querySelector('#orderAddWorkUnit');
  pick.onchange=()=>{const c=workCatalog.find(x=>x.id===pick.value);if(!c)return;title.value=c.name;unit.value='ч';if(Number(c.norm_hours)>0)qty.value=String(c.norm_hours).replace('.',',');};
  openEntityPanel({title:'Добавить работу к заданию №'+o.number,panel,trigger,dispose:true,saveLabel:'Добавить работу',saveHint:'',confirmDiscard:()=>ctx.confirmLeave(),onSave:async()=>{
   if(current!==o||ctx.userId()!==uid)throw Error('Карточка или сеанс изменились. Откройте задание заново.');
   const amount=Number(qty.value.trim().replace(',','.'));
   if(!title.value.trim())throw Error('Укажите название работы');
   if(!Number.isFinite(amount)||amount<=0)throw Error('Укажите количество больше нуля');
   if(!unit.value.trim())throw Error('Укажите единицу');
   const work={job_id:selectedJob,kind:'work',work_catalog_id:pick.value||null,title:title.value.trim(),unit:unit.value.trim(),planned_qty:amount,done_qty:0,transferred_qty:0,billable:true,billable_reason:'',tariff_profile:null};
   await rpc('service_order_save_one',{p_id:o.id,p_expected:o.revision,p_data:{title:o.title,work_mode:o.work_mode,instructions:o.instructions||'',date_from:o.date_from,date_to:o.date_to,engineer_ids:o.engineer_ids,lead_engineer:o.lead_engineer},p_job:selectedJob,p_items:planItemsFor([...items,work])});
   return true;
  },onSaved:async()=>{if(await open(o.id,scope,{pane:'scope'}))ctx.notify('Работа добавлена');}});
  pick.focus({preventScroll:true});
 }
 function planItemsFor(list){return list.map(i=>({id:i.id||null,job_id:selectedJob,kind:i.kind||'work',stock_catalog_id:i.stock_catalog_id||null,work_catalog_id:i.work_catalog_id||null,billable:i.billable!==false,billable_reason:i.billable_reason||'',tariff_profile:i.tariff_profile||null,title:i.title,unit:i.unit,planned_qty:Number(i.planned_qty)}));}
 function formError(message,pane,field){const e=new Error(message);e.orderPane=pane;e.orderField=field;return e;}
 async function save(){return await perform(async()=>{readPlanItems();if(!selectedJob)throw formError('Выбери одну заявку','scope','orderJobPick');if(!$('orderTitle').value.trim())throw formError('Укажи название задания','scope','orderTitle');if(items.some(i=>i.kind==='material'&&!i.stock_catalog_id&&!i.from_request_remainder))throw formError('Для каждой строки материала выбери позицию из справочника','scope');const data={title:$('orderTitle').value,work_mode:$('orderMode').value,date_from:$('orderFrom').value,date_to:$('orderTo').value,engineer_ids:[...$('orderCrew').options].filter(o=>o.selected).map(o=>o.value),lead_engineer:$('orderLead').value||null,instructions:$('orderInstructions').value};
 const planItems=planItemsFor(items);
 if(!current.id&&remainderLoading)throw formError('Дождитесь проверки остатка по заявке','scope');
 const selected=new Set([...$('orderRequestRemainders')?.querySelectorAll('[data-remainder-item]:checked')||[]].map(input=>input.value));
 const sources=remainderRows.filter(row=>selected.has(row.id)).map(row=>({item_id:row.id,qty:row.qty}));
 let id;
 if(!current.id&&sources.length){
  const payload={p_data:data,p_job:selectedJob,p_items:planItems,p_remainders:sources};
  const signature=JSON.stringify(payload);
  if(remainderAttempt?.signature!==signature)remainderAttempt={signature,id:window.crypto.randomUUID()};
  try{id=await rpc('service_order_create_with_remainders',{...payload,p_operation_id:remainderAttempt.id});}
  catch(error){
   if(error.message?.startsWith('Доступный остаток изменился'))await loadRemainders({preserve:true});
   throw error;
  }
 }else id=await rpc('service_order_save_one',{p_id:current.id,p_expected:current.revision??null,p_data:data,p_job:selectedJob,p_items:planItems});
 dirty=false;if(!await open(id,scope))throw Error('План задания сохранён. Не удалось загрузить актуальную версию. Обновите карточку перед следующим действием.');ctx.notify('Задание сохранено');});}
 async function saveResult(){const button=$('orderResultSave'),error=$('orderResultError'),savedId=current.id,savedUser=loadedUser,savedScope=scope,savedKey=draftKey(current);error.textContent='';if(button?.disabled)return;if(button)button.disabled=true;setButtonBusy(button,true);try{
  if(loadedUser!==ctx.userId())throw Error('Сеанс изменился. Открой задание заново');if(!reportAllowed(current))throw Error('Ввод результата сейчас недоступен');if(dirty)throw Error('Сначала сохрани состав задания');const historical=manager(current)&&historicalClosedDraft(current),values=resultValues(),basis=values.basis.trim();
  if(historical&&basis.length<5){$('orderResultBasis')?.focus();throw Error('Укажи основание исторического факта не короче 5 символов');}
  const date=values.date;if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date+'T00:00:00Z'))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date){$('orderResultDate')?.focus();throw Error('Укажи корректную дату выполнения');}
  for(const row of $('orderResults').querySelectorAll('[data-result-item]')){const input=row.querySelector('[data-result-qty]'),value=Number(input.value);if(input.value.trim()===''||!Number.isFinite(value)||value<0||value>Number(input.max)){const details=input.closest('details');if(details)details.open=true;input.focus();throw Error('Укажи выполненный объём от 0 до оставшегося порученного объёма');}}
  const payload={p_id:current.id,p_expected:resultExpected??current.revision,p_items:values.items.map(i=>({...i,done_qty:Number(i.done_qty)})),p_note:values.note,p_actual_date:date,p_basis:historical?basis:null},signature=JSON.stringify(payload);
  if(resultAttempt?.signature!==signature)resultAttempt={signature,operationId:window.crypto.randomUUID()};storeResultDraft();await rpc('service_order_record_result',{...payload,p_operation_id:resultAttempt.operationId});
  try{storage().removeItem(savedKey);}catch{/* The form still closes after a successful server save. */}if(current?.id!==savedId||ctx.userId()!==savedUser){ctx.notify('Результат зафиксирован');return;}reportDirty=false;resultAttempt=null;resultDialog?.close();resultDialog=null;await open(savedId,savedScope);ctx.notify('Результат зафиксирован');
 }catch(e){if(current?.id===savedId&&ctx.userId()===savedUser){error.textContent=e.message||String(e);storeResultDraft();}else ctx.notify(e.message||'Не удалось зафиксировать результат','err');}finally{setButtonBusy(button,false);if(button?.isConnected)button.disabled=false;}}
 let leaveFlight=null;
 function leave(){if(!dirty&&!reportDirty)return Promise.resolve(true);if(leaveFlight)return leaveFlight;leaveFlight=(async()=>{if(!await ctx.confirmLeave())return false;if(reportDirty)storeResultDraft();dirty=false;reportDirty=false;return true;})().finally(()=>{leaveFlight=null;});return leaveFlight;}
 async function tripParent(t){const el=$('tripOrderParent');if(!el)return;el.innerHTML='';if(!t?.id)return;try{const {data,error}=await api().from('trip_service_orders').select('order_id,service_orders(id,number,title,job_id)').eq('trip_id',t.id);if(error)throw error;const linked=(data||[]).map(x=>x.service_orders).filter(o=>o?.job_id);if(!linked.length){el.innerHTML='<span class="hint">Задания пока не связаны</span>';return;}el.innerHTML='<span class="hint">Задания выезда:</span> '+linked.map(o=>`<button type="button" class="crumb" data-trip-order="${o.id}">№${o.number} · ${esc(o.title)}</button>`).join('');el.querySelectorAll('[data-trip-order]').forEach(b=>b.onclick=()=>open(b.dataset.tripOrder,null));}catch(e){el.innerHTML='<span class="hint">Не удалось загрузить задания выезда: '+esc(e.message)+'</span>';}}
 function init(){ if($('orderViewMode'))$('orderViewMode').onchange=e=>{viewMode=e.target.value;return board();};if($('orderHistorical'))$('orderHistorical').onchange=e=>{showHistorical=e.target.checked;return board();};$('orderSearch').oninput=e=>{query=e.target.value.trim().toLowerCase();board();};$('orderEngineer').onchange=e=>{crewFilter=e.target.value;board();};$('orderClosed').onchange=e=>{showClosed=e.target.checked;visibleStates.completed=showClosed;visibleStates.cancelled=showClosed;return board();};$('orderScopeClear').onclick=()=>{scope=null;board();};$('orderAdd').onclick=()=>open(null,scope);}
 return {init,board,open,openWork,openResult,invalidateCaches,eligibleOrdersForRequest,attachJobs,requestPanel,renderTaskTable,tripParent,leave,isDirty:()=>dirty||reportDirty,currentId:()=>current?.id,
  selectPane(pane='overview',trip){
   entityTabs?.select(({works:'scope',trips:'travel',history:'overview'})[pane]||pane);
   if(['scope','works'].includes(pane)&&trip)visitPanel?.select(trip);
  },
  cardLocation:()=>({id:current?.id,scope,pane:entityTabs?.value,trip:visitPanel?.currentTrip()}),loaded:()=>loaded};
}
