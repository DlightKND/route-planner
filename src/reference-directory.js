// Клиенты (02.01.2027): клиенты → объекты → техника → сервисная история.
//
// Клиент — организация (public.customers). Объект — место на карте
// (public.clients: заявки, техника и маршруты ссылаются на неё). Техника стоит
// на объекте. Сервисная история техники собирается из заявок на неё, их заданий,
// работ с нормой и фактом и замеров моточасов. Список клиентов — на шаблоне раздела
// диспетчера, история — деревом в виде план-факта.

import { fetchTaskSummaries } from './fin/task-estimate.js';
import {jobCode,orderCode} from './entity-codes.js';
import {badge,counted,recHTML,valueHTML} from './dispatcher/section.js';
import {createDirectoryList,byDesc,byText,thenBy,hit} from './directory/list.js';
import {treeHTML,treeTag,wireTree,branchKeys} from './directory/tree.js';
import {diffText,hoursText,serviceTag} from './customer-page.js';
const JOB_STATUS={open:['Открыта','info'],planned:['Запланирована','info'],in_progress:['В работе','warning'],done:['Закрыта','success'],cancelled:['Отменена','neutral']};
const ORDER_STATUS={draft:['Черновик','neutral'],assigned:['Назначено','info'],in_progress:['В работе','warning'],paused:['На паузе','neutral'],review:['На проверке','warning'],completed:['Выполнено','success'],done:['Выполнено','success'],closed:['Закрыто','success'],cancelled:['Отменено','neutral']};
const num=v=>{const n=Number(v);return Number.isFinite(n)?String(Math.round(n*100)/100).replace('.',','):'—';};
const dateText=v=>{if(!v)return '';const d=new Date(String(v).length<=10?v+'T12:00:00':v);return Number.isNaN(d.getTime())?String(v):d.toLocaleDateString('ru-RU',{day:'2-digit',month:'2-digit',year:'numeric'});};
const dayKey=v=>String(v||'').slice(0,10);
const CUSTOMER_FORMS=['клиент','клиента','клиентов'];
const planOf=w=>w.plan_man_hours??w.norm_hours??null,factOf=w=>w.fact_man_hours??null;
const total=(rows,get)=>rows.reduce((s,r)=>{const v=get(r);return v==null?s:(s??0)+Number(v);},null);

export function createReferenceDirectory(ctx){
 const {esc,$}=ctx;
 // Клиент Supabase появляется после входа — берём его в момент запроса.
 const sb={from:t=>ctx.db().from(t),rpc:(n,a)=>ctx.db().rpc(n,a)};
 let customers=[],customersError=null,customersLoaded=false,customerEditId=null,eqCardId=null,historyToken=0;

 const points=()=>(ctx.points()||[]).filter(p=>!p.is_base&&!p.deleted_at);
 const equipment=()=>Object.values(ctx.eqByPoint()||{}).flat().filter(e=>!e.deleted_at);
 const customerOf=point=>customers.find(c=>c.id===point?.customer_id)||null;
 const pointsOf=id=>points().filter(p=>p.customer_id===id);
 const eqOf=pointIds=>equipment().filter(e=>pointIds.includes(e.client_id));
 const eqLabel=e=>[e.model||'Техника',e.serial?'№ '+e.serial:''].filter(Boolean).join(' · ');
 const warrantyUntil=e=>{if(e.factory_warranty_until)return e.factory_warranty_until;const m=(ctx.models()||[]).find(x=>x.id===e.model_id);if(!m?.warranty_months||!e.installed_on)return null;const d=new Date(e.installed_on+'T12:00:00');d.setMonth(d.getMonth()+Number(m.warranty_months));return d.toISOString().slice(0,10);};

 async function loadCustomers(){
  const {data,error}=await sb.from('customers').select('*').is('deleted_at',null).order('name');
  if(error){customersError=error;customersLoaded=false;throw error;}
  customers=data||[];customersError=null;customersLoaded=true;return customers;
 }
 async function ensureCustomers(){if(!customersLoaded)await loadCustomers();return customers;}

 // ---------- Клиенты ----------
 // Список клиентов — вход в страницу клиента. Объекты и техника живут на ней,
 // а здесь видно главное: сколько объектов и техники, открытые заявки, ТО, пробелы в данных.
 const NONE='none';
 function customerRows(){
  const all=points();
  const row=(c,pts)=>{const eqs=eqOf(pts.map(p=>p.id)),plans=eqs.map(e=>ctx.forecast(e)).filter(Boolean);
   const visits=eqs.map(e=>e.last_visit).filter(Boolean).sort();
   const open=pts.reduce((n,p)=>n+((ctx.stats(p.id)?.open)||0),0);
   return {...c,pts,eqs,points:pts.length,equipment:eqs.length,open,overdue:plans.filter(f=>f.state==='overdue').length,soon:plans.filter(f=>f.state==='soon').length,
    noModel:eqs.filter(e=>!e.model_id).length,visit:visits.at(-1)||null};};
  const rows=customers.map(c=>row(c,pointsOf(c.id)));
  const loose=all.filter(p=>!p.customer_id||!customers.some(c=>c.id===p.customer_id));
  if(loose.length)rows.push(row({id:NONE,name:'Объекты без клиента',legal_name:'',none:true},loose));
  return rows;
 }
 // Поиск: по клиенту, а если совпало в технике или объекте — строка подсказывает, где.
 const own=(c,q)=>hit(q,c.name,c.legal_name,c.tax_id,c.phone,c.contact_person);
 const matchOf=(c,q)=>{if(!q||own(c,q))return '';const e=c.eqs.find(x=>hit(q,x.model,x.serial,x.kind));if(e)return 'найдено в технике: '+eqLabel(e);const p=c.pts.find(x=>hit(q,x.name,x.address));return p?'найдено в объектах: '+p.name:'';};
 let customerList=null;
 const list=()=>customerList||=createDirectoryList({section:$('catCustomers'),key:'customers',label:'Клиенты',forms:CUSTOMER_FORMS,
  chips:[{key:'open',label:'С открытыми заявками',test:c=>c.open>0},{key:'due',label:'Пора на ТО',tone:'warning',test:c=>c.overdue+c.soon>0},
   {key:'nomodel',label:'Техника без модели',tone:'warning',test:c=>c.noModel>0},{key:'notax',label:'Без ЕДРПОУ',test:c=>!c.none&&!String(c.tax_id||'').trim()}],
  sorts:[{key:'attention',label:'требует внимания',compare:thenBy(byDesc(c=>c.overdue),byDesc(c=>c.open),byDesc(c=>c.soon),byText(c=>c.name))},
   {key:'name',label:'по названию',compare:thenBy((a,b)=>(a.none?1:0)-(b.none?1:0),byText(c=>c.name))},
   {key:'visit',label:'недавний визит',compare:thenBy(byDesc(c=>c.visit),byText(c=>c.name))},
   {key:'equipment',label:'больше техники',compare:thenBy(byDesc(c=>c.equipment),byText(c=>c.name))}],
  search:(c,q)=>own(c,q)||!!matchOf(c,q),
  columns:[{label:'Клиент'},{label:'Объекты и техника',cls:'dp-c-nowrap'},{label:'Заявки',cls:'dp-c-state'},{label:'ТО'},{label:'Последний визит',cls:'dp-c-nowrap'}],
  row:c=>{const q=($('custSearch')?.value||'').trim().toLocaleLowerCase('ru'),match=matchOf(c,q);
   const sub=match?match:c.none?'ещё не привязаны к клиенту':[c.legal_name&&c.legal_name!==c.name?c.legal_name:'',c.tax_id?'ЕДРПОУ '+c.tax_id:''].filter(Boolean).join(' · ');
   const service=c.overdue?badge('Просрочено у '+c.overdue,'danger'):c.soon?badge('Скоро у '+c.soon,'warning'):c.equipment?'<span class="dp-dim">в срок</span>':'<span class="dp-dim">—</span>';
   return {id:c.id,cells:[recHTML({title:c.name,open:`data-cust-open="${esc(c.id)}"`,sub:esc(sub)}),valueHTML(counted(c.points,['объект','объекта','объектов'])+' · '+c.equipment+' ед.',c.noModel?c.noModel+' без модели':''),
    c.open?badge(counted(c.open,['открыта','открыты','открыто']),'info'):'<span class="dp-dim">нет</span>',service,valueHTML(c.visit?dateText(c.visit):'не было')],
    meta:[counted(c.points,['объект','объекта','объектов'])+' · '+c.equipment+' ед.',c.open?counted(c.open,['заявка','заявки','заявок']):'',c.overdue?'ТО просрочено у '+c.overdue:c.soon?'ТО скоро у '+c.soon:''].filter(Boolean).join(' · ')};},
  summary:rows=>{const real=rows.filter(r=>!r.none),open=real.filter(r=>r.open>0).length;return [counted(real.length,CUSTOMER_FORMS),open?open+' с открытыми заявками':''].filter(Boolean).join(' · ');},
  none:{title:'Клиентов пока нет',text:'Добавьте первого клиента кнопкой «Клиент».'},notFound:'Клиенты не найдены',
  open:id=>openCustomer(id)});
 async function renderCustomers(){
  const box=$('custList');if(!box)return;
  try{await ensureCustomers();}catch(e){ctx.listLoadError(box,e,renderCustomers);return;}
  if($('custAdd'))$('custAdd').hidden=!ctx.canWrite();
  list().render(customerRows());
 }

 // Новый клиент заводится в окне; дальше — его страница.
 function fillCustomer(){
  for(const id of ['custName','custLegal','custTax','custPhone','custEmail','custContact','custNotes'])$(id).value='';
  $('custErr').textContent='';
 }
 async function openCustomer(id){
  if(id)return ctx.openCustomerPage(id);
  if(!ctx.canWrite())return;
  try{await ensureCustomers();}catch(e){ctx.notify('Клиенты недоступны: '+e.message,'err');return;}
  fillCustomer();$('custTitle').textContent='Новый клиент';
  $('custOverlay').classList.add('on');ctx.markClean?.('custOverlay');$('custName').focus();
 }
 function closeCustomer(){$('custOverlay').classList.remove('on');}
 async function saveCustomer(){
  const rec={name:$('custName').value.trim(),legal_name:$('custLegal').value.trim(),tax_id:$('custTax').value.trim(),phone:$('custPhone').value.trim(),email:$('custEmail').value.trim(),contact_person:$('custContact').value.trim(),notes:$('custNotes').value.trim()};
  if(!rec.name){$('custErr').textContent='Укажите название клиента.';$('custName').focus();return;}
  if(customers.some(c=>c.name.trim().toLowerCase()===rec.name.toLowerCase())){$('custErr').textContent='Клиент с таким названием уже есть.';return;}
  $('custSave').disabled=true;
  const res=await sb.from('customers').insert(rec).select('*').single();
  $('custSave').disabled=false;
  if(res.error){$('custErr').textContent='Ошибка: '+res.error.message;return;}
  await loadCustomers();ctx.markClean?.('custOverlay');closeCustomer();ctx.showToast('Клиент добавлен');
  if(res.data?.id)await ctx.openCustomerPage(res.data.id);else renderCustomers();
 }
 async function deleteCustomer(id){
  const c=customers.find(x=>x.id===id);if(!c)return false;
  const n=pointsOf(id).length;
  if(n){ctx.notify('Удалить нельзя: у клиента '+n+' '+ctx.plural(n,'объект','объекта','объектов')+'. Перенесите их другому клиенту или отвяжите.','err');return false;}
  if(!await ctx.confirmDialog('«'+c.name+'» пропадёт из списка клиентов. Сразу после удаления его можно вернуть.',{title:'Удалить клиента?',danger:true,okText:'Удалить клиента'}))return false;
  const {error}=await sb.rpc('soft_delete_customer',{p_id:id});if(error){ctx.notify('Ошибка: '+error.message,'err');return false;}
  await loadCustomers();renderCustomers();
  ctx.undoToast('Клиент удалён',async()=>{const {error:e2}=await sb.from('customers').update({deleted_at:null}).eq('id',id);if(e2){ctx.notify(e2.message,'err');return;}await loadCustomers();renderCustomers();ctx.showToast('Восстановлено');});
  return true;
 }

 // Карточка техники: факты, ТО (следующее, источник, замер), сервисная история деревом.
 // «Следующее ТО-1 при 1250 мч · просрочено 4 дн · темп по сменам»: уровень, отметка моточасов, срок и откуда он.
 const nextService=f=>{if(!f)return '';
  const what=[f.level?.name||'ТО',f.dueHours!=null?'при '+num(Math.round(f.dueHours))+' мч':''].filter(Boolean).join(' ');
  const when=f.days==null?'':f.days<0?'просрочено '+(-f.days)+' дн':f.days===0?'сегодня':dateText(f.dueDate)+(f.state==='soon'?' · через '+f.days+' дн':'');
  const src=f.byCalendar?'по сроку':f.src==='estimate'?'оценка по сменам':f.src==='shift'?'темп по сменам':'';
  return ['Следующее '+what,when,src].filter(Boolean).join(' · ');};
 async function openEquipmentCard(id){
  const e=equipment().find(x=>x.id===id);if(!e)return;
  eqCardId=id;
  const p=(ctx.points()||[]).find(x=>x.id===e.client_id),c=customerOf(p),w=warrantyUntil(e),model=(ctx.models()||[]).find(m=>m.id===e.model_id),f=ctx.forecast(e),t=serviceTag(f);
  $('eqCardTitle').textContent=e.model||'Техника';
  $('eqCardSub').textContent=[e.serial||'без серийного №',model?.kind||e.kind,c?.name].filter(Boolean).join(' · ');
  $('eqCardFacts').innerHTML=[
   ['Объект',p?'<button type="button" class="dp-link" data-eqcard-point="'+esc(p.id)+'">'+esc(p.name)+'</button>':'—',true],
   ['Клиент',c?'<button type="button" class="dp-link" data-eqcard-customer="'+esc(c.id)+'">'+esc(c.name)+'</button>':'без клиента',!!c],
   ['Установлена',dateText(e.installed_on)||'не указано'],['Гарантия до',dateText(w)||(model?.warranty_months&&!e.installed_on?model.warranty_months+' мес · нужна дата установки':'—')],
   ['Моточасы',f?.nowMh!=null?'≈ '+num(Math.round(f.nowMh))+' мч':'замеров нет'],['Последний визит',dateText(e.last_visit)||'—']
  ].map(([k,v,html])=>'<div><dt>'+esc(k)+'</dt><dd'+(String(v).startsWith('не указ')||v==='замеров нет'?' class="is-miss"':'')+'>'+(html?v:esc(v))+'</dd></div>').join('');
  const plan=f?.plan?.length?f.plan.map(l=>l.name+' · '+num(l.interval_hours)+' мч'+(l.interval_months?' / '+l.interval_months+' мес':'')).join(', '):model?(+model.service_interval_hours>0?'каждые '+num(model.service_interval_hours)+' мч':'интервал ТО у модели не задан'):'модели из каталога нет — ТО не посчитать';
  $('eqCardServiceBody').innerHTML='<div class="eqc-state">'+badge(t.text,t.tone)+'<span>'+esc(nextService(f)||t.note||'Следующее ТО не посчитать: нет данных.')+'</span></div>'
   +'<p class="eqc-plan">'+esc('План: '+plan+' · последнее ТО — '+(dateText(e.last_service)||'не было'))+'</p>'
   +(f?.src==='estimate'&&!f?.nowMh?'<p class="eqc-hint">Замеров моточасов нет: дата — оценка по сменам. Внесите замер — дата станет точной.</p>':'')
   +(ctx.canWrite()?'<div class="eqc-acts"><button type="button" class="btn sm" id="eqCardReading">Внести замер</button></div>':'');
  $('eqCardFacts').querySelector('[data-eqcard-point]')?.addEventListener('click',()=>{closeEquipmentCard();ctx.openPoint(p.id);});
  $('eqCardFacts').querySelector('[data-eqcard-customer]')?.addEventListener('click',()=>{closeEquipmentCard();openCustomer(c.id);});
  $('eqCardReading')?.addEventListener('click',async()=>{if(await ctx.addReading?.(e.id))openEquipmentCard(e.id);});
  $('eqCardEdit').hidden=!ctx.canWrite();$('eqCardJob').hidden=!ctx.canWrite()||!f;if($('eqCardService'))$('eqCardService').hidden=!ctx.canWrite();
  $('eqCardHistory').innerHTML='<p class="eqc-hint" role="status">Загружаем историю…</p>';
  $('eqCardOverlay').classList.add('on');
  await paintHistory(e);
 }
 function closeEquipmentCard(){$('eqCardOverlay').classList.remove('on');}

 async function loadHistory(e){
  const jobsRes=await sb.from('jobs').select('id,number,code,status,scheduled_date,due_date,created_at,notes,deleted_at').eq('equipment_id',e.id).is('deleted_at',null).order('created_at',{ascending:false});
  if(jobsRes.error)throw jobsRes.error;
  const jobs=jobsRes.data||[],ids=jobs.map(j=>j.id);
  const [orders,visits,readings]=await Promise.all([
   ids.length?sb.from('service_orders').select('id,number,code,status,date_from,date_to,job_id').in('job_id',ids):{data:[]},
   ids.length?sb.from('job_visits').select('job_id,started_at,ended_at').in('job_id',ids):{data:[]},
   sb.from('equipment_readings').select('taken_on,moto_hours,kind,note,job_id,maintenance_level_id').eq('equipment_id',e.id)
  ]);
  for(const r of [orders,visits,readings])if(r.error)throw r.error;
  const orderRows=orders.data||[];
  if(orderRows.length&&ctx.role?.()!=='logist'){
   try{
    const summaries=await fetchTaskSummaries(ctx.db(),orderRows.map(o=>o.id));
    for(const o of orderRows)o.fin_summary=summaries.get(o.id)||null;
   }catch(err){console.warn('eqHistory fin_task_summaries:',err);}
  }
  return {jobs,orders:orderRows,visits:visits.data||[],readings:readings.data||[]};
 }
 // Одна запись истории — одна заявка: когда была, что сделали, что поставили.
 // Замеры без заявки идут отдельными строками.
 function historyEntries({jobs,orders,visits,readings}){
  const entries=jobs.map(j=>{
   const own=orders.filter(o=>o.job_id===j.id);
   const seen=visits.filter(v=>v.job_id===j.id).map(v=>v.started_at).filter(Boolean).sort();
   const when=seen[0]||own.map(o=>o.date_from).filter(Boolean).sort()[0]||j.scheduled_date||j.created_at;
   const works=own.flatMap(o=>o.fin_summary?.works||[]),parts=own.flatMap(o=>o.fin_summary?.materials||[]);
   return {kind:'job',when:dayKey(when),job:j,orders:own,works,parts,readings:readings.filter(r=>r.job_id===j.id),visits:seen.length};
  });
  for(const r of readings.filter(r=>!r.job_id||!jobs.some(j=>j.id===r.job_id)))entries.push({kind:'reading',when:dayKey(r.taken_on),reading:r});
  return entries.sort((a,b)=>String(b.when).localeCompare(String(a.when)));
 }
 const readingTitle=r=>r.kind==='service'?(ctx.levelName?.(r.maintenance_level_id)||'ТО')+' · '+num(r.moto_hours)+' мч':'Замер моточасов: '+num(r.moto_hours)+' мч';
 // Сервисная история деревом: заявка → задание → работа с нормой, фактом и «±»; замеры — своими строками.
 let historyOpen=new Set(),historyNodes=[];
 const hours=(plan,fact)=>{const d=diffText(plan,fact);return [plan==null?'<span class="dt-none">—</span>':'<span class="dt-dim">'+esc(num(plan))+'</span>',fact==null?'<span class="dt-none">—</span>':'<b>'+esc(hoursText(fact))+'</b>',d.text?'<span class="dt-'+(d.tone||'dim')+'">'+esc(d.text)+'</span>':'<span class="dt-none">—</span>'];};
 function historyTree(entries){
  return entries.map((x,i)=>{
   if(x.kind==='reading')return {key:'r:'+i,title:readingTitle(x.reading),sub:[dateText(x.when),x.reading.note].filter(Boolean).join(' · '),cls:'is-reading',cells:['','','']};
   const j=x.job,[l,tone]=JOB_STATUS[j.status]||[j.status||'','neutral'],works=x.orders.flatMap(o=>(o.fin_summary?.works||[]).filter(w=>w.status!=='voided'));
   return {key:'j:'+j.id,no:jobCode(j),title:j.title||'Без названия',attr:'data-eqhist-job="'+esc(j.id)+'"',arrow:true,tag:treeTag(l,tone),sub:[dateText(x.when),x.visits?counted(x.visits,['визит','визита','визитов']):''].filter(Boolean).join(' · '),
    cells:hours(works.length?total(works,planOf):null,works.length?total(works,factOf):null),
    children:[...x.orders.map(o=>{const [ol,ot]=ORDER_STATUS[o.status]||[o.status,'neutral'],ws=(o.fin_summary?.works||[]).filter(w=>w.status!=='voided');
     return {key:'o:'+o.id,no:orderCode(o),title:o.title||'Задание',tag:treeTag(ol,ot),sub:[dateText(o.date_to||o.date_from),ws.length?'':'работ нет'].filter(Boolean).join(' · '),cells:hours(ws.length?total(ws,planOf):null,ws.length?total(ws,factOf):null),
      children:ws.map((w,k)=>({key:'w:'+o.id+':'+k,title:w.title||'Работа',sub:w.status==='done'?'выполнена':'',cells:hours(planOf(w),factOf(w))}))};}),
     ...x.readings.map((r,k)=>({key:'jr:'+j.id+':'+k,title:readingTitle(r),sub:dateText(r.taken_on),cls:'is-reading',cells:['','','']}))]};
  });
 }
 function paintHistoryTree(){
  const box=$('eqCardHistory');
  box.innerHTML=treeHTML({label:'Сервисная история техники',title:'Сервисная история',nameLabel:'Заявка / задание / работа',columns:[{label:'Норма, нормо-ч',cls:'dt-c-num'},{label:'Факт, чел·ч',cls:'dt-c-num'},{label:'±',cls:'dt-c-num'}],nodes:historyNodes,open:historyOpen});
  box.querySelectorAll('[data-eqhist-job]').forEach(b=>b.onclick=()=>{closeEquipmentCard();ctx.openJob(b.dataset.eqhistJob);});
 }
 async function paintHistory(e){
  const token=++historyToken,box=$('eqCardHistory');
  let data;try{data=await loadHistory(e);}catch(err){if(token===historyToken)box.innerHTML='<p class="eqc-error" role="alert">История не загрузилась: '+esc(err.message||'нет связи')+'</p>';return;}
  if(token!==historyToken||eqCardId!==e.id)return;
  const entries=historyEntries(data);
  if(!entries.length){box.innerHTML='<div class="dp-empty"><strong>Истории пока нет</strong><p>Заявок и замеров по этой технике ещё не было.</p></div>';return;}
  historyNodes=historyTree(entries);historyOpen=new Set(historyNodes.slice(0,1).flatMap(n=>[n.key,...(n.children||[]).slice(0,1).map(c=>c.key)]));
  paintHistoryTree();
  wireTree(box,{open:{has:k=>historyOpen.has(k),add:k=>historyOpen.add(k),delete:k=>historyOpen.delete(k),clear:()=>historyOpen.clear()},keys:()=>branchKeys(historyNodes),paint:paintHistoryTree});
 }

 // ---------- Клиент в окне точки ----------
 // Список клиентов для окна точки на карте: выбранный, «без клиента» и
 // «новый клиент с названием точки» для только что поставленной точки.
 async function customerOptions(select,{selected=null,offerNew=false}={}){
  if(!select)return;
  try{await ensureCustomers();}catch{select.innerHTML='<option value="">— клиенты недоступны —</option>';select.disabled=true;return;}
  select.disabled=false;
  select.innerHTML=(offerNew?'<option value="__new">+ Новый клиент с названием объекта</option>':'')+'<option value="">— без клиента —</option>'
   +customers.map(c=>'<option value="'+esc(c.id)+'">'+esc(c.name)+'</option>').join('');
  select.value=selected||(offerNew?'__new':'');
 }
 // Значение поля → id клиента; «новый» создаётся здесь же.
 async function resolveCustomer(value,name){
  if(value!=='__new')return value||null;
  const existing=customers.find(c=>c.name.trim().toLowerCase()===String(name||'').trim().toLowerCase());if(existing)return existing.id;
  const {data,error}=await sb.from('customers').insert({name:String(name||'').trim()||'Без названия'}).select('id').single();
  if(error)throw error;await loadCustomers();return data.id;
 }

 // ---------- wiring ----------
 $('custAdd')&&($('custAdd').onclick=()=>openCustomer(null));
 $('custSave').onclick=saveCustomer;
 $('custCancel').onclick=closeCustomer;
 $('custSearch')&&($('custSearch').oninput=renderCustomers);
 $('eqCardEdit').onclick=()=>{const e=equipment().find(x=>x.id===eqCardId);if(!e)return;closeEquipmentCard();ctx.editEquipment(e.client_id,e.id);};
 $('eqCardService').onclick=async()=>{const e=equipment().find(x=>x.id===eqCardId);if(!e)return;if(await ctx.recordService(e))openEquipmentCard(e.id);};
 $('eqCardJob').onclick=()=>{const e=equipment().find(x=>x.id===eqCardId);if(!e)return;closeEquipmentCard();ctx.newMaintenanceJob(e.client_id,e.id);};

 return {loadCustomers,ensureCustomers,renderCustomers,openCustomer,deleteCustomer,openEquipmentCard,customerOptions,resolveCustomer,warrantyUntil,customers:()=>customers,historyEntries,setQuick:key=>list().setChip(key)};
}
