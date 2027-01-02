import {it,expect} from 'vitest';
import {plannerUnplanned} from '../src/core/planner-workspace.js';
import {overviewQueue} from '../src/planner-overview.js';

// П. 16: задания без размещения — одно правило для лотка над графиком, строки обзора и меню правой кнопки.
const from='2026-10-05',to='2026-10-11';
const order=(id,extra={})=>({id,number:Number(id.slice(1)),title:'Задание '+id,status:'assigned',date_from:null,date_to:null,engineer_ids:[],lead_engineer:null,fin_summary:{chain_hours:2},...extra});
const data=extra=>({groups:[],orders:[],trips:[],links:[],requests:[],profiles:[],orderPlanHours:{},settings:{},...extra});

it('lists active tasks without any bar, undated or with a window crossing the period',()=>{
 const orders=[
  order('o1'),order('o2',{date_from:'2026-10-07',date_to:'2026-10-20'}),
  order('o3',{date_from:'2026-10-12'}),order('o4',{date_to:'2026-10-04',date_from:'2026-10-01'}),
  order('o5',{status:'completed'}),order('o6',{status:'review'}),order('o7',{status:'cancelled'}),
  order('o8'),order('o9')];
 const groups=[{source_key:'work:o8',kind:'work',order_id:'o8',people:['a'],parts:[{id:'p',date:'2026-10-06',start:9,end:11,offset:0}]}];
 // o9 размещено в другом периоде: часы плана есть только у размещённых заданий.
 const list=plannerUnplanned(data({orders,groups,orderPlanHours:{o8:2,o9:3}}),from,to);
 expect(list.map(x=>x.order.id)).toEqual(['o2','o1']);
});

it('marks tasks whose time a trip sets and tasks without planned hours, and puts them after the placeable ones',()=>{
 const orders=[order('o1',{fin_summary:{chain_hours:0}}),order('o2',{date_to:'2026-10-09'}),order('o3'),order('o4',{fin_summary:null}),order('o5',{date_to:'2026-10-06'}),order('o6')];
 const trips=[{id:'t1',status:'planned'},{id:'t2',status:'cancelled'},{id:'t3',status:'planned',deleted_at:'2026-10-01'}];
 const links=[{trip_id:'t1',order_id:'o3'},{trip_id:'t2',order_id:'o6'},{trip_id:'t3',order_id:'o6'}];
 const list=plannerUnplanned(data({orders,trips,links}),from,to);
 expect(list.map(({order:o,hours,blocker})=>[o.id,hours,blocker])).toEqual([['o5',2,''],['o2',2,''],['o4',null,''],['o6',2,''],['o1',0,'hours'],['o3',2,'trip']]);
});

it('the overview row «Без размещения» shows the same tasks with the reason',()=>{
 const orders=[order('o1',{fin_summary:{chain_hours:0}}),order('o2',{date_to:'2026-10-09'}),order('o9')];
 const rows=overviewQueue(data({orders,orderPlanHours:{o9:3}}),{from,to},{admin:true});
 const unplanned=rows.find(r=>r.id==='unplanned');
 expect(unplanned.items.map(i=>i.detail)).toEqual(['№2 · срок 09.10','№1 · без срока · нет плановых часов']);
});

it('the tray above the graph: only for those who place tasks, on a computer, with the reason on blocked chips',async()=>{
 const {plannerTrayHTML}=await import('../src/planner-view.js');
 const orders=[order('o1',{fin_summary:{chain_hours:0}}),order('o2',{date_to:'2026-10-09'}),order('o3',{date_to:'2026-10-01',date_from:'2026-09-28',title:'Просрочено'})];
 const d=data({orders,trips:[{id:'t1',status:'planned'}],links:[]}),state={canPlace:true,mobile:false,mode:'graph',from,to};
 expect(plannerTrayHTML(d,{...state,canPlace:false})).toBe('');expect(plannerTrayHTML(d,{...state,mobile:true})).toBe('');expect(plannerTrayHTML(d,{...state,mode:'stats'})).toBe('');
 expect(plannerTrayHTML(data({}),state)).toBe('');
 const html=plannerTrayHTML(d,{...state,from:'2026-09-28'});
 expect(html).toContain('aria-label="Без размещения: 3"');expect([...html.matchAll(/data-id="(o\d)"/g)].map(m=>m[1])).toEqual(['o3','o2','o1']);
 expect(html).toContain('data-blocker="hours"');expect(html).toContain('<span class="pw-tray-tag">нет часов</span>');
 expect(html).toMatch(/<span class="pw-tray-due" data-late="true">срок 01\.10<\/span>/);
 expect(html).toContain('aria-label="Задание №2 · Задание o2 · 2 ч · срок 09.10 · перетащите на дорожку человека"');
});
