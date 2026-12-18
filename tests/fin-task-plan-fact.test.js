import {branchState} from '../src/ui/branch-state.js';
import {initialTree,renderTree} from '../src/fin/plan-fact-tree.js';
import {describe,it,expect} from 'vitest';
import {buildTaskPlanFact,renderTaskPlanFact,workState} from '../src/fin/task-plan-fact.js';

const economics={plan:{man_hours:6,labor_revenue:6300,labor_cost:4200,materials_sale:100,materials_cost:60,transport_income:1500,transport_cost:1000,income:7900,cost:5260},
  fact:{man_hours:0,labor_revenue:0,labor_cost:0,materials_sale:0,materials_cost:0,transport_income:0,transport_cost:0,income:0,cost:0},hours:{presence:0,distributed:0,remainder:0}};
const work={work_id:'w1',title:'Диагностика',status:'planned',norm_hours:6,team:['Иван'],fact_people:[],plan:{man_hours:6,income:6400,cost:4260},fact:null};
const trip={trip_id:'r1',number:58,accepted:false,circle_km:130,plan:{km:128,income:1500,cost:1000,income_parts:{km:1000,per_diem:300,lodging:200},cost_parts:{km:700,per_diem:200,lodging:100}},fact:null};
const view=(pf={},extra={})=>({task_id:'t1',number:101,closed:false,economics,plan_fact:{works:[work],trips:[trip],plan_km:128,fact_km:null,circle_km:130,unaccepted_trips:1,works_without_fact:1,...pf},...extra});

describe('task plan/fact model',()=>{
  it('shows dashes instead of zero facts while nothing is accepted',()=>{
    const m=buildTaskPlanFact(view());
    expect(m.totals).toEqual({planIncome:7900,planCost:5260,factIncome:null,factCost:null});
    expect(m.partial).toBe(true);
    expect(m.rows.map(r=>[r.label,r.plan,r.fact])).toEqual([['Трудозатраты',6,null],['Доля маршрутов выездов',128,null],['Км к выставлению по кругам',130,null]]);
    expect(m.labor[0]).toMatchObject({state:'Ожидает факта',over:false,hours:[6,null]});
    const html=renderTaskPlanFact(m,{catalogHref:'#/catalog/works'});
    expect(html).toContain('Нет факта');
    expect(html).not.toContain('data-fin-open-fact');
    const accepted=buildTaskPlanFact(view({trips:[{...trip,accepted:true}]}));
    expect(renderTaskPlanFact(accepted)).toContain('data-fin-open-fact');
    expect(html).toContain('Выезд №58');
    expect(renderTree(m,{...initialTree(m),branches:branchState(true)})).toContain('href="#/catalog/works"');
    expect(html).not.toContain('r1</');
  });
  it('flags overspent works and frozen results',()=>{
    const fact={man_hours:7,income:7350,cost:4900};
    const m=buildTaskPlanFact(view({works:[{...work,status:'done',fact}],works_without_fact:0,unaccepted_trips:0,
      trips:[{...trip,accepted:true,fact:{km:120,income:1600,cost:900,income_parts:{km:1100,per_diem:300,lodging:200},cost_parts:{km:600,per_diem:200,lodging:100}}}],fact_km:120},
      {closed:true,closed_at:'2026-10-05T18:00:00Z',reason:'',economics:{...economics,fact:{...economics.fact,man_hours:7,income:8950,cost:5800}}}));
    expect(m.partial).toBe(false);
    expect(m.labor[0]).toMatchObject({state:'Завершена',over:true});
    expect(m.shares[0].income.map(r=>r.fact)).toEqual([1100,300,200]);
    const html=renderTaskPlanFact(m);
    expect(html).toContain('цифры зафиксированы');
    expect(html).not.toContain('data-fin-open-fact');
    expect(renderTree(m,{...initialTree(m),branches:branchState(true)})).toContain('Перерасход');
  });
  it('names work states',()=>{
    expect(workState({status:'in_progress',fact:{}})).toBe('Частично принята');
  });
});

it('links a work and lists plan and actual quantities without treating an unknown as zero',()=>{
  const materials=[{title:'Фильтр',unit:'шт',plan:{qty:3,sale:450,cost:300},fact:{qty:2,sale:300,cost:200}}];
  const model=buildTaskPlanFact(view({works:[{...work,materials}]}));
  const html=renderTree(model,{...initialTree(model),branches:branchState(true)});
  for(const value of ['data-fin-open-work="w1"','Исполнители','Иван','Фильтр','3 шт','2 шт','450,00 грн','200,00 грн'])expect(html).toContain(value);
});
