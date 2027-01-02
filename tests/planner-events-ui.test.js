import {it,expect,vi,afterEach} from 'vitest';
import {Window} from 'happy-dom';
import {createPlannerWorkspace} from '../src/planner-workspace.js';
import {plannerFixture,actor,day} from './planner-fixture.mjs';
let win;

// Сервер событий как public.planner_event_apply и planner_calendar_apply: ревизии, права, сверхурочные, мягкое удаление.
function withEvents(f,events){
 const base=f.db.rpc.bind(f.db),rows=events.map(e=>({...e})),overtime=[];
 const group=e=>({source_key:'event:'+e.id,kind:'event',event_id:e.id,order_id:null,trip_id:null,people:[...e.people],revision:e.revision,manual:true,deleted:!!e.deleted,parts:[{id:'event',date:e.date,start:e.start,end:e.end,offset:0}],event:{kind:e.kind,title:e.title,job_id:e.job_id||null,note:e.note||null,created_by:e.created_by}});
 const applyEvents=args=>{
  f.calls.push({name:'planner_event_apply',args:structuredClone(args)});const layouts=[],before=[];
  for(const c of args.p_changes){const id=c.source_key.slice(6);let row=rows.find(e=>e.id===id);
   if(row&&row.revision!==c.expected_revision)return {error:{message:'Событие изменено другим пользователем. Обновите график'}};
   before.push(row?group(row):null);
   if(c.delete){Object.assign(row,{deleted:true,revision:row.revision+1});layouts.push(group(row));continue;}
   const p=c.parts[0],fields={kind:c.event.kind,title:c.event.title,people:c.people,date:p.date,start:p.start,end:p.end,job_id:c.event.job_id,note:c.event.note,deleted:false};
   if(row)Object.assign(row,fields,{revision:row.revision+1});else rows.push(row={id,...fields,revision:1,created_by:'manager'});layouts.push(group(row));}
  return {data:{layouts,before}};
 };
 f.db.rpc=async(name,args)=>{
  if(name==='planner_snapshot'){const result=await base(name,args);return {data:{...result.data,events:rows.filter(e=>!e.deleted).map(group),overtime:structuredClone(overtime)}};}
  if(name==='planner_event_apply')return applyEvents(args);
  if(name==='planner_calendar_apply'){
   f.calls.push({name,args:structuredClone(args)});
   const move=args.p_move?.kind==='event'?applyEvents({p_operation:args.p_operation,p_changes:args.p_move.changes,p_reason:args.p_reason}):{data:{}};
   if(move.error)return move;
   const reverse_actions=[];
   for(const a of args.p_actions||[]){
    if(a.action==='approve'){const id='ot-'+(overtime.length+1);overtime.push({...a,id});reverse_actions.unshift({action:'revoke',id});}
    else if(a.action==='revoke'){const idx=overtime.findIndex(x=>x.id===a.id);if(idx>=0){const [old]=overtime.splice(idx,1);reverse_actions.unshift({...old,action:'approve'});}}
   }
   return {data:{...move.data,reverse_actions}};
  }
  return base(name,args);
 };
 return rows;
}
async function mount(person=actor,events=[{id:'e1',kind:'office',title:'Отчёт по выезду',people:['a'],date:day,start:13,end:14.5,revision:1,created_by:'manager'}],view={}){
 win=new Window({width:1200,height:900,url:'https://test.invalid'});for(const key of ['window','document','requestAnimationFrame'])vi.stubGlobal(key,typeof win[key]==='function'?win[key].bind(win):win[key]);vi.spyOn(globalThis,'setInterval').mockImplementation(()=>0);
 const f=plannerFixture(),rows=withEvents(f,events);
 win.localStorage.setItem('dlight:planner-view:test-project:'+person.id,JSON.stringify({from:day,to:day,people:['a','b'],...view}));
 win.document.body.innerHTML='<section class="view view-schedule active"><div id="canonicalPlannerHost"></div></section>';
 const notify=vi.fn(),workspace=createPlannerWorkspace({host:()=>win.document.getElementById('canonicalPlannerHost'),db:()=>f.db,actor:()=>person,project:()=>f.db.supabaseUrl,profiles:()=>f.profiles,settings:()=>f.settings,notify,confirm:async()=>true});
 await workspace.open();return {...f,rows,workspace,notify,root:win.document.getElementById('canonicalPlannerHost')};
}
const card=f=>f.root.querySelector('.pw-plan.pw-event');
const eventCalls=f=>f.calls.filter(c=>c.name==='planner_event_apply');
const key=(target,init)=>target.dispatchEvent(new win.KeyboardEvent('keydown',{bubbles:true,cancelable:true,...init}));
afterEach(async()=>{vi.unstubAllGlobals();vi.restoreAllMocks();await win?.happyDOM.close();});

it('shows an event as its own card and counts it as office time in the lane head',async()=>{
 const f=await mount();
 expect(card(f).dataset.eventKind).toBe('office');expect(card(f).dataset.person).toBe('a');
 expect(card(f).querySelector('.pw-event-title').textContent).toBe('Отчёт по выезду');
 expect(card(f).querySelector('.pw-event-kind').textContent).toBe('Офис');
 expect(card(f).getAttribute('aria-label')).toContain('Офис · Отчёт по выезду');
 const head=[...f.root.querySelectorAll('.pw-crew')].find(c=>c.dataset.person==='a');
 expect(head.querySelector('.pw-load-office').textContent).toBe(' · офис 1:30');expect(head.querySelector('.pw-load-fill-office')).not.toBeNull();
 expect(f.root.querySelector('.pw-lane[data-person=a]').dataset.create).toBe('true');
});

it('selects an event, shows its details and edits it in the floating card',async()=>{
 const f=await mount();card(f).click();
 expect(f.workspace.state.selection).toMatchObject({kind:'event',id:'e1',source_key:'event:e1',part_id:'event'});
 const context=f.root.querySelector('.pw-context');
 expect(context.querySelector('h2').textContent).toBe('Отчёт по выезду');expect(context.querySelector('.pw-event-chip').textContent).toBe('Офис');
 expect(context.textContent).toContain('13:00–14:30');
 expect(f.root.querySelector('.pw-event-actions [data-pw=event-edit]')).not.toBeNull();
 f.root.querySelector('.pw-event-actions [data-pw=event-edit]').click();
 const dialog=win.document.querySelector('.pw-event-dialog');expect(dialog.dataset.floating).toBe('true');
 const form=dialog.querySelector('form');expect(form.elements.namedItem('title').value).toBe('Отчёт по выезду');expect(form.elements.namedItem('start').value).toBe('13:00');
 form.elements.namedItem('title').value='Отчёт и акт';form.elements.namedItem('title').dispatchEvent(new win.Event('input',{bubbles:true}));
 dialog.querySelector('[data-event-step=end][data-delta="1"]').click();expect(form.elements.namedItem('end').value).toBe('14:45');
 form.requestSubmit();
 await vi.waitFor(()=>expect(eventCalls(f)).toHaveLength(1));
 expect(eventCalls(f)[0].args.p_changes).toEqual([{source_key:'event:e1',expected_revision:1,people:['a'],parts:[{id:'event',date:day,start:13,end:14.75,offset:0}],event:{kind:'office',title:'Отчёт и акт',job_id:null,note:null,series_id:null,series:null}}]);
 await vi.waitFor(()=>expect(win.document.querySelector('.pw-event-dialog')).toBeNull());
 expect(card(f).querySelector('.pw-event-title').textContent).toBe('Отчёт и акт');
});

it('warns about overlapping work in the card and moves the event to the common free window',async()=>{
 const f=await mount(actor,[{id:'e1',kind:'meeting',title:'Планёрка',people:['a','b'],date:day,start:10,end:11,revision:1,created_by:'manager'}]);
 card(f).click();f.root.querySelector('.pw-event-actions [data-pw=event-edit]').click();
 const dialog=win.document.querySelector('.pw-event-dialog');
 expect(dialog.querySelector('.pw-event-warn').textContent).toContain('Анна в это время: №42 (09:00–11:00).');
 expect(dialog.querySelector('.pw-event-warn').textContent).toContain('Иван в это время: №42');
 expect(dialog.querySelector('.pw-event-free').textContent).toContain('Общее свободное окно: 11:00–12:00');
 dialog.querySelector('[data-event-free]').click();
 const form=dialog.querySelector('form');expect(form.elements.namedItem('start').value).toBe('11:00');expect(form.elements.namedItem('end').value).toBe('12:00');
 expect(dialog.querySelector('.pw-event-warn')).toBeNull();
 expect(f.root.querySelector('.pw-plan.pw-event').dataset.conflict).toBe('busy');
});

it('deletes with Del, brings the event back with Ctrl + Z and deletes again with Ctrl + Shift + Z',async()=>{
 const f=await mount();card(f).click();
 key(card(f),{key:'Delete',code:'Delete'});
 await vi.waitFor(()=>expect(card(f)).toBeNull());
 expect(eventCalls(f)[0].args.p_changes).toEqual([{source_key:'event:e1',expected_revision:1,delete:true}]);
 expect(f.workspace.state.selection).toBeNull();expect(f.root.querySelector('.pw-save-state').textContent).toContain('Событие удалено');
 key(f.root,{key:'z',code:'KeyZ',ctrlKey:true});
 await vi.waitFor(()=>expect(card(f)).not.toBeNull());
 expect(eventCalls(f)[1].args.p_changes[0]).toMatchObject({source_key:'event:e1',expected_revision:2,people:['a'],parts:[{date:day,start:13,end:14.5}],event:{kind:'office',title:'Отчёт по выезду'}});
 key(f.root,{key:'Z',code:'KeyZ',ctrlKey:true,shiftKey:true});
 await vi.waitFor(()=>expect(card(f)).toBeNull());
 expect(eventCalls(f)[2].args.p_changes).toEqual([{source_key:'event:e1',expected_revision:3,delete:true}]);
});

it('duplicates the selected event to the next working day with Ctrl + D',async()=>{
 const f=await mount();card(f).click();
 key(card(f),{key:'d',code:'KeyD',ctrlKey:true});
 await vi.waitFor(()=>expect(eventCalls(f)).toHaveLength(1));
 const [change]=eventCalls(f)[0].args.p_changes;
 expect(change).toMatchObject({expected_revision:0,people:['a'],parts:[{date:'2026-10-27',start:13,end:14.5}],event:{kind:'office',title:'Отчёт по выезду'}});
 expect(change.source_key).not.toBe('event:e1');
 await vi.waitFor(()=>expect(f.workspace.state.selection?.source_key).toBe(change.source_key));
 expect(f.workspace.state.to).toBe('2026-10-27');
});

it('keeps an engineer to own events: no edit for a meeting set by the admin',async()=>{
 const engineer={id:'a',role:'engineer',active:true};
 const f=await mount(engineer,[{id:'e1',kind:'meeting',title:'Планёрка',people:['a','b'],date:day,start:13,end:14,revision:1,created_by:'manager'}]);
 expect(card(f).dataset.editable).toBe('false');expect(card(f).querySelector('.pw-event-edge')).toBeNull();
 card(f).click();
 expect(f.root.querySelector('.pw-event-actions [data-pw=event-edit]')).toBeNull();
 f.workspace.state.contextOpen=true;f.root.querySelector('.pw-event-actions [data-pw=part-details]')?.click();
 key(card(f),{key:'Delete',code:'Delete'});
 await vi.waitFor(()=>expect(f.notify).toHaveBeenCalledWith('Изменять это событие может администратор или автор.','warn'));
 expect(eventCalls(f)).toHaveLength(0);
});

it('lets an engineer create an own office event from the card but not on a colleague lane',async()=>{
 const engineer={id:'a',role:'engineer',active:true};
 const f=await mount(engineer,[],{colleagues:true});
 const lanes=[...f.root.querySelectorAll('.pw-lane')];
 expect(lanes.find(l=>l.dataset.person==='a').dataset.create).toBe('true');
 expect(lanes.find(l=>l.dataset.person==='b')?.dataset.create).toBeUndefined();
});

it('lets admin create a warehouse event on a closed weekend as approved overtime and undo atomically',async()=>{
 const sat='2026-10-31';
 const f=await mount(actor,[],{from:sat,to:sat});
 const dayEl=f.root.querySelector('.pw-day[data-date="'+sat+'"]');
 expect(dayEl.dataset.closed).toBe('true');
 expect(dayEl.querySelector('.pw-lane[data-person=a]').dataset.create).toBe('true');
 dayEl.querySelector('[data-pw=workday-edit][data-person=a]').click();
 const workday=win.document.querySelector('.pw-workday-dialog');
 workday.querySelector('[data-pw=overtime-event]').click();
 await vi.waitFor(()=>expect(win.document.querySelector('.pw-event-dialog')).not.toBeNull());
 const dialog=win.document.querySelector('.pw-event-dialog'),form=dialog.querySelector('form');
 expect(dialog.querySelector('.pw-event-overtime').textContent).toContain('Выходной');
 expect(dialog.querySelector('[type=submit]').textContent).toBe('Создать сверхурочно');
 form.querySelector('[name=kind][value=warehouse]').checked=true;
 form.querySelector('[name=kind][value=warehouse]').dispatchEvent(new win.Event('input',{bubbles:true}));
 form.elements.namedItem('start').value='09:00';
 form.elements.namedItem('end').value='13:00';
 form.elements.namedItem('end').dispatchEvent(new win.Event('input',{bubbles:true}));
 form.requestSubmit();
 await vi.waitFor(()=>expect(f.calls.filter(c=>c.name==='planner_calendar_apply')).toHaveLength(1));
 const call=f.calls.find(c=>c.name==='planner_calendar_apply');
 expect(call.args.p_move.kind).toBe('event');
 expect(call.args.p_move.changes[0]).toMatchObject({people:['a'],parts:[{date:sat,start:9,end:13}],event:{kind:'warehouse',title:'Работа на складе'}});
 expect(call.args.p_actions).toMatchObject([{action:'approve',person:'a',date:sat,start:9,end:13}]);
 await vi.waitFor(()=>expect(card(f)).not.toBeNull());
 expect(card(f).dataset.eventKind).toBe('warehouse');
 expect(card(f).dataset.overtime).toBe('true');
 expect(card(f).dataset.conflict).toBeUndefined();
 expect(card(f).querySelector('.pw-overtime-badge').textContent).toBe('Сверхурочно');
 key(f.root,{key:'z',code:'KeyZ',ctrlKey:true});
 await vi.waitFor(()=>expect(card(f)).toBeNull());
 const undoCall=f.calls.filter(c=>c.name==='planner_calendar_apply')[1];
 expect(undoCall.args.p_move.changes[0]).toMatchObject({delete:true});
 expect(undoCall.args.p_actions).toMatchObject([{action:'revoke'}]);
});

it('keeps closed weekend lanes non-creatable for engineers',async()=>{
 const sat='2026-10-31',engineer={id:'a',role:'engineer',active:true};
 const f=await mount(engineer,[],{from:sat,to:sat});
 const dayEl=f.root.querySelector('.pw-day[data-date="'+sat+'"]');
 expect(dayEl.dataset.closed).toBe('true');
 expect(dayEl.querySelector('.pw-lane[data-person=a]').dataset.create).toBeUndefined();
});
