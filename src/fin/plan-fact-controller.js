import {esc,empty} from './plan-fact-ui.js';
import {parseFinError} from './errors.js';
import {canAccept,canReview,requestTask} from './plan-fact-data.js';
import {initialTree,renderTree} from './plan-fact-tree.js';

const closed={group:null,entry:null,branch:null,circle:null};
const toggle=(list,key)=>list.includes(key)?list.filter(n=>n!==key):[...list,key];

export function treeAction(state,key){
 const [action,value,source]=key.split(':');
 const s=state;
 switch(action){
  case 'metric':return {...s,metric:Number(value)};
  case 'more':return {...s,expanded:toggle(s.expanded,value)};
  case 'expand':return {...s,opened:toggle(s.opened,value),circle:s.circle?.endsWith(':'+value)?null:s.circle};
  case 'branch':return {...s,...closed,branch:s.branch===value?null:value};
  case 'group':return {...s,group:s.group===value?null:value,entry:null};
  case 'entry':return {...s,entry:s.entry===Number(value)?null:Number(value)};
  case 'related':return {...s,group:value,entry:Number(source)};
  case 'circle':{
   const circle=value+':'+source;
   return {...s,...closed,circle:s.circle===circle?null:circle};
  }
  case 'reset':return {...s,...closed,expanded:[],opened:[]};
  default:return s;
 }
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
   <div class="pf-options">${rows.map((r,i)=>`<button type="button" data-choice="${i}"><b>${gps?'Выезд':'Задание'} №${esc(r.number)}</b><span>${esc(gps?r.vehicle||r.date_from:r.title)}</span></button>`).join('')}</div>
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

export function mountTree(options,level,build,builders={}){
 const {db,root,jobId,taskId,tripId}=options;
 const host=root.ownerDocument.createElement('div');
 host.className='pf-host';
 root.replaceChildren(host);
 let version=0,unit,state,active=0,frame=0,resizeWidth=-1,destroyed=false;
 const details=new Map(),routes=new Map(),estimates=new Map(),queue=[],inFlight=new Set();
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

 function paint(focus){
  if(!unit||destroyed||host.hasAttribute('aria-busy'))return;
  const prev=root.ownerDocument.activeElement;
  const key=focus||prev?.dataset.tree;
  const keepFocus=focus||host.contains(prev);
  observer?.disconnect();
  host.innerHTML=renderTree(unit,state,{...options,details,routes,onOpenFact:options.onOpenFact||null});
  fitAmounts(host);
  if(keepFocus){
   const dest=button(key)||[...host.querySelectorAll('a')].find(a=>a.href===prev?.href)||button('metric:'+state.metric);
   dest?.focus({preventScroll:true});
  }
  if(level==='request'){
   host.querySelectorAll('[data-pf-pending]').forEach(el=>observer?observer.observe(el):enqueue('task',el.dataset.pfPending));
   if(state.expanded.includes('rides'))unit.trips.forEach(t=>enqueue('trip',t.id));
  }
  if(level==='task'&&state.group==='jobs')enqueue('estimate',unit.id);
  if(level!=='trip'&&state.circle){
   const id=state.circle.split(':')[0];
   // The request's trip list may already have loaded the plan, without
   // the reason for a correction. Fetch this only when a circle opens.
   if(routes.get(id)?.planOnly)enqueue('settlement',id);
   else enqueue('trip',id);
  }
 }

 function schedule(){
  if(!frame&&!destroyed)frame=requestAnimationFrame(()=>{frame=0;paint()});
 }

 // Only visible request tasks need their full estimates. Only an opened
 // journey needs its path. Deduplicate within a single snapshot, with bounded
 // concurrency and a separate retry path for each failed child.
 function enqueue(kind,id){
  const cache=kind==='task'?details:kind==='estimate'?estimates:routes,key=kind+':'+id;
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
    const summary=unit.tasks.find(t=>t.id===id);
    child=requestTask(summary,builders.task(view));
    if(child.adjustment)enqueue('estimate',id);
   }else if(kind==='estimate'){
    const estimate=await request(db,'fin_task_view',{p_task_id:id});
    if(destroyed||snapshot!==version)return;
    const task=level==='task'?unit:details.get(id);
    const sources=new Set();
    for(const w of estimate?.works||[]){
     if(w.carry_from==null)continue;
     const job=task.jobs.find(j=>j.id===w.id);
     if(job){job.carryFrom=w.carry_from;sources.add(w.carry_from)}
    }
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
   const result=level==='trip'?await Promise.all([
    request(db,'fin_trip_view',{p_trip_id:tripId}),request(db,'fin_trip_fact_view',{p_trip_id:tripId})
   ]):level==='task'?[await request(db,'fin_task_economics_view',{p_task_id:taskId})]:
    [await request(db,'fin_request_view',{p_job_id:jobId})];
   if(destroyed||snapshot!==version)return;
   if(!result.some(Boolean)){
    unit=null;host.innerHTML=empty('План-факт пока не рассчитан.');return null;
   }
   const first=!unit;
   unit=build(...result);
   if(first)state=initialTree(unit,options);
   else if(state.entry!=null)state={...state,entry:null};
   host.removeAttribute('aria-busy');
   details.clear();routes.clear();estimates.clear();paint();
   return result[0];
  }catch(e){
   if(destroyed||snapshot!==version)return;
   unit=null;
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
  const old=el.getBoundingClientRect().top;
  const previous=state;
  state=treeAction(state,key);
  const next=action==='related'?'entry:'+state.entry:action==='reset'?'metric:'+state.metric:key;
  paint(next);
  const target=button(next);
  if(!target)return;
  if(action==='related'||action==='reset'||(action==='circle'&&previous.branch)){
   target.scrollIntoView({block:'center',behavior:'instant'});
  }else if(Math.abs(old-target.getBoundingClientRect().top)>50){
   target.scrollIntoView({block:'nearest',behavior:'instant'});
  }
 }

 host.onclick=e=>{
  const a=e.target.closest('a');
  if(a){
   if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
   const d=a.dataset;
   const [fn,args]=d.finOpenTask?[options.onOpenTask,[d.finOpenTask,{fromTrip:tripId,metric:state.metric}]]:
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
  if(e.key!=='Escape'||!state)return;
  const {branch,entry,group,circle,expanded,opened}=state;
  const key=entry!=null?'entry:'+entry:group?'group:'+group:branch?'branch:'+branch:circle?'circle:'+circle:
   expanded.length?'more:'+expanded.at(-1):opened.length?'expand:'+opened.at(-1):null;
  if(key&&button(key)){e.preventDefault();e.stopPropagation();button(key).click()}
 };
 root.ownerDocument.fonts?.ready.then(()=>{if(!destroyed)fitAmounts(host)});
 return {load,destroy(){
  destroyed=true;version++;queue.length=0;
  observer?.disconnect();widthObserver?.disconnect();
  if(frame)globalThis.cancelAnimationFrame(frame);
  root.querySelectorAll('.pf-dialog[open]').forEach(d=>d.close());
  host.remove();
 }};
}
