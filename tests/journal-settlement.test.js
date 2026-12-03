import {describe,it,expect,vi,afterEach} from 'vitest';
import {Window} from 'happy-dom';
import {buildSettlementModel,mountJournalSettlement} from '../src/journal-settlement.js';
import {createJournalTrips} from '../src/journal-trips.js';

const windows=[];
afterEach(async()=>{for(const w of windows.splice(0))await w.happyDOM.close();});

const baseTrip={
  id:'trip-1',status:'finished',workbench_revision:3,fact_km:50,
  started_at:'2026-10-21T07:00:00Z',finished_at:'2026-10-21T13:00:00Z',
  engineer_ids:['e1','e2'],job_ids:['j1','j2'],
  tariffs_snapshot:{costs:{km:10,hour:100}},
  econ_snapshot:{cost_basis:'plan',cDay:50,cNight:0}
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
const baseRoadModel={
  tariffs:{costs:{km:10},tariffs:{km:25}},
  sections:[
    {id:'sec-1',title:'База → Агрохолдинг',start_at:'2026-10-21T07:00:00Z',end_at:'2026-10-21T08:00:00Z',km:20,measured_km:20,shares:{j1:20},rates:{}},
    {id:'sec-2',title:'Агрохолдинг → Лесхоз',start_at:'2026-10-21T09:00:00Z',end_at:'2026-10-21T10:00:00Z',km:30,measured_km:30,shares:{j2:30},rates:{}}
  ]
};

describe('journal-settlement',()=>{
  it('calculates unified mileage, labor person-hours, and per-job breakdown with roadModel',()=>{
    const model=buildSettlementModel({
      trip:baseTrip,track:{trackKm:50,roadKm:0,segments:[]},
      stays:baseStays,jobs:baseJobs,orders:baseOrders,roadModel:baseRoadModel
    });
    expect(model.unresolved).toHaveLength(1);
    expect(model.approved).toHaveLength(1);
    expect(model.totalKm).toBe(50);
    expect(model.totalPersonHours).toBe(2); // 60 min * 2 crew
    expect(model.allocationRows.find(r=>r.id==='j1')).toMatchObject({personHours:2,roadKm:20,laborCost:200,roadCost:200,totalCost:400});
    expect(model.allocationRows.find(r=>r.id==='j2')).toMatchObject({personHours:0,roadKm:30,roadCost:300,totalCost:300});
  });

  it('uses 2 stop outcomes (no В пути button), updates live CTA, and accepts trip atomically',async()=>{
    const win=new Window();windows.push(win);
    const root=win.document.createElement('div');win.document.body.append(root);
    const onAcceptAll=vi.fn(async()=>{});
    const onOpenDissection=vi.fn();
    const onOpenOrder=vi.fn();
    const view=mountJournalSettlement(root,{
      trip:baseTrip,track:{trackKm:50,roadKm:0,segments:[]},
      stays:baseStays,jobs:baseJobs,orders:baseOrders,roadModel:baseRoadModel,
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

    // Deep-link to Разбор трека and linked order work cleanly
    root.querySelector('[data-settlement-dissect-road]').click();
    expect(onOpenDissection).toHaveBeenCalledWith(expect.objectContaining({pane:'route'}));
    root.querySelector('[data-settlement-open-order="o1"]').onclick();
    expect(onOpenOrder).toHaveBeenCalledWith('o1');

    view.destroy();
  });

  it('mounts Сверка by default in journal-trips, shows contextual return bar in Разбор трека, and keeps shared activity visible',async()=>{
    const win=new Window();windows.push(win);
    const root=win.document.body;
    const data={trip:{...baseTrip},job_ids:['j1','j2'],removed:[],history:[],stays:structuredClone(baseStays)};
    const tables={trips:[data.trip],trip_stays:data.stays,trip_jobs:[{job_id:'j1'},{job_id:'j2'}],trip_tracks:[],trip_service_orders:[{order_id:'o1',service_orders:baseOrders[0]}],trip_stay_task_allocations:[]};
    const db={rpc:vi.fn(async()=>({data:structuredClone(data)})),from:table=>{const q={select:()=>q,eq:()=>q,in:()=>q,is:()=>q,order:()=>q,maybeSingle:async()=>({data:tables[table]?.[0]||null}),then:(resolve,reject)=>Promise.resolve({data:tables[table]||[]}).then(resolve,reject)};return q;}};
    const controller=createJournalTrips({
      db:()=>db,userId:()=>'mgr1',role:()=>'logist',vehicles:()=>[],people:()=>[{id:'e1',role:'engineer',full_name:'Иван'},{id:'e2',role:'engineer',full_name:'Пётр'}],
      jobs:async()=>baseJobs,canEdit:()=>true,leaflet:()=>null,makeTrackBase:()=>null,renderAllocations:()=>{},
      save:vi.fn(async()=>4),confirmTrip:vi.fn(),openTrip:vi.fn(),openOrder:vi.fn(),onNavigate:vi.fn()
    });

    await controller.mount(root,{id:'trip-1'},{});
    const tabs=[...root.querySelectorAll('[data-journal-pane]')].map(b=>b.textContent);
    expect(tabs).toEqual(['Сверка','Разбор трека','Данные']);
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

  it('computes road revenue, hides financial KPIs/columns for engineers, and warns when tariffs are missing',()=>{
    const model=buildSettlementModel({
      trip:{...baseTrip,tariffs_snapshot:{}},
      track:{trackKm:50,roadKm:0,segments:[]},
      stays:baseStays,jobs:baseJobs,orders:baseOrders,roadModel:baseRoadModel
    });
    expect(model.totalRoadRevenue).toBe(1250); // 50 km * 25
    expect(model.tariffsMissing).toBe(false);

    const missingModel=buildSettlementModel({
      trip:{...baseTrip,tariffs_snapshot:{}},
      track:{trackKm:50,roadKm:0,segments:[]},
      stays:baseStays,jobs:baseJobs,orders:baseOrders,roadModel:{sections:baseRoadModel.sections}
    });
    expect(missingModel.tariffsMissing).toBe(true);

    const win=new Window();windows.push(win);
    const root=win.document.createElement('div');win.document.body.append(root);
    const view=mountJournalSettlement(root,{
      trip:baseTrip,track:{trackKm:50,roadKm:0,segments:[]},
      stays:baseStays,jobs:baseJobs,orders:baseOrders,roadModel:baseRoadModel,
      editable:false,canSeeFinance:false,currency:'грн',leaflet:()=>null,makeTrackBase:()=>null
    });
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
      stays:[recoveredStay],jobs:baseJobs,orders:baseOrders,roadModel:baseRoadModel,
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
