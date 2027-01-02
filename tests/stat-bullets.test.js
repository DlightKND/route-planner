import {describe,it,expect} from 'vitest';
import {plannerStatistics,plannerWarrantyLoad,plannerFactOvertime,plannerPendingPlan} from '../src/core/planner-statistics.js';
import {dashboardMetrics,roadPersonHours,resolveStayWarrantyShare} from '../src/core/dashboard-metrics.js';
import {loadBulletCard,metricBulletCard,statBulletsSection,statKpiTiles,chronoCard} from '../src/fin/stat-bullets.js';
import {plannerStatisticsHTML} from '../src/planner-statistics-view.js';
import {loadChronology,weeklyDays} from '../src/fin/load-chart.js';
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
 it('orders labels, keyboard targets and end caps together, with overtime at the end',()=>{
  const load={cap:180,plan:167,fact:174,complete:true,war:{plan:27,fact:30},overFact:{total:18,war:6}};
  for(const warFirst of [true,false]){
   const html=statBulletsSection({load,warFirst});
   const order=warFirst?['war','paid']:['paid','war'];
   const expected=['plan','fact','ot'].flatMap(side=>order.map(k=>k+'-'+side));
   expect([...html.matchAll(/class="pg-b-seg ([^"]+)"/g)].map(m=>m[1])).toEqual(expected);
   expect([...html.matchAll(/data-seg="([^"]+)"/g)].map(m=>m[1])).toEqual(expected);
  }
 });
 it('renders loadBulletCard with over-fund zone, factual overtime, and Plan/Fact overrun efficiency',()=>{
  const load={cap:450,plan:418,fact:486,complete:true,war:{plan:54,fact:88},overFact:{total:62,paid:42,war:20}};
  const html=loadBulletCard(load),tiles=statKpiTiles(load);
  const chrono=chronoCard({chart:'<div id="ch"></div>',period:'01.10 — 31.10',workDays:22,war:true,ot:true,cap:450});
  expect(html).toContain('data-stat-bullet="load"');
  // Итоги — в плитках над графиком: эффективность, загрузка фонда, сверхурочные, гарантия.
  expect(tiles).toContain('data-stat-kpi="eff"');
  expect(tiles).toContain('pg-b-tile bad');
  expect(tiles).toContain('Перерасход +68 ч');
  expect(tiles).toContain('Сверх фонда +36 ч');
  expect(tiles).toContain('86%');
  expect(tiles).toContain('108%');
  expect(tiles).toContain('88 <i>/</i> 54');
  expect(html).toContain('Сверхурочные <b>62 ч</b> · 12,8% факта');
  expect(html).toContain('Сверх фонда · <b class="bad">факт +36 ч</b>');
  // Перерасход — плашкой в шапке и размерной линией от отметки плана до конца факта.
  expect(html).toContain('<span class="pg-b-status bad">Перерасход +68 ч</span>');
  expect(html).toContain('class="pg-b-dim bad"');
  expect(html).toContain('+68 ч · эффективность 86%');
  expect(html).not.toMatch(/pg-b-bracket|pg-b-planline|pg-b-delta/);
  expect(html).toContain('Гарантия слева');
  expect(chrono).toContain('id="ch"');
  expect(chrono).toContain('22 рабочих дня');
  expect(html).not.toContain('<svg');
  expect(html).not.toMatch(/NaN|undefined|Infinity/);
 });

 it('renders savings in green and partial/missing states neutrally without false overrun',()=>{
  const ecoData={cap:450,plan:400,fact:360,complete:true,war:null,overFact:{total:0,paid:0,war:0}};
  const eco=loadBulletCard(ecoData)+statKpiTiles(ecoData);
  expect(eco).toContain('pg-b-tile good');
  expect(eco).toContain('Экономия −40 ч');
  expect(eco).toContain('111,1%');
  expect(eco.toLowerCase()).not.toContain('гарантия');
  expect(eco).not.toContain('Гарантия слева');

  const partData={cap:450,plan:203,fact:119.5,complete:false,war:{plan:24,fact:15}};
  const part=loadBulletCard(partData)+statKpiTiles(partData);
  expect(part).toContain('итог после подтверждения');
  expect(part).toContain('Измерено 119,5 из 203 ч плана');
  expect(part).not.toContain('Перерасход');
  expect(part).not.toContain('Экономия');

  const emptyData={cap:450,plan:203,fact:null,complete:false};
  const empty=loadBulletCard(emptyData)+statKpiTiles(emptyData);
  expect(empty).toContain('нет факта');
  expect(empty).toContain('факта ещё нет');
 });

 it('applies volume polarity to norm-hours and cost polarity to man-hours and km',()=>{
  const normUp=metricBulletCard({key:'norm',title:'Нормочасы',unit:'нормо-ч',dec:0,polarity:'volume',plan:100,fact:120,complete:true});
  expect(normUp).toContain('pg-b-status good');
  expect(normUp).toContain('+20 нормо-ч');

  const presUp=metricBulletCard({key:'presence',title:'Присутствие',unit:'чел.-ч',dec:1,polarity:'cost',plan:100,fact:120,complete:true});
  expect(presUp).toContain('pg-b-status bad');
  expect(presUp).toContain('Перерасход +20 чел.-ч');
  expect(presUp).toContain('Эффективность 83,3%');

  const kmDown=metricBulletCard({key:'km',title:'Километраж',unit:'км',dec:0,polarity:'cost',plan:1000,fact:900,complete:true});
  expect(kmDown).toContain('pg-b-status good');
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
  let stats;
  const adminHtml=plannerStatisticsHTML(data,state,profiles[0],sumAdmin,['e1','e2'],rows,s=>{stats=s});
  expect(stats.field.speed).toBe(sumAdmin.metrics.speed);
  expect(stats.field.averageTripKm).toBe(sumAdmin.metrics.averageTripKm);
  expect(stats.field.distancePerNorm).toBe(sumAdmin.metrics.distancePerNorm);
  expect(stats.operations.engineers[0].days[0].road[0]).toBe(2);
  expect(stats.operations.days[0].plan).toBe(20);
  expect(stats.operations.trips[0].warrantyShare).toBe(.25);
  expect(stats.operations.trips[0].roadPersonHours[0]).toBe(4);
  expect(JSON.stringify(stats)).not.toContain('Инженер 1');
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

describe('Block 01 data completeness (Items 1-4)',()=>{
 it('Item 1: computes planned trip duration from earliest to latest scheduled block across days and Kyiv DST',()=>{
  const dstTrip={
   id:'t-dst',number:601,status:'done',date_from:'2026-10-24',date_to:'2026-10-25',
   engineer_ids:['e1'],fact_km:100,route_plan:{km:100,drive_h:4,work_h:8},
   started_at:'2026-10-24T05:00:00Z',finished_at:'2026-10-25T14:00:00Z',
  };
  const groups=[
   {trip_id:'t-dst',kind:'road',booking:false,parts:[
    {date:'2026-10-24',start:8,end:10},
    {date:'2026-10-25',start:14,end:16},
   ]},
   {trip_id:'t-dst',kind:'work',booking:false,parts:[
    {date:'2026-10-24',start:10,end:15},
    {date:'2026-10-25',start:9,end:14},
   ]},
   // Booking bars must not extend planned trip duration.
   {trip_id:'t-dst',kind:'work',booking:true,parts:[{date:'2026-10-26',start:8,end:18}]},
  ];
  // 2026-10-24 08:00 Kyiv (UTC+3 = 05:00Z) -> 2026-10-25 16:00 Kyiv (UTC+2 = 14:00Z) = 33 real hours (DST fall-back).
  const m=dashboardMetrics({
   trips:[dstTrip],orders:[],links:[],tracks:[],stays:[],groups,
   period:{from:'2026-10-24',to:'2026-10-25'},engineerIds:['e1'],factHours:{'t-dst':8},
  });
  expect(m.tripDurationPlan).toBeCloseTo(33,4);

  // Without scheduled blocks, falls back to drive_h + work_h / crew.length (4 + 8/1 = 12).
  const fallback=dashboardMetrics({
   trips:[dstTrip],orders:[],links:[],tracks:[],stays:[],groups:[],
   period:{from:'2026-10-24',to:'2026-10-25'},engineerIds:['e1'],factHours:{'t-dst':8},
  });
  expect(fallback.tripDurationPlan).toBeCloseTo(12,4);
 });

 it('Item 2: includes accepted manual depot/remote actuals proportionally across days and rejects unaccepted/empty remote as unknown',()=>{
  const profiles=[
   {id:'adm',role:'admin',full_name:'Менеджер',active:true},
   {id:'e1',role:'engineer',full_name:'Инженер 1',active:true},
   {id:'e2',role:'engineer',full_name:'Инженер 2',active:true},
  ];
  const depotOrder={
   id:'d1',number:201,title:'Ремонт в депо',job_id:'jd1',status:'completed',work_mode:'depot',
   date_from:'2026-10-05',date_to:'2026-10-06',engineer_ids:['e1','e2'],
   fin_summary:{
    depot_accepted:true,
    fact_man_hours:15,
    fact_hours_by_person:{e1:12,e2:3},
    works:[{id:'dw1',plan_man_hours:6,norm_hours:6,done_hours:6,warranty:true,status:'done'},
           {id:'dw2',plan_man_hours:6,norm_hours:6,done_hours:6,warranty:false,status:'done'}],
   },
  };
  const depotRows=[
   {kind:'work',person:'e1',date:'2026-10-05',start:8,end:12,order_id:'d1',order:depotOrder},
   {kind:'work',person:'e1',date:'2026-10-06',start:8,end:10,order_id:'d1',order:depotOrder},
   {kind:'work',person:'e2',date:'2026-10-05',start:8,end:12,order_id:'d1',order:depotOrder},
  ];
  const state={from:'2026-10-05',to:'2026-10-06',warranty:'any',statsBranches:branchState(true),warrantyKm:{key:'',data:new Map(),error:false}};
  const data={orders:[depotOrder],trips:[],links:[],stays:[],tracks:[],groups:[],profiles,settings,notices:[]};

  const sum=plannerStatistics(data,state,['e1','e2'],depotRows);
  expect(sum.nonField.known).toBe(1);
  expect(sum.nonFieldUnknown).toBe(0);
  expect(sum.known).toBe(true);
  expect(sum.complete).toBe(true);
  expect(sum.fact).toBeCloseTo(15,4);
  expect(sum.workFact).toBeCloseTo(15,4);
  // e1 planned 4h on Oct 5 + 2h on Oct 6 (2:1 ratio) -> 12h actual splits into 8h + 4h; e2 has 3h on Oct 5 -> Oct 5 total 11h, Oct 6 total 4h.
  expect(sum.daily.find(d=>d.date==='2026-10-05').f).toBeCloseTo(11,4);
  expect(sum.daily.find(d=>d.date==='2026-10-06').f).toBeCloseTo(4,4);

  // Warranty load & factual overtime include manual depot hours (50% warranty on d1; e1 on Oct 5 has 8h vs 9h cap -> 0 ot).
  const war=plannerWarrantyLoad(data,depotRows,sum.nonField.daily,[],()=>0);
  expect(war.workFact).toBeCloseTo(7.5,4);
  const ot=plannerFactOvertime(data,['e1','e2'],sum.nonField.daily,[],()=>0);
  expect(ot.total).toBeCloseTo(0,4);

  const html=plannerStatisticsHTML(data,state,profiles[0],sum,['e1','e2'],depotRows);
  expect(html).toContain('Невыездная');
  expect(html).toContain('факт 12 ч');
  expect(html).not.toContain('Для расчёта фактической загрузки не хватает данных');

  // Confirmed zero-hour depot acceptance (zero_reason) is complete=true with 0h fact.
  const zeroDepot={...depotOrder,id:'d0',fin_summary:{...depotOrder.fin_summary,depot_accepted:true,fact_man_hours:null,fact_hours_by_person:{}}};
  const zeroRows=depotRows.map(r=>({...r,order_id:'d0',order:zeroDepot}));
  const zeroSum=plannerStatistics({...data,orders:[zeroDepot]},state,['e1','e2'],zeroRows);
  expect(zeroSum.nonField.known).toBe(1);
  expect(zeroSum.nonFieldUnknown).toBe(0);
  expect(zeroSum.complete).toBe(true);
  expect(zeroSum.fact).toBe(0);
  const zeroHtml=plannerStatisticsHTML({...data,orders:[zeroDepot]},state,profiles[0],zeroSum,['e1','e2'],zeroRows);
  expect(zeroHtml).toContain('факт 0 ч');

  // Completed remote order without recorded manual hours (depot_accepted=false, fact_hours_by_person={}) MUST stay unknown.
  const emptyRemote={...depotOrder,id:'r1',work_mode:'remote',status:'completed',fin_summary:{...depotOrder.fin_summary,depot_accepted:false,fact_man_hours:null,fact_hours_by_person:{}}};
  const remSum=plannerStatistics({...data,orders:[emptyRemote]},state,['e1'],depotRows.filter(r=>r.person==='e1').map(r=>({...r,order_id:'r1',order:emptyRemote})));
  expect(remSum.nonFieldUnknown).toBe(1);
  expect(remSum.complete).toBe(false);

  // Pre-migration fallback: fact_hours_by_person absent, single engineer, fact_man_hours present.
  const legacyDepot={...depotOrder,id:'d-leg',engineer_ids:['e1'],fin_summary:{depot_accepted:true,fact_man_hours:5,works:depotOrder.fin_summary.works}};
  const legSum=plannerStatistics({...data,orders:[legacyDepot]},state,['e1'],depotRows.filter(r=>r.person==='e1').map(r=>({...r,order_id:'d-leg',order:legacyDepot})));
  expect(legSum.nonFieldUnknown).toBe(0);
  expect(legSum.fact).toBeCloseTo(5,4);
 });

 it('Item 3: resolves presence warranty via fin_summary.presence and job_id fallback when stay.service_order_id is null',()=>{
  const oWar={
   id:'ow',number:301,title:'Гарантийное',job_id:'j-shared',status:'completed',work_mode:'onsite',date_from:'2026-10-05',engineer_ids:['e1'],
   fin_summary:{presence:[{trip_id:'t1',hours:6}],works:[{id:'ww',plan_man_hours:6,norm_hours:6,done_hours:6,warranty:true,status:'done'}]},
  };
  const oPaid={
   id:'op',number:302,title:'Платное',job_id:'j-shared',status:'completed',work_mode:'onsite',date_from:'2026-10-05',engineer_ids:['e1'],
   fin_summary:{presence:[{trip_id:'t1',hours:12}],works:[{id:'wp',plan_man_hours:12,norm_hours:12,done_hours:12,warranty:false,status:'done'}]},
  };
  const nullOrderStay=[{
   id:'s-null',trip_id:'t1',job_id:'j-shared',service_order_id:null,status:'approved',
   crew_ids:['e1','e2'],crew_source:'snapshot',stay_from:'2026-10-05T07:00:00Z',stay_to:'2026-10-05T16:00:00Z',minutes_mgr:540,
  }];
  const links=[{trip_id:'t1',order_id:'ow'},{trip_id:'t1',order_id:'op'}];
  // 1) Canonical fin_summary.presence gives exact 6h warranty out of 18h total even when stay.service_order_id is null.
  const mCanon=dashboardMetrics({
   trips:[trip],orders:[oWar,oPaid],links,tracks,stays:nullOrderStay,
   period:{from:'2026-10-05',to:'2026-10-05'},engineerIds:['e1','e2'],factHours:{t1:18},
  });
  expect(mCanon.presenceWarFact).toBeCloseTo(6,4);

  // 2) Fallback without fin_summary.presence weights by planned hours (6 / (6+12) = 1/3 -> 6h warranty).
  const noPresOrders=[
   {...oWar,fin_summary:{works:oWar.fin_summary.works}},
   {...oPaid,fin_summary:{works:oPaid.fin_summary.works}},
  ];
  expect(resolveStayWarrantyShare({orderId:null,jobId:'j-shared',tripId:'t1',orders:noPresOrders,links})).toBeCloseTo(1/3,4);
  const mFall=dashboardMetrics({
   trips:[trip],orders:noPresOrders,links,tracks,stays:nullOrderStay,
   period:{from:'2026-10-05',to:'2026-10-05'},engineerIds:['e1','e2'],factHours:{t1:18},
  });
  expect(mFall.presenceWarFact).toBeCloseTo(6,4);

  // 3) plannerWarrantyLoad and plannerFactOvertime resolve stay entries that carry jobId with null orderId.
  const data={orders:noPresOrders,links,settings};
  const confirmed=[{engineer:'e1',date:'2026-10-05',hours:12,tripId:'t1',orderId:null,jobId:'j-shared'}];
  const wl=plannerWarrantyLoad(data,[],confirmed,[],()=>0);
  expect(wl.workFact).toBeCloseTo(4,4);
  const ot=plannerFactOvertime(data,['e1'],confirmed,[],()=>0);
  expect(ot.total).toBeCloseTo(3,4);
  expect(ot.war).toBeCloseTo(1,4);
 });

 it('Item 4a & 4b: allows sequential crew changes on roadPersonHours, rejects overlapping crew conflicts, and shows GPS gap in road card',()=>{
  const seqTrip={id:'t-seq',status:'done',date_from:'2026-10-05',engineer_ids:['e1','e2'],fact_km:200};
  // Stay 1 (08:00..10:00Z): crew [e1, e2]; Stay 2 (12:00..14:00Z): crew [e1].
  const seqStays=[
   {trip_id:'t-seq',job_id:'j1',status:'approved',crew_ids:['e1','e2'],crew_source:'snapshot',minutes_mgr:120,stay_from:'2026-10-05T08:00:00Z',stay_to:'2026-10-05T10:00:00Z'},
   {trip_id:'t-seq',job_id:'j2',status:'approved',crew_ids:['e1'],crew_source:'snapshot',minutes_mgr:120,stay_from:'2026-10-05T12:00:00Z',stay_to:'2026-10-05T14:00:00Z'},
  ];
  // Leg 1 (06:00..08:00Z, 2h) -> crew [e1, e2] = 4 man-h;
  // Leg 2 (10:00..12:00Z, 2h) -> crew [e1] = 2 man-h;
  // Leg 3 (14:00..15:00Z, 1h) -> crew [e1] = 1 man-h. Total = 7 man-h.
  const seqTracks=[{trip_id:'t-seq',segments:[
   {kind:'track',km:80,fromTs:'2026-10-05T06:00:00Z',toTs:'2026-10-05T08:00:00Z'},
   {kind:'track',km:80,fromTs:'2026-10-05T10:00:00Z',toTs:'2026-10-05T12:00:00Z'},
   {kind:'track',km:40,fromTs:'2026-10-05T14:00:00Z',toTs:'2026-10-05T15:00:00Z'},
  ]}];
  const res=roadPersonHours({trips:[seqTrip],tracks:seqTracks,presence:seqStays,period:{from:'2026-10-05',to:'2026-10-05'},engineerIds:['e1','e2']});
  expect(res.complete).toBe(true);
  expect(res.known).toBe(1);
  expect(res.hours).toBeCloseTo(7,4);

  // Overlapping stays with conflicting crews (even enclosed non-adjacent stay!) must still be rejected.
  const conflictStays=[
   {trip_id:'t-seq',job_id:'j1',status:'approved',crew_ids:['e1','e2'],crew_source:'snapshot',minutes_mgr:360,stay_from:'2026-10-05T08:00:00Z',stay_to:'2026-10-05T14:00:00Z'},
   {trip_id:'t-seq',job_id:'j1',status:'approved',crew_ids:['e1','e2'],crew_source:'snapshot',minutes_mgr:60,stay_from:'2026-10-05T09:00:00Z',stay_to:'2026-10-05T10:00:00Z'},
   {trip_id:'t-seq',job_id:'j2',status:'approved',crew_ids:['e1'],crew_source:'snapshot',minutes_mgr:60,stay_from:'2026-10-05T11:00:00Z',stay_to:'2026-10-05T12:00:00Z'},
  ];
  const bad=roadPersonHours({trips:[seqTrip],tracks:seqTracks,presence:conflictStays,period:{from:'2026-10-05',to:'2026-10-05'},engineerIds:['e1','e2']});
  expect(bad.complete).toBe(false);
  expect(bad.unknown).toBe(1);

  // Item 4a: GPS gap note appears on the Road card when one of two trips lacks full GPS.
  const profiles=[
   {id:'adm',role:'admin',full_name:'Менеджер',active:true},
   {id:'e1',role:'engineer',full_name:'Инженер 1',active:true},
   {id:'e2',role:'engineer',full_name:'Инженер 2',active:true},
  ];
  const tripNoGps={...trip,id:'t2',number:502,fact_km:120};
  const data={
   orders,
   trips:[trip,tripNoGps],
   links:[{trip_id:'t1',order_id:'o1'},{trip_id:'t2',order_id:'o1'}],
   stays:[...stays,{...stays[0],id:'s2',trip_id:'t2'}],
   tracks, // no track for t2
   groups:[],profiles,settings,notices:[],
  };
  const state={from:'2026-10-05',to:'2026-10-05',warranty:'any',statsBranches:branchState(),
   warrantyKm:{key:'t1,t2',data:new Map([['t1',{share:0.25}],['t2',{share:0}]]),error:false}};
  const rows=[{kind:'road',person:'e1',date:'2026-10-05',start:6,end:8,trip_id:'t1'}];
  const sum=plannerStatistics(data,state,['e1','e2'],rows);
  expect(sum.road.known).toBe(1);
  expect(sum.road.unknown).toBe(1);
  const html=plannerStatisticsHTML(data,state,profiles[0],sum,['e1','e2'],rows);
  expect(html).toContain('без полного GPS: 1 из 2 выездов');
 });
});

describe('Variant A · читаемые итоги и границы периода',()=>{
 const day='2026-10-05',state={from:day,to:day,warranty:'any',statsBranches:branchState(true)};
 const profiles=[{id:'e1',role:'engineer',full_name:'Инженер 1'},{id:'e2',role:'engineer',full_name:'Инженер 2'}];
 const data={settings,profiles,orders,stays,tracks,trips:[trip],links:[{trip_id:trip.id,order_id:'o1'}],notices:[]};
 const people=['e1','e2'];
 it('shows two additional independent branches and separates time on the vehicle from team hours',()=>{
  const s=plannerStatistics(data,state,people,[]);
  expect(s.metrics.sources.trips[0]).toMatchObject({durationPlan:12,durationFact:14});
  const html=plannerStatisticsHTML(data,state,{role:'admin'},s,people,[]);
  expect(html).toContain('data-key="road"');
  expect(html).toContain('data-key="duration"');
  expect(html).toContain('pg-b-seg trip-road');
  expect(html).toContain('pg-b-seg trip-wait');
  expect(html).toContain('на объектах 9 ч + дорога 4,5 ч + ожидание / прочее 0,5 ч');
  expect(s.road.hours).toBe(9);
  // В Киеве 16–19 на объекте и 19:30–22 в дороге, у двоих по 5,5 ч.
  expect(html).toContain('Сверхурочные <b>11 ч</b>');
  expect(html).toContain('class="actual-over"');
 });
 it('cannot report savings while one of the trips is still planned',()=>{
  const mixed={...data,trips:[trip,{...trip,id:'future',status:'assigned',started_at:null,finished_at:null,fact_km:null}]};
  const s=plannerStatistics(mixed,state,people,[]);
  expect(s.known).toBe(true);
  expect(s.complete).toBe(false);
  const html=plannerStatisticsHTML(mixed,state,{role:'admin'},s,people,[]);
  expect(html).toContain('Факт неполный');
  expect(html).not.toContain('Экономия');
  expect(html).toContain('измерено 14 ч');
 });
 it('does not lose a known duration or distance if another completed trip lacks measurements',()=>{
  const mixed={...data,trips:[trip,{...trip,id:'unknown',fact_km:null,started_at:null,finished_at:null}]};
  const s=plannerStatistics(mixed,state,people,[]);
  expect(s.metrics.kmFact).toBeNull();
  expect(s.metrics.averageTripKm).toBeNull();
  const html=plannerStatisticsHTML(mixed,state,{role:'admin'},s,people,[]);
  expect(html).toContain('измерено 220 км');
  expect(html).toContain('измерено 14 ч');
  expect(html).not.toContain('Экономия');
 });
 it('does not turn another crew’s GPS gap into a missing track for the selected team',()=>{
  const other={...trip,id:'other',engineer_ids:['e3'],fact_km:null};
  const s=plannerStatistics({...data,trips:[trip,other]},state,people,[]);
  expect(s.road).toMatchObject({known:1,unknown:0,complete:true,hours:9});
 });
 it('apportions accepted office time once across the entire assignment before filtering by day',()=>{
  const next='2026-10-06';
  const office={...orders[0],date_to:next,work_mode:'depot',fin_summary:{depot_accepted:true,fact_hours_by_person:{e1:12}}};
  const group={order_id:office.id,kind:'work',people:['e1'],parts:[{date:day,start:8,end:12},{date:next,start:8,end:10}]};
  const officeData={...data,trips:[],stays:[],tracks:[],links:[],orders:[office],groups:[group]};
  const hours=date=>plannerStatistics(officeData,{...state,from:date,to:date},['e1'],[]).fact;
  expect(hours(day)).toBeCloseTo(8);
  expect(hours(next)).toBeCloseTo(4);
 });
 it('keeps a zero fact distinct from 100% efficiency and a missing plan distinct from a saving',()=>{
  expect(metricBulletCard({key:'km',title:'Пробег',plan:125,fact:0,complete:true})).toContain('Эффективность —');
  expect(loadBulletCard({plan:null,fact:12,cap:16,complete:true})).not.toContain('Экономия');
 });
});

describe('Непринятый план',()=>{
 const day='2026-10-05';
 const segments=html=>[...html.matchAll(/class="pg-b-seg ([^"]+)" style="flex:([^ ]+) 1 0"/g)].map(m=>[m[1],Number(m[2])]);
 it('separates the plan of pending trips, assignments and selected shifts independently of GPS and actual amounts',()=>{
  const future={...trip,id:'t2',status:'finished',route_plan:{km:60,drive_h:2,work_h:16}};
  const order={...orders[0],id:'o2',status:'review'};
  const data={orders:[...orders,order],trips:[trip,future],links:[{trip_id:'t1',order_id:'o1'},{trip_id:'t2',order_id:'o2'}]};
  const metrics=dashboardMetrics({...data,period:{from:day,to:day},engineerIds:['e1','e2']});
  const rows=['t1','t2'].flatMap((id,i)=>[
   {trip_id:id,order_id:'o'+(i+1),date:day,kind:'work',start:8,end:12},
   {trip_id:id,date:day,kind:'road',start:6,end:8}
  ]);
  const partial=plannerPendingPlan(data,rows,metrics.sources,new Map([['t2',{share:.25}]]));
  expect(partial).toMatchObject({
   load:{total:6,war:2},work:{total:4,war:1.5},road:{total:2,war:.5},
   norm:{total:16,war:6},presence:{total:16,war:6},km:{total:60,war:15},duration:{total:10}
  });
  expect(partial.daily.get(day)).toEqual(partial.load);
  // Незакрытое задание не продлевает ожидание приёмки закрытого выезда.
  future.status='done';
  const closed=dashboardMetrics({...data,period:{from:day,to:day},engineerIds:['e1','e2']});
  expect(plannerPendingPlan(data,rows,closed.sources)).toMatchObject({norm:{total:16},km:{total:0},load:{total:0}});
 });
 it('keeps both pending colours at the right end with the same full plan and tab order',()=>{
  const data={plan:100,cap:120,fact:110,war:{plan:30,fact:20},pending:{total:40,war:15}};
  for(const warFirst of [true,false]){
   const html=loadBulletCard({...data,warFirst});
   const paid=['paid-plan',45],war=['war-plan',15],p=['paid-plan pg-plan-pending',25],w=['war-plan pg-plan-pending',15];
   expect(segments(html).slice(0,4)).toEqual(warFirst?[war,paid,w,p]:[paid,war,p,w]);
   expect(segments(html).slice(4)).toHaveLength(2);
   expect(html).toContain('не принято · гарантия · 15 ч');
   expect(html).toContain('Принято 60 из 100 ч плана');
   expect(html).not.toContain('Перерасход');
  }
 });
 it('does not equate fact/plan with acceptance and does not expose hidden warranty data',()=>{
  const card={key:'km',title:'Пробег',unit:'км',plan:200,fact:250,complete:false};
  const html=metricBulletCard({...card,pending:{total:50,war:25}});
  expect(segments(html)).toEqual([['paid-plan',150],['paid-plan pg-plan-pending',50],['paid-part',250]]);
  expect(html).toContain('<span class="pg-b-status part">Частично · принято 75%</span>');
  expect(html).toContain('Измерено 125% плана');
  expect(html).not.toContain('гарантия');
  expect(metricBulletCard(card)).not.toContain('pg-plan-pending');
  expect(segments(metricBulletCard({...card,fact:null,pending:{total:200}}))).toEqual([['paid-plan pg-plan-pending',200]]);
  expect(metricBulletCard({...card,plan:null,pending:{total:200}})).not.toContain('pg-plan-pending');
 });
 it('marks only the top of the day, retaining overtime and warranty portions',()=>{
  const html=loadChronology([{date:day,plan:12,cap:9,war:5,pending:{total:3,war:1},known:false}],{warranty:true});
  expect(html).toContain('не принято 3 ч (гарантия 1 ч)');
  expect(html).toContain('class="pg-plan-pending" style="bottom:75%;height:25%"');
  expect(html).toContain('class="over"');
  expect(html.match(/class="war"/g)).toHaveLength(2);
 });
 it('respects separate manual acceptance for non-field hours',()=>{
  const office={...orders[0],work_mode:'depot',status:'review',fin_summary:{depot_accepted:true}};
  const remote={...office,id:'r',work_mode:'remote',fin_summary:{depot_accepted:false}};
  const data={orders:[office,remote],trips:[]};
  const rows=data.orders.map(o=>({date:day,kind:'work',order_id:o.id,start:9,end:12}));
  expect(plannerPendingPlan(data,rows,{tasks:[],trips:[]})).toMatchObject({load:{total:3},work:{total:3},road:{total:0}});
 });
});

it('separates overtime by employee from fund excess in both series, even with pending plan',()=>{
 const html=loadChronology([{date:'2026-11-06',cap:18,plan:20,fact:16,known:true,over:5,actualOver:3,pending:{total:4}}],{complete:true});
 expect(html).toContain('План 20 ч, сверхурочные 5 ч, сверх фонда +2 ч, не принято 4 ч');
 expect(html).toContain('Факт 16 ч, сверхурочные 3 ч');
 expect(html).toContain('pg-above above-plan');
 expect(html).not.toContain('pg-above above-fact');
 expect(html).toContain('class="actual-over"');
 expect(html).toContain('class="over"');
 const card=loadBulletCard({cap:18,plan:20,fact:16,complete:true,overPlan:5,overFact:{total:3},pending:{total:4}});
 expect(card).toContain('--ot-width:25%');
 expect(card).toContain('--above-width:10%');
 expect(card).toContain('Сверхурочные по плану <b>5 ч</b>');
 expect(card).toContain('Сверхурочные <b>3 ч</b>');
 expect(card).toContain('не принято');
 expect(card).not.toMatch(/номинал|сверх нормы/i);
 expect(statKpiTiles({cap:18,plan:20,fact:null})).toContain('Сверх фонда +2 ч');
});

describe('Доработки графиков 23.12',()=>{
 it('keeps tiles on the measured part while the fact is incomplete',()=>{
  const tiles=statKpiTiles({cap:288,plan:110.4,fact:48.8,complete:false,war:{plan:13.4,fact:8.5},overFact:{total:0.7,war:0}});
  expect(tiles).toContain('измерено 44% плана · итог после подтверждения');
  expect(tiles).toContain('план 38% · по плану свободно 177,6 ч');
  expect(tiles).toContain('% измеренного');
  expect(tiles).toContain('0,7 ч · все основные');
  expect(tiles).toContain('63% плана гарантии · без разницы до подтверждения');
  // Пока факт неполный, разницы с полным планом нет ни в одной плитке.
  expect(tiles).not.toMatch(/−4,9|Свободно 239|Перерасход|Экономия/);
  expect(tiles.match(/class="pg-b-micro"/g)).toHaveLength(4);
 });
 it('shows the warranty tile only when there are warranty hours',()=>{
  expect(statKpiTiles({cap:36,plan:20,fact:27,complete:true,war:{plan:0,fact:0}})).not.toContain('data-stat-kpi="war"');
  expect(statKpiTiles({cap:36,plan:20,fact:27,complete:true,war:null})).toContain('style="--n:3"');
  const done=statKpiTiles({cap:36,plan:20,fact:27,complete:true,war:{plan:4,fact:6}});
  expect(done).toContain('+2 ч к плану');
  expect(done).toContain('Перерасход +7 ч к плану 20 ч');
  expect(done).toContain('план 56% · свободно 9 ч');
  expect(statKpiTiles({cap:36,plan:20,fact:10,complete:false,war:{plan:0,fact:2}})).toContain('гарантии не было в плане');
 });
 it('draws the plan as a thin tick across the fact and shows only the signs used',()=>{
  const part=loadBulletCard({cap:288,plan:110.4,fact:48.8,complete:false,war:{plan:0,fact:0}});
  expect(part).toContain('class="pg-b-target"');
  expect(part).not.toContain('pg-b-dim');
  expect(part).not.toContain('pg-b-status');
  expect(part).not.toContain('Гарантия слева');
  expect(part).not.toMatch(/гарантия|разница с планом|сверх фонда|pg-b-overzone/);
  expect(part).toContain('<span><i class="fact-solid"></i>факт</span>');
  expect(part).toContain('Измерено 48,8 из 110,4 ч плана — <b>44%</b>, итог после подтверждения факта');
  // Шкала по данным: фонд плюс 6%, фонд — на 94,3% ширины дорожки.
  expect(part).toContain('<span style="--at:calc(var(--k,1) * 94.340%)">Фонд 288 ч</span>');
  const over=loadBulletCard({cap:18,plan:20,fact:16,complete:true});
  expect(over).toContain('pg-b-overzone');
  expect(over).toContain('<span><i class="excess"></i>сверх фонда</span>');
 });
 it('keeps yellow for warranty only: waiting time is neutral',()=>{
  const trip=metricBulletCard({key:'trip',title:'Продолжительность выездов',unit:'ч',plan:208.7,fact:189.8,complete:true,
   factSegs:[{v:120.3,kind:'paid'},{v:54,kind:'road'},{v:15.5,kind:'wait'}]});
  expect(trip).toContain('pg-b-seg trip-wait');
  expect(trip).toContain('<span class="pg-b-status good">Экономия −18,9 ч</span>');
  expect(trip).toContain('class="pg-b-dim good"');
  expect(trip).toContain('>−18,9</b>');
 });
 it('groups a long period into weeks with the same plan, fact and fund',()=>{
  const days=[];
  for(let t=Date.UTC(2026,10,1);t<=Date.UTC(2026,11,16);t+=864e5){
   const date=new Date(t).toISOString().slice(0,10),wd=new Date(t).getUTCDay(),work=wd>0&&wd<6;
   days.push({date,plan:work?4:0,cap:work?9:0,war:work?1:0,fact:work&&date<'2026-11-20'?5:0,known:work&&date<'2026-11-20',pending:date==='2026-11-10'?{total:2,war:1}:null});
  }
  const weeks=weeklyDays(days);
  expect(weeks.map(w=>w.date+'…'+w.to)).toEqual(['2026-11-01…2026-11-01','2026-11-02…2026-11-08','2026-11-09…2026-11-15',
   '2026-11-16…2026-11-22','2026-11-23…2026-11-29','2026-11-30…2026-12-06','2026-12-07…2026-12-13','2026-12-14…2026-12-16']);
  expect(weeks[2]).toMatchObject({plan:20,cap:45,war:5,fact:25,known:true,pending:{total:2,war:1}});
  expect(weeks[3]).toMatchObject({fact:20,known:true});
  expect(weeks[4].known).toBe(false);
  expect(weeks.reduce((n,w)=>n+w.plan,0)).toBe(days.reduce((n,d)=>n+d.plan,0));
  const html=loadChronology(weeks,{weeks:true,breakUnknown:true,skipOff:true});
  expect(html).toContain('data-date="2026-11-09" data-to="2026-11-15"');
  expect(html).toContain('Неделя 09.11–15.11 · Фонд недели 45 ч');
  expect(html).toContain('>9–15</span>');
  const card=chronoCard({chart:html,period:'01.11 — 16.12',workDays:33,cap:288,weeks:true});
  expect(card).toContain('data-pw="stats-chrono" data-value="weeks" aria-pressed="true"');
  expect(card).toContain('чел·ч в неделю');
  expect(chronoCard({chart:html,period:'05.10',workDays:1})).not.toContain('stats-chrono');
 });
 it('marks weekends and the first day of a month in the daily chronology',()=>{
  const html=loadChronology([{date:'2026-11-30',plan:4,cap:9},{date:'2026-12-01',plan:4,cap:9},{date:'2026-12-05',plan:0,cap:0}]);
  expect(html).toContain('class="pg-chrono-day month"');
  expect(html).toContain('class="pg-chrono-day off"');
 });
});
