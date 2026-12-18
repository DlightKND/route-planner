import {plannerEscape as esc,plannerNumber as num,plannerShort as short,plannerPersonName,plannerIcon as icon} from './planner-view.js';
import {infoHint} from './info-hints.js';
import {toggleAllButtons} from './ui/branch-state.js';
import {canReview} from './fin/plan-fact-data.js';
import {plannerWarrantyLoad} from './core/planner-statistics.js';
import {measureTable,warrantyRings,loadCard} from './fin/plan-fact-grid.js';
import {loadChronology,overNominal} from './fin/load-chart.js';
import {plannerCapacity,plannerLocalTime} from './core/planner-workspace.js';

const heading=(step,title,hint,right='')=>`<header class="stat-card-head"><span class="stat-step">${step}</span><h3>${esc(title)}</h3>${infoHint(hint,'О разделе '+title).replace('class="qm"','class="qm stat-info"').replace('>?</button>','>'+icon('info')+'</button>')}${right}</header>`;
const detail=(key,title,body,state)=>`<details class="stat-details" data-pw-stat-detail="${key}" ${state.statsExpanded?.[key]?'open':''}><summary>${esc(title)}${icon('chevron')}</summary>${body}</details>`;

const count=n=>n==null?'—':Number(n).toLocaleString('ru-RU',{maximumFractionDigits:2});
const hh=n=>n==null?'—':count(Math.round(n*10)/10);
const signed=n=>(n>0?'+':'')+count(n);
const note=text=>`<p class="stat-note">${esc(text)}</p>`;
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
function dailyRows(plan,actual,complete,{fund=0,shift=null}={}){
 const days=new Map();
 const day=date=>{if(!days.has(date))days.set(date,{plan:0,fact:null});return days.get(date);};
 for(const r of plan)day(r.date).plan+=r.end-r.start;
 for(const r of actual){const d=day(r.date);d.fact=(d.fact??0)+r.hours;}
 const pp=h=>h==null?null:h/fund*100;
 return [...days].sort(([a],[b])=>a.localeCompare(b)).map(([date,d])=>({plain:short(date),
  sub:fund?esc(`${hh(d.plan)} ч${d.fact==null?'':' · измерено '+hh(d.fact)+' ч'}${shift?' · смена '+hh(shift(date))+' ч':''}`):'ч',
  link:`<button type="button" class="pg-link" data-pw="stats-day" data-date="${date}">${short(date)} →</button>`,
  m:fund?measure(pp(d.plan),pp(d.fact),complete,true):measure(d.plan,d.fact,complete)}));
}
// Блок 01 — то же дерево, что у финансов: рейки, чипы, «План · Факт · ±».
function operations(data,state,actor,summary,people,rows){
 const m=summary.metrics,{tasks,trips}=m.sources,personal=actor.role==='engineer';
 const available=!data.notices?.length,reviewed=m.trips>0&&m.trips===m.completed&&available;
 const volumeReady=m.tasks===m.accepted&&available&&tasks.every(t=>t.fact!=null);
 const hoursReady=available&&!summary.presenceUnknown&&!summary.nonFieldUnknown&&reviewed;
 const top=(key,label,unit,p,f,kids,{complete=true,percent=false,sub=''}={})=>({key,label:esc(label),sub:[unit,sub].filter(Boolean).join(' · '),
  kids,m:measure(p,f,complete,percent),chips:complete||f==null?[]:['part']});
 const warChip='<span class="pg-chip war">Гарантия</span>';
 const norm=top('norm',personal?'Объём заданий':'Принятые работы','нормо-ч',m.normPlan,m.normFact,tasks.map(t=>({
  link:entity('order',t.id,'Задание №'+(t.number??'—')),plain:'Задание №'+(t.number??'—'),sub:esc(t.title||''),
  chips:[t.closed?'closed':t.fact==null?'none':'part',...(t.warrantyPlan||t.warrantyFact?[warChip]:[])],extra:t.job_id?aside(`data-pw="entity" data-kind="request" data-id="${esc(t.job_id)}"`,'Заявка →'):'',
  m:measure(t.plan,t.fact,t.closed)})),{complete:volumeReady});
 // Логист не видит условий работ и планов выездов — гарантию ему не показываем.
 const warrantyOn=actor.role!=='logist';
 if(warrantyOn)norm.war=warRow(m.warrantyNormPlan,m.warrantyNormFact,m.normPlan,m.normFact,volumeReady,'гарантийные работы по условиям');
 const wkm=state.warrantyKm?.data,tripWar=t=>wkm?.get(t.id);
 const byTrip=(key,label,unit,ready)=>top(key,label,unit,m[key+'Plan'],m[key+'Fact'],trips.map(t=>({
  link:entity('trip',t.id,'Выезд №'+(t.number??'—')),plain:'Выезд №'+(t.number??'—'),sub:esc([short(t.date),t.title,key==='km'&&tripWar(t)?.circles?tripWar(t).circles:''].filter(Boolean).join(' · ')),
  chips:[tripChip(t),...(key==='km'&&tripWar(t)?.share?[warChip]:[])],extra:actor.role==='admin'&&canReview(t)?aside(`data-pw="journal" data-id="${esc(t.id)}"`,'Сверка GPS →'):'',
  m:measure(t[key+'Plan'],t[key+'Fact'],t.status==='done')})),{complete:ready});
 const dayHours=(kind,label,plan,actual,entries,complete)=>top(kind,label,'ч',plan,actual,dailyRows(rows.filter(r=>r.kind===kind),entries,complete),{complete});
 const actual=[...summary.confirmed,...summary.road.daily],capacity=summary.capacity.hours;
 // Невыездная работа — задания в депо и удалённые; дорога и работа на объектах — выездная.
 // Вся ветка загрузки — в п.п. фонда отдела: инженеры, их выездная и невыездная части и дни
 // складываются в строку над ними. Своя загрузка инженера (% его фонда) — в подписи.
 const office=r=>r.kind==='work'&&['depot','remote'].includes(r.order?.work_mode);
 const share=h=>capacity?h/capacity*100:null,span=xs=>xs.reduce((n,r)=>n+r.end-r.start,0);
 const own=(h,f)=>f?(Math.round(h/f*1000)/10).toLocaleString('ru-RU')+'%':'—';
 const load=top('capacity',personal?'Моя загрузка с дорогой':'Загрузка с дорогой','%',share(summary.plan),
  summary.complete?share(summary.fact):null,people.map(id=>{
   const fund=plannerCapacity([id],state.from,state.to,data.settings).hours,shift=date=>plannerCapacity([id],date,date,data.settings).hours;
   const planned=rows.filter(r=>r.person===id),field=planned.filter(r=>!office(r)),desk=planned.filter(office);
   const measured=actual.filter(r=>r.engineer===id),done=measured.reduce((n,r)=>n+r.hours,0);
   const work=span(field.filter(r=>r.kind==='work')),road=span(field.filter(r=>r.kind==='road')),deskH=span(desk);
   const lead=personal?'':`своя загрузка ${own(work+road+deskH,fund)} · `;
   const fieldNode={key:'engineer:'+id+':field',label:'Выездная',sub:esc(`${personal?'':'своя '+own(work+road,fund)+' · '}работа на объектах ${hh(work)} ч + дорога ${hh(road)} ч`),
    kids:dailyRows(field,measured,summary.complete,{fund:capacity,shift}),chips:!summary.complete&&measured.length?['part']:[],
    m:measure(share(work+road),measured.length?share(done):null,summary.complete,true)};
   // У невыездной работы пока нет источника факта — только план.
   const deskNode={key:'engineer:'+id+':office',label:'Невыездная',sub:esc(`${personal?'':'своя '+own(deskH,fund)+' · '}депо и удалённо · ${hh(deskH)} ч${deskH?' · факта пока нет':''}`),
    kids:desk.length?dailyRows(desk,[],false,{fund:capacity,shift}):[],m:measure(share(deskH),null,false,true)};
   return {key:'engineer:'+id,label:esc(plannerPersonName(data,id)),sub:esc(`${personal?'':'вклад в загрузку отдела · '}${lead}фонд ${hh(fund)} ч · план ${hh(span(planned))} ч · измерено ${measured.length?hh(done):'—'} ч`),
    kids:[fieldNode,deskNode],m:measure(share(span(planned)),summary.complete?share(done):null,summary.complete,true)};
  }),{percent:true,sub:`фонд ${hh(capacity)} ч · план ${hh(summary.plan)} ч · измерено ${summary.known?hh(summary.fact):'—'} ч`});
 // Гарантийная загрузка: абсолютная — доля фонда, относительная — доля самой загрузки.
 const warLoad=warrantyOn&&wkm?plannerWarrantyLoad(data,rows,summary.confirmed,summary.road.daily,id=>wkm.get(id)?.share??null):null;
 if(warrantyOn&&capacity){
  if(warLoad){
   const abs=x=>x/capacity*100,rel=(w,t)=>t?Math.round(w/t*100)+'%':'';
   const lm=measure(abs(warLoad.plan),summary.complete?abs(warLoad.fact):null,summary.complete,true);
   // В «±», как у других строк гарантии, — доля от родителя, т. е. от самой загрузки.
   load.war={label:'Из них по гарантии',sub:`% фонда · ${hh(warLoad.plan)} из ${hh(summary.plan)} ч загрузки`,
    m:{...lm,pct:[rel(warLoad.plan,summary.plan),summary.complete?rel(warLoad.fact,summary.fact):''].filter(Boolean).join(' → ')}};
  }else load.war={label:'Из них по гарантии',sub:state.warrantyKm?.error?'план выездов недоступен':'загружаем круги выездов…',m:{p:'…',f:'…',d:''}};
 }
 const hours=personal?
  [dayHours('work','Моё время работы',summary.workPlan,summary.workFact,summary.confirmed,hoursReady),
   dayHours('road','Моя дорога',summary.roadPlan,summary.road.known?summary.road.hours:null,summary.road.daily,reviewed&&summary.road.complete&&!summary.category)]:
  [byTrip('presence','На объектах','чел.-ч',reviewed&&m.hoursKnown===m.trips)];
 const kmNode=byTrip('km',personal?'Пробег моих выездов':'Пробег','км',reviewed&&m.kmKnown===m.trips);
 // Км по гарантии: доля машины по кругам с флагом гарантии (план выезда).
 const kmWar=wkm&&trips.every(t=>wkm.has(t.id))?[sum(trips.map(t=>(t.kmPlan??0)*(wkm.get(t.id).share||0))),
  // Факт — по принятым выездам, как и сам «Пробег»; пока принятых нет — прочерк.
  trips.some(t=>t.kmFact!=null)?sum(trips.filter(t=>t.kmFact!=null).map(t=>t.kmFact*(wkm.get(t.id).share||0))):null]:null;
 if(warrantyOn)kmNode.war=kmWar?warRow(kmWar[0],kmWar[1],m.kmPlan,m.kmFact,reviewed&&m.kmKnown===m.trips,'доли машины по гарантийным кругам'):
  {label:'Из них по гарантии',sub:state.warrantyKm?.error?'план выездов недоступен':'загружаем круги выездов…',m:{p:'…',f:'…',d:''}};
 const root={kids:[norm,...hours,kmNode,load]};
 const table=measureTable(root,{branches:state.statsBranches,title:'Показатель',
  toggle:key=>`data-pw="stats-branch" data-key="${esc(key)}"`});
 // Карточка «Загрузка»: кольца плана и факта и хронология по дням — для всех ролей;
 // гарантийная часть — только тем, кому видна гарантия.
 const withWar=warrantyOn&&!!warLoad;
 // Сверх номинала — по каждому человеку отдельно: его часы за день сверх его смены.
 // Переработка одного не гасится простоем другого; черта на графике — сумма смен выбранных людей.
 const overtime=new Map();
 for(const id of people){
  const byDay=new Map();
  for(const r of rows)if(r.person===id)byDay.set(r.date,(byDay.get(r.date)||0)+r.end-r.start);
  for(const [date,h] of byDay){
   const over=h-plannerCapacity([id],date,date,data.settings).hours;
   if(over>0.005){const o=overtime.get(date)||{hours:0,who:[]};o.hours+=over;o.who.push([plannerPersonName(data,id),over]);overtime.set(date,o);}
  }
 }
 const chronoDays=summary.daily.map(d=>({date:d.date,plan:d.v,fact:d.f,known:d.known,cap:d.cap,war:withWar?warLoad.daily.get(d.date)?.plan??0:0,
  over:overtime.get(d.date)?.hours||0,overWho:people.length>1?(overtime.get(d.date)?.who||[]):[]}));
 const chart=loadChronology(chronoDays,{complete:summary.complete,warranty:withWar,today:plannerLocalTime(Date.now()).date});
 const loadHTML=capacity?loadCard({cap:capacity,plan:summary.plan,fact:summary.known?summary.fact:null,complete:summary.complete,
  war:withWar?{plan:warLoad.plan,fact:warLoad.fact}:null,warLoading:warrantyOn&&!warLoad,chart,period:short(state.from)+' — '+short(state.to),over:overNominal(chronoDays)}):'';
 const kmReady=reviewed&&m.kmKnown===m.trips;
 const rings=warrantyRings(!warrantyOn?[]:[
  {title:'Нормочасы',unit:'нормо-ч',plan:[m.warrantyNormPlan??0,m.normPlan],fact:m.normFact==null?null:[m.warrantyNormFact??0,m.normFact],factNote:volumeReady?'':'по принятой части'},
  ...(kmWar?[{title:'Километры',unit:'км',plan:[kmWar[0],m.kmPlan],fact:m.kmFact==null||kmWar[1]==null?null:[kmWar[1],m.kmFact],factNote:kmReady?'':'по принятой части'}]:[])].filter(x=>x.plan[1]),loadHTML);
 return `<section class="stat-card stat-work">${heading('01',personal?'Моя работа':'Выполнение работ',
  'Нормочасы показывают объём заданий, присутствие учитывает время участников. Выезд относится к периоду по дате начала. Прочерк означает, что данных для сравнения пока нет. '+
  (personal?'Черта на хронологии — смена по графику; выше неё — сверх номинала.':'Загрузка инженеров — в п.п. фонда отдела, поэтому строки складываются; своя загрузка — в подписи. Черта на хронологии — сумма смен выбранных инженеров; «сверх номинала» считается по каждому отдельно: его часы сверх его смены.'))}
  <div class="fin-pf stat-pf"><div class="pf-tree pf-grid">${table}${rings}</div></div>
  ${note(`Принято заданий ${m.accepted} из ${m.tasks}. Подтверждено выездов ${m.completed} из ${m.trips}.${summary.complete?'':' Для расчёта фактической загрузки не хватает данных.'}`)}
  ${personal?note('Объём общих заданий указан целиком. Время и загрузка учитывают только ваше участие.'):''}</section>`;
}

// Финансы периода рисует общая таблица план-факта (fin/period-plan-fact.js):
// здесь только карточка и место, куда она монтируется.
export function plannerFinanceHTML(){
 const hint='Приход — договорная выручка. Расход включает труд, материалы и транспорт. Разница считается по принятым выездам и закрытым заданиям.';
 return `<section class="stat-card stat-finance">${heading('02','Финансы',hint)}<div data-stat-finance></div></section>`;
}
export function plannerStatisticsHTML(data,state,actor,summary,people,rows){
 const personal=actor.role==='engineer',m=summary.metrics;
 const team=personal?`<span class="stat-person">${icon('person')}${esc(plannerPersonName(data,actor.id))}<span class="engineer-you">Вы</span></span>`:detail('team',`Команда · ${people.length} из ${data.profiles.filter(p=>p.role==='engineer'&&p.active!==false).length} инженеров`,`<div class="stat-team-options"><button type="button" class="btn" data-pw="stats-team-all">Выбрать всех</button>${data.profiles.filter(p=>p.role==='engineer'&&p.active!==false).map(p=>`<button type="button" class="stat-team-person" data-pw="stats-team" data-person="${p.id}" aria-pressed="${people.includes(p.id)}"><span class="stat-check">${people.includes(p.id)?'✓':''}</span>${esc(p.full_name)}</button>`).join('')}</div>`,state);
 const intro=`<div class="stat-topline"><div><h2>${personal?'Моя статистика':'Результаты отдела'}</h2><p class="stat-note">${short(state.from)}–${short(state.to)}.${state.to.slice(0,4)}</p></div>${toggleAllButtons('data-pw="stats-bulk" data-value')}</div><div class="stat-scope">${team}</div><p class="stat-scope-note">Фильтры заданий применяются к работам. ${actor.role==='admin'?'Финансы охватывают все выезды команды по дате начала за период. ':''} ${personal?'Время и пробег — по вашим выездам. Показывается только ваше участие.':'Время и пробег — по выездам выбранной команды.'}${summary.category?' Общая дорога смешанных выездов не распределяется между заданиями автоматически.':''}</p>`;
 const work=operations(data,state,actor,summary,people,rows);
 let secondary='';
 const kpis=items=>`<dl class="stat-kpis">${items.map(([label,value,unit])=>`<div><dt>${esc(label)}</dt><dd>${num(value)}<small>${esc(unit)}</small></dd></div>`).join('')}</dl>`;
 if(!personal){
 const finance=actor.role==='admin'?plannerFinanceHTML():'';
 const field=`<section class="stat-card stat-field">${heading(finance?'03':'02','Выездная работа',`Показатели по подтверждённым выездам и принятым заданиям. Скорость — по измеренным GPS-участкам, без достроек. Измерения по ${m.completed} подтверждённым выездам.`)}${kpis([['Км на нормочас',m.distancePerNorm,'км/нормо-ч'],['Средний выезд',m.averageTripKm,'км'],['Средняя скорость GPS',m.speed,'км/ч']])}</section>`;secondary=finance+field;
 }else secondary=`<section class="stat-card stat-field">${heading('02','Мои выезды','Каждый выезд считается один раз. Подтверждение выезда выполняет менеджер.')}${kpis([['Подтверждено',m.completed,''],['Ожидает проверки',data.trips.filter(t=>t.status==='finished'&&(t.engineer_ids||[]).includes(actor.id)&&t.date_from>=state.from&&t.date_from<=state.to).length,''],['Средний выезд',m.averageTripKm,'км'],['Дорога',m.roadDuration,'ч']])}<button type="button" class="stat-text-action" data-pw="index" data-kind="trip">Посмотреть мои выезды →</button></section>`;
 return `<div class="stat-screen">${intro}<div class="stat-grid">${work}${secondary}</div></div>`;
}
