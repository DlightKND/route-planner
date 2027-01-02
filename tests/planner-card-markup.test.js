import {it,expect} from 'vitest';
import {plannerTimelineHTML,PLANNER_WORK_MODES} from '../src/planner-view.js';
import {WORK_MODES} from '../src/service-orders.js';
import {normalizePlannerData,plannerAssignments} from '../src/core/planner-workspace.js';

// П. 14: одна разметка бруска — на шкале дня, в неделе шкалой и в списке недели одни и те же подпись для диктора,
// предупреждения и отметки; у каждого вида своё только оформление.
const day='2026-10-05',next='2026-10-06';
const order={id:'o1',number:101,title:'Диагностика',status:'assigned',job_id:'j1',work_mode:'onsite',work_kind:'repair',lead_engineer:'a',engineer_ids:['a','b']};
const data=normalizePlannerData({groups:[
 {source_key:'road:t:0',kind:'road',trip_id:'t',people:['a','b'],parts:[{id:'r0',date:day,start:7,end:9,offset:0}]},
 {source_key:'work:o1',kind:'work',order_id:'o1',trip_id:'t',people:['a','b'],parts:[{id:'w1',date:day,start:9,end:15,offset:0},{id:'w2',date:next,start:9,end:12,offset:6,people:['b']}]},
 {source_key:'event:e1',kind:'event',event_id:'e1',people:['a','b'],event:{kind:'meeting',title:'Планёрка',series_id:'s1'},parts:[{id:'e1',date:next,start:13,end:14,offset:0}]}],
 orders:[order],trips:[{id:'t',number:58,status:'planned',lead_engineer:'a',engineer_ids:['a','b']}],links:[{trip_id:'t',order_id:'o1'}],requests:[{id:'j1',number:7,clients:{name:'Водоканал'}}],
 profiles:[{id:'a',full_name:'Анна Смирнова',role:'engineer',active:true},{id:'b',full_name:'Иван Коваленко',role:'engineer',active:true}],settings:{dayStart:7,dayEnd:16,toleranceH:1,weekend:[0,6],staffDay:{}},stays:[],tracks:[],events:[]});
const actor={id:'admin',role:'admin',active:true},rows=plannerAssignments(data);
const base={from:day,to:next,people:['a','b'],selection:null,showFact:false,mode:'graph',zoom:26,viewDays:1,scale:40,nowLocal:{date:day,hour:13}};
const views={day:base,weekScale:{...base,zoom:70,viewDays:7},weekList:{...base,zoom:70,viewDays:7,mobile:true}};
const card=(html,part,person)=>html.match(new RegExp(`<button[^>]*data-part="${part}" data-person="${person}"[^>]*>`))?.[0]||'';
const attr=(tag,name)=>tag.match(new RegExp(` ${name}="([^"]*)"`))?.[1]??null;

it('gives a bar the same caption, warnings and marks in the day, the week scale and the week list',()=>{
 const html=Object.fromEntries(Object.entries(views).map(([k,s])=>[k,plannerTimelineHTML(data,s,actor,rows,[])]));
 for(const [part,person] of [['w1','a'],['w2','b'],['r0','a'],['e1','b']]){
  const tags=Object.values(html).map(h=>card(h,part,person));expect(tags.every(Boolean)).toBe(true);
  for(const name of ['aria-label','data-state','data-event-state','data-event-kind','data-status','data-conflict','data-flags'])expect(new Set(tags.map(t=>attr(t,name))).size,`${part} ${name}`).toBe(1);
 }
 expect(attr(card(html.weekList,'e1','b'),'aria-label')).toBe('Совещание · Планёрка, 06.10 13:00–14:00, участников: 2, повторяется');
 expect(attr(card(html.weekList,'w2','b'),'aria-label')).toMatch(/^№101 · Диагностика, 06\.10 09:00–12:00, Эту часть делает 1 из 2: Иван Коваленко/);
});

it('names the period in the hidden caption with the right word and keeps one dictionary of work modes',()=>{
 expect(plannerTimelineHTML(data,base,actor,rows,[])).toContain('<span class="pw-sr">В периоде 2 дня. Шкала от 00:00 до 24:00.</span>');
 expect(PLANNER_WORK_MODES).toBe(WORK_MODES);expect(WORK_MODES.onsite).toBe('На объектах');
});

// П. 1–2 плана: неполные данные — жёлтый флажок и текст предупреждения, а не красная кромка конфликта.
it('marks a trip without crew, a task off the route and a missing result with a warning, not a conflict',()=>{
 const done=normalizePlannerData({...data,trips:[{...data.trips[0],status:'done'}]});
 const flagged=normalizePlannerData({...done,groups:done.groups.map(g=>g.kind==='event'?g:{...g,crew_missing:true,...(g.kind==='work'?{off_route:true}:{})})});
 const before=plannerTimelineHTML(done,base,actor,plannerAssignments(done),[]),html=plannerTimelineHTML(flagged,base,actor,plannerAssignments(flagged),[]);
 const road=card(html,'r0','a'),work=card(html,'w1','a');
 expect(attr(road,'aria-label')).toContain('Экипаж выезда не назначен');
 expect(attr(work,'aria-label')).toContain('Экипаж выезда не назначен, Задание не на маршруте выезда, Выезд завершён · результат не внесён');
 for(const [part,person] of [['r0','a'],['w1','a']])expect(attr(card(html,part,person),'data-conflict')).toBe(attr(card(before,part,person),'data-conflict'));
 expect(html).toContain('title="Экипаж выезда не назначен"');
 expect(html.match(/class="pw-plan-flag" data-tone="warning"/g)?.length).toBeGreaterThan(0);
});
