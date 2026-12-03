// Synthetic company. Never reuse real sessions, credentials, or customer data.
export function installMockBackend({ maintenancePlanJourney = false, maintenanceJourney = false, depotJourney = false, role = "logist", theme = "light", legacyCrewMissing = false, unassignedJourney = false, unassignedCount = 1, preserveRanges = false, scheduleJourney = false, tinySchedulePiece = false, roadSliverJourney = false, lateScheduleCut = false, signedOut = false, financeJourney = false, entityAudit = false, entityJourney = false, presenceRecoveryJourney = false, unifiedJournalJourney = false, decisionQueue = false, reviewOrder = false, designTripChoices = false, mapTrackDesign = false, summaryOrphans = false, runningSchedule = false, managerJourney = false, canonicalPlanner = false, staffDayDelay = 0, staffDayFailures = 0, catalogueJourney = false, remainderJourney = false, mapWork = false, directoryJourney = false } = {}) {
  if(managerJourney){financeJourney=true;entityAudit=true;}
  const manager = "00000000-0000-4000-8000-000000000001",
    engineer = "00000000-0000-4000-8000-000000000002",
    other = "00000000-0000-4000-8000-000000000003";
  const job = "10000000-0000-4000-8000-000000000001",
    order = "20000000-0000-4000-8000-000000000001",
    trip = "30000000-0000-4000-8000-000000000001";
  const stamp = "2026-10-05T07:00:00Z";
  const people = [
    {
      id: manager,
      full_name: "Демо · диспетчер",
      role: "logist",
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
    title: "Диагностика и замена уплотнений",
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
    econ_snapshot: { km:128,driveH:2,workH:6,legs:[],days:1,nights:0,revenue:10000,rWork:7500,rParts:500,rTravel:1600,rPerDiem:400,cLabor:4500,cKm:1280,cDay:400,cNight:0,cParts:240,cost_plan:6420,profit_plan:3580,cost_basis:"plan" },
    plan_econ_snapshot: { km:128,driveH:2,workH:6,legs:[],days:1,nights:0,revenue:10000,rWork:7500,rParts:500,rTravel:1600,rPerDiem:400,cLabor:4500,cKm:1280,cDay:400,cNight:0,cParts:240,cost_plan:6420,profit_plan:3580,cost_basis:"plan" },
    notes: "Демонстрационный выезд",
    fact_km: null,
  };
  if(tinySchedulePiece)ride.day_plan={start:{d:'2026-10-05',t:7},cuts:[{after:2.1,at:{d:'2026-10-05',t:9.5}}]};
  if(roadSliverJourney){
    // A quarter-hour cut can leave a 1.56-minute work tail before the return road.
    ride.day_plan={start:{d:'2026-10-05',t:7.5},cuts:[{after:8.25,at:{d:'2026-10-05',t:15.75}}]};
    ride.route_stops.push({type:'end',name:'Депо',lat:49.98,lng:36.2});
    for(const snapshot of [ride.econ_snapshot,ride.plan_econ_snapshot]){
      snapshot.driveH=5.5;
      snapshot.legs=[{a:'49.98000,36.20000',b:'49.99000,36.23000',h:2.276,km:64},{a:'49.99000,36.23000',b:'49.98000,36.20000',h:3.224,km:64}];
    }
  }
  if(lateScheduleCut)ride.day_plan={start:{d:'2026-10-05',t:7},cuts:[{after:2,at:{d:'2026-10-05',t:18}}]};
  if(managerJourney?.routeBuilder)ride.route_stops.push({type:'wp',name:'Промежуточная точка',lat:49.97,lng:36.24});
  task.trip_service_orders = [{ trip_id: trip, trips: ride }];
  if(runningSchedule){ride.status='in_progress';ride.started_at='2026-10-05T04:00:00Z';request.job_works[0].hours=24;ride.econ_snapshot.workH=ride.plan_econ_snapshot.workH=24;ride.day_plan={start:{d:'2026-10-05',t:7},cuts:[{after:9,at:{d:'2026-10-06',t:7}}]};}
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
    costs: { km: 12.5, hour: 750, day: 600, night: 1500 },
    tariffs: { km: 15, hour: 1250, day: 600, night: 1500 },
    default_theme: { mode: theme },
    tariff_profiles: [],
    avoid_zones: [],
    ors_proxy: managerJourney?.routeBuilder?'https://anqfbljgfimoaziztdxe.supabase.co/functions/v1/ors':'',
    stay_radius_m: 300,
    stay_min_minutes: 10,
  };
  if(roadSliverJourney)Object.assign(settings,{day_start:7.5,day_end:17,tolerance_h:2});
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
    econ_snapshot: {
      km: 128,
      revenue: 1250000,rWork:850000,rParts:200000,rTravel:200000,rPerDiem:0,workH:6,driveH:2,days:1,nights:0,cLabor:500000,cKm:300000,cDay:0,cNight:0,cParts:100000,
      cost_plan: 850000,
      cost_fact: 900000,
      profit_plan: 400000,
      profit_fact: 350000,
      cost_basis: "fact",
      presence_basis: "person_hours_v1",
    },
  };
  pastTrip.plan_econ_snapshot={...pastTrip.econ_snapshot,cLabor:450000,cost_basis:'plan'};
  const completedTask={...task,id:'task-completed',status:'completed',date_from:'2026-09-30',date_to:'2026-09-30',service_order_items:[{...item,id:'item-completed',order_id:'task-completed',done_qty:6,billable:false}]};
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
  const activeTask = {...task,id:"20000000-0000-4000-8000-000000000002",number:102,status:"in_progress",service_order_items:[{...item,id:"task-active-item",order_id:"20000000-0000-4000-8000-000000000002",done_qty:2,financial_revenue_snapshot:7500,financial_cost_snapshot:4500,result_note:"Выполнена диагностика; замена уплотнения запланирована."},{...item,id:"task-active-material",order_id:"20000000-0000-4000-8000-000000000002",kind:"material",title:"Уплотнение насоса и комплект монтажных материалов",work_catalog_id:null,stock_catalog_id:"stock-a",unit:"шт",planned_qty:2,done_qty:1,unit_price_snapshot:250,unit_cost_snapshot:120,result_note:"Использовано одно уплотнение."}],trip_service_orders:[]};
  tables.service_orders.push(activeTask);
  tables.service_order_items.push(...activeTask.service_order_items);
  const history=[{id:"history-a",trip_id:trip,revision:0,recorded_at:stamp,actor_id:manager,reason:"Уточнён порядок посещения объектов",snapshot:{date_from:ride.date_from,job_ids:[job],route_stops:ride.route_stops,econ_snapshot:ride.econ_snapshot}}];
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
  const audit = (window.__visualQA = {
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
  if (role === "admin") people[0].role = "admin";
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
    const second={...task,id:'journal-second-task',number:472,title:'Настройка сети'};tables.service_orders.push(second);tables.trip_service_orders.push({trip_id:trip,order_id:second.id,service_orders:second});
    tables.trip_stay_task_allocations=[{stay_id:'journal-stay-3',service_order_id:task.id,share:.5},{stay_id:'journal-stay-3',service_order_id:second.id,share:.3}];
    const segments=[{kind:'track',km:74.2,fromTs:ride.started_at,toTs:'2026-10-05T07:50:00Z',line:[[36.2,49.98],[36.23,49.99],[36.25,50.01]],fromPt:{lat:49.98,lng:36.2},toPt:{lat:50.01,lng:36.25}},{kind:'road',km:13.2,fromTs:'2026-10-05T07:50:00Z',toTs:'2026-10-05T08:20:00Z',line:[[36.25,50.01],[36.24,50.015],[36.23,50.01]],fromPt:{lat:50.01,lng:36.25},toPt:{lat:50.01,lng:36.23}}];
    tables.trip_tracks.push({trip_id:trip,km:87.4,updated_at:stamp,data:{trackKm:74.2,roadKm:13.2,segments,presence:{source_to:ride.finished_at,motion_intervals:[{...span('07:50','08:20'),source:'ors'}]}}});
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
    {source_key:'road:'+trip+':0',kind:'road',trip_id:trip,order_id:null,people:[engineer,other],parts:[{id:'road-first',date:'2026-10-05',start:7,end:9,offset:0}]},
    {source_key:'work:'+order+':'+trip,kind:'work',trip_id:trip,order_id:order,people:[engineer,other],parts:[{id:'work-first',date:'2026-10-05',start:9,end:15,offset:0}]},
    {source_key:'road:'+trip+':1',kind:'road',trip_id:trip,order_id:null,people:[engineer,other],parts:[{id:'road-last',date:'2026-10-05',start:15,end:17,offset:0}]}
  ].filter(g=>canonicalPlanner!=='carryover'||g.kind==='work').map(g=>canonicalPlanner==='carryover'?{...g,parts:[{id:'work-first',date:'2026-10-05',start:12,end:17,offset:0}]}:g).map(g=>({...g,revision:0,order_revision:g.order_id?task.revision:null,trip_revision:ride.workbench_revision,manual:false,stale:false,basis:'synthetic',auto_parts:structuredClone(g.parts),auto_people:[...g.people]}));
  if(canonicalPlanner==='conflicts'){
    // Overflow past the task end date and a route-order booking on the next day.
    task.date_from='2026-10-05';task.date_to='2026-10-05';
    const work=plannerGroups.find(g=>g.kind==='work');work.parts=[{id:'work-first',date:'2026-10-05',start:9,end:15,offset:0},{id:'work-late',date:'2026-10-06',start:7,end:9,offset:6}];work.auto_parts=structuredClone(work.parts);
    plannerGroups.push({...structuredClone(work),source_key:'work:'+order+':booking',booking:true,conflict:'order',parts:[{id:'booking',date:'2026-10-06',start:11,end:14,offset:0}],auto_parts:[{id:'booking',date:'2026-10-06',start:11,end:14,offset:0}]});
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
  if(canonicalPlanner==='historical'){task.status='completed';ride.status='done';}
  if(canonicalPlanner){
    tables.staff_day=JSON.parse(localStorage.getItem('qa:planner-staff-days')||'[]');audit.staffDayRows=tables.staff_day;audit.staffDayWrites=[];
    if(canonicalPlanner==='palette')tables.trip_tracks.push({trip_id:trip,data:{segments:[{kind:'track',km:20,fromTs:'2026-10-05T04:00Z',toTs:'2026-10-05T05:00Z'},{kind:'road',km:20,fromTs:'2026-10-05T05:00Z',toTs:'2026-10-05T06:00Z'},{kind:'line',km:20,fromTs:'2026-10-05T06:00Z',toTs:'2026-10-05T07:00Z'}]}});
    stays.splice(0,stays.length);stays.push({id:'planner-stay',trip_id:trip,job_id:job,service_order_id:order,status:'detected',crew_source:'snapshot',crew_ids:[engineer,other],minutes_raw:120,stay_from:'2026-10-05T07:30:00Z',stay_to:'2026-10-05T10:30:00Z',presence_evidence:{gps_intervals:[{from:'2026-10-05T07:30:00Z',to:'2026-10-05T09:30:00Z'}],recovery_parts:[{key:'extension',from:'2026-10-05T09:30:00Z',to:'2026-10-05T10:30:00Z',side:'after',minutes:60}]}});
  }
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
      async download(path){
        if(visitJourney!=='photos'||bucket!=='order-result-photos'||!uploadedWorkPhotos.has(path))return reject('storage.download');
        audit.workPhotoDownloads.push(path);
        return {data:uploadedWorkPhotos.get(path),error:null};
      }
    };}},
    from(table) {
      audit.reads.push(table);
      let rows = structuredClone(tables[table] || []), queryError = null,
        single = false,
        head = false;
      if(legacyCrewMissing&&role==='engineer'&&table==='trips')rows=rows.filter(t=>t.id!==trip);
      const result = () => ({
        data: queryError || head ? null : single ? rows[0] || null : rows,
        count: rows.length,
        error: queryError,
      });
      const b = {
        select: (_cols, opts) => {
          head = !!opts?.head;
          if(table==='service_orders'&&_cols){
            // Canonical task columns, verified against production schema.
            // Embedded relationships have their own fields; do not treat them as task columns.
            const columns=new Set('id,number,title,status,closed_with_remainder_at,work_mode,date_from,date_to,lead_engineer,engineer_ids,instructions,result_note,revision,legacy_trip_id,legacy_snapshot,created_by,created_at,updated_at,job_id,seed_request_id,curator_id,owner_id'.split(','));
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
        b[action] = () => {
          const out = reject(table + "." + action);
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
          then(a,z){if(!['admin','logist'].includes(role))return Promise.resolve(reject('maintenance_levels.'+method)).then(a,z);
            const list=tables.maintenance_levels;
            if(method==='insert'){const row={id:'level-'+crypto.randomUUID().slice(0,8),...structuredClone(values)};list.push(row);}
            else{const hit=list.filter(r=>filters.every(f=>f(r)));if(method==='delete')hit.forEach(r=>list.splice(list.indexOf(r),1));else hit.forEach(r=>Object.assign(r,structuredClone(values)));}
            audit.maintenanceWrites.push({method,values:structuredClone(values??null)});return Promise.resolve({data:null,error:null}).then(a,z);}};return c;};
        b.insert=values=>chain('insert',values);b.update=values=>chain('update',values);b.delete=()=>chain('delete');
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
        const allowed=['admin','logist'].includes(role)&&[engineer,other].includes(row.engineer)&&/^\d{4}-\d{2}-\d{2}$/.test(row.date),valid=allowed&&Number.isFinite(row.start_h)&&Number.isFinite(row.end_h)&&row.start_h>=0&&(row.end_h>row.start_h||row.start_h===0&&row.end_h===0&&row.tol_h===0)&&row.end_h+row.tol_h<=24;
        if(!valid)return Promise.resolve(reject('staff_day.upsert'));
        audit.staffDayWrites.push(structuredClone(row));const prior=tables.staff_day.find(r=>r.engineer===row.engineer&&r.date===row.date);if(prior)Object.assign(prior,structuredClone(row));else tables.staff_day.push(structuredClone(row));
        localStorage.setItem('qa:planner-staff-days',JSON.stringify(tables.staff_day));return Promise.resolve({data:[structuredClone(row)],error:null});
      };
      if(canonicalPlanner&&table==='staff_day')for(const method of ['update','delete'])b[method]=values=>{
        const conditions=[];const chain={eq:(k,v)=>{conditions.push([k,v]);return chain;},is:(k,v)=>{conditions.push([k,v]);return chain;},select:async()=>{
          if(!['admin','logist'].includes(role))return reject('staff_day.'+method);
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
      return b;
    },
    async rpc(name,args={}) {
      audit.reads.push("rpc:" + name);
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
      if(name==='entity_finance_read'){
        if(!scopedFinanceJourney)return {data:null,error:{code:'PGRST202',message:'RPC unavailable'}};
        return {data:role==='engineer'?null:structuredClone(scopedFinance(args.p_scope,args.p_id)),error:null};
      }
      if(name==='entity_finance_adjust'&&scopedFinanceJourney){
        const {p_scope:scope,p_id:id,p_subject:subject,p_previous:previous,p_value:value}=args;
        if(role==='engineer'||JSON.stringify(financeLocal(scope,id,subject))!==JSON.stringify(previous))return reject(name);
        financeAdjustments.set(termsKey(scope,id,subject),structuredClone(value));audit.scopedFinanceWrites.push(structuredClone(args));
        return {data:structuredClone(value),error:null};
      }
      if(name==='journal_road_read'||name==='journal_road_exceptions'){
        if(!roadJourney)return {data:null,error:{code:'PGRST202',message:'RPC unavailable'}};
        const sections=roads.filter(row=>Object.keys(row.local).length);
        return {data:structuredClone(name==='journal_road_read'?roadModel():sections.length?[{item:paymentTrip(),sections}]:[]),error:null};
      }
      if(name==='journal_road_split_preview'&&roadJourney){
        const row=roads.find(item=>item.id===args.p_id);
        const left=Math.round(row.km*(args.p_at*1000-Date.parse(row.start_at))/(Date.parse(row.end_at)-Date.parse(row.start_at))*100)/100;
        return {data:{left,right:row.km-left},error:null};
      }
      if(name==='journal_road_save'&&roadJourney){
        const row=roads.find(item=>item.id===args.p_id);
        if(!row||args.p_revision!==roadRevision)return reject(name);
        const value=structuredClone(args.p_value);
        if(args.p_action==='terms')row.local=value;
        if(args.p_action==='rates')row.rates=value;
        if(args.p_action==='shares'){row.shares=value;row.manual=true;}
        if(args.p_action==='split'){
          const cut=new Date(value*1000).toISOString(),previousEnd=row.end_at;
          const ratio=(Date.parse(cut)-Date.parse(row.start_at))/(Date.parse(previousEnd)-Date.parse(row.start_at));
          const left=Math.round(row.km*ratio*100)/100,right=structuredClone(row);
          right.id=row.base_id+'~'+value;right.start_at=cut;right.km=right.measured_km=row.km-left;
          row.km=row.measured_km=left;row.end_at=cut;
          for(const [id,km] of Object.entries(row.shares)){row.shares[id]=Math.round(km*ratio*100)/100;right.shares[id]=km-row.shares[id];}
          roads.splice(roads.indexOf(row)+1,0,right);
        }
        audit.roadWrites.push(structuredClone(args));roadRevision++;
        return {data:structuredClone(roadModel()),error:null};
      }
      if(name==='entity_payment_terms_read'){
        if(!managerJourney?.paymentJourney)return {data:null,error:{code:'PGRST202',message:'RPC unavailable'}};
        const scope=args.p_scope,resolved={job:[job,paymentRequest],order:[order,paymentOrder],trip:[trip,paymentTrip]}[scope];
        if(!resolved||resolved[0]!==args.p_id)return {data:null,error:{code:'42501',message:'Условия оплаты недоступны'}};
        return {data:structuredClone({scope,item:resolved[1](),editable:role!=='engineer',profiles:paymentProfiles.map(({id,name,def_paid,def_warranty})=>({id,name,def_paid,def_warranty})),
          ...(scope==='job'?{orders:[paymentOrder()],trips:[paymentTrip()]}:{})}),error:null};
      }
      if(name==='entity_payment_terms_save'&&managerJourney?.paymentJourney){
        const {p_scope:scope,p_id:id,p_subject:subject,p_previous:previous,p_terms:terms}=args;
        if(role==='engineer'||JSON.stringify(savedTerms(scope,id,subject))!==JSON.stringify(previous))return reject(name);
        if(terms.payer&&!paymentProfiles.some(profile=>profile.id===terms.payer))return {data:null,error:{code:'P0001',message:'Выберите плательщика из тарифных профилей'}};
        paymentTerms.set(termsKey(scope,id,subject),structuredClone(terms));
        audit.paymentWrites.push(structuredClone(args));
        return {data:structuredClone(terms),error:null};
      }
      if(name==='service_order_trip_results'&&sessionJourney){
        const accepted=sessions.flatMap(session=>session.versions.at(-1)?.result?.items||[]);
        return {data:{has_links:false,has_receipts:sessions.some(session=>session.event),trips:structuredClone(args.p_order===order?sessions:[]),
          accepted_hours:Object.fromEntries(accepted.map(row=>[row.id,row.hours])),sessions_supported:true},error:null};
      }
      if(name==='service_order_work_session_create'&&sessionJourney){
        if(args.p_order!==order||!(args.p_hours>0)||String(args.p_basis||'').trim().length<5)return reject(name);
        if(!sessions.some(session=>session.id===args.p_operation))sessions.push({id:args.p_operation,date_from:args.p_date,date_to:args.p_date,
          label:'Работа без поездки',status:'finished',revision:1,linked:true,standalone:true,basis:args.p_basis,hours:args.p_hours,created_by:session.user.id,
          presence:{confirmed:true,no_work:false,base:args.p_hours,used:0,available:args.p_hours},state:null,event:null,latest:null,versions:[]});
        audit.sessionWrites.push({name,args:structuredClone(args)});
        return {data:args.p_operation,error:null};
      }
      if(name==='service_order_work_session_delete'&&sessionJourney){
        const index=sessions.findIndex(row=>row.id===args.p_session&&!row.event);
        if(args.p_order!==order||index<0)return reject(name);
        sessions.splice(index,1);audit.sessionWrites.push({name,args:structuredClone(args)});
        return {data:null,error:null};
      }
      if(name==='service_order_trip_result_write'&&sessionJourney){
        const target=sessions.find(row=>row.id===args.p_trip);
        if(!target||args.p_order!==order||args.p_expected_event!==target.event||args.p_order_revision!==task.revision||args.p_trip_revision!==target.revision)return reject(name);
        if(args.p_action==='accepted'&&role==='engineer')return reject(name);
        const latest={...structuredClone(args.p_result),hours:args.p_result.items.reduce((sum,row)=>sum+row.hours,0),standalone:true,basis:target.basis};
        for(const entry of latest.items){
          const item=task.service_order_items.find(row=>row.id===entry.id);
          Object.assign(entry,{kind:item.kind,title:item.title,unit:item.unit,planned_qty:item.planned_qty});
        }
        if(args.p_action==='accepted'){
          for(const row of task.service_order_items)row.done_qty=latest.items.find(entry=>entry.id===row.id).qty;
          task.revision++;
          target.versions.push({event:args.p_operation,result:latest,at:stamp,actor:manager});
        }
        Object.assign(target,{latest,event:args.p_operation,state:args.p_action,submitted_revision:target.revision});
        audit.visitWrites.push(structuredClone(args));
        return {data:{revision:task.revision,event:target.event},error:null};
      }
      if(name==='service_order_trip_results'){
        const linked=!!visitJourney&&args.p_order===order;
        const accepted=visit.versions.at(-1)?.result;
        const extraPartCost=(accepted?.extra_parts||[]).reduce((sum,part)=>sum+part.qty*part.unit_cost,0);
        return {data:{has_links:linked,has_receipts:linked&&!!visit.event,trips:linked?[structuredClone(visit)]:[],
          accepted_hours:linked&&accepted?Object.fromEntries(accepted.items.map(row=>[row.id,row.hours])):{},
          ...(visitJourney==='extras'?{extra_parts_supported:true,extra_part_cost:role==='engineer'?0:extraPartCost}:{}),
          ...(visitJourney==='photos'?{photos_supported:true}:{})},error:null};
      }
      if(name==='service_order_trip_review_queue')return {data:visitJourney==='manager'&&visit.state==='submitted'?
        [{order_id:order,trip_id:trip,number:task.number,title:task.title,vehicle_label:visit.label,date_from:visit.date_from,at:stamp}]:[],error:null};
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
      if(name==='service_order_trip_result_write'&&visitJourney){
        if(args.p_order!==order||args.p_trip!==trip||args.p_expected_event!==visit.event||
          args.p_order_revision!==task.revision||args.p_trip_revision!==visit.revision)return reject(name);
        if(visitJourney==='photos'){
          audit.workPhotoAttempts.push(args.p_operation);
          if(audit.workPhotoAttempts.length===1)return {data:null,error:{message:'Временная ошибка сохранения'}};
        }
        const latest={...structuredClone(args.p_result),hours:args.p_result.items.reduce((sum,row)=>sum+row.hours,0)};
        for(const entry of latest.items){
          const item=task.service_order_items.find(row=>row.id===entry.id);
          Object.assign(entry,{kind:item.kind,title:item.title,unit:item.unit,planned_qty:item.planned_qty});
          if(item.kind==='material')entry.parent_work_id=item.parent_work_id??null;
        }
        if(args.p_action==='accepted'){
          for(const row of task.service_order_items)row.done_qty=latest.items.find(entry=>entry.id===row.id).qty;
          task.revision++;
          visit.versions.push({event:args.p_operation,result:latest,at:stamp,actor:manager});
          if(visitJourney==='extras')tables.service_order_extra_part_costs=[{order_id:order,trip_id:trip,
            cost:(latest.extra_parts||[]).reduce((sum,part)=>sum+part.qty*part.unit_cost,0)}];
        }
        Object.assign(visit,{latest,event:args.p_operation,state:args.p_action,submitted_revision:visit.revision});
        audit.visitWrites.push(structuredClone(args));
        return {data:{revision:task.revision,event:visit.event},error:null};
      }
      if(name==='planner_snapshot')return {data:{overdue:canonicalPlanner==='progress'?[{kind:'order',id:order,type:'overdue',date:'2026-10-02'},{kind:'trip',id:trip,type:'late',date:'2026-10-02'}]:[],groups:structuredClone(plannerGroups.filter(g=>g.parts.some(p=>p.date>=args.p_from&&p.date<=args.p_to)||g.trip_id&&plannerGroups.some(h=>h.trip_id===g.trip_id&&h.parts.some(p=>p.date>=args.p_from&&p.date<=args.p_to))))},error:null};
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
      if((presenceRecoveryJourney||unifiedJournalJourney)&&name==='trip_presence_save_tasks'){
        if(role==='engineer')return reject(name);
        if(args.p_expected!==ride.workbench_revision)return {data:null,error:{message:'Выезд изменён. Обновите поездку.'}};
        for(const input of args.p_stays){const s=stays.find(s=>s.id===input.id);if(!s)return reject('missing stay');Object.assign(s,structuredClone(input),{crew_source:'manager',mgr_by:session.user.id,mgr_at:new Date().toISOString(),note:args.p_reason});if(input.task_allocations){tables.trip_stay_task_allocations=tables.trip_stay_task_allocations.filter(a=>a.stay_id!==s.id).concat(input.task_allocations.map(a=>({stay_id:s.id,service_order_id:a.order_id,share:a.share})));}}
        ride.workbench_revision++;audit.recoveryWrites.push({name,args:structuredClone(args)});return {data:ride.workbench_revision,error:null};
      }
      // This read RPC is supported even by the default read-only fixture.
      if(name==='entity_activity_results'){
        const results=resultEvents.filter(event=>{
          if(args.p_kind==='order')return event.order_id===args.p_id;
          if(args.p_kind==='job')return tables.service_orders.some(o=>o.id===event.order_id&&o.job_id===args.p_id);
          if(args.p_kind==='trip')return tables.trip_service_orders.some(link=>link.order_id===event.order_id&&link.trip_id===args.p_id);
          return false;
        });
        return {data:structuredClone(results),error:null};
      }
      if((entityJourney||standaloneWorkPlan)&&name==='service_order_record_result'){
        const target=tables.service_orders.find(o=>o.id===args.p_id),bad=message=>({data:null,error:{message,code:'QA_ENTITY_VALIDATION'}});
        if(!target||role==='engineer'&&!target.engineer_ids.includes(session.user.id))return bad('Задание недоступно');
        const signature=JSON.stringify({actor:session.user.id,order:args.p_id,items:args.p_items,note:args.p_note,date:args.p_actual_date,basis:args.p_basis??null});
        const previous=resultOperations.get(args.p_operation_id);
        if(previous)return previous.signature===signature?{data:structuredClone(previous.data),error:null}:bad('Операция уже использована для другого результата');
        if(target.revision!==args.p_expected)return bad('Задание изменилось. Открой текущую версию');
        if(!['in_progress','paused','review'].includes(target.status)||target.status==='review'&&role==='engineer')return bad('Ввод результата недоступен');
        if(!/^[0-9a-f-]{36}$/i.test(args.p_operation_id||'')||!/^\d{4}-\d{2}-\d{2}$/.test(args.p_actual_date||'')||!Array.isArray(args.p_items))return bad('Не заполнены параметры результата');
        if(new Set(args.p_items.map(i=>i.id)).size!==args.p_items.length||args.p_items.some(i=>!target.service_order_items.some(r=>r.id===i.id)||!Number.isFinite(i.done_qty)||i.done_qty<0||i.done_qty>Number(target.service_order_items.find(r=>r.id===i.id).planned_qty)-Number(target.service_order_items.find(r=>r.id===i.id).transferred_qty||0)))return bad('Некорректный объём выполнения');
        for(const result of args.p_items){const row=target.service_order_items.find(i=>i.id===result.id);row.done_qty=result.done_qty;row.result_note=result.result_note||'';}
        target.result_note=args.p_note||'';target.revision++;
        const event={id:crypto.randomUUID(),order_id:target.id,actor_id:session.user.id,recorded_at:stamp,actual_date:args.p_actual_date,snapshot:resultSnapshot(target)};
        resultEvents.push(event);const data={revision:target.revision,event_id:event.id};resultOperations.set(args.p_operation_id,{signature,data});
        audit.entityWrites.push({name,args:structuredClone(args)});audit.entityResults=structuredClone(resultEvents);
        return {data:structuredClone(data),error:null};
      }
      if(entityJourney&&name==='entity_activity_pin'){
        const config=activityConfig[args.p_kind],target=config?.rows.find(r=>r.id===args.p_id),comment=config&&(tables[config.table]||[]).find(r=>r.id===args.p_comment&&r[config.key]===args.p_id);
        if(!target||!comment||!(role==='admin'||role==='logist'||[target.owner_id,target.curator_id].includes(session.user.id)))return {data:null,error:{message:'Нет права закреплять этот комментарий',code:'42501'}};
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
        if(name==='service_order_organization_save')Object.assign(target,{date_from:args.p_date_from,date_to:args.p_date_to,engineer_ids:[...args.p_engineer_ids],lead_engineer:args.p_lead_engineer});else Object.assign(target,structuredClone(args.p_data));target.revision++;audit.managerWrites.push({name,args:structuredClone(args)});audit.managerState=managerState();return {data:name==='service_order_save_one'?target.id:target.revision,error:null};
      }
      if(financeJourney&&name==='job_request_save_canonical'){
        const target=args.p_id?tables.jobs.find(j=>j.id===args.p_id):{...request,id:crypto.randomUUID(),service_orders:[]};
        if(!target)return {data:null,error:{message:'Заявка не найдена'}};
        let seed=target.service_orders.find(o=>o.seed_request_id===target.id);
        if(!seed){seed={...task,id:crypto.randomUUID(),job_id:target.id,seed_request_id:target.id,status:'draft',service_order_items:[]};target.service_orders=[seed];}
        const saved={job_id:target.id,works:null,parts:null};
        for(const [kind,key] of [['work','works'],['material','parts']]){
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
      if(sourceRoadJourney&&name==='gps_road_cut_draft_save'){
        const [existing]=tables.gps_road_cut_drafts;
        if(args.p_expected!==(existing?.revision||0))return {data:null,error:{message:'Участки уже изменены'}};
        const draft={track_id:args.p_track,cuts:args.p_cuts,revision:args.p_expected+1,
          source_revision:args.p_source_revision,source_points:args.p_source_points};
        tables.gps_road_cut_drafts=[draft];
        localStorage.setItem('qa:source-road-cuts',JSON.stringify([draft]));
        return {data:draft.revision,error:null};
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
      const reads = {
        client_active_tasks:(tables.service_orders||[]).filter(o=>['draft','assigned','in_progress','paused','review'].includes(o.status)&&(tables.jobs.find(j=>j.id===o.job_id)?.client_id===args.p_id)).map(o=>({id:o.id,number:o.number,title:o.title,status:o.status,trip_from:(o.trip_service_orders||[])[0]?.trips?.date_from||null})),
        soft_delete_client:'2026-10-01T09:00:00Z',
        soft_delete_equipment:'2026-10-01T09:00:00Z',
        restore_deleted:null,
        gps_existing_trip_options:sourceStopJourney?[{id:trip,date_from:'2026-10-04',date_to:'2026-10-06',
          status:replaceJourney?'finished':ride.status,link_mode:supplementalJourney?'supplement':replaceJourney?'replace':'import',vehicle_missing:replaceJourney}]:[],
        unassigned_track_points:(tables.vehicle_telemetry_archive||[]).map(p=>({...p,part:1})),
        unassigned_track_quote:{track_id:unassignedID,revision:0,km:120,points:sourceStopPoints?.length||3,gaps:1,rejected:0,rate:12.5,cost:1500},
        legacy_personal_schedule_read:legacyCrewMissing&&role==='engineer'&&(args.p_trips||[]).includes(trip)?[{id:trip,status:'done',date_from:ride.date_from,date_to:ride.date_to,day_plan:ride.day_plan,engineer_ids:[],lead_engineer:null,schedule_only:true,route_stops:ride.route_stops.map(s=>({type:s.type,lat:s.lat,lng:s.lng})),econ_snapshot:{driveH:ride.econ_snapshot.driveH,legs:[]}}]:[],
        account_org_read: {job_title:role==='engineer'?'Выездной инженер':'Руководитель сервиса',manager:role==='engineer'?{...people[0],job_title:'Руководитель сервиса'}:null,reports:role==='engineer'?[]:people.slice(1).map(p=>({...p,job_title:'Сервисный инженер'}))},
        entity_people: people,
        entity_finance_config: settings,
        service_order_trip_cost_summary: [],
        trip_cost_allocation_read: null,
        trip_track_rebuild_context: presenceRecoveryJourney?{trip:ride,source_from:ride.started_at,source_to:ride.finished_at,source_digest:'synthetic-source',stops:[{job_id:job,name:client.name,lat:client.lat,lng:client.lng}]}:null,
        trip_workbench_read: {
          trip:(args.p_trip&&tables.trips.find(t=>t.id===args.p_trip))||ride,
          job_ids: [job],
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
    functions: { invoke: async (name) => reject("function:" + name) },
  };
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
  localStorage.clear();
  for(const [key,value] of Object.entries(savedPlanner))if(value!==null)localStorage.setItem(key,value);
  if(!canonicalPlanner||!localStorage.getItem('dlight:planner-view:https://anqfbljgfimoaziztdxe.supabase.co:'+session.user.id))localStorage.setItem('dlight:planner-view:https://anqfbljgfimoaziztdxe.supabase.co:'+session.user.id,JSON.stringify({from:'2026-10-05',to:'2026-10-06',people:[engineer,other]}));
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
};
