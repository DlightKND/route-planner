// Synthetic company. Never reuse real sessions, credentials, or customer data.
export function installMockBackend({ statsAnalysis = false, offlinePreview = false, maintenancePlanJourney = false, maintenanceJourney = false, depotJourney = false, role = "admin", theme = "light", legacyCrewMissing = false, unassignedJourney = false, unassignedCount = 1, preserveRanges = false, preserveDispatcher = false, scheduleJourney = false, tinySchedulePiece = false, roadSliverJourney = false, lateScheduleCut = false, signedOut = false, financeJourney = false, entityAudit = false, entityJourney = false, presenceRecoveryJourney = false, unifiedJournalJourney = false, decisionQueue = false, reviewOrder = false, designTripChoices = false, mapTrackDesign = false, summaryOrphans = false, runningSchedule = false, managerJourney = false, canonicalPlanner = false, staffDayDelay = 0, staffDayFailures = 0, catalogueJourney = false, remainderJourney = false, mapWork = false, directoryJourney = false, finGolden = false, stage6AcceptJourney = false, reviewQueueJourney = false, trashJourney = false, foldersJourney = false, commentPhotos = false } = {}) {
  if(managerJourney){financeJourney=true;entityAudit=true;}
  const manager = "00000000-0000-4000-8000-000000000001",
    engineer = "00000000-0000-4000-8000-000000000002",
    other = "00000000-0000-4000-8000-000000000003";
  const job = "10000000-0000-4000-8000-000000000001",
    order = "20000000-0000-4000-8000-000000000001",
    trip = "30000000-0000-4000-8000-000000000001";
  const stamp = "2026-10-05T07:00:00Z";
  // Семейства и производители строятся из текста моделей — как в миграции 20270102093424_equipment_families.
  const familyName=raw=>{const t=String(raw||'').trim();return t==='Кран-манипулятор'?'Кран-маніпулятор':t==='Причіп інш.'?'Причіп інший':t;};
  function ensureFolders(){
    if(tables.equipment_families)return;
    const fam=new Map(),mak=new Map(),key=t=>t.toLowerCase();
    for(const m of tables.equipment_models||[]){
      const f=familyName(m.kind),x=String(m.manufacturer||'').trim();
      if(f&&!fam.has(key(f)))fam.set(key(f),{id:'family-'+(fam.size+1),name:f,service_interval_hours:null,created_at:stamp});
      if(x&&!mak.has(key(x)))mak.set(key(x),{id:'maker-'+(mak.size+1),name:x,created_at:stamp});
      m.family_id=f?fam.get(key(f)).id:null;m.manufacturer_id=x?mak.get(key(x)).id:null;
    }
    tables.equipment_families=[...fam.values()];tables.equipment_manufacturers=[...mak.values()];
    if(foldersJourney)tables.equipment_families.push({id:'family-empty',name:'Платформа евакуаторна',service_interval_hours:null,created_at:stamp});
    for(const f of tables.equipment_families){const n=(tables.equipment_models||[]).filter(m=>m.family_id===f.id&&+m.service_interval_hours>0).map(m=>+m.service_interval_hours);if(n.length)f.service_interval_hours=n.sort((a,b)=>n.filter(v=>v===b).length-n.filter(v=>v===a).length)[0];}
    syncFolders();
  }
  function syncFolders(){
    for(const m of tables.equipment_models||[]){const f=tables.equipment_families?.find(x=>x.id===m.family_id),x=tables.equipment_manufacturers?.find(y=>y.id===m.manufacturer_id);if(f)m.kind=f.name;if(x)m.manufacturer=x.name;}
  }
  const people = [
    {
      id: manager,
      full_name: "Демо · диспетчер",
      role: "admin",
      active: true,
      theme: { mode: theme },
    },
    {
      id: engineer,
      full_name: "Анна Смирнова",
      role: "engineer",
      active: true,
      color: "#3286be",
      theme: { mode: theme },
    },
    {
      id: other,
      full_name: "Иван Коваленко",
      role: "engineer",
      active: true,
      color: "#8069b6",
    },
  ];
  if(canonicalPlanner==='transfer')people.push({id:'00000000-0000-4000-8000-000000000004',full_name:'Олег Петренко',role:'engineer',active:true,color:'#8a5cc2',theme:{mode:theme}});
  const client = {
    id: "client-a",
    name: "Коммунальное предприятие · обслуживание насосной станции на удалённом объекте",
    lat: 49.99,
    lng: 36.23,
    phone: "+00000000000",
    address: "Демонстрационный адрес",
    customer_id: "customer-a",
    deleted_at: null,
  };
  const equipment = {
    id: "equipment-a",
    client_id: client.id,
    model: "Насосная станция · демонстрация",
    kind: "насос",
    lat: 49.99,
    lng: 36.23,
    deleted_at: null,
  };
  const work = {
    id: "work-a",
    name: "Диагностика гидросистемы",
    norm_hours: 6,
    warranty_eligible: true,
    applicable_kinds: [],
    unit: "ч",
  };
  const request = {
    id: job,
    number: 101,
    client_id: client.id,
    equipment_id: equipment.id,
    clients: client,
    equipment,
    status: "planned",
    scheduled_date: "2026-10-05",
    due_date: "2026-10-09",
    created_at: stamp,
    deleted_at: null,
    assigned_engineer: engineer,
    engineer_ids: [engineer, other],
    owner_id: manager,
    curator_id: manager,
    at_depot: false,
    title: "Ремонт насосной станции",
    notes: "Согласовать доступ к оборудованию.",
    job_works: [
      {
        id: "request-work",
        job_id: job,
        work_id: work.id,
        title: work.name,
        hours: 6,
        revenue: 7500,
        billable: true,
        approved_at: stamp,
        materials: [],
      },
    ],
    job_parts: [],
    day_plan: {},
  };
  const item = {
    id: "task-item",
    order_id: order,
    job_id: job,
    kind: "work",
    title: work.name,
    work_catalog_id: work.id,
    unit: "ч",
    planned_qty: 6,
    done_qty: 0,
    transferred_qty: 0,
    billable: true,
    unit_price_snapshot: 1250,
    unit_cost_snapshot: 750,
  };
  const task = {
    id: order,
    number: 101,
    title: "Диагностика насоса и замена уплотнений",
    job_id: job,
    seed_request_id: job,
    status: "assigned",
    work_mode: "onsite",
    date_from: "2026-10-05",
    date_to: "2026-10-06",
    engineer_ids: [engineer, other],
    lead_engineer: engineer,
    owner_id: manager,
    curator_id: manager,
    created_at: stamp,
    deleted_at: null,
    revision: 0,
    jobs: request,
    instructions:
      "Перед началом согласовать безопасную остановку оборудования.",
    service_order_items: [item],
    service_order_jobs: [
      { job_id: job, snapshot: { client_name: client.name } },
    ],
  };
  const ride = {
    id: trip,
    number: 58,
    status: "planned",
    date_from: "2026-10-05",
    date_to: "2026-10-06",
    lead_engineer: engineer,
    engineer_ids: [engineer, other],
    owner_id: manager,
    curator_id: manager,
    created_at: stamp,
    deleted_at: null,
    vehicle_id: "vehicle-a",
    workbench_revision: 0,
    day_plan: {},
    route_stops: [
      { type: "start", name: "Депо", lat: 49.98, lng: 36.2 },
      {
        type: "job",
        name: client.name,
        job_id: job,
        lat: client.lat,
        lng: client.lng,
      },
    ],
    route_plan: { km:128,drive_h:2,work_h:6,legs:[] },
    notes: "Демонстрационный выезд",
    fact_km: null,
  };
  if(tinySchedulePiece)ride.day_plan={start:{d:'2026-10-05',t:7},cuts:[{after:2.1,at:{d:'2026-10-05',t:9.5}}]};
  if(roadSliverJourney){
    // A quarter-hour cut can leave a 1.56-minute work tail before the return road.
    ride.day_plan={start:{d:'2026-10-05',t:7.5},cuts:[{after:8.25,at:{d:'2026-10-05',t:15.75}}]};
    ride.route_stops.push({type:'end',name:'Депо',lat:49.98,lng:36.2});
    ride.route_plan.drive_h=5.5;
    ride.route_plan.legs=[{a:'49.98000,36.20000',b:'49.99000,36.23000',h:2.276,km:64},{a:'49.99000,36.23000',b:'49.98000,36.20000',h:3.224,km:64}];
  }
  if(lateScheduleCut)ride.day_plan={start:{d:'2026-10-05',t:7},cuts:[{after:2,at:{d:'2026-10-05',t:18}}]};
  if(managerJourney?.routeBuilder)ride.route_stops.push({type:'wp',name:'Промежуточная точка',lat:49.97,lng:36.24});
  task.trip_service_orders = [{ trip_id: trip, trips: ride }];
  if(runningSchedule){ride.status='in_progress';ride.started_at='2026-10-05T04:00:00Z';ride.route_plan.work_h=24;if(request.job_works?.[0])request.job_works[0].hours=24;ride.day_plan={start:{d:'2026-10-05',t:7},cuts:[{after:9,at:{d:'2026-10-06',t:7}}]};}
  if(legacyCrewMissing){ride.lead_engineer=null;ride.engineer_ids=[];ride.status='done';}
  const stays = [
    {
      id: "stay-a",
      lat:49.99,lng:36.23,
      trip_id: trip,
      job_id: job,
      stay_from: "2026-10-05T06:00:00Z",
      stay_to: "2026-10-05T10:00:00Z",
      minutes_raw: 240,
      minutes_mgr: 240,
      status: "approved",
      crew_ids: [engineer, other],
      crew_source: "manager",
    },
    {
      id: "stay-b",
      lat:50.01,lng:36.24,
      trip_id: trip,
      job_id: job,
      stay_from: "2026-10-06T06:00:00Z",
      stay_to: "2026-10-06T07:00:00Z",
      minutes_raw: 60,
      status: "detected",
      crew_ids: [engineer],
      crew_source: "snapshot",
    },
  ];
  const settings = {
    id: true,
    currency: "грн",
    day_start: 7,
    day_end: 16,
    tolerance_h: 1,
    shift_hours: 9,
    deviation_pct: 25,
    default_theme: { mode: theme },
    avoid_zones: [],
    ors_proxy: managerJourney?.routeBuilder?'https://anqfbljgfimoaziztdxe.supabase.co/functions/v1/ors':'',
    stay_radius_m: 300,
    stay_min_minutes: 10,
  };
  if(roadSliverJourney)Object.assign(settings,{day_start:7.5,day_end:17,tolerance_h:2});
  // Единая нумерация: база выдаёт code при создании записи. В макете номер выводится из прежнего:
  // «DLS-TSK-01/10/26-101» — задание №101 (отдел DLS, условная дата 01.10.26). GPS-записи: у выезда —
  // «DLS-GPS-01/10/26-<номер выезда>», у записи без выезда — «DLS-GPS-02/10/26-<порядок в таблице>».
  const CODE_LETTER = { jobs: 'REQ', service_orders: 'TSK', trips: 'TRP' };
  const mockCode = (letter, number) => `DLS-${letter}-01/10/26-${String(number).padStart(2, '0')}`;
  const gpsCodes = () => {
    (tables.unassigned_tracks || []).forEach((row, i) => { if (row && row.code == null) row.code = `DLS-GPS-02/10/26-${String(i + 1).padStart(2, '0')}`; });
    for (const trip of tables.trips || []) if (trip?.started_at && trip.number != null && trip.gps_code == null) trip.gps_code = mockCode('GPS', trip.number);
  };
  // Встроенные строки ссылаются друг на друга (задание → заявка → задания): обход помнит пройденное.
  const withCodes = (value, letter = null, seen = new WeakSet()) => {
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
      if (seen.has(value)) return value;
      seen.add(value);
      for (const item of value) withCodes(item, letter, seen);
      return value;
    }
    if (letter && value.number != null && value.code == null) value.code = mockCode(letter, value.number);
    if (seen.has(value)) return value;
    seen.add(value);
    for (const [key, item] of Object.entries(value)) if (item && typeof item === 'object') withCodes(item, CODE_LETTER[key] ?? null, seen);
    return value;
  };
  const tables = {
    profiles: people,
    settings: [settings],
    settings_public: [settings],
    customers: [{id:'customer-a',name:'Коммунальное предприятие',legal_name:'КП «Водоканал»',tax_id:'12345678',phone:'+00000000000',email:'',contact_person:'Дежурный диспетчер',notes:'',deleted_at:null}],
    clients: [client,...(depotJourney?[{id:'depot-a',name:'Депо Харьков',is_base:true,lat:50.02,lng:36.3,phone:'+00000000001',address:'Склад, демонстрационный адрес',description:'Основная база',customer_id:null,deleted_at:null}]:[])],
    equipment: maintenanceJourney?[{...equipment,model_id:'model-a',serial:'4471-22',last_service:'2025-06-02',installed_on:'2024-03-01'},{id:'equipment-b',client_id:client.id,model:'Шкаф управления ШУ-2',serial:'',kind:'автоматика',model_id:'model-a',last_service:'2026-03-02',installed_on:'2025-01-10',lat:client.lat,lng:client.lng,deleted_at:null}]:[equipment],
    work_catalog: [work],
    equipment_models: [{id:"model-a", manufacturer:"Демонстрационный производитель", kind:"насос", model:"Сервисная насосная станция с длинным названием модели", warranty_months:24, service_interval_hours:1500}],
    employee_org: [{profile_id:engineer,manager_id:manager,job_title:"Выездной инженер"},{profile_id:other,manager_id:manager,job_title:"Сервисный инженер"}],
    stock_catalog: [
      {
        id: "stock-a",
        name: "Уплотнение насоса",
        sku: "DEMO-001",
        unit: "шт",
        price: 250,
        cost: 120,
        active: true,
        current_since: stamp,
      },
    ],
    jobs: [request],
    job_works: request.job_works,
    job_parts: [],
    service_orders: [task],
    service_order_items: [item],
    trips: [ride],
    trip_jobs: [{ trip_id: trip, job_id: job, ord: 0, jobs: request }],
    trip_service_orders: [
      { trip_id: trip, order_id: order, trips: ride, service_orders: task },
    ],
    trip_stays: stays,
    trip_stay_task_allocations: [
      { stay_id: "stay-a", service_order_id: order, share: 1 },
    ],
    vehicles: [
      {
        id: "vehicle-a",
        name: "Сервисный автомобиль",
        plate: "DEMO",
        active: true,
        deleted_at: null,
      },
    ],
    job_change_requests: [],
  };
  const pastTrip = {
    ...ride,
    id: "30000000-0000-4000-8000-000000000002",
    status: "done",
    date_from: "2026-09-30",
    date_to: "2026-09-30",
    fact_km: 128,
    fact_km_source: "track",
    route_plan: {
      km: 128,
      work_h: 6,
      drive_h: 2,
      legs: [],
    },
  };
  // service_orders.seed_request_id is unique. Only the initial task owns the request plan.
  const completedTask={...task,seed_request_id:null,id:'task-completed',status:'completed',date_from:'2026-09-30',date_to:'2026-09-30',service_order_items:[{...item,id:'item-completed',order_id:'task-completed',done_qty:6,billable:false}]};
  tables.service_orders.push(completedTask);tables.service_order_items.push(...completedTask.service_order_items);
  tables.trip_service_orders.push({trip_id:pastTrip.id,order_id:completedTask.id,service_orders:completedTask});
  tables.trip_tracks=[{trip_id:pastTrip.id,segments:[{kind:'track',km:128,fromTs:'2026-09-30T03:00:00Z',toTs:'2026-09-30T05:00:00Z',ms:7200000,fromPt:{lat:49.99,lng:36.23},toPt:{lat:50.4,lng:36.8},line:[[36.23,49.99],[36.8,50.4]]}],data:{km:128,trackKm:128,roadKm:0,lineKm:0,jitterKm:0,at:stamp,points:[],dropped:[],segments:[{kind:'track',km:128,fromTs:'2026-09-30T03:00:00Z',toTs:'2026-09-30T05:00:00Z',ms:7200000,fromPt:{lat:49.99,lng:36.23},toPt:{lat:50.4,lng:36.8},line:[[36.23,49.99],[36.8,50.4]]}]}}];
  if(mapTrackDesign){
    pastTrip.date_to='2026-10-02';
    const track=tables.trip_tracks[0],data=track.data;
    data.segments.push(
      {kind:'track',km:12,fromTs:'2026-10-01T10:00:00Z',toTs:'2026-10-01T11:00:00Z',ms:3600000,fromPt:{lat:50.4,lng:36.8},toPt:{lat:50.5,lng:36.9}},
      {kind:'road',km:25,fromTs:'2026-10-01T11:00:00Z',toTs:'2026-10-01T12:00:00Z',ms:3600000,fromPt:{lat:50.5,lng:36.9},toPt:{lat:50.6,lng:37}},
      {kind:'line',km:8,fromTs:'2026-10-02T04:00:00Z',toTs:'2026-10-02T05:00:00Z',ms:3600000,fromPt:{lat:50.6,lng:37},toPt:{lat:50.7,lng:37.1}}
    );
    Object.assign(data,{km:173,trackKm:140,roadKm:25,lineKm:8,
      points:[{lat:50.5,lng:36.9,ts:'2026-10-01T11:00:00Z',status:'idle'}],
      dropped:[{lat:51,lng:37,ts:'2026-10-01T10:30:00Z',why:'скачок координат'}]});
    track.segments=data.segments;
  }
  tables.trips.push(pastTrip);
  tables.trip_stays.push({
    ...stays[0],
    id: "stay-past",
    trip_id: pastTrip.id,
    stay_from: "2026-09-30T06:00:00Z",
    stay_to: "2026-09-30T10:00:00Z",
  });
  const activeTask = {...task,seed_request_id:null,id:"20000000-0000-4000-8000-000000000002",number:102,status:"in_progress",service_order_items:[{...item,id:"task-active-item",order_id:"20000000-0000-4000-8000-000000000002",done_qty:2,financial_revenue_snapshot:7500,financial_cost_snapshot:4500,result_note:"Выполнена диагностика; замена уплотнения запланирована."},{...item,id:"task-active-material",order_id:"20000000-0000-4000-8000-000000000002",kind:"material",title:"Уплотнение насоса и комплект монтажных материалов",work_catalog_id:null,stock_catalog_id:"stock-a",unit:"шт",planned_qty:2,done_qty:1,unit_price_snapshot:250,unit_cost_snapshot:120,result_note:"Использовано одно уплотнение."}],trip_service_orders:[]};
  tables.service_orders.push(activeTask);
  tables.service_order_items.push(...activeTask.service_order_items);
  const history=[{id:"history-a",trip_id:trip,revision:0,recorded_at:stamp,actor_id:manager,reason:"Уточнён порядок посещения объектов",snapshot:{date_from:ride.date_from,job_ids:[job],route_stops:ride.route_stops,route_plan:ride.route_plan}}];
  tables.trip_revision_history=history;
  // Dense read fixtures and synthetic writes are deliberately separate options.
  // Ordinary visual audits remain read-only, including when entityAudit is enabled.
  const activityConfig={job:{table:'job_comments',key:'job_id',rows:tables.jobs},order:{table:'service_order_comments',key:'order_id',rows:tables.service_orders},trip:{table:'trip_comments',key:'trip_id',rows:tables.trips}};
  const resultSnapshot=target=>({number:target.number,title:target.title,status:target.status,note:target.result_note||'',items:target.service_order_items.map(i=>({id:i.id,kind:i.kind,title:i.title,unit:i.unit,planned_qty:i.planned_qty,done_qty:i.done_qty,transferred_qty:i.transferred_qty,result_note:i.result_note||''}))});
  const resultEvents=[],resultOperations=new Map();
  if(entityAudit||entityJourney){
    const comments=[
      {body:'Доступ к оборудованию согласован. На проходной назвать номер задания и связаться с ответственным заказчика.',author_id:manager},
      {body:'Диагностика выполнена. Для замены уплотнения потребуется остановка оборудования.\nПросьба подтвердить время остановки.',author_id:engineer},
      {body:'Комплект уплотнений подготовлен на складе. Забрать перед следующим выездом.',author_id:other},
    ];
    for(const [kind,c] of Object.entries(activityConfig))tables[c.table]=c.rows.flatMap((target,index)=>comments.map((comment,n)=>({...comment,id:`70000000-0000-4000-8000-${String(Object.keys(activityConfig).indexOf(kind)*100+index*10+n+1).padStart(12,'0')}`,[c.key]:target.id,created_at:new Date(Date.UTC(2026,9,5,6,n*10)).toISOString(),pinned_at:null,pinned_by:null})));
    tables.job_history=[{id:'job-history-a',job_id:job,actor_id:manager,recorded_at:'2026-10-04T16:00:00Z',event:'Заявка согласована',changed_fields:{status:['new','planned']}},{id:'job-history-b',job_id:job,actor_id:manager,recorded_at:'2026-10-05T06:05:00Z',event:'Уточнён состав работ',changed_fields:{notes:['','Согласовать остановку оборудования']}}];
    tables.service_order_history=[task,activeTask].flatMap(target=>[{id:'order-history-'+target.id,order_id:target.id,actor_id:manager,recorded_at:'2026-10-04T16:10:00Z',reason:'Назначены исполнитель и срок выполнения'},{id:'order-history-start-'+target.id,order_id:target.id,actor_id:engineer,recorded_at:'2026-10-05T06:15:00Z',reason:target.status==='in_progress'?'Выполнение задания начато':'Исполнитель ознакомился с заданием'}]);
    tables.entity_responsibility_events=Object.entries(activityConfig).map(([kind,c],index)=>({id:'responsibility-'+kind,entity_kind:kind,entity_id:kind==='order'?activeTask.id:c.rows[0].id,actor_id:manager,owner_id:manager,curator_id:manager,previous_owner_id:null,previous_curator_id:null,created_at:'2026-10-04T15:00:00Z',reason:'Назначены владелец и куратор'}));
    resultEvents.push({id:'80000000-0000-4000-8000-000000000001',order_id:activeTask.id,actor_id:engineer,recorded_at:'2026-10-05T06:25:00Z',actual_date:'2026-10-04',snapshot:{...resultSnapshot(activeTask),note:'Диагностика завершена. Замена уплотнения запланирована на следующий этап.'}});
    if(!managerJourney?.tripOrderPicker){
      activeTask.trip_service_orders=[{trip_id:trip,trips:ride}];
      tables.trip_service_orders.push({trip_id:trip,order_id:activeTask.id,service_orders:activeTask,trips:ride});
    }
  }
  if(summaryOrphans)tables.trip_jobs.push({trip_id:'removed-trip',job_id:job,ord:0,jobs:request});
  if(decisionQueue)tables.trip_stays.find(s=>s.id==='stay-past').status='detected';
  if(reviewOrder||decisionQueue){activeTask.status='review';activeTask.result_note='Диагностика завершена. Осталась замена уплотнения.';}
  if(mapWork){
    // Map planning: two more clients with tasks waiting for a plan and one request without a task.
    const farm={id:'client-b',name:'ФГ «Колос»',lat:50.08,lng:36.4,phone:'+00000000001',deleted_at:null};
    const agro={id:'client-c',name:'ТОВ «Агро-Схід»',lat:49.9,lng:36.05,phone:'+00000000002',deleted_at:null};
    tables.clients.push(farm,agro);farm.customer_id='customer-b';agro.customer_id='customer-c';
    tables.customers.push({id:'customer-b',name:'ФГ «Колос»',legal_name:'',tax_id:'',phone:'+00000000001',email:'',contact_person:'',notes:'',deleted_at:null},{id:'customer-c',name:'ТОВ «Агро-Схід»',legal_name:'',tax_id:'',phone:'+00000000002',email:'',contact_person:'',notes:'',deleted_at:null});
    const mk=(id,number,clientRow,title,due,hours,extra={})=>{
      const jobRow={...request,id:'map-job-'+id,number:200+number,client_id:clientRow.id,clients:clientRow,equipment:null,equipment_id:null,title,status:'open',due_date:due,created_at:'2026-09-25T07:00:00Z',job_works:[],service_orders:[]};
      const itemRow={...item,id:'map-item-'+id,order_id:'map-task-'+id,job_id:jobRow.id,planned_qty:hours,unit:'ч'};
      const taskRow={...task,id:'map-task-'+id,number,title,job_id:jobRow.id,seed_request_id:jobRow.id,status:'draft',lead_engineer:null,engineer_ids:[],date_from:null,date_to:null,jobs:jobRow,service_order_items:[itemRow],trip_service_orders:[],...extra};
      jobRow.service_orders=[{id:taskRow.id,job_id:jobRow.id,seed_request_id:jobRow.id,status:taskRow.status,service_order_items:[itemRow]}];
      tables.jobs.push(jobRow);tables.service_orders.push(taskRow);tables.service_order_items.push(itemRow);
      return taskRow;
    };
    mk('a',158,agro,'ТО крана-манипулятора','2026-10-03',4);
    mk('b',159,agro,'Диагностика гидравлики','2026-10-07',2);
    mk('c',163,farm,'Замена гидроцилиндра','2026-10-08',3);
    ride.route_geometry={type:'LineString',coordinates:[[36.2,49.98],[36.23,49.99],[36.35,50.05]]};
    settings.avoid_zones=[{id:'az-a',lat:50.02,lng:36.3,r:300,by:'Демо',at:'2026-10-01',until:'2026-10-30'},{id:'az-b',lat:49.95,lng:36.1,r:150,until:'2026-09-30'}];
    // Equipment for the map dialogs: one unit close to its service, one overdue, one fresh.
    tables.equipment_models.push({id:'model-svc',manufacturer:'Grundfos',kind:'насос',model:'CR 32',warranty_months:24,service_interval_hours:500});
    tables.work_catalog.push({id:'work-to',name:'Плановое ТО насоса',norm_hours:3,warranty_eligible:false,is_maintenance:true,applicable_kinds:[],unit:'ч'});
    tables.equipment.push(
      {id:'eq-soon',client_id:agro.id,model:'Grundfos CR 32',kind:'насос',model_id:'model-svc',serial:'4471-22',installed_on:'2024-03-12',last_service:'2026-08-01',lat:agro.lat+0.004,lng:agro.lng+0.006,deleted_at:null},
      {id:'eq-late',client_id:agro.id,model:'Шкаф управления ШУ-2',kind:'автоматика',model_id:'model-svc',last_service:'2026-05-14',lat:agro.lat-0.004,lng:agro.lng+0.005,deleted_at:null},
      {id:'eq-fresh',client_id:agro.id,model:'Генератор SDMO J88',kind:'генератор',model_id:'model-svc',last_service:'2026-09-02',deleted_at:null});
    tables.equipment_readings=[
      {id:'r1',equipment_id:'eq-soon',taken_on:'2026-08-01',moto_hours:4300,kind:'reading',created_by:engineer},
      {id:'r2',equipment_id:'eq-soon',taken_on:'2026-09-20',moto_hours:4700,kind:'reading',created_by:engineer},
      {id:'r3',equipment_id:'eq-late',taken_on:'2026-05-14',moto_hours:1500,kind:'reading',created_by:engineer},
      {id:'r4',equipment_id:'eq-late',taken_on:'2026-09-01',moto_hours:2104,kind:'reading',created_by:engineer},
      {id:'r5',equipment_id:'eq-fresh',taken_on:'2026-09-02',moto_hours:1000,kind:'reading',created_by:engineer},
      {id:'r6',equipment_id:'eq-fresh',taken_on:'2026-09-28',moto_hours:1080,kind:'reading',created_by:engineer}];
    tables.jobs.push({...request,id:'map-job-eq',number:214,client_id:agro.id,clients:agro,equipment:{model:'Шкаф управления ШУ-2'},equipment_id:'eq-late',title:'Диагностика шкафа',status:'open',due_date:'2026-10-12',created_at:'2026-09-26T07:00:00Z',job_works:[],service_orders:[]});
    tables.jobs.push({...request,id:'map-job-done',number:190,client_id:agro.id,clients:agro,equipment:{model:'Генератор SDMO J88'},equipment_id:'eq-fresh',title:'ТО генератора',status:'done',scheduled_date:'2026-09-02',due_date:'2026-09-02',created_at:'2026-08-26T07:00:00Z',job_works:[],service_orders:[]});
    tables.jobs.push({...request,id:'map-job-d',number:212,client_id:farm.id,clients:farm,equipment:null,equipment_id:null,title:'Плановое ТО',status:'open',due_date:'2026-10-20',created_at:'2026-09-25T07:00:00Z',job_works:[],service_orders:[]});
  }
  if(designTripChoices){tables.trips.push({...ride,id:'30000000-0000-4000-8000-000000000010',vehicle_label:'Выезд с ответственным инженером',engineer_ids:[engineer],trip_service_orders:[]},{...ride,id:'30000000-0000-4000-8000-000000000011',vehicle_label:'Выезд с другой командой',engineer_ids:[other],trip_service_orders:[]});}
  if(catalogueJourney){
    tables.equipment_models=[{id:'model-a',manufacturer:'PALMS',kind:'Кран-манипулятор',model:'5.72',warranty_months:24,service_interval_hours:500},{id:'model-b',manufacturer:'HIAB',kind:'Кран-манипулятор',model:'X-HiPro 192',warranty_months:12,service_interval_hours:1000},{id:'model-c',manufacturer:'Hatz',kind:'Двигатель',model:'1B40',warranty_months:0,service_interval_hours:null}];
    tables.stock_catalog.push({id:'stock-b',name:'Масло HLP 46',sku:'HLP46',unit:'л',price:140,cost:95,active:true,current_since:'2026-10-20T07:00:00Z'},{id:'stock-c',name:'Фильтр старой серии',sku:'HF-180',unit:'шт',price:900,cost:600,active:false,current_since:'2026-09-01T07:00:00Z'});
  }
  // Каталог техники с папками: ещё модели разных семейств и работа со старым типом.
  if(foldersJourney){
    tables.equipment_models.push(
      {id:'model-d',manufacturer:'HIAB',kind:'Кран-манипулятор',model:'X-CL 16 B-3',warranty_months:12,service_interval_hours:1000},
      {id:'model-e',manufacturer:'TAJFUN Planina',kind:'Дровокол',model:'RCA 400 joy',warranty_months:12,service_interval_hours:250},
      {id:'model-f',manufacturer:'Vimek',kind:'Харвестер',model:'470',warranty_months:12,service_interval_hours:1000},
      {id:'model-g',manufacturer:'Власне виробництво',kind:'Причіп сортиментовозний',model:'DL-10-1-M Forester',warranty_months:12,service_interval_hours:1000},
      {id:'model-h',manufacturer:'Власне виробництво',kind:'Причіп сортиментовозний',model:'DL-15-1-M Forester (2WD)',warranty_months:12,service_interval_hours:1000});
    (tables.work_catalog??=[]).push({id:'work-hydro',name:'Проверка гидросистемы крана',labor_hours:2,crew_size:1,norm_hours:2,warranty_eligible:false,is_maintenance:false,applicable_kinds:['Оборудование'],model_ids:[],active:true});
  }
  const toFinCatalogRow = (w) => {
    const laborHours = Number(w.labor_hours ?? w.norm_hours ?? 1);
    const crewSize = Math.max(1, parseInt(w.crew_size || 1, 10));
    return {
      id: w.id,
      name: w.name,
      labor_hours: Number(laborHours.toFixed(3)),
      crew_size: crewSize,
      norm_hours: Number((laborHours / crewSize).toFixed(4)),
      warranty_eligible: !!w.warranty_eligible,
      is_service: !!(w.is_service ?? w.is_maintenance),
      applicable_kinds: structuredClone(w.applicable_kinds || []),
      model_ids: structuredClone(w.model_ids || []),
      materials: structuredClone(w.materials || []),
      procedure: w.procedure || '',
      manuals: structuredClone(w.manuals || []),
      active: w.active !== false,
      revision: Number(w.revision ?? 1),
    };
  };
  const finCatalog = (tables.work_catalog || []).map(toFinCatalogRow);
  delete tables.work_catalog;
  const finProfiles = [
    {
      id: 'prof-client',
      name: 'Клиент',
      work_rate_paid: 1250,
      work_rate_warranty: 0,
      work_rate_depot: 1000,
      km_rate: 15,
      day_rate: 600,
      night_rate: 1500,
      requisites: '',
      materials_at_cost: false,
      default_for_paid: true,
      default_for_warranty: false,
      active: true,
      revision: 1,
    },
    {
      id: 'prof-warranty',
      name: 'Гарантийный отдел',
      work_rate_paid: 0,
      work_rate_warranty: 0,
      work_rate_depot: 0,
      km_rate: 0,
      day_rate: 0,
      night_rate: 0,
      requisites: 'Внутренний счёт',
      materials_at_cost: true,
      default_for_paid: false,
      default_for_warranty: true,
      active: true,
      revision: 1,
    },
  ];
  const finCostRates = [
    {
      id: 'cr-1',
      valid_from: '2026-01-01',
      km_cost: 12.5,
      labor_cost: 750,
      day_cost: 600,
      night_cost: 1500,
      created_at: stamp,
    },
  ];
  if (finGolden) {
    Object.assign(finProfiles[0], {
      work_rate_paid: 550,
      work_rate_warranty: 400,
      work_rate_depot: 500,
      km_rate: 23,
      day_rate: 470,
      night_rate: 1150,
      materials_at_cost: false,
      default_for_paid: true,
    });
    Object.assign(finProfiles[1], {
      work_rate_paid: 400,
      work_rate_warranty: 400,
      work_rate_depot: 400,
      km_rate: 16,
      day_rate: 360,
      night_rate: 900,
      materials_at_cost: false,
      default_for_warranty: true,
    });
    Object.assign(finCostRates[0], {
      km_cost: 18,
      labor_cost: 350,
      day_cost: 360,
      night_cost: 900,
    });
    finCatalog.push(
      toFinCatalogRow({ id: 'cat-seal', name: 'Замена уплотнения', labor_hours: 12, crew_size: 2, warranty_eligible: false }),
      toFinCatalogRow({ id: 'cat-test', name: 'Испытание под давлением', labor_hours: 3, crew_size: 1, warranty_eligible: true })
    );
    tables.stock_catalog.push(
      { id: 'stock-ring', name: 'Кольцо уплотнительное', sku: 'RING-01', unit: 'шт', price: 1200, cost: 780, active: true, current_since: stamp },
      { id: 'stock-filter', name: 'Фильтр гидравлический', sku: 'FLT-01', unit: 'шт', price: 800, cost: 520, active: true, current_since: stamp }
    );
  }
  const sortedCostRatesDesc = () => [...finCostRates].sort((a, b) =>
    b.valid_from.localeCompare(a.valid_from) || String(b.created_at).localeCompare(String(a.created_at))
  );
  const currentCostRate = (onDate = new Date().toISOString().slice(0, 10)) => {
    const desc = sortedCostRatesDesc();
    return desc.find(r => r.valid_from <= onDate) || desc.at(-1) || null;
  };
  const buildTariffsView = (includeInactive = true) => {
    const profiles = finProfiles
      .filter(p => includeInactive || p.active !== false)
      .sort((a, b) => Number(b.active) - Number(a.active) || Number(b.default_for_paid) - Number(a.default_for_paid) || Number(b.default_for_warranty) - Number(a.default_for_warranty) || a.name.localeCompare(b.name));
    const cur = currentCostRate();
    return {
      currency: settings.currency || 'грн',
      profiles: structuredClone(profiles),
      current_cost_rates: cur ? structuredClone(cur) : null,
      cost_rates_history: structuredClone(sortedCostRatesDesc()),
    };
  };
  const finTerms = new Map();
  const finTaskWorks = [];
  const finTaskWorkCrew = [];
  const finTaskMaterials = [];
  const finReviewFlags = [];
  const finIdempotency = new Map();
  const finTripPlans = new Map();
  const finTripCircles = [];
  const finPlanHistory = [];
  const defaultPayerFor = (jobId, warranty) => {
    const req = tables.jobs.find(j => j.id === jobId);
    const cl = req ? tables.clients.find(c => c.id === req.client_id) : null;
    if (!warranty && cl?.default_profile) {
      const tp = finProfiles.find(p => p.id === cl.default_profile && p.active !== false);
      if (tp) return tp;
    }
    if (warranty) {
      return finProfiles.find(p => p.active !== false && p.default_for_warranty) || finProfiles.find(p => p.active !== false) || null;
    }
    return finProfiles.find(p => p.active !== false && p.default_for_paid) || finProfiles.find(p => p.active !== false) || null;
  };
  const resolveMockTermsRaw = (scopeKind, scopeId) => {
    const local = finTerms.get(`${scopeKind}:${scopeId}`) || null;
    let jobRow = null;
    let taskRow = null;
    let workRow = null;
    let circleRow = null;
    let isDepot = false;
    let originLabel = '';
    let inhWarranty = false;
    let inhPayer = null;
    let inhSpecial = null;

    if (scopeKind === 'job') {
      jobRow = tables.jobs.find(j => j.id === scopeId);
      if (!jobRow) return null;
      isDepot = !!jobRow.at_depot;
      inhPayer = defaultPayerFor(jobRow.id, false);
    } else if (scopeKind === 'task') {
      taskRow = tables.service_orders.find(o => o.id === scopeId);
      if (!taskRow) return null;
      jobRow = tables.jobs.find(j => j.id === taskRow.job_id);
      if (!jobRow) return null;
      isDepot = taskRow.work_mode === 'depot';
      const parent = resolveMockTermsRaw('job', jobRow.id);
      inhWarranty = !!parent.warranty;
      inhPayer = finProfiles.find(p => p.id === parent.payer_profile_id) || null;
      inhSpecial = parent.special_rate ?? null;
      originLabel = 'Из заявки ' + (jobRow.number != null ? mockCode('REQ', jobRow.number) : taskRow.number != null ? mockCode('TSK', taskRow.number) : '—');
    } else if (scopeKind === 'work') {
      workRow = finTaskWorks.find(w => w.id === scopeId);
      if (!workRow) return null;
      taskRow = tables.service_orders.find(o => o.id === workRow.task_id);
      if (!taskRow) return null;
      jobRow = tables.jobs.find(j => j.id === taskRow.job_id);
      if (!jobRow) return null;
      isDepot = taskRow.work_mode === 'depot';
      const parent = resolveMockTermsRaw('task', taskRow.id);
      inhWarranty = !!parent.warranty;
      inhPayer = finProfiles.find(p => p.id === parent.payer_profile_id) || null;
      inhSpecial = parent.special_rate ?? null;
      originLabel = 'Из задания ' + (taskRow.number != null ? mockCode('TSK', taskRow.number) : '—');
    } else if (scopeKind === 'circle') {
      circleRow = finTripCircles.find(c => c.id === scopeId);
      if (!circleRow) return null;
      taskRow = tables.service_orders.find(o => o.id === circleRow.task_id);
      if (!taskRow) return null;
      jobRow = tables.jobs.find(j => j.id === taskRow.job_id);
      if (!jobRow) return null;
      isDepot = taskRow.work_mode === 'depot';
      const selectedWorks = (circleRow.work_ids || []).map(wid => resolveMockTermsRaw('work', wid)).filter(Boolean);
      const warrWork = selectedWorks.find(w => w.warranty);
      if (warrWork) {
        inhWarranty = true;
        inhPayer = finProfiles.find(p => p.id === warrWork.payer_profile_id) || defaultPayerFor(jobRow.id, true);
        inhSpecial = null;
        originLabel = 'Из гарантийных работ круга';
      } else {
        const parent = resolveMockTermsRaw('task', taskRow.id);
        inhWarranty = !!parent.warranty;
        inhPayer = finProfiles.find(p => p.id === parent.payer_profile_id) || null;
        inhSpecial = null;
        originLabel = 'Из задания ' + (taskRow.number != null ? mockCode('TSK', taskRow.number) : '—');
      }
    } else {
      return null;
    }

    const effWarranty = local && local.warranty !== null && local.warranty !== undefined ? local.warranty : inhWarranty;
    let effPayer = null;
    if (local?.payer_profile_id) {
      effPayer = finProfiles.find(p => p.id === local.payer_profile_id) || inhPayer;
    } else if (local && local.warranty !== null && local.warranty !== undefined && local.warranty !== inhWarranty) {
      effPayer = defaultPayerFor(jobRow.id, effWarranty);
    } else if (scopeKind === 'job' && effWarranty && !inhWarranty) {
      effPayer = defaultPayerFor(jobRow.id, true);
    } else {
      effPayer = inhPayer;
    }

    const changedWOrP = !!(local && (
      (local.warranty !== null && local.warranty !== undefined && local.warranty !== inhWarranty)
      || (local.payer_profile_id && local.payer_profile_id !== inhPayer?.id)
    ));
    const effSpecial = local && local.special_rate !== null && local.special_rate !== undefined
      ? local.special_rate
      : (!changedWOrP ? inhSpecial : null);

    const effWorkRate = effSpecial != null
      ? effSpecial
      : !effPayer ? 0
      : effWarranty ? Number(effPayer.work_rate_warranty ?? 0)
      : (isDepot && Number(effPayer.work_rate_depot ?? 0) > 0) ? Number(effPayer.work_rate_depot ?? 0)
      : Number(effPayer.work_rate_paid ?? 0);

    const isOverridden = scopeKind === 'job'
      ? !!(local && (local.warranty !== null && local.warranty !== undefined || local.payer_profile_id || (local.special_rate !== null && local.special_rate !== undefined)))
      : !!(local && (
        (local.warranty !== null && local.warranty !== undefined && local.warranty !== inhWarranty)
        || (local.payer_profile_id && local.payer_profile_id !== inhPayer?.id)
        || (local.special_rate !== null && local.special_rate !== undefined && local.special_rate !== inhSpecial)
      ));

    return {
      scope_kind: scopeKind,
      scope_id: scopeId,
      job_id: jobRow.id,
      task_id: taskRow?.id || null,
      work_id: workRow?.id || null,
      circle_id: circleRow?.id || null,
      warranty: effWarranty,
      payer_profile_id: effPayer?.id || null,
      payer_name: effPayer?.name || null,
      materials_at_cost: !!effPayer?.materials_at_cost,
      special_rate: effSpecial,
      effective_work_rate: Math.round(Number(effWorkRate || 0) * 100) / 100,
      km_rate: Math.round(Number(effSpecial != null && scopeKind === 'circle' ? effSpecial : (effPayer?.km_rate ?? 0)) * 100) / 100,
      day_rate: Math.round(Number(effPayer?.day_rate ?? 0) * 100) / 100,
      night_rate: Math.round(Number(effPayer?.night_rate ?? 0) * 100) / 100,
      origin_label: originLabel,
      is_overridden: isOverridden,
      local: local
        ? {
          warranty: local.warranty ?? null,
          payer_profile_id: local.payer_profile_id ?? null,
          special_rate: local.special_rate ?? null,
          reason: local.reason || '',
          revision: local.revision,
        }
        : { warranty: null, payer_profile_id: null, special_rate: null, reason: '', revision: 0 },
      inherited: {
        warranty: inhWarranty,
        payer_profile_id: inhPayer?.id || null,
        payer_name: inhPayer?.name || null,
        special_rate: inhSpecial,
      },
    };
  };
  const resolveMockTerms = (scopeKind, scopeId) => {
    const resolved = resolveMockTermsRaw(scopeKind, scopeId);
    if (!resolved) return null;
    const hideMoney = role === 'engineer';
    const jobRow = tables.jobs.find(j => j.id === resolved.job_id);
    const taskRow = resolved.task_id ? tables.service_orders.find(o => o.id === resolved.task_id) : null;
    const workRow = resolved.work_id ? finTaskWorks.find(w => w.id === resolved.work_id) : null;
    const circleRow = resolved.circle_id ? finTripCircles.find(c => c.id === resolved.circle_id) : null;
    const editable = role === 'admin' && (
      scopeKind === 'job' ? jobRow?.status !== 'cancelled'
      : scopeKind === 'work' ? (taskRow?.status !== 'cancelled' && workRow?.status !== 'done')
      : scopeKind === 'circle' ? (taskRow?.status !== 'cancelled' && circleRow?.state === 'draft')
      : taskRow?.status !== 'cancelled'
    );
    const exceptions = [];
    if (scopeKind === 'job') {
      for (const ord of tables.service_orders.filter(o => o.job_id === scopeId)) {
        const child = resolveMockTermsRaw('task', ord.id);
        if (child?.is_overridden) {
          exceptions.push({
            scope_kind: 'task',
            scope_id: ord.id,
            label: 'Задание ' + mockCode('TSK', ord.number),
            warranty: child.warranty,
            payer_name: child.payer_name,
          });
        }
      }
    } else if (scopeKind === 'task') {
      for (const w of finTaskWorks.filter(x => x.task_id === scopeId)) {
        const child = resolveMockTermsRaw('work', w.id);
        if (child?.is_overridden) {
          exceptions.push({
            scope_kind: 'work',
            scope_id: w.id,
            label: w.title,
            warranty: child.warranty,
            payer_name: child.payer_name,
          });
        }
      }
    }
    const activeProfiles = finProfiles
      .filter(p => p.active !== false)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(p => hideMoney ? { id: p.id, name: p.name } : structuredClone(p));
    const view = hideMoney
      ? {
        ...resolved,
        special_rate: null,
        effective_work_rate: null,
        local: { ...resolved.local, special_rate: null },
        inherited: { ...resolved.inherited, special_rate: null },
      }
      : resolved;
    return {
      ...view,
      currency: settings.currency || 'грн',
      editable,
      hide_money: hideMoney,
      profiles: activeProfiles,
      exceptions,
    };
  };

  const audit = (window.__visualQA = {
    folderWrites: [],
    reads: [],
    queryErrors: [],
    blockedWrites: [],
    directoryWrites: [],
    scheduleWrites: [],
    financeWrites: [],
    entityWrites: [],
    entityResults: structuredClone(resultEvents),
    ready: true,
  });
  const reject = (name) => {
    audit.blockedWrites.push(name);
    return {
      data: null,
      error: { message: "Visual QA: writes disabled", code: "QA_READ_ONLY" },
    };
  };
  // Комментарий GPS-записи со снимками: превью в ленте по подписанным ссылкам хранилища.
  if(commentPhotos){
    tables.gps_record_comments=[{id:'gps-comment-photos',trip_id:trip,author_id:manager,created_at:'2026-10-05T16:40:00Z',body:'Фото щитка на объекте'}];
    tables.comment_attachments=[
      {id:'att-a',comment_kind:'gps',comment_id:'gps-comment-photos',path:'gps/gps-comment-photos/a.jpg',name:'щиток.jpg',size:182000,mime:'image/jpeg'},
      {id:'att-b',comment_kind:'gps',comment_id:'gps-comment-photos',path:'gps/gps-comment-photos/b.png',name:'табличка.png',size:96000,mime:'image/png'},
      {id:'att-c',comment_kind:'gps',comment_id:'gps-comment-photos',path:'gps/gps-comment-photos/c.pdf',name:'акт.pdf',size:240000,mime:'application/pdf'}];
  }
  const commentPhoto=path=>'data:image/svg+xml,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="${path.endsWith('.png')?'#5b7f95':'#8a7a4f'}"/><circle cx="160" cy="120" r="48" fill="#e8e1cf"/></svg>`);
  if (role !== "engineer") people[0].role = role;
  const session = {
    user: {
      id: role === "engineer" ? engineer : manager,
      email: role + "@example.invalid",
    },
  };
  tables.notification_inbox=[
    {id:'event:demo-1',recipient_id:session.user.id,entity_kind:'trip',entity_id:trip,title:'Выезд требует внимания',body:'Изменена дата начала выезда. Проверьте план и маршрут.',created_at:stamp,source:'event',read_at:null},
    {id:'event:demo-2',recipient_id:session.user.id,entity_kind:'order',entity_id:order,title:'Изменение задания',body:'Обновлены сроки выполнения задания и состав команды. Подробности доступны в карточке.',created_at:'2026-10-04T16:00:00Z',source:'event',read_at:null},
    {id:'push:demo-3',recipient_id:session.user.id,entity_kind:'trip',entity_id:trip,title:'Выезд сегодня',body:'Отправлено напоминание на 05.10.2026.',created_at:'2026-10-04T12:00:00Z',source:'push',read_at:stamp},
    {id:'event:foreign',recipient_id:other,entity_kind:'job',entity_id:job,title:'Чужое уведомление',body:'Не показывать',created_at:stamp,source:'event',read_at:null},
  ].map(n=>({...n,search_text:n.title+' '+n.body}));
  const unassignedID='60000000-0000-4000-8000-000000000001';
  const unknownVehicle=tables.vehicles[0]?.id||'vehicle-a';
  // Корзина: по одной удалённой заявке и выезду рядом с живыми записями.
  if(trashJourney){
    const job0=tables.jobs.find(j=>!j.deleted_at),trip0=tables.trips.find(t=>!t.deleted_at);
    if(job0)tables.jobs.push({...structuredClone(job0),id:'90000000-0000-4000-8000-000000000001',number:97,deleted_at:'2026-10-05T10:00:00Z'});
    if(trip0)tables.trips.push({...structuredClone(trip0),id:'90000000-0000-4000-8000-000000000002',number:41,deleted_at:'2026-10-05T12:30:00Z'});
  }
  tables.unassigned_tracks=unassignedJourney?[{id:unassignedID,vehicle_id:unknownVehicle,started_at:'2026-10-04T07:00:00Z',last_ts:'2026-10-04T09:00:00Z',ended_at:'2026-10-04T09:00:00Z',state:role==='engineer'?'charged':'review',revision:0,review_note:'Историческая поездка: проверь границы и пробег',engineer_id:engineer,resolution:{cost:1500,km:120,rate:12.5,currency:'грн',reason:'Подтверждённая личная поездка'}}]:[];
  if(unassignedJourney&&unassignedCount>1)tables.unassigned_tracks=Array.from({length:unassignedCount},(_,i)=>({...tables.unassigned_tracks[0],started_at:new Date(Date.UTC(2026,9,4+i,7)).toISOString(),last_ts:new Date(Date.UTC(2026,9,4+i,9)).toISOString(),ended_at:new Date(Date.UTC(2026,9,4+i,9)).toISOString(),id:i?`40000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`:unassignedID}));
  tables.vehicle_telemetry_archive=unassignedJourney?[{vehicle_id:unknownVehicle,trip_id:null,ts:'2026-10-04T07:00:00Z',lat:49.99,lng:36.23},{vehicle_id:unknownVehicle,trip_id:null,ts:'2026-10-04T07:01:00Z',lat:50.01,lng:36.25},{vehicle_id:unknownVehicle,trip_id:null,ts:'2026-10-04T09:00:00Z',lat:49.99,lng:36.23}]:[];
  tables.unassigned_track_events=[];
  const supplementAccounting=unassignedJourney==='supplement-accounting';
  const supplementalJourney=unassignedJourney==='supplement'||supplementAccounting;
  const sourceRoadJourney=unassignedJourney==='road-draft';
  const replaceJourney=unassignedJourney==='replace';
  const sourceStopJourney=unassignedJourney==='stop-draft'||supplementalJourney||sourceRoadJourney||replaceJourney;
  const sourceStopPoints=sourceStopJourney?['07:00','07:04','07:08','07:12'].map(time=>({
    vehicle_id:unknownVehicle,trip_id:null,ts:'2026-10-04T'+time+':00Z',status:'idle',lat:client.lat,lng:client.lng
  })):null;
  tables.gps_record_stop_drafts=sourceStopJourney?JSON.parse(localStorage.getItem('qa:source-stop-drafts')||'[]'):[];
  tables.gps_manual_visit_drafts=sourceStopJourney?JSON.parse(localStorage.getItem('qa:source-manual-visits')||'[]'):[];
  tables.gps_road_cut_drafts=sourceRoadJourney?JSON.parse(localStorage.getItem('qa:source-road-cuts')||'[]'):[];
  if(sourceStopJourney)tables.vehicle_telemetry_archive=sourceStopPoints;
  if(supplementalJourney)Object.assign(ride,{status:'done',fact_km:321,started_at:'2026-10-04T07:00:00Z',finished_at:'2026-10-04T13:00:00Z'});
  const supplementalPoints=supplementAccounting?Array.from({length:4},(_,i)=>({trip_id:trip,vehicle_id:unknownVehicle,
    ts:'2026-10-04T07:0'+i*2+':00Z',lat:client.lat,lng:client.lng+i*.001,status:'moving'})):[];
  if(supplementAccounting){
    ride.status='finished';ride.route_stops=[];ride.fact_km=12;ride.fact_km_source='odometer';
    settings.ors_proxy='https://anqfbljgfimoaziztdxe.supabase.co/functions/v1/ors';
    tables.vehicle_positions=[supplementalPoints[0],supplementalPoints[3]];
    audit.supplementWrites=[];
  }
  if(financeJourney){
    task.service_order_items=[
      {...item,id:'50000000-0000-4000-8000-000000000001',legacy_job_work_id:'60000000-0000-4000-8000-000000000001',approved_at:stamp,financial_revenue_snapshot:7500,financial_cost_snapshot:4500,created_at:stamp,legacy_snapshot:{title:'Историческая работа'}},
      {...item,id:'50000000-0000-4000-8000-000000000002',kind:'material',legacy_job_part_id:'60000000-0000-4000-8000-000000000002',work_catalog_id:null,title:'Историческая запчасть',unit:'шт',planned_qty:1,sku_snapshot:'OLD',unit_price_snapshot:300,unit_cost_snapshot:100,approved_at:stamp,created_at:stamp,legacy_snapshot:{}},
      {...item,id:'50000000-0000-4000-8000-000000000003',kind:'material',work_catalog_id:null,title:'Редактируемая запчасть',unit:'шт',planned_qty:1,sku_snapshot:'NEW',unit_price_snapshot:50,unit_cost_snapshot:20,approved_at:null,created_at:'2026-10-06T07:00:00Z',legacy_snapshot:{request_finance_generation:1,created_by:manager}},
    ];
    request.service_orders=[task];
    audit.financeRows=structuredClone(task.service_order_items);
  }
  if(managerJourney?.routeBuilder==='active'){
    Object.assign(ride,{status:'in_progress',started_at:'2026-10-05T12:00:00Z'});
    tables.vehicle_positions=[{trip_id:trip,vehicle_id:ride.vehicle_id,lat:49.98,lng:36.22,ts:'2026-10-05T16:58:00Z'}];
  }
  if(presenceRecoveryJourney){
    const point=(km,min)=>({trip_id:trip,vehicle_id:ride.vehicle_id,lat:client.lat,lng:client.lng+(km-100)/(111.32*Math.cos(client.lat*Math.PI/180)),ts:new Date(Date.UTC(2026,9,5,7,min)).toISOString()});
    tables.vehicle_positions=[point(0,-1),point(1,0),...Array.from({length:181},(_,i)=>point(100,360+i))];
    if(presenceRecoveryJourney==='unbound'){tables.vehicle_positions=[point(0,-1),{...point(1,0),status:'idle'}, {...point(26,137),status:'moving'},point(27,138)];const finish=tables.vehicle_positions.at(-1);ride.route_stops.push({type:'end',name:'Финиш',lat:finish.lat,lng:finish.lng});}
    Object.assign(ride.route_stops[0],{lat:tables.vehicle_positions[0].lat,lng:tables.vehicle_positions[0].lng});
    Object.assign(ride,{status:'finished',started_at:tables.vehicle_positions[0].ts,finished_at:tables.vehicle_positions.at(-1).ts});
    stays.splice(0,stays.length);tables.trip_stays=stays;
    settings.ors_proxy='https://anqfbljgfimoaziztdxe.supabase.co/functions/v1/ors';
    session.access_token='synthetic-token';audit.recoveryWrites=[];
    if(role==='engineer'){
      const p=tables.vehicle_positions,a=p[1],b=p[2],end=p.at(-1),from=new Date(Date.parse(b.ts)-180*60000).toISOString();
      stays.push({id:'recovery-0',trip_id:trip,job_id:job,lat:b.lat,lng:b.lng,stay_from:from,stay_to:end.ts,status:'detected',crew_ids:[engineer],crew_source:'snapshot',minutes_raw:180,minutes_mgr:null,recovery_acceptance:{},presence_evidence:{version:1,gps_intervals:[{from:b.ts,to:end.ts}],recovery_parts:[{key:'arrival',from,to:b.ts,minutes:180,side:'before',gap_from:a.ts,gap_to:b.ts}]}});
    }
  }

  if(unifiedJournalJourney){tables.vehicles.push({id:'vehicle-empty',name:'Автомобиль без поездок',plate:'TEST',deleted_at:null});
    audit.recoveryWrites=[];
    Object.assign(ride,{status:'finished',started_at:'2026-10-05T05:12:00Z',finished_at:'2026-10-05T14:46:00Z'});
    const span=(from,to)=>({from:'2026-10-05T'+from+':00Z',to:'2026-10-05T'+to+':00Z'});
    const base={trip_id:trip,job_id:job,crew_ids:[engineer,other],crew_source:'snapshot',lat:client.lat,lng:client.lng,minutes_raw:60,note:null};
    stays.splice(0,stays.length,...[
      {...base,id:'journal-stay-1',stay_from:span('05:28','05:46').from,stay_to:span('05:28','05:46').to,minutes_raw:18,minutes_mgr:18,status:'approved'},
      {...base,id:'journal-stay-2',stay_from:span('06:30','07:20').from,stay_to:span('06:30','07:20').to,minutes_raw:50,minutes_mgr:50,status:'approved'},
      {...base,id:'journal-stay-3',stay_from:span('08:20','12:20').from,stay_to:span('08:20','12:20').to,minutes_raw:180,minutes_mgr:null,status:'detected',presence_evidence:{gps_intervals:unifiedJournalJourney==='hypothesis'?[]:[span('08:20','11:20')],recovery_parts:[{key:'restored-1',...span(unifiedJournalJourney==='hypothesis'?'08:20':'11:20','12:20'),minutes:unifiedJournalJourney==='hypothesis'?240:60,side:'after'}]}},
      {...base,id:'journal-stay-4',job_id:null,crew_ids:[],stay_from:span('13:05','13:28').from,stay_to:span('13:05','13:28').to,minutes_mgr:23,status:'rejected',note:'Остановка в пути'},
      {...base,id:'journal-stay-5',job_id:null,crew_ids:[],stay_from:span('13:50','14:10').from,stay_to:span('13:50','14:10').to,minutes_mgr:20,status:'rejected',note:'Остановка в пути'}
    ]);tables.trip_stays=stays;
    const second={...task,seed_request_id:null,id:'journal-second-task',number:472,title:'Настройка сети'};tables.service_orders.push(second);tables.trip_service_orders.push({trip_id:trip,order_id:second.id,service_orders:second});
    tables.trip_stay_task_allocations=[{stay_id:'journal-stay-3',service_order_id:task.id,share:.5},{stay_id:'journal-stay-3',service_order_id:second.id,share:.3}];
    if(stage6AcceptJourney){
      const s3=stays.find(x=>x.id==='journal-stay-3');
      Object.assign(s3,{status:'approved',minutes_mgr:180,presence_evidence:null});
      const missing=stage6AcceptJourney==='missing';
      ride.fact_km=missing?null:87.4;
      ride.fact_km_source=missing?null:'track';
    }
    const segments=[{kind:'track',km:74.2,fromTs:ride.started_at,toTs:'2026-10-05T07:50:00Z',line:[[36.2,49.98],[36.23,49.99],[36.25,50.01]],fromPt:{lat:49.98,lng:36.2},toPt:{lat:50.01,lng:36.25}},{kind:'road',km:13.2,fromTs:'2026-10-05T07:50:00Z',toTs:'2026-10-05T08:20:00Z',line:[[36.25,50.01],[36.24,50.015],[36.23,50.01]],fromPt:{lat:50.01,lng:36.25},toPt:{lat:50.01,lng:36.23}}];
    tables.trip_tracks.push({trip_id:trip,km:87.4,updated_at:stamp,data:{trackKm:74.2,roadKm:13.2,segments,presence:{source_to:ride.finished_at,motion_intervals:[{...span('07:50','08:20'),source:'ors'}]}}});
  }
  const suggestedReturn=ride.finished_at;
  if(stage6AcceptJourney==='late')ride.finished_at='2026-10-08T01:30:00Z';
  const tripPeriod=(tripId,local)=>{
    if(local==='auto')local=null;
    if(!stage6AcceptJourney||tripId!==ride.id)return null;
    const posted=globalThis.__finStage6?.settlements.get(tripId)?.period;
    if(posted)return posted;
    return {timezone:'Europe/Kyiv',started_at:ride.started_at,recorded_at:ride.finished_at,
      earliest_at:'2026-10-05T14:42:00Z',suggested_at:suggestedReturn,
      returned_at:local?local+':00+03:00':suggestedReturn,source:local?'manual':'gps'};
  };
  if(unifiedJournalJourney==='automatic'){
    stays.splice(0,2);
    Object.assign(ride,{fact_km:87.4,fact_km_source:'track'});
    tables.trip_service_orders=tables.trip_service_orders.filter(r=>r.order_id!=='journal-second-task');
    for(const s of stays.slice(1))Object.assign(s,{status:'detected',minutes_mgr:null});
    tables.trip_tracks.at(-1).data.presence.quality={accepted:156,rejected:3,coverage:.42,recovered:1,unresolved:1};
  }
  if(['gps-edit','gps-gap'].includes(unifiedJournalJourney)){
    settings.ors_proxy='https://anqfbljgfimoaziztdxe.supabase.co/functions/v1/ors';
    const ts=h=>'2026-10-05T'+h+':00Z';
    const stop=stays[2],track=tables.trip_tracks.find(t=>t.trip_id===trip);
    Object.assign(stop.presence_evidence.recovery_parts[0],{gap_from:ts('11:20'),gap_to:ts('13:05')});
    Object.assign(ride,{fact_km:300.4,fact_km_source:'track'});
    const point={lat:50.01,lng:36.23},end={lat:50.03,lng:36.23};
    const segments=[{kind:'track',km:77.53,fromTs:ride.started_at,toTs:ts('07:50'),
      fromPt:{lat:49.98,lng:36.2},toPt:end,line:[[36.2,49.98],[36.25,50.02],[36.23,50.03]]},
      {kind:'track',km:3.87,fromTs:ts('11:15'),toTs:ts('11:20'),fromPt:end,toPt:point,
       line:[[36.23,50.03],[36.24,50.015],[36.23,50.01]]},
      {kind:'road',km:219,fromTs:ts('12:20'),toTs:ts('13:05'),gapFromTs:ts('11:20'),gapToTs:ts('13:05'),
       fromPt:point,toPt:end,line:[[36.23,50.01],[36.11,49.73],[36.61,49.8],[36.23,50.03]]}];
    Object.assign(track,{km:300.4,data:{km:300.4,trackKm:81.4,roadKm:219,lineKm:0,segments,
      presence:{version:1,usable:true,source_to:ride.finished_at,motion_intervals:[{source:'ors',from:ts('12:20'),to:ts('13:05')}]}}});
    if(unifiedJournalJourney==='gps-gap'){
      const ts=h=>'2026-10-05T'+h+'Z';
      const leg=(kind,km,a,b)=>({kind,km,fromTs:ts(a),toTs:ts(b),fromPt:point,toPt:end,line:[[36.23,50.01],[36.23,50.03]]});
      segments.splice(0,segments.length,leg('road',1.7054,'07:00:07.700','07:05:39'),
        leg('track',.404,'07:05:39','07:07:52'),leg('road',.0674,'13:50:36','13:56:11'));
      Object.assign(segments[0],{gps_original:structuredClone(segments[0]),gps_mode:'route',gps_checked:true});
      stays.splice(0,stays.length);
      Object.assign(ride,{started_at:segments[0].fromTs,finished_at:segments[2].toTs,fact_km:2.18});
      track.km=2.18;
      Object.assign(track.data,{km:2.18,trackKm:.404,roadKm:1.7728});
      Object.assign(track.data.presence,{source_to:ride.finished_at,motion_intervals:segments.map(s=>({from:s.fromTs,to:s.toTs,source:s.kind==='track'?'gps':'ors'}))});
    }
    audit.editFixture={track,stop,ride};
  }
  if(unifiedJournalJourney==='long'){
    const baseTime=Date.parse('2026-10-05T04:00Z'),iso=m=>new Date(baseTime+m*60000).toISOString();ride.started_at=iso(0);ride.finished_at=iso(6000);
    const base=stays[2];stays.splice(0,stays.length,...Array.from({length:29},(_,i)=>({...base,id:'long-stay-'+i,stay_from:iso(i*200+20),stay_to:iso(i*200+50),minutes_raw:30,minutes_mgr:null,status:'detected',presence_evidence:null})));
    const segments=Array.from({length:2200},(_,i)=>({kind:'track',km:.1,fromTs:iso(i*2),toTs:iso(i*2+2),line:[[36.2+i*.00001,49.98],[36.2+(i+1)*.00001,49.98001]]}));
    const saved=tables.trip_tracks.find(t=>t.trip_id===trip);saved.data={trackKm:220,roadKm:0,segments,presence:{source_to:ride.finished_at,motion_intervals:segments.map(s=>({from:s.fromTs,to:s.toTs,source:'gps'}))}};
    history.splice(0,history.length,...Array.from({length:100},(_,i)=>({id:'long-history-'+i,revision:i,recorded_at:iso(i),actor_id:manager,reason:'Синтетическое изменение '+i,snapshot:{stays:stays.map(s=>({...s,note:'x'.repeat(1500)}))}})));
  }
  const managerState=()=>({request:{due_date:request.due_date,status:request.status,engineer_ids:[...(request.engineer_ids||[])]},order:{status:task.status,date_from:task.date_from,date_to:task.date_to,engineer_ids:[...task.engineer_ids],lead_engineer:task.lead_engineer,revision:task.revision,items:task.service_order_items.map(i=>({id:i.id,done_qty:i.done_qty,planned_qty:i.planned_qty}))},trip:{date_from:ride.date_from,date_to:ride.date_to,engineer_ids:[...ride.engineer_ids]}});
  if(managerJourney){for(const row of task.service_order_items)if(row.kind==='material'&&!row.stock_catalog_id)row.stock_catalog_id='stock-a';task.status=typeof managerJourney==='string'?managerJourney:managerJourney.stage||'assigned';audit.managerWrites=[];audit.managerState=managerState();}
  const visitJourney=managerJourney?.tripResultJourney;
  const standaloneWorkPlan=managerJourney?.standaloneWorkPlan;
  const visitWork=task.service_order_items.find(row=>row.kind==='work');
  const visitPart=task.service_order_items.find(row=>row.kind==='material');
  // Payers are tariff profiles, as in production settings.
  const paymentProfiles=[{id:'tp-client',name:'Клиент',def_paid:true,def_warranty:false,work_paid:{rate:1250},road:{km_rate:20}},
    {id:'tp-factory',name:'DLight · Производство',def_paid:false,def_warranty:true,work_warr:{rate:600},road:{km_rate:12}},
    {id:'tp-service',name:'DLight · Отдел сервиса',def_paid:false,def_warranty:false,work_paid:{rate:900},work_warr:{rate:500}}];
  const paymentTerms=new Map();
  const termsKey=(scope,id,subject='')=>[scope,id,subject].join('/');
  const savedTerms=(scope,id,subject)=>paymentTerms.get(termsKey(scope,id,subject))||{};
  const paymentJob={id:job,title:client.name};
  const secondPaymentJob={id:'10000000-0000-4000-8000-000000000099',title:'Демо · второй заказчик',local:{}};
  const paymentRequest=()=>({...paymentJob,local:savedTerms('job',job)});
  const paymentOrder=()=>({id:order,number:task.number,title:task.title,job:paymentRequest(),local:savedTerms('order',order),
    works:task.service_order_items.filter(row=>row.kind==='work').map(row=>({id:row.id,title:row.title,tariff_profile:row.tariff_profile??null,billable:row.billable??true,local:savedTerms('work',order,row.id)}))});
  const paymentTrip=()=>({id:trip,title:ride.vehicle_label,local:savedTerms('trip',trip),jobs:[paymentRequest(),secondPaymentJob]});
  if(managerJourney?.paymentJourney)audit.paymentWrites=[];
  const roadJourney=managerJourney?.roadJourney||sourceRoadJourney;
  const roadSource=[ride.workbench_revision,stamp];
  const roads=[
    {id:'start~journal-stay-1',base_id:'start~journal-stay-1',title:'Начало записи → Демо · объект',start_at:'2026-10-05T05:12:00Z',end_at:'2026-10-05T05:28:00Z',
      km:20,measured_km:20,request_id:job,returning:false,shares:{[job]:20},manual:false,local:{},rates:{}},
    {id:'journal-stay-5~finish',base_id:'journal-stay-5~finish',title:'Возврат в депо',start_at:'2026-10-05T14:10:00Z',end_at:'2026-10-05T14:46:00Z',
      km:null,measured_km:10,request_id:null,returning:true,shares:{},manual:false,local:{},rates:{}},
  ];
  if(sourceRoadJourney){
    Object.assign(roads[0],{start_at:'2026-10-04T07:12:00Z',end_at:'2026-10-04T09:00:00Z'});
    roads.splice(1);
  }
  let roadRevision=0;
  const roadModel=()=>({scope:'trip',item:paymentTrip(),sections:roads,revision:roadRevision,source:roadSource,editable:role!=='engineer',tariffs:{
    tariffs:{km:15},costs:{km:8},tariff_profiles:paymentProfiles},profiles:paymentProfiles.map(({id,name,def_paid,def_warranty})=>({id,name,def_paid,def_warranty}))});
  if(roadJourney){ride.fact_km=35;audit.roadWrites=[];}
  const scopedFinanceJourney=managerJourney?.scopedFinanceJourney;
  const financeAdjustments=new Map();
  const financeLocal=(scope,id,subject)=>financeAdjustments.get(termsKey(scope,id,subject))||{};
  const scopedFinance=(scope,id)=>({scope,id,editable:true,currency:'грн',pricing:{profiles:[],tariffs:{}},
    lines:[
      {id:visitWork.id,order_id:order,number:task.number,order_title:task.title,title:visitWork.title,kind:'work',
       plan_qty:2,fact_qty:1,accepted_qty:1,fact_hours:3,snapshot_qty:2,plan_hours:5,base_revenue:500,base_cost:150,hour_cost:150,
       billable:true,hourly:true,terms:{},rates:financeLocal('work',order,visitWork.id),editable:true},
      {id:visitPart.id,order_id:order,number:task.number,title:visitPart.title,kind:'material',
       plan_qty:2,fact_qty:1,base_revenue:50,base_cost:10,editable:false}
    ],extra_parts_cost:15,
    trips:[{id:trip,title:ride.vehicle_label,whole:scope==='trip',request_id:job,lower:0,upper:1,
      plan_km:20,plan_revenue:400,plan_cost:160,plan_editable:true,
      plan_legs:[{id:'base-to-site',title:'База → Объект',km:8,rates:financeLocal('road_plan',trip,'base-to-site')},
        {id:'site-to-base',title:'Объект → База',km:12,rates:financeLocal('road_plan',trip,'site-to-base')}],
      fact_km:20,approved_cost:160,road:{...roadModel(),sections:[roads[0]]}}],
    corrections:Object.fromEntries(['plan:revenue','plan:cost','fact:revenue','fact:cost'].map(key=>[key,financeLocal(scope,id,key)]).filter(([,value])=>Object.keys(value).length))});
  if(scopedFinanceJourney)audit.scopedFinanceWrites=[];
  const visitPayload={items:task.service_order_items.map(row=>({id:row.id,qty:row===visitWork?3:0,
    hours:row===visitWork?2:0,note:row===visitWork?'Осталась проверка':''})),hours:2,reason:'',correction:''};
  const visit={id:trip,date_from:ride.date_from,date_to:ride.date_to,label:'Сервисный автомобиль',status:'done',
    revision:4,linked:true,presence:{confirmed:true,base:2,used:0,available:2},state:null,event:null,latest:null,versions:[]};
  if(visitJourney){
    ride.status='done';ride.workbench_revision=visit.revision;
    visitWork.planned_labor_hours=null;
    if(visitJourney==='multiple'){
      activeTask.trip_service_orders=[{trip_id:trip,trips:ride}];
      const otherRequest={...request,id:secondPaymentJob.id,clients:{...client,name:secondPaymentJob.title}};
      const otherTask={...task,id:'20000000-0000-4000-8000-000000000099',number:199,title:'Работы по другой заявке',job_id:otherRequest.id,
        seed_request_id:null,service_order_jobs:[],service_order_items:[]};
      tables.jobs.push(otherRequest);
      tables.service_orders.push(otherTask);
      for(const linked of [activeTask,otherTask])tables.trip_service_orders.push({trip_id:trip,order_id:linked.id,service_orders:linked,trips:ride});
    }
    if(visitJourney==='manager')Object.assign(visit,{state:'submitted',latest:visitPayload,submitted_revision:4,
      event:'00000000-0000-4000-8000-000000000091'});
    audit.visitWrites=[];audit.workPlanWrites=[];
    if(visitJourney==='parts'){
      const assignment=JSON.parse(sessionStorage.getItem('qa:work-part-assignment')||'null');
      visitPart.parent_work_id=assignment?.work??null;
      if(assignment)task.revision=assignment.revision;
      audit.workPartWrites=[];
    }
  }
  // Work without a trip: sessions report through the same result versions as trips.
  const sessionJourney=managerJourney?.sessionJourney;
  const sessions=[];
  if(sessionJourney){
    task.trip_service_orders=[];
    tables.trip_service_orders=tables.trip_service_orders.filter(link=>link.order_id!==task.id);
    visitWork.planned_labor_hours=null;
    audit.sessionWrites=[];audit.visitWrites=[];
    if(sessionJourney==='submitted')sessions.push({id:'50000000-0000-4000-8000-000000000001',date_from:'2026-10-05',date_to:'2026-10-05',
      label:'Работа без поездки',status:'finished',revision:1,linked:true,standalone:true,basis:'Работали в мастерской',hours:2,created_by:engineer,
      presence:{confirmed:true,no_work:false,base:2,used:0,available:2},state:'submitted',latest:structuredClone(visitPayload),submitted_revision:1,
      event:'00000000-0000-4000-8000-000000000092',versions:[]});
  }
  const uploadedWorkPhotos=new Map();
  if(visitJourney==='photos'){audit.workPhotoUploads=[];audit.workPhotoDownloads=[];audit.workPhotoAttempts=[];}
  if(standaloneWorkPlan){
    task.trip_service_orders=[];
    tables.trip_service_orders=tables.trip_service_orders.filter(link=>link.order_id!==task.id);
    visitWork.planned_labor_hours=null;
    if(standaloneWorkPlan==='parts')visitPart.parent_work_id=visitWork.id;
    audit.workPlanWrites=[];
    audit.entityWrites=[];
  }
  const plannerGroups=[
    {source_key:'road:'+trip+':0',kind:'road',trip_id:trip,order_id:null,people:[engineer,other],route_key:'49.98,36.2>'+client.lat+','+client.lng,parts:[{id:'road-first',date:'2026-10-05',start:7,end:9,offset:0}]},
    {source_key:'work:'+order+':'+trip,kind:'work',trip_id:trip,order_id:order,people:[engineer,other],parts:[{id:'work-first',date:'2026-10-05',start:9,end:15,offset:0}]},
    {source_key:'road:'+trip+':1',kind:'road',trip_id:trip,order_id:null,people:[engineer,other],route_key:client.lat+','+client.lng+'>49.98,36.2',parts:[{id:'road-last',date:'2026-10-05',start:15,end:17,offset:0}]}
  ].filter(g=>canonicalPlanner!=='carryover'||g.kind==='work').map(g=>canonicalPlanner==='carryover'?{...g,parts:[{id:'work-first',date:'2026-10-05',start:12,end:17,offset:0}]}:g).map(g=>({...g,revision:0,order_revision:g.order_id?task.revision:null,trip_revision:ride.workbench_revision,manual:false,stale:false,basis:'synthetic',auto_parts:structuredClone(g.parts),auto_people:[...g.people]}));
  if(canonicalPlanner==='conflicts'){
    // Overflow past the task end date and a route-order booking on the next day.
    task.date_from='2026-10-05';task.date_to='2026-10-05';
    const work=plannerGroups.find(g=>g.kind==='work');work.parts=[{id:'work-first',date:'2026-10-05',start:9,end:15,offset:0},{id:'work-late',date:'2026-10-06',start:7,end:9,offset:6}];work.auto_parts=structuredClone(work.parts);
    plannerGroups.push({...structuredClone(work),source_key:'work:'+order+':booking',booking:true,conflict:'order',parts:[{id:'booking',date:'2026-10-06',start:11,end:14,offset:0}],auto_parts:[{id:'booking',date:'2026-10-06',start:11,end:14,offset:0}]});
  }
  if(canonicalPlanner==='transfer'){
    // Этап 3б: работа на два дня командой Анна + Иван; Олег — инженер вне команды задания (ему часть не передаётся).
    task.date_to='2026-10-07';
    const work=plannerGroups.find(g=>g.kind==='work'),back=plannerGroups.find(g=>g.source_key==='road:'+trip+':1');
    work.parts=[{id:'work-first',date:'2026-10-05',start:9,end:15,offset:0},{id:'work-next',date:'2026-10-06',start:9,end:12,offset:6}];work.auto_parts=structuredClone(work.parts);
    back.parts=[{id:'road-last',date:'2026-10-06',start:12,end:14,offset:0}];back.auto_parts=structuredClone(back.parts);
  }
  if(canonicalPlanner==='resources'){
    // The same engineers are booked by a standalone block in the middle of the trip work.
    const work=plannerGroups.find(g=>g.kind==='work');
    for(const g of plannerGroups)if(g.kind==='road')g.route_stale=true;
    plannerGroups.push({...structuredClone(work),source_key:'work:'+order+':base',trip_id:null,parts:[{id:'busy',date:'2026-10-05',start:11,end:13,offset:0}],auto_parts:[{id:'busy',date:'2026-10-05',start:11,end:13,offset:0}]});
  }
  if(canonicalPlanner==='stale'){
    // Manual moves that no longer match the trip: the task left one stop and the route was rebuilt.
    for(const g of plannerGroups){g.manual=true;g.stale=true;g.parts=g.parts.map(p=>({...p,start:p.start+1,end:p.end+1}));}
  }
  if(canonicalPlanner==='progress'){
    // The whole trip was planned for last week and is still not started; one stop lost its task.
    for(const g of plannerGroups){g.parts=g.parts.map(p=>({...p,date:'2026-10-02'}));g.auto_parts=structuredClone(g.parts);if(g.kind==='road')g.route_stale=true;}
  }
  if(canonicalPlanner==='finishing'){
    // П. 2 плана: выезд №58 идёт, №101 в работе, №114 привязано, но не начато — так завершают выезд.
    Object.assign(ride,{status:'in_progress',started_at:'2026-10-05T04:00:00Z'});task.status='in_progress';
    const pending='20000000-0000-4000-8000-000000000114';
    tables.service_orders.push({...structuredClone(task),id:pending,number:114,title:'Поверка счётчика воды',status:'assigned',revision:1,lead_engineer:engineer,engineer_ids:[engineer],trip_service_orders:[],service_order_items:[]});
    tables.trip_service_orders.push({trip_id:trip,order_id:pending,ordinal:1,service_orders:tables.service_orders.at(-1),trips:ride});
    audit.tripFinish=[];
  }
  if(canonicalPlanner==='edges'){
    // П. 1–2 плана: у выезда №58 нет экипажа — сервер поставил его по команде заданий; №114 привязано к выезду,
    // но его точки нет в маршруте — работа стоит перед обратной дорогой; №115 — черновик в выезде №59,
    // завершённом 01.10: сервер ещё отдаёт его в просроченных, а клиент показывает «Результат не внесён».
    Object.assign(ride,{lead_engineer:null,engineer_ids:[]});
    const work=plannerGroups.find(g=>g.kind==='work'),back=plannerGroups.find(g=>g.source_key==='road:'+trip+':1');
    work.parts=[{id:'work-first',date:'2026-10-05',start:9,end:13,offset:0}];work.auto_parts=structuredClone(work.parts);
    const offTask='20000000-0000-4000-8000-000000000114',doneTask='20000000-0000-4000-8000-000000000115',doneTrip=trip.slice(0,-1)+'9';
    tables.service_orders.push({...structuredClone(task),id:offTask,number:114,title:'Поверка счётчика воды',status:'assigned',revision:1,lead_engineer:engineer,engineer_ids:[engineer],trip_service_orders:[],service_order_items:[]});
    tables.trip_service_orders.push({trip_id:trip,order_id:offTask,service_orders:tables.service_orders.at(-1),trips:ride});
    const offParts=[{id:'off-route',date:'2026-10-05',start:13,end:15,offset:0}];
    plannerGroups.splice(plannerGroups.indexOf(back),0,{...structuredClone(work),source_key:'work:'+offTask+':'+trip,order_id:offTask,people:[engineer],auto_people:[engineer],off_route:true,parts:offParts,auto_parts:structuredClone(offParts),order_revision:1});
    for(const g of plannerGroups)if(g.trip_id===trip)g.crew_missing=true;
    tables.trips.push({...structuredClone(ride),id:doneTrip,number:59,status:'finished',lead_engineer:other,engineer_ids:[other],date_from:'2026-10-01',date_to:'2026-10-01',deleted_at:null});
    tables.service_orders.push({...structuredClone(task),id:doneTask,number:115,title:'Замена датчика давления',status:'draft',date_from:'2026-10-01',date_to:'2026-10-01',lead_engineer:other,engineer_ids:[other],revision:1,trip_service_orders:[],service_order_items:[]});
    tables.trip_service_orders.push({trip_id:doneTrip,order_id:doneTask,service_orders:tables.service_orders.at(-1),trips:tables.trips.at(-1)});
    const doneParts=[{id:'done-work',date:'2026-10-01',start:9,end:12,offset:0}];
    plannerGroups.push({...structuredClone(work),source_key:'work:'+doneTask+':'+doneTrip,order_id:doneTask,trip_id:doneTrip,people:[other],auto_people:[other],crew_missing:false,parts:doneParts,auto_parts:structuredClone(doneParts),order_revision:1});
  }
  if(maintenancePlanJourney){
    // План ТО модели: ТО-1 каждые 250 мч, ТО-2 — 500, ТО-3 — 1000 или раз в 24 месяца.
    tables.maintenance_levels=[
      {id:'level-1',model_id:'model-a',name:'ТО-1',interval_hours:250,interval_months:null,works:[{work_id:work.id,name:work.name}],materials:[{stock_id:'stock-a',name:'Уплотнение насоса',unit:'шт',qty:2}],notes:null},
      {id:'level-2',model_id:'model-a',name:'ТО-2',interval_hours:500,interval_months:12,works:[],materials:[],notes:null},
      {id:'level-3',model_id:'model-a',name:'ТО-3',interval_hours:1000,interval_months:24,works:[],materials:[],notes:null}];
    tables.equipment=[{...equipment,model_id:'model-a',serial:'4471-22',last_service:'2026-08-01'}];
    tables.equipment_readings=[{id:'svc-1',equipment_id:equipment.id,taken_on:'2026-08-01',moto_hours:980,kind:'service',maintenance_level_id:'level-3',job_id:null,created_by:engineer},
      {id:'rd-1',equipment_id:equipment.id,taken_on:'2026-09-20',moto_hours:1200,kind:'reading',job_id:null,created_by:engineer}];
    audit.maintenanceWrites=[];audit.serviceWrites=[];
  }
  const plannerReceipts=new Map();audit.plannerWrites=[];tables.planner_layout_history=[];
  // События графика (п. 19–22): офис, совещание и обучение; обучение пересекается с работой второго инженера.
  const plannerEvents=[];audit.eventWrites=[];
  const eventGroup=e=>({source_key:'event:'+e.id,kind:'event',event_id:e.id,order_id:null,trip_id:null,people:[...e.people],revision:e.revision,manual:true,deleted:!!e.deleted_at,parts:[{id:'event',date:e.date,start:e.start_h,end:e.end_h,offset:0}],event:{kind:e.kind,title:e.title,job_id:e.job_id,note:e.note,created_by:e.created_by,updated_at:e.updated_at,series_id:e.series_id||null,series:e.series||null}});
  if(['events','absence','menu'].includes(canonicalPlanner))plannerEvents.push(
    {id:'40000000-0000-4000-8000-000000000001',kind:'office',title:'Отчёт по выезду',people:[engineer],date:'2026-10-06',start_h:9,end_h:10.5,job_id:job,note:'Акт и фотографии — в карточку заявки',revision:1,created_by:engineer,updated_at:stamp,deleted_at:null},
    {id:'40000000-0000-4000-8000-000000000002',kind:'meeting',title:'Планёрка отдела',people:[engineer,other],date:'2026-10-06',start_h:11,end_h:12,job_id:null,note:null,revision:1,created_by:manager,updated_at:stamp,deleted_at:null},
    {id:'40000000-0000-4000-8000-000000000003',kind:'training',title:'Обучение: новый контроллер',people:[other],date:'2026-10-05',start_h:10,end_h:11.5,job_id:null,note:null,revision:1,created_by:manager,updated_at:stamp,deleted_at:null});
  // Плановые часы заданий без размещения (fin_task_summaries.chain_hours): без часов график задание не ставит.
  const trayHours={};
  if(canonicalPlanner==='menu'){
    // Этап 2b: еженедельная пятиминутка по вторникам (серия) и задание №108 без размещения для меню правой кнопкой.
    const series='41000000-0000-4000-8000-000000000001',rule={freq:'weekly',until:'2026-11-03'};
    ['2026-10-06','2026-10-13','2026-10-20','2026-10-27','2026-11-03'].forEach((date,i)=>plannerEvents.push({id:`41000000-0000-4000-8000-00000000001${i}`,kind:'meeting',title:'Пятиминутка',people:[engineer,other],date,start_h:8.5,end_h:9,job_id:null,note:null,revision:1,created_by:manager,updated_at:stamp,deleted_at:null,series_id:series,series:rule}));
    tables.service_orders.push({...structuredClone(task),id:'20000000-0000-4000-8000-000000000008',number:108,title:'Профилактика насосной станции',status:'assigned',date_from:'2026-10-05',date_to:'2026-10-16',engineer_ids:[],lead_engineer:null,revision:3,trip_service_orders:[],service_order_items:[]});trayHours['20000000-0000-4000-8000-000000000008']=3;
  }
  // П. 16: лоток «Без размещения». №108 и №111 — без команды, №109 — только Иван и до 06.10, №112 — до 09.10,
  // №113 — в выезде (время задаёт выезд), №110 — без плановых часов. №102 стоит у Ивана в среду, чтобы не мешать.
  if(canonicalPlanner==='tray'){
    const add=(n,extra,hours)=>{const id='20000000-0000-4000-8000-000000000'+n;tables.service_orders.push({...structuredClone(task),id,number:n,status:'draft',date_from:null,date_to:null,engineer_ids:[],lead_engineer:null,revision:1,trip_service_orders:[],service_order_items:[],...extra});trayHours[id]=hours;return id;};
    add(108,{title:'Профилактика насосной станции',status:'assigned',date_from:'2026-10-05',date_to:'2026-10-16'},3);
    add(109,{title:'Замена фильтров',date_to:'2026-10-06',engineer_ids:[other],lead_engineer:other},2);
    add(110,{title:'Осмотр после аварии'},0);
    add(111,{title:'Диагностика компрессора'},2.5);
    add(112,{title:'Ремонт задвижки',date_to:'2026-10-09'},4);
    const inTrip=add(113,{title:'Замена манометра'},1);tables.trip_service_orders.push({trip_id:trip,order_id:inTrip,service_orders:tables.service_orders.at(-1),trips:ride});
    Object.assign(activeTask,{date_from:'2026-10-07',date_to:'2026-10-07',engineer_ids:[other],lead_engineer:other});
    const work=plannerGroups.find(g=>g.kind==='work'),parts=[{id:'wed',date:'2026-10-07',start:9,end:12,offset:0}];
    plannerGroups.push({...structuredClone(work),source_key:'work:'+activeTask.id+':base',order_id:activeTask.id,trip_id:null,people:[other],auto_people:[other],manual:false,parts,auto_parts:structuredClone(parts),order_revision:activeTask.revision});
  }
  if(canonicalPlanner==='historical'){task.status='completed';ride.status='done';}
  if(canonicalPlanner==='absence'){
    // №102 у Ивана в четверг 8.10 стоит вручную — на его отпуск: строка «Работа в день отсутствия».
    Object.assign(activeTask,{date_from:'2026-10-07',date_to:'2026-10-08',engineer_ids:[other],lead_engineer:other});
    const work=plannerGroups.find(g=>g.kind==='work'),parts=[{id:'thu',date:'2026-10-08',start:10,end:14,offset:0}];
    plannerGroups.push({...structuredClone(work),source_key:'work:'+activeTask.id+':depot',order_id:activeTask.id,trip_id:null,people:[other],auto_people:[other],manual:true,parts,auto_parts:structuredClone(parts),order_revision:activeTask.revision});
  }
  // Спокойный период: всё размещено и проверено, очередь обзора пуста.
  if(canonicalPlanner==='calm')activeTask.status='completed';
  if(canonicalPlanner==='overview'){
    // «Рабочий обзор» со всеми видами строк: пересечение, просрочка, проверки, пересчёт и маршрут.
    const work=plannerGroups.find(g=>g.kind==='work');
    for(const g of plannerGroups)if(g.kind==='road')Object.assign(g,{route_stale:true,manual:true,stale:true});
    plannerGroups.push({...structuredClone(work),source_key:'work:'+order+':base',trip_id:null,people:[engineer],auto_people:[engineer],parts:[{id:'busy',date:'2026-10-05',start:9,end:10,offset:0}],auto_parts:[{id:'busy',date:'2026-10-05',start:9,end:10,offset:0}]});
    tables.service_orders.push({...structuredClone(task),id:order.slice(0,-1)+'7',number:107,title:'Замена уплотнений насоса',status:'review',date_from:'2026-10-01',date_to:'2026-10-02',trip_service_orders:[],service_order_items:[]});
    tables.trips.push({...structuredClone(ride),id:trip.slice(0,-1)+'7',number:12,status:'finished',date_from:'2026-10-01',date_to:'2026-10-01',deleted_at:null});
  }
  if(canonicalPlanner){
    tables.staff_day=JSON.parse(localStorage.getItem('qa:planner-staff-days')||'[]');audit.staffDayRows=tables.staff_day;audit.staffDayWrites=[];
    // Отсутствие (этап 2): отпуск Ивана ср–пт и запрос Анны на отгул в пятницу с 14:00.
    if(canonicalPlanner==='absence'&&!localStorage.getItem('qa:planner-staff-days')){
     const prev={row:false,start_h:null,end_h:null,tol_h:null};
     for(const date of ['2026-10-07','2026-10-08','2026-10-09'])tables.staff_day.push({engineer:other,date,start_h:0,end_h:0,tol_h:0,absence:'vacation',absence_prev:{...prev},proposed_end_h:null,proposed_absence:null,proposed_by:null,proposed_at:null});
     tables.staff_day.push({engineer,date:'2026-10-09',start_h:null,end_h:null,tol_h:null,absence:null,absence_prev:null,proposed_end_h:14,proposed_absence:'dayoff',proposed_by:engineer,proposed_at:stamp});
    }
    if(canonicalPlanner==='palette')tables.trip_tracks.push({trip_id:trip,data:{segments:[{kind:'track',km:20,fromTs:'2026-10-05T04:00Z',toTs:'2026-10-05T05:00Z'},{kind:'road',km:20,fromTs:'2026-10-05T05:00Z',toTs:'2026-10-05T06:00Z'},{kind:'line',km:20,fromTs:'2026-10-05T06:00Z',toTs:'2026-10-05T07:00Z'}]}});
    stays.splice(0,stays.length);stays.push({id:'planner-stay',trip_id:trip,job_id:job,service_order_id:order,status:'detected',crew_source:'snapshot',crew_ids:[engineer,other],minutes_raw:120,stay_from:'2026-10-05T07:30:00Z',stay_to:'2026-10-05T10:30:00Z',presence_evidence:{gps_intervals:[{from:'2026-10-05T07:30:00Z',to:'2026-10-05T09:30:00Z'}],recovery_parts:[{key:'extension',from:'2026-10-05T09:30:00Z',to:'2026-10-05T10:30:00Z',side:'after',minutes:60}]}});
  }

  if(canonicalPlanner==='stats-bullets'){
    // Один экипаж, 14 ч выезда, 9 ч на объекте, 4,5 ч в пути, 0,5 ч ожидания.
    task.status='completed';
    const time=h=>'2026-10-05T'+h+':00Z';
    Object.assign(ride,{status:'done',fact_km:220,started_at:time('05:00'),finished_at:time('19:00')});
    stays.splice(0,stays.length,{id:'stats-stay',trip_id:trip,job_id:job,service_order_id:order,status:'approved',
      crew_source:'snapshot',crew_ids:[engineer,other],minutes_mgr:540,stay_from:time('07:00'),stay_to:time('16:00')});
    const segments=[['05:00','07:00'],['16:30','19:00']].map(([from,to])=>({kind:'track',km:110,fromTs:time(from),toTs:time(to)}));
    const presence={version:1,usable:true,drive_complete:true,drive_minutes:270,
      motion_intervals:segments.map(x=>({from:x.fromTs,to:x.toTs,source:'gps'}))};
    tables.trip_tracks.push({trip_id:trip,segments,presence,data:{segments,presence}});
  }

  const task202Id = '20000000-0000-4000-8000-000000000202';
  if (finGolden) {
    const task202 = {
      ...task,
      id: task202Id,
      number: 202,
      title: 'Ремонт гидронасоса',
      job_id: job,
      seed_request_id: null,
      status: 'in_progress',
      work_mode: 'onsite',
      date_from: '2026-11-16',
      date_to: '2026-11-16',
      engineer_ids: [engineer, other],
      lead_engineer: engineer,
      owner_id: manager,
      curator_id: manager,
      revision: 1,
      instructions: 'Перед запуском проверить давление на стенде.',
      service_order_items: [],
      trip_service_orders: [{ trip_id: trip, trips: ride }],
    };
    tables.service_orders.push(task202);
    tables.trip_service_orders.push({ trip_id: trip, order_id: task202Id, trips: ride, service_orders: task202 });
    finTaskWorks.push(
      {
        id: 'w-202-seal',
        task_id: task202Id,
        catalog_id: 'cat-seal',
        title: 'Замена уплотнения',
        labor_hours: 12,
        crew_size: 2,
        norm_hours: 6,
        norm_raised: false,
        position: 1,
        status: 'planned',
        done_at: null,
        revision: 1,
      },
      {
        id: 'w-202-test',
        task_id: task202Id,
        catalog_id: 'cat-test',
        title: 'Испытание под давлением',
        labor_hours: 3,
        crew_size: 1,
        norm_hours: 3,
        norm_raised: false,
        position: 2,
        status: 'planned',
        done_at: null,
        revision: 1,
      }
    );
    finTaskWorkCrew.push(
      { work_id: 'w-202-seal', profile_id: engineer },
      { work_id: 'w-202-seal', profile_id: other },
      { work_id: 'w-202-test', profile_id: other }
    );
    finTaskMaterials.push(
      {
        id: 'm-202-ring',
        task_id: task202Id,
        work_id: 'w-202-seal',
        stock_id: 'stock-ring',
        title: 'Кольцо уплотнительное',
        unit: 'шт',
        qty_plan: 2,
        sale_price: 1200,
        unit_cost: 780,
        revision: 1,
      },
      {
        id: 'm-202-filter',
        task_id: task202Id,
        work_id: 'w-202-seal',
        stock_id: 'stock-filter',
        title: 'Фильтр гидравлический',
        unit: 'шт',
        qty_plan: 1,
        sale_price: 800,
        unit_cost: 520,
        revision: 1,
      }
    );
    finTerms.set('work:w-202-test', {
      warranty: true,
      payer_profile_id: null,
      special_rate: null,
      reason: 'Гарантия по каталогу',
      revision: 1,
    });

    const c204 = { ...client, id: 'client-204', name: 'ТОВ «Полтава-Агро»', lat: 49.62, lng: 34.56 };
    const c205 = { ...client, id: 'client-205', name: 'ФГ «Нива-Південь»', lat: 49.42, lng: 36.85 };
    const c206 = { ...client, id: 'client-206', name: 'ПрАТ «Слобожанщина»', lat: 50.18, lng: 36.52 };
    const c207 = { ...client, id: 'client-207', name: 'ТОВ «Агро-Вектор»', lat: 50.09, lng: 36.34 };
    tables.clients.push(c204, c205, c206, c207);

    const mkJob = (num, cl) => ({
      ...request,
      id: `10000000-0000-4000-8000-000000000${num}`,
      number: num,
      client_id: cl.id,
      clients: cl,
      title: `Заявка №${num} · ${cl.name}`,
      status: 'planned',
    });
    const j204 = mkJob(204, c204);
    const j205 = mkJob(205, c205);
    const j206 = mkJob(206, c206);
    const j207 = mkJob(207, c207);
    tables.jobs.push(j204, j205, j206, j207);

    const trip58Id = '30000000-0000-4000-8000-000000000058';
    const trip58 = {
      ...ride,
      id: trip58Id,
      number: 58,
      status: 'planned',
      date_from: '2026-11-16',
      date_to: '2026-11-17',
      lead_engineer: engineer,
      engineer_ids: [engineer, other],
      owner_id: manager,
      curator_id: manager,
      vehicle_id: tables.vehicles[0].id,
      vehicle_label: `${tables.vehicles[0].name} · ${tables.vehicles[0].plate}`,
      route_plan: { km: 120, drive_h: 2.5, legs: [] },
      route_stops: [
        { type: 'start', name: 'Депо Харків', lat: 49.98, lng: 36.2 },
        { type: 'job', name: client.name, job_id: job, lat: client.lat, lng: client.lng },
        { type: 'job', name: c204.name, job_id: j204.id, lat: c204.lat, lng: c204.lng },
        { type: 'job', name: c205.name, job_id: j205.id, lat: c205.lat, lng: c205.lng },
        { type: 'job', name: c206.name, job_id: j206.id, lat: c206.lat, lng: c206.lng },
      ],
      notes: 'Сводный плановый выезд (golden #58)',
    };
    tables.trips.push(trip58);

    const task204Id = '20000000-0000-4000-8000-000000000204';
    const task205Id = '20000000-0000-4000-8000-000000000205';
    const task206Id = '20000000-0000-4000-8000-000000000206';
    const task207Id = '20000000-0000-4000-8000-000000000207';

    const task204 = {
      ...task,
      id: task204Id,
      number: 204,
      title: 'ТО манипулятора КМ',
      job_id: j204.id,
      jobs: j204,
      seed_request_id: null,
      status: 'assigned',
      work_mode: 'onsite',
      date_from: '2026-11-16',
      date_to: '2026-11-16',
      engineer_ids: [engineer, other],
      lead_engineer: engineer,
      owner_id: manager,
      curator_id: manager,
      revision: 1,
      service_order_items: [],
      trip_service_orders: [{ trip_id: trip58Id, trips: trip58 }],
    };
    const task205 = {
      ...task,
      id: task205Id,
      number: 205,
      title: 'Диагностика распределителя',
      job_id: j205.id,
      jobs: j205,
      seed_request_id: null,
      status: 'assigned',
      work_mode: 'onsite',
      date_from: '2026-11-16',
      date_to: '2026-11-16',
      engineer_ids: [engineer, other],
      lead_engineer: engineer,
      owner_id: manager,
      curator_id: manager,
      revision: 1,
      service_order_items: [],
      trip_service_orders: [{ trip_id: trip58Id, trips: trip58 }],
    };
    const task206 = {
      ...task,
      id: task206Id,
      number: 206,
      title: 'Замена РВД на объекте',
      job_id: j206.id,
      jobs: j206,
      seed_request_id: null,
      status: 'assigned',
      work_mode: 'onsite',
      date_from: '2026-11-16',
      date_to: '2026-11-16',
      engineer_ids: [engineer],
      lead_engineer: engineer,
      owner_id: manager,
      curator_id: manager,
      revision: 1,
      service_order_items: [],
      trip_service_orders: [{ trip_id: trip58Id, trips: trip58 }],
    };
    const task207 = {
      ...task,
      id: task207Id,
      number: 207,
      title: 'Регулировка клапана (попутная)',
      job_id: j207.id,
      jobs: j207,
      seed_request_id: null,
      status: 'assigned',
      work_mode: 'onsite',
      date_from: '2026-11-17',
      date_to: '2026-11-17',
      engineer_ids: [engineer],
      lead_engineer: engineer,
      owner_id: manager,
      curator_id: manager,
      revision: 1,
      service_order_items: [],
      trip_service_orders: [],
    };
    tables.service_orders.push(task204, task205, task206, task207);

    const task202Row = tables.service_orders.find(o => o.id === task202Id);
    task202Row.trip_service_orders.push({ trip_id: trip58Id, trips: trip58 });
    tables.trip_service_orders.push(
      { trip_id: trip58Id, order_id: task202Id, ordinal: 1, trips: trip58, service_orders: task202Row },
      { trip_id: trip58Id, order_id: task204Id, ordinal: 2, trips: trip58, service_orders: task204 },
      { trip_id: trip58Id, order_id: task205Id, ordinal: 3, trips: trip58, service_orders: task205 },
      { trip_id: trip58Id, order_id: task206Id, ordinal: 4, trips: trip58, service_orders: task206 }
    );
    tables.trip_jobs.push(
      { trip_id: trip58Id, job_id: job, ord: 0, jobs: request },
      { trip_id: trip58Id, job_id: j204.id, ord: 1, jobs: j204 },
      { trip_id: trip58Id, job_id: j205.id, ord: 2, jobs: j205 },
      { trip_id: trip58Id, job_id: j206.id, ord: 3, jobs: j206 }
    );

    finTaskWorks.push(
      { id: 'w-204-main', task_id: task204Id, catalog_id: null, title: 'ТО манипулятора', labor_hours: 8, crew_size: 2, norm_hours: 4, norm_raised: false, position: 1, status: 'planned', done_at: null, revision: 1 },
      { id: 'w-205-main', task_id: task205Id, catalog_id: null, title: 'Диагностика распределителя', labor_hours: 4, crew_size: 2, norm_hours: 2, norm_raised: false, position: 1, status: 'planned', done_at: null, revision: 1 },
      { id: 'w-206-main', task_id: task206Id, catalog_id: null, title: 'Замена РВД', labor_hours: 2, crew_size: 1, norm_hours: 2, norm_raised: false, position: 1, status: 'planned', done_at: null, revision: 1 },
      { id: 'w-207-main', task_id: task207Id, catalog_id: null, title: 'Регулировка клапана', labor_hours: 3, crew_size: 1, norm_hours: 3, norm_raised: false, position: 1, status: 'planned', done_at: null, revision: 1 }
    );
    finTaskWorkCrew.push(
      { work_id: 'w-204-main', profile_id: engineer },
      { work_id: 'w-204-main', profile_id: other },
      { work_id: 'w-205-main', profile_id: engineer },
      { work_id: 'w-205-main', profile_id: other },
      { work_id: 'w-206-main', profile_id: engineer },
      { work_id: 'w-207-main', profile_id: engineer }
    );

    finTripPlans.set(trip58Id, {
      trip_id: trip58Id,
      state: 'draft',
      plan_version: 1,
      revision: 1,
      vehicle_confirmed: false,
      vehicle_id: trip58.vehicle_id,
      vehicle_label: trip58.vehicle_label,
      launched_at: null,
      launched_by: null,
    });
    finTripCircles.push(
      { id: 'circle-58-202', trip_id: trip58Id, task_id: task202Id, ordinal: 1, state: 'draft', plan_version: 1, revision: 1, work_ids: ['w-202-seal', 'w-202-test'], work_date: '2026-11-16', route_km: 90, drive_hours: 0.726, route_source: 'ors', cancel_reason: null, cancelled_at: null, fixed_at: null, snapshot: null },
      { id: 'circle-58-204', trip_id: trip58Id, task_id: task204Id, ordinal: 2, state: 'draft', plan_version: 1, revision: 1, work_ids: ['w-204-main'], work_date: '2026-11-16', route_km: 74, drive_hours: 0.597, route_source: 'ors', cancel_reason: null, cancelled_at: null, fixed_at: null, snapshot: null },
      { id: 'circle-58-205', trip_id: trip58Id, task_id: task205Id, ordinal: 3, state: 'draft', plan_version: 1, revision: 1, work_ids: ['w-205-main'], work_date: '2026-11-16', route_km: 108, drive_hours: 0.871, route_source: 'ors', cancel_reason: null, cancelled_at: null, fixed_at: null, snapshot: null },
      { id: 'circle-58-206', trip_id: trip58Id, task_id: task206Id, ordinal: 4, state: 'draft', plan_version: 1, revision: 1, work_ids: ['w-206-main'], work_date: '2026-11-16', route_km: 64, drive_hours: 0.516, route_source: 'ors', cancel_reason: null, cancelled_at: null, fixed_at: null, snapshot: null }
    );
  }

  for (const ord of tables.service_orders) {
    if (ord.id === task202Id) continue;
    const rawItems = ord.service_order_items || [];
    const workItems = rawItems.filter(i => i.kind === 'work');
    const matItems = rawItems.filter(i => i.kind === 'material');
    let firstWorkId = null;
    workItems.forEach((iw, idx) => {
      const wId = iw.id || `${ord.id}-work-${idx + 1}`;
      if (!firstWorkId) firstWorkId = wId;
      const labor = Math.max(0.1, Number(iw.planned_qty ?? 6));
      finTaskWorks.push({
        id: wId,
        task_id: ord.id,
        catalog_id: iw.work_catalog_id || null,
        title: iw.title || 'Работа',
        labor_hours: labor,
        crew_size: 1,
        norm_hours: labor,
        norm_raised: false,
        position: idx + 1,
        status: ord.status === 'completed' || Number(iw.done_qty || 0) >= labor ? 'done' : 'planned',
        done_at: ord.status === 'completed' ? stamp : null,
        revision: 1,
      });
      for (const pid of ord.engineer_ids || []) {
        finTaskWorkCrew.push({ work_id: wId, profile_id: pid });
      }
      if (iw.billable === false) {
        finTerms.set(`work:${wId}`, {
          warranty: true,
          payer_profile_id: null,
          special_rate: null,
          reason: iw.billable_reason || 'Гарантия',
          revision: 1,
        });
      }
    });
    if (!firstWorkId && matItems.length) {
      firstWorkId = `${ord.id}-work-fallback`;
      finTaskWorks.push({
        id: firstWorkId,
        task_id: ord.id,
        catalog_id: null,
        title: 'Работы и материалы задания',
        labor_hours: 1,
        crew_size: 1,
        norm_hours: 1,
        norm_raised: false,
        position: 1,
        status: ord.status === 'completed' ? 'done' : 'planned',
        done_at: ord.status === 'completed' ? stamp : null,
        revision: 1,
      });
      finReviewFlags.push({ id: `rf-${ord.id}`, task_id: ord.id, reason: 'Непривязанный материал перенесён' });
    }
    for (const im of matItems) {
      finTaskMaterials.push({
        id: im.id || crypto.randomUUID(),
        task_id: ord.id,
        work_id: firstWorkId,
        stock_id: im.stock_catalog_id || 'stock-a',
        title: im.title || 'Материал',
        unit: im.unit || 'шт',
        qty_plan: Number(im.planned_qty ?? 1),
        sale_price: Number(im.unit_price_snapshot ?? 250),
        unit_cost: Number(im.unit_cost_snapshot ?? 120),
        revision: 1,
      });
    }
  }

  const round2 = v => Math.round(Number(v || 0) * 100) / 100;
  const round3 = v => Math.round(Number(v || 0) * 1000) / 1000;
  const finError = (code, message, target = null, sqlState = 'P0001') => ({
    data: null,
    error: { code: sqlState, message, details: JSON.stringify({ code, ...(target ? { target } : {}) }) },
  });
  const finTaskParticipants = (ord) => {
    const ids = [...new Set([...(ord.engineer_ids || []), ...(ord.lead_engineer ? [ord.lead_engineer] : [])])];
    return ids.map(pid => {
      const p = people.find(x => x.id === pid);
      return { id: pid, full_name: p?.full_name || 'Сотрудник', is_lead: ord.lead_engineer === pid };
    });
  };
  const buildMockWorkPlan = (w, hideMoney = role === 'engineer') => {
    const teamIds = finTaskWorkCrew.filter(c => c.work_id === w.id).map(c => c.profile_id);
    const team = teamIds.map(pid => {
      const p = people.find(x => x.id === pid);
      return { id: pid, full_name: p?.full_name || 'Сотрудник' };
    }).sort((a, b) => a.full_name.localeCompare(b.full_name));
    const sortedTeamIds = team.map(t => t.id);
    const teamSize = sortedTeamIds.length;
    const rawTerms = resolveMockTermsRaw('work', w.id);
    const termsView = resolveMockTerms('work', w.id);
    const curCost = currentCostRate();
    const laborCost = round2(curCost?.labor_cost ?? 0);
    const rate = round2(rawTerms?.effective_work_rate ?? 0);
    const catalogNorm = round3(w.labor_hours / w.crew_size);
    const flagUnderstaffed = teamSize < w.crew_size && !w.norm_raised;
    const raiseNormTo = (teamSize > 0 && teamSize < w.crew_size && !w.norm_raised) ? round3(w.labor_hours / teamSize) : null;
    const canRaiseNorm = raiseNormTo !== null && raiseNormTo > w.norm_hours;
    const planManHours = (!w.norm_raised && teamSize < w.crew_size)
      ? round3(Math.max(w.labor_hours, w.norm_hours * teamSize))
      : round3(w.norm_hours * teamSize);
    const planRevenue = round2(planManHours * rate);
    const planCost = round2(planManHours * laborCost);
    const matsAtCost = !!rawTerms?.materials_at_cost;
    const cat = finCatalog.find(c => c.id === w.catalog_id);
    const materials = finTaskMaterials.filter(m => m.work_id === w.id).map(m => {
      const effSale = matsAtCost ? round2(m.unit_cost) : round2(m.sale_price);
      const pSale = round2(m.qty_plan * effSale);
      const pCost = round2(m.qty_plan * m.unit_cost);
      return {
        id: m.id,
        task_id: m.task_id,
        work_id: m.work_id,
        stock_id: m.stock_id,
        title: m.title,
        unit: m.unit,
        qty_plan: round3(m.qty_plan),
        sale_price: hideMoney ? null : round2(m.sale_price),
        effective_unit_sale: hideMoney ? null : effSale,
        unit_cost: hideMoney ? null : round2(m.unit_cost),
        plan_sale: hideMoney ? null : pSale,
        plan_cost: hideMoney ? null : pCost,
        revision: m.revision,
      };
    });
    return {
      work_id: w.id,
      id: w.id,
      task_id: w.task_id,
      catalog_id: w.catalog_id,
      title: w.title,
      labor_hours: round3(w.labor_hours),
      crew_size: w.crew_size,
      norm_hours: round3(w.norm_hours),
      catalog_norm_hours: catalogNorm,
      norm_raised: !!w.norm_raised,
      position: w.position,
      status: w.status,
      done_at: w.done_at,
      has_fact: w.status === 'done',
      is_service: !!cat?.is_service,
      team: team,
      team_ids: sortedTeamIds,
      team_size: teamSize,
      plan_man_hours: planManHours,
      flag_understaffed: flagUnderstaffed,
      can_raise_norm: canRaiseNorm,
      raise_norm_to: raiseNormTo,
      effective_work_rate: hideMoney ? null : rate,
      labor_cost: hideMoney ? null : laborCost,
      plan_revenue: hideMoney ? null : planRevenue,
      plan_cost: hideMoney ? null : planCost,
      revision: w.revision,
      terms: termsView,
      materials,
      _raw_revenue: planRevenue,
      _raw_cost: planCost,
    };
  };
  const buildMockChain = (taskId) => {
    const works = finTaskWorks.filter(w => w.task_id === taskId);
    const byPerson = new Map();
    for (const w of works) {
      for (const c of finTaskWorkCrew.filter(x => x.work_id === w.id)) {
        const p = people.find(x => x.id === c.profile_id);
        const cur = byPerson.get(c.profile_id) || { profile_id: c.profile_id, full_name: p?.full_name || 'Сотрудник', hours: 0 };
        cur.hours = round3(cur.hours + w.norm_hours);
        byPerson.set(c.profile_id, cur);
      }
    }
    const sorted = [...byPerson.values()].sort((a, b) => b.hours - a.hours || a.full_name.localeCompare(b.full_name));
    if (sorted.length) {
      const top = sorted[0];
      return {
        hours: top.hours,
        person_id: top.profile_id,
        person_name: top.full_name,
        people_count: sorted.length,
        per_person: sorted,
      };
    }
    const fallback = round3(works.reduce((s, w) => s + Number(w.norm_hours || 0), 0));
    return { hours: fallback, person_id: null, person_name: null, people_count: 0, per_person: [] };
  };
  const buildMockTaskView = (taskId) => {
    const ord = tables.service_orders.find(o => o.id === taskId);
    if (!ord) return null;
    const hideMoney = role === 'engineer';
    const rawWorks = finTaskWorks.filter(w => w.task_id === taskId).sort((a, b) => a.position - b.position);
    const works = rawWorks.map(w => buildMockWorkPlan(w, hideMoney));
    const chain = buildMockChain(taskId);
    const worksCount = works.length;
    const doneWorksCount = works.filter(w => w.status === 'done').length;
    const understaffedCount = works.filter(w => w.flag_understaffed).length;
    const planManHours = round3(works.reduce((s, w) => s + w.plan_man_hours, 0));
    const rawWorkRev = round2(works.reduce((s, w) => s + w._raw_revenue, 0));
    const rawWorkCost = round2(works.reduce((s, w) => s + w._raw_cost, 0));
    const allMats = works.flatMap(w => w.materials);
    const matsSale = round2(allMats.reduce((s, m) => s + (m.plan_sale ?? 0), 0));
    const matsCost = round2(allMats.reduce((s, m) => s + (m.plan_cost ?? 0), 0));
    const cleanWorks = works.map(({ _raw_revenue, _raw_cost, ...rest }) => rest);
    const linkedTrips = (tables.trip_service_orders || []).filter(l => l.order_id === taskId).map(l => l.trips).filter(Boolean);
    const editable = role === 'admin' && !['completed', 'cancelled'].includes(ord.status);
    let stage = 'estimate';
    let stageLabel = 'Смета';
    let title = 'Смета сформирована';
    let hint = 'Уточните работы и материалы.';
    let action = { label: 'Открыть работы', target_tab: 'scope' };
    let secondary = { label: 'Выезды', target_tab: 'travel' };
    if (worksCount === 0) {
      title = 'Добавьте работы в смету задания';
      hint = 'Выберите работу из каталога или добавьте вручную.';
    } else if (understaffedCount > 0) {
      title = 'Недостаточно исполнителей для расчётной нормы';
      hint = 'Добавьте людей в команду или поднимите норму вручную.';
    } else if (ord.work_mode === 'onsite' && !linkedTrips.length) {
      stage = 'travel';
      stageLabel = 'Выезды';
      title = 'Запланируйте выезд по заданию';
      hint = 'Смета укомплектована. Перейдите во вкладку «Выезды».';
      action = { label: 'Открыть выезды', target_tab: 'travel' };
      secondary = { label: 'Открыть смету', target_tab: 'scope' };
    } else if (ord.status === 'in_progress') {
      stage = 'in_progress';
      stageLabel = 'В работе';
      title = 'Идёт выполнение по смете';
      hint = 'Все работы укомплектованы.';
    }
    return {
      task: {
        id: ord.id,
        number: ord.number,
        title: ord.title,
        status: ord.status,
        work_mode: ord.work_mode,
        date_from: ord.date_from,
        date_to: ord.date_to,
        job_id: ord.job_id,
        revision: ord.revision,
        participants: finTaskParticipants(ord),
      },
      currency: settings.currency || 'грн',
      hide_money: hideMoney,
      editable,
      terms: resolveMockTerms('task', taskId),
      works: cleanWorks,
      chain,
      totals: {
        works_count: worksCount,
        done_works_count: doneWorksCount,
        understaffed_count: understaffedCount,
        duration_hours: chain.hours,
        plan_man_hours: planManHours,
        plan_work_revenue: hideMoney ? null : rawWorkRev,
        plan_work_cost: hideMoney ? null : rawWorkCost,
        materials_count: allMats.length,
        materials_plan_sale: hideMoney ? null : matsSale,
        materials_plan_cost: hideMoney ? null : matsCost,
        plan_revenue_total: hideMoney ? null : round2(rawWorkRev + matsSale),
        plan_cost_total: hideMoney ? null : round2(rawWorkCost + matsCost),
      },
      stage,
      next_step: {
        stage,
        stage_label: stageLabel,
        title,
        hint,
        compact_text: `${stageLabel} · ${chain.hours} н/ч${chain.person_name ? ' (' + chain.person_name + ')' : ''}`,
        action,
        secondary,
        progress: { done: doneWorksCount, total: worksCount },
      },
      review_flags: structuredClone(finReviewFlags.filter(f => f.task_id === taskId)),
      circles: buildMockTaskCircles(taskId, hideMoney),
    };
  };

  const addDaysIso = (dateStr, deltaDays) => {
    const base = dateStr || '2026-10-05';
    const [y, m, d] = base.split('-').map(Number);
    const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
    return dt.toISOString().slice(0, 10);
  };
  const diffDaysIso = (aStr, bStr) => {
    const [ay, am, ad] = (aStr || '2026-10-05').split('-').map(Number);
    const [by, bm, bd] = (bStr || '2026-10-05').split('-').map(Number);
    return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
  };
  const clockIsoLocal = (dateStr, hourNum) => {
    const totalMin = Math.round(Number(hourNum || 0) * 60);
    const addDays = Math.floor(totalMin / 1440);
    const remMin = ((totalMin % 1440) + 1440) % 1440;
    const hh = String(Math.floor(remMin / 60)).padStart(2, '0');
    const mm = String(remMin % 60).padStart(2, '0');
    return `${addDaysIso(dateStr, addDays)}T${hh}:${mm}`;
  };
  const computeMockCircleLayout = (workDate, driveHours, workHours) => {
    const anchor = workDate || '2026-10-05';
    const drive = round3(Math.max(0, Number(driveHours || 0)));
    const workH = round3(Math.max(0, Number(workHours || 0)));
    const eps = 0.0005;
    const dStart = Number(settings.day_start ?? 7);
    const dEnd = Number(settings.day_end ?? 16);
    const dLen = Math.max(0.25, dEnd - dStart);

    if (drive <= eps && workH <= eps) {
      const iso = clockIsoLocal(anchor, dStart);
      return {
        work_date: anchor,
        days: 1,
        nights: 0,
        departure_at: iso + ':00+02:00',
        return_at: iso + ':00+02:00',
        departure_iso: iso,
        return_iso: iso,
        duration_hours: 0,
        pieces: [],
      };
    }

    const fwd = [];
    const mid = [];
    const ret = [];
    let depDate = anchor;
    let depH = dStart;
    let curDate = anchor;
    let curH = dStart;

    if (drive + workH <= dLen + eps) {
      if (drive > eps) {
        fwd.push({ date: curDate, kind: 'drive', start_h: round3(curH), end_h: round3(curH + drive), hours: drive });
        curH += drive;
      }
      if (workH > eps) {
        mid.push({ date: curDate, kind: 'work', start_h: round3(curH), end_h: round3(curH + workH), hours: workH });
        curH += workH;
      }
    } else {
      if (drive > eps) {
        let rem = drive;
        let d = addDaysIso(anchor, -1);
        for (let i = 0; i < 120 && rem > eps; i++) {
          const take = Math.min(rem, dLen);
          fwd.unshift({ date: d, kind: 'drive', start_h: round3(dEnd - take), end_h: round3(dEnd), hours: round3(take) });
          depDate = d;
          depH = dEnd - take;
          rem = Math.round((rem - take) * 1e6) / 1e6;
          d = addDaysIso(d, -1);
        }
      }
      if (workH > eps) {
        let rem = workH;
        curDate = anchor;
        for (let i = 0; i < 120 && rem > eps; i++) {
          const take = Math.min(rem, dLen);
          mid.push({ date: curDate, kind: 'work', start_h: round3(dStart), end_h: round3(dStart + take), hours: round3(take) });
          curH = dStart + take;
          rem = Math.round((rem - take) * 1e6) / 1e6;
          if (rem > eps) curDate = addDaysIso(curDate, 1);
        }
      }
    }

    let retDate = curDate;
    let retH = curH;
    if (drive > eps) {
      let rem = drive;
      let avail = Math.max(0, dEnd - curH);
      if ((avail + eps < rem && rem <= dLen + eps) || avail <= eps) {
        curDate = addDaysIso(curDate, 1);
        curH = dStart;
        avail = dLen;
      }
      for (let i = 0; i < 120 && rem > eps; i++) {
        const take = Math.min(rem, avail);
        if (take > eps) {
          ret.push({ date: curDate, kind: 'return', start_h: round3(curH), end_h: round3(curH + take), hours: round3(take) });
          retDate = curDate;
          retH = curH + take;
          rem = Math.round((rem - take) * 1e6) / 1e6;
        }
        if (rem > eps) {
          curDate = addDaysIso(curDate, 1);
          curH = dStart;
          avail = dLen;
        }
      }
    }

    const spanDays = diffDaysIso(depDate, retDate);
    const days = Math.max(1, spanDays + 1);
    const nights = Math.max(0, days - 1);
    const dur = Math.max(0, round3(spanDays * 24 + (retH - depH)));
    const depIso = clockIsoLocal(depDate, depH);
    const retIso = clockIsoLocal(retDate, retH);
    return {
      work_date: anchor,
      days,
      nights,
      departure_at: depIso + ':00+02:00',
      return_at: retIso + ':00+02:00',
      departure_iso: depIso,
      return_iso: retIso,
      duration_hours: dur,
      pieces: [...fwd, ...mid, ...ret],
    };
  };

  const allocateMockAmounts = (total, weights) => {
    const n = weights.length;
    if (!n) return [];
    const targetCents = Math.round(round2(total) * 100);
    const wClean = weights.map(w => Math.max(0, Number(w || 0)));
    const sum = wClean.reduce((s, w) => s + w, 0);
    if (targetCents === 0) return wClean.map(() => 0);
    const effWeights = sum > 0 ? wClean : wClean.map(() => 1);
    const effSum = effWeights.reduce((s, w) => s + w, 0);
    const floors = effWeights.map(w => Math.floor((targetCents * w) / effSum));
    let rem = targetCents - floors.reduce((s, c) => s + c, 0);
    const order = effWeights
      .map((w, idx) => ({ idx, w, frac: ((targetCents * w) / effSum) - floors[idx] }))
      .sort((a, b) => b.frac - a.frac || b.w - a.w || a.idx - b.idx);
    for (let i = 0; i < rem; i++) {
      floors[order[i % n].idx] += 1;
    }
    return floors.map(c => round2(c / 100));
  };

  const depotInfo = () => {
    const base = tables.clients.find(c => c.is_base);
    if (base) return { id: base.id, name: base.name, lat: base.lat, lng: base.lng };
    const firstStop = ride.route_stops?.[0];
    return {
      id: null,
      name: firstStop?.name || 'База ДЛайт',
      lat: Number(firstStop?.lat ?? 49.98),
      lng: Number(firstStop?.lng ?? 36.2),
    };
  };

  const haversineKmMock = (a, b) => {
    if (!a || !b || a.lat == null || a.lng == null || b.lat == null || b.lng == null) return 0;
    const toRad = d => (Number(d) * Math.PI) / 180;
    const dLat = toRad(Number(b.lat) - Number(a.lat));
    const dLng = toRad(Number(b.lng) - Number(a.lng));
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return round2(6371.0088 * 2 * Math.asin(Math.min(1, Math.sqrt(h))) * 2);
  };

  const computeCircleWorkStats = (tripRow, taskId, workIds) => {
    const selectedSet = new Set((workIds || []).map(String));
    const taskWorks = finTaskWorks.filter(w => w.task_id === taskId).sort((a, b) => a.position - b.position);
    const picked = taskWorks.filter(w => selectedSet.has(w.id));
    const byPerson = new Map();
    const crewSet = new Set();
    for (const w of picked) {
      const assigned = finTaskWorkCrew.filter(c => c.work_id === w.id).map(c => c.profile_id);
      if (assigned.length) {
        for (const pid of assigned) {
          crewSet.add(pid);
          byPerson.set(pid, round3((byPerson.get(pid) || 0) + Number(w.norm_hours || 0)));
        }
      }
    }
    let workHours = 0;
    if (byPerson.size > 0) {
      workHours = round3(Math.max(...byPerson.values()));
    } else {
      workHours = round3(picked.reduce((s, w) => s + Number(w.norm_hours || 0), 0));
    }
    if (crewSet.size === 0) {
      for (const pid of tripRow?.engineer_ids || []) crewSet.add(pid);
      if (tripRow?.lead_engineer) crewSet.add(tripRow.lead_engineer);
    }
    return {
      taskWorks,
      pickedIds: picked.map(w => w.id),
      workHours,
      peopleCount: Math.max(1, crewSet.size || 1),
    };
  };

  const resolveCircleSiteCoords = (taskId) => {
    const ord = tables.service_orders.find(o => o.id === taskId);
    const j = ord ? tables.jobs.find(x => x.id === ord.job_id) : null;
    const eq = j?.equipment;
    const cl = j?.clients || tables.clients.find(c => c.id === j?.client_id);
    return {
      lat: eq?.lat ?? cl?.lat ?? null,
      lng: eq?.lng ?? cl?.lng ?? null,
    };
  };

  const computeMockCircleLive = (tripRow, c) => {
    const stats = computeCircleWorkStats(tripRow, c.task_id, c.work_ids);
    const terms = resolveMockTermsRaw('circle', c.id) || {
      warranty: false,
      payer_profile_id: null,
      payer_name: null,
      km_rate: 0,
      day_rate: 0,
      night_rate: 0,
    };
    const lay = computeMockCircleLayout(c.work_date || tripRow.date_from, c.drive_hours, stats.workHours);
    const km = round2(c.route_km);
    const incKm = round2(km * Number(terms.km_rate || 0));
    const incPd = round2(stats.peopleCount * lay.days * Number(terms.day_rate || 0));
    const incLg = round2(stats.peopleCount * lay.nights * Number(terms.night_rate || 0));
    return {
      work_ids: stats.pickedIds,
      taskWorks: stats.taskWorks,
      work_hours: stats.workHours,
      people_count: stats.peopleCount,
      work_date: lay.work_date,
      route_km: km,
      drive_hours: round3(c.drive_hours),
      days: lay.days,
      nights: lay.nights,
      departure_at: lay.departure_at,
      return_at: lay.return_at,
      departure_iso: lay.departure_iso,
      return_iso: lay.return_iso,
      duration_hours: lay.duration_hours,
      layout_pieces: lay.pieces,
      route_source: c.route_source || 'haversine',
      warranty: !!terms.warranty,
      payer_profile_id: terms.payer_profile_id,
      payer_name: terms.payer_name,
      km_rate: terms.km_rate,
      day_rate: terms.day_rate,
      night_rate: terms.night_rate,
      income: {
        km: incKm,
        per_diem: incPd,
        lodging: incLg,
        total: round2(incKm + incPd + incLg),
      },
    };
  };

  const ensureMockTripPlan = (tripId) => {
    const tripRow = tables.trips.find(t => t.id === tripId && !t.deleted_at);
    if (!tripRow) return null;
    if (!finTripPlans.has(tripId)) {
      const state = ['finished', 'done', 'cancelled'].includes(tripRow.status)
        ? 'closed'
        : (tripRow.status === 'in_progress' || tripRow.started_at ? 'running' : 'draft');
      finTripPlans.set(tripId, {
        trip_id: tripId,
        state,
        plan_version: 1,
        revision: 1,
        vehicle_confirmed: state !== 'draft',
        vehicle_id: tripRow.vehicle_id || null,
        vehicle_label: tripRow.vehicle_label || '',
        launched_at: state !== 'draft' ? (tripRow.started_at || stamp) : null,
        launched_by: state !== 'draft' ? manager : null,
      });
    }
    const plan = finTripPlans.get(tripId);
    const linkedOrders = (tables.trip_service_orders || [])
      .filter(l => l.trip_id === tripId)
      .sort((a, b) => (a.ordinal ?? 0) - (b.ordinal ?? 0));
    const dep = depotInfo();
    linkedOrders.forEach((l, idx) => {
      const hasAny = finTripCircles.some(c => c.trip_id === tripId && c.task_id === l.order_id);
      if (hasAny) return;
      const ord = tables.service_orders.find(o => o.id === l.order_id);
      if (!ord) return;
      const site = resolveCircleSiteCoords(ord.id);
      const km = haversineKmMock(dep, site) || Number(tripRow.route_plan?.km || 0);
      const dh = km > 0 ? round3(km / 120) : 0;
      const wIds = finTaskWorks.filter(w => w.task_id === ord.id).map(w => w.id);
      const cid = `circle-${tripId.slice(-4)}-${ord.id.slice(-4)}`;
      const cState = plan.state === 'draft' ? 'draft' : 'fixed';
      const circleRow = {
        id: cid,
        trip_id: tripId,
        task_id: ord.id,
        ordinal: idx + 1,
        state: cState,
        plan_version: plan.plan_version,
        revision: 1,
        work_ids: wIds,
        work_date: ord.date_from || tripRow.date_from,
        route_km: km,
        drive_hours: dh,
        route_source: 'haversine',
        cancel_reason: null,
        cancelled_at: null,
        fixed_at: cState === 'fixed' ? (plan.launched_at || stamp) : null,
        snapshot: null,
      };
      finTripCircles.push(circleRow);
      if (cState === 'fixed') {
        circleRow.snapshot = computeMockCircleLive(tripRow, circleRow);
      }
    });
    return plan;
  };

  const computeTripPlanMetrics = (tripRow, plan) => {
    const cr = currentCostRate(tripRow.date_from || new Date().toISOString().slice(0, 10));
    const crewSet = new Set([...(tripRow.engineer_ids || []), ...(tripRow.lead_engineer ? [tripRow.lead_engineer] : [])]);
    const peopleCount = Math.max(1, crewSet.size || 1);
    const days = tripRow.date_from && tripRow.date_to
      ? Math.max(1, diffDaysIso(tripRow.date_from, tripRow.date_to) + 1)
      : 1;
    const nights = Math.max(0, days - 1);
    const routeKm = round2(tripRow.route_plan?.km ?? 0);
    const routeDriveH = round3(tripRow.route_plan?.drive_h ?? 0);
    const costKm = round2(routeKm * Number(cr?.km_cost ?? 0));
    const costPd = round2(days * peopleCount * Number(cr?.day_cost ?? 0));
    const costLg = round2(nights * peopleCount * Number(cr?.night_cost ?? 0));
    const planCost = {
      days,
      nights,
      people_count: peopleCount,
      km: costKm,
      per_diem: costPd,
      lodging: costLg,
      total: round2(costKm + costPd + costLg),
    };
    const allCircles = finTripCircles
      .filter(c => c.trip_id === tripRow.id)
      .sort((a, b) => (a.ordinal ?? 0) - (b.ordinal ?? 0));
    const active = allCircles.filter(c => c.state !== 'cancelled');
    const computedMap = new Map();
    for (const c of allCircles) {
      const comp = c.state === 'draft' || !c.snapshot
        ? computeMockCircleLive(tripRow, c)
        : c.snapshot;
      computedMap.set(c.id, comp);
    }
    const kmWeights = active.map(c => Number(computedMap.get(c.id)?.route_km ?? 0));
    const durWeights = active.map(c => Number(computedMap.get(c.id)?.duration_hours ?? 0));
    const kmShares = allocateMockAmounts(100, kmWeights);
    const durShares = allocateMockAmounts(100, durWeights);
    const splitKm = allocateMockAmounts(planCost.km, kmWeights);
    const splitPd = allocateMockAmounts(planCost.per_diem, durWeights);
    const splitLg = allocateMockAmounts(planCost.lodging, durWeights);
    const shareMap = new Map();
    active.forEach((c, idx) => {
      shareMap.set(c.id, {
        share_km_pct: kmShares[idx] ?? 0,
        share_duration_pct: durShares[idx] ?? 0,
        cost_km: splitKm[idx] ?? 0,
        cost_per_diem: splitPd[idx] ?? 0,
        cost_lodging: splitLg[idx] ?? 0,
        cost_total: round2((splitKm[idx] ?? 0) + (splitPd[idx] ?? 0) + (splitLg[idx] ?? 0)),
      });
    });
    return { cr, peopleCount, days, nights, routeKm, routeDriveH, planCost, allCircles, active, computedMap, shareMap };
  };

  const buildMockTaskCircles = (taskId, hideMoney) => {
    const linkedTripIds = new Set(
      (tables.trip_service_orders || []).filter(l => l.order_id === taskId).map(l => l.trip_id)
    );
    finTripCircles.filter(c => c.task_id === taskId).forEach(c => linkedTripIds.add(c.trip_id));
    const out = [];
    for (const tid of linkedTripIds) {
      const tripRow = tables.trips.find(t => t.id === tid && !t.deleted_at);
      if (!tripRow) continue;
      const plan = ensureMockTripPlan(tid);
      if (!plan) continue;
      const metrics = computeTripPlanMetrics(tripRow, plan);
      for (const c of metrics.allCircles) {
        if (c.task_id !== taskId) continue;
        const comp = metrics.computedMap.get(c.id);
        const share = metrics.shareMap.get(c.id) || { share_km_pct: 0, share_duration_pct: 0, cost_km: 0, cost_per_diem: 0, cost_lodging: 0, cost_total: 0 };
        out.push({
          circle_id: c.id,
          trip_id: c.trip_id,
          trip_status: tripRow.status,
          trip_date_from: tripRow.date_from,
          trip_date_to: tripRow.date_to,
          plan_state: plan.state,
          state: c.state,
          plan_version: c.plan_version,
          revision: c.revision,
          work_ids: comp.work_ids,
          route_km: comp.route_km,
          drive_hours: comp.drive_hours,
          work_hours: comp.work_hours,
          people_count: comp.people_count,
          work_date: comp.work_date,
          days: comp.days,
          nights: comp.nights,
          departure_at: comp.departure_at,
          return_at: comp.return_at,
          departure_local: comp.departure_iso,
          return_local: comp.return_iso,
          duration_hours: comp.duration_hours,
          layout_pieces: comp.layout_pieces,
          route_source: comp.route_source,
          warranty: comp.warranty,
          payer_profile_id: comp.payer_profile_id,
          payer_name: comp.payer_name,
          rates: hideMoney
            ? { km_rate: null, day_rate: null, night_rate: null }
            : { km_rate: comp.km_rate, day_rate: comp.day_rate, night_rate: comp.night_rate },
          income: hideMoney
            ? { km: null, per_diem: null, lodging: null, total: null }
            : comp.income,
          share_km_pct: c.state === 'cancelled' ? 0 : share.share_km_pct,
          share_duration_pct: c.state === 'cancelled' ? 0 : share.share_duration_pct,
          plan_cost_split: hideMoney
            ? { km: null, per_diem: null, lodging: null, total: null }
            : (c.state === 'cancelled'
              ? { km: 0, per_diem: 0, lodging: 0, total: 0 }
              : { km: share.cost_km, per_diem: share.cost_per_diem, lodging: share.cost_lodging, total: share.cost_total }),
          cancel_reason: c.cancel_reason,
          cancelled_at: c.cancelled_at,
        });
      }
    }
    return out;
  };

  const buildMockTripView = (tripId) => {
    const tripRow = tables.trips.find(t => t.id === tripId && !t.deleted_at);
    if (!tripRow) return null;
    const plan = ensureMockTripPlan(tripId);
    const hideMoney = role === 'engineer';
    const metrics = computeTripPlanMetrics(tripRow, plan);
    const { cr, peopleCount, days, nights, routeKm, routeDriveH, planCost, allCircles, active, computedMap, shareMap } = metrics;

    const routerKmSum = round2(active.reduce((s, c) => s + Number(computedMap.get(c.id)?.route_km ?? 0), 0));
    const incKm = round2(active.reduce((s, c) => s + Number(computedMap.get(c.id)?.income?.km ?? 0), 0));
    const incPd = round2(active.reduce((s, c) => s + Number(computedMap.get(c.id)?.income?.per_diem ?? 0), 0));
    const incLg = round2(active.reduce((s, c) => s + Number(computedMap.get(c.id)?.income?.lodging ?? 0), 0));
    const incTotal = round2(incKm + incPd + incLg);

    const attachedTasks = (tables.trip_service_orders || [])
      .filter(l => l.trip_id === tripId)
      .map(l => {
        const ord = tables.service_orders.find(o => o.id === l.order_id);
        if (!ord) return null;
        const j = tables.jobs.find(x => x.id === ord.job_id);
        const site = resolveCircleSiteCoords(ord.id);
        return {
          task_id: ord.id,
          task_number: ord.number,
          task_title: ord.title,
          client_name: j?.clients?.name || '',
          job_id: ord.job_id,
          work_date: ord.date_from || tripRow.date_from,
          site_lat: site.lat,
          site_lng: site.lng,
          has_circle: allCircles.some(c => c.task_id === ord.id && c.state !== 'cancelled'),
        };
      })
      .filter(Boolean);

    const circlesJson = allCircles.map(c => {
      const ord = tables.service_orders.find(o => o.id === c.task_id);
      const j = ord ? tables.jobs.find(x => x.id === ord.job_id) : null;
      const comp = computedMap.get(c.id);
      const share = shareMap.get(c.id) || { share_km_pct: 0, share_duration_pct: 0, cost_km: 0, cost_per_diem: 0, cost_lodging: 0, cost_total: 0 };
      const site = resolveCircleSiteCoords(c.task_id);
      const selectedSet = new Set(comp.work_ids);
      const worksDetail = (finTaskWorks.filter(w => w.task_id === c.task_id).sort((a, b) => a.position - b.position)).map(w => ({
        id: w.id,
        title: w.title,
        norm_hours: w.norm_hours,
        labor_hours: w.labor_hours,
        crew_size: w.crew_size,
        status: w.status,
        selected: selectedSet.has(w.id),
      }));
      const circleTerms = resolveMockTerms('circle', c.id);
      return {
        id: c.id,
        trip_id: c.trip_id,
        task_id: c.task_id,
        task_number: ord?.number ?? null,
        task_title: ord?.title ?? '',
        client_name: j?.clients?.name ?? '',
        job_id: ord?.job_id ?? null,
        job_number: j?.number ?? null,
        ordinal: c.ordinal,
        state: c.state,
        plan_version: c.plan_version,
        revision: c.revision,
        work_ids: comp.work_ids,
        works: worksDetail,
        work_date: comp.work_date,
        router_km: c.router_km ?? (comp.route_source==='manual'?null:comp.route_km),
        route_km: comp.route_km,
        drive_hours: comp.drive_hours,
        work_hours: comp.work_hours,
        people_count: comp.people_count,
        days: comp.days,
        nights: comp.nights,
        departure_at: comp.departure_at,
        return_at: comp.return_at,
        departure_local: comp.departure_iso,
        return_local: comp.return_iso,
        duration_hours: comp.duration_hours,
        layout_pieces: comp.layout_pieces,
        route_source: comp.route_source,
        site_lat: site.lat,
        site_lng: site.lng,
        warranty: comp.warranty,
        payer_profile_id: comp.payer_profile_id,
        payer_name: comp.payer_name,
        terms: circleTerms,
        rates: hideMoney
          ? { km_rate: null, day_rate: null, night_rate: null }
          : { km_rate: comp.km_rate, day_rate: comp.day_rate, night_rate: comp.night_rate },
        income: hideMoney
          ? { km: null, per_diem: null, lodging: null, total: null }
          : comp.income,
        share_km_pct: c.state === 'cancelled' ? 0 : share.share_km_pct,
        share_duration_pct: c.state === 'cancelled' ? 0 : share.share_duration_pct,
        plan_cost_split: hideMoney
          ? { km: null, per_diem: null, lodging: null, total: null }
          : (c.state === 'cancelled'
            ? { km: 0, per_diem: 0, lodging: 0, total: 0 }
            : { km: share.cost_km, per_diem: share.cost_per_diem, lodging: share.cost_lodging, total: share.cost_total }),
        cancel_reason: c.cancel_reason,
        cancelled_at: c.cancelled_at,
        fixed_at: c.fixed_at,
      };
    });

    const activeCount = active.length;
    const crewArr = [...new Set([...(tripRow.engineer_ids || []), ...(tripRow.lead_engineer ? [tripRow.lead_engineer] : [])])];
    const vehConfirmed = !!plan.vehicle_confirmed;
    const stage = plan.state === 'closed'
      ? 'closed'
      : plan.state === 'running'
        ? 'running'
        : (tripRow.vehicle_id && vehConfirmed && tripRow.date_from && tripRow.date_to && crewArr.length > 0 && activeCount > 0 ? 'ready_to_launch' : 'draft');
    const stageLabel = stage === 'draft' ? 'Подготовка плана выезда' : stage === 'ready_to_launch' ? 'Готов к запуску' : stage === 'running' ? 'Выезд в работе' : 'Закрыт';
    const nextTitle = stage === 'draft'
      ? (activeCount === 0 ? 'Привяжите хотя бы одно задание (круг)' : !tripRow.vehicle_id ? 'Выберите машину для выезда' : !vehConfirmed ? 'Подтвердите выбранную машину' : 'Заполните даты выезда и бригаду')
      : stage === 'ready_to_launch' ? 'Можно запускать выезд'
      : stage === 'running' ? 'План зафиксирован — принимайте выезд после возврата'
      : 'План выезда зафиксирован и закрыт';
    const nextHint = stage === 'ready_to_launch'
      ? 'Запуск заморозит круги, плановые тарифы, доли и себестоимость в снимок.'
      : stage === 'running'
        ? 'Можно добавить новый круг на маршруте, отменить круг без стоянок или перепланировать маршрут с причиной.'
        : (stage === 'draft' && !vehConfirmed && tripRow.vehicle_id ? 'Подтверждение автомобиля нужно для расчёта плановой себестоимости км и запуска.' : 'Снимок плана и кругов доступен только для чтения.');
    const currency = settings.currency || 'грн';

    return {
      trip_id: tripId,
      role,
      hide_money: hideMoney,
      currency,
      status: tripRow.status,
      state: plan.state,
      stage,
      editable: role === 'admin' && plan.state === 'draft',
      can_launch: role === 'admin' && stage === 'ready_to_launch',
      can_replan: role === 'admin' && plan.state === 'running',
      revision: plan.revision,
      plan_version: plan.plan_version,
      launched_at: plan.launched_at,
      launched_by: plan.launched_by,
      vehicle_confirmed: vehConfirmed,
      vehicle_id: tripRow.vehicle_id || null,
      vehicle_label: plan.vehicle_label || tripRow.vehicle_label || '',
      date_from: tripRow.date_from,
      date_to: tripRow.date_to,
      lead_engineer: tripRow.lead_engineer || null,
      engineer_ids: tripRow.engineer_ids || [],
      crew: crewArr,
      people_count: peopleCount,
      days,
      nights,
      depot: depotInfo(),
      attached_tasks: attachedTasks,
      route_km: routeKm,
      route_drive_h: routeDriveH,
      router_km_sum: routerKmSum,
      km_savings: round2(routerKmSum - routeKm),
      active_circle_count: activeCount,
      cost_rates: hideMoney
        ? { valid_from: null, km_cost: null, day_cost: null, night_cost: null, labor_cost: null }
        : { valid_from: cr?.valid_from || null, km_cost: cr?.km_cost ?? 0, day_cost: cr?.day_cost ?? 0, night_cost: cr?.night_cost ?? 0, labor_cost: cr?.labor_cost ?? 0 },
      plan_income: hideMoney
        ? { km: null, per_diem: null, lodging: null, total: null }
        : { km: incKm, per_diem: incPd, lodging: incLg, total: incTotal },
      plan_cost: hideMoney
        ? { days, nights, people_count: peopleCount, km: null, per_diem: null, lodging: null, total: null }
        : planCost,
      circles: circlesJson,
      history: structuredClone(finPlanHistory.filter(h => h.trip_id === tripId).slice().reverse()),
      stage_meta: {
        stage,
        label: stageLabel,
        next_title: nextTitle,
        next_hint: nextHint,
        compact_text: hideMoney
          ? `${stageLabel} · ${activeCount} кругов · ${routeKm} км`
          : `${stageLabel} · Приход ${incTotal} ${currency} · Себестоимость ${planCost.total} ${currency}`,
      },
    };
  };
  const buildMockTaskSummaries = (taskIds) => {
    const ids = Array.isArray(taskIds) && taskIds.length ? taskIds : tables.service_orders.map(o => o.id);
    const items = {};
    // Факт чел·ч и присутствие — как в fin_task_summaries: из приёмки факта и приёмки выездов.
    const st6 = globalThis.__finStage6, st7 = globalThis.__finStage7;
    const r3 = n => Math.round(Number(n || 0) * 1000) / 1000;
    const factOf = (tid, wid) => {
      const rows = st7 ? [...st7.facts.entries()].filter(([k]) => k.startsWith(tid + '|')).flatMap(([, list]) => list).filter(f => !wid || f.work_id === wid) : [];
      return rows.length ? r3(rows.reduce((a, f) => a + Object.values(f.hours || {}).reduce((x, y) => x + Number(y), 0), 0)) : null;
    };
    const factByPersonOf = tid => {
      const rows = st7 ? [...st7.facts.entries()].filter(([k]) => k.startsWith(tid + '|')).flatMap(([, list]) => list) : [];
      const acc = {};
      for (const f of rows) for (const [pid, h] of Object.entries(f.hours || {})) acc[pid] = r3((acc[pid] || 0) + Number(h || 0));
      return acc;
    };
    const presenceOf = tid => st6 ? [...st6.settlements.entries()].flatMap(([trip, settled]) => (settled.tasks || []).filter(t => t.task_id === tid).map(t => ({ trip_id: trip, hours: r3(t.hours) }))) : [];
    for (const tid of ids) {
      const v = buildMockTaskView(tid);
      if (!v) continue;
      const byPerson = factByPersonOf(tid);
      items[tid] = {
        fact_man_hours: factOf(tid),
        depot_accepted: !!st7?.depotAccepted?.has(tid) || !!st7?.facts?.has(tid + '|null'),
        fact_hours_by_person: byPerson,
        presence: presenceOf(tid),
        task_id: tid,
        chain_hours: trayHours[tid] ?? v.chain.hours,
        chain_person_name: v.chain.person_name,
        works_count: v.totals.works_count,
        done_works_count: v.totals.done_works_count,
        understaffed_count: v.totals.understaffed_count,
        materials_count: v.totals.materials_count,
        plan_man_hours: v.totals.plan_man_hours,
        has_warranty: v.works.some(w => !!w.terms?.warranty),
        has_service: v.works.some(w => !!w.is_service),
        works: v.works.map(w => ({
          id: w.id,
          catalog_id: w.catalog_id,
          title: w.title,
          labor_hours: w.labor_hours,
          crew_size: w.crew_size,
          norm_hours: w.norm_hours,
          norm_raised: w.norm_raised,
          team_size: w.team_size,
          plan_man_hours: w.plan_man_hours,
          fact_man_hours: factOf(tid, w.id),
          status: w.status,
          done_hours: w.status === 'done' ? w.plan_man_hours : 0,
          warranty: !!w.terms?.warranty,
          is_service: !!w.is_service,
          understaffed: !!w.flag_understaffed,
        })),
        materials: v.works.flatMap(w => w.materials.map(m => ({
          id: m.id,
          work_id: w.id,
          stock_id: m.stock_id,
          title: m.title,
          unit: m.unit,
          qty_plan: m.qty_plan,
        }))),
      };
    }
    return { items };
  };
  const syncTaskWorkCrewOnParticipants = (taskId, participants) => {
    const pSet = new Set(participants || []);
    const works = finTaskWorks.filter(w => w.task_id === taskId);
    for (const w of works) {
      const removed = finTaskWorkCrew.some(c => c.work_id === w.id && !pSet.has(c.profile_id));
      if (!removed) continue;
      if (w.status === 'done') {
        return finError('work_has_fact', 'Нельзя убрать участника с выполненной работой.', 'engineer_ids');
      }
      for (let i = finTaskWorkCrew.length - 1; i >= 0; i--) {
        if (finTaskWorkCrew[i].work_id === w.id && !pSet.has(finTaskWorkCrew[i].profile_id)) {
          finTaskWorkCrew.splice(i, 1);
        }
      }
      if (w.norm_raised) {
        w.norm_raised = false;
        w.norm_hours = round3(w.labor_hours / w.crew_size);
        w.revision += 1;
      }
    }
    return null;
  };
  const db = {
    auth: {
      getSession: async () => ({ data: { session: signedOut?null:session }, error: null }),
      getUser: async () => ({ data: { user: session.user }, error: null }),
      onAuthStateChange: () => ({
        data: { subscription: { unsubscribe() {} } },
      }),
    },
    storage:{from(bucket){return {
      async upload(path,blob){
        if(visitJourney!=='photos'||bucket!=='order-result-photos')return reject('storage.upload');
        if(uploadedWorkPhotos.has(path))return {error:{statusCode:'409',error:'Duplicate'}};
        uploadedWorkPhotos.set(path,blob);audit.workPhotoUploads.push({path,size:blob.size,type:blob.type});
        return {data:{path},error:null};
      },
      async createSignedUrl(path){
        if(!commentPhotos||bucket!=='comment-files')return reject('storage.createSignedUrl');
        audit.reads.push('storage:'+bucket);return {data:{signedUrl:commentPhoto(path)},error:null};
      },
      async createSignedUrls(paths){
        if(!commentPhotos||bucket!=='comment-files')return reject('storage.createSignedUrls');
        audit.reads.push('storage:'+bucket);return {data:paths.map(path=>({path,signedUrl:commentPhoto(path),error:null})),error:null};
      },
      async download(path){
        if(visitJourney!=='photos'||bucket!=='order-result-photos'||!uploadedWorkPhotos.has(path))return reject('storage.download');
        audit.workPhotoDownloads.push(path);
        return {data:uploadedWorkPhotos.get(path),error:null};
      }
    };}},
    from(table) {
      audit.reads.push(table);
      if (table === 'unassigned_tracks' || table === 'trips') gpsCodes();
      if(/^equipment_(models|families|manufacturers)$/.test(table))ensureFolders();
      let rows = structuredClone(tables[table] || []), queryError = null,
        single = false,
        head = false;
      if(table==='work_catalog'||table==='service_order_items'){
        audit.blockedWrites.push({table,action:'from'});
        queryError={code:'PGRST205',message:`Legacy ${table} table removed in Stage 4`};
      }
      if(legacyCrewMissing&&role==='engineer'&&table==='trips')rows=rows.filter(t=>t.id!==trip);
      const result = () => ({
        data: queryError || head ? null : withCodes(single ? rows[0] || null : rows, CODE_LETTER[table] ?? null),
        count: rows.length,
        error: queryError,
      });
      const b = {
        select: (_cols, opts) => {
          head = !!opts?.head;
          if(table==='jobs'&&_cols?.includes('service_orders!service_orders_job_id_fkey(')){
            // Список заявок читает и задания с их выездами (JOB_LINKS_SELECT).
            const links=_cols.includes('trip_service_orders(');
            const tripRow=id=>{const t=tables.trips.find(x=>x.id===id);return t?{id:t.id,number:t.number,code:t.code,status:t.status,date_from:t.date_from,date_to:t.date_to,deleted_at:t.deleted_at??null}:null;};
            const taskTrips=o=>[...new Set([...(tables.trip_service_orders||[]).filter(l=>l.order_id===o.id).map(l=>l.trip_id),...(o.trip_service_orders||[]).map(l=>l.trip_id)])].map(trip_id=>({trip_id,trips:tripRow(trip_id)}));
            rows=rows.map(job=>({...job,service_orders:tables.service_orders.filter(o=>o.job_id===job.id)
              .map(o=>({id:o.id,job_id:o.job_id,seed_request_id:o.seed_request_id,status:o.status,
                ...(links?{number:o.number,code:o.code,title:o.title,date_from:o.date_from,date_to:o.date_to,trip_service_orders:taskTrips(o)}:{})}))}));
          }
          if(_cols&&/\bservice_order_items\s*\(/.test(_cols)){
            audit.blockedWrites.push({table,action:'select',embed:'service_order_items'});
            queryError={code:'PGRST205',message:'Legacy service_order_items embed removed in Stage 4'};
          }
          if((table==='settings'||table==='settings_public')&&_cols){
            const dropped=['costs','tariffs','tariff_profiles'];
            const cols=_cols.split(',').map(c=>c.trim().split(':').at(-1).split('->')[0]);
            const hit=dropped.find(c=>cols.includes(c));
            if(hit){queryError={code:'PGRST204',message:`column ${table}.${hit} does not exist`};audit.blockedWrites.push({table,action:'select',column:hit});}
          }
          if(table==='service_orders'&&_cols){
            // Canonical task columns, verified against production schema.
            // Embedded relationships have their own fields; do not treat them as task columns.
            const columns=new Set('id,number,code,department_code,title,status,closed_with_remainder_at,work_mode,date_from,date_to,lead_engineer,engineer_ids,instructions,result_note,revision,legacy_trip_id,legacy_snapshot,created_by,created_at,updated_at,job_id,seed_request_id,curator_id,owner_id,equipment_id,deleted_at,deleted_status'.split(','));
            let depth=0,part='',parts=[];
            for(const char of _cols){if(char==='(')depth++;if(char===')')depth--;if(char===','&&!depth){parts.push(part);part='';}else part+=char;}parts.push(part);
            const missing=parts.filter(p=>!p.includes('(')).map(p=>p.trim().split(':').at(-1).split('->')[0]).find(p=>p!=='*'&&!columns.has(p));
            if(missing){queryError={code:'42703',message:`column ${table}.${missing} does not exist`};audit.queryErrors.push(queryError.message);}
          }
          return b;
        },
        eq: (k, v) => {
          rows = rows.filter((r) => r[k] === v);
          return b;
        },
        neq: (k, v) => {
          rows = rows.filter((r) => r[k] !== v);
          return b;
        },
        is: (k, v) => {
          rows = rows.filter((r) => (r[k] ?? null) === v);
          return b;
        },
        in: (k, v) => {
          rows = rows.filter((r) => v.includes(r[k]));
          return b;
        },
        gte: (k, v) => {
          rows = rows.filter((r) => r[k] >= v);
          return b;
        },
        lt: (k,v) => {rows=rows.filter(r=>r[k]<v);return b;},
        lte: (k, v) => {
          rows = rows.filter((r) => r[k] <= v);
          return b;
        },
        not: (key, operator, value) => {
          if(operator==='is')rows=rows.filter(row=>(row[key]??null)!==value);
          else if(operator==='eq')rows=rows.filter(row=>row[key]!==value);
          else if(operator==='in'){
            const values=String(value).replace(/^\(|\)$/g,'').split(',').map(x=>x.trim().replace(/^"|"$/g,''));
            rows=rows.filter(row=>!values.includes(String(row[key])));
          }else throw Error('Visual QA: unsupported not operator '+operator);
          return b;
        },
        or: () => b,
        ilike: (key,value) => {const text=value.slice(1,-1).replace(/\\([%_\\])/g,'$1').toLocaleLowerCase();rows=rows.filter(r=>String(r[key]||'').toLocaleLowerCase().includes(text));return b;},
        contains: () => b,
        order: () => b,
        limit: (n) => {
          rows = rows.slice(0, n);
          return b;
        },
        range: (a, z) => {
          rows = rows.slice(a, z + 1);
          return b;
        },
        single: () => {
          single = true;
          return b;
        },
        maybeSingle: () => {
          single = true;
          return b;
        },
        then: (resolve, reject) =>
          Promise.resolve(result()).then(resolve, reject),
      };
      for (const action of ["insert", "upsert", "update", "delete"])
        b[action] = (values) => {
          const out = (table==='settings'&&values&&['costs','tariffs','tariff_profiles'].some(k=>Object.hasOwn(values,k)))
            ? (audit.blockedWrites.push({name:table+'.'+action,values:structuredClone(values)}),{data:null,error:{code:'PGRST204',message:'Dropped column in settings'}})
            : reject(table + "." + action);
          return {
            then: (a, z) => Promise.resolve(out).then(a, z),
            select() {
              return this;
            },
            eq() {
              return this;
            },
          };
        };
      if(maintenancePlanJourney&&table==='maintenance_levels'){
        const chain=(method,values)=>{const filters=[];const c={eq(k,v){filters.push(r=>r[k]===v);return c;},in(k,v){filters.push(r=>v.includes(r[k]));return c;},select(){return c;},single(){return c;},
          then(a,z){if(role!=='admin')return Promise.resolve(reject('maintenance_levels.'+method)).then(a,z);
            const list=tables.maintenance_levels;
            if(method==='insert'){const row={id:'level-'+crypto.randomUUID().slice(0,8),...structuredClone(values)};list.push(row);}
            else{const hit=list.filter(r=>filters.every(f=>f(r)));if(method==='delete')hit.forEach(r=>list.splice(list.indexOf(r),1));else hit.forEach(r=>Object.assign(r,structuredClone(values)));}
            audit.maintenanceWrites.push({method,values:structuredClone(values??null)});return Promise.resolve({data:null,error:null}).then(a,z);}};return c;};
        b.insert=values=>chain('insert',values);b.update=values=>chain('update',values);b.delete=()=>chain('delete');
      }
      // Каталог техники: семейства и производители — справочники, модель ссылается на них.
      if(foldersJourney&&/^equipment_(models|families|manufacturers)$/.test(table)){
        const same=(a,b)=>String(a||'').trim().toLowerCase()===String(b||'').trim().toLowerCase();
        const used=id=>tables.equipment_models.some(m=>m.family_id===id||m.manufacturer_id===id);
        const write=(method,values)=>{const filters=[];const c={eq(k,v){filters.push(r=>r[k]===v);return c;},in(k,v){filters.push(r=>v.includes(r[k]));return c;},select(){return c;},single(){c.one=true;return c;},
          then(a,z){let out;const list=tables[table],folder=table!=='equipment_models';
            if(role!=='admin')out=reject(table+'.'+method);
            else if(method==='insert'){const rows=(Array.isArray(values)?values:[values]).map(v=>({id:table.slice(10,16)+'-'+crypto.randomUUID().slice(0,8),created_at:stamp,...structuredClone(v)}));
              if(folder&&rows.some(r=>list.some(x=>same(x.name,r.name))))out={data:null,error:{code:'23505',message:'duplicate key value violates unique constraint'}};
              else{list.push(...rows);syncFolders();out={data:c.one?structuredClone(rows[0]):structuredClone(rows),error:null};}}
            else{const hit=list.filter(r=>filters.every(f=>f(r)));
              if(method==='delete'){if(folder&&hit.some(h=>used(h.id)))out={data:null,error:{code:'23503',message:'violates foreign key constraint'}};else{hit.forEach(r=>list.splice(list.indexOf(r),1));out={data:null,error:null};}}
              else if(folder&&values?.name&&list.some(x=>!hit.includes(x)&&same(x.name,values.name)))out={data:null,error:{code:'23505',message:'duplicate key value violates unique constraint'}};
              else{const renamed=folder&&values?.name?hit.map(h=>[h.name,values.name]):[];hit.forEach(r=>Object.assign(r,structuredClone(values)));
                if(table==='equipment_families')for(const [from,to] of renamed)finCatalog.forEach(w=>{if(w.applicable_kinds?.includes(from))w.applicable_kinds=w.applicable_kinds.map(k=>k===from?to:k);});
                syncFolders();out={data:null,error:null};}}
            if(!out.error)audit.folderWrites.push({table,method,values:structuredClone(values??null)});
            return Promise.resolve(out).then(a,z);}};return c;};
        b.insert=v=>write('insert',v);b.update=v=>write('update',v);b.delete=()=>write('delete');
      }
      // Справочник: клиенты пишутся целиком, у точки — только привязка к клиенту.
      if(directoryJourney&&(table==='customers'||table==='clients')){
        const write=(method,values)=>{const ok=(v)=>({data:v,error:null});
          const chain={filters:[],eq(k,v){this.filters.push([k,v]);return this;},select(){return this;},single(){this.one=true;return this;},
            then(a,z){let out;
              if(method==='insert'){if(table!=='customers'){out={data:null,error:{message:'Visual QA: blocked clients.insert'}};}else{const row={id:'customer-'+crypto.randomUUID().slice(0,8),legal_name:'',tax_id:'',phone:'',email:'',contact_person:'',notes:'',deleted_at:null,...structuredClone(values)};tables.customers.push(row);audit.directoryWrites.push({table,method,values:structuredClone(values)});out=ok(this.one?row:[row]);}}
              else{if(table==='clients'&&Object.keys(values).some(k=>k!=='customer_id'))out={data:null,error:{message:'Visual QA: blocked clients.update'}};else{const rows=tables[table].filter(r=>this.filters.every(([k,v])=>r[k]===v));rows.forEach(r=>Object.assign(r,structuredClone(values)));audit.directoryWrites.push({table,method,values:structuredClone(values),filters:this.filters});out=ok(this.one?rows[0]||null:rows);}}
              return Promise.resolve(out).then(a,z);}};return chain;};
        b.insert=values=>write('insert',values);b.update=values=>write('update',values);
      }
      if(canonicalPlanner&&table==='staff_day')b.upsert=async row=>{
        if(staffDayDelay)await new Promise(resolve=>setTimeout(resolve,staffDayDelay));if(staffDayFailures>0){staffDayFailures--;return {data:null,error:{message:'Тест: связь прервана при сохранении'}};}
        const allowed=role==='admin'&&[engineer,other].includes(row.engineer)&&/^\d{4}-\d{2}-\d{2}$/.test(row.date),valid=allowed&&Number.isFinite(row.start_h)&&Number.isFinite(row.end_h)&&row.start_h>=0&&(row.end_h>row.start_h||row.start_h===0&&row.end_h===0&&row.tol_h===0)&&row.end_h+row.tol_h<=24;
        if(!valid)return Promise.resolve(reject('staff_day.upsert'));
        audit.staffDayWrites.push(structuredClone(row));const prior=tables.staff_day.find(r=>r.engineer===row.engineer&&r.date===row.date);if(prior)Object.assign(prior,structuredClone(row));else tables.staff_day.push(structuredClone(row));
        localStorage.setItem('qa:planner-staff-days',JSON.stringify(tables.staff_day));return Promise.resolve({data:[structuredClone(row)],error:null});
      };
      if(canonicalPlanner&&table==='staff_day')for(const method of ['update','delete'])b[method]=values=>{
        const conditions=[];const chain={eq:(k,v)=>{conditions.push([k,v]);return chain;},is:(k,v)=>{conditions.push([k,v]);return chain;},select:async()=>{
          if(role!=='admin')return reject('staff_day.'+method);
          const matched=tables.staff_day.filter(row=>conditions.every(([k,v])=>(row[k]??null)===v));
          for(const row of matched){if(method==='delete')tables.staff_day.splice(tables.staff_day.indexOf(row),1);else Object.assign(row,structuredClone(values));audit.staffDayWrites.push({action:method,engineer:row.engineer,date:row.date,...(values||{})});}
          localStorage.setItem('qa:planner-staff-days',JSON.stringify(tables.staff_day));return {data:matched.map(row=>({engineer:row.engineer,date:row.date})),error:null};
        }};return chain;
      };
      if(entityJourney&&Object.values(activityConfig).some(c=>c.table===table))b.insert=record=>{
        const config=Object.values(activityConfig).find(c=>c.table===table),target=config.rows.find(r=>r.id===record[config.key]);
        const allowed=target&&(role!=='engineer'||target.engineer_ids?.includes(session.user.id)||[target.owner_id,target.curator_id].includes(session.user.id));
        const valid=allowed&&record.author_id===session.user.id&&typeof record.body==='string'&&record.body.trim().length>0&&record.body.length<=4000;
        const out=valid?{data:[{...structuredClone(record),id:crypto.randomUUID(),created_at:stamp,pinned_at:null,pinned_by:null}],error:null}:{data:null,error:{message:'Комментарий недоступен или не заполнен',code:'42501'}};
        if(valid){(tables[table]??=[]).push(out.data[0]);audit.entityWrites.push({table,action:'insert',record:structuredClone(record)});}
        return {then:(a,z)=>Promise.resolve(out).then(a,z),select(){return this;},single(){return this;}};
      };
      if(scheduleJourney&&['trips','jobs'].includes(table))b.update=record=>{
        if(Object.keys(record).some(k=>!['day_plan','date_from','date_to'].includes(k)))return {eq:()=>Promise.resolve(reject(table+'.update'))};
        return {eq:async(key,id)=>{const target=tables[table].find(row=>row[key]===id);if(!target)return {error:{message:'Missing synthetic row'}};
          Object.assign(target,structuredClone(record));audit.scheduleWrites.push({table,id,record:structuredClone(record)});return {data:null,error:null};}};
      };
      if(stage6AcceptJourney&&table==='trips')b.update=record=>{
        if(Object.keys(record).some(k=>!['fact_km','fact_km_source','fact_km_note'].includes(k)))return {eq:()=>Promise.resolve(reject(table+'.update'))};
        return {eq:async(key,id)=>{const target=tables.trips.find(row=>row[key]===id);if(!target)return {error:{message:'Missing synthetic row'}};
          Object.assign(target,structuredClone(record));return {data:null,error:null};}};
      };
      return b;
    },
    async rpc(name,args={}) {
      audit.reads.push("rpc:" + name);
      if(name==='entity_code_directory'){gpsCodes();return {data:[...Object.entries(CODE_LETTER).flatMap(([table,letter])=>(tables[table]||[]).filter(r=>r.number!=null).map(r=>({id:r.id,kind:{jobs:'job',service_orders:'order',trips:'trip'}[table],number:r.number,code:r.code??mockCode(letter,r.number)}))),...(tables.trips||[]).filter(t=>t.gps_code).map(t=>({id:'trip:'+t.id,kind:'gps',number:null,code:t.gps_code})),...(tables.unassigned_tracks||[]).map(u=>({id:u.id,kind:'gps',number:null,code:u.code}))],error:null};}
      if(canonicalPlanner==='finishing'&&name==='trip_finish'){const row=tables.trips.find(t=>t.id===args.p_trip);if(row)row.status='finished';audit.tripFinish.push(structuredClone(args));return {data:'finished',error:null};}
      const admin=['fin_request_view','fin_task_economics_view','fin_period_finance','fin_event_costs'];
      const staff=['fin_task_summaries','fin_task_view','fin_task_fact_view','fin_terms_read','fin_catalog_list','fin_trip_view','fin_trip_fact_view'];
      if((role!=='admin'&&admin.includes(name))||(role==='logist'&&staff.includes(name))){
        (audit.denied??=[]).push(name);
        return {data:null,error:{code:'42501',message:'Недостаточно прав'}};
      }
      return db.dispatch(name,args);
    },
    async dispatch(name,args){
      if(name==='trip_effective_periods')return {data:Object.fromEntries(args.p_trips.map(id=>[id,tripPeriod(id)])),error:null};
      if(name==='trip_gps_build_status'){
        if(presenceRecoveryJourney!=='automatic')return {data:null,error:null};
        if(!audit.gpsReady)return {data:'building',error:null};
        const [,a,b]=tables.vehicle_positions;
        const segment={kind:'road',km:120,fromTs:a.ts,toTs:b.ts,fromPt:a,toPt:b,line:[[a.lng,a.lat],[b.lng,b.lat]]};
        tables.trip_tracks.push({trip_id:trip,km:120,updated_at:stamp,data:{km:120,trackKm:0,roadKm:120,segments:[segment]}});
        ride.workbench_revision++;ride.fact_km=120;ride.fact_km_source='track';
        return {data:'saved',error:null};
      }
      if(name==='trash_orders')return {data:trashJourney?[{id:'90000000-0000-4000-8000-000000000003',number:103,title:'Замена уплотнения насоса',deleted_at:'2026-10-05T11:15:00Z',deleted_status:'draft',job_number:101,client_name:'Коммунальное предприятие'}]:[],error:null};
      if([
        'entity_finance_read','entity_finance_adjust',
        'journal_road_read','journal_road_exceptions','journal_road_split_preview','journal_road_save',
        'entity_payment_terms_read','entity_payment_terms_save',
        'service_order_trip_results','service_order_trip_result_write','service_order_trip_review_queue',
        'service_order_work_session_create','service_order_work_session_delete',
        'gps_road_cut_draft_save',
        'entity_finance_config','service_order_trip_cost_summary',
        'trip_cost_allocation_read','trip_cost_allocation_save',
        'trip_presence_save_tasks','entity_activity_results','service_order_record_result'
      ].includes(name)
      ||(!remainderJourney&&['service_order_request_remainders','service_order_create_with_remainders','service_order_close_with_remainder'].includes(name))
      ||(!(visitJourney||standaloneWorkPlan||sessionJourney)&&['service_order_work_plan_save','service_order_work_part_save'].includes(name))){
        audit.blockedWrites.push({name,args:structuredClone(args)});
        return {data:null,error:{code:'PGRST202',message:'Dropped in Stage 2/4: '+name}};
      }
      if(name==="fin_carry_list")return {data:{items:[]},error:null};
      // Этап 3а: время событий графика по заявке в её расходе — как public.fin_event_costs (ставка часа 700).
      if(name==='fin_event_costs'){
        const at=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).map(x=>[x.type,x.value]));
        const today=`${at.year}-${at.month}-${at.day}`,hour=Number(at.hour)+Number(at.minute)/60,rate=700,r2=v=>Math.round(v*100)/100;
        const pick=args.p_people||null;
        const events=plannerEvents.filter(e=>!e.deleted_at&&e.kind!=='absence'&&e.job_id&&(!args.p_job_id||e.job_id===args.p_job_id)
          &&(!args.p_from||e.date>=args.p_from)&&(!args.p_to||e.date<=args.p_to)&&(!pick||e.people.some(x=>pick.includes(x))))
          .sort((a,b)=>a.date.localeCompare(b.date)||a.start_h-b.start_h||a.id.localeCompare(b.id)).map(e=>{
            const people=pick?e.people.filter(x=>pick.includes(x)):e.people;
            const state=e.date<today||e.date===today&&e.end_h<=hour?'done':e.date===today&&e.start_h<=hour?'now':'ahead';
            const hours=r2((e.end_h-e.start_h)*people.length),past_hours=state==='done'?hours:0;
            return {id:e.id,job_id:e.job_id,job_number:tables.jobs.find(j=>j.id===e.job_id)?.number??null,kind:e.kind,title:e.title,date:e.date,start_h:e.start_h,end_h:e.end_h,series_id:e.series_id||null,state,
              people:people.map(x=>({id:x,name:tables.profiles?.find(p=>p.id===x)?.full_name||'Сотрудник'})).sort((a,b)=>a.name.localeCompare(b.name)),
              hours,past_hours,rate,plan_cost:r2(hours*rate),fact_cost:r2(past_hours*rate)};
          });
        const total=k=>r2(events.reduce((a,e)=>a+e[k],0));
        return {data:{job_id:args.p_job_id||null,from:args.p_from||null,to:args.p_to||null,events,
          plan:{hours:total('hours'),cost:total('plan_cost')},fact:{hours:total('past_hours'),cost:total('fact_cost')},pending_hours:r2(total('hours')-total('past_hours'))},error:null};
      }
      if(name==='fin_task_view'){
        const view=buildMockTaskView(args.p_task_id);
        if(!view)return finError('not_found','Задание не найдено.','task_id','P0002');
        return {data:structuredClone(view),error:null};
      }
      if(name==='fin_task_summaries'){
        return {data:structuredClone(buildMockTaskSummaries(args.p_task_ids)),error:null};
      }
      if(name==='fin_work_save'){
        if(role!=='admin')return {data:null,error:{code:'42501',message:'Доступно только администратору.'}};
        const opKey=args.p_operation_id?`fin_work_save:${args.p_operation_id}`:null;
        if(opKey&&finIdempotency.has(opKey))return structuredClone(finIdempotency.get(opKey));
        const d=args.p_data||{};
        let workRow;
        if(args.p_work_id){
          workRow=finTaskWorks.find(w=>w.id===args.p_work_id);
          if(!workRow)return finError('not_found','Работа в смете не найдена.','work_id','P0002');
          if(workRow.status==='done')return finError('work_has_fact','Работа уже принята по факту.','work_id');
          if(workRow.revision!==Number(args.p_revision??0))return finError('revision_conflict','Работа изменилась, обновите смету.','revision','40001');
          if(d.reset_norm){
            workRow.norm_hours=round3(workRow.labor_hours/workRow.crew_size);
            workRow.norm_raised=false;
          }else{
            const nextTitle=d.title!=null?String(d.title).trim():workRow.title;
            const nextLabor=d.labor_hours!=null?Number(d.labor_hours):workRow.labor_hours;
            const nextCrew=d.crew_size!=null?parseInt(d.crew_size,10):workRow.crew_size;
            if(!nextTitle||nextTitle.length>300)return finError('invalid_title','Укажите название работы (1–300 символов).','title','22023');
            if(!Number.isFinite(nextLabor)||nextLabor<=0)return finError('invalid_labor_hours','Трудоёмкость должна быть больше 0.','labor_hours','22023');
            if(!Number.isInteger(nextCrew)||nextCrew<1||nextCrew>100)return finError('invalid_crew_size','Регламент должен быть от 1 до 100.','crew_size','22023');
            workRow.title=nextTitle;
            workRow.labor_hours=round3(nextLabor);
            workRow.crew_size=nextCrew;
            workRow.norm_hours=round3(workRow.labor_hours/workRow.crew_size);
            workRow.norm_raised=false;
          }
          workRow.revision+=1;
        }else{
          const ord=tables.service_orders.find(o=>o.id===args.p_task_id);
          if(!ord)return finError('not_found','Задание не найдено.','task_id','P0002');
          let cat=null;
          if(d.catalog_id){
            cat=finCatalog.find(c=>c.id===d.catalog_id);
            if(!cat)return finError('invalid_catalog','Выберите работу из каталога.','catalog_id','22023');
          }
          const title=cat?cat.name:String(d.title||'').trim();
          const laborHours=cat?Number(cat.labor_hours):Number(d.labor_hours);
          const crewSize=cat?Number(cat.crew_size):parseInt(d.crew_size??1,10);
          if(!title||title.length>300)return finError('invalid_title','Укажите название работы (1–300 символов).','title','22023');
          if(!Number.isFinite(laborHours)||laborHours<=0)return finError('invalid_labor_hours','Трудоёмкость должна быть больше 0.','labor_hours','22023');
          if(!Number.isInteger(crewSize)||crewSize<1||crewSize>100)return finError('invalid_crew_size','Регламент должен быть от 1 до 100.','crew_size','22023');
          const maxPos=finTaskWorks.filter(w=>w.task_id===ord.id).reduce((m,w)=>Math.max(m,w.position||0),0);
          workRow={
            id:crypto.randomUUID(),
            task_id:ord.id,
            catalog_id:cat?.id||null,
            title,
            labor_hours:round3(laborHours),
            crew_size:crewSize,
            norm_hours:round3(laborHours/crewSize),
            norm_raised:false,
            position:maxPos+1,
            status:'planned',
            done_at:null,
            revision:1,
          };
          finTaskWorks.push(workRow);
          for(const pid of ord.engineer_ids||[])finTaskWorkCrew.push({work_id:workRow.id,profile_id:pid});
        }
        const res={data:{work_id:workRow.id,view:structuredClone(buildMockTaskView(workRow.task_id))},error:null};
        if(opKey)finIdempotency.set(opKey,structuredClone(res));
        return res;
      }
      if(name==='fin_work_remove'){
        if(role!=='admin')return {data:null,error:{code:'42501',message:'Доступно только администратору.'}};
        const idx=finTaskWorks.findIndex(w=>w.id===args.p_work_id);
        if(idx<0)return finError('not_found','Работа в смете не найдена.','work_id','P0002');
        const w=finTaskWorks[idx];
        if(w.status==='done')return finError('work_has_fact','Нельзя удалить выполненную работу.','work_id');
        if(w.revision!==Number(args.p_revision??0))return finError('revision_conflict','Работа изменилась, обновите смету.','revision','40001');
        finTaskWorks.splice(idx,1);
        for(let i=finTaskWorkCrew.length-1;i>=0;i--)if(finTaskWorkCrew[i].work_id===w.id)finTaskWorkCrew.splice(i,1);
        for(let i=finTaskMaterials.length-1;i>=0;i--)if(finTaskMaterials[i].work_id===w.id)finTaskMaterials.splice(i,1);
        finTerms.delete(`work:${w.id}`);
        return {data:{view:structuredClone(buildMockTaskView(w.task_id))},error:null};
      }
      if(name==='fin_work_crew_set'){
        if(role!=='admin')return {data:null,error:{code:'42501',message:'Доступно только администратору.'}};
        const w=finTaskWorks.find(x=>x.id===args.p_work_id);
        if(!w)return finError('not_found','Работа в смете не найдена.','work_id','P0002');
        if(w.status==='done')return finError('work_has_fact','Нельзя менять команду выполненной работы.','work_id');
        if(w.revision!==Number(args.p_revision??0))return finError('revision_conflict','Работа изменилась, обновите смету.','revision','40001');
        const ord=tables.service_orders.find(o=>o.id===w.task_id);
        const allowed=new Set(finTaskParticipants(ord).map(p=>p.id));
        const nextIds=[...new Set(args.p_profile_ids||[])];
        if(nextIds.some(pid=>!allowed.has(pid)))return finError('non_participant','В команду работы можно назначать только участников задания.','profile_ids','22023');
        for(let i=finTaskWorkCrew.length-1;i>=0;i--)if(finTaskWorkCrew[i].work_id===w.id)finTaskWorkCrew.splice(i,1);
        for(const pid of nextIds)finTaskWorkCrew.push({work_id:w.id,profile_id:pid});
        if(w.norm_raised&&(nextIds.length===0||nextIds.length>=w.crew_size)){
          w.norm_raised=false;
          w.norm_hours=round3(w.labor_hours/w.crew_size);
        }
        w.revision+=1;
        return {data:{view:structuredClone(buildMockTaskView(w.task_id))},error:null};
      }
      if(name==='fin_work_raise_norm'){
        if(role!=='admin')return {data:null,error:{code:'42501',message:'Доступно только администратору.'}};
        const w=finTaskWorks.find(x=>x.id===args.p_work_id);
        if(!w)return finError('not_found','Работа в смете не найдена.','work_id','P0002');
        if(w.status==='done')return finError('work_has_fact','Нельзя менять норму выполненной работы.','work_id');
        if(w.revision!==Number(args.p_revision??0))return finError('revision_conflict','Работа изменилась, обновите смету.','revision','40001');
        const teamSize=finTaskWorkCrew.filter(c=>c.work_id===w.id).length;
        if(teamSize<=0||teamSize>=w.crew_size)return finError('not_understaffed','Поднятие нормы возможно только при неполной команде.','team_size','22023');
        w.norm_hours=round3(w.labor_hours/teamSize);
        w.norm_raised=true;
        w.revision+=1;
        return {data:{view:structuredClone(buildMockTaskView(w.task_id))},error:null};
      }
      if(name==='fin_material_save'){
        if(role!=='admin')return {data:null,error:{code:'42501',message:'Доступно только администратору.'}};
        const d=args.p_data||{};
        let matRow;
        if(args.p_material_id){
          matRow=finTaskMaterials.find(m=>m.id===args.p_material_id);
          if(!matRow)return finError('not_found','Материал не найден.','material_id','P0002');
          if(matRow.revision!==Number(args.p_revision??0))return finError('revision_conflict','Материал изменился, обновите смету.','revision','40001');
          const st=d.stock_id?tables.stock_catalog.find(s=>s.id===d.stock_id):null;
          const title=String(d.title??st?.name??matRow.title).trim();
          const unit=String(d.unit??st?.unit??matRow.unit).trim()||'шт';
          const qty=Number(d.qty_plan??matRow.qty_plan);
          const salePrice=Number(d.sale_price??st?.price??matRow.sale_price);
          const unitCost=Number(d.unit_cost??st?.cost??matRow.unit_cost);
          if(!title)return finError('invalid_title','Укажите наименование материала.','title','22023');
          if(!Number.isFinite(qty)||qty<=0)return finError('invalid_qty','Количество должно быть больше 0.','qty_plan','22023');
          Object.assign(matRow,{stock_id:d.stock_id??matRow.stock_id,title,unit,qty_plan:round3(qty),sale_price:round2(salePrice),unit_cost:round2(unitCost),revision:matRow.revision+1});
        }else{
          const w=finTaskWorks.find(x=>x.id===args.p_work_id);
          if(!w)return finError('not_found','Работа в смете не найдена.','work_id','P0002');
          const st=d.stock_id?tables.stock_catalog.find(s=>s.id===d.stock_id):null;
          const title=String(d.title??st?.name??'').trim();
          const unit=String(d.unit??st?.unit??'шт').trim()||'шт';
          const qty=Number(d.qty_plan??1);
          const salePrice=Number(d.sale_price??st?.price??0);
          const unitCost=Number(d.unit_cost??st?.cost??0);
          if(!title)return finError('invalid_title','Укажите наименование материала.','title','22023');
          if(!Number.isFinite(qty)||qty<=0)return finError('invalid_qty','Количество должно быть больше 0.','qty_plan','22023');
          matRow={id:crypto.randomUUID(),task_id:w.task_id,work_id:w.id,stock_id:d.stock_id||null,title,unit,qty_plan:round3(qty),sale_price:round2(salePrice),unit_cost:round2(unitCost),revision:1};
          finTaskMaterials.push(matRow);
        }
        return {data:{material_id:matRow.id,view:structuredClone(buildMockTaskView(matRow.task_id))},error:null};
      }
      if(name==='fin_material_remove'){
        if(role!=='admin')return {data:null,error:{code:'42501',message:'Доступно только администратору.'}};
        const idx=finTaskMaterials.findIndex(m=>m.id===args.p_material_id);
        if(idx<0)return finError('not_found','Материал не найден.','material_id','P0002');
        const matRow=finTaskMaterials[idx];
        if(matRow.revision!==Number(args.p_revision??0))return finError('revision_conflict','Материал изменился, обновите смету.','revision','40001');
        finTaskMaterials.splice(idx,1);
        return {data:{view:structuredClone(buildMockTaskView(matRow.task_id))},error:null};
      }
      if(name==='suggest_warranty'){
        return {data:{billable:true,reasons:[]},error:null};
      }
      if(name==='equipment_folder_merge'){
        if(!foldersJourney||role!=='admin')return {data:null,error:{code:'42501',message:'Нет прав'}};
        ensureFolders();const table=args.p_kind==='family'?'equipment_families':'equipment_manufacturers',col=args.p_kind==='family'?'family_id':'manufacturer_id';
        const from=tables[table].find(x=>x.id===args.p_from),to=tables[table].find(x=>x.id===args.p_to);if(!from||!to)return {data:null,error:{message:'Папка не найдена'}};
        let n=0;tables.equipment_models.forEach(m=>{if(m[col]===from.id){m[col]=to.id;n++;}});
        if(args.p_kind==='family')finCatalog.forEach(w=>{if(w.applicable_kinds?.includes(from.name))w.applicable_kinds=[...new Set(w.applicable_kinds.map(k=>k===from.name?to.name:k))];});
        tables[table].splice(tables[table].indexOf(from),1);syncFolders();audit.folderWrites.push({rpc:name,args:structuredClone(args)});return {data:n,error:null};
      }
      if(name==='fin_catalog_list'){
        const list=finCatalog.filter(w=>args.p_include_inactive||w.active!==false).sort((a,b)=>Number(b.active)-Number(a.active)||a.name.localeCompare(b.name));
        return {data:{items:structuredClone(list)},error:null};
      }
      if(name==='fin_catalog_save'){
        if(role!=='admin')return {data:null,error:{code:'42501',message:'Доступно только администратору.'}};
        const d=args.p_data||{};
        const title=String(d.name||'').trim();
        const laborHours=Number(d.labor_hours);
        const crewSize=parseInt(d.crew_size??1,10);
        if(!title||title.length>300)return {data:null,error:{code:'22023',message:'Укажите название работы (1–300 символов).',details:JSON.stringify({code:'invalid_name',target:'name'})}};
        if(!Number.isFinite(laborHours)||laborHours<=0)return {data:null,error:{code:'22023',message:'Трудоёмкость должна быть больше 0.',details:JSON.stringify({code:'invalid_labor_hours',target:'labor_hours'})}};
        if(!Number.isInteger(crewSize)||crewSize<1||crewSize>100)return {data:null,error:{code:'22023',message:'Регламент исполнителей должен быть от 1 до 100.',details:JSON.stringify({code:'invalid_crew_size',target:'crew_size'})}};
        const nextRow={
          id:args.p_id||crypto.randomUUID(),
          name:title,
          labor_hours:Math.round(laborHours*1000)/1000,
          crew_size:crewSize,
          norm_hours:Math.round((laborHours/crewSize)*10000)/10000,
          warranty_eligible:!!d.warranty_eligible,
          is_service:!!d.is_service,
          applicable_kinds:Array.isArray(d.applicable_kinds)?[...d.applicable_kinds]:[],
          model_ids:Array.isArray(d.model_ids)?[...d.model_ids]:[],
          materials:Array.isArray(d.materials)?structuredClone(d.materials):[],
          procedure:String(d.procedure||'').trim(),
          manuals:Array.isArray(d.manuals)?structuredClone(d.manuals):[],
          active:d.active!==false,
          revision:1,
        };
        let saved;
        if(args.p_id){
          const existing=finCatalog.find(w=>w.id===args.p_id);
          if(!existing)return {data:null,error:{code:'P0002',message:'Работа не найдена.',details:JSON.stringify({code:'not_found',target:'id'})}};
          if(Number(args.p_revision)!==Number(existing.revision??1))return {data:null,error:{code:'40001',message:'Данные работы изменились.',details:JSON.stringify({code:'revision_conflict'})}};
          Object.assign(existing,nextRow,{revision:existing.revision+1});
          saved=existing;
        }else{
          finCatalog.push(nextRow);
          saved=nextRow;
        }
        const sorted=[...finCatalog].sort((a,b)=>Number(b.active)-Number(a.active)||a.name.localeCompare(b.name));
        return {data:{item:structuredClone(saved),list:structuredClone(sorted)},error:null};
      }
      if(name==='fin_tariffs_list'){
        if(role!=='admin')return {data:null,error:{code:'42501',message:'Доступно только администратору.'}};
        return {data:buildTariffsView(args.p_include_inactive!==false),error:null};
      }
      if(name==='fin_tariff_save'){
        if(role!=='admin')return {data:null,error:{code:'42501',message:'Доступно только администратору.'}};
        const d=args.p_data||{};
        const title=String(d.name||'').trim();
        if(!title)return {data:null,error:{code:'22023',message:'Укажите название тарифа.',details:JSON.stringify({code:'invalid_name',target:'name'})}};
        const rateKeys=['work_rate_paid','work_rate_warranty','work_rate_depot','km_rate','day_rate','night_rate'];
        const parsedRates={};
        for(const k of rateKeys){
          const v=d[k]==null||d[k]===''?0:Number(d[k]);
          if(!Number.isFinite(v)||v<0)return {data:null,error:{code:'22023',message:'Ставка не может быть отрицательной.',details:JSON.stringify({code:'invalid_rate',target:k})}};
          parsedRates[k]=Math.round(v*100)/100;
        }
        const active=d.active!==false;
        const defPaid=active&&!!d.default_for_paid;
        const defWarr=active&&!!d.default_for_warranty;
        if(defPaid)finProfiles.forEach(p=>{if(p.id!==args.p_id)p.default_for_paid=false;});
        if(defWarr)finProfiles.forEach(p=>{if(p.id!==args.p_id)p.default_for_warranty=false;});
        const nextRow={
          id:args.p_id||crypto.randomUUID(),
          name:title,
          ...parsedRates,
          requisites:String(d.requisites||'').trim(),
          materials_at_cost:!!d.materials_at_cost,
          default_for_paid:defPaid,
          default_for_warranty:defWarr,
          active,
          revision:1,
        };
        let saved;
        if(args.p_id){
          const existing=finProfiles.find(p=>p.id===args.p_id);
          if(!existing)return {data:null,error:{code:'P0002',message:'Профиль тарифа не найден.',details:JSON.stringify({code:'not_found',target:'id'})}};
          if(Number(args.p_revision)!==Number(existing.revision??1))return {data:null,error:{code:'40001',message:'Профиль изменился, обновите страницу.',details:JSON.stringify({code:'revision_conflict'})}};
          Object.assign(existing,nextRow,{revision:existing.revision+1});
          saved=existing;
        }else{
          finProfiles.push(nextRow);
          saved=nextRow;
        }
        return {data:{item:structuredClone(saved),view:buildTariffsView(true)},error:null};
      }
      if(name==='fin_cost_rates_save'){
        if(role!=='admin')return {data:null,error:{code:'42501',message:'Доступно только администратору.'}};
        const validFrom=String(args.p_valid_from||'').trim();
        if(!validFrom)return {data:null,error:{code:'22023',message:'Укажите дату начала действия ставок.',details:JSON.stringify({code:'invalid_valid_from',target:'valid_from'})}};
        const maxDate=finCostRates.reduce((m,r)=>r.valid_from>m?r.valid_from:m,'');
        if(maxDate&&validFrom<=maxDate){
          return {data:null,error:{code:'22023',message:`Дата действия должна быть позже последней сохранённой (${maxDate}). Ставки себестоимости не изменяются задним числом.`,details:JSON.stringify({code:'invalid_valid_from',target:'valid_from'})}};
        }
        const d=args.p_data||{};
        const keys=['km_cost','labor_cost','day_cost','night_cost'];
        const parsed={};
        for(const k of keys){
          const v=d[k]==null||d[k]===''?0:Number(d[k]);
          if(!Number.isFinite(v)||v<0)return {data:null,error:{code:'22023',message:'Ставка не может быть отрицательной.',details:JSON.stringify({code:'invalid_cost',target:k})}};
          parsed[k]=Math.round(v*100)/100;
        }
        const added={id:crypto.randomUUID(),valid_from:validFrom,...parsed,created_at:new Date().toISOString()};
        finCostRates.push(added);
        return {data:{item:structuredClone(added),view:buildTariffsView(true)},error:null};
      }
      if(name==='fin_flow_alerts')return {data:{gps:[],review:[]},error:null};
      if(name==='fin_flow_review'){
        const link={job_id:job,job:101,job_status:'done',task_id:order,task:207,task_status:'draft'};
        return {data:{drafts:[{...link,trip_id:trip,trip:58}],unfinished:[link],unsigned:[{trip_id:trip,trip:58}]},error:null};
      }
      if(name==='fin_flow_overview'){
        const id=args.p_id,k=args.p_kind, money=role==='admin';
        const tasks=tables.service_orders.filter(o=>k==='order'?o.id===id:k==='job'?o.job_id===id:tables.trip_service_orders.some(x=>x.trip_id===id&&x.order_id===o.id));
        const jobs=tables.jobs.filter(j=>k==='job'?j.id===id:tasks.some(o=>o.job_id===j.id));
        const trips=tables.trips.filter(t=>!t.deleted_at&&(k==='trip'?t.id===id:tables.trip_service_orders.some(x=>x.trip_id===t.id&&tasks.some(o=>o.id===x.order_id))));
        const record=(k==='order'?tasks:k==='job'?jobs:trips)[0];
        if(!record)return {data:null,error:{message:'Нет данных'}};
        const tv=k==='trip'?buildMockTripView(id):null;
        const source=!money||k==='trip'?null:k==='job'?
          (await db.dispatch('fin_request_view',{p_job_id:id})).data:
          (await db.dispatch('fin_task_economics_view',{p_task_id:id})).data;
        const econ=!money?{}:k==='job'?source.plan_fact:k==='order'?source.economics:
          {plan:{income:tv.plan_income.total,cost:tv.plan_cost.total}};
        const workflow=source&&{
          closed:source.closed,is_depot:record.work_mode==='depot',depot_accepted:source.depot_accepted,
          economics:{hours:econ.hours},
          plan_fact:{tasks:source.plan_fact.tasks?.map(({task_id,closed,work_fact,trip_fact})=>({task_id,closed,work_fact,trip_fact})),
            trips:source.plan_fact.trips.map(({trip_id,status,accepted,plan,fact})=>({trip_id,status,accepted,plan:{km:plan?.km??null},fact:fact?{km:fact.km}:null})),
            work_count:source.plan_fact.works?.length,works_without_fact:source.plan_fact.works_without_fact}
        };
        const who=x=>people.find(p=>p.id===x)?.full_name;
        return {data:{id,money,workflow,
          progress:role==='engineer'&&k!=='trip'?tasks.map(t=>({id:t.id,number:t.number,title:t.title,
            works:finTaskWorks.filter(w=>w.task_id===t.id).map(w=>({title:w.title,plan:w.norm_hours,fact:null})),
            trips:trips.filter(r=>tables.trip_service_orders.some(x=>x.trip_id===r.id&&x.order_id===t.id)).map(r=>({id:r.id,number:r.number,plan:42,fact:null}))})):undefined,
          status:record.status,locked:['in_progress','done','completed'].includes(record.status),
          info:{description:record.notes||record.instructions||record.title,lead:who(record.lead_engineer),team:record.engineer_ids?.map(who).join(', '),
            client:jobs[0]?.clients?.name,from:record.date_from,to:record.date_to,hours:econ.plan?.man_hours,km:tv?.route_km,
            vehicle:tv?.vehicle_label||tables.vehicles.find(x=>x.id===record.vehicle_id)?.name,points:record.route_stops?.length},
          plan:econ.plan,fact:econ.fact,terms:!money?null:k==='trip'?{payer_name:'Клієнт',router:tv.router_km_sum,savings:tv.km_savings}:resolveMockTerms(k==='order'?'task':k,id),
          jobs:jobs.map(r=>({id:r.id,number:r.number,title:r.clients?.name,status:r.status,detail:r.notes})),
          tasks:tasks.map(r=>({id:r.id,number:r.number,title:r.title,status:r.status,missing:!r.lead_engineer,detail:who(r.lead_engineer)})),
          trips:trips.map(r=>({id:r.id,accepted:!!globalThis.__finStage6?.settlements.has(r.id),number:r.number,title:r.vehicle_label||tables.vehicles.find(x=>x.id===r.vehicle_id)?.name,status:r.status,detail:r.date_from})),
          works:finTaskWorks.filter(w=>w.task_id===id).map(w=>({id:w.id,title:w.title,status:w.status,detail:w.norm_hours+' чел·ч'}))
        },error:null};
      }
      if(name==='fin_price_change'){
        const t=args.p_terms,quote={total:2400,rows:[{key:'w',label:'Работы',amount:2400}]};
        const locked=tables.jobs.some(j=>j.id===args.p_job&&j.status==='in_progress')||
          tables.service_orders.some(o=>o.job_id===args.p_job&&!['draft','assigned','cancelled'].includes(o.status));
        if(!args.p_mode)return {data:{token:'mock',locked,before:quote,planned:quote,started:locked?{total:2800,rows:[{...quote.rows[0],amount:2800}]}:null},error:null};
        return db.rpc('fin_terms_set',{p_scope_kind:'job',p_scope_id:args.p_job,p_operation_id:args.p_operation_id,p_revision:t.revision,
          p_payer_profile_id:t.payer_profile_id,p_warranty:t.warranty,p_special_rate:t.special_rate,p_reason:t.reason});
      }
      if(name==='fin_launch_group'){
        const tr=tables.trips.find(t=>t.id===args.p_trip);
        if(finGolden&&tr?.id!==trip){
          const plan=ensureMockTripPlan(tr.id);
          const tasks=tables.service_orders.filter(o=>tables.trip_service_orders.some(l=>l.trip_id===tr.id&&l.order_id===o.id));
          const jobs=tables.jobs.filter(j=>tasks.some(o=>o.job_id===j.id));
          const count=tasks.filter(o=>o.status!=='in_progress').length;
          const token=tr.id+'-'+plan.revision;
          if(!args.p_operation_id)return {data:{token,revision:plan.revision,number:tr.number,vehicle:tr.vehicle_label,
            count,jobs:jobs.map(({id,number,status})=>({id,number,status})),problems:[],crew:[],
            tasks:tasks.map(o=>({id:o.id,job_id:o.job_id,number:o.number,title:o.title,status:o.status,
              lead:o.lead_engineer,person:people.find(p=>p.id===o.lead_engineer)?.full_name}))},error:null};
          if(args.p_token!==token)return finError('revision_conflict','Состав изменён','revision','40001');
          const result=await db.rpc('fin_trip_launch',{p_operation_id:args.p_operation_id,p_trip_id:tr.id,
            p_revision:plan.revision,p_confirm_vehicle:true});
          if(result.error)return result;
          for(const row of [...jobs,...tasks])row.status='in_progress';
          return {data:{status:'started',count},error:null};
        }
        if(!args.p_operation_id)return {data:{token:'mock',number:tr?.number,vehicle:tr?.vehicle_label,count:1,problems:[],
          jobs:[{id:job,number:request.number,status:'planned'}],tasks:[{id:order,job_id:job,number:task.number,title:task.title,status:'draft'}],
          crew:[{id:engineer,name:'Инженер'}]},error:null};
        if(!args.p_assignments[order])return {data:null,error:{message:'Не назначен инженер'}};
        tr.status=task.status=request.status='in_progress';
        return {data:{status:'started',count:1},error:null};
      }
      if(name==='fin_terms_read'){
        const resolved=resolveMockTerms(args.p_scope_kind,args.p_scope_id);
        if(!resolved)return {data:null,error:{code:'P0002',message:'Карточка не найдена.',details:JSON.stringify({code:'not_found',target:'scope_id'})}};
        return {data:structuredClone(resolved),error:null};
      }
      if(name==='fin_terms_set'){
        if(role!=='admin')return {data:null,error:{code:'42501',message:'Доступно только администратору.'}};
        const key=`${args.p_scope_kind}:${args.p_scope_id}`;
        if(!resolveMockTermsRaw(args.p_scope_kind,args.p_scope_id))return {data:null,error:{code:'P0002',message:'Карточка не найдена.',details:JSON.stringify({code:'not_found',target:'scope_id'})}};
        const prev=finTerms.get(key);
        const actualRev=prev?.revision??0;
        if(actualRev!==Number(args.p_revision??0)){
          return {data:null,error:{code:'40001',message:'Условия оплаты изменились, обновите карточку.',details:JSON.stringify({code:'revision_conflict'})}};
        }
        if(args.p_special_rate!=null&&(!Number.isFinite(Number(args.p_special_rate))||Number(args.p_special_rate)<0)){
          return {data:null,error:{code:'22023',message:'Спецставка не может быть отрицательной.',details:JSON.stringify({code:'invalid_special_rate',target:'special_rate'})}};
        }
        finTerms.set(key,{
          warranty:args.p_warranty??null,
          payer_profile_id:args.p_payer_profile_id??null,
          special_rate:args.p_special_rate!=null?Math.round(Number(args.p_special_rate)*100)/100:null,
          reason:String(args.p_reason||'').trim(),
          revision:actualRev+1,
        });
        return {data:structuredClone(resolveMockTerms(args.p_scope_kind,args.p_scope_id)),error:null};
      }
      // ---- Этап 7: факт задания, закрытие, итоги заявки ----
      if(['fin_review_queue','fin_review_open_ids','fin_review_resolve'].includes(name)){
        const review=globalThis.__finReview||(globalThis.__finReview={resolved:new Set(),flags:reviewQueueJourney?[
          {flag_id:'review-trip',kind:'trip',entity_id:'30000000-0000-4000-8000-000000000001',number:1,title:'',date:'2026-10-05',reason:'Подтверждён по старым правилам — примите выезд заново',rereview:true,legacy:{revenue:9500,cost:3953.88,km:87.4},new:{revenue:11175.81,cost:7242.3,km:87.4},diff:{revenue:1675.81,cost:3288.42},extra:{stays_undecided:1,issues:0,tasks:2}},
          {flag_id:'review-task',kind:'task',entity_id:'20000000-0000-4000-8000-000000000001',number:1,title:'Плановое ТО',date:'2026-10-05',reason:'Материал перенесён без привязки к работе — проверьте',rereview:false,legacy:null,new:{revenue:4200,cost:1800,hours:3},diff:null,extra:{data_check:true}},
          {flag_id:'review-job',kind:'job',entity_id:'10000000-0000-4000-8000-000000000001',number:1,title:'',date:'2026-10-05',reason:'Выполнена по старым правилам — итоги пересчитаются после закрытия заданий',rereview:true,legacy:{revenue:12000,cost:5100},new:{revenue:0,cost:0},diff:{revenue:-12000,cost:-5100},extra:{tasks_total:2,tasks_closed:0}}
        ]:[]});
        const settled=globalThis.__finStage6?.settlements;
        const open=()=>review.flags.filter(f=>!review.resolved.has(f.flag_id)&&!(f.kind==='trip'&&settled?.has(f.entity_id)));
        if(name==='fin_review_queue')return {data:{items:open(),open:open().length,total:review.flags.length},error:null};
        if(name==='fin_review_open_ids'){const ids=k=>[...new Set(open().filter(f=>f.kind===k).map(f=>f.entity_id))];return {data:{trip:ids('trip'),task:ids('task'),job:ids('job')},error:null};}
        const flag=review.flags.find(f=>f.flag_id===args.p_flag_id);
        if(!flag)return {data:null,error:{message:'Флаг не найден.',code:'P0002',details:'{"code":"not_found"}'}};
        if(flag.rereview&&flag.kind!=='job')return {data:null,error:{message:'Выезд снимается с перепроверки приёмкой.',code:'55000',details:'{"code":"use_trip_accept"}'}};
        review.resolved.add(flag.flag_id);
        return {data:{flag_id:flag.flag_id,resolved:true},error:null};
      }
      if(['fin_task_fact_view','fin_work_fact_save','fin_task_close','fin_task_reopen','fin_task_economics_view','fin_request_view'].includes(name)){
        const st6=globalThis.__finStage6||(globalThis.__finStage6={hours:new Map(),settlements:new Map()});
        const st7=globalThis.__finStage7||(globalThis.__finStage7={facts:new Map(),materials:new Map(),closures:new Map()});
        const r3=v=>Math.round(Number(v||0)*1000)/1000;
        audit.stage7=audit.stage7||[];audit.stage7.push({name,args:structuredClone(args)});
        const task=id=>tables.service_orders.find(o=>o.id===id);
        const lead=o=>o?.lead_engineer||o?.engineer_ids?.[0]||'eng-1';
        const personName=id=>tables.profiles?.find(p=>p.id===id)?.full_name||'Инженер';
        const sources=taskId=>{
          const out=[];
          for(const link of tables.trip_service_orders.filter(r=>r.order_id===taskId)){
            const trip=tables.trips.find(t=>t.id===link.trip_id);if(!trip||trip.status==='cancelled')continue;
            const settled=st6.settlements.get(trip.id);
            out.push({kind:'trip',trip_id:trip.id,trip_number:trip.number??null,date_from:trip.date_from,accepted:!!settled,
              presence:settled?{[lead(task(taskId))]:Number(settled.tasks.find(t=>t.task_id===taskId)?.hours||0)}:{}});
          }
          return out;
        };
        const worksOf=taskId=>finTaskWorks.filter(w=>w.task_id===taskId);
        const people=(taskId,src)=>{
          const facts=st7.facts.get(taskId+'|'+src.trip_id)||[];
          return Object.entries(src.presence).map(([pid,avail])=>{
            const dist=r3(facts.reduce((a,f)=>a+Number(f.hours[pid]||0),0));
            return {profile_id:pid,full_name:personName(pid),available:r3(avail),distributed:dist,remainder:r3(avail-dist)};
          });
        };
        const crewOfWork=w=>finTaskWorkCrew.filter(c=>c.work_id===w.id).map(c=>c.profile_id);
        const suggestion=(taskId,src)=>{
          return Object.entries(src.presence).flatMap(([pid,avail])=>{
            const ws=worksOf(taskId).filter(w=>crewOfWork(w).includes(pid));
            const weights=ws.map(w=>Number(w.norm_hours));
            const sum=weights.reduce((a,b)=>a+b,0);
            if(!sum||!avail)return [];
            const parts=weights.map(n=>r3(avail*n/sum));
            const largest=weights.indexOf(Math.max(...weights));
            parts[largest]=r3(parts[largest]+avail-parts.reduce((a,b)=>a+b,0));
            return ws.map((w,i)=>({work_id:w.id,profile_id:pid,hours:parts[i]})).filter(r=>r.hours>0);
          });
        };
        const econ=taskId=>{
          const facts=[...st7.facts.entries()].filter(([k])=>k.startsWith(taskId+'|')).flatMap(([,v])=>v);
          const hours=r3(facts.reduce((a,f)=>a+Object.values(f.hours).reduce((x,y)=>x+Number(y),0),0));
          const presence=sources(taskId).reduce((a,s)=>a+Object.values(s.presence).reduce((x,y)=>x+y,0),0);
          const planHours=worksOf(taskId).reduce((a,w)=>a+Number(w.norm_hours),0);
          return {plan:{labor_revenue:r3(planHours*1050),labor_cost:r3(planHours*700),man_hours:planHours,materials_sale:0,materials_cost:0,transport_income:1500,transport_cost:1046.25,income:r3(planHours*1050+1500),cost:r3(planHours*700+1046.25)},
            fact:{labor_revenue:r3(hours*1050),labor_cost:r3(hours*700),man_hours:hours,materials_sale:0,materials_cost:0,transport_income:1750,transport_cost:1046.25,income:r3(hours*1050+1750),cost:r3(hours*700+1046.25)},
            hours:{presence:r3(presence),distributed:hours,remainder:r3(Math.max(0,presence-hours))},works:worksOf(taskId).length,unfinished_works:worksOf(taskId).filter(w=>w.status!=='done').length};
        };
        const view=taskId=>{
          const srcs=sources(taskId),e=econ(taskId),closure=st7.closures.get(taskId);
          return {task_id:taskId,number:task(taskId)?.number,status:task(taskId)?.status,is_depot:false,editable:role==='admin'&&!closure,hide_money:role!=='admin',
            sources:srcs.map(s=>s.accepted?{...s,people:people(taskId,s),facts:(st7.facts.get(taskId+'|'+s.trip_id)||[]).map(f=>({work_id:f.work_id,hours:f.hours,revenue_override:null})),materials:[],suggestion:suggestion(taskId,s)}:s),
            works:worksOf(taskId).map(w=>({id:w.id,title:w.title,status:w.status,norm_hours:w.norm_hours,labor_hours:w.labor_hours,crew:crewOfWork(w),warranty:false,materials:[]})),
            unaccepted_trips:srcs.filter(s=>!s.accepted).length,
            remainder_hours:srcs.filter(s=>s.accepted).reduce((a,s)=>a+people(taskId,s).reduce((x,p)=>x+Math.max(0,p.remainder),0),0),
            unfinished_works:e.unfinished_works,closed:!!closure,closure:closure?{closed_at:closure.closed_at,reason:closure.reason}:null,economics:e};
        };
        if(name==='fin_task_fact_view')return {data:view(args.p_task_id),error:null};
        if(name==='fin_work_fact_save'){
          const taskId=args.p_task_id,key=taskId+'|'+args.p_trip_id;
          if(st7.closures.has(taskId))return finError('task_closed','Задание закрыто — переоткройте его, чтобы изменить факт.','task_id','55000');
          const src=sources(taskId).find(s=>s.trip_id===args.p_trip_id);
          const facts=(args.p_works||[]).filter(w=>Object.values(w.hours||{}).some(h=>Number(h)>0)).map(w=>({work_id:w.work_id,hours:Object.fromEntries(Object.entries(w.hours).filter(([,h])=>Number(h)>0).map(([k,h])=>[k,r3(h)]))}));
          for(const [pid,avail] of Object.entries(src?.presence||{})){
            const used=facts.reduce((a,f)=>a+Number(f.hours[pid]||0),0);
            if(used>avail+0.0005)return finError('person_limit',`${personName(pid)}: распределено больше, чем присутствовал на выезде, на ${(used-avail).toFixed(3)} ч.`,'hours','22023');
          }
          for(const w of args.p_works||[]){const work=finTaskWorks.find(x=>x.id===w.work_id);if(work&&w.done!==undefined)work.status=w.done?'done':'planned';}
          st7.facts.set(key,facts);
          return {data:{task_id:taskId,trip_id:args.p_trip_id},error:null};
        }
        if(name==='fin_task_close'){
          const v=view(args.p_task_id);
          if(v.unaccepted_trips)return finError('trips_not_accepted',`Не принято выездов с этим заданием: ${v.unaccepted_trips}. Сначала примите их в сверке.`,'task_id','55000');
          if((v.remainder_hours>0.0005||v.unfinished_works>0)&&!String(args.p_reason||'').trim())return finError('reason_required',`${v.remainder_hours>0.0005?`Не распределено ${v.remainder_hours} ч присутствия. `:''}${v.unfinished_works?`Не завершено работ: ${v.unfinished_works}. `:''}Укажите причину закрытия.`,'reason','22023');
          st7.closures.set(args.p_task_id,{closed_at:'2026-10-05T18:00:00Z',reason:String(args.p_reason||'').trim()||null,result:v.economics});
          const o=task(args.p_task_id);if(o)o.status='completed';
          return {data:{task_id:args.p_task_id,closed:true},error:null};
        }
        if(name==='fin_task_reopen'){
          if(!String(args.p_reason||'').trim())return finError('reason_required','Укажите причину переоткрытия.','reason','22023');
          st7.closures.delete(args.p_task_id);const o=task(args.p_task_id);if(o)o.status='review';
          return {data:{task_id:args.p_task_id,closed:false},error:null};
        }
        if(name==='fin_task_economics_view'){
          const c=st7.closures.get(args.p_task_id),taskId=args.p_task_id;
          const facts=[...st7.facts.entries()].filter(([k])=>k.startsWith(taskId+'|')).flatMap(([,v])=>v);
          const works=worksOf(taskId).map(w=>{
            const mine=facts.filter(f=>f.work_id===w.id),h=r3(mine.reduce((a,f)=>a+Object.values(f.hours).reduce((x,y)=>x+Number(y),0),0));
            const ph=Number(w.norm_hours);
            return {work_id:w.id,title:w.title,status:w.status,norm_hours:w.norm_hours,team:['Инженер'],fact_people:mine.length?['Инженер']:[],
              plan:{man_hours:ph,labor_revenue:r3(ph*1050),labor_cost:r3(ph*700),materials_sale:0,materials_cost:0,income:r3(ph*1050),cost:r3(ph*700)},
              fact:mine.length?{man_hours:h,labor_revenue:r3(h*1050),labor_cost:r3(h*700),materials_sale:0,materials_cost:0,income:r3(h*1050),cost:r3(h*700)}:null};
          });
          const trips=sources(taskId).map(s=>{const t=tables.trips.find(x=>x.id===s.trip_id);const parts=(a,b,c)=>({km:a,per_diem:b,lodging:c});
            return {trip_id:s.trip_id,number:s.trip_number,status:t?.status,date_from:t?.date_from,date_to:t?.date_to,accepted:s.accepted,circle_km:128,
              plan:{km:128,income:1500,cost:1046.25,income_parts:parts(1000,300,200),cost_parts:parts(700,200,146.25)},
              fact:s.accepted?{km:87.4,income:1750,cost:1046.25,income_parts:parts(1250,300,200),cost_parts:parts(700,200,146.25)}:null};});
          return {data:{task_id:taskId,number:task(taskId)?.number,status:task(taskId)?.status,closed:!!c,closed_at:c?.closed_at,reason:c?.reason,economics:c?.result||econ(taskId),live:!c,
            plan_fact:{works,trips,plan_km:r3(trips.reduce((a,t)=>a+t.plan.km,0)),fact_km:trips.some(t=>t.fact)?r3(trips.reduce((a,t)=>a+(t.fact?.km||0),0)):null,
              circle_km:r3(trips.reduce((a,t)=>a+t.circle_km,0)),unaccepted_trips:trips.filter(t=>!t.accepted).length,works_without_fact:works.filter(w=>!w.fact).length}},error:null};
        }
        const requestPlanFact=ts=>{
          const keys=['labor_revenue','labor_cost','man_hours','materials_sale','materials_cost','transport_income','transport_cost','income','cost'];
          const plan=Object.fromEntries(keys.map(k=>[k,0])),fact=Object.fromEntries(keys.map(k=>[k,0]));
          let workFact=false,tripFact=false,workPending=false,tripPending=false;
          const tasks=ts.map(o=>{
            const c=st7.closures.get(o.id),e=c?.result||econ(o.id);
            const work=!!c||[...st7.facts.keys()].some(k=>k.startsWith(o.id+'|')&&st7.facts.get(k).length);
            const trip=sources(o.id).some(s=>s.accepted),known=work||trip;
            if(!c&&e.works>0&&(e.unfinished_works>0||!work))workPending=true;
            workFact=workFact||work;
            for(const k of keys){plan[k]=r3(plan[k]+Number(e.plan[k]||0));if(known)fact[k]=r3(fact[k]+Number(e.fact[k]||0));}
            return {task_id:o.id,number:o.number,title:o.title||'',status:o.status,closed:!!c,work_fact:work,trip_fact:trip,
              plan:{man_hours:e.plan.man_hours,income:e.plan.income,cost:e.plan.cost},
              fact:known?{man_hours:work?e.fact.man_hours:null,income:e.fact.income,cost:e.fact.cost}:null};
          });
          const ids=new Set(ts.map(o=>o.id));
          const trips=tables.trips.filter(t=>!t.deleted_at&&t.status!=='cancelled'&&tables.trip_service_orders.some(l=>l.trip_id===t.id&&ids.has(l.order_id))).map(t=>{
            const linked=tables.trip_service_orders.filter(l=>l.trip_id===t.id),mine=linked.filter(l=>ids.has(l.order_id)).length,share=mine/Math.max(1,linked.length);
            const settled=st6.settlements.get(t.id);
            if(settled)tripFact=true;else tripPending=true;
            return {trip_id:t.id,number:t.number??null,status:t.status,date_from:t.date_from,date_to:t.date_to,vehicle:t.vehicle_label||'',accepted:!!settled,
              plan:{km:r3(Number(t.route_plan?.km??120)*share),income:r3(1500*mine),cost:r3(1046.25*mine)},
              fact:settled?{km:r3(Number(settled.fact_km??t.fact_km??0)*share),income:r3(1750*mine),cost:r3(1046.25*mine)}:null};
          });
          const sumKm=(list,key)=>r3(list.reduce((a,t)=>a+Number(t[key]?.km||0),0));
          return {plan,fact:workFact||tripFact?fact:null,plan_km:sumKm(trips,'plan'),fact_km:tripFact?sumKm(trips.filter(t=>t.fact),'fact'):null,
            work_fact:workFact,trip_fact:tripFact,work_pending:workPending,trip_pending:tripPending,tasks,trips};
        };
        if(name==='fin_request_view'){
          const ts=tables.service_orders.filter(o=>o.job_id===args.p_job_id&&o.status!=='cancelled');
          const closed=ts.filter(o=>st7.closures.has(o.id));
          const sum=(k,g)=>closed.reduce((a,o)=>a+Number(st7.closures.get(o.id).result[g][k]||0),0);
          return {data:{job_id:args.p_job_id,tasks_total:ts.length,tasks_closed:closed.length,plan:{income:sum('income','plan'),cost:sum('cost','plan')},fact:{income:sum('income','fact'),cost:sum('cost','fact')},
            tasks:ts.map(o=>{const c=st7.closures.get(o.id);return {task_id:o.id,number:o.number,title:o.title||'',status:o.status,closed:!!c,reason:c?.reason||null,fact_income:c?.result.fact.income??null,fact_cost:c?.result.fact.cost??null};}),
            plan_fact:requestPlanFact(ts)},error:null};
        }
      }
      // ---- Этап 6: сверка и приёмка выезда ----
      if(['fin_trip_reopen_preview','fin_trip_reopen','fin_trip_accept_preview','fin_trip_accept','fin_stay_tasks_set','fin_trip_fact_view','fin_trip_income_correct','fin_gps_review_view','fin_stay_decide'].includes(name)){
        const stage6=globalThis.__finStage6||(globalThis.__finStage6={hours:new Map(),settlements:new Map()});
        const tripTasks=tripId=>tables.trip_service_orders.filter(r=>r.trip_id===tripId).map(r=>tables.service_orders.find(o=>o.id===r.order_id)).filter(Boolean);
        const r3=v=>Math.round(Number(v||0)*1000)/1000;
        const split=stay=>{
          if(unifiedJournalJourney==='automatic'&&stay.status==='detected'){
            return stay.job_id?{state:'ok',automatic:true,hours:4,rows:[{task_id:tripTasks(stay.trip_id)[0].id,hours:4}]}:
              {state:'rejected',automatic:true,hours:0,rows:[]};
          }
          if(stay.status==='rejected')return {state:'rejected',hours:0,rows:[]};
          if(stay.status!=='approved')return {state:'undecided',hours:0,rows:[]};
          const hours=r3(Number(stay.minutes_mgr||0)/60);
          const explicit=stage6.hours.get(stay.id);
          if(explicit?.length)return {state:'ok',hours,rows:explicit};
          if(!hours)return {state:'ok',hours:0,rows:[]};
          const all=tripTasks(stay.trip_id),cands=all.filter(o=>stay.job_id&&o.job_id===stay.job_id);
          if(cands.length===1)return {state:'ok',hours,rows:[{task_id:cands[0].id,hours}]};
          if(!cands.length&&all.length===1)return {state:'ok',hours,rows:[{task_id:all[0].id,hours}]};
          return {state:cands.length>1?'needs_split':'no_task',hours,rows:[],candidates:(cands.length>1?cands:all).map(o=>o.id)};
        };
        const draft=(tripId,nights,local)=>{
          const period=tripPeriod(tripId,local);
          const trip=tables.trips.find(t=>t.id===tripId);
          const stays=(tables.trip_stays||[]).filter(x=>x.trip_id===tripId);
          const issues=[],byTask=new Map();let undecided=0;
          for(const stay of stays){const sp=split(stay);if(sp.state==='undecided'){undecided++;continue;}
            if(['needs_split','no_task'].includes(sp.state)){issues.push({kind:sp.state,stay_id:stay.id,hours:sp.hours,candidates:sp.candidates,text:sp.state==='needs_split'?'Стоянку нужно распределить между заданиями заявки.':'Заявка стоянки не входит в задания выезда — выберите задание.'});continue;}
            for(const row of sp.rows)byTask.set(row.task_id,r3((byTask.get(row.task_id)||0)+Number(row.hours)));}
          const days=Math.max(1,Math.round((Date.parse(String(period?.returned_at||trip.finished_at||trip.started_at).slice(0,10))-Date.parse(String(trip.started_at).slice(0,10)))/864e5)+1);
          const n=nights??Math.max(0,days-1),people=2,km=Number(trip.fact_km??87.4);
          const cost={km:Math.round(km*12.5*100)/100,per_diem:days*people*500,lodging:n*people*1500};cost.total=Math.round((cost.km+cost.per_diem+cost.lodging)*100)/100;
          const tasks=tripTasks(tripId).map(o=>({task_id:o.id,number:o.number,title:o.title||'',hours:byTask.get(o.id)||0,plan_income:1500}));
          const income=tasks.reduce((a,t)=>a+t.plan_income,0);
          return {period,trip_id:tripId,status:trip.status,fact_km:trip.fact_km??null,fact_km_source:trip.fact_km_source??null,
            mileage_state:trip.fact_km==null?'missing':'ready',fact_days:days,fact_nights:n,default_nights:Math.max(0,days-1),people_count:people,fact_cost:cost,plan_income:income,cost_exceeds_income:cost.total>income,stays_undecided:undecided,issues,tasks,task_count:tasks.length,can_manage:role==='admin'};
        };
        audit.stage6=audit.stage6||[];audit.stage6.push({name,args:structuredClone(args)});
        const decisions=stage6.decisions||(stage6.decisions=new Map());
        const gpsMinutes=stay=>{const ev=stay.presence_evidence;if(!ev)return null;return r3((ev.gps_intervals||[]).reduce((a,i)=>a+(Date.parse(i.to)-Date.parse(i.from))/60000,0));};
        const parts=stay=>(stay.presence_evidence?.recovery_parts||[]).map(p=>({key:p.key,from:p.from,to:p.to,minutes:Number(p.minutes)||0,accepted:stay.recovery_acceptance?.[p.key]??null}));
        if(name==='fin_gps_review_view'){
          // Сверку видят администратор и менеджер выезда (логист, владелец, куратор); суммы — только администратор.
          if(!['admin','logist'].includes(role))return finError('forbidden','Сверку видит менеджер выезда.','trip_id','42501');
          const trip=tables.trips.find(t=>t.id===args.p_trip_id);
          const stays=(tables.trip_stays||[]).filter(x=>x.trip_id===args.p_trip_id).sort((a,b)=>Date.parse(a.stay_from)-Date.parse(b.stay_from));
          const tasks=tripTasks(args.p_trip_id).map(o=>({task_id:o.id,job_id:o.job_id,number:o.number,title:o.title||'',hours:r3(stays.filter(x=>x.status==='approved').reduce((a,x)=>a+Number((split(x).rows.find(r=>r.task_id===o.id)||{}).hours||0),0))}));
          const rows=stays.map(x=>{const d=decisions.get(x.id);const gm=gpsMinutes(x);return {id:x.id,stay_from:x.stay_from,stay_to:x.stay_to,lat:x.lat,lng:x.lng,status:x.status,job_id:x.job_id,crew_ids:x.crew_ids||[],manual:!!x.manual_origin,gps_minutes:gm,minutes:x.status==='approved'?Number(x.minutes_mgr):gm??Number(x.minutes_raw||Math.round((Date.parse(x.stay_to)-Date.parse(x.stay_from))/60000)),recovery_parts:parts(x),decision:d?.decision||null,recovery:d?.recovery||null,presence_hours:d?.presence_hours??r3(Number(x.minutes_mgr||0)/60),split:split(x),open:!(x.status==='rejected'||(x.status==='approved'&&split(x).state==='ok'))};});
          for(const row of rows.filter(r=>r.split.automatic)){
            Object.assign(row,{automatic:true,decision:row.job_id?'task':'ignore',open:false,recovery:'full'});
            if(row.job_id){
              row.minutes=240;
              Object.assign(row.recovery_parts[0],{basis:'departure',accepted:60});
            }
          }
          const decided=rows.filter(r=>!r.open).length,settled=stage6.settlements.has(args.p_trip_id);
          const d=draft(args.p_trip_id,null);
          return {data:{review_version:'gps-v1',trip:{id:trip.id,number:trip.number,status:trip.status,started_at:trip.started_at,finished_at:trip.finished_at,fact_km:trip.fact_km,workbench_revision:trip.workbench_revision},settled,editable:!settled&&['in_progress','finished','done'].includes(trip.status)&&['admin','logist'].includes(role),can_accept:!settled&&['finished','done'].includes(trip.status),counts:{total:rows.length,decided,open:rows.length-decided},tasks,tasks_without_hours:tasks.filter(t=>!t.hours),stays:rows,money:role==='admin'?{plan_income:d.plan_income,fact_cost:d.fact_cost,cost_exceeds_income:d.cost_exceeds_income,issues:d.issues}:null},error:null};
        }
        if(name==='fin_stay_decide'){
          if(!['admin','logist'].includes(role))return finError('forbidden','Сверяет только менеджер выезда.','stay_id','42501');
          const stay=(tables.trip_stays||[]).find(x=>x.id===args.p_stay_id);if(!stay)return finError('not_found','Стоянка не найдена.','stay_id','P0002');
          if(stage6.settlements.has(stay.trip_id))return finError('trip_accepted','Выезд уже принят — сверка закрыта.','trip_id','55000');
          const ps=parts(stay),gm=gpsMinutes(stay),mode=args.p_recovery?.mode||'full';
          const acc={};for(const p of ps)acc[p.key]=args.p_decision==='ignore'||mode==='reject'?0:mode==='partial'?Math.min(p.minutes,Number(args.p_recovery.minutes)||0):p.minutes;
          const minutes=r3(gm==null?Number(stay.minutes_mgr??stay.minutes_raw??Math.round((Date.parse(stay.stay_to)-Date.parse(stay.stay_from))/60000)):gm+Object.values(acc).reduce((a,v)=>a+v,0));
          const hours=r3(minutes/60);let rowsOut=[];
          if(args.p_decision!=='ignore'){
            const list=args.p_task_hours||[];if(!list.length)return finError('task_required','Выберите задание для стоянки.','task_hours','22023');
            if(args.p_decision==='task')rowsOut=[{task_id:list[0].task_id,hours}];
            else{const sum=r3(list.reduce((a,r)=>a+Number(r.hours),0));if(Math.abs(sum-hours)>0.001)return finError('hours_mismatch',`Сумма по заданиям (${sum} ч) должна равняться времени стоянки (${hours} ч).`,'task_hours','22023');rowsOut=list.map(r=>({task_id:r.task_id,hours:r3(r.hours)}));}
          }
          const firstTask=rowsOut[0]&&tables.service_orders.find(o=>o.id===rowsOut[0].task_id);
          const trip=tables.trips.find(t=>t.id===stay.trip_id);
          Object.assign(stay,{status:args.p_decision==='ignore'?'rejected':'approved',minutes_mgr:minutes,recovery_acceptance:acc,job_id:firstTask?.job_id||stay.job_id,crew_ids:args.p_crew||stay.crew_ids||trip?.engineer_ids||[],crew_source:'manager'});
          stage6.hours.set(stay.id,rowsOut);decisions.set(stay.id,{decision:args.p_decision,recovery:ps.length?(args.p_decision==='ignore'?'reject':mode):'none',presence_hours:hours});
          if(trip)trip.workbench_revision=(trip.workbench_revision||0)+1;
          return {data:{stay_id:stay.id,decision:args.p_decision,presence_hours:hours,minutes,trip_revision:trip?.workbench_revision,rows:rowsOut},error:null};
        }
        if(name==='fin_trip_accept_preview')return {data:{...draft(args.p_trip_id,args.p_fact_nights,args.p_return_local),review_version:'preview-v1',accepted:stage6.settlements.has(args.p_trip_id)},error:null};
        if(name==='fin_stay_tasks_set'){
          const stay=(tables.trip_stays||[]).find(x=>x.id===args.p_stay_id);const hours=r3(Number(stay?.minutes_mgr||0)/60);
          const sum=r3((args.p_task_hours||[]).reduce((a,r)=>a+Number(r.hours),0));
          if(Math.abs(sum-hours)>0.001)return finError('hours_mismatch',`Сумма по заданиям (${sum} ч) должна равняться принятому времени стоянки (${hours} ч).`,'task_hours','22023');
          stage6.hours.set(stay.id,(args.p_task_hours||[]).map(r=>({task_id:r.task_id,hours:r3(r.hours)})));
          return {data:{stay_id:stay.id,split:split(stay)},error:null};
        }
        if(name==='fin_trip_reopen_preview')return {data:{trip_id:ride.id,number:ride.number,review_version:'return-preview',
          has_work:true,tasks:[{id:task.id,number:task.number,closed:true,status:'completed'}],jobs:[{id:job,number:tables.jobs.find(j=>j.id===job)?.number??99,status:'cancelled'}]},error:null};
        if(name==='fin_trip_reopen'){
          if(args.p_expected?.review_version!=='return-preview'||args.p_reason.trim().length<5)return finError('invalid','Проверьте возврат.');
          if(!stage6.settlements.delete(args.p_trip_id))return finError('state','Выезд уже возвращён.');
          ride.status='finished';
          return {data:{trip_id:args.p_trip_id,status:ride.status},error:null};
        }
        if(name==='fin_trip_accept'){
          if(stage6.settlements.has(args.p_trip_id))return finError('trip_accepted','Выезд уже принят.','trip_id','55000');
          const d=draft(args.p_trip_id,args.p_fact_nights,args.p_return_local);
          if(d.stays_undecided)return finError('stays_undecided',`Не решено стоянок: ${d.stays_undecided}.`,'stays','55000');
          if(d.issues.length)return finError('stays_unsplit',`Стоянок без распределения по заданиям: ${d.issues.length}.`,'stays','55000');
          const zero=new Set(args.p_zero_tasks_confirmed||[]);
          const missing=d.tasks.find(t=>!t.hours&&!zero.has(t.task_id));
          if(missing)return finError('zero_task_unconfirmed',`Задание ${mockCode('TSK',missing.number)} без часов: подтвердите, что работ по нему не было.`,'zero_tasks_confirmed','55000');
          for(const s of tables.trip_stays.filter(x=>x.trip_id===args.p_trip_id)){
            const picked=split(s);
            if(!picked.automatic)continue;
            s.status=picked.state==='ok'?'approved':'rejected';s.minutes_mgr=picked.hours*60;
            stage6.hours.set(s.id,picked.rows);
            decisions.set(s.id,{decision:picked.hours?'task':'ignore',recovery:'full',presence_hours:picked.hours});
          }
          stage6.settlements.set(args.p_trip_id,{...d,revision:1,income_delta:{},accepted_at:'2026-10-05T17:00:00Z'});
          const trip=tables.trips.find(t=>t.id===args.p_trip_id);if(trip)trip.status='done';
          return {data:{trip_id:args.p_trip_id,status:'done',fact_days:d.fact_days,fact_nights:d.fact_nights,fact_cost:d.fact_cost,tasks:d.tasks.map(t=>({task_id:t.task_id,number:t.number,title:t.title,hours:t.hours}))},error:null};
        }
        if(name==='fin_trip_fact_view'){
          const st=stage6.settlements.get(args.p_trip_id);
          const tasks=tripTasks(args.p_trip_id).map(o=>({task_id:o.id,number:o.number,title:o.title||'',hours:st?.tasks.find(t=>t.task_id===o.id)?.hours||0}));
          if(!st)return {data:{trip_id:args.p_trip_id,accepted:false,tasks},error:null};
          const plan={km:st.plan_income*0.5,per_diem:st.plan_income*0.3,lodging:st.plan_income*0.2,total:st.plan_income};
          const fact=Object.fromEntries(['km','per_diem','lodging'].map(k=>[k,Math.round((plan[k]+Number(st.income_delta[k]||0))*100)/100]));fact.total=fact.km+fact.per_diem+fact.lodging;
          const share=1/Math.max(1,tasks.length);
          return {data:{trip_id:args.p_trip_id,accepted:true,accepted_at:st.accepted_at,revision:st.revision,fact_km:st.fact_km,fact_days:st.fact_days,fact_nights:st.fact_nights,people_count:st.people_count,
            plan_cost:{km:st.fact_cost.km,per_diem:st.fact_cost.per_diem,lodging:st.fact_cost.lodging,total:st.fact_cost.total},fact_cost:st.fact_cost,plan_income:plan,fact_income:fact,income_delta:st.income_delta,income_delta_reason:st.income_delta_reason||'',
            income_locked:false,cost_exceeds_income:st.fact_cost.total>fact.total,
            split:tasks.map(t=>({task_id:t.task_id,number:t.number,title:t.title,share_km_pct:share*100,share_duration_pct:share*100,plan_income:1500,income_delta:Math.round((fact.total-plan.total)*share*100)/100,fact_income:Math.round(fact.total*share*100)/100,cost_total:Math.round(st.fact_cost.total*share*100)/100,hours:t.hours})),tasks},error:null};
        }
        if(name==='fin_trip_income_correct'){
          const st=stage6.settlements.get(args.p_trip_id);
          if(!st)return finError('trip_not_accepted','Сначала примите выезд.','trip_id','55000');
          if(Number(args.p_revision)!==st.revision)return finError('revision_conflict','Данные изменились другим пользователем.','revision','40001');
          if(!String(args.p_reason||'').trim())return finError('reason_required','Укажите причину правки прихода.','reason','22023');
          const plan={km:st.plan_income*0.5,per_diem:st.plan_income*0.3,lodging:st.plan_income*0.2};
          st.income_delta=Object.fromEntries(['km','per_diem','lodging'].map(k=>[k,Math.round((Number(args.p_fact_income?.[k]??plan[k])-plan[k])*100)/100]));
          st.income_delta_reason=String(args.p_reason).trim();st.revision+=1;
          return {data:{trip_id:args.p_trip_id,income_delta:st.income_delta,revision:st.revision},error:null};
        }
      }
      if(name==='fin_trip_view'){
        const view=buildMockTripView(args.p_trip_id);
        if(!view)return finError('not_found','Выезд не найден.','trip_id','P0002');
        return {data:structuredClone(view),error:null};
      }
      if(name==='fin_trip_plan_save'){
        if(role!=='admin')return {data:null,error:{code:'42501',message:'Доступно только администратору.'}};
        const opKey=args.p_operation_id?`fin_trip_plan_save:${args.p_operation_id}`:null;
        if(opKey&&finIdempotency.has(opKey))return structuredClone(finIdempotency.get(opKey));
        const tripRow=tables.trips.find(t=>t.id===args.p_trip_id&&!t.deleted_at);
        if(!tripRow)return finError('not_found','Выезд не найден.','trip_id','P0002');
        const plan=ensureMockTripPlan(tripRow.id);
        if(plan.state!=='draft')return finError('trip_already_launched','Выезд уже запущен. Для изменения плана используйте перепланирование.','state');
        if(plan.revision!==Number(args.p_revision??0))return finError('revision_conflict','План выезда изменился, обновите карточку.','revision','40001');
        const patch=args.p_patch||{};
        if(Object.hasOwn(patch,'vehicle_id')){
          const vId=patch.vehicle_id||null;
          if(vId){
            const v=tables.vehicles.find(x=>x.id===vId);
            if(!v)return finError('invalid_vehicle','Указанный автомобиль не найден.','vehicle_id','22023');
            if(vId!==tripRow.vehicle_id)plan.vehicle_confirmed=false;
            tripRow.vehicle_id=vId;
            plan.vehicle_id=vId;
            plan.vehicle_label=`${v.name}${v.plate?' · '+v.plate:''}`;
            tripRow.vehicle_label=plan.vehicle_label;
          }else{
            tripRow.vehicle_id=null;plan.vehicle_id=null;plan.vehicle_label='';tripRow.vehicle_label='';plan.vehicle_confirmed=false;
          }
        }
        if(Object.hasOwn(patch,'vehicle_label')){
          plan.vehicle_label=String(patch.vehicle_label||'').trim();
          tripRow.vehicle_label=plan.vehicle_label;
        }
        if(Object.hasOwn(patch,'vehicle_confirmed')){
          const vc=!!patch.vehicle_confirmed;
          if(vc&&!tripRow.vehicle_id)return finError('missing_vehicle','Нельзя подтвердить автомобиль, пока он не выбран.','vehicle_id');
          plan.vehicle_confirmed=vc;
        }
        if(Object.hasOwn(patch,'route_km')){
          const km=Number(patch.route_km);
          if(!Number.isFinite(km)||km<0)return finError('invalid_km','Километраж маршрута должен быть неотрицательным.','route_km','22023');
          tripRow.route_plan={...(tripRow.route_plan||{}),km:round2(km)};
        }
        if(Object.hasOwn(patch,'route_drive_h')){
          const dh=Number(patch.route_drive_h);
          if(!Number.isFinite(dh)||dh<0)return finError('invalid_drive_hours','Часы в пути должны быть неотрицательными.','route_drive_h','22023');
          tripRow.route_plan={...(tripRow.route_plan||{}),drive_h:round3(dh)};
        }
        if(Object.hasOwn(patch,'date_from'))tripRow.date_from=patch.date_from||null;
        if(Object.hasOwn(patch,'date_to'))tripRow.date_to=patch.date_to||null;
        if(tripRow.date_from&&tripRow.date_to&&tripRow.date_to<tripRow.date_from){
          return finError('invalid_dates','Дата возврата не может быть раньше даты выезда.','date_to','22023');
        }
        plan.revision+=1;
        const res={data:structuredClone(buildMockTripView(tripRow.id)),error:null};
        if(opKey)finIdempotency.set(opKey,structuredClone(res));
        return res;
      }
      if(name==='fin_circle_save'){
        if(role!=='admin')return {data:null,error:{code:'42501',message:'Доступно только администратору.'}};
        const opKey=args.p_operation_id?`fin_circle_save:${args.p_operation_id}`:null;
        if(opKey&&finIdempotency.has(opKey))return structuredClone(finIdempotency.get(opKey));
        const tripRow=tables.trips.find(t=>t.id===args.p_trip_id&&!t.deleted_at);
        if(!tripRow)return finError('not_found','Выезд не найден.','trip_id','P0002');
        const plan=ensureMockTripPlan(tripRow.id);
        if(plan.state!=='draft')return finError('trip_already_launched','Круги зафиксированы в версии плана.','state');
        const existing=finTripCircles.find(c=>c.trip_id===tripRow.id&&c.task_id===args.p_task_id&&c.state==='draft');
        if((existing?.revision??0)!==args.p_revision)return finError('revision_conflict','Круг изменился, обновите карточку.','revision','40001');
        const ord=tables.service_orders.find(o=>o.id===args.p_task_id);
        if(!ord)return finError('not_found','Задание не найдено.','task_id','P0002');
        const d=args.p_data||{};
        if(d.attach_task||!tables.trip_service_orders.some(l=>l.trip_id===tripRow.id&&l.order_id===ord.id)){
          const nextOrd=tables.trip_service_orders.filter(l=>l.trip_id===tripRow.id).length+1;
          tables.trip_service_orders.push({trip_id:tripRow.id,order_id:ord.id,ordinal:d.ordinal??nextOrd,trips:tripRow,service_orders:ord});
          ord.trip_service_orders=[...(ord.trip_service_orders||[]),{trip_id:tripRow.id,trips:tripRow}];
        }
        let circle=finTripCircles.find(c=>c.trip_id===tripRow.id&&c.task_id===ord.id&&c.state!=='cancelled');
        const dep=depotInfo();
        const site=resolveCircleSiteCoords(ord.id);
        if(!circle){
          const defKm=d.route_km!=null?Number(d.route_km):(haversineKmMock(dep,site)||0);
          const defDh=d.drive_hours!=null?Number(d.drive_hours):(defKm>0?round3(defKm/120):0);
          circle={
            id:crypto.randomUUID(),
            trip_id:tripRow.id,
            task_id:ord.id,
            ordinal:d.ordinal??(finTripCircles.filter(c=>c.trip_id===tripRow.id).length+1),
            state:'draft',
            plan_version:plan.plan_version,
            revision:1,
            work_ids:Array.isArray(d.work_ids)?[...d.work_ids]:finTaskWorks.filter(w=>w.task_id===ord.id).map(w=>w.id),
            work_date:d.work_date||ord.date_from||tripRow.date_from,
            route_km:round2(defKm),
            drive_hours:round3(defDh),
            route_source:d.route_source||(d.route_km!=null?'manual':'haversine'),
            cancel_reason:null,
            cancelled_at:null,
            fixed_at:null,
            snapshot:null,
          };
          finTripCircles.push(circle);
        }else{
          if(Array.isArray(d.work_ids))circle.work_ids=[...d.work_ids];
          if(d.reset_router_km){
            circle.route_km=circle.router_km;
            circle.route_source=circle.router_source;
          }else if(d.route_km!=null){
            if(circle.route_source!=='manual'){
              circle.router_km=circle.route_km;
              circle.router_source=circle.route_source;
            }
            const km=Number(d.route_km);
            if(!Number.isFinite(km)||km<0)return finError('invalid_km','Км круга должны быть >= 0.','route_km','22023');
            circle.route_km=round2(km);
          }
          if(d.drive_hours!=null){
            const dh=Number(d.drive_hours);
            if(!Number.isFinite(dh)||dh<0)return finError('invalid_drive_hours','Время в пути должно быть >= 0.','drive_hours','22023');
            circle.drive_hours=round3(dh);
          }
          if(Object.hasOwn(d,'work_date'))circle.work_date=d.work_date||tripRow.date_from;
          if(d.route_source&&!d.reset_router_km)circle.route_source=d.route_source;
          if(d.ordinal!=null)circle.ordinal=Number(d.ordinal);
          circle.revision+=1;
        }
        const res={data:structuredClone(buildMockTripView(tripRow.id)),error:null};
        if(opKey)finIdempotency.set(opKey,structuredClone(res));
        return res;
      }
      if(name==='fin_trip_launch'){
        if(role!=='admin')return {data:null,error:{code:'42501',message:'Доступно только администратору.'}};
        const opKey=args.p_operation_id?`fin_trip_launch:${args.p_operation_id}`:null;
        if(opKey&&finIdempotency.has(opKey))return structuredClone(finIdempotency.get(opKey));
        const tripRow=tables.trips.find(t=>t.id===args.p_trip_id&&!t.deleted_at);
        if(!tripRow)return finError('not_found','Выезд не найден.','trip_id','P0002');
        const plan=ensureMockTripPlan(tripRow.id);
        if(plan.state!=='draft')return finError('already_launched','Выезд уже запущен.','state');
        if(plan.revision!==Number(args.p_revision??0))return finError('revision_conflict','План выезда изменился, обновите карточку.','revision','40001');
        if(!tripRow.vehicle_id)return finError('missing_vehicle','Для запуска выезда выберите автомобиль.','vehicle_id');
        if(!(plan.vehicle_confirmed||args.p_confirm_vehicle))return finError('vehicle_not_confirmed','Подтвердите выбранный автомобиль перед запуском выезда.','vehicle_confirmed');
        if(!tripRow.date_from||!tripRow.date_to||tripRow.date_to<tripRow.date_from)return finError('missing_dates','Укажите корректные даты выезда.','date_from');
        const crewArr=[...new Set([...(tripRow.engineer_ids||[]),...(tripRow.lead_engineer?[tripRow.lead_engineer]:[])])];
        if(!crewArr.length)return finError('missing_crew','Назначьте хотя бы одного инженера перед запуском.','crew');
        const active=finTripCircles.filter(c=>c.trip_id===tripRow.id&&c.state!=='cancelled');
        if(!active.length)return finError('missing_circles','Добавьте хотя бы один круг перед запуском.','circles');
        plan.vehicle_confirmed=true;
        plan.state='running';
        plan.launched_at=stamp;
        plan.launched_by=manager;
        plan.revision+=1;
        tripRow.status='in_progress';
        tripRow.started_at=stamp;
        for(const c of active){
          c.state='fixed';
          c.plan_version=plan.plan_version;
          c.fixed_at=stamp;
          c.snapshot=computeMockCircleLive(tripRow,c);
          c.revision+=1;
        }
        finPlanHistory.push({id:crypto.randomUUID(),trip_id:tripRow.id,plan_version:plan.plan_version,kind:'launch',reason:'Запуск выезда',created_by:'Демо · диспетчер',created_at:stamp,snapshot:{}});
        const res={data:structuredClone(buildMockTripView(tripRow.id)),error:null};
        if(opKey)finIdempotency.set(opKey,structuredClone(res));
        return res;
      }
      if(name==='fin_circle_add_running'){
        if(role!=='admin')return {data:null,error:{code:'42501',message:'Доступно только администратору.'}};
        const opKey=args.p_operation_id?`fin_circle_add_running:${args.p_operation_id}`:null;
        if(opKey&&finIdempotency.has(opKey))return structuredClone(finIdempotency.get(opKey));
        const tripRow=tables.trips.find(t=>t.id===args.p_trip_id&&!t.deleted_at);
        if(!tripRow)return finError('not_found','Выезд не найден.','trip_id','P0002');
        const plan=ensureMockTripPlan(tripRow.id);
        if(plan.state!=='running')return finError('trip_not_running','Добавление на ходу доступно только для запущенного выезда.','state');
        if(plan.revision!==Number(args.p_revision??0))return finError('revision_conflict','План выезда изменился, обновите карточку.','revision','40001');
        const ord=tables.service_orders.find(o=>o.id===args.p_task_id);
        if(!ord)return finError('not_found','Задание не найдено.','task_id','P0002');
        if(finTripCircles.some(c=>c.trip_id===tripRow.id&&c.task_id===ord.id&&c.state!=='cancelled')){
          return finError('duplicate_circle','Для этого задания уже есть активный круг в выезде.','task_id');
        }
        const d=args.p_data||{};
        if(!tables.trip_service_orders.some(l=>l.trip_id===tripRow.id&&l.order_id===ord.id)){
          const nextOrd=tables.trip_service_orders.filter(l=>l.trip_id===tripRow.id).length+1;
          tables.trip_service_orders.push({trip_id:tripRow.id,order_id:ord.id,ordinal:nextOrd,trips:tripRow,service_orders:ord});
          ord.trip_service_orders=[...(ord.trip_service_orders||[]),{trip_id:tripRow.id,trips:tripRow}];
        }
        const dep=depotInfo();
        const site=resolveCircleSiteCoords(ord.id);
        const km=d.route_km!=null?Number(d.route_km):(haversineKmMock(dep,site)||0);
        const dh=d.drive_hours!=null?Number(d.drive_hours):(km>0?round3(km/120):0);
        const circle={
          id:crypto.randomUUID(),
          trip_id:tripRow.id,
          task_id:ord.id,
          ordinal:finTripCircles.filter(c=>c.trip_id===tripRow.id).length+1,
          state:'fixed',
          plan_version:plan.plan_version,
          revision:1,
          work_ids:Array.isArray(d.work_ids)?[...d.work_ids]:finTaskWorks.filter(w=>w.task_id===ord.id).map(w=>w.id),
          work_date:d.work_date||ord.date_from||tripRow.date_from,
          route_km:round2(km),
          drive_hours:round3(dh),
          route_source:d.route_source||(d.route_km!=null?'manual':'haversine'),
          cancel_reason:null,
          cancelled_at:null,
          fixed_at:stamp,
          snapshot:null,
        };
        finTripCircles.push(circle);
        circle.snapshot=computeMockCircleLive(tripRow,circle);
        plan.revision+=1;
        finPlanHistory.push({id:crypto.randomUUID(),trip_id:tripRow.id,plan_version:plan.plan_version,kind:'add_circle',reason:String(d.reason||'Добавление задания на ходу').trim(),created_by:'Демо · диспетчер',created_at:stamp,snapshot:{}});
        const res={data:structuredClone(buildMockTripView(tripRow.id)),error:null};
        if(opKey)finIdempotency.set(opKey,structuredClone(res));
        return res;
      }
      if(name==='fin_circle_cancel'){
        if(role!=='admin')return {data:null,error:{code:'42501',message:'Доступно только администратору.'}};
        const opKey=args.p_operation_id?`fin_circle_cancel:${args.p_operation_id}`:null;
        if(opKey&&finIdempotency.has(opKey))return structuredClone(finIdempotency.get(opKey));
        const reason=String(args.p_reason||'').trim();
        if(!reason)return finError('reason_required','Укажите причину отмены круга.','reason','22023');
        const circle=finTripCircles.find(c=>c.id===args.p_circle_id);
        if(!circle)return finError('not_found','Круг выезда не найден.','circle_id','P0002');
        if(circle.state==='cancelled')return finError('already_cancelled','Этот круг уже отменён.','state');
        const plan=ensureMockTripPlan(circle.trip_id);
        if(plan?.state==='closed')return finError('trip_closed','Нельзя отменить круг в закрытом выезде.','state');
        if(circle.revision!==Number(args.p_revision??0))return finError('revision_conflict','Круг изменился, обновите карточку.','revision','40001');
        const ord=tables.service_orders.find(o=>o.id===circle.task_id);
        const hasStay=stays.some(s=>s.trip_id===circle.trip_id&&(s.service_order_id===circle.task_id||(!s.service_order_id&&ord?.job_id&&s.job_id===ord.job_id))&&(s.status||'detected')!=='rejected');
        if(hasStay)return finError('circle_has_stays','Нельзя отменить круг: к заданию уже привязаны стоянки GPS.','circle_id');
        circle.state='cancelled';
        circle.cancel_reason=reason;
        circle.cancelled_at=stamp;
        circle.revision+=1;
        if(plan)plan.revision+=1;
        finPlanHistory.push({id:crypto.randomUUID(),trip_id:circle.trip_id,plan_version:plan?.plan_version??circle.plan_version,kind:'cancel_circle',reason,created_by:'Демо · диспетчер',created_at:stamp,snapshot:{}});
        const res={data:structuredClone(buildMockTripView(circle.trip_id)),error:null};
        if(opKey)finIdempotency.set(opKey,structuredClone(res));
        return res;
      }
      if(name==='fin_replan'){
        if(role!=='admin')return {data:null,error:{code:'42501',message:'Доступно только администратору.'}};
        const opKey=args.p_operation_id?`fin_replan:${args.p_operation_id}`:null;
        if(opKey&&finIdempotency.has(opKey))return structuredClone(finIdempotency.get(opKey));
        const reason=String(args.p_reason||'').trim();
        if(!reason)return finError('reason_required','Укажите причину перепланирования.','reason','22023');
        const tripRow=tables.trips.find(t=>t.id===args.p_trip_id&&!t.deleted_at);
        if(!tripRow)return finError('not_found','Выезд не найден.','trip_id','P0002');
        const plan=ensureMockTripPlan(tripRow.id);
        if(plan.state!=='running')return finError('trip_not_running','Перепланирование доступно только для запущенного выезда.','state');
        if(plan.revision!==Number(args.p_revision??0))return finError('revision_conflict','План выезда изменился, обновите карточку.','revision','40001');
        const patch=args.p_patch||{};
        if(Object.hasOwn(patch,'date_from'))tripRow.date_from=patch.date_from||tripRow.date_from;
        if(Object.hasOwn(patch,'date_to'))tripRow.date_to=patch.date_to||tripRow.date_to;
        if(Object.hasOwn(patch,'route_km'))tripRow.route_plan={...(tripRow.route_plan||{}),km:round2(Number(patch.route_km))};
        if(Object.hasOwn(patch,'route_drive_h'))tripRow.route_plan={...(tripRow.route_plan||{}),drive_h:round3(Number(patch.route_drive_h))};
        plan.plan_version+=1;
        plan.revision+=1;
        for(const c of finTripCircles.filter(x=>x.trip_id===tripRow.id&&x.state!=='cancelled')){
          c.plan_version=plan.plan_version;
          c.revision+=1;
        }
        finPlanHistory.push({id:crypto.randomUUID(),trip_id:tripRow.id,plan_version:plan.plan_version,kind:'replan',reason,created_by:'Демо · диспетчер',created_at:stamp,snapshot:{}});
        const res={data:structuredClone(buildMockTripView(tripRow.id)),error:null};
        if(opKey)finIdempotency.set(opKey,structuredClone(res));
        return res;
      }
      if(maintenancePlanJourney&&name==='record_equipment_service'){
        audit.serviceWrites.push(structuredClone(args));
        const prev=tables.equipment_readings.filter(r=>r.equipment_id===args.p_equipment&&r.taken_on<=args.p_date).at(-1);
        if(prev&&args.p_moto_hours<prev.moto_hours)return {data:null,error:{message:'Моточасы '+args.p_moto_hours+' меньше прошлого замера ('+prev.moto_hours+')'}};
        tables.equipment_readings=tables.equipment_readings.filter(r=>!(r.equipment_id===args.p_equipment&&r.taken_on===args.p_date));
        tables.equipment_readings.push({id:'svc-'+crypto.randomUUID().slice(0,8),equipment_id:args.p_equipment,taken_on:args.p_date,moto_hours:args.p_moto_hours,kind:'service',maintenance_level_id:args.p_level,job_id:args.p_job,note:args.p_note,created_by:engineer});
        tables.equipment_readings.sort((a,b)=>a.taken_on.localeCompare(b.taken_on));
        const eq=tables.equipment.find(e=>e.id===args.p_equipment);if(eq&&(!eq.last_service||args.p_date>eq.last_service))eq.last_service=args.p_date;
        return {data:'svc',error:null};
      }
      if(directoryJourney&&name==='soft_delete_customer'){const busy=tables.clients.filter(c=>c.customer_id===args.p_id&&!c.deleted_at).length;if(busy)return {data:null,error:{message:'У клиента есть точки ('+busy+')'}};const row=tables.customers.find(c=>c.id===args.p_id);if(!row)return {data:null,error:{message:'Клиент не найден'}};row.deleted_at='2026-10-05T07:00:00Z';audit.directoryWrites.push({table:'customers',method:'soft_delete',id:args.p_id});return {data:row.deleted_at,error:null};}
      if(name==='service_order_work_plan_save'&&(visitJourney||standaloneWorkPlan)){
        if(role==='engineer'||args.p_order!==order||args.p_item!==visitWork.id||args.p_expected!==task.revision)return reject(name);
        visitWork.planned_labor_hours=Math.round(args.p_hours*100)/100;
        task.revision++;
        audit.workPlanWrites.push(structuredClone(args));
        return {data:{revision:task.revision,hours:visitWork.planned_labor_hours},error:null};
      }
      if(name==='service_order_work_part_save'&&visitJourney==='parts'){
        if(role==='engineer'||args.p_order!==order||args.p_part!==visitPart.id||args.p_expected!==task.revision||
          args.p_work!==null&&args.p_work!==visitWork.id||visitPart.done_qty>0)return reject(name);
        visitPart.parent_work_id=args.p_work;
        task.revision++;
        sessionStorage.setItem('qa:work-part-assignment',JSON.stringify({work:args.p_work,revision:task.revision}));
        audit.workPartWrites.push(structuredClone(args));
        return {data:task.revision,error:null};
      }
      if(name==='fin_period_finance'){
        if(role!=='admin')return {data:null,error:{message:'Недостаточно прав для этого действия.',code:'P0001'}};
        const side=(work,road,parts,labor,travel,partsCost)=>({work,road,parts,labor,travel_cost:travel,parts_cost:partsCost,revenue:work+road+parts,cost:labor+travel+partsCost,profit:work+road+parts-labor-travel-partsCost,margin:Math.round((work+road+parts-labor-travel-partsCost)/(work+road+parts)*1000)/10});
        return {data:{from:args.p_from,to:args.p_to,trips_total:3,trips_accepted:1,tasks_total:4,tasks_closed:1,complete:false,
          tasks:[1,2,3,4].map(i=>({id:order.slice(0,-1)+i,job_id:job,number:100+i,title:'Работы '+i,closed:i===1,can_accept:i===2,
            plan:{work:4500,labor:3000,parts:600,parts_cost:375},fact:i===1?{work:6000,labor:4100,parts:800,parts_cost:500}:null})),
          trips:['done','finished','planned'].map((status,i)=>({id:trip.slice(0,-1)+(i+1),number:59+i,date:args.p_from,status,accepted:i===0,
            parts:(i===0?[1,2]:[i+2]).map(j=>({task_id:order.slice(0,-1)+j,number:100+j,job_id:job,
              plan:{income:i===0?1750:3000,cost:i===0?1050:2000},fact:i===0?{income:1600,cost:1150}:null}))})),
          plan:side(18000,9500,2400,12000,6100,1500),fact:side(6000,3200,800,4100,2300,500)},error:null};
      }
      if(name==='planner_calendar_apply'&&canonicalPlanner){
        if(role!=='admin')return reject(name);
        const plan=JSON.parse(localStorage.getItem('qa:planner-calendar')||'{"calendar":{},"overtime":[]}');
        const reverse_actions=[];
        for(const c of args.p_actions){
          if(c.action==='calendar'){
            if((plan.calendar[c.date]??null)!==c.expected)return {error:{message:'Дата уже изменена'}};
            if(c.working==null)delete plan.calendar[c.date];else plan.calendar[c.date]=c.working;
            reverse_actions.unshift({...c,working:c.expected,expected:c.working});
          }else if(c.action==='approve'){
            const id=crypto.randomUUID();
            plan.overtime.push({...c,id});reverse_actions.unshift({action:'revoke',id});
          }else{
            reverse_actions.unshift(plan.overtime.find(x=>x.id===c.id));
            plan.overtime=plan.overtime.filter(x=>x.id!==c.id);
          }
        }
        let receipt={};
        if(args.p_move){
          const result=await db.rpc(args.p_move.kind==='event'?'planner_event_apply':'planner_apply',{p_operation:args.p_operation,p_changes:args.p_move.changes,p_windows:args.p_move.windows,p_reason:args.p_reason});
          if(result.error)return result;
          receipt=result.data;
        }
        localStorage.setItem('qa:planner-calendar',JSON.stringify(plan));audit.calendar=plan;
        return {data:{...receipt,reverse_actions},error:null};
      }
      if(name==='planner_snapshot')return {data:{...JSON.parse(localStorage.getItem('qa:planner-calendar')||'{}'),overdue:canonicalPlanner==='progress'?[{kind:'order',id:order,type:'overdue',date:'2026-10-02'},{kind:'trip',id:trip,type:'late',date:'2026-10-02'}]:canonicalPlanner==='overview'?[{kind:'order',id:'20000000-0000-4000-8000-000000000002',type:'overrun',date:'2026-10-04'}]:canonicalPlanner==='edges'?[{kind:'order',id:'20000000-0000-4000-8000-000000000115',type:'overdue',date:'2026-10-01'}]:[],groups:structuredClone(plannerGroups.filter(g=>g.parts.some(p=>p.date>=args.p_from&&p.date<=args.p_to)||g.trip_id&&plannerGroups.some(h=>h.trip_id===g.trip_id&&h.parts.some(p=>p.date>=args.p_from&&p.date<=args.p_to)))),events:plannerEvents.filter(e=>!e.deleted_at&&e.date>=args.p_from&&e.date<=args.p_to&&(role!=='engineer'||e.people.includes(engineer)||e.created_by===engineer)).map(eventGroup)},error:null};
      // Как public.planner_event_apply: ревизии, права автора и участника, мягкое удаление, повтор операции.
      if(name==='planner_absence_apply'&&canonicalPlanner){
        // Как public.planner_absence_apply, упрощённо: рабочие дни, закрытие с причиной, запрос, решение, возврат.
        audit.absenceWrites=audit.absenceWrites||[];audit.absenceWrites.push(structuredClone(args));
        const rows=tables.staff_day,find=(p,d)=>rows.find(r=>r.engineer===p&&r.date===d),view=r=>r?(({engineer:x,date:y,...rest})=>(void x,void y,structuredClone(rest)))(r):null;
        const put=(p,d,v)=>{const i=rows.findIndex(r=>r.engineer===p&&r.date===d);if(v==null){if(i>=0)rows.splice(i,1);return null;}const row={engineer:p,date:d,...v};if(i>=0)rows[i]=row;else rows.push(row);return row;};
        const next=d=>new Date(Date.parse(d+'T00:00:00Z')+864e5).toISOString().slice(0,10),days=[];
        for(const c of args.p_changes)for(let d=c.from;d<=(c.to||c.from);d=next(d)){
          const cur=find(c.engineer,d),before=view(cur),weekend=[0,6].includes(new Date(d+'T12:00:00Z').getUTCDay())&&cur?.start_h==null;let after;
          if(c.action==='restore'){if(Object.keys(before||c.expected||{}).some(k=>JSON.stringify(before?.[k]??null)!==JSON.stringify(c.expected?.[k]??null)))return {data:null,error:{message:'День уже изменился. Отмена недоступна'}};after=put(c.engineer,d,c.row);}
          else if(weekend&&c.from_h!=null&&!JSON.parse(localStorage.getItem('qa:planner-calendar')||'{}').calendar?.[d])continue;
          else if(c.action==='set'||c.action==='accept'){if(role!=='admin')return {data:null,error:{message:'Отсутствие отмечает администратор'}};const reason=c.action==='accept'?cur?.proposed_absence:c.absence;if(!reason)continue;const from=c.action==='accept'?cur?.proposed_end_h??null:c.from_h??null;
            after=put(c.engineer,d,{start_h:from!=null?7:0,end_h:from??0,tol_h:0,absence:reason,absence_prev:cur?.absence_prev||{row:!!cur&&cur.start_h!=null,start_h:cur?.start_h??null,end_h:cur?.end_h??null,tol_h:cur?.tol_h??null},proposed_end_h:null,proposed_absence:null,proposed_by:null,proposed_at:null});}
          else if(c.action==='clear'){if(!cur?.absence)continue;const p=cur.absence_prev||{};after=put(c.engineer,d,p.row?{...cur,start_h:p.start_h,end_h:p.end_h,tol_h:p.tol_h,absence:null,absence_prev:null}:null);}
          else if(c.action==='request'){after=put(c.engineer,d,{start_h:null,end_h:null,tol_h:null,absence:null,absence_prev:null,...(cur||{}),proposed_end_h:c.from_h??null,proposed_absence:c.absence,proposed_by:session.user.id,proposed_at:stamp});}
          else if(c.action==='cancel'||c.action==='decline'){if(!cur?.proposed_absence)continue;after=put(c.engineer,d,cur.start_h==null&&!cur.absence?null:{...cur,proposed_end_h:null,proposed_absence:null,proposed_by:null,proposed_at:null});}
          days.push({engineer:c.engineer,date:d,before,after:view(after)});
        }
        localStorage.setItem('qa:planner-staff-days',JSON.stringify(rows));
        return {data:{days},error:null};
      }
      if(name==='planner_event_apply'&&canonicalPlanner){
        if(plannerReceipts.has(args.p_operation))return {data:structuredClone(plannerReceipts.get(args.p_operation)),error:null};
        const me=session.user.id,admin=role==='admin',fail=message=>({data:null,error:{message}}),layouts=[],before=[];
        if(args.p_changes.length>200)return fail('Некорректное изменение графика');
        if(args.p_changes.length>1&&args.p_changes.some(c=>c.scope==='following'))return fail('Изменение серии — отдельной операцией');
        for(const c of args.p_changes){
          const id=String(c.source_key).replace(/^event:/,''),row=plannerEvents.find(e=>e.id===id);
          if(row){if(row.revision!==c.expected_revision)return fail('Событие изменено другим пользователем. Обновите график');if(!admin&&(row.created_by!==me||row.people.length!==1||row.people[0]!==me))return fail('Изменять это событие может администратор или автор');}
          else if(c.delete||c.expected_revision)return fail('Событие уже удалено или изменено');
          if(c.scope==='following'&&!row?.series_id)return fail('Событие не входит в серию. Обновите график');
        }
        // Как public.planner_event_apply (этап 2b): серия — series_id и правило; «это и следующие» — тем же сдвигом даты.
        for(const c of [...args.p_changes].sort((a,b)=>a.source_key.localeCompare(b.source_key))){
          const id=String(c.source_key).replace(/^event:/,''),row=plannerEvents.find(e=>e.id===id),prev=row?structuredClone(row):null;
          const following=c.scope==='following'?plannerEvents.filter(e=>e.series_id===row.series_id&&!e.deleted_at&&e.id!==row.id&&e.date>row.date).sort((a,b)=>a.date.localeCompare(b.date)):[];
          if(c.delete){if(row.deleted_at)return fail('Событие уже удалено');Object.assign(row,{deleted_at:stamp,revision:row.revision+1});layouts.push(eventGroup(row));before.push(eventGroup(prev));
            for(const e of following){before.push(eventGroup(structuredClone(e)));Object.assign(e,{deleted_at:stamp,revision:e.revision+1});layouts.push(eventGroup(e));}continue;}
          const ev=c.event||{},part=c.parts?.[0];
          if(!admin&&(c.people.length!==1||c.people[0]!==me))return fail('Событие можно поставить только себе');
          if(ev.kind==='absence'&&!admin)return fail('Отсутствие отмечает администратор');
          if(!String(ev.title||'').trim())return fail('Укажите название события');
          if(!part||c.parts.length!==1)return fail('У события одна часть на одну дату');
          if(!!ev.series_id!==!!ev.series)return fail('Некорректная серия событий');
          const series='series_id' in ev?{series_id:ev.series_id||null,series:ev.series_id?{freq:ev.series.freq,until:ev.series.until}:null}:{series_id:row?.series_id||null,series:row?.series||null};
          const fields={kind:ev.kind,title:String(ev.title).trim(),people:[...c.people],date:part.date,start_h:part.start,end_h:part.end,job_id:ev.job_id||null,note:ev.note||null,updated_at:stamp,deleted_at:null,...series};
          if(row)Object.assign(row,fields,{revision:row.revision+1});else plannerEvents.push({id,...fields,revision:1,created_by:me});
          const saved=plannerEvents.find(e=>e.id===id);layouts.push(eventGroup(saved));before.push(prev?eventGroup(prev):null);tables.planner_layout_history.push({source_key:'event:'+id,reason:args.p_reason,actor_id:me,created_at:stamp});
          const shift=prev?Math.round((Date.parse(part.date)-Date.parse(prev.date))/864e5):0;
          for(const e of following){before.push(eventGroup(structuredClone(e)));Object.assign(e,{...fields,date:new Date(Date.parse(e.date+'T00:00:00Z')+shift*864e5).toISOString().slice(0,10),revision:e.revision+1});layouts.push(eventGroup(e));}
        }
        audit.eventWrites.push(structuredClone(args));const receipt={layouts,before};plannerReceipts.set(args.p_operation,receipt);return {data:structuredClone(receipt),error:null};
      }
      if(name==='planner_apply'&&canonicalPlanner){
        if(plannerReceipts.has(args.p_operation))return {data:structuredClone(plannerReceipts.get(args.p_operation)),error:null};
        if(role==='engineer')return {data:null,error:{message:'Нет права изменять это задание'}};
        const layouts=[];
        for(const c of args.p_changes){const g=plannerGroups.find(g=>g.source_key===c.source_key);if(!g||g.revision!==c.expected_revision)return {data:null,error:{message:'Размещение изменено другим пользователем'}};}
        for(const c of args.p_changes){const g=plannerGroups.find(g=>g.source_key===c.source_key);Object.assign(g,{parts:structuredClone(c.manual===false?(c.reset_trip?g.trip_auto_parts||g.auto_parts:g.auto_parts):c.parts),manual:c.manual,stale:c.manual===false?false:g.stale,clock_reset:c.clock_reset??g.clock_reset,revision:g.revision+1});layouts.push(structuredClone(g));tables.planner_layout_history.push({source_key:g.source_key,reason:args.p_reason,actor_id:session.user.id,created_at:stamp});}
        audit.plannerWrites.push(structuredClone(args));const receipt={layouts,restore_windows:[]};plannerReceipts.set(args.p_operation,receipt);return {data:structuredClone(receipt),error:null};
      }
      if(presenceRecoveryJourney&&name==='trip_track_rebuild_save'){
        if(role==='engineer')return reject(name);
        const previous=tables.trip_tracks.find(t=>t.trip_id===trip),same=JSON.stringify(previous?.data.presence)===JSON.stringify(args.p_track.presence);
        if(!same){
          stays.splice(0,stays.length,...args.p_track.presence.stays.map((s,i)=>({...s,id:'recovery-'+i,trip_id:trip,status:'detected',crew_ids:[engineer],crew_source:'snapshot',minutes_raw:s.gps_minutes,minutes_mgr:null,recovery_acceptance:{}})));
          tables.trip_tracks=tables.trip_tracks.filter(t=>t.trip_id!==trip);tables.trip_tracks.push({trip_id:trip,km:args.p_track.km,data:structuredClone(args.p_track),updated_at:stamp});ride.workbench_revision++;
        }
        const factUpdated=args.p_fact_km!=null&&(ride.fact_km!==args.p_fact_km||ride.fact_km_source!==args.p_fact_source);
        if(args.p_fact_km!=null)Object.assign(ride,{fact_km:args.p_fact_km,fact_km_source:args.p_fact_source,fact_km_note:args.p_fact_note});
        audit.recoveryWrites.push({name,args:structuredClone(args)});return {data:{revision:ride.workbench_revision,repeated:same,fact_updated:factUpdated},error:null};
      }
      if((presenceRecoveryJourney||unifiedJournalJourney)&&name==='trip_presence_save'){
        if(role==='engineer')return reject(name);
        if(args.p_expected!==ride.workbench_revision)return {data:null,error:{message:'Выезд изменён. Обновите поездку.'}};
        for(const input of args.p_stays){const s=stays.find(s=>s.id===input.id);if(!s)return reject('missing stay');Object.assign(s,structuredClone(input),{crew_source:'manager',mgr_by:session.user.id,mgr_at:new Date().toISOString(),note:args.p_reason});}
        ride.workbench_revision++;audit.recoveryWrites.push({name,args:structuredClone(args)});return {data:ride.workbench_revision,error:null};
      }
      if(entityJourney&&name==='entity_activity_pin'){
        const config=activityConfig[args.p_kind],target=config?.rows.find(r=>r.id===args.p_id),comment=config&&(tables[config.table]||[]).find(r=>r.id===args.p_comment&&r[config.key]===args.p_id);
        if(!target||!comment||!(role==='admin'||[target.owner_id,target.curator_id].includes(session.user.id)))return {data:null,error:{message:'Нет права закреплять этот комментарий',code:'42501'}};
        comment.pinned_at=args.p_pinned?stamp:null;comment.pinned_by=args.p_pinned?session.user.id:null;
        audit.entityWrites.push({name,args:structuredClone(args)});
        return {data:{id:comment.id,pinned_at:comment.pinned_at,pinned_by:comment.pinned_by},error:null};
      }
      if(name==='service_order_request_remainders'){
        const closed=remainderJourney?tables.service_orders.filter(row=>row.status==='completed'&&row.closed_with_remainder_at&&row.job_id===args.p_job):[];
        return {data:closed.flatMap(row=>row.service_order_items.flatMap(item=>{
          const qty=item.planned_qty-item.done_qty-(item.transferred_qty||0);
          return qty>0?[{id:item.id,number:row.number,title:item.title,unit:item.unit,planned:String(item.planned_qty),qty:String(qty)}]:[];
        })),error:null};
      }
      if(remainderJourney&&name==='service_order_close_with_remainder'){
        if(role==='engineer'||args.p_order!==activeTask.id||args.p_expected!==activeTask.revision)return reject(name);
        Object.assign(activeTask,{status:'completed',closed_with_remainder_at:stamp,revision:activeTask.revision+1});
        audit.remainderWrites=[{name,args:structuredClone(args)}];
        return {data:activeTask.revision,error:null};
      }
      if(remainderJourney&&name==='service_order_create_with_remainders'){
        if(role==='engineer'||args.p_job!==job||!activeTask.closed_with_remainder_at)return reject(name);
        const id=crypto.randomUUID(),rows=args.p_remainders.map(source=>{
          const row=activeTask.service_order_items.find(item=>item.id===source.item_id);
          row.transferred_qty=Number(source.qty);
          return {...row,id:crypto.randomUUID(),order_id:id,source_item_id:row.id,planned_qty:Number(source.qty),done_qty:0,transferred_qty:0,from_request_remainder:true};
        });
        tables.service_orders.push({...task,...args.p_data,id,number:109,status:'draft',revision:0,seed_request_id:null,trip_service_orders:[],service_order_items:rows});
        audit.remainderWrites.push({name,args:structuredClone(args)});
        return {data:id,error:null};
      }
      // П. 10: «Мой день» инженера — «Начать работу» переводит задание в работу.
      if(canonicalPlanner==='myday'&&name==='service_order_transition'){
        const o=tables.service_orders.find(x=>x.id===args.p_id);if(!o)return {data:null,error:{message:'Задание не найдено'}};
        if(o.revision!==args.p_expected)return {data:null,error:{message:'Задание изменено. Обновите страницу.'}};
        (audit.orderTransitions||=[]).push(structuredClone(args));o.status=args.p_status;o.revision++;return {data:structuredClone(o),error:null};
      }
      if(['menu','tray'].includes(canonicalPlanner)&&name==='service_order_organization_save'){
        // «Разместить задание на этот день»: начало и команда; брусок — первое свободное окно дня (как автоматика).
        const o=tables.service_orders.find(x=>x.id===args.p_id);if(!o||o.revision!==args.p_expected)return {data:null,error:{message:'Задание изменено другим пользователем'}};
        Object.assign(o,{date_from:args.p_date_from,date_to:args.p_date_to,engineer_ids:[...args.p_engineer_ids],lead_engineer:args.p_lead_engineer});o.revision++;(audit.placeWrites||(audit.placeWrites=[])).push(structuredClone(args));
        const day=args.p_date_from,people=[...args.p_engineer_ids],busy=[...plannerGroups.flatMap(g=>g.people.some(p=>people.includes(p))?g.parts.filter(p=>p.date===day).map(p=>[p.start,p.end]):[]),...plannerEvents.filter(e=>!e.deleted_at&&e.date===day&&e.people.some(p=>people.includes(p))).map(e=>[e.start_h,e.end_h])].sort((a,b)=>a[0]-b[0]);
        let start=7;for(const [a,b] of busy){if(a>=start+(trayHours[o.id]||3))break;start=Math.max(start,b);}
        const length=trayHours[o.id]||3,work=plannerGroups.find(g=>g.kind==='work'),parts=[{id:'placed',date:day,start,end:start+length,offset:0}];
        plannerGroups.push({...structuredClone(work),source_key:'work:'+o.id+':base',order_id:o.id,trip_id:null,people,auto_people:people,manual:false,parts,auto_parts:structuredClone(parts),order_revision:o.revision,revision:0});
        return {data:o.revision,error:null};
      }
      if(canonicalPlanner==='conflicts'&&name==='service_order_organization_save'){
        if(args.p_id!==task.id||args.p_expected!==task.revision)return {data:null,error:{message:'Задание изменено другим пользователем',code:'QA'}};
        (audit.deadlineWrites||(audit.deadlineWrites=[])).push(structuredClone(args));Object.assign(task,{date_from:args.p_date_from,date_to:args.p_date_to});task.revision++;return {data:task.revision,error:null};
      }
      if(managerJourney&&['service_order_organization_save','service_order_save_one','entity_responsibility_assign','service_order_deadline_propose','trip_reschedule_request'].includes(name)){
        const bad=message=>({data:null,error:{message,code:'QA_MANAGER_VALIDATION'}}),target=name==='entity_responsibility_assign'?(args.p_kind==='order'?tables.service_orders.find(o=>o.id===args.p_id):args.p_kind==='job'?request:ride):tables.service_orders.find(o=>o.id===(args.p_id||args.p_order));
        if(name==='trip_reschedule_request'){audit.managerWrites.push({name,args:structuredClone(args)});return {data:'requested',error:null};}
        if(!target)return bad('Запись не найдена');
        if(name==='service_order_deadline_propose'){if(role!=='engineer')return bad('В этом сценарии предложение отправляет инженер');const row={id:'deadline-new',order_id:target.id,order_revision:target.revision,proposed_date_to:args.p_date_to,reason:args.p_reason,status:'open',created_by:session.user.id,created_at:stamp};tables.service_order_deadline_requests=[...(tables.service_order_deadline_requests||[]),row];audit.managerWrites.push({name,args:structuredClone(args)});return {data:row.id,error:null};}
        if(role==='engineer'&&![target.owner_id,target.curator_id].includes(session.user.id))return bad('Нет прав менеджера');
        if(args.p_expected!=null&&target.revision!==args.p_expected)return bad('Задание изменено другим пользователем');
        if(name==='entity_responsibility_assign'){
          if(managerJourney.failAssignment)return bad('Передача отклонена сервером');target[args.p_field+'_id']=args.p_person;if(args.p_kind==='order')target.revision++;audit.managerWrites.push({name,args:structuredClone(args)});audit.managerState=managerState();return {data:{owner_id:target.owner_id,curator_id:target.curator_id},error:null};
        }
        if(name==='service_order_organization_save'){
          const syncErr=syncTaskWorkCrewOnParticipants(target.id,args.p_engineer_ids);
          if(syncErr)return syncErr;
          Object.assign(target,{date_from:args.p_date_from,date_to:args.p_date_to,engineer_ids:[...args.p_engineer_ids],lead_engineer:args.p_lead_engineer});
        }else Object.assign(target,structuredClone(args.p_data));
        target.revision++;audit.managerWrites.push({name,args:structuredClone(args)});audit.managerState=managerState();return {data:name==='service_order_save_one'?target.id:target.revision,error:null};
      }
      if(name==='service_order_organization_save'){
        const target=tables.service_orders.find(o=>o.id===args.p_id);
        if(!target)return finError('not_found','Задание не найдено.','id','P0002');
        if(role!=='admin'&&![target.owner_id,target.curator_id].includes(session.user.id))return {data:null,error:{code:'42501',message:'Нет прав менеджера.'}};
        const exp=args.p_expected??args.p_revision;
        if(exp!=null&&target.revision!==Number(exp))return finError('revision_conflict','Задание изменено другим пользователем.','revision','40001');
        const syncErr=syncTaskWorkCrewOnParticipants(target.id,args.p_engineer_ids);
        if(syncErr)return syncErr;
        Object.assign(target,{date_from:args.p_date_from,date_to:args.p_date_to,engineer_ids:[...(args.p_engineer_ids||[])],lead_engineer:args.p_lead_engineer||null});
        target.revision+=1;
        return {data:target.revision,error:null};
      }
      if(name==='service_order_save_one'){
        if(role!=='admin')return {data:null,error:{code:'42501',message:'Доступно только администратору.'}};
        const d=args.p_data||{};
        if(args.p_id){
          const target=tables.service_orders.find(o=>o.id===args.p_id);
          if(!target)return finError('not_found','Задание не найдено.','id','P0002');
          const exp=args.p_expected??args.p_revision;
          if(exp!=null&&target.revision!==Number(exp))return finError('revision_conflict','Задание изменено другим пользователем.','revision','40001');
          Object.assign(target,structuredClone(d));
          target.revision+=1;
          return {data:target.id,error:null};
        }
        const newId=crypto.randomUUID();
        const jobRow=tables.jobs.find(j=>j.id===args.p_job)||request;
        const created={
          ...task,
          id:newId,
          number:200+tables.service_orders.length+1,
          title:String(d.title||'').trim()||'Новое задание',
          work_mode:d.work_mode||'onsite',
          date_from:d.date_from||null,
          date_to:d.date_to||null,
          engineer_ids:[...(d.engineer_ids||[])],
          lead_engineer:d.lead_engineer||null,
          instructions:d.instructions||'',
          job_id:jobRow.id,
          seed_request_id:null,
          status:'draft',
          revision:1,
          jobs:jobRow,
          service_order_items:[],
          trip_service_orders:[],
        };
        tables.service_orders.push(created);
        const rawItems=Array.isArray(args.p_items)?args.p_items:[];
        let firstWId=null;
        rawItems.filter(i=>i.kind==='work').forEach((iw,idx)=>{
          const wId=crypto.randomUUID();
          if(!firstWId)firstWId=wId;
          const labor=Math.max(0.1,Number(iw.labor_hours??1));
          const crewSz=Math.max(1,parseInt(iw.crew_size??1,10)||1);
          finTaskWorks.push({id:wId,task_id:newId,catalog_id:iw.catalog_id||null,title:iw.title||'Работа',labor_hours:round3(labor),crew_size:crewSz,norm_hours:round3(labor/crewSz),norm_raised:false,position:idx+1,status:'planned',done_at:null,revision:1});
          for(const pid of created.engineer_ids)finTaskWorkCrew.push({work_id:wId,profile_id:pid});
          if(iw.billable===false)finTerms.set(`work:${wId}`,{warranty:true,payer_profile_id:null,special_rate:null,reason:iw.billable_reason||'Гарантия',revision:1});
        });
        for(const im of rawItems.filter(i=>i.kind==='material')){
          if(!firstWId){
            firstWId=crypto.randomUUID();
            finTaskWorks.push({id:firstWId,task_id:newId,catalog_id:null,title:'Работы и материалы задания',labor_hours:1,crew_size:1,norm_hours:1,norm_raised:false,position:1,status:'planned',done_at:null,revision:1});
          }
          const st=im.stock_id?tables.stock_catalog.find(s=>s.id===im.stock_id):null;
          finTaskMaterials.push({id:crypto.randomUUID(),task_id:newId,work_id:firstWId,stock_id:im.stock_id||null,title:im.title||st?.name||'Материал',unit:im.unit||st?.unit||'шт',qty_plan:Number(im.qty_plan??1),sale_price:Number(st?.price??0),unit_cost:Number(st?.cost??0),revision:1});
        }
        return {data:created.id,error:null};
      }
      if(financeJourney&&name==='job_request_save_canonical'){
        const target=args.p_id?tables.jobs.find(j=>j.id===args.p_id):{...request,id:crypto.randomUUID(),service_orders:[]};
        if(!target)return {data:null,error:{message:'Заявка не найдена'}};
        let seed=target.service_orders.find(o=>o.seed_request_id===target.id);
        if(!seed){seed={...task,id:crypto.randomUUID(),job_id:target.id,seed_request_id:target.id,status:'draft',service_order_items:[]};target.service_orders=[seed];}
        const saved={job_id:target.id,works:null,parts:null};
        // Since stage 4 the server writes only the request card; works and materials live in fin.
        for(const [kind,key] of (financeJourney==='legacy-request-works'?[['work','works'],['material','parts']]:[])){
          const incoming=args['p_'+key];if(incoming==null)continue;
          if(!['draft','assigned','paused'].includes(seed.status))return {data:null,error:{message:'Финансовый состав нельзя менять после начала выполнения задания'}};
          if(incoming.some(r=>seed.service_order_items.some(i=>i.id===r.id&&(i.legacy_job_work_id||i.legacy_job_part_id))))return {data:null,error:{message:'Историческую строку заявки нельзя менять обычным сохранением'}};
          const rows=incoming.map(r=>({...item,id:r.id,job_id:target.id,order_id:seed.id,kind,title:r.title||r.name,work_catalog_id:r.work_id||null,unit:r.unit,planned_qty:r.hours??r.qty,sku_snapshot:r.sku||'',unit_price_snapshot:r.price||0,unit_cost_snapshot:r.cost||0,approved_at:stamp,approved_by:manager,billable:r.billable,billable_reason:r.billable_reason||'',...(kind==='material'?{stock_catalog_id:r.stock_catalog_id||null}:{}),legacy_snapshot:{request_finance_generation:1,created_by:manager,...(kind==='material'?{catalog_pick:!!r.stock_catalog_id}:{})}}));
          seed.service_order_items=[...seed.service_order_items.filter(i=>i.kind!==kind||i.legacy_job_work_id||i.legacy_job_part_id),...rows];
          saved[key]=incoming.map(r=>({index:r.index,id:r.id,revenue:0,price:r.price||0,cost:r.cost||0,approved_at:stamp,approved_by:manager}));
        }
        Object.assign(target,structuredClone(args.p_rec));
        if(!args.p_id)tables.jobs.push(target);
        audit.financeWrites.push(structuredClone({name,args}));audit.financeRows=structuredClone(seed.service_order_items);if(managerJourney)audit.managerState=managerState();
        return {data:saved,error:null};
      }
      if(financeJourney&&name==='service_order_trip'){
        const created={...ride,id:crypto.randomUUID(),status:'planned',started_at:null,workbench_revision:1,route_stops:[ride.route_stops.at(-1)],route_geometry:null};
        tables.trips.push(created);tables.trip_service_orders.push({trip_id:created.id,order_id:order,service_orders:task,trips:created});
        tables.trip_jobs.push({trip_id:created.id,job_id:job,jobs:request});return {data:created.id,error:null};
      }
      if(financeJourney&&name==='trip_plan_save_tasks'){
        const droppedKeys=['econ_snapshot','plan_econ_snapshot','tariffs_snapshot','overrides','road_km_by_payer'];
        if(droppedKeys.some(k=>args.p_plan&&Object.hasOwn(args.p_plan,k))){
          audit.blockedWrites.push({name,args:structuredClone(args)});
          return {data:null,error:{code:'PGRST204',message:'Dropped trip column in p_plan'}};
        }
        const target=args.p_trip?tables.trips.find(t=>t.id===args.p_trip):{...ride,id:crypto.randomUUID(),workbench_revision:0,started_at:null,finished_at:null,fact_km:null};
        if(!target)return reject('missing trip');
        if(!args.p_trip){
          tables.trips.push(target);
          for(const orderId of args.p_order_ids){
            const linkedOrder=tables.service_orders.find(row=>row.id===orderId);
            tables.trip_service_orders.push({trip_id:target.id,order_id:orderId,service_orders:linkedOrder,trips:target});
          }
        }
        Object.assign(target,structuredClone(args.p_plan));target.workbench_revision++;
        audit.financeWrites.push(structuredClone({name,args}));if(managerJourney)audit.managerState=managerState();return {data:target.id,error:null};
      }
      if(name==='notification_set_read'){
        const row=tables.notification_inbox.find(n=>n.id===args.p_id&&n.recipient_id===session.user.id);
        if(!row)return {data:null,error:{message:'Уведомление недоступно'}};
        row.read_at=args.p_read?stamp:null;return {data:null,error:null};
      }
      if(name==='notification_mark_all_read'){
        let count=0;tables.notification_inbox.forEach(n=>{if(n.recipient_id===session.user.id&&!n.read_at&&n.created_at<=args.p_before){n.read_at=stamp;count++;}});return {data:count,error:null};
      }
      if(sourceStopJourney&&name==='gps_record_stop_draft_save'){
        const [existing]=tables.gps_record_stop_drafts;
        if(args.p_expected!==(existing?.revision||0))return {data:null,error:{message:'Выбор стоянок уже изменён'}};
        const row={track_id:args.p_track,source_revision:args.p_source_revision,source_points:args.p_source_points,
          revision:args.p_expected+1,stops:args.p_stops.map(stop=>({...stop,lat:client.lat,lng:client.lng}))};
        tables.gps_record_stop_drafts=[row];
        localStorage.setItem('qa:source-stop-drafts',JSON.stringify([row]));
        return {data:row.revision,error:null};
      }
      if(sourceStopJourney&&name==='gps_existing_trip_link'&&args.p_trip===trip){
        const [source]=tables.unassigned_tracks;
        Object.assign(source,{state:'linked',trip_id:trip});
        if(supplementalJourney){
          source.resolution={link_mode:'supplement',trip_id:trip};
          return {data:source.resolution,error:null};
        }
        Object.assign(ride,{status:'finished',started_at:source.started_at,finished_at:source.ended_at});
        const [draft]=tables.gps_record_stop_drafts;
        if(draft)Object.assign(draft,{trip_id:trip,source_current:true});
        for(const road of tables.gps_road_cut_drafts)Object.assign(road,{trip_id:trip,source_current:true,supplemental:false});
        if(sourceRoadJourney){
          const segment={kind:'track',km:20,fromTs:roads[0].start_at,toTs:roads[0].end_at,
            line:[[client.lng,client.lat],[client.lng+.1,client.lat+.05]]};
          tables.trip_tracks.push({trip_id:trip,km:20,updated_at:stamp,data:{trackKm:20,roadKm:0,segments:[segment]}});
        }
        for(const manual of tables.gps_manual_visit_drafts)manual.trip_id=trip;
        const [first]=sourceStopPoints,last=sourceStopPoints.at(-1);
        stays.push({id:'source-linked-stay',trip_id:trip,job_id:job,status:'detected',lat:first.lat,lng:first.lng,
          stay_from:first.ts,stay_to:last.ts,minutes_raw:12,crew_ids:[engineer],crew_source:'snapshot'});
        return {data:{trip_id:trip},error:null};
      }
      if(supplementAccounting&&name==='gps_supplement_preview'){
        const [source]=tables.unassigned_tracks;
        return {data:{trip:ride,source_to:supplementalPoints[3].ts,source_from:supplementalPoints[0].ts,stops:[],
          extra:supplementalPoints.slice(1,3),outside:1,source_revision:source.revision,
          before_digest:'before-gps',extra_digest:'extra-gps'},error:null};
      }
      if(supplementAccounting&&name==='gps_supplement_apply'){
        const [source]=tables.unassigned_tracks;
        const receipt={points_added:2,outside:1,km_before:12,km_after:12};
        source.resolution.accounting=receipt;
        tables.trip_tracks.push({trip_id:trip,km:args.p_track_data.km,updated_at:stamp,data:args.p_track_data});
        audit.supplementWrites.push(structuredClone(args));
        return {data:receipt,error:null};
      }
      if(sourceStopJourney&&name==='gps_manual_visit_draft_save'){
        const drafts=tables.gps_manual_visit_drafts;
        const prior=drafts.find(row=>row.id===args.p_id);
        if((prior?.revision||0)!==args.p_expected)return {data:null,error:{message:'Черновик изменился'}};
        if(args.p_remove&&prior){
          drafts.splice(drafts.indexOf(prior),1);
          localStorage.setItem('qa:source-manual-visits',JSON.stringify(drafts));
          return {data:prior.revision,error:null};
        }
        const revision=args.p_expected+1;
        const next={id:args.p_id,track_id:args.p_track,revision,confirmed_at:null,
          stay_from:new Date(args.p_from+'+03:00').toISOString(),stay_to:new Date(args.p_to+'+03:00').toISOString(),
          job_id:args.p_job,crew_ids:args.p_crew,reason:args.p_reason,jobs:request};
        if(prior)Object.assign(prior,next);else drafts.push(next);
        localStorage.setItem('qa:source-manual-visits',JSON.stringify(drafts));
        return {data:revision,error:null};
      }
      if(sourceStopJourney&&name==='gps_manual_visit_draft_confirm'){
        const draft=tables.gps_manual_visit_drafts.find(row=>row.id===args.p_draft&&row.trip_id===args.p_trip);
        if(!draft)return {data:null,error:{message:'Черновик недоступен'}};
        draft.confirmed_at=stamp;
        stays.push({id:draft.id,trip_id:trip,job_id:args.p_job,crew_ids:args.p_crew,manual_origin:true,
          stay_from:draft.stay_from,stay_to:draft.stay_to,minutes_mgr:30,status:'approved',note:draft.reason});
        ride.workbench_revision++;
        return {data:ride.workbench_revision,error:null};
      }
      const cr=currentCostRate();
      const reads = {
        client_active_tasks:(tables.service_orders||[]).filter(o=>['draft','assigned','in_progress','paused','review'].includes(o.status)&&(tables.jobs.find(j=>j.id===o.job_id)?.client_id===args.p_id)).map(o=>({id:o.id,number:o.number,title:o.title,status:o.status,trip_from:(o.trip_service_orders||[])[0]?.trips?.date_from||null})),
        soft_delete_client:'2026-10-01T09:00:00Z',
        soft_delete_equipment:'2026-10-01T09:00:00Z',
        restore_deleted:null,
        gps_existing_trip_options:sourceStopJourney?[{id:trip,date_from:'2026-10-04',date_to:'2026-10-06',
          status:replaceJourney?'finished':ride.status,link_mode:supplementalJourney?'supplement':replaceJourney?'replace':'import',vehicle_missing:replaceJourney}]:[],
        unassigned_track_points:(tables.vehicle_telemetry_archive||[]).map(p=>({...p,part:1})),
        unassigned_track_quote:{track_id:unassignedID,revision:0,km:120,points:sourceStopPoints?.length||3,gaps:1,rejected:0,rate:Number(cr?.km_cost??12.5),cost:Math.round(120*Number(cr?.km_cost??12.5))},
        legacy_personal_schedule_read:legacyCrewMissing&&role==='engineer'&&(args.p_trips||[]).includes(trip)?[{id:trip,status:'done',date_from:ride.date_from,date_to:ride.date_to,day_plan:ride.day_plan,engineer_ids:[],lead_engineer:null,schedule_only:true,route_stops:ride.route_stops.map(s=>({type:s.type,lat:s.lat,lng:s.lng})),route_plan:{km:ride.route_plan.km,drive_h:ride.route_plan.drive_h,legs:[]}}]:[],
        account_org_read: {job_title:role==='engineer'?'Выездной инженер':'Руководитель сервиса',manager:role==='engineer'?{...people[0],job_title:'Руководитель сервиса'}:null,reports:role==='engineer'?[]:people.slice(1).map(p=>({...p,job_title:'Сервисный инженер'}))},
        entity_people: people,
        trip_track_rebuild_context: (presenceRecoveryJourney||stage6AcceptJourney)?{trip:ride,source_from:ride.started_at,source_to:ride.finished_at,source_digest:'synthetic-source',stops:[{job_id:job,name:client.name,lat:client.lat,lng:client.lng}]}:null,
        trip_workbench_read: {
          trip:(args.p_trip&&tables.trips.find(t=>t.id===args.p_trip))||ride,
          job_ids:(() => {
            const tid=(args.p_trip&&tables.trips.find(t=>t.id===args.p_trip)?.id)||trip;
            const linked=(tables.trip_jobs||[]).filter(j=>j.trip_id===tid).map(j=>j.job_id);
            return linked.length?[...new Set(linked)]:[job];
          })(),
          stays: stays.filter((s) => s.trip_id === ((args.p_trip&&tables.trips.find(t=>t.id===args.p_trip)?.id)||trip)),
          removed: [],
          history,
        },
      };
      reads.trip_journal_read={...reads.trip_workbench_read,history:[],history_deferred:true};
      return Object.hasOwn(reads, name)
        ? { data: structuredClone(reads[name]), error: null }
        : reject("rpc:" + name);
    },
    channel() {
      const c = { on: () => c, subscribe: () => c, unsubscribe: () => {} };
      return c;
    },
    removeChannel: async () => {},
    functions: { invoke: async (name,{body}={}) => {
      if(!statsAnalysis||name!=="stats-ai")return reject("function:" + name);
      if(body.action==="status")return {data:{configured:true,version:body.version}};
      if(body.action!=="analyze")return reject("function:" + name);
      audit.analyses=(audit.analyses||0)+1;
      const section="## Ключевые наблюдения\nНа двух выездах **12 чел.-ч** ушло на дорогу. Проверьте состав экипажа и время на объектах перед изменением маршрута.\n";
      // Billed tokens as the function returns them: 0,04 $ for the analysis, 0,01 $ for a follow-up on GPT-5.4 mini.
      const usage=body.question?{input:24000,cached:16000,output:900,reasoning:300}:{input:18400,cached:0,output:6200,reasoning:4800};
      return {data:{answer:body.question?"Ответ на уточнение":"## Главный вывод\nРасходы на транспорт ниже плана на **20 тыс. грн**.\n"+section.repeat(24),usage}};
    } },
  };
  if(['gps-edit','gps-gap'].includes(unifiedJournalJourney)){
    const rpc=db.rpc.bind(db);
    const {track,ride,stop}=audit.editFixture;
    audit.writes=[];
    db.rpc=async(name,args)=>{
      const leg=track.data.segments[2];
      if(name==='fin_gps_review_view'){
        const response=await rpc(name,args);
        const legs=track.data.segments.flatMap((s,index)=>s.kind==='road'?[{index,key:index===2?'leg':'first',from:s.fromTs,to:s.toTs,risk:!s.gps_mode,pending:!s.gps_mode}]:[]);
        response.data.editor={legs,issues:[]};
        return response;
      }
      if(name.startsWith('gps_edit_')){
        const {road,parts}=args.p_edit;
        const until=parts[0]?.to||stop.stay_to;
        const summary={km:81.4+(road?.km??leg.km),stay_id:parts.length?stop.id:null,
          parts,minutes:180+(Date.parse(until)-Date.parse(leg.gapFromTs))/60000};
        if(name==='gps_edit_preview')return {data:{preview:'checked',summary}};
        if(name==='gps_edit_apply'){
          audit.writes.push(args);
          if(road)Object.assign(leg,{gps_original:structuredClone(leg),gps_mode:road.mode,gps_source:road.source,line:road.line||null,km:road.km});
          leg.fromTs=until;stop.stay_to=until;
          Object.assign(stop.presence_evidence.recovery_parts[0],{to:until,minutes:summary.minutes-180});
          Object.assign(track.data,{km:summary.km,roadKm:leg.km});
          ride.fact_km=summary.km;ride.workbench_revision++;
          return {data:{summary,trip_revision:ride.workbench_revision}};
        }
      }
      return rpc(name,args);
    };
  }
  // Offline HTML must not reset the storage of the app on the same origin.
  if(offlinePreview)return {db,people,manager};
  window.supabase = { createClient: () => db };
  const savedRanges=preserveRanges?Object.fromEntries(['gt','load','rev','journal','summary'].map(k=>[k,localStorage.getItem('dl_range_'+k)])):{};
  if(canonicalPlanner==='week-facts'){
    const start=Date.parse('2026-10-05T04:00:00Z'),segments=Array.from({length:200},(_,i)=>({kind:'track',km:1,fromTs:new Date(start+i*30000).toISOString(),toTs:new Date(start+(i+1)*30000).toISOString()}));
    segments.push({kind:'line',km:1,fromTs:'2026-10-05T06:00:00Z',toTs:'2026-10-05T06:30:00Z'},{kind:'road',km:1,fromTs:'2026-10-05T06:30:00Z',toTs:'2026-10-05T07:30:00Z'});
    tables.trip_tracks.push({trip_id:trip,data:{segments}});
    const extra={...ride,id:'30000000-0000-4000-8000-000000000005',number:205,date_from:'2026-10-05',date_to:'2026-10-05',lead_engineer:other,engineer_ids:[other]};tables.trips.push(extra);
    tables.trip_tracks.push({trip_id:extra.id,data:{segments:[{kind:'track',km:1,fromTs:'2026-10-05T12:00:00Z',toTs:'2026-10-05T13:00:00Z'}]}});
  }
  const savedPlanner=canonicalPlanner?Object.fromEntries(['dlight:planner-view:https://anqfbljgfimoaziztdxe.supabase.co:'+session.user.id,'qa:planner-staff-days'].map(k=>[k,localStorage.getItem(k)])):{};
  // Вид и выбранные колонки диспетчера переживают перезагрузку, если тест это проверяет.
  const savedDispatcher=preserveDispatcher?Object.keys(localStorage).filter(k=>k.startsWith('dlight.dispatcher.')).map(k=>[k,localStorage.getItem(k)]):[];
  localStorage.clear();
  for(const [key,value] of [...Object.entries(savedPlanner),...savedDispatcher])if(value!==null)localStorage.setItem(key,value);
  if(!canonicalPlanner||!localStorage.getItem('dlight:planner-view:https://anqfbljgfimoaziztdxe.supabase.co:'+session.user.id))localStorage.setItem('dlight:planner-view:https://anqfbljgfimoaziztdxe.supabase.co:'+session.user.id,JSON.stringify({from:'2026-10-05',to:canonicalPlanner==='tray'?'2026-10-11':'2026-10-06',people:[engineer,other,...(canonicalPlanner==='transfer'?['00000000-0000-4000-8000-000000000004']:[])]}));
  localStorage.setItem(
    "dl_range_gt",
    JSON.stringify({ from: "2026-10-05", to: "2026-10-18" }),
  );
  localStorage.setItem(
    "dl_range_load",
    JSON.stringify({ from: "2026-10-05", to: "2026-10-18" }),
  );
  localStorage.setItem(
    "dl_range_rev",
    JSON.stringify({ from: "2026-09-21", to: "2026-10-05" }),
  );
  localStorage.setItem('dl_range_journal',JSON.stringify({from:'2026-10-01',to:'2026-10-31'}));
  for(const [k,v] of Object.entries(savedRanges))if(v)localStorage.setItem('dl_range_'+k,v);
}
export const fixtureIDs = {
  job: "10000000-0000-4000-8000-000000000001",
  order: "20000000-0000-4000-8000-000000000001",
  trip: "30000000-0000-4000-8000-000000000001",
  activeOrder: "20000000-0000-4000-8000-000000000002",
  task202: "20000000-0000-4000-8000-000000000202",
  task204: "20000000-0000-4000-8000-000000000204",
  task205: "20000000-0000-4000-8000-000000000205",
  task206: "20000000-0000-4000-8000-000000000206",
  task207: "20000000-0000-4000-8000-000000000207",
  trip58: "30000000-0000-4000-8000-000000000058",
};
