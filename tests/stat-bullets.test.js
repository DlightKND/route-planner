import {describe,it,expect} from 'vitest';
import {plannerStatistics,plannerWarrantyLoad,plannerFactOvertime} from '../src/core/planner-statistics.js';
import {dashboardMetrics} from '../src/core/dashboard-metrics.js';
import {loadBulletCard,metricBulletCard,statBulletsSection} from '../src/fin/stat-bullets.js';
import {plannerStatisticsHTML} from '../src/planner-statistics-view.js';
import {branchState} from '../src/ui/branch-state.js';

const settings={dayStart:7,dayEnd:16,toleranceH:1,weekend:[0,6],staffDay:{}};
const orders=[
 {id:'o1',number:101,title:'ТО гидросистемы',job_id:'j1',status:'completed',work_mode:'onsite',date_from:'2026-10-05',engineer_ids:['e1','e2'],
  fin_summary:{works:[{id:'w1',plan_man_hours:6,norm_hours:6,done_hours:6,warranty:true,status:'done'},{id:'w2',plan_man_hours:10,norm_hours:10,done_hours:12,warranty:false,status:'done'}]}},
];
const trip={
 id:'t1',number:501,status:'done',date_from:'2026-10-05',date_to:'2026-10-05',vehicle_label:'Газель АА1234',
 engineer_ids:['e1','e2'],fact_km:220,route_plan:{km:200,drive_h:4,work_h:16},
 started_at:'2026-10-05T05:00:00Z',finished_at:'2026-10-05T19:00:00Z',
};
const stays=[
 {id:'s1',trip_id:'t1',job_id:'j1',service_order_id:'o1',status:'approved',crew_ids:['e1','e2'],crew_source:'snapshot',
  stay_from:'2026-10-05T07:00:00Z',stay_to:'2026-10-05T16:00:00Z',minutes_mgr:540},
];
const tracks=[
 {trip_id:'t1',data:{
  segments:[
   {kind:'track',km:110,fromTs:'2026-10-05T05:00:00Z',toTs:'2026-10-05T07:00:00Z'},
   {kind:'track',km:110,fromTs:'2026-10-05T16:30:00Z',toTs:'2026-10-05T19:00:00Z'},
  ],
  presence:{version:1,usable:true,drive_complete:true,drive_minutes:270,motion_intervals:[
   {from:'2026-10-05T05:00:00Z',to:'2026-10-05T07:00:00Z',source:'gps'},
   {from:'2026-10-05T16:30:00Z',to:'2026-10-05T19:00:00Z',source:'gps'},
  ]},
 }},
];

describe('factual overtime and decomposed trip metrics',()=>{
 it('computes factual overtime per engineer per day without offsetting across people',()=>{
  const data={orders,settings};
  // Day 2026-10-05 (Mon): each engineer has 9h capacity (7..16).
  // e1 works 10h + 2h road = 12h (3h overtime); e2 works 4h (0h overtime).
  const confirmed=[{engineer:'e1',date:'2026-10-05',hours:10,orderId:'o1'},{engineer:'e2',date:'2026-10-05',hours:4,orderId:'o1'}];
  const roadDaily=[{engineer:'e1',date:'2026-10-05',hours:2,tripId:'t1'}];
  const ot=plannerFactOvertime(data,['e1','e2'],confirmed,roadDaily,()=>0.5);
  // o1 fact warranty share = 6/18 = 1/3 -> e1 warranty = 10*(1/3) + 2*0.5 = 4.3333h out of 12h.
  expect(ot.total).toBeCloseTo(3,4);
  expect(ot.war).toBeCloseTo(3*((10/3+1)/12),4);
  expect(ot.paid+ot.war).toBeCloseTo(ot.total,4);
  // Without warranty visibility (logist): war overtime is 0.
  const noWar=plannerFactOvertime(data,['e1','e2'],confirmed,roadDaily,null);
  expect(noWar).toEqual({total:3,paid:3,war:0});
 });

 it('computes planned trip duration and decomposes actual duration into stopped, road and wait',()=>{
  const m=dashboardMetrics({
   trips:[trip],orders,links:[{trip_id:'t1',order_id:'o1'}],tracks,stays,
   period:{from:'2026-10-05',to:'2026-10-05'},engineerIds:['e1','e2'],factHours:{t1:18},
  });
  // Plan: drive 4h + 16 man-hours / 2 crew = 12h; roadDurationPlan = 4h.
  expect(m.tripDurationPlan).toBeCloseTo(12,4);
  expect(m.roadDurationPlan).toBeCloseTo(4,4);
  // Fact: total 14h (05:00..19:00), stopped 9h (540m), road 4.5h (270m), wait 0.5h (30m).
  expect(m.tripDuration).toBeCloseTo(14,4);
  expect(m.tripStoppedDuration).toBeCloseTo(9,4);
  expect(m.roadDuration).toBeCloseTo(4.5,4);
  expect(m.tripWaitDuration).toBeCloseTo(0.5,4);
  // Presence warranty: plan = 6h, fact = 18 * (6/18) = 6h.
  expect(m.presenceWarPlan).toBeCloseTo(6,4);
  expect(m.presenceWarFact).toBeCloseTo(6,4);
 });

 it('exposes separate work and road warranty totals on plannerWarrantyLoad',()=>{
  const data={orders};
  const rows=[{kind:'work',order_id:'o1',date:'2026-10-05',start:8,end:12},{kind:'road',trip_id:'t1',date:'2026-10-05',start:6,end:8}];
  const confirmed=[{orderId:'o1',hours:6,date:'2026-10-05'}];
  const road=[{tripId:'t1',hours:2,date:'2026-10-05'}];
  const r=plannerWarrantyLoad(data,rows,confirmed,road,()=>0.25);
  expect(r.workPlan).toBeCloseTo(4*(6/16),4);
  expect(r.roadPlan).toBeCloseTo(2*0.25,4);
  expect(r.plan).toBeCloseTo(r.workPlan+r.roadPlan,4);
  expect(r.workFact).toBeCloseTo(6*(6/18),4);
  expect(r.roadFact).toBeCloseTo(2*0.25,4);
  expect(r.fact).toBeCloseTo(r.workFact+r.roadFact,4);
 });
});

describe('Variant A Stacked Bullet Bar components',()=>{
 it('renders loadBulletCard with over-fund zone, factual overtime, and Plan/Fact overrun efficiency',()=>{
  const html=loadBulletCard({
   cap:450,plan:418,fact:486,complete:true,
   war:{plan:54,fact:88},overFact:{total:62,paid:42,war:20},
   chart:'<div id="ch"></div>',period:'01.10 — 31.10',
  });
  expect(html).toContain('data-stat-bullet="load"');
  expect(html).toContain('Перерасход +68 ч');
  expect(html).toContain('Сверх фонда +36 ч');
  expect(html).toContain('Сверхурочные 62 ч');
  expect(html).toContain('86%');
  expect(html).toContain('108%');
  expect(html).toContain('id="ch"');
  expect(html).not.toMatch(/NaN|undefined|Infinity/);
 });

 it('renders savings in green and partial/missing states neutrally without false overrun',()=>{
  const eco=loadBulletCard({cap:450,plan:400,fact:360,complete:true,war:null,overFact:{total:0,paid:0,war:0}});
  expect(eco).toContain('pg-b-chip good');
  expect(eco).toContain('Экономия −40 ч');
  expect(eco).toContain('111,1%');
  expect(eco).not.toContain('гарантия');

  const part=loadBulletCard({cap:450,plan:203,fact:119.5,complete:false,war:{plan:24,fact:15}});
  expect(part).toContain('pg-b-chip part');
  expect(part).toContain('Частично');
  expect(part).not.toContain('Перерасход');
  expect(part).not.toContain('Экономия');

  const empty=loadBulletCard({cap:450,plan:203,fact:null,complete:false});
  expect(empty).toContain('Нет факта');
  expect(empty).toContain('факта ещё нет');
 });

 it('applies volume polarity to norm-hours and cost polarity to man-hours and km',()=>{
  const normUp=metricBulletCard({key:'norm',title:'Нормочасы',unit:'нормо-ч',dec:0,polarity:'volume',plan:100,fact:120,complete:true});
  expect(normUp).toContain('pg-b-chip good');
  expect(normUp).toContain('+20 нормо-ч');

  const presUp=metricBulletCard({key:'presence',title:'Присутствие',unit:'чел.-ч',dec:1,polarity:'cost',plan:100,fact:120,complete:true});
  expect(presUp).toContain('pg-b-chip bad');
  expect(presUp).toContain('Перерасход +20 чел.-ч');
  expect(presUp).toContain('Эффективность 83,3%');

  const kmDown=metricBulletCard({key:'km',title:'Километраж',unit:'км',dec:0,polarity:'cost',plan:1000,fact:900,complete:true});
  expect(kmDown).toContain('pg-b-chip good');
  expect(kmDown).toContain('Экономия −100 км');
 });

 it('renders all 6 Bullet cards in Block 01 for admin, logist (no warranty) and engineer',()=>{
  const profiles=[
   {id:'adm',role:'admin',full_name:'Менеджер',active:true},
   {id:'log',role:'logist',full_name:'Логист',active:true},
   {id:'e1',role:'engineer',full_name:'Инженер 1',active:true},
   {id:'e2',role:'engineer',full_name:'Инженер 2',active:true},
  ];
  const data={orders,trips:[trip],links:[{trip_id:'t1',order_id:'o1'}],stays,tracks,profiles,settings,notices:[]};
  const state={from:'2026-10-05',to:'2026-10-05',warranty:'any',statsBranches:branchState(),
   warrantyKm:{key:'t1',data:new Map([['t1',{share:0.25,circles:'гарантия: 1 из 4 кругов'}]]),error:false}};
  const rows=[
   {kind:'work',person:'e1',date:'2026-10-05',start:8,end:16,order_id:'o1',order:orders[0]},
   {kind:'work',person:'e2',date:'2026-10-05',start:8,end:16,order_id:'o1',order:orders[0]},
   {kind:'road',person:'e1',date:'2026-10-05',start:6,end:8,trip_id:'t1'},
   {kind:'road',person:'e2',date:'2026-10-05',start:6,end:8,trip_id:'t1'},
  ];

  const sumAdmin=plannerStatistics(data,state,['e1','e2'],rows);
  const adminHtml=plannerStatisticsHTML(data,state,profiles[0],sumAdmin,['e1','e2'],rows);
  for(const key of ['load','norm','presence','road','km','trip']){
   expect(adminHtml).toContain(`data-stat-bullet="${key}"`);
  }
  expect(adminHtml).toContain('Загрузка отдела (чел·ч и % фонда)');
  expect(adminHtml).toContain('Нормочасы (оплаченные работы)');
  expect(adminHtml).toContain('Человекочасы (фактическое присутствие)');
  expect(adminHtml).toContain('Время в дороге');
  expect(adminHtml).toContain('Километраж');
  expect(adminHtml).toContain('Продолжительность выездов');
  expect(adminHtml).toContain('Сверх фонда');
  expect(adminHtml).toContain('гарантия');
  expect(adminHtml).not.toMatch(/NaN|undefined|Infinity/);

  // Logist sees all 6 cards without warranty breakdown.
  const logistHtml=plannerStatisticsHTML(data,state,profiles[1],sumAdmin,['e1','e2'],rows);
  for(const key of ['load','norm','presence','road','km','trip']){
   expect(logistHtml).toContain(`data-stat-bullet="${key}"`);
  }
  expect(logistHtml.toLowerCase()).not.toContain('гарантия');

  // Engineer sees personal titles for all 6 cards.
  const eRows=rows.filter(r=>r.person==='e1');
  const sumEng=plannerStatistics(data,state,['e1'],eRows);
  const engHtml=plannerStatisticsHTML(data,state,profiles[2],sumEng,['e1'],eRows);
  for(const key of ['load','norm','presence','road','km','trip']){
   expect(engHtml).toContain(`data-stat-bullet="${key}"`);
  }
  expect(engHtml).toContain('Моя загрузка (чел·ч и % фонда)');
  expect(engHtml).toContain('Моё время в дороге');
  expect(engHtml).not.toMatch(/Выручка|Прибыль/);
  expect(statBulletsSection({load:null,metrics:[]})).toBe('');
 });
});
