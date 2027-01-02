import {overtimeByDay,reasonLabels} from './core/planner-overtime.js';
import {references,engineerDays} from './statistics-details.js';
import {cleanField,cleanOperations} from '../supabase/functions/stats-ai/details.js';
import {plannerEscape as esc,plannerNumber as num,plannerShort as short,plannerPersonName,plannerIcon as icon} from './planner-view.js';
import {periodTotals} from './statistics-ai.js';
import {infoHint} from './info-hints.js';
import {toggleAllButtons} from './ui/branch-state.js';
import {canReview} from './fin/plan-fact-data.js';
import {plannerWarrantyLoad,plannerFactOvertime,plannerPendingPlan} from './core/planner-statistics.js';
import {measureTable} from './fin/plan-fact-grid.js';
import {statBulletsSection,statKpiTiles} from './fin/stat-bullets.js';
import {loadChronology,weeklyDays,plannedOvertime,aboveFund} from './fin/load-chart.js';
import {plannerCapacity,plannerLocalTime,plannerDate} from './core/planner-workspace.js';
import {plannerAbsenceHours,plannerAbsenceDay,plannerAbsenceLabel} from './core/planner-absence.js';

import {orderLabel,tripLabel} from './entity-codes.js';
const heading=(step,title,hint,right='')=>`<header class="stat-card-head"><span class="stat-step">${step}</span><h3>${esc(title)}</h3>${infoHint(hint,'О разделе '+title).replace('class="qm"','class="qm stat-info"').replace('>?</button>','>'+icon('info')+'</button>')}${right}</header>`;

const count=n=>n==null?'—':Number(n).toLocaleString('ru-RU',{maximumFractionDigits:2});
const hh=n=>n==null?'—':count(Math.round(n*10)/10);
const signed=n=>(n>0?'+':'')+count(n);
const note=text=>`<p class="stat-note">${esc(text)}</p>`;
const pct0=(a,b)=>b>0&&a!=null?Math.round(a/b*100)+'%':'—';
// Показатель строки: план, факт, разница и её процент в формате таблиц план-факта.
function measure(p,f,complete,percent){
 // Проценты загрузки — до десятых: «45,1», а не «45,11».
 if(percent){p=p==null?p:Math.round(p*10)/10;f=f==null?f:Math.round(f*10)/10;}
 const known=complete&&p!=null&&f!=null,diff=known?Math.round((f-p)*100)/100:null;
 return {p:count(p),f:count(f),d:diff==null?'—':percent?signed(diff)+' п.п.':signed(diff),
  pct:diff&&!percent&&p?signed(Math.round(diff/Math.abs(p)*1000)/10)+'%':'',tone:diff?'':'still'};
}
const sum=xs=>xs.reduce((a,b)=>a+(b??0),0);
// Строка «Из них по гарантии»: те же «План · Факт · ±», в колонке ± ещё доля «план → факт».
// Пока факт есть не по всем, доля факта — по принятой части, строка помечена «Частично»
// (так же, как «Гарантийность» в блоке «Выездная работа»).
function warRow(p,f,totalP,totalF,complete,sub){
 const m=measure(p,f,complete),partial=!complete&&f!=null&&totalF>0;
 const share=[totalP?Math.round((p??0)/totalP*100)+'%':'',f!=null&&totalF?Math.round(f/totalF*100)+'%':''].filter(Boolean).join(' → ');
 return {label:'Из них по гарантии',sub:partial?[sub,'факт — по принятой части'].filter(Boolean).join(' · '):sub,chips:partial?['part']:[],m:{...m,pct:share}};
}
const entity=(kind,id,label)=>`<button type="button" class="pg-link" data-pw="entity" data-kind="${kind}" data-id="${esc(id)}">${esc(label)} →</button>`;
const aside=(attrs,label)=>`<button type="button" class="pg-link pg-aside" ${attrs}>${esc(label)}</button>`;
const tripChip=t=>t.status==='done'?'ok':t.status==='finished'?'wait':'none';
// Дни ветки. В часах — как у «На объектах»; в дереве загрузки (fund) — в п.п. фонда отдела,
// чтобы дни складывались в строку над ними; часы и смена — в подписи.
function dailyRows(plan,actual,complete,{fund=0,shift=null,done='измерено'}={}){
 const days=new Map();
 const day=date=>{if(!days.has(date))days.set(date,{plan:0,fact:null});return days.get(date);};
 for(const r of plan)day(r.date).plan+=r.end-r.start;
 for(const r of actual){const d=day(r.date);d.fact=(d.fact??0)+r.hours;}
 const pp=h=>h==null?null:h/fund*100;
 return [...days].sort(([a],[b])=>a.localeCompare(b)).map(([date,d])=>({plain:short(date),
  sub:fund?esc(`${hh(d.plan)} ч${d.fact==null?'':' · '+done+' '+hh(d.fact)+' ч'}${shift?' · смена '+hh(shift(date))+' ч':''}`):'ч',
  link:`<button type="button" class="pg-link" data-pw="stats-day" data-date="${date}">${short(date)} →</button>`,
  m:fund?measure(pp(d.plan),pp(d.fact),complete,true):measure(d.plan,d.fact,complete)}));
}
// «отпуск» — если за период у всех отсутствие с одной причиной, иначе «отсутствие».
function absenceLabel(data,people,state){
 const reasons=new Set();
 for(const person of people)for(let date=state.from;date<=state.to;date=plannerDate(date,1)){const day=plannerAbsenceDay(person,date,data.settings);if(day&&!day.requested&&day.lost)reasons.add(day.reason);}
 return reasons.size===1?plannerAbsenceLabel([...reasons][0]).toLowerCase():'отсутствие';
}
// Блок 01 — то же дерево, что у финансов: рейки, чипы, «План · Факт · ±».
function operations(data,state,actor,summary,people,rows,onTotals){
 const source=summary.metrics,{tasks,trips}=source.sources,personal=actor.role==='engineer';
 // Для графиков показываем известную часть, для производных показателей блока 03
 // сохраняем строгую полноту исходных сумм. Нет измерений — прочерк, не ноль.
 const measured=key=>{
  const values=trips.map(t=>t[key]).filter(Number.isFinite);
  return values.length?sum(values):null;
 };
 const m={...source,kmFact:measured('kmFact'),presenceFact:measured('presenceFact'),
  durationPlan:source.tripDurationPlan,durationFact:measured('durationFact')};
 const available=!data.notices?.length,allAccepted=m.trips>0&&m.trips===m.completed,reviewed=allAccepted&&available;
 const volumeReady=m.tasks===m.accepted&&available&&tasks.every(t=>t.fact!=null);
 const hoursReady=available&&!summary.presenceUnknown&&!summary.nonFieldUnknown&&(m.trips>0?reviewed:(summary.nonField?.known||0)>0);
 const top=(key,label,unit,p,f,kids,{complete=true,percent=false,sub=''}={})=>({key,label:esc(label),sub:[unit,sub].filter(Boolean).join(' · '),
  kids,m:measure(p,f,complete,percent),chips:complete||f==null?[]:['part']});
 const warChip='<span class="pg-chip war">Гарантия</span>';
 const norm=top('norm',personal?'Объём заданий':'Принятые работы','нормо-ч',m.normPlan,m.normFact,tasks.map(t=>({
  link:entity('order',t.id,orderLabel(t)),plain:orderLabel(t),sub:esc(t.title||''),
  chips:[t.closed?'closed':t.fact==null?'none':'part',...(t.warrantyPlan||t.warrantyFact?[warChip]:[])],extra:t.job_id?aside(`data-pw="entity" data-kind="request" data-id="${esc(t.job_id)}"`,'Заявка →'):'',
  m:measure(t.plan,t.fact,t.closed)})),{complete:volumeReady});
 // Логист не видит условий работ и планов выездов — гарантию ему не показываем.
 const warrantyOn=actor.role!=='logist';
 if(warrantyOn)norm.war=warRow(m.warrantyNormPlan,m.warrantyNormFact,m.normPlan,m.normFact,volumeReady,'гарантийные работы по условиям');
 const wkm=state.warrantyKm?.data,tripWar=t=>wkm?.get(t.id);
 const byTrip=(key,label,unit,ready)=>top(key,label,unit,m[key+'Plan'],m[key+'Fact'],trips.map(t=>({
  link:entity('trip',t.id,tripLabel(t)),plain:tripLabel(t),sub:esc([short(t.date),t.title,key==='km'&&tripWar(t)?.circles?tripWar(t).circles:''].filter(Boolean).join(' · ')),
  chips:[tripChip(t),...(key==='km'&&tripWar(t)?.share?[warChip]:[])],extra:actor.role==='admin'&&canReview(t)?aside(`data-pw="journal" data-id="${esc(t.id)}"`,'Сверка GPS →'):'',
  m:measure(t[key+'Plan'],t[key+'Fact'],t.status==='done'&&t[key+'Fact']!=null)})),{complete:ready});
 const dayHours=(kind,label,plan,actual,entries,complete)=>top(kind,label,'ч',plan,actual,dailyRows(rows.filter(r=>r.kind===kind),entries,complete),{complete});
 const nonFieldDaily=summary.nonField?.daily||[],allWorkActual=[...summary.confirmed,...nonFieldDaily];
 const fieldActual=[...summary.confirmed,...summary.road.daily],capacity=summary.capacity.hours;
 const nonFieldComplete=!summary.nonFieldUnknown&&(summary.nonField?.known||0)>0;
 // Невыездная работа — задания в депо и удалённые; дорога и работа на объектах — выездная;
 // офис и совещания — события графика. Вся ветка загрузки — в п.п. фонда отдела: инженеры,
 // их части и дни складываются в строку над ними. Своя загрузка инженера (% его фонда) — в подписи.
 const deskWork=r=>r.kind==='work'&&['depot','remote'].includes(r.order?.work_mode),officeDaily=summary.office?.daily||[];
 const share=h=>capacity?h/capacity*100:null,span=xs=>xs.reduce((n,r)=>n+r.end-r.start,0);
 const own=(h,f)=>f?(Math.round(h/f*1000)/10).toLocaleString('ru-RU')+'%':'—';
 // Отсутствие (этап 2) уменьшает фонд: в подписи — на сколько и почему.
 const absent=plannerAbsenceHours(data.settings,people,state.from,state.to);
 const engineers=[];
 const load=top('capacity',personal?'Моя загрузка с дорогой':'Загрузка с дорогой','%',share(summary.plan),
  summary.complete?share(summary.fact):null,people.map(id=>{
   const fund=plannerCapacity([id],state.from,state.to,data.settings).hours,shift=date=>plannerCapacity([id],date,date,data.settings).hours;
   const planned=rows.filter(r=>r.person===id),field=planned.filter(r=>r.kind!=='event'&&!deskWork(r)),desk=planned.filter(deskWork),events=planned.filter(r=>r.kind==='event');
   const fieldMeasured=fieldActual.filter(r=>r.engineer===id),fieldDone=fieldMeasured.reduce((n,r)=>n+r.hours,0);
   const deskMeasured=nonFieldDaily.filter(r=>r.engineer===id),deskDone=deskMeasured.reduce((n,r)=>n+r.hours,0);
   const officeMeasured=officeDaily.filter(r=>r.engineer===id),officeDone=officeMeasured.reduce((n,r)=>n+r.hours,0);
   const work=span(field.filter(r=>r.kind==='work')),road=span(field.filter(r=>r.kind==='road')),deskH=span(desk),officeH=span(events);
   const deskHasFact=deskMeasured.length>0||(nonFieldComplete&&deskH>0);
   const hasMeasured=fieldMeasured.length>0||deskHasFact||officeMeasured.length>0,done=fieldDone+deskDone+officeDone;
   if(actor.role==='admin'&&onTotals)engineers.push({engineer:engineers.length+1,fund,
    field:[work+road,fieldMeasured.length?fieldDone:null],nonField:[deskH,deskHasFact?deskDone:null],
    office:events.length||officeMeasured.length?[officeH,officeMeasured.length?officeDone:null]:null,
    days:engineerDays(field,desk,fieldMeasured,deskMeasured,summary.road.daily.filter(r=>r.engineer===id),shift,events,officeMeasured)});
   const lead=personal?'':`своя загрузка ${own(work+road+deskH+officeH,fund)} · `;
   const fieldNode={key:'engineer:'+id+':field',label:'Выездная',sub:esc(`${personal?'':'своя '+own(work+road,fund)+' · '}работа на объектах ${hh(work)} ч + дорога ${hh(road)} ч`),
    kids:dailyRows(field,fieldMeasured,summary.complete,{fund:capacity,shift}),chips:!summary.complete&&fieldMeasured.length?['part']:[],
    m:measure(share(work+road),fieldMeasured.length?share(fieldDone):null,summary.complete,true)};
   const deskReady=nonFieldComplete&&deskHasFact;
   const deskNode={key:'engineer:'+id+':office',label:'Невыездная',sub:esc(`${personal?'':'своя '+own(deskH,fund)+' · '}депо и удалённо · ${hh(deskH)} ч${deskHasFact?` · факт ${hh(deskDone)} ч`:(deskH?' · факта пока нет':'')}`),
    kids:desk.length||deskMeasured.length?dailyRows(desk,deskMeasured,deskReady,{fund:capacity,shift}):[],chips:!deskReady&&deskMeasured.length?['part']:[],
    m:measure(share(deskH),deskHasFact?share(deskDone):null,deskReady,true)};
   // Офис и совещания: замера нет, факт — прошедшее время событий по графику.
   const officeNode=events.length||officeMeasured.length?{key:'engineer:'+id+':events',label:'Офис и совещания',
    sub:esc(`${personal?'':'своя '+own(officeH,fund)+' · '}события графика · ${hh(officeH)} ч${officeMeasured.length?` · прошло ${hh(officeDone)} ч`:' · ещё не прошли'}`),
    kids:dailyRows(events,officeMeasured,summary.complete,{fund:capacity,shift,done:'прошло'}),chips:!summary.complete&&officeMeasured.length?['part']:[],
    m:measure(share(officeH),officeMeasured.length?share(officeDone):null,summary.complete,true)}:null;
   const away=absent.byPerson.get(id)||0;
   return {key:'engineer:'+id,label:esc(plannerPersonName(data,id)),sub:esc(`${personal?'':'вклад в загрузку отдела · '}${lead}фонд ${hh(fund)} ч${away?` (отсутствие −${hh(away)} ч)`:''} · план ${hh(span(planned))} ч · измерено ${hasMeasured?hh(done):'—'} ч`),
    kids:[fieldNode,deskNode,...(officeNode?[officeNode]:[])],m:measure(share(span(planned)),summary.complete?share(done):null,summary.complete,true)};
  }),{percent:true,sub:`фонд ${hh(capacity)} ч · план ${hh(summary.plan)} ч${summary.office?.plan>0?` · из них офис ${hh(summary.office.plan)} ч`:''} · измерено ${summary.known?hh(summary.fact):'—'} ч`});
 // Гарантийная загрузка: абсолютная — доля фонда, относительная — доля самой загрузки.
 const warLoad=warrantyOn&&wkm?plannerWarrantyLoad(data,rows,allWorkActual,summary.road.daily,id=>wkm.get(id)?.share??null):null;
 if(warrantyOn&&capacity){
  if(warLoad){
   const abs=x=>x/capacity*100,rel=(w,t)=>t?Math.round(w/t*100)+'%':'';
   const lm=measure(abs(warLoad.plan),summary.complete?abs(warLoad.fact):null,summary.complete,true);
   // В «±», как у других строк гарантии, — доля от родителя, т. е. от самой загрузки.
   load.war={label:'Из них по гарантии',sub:`% фонда · ${hh(warLoad.plan)} из ${hh(summary.plan)} ч загрузки`,
    m:{...lm,pct:[rel(warLoad.plan,summary.plan),summary.complete?rel(warLoad.fact,summary.fact):''].filter(Boolean).join(' → ')}};
  }else load.war={label:'Из них по гарантии',sub:state.warrantyKm?.error?'план выездов недоступен':'загружаем круги выездов…',m:{p:'…',f:'…',d:''}};
 }
 const roadFact=summary.road.known>0?summary.road.hours:null,roadReady=reviewed&&summary.road.complete&&!summary.category;
 const tripReady=allAccepted&&m.durationKnown===m.trips;
 const roadVehicleParts=[m.roadDurationPlan!=null?`план ${hh(m.roadDurationPlan)} ч`:'',m.roadDuration!=null?`факт ${hh(m.roadDuration)} ч`:''].filter(Boolean).join(' · ');
 const roadNode=dayHours('road',personal?'Моя дорога':'Время в дороге',summary.roadPlan,roadFact,summary.road.daily,roadReady);
 roadNode.sub=[personal?'ч':'чел.-ч команды',roadVehicleParts?'машина · '+roadVehicleParts:''].filter(Boolean).join(' · ');
 const tripNode=byTrip('duration',personal?'Продолжительность моих выездов':'Продолжительность выездов',
  `ч без умножения на экипаж · подтверждено ${m.completed} из ${m.trips}`,tripReady);
 const hours=personal?
  [dayHours('work','Моё время работы',summary.workPlan,summary.workFact,allWorkActual,hoursReady)]:
  [byTrip('presence','На объектах','чел.-ч',allAccepted&&m.hoursKnown===m.trips)];
 const kmNode=byTrip('km',personal?'Пробег моих выездов':'Пробег','км',reviewed&&m.kmKnown===m.trips);
 // Км по гарантии: доля машины по кругам с флагом гарантии (план выезда).
 const kmWar=wkm&&trips.every(t=>wkm.has(t.id))?[sum(trips.map(t=>(t.kmPlan??0)*(wkm.get(t.id).share||0))),
  // Факт — по принятым выездам, как и сам «Пробег»; пока принятых нет — прочерк.
  trips.some(t=>t.kmFact!=null)?sum(trips.filter(t=>t.kmFact!=null).map(t=>t.kmFact*(wkm.get(t.id).share||0))):null]:null;
 if(warrantyOn)kmNode.war=kmWar?warRow(kmWar[0],kmWar[1],m.kmPlan,m.kmFact,reviewed&&m.kmKnown===m.trips,'доли машины по гарантийным кругам'):
  {label:'Из них по гарантии',sub:state.warrantyKm?.error?'план выездов недоступен':'загружаем круги выездов…',m:{p:'…',f:'…',d:''}};
 // Визуальный блок 01 (Вариант A): главная карточка «Загрузка» (чел·ч + % фонда + хронология)
 // и сетка 5 Bullet-карточек (нормочасы, присутствие, дорога, километраж, длительность выездов).
 const withWar=warrantyOn&&!!warLoad;
 // Плановые сверхурочные — по каждому человеку отдельно: его часы за день сверх его смены.
 // Переработка одного не гасится простоем другого; черта на графике — сумма смен выбранных людей.
 const overtime=new Map(),planByReason={},factByReason={};
 for(const id of people){
  const byDay=new Map();
  for(const r of rows)if(r.person===id){if(!byDay.has(r.date))byDay.set(r.date,[]);byDay.get(r.date).push(r);}
  for(const [date,h] of byDay){
   const {total:over,totals}=overtimeByDay(id,date,h,data.settings);
   for(const [reason,value] of Object.entries(totals))planByReason[reason]=(planByReason[reason]||0)+value;
   if(over>0.005){const o=overtime.get(date)||{hours:0,who:[]};o.hours+=over;o.who.push([plannerPersonName(data,id),over]);overtime.set(date,o);}
  }
 }
 const actualOver=new Map();
 const overFact=summary.known?plannerFactOvertime(data,people,[...allWorkActual,...officeDaily],summary.road.daily,withWar?id=>wkm.get(id)?.share??0:null,actualOver,factByReason):null;
 const pending=plannerPendingPlan(data,rows,source.sources,warrantyOn?wkm:null,summary.office);
 const chronoDays=summary.daily.map(d=>({date:d.date,plan:d.v,pending:pending.daily.get(d.date),fact:d.f,known:d.known,cap:d.cap,war:withWar?warLoad.daily.get(d.date)?.plan??0:0,
  office:d.office||0,officeFact:d.officeFact||0,
  actualOver:actualOver.get(d.date)||0,over:overtime.get(d.date)?.hours||0,overWho:people.length>1?(overtime.get(d.date)?.who||[]):[]}));
 const overPlan=plannedOvertime(chronoDays);
 const extraPlan=aboveFund(summary.plan,capacity),extraFact=aboveFund(summary.known?summary.fact:null,capacity);
 // Период длиннее месяца можно смотреть по неделям: те же план, факт и фонд, суммы за неделю.
 // Пока выбор не сделан, на телефоне — недели, на компьютере — дни.
 const weeksOn=chronoDays.length>31,weekly=weeksOn&&(state.statsWeeks??!!state.mobile);
 const chartDays=weekly?weeklyDays(chronoDays):chronoDays;
 const hasExcess=chartDays.some(d=>aboveFund(d.plan,d.cap)>=.05||(d.known&&aboveFund(d.fact,d.cap)>=.05));
 // Две независимые справочные строки, не дополнительные слагаемые загрузки.
 if(overPlan>=.05||overFact?.total>=.05){
  const detail=Object.keys(reasonLabels).filter(key=>planByReason[key]||factByReason[key]).map(key=>
   top('overtime-'+key,reasonLabels[key],'ч',planByReason[key]||0,overFact?factByReason[key]||0:null,[],{complete:summary.complete}));
  load.kids.push(top('overtime','Сверхурочные','ч',overPlan,overFact?.total??null,detail,{complete:summary.complete,sub:'по личным сменам'}));
 }
 if(extraPlan>=.05||extraFact>=.05)load.kids.push(top('excess','Сверх фонда','ч',extraPlan,extraFact,[],{complete:summary.complete,sub:'за период'}));
 const root={kids:[norm,...hours,roadNode,kmNode,tripNode,load]};
 const table=measureTable(root,{branches:state.statsBranches,title:'Показатель',
  toggle:key=>`data-pw="stats-branch" data-key="${esc(key)}"`});
 const chart=loadChronology(chartDays,{complete:summary.complete,warranty:withWar,breakUnknown:true,skipOff:true,today:plannerLocalTime(Date.now()).date,weeks:weekly});
 const splitSegs=(total,warVal,unit,side,paidLabel)=>{
  if(total==null||!(total>0))return [];
  if(warrantyOn&&warVal!=null&&warVal>0){
   const w=Math.min(total,Math.max(0,warVal)),p=Math.max(0,total-w);
   return [...(w>0?[{v:w,kind:'war',label:`${side}: гарантия ${hh(w)} ${unit}`}]:[]),
    ...(p>0?[{v:p,kind:'paid',label:`${side}: ${paidLabel} ${hh(p)} ${unit}`}]:[])];
  }
  return [{v:total,kind:'paid',label:`${side}: ${hh(total)} ${unit}`}];
 };
 const kmReady=reviewed&&m.kmKnown===m.trips;
 const presPlan=personal?summary.workPlan:m.presencePlan,presFact=personal?summary.workFact:m.presenceFact;
 const presReady=personal?hoursReady:allAccepted&&m.hoursKnown===m.trips;
 const presWarP=!warrantyOn?null:personal?(withWar?warLoad.workPlan:null):m.presenceWarPlan;
 const presWarF=!warrantyOn?null:personal?(withWar?warLoad.workFact:null):m.presenceWarFact;
 // Разложение длительности выездов на объектах / дорога / ожидание (ч машины без умножения на команду).
 let tripFactSegs=null,tripLegend=null;
 const tripInfo=`подтверждено ${m.completed} из ${m.trips}`;
 let tripSub=m.trips?'без умножения на экипаж · '+tripInfo:'выездов за период нет';
 if(m.durationFact>0&&m.tripDuration!=null&&m.roadDuration!=null){
  const road=m.roadDuration,stops=m.tripStoppedDuration,wait=m.tripWaitDuration;
  // Не растягиваем неполную или пересекающуюся расшифровку до длины выезда.
  if(stops!=null&&wait!=null&&Math.abs(stops+road+wait-m.tripDuration)<0.001){
   tripFactSegs=[
    {v:stops,kind:'paid',label:`На объектах: ${hh(stops)} ч`},
    {v:road,kind:'road',label:`В дороге: ${hh(road)} ч`},
    {v:wait,kind:'wait',label:`Ожидание / прочее: ${hh(wait)} ч`}
   ];
   tripLegend=[{cls:'fact-solid',label:'на объектах'},{cls:'trip-road',label:'дорога'},{cls:'trip-wait',label:'ожидание / прочее'}];
   tripSub=`без умножения на экипаж · на объектах ${hh(stops)} ч + дорога ${hh(road)} ч + ожидание / прочее ${hh(wait)} ч`;
  }else if(stops==null&&road<=m.tripDuration){
   const other=m.tripDuration-road;
   tripFactSegs=[{v:other,kind:'paid',label:`На объектах и прочее: ${hh(other)} ч`},{v:road,kind:'road',label:`В дороге: ${hh(road)} ч`}];
   tripLegend=[{cls:'fact-solid',label:'на объектах и прочее'},{cls:'trip-road',label:'дорога'}];
   tripSub=`без умножения на экипаж · дорога ${hh(road)} ч · ${tripInfo}`;
  }
 }
 const incompleteRoad=summary.road.unknown+(summary.road.partial||0);
 const roadGpsGap=incompleteRoad>0?`без полного GPS: ${incompleteRoad} из ${summary.road.known+summary.road.unknown} выездов`:'';
 const roadTip=[
  summary.road.routeHours>0?`по маршрутизатору ${hh(summary.road.routeHours)} чел.-ч`:'',
  summary.road.gapHours>0?`короткие разрывы GPS в пути ${hh(summary.road.gapHours)} чел.-ч`:'',
  summary.road.partial?'неподтверждённые интервалы исключены':''
 ].filter(Boolean).join(' · ');
 const roadSegs=splitSegs(roadFact,withWar?warLoad.roadFact:null,'чел.-ч',roadReady?'Факт':'Измерено','прочие');
 if(roadTip)for(const seg of roadSegs)seg.label+=' · За весь период · '+roadTip;
 const normSub=!m.tasks?'заданий за период нет':warrantyOn?`гарантия ${hh(m.warrantyNormPlan)} → ${hh(m.warrantyNormFact)} нормо-ч`:'объём заданий за период';
 const kmSub=!m.trips?'выездов за период нет':warrantyOn?(kmWar?`гарантия ${hh(kmWar[0])} (${pct0(kmWar[0],m.kmPlan)}) → ${kmWar[1]==null?'—':`${hh(kmWar[1])} (${pct0(kmWar[1],m.kmFact)})`} км`:(state.warrantyKm?.error?'план выездов недоступен':'гарантия: загружаем…')):'пробег выездов за период';
 const loadData={title:personal?'Моя загрузка (чел·ч и % фонда)':'Загрузка отдела (чел·ч и % фонда)',
   cap:capacity,plan:summary.plan,pending:pending.load,fact:summary.known?summary.fact:null,complete:summary.complete&&!pending.load.total,
   war:withWar?{plan:warLoad.plan,fact:warLoad.fact}:null,warLoading:warrantyOn&&!warLoad&&!state.warrantyKm?.error,
   office:summary.office?.plan>0||summary.office?.fact>0?{plan:summary.office.plan,fact:summary.office.fact}:null,
   absence:absent.total>0?{hours:absent.total,label:absenceLabel(data,people,state)}:null,
   overPlan,overFact};
 // Плитки итогов — первыми, над графиками и таблицей.
 const tiles=statKpiTiles(loadData);
 const charts={warFirst:!!state.statsWarFirst,
  load:loadData,
  chrono:{chart,pending:chronoDays.some(d=>d.pending?.total>0),period:short(state.from)+' — '+short(state.to),workDays:chronoDays.filter(d=>d.cap>0).length,
   war:withWar,ot:overPlan>=.05||overFact?.total>=.05,excess:hasExcess,cap:capacity,weeks:weeksOn?weekly:null,office:chronoDays.some(d=>d.office>=.05)},
  metrics:[
   {key:'norm',pending:pending.norm,title:personal?'Нормочасы (мои задания)':'Нормочасы (оплаченные работы)',unit:'нормо-ч',dec:1,polarity:'volume',
    plan:m.normPlan,fact:m.normFact,complete:volumeReady,
    planSegs:splitSegs(m.normPlan,m.warrantyNormPlan,'нормо-ч','План','платные'),
    factSegs:splitSegs(m.normFact,m.warrantyNormFact,'нормо-ч',volumeReady?'Факт':'Измерено','платные'),
    sub:normSub,
    bottomNote:warrantyOn&&m.normPlan>0&&m.normFact>0?
     `${volumeReady?'Оплаченный объём':'По принятой части'} · гарантия ${pct0(m.warrantyNormPlan,m.normPlan)} → ${pct0(m.warrantyNormFact,m.normFact)}`:null},
   {key:'presence',pending:personal?pending.work:pending.presence,title:personal?'Человекочасы (моя работа)':'Человекочасы (фактическое присутствие)',unit:'чел.-ч',dec:1,polarity:'cost',
    plan:presPlan,fact:presFact,complete:presReady,
    planSegs:splitSegs(presPlan,presWarP,'чел.-ч','План','прочие'),
    factSegs:splitSegs(presFact,presWarF,'чел.-ч',presReady?'Факт':'Измерено','прочие'),
    sub:[personal?'объекты, депо и удалённо':'на объектах',warrantyOn&&presWarP!=null?`гарантия ${hh(presWarP)} → ${presWarF==null?'—':hh(presWarF)} ч`:''].filter(Boolean).join(' · ')},
   {key:'road',pending:pending.road,title:personal?'Моё время в дороге':'Время в дороге',unit:'чел.-ч',dec:1,polarity:'cost',
    plan:summary.roadPlan,fact:roadFact,complete:roadReady,
    planSegs:splitSegs(summary.roadPlan,withWar?warLoad.roadPlan:null,'чел.-ч','План','прочие'),
    factSegs:roadSegs,
    sub:[roadVehicleParts?`машина: ${roadVehicleParts}`:'дорога команды',roadGpsGap,withWar?`гарантия ${hh(warLoad.roadPlan)} → ${roadFact==null?'—':hh(warLoad.roadFact)} ч`:(warrantyOn&&!warLoad&&!state.warrantyKm?.error?'гарантия: загружаем…':'')].filter(Boolean).join(' · ')},
   {key:'km',pending:pending.km,title:personal?'Километраж моих выездов':'Километраж',unit:'км',dec:0,polarity:'cost',
    plan:m.kmPlan,fact:m.kmFact,complete:kmReady,
    planSegs:splitSegs(m.kmPlan,kmWar?.[0]??null,'км','План','платные'),
    factSegs:splitSegs(m.kmFact,kmWar?.[1]??null,'км',kmReady?'Факт':'Измерено','платные'),
    sub:kmSub},
   {key:'trip',pending:pending.duration,title:personal?'Продолжительность моих выездов':'Продолжительность выездов',unit:'ч',dec:1,polarity:'cost',wide:true,
    plan:m.durationPlan,fact:m.durationFact,complete:tripReady,
    factSegs:tripFactSegs,legend:tripLegend,sub:tripSub},
  ],
 };
 const visuals=statBulletsSection(charts);
 if(actor.role==='admin'&&onTotals){
  const refs=references();
  // Same period and selected employees as the team road metric.
  const tripRoad=new Map();
  const addRoad=(id,side,h)=>{
   if(!id)return;
   if(!tripRoad.has(id))tripRoad.set(id,[null,null]);
   const pair=tripRoad.get(id);
   pair[side]=(pair[side]??0)+h;
  };
  for(const r of rows)if(r.kind==='road')addRoad(r.trip_id,0,r.end-r.start);
  for(const r of summary.road.daily)addRoad(r.tripId,1,r.hours);
  const operations=cleanOperations({
   engineers,workDays:charts.chrono.workDays,vehicleRoadPlan:m.roadDurationPlan,vehicleStopped:m.tripStoppedDuration,
   routeHours:summary.road.routeHours,gapHours:summary.road.gapHours,
   warrantyNorm:[m.warrantyNormPlan,m.warrantyNormFact],warrantyPresence:[presWarP,presWarF],
   warrantyRoad:withWar?[warLoad.roadPlan,roadFact==null?null:warLoad.roadFact]:null,
   warrantyKm:kmWar,warrantyOvertime:withWar?overFact?.war:null,
   days:chronoDays.map(d=>({date:d.date,plan:d.plan,fact:d.known?d.fact:null,fund:d.cap,pending:d.pending?.total??0,
    warrantyPlan:withWar?d.war:null,warrantyFact:withWar&&d.known?warLoad.daily.get(d.date)?.fact??0:null,
    overtime:[d.over,d.known?d.actualOver:null],aboveFund:[aboveFund(d.plan,d.cap),d.known?aboveFund(d.fact,d.cap):null],
    office:d.office||d.officeFact?[d.office,d.known?d.officeFact:null]:null})),
   tasks:tasks.map(t=>({task:refs.task(t.id),requestRef:refs.request(t.job_id),closed:t.closed,
    norm:[t.plan,t.fact],warrantyNorm:[t.warrantyPlan,t.warrantyFact]})),
   trips:trips.map(t=>({tripRef:refs.trip(t.id),date:t.date,accepted:t.status==='done',km:[t.kmPlan,t.kmFact],
    presence:[t.presencePlan,t.presenceFact],duration:[t.durationPlan,t.durationFact],
    roadPersonHours:summary.category?null:tripRoad.get(t.id)??null,warrantyShare:tripWar(t)?.share}))
  });
  onTotals({...periodTotals(state,people,charts,m,summary.road,actualOver),operations,field:cleanField(m)},refs);
 }
 const hasMeasures=summary.known||[m.normFact,presFact,roadFact,m.kmFact,m.durationFact].some(Number.isFinite);
 const ready=summary.complete&&(!m.tasks||volumeReady)&&(!m.trips||presReady&&roadReady&&kmReady&&tripReady);
 const status=ready?'Факт подтверждён':hasMeasures?'Факт неполный':'Нет факта';
 const actions=`<span class="stat-work-controls"><span data-ui="badge" data-ui-tone="${ready?'success':hasMeasures?'warning':'neutral'}">${status}</span>
  ${actor.role==='admin'?`<button type="button" class="stat-text-action" data-pw="stats-ai" aria-controls="pw-context" aria-expanded="${!!state.contextOpen&&state.contextKind==='analysis'}">ИИ-разбор</button>`:''}
  <button type="button" class="stat-text-action" data-pw="stats-table" aria-expanded="${!state.statsTableHidden}" aria-controls="stat-work-table">${state.statsTableHidden?'Показать':'Свернуть'} таблицу</button></span>`;
 return `<section class="stat-card stat-work">${heading('01',personal?'Моя работа':'Выполнение работ',
  'Нормочасы показывают оплаченный объём заданий, человекочасы — фактическое время команды (факт выше плана — перерасход). Выезд относится к периоду по дате начала. Прочерк означает, что данных для сравнения пока нет. '+
  'Эффективность для затрат — план / факт × 100%. Штриховка показывает сверхурочные по личным сменам. Пунктир отмечает границу фонда. Значение «Сверх фонда» показывает превышение за день в хронологии и за весь период в итогах. '+
  'Офис и совещания из графика входят в загрузку своей частью: замера у них нет, прошедшее время события считается фактом по графику.'+
  (personal?'':' В таблице вклад инженера указан в процентных пунктах фонда отдела.'),actions)}
  <div class="fin-pf stat-pf"><div class="pf-tree pf-grid">${tiles}${visuals}<div class="pg-b-tablehead">Все показатели таблицей</div><div id="stat-work-table"${state.statsTableHidden?' hidden':''}>${table}</div></div></div>
  ${note(`Принято заданий ${m.accepted} из ${m.tasks}. Подтверждено выездов ${m.completed} из ${m.trips}.${summary.complete?'':' Для расчёта фактической загрузки не хватает данных.'}`)}
  ${personal?note('Объём общих заданий указан целиком. Время и загрузка учитывают только ваше участие.'):''}</section>`;
}

// Финансы периода рисует общая таблица план-факта (fin/period-plan-fact.js):
// здесь только карточка и место, куда она монтируется.
export function plannerFinanceHTML(){
 const hint='Приход — договорная выручка. Расход включает труд, материалы и транспорт. Разница считается по принятым выездам и закрытым заданиям.';
 return `<section class="stat-card stat-finance">${heading('02','Финансы',hint)}<div data-stat-finance></div></section>`;
}
export function plannerStatisticsHTML(data,state,actor,summary,people,rows,onTotals){
 const personal=actor.role==='engineer',m=summary.metrics;
 // Команда в статистике — тот же фильтр, что в графике: чип «Команда: 2 из 5» в строке фильтров.
 const team=personal?`<span class="stat-person">${icon('person')}${esc(plannerPersonName(data,actor.id))}<span class="engineer-you">Вы</span></span>`:'';
 const intro=`<div class="stat-topline"><div><h2>${personal?'Моя статистика':'Результаты отдела'}</h2><p class="stat-note">${short(state.from)}–${short(state.to)}.${state.to.slice(0,4)}</p></div>${toggleAllButtons('data-pw="stats-bulk" data-value')}</div>${team?`<div class="stat-scope">${team}</div>`:''}<p class="stat-scope-note">Фильтры заданий применяются к работам. ${actor.role==='admin'?'Финансы охватывают все выезды команды по дате начала за период. ':''} ${personal?'Время и пробег — по вашим выездам. Показывается только ваше участие.':'Время и пробег — по выездам выбранной команды.'}${summary.category?' Общая дорога смешанных выездов не распределяется между заданиями автоматически.':''}</p>`;
 const work=operations(data,state,actor,summary,people,rows,onTotals);
 let secondary='';
 const kpis=items=>`<dl class="stat-kpis">${items.map(([label,value,unit])=>`<div><dt>${esc(label)}</dt><dd>${num(value)}<small>${esc(unit)}</small></dd></div>`).join('')}</dl>`;
 if(!personal){
 const finance=actor.role==='admin'?plannerFinanceHTML():'';
 const field=`<section class="stat-card stat-field">${heading(finance?'03':'02','Выездная работа',`Показатели по подтверждённым выездам и принятым заданиям. Скорость — по измеренным GPS-участкам, без достроек. Измерения по ${m.completed} подтверждённым выездам.`)}${kpis([['Км на нормочас',m.distancePerNorm,'км/нормо-ч'],['Средний выезд',m.averageTripKm,'км'],['Средняя скорость GPS',m.speed,'км/ч']])}</section>`;secondary=finance+field;
 }else secondary=`<section class="stat-card stat-field">${heading('02','Мои выезды','Каждый выезд считается один раз. Подтверждение выезда выполняет менеджер.')}${kpis([['Подтверждено',m.completed,''],['Ожидает проверки',data.trips.filter(t=>t.status==='finished'&&(t.engineer_ids||[]).includes(actor.id)&&t.date_from>=state.from&&t.date_from<=state.to).length,''],['Средний выезд',m.averageTripKm,'км'],['Дорога',m.roadDuration,'ч']])}<button type="button" class="stat-text-action" data-pw="index" data-kind="trip">Посмотреть мои выезды →</button></section>`;
 return `<div class="stat-screen">${intro}<div class="stat-grid">${work}${secondary}</div></div>`;
}
