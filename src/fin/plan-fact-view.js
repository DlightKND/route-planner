// План-факт задания, заявки, выезда и периода в единой системе:
// одно дерево, три суммы в каждой строке, транспорт раскрывается
// в «Себестоимость · на нас» и «Приход · клиенту».
import {branchState,isOpen,setBranch,toggleAllButtons} from '../ui/branch-state.js';
import {esc} from './plan-fact-ui.js';
import {finSpan} from './format.js';
import {num,plus,sum,minus,money,travel,canReview,canAccept,officeCosts} from './plan-fact-data.js';
import {gridTable,hotKeys,calcCard,routeLine,volumeTable,kop,chip} from './plan-fact-grid.js';
import {metricBulletCard} from './stat-bullets.js';
import {tripFieldWork} from './field-work.js';

import {entityCode,jobCode,orderCode,tripCode} from '../entity-codes.js';
// Номер записи в дереве: по id, а для строк расчёта без id — по прежнему номеру.
const taskNo=(id,n)=>orderCode({id,number:n});
const tripNo=(id,n)=>tripCode({id,number:n});
const decimal=x=>x==null?'—':String(Math.round(x*100)/100).replace('.',',').replace('-','−');
const km=n=>n==null?'—':decimal(n)+' км';
const share=n=>n==null?'—':decimal(Math.round(n*10)/10)+'%';
const join=xs=>xs.filter(Boolean).join(' · ');
const plural=(n,one,few,many)=>{const a=n%10,b=n%100;return n+' '+(a===1&&b!==11?one:a>=2&&a<=4&&(b<12||b>14)?few:many);};
// «2 чел. · 1 дн.» — только известные части.
const crew=(people,n,unit)=>join([num(people)==null?'':decimal(people)+' чел.',num(n)==null?'':decimal(n)+unit]);
const rate=n=>num(n)==null?null:Math.round(num(n)*100);
const duration=h=>{
 if(num(h)==null)return '—';
 const min=Math.round(h*60);
 return min<60?min+' мин':Math.floor(min/60)+' ч'+(min%60?' '+min%60+' мин':'');
};
const icons={
 gps:'M12 22s7-7 7-13a7 7 0 1 0-14 0c0 6 7 13 7 13ZM9.5 9a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
 edit:'M13 6l5 5M4 20l5-1L20 8a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L5 15z',
 task:'M8 5H5v16h14V5h-3M9 3h6v4H9zM9 13l2 2 4-4',
 lock:'M6 10V8a6 6 0 0 1 12 0v2M4 10h16v11H4zM12 14v3',
 info:'M12 11v5M12 8h.01M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0',
 alert:'M10 5 2 19a1.5 1.5 0 0 0 1 2h18a1.5 1.5 0 0 0 1-2L14 5a2.3 2.3 0 0 0-4 0ZM12 10v4M12 17h.01'
};
const ico=n=>`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${icons[n]}"/></svg>`;
const command=(key,icon,label,primary=false,extra='')=>`<button type="button" class="command${primary?' primary':''}" data-tree="${esc(key)}" ${extra}>${ico(icon)}${esc(label)}</button>`;

const taskLink=(id,n,text)=>`<a class="pg-link" data-fin-open-task="${esc(id)}" href="#/order/${encodeURIComponent(id)}/plan-fact">${esc(text||'Задание '+taskNo(id,n))} →</a>`;
const tripLink=(id,n,tid,text)=>`<a class="pg-link" data-fin-open-trip="${esc(id)}" data-source-task="${esc(tid||'')}" href="#/trip/${encodeURIComponent(id)}/economy">${esc(text||'Выезд '+tripNo(id,n))} →</a>`;
const tripChip=t=>t.accepted?'ok':canReview(t)?'wait':'none';
const add=(...xs)=>xs.every(x=>num(x)==null)?null:xs.reduce((s,x)=>s+(num(x)??0),0);
const equals=(qty,r,amount)=>qty==null||r==null||amount==null||Math.abs(Math.round(qty*r)-amount)<=1?'=':'≈';

// ── Карточки «Как посчитано» ─────────────────────────────────────────────
function pendingCard(trip,id){
 if(trip?.error)return `<div class="pg-card"><span class="dim">Детали маршрута недоступны.</span> <button type="button" class="pg-text-btn" data-tree="retryTrip:${esc(id)}">Повторить</button></div>`;
 return '<div class="pg-card"><span class="dim" role="status">Загружаем маршрут…</span></div>';
}
// Реальный путь машины: тарифы себестоимости выезда, при доле — её часть.
function machineCard(trip,i,part,focus){
 const r=trip.rates||{},fr=trip.factRates||{};
 const all=sum(trip.links.map(l=>l.articles[i]));
 const people=trip.people,fp=trip.factPeople??people;
 const qty=[[trip.km[0],trip.km[1]],[trip.days?.plan,trip.days?.fact],[trip.nights?.plan,trip.nights?.fact]][i];
 const key=['km_cost','day_cost','night_cost'][i];
 const line=(k,rates,ppl)=>{
  const q=qty[k],rt=rate(rates[key]),a=all[2+k];
  if(a==null)return null;
  const units=i===1?' дн.':' ноч.';
  const what=i===0?(k?km(q)+' по GPS':km(q)):crew(ppl,q,units).replace(' · ',' × ');
  if(rt==null||q==null)return `${what} · <b>${kop(a)}</b>`;
  return `${what} × ${kop(rt)} ${equals(i===0?q:ppl==null?null:q*ppl,rt,a)} <b>${kop(a)}</b>`;
 };
 const parted=(k,base)=>{
  if(!part||base==null)return [];
  const value=part.articles[i][2+k],weight=i?part.timeShare:part.share;
  return value==null?[]:[`× ${share(weight)} ${i?'времени':'пробега'} = <b>${kop(value)}</b>`];
 };
 const plan=[line(0,r,people)].filter(Boolean);
 const fact=trip.accepted?[line(1,Object.keys(fr).length?fr:r,fp)].filter(Boolean):[];
 const route=i===0?routeLine([{name:trip.base},...trip.links.map(l=>({name:'Объект · '+taskNo(l.tid,l.number),obj:true,mark:focus&&l.tid===focus})),{name:trip.base}]):'';
 return calcCard({title:['Маршрут машины','Выезд целиком','Ночёвки выезда'][i],tag:'реальный путь · на нас',route,
  plan:plan.concat(parted(0,plan[0])),fact:trip.accepted?fact.concat(parted(1,fact[0])):['Появится после приёмки выезда.']});
}
// Виртуальный круг: путь от базы до объекта и обратно, по ставкам клиента.
function circleCard(trip,l,i,foot){
 const c=l.circle||{},r=c.rates||{},a=l.articles[i];
 const plan=i===0?`${km(c.route_km)} × ${kop(rate(r.km_rate))} ${equals(num(c.route_km),rate(r.km_rate),a[0])} <b>${kop(a[0])}</b>`:
  `${decimal(c.people_count)} чел. × ${decimal(i===1?c.days:c.nights)}${i===1?' дн.':' ноч.'} × ${kop(rate(i===1?r.day_rate:r.night_rate))} ${equals(num(c.people_count)*num(i===1?c.days:c.nights),rate(i===1?r.day_rate:r.night_rate),a[0])} <b>${kop(a[0])}</b>`;
 let fact;
 if(!l.accepted||a[1]==null)fact=['Появится после приёмки выезда.'];
 else if(a[1]!==a[0])fact=[`${kop(a[0])} ${a[1]>a[0]?'+':'−'} поправка ${kop(Math.abs(a[1]-a[0]))} = <b>${kop(a[1])}</b>`].concat(trip.incomeDeltaReason?['Причина · '+esc(trip.incomeDeltaReason)]:[]);
 else fact=[i===0?`круг не зависит от GPS = <b>${kop(a[1])}</b>`:`= <b>${kop(a[1])}</b>`];
 const half=num(c.route_km)==null?'':km(num(c.route_km)/2);
 const route=i===0?routeLine([{name:trip.base},{name:c.client_name||'Объект · '+taskNo(l.tid,l.number),obj:true,leg:half},{name:trip.base,leg:half}],{virt:true}):'';
 return calcCard({title:`Круг ${c.ordinal??''} · Задание ${taskNo(l.tid,l.number)}`,tag:'виртуальный маршрут для счёта клиенту',virt:true,route,plan:[plan],fact,foot});
}
function workCard(x,r){
 const a=r.values,q=r.q;
 const line=(name,s,k)=>{
  const v=a[s+k];
  if(v==null)return null;
  const rt=q[k]?Math.round(v/q[k]):null;
  return rt==null?`${name} · <b>${kop(v)}</b>`:`${name} · ${decimal(q[k])} чел·ч × ${kop(rt)} ${equals(q[k],rt,v)} <b>${kop(v)}</b>`;
 };
 const refs=x.goods.filter(g=>g.idx===x.jobs.indexOf(r)).map(g=>`<button type="button" class="pg-text-btn" data-tree="related:${esc(x.id)}:mat:${esc(g.key)}">Материал · ${esc(g.title)}</button>`).join('');
 const foot=`<span>Команда · ${esc(r.team.join(', ')||'не назначена')}</span><span>Исполнители · ${esc(r.people.join(', ')||'—')}</span>`+
  `<a class="pg-link" href="#/order/${encodeURIComponent(x.id)}/scope" data-fin-open-work="${esc(r.id)}" data-task="${esc(x.id)}">Открыть работу в смете →</a>`+refs;
 return calcCard({plan:[line('Приход',0,0),line('Себестоимость',2,0)].filter(Boolean),
  fact:q[1]==null?['Факта работ ещё нет — разница не считается.']:[line('Приход',0,1),line('Себестоимость',2,1)].filter(Boolean),foot});
}
function goodCard(x,g){
 const a=g.values,q=g.q,u=esc(g.unit);
 const line=(name,s,k)=>{
  const v=a[s+k];
  if(v==null)return null;
  const rt=q[k]?Math.round(v/q[k]):null;
  return rt==null?`${name} · <b>${kop(v)}</b>`:`${name} · ${decimal(q[k])} ${u} × ${kop(rt)} ${equals(q[k],rt,v)} <b>${kop(v)}</b>`;
 };
 const work=x.jobs[g.idx];
 return calcCard({plan:[line('Продажа',0,0),line('Себестоимость',2,0)].filter(Boolean),
  fact:q[1]==null?['Факта ещё нет.']:[line('Продажа',0,1),line('Себестоимость',2,1)].filter(Boolean),
  foot:work?`<button type="button" class="pg-text-btn" data-tree="related:${esc(x.id)}:jobs:${esc(work.key)}">К работе «${esc(work.title)}»</button>`:''});
}

// ── Ветки ─────────────────────────────────────────────────────────────────
function workKids(x,catalog='#/catalog/works'){
 const jobs=x.jobs.map(r=>({key:`entry:${x.id}:jobs:${r.key}`,label:esc(r.title),attrs:'data-fin-work-details',
  sub:join(['норма '+decimal(r.norm)+' н/ч','план '+decimal(r.q[0])+' / факт '+decimal(r.q[1])+' чел·ч',
   r.carryFrom!=null?'остаток из задания '+esc(orderCode(r.carryFrom)):'']),
  chips:r.q[1]==null?['none']:[],v:r.values,card:()=>workCard(x,r)}));
 const goods=x.goods.map(g=>({key:`entry:${x.id}:mat:${g.key}`,label:esc(g.title),
  sub:'план '+decimal(g.q[0])+' / факт '+decimal(g.q[1])+' '+esc(g.unit),chips:g.q[1]==null?['none']:[],v:g.values,card:()=>goodCard(x,g)}));
 const out=[
  {key:jobs.length?'group:jobs:'+x.id:null,label:'Работы',v:x.work,partial:x.workPending&&!jobs.length,kids:jobs,sub:jobs.length?'':'Работ нет',
   extra:jobs.length&&catalog?`<a class="pg-link pg-aside" data-fin-open-catalog href="${esc(catalog)}">Каталог работ →</a>`:''},
  {key:goods.length?'group:mat:'+x.id:null,label:'Материалы',v:x.parts,kids:goods,sub:goods.length?'':'Материалов нет'}];
 if(x.adjustment)out.push({label:'Корректировка плана заявки',neutral:true,v:x.adjustment,
  sub:'План заявки не учитывает перенесённый остаток повторно'});
 return out;
}
function transfers(x){
 return (x.related||[]).map(t=>taskLink(t.id,t.number,(t.from?'Остаток из задания ':'Остаток передан в задание ')+taskNo(t.id,t.number))).join('');
}

// Статья транспорта одного задания: своя доля машины и свой круг.
function ownArticles(l,trip){
 const ready=trip&&!trip.error?trip:null;
 const mine=ready?.links.find(k=>k.tid===l.tid);
 return travel.map(([,label],i)=>{
  const a=l.articles[i];
  const node={key:`art:${l.id}:${l.tid}:${i}`,label,v:a,partial:!l.accepted};
  if(i&&a.every(n=>!n))return {...node,key:null,sub:i===2?'без ночёвки':'не начислены'};
  const card=fn=>()=>ready&&mine?fn():pendingCard(trip,l.id);
  return {...node,sub:i===0?(mine?join(['свой круг '+km(mine.circleKm),'доля машины '+share(mine.share)]):'круг '+km(l.circleKm)):
   mine?crew(mine.circle.people_count,i===1?mine.circle.days:mine.circle.nights,i===1?' дн.':' ноч.'):'',
   kids:[
    {key:`side:${l.id}:${l.tid}:${i}:cost`,label:'Себестоимость',tag:'cost',show:'cost',v:[null,null,a[2],a[3]],partial:!l.accepted,
     sub:mine?(i?'доля '+share(mine.timeShare)+' времени выезда':'доля '+share(mine.share)+' пробега машины'):'',card:card(()=>machineCard(ready,i,mine,l.tid))},
    {key:`side:${l.id}:${l.tid}:${i}:inc`,label:'Приход',tag:'inc',show:'inc',v:[a[0],a[1],null,null],partial:!l.accepted,sub:'свой круг',
     card:card(()=>circleCard(ready,{...mine,accepted:l.accepted,articles:l.articles},i,tripLink(l.id,l.number,l.tid,'Открыть выезд '+tripNo(l.id,l.number))))}]};
 });
}
// Статьи выезда целиком или доли заявки: себестоимость раскрывается
// в доли заданий, приход — в виртуальные круги.
function tripArticles(trip,links,base,focus){
 const accepted=trip.accepted,whole=links.length===trip.links.length;
 return travel.map(([,label],i)=>{
  const a=sum(links.map(l=>l.articles[i]));
  const node={key:`art:${trip.id}:${base}:${i}`,label,v:a,partial:!accepted};
  if(i&&a.every(n=>!n))return {...node,key:null,sub:i===2?'без ночёвки':'не начислены'};
  const shares=links.map(l=>({label:'Доля задания '+esc(taskNo(l.tid,l.number)),show:'cost',v:[null,null,l.articles[i][2],l.articles[i][3]],partial:!accepted,
   cls:focus&&l.tid===focus?'focus':'',
   sub:i===0?join([share(l.share),'круг '+km(l.circleKm)+' из '+km(trip.circleKm)]):join([share(l.timeShare),duration(l.circle.duration_hours)+' из '+duration(trip.duration)])}));
  const rings=links.map(l=>({key:`ring:${trip.id}:${l.tid}:${i}`,label:`Круг ${esc(l.circle.ordinal??'')} · Задание ${esc(taskNo(l.tid,l.number))}`,show:'inc',
   v:[l.articles[i][0],l.articles[i][1],null,null],partial:!accepted,cls:focus&&l.tid===focus?'focus':'',
   sub:i===0?join([esc(l.circle.client_name),'база → объект → база']):crew(l.circle.people_count,i===1?l.circle.days:l.circle.nights,i===1?' дн.':' ноч.'),
   card:()=>circleCard(trip,l,i,taskLink(l.tid,l.number))}));
  return {...node,sub:i===0?join([km(trip.km[0])+' по плану',trip.accepted?km(trip.km[1])+' по GPS':'']):
   crew(trip.people,i===1?trip.days?.plan:trip.nights?.plan,i===1?' дн.':' ноч.'),
   kids:[
    {key:`side:${trip.id}:${base}:${i}:cost`,label:'Себестоимость',tag:'cost',show:'cost',v:[null,null,a[2],a[3]],partial:!accepted,
     sub:i===0?'маршрут машины · делится по км кругов':'выезд целиком · делится по времени',
     card:()=>machineCard(trip,i,null,focus),kids:whole||links.length>1?shares:null},
    {key:`side:${trip.id}:${base}:${i}:inc`,label:'Приход',tag:'inc',show:'inc',v:[a[0],a[1],null,null],partial:!accepted,
     sub:i===0?join([plural(links.length,'круг','круга','кругов'),km(plus(links.map(l=>l.circleKm)))]):'по дням каждого круга',kids:rings}]};
 });
}
function loadingKids(trip,id){
 return [{label:trip?.error?'Детали выезда недоступны':'Загружаем выезд…',show:'none',unknown:true,
  extra:trip?.error?`<button type="button" class="pg-text-btn" data-tree="retryTrip:${esc(id)}">Повторить</button>`:''}];
}
function taskTransport(x,ctx){
 const links=x.links;
 if(!links.length)return {label:'Транспорт',sub:x.depot?'В депо · без выездов':'Выездов нет',v:x.transport,neutral:true};
 const node=(l,single)=>{
  const trip=ctx.routes.get(l.id),others=trip&&!trip.error?trip.links.filter(k=>k.tid!==l.tid).map(k=>taskNo(k.tid,k.number)):[];
  return {key:`circle:${l.id}:${l.tid}`,v:l.values,partial:!l.accepted,chips:[tripChip(l)],
   ...(single?{label:'Транспорт',extra:tripLink(l.id,l.number,l.tid)}:{link:tripLink(l.id,l.number,l.tid),plain:'Выезд '+tripNo(l.id,l.number)}),
   cls:ctx.focus===l.id+':'+l.tid?'focus':'',
   sub:join([others.length?'делим с '+others.join(', '):'','круг '+km(l.circleKm)]),kids:ownArticles(l,trip)};
 };
 if(links.length===1)return node(links[0],true);
 return {key:'expand:'+x.id,label:'Транспорт',sub:'Выездов · '+links.length,v:x.transport,partial:!!x.unaccepted,kids:links.map(l=>node(l,false))};
}

function taskRoot(x,ctx){
 return {label:'Всё задание',v:x.values,partial:x.partial,chips:x.closed?['closed']:[],
  kids:[{key:'branch:'+x.id,label:'Работы и материалы',v:x.laborSum,partial:x.workPending,extra:transfers(x),kids:workKids(x,ctx.options.catalogHref)},taskTransport(x,ctx)]};
}
// Время событий графика по заявке (этап 3а): расход «на нас», прихода нет; факт — прошедшее время по графику.
const EVENT_KINDS={office:'Офис',meeting:'Совещание',training:'Обучение',warehouse:'Склад'};
const clock=h=>String(Math.floor(h)).padStart(2,'0')+':'+String(Math.round(h%1*60)).padStart(2,'0');
const EVENT_STATE={done:['ok','Прошло'],now:['part','Идёт'],ahead:['none','Впереди']};
function officeBranch(o,key,period=false){
 const kids=o.events.map(e=>({label:esc(e.title),chips:[chip(...EVENT_STATE[e.state])],tag:'cost',show:'cost',v:e.values,
  sub:join([period&&(e.jobId||e.jobNumber!=null)?'Заявка '+esc(jobCode({id:e.jobId,number:e.jobNumber})):'',esc(EVENT_KINDS[e.kind]||'Событие'),
   esc((e.date||'').split('-').reverse().slice(0,2).join('.'))+(e.start!=null&&e.end!=null?', '+clock(e.start)+'–'+clock(e.end):''),
   esc(e.people.join(', ')),decimal(e.hours[0])+'\u00a0чел·ч'])}));
 return {key,label:'Офис и совещания',tag:'cost',show:'cost',v:o.values,partial:o.pending,kids,
  sub:join([plural(o.events.length,'событие','события','событий')+(period?' по заявкам':''),decimal(o.hours[0])+'\u00a0чел·ч по себестоимости часа','факт — по графику'])};
}
function requestRoot(u,ctx){
 const [work,parts,road]=u.articles;
 const tasks=u.tasks.map(t=>{
  const x=ctx.details.get(t.id),ready=x&&!x.error;
  return {key:'branch:'+t.id,link:taskLink(t.id,t.number),plain:'Задание '+taskNo(t.id,t.number),sub:esc(t.title),
   chips:t.closed?['closed']:[],v:ready?x.laborSum:[null,null,null,null],partial:ready?x.workPending:true,unknown:!ready,
   pending:x?null:t.id,extra:ready?transfers({related:[...(x.related||[]),...(t.related||[])]}):'',
   kids:ready?workKids(x,ctx.options.catalogHref):[{label:x?.error?'Состав задания недоступен':'Загружаем состав задания…',show:'none',unknown:true,
    extra:x?.error?`<button type="button" class="pg-text-btn" data-tree="retryTask:${esc(t.id)}">Повторить</button>`:''}]};
 });
 const mine=new Set(u.tasks.map(t=>t.id));
 const trips=u.trips.map(t=>{
  const trip=ctx.routes.get(t.id),ready=trip&&!trip.error;
  return {key:`circle:${t.id}:${u.id}`,link:tripLink(t.id,t.number),plain:'Выезд '+tripNo(t.id,t.number),chips:[tripChip(t)],
   sub:join([esc(t.vehicle),'доля заявки · '+km(t.km?.[1]??t.km?.[0])]),v:t.values,partial:!t.accepted,
   kids:ready?tripArticles(trip,trip.links.filter(l=>mine.has(l.tid)),u.id):loadingKids(trip,t.id)};
 });
 return {label:'Вся заявка',v:u.values,partial:u.partial,kids:[
  {key:'works:'+u.id,label:'Работы и материалы',v:sum([work,parts]),partial:u.workPending,kids:tasks,sub:tasks.length?'':'Заданий нет'},
  {key:'transport:'+u.id,label:'Транспорт',v:road,partial:u.tripPending,kids:trips,sub:trips.length?join([plural(trips.length,'выезд','выезда','выездов'),'только доля этой заявки']):'Выездов нет'},
  ...(u.office?[officeBranch(u.office,'office:'+u.id)]:[])]};
}
function tripRoot(u,ctx){
 return {label:'Весь выезд',v:u.values,partial:u.partial,
  sub:join([esc(u.vehicle),crew(u.people),plural(u.links.length,'задание','задания','заданий')]),
  kids:tripArticles(u,u.links,'all',ctx.focus?.split(':')[1])};
}
function periodRoot(u,ctx){
 const tasks=u.tasks.map(t=>{
  const x=ctx.details.get(t.id),ready=x&&!x.error;
  const kids=ready?workKids(x,ctx.options.catalogHref).concat(
   [0,2].some(i=>x.laborSum[i]!=null&&t.values[i]!=null&&x.laborSum[i]!==t.values[i])?
    [{label:'Корректировка плана',neutral:true,v:[minus(t.values[0],x.laborSum[0]),null,minus(t.values[2],x.laborSum[2]),null],
     sub:'План периода не учитывает перенесённый остаток повторно'}]:[]):[{label:x?.error?'Состав задания недоступен':'Загружаем состав задания…',show:'none',unknown:true,pending:x?null:t.id,
   extra:x?.error?`<button type="button" class="pg-text-btn" data-tree="retryTask:${esc(t.id)}">Повторить</button>`:''}];
  return {key:'branch:'+t.id,link:taskLink(t.id,t.number),plain:'Задание '+taskNo(t.id,t.number),sub:esc(t.title),
   chips:t.closed?['closed']:[],v:t.values,partial:!t.closed,kids};
 });
 const trips=u.trips.map(t=>{
  const trip=ctx.routes.get(t.id),ready=trip&&!trip.error;
  return {key:`circle:${t.id}:period`,link:tripLink(t.id,t.number),plain:'Выезд '+tripNo(t.id,t.number),chips:[tripChip(t)],
   sub:join([esc(t.date?.split('-').reverse().slice(0,2).join('.')),esc(t.title),plural(t.parts.length,'задание','задания','заданий')]),
   v:t.values,partial:!t.accepted,kids:ready?tripArticles(trip,trip.links,'period'):loadingKids(trip,t.id)};
 });
 return {label:'Всё за период',v:u.values,partial:u.partial,kids:[
  {key:'works:period',label:'Работы и материалы',v:u.works,partial:u.tasksClosed<u.tasks.length,kids:tasks,sub:tasks.length?'':'Заданий нет'},
  {key:'transport:period',label:'Транспорт',v:u.road,partial:u.tripsAccepted<u.trips.length,kids:trips,
   sub:trips.length?plural(trips.length,'выезд','выезда','выездов')+' · каждый учтён один раз':'Выездов нет'},
  ...(u.office?[officeBranch(u.office,'office:period',true)]:[])]};
}

// ── Строка состояния и действия ──────────────────────────────────────────
function status(u){
 const route=u.level==='trip',order=u.level==='task';
 const trips=u.level==='request'?u.trips:order?u.links:route?[u]:u.trips;
 const warning=route&&u.costExceeds;
 const notes=[];
 let text='';
 if(u.partial){
  if(route)text=u.status==='in_progress'?'Выезд в пути. Факт появится после сверки GPS.':canReview(u)?'После сверки GPS появятся фактический пробег и суммы.':'Факт появится после приёмки выезда.';
  else{
   const waiting=trips.filter(canReview);
   const works=u.level==='request'?u.workPending:u.level==='period'?u.tasksClosed<u.tasks.length:true;
   text=(waiting.length?'Сверка GPS · '+waiting.map(t=>tripNo(t.id,t.number)).join(', ')+'.':trips.some(t=>!t.accepted)?'Не все выезды приняты.':
    !works&&u.office?.pending?'Часть событий по заявке ещё впереди.':'Осталось принять работы.')+
    ' Разница считается по принятой части.';
  }
 }else if(warning)text='Расход превышает фактический приход на '+kop(u.values[3]-u.values[1])+' '+'грн.';
 else if(route&&u.links.length>1)text='Итог по всему выезду. Каждое задание несёт свою долю.';
 else if(u.level==='request'&&trips.length)text='В транспорте учтена только доля этой заявки.';
 if(order&&!u.closed&&num(u.hours?.remainder)>0)notes.push(ico('info')+'<span>Распределите '+finSpan(u.hours.remainder)+' присутствия по работам.</span>');
 if(order&&u.closed){
  const d=new Date(u.closedAt),when=u.closedAt&&!isNaN(+d)?d.toLocaleDateString('ru-RU'):'';
  notes.push(ico('lock')+'<span>'+esc(join(['Задание закрыто '+when,u.reason]))+' · цифры зафиксированы.</span>');
 }
 if(route&&Object.values(u.incomeDelta||{}).some(n=>Number(n)))notes.push(ico('edit')+'<span>Приход изменён вручную'+(u.incomeDeltaReason?' · '+esc(u.incomeDeltaReason):'')+'</span>');
 if(route&&u.incomeLocked){
  const locked=u.tasks.filter(t=>t.closed).map(t=>taskNo(t.id,t.number));
  notes.push(ico('lock')+'<span>Приход зафиксирован после закрытия '+(locked.length>1?'заданий':'задания')+' '+esc(locked.join(', '))+'.</span>');
 }
 const flag=u.partial?chip(u.values[1]==null&&u.values[3]==null?'none':'part'):warning?ico('alert'):'';
 return {text,notes,flag,warning};
}
function actions(u,ctx,quiet=false){
 const route=u.level==='trip',order=u.level==='task';
 const {options}=ctx,out=[];
 const trips=u.level==='request'?u.trips:order?u.links:route?[u]:[];
 const tasks=u.level==='request'?u.tasks:order?[u]:route?u.tasks.map(t=>({...t,id:t.task_id})):[];
 const waiting=trips.filter(canReview);
 const ready=tasks.filter(t=>canAccept(ctx.details.get(t.id)?.jobs?ctx.details.get(t.id):t));
 if(options.onOpenGps&&waiting.length)out.push(waiting.length===1?command('gps:'+waiting[0].id,'gps',route?'Сверить данные GPS':'Сверить GPS '+tripNo(waiting[0].id,waiting[0].number),true,'data-fin-open-gps'):
  command('pick:gps','gps','Сверить данные GPS',true,'data-fin-open-gps'));
 if(route&&u.accepted&&!u.incomeLocked&&u.revision!=null)out.push(command('income','edit','Изменить приход',u.costExceeds&&!quiet,'data-fin-income-edit'));
 if((order||options.onOpenFact)&&options.onOpenFact!==null&&ready.length&&(!route||u.accepted))
  out.push(command(ready.length===1?'accept:'+ready[0].id:'pick:accept','task','К приёмке факта',!waiting.length&&!u.costExceeds&&!quiet,'data-fin-open-fact'));
 return out.join('');
}

// «Из них по гарантии»: часы гарантийных работ (условия работы) и километры
// кругов с флагом гарантии. null — данные ещё грузятся.
const sumBy=(xs,f)=>xs.reduce((a,x)=>{const v=f(x);return v==null?a:(a??0)+v},null);
function warrantyHours(u,ctx){
 const tasks=u.level==='task'?[u]:u.tasks.map(t=>ctx.details.get(t.id));
 if(tasks.some(t=>!t||t.error||!t.warrantyKnown))return null;
 const jobs=tasks.flatMap(t=>t.jobs.filter(j=>j.warranty));
 return [sumBy(jobs,j=>j.q[0])??0,tasks.some(t=>t.jobs.some(j=>j.q[1]!=null))?sumBy(jobs,j=>j.q[1])??0:null];
}
function warrantyKm(u,ctx,circle=false){
 if(u.level==='trip'){
  const w=u.links.filter(l=>l.circle?.warranty);
  return [sumBy(w,l=>l.km[0])??0,u.km[1]==null?null:sumBy(w,l=>l.km[1])??0];
 }
 const pairs=u.level==='task'?u.links.map(l=>[l,ctx.routes.get(l.id)]):u.trips.map(t=>[t,ctx.routes.get(t.id)]);
 // Принятый выезд ждёт и факт: без него доля по факту неизвестна.
 if(pairs.some(([l,trip])=>!trip||trip.error||(l.accepted&&trip.planOnly)))return null;
 const mine=new Set(u.level==='task'?[u.id]:u.tasks.map(t=>t.id));
 const own=pairs.flatMap(([l,trip])=>trip.links.filter(k=>mine.has(k.tid)&&k.circle?.warranty).map(k=>({l,k})));
 if(circle)return [sumBy(own,x=>x.k.circleKm)??0,null];
 // В задании — доля маршрута с сервера, в заявке — доля каждого круга.
 const kmOf=x=>u.level==='task'?x.l.km:x.k.km;
 return [sumBy(own,x=>kmOf(x)[0])??0,pairs.some(([l])=>l.accepted)?sumBy(own,x=>kmOf(x)[1])??0:null];
}
const shareText=(w,t)=>w==null||!t?'':Math.round(w/t*100)+'%';
function volumeRow(r,war){
 const d=r.partial||r.plan==null||r.fact==null?null:Math.round((r.fact-r.plan)*100)/100;
 const row={label:r.label,unit:r.unit,plan:decimal(r.plan),fact:decimal(r.fact),diff:d==null?'—':(d>0?'+':'')+decimal(d),tone:d?'':'still'};
 if(!war)return [row];
 const [raw,known]=war;
 if(!known)return [row,{war:true,label:'Из них по гарантии',plan:'…',fact:'…',diff:'',tone:'still'}];
 // Нет общего факта — нет и факта гарантии.
 const w=[raw[0],r.fact==null||r.partial&&r.fact==null?null:raw[1]];
 const wd=w[0]==null||w[1]==null?null:Math.round((w[1]-w[0])*100)/100;
 const share=[shareText(w[0],r.plan),shareText(w[1],r.fact)].filter(Boolean).join(' → ');
 return [row,{war:true,label:'Из них по гарантии',plan:decimal(w[0]),fact:decimal(w[1]),diff:wd==null?'—':(wd>0?'+':'')+decimal(wd),tone:wd?'':'still',share}];
}
function volume(u,state,ctx){
 if(u.level==='period')return '';
 const rows=u.level==='trip'?[u.rows[0],u.days,u.nights]:u.level==='request'?[...u.rows.slice(0,2),u.officeRow]:u.rows;
 const open=isOpen(state.branches,'more:volume');
 const money=!u.hideMoney;
 const hours=money&&u.level!=='trip'?warrantyHours(u,ctx):null;
 const km=money?warrantyKm(u,ctx):null;
 const billed=money&&u.level==='task'?warrantyKm(u,ctx,true):null;
 const wars=u.level==='trip'?[[km,km!=null]]:u.level==='request'?[[hours,hours!=null],[km,km!=null]]:[[hours,hours!=null],[km,km!=null],[billed,billed!=null]];
 const body=volumeTable('Показатель',rows.filter(Boolean).flatMap((r,i)=>volumeRow(r,money?wars[i]:null)));
 const title=u.level==='trip'?'Пробег и время выезда':'Трудозатраты и пробег';
 const charts=money?volumeBullets(title,[u.level==='trip'?null:{key:'hours',dec:1,row:rows[0],war:hours,none:'гарантийных работ нет'},
  {key:'km',dec:0,row:u.level==='trip'?rows[0]:rows[1],war:km,none:'гарантийных кругов нет'}]):'';
 const h=u.hours;
 const staff=u.level==='task'&&h?`<div class="pg-vol-note"><span>Присутствие · <b>${finSpan(h.presence)}</b></span><span>Распределено · <b>${finSpan(h.distributed)}</b></span><span>Остаток · <b class="${Number(h.remainder)?'accent':''}">${finSpan(h.remainder)}</b></span></div>`:'';
 return `<section class="pg-more" id="pf-${u.level}-volume"><button type="button" class="pg-more-head" data-tree="more:volume" aria-expanded="${open}"><i class="pg-chev${open?' down':''}" aria-hidden="true"></i><b>${title}</b></button>${open?body+charts+staff:''}</section>`;
}

// Графики объёмов — буллеты статистики: план и факт на одной шкале, гарантия — своим сегментом,
// отметка плана на факте и разница с планом. Пока условия работ и круги не загружены —
// полосы без деления на гарантию.
const pctOf=(part,total)=>part==null||!(total>0)?'—':Math.round(part/total*100)+'%';
function volumeBullets(title,items){
 const cards=items.filter(x=>x?.row&&(x.row.plan>0||x.row.fact>0)).map(({key,dec,row,war,none})=>{
  const {plan,fact,unit}=row,complete=fact!=null&&!row.partial;
  // Нет общего факта — нет и факта гарантии.
  const w=war&&[war[0],fact==null?null:war[1]];
  const split=(total,part,side)=>{
   if(!(total>0))return null;
   const wv=Math.min(total,Math.max(0,part??0)),pv=total-wv;
   if(!w||!(wv>0))return [{v:total,kind:'paid',label:side+': '+decimal(total)+' '+unit}];
   return [...(pv>0?[{v:pv,kind:'paid',label:side+': платные '+decimal(pv)+' '+unit}]:[]),{v:wv,kind:'war',label:side+': гарантия '+decimal(wv)+' '+unit}];
  };
  const withWar=!!w&&(w[0]>0||w[1]>0);
  const sub=!w?'гарантия: загружаем…':withWar?`гарантия ${decimal(w[0])} (${pctOf(w[0],plan)}) → ${w[1]==null?'—':`${decimal(w[1])} (${pctOf(w[1],fact)})`} ${unit}`:none;
  const paid=plan>(w?.[0]||0)||fact>(w?.[1]||0);
  return {key,dec,unit,plan,fact,complete,sub,title:`${row.label} (${unit})`,
   planSegs:split(plan,w?.[0],'План'),factSegs:split(fact,w?.[1],complete?'Факт':'Измерено'),
   legend:withWar?[...(paid?[{cls:'fact-solid',label:'платные'}]:[]),{cls:'war',label:'гарантия'}]:null};
 });
 if(!cards.length)return '';
 const html=cards.map(c=>metricBulletCard({...c,polarity:'cost',wide:cards.length===1})).join('');
 return `<div class="pg-rings pg-bullets pg-b-volume" role="group" aria-label="${esc(title)}: план и факт"><div class="pg-b-grid">${html}</div></div>`;
}

// Очередь для статистики: что мешает посчитать разницу полностью.
function review(u){
 if(u.level!=='period')return '';
 const gps=u.trips.filter(canReview),open=u.tasks.filter(t=>!t.closed),future=u.trips.filter(t=>!t.accepted&&!canReview(t));
 const group=(title,rows)=>rows.length?`<div class="pg-queue-h">${esc(title)} · ${rows.length}</div>`+rows.join(''):'';
 const row=(link,note,action='')=>`<div class="pg-queue-row">${link}<span>${note}</span>${action}</div>`;
 const body=group('Ждёт сверки GPS',gps.map(t=>row(tripLink(t.id,t.number),esc(join([t.title,t.date])),`<button type="button" class="pg-queue-act" data-pw="journal" data-id="${esc(t.id)}">Сверить</button>`)))+
  group('Нет факта работ',open.map(t=>row(taskLink(t.id,t.number),esc(t.title||''),t.can_accept?`<button type="button" class="pg-queue-act" data-pw="stats-accept" data-id="${esc(t.id)}">Внести факт</button>`:'<span class="dim">Приёмка пока недоступна</span>')))+
  group('Выезды в плане и в пути',future.map(t=>row(tripLink(t.id,t.number),esc(join([t.title,t.date])))));
 const stage=u.complete?'Всё принято':u.fact?'Частичный факт':u.trips.length?'Нет подтверждений':'Нет выездов';
 const margin=n=>num(n)==null?'—':decimal(Math.round(num(n)*10)/10)+'%';
 // С временем событий по заявкам маржа — по итогам строки «Всё за период», а не по серверной.
 const own=(i,c)=>u.values[i]?(u.values[i]-u.values[c])/u.values[i]*100:null;
 const marginText='Маржа · план '+margin(u.office?own(0,2):u.fin.plan?.margin)+' · факт '+(u.complete?margin(u.office?own(1,3):u.fin.fact?.margin):'—');
 return `<section class="pg-queue st-review" aria-label="Готовность финансов"><div class="pg-queue-top"><b>${stage}</b><span>Принято выездов ${u.tripsAccepted} из ${u.trips.length}. Закрыто заданий ${u.tasksClosed} из ${u.tasks.length}.</span><span class="pg-queue-margin">${marginText}</span></div>${body||'<div class="pg-queue-row"><span class="dim">Всё принято — разница посчитана полностью.</span></div>'}</section>`;
}

const ROOTS={task:taskRoot,request:requestRoot,trip:tripRoot,period:periodRoot};
const TITLES={task:'Задание',request:'Заявка',trip:'Выезд',period:'Финансы периода'};
const LEVEL_KIND={task:'order',request:'job',trip:'trip'};
export function renderPlanFact(unit,state,options={}){
 const ctx={unit,details:options.details||new Map(),routes:options.routes||new Map(),focus:state.focus,options};
 const root=ROOTS[unit.level](unit,ctx);
 const coin=options.currency||'грн';
 const title=(unit.level==='period'?TITLES.period:TITLES[unit.level]+(unit.number!=null||unit.id?' '+entityCode(LEVEL_KIND[unit.level],{id:unit.id,number:unit.number}):''))+' · '+coin;
 const table=gridTable(root,{branches:state.branches,title,hunt:!!state.hunt});
 const s=status(unit),hot=hotKeys(root),over=root.g?.[1]&&Math.round(root.g[1].d/100)>0?root.g[1].d:0;
 // Перерасход есть — кнопка раскрывает все ветки, где он живёт.
 if(hot.length&&!s.warning)s.notes.unshift(ico('alert')+'<span class="pg-bar-over">'+(over?'Расход выше плана на '+kop(over)+' грн по принятой части.':'Есть статьи с перерасходом.')+'</span>');
 const jump=hot.length?`<button type="button" class="command primary pg-jump" data-tree="overspend" data-keys="${esc(hot.join(' '))}">${ico('alert')}К перерасходу</button>`:'';
 const acts=jump+actions(unit,ctx,!!jump);
 const bar=`<div class="pg-bar${s.warning?' loss':''}"><div class="pg-bar-text">${s.flag}${s.text?'<span>'+esc(s.text)+'</span>':''}${s.notes.map(n=>'<div class="pg-bar-note">'+n+'</div>').join('')}</div>`+
  `<div class="pg-bar-acts">${acts?'<div class="cmds">'+acts+'</div>':''}${toggleAllButtons('data-tree')}</div></div>`;
 return `<div class="pf-tree pf-grid"><div class="pg-area">${bar}${table}`+
  `<p class="pg-legend">«Себестоимость · на нас» заполняет только «Расход», «Приход · клиенту» — только «Приход». Разница — по принятой части: в строках «Частично» план — только принятой части, «+N ждёт» — план, который ещё не принят; «—» — факта нет.</p>`+
  `${review(unit)}${volume(unit,state,ctx)}${tripFieldWork(unit,options.tracks?.get(unit.id))}</div></div>`;
}

// Первое открытие: видны первые уровни. Переход из выезда в задание и
// обратно раскрывает именно эту долю.
export function initialGridState(unit,{fromTask,fromTrip,inherit,remembered,metric}={}){
 const saved=inherit||remembered;
 let branches=saved?.branches||branchState();
 const open=keys=>{for(const k of keys)branches=setBranch(branches,k,true)};
 let focus=saved?.focus||null;
 if(unit.level==='task'){
  const active=unit.links?.find(r=>r.id===fromTrip);
  if(active){focus=active.id+':'+active.tid;open(['circle:'+focus,'art:'+focus+':0']);if(unit.links.length>1)open(['expand:'+unit.id])}
  else if(!saved)open(['branch:'+unit.id,...(unit.links.length===1?['circle:'+unit.links[0].id+':'+unit.links[0].tid]:unit.links.length?['expand:'+unit.id]:[])]);
 }else if(unit.level==='trip'){
  const active=unit.links?.find(r=>r.tid===fromTask);
  if(active){focus=active.id+':'+active.tid;open(['art:'+unit.id+':all:0','side:'+unit.id+':all:0:inc','side:'+unit.id+':all:0:cost'])}
  else if(!saved)open([0,1,2].map(i=>'art:'+unit.id+':all:'+i));
 }else if(!saved)open(unit.level==='request'?['works:'+unit.id,'transport:'+unit.id]:['works:period','transport:period']);
 return {metric:metric??saved?.metric??0,branches,focus};
}

// Данные периода из fin_period_finance: те же четыре суммы в копейках.
// events — ответ fin_event_costs за период: время событий по заявкам в расходе периода (этап 3а).
export function buildPeriodPlanFact(fin,events=null){
 if(!fin)return null;
 const office=officeCosts(events);
 const p=fin.plan||{},f=fin.fact||null;
 const tasks=(fin.tasks||[]).map(t=>({...t,values:money(add(t.plan?.work,t.plan?.parts),t.fact?add(t.fact.work,t.fact.parts):null,
  add(t.plan?.labor,t.plan?.parts_cost),t.fact?add(t.fact.labor,t.fact.parts_cost):null)}));
 const trips=(fin.trips||[]).map(t=>({...t,parts:t.parts||[],values:sum((t.parts||[]).map(x=>money(x.plan?.income,x.fact?.income,x.plan?.cost,x.fact?.cost)))}));
 const tasksClosed=fin.tasks_closed??tasks.filter(t=>t.closed).length,tripsAccepted=fin.trips_accepted??trips.filter(t=>t.accepted).length;
 // Расход периода — с временем событий по заявкам; факт событий — когда у периода уже есть факт.
 const values=money(p.revenue,f?.revenue,p.cost,f?.cost);
 if(office){values[2]=(values[2]??0)+(office.values[2]??0);if(values[3]!=null)values[3]+=office.values[3]??0;}
 return {level:'period',id:'period',from:fin.from,to:fin.to,fin,complete:!!fin.complete&&!office?.pending,fact:!!f,tasks,trips,tasksClosed,tripsAccepted,
  partial:!fin.complete||!!office?.pending,values,office,
  works:money(add(p.work,p.parts),f&&tasksClosed?add(f.work,f.parts):null,add(p.labor,p.parts_cost),f&&tasksClosed?add(f.labor,f.parts_cost):null),
  road:money(p.road,f&&tripsAccepted?f.road:null,p.travel_cost,f&&tripsAccepted?f.travel_cost:null)};
}
