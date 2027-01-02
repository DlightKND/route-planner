import {toggleAllButtons} from '../ui/branch-state.js';
import {assignMissing,workTracker,inspectWorks} from './equipment.js';
import {applySituation,clearSituation} from './situation.js';
import {esc} from './plan-fact-ui.js';
import {amount,versionLog,workflowDialog,when} from './linked-actions.js';

import {entityCode,jobCode,orderCode,tripCode} from '../entity-codes.js';
const labels={jobs:'Заявки',tasks:'Задания',works:'Работы',trips:'Выезды'};
const single={jobs:'Заявка',tasks:'Задание',works:'Работа',trips:'Выезд'};
const layout={job:['tasks','trips'],order:['jobs','works','trips'],trip:['jobs','tasks']};
const names={open:'Открыта',planned:'Запланировано',assigned:'Назначено',paused:'Приостановлено',
 review:'На приёмке',completed:'Закрыто',done:'Закрыто',cancelled:'Отменено',draft:'Черновик',in_progress:'В работе',finished:'На проверке',accepted:'Принят'};
const hue={in_progress:'blue',planned:'purple',assigned:'purple',paused:'orange',review:'orange',finished:'orange',
 completed:'green',done:'green',accepted:'green',cancelled:'red'};
const state=(key,row)=>key==='trips'&&row.accepted?'accepted':key==='trips'&&row.status==='done'?'finished':row.status;
const caption=(key,s)=>({trips:{in_progress:'В пути',planned:'Запланирован',assigned:'Назначен'},jobs:{done:'Закрыта',planned:'Запланирована'},works:{done:'Выполнено',planned:'В плане'}}[key]?.[s]||names[s]||'—');
const dot=s=>`<i class="lf-dot lf-${hue[s]||'gray'}"></i>`;
// Номер записи в обзоре связей: jobs — заявки, tasks — задания, trips — выезды.
const KIND={jobs:'job',tasks:'order',trips:'trip'};
const num=(key,r)=>{const code=entityCode(KIND[key],r);return code==='—'?'':esc(code);};
const title=(key,r)=>[num(key,r),esc(r.title)].filter(Boolean).join(' · ');
const date=s=>s?.slice(0,10).split('-').reverse().join('.');
const detail=(key,r)=>key==='trips'?date(r.detail):r.detail;

// Дата и «128 км» не переносятся посередине; диапазон дат переносится только у тире.
const nowrapDates=html=>html.replace(/\d{2}\.\d{2}\.\d{4}|\d[\d\s]*\s(?:км|чел·ч)/g,m=>`<span class="lf-nw">${m}</span>`);
function description(kind,x){
 const rows=kind==='order'?[['Ответственный',x.lead],['Объект',[x.client,x.machine].filter(Boolean).join(' · ')],['Плановый объём',amount(x.hours)+' чел·ч'],['Дата',x.from===x.to?date(x.from):[date(x.from),date(x.to)].filter(Boolean).join(' — ')]]:
 [['Транспорт',x.vehicle],['Команда',x.team],['Маршрут',x.km==null?'—':amount(x.km)+' км'],['Точки маршрута',x.points]];
 return `<div><h3>${kind==='order'?'Описание задания':'Описание выезда'}</h3><p>${esc(x.description||'Описание не указано')}</p></div>
 <dl>${rows.map(([k,v])=>`<div><dt>${k}</dt><dd>${nowrapDates(esc(v==null||v===''?'—':v))}</dd></div>`).join('')}</dl>`;
}
// Связи. Запись открывается сразу, по нажатию. Статусами группа сворачивается, только когда
// записей больше трёх и статусов больше одного: иначе строка статуса — та же запись без подробностей.
// Строка статуса раскрывает свои записи на месте, «Экономика» рядом не прячется.
const order=['blue','purple','orange','green'];
const statusesOf=(key,rows)=>[...new Set(rows.map(r=>state(key,r)))].sort((a,b)=>order.indexOf(hue[a])-order.indexOf(hue[b]));
const rank=(key,r)=>{const i=order.indexOf(hue[state(key,r)]);return i<0?order.length:i;};
const foldable=(key,rows,list)=>!list&&rows.length>3&&statusesOf(key,rows).length>1;
function record(key,r,i){
 const s=state(key,r),money=r.amount!=null?`<small>${amount(r.amount)} грн</small>`:'';
 return `<button type="button" class="lf-record" data-open="${esc(key)}" data-index="${i}" aria-label="${esc('Открыть: '+[KIND[key]?entityCode(KIND[key],r):'',r.title].filter(x=>x&&x!=='—').join(' · '))}"><span><b>${title(key,r)}</b>${detail(key,r)?`<small>${esc(detail(key,r))}</small>`:''}</span><span>${dot(s)}${caption(key,s)}${money}</span><strong aria-hidden="true">›</strong></button>`;
}
export function linkGroup(key,v,list,expanded=new Set()){
 const rows=v[key]||[],n=rows.length;
 const sum=key==='trips'&&v.plan?.transport_income!=null?['Дорога',v.plan.transport_income]:
   key==='works'&&v.plan?['По смете',v.plan.labor_revenue]:
   key==='tasks'&&v.plan?.labor_revenue!=null?['Работы',v.plan.labor_revenue]:null;
 const head=`<div class="lf-line"><h3>${n===1?single[key]:labels[key]} <span>${n}</span></h3>
 ${sum?`<small>${sum[0]} <b>${amount(sum[1])} грн</b></small>`:''}</div>`;
 let body='';
 if(!n)body=`<p class="lf-none">${({jobs:'Заявки нет',tasks:'Заданий пока нет',works:'Работ пока нет',trips:'Выездов пока нет'})[key]||'Нет связанных записей'}</p>`;
 // Записи — от действующих к закрытым: в работе, запланированные, на проверке, закрытые.
 else if(!foldable(key,rows,list))body=rows.map((r,i)=>[r,i]).sort((a,b)=>rank(key,a[0])-rank(key,b[0])).map(([r,i])=>record(key,r,i)).join('');
 else{
  const sets=statusesOf(key,rows).map(s=>({s,items:rows.filter(r=>state(key,r)===s)}));
  body=`<div class="lf-bar" aria-hidden="true">${sets.map(({s,items})=>`<i class="lf-${hue[s]||'gray'}" style="flex:${items.length}"></i>`).join('')}</div>`+
  sets.map(({s,items})=>{
   const open=expanded.has(key+':'+s);
   return `<button type="button" class="lf-row" data-state="${esc(s)}" aria-expanded="${open}"><span>${dot(s)}${caption(key,s)}</span>
 <small>${items.slice(0,2).map(r=>num(key,r)).filter(Boolean).join(', ')}${items.length>2?' +'+(items.length-2):''}</small><b>${items.length}</b><small>${Math.round(100*items.length/n)}%</small><strong aria-hidden="true">›</strong></button>`+
   (open?`<div class="lf-sub">${items.map(r=>record(key,r,rows.indexOf(r))).join('')}</div>`:'');
  }).join('');
 }
 return `<section data-group="${key}">${head}${body}</section>`;
}
function finance(kind,v){
 const p=v.plan,f=v.fact,t=v.terms||{},h=v.history||[],base=h.find(x=>x.kind==='start')?.plan;
 const version=kind==='trip'?v.info.version:h.at(-1)?.version;
 const line=(name,a,b,cls='')=>`<tr class="${cls}"><th>${name}</th>${[a,b].map(n=>`<td class="${n<0?'negative':n==null?'unknown':''}">${amount(n)}</td>`).join('')}</tr>`;
 const net=a=>a?.income==null||a?.cost==null?null:Math.round((a.income-a.cost)*100)/100;
 const rates=kind==='trip'?`<span>Круги ${amount(t.router)} км</span><span>Маршрут ${amount(v.info.km)} км</span>${t.savings>0?`<span>Экономия ${amount(t.savings)} км</span>`:''}`:
  `<span>${amount(t.effective_work_rate)} грн/чел·ч</span><span>${amount(t.km_rate)} грн/км</span><span>${amount(t.day_rate)} грн/сутки</span>`;
 const partly=kind==='job'&&[...(v.tasks||[]),...(v.trips||[])].some(r=>['draft','assigned','planned'].includes(r.status));
 const lock=v.locked?((partly?'План частично зафиксирован':'План зафиксирован')+(version?' · версия '+version:'')):'В плане';
 return `<header><h2>${v.money?'Экономика':'Выполнение'}</h2><button type="button" class="lf-link" data-pf>План/факт →</button></header>
 ${v.money?`<div class="lf-values"><table><thead><tr><th>грн</th><td>План</td><td>Факт</td></tr></thead><tbody>
 ${line('Приход',p?.income,f?.income,'lf-income')}${line('Расход',p?.cost,f?.cost)}${line('Результат',net(p),net(f),'lf-result')}</tbody></table>
 <div class="lf-line"><small>${base?'Приход на старте '+amount(base.income)+' грн':kind==='trip'?'Только дорога':amount(p?.man_hours)+' чел·ч'}</small><small>${f?['done','completed'].includes(v.status)?'Принято':'Частично':'Нет приёмки'}</small></div></div>
 <section><div class="lf-line lf-tariff-head"><div><h3>Тариф</h3><small>${lock}${t.warranty?' · Гарантия':''}${t.special_rate!=null?' · Спецставка':''}</small></div><div>${h.length?'<button type="button" class="lf-link" data-versions>История</button>':''}
 ${kind==='trip'?(v.status==='in_progress'?'<button type="button" data-replan>Перепланировать</button>':''):!['done','completed','cancelled','review'].includes(v.status)&&!(kind==='order'&&v.locked)?'<button type="button" data-price>Сменить тариф</button>':''}</div></div>
 <div class="lf-rates"><b>${esc(t.payer_name||'По условиям плательщика')}</b>${rates}</div></section>`:
 `<section><h3>${lock}</h3><p>${esc(v.info.description||'')}</p><small>Суммы доступны администратору</small></section>`}`;
}
// The shell belongs to the card. Only the latest read may publish a snapshot.
const current=new WeakMap();
export function prepareFlow(panel,id){
 current.delete(panel);
 panel.removeAttribute('aria-busy');
 panel.classList.toggle('linked-overview',!!id);
 panel.querySelector('.lf-summary').hidden=true;
 const grid=panel.querySelector('.lf-grid');
 grid.onclick=null;
 grid.replaceChildren();
 panel.querySelector('.lf-feedback')?.remove();
 clearSituation(panel.closest('.view'));
 if(!id)return;
 const feedback=panel.ownerDocument.createElement('div');
 feedback.className='lf-feedback';
 feedback.setAttribute('role','status');
 feedback.innerHTML='<span>Загружаем обзор…</span><div aria-hidden="true"></div><div aria-hidden="true"></div>';
 panel.querySelector('.lf-summary').before(feedback);
}

// Access and scope are already checked by the overview. This renderer only
// consumes the allowlisted physical data and never calls a monetary RPC.
function physicalProgress(tasks){
 if(!tasks?.length)return '';
 const fmt=x=>x==null?'—':Number(x).toLocaleString('ru-RU',{maximumFractionDigits:3});
 const total=(rows,k)=>rows.some(r=>r[k]!=null)?rows.reduce((s,r)=>s+Number(r[k]||0),0):null;
 const row=(label,records)=>{
  const p=total(records,'plan'),f=total(records,'fact');
  const partial=records.some(r=>r.fact==null);
  return `<div class="pf-quantity"><span>${esc(label)}</span><span>${fmt(p)}</span><b>${fmt(f)}</b><span>${p==null||partial?'—':(f>p?'+':'')+fmt(f-p)}</span></div>`;
 };
 const heading='<div class="pf-quantity"><span>Показатель</span><span>План</span><span>Факт</span><span>Δ</span></div>';
 const works=tasks.flatMap(t=>t.works||[]),trips=tasks.flatMap(t=>t.trips||[]);
 const body=tasks.map(t=>`<details><summary>Задание ${esc(orderCode(t))} · ${esc(t.title)}</summary>${heading}
   ${(t.works||[]).map(w=>row(w.title+' · чел·ч',[w])).join('')}
   ${(t.trips||[]).map(r=>row('Выезд '+tripCode({id:r.trip_id??r.id,number:r.number})+' · км',[r])).join('')}</details>`).join('');
 return `<section class="pf-progress"><div class="pf-progress-heading"><h2>Объём работ</h2>${toggleAllButtons('data-progress')}</div>
 ${heading}${row('Труд, чел·ч',works)}${row('Доля маршрута, км',trips)}
 <p>Часы относятся ко всей команде доступных заданий. При неполном факте разница не рассчитывается.</p>${body}</section>`;
}

// Only use fields returned by the access-filtered overview for read-only tabs.
export function renderProgress(host,view,groups){
 if(!host)return;
 const sections=groups.map(key=>{
   const rows=view[key]||[];
   return '<section class="fin-pf-card"><header class="fin-pf-card-head"><h2>'+labels[key]+' · '+rows.length+'</h2></header>'+
    (rows.length?'<dl class="lf-progress">'+rows.map(r=>'<div class="lf-line"><dt>'+title(key,r)+'</dt><dd>'+caption(key,state(key,r))+'</dd></div>').join('')+'</dl>':
    '<p class="fin-pf-empty">Нет записей</p>')+'</section>';
 });
 const progress=groups.includes('trips')?physicalProgress(view.progress):'';
 const opened=new Set([...host.querySelectorAll('.pf-progress details[open]')].map(d=>d.querySelector('summary').textContent));
 host.innerHTML='<div class="fin-pf">'+progress+sections.join('')+'</div>';
 if(progress){
  const all=host.querySelectorAll('.pf-progress details');
  all.forEach(d=>d.open=opened.has(d.querySelector('summary').textContent));
  host.querySelectorAll('[data-progress]').forEach(b=>b.onclick=()=>all.forEach(d=>d.open=b.dataset.progress==='all'));
 }
}

export async function showFlow(options){
 const {panel,db,id,kind,load,resolve,isCurrent}=options;
 const token={};
 current.set(panel,token);
 const active=()=>current.get(panel)===token&&panel.isConnected&&isCurrent();
 const summary=panel.querySelector('.lf-summary');
 panel.setAttribute('aria-busy','true');
 try{
   const overview=Promise.resolve(db.rpc('fin_flow_overview',{p_kind:kind,p_id:id}));
   const [{data:view,error},context]=await Promise.all([overview,load?.(overview)]);
   if(!active())return;
   if(error||view?.id!==id||!view.info)throw error||Error('Нет данных обзора');
   const {situation,onAction}=resolve(view,context);
   const state=summary.querySelector('.workflow-overview-state');
   const native=state.querySelectorAll('.workflow-overview-actions > button');
   applySituation({state,panes:panel.closest('.view'),situation,onAction,native});
   if(kind!=='job')summary.querySelector('.lf-info').innerHTML=description(kind,view.info);
   drawGrid(summary.querySelector('.lf-grid'),view,options);
   panel.querySelector('.lf-feedback')?.remove();
   summary.hidden=false;
 }catch(error){
   if(!active())return;
   console.warn('Обзор',error.message);
   const feedback=panel.querySelector('.lf-feedback')||panel.ownerDocument.createElement('div');
   feedback.className='lf-feedback';
   feedback.setAttribute('role','alert');
   const message=summary.hidden?'Не удалось загрузить обзор.':'Не удалось обновить обзор. Показаны предыдущие данные.';
   feedback.innerHTML=message+' <button type="button" class="btn">Повторить</button>';
   feedback.querySelector('button').onclick=e=>{
     if(!active())return;
     e.currentTarget.disabled=true;
     void showFlow(options);
   };
   summary.before(feedback);
 }finally{
   if(active())panel.removeAttribute('aria-busy');
 }
}

function drawGrid(grid,v,options){
 const {kind,open,plan,edit,replan}=options;
 const listMode=grid.querySelector('[data-list="1"]')?.getAttribute('aria-pressed')==='true';
 // Переключатель нужен, только если хотя бы одна группа сворачивается статусами.
 const switchable=!!v.machine_works?.length||layout[kind].some(k=>foldable(k,v[k]||[],false));
 grid.innerHTML=`<div class="lf-links"><header><h2>Связи</h2>${switchable?'<div class="lf-switch"><button type="button" data-list="0">По статусам</button><button type="button" data-list="1">Списком</button></div>':''}</header><div class="lf-groups"></div></div>
 <div class="lf-side"><div class="lf-finance">${finance(kind,v)}</div></div>`;
 const groups=grid.querySelector('.lf-groups'),expanded=new Set();
 let list=listMode&&switchable;
 function draw(){
  grid.querySelectorAll('[data-list]').forEach(b=>b.setAttribute('aria-pressed',String(Boolean(+b.dataset.list)===list)));
  groups.innerHTML=layout[kind].map(k=>linkGroup(k,v,list,expanded)+
    (kind==='job'&&k==='tasks'&&v.machine_works?.length?workTracker(v.machine_works,list):'')).join('');
 }
 draw();
 grid.onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.matches('[data-machine-work]'))return void inspectWorks(b,v,options);
  if(b.matches('[data-list]')){list=!!+b.dataset.list;draw();}
  if(b.matches('[data-open]')){const key=b.dataset.open,r=v[key]?.[+b.dataset.index];if(r)open(key,r.id);}
  if(b.matches('[data-state]')){
   const key=b.closest('[data-group]').dataset.group,id=key+':'+b.dataset.state;
   if(expanded.has(id))expanded.delete(id);else expanded.add(id);
   draw();[...groups.querySelectorAll(`[data-group="${key}"] [data-state]`)].find(x=>x.dataset.state===b.dataset.state)?.focus({preventScroll:true});
  }
  if(b.matches('[data-pf]'))plan();
  if(b.matches('[data-price]'))edit?.(b);
  if(b.matches('[data-versions]'))void versionLog(v);
  if(b.matches('[data-replan]'))replan?.();
 };
}

async function reviewLinks(db,button,open,notify,root){
 if(button.disabled)return;
 button.disabled=true;
 let linked=false;
 try{
  const {data,error}=await db.rpc('fin_flow_review');
  if(error||!data)throw error||Error('Не удалось сверить документы');
  if(!button.isConnected)return;
  const sections=[
   ['active','Состав активных выездов','Проверьте статус заявки, задания и назначение ответственного.'],
   ['drafts','Черновики после выезда','Маршрут завершён. Сверьте задания с отчётом инженера.'],
   ['unfinished','Задания закрытых и отменённых заявок','Здесь могут повторяться черновики из предыдущей группы. Проверьте работы и фактическое выполнение.'],
   ['unsigned','Закрытые выезды без приёмки','В системе нет отдельной записи о финансовой приёмке. Проверьте архивные документы перед изменениями.']
  ];
  const machines=data.machines||[];
  let expanded=machines.length>0;
  const pending=machines.length?`<details open class="lf-checks"><summary>Укажите технику · ${machines.length}</summary>
    <p>До привязки нельзя сменить стадию или закрыть запись. Сначала укажите технику заявки, затем каждого задания.</p>
    ${machines.map((m,i)=>`<div class="lf-line"><span>${m.kind==='job'?'Заявка':'Задание'} ${esc(entityCode(m.kind,m))} · ${esc(m.title)}
    ${m.parent?' · заявка '+esc(jobCode({id:m.parent,number:m.parent_number})):m.kind==='order'?' · без заявки':''}</span>
    <button type="button" class="btn" data-machine-index="${i}" ${m.parent&&!m.choices?.length?'disabled':''}>${m.parent&&!m.choices?.length?'Сначала заявка':'Указать технику'}</button></div>`).join('')}</details>`:'';

  const link=(key,id,label)=>id?`<button type="button" class="btn" data-ref="${key}" data-id="${esc(id)}">${esc(label)}</button>`:'';
  const groups=pending+sections.map(([key,title,hint])=>{
   const rows=data[key]||[];
   if(!rows.length)return '';
   const first=!expanded;expanded=true;
   return `<details class="lf-checks" ${first?'open':''}><summary>${title} · ${rows.length}</summary>
    <p>${hint}</p>${rows.map(r=>`<div class="lf-line">
     ${link('trips',r.trip_id,'Выезд '+tripCode({id:r.trip_id,number:r.trip}))}
     ${link('jobs',r.job_id,'Заявка '+jobCode({id:r.job_id,number:r.job})+' · '+(r.job_status==='cancelled'?'Отменена':caption('jobs',r.job_status)))}
     ${link('tasks',r.task_id,'Задание '+orderCode({id:r.task_id,number:r.task})+' · '+caption('tasks',r.task_status))}
     </div>`).join('')}</details>`;
  }).join('');
  await workflowDialog('Проверка связей',groups||'<p>Расхождений по статусам и приёмке не найдено.</p>','',d=>{
   d.querySelectorAll('[data-machine-index]').forEach(el=>el.onclick=async()=>{
    try{
     if(await assignMissing(db,machines[+el.dataset.machineIndex])){
       linked=true;
       d.close();
     }
    }catch(e){notify(e.message,'err');}
   });
   d.querySelectorAll('[data-ref]').forEach(el=>el.onclick=()=>{d.close();open(el.dataset.ref,el.dataset.id);});
  });
 }catch(e){notify(e.message||'Не удалось проверить связи','err');}
 finally{button.disabled=false;}
 if(linked&&root.isConnected){
   await checkFlowAlerts(db,root,open,notify);
   const launcher=root.querySelector('[data-flow-review]')||button;
   if(launcher.isConnected)void reviewLinks(db,launcher,open,notify,root);
 }
}
export async function checkFlowAlerts(db,root,open,notify){
 if(!root)return;
 const menu=root.querySelector('[data-dp-menu=actions]>.dp-menu-panel');
 if(menu&&!menu.querySelector('[data-flow-review]')){
  const b=document.createElement('button');
  b.type='button';b.className='dp-menu-item';b.setAttribute('role','menuitem');b.dataset.flowReview='';b.textContent='Проверить связи';
  b.onclick=()=>reviewLinks(db,b,open,notify,root);
  menu.querySelector('#tripTrash')?.before(b);
  const details=menu.closest('details');if(details)details.hidden=false;
 }
 const {data}=await Promise.resolve(db.rpc('fin_flow_alerts')).catch(()=>({}));
 if(!data||!root.isConnected)return;
 let host=root.querySelector('.lf-issues');
 if(!host){host=document.createElement('div');host.className='lf-issues';const list=root.querySelector('#tripList');if(list)list.before(host);else root.prepend(host);}
 const fingerprint=JSON.stringify(data);
 if(rendered.get(host)===fingerprint)return;
 rendered.set(host,fingerprint);
 host.replaceChildren();
 for(const x of data.gps||[]){
  const b=document.createElement('button');b.type='button';b.className='btn';b.textContent='GPS · '+tripCode(x)+' · Согласовать старт '+when(x.departed);b.onclick=()=>open('trips',x.id);host.append(b);
  if(!seen.has(x.id)){seen.add(x.id);notify(b.textContent,'warn');}
 }
 if(data.machines){
  const b=document.createElement('button');b.type='button';b.className='btn';b.textContent='Укажите технику · '+data.machines;
  b.onclick=()=>reviewLinks(db,b,open,notify,root);host.append(b);
 }
 if(data.review?.length){
  const b=document.createElement('button');b.type='button';b.className='btn';b.textContent='Черновики после выезда · '+data.review.length;host.append(b);
  b.onclick=()=>reviewLinks(db,b,open,notify,root);
 }
}
const seen=new Set();
const rendered=new WeakMap();
