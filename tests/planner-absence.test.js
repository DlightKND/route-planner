import {describe,it,expect} from 'vitest';
import {plannerAbsenceDay,plannerAbsences,plannerAbsenceHours,plannerAbsenceIssue,plannerAbsenceSummary,plannerAbsenceTitle,plannerNormalWindow} from '../src/core/planner-absence.js';
import {plannerCapacity,plannerDayFrame} from '../src/core/planner-workspace.js';
import {plannerGroupConflicts} from '../src/core/planner-conflicts.js';
import {plannerWindowLabel} from '../src/planner-view.js';
import {overviewQueue} from '../src/planner-overview.js';
import {loadBulletCard} from '../src/fin/stat-bullets.js';

// Отсутствие (этап 2): закрытый день с причиной, «с часа», запрос; фонд, конфликты, обзор.
const closed=(reason,prev={row:false,start_h:null,end_h:null,tol_h:null})=>({start_h:0,end_h:0,tol_h:0,absence:reason,absence_prev:prev});
const settings=(staffDay={})=>({dayStart:7,dayEnd:16,toleranceH:1,weekend:[0,6],staffDay:Object.fromEntries(Object.entries(staffDay).map(([k,v])=>[k,{engineer:k.split('|')[0],date:k.split('|')[1],...v}]))});
const admin={id:'boss',role:'admin'},ivan={id:'b',role:'engineer'};
// Среда 7.10 — пятница 9.10 и понедельник 12.10 — отпуск Ивана; суббота и воскресенье между ними — выходные.
const vacation=settings({'b|2026-10-07':closed('vacation'),'b|2026-10-08':closed('vacation'),'b|2026-10-09':closed('vacation',{row:true,start_h:8,end_h:17,tol_h:2}),'b|2026-10-12':closed('vacation'),
 'a|2026-10-06':{start_h:7,end_h:12,tol_h:0,absence:'dayoff',absence_prev:{row:false,start_h:null,end_h:null,tol_h:null}},
 'a|2026-10-14':{proposed_absence:'sick',proposed_by:'a'},'a|2026-10-15':{proposed_absence:'sick',proposed_by:'a'}});
const work=(person,date,start,end,id='o1')=>({source_key:'work:'+id+':'+person+date,kind:'work',order_id:id,trip_id:null,people:[person],parts:[{id:'p',date,start,end,offset:0}]});
const data=(groups=[],s=vacation)=>({settings:s,groups,orders:[{id:'o1',number:105,status:'assigned'},{id:'o2',number:106,status:'assigned'}],trips:[],requests:[],profiles:[{id:'a',full_name:'Анна Смирнова'},{id:'b',full_name:'Иван Коваленко'}],links:[],today:'2026-10-05'});

describe('absence days',()=>{
 it('reads a closed day, an absence from an hour and a request',()=>{
  expect(plannerAbsenceDay('b','2026-10-07',vacation.settings?vacation.settings:vacation)).toMatchObject({reason:'vacation',requested:false,from:7,to:16,partial:false,lost:9});
  expect(plannerAbsenceDay('b','2026-10-09',vacation)).toMatchObject({from:8,to:17,lost:9});
  expect(plannerNormalWindow('b','2026-10-09',vacation)).toMatchObject({start:8,end:17,ceiling:19});
  expect(plannerAbsenceDay('a','2026-10-06',vacation)).toMatchObject({reason:'dayoff',from:12,to:16,partial:true,lost:4});
  expect(plannerAbsenceDay('a','2026-10-14',vacation)).toMatchObject({reason:'sick',requested:true,from:7,lost:0,by:'a'});
  expect(plannerAbsenceDay('a','2026-10-07',vacation)).toBe(null);
 });
 it('joins the days of one absence over a weekend and keeps the others apart',()=>{
  const list=plannerAbsences(vacation,['a','b'],'2026-10-01','2026-10-31');
  expect(list.map(a=>[a.id,a.from,a.to,a.reason,a.requested,a.lost,a.partial])).toEqual([
   ['absence:a:2026-10-06','2026-10-06','2026-10-06','dayoff',false,4,12],
   ['absence:a:2026-10-14','2026-10-14','2026-10-15','sick',true,0,null],
   ['absence:b:2026-10-07','2026-10-07','2026-10-12','vacation',false,36,null]]);
  expect(plannerAbsenceTitle(list[2],'Иван Коваленко')).toBe('Отпуск · Иван Коваленко · 7–12.10');
  expect(plannerAbsenceTitle(list[0])).toBe('Отгул · 06.10 с 12:00');
  expect(plannerAbsenceTitle(list[1])).toBe('Запрос: больничный · 14–15.10');
 });
 it('takes only confirmed absence out of the fund',()=>{
  const hours=plannerAbsenceHours(vacation,['a','b'],'2026-10-05','2026-10-16');
  expect(hours.total).toBe(40);expect(hours.byPerson.get('b')).toBe(36);
  // Фонд Ивана за две недели: 10 рабочих дней по 9 ч, из них 4 дня отпуска.
  expect(plannerCapacity(['b'],'2026-10-05','2026-10-16',vacation).hours).toBe(54);
 });
 it('keeps an absent day on screen with its usual hours and names the reason',()=>{
  expect(plannerDayFrame('2026-10-07',data(),{id:'boss',role:'admin'},[],{hideOffHours:true,people:['b']})).toMatchObject({closed:false,start:7,end:17});
  expect(plannerWindowLabel('b','2026-10-07',vacation)).toBe('Отпуск');
  expect(plannerWindowLabel('a','2026-10-06',vacation)).toBe('07:00–12:00 · отгул с 12:00');
  expect(plannerWindowLabel('a','2026-10-14',vacation)).toBe('07:00–16:00 · до 17:00 · запрос: больничный');
 });
});

describe('absence before saving',()=>{
 it('explains what is wrong',()=>{
  const d=data();
  expect(plannerAbsenceIssue({person:'b',reason:'vacation',from:'2026-10-19',to:'2026-10-20'},d,admin)).toBe(null);
  expect(plannerAbsenceIssue({person:'a',reason:'vacation',from:'2026-10-19',to:'2026-10-20'},d,ivan)).toMatch(/администратор/);
  expect(plannerAbsenceIssue({person:'b',reason:'',from:'2026-10-19',to:'2026-10-20'},d,ivan)).toBe('Укажите причину отсутствия.');
  expect(plannerAbsenceIssue({person:'b',reason:'sick',from:'2026-10-20',to:'2026-10-19'},d,ivan)).toBe('Дата окончания не может быть раньше начала.');
  expect(plannerAbsenceIssue({person:'b',reason:'sick',from:'2026-10-17',to:'2026-10-18'},d,ivan)).toBeNull();
  expect(plannerAbsenceIssue({person:'b',reason:'sick',from:'2026-10-19',to:'2026-10-20',from_h:12},d,ivan)).toBe('Отсутствие с определённого часа — только на один день.');
  expect(plannerAbsenceIssue({person:'b',reason:'sick',from:'2026-10-19',to:'2026-10-19',from_h:18},d,ivan)).toBe('Отсутствие должно начаться внутри рабочего дня (07:00–16:00).');
  expect(plannerAbsenceIssue({person:'b',reason:'sick',from:'2026-01-01',to:'2026-12-31'},d,admin)).toBe('Отсутствие — не длиннее 93 дней.');
 });
 it('counts the working days, the fund for the period and the work left without the person',()=>{
  const d=data([work('b','2026-10-21',9,15,'o1'),work('b','2026-10-22',10,16,'o2'),work('a','2026-10-21',9,11,'o1')],settings());
  const summary=plannerAbsenceSummary({person:'b',from:'2026-10-21',to:'2026-10-23',reason:'vacation'},d,{from:'2026-10-19',to:'2026-10-25'});
  expect(summary).toMatchObject({working:3,lost:27,fund:45,fundAfter:18});
  expect(summary.overlaps.map(o=>[o.group.order_id,o.dates])).toEqual([['o1',['2026-10-21']],['o2',['2026-10-22']]]);
  const part=plannerAbsenceSummary({person:'b',from:'2026-10-21',to:'2026-10-21',reason:'dayoff',from_h:15.5},d,{from:'2026-10-19',to:'2026-10-25'});
  expect(part).toMatchObject({working:1,lost:.5,fundAfter:44.5});
  expect(part.overlaps).toEqual([]);
 });
});

describe('absence in the schedule',()=>{
 it('flags work on a confirmed absence, from the hour it starts; a request is not a conflict',()=>{
  const groups=[work('b','2026-10-08',9,15,'o1'),work('a','2026-10-06',9,11,'o1'),work('a','2026-10-06',13,15,'o2'),work('a','2026-10-14',9,11,'o2')],d=data(groups);
  const [vacationWork,morning,afternoon,request]=groups.map(g=>plannerGroupConflicts(g,d).filter(c=>c.type==='absence'));
  expect(vacationWork).toMatchObject([{person:'b',date:'2026-10-08',label:'Отпуск · Иван Коваленко'}]);
  expect(vacationWork[0].detail).toBe('08.10 09:00–15:00 · Иван Коваленко — отпуск. В это время стоит задание №105. Перенесите, замените человека или согласуйте сверхурочную работу.');
  expect(morning).toEqual([]);expect(afternoon).toHaveLength(1);expect(afternoon[0].detail).toContain('отгул с 12:00');expect(request).toEqual([]);
 });
 it('puts the work on an absence and the requests into the overview queue',()=>{
  const d=data([work('b','2026-10-08',9,15,'o1')]),rows=overviewQueue(d,{from:'2026-10-05',to:'2026-10-11'},{admin:true});
  expect(rows.find(r=>r.id==='conflict-absence')).toMatchObject({tone:'danger',title:'Работа в день отсутствия',count:1,detail:'№105 · Иван Коваленко · 08.10'});
  expect(rows.find(r=>r.id==='absence-requests')).toMatchObject({tone:'warning',title:'Запросы отсутствия',count:1,
   detail:'Анна Смирнова · больничный 14–15.10 · 2 рабочих дня',target:{pw:'absence-open',id:'absence:a:2026-10-14',person:'a',date:'2026-10-14'}});
  expect(overviewQueue(d,{from:'2026-10-05',to:'2026-10-11'},{admin:false}).find(r=>r.id==='absence-requests')).toBeUndefined();
 });
 it('says how the fund came out in the statistics',()=>{
  const card=loadBulletCard({cap:27,plan:20,fact:null,absence:{hours:9,label:'отпуск'}});
  expect(card).toContain('Фонд <b>27 ч</b> = 36 ч − отпуск 9 ч');
  expect(loadBulletCard({cap:27,plan:20,fact:null})).not.toContain('− отпуск');
 });
});
