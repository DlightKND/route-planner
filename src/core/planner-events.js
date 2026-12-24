import {plannerDate} from './planner-workspace.js';
import {dayWindow} from './schedule.js';

// События графика: время людей вне выездов. В данных графика событие — группа kind 'event'
// с одной частью на одну дату и ключом 'event:<id>'; так его двигают, отменяют и проверяют на пересечения,
// как бруски заданий. Пересечение с работой не запрещено: оно попадает в «Требует решения».
export const PLANNER_EVENT_KINDS={office:'Офис',meeting:'Совещание',training:'Обучение',warehouse:'Склад',absence:'Отсутствие'};
export const PLANNER_EVENT_TITLES={office:'Офисная работа',meeting:'Совещание',training:'Обучение',warehouse:'Работа на складе',absence:'Отсутствие'};
export const PLANNER_EVENT_STEP=.25;
export const isPlannerEvent=group=>group?.kind==='event';
export const plannerEventKey=id=>'event:'+id;
// «Отсутствие» в карточке события открывает карточку отсутствия (этап 2): администратор отмечает его,
// инженер — запрашивает себе. Само событие такого типа больше не создаётся.
export const plannerEventKinds=()=>Object.keys(PLANNER_EVENT_KINDS);
const quarter=value=>Math.abs(value*4-Math.round(value*4))<1e-7;
export const plannerEventSnap=value=>Math.round(value*4)/4;

export function plannerEventGroup({id,kind='office',title='',people=[],date,start,end,job_id=null,note=null,created_by=null,revision=0}){
 return {source_key:plannerEventKey(id),kind:'event',event_id:id,order_id:null,trip_id:null,people:[...new Set(people)],revision,manual:true,
  parts:[{id:'event',date,start,end,offset:0}],event:{kind,title:title||PLANNER_EVENT_TITLES[kind]||'Событие',job_id,note,created_by}};
}
export const plannerEventTitle=group=>group?.event?.title||PLANNER_EVENT_TITLES[group?.event?.kind]||'Событие';
const clone=value=>JSON.parse(JSON.stringify(value));
const part=group=>group.parts[0];

// Перенос события — просто другое время и дата: длительность та же, рабочие часы его не переносят, сутки оно не покидает.
export function plannerEventMoved(group,date,start){
 const old=part(group),length=old.end-old.start,from=Math.max(0,Math.min(24-length,plannerEventSnap(start)));
 return {...clone(group),manual:true,parts:[{...clone(old),id:old.id||'event',date,start:from,end:from+length,offset:0}]};
}
// Край события: шаг 15 минут, не короче 15 минут, в пределах суток.
export function plannerEventResized(group,edge,value){
 const old=part(group),time=plannerEventSnap(value);
 const start=edge==='start'?Math.max(0,Math.min(old.end-PLANNER_EVENT_STEP,time)):old.start,end=edge==='end'?Math.min(24,Math.max(old.start+PLANNER_EVENT_STEP,time)):old.end;
 return {...clone(group),parts:[{...clone(old),start,end}]};
}
// Копия — новое событие с теми же полями; автор — тот, кто копирует.
export function plannerEventCopy(group,{id,date,start,people,created_by=null}){
 const old=part(group),length=old.end-old.start,from=Math.max(0,Math.min(24-length,plannerEventSnap(start??old.start)));
 return plannerEventGroup({id,kind:group.event?.kind,title:plannerEventTitle(group),people:people||group.people,date:date||old.date,start:from,end:from+length,job_id:group.event?.job_id||null,note:group.event?.note||null,created_by});
}

// Админ правит всё; остальные — только своё событие, где участник один — он сам.
export function plannerEventCanManage(group,actor){
 if(!actor?.id||actor.active===false)return false;
 if(actor.role==='admin')return true;
 if(!group)return true;
 return (group.people||[]).length===1&&group.people[0]===actor.id&&(group.event?.created_by==null||group.event.created_by===actor.id);
}
export const plannerEventCanCreate=(actor,person)=>!!actor?.id&&actor.active!==false&&(actor.role==='admin'||person===actor.id);

// Та же проверка, что на сервере, до отправки: понятная причина вместо отказа сервера.
export function plannerEventIssue(change,data,actor){
 const old=data.groups.find(g=>g.source_key===change.source_key);
 if(old&&!plannerEventCanManage(old,actor))return 'Изменять это событие может администратор или автор.';
 if(change.delete)return old?'':'Событие уже удалено.';
 const fields={...(old?.event||{}),...(change.event||{})};
 if(!PLANNER_EVENT_KINDS[fields.kind])return 'Укажите тип события.';
 // Новое отсутствие — не событие, а закрытые дни (карточка отсутствия); прежнее событие-отсутствие правит администратор.
 if(fields.kind==='absence'&&(!old||actor.role!=='admin'))return old?'Отсутствие отмечает администратор.':'Отсутствие отмечается своей карточкой: дни и причина.';
 if(!String(fields.title||'').trim())return 'Укажите название события.';
 if(String(fields.title).trim().length>200)return 'Название события — до 200 знаков.';
 const people=change.people||[];
 if(!people.length)return 'Укажите участников события.';
 if(new Set(people).size!==people.length)return 'Участник повторяется.';
 if(actor.role!=='admin'&&(people.length!==1||people[0]!==actor.id))return 'Событие можно поставить только себе.';
 const [part,...rest]=change.parts||[];
 if(!part||rest.length)return 'У события одна часть на одну дату.';
 if(!/^\d{4}-\d{2}-\d{2}$/.test(part.date||'')||plannerDate(part.date)!==part.date||!Number.isFinite(part.start)||!Number.isFinite(part.end)||part.start<0||part.end>24||part.end-part.start<PLANNER_EVENT_STEP-1e-9||!quarter(part.start)||!quarter(part.end))
  return 'Время события — с шагом 15 минут в пределах суток, не короче 15 минут.';
 return '';
}

// Занятость людей в интервале: работа, дорога и другие события (кроме самого события).
export function plannerBusyRows(data,people,date,start,end,except=null){
 const wanted=new Set(people),rows=[];
 for(const group of data.groups||[]){
  if(group.source_key===except)continue;
  for(const part of group.parts||[]){
   if(part.date!==date||!(part.start<end-1e-7&&start<part.end-1e-7))continue;
   for(const person of new Set(group.people||[]))if(wanted.has(person))rows.push({person,group,part,from:Math.max(start,part.start),to:Math.min(end,part.end)});
  }
 }
 return rows.sort((a,b)=>a.from-b.from||String(a.person).localeCompare(String(b.person)));
}

// Ближайшее общее свободное окно той же длины в рабочих часах всех участников: с `from` этого дня и до `days` дней вперёд.
export function plannerFreeWindow(data,people,date,length,{from=0,except=null,days=14}={}){
 if(!people.length||!(length>0))return null;
 for(let i=0,day=date;i<days;i++,day=plannerDate(day,1)){
  const windows=people.map(id=>dayWindow(id,day,data.settings));if(windows.some(w=>!w))continue;
  const limit=Math.min(...windows.map(w=>w.end));let start=Math.ceil(Math.max(...windows.map(w=>w.start),i?0:from)*4-1e-7)/4;
  const busy=plannerBusyRows(data,people,day,0,24,except).map(r=>[r.from,r.to]).sort((a,b)=>a[0]-b[0]);
  for(const [a,b] of busy){if(a>=start+length-1e-7)break;if(b>start)start=Math.ceil(b*4-1e-7)/4;}
  if(start+length<=limit+1e-7)return {date:day,start,end:start+length};
 }
 return null;
}

// Ближайшее к выбранному времени общее свободное окно той же длины в рабочих часах участников:
// сначала в тот же день (до или после), затем в следующие дни.
export function plannerNearestFreeWindow(data,people,date,start,length,except=null){
 if(!people.length||!(length>0))return null;
 const windows=people.map(id=>dayWindow(id,date,data.settings));
 if(windows.every(Boolean)){
  const from=Math.ceil(Math.max(...windows.map(w=>w.start))*4-1e-7)/4,to=Math.floor(Math.min(...windows.map(w=>w.end))*4+1e-7)/4,busy=[];
  for(const row of plannerBusyRows(data,people,date,0,24,except).sort((a,b)=>a.from-b.from)){const last=busy.at(-1);if(last&&row.from<=last[1]+1e-7)last[1]=Math.max(last[1],row.to);else busy.push([row.from,row.to]);}
  let best=null,cursor=from;
  for(const [a,b] of [...busy,[to,to]]){
   const gapEnd=Math.min(a,to),low=Math.ceil(cursor*4-1e-7)/4,high=Math.floor((gapEnd-length)*4+1e-7)/4;
   if(high>=low-1e-7){const at=Math.max(low,Math.min(high,plannerEventSnap(start)));if(!best||Math.abs(at-start)<Math.abs(best.start-start))best={date,start:at,end:at+length};}
   cursor=Math.max(cursor,b);if(cursor>=to)break;
  }
  if(best)return best;
 }
 return plannerFreeWindow(data,people,plannerDate(date,1),length,{except,days:13});
}

// Копия события: тот же человек и время на следующий день, где у людей есть рабочий день (до двух недель вперёд).
export function plannerEventCopyDate(data,group){
 const part=group.parts[0];
 for(let i=1,day=plannerDate(part.date,1);i<=14;i++,day=plannerDate(day,1))if(group.people.every(id=>dayWindow(id,day,data.settings)))return day;
 return plannerDate(part.date,1);
}
