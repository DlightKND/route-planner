import {describe,it,expect} from 'vitest';
import {stayNumbers,stayState,recordCalc,splitSentence,recordHeader,recordRecommendations,recordDays,roadKind,planHours} from '../src/fin/gps-record-model.js';

// Kyiv is UTC+3 in October.
const at=(day,hm)=>new Date(`2026-10-${day}T${hm}:00+03:00`).toISOString();
const stay=(id,day,a,b,extra={})=>({id,stay_from:at(day,a),stay_to:at(day,b),lat:50.4,lng:30.5,...extra});
const tasks=[{task_id:'t38',job_id:'j38',number:38,title:'ЛАЙФ',hours:4.967},{task_id:'t39',job_id:'j39',number:39,title:'LIV',hours:0}];
const stays=[
 stay('s1','20','08:00','10:00'),
 stay('s2','21','10:00','14:45',{presence_evidence:{gps_intervals:[{from:at('21','10:00'),to:at('21','14:45')}],recovery_parts:[]}}),
 stay('s3','21','14:30','14:43'),
 stay('s4','21','22:00','22:30'),
 stay('s5','21','23:00','07:20',{lat:50.43,lng:30.5})
].map(s=>s.id==='s5'?{...s,stay_to:at('22','07:20')}:s);
const rows=[
 {id:'s1',status:'rejected',decision:'ignore',open:false,split:{state:'rejected',rows:[]}},
 {id:'s2',status:'approved',open:false,minutes:285,crew_ids:['e1'],recovery_parts:[{key:'k',minutes:30,accepted:30}],split:{state:'ok',rows:[{task_id:'t38',hours:4.75}]}},
 {id:'s3',status:'detected',automatic:true,decision:'task',open:false,minutes:13,crew_ids:['e1'],split:{state:'ok',rows:[{task_id:'t38',hours:.217}]}},
 {id:'s4',status:'detected',open:true,job_id:'j39',minutes:30,split:{state:'undecided',rows:[]}},
 {id:'s5',status:'rejected',open:false,split:{state:'rejected',rows:[]}}
];
const review=(over={})=>({trip:{status:'finished'},review_version:'v',editable:true,settled:false,can_accept:true,
 counts:{total:5,decided:4,open:1},tasks,stays:rows,...over});

describe('GPS record model',()=>{
 it('numbers stays by time and classifies their state',()=>{
  expect([...stayNumbers(stays).values()]).toEqual([1,2,3,4,5]);
  expect(rows.map(stayState)).toEqual(['ignored','accepted','proposed','open','ignored']);
  expect(stayState({status:'approved',open:false,split:{state:'ok',rows:[{task_id:'t',hours:0}]}})).toBe('zero');
 });

 it('builds the calculation from saved and automatic stays',()=>{
  const calc=recordCalc({review:review(),stays,plan:{circles:[{task_id:'t38',work_hours:11,state:'planned'},{task_id:'t39',work_hours:3}]}});
  const [t38,t39]=calc.tasks;
  expect(t38).toMatchObject({minutes:298.02,plan:11,state:'calculated',recovered:30});
  expect(t38.chips.map(c=>[c.n,c.state])).toEqual([[2,'accepted'],[3,'proposed']]);
  expect(t38.personHours).toBeCloseTo(4.967,3);
  expect(t39).toMatchObject({state:'open',open:1,chips:[]});
  expect(calc.openChips.map(c=>c.n)).toEqual([4]);
  expect(calc.total).toMatchObject({minutes:298.02,plan:14,crew:1});
  expect(splitSentence(calc)).toBe('Разобрано 4 из 5. 1 стоянка ждёт решения.');
  const drafted=recordCalc({review:review(),stays,preview:{tasks:[{task_id:'t38',hours:5},{task_id:'t39',hours:0}]}});
  expect(drafted.tasks[0].minutes).toBe(300);
 });

 it('explains a distributed record and asks to confirm a task without hours',()=>{
  const decided=rows.map(r=>r.id==='s4'?{...r,status:'rejected',decision:'ignore',open:false,split:{state:'rejected',rows:[]}}:r);
  const data=review({stays:decided,counts:{total:5,decided:5,open:0}});
  const calc=recordCalc({review:data,stays});
  expect(splitSentence(calc)).toBe('5 стоянок распределены: 2 — в задании №38, 3 не учитываются, стоянку 3 система учтёт при приёмке.');
  const head=recordHeader({review:data,calc});
  expect(head).toMatchObject({tone:'need',title:'Подтвердите 1 пункт',primary:{key:'fin-accept'}});
  expect(head.reason).toContain('№39');
  const confirmed=recordCalc({review:data,stays,zeroConfirmed:new Set(['t39'])});
  expect(recordHeader({review:data,calc:confirmed})).toMatchObject({tone:'ok',title:'Готов к приёмке'});
 });

 it('puts blocking states before the stays',()=>{
  const calc=recordCalc({review:review(),stays});
  expect(recordHeader({review:review(),calc,block:'Данные выезда изменились.'}).primary.key).toBe('refresh-review');
  expect(recordHeader({review:review(),calc,flaggedRoad:true,issue:{kind:'gps_road',text:'Дорога отложена'}})).toMatchObject({tone:'bad',primary:{key:'check-road'}});
  expect(recordHeader({review:review(),calc}).primary.key).toBe('next-issue');
  expect(recordHeader({review:review({settled:true}),calc,canReopen:true}).primary.key).toBe('fin-reopen');
  expect(recordHeader({review:review({trip:{status:'in_progress'}}),calc}).title).toBe('Выезд ещё не завершён');
 });

 it('recommends checking a duplicate stay and a night near the base',()=>{
  const calc=recordCalc({review:review(),stays});
  const recs=recordRecommendations({review:review(),stays,calc,depot:{lat:50.4,lng:30.5}});
  expect(recs.map(r=>r.title)).toEqual(['Стоянки 2 и 3 пересекаются','Ночёвка в 3,3 км от базы']);
  expect(recs[0].stayId).toBe('s3');
  expect(recordRecommendations({review:review({settled:true}),stays,calc})).toEqual([]);
 });

 it('lays out days with clipped nights, task rows and roads',()=>{
  const calc=recordCalc({review:review(),stays});
  const feed=[{kind:'road',id:'r1',start:Date.parse(at('21','09:00')),end:Date.parse(at('21','10:00')),km:40,lineKm:0,measured:true,legs:[3]},
   {kind:'road',id:'r2',start:Date.parse(at('21','14:45')),end:Date.parse(at('21','15:30')),km:12,lineKm:0,measured:false,legs:[]}];
  const legs=[{index:3,s:{gps_mode:''},pending:true}];
  const days=recordDays({trip:{started_at:at('20','06:40'),finished_at:at('22','07:34')},stays,feed,review:review(),calc,legs});
  expect(days.map(d=>d.label)).toEqual(['Вт 20.10','Ср 21.10','Чт 22.10']);
  const wed=days[1];
  expect([wed.lo,wed.hi]).toEqual([6,24]);
  expect(wed.summary).toBe('52 км · 4 стоянки');
  expect(wed.open).toBe(true);
  const night=wed.blocks.find(b=>b.id==='s5');
  expect(night).toMatchObject({night:true,state:'ignored'});
  expect(night.x+night.w).toBeCloseTo(100,1);
  expect(wed.blocks.find(b=>b.id==='s2').pieces).toEqual([{kind:'gps',x:0,w:100}]);
  expect(wed.tasks.map(t=>[t.task.task.number,t.blocks.map(b=>b.n)])).toEqual([[38,[2,3]]]);
  expect(wed.roads.map(r=>[r.kind,r.editable,r.pending])).toEqual([['rest',true,true],['none',false,false]]);
  expect(days[2].summary).toBe('возврат 07:34');
  expect(days[0].summary).toBe('выезд 06:40 · 1 стоянка');
 });

 it('reads road kinds and plan hours',()=>{
  expect(roadKind({legs:[1]},[{index:1,s:{gps_mode:'defer'}}]).kind).toBe('defer');
  expect(roadKind({legs:[],measured:true},[]).label).toBe('По GPS');
  expect(planHours({circles:[{task_id:'a',work_hours:2},{task_id:'a',work_hours:1.5,state:'cancelled'}]},'a')).toBe(2);
  expect(planHours(null,'a')).toBe(null);
 });
});
