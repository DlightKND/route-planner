import {Window} from 'happy-dom';

// Stage actions live in the header (the primary one) and in ⋯; the saved-result block is gone (mockup v65).
function stageAction(label){
 const header=[...doc.querySelectorAll('#orderEditor [data-order-next]')].find(b=>b.textContent===label);if(header)return {el:header,disabled:header.disabled,close(){}};
 doc.querySelector('#orderMore').click();const item=[...doc.querySelectorAll('.entity-menu-item')].find(b=>b.textContent===label);
 return {el:item,disabled:item?.disabled,close(){doc.querySelector('.entity-actions-menu')?.close();}};
}

it('requires preparation of an open request before task execution and keeps the source link available',async()=>{
 order.status='assigned';order.jobs.status='open';order.date_from='2026-10-04';order.date_to='2026-10-05';
 await ui.open('order1');const button=doc.querySelector('[data-order-next="in_progress"]');
 expect(button.disabled).toBe(true);expect(button.title).toContain('Сначала подготовь заявку');
 await doc.getElementById('orderRequest').onclick();expect(ctx.openJob).toHaveBeenCalledWith(job);expect(rpcCalls).toHaveLength(0);
 for(const status of ['planned','in_progress']){order.jobs.status=status;await ui.open('order1');expect(doc.querySelector('[data-order-next="in_progress"]').disabled).toBe(false);}
});
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {createServiceOrders,nextOrderStates,remainingQty,visibleTripCount,materialTotals,workTotals} from '../src/service-orders.js';
let win,doc,ui,ctx,rpcCalls,order,stock,works,taskProfiles,selectCalls,settingsCalls,tripChoices;
const person='00000000-0000-4000-8000-000000000003',job='00000000-0000-4000-8000-000000000010';
beforeEach(()=>{win=new Window();doc=win.document;stock=[];works=[];taskProfiles=[];tripChoices=[];selectCalls=[];settingsCalls=0;vi.stubGlobal('window',win);vi.stubGlobal('document',doc);doc.body.innerHTML='<input id="orderSearch"><select id="orderEngineer"></select><input id="orderClosed"><input id="orderHistorical" type="checkbox"><div id="orderHistoricalNote"></div><select id="orderViewMode"><option value="kanban">Канбан</option><option value="list">Список</option></select><button id="orderScopeClear"></button><button id="orderAdd"></button><div id="orderStatusChips"></div><div id="orderList"></div><div id="orderScope"></div><div id="orderScopeText"></div><div id="orderEditor"></div>';
 order={id:'order1',number:1,title:'Ремонт',status:'in_progress',work_mode:'onsite',job_id:job,seed_request_id:job,jobs:{clients:{name:'Клиент'}},engineer_ids:[person],lead_engineer:person,revision:2,service_order_items:[{id:'item1',job_id:job,title:'Насосы',unit:'шт',planned_qty:2,done_qty:0,transferred_qty:0}],trip_service_orders:[]};rpcCalls=[];
 const db={from:table=>{const data=table==='trips'?structuredClone(tripChoices):table==='jobs'?[{id:job,clients:{name:'Клиент'},at_depot:false}]:table==='service_orders'?[structuredClone(order)]:table==='stock_catalog'?structuredClone(stock):table==='work_catalog'?structuredClone(works):table==='settings'?[{tariff_profiles:structuredClone(taskProfiles)}]:[];const b={select:query=>{if(table==='service_orders')selectCalls.push(query);return b;},is:()=>b,order:()=>b,eq:()=>b,not:()=>b,limit:()=>b,single:()=>{if(table==='settings'){settingsCalls++;if(!ctx.canWrite())return Promise.resolve({data:null,error:{message:'Cannot coerce the result to a single JSON object'}});}return Promise.resolve({data:data[0],error:null});},then:(resolve,reject)=>Promise.resolve({data,error:null}).then(resolve,reject)};return b;},rpc:async(fn,args)=>{if(fn==='entity_activity_results'||fn==='service_order_request_remainders')return {data:[],error:null};if(['entity_payment_terms_read','entity_finance_read'].includes(fn))return {data:null,error:{code:'PGRST202'}};if(fn==='service_order_trip_results')return {data:{has_links:false,has_receipts:false,trips:[]},error:null};rpcCalls.push({fn,args});return {data:fn==='service_order_save_one'?'order1':3,error:null};}};
 ctx={db:()=>db,canWrite:()=>true,role:()=>ctx.canWrite()?'admin':'engineer',userId:()=>person,profiles:()=>[{id:person,full_name:'Анна',role:'engineer',active:true}],ensureRefs:async()=>{},isPhone:()=>false,wireDrag:vi.fn(),notify:vi.fn(),showBoard:vi.fn(),showOrder:vi.fn(),openJob:vi.fn(),openTrip:vi.fn(),tripStatus:s=>s,confirmLeave:()=>false,reason:async()=>null};ui=createServiceOrders(ctx);ui.init();});
afterEach(async()=>{await win.happyDOM.close();vi.unstubAllGlobals();});
it('explains stage prerequisites before calling the server and prevents closing over an active shared trip',async()=>{
 order.status='draft';order.engineer_ids=[];order.lead_engineer=null;await ui.open('order1');
 expect(doc.querySelector('[data-order-next="assigned"]').disabled).toBe(true);
 expect(doc.querySelector('[data-order-next="assigned"]').title).toContain('команда');
 order.status='review';order.service_order_items[0].done_qty=2;
 order.trip_service_orders=[{trips:{id:'shared-trip',status:'in_progress',deleted_at:null}}];
 await ui.open('order1');expect(doc.querySelector('[data-order-next="completed"]').disabled).toBe(true);
 expect(doc.querySelector('[data-order-next="completed"]').title).toContain('связанные выезды');
 order.trip_service_orders[0].trips.status='done';await ui.open('order1');
 expect(doc.querySelector('[data-order-next="completed"]').disabled).toBe(false);
});
it('does not count transferred or voided work and material lines as completed work',async()=>{
 order.service_order_items=[
  {id:'full',kind:'work',title:'Full',planned_qty:2,done_qty:2,transferred_qty:0},
  {id:'carry',kind:'work',title:'Carry',planned_qty:2,done_qty:0,transferred_qty:2},
  {id:'partial',kind:'work',title:'Partial',planned_qty:2,done_qty:1,transferred_qty:1},
  {id:'material',kind:'material',planned_qty:4,done_qty:4},
  {id:'void',kind:'work',planned_qty:1,done_qty:0,request_finance_void_event_id:'void'}
 ];await ui.board();
 const text=doc.querySelector('.kcard').textContent;
 expect(text).toContain('1 из 3 работ выполнено');expect(text).toContain('частично 1');
 expect(text).toContain('остаток перенесён по 2 работам');expect(text).toContain('материалов использовано 1 из 1');
});
it('opens the source request even from the global task board and clears a stale request scope',async()=>{
 await ui.open('order1',job);await ui.open('order1');
 expect(doc.getElementById('orderBack').getAttribute('aria-label')).toBe('Диспетчер → задания');
 await doc.getElementById('orderRequest').onclick();expect(ctx.openJob).toHaveBeenCalledWith(job);
});
it('keeps the request filter when opening a task from its filtered board',async()=>{
 await ui.open('order1',job);await ui.board();
 await doc.querySelector('[data-order-open]').onclick({stopPropagation(){}});
 expect(doc.getElementById('orderBack').getAttribute('aria-label')).toBe('Заявка → задания');
});
it('filters the request task table and keeps work details attached to the matching row',async()=>{
 doc.body.insertAdjacentHTML('beforeend','<section id="jobOrders"></section><div id="jobLinkedTrips"></div><div id="jobTaskCosts"></div>');
 order.service_order_items[0].planned_labor_hours=3;
 await ui.requestPanel(job);
 const root=doc.getElementById('jobOrders'),row=root.querySelector('[data-related-row]'),detail=row.nextElementSibling;
 expect(root.querySelector('table').getAttribute('aria-label')).toBe('Задания');
 expect(root.querySelector('[data-order-new]').textContent).toBe('Создать задание');
 expect(detail.hidden).toBe(true);
 row.querySelector('[data-related-toggle]').click();
 expect(detail.hidden).toBe(false);
 expect(detail.textContent).toContain('Насосы');
 const search=root.querySelector('[data-related-search]');
 search.value='Другая команда';search.oninput();
 expect(row.hidden).toBe(true);expect(detail.hidden).toBe(true);
 search.value='Анна';search.oninput();
 expect(row.hidden).toBe(false);expect(detail.hidden).toBe(false);
 expect(root.querySelector('tfoot').textContent).toContain('Итого по фильтру · 1');
 await ui.requestPanel(job);
 expect(root.querySelector('[data-related-search]').value).toBe('Анна');
 expect(root.querySelector('[data-related-row]').nextElementSibling.hidden).toBe(false);
});
it('reopens the same task result from its trip and returns to that trip tab',async()=>{
 await ui.open('order1');
 const trip={name:'trip',id:'trip1',pane:'plan',resultRequest:job};
 ctx.cardOrigin=vi.fn(()=>trip);ctx.returnToCard=vi.fn();ctx.showOrder.mockClear();
 await ui.openResult('order1',job,trip.id);
 expect(ctx.showOrder).toHaveBeenCalledOnce();
 const back=doc.getElementById('orderBack');
 expect(back.getAttribute('aria-label')).toBe('Назад к выезду');
 await back.onclick();
 expect(ctx.returnToCard).toHaveBeenCalledWith(trip);
});
it('keeps an unfinished trip result actionable when another task already has accepted work',async()=>{
 doc.body.insertAdjacentHTML('beforeend','<section id="jobOrders"></section><div id="jobLinkedTrips"></div><div id="jobTaskCosts"></div>');
 const trip={id:'shared-trip',status:'finished',vehicle_label:'Сервисный автомобиль'};
 order.trip_service_orders=[{trip_id:trip.id,trips:trip}];
 const pending={...order,id:'order2',number:2,title:'Ещё не принятые работы'};
 const db=ctx.db(),baseFrom=db.from,baseRpc=db.rpc;
 db.from=table=>{
  if(table!=='service_orders')return baseFrom(table);
  const query={select:()=>query,order:()=>query,then:resolve=>Promise.resolve({data:[order,pending]}).then(resolve)};
  return query;
 };
 const accepted=new Set([order.id]);
 db.rpc=(fn,args)=>fn==='service_order_trip_results'?Promise.resolve({data:{trips:[{
  id:trip.id,presence:{confirmed:true,base:2},versions:accepted.has(args.p_order)?[{result:{items:[]}}]:[]
 }]}}):baseRpc(fn,args);
 const {pendingGPS}=await ui.requestPanel(job);
 expect(await pendingGPS).toBe(false);
 const root=doc.getElementById('jobLinkedTrips');
 expect(root.querySelector('[data-related-review] span').textContent).toBe('0');
 expect(root.querySelector('[data-related-row]').textContent).toContain('Посещения подтверждены');
 const action=root.querySelector('[data-related-trip-result]');
 expect(action.textContent).toBe('Отчитаться о работах');
 expect(action.dataset.relatedReportOrder).toBe(pending.id);
 accepted.add(pending.id);
 await (await ui.requestPanel(job)).pendingGPS;
 const view=root.querySelector('[data-related-trip-result]');
 expect(view.textContent).toBe('Посмотреть результат');
 await view.onclick();
 expect(ctx.openTrip).toHaveBeenCalledWith(trip.id,{pane:'economy'});
});
it('does not open a task or load its data when the trip leave guard is declined',async()=>{
 await ui.open('order1');ctx.beforeOpen=vi.fn(()=>false);ctx.ensureRefs=vi.fn();
 await ui.open(null,job);expect(ctx.beforeOpen).toHaveBeenCalledOnce();
 expect(ctx.ensureRefs).not.toHaveBeenCalled();expect(doc.querySelector('.workflow-subject').textContent).toBe('Ремонт');
});
it('disables stage actions while the task result is unsaved',async()=>{
 ctx.confirmLeave=vi.fn(()=>false);
 await ui.open('order1');await new Promise(r=>setTimeout(r,0));
 doc.querySelector('[data-result-qty]').value='1';doc.querySelector('[data-result-qty]').dispatchEvent(new win.Event('input',{bubbles:true}));
 const review=stageAction('Передать на проверку');expect(review.el).toBeTruthy();expect(review.disabled).toBe(true);review.close();
 expect(ui.isDirty()).toBe(true);
});
it('keeps unavailable plan controls disabled after a failed save',async()=>{
 await ui.open(null);expect(doc.getElementById('orderItemAdd').disabled).toBe(true);
 await doc.getElementById('orderSave').onclick();
 expect(doc.getElementById('orderError').textContent).toContain('Выбери одну заявку');
 expect(doc.getElementById('orderItemAdd').disabled).toBe(true);expect(doc.getElementById('orderMaterialAdd').disabled).toBe(true);
});
it('does not offer a carry when there is no available remaining work',async()=>{
 order.service_order_items[0].done_qty=2;await ui.open('order1');
 expect(doc.getElementById('orderCarry').disabled).toBe(true);
});
it('keeps kanban columns and shows the originating request name',async()=>{await ui.board();expect(doc.querySelectorAll('.kcol')).toHaveLength(5);expect(doc.querySelector('.kcard').dataset.kid).toBe('order1');expect(doc.querySelector('.kcard').textContent).toContain('Заявка: Клиент');expect(ctx.wireDrag).toHaveBeenCalledOnce();});
it('counts only visible, non-deleted linked trips on engineer task cards',()=>{expect(visibleTripCount({trip_service_orders:[{trip_id:'hidden',trips:null},{trip_id:'deleted',trips:{id:'deleted',deleted_at:'2026-09-01'}},{trip_id:'visible',trips:{id:'visible',deleted_at:null}}]})).toBe(1);});
it('loads optional provenance columns without coupling the screen to a specific schema version',async()=>{order.service_order_items[0].legacy_job_work_id='legacy-work';await ui.board();expect(selectCalls[0]).toContain('service_order_items(*)');expect(doc.querySelector('.kcard').textContent).toContain('1 исторических строк, факт не переносился');});
it('shows migrated source scope as read-only with a request correction path',async()=>{order.service_order_items[0].legacy_job_work_id='legacy-work';await ui.open('order1');expect(doc.querySelector('.order-item-row').disabled).toBe(true);expect(doc.querySelector('.order-item-fields').hidden).toBe(true);expect(doc.querySelector('.order-item-row').textContent).toContain('корректировку заявки');});
it('preserves imported finance fields when saving assignment details',async()=>{order.status='draft';order.engineer_ids=[person];order.lead_engineer=person;order.service_order_items=[{id:'item1',job_id:job,kind:'work',title:'Осмотр',unit:'ч',planned_qty:2,done_qty:0,transferred_qty:0,legacy_job_work_id:'legacy-work',billable:false,billable_reason:'Гарантия',tariff_profile:'retired-profile'}];await ui.open('order1');doc.getElementById('orderFrom').value='2026-09-25';doc.getElementById('orderTo').value='2026-09-25';await doc.getElementById('orderSave').onclick();expect(rpcCalls[0].args.p_items).toEqual([{id:'item1',job_id:job,kind:'work',stock_catalog_id:null,work_catalog_id:null,billable:false,billable_reason:'Гарантия',tariff_profile:'retired-profile',title:'Осмотр',unit:'ч',planned_qty:2}]);});
it('locks request-owned finance rows in the task editor and points to the request',async()=>{order.service_order_items[0].legacy_snapshot={request_finance_generation:1};await ui.open('order1');expect(doc.querySelector('.order-item-row').disabled).toBe(true);expect(doc.querySelector('.order-item-row').textContent).toContain('Финансовая строка редактируется в заявке');});
it('uses the direct request foreign key when embedding jobs on the task board and editor',async()=>{await ui.board();expect(selectCalls[0]).toContain('jobs!service_orders_job_id_fkey');selectCalls=[];await ui.open('order1');expect(selectCalls.some(q=>q.includes('jobs!service_orders_job_id_fkey'))).toBe(true);});
it('keeps mobile kanban by default and uses list only when selected',async()=>{ctx.isPhone=()=>true;await ui.board();expect(doc.querySelectorAll('.kcol')).toHaveLength(5);expect(doc.querySelector('[data-order-status]')).not.toBeNull();const view=doc.getElementById('orderViewMode');view.value='list';await view.onchange({target:view});expect(doc.querySelectorAll('.kcol')).toHaveLength(0);expect(doc.getElementById('orderList').className).toBe('klist');});
it('creates a task against exactly one originating request',async()=>{await ui.open(null,job);doc.getElementById('orderTitle').value='Проверка';await doc.getElementById('orderSave').onclick();expect(rpcCalls[0]).toEqual({fn:'service_order_save_one',args:{p_id:null,p_expected:null,p_data:{title:'Проверка',work_mode:'onsite',date_from:'',date_to:'',engineer_ids:[],lead_engineer:null,instructions:''},p_job:job,p_items:[]}});});
it('adds a selected stock item with a frozen catalog ID and quantity',async()=>{stock=[{id:'stock1',name:'Прокладка',sku:'S-1',unit:'шт',price:50,cost:30,active:true,current_since:'2026-09-23T00:00:00Z'}];await ui.open(null,job);doc.getElementById('orderTitle').value='Замена';await doc.getElementById('orderMaterialAdd').onclick();const select=doc.querySelector('[data-i-stock]');select.value='stock1';select.dispatchEvent(new win.Event('change',{bubbles:true}));const qty=doc.querySelector('[data-i-qty]');qty.value='2';qty.dispatchEvent(new win.Event('input',{bubbles:true}));expect(doc.getElementById('orderMaterialTotals').textContent).toContain('100');expect(doc.getElementById('orderMaterialTotals').textContent).toContain('60');await doc.getElementById('orderSave').onclick();expect(rpcCalls[0].args.p_items).toEqual([{id:null,job_id:job,kind:'material',stock_catalog_id:'stock1',work_catalog_id:null,billable:true,billable_reason:'',tariff_profile:null,title:'Прокладка',unit:'шт',planned_qty:2}]);});
it('saves reported quantities with optimistic revision and never writes to trips/jobs',async()=>{await ui.open('order1');const el=doc.querySelector('[data-result-qty]');el.value='1';el.dispatchEvent(new win.Event('input',{bubbles:true}));expect(ui.isDirty()).toBe(true);await doc.getElementById('orderResultSave').onclick();expect(rpcCalls).toHaveLength(1);expect(rpcCalls[0]).toEqual({fn:'service_order_record_result',args:{p_id:'order1',p_expected:2,p_items:[{id:'item1',done_qty:1,result_note:''}],p_note:'',p_actual_date:expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),p_operation_id:expect.any(String),p_basis:null}});});
it('blocks leaving a dirty task when discard is declined',async()=>{await ui.open('order1');doc.querySelector('[data-result-qty]').dispatchEvent(new win.Event('input',{bubbles:true}));expect(await ui.leave()).toBe(false);expect(ui.isDirty()).toBe(true);});
it('preserves entered result on a revision failure',async()=>{const original=ctx.db().rpc;ctx.db().rpc=async(fn,...args)=>fn==='service_order_record_result'?{error:{message:'Задание изменено другим пользователем'}}:original(fn,...args);await ui.open('order1');const el=doc.querySelector('[data-result-qty]');el.value='1';el.dispatchEvent(new win.Event('input',{bubbles:true}));await doc.getElementById('orderResultSave').onclick();expect(el.value).toBe('1');expect(ui.isDirty()).toBe(true);expect(doc.getElementById('orderResultError').textContent).toContain('изменено');});
it('engineers cannot confirm and transferred scope is excluded from the remainder',()=>{expect(nextOrderStates('review',false)).toEqual([]);expect(nextOrderStates('in_progress',false)).toEqual(['paused','review']);expect(nextOrderStates('in_progress',true)).toEqual(['paused','review','completed']);expect(remainingQty({planned_qty:5,done_qty:2,transferred_qty:1})).toBe(2);});
it('calculates material plan and fact only from the saved price snapshots',()=>{expect(materialTotals([{kind:'material',planned_qty:4,done_qty:2,unit_price_snapshot:100,unit_cost_snapshot:60},{kind:'work',planned_qty:9,done_qty:9,unit_price_snapshot:999,unit_cost_snapshot:999}])).toEqual({planRevenue:400,planCost:240,factRevenue:200,factCost:120});});
it('counts transferred material only on the carrying task, not on both tasks',()=>{expect(materialTotals([{kind:'material',planned_qty:5,done_qty:1,transferred_qty:4,unit_price_snapshot:100,unit_cost_snapshot:60},{kind:'material',planned_qty:4,done_qty:0,transferred_qty:0,unit_price_snapshot:100,unit_cost_snapshot:60}])).toEqual({planRevenue:500,planCost:300,factRevenue:100,factCost:60});});
it('keeps warranty material cost while excluding it from sales',()=>{expect(materialTotals([{kind:'material',planned_qty:2,done_qty:1,billable:false,unit_price_snapshot:100,unit_cost_snapshot:60}])).toEqual({planRevenue:0,planCost:120,factRevenue:0,factCost:60});});
it('calculates work plan and fact from frozen financial snapshots without double-counting a carry',()=>{expect(workTotals([{kind:'work',planned_qty:5,done_qty:1,transferred_qty:4,financial_revenue_snapshot:900,financial_cost_snapshot:3750},{kind:'work',planned_qty:4,done_qty:0,transferred_qty:0,financial_revenue_snapshot:720,financial_cost_snapshot:3000}])).toEqual({planRevenue:900,planCost:3750,factRevenue:180,factCost:750,unpriced:0});});
it('excludes audited voided finance from task economics and remaining quantities',()=>{const voided={kind:'material',planned_qty:4,done_qty:0,transferred_qty:0,unit_price_snapshot:100,unit_cost_snapshot:60,request_finance_void_event_id:'event-1',legacy_snapshot:{request_finance_generation:1}};expect(materialTotals([voided])).toEqual({planRevenue:0,planCost:0,factRevenue:0,factCost:0});expect(remainingQty(voided)).toBe(0);expect(workTotals([{kind:'work',planned_qty:2,financial_revenue_snapshot:500,financial_cost_snapshot:200,request_finance_void_event_id:'event-2'}]).planRevenue).toBe(0);});
it('limits cancelled task plan to completed work',()=>{expect(workTotals([{kind:'work',planned_qty:5,done_qty:1,transferred_qty:0,financial_revenue_snapshot:900,financial_cost_snapshot:3750}],'cancelled')).toEqual({planRevenue:180,planCost:750,factRevenue:180,factCost:750,unpriced:0});expect(materialTotals([{kind:'material',planned_qty:5,done_qty:1,unit_price_snapshot:100,unit_cost_snapshot:60}],'cancelled')).toEqual({planRevenue:100,planCost:60,factRevenue:100,factCost:60});});
it('reports missing work snapshots without treating the work as free',()=>{expect(workTotals([{kind:'work',planned_qty:3,done_qty:1,financial_revenue_snapshot:null,financial_cost_snapshot:240}])).toEqual({planRevenue:0,planCost:0,factRevenue:0,factCost:0,unpriced:1});expect(workTotals([{kind:'work',planned_qty:1,done_qty:1,financial_revenue_snapshot:0,financial_cost_snapshot:0}])).toEqual({planRevenue:0,planCost:0,factRevenue:0,factCost:0,unpriced:0});});
it('labels unpriced work rows and shows the missing snapshot count in the task editor',async()=>{order.service_order_items=[{...order.service_order_items[0],kind:'work',financial_revenue_snapshot:null,financial_cost_snapshot:null}];await ui.open('order1');expect(doc.querySelector('[data-order-item="0"]').textContent).toContain('Нет финансового снимка');expect(doc.getElementById('orderMaterialTotals').textContent).toContain('Без финансового снимка: 1 работа');});
it('shows saved work revenue and cost snapshots beside priced task rows',async()=>{order.service_order_items=[{...order.service_order_items[0],kind:'work',financial_revenue_snapshot:3000,financial_cost_snapshot:1500}];await ui.open('order1');expect(doc.querySelector('[data-order-item="0"]').textContent.replace(/\s/g,' ')).toContain('План 3 000 ₴');expect(doc.querySelector('[data-order-item="0"]').textContent.replace(/\s/g,' ')).toContain('себестоимость 1 500 ₴');});
it('does not request manager-only tariff settings while an engineer opens a task',async()=>{ctx.canWrite=()=>false;await ui.open('order1');expect(settingsCalls).toBe(0);expect(ctx.notify.mock.calls.some(([message])=>String(message).includes('Справочник работ временно недоступен'))).toBe(false);expect(doc.querySelector('[data-result-qty]')?.disabled).toBe(false);});
it('defaults new work rows to hourly units required by the tariff model',async()=>{await ui.open(null,job);doc.getElementById('orderItemAdd').click();expect(doc.querySelector('[data-i-unit]').value).toBe('ч');});
it('saves catalog work, warranty reason and selected tariff profile into the canonical task row',async()=>{works=[{id:'work1',name:'Проверка насоса',norm_hours:2,warranty_eligible:true}];taskProfiles=[{id:'standard',name:'Обычный',work_paid:{rate:1000},work_warr:{rate:250}}];await ui.open(null,job);doc.getElementById('orderTitle').value='Проверка';doc.getElementById('orderItemAdd').click();const row=doc.querySelector('[data-order-item="0"]');const catalog=row.querySelector('[data-i-work]');catalog.value='work1';catalog.dispatchEvent(new win.Event('change',{bubbles:true}));let billable=doc.querySelector('[data-i-billable]');billable.checked=false;billable.dispatchEvent(new win.Event('change',{bubbles:true}));const profile=doc.querySelector('[data-i-profile]');profile.value='standard';profile.dispatchEvent(new win.Event('change',{bubbles:true}));await doc.getElementById('orderSave').onclick();expect(rpcCalls[0].args.p_items).toEqual([{id:null,job_id:job,kind:'work',stock_catalog_id:null,work_catalog_id:'work1',billable:false,billable_reason:'Гарантийный ремонт',tariff_profile:'standard',title:'Проверка насоса',unit:'ч',planned_qty:2}]);});
it('shows task plan/fact for curators and opens non-economy plan/fact for engineers without legacy blocks',async()=>{
 await ui.open('order1');expect(doc.getElementById('orderTab-plan-fact')).toBeTruthy();
 expect(doc.getElementById('orderLegacyFinance')).toBeNull();expect(doc.getElementById('orderPlanFact')).toBeNull();expect(doc.getElementById('orderTripCostAllocation')).toBeNull();
 ctx.canWrite=()=>false;await ui.open('order1');expect(doc.getElementById('orderTab-plan-fact')).toBeTruthy();expect(doc.getElementById('orderPane-plan-fact')).toBeTruthy();
 doc.getElementById('orderTab-plan-fact').click();
 await new Promise(resolve=>setTimeout(resolve,10));
 const pane=doc.getElementById('orderPane-plan-fact');
 expect(pane.querySelector('.scoped-finance-layout.is-without-economy')).toBeTruthy();
 expect(pane.querySelector('.scoped-finance-money')).toBeNull();
 expect(pane.querySelector('.scoped-finance-details')).toBeNull();
 expect(pane.textContent).toContain('Трудозатраты по работам');
});
it('rolls confirmed task trip costs up to the originating request',async()=>{doc.body.insertAdjacentHTML('beforeend','<section id="jobOrders"></section><div id="jobLinkedTrips"></div><div id="jobTaskCosts"></div>');ctx.tripCostSummary=vi.fn(async()=>[{trip_id:'trip1',distance_km:12,distance_cost:120,labor_hours:2,labor_cost:80}]);await ui.requestPanel(job);await new Promise(resolve=>setTimeout(resolve,0));expect(doc.getElementById('jobTaskCosts').textContent).toContain('Выездные затраты заданий');expect(doc.getElementById('jobTaskCosts').textContent).toContain('200');expect(ctx.tripCostSummary).toHaveBeenCalledWith('order1');});
it('explains a closed historical request with an unconfirmed task on the board and in the task',async()=>{order.status='draft';order.created_by=null;order.jobs.status='done';ctx.isPhone=()=>true;await ui.board();expect(selectCalls[0]).toContain('created_by');expect(selectCalls[0]).toContain('status,clients(name)');expect(doc.querySelector('.order-history-note')).toBeNull();expect(doc.getElementById('orderHistoricalNote').textContent).toContain('1');doc.getElementById('orderHistorical').checked=true;await doc.getElementById('orderHistorical').onchange({target:doc.getElementById('orderHistorical')});expect(doc.querySelector('.order-history-note').textContent).toContain('подтверждённый результат работ не переносился');await ui.open('order1');expect(doc.querySelector('#orderEditor [role="note"]').textContent).toContain('Заявка закрыта в старой системе');});
it('does not mark a newly created draft as historical even when its request is closed',async()=>{order.status='draft';order.created_by=person;order.jobs.status='done';await ui.board();expect(doc.querySelector('.order-history-note')).toBeNull();await ui.open('order1');expect(doc.querySelector('#orderEditor [role="note"]')).toBeNull();});
it('allows a manager to record historical task fact with an explicit basis while keeping the draft',async()=>{order.status='draft';order.created_by=null;order.jobs.status='done';await ui.open('order1');expect(doc.querySelector('[data-result-qty]').disabled).toBe(false);expect(doc.getElementById('orderResultBasis')).not.toBeNull();doc.querySelector('[data-result-qty]').value='1';await doc.getElementById('orderResultSave').onclick();expect(rpcCalls).toHaveLength(0);expect(doc.getElementById('orderResultError').textContent).toContain('основание');doc.getElementById('orderResultBasis').value='Акт №42';await doc.getElementById('orderResultSave').onclick();expect(rpcCalls[0]).toEqual({fn:'service_order_record_result',args:{p_id:'order1',p_expected:2,p_items:[{id:'item1',done_qty:1,result_note:''}],p_note:'',p_basis:'Акт №42',p_actual_date:expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),p_operation_id:expect.any(String)}});expect(order.status).toBe('draft');});
it('does not offer historical fact entry to an engineer or a new closed-request draft',async()=>{order.status='draft';order.created_by=null;order.jobs.status='done';ctx.canWrite=()=>false;await ui.open('order1');expect(doc.getElementById('orderResultBasis')).toBeNull();expect(doc.querySelector('[data-result-qty]').disabled).toBe(true);order.created_by=person;ctx.canWrite=()=>true;await ui.open('order1');expect(doc.getElementById('orderResultBasis')).toBeNull();});

it('offers only editable planned trips that do not already include this task, without writing the plan',async()=>{
 tripChoices=[{id:'editable',status:'planned',date_from:'2026-10-08',vehicle_label:'Auto',engineer_ids:[person],trip_service_orders:[{service_orders:{number:7,title:'Обслуживание',jobs:{clients:{name:'Второй клиент'}}}}]},{id:'other',status:'assigned'},{id:'active',status:'in_progress'},{id:'linked',status:'planned'}];
 order.trip_service_orders=[{trip_id:'linked',trips:{id:'linked',status:'planned'}}];ctx.canManageTrip=t=>t.id!=='other';await ui.open('order1');await doc.getElementById('orderTripExisting').onclick();
 expect([...doc.querySelectorAll('[data-existing-trip]')].map(x=>x.dataset.existingTrip)).toEqual(['editable']);expect(doc.getElementById('orderTripPicker').textContent).toContain('Второй клиент');
 await doc.querySelector('[data-existing-trip]').onclick();expect(ctx.openTrip).toHaveBeenCalledWith('editable',{includeOrderId:'order1'});expect(rpcCalls).toHaveLength(0);
});
it('keeps result edits before adding a task to an existing trip',async()=>{
 await ui.open('order1');doc.querySelector('[data-result-qty]').dispatchEvent(new win.Event('input',{bubbles:true}));expect(doc.getElementById('orderTripExisting').disabled).toBe(true);await doc.getElementById('orderTripExisting').onclick();expect(doc.getElementById('orderTripPicker').hidden).toBe(true);expect(ctx.openTrip).not.toHaveBeenCalled();expect(ui.isDirty()).toBe(true);
});
it('opens the engineer briefing and saved quantities before administrative fields',async()=>{
 ctx.canWrite=()=>false;order.instructions='Проверить насос';await ui.open('order1');expect(doc.getElementById('orderOrganization').hidden).toBe(true);expect(doc.querySelector('.order-brief').textContent).toContain('Проверить насос');expect(doc.getElementById('orderPane-overview').hidden).toBe(false);expect(doc.getElementById('orderPane-scope').hidden).toBe(true);expect(doc.getElementById('orderTab-overview').getAttribute('aria-selected')).toBe('true');
});
it('waits for the request navigation guard and keeps the current task when it refuses',async()=>{
 ctx.beforeOpen=vi.fn(async()=>true);await ui.open('order1');const previous=doc.getElementById('orderTitle');const result=doc.querySelector('[data-result-qty]');ctx.beforeOpen=vi.fn(async()=>false);await ui.open(null,job);expect(doc.getElementById('orderTitle')).toBe(previous);expect(doc.querySelector('[data-result-qty]')).toBe(result);expect(ui.currentId()).toBe('order1');
});

it('routes changes to the base request scope through the estimate and leaves additions to separate tasks',async()=>{order.status='draft';await ui.open('order1');expect(doc.getElementById('orderItemAdd')).toBeNull();expect(doc.getElementById('orderMaterialAdd')).toBeNull();expect(doc.querySelector('.order-item-fields').hidden).toBe(true);doc.getElementById('orderMore').click();expect([...doc.querySelectorAll('.entity-menu-item')].some(b=>b.textContent==='Дополнительное задание')).toBe(true);doc.querySelector('.entity-actions-menu').close();order.seed_request_id=null;await ui.open('order1');expect(doc.getElementById('orderItemAdd')).not.toBeNull();expect(doc.querySelector('.order-item-fields').hidden).toBe(false);});

it('opens shared scope for assigned and active engineers and keeps result permissions',async()=>{
 ctx.canWrite=()=>false;order.status='assigned';await ui.open('order1');expect(doc.getElementById('orderPane-overview').hidden).toBe(false);expect(doc.querySelector('[data-result-qty]').disabled).toBe(true);
 order.id='active-other';order.status='in_progress';await ui.open(order.id);expect(doc.getElementById('orderPane-overview').hidden).toBe(false);expect(doc.querySelector('[data-result-qty]').disabled).toBe(false);
});
it('switches mounted panels without writes, leave checks or loss of unsaved result values',async()=>{
 ctx.canWrite=()=>false;ctx.confirmLeave=vi.fn(()=>false);await ui.open('order1');const qty=doc.querySelector('[data-result-qty]');qty.value='1.5';qty.dispatchEvent(new win.Event('input',{bubbles:true}));
 doc.getElementById('orderTab-scope').click();doc.getElementById('orderTab-travel').click();doc.getElementById('orderTab-overview').click();doc.getElementById('orderTab-travel').click();
 expect(doc.querySelector('[data-result-qty]')).toBe(qty);expect(qty.value).toBe('1.5');expect(ui.isDirty()).toBe(true);expect(ctx.confirmLeave).not.toHaveBeenCalled();expect(rpcCalls).toHaveLength(0);
});
it('saves mounted result values while another panel is selected and retains that tab after save',async()=>{
 await ui.open('order1');const qty=doc.querySelector('[data-result-qty]');qty.value='1';qty.dispatchEvent(new win.Event('input',{bubbles:true}));doc.getElementById('orderTab-travel').click();ctx.confirmLeave=()=>true;
 await doc.getElementById('orderResultSave').onclick();expect(rpcCalls[0].args.p_items[0].done_qty).toBe(1);expect(doc.getElementById('orderPane-travel').hidden).toBe(false);expect(ui.isDirty()).toBe(false);
});
it('returns to the initial briefing after saving without any tab navigation',async()=>{
 ctx.canWrite=()=>false;await ui.open('order1');
 expect(doc.getElementById('orderPane-overview').hidden).toBe(false);
 const qty=doc.querySelector('[data-result-qty]');qty.value='1';qty.dispatchEvent(new win.Event('input',{bubbles:true}));ctx.confirmLeave=()=>true;
 await doc.getElementById('orderResultSave').onclick();
 expect(doc.getElementById('orderPane-overview').hidden).toBe(false);expect(doc.getElementById('orderTab-overview').getAttribute('aria-selected')).toBe('true');expect(ui.isDirty()).toBe(false);
});
it('routes invalid hidden plan fields back to scope without discarding other values',async()=>{
 order.status='assigned';await ui.open('order1');doc.getElementById('orderTitle').value='';doc.getElementById('orderInstructions').value='Сохранить инструкцию';doc.getElementById('orderTab-plan-fact').click();
 await doc.getElementById('orderSave').onclick();expect(doc.getElementById('orderPane-scope').hidden).toBe(false);expect(doc.activeElement.id).toBe('orderTitle');expect(doc.getElementById('orderInstructions').value).toBe('Сохранить инструкцию');expect(rpcCalls).toHaveLength(0);
});
it('uses one mounted scope for creating a task and gives an unchanged assigned task a neutral save',async()=>{
 order.status='assigned';await ui.open('order1');expect(doc.getElementById('orderSave').classList.contains('amber')).toBe(false);doc.getElementById('orderTitle').dispatchEvent(new win.Event('input',{bubbles:true}));expect(doc.getElementById('orderSave').classList.contains('amber')).toBe(true);
 ctx.confirmLeave=()=>true;await ui.open(null,job);expect(doc.querySelectorAll('[data-entity-tab]')).toHaveLength(1);expect(doc.getElementById('orderSave').classList.contains('amber')).toBe(true);
});

it('opens the request itself, not its old estimate, from the task',async()=>{
 await ui.open('order1');expect(doc.querySelector('[data-job-estimate]')).toBeNull();await doc.querySelector('[data-job-link]').onclick();expect(ctx.openJob).toHaveBeenCalledWith(job);await doc.getElementById('orderRequest').onclick();expect(ctx.openJob).toHaveBeenCalledTimes(2);
});
it('collects edited plan values from a mounted hidden scope',async()=>{
 order.status='assigned';order.seed_request_id=null;await ui.open('order1');doc.getElementById('orderTitle').value='Новая задача';doc.getElementById('orderTitle').dispatchEvent(new win.Event('input',{bubbles:true}));doc.querySelector('[data-i-qty]').value='3';doc.getElementById('orderTab-plan-fact').click();ctx.confirmLeave=()=>true;
 await doc.getElementById('orderSave').onclick();expect(rpcCalls[0].args.p_data.title).toBe('Новая задача');expect(rpcCalls[0].args.p_items[0].planned_qty).toBe(3);expect(doc.getElementById('orderPane-plan-fact').hidden).toBe(false);
});

it('keeps modal result submit prominent and available before and after draft edits',async()=>{
 await ui.open('order1');let save=doc.getElementById('orderResultSave');expect(save.classList.contains('amber')).toBe(true);expect(save.disabled).toBe(false);
 doc.querySelector('[data-result-qty]').dispatchEvent(new win.Event('input',{bubbles:true}));expect(save.classList.contains('amber')).toBe(true);expect(save.disabled).toBe(false);
 ctx.confirmLeave=()=>true;await save.onclick();save=doc.getElementById('orderResultSave');expect(save.classList.contains('amber')).toBe(true);expect(save.disabled).toBe(false);
});

it('shares a pending async discard and preserves the task until the decision resolves',async()=>{
 await ui.open('order1');const qty=doc.querySelector('[data-result-qty]');qty.value='1.5';qty.dispatchEvent(new win.Event('input',{bubbles:true}));
 let resolve;ctx.confirmLeave=vi.fn(()=>new Promise(r=>resolve=r));
 const first=ui.leave(),second=ui.leave();expect(ctx.confirmLeave).toHaveBeenCalledOnce();expect(ui.isDirty()).toBe(true);
 resolve(false);expect(await first).toBe(false);expect(await second).toBe(false);expect(ui.isDirty()).toBe(true);expect(qty.value).toBe('1.5');
 ctx.confirmLeave=vi.fn(async()=>true);expect(await ui.leave()).toBe(true);expect(ui.isDirty()).toBe(false);
});

it('opens a mounted result dialog and keeps its draft when it closes',async()=>{
 ctx.canWrite=()=>false;await ui.open('order1');const qty=doc.querySelector('[data-result-qty]');const dialog=await ui.openResult('order1');
 expect(dialog.open).toBe(true);expect(dialog.classList.contains('entity-result-dialog')).toBe(true);expect(dialog.querySelector('[data-result-qty]')).toBe(qty);
 expect(dialog.textContent).toContain('Выполнено всего');expect(dialog.textContent).toContain('ранее 0');expect(dialog.textContent).not.toContain('Клиент · Насосы');
 qty.value='1';qty.dispatchEvent(new win.Event('input',{bubbles:true}));dialog.close();expect(qty.isConnected).toBe(true);expect(doc.getElementById('orderAuxiliary').contains(qty)).toBe(true);
 expect(JSON.parse(win.sessionStorage.getItem(`dlight:result-draft:${person}:order1`)).values.items[0].done_qty).toBe('1');const reopened=await ui.openResult('order1');expect(reopened.querySelector('[data-result-qty]').value).toBe('1');
});

it('guards native result dismissal and restores focus after accepting closure',async()=>{
 ctx.canWrite=()=>false;ctx.confirm=vi.fn(async()=>false);await ui.open('order1');const trigger=doc.getElementById('orderRecordResult');trigger.focus();const dialog=await ui.openResult('order1');const qty=dialog.querySelector('[data-result-qty]');qty.value='1';qty.dispatchEvent(new win.Event('input',{bubbles:true}));
 dialog.dispatchEvent(new win.Event('cancel',{cancelable:true}));await new Promise(r=>setTimeout(r,0));expect(dialog.open).toBe(true);expect(ctx.confirm).toHaveBeenCalledOnce();
 ctx.confirm=vi.fn(async()=>true);dialog.dispatchEvent(new win.Event('cancel',{cancelable:true}));await new Promise(r=>setTimeout(r,0));expect(dialog.open).toBe(false);expect(doc.activeElement).toBe(trigger);expect(ui.isDirty()).toBe(true);
});

it('retries a failed result with the same operation ID and starts a new operation after a payload change',async()=>{
 await ui.open('order1');const calls=[];ctx.db().rpc=async(fn,args)=>{if(fn==='entity_activity_results')return {data:[],error:null};calls.push({fn,args});return {error:{message:'Связь потеряна'}};};
 const qty=doc.querySelector('[data-result-qty]');qty.value='1';qty.dispatchEvent(new win.Event('input',{bubbles:true}));await doc.getElementById('orderResultSave').onclick();await doc.getElementById('orderResultSave').onclick();
 expect(calls).toHaveLength(2);expect(calls[0].args.p_operation_id).toBe(calls[1].args.p_operation_id);expect(qty.value).toBe('1');expect(doc.getElementById('orderResultError').textContent).toContain('Связь потеряна');
 qty.value='1.5';qty.dispatchEvent(new win.Event('input',{bubbles:true}));await doc.getElementById('orderResultSave').onclick();expect(calls[2].args.p_operation_id).not.toBe(calls[1].args.p_operation_id);expect(calls.every(c=>c.fn==='service_order_record_result')).toBe(true);
});

it('restores a result draft with its original revision and isolates it from another user',async()=>{
 await ui.open('order1');const qty=doc.querySelector('[data-result-qty]');qty.value='1.5';qty.dispatchEvent(new win.Event('input',{bubbles:true}));ctx.confirmLeave=()=>true;order.revision=3;await ui.open('order1');
 expect(doc.querySelector('[data-result-qty]').value).toBe('1.5');expect(doc.getElementById('orderResultError').textContent).toContain('изменилось');await doc.getElementById('orderResultSave').onclick();expect(rpcCalls[0].args.p_expected).toBe(2);
 ctx.userId=()=> 'another-user';await ui.open('order1');expect(doc.querySelector('[data-result-qty]').value).toBe('0');
});

it('validates empty quantities and missing dates instead of silently recording zeros',async()=>{
 await ui.open('order1');const qty=doc.querySelector('[data-result-qty]');qty.value='';await doc.getElementById('orderResultSave').onclick();expect(rpcCalls).toHaveLength(0);expect(doc.getElementById('orderResultError').textContent).toContain('объём');
 qty.value='0';doc.getElementById('orderResultDate').value='';await doc.getElementById('orderResultSave').onclick();expect(rpcCalls).toHaveLength(0);expect(doc.getElementById('orderResultError').textContent).toContain('дату');
});

it('exposes reporting only to permitted executors and returns eligible tasks across requests',async()=>{
 ctx.canWrite=()=>false;await ui.open('order1');expect(await ui.eligibleOrdersForRequest(null)).toHaveLength(1);expect(await ui.eligibleOrdersForRequest('other-request')).toHaveLength(0);
 ctx.userId=()=> 'unassigned';await ui.open('order1');expect(doc.getElementById('orderRecordResult')).toBeNull();expect(await ui.eligibleOrdersForRequest(null)).toHaveLength(0);await ui.openResult('order1');expect(doc.querySelector('dialog.entity-result-dialog')).toBeNull();
});

it('never moves an unsaved result between users when the account changes',async()=>{
 await ui.open('order1');const qty=doc.querySelector('[data-result-qty]');qty.value='1.5';qty.dispatchEvent(new win.Event('input',{bubbles:true}));
 ctx.userId=()=> 'another-user';await ui.open('order1');expect(doc.querySelector('[data-result-qty]').value).toBe('0');expect(win.sessionStorage.getItem('dlight:result-draft:another-user:order1')).toBeNull();
 expect(JSON.parse(win.sessionStorage.getItem(`dlight:result-draft:${person}:order1`)).values.items[0].done_qty).toBe('1.5');
});

it('lets the user explicitly replace an outdated local draft with the current result',async()=>{
 await ui.open('order1');const qty=doc.querySelector('[data-result-qty]');qty.value='1.5';qty.dispatchEvent(new win.Event('input',{bubbles:true}));ctx.confirmLeave=()=>true;order.revision=3;order.service_order_items[0].done_qty=1;await ui.open('order1');
 const reset=doc.getElementById('orderResultError').querySelector('button');ctx.confirm=vi.fn(async()=>false);await reset.onclick();expect(doc.querySelector('[data-result-qty]').value).toBe('1.5');expect(ui.isDirty()).toBe(true);
 ctx.confirm=vi.fn(async()=>true);await reset.onclick();expect(doc.querySelector('[data-result-qty]').value).toBe('1');expect(ui.isDirty()).toBe(false);expect(win.sessionStorage.getItem(`dlight:result-draft:${person}:order1`)).toBeNull();await doc.getElementById('orderResultSave').onclick();expect(rpcCalls[0].args.p_expected).toBe(3);
});

it('does not reopen the previous task when its result finishes after navigation',async()=>{
 await ui.open('order1');let finish;const original=ctx.db().rpc;ctx.db().rpc=async(fn,...args)=>fn==='service_order_record_result'?new Promise(resolve=>finish=()=>resolve({data:{revision:3},error:null})):original(fn,...args);
 const saving=doc.getElementById('orderResultSave').onclick();order.id='order2';order.title='Другое задание';await ui.open('order2');finish();await saving;
 expect(ui.currentId()).toBe('order2');expect(doc.querySelector('.workflow-subject').textContent).toContain('Другое задание');expect(win.sessionStorage.getItem(`dlight:result-draft:${person}:order2`)).toBeNull();
});


it('filters individual task statuses in kanban and list without changing data',async()=>{
 await ui.board();expect(doc.querySelectorAll('#orderStatusChips button')).toHaveLength(7);
 await doc.querySelector('[data-os="in_progress"]').onclick();expect(doc.querySelector('[data-kst="in_progress"]')).toBeNull();expect(doc.querySelectorAll('.kcard')).toHaveLength(0);
 doc.getElementById('orderViewMode').value='list';await doc.getElementById('orderViewMode').onchange({target:{value:'list'}});expect(doc.querySelectorAll('.kcard')).toHaveLength(0);
 await doc.querySelector('[data-os="in_progress"]').onclick();expect(doc.querySelectorAll('.kcard')).toHaveLength(1);
 doc.getElementById('orderClosed').checked=true;await doc.getElementById('orderClosed').onchange({target:{checked:true}});expect(doc.querySelector('[data-os="completed"]').getAttribute('aria-pressed')).toBe('true');
 await doc.querySelector('[data-os="completed"]').onclick();expect(doc.getElementById('orderClosed').checked).toBe(false);expect(order.status).toBe('in_progress');expect(rpcCalls).toEqual([]);
});

it('hands a saved result over for review from the task actions without recording another result',async()=>{
 order.service_order_items[0].done_qty=1;await ui.open('order1');
 expect(doc.getElementById('orderResultSummary')).toBeNull();
 expect(doc.getElementById('orderSaveState').hidden).toBe(false);expect(doc.getElementById('orderSaveState').closest('.entity-head-meta')).not.toBeNull();
 const review=stageAction('Передать на проверку');await review.el.onclick?.()??review.el.click();await new Promise(r=>setTimeout(r,0));review.close();
 expect(rpcCalls.some(x=>x.fn==='service_order_transition'&&x.args.p_status==='review')).toBe(true);
 expect(rpcCalls.some(x=>x.fn==='service_order_record_result')).toBe(false);
});

it('puts unresolved remainder and its supported transfer next to the curator decision',async()=>{
 order.status='review';order.service_order_items[0].done_qty=1;await ui.open('order1');
 expect(stageAction('Завершить').disabled??doc.querySelector('[data-order-next=completed]').disabled).toBe(true);doc.querySelector('.entity-actions-menu')?.close();
 const carry=stageAction('Закрыть с остатком');expect(carry.el).toBeTruthy();expect(carry.disabled).toBe(false);carry.close();
 doc.querySelector('[data-result-qty]').dispatchEvent(new win.Event('input',{bubbles:true}));
 const unsaved=stageAction('Закрыть с остатком');expect(unsaved.disabled).toBe(true);unsaved.close();
 expect(rpcCalls).toHaveLength(0);
});

it('opens a read-only curator decision with real blockers before any transition',async()=>{
 order.status='review';order.service_order_items[0].done_qty=1;
 order.trip_service_orders=[{trips:{id:'active-trip',status:'in_progress',vehicle_label:'Сервисный автомобиль'}}];Object.assign(order.service_order_items[0],{kind:'work',planned_labor_hours:null});
 await ui.open('order1');doc.querySelector('#orderTripResults [data-open-result-review]').click();
 const dialog=doc.querySelector('.entity-review-dialog');expect(dialog.open).toBe(true);
 expect(dialog.textContent).toContain('Выезд не завершён');expect(dialog.textContent).toContain('Остаток 1 шт');
 expect(dialog.querySelector('[data-review-accept]').disabled).toBe(true);expect(rpcCalls).toEqual([]);
 dialog.querySelector('[data-review-trip]').click();expect(ctx.openTrip).toHaveBeenCalledWith('active-trip');expect(rpcCalls).toEqual([]);
});

function planningWrites(){const original=ctx.db().rpc;ctx.db().rpc=async(fn,args)=>{const r=await original(fn,args);if(fn==='service_order_organization_save'){Object.assign(order,{date_from:args.p_date_from,date_to:args.p_date_to,engineer_ids:args.p_engineer_ids,lead_engineer:args.p_lead_engineer,revision:order.revision+1});return {data:order.revision,error:null};}if(fn==='service_order_save_one'){Object.assign(order,args.p_data,{revision:order.revision+1});return {data:order.id,error:null};}if(fn==='entity_responsibility_assign'){Object.assign(order,{[args.p_field+'_id']:args.p_person,revision:order.revision+1});return {data:{owner_id:order.owner_id,curator_id:order.curator_id},error:null};}return r;};}
it.each(['draft','assigned','in_progress','paused','review'])('edits the manager period explicitly in %s and retains it after reopening',async status=>{planningWrites();order.status=status;order.date_from='2026-10-01';order.date_to='2026-10-06';order.jobs.due_date='2026-10-08';await ui.open(order.id);doc.querySelector('#orderEditData').click();await vi.waitFor(()=>expect(doc.querySelector('#orderPlanTo')).not.toBeNull());doc.querySelector('#orderPlanTo').value='2026-10-09';doc.querySelector('#orderPlanTo').dispatchEvent(new win.Event('input',{bubbles:true}));expect(doc.querySelector('.order-organization-editor .planning-warnings').textContent).toContain('SLA');doc.querySelector('#orderPlanReason').value='Согласовано новое окончание';await doc.querySelector('[data-entity-save]').onclick();expect(rpcCalls.find(c=>c.fn==='service_order_organization_save').args).toMatchObject({p_expected:2,p_date_to:'2026-10-09',p_reason:'Согласовано новое окончание'});expect(doc.querySelector('.workflow-head-facts').textContent).toContain('09.10.2026');expect(doc.querySelector('.order-planning-summary')).toBeNull();expect(order.jobs.due_date).toBe('2026-10-08');});
it('keeps engineers on the proposal route and gives completed tasks an explained readonly plan',async()=>{ctx.canWrite=()=>false;order.date_to='2026-10-06';await ui.open(order.id);expect(doc.querySelector('[data-order-edit-dates]')).toBeNull();expect(doc.querySelector('[data-order-edit-crew]')).toBeNull();expect(doc.querySelector('#orderEditData').hidden).toBe(true);doc.querySelector('#orderMore').click();expect([...doc.querySelectorAll('.entity-menu-item')].map(b=>b.textContent)).toContain('Предложить срок');doc.querySelector('.entity-actions-menu').close();ctx.canWrite=()=>true;order.status='completed';await ui.open(order.id);expect(doc.querySelector('[data-order-edit-dates]')).toBeNull();expect(doc.querySelector('.workflow-planning-warnings').textContent).toContain('закрытого задания');});
it('cancels responsibility before any write, or saves the plan first and hands off with the refreshed revision',async()=>{planningWrites();order.status='assigned';order.date_from='2026-10-01';order.date_to='2026-10-06';await ui.open(order.id);doc.querySelector('#orderTo').value='2026-10-09';doc.querySelector('#orderTo').dispatchEvent(new win.Event('input',{bubbles:true}));const form=doc.querySelector('#orderResponsibility form');form.elements.reason.value='Передача следующему куратору';let submit=form.onsubmit({preventDefault(){}});await vi.waitFor(()=>expect(doc.querySelector('[data-draft-choice=cancel]')).not.toBeNull());doc.querySelector('[data-draft-choice=cancel]').click();await submit;expect(rpcCalls.filter(c=>c.fn==='entity_responsibility_assign')).toHaveLength(0);expect(ui.isDirty()).toBe(true);submit=form.onsubmit({preventDefault(){}});await vi.waitFor(()=>expect(doc.querySelector('[data-draft-choice=save]')).not.toBeNull());doc.querySelector('[data-draft-choice=save]').click();await submit;const writes=rpcCalls.filter(c=>['service_order_save_one','entity_responsibility_assign'].includes(c.fn));expect(writes.map(c=>c.fn)).toEqual(['service_order_save_one','entity_responsibility_assign']);expect(writes[1].args.p_expected).toBe(3);expect(order.date_to).toBe('2026-10-09');expect(ui.isDirty()).toBe(false);});
it('uses contextual resume and review-return labels and exposes active task actions',async()=>{order.status='paused';await ui.open(order.id);const resume=stageAction('Возобновить');expect(resume.el).toBeTruthy();resume.close();order.status='review';await ui.open(order.id);const back=stageAction('Вернуть в работу');expect(back.el).toBeTruthy();back.close();order.status='in_progress';await ui.open(order.id);doc.querySelector('#orderMore').click();const labels=[...doc.querySelectorAll('.entity-menu-item')].map(b=>b.textContent);expect(labels).toContain('Приостановить');expect(labels.includes('Передать на проверку')||!!doc.querySelector('#orderEditor [data-order-next=review]')).toBe(true);doc.querySelector('.entity-actions-menu').close();});

it('stops handoff if the saved plan cannot be reloaded instead of assigning with a stale revision',async()=>{planningWrites();order.status='assigned';order.date_from='2026-10-01';order.date_to='2026-10-06';await ui.open(order.id);let saved=false;const db=ctx.db(),from=db.from,rpc=db.rpc;db.from=table=>{const q=from(table);if(table==='service_orders'&&saved)q.single=async()=>({data:null,error:{message:'Сеть недоступна'}});return q;};db.rpc=async(fn,args)=>{const r=await rpc(fn,args);if(fn==='service_order_save_one')saved=true;return r;};doc.querySelector('#orderTo').value='2026-10-09';doc.querySelector('#orderTo').dispatchEvent(new win.Event('input',{bubbles:true}));const form=doc.querySelector('#orderResponsibility form');form.elements.reason.value='Передача следующему куратору';const submit=form.onsubmit({preventDefault(){}});await vi.waitFor(()=>expect(doc.querySelector('[data-draft-choice=save]')).not.toBeNull());doc.querySelector('[data-draft-choice=save]').click();await submit;expect(rpcCalls.filter(c=>c.fn==='service_order_save_one')).toHaveLength(1);expect(rpcCalls.filter(c=>c.fn==='entity_responsibility_assign')).toHaveLength(0);expect(doc.getElementById('orderError').textContent).toContain('План задания сохранён');expect(order.date_to).toBe('2026-10-09');});

it('retains a partial handoff error in the refreshed task as well as in the dialog',async()=>{planningWrites();order.status='assigned';order.date_from='2026-10-01';order.date_to='2026-10-06';await ui.open(order.id);const db=ctx.db(),rpc=db.rpc;db.rpc=async(fn,args)=>fn==='entity_responsibility_assign'?{data:null,error:{message:'Передача отклонена'}}:rpc(fn,args);doc.querySelector('#orderTo').value='2026-10-09';doc.querySelector('#orderTo').dispatchEvent(new win.Event('input',{bubbles:true}));const form=doc.querySelector('#orderResponsibility form');form.elements.reason.value='Передача следующему куратору';const submit=form.onsubmit({preventDefault(){}});await vi.waitFor(()=>expect(doc.querySelector('[data-draft-choice=save]')).not.toBeNull());doc.querySelector('[data-draft-choice=save]').click();await submit;expect(doc.getElementById('orderError').textContent).toContain('Изменения задания сохранены');expect(doc.getElementById('orderError').textContent).toContain('Передача отклонена');expect(order.date_to).toBe('2026-10-09');expect(order.revision).toBe(3);});

it('closes partially performed work and leaves the remainder with the request',async()=>{
 order.service_order_items[0].done_qty=1;
 ctx.reason=vi.fn(async()=> 'Принята выполненная часть');
 const original=ctx.db().rpc;
 ctx.db().rpc=async(fn,args)=>{
  if(fn==='service_order_close_with_remainder'){
   rpcCalls.push({fn,args});order.status='completed';order.closed_with_remainder_at='2026-11-20T07:00:00Z';order.revision++;
   return {data:order.revision,error:null};
  }
  return original(fn,args);
 };
 await ui.open('order1',job);
 expect(doc.getElementById('orderCarry').disabled).toBe(false);
 await doc.getElementById('orderCarry').onclick();
 expect(rpcCalls).toEqual([{fn:'service_order_close_with_remainder',args:{p_order:'order1',p_expected:2,p_reason:'Принята выполненная часть'}}]);
 expect(ui.currentId()).toBe('order1');
 expect(doc.querySelector('#orderEditor .workflow-stage').textContent).toBe('Закрыто с остатком');
});

it('saves the chosen request remainder as an exact quantity with a retry identifier',async()=>{
 const original=ctx.db().rpc;
 ctx.db().rpc=async(fn,args)=>{
  if(fn==='service_order_request_remainders')return {data:[
   {id:'source1',number:20,title:'Замена',unit:'ч',planned:'0.3',qty:'0.2'},
   {id:'source2',number:20,title:'Проверка',unit:'шт',planned:'2',qty:'1'}
  ],error:null};
  if(fn==='service_order_create_with_remainders'){
   rpcCalls.push({fn,args});
   return {data:'order1',error:null};
  }
  return original(fn,args);
 };
 await ui.open(null,job);
 expect(doc.getElementById('orderRequestRemainders').textContent).toContain('Остаток работ по заявке');
 const [first,second]=doc.querySelectorAll('[data-remainder-item]');
 expect(first.checked||second.checked).toBe(false);
 first.click();doc.getElementById('orderTitle').value='Следующий этап';
 await doc.getElementById('orderSave').onclick();
 expect(rpcCalls).toHaveLength(1);
 expect(rpcCalls[0]).toMatchObject({fn:'service_order_create_with_remainders',args:{
  p_job:job,p_items:[],p_data:{title:'Следующий этап'},
  p_remainders:[{item_id:'source1',qty:'0.2'}],
  p_operation_id:expect.stringMatching(/^[0-9a-f-]{36}$/i)
 }});
});
