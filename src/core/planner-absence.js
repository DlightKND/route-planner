import {dayWindow} from './schedule.js';
import {approvalFor} from './planner-overtime.js';
import {plannerDate,plannerClock,plannerCapacity,plannerNormalWindow,plannerPartPeople} from './planner-workspace.js';
export {plannerNormalWindow};

// Отсутствие (этап 2, п. 24 и 28): рабочий день человека, закрытый с причиной (staff_day.absence),
// или конец дня раньше обычного — «отсутствие с 12:00». Обычные часы такого дня хранятся
// в absence_prev; по ним рисуется штриховка и считается, на сколько уменьшился фонд.
// Запрос инженера — proposed_absence (и proposed_end_h для запроса «с часа»): окно не меняется,
// пока администратор его не подтвердит. Сохраняет всё public.planner_absence_apply.
export const PLANNER_ABSENCE_REASONS={vacation:'Отпуск',sick:'Больничный',dayoff:'Отгул',other:'Другое'};
export const plannerAbsenceLabel=reason=>PLANNER_ABSENCE_REASONS[reason]||'Отсутствие';
export const PLANNER_ABSENCE_MAX_DAYS=93;
const rowOf=(person,date,settings)=>settings?.staffDay?.[person+'|'+date]||null;
const dayLabel=iso=>iso?`${iso.slice(8,10)}.${iso.slice(5,7)}`:'';
export const plannerAbsenceRange=(from,to)=>from===to?dayLabel(from):from.slice(0,7)===to.slice(0,7)?`${Number(from.slice(8,10))}–${Number(to.slice(8,10))}.${to.slice(5,7)}`:`${dayLabel(from)}–${dayLabel(to)}`;
const form=(n,[one,few,many])=>{const a=n%10,b=n%100;return a===1&&b!==11?one:a>=2&&a<=4&&(b<12||b>14)?few:many;};
export const plannerWorkDays=n=>n+' '+form(n,['рабочий день','рабочих дня','рабочих дней']);

// Отсутствие человека в этот день: причина, отсутствующая часть дня и сколько часов фонда ушло.
// requested — пока только запрос; partial — отсутствие с часа, до него день рабочий.
export function plannerAbsenceDay(person,date,settings){
 const row=rowOf(person,date,settings),reason=row?.absence||row?.proposed_absence;if(!reason)return null;
 const requested=!row.absence,shift=plannerNormalWindow(person,date,settings);
 // Даты отпуска сохраняются и в общем выходном. В нулевом фонде вычитать нечего.
 const base=row.absence_prev||row;
 const normal=shift||(base.end_h>base.start_h?{start:Number(base.start_h),end:Number(base.end_h)}:
  {start:Number(settings.dayStart??7),end:Number(settings.dayEnd??16)});
 const cut=requested?row.proposed_end_h:(Number(row.end_h)>Number(row.start_h)?row.end_h:null);
 const from=cut==null?normal.start:Math.max(normal.start,Number(cut));
 const lost=requested||!shift?0:Math.max(0,normal.end-from);
 return {person,date,reason,requested,from,to:normal.end,partial:cut!=null,working:!!shift,lost,normal,by:requested?row.proposed_by||null:null};
}

// Отсутствия за период одним куском на человека: подряд идущие дни с той же причиной и в том же состоянии.
// Нерабочие дни между ними (выходные) кусок не разрывают. id — «absence:<человек>:<первый день>».
export function plannerAbsences(settings,people,from,to){
 const result=[];
 for(const person of people){
  let current=null;
  for(let date=from;date<=to;date=plannerDate(date,1)){
   const day=plannerAbsenceDay(person,date,settings);
   if(!day){if(current&&dayWindow(person,date,settings)){result.push(current);current=null;}continue;}
   if(current&&current.reason===day.reason&&current.requested===day.requested&&!current.days.at(-1).partial&&!day.partial){current.days.push(day);current.to=date;current.lost+=day.lost;continue;}
   if(current)result.push(current);
   current={id:'absence:'+person+':'+date,person,from:date,to:date,reason:day.reason,requested:day.requested,days:[day],lost:day.lost,by:day.by};
  }
  if(current)result.push(current);
 }
 return result.map(a=>({...a,working:a.days.filter(d=>d.working).length,partial:a.days.length===1&&a.days[0].partial?a.days[0].from:null}));
}
export const plannerAbsenceById=(settings,people,from,to,id)=>plannerAbsences(settings,people,from,to).find(a=>a.id===id)||null;
export function plannerAbsenceTitle(absence,personName=''){
 const what=plannerAbsenceLabel(absence.reason),when=absence.partial!=null?`${dayLabel(absence.from)} с ${plannerClock(absence.partial)}`:plannerAbsenceRange(absence.from,absence.to);
 return [absence.requested?'Запрос: '+what.toLowerCase():what,personName,when].filter(Boolean).join(' · ');
}

// Часы фонда, которые забрало отсутствие (только подтверждённое): для «Фонд 27 ч = 36 ч − отсутствие 9 ч».
export function plannerAbsenceHours(settings,people,from,to){
 let total=0;const byPerson=new Map();
 for(const person of people)for(let date=from;date<=to;date=plannerDate(date,1)){
  const day=plannerAbsenceDay(person,date,settings);if(!day||day.requested||!day.lost)continue;
  total+=day.lost;byPerson.set(person,(byPerson.get(person)||0)+day.lost);
 }
 return {total,byPerson};
}

// Что попадёт под отсутствие: бруски человека в эти дни, начиная с часа отсутствия.
export function plannerAbsenceOverlaps(data,{person,from,to,from_h=null}){
 const seen=new Map();
 for(const group of data.groups||[]){
  if(!(group.people||[]).includes(person))continue;
  for(const part of group.parts||[]){
   if(part.date<from||part.date>to||from_h!=null&&part.end<=from_h+1e-9)continue;
   if(!plannerPartPeople(group,part).includes(person))continue;
   const start=Math.max(part.start,from_h??0);
   let covered=start;
   for(const a of approvalFor(group,part,person,data.settings).sort((a,b)=>a.start-b.start)){
    if(a.start<=covered+1e-7)covered=Math.max(covered,a.end);
   }
   if(covered>=part.end-1e-7)continue;
   if(!seen.has(group.source_key))seen.set(group.source_key,{group,dates:new Set()});
   seen.get(group.source_key).dates.add(part.date);
  }
 }
 return [...seen.values()].map(({group,dates})=>({group,dates:[...dates].sort()}));
}

// Черновик отсутствия перед сохранением: { person, from, to, reason, from_h } — ошибка или null.
export function plannerAbsenceIssue(draft,data,actor){
 if(!draft?.person)return 'Укажите сотрудника.';
 if(actor?.role!=='admin'&&draft.person!==actor?.id)return 'Себе можно только запросить отсутствие; другим его отмечает администратор.';
 if(!PLANNER_ABSENCE_REASONS[draft.reason])return 'Укажите причину отсутствия.';
 if(!/^\d{4}-\d{2}-\d{2}$/.test(draft.from||'')||!/^\d{4}-\d{2}-\d{2}$/.test(draft.to||''))return 'Укажите даты отсутствия.';
 if(draft.to<draft.from)return 'Дата окончания не может быть раньше начала.';
 let days=0,working=0;for(let date=draft.from;date<=draft.to;date=plannerDate(date,1)){days++;if(plannerNormalWindow(draft.person,date,data.settings))working++;if(days>PLANNER_ABSENCE_MAX_DAYS)return 'Отсутствие — не длиннее 93 дней.';}
 if(!working&&draft.from_h!=null)return 'В эти дни у сотрудника нет рабочих часов.';
 if(draft.from_h!=null){
  if(draft.from!==draft.to)return 'Отсутствие с определённого часа — только на один день.';
  const w=plannerNormalWindow(draft.person,draft.from,data.settings);
  if(!w||!(draft.from_h>w.start&&draft.from_h<w.end))return `Отсутствие должно начаться внутри рабочего дня (${plannerClock(w.start)}–${plannerClock(w.end)}).`;
 }
 return null;
}

// Сводка для карточки: рабочие дни, сколько часов фонда уйдёт и что окажется без человека.
// Фонд — за показанный период: сейчас и после отметки (уже отмеченные дни второй раз не вычитаются).
export function plannerAbsenceSummary(draft,data,period){
 const loss=(date,skipMarked)=>{
  const w=plannerNormalWindow(draft.person,date,data.settings);if(!w)return null;
  const marked=plannerAbsenceDay(draft.person,date,data.settings);
  if(skipMarked&&marked&&!marked.requested){const actual=dayWindow(draft.person,date,data.settings);return draft.from_h!=null?Math.max(0,(actual?actual.end:w.start)-Math.max(w.start,draft.from_h)):actual?actual.end-actual.start:0;}
  return draft.from_h!=null?Math.max(0,w.end-Math.max(w.start,draft.from_h)):w.end-w.start;
 };
 let working=0,lost=0,lostInPeriod=0;
 for(let date=draft.from;date<=draft.to;date=plannerDate(date,1)){
  const h=loss(date,false);if(h==null)continue;working++;lost+=h;
  if(period&&date>=period.from&&date<=period.to)lostInPeriod+=loss(date,true);
 }
 const fund=period?plannerCapacity([draft.person],period.from,period.to,data.settings).hours:null;
 return {working,lost,fund,fundAfter:fund==null?null:Math.max(0,fund-lostInPeriod),overlaps:plannerAbsenceOverlaps(data,draft)};
}
