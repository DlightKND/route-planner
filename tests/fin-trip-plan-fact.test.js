import {describe,it,expect} from 'vitest';
import {buildTripPlanFact,saveTripIncome} from '../src/fin/trip-plan-fact.js';
import {statDelta,tableValue,compactDelta} from '../src/fin/plan-fact-ui.js';

const planView={status:'finished',route_km:120,days:2,nights:1,plan_income:{km:1000,per_diem:600,lodging:400,total:2000},plan_cost:{km:700,per_diem:300,lodging:200,total:1200},
 circles:[{task_id:'t1',task_number:202,task_title:'Замена',state:'fixed',income:{total:1200},share_km_pct:60,share_duration_pct:50,plan_cost_split:{total:700}},
  {task_id:'t2',task_number:204,task_title:'Ремонт',state:'fixed',income:{total:800},share_km_pct:40,share_duration_pct:50,plan_cost_split:{total:500}},
  {task_id:'t3',task_number:205,state:'cancelled',income:{total:100}}]};

describe('trip plan/fact model',()=>{
 it('keeps unknown facts empty before acceptance',()=>{
  const m=buildTripPlanFact(planView,{accepted:false});
  expect(m.totals).toEqual({planIncome:2000,planCost:1200,factIncome:null,factCost:null});
  expect(m.rows.map(r=>[r.label,r.plan,r.fact])).toEqual([['Пробег',120,null],['Дни выезда',2,null],['Результат',800,null]]);
  expect(m.allocation.map(r=>r.number)).toEqual([202,204]);
  expect(m.allocation[0]).toMatchObject({incomePlan:1200,incomeFact:null,costPlan:700,costFact:null,over:false});
 });
 it('uses accepted facts and flags overspent tasks',()=>{
  const fact={accepted:true,revision:2,fact_km:150,fact_days:3,fact_nights:2,plan_income:planView.plan_income,plan_cost:{...planView.plan_cost,days:2,nights:1,km_route:120},
   fact_income:{km:1000,per_diem:600,lodging:400,total:2000},fact_cost:{km:900,per_diem:450,lodging:400,total:1750},
   split:[{task_id:'t1',fact_income:1200,cost_total:1000,share_km_pct:60,share_duration_pct:50},{task_id:'t2',fact_income:800,cost_total:450}],income_locked:false};
  const m=buildTripPlanFact(planView,fact);
  expect(m.rows[2]).toMatchObject({plan:800,fact:250});
  expect(m.allocation.map(r=>r.over)).toEqual([true,false]);
  expect(m.breakdown[0].rows[0]).toMatchObject({label:'Ночи',plan:1,fact:2});
  expect(m.breakdown[2].rows.map(r=>r.fact)).toEqual([900,450,400]);
 });
 it('hides money for engineers',()=>{
  const m=buildTripPlanFact({...planView,hide_money:true},{accepted:false});
  expect(m.rows.map(r=>r.label)).toEqual(['Пробег','Дни выезда']);
  expect(m.breakdown).toHaveLength(1);
 });
 it('formats deltas without inventing zeros',()=>{
  expect(statDelta({plan:120,fact:150})).toBe('+25,00%');
  expect(statDelta({plan:120,fact:null})).toBe('—');
  expect(tableValue(null,'грн')).toBe('—');
  expect(compactDelta(700,1000)).toContain('fin-pf-over');
  expect(compactDelta(700,null)).toBe('—');
 });
});

describe('explicit trip income changes',()=>{
 it('requires three amounts, a reason and uses the current settlement revision',async()=>{
  const calls=[];
  const db={rpc:async(name,args)=>{calls.push({name,args});return {data:{revision:3}};}};
  const model={revision:2},valid={km:'0',per_diem:'32,25',lodging:'200.01',reason:' Принято клиентом '};
  for(const wrong of [{km:''},{per_diem:'-1'},{lodging:'0.001'},{reason:' '}]) {
   await expect(saveTripIncome(db,'trip',model,{...valid,...wrong})).rejects.toThrow();
  }
  expect(calls).toHaveLength(0);
  expect(await saveTripIncome(db,'trip',model,valid)).toEqual({revision:3});
  expect(calls).toMatchObject([{name:'fin_trip_income_correct',args:{p_trip_id:'trip',p_revision:2,p_reason:'Принято клиентом',p_fact_income:{km:0,per_diem:32.25,lodging:200.01}}}]);
 });
});
