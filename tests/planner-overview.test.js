import {describe,it,expect} from 'vitest';
import {Window} from 'happy-dom';
import {normalizePlannerData} from '../src/core/planner-workspace.js';
import {overviewQueue,overviewSummary,overviewQueueHTML,overviewTilesHTML,plural} from '../src/planner-overview.js';
import {plannerFilterChips,plannerDurationPreset,plannerDurationLabel,plannerHeaderHTML} from '../src/planner-view.js';

const date='2026-10-26',period={from:date,to:'2026-10-27'};
const settings={dayStart:7,dayEnd:16,toleranceH:0,weekend:[0,6],staffDay:{}};
const profiles=[{id:'a',full_name:'Анна Смирнова',role:'engineer',active:true},{id:'b',full_name:'Иван Коваленко',role:'engineer',active:true},{id:'c',full_name:'Олег Петренко',role:'engineer',active:true}];
const part=(id,start,end,day=date)=>({id,date:day,start,end,offset:0});
// Период с одним пересечением у Анны, неразмещённым заданием и двумя устаревшими маршрутами.
function fixture(extra={}){
 return normalizePlannerData({today:date,settings,profiles,
  requests:[{id:'r'}],
  orders:[
   {id:'o1',number:101,title:'Диагностика',job_id:'r',status:'assigned',engineer_ids:['a'],date_from:date,date_to:'2026-10-27'},
   {id:'o2',number:102,title:'Замена насоса',job_id:'r',status:'assigned',engineer_ids:['a'],date_from:date,date_to:'2026-10-27'},
   {id:'o3',number:103,title:'Проверка',job_id:'r',status:'assigned',date_from:date,date_to:'2026-10-28'},
   {id:'o4',number:104,title:'Отчёт',job_id:'r',status:'review'},
   {id:'o5',number:105,title:'Без срока',job_id:'r',status:'assigned'}],
  trips:[{id:'t1',number:7,status:'assigned',engineer_ids:['a']},{id:'t2',number:8,status:'assigned',engineer_ids:['b']},{id:'t3',number:9,status:'finished',engineer_ids:['c']}],
  groups:[
   {source_key:'work:o1:t1',kind:'work',order_id:'o1',trip_id:'t1',people:['a'],parts:[part('p1',10,12)]},
   {source_key:'work:o2',kind:'work',order_id:'o2',people:['a'],parts:[part('p2',11,13)]},
   {source_key:'road:t1:0',kind:'road',trip_id:'t1',people:['a'],route_stale:true,parts:[part('r1',8,10)]},
   {source_key:'road:t2:0',kind:'road',trip_id:'t2',people:['b'],route_stale:true,parts:[part('r2',8,9)]}],
  overdue:[{kind:'order',id:'o2',type:'overrun',date:'2026-10-24'}],
  ...extra});
}
const ids=rows=>rows.map(r=>r.id);

describe('work overview queue',()=>{
 it('orders rows by urgency: schedule breaks, then decisions, then planned work',()=>{
  const plan=[{state:'overdue',days:-12},{state:'soon',days:5},{state:'soon',days:9}];
  const rows=overviewQueue(fixture(),period,{admin:true,stale:{trips:['t1'],orders:[]},maintenance:plan});
  expect(ids(rows)).toEqual(['conflict-busy','overdue','results','gps','unplanned','recalc','route','maintenance']);
  expect(rows.map(r=>r.tone)).toEqual(['danger','danger','warning','warning','warning','neutral','neutral','neutral']);
  expect(overviewSummary(rows)).toEqual({count:1+1+1+1+2+1+2+3,tone:'danger'});
 });
 it('names where it happened: the person and time of an overlap, the task of an overdue plan',()=>{
  const rows=overviewQueue(fixture(),period);
  const busy=rows.find(r=>r.id==='conflict-busy');
  expect(busy).toMatchObject({title:'Пересечение в графике',count:1,detail:'Анна Смирнова · 26.10, 11:00–12:00'});
  expect(busy.target).toMatchObject({pw:'entity',conflict:'busy'});
  expect(rows.find(r=>r.id==='overdue')).toMatchObject({count:1,detail:'№102 · план закончился 24.10',target:{pw:'entity',kind:'order',id:'o2',overdue:'overrun'}});
 });
 it('opens one record directly and folds several into a list on the spot',()=>{
  const rows=overviewQueue(fixture(),period);
  const unplanned=rows.find(r=>r.id==='unplanned'),routes=rows.find(r=>r.id==='route');
  expect(unplanned).toMatchObject({count:2,target:null,detail:'№103 · срок 28.10 · ещё 1'});
  expect(unplanned.items.map(i=>i.target.id)).toEqual(['o3','o5']);
  expect(routes.items.map(i=>i.target)).toEqual([{pw:'entity',kind:'trip',id:'t1',conflict:'route'},{pw:'entity',kind:'trip',id:'t2',conflict:'route'}]);
  const html=overviewQueueHTML(rows);
  const doc=new Window().document;doc.body.innerHTML=html;
  expect(doc.querySelectorAll('details[data-queue=unplanned] .pw-queue-item[data-pw=entity]')).toHaveLength(2);
  expect(doc.querySelector('button[data-queue=overdue]').dataset.overdue).toBe('overrun');
  expect(doc.querySelector('#pw-attention-title').textContent).toBe('Требует решения');
 });
 it('keeps admin-only work to admins and sends a stale route to the map editor when it can',()=>{
  const viewer=overviewQueue(fixture(),period,{admin:false,stale:{trips:['t1'],orders:[]},maintenance:[]});
  expect(ids(viewer)).not.toContain('recalc');
  const admin=overviewQueue(fixture(),period,{admin:true,stale:{trips:['t1'],orders:[]},routeEditor:true});
  expect(admin.find(r=>r.id==='recalc')).toMatchObject({count:1,detail:'1 перенос разошёлся',action:{pw:'recalc-stale',label:'Пересчитать'}});
  expect(admin.find(r=>r.id==='route').items[0].target).toEqual({pw:'trip-route',id:'t1',conflict:'route'});
 });
 it('lists an overdue plan once even when the period conflict repeats the snapshot',()=>{
  const data=fixture({today:'2026-10-30',overdue:[{kind:'order',id:'o1',type:'overdue',date:'2026-10-26'}]});
  const items=overviewQueue(data,period).find(r=>r.id==='overdue').items;
  expect(items.map(i=>i.target.id).sort()).toEqual(['o1','o2','t1','t2']);
  expect(items.find(i=>i.target.id==='o1')).toMatchObject({title:'План просрочен · работа не начата',detail:'№101 · не начато, план до 26.10'});
  expect(items.find(i=>i.target.id==='t1')).toMatchObject({title:'Выезд не начат по плану',detail:'Выезд №7 · не начат с 26.10'});
 });
 it('summarises maintenance in one row that leads to the dispatcher queue',()=>{
  const row=overviewQueue(fixture(),period,{maintenance:[{state:'overdue',days:-12},{state:'overdue',days:-3},{state:'soon',days:4}]}).find(r=>r.id==='maintenance');
  expect(row).toMatchObject({count:3,detail:'3 единицы · 2 просрочено, до 12 дн',target:{pw:'tp-queue'}});
  expect(overviewQueue(fixture(),period,{maintenance:[{state:'soon',days:4}]}).find(r=>r.id==='maintenance').detail).toBe('1 единица · ближайшее через 4 дн');
 });
 it('collapses an empty queue into one checked line and explains unchecked statistics',()=>{
  const empty=overviewQueueHTML([],{maintenance:true,updated:'Обновлено в 10:42'});
  expect(empty).toContain('Решений и предупреждений нет');expect(empty).toContain('размещение, ТО');expect(empty).toContain('Обновлено в 10:42');expect(empty).not.toContain('Требует решения');
  const rows=[{id:'results',tone:'warning',icon:'tasks',title:'Результаты заданий',count:2,detail:'проверить объём и остаток · все даты',target:{pw:'review-index',kind:'order'}}];
  expect(overviewQueueHTML(rows,{stats:true})).toContain('Пока не проверено, итоги статистики неполные.');
  expect(overviewQueueHTML(rows)).toContain('Сначала то, что ломает график');
 });
 it('shows the period as three tiles that open the lists',()=>{
  const doc=new Window().document;doc.body.innerHTML=overviewTilesHTML({request:2,order:3,trip:2});
  expect([...doc.querySelectorAll('.pw-tile')].map(t=>[t.dataset.kind,t.textContent])).toEqual([['request','Заявки2'],['order','Задания3'],['trip','Выезды2']]);
 });
 it('agrees numbers with nouns',()=>{
  expect([1,2,5,11,21,22,25].map(n=>plural(n,['инженер','инженера','инженеров']))).toEqual(['1 инженер','2 инженера','5 инженеров','11 инженеров','21 инженер','22 инженера','25 инженеров']);
 });
});

describe('filters',()=>{
 const admin={id:'m',role:'admin'},data={profiles};
 const base={people:['a','b','c'],status:'',workMode:'',warranty:'any',durationMin:null,durationMax:null};
 it('shows every active condition as a chip and counts the narrowed team as one of them',()=>{
  expect(plannerFilterChips(data,base,admin)).toEqual([]);
  const chips=plannerFilterChips(data,{...base,people:['a','b'],status:'assigned',workMode:'depot',warranty:'yes',durationMin:2,durationMax:8},admin);
  expect(chips.map(c=>c.label)).toEqual(['Команда: 2 из 3','Назначено','В депо','Гарантия','2–8 ч']);
  expect(plannerFilterChips(data,{...base,people:['a']},{id:'a',role:'engineer'})).toEqual([]);
 });
 it('maps duration ranges to presets and keeps a custom range readable',()=>{
  expect(plannerDurationPreset(base)).toBe('any');
  expect(plannerDurationPreset({durationMin:null,durationMax:2})).toBe('short');
  expect(plannerDurationPreset({durationMin:8,durationMax:null})).toBe('long');
  expect(plannerDurationPreset({durationMin:1.5,durationMax:4})).toBe('custom');
  expect(plannerDurationLabel({durationMin:1.5,durationMax:4})).toBe('1,5–4 ч');
  expect(plannerDurationLabel({durationMin:3,durationMax:null})).toBe('от 3 ч');
 });
 it('puts the count on the filters button, the urgent count on the overview and «Вид» beside the period',()=>{
  const state={...base,people:['a'],status:'review',from:date,to:'2026-10-27',mode:'graph',mobile:false,contextOpen:false,zoom:18,attention:{count:9,tone:'danger'}};
  const doc=new Window().document;doc.body.innerHTML=plannerHeaderHTML({...data,orders:[],trips:[]},state,admin);
  expect(doc.querySelector('[data-pw=filters] .badge').textContent).toBe('2');
  expect(doc.querySelector('#pw-filters-count').textContent).toBe('Активных условий: 2');
  expect(doc.querySelector('[data-pw=overview] .badge').dataset.tone).toBe('danger');
  expect(doc.querySelector('[data-pw=overview] .badge').textContent).toBe('9');
  expect([...doc.querySelectorAll('.pw-filter-chip')].map(c=>c.textContent)).toEqual(['Команда: 1 из 3','На проверке']);
  expect(doc.querySelector('[data-pw=filter-remove][data-chip=people]').getAttribute('aria-label')).toBe('Убрать фильтр «Команда: 1 из 3»');
  expect(doc.querySelector('.pw-toolbar [data-pw=view-menu]').getAttribute('aria-expanded')).toBe('false');
  doc.body.innerHTML=plannerHeaderHTML({...data,orders:[],trips:[]},{...state,mode:'stats',viewMenu:true},admin);
  expect(doc.querySelector('[data-pw=view-menu]')).toBeNull();
 });
 // П. 1–2 плана: неполные данные не пропадают, а ждут решения в обзоре.
 it('lists a trip without crew at any date and says whether the graph still shows it',()=>{
  const data=fixture({trips:[...fixture().trips,
   {id:'t4',number:10,status:'done',date_from:'2026-09-21'},{id:'t5',number:11,status:'done',date_from:'2026-09-18'},{id:'t6',number:12,status:'cancelled',date_from:'2026-09-01'}],
   orders:[...fixture().orders,{id:'o6',number:106,title:'Монтаж',job_id:'r',status:'completed',engineer_ids:['b']},{id:'o7',number:107,title:'Пусконаладка',job_id:'r',status:'completed'}],
   links:[{trip_id:'t4',order_id:'o6'},{trip_id:'t5',order_id:'o7'}]});
  const crew=overviewQueue(data,period).find(r=>r.id==='trip-crew');
  expect(crew).toMatchObject({tone:'warning',title:'Выезд без экипажа',count:2});
  expect(crew.items.map(i=>[i.detail,i.target])).toEqual([
   ['Выезд №11 · 18.09 · нет в графике',{pw:'entity',kind:'trip',id:'t5'}],
   ['Выезд №10 · 21.09 · план по команде заданий',{pw:'entity',kind:'trip',id:'t4'}]]);
 });
 it('moves a task of a finished trip from «Просрочено» and the tray to «Результат не внесён»',()=>{
  const base=fixture();
  const data=fixture({trips:[...base.trips,{id:'t4',number:10,status:'finished',date_from:'2026-10-19',date_to:'2026-10-20',engineer_ids:['a']}],
   orders:[...base.orders,{id:'o6',number:106,title:'Монтаж',job_id:'r',status:'draft',engineer_ids:['a']},{id:'o7',number:107,title:'Пусконаладка',job_id:'r',status:'draft'}],
   links:[{trip_id:'t4',order_id:'o6'},{trip_id:'t4',order_id:'o7'}],
   overdue:[...base.overdue,{kind:'order',id:'o6',type:'overdue',date:'2026-10-20'}]});
  const rows=overviewQueue(data,period),missing=rows.find(r=>r.id==='result-missing');
  expect(missing).toMatchObject({tone:'warning',title:'Результат не внесён',count:2});
  expect(missing.items.map(i=>[i.title,i.detail,i.target])).toEqual([
   ['№106 · Монтаж','№106 · Выезд №10 завершён 20.10',{pw:'entity',kind:'order',id:'o6'}],
   ['№107 · Пусконаладка','№107 · Выезд №10 завершён 20.10',{pw:'entity',kind:'order',id:'o7'}]]);
  expect(rows.find(r=>r.id==='overdue').count).toBe(1);
  expect(rows.find(r=>r.id==='unplanned').items.map(i=>i.target.id)).toEqual(['o3','o5']);
  expect(ids(rows).indexOf('result-missing')).toBeLessThan(ids(rows).indexOf('results'));
 });
 it('adds a task off the trip route to «Маршрут выезда устарел»',()=>{
  const base=fixture();
  const data=fixture({groups:[...base.groups.map(g=>g.source_key==='work:o1:t1'?{...g,off_route:true}:g)]});
  const route=overviewQueue(data,period).find(r=>r.id==='route');
  expect(route.items.map(i=>i.detail)).toEqual(['Выезд №7 · точка без задания','Выезд №8 · точка без задания','Выезд №7 · №101 не на маршруте']);
  expect(route.items[2].target).toEqual({pw:'entity',kind:'trip',id:'t1',conflict:'route'});
 });
});
