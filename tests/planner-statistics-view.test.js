import {describe,expect,it} from 'vitest';
import {plannerFinanceHTML} from '../src/planner-statistics-view.js';
import {buildPeriodPlanFact,renderPlanFact} from '../src/fin/plan-fact-view.js';
import {branchState} from '../src/ui/branch-state.js';

const plan={revenue:1000,cost:500,profit:500,margin:50,road:400,travel_cost:100,work:600,labor:400,parts:0,parts_cost:0};
const fact={revenue:600,cost:300,profit:300,margin:50,road:600,travel_cost:300,work:0,labor:0,parts:0,parts_cost:0};
const partial={trips_total:1,trips_accepted:1,tasks_total:1,tasks_closed:0,complete:false,plan,fact,
 trips:[{id:'trip',number:501,status:'done',accepted:true,parts:[{task_id:'task',number:101,plan:{income:400,cost:100},fact:{income:600,cost:300}}]}],
 tasks:[{id:'task',number:101,can_accept:true,title:'<unsafe>',plan:{work:600,labor:400},fact:null}]};
const html=fin=>renderPlanFact(buildPeriodPlanFact(fin),{branches:branchState(true)});
// Текст строки дерева: название и девять ячеек «План · Факт · ±» по группам.
const row=(view,label)=>{
 const part=view.split('<div class="pg-row').find(r=>r.includes('>'+label+'<'));
 return part?.split(/<div class="pg-card|<\/div><div class="pg-row/)[0].replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
};
describe('period finance',()=>{
 it('is mounted into the statistics card as the shared plan-fact table',()=>{
  const card=plannerFinanceHTML();
  expect(card).toContain('data-stat-finance');
  expect(card).toContain('Финансы');
 });
 it('holds back unfinished totals while comparing a settled trip and its shares',()=>{
  const view=html(partial);
  expect(row(view,'Работы и материалы')).toContain('Приход 600 — — Расход 400 — — Результат 200 — —');
  expect(row(view,'Транспорт')).toContain('Приход 400 600 +200 +50% Расход 100 300 +200 +200% Результат 300 300 0');
  // ± по принятой части: в «Плане» — принятая часть 400, ещё 600 ждёт; факт 600 − 400 = +200.
  expect(row(view,'Всё за период')).toContain('Приход 400 +600 ждёт 600 +200 +50%');
  expect(view).toContain('data-pw="stats-accept"');
  expect(view).not.toContain('data-pw="journal"');
  expect(view).not.toContain('<unsafe>');
  expect(view).toContain('data-fin-open-trip="trip"');
 });
 it('includes a real zero when closed and computes every group independently',()=>{
  const ready={...partial,tasks_closed:1,complete:true,tasks:[{...partial.tasks[0],closed:true,can_accept:false,fact:{work:0,labor:0}}]};
  const view=html(ready);
  expect(row(view,'Работы и материалы')).toContain('Приход 600 0 −600 −100% Расход 400 0 −400 −100% Результат 200 0 −200 −100%');
  expect(row(view,'Всё за период')).toContain('Результат 500 300 −200 −40%');
  expect(view).toContain('Закрыто');
  expect(view).not.toContain('data-pw="stats-accept"');
 });
 it('distinguishes missing fact from zero and keeps an older response usable',()=>{
  const view=html({...partial,trips_accepted:0,fact:null,tasks:undefined,trips:undefined});
  expect(view).toContain('Заданий нет');
  expect(row(view,'Транспорт')).toContain('Приход 400 — —');
  expect(view).not.toMatch(/NaN|undefined|Infinity/);
 });
});
