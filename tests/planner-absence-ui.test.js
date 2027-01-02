import {it,expect,vi,afterEach} from 'vitest';
import {Window} from 'happy-dom';
import {createPlannerWorkspace} from '../src/planner-workspace.js';
import {plannerFixture,actor,day} from './planner-fixture.mjs';
let win;

// Сервер отсутствия как public.planner_absence_apply (упрощённо): закрыть дни, снять, запрос, решение, возврат.
function withAbsence(f){
 const base=f.db.rpc.bind(f.db),rows=f.tables.staff_day,find=(person,date)=>rows.find(r=>r.engineer===person&&r.date===date);
 const state=r=>r?(({engineer,date,...rest})=>(void engineer,void date,structuredClone(rest)))(r):null;
 const next=date=>new Date(Date.parse(date+'T00:00:00Z')+864e5).toISOString().slice(0,10);
 const put=(person,date,value)=>{const index=rows.findIndex(r=>r.engineer===person&&r.date===date);if(value==null){if(index>=0)rows.splice(index,1);return null;}const row={engineer:person,date,...value};if(index>=0)rows[index]=row;else rows.push(row);return row;};
 f.db.rpc=async(name,args)=>{
  if(name!=='planner_absence_apply')return base(name,args);
  f.calls.push({name,args:structuredClone(args)});const days=[];
  for(const c of args.p_changes)for(let date=c.from;date<=(c.to||c.from);date=next(date)){
   const weekend=[0,6].includes(new Date(date+'T12:00:00Z').getUTCDay()),cur=find(c.engineer,date),before=state(cur);let after;
   if(c.action==='restore'){if(JSON.stringify(before)!==JSON.stringify(c.expected??null))return {error:{message:'День уже изменился. Отмена недоступна'}};after=put(c.engineer,date,c.row);}
   else if(weekend)continue;
   else if(c.action==='set')after=put(c.engineer,date,{start_h:c.from_h!=null?7:0,end_h:c.from_h??0,tol_h:0,absence:c.absence,absence_prev:cur?.absence_prev||{row:!!cur,start_h:cur?.start_h??null,end_h:cur?.end_h??null,tol_h:cur?.tol_h??null},proposed_end_h:null,proposed_absence:null,proposed_by:null,proposed_at:null});
   else if(c.action==='clear'){if(!cur?.absence)continue;after=put(c.engineer,date,cur.absence_prev.row?{...cur,start_h:cur.absence_prev.start_h,end_h:cur.absence_prev.end_h,tol_h:cur.absence_prev.tol_h,absence:null,absence_prev:null}:null);}
   else if(c.action==='request')after=put(c.engineer,date,{...(cur||{}),proposed_end_h:c.from_h??null,proposed_absence:c.absence,proposed_by:c.engineer,proposed_at:'2026-10-20T10:00:00+00:00'});
   else continue;
   const saved=state(after);days.push({engineer:c.engineer,date,before,after:saved});
  }
  return {data:{days}};
 };
}
async function mount(person=actor,staff=[],view={}){
 win=new Window({width:1200,height:900,url:'https://test.invalid'});for(const key of ['window','document','requestAnimationFrame'])vi.stubGlobal(key,typeof win[key]==='function'?win[key].bind(win):win[key]);vi.spyOn(globalThis,'setInterval').mockImplementation(()=>0);
 const f=plannerFixture();f.tables.staff_day.push(...staff);withAbsence(f);
 win.localStorage.setItem('dlight:planner-view:test-project:'+person.id,JSON.stringify({from:day,to:day,people:['a','b'],...view}));
 win.document.body.innerHTML='<section class="view view-schedule active"><div id="canonicalPlannerHost"></div></section>';
 const notify=vi.fn(),workspace=createPlannerWorkspace({host:()=>win.document.getElementById('canonicalPlannerHost'),db:()=>f.db,actor:()=>person,project:()=>f.db.supabaseUrl,profiles:()=>f.profiles,settings:()=>f.settings,notify,confirm:async()=>true,
  saveWorkDay:async()=>{},restoreWorkDay:async()=>{},decideWorkDay:async()=>{}});
 await workspace.open();return {...f,workspace,notify,root:win.document.getElementById('canonicalPlannerHost')};
}
const vacation={engineer:'b',date:day,start_h:0,end_h:0,tol_h:0,absence:'vacation',absence_prev:{row:false,start_h:null,end_h:null,tol_h:null}};
const block=(f,person='b')=>[...f.root.querySelectorAll('.pw-absence')].find(n=>n.dataset.person===person);
const absenceCalls=f=>f.calls.filter(c=>c.name==='planner_absence_apply');
const key=(target,init)=>target.dispatchEvent(new win.KeyboardEvent('keydown',{bubbles:true,cancelable:true,...init}));
afterEach(async()=>{vi.unstubAllGlobals();vi.restoreAllMocks();await win?.happyDOM.close();});

it('shows a vacation as a hatched day with its reason, a smaller fund and work left without the person',async()=>{
 const f=await mount(actor,[vacation]);
 expect(block(f).dataset.reason).toBe('vacation');expect(block(f).textContent).toBe('Отпуск');
 expect(block(f).getAttribute('aria-label')).toBe('Отпуск · Иван · 26.10');
 const hours=[...f.root.querySelectorAll('.pw-day-hours')].find(n=>n.dataset.person==='b');expect(hours.textContent).toBe('Отпуск');
 const head=[...f.root.querySelectorAll('.pw-crew')].find(c=>c.dataset.person==='b');
 expect(head.textContent).toContain('нет рабочих часов');expect(head.querySelector('.pw-load-office').textContent).toContain('отсутствие 9:00');
 // Работа №42 у Ивана стоит в день отпуска — в «Требует решения».
 const plan=[...f.root.querySelectorAll('.pw-plan')].find(n=>n.dataset.person==='b');expect(plan.getAttribute('aria-label')).toContain('Отпуск · Иван');
 expect(plan.getAttribute('aria-label')).not.toContain('Нерабочий день в датах задания');
});

it('selects the absence, removes it with Del and brings it back with Ctrl + Z',async()=>{
 const f=await mount(actor,[vacation]);block(f).click();
 expect(f.workspace.state.selection).toMatchObject({kind:'absence',id:'absence:b:'+day,person:'b'});
 const context=f.root.querySelector('.pw-context');
 expect(context.querySelector('h2').textContent).toBe('Отпуск');expect(context.textContent).toContain('Фонд уменьшен на 9:00 ч');
 expect(context.textContent).toContain('Без человека остаются№42');
 expect(f.root.querySelector('.pw-absence-actions [data-pw=absence-clear]')).not.toBeNull();
 key(block(f),{key:'Delete',code:'Delete'});
 await vi.waitFor(()=>expect(block(f)).toBeUndefined());
 expect(absenceCalls(f)[0].args.p_changes).toEqual([{action:'clear',engineer:'b',from:day,to:day}]);
 expect(f.tables.staff_day).toEqual([]);expect(f.root.querySelector('.pw-save-state').textContent).toContain('Отсутствие снято');
 key(f.root,{key:'z',code:'KeyZ',ctrlKey:true});
 await vi.waitFor(()=>expect(block(f)).toBeDefined());
 expect(absenceCalls(f)[1].args.p_changes).toEqual([{action:'restore',engineer:'b',from:day,row:{start_h:0,end_h:0,tol_h:0,absence:'vacation',absence_prev:{row:false,start_h:null,end_h:null,tol_h:null}},expected:null}]);
});

it('marks an absence from the day settings: reason, dates and what stays without the person',async()=>{
 const f=await mount();
 [...f.root.querySelectorAll('.pw-day-hours')].find(n=>n.dataset.person==='a').click();
 win.document.querySelector('[data-pw=absence-new]').click();
 const dialog=win.document.querySelector('.pw-absence-dialog'),form=dialog.querySelector('form');
 expect(dialog.querySelector('h2').textContent).toBe('Отметить отсутствие');
 expect(dialog.querySelector('.pw-head-sub').textContent).toBe('Анна · пн 26.10');
 expect(dialog.querySelector('.pw-event-warn').textContent).toContain('В эти дни в графике: №42 (пн 26.10). Без этого человека они попадут в «Требует решения».');
 expect(dialog.querySelector('.pw-absence-ok').textContent).toContain('Фонд за период: 9:00 → 0:00 ч.');
 form.querySelector('[name=reason][value=sick]').click();
 form.elements.namedItem('to').value='2026-10-27';form.elements.namedItem('to').dispatchEvent(new win.Event('input',{bubbles:true}));
 expect(dialog.querySelector('.pw-absence-part').hidden).toBe(true);expect(dialog.querySelector('.pw-head-sub').textContent).toBe('Анна · 26–27.10');
 form.requestSubmit();
 await vi.waitFor(()=>expect(absenceCalls(f)).toHaveLength(1));
 expect(absenceCalls(f)[0].args).toMatchObject({p_changes:[{action:'set',engineer:'a',from:day,to:'2026-10-27',absence:'sick'}],p_reason:'Отметка отсутствия'});
 await vi.waitFor(()=>expect(f.workspace.state.selection?.kind).toBe('absence'));
 expect(f.root.querySelector('.pw-save-state').textContent).toContain('Отсутствие отмечено');
});

it('opens the absence card from the event card and keeps the hour the drag started at',async()=>{
 const f=await mount();
 f.workspace.events.openCard({date:day,start:12,end:13,people:['a']});
 const card=win.document.querySelector('.pw-event-dialog');
 card.querySelector('[name=kind][value=absence]').click();
 const dialog=await vi.waitFor(()=>{const d=win.document.querySelector('.pw-absence-dialog');expect(d).not.toBeNull();return d;});
 const form=dialog.querySelector('form');
 expect(form.querySelector('[name=part]:checked').value).toBe('from');expect(form.elements.namedItem('from_h').value).toBe('12:00');
 expect(dialog.querySelector('.pw-head-sub').textContent).toBe('Анна · пн 26.10 с 12:00');
 expect(dialog.querySelector('.pw-absence-days').textContent).toContain('1 рабочий день · 4:00 ч');
 // До 12:00 работа №42 у Анны остаётся — предупреждения нет.
 expect(dialog.querySelector('.pw-event-warn')).toBeNull();
});

it('lets an engineer only request an absence for themselves',async()=>{
 const engineer={id:'a',role:'engineer',active:true};
 const f=await mount(engineer);
 // Инженер открывает свой день из панели загрузки: «Запросить изменение дня».
 f.root.querySelector('.pw-crew[data-person=a]').click();f.root.querySelector('.pw-context [data-pw=workday-edit]').click();
 expect(win.document.querySelector('[data-pw=absence-new]').getAttribute('aria-label')).toBe('Запросить отсутствие');
 win.document.querySelector('[data-pw=absence-new]').click();
 const dialog=win.document.querySelector('.pw-absence-dialog'),form=dialog.querySelector('form');
 expect(dialog.querySelector('h2').textContent).toBe('Запрос отсутствия');expect(form.elements.namedItem('person')).toBeNull();
 expect(dialog.textContent).toContain('Запрос уйдёт администратору');
 form.querySelector('[name=reason][value=dayoff]').click();form.requestSubmit();
 await vi.waitFor(()=>expect(absenceCalls(f)).toHaveLength(1));
 expect(absenceCalls(f)[0].args.p_changes).toEqual([{action:'request',engineer:'a',from:day,to:day,absence:'dayoff'}]);
 await vi.waitFor(()=>expect(block(f,'a')?.dataset.requested).toBe('true'));
 expect(block(f,'a').textContent).toBe('Запрос: отгул');
 block(f,'a').click();
 expect(f.root.querySelector('.pw-absence-actions [data-pw=absence-cancel]')).not.toBeNull();
 expect(f.root.querySelector('.pw-absence-actions [data-pw=absence-clear]')).toBeNull();
});
