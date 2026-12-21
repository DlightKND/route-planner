import {plannerCapacity,plannerOrderMatches,plannerHasTaskFilter,uniquePeople} from './planner-workspace.js';
import {dashboardMetrics,roadPersonHours,orderWarrantyShare} from './dashboard-metrics.js';
import {presenceSummary,presenceDaily} from './trip-review.js';

// Task filters never apportion a whole trip's frozen money or GPS by guesswork.
export function plannerStatistics(data,state,people,rows){
 const period={from:state.from,to:state.to},selected=new Set(people),category=plannerHasTaskFilter(state),orders=data.orders.filter(o=>plannerOrderMatches(o,state,data)),orderIds=new Set(orders.map(o=>o.id));
 const trips=data.trips.filter(t=>!category||data.links.some(l=>l.trip_id===t.id&&orderIds.has(l.order_id))),tripIds=new Set(trips.map(t=>t.id)),mixed=new Set(category?trips.filter(t=>data.links.some(l=>l.trip_id===t.id&&!orderIds.has(l.order_id))).map(t=>t.id):[]);
 const stays=data.stays.filter(s=>tripIds.has(s.trip_id)&&(!category||orderIds.has(s.service_order_id))),confirmed=presenceDaily(stays,state.from,state.to,selected),road=roadPersonHours({trips:category?[]:trips,tracks:data.tracks,presence:stays,period,engineerIds:people}),capacity=plannerCapacity(people,state.from,state.to,data.settings),hours={};
 for(const trip of trips){const source=data.stays.filter(s=>s.trip_id===trip.id),summary=presenceSummary(source);if(source.length&&summary.complete)hours[trip.id]=summary.approved;}
 const metrics=dashboardMetrics({trips:trips.map(t=>mixed.has(t.id)?{...t,route_plan:null}:t),orders,links:data.links,tracks:data.tracks,stays,period,engineerIds:people,factHours:hours});
 const nonFieldUnknown=orders.filter(o=>['depot','remote'].includes(o.work_mode)&&['in_progress','paused','review','completed'].includes(o.status)&&o.date_from<=state.to&&(o.date_to||o.date_from)>=state.from&&uniquePeople(o).some(id=>selected.has(id))).length;
 const relevant=trips.filter(t=>['in_progress','finished','done'].includes(t.status)&&t.date_from<=state.to&&(t.date_to||t.date_from)>=state.from&&uniquePeople(t).some(id=>selected.has(id))),presenceUnknown=relevant.filter(t=>{const source=data.stays.filter(s=>s.trip_id===t.id);return !source.length||!presenceSummary(source).complete;}).length;
 const plan=rows.reduce((n,r)=>n+r.end-r.start,0),fact=confirmed.reduce((n,r)=>n+r.hours,0)+road.hours,known=confirmed.length>0||road.known>0,complete=known&&!category&&!presenceUnknown&&!nonFieldUnknown&&road.complete&&!data.notices?.length;
 const daily=capacity.daily.map(d=>({...d,key:d.date,label:d.date.slice(8),v:rows.filter(r=>r.date===d.date).reduce((n,r)=>n+r.end-r.start,0),f:confirmed.filter(r=>r.date===d.date).reduce((n,r)=>n+r.hours,0)+road.daily.filter(r=>r.date===d.date).reduce((n,r)=>n+r.hours,0),cap:d.capacity,known:confirmed.some(r=>r.date===d.date)||road.daily.some(r=>r.date===d.date)}));
 return {confirmed,workPlan:rows.filter(r=>r.kind==='work').reduce((n,r)=>n+r.end-r.start,0),roadPlan:rows.filter(r=>r.kind==='road').reduce((n,r)=>n+r.end-r.start,0),workFact:confirmed.length?confirmed.reduce((n,r)=>n+r.hours,0):null,metrics,capacity,plan,fact,known,complete,daily,category,mixed:mixed.size,road,presenceUnknown,nonFieldUnknown,orders};
}

// Гарантийная загрузка: часы графика, которые приходятся на гарантию.
// Работа — по доле гарантийных нормочасов задания (условия работ),
// дорога — по доле машины на гарантийных кругах выезда (tripShare).
// Пока доля хотя бы одного выезда неизвестна, результата нет.
export function plannerWarrantyLoad(data,rows,confirmed,roadDaily,tripShare){
 const cache=new Map(),order=id=>{if(!cache.has(id))cache.set(id,orderWarrantyShare(data.orders.find(o=>o.id===id)));return cache.get(id);};
 let missing=false;
 const trip=id=>{const s=tripShare(id);if(s==null)missing=true;return s??0;};
 let plan=0,fact=0,workPlan=0,workFact=0,roadPlan=0,roadFact=0;
 const daily=new Map(),day=date=>{if(!daily.has(date))daily.set(date,{plan:0,fact:0});return daily.get(date);};
 for(const r of rows){
  const h=r.end-r.start;
  if(r.kind==='work'&&r.order_id){const w=h*order(r.order_id).plan;plan+=w;workPlan+=w;if(w)day(r.date).plan+=w;}
  else if(r.kind==='road'&&r.trip_id){const w=h*trip(r.trip_id);plan+=w;roadPlan+=w;if(w)day(r.date).plan+=w;}
 }
 for(const e of confirmed)if(e.orderId){const w=e.hours*order(e.orderId).fact;fact+=w;workFact+=w;if(w)day(e.date).fact+=w;}
 for(const e of roadDaily)if(e.tripId){const w=e.hours*trip(e.tripId);fact+=w;roadFact+=w;if(w)day(e.date).fact+=w;}
 return missing?null:{plan,fact,workPlan,workFact,roadPlan,roadFact,daily};
}

// Фактические сверхурочные: по каждому инженеру и дню отдельно (переработка одного
// не гасится свободным временем другого). Гарантийная часть сверхурочных — пропорционально
// доле гарантийных часов этого инженера за этот день.
export function plannerFactOvertime(data,people,confirmed,roadDaily,tripShare=null){
 const cache=new Map(),order=id=>{if(!cache.has(id))cache.set(id,orderWarrantyShare(data.orders.find(o=>o.id===id)));return cache.get(id);};
 let total=0,paid=0,war=0;
 for(const id of people){
  const byDay=new Map();
  const add=(date,h,w)=>{const cur=byDay.get(date)||{h:0,w:0};cur.h+=h;cur.w+=w;byDay.set(date,cur);};
  for(const e of confirmed)if(e.engineer===id){add(e.date,e.hours,tripShare&&e.orderId?e.hours*order(e.orderId).fact:0);}
  for(const e of roadDaily)if(e.engineer===id){add(e.date,e.hours,tripShare&&e.tripId?e.hours*(tripShare(e.tripId)??0):0);}
  for(const [date,d] of byDay){
   const over=d.h-plannerCapacity([id],date,date,data.settings).hours;
   if(over>0.005){
    const w=tripShare&&d.h>0?Math.min(d.w,over*(d.w/d.h)):0;
    total+=over;war+=w;paid+=Math.max(0,over-w);
   }
  }
 }
 return {total,paid,war};
}
