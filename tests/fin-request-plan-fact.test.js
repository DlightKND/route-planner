import {describe,it,expect} from 'vitest';
import {buildRequestPlanFact,renderRequestPlanFact,taskStatusLabel,tripStatusLabel} from '../src/fin/request-plan-fact.js';

const plan={labor_revenue:1000,labor_cost:600,man_hours:10,materials_sale:200,materials_cost:120,transport_income:500,transport_cost:300,income:1700,cost:1020};
const base={plan,fact:null,plan_km:80,fact_km:null,work_fact:false,trip_fact:false,work_pending:true,trip_pending:true,
  tasks:[{task_id:'t1',number:7,title:'Ремонт',status:'in_progress',closed:false,plan:{man_hours:10,income:1700,cost:1020},fact:null}],
  trips:[{trip_id:'r1',number:58,status:'planned',vehicle:'Ford',accepted:false,plan:{km:80,income:500,cost:300},fact:null}]};

describe('request plan/fact model',()=>{
  it('shows plan for all tasks and dashes before any fact',()=>{
    const m=buildRequestPlanFact({plan_fact:base});
    expect(m.totals).toEqual({planIncome:1700,planCost:1020,factIncome:null,factCost:null});
    expect(m.partial).toBe(true);
    expect(m.rows.map(r=>[r.label,r.plan,r.fact])).toEqual([['Трудозатраты',10,null],['Доля пробега',80,null],['Результат',680,null]]);
    expect(m.breakdown[0].rows.map(r=>r.fact)).toEqual([null,null,null]);
    const html=renderRequestPlanFact(m);
    expect(html).toContain('Нет факта');
    expect(html).toContain('Вся заявка');
    expect(html).toContain('data-fin-open-task="t1"');
    expect(html).toContain('data-tree="more:rides"');
  });
  it('keeps work and transport facts apart',()=>{
    const fact={...plan,man_hours:0,labor_revenue:0,labor_cost:0,materials_sale:0,materials_cost:0,transport_income:550,transport_cost:280,income:550,cost:280};
    const m=buildRequestPlanFact({plan_fact:{...base,fact,trip_fact:true,trip_pending:false,fact_km:75,
      tasks:[{...base.tasks[0],fact:{man_hours:null,income:550,cost:280}}],
      trips:[{...base.trips[0],accepted:true,fact:{km:75,income:550,cost:280}}]}});
    expect(m.rows[0].fact).toBeNull();
    expect(m.rows[1].fact).toBe(75);
    expect(m.breakdown[0].rows.map(r=>r.fact)).toEqual([null,null,550]);
    expect(m.trips[0].stage.label).toBe('Факт принят');
  });
  it('has an empty state without tasks',()=>{
    expect(renderRequestPlanFact(buildRequestPlanFact({plan_fact:{...base,tasks:[],trips:[]}}))).toContain('План и факт появятся после добавления заданий.');
  });
  it('labels statuses',()=>{
    expect(taskStatusLabel({closed:true,status:'completed'}).label).toBe('Закрыто');
    expect(taskStatusLabel({closed:false,status:'review'})).toEqual({label:'На проверке',tone:'attention'});
    expect(tripStatusLabel({accepted:false,status:'finished'}).label).toBe('Ждёт сверки');
  });
});
