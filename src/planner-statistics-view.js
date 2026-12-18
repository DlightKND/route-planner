import {plannerEscape as esc,plannerNumber as num,plannerShort as short,plannerPersonName,plannerIcon as icon} from './planner-view.js';
import {ORDER_STATUS} from './service-orders.js';
import {infoHint} from './info-hints.js';
import {toggleAllButtons} from './ui/branch-state.js';
import {canReview} from './fin/plan-fact-data.js';
import {measureTable} from './fin/plan-fact-grid.js';

const heading=(step,title,hint,right='')=>`<header class="stat-card-head"><span class="stat-step">${step}</span><h3>${esc(title)}</h3>${infoHint(hint,'О разделе '+title).replace('class="qm"','class="qm stat-info"').replace('>?</button>','>'+icon('info')+'</button>')}${right}</header>`;
const detail=(key,title,body,state)=>`<details class="stat-details" data-pw-stat-detail="${key}" ${state.statsExpanded?.[key]?'open':''}><summary>${esc(title)}${icon('chevron')}</summary>${body}</details>`;
function dailyHTML(summary){const max=Math.max(1,...summary.daily.flatMap(d=>[d.v,d.f,d.cap]));return `<p class="stat-note">План ${num(summary.plan)} ч · измерено ${summary.known?num(summary.fact):'—'} ч · фонд ${num(summary.capacity.hours)} ч${summary.complete?'':' · факт неполный'}</p><div class="stat-daily" role="group" aria-label="Загрузка по дням">${summary.daily.map(d=>`<button type="button" class="stat-day" data-pw="stats-day" data-date="${d.date}" aria-label="${short(d.date)}: план ${num(d.v)} ч, ${d.known?'измерено '+num(d.f)+' ч':'факт неизвестен'}"><span class="stat-day-bars"><i class="plan" style="height:${d.v/max*100}%"></i><i class="fact ${summary.complete?'':'incomplete'}" style="height:${d.known?d.f/max*100:0}%"></i></span><span>${short(d.date)}</span></button>`).join('')}</div><p class="stat-legend"><span><i class="plan"></i>План</span><span><i class="fact"></i>${summary.complete?'Факт':'Измеренная часть'}</span></p>`;}

const count=n=>n==null?'—':Number(n).toLocaleString('ru-RU',{maximumFractionDigits:2});
const signed=n=>(n>0?'+':'')+count(n);
const note=text=>`<p class="stat-note">${esc(text)}</p>`;
// Показатель строки: план, факт, разница и её процент в формате таблиц план-факта.
function measure(p,f,complete,percent){
 const known=complete&&p!=null&&f!=null,diff=known?Math.round((f-p)*100)/100:null;
 return {p:count(p),f:count(f),d:diff==null?'—':percent?signed(diff)+' п.п.':signed(diff),
  pct:diff&&!percent&&p?signed(Math.round(diff/Math.abs(p)*1000)/10)+'%':'',tone:diff?'':'still'};
}
const entity=(kind,id,label)=>`<button type="button" class="pg-link" data-pw="entity" data-kind="${kind}" data-id="${esc(id)}">${esc(label)} →</button>`;
const aside=(attrs,label)=>`<button type="button" class="pg-link pg-aside" ${attrs}>${esc(label)}</button>`;
const tripChip=t=>t.status==='done'?'ok':t.status==='finished'?'wait':'none';
function dailyRows(plan,actual,complete){
 const days=new Map();
 const day=date=>{if(!days.has(date))days.set(date,{plan:0,fact:null});return days.get(date);};
 for(const r of plan)day(r.date).plan+=r.end-r.start;
 for(const r of actual){const d=day(r.date);d.fact=(d.fact??0)+r.hours;}
 return [...days].sort(([a],[b])=>a.localeCompare(b)).map(([date,d])=>({plain:short(date),sub:'ч',
  link:`<button type="button" class="pg-link" data-pw="stats-day" data-date="${date}">${short(date)} →</button>`,m:measure(d.plan,d.fact,complete)}));
}
// Блок 01 — то же дерево, что у финансов: рейки, чипы, «План · Факт · ±».
function operations(data,state,actor,summary,people,rows){
 const m=summary.metrics,{tasks,trips}=m.sources,personal=actor.role==='engineer';
 const available=!data.notices?.length,reviewed=m.trips>0&&m.trips===m.completed&&available;
 const volumeReady=m.tasks===m.accepted&&available&&tasks.every(t=>t.fact!=null);
 const hoursReady=available&&!summary.presenceUnknown&&!summary.nonFieldUnknown&&reviewed;
 const top=(key,label,unit,p,f,kids,{complete=true,percent=false,sub=''}={})=>({key,label:esc(label),sub:[unit,sub].filter(Boolean).join(' · '),
  kids,m:measure(p,f,complete,percent),chips:complete||f==null?[]:['part']});
 const norm=top('norm',personal?'Объём заданий':'Принятые работы','нормо-ч',m.normPlan,m.normFact,tasks.map(t=>({
  link:entity('order',t.id,'Задание №'+(t.number??'—')),plain:'Задание №'+(t.number??'—'),sub:esc(t.title||''),
  chips:[t.closed?'closed':t.fact==null?'none':'part'],extra:t.job_id?aside(`data-pw="entity" data-kind="request" data-id="${esc(t.job_id)}"`,'Заявка →'):'',
  m:measure(t.plan,t.fact,t.closed)})),{complete:volumeReady});
 const byTrip=(key,label,unit,ready)=>top(key,label,unit,m[key+'Plan'],m[key+'Fact'],trips.map(t=>({
  link:entity('trip',t.id,'Выезд №'+(t.number??'—')),plain:'Выезд №'+(t.number??'—'),sub:esc([short(t.date),t.title].filter(Boolean).join(' · ')),
  chips:[tripChip(t)],extra:actor.role==='admin'&&canReview(t)?aside(`data-pw="journal" data-id="${esc(t.id)}"`,'Сверка GPS →'):'',
  m:measure(t[key+'Plan'],t[key+'Fact'],t.status==='done')})),{complete:ready});
 const dayHours=(kind,label,plan,actual,entries,complete)=>top(kind,label,'ч',plan,actual,dailyRows(rows.filter(r=>r.kind===kind),entries,complete),{complete});
 const actual=[...summary.confirmed,...summary.road.daily],capacity=summary.capacity.hours;
 const load=top('capacity',personal?'Моя загрузка с дорогой':'Загрузка с дорогой','%',capacity?summary.plan/capacity*100:null,
  capacity&&summary.complete?summary.fact/capacity*100:null,people.map(id=>{
   const planned=rows.filter(r=>r.person===id),measured=actual.filter(r=>r.engineer===id);
   return {key:'engineer:'+id,label:esc(plannerPersonName(data,id)),sub:'ч',kids:dailyRows(planned,measured,summary.complete),
    m:measure(planned.reduce((n,r)=>n+r.end-r.start,0),measured.length?measured.reduce((n,r)=>n+r.hours,0):null,summary.complete)};
  }),{percent:true,sub:`фонд ${count(capacity)} ч · план ${count(summary.plan)} ч · измерено ${summary.known?count(summary.fact):'—'} ч`});
 const hours=personal?
  [dayHours('work','Моё время работы',summary.workPlan,summary.workFact,summary.confirmed,hoursReady),
   dayHours('road','Моя дорога',summary.roadPlan,summary.road.known?summary.road.hours:null,summary.road.daily,reviewed&&summary.road.complete&&!summary.category)]:
  [byTrip('presence','На объектах','чел.-ч',reviewed&&m.hoursKnown===m.trips)];
 const root={kids:[norm,...hours,byTrip('km',personal?'Пробег моих выездов':'Пробег','км',reviewed&&m.kmKnown===m.trips),load]};
 const table=measureTable(root,{branches:state.statsBranches,title:'Показатель',
  toggle:key=>`data-pw="stats-branch" data-key="${esc(key)}"`});
 return `<section class="stat-card stat-work">${heading('01',personal?'Моя работа':'Выполнение работ',
  'Нормочасы показывают объём заданий, присутствие учитывает время участников. Выезд относится к периоду по дате начала. Прочерк означает, что данных для сравнения пока нет.')}
  <div class="fin-pf stat-pf"><div class="pf-tree pf-grid">${table}</div></div>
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
 const loadPeople=`<div class="stat-load-people">${people.map(id=>`<div><strong>${esc(plannerPersonName(data,id))}</strong><span>${num(rows.filter(r=>r.person===id&&r.kind==='work').reduce((n,r)=>n+r.end-r.start,0))} ч работ · ${num(rows.filter(r=>r.person===id&&r.kind==='road').reduce((n,r)=>n+r.end-r.start,0))} ч дороги</span></div>`).join('')}</div>`;
 if(!personal){
 const finance=actor.role==='admin'?plannerFinanceHTML():'';
 const field=`<section class="stat-card stat-field">${heading(finance?'03':'02','Выездная работа','Показатели по подтверждённым выездам и принятым заданиям. Скорость — по измеренным GPS-участкам, без достроек.')}${kpis([['Км на нормочас',m.distancePerNorm,'км/нормо-ч'],['Средний выезд',m.averageTripKm,'км'],['Средняя скорость GPS',m.speed,'км/ч'],['Гарантийность',m.warrantyPct,'%']])}<p class="stat-note">Измерения по ${m.completed} подтверждённым выездам</p><div class="stat-travel-totals"><div><span>Продолжительность выездов</span><strong>${num(m.tripDuration)} ч</strong></div><div><span>Дорога, включая достройку</span><strong>${num(m.roadDuration)} ч</strong></div><small>Без умножения на экипаж</small></div>${loadPeople}${dailyHTML(summary)}</section>`;secondary=finance+field;
 }else secondary=`<section class="stat-card stat-field">${heading('02','Мои выезды','Каждый выезд считается один раз. Подтверждение выезда выполняет менеджер.')}${kpis([['Подтверждено',m.completed,''],['Ожидает проверки',data.trips.filter(t=>t.status==='finished'&&(t.engineer_ids||[]).includes(actor.id)&&t.date_from>=state.from&&t.date_from<=state.to).length,''],['Средний выезд',m.averageTripKm,'км'],['Дорога',m.roadDuration,'ч']])}<button type="button" class="stat-text-action" data-pw="index" data-kind="trip">Посмотреть мои выезды →</button></section><section class="stat-card stat-personal-load">${heading('03','Моя загрузка по дням','План — ваши назначения и дорога. Факт — подтверждённое присутствие и измеренная дорога. При неполном источнике показана измеренная часть.')}${dailyHTML(summary)}</section>`;
 const sourceKind=state.statsSources||'order',ids=new Set([...rows.map(r=>r.order_id),...m.sources.tasks.map(t=>t.id)]),orders=summary.orders.filter(o=>ids.has(o.id)),tripIds=new Set([...m.sources.trips.map(t=>t.id),...rows.map(r=>r.trip_id).filter(Boolean)]),requestIds=new Set(orders.map(o=>o.job_id)),records=sourceKind==='order'?orders:sourceKind==='trip'?data.trips.filter(t=>tripIds.has(t.id)):data.requests.filter(r=>requestIds.has(r.id));
 const sources=`<section class="stat-card stat-sources">${heading('','Из чего сложились показатели','Совместное задание и выезд считаются один раз. Подробности можно открыть здесь или перейти к полной записи.')}<div class="stat-tabs" role="group" aria-label="Источники показателей">${[['order','Задания'],['trip','Выезды'],['request','Заявки']].map(([key,title])=>`<button type="button" data-pw="stats-sources" data-kind="${key}" aria-pressed="${sourceKind===key}">${title}</button>`).join('')}</div>${records.length?records.slice(0,(state.statsAllSources||state.statsBranches?.all)?records.length:8).map(r=>`<button type="button" class="stat-source-row" data-pw="entity" data-kind="${sourceKind}" data-id="${r.id}">${icon(sourceKind==='trip'?'car':sourceKind==='order'?'tasks':'file')}<span class="stat-source-name"><strong>№${esc(r.number||'—')} · ${esc(sourceKind==='request'?r.clients?.name||'Заявка':r.title||r.vehicle_label||'Выезд')}</strong><small>${esc(sourceKind==='order'?ORDER_STATUS[r.status]:short(r.date_from||r.due_date))}</small></span>${icon('chevron')}</button>`).join(''):'<p class="stat-note">В выбранном периоде и фильтрах записей нет.</p>'}${records.length>8&&!(state.statsAllSources||state.statsBranches?.all)?'<button type="button" class="btn" data-pw="stats-all-sources">Показать все записи</button>':''}</section>`;
 return `<div class="stat-screen">${intro}<div class="stat-grid">${work}${secondary}${sources}</div></div>`;
}
