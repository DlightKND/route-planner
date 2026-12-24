import {it,expect,vi,afterEach} from 'vitest';
import {Window} from 'happy-dom';
import {createPlannerWorkspace} from '../src/planner-workspace.js';
import {plannerFixture,actor,day} from './planner-fixture.mjs';
import * as plannerCore from '../src/core/planner-workspace.js';
import {plannerOverlapRows} from '../src/planner-view.js';
let win;

it('shows every lane\'s hours in the day bar and unfolds the night of one day without writes',async()=>{
 const f=await mount(actor,{from:day,to:'2026-11-01'}),days=()=>[...f.root.querySelectorAll('.pw-day')];
 expect(f.root.querySelector('.pw-day-window-row')).toBeNull();
 for(const d of days())expect([...d.querySelectorAll('.pw-day-bar [data-pw=workday-edit]')].map(b=>b.dataset.person)).toEqual(['a','b']);
 const first=days()[0];expect(first.querySelector('.pw-day-bar [data-pw=workday-edit]').textContent).toContain('07:00–16:00');expect(first.dataset.night).toBe('folded');expect(Number(first.dataset.start)).toBeGreaterThan(0);
 click(first,'[data-pw=night]');
 expect(days()[0].dataset.night).toBe('open');expect(days()[0].dataset.start).toBe('0');expect(days()[1].dataset.night).toBe('folded');expect(f.workspace.state.openNights).toEqual([day]);
 click(days()[0],'[data-pw=night]');expect(days()[0].dataset.night).toBe('folded');expect(f.calls.some(c=>c.name==='planner_apply')).toBe(false);
});

it('removes the displayed chronological multi-selection rather than insertion-order neighbour',async()=>{
 const f=await mount(),group=f.groups[0];group.parts[0].start=8;group.parts[0].end=10;f.groups.unshift({source_key:'road:t:0',trip_id:'t',kind:'road',people:['a','b'],parts:[{id:'r',date:day,start:7,end:8,offset:0}],auto_parts:[{id:'r',date:day,start:7,end:8,offset:0}],auto_people:['a','b'],manual:false,revision:0,trip_revision:0});await f.workspace.refresh();const work=f.root.querySelector('.pw-plan:not(.pw-road)'),road=f.root.querySelector('.pw-road');
 work.click();click(f.root,'[data-pw=part-menu]');click(f.root,'[data-pw=selection-start]');road.click();
 expect(f.workspace.state.multiParts).toHaveLength(2);expect(f.root.querySelector('.pw-selection-count').textContent).toBe('Выбрано 2');
 click(f.root,'.pw-selection-remove');expect(f.workspace.state.multiParts).toHaveLength(1);expect(f.workspace.state.multiParts[0].source_key).toBe(work.dataset.key);
 expect(f.root.querySelector('.focus-name').textContent).toContain('Задание');expect(f.calls.some(c=>c.name==='planner_apply')).toBe(false);
});

it('keeps many selected blocks in a bounded rail and exposes the complete selection list',async()=>{
 const f=await mount();
 for(let i=0;i<6;i++)f.groups.push({source_key:'road:t:'+i,trip_id:'t',kind:'road',people:['a','b'],parts:[{id:'r'+i,date:day,start:7+i,end:7.25+i,offset:0}],auto_parts:[{id:'r'+i,date:day,start:7+i,end:7.25+i,offset:0}],auto_people:['a','b'],manual:false,revision:0,trip_revision:0});
 await f.workspace.refresh();click(f.root,'.pw-plan:not(.pw-road)');click(f.root,'[data-pw=part-menu]');click(f.root,'[data-pw=selection-start]');
 for(let i=0;i<6;i++)click(f.root,'.pw-plan[data-part=r'+i+']');
 expect(f.root.querySelectorAll('.pw-selection-chip')).toHaveLength(4);expect(f.root.querySelector('[data-pw=selection-overflow]').textContent).toContain('Ещё 3');
 click(f.root,'[data-pw=selection-overflow]');expect(win.document.querySelectorAll('.pw-selection-list-row')).toHaveLength(7);
 click(win.document,'.pw-selection-list-row [data-pw=selection-remove]');expect(f.workspace.state.multiParts).toHaveLength(6);expect(f.calls.some(c=>c.name==='planner_apply')).toBe(false);
});
afterEach(async()=>{vi.unstubAllGlobals();vi.restoreAllMocks();await win?.happyDOM.close();});
async function mount(person=actor,view={},{width=1200}={}){win=new Window({width,height:900,url:'https://test.invalid'});for(const key of ['window','document','requestAnimationFrame'])vi.stubGlobal(key,typeof win[key]==='function'?win[key].bind(win):win[key]);vi.spyOn(globalThis,'setInterval').mockImplementation(()=>0);const f=plannerFixture();win.localStorage.setItem('dlight:planner-view:test-project:'+person.id,JSON.stringify({from:day,to:day,people:['a','b'],...view}));win.document.body.innerHTML='<section class="view view-schedule active"><div id="canonicalPlannerHost"></div></section>';const notify=vi.fn(),workspace=createPlannerWorkspace({host:()=>win.document.getElementById('canonicalPlannerHost'),db:()=>f.db,actor:()=>person,project:()=>f.db.supabaseUrl,profiles:()=>f.profiles,settings:()=>f.settings,notify,confirm:async()=>true});await workspace.open();return {...f,workspace,notify,root:win.document.getElementById('canonicalPlannerHost')};}
const click=(root,selector)=>root.querySelector(selector).click();
it('closes a floating filter with Escape while preserving the selected bar and overview state',async()=>{
 const f=await mount();click(f.root,'.pw-plan');click(f.root,'[data-pw=overview]');const selected=structuredClone(f.workspace.state.selection);click(f.root,'[data-pw=filters]');
 expect(f.root.querySelector('.pw-context').hidden).toBe(true);expect(f.root.querySelector('[data-pw=overview]').getAttribute('aria-expanded')).toBe('false');
 const dialog=win.document.querySelector('#pw-filter-panel');expect(dialog.getAttribute('aria-labelledby')).toBe('pw-dialog-title');
 dialog.querySelector('button').dispatchEvent(new win.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
 await vi.waitFor(()=>expect(win.document.querySelector('#pw-filter-panel')).toBeNull());
 expect(f.workspace.state.selection).toEqual(selected);expect(f.root.querySelector('.pw-context').hidden).toBe(false);expect(f.root.querySelector('[data-pw=overview]').getAttribute('aria-expanded')).toBe('true');
});
it('associates reversed filter bounds with both fields and clears the error on correction',async()=>{
 const f=await mount();click(f.root,'[data-pw=filters]');const form=win.document.querySelector('#pw-dialog-form');form.querySelector('[name=duration][value=custom]').checked=true;form.querySelector('[name=durationMin]').value='5';form.querySelector('[name=durationMax]').value='2';form.dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));
 await vi.waitFor(()=>expect(form.querySelector('[name=durationMax]').getAttribute('aria-invalid')).toBe('true'));
 expect(form.querySelector('[name=durationMin]').getAttribute('aria-describedby')).toBe('pw-dialog-error');expect(form.querySelector('[type=submit]').disabled).toBe(false);expect(f.workspace.state.durationMin).toBeNull();
 form.querySelector('[name=durationMax]').dispatchEvent(new win.Event('input',{bubbles:true}));expect(form.querySelector('[aria-invalid]')).toBeNull();expect(form.querySelector('.pw-form-error').textContent).toBe('');
});
it('shows active filters as chips under the header and removes them one by one or all at once',async()=>{
 const f=await mount(actor,{people:['a'],workMode:'depot',durationMin:2,durationMax:8});
 const chips=()=>[...f.root.querySelectorAll('.pw-filter-chip')].map(c=>c.textContent);
 expect(chips()).toEqual(['Команда: 1 из 2','В депо','2–8 ч']);expect(f.root.querySelector('[data-pw=filters] .badge').textContent).toBe('3');
 click(f.root,'[data-pw=filter-remove][data-chip=workMode]');expect(f.workspace.state.workMode).toBe('');expect(chips()).toEqual(['Команда: 1 из 2','2–8 ч']);
 expect(win.document.activeElement.dataset.chip).toBe('duration');
 click(f.root,'[data-pw=filters-reset]');expect(f.workspace.state.people).toEqual(['a','b']);expect(f.workspace.state.durationMax).toBeNull();
 expect(f.root.querySelector('.pw-filter-row')).toBeNull();expect(f.root.querySelector('[data-pw=filters] .badge').hidden).toBe(true);
 expect(f.calls.some(c=>c.name==='planner_apply')).toBe(false);
});
it('applies a duration preset from the filter draft and keeps at least one engineer',async()=>{
 const f=await mount();click(f.root,'[data-pw=filters]');const panel=win.document.querySelector('#pw-filter-panel'),form=panel.querySelector('form');
 expect(panel.querySelector('.filter-group,details')).toBeNull();expect(panel.querySelector('[type=submit]').textContent).toBe('Показать 1 задание');
 form.querySelector('[name=duration][value=long]').checked=true;form.dispatchEvent(new win.Event('change',{bubbles:true}));expect(panel.querySelector('[type=submit]').textContent).toBe('Показать 0 заданий');
 click(panel,'[data-pw=people-none]');expect(panel.querySelector('[data-pw-people-count]').textContent).toBe('0 из 2 инженеров');
 form.dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));await vi.waitFor(()=>expect(panel.querySelector('.pw-form-error').textContent).toBe('Выберите хотя бы одного инженера.'));
 click(panel,'[data-pw=people-all]');form.dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));
 await vi.waitFor(()=>expect(f.workspace.state.durationMin).toBe(8));expect(f.workspace.state.durationMax).toBeNull();expect(f.root.querySelector('.pw-filter-chip').textContent).toBe('от 8 ч');
});
it('keeps the chart view out of filters: «Вид» switches apply at once and Escape closes the menu',async()=>{
 const f=await mount();click(f.root,'[data-pw=view-menu]');expect(f.root.querySelector('[data-pw=view-menu]').getAttribute('aria-expanded')).toBe('true');
 const legend=f.root.querySelector('[data-pw-view=showLegend]');expect(legend.getAttribute('role')).toBe('switch');legend.checked=true;legend.dispatchEvent(new win.Event('change',{bubbles:true}));
 await vi.waitFor(()=>expect(f.workspace.state.showLegend).toBe(true));expect(f.root.querySelector('.calendar-window-legend')).not.toBeNull();
 expect(f.root.querySelector('#pw-view-menu')).not.toBeNull();expect(win.document.activeElement.dataset.pwView).toBe('showLegend');expect(f.root.querySelector('.pw-filter-row')).toBeNull();
 win.document.activeElement.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
 expect(f.root.querySelector('#pw-view-menu')).toBeNull();expect(win.document.activeElement.dataset.pw).toBe('view-menu');
 expect(JSON.parse(win.localStorage.getItem('dlight:planner-view:'+f.db.supabaseUrl+':'+actor.id)).showLegend).toBe(true);
});
it('selects one physical bar, its joint copy and opens the canonical task context',async()=>{const f=await mount();expect(f.root.querySelectorAll('.pw-plan')).toHaveLength(2);click(f.root,'.pw-plan');expect(f.root.querySelector('.pw-context').hidden).toBe(false);expect(f.root.querySelector('.focusbar').hidden).toBe(false);expect(f.root.querySelector('.focus-name').textContent).toBe('Задание №42');expect(f.notify).not.toHaveBeenCalled();expect(f.root.querySelectorAll('[data-state=primary]')).toHaveLength(1);expect(f.root.querySelectorAll('[data-state=shared]')).toHaveLength(1);click(f.root,'[data-pw=part-menu]');click(win.document,'[data-pw=part-details]');expect(f.root.querySelector('.pw-context-body').textContent).toContain('Задание №42');});
it('previews and cancels a road/work split without any server write',async()=>{const f=await mount();click(f.root,'.pw-plan');click(f.root,'[data-pw=part-menu]');click(win.document,'[data-pw=edit-split]');expect(f.root.querySelectorAll('.pw-cut-line')).toHaveLength(2);expect(f.workspace.isDirty()).toBe(true);click(f.root,'[data-pw=edit-cancel]');expect(f.root.querySelector('.pw-editor')).toBeNull();expect(f.calls.some(c=>c.name==='planner_apply')).toBe(false);});
it('uses own day bounds and does not render financial statistics for engineers',async()=>{const f=await mount({id:'a',role:'engineer',active:true});expect(f.root.querySelector('.pw-day').dataset.start).toBe('7');expect(f.root.querySelectorAll('.pw-plan')).toHaveLength(1);click(f.root,'[data-pw=mode][data-mode=stats]');await Promise.resolve();expect(f.root.querySelector('.pw-statistics').textContent).toContain('Моя статистика');expect(f.root.querySelector('.pw-statistics').textContent).not.toMatch(/Выручка|Прибыль/);expect(f.calls.filter(c=>c.table==='trips').every(c=>!c.columns.includes('econ_snapshot'))).toBe(true);});
it('renders overlapping bookings as accessible separate cards',()=>{const slots=plannerOverlapRows([{id:'a',start:8,end:10},{id:'b',start:9,end:11},{id:'c',start:11,end:12}]);expect(slots.map(r=>[r.id,r.slot,r.slots])).toEqual([['a',0,2],['b',1,2],['c',0,1]]);});
it('opens a bar menu immediately after pointer selection without suppressing the command',async()=>{const f=await mount(),card=f.root.querySelector('.pw-plan');card.dispatchEvent(new win.PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:1,clientX:10,clientY:10}));win.document.dispatchEvent(new win.PointerEvent('pointerup',{bubbles:true,pointerId:1,clientX:10,clientY:10}));click(f.root,'[data-pw=part-menu]');expect(win.document.querySelector('[data-pw=edit-split]')).not.toBeNull();});
it('selects separate road/work bars, previews a shared move, cancels, then saves one atomic operation',async()=>{
 const f=await mount(),work=f.groups[0];work.parts[0].start=8;work.parts[0].end=10;work.auto_parts=structuredClone(work.parts);f.groups.unshift({source_key:'road:t:0',trip_id:'t',kind:'road',people:['a','b'],parts:[{id:'r',date:day,start:7,end:8,offset:0}],auto_parts:[{id:'r',date:day,start:7,end:8,offset:0}],auto_people:['a','b'],manual:false,revision:0,trip_revision:0});await f.workspace.refresh();
 click(f.root,'.pw-plan[data-part=r]');click(f.root,'[data-pw=part-menu]');click(f.root,'[data-pw=selection-start]');click(f.root,'.pw-plan[data-part=p]');expect(f.workspace.state.multiParts).toHaveLength(2);expect(f.root.querySelectorAll('[data-multi-selected=true]')).toHaveLength(4);
 click(f.root,'[data-pw=part-menu]');click(f.root,'[data-pw=edit-move]');const input=f.root.querySelector('.pw-editor [name=start]');input.value='09:00';input.dispatchEvent(new win.Event('input',{bubbles:true}));expect(f.calls.filter(c=>c.name==='planner_apply')).toHaveLength(0);expect(f.root.querySelectorAll('.pw-ghost')).toHaveLength(4);click(f.root,'[data-pw=edit-cancel]');expect(f.root.querySelector('.pw-editor')).toBeNull();
 click(f.root,'[data-pw=part-menu]');click(f.root,'[data-pw=edit-move]');const next=f.root.querySelector('.pw-editor [name=start]');next.value='09:00';next.dispatchEvent(new win.Event('input',{bubbles:true}));f.root.querySelector('.pw-editor').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));await vi.waitFor(()=>expect(f.calls.filter(c=>c.name==='planner_apply')).toHaveLength(1));expect(f.calls.find(c=>c.name==='planner_apply').args.p_changes).toHaveLength(2);expect(f.notify).not.toHaveBeenCalled();
});

// Сводка факта дня — у списка недели, он остаётся на телефоне.
it('opens one compact trip/day chronology for 200 GPS pieces without changing scale or writing data',async()=>{
 const f=await mount(actor,{from:day,to:'2026-11-01',zoom:100},{width:390});const start=Date.parse(day+'T06:00:00Z');f.tables.trip_tracks.push({trip_id:'t',data:{segments:Array.from({length:200},(_,i)=>({kind:'track',km:1,fromTs:new Date(start+i*60000).toISOString(),toTs:new Date(start+(i+1)*60000).toISOString()}))}});await f.workspace.refresh();
 expect(f.root.querySelectorAll('.pw-week-day')).toHaveLength(7);expect(f.root.querySelectorAll('.pw-week-fact-summary')).toHaveLength(2);expect(f.root.querySelector('.pw-week-fact-summary').textContent).toContain('3:20');
 click(f.root,'.pw-week-fact-summary');expect(f.workspace.state.selection).toMatchObject({kind:'fact',fact_day:true,trip_id:'t',date:day,person:'a'});expect(f.workspace.state.viewDays).toBeGreaterThanOrEqual(7);expect(f.root.querySelector('.pw-context').hidden).toBe(false);expect(f.root.querySelectorAll('.pw-week-episode')).toHaveLength(1);expect(f.root.querySelector('.pw-week-episode').textContent).toContain('Дорога');expect(f.root.querySelector('.pw-week-fact-summary').getAttribute('aria-expanded')).toBe('true');
 click(f.root,'[data-pw=context-close]');expect(f.root.querySelector('.pw-context').hidden).toBe(true);expect(f.root.querySelector('.pw-fact-popover')).toBeNull();click(f.root,'.pw-week-fact-summary');expect(f.root.querySelector('.pw-context').hidden).toBe(false);expect(f.calls.some(c=>c.name==='planner_apply')).toBe(false);
});

it('moves the scale toward hours with Right/+ and preserves saved zoom preferences',async()=>{
 const f=await mount(actor,{zoom:70}),slider=f.root.querySelector('[data-pw-scale]');expect(slider.value).toBe('30');expect(f.workspace.state.viewDays).toBeGreaterThanOrEqual(7);
 slider.value='100';slider.dispatchEvent(new win.Event('input',{bubbles:true}));expect(f.workspace.state.zoom).toBe(0);expect(f.workspace.state.viewDays).toBeLessThan(1);expect(slider.getAttribute('aria-valuetext')).toBe('3 ч');
 click(f.root,'[data-pw=zoom-out]');await vi.waitFor(()=>expect(f.workspace.state.zoom).toBe(7));click(f.root,'[data-pw=zoom-in]');await vi.waitFor(()=>expect(f.workspace.state.zoom).toBe(0));
 expect(JSON.parse(win.localStorage.getItem('dlight:planner-view:test-project:'+actor.id)).zoom).toBe(0);expect(f.calls.some(c=>c.name==='planner_apply')).toBe(false);
});
it('zooms only the calendar on Ctrl+wheel, clamps the scale and leaves previews unchanged',async()=>{
 const f=await mount(actor,{zoom:70}),cal=f.root.querySelector('.pw-calendar');const wheel=(deltaY,options={})=>{const e=new win.WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY,...options});Object.defineProperty(e,'ctrlKey',{value:options.ctrlKey??false});cal.dispatchEvent(e);return e;};
 expect(wheel(-120).defaultPrevented).toBe(false);expect(f.workspace.state.zoom).toBe(70);
 expect(wheel(-120,{ctrlKey:true}).defaultPrevented).toBe(true);await vi.waitFor(()=>expect(f.workspace.state.zoom).toBeLessThan(70));const before=f.workspace.state.zoom;
 wheel(120,{ctrlKey:true,deltaMode:1});await vi.waitFor(()=>expect(f.workspace.state.zoom).toBeGreaterThan(before));
 const slider=f.root.querySelector('[data-pw-scale]');slider.value='100';slider.dispatchEvent(new win.Event('input',{bubbles:true}));wheel(-120,{ctrlKey:true});await new Promise(r=>win.requestAnimationFrame(r));expect(f.workspace.state.zoom).toBe(0);
 click(f.root,'.pw-plan');click(f.root,'[data-pw=part-menu]');click(win.document,'[data-pw=edit-split]');wheel(120,{ctrlKey:true});await new Promise(r=>win.requestAnimationFrame(r));expect(f.workspace.state.zoom).toBe(0);expect(f.workspace.isDirty()).toBe(true);expect(f.calls.some(c=>c.name==='planner_apply')).toBe(false);
});

it('reuses the GPS projection through zooms and reloads it after a data refresh',async()=>{
 const project=vi.spyOn(plannerCore,'plannerFacts'),f=await mount(),slider=f.root.querySelector('[data-pw-scale]'),before=project.mock.calls.length;
 const scale=value=>{slider.value=String(value);slider.dispatchEvent(new win.Event('input',{bubbles:true}));};for(const value of [80,79,75,10,0,20,85])scale(value);
 expect(project.mock.calls.length).toBe(before);f.tables.trip_tracks.push({trip_id:'t',data:{segments:[{kind:'track',km:1,fromTs:day+'T06:00:00Z',toTs:day+'T07:00:00Z'}]}});await f.workspace.refresh();expect(project.mock.calls.length).toBe(before+1);expect(f.root.querySelectorAll('.pw-fact-mark')).toHaveLength(2);expect(f.calls.some(c=>c.name==='planner_apply')).toBe(false);
});

it('arms working boundaries after a stationary hold, lets early motion go, and restores the preview on Escape or refresh',async()=>{
 const f=await mount();let activate;
 vi.spyOn(win,'setTimeout').mockImplementation(fn=>{activate=fn;return 1;});vi.spyOn(win,'clearTimeout').mockImplementation(()=>{});vi.spyOn(win,'requestAnimationFrame').mockImplementation(()=>1);vi.spyOn(win,'cancelAnimationFrame').mockImplementation(()=>{});
 const line=()=>f.root.querySelector('.pw-day-boundary[data-person=a][data-boundary=start]'),point=(target,type,y,id=1)=>target.dispatchEvent(new win.PointerEvent(type,{bubbles:true,cancelable:true,pointerId:id,pointerType:'mouse',isPrimary:true,button:0,clientX:100,clientY:y}));
 point(line(),'pointerdown',200);point(win.document,'pointermove',240);activate();point(win.document,'pointerup',240);expect(f.root.querySelector('.is-dragging')).toBeNull();expect(line().getAttribute('aria-valuenow')).toBe('7');expect(f.root.querySelector('.pw-workday-dialog')).toBeNull();
 point(line(),'pointerdown',197);point(win.document,'pointermove',200);activate();expect(line().getAttribute('aria-valuenow')).toBe('7');expect(f.root.querySelector('.pw-calendar').dataset.boundaryDragging).toBe('start');expect(line().classList.contains('is-dragging')).toBe(true);const scale=Number(f.root.querySelector('.pw-day').dataset.scale);point(win.document,'pointermove',200+scale,2);expect(line().getAttribute('aria-valuenow')).toBe('7');point(win.document,'pointermove',200+scale);expect(line().getAttribute('aria-valuenow')).toBe('8');win.document.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));expect(line().getAttribute('aria-valuenow')).toBe('7');expect(f.root.querySelector('.is-dragging')).toBeNull();expect(f.workspace.isDirty()).toBe(false);
 point(line(),'pointerdown',200);const stale=activate;await f.workspace.refresh();stale();expect(f.root.querySelector('.is-dragging')).toBeNull();expect(f.workspace.isDirty()).toBe(false);expect(f.notify).not.toHaveBeenCalled();
});
