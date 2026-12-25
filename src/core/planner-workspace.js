// Canonical planner: assignments own work, trips own roads and measurements.
// This module has no DOM, database client, legacy request scheduling or fake facts.
import {dayWindow,dayMs,dayIso} from './schedule.js';
import {journalStays} from './gps-journal.js';
import {roadPresence} from './trip-presence-recovery.js';

export const PLANNER_STEP=.25;
export const uniquePeople=row=>[...new Set([row?.lead_engineer,...(row?.engineer_ids||[])].filter(Boolean))];
export const plannerClock=value=>{const n=Math.round(Number(value)*60);return Number.isFinite(n)?`${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`:'—';};
export const plannerDate=(date,days=0)=>dayIso(dayMs(date)+days*86400000);
export const partHours=part=>Number(part.end)-Number(part.start);
export const groupHours=group=>(group.parts||[]).reduce((n,p)=>n+partHours(p),0);
export const plannerStamp=p=>dayMs(p.date)/3600000+Number(p.start);
export const plannerSnap=value=>Math.round(Number(value)/PLANNER_STEP)*PLANNER_STEP;
const clone=value=>JSON.parse(JSON.stringify(value));
const byId=rows=>new Map(rows.map(r=>[String(r.id),r]));
const intersects=(a,b)=>a.date===b.date&&a.start<b.end-1e-7&&b.start<a.end-1e-7;

export function plannerCanManage(row,actor){
  return !!row&&!!actor?.id&&actor.active!==false&&(actor.role==='admin'||[row.owner_id,row.curator_id].includes(actor.id));
}
export function plannerEditIssue(group,data,actor){
  const order=data.orders.find(o=>o.id===group.order_id),trip=data.trips.find(t=>t.id===group.trip_id);
  // Событие правит администратор или его автор, если участник один — он сам.
  if(group.kind==='event')return actor?.id&&actor.active!==false&&(actor.role==='admin'||(group.people||[]).length===1&&group.people[0]===actor.id&&(group.event?.created_by==null||group.event.created_by===actor.id))?'':'Изменять это событие может администратор или автор.';
  if(group.trip_id&&!trip)return 'Контекст выезда доступен только для просмотра. Откройте задание для проверки размещения.';
  if(group.schedule_only)return 'Исторический план без подтверждённого экипажа доступен только для просмотра.';
  if(group.booking)return 'Бронирование не переносится: сначала согласуйте порядок маршрута и даты задания.';
  if(!plannerCanManage(group.kind==='road'?trip:order,actor))return 'Нет права изменять размещение этой сущности.';
  if(order?.status==='cancelled')return 'Отменённое задание недоступно для размещения.';
  if(trip?.status==='cancelled')return 'Отменённый выезд недоступен для размещения.';
  if(group.stale&&JSON.stringify([...group.people].sort())!==JSON.stringify([...(group.auto_people||[])].sort()))return 'Состав или команда изменились. Обновите автоматическое размещение перед переносом.';
  return '';
}
export function normalizePlannerData(input={}){
  const orders=(input.orders||[]).filter(o=>!o.deleted_at),trips=(input.trips||[]).filter(t=>!t.deleted_at),orderIds=new Set(orders.map(o=>o.id)),tripIds=new Set(trips.map(t=>t.id));
  const links=(input.links||[]).filter(l=>orderIds.has(l.order_id));
  const groups=(input.groups||[]).filter(g=>g.kind==='event'?!g.deleted:g.kind==='work'?orderIds.has(g.order_id):tripIds.has(g.trip_id)).map(g=>({...g,people:[...new Set(g.people||[])],parts:clone(g.parts||[]).sort((a,b)=>a.offset-b.offset)}));
  for(const g of groups)if(g.order_id&&g.trip_id&&!links.some(l=>l.order_id===g.order_id&&l.trip_id===g.trip_id))links.push({order_id:g.order_id,trip_id:g.trip_id});
  return {...input,orders,trips,links,groups,requests:input.requests||[],profiles:input.profiles||[],stays:journalStays(input.stays||[]),tracks:input.tracks||[],settings:input.settings||{dayStart:7,dayEnd:16,toleranceH:0,weekend:[0,6],staffDay:{}}};
}
// Люди части (этап 3б): у части может быть свой список — подмножество команды бруска; без него часть делает вся команда.
// Участник, которого уже нет в команде, не учитывается; пустой остаток — снова вся команда.
export function plannerPartPeople(group,part){
  const crew=group?.people||[],own=Array.isArray(part?.people)?part.people.filter(id=>crew.includes(id)):[];
  return own.length?own:crew;
}
// Передать часть (этап 3б): участок (карточка дня) переходит от одного участника к другому внутри команды задания.
// Кто делал его вместе с ним — остаётся; список, равный всей команде, не хранится. Дорогу едут все.
// Участок с другим составом отделяется от соседних (как разрез): общий перенос по рабочим часам идёт одним составом.
export function transferPlannerPart(group,partId,from,to){
  if(group.kind!=='work')throw Error('Дорогу выезда едут все его участники.');
  if(!group.people.includes(to))throw Error('Передать часть можно только участнику команды задания.');
  const result={...clone(group),manual:true},part=result.parts.find(p=>p.id===partId);if(!part)throw Error('Участок не найден.');
  const current=plannerPartPeople(group,part);if(from===to||!current.includes(from))throw Error('Этот участник не делает эту часть — передавать нечего.');
  const next=group.people.filter(id=>id===to||id!==from&&current.includes(id));
  plannerDetachPart(group,result,part);
  if(next.length===group.people.length)delete part.people;else part.people=next;
  return result;
}
// Вернуть участок всей команде: свой список участка снимается, участок остаётся на месте.
export function resetPlannerPartPeople(group,partId){
  const result={...clone(group),manual:true},part=result.parts.find(p=>p.id===partId);if(!part)throw Error('Участок не найден.');
  delete part.people;return result;
}
function plannerDetachPart(group,result,part){
  // Автоматический брусок — один непрерывный кусок через ночи (как при разрезе), его участки — одна цепочка.
  if(group.manual===false&&result.parts.length>1)for(const p of result.parts)p.carry_root=result.parts[0].id;
  if(!part.carry_root)return;
  const after=result.parts.filter(p=>p!==part&&p.carry_root===part.carry_root&&p.offset>part.offset).sort((a,b)=>a.offset-b.offset);
  for(const p of after)p.carry_root=after[0].id;
  part.carry_root=part.id;
}
// Задания без размещения (п. 16): активные, без бруска и в этом периоде, и в другом (часы плана есть только у размещённых),
// без даты или с окном, пересекающим период. blocker: 'trip' — время задаёт выезд, 'hours' — нет плановых часов.
// Сначала те, что можно поставить на график, внутри — по сроку.
export function plannerUnplanned(data,from,to){
  const planned=new Set((data.groups||[]).filter(g=>g.order_id&&(g.parts||[]).some(p=>p.date>=from&&p.date<=to)).map(g=>g.order_id)),elsewhere=data.orderPlanHours||{};
  const trips=new Set((data.trips||[]).filter(t=>!t.deleted_at&&t.status!=='cancelled').map(t=>t.id)),inTrip=new Set((data.links||[]).filter(l=>trips.has(l.trip_id)).map(l=>l.order_id));
  // Задание завершённого выезда ставить уже некуда: оно в «Результат не внесён», а не в лотке.
  return (data.orders||[]).filter(o=>!['completed','cancelled','review'].includes(o.status)&&!planned.has(o.id)&&elsewhere[o.id]==null&&(!o.date_from||o.date_from<=to&&(!o.date_to||o.date_to>=from))&&!plannerResultMissing(o,data))
    .map(order=>{const hours=order.fin_summary?Math.max(0,Number(order.fin_summary.chain_hours)||0):null;return {order,hours,blocker:inTrip.has(order.id)?'trip':hours===0?'hours':''};})
    .sort((a,b)=>(a.blocker?1:0)-(b.blocker?1:0)||String(a.order.date_to||'9999').localeCompare(String(b.order.date_to||'9999'))||String(a.order.number??'').localeCompare(String(b.order.number??''),'ru',{numeric:true}));
}
// Задание завершённого выезда (С5): все его выезды выполнены или завершены, а задание так и осталось
// черновиком, назначенным, в работе или на паузе. Это не просрочка плана — работа, скорее всего, сделана,
// но результат не внесён. Возвращает последний по датам выезд задания; null, если хоть один выезд ещё идёт.
const OPEN_ORDERS=new Set(['draft','assigned','in_progress','paused']),OVER_TRIPS=new Set(['done','finished']);
export function plannerResultMissing(order,data){
  if(!order||!OPEN_ORDERS.has(order.status))return null;
  const ids=new Set((data.links||[]).filter(l=>l.order_id===order.id).map(l=>l.trip_id));
  const trips=(data.trips||[]).filter(t=>ids.has(t.id)&&!t.deleted_at&&t.status!=='cancelled');
  if(!trips.length||trips.some(t=>!OVER_TRIPS.has(t.status)))return null;
  return trips.reduce((last,t)=>String(t.date_to||t.date_from||'')>String(last.date_to||last.date_from||'')?t:last);
}
export function plannerAssignments(data){
  const orders=byId(data.orders),trips=byId(data.trips);
  return data.groups.flatMap(g=>g.parts.flatMap(part=>plannerPartPeople(g,part).map(person=>({...part,person,source_key:g.source_key,kind:g.kind,order_id:g.order_id,trip_id:g.trip_id,group:g,order:orders.get(g.order_id),trip:trips.get(g.trip_id)}))));
}
export function plannerRelations(selection,data){
  if(!selection)return {groups:new Set(),people:new Set()};
  let orderIds=new Set(),tripIds=new Set();
  if(selection.kind==='order')orderIds.add(selection.id);
  if(selection.kind==='request')data.orders.filter(o=>o.job_id===selection.id).forEach(o=>orderIds.add(o.id));
  if(['trip','fact'].includes(selection.kind))tripIds.add(selection.trip_id||selection.id);
  // Событие, связанное с заявкой, подсвечивает её задания.
  if(selection.kind==='event'){const job=data.groups.find(g=>g.source_key===selection.source_key)?.event?.job_id;if(job)data.orders.filter(o=>o.job_id===job).forEach(o=>orderIds.add(o.id));}
  if(orderIds.size)data.links.filter(l=>orderIds.has(l.order_id)).forEach(l=>tripIds.add(l.trip_id));
  const groups=data.groups.filter(g=>selection.kind==='trip'||selection.kind==='fact'?tripIds.has(g.trip_id):g.order_id&&orderIds.has(g.order_id)||g.kind==='road'&&tripIds.has(g.trip_id));
  return {groups:new Set(groups.map(g=>g.source_key)),people:new Set(groups.flatMap(g=>g.people))};
}
export function plannerSelectionState(row,selection,data){
  if(!selection)return '';
  if(selection.source_key===row.source_key&&selection.part_id===row.id)return selection.person===row.person?'primary':'shared';
  if(selection.source_key===row.source_key)return 'part';
  return plannerRelations(selection,data).groups.has(row.source_key)?'related':'muted';
}
export function plannerFilter(data,filter,actor){
  const own=actor.role==='engineer',ownOrders=new Set(data.orders.filter(o=>uniquePeople(o).includes(actor.id)||plannerCanManage(o,actor)).map(o=>o.id)),ownTrips=new Set(data.trips.filter(t=>uniquePeople(t).includes(actor.id)||plannerCanManage(t,actor)).map(t=>t.id));
  const groups=data.groups.filter(g=>!own||g.people.includes(actor.id)||g.order_id&&ownOrders.has(g.order_id)||g.trip_id&&ownTrips.has(g.trip_id));
  const rows=plannerAssignments({...data,groups}).filter(r=>r.date>=filter.from&&r.date<=filter.to&&(!own||filter.colleagues||r.person===actor.id)&&(!filter.people?.length||filter.people.includes(r.person)));
  return rows.filter(r=>{
    const o=r.order,taskFilter=plannerHasTaskFilter(filter);
    if(r.kind==='road'&&taskFilter)return data.links.filter(l=>l.trip_id===r.trip_id).some(l=>{const task=data.orders.find(t=>t.id===l.order_id);return task&&plannerOrderMatches(task,filter,data);});
    return !o||plannerOrderMatches(o,filter,data);
  });
}
export const plannerHasTaskFilter=f=>!!(f.status||f.workMode||f.warranty&&f.warranty!=='any'||['durationMin','durationMax'].some(k=>f[k]!=null));
export function plannerOrderMatches(order,filter,data){
  const warranty=Boolean(order.fin_summary?.has_warranty||(order.fin_summary?.works||[]).some(w=>w.warranty));
  if(filter.durationMin!=null||filter.durationMax!=null){const groups=data?.groups.filter(g=>g.order_id===order.id),total=data?.orderPlanHours?.[order.id];if(total==null&&!groups?.length)return false;const hours=total??groups.reduce((n,g)=>n+groupHours(g),0);if(filter.durationMin!=null&&hours<filter.durationMin||filter.durationMax!=null&&hours>filter.durationMax)return false;}
  return (!filter.status||order.status===filter.status)&&(!filter.workMode||order.work_mode===filter.workMode)&&(filter.warranty==null||filter.warranty==='any'||warranty===(filter.warranty==='yes'));
}
export function plannerJointWindow(people,date,settings){
  const windows=people.map(id=>dayWindow(id,date,settings));if(!windows.length||windows.some(w=>!w))return null;
  const start=Math.max(...windows.map(w=>w.start)),end=Math.min(...windows.map(w=>w.end)),ceiling=Math.min(...windows.map(w=>w.ceiling));return ceiling>start?{start,end,ceiling}:null;
}
// Обычное окно дня без отсутствия (этап 2): у отмеченного дня — прежние часы из absence_prev.
export function plannerNormalWindow(person,date,settings){
  const row=settings?.staffDay?.[person+'|'+date];
  if(!row?.absence)return dayWindow(person,date,settings);
  const prev=row.absence_prev||{},staffDay={...settings.staffDay,[person+'|'+date]:{...row,start_h:prev.start_h??null,end_h:prev.end_h??null,tol_h:prev.tol_h??null}};
  return dayWindow(person,date,{...settings,staffDay});
}
export function plannerCapacity(people,from,to,settings){
  let hours=0;const daily=[];
  for(let date=from;date<=to;date=plannerDate(date,1)){let capacity=0;for(const person of people){const window=dayWindow(person,date,settings);if(window)capacity+=Math.max(0,window.end-window.start);}daily.push({date,capacity});hours+=capacity;}
  return {hours,daily};
}
export function plannerWorkload(data,person,from,to){
 const rows=plannerAssignments(data).filter(p=>p.person===person&&p.date>=from&&p.date<=to),union=parts=>{let end=-Infinity,total=0;for(const p of [...parts].sort((a,b)=>a.start-b.start)){total+=Math.max(0,p.end-Math.max(p.start,end));end=Math.max(end,p.end);}return total;};
 let busy=0,overlap=0,outside=0,excess=0;
 for(let date=from;date<=to;date=plannerDate(date,1)){const parts=rows.filter(p=>p.date===date),hours=union(parts),w=dayWindow(person,date,data.settings),inside=w?union(parts.map(p=>({...p,start:Math.max(w.start,p.start),end:Math.min(w.end,p.end)})).filter(p=>p.end>p.start)):0;busy+=hours;overlap+=parts.reduce((n,p)=>n+partHours(p),0)-hours;outside+=hours-inside;excess+=Math.max(0,hours-(w?w.end-w.start:0));}
 const capacity=plannerCapacity([person],from,to,data.settings).hours;return {busy,overlap,outside,excess,capacity,free:Math.max(0,capacity-(busy-outside)),percent:capacity?busy/capacity*100:null,work:rows.filter(p=>p.kind==='work').reduce((n,p)=>n+partHours(p),0),road:rows.filter(p=>p.kind==='road').reduce((n,p)=>n+partHours(p),0),office:rows.filter(p=>p.kind==='event').reduce((n,p)=>n+partHours(p),0)};
}
export function plannerDayFrame(date,data,actor,facts=[],view={}){
  const personal=actor.role==='engineer';
  if(!personal&&!view.hideOffHours)return {start:0,end:24,span:24,closed:false};
  const people=personal?[actor.id]:(view.people||[...new Set(plannerAssignments(data).map(p=>p.person))]);
  // День отсутствия показывает обычные часы: на них — штриховка с причиной.
  const windows=people.map(id=>dayWindow(id,date,data.settings)||(data.settings?.staffDay?.[id+'|'+date]?.absence?plannerNormalWindow(id,date,data.settings):null)).filter(Boolean),rows=plannerAssignments(data).filter(p=>p.date===date&&people.includes(p.person)),actual=facts.filter(f=>f.date===date&&f.people.some(id=>people.includes(id)));
  // Keep every booking and measurement in the selected columns, even outside a shift.
  const starts=[...windows.map(w=>w.start),...rows.map(p=>p.start),...actual.map(p=>p.start)],ends=[...windows.map(w=>w.ceiling),...rows.map(p=>p.end),...actual.map(p=>p.end)];
  if(!starts.length)return {start:0,end:24,span:24,closed:true};
  const start=Math.max(0,Math.floor(Math.min(...starts)*4)/4),end=Math.min(24,Math.ceil(Math.max(...ends)*4)/4),frame={start,end,span:Math.max(.25,end-start),closed:false};
  // A personal override changes that window, not the zoom of every other column/day.
  if(!personal)frame.scaleSpan=Math.max(.25,Number(data.settings.dayEnd??16)+Number(data.settings.toleranceH??0)-Number(data.settings.dayStart??7));
  return frame;
}
export function plannerWorkDayValues({start,end,tolerance,closed=false,propose=false}){
 if(closed)return {start:0,end:0,tolerance:0};
 if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end>24||end<=start||start*4%1||end*4%1||!Number.isFinite(tolerance)||tolerance<0||tolerance>8||tolerance*4%1||!propose&&end+tolerance>24)throw Error('Укажите корректное рабочее время с шагом 15 минут.');
 return {start,end,tolerance};
}
export const plannerWorkDayFields=['start_h','end_h','tol_h','proposed_end_h','proposed_by','proposed_at'];
// Отсутствие возвращается вместе с часами дня; строки старой схемы (до миграции отсутствия) этих полей не имеют.
export const plannerAbsenceFields=['absence','absence_prev','proposed_absence'];
export function plannerWorkDayReceipt(row){
 const receipt=Object.fromEntries(plannerWorkDayFields.map(k=>[k,row?.[k]??null]));
 if(row&&plannerAbsenceFields.some(k=>k in row))for(const k of plannerAbsenceFields)receipt[k]=row[k]??null;
 return receipt;
}
export function plannerWorkWindowChange(window,boundary,value){
  if(!window||!Number.isFinite(value))throw Error('Рабочее окно недоступно.');
  if(boundary==='start'){
    const length=window.end-window.start,max=Math.max(0,24-length-window.tol),start=Math.max(0,Math.min(max,plannerSnap(value)));
    return {start,end:start+length,tolerance:window.tol};
  }
  if(boundary==='tolerance')return {start:window.start,end:window.end,tolerance:Math.max(0,Math.min(8,24-window.end,plannerSnap(value)-window.end))};
  throw Error('Неизвестная граница рабочего дня.');
}

export function plannerGeometry(part,frame,pxPerHour){return {top:(part.start-frame.start)*pxPerHour,height:Math.max(1,(part.end-part.start)*pxPerHour)};}

export function splitPlannerPart(group,partId,cut,newId){
  const result={...clone(group),manual:true},index=result.parts.findIndex(p=>p.id===partId),part=result.parts[index];
  if(group.manual===false&&result.parts.length>1)for(const p of result.parts)p.carry_root=result.parts[0].id;
  if(!part||!Number.isFinite(cut)||Math.abs(cut*4-Math.round(cut*4))>1e-7||cut<part.start+.25||cut>part.end-.25)throw Error('Разрез должен оставить с каждой стороны хотя бы 15 минут.');
  result.parts.splice(index,1,{...part,end:cut},{...part,id:newId,start:cut,offset:part.offset+cut-part.start});
  if(part.carry_root){const offset=part.offset+cut-part.start;for(const p of result.parts)if(p.carry_root===part.carry_root)p.carry_root=p.offset<offset-1e-8?part.carry_root:newId;}
  return result;
}
export function plannerPartChain(group,partId){
 const part=group.parts.find(p=>p.id===partId);if(!part)throw Error('Участок не найден.');
 return (group.manual===false?group.parts:part.carry_root?group.parts.filter(p=>p.carry_root===part.carry_root):[part]).slice().sort((a,b)=>a.offset-b.offset);
}
function plannerCarryStart(people,date,clock,before,settings){
 let window;
 for(let guard=0;guard<400;guard++,date=plannerDate(date,1),clock=0){window=plannerJointWindow(people,date,settings);if(window&&clock<window.ceiling-1e-8){clock=Math.max(clock,window.start);break;}window=null;}
 if(!window)throw Error('Не найден общий рабочий день команды.');
 for(let guard=0;guard<400;guard++){
  const room=clock-window.start;if(before<=room+1e-8)return {date,start:plannerSnap(clock-before)};
  before-=room;window=null;
  for(let skipped=0;skipped<400;skipped++){date=plannerDate(date,-1);window=plannerJointWindow(people,date,settings);if(window)break;}
  if(!window)break;clock=window.ceiling;
 }
 throw Error('Не удалось найти начало переносимой части в рабочем календаре.');
}
export function movePlannerPart(group,partId,date,start,settings){
  const result={...clone(group),manual:true},index=result.parts.findIndex(p=>p.id===partId),part=result.parts[index];if(!part)throw Error('Участок не найден.');
  let length=partHours(part);
  // Without calendar context this remains a clock translation for geometry callers.
  if(!settings){Object.assign(part,{date,start,end:start+length});return result;}
  if(!Number.isFinite(start)||start<0||start>24||plannerDate(date)!==date||!(length>0))throw Error('Укажите корректные дату и время переноса.');
  if(!group.people.length)throw Error('Для переноса по рабочим часам нужна назначенная команда.');
  const chain=plannerPartChain(group,partId).map(p=>result.parts.find(q=>q.id===p.id)),first=chain[0],moving=new Set(chain.map(p=>p.id));length=groupHours({parts:chain});
  const crew=plannerPartPeople(group,first);
  ({date,start}=plannerCarryStart(crew,date,start,part.offset-first.offset,settings));
  const round=value=>Math.round(value*1e8)/1e8,parts=[],ids=new Set(result.parts.filter(p=>!moving.has(p.id)).map(p=>p.id));let left=length,used=0,clock=start;
  for(let guard=0;left>1e-8&&guard<400;guard++,date=plannerDate(date,1),clock=0){
    const window=plannerJointWindow(crew,date,settings);if(!window)continue;
    clock=Math.max(window.start,clock);const room=round(window.ceiling-clock);if(room<=1e-8)continue;
    let take=Math.min(left,room);
    // Preserve minute-precision durations while respecting the RPC's 15-minute minimum for new fragments.
    if(left-take>1e-8&&left-take<PLANNER_STEP)take=round(left-PLANNER_STEP);
    if(take<PLANNER_STEP-1e-8&&(parts.length||Math.abs(take-partHours(first))>1e-8))continue;
    let id=first.id;if(parts.length){const base=first.id.slice(0,120)+':carry:'+round(used);id=base;for(let suffix=2;ids.has(id);suffix++)id=base+':'+suffix;}
    ids.add(id);parts.push({...first,id,date,start:clock,end:round(clock+take),offset:round(first.offset+used),carry_root:first.carry_root||first.id});used=round(used+take);left=round(length-used);
  }
  if(left>1e-8)throw Error(crew.length<group.people.length?'Не удалось найти достаточно рабочих часов у тех, кто делает эту часть, в ближайшие 400 дней.':'Не удалось найти достаточно общих рабочих часов команды в ближайшие 400 дней.');
  result.parts=result.parts.filter(p=>!moving.has(p.id)).concat(parts).sort((a,b)=>a.offset-b.offset);return result;
}
export function joinPlannerParts(group,aId,bId,settings){
  const result={...clone(group),manual:true},a=result.parts.find(p=>p.id===aId),b=result.parts.find(p=>p.id===bId);if(!a||!b||a===b)throw Error('Выберите две части одного исходного бруска.');
  const team=part=>[...plannerPartPeople(group,part)].sort().join();if(team(a)!==team(b))throw Error('Эти части делают разные люди — сначала передайте их одному составу.');
  if(settings){
   const left=plannerPartChain(group,aId),right=plannerPartChain(group,bId);if(left.some(p=>right.some(q=>p.id===q.id)))return clone(group);
   const [first,last]=left[0].offset<right[0].offset?[left,right]:[right,left],hours=groupHours({parts:first}),firstPart=first[0];
   if(Math.abs(firstPart.offset+hours-last[0].offset)>1e-7)throw Error('Можно сцепить только соседние части.');
   const anchor=plannerCarryStart(plannerPartPeople(group,firstPart),b.date,b.start,b.offset-firstPart.offset,settings),removed=new Set([...first,...last].map(p=>p.id));
   const joined={...firstPart,date:anchor.date,start:anchor.start,end:anchor.start+hours+groupHours({parts:last}),carry_root:firstPart.id};
   result.parts=result.parts.filter(p=>!removed.has(p.id)).concat(joined).sort((p,q)=>p.offset-q.offset);
   return movePlannerPart(result,joined.id,joined.date,joined.start,settings);
  }
  const [first,last]=a.offset<b.offset?[a,b]:[b,a];if(Math.abs(first.offset+partHours(first)-last.offset)>1e-7)throw Error('Можно сцепить только соседние части.');
  // Preserve the target half's clock. Joining an untouched split restores its original span.
  let start=b===last?b.start-partHours(first):b.start;
  if(b.date!==first.date||Math.abs(start-first.start)>1e-7)start=plannerSnap(start);
  const joined={...first,date:b.date,start,end:start+partHours(first)+partHours(last)};result.parts=result.parts.filter(p=>p!==first&&p!==last);result.parts.push(joined);result.parts.sort((p,q)=>p.offset-q.offset);return result;
}
// One logical selection can contain work, road and deliberately split pieces.
export function plannerSelectionParts(groups,selection){
 const result=[],seen=new Set();
 for(const pick of selection){const group=groups.find(g=>g.source_key===(pick.source_key||pick.key)),part=group?.parts.find(p=>p.id===(pick.part_id||pick.part));if(!part)continue;const chain=plannerPartChain(group,part.id),root=chain[0],key=group.source_key+'|'+root.id;if(seen.has(key))continue;seen.add(key);result.push({group,part:root,chain});}
 return result.sort((a,b)=>plannerStamp(a.part)-plannerStamp(b.part)||a.part.offset-b.part.offset);
}
export function movePlannerSelection(groups,selection,anchor,date,start,settings){
 const entries=plannerSelectionParts(groups,selection),source=groups.find(g=>g.source_key===anchor.source_key),part=source?.parts.find(p=>p.id===anchor.part_id);if(!entries.length||!part)throw Error('Выберите переносимые бруски.');
 const delta=(dayMs(date)-dayMs(part.date))/3600000+start-part.start,changed=new Map(),placed=[];
 for(const entry of entries){const base=changed.get(entry.group.source_key)||entry.group,stamp=plannerStamp(entry.part)+delta,day=dayIso(Math.floor(stamp/24)*86400000),clock=plannerSnap(stamp-Math.floor(stamp/24)*24);let moved=movePlannerPart(base,entry.part.id,day,clock,settings);
  // Carrying an earlier selected part may consume the next working morning.
  // Keep selected neighbours in order for their shared engineers.
  const prior=placed.filter(x=>x.people.some(id=>base.people.includes(id))).flatMap(x=>x.parts),chain=plannerPartChain(moved,entry.part.id),last=prior.sort((a,b)=>plannerStamp(a)+partHours(a)-plannerStamp(b)-partHours(b)).at(-1);
  if(last&&plannerStamp(chain[0])<plannerStamp(last)+partHours(last)-1e-7)moved=movePlannerPart(base,entry.part.id,last.date,last.end,settings);
  placed.push({people:base.people,parts:plannerPartChain(moved,entry.part.id)});
  changed.set(base.source_key,moved);
 }
 return [...changed.values()];
}
export function resetPlannerTrip(groups,tripId){const selected=groups.filter(g=>g.trip_id===tripId&&!g.booking);if(!selected.length)throw Error('В выезде нет плановых брусков.');return selected.map(g=>({...clone(g),parts:clone(g.trip_auto_parts||g.auto_parts),people:clone(g.auto_people),manual:false,stale:false,reset_trip:true,clock_reset:true}));}
export function shiftPlannerTrip(groups,tripId,days,hours=0){return groups.filter(g=>g.trip_id===tripId&&!g.booking).map(g=>({...clone(g),manual:true,parts:g.parts.map(p=>({...p,date:plannerDate(p.date,days),start:p.start+hours,end:p.end+hours}))}));}
export function plannerChangeIssue(changes,data,actor){
  const changed=new Map(changes.map(g=>[g.source_key,g]));
  for(const group of changes){const old=data.groups.find(g=>g.source_key===group.source_key),issue=plannerEditIssue(group,data,actor);if(issue)return issue;
    // Событие растягивается и меняет состав: его остальные правила — в core/planner-events.js.
    if(group.kind==='event')continue;
    if(old&&Math.abs(groupHours(old)-groupHours(group))>1e-6)return 'Общая длительность исходного бруска должна сохраниться.';
    let offset=0,previous=null;const ids=new Set();
    for(const p of [...group.parts].sort((a,b)=>a.offset-b.offset)){
      const original=old?.parts.find(q=>q.id===p.id),sameStart=original&&original.date===p.date&&Math.abs(original.start-p.start)<1e-7;
      if(!/^\d{4}-\d{2}-\d{2}$/.test(p.date||'')||plannerDate(p.date)!==p.date||!Number.isFinite(p.start)||!Number.isFinite(p.end)||p.start<0||p.end>24||partHours(p)<=0||partHours(p)<.25&&!original||!sameStart&&Math.abs(p.start*4-Math.round(p.start*4))>1e-7||ids.has(p.id))return 'Укажите корректные дату и время с шагом 15 минут в пределах суток.';
      if(Math.abs(p.offset-offset)>1e-6)return 'Нарушен порядок частей бруска.';
      if(previous&&plannerStamp(p)<plannerStamp(previous)+partHours(previous)-1e-7)return 'Продолжение должно идти после предыдущей части.';
      ids.add(p.id);offset+=partHours(p);previous=p;
    }
  }
  const next=data.groups.map(g=>changed.get(g.source_key)||g),parts=next.flatMap(g=>g.parts.map(p=>({...p,group:g})));
  // Пересечение с событием не запрещено, как и на сервере: его покажет «Требует решения».
  for(const g of changes)for(const p of g.parts){if(g.kind==='event')continue;const mine=plannerPartPeople(g,p),conflict=parts.find(q=>q.group.source_key!==g.source_key&&q.group.kind!=='event'&&intersects(p,q)&&mine.some(id=>plannerPartPeople(q.group,q).includes(id)));if(conflict)return 'В это время у участника уже есть работа или дорога. Учитываются и скрытые назначения.';}
  return '';
}

const dateFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
export function plannerLocalTime(value){const parts=Object.fromEntries(dateFormatter.formatToParts(new Date(value)).map(p=>[p.type,p.value]));return {date:`${parts.year}-${parts.month}-${parts.day}`,hour:+parts.hour+(+parts.minute)/60+(+parts.second)/3600};}
function localMidnight(date){let time=dayMs(date);for(let i=0;i<4;i++){const local=plannerLocalTime(time),difference=dayMs(local.date)-dayMs(date)+local.hour*3600000;if(Math.abs(difference)<1)return time;time-=difference;}return time;}
export function splitPlannerFact(from,to){
  let start=Date.parse(from),end=Date.parse(to);if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return [];
  const rows=[];for(let guard=0;start<end&&guard<400;guard++){const local=plannerLocalTime(start),midnight=localMidnight(plannerDate(local.date,1)),finish=Math.min(end,midnight),last=finish===midnight?24:plannerLocalTime(finish).hour;
    if(finish<=start)break;
    // Retain UTC endpoints and real elapsed minutes across DST; clock geometry is a projection.
    rows.push({date:local.date,start:local.hour,end:last>local.hour?last:Math.min(24,local.hour+(finish-start)/3600000),from:new Date(start).toISOString(),to:new Date(finish).toISOString(),minutes:(finish-start)/60000});start=finish;
  }return rows;
}
export function plannerFacts(data){
  const facts=[],trips=byId(data.trips),add=(id,tripId,kind,from,to,source,people,extra={})=>{
    const trip=trips.get(tripId);if(!trip||trip.status==='cancelled')return;
    for(const part of splitPlannerFact(from,to))facts.push({...part,id:`${id}:${part.from}:${part.to}`,source_id:id,trip_id:tripId,kind,source,people:[...new Set(people)],...extra});
  };
  for(const stay of data.stays){if(stay.status==='rejected')continue;const trip=trips.get(stay.trip_id);if(!trip)continue;const people=['snapshot','manager'].includes(stay.crew_source)?stay.crew_ids||[]:uniquePeople(trip),evidence=stay.presence_evidence,extra={stay_id:stay.id,confirmed:stay.status==='approved',order_id:stay.service_order_id||null,crew_known:['snapshot','manager'].includes(stay.crew_source)};
    if(evidence){for(const [i,p] of (evidence.gps_intervals||[]).entries())add(`${stay.id}:gps:${i}`,stay.trip_id,'stop',p.from,p.to,'gps',people,extra);
      for(const [i,p] of (evidence.recovery_parts||[]).entries()){const raw=stay.recovery_acceptance?.[p.key],approved=raw==null?NaN:Number(raw),end=Date.parse(p.to),start=Date.parse(p.from),accepted=Number.isFinite(approved)&&approved>=0?Math.min(end-start,approved*60000):null;const from=accepted!=null&&p.side==='before'?new Date(end-accepted).toISOString():p.from,to=accepted!=null&&p.side!=='before'?new Date(start+accepted).toISOString():p.to;add(`${stay.id}:estimated:${i}`,stay.trip_id,'stop',from,to,'estimated',people,{...extra,confirmed:extra.confirmed&&accepted!=null});}
    }else add(stay.id,stay.trip_id,'stop',stay.stay_from,stay.stay_to,'gps',people,extra);
  }
  for(const track of data.tracks){const trip=trips.get(track.trip_id);if(!trip)continue;
    const content=track.data||track,people=uniquePeople(trip),stays=data.stays.filter(s=>s.trip_id===trip.id&&s.status!=='rejected');
    const motion=content.presence?.usable?roadPresence(trip,content,stays).motion_intervals:[],blocked=stays.map(s=>[Date.parse(s.stay_from),Date.parse(s.stay_to)]).filter(([a,b])=>Number.isFinite(a)&&b>a);
    const addRoad=(p,i,measured)=>{let intervals=[[Date.parse(p.from??p.fromTs),Date.parse(p.to??p.toTs)]];for(const [a,b] of blocked)intervals=intervals.flatMap(([x,y])=>y<=a||x>=b?[[x,y]]:[[x,Math.min(y,a)],[Math.max(x,b),y]].filter(([u,v])=>v>u));for(const [a,b] of intervals)if(Number.isFinite(a)&&b>a){add(`${track.trip_id}:road:${i}`,track.trip_id,'road',new Date(a).toISOString(),new Date(b).toISOString(),measured?'gps':'estimated',people,{confirmed:false,crew_known:false,track_kind:measured?'track':p.kind==='line'?'line':'road'});blocked.push([a,b]);}};
    if(motion?.length)motion.forEach((p,i)=>addRoad(p,i,p.source==='gps'));
    else (content.segments||[]).filter(p=>['track','road','line'].includes(p.kind)&&Number(p.km)>0).forEach((p,i)=>addRoad(p,i,p.kind==='track'));
  }
  return facts.sort((a,b)=>a.date.localeCompare(b.date)||a.start-b.start);
}
