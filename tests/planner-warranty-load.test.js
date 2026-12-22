import {describe,it,expect} from 'vitest';
import {plannerWarrantyLoad} from '../src/core/planner-statistics.js';
import {orderWarrantyShare} from '../src/core/dashboard-metrics.js';
import {warrantyRings,loadCard} from '../src/fin/plan-fact-grid.js';
import {loadChronology,smoothPath,plannedOvertime} from '../src/fin/load-chart.js';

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
  expect(html).toMatch(/<text x="60" y="60">56%<\/text><text class="sub" x="60" y="76">гарантия 33%<\/text>/);
  expect(html).toContain('aria-label="Факт: нет данных"');
  expect(html).toContain('id="chart"');
  expect(html).toContain('граница фонда');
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
 it('draws the daily fund as a step line and marks hours above it',()=>{
  const over=[{date:'2026-11-06',plan:11,war:0,fact:0,known:false,cap:9},{date:'2026-11-07',plan:3,war:0,fact:0,known:false,cap:0},{date:'2026-11-09',plan:6,war:0,fact:0,known:false,cap:9}];
  const html=loadChronology(over);
  expect(html).toMatch(/<path class="fund" d="M0,[\d.]+ H10 M20,[\d.]+ H30"\/>/);
  expect(html).toContain('План 11 ч, сверхурочные 2 ч, сверх фонда +2 ч');
  expect(html).toContain('сверхурочные 3 ч, сверх фонда +3 ч');
  expect(html.match(/class="over"/g)).toHaveLength(2);
  expect(plannedOvertime(over)).toBe(5);
 });
 it('counts overtime per person for a group: one person\'s overtime is not offset by another\'s free time',()=>{
  const group=[{date:'2026-11-06',plan:16,war:0,fact:0,known:false,cap:18,over:2,overWho:[['Иван Коваленко',2]]}];
  const html=loadChronology(group);
  expect(html).toContain('План 16 ч, сверхурочные 2 ч (Иван Коваленко 2 ч)');
  expect(html).not.toContain('сверх фонда');
  expect(html).not.toContain('pg-above');
  expect(html).toMatch(/class="over" style="bottom:[\d.]+%;height:[\d.]+%"/);
  expect(plannedOvertime(group)).toBe(2);
 });
 it('keeps one clickable column per day with plan, warranty part, measured part and fund',()=>{
  const html=loadChronology(days,{warranty:true});
  expect(html.match(/data-pw="stats-day"/g)).toHaveLength(5);
  // Четыре гарантийных часа из восьми занимают половину столбика при любой шкале.
  expect(html).toContain('<i class="war" style="height:50%"></i>');
  expect(html).toContain('aria-label="06.11 · Фонд дня 9 ч\nПлан 8 ч, гарантия 4 ч\nИзмерено 7 ч"');
  expect(html).toContain('aria-label="07.11 · Фонд дня 0 ч\nПлан 0 ч\nФакт неизвестен"');
  expect(html).toContain('class="pg-chrono-day off"');
  expect(html).toContain('<small>ноя</small>');
 });
 it('draws one solid fact line over the past period: zero on days without plan, bridged over unmeasured planned days',()=>{
  const html=loadChronology(days);
  expect(html.match(/<path class="plan"/g)).toHaveLength(1);
  expect(html.match(/<path class="fact"/g)).toHaveLength(1);
  // 5 дней: 06.11 (7), 07–08.11 без плана (0), 09.11 (6,5), 10.11 (8) — все точки на линии.
  const fact=html.match(/<path class="fact" d="([^"]+)"/)[1];
  expect(fact.startsWith('M5,')).toBe(true);
  expect(fact.split(' C')).toHaveLength(5);
  expect(html).not.toContain('class="war"');
 });
 it('stops the fact line at today and skips planned days that are not measured yet',()=>{
  const gap=[{date:'2026-11-09',plan:6,war:0,fact:6,known:true,cap:9},{date:'2026-11-10',plan:8,war:0,fact:0,known:false,cap:9},
   {date:'2026-11-11',plan:7,war:0,fact:7,known:true,cap:9},{date:'2026-11-12',plan:7,war:0,fact:0,known:false,cap:9}];
  const fact=loadChronology(gap,{today:'2026-11-11'}).match(/<path class="fact" d="([^"]+)"/)[1];
  expect(fact.startsWith('M5,')).toBe(true);
  expect(fact.split(' C')).toHaveLength(2);
  expect(fact.endsWith(' 25,'+fact.split(' 25,')[1])).toBe(true);
  expect(loadChronology(gap.map(d=>({...d,known:false})))).not.toContain('class="fact"');
 });
 it('smooths without overshooting below zero or above the peaks',()=>{
  const path=smoothPath([[0,100],[10,0],[20,100],[30,100],[40,20]]);
  const ys=[...path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(m=>Number(m[2]));
  expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
  expect(Math.max(...ys)).toBeLessThanOrEqual(100);
  expect(path.startsWith('M0,100 C')).toBe(true);
 });
});

import {tripFieldWork,tripNormHours} from '../src/fin/field-work.js';
describe('trip field work',()=>{
 const circle=works=>({circle:{works}});
 const links=[circle([{selected:true,status:'planned',labor_hours:4},{selected:false,labor_hours:9},{selected:true,status:'cancelled',labor_hours:5}]),
  circle([{selected:true,status:'done',norm_hours:3,crew_size:2}])];
 it('counts man-hours of the works chosen into circles',()=>{
  expect(tripNormHours(links)).toBe(10);
  expect(tripNormHours([])).toBeNull();
 });
 it('shows the department KPIs for an accepted trip with its GPS speed',()=>{
  const html=tripFieldWork({level:'trip',accepted:true,rows:[{plan:100,fact:128}],links},{km:120,hours:2.5});
  expect(html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ')).toContain('Км на нормочас 12,8 км/нормо-ч Пробег выезда 128 км Средняя скорость GPS 48 км/ч');
  expect(html).toContain('По принятому выезду');
 });
 it('falls back to the plan before acceptance and waits for the track',()=>{
  const plan=tripFieldWork({level:'trip',accepted:false,rows:[{plan:100,fact:null}],links},undefined);
  expect(plan).toContain('Пробег выезда</dt><dd>100<');
  expect(plan).toContain('загружаем трек');
  expect(tripFieldWork({level:'trip',accepted:false,rows:[{plan:100}],links},{none:true})).toContain('Скорость появится после GPS-трека');
  expect(tripFieldWork({level:'task'})).toBe('');
 });
});
