import {editLegs,sameGap,kyivClock,kyivDate} from './core/gps-edit.js';
import {openGpsEditor} from './fin/gps-editor.js';
import {intervalText} from './core/journal-display.js';
import {routeAmounts,stopTitle,kmText,presenceRoadConflicts} from './core/gps-journal.js';
import {presenceBounds} from './core/trip-presence-recovery.js';
import {mountJournalRoute,timelineHTML,wireJournalTimeline,floatJournalTimeline} from './journal-route.js';
import {ORDER_STATUS} from './service-orders.js';
import {buildReviewFeed,unmeasuredRoads,initialChoice,choiceError,decidePayload,decisionHTML,stayParts,acceptedMinutes,durationText as finDuration,hoursText,kmValue} from './fin/gps-review.js';
import {finOperationId,parseFinError} from './fin/errors.js';
import {recordCalc,recordHeader,recordRecommendations,recordDays,roadKind,roadInfo,stayNumbers,choiceImpact,taskName} from './fin/gps-record-model.js';
import {headHTML,calcHTML,daysHTML,stayPanelHTML,roadPanelHTML,emptyPanelHTML} from './journal-gps-record.js';

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cssEsc=v=>typeof globalThis.CSS?.escape==='function'?globalThis.CSS.escape(String(v)):String(v).replace(/["\\]/g,'\\$&');
const fmtNum=v=>Number(v||0).toLocaleString('ru-RU',{maximumFractionDigits:2});
const clock=ts=>ts&&Number.isFinite(Date.parse(ts))?kyivClock(ts):'—';
const plural=(n,a,b,c)=>{const x=Math.abs(n)%100,y=x%10;return x>10&&x<20?c:y===1?a:y>1&&y<5?b:c;};
const round2=v=>Math.round((Number(v)||0)*100)/100;

function jobTitle(job,fallbackId=''){
 if(!job)return fallbackId?'Заявка '+String(fallbackId).slice(0,8):'Без заявки';
 const num=job.number!=null?'№'+job.number+' · ':'';
 const client=job.clients?.name||job.client_name||'Заявка';
 const eq=job.equipment?.model?' · '+job.equipment.model:'';
 return num+client+eq;
}

function durationText(minutes){
 const total=Math.max(0,Math.round(Number(minutes)||0));
 const h=Math.floor(total/60),m=total%60;
 if(h&&m)return `${h} ч ${m} мин`;
 if(h)return `${h} ч`;
 return `${m} мин`;
}

function stayMinutes(stay){
 if(stay.minutes_mgr!=null&&Number.isFinite(Number(stay.minutes_mgr)))return Math.max(0,Number(stay.minutes_mgr));
 if(stay.minutes_gps!=null&&Number.isFinite(Number(stay.minutes_gps)))return Math.max(0,Number(stay.minutes_gps));
 if(stay.minutes_raw!=null&&Number.isFinite(Number(stay.minutes_raw)))return Math.max(0,Number(stay.minutes_raw));
 const a=Date.parse(stay.stay_from),b=Date.parse(stay.stay_to);
 return Number.isFinite(a)&&Number.isFinite(b)&&b>a?Math.round((b-a)/60000):0;
}

function stayCrew(stay,trip){
 const own=Array.isArray(stay.crew_ids)&&stay.crew_ids.length?stay.crew_ids:null;
 if(own)return [...new Set(own.filter(Boolean))];
 return Array.isArray(trip?.engineer_ids)?[...new Set(trip.engineer_ids.filter(Boolean))]:[];
}

// A rejected stop keeps its GPS part: the server never lets minutes_mgr fall
// below the trusted GPS minutes, so «Не учитывать» declines only the recovery.
export function rejectedPresence(stay){
 const bounds=presenceBounds(stay);
 if(!bounds)return {minutes_mgr:0};
 const acceptance=Object.fromEntries((stay.presence_evidence?.recovery_parts||[]).map(part=>[part.key,0]));
 return {minutes_mgr:bounds.gps,recovery_acceptance:acceptance};
}

export function buildRecoveryPayload(stay){
 const bounds=presenceBounds(stay);
 if(!bounds)return {minutes_mgr:stayMinutes(stay)};
 const parts=stay.presence_evidence?.recovery_parts||[];
 const acceptance={};
 let extra=0;
 for(const part of parts){
  const existing=stay.recovery_acceptance?.[part.key];
  const val=existing!=null&&Number.isFinite(Number(existing))
   ?Math.min(Math.max(0,Number(existing)),Number(part.minutes)||0)
   :Number(part.minutes)||0;
  acceptance[part.key]=val;
  extra+=val;
 }
 const minutes=Math.min(bounds.max,Math.max(bounds.min,Math.round((bounds.min+extra)*1000)/1000));
 return {minutes_mgr:minutes,recovery_acceptance:acceptance};
}

export function buildSettlementModel({trip,track,stays=[],jobs=[],orders=[],drafts=new Map()}){
 const amounts=routeAmounts(track);
 const jobById=new Map((jobs||[]).map(j=>[j.id,j]));
 const candidateIds=[...new Set([...(trip?.job_ids||[]),...(jobs||[]).map(j=>j.id),...(orders||[]).map(o=>o.job_id)].filter(Boolean))];
 const effectiveStays=(stays||[]).map((stay,index)=>{
  const draft=drafts?.get?.(stay.id);
  const merged=draft?{...stay,...draft,_draft:true}:{...stay,_draft:false};
  const mins=stayMinutes(merged);
  const crew=stayCrew(merged,trip);
  const personHours=round2((mins/60)*crew.length);
  const resolved=merged.status==='approved'||merged.status==='rejected';
  const conflicts=presenceRoadConflicts(merged,track);
  return {...merged,_index:index,_minutes:mins,_crew:crew,_crewMissing:crew.length===0,_personHours:personHours,_resolved:resolved,_conflicts:conflicts};
 });

 const unresolved=effectiveStays.filter(s=>!s._resolved);
 const approved=effectiveStays.filter(s=>s.status==='approved');
 const totalPersonHours=round2(approved.reduce((sum,s)=>sum+s._personHours,0));
 const totalStopMinutes=approved.reduce((sum,s)=>sum+s._minutes,0);

 const factKm=trip?.fact_km!=null&&Number.isFinite(Number(trip.fact_km))?Number(trip.fact_km):null;
 const totalKm=factKm??amounts.total??0;

 const laborByJob=new Map();
 let unallocatedLaborH=0;
 for(const stay of approved){
  if(stay.job_id){
   laborByJob.set(stay.job_id,round2((laborByJob.get(stay.job_id)||0)+stay._personHours));
  }else{
   unallocatedLaborH=round2(unallocatedLaborH+stay._personHours);
  }
 }

 const allJobIds=[...new Set([...candidateIds,...laborByJob.keys()])];
 const allocationRows=allJobIds.map(reqId=>({
  id:reqId,
  label:jobTitle(jobById.get(reqId),reqId),
  personHours:laborByJob.get(reqId)||0,
 })).filter(row=>row.personHours>0||candidateIds.includes(row.id));

 const unallocatedRow=unallocatedLaborH>0?{
  id:null,
  label:'Не распределено по заявкам',
  personHours:unallocatedLaborH,
 }:null;

 const timeline=effectiveStays.map(stay=>({kind:'stop',id:stay.id,ts:Date.parse(stay.stay_from)||0,stay}))
  .sort((a,b)=>a.ts-b.ts);

 return {
  amounts,
  effectiveStays,
  unresolved,
  approved,
  totalPersonHours,
  totalStopMinutes,
  totalKm:round2(totalKm),
  factKm,
  allocationRows,
  unallocatedRow,
  timeline,
  candidateJobs:candidateIds.map(id=>({id,label:jobTitle(jobById.get(id),id)}))
 };
}

export function mountJournalSettlement(root,ctx){
 let state={
  trip:ctx.trip,
  track:ctx.track,
  stays:ctx.stays||[],
  jobs:ctx.jobs||[],
  orders:ctx.orders||[],
  selectedStopId:ctx.selectedStopId||null
 };
 const drafts=ctx.drafts instanceof Map?ctx.drafts:new Map();
 const pendingJobChoice=new Map();
 const pendingCrewChoice=new Map();
 let editor=null,feedItems=[];
 let activeEventId=state.selectedStopId||null;
 let editingResolvedId=null;
 let mapView=null,timelineView=null,phoneMapOpen=false,desktopMapCollapsed=false,saving=false,destroyed=false;
 const fin=ctx.fin||null;
 let review=null,reviewError='',finSaving=null,reviewLoad=0;
 let reviewBlock='',reviewNotice='',restoreDraft=fin?.restoreDraft;
 const finChoices=new Map(),finErrors=new Map();
 // Редизайн записи: вид разбора, раскрытые дни, выбранный участок дороги,
 // подтверждения «работ не было», рекомендации, план и черновик приёмки.
 let finView=(root.ownerDocument.defaultView?.innerWidth||1280)<=760?'list':'graph';
 let expandedDays=null,activeRoadId=null,activeLegIndex=null,recsOpen=false,phonePanel=false;
 let recordPlan=null,recordPreview=null,extrasLoad=0;
 const zeroConfirmed=new Set(),recsHidden=new Set();

 root.classList.add('settlement-view');
 // Сверка менеджера (fin) — редизайн «Решение → Расчёт → Разбор по дням».
 // Те же крючки данных, что у прежней ленты: карта, лента и панель решения.
 const FIN_MARKUP=`
  <section class="gr-head" aria-label="Решение по записи" data-gr-head></section>
  <section class="settlement-panel gr-calc" aria-label="Что попадёт в расчёт" data-gr-calc></section>
  <div class="settlement-workspace gr-workspace" data-settlement-workspace>
   <section class="settlement-panel settlement-timeline-card gr-days-card" aria-label="Разбор по дням">
    <header class="settlement-panel-head">
     <h3>Разбор по дням</h3>
     <span class="settlement-panel-sub" data-settlement-timeline-sub></span>
     <div class="lane-filters" role="group" aria-label="Показать в списке" data-lane-filters hidden></div>
     <div class="settlement-panel-tools">
      <div class="seg gr-view" role="group" aria-label="Вид разбора">
       <button type="button" class="btn ghost sm" data-gr-view="graph" aria-pressed="false">График</button><button type="button" class="btn ghost sm" data-gr-view="list" aria-pressed="false">Список</button>
      </div>
      <button type="button" class="btn ghost settlement-map-toggle-phone" data-settlement-map-toggle aria-expanded="false">Карта</button>
     </div>
    </header>
    <div class="settlement-timeline-scroll" data-settlement-scroll>
     <div class="gr-days" data-gr-days></div>
     <ol class="settlement-timeline" data-settlement-timeline></ol>
     <details class="fin-stop-tools settlement-track-tools" data-settlement-track-tools><summary>Другие действия с треком</summary><div class="settlement-issue-actions">
      <button type="button" class="btn ghost" data-settlement-dissect="stops">Стоянки и ручные посещения</button>
      <button type="button" class="btn ghost" data-settlement-dissect="route">Участки дороги на маршруте</button>
      <button type="button" class="btn ghost" data-gps-rebuild hidden>Повторить достройку</button>
     </div></details>
    </div>
   </section>
   <div class="gr-side">
    <section class="settlement-panel settlement-map-wrap" aria-label="Карта выезда">
     <header class="settlement-panel-head">
      <h3>Карта выезда</h3>
      <span class="settlement-panel-sub" data-settlement-map-sub></span>
      <button type="button" class="btn ghost sm gr-map-open" data-gr-map-open>Открыть карту</button>
      <button type="button" class="btn ghost settlement-map-close-phone" data-settlement-map-close aria-label="Закрыть карту">×</button>
     </header>
     <div class="settlement-map-host">
      <div class="settlement-map-canvas" data-settlement-map-canvas></div>
      <div class="journal-timeline-host" data-settlement-map-timeline></div>
     </div>
     <div class="settlement-map-detail" data-settlement-map-detail hidden></div>
    </section>
    <section class="settlement-panel gr-panel" aria-label="Подробности" data-gr-panel></section>
   </div>
  </div>
  <div class="gr-scrim" data-gr-scrim hidden></div>
  <div class="settlement-below" hidden>
   <section class="settlement-panel" aria-label="Разбивка по заявкам" data-settlement-allocation></section>
   <section class="settlement-panel" aria-label="Работы по выезду" data-settlement-orders></section>
  </div>
  <button type="button" hidden data-settlement-map-collapse aria-expanded="true">Свернуть карту</button>
  <div class="settlement-mobile-footer" data-settlement-cta-phone></div>
  <p class="err" data-settlement-error role="alert" hidden></p>
 `;
 if(fin)root.classList.add('gps-record');
 root.innerHTML=fin?FIN_MARKUP:`
  <div class="settlement-summary-wrap">
   <section class="settlement-summary" aria-label="Сводка сверки выезда">
    <div class="settlement-decision" data-settlement-banner></div>
    <div class="settlement-summary-body">
     <dl class="settlement-metrics" data-settlement-metrics></dl>
     <div class="settlement-action-desk" data-settlement-cta-desk></div>
    </div>
   </section>
  </div>
  <div class="settlement-workspace" data-settlement-workspace>
   <section class="settlement-panel settlement-timeline-card" aria-label="Маршрут и остановки">
    <header class="settlement-panel-head">
     <h3>Маршрут и остановки</h3>
     <span class="settlement-panel-sub" data-settlement-timeline-sub></span>
     <div class="lane-filters" role="group" aria-label="Показать в ленте" data-lane-filters hidden></div>
     <div class="settlement-panel-tools">
      <button type="button" class="btn ghost settlement-map-collapse-desk" data-settlement-map-collapse aria-expanded="true">Свернуть карту</button>
      <button type="button" class="btn ghost settlement-map-toggle-phone" data-settlement-map-toggle aria-expanded="false">Карта</button>
     </div>
    </header>
    <div class="settlement-timeline-scroll" data-settlement-scroll>
     <ol class="settlement-timeline" data-settlement-timeline></ol>
     <details class="fin-stop-tools settlement-track-tools" data-settlement-track-tools><summary>Действия с треком</summary><div class="settlement-issue-actions">
      <button type="button" class="btn ghost" data-settlement-dissect="stops">Стоянки и ручные посещения</button>
      <button type="button" class="btn ghost" data-settlement-dissect="route">Участки дороги на маршруте</button>
      <button type="button" class="btn ghost" data-gps-rebuild hidden>Повторить достройку</button>
     </div></details>
    </div>
   </section>
   <section class="settlement-panel settlement-map-wrap" aria-label="Карта записи">
    <header class="settlement-panel-head">
     <h3>Карта записи</h3>
     <span class="settlement-panel-sub" data-settlement-map-sub></span>
     <button type="button" class="btn ghost settlement-map-close-phone" data-settlement-map-close aria-label="Закрыть карту">×</button>
    </header>
    <div class="settlement-map-host">
     <div class="settlement-map-canvas" data-settlement-map-canvas></div>
     <div class="journal-timeline-host" data-settlement-map-timeline></div>
    </div>
    <div class="settlement-map-detail" data-settlement-map-detail></div>
   </section>
  </div>
  <div class="settlement-below">
   <section class="settlement-panel" aria-label="Разбивка по заявкам" data-settlement-allocation></section>
   <section class="settlement-panel" aria-label="Работы по выезду" data-settlement-orders></section>
  </div>
  <div class="settlement-mobile-footer" data-settlement-cta-phone></div>
  <p class="err" data-settlement-error role="alert" hidden></p>
 `;

 const workspace=root.querySelector('[data-settlement-workspace]');
 const mapCanvas=root.querySelector('[data-settlement-map-canvas]');
 const mapTimeline=root.querySelector('[data-settlement-map-timeline]');
 const mapWrap=root.querySelector('.settlement-map-wrap');
 const scrollBox=root.querySelector('[data-settlement-scroll]');
 const laneFilterEl=root.querySelector('[data-lane-filters]');
 let laneFilter='all';
 laneFilterEl.addEventListener('click',e=>{const key=e.target.closest('[data-lane-filter]')?.dataset.laneFilter;if(!key||key===laneFilter||editor)return;laneFilter=key;render();});
 const errBox=root.querySelector('[data-settlement-error]');

 function setError(msg){
  errBox.textContent=msg||'';
  errBox.hidden=!msg;
 }

 function peopleList(){
  const raw=typeof ctx.people==='function'?ctx.people():Array.isArray(ctx.people)?ctx.people:[];
  return raw.filter(p=>p&&p.id&&(p.role==='engineer'||p.id===state.trip?.lead_engineer||(state.trip?.engineer_ids||[]).includes(p.id)));
 }

 function ensureMap(){
  if(mapView||destroyed)return;
  mapView=mountJournalRoute(mapCanvas,{
   trip:state.trip,
   track:state.track,
   stays:state.stays,
   jobs:state.jobs,
   leaflet:ctx.leaflet?.(),
   makeBase:ctx.makeTrackBase,
   mini:true,
   selectedStopId:activeEventId||null,
   onDrive:fin?segment=>{if(segment)segmentClick(segment);}:null,
   onExpand:()=>mapView?.openFullscreen?.(),
   onStop:stayId=>{
    if(fin)return selectStop(stayId);
    activeEventId=stayId;
    ctx.onSelectStop?.(stayId);
    render();
    const el=root.querySelector(`[data-settlement-event="${cssEsc(stayId)}"]`);
    el?.scrollIntoView?.({block:'nearest',behavior:'smooth'});
   }
  });
  paintMapTimeline();
 }

 function paintMapTimeline(){
  const left=mapTimeline.scrollLeft;
  timelineView?.destroy();
  mapTimeline.innerHTML=timelineHTML(state.trip,state.track,state.stays);
  mapTimeline.querySelectorAll('[data-journal-stop]').forEach(btn=>{
   btn.onclick=()=>{
    const sid=btn.dataset.journalStop;
    activeEventId=sid;
    ctx.onSelectStop?.(sid);
    render();
    root.querySelector(`[data-settlement-event="${cssEsc(sid)}"]`)?.scrollIntoView?.({block:'nearest'});
   };
  });
  timelineView=wireJournalTimeline(mapTimeline);
  floatJournalTimeline(mapTimeline,true);
  mapTimeline.scrollLeft=left;
  mapTimeline.querySelectorAll('[data-journal-stop]').forEach(b=>b.classList.toggle('is-selected',b.dataset.journalStop===activeEventId));
  timelineView?.syncSelected?.();
 }

 function renderCtaButton(model){
  const unresolvedCount=model.unresolved.length;
  const status=state.trip?.status||'';
  const tripDone=status==='done';
  const tripFinished=status==='finished';
  const reviewOrders=(state.orders||[]).filter(o=>o.status==='review');

  if(unresolvedCount>0){
   const label=`Решить ${unresolvedCount} ${plural(unresolvedCount,'вопрос','вопроса','вопросов')} ↓`;
   return `<button type="button" class="btn amber" data-settlement-primary="next-issue">${label}</button>`;
  }
  if(ctx.editable&&tripFinished){
   return `<button type="button" class="btn amber" data-settlement-primary="accept" ${saving?'disabled':''}>${saving?'Принимаем…':'Принять выезд'}</button>`;
  }
  if(ctx.editable&&drafts.size>0){
   return `<button type="button" class="btn amber" data-settlement-primary="accept" ${saving?'disabled':''}>${saving?'Сохраняем…':'Сохранить решения'}</button>`;
  }
  if(tripDone&&reviewOrders.length>0){
   return `<button type="button" class="btn amber" data-settlement-primary="review-orders">К приёмке работ (${reviewOrders.length}) →</button>`;
  }
  if(tripDone){
   return `<button type="button" class="btn" data-settlement-primary="open-trip">Выезд принят · открыть →</button>`;
  }
  return `<button type="button" class="btn" data-settlement-primary="open-trip">Открыть выезд →</button>`;
 }

 function render(){
  if(destroyed)return;
  if(fin){renderFin();return;}
  const savedScroll=scrollBox.scrollTop;
  const model=buildSettlementModel({...state,drafts});

  // 1. Banner
  const banner=root.querySelector('[data-settlement-banner]');
  const unresolvedCount=model.unresolved.length;
  const status=state.trip?.status||'';
  const tripDone=status==='done';
  const tripFinished=status==='finished';
  banner.classList.remove('is-warning','is-neutral');
  if(!ctx.editable){
   banner.classList.add('is-neutral');
   banner.innerHTML=`<span>Только просмотр</span><span class="settlement-decision-scope">Стоянок: ${model.effectiveStays.length}</span>`;
  }else if(unresolvedCount>0){
   banner.classList.add('is-warning');
   banner.innerHTML=`<span>Нужно решить ${unresolvedCount} ${plural(unresolvedCount,'вопрос','вопроса','вопросов')} перед принятием</span><span class="settlement-decision-scope">${drafts.size?'Черновик изменений: '+drafts.size:''}</span>`;
  }else if(tripDone&&drafts.size===0){
   banner.innerHTML=`<span>Выезд принят и сверен</span><span class="settlement-decision-scope">Все стоянки (${model.effectiveStays.length}) обработаны</span>`;
  }else if(tripFinished){
   banner.innerHTML=`<span>Готово к принятию</span><span class="settlement-decision-scope">${drafts.size?'Несохранённых решений: '+drafts.size:'Все стоянки проверены'}</span>`;
  }else{
   banner.classList.add('is-neutral');
   banner.innerHTML=`<span>Выезд ещё не завершён</span><span class="settlement-decision-scope">${drafts.size?'Черновик изменений: '+drafts.size:'Принятие доступно после завершения выезда'}</span>`;
  }

  // 2. KPI metrics (non-financial: Пробег, Труд на объектах, Сверка стоянок)
  const resolvedCount=model.effectiveStays.length-unresolvedCount;
  const metricsEl=root.querySelector('[data-settlement-metrics]');
  metricsEl.dataset.metricCount='3';
  metricsEl.innerHTML=`
   <div class="settlement-metric"><dt>Пробег</dt><dd>${esc(fmtNum(model.totalKm))}<small>км</small></dd><span class="settlement-metric-note">GPS ${esc(kmText(model.amounts.gps))} · восст. ${esc(kmText(model.amounts.restored))}</span></div>
   <div class="settlement-metric"><dt>Труд на объектах</dt><dd>${esc(fmtNum(model.totalPersonHours))}<small>чел·ч</small></dd><span class="settlement-metric-note">${model.approved.length} ${plural(model.approved.length,'стоянка','стоянки','стоянок')} · ${esc(durationText(model.totalStopMinutes))}</span></div>
   <div class="settlement-metric"><dt>Сверка стоянок</dt><dd>${resolvedCount} / ${model.effectiveStays.length}</dd><span class="settlement-metric-note">${unresolvedCount?`Осталось: ${unresolvedCount}`:'Вопросов нет'}</span></div>
  `;

  // 3. Primary CTA (desktop + mobile)
  const ctaHtml=renderCtaButton(model);
  root.querySelector('[data-settlement-cta-desk]').innerHTML=ctaHtml;
  root.querySelector('[data-settlement-cta-phone]').innerHTML=ctaHtml;

  // 4. Timeline header & items
  root.querySelector('[data-settlement-timeline-sub]').textContent=`${model.effectiveStays.length} ${plural(model.effectiveStays.length,'стоянка','стоянки','стоянок')}${unresolvedCount?' · '+unresolvedCount+' к решению':''}`;
  root.querySelector('[data-settlement-map-sub]').textContent=`GPS ${kmText(model.amounts.gps)} · всего ${kmText(model.totalKm)}`;

  const listEl=root.querySelector('[data-settlement-timeline]');
  const engineers=peopleList();
  if(!model.timeline.length){
   listEl.innerHTML='<li class="settlement-empty hint">Остановок и участков трека в этой записи пока нет.</li>';
  }else{
   listEl.innerHTML=model.timeline.map(item=>{
    const stay=item.stay;
    const isIssue=!stay._resolved;
    const showControls=ctx.editable&&(isIssue||editingResolvedId===stay.id);
    const selected=activeEventId===stay.id;
    const nodeCls=isIssue?'is-issue':stay.status==='approved'?'is-stop':'is-rejected';
    const nodeChar=isIssue?'!':stay.status==='approved'?'✓':'×';
    const title=stopTitle(stay,state.jobs,stay._index);
    const statusText=isIssue?'Требует решения':stay.status==='approved'?(stay._draft?'Подтверждено (черновик)':'Подтверждено'):(stay._draft?'Не учитывается (черновик)':'Не учитывается');
    const chosenJobId=pendingJobChoice.has(stay.id)
     ?pendingJobChoice.get(stay.id)
     :(stay.job_id||(model.candidateJobs.length===1?model.candidateJobs[0].id:''));
    const chosenJobLabel=model.candidateJobs.find(j=>j.id===chosenJobId)?.label||'заявку';
    const effectiveCrew=pendingCrewChoice.has(stay.id)?pendingCrewChoice.get(stay.id):stay._crew;
    const canApprove=Boolean(chosenJobId)&&effectiveCrew.length>0;
    const jobPicker=model.candidateJobs.length>1
     ?`<select data-settlement-job="${esc(stay.id)}" aria-label="Заявка для остановки ${stay._index+1}"><option value="" ${!chosenJobId?'selected':''}>Выберите заявку…</option>${model.candidateJobs.map(j=>`<option value="${esc(j.id)}" ${j.id===chosenJobId?'selected':''}>${esc(j.label)}</option>`).join('')}</select>`
     :'';
    const crewPicker=showControls&&engineers.length
     ?`<fieldset class="settlement-crew-picker"><legend>Состав стоянки (${effectiveCrew.length})</legend><div class="settlement-crew-list">${engineers.map(p=>`<label><input type="checkbox" data-settlement-crew="${esc(stay.id)}" value="${esc(p.id)}" ${effectiveCrew.includes(p.id)?'checked':''}> ${esc(p.full_name||p.name||p.email||'Инженер')}</label>`).join('')}</div></fieldset>`
     :'';
    const conflictNote=stay._conflicts?.length
     ?`<p class="settlement-conflict-note">Конфликт времени: стоянка пересекается с движением (${stay._conflicts.length}). <button type="button" class="btn ghost sm" data-settlement-dissect-stop="${esc(stay.id)}">Проверить в разборе →</button></p>`
     :'';
    const crewWarn=effectiveCrew.length===0&&showControls
     ?'<p class="settlement-conflict-note">Не указан экипаж стоянки — отметьте хотя бы одного инженера.</p>'
     :'';
    return `<li class="settlement-event${isIssue?' has-issue':''}" data-settlement-event="${esc(stay.id)}" data-stop-status="${esc(stay.status||'detected')}">
     <button type="button" class="settlement-event-row" data-settlement-pick-stop="${esc(stay.id)}" aria-pressed="${selected}">
      <span class="settlement-time">${esc(clock(stay.stay_from))}</span>
      <span class="settlement-node ${nodeCls}" aria-hidden="true">${nodeChar}</span>
      <span class="settlement-event-name"><strong>${esc(title)}</strong><small>${esc(statusText)} · ${esc(intervalText(stay.stay_from,stay.stay_to))}</small></span>
      <span class="settlement-event-val">${esc(durationText(stay._minutes))}<span>${stay.status==='rejected'?'не в учёте':fmtNum(stay._personHours)+' чел·ч'}</span></span>
     </button>
     ${showControls?`<div class="settlement-issue-body">
      <p>${isIssue?'Подтвердите рабочую стоянку по заявке или исключите её из учёта.': 'Измените решение по стоянке или настройте состав экипажа в разборе трека.'}</p>
      ${conflictNote}${crewWarn}${crewPicker}
      <div class="settlement-issue-actions">
       ${jobPicker}
       <button type="button" class="btn settlement-confirm-btn" data-settlement-approve="${esc(stay.id)}" ${canApprove?'':'disabled'}>Подтвердить${chosenJobId?' · '+esc(chosenJobLabel):''}</button>
       <button type="button" class="btn ghost" data-settlement-reject="${esc(stay.id)}">Не учитывать</button>
      </div>
      <div class="settlement-issue-actions">
       ${stayTools(stay.id)}
       ${!isIssue?`<button type="button" class="btn ghost" data-settlement-close-edit="${esc(stay.id)}">Свернуть</button>`:''}
      </div>
     </div>`:selected?`<div class="settlement-issue-body">
      ${conflictNote}
      <div class="settlement-issue-actions">
       ${ctx.editable?`<button type="button" class="btn ghost" data-settlement-edit-stop="${esc(stay.id)}">Изменить решение</button>`:''}
       ${stayTools(stay.id)}
      </div>
     </div>`:''}
    </li>`;
   }).join('');
  }
  scrollBox.scrollTop=savedScroll;

  // 5. Map footer detail
  const mapDetail=root.querySelector('[data-settlement-map-detail]');
  const activeStop=model.effectiveStays.find(s=>s.id===activeEventId);
  if(activeStop){
   mapDetail.innerHTML=`<div><strong>${esc(stopTitle(activeStop,state.jobs,activeStop._index))}</strong><p>${esc(intervalText(activeStop.stay_from,activeStop.stay_to))} · экипаж ${activeStop._crew.length} чел.</p></div><strong>${esc(durationText(activeStop._minutes))}</strong>`;
  }else{
   mapDetail.innerHTML=`<div><strong>Весь маршрут записи</strong><p>${esc(intervalText(state.trip?.started_at,state.trip?.finished_at))}</p></div><strong>${esc(kmText(model.totalKm))}</strong>`;
  }

  // 6. Allocation breakdown card (non-financial: 2 columns + Stage 2 placeholder)
  const allocBox=root.querySelector('[data-settlement-allocation]');
  const rows=[...model.allocationRows,...(model.unallocatedRow?[model.unallocatedRow]:[])];
  const totH=round2(rows.reduce((s,r)=>s+r.personHours,0));
  allocBox.innerHTML=`
   <header class="settlement-panel-head">
    <h3>Разбивка по заявкам</h3>
   </header>
   <div class="settlement-table-scroll">
    <table class="settlement-alloc-table" aria-label="Разбивка присутствия по заявкам">
     <thead><tr><th scope="col">Заявка</th><th scope="col">Стоянки, чел·ч</th></tr></thead>
     <tbody>${rows.length?rows.map(r=>`<tr><th scope="row">${esc(r.label)}</th><td>${esc(fmtNum(r.personHours))} чел·ч</td></tr>`).join(''):`<tr><td colspan="2">Связанные заявки не указаны.</td></tr>`}</tbody>
     <tfoot><tr><th scope="row">Итого</th><td>${esc(fmtNum(totH))} чел·ч</td></tr></tfoot>
    </table>
   </div>
  `;

  // 7. Linked orders card
  const ordersBox=root.querySelector('[data-settlement-orders]');
  ordersBox.innerHTML=`
   <header class="settlement-panel-head">
    <h3>Работы по выезду</h3>
    <span class="settlement-panel-sub">${state.orders.length} ${plural(state.orders.length,'задание','задания','заданий')}</span>
   </header>
   ${state.orders.length?`<ul class="settlement-orders-list">${state.orders.map(o=>`<li>
    <div class="settlement-order-meta"><strong>Задание №${esc(o.number)} · ${esc(o.title||'Без названия')}</strong><span>${esc(ORDER_STATUS[o.status]||o.status||'')}</span></div>
    <button type="button" class="btn ghost" data-settlement-open-order="${esc(o.id)}">${o.status==='review'?'Принять работы →':'Открыть задание →'}</button>
   </li>`).join('')}</ul>`:'<p class="hint settlement-empty">К этому выезду ещё не привязаны сервисные задания.</p>'}
  `;

  workspace.classList.toggle('is-map-collapsed',desktopMapCollapsed);
  const collapseBtn=root.querySelector('[data-settlement-map-collapse]');
  if(collapseBtn){
   collapseBtn.setAttribute('aria-expanded',String(!desktopMapCollapsed));
   collapseBtn.textContent=desktopMapCollapsed?'Показать карту':'Свернуть карту';
  }

  bind(model);
  mapView?.select(activeStop?.id||null);
  mapTimeline.querySelectorAll('[data-journal-stop]').forEach(b=>b.classList.toggle('is-selected',b.dataset.journalStop===activeStop?.id));
  timelineView?.syncSelected?.();
 }

 // A rebuild can replace stays, change durations or invalidate a task/crew
 // while the journal is open. Never pair a newer token with the old timeline.
 function draftKey(row){
  return JSON.stringify([state.trip.id,row,review.tasks?.map(t=>[t.task_id,t.job_id]),
   state.trip.lead_engineer,state.trip.engineer_ids,peopleList().map(p=>p.id)]);
 }
 function reviewDraft(){
  const row=reviewRow(activeEventId);
  if(!row||!finChoices.has(row.id))return null;
  return {id:row.id,key:draftKey(row),choice:finChoices.get(row.id),crew:pendingCrewChoice.get(row.id)};
 }
 async function loadReview({saved=null,nextId=null}={}){
  if(!fin||destroyed)return;
  const seq=++reviewLoad;
  const focusId=restoreDraft?.id;
  try{
   const [{data,error}]=await Promise.all([
    fin.db.rpc('fin_gps_review_view',{p_trip_id:state.trip.id}),
    saved?fin.onDecided?.(nextId,saved):null
   ]);
   if(destroyed||seq!==reviewLoad)return;
   if(error)throw error;
   if(!data||data.trip?.id!==state.trip.id)throw Error('Не удалось получить сверку этого выезда.');
   const revision=data.trip.workbench_revision;
   if(saved){
    state.trip.workbench_revision=saved.trip_revision;
    activeEventId=nextId;
    mapView?.refreshPresence?.();
    paintMapTimeline();
   }
   review=data;reviewError='';reviewNotice='';
   reviewBlock=!data.review_version||(revision!=null&&state.trip.workbench_revision!=null&&revision!==state.trip.workbench_revision)
    ?'Данные выезда изменились. Обновите сверку.':'';
   if(saved){
    const stays=new Set((data.stays||[]).map(r=>r.id));
    if(reviewBlock||stays.size!==state.stays.length||state.stays.some(s=>!stays.has(s.id))){
     reviewBlock='Решение сохранено. Выезд изменился. Обновите сверку.';
    }
   }
   if(!reviewBlock&&data.counts&&data.trip.status==='finished')fin.onCounts?.(data.counts);
   if(!reviewBlock&&restoreDraft){
    const row=reviewRow(restoreDraft.id);
    if(row&&review.editable&&!review.settled&&draftKey(row)===restoreDraft.key){
     finChoices.set(row.id,restoreDraft.choice);
     if(restoreDraft.crew)pendingCrewChoice.set(row.id,restoreDraft.crew);
     reviewNotice='Сверка обновлена. Проверьте черновик перед сохранением.';
    }else{
     reviewNotice=row?'Данные изменились. Проверьте решение заново.':'Стоянки больше нет в записи. Проверьте список.';
     if(!row)activeEventId=null;
    }
    restoreDraft=null;
   }
  }catch(error){
   if(destroyed||seq!==reviewLoad)return;
   if(saved)reviewBlock='Решение сохранено. Не удалось загрузить новые данные. Обновите сверку.';
   else{review=null;reviewError=parseFinError(error).message;}
  }
  if(saved)finSaving=null;
  render();
  if(saved&&!reviewBlock){
   const active=root.querySelector('[data-settlement-event].is-current [data-settlement-pick-stop]');
   active?.scrollIntoView?.({block:'nearest',inline:'nearest'});
  }else if(focusId&&activeEventId===focusId){
   root.querySelector('[data-fin-stay]')?.scrollIntoView?.({block:'center'});
  }
  if(review)void loadExtras();
 }

 function reviewRow(id){return review?.stays?.find(r=>r.id===id)||null;}
 function choiceFor(row){
  if(!finChoices.has(row.id)){
   const saved=!row.automatic&&row.status==='detected'&&review?.editor?.history?.find(h=>h.change.stay_id===row.id)?.change;
   const previous=saved?.prior_split?.rows?.length?saved.prior_split:row.split;
   finChoices.set(row.id,initialChoice({...row,split:previous},review?.tasks||[]));
  }
  return finChoices.get(row.id);
 }
 // Protect both automatic and previously signed choices, including after
 // collapsing an edited stop or reopening a settled trip.
 function editedDefault(){
  return review?.stays?.find(row=>{
   if((!row.automatic&&!['approved','rejected'].includes(row.status))||!finChoices.has(row.id))return false;
   const proposal=initialChoice(row,review.tasks||[]);
   const next=decidePayload(row,finChoices.get(row.id),pendingCrewChoice.get(row.id)||row.crew_ids);
   const previous=decidePayload(row,proposal,row.crew_ids);
   return JSON.stringify(previous)!==JSON.stringify(next);
  });
 }
 function openRows(){
  const order=new Map((state.stays||[]).map(s=>[s.id,Date.parse(s.stay_from)||0]));
  return (review?.stays||[]).filter(r=>r.open??!['approved','rejected'].includes(r.status)).sort((a,b)=>(order.get(a.id)||0)-(order.get(b.id)||0));
 }
 function nextOpenAfter(id){
  const rows=openRows().filter(r=>r.id!==id);
  if(!rows.length)return null;
  const from=Date.parse(state.stays.find(s=>s.id===id)?.stay_from)||0;
  return rows.find(r=>(Date.parse(state.stays.find(s=>s.id===r.id)?.stay_from)||0)>from)||rows[0];
 }
 function decisionLabel(row){
  if(!row)return 'Требует решения';
  if(row.missing_crew)return 'Укажите исполнителей стоянки';
  if(row.status==='rejected'||row.decision==='ignore')return 'Не учитывается';
  if(row.status!=='approved'&&!row.automatic)return 'Требует решения';
  const rows=row.split?.rows||[];
  const tasks=review?.tasks||[];
  if(!rows.length)return 'Подтверждено · выберите задание';
  return rows.map(r=>{const t=tasks.find(x=>x.task_id===r.task_id);return (t?'№'+t.number:'Задание')+' · '+hoursText(r.hours);}).join(', ');
 }
 function selectStop(id,{scroll=true}={}){
  if(editor)return;
  if(id!==activeEventId)reviewNotice='';
  activeEventId=id;activeRoadId=null;phonePanel=!!id;ctx.onSelectStop?.(id);
  const stay=id&&state.stays.find(s=>s.id===id);
  if(stay)openDay(stay.stay_from);
  mapView?.clearRoad?.();
  render();
  if(!scroll||!id)return;
  const node=finView==='list'?root.querySelector(`[data-settlement-event="${cssEsc(id)}"]`):root.querySelector(`[data-gr-days] [data-gr-stay="${cssEsc(id)}"]`);
  node?.scrollIntoView?.({block:'nearest',behavior:'smooth'});
 }
 // Участок дороги выбирается как стоянка: панель справа, отрезок на карте.
 function selectRoad(id,legIndex=null){
  if(editor||!review)return;
  reviewNotice='';
  const item=id?feedItems.find(x=>x.id===id):null;
  activeRoadId=item?.id||null;
  if(activeRoadId){activeEventId=null;ctx.onSelectStop?.(null);}
  const legs=item?editLegs(state.track,review).filter(l=>item.legs.includes(l.index)):[];
  activeLegIndex=legIndex??(legs.find(l=>l.pending)||legs[0])?.index??null;
  phonePanel=!!item;
  if(item)openDay(item.from);
  render();
  const leg=legs.find(l=>l.index===activeLegIndex);
  if(leg)mapView?.focusRoad?.({id:item.id,start_at:leg.s.fromTs,end_at:leg.s.toTs,segment:leg.s});
  else if(item)mapView?.focusRoad?.({id:item.id,start_at:item.from,end_at:item.to});
  else mapView?.clearRoad?.();
 }
 function closePanel(){
  if(editor)return;
  activeEventId=null;activeRoadId=null;phonePanel=false;ctx.onSelectStop?.(null);
  mapView?.clearRoad?.();render();
 }
 function stepPanel(delta){
  if(activeEventId){
   const order=state.stays.slice().sort((a,b)=>Date.parse(a.stay_from)-Date.parse(b.stay_from));
   const i=order.findIndex(s=>s.id===activeEventId),next=order[i+delta];
   if(next)selectStop(next.id);
  }else if(activeRoadId){
   const order=feedItems.filter(x=>x.kind==='road'&&x.legs?.length);
   const i=order.findIndex(x=>x.id===activeRoadId),next=order[i+delta];
   if(next)selectRoad(next.id);
  }
 }
 async function loadExtras(){
  if(!fin?.db||destroyed||!state.trip?.id)return;
  const seq=++extrasLoad,id=state.trip.id;
  const safe=async(name,args)=>{try{const r=await fin.db.rpc(name,args);return r?.error?null:r?.data??null;}catch{return null;}};
  const [plan,preview]=await Promise.all([
   recordPlan?.__trip===id?recordPlan:safe('fin_trip_view',{p_trip_id:id}),
   ['finished','done'].includes(review?.trip?.status||state.trip?.status)?safe('fin_trip_accept_preview',{p_trip_id:id,p_fact_nights:null}):null
  ]);
  if(destroyed||seq!==extrasLoad)return;
  recordPlan=plan&&typeof plan==='object'?{...plan,__trip:id}:null;
  recordPreview=preview&&preview.trip_id===id?preview:null;
  if(!editor)render();
 }
 function selectedCrew(row){
  if(pendingCrewChoice.has(row.id))return pendingCrewChoice.get(row.id);
  if(row.missing_crew)return [];
  const stay=state.stays.find(s=>s.id===row.id)||row;
  if(row.crew_ids?.length)return row.crew_ids;
  const available=new Set(peopleList().map(p=>p.id));
  return [...new Set([state.trip?.lead_engineer,...stayCrew(stay,state.trip)])].filter(id=>id&&available.has(id));
 }
 async function finDecide(row,override=null){
  if(destroyed||finSaving||reviewBlock||!review?.editable||!review.review_version||row!==reviewRow(row.id))return;
  reviewNotice='';
  const choice={...choiceFor(row),...(override||{})};
  const crew=choice.decision==='ignore'?null:selectedCrew(row);
  const error=choiceError(row,choice,review?.tasks||[])||
    (crew&&!crew.length&&(row.missing_crew||pendingCrewChoice.has(row.id))?'Укажите исполнителей стоянки.':'');
  if(error){finErrors.set(row.id,error);render();return;}
  finErrors.delete(row.id);finSaving=row.id;render();
  try{
   const {data:saved,error:rpcError,status}=await fin.db.rpc('fin_stay_decide',{
    p_operation_id:finOperationId('stay'),p_review_version:review.review_version,...decidePayload(row,choice,crew)
   });
   if(destroyed)return;
   if(rpcError)throw Object.assign(new Error(rpcError.message),rpcError,{status});
   finChoices.delete(row.id);pendingCrewChoice.delete(row.id);
   if(!saved||saved.stay_id!==row.id||!Number.isInteger(saved.trip_revision)){
    reviewBlock='Сервер не подтвердил сохранение. Обновите сверку и проверьте стоянку.';
    finSaving=null;render();return;
   }
   await loadReview({saved,nextId:nextOpenAfter(row.id)?.id||null});
  }catch(e){
   if(destroyed)return;
   const parsed=parseFinError(e);
   if(parsed.code==='revision_conflict'||e?.code==='PT409'||e?.code==='40001'){
    reviewBlock='Сверка изменилась. Решение не сохранено. Обновите сверку.';
   }else if(e?.status===0||e?.status>=500||/timeout|timed out|failed to fetch|networkerror/i.test(parsed.message)){
    // A disconnected client cannot know whether the write reached the server.
    reviewBlock='Сервер не подтвердил сохранение. Обновите сверку и проверьте стоянку.';
   }else finErrors.set(row.id,parsed.message);
   finSaving=null;render();
  }
 }

 function segmentClick(seg){
  if(!fin||!review||destroyed)return;
  const all=editLegs(state.track,review);
  const leg=seg?all.find(l=>l.s===seg):all.find(l=>l.pending)||all[0];
  if(!leg){reviewNotice='Участок подтверждён GPS. Дороги для правки нет.';render();return;}
  const item=feedItems.find(x=>x.legs?.includes(leg.index));
  if(!item)return openEditor({chosen:leg});
  selectRoad(item.id,leg.index);
 }
 async function refreshEdited(saved){
  const fresh=await fin.refreshTrack(saved);
  if(destroyed)return fresh;
  ++reviewLoad;
  Object.assign(state.trip,fresh.trip);
  state.track=fresh.track;state.stays=fresh.stays;review=fresh.review;
  const summary=saved?.summary;
  if(summary?.stay_id){
   const row=reviewRow(summary.stay_id);
   const oldChoice=finChoices.get(summary.stay_id);
   if(row){
    const next=initialChoice({...row,split:summary.prior_split||row.split},review.tasks);
    const previous=oldChoice||next;
    const touched=new Set(summary.parts.map(p=>p.key));
    const choices=row.recovery_parts.map((p,i)=>touched.has(p.key)?{recovery:'full',partial:p.minutes}:previous.intervals?.[i]||next.intervals?.[i]);
    if(choices.length===1)Object.assign(next,choices[0]);else next.intervals=choices;
    if(oldChoice)Object.assign(next,{decision:oldChoice.decision,task:oldChoice.task,split:oldChoice.split});
    finChoices.set(row.id,next);finErrors.delete(row.id);
   }
  }
  reviewBlock='';
  reviewNotice=saved?(summary?.stay_id?'Время исправлено. Подтвердите часы стоянки.':'Дорога обновлена. Решения по стоянкам сохранены.'):'Сверка обновлена. Проверьте черновик.';
  mapView?.refreshTrack?.(state.track);paintMapTimeline();render();
  void loadExtras();
  return {...fresh,legs:editLegs(state.track,review)};
 }
 function openEditor({sid,road,chosen,origin}){
  if(!review||editor||finSaving||reviewBlock||destroyed)return;
  const all=editLegs(state.track,review);
  const linked=(stay,leg)=>stay?.presence_evidence?.recovery_parts?.some(p=>sameGap(p,leg?.s));
  const stop=state.stays.find(s=>s.id===sid);
  const legs=sid?all.filter(l=>linked(stop,l)):road?all.filter(l=>road.legs.includes(l.index)):all;
  const leg=legs.find(l=>l.index===chosen?.index)||legs.find(l=>l.pending)||legs[0];
  if(!leg&&!stop){
   if(road)mapView?.focusRoad?.({id:road.id,start_at:road.from,end_at:road.to});
   reviewNotice='В этом интервале нет достройки. Измеренный GPS-путь защищён.';render();return;
  }
  road=road||(!sid&&leg?feedItems.find(x=>x.legs?.includes(leg.index)):null);
  const stay=stop||state.stays.find(s=>linked(s,leg));
  const name=stay?stopTitle(stay,state.jobs,state.stays.indexOf(stay)):'';
  const title=road&&leg?'Отрезок дороги '+kyivClock(leg.s.fromTs)+'–'+kyivClock(leg.s.toTs):name||'Участок дороги';
  const focusSelector=sid?'[data-gr-panel] [data-settlement-dissect-stop]':road?'[data-gr-panel] [data-gr-edit-road]':'[data-settlement-track-tools] summary';
  if(leg)mapView?.focusRoad?.({id:road?.id||leg.id,start_at:leg.s.fromTs,end_at:leg.s.toTs,segment:leg.s,preserveViewport:true});
  // Шире телефона правка раскрывается в панели справа, вместо подробностей стоянки
  // или участка, а карта участка встаёт в «Карту выезда». На телефоне — окно.
  if(sid){activeEventId=sid;activeRoadId=null;}
  else if(road){activeRoadId=road.id;activeEventId=null;activeLegIndex=leg?.index??null;}
  const wide=(root.ownerDocument.defaultView?.innerWidth||0)>760;
  if(wide&&(sid||road)){phonePanel=false;render();}
  const anchor='[data-gr-panel] [data-gr-editor-host]';
  const host=wide&&(sid||road)?root.querySelector(anchor):null;
  const mapDock=host&&mapWrap.getClientRects().length?root.querySelector('.settlement-map-host'):null;
  editor=openGpsEditor({root,host,mapDock,trip:state.trip,track:state.track,stay:stay?globalThis.structuredClone(stay):null,
   legs,leg,review,fin,title,stopName:name,pane:sid?'stop':'road',readonly:!review.editable||!ctx.editable||review.settled,
   leaflet:ctx.leaflet,makeBase:ctx.makeTrackBase,
   switchLeg:next=>openEditor({sid,road,chosen:next}),
   onConflict:()=>refreshEdited(),
   onSaved:async saved=>{
    if(destroyed)return;
    try{await refreshEdited(saved);}
    catch{reviewBlock='Правка записана. Обновите сверку для просмотра.';render();}
   },
   onClose:()=>{
    editor=null;
    if(destroyed)return;
    mapView?.clearRoad?.();
    render();
    const target=origin?.isConnected&&origin.getClientRects().length?origin:root.querySelector(focusSelector);
    target?.focus({preventScroll:true});
   }});
  if(host){editor.anchor=anchor;render();}
 }

 function isOpen(row){return !row||(row.open??!['approved','rejected'].includes(row.status));}
 function splitTitle(title){const i=String(title).indexOf(' · ');return i>0?[title.slice(0,i),title.slice(i+3)]:[title,''];}
 // Отрезок дороги в ленте: тонкая связка между стоянками. Линия — источник пути,
 // подпись — что с ним сделали. Править можно только достроенные участки.
 function laneRoad(item,roads,{canEdit,edits,people}){
  const pieces=roads.filter(l=>item.legs.includes(l.index));
  const mode=pieces.find(l=>l.s.gps_mode)?.s.gps_mode||'';
  const minutes=Math.max(0,Math.round((Date.parse(item.to)-Date.parse(item.from))/60000));
  const total=(Number(item.km)||0)+(Number(item.lineKm)||0);
  const dist=total>0?fmtNum(total)+' км':'пробег не измерен';
  let kind='gps',label='По GPS',text=[finDuration(minutes),dist];
  if(mode==='defer'){kind='defer';label='Не уточнён';text=[finDuration(minutes),'пробег не указан'];}
  else if(mode==='manual'){kind='manual';label='Вручную';text.push(pieces.find(l=>l.s.gps_source)?.s.gps_source||'');}
  else if(mode==='reverse'){kind='rest';label='Обратный путь';}
  else if(mode==='route'){kind='rest';label='Путь исправлен';}
  else if(pieces.length){kind='rest';label=item.lineKm>0&&!item.km?'По прямой':'Достроено';}
  else if(!item.measured){kind='none';label='Нет данных GPS';text=[finDuration(minutes),'Движение и стоянка не подтверждены'];}
  text.unshift(kyivClock(item.from)+'–'+kyivClock(item.to));
  const flag=mode==='defer'?'Блокирует приёмку':pieces.some(l=>l.pending)||item.conflict?'Проверить':'';
  const keys=new Set(pieces.map(l=>l.key));
  const edit=edits.find(h=>h.change?.legs?.some?.(x=>keys.has(x.key)));
  let note='';
  if(edit){
   const who=people.find(p=>p.id===edit.actor);
   note=`Изменено: ${who?.full_name||who?.name||'менеджер'}, ${new Date(edit.recorded_at).toLocaleString('ru-RU',{timeZone:'Europe/Kyiv',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}${edit.change.before_km!=null?' · было '+kmText(edit.change.before_km):''}`;
  }
  const body=`<span class="lane-kind is-${kind}">${esc(label)}</span><span class="lane-text">${esc(text.filter(Boolean).join(' · '))}</span>${flag?`<span class="lane-flag${kind==='defer'?' is-block':''}">${esc(flag)}</span>`:''}`;
  const open=pieces.length?`<button type="button" class="lane-link" data-pick-road="${esc(item.id)}" aria-label="${esc(label+', '+clock(item.from)+'–'+clock(item.to)+'. '+(canEdit?'Править отрезок':'Посмотреть отрезок'))}">${body}<span class="lane-edit">${canEdit?'Править':'Подробнее'} ›</span></button>`:`<div class="lane-link is-static">${body}</div>`;
  return `<li class="lane-item is-road" data-settlement-road="${esc(item.id)}" data-road-kind="${kind}"><span class="lane-line is-${kind}" aria-hidden="true"></span><div class="lane-road-body">${open}${note?`<p class="lane-note">${esc(note)}</p>`:''}</div></li>`;
 }
 // Стоянка — карточка с номером, как метка на карте.
 function laneStop(item,{editable}){
  const stay=item.stay,row=reviewRow(stay.id),open=isOpen(row);
  const selected=activeEventId===stay.id;
  const autoTask=row?.automatic&&['task','split'].includes(row.decision);
  const nodeCls=open?'is-issue':row.status==='approved'||autoTask?'is-stop':'is-rejected';
  const parts=row?stayParts(row):{gps:0,recovery:0,parts:[]};
  const minutes=row?(row.status==='approved'||row.status==='rejected'?Number(row.minutes)||0:parts.gps+parts.recovery):0;
  const [title,work]=splitTitle(item.title);
  const label=decisionLabel(row);
  const chip=autoTask?['Авто','is-ok']:row?.automatic?['Без начисления','is-off']:row?.missing_crew?['Укажите исполнителей','is-open']:row?.status==='rejected'?['Не учитывается','is-off']:
   open?['Нужно решение','is-open']:row?.split?.rows?.length?['Учтена','is-ok']:['Выберите задание','is-open'];
  const detail=(row?.status==='approved'||autoTask)&&row.split?.rows?.length?label:row?.automatic?'Не учитывается':'';
  const sub=[work,detail].filter(Boolean).join(' · ');
  // Решение по стоянке — в панели справа (на телефоне — в листе снизу).
  const body='';
  return `<li class="lane-item lane-stop${open&&selected?' has-issue':''}${selected?' is-current':''}${row?.status==='rejected'?' is-off':''}" data-settlement-event="${esc(stay.id)}" data-stop-status="${esc(row?.status||'detected')}">
    <button type="button" class="lane-row" data-settlement-pick-stop="${esc(stay.id)}" aria-pressed="${selected}" aria-expanded="${selected}">
     <span class="settlement-node ${nodeCls}" aria-hidden="true">${item.index+1}</span>
     <span class="lane-main"><strong title="${esc(item.title)}">${esc(title)}</strong>${sub?`<small>${esc(sub)}</small>`:''}<span class="lane-time">${esc(clock(stay.stay_from))}–${esc(clock(stay.stay_to))}${parts.recovery&&(open||autoTask)?' · достройка '+esc(finDuration(parts.recovery)):''}</span><span class="lane-chip lane-chip-inline ${chip[1]}">${esc(chip[0])}</span></span>
     <span class="lane-side"><b>${esc(finDuration(minutes))}</b><span class="lane-chip ${chip[1]}">${esc(chip[0])}</span></span>
    </button>${body}</li>`;
 }

 function decidedPairs(row,st,calc){
  const tasks=review?.tasks||[];
  const label=(row?.split?.rows||[]).map(r=>{const t=tasks.find(x=>x.task_id===r.task_id);return 'в '+(t?.number!=null?'№'+t.number:'задании')+' · '+finDuration((Number(r.hours)||0)*60);}).join(', ');
  const who=row?.automatic?'система, авторасчёт':row&&['approved','rejected'].includes(row.status)?'менеджер':'—';
  if(st==='open')return [['Решение',row?.missing_crew?'укажите исполнителей стоянки':'нужно решение'],['Почему',row?.job_id?'система не уверена в задании или достройке':'стоянка без заявки']];
  if(st==='proposed')return [['Решение','система учтёт '+label+' при приёмке'],['Кто','система, авторасчёт']];
  if(st==='ignored')return [['Решение','не учитывается'],['Кто',row?.automatic?'система: стоянка вне объекта заявки':who]];
  if(st==='zero')return [['Решение','в задании с 0 ч'],['Кто',who]];
  return [['Решение',label||'учтена'],['Кто',who]];
 }
 function choiceDirty(row){
  if(!row||!finChoices.has(row.id)||!review)return false;
  const next=decidePayload(row,finChoices.get(row.id),pendingCrewChoice.get(row.id)||row.crew_ids);
  const base=decidePayload(row,initialChoice(row,review.tasks||[]),row.crew_ids);
  return JSON.stringify(next)!==JSON.stringify(base);
 }
 function dayKeyOf(ts){const t=Date.parse(ts);return Number.isFinite(t)?kyivDate(t).slice(0,10):null;}
 function openDay(ts){const key=dayKeyOf(ts);if(!key)return;if(!expandedDays)expandedDays=new Set();expandedDays.add(key);}
 function renderPanel(calc,roads,{editable,canEdit}){
  const panelEl=root.querySelector('[data-gr-panel]');
  const stay=activeEventId?state.stays.find(s=>s.id===activeEventId):null;
  const item=!stay&&activeRoadId?feedItems.find(x=>x.id===activeRoadId):null;
  const editing=!!editor?.anchor;
  const active=!!(stay||item);
  panelEl.classList.toggle('is-editing',editing);
  panelEl.classList.toggle('is-active',active);
  // Пока сверку нужно обновить, лист не закрывает шапку и кнопку «Обновить сверку».
  const sheet=active&&phonePanel&&!reviewBlock;
  panelEl.classList.toggle('is-sheet',sheet);
  root.querySelector('[data-gr-scrim]').hidden=!sheet;
  if(stay){
   const row=reviewRow(stay.id),st=calc.states.get(stay.id)||'open';
   const choice=row?choiceFor(row):null,dirty=choiceDirty(row);
   const form=!row?'':editable&&!review.settled?`<div class="settlement-issue-body fin-stay-decide" data-fin-stay="${esc(stay.id)}">${decisionHTML(row,choice,{tasks:review.tasks||[],error:reviewBlock||finErrors.get(stay.id)||'',saving:finSaving===stay.id,blocked:!!reviewBlock||!!finSaving})}
     ${engineerPicker(stay)}</div>`:`<div class="settlement-issue-body"><div class="settlement-issue-actions">${stayTools(stay.id)}</div></div>`;
   panelEl.innerHTML=stayPanelHTML({stay,row,n:calc.numbers.get(stay.id)||state.stays.indexOf(stay)+1,state:st,
    where:stopTitle(stay,state.jobs,state.stays.indexOf(stay)),decided:decidedPairs(row,st,calc),form,
    impact:dirty?choiceImpact({row,choice,calc}):null,dirty,editing});
  }else if(item){
   const kind=roadKind(item,roads);
   const leg=kind.pieces.find(l=>l.index===activeLegIndex)||kind.pieces[0];
   const p=recordPreview,rate=p?.fact_cost?.km!=null&&Number(p.fact_km)>0?Number(p.fact_cost.km)/Number(p.fact_km):null;
   panelEl.innerHTML=roadPanelHTML({item,info:leg?roadInfo(leg):null,label:kind.label,kind:kind.kind,pieces:kind.pieces,legIndex:leg?.index,
    rate,currency:ctx.currency||'грн',canEdit,editing});
  }else panelEl.innerHTML=emptyPanelHTML();
 }

 function renderFin(){
  const amounts=buildSettlementModel({...state,drafts:new Map()}).amounts;
  const headEl=root.querySelector('[data-gr-head]'),calcEl=root.querySelector('[data-gr-calc]');
  const listEl=root.querySelector('[data-settlement-timeline]'),daysEl=root.querySelector('[data-gr-days]');
  const phoneCta=root.querySelector('[data-settlement-cta-phone]');
  root.classList.add('fin-gps-review');
  if(!review){
   const retry=reviewError?'<button type="button" class="btn" data-fin-retry>Повторить загрузку</button>':'';
   headEl.innerHTML=`<div class="gr-head-main"><div class="gr-status is-neutral" data-settlement-banner><span class="gr-status-icon" aria-hidden="true">i</span>
    <div class="gr-status-body"><h2>${reviewError?'Сверка не загрузилась':'Загружаем сверку…'}</h2>${reviewError?`<p>${esc(reviewError)}</p>`:''}</div></div></div>
    <div class="gr-cta" data-settlement-cta-desk>${retry}</div>`;
   calcEl.hidden=true;calcEl.innerHTML='';listEl.innerHTML='';daysEl.innerHTML='';
   root.querySelector('[data-gr-panel]').innerHTML='';phoneCta.innerHTML=retry;
   root.querySelectorAll('[data-fin-retry]').forEach(el=>el.addEventListener('click',()=>{reviewError='';render();void loadReview();}));
   return;
  }
  const savedScroll=scrollBox.scrollTop;
  const counts=review.counts||{total:0,decided:0,open:0};
  const feed=buildReviewFeed({trip:state.trip,track:state.track,stays:state.stays,name:(stay,index)=>stopTitle(stay,state.jobs,index)});
  feedItems=feed;
  const roads=editLegs(state.track,review);
  const flagged=review.editor?.ready===false?null:roads.find(l=>l.pending);
  const issue=review.editor?.issues?.[0];
  const calc=recordCalc({review,stays:state.stays,plan:recordPlan,preview:review.settled?null:recordPreview,zeroConfirmed});
  const editable=!!review.editable&&ctx.editable;
  const canEdit=editable&&!review.settled;
  const head=recordHeader({review,calc,block:reviewBlock,issue,flaggedRoad:!!flagged,edited:editedDefault(),editable:ctx.editable,
   canReopen:!!ctx.editable&&!!fin.onReopen});
  const recs=recordRecommendations({review,stays:state.stays,calc,depot:recordPlan?.depot}).filter(r=>!recsHidden.has(r.key));
  if(!recs.length)recsOpen=false;
  headEl.innerHTML=headHTML({head,calc,recs,recsOpen,notice:reviewBlock?'':reviewNotice,editable:canEdit,busy:!!finSaving,
   canConfirm:canEdit&&!calc.open.length});
  phoneCta.innerHTML=head.primary?headEl.querySelector('[data-settlement-cta-desk]').innerHTML:'';
  const quality=(state.track?.data||state.track)?.presence?.quality;
  const line=Number((state.track?.data||state.track)?.lineKm)||0;
  calcEl.hidden=false;
  calcEl.innerHTML=calcHTML({calc,review,preview:recordPreview,amounts,quality,currency:ctx.currency||'грн',line});
  const history=review.editor?.history||[];
  root.querySelector('.gx-record-history')?.remove();
  if(history.length){
   const people=peopleList();
   const details=root.ownerDocument.createElement('details');
   details.className='gx-record-history';
   details.innerHTML='<summary>История правок GPS</summary>'+history.map(h=>{
    const actor=people.find(p=>p.id===h.actor);
    const change=h.change;
    return `<p>${esc(new Date(h.recorded_at).toLocaleString('ru-RU',{timeZone:'Europe/Kyiv'}))} · ${esc(actor?.full_name||actor?.name||'Менеджер')} · ${kmText(change.before_km)} → ${kmText(change.km)}${change.stay_id?' · '+finDuration(change.previous_minutes)+' → '+finDuration(change.minutes):''}</p>`;
   }).join('');
   scrollBox.append(details);
  }
  root.querySelector('[data-settlement-timeline-sub]').textContent=`${counts.total} ${plural(counts.total,'стоянка','стоянки','стоянок')} · ${kmText(amounts.total)}`;
  root.querySelector('[data-settlement-map-sub]').textContent=`GPS ${kmText(amounts.gps)} · всего ${kmText(amounts.total)}`;
  root.querySelectorAll('[data-gr-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.grView===finView)));
  const days=recordDays({trip:state.trip,stays:state.stays,feed,review,calc,legs:roads});
  if(!expandedDays)expandedDays=new Set(days.length<=2?days.map(d=>d.key):days.filter(d=>d.open).map(d=>d.key));
  const graph=finView==='graph';
  daysEl.hidden=!graph;listEl.hidden=graph;
  daysEl.innerHTML=graph?daysHTML({days,expanded:expandedDays,activeStay:activeEventId,activeRoad:activeRoadId}):'';
  const people=peopleList();
  const edits=review.editor?.history||[];
  const openCount=feed.filter(item=>item.kind==='stay'&&isOpen(reviewRow(item.stay.id))).length;
  laneFilterEl.innerHTML=[['all','Всё'],['open','К решению · '+openCount]].map(([key,label])=>
   `<button type="button" class="chip lane-filter" data-lane-filter="${key}" aria-pressed="${laneFilter===key}">${esc(label)}</button>`).join('');
  laneFilterEl.hidden=graph||!feed.length;
  listEl.classList.add('lane');
  if(graph)listEl.innerHTML='';
  else if(!feed.length){listEl.innerHTML='<li class="settlement-empty hint">Остановок и участков трека в этой записи пока нет.</li>';}
  else{
   const shown=laneFilter==='open'?feed.filter(item=>item.kind==='stay'&&(isOpen(reviewRow(item.stay.id))||item.stay.id===activeEventId)):feed;
   const cap=(label,ts)=>`<li class="lane-cap"><i aria-hidden="true"></i><b>${label}</b><span>${esc(clock(ts))}</span></li>`;
   const items=shown.map(item=>item.kind==='road'?laneRoad(item,roads,{canEdit,edits,people}):laneStop(item,{editable,people})).join('');
   listEl.innerHTML=laneFilter==='open'?(items||'<li class="settlement-empty hint">Все стоянки разобраны.</li>'):
    cap('Старт',state.trip?.started_at||feed[0]?.from)+items+cap('Финиш',state.trip?.finished_at||feed.at(-1)?.to);
  }
  renderPanel(calc,roads,{editable,canEdit});
  if(editor?.element&&editor.anchor){
   const host=root.querySelector(editor.anchor);
   if(host&&editor.element.parentNode!==host)host.append(editor.element);
  }
  workspace.classList.toggle('is-editing',!!editor?.anchor);
  scrollBox.scrollTop=savedScroll;
  bindFin();
  mapView?.select(activeEventId||null);
  mapTimeline.querySelectorAll('[data-journal-stop]').forEach(b=>b.classList.toggle('is-selected',b.dataset.journalStop===activeEventId));
  timelineView?.syncSelected?.();
 }

 // Макет v17: инструменты разбора — в меню стоянки, а не отдельным разделом записи.
 function stayTools(stayId){
  return `<details class="fin-stop-tools" data-settlement-stay-tools="${esc(stayId)}"><summary>Действия со стоянкой</summary><div class="settlement-issue-actions">
   <button type="button" class="btn ghost" data-settlement-dissect-stop="${esc(stayId)}">Изменить границы и время</button>
   <button type="button" class="btn ghost" data-settlement-route-stop="${esc(stayId)}">Показать на маршруте</button></div></details>`;
 }
 function bindTools(){
  // Меню «Действия с треком» и «Действия со стоянкой» раскрываются внутри прокручиваемого
  // списка: показываем раскрытый список целиком, а не за нижним краем.
  root.querySelectorAll('.fin-stop-tools,.fin-stay-menu').forEach(menu=>{menu.ontoggle=()=>{if(menu.open)menu.querySelector('.settlement-issue-actions,.fin-stay-menu-list')?.scrollIntoView?.({block:'nearest'});};});
  root.querySelectorAll('[data-settlement-route-stop]').forEach(btn=>{btn.onclick=()=>{
   const id=btn.dataset.settlementRouteStop;
   if(!fin)return ctx.onOpenDissection?.({pane:'route',stopId:id,reason:'Стоянка на маршруте'});
   btn.closest('details').open=false;
   if(desktopMapCollapsed)root.querySelector('[data-settlement-map-collapse]').click();
   if(root.ownerDocument.defaultView.innerWidth<=900&&!phoneMapOpen)root.querySelector('[data-settlement-map-toggle]').click();
   ensureMap();mapView?.select(id);
  };});
  root.querySelectorAll('[data-settlement-dissect]').forEach(btn=>{btn.onclick=()=>{btn.closest('details').open=false;if(fin&&btn.dataset.settlementDissect==='route')return openEditor({});ctx.onOpenDissection?.({pane:btn.dataset.settlementDissect,reason:btn.dataset.settlementDissect==='route'?'Участки дороги':'Стоянки и ручные посещения'});};});
 }
 function engineerPicker(stay){
  const engineers=peopleList();
  if(!engineers.length)return '';
  const row=reviewRow(stay.id);
  const crew=selectedCrew(row);
  return `<fieldset class="settlement-crew-picker"><legend>Состав стоянки (${crew.length})</legend><div class="settlement-crew-list">${engineers.map(p=>`<label><input type="checkbox" data-settlement-crew="${esc(stay.id)}" value="${esc(p.id)}" ${crew.includes(p.id)?'checked':''}> ${esc(p.full_name||p.name||p.email||'Инженер')}</label>`).join('')}</div></fieldset>`;
 }

 function bindFin(){
  bindShared();
  const rebuild=root.querySelector('[data-gps-rebuild]');
  rebuild.disabled=!!ctx.building?.();
  rebuild.hidden=!ctx.onRebuild||review.settled||!review.editable;
  rebuild.onclick=()=>ctx.onRebuild?.();
  root.querySelectorAll('[data-pick-road]').forEach(btn=>btn.onclick=()=>selectRoad(btn.dataset.pickRoad));
  bindRecord();
  root.querySelectorAll('[data-settlement-pick-stop]').forEach(btn=>{
   btn.onclick=()=>{const sid=btn.dataset.settlementPickStop;selectStop(activeEventId===sid?null:sid,{scroll:false});};
  });
  const box=root.querySelector('[data-fin-stay]');
  if(box){
   const row=reviewRow(box.dataset.finStay),choice=row&&choiceFor(row);
   // Replacing the form on change removes the target of the next click
   // between pointerdown and pointerup, including Save and the actions menu.
   const updateMinutes=()=>{
    if(finErrors.delete(row.id)&&!reviewBlock)box.querySelector('.fin-stay-hint.is-error')?.remove();
    const minutes=acceptedMinutes(row,choice);
    const hint=box.querySelector('[data-fin-accepted]');
    hint.hidden=minutes==null;
    hint.textContent=choice.decision==='ignore'?'Не учитывается':minutes==null?'':'В учёт: '+finDuration(minutes);
    const total=box.querySelector('[data-fin-minute-total]');
    if(total)total.textContent='Время стоянки: '+(minutes==null?'—':minutes+' мин');
   };
   box.querySelectorAll('[data-fin-interval]').forEach(group=>{
    const index=Number(group.dataset.finInterval),selected=choice.intervals?.[index]||choice;
    group.querySelectorAll('[data-fin-recovery]').forEach(b=>b.onclick=()=>{
     selected.recovery=b.dataset.finRecovery;
     if(selected.recovery==='partial'&&selected.partial==null)selected.partial=stayParts(row).parts[index].minutes;
     finErrors.delete(row.id);render();
    });
    const partial=group.querySelector('[data-fin-partial]');
    if(partial)partial.oninput=partial.onchange=()=>{selected.partial=partial.value===''?null:Number(partial.value);updateMinutes();};
   });
   const task=box.querySelector('[data-fin-task]');
   if(task){
    // Use the choice tied to the current review, even if the browser restores
    // a previous form value when it rebuilds a select with the same options.
    task.value=choice.decision==='split'?'__split':choice.task||'';
    task.onchange=()=>{
     if(task.value==='__split')choice.decision='split';
     else{choice.decision=null;choice.task=task.value;}
     finErrors.delete(row.id);render();
    };
   }
   box.querySelectorAll('[data-fin-split]').forEach(input=>input.oninput=input.onchange=()=>{choice.split={...choice.split,[input.dataset.finSplit]:Number(input.value)/60};updateMinutes();});
   box.querySelector('[data-fin-reset-default]')?.addEventListener('click',()=>{
    finChoices.delete(row.id);pendingCrewChoice.delete(row.id);finErrors.delete(row.id);render();
   });
   box.querySelector('[data-fin-save]')?.addEventListener('click',()=>finDecide(row));
   box.querySelector('[data-fin-ignore]')?.addEventListener('click',()=>finDecide(row,{decision:'ignore'}));
   box.querySelectorAll('[data-settlement-crew]').forEach(input=>input.onchange=()=>{const boxes=[...box.querySelectorAll('[data-settlement-crew]')];pendingCrewChoice.set(row.id,boxes.filter(b=>b.checked).map(b=>b.value));render();});
  }
  root.querySelectorAll('[data-settlement-dissect-stop]').forEach(btn=>{
   btn.onclick=()=>openEditor({sid:btn.dataset.settlementDissectStop,origin:btn});
  });
  bindTools();
  root.querySelectorAll('[data-settlement-primary]').forEach(btn=>{
   btn.onclick=async()=>{
    const action=btn.dataset.settlementPrimary;
    if(destroyed||finSaving)return;
    if(action==='check-road'){segmentClick(null);root.querySelector('[data-gr-panel]')?.scrollIntoView?.({block:'nearest'});return;}
    if(action==='review-edits'){
     const leg=editLegs(state.track,review).find(l=>l.s.gps_mode);
     if(leg)return segmentClick(leg.s);
     const stay=state.stays.find(x=>x.presence_evidence?.recovery_parts?.some(p=>p.gps_original));
     if(stay)return openEditor({sid:stay.id});
     await ctx.onRebuild?.();return;
    }
    if(action==='refresh-review'){
     if(fin.onReload)await fin.onReload(activeEventId,reviewDraft());
     return;
    }
    if(action==='next-issue'){const first=activeEventId?nextOpenAfter(activeEventId)||openRows()[0]:openRows()[0];if(first)selectStop(first.id);return;}
    if(action==='fin-reopen'){
     if(!finSaving&&review.settled&&ctx.editable)await fin.onReopen?.();
     return;
    }
    if(action==='fin-accept'){
     if(finSaving||editor?.isDirty())return;
     const edited=editedDefault();
     if(edited){
      laneFilter='all';
      finErrors.set(edited.id,'Сохраните правку или отмените изменения перед приёмкой.');
      selectStop(edited.id);return;
     }
     await fin.onAccept?.({zeroConfirmed:[...zeroConfirmed]});return;
    }
    if(action==='open-trip')ctx.onOpenTrip?.(state.trip.id);
   };
  });
 }

 // Шапка, расчёт, график и панель записи.
 function bindRecord(){
  const on=(sel,fn,ev='onclick')=>root.querySelectorAll(sel).forEach(el=>{el[ev]=e=>fn(el,e);});
  on('[data-gr-view]',el=>{if(editor||el.dataset.grView===finView)return;finView=el.dataset.grView;render();});
  on('[data-gr-day-toggle]',el=>{
   const key=el.dataset.grDayToggle;
   if(expandedDays.has(key))expandedDays.delete(key);else expandedDays.add(key);
   render();
  });
  on('[data-gr-stay]',el=>selectStop(el.dataset.grStay));
  on('[data-gr-road]',el=>selectRoad(el.dataset.grRoad));
  on('[data-gr-leg]',el=>selectRoad(activeRoadId,Number(el.dataset.grLeg)));
  on('[data-gr-zero]',el=>{if(el.checked)zeroConfirmed.add(el.dataset.grZero);else zeroConfirmed.delete(el.dataset.grZero);render();},'onchange');
  on('[data-gr-recs-toggle]',()=>{recsOpen=!recsOpen;render();});
  on('[data-gr-rec-open]',el=>selectStop(el.dataset.grRecOpen));
  on('[data-gr-rec-hide]',el=>{recsHidden.add(el.dataset.grRecHide);render();});
  on('[data-gr-close]',()=>closePanel());
  on('[data-gr-scrim]',()=>closePanel());
  on('[data-gr-step]',el=>stepPanel(Number(el.dataset.grStep)));
  on('[data-gr-map-open]',()=>{ensureMap();mapView?.openFullscreen?.();});
  on('[data-gr-edit-road]',(el,e)=>{
   // Двойной щелчок по «Сохранить» в правке не открывает её снова: кнопка панели
   // появляется на том же месте сразу после закрытия.
   if(e?.detail>1)return;
   const road=feedItems.find(x=>x.id===activeRoadId);
   const leg=road&&editLegs(state.track,review).find(l=>l.index===activeLegIndex);
   if(road)openEditor({road,chosen:leg,origin:el});
  });
 }

 function bindShared(){
  root.querySelector('[data-settlement-map-collapse]').onclick=()=>{
   desktopMapCollapsed=!desktopMapCollapsed;
   workspace.classList.toggle('is-map-collapsed',desktopMapCollapsed);
   const btn=root.querySelector('[data-settlement-map-collapse]');
   btn.setAttribute('aria-expanded',String(!desktopMapCollapsed));
   btn.textContent=desktopMapCollapsed?'Показать карту':'Свернуть карту';
   if(!desktopMapCollapsed){ensureMap();mapView?.fitRoute?.();}
  };
  const setPhoneMap=open=>{
   phoneMapOpen=open;
   mapWrap.classList.toggle('is-open-phone',phoneMapOpen);
   const btn=root.querySelector('[data-settlement-map-toggle]');
   btn.setAttribute('aria-expanded',String(phoneMapOpen));
   btn.textContent=phoneMapOpen?'Скрыть карту':'Карта';
   if(phoneMapOpen){ensureMap();mapView?.fitRoute?.();}
  };
  root.querySelector('[data-settlement-map-toggle]').onclick=()=>setPhoneMap(!phoneMapOpen);
  root.querySelector('[data-settlement-map-close]').onclick=()=>setPhoneMap(false);
 }

 function bind(model){
  bindShared();
  root.querySelectorAll('[data-settlement-pick-stop]').forEach(btn=>{
   btn.onclick=()=>{
    const sid=btn.dataset.settlementPickStop;
    activeEventId=activeEventId===sid?null:sid;
    if(activeEventId!==editingResolvedId)editingResolvedId=null;
    ctx.onSelectStop?.(activeEventId);
    render();
   };
  });

  root.querySelectorAll('[data-settlement-job]').forEach(sel=>{
   const sid=sel.dataset.settlementJob;
   const stay=state.stays.find(s=>s.id===sid);
   const chosen=pendingJobChoice.has(sid)?pendingJobChoice.get(sid):(stay?.job_id||'');
   sel.value=chosen;
   sel.onchange=()=>{
    pendingJobChoice.set(sid,sel.value);
    render();
   };
  });

  root.querySelectorAll('[data-settlement-crew]').forEach(box=>{
   box.onchange=()=>{
    const sid=box.dataset.settlementCrew;
    const boxes=[...root.querySelectorAll(`[data-settlement-crew="${cssEsc(sid)}"]`)];
    pendingCrewChoice.set(sid,boxes.filter(b=>b.checked).map(b=>b.value));
    render();
   };
  });

  root.querySelectorAll('[data-settlement-approve]').forEach(btn=>{
   btn.onclick=()=>{
    setError('');
    const sid=btn.dataset.settlementApprove;
    const stay=state.stays.find(s=>s.id===sid);if(!stay)return;
    const sel=root.querySelector(`[data-settlement-job="${cssEsc(sid)}"]`);
    const jobId=pendingJobChoice.has(sid)?pendingJobChoice.get(sid):(sel?.value||stay.job_id||(model.candidateJobs.length===1?model.candidateJobs[0].id:null));
    if(!jobId){setError('Выберите заявку для подтверждения стоянки.');return;}
    const crew=pendingCrewChoice.has(sid)?pendingCrewChoice.get(sid):stayCrew(stay,state.trip);
    if(!crew.length){setError('Укажите хотя бы одного инженера в составе стоянки.');return;}
    const recoveryPayload=buildRecoveryPayload(stay);
    drafts.set(sid,{
     status:'approved',
     stop_kind:'visit',
     job_id:jobId,
     ...recoveryPayload,
     crew_ids:crew,
     crew_source:stay.crew_source==='snapshot'&&!pendingCrewChoice.has(sid)?'snapshot':'manager'
    });
    pendingJobChoice.delete(sid);
    pendingCrewChoice.delete(sid);
    editingResolvedId=null;
    render();
   };
  });

  root.querySelectorAll('[data-settlement-reject]').forEach(btn=>{
   btn.onclick=()=>{
    setError('');
    const sid=btn.dataset.settlementReject;
    const stay=state.stays.find(s=>s.id===sid);if(!stay)return;
    drafts.set(sid,{
     status:'rejected',
     stop_kind:'later',
     ...rejectedPresence(stay)
    });
    pendingJobChoice.delete(sid);
    pendingCrewChoice.delete(sid);
    editingResolvedId=null;
    render();
   };
  });

  root.querySelectorAll('[data-settlement-edit-stop]').forEach(btn=>{
   btn.onclick=()=>{editingResolvedId=btn.dataset.settlementEditStop;render();};
  });
  root.querySelectorAll('[data-settlement-close-edit]').forEach(btn=>{
   btn.onclick=()=>{editingResolvedId=null;render();};
  });
  root.querySelectorAll('[data-settlement-dissect-stop]').forEach(btn=>{
   btn.onclick=()=>ctx.onOpenDissection?.({pane:'stops',stopId:btn.dataset.settlementDissectStop,reason:'Точная настройка стоянки и состава экипажа'});
  });
  bindTools();
  root.querySelectorAll('[data-settlement-open-order]').forEach(btn=>{
   btn.onclick=()=>ctx.onOpenOrder?.(btn.dataset.settlementOpenOrder);
  });

  root.querySelectorAll('[data-settlement-primary]').forEach(btn=>{
   btn.onclick=async()=>{
    const action=btn.dataset.settlementPrimary;
    if(action==='next-issue'){
     const first=model.unresolved[0];
     if(!first)return;
     activeEventId=first.id;
     ctx.onSelectStop?.(first.id);
     render();
     const node=root.querySelector(`[data-settlement-event="${cssEsc(first.id)}"]`);
     node?.scrollIntoView?.({block:'center',behavior:'smooth'});
     node?.querySelector('[data-settlement-approve]')?.focus?.({preventScroll:true});
     return;
    }
    if(action==='review-orders'){
     const reviewOrder=(state.orders||[]).find(o=>o.status==='review');
     if(reviewOrder)ctx.onOpenOrder?.(reviewOrder.id);
     return;
    }
    if(action==='open-trip'){
     ctx.onOpenTrip?.(state.trip.id);
     return;
    }
    if(action==='accept'){
     if(saving)return;
     setError('');
     saving=true;
     render();
     try{
      const staysToSave=[...drafts.entries()].map(([id,patch])=>{
       const base=state.stays.find(s=>s.id===id);
       return base?{...base,...patch}:null;
      }).filter(Boolean);
      const shouldConfirm=state.trip?.status==='finished';
      const outcome=await ctx.onAcceptAll?.({staysToSave,confirmTrip:shouldConfirm});
      if(outcome===undefined||(outcome?.ok!==false&&outcome?.cancelled!==true&&outcome?.confirmed!==false)){
       drafts.clear();
      }
     }catch(error){
      setError(error?.message||'Не удалось принять выезд');
     }finally{
      saving=false;
      if(!destroyed)render();
     }
    }
   };
  });
 }

 ensureMap();
 render();
 void loadReview();

 return {
  sync(next={}){
   if(fin){
    // Sync also runs after a separate edit in the detailed stops pane.
    restoreDraft=reviewDraft();
    finChoices.clear();pendingCrewChoice.clear();finErrors.clear();
    review=null;reviewError='';
   }
   if(next.trip)state.trip=next.trip;
   if(next.track!==undefined)state.track=next.track;
   if(next.stays)state.stays=next.stays;
   if(next.jobs)state.jobs=next.jobs;
   if(next.orders)state.orders=next.orders;
   if(next.selectedStopId!==undefined)activeEventId=next.selectedStopId;
   mapView?.refreshPresence?.();
   paintMapTimeline();
   if(fin)return loadReview();
   render();
  },
  select(stopId){
   if(activeEventId===stopId)return;
   activeEventId=stopId;
   render();
  },
  fitMap(){
   ensureMap();
   mapView?.fitRoute?.();
  },
  openFullscreenMap(){
   ensureMap();
   mapView?.openFullscreen?.();
  },
  isDirty(){return drafts.size>0||!!editor?.isDirty()||!!editedDefault();},
  discard(){drafts.clear();pendingJobChoice.clear();pendingCrewChoice.clear();finChoices.clear();finErrors.clear();editingResolvedId=null;render();},
  destroy(){
   destroyed=true;editor?.destroy();
   timelineView?.destroy();
   mapView?.destroy();
   mapView=null;
  }
 };
}
