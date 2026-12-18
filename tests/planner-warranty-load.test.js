import {describe,it,expect} from 'vitest';
import {plannerWarrantyLoad} from '../src/core/planner-statistics.js';
import {orderWarrantyShare} from '../src/core/dashboard-metrics.js';
import {warrantyRings} from '../src/fin/plan-fact-grid.js';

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
  expect(plannerWarrantyLoad(data,rows,confirmed,road,()=>.5)).toEqual({plan:4*.75+2*.5+2*.5,fact:4*.75+2*.5+.5});
 });
 it('waits until every trip share is known',()=>{
  const rows=[{kind:'road',trip_id:'t',start:6,end:8}];
  expect(plannerWarrantyLoad(data,rows,[],[],()=>null)).toBeNull();
 });
 it('draws the load ring against the whole fund',()=>{
  const html=warrantyRings([{title:'Загрузка',load:true,unit:'ч',plan:{war:12,load:20,cap:36},fact:null}]);
  expect(html).toContain('pg-ring-card load');
  expect(html).toContain('aria-label="План: гарантия 33% фонда из 56%, 60% загрузки, 12 из 20 ч"');
  expect(html).toContain('свободно');
  expect(html).toContain('aria-label="Факт: нет данных"');
 });
});
