import {describe,expect,it} from 'vitest';
import {plannerFinanceHTML} from '../src/planner-statistics-view.js';
import {branchState} from '../src/ui/branch-state.js';

const plan={revenue:1000,cost:500,profit:500,margin:50,road:400,travel_cost:100,work:600,labor:400,parts:0,parts_cost:0};
const fact={revenue:600,cost:300,profit:300,margin:50,road:600,travel_cost:300,work:0,labor:0,parts:0,parts_cost:0};
const partial={trips_total:1,trips_accepted:1,tasks_total:1,tasks_closed:0,complete:false,plan,fact,
 trips:[{id:'trip',number:501,accepted:true,parts:[{task_id:'task',number:101,plan:{income:400,cost:100},fact:{income:600,cost:300}}]}],
 tasks:[{id:'task',number:101,can_accept:true,title:'<unsafe>',plan:{work:600,labor:400},fact:null}]};
const html=(fin,statsMetric=0)=>plannerFinanceHTML(fin,{statsMetric,statsBranches:branchState(true)});
const button=(view,selector)=>view.split(selector)[1].split('</button>')[0].replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
describe('period finance',()=>{
 it('holds back unfinished totals while comparing a settled trip and its shares',()=>{
  const view=html(partial);
  expect(button(view,'data-key="article:work"')).toContain('600 — —');
  expect(button(view,'data-key="article:road"')).toContain('400 600 +200 +50%');
  expect(button(view,'data-metric="0" aria-pressed="true"')).toContain('600 —');
  expect(view).toContain('data-pw="stats-accept"');
  expect(view).not.toContain('data-pw="journal"');
  expect(view).not.toContain('<unsafe>');
  expect(view).toContain('data-trip="trip"');
 });
 it('includes a real zero when closed and computes the cost and result columns independently',()=>{
  const ready={...partial,tasks_closed:1,complete:true,tasks:[{...partial.tasks[0],closed:true,can_accept:false,fact:{work:0,labor:0}}]};
  expect(button(html(ready),'data-key="article:work"')).toContain('600 0 -600 -100%');
  expect(button(html(ready,1),'data-key="article:road"')).toContain('100 300 +200 +200%');
  expect(button(html(ready,2),'data-key="article:road"')).toContain('300 300 0');
  expect(html(ready)).toContain('0 п.п.');
  expect(html(ready)).not.toContain('data-pw="stats-accept"');
 });
 it('distinguishes missing fact from zero and keeps an older response usable',()=>{
  const view=html({...partial,trips_accepted:0,fact:null,tasks:undefined,trips:undefined});
  expect(view).toContain('Подробные записи недоступны');
  expect(button(view,'data-key="article:road"')).toContain('400 — —');
  expect(view).not.toMatch(/NaN|undefined|Infinity/);
 });
});
