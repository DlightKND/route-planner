import {describe,it,expect} from 'vitest';
import {plannerStatistics,plannerStatsRows,plannerOfficeTime,plannerPendingPlan,plannerFactOvertime} from '../src/core/planner-statistics.js';
import {loadBulletCard,chronoCard} from '../src/fin/stat-bullets.js';
import {loadChronology,weeklyDays} from '../src/fin/load-chart.js';
import {plannerStatisticsHTML} from '../src/planner-statistics-view.js';
import {branchState} from '../src/ui/branch-state.js';
import {cleanOperations} from '../supabase/functions/stats-ai/details.js';
import {snapshot} from '../supabase/functions/stats-ai/input.js';

// Офис и совещания в статистике (п. 25): события графика — отдельная часть загрузки.
const settings={dayStart:9,dayEnd:18,toleranceH:1,weekend:[0,6],staffDay:{}};
const profiles=[{id:'adm',role:'admin',full_name:'Менеджер',active:true},{id:'e1',role:'engineer',full_name:'Анна',active:true},{id:'e2',role:'engineer',full_name:'Иван',active:true}];
const data={orders:[],trips:[],links:[],stays:[],tracks:[],profiles,settings,notices:[]};
const event=(id,kind,people,date,start,end)=>people.map(person=>({id:'event',date,start,end,offset:0,person,source_key:'event:'+id,kind:'event',order_id:null,trip_id:null,
 group:{source_key:'event:'+id,kind:'event',event_id:id,people,event:{kind,title:kind}}}));
const rows=[...event('m1','meeting',['e1','e2'],'2026-10-05',11,12),...event('o1','office',['e1'],'2026-10-06',9,10.5),...event('a1','absence',['e2'],'2026-10-06',9,18)];
const state={from:'2026-10-05',to:'2026-10-06',warranty:'any',statsBranches:branchState()};
const now={date:'2026-10-06',hour:10};

describe('office time in statistics',()=>{
 it('keeps absence and task-filtered events out of the load',()=>{
  const kept=plannerStatsRows(rows,state);
  expect(kept.filter(r=>r.kind==='event').map(r=>r.source_key)).toEqual(['event:m1','event:m1','event:o1']);
  expect(plannerStatsRows(rows,{...state,workMode:'depot'}).some(r=>r.kind==='event')).toBe(false);
 });
 it('counts passed event time as fact and the rest as not yet passed',()=>{
  const office=plannerOfficeTime(plannerStatsRows(rows,state),now);
  expect(office.plan).toBe(3.5);
  // Планёрка прошла целиком у обоих, офисная работа Анны — на час из полутора.
  expect(office.fact).toBe(3);
  expect(office.pending).toBe(.5);
  expect(office.daily).toEqual(expect.arrayContaining([{engineer:'e1',date:'2026-10-06',hours:1,start:9,end:10,eventId:'o1',office:true}]));
  expect(office.open).toEqual([{engineer:'e1',date:'2026-10-06',hours:.5}]);
 });
 it('adds office time to plan and fact and waits for future events',()=>{
  const kept=plannerStatsRows(rows,state);
  const s=plannerStatistics(data,state,['e1','e2'],kept,now);
  expect(s.plan).toBe(3.5);
  expect(s.fact).toBe(3);
  expect(s.known).toBe(true);
  expect(s.complete).toBe(false);
  expect(s.daily.map(d=>[d.office,d.officeFact])).toEqual([[2,2],[1.5,1]]);
  expect(s.workPlan).toBe(0);
  const later=plannerStatistics(data,state,['e1','e2'],kept,{date:'2026-10-07',hour:9});
  expect(later.fact).toBe(3.5);
  expect(later.complete).toBe(true);
  const pending=plannerPendingPlan(data,kept,{tasks:[],trips:[]},null,s.office);
  expect(pending.load).toEqual({total:.5,war:0,office:.5});
  expect(pending.daily.get('2026-10-06')).toEqual({total:.5,war:0,office:.5});
  // Совещание после смены — тоже сверхурочные: 8 ч на объекте + 2 ч планёрки при смене 9 ч.
  const confirmed=[{engineer:'e1',date:'2026-10-05',hours:8},{engineer:'e1',date:'2026-10-05',hours:2,office:true}];
  expect(plannerFactOvertime(data,['e1'],confirmed,[]).total).toBe(1);
 });
 it('draws office as its own part of the department load',()=>{
  const card=loadBulletCard({cap:36,plan:31,fact:31,complete:true,office:{plan:3,fact:3},overFact:{total:0}});
  expect(card).toContain('pg-b-seg office-plan');
  expect(card).toContain('pg-b-seg office-fact');
  expect(card).toContain('План, работы и дорога 28 ч');
  expect(card).toContain('Факт, офис и совещания 3 ч · по графику');
  expect(card).toContain('Офис и совещания <b>3 ч</b> · 10% плана');
  expect(card).toContain('<i class="office"></i>офис и совещания');
  // Будущая планёрка — точками, как непринятая работа, но со своей подписью.
  const waiting=loadBulletCard({cap:36,plan:31,fact:20,complete:false,office:{plan:3,fact:1},pending:{total:6,war:0,office:2}});
  expect(waiting).toContain('План · ещё не прошло · офис и совещания · 2 ч');
  expect(waiting).toContain('План · принято · офис и совещания · 1 ч');
  expect(waiting).toContain('План · не принято · работы и дорога · 4 ч');
  expect(waiting).toContain('прошло 1 ч');
  const plain=loadBulletCard({cap:36,plan:31,fact:31,complete:true});
  expect(plain).not.toContain('office');
  expect(plain).toContain('План, основные 31 ч');
 });
 it('stacks office on top of the accepted plan in the chronology',()=>{
  const days=[{date:'2026-10-05',plan:10,cap:18,war:0,office:2,officeFact:2,fact:10,known:true},
   {date:'2026-10-06',plan:4,cap:18,war:0,office:1.5,officeFact:1,fact:1,known:true,pending:{total:3,war:0,office:.5}}];
  const chart=loadChronology(days,{today:'2026-10-06'});
  expect(chart).toContain('<i class="office" style="bottom:80%;height:20%"></i>');
  // Прошедший час — под непринятой частью, ещё не прошедшие полчаса — наверху.
  expect(chart).toContain('<i class="office" style="bottom:0%;height:25%"></i>');
  expect(chart).toContain('<i class="office" style="bottom:87.5%;height:12.5%"></i>');
  expect(chart).toContain('офис и совещания 2 ч');
  expect(chart).toContain('из них офис 2 ч по графику');
  expect(weeklyDays(days)[0]).toMatchObject({office:3.5,officeFact:3,pending:{total:3,war:0,office:.5}});
  expect(chronoCard({chart,office:true})).toContain('офис и совещания');
 });
 it('adds an office branch per engineer and sends it to the analysis',()=>{
  const kept=plannerStatsRows(rows,state);
  const summary=plannerStatistics(data,state,['e1','e2'],kept,{date:'2026-10-07',hour:9});
  let totals;
  const html=plannerStatisticsHTML(data,state,profiles[0],summary,['e1','e2'],kept,t=>{totals=t;});
  expect(html).toContain('Офис и совещания');
  expect(html).toContain('из них офис 3,5 ч');
  expect(html).toContain('pg-b-seg office-fact');
  expect(html).not.toMatch(/NaN|undefined|Infinity/);
  const anna=totals.operations.engineers.find(e=>e.office?.[0]===2.5);
  expect(anna).toMatchObject({field:[0,null],nonField:[0,null],office:[2.5,2.5]});
  expect(anna.days.map(d=>d.office)).toEqual([[1,1],[1.5,1.5]]);
  expect(totals.operations.days.map(d=>d.office)).toEqual([[2,2],[1.5,1.5]]);
  expect(totals.office).toMatchObject({plan:3.5,fact:3.5,complete:true});
  expect(cleanOperations({days:[{date:'2026-10-05',office:[2,2]}]}).days[0].office).toEqual([2,2]);
  const input=snapshot({from:'2026-10-05',to:'2026-10-06',load:{plan:3.5,fact:3.5,complete:true},overtime:{},office:totals.office,norm:{},presence:{},road:{},km:{},trip:{},operations:{},field:{}});
  expect(input.office).toMatchObject({plan:3.5,fact:3.5,complete:true,delta:0});
 });
});
