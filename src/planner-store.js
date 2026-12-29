import {normalizePlannerData,plannerChangeIssue,plannerEditIssue,plannerLocalTime} from './core/planner-workspace.js';
import {plannerEventIssue} from './core/planner-events.js';
import {flushQueueItems} from './core/offline-queue.js';
import {fetchTaskSummaries} from './fin/task-estimate.js';
import {readTripPeriods,tripWithPeriod} from './trip-periods.js';
import {presenceColumns} from './core/gps-journal.js';

const clone=v=>JSON.parse(JSON.stringify(v));
export const plannerNetworkError=error=>error?.name==='TypeError'||/failed to fetch|network|offline|load failed|связи/i.test(error?.message||'');
export async function readPlannerRows(db,table,columns,{tripIds=null,order='id'}={}){
 if(tripIds?.length===0)return [];
 const batches=tripIds?Array.from({length:Math.ceil(tripIds.length/100)},(_,i)=>tripIds.slice(i*100,i*100+100)):[null],rows=[];
 const orderColumns=Array.isArray(order)?order:[order];
 for(const batch of batches)for(let start=0;;start+=1000){let query=db.from(table).select(columns);for(const column of orderColumns)query=query.order(column);if(batch)query=query.in('trip_id',batch);const {data,error}=await query.range(start,start+999);if(error)throw error;rows.push(...data||[]);if(!data||data.length<1000)break;}
 return rows;
}
// Рабочие дни людей. Пока на сервере нет колонок отсутствия (до миграции), читаем прежние.
const STAFF_DAY='engineer,date,start_h,end_h,tol_h,proposed_end_h,proposed_by,proposed_at';
export async function readStaffDays(db){
 try{return await readPlannerRows(db,'staff_day',STAFF_DAY+',absence,absence_prev,proposed_absence',{order:'date'});}
 catch(error){if(!/absence/.test(error?.message||''))throw error;return readPlannerRows(db,'staff_day',STAFF_DAY,{order:'date'});}
}
function settingsForPlanner(settings,days,plan){
 // A booking outside the calendar never silently creates ordinary working hours.
 return {dayStart:Number(settings.day_start??7),dayEnd:Number(settings.day_end??16),toleranceH:Number(settings.tolerance_h??0),weekend:[0,6],calendar:plan?.calendar||{},overtime:plan?.overtime||[],staffDay:Object.fromEntries(days.map(d=>[d.engineer+'|'+d.date,d]))};
}
export function createPlannerStore(ctx){
 let data=null,identity=null,pending=[],undo=[],redo=[],busy=false,version=0,state={status:'idle',offline:false,error:'',savedAt:null};
 const actor=()=>ctx.actor(),db=()=>ctx.db(),storage=()=>ctx.storage?ctx.storage():window.localStorage;
 const key=()=>`dlight:planner:${ctx.project?.()||db().supabaseUrl||'project'}:${actor().id}:${actor().role}`;
 const emit=()=>ctx.onChange?.({...state,pending:clone(pending),busy,canUndo:undo.length>0});
 const persistPending=()=>storage().setItem(key()+':queue',JSON.stringify(pending));
 const cache=()=>storage().setItem(key()+':snapshot',JSON.stringify({data,at:Date.now()}));
 function bindIdentity(){const next=key();if(next===identity)return;identity=next;version++;data=null;undo=[];redo=[];busy=false;state={status:'idle',offline:false,error:'',savedAt:null};try{pending=JSON.parse(storage().getItem(next+':queue')||'[]');if(!Array.isArray(pending))pending=[];}catch{pending=[];}}
 const assertIdentity=expected=>{if(expected!==identity||expected!==key())throw Error('Учётная запись изменилась. Откройте график заново.');};
 async function rpc(name,args){const {data:result,error}=await db().rpc(name,args);if(error)throw error;return result;}
 // Ожидающие отправки изменения поверх снимка; новое событие появляется, удалённое исчезает сразу.
 function overlayPending(source){const next=clone(source);for(const operation of pending)for(const change of operation.changes){const index=next.groups.findIndex(g=>g.source_key===change.source_key),group=next.groups[index];if(eventKey(change.source_key)&&change.delete){if(index>=0)next.groups.splice(index,1);continue;}if(group)Object.assign(group,{parts:clone(change.parts),manual:change.manual,people:clone(change.people),...(change.event?{event:{...group.event,...clone(change.event)}}:{}),pending:true,pending_error:operation.blocked_error||null});else if(eventKey(change.source_key))next.groups.push({...clone(operation.before?.find?.(g=>g?.source_key===change.source_key)||{}),source_key:change.source_key,kind:'event',event_id:change.source_key.slice(6),order_id:null,trip_id:null,manual:true,revision:change.expected_revision,parts:clone(change.parts),people:clone(change.people),event:clone(change.event||{}),pending:true,pending_error:operation.blocked_error||null});}return next;}
 const eventKey=key=>String(key||'').startsWith('event:');
 async function load(period,{silent=false}={}){
  bindIdentity();const ticket=++version,person=actor();
  if(!silent){state.status='loading';state.error='';emit();}
  try{
   await ctx.ensureRefs?.();
   const [orders,requests,trips,days,plan]=await Promise.all([
    readPlannerRows(db(),'service_orders','id,number,title,status,work_mode,date_from,date_to,lead_engineer,engineer_ids,owner_id,curator_id,revision,job_id,seed_request_id,created_by,created_at,result_note,instructions'),
    readPlannerRows(db(),'jobs','id,number,title,status,due_date,owner_id,curator_id,clients(name),equipment(model)'),
    readPlannerRows(db(),'trips','id,date_from,date_to,lead_engineer,engineer_ids,owner_id,curator_id,status,vehicle_id,vehicle_label,vehicles(name,plate),started_at,finished_at,fact_km,workbench_revision,day_plan,route_plan,route_stops,deleted_at'),
    readStaffDays(db()),
    rpc('planner_snapshot',{p_from:period.from,p_to:period.to})
   ]);
   const live=trips.filter(t=>!t.deleted_at),tripIds=live.filter(t=>t.date_from<=period.to&&(t.date_to||t.date_from)>=period.from||t.started_at&&plannerLocalTime(t.started_at).date<=period.to&&(!t.finished_at||plannerLocalTime(t.finished_at).date>=period.from)).map(t=>t.id);
   const inPeriod=new Set(tripIds);
   const reads=await Promise.allSettled([
    readPlannerRows(db(),'trip_service_orders','trip_id,order_id,ordinal',{order:'trip_id'}),
    readPlannerRows(db(),'trip_stays',presenceColumns,{tripIds}),
    readPlannerRows(db(),'trip_tracks','trip_id,presence:data->presence,segments:data->segments',{tripIds,order:'trip_id'}),
    orders.length&&person.role!=='logist'?fetchTaskSummaries(db(),orders.map(o=>o.id)):Promise.resolve(new Map()),
    readTripPeriods(db(),live.filter(t=>inPeriod.has(t.id)))
   ]);
   if(reads[0].status==='rejected')throw reads[0].reason;
   const notices=[];if(reads[1].status==='rejected')notices.push('Не удалось загрузить стоянки. Факт присутствия временно недоступен.');if(reads[2].status==='rejected')notices.push('Не удалось загрузить GPS. Измеренная дорога временно недоступна.');
   const periods=reads[4].status==='fulfilled'?reads[4].value:{};
   if(reads[4].status==='rejected')notices.push('Не удалось уточнить время возвращения. Показано время закрытия записи.');
   const summaryMap=reads[3].status==='fulfilled'?reads[3].value:new Map();
   for(const order of orders)order.fin_summary=summaryMap.get(order.id)||order.fin_summary||null;
   const groups=[...(plan?.groups||[]),...(plan?.events||[])],profiles=clone(ctx.profiles?.()||[]),source=normalizePlannerData({orders,requests,trips:live.map(t=>tripWithPeriod(t,periods[t.id])),groups,orderPlanHours:plan?.order_plan_hours||{},overdue:plan?.overdue||[],eventsReady:Array.isArray(plan?.events),links:reads[0].value,stays:reads[1].status==='fulfilled'?reads[1].value:[],tracks:reads[2].status==='fulfilled'?reads[2].value:[],profiles,settings:settingsForPlanner(ctx.settings?.()||{},days,plan),notices,period:{...period}});
   if(ticket!==version||identity!==key())return data;
   data=overlayPending(source);state={status:'ready',offline:false,error:'',savedAt:Date.now()};try{cache();}catch{state.error='Данные загружены. Сохранить копию для работы без связи не удалось.';}emit();return data;
  }catch(error){if(ticket!==version||identity!==key())return data;
   if(plannerNetworkError(error))try{const cached=JSON.parse(storage().getItem(key()+':snapshot')||'null');if(cached?.data?.period?.from===period.from&&cached.data.period.to===period.to){data=overlayPending(normalizePlannerData(cached.data));state={status:'ready',offline:true,error:'',savedAt:cached.at};emit();return data;}}catch{ /* A broken cache never becomes empty successful data. */ }
   state.status='error';state.error=/planner_snapshot|PGRST202/.test(error.message||error.code||'')?'Для графика требуется обновление серверной схемы.':error.message||'Не удалось загрузить график';emit();throw error;
  }
 }
 function validate(changes){
  if(!data)throw Error('График ещё не загружен.');
  const events=changes.filter(g=>eventKey(g.source_key));
  if(events.length&&events.length!==changes.length)throw Error('События и бруски заданий сохраняются отдельно.');
  if(events.length){if(changes.some(g=>pending.some(op=>op.changes.some(c=>c.source_key===g.source_key))))throw Error('Дождитесь отправки предыдущего изменения этого события.');for(const change of events){const issue=plannerEventIssue(change,data,actor());if(issue)throw Error(issue);}return;}
  if(changes.some(g=>data.groups.find(x=>x.source_key===g.source_key)?.source_refresh_required))throw Error('Изменение сохранено. Обновите график перед следующим переносом.');
  if(changes.some(g=>pending.some(op=>op.changes.some(c=>c.source_key===g.source_key))))throw Error('Дождитесь отправки предыдущего изменения этого бруска.');
  const source={...data,groups:data.groups.map(g=>{const change=changes.find(c=>c.source_key===g.source_key);return change?.manual===false?{...g,parts:change.parts,stale:false}:g;})};
  const issue=plannerChangeIssue(changes.map(g=>({...g,stale:g.manual===false?false:g.stale})),source,actor());if(issue)throw Error(issue);
 }
 function command(changes,reason,windows){
  if(changes.every(g=>eventKey(g.source_key)))return {id:crypto.randomUUID(),reason,windows:[],events:true,changes:changes.map(g=>{const before=data.groups.find(x=>x.source_key===g.source_key),expected=g.expected_revision??before?.revision??0;const scope=g.scope?{scope:g.scope}:{};return g.delete?{source_key:g.source_key,expected_revision:expected,delete:true,...scope}:{source_key:g.source_key,expected_revision:expected,people:g.people,parts:g.parts.map(({id,date,start,end})=>({id:id||'event',date,start,end,offset:0})),event:{kind:g.event?.kind,title:String(g.event?.title||'').trim(),job_id:g.event?.job_id||null,note:g.event?.note||null,series_id:g.event?.series_id||null,series:g.event?.series_id?g.event.series:null},...scope};}),before:clone(changes.map(g=>data.groups.find(x=>x.source_key===g.source_key)||null))};
  return {id:crypto.randomUUID(),reason,windows:windows||[],changes:changes.map(g=>{const before=data.groups.find(x=>x.source_key===g.source_key);return {source_key:g.source_key,expected_revision:before.revision,placement_token:before.placement_token,order_revision:before.order_revision,trip_revision:before.trip_revision,people:g.people,parts:g.parts,manual:g.manual!==false,...(g.clock_reset!=null?{clock_reset:g.clock_reset}:{}),...(g.reset_trip?{reset_trip:true}:{})};}),before:clone(changes.map(g=>data.groups.find(x=>x.source_key===g.source_key)))};}
 const send=operation=>operation.actions?.length?
  rpc('planner_calendar_apply',{p_operation:operation.id,p_actions:operation.actions,p_reason:operation.reason,
   p_move:operation.changes.length?{kind:operation.events?'event':'layout',changes:operation.changes,windows:operation.windows}:null}):
  operation.events||operation.changes.every(c=>eventKey(c.source_key))?rpc('planner_event_apply',{p_operation:operation.id,p_changes:operation.changes,p_reason:operation.reason}):rpc('planner_apply',{p_operation:operation.id,p_changes:operation.changes,p_reason:operation.reason,p_windows:operation.windows||[]});
 function applyReceipt(operation,receipt){
  for(const row of receipt.layouts||[]){const index=data.groups.findIndex(g=>g.source_key===row.source_key),group=data.groups[index];
   if(row.kind==='event'){if(row.deleted){if(index>=0)data.groups.splice(index,1);}else if(group)Object.assign(group,clone(row),{pending:false,pending_error:null});else data.groups.push({...clone(row),pending:false,pending_error:null});continue;}
   if(group)Object.assign(group,row,{pending:false,pending_error:null,stale:false,source_refresh_required:true});}
  // События: состояния «до» — от сервера, в порядке ответа (серия трогает и следующие события вне периода).
  const before=operation.events&&Array.isArray(receipt.before)&&receipt.before.length===(receipt.layouts||[]).length?clone(receipt.before):operation.before;
  undo.push({operationId:operation.id,reverse:receipt.reverse_actions,before,after:clone(receipt.layouts||[]),windows:receipt.restore_windows||[],events:!!operation.events});if(undo.length>12)undo.shift();
 }
 // Отсутствие: дни сотрудника в staff_day. Сохраняется только при связи — очередь без сети его не копит.
 // Ответ — дни до и после; по ним же отмена и повтор (restore с проверкой, что день не изменился).
 function applyDays(days){
  const staffDay=data.settings.staffDay;
  for(const day of days){const key=day.engineer+'|'+day.date;if(day.after)staffDay[key]={engineer:day.engineer,date:day.date,...clone(day.after)};else delete staffDay[key];}
 }
 // Возврат дней — в обратном порядке: операция может трогать день дважды (снять старое, поставить новое).
 const restoreChanges=days=>days.slice().reverse().map(day=>({action:'restore',engineer:day.engineer,from:day.date,row:day.before,expected:day.after}));
 async function sendAbsence(changes,reason){
  bindIdentity();if(busy)throw Error('Предыдущее изменение ещё сохраняется.');if(!data)throw Error('График ещё не загружен.');
  if(state.offline)throw Error('Отсутствие сохраняется только при связи с сервером.');
  const identityAtStart=identity;busy=true;state.status='saving';state.error='';emit();
  try{
   const receipt=await rpc('planner_absence_apply',{p_operation:crypto.randomUUID(),p_changes:changes,p_reason:reason});
   assertIdentity(identityAtStart);applyDays(receipt.days||[]);state.status='ready';state.savedAt=Date.now();try{cache();}catch{state.error='Изменение принято сервером. Копия на устройстве не обновилась.';}
   await load(data.period,{silent:true}).catch(()=>{});return receipt;
  }catch(error){if(identityAtStart===identity&&identityAtStart===key()){state.status='ready';state.error=plannerNetworkError(error)?'Нет связи: отсутствие не сохранено.':error.message||'Не удалось сохранить отсутствие';}throw error;}
  finally{if(identityAtStart===identity&&identityAtStart===key()){busy=false;emit();}}
 }
 async function saveAbsence(changes,reason){
  const receipt=await sendAbsence(changes,reason);redo=[];
  if(receipt.days?.length){undo.push({absence:true,days:clone(receipt.days)});if(undo.length>12)undo.shift();}
  emit();return {saved:true,receipt};
 }
 async function save(changes,reason,{windows=[],actions=[],keepRedo=false}={}){
  if(actions.length){
   if(actor()?.role!=='admin')throw Error('Календарь и сверхурочную работу согласует администратор.');
   if(state.offline||pending.length)throw Error('Сначала синхронизируйте график с сервером.');
  }
  if(!changes.length&&!actions.length)throw Error('Выберите изменение графика.');
  bindIdentity();if(!keepRedo)redo=[];if(busy)throw Error('Предыдущее изменение ещё сохраняется.');if(changes.length)validate(changes);
  const operation=changes.length?command(changes,reason,windows):{id:crypto.randomUUID(),changes:[],reason,before:[]},identityAtStart=identity;
  if(actions.length)operation.actions=clone(actions);
  busy=true;state.status='saving';state.error='';emit();
  try{
   let receipt;try{receipt=await send(operation);}catch(error){assertIdentity(identityAtStart);if(!plannerNetworkError(error))throw error;
   if(actions.length)throw Error('Нет подтверждения от сервера. Обновите график перед повтором.');
   pending.push(operation);try{persistPending();}catch(storageError){pending.pop();throw Error('Не удалось сохранить изменение на устройстве. Оставьте форму открытой: '+storageError.message);}data=overlayPending(data);state.offline=true;state.status='ready';try{cache();}catch{state.error='Изменение сохранено для отправки. Обновить копию графика на устройстве не удалось.';}return {queued:true};}
   assertIdentity(identityAtStart);
   applyReceipt(operation,receipt);state.status='ready';state.savedAt=Date.now();try{cache();}catch{state.error='Изменение принято сервером. Копия на устройстве не обновилась.';}
   await load(data.period,{silent:true}).catch(()=>{});
   if(actions.length&&state.status!=='ready')state.error='Изменение принято. Обновите график для проверки.';
   return {saved:true,receipt};
  }catch(error){if(identityAtStart===identity&&identityAtStart===key()){state.status='ready';state.error=error.message||'Не удалось сохранить изменение';}throw error;}finally{if(identityAtStart===identity&&identityAtStart===key()){busy=false;emit();}}
 }
 async function flush(){
  bindIdentity();if(busy||!pending.length)return;const identityAtStart=identity;busy=true;state.status='saving';emit();
  try{await flushQueueItems([...pending],{send:async operation=>{assertIdentity(identityAtStart);const receipt=await send(operation);assertIdentity(identityAtStart);applyReceipt(operation,receipt);},drop:id=>{assertIdentity(identityAtStart);const before=pending;pending=pending.filter(op=>op.id!==id);try{persistPending();}catch(error){pending=before;throw error;}},block:(operation,error)=>{assertIdentity(identityAtStart);operation.blocked_error=error.message;persistPending();},isNetworkError:plannerNetworkError});assertIdentity(identityAtStart);await load(data?.period||ctx.period(),{silent:true});}
  catch(error){if(identityAtStart===identity&&identityAtStart===key())state.error=error.message||'Не удалось отправить изменения';}finally{if(identityAtStart===identity&&identityAtStart===key()){busy=false;state.status=data?'ready':'error';emit();}}
 }
 async function retry(){if(busy)return;for(const operation of pending)delete operation.blocked_error;persistPending();return flush();}
 async function discardPending(id){if(busy)throw Error('Дождитесь окончания отправки.');const original=pending;pending=pending.filter(op=>op.id!==id);try{persistPending();}catch(error){pending=original;throw error;}await load(data?.period||ctx.period());}
 // Событие: отмена создания — удаление, отмена удаления — возврат, отмена правки — прежние время, состав и поля.
 // targets — состояния, к которым возвращаемся (null — события не было); sources — что сейчас на сервере после операции.
 function eventChanges(targets,sources){
  // Пара — по ключу события (ответ сервера идёт в своём порядке); «до» без ключа — нового события не было.
  return sources.map((source,index)=>{const key=source.source_key,match=targets.find(t=>t?.source_key===key),target=match!==undefined?match:targets[index]||null,current=data.groups.find(g=>g.source_key===key);
   // Событие вне загруженного периода (следующие события серии): ревизию проверит сервер.
   if(current&&(source.deleted||current.revision!==source.revision))throw Error('После этого изменения событие уже изменилось. Отмена недоступна.');
   if(!target||target.deleted)return {source_key:key,kind:'event',delete:true,expected_revision:source.revision};
   return {...clone(target),source_key:key,kind:'event',deleted:false,expected_revision:source.revision};});
 }
 async function undoEvents(entry,reason){
  const result=await save(eventChanges(entry.before,entry.after),reason,{keepRedo:true,actions:entry.reverse});if(result.queued)return result;
  undo.splice(Math.max(0,undo.length-2),2);redo.push({...entry,reverse:result.receipt?.reverse_actions,undone:clone(result.receipt?.layouts||[])});emit();return result;
 }
 async function redoLast(reason='Повтор изменения графика'){
  if(!redo.length)throw Error('Нет изменения для повтора.');const entry=redo.at(-1);
  if(entry.reverse?.length&&!entry.after.length){
   const result=await save([],reason,{keepRedo:true,actions:entry.reverse});redo.pop();emit();return result;
  }
  if(entry.absence){const receipt=await sendAbsence(restoreChanges(entry.days),reason);redo.pop();undo.push({absence:true,days:clone(receipt.days||[])});emit();return {saved:true,receipt};}
  const result=await save(eventChanges(entry.after,entry.undone),reason,{keepRedo:true,actions:entry.reverse});if(result.queued)return result;redo.pop();emit();return result;
 }
 async function undoLast(reason='Отмена изменения графика'){
  if(!undo.length)throw Error('Нет изменения для отмены.');if(undo.at(-1).events)return undoEvents(undo.at(-1),reason);
  if(undo.at(-1).absence){const entry=undo.at(-1),receipt=await sendAbsence(restoreChanges(entry.days),reason);undo.pop();redo.push({absence:true,days:clone(receipt.days||[])});emit();return {saved:true,receipt};}const last=undo.at(-1),changes=last.before.map(before=>{const current=data.groups.find(g=>g.source_key===before.source_key),after=last.after.find(g=>g.source_key===before.source_key);if(!current||current.revision!==after?.revision)throw Error('После этого изменения график уже обновился. Отмена недоступна.');return {...before,revision:current.revision,order_revision:current.order_revision,trip_revision:current.trip_revision,stale:false};});
  const standalone=!changes.length&&last.reverse?.length;
  const result=await save(changes,reason,{windows:last.windows,actions:last.reverse,keepRedo:!!standalone});
  if(standalone)redo.push({...last,reverse:result.receipt.reverse_actions});if(result.queued)return result;undo.splice(Math.max(0,undo.length-2),2);
  // Our own undo creates a new revision. Rebase only the identical restored state,
  // so the next local undo remains available without accepting somebody else's edit.
  for(const restored of result.receipt?.layouts||[]){const previous=undo.at(-1)?.after?.find(g=>g.source_key===restored.source_key);if(previous&&previous.manual===restored.manual&&JSON.stringify(previous.parts)===JSON.stringify(restored.parts)&&JSON.stringify(previous.people)===JSON.stringify(restored.people))previous.revision=restored.revision;}
  emit();return result;
 }
 return {load,save,saveAbsence,flush,retry,discardPending,undoLast,redoLast,get canRedo(){return redo.length>0;},get undoGroups(){return clone((undo.at(-1)?.before||[]).filter(Boolean));},get data(){return data;},get state(){return {...state,busy,pending:clone(pending),canUndo:undo.length>0};},editIssue:group=>group.pending?'Изменение ожидает отправки.':plannerEditIssue(group,data,actor()),
  // Та же проверка, что и при сохранении: предпросмотр с клавиатуры показывает причину до Enter.
  issue:changes=>{try{validate(changes);return '';}catch(error){return error.message;}}};
}
