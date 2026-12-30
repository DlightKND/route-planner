import {wireDetailsPopover} from './details-popover.js';
import {mountEntityActivity} from './entity-activity.js';
import {tripLabel} from './workflow-meta.js';
import {frameGpsRecordHead} from './gps-record-head.js';
import {readTripPeriods,tripWithPeriod,recordedTrip} from './trip-periods.js';
import {journalIcon as icon} from './journal-icons.js';
import {intervalText} from './core/journal-display.js';
import {calendarPeriodBounds} from './core/calendar-period.js';
import {presenceHTML,readPresenceForm,wirePresenceRecovery,historyHTML} from './trip-workbench.js';
import {mountPresenceReview} from './presence-review-workspace.js';
import {validatePresence} from './core/trip-review.js';
import {journalStays,presenceRoadConflicts,reviewedStop,routeAmounts,kmText} from './core/gps-journal.js';
import {mountJournalRoute,timelineHTML,wireJournalTimeline,floatJournalTimeline} from './journal-route.js';
import {mountLinkedStopDrafts} from './journal-source-stops.js';
import {manualDraftFields,manualVisitPartyFields,renderManualVisitDrafts} from './journal-manual-drafts.js';
import {mountJournalSettlement} from './journal-settlement.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const when=v=>v?new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Kyiv',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'Продолжается';
const result=({data,error})=>{if(error)throw error;return data;};
const reviewFor=(stays,track,{automatic=0,gaps=null,missingTrack=!track||routeAmounts(track).gps==null}={})=>({total:stays.length,confirmed:stays.filter(s=>s.status==='approved').length,done:Math.min(stays.length,stays.filter(reviewedStop).length+automatic),recovery:stays.some(s=>s.presence_evidence?.recovery_parts?.length),gaps:gaps??routeAmounts(track).unknown.length,missingTrack,conflicts:stays.filter(s=>presenceRoadConflicts(s,track).length).length});
export function createJournalTrips(ctx){
 let view=null,token=0;
 async function list(offset=0,vehicleId=''){
  if(ctx.role()!=='admin')return [];
  const bounds=calendarPeriodBounds(ctx.period());let query=ctx.db().from('trips').select('id,vehicle_id,started_at,finished_at,status,owner_id,curator_id,fact_km').is('deleted_at',null).not('started_at','is',null).lt('started_at',bounds.until).or('finished_at.is.null,finished_at.gte.'+bounds.from).order('started_at',{ascending:false});if(vehicleId)query=query.eq('vehicle_id',vehicleId);
  const trips=(result(await query.range(offset,offset+499))||[]).filter(t=>t.started_at<bounds.until&&(!t.finished_at||t.finished_at>=bounds.from));
  if(!trips.length)return [];
  const batches=[];for(let i=0;i<trips.length;i+=100)batches.push(trips.slice(i,i+100).map(t=>t.id));
  const [summaries,periodMap]=await Promise.all([
   Promise.all(batches.map(async ids=>Promise.all([ctx.db().from('trip_stays').select('trip_id,vehicle_id,job_id,service_order_id,status,presence_evidence,stay_from,stay_to,recovery_acceptance,created_at,manual_origin,crew_source,recovery_key,task_allocations_explicit,mgr_at,mgr_by,eng_at,eng_by,minutes_mgr,minutes_eng,note,accepted_intervals').in('trip_id',ids).then(result),ctx.db().from('trip_tracks').select('trip_id,gps:data->trackKm,road:data->roadKm,line:data->lineKm,weak:data->weakChecks,motion:data->presence->motion_intervals').in('trip_id',ids).then(result)]))),
   readTripPeriods(ctx.db(),trips)
  ]);
  const stops=journalStays(summaries.flatMap(s=>s[0]||[])),tracks=summaries.flatMap(s=>s[1]||[]);
  return trips.map(t=>{const stays=(stops||[]).filter(s=>s.trip_id===t.id),saved=(tracks||[]).find(s=>s.trip_id===t.id),track=saved?.data?saved:{trackKm:saved?.gps,roadKm:saved?.road,presence:{motion_intervals:saved?.motion||[]}};return {...tripWithPeriod(t,periodMap[t.id]),amounts:routeAmounts(track),review:reviewFor(stays,track,{automatic:periodMap[t.id]?.auto_stays||0,gaps:Number(saved?.weak??saved?.data?.weakChecks??0)||routeAmounts(track).unknown.length||Number(saved?.line??saved?.data?.lineKm??0)>0,missingTrack:!saved||routeAmounts(track).gps==null})};});
 }
 function destroy(){token++;view?.destroy();view=null;}
 async function read(id){
  const data=await readSnapshot(id);
  if(data?.trip?.id!==id)return data;
  const map=await readTripPeriods(ctx.db(),[data.trip]);
  return {...data,trip:tripWithPeriod(data.trip,map[id])};
 }
 async function readSnapshot(id){
  let response=await ctx.db().rpc('trip_journal_read',{p_trip:id});
  if(['PGRST202','42883'].includes(response.error?.code))response=await ctx.db().rpc('trip_workbench_read',{p_trip:id});
  if(!response.error)return response.data;
  // The reader path uses existing table RLS; no service role or client-side grant.
  const [trip,stays,links]=await Promise.all([ctx.db().from('trips').select('*').eq('id',id).is('deleted_at',null).maybeSingle().then(result),ctx.db().from('trip_stays').select('*').eq('trip_id',id).order('stay_from').then(result),ctx.db().from('trip_jobs').select('job_id').eq('trip_id',id).then(result)]);
  if(!trip)throw response.error;return {trip,stays:journalStays(stays||[]),job_ids:(links||[]).map(l=>l.job_id),removed:[],history:[],reader:true};
 }
  async function mount(root,entry,{back,changed,stopId=null,jobId=null,pane:initialPane=null,preservedDrafts=null,reviewDraft=null,afterBuild=false}={}){
  destroy();const version=token,uid=ctx.userId(),id=entry.id;
  const settlementDrafts=preservedDrafts instanceof Map?preservedDrafts:new Map();
  let routeMap,overviewMap,overviewObserver,review,timelineView,settlementView,fromSettlementReason='';
  let pane=initialPane||(stopId?'stops':'settlement'),selected=stopId;
  root.dataset.journalTrip=id;root.classList.add('journal-trip-detail');root.innerHTML='<p role="status">Загружаем поездку и остановки…</p>';
  const current=()=>uid===ctx.userId()&&version===token&&root.isConnected;
  const [workbench,trackResponse,linksResponse]=await Promise.all([read(id),ctx.db().from('trip_tracks').select('data,km,updated_at').eq('trip_id',id).maybeSingle(),ctx.db().from('trip_service_orders').select('order_id,service_orders(id,number,title,job_id,status)').eq('trip_id',id)]);if(!current())return;
  if(workbench.trip.id!==id)throw Error('Ответ относится к другому выезду. Обновите журнал.');
  const track=trackResponse.error?null:ctx.readTrack?await ctx.readTrack(recordedTrip(workbench.trip),trackResponse.data):trackResponse.data;if(!current())return;
  const jobs=await ctx.jobs([...new Set([...(workbench.job_ids||[]),...(workbench.stays||[]).map(s=>s.job_id),...(workbench.removed||[]).map(r=>r.job_id)].filter(Boolean))]);if(!current())return;
  const orders=(linksResponse.data||[]).map(l=>l.service_orders).filter(Boolean),data={...workbench,jobIds:workbench.job_ids||[],removed:workbench.removed||[],history:workbench.history||[],stays:workbench.stays||[]};
  const editable=!workbench.reader&&ctx.canEdit(data.trip),amounts=routeAmounts(track),vehicle=ctx.vehicles().find(v=>v.id===data.trip.vehicle_id),name=vehicle?.plate||vehicle?.name||vehicle?.model||'Поездка';
  if(data.trip.period)changed?.(id,{__period:data.trip.period,__status:data.trip.status});
  if(afterBuild&&trackResponse.data)changed?.(id,{__review:reviewFor(data.stays,track)});
  const sourceLabel=vehicle?.wialon_id?'Wialon · '+vehicle.wialon_id:'GPS приложения';
  const confirmedStops=data.stays.filter(s=>s.status==='approved').length;
  const rawSegments=(track?.data?.segments||track?.segments||[]).slice(0,50);
  const rawTable=rawSegments.length
   ?'<div class="journal-data-card"><h3>Исходные данные · интервалы трека ('+rawSegments.length+')</h3><div class="settlement-table-scroll"><table class="settlement-alloc-table" aria-label="Исходные интервалы GPS"><thead><tr><th scope="col">Тип</th><th scope="col">Интервал</th><th scope="col">Пробег</th></tr></thead><tbody>'+rawSegments.map(seg=>'<tr><th scope="row">'+(seg.kind==='track'?'GPS-движение':seg.kind==='road'?'Восстановленная дорога':'Разрыв GPS')+'</th><td>'+esc(intervalText(seg.fromTs,seg.toTs))+'</td><td>'+esc(kmText(seg.km))+'</td></tr>').join('')+'</tbody></table></div></div>'
   :'';
  const closed=data.trip.period?.recorded_at;
  const closedInfo=closed&&Date.parse(closed)!==Date.parse(data.trip.finished_at)
   ?'<div><dt>Запись закрыта</dt><dd>'+esc(when(closed))+'</dd></div>':'';
  const dataSummary='<dl class="journal-data-summary"><div><dt>Техника</dt><dd>'+esc(name)+'</dd></div><div><dt>Период</dt><dd>'+esc(intervalText(data.trip.started_at,data.trip.finished_at))+'</dd></div>'+closedInfo+'<div><dt>Источник</dt><dd>'+esc(sourceLabel)+'</dd></div><div><dt>Пробег</dt><dd data-journal-mileage>GPS '+esc(kmText(amounts.gps))+' · Восстановлено '+esc(kmText(amounts.restored))+' · Всего '+esc(kmText(amounts.total))+'</dd></div><div><dt>Стоянки</dt><dd data-journal-confirmed>Подтверждено '+confirmedStops+' из '+data.stays.length+'</dd></div></dl>';
  root.innerHTML='<header class="journal-trip-head"><button type="button" class="btn ghost gps-back" data-ut-back>← К журналу</button><div><h2>GPS-запись №'+esc(workbench.trip?.number!=null?String(workbench.trip.number):String(entry.recordNumber||id).slice(0,8))+'</h2><p>'+esc(name)+'</p></div><details class="journal-actions journal-record-actions"><summary aria-label="Действия с записью">⋯</summary><div class="journal-record-menu"><button type="button" class="btn ghost sm" data-journal-menu-trip>Открыть выезд</button></div></details></header><div class="journal-return-bar" data-journal-return-bar hidden><span data-journal-return-text>Настройка деталей для сверки</span><button type="button" class="btn ghost" data-journal-return-btn>← Вернуться к сверке</button></div><section class="journal-trip-settlement"></section><div class="journal-timeline-host">'+timelineHTML(data.trip,track,data.stays)+'</div><section class="journal-trip-overview"><div class="journal-overview-map"></div><div class="journal-mileage"><span>GPS <b>'+kmText(amounts.gps)+'</b></span><span>Восстановлено <b>'+kmText(amounts.restored)+'</b></span><span>Всего <b>'+kmText(amounts.total)+'</b></span></div><button type="button" class="btn ghost" data-overview-documents>Оформление · связано с выездом →</button></section><section class="journal-trip-stops"></section><section class="journal-trip-route" hidden></section><section class="entity-activity journal-gps-activity"></section><details class="journal-trip-documents journal-gps-data"><summary><span>Данные GPS</span><span class="journal-gps-data-source">'+esc(sourceLabel)+'</span></summary><div class="journal-data-card"><h2>Данные GPS-записи</h2><p>Связана с выездом. Привязка не подтверждает посещения и выполнение заданий.</p>'+dataSummary+'<button class="btn" data-journal-open-trip>Открыть карточку выезда</button></div>'+rawTable+'<div class="journal-data-card journal-history">'+(data.history_deferred?'':historyHTML(data,ctx.people()))+'</div></details><p class="journal-trip-message" role="status"></p>';
  const tripHead=root.querySelector('.journal-trip-head');
  frameGpsRecordHead(tripHead,{back,linkLabel:tripLabel(data.trip,id),linkHref:'#/trip/'+encodeURIComponent(id),openLink:()=>ctx.openTrip(id),source:vehicle?.wialon_id?'Wialon · '+vehicle.wialon_id:'GPS приложения',period:intervalText(data.trip.started_at,data.trip.finished_at),status:data.trip.status==='done'?'Выезд принят':data.trip.status==='finished'?'На проверке':data.trip.status==='in_progress'?'В пути':'Связана с выездом'});
  async function reopenRecord(){
   if(!current())return;
   tripHead.querySelector('.journal-record-actions').open=false;
   if(saving||pendingSave||settlementView?.isDirty()||review?.isDirty()){
    message.textContent='Сохраните или отмените правки перед возвратом выезда.';
    return;
   }
   if(await ctx.reopenTrip?.(id,current)&&current()){
    changed?.(id,{__status:'finished',__review:reviewFor(data.stays,track)});
    pane='settlement';
    await remount('Выезд возвращён на проверку. Исправьте нужные стоянки или дорогу и примите запись повторно.');
   }
  }
  // Legacy accepted trips may predate the financial settlement screen.
  if(editable&&ctx.role()==='admin'&&data.trip.status==='done'&&ctx.reopenTrip){
   const button=root.ownerDocument.createElement('button');
   button.type='button';button.className='btn ghost sm';
   button.textContent='Вернуть на проверку';button.dataset.journalMenuReopen='';
   button.onclick=reopenRecord;
   tripHead.querySelector('.journal-record-menu').append(button);
  }
  const recordMenu=wireDetailsPopover(tripHead.querySelector('.journal-record-actions'),{label:'Действия с записью'});
  let buildTimer,buildState=null,buildErrors=0;
  // Only watch a finished trip without a stored route. Reading never starts
  // a build. On completion reload the entire revision once, unless editing.
  const chip=tripHead.querySelector('.workflow-stage');
  const buildLabels={building:'Достраиваем GPS…',waiting_gps:'Ожидаем GPS',retrying:'Достройка повторится',review:'Проверьте GPS'};
  function paintBuild(){
   if(!buildState)return;
   chip.setAttribute('role','status');
   chip.textContent=buildLabels[buildState]||'На проверке';
   root.querySelectorAll('[data-route-rebuild],[data-gps-rebuild]').forEach(b=>{b.disabled=buildState==='building';});
   const preview=root.querySelector('.journal-track-preview');
   if(preview){
    preview.dataset.original??=preview.textContent;
    preview.textContent=buildState==='building'?'Идёт автоматическая проверка GPS. Дорога и стоянки появятся здесь.':preview.dataset.original;
   }
  }
  async function followBuild(){
   if(!current())return;
   let response;
   try{response=await ctx.db().rpc('trip_gps_build_status',{p_trip:id});}
   catch{response=null;}
   if(!current())return;
   if(!response||response.error){
    if(++buildErrors<4){buildTimer=win.setTimeout(followBuild,5000);return;}
    if(buildState){buildState='unknown';paintBuild();}
    return;
   }
   buildErrors=0;
   buildState=response.data;
   if(!buildState)return;
   paintBuild();
   if(buildState==='saved'||buildState==='skipped'){
    if(buildState==='skipped'&&!ctx.canEdit(data.trip))return;
    if(saving||pendingSave||manualBusy||review?.isDirty()||settlementView?.isDirty()||
       [...discussion.querySelectorAll('textarea')].some(field=>field.value.trim())){
     chip.textContent='GPS обновлён · есть черновик';
     return;
    }
    await remount(buildState==='saved'?'Трек достроен автоматически.':'Данные выезда обновлены.',null,true);
    return;
   }
   if(['building','waiting_gps','retrying'].includes(buildState)){
    buildTimer=win.setTimeout(followBuild,buildState==='building'?2500:15000);
   }
  }
  const returnBar=root.querySelector('[data-journal-return-bar]');
  root.querySelector('[data-journal-return-btn]').onclick=()=>{fromSettlementReason='';switchPane('settlement');};
  const overviewBox=root.querySelector('.journal-overview-map');
  const display=root.ownerDocument.createElement('div');display.className='seg journal-overview-modes';display.setAttribute('role','group');display.setAttribute('aria-label','Вид обзора');
  display.innerHTML='<button type="button" data-journal-overview-mode="list">Список</button><button type="button" data-journal-overview-mode="map">Карта</button>';
  tripHead.after(display);
  const win=root.ownerDocument.defaultView;
  const preference='dlight-journal-overview-mode';
  let mode='list';
  try{if(win.sessionStorage.getItem(preference)==='map')mode='map';}catch{/* The current screen remains usable when storage is unavailable. */}
  function selectOverviewMode(value){
   mode=value;root.dataset.journalMapMode=mode;
   display.querySelectorAll('button').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.journalOverviewMode===mode)));
   try{win.sessionStorage.setItem(preference,mode);}catch{/* Preserve the current selection in memory. */}
  }
  display.querySelectorAll('button').forEach(button=>button.onclick=()=>selectOverviewMode(button.dataset.journalOverviewMode));
  selectOverviewMode(mode);
  const documentsButton=root.querySelector('[data-overview-documents]');documentsButton.innerHTML=icon('file')+'<span>Данные GPS-записи</span>'+icon('chevron');
  const host=root.querySelector('.journal-trip-stops');host.innerHTML=presenceHTML(data,jobs,ctx.people(),{readonly:!editable,orders,workspace:true});wirePresenceRecovery(host);
  const message=root.querySelector('.journal-trip-message');
  const actions=root.ownerDocument.createElement('section');actions.className='journal-gps-actions';
  root.querySelector('.journal-gps-activity').before(actions);
  // Макет v17: «Данные GPS» стоят перед комментариями.
  root.querySelector('.journal-gps-activity').before(root.querySelector('.journal-gps-data'));
  const actionReads=[],preparedActions=root.ownerDocument.createDocumentFragment();
  const noWorkDone=['finished','done'].includes(data.trip.status);
  if(noWorkDone&&ctx.prompt){
   const noWork=root.ownerDocument.createElement('section');noWork.className='journal-no-work';
   preparedActions.append(noWork);
   actionReads.push((async()=>{
    try{
     const response=await ctx.db().from('trip_gps_no_work').select('reason,trip_revision')
      .eq('trip_id',id).eq('trip_revision',data.trip.workbench_revision).maybeSingle();
     if(!current())return;
     if(response.error)throw response.error;
     const recorded=response.data;
     if(recorded)noWork.innerHTML='<p><strong>Работы не выполнялись</strong> · 0 чел·ч</p><p>'+esc(recorded.reason)+'</p>';
     if(!editable||(!recorded&&data.stays.some(stay=>stay.status==='approved')))return;
     const button=root.ownerDocument.createElement('button');button.type='button';button.className='btn ghost';
     button.textContent=recorded?'Отменить отметку':'Подтвердить, что работы не выполнялись';
     noWork.append(button);
     button.onclick=async()=>{
      if(saving||pendingSave||review?.isDirty()){
       message.textContent='Сначала сохраните или снимите выбранные решения по посещениям.';return;
      }
      button.disabled=true;
      try{
       const answer=await ctx.prompt(button.textContent,
        [{key:'reason',label:'Основание',type:'textarea',required:true}],{okText:'Подтвердить'});
       if(!answer||!current())return;
       const result=await ctx.db().rpc('trip_gps_no_work_save',{
        p_trip:id,p_expected:data.trip.workbench_revision,p_reason:answer.reason,p_confirmed:!recorded
       });
       if(result.error)throw result.error;
       changed?.(id,{__review:reviewFor(data.stays,track,{gaps:entry.review?.gaps,missingTrack:entry.review?.missingTrack})});
       if(current())await remount(recorded?'Отметка снята.':'Отсутствие работ подтверждено.');
      }catch(error){if(current())message.textContent=error.message;}
      finally{if(button.isConnected)button.disabled=false;}
     };
    }catch(error){if(current())noWork.textContent='Отметка о работах недоступна: '+error.message;}
   })());
  }
  const candidateJobs=jobs.filter(job=>data.jobIds.includes(job.id));
  const canConfirmManual=editable&&ctx.prompt&&candidateJobs.length&&['in_progress','finished','done'].includes(data.trip.status);
  const manualDrafts=root.ownerDocument.createElement('section');preparedActions.prepend(manualDrafts);
  if(editable||ctx.role()==='admin'){
   actionReads.push((async()=>{
    try{
     const drafts=result(await ctx.db().from('gps_manual_visit_drafts').select(manualDraftFields)
      .eq('trip_id',id).is('confirmed_at',null).order('stay_from'))||[];
     if(!current())return;
     renderManualVisitDrafts(manualDrafts,drafts,{
      onConfirm:canConfirmManual?(draft,button)=>confirmManual(button,draft):null
     });
     if(editable&&drafts.length&&!candidateJobs.length){
      const hint=root.ownerDocument.createElement('p');hint.className='hint';
      hint.textContent='Для подтверждения в выезде нужна связанная заявка.';manualDrafts.append(hint);
     }
    }catch(error){if(current())manualDrafts.textContent='Не удалось загрузить ручные посещения: '+error.message;}
   })());
  }
  let manualInput={},manualOperation=null,manualBusy=false;
  async function confirmManual(button,prepared){
   if(manualBusy)return;
   if(saving||pendingSave||review?.isDirty()){
    message.textContent='Сначала сохраните выбранные решения по остановкам.';return;
   }
   manualBusy=true;button.disabled=true;
   try{
    let fields=manualVisitPartyFields(candidateJobs,ctx.people(),prepared?{
     job:prepared.job_id,crew:prepared.crew_ids
    }:{job:manualInput.job,crew:manualInput.crew||data.trip.engineer_ids||[]});
    if(!prepared)fields=[
     fields[0],
     {key:'from',label:'Начало',type:'datetime-local',required:true,value:manualInput.from},
     {key:'to',label:'Окончание',type:'datetime-local',required:true,value:manualInput.to},
     fields[1],
     {key:'reason',label:'Основание ручного учёта',type:'textarea',required:true,value:manualInput.reason}
    ];
    const title=prepared?'Проверить посещение · '+intervalText(prepared.stay_from,prepared.stay_to):'Посещение без GPS · время по Киеву';
    const values=await ctx.prompt(title,fields,{okText:'Подтвердить посещение'});
    if(!values||!current())return;
    const args={p_trip:id,p_expected:data.trip.workbench_revision,p_job:values.job,p_crew:values.crew};
    if(!prepared&&JSON.stringify(values)!==JSON.stringify(manualInput)){
     manualInput=values;manualOperation=crypto.randomUUID();
    }
    const answer=prepared?await ctx.db().rpc('gps_manual_visit_draft_confirm',{
     ...args,p_draft:prepared.id,p_draft_revision:prepared.revision
    }):await ctx.db().rpc('gps_record_manual_visit',{
     ...args,p_operation:manualOperation,p_from:values.from,p_to:values.to,p_reason:values.reason
    });
    if(answer.error)throw answer.error;
    await ctx.afterManualVisit?.(data.trip,answer.data);
    changed?.(id,{__review:reviewFor(data.stays,track,{gaps:entry.review?.gaps,missingTrack:entry.review?.missingTrack})});
    if(current())await remount('Ручное посещение подтверждено.');
   }catch(error){if(current())message.textContent=error.message;}
   finally{manualBusy=false;if(button.isConnected)button.disabled=false;}
  }
  if(canConfirmManual){
   const button=root.ownerDocument.createElement('button');button.type='button';button.className='btn ghost';
   button.textContent='Добавить посещение без GPS';button.onclick=()=>confirmManual(button);
   preparedActions.append(button);
  }
  const notify=()=>ctx.onNavigate?.({tripId:id,pane,stopId:pane==='stops'?selected:null,...(pane==='route'&&selected?{returnStopId:selected}:{})});
  review=mountPresenceReview(host,data,{jobs,profiles:ctx.people(),readonly:!editable,leaflet:ctx.leaflet,makeBase:ctx.makeTrackBase,owner:uid,initialMode:'all',track,onRoute:()=>switchPane('route'),onSelect:stayId=>{selected=stayId;if(pane==='settlement')switchPane('stops',false);if(pane==='settlement')settlementView?.select(selected);updateSelection();notify();},onBack:()=>{selected=null;if(pane==='settlement')settlementView?.select(null);updateSelection();notify();},onConfirmVisits:editable?confirmVisits:null,onPin:stay=>readerAction('pin',stay),onReaderAction:ctx.role()==='engineer'?readerAction:null});
  if(ctx.role()==='admin'){
   const prelinked=root.ownerDocument.createElement('section');preparedActions.prepend(prelinked);
   actionReads.push((async()=>{
    try{
     const drafts=result(await ctx.db().from('gps_record_stop_drafts').select('stops,source_current').eq('trip_id',id))||[];
     if(current())mountLinkedStopDrafts(prelinked,drafts,data.stays,(stayId,decision)=>review?.openSourceDecision(stayId,decision));
    }catch(error){if(current())prelinked.textContent='Выбор до привязки недоступен: '+error.message;}
   })());
  }
  void Promise.all(actionReads).then(()=>{
   if(current())actions.append(preparedActions);
  });
  async function confirmVisits(stays){
   if(!current()||saving||pendingSave||!stays.length)return;
   saving=true;host.inert=true;
   try{
    const revision=await ctx.save(data.trip,stays,'Посещение подтверждено · Пакетная сверка GPS');
    if(!current())return;
    review.clearSaved(stays.map(stay=>stay.id));
    const savedIds=new Set(stays.map(stay=>stay.id));
    for(const sid of savedIds)settlementDrafts.delete(sid);
    const nextStays=data.stays.map(stay=>savedIds.has(stay.id)?{...stay,status:'approved'}:stay);
    changed?.(id,{__review:reviewFor(nextStays,track,{gaps:entry.review?.gaps,missingTrack:entry.review?.missingTrack})});
    data.trip.workbench_revision=revision;
    const notice='Подтверждено посещений: '+stays.length+'.';
    // Refresh the saved rows once. Never replay a successful batch on a read error.
    const fresh=await read(id).catch(()=>null);
    if(!current())return;
    const confirmed=fresh?.stays?.filter(row=>savedIds.has(row.id)&&row.status==='approved')||[];
    if(fresh?.trip?.id!==id||fresh.trip.workbench_revision!==revision||fresh.trip.status!==data.trip.status||
       fresh.reader||!ctx.canEdit(fresh.trip)||confirmed.length!==savedIds.size){
     await remount(notice);
     return;
    }
    for(const row of confirmed)review.markSaved(row);
    refreshStayViews();
    message.textContent=notice;
   }finally{saving=false;host.inert=false;}
  }
  function updateSelection(fitMap=false){
   const stopOpen=pane==='stops'&&!!selected&&typeof root.ownerDocument.defaultView.matchMedia!=='function';
   const inDissection=pane==='stops'||pane==='route';
   const modes=root.querySelector('.journal-list-modes');
   if(modes){
    modes.hidden=!inDissection||stopOpen;
    modes.querySelectorAll('button').forEach(b=>{const on=b.dataset.journalListMode===pane;b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));});
   }
   returnBar.hidden=!inDissection||!fromSettlementReason;
   if(!returnBar.hidden)returnBar.querySelector('[data-journal-return-text]').textContent=fromSettlementReason;
   actions.hidden=(pane!=='stops'&&pane!=='documents')||stopOpen;
   discussion.hidden=(pane!=='settlement'&&pane!=='stops'&&pane!=='route')||stopOpen;
   root.classList.toggle('journal-stop-open',stopOpen);
   display.hidden=pane!=='stops'||stopOpen;
   root.querySelector('.journal-trip-overview').hidden=pane!=='stops'||stopOpen;
   documentsButton.hidden=pane!=='stops'||stopOpen;
   (root.closest('.unified-gps-journal')||root).querySelectorAll('[data-journal-stop]').forEach(b=>b.classList.toggle('is-selected',b.dataset.journalStop===selected));
   const timeline=root.querySelector('.journal-timeline-host:not([data-settlement-map-timeline])');
   timeline.hidden=pane==='settlement'||pane==='documents';
   const routeBox=pane==='route'&&root.ownerDocument.defaultView.matchMedia('(min-width:1101px)').matches&&root.querySelector('.journal-trip-route>.journal-route-map');
   const floating=pane==='stops'&&!stopOpen||!!routeBox;
   const anchor=routeBox?routeBox:floating?root.querySelector('.journal-overview-map'):root.querySelector('.journal-trip-head');
   if(anchor&&anchor.nextElementSibling!==timeline)anchor.after(timeline);
   floatJournalTimeline(timeline,floating);timelineView?.syncSelected?.();
   routeMap?.select(selected);overviewMap?.select(selected);
   if(fitMap){
    if(floating)(routeBox?routeMap:overviewMap)?.fitRoute?.();
    if(pane==='settlement')settlementView?.fitMap?.();
   }
  }
  if(ctx.role()==='admin'){
   const extra=root.ownerDocument.createElement('section');
   extra.className='journal-source-choices';
   root.querySelector('.journal-trip-documents').prepend(extra);
   void (async()=>{
    try{
     const linked=result(await ctx.db().from('unassigned_tracks')
      .select('id,started_at,ended_at,resolution').eq('trip_id',id).eq('state','linked').order('started_at'))||[];
     const records=linked.filter(record=>record.resolution?.link_mode==='supplement');
     if(!current()||!records.length)return;
     extra.innerHTML='<h3>Дополнительные GPS-записи</h3><ul class="gps-source-stops">'+records.map(record=>
      '<li class="gps-source-stop"><div><strong>'+esc(intervalText(record.started_at,record.ended_at))+
      '</strong></div><a class="btn ghost" href="#/journal/record/'+encodeURIComponent(record.id)+'">'+esc('Запись №'+record.id.slice(0,8))+'</a></li>').join('')+'</ul>';
    }catch(error){if(current())extra.textContent='Не удалось загрузить дополнительные GPS-записи: '+error.message;}
   })();
  }
  const discussion=root.querySelector('.journal-gps-activity');
  // Макет v17: фильтры «Все связанные · GPS-запись · Ещё» — рядом комментарии самого выезда.
  const gpsNumber=workbench.trip?.number!=null?String(workbench.trip.number):String(entry.recordNumber||id).slice(0,8);
  const activity=mountEntityActivity({root:discussion,db:ctx.db(),entity:'gpsTrip',id,userId:ctx.userId,people:ctx.people,label:'GPS-запись №'+gpsNumber,
   related:data.trip?[{entity:'trip',id,label:'Выезд №'+(data.trip.number??gpsNumber)}]:null});
  let historyLoaded=!data.history_deferred,historyLoading=false;
  async function loadHistory(){if(historyLoaded||historyLoading)return;historyLoading=true;const box=root.querySelector('.journal-history');box.innerHTML='<p role="status">Загружаем историю изменений…</p>';try{const response=await ctx.db().rpc('trip_workbench_read',{p_trip:id});if(response.error)throw response.error;if(!current())return;box.innerHTML=historyHTML({...data,history:response.data.history||[]},ctx.people());historyLoaded=true;}catch(error){if(current()){box.innerHTML='<p class="err" role="alert">Не удалось загрузить историю: '+esc(error.message)+'</p><button class="btn ghost" data-history-retry>Повторить</button>';box.querySelector('button').onclick=loadHistory;}}finally{historyLoading=false;}}
  function mountSettlement(){
   if(settlementView||!current())return;
   const box=root.querySelector('.journal-trip-settlement');
   settlementView=mountJournalSettlement(box,{
    trip:{...data.trip,job_ids:data.jobIds},
    track,
    stays:data.stays,
    jobs,
    orders,
    drafts:settlementDrafts,
    people:ctx.people,
    editable,
    currency:ctx.currency?.()||'грн',
    leaflet:ctx.leaflet,
    makeTrackBase:ctx.makeTrackBase,
    selectedStopId:selected,
    onSelectStop:stayId=>{selected=stayId;},
    onExpandMap:()=>settlementView?.openFullscreenMap?.(),
    onOpenTrip:tripId=>ctx.openTrip?.(tripId),
    onOpenOrder:orderId=>ctx.openOrder?.(orderId),
    onRebuild:editable?rebuild:null,
    building:()=>buildState==='building',
    fin:ctx.role()==='admin'?{
     db:ctx.db(),
     route:ctx.routeEdit,
     onCounts:counts=>{
      if(!current()||counts.total!==data.stays.length||!Number.isInteger(counts.decided))return;
      changed?.(id,{__review:{...reviewFor(data.stays,track,{gaps:entry.review?.gaps,missingTrack:entry.review?.missingTrack}),done:counts.decided}});
     },
     refreshTrack:async(saved)=>{
      // A committed write is never replayed just because refreshing the UI failed.
      const [snapshot,stored,financial]=await Promise.all([read(id),
       ctx.db().from('trip_tracks').select('data,km,updated_at').eq('trip_id',id).maybeSingle(),
       ctx.db().rpc('fin_gps_review_view',{p_trip_id:id})]);
      if(!current())throw Error('Запись закрыта.');
      if(stored.error||financial.error||!stored.data?.data||!financial.data)throw Error('Не удалось перечитать GPS-запись.');
      if(snapshot.trip.workbench_revision!==financial.data.trip.workbench_revision||
         (saved&&saved.trip_revision!==snapshot.trip.workbench_revision))throw Object.assign(Error('Выезд изменился.'),{code:'PT409'});
      const target=track?.data||track;
      const next=stored.data.data;
      if(!target||!Array.isArray(next.segments))throw Error('Обновите трек.');
      Object.assign(target,next);
      if(track?.data)track.km=next.km;
      Object.assign(data.trip,snapshot.trip);
      const relevant=saved?.summary?.stay_id;
      for(const row of snapshot.stays){
       const old=data.stays.find(s=>s.id===row.id);
       if(!old)continue;
       if(row.id===relevant)review.markSaved(row);
       else Object.assign(old,row);
      }
      data.stays.splice(0,data.stays.length,...snapshot.stays.map(row=>data.stays.find(x=>x.id===row.id)||row));
      historyLoaded=false;data.history_deferred=true;
      const meter=root.querySelector('[data-journal-mileage]');
      if(meter)meter.textContent='GPS '+kmText(next.trackKm)+' · Восстановлено '+kmText(next.roadKm)+' · Всего '+kmText(next.km);
      const count=root.querySelector('[data-journal-confirmed]');
      if(count)count.textContent='Подтверждено '+data.stays.filter(x=>x.status==='approved').length+' из '+data.stays.length;
      routeMap?.refreshTrack?.(target);overviewMap?.refreshTrack?.(target);refreshTimeline();
      ctx.onTrackEdit?.(recordedTrip(data.trip),target);
      changed?.(id,{__period:data.trip.period,fact_km:data.trip.fact_km,fact_km_source:data.trip.fact_km_source,__review:reviewFor(data.stays,track,{automatic:data.trip.period?.auto_stays||0})});
      return {review:financial.data,stays:data.stays,trip:data.trip,track};
     },
     restoreDraft:reviewDraft,
     onReload:async(stayId,draft)=>{
      if(!current()||saving)return;
      saving=true;
      try{
       const fresh=await read(id);
       if(!current())return;
       selected=stayId;
       const rows=new Map(fresh.stays.map(row=>[row.id,row]));
       // A rebuilt track can change map geometry and editing rights.
       if(fresh.trip.id!==id||fresh.trip.status!==data.trip.status||fresh.trip.workbench_revision!==data.trip.workbench_revision||
          (!fresh.reader&&ctx.canEdit(fresh.trip))!==editable||rows.size!==data.stays.length||data.stays.some(row=>!rows.has(row.id))){
        await remount('Проверьте обновлённые данные выезда.',draft);
        return;
       }
       for(const row of data.stays)Object.assign(row,rows.get(row.id));
       await settlementView.sync({stays:data.stays,selectedStopId:selected});
      }catch(e){if(current())message.textContent='Не удалось обновить сверку. '+e.message;}
      finally{saving=false;}
     },
     onReopen:reopenRecord,
     onAccept:async(options={})=>{
      const result=await ctx.acceptTrip?.(id,options);
      if(result?.ok&&current()){
       changed?.(id,{__status:'done',__review:{...reviewFor(data.stays,track),done:data.stays.length}});
       await remount('Выезд принят.');
      }
     },
     onDecided:async(nextStayId,decision)=>{
      if(!current())return;
      const stay=data.stays.find(s=>s.id===decision?.stay_id);
      const revision=decision?.trip_revision;
      if(!stay||!Number.isInteger(revision)||revision<=data.trip.workbench_revision)throw Error('Не удалось сверить версию решения.');
      const saved=await readSavedStay(stay.id);
      if(!current())return;
      selected=nextStayId;
      settlementDrafts.delete(stay.id);
      applySavedStay(saved,revision,stay.status,true);
     }
    }:null,
    onOpenDissection:({pane:targetPane='stops',stopId:targetStop=null,reason='Настройка деталей для сверки'})=>{
     fromSettlementReason=reason;
     if(targetStop)selected=targetStop;
     switchPane(targetPane);
     if(targetStop)review?.select(targetStop,true,false);
    },
    onAcceptAll:async({staysToSave,confirmTrip})=>{
     if(saving||pendingSave)return {ok:false};
     saving=true;
     try{
      if(staysToSave.length){
       const revision=await ctx.save(data.trip,staysToSave,'Сверка выезда в GPS-журнале');
       if(!current())return {ok:false};
       data.trip.workbench_revision=revision;
       for(const s of staysToSave)settlementDrafts.delete(s.id);
      }
      const nextStays=data.stays.map(s=>staysToSave.find(x=>x.id===s.id)||s);
      if(confirmTrip&&ctx.confirmTrip){
       const outcome=await ctx.confirmTrip(id);
       if(!current())return {ok:false};
       if(outcome&&outcome.ok===false){
        changed?.(id,{__review:reviewFor(nextStays,track,{gaps:entry.review?.gaps,missingTrack:entry.review?.missingTrack})});
        if(staysToSave.length)await remount('Решения по стоянкам сохранены. Подтверждение выезда отменено.');
        return {ok:false,cancelled:!!outcome.cancelled};
       }
      }
      changed?.(id,{...(confirmTrip?{__status:'done'}:{}),__review:reviewFor(nextStays,track,{gaps:entry.review?.gaps,missingTrack:entry.review?.missingTrack})});
      await remount(confirmTrip?'Выезд сверен и принят.':'Решения по сверке сохранены.');
      return {ok:true};
     }finally{saving=false;}
    }
   });
  }
  function mountRoute(){
   const section=root.querySelector('.journal-trip-route'),floatingTimeline=section.querySelector(':scope>.journal-timeline-host');
   if(floatingTimeline)root.querySelector('.journal-trip-head').after(floatingTimeline);
   routeMap=mountJournalRoute(section,{trip:data.trip,track,stays:data.stays,jobs,leaflet:ctx.leaflet?.(),makeBase:ctx.makeTrackBase,canEdit:editable,onRebuild:rebuild,selectedStopId:selected,onStop:stayId=>{selected=stayId;switchPane('stops',false);review?.select(stayId);}});
  }
  const detail=root.closest('.gps-journal-detail')||root;
  let scrollPosition=null;
  function switchPane(next,updateUrl=true){
   if(!current())return;
   if(pane==='settlement'&&next!=='settlement'&&settlementView){
    scrollPosition={detail:detail.scrollTop,section:root.querySelector('.journal-trip-settlement').scrollTop,
      list:root.querySelector('[data-settlement-scroll]')?.scrollTop||0};
   }
   pane=next;root.dataset.journalSection=next;
   if(next==='settlement')fromSettlementReason='';
   root.classList.toggle('journal-route-open',next==='route');
   root.closest('.unified-gps-journal')?.classList.toggle('journal-map-expanded',next==='route');
   if(next==='documents'){next='settlement';pane=next;root.dataset.journalSection=next;root.querySelector('.journal-trip-documents').open=true;}
   for(const key of ['settlement','stops','route'])root.querySelector('.journal-trip-'+key).hidden=key!==next;
   root.querySelector('.journal-trip-documents').hidden=next!=='settlement';
   root.querySelector('.journal-trip-overview').hidden=next!=='stops'||!!selected;
   const tabKey=next==='route'?'stops':next;
   root.querySelectorAll('[data-journal-pane]').forEach(b=>{b.classList.toggle('on',b.dataset.journalPane===tabKey);b.setAttribute('aria-pressed',String(b.dataset.journalPane===tabKey));});
   root.querySelector('[data-ut-back]').setAttribute('aria-label',next==='route'?(fromSettlementReason?'К сверке':'К разбору трека'):next==='stops'?'К сверке':'К журналу');
   if(next==='settlement'){if(!settlementView)mountSettlement();else settlementView.select(selected);}
   if(next==='route'&&!routeMap){mountRoute();paintBuild();}
   updateSelection(true);if(updateUrl)notify();
   if(next==='settlement'&&scrollPosition){
    const list=root.querySelector('[data-settlement-scroll]');
    if(list)list.scrollTop=scrollPosition.list;
    root.querySelector('.journal-trip-settlement').scrollTop=scrollPosition.section;
    detail.scrollTop=scrollPosition.detail;
    scrollPosition=null;
   }
  }
  const listModes=root.ownerDocument.createElement('div');listModes.className='journal-list-modes seg';listModes.setAttribute('role','group');listModes.setAttribute('aria-label','Состав GPS-записи');
  listModes.innerHTML='<button type="button" data-journal-list-mode="stops">Стоянки</button><button type="button" data-journal-list-mode="route">Дорога</button>';
  root.querySelector('.journal-trip-stops').before(listModes);
  listModes.querySelectorAll('button').forEach(b=>b.onclick=()=>switchPane(b.dataset.journalListMode));
  root.querySelector('[data-journal-menu-trip]').onclick=()=>{tripHead.querySelector('.journal-record-actions').open=false;ctx.openTrip(id);};root.querySelector('.journal-trip-documents').addEventListener('toggle',e=>{if(e.target.open)void loadHistory();});root.querySelector('[data-overview-documents]').onclick=()=>switchPane('documents');root.querySelector('[data-ut-back]').onclick=()=>pane==='route'&&!fromSettlementReason?switchPane('stops'):pane!=='settlement'?switchPane('settlement'):back?.();root.querySelector('[data-journal-open-trip]').onclick=()=>ctx.openTrip(id);
  const wireTimelineClicks=container=>{
   container.querySelectorAll('[data-journal-stop]').forEach(b=>b.onclick=()=>{switchPane('stops',false);review?.select(b.dataset.journalStop);});
   container.querySelectorAll('[data-journal-drive-from]').forEach(b=>b.onclick=()=>switchPane('route'));
  };
  wireTimelineClicks(root);
  root.querySelector('.journal-trip-overview').append(documentsButton);
  const mountOverview=()=>{if(!current()||overviewMap)return;overviewMap=mountJournalRoute(overviewBox,{trip:data.trip,track,stays:data.stays,jobs,leaflet:ctx.leaflet?.(),makeBase:ctx.makeTrackBase,mini:true,selectedStopId:selected,onExpand:()=>overviewMap?.openFullscreen?.(),onStop:stayId=>review?.select(stayId),onDrive:()=>switchPane('route')});};
  const Observer=root.ownerDocument.defaultView.IntersectionObserver;
  if(Observer){overviewObserver=new Observer(entries=>{if(entries.some(e=>e.isIntersecting)){mountOverview();overviewObserver.disconnect();}});overviewObserver.observe(overviewBox);}else mountOverview();
  async function readerAction(action,stay,jobId){try{if(!current()||(!editable&&ctx.role()!=='engineer')||(!editable&&stay.status==='approved'))return;if(action==='pin'&&!await ctx.confirm('Записать координату остановки в карточку объекта? Объект сместится на '+stay.dist_m+' м.',{okText:'Записать'}))return;const answer=await ctx.db().rpc(action==='pin'?'stay_pin_point':'stay_attach',action==='pin'?{p_stay:stay.id}:{p_stay:stay.id,p_job:jobId||null});if(answer.error)throw answer.error;if(['too_far','no_job','foreign_job','already_approved'].includes(answer.data))throw Error({too_far:'Объект слишком далеко: сдвинуть можно не больше чем на 1 км.',no_job:'Сначала выберите заявку.',foreign_job:'Эта заявка не входит в выезд.',already_approved:'Остановка уже утверждена. Обновите поездку.'}[answer.data]);changed?.(id,{__review:reviewFor(data.stays,track,{gaps:entry.review?.gaps,missingTrack:entry.review?.missingTrack})});if(current())await remount('Изменение сохранено. Посещение остаётся на проверке.');}catch(e){if(current()){message.classList.add('is-error');message.textContent=e.message;}}}
  async function remount(text,draft=null,afterBuild=false){try{await mount(root,entry,{back,changed,afterBuild,stopId:selected,pane,preservedDrafts:settlementDrafts,reviewDraft:draft});if(uid===ctx.userId()&&root.dataset.journalTrip===id)root.querySelector('.journal-trip-message').textContent=text;}catch(error){if(uid!==ctx.userId()||!root.isConnected||root.dataset.journalTrip!==id)return;root.innerHTML='<p role="status">'+esc(text)+'</p><p class="err" role="alert">Не удалось обновить данные: '+esc(error.message)+'</p><button class="btn" data-journal-retry>Повторить загрузку</button><button class="btn ghost gps-back" data-ut-back>← К журналу</button>';root.querySelector('[data-journal-retry]').onclick=()=>remount(text,draft);root.querySelector('[data-ut-back]').onclick=()=>back?.();}}

  async function rebuild(){if(!current()||buildState==='building'||!ctx.canEdit(data.trip))return;if(review?.isDirty()||settlementView?.isDirty()){message.textContent='Сохраните решение или черновик перед повторной проверкой трека.';return;}message.textContent='Проверяем GPS и восстанавливаем участки дороги…';message.classList.remove('is-error');try{const notice=await ctx.rebuild(id);changed?.(id,{__review:reviewFor(data.stays,track,{gaps:0,missingTrack:false})});if(current())await remount(notice||'Трек проверен. Результат можно поправить в ленте.');}catch(e){if(current()){message.classList.add('is-error');message.textContent='Не удалось проверить трек: '+e.message;}}}
  let saving=false,pendingSave=null;
  function paintConflicts(){const timeline=root.querySelector('.journal-timeline-host:not([data-settlement-map-timeline])');timeline.querySelector('[data-presence-conflict]')?.remove();const conflicts=data.stays.filter(s=>presenceRoadConflicts(s,track).length);if(conflicts.length){const warning=root.ownerDocument.createElement('button');warning.dataset.presenceConflict='';warning.className='journal-conflict';warning.textContent='Конфликт времени: дорога пересекается с принятым присутствием · '+conflicts.length+'. Проверить →';warning.onclick=()=>{selected=conflicts[0].id;switchPane('route');};timeline.append(warning);}}
  function refreshTimeline(){const left=timeline.scrollLeft,open=timeline.querySelector('.journal-timeline-stops')?.open;timelineView?.destroy();timeline.innerHTML=timelineHTML(data.trip,track,data.stays);const choices=timeline.querySelector('.journal-timeline-stops');if(choices)choices.open=!!open;wireTimelineClicks(timeline);timelineView=wireJournalTimeline(timeline);floatJournalTimeline(timeline,timeline.classList.contains('journal-timeline-floating'));timelineView?.syncSelected?.();timeline.scrollLeft=left;paintConflicts();}
  async function readSavedStay(stayId){
   const saved=result(await ctx.db().from('trip_stays').select('*').eq('trip_id',id).eq('id',stayId).maybeSingle());
   if(!saved||saved.id!==stayId||saved.trip_id!==id)throw Error('Не удалось прочитать сохранённую остановку.');
   return saved;
  }
  function applySavedStay(canonical,revision,previous,fromSettlement=false){
   // Advance only to the revision returned by our write. The financial
   // panel fetches its own review in parallel; never start a second read.
   data.trip.workbench_revision=revision;
   review.markSaved(canonical);
   refreshStayViews(fromSettlement);
   changed?.(id,{...canonical,__previousStatus:previous,__review:reviewFor(data.stays,track)});
  }
  function refreshStayViews(fromSettlement=false){
   historyLoaded=false;data.history_deferred=true;
   const confirmed=root.querySelector('[data-journal-confirmed]');
   if(confirmed)confirmed.textContent='Подтверждено '+data.stays.filter(s=>s.status==='approved').length+' из '+data.stays.length;
   routeMap?.refreshPresence();overviewMap?.refreshPresence();
   if(!fromSettlement)settlementView?.sync({trip:{...data.trip,job_ids:data.jobIds},stays:data.stays,selectedStopId:selected});
   refreshTimeline();updateSelection();
  }
  async function refreshSaved(){
   const pending=pendingSave;if(!pending||!current())return;
   const canonical=await readSavedStay(pending.stay.id);
   if(!current())return;
   applySavedStay(canonical,pending.revision,pending.previous);
   pendingSave=null;
   root.querySelector('[data-journal-save-refresh]')?.remove();root.querySelector('[data-journal-save-error]')?.remove();message.classList.remove('is-error');message.textContent='Решение сохранено.';if(pane==='documents')void loadHistory();
  }
  function refreshFailure(error){message.classList.remove('is-error');message.textContent='Решение сохранено.';let alert=root.querySelector('[data-journal-save-error]');if(!alert){alert=root.ownerDocument.createElement('p');alert.dataset.journalSaveError='';alert.className='err';alert.setAttribute('role','alert');message.after(alert);}alert.textContent='Не удалось обновить решение: '+error.message;let retry=root.querySelector('[data-journal-save-refresh]');if(!retry){retry=root.ownerDocument.createElement('button');retry.type='button';retry.className='btn ghost';retry.dataset.journalSaveRefresh='';retry.textContent='Обновить решение';alert.after(retry);retry.onclick=async()=>{retry.disabled=true;try{await refreshSaved();}catch(e){if(current()){refreshFailure(e);retry.disabled=false;}}};}}
  const save=host.querySelector('[data-presence-save]');if(save)save.onclick=async()=>{
   if(!current()||saving||!ctx.canEdit(data.trip))return;if(pendingSave){message.textContent='Решение уже сохранено. Нажмите «Обновить решение» перед следующей записью.';return;}
   const stay=readPresenceForm(host,data.stays,host.dataset.reviewActive)[0];let written=false;
   try{if(!stay||!['approved','rejected'].includes(stay.status))throw Error('Для учёта времени выберите подтверждение присутствия.');if(review&&!review.allowsSave(stay))throw Error('Подтвердите сохранение посещения без учёта времени.');validatePresence([stay]);if(presenceRoadConflicts(stay,track).length)throw Error('Присутствие пересекается с движением. Проверьте интервалы на маршруте.');saving=true;host.inert=true;save.disabled=true;message.classList.remove('is-error');message.textContent='Сохраняем решение…';const previous=data.stays.find(s=>s.id===stay.id)?.status,revision=await ctx.save(data.trip,stay,host.querySelector('.journal-review-note')?.value);written=true;
    if(current()){if(!Number.isInteger(revision)||revision<=data.trip.workbench_revision)throw Error('Сервер не вернул версию сохранённого решения. Обновите поездку.');pendingSave={stay,previous,revision};await refreshSaved();}
   }catch(e){if(current()){if(written){if(pendingSave)refreshFailure(e);else{message.classList.add('is-error');message.textContent='Решение сохранено. '+e.message;}}else{message.classList.add('is-error');message.textContent=e.message;save.disabled=false;}}}finally{saving=false;host.inert=false;}
  };
  if(trackResponse.error)message.textContent='Трек недоступен для этой роли. Доступные остановки можно просматривать.';
  paintConflicts();
  view={navigate(state){if(state.jobId&&editable&&data.jobIds.includes(state.jobId)){const field=host.querySelector('[data-presence-id="'+state.stopId+'"] [data-presence=job_id]');if(field){field.value=state.jobId;field.dispatchEvent(new root.ownerDocument.defaultView.Event('change',{bubbles:true}));}}if(state.stopId){selected=state.stopId;review?.select(selected,true,false);}else{selected=null;review?.back(false);}switchPane(state.pane||(state.stopId?'stops':'settlement'),false);updateSelection();},discard:()=>{review?.discard();settlementView?.discard();},isDirty:()=>Boolean(review?.isDirty()||settlementView?.isDirty()),destroy(){win.clearTimeout(buildTimer);recordMenu?.destroy();activity?.destroy();settlementView?.destroy();delete root.dataset.journalSection;delete root.dataset.journalMapMode;overviewObserver?.disconnect();timelineView?.destroy();routeMap?.destroy();overviewMap?.destroy();review?.destroy();root.closest('.unified-gps-journal')?.querySelector('[data-journal-shared-timeline]')?.replaceChildren();root.closest('.unified-gps-journal')?.classList.remove('journal-map-expanded');root.classList.remove('journal-trip-detail','journal-stop-open','journal-route-open');}};
  const timeline=root.querySelector('.journal-timeline-host:not([data-settlement-map-timeline])');timelineView=wireJournalTimeline(timeline);
  if(selected)review?.select(selected,true,false);if(editable&&jobId&&data.jobIds.includes(jobId)){const row=host.querySelector('[data-presence-id="'+selected+'"]'),field=row?.querySelector('[data-presence=job_id]');if(field){field.value=jobId;field.dispatchEvent(new root.ownerDocument.defaultView.Event('change',{bubbles:true}));host.querySelector('[data-presence-kind=visit]')?.click();}}switchPane(pane,false);updateSelection();
  if(!afterBuild&&data.trip.status==='finished'&&!trackResponse.data&&!trackResponse.error)void followBuild();
 }
 return {list,mount,destroy,navigate:state=>view?.navigate(state),discard(){view?.discard();destroy();},isDirty:()=>view?.isDirty()};
}

