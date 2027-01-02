import {editLegs,sameGap,kyivClock,kyivDate} from '../core/gps-edit.js';
import {routeAmounts,stopTitle,kmText,journalStays} from '../core/gps-journal.js';
import {intervalText} from '../core/journal-display.js';
import {readTripPeriods,tripWithPeriod,recordedTrip} from '../trip-periods.js';
import {mountEntityActivity} from '../entity-activity.js';
import {buildReviewFeed,initialChoice,choiceError,decidePayload,acceptedMinutes,stayParts,durationText} from '../fin/gps-review.js';
import {finOperationId,parseFinError} from '../fin/errors.js';
import {recordCalc,recordHeader,recordRecommendations,recordDays,recordRows,roadKind,roadInfo,stayNumbers,stayState,choiceImpact,taskName,taskNo,plural,matchSourceStay} from './model.js';
import {menuHTML,topHTML,headHTML,calcHTML,daysHTML,listHTML,stayPanelHTML,stayFormHTML,roadPanelHTML,tripPanelHTML,emptyPanelHTML,
 acceptDialogHTML,manualVisitHTML,moreHTML} from './view.js';
import {mountRecordMap} from './map.js';
import {openGpsEditor} from './editor.js';

import {gpsCode,jobCode,requestLabel,tripCode,tripLabel} from '../entity-codes.js';
// GPS-запись выезда целиком: шапка, решение, «Что попадёт в расчёт», разбор по дням,
// карта, панели стоянки, дороги и выезда, приёмка и отчёт. Одна страница вместо
// прежних «Сверки», «Разбора трека» (стоянки и дорога) и окна приёмки.

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cssEsc=v=>typeof globalThis.CSS?.escape==='function'?globalThis.CSS.escape(String(v)):String(v).replace(/["\\]/g,'\\$&');
const result=({data,error})=>{if(error)throw error;return data;};
const stamp=ts=>{const d=kyivDate(ts);return d.slice(8,10)+'.'+d.slice(5,7)+' '+d.slice(11,16);};
const dayLabel=ts=>{const d=kyivDate(ts);return d.slice(8,10)+'.'+d.slice(5,7);};
const STATUS={planned:['Запланирован','neutral'],in_progress:['Идёт выезд','neutral'],finished:['К приёмке','warn'],done:['Выезд принят','ok'],cancelled:['Отменён','neutral']};

export async function readRecordSnapshot(db,id){
 let response=await db.rpc('trip_journal_read',{p_trip:id});
 if(['PGRST202','42883'].includes(response.error?.code))response=await db.rpc('trip_workbench_read',{p_trip:id});
 if(!response.error){
  const data=response.data;
  if(data?.trip?.id!==id)return data;
  const map=await readTripPeriods(db,[data.trip]);
  return {...data,trip:tripWithPeriod(data.trip,map[id])};
 }
 // Читатель без доступа к функции журнала видит выезд по своим правам на таблицы.
 const [trip,stays,links]=await Promise.all([
  db.from('trips').select('*').eq('id',id).is('deleted_at',null).maybeSingle().then(result),
  db.from('trip_stays').select('*').eq('trip_id',id).order('stay_from').then(result),
  db.from('trip_jobs').select('job_id').eq('trip_id',id).then(result)]);
 if(!trip)throw response.error;
 return {trip,stays:journalStays(stays||[]),job_ids:(links||[]).map(l=>l.job_id),removed:[],history:[],reader:true};
}

export async function mountGpsRecord(root,ctx,entry,{back,changed,stopId=null,roadId=null,pane=null,queue=null,notice='',draft=null,afterBuild=false,toast=null,isCurrent=()=>true,remount}={}){
 const id=entry.id,db=ctx.db(),win=root.ownerDocument.defaultView,doc=root.ownerDocument;
 root.dataset.journalTrip=id;root.classList.add('gr');
 root.innerHTML='<p class="gr-loading" role="status">Загружаем GPS-запись…</p>';
 const [snapshot,trackResponse,linksResponse]=await Promise.all([readRecordSnapshot(db,id),
  db.from('trip_tracks').select('data,km,updated_at').eq('trip_id',id).maybeSingle(),
  db.from('trip_service_orders').select('order_id,service_orders(id,number,code,title,job_id,status)').eq('trip_id',id)]);
 if(!isCurrent())return null;
 if(snapshot.trip.id!==id)throw Error('Ответ относится к другому выезду. Обновите журнал.');
 let track=trackResponse.error?null:ctx.readTrack?await ctx.readTrack(recordedTrip(snapshot.trip),trackResponse.data):trackResponse.data;
 const jobs=await ctx.jobs([...new Set([...(snapshot.job_ids||[]),...(snapshot.stays||[]).map(s=>s.job_id)].filter(Boolean))]);
 if(!isCurrent())return null;
 const orders=(linksResponse.data||[]).map(l=>l.service_orders).filter(Boolean);
 const state={trip:snapshot.trip,stays:snapshot.stays||[],jobIds:snapshot.job_ids||[],reader:!!snapshot.reader};
 const admin=ctx.role()==='admin';
 const currency=(typeof ctx.currency==='function'?ctx.currency():ctx.currency)||'грн';
 const canEditTrip=()=>!state.reader&&ctx.canEdit(state.trip);
 const vehicle=ctx.vehicles().find(v=>v.id===state.trip.vehicle_id);
 // У GPS-записи выезда свой номер (DLS-GPS-…), у выезда — свой (DLS-TRP-…). Пока база не выдала номер
 // записи, она называется номером выезда; без обоих — коротким идентификатором.
 const tripNumber=tripCode(state.trip,id),recordCode=gpsCode(state.trip,'trip:'+id);
 const number=recordCode!=='—'?recordCode:tripNumber!=='—'?tripNumber:'№'+String(entry.recordNumber||id).slice(0,8);

 // ---- состояние страницы ----
 let review=null,reviewError='',reviewBlock='',reviewNotice=notice||'',reviewLoad=0,plan=null,preview=null,extrasLoad=0,restoreDraft=draft,activity=null;
 const choices=new Map(),crewChoice=new Map(),errors=new Map();
 let saving=null,editor=null,map=null,destroyed=false,accepting=false;
 let sel={kind:stopId?'stay':roadId?'road':null,id:stopId||roadId||null,leg:null,focus:''},sheet=false;
 // Разбор открывается списком: стоянки и дорога вместе, по времени; ссылка на дорогу — только участки.
 let view='list',listShow=new Set(pane==='route'?['road']:['stays','road']),listFilter='all',expanded=null;
 const zero=new Set(),recsHidden=new Set();let recsOpen=false;
 let tripDraft={ret:null,nights:null},tripError='',tripBusy=false,toastTimer=null;
 let history=[],historyState='idle',drafts=[],supplements=[],noWork=null,feed=[],sourceChoices=[];
 const people=()=>{const raw=typeof ctx.people==='function'?ctx.people():[];return raw.filter(p=>p&&p.id&&(p.role==='engineer'||p.id===state.trip.lead_engineer||(state.trip.engineer_ids||[]).includes(p.id)));};
 const reviewRow=sid=>review?.stays?.find(r=>r.id===sid)||null;
 const manager=()=>!!review&&!review.reader;

 root.innerHTML=`
  <header class="grt" data-gr-top></header>
  <p class="gr-message" data-gr-message role="status"></p>
  <section class="gr-head" aria-label="Решение по записи" data-gr-head></section>
  <section class="gr-card gr-calc" aria-label="Что попадёт в расчёт" data-gr-calc hidden></section>
  <div class="gr-workspace" data-gr-work>
   <div class="gr-main">
   <section class="gr-card gr-days-card" aria-labelledby="grDaysTitle">
    <header class="gr-card-head"><h2 id="grDaysTitle">Разбор по дням</h2><span class="gr-card-sub" data-gr-days-sub></span><span class="gr-grow"></span>
     <button type="button" class="btn ghost sm" data-gr-action="visit" hidden>+ Посещение без GPS</button>
     <div class="seg gr-view" role="group" aria-label="Вид разбора"><button type="button" class="btn ghost sm" data-gr-view="list" aria-pressed="false">Список</button><button type="button" class="btn ghost sm" data-gr-view="graph" aria-pressed="false">График</button></div>
    </header>
    <div class="gr-days-body" data-gr-body></div>
   </section>
   <div class="gr-more" data-gr-more></div>
   </div>
   <aside class="gr-side">
    <section class="gr-card gr-map-card" aria-labelledby="grMapTitle">
     <header class="gr-card-head"><h2 id="grMapTitle">Карта выезда</h2><span class="gr-card-sub" data-gr-map-sub></span><span class="gr-grow"></span>
      <button type="button" class="btn ghost sm" data-gr-map-open aria-label="Открыть карту выезда">Открыть<span class="gr-wide"> карту</span></button></header>
     <div class="gr-map-host" data-gr-map></div>
     <footer class="gr-map-legend"><span class="gr-key"><i class="gr-sw is-road"></i>GPS</span><span class="gr-key"><i class="gr-sw is-road-rest"></i>достроено</span><span class="gr-key"><i class="gr-sw is-object"></i>объект</span><span class="gr-key"><i class="gr-sw is-depot"></i>база</span></footer>
    </section>
    <section class="gr-card gr-panel" aria-label="Подробности" data-gr-panel></section>
    <section class="gr-card gr-activity entity-activity" aria-label="Комментарии" data-gr-activity></section>
   </aside>
  </div>
  <div class="gr-scrim" data-gr-scrim hidden></div>
  <div class="gr-foot" data-gr-foot></div>
  <div class="gr-toast" data-gr-toast role="status" hidden></div>`;
 const $=sel=>root.querySelector(sel);
 const message=$('[data-gr-message]');
 const setMessage=(text,error=false)=>{message.textContent=text||'';message.classList.toggle('is-error',!!error);};
 setMessage(notice);

 // ---- загрузка сверки, плана и черновика приёмки ----
 async function loadReview({saved=null,nextId=null}={}){
  if(destroyed)return;
  const seq=++reviewLoad;
  if(state.reader&&!admin){review=readerReview();render();return;}
  try{
   const {data,error}=await db.rpc('fin_gps_review_view',{p_trip_id:id});
   if(destroyed||seq!==reviewLoad)return;
   if(error)throw error;
   if(!data||data.trip?.id!==id)throw Error('Не удалось получить сверку этого выезда.');
   review=data;reviewError='';
   const revision=data.trip.workbench_revision;
   reviewBlock=!data.review_version||(revision!=null&&state.trip.workbench_revision!=null&&revision!==state.trip.workbench_revision)?'Данные выезда изменились. Обновите сверку.':'';
   if(!reviewBlock&&restoreDraft){
    // Черновик решения переживает «Обновить сверку», если стоянка не изменилась.
    const row=reviewRow(restoreDraft.id);
    if(row&&data.editable&&!data.settled&&draftKey(row)===restoreDraft.key){
     choices.set(row.id,restoreDraft.choice);if(restoreDraft.crew)crewChoice.set(row.id,restoreDraft.crew);
     reviewNotice='Сверка обновлена. Проверьте черновик перед сохранением.';
    }else reviewNotice=row?'Данные изменились. Проверьте решение заново.':'Стоянки больше нет в записи. Проверьте список.';
    restoreDraft=null;
   }
   if(saved){
    sel={kind:nextId?'stay':null,id:nextId,leg:null,focus:''};sheet=!!nextId&&sheet;
    const ids=new Set((data.stays||[]).map(r=>r.id));
    if(reviewBlock||ids.size!==state.stays.length||state.stays.some(s=>!ids.has(s.id)))reviewBlock='Решение сохранено. Выезд изменился. Обновите сверку.';
   }
  }catch(error){
   if(destroyed||seq!==reviewLoad)return;
   const parsed=parseFinError(error);
   if(parsed.code==='forbidden'||error?.code==='42501'){review=readerReview();reviewError='';}
   else if(saved)reviewBlock='Решение сохранено. Не удалось загрузить новые данные. Обновите сверку.';
   else{review=null;reviewError=parsed.message;}
  }
  saving=null;render();
  if(review&&!review.reader)void loadExtras();
 }
 // Без доступа к сверке: те же стоянки и задания, без решений и денег.
 function readerReview(){
  const tasks=orders.map(o=>({task_id:o.id,job_id:o.job_id,number:o.number,title:o.title||'',hours:0}));
  const stays=state.stays.map(s=>({id:s.id,stay_from:s.stay_from,stay_to:s.stay_to,lat:s.lat,lng:s.lng,status:s.status,job_id:s.job_id,crew_ids:s.crew_ids||[],
   manual:!!s.manual_origin,automatic:false,open:!['approved','rejected'].includes(s.status),decision:s.status==='rejected'?'ignore':null,
   minutes:Number(s.minutes_mgr??s.minutes_raw)||Math.round((Date.parse(s.stay_to)-Date.parse(s.stay_from))/60000),
   gps_minutes:s.presence_evidence?(s.presence_evidence.gps_intervals||[]).reduce((a,p)=>a+(Date.parse(p.to)-Date.parse(p.from))/60000,0):null,
   recovery_parts:(s.presence_evidence?.recovery_parts||[]).map(p=>({...p,accepted:s.recovery_acceptance?.[p.key]??null})),split:{state:'undecided',rows:[]}}));
  const decided=stays.filter(r=>!r.open).length;
  return {reader:true,trip:{...state.trip},settled:state.trip.status==='done',editable:false,can_accept:false,review_version:null,tasks,stays,
   counts:{total:stays.length,decided,open:stays.length-decided},editor:null,money:null};
 }
 async function loadExtras(){
  if(destroyed)return;
  const seq=++extrasLoad;
  const safe=async(name,args)=>{try{const r=await db.rpc(name,args);return r?.error?null:r?.data??null;}catch{return null;}};
  const [p,pv]=await Promise.all([plan?.__trip===id?plan:['admin','engineer'].includes(ctx.role())?safe('fin_trip_view',{p_trip_id:id}):null,
   admin&&['finished','done'].includes(review?.trip?.status||state.trip.status)?safe('fin_trip_accept_preview',{p_trip_id:id,p_fact_nights:tripDraft.nights==null?null:Number(tripDraft.nights),
    ...(tripDraft.ret?{p_return_local:tripDraft.ret}:{})}):null]);
  if(destroyed||seq!==extrasLoad)return;
  plan=p&&typeof p==='object'?{...p,__trip:id}:null;
  preview=pv&&pv.trip_id===id?pv:null;
  if(!editor)render();
 }
 async function loadSide(){
  const tasks=[];
  if(canEditTrip()||admin)tasks.push(db.from('gps_manual_visit_drafts').select('id,trip_id,job_id,stay_from,stay_to,crew_ids,reason,revision,created_by').eq('trip_id',id).is('confirmed_at',null).order('stay_from')
   .then(r=>{drafts=r.error?[]:r.data||[];}).catch(()=>{drafts=[];}));
  if(['finished','done'].includes(state.trip.status))tasks.push(db.from('trip_gps_no_work').select('reason,trip_revision').eq('trip_id',id).eq('trip_revision',state.trip.workbench_revision).maybeSingle()
   .then(r=>{noWork=r.error?null:r.data||null;}).catch(()=>{noWork=null;}));
  if(admin)tasks.push(db.from('gps_record_stop_drafts').select('stops,source_current').eq('trip_id',id)
   .then(r=>{sourceChoices=(r.error?[]:r.data||[]).flatMap(d=>(d.stops||[]).map(stay=>({stay,current:!!d.source_current,target:d.source_current?matchSourceStay(state.stays,stay)?.id||null:null})));}).catch(()=>{sourceChoices=[];}));
  if(admin)tasks.push(db.from('unassigned_tracks').select('id,started_at,ended_at,resolution').eq('trip_id',id).eq('state','linked').order('started_at')
   .then(r=>{supplements=(r.data||[]).filter(x=>x.resolution?.link_mode==='supplement');}).catch(()=>{supplements=[];}));
  await Promise.all(tasks);
  if(!destroyed&&!editor)render();
 }
 async function loadHistory(){
  if(historyState!=='idle')return;
  historyState='loading';render();
  try{
   const data=result(await db.rpc('trip_workbench_read',{p_trip:id}));
   const list=ctx.people?.()||[];
   history=(data.history||[]).map(h=>({when:new Date(h.recorded_at).toLocaleString('ru-RU',{timeZone:'Europe/Kyiv',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}),
    who:h.actor_id?(list.find(p=>p.id===h.actor_id)?.full_name||'Менеджер'):'Система',text:h.reason||'Изменение данных выезда'}));
   for(const h of review?.editor?.history||[])history.push({when:new Date(h.recorded_at).toLocaleString('ru-RU',{timeZone:'Europe/Kyiv',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}),
    who:list.find(p=>p.id===h.actor)?.full_name||'Менеджер',text:'Правка GPS: '+kmText(h.change.before_km)+' → '+kmText(h.change.km)});
   historyState='done';
  }catch(error){history=[{when:'',who:'',text:'Не удалось загрузить историю: '+error.message}];historyState='done';}
  if(!destroyed)render();
 }

 // ---- решения по стоянкам ----
 function draftKey(row){return JSON.stringify([id,row,review?.tasks?.map(t=>[t.task_id,t.job_id]),state.trip.lead_engineer,state.trip.engineer_ids,people().map(p=>p.id)]);}
 function choiceFor(row){
  if(!choices.has(row.id)){
   const prior=!row.automatic&&row.status==='detected'&&review?.editor?.history?.find(h=>h.change.stay_id===row.id)?.change;
   const previous=prior?.prior_split?.rows?.length?prior.prior_split:row.split;
   choices.set(row.id,initialChoice({...row,split:previous},review?.tasks||[]));
  }
  return choices.get(row.id);
 }
 function selectedCrew(row){
  if(crewChoice.has(row.id))return crewChoice.get(row.id);
  if(row.missing_crew)return [];
  if(row.crew_ids?.length)return row.crew_ids;
  const stay=state.stays.find(s=>s.id===row.id)||{};
  const available=new Set(people().map(p=>p.id));
  return [...new Set([state.trip.lead_engineer,...(stay.crew_ids||state.trip.engineer_ids||[])])].filter(x=>x&&available.has(x));
 }
 function dirtyRow(row){
  if(!row||!choices.has(row.id)&&!crewChoice.has(row.id)||!review)return false;
  const next=decidePayload(row,choices.get(row.id)||initialChoice(row,review.tasks||[]),crewChoice.get(row.id)||row.crew_ids);
  const base=decidePayload(row,initialChoice(row,review.tasks||[]),row.crew_ids);
  return JSON.stringify(next)!==JSON.stringify(base);
 }
 function editedRow(){return (review?.stays||[]).find(r=>dirtyRow(r))||null;}
 function openRows(){
  const order=new Map(state.stays.map(s=>[s.id,Date.parse(s.stay_from)||0]));
  return (review?.stays||[]).filter(r=>stayState(r)==='open').sort((a,b)=>(order.get(a.id)||0)-(order.get(b.id)||0));
 }
 function nextOpenAfter(sid){
  const rows=openRows().filter(r=>r.id!==sid);
  const from=Date.parse(state.stays.find(s=>s.id===sid)?.stay_from)||0;
  return rows.find(r=>(Date.parse(state.stays.find(s=>s.id===r.id)?.stay_from)||0)>from)||rows[0]||null;
 }
 async function decide(row){
  if(destroyed||saving||reviewBlock||!review?.editable||!review.review_version)return;
  const choice=choiceFor(row);
  const crew=choice.decision==='ignore'?null:selectedCrew(row);
  const error=choiceError(row,choice,review.tasks||[])||(crew&&!crew.length&&(row.missing_crew||crewChoice.has(row.id))?'Укажите, кто был на стоянке.':'');
  if(error){errors.set(row.id,error);render();return;}
  errors.delete(row.id);saving=row.id;render();
  try{
   const {data:saved,error:rpcError,status}=await db.rpc('fin_stay_decide',{p_operation_id:finOperationId('stay'),p_review_version:review.review_version,...decidePayload(row,choice,crew)});
   if(destroyed)return;
   if(rpcError)throw Object.assign(new Error(rpcError.message),rpcError,{status});
   choices.delete(row.id);crewChoice.delete(row.id);
   if(!saved||saved.stay_id!==row.id||!Number.isInteger(saved.trip_revision)){reviewBlock='Сервер не подтвердил сохранение. Обновите сверку и проверьте стоянку.';saving=null;render();return;}
   const fresh=result(await db.from('trip_stays').select('*').eq('trip_id',id).eq('id',row.id).maybeSingle());
   if(fresh){const [norm]=journalStays([fresh]);const i=state.stays.findIndex(s=>s.id===row.id);if(i>=0)state.stays[i]={...state.stays[i],...norm};}
   state.trip.workbench_revision=saved.trip_revision;
   changed?.(id,{__review:reviewSummary()});
   map?.refresh({stays:state.stays});
   await loadReview({saved,nextId:nextOpenAfter(row.id)?.id||null});
  }catch(e){
   if(destroyed)return;
   const parsed=parseFinError(e);
   if(parsed.code==='revision_conflict'||e?.code==='PT409'||e?.code==='40001')reviewBlock='Сверка изменилась. Решение не сохранено. Обновите сверку.';
   else if(e?.status===0||e?.status>=500||/timeout|timed out|failed to fetch|networkerror/i.test(parsed.message))reviewBlock='Сервер не подтвердил сохранение. Обновите сверку и проверьте стоянку.';
   else errors.set(row.id,parsed.message);
   saving=null;render();
  }
 }
 function reviewSummary(){
  const total=state.stays.length,done=state.stays.filter(s=>['approved','rejected'].includes(s.status)).length;
  return {total,confirmed:state.stays.filter(s=>s.status==='approved').length,done,recovery:state.stays.some(s=>s.presence_evidence?.recovery_parts?.length)};
 }

 // ---- выбор ----
 function dayOf(ts){const t=Date.parse(ts);return Number.isFinite(t)?kyivDate(t).slice(0,10):null;}
 function openDay(ts){const k=dayOf(ts);if(!k)return;expanded??=new Set();expanded.add(k);}
 // На компьютере панель стоит под картой: если её не видно, разбор с панелью поднимается к верху.
 function revealPanel(){
  if((win.innerWidth||0)<=760)return;
  const panel=$('[data-gr-panel]'),box=root.getBoundingClientRect(),r=panel?.getBoundingClientRect();
  if(!r||r.top>=box.top&&r.top+Math.min(r.height,240)<=Math.min(box.bottom,win.innerHeight))return;
  $('[data-gr-work]')?.scrollIntoView?.({block:'start',behavior:'smooth'});
 }
 function selectStay(sid,{scroll=true}={}){
  if(editor||!sid)return;
  if(sid!==sel.id)reviewNotice='';
  sel={kind:'stay',id:sid,leg:null,focus:''};sheet=true;
  const stay=state.stays.find(s=>s.id===sid);if(stay)openDay(stay.stay_from);
  ctx.onNavigate?.({tripId:id,stopId:sid});
  map?.clearRoad();render();map?.select(sid,{zoom:mapDocked()});
  if(scroll)$(`[data-gr-body] [data-gr-stay="${cssEsc(sid)}"]`)?.scrollIntoView?.({block:'nearest',behavior:'smooth'});
  revealPanel();
 }
 function selectRoad(rid,leg=null){
  if(editor||!review)return;
  const item=feed.find(x=>x.id===rid);if(!item)return;
  const legs=editLegs(track,review).filter(l=>item.legs.includes(l.index));
  sel={kind:'road',id:item.id,leg:leg??(legs.find(l=>l.pending)||legs[0])?.index??null,focus:''};sheet=true;reviewNotice='';
  openDay(item.from);ctx.onNavigate?.({tripId:id,roadId:item.id});render();
  const chosen=legs.find(l=>l.index===sel.leg);map?.select(null);
  map?.focusRoad(chosen?[chosen.s]:segmentsIn(item));
  revealPanel();
 }
 function segmentsIn(item){const segs=track?.data?.segments||track?.segments||[];return segs.filter(s=>Date.parse(s.toTs)>item.start&&Date.parse(s.fromTs)<item.end);}
 function selectTrip(focus=''){if(editor)return;sel={kind:'trip',id:'trip',leg:null,focus};sheet=true;render();revealPanel();}
 function closePanel(){if(editor)return;sel={kind:null,id:null,leg:null,focus:''};sheet=false;map?.clearRoad();map?.select(null);render();map?.fit();}
 function step(delta){
  if(sel.kind==='stay'){const order=state.stays.slice().sort((a,b)=>Date.parse(a.stay_from)-Date.parse(b.stay_from));const i=order.findIndex(s=>s.id===sel.id);if(order[i+delta])selectStay(order[i+delta].id);}
  else if(sel.kind==='road'){const order=feed.filter(x=>x.kind==='road'&&x.legs?.length);const i=order.findIndex(x=>x.id===sel.id);if(order[i+delta])selectRoad(order[i+delta].id);}
 }
 function segmentClick(seg){
  if(!review)return;
  const all=editLegs(track,review);
  const leg=seg?all.find(l=>l.s===seg):all.find(l=>l.pending)||all[0];
  if(!leg){if(seg===null){reviewNotice='Участок подтверждён GPS. Дороги для правки нет.';render();}return;}
  const item=feed.find(x=>x.legs?.includes(leg.index));
  if(item)selectRoad(item.id,leg.index);
 }

 // ---- правка GPS ----
 async function refreshEdited(saved){
  const [snap,stored,financial]=await Promise.all([readRecordSnapshot(db,id),db.from('trip_tracks').select('data,km,updated_at').eq('trip_id',id).maybeSingle(),db.rpc('fin_gps_review_view',{p_trip_id:id})]);
  if(destroyed)throw Error('Запись закрыта.');
  if(stored.error||financial.error||!stored.data?.data||!financial.data)throw Error('Не удалось перечитать GPS-запись.');
  if(snap.trip.workbench_revision!==financial.data.trip.workbench_revision||(saved&&saved.trip_revision!==snap.trip.workbench_revision))throw Object.assign(Error('Выезд изменился.'),{code:'PT409'});
  const target=track?.data||track;const next=stored.data.data;
  if(!target||!Array.isArray(next.segments))throw Error('Обновите трек.');
  Object.assign(target,next);if(track?.data)track.km=next.km;
  Object.assign(state.trip,snap.trip);state.stays.splice(0,state.stays.length,...snap.stays);
  ++reviewLoad;review=financial.data;
  const summary=saved?.summary;
  if(summary?.stay_id){
   const row=reviewRow(summary.stay_id),old=choices.get(summary.stay_id);
   if(row){
    const fresh=initialChoice({...row,split:summary.prior_split||row.split},review.tasks);
    const touched=new Set(summary.parts.map(p=>p.key));
    const picks=row.recovery_parts.map((p,i)=>touched.has(p.key)?{recovery:'full',partial:p.minutes}:(old||fresh).intervals?.[i]||fresh.intervals?.[i]);
    if(picks.length===1)Object.assign(fresh,picks[0]);else fresh.intervals=picks;
    if(old)Object.assign(fresh,{decision:old.decision,task:old.task,split:old.split});
    choices.set(row.id,fresh);errors.delete(row.id);
   }
  }
  reviewBlock='';
  reviewNotice=saved?(summary?.stay_id?'Время исправлено. Подтвердите часы стоянки.':'Дорога обновлена. Решения по стоянкам сохранены.'):'Сверка обновлена. Проверьте черновик.';
  ctx.onTrackEdit?.(recordedTrip(state.trip),target);
  changed?.(id,{__period:state.trip.period,fact_km:state.trip.fact_km,fact_km_source:state.trip.fact_km_source,__review:reviewSummary()});
  map?.refresh({track,stays:state.stays});render();void loadExtras();
  return {review,stays:state.stays,trip:state.trip,track,legs:editLegs(track,review)};
 }
 function openEditor({sid=null,road=null,chosen=null,origin=null}){
  if(!review||review.reader||editor||saving||reviewBlock||destroyed)return;
  const all=editLegs(track,review);
  const linked=(stay,leg)=>stay?.presence_evidence?.recovery_parts?.some(p=>sameGap(p,leg?.s));
  const stop=state.stays.find(s=>s.id===sid);
  const legs=sid?all.filter(l=>linked(stop,l)):road?all.filter(l=>road.legs.includes(l.index)):all;
  const leg=legs.find(l=>l.index===chosen?.index)||legs.find(l=>l.pending)||legs[0];
  if(!leg&&!stop){reviewNotice='В этом интервале нет достройки. Измеренный GPS-путь защищён.';render();return;}
  road=road||(!sid&&leg?feed.find(x=>x.legs?.includes(leg.index)):null);
  const stay=stop||state.stays.find(s=>linked(s,leg));
  const name=stay?stopTitle(stay,jobs,state.stays.indexOf(stay)):'';
  const title=road&&leg?'Участок дороги '+kyivClock(leg.s.fromTs)+'–'+kyivClock(leg.s.toTs):name||'Участок дороги';
  if(sid)sel={kind:'stay',id:sid,leg:null,focus:''};else if(road)sel={kind:'road',id:road.id,leg:leg?.index??null,focus:''};
  const wide=(win.innerWidth||0)>760;
  if(wide){sheet=false;render();}
  const host=wide?$('[data-gr-panel] [data-gr-editor-host]'):null;
  if(host)homeMap();
  const mapDock=host?$('[data-gr-map]'):null;
  const rate=preview?.fact_cost?.km!=null&&Number(preview.fact_km)>0?Number(preview.fact_cost.km)/Number(preview.fact_km):null;
  map?.destroy();map=null;
  editor=openGpsEditor({root,host,mapDock,trip:state.trip,track,stay:stay?globalThis.structuredClone(stay):null,legs,leg,review,fin:{db,route:ctx.routeEdit},
   title,stopName:name,pane:sid?'stop':'road',readonly:!review.editable||!canEditTrip()&&!manager()||review.settled,leaflet:ctx.leaflet,makeBase:ctx.makeTrackBase,rate,currency:currency,
   switchLeg:next=>openEditor({sid,road,chosen:next}),
   onConflict:()=>refreshEdited(),
   onSaved:async saved=>{if(destroyed)return;try{await refreshEdited(saved);}catch{reviewBlock='Правка записана. Обновите сверку для просмотра.';render();}},
   onClose:()=>{
    editor=null;if(destroyed)return;
    mountMap();render();
    const target=origin?.isConnected?origin:$(sid?'[data-gr-panel] [data-gr-action="bounds"]':'[data-gr-panel] [data-gr-edit-road]');
    target?.focus({preventScroll:true});
   }});
  if(host)editor.anchor='[data-gr-panel] [data-gr-editor-host]';
  render();
 }

 // ---- выезд целиком и приёмка ----
 async function applyTripDraft(){
  if(tripBusy)return;tripBusy=true;tripError='';render();
  try{await loadExtras();if(!preview)throw Error('Не удалось пересчитать выезд.');}
  catch(e){tripError=e.message;}
  finally{tripBusy=false;render();}
 }
 function managerChanges(calc){
  const out=[];
  for(const row of review?.stays||[]){
   if(row.automatic||!['approved','rejected'].includes(row.status))continue;
   const n=calc.numbers.get(row.id),st=calc.states.get(row.id);
   const hours=(row.split?.rows||[]).map(r=>{const t=review.tasks.find(x=>x.task_id===r.task_id);return (taskNo(t)||'задание')+' · '+durationText((Number(r.hours)||0)*60);}).join(', ');
   out.push({what:'Стоянка '+n,text:st==='ignored'?'не учтена':st==='zero'?'в задании с 0 ч':'в '+hours});
  }
  for(const t of calc.confirmed)out.push({what:taskNo(t.task)||taskName(t.task),text:'принят без часов'});
  if(tripDraft.ret)out.push({what:'Возврат',text:tripDraft.ret.replace('T',' ')+' вручную'});
  if(tripDraft.nights!=null)out.push({what:'Ночи',text:String(tripDraft.nights)});
  return out;
 }
 async function startAccept({next=false}={}){
  if(accepting||editor?.isDirty?.())return;
  const edited=editedRow();
  if(edited){errors.set(edited.id,'Сохраните решение или отмените правку перед приёмкой.');selectStay(edited.id);return;}
  if(!preview){await loadExtras();if(!preview){setMessage('Не удалось получить расчёт выезда для приёмки. Повторите.',true);return;}}
  if(preview.mileage_state==='missing'){
   if(!ctx.settleMileage||!await ctx.settleMileage(id))return;
   await loadExtras();if(preview?.mileage_state==='missing')return;
  }
  const calc=recordCalc({review,stays:state.stays,plan,preview,zeroConfirmed:zero});
  const missing=calc.zero;
  if(missing.length){setMessage('Подтвердите задания без часов: '+missing.map(t=>taskNo(t.task)||taskName(t.task)).join(', ')+'.',true);$('[data-gr-zero]')?.focus();return;}
  const changes=managerChanges(calc);
  if(!changes.length)return accept({next});
  openAcceptDialog({calc,changes,next});
 }
 function openAcceptDialog({calc,changes,next}){
  const dialog=doc.createElement('dialog');dialog.className='gra';dialog.setAttribute('aria-labelledby','graTitle');
  const paint=(error='',busy=false)=>{dialog.innerHTML=acceptDialogHTML({number:tripNumber,changes,total:calc.total.minutes,personHours:calc.total.personHours,
   kmValue:preview.fact_km??review.trip.fact_km,cost:preview.fact_cost?.total,currency:currency,next:next||!!queueNext(),error,busy});};
  paint();doc.body.append(dialog);dialog.showModal?.();
  const close=()=>{dialog.close?.();dialog.remove();};
  dialog.oncancel=e=>{e.preventDefault();if(!accepting)close();};
  dialog.onclick=async e=>{
   const k=e.target.closest('[data-gra]')?.dataset.gra;if(!k)return;
   if(k==='close'){if(!accepting)close();return;}
   paint('',true);
   const ok=await accept({next:k==='accept-next',dialog:true});
   if(ok)close();else paint(accepting?'':message.textContent||'Не удалось принять выезд.');
  };
 }
 async function accept({next=false}={}){
  if(accepting)return false;accepting=true;render();
  try{
   const args={p_operation_id:finOperationId('trip-accept'),p_trip_id:id,p_fact_nights:Number(preview.fact_nights??preview.default_nights??0),
    p_zero_tasks_confirmed:[...zero],p_review_version:preview.review_version,...(tripDraft.ret?{p_return_local:tripDraft.ret}:{})};
   const {error}=await db.rpc('fin_trip_accept',args);
   if(error)throw error;
   await ctx.afterTripAccepted?.(id);
   changed?.(id,{__status:'done',__review:{...reviewSummary(),done:state.stays.length}});
   const target=next?queueNext():null;
   if(target&&queue?.open){await queue.open(target);return true;}
   await remount?.('',{toast:'accepted'});
   return true;
  }catch(e){setMessage(parseFinError(e).message||e.message,true);return false;}
  finally{accepting=false;if(!destroyed)render();}
 }
 function queueIds(){try{return queue?.ids?.()||[];}catch{return [];}}
 function queueNext(){const ids=queueIds().filter(x=>x!==id);if(!ids.length)return null;const all=queueIds(),i=all.indexOf(id);return i>=0?all[i+1]||null:ids[0];}
 function showToast(text,action=null){
  const box=$('[data-gr-toast]');clearTimeout(toastTimer);
  box.innerHTML=`<span>${esc(text)}</span>${action?`<button type="button" class="btn sm" data-gr-toast-action>${esc(action.label)}</button>`:''}`;box.hidden=false;
  if(action)box.querySelector('[data-gr-toast-action]').onclick=()=>{box.hidden=true;action.run();};
 }

 // ---- посещение без GPS, «работ не было», достройка, координата ----
 const candidateJobs=()=>jobs.filter(j=>state.jobIds.includes(j.id)).map(j=>({id:j.id,label:requestLabel(j)+' · '+(j.clients?.name||j.client_name||j.title||'')}));
 function openVisit(draft=null){
  if(!canEditTrip()||!candidateJobs().length)return;
  const dialog=doc.createElement('dialog');dialog.className='gra';dialog.setAttribute('aria-labelledby','grvTitle');
  let values=draft?{job:draft.job_id,crew:draft.crew_ids||[]}:{job:candidateJobs()[0]?.id,crew:state.trip.engineer_ids||[]},operation=crypto.randomUUID(),busy=false;
  const list=people().length?people():(ctx.people?.()||[]).filter(p=>p.role==='engineer');
  const paint=(error='')=>{dialog.innerHTML=manualVisitHTML({jobs:candidateJobs(),people:list,values,draft,error,busy});};
  paint();doc.body.append(dialog);dialog.showModal?.();
  const close=()=>{dialog.close?.();dialog.remove();};
  dialog.oncancel=e=>{e.preventDefault();if(!busy)close();};
  dialog.onclick=e=>{if(e.target.closest('[data-grv="close"]')&&!busy)close();};
  dialog.onsubmit=async e=>{
   e.preventDefault();if(busy)return;
   const form=dialog.querySelector('form'),fd=new win.FormData(form);
   const next={job:fd.get('job'),crew:fd.getAll('crew'),from:fd.get('from'),to:fd.get('to'),reason:fd.get('reason')};
   if(!draft&&JSON.stringify(next)!==JSON.stringify(values))operation=crypto.randomUUID();
   values=next;
   if(!values.crew.length){paint('Отметьте, кто был на объекте.');return;}
   busy=true;paint();
   try{
    const args={p_trip:id,p_expected:state.trip.workbench_revision,p_job:values.job,p_crew:values.crew};
    const answer=draft?await db.rpc('gps_manual_visit_draft_confirm',{...args,p_draft:draft.id,p_draft_revision:draft.revision})
     :await db.rpc('gps_record_manual_visit',{...args,p_operation:operation,p_from:values.from,p_to:values.to,p_reason:values.reason});
    if(answer.error)throw answer.error;
    await ctx.afterManualVisit?.(state.trip,answer.data);
    close();await remount?.(draft?'Посещение без GPS подтверждено. Решите его, как стоянку.':'Посещение без GPS добавлено. Решите его, как стоянку.');
   }catch(error){busy=false;paint(error.message);}
  };
 }
 async function toggleNoWork(){
  if(!canEditTrip()||!ctx.prompt)return;
  if(editedRow()){setMessage('Сначала сохраните или отмените решение по стоянке.',true);return;}
  const answer=await ctx.prompt(noWork?'Отменить отметку «работ не было»':'Подтвердить, что работ не было',[{key:'reason',label:'Основание',type:'textarea',required:true}],{okText:'Подтвердить'});
  if(!answer||destroyed)return;
  try{
   const r=await db.rpc('trip_gps_no_work_save',{p_trip:id,p_expected:state.trip.workbench_revision,p_reason:answer.reason,p_confirmed:!noWork});
   if(r.error)throw r.error;
   changed?.(id,{__review:reviewSummary()});
   await remount?.(noWork?'Отметка снята.':'Отсутствие работ подтверждено.');
  }catch(error){setMessage(error.message,true);}
 }
 async function rebuild(){
  if(!canEditTrip()||buildState==='building')return;
  if(editedRow()||editor?.isDirty?.()){setMessage('Сохраните решение или черновик перед повторной проверкой трека.',true);return;}
  setMessage('Проверяем GPS и восстанавливаем участки дороги…');
  try{const text=await ctx.rebuild(id);changed?.(id,{__review:reviewSummary()});await remount?.(text||'Трек проверен. Результат можно поправить на графике.');}
  catch(e){setMessage('Не удалось проверить трек: '+e.message,true);}
 }
 async function stayAction(action,stay){
  try{
   if(action==='pin'&&!await ctx.confirm('Записать координату стоянки в карточку объекта?',{okText:'Записать'}))return;
   const job=action==='attach'?$('[data-gr-attach-job]')?.value||null:null;
   const answer=await db.rpc(action==='pin'?'stay_pin_point':'stay_attach',action==='pin'?{p_stay:stay.id}:{p_stay:stay.id,p_job:job});
   if(answer.error)throw answer.error;
   const reasons={too_far:'Объект слишком далеко: сдвинуть можно не больше чем на 1 км.',no_job:'Сначала выберите заявку.',foreign_job:'Эта заявка не входит в выезд.',already_approved:'Стоянка уже решена.'};
   if(reasons[answer.data])throw Error(reasons[answer.data]);
   await remount?.(action==='pin'?'Координата объекта обновлена.':'Стоянка отнесена к заявке.');
  }catch(error){setMessage(error.message,true);}
 }

 // ---- автоматическая проверка трека после завершения ----
 let buildTimer=null,buildState=null,buildErrors=0;
 async function followBuild(){
  if(destroyed)return;
  let response;try{response=await db.rpc('trip_gps_build_status',{p_trip:id});}catch{response=null;}
  if(destroyed)return;
  if(!response||response.error){if(++buildErrors<4)buildTimer=win.setTimeout(followBuild,5000);return;}
  buildErrors=0;buildState=response.data;if(!buildState)return;render();
  if(buildState==='saved'||buildState==='skipped'){
   if(editedRow()||editor){setMessage('GPS обновлён · сохраните черновик и обновите запись.');return;}
   await remount?.(buildState==='saved'?'Трек достроен автоматически.':'Данные выезда обновлены.');return;
  }
  if(['building','waiting_gps','retrying'].includes(buildState))buildTimer=win.setTimeout(followBuild,buildState==='building'?2500:15000);
 }

 // ---- карта ----
 function objects(){
  return jobs.filter(j=>state.jobIds.includes(j.id)).map(j=>({lat:j.clients?.lat??j.lat,lng:j.clients?.lng??j.lng,label:(jobCode(j)!=='—'?jobCode(j)+' · ':'')+(j.clients?.name||j.client_name||'Объект')}));
 }
 function mountMap(){
  map?.destroy();
  const calc=review?recordCalc({review,stays:state.stays,plan,preview,zeroConfirmed:zero}):null;
  map=mountRecordMap($('[data-gr-map]'),{track,stays:state.stays,numbers:calc?.numbers||stayNumbers(state.stays),states:calc?.states||new Map(),objects:objects(),depot:plan?.depot,
   leaflet:ctx.leaflet?.(),makeBase:ctx.makeTrackBase,onStay:sid=>selectStay(sid),onRoad:seg=>segmentClick(seg)});
  if(sel.kind==='stay')map.select(sel.id);
 }
 function openFullMap(){
  const dialog=doc.createElement('dialog');dialog.className='gra grm-dialog';dialog.setAttribute('aria-label','Карта выезда');
  dialog.innerHTML=`<header class="gra-head"><h2>Карта выезда · ${esc(tripNumber)}</h2><button type="button" class="btn gr-icon" data-grm-close aria-label="Закрыть карту">×</button></header><div class="grm-full" data-grm-full></div>`;
  doc.body.append(dialog);dialog.showModal?.();
  const calc=review?recordCalc({review,stays:state.stays,plan,preview,zeroConfirmed:zero}):null;
  const full=mountRecordMap(dialog.querySelector('[data-grm-full]'),{track,stays:state.stays,numbers:calc?.numbers||stayNumbers(state.stays),states:calc?.states||new Map(),
   objects:objects(),depot:plan?.depot,leaflet:ctx.leaflet?.(),makeBase:ctx.makeTrackBase,
   onStay:sid=>{close();selectStay(sid);},onRoad:seg=>{close();segmentClick(seg);}});
  if(sel.kind==='stay')full.select(sel.id);
  const close=()=>{full.destroy();dialog.close?.();dialog.remove();};
  dialog.querySelector('[data-grm-close]').onclick=close;dialog.oncancel=e=>{e.preventDefault();close();};
 }

 // ---- отрисовка ----
 function decidedPairs(row,st){
  const tasks=review?.tasks||[];
  const label=(row?.split?.rows||[]).map(r=>{const t=tasks.find(x=>x.task_id===r.task_id);return 'в '+(taskNo(t)||'задании')+' · '+durationText((Number(r.hours)||0)*60);}).join(', ');
  const who=row?.automatic?'система, авторасчёт':row&&['approved','rejected'].includes(row.status)?'менеджер':'—';
  if(st==='open')return [['Решение',row?.missing_crew?'укажите, кто был на стоянке':'нужно решение'],['Почему',row?.job_id?'система не уверена в задании или достройке':'стоянка без заявки']];
  if(st==='proposed')return [['Решение','система учтёт '+label+' при приёмке'],['Кто','система, авторасчёт']];
  if(st==='ignored')return [['Решение','не учитывается'],['Кто',row?.automatic?'система: стоянка вне объекта заявки':who]];
  if(st==='zero')return [['Решение','в задании с 0 ч'],['Кто',who]];
  return [['Решение',label||'учтена'],['Кто',who]];
 }
 function stayMenu(stay,row,st){
  const items=[];
  if(manager()&&!review.settled&&review.editable&&row?.recovery_parts?.length)items.push(['bounds','Изменить границы и время']);
  items.push(['show','Показать на карте']);
  if((canEditTrip()||ctx.role()==='engineer')&&stay.lat!=null&&row?.job_id)items.push(['pin','Записать координату в объект']);
  if(!manager()&&ctx.role()==='engineer'&&st==='open')items.push(['attach','Отнести к заявке']);
  return menuHTML(items.map(([key,label])=>({key,label})),{cls:'gr-stay-menu'})+`
   ${items.some(([k])=>k==='attach')?`<label class="gr-field">Заявка<select data-gr-attach-job>${candidateJobs().map(j=>`<option value="${esc(j.id)}">${esc(j.label)}</option>`).join('')}</select></label>`:''}`;
 }
 // Карта записи: на компьютере открытая стоянка или участок дороги держит карту у себя в панели,
 // карточка «Карта выезда» на это время скрыта (макет GpsAudit, состояния 3 и 4). Правка GPS
 // и телефон оставляют карту в карточке.
 function homeMap(){
  const host=$('[data-gr-map]'),card=$('.gr-map-card');if(!host||!card)return;
  card.hidden=false;
  if(host.parentNode!==card){card.querySelector('.gr-map-legend').before(host);map?.resize();}
 }
 function dockMap(){
  const slot=!editor&&(win.innerWidth||0)>760?$('[data-gr-panel] [data-gr-panel-map]'):null,host=$('[data-gr-map]');
  if(!slot||!host)return homeMap();
  slot.hidden=false;slot.prepend(host);$('.gr-map-card').hidden=true;map?.resize();
 }
 const mapDocked=()=>!!$('[data-gr-panel] [data-gr-map]');
 function renderPanel(calc,roads){
  const panel=$('[data-gr-panel]');
  homeMap();
  const stay=sel.kind==='stay'?state.stays.find(s=>s.id===sel.id):null;
  const item=sel.kind==='road'?feed.find(x=>x.id===sel.id):null;
  const active=!!(stay||item||sel.kind==='trip');
  const editing=!!editor?.anchor;
  panel.classList.toggle('is-editing',editing);panel.classList.toggle('is-active',active);
  const asSheet=active&&sheet&&!reviewBlock;
  panel.classList.toggle('is-sheet',asSheet);$('[data-gr-scrim]').hidden=!asSheet;
  if(stay){
   const row=reviewRow(stay.id),st=calc.states.get(stay.id)||'open';
   const choice=row?choiceFor(row):null,dirty=dirtyRow(row);
   const canDecide=!!row&&manager()&&review.editable&&!review.settled;
   const form=canDecide?stayFormHTML({row,choice,tasks:review.tasks||[],people:people(),crew:selectedCrew(row),error:reviewBlock||errors.get(stay.id)||'',
    saving:saving===stay.id,blocked:!!reviewBlock||!!saving,dirty,automatic:row.automatic}):'';
   panel.innerHTML=stayPanelHTML({stay,row,n:calc.numbers.get(stay.id)||state.stays.indexOf(stay)+1,state:st,where:stopTitle(stay,jobs,state.stays.indexOf(stay)),
    decided:decidedPairs(row,st),form:form+stayMenu(stay,row,st),impact:dirty?choiceImpact({row,choice,calc}):null,dirty,editing});
  }else if(item){
   const kind=roadKind(item,roads),leg=kind.pieces.find(l=>l.index===sel.leg)||kind.pieces[0];
   const rate=preview?.fact_cost?.km!=null&&Number(preview.fact_km)>0?Number(preview.fact_cost.km)/Number(preview.fact_km):null;
   panel.innerHTML=roadPanelHTML({item,info:leg?roadInfo(leg):null,label:kind.label,kind:kind.kind,pieces:kind.pieces,legIndex:leg?.index,rate,currency:currency,
    canEdit:manager()&&review.editable&&!review.settled,editing});
  }else if(sel.kind==='trip'){
   panel.innerHTML=tripPanelHTML({preview,review,returnDraft:tripDraft.ret,nightsDraft:tripDraft.nights,error:tripError,busy:tripBusy,admin,currency:currency,focus:sel.focus});
  }else panel.innerHTML=emptyPanelHTML();
  dockMap();
 }
 function topMenu(){
  const items=[];
  if(manager()&&!review?.settled&&review?.editable)items.push({key:'trip',label:'Выезд целиком: возврат и ночи'});
  if(canEditTrip()&&candidateJobs().length&&['in_progress','finished','done'].includes(state.trip.status)&&!review?.settled)items.push({key:'visit',label:'Посещение без GPS'});
  if(canEditTrip()&&['finished','done'].includes(state.trip.status)&&!review?.settled&&(noWork||!state.stays.some(s=>s.status==='approved')))items.push({key:'no-work',label:noWork?'Отменить «работ не было»':'Работ не было'});
  if(canEditTrip()&&ctx.rebuild&&!review?.settled)items.push({key:'rebuild',label:'Повторить достройку GPS',disabled:buildState==='building'});
  if(admin&&review?.settled&&ctx.reopenTrip)items.push({key:'reopen',label:'Вернуть на проверку'});
  if(review?.settled)items.push({key:'print',label:'Скачать PDF'});
  items.push({key:'map',label:'Открыть карту выезда'});
  return items;
 }
 function render(){
  if(destroyed)return;
  const trip=state.trip,status=buildState&&['building','waiting_gps','retrying'].includes(buildState)?['Достраиваем GPS…','neutral']:STATUS[review?.settled?'done':trip.status]||['GPS-запись','neutral'];
  const ids=queueIds(),qi=ids.indexOf(id);
  $('[data-gr-top]').innerHTML=topHTML({number,status:status[0],tone:status[1],
   meta:[vehicle?.name||vehicle?.model,vehicle?.plate,intervalText(trip.started_at,trip.finished_at),people().find(p=>p.id===trip.lead_engineer)?.full_name].filter(Boolean).join(' · '),
   trip:{href:'#/trip/'+encodeURIComponent(id),label:tripLabel(trip,id)},
   queue:ids.length?{label:trip.status==='finished'&&!review?.settled?'К приёмке':'Запись',index:qi>=0?qi+1:0,total:ids.length,prev:qi>0||qi<0&&ids.length>0,next:qi<ids.length-1}:{label:review?.settled?'Принятые':'Запись',total:0},
   menu:topMenu()});
  if(!review){
   $('[data-gr-head]').innerHTML=`<div class="gr-head-main"><div class="gr-status is-neutral" data-gr-banner><span class="gr-status-icon" aria-hidden="true">i</span><div class="gr-status-body"><h2>${reviewError?'Сверка не загрузилась':'Загружаем сверку…'}</h2>${reviewError?`<p>${esc(reviewError)}</p>`:''}</div></div></div>
    <div class="gr-cta" data-gr-cta>${reviewError?'<button type="button" class="btn" data-gr-retry>Повторить загрузку</button>':''}</div>`;
   $('[data-gr-calc]').hidden=true;$('[data-gr-body]').innerHTML='';$('[data-gr-panel]').innerHTML='';
   bind();return;
  }
  feed=buildReviewFeed({trip,track,stays:state.stays,name:(s,i)=>stopTitle(s,jobs,i)});
  const roads=editLegs(track,review);
  const calc=recordCalc({review,stays:state.stays,plan,preview:review.settled?null:preview,zeroConfirmed:zero});
  const flagged=review.editor?.ready===false?null:roads.find(l=>l.pending);
  const issue=review.editor?.issues?.[0];
  const editing=!!editor?.isDirty?.();
  const head=review.reader?{tone:'neutral',title:review.settled?'Выезд принят':'Только просмотр',text:review.settled?'Решения приняты менеджером выезда.':'Стоянки решает менеджер выезда. Здесь видно, что записал GPS и как сейчас разобраны стоянки.',primary:null}
   :recordHeader({review,calc,block:reviewBlock,issue,flaggedRoad:!!flagged,edited:editedRow()||(editing?{id:'road'}:null),editable:admin,canReopen:admin&&!!ctx.reopenTrip});
  if(!admin&&!review.reader&&head.primary?.key==='fin-accept'){head.primary=null;head.reason='Принимает администратор';}
  if(editing&&head.primary?.key==='fin-accept')head.reason='Сначала сохраните решение или отмените правку';
  if(review.settled&&admin)head.primary={key:'plan-fact',label:'План-факт выезда →',secondary:true};
  // Пока в панели несохранённое решение, главная команда страницы — «Сохранить решение».
  if(head.primary&&(editedRow()||editor))head.primary={...head.primary,secondary:true};
  const secondary=[];
  if(head.primary?.key==='fin-accept'&&queueNext())secondary.push({key:'fin-accept-next',label:'Принять и открыть следующий →'});
  if(review.settled)secondary.push({key:'print',label:'Скачать PDF'});
  const recs=review.reader?[]:recordRecommendations({review,stays:state.stays,calc,depot:plan?.depot}).filter(r=>!recsHidden.has(r.key));
  if(!recs.length)recsOpen=false;
  $('[data-gr-head]').innerHTML=headHTML({head,calc,recs,recsOpen,notice:reviewBlock?'':reviewNotice,editable:manager()&&!review.settled,busy:!!saving||accepting,
   canConfirm:admin&&!review.settled&&!calc.open.length,secondary});
  $('[data-gr-foot]').innerHTML=head.primary?$('[data-gr-cta]').innerHTML:'';
  const calcEl=$('[data-gr-calc]');calcEl.hidden=!!review.reader;
  if(!review.reader){
   const t=track?.data||track;
   calcEl.innerHTML=calcHTML({calc,review,preview,amounts:routeAmounts(track),quality:t?.presence?.quality,currency:currency,line:Number(t?.lineKm)||0,money:admin,canEdit:admin&&!review.settled&&review.editable})
    .replace('так будет записано при приёмке',review.settled?'так записано при приёмке':'так будет записано при приёмке');
  }
  const counts=review.counts||{total:0};
  $('[data-gr-days-sub]').textContent=review.settled?'только просмотр':counts.open?'для спорных случаев':'';
  $('[data-gr-map-sub]').textContent=kmText(routeAmounts(track).total)+' · '+counts.total+' '+plural(counts.total,'стоянка','стоянки','стоянок');
  root.querySelectorAll('[data-gr-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.grView===view)));
  const visitButton=$('[data-gr-action="visit"]');visitButton.hidden=!topMenu().some(m=>m.key==='visit');
  if(view==='graph'){
   const days=recordDays({trip,stays:state.stays,feed,review,calc,legs:roads});
   if(!expanded)expanded=new Set(days.length<=2?days.map(d=>d.key):days.filter(d=>d.open).map(d=>d.key));
   $('[data-gr-body]').innerHTML=daysHTML({days,expanded,activeStay:sel.kind==='stay'?sel.id:null,activeRoad:sel.kind==='road'?sel.id:null});
  }else{
   const rows=recordRows({feed,legs:roads,review,calc,stays:state.stays,title:s=>stopTitle(s,jobs,state.stays.indexOf(s))});
   $('[data-gr-body]').innerHTML=listHTML({rows,show:listShow,filter:listFilter,activeStay:sel.kind==='stay'?sel.id:null,activeRoad:sel.kind==='road'?sel.id:null});
  }
  renderPanel(calc,roads);
  if(editor?.element&&editor.anchor){const host=$(editor.anchor);if(host&&editor.element.parentNode!==host)host.append(editor.element);}
  $('[data-gr-work]').classList.toggle('is-editing',!!editor?.anchor);
  root.classList.toggle('is-editing',!!editor?.anchor);
  $('[data-gr-more]').innerHTML=moreHTML({history,historyState,summary:dataSummary(),raw:rawRows(),
   drafts:drafts.map(d=>({...d,label:candidateJobs().find(j=>j.id===d.job_id)?.label||'Заявка'})),canConfirm:canEditTrip()&&!review.settled,
   supplements,noWork,canNoWork:false,sourceChoices});
  const fold=$('[data-gr-history-fold]');if(fold&&historyState!=='idle')fold.open=true;
  bind();
 }
 function dataSummary(){
  const a=routeAmounts(track);
  return [['Техника',vehicle?.plate||vehicle?.name||vehicle?.model||'—'],['Период',intervalText(state.trip.started_at,state.trip.finished_at)],
   ...(state.trip.period?.recorded_at&&Date.parse(state.trip.period.recorded_at)!==Date.parse(state.trip.finished_at)?[['Запись закрыта',stamp(state.trip.period.recorded_at)]]:[]),
   ['Источник',vehicle?.wialon_id?'Wialon · '+vehicle.wialon_id:'GPS приложения'],['Пробег','GPS '+kmText(a.gps)+' · достроено '+kmText(a.restored)+' · всего '+kmText(a.total)],
   ['Стоянки',state.stays.filter(s=>s.status==='approved').length+' из '+state.stays.length+' подтверждено']];
 }
 function rawRows(){return (track?.data?.segments||track?.segments||[]).slice(0,50).map(s=>({kind:s.kind==='track'?'GPS':s.kind==='road'?'Достроено':s.kind==='line'?'По прямой':s.kind,when:stamp(s.fromTs)+'–'+kyivClock(s.toTs),km:kmText(s.km)}));}

 // ---- события ----
 function closeMenus(){root.querySelectorAll('[data-gr-menu-toggle][aria-expanded="true"]').forEach(b=>{b.setAttribute('aria-expanded','false');b.nextElementSibling.hidden=true;});}
 const outside=e=>{if(!e.target.closest?.('.gr-menu'))closeMenus();};
 const escape=e=>{if(e.key!=='Escape')return;const open=root.querySelector('[data-gr-menu-toggle][aria-expanded="true"]');if(open){closeMenus();open.focus();}};
 doc.addEventListener('click',outside,true);doc.addEventListener('keydown',escape);
 function bind(){
  const on=(selector,fn,ev='onclick')=>root.querySelectorAll(selector).forEach(el=>{el[ev]=e=>fn(el,e);});
  on('[data-ut-back]',()=>back?.());
  on('[data-gr-retry]',()=>{reviewError='';render();void loadReview();});
  on('[data-gr-queue]',el=>{const ids=queueIds(),i=ids.indexOf(id),target=ids[i<0?0:i+Number(el.dataset.grQueue)];if(target&&queue?.open)void leaveThen(()=>queue.open(target));});
  on('[data-gr-open-trip]',(el,e)=>{e.preventDefault();ctx.openTrip?.(id);});
  on('[data-gr-menu-toggle]',el=>{const open=el.getAttribute('aria-expanded')!=='true';closeMenus();el.setAttribute('aria-expanded',String(open));el.nextElementSibling.hidden=!open;if(open)el.nextElementSibling.querySelector('button:not(:disabled)')?.focus();});
  on('[data-gr-action]',el=>{closeMenus();void action(el.dataset.grAction);});
  on('[data-gr-view]',el=>{if(editor||el.dataset.grView===view)return;view=el.dataset.grView;render();});
  on('[data-gr-show]',el=>{const k=el.dataset.grShow;if(listShow.has(k))listShow.delete(k);else listShow.add(k);listFilter='all';render();});
  on('[data-gr-filter]',el=>{listFilter=el.dataset.grFilter;render();});
  on('[data-gr-day-toggle]',el=>{const k=el.dataset.grDayToggle;expanded??=new Set();if(expanded.has(k))expanded.delete(k);else expanded.add(k);render();});
  on('[data-gr-stay]',el=>selectStay(el.dataset.grStay));
  on('[data-gr-road]',el=>selectRoad(el.dataset.grRoad));
  on('[data-gr-leg]',el=>selectRoad(sel.id,Number(el.dataset.grLeg)));
  on('[data-gr-zero]',el=>{if(el.checked)zero.add(el.dataset.grZero);else zero.delete(el.dataset.grZero);render();},'onchange');
  on('[data-gr-recs-toggle]',()=>{recsOpen=!recsOpen;render();});
  on('[data-gr-rec-open]',el=>selectStay(el.dataset.grRecOpen));
  on('[data-gr-rec-hide]',el=>{recsHidden.add(el.dataset.grRecHide);render();});
  on('[data-gr-close],[data-gr-scrim]',()=>closePanel());
  on('[data-gr-step]',el=>step(Number(el.dataset.grStep)));
  on('[data-gr-map-open]',()=>openFullMap());
  on('.gr-map-card [data-gr-map]',()=>{if((win.innerWidth||0)<=760)openFullMap();});
  on('[data-gr-trip]',el=>selectTrip(el.dataset.grTrip));
  on('[data-gr-edit-road]',(el,e)=>{if(e?.detail>1)return;const road=feed.find(x=>x.id===sel.id);const leg=road&&editLegs(track,review).find(l=>l.index===sel.leg);if(road)openEditor({road,chosen:leg,origin:el});});
  on('[data-gr-draft]',el=>openVisit(drafts.find(d=>d.id===el.dataset.grDraft)));
  on('[data-gr-source-open]',el=>{
   const sid=el.dataset.grSourceOpen,row=reviewRow(sid);
   if(row&&manager()&&review.editable&&!review.settled&&stayState(row)==='open'&&!choices.has(sid)&&el.dataset.grSourceDecision==='exclude')choiceFor(row).decision='ignore';
   selectStay(sid);
   reviewNotice='Выбор до привязки GPS: '+(el.dataset.grSourceDecision==='include'?'учесть':'пропустить')+'. Проверьте и сохраните решение.';
   render();
  });
  const historyFold=$('[data-gr-history-fold]');if(historyFold)historyFold.ontoggle=()=>{if(historyFold.open)void loadHistory();};
  const tripInput=()=>{};
  on('[data-gr-return]',el=>{tripDraft.ret=el.value||null;tripInput();},'oninput');
  on('[data-gr-nights]',el=>{tripDraft.nights=el.value===''?null:Number(el.value);tripInput();},'oninput');
  on('[data-gr-trip-apply]',()=>void applyTripDraft());
  on('[data-gr-trip-cancel]',()=>{tripDraft={ret:null,nights:null};tripError='';void applyTripDraft();});
  on('[data-gr-return-reset]',()=>{tripDraft.ret=null;void applyTripDraft();});
  const form=$('[data-gr-form]');
  if(form){
   const row=reviewRow(form.dataset.grForm),choice=row&&choiceFor(row);
   on('[data-gr-target]',el=>{
    if(el.value==='__ignore'){choice.decision='ignore';}
    else if(el.value==='__split'){choice.decision='split';choice.split??={};}
    else{choice.decision=null;choice.task=el.value;}
    errors.delete(row.id);render();
   },'onchange');
   form.querySelectorAll('[data-gr-interval]').forEach(group=>{
    const i=Number(group.dataset.grInterval),pick=choice.intervals?.[i]||choice;
    group.querySelectorAll('[data-gr-recovery]').forEach(b=>b.onclick=()=>{pick.recovery=b.dataset.grRecovery;if(pick.recovery==='partial'&&pick.partial==null)pick.partial=stayParts(row).parts[i].minutes;errors.delete(row.id);render();});
    const partial=group.querySelector('[data-gr-partial]');
    if(partial)partial.oninput=partial.onchange=()=>{pick.partial=partial.value===''?null:Number(partial.value);paintAccepted(form,row,choice);};
   });
   form.querySelectorAll('[data-gr-split]').forEach(input=>input.oninput=input.onchange=()=>{choice.split={...choice.split,[input.dataset.grSplit]:Number(input.value)/60};paintAccepted(form,row,choice);});
   form.querySelectorAll('[data-gr-crew]').forEach(box=>box.onchange=()=>{crewChoice.set(row.id,[...form.querySelectorAll('[data-gr-crew]')].filter(b=>b.checked).map(b=>b.value));render();});
   form.querySelector('[data-gr-save]')?.addEventListener('click',()=>decide(row));
   form.querySelector('[data-gr-reset]')?.addEventListener('click',()=>{choices.delete(row.id);crewChoice.delete(row.id);errors.delete(row.id);render();});
  }
  on('[data-gr-primary]',el=>void primary(el.dataset.grPrimary));
 }
 function paintAccepted(form,row,choice){
  const minutes=acceptedMinutes(row,choice);
  const out=form.querySelector('[data-gr-accepted]');
  if(out)out.textContent=minutes==null?'':choice.decision==='ignore'?'Не учитывается':'В учёт: '+durationText(minutes);
  const left=form.querySelector('[data-gr-left]');
  if(left){const used=Object.values(choice.split||{}).reduce((a,h)=>a+(Number(h)||0)*60,0),rest=Math.round((minutes||0)-used);left.textContent='Осталось распределить: '+(rest<0?'−':'')+durationText(Math.abs(rest));left.classList.toggle('is-warn',rest!==0);}
  if(errors.delete(row.id))form.querySelector('.gr-error')?.remove();
  const save=form.querySelector('[data-gr-save]');save?.classList.add('amber');
 }
 async function primary(key){
  if(destroyed||saving)return;
  if(key==='check-road'){segmentClick(null);$('[data-gr-panel]')?.scrollIntoView?.({block:'nearest'});return;}
  if(key==='review-edits'){
   const leg=editLegs(track,review).find(l=>l.s.gps_mode);if(leg)return segmentClick(leg.s);
   const stay=state.stays.find(x=>x.presence_evidence?.recovery_parts?.some(p=>p.gps_original));if(stay)return selectStay(stay.id);
   return rebuild();
  }
  if(key==='refresh-review'){await refreshReview();return;}
  if(key==='next-issue'){const first=sel.kind==='stay'?nextOpenAfter(sel.id)||openRows()[0]:openRows()[0];if(first)selectStay(first.id);return;}
  if(key==='fin-reopen'){if(review?.settled)await action('reopen');return;}
  if(key==='fin-accept')return startAccept();
  if(key==='fin-accept-next')return startAccept({next:true});
  if(key==='plan-fact'){location.hash='#/trip/'+encodeURIComponent(id)+'/economy';return;}
  if(key==='print'){win.print();return;}
  if(key==='open-trip')ctx.openTrip?.(id);
 }
 async function refreshReview(){
  const draft=sel.kind==='stay'&&choices.has(sel.id)?{id:sel.id,key:draftKey(reviewRow(sel.id)),choice:choices.get(sel.id),crew:crewChoice.get(sel.id)}:null;
  await remount?.('',{stopId:sel.kind==='stay'?sel.id:null,draft});
 }
 async function action(key){
  if(key==='trip')return selectTrip('return');
  if(key==='visit')return openVisit();
  if(key==='no-work')return toggleNoWork();
  if(key==='rebuild')return rebuild();
  if(key==='map')return openFullMap();
  if(key==='open-trip'){ctx.openTrip?.(id);return;}
  if(key==='print'){win.print();return;}
  if(key==='reopen'){
   if(!admin||!ctx.reopenTrip)return;
   if(await ctx.reopenTrip(id,()=>!destroyed)&&!destroyed){changed?.(id,{__status:'finished',__review:reviewSummary()});await remount?.('Выезд возвращён на проверку. Исправьте нужные стоянки или дорогу и примите запись повторно.');}
   return;
  }
  const stay=sel.kind==='stay'&&state.stays.find(s=>s.id===sel.id);
  if(key==='bounds'&&stay)return openEditor({sid:stay.id});
  if(key==='show'&&stay){map?.select(stay.id);$('[data-gr-map]')?.scrollIntoView?.({block:'nearest'});return;}
  if((key==='pin'||key==='attach')&&stay)return stayAction(key,stay);
 }
 async function leaveThen(fn){
  if((editedRow()||editor?.isDirty?.())&&!await ctx.confirm('Выйти без сохранения решения?',{title:'Несохранённые изменения',okText:'Выйти без сохранения',cancelText:'Продолжить работу'}))return;
  await fn();
 }

 mountMap();render();
 activity=mountEntityActivity({root:$('[data-gr-activity]'),db,entity:'gpsTrip',id,userId:ctx.userId,people:ctx.people,label:'GPS-запись '+number,
  related:[{entity:'trip',id,label:tripLabel(state.trip,id)}]});
 await loadReview();
 void loadSide();
 if(!afterBuild&&state.trip.status==='finished'&&!trackResponse.data&&!trackResponse.error)void followBuild();
 if(toast==='accepted'&&admin&&ctx.reopenTrip)showToast('Выезд '+tripNumber+' принят',{label:'Вернуть на проверку',run:()=>void action('reopen')});
 if(sel.kind==='road'&&review)selectRoad(sel.id);
 else if(sel.kind==='stay'&&review){const stay=state.stays.find(s=>s.id===sel.id);if(stay){openDay(stay.stay_from);sheet=false;render();map?.select(sel.id);}}
 return {
  navigate(next={}){
   if(next.stopId)selectStay(next.stopId);
   else if(next.roadId)selectRoad(next.roadId);
   else if(next.pane==='route'){view='list';listShow=new Set(['road']);listFilter='all';render();}
   else if(next.pane==='documents'){const f=$('[data-gr-data-fold]');if(f){f.open=true;f.scrollIntoView?.({block:'start'});}}
  },
  isDirty:()=>!!editedRow()||!!editor?.isDirty?.(),
  discard(){choices.clear();crewChoice.clear();errors.clear();editor?.destroy();},
  destroy(){destroyed=true;doc.removeEventListener('click',outside,true);doc.removeEventListener('keydown',escape);clearTimeout(buildTimer);clearTimeout(toastTimer);editor?.destroy();map?.destroy();activity?.destroy?.();
   root.classList.remove('gr','is-editing');delete root.dataset.journalTrip;}
 };
}
