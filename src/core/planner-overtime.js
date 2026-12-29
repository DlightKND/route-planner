import {dayWindow,companyWorking} from './schedule.js';
import {plannerPartPeople,movePlannerPart,groupHours,plannerPartChain} from './planner-workspace.js';

const EPS=1e-7;
export const approvalFor=(group,part,person,settings)=>(settings?.overtime||[]).filter(a=>
 a.source_key===group.source_key&&a.person===person&&a.date===part.date&&a.start<part.end-EPS&&a.end>part.start+EPS);

// Subtract actual intervals, never turn a gap between two approvals into working time.
function subtract(parts,{start,end}){
 return parts.flatMap(p=>[ {...p,end:Math.min(start,p.end)}, {...p,start:Math.max(end,p.start)} ]).filter(p=>p.end>p.start+EPS);
}
export function effectiveApproved(group,part,person,settings){
 const raw=approvalFor(group,part,person,settings).map(a=>({start:Math.max(part.start,a.start),end:Math.min(part.end,a.end)})).filter(a=>a.end>a.start+EPS);
 if(!raw.length)return [];
 const w=dayWindow(person,part.date,settings);
 return w?subtract(raw,{start:w.start,end:w.end}):raw;
}
export function approvedHoursForDay(person,date,data){
 const intervals=[];
 for(const g of data.groups||[])for(const p of g.parts||[]){
  if(p.date!==date||!plannerPartPeople(g,p).includes(person))continue;
  intervals.push(...effectiveApproved(g,p,person,data.settings));
 }
 if(!intervals.length)return 0;
 intervals.sort((a,b)=>a.start-b.start||a.end-b.end);
 let total=0,cur=intervals[0];
 for(let i=1;i<intervals.length;i++){
  if(intervals[i].start<=cur.end+EPS)cur={start:cur.start,end:Math.max(cur.end,intervals[i].end)};
  else{total+=cur.end-cur.start;cur=intervals[i];}
 }
 return total+cur.end-cur.start;
}
export function uncovered(group,part,person,settings){
 const w=dayWindow(person,part.date,settings);
 const all=[{person,source_key:group.source_key,date:part.date,start:part.start,end:part.end}];
 const extra=w?subtract(all,{start:w.start,end:w.ceiling}):all;
 return approvalFor(group,part,person,settings).reduce(subtract,extra);
}
// Offer only the changed assignments. A hidden or unmodified part is never silently approved.
export function requestedOvertime(changes,data){
 return changes.flatMap(g=>{
  if(g.delete||g.manual===false||g.booking)return [];
  const previous=data.groups.find(x=>x.source_key===g.source_key);
  return g.parts.flatMap(p=>plannerPartPeople(g,p).flatMap(id=>{
   if(previous?.parts.some(q=>q.date===p.date&&q.start<=p.start+EPS&&q.end>=p.end-EPS&&plannerPartPeople(previous,q).includes(id)))return [];
   return uncovered(g,p,id,data.settings);
  }));
 });
}

// A user picked an exact time. Only this local preview can use closed hours;
// subsequent days still follow the ordinary calendar. No extra hours enter the fund.
export function manualPlacementSettings(group,part,date,start,settings,admin,force=false){
 if(!admin)return settings;
 const crew=plannerPartPeople(group,part),duration=groupHours({parts:plannerPartChain(group,part.id)});
 if(!force&&crew.every(id=>{const w=dayWindow(id,date,settings);return w&&start>=w.start&&start<w.ceiling&&
   (!settings.staffDay?.[id+'|'+date]?.absence||start+duration<=w.end+EPS);}))return settings;
 const staffDay={...settings.staffDay};
 for(const id of crew)staffDay[id+'|'+date]={start_h:0,end_h:24,tol_h:0};
 return {...settings,staffDay,calendar:{...settings.calendar,[date]:true}};
}
export function moveAtTime(group,part,date,start,settings,admin,force=false){
 const preview=manualPlacementSettings(group,part,date,start,settings,admin,force);
 return movePlannerPart(group,part.id,date,start,preview);
}

export const reasonLabels={regular:'Вне смены',weekend:'В выходные',vacation:'В отпуске',sick:'На больничном',dayoff:'Во время отгула',other:'При другом отсутствии'};

// Keep measured work and road on the same timeline. Use the highest weight for
// overlapping evidence. An approved duration can differ from the measured span.
export function overtimeByDay(person,date,entries,settings){
 const w=dayWindow(person,date,settings),row=settings?.staffDay?.[person+'|'+date];
 const holiday=!w&&!companyWorking(date,settings);
 const capacity=w?w.end-w.start:0;
 const partial=row?.absence&&row.end_h>row.start_h?Number(row.end_h):0;
 const totals={};
 const add=(start,h)=>{
  if(h<=EPS)return;
  const why=row?.absence&&start>=partial?row.absence:holiday?'weekend':'regular';
  totals[why]=(totals[why]||0)+h;
 };
 const cuts=new Set([0,24,partial]);if(w){cuts.add(w.start);cuts.add(w.end);}
 const timed=[];let unknown=0;
 for(const e of entries){
  if(!(e.end>e.start)){unknown+=Number(e.hours)||0;continue;}
  const weight=(e.hours??(e.end-e.start))/(e.end-e.start);
  if(weight>0){cuts.add(e.start);cuts.add(e.end);timed.push({...e,weight});}
 }
 const points=[...cuts].sort((a,b)=>a-b);
 let inside=0;
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i];
  const h=(b-a)*Math.max(0,...timed.filter(e=>e.start<b&&e.end>a).map(e=>e.weight));
  if(w&&a>=w.start&&b<=w.end)inside+=h;
  else add(a,h);
 }
 // Without timestamps (legacy manual totals) count only verifiable excess.
 // On a partial-leave day, untimed excess cannot be proven to fall inside the absence window.
 add(w?0:24,Math.max(0,inside+unknown-capacity));
 return {total:Object.values(totals).reduce((a,b)=>a+b,0),totals};
}
