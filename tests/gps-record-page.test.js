import {it,expect,vi,afterEach} from 'vitest';
import {Window} from 'happy-dom';
import {createJournalTrips} from '../src/journal-trips.js';
import {mountGpsSource} from '../src/gps-record/source.js';

// Страница GPS-записи выезда: одна страница вместо «Сверки», «Разбора трека» и
// окна приёмки. Тесты проверяют данные и действия, не раскладку.

const windows=[];
afterEach(async()=>{for(const w of windows.splice(0))await w.happyDOM.close();});
const tick=()=>new Promise(r=>setTimeout(r,0));
const settle=async(n=6)=>{for(let i=0;i<n;i++)await tick();};

function review({settled=false,canAccept=false,open=true,money=true}={}){
 return {trip:{id:'trip',status:settled?'done':'finished',workbench_revision:7,fact_km:42,started_at:'2026-10-21T08:00Z',finished_at:'2026-10-21T12:00Z'},
  settled,editable:!settled,can_accept:canAccept,review_version:'v1',
  counts:{total:1,decided:open?0:1,open:open?1:0},
  tasks:[{task_id:'task',job_id:'j',number:101,title:'Диагностика',hours:open?0:2}],
  stays:[{id:'s',stay_from:'2026-10-21T08:30Z',stay_to:'2026-10-21T10:30Z',lat:50,lng:30,status:open?'detected':'approved',job_id:'j',crew_ids:['e'],
   automatic:false,manual:false,gps_minutes:120,minutes:120,recovery_parts:[],decision:open?null:'task',open,
   split:{state:open?'undecided':'decided',rows:open?[]:[{task_id:'task',hours:2,state:'ok'}]}}],
  editor:{legs:[],history:[],issues:[],ready:true},money:money?{}:null};
}
function setup({role='admin',reviewData=review(),forbidden=false,preview=null,acceptError=null}={}){
 const win=new Window({url:'http://localhost/'});windows.push(win);
 const root=win.document.createElement('div');root.className='gps-journal-detail';win.document.body.append(root);
 const trip={id:'trip',number:12,status:'finished',workbench_revision:7,started_at:'2026-10-21T08:00Z',finished_at:'2026-10-21T12:00Z',lead_engineer:'e',engineer_ids:['e'],vehicle_id:'v'};
 const stays=[{id:'s',trip_id:'trip',status:reviewData.stays[0].status,job_id:'j',minutes_raw:120,crew_ids:['e'],stay_from:'2026-10-21T08:30Z',stay_to:'2026-10-21T10:30Z',lat:50,lng:30}];
 const tables={trips:[trip],trip_stays:stays,trip_jobs:[{job_id:'j'}],trip_tracks:[],trip_service_orders:[{order_id:'task',service_orders:{id:'task',number:101,title:'Диагностика',job_id:'j'}}],
  gps_manual_visit_drafts:[],trip_gps_no_work:[],unassigned_tracks:[],gps_record_stop_drafts:[]};
 const calls=[];
 const rpc=vi.fn(async(name,args)=>{
  calls.push([name,args]);
  if(name==='trip_journal_read')return {data:{trip:structuredClone(trip),stays:structuredClone(stays),job_ids:['j'],removed:[],history:[]}};
  if(name==='fin_gps_review_view')return forbidden?{error:{code:'42501',message:'Сверку видит менеджер выезда.'}}:{data:structuredClone(reviewData)};
  if(name==='fin_trip_view')return {data:{circles:[{task_id:'task',work_hours:3}],depot:null}};
  if(name==='fin_trip_accept_preview')return {data:preview||{trip_id:'trip',fact_km:42,fact_nights:0,fact_days:1,default_nights:0,people_count:1,review_version:'v1',
   period:{started_at:trip.started_at,returned_at:trip.finished_at,source:'gps'},fact_cost:{km:420,per_diem:0,lodging:0,total:420},plan_income:1000,tasks:[{task_id:'task',hours:2}],mileage_state:'ok'}};
  if(name==='fin_stay_decide'){Object.assign(stays[0],{status:'approved'});return {data:{stay_id:'s',trip_revision:8}};}
  if(name==='fin_trip_accept')return acceptError?{error:acceptError}:{data:{ok:true}};
  if(name==='trip_gps_build_status')return {data:null};
  return {data:null};
 });
 const db={rpc,from:table=>{
  const q={select:()=>q,eq:()=>q,in:()=>q,is:()=>q,order:()=>q,not:()=>q,
   maybeSingle:async()=>({data:structuredClone(tables[table]?.[0]||null)}),
   then:(resolve,reject)=>Promise.resolve({data:structuredClone(tables[table]||[])}).then(resolve,reject)};
  return q;
 }};
 const ctx={db:()=>db,userId:()=>'u',role:()=>role,vehicles:()=>[{id:'v',name:'Фургон',plate:'AA1'}],people:()=>[{id:'e',role:'engineer',full_name:'Анна'}],
  jobs:async()=>[{id:'j',number:5,clients:{name:'Объект'}}],canEdit:()=>role!=='engineer'||true,leaflet:()=>null,makeTrackBase:()=>null,currency:()=>'грн',
  openTrip:vi.fn(),onNavigate:vi.fn(),confirm:vi.fn(async()=>true),prompt:vi.fn(),reopenTrip:vi.fn(async()=>true),afterTripAccepted:vi.fn(async()=>{}),settleMileage:vi.fn(async()=>true)};
 return {win,root,ctx,db,rpc,calls,tables,controller:createJournalTrips(ctx)};
}

it('mounts one page: decision, calculation, days, map and an empty panel, without the old panes',async()=>{
 const s=setup();
 await s.controller.mount(s.root,{id:'trip'},{});await settle();
 expect(s.root.classList.contains('gr')).toBe(true);
 expect(s.root.querySelector('.grt h1').textContent).toContain('№12');
 expect(s.root.querySelector('[data-gr-banner] h2').textContent).toMatch(/стоянк/i);
 expect(s.root.querySelector('[data-gr-calc]').hidden).toBe(false);
 expect(s.root.querySelector('[data-gr-calc] .gr-table tbody').textContent).toContain('№101');
 expect(s.root.querySelector('[data-gr-panel] .gr-panel-empty')).not.toBeNull();
 // Нет вкладок «Сверка / Разбор трека» и прежних разметок.
 expect(s.root.querySelector('.journal-trip-tabs,.settlement-view,.presence-review-workspace,[data-settlement-banner]')).toBeNull();
});

it('opens a stay in the panel and saves the decision with the review version, then shows the next state',async()=>{
 const s=setup();
 await s.controller.mount(s.root,{id:'trip'},{stopId:'s'});await settle();
 const form=s.root.querySelector('[data-gr-form="s"]');
 expect(form).not.toBeNull();
 const radio=form.querySelector('[data-gr-target][value="task"]');
 radio.checked=true;radio.dispatchEvent(new s.win.Event('change',{bubbles:true}));
 s.root.querySelector('[data-gr-save]').click();await settle(10);
 const decide=s.calls.find(c=>c[0]==='fin_stay_decide');
 expect(decide[1]).toMatchObject({p_review_version:'v1',p_stay_id:'s'});
 expect(s.calls.filter(c=>c[0]==='fin_gps_review_view').length).toBeGreaterThanOrEqual(2);
});

it('keeps the decision draft and blocks saving when the server reports a revision conflict',async()=>{
 const s=setup();
 await s.controller.mount(s.root,{id:'trip'},{stopId:'s'});await settle();
 s.rpc.mockImplementationOnce(async()=>({error:{code:'PT409',message:'conflict'}}));
 const radio=s.root.querySelector('[data-gr-target][value="__ignore"]');
 radio.checked=true;radio.dispatchEvent(new s.win.Event('change',{bubbles:true}));
 s.root.querySelector('[data-gr-save]').click();await settle(10);
 expect(s.root.querySelector('[data-gr-banner] h2').textContent).toBe('Обновите сверку');
 expect(s.root.querySelector('[data-gr-primary="refresh-review"]')).not.toBeNull();
 expect(s.controller.isDirty()).toBe(true);
});

it('accepts at once with a toast when the manager did not change the system calculation',async()=>{
 const t=setup({reviewData:{...review({open:false,canAccept:true}),stays:review({open:false,canAccept:true}).stays.map(r=>({...r,automatic:true}))}});
 await t.controller.mount(t.root,{id:'trip'},{});await settle(10);
 const accept=t.root.querySelector('[data-gr-cta] [data-gr-primary="fin-accept"]');
 expect(accept).not.toBeNull();
 accept.click();await settle(12);
 const call=t.calls.find(c=>c[0]==='fin_trip_accept');
 expect(call[1]).toMatchObject({p_trip_id:'trip',p_review_version:'v1',p_zero_tasks_confirmed:[]});
 expect(t.win.document.querySelector('dialog.gra')).toBeNull();
 expect(t.ctx.afterTripAccepted).toHaveBeenCalledWith('trip');
 expect(t.root.querySelector('[data-gr-toast]').hidden).toBe(false);
 expect(t.root.querySelector('[data-gr-toast]').textContent).toContain('Вернуть на проверку');
});

it('asks for confirmation only when the manager changed the calculation',async()=>{
 const s=setup({reviewData:review({open:false,canAccept:true})});
 await s.controller.mount(s.root,{id:'trip'},{});await settle(10);
 s.root.querySelector('[data-gr-cta] [data-gr-primary="fin-accept"]').click();await settle(8);
 const dialog=s.win.document.querySelector('dialog.gra');
 expect(dialog).not.toBeNull();
 expect(dialog.textContent).toContain('Ваши решения меняют расчёт системы');
 expect(s.calls.some(c=>c[0]==='fin_trip_accept')).toBe(false);
 dialog.querySelector('[data-gra="accept"]').click();await settle(12);
 expect(s.calls.some(c=>c[0]==='fin_trip_accept')).toBe(true);
});

it('lets a trip manager decide stays but not accept, and hides money',async()=>{
 const s=setup({role:'logist',reviewData:review({money:false})});
 await s.controller.mount(s.root,{id:'trip'},{stopId:'s'});await settle(10);
 expect(s.root.querySelector('[data-gr-form="s"]')).not.toBeNull();
 expect(s.root.querySelector('[data-gr-primary="fin-accept"]')).toBeNull();
 expect(s.root.querySelector('[data-gr-facts]').textContent).not.toContain('Расход');
 expect(s.calls.some(c=>c[0]==='fin_trip_accept_preview')).toBe(false);
});

it('shows a read-only page from the trip data when the review is not visible to the reader',async()=>{
 const s=setup({role:'engineer',forbidden:true});
 await s.controller.mount(s.root,{id:'trip'},{stopId:'s'});await settle(10);
 expect(s.root.querySelector('[data-gr-banner] h2').textContent).toBe('Только просмотр');
 expect(s.root.querySelector('[data-gr-form]')).toBeNull();
 expect(s.root.querySelector('[data-gr-calc]').hidden).toBe(true);
 expect(s.calls.some(c=>c[0]==='fin_stay_decide')).toBe(false);
});

it('switches between the graph and the list without remounting the panel draft',async()=>{
 const s=setup();
 await s.controller.mount(s.root,{id:'trip'},{stopId:'s'});await settle();
 const radio=s.root.querySelector('[data-gr-target][value="__ignore"]');
 radio.checked=true;radio.dispatchEvent(new s.win.Event('change',{bubbles:true}));
 s.root.querySelector('[data-gr-view="graph"]').click();
 expect(s.root.querySelector('.gr-day')).not.toBeNull();
 expect(s.root.querySelector('[data-gr-target][value="__ignore"]').checked).toBe(true);
 s.root.querySelector('[data-gr-view="list"]').click();
 expect(s.root.querySelector('.gr-list.is-all')).not.toBeNull();
 expect(s.root.querySelector('[data-gr-target][value="__ignore"]').checked).toBe(true);
 expect(s.calls.filter(c=>c[0]==='trip_journal_read')).toHaveLength(1);
});

it('renders a GPS record without a trip on the same page system',async()=>{
 const win=new Window({url:'http://localhost/'});windows.push(win);
 const root=win.document.createElement('div');win.document.body.append(root);
 const db={from:()=>{const q={select:()=>q,eq:()=>q,is:()=>q,order:()=>q,maybeSingle:async()=>({data:null}),then:(res,rej)=>Promise.resolve({data:[]}).then(res,rej)};return q;}};
 const resolve=vi.fn();
 const view=mountGpsSource(root,{ctx:{db:()=>db,userId:()=>'u',people:()=>[],currency:()=>'грн',leaflet:()=>null,makeTrackBase:()=>null,notify:vi.fn(),confirm:vi.fn(),prompt:vi.fn()},
  record:{id:'r',state:'review',started_at:'2026-10-04T07:00Z',ended_at:'2026-10-04T09:00Z',last_ts:'2026-10-04T09:00Z'},
  quote:{km:120,points:3,gaps:1,rejected:0,rate:12.5,cost:1500,revision:1},
  points:[0,5,10,15,20].map(m=>({ts:new Date(Date.parse('2026-10-04T07:00Z')+m*60000).toISOString(),lat:50,lng:30,status:'idle'})).concat([{ts:'2026-10-04T07:25:00.000Z',lat:50.01,lng:30.01,status:'moving'}]),
  number:'60000000',vehicle:'Фургон',person:()=>'Анна',manager:true,canResolve:true,back:vi.fn(),resolve,cancel:vi.fn(),rpc:vi.fn(async()=>2),perform:(b,f)=>f()});
 await view.ready;
 expect(root.querySelector('.grt h1').textContent).toContain('№60000000');
 expect(root.querySelectorAll('[data-gs-stop]')).toHaveLength(1);
 root.querySelector('[data-gs-action="link"]').click();
 expect(resolve).toHaveBeenCalledWith('link');
 root.querySelector('[data-gs-choice="include"]').click();
 expect(view.isDirty()).toBe(true);
 expect(root.querySelector('.journal-orphan-split,.settlement-view,.journal-trip-route')).toBeNull();
 view.destroy();
});
