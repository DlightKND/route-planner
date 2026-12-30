import {describe,it,expect,vi,afterEach} from 'vitest';
import {Window} from 'happy-dom';
import {buildSettlementModel,mountJournalSettlement} from '../src/journal-settlement.js';
import {createJournalTrips} from '../src/journal-trips.js';

const windows=[];
afterEach(async()=>{for(const w of windows.splice(0))await w.happyDOM.close();});

const baseTrip={
  id:'trip-1',status:'finished',workbench_revision:3,fact_km:50,
  started_at:'2026-10-21T07:00:00Z',finished_at:'2026-10-21T13:00:00Z',
  engineer_ids:['e1','e2'],job_ids:['j1','j2']
};
const baseJobs=[
  {id:'j1',number:101,clients:{name:'Агрохолдинг'},equipment:{model:'КМУ-12'}},
  {id:'j2',number:102,clients:{name:'Лесхоз'},equipment:{model:'ГМ-8'}}
];
const baseOrders=[
  {id:'o1',number:501,title:'ТО гидросистемы',job_id:'j1',status:'in_progress'}
];
const baseStays=[
  {id:'s1',trip_id:'trip-1',status:'approved',job_id:'j1',minutes_mgr:60,crew_ids:['e1','e2'],crew_source:'manager',stay_from:'2026-10-21T08:00:00Z',stay_to:'2026-10-21T09:00:00Z'},
  {id:'s2',trip_id:'trip-1',status:'detected',job_id:'j2',minutes_raw:90,crew_ids:['e1','e2'],crew_source:'snapshot',stay_from:'2026-10-21T10:00:00Z',stay_to:'2026-10-21T11:30:00Z'}
];

describe('journal-settlement',()=>{
  it('calculates unified mileage, labor person-hours, and per-job presence breakdown',()=>{
    const model=buildSettlementModel({
      trip:baseTrip,track:{trackKm:50,roadKm:0,segments:[]},
      stays:baseStays,jobs:baseJobs,orders:baseOrders
    });
    expect(model.unresolved).toHaveLength(1);
    expect(model.approved).toHaveLength(1);
    expect(model.totalKm).toBe(50);
    expect(model.totalPersonHours).toBe(2); // 60 min * 2 crew
    expect(model.allocationRows.find(r=>r.id==='j1')).toMatchObject({personHours:2});
    expect(model.allocationRows.find(r=>r.id==='j2')).toMatchObject({personHours:0});
  });

  it('uses 2 stop outcomes (no В пути button), updates live CTA, and accepts trip atomically',async()=>{
    const win=new Window();windows.push(win);
    const root=win.document.createElement('div');win.document.body.append(root);
    const onAcceptAll=vi.fn(async()=>{});
    const onOpenDissection=vi.fn();
    const onOpenOrder=vi.fn();
    const view=mountJournalSettlement(root,{
      trip:baseTrip,track:{trackKm:50,roadKm:0,segments:[]},
      stays:baseStays,jobs:baseJobs,orders:baseOrders,
      editable:true,currency:'грн',leaflet:()=>null,makeTrackBase:()=>null,
      onAcceptAll,onOpenDissection,onOpenOrder
    });

    // Never renders «В пути» classification button per user decision
    expect(root.textContent).not.toContain('В пути');
    expect(root.querySelector('[data-settlement-primary="next-issue"]').textContent).toContain('Решить 1 вопрос');

    // Approve unresolved stop s2 inline -> CTA flips to «Принять выезд» & breakdown updates live
    const scroll=root.querySelector('[data-settlement-scroll]');
    scroll.scrollTop=120;
    root.querySelector('[data-settlement-approve="s2"]').onclick();
    expect(scroll.scrollTop).toBe(120);
    expect(view.isDirty()).toBe(true);
    expect(root.querySelector('[data-settlement-primary="accept"]').textContent).toContain('Принять выезд');
    expect(root.querySelector('[data-settlement-allocation]').textContent).toContain('3 чел·ч');

    // Click «Принять выезд» -> saves inline resolved stay + requests trip confirmation
    await root.querySelector('[data-settlement-primary="accept"]').onclick();
    expect(onAcceptAll).toHaveBeenCalledTimes(1);
    const call=onAcceptAll.mock.calls[0][0];
    expect(call.confirmTrip).toBe(true);
    expect(call.staysToSave).toHaveLength(1);
    expect(call.staysToSave[0]).toMatchObject({id:'s2',status:'approved',job_id:'j2',minutes_mgr:90});

    // Deep-link to Разбор трека (stop) and linked order work cleanly
    root.querySelector('[data-settlement-pick-stop="s2"]').onclick();
    root.querySelector('[data-settlement-dissect-stop="s2"]').click();
    expect(onOpenDissection).toHaveBeenCalledWith(expect.objectContaining({pane:'stops',stopId:'s2'}));
    root.querySelector('[data-settlement-open-order="o1"]').onclick();
    expect(onOpenOrder).toHaveBeenCalledWith('o1');

    view.destroy();
  });

  it('mounts Сверка by default in journal-trips, shows contextual return bar in Разбор трека, and keeps shared activity visible',async()=>{
    const win=new Window();windows.push(win);
    const root=win.document.body;
    const data={trip:{...baseTrip},job_ids:['j1','j2'],removed:[],history:[],stays:structuredClone(baseStays)};
    const tables={trips:[data.trip],trip_stays:data.stays,trip_jobs:[{job_id:'j1'},{job_id:'j2'}],trip_tracks:[],trip_service_orders:[{order_id:'o1',service_orders:baseOrders[0]}]};
    const db={rpc:vi.fn(async()=>({data:structuredClone(data)})),from:table=>{const q={select:()=>q,eq:()=>q,in:()=>q,is:()=>q,order:()=>q,maybeSingle:async()=>({data:tables[table]?.[0]||null}),then:(resolve,reject)=>Promise.resolve({data:tables[table]||[]}).then(resolve,reject)};return q;}};
    const controller=createJournalTrips({
      db:()=>db,userId:()=>'mgr1',role:()=>'logist',vehicles:()=>[],people:()=>[{id:'e1',role:'engineer',full_name:'Иван'},{id:'e2',role:'engineer',full_name:'Пётр'}],
      jobs:async()=>baseJobs,canEdit:()=>true,leaflet:()=>null,makeTrackBase:()=>null,renderAllocations:()=>{},
      save:vi.fn(async()=>4),confirmTrip:vi.fn(),openTrip:vi.fn(),openOrder:vi.fn(),onNavigate:vi.fn()
    });

    await controller.mount(root,{id:'trip-1'},{});
    expect(root.querySelectorAll('[data-journal-pane]').length).toBe(0);
    // Макет v17: разбор трека — в «Действиях с треком» под лентой и в меню стоянки, не в меню записи.
    expect(root.querySelector('[data-journal-dissect]')).toBeNull();
    expect(root.querySelector('[data-settlement-track-tools] [data-settlement-dissect="stops"]').textContent).toContain('Стоянки и ручные посещения');
    expect(root.querySelector('.journal-gps-data summary').textContent).toContain('Данные GPS');
    expect(root.dataset.journalSection).toBe('settlement');
    expect(root.querySelector('.journal-trip-settlement').hidden).toBe(false);
    expect(root.querySelector('.journal-gps-activity').hidden).toBe(false);

    // Jump from Сверка to Разбор трека -> contextual return bar appears & activity stays visible
    root.querySelector('[data-settlement-dissect-stop="s2"]').onclick();
    expect(root.dataset.journalSection).toBe('stops');
    expect(root.querySelector('[data-journal-return-bar]').hidden).toBe(false);
    expect(root.querySelector('.journal-gps-activity').hidden).toBe(false);

    // Return to Сверка -> return bar hides cleanly
    root.querySelector('[data-journal-return-btn]').onclick();
    expect(root.dataset.journalSection).toBe('settlement');
    expect(root.querySelector('[data-journal-return-bar]').hidden).toBe(true);

    controller.destroy();
  });

  it('shows no finance placeholder and hides legacy road money',()=>{
    const win=new Window();windows.push(win);
    const root=win.document.createElement('div');win.document.body.append(root);
    const view=mountJournalSettlement(root,{
      trip:baseTrip,track:{trackKm:50,roadKm:0,segments:[]},
      stays:baseStays,jobs:baseJobs,orders:baseOrders,
      editable:true,canSeeFinance:true,currency:'грн',leaflet:()=>null,makeTrackBase:()=>null
    });
    expect(root.querySelector('[data-settlement-allocation] [data-fin-surface]')).toBeNull();
    expect(root.textContent).not.toContain('Приход за дорогу');
    expect(root.textContent).not.toContain('Оценка себест.');
    expect(root.textContent).not.toContain('грн');
    view.destroy();
  });

  it('builds recovery_acceptance for recovered stays, passes validatePresence, preserves drafts on cancel, and validates non-empty crew',async()=>{
    const {validatePresence}=await import('../src/core/trip-review.js');
    const win=new Window();windows.push(win);
    const root=win.document.createElement('div');win.document.body.append(root);
    const recoveredStay={
      id:'s-rec',trip_id:'trip-1',status:'detected',job_id:'j1',minutes_raw:30,
      crew_ids:['e1'],crew_source:'snapshot',
      stay_from:'2026-10-21T08:00:00Z',stay_to:'2026-10-21T08:30:00Z',
      presence_evidence:{
        version:1,
        gps_intervals:[{from:'2026-10-21T08:00:00Z',to:'2026-10-21T08:30:00Z'}],
        recovery_parts:[{key:'rp1',side:'before',minutes:20,from:'2026-10-21T07:40:00Z',to:'2026-10-21T08:00:00Z'}]
      }
    };
    const onAcceptAll=vi.fn(async()=>({confirmed:false,cancelled:true}));
    const view=mountJournalSettlement(root,{
      trip:baseTrip,track:{trackKm:50,roadKm:0,segments:[]},
      stays:[recoveredStay],jobs:baseJobs,orders:baseOrders,
      people:[{id:'e1',full_name:'Иван',role:'engineer'},{id:'e2',full_name:'Пётр',role:'engineer'}],
      editable:true,currency:'грн',leaflet:()=>null,makeTrackBase:()=>null,onAcceptAll
    });

    // Unchecking the only crew member disables inline confirm and flags zero crew
    const cb=root.querySelector('[data-settlement-crew="s-rec"][value="e1"]');
    expect(cb).toBeTruthy();
    cb.checked=false;
    cb.onchange();
    expect(root.querySelector('[data-settlement-approve="s-rec"]').disabled).toBe(true);
    const cb2=root.querySelector('[data-settlement-crew="s-rec"][value="e1"]');
    cb2.checked=true;
    cb2.onchange();
    expect(root.querySelector('[data-settlement-approve="s-rec"]').disabled).toBe(false);

    // Approve recovered stay -> includes recovery_acceptance & valid minutes_mgr passing validatePresence
    root.querySelector('[data-settlement-approve="s-rec"]').onclick();
    await root.querySelector('[data-settlement-primary="accept"]').onclick();
    expect(onAcceptAll).toHaveBeenCalledTimes(1);
    const saved=onAcceptAll.mock.calls[0][0].staysToSave[0];
    expect(saved.recovery_acceptance).toEqual({rp1:20});
    expect(saved.minutes_mgr).toBe(50);
    expect(()=>validatePresence([saved])).not.toThrow();
    // Cancel outcome preserves dirty state so manager does not lose edits
    expect(view.isDirty()).toBe(true);

    view.destroy();
  });
});

describe('GPS financial review recovery',()=>{
  function fixture(track=null){
    const win=new Window();windows.push(win);
    let root;
    const stay={...baseStays[1],job_id:'j2',minutes:90,open:true,recovery_parts:[],split:{state:'undecided',rows:[]}};
    const data={trip:{...baseTrip},review_version:'a',editable:true,settled:false,can_accept:true,
      tasks:[{task_id:'o1',job_id:'j1',number:501},{task_id:'o2',job_id:'j2',number:502}],
      stays:[stay],counts:{open:1,total:1,decided:0}};
    const writes=[];
    const error={status:504,error:{message:'upstream request timeout'}};
    const db={rpc:vi.fn(async(name,args)=>{
      if(name==='fin_gps_review_view')return {data:structuredClone(data)};
      if(name==='fin_stay_decide'){writes.push(args);return error;}
      throw Error(name);
    })};
    const reload=vi.fn();
    const mount=draft=>{
      root=win.document.createElement('section');
      win.document.body.replaceChildren(root);
      return mountJournalSettlement(root,{
      trip:{...baseTrip},track,stays:[{...stay}],jobs:baseJobs,orders:baseOrders,
      people:()=>[{id:'e1',role:'engineer'},{id:'e2',role:'engineer'}],
      editable:true,leaflet:()=>null,makeTrackBase:()=>null,selectedStopId:'s2',
      fin:{db,onReload:reload,restoreDraft:draft}
      });
    };
    const get=sel=>root.querySelector(sel);
    return {get,mount,writes,data,stay,reload,error};
  }

  it.each([true,false])('protects unsaved changes before accepting a prefilled row (automatic=%s)',async automatic=>{
    const quality={accepted:15,rejected:2,coverage:.39,recovered:1,unresolved:0};
    const {get,mount,writes,data,stay}=fixture({presence:{quality}});
    Object.assign(stay,{automatic,status:automatic?'detected':'approved',decision:'task',open:false,recovery:'full',gps_minutes:60,
      recovery_parts:[{key:'a',minutes:30,basis:'arrival',accepted:30}],
      split:{state:'ok',rows:[{task_id:'o2',hours:1.5}]}});
    data.counts={open:0,decided:1,total:1};
    const view=mount();
    await vi.waitFor(()=>expect(get('[data-settlement-primary="fin-accept"]')).toBeTruthy());
    // Редизайн: по умолчанию «Разбор по дням» — график, прежняя лента — вид «Список».
    expect(get('[data-gr-view="graph"]').getAttribute('aria-pressed')).toBe('true');
    expect(get('[data-gr-calc] [data-gr-task="o2"]').textContent.replace(/\u00a0/g,' ')).toContain(automatic?'предложено':'1 ч 30 мин');
    get('[data-gr-view="list"]').click();
    if(automatic)expect(get('.lane-chip').textContent).toBe('Авто');
    expect(get('[data-settlement-metrics]').textContent).toContain('15 из 17');
    expect(get('[data-settlement-metrics]').textContent).toContain('39%');
    expect(get('[data-fin-task]').value).toBe('o2');
    expect(get('[data-fin-recovery="full"]').getAttribute('aria-pressed')).toBe('true');
    expect(get('[data-fin-interval]').textContent).toContain('до остановки');
    expect(view.isDirty()).toBe(false);
    get('[data-fin-recovery="partial"]').click();
    expect(view.isDirty()).toBe(true);
    get('[data-settlement-primary="fin-accept"]').click();
    expect(get('[data-fin-stay]').textContent).toContain('Сохраните правку');
    get('[data-fin-reset-default]').click();
    expect(view.isDirty()).toBe(false);
    expect(writes).toEqual([]);
    view.destroy();
  });

  it('does not retry an uncertain save or apply an old draft to a changed stop',async()=>{
    const {get,mount,writes,data,stay,reload}=fixture();
    const view=mount();
    await vi.waitFor(()=>expect(get('[data-fin-task]')).toBeTruthy());
    const select=get('[data-fin-task]');
    select.value='o1';select.onchange();
    get('[data-fin-save]').click();
    await vi.waitFor(()=>expect(get('[data-settlement-banner]').textContent).toContain('не подтвердил'));
    expect(get('[data-fin-ignore]').disabled).toBe(true);
    get('[data-fin-save]').click();
    get('[data-settlement-primary="refresh-review"]').click();
    expect(reload).toHaveBeenCalledOnce();
    const [sid,draft]=reload.mock.calls[0];
    expect(sid).toBe('s2');
    expect(draft.choice.task).toBe('o1');
    view.destroy();
    data.review_version='b';stay.minutes=60;stay.minutes_raw=60;
    const refreshed=mount(draft);
    await vi.waitFor(()=>expect(get('[data-settlement-banner]').textContent).toContain('Проверьте решение заново'));
    expect(get('[data-fin-task] option[selected]')?.value).toBe('o2');
    expect(get('[data-fin-task]').value).toBe('o2');
    expect(writes.map(x=>x.p_review_version)).toEqual(['a']);
    get('[data-fin-save]').click();
    expect(writes[1]).toMatchObject({p_review_version:'b',p_task_hours:[{task_id:'o2'}]});
    refreshed.destroy();
  });

  it('blocks writes if the timeline and financial review came from different revisions',async()=>{
    const {get,mount,writes,data}=fixture();
    data.trip.workbench_revision++;
    const view=mount();
    await vi.waitFor(()=>expect(get('[data-settlement-primary="refresh-review"]')).toBeTruthy());
    expect(get('[data-fin-save]').disabled).toBe(true);
    get('[data-fin-ignore]').click();
    expect(writes).toEqual([]);
    view.destroy();
  });
});
