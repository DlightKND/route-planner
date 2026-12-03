import {intervalText,distanceText} from './core/journal-display.js';
import {routeAmounts,stopTitle,kmText,presenceRoadConflicts} from './core/gps-journal.js';
import {presenceBounds} from './core/trip-presence-recovery.js';
import {mountJournalRoute,timelineHTML,wireJournalTimeline,floatJournalTimeline} from './journal-route.js';
import {calculateRoadAccounting} from './journal-road-accounting.js';
import {ORDER_STATUS} from './service-orders.js';

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cssEsc=v=>typeof globalThis.CSS?.escape==='function'?globalThis.CSS.escape(String(v)):String(v).replace(/["\\]/g,'\\$&');
const fmtNum=v=>Number(v||0).toLocaleString('ru-RU',{maximumFractionDigits:2});
const fmtInt=v=>Math.round(Number(v||0)).toLocaleString('ru-RU');
const clockFmt=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Kyiv',hour:'2-digit',minute:'2-digit'});
const clock=ts=>{if(!ts)return '—';const d=new Date(ts);return Number.isFinite(+d)?clockFmt.format(d):'—';};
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

function resolveTariffs(trip,roadModel){
 const snap=trip?.tariffs_snapshot&&typeof trip.tariffs_snapshot==='object'?trip.tariffs_snapshot:{};
 const rm=roadModel?.tariffs&&typeof roadModel.tariffs==='object'?roadModel.tariffs:{};
 return {
  ...rm,
  ...snap,
  costs:{...(rm.costs||{}),...(snap.costs||{})},
  tariffs:{...(rm.tariffs||{}),...(snap.tariffs||{})},
  tariff_profiles:Array.isArray(snap.tariff_profiles)&&snap.tariff_profiles.length?snap.tariff_profiles:(rm.tariff_profiles||[])
 };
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

export function buildSettlementModel({trip,track,stays=[],jobs=[],orders=[],roadModel=null,drafts=new Map(),currency='грн'}){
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
 const tariffs=resolveTariffs(trip,roadModel);
 const kmRate=Number(tariffs?.costs?.km||0);
 const hourRate=Number(tariffs?.costs?.hour||0);
 const revenueKmRate=Number(tariffs?.tariffs?.km||0);

 const roadAcc=roadModel?.sections?.length&&roadModel?.item&&roadModel?.tariffs?calculateRoadAccounting(roadModel,factKm??amounts.total):null;
 const roadByJob=new Map();
 let unallocatedRoadKm=0,unallocatedRoadCost=0,unallocatedRoadRevenue=0;
 if(roadModel?.sections?.length){
  const sourceRows=roadAcc?roadAcc.rows:roadModel.sections;
  for(const sec of sourceRows){
   const secCostRate=Number(sec.rates?.cost??sec.defaults?.cost??kmRate);
   const secRevRate=Number(sec.rates?.revenue??sec.defaults?.revenue??revenueKmRate);
   let assignedKm=0;
   for(const [reqId,kmVal] of Object.entries(sec.shares||{})){
    const km=Number(kmVal)||0;
    if(km<=0)continue;
    assignedKm=round2(assignedKm+km);
    const prev=roadByJob.get(reqId)||{km:0,cost:0,revenue:0};
    prev.km=round2(prev.km+km);
    prev.cost=round2(prev.cost+km*secCostRate);
    prev.revenue=round2(prev.revenue+km*secRevRate);
    roadByJob.set(reqId,prev);
   }
   const rem=Math.max(0,round2((Number(sec.km??sec.measured_km)||0)-assignedKm));
   if(rem>0){
    unallocatedRoadKm=round2(unallocatedRoadKm+rem);
    unallocatedRoadCost=round2(unallocatedRoadCost+rem*secCostRate);
   }
  }
  const outside=roadAcc?roadAcc.outside:Math.max(0,round2(totalKm-sourceRows.reduce((s,r)=>s+(Number(r.km??r.measured_km)||0),0)));
  if(outside>0){
   unallocatedRoadKm=round2(unallocatedRoadKm+outside);
   unallocatedRoadCost=round2(unallocatedRoadCost+outside*kmRate);
  }
 }else if(totalKm>0){
  const uniqueApprovedJobs=[...new Set(approved.map(s=>s.job_id).filter(Boolean))];
  if(uniqueApprovedJobs.length===1){
   roadByJob.set(uniqueApprovedJobs[0],{km:round2(totalKm),cost:round2(totalKm*kmRate),revenue:round2(totalKm*revenueKmRate)});
  }else{
   unallocatedRoadKm=round2(totalKm);
   unallocatedRoadCost=round2(totalKm*kmRate);
  }
 }

 const laborByJob=new Map();
 let unallocatedLaborH=0,unallocatedLaborCost=0;
 for(const stay of approved){
  if(stay.job_id){
   const prev=laborByJob.get(stay.job_id)||{hours:0,cost:0};
   prev.hours=round2(prev.hours+stay._personHours);
   prev.cost=round2(prev.cost+stay._personHours*hourRate);
   laborByJob.set(stay.job_id,prev);
  }else{
   unallocatedLaborH=round2(unallocatedLaborH+stay._personHours);
   unallocatedLaborCost=round2(unallocatedLaborCost+stay._personHours*hourRate);
  }
 }

 const allJobIds=[...new Set([...candidateIds,...roadByJob.keys(),...laborByJob.keys()])];
 const allocationRows=allJobIds.map(reqId=>{
  const job=jobById.get(reqId);
  const road=roadByJob.get(reqId)||{km:0,cost:0,revenue:0};
  const labor=laborByJob.get(reqId)||{hours:0,cost:0};
  return {
   id:reqId,
   label:jobTitle(job,reqId),
   personHours:labor.hours,
   roadKm:road.km,
   laborCost:labor.cost,
   roadCost:road.cost,
   roadRevenue:road.revenue,
   totalCost:round2(labor.cost+road.cost)
  };
 }).filter(row=>row.personHours>0||row.roadKm>0||candidateIds.includes(row.id));

 const unallocatedRow=(unallocatedRoadKm>0||unallocatedLaborH>0)?{
  id:null,
  label:'Не распределено по заявкам',
  personHours:unallocatedLaborH,
  roadKm:unallocatedRoadKm,
  laborCost:unallocatedLaborCost,
  roadCost:unallocatedRoadCost,
  roadRevenue:unallocatedRoadRevenue,
  totalCost:round2(unallocatedLaborCost+unallocatedRoadCost)
 }:null;

 const allTableRows=[...allocationRows,...(unallocatedRow?[unallocatedRow]:[])];
 const tableCostTotal=round2(allTableRows.reduce((s,r)=>s+r.totalCost,0));
 const totalRoadRevenue=roadAcc?.revenue!=null&&(!drafts||drafts.size===0)
  ?round2(roadAcc.revenue)
  :round2(allTableRows.reduce((s,r)=>s+r.roadRevenue,0));
 const fixedCost=round2(Number(trip?.econ_snapshot?.cDay||0)+Number(trip?.econ_snapshot?.cNight||0));
 const estimatedCost=round2(tableCostTotal+fixedCost);
 const tariffsMissing=kmRate<=0&&hourRate<=0&&revenueKmRate<=0&&roadAcc?.cost==null&&roadAcc?.revenue==null;

 const timeline=[];
 for(const stay of effectiveStays){
  timeline.push({kind:'stop',id:stay.id,ts:Date.parse(stay.stay_from)||0,stay});
 }
 if(roadModel?.sections?.length){
  for(const sec of roadModel.sections){
   timeline.push({kind:'road',id:'road:'+sec.id,roadId:sec.id,ts:Date.parse(sec.start_at)||0,section:sec});
  }
 }
 timeline.sort((a,b)=>a.ts-b.ts||(a.kind==='road'?-1:1));

 return {
  amounts,
  currency,
  effectiveStays,
  unresolved,
  approved,
  totalPersonHours,
  totalStopMinutes,
  totalKm:round2(totalKm),
  factKm,
  totalRoadRevenue,
  tableCostTotal,
  fixedCost,
  estimatedCost,
  tariffsMissing,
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
  roadModel:ctx.roadModel||null,
  selectedStopId:ctx.selectedStopId||null
 };
 const drafts=ctx.drafts instanceof Map?ctx.drafts:new Map();
 const pendingJobChoice=new Map();
 const pendingCrewChoice=new Map();
 const canSeeFinance=ctx.canSeeFinance!==false;
 let activeEventId=state.selectedStopId||null;
 let editingResolvedId=null;
 let mapView=null,timelineView=null,phoneMapOpen=false,desktopMapCollapsed=false,saving=false,destroyed=false;

 root.classList.add('settlement-view');
 root.innerHTML=`
  <div class="settlement-summary-wrap">
   <section class="settlement-summary" aria-label="Сводка сверки выезда">
    <div class="settlement-decision" data-settlement-banner></div>
    <div class="settlement-tariff-warn" data-settlement-tariff-warn hidden></div>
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
     <div class="settlement-panel-tools">
      <button type="button" class="btn ghost settlement-map-collapse-desk" data-settlement-map-collapse aria-expanded="true">Свернуть карту</button>
      <button type="button" class="btn ghost settlement-map-toggle-phone" data-settlement-map-toggle aria-expanded="false">Карта</button>
     </div>
    </header>
    <div class="settlement-timeline-scroll" data-settlement-scroll>
     <ol class="settlement-timeline" data-settlement-timeline></ol>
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
 const errBox=root.querySelector('[data-settlement-error]');

 function setError(msg){
  errBox.textContent=msg||'';
  errBox.hidden=!msg;
 }

 function peopleList(){
  const raw=typeof ctx.people==='function'?ctx.people():Array.isArray(ctx.people)?ctx.people:[];
  return raw.filter(p=>p&&p.id&&(p.role==='engineer'||(state.trip?.engineer_ids||[]).includes(p.id)));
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
   selectedStopId:activeEventId&&!String(activeEventId).startsWith('road:')?activeEventId:null,
   onExpand:()=>mapView?.openFullscreen?.(),
   onStop:stayId=>{
    mapView?.clearRoad?.();
    activeEventId=stayId;
    ctx.onSelectStop?.(stayId);
    render();
    const el=root.querySelector(`[data-settlement-event="${cssEsc(stayId)}"]`);
    el?.scrollIntoView?.({block:'nearest',behavior:'smooth'});
   },
   onDrive:seg=>{
    const sections=state.roadModel?.sections||[];
    if(sections.length){
     const target=seg?.fromTs?sections.find(s=>Date.parse(s.start_at)<=Date.parse(seg.fromTs)&&Date.parse(s.end_at)>=Date.parse(seg.fromTs))||sections[0]:sections[0];
     activeEventId='road:'+target.id;
     mapView?.focusRoad?.(target);
     render();
     root.querySelector(`[data-settlement-event="${cssEsc(activeEventId)}"]`)?.scrollIntoView?.({block:'nearest',behavior:'smooth'});
    }
   }
  });
  paintMapTimeline();
 }

 function paintMapTimeline(){
  timelineView?.destroy();
  mapTimeline.innerHTML=timelineHTML(state.trip,state.track,state.stays);
  mapTimeline.querySelectorAll('[data-journal-stop]').forEach(btn=>{
   btn.onclick=()=>{
    const sid=btn.dataset.journalStop;
    mapView?.clearRoad?.();
    activeEventId=sid;
    ctx.onSelectStop?.(sid);
    render();
    root.querySelector(`[data-settlement-event="${cssEsc(sid)}"]`)?.scrollIntoView?.({block:'nearest'});
   };
  });
  mapTimeline.querySelectorAll('[data-journal-drive-from]').forEach(btn=>{
   btn.onclick=()=>{
    const sections=state.roadModel?.sections||[];
    if(!sections.length)return;
    const ts=Number(btn.dataset.journalDriveFrom);
    const target=sections.find(s=>Date.parse(s.start_at)<=ts&&Date.parse(s.end_at)>=ts)||sections[0];
    activeEventId='road:'+target.id;
    mapView?.focusRoad?.(target);
    render();
    root.querySelector(`[data-settlement-event="${cssEsc(activeEventId)}"]`)?.scrollIntoView?.({block:'nearest'});
   };
  });
  timelineView=wireJournalTimeline(mapTimeline);
  floatJournalTimeline(mapTimeline,true);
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
  const savedScroll=scrollBox.scrollTop;
  const model=buildSettlementModel({...state,drafts,currency:ctx.currency||'грн'});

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

  // Missing tariff warning
  const tariffWarn=root.querySelector('[data-settlement-tariff-warn]');
  if(canSeeFinance&&model.tariffsMissing&&(model.totalKm>0||model.totalPersonHours>0)){
   tariffWarn.hidden=false;
   tariffWarn.innerHTML=`<span>Тарифы не настроены — суммы рассчитаны как 0 ${esc(model.currency)}.</span><button type="button" class="btn ghost sm" data-settlement-tariff-cta>Настроить тарифы →</button>`;
  }else{
   tariffWarn.hidden=true;
   tariffWarn.innerHTML='';
  }

  // 2. KPI metrics (4 for managers with Приход за дорогу & Расход выезда; 3 non-financial for engineers)
  const resolvedCount=model.effectiveStays.length-unresolvedCount;
  const metricsEl=root.querySelector('[data-settlement-metrics]');
  metricsEl.dataset.metricCount=canSeeFinance?'4':'3';
  if(canSeeFinance){
   const fixedNote=model.fixedCost>0?`вкл. суточные/ночёвки ${fmtInt(model.fixedCost)} ${model.currency}`:`Сверка стоянок: ${resolvedCount} / ${model.effectiveStays.length}`;
   metricsEl.innerHTML=`
    <div class="settlement-metric"><dt>Пробег</dt><dd>${esc(fmtNum(model.totalKm))}<small>км</small></dd><span class="settlement-metric-note">GPS ${esc(kmText(model.amounts.gps))} · восст. ${esc(kmText(model.amounts.restored))}</span></div>
    <div class="settlement-metric"><dt>Труд на объектах</dt><dd>${esc(fmtNum(model.totalPersonHours))}<small>чел·ч</small></dd><span class="settlement-metric-note">${model.approved.length} ${plural(model.approved.length,'стоянка','стоянки','стоянок')} · ${esc(durationText(model.totalStopMinutes))}</span></div>
    <div class="settlement-metric"><dt>Приход за дорогу</dt><dd>${esc(fmtInt(model.totalRoadRevenue))}<small>${esc(model.currency)}</small></dd><span class="settlement-metric-note">${state.roadModel?.sections?.length?'По тарифам участков':'Оценка по тарифу км'}</span></div>
    <div class="settlement-metric"><dt>Расход выезда</dt><dd>${esc(fmtInt(model.estimatedCost))}<small>${esc(model.currency)}</small></dd><span class="settlement-metric-note">${esc(fixedNote)}</span></div>
   `;
  }else{
   metricsEl.innerHTML=`
    <div class="settlement-metric"><dt>Пробег</dt><dd>${esc(fmtNum(model.totalKm))}<small>км</small></dd><span class="settlement-metric-note">GPS ${esc(kmText(model.amounts.gps))} · восст. ${esc(kmText(model.amounts.restored))}</span></div>
    <div class="settlement-metric"><dt>Труд на объектах</dt><dd>${esc(fmtNum(model.totalPersonHours))}<small>чел·ч</small></dd><span class="settlement-metric-note">${model.approved.length} ${plural(model.approved.length,'стоянка','стоянки','стоянок')} · ${esc(durationText(model.totalStopMinutes))}</span></div>
    <div class="settlement-metric"><dt>Сверка стоянок</dt><dd>${resolvedCount} / ${model.effectiveStays.length}</dd><span class="settlement-metric-note">${unresolvedCount?`Осталось: ${unresolvedCount}`:'Вопросов нет'}</span></div>
   `;
  }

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
    if(item.kind==='road'){
     const sec=item.section;
     const assignedEntries=Object.entries(sec.shares||{}).filter(([,km])=>Number(km)>0);
     const assignedNames=assignedEntries.map(([reqId,km])=>{
      const lbl=model.candidateJobs.find(j=>j.id===reqId)?.label||'Заявка';
      return `${lbl} (${fmtNum(km)} км)`;
     });
     const selected=activeEventId===item.id;
     const canEditRoad=ctx.editable&&state.roadModel?.editable&&typeof ctx.onSaveRoad==='function';
     const singleJobId=assignedEntries.length===1?assignedEntries[0][0]:'';
     return `<li class="settlement-event" data-settlement-event="${esc(item.id)}">
      <button type="button" class="settlement-event-row" data-settlement-pick-road="${esc(item.roadId)}" aria-pressed="${selected}">
       <span class="settlement-time">${esc(clock(sec.start_at))}</span>
       <span class="settlement-node" aria-hidden="true">→</span>
       <span class="settlement-event-name"><strong>${esc(sec.title||'Участок дороги')}</strong><small>${esc(assignedNames.length?assignedNames.join(', '):'Дорога · без привязки к заявке')}</small></span>
       <span class="settlement-event-val">${esc(distanceText(sec.km??sec.measured_km))}<span>дорога</span></span>
      </button>
      ${selected?`<div class="settlement-issue-body settlement-road-inline">
       <div class="settlement-issue-actions">
        ${canEditRoad&&model.candidateJobs.length?`<select data-settlement-road-job="${esc(item.roadId)}" aria-label="Заявка для участка дороги"><option value="">Без привязки к заявке</option>${model.candidateJobs.map(j=>`<option value="${esc(j.id)}" ${j.id===singleJobId?'selected':''}>${esc(j.label)}</option>`).join('')}</select><button type="button" class="btn" data-settlement-road-assign="${esc(item.roadId)}" ${sec.km==null?'disabled':''}>Отнести весь участок</button>`:''}
        <button type="button" class="btn ghost" data-settlement-dissect-road-id="${esc(item.roadId)}">Делить / ручной км / тарифы →</button>
        ${ctx.editable&&ctx.onRebuild?`<button type="button" class="btn ghost" data-settlement-rebuild>Пересчитать трек</button>`:''}
       </div>
       ${canEditRoad&&sec.km==null?`<p class="hint">Пробег участка не подтверждён целиком: в треке есть разрыв. Распределите километры вручную через «Делить / ручной км» или пересчитайте трек.</p>`:''}
       <p class="err" data-settlement-road-error role="alert" hidden></p>
      </div>`:''}
     </li>`;
    }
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
      <p>${isIssue?'Подтвердите рабочую стоянку по заявке или исключите её из учёта.': 'Измените решение по стоянке или настройте состав экипажа и доли в разборе трека.'}</p>
      ${conflictNote}${crewWarn}${crewPicker}
      <div class="settlement-issue-actions">
       ${jobPicker}
       <button type="button" class="btn settlement-confirm-btn" data-settlement-approve="${esc(stay.id)}" ${canApprove?'':'disabled'}>Подтвердить${chosenJobId?' · '+esc(chosenJobLabel):''}</button>
       <button type="button" class="btn ghost" data-settlement-reject="${esc(stay.id)}">Не учитывать</button>
      </div>
      <div class="settlement-issue-actions">
       <button type="button" class="btn ghost" data-settlement-dissect-stop="${esc(stay.id)}">Настроить в разборе трека →</button>
       ${!isIssue?`<button type="button" class="btn ghost" data-settlement-close-edit="${esc(stay.id)}">Свернуть</button>`:''}
      </div>
     </div>`:selected?`<div class="settlement-issue-body">
      ${conflictNote}
      <div class="settlement-issue-actions">
       ${ctx.editable?`<button type="button" class="btn ghost" data-settlement-edit-stop="${esc(stay.id)}">Изменить решение</button>`:''}
       <button type="button" class="btn ghost" data-settlement-dissect-stop="${esc(stay.id)}">Открыть в разборе трека →</button>
      </div>
     </div>`:''}
    </li>`;
   }).join('');
  }
  scrollBox.scrollTop=savedScroll;

  // 5. Map footer detail
  const mapDetail=root.querySelector('[data-settlement-map-detail]');
  const activeStop=model.effectiveStays.find(s=>s.id===activeEventId);
  const activeRoad=state.roadModel?.sections?.find(s=>'road:'+s.id===activeEventId);
  if(activeStop){
   mapDetail.innerHTML=`<div><strong>${esc(stopTitle(activeStop,state.jobs,activeStop._index))}</strong><p>${esc(intervalText(activeStop.stay_from,activeStop.stay_to))} · экипаж ${activeStop._crew.length} чел.</p></div><strong>${esc(durationText(activeStop._minutes))}</strong>`;
  }else if(activeRoad){
   mapDetail.innerHTML=`<div><strong>${esc(activeRoad.title||'Участок дороги')}</strong><p>${esc(intervalText(activeRoad.start_at,activeRoad.end_at))}</p></div><strong>${esc(distanceText(activeRoad.km??activeRoad.measured_km))}</strong>`;
  }else{
   mapDetail.innerHTML=`<div><strong>Весь маршрут записи</strong><p>${esc(intervalText(state.trip?.started_at,state.trip?.finished_at))}</p></div><strong>${esc(kmText(model.totalKm))}</strong>`;
  }

  // 6. Allocation breakdown card
  const allocBox=root.querySelector('[data-settlement-allocation]');
  const rows=[...model.allocationRows,...(model.unallocatedRow?[model.unallocatedRow]:[])];
  const totH=round2(rows.reduce((s,r)=>s+r.personHours,0));
  const totKm=round2(rows.reduce((s,r)=>s+r.roadKm,0));
  const totRev=round2(rows.reduce((s,r)=>s+r.roadRevenue,0));
  const totCost=round2(rows.reduce((s,r)=>s+r.totalCost,0));
  allocBox.innerHTML=`
   <header class="settlement-panel-head">
    <h3>Разбивка по заявкам</h3>
    <button type="button" class="btn ghost" data-settlement-dissect-road>Настроить дорогу в разборе →</button>
   </header>
   <div class="settlement-table-scroll">
    <table class="settlement-alloc-table" aria-label="Разбивка пробега и времени по заявкам">
     <thead><tr><th scope="col">Заявка</th><th scope="col">Стоянки, чел·ч</th><th scope="col">Дорога, км</th>${canSeeFinance?`<th scope="col">Приход дорога, ${esc(model.currency)}</th><th scope="col">Расход, ${esc(model.currency)}</th>`:''}</tr></thead>
     <tbody>${rows.length?rows.map(r=>`<tr><th scope="row">${esc(r.label)}</th><td>${esc(fmtNum(r.personHours))} чел·ч</td><td>${esc(fmtNum(r.roadKm))} км</td>${canSeeFinance?`<td>${esc(fmtInt(r.roadRevenue))} ${esc(model.currency)}</td><td>${esc(fmtInt(r.totalCost))} ${esc(model.currency)}</td>`:''}</tr>`).join(''):`<tr><td colspan="${canSeeFinance?5:3}">Связанные заявки не указаны.</td></tr>`}</tbody>
     <tfoot><tr><th scope="row">Итого</th><td>${esc(fmtNum(totH))} чел·ч</td><td>${esc(fmtNum(totKm))} км</td>${canSeeFinance?`<td>${esc(fmtInt(totRev))} ${esc(model.currency)}</td><td>${esc(fmtInt(totCost))} ${esc(model.currency)}</td>`:''}</tr></tfoot>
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

 function bind(model){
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

  root.querySelectorAll('[data-settlement-pick-stop]').forEach(btn=>{
   btn.onclick=()=>{
    const sid=btn.dataset.settlementPickStop;
    mapView?.clearRoad?.();
    activeEventId=activeEventId===sid?null:sid;
    if(activeEventId!==editingResolvedId)editingResolvedId=null;
    ctx.onSelectStop?.(activeEventId);
    render();
   };
  });

  root.querySelectorAll('[data-settlement-pick-road]').forEach(btn=>{
   btn.onclick=()=>{
    const rid=btn.dataset.settlementPickRoad;
    const nextId='road:'+rid;
    activeEventId=activeEventId===nextId?null:nextId;
    const sec=activeEventId?state.roadModel?.sections?.find(s=>s.id===rid):null;
    if(sec)mapView?.focusRoad?.(sec);else mapView?.clearRoad?.();
    render();
   };
  });

  root.querySelectorAll('[data-settlement-road-assign]').forEach(btn=>{
   btn.onclick=async()=>{
    const rid=btn.dataset.settlementRoadAssign;
    const sec=state.roadModel?.sections?.find(s=>s.id===rid);
    const sel=root.querySelector(`[data-settlement-road-job="${cssEsc(rid)}"]`);
    if(!sec||!ctx.onSaveRoad)return;
    const targetJob=sel?.value||'';
    if(sec.km==null)return;
    const km=Math.round(Number(sec.km)*100)/100;
    const shares=targetJob&&km>0?{[targetJob]:km}:{};
    btn.disabled=true;
    setError('');
    try{
     const updated=await ctx.onSaveRoad(rid,'shares',shares);
     if(updated&&!destroyed){state.roadModel=updated;render();}
    }catch(error){
     if(!destroyed){const box=btn.closest('.settlement-road-inline')?.querySelector('[data-settlement-road-error]'),msg=error?.message||'Не удалось сохранить привязку дороги';if(box){box.textContent=msg;box.hidden=false;}else setError(msg);}
    }finally{
     if(btn.isConnected)btn.disabled=false;
    }
   };
  });

  root.querySelectorAll('[data-settlement-rebuild]').forEach(btn=>{
   btn.onclick=()=>ctx.onRebuild?.();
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
    const sameJob=stay.job_id===jobId;
    drafts.set(sid,{
     status:'approved',
     stop_kind:'visit',
     job_id:jobId,
     ...recoveryPayload,
     crew_ids:crew,
     crew_source:stay.crew_source==='snapshot'&&!pendingCrewChoice.has(sid)?'snapshot':'manager',
     task_allocations:sameJob?(stay.task_allocations||[]):[]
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
     ...rejectedPresence(stay),
     task_allocations:[]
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
  root.querySelectorAll('[data-settlement-dissect-road],[data-settlement-tariff-cta]').forEach(btn=>{
   btn.onclick=()=>ctx.onOpenDissection?.({pane:'route',reason:'Настройка участков дороги и распределения км'});
  });
  root.querySelectorAll('[data-settlement-dissect-road-id]').forEach(btn=>{
   btn.onclick=()=>ctx.onOpenDissection?.({pane:'route',roadId:btn.dataset.settlementDissectRoadId,reason:'Настройка участка дороги и тарифов'});
  });
  root.querySelectorAll('[data-settlement-open-order]').forEach(btn=>{
   btn.onclick=()=>ctx.onOpenOrder?.(btn.dataset.settlementOpenOrder);
  });

  root.querySelectorAll('[data-settlement-primary]').forEach(btn=>{
   btn.onclick=async()=>{
    const action=btn.dataset.settlementPrimary;
    if(action==='next-issue'){
     const first=model.unresolved[0];
     if(!first)return;
     mapView?.clearRoad?.();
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

 return {
  sync(next={}){
   if(next.trip)state.trip=next.trip;
   if(next.track!==undefined)state.track=next.track;
   if(next.stays)state.stays=next.stays;
   if(next.jobs)state.jobs=next.jobs;
   if(next.orders)state.orders=next.orders;
   if(next.roadModel!==undefined)state.roadModel=next.roadModel;
   if(next.selectedStopId!==undefined)activeEventId=next.selectedStopId;
   mapView?.refreshPresence?.();
   paintMapTimeline();
   render();
  },
  select(stopId){
   if(activeEventId===stopId)return;
   mapView?.clearRoad?.();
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
  isDirty(){return drafts.size>0;},
  discard(){drafts.clear();pendingJobChoice.clear();pendingCrewChoice.clear();editingResolvedId=null;render();},
  destroy(){
   destroyed=true;
   timelineView?.destroy();
   mapView?.destroy();
   mapView=null;
  }
 };
}
