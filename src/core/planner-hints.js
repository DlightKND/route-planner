import {plannerClock} from './planner-workspace.js';

// Подсказка «план — факт» на бруске: GPS расходится со статусом или временем задания.
// Работает на том, что уже загружено в график: стоянки выезда и статус задания.
const NOT_STARTED=new Set(['draft','assigned']);
const minutes=value=>{const m=Math.max(1,Math.round(value));return `${Math.floor(m/60)?Math.floor(m/60)+' ч ':''}${m%60?m%60+' мин':''}`.trim();};

// Стоянки этого человека у этого задания (или этого выезда, если стоянка не привязана к заданию) рядом с плановым участком.
export function plannerStaysNear(row,facts){
 return facts.filter(f=>f.kind==='stop'&&f.date===row.date&&f.people.includes(row.person)&&(f.order_id?f.order_id===row.order_id:!!row.trip_id&&f.trip_id===row.trip_id)&&f.end>row.start-1&&f.start<row.end+1);
}

// now — {date, hour} по местному времени; без него проверяется только «на объекте, а работа не начата».
export function plannerPlanHint(row,facts,now=null){
 if(row.kind!=='work'||!row.order)return null;
 const status=row.order.status,stays=plannerStaysNear(row,facts);
 if(NOT_STARTED.has(status)&&stays.length){
  const arrived=Math.min(...stays.map(f=>f.start));
  return {kind:'not-started',tone:'warning',text:`На объекте с ${plannerClock(arrived)} по GPS · работа не начата`};
 }
 // Перерасход — только у последнего участка задания: следующий участок означает, что работа продолжится по плану.
 const later=row.group?.parts?.some(p=>p.date>row.date||p.date===row.date&&p.start>=row.end);
 if(status==='in_progress'&&!later&&now?.date===row.date&&now.hour>row.end+.25){
  return {kind:'overrun',tone:'danger',text:`Идёт дольше плана на ${minutes((now.hour-row.end)*60)}`};
 }
 return null;
}
