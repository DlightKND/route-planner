import {it,expect,vi,afterEach} from 'vitest';
import {Window} from 'happy-dom';
import {createJournalTrips} from '../src/journal-trips.js';
const windows=[];afterEach(async()=>{for(const w of windows.splice(0))await w.happyDOM.close();});
function setup({reader=false,stale=false}={}){
 const win=new Window();windows.push(win);const root=win.document.body;
 const data={trip:{id:'trip',workbench_revision:7,started_at:'2026-10-21T08:00Z',finished_at:'2026-10-21T10:00Z'},job_ids:['j'],removed:[],history:[],stays:[{id:'s',trip_id:'trip',status:'detected',job_id:'j',minutes_raw:120,crew_ids:['e'],crew_source:'snapshot',stay_from:'2026-10-21T08:00Z',stay_to:'2026-10-21T10:00Z'}]};
 const tables={trips:[data.trip],trip_stays:data.stays,trip_jobs:[{job_id:'j'}],trip_tracks:[],trip_service_orders:[],trip_stay_task_allocations:[]};
 const db={rpc:vi.fn(async()=>reader?{error:Error('Только ответственному')}:{data:structuredClone(data)}),from:table=>{const q={select:()=>q,eq:()=>q,in:()=>q,is:()=>q,order:()=>q,maybeSingle:async()=>({data:tables[table]?.[0]||null}),then:(resolve,reject)=>Promise.resolve({data:tables[table]||[]}).then(resolve,reject)};return q;}};
 const revisions=[];const save=vi.fn(async(trip,stay)=>{revisions.push(trip.workbench_revision);return await (async()=>{if(stale)throw Error('Выезд изменён. Обновите поездку.');Object.assign(data.stays[0],stay,{status:stay.status});data.trip.workbench_revision++;data.stays[0].mgr_by='manager';data.stays[0].mgr_at='2026-10-23T10:00Z';return data.trip.workbench_revision;})();});
 const ctx={db:()=>db,userId:()=>reader?'reader':'manager',role:()=>reader?'engineer':'admin',vehicles:()=>[],people:()=>[{id:'e',role:'engineer',full_name:'Анна'}],jobs:async()=>[{id:'j',clients:{name:'Объект'}}],canEdit:()=>!reader,leaflet:()=>null,makeTrackBase:()=>null,renderAllocations:()=>{},save,openTrip:vi.fn(),onNavigate:vi.fn()};
 return {win,root,ctx,save,db,data,revisions,controller:createJournalTrips(ctx)};
}
// The review page also reads fin_gps_review_view; these tests count journal reads only.
// Сверка менеджера сама читает сверку, план выезда и черновик приёмки — это не чтения журнала.
const journalReads=rpc=>rpc.mock.calls.map(c=>c[0]).filter(name=>!['fin_gps_review_view','fin_trip_view','fin_trip_accept_preview'].includes(name));
it('saves only the selected stop with the revision read by the canonical controller',async()=>{const s=setup();await s.controller.mount(s.root,{id:'trip'},{stopId:'s'});s.root.querySelector('[data-presence-kind=visit]').click();const field=s.root.querySelector('[data-presence=minutes_mgr]');field.value='90';field.dispatchEvent(new s.win.Event('input',{bubbles:true}));await s.root.querySelector('[data-presence-save]').onclick();expect(s.save).toHaveBeenCalledTimes(1);expect(s.revisions[0]).toBe(7);expect(s.save.mock.calls[0][1]).toMatchObject({id:'s',minutes_mgr:90,status:'approved',stop_kind:'visit'});expect(s.root.querySelector('.journal-saved-decision').hidden).toBe(false);expect(s.root.querySelector('.journal-trip-message').textContent).toContain('Решение сохранено');});
it('retains a stale-revision draft and keeps the error separate from successful decisions',async()=>{const s=setup({stale:true});await s.controller.mount(s.root,{id:'trip'},{stopId:'s'});s.root.querySelector('[data-presence-kind=visit]').click();s.root.querySelector('[data-presence=minutes_mgr]').value='80';await s.root.querySelector('[data-presence-save]').onclick();expect(s.root.querySelector('[data-presence=minutes_mgr]').value).toBe('80');expect(s.root.querySelector('[data-presence-save]').disabled).toBe(false);expect(s.root.querySelector('.journal-trip-message').classList.contains('is-error')).toBe(true);});
it('uses only authorized RLS table reads when the workbench RPC is unavailable to a reader',async()=>{const s=setup({reader:true});await s.controller.mount(s.root,{id:'trip'},{stopId:'s'});expect(s.root.querySelector('.journal-saved-decision').textContent).toContain('Анна');expect(s.root.querySelectorAll('[data-presence-save],[data-presence],[data-review-edit]')).toHaveLength(0);expect(s.save).not.toHaveBeenCalled();expect(s.db.rpc).toHaveBeenCalledTimes(1);expect(await s.controller.list()).toEqual([]);});
it('keeps selected stop and pane in canonical navigation without remounting the draft',async()=>{const s=setup();await s.controller.mount(s.root,{id:'trip'},{});s.root.querySelector('[data-review-stop=s]').click();expect(s.ctx.onNavigate).toHaveBeenLastCalledWith({tripId:'trip',pane:'stops',stopId:'s'});s.root.querySelector('[data-presence=minutes_mgr]').value='45';s.controller.navigate({pane:'route'});s.controller.navigate({stopId:'s'});expect(s.root.querySelector('[data-presence=minutes_mgr]').value).toBe('45');expect(journalReads(s.db.rpc)).toHaveLength(1);});
it('bounds monthly metadata requests to URL-safe batches before list pagination',async()=>{const batches=[],trips=Array.from({length:250},(_,i)=>({id:'t'+i,started_at:'2026-10-21T08:00Z',finished_at:'2026-10-21T09:00Z'}));const db={from:table=>{const q={select:()=>q,is:()=>q,not:()=>q,lt:()=>q,or:()=>q,order:()=>q,range:async()=>({data:trips}),in:(_key,ids)=>{batches.push({table,size:ids.length});return Promise.resolve({data:[]});}};return q;}};const journal=createJournalTrips({db:()=>db,role:()=> 'admin',period:()=>({from:'2026-10-01',to:'2026-10-31'})});expect(await journal.list()).toHaveLength(250);expect(batches.map(b=>b.size)).toEqual([100,100,100,100,50,50]);});
it('shows the saved result from the top without a second workbench, track read or replacing map and scroll nodes',async()=>{const s=setup();let trackReads=0;const from=s.db.from;s.db.from=table=>{if(table==='trip_tracks')trackReads++;return from(table);};await s.controller.mount(s.root,{id:'trip'},{stopId:'s'});const nodes=['.journal-overview-map','.presence-review-map','.presence-review-scroll'].map(selector=>s.root.querySelector(selector));nodes[2].scrollTop=137;s.root.querySelector('[data-presence-kind=visit]').click();await s.root.querySelector('[data-presence-save]').onclick();expect(s.save).toHaveBeenCalledTimes(1);expect(s.db.rpc).toHaveBeenCalledTimes(1);expect(trackReads).toBe(1);nodes.forEach((node,i)=>expect(s.root.querySelector(['.journal-overview-map','.presence-review-map','.presence-review-scroll'][i])).toBe(node));expect(nodes[2].scrollTop).toBe(0);expect(s.root.dataset.journalTrip).toBe('trip');expect(s.root.querySelector('.presence-selected-heading').textContent).toContain('подтверждено');
 s.root.querySelector('[data-review-edit]').click();s.root.querySelector('[data-presence-kind=later]').click();await s.root.querySelector('[data-presence-save]').onclick();expect(s.revisions[1]).toBe(8);expect(s.save.mock.calls[1][1].status).toBe('rejected');expect(trackReads).toBe(1);});
 it('retries only the canonical decision read after a successful write and retains the complete workspace',async()=>{const s=setup();let fail=false;const from=s.db.from;s.db.from=table=>{const q=from(table);if(table==='trip_stays')q.maybeSingle=async()=>fail?{error:Error('Нет связи')}:{data:structuredClone(s.data.stays[0])};return q;};await s.controller.mount(s.root,{id:'trip'},{stopId:'s'});s.root.querySelector('[data-presence-kind=visit]').click();fail=true;await s.root.querySelector('[data-presence-save]').onclick();expect(s.save).toHaveBeenCalledTimes(1);expect(s.root.querySelector('.journal-trip-message').textContent).toContain('Решение сохранено');expect(s.root.querySelector('[data-journal-save-error]').textContent).toContain('Не удалось обновить решение');expect(s.root.querySelector('.presence-review-workspace')).not.toBeNull();fail=false;await s.root.querySelector('[data-journal-save-refresh]').onclick();expect(s.save).toHaveBeenCalledTimes(1);expect(s.db.rpc).toHaveBeenCalledTimes(1);expect(s.root.querySelector('[data-journal-save-error]')).toBeNull();});
it('loads deferred history only on demand, once, without replacing the stop draft',async()=>{const s=setup();s.data.history_deferred=true;const original=s.db.rpc;s.db.rpc=vi.fn(async(name,args)=>{const result=await original(name,args);if(name==='trip_workbench_read')result.data.history=[{revision:1,recorded_at:'2026-10-21T08:00Z',reason:'Проверка истории',snapshot:{stays:[]}}];return result;});await s.controller.mount(s.root,{id:'trip'},{});expect(journalReads(s.db.rpc)).toEqual(['trip_journal_read']);const input=s.root.querySelector('[data-presence=minutes_mgr]');input.value='55';s.controller.navigate({pane:'documents'});await vi.waitFor(()=>expect(s.root.querySelector('.journal-history').textContent).toContain('Проверка истории'));s.controller.navigate({stopId:'s'});expect(s.root.querySelector('[data-presence=minutes_mgr]')).toBe(input);expect(input.value).toBe('55');s.controller.navigate({pane:'documents'});expect(journalReads(s.db.rpc)).toHaveLength(2);});
it('falls back to the previous RPC only when the lightweight endpoint is not yet deployed',async()=>{const s=setup(),original=s.db.rpc;s.db.rpc=vi.fn((name,args)=>name==='trip_journal_read'?Promise.resolve({error:{code:'PGRST202'}}):original(name,args));await s.controller.mount(s.root,{id:'trip'},{});expect(journalReads(s.db.rpc)).toEqual(['trip_journal_read','trip_workbench_read']);expect(s.root.querySelector('.presence-review-workspace')).not.toBeNull();});
it('loads the shared GPS preview before rendering an absent saved route without any writes',async()=>{const s=setup();s.ctx.readTrack=vi.fn(async()=>({preview:true,trackKm:12,roadKm:0,segments:[]}));await s.controller.mount(s.root,{id:'trip'},{pane:'route'});expect(s.ctx.readTrack).toHaveBeenCalledWith(expect.objectContaining({id:'trip'}),null);expect(s.root.querySelector('.journal-route-quality').textContent).toContain('Показан GPS');expect(s.root.querySelector('.journal-mileage').textContent).toContain('12');expect(s.save).not.toHaveBeenCalled();});

it('confirms visits as a batch without replacing the journal or repeating the write',async()=>{
 const s=setup();
 s.save.mockImplementationOnce(async(trip,stays)=>{
  expect(trip.workbench_revision).toBe(7);
  expect(stays.map(row=>row.id)).toEqual(['s']);
  Object.assign(s.data.stays[0],stays[0],{status:'approved'});
  return ++s.data.trip.workbench_revision;
 });
 await s.controller.mount(s.root,{id:'trip'},{pane:'stops'});
 const head=s.root.querySelector('.journal-trip-head');
 s.root.querySelector('[data-batch-stay]').click();
 await s.root.querySelector('.presence-batch button').onclick();
 expect(s.root.querySelector('.journal-trip-message').textContent).toContain('Подтверждено посещений: 1');
 expect(s.save).toHaveBeenCalledOnce();
 expect(head.isConnected).toBe(true);
 expect(s.root.querySelector('[data-batch-stay]')).toBeNull();
 expect(s.root.querySelector('.presence-batch button').disabled).toBe(true);
 s.controller.destroy();
});

it('does not replace a stop draft when a background build finishes',async()=>{
 const s=setup();s.data.trip.status='finished';
 const original=s.db.rpc;
 let resolveBuild;
 s.db.rpc=vi.fn((name,args)=>name==='trip_gps_build_status'
  ?new Promise(resolve=>{resolveBuild=resolve;}):original(name,args));
 await s.controller.mount(s.root,{id:'trip'},{stopId:'s'});
 s.root.querySelector('[data-presence-kind=visit]').click();
 const field=s.root.querySelector('[data-presence=minutes_mgr]');
 field.value='95';field.dispatchEvent(new s.win.Event('input',{bubbles:true}));
 resolveBuild({data:'saved'});await Promise.resolve();
 expect(s.root.querySelector('.workflow-stage').textContent).toContain('черновик');
 expect(field.isConnected).toBe(true);expect(field.value).toBe('95');
 expect(s.save).not.toHaveBeenCalled();s.controller.destroy();
});
