import {branchState} from '../src/ui/branch-state.js';
import {describe,expect,it} from 'vitest';
import {buildTaskPlanFact} from '../src/fin/task-plan-fact.js';
import {buildTripPlanFact} from '../src/fin/trip-plan-fact.js';
import {buildRequestPlanFact} from '../src/fin/request-plan-fact.js';
import {initialTree,renderTree} from '../src/fin/plan-fact-tree.js';
import {buildPeriodPlanFact,initialGridState,renderPlanFact} from '../src/fin/plan-fact-view.js';
import {openKeys,treeAction} from '../src/fin/plan-fact-controller.js';
import {splitDistance,canAccept,measure,requestTask,sum} from '../src/fin/plan-fact-data.js';

const parts=(km,per_diem,lodging)=>({km,per_diem,lodging,total:km+per_diem+lodging});
function shared(){
 const plan={trip_id:'r-8',vehicle_label:'Авто',route_km:40,days:1,nights:0,
  plan_income:parts(1000,0,0),plan_cost:parts(400,140,0),
  circles:[{task_id:'t-12',job_number:7,task_number:12,works:[{status:'done'}],route_km:30,ordinal:1,share_km_pct:60,share_duration_pct:66.67,
   income:parts(600,0,0),plan_cost_split:parts(240,93.33,0),route_source:'manual',router_km:28,duration_hours:3},
  {task_id:'t-13',job_number:8,task_number:13,works:[{status:'planned'}],route_km:20,ordinal:2,share_km_pct:40,share_duration_pct:33.33,
   income:parts(400,0,0),plan_cost_split:parts(160,46.67,0),duration_hours:1.5},
  {task_id:'t-other',state:'cancelled',route_km:200}]};
 const fact={accepted:true,revision:4,fact_km:45,fact_days:1,fact_nights:0,
  fact_income:parts(950.01,120.02,40.03),fact_cost:parts(450,140,0),
  income_delta:parts(-49.99,120.02,40.03),income_delta_reason:'Доплата <b>клиент</b>',
  tasks:[{task_id:'t-12',number:12},{task_id:'t-13',number:13}],
  split:[{task_id:'t-12',fact_income:676.71,cost_total:363.33,income_delta_km:-29.99,income_delta_per_diem:80.01,income_delta_lodging:26.69,cost_km:270,cost_per_diem:93.33,cost_lodging:0},
   {task_id:'t-13',fact_income:433.35,cost_total:226.67,income_delta_km:-20,income_delta_per_diem:40.01,income_delta_lodging:13.34,cost_km:180,cost_per_diem:46.67,cost_lodging:0}]};
 return {plan,fact};
}
describe('plan/fact tree · server snapshots',()=>{
 it('uses server allocations for all three articles, including negative corrections and rounding',()=>{
  const {plan,fact}=shared();
  const v=buildTripPlanFact(plan,fact);
  expect(v.circleKm).toBe(50);
  expect(v.links.map(l=>l.km)).toEqual([[24,27],[16,18]]);
  expect(v.links.map(l=>sum(l.articles))).toEqual(v.links.map(l=>l.values));
  expect(sum(v.links.map(l=>l.values))).toEqual(v.values);
  expect(measure(v.values,2)).toEqual([46000,52006]);
  const html=renderPlanFact(v,initialGridState(v,{fromTask:'t-12'}));
  for(const s of ['pg-row lv3 focus','Доплата &lt;b&gt;клиент&lt;/b&gt;','data-fin-income-edit','Доля задания №12','Круг 1 · Задание №12'])expect(html).toContain(s);
  expect(html).not.toContain('t-other');
  const open=renderPlanFact(v,{...initialGridState(v),branches:branchState(true)});
  expect(open).toContain('45 км по GPS · <b>450,00</b>');
  expect(open).toContain('виртуальный маршрут для счёта клиенту');
 });
 it('locks the entire trip if any linked task closes and preserves the other acceptance route',()=>{
  const {plan,fact}=shared();
  fact.tasks[1].closed=true;
  const model=buildTripPlanFact(plan,fact);
  const html=renderPlanFact(model,initialGridState(model),{onOpenFact:()=>{}});
  expect(html).not.toContain('data-fin-income-edit');
  expect(html).toContain('зафиксирован после закрытия задания №13');
  expect(html).toContain('accept:t-12');
 });
 it('does not render monetary details for an engineer even on expanded circles',()=>{
  const {plan,fact}=shared();
  for(const model of [buildTripPlanFact({...plan,hide_money:true},fact),buildTripPlanFact(plan,{...fact,money_hidden:true})]){
   const html=renderTree(model,{...initialTree(model,{fromTask:'t-13'}),branches:branchState(true)});
   expect(html).toContain('Пробег по GPS');
   expect(html).not.toMatch(/грн|Доход|Приход|Расход|income-edit|Доплата|26,69/);
  }
 });
 it('keeps a request share separate from the entire trip and does not count a transfer twice',()=>{
  const {plan,fact}=shared();
  const p={income:600,cost:333.33,man_hours:0},f={income:1576.71,cost:783.33,man_hours:2};
  const view={job_id:'j-7',plan_fact:{plan:p,fact:f,work_fact:true,trip_fact:true,
   tasks:[{task_id:'t-12',number:12,plan:p,fact:f,closed:true}],
   trips:[{trip_id:'r-8',number:8,accepted:true,plan:{km:24,income:600,cost:333.33},fact:{km:27,income:676.71,cost:363.33}}]}};
  const m=buildRequestPlanFact(view);
  const task=buildTaskPlanFact({task_id:'t-12',closed:true,economics:{plan:{...p,income:1500,cost:773.33,man_hours:2,labor_revenue:900,labor_cost:440,transport_cost:333.33,transport_income:600},fact:f}});
  const detail=requestTask(m.tasks[0],task);
  expect(detail.values).toEqual([60000,157671,33333,78333]);
  expect(detail.adjustment).toEqual([-90000,null,-44000,null]);
  const html=renderTree(m,{...initialTree(m),branches:branchState(true)},{details:new Map([['t-12',detail]]),routes:new Map([['r-8',buildTripPlanFact(plan,fact)]])});
  expect(html).toContain('Доля пробега · 60%');
  expect(html).toContain('676,71');
  expect(html).not.toContain('1 110,06');
 });
 it('uses the approved manual amount and separates materials, missing facts and a confirmed zero',()=>{
  const p={man_hours:2,labor_revenue:500,materials_sale:100,labor_cost:150,materials_cost:45,income:600,cost:195};
  const f={...p,man_hours:1,labor_revenue:700,materials_sale:0,income:700,materials_cost:0,cost:150};
  const w={work_id:'a',status:'done',title:'<img src=x>',plan:p,fact:f,materials:[
   {title:'<масло>',plan:{qty:2,sale:100,cost:45},fact:{qty:0,sale:0,cost:0}},
   {title:'Без факта',plan:{qty:0,sale:0,cost:0},fact:null}]};
  const m=buildTaskPlanFact({task_id:'t-1',economics:{plan:p,fact:f},plan_fact:{works:[w]}});
  expect(m.jobs[0].values).toEqual([50000,70000,15000,15000]);
  expect(m.goods.map(g=>g.values[1])).toEqual([0,null]);
  const html=renderPlanFact(m,{...initialGridState(m),branches:branchState(true)});
  expect(html).toContain('&lt;масло&gt;');
  expect(html).not.toContain('<img');
 });
 it('keeps GPS actions on completed journeys and excludes those still on the road',()=>{
  const {plan}=shared();
  const opts={onOpenGps:()=>{}};
  for(const status of ['in_progress','planned','done','finished']){
   const model=buildTripPlanFact({...plan,status},{accepted:false});
   const html=renderPlanFact(model,initialGridState(model),opts);
   expect(html.includes('data-fin-open-gps')).toBe(['finished','done'].includes(status));
   expect(html).not.toContain('data-fin-income-edit');
  }
 });
});

describe('warranty in volumes',()=>{
 const text=html=>html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
 const card=(html,key)=>html.split(`data-stat-bullet="${key}"`)[1]?.split('data-stat-bullet=')[0]||'';
 it('splits trip kilometres by circles flagged as warranty and draws plan and fact as statistics bullets',()=>{
  const {plan,fact}=shared();
  plan.circles[1].warranty=true;
  const v=buildTripPlanFact(plan,fact);
  const html=renderPlanFact(v,treeAction(initialGridState(v),'more:volume'));
  const row=html.split('pg-vol-row war')[1].split('</div>')[0].replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
  // Круг №13 — 16 из 40 км по плану, 18 из 45 по факту.
  expect(row).toContain('Из них по гарантии 16 18 +2 40% → 40%');
  // Кольца заменены буллетами статистики: одна карточка выезда на всю ширину.
  expect(html).not.toContain('class="pg-ring"');
  const km=card(html,'km');
  expect(html).toContain('pg-ring-card pg-b-card pg-b-wide" data-stat-bullet="km"');
  expect(km).toContain('aria-label="План: платные 24 км · 60% плана"');
  expect(km).toContain('aria-label="План: гарантия 16 км · 40% плана"');
  expect(km).toContain('aria-label="Факт: гарантия 18 км · 40% факта"');
  expect(text(km)).toContain('Перерасход +5 км');
  expect(text(km)).toContain('гарантия 16 (40%) → 18 (40%) км');
  expect(text(km)).toContain('платные гарантия');
 });
 it('draws task hours before the work terms load and splits warranty once they do',()=>{
  const p={man_hours:4,labor_revenue:400,labor_cost:200,income:400,cost:200};
  const works=[{work_id:'a',title:'A',plan:{...p,man_hours:3},fact:{...p,man_hours:3}},{work_id:'b',title:'B',plan:{...p,man_hours:1},fact:null}];
  const m=buildTaskPlanFact({task_id:'t-1',economics:{plan:p,fact:{...p,man_hours:3}},plan_fact:{works}});
  const state=treeAction(initialGridState(m),'more:volume');
  const before=card(renderPlanFact(m,state),'hours');
  expect(text(before)).toContain('Трудозатраты чел·ч Частично');
  expect(text(before)).toContain('гарантия: загружаем…');
  expect(before).not.toContain('war-plan');
  // Без выездов нет и карточки километров.
  expect(renderPlanFact(m,state)).not.toContain('data-stat-bullet="km"');
  m.jobs[0].warranty=true;m.warrantyKnown=true;
  const after=card(renderPlanFact(m,state),'hours');
  expect(after).toContain('aria-label="План: гарантия 3 чел·ч · 75% плана"');
  expect(after).toContain('aria-label="Измерено: гарантия 3 чел·ч · 100% факта"');
  expect(text(after)).toContain('гарантия 3 (75%) → 3 (100%) чел·ч');
  expect(text(after)).toContain('Измерено 75% плана');
 });
 it('waits for work terms before counting warranty hours in a task',()=>{
  const p={man_hours:4,labor_revenue:400,labor_cost:200,income:400,cost:200};
  const works=[{work_id:'a',title:'A',plan:{...p,man_hours:3},fact:{...p,man_hours:3}},{work_id:'b',title:'B',plan:{...p,man_hours:1},fact:null}];
  const m=buildTaskPlanFact({task_id:'t-1',economics:{plan:p,fact:{...p,man_hours:3}},plan_fact:{works}});
  const state=treeAction(initialGridState(m),'more:volume');
  expect(renderPlanFact(m,state)).toMatch(/Из них по гарантии[\s\S]*?…/);
  m.jobs[0].warranty=true;m.warrantyKnown=true;
  const row=renderPlanFact(m,state).split('pg-vol-row war')[1].split('</div>')[0].replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
  expect(row).toContain('Из них по гарантии 3 3');
 });
});

describe('overspend jump',()=>{
 it('offers «К перерасходу», opens every overspent branch and marks it until another toggle',()=>{
  const {plan,fact}=shared();
  const v=buildTripPlanFact(plan,fact);
  const closed=renderPlanFact(v,{...initialGridState(v),branches:branchState(false)});
  const keys=closed.match(/data-tree="overspend" data-keys="([^"]+)"/)[1].split(' ');
  // Дорога: себестоимость 400 → 450, и обе доли заданий выше плана.
  expect(keys).toEqual(expect.arrayContaining(['art:r-8:all:0','side:r-8:all:0:cost']));
  expect(keys).not.toContain('art:r-8:all:2');
  const state=openKeys({...initialGridState(v),branches:branchState(false)},keys);
  const open=renderPlanFact(v,state);
  expect(open.match(/pg-row lv\d[^"]* hot"/g).length).toBeGreaterThanOrEqual(3);
  expect(open).toContain('Расход выше плана');
  const after=renderPlanFact(v,treeAction(state,'art:r-8:all:1'));
  expect(after).not.toMatch(/pg-row[^"]* hot"/);
 });
 it('shows no jump when nothing is overspent',()=>{
  const {plan}=shared();
  const v=buildTripPlanFact(plan,{accepted:false});
  expect(renderPlanFact(v,initialGridState(v))).not.toContain('data-tree="overspend"');
 });
});

it('allocates distance from unrounded weights and reconciles the residual',()=>{
 expect(splitDistance(120.01,[{route_km:1},{route_km:1},{route_km:1}])).toEqual([40.01,40,40]);
 expect(splitDistance(10,[{duration_hours:1},{duration_hours:2}])).toEqual([3.33,6.67]);
 expect(splitDistance(0,[{},{}])).toEqual([0,0]);
 expect(splitDistance(null,[{}])).toEqual([null]);
});
it('requires works and an accepted visit, except for depot work',()=>{
 const task={jobs:[{}],links:[{accepted:false}]};
 expect(canAccept(task)).toBe(false);
 expect(canAccept({...task,depot:true})).toBe(true);
 expect(canAccept({...task,links:[{accepted:true}]})).toBe(true);
 expect(canAccept({...task,jobs:[],depot:true})).toBe(false);
 expect(canAccept({...task,jobs:[{status:'cancelled'}],depot:true})).toBe(false);
 expect(canAccept({ready:true,closed:true})).toBe(false);
 expect(canAccept({ready:false})).toBe(false);
});

describe('± in partial rows',()=>{
 // Период: одно закрытое задание с фактом и одно открытое без факта в периоде.
 const fin={from:'2026-11-01',to:'2026-11-30',complete:false,tasks_closed:1,trips_accepted:0,
  plan:{revenue:15000,cost:9000,work:15000,parts:0,labor:9000,parts_cost:0,road:0,travel_cost:0},
  fact:{revenue:12000,cost:6000,work:12000,parts:0,labor:6000,parts_cost:0,road:0,travel_cost:0},
  tasks:[{id:'a',number:1,title:'Закрытое',closed:true,plan:{work:5000,labor:3000,parts:0,parts_cost:0},fact:{work:12000,labor:6000,parts:0,parts_cost:0}},
   {id:'b',number:2,title:'Открытое',closed:false,plan:{work:10000,labor:6000,parts:0,parts_cost:0},fact:null}],trips:[]};
 const group=(html,i)=>{const row=html.split('class="pg-row')[1];return row.split(`pg-g g${i}">`)[1].split('</div>')[0].replace(/<[^>]+>/g,' ').replace(/[\s\u00a0]+/g,' ').trim();};
 it('shows the accepted plan in the plan column and the rest as «+N ждёт», so ± equals fact minus plan',()=>{
  const html=renderPlanFact(buildPeriodPlanFact(fin),{branches:branchState(true),metric:0});
  // Весь план 15 000: принятая часть 5 000 в столбце «План», ещё 10 000 ждёт приёмки; факт 12 000 → ± +7 000.
  expect(group(html,0)).toBe('Приход 5 000 +10 000 ждёт 12 000 +7 000 +140%');
  expect(group(html,1)).toBe('Расход 3 000 +6 000 ждёт 6 000 +3 000 +100%');
  expect(group(html,2)).toBe('Результат 2 000 +4 000 ждёт 6 000 +4 000 +200%');
 });
 it('keeps the root ± when an open task is expanded and its works have facts',()=>{
  const unit=buildPeriodPlanFact(fin),state={branches:branchState(true),metric:0};
  // Открытое задание: факт по работе сохранён, но задание не закрыто — в периоде его факта нет.
  const open=buildTaskPlanFact({task_id:'b',number:2,closed:false,live:true,
   economics:{plan:{income:10000,cost:6000,labor_revenue:10000,labor_cost:6000},fact:{income:14000,cost:7000,labor_revenue:14000,labor_cost:7000},unfinished_works:0},
   plan_fact:{works:[{work_id:'w',title:'Работа',plan:{income:10000,cost:6000,man_hours:4},fact:{income:14000,cost:7000,man_hours:5}}],trips:[],works_without_fact:0}});
  const before=group(renderPlanFact(unit,state,{details:new Map()}),0);
  const after=group(renderPlanFact(unit,state,{details:new Map([['b',open]])}),0);
  expect(after).toBe(before);
 });
});
