import {it,expect,vi,afterEach} from 'vitest';
import {Window} from 'happy-dom';
import {createPlannerWorkspace} from '../src/planner-workspace.js';
import {plannerFixture,actor,day} from './planner-fixture.mjs';
import {plannerSeriesDates,plannerSeriesIssue,plannerSeriesUntil} from '../src/core/planner-events.js';
let win;
// Этап 2b: меню правой кнопкой (п. 23) и повтор событий (п. 20, 27).
const SERIES='s1',RULE={freq:'weekly',until:'2026-11-16'};
const plus=(date,days)=>new Date(Date.parse(date+'T00:00:00Z')+days*864e5).toISOString().slice(0,10);

// Сервер событий как public.planner_event_apply этапа 2b: серия, «это и следующие», состояния «до» в ответе.
function withEvents(f,events){
 const base=f.db.rpc.bind(f.db),rows=events.map(e=>({...e}));
 const group=e=>({source_key:'event:'+e.id,kind:'event',event_id:e.id,order_id:null,trip_id:null,people:[...e.people],revision:e.revision,manual:true,deleted:!!e.deleted,parts:[{id:'event',date:e.date,start:e.start,end:e.end,offset:0}],event:{kind:e.kind,title:e.title,job_id:null,note:null,created_by:e.created_by||'manager',series_id:e.series_id||null,series:e.series||null}});
 f.db.rpc=async(name,args)=>{
  if(name==='planner_snapshot'){const result=await base(name,args);return {data:{...result.data,events:rows.filter(e=>!e.deleted&&e.date>=args.p_from&&e.date<=args.p_to).map(group)}};}
  if(name!=='planner_event_apply')return base(name,args);
  f.calls.push({name,args:structuredClone(args)});const layouts=[],before=[];
  for(const c of [...args.p_changes].sort((a,b)=>a.source_key.localeCompare(b.source_key))){
   const id=c.source_key.slice(6);let row=rows.find(e=>e.id===id);
   if(row&&row.revision!==c.expected_revision)return {error:{message:'Событие изменено другим пользователем. Обновите график'}};
   const following=c.scope==='following'?rows.filter(e=>e.series_id===row.series_id&&!e.deleted&&e.id!==row.id&&e.date>row.date).sort((a,b)=>a.date.localeCompare(b.date)):[],old=row?group(row):null;
   if(c.delete){Object.assign(row,{deleted:true,revision:row.revision+1});layouts.push(group(row));before.push(old);for(const e of following){before.push(group(e));Object.assign(e,{deleted:true,revision:e.revision+1});layouts.push(group(e));}continue;}
   const p=c.parts[0],shift=row?Math.round((Date.parse(p.date)-Date.parse(row.date))/864e5):0;
   const fields={kind:c.event.kind,title:c.event.title,people:c.people,date:p.date,start:p.start,end:p.end,series_id:c.event.series_id,series:c.event.series,deleted:false};
   if(row)Object.assign(row,fields,{revision:row.revision+1});else rows.push(row={id,...fields,revision:1,created_by:'manager'});layouts.push(group(row));before.push(old);
   for(const e of following){before.push(group(e));Object.assign(e,{...fields,date:plus(e.date,shift),revision:e.revision+1});layouts.push(group(e));}
  }
  return {data:{layouts,before}};
 };
 return rows;
}
async function mount({person=actor,events=[],orders=[],view={}}={}){
 win=new Window({width:1200,height:900,url:'https://test.invalid'});for(const key of ['window','document','requestAnimationFrame'])vi.stubGlobal(key,typeof win[key]==='function'?win[key].bind(win):win[key]);vi.spyOn(globalThis,'setInterval').mockImplementation(()=>0);
 const f=plannerFixture(),rows=withEvents(f,events);f.tables.service_orders.push(...orders);
 win.localStorage.setItem('dlight:planner-view:test-project:'+person.id,JSON.stringify({from:day,to:day,people:['a','b'],...view}));
 win.document.body.innerHTML='<section class="view view-schedule active"><div id="canonicalPlannerHost"></div></section>';
 const notify=vi.fn(),saveOrderPlacement=vi.fn(async()=>{}),workspace=createPlannerWorkspace({host:()=>win.document.getElementById('canonicalPlannerHost'),db:()=>f.db,actor:()=>person,project:()=>f.db.supabaseUrl,profiles:()=>f.profiles,settings:()=>f.settings,notify,confirm:async()=>true,saveOrderPlacement});
 await workspace.open();return {...f,rows,workspace,notify,saveOrderPlacement,root:win.document.getElementById('canonicalPlannerHost')};
}
const eventCalls=f=>f.calls.filter(c=>c.name==='planner_event_apply');
const key=(target,init)=>target.dispatchEvent(new win.KeyboardEvent('keydown',{bubbles:true,cancelable:true,...init}));
const menu=f=>f.root.querySelector('.pw-context-menu');
// Правая кнопка на пустом месте дорожки в час `hour` (happy-dom: тело дня — с нуля).
function rightClick(f,person,hour){
 const dayNode=f.root.querySelector('.pw-day'),lane=[...dayNode.querySelectorAll('.pw-lane')].find(l=>l.dataset.person===person);
 const y=(hour-Number(dayNode.dataset.start))*Number(dayNode.dataset.scale)+2;
 lane.dispatchEvent(new win.MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:20,clientY:y}));return lane;
}
afterEach(async()=>{vi.unstubAllGlobals();vi.restoreAllMocks();await win?.happyDOM.close();});

it('works out the dates of a series and why it cannot repeat',()=>{
 const data={settings:{dayStart:7,dayEnd:16,toleranceH:1,weekend:[0,6],staffDay:{}}};
 expect(plannerSeriesDates(data,['a'],'2026-10-26',{freq:'weekly',until:'2026-11-16'}).dates).toEqual(['2026-10-26','2026-11-02','2026-11-09','2026-11-16']);
 expect(plannerSeriesDates(data,['a'],'2026-10-30',{freq:'workdays',until:'2026-11-03'})).toEqual({dates:['2026-10-30','2026-11-02','2026-11-03'],skipped:['2026-10-31','2026-11-01']});
 expect(plannerSeriesDates(data,['a'],'2026-10-27',{freq:'biweekly',until:'2026-11-24'}).dates).toEqual(['2026-10-27','2026-11-10','2026-11-24']);
 expect(plannerSeriesDates(data,['a'],'2026-10-30',{freq:'monthly',until:'2027-01-31'}).dates).toEqual(['2026-10-30','2026-11-30','2026-12-30']);
 expect(plannerSeriesUntil('2026-10-26','weekly')).toBe('2027-01-26');
 const one=plannerSeriesDates(data,['a'],'2026-10-30',{freq:'workdays',until:'2026-11-01'});
 expect(plannerSeriesIssue({freq:'workdays',until:'2026-11-01'},'2026-10-30',one)).toBe('До этой даты других рабочих дней нет.');
 expect(plannerSeriesIssue({freq:'weekly',until:'2026-10-26'},'2026-10-26',{dates:['2026-10-26']})).toBe('Повтор заканчивается не раньше следующего дня.');
 expect(plannerSeriesIssue({freq:'weekly',until:'2027-11-01'},'2026-10-26',{dates:[]})).toBe('Повтор — не дальше чем на год вперёд.');
 expect(plannerSeriesIssue({freq:'',until:'2026-11-01'},'2026-10-26',{dates:[]})).toBe('Выберите, как повторять событие.');
});

it('opens the menu on an empty place: new event from that hour, absence, day settings; keys move and Esc closes',async()=>{
 const f=await mount();
 rightClick(f,'b',14);
 const node=menu(f);expect(node).not.toBeNull();expect(node.getAttribute('role')).toBe('menu');
 expect(node.querySelector('.pw-context-menu-head').textContent).toBe('Пн 26.10 · 14:00 · Иван');
 expect([...node.querySelectorAll('[data-pw=menu-event]')].map(b=>b.dataset.kind)).toEqual(['office','meeting','training','warehouse']);
 expect([...node.querySelectorAll('[data-pw=menu-absence]')].map(b=>b.textContent.trim())).toEqual(['Отсутствие с 14:00…','Отсутствие на день…']);
 expect(node.querySelector('[data-pw=menu-workday]').textContent).toContain('Рабочие часы дня…');
 expect(win.document.activeElement).toBe(node.querySelector('[data-pw=menu-event][data-kind=office]'));
 key(win.document.activeElement,{key:'ArrowDown'});expect(win.document.activeElement.dataset.kind).toBe('meeting');
 key(win.document.activeElement,{key:'End'});expect(win.document.activeElement.dataset.pw).toBe('menu-workday');
 key(win.document.activeElement,{key:'Escape'});expect(menu(f)).toBeNull();
 rightClick(f,'b',14);menu(f).querySelector('[data-pw=menu-event][data-kind=training]').click();
 const dialog=await vi.waitFor(()=>{const d=win.document.querySelector('.pw-event-dialog');if(!d)throw Error('no card');return d;});
 expect(menu(f)).toBeNull();
 expect(dialog.querySelector('[name=kind]:checked').value).toBe('training');
 expect(dialog.querySelector('[name=start]').value).toBe('14:00');expect(dialog.querySelector('[name=end]').value).toBe('15:00');
 expect([...dialog.querySelectorAll('[data-event-person]')].map(n=>n.dataset.eventPerson)).toEqual(['b']);
});

it('repeats a new event weekly: one operation, every event of the series with the same rule',async()=>{
 const f=await mount();
 rightClick(f,'a',8);menu(f).querySelector('[data-pw=menu-event][data-kind=meeting]').click();
 const dialog=await vi.waitFor(()=>{const d=win.document.querySelector('.pw-event-dialog');if(!d)throw Error('no card');return d;});
 const form=dialog.querySelector('form'),repeat=form.elements.namedItem('repeat');
 repeat.value='weekly';repeat.dispatchEvent(new win.Event('change',{bubbles:true}));
 const until=form.elements.namedItem('until');expect(until.closest('label').hidden).toBe(false);expect(until.value).toBe('2027-01-26');
 until.value='2026-11-16';until.dispatchEvent(new win.Event('input',{bubbles:true}));
 expect(dialog.querySelector('[data-event-repeat]').textContent).toBe('4 события: Пн 26.10 — Пн 16.11');
 form.requestSubmit();
 await vi.waitFor(()=>expect(eventCalls(f)).toHaveLength(1));
 const changes=eventCalls(f)[0].args.p_changes;
 expect(changes.map(c=>c.parts[0].date)).toEqual(['2026-10-26','2026-11-02','2026-11-09','2026-11-16']);
 expect(new Set(changes.map(c=>c.event.series_id)).size).toBe(1);expect(changes.every(c=>c.event.series_id&&c.event.series.freq==='weekly'&&c.event.series.until==='2026-11-16')).toBe(true);
 expect(changes.every(c=>c.parts[0].start===8&&c.parts[0].end===9&&c.people.join()==='a'&&c.expected_revision===0)).toBe(true);
 expect(eventCalls(f)[0].args.p_reason).toBe('Новая серия событий');
 await vi.waitFor(()=>expect(f.root.querySelector('.pw-save-state').textContent).toContain('Создано 4 события · до Пн 16.11'));
 const bar=f.root.querySelector('.pw-plan.pw-event');expect(bar.getAttribute('aria-label')).toContain('повторяется');
});

it('changes this and the following events of a series, and deletes them from the menu; Ctrl + Z brings all back',async()=>{
 const series=[0,7,14,21].map((d,i)=>({id:'s'+i,kind:'meeting',title:'Пятиминутка',people:['a','b'],date:plus(day,d),start:8.5,end:9,revision:1,series_id:SERIES,series:RULE}));
 const f=await mount({events:series});
 const bar=()=>f.root.querySelector('.pw-plan.pw-event[data-person=a]');
 bar().click();f.root.querySelector('[data-pw=event-edit]').click();
 const dialog=await vi.waitFor(()=>{const d=win.document.querySelector('.pw-event-dialog');if(!d)throw Error('no card');return d;});
 expect(dialog.querySelector('[name=repeat]')).toBeNull();expect(dialog.querySelector('.pw-event-series legend').textContent).toContain('Серия · каждую неделю');
 dialog.querySelector('[name=scope][value=following]').checked=true;dialog.querySelector('[name=scope][value=following]').dispatchEvent(new win.Event('change',{bubbles:true}));
 const start=dialog.querySelector('[name=start]');start.value='09:00';start.dispatchEvent(new win.Event('input',{bubbles:true}));
 const end=dialog.querySelector('[name=end]');end.value='09:30';end.dispatchEvent(new win.Event('input',{bubbles:true}));
 dialog.querySelector('form').requestSubmit();
 await vi.waitFor(()=>expect(eventCalls(f)).toHaveLength(1));
 expect(eventCalls(f)[0].args.p_changes).toEqual([expect.objectContaining({source_key:'event:s0',scope:'following',parts:[{id:'event',date:day,start:9,end:9.5,offset:0}]})]);
 expect(f.rows.map(r=>[r.date,r.start])).toEqual([[day,9],[plus(day,7),9],[plus(day,14),9],[plus(day,21),9]]);
 // Меню по событию: «Это и следующие» — одно изменение, сервер удаляет и следующие.
 await vi.waitFor(()=>expect(bar()?.dataset.start).toBe('9'));
 bar().dispatchEvent(new win.MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:10,clientY:10}));
 expect([...menu(f).querySelectorAll('button')].map(b=>b.dataset.pw)).toEqual(['event-edit','event-copy','layout-history','event-delete','event-delete-following']);
 menu(f).querySelector('[data-pw=event-delete-following]').click();
 await vi.waitFor(()=>expect(eventCalls(f)).toHaveLength(2));
 expect(eventCalls(f)[1].args.p_changes).toEqual([{source_key:'event:s0',expected_revision:2,delete:true,scope:'following'}]);
 expect(f.rows.every(r=>r.deleted)).toBe(true);
 // Ctrl + Z: возврат и тех событий серии, которых нет в загруженном периоде.
 await vi.waitFor(()=>expect(f.root.querySelector('.pw-plan.pw-event')).toBeNull());
 key(win.document.body,{key:'z',code:'KeyZ',ctrlKey:true});
 await vi.waitFor(()=>expect(eventCalls(f)).toHaveLength(3));
 expect(eventCalls(f)[2].args.p_changes.map(c=>[c.source_key,c.expected_revision,c.parts?.[0].date,c.event?.series_id])).toEqual([['event:s0',3,day,SERIES],['event:s1',3,plus(day,7),SERIES],['event:s2',3,plus(day,14),SERIES],['event:s3',3,plus(day,21),SERIES]]);
 expect(f.rows.every(r=>!r.deleted)).toBe(true);
});

it('passes an event to another engineer and repeats a single event from the menu',async()=>{
 const f=await mount({events:[{id:'e1',kind:'office',title:'Отчёт',people:['a'],date:day,start:13,end:14,revision:1}]});
 const bar=()=>f.root.querySelector('.pw-plan.pw-event');
 bar().dispatchEvent(new win.MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:10,clientY:10}));
 expect(menu(f).querySelector('[data-pw=event-repeat]')).not.toBeNull();
 menu(f).querySelector('[data-pw=menu-pass][data-person=b]').click();
 await vi.waitFor(()=>expect(eventCalls(f)).toHaveLength(1));
 expect(eventCalls(f)[0].args).toMatchObject({p_reason:'Передача события',p_changes:[{source_key:'event:e1',people:['b']}]});
 await vi.waitFor(()=>expect(bar()?.dataset.person).toBe('b'));
 bar().dispatchEvent(new win.MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:10,clientY:10}));
 menu(f).querySelector('[data-pw=event-repeat]').click();
 const dialog=await vi.waitFor(()=>{const d=win.document.querySelector('.pw-event-dialog');if(!d)throw Error('no card');return d;});
 expect(dialog.querySelector('[name=repeat]').value).toBe('weekly');
 const until=dialog.querySelector('[name=until]');until.value=plus(day,7);until.dispatchEvent(new win.Event('input',{bubbles:true}));
 dialog.querySelector('form').requestSubmit();
 await vi.waitFor(()=>expect(eventCalls(f)).toHaveLength(2));
 const [first,second]=eventCalls(f)[1].args.p_changes;
 expect(first).toMatchObject({source_key:'event:e1',expected_revision:2,parts:[{date:day}]});expect(second).toMatchObject({expected_revision:0,parts:[{date:plus(day,7)}]});
 expect(first.event.series_id).toBe(second.event.series_id);expect(eventCalls(f)[1].args.p_reason).toBe('Повтор события');
});

it('places a task without placement on the chosen day from the menu',async()=>{
 const f=await mount({orders:[{id:'o2',number:43,title:'Профилактика',status:'assigned',work_mode:'onsite',date_from:day,date_to:plus(day,3),engineer_ids:[],lead_engineer:null,job_id:'j',revision:5}]});
 rightClick(f,'b',10);
 const item=menu(f).querySelector('[data-pw=menu-place][data-id=o2]');expect(item.textContent).toContain('№43 · Профилактика');expect(item.querySelector('small').textContent).toBe('срок до Чт 29.10');
 item.click();
 await vi.waitFor(()=>expect(f.saveOrderPlacement).toHaveBeenCalledTimes(1));
 expect(f.saveOrderPlacement.mock.calls[0][0]).toMatchObject({id:'o2',revision:5});
 expect(f.saveOrderPlacement.mock.calls[0][1]).toEqual({date_from:day,date_to:plus(day,3),engineer_ids:['b'],lead_engineer:'b'});
});

it('keeps an engineer to their own lane: no new events or placement for others',async()=>{
 const engineer={id:'a',role:'engineer',active:true};
 const f=await mount({person:engineer});
 expect(f.root.querySelector('.pw-lane[data-person=b]')).toBeNull();
 rightClick(f,'a',10);
 expect([...menu(f).querySelectorAll('button')].map(b=>b.dataset.pw)).toEqual(['menu-event','menu-event','menu-event','menu-event','menu-absence','menu-absence','menu-workday']);
 expect(menu(f).querySelector('[data-pw=menu-absence]').textContent).toBe('Запросить отсутствие с 10:00…');
});
