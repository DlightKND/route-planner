import {plannerEscape as esc,plannerNumber as num,plannerShort as short,plannerPersonName,plannerIcon as icon} from './planner-view.js';
import {ORDER_STATUS} from './service-orders.js';
import {infoHint} from './info-hints.js';
import {isOpen,toggleAllButtons} from './ui/branch-state.js';
import {labels,sections,measure,pair,sum,canReview} from './fin/plan-fact-data.js';

const heading=(step,title,hint,right='')=>`<header class="stat-card-head"><span class="stat-step">${step}</span><h3>${esc(title)}</h3>${infoHint(hint,'О разделе '+title).replace('class="qm"','class="qm stat-info"').replace('>?</button>','>'+icon('info')+'</button>')}${right}</header>`;
const detail=(key,title,body,state)=>`<details class="stat-details" data-pw-stat-detail="${key}" ${state.statsExpanded?.[key]?'open':''}><summary>${esc(title)}${icon('chevron')}</summary>${body}</details>`;
function dailyHTML(summary){const max=Math.max(1,...summary.daily.flatMap(d=>[d.v,d.f,d.cap]));return `<p class="stat-note">План ${num(summary.plan)} ч · измерено ${summary.known?num(summary.fact):'—'} ч · фонд ${num(summary.capacity.hours)} ч${summary.complete?'':' · факт неполный'}</p><div class="stat-daily" role="group" aria-label="Загрузка по дням">${summary.daily.map(d=>`<button type="button" class="stat-day" data-pw="stats-day" data-date="${d.date}" aria-label="${short(d.date)}: план ${num(d.v)} ч, ${d.known?'измерено '+num(d.f)+' ч':'факт неизвестен'}"><span class="stat-day-bars"><i class="plan" style="height:${d.v/max*100}%"></i><i class="fact ${summary.complete?'':'incomplete'}" style="height:${d.known?d.f/max*100:0}%"></i></span><span>${short(d.date)}</span></button>`).join('')}</div><p class="stat-legend"><span><i class="plan"></i>План</span><span><i class="fact"></i>${summary.complete?'Факт':'Измеренная часть'}</span></p>`;}

const count=n=>n==null?'—':Number(n).toLocaleString('ru-RU',{maximumFractionDigits:2});
const signed=n=>(n>0?'+':'')+count(n);
const note=text=>`<p class="stat-note">${esc(text)}</p>`;
const empty=note('В этом периоде записей нет.');
const cols=label=>`<div class="st-line st-head"><span>${label}</span><span>План</span><span>Факт</span><span>Разница</span></div>`;
const action=(type,attrs,label)=>`<button type="button" class="st-link" data-pw="${type}" ${attrs}>${esc(label)}</button>`;
const recordLink=(kind,id,name,metric)=>action(metric==null?'entity':'stats-open',
 `data-kind="${kind}" data-id="${esc(id)}"${metric!=null?' data-metric="'+metric+'"':''}`,name+' →');
const branchAttrs=(state,key)=>`data-pw="stats-branch" data-key="${esc(key)}" aria-expanded="${isOpen(state.statsBranches,key)}"`;
function change(p,f,complete,percent){
 if(!complete||p==null||f==null)return '—';
 const diff=Math.round((f-p)*100)/100;
 if(percent)return signed(diff)+' п.п.';
 return signed(diff)+(p!==0&&diff?`<small>${signed(Math.round(diff/Math.abs(p)*1000)/10)}%</small>`:'');
}
function line(state,label,unit,p,f,{key,children,metric,complete=true,percent=false,expense=false,financial=false,attrs=''}={}){
 const open=key&&isOpen(state.statsBranches,key);
 if(key)attrs=branchAttrs(state,key);
 if(metric!=null)attrs=`data-pw="stats-metric" data-metric="${metric}" aria-pressed="${(state.statsMetric??0)===metric}"`;
 const wide=[p,f,p!=null&&f!=null?Math.round((f-p)*100)/100:null].some(n=>count(n).length>8)?'st-wide':'';
 const el=attrs?'button':'div',tone=financial&&complete&&p!=null&&f!=null&&p!==f?((f>p)!==expense?'positive':'negative'):'';
 return `<${el} class="st-line" ${attrs?'type="button" '+attrs:''}>
 <span><span>${esc(label)}${unit?`<small>${esc(unit)}</small>`:''}</span></span>
 <span class="${wide}" data-column="План">${count(p)}</span><strong data-column="Факт">${count(f)}</strong><span class="${tone}" data-column="Разница">${change(p,f,complete,percent)}</span></${el}>`+
 (open?`<div class="st-child">${children()||empty}</div>`:'');
}

function dailyRows(state,plan,actual,complete){
 const days=new Map();
 const day=date=>{if(!days.has(date))days.set(date,{plan:0,fact:null});return days.get(date);};
 for(const r of plan)day(r.date).plan+=r.end-r.start;
 for(const r of actual){const d=day(r.date);d.fact=(d.fact??0)+r.hours;}
 return [...days].sort(([a],[b])=>a.localeCompare(b)).map(([date,d])=>line(state,short(date)+' →','ч',d.plan,d.fact,
   {attrs:`data-pw="stats-day" data-date="${date}"`,complete})).join('');
}
function operations(data,state,actor,summary,people,rows){
 const m=summary.metrics,{tasks,trips}=m.sources,personal=actor.role==='engineer';
 const available=!data.notices?.length,reviewed=m.trips>0&&m.trips===m.completed&&available;
 const volumeReady=m.tasks===m.accepted&&available&&tasks.every(t=>t.fact!=null);
 const hoursReady=available&&!summary.presenceUnknown&&!summary.nonFieldUnknown&&reviewed;
 const norm=line(state,personal?'Объём заданий':'Принятые работы','нормо-ч',m.normPlan,m.normFact,
   {key:'norm',complete:volumeReady,children:()=>tasks.map(t=>line(state,'Задание №'+(t.number??'—'),t.closed?'Закрыто':'В работе',t.plan,t.fact,
     {key:'norm:'+t.id,children:()=>note(t.title||'Задание')+recordLink('order',t.id,'Задание')+
       (t.job_id?recordLink('request',t.job_id,'Заявка'):'')})).join('')});
 const byTrip=(key,label,unit,ready)=>line(state,label,unit,m[key+'Plan'],m[key+'Fact'],{
   key,complete:ready,children:()=>trips.map(t=>line(state,'Выезд №'+(t.number??'—'),short(t.date),t[key+'Plan'],t[key+'Fact'],{
     key:key+':'+t.id,children:()=>note(t.title||'Выезд')+recordLink('trip',t.id,'Выезд')+
       (actor.role==='admin'&&canReview(t)?action('journal',`data-id="${esc(t.id)}"`,'Сверка GPS →'):'')})).join('')});
 const dayHours=(kind,label,plan,actual,entries,complete)=>line(state,label,'ч',plan,actual,{
   key:kind,complete,children:()=>dailyRows(state,rows.filter(r=>r.kind===kind),entries,complete)});
 const actual=[...summary.confirmed,...summary.road.daily],capacity=summary.capacity.hours;
 const load=line(state,personal?'Моя загрузка с дорогой':'Загрузка с дорогой','%',capacity?summary.plan/capacity*100:null,
   capacity&&summary.complete?summary.fact/capacity*100:null,{key:'capacity',percent:true,children:()=>
     note(`Фонд ${count(capacity)} ч · план ${count(summary.plan)} ч · измерено ${summary.known?count(summary.fact):'—'} ч`)+
     cols('Инженер, ч')+people.map(id=>{
      const planned=rows.filter(r=>r.person===id),measured=actual.filter(r=>r.engineer===id);
      return line(state,plannerPersonName(data,id),'ч',planned.reduce((n,r)=>n+r.end-r.start,0),measured.length?measured.reduce((n,r)=>n+r.hours,0):null,
       {key:'engineer:'+id,complete:summary.complete,children:()=>dailyRows(state,planned,measured,summary.complete)});
     }).join('')});
 const hours=personal?
   dayHours('work','Моё время работы',summary.workPlan,summary.workFact,summary.confirmed,hoursReady)+
   dayHours('road','Моя дорога',summary.roadPlan,summary.road.known?summary.road.hours:null,summary.road.daily,reviewed&&summary.road.complete&&!summary.category):
   byTrip('presence','На объектах','чел.-ч',reviewed&&m.hoursKnown===m.trips);
 return `<section class="stat-card stat-work">${heading('01',personal?'Моя работа':'Выполнение работ',
  'Нормочасы показывают объём заданий, присутствие учитывает время участников. Выезд относится к периоду по дате начала. Прочерк означает, что данных для сравнения пока нет.')}
  ${cols('Показатель')}${norm+hours+byTrip('km',personal?'Пробег моих выездов':'Пробег','км',reviewed&&m.kmKnown===m.trips)+load}
  ${note(`Принято заданий ${m.accepted} из ${m.tasks}. Подтверждено выездов ${m.completed} из ${m.trips}.${summary.complete?'':' Для расчёта фактической загрузки не хватает данных.'}`)}
  ${personal?note('Объём общих заданий указан целиком. Время и загрузка учитывают только ваше участие.'):''}</section>`;
}

function pending(state,fin){
 const trips=fin.trips||[],tasks=fin.tasks||[],review=trips.filter(canReview),future=trips.filter(t=>!t.accepted&&!canReview(t)),unclosed=tasks.filter(t=>!t.closed);
 function queue(key,label,items,render){
  if(!items.length)return '';
  return `<div class="st-queue"><button type="button" class="st-link" ${branchAttrs(state,key)}>${label} · ${items.length}</button>${
    isOpen(state.statsBranches,key)?items.map(row=>`<div class="st-pending">${render(row)}</div>`).join(''):''}</div>`;
 }
 const trip=t=>'Выезд №'+t.number+' · '+short(t.date);
 const task=t=>'Задание №'+t.number;
 const stage=fin.complete?'Всё принято':fin.fact?'Частичный факт':fin.trips_total?'Нет подтверждений':'Нет выездов';
 return `<section class="stat-card st-review" aria-label="Готовность финансов">
  <div class="st-status"><strong data-done="${!!fin.complete}">${stage}</strong><span>Принято выездов ${fin.trips_accepted} из ${fin.trips_total}. Закрыто заданий ${fin.tasks_closed} из ${fin.tasks_total}.</span></div>
  ${queue('review','Сверка GPS',review,t=>action('journal',`data-id="${esc(t.id)}"`,trip(t)+' →'))}
  ${queue('unclosed','Незакрытые задания',unclosed,t=>recordLink('order',t.id,task(t),state.statsMetric??0)+
    (t.can_accept?action('stats-accept',`data-id="${esc(t.id)}"`,'Приёмка работ →'):'<span>Приёмка пока недоступна</span>'))}
  ${queue('planned','Выезды в плане и в пути',future,t=>recordLink('trip',t.id,trip(t),state.statsMetric??0))}
 </section>`;
}

const amount=(state,label,sub,values,opts)=>{
 const metric=state.statsMetric??0;
 const [p,f]=measure(values,metric).map(n=>n==null?null:n/100);
 return line(state,label,sub,p,f,{...opts,financial:true,expense:metric===1});
};
function breakdown(state,fin){
 const metric=state.statsMetric??0;
 function entries(section,income,cost){
  const travel=section===2,items=travel?fin.trips:fin.tasks;
  if(!items)return note('Подробные записи недоступны.');
  return items.map(item=>{
   const done=travel?item.accepted:item.closed,parts=item.parts||[];
   const values=travel?(parts.length?sum(parts.map(p=>pair(p.plan,p.fact))):[0,done?0:null,0,done?0:null]):pair(item.plan,item.fact,income,cost);
   const status=travel?(done?'Принят':canReview(item)?'Ждёт сверки':'Не завершён'):(done?'Закрыто':'Без закрытия');
   const title=(travel?'Выезд №':'Задание №')+(item.number??'—');
   return amount(state,title,status,values,{key:`item:${section}:${item.id}`,complete:done,children:()=>{
    const [ip,ia,cp,ca]=values,inc=done?ia:ip,expense=done?ca:cp;
    let detail=note([travel?short(item.date):'',item.title].filter(Boolean).join(' · ')||title);
    if(inc!=null&&expense!=null)detail+=note(`${done?'Факт':'План'} · приход ${count(inc/100)} − расход ${count(expense/100)} = результат ${count((inc-expense)/100)} грн`);
    if(travel&&parts.length){
     detail+=note('Доли заданий уже включены в сумму выезда.')+cols('Доля, грн')+
      parts.map(p=>amount(state,'№'+(p.number??'—')+' →','',pair(p.plan,p.fact),{
       complete:done,attrs:`data-pw="stats-open" data-kind="order" data-id="${esc(p.task_id)}" data-metric="${metric}" data-trip="${esc(item.id)}"`
      })).join('');
    }
    return detail+recordLink(travel?'trip':'order',item.id,'План-факт',metric)+
     (item.job_id?recordLink('request',item.job_id,'Заявка',metric):'')+
     (item.can_accept?action('stats-accept',`data-id="${esc(item.id)}"`,'Приёмка работ →'):'')+
     (travel&&canReview(item)?action('journal',`data-id="${esc(item.id)}"`,'Сверка GPS →'):'');
   }});
  }).join('');
 }
 const articles=[['work','labor'],['parts','parts_cost'],['road','travel_cost']].map(([income,cost],index)=>{
  const [total,known]=index===2?[fin.trips_total,fin.trips_accepted]:[fin.tasks_total,fin.tasks_closed];
  const fact=known||!total?fin.fact:null;
  return amount(state,sections[index],'',pair(fin.plan,fact,income,cost),
    {key:'article:'+income,complete:total===known,children:()=>entries(index,income,cost)});
 }).join('');
 return `<section class="stat-card st-articles"><h3>${labels[metric]} по статьям</h3>
   ${note('Каждый выезд учтён один раз. В транспорт входят дорога, суточные и ночлег.')}
   ${cols('Статья, грн')}${articles}</section>`;
}

export function plannerFinanceHTML(fin,state){
 const hint='Приход — договорная выручка. Расход включает труд, материалы и транспорт. Разница рассчитывается по принятым выездам и закрытым заданиям.';
 const head=heading('02','Финансы',hint);
 if(!fin||fin.loading||fin.error)return `<div data-stat-finance><section class="stat-card stat-finance">${head}
   <p class="stat-note" role="${fin?.error?'alert':'status'}">${fin?.error?'Финансы недоступны. '+esc(fin.error):'Загружаем финансы…'}</p></section></div>`;
 const totals=['revenue','cost','profit','margin'].map((key,i)=>{
  const margin=i===3;
  return line(state,margin?'Маржа':labels[i],margin?'%':'',fin.plan?.[key],margin&&!fin.complete?null:fin.fact?.[key],
   {metric:margin?null:i,complete:fin.complete,financial:true,percent:margin,expense:i===1});
 }).join('');
 return `<div data-stat-finance>${pending(state,fin)}
  <section class="stat-card stat-finance">${head}${cols('Итоги, грн')}${totals}
  ${note('Приход — договорная выручка. Выберите сумму для разбора по статьям.'+
    (fin.complete?'':' Итоговая разница и маржа появятся после приёмки.'))}</section>
  ${breakdown(state,fin)}</div>`;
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
 const finance=actor.role==='admin'?plannerFinanceHTML(state.finance,state):'';
 const field=`<section class="stat-card stat-field">${heading(finance?'03':'02','Выездная работа','Показатели по подтверждённым выездам и принятым заданиям. Скорость — по измеренным GPS-участкам, без достроек.')}${kpis([['Км на нормочас',m.distancePerNorm,'км/нормо-ч'],['Средний выезд',m.averageTripKm,'км'],['Средняя скорость GPS',m.speed,'км/ч'],['Гарантийность',m.warrantyPct,'%']])}<p class="stat-note">Измерения по ${m.completed} подтверждённым выездам</p><div class="stat-travel-totals"><div><span>Продолжительность выездов</span><strong>${num(m.tripDuration)} ч</strong></div><div><span>Дорога, включая достройку</span><strong>${num(m.roadDuration)} ч</strong></div><small>Без умножения на экипаж</small></div>${loadPeople}${dailyHTML(summary)}</section>`;secondary=finance+field;
 }else secondary=`<section class="stat-card stat-field">${heading('02','Мои выезды','Каждый выезд считается один раз. Подтверждение выезда выполняет менеджер.')}${kpis([['Подтверждено',m.completed,''],['Ожидает проверки',data.trips.filter(t=>t.status==='finished'&&(t.engineer_ids||[]).includes(actor.id)&&t.date_from>=state.from&&t.date_from<=state.to).length,''],['Средний выезд',m.averageTripKm,'км'],['Дорога',m.roadDuration,'ч']])}<button type="button" class="stat-text-action" data-pw="index" data-kind="trip">Посмотреть мои выезды →</button></section><section class="stat-card stat-personal-load">${heading('03','Моя загрузка по дням','План — ваши назначения и дорога. Факт — подтверждённое присутствие и измеренная дорога. При неполном источнике показана измеренная часть.')}${dailyHTML(summary)}</section>`;
 const sourceKind=state.statsSources||'order',ids=new Set([...rows.map(r=>r.order_id),...m.sources.tasks.map(t=>t.id)]),orders=summary.orders.filter(o=>ids.has(o.id)),tripIds=new Set([...m.sources.trips.map(t=>t.id),...rows.map(r=>r.trip_id).filter(Boolean)]),requestIds=new Set(orders.map(o=>o.job_id)),records=sourceKind==='order'?orders:sourceKind==='trip'?data.trips.filter(t=>tripIds.has(t.id)):data.requests.filter(r=>requestIds.has(r.id));
 const sources=`<section class="stat-card stat-sources">${heading('','Из чего сложились показатели','Совместное задание и выезд считаются один раз. Подробности можно открыть здесь или перейти к полной записи.')}<div class="stat-tabs" role="group" aria-label="Источники показателей">${[['order','Задания'],['trip','Выезды'],['request','Заявки']].map(([key,title])=>`<button type="button" data-pw="stats-sources" data-kind="${key}" aria-pressed="${sourceKind===key}">${title}</button>`).join('')}</div>${records.length?records.slice(0,(state.statsAllSources||state.statsBranches?.all)?records.length:8).map(r=>`<button type="button" class="stat-source-row" data-pw="entity" data-kind="${sourceKind}" data-id="${r.id}">${icon(sourceKind==='trip'?'car':sourceKind==='order'?'tasks':'file')}<span class="stat-source-name"><strong>№${esc(r.number||'—')} · ${esc(sourceKind==='request'?r.clients?.name||'Заявка':r.title||r.vehicle_label||'Выезд')}</strong><small>${esc(sourceKind==='order'?ORDER_STATUS[r.status]:short(r.date_from||r.due_date))}</small></span>${icon('chevron')}</button>`).join(''):'<p class="stat-note">В выбранном периоде и фильтрах записей нет.</p>'}${records.length>8&&!(state.statsAllSources||state.statsBranches?.all)?'<button type="button" class="btn" data-pw="stats-all-sources">Показать все записи</button>':''}</section>`;
 return `<div class="stat-screen">${intro}<div class="stat-grid">${work}${secondary}${sources}</div></div>`;
}
