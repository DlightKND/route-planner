import {describe,it,expect} from 'vitest';
import {buildRequestPlanFact} from '../src/fin/request-plan-fact.js';
import {buildPeriodPlanFact,initialGridState,renderPlanFact} from '../src/fin/plan-fact-view.js';
import {treeAction} from '../src/fin/plan-fact-controller.js';
import {officeCosts} from '../src/fin/plan-fact-data.js';

// График, этап 3а: время событий по заявке — в её расходе (ответ fin_event_costs).
const plan={labor_revenue:1000,labor_cost:600,man_hours:10,materials_sale:200,materials_cost:120,transport_income:500,transport_cost:300,income:1700,cost:1020};
const fact={...plan,labor_cost:650,cost:1070};
const view=(over={})=>({job_id:'j1',plan_fact:{plan,fact,plan_km:80,fact_km:80,work_fact:true,trip_fact:true,work_pending:false,trip_pending:false,
 tasks:[{task_id:'t1',number:7,title:'Ремонт',status:'completed',closed:true,plan:{man_hours:10,income:1700,cost:1020},fact:{man_hours:11,income:1700,cost:1070}}],
 trips:[{trip_id:'r1',number:58,status:'done',vehicle:'Ford',accepted:true,plan:{km:80,income:500,cost:300},fact:{km:80,income:500,cost:300}}],...over}});
const ev=(id,title,date,start,end,people,state,{kind='office',job=101}={})=>{
 const hours=(end-start)*people.length,past=state==='done'?hours:0;
 return {id,job_id:'j1',job_number:job,kind,title,date,start_h:start,end_h:end,state,people:people.map(name=>({id:name,name})),hours,past_hours:past,rate:700,plan_cost:hours*700,fact_cost:past*700};
};
const events=(list)=>{
 const s=k=>list.reduce((a,e)=>a+e[k],0);
 return {job_id:'j1',events:list,plan:{hours:s('hours'),cost:s('plan_cost')},fact:{hours:s('past_hours'),cost:s('fact_cost')},pending_hours:s('hours')-s('past_hours')};
};
const done=events([ev('e1','Отчёт по выезду','2026-10-06',9,10.5,['Иван'],'done'),ev('e2','Разбор с клиентом','2026-10-07',12,13,['Анна','Иван'],'done',{kind:'meeting'})]);
const later=events([...done.events,ev('e3','Подготовка документов','2026-10-08',9,11,['Иван'],'ahead',{kind:'training'})]);
const text=html=>html.replace(/<[^>]+>/g,' ').replace(/\u00a0/g,' ').replace(/\s+/g,' ');
const row=(html,label)=>text(html.split(`<span class="pg-t"`).find(x=>x.includes('>'+label+'<'))||'');

describe('office time of a request',()=>{
 it('counts only finished events as the fact',()=>{
  const o=officeCosts(events([ev('a','A','2026-10-06',9,10,['И'],'done'),ev('b','B','2026-10-07',12,14,['И'],'now'),ev('c','C','2026-10-08',9,10,['И'],'ahead')]));
  expect(o.events.map(e=>[e.state,e.hours[1],e.values[3]])).toEqual([['done',1,70000],['now',null,null],['ahead',null,null]]);
  expect(o.values).toEqual([0,0,280000,70000]);
  expect(o.pending).toBe(true);
  expect(officeCosts({events:[]})).toBeNull();
  expect(officeCosts(null)).toBeNull();
 });
 it('adds the event cost to the request expense, the result and the volume table',()=>{
  const m=buildRequestPlanFact(view(),done);
  expect(m.totals).toEqual({planIncome:1700,planCost:1020+2450,factIncome:1700,factCost:1070+2450});
  expect(m.partial).toBe(false);
  expect(m.rows[2]).toMatchObject({label:'Результат',plan:1700-3470,fact:1700-3520});
  const state=treeAction(treeAction(initialGridState(m),'office:j1'),'more:volume');
  const html=renderPlanFact(m,state);
  expect(row(html,'Офис и совещания')).toContain('на нас');
  expect(text(html)).toContain('2 события · 3,5 чел·ч по себестоимости часа · факт — по графику');
  expect(text(html)).toContain('Разбор с клиентом на нас Прошло Совещание · 07.10, 12:00–13:00 · Анна, Иван · 2 чел·ч');
  expect(text(html)).toContain('Офис и совещания чел·ч 3,5 3,5 0');
  // Без событий — прежние суммы и ветки.
  const plain=buildRequestPlanFact(view());
  expect(plain.totals.planCost).toBe(1020);
  expect(renderPlanFact(plain,initialGridState(plain))).not.toContain('Офис и совещания');
 });
 it('keeps the request partial while an event is still ahead and says so',()=>{
  const m=buildRequestPlanFact(view(),later);
  expect(m.partial).toBe(true);
  expect(m.totals.planCost).toBe(1020+3850);
  expect(m.totals.factCost).toBe(1070+2450);
  const html=renderPlanFact(m,treeAction(initialGridState(m),'office:j1'));
  expect(text(html)).toContain('Часть событий по заявке ещё впереди.');
  expect(text(html)).toContain('Подготовка документов на нас Впереди Обучение · 08.10, 09:00–11:00 · Иван · 2 чел·ч');
 });
 it('does not make a request fact out of events alone',()=>{
  const m=buildRequestPlanFact(view({fact:null,work_fact:false,trip_fact:false,work_pending:true,trip_pending:true,
   tasks:[{...view().plan_fact.tasks[0],closed:false,status:'assigned',fact:null}],trips:[{...view().plan_fact.trips[0],accepted:false,status:'planned',fact:null}]}),done);
  expect(m.totals.factCost).toBeNull();
  expect(m.totals.planCost).toBe(1020+2450);
 });
 it('puts events of the period into its expense with the request number',()=>{
  const fin={from:'2026-10-01',to:'2026-10-31',complete:true,plan:{revenue:1700,cost:1020,work:1000,parts:200,labor:600,parts_cost:120,road:500,travel_cost:300,margin:40},
   fact:{revenue:1700,cost:1070,work:1000,parts:200,labor:650,parts_cost:120,road:500,travel_cost:300,margin:37.1},tasks:[],trips:[],tasks_closed:1,trips_accepted:1};
  const m=buildPeriodPlanFact(fin,done);
  expect(m.values).toEqual([170000,170000,(1020+2450)*100,(1070+2450)*100]);
  expect(m.complete).toBe(true);
  const html=renderPlanFact(m,treeAction(initialGridState(m),'office:period'));
  expect(text(html)).toContain('2 события по заявкам');
  expect(text(html)).toContain('Отчёт по выезду на нас Прошло Заявка №101 · Офис · 06.10, 09:00–10:30 · Иван · 1,5 чел·ч');
  expect(text(html)).toContain('Всё за период Приход 1 700 1 700 0 Расход 3 470 3 520 +50');
  expect(buildPeriodPlanFact(fin,later).complete).toBe(false);
  expect(buildPeriodPlanFact(fin).values).toEqual([170000,170000,102000,107000]);
 });
});
