import {overtimeByDay} from './planner-overtime.js';
import {plannerAssignments,plannerCapacity,plannerOrderMatches,plannerHasTaskFilter,plannerLocalTime,uniquePeople} from './planner-workspace.js';
import {dashboardMetrics,roadPersonHours,orderWarrantyShare,resolveStayWarrantyShare} from './dashboard-metrics.js';
import {presenceSummary,presenceDaily} from './trip-review.js';

// Ручной факт невыездной работы (депо и удалённо) из fin_task_summaries:
// часы инженера раскладываются по дням пропорционально всем плановым брускам задания, затем выбираем дни периода
// (а при их отсутствии — на дату начала задания внутри периода).
function nonFieldFactEntries(orders,rows,state,selected){
 const daily=[];let known=0,unknown=0;
 const inside=date=>date>=state.from&&date<=state.to;
 for(const o of orders){
  if(!['depot','remote'].includes(o.work_mode))continue;
  const fs=o.fin_summary,depotAccepted=!!fs?.depot_accepted;
  if(!['in_progress','paused','review','completed'].includes(o.status)&&!depotAccepted)continue;
  if(!(o.date_from<=state.to&&(o.date_to||o.date_from)>=state.from))continue;
  const crew=uniquePeople(o);
  const byPerson=fs?.fact_hours_by_person&&typeof fs.fact_hours_by_person==='object'?fs.fact_hours_by_person:null;
  const byPersonEntries=byPerson?Object.entries(byPerson).filter(([,h])=>Number.isFinite(Number(h))&&Number(h)>0):[];
  const participants=new Set([...crew,...byPersonEntries.map(([id])=>id)]);
  if(![...participants].some(id=>selected.has(id)))continue;
  let personHours=null;
  if(depotAccepted&&byPerson){
   personHours=byPersonEntries.filter(([id])=>selected.has(id)).map(([engineer,h])=>[engineer,Number(h)]);
  }else if(byPersonEntries.length>0&&(depotAccepted||o.status==='completed')){
   personHours=byPersonEntries.filter(([id])=>selected.has(id)).map(([engineer,h])=>[engineer,Number(h)]);
  }else if(byPerson==null&&(depotAccepted||o.status==='completed')&&fs?.fact_man_hours!=null&&Number.isFinite(Number(fs.fact_man_hours))&&crew.length===1&&selected.has(crew[0])){
   const h=Number(fs.fact_man_hours);
   personHours=h>0?[[crew[0],h]]:(depotAccepted?[]:null);
  }
  if(personHours==null){unknown++;continue;}
  known++;
  for(const [engineer,hours] of personHours){
   const planned=rows.filter(r=>r.kind==='work'&&r.order_id===o.id&&r.person===engineer&&r.end>r.start);
   const planSum=planned.reduce((n,r)=>n+r.end-r.start,0);
   if(planSum>0){
    for(const r of planned)if(inside(r.date))daily.push({engineer,date:r.date,start:r.start,end:r.end,hours:hours*((r.end-r.start)/planSum),tripId:null,orderId:o.id,jobId:o.job_id??null,nonField:true});
   }else if(inside(o.date_from)){
    daily.push({engineer,date:o.date_from,hours,tripId:null,orderId:o.id,jobId:o.job_id??null,nonField:true});
   }
  }
 }
 return {daily,hours:daily.reduce((n,r)=>n+r.hours,0),known,unknown};
}

// Строки графика для статистики. Отсутствие — не загрузка: оно уменьшает фонд (этап 2),
// поэтому в план и факт не входит. С фильтром по заданиям события не относятся к выборке.
export function plannerStatsRows(rows,state){
 const tasks=plannerHasTaskFilter(state);
 return rows.filter(r=>r.kind!=='event'||!tasks&&r.group?.event?.kind!=='absence');
}

// Офис, совещания, обучение и склад — события графика. Замера у них нет: прошедшее время
// события — факт по графику, ещё не наступившее — непринятая часть плана, как у работ.
export function plannerOfficeTime(rows,now){
 const daily=[],open=[];let plan=0;
 for(const r of rows){
  if(r.kind!=='event'||!(r.end>r.start))continue;
  const h=r.end-r.start,passed=r.date<now.date?h:r.date>now.date?0:Math.max(0,Math.min(r.end,now.hour)-r.start);
  plan+=h;
  if(passed>0)daily.push({engineer:r.person,date:r.date,hours:passed,start:r.start,end:r.start+passed,eventId:r.group?.event_id??null,office:true});
  if(h-passed>1e-9)open.push({engineer:r.person,date:r.date,hours:h-passed});
 }
 const total=xs=>xs.reduce((n,e)=>n+e.hours,0);
 return {plan,fact:total(daily),pending:total(open),daily,open};
}

// Task filters never apportion a whole trip's frozen money or GPS by guesswork.
export function plannerStatistics(data,state,people,rows,now=plannerLocalTime(Date.now())){
 const period={from:state.from,to:state.to},selected=new Set(people),category=plannerHasTaskFilter(state),orders=data.orders.filter(o=>plannerOrderMatches(o,state,data)),orderIds=new Set(orders.map(o=>o.id));
 const trips=data.trips.filter(t=>!category||data.links.some(l=>l.trip_id===t.id&&orderIds.has(l.order_id))),tripIds=new Set(trips.map(t=>t.id)),mixed=new Set(category?trips.filter(t=>data.links.some(l=>l.trip_id===t.id&&!orderIds.has(l.order_id))).map(t=>t.id):[]);
 const stays=data.stays.filter(s=>tripIds.has(s.trip_id)&&(!category||orderIds.has(s.service_order_id))),confirmed=presenceDaily(stays,state.from,state.to,selected),road=roadPersonHours({trips:category?[]:trips,tracks:data.tracks,presence:stays,period,engineerIds:people}),capacity=plannerCapacity(people,state.from,state.to,data.settings),hours={};
 for(const trip of trips){const source=data.stays.filter(s=>s.trip_id===trip.id),summary=presenceSummary(source);if(source.length&&summary.complete)hours[trip.id]=summary.approved;}
 const groups=(data.groups||[]).filter(g=>!g.trip_id||!mixed.has(g.trip_id));
 const metrics=dashboardMetrics({trips:trips.map(t=>mixed.has(t.id)?{...t,route_plan:null}:t),orders,links:data.links,tracks:data.tracks,stays,groups,period,engineerIds:people,factHours:hours});
 // Выбор одного дня не должен повторно присваивать ему весь факт многодневной работы.
 const deskGroups=groups.filter(g=>g.kind==='work'&&g.order_id&&!g.trip_id);
 const allPlanned=deskGroups.length?plannerAssignments({...data,groups:deskGroups}):rows;
 const nonField=nonFieldFactEntries(orders,allPlanned,state,selected),nonFieldUnknown=nonField.unknown;
 const relevant=trips.filter(t=>['in_progress','finished','done'].includes(t.status)&&t.date_from<=state.to&&(t.date_to||t.date_from)>=state.from&&uniquePeople(t).some(id=>selected.has(id))),presenceUnknown=relevant.filter(t=>{const source=data.stays.filter(s=>s.trip_id===t.id);return !source.length||!presenceSummary(source).complete;}).length;
 const allWorkActual=[...confirmed,...nonField.daily],office=plannerOfficeTime(rows,now);
 // Отсутствие факта ещё запланированной части периода не является экономией.
 const pending=metrics.trips>metrics.completed||office.pending>0||rows.some(r=>r.kind==='work'&&r.order&&
  ['depot','remote'].includes(r.order.work_mode)&&r.order.status!=='completed'&&!r.order.fin_summary?.depot_accepted);
 const dayHours=(xs,date)=>xs.filter(r=>r.date===date).reduce((n,r)=>n+r.hours,0),daySpan=(xs,date)=>xs.filter(r=>r.date===date).reduce((n,r)=>n+r.end-r.start,0);
 const events=rows.filter(r=>r.kind==='event');
 const plan=rows.reduce((n,r)=>n+r.end-r.start,0),fact=allWorkActual.reduce((n,r)=>n+r.hours,0)+road.hours+office.fact,known=confirmed.length>0||nonField.known>0||road.known>0||office.daily.length>0,complete=known&&!pending&&!category&&!presenceUnknown&&!nonFieldUnknown&&road.complete&&!data.notices?.length;
 const daily=capacity.daily.map(d=>({...d,key:d.date,label:d.date.slice(8),v:daySpan(rows,d.date),f:dayHours(allWorkActual,d.date)+dayHours(road.daily,d.date)+dayHours(office.daily,d.date),cap:d.capacity,
  office:daySpan(events,d.date),officeFact:dayHours(office.daily,d.date),known:allWorkActual.some(r=>r.date===d.date)||road.daily.some(r=>r.date===d.date)||office.daily.some(r=>r.date===d.date)}));
 return {confirmed,nonField,office,workPlan:rows.filter(r=>r.kind==='work').reduce((n,r)=>n+r.end-r.start,0),roadPlan:rows.filter(r=>r.kind==='road').reduce((n,r)=>n+r.end-r.start,0),workFact:confirmed.length||nonField.known?allWorkActual.reduce((n,r)=>n+r.hours,0):null,metrics,capacity,plan,fact,known,complete,daily,category,mixed:mixed.size,road,presenceUnknown,nonFieldUnknown,orders};
}

// Гарантийная загрузка: часы графика, которые приходятся на гарантию.
// Работа — по доле гарантийных нормочасов задания (условия работ; для стоянок без service_order_id — вывод по job_id),
// дорога — по доле машины на гарантийных кругах выезда (tripShare).
// Пока доля хотя бы одного выезда неизвестна, результата нет.
export function plannerWarrantyLoad(data,rows,confirmed,roadDaily,tripShare){
 const cache=new Map(),order=id=>{if(!cache.has(id))cache.set(id,orderWarrantyShare(data.orders.find(o=>o.id===id)));return cache.get(id);};
 const stayShare=e=>e.orderId?order(e.orderId).fact:resolveStayWarrantyShare({orderId:e.orderId,jobId:e.jobId,tripId:e.tripId,orders:data.orders||[],links:data.links||[]});
 let missing=false;
 const trip=id=>{const s=tripShare(id);if(s==null)missing=true;return s??0;};
 let plan=0,fact=0,workPlan=0,workFact=0,roadPlan=0,roadFact=0;
 const daily=new Map(),day=date=>{if(!daily.has(date))daily.set(date,{plan:0,fact:0});return daily.get(date);};
 for(const r of rows){
  const h=r.end-r.start;
  if(r.kind==='work'&&r.order_id){const w=h*order(r.order_id).plan;plan+=w;workPlan+=w;if(w)day(r.date).plan+=w;}
  else if(r.kind==='road'&&r.trip_id){const w=h*trip(r.trip_id);plan+=w;roadPlan+=w;if(w)day(r.date).plan+=w;}
 }
 for(const e of confirmed)if(e.orderId||e.jobId){const w=e.hours*stayShare(e);fact+=w;workFact+=w;if(w)day(e.date).fact+=w;}
 for(const e of roadDaily)if(e.tripId){const w=e.hours*trip(e.tripId);fact+=w;roadFact+=w;if(w)day(e.date).fact+=w;}
 return missing?null:{plan,fact,workPlan,workFact,roadPlan,roadFact,daily};
}

// Непринятая часть берётся из плана тех же заданий, выездов и смен, что и
// соответствующий показатель. Перерасход и пропуски GPS не меняют приёмку.
export function plannerPendingPlan(data,rows,{tasks,trips},shares,office=null){
 const part=()=>({total:0,war:0,office:0});
 const load=part(),work=part(),road=part(),norm=part(),presence=part(),km=part(),duration=part();
 const add=(p,value,war=0,desk=0)=>{
  if(!(value>0))return;
  p.total+=value;
  p.war+=Math.max(0,Math.min(value,war||0));
  p.office+=Math.max(0,Math.min(value,desk||0));
 };
 for(const t of tasks)if(!t.closed)add(norm,t.plan,t.warrantyPlan);
 for(const t of trips)if(t.status!=='done'){
  add(presence,t.presencePlan,t.presenceWarPlan);
  add(km,t.kmPlan,t.kmPlan*(shares?.get(t.id)?.share??0));
  add(duration,t.durationPlan);
 }
 // В графике бывают части многодневных выездов, начатых до периода.
 // Берём только видимые часы, а статус — у исходного выезда.
 const byTrip=new Map(data.trips.map(t=>[t.id,t]));
 const byOrder=new Map(data.orders.map(t=>[t.id,t]));
 const daily=new Map(),warranty=new Map();
 for(const r of rows){
  const order=r.order||byOrder.get(r.order_id),trip=r.trip||byTrip.get(r.trip_id);
  const accepted=trip?trip.status==='done':order?.status==='completed'||order?.fin_summary?.depot_accepted;
  if(accepted||(!trip&&!order))continue;
  const h=r.end-r.start;
  if(!warranty.has(order))warranty.set(order,orderWarrantyShare(order).plan);
  const war=h*(r.kind==='road'?(shares?.get(r.trip_id)?.share||0):warranty.get(order));
  if(!daily.has(r.date))daily.set(r.date,part());
  add(daily.get(r.date),h,war);
  add(load,h,war);
  add(r.kind==='road'?road:work,h,war);
 }
 // Ещё не прошедшее время событий: часть загрузки без гарантии, своя часть «офис».
 for(const e of office?.open||[]){
  if(!daily.has(e.date))daily.set(e.date,part());
  add(daily.get(e.date),e.hours,0,e.hours);
  add(load,e.hours,0,e.hours);
 }
 return {load,work,road,norm,presence,km,duration,daily};
}

// Фактические сверхурочные: по каждому инженеру и дню отдельно (переработка одного
// не гасится свободным временем другого). Гарантийная часть сверхурочных — пропорционально
// доле гарантийных часов этого инженера за этот день.
export function plannerFactOvertime(data,people,confirmed,roadDaily,tripShare=null,daily=null,breakdown=null){
 const cache=new Map(),order=id=>{if(!cache.has(id))cache.set(id,orderWarrantyShare(data.orders.find(o=>o.id===id)));return cache.get(id);};
 const stayShare=e=>e.orderId?order(e.orderId).fact:resolveStayWarrantyShare({orderId:e.orderId,jobId:e.jobId,tripId:e.tripId,orders:data.orders||[],links:data.links||[]});
 let total=0,paid=0,war=0;
 for(const id of people){
  const byDay=new Map();
  const add=(entry,w)=>{const cur=byDay.get(entry.date)||{h:0,w:0,entries:[]};cur.h+=entry.hours;cur.w+=w;cur.entries.push(entry);byDay.set(entry.date,cur);};
  for(const e of confirmed)if(e.engineer===id){add(e,tripShare&&(e.orderId||e.jobId)?e.hours*stayShare(e):0);}
  for(const e of roadDaily)if(e.engineer===id){add(e,tripShare&&e.tripId?e.hours*(tripShare(e.tripId)??0):0);}
  for(const [date,d] of byDay){
   const {total:over,totals}=overtimeByDay(id,date,d.entries,data.settings);
   if(breakdown)for(const [reason,h] of Object.entries(totals))breakdown[reason]=(breakdown[reason]||0)+h;
   if(over>0.005){
    const w=tripShare&&d.h>0?Math.min(d.w,over*(d.w/d.h)):0;
    total+=over;war+=w;paid+=Math.max(0,over-w);
    if(daily)daily.set(date,(daily.get(date)||0)+over);
   }
  }
 }
 return {total,paid,war};
}
