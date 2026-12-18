import {describe,it,expect} from 'vitest';
import {plannerWarrantyLoad} from '../src/core/planner-statistics.js';
import {orderWarrantyShare} from '../src/core/dashboard-metrics.js';
import {warrantyRings,loadCard} from '../src/fin/plan-fact-grid.js';
import {loadChronology,smoothPath} from '../src/fin/load-chart.js';

const works=(rows,status='in_progress')=>({status,fin_summary:{works:rows}});
const data={orders:[
 {id:'a',...works([{plan_man_hours:6,warranty:true},{plan_man_hours:2}])},
 {id:'b',...works([{plan_man_hours:4,done_hours:5,warranty:true},{plan_man_hours:4,done_hours:5}],'completed')},
]};

describe('warranty load',()=>{
 it('takes the task share from work terms, plan and accepted fact',()=>{
  expect(orderWarrantyShare(data.orders[0])).toEqual({plan:.75,fact:.75});
  expect(orderWarrantyShare(data.orders[1])).toEqual({plan:.5,fact:.5});
  expect(orderWarrantyShare(undefined)).toEqual({plan:0,fact:0});
 });
 it('splits work by task share and road by warranty circles',()=>{
  const rows=[{kind:'work',order_id:'a',start:8,end:12},{kind:'road',trip_id:'t',start:6,end:8},{kind:'work',order_id:'b',start:13,end:15}];
  const confirmed=[{orderId:'a',hours:4},{orderId:'b',hours:2},{orderId:null,hours:3}],road=[{tripId:'t',hours:1}];
  expect(plannerWarrantyLoad(data,rows,confirmed,road,()=>.5)).toMatchObject({plan:4*.75+2*.5+2*.5,fact:4*.75+2*.5+.5});
 });
 it('waits until every trip share is known',()=>{
  const rows=[{kind:'road',trip_id:'t',start:6,end:8}];
  expect(plannerWarrantyLoad(data,rows,[],[],()=>null)).toBeNull();
 });
 it('keeps a daily split of warranty hours for the chronology',()=>{
  const rows=[{kind:'work',order_id:'a',date:'2026-11-02',start:8,end:12},{kind:'road',trip_id:'t',date:'2026-11-03',start:6,end:8}];
  const r=plannerWarrantyLoad(data,rows,[{orderId:'a',hours:4,date:'2026-11-02'}],[],()=>.5);
  expect(r.daily.get('2026-11-02')).toEqual({plan:3,fact:3});
  expect(r.daily.get('2026-11-03')).toEqual({plan:1,fact:0});
 });
 it('draws the load card against the whole fund with the fund named',()=>{
  const html=loadCard({cap:36,plan:20,fact:null,complete:false,war:{plan:12,fact:0},chart:'<i id="chart"></i>',period:'01.11 — 06.12'});
  expect(html).toContain('pg-ring-card pg-load');
  expect(html).toContain('фонд 36 ч · план 20 ч · измерено — ч · факт неполный');
  expect(html).toContain('aria-label="План: загрузка 56% фонда, гарантия 33% фонда, 60% загрузки, 12 из 20 ч"');
  expect(html).toMatch(/<text x="60" y="62">56%<\/text><text class="sub" x="60" y="80">гарантия 33%<\/text>/);
  expect(html).toContain('aria-label="Факт: нет данных"');
  expect(html).toContain('id="chart"');
  expect(html).toContain('свободно · фонд дня');
 });
 it('shows load without a warranty arc to those who do not see warranty',()=>{
  const html=loadCard({cap:40,plan:10,fact:8,complete:true});
  expect(html).toContain('aria-label="План: загрузка 25% фонда, 10 из 40 ч фонда"');
  expect(html).not.toContain('гарантия');
 });
 it('puts the explanation next to each share ring',()=>{
  const html=warrantyRings([{title:'Нормочасы',unit:'нормо-ч',plan:[36,96],fact:[12,48],factNote:'по принятой части'}]);
  expect(html).toContain('pg-ring-pair');
  expect(html).toContain('<small>гарантия 36 нормо-ч</small><small>из 96 нормо-ч</small>');
  expect(html).toContain('<small>по принятой части</small>');
 });
});

describe('load chronology',()=>{
 const days=[
  {date:'2026-11-06',plan:8,war:4,fact:7,known:true,cap:9},
  {date:'2026-11-07',plan:0,war:0,fact:0,known:false,cap:0},
  {date:'2026-11-08',plan:0,war:0,fact:0,known:false,cap:0},
  {date:'2026-11-09',plan:6,war:0,fact:6.5,known:true,cap:9},
  {date:'2026-11-10',plan:9,war:0,fact:8,known:true,cap:9},
 ];
 it('keeps one clickable column per day with plan, warranty part, measured part and fund',()=>{
  const html=loadChronology(days,{warranty:true});
  expect(html.match(/data-pw="stats-day"/g)).toHaveLength(5);
  expect(html).toContain('aria-label="06.11: план 8 ч, из них гарантия 4 ч, измерено 7 ч, фонд 9 ч"');
  expect(html).toContain('aria-label="07.11: план 0 ч, факт неизвестен, фонд 0 ч"');
  expect(html).toContain('class="pg-chrono-day off"');
  expect(html).toContain('<small>ноя</small>');
 });
 it('breaks the fact line on days without measurements and joins the plan through every day',()=>{
  const html=loadChronology(days);
  expect(html.match(/<path class="plan"/g)).toHaveLength(1);
  // 06.11 стоит один — линии из одной точки нет; 09.11–10.11 — одна линия.
  expect(html.match(/<path class="fact"/g)).toHaveLength(1);
  expect(html).not.toContain('class="war"');
 });
 it('smooths without overshooting below zero or above the peaks',()=>{
  const path=smoothPath([[0,100],[10,0],[20,100],[30,100],[40,20]]);
  const ys=[...path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(m=>Number(m[2]));
  expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
  expect(Math.max(...ys)).toBeLessThanOrEqual(100);
  expect(path.startsWith('M0,100 C')).toBe(true);
 });
});
