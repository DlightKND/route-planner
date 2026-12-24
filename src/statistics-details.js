import {buildTaskPlanFact} from './fin/task-plan-fact.js';
import {buildTripPlanFact} from './fin/trip-plan-fact.js';
import {buildPeriodPlanFact} from './fin/plan-fact-view.js';
import {money,num,minus,canReview} from './fin/plan-fact-data.js';
import {cleanTree} from '../supabase/functions/stats-ai/details.js';

export function references(){
 const seq=()=>{
  const map=new Map();
  return id=>{
   if(!id)return null;
   if(!map.has(id))map.set(id,map.size+1);
   return map.get(id);
  };
 };
 return {task:seq(),trip:seq(),request:seq()};
}

// Офис и совещания — отдельной парой, только у дней с событиями: [план, прошедшее время].
export function engineerDays(field,desk,fieldActual,deskActual,roadActual,shift,office=[],officeActual=[]){
 const days=new Map();
 function add(rows,key,index){
  for(const r of rows){
   if(!days.has(r.date))days.set(r.date,{date:r.date,shift:shift(r.date),field:[0,null],nonField:[0,null],road:[0,null]});
   const day=days.get(r.date),pair=day[key]??=[0,null];
   pair[index]=(pair[index]??0)+(index?r.hours:r.end-r.start);
  }
 }
 add(field,'field',0);
 add(desk,'nonField',0);
 add(field.filter(r=>r.kind==='road'),'road',0);
 add(office,'office',0);
 add(fieldActual,'field',1);
 add(deskActual,'nonField',1);
 add(roadActual,'road',1);
 add(officeActual,'office',1);
 return [...days.values()].sort((a,b)=>a.date.localeCompare(b.date));
}

const amount=v=>v.map(x=>x==null?null:x/100);
const rates=r=>[num(r.km_cost),num(r.day_cost),num(r.night_cost)];
const pair=r=>[r.plan,r.fact];

export async function financeDetails(db,fin,refs,active=()=>true){
 const model=buildPeriodPlanFact(fin);
 const tasks=[],trips=[],queue=[];
 async function read(name,args){
  const {data,error}=await db.rpc(name,args);
  if(error||!data)throw Error();
  return data;
 }
 for(const t of model.tasks){
  const row={task:refs.task(t.id),requestRef:refs.request(t.job_id),closed:!!t.closed,canAccept:!!t.can_accept,
   work:amount(money(t.plan?.work,t.fact?.work,t.plan?.labor,t.fact?.labor)),
   materials:amount(money(t.plan?.parts,t.fact?.parts,t.plan?.parts_cost,t.fact?.parts_cost))};
  tasks.push(row);
  queue.push(async()=>{
   try{
    const view=await read('fin_task_economics_view',{p_task_id:t.id});
    if(view.task_id!==t.id||!!view.closed!==row.closed||!view.plan_fact)throw Error();
    const x=buildTaskPlanFact(view);
    row.adjustment=amount([0,2].map(i=>minus(t.values[i],x.laborSum[i])));
    row.remainder=num(x.hours.remainder);
    row.works=x.jobs.map((j,i)=>({norm:j.norm,hours:j.q,crew:[j.team.length,j.people.length],values:amount(j.values),
     materials:x.goods.filter(g=>g.idx===i).map(g=>({unit:g.unit,quantity:g.q,values:amount(g.values)}))}));
   }catch{row.detailMissing=true;}
  });
 }
 for(const t of model.trips){
  const row={tripRef:refs.trip(t.id),date:t.date,accepted:!!t.accepted,needsGpsReview:canReview(t),
   parts:t.parts.map(p=>({task:refs.task(p.task_id),requestRef:refs.request(p.job_id),
    values:amount(money(p.plan?.income,p.fact?.income,p.plan?.cost,p.fact?.cost))}))};
  trips.push(row);
  queue.push(async()=>{
   try{
    const plan=await read('fin_trip_view',{p_trip_id:t.id});
    const fact=t.accepted?await read('fin_trip_fact_view',{p_trip_id:t.id}):null;
    const x=buildTripPlanFact(plan,fact);
    if(x.hideMoney||x.id!==t.id||x.accepted!==row.accepted)throw Error();
    Object.assign(row,{km:x.km,days:pair(x.days),nights:pair(x.nights),crew:[x.people,x.factPeople],
     costRates:rates(x.rates),factRates:rates(x.factRates),articles:x.articles.map(amount),
     circles:x.links.map(l=>{
      const c=l.circle;
      return {task:refs.task(l.tid),ordinal:num(c.ordinal),warranty:!!c.warranty,km:l.circleKm,
       hours:num(c.duration_hours),crew:num(c.people_count),days:num(c.days),nights:num(c.nights),
       shareKmPct:l.share,shareDurationPct:l.timeShare,allocatedKm:l.km,
       rates:[num(c.rates?.km_rate),num(c.rates?.day_rate),num(c.rates?.night_rate)],
       values:amount(l.values),articles:l.articles.map(amount)};
     })});
   }catch{row.detailMissing=true;}
  });
 }
 let next=0;
 async function worker(){
  while(active()&&next<queue.length)await queue[next++]();
 }
 await Promise.all(Array.from({length:4},worker));
 return cleanTree({tasks,trips});
}
