import {esc,empty} from './plan-fact-ui.js';
import {parseFinError} from './errors.js';
import {canAccept,canReview,requestTask} from './plan-fact-data.js';
import {initialTree,renderTree} from './plan-fact-tree.js';
import {initialGridState,renderPlanFact} from './plan-fact-view.js';
import {mountStatCharts} from './stat-charts.js';

import {branchState,isOpen,setBranch} from '../ui/branch-state.js';
import {trackMotion} from '../core/dashboard-metrics.js';

import {orderCode,tripCode} from '../entity-codes.js';
// Cache only navigation, never snapshots or prices. Limit it to this browser
// session, database client and signed-in user.
const visits=new WeakMap();
// «К перерасходу»: раскрыть все ветки с перерасходом. Пока режим поиска
// включён, догруженные ветки с перерасходом тоже раскрываются.
export function openKeys(state,keys){
 let branches=state.branches;
 for(const k of keys)branches=setBranch(branches,k,true);
 return {...state,hunt:true,branches};
}
export function treeAction(state,key){
 const [action,value,group]=key.split(':');
 if(action==='metric')return {...state,metric:Number(value)};
 if(action==='reset'||action==='all')return {...state,hunt:false,branches:branchState(action==='all')};
 if(action==='related'){
  const path=key.replace('related:','entry:');
  const branches=setBranch(state.branches,'group:'+group+':'+value,true);
  return {...state,branches:setBranch(branches,path,true)};
 }
 if(!['branch','entry','expand','more','circle','group','works','transport','office','art','side','ring'].includes(action))return state;
 return {...state,hunt:false,branches:setBranch(state.branches,key)};
}

// When the label and three numbers would collide, use a second line with
// explicit column names. Read all grid dimensions before changing classes.
export function fitAmounts(root){
 const rows=[...root.querySelectorAll('.u-grid:not(.u-keys)')];
 rows.forEach(r=>r.classList.remove('long-amount'));
 const range=root.ownerDocument.createRange();
 const long=rows.filter(row=>{
  if(!row.offsetWidth)return false;
  const sizes=getComputedStyle(row).gridTemplateColumns.split(' ').map(parseFloat);
  let right;
  return [...row.children].slice(1,4).some((cell,i)=>{
   range.selectNodeContents(cell);
   const rect=range.getBoundingClientRect();
   const tight=right!=null&&rect.left-right<8;
   right=rect.right;
   return tight||rect.width>sizes[i+1]+0.5;
  });
 });
 long.forEach(row=>row.classList.add('long-amount'));
}

function choose(root,gps,rows,select){
 const dialog=root.ownerDocument.createElement('dialog');
 dialog.className='pf-dialog pf-choice';
 dialog.setAttribute('aria-labelledby','pf-choice-title');
 dialog.innerHTML=`<header><h2 id="pf-choice-title">${gps?'Выберите выезд':'Выберите задание'}</h2></header>
   <div class="pf-options">${rows.map((r,i)=>`<button type="button" data-choice="${i}"><b>${gps?'Выезд':'Задание'} ${esc(gps?tripCode(r):orderCode(r))}</b><span>${esc(gps?r.vehicle||r.date_from:r.title)}</span></button>`).join('')}</div>
   <footer><button type="button" class="btn ghost">Отмена</button></footer>`;
 dialog.onclick=e=>{
  const b=e.target.closest('button');
  if(!b)return;
  const row=rows[b.dataset.choice];
  dialog.close();
  if(row)select(row.id);
 };
 dialog.onclose=()=>dialog.remove();
 root.append(dialog);
 dialog.showModal();
}

const request=async(db,name,params)=>{
 const {data,error}=await db.rpc(name,params);
 if(error)throw error;
 return data;
};

// Деньги — в единой таблице план-факта; инженер видит только физические
// показатели выезда в прежнем виде.
const draw=(u,s,o)=>u.hideMoney?renderTree(u,s,o):renderPlanFact(u,s,o);
const initial=(u,o)=>u.hideMoney?initialTree(u,o):initialGridState(u,o);
const routeKeys=['circle','art','side'].map(k=>`[data-tree^="${k}:"][aria-expanded="true"]`).join(',');

export function mountTree(options,level,build,builders={}){
 const {db,root,jobId,taskId,tripId}=options;
 const visitKey=[options.userId,level,jobId||taskId||tripId||options.periodKey].join(':');
 if(!visits.has(db))visits.set(db,new Map());
 const cache=visits.get(db);
 const last=cache.get(visitKey);
 let restore=options.inherit||options.fromTrip||options.fromTask?null:last?.scroll;
 const host=root.ownerDocument.createElement('div');
 host.className='pf-host';
 root.replaceChildren(host);
 let version=0,unit,state,active=0,frame=0,resizeWidth=-1,destroyed=false,unmountCharts=null;
 const details=new Map(),routes=new Map(),estimates=new Map(),tracks=new Map(),queue=[],inFlight=new Set();
 const button=key=>[...host.querySelectorAll('button[data-tree]')].find(el=>el.dataset.tree===key);
 const widthObserver=typeof ResizeObserver==='function'?new ResizeObserver(entries=>{
  const w=entries[0]?.contentRect.width;
  if(!destroyed&&w&&w!==resizeWidth){resizeWidth=w;fitAmounts(host)}
 }):null;
 widthObserver?.observe(host);
 const observer=typeof globalThis.IntersectionObserver==='function'?new globalThis.IntersectionObserver(entries=>{
  for(const e of entries){
   if(!e.isIntersecting||!host.contains(e.target))continue;
   observer.unobserve(e.target);
   enqueue('task',e.target.dataset.pfPending);
  }
 },{rootMargin:'300px'}):null;

 function scroller(){
  for(let el=root.parentElement;el;el=el.parentElement){
   if(/auto|scroll/.test(getComputedStyle(el).overflowY)&&el.clientHeight)return el;
  }
  return root.ownerDocument.scrollingElement;
 }
 function remember(){
  if(!state||!host.offsetWidth)return;
  cache.delete(visitKey);
  cache.set(visitKey,{state,scroll:scroller()?.scrollTop||0});
  if(cache.size>48)cache.delete(cache.keys().next().value);
 }
 function onScroll(e){
  if(!host.offsetWidth||destroyed||!state||restore!=null)return;
  if(e.target===root.ownerDocument||e.target.contains?.(host))remember();
 }
 root.ownerDocument.addEventListener('scroll',onScroll,true);

 // Графики объёмов — буллеты статистики: подписи у концов полос и подсказки сегментов.
 function charts(){
  unmountCharts?.();
  const bullets=host.querySelector('.pg-bullets');
  unmountCharts=bullets&&typeof globalThis.ResizeObserver==='function'?mountStatCharts(bullets):null;
 }
 function paint(focus){
  if(!unit||destroyed||host.hasAttribute('aria-busy'))return;
  const prev=root.ownerDocument.activeElement;
  const key=focus||prev?.dataset.tree;
  const keepFocus=focus||host.contains(prev);
  observer?.disconnect();
  host.innerHTML=draw(unit,state,{...options,details,routes,tracks,onOpenFact:options.onOpenFact||null});
  for(let i=0;state.hunt&&i<3;i++){
   const keys=(button('overspend')?.dataset.keys||'').split(' ').filter(k=>k&&!isOpen(state.branches,k));
   if(!keys.length)break;
   state=openKeys(state,keys);
   host.innerHTML=draw(unit,state,{...options,details,routes,tracks,onOpenFact:options.onOpenFact||null});
  }
  fitAmounts(host);
  charts();
  if(keepFocus){
   const dest=button(key)||[...host.querySelectorAll('a')].find(a=>a.href===prev?.href)||button('metric:'+state.metric);
   dest?.focus({preventScroll:true});
  }
  if(level==='request'||level==='period'){
   host.querySelectorAll('[data-pf-pending]').forEach(el=>{
    if(observer&&!state.branches.all&&!restore)observer.observe(el);
    else enqueue('task',el.dataset.pfPending);
   });
  }
  if(level==='task'&&isOpen(state.branches,'branch:'+unit.id)&&isOpen(state.branches,'group:jobs:'+unit.id))enqueue('estimate',unit.id);
  // «Из них по гарантии» в объёмах: условия работ из сметы и флаг гарантии
  // кругов из плана выезда грузятся, только когда блок раскрыт.
  if(!unit.hideMoney&&isOpen(state.branches,'more:volume')){
   const route=id=>enqueue(routes.get(id)?.planOnly?'settlement':'trip',id);
   if(level==='task'){enqueue('estimate',unit.id);unit.links.forEach(l=>route(l.id))}
   if(level==='request'){
    unit.tasks.forEach(t=>{const x=details.get(t.id);if(!x)enqueue('task',t.id);else if(!x.error)enqueue('estimate',t.id)});
    unit.trips.forEach(t=>route(t.id));
   }
  }
  // «Выездная работа» выезда: скорость — по GPS-треку, грузим его один раз.
  if(level==='trip')enqueue('track',unit.id);
  if(level!=='trip'){
   host.querySelectorAll(routeKeys).forEach(el=>{
    const id=el.dataset.tree.split(':')[1];
    enqueue(routes.get(id)?.planOnly?'settlement':'trip',id);
   });
  }
  if(restore!=null&&host.offsetWidth){
   const box=scroller();
   if(box)box.scrollTop=restore;
   if(!inFlight.size)restore=null;
  }
  if(restore==null)remember();
 }

 function schedule(){
  if(!frame&&!destroyed)frame=requestAnimationFrame(()=>{frame=0;paint()});
 }

 // Only visible request tasks need their full estimates. Only an opened
 // journey needs its path. Deduplicate within a single snapshot, with bounded
 // concurrency and a separate retry path for each failed child.
 function enqueue(kind,id){
  const cache=kind==='task'?details:kind==='estimate'?estimates:kind==='track'?tracks:routes,key=kind+':'+id;
  if(!id||destroyed||(kind!=='settlement'&&cache.has(id))||inFlight.has(key))return;
  inFlight.add(key);
  queue.push({kind,id,key,cache,snapshot:version});
  drain();
 }
 function drain(){
  while(!destroyed&&active<3&&queue.length){
   const job=queue.shift();
   active++;
   resolveChild(job).finally(()=>{active--;drain()});
  }
 }
 async function resolveChild({kind,id,key,cache,snapshot}){
  try{
   let child;
   if(kind==='task'){
    const view=await request(db,'fin_task_economics_view',{p_task_id:id});
    if(!view||view.task_id!==id)throw Error('Нет данных задания');
    if(destroyed||snapshot!==version)return;
    if(level==='period')child=builders.task(view);
    else{
     const summary=unit.tasks.find(t=>t.id===id);
     child=requestTask(summary,builders.task(view));
     if(child.adjustment)enqueue('estimate',id);
    }
   }else if(kind==='estimate'){
    const estimate=await request(db,'fin_task_view',{p_task_id:id});
    if(destroyed||snapshot!==version)return;
    const task=level==='task'?unit:details.get(id);
    const sources=new Set();
    // Гарантия работы — по существующим условиям (terms) из сметы задания.
    for(const w of estimate?.works||[]){
     const job=task.jobs.find(j=>j.id===w.id);
     if(job)job.warranty=!!w.terms?.warranty;
     if(w.carry_from==null)continue;
     if(job){job.carryFrom=w.carry_from;sources.add(w.carry_from)}
    }
    task.warrantyKnown=true;
    child=[...sources];
    // Carry links are optional metadata and never alter monetary amounts.
    if(level==='request'){
     for(const from of sources){
      const origin=unit.tasks.find(t=>String(t.number)===String(from));
      if(!origin||origin.id===id)continue;
      (task.related??=[]).push({from:true,id:origin.id,number:origin.number});
      (origin.related??=[]).push({id,number:task.number});
     }
    }
   }else if(kind==='track'){
    const {data,error}=await db.from('trip_tracks').select('data').eq('trip_id',id).maybeSingle();
    if(error)throw error;
    const segments=data?.data?.segments||[];
    child=segments.length?trackMotion(segments):{km:0,hours:0,none:true};
   }else if(kind==='settlement'){
    const plan=cache.get(id).planOnly;
    const fact=await request(db,'fin_trip_fact_view',{p_trip_id:id});
    child=builders.trip(plan,fact);
   }else{
    const plan=await request(db,'fin_trip_view',{p_trip_id:id});
    if(!plan)throw Error('Нет данных маршрута');
    child=builders.trip(plan,null);
    const l=level==='task'?unit.links.find(t=>t.id===id):unit.trips.find(t=>t.id===id);
    if(l?.accepted)child.planOnly=plan;
   }
   if(!destroyed&&snapshot===version)cache.set(id,child);
  }catch{
   if(!destroyed&&snapshot===version){
    if(kind==='settlement')delete cache.get(id).planOnly;
    else cache.set(id,{error:true});
   }
  }finally{
   if(!destroyed&&snapshot===version){inFlight.delete(key);schedule()}
  }
 }

 async function load(){
  if(destroyed)return;
  const snapshot=++version;
  inFlight.clear();queue.length=0;
  observer?.disconnect();
  if(frame){globalThis.cancelAnimationFrame(frame);frame=0}
  if(!unit)host.innerHTML='<div class="shim" role="status" aria-label="Загрузка план-факта"></div>';
  host.setAttribute('aria-busy','true');
  try{
   // Время событий графика по заявкам (этап 3а) — дополнение: без него план-факт показывается как раньше.
   const events=args=>request(db,'fin_event_costs',args).catch(()=>null);
   const people=options.people?.length?options.people:null;
   const result=level==='period'?await Promise.all([request(db,'fin_period_finance',{p_from:options.from,p_to:options.to,p_engineer_ids:people}),
    events({p_job_id:null,p_from:options.from,p_to:options.to,p_people:people})]):
    level==='trip'?await Promise.all([
    request(db,'fin_trip_view',{p_trip_id:tripId}),request(db,'fin_trip_fact_view',{p_trip_id:tripId})
   ]):level==='task'?[await request(db,'fin_task_economics_view',{p_task_id:taskId})]:
    await Promise.all([request(db,'fin_request_view',{p_job_id:jobId}),events({p_job_id:jobId})]);
   if(destroyed||snapshot!==version)return;
   if(level==='trip'?!result.some(Boolean):!result[0]){
    unit=null;unmountCharts?.();unmountCharts=null;host.innerHTML=empty('План-факт пока не рассчитан.');return null;
   }
   const first=!unit;
   unit=build(...result);
   if(first)state=initial(unit,{...options,remembered:last?.state});
   host.removeAttribute('aria-busy');
   details.clear();routes.clear();estimates.clear();tracks.clear();paint();
   return result[0];
  }catch(e){
   if(destroyed||snapshot!==version)return;
   unit=null;unmountCharts?.();unmountCharts=null;
   host.innerHTML=`<p class="fin-pf-error" role="alert">Не удалось загрузить план-факт. ${esc(parseFinError(e).message)}</p><button type="button" class="btn" data-tree="reload">Повторить</button>`;
   return null;
  }finally{
   if(!destroyed&&snapshot===version)host.removeAttribute('aria-busy');
  }
 }

 function run(key,el){
  const [action,value]=key.split(':');
  if(action==='reload')return load();
  if(!unit)return;
  if(action==='income'){
   if(level!=='trip'||unit.hideMoney||!unit.accepted||unit.incomeLocked)return;
   return builders.income(options,unit,async()=>{
    if(destroyed)return;
    await load();
    if(!destroyed){button('income')?.focus({preventScroll:true});options.onSaved?.()}
   });
  }
  if(action==='gps')return options.onOpenGps?.(value);
  if(action==='accept')return options.onOpenFact?.(value);
  if(action==='pick'){
   const gps=value==='gps';
   const rows=gps?(level==='task'?unit.links:unit.trips).filter(canReview):
    unit.tasks.map(t=>details.get(t.id)?.jobs?details.get(t.id):{...t,id:t.id||t.task_id}).filter(canAccept);
   const action=gps?options.onOpenGps:options.onOpenFact;
   if(rows.length===1)action?.(rows[0].id);
   else if(rows.length)choose(root,gps,rows,action);
   return;
  }
  if(action==='retryTask'||action==='retryTrip'){
   const task=action==='retryTask';
   (task?details:routes).delete(value);
   enqueue(task?'task':'trip',value);
  }
  if(action==='overspend'){
   restore=null;
   state=openKeys(state,(el.dataset.keys||'').split(' ').filter(Boolean));
   paint('overspend');
   host.querySelector('.pg-row.hot')?.scrollIntoView({block:'center',behavior:'instant'});
   return;
  }
  const old=el.getBoundingClientRect().top;
  restore=null;
  state=treeAction(state,key);
  const next=action==='related'?key.replace('related:','entry:'):key;
  paint(next);
  const target=button(next);
  if(!target)return;
  if(action==='related'){
   target.scrollIntoView({block:'center',behavior:'instant'});
  }else if(Math.abs(old-target.getBoundingClientRect().top)>50){
   target.scrollIntoView({block:'nearest',behavior:'instant'});
  }
 }

 host.onclick=e=>{
  const a=e.target.closest('a');
  if(a){
   if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
   remember();
   const d=a.dataset;
   const [fn,args]=d.finOpenTask?[options.onOpenTask,[d.finOpenTask,{fromTrip:tripId,metric:state.metric,inherit:level==='request'?state:null}]]:
    d.finOpenTrip?[options.onOpenTrip,[d.finOpenTrip,{fromTask:d.sourceTask,metric:state.metric}]]:
    d.finOpenWork?[options.onOpenWork,[d.finOpenWork,d.task]]:
    d.finOpenJob?[options.onOpenJob,[d.finOpenJob]]:[null];
   if(fn){e.preventDefault();fn(...args)}
   return;
  }
  const el=e.target.closest('button[data-tree]');
  if(el&&!el.disabled)run(el.dataset.tree,el);
 };
 host.onkeydown=e=>{
  // Esc, закрывший подсказку графика, не сворачивает раздел.
  if(e.key!=='Escape'||!state||e.defaultPrevented)return;
  const own=e.target.closest('[data-tree][aria-expanded=true]');
  const parent=e.target.closest('.pf-children');
  const trigger=own||parent?.previousElementSibling?.closest('[aria-expanded=true]')||
   (parent&&[...host.querySelectorAll('[aria-expanded=true]')].find(b=>b.getAttribute('aria-controls')===parent.id))||
   [...host.querySelectorAll('[data-tree][aria-expanded=true]')].at(-1);
  if(trigger){e.preventDefault();e.stopPropagation();trigger.click()}
 };
 root.ownerDocument.fonts?.ready.then(()=>{if(!destroyed)fitAmounts(host)});
 return {load,period:()=>level==='period'?unit?.fin:null,act(key){if(unit&&state)run(key,host)},destroy(){
  root.ownerDocument.removeEventListener('scroll',onScroll,true);
  destroyed=true;version++;queue.length=0;
  observer?.disconnect();widthObserver?.disconnect();unmountCharts?.();
  if(frame)globalThis.cancelAnimationFrame(frame);
  root.querySelectorAll('.pf-dialog[open]').forEach(d=>d.close());
  host.remove();
 }};
}
