import {it,expect,vi,afterEach} from 'vitest';
import {Window} from 'happy-dom';
import {plannerNavTarget,plannerNavItems,plannerNudgeStep,plannerNudgeDay} from '../src/planner-keyboard.js';
import {createPlannerWorkspace} from '../src/planner-workspace.js';
import {plannerFixture,actor,day} from './planner-fixture.mjs';
// Клавиатура графика (п. 12): одна остановка Tab, стрелки по сетке, Alt + стрелки — предпросмотр, Enter — одно сохранение.
let win;
afterEach(async()=>{vi.unstubAllGlobals();vi.restoreAllMocks();await win?.happyDOM.close();win=null;});

const item=(id,fields)=>({id,seq:0,kind:'part',band:0,tier:3,date:'d1',person:'a',hour:null,...fields});
// День по дням: Анна — колонка 0, Иван — 1; два дня один под другим.
function dayGrid(){
 const list=[
  item('crewA',{kind:'person',cols:[0],y:-1e6,band:-1,tier:0,date:null}),item('crewB',{kind:'person',cols:[1],y:-1e6+1,band:-1,tier:0,date:null,person:'b'}),
  item('hoursA1',{kind:'workday-edit',cols:[0],y:3,tier:1}),item('hoursB1',{kind:'workday-edit',cols:[1],y:3,tier:1,person:'b'}),
  item('nightTop1',{kind:'night',cols:[0,1],y:5,tier:2,person:null}),
  item('barA1',{cols:[0],y:100,hour:9}),item('factA1',{kind:'pick-fact',cols:[0],y:115,hour:10.5}),item('barA2',{cols:[0],y:160,hour:15}),
  item('barB1',{cols:[1],y:130,hour:12,person:'b'}),
  item('nightBottom1',{kind:'night',cols:[0,1],y:400,tier:2,person:null}),
  item('hoursA2',{kind:'workday-edit',cols:[0],y:1003,band:1,tier:1,date:'d2'}),item('nightTop2',{kind:'night',cols:[0,1],y:1005,band:1,tier:2,date:'d2',person:null}),
  item('barA3',{cols:[0],y:1090,band:1,date:'d2',hour:8})];
 list.forEach((x,i)=>x.seq=i);return Object.fromEntries(list.map(x=>[x.id,x]));
}
const go=(grid,from,key,memory)=>plannerNavTarget(Object.values(grid),grid[from],key,memory)?.item.id??null;

it('day view: ↑/↓ walk a lane top to bottom through day rows, night bands, bars and facts',()=>{
 const g=dayGrid();
 expect(['barA1','factA1','barA2','nightBottom1','hoursA2','nightTop2'].map(id=>go(g,id,'ArrowDown',0))).toEqual(['factA1','barA2','nightBottom1','hoursA2','nightTop2','barA3']);
 expect(['barA1','nightTop1','hoursA1','crewA'].map(id=>go(g,id,'ArrowUp',0))).toEqual(['nightTop1','hoursA1','crewA',null]);
 // Ночь — на всю ширину: вниз уходит в ту дорожку, из которой пришли.
 expect(go(g,'nightTop1','ArrowDown',1)).toBe('barB1');expect(go(g,'nightTop1','ArrowRight',0)).toBeNull();
});
it('day view: ←/→ go to the nearest bar of the next lane on the same day, Home/End and Page keys stay with the person',()=>{
 const g=dayGrid();
 expect(go(g,'barA1','ArrowRight',0)).toBe('barB1');expect(go(g,'barB1','ArrowRight',1)).toBeNull();
 // Брусок к бруску: факт ближе по времени, но выбирается брусок.
 expect(go(g,'barB1','ArrowLeft',1)).toBe('barA1');
 expect(go(g,'hoursA1','ArrowRight',0)).toBe('hoursB1');expect(go(g,'crewA','ArrowRight',0)).toBe('crewB');expect(go(g,'crewB','ArrowLeft',1)).toBe('crewA');
 expect(go(g,'barA2','Home',0)).toBe('barA1');expect(go(g,'barA1','End',0)).toBe('barA2');expect(go(g,'barA1','Home',0)).toBeNull();
 expect(go(g,'barA1','PageDown',0)).toBe('barA3');expect(go(g,'barA3','PageUp',0)).toBe('barA1');expect(go(g,'barB1','PageDown',1)).toBeNull();
});
it('week scale: day columns hold people lanes, empty lanes are skipped and the header keeps the day',()=>{
 // Колонки: пн Анна 0, пн Иван 1, вт Анна 2, вт Иван 3.
 const list=[item('crewA',{kind:'person',cols:[0,2],y:-1e6,band:-1,tier:0,date:null}),item('crewB',{kind:'person',cols:[1,3],y:-1e6+1,band:-1,tier:0,date:null,person:'b'}),
  item('toggle1',{kind:'day-toggle',cols:[0,1],y:1,tier:1,person:null}),item('toggle2',{kind:'day-toggle',cols:[2,3],y:1,tier:1,date:'d2',person:null}),
  item('barA1',{cols:[0],y:100,hour:9}),item('barB2',{cols:[3],y:150,hour:14,date:'d2',person:'b'})];
 list.forEach((x,i)=>x.seq=i);const g=Object.fromEntries(list.map(x=>[x.id,x]));
 expect(go(g,'barA1','ArrowRight',0)).toBe('barB2');expect(go(g,'barA1','ArrowUp',0)).toBe('toggle1');expect(go(g,'toggle1','ArrowUp',0)).toBe('crewA');
 expect(go(g,'toggle1','ArrowRight',0)).toBe('toggle2');expect(go(g,'barA1','PageDown',0)).toBeNull();
 expect(plannerNavTarget(list,g.crewA,'ArrowRight',2)).toMatchObject({item:{id:'crewB'},col:3});
});
it('nudge steps snap to 15 minutes (Shift — an hour), stay inside the day and move whole days',()=>{
 expect(plannerNudgeStep({date:'2026-10-05',start:9},'ArrowDown')).toEqual({date:'2026-10-05',start:9.25});
 expect(plannerNudgeStep({date:'2026-10-05',start:9.1},'ArrowDown')).toEqual({date:'2026-10-05',start:9.25});
 expect(plannerNudgeStep({date:'2026-10-05',start:9.1},'ArrowUp')).toEqual({date:'2026-10-05',start:9});
 expect(plannerNudgeStep({date:'2026-10-05',start:9.25},'ArrowDown',true)).toEqual({date:'2026-10-05',start:10});
 expect(plannerNudgeStep({date:'2026-10-05',start:0},'ArrowUp')).toEqual({date:'2026-10-05',start:0});
 expect(plannerNudgeStep({date:'2026-10-05',start:23.75},'ArrowDown')).toEqual({date:'2026-10-05',start:23.75});
 expect(plannerNudgeStep({date:'2026-10-31',start:9},'ArrowRight')).toEqual({date:'2026-11-01',start:9});
 expect(plannerNudgeStep({date:'2026-10-05',start:9},'ArrowLeft')).toEqual({date:'2026-10-04',start:9});
 expect(plannerNudgeDay('2026-10-05')).toBe('Пн 05.10');expect(plannerNudgeDay('2026-10-11')).toBe('Вс 11.10');
});
it('reads lanes, day rows and the week header from the markup',()=>{
 win=new Window();const doc=win.document;
 doc.body.innerHTML=`<div id="cal"><div class="pw-crew-head"><button data-pw="person" data-person="a"></button><button data-pw="person" data-person="b"></button></div>
  <div class="pw-week-scale"><div class="pw-week-head"><button data-pw="day-toggle" data-date="2026-10-05"></button><button data-pw="day-toggle" data-date="2026-10-06"></button></div>
  <div class="pw-week-col" data-date="2026-10-05" data-start="7" data-scale="40"><div class="pw-lane" data-person="a"><button data-pw="part" data-start="9"></button><button data-pw="pick-fact" style="top:140px"></button><button data-pw="workday-boundary"></button></div><div class="pw-lane" data-person="b"></div></div>
  <div class="pw-week-col" data-date="2026-10-06" data-start="7" data-scale="40"><div class="pw-lane" data-person="a"></div><div class="pw-lane" data-person="b"><button data-pw="part" data-start="14"></button><button data-pw="pick-plan" tabindex="-1"></button></div></div></div></div>`;
 const rows=plannerNavItems(doc.getElementById('cal')).map(i=>({kind:i.kind,cols:i.cols,tier:i.tier,date:i.date,hour:i.hour}));
 expect(rows).toEqual([{kind:'person',cols:[0,2],tier:0,date:null,hour:null},{kind:'person',cols:[1,3],tier:0,date:null,hour:null},
  {kind:'day-toggle',cols:[0,1],tier:1,date:'2026-10-05',hour:null},{kind:'day-toggle',cols:[2,3],tier:1,date:'2026-10-06',hour:null},
  {kind:'part',cols:[0],tier:3,date:'2026-10-05',hour:9},{kind:'pick-fact',cols:[0],tier:3,date:'2026-10-05',hour:10.5},{kind:'part',cols:[3],tier:3,date:'2026-10-06',hour:14}]);
});

async function mount(){
 win=new Window({width:1200,height:900,url:'https://test.invalid'});for(const key of ['window','document','requestAnimationFrame'])vi.stubGlobal(key,typeof win[key]==='function'?win[key].bind(win):win[key]);vi.spyOn(globalThis,'setInterval').mockImplementation(()=>0);
 const f=plannerFixture();win.localStorage.setItem('dlight:planner-view:test-project:'+actor.id,JSON.stringify({from:day,to:day,people:['a','b']}));
 win.document.body.innerHTML='<section class="view view-schedule active"><div id="canonicalPlannerHost"></div></section>';
 const notify=vi.fn(),workspace=createPlannerWorkspace({host:()=>win.document.getElementById('canonicalPlannerHost'),db:()=>f.db,actor:()=>actor,project:()=>f.db.supabaseUrl,profiles:()=>f.profiles,settings:()=>f.settings,notify,confirm:async()=>true});
 await workspace.open();return {...f,workspace,notify,root:win.document.getElementById('canonicalPlannerHost')};
}
const key=(target,init)=>target.dispatchEvent(new win.KeyboardEvent('keydown',{bubbles:true,cancelable:true,...init}));
const applies=f=>f.calls.filter(c=>c.name==='planner_apply');
const active=()=>win.document.activeElement;

it('the graph is one Tab stop; arrows move focus, Alt + arrows only preview and Enter saves once',async()=>{
 const f=await mount(),cal=f.root.querySelector('.pw-calendar'),stops=[...cal.querySelectorAll('[tabindex="0"]')];
 expect(stops).toHaveLength(1);expect(stops[0].dataset.pw).toBe('part');expect(stops[0].dataset.person).toBe('a');expect(cal.getAttribute('tabindex')).toBe('-1');
 expect([...cal.querySelectorAll('button')].filter(b=>b!==stops[0]).every(b=>b.tabIndex===-1)).toBe(true);
 expect(cal.getAttribute('aria-describedby')).toBe('pw-keys-help');expect(f.root.querySelector('#pw-keys-help').textContent).toContain('Enter сохраняет перенос');
 stops[0].focus();key(stops[0],{key:'ArrowRight'});expect(active().dataset.person).toBe('b');expect(active().tabIndex).toBe(0);expect(stops[0].tabIndex).toBe(-1);
 key(active(),{key:'ArrowLeft'});expect(active()).toBe(stops[0]);
 key(active(),{key:'ArrowUp'});expect(active().dataset.pw).not.toBe('part');key(active(),{key:'ArrowDown'});expect(active()).toBe(stops[0]);
 const bar=active();key(bar,{key:'ArrowDown',altKey:true});key(bar,{key:'ArrowDown',altKey:true});
 expect(applies(f)).toHaveLength(0);expect(f.root.querySelector('.pw-nudge .pw-nudge-when').textContent).toContain('09:30–11:30');expect(f.root.querySelectorAll('.pw-ghost').length).toBeGreaterThan(0);
 expect(f.root.dataset.nudge).toBe('true');expect(f.root.querySelector('#pw-keys-live').textContent).toContain('Enter — сохранить');
 // Обычные стрелки во время предпросмотра фокус не уводят.
 key(bar,{key:'ArrowRight'});expect(active()).toBe(bar);
 key(bar,{key:'Escape'});expect(f.root.querySelector('.pw-nudge')).toBeNull();expect(f.root.querySelectorAll('.pw-ghost')).toHaveLength(0);expect(f.root.dataset.nudge).toBeUndefined();
 key(bar,{key:'ArrowDown',altKey:true});key(bar,{key:'ArrowDown',altKey:true,shiftKey:true});
 expect(f.root.querySelector('.pw-nudge .pw-nudge-when').textContent).toContain('10:00–12:00');
 key(bar,{key:'Enter'});await vi.waitFor(()=>expect(applies(f)).toHaveLength(1));
 expect(applies(f)[0].args.p_changes[0].parts.map(p=>[p.date,p.start,p.end])).toEqual([[day,10,12]]);
 // После сохранения график перерисован, фокус — на том же бруске на новом месте, остановка Tab одна.
 await vi.waitFor(()=>expect(active().dataset?.start).toBe('10'));expect(active().dataset.person).toBe('a');
 expect(f.root.querySelectorAll('.pw-calendar [tabindex="0"]')).toHaveLength(1);expect(f.root.querySelector('.pw-nudge')).toBeNull();
});
it('a bar out of reach refuses the keyboard move with the same reason and keeps the plan',async()=>{
 const f=await mount(),bar=f.root.querySelector('.pw-calendar [tabindex="0"]');
 bar.focus();key(bar,{key:'ArrowUp',altKey:true,shiftKey:true});key(bar,{key:'ArrowUp',altKey:true,shiftKey:true});key(bar,{key:'ArrowUp',altKey:true,shiftKey:true});
 // Раньше начала рабочего дня (7:00) часть не встаёт: предпросмотр остаётся на 07:00.
 expect(f.root.querySelector('.pw-nudge .pw-nudge-when').textContent).toContain('07:00–09:00');
 key(bar,{key:'ArrowUp',altKey:true});expect(f.root.querySelector('.pw-nudge .pw-nudge-when').textContent).toContain('07:00–09:00');
 key(bar,{key:'Escape'});expect(applies(f)).toHaveLength(0);
});
// Щелчок целиком: pointerdown, pointerup и click, как в браузере, — иначе жест перетаскивания остаётся открытым.
const press=(target,init)=>{const o={bubbles:true,cancelable:true,button:0,isPrimary:true,pointerId:1,clientX:0,clientY:0,...init};target.dispatchEvent(new win.PointerEvent('pointerdown',o));target.dispatchEvent(new win.PointerEvent('pointerup',o));target.dispatchEvent(new win.MouseEvent('click',o));};
it('a mouse press focuses the bar under the pointer, so keys work right away; touch leaves focus alone',async()=>{
 const f=await mount(),cal=f.root.querySelector('.pw-calendar'),bars=[...cal.querySelectorAll('[data-pw=part]')],second=bars.find(b=>b.dataset.person==='b');
 expect(active()).not.toBe(second);
 // Касание: фокус не трогаем (экранной клавиатуры у кнопки нет), но кольцо и подсказка — до первой клавиши.
 press(second,{pointerType:'touch'});expect(active()).not.toBe(second);expect(f.root.dataset.input).toBe('pointer');
 press(second,{pointerType:'mouse'});expect(active()).toBe(second);expect(second.tabIndex).toBe(0);
 expect(cal.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
 // Первая клавиша снимает признак указателя: кольцо и подсказка снова видны.
 key(second,{key:'ArrowDown',altKey:true});expect('input' in f.root.dataset).toBe(false);
 expect(f.root.querySelector('.pw-nudge')).not.toBeNull();expect(applies(f)).toHaveLength(0);
 key(second,{key:'Escape'});expect(f.root.querySelector('.pw-nudge')).toBeNull();expect(active()).toBe(second);
});
it('Alt + ←/→ on a fact or a lane header does not leave the page and moves nothing',async()=>{
 const f=await mount(),cal=f.root.querySelector('.pw-calendar'),crew=cal.querySelector('[data-pw=person]')||cal.querySelector('[data-pw=night]');
 crew.focus();
 for(const k of ['ArrowLeft','ArrowRight','ArrowDown']){const e=new win.KeyboardEvent('keydown',{key:k,altKey:true,bubbles:true,cancelable:true});crew.dispatchEvent(e);expect(e.defaultPrevented).toBe(true);}
 expect(f.root.querySelector('.pw-nudge')).toBeNull();expect(applies(f)).toHaveLength(0);
 expect(f.root.querySelector('#pw-keys-live').textContent).toContain('переносят брусок плана или событие');
});
