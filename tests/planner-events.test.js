import {describe,it,expect} from 'vitest';
import {plannerEventGroup,plannerEventMoved,plannerEventResized,plannerEventCopy,plannerEventIssue,plannerBusyRows,plannerNearestFreeWindow,plannerFreeWindow,plannerEventCopyDate,plannerEventCanManage,plannerEventCanCreate,plannerEventKinds} from '../src/core/planner-events.js';
import {normalizePlannerData,plannerChangeIssue,plannerWorkload,plannerRelations} from '../src/core/planner-workspace.js';

const monday='2026-10-26',admin={id:'boss',role:'admin',active:true},anna={id:'a',role:'engineer',active:true};
const settings={dayStart:8,dayEnd:17,toleranceH:1};
const event=(over={})=>plannerEventGroup({id:'e1',kind:'meeting',title:'Планёрка',people:['a','b'],date:monday,start:10,end:11,created_by:'boss',revision:1,...over});
const work=(people,start,end,key='work:o:t')=>({source_key:key,kind:'work',order_id:'o',trip_id:'t',people,revision:0,manual:false,parts:[{id:'p-'+key,date:monday,start,end,offset:0}]});
const data=groups=>({groups,settings,orders:[{id:'o',job_id:'j',number:42}],links:[],trips:[],requests:[]});

describe('planner events: moving, stretching and copying',()=>{
 it('moves without carrying over working hours and keeps the event inside the day',()=>{
  const moved=plannerEventMoved(event({start:9,end:10.5}),'2026-10-27',13.1);
  expect(moved.parts).toEqual([{id:'event',date:'2026-10-27',start:13,end:14.5,offset:0}]);
  expect(plannerEventMoved(event({start:9,end:10.5}),monday,23.2).parts[0]).toMatchObject({start:22.5,end:24});
  expect(plannerEventMoved(event(),monday,-3).parts[0]).toMatchObject({start:0,end:1});
 });
 it('stretches by quarter hours and never below fifteen minutes',()=>{
  expect(plannerEventResized(event(),'end',12.6).parts[0]).toMatchObject({start:10,end:12.5});
  expect(plannerEventResized(event(),'end',9).parts[0]).toMatchObject({start:10,end:10.25});
  expect(plannerEventResized(event(),'start',11.5).parts[0]).toMatchObject({start:10.75,end:11});
  expect(plannerEventResized(event(),'start',-1).parts[0]).toMatchObject({start:0,end:11});
 });
 it('copies into a new event authored by whoever copies',()=>{
  const twin=plannerEventCopy(event({job_id:'j',note:'Повестка'}),{id:'e2',date:'2026-10-27',created_by:'a'});
  expect(twin).toMatchObject({source_key:'event:e2',event_id:'e2',revision:0,people:['a','b'],parts:[{date:'2026-10-27',start:10,end:11}],event:{kind:'meeting',title:'Планёрка',job_id:'j',note:'Повестка',created_by:'a'}});
 });
 it('copies to the next working day of every participant',()=>{
  expect(plannerEventCopyDate(data([]),event({date:'2026-10-30'}))).toBe('2026-11-02');
  expect(plannerEventCopyDate(data([]),event())).toBe('2026-10-27');
 });
});

describe('planner events: who may do what',()=>{
 it('lets the admin manage any event and an engineer only an own single-person event',()=>{
  expect(plannerEventCanManage(event(),admin)).toBe(true);
  expect(plannerEventCanManage(event(),anna)).toBe(false);
  expect(plannerEventCanManage(event({people:['a'],created_by:'a'}),anna)).toBe(true);
  expect(plannerEventCanManage(event({people:['a'],created_by:'boss'}),anna)).toBe(false);
  expect(plannerEventCanCreate(anna,'a')).toBe(true);expect(plannerEventCanCreate(anna,'b')).toBe(false);expect(plannerEventCanCreate(admin,'b')).toBe(true);
  // «Отсутствие» в карточке есть у всех: оно открывает карточку отсутствия (этап 2), событием не становится.
  expect(plannerEventKinds(anna)).toContain('absence');expect(plannerEventKinds(admin)).toContain('absence');
 });
 it('explains a refusal before the server does',()=>{
  const d=data([event()]);
  expect(plannerEventIssue(event({event_id:'new',source_key:'event:new',revision:0}),d,admin)).toBe('');
  expect(plannerEventIssue({...event({id:'n2'}),people:['b']},d,anna)).toBe('Событие можно поставить только себе.');
  expect(plannerEventIssue({...event({id:'n3',people:['a'],kind:'absence'})},d,anna)).toBe('Отсутствие отмечается своей карточкой: дни и причина.');
  expect(plannerEventIssue({...event({id:'n3',people:['a'],kind:'absence'})},d,admin)).toBe('Отсутствие отмечается своей карточкой: дни и причина.');
  expect(plannerEventIssue({...event({id:'n4'}),parts:[{id:'event',date:monday,start:10.1,end:11,offset:0}]},d,admin)).toMatch(/шагом 15 минут/);
  expect(plannerEventIssue({...event({id:'n5'}),people:['a','a']},d,admin)).toBe('Участник повторяется.');
  expect(plannerEventIssue({...event({id:'n6'}),event:{kind:'office',title:'  '}},d,admin)).toBe('Укажите название события.');
  expect(plannerEventIssue(event(),d,anna)).toBe('Изменять это событие может администратор или автор.');
  expect(plannerEventIssue({source_key:'event:gone',delete:true},d,admin)).toBe('Событие уже удалено.');
 });
});

describe('planner events: busy people and free windows',()=>{
 const groups=()=>[work(['a'],9,11),work(['b'],12,13,'work:o2:t2'),event()];
 it('lists who is busy, work and other events alike, but not the event itself',()=>{
  const rows=plannerBusyRows(data(groups()),['a','b'],monday,10,11,'event:e1');
  expect(rows.map(r=>[r.person,r.group.source_key,r.from,r.to])).toEqual([['a','work:o:t',10,11]]);
  expect(plannerBusyRows(data(groups()),['b'],monday,10.5,12.5).map(r=>r.group.source_key)).toEqual(['event:e1','work:o2:t2']);
 });
 it('suggests the common free window nearest to the chosen time, before or after it',()=>{
  expect(plannerNearestFreeWindow(data(groups()),['a','b'],monday,10,1,'event:e1')).toEqual({date:monday,start:11,end:12});
  expect(plannerNearestFreeWindow(data(groups()),['a','b'],monday,10,2,'event:e1')).toEqual({date:monday,start:13,end:15});
  expect(plannerNearestFreeWindow(data([work(['a'],8,17)]),['a'],monday,10,1)).toEqual({date:'2026-10-27',start:8,end:9});
  expect(plannerFreeWindow(data(groups()),['a','b'],monday,1,{from:11.5,except:'event:e1'})).toEqual({date:monday,start:13,end:14});
 });
});

describe('planner events inside the planner data',()=>{
 it('keeps live events, drops deleted ones and allows overlaps with work in both directions',()=>{
  const normalized=normalizePlannerData({groups:[work(['a'],9,11),event(),{...event({id:'gone'}),deleted:true}],orders:[{id:'o',status:'assigned',engineer_ids:['a']}],trips:[{id:'t',status:'assigned',engineer_ids:['a']}],links:[],requests:[],profiles:[{id:'a',full_name:'Анна',role:'engineer',active:true},{id:'b',full_name:'Иван',role:'engineer',active:true}],settings});
  expect(normalized.groups.map(g=>g.source_key)).toEqual(['work:o:t','event:e1']);
  const d=normalized;
  expect(plannerChangeIssue([plannerEventMoved(normalized.groups[1],monday,9.5)],d,admin)).toBe('');
  const moved={...structuredClone(normalized.groups[0]),parts:[{...normalized.groups[0].parts[0],start:10,end:12}]};
  expect(plannerChangeIssue([moved],d,admin)).not.toMatch(/событи/i);
 });
 it('counts event hours as office time in the lane load',()=>{
  const d=normalizePlannerData({groups:[work(['a'],9,11),event({people:['a'],start:13,end:14.5})],orders:[{id:'o'}],trips:[{id:'t'}],links:[],requests:[],profiles:[{id:'a',full_name:'Анна',role:'engineer',active:true}],settings});
  const load=plannerWorkload(d,'a',monday,monday);
  expect(load.office).toBe(1.5);expect(load.busy).toBe(3.5);
 });
 it('highlights the tasks of the request an event is linked to',()=>{
  const d=data([work(['a'],9,11),event({job_id:'j'})]);
  const related=plannerRelations({kind:'event',id:'e1',source_key:'event:e1'},d);
  expect([...related.groups]).toContain('work:o:t');
 });
});
