import {intervalText,distanceText} from './core/journal-display.js';
import {routeAmounts,stopTitle,kmText} from './core/gps-journal.js';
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
 if(own)return own;
 return Array.isArray(trip?.engineer_ids)?trip.engineer_ids:[];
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
  const personHours=round2((mins/60)*Math.max(1,crew.length));
  const resolved=merged.status==='approved'||merged.status==='rejected';
  return {...merged,_index:index,_minutes:mins,_crew:crew,_personHours:personHours,_resolved:resolved};
 });

 const unresolved=effectiveStays.filter(s=>!s._resolved);
 const approved=effectiveStays.filter(s=>s.status==='approved');
 const totalPersonHours=round2(approved.reduce((sum,s)=>sum+s._personHours,0));
 const totalStopMinutes=approved.reduce((sum,s)=>sum+s._minutes,0);

 const factKm=trip?.fact_km!=null&&Number.isFinite(Number(trip.fact_km))?Number(trip.fact_km):null;
 const totalKm=factKm??amounts.total??0;
 const tariffs=trip?.tariffs_snapshot||roadModel?.tariffs||{};
 const kmRate=Number(tariffs?.costs?.km||0);
 const hourRate=Number(tariffs?.costs?.hour||0);

 const roadAcc=roadModel?.sections?.length&&roadModel?.item&&roadModel?.tariffs?calculateRoadAccounting(roadModel,factKm??amounts.total):null;
 const roadByJob=new Map();
 let unallocatedRoadKm=0,unallocatedRoadCost=0;
 if(roadModel?.sections?.length){
  const sourceRows=roadAcc?roadAcc.rows:roadModel.sections;
  for(const sec of sourceRows){
   const secCostRate=Number(sec.rates?.cost??kmRate);
   let assignedKm=0;
   for(const [reqId,kmVal] of Object.entries(sec.shares||{})){
    const km=Number(kmVal)||0;
    if(km<=0)continue;
    assignedKm=round2(assignedKm+km);
    const prev=roadByJob.get(reqId)||{km:0,cost:0};
    prev.km=round2(prev.km+km);
    prev.cost=round2(prev.cost+km*secCostRate);
    roadByJob.set(reqId,prev);
   }
   const rem=Math.max(0,round2((Number(sec.km??sec.measured_km)||0)-assignedKm));
   if(rem>0){unallocatedRoadKm=round2(unallocatedRoadKm+rem);unallocatedRoadCost=round2(unallocatedRoadCost+rem*secCostRate);}
  }
  const outside=roadAcc?roadAcc.outside:Math.max(0,round2(totalKm-sourceRows.reduce((s,r)=>s+(Number(r.km??r.measured_km)||0),0)));
  if(outside>0){
   unallocatedRoadKm=round2(unallocatedRoadKm+outside);
   unallocatedRoadCost=round2(unallocatedRoadCost+outside*kmRate);
  }
 }else if(totalKm>0){
  // Estimate equal/proportional split across approved stay jobs when road sections are not yet configured
  const uniqueApprovedJobs=[...new Set(approved.map(s=>s.job_id).filter(Boolean))];
  if(uniqueApprovedJobs.length===1){
   roadByJob.set(uniqueApprovedJobs[0],{km:round2(totalKm),cost:round2(totalKm*kmRate)});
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
  const road=roadByJob.get(reqId)||{km:0,cost:0};
  const labor=laborByJob.get(reqId)||{hours:0,cost:0};
  return {
   id:reqId,
   label:jobTitle(job,reqId),
   personHours:labor.hours,
   roadKm:road.km,
   laborCost:labor.cost,
   roadCost:road.cost,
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
  totalCost:round2(unallocatedLaborCost+unallocatedRoadCost)
 }:null;

 const snapshotCost=trip?.econ_snapshot?.cost_basis==='fact'&&Number.isFinite(Number(trip.econ_snapshot.cost))
  ?round2(Number(trip.econ_snapshot.cost))
  :null;
 const computedRoadCost=roadAcc?.cost!=null?roadAcc.cost:round2(totalKm*kmRate);
 const computedLaborCost=round2(totalPersonHours*hourRate);
 const fixedCost=round2(Number(trip?.econ_snapshot?.cDay||0)+Number(trip?.econ_snapshot?.cNight||0));
 const estimatedCost=snapshotCost!=null&&(!drafts||drafts.size===0)?snapshotCost:round2(computedRoadCost+computedLaborCost+fixedCost);

 // Build chronological timeline interleaving stops & road sections
 const timeline=[];
 for(const stay of effectiveStays){
  timeline.push({
   kind:'stop',
   id:stay.id,
   ts:Date.parse(stay.stay_from)||0,
   stay
  });
 }
 if(roadModel?.sections?.length){
  for(const sec of roadModel.sections){
   timeline.push({
    kind:'road',
    id:'road:'+sec.id,
    roadId:sec.id,
    ts:Date.parse(sec.start_at)||0,
    section:sec
   });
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
  estimatedCost,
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
 const drafts=new Map();
 let activeEventId=state.selectedStopId||null;
 let editingResolvedId=null;
 let mapView=null,timelineView=null,phoneMapOpen=false,saving=false,destroyed=false;

 root.classList.add('settlement-view');
 root.innerHTML=`
  <div class="settlement-summary-wrap">
   <section class="settlement-summary" aria-label="Сводка сверки выезда">
    <div class="settlement-decision" data-settlement-banner></div>
    <div class="settlement-summary-body">
     <dl class="settlement-metrics" data-settlement-metrics></dl>
     <div class="settlement-action-desk" data-settlement-cta-desk></div>
    </div>
   </section>
  </div>
  <div class="settlement-workspace">
   <section class="settlement-panel settlement-timeline-card" aria-label="Маршрут и остановки">
    <header class="settlement-panel-head">
     <h3>Маршрут и остановки</h3>
     <span class="settlement-panel-sub" data-settlement-timeline-sub></span>
     <button type="button" class="btn ghost settlement-map-toggle-phone" data-settlement-map-toggle aria-expanded="false">Карта</button>
    </header>
    <div class="settlement-timeline-scroll" data-settlement-scroll>
     <ol class="settlement-timeline" data-settlement-timeline></ol>
    </div>
   </section>
   <section class="settlement-panel settlement-map-wrap" aria-label="Карта записи">
    <header class="settlement-panel-head">
     <h3>Карта записи</h3>
     <span class="settlement-panel-sub" data-settlement-map-sub></span>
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

 const mapCanvas=root.querySelector('[data-settlement-map-canvas]');
 const mapTimeline=root.querySelector('[data-settlement-map-timeline]');
 const mapWrap=root.querySelector('.settlement-map-wrap');
 const scrollBox=root.querySelector('[data-settlement-scroll]');
 const errBox=root.querySelector('[data-settlement-error]');

 function setError(msg){
  errBox.textContent=msg||'';
  errBox.hidden=!msg;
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
   selectedStopId:activeEventId,
   onExpand:()=>ctx.onExpandMap?.(),
   onStop:stayId=>{
    activeEventId=stayId;
    ctx.onSelectStop?.(stayId);
    render();
    const el=root.querySelector(`[data-settlement-event="${cssEsc(stayId)}"]`);
    el?.scrollIntoView?.({block:'nearest',behavior:'smooth'});
   },
   onDrive:()=>ctx.onOpenDissection?.({pane:'route',reason:'Настройка маршрута и участков дороги'})
  });
  paintMapTimeline();
 }

 function paintMapTimeline(){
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
  mapTimeline.querySelectorAll('[data-journal-drive-from]').forEach(btn=>{
   btn.onclick=()=>ctx.onOpenDissection?.({pane:'route',reason:'Настройка участков дороги'});
  });
  timelineView=wireJournalTimeline(mapTimeline);
  floatJournalTimeline(mapTimeline,true);
  mapTimeline.querySelectorAll('[data-journal-stop]').forEach(b=>b.classList.toggle('is-selected',b.dataset.journalStop===activeEventId));
  timelineView?.syncSelected?.();
 }

 function renderCtaButton(model){
  const unresolvedCount=model.unresolved.length;
  const tripDone=state.trip?.status==='done';
  if(unresolvedCount>0){
   const label=`Решить ${unresolvedCount} ${plural(unresolvedCount,'вопрос','вопроса','вопросов')} ↓`;
   return `<button type="button" class="btn amber" data-settlement-primary="next-issue">${label}</button>`;
  }
  if(ctx.editable&&(drafts.size>0||!tripDone)){
   const label=tripDone?'Сохранить решения':'Принять выезд';
   return `<button type="button" class="btn amber" data-settlement-primary="accept" ${saving?'disabled':''}>${saving?'Сохраняем…':label}</button>`;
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
  const tripDone=state.trip?.status==='done';
  banner.classList.remove('is-warning','is-neutral');
  if(!ctx.editable){
   banner.classList.add('is-neutral');
   banner.innerHTML=`<span>Только просмотр</span><span class="settlement-decision-scope">Стоянок: ${model.effectiveStays.length}</span>`;
  }else if(unresolvedCount>0){
   banner.classList.add('is-warning');
   banner.innerHTML=`<span>Нужно решить ${unresolvedCount} ${plural(unresolvedCount,'вопрос','вопроса','вопросов')} перед принятием</span><span class="settlement-decision-scope">${drafts.size?'Черновик изменений: '+drafts.size:''}</span>`;
  }else if(tripDone&&drafts.size===0){
   banner.innerHTML=`<span>Выезд принят и сверен</span><span class="settlement-decision-scope">Все стоянки (${model.effectiveStays.length}) обработаны</span>`;
  }else{
   banner.innerHTML=`<span>Готово к принятию</span><span class="settlement-decision-scope">${drafts.size?'Несохранённых решений: '+drafts.size:'Все стоянки проверены'}</span>`;
  }

  // 2. 4 KPI metrics
  const resolvedCount=model.effectiveStays.length-unresolvedCount;
  root.querySelector('[data-settlement-metrics]').innerHTML=`
   <div class="settlement-metric"><dt>Пробег</dt><dd>${esc(fmtNum(model.totalKm))}<small>км</small></dd><span class="settlement-metric-note">GPS ${esc(kmText(model.amounts.gps))} · восст. ${esc(kmText(model.amounts.restored))}</span></div>
   <div class="settlement-metric"><dt>Труд на объектах</dt><dd>${esc(fmtNum(model.totalPersonHours))}<small>чел·ч</small></dd><span class="settlement-metric-note">${model.approved.length} ${plural(model.approved.length,'стоянка','стоянки','стоянок')} · ${esc(durationText(model.totalStopMinutes))}</span></div>
   <div class="settlement-metric"><dt>Расход выезда</dt><dd>${esc(fmtInt(model.estimatedCost))}<small>${esc(model.currency)}</small></dd><span class="settlement-metric-note">${state.trip?.econ_snapshot?.cost_basis==='fact'?'По факту экономики':'Оценка по тарифам'}</span></div>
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
  if(!model.timeline.length){
   listEl.innerHTML='<li class="settlement-empty hint">Остановок и участков трека в этой записи пока нет.</li>';
  }else{
   listEl.innerHTML=model.timeline.map(item=>{
    if(item.kind==='road'){
     const sec=item.section;
     const assignedNames=Object.keys(sec.shares||{}).map(reqId=>model.candidateJobs.find(j=>j.id===reqId)?.label||'Заявка').filter(Boolean);
     const selected=activeEventId===item.id;
     return `<li class="settlement-event" data-settlement-event="${esc(item.id)}">
      <button type="button" class="settlement-event-row" data-settlement-pick-road="${esc(item.roadId)}" aria-pressed="${selected}">
       <span class="settlement-time">${esc(clock(sec.start_at))}</span>
       <span class="settlement-node" aria-hidden="true">→</span>
       <span class="settlement-event-name"><strong>${esc(sec.title||'Участок дороги')}</strong><small>${esc(assignedNames.length?assignedNames.join(', '):'Дорога · без привязки к заявке')}</small></span>
       <span class="settlement-event-val">${esc(distanceText(sec.km??sec.measured_km))}<span>дорога</span></span>
      </button>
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
    const chosenJobId=stay.job_id||model.candidateJobs[0]?.id||'';
    const chosenJobLabel=model.candidateJobs.find(j=>j.id===chosenJobId)?.label||'заявку';
    const canApprove=Boolean(chosenJobId);
    const jobPicker=model.candidateJobs.length>1
     ?`<select data-settlement-job="${esc(stay.id)}" aria-label="Заявка для остановки ${stay._index+1}">${model.candidateJobs.map(j=>`<option value="${esc(j.id)}" ${j.id===chosenJobId?'selected':''}>${esc(j.label)}</option>`).join('')}</select>`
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
      <div class="settlement-issue-actions">
       ${jobPicker}
       <button type="button" class="btn settlement-confirm-btn" data-settlement-approve="${esc(stay.id)}" ${canApprove?'':'disabled'}>Подтвердить · ${esc(chosenJobLabel)}</button>
       <button type="button" class="btn ghost" data-settlement-reject="${esc(stay.id)}">Не учитывать</button>
      </div>
      <div class="settlement-issue-actions">
       <button type="button" class="btn ghost" data-settlement-dissect-stop="${esc(stay.id)}">Настроить в разборе трека →</button>
       ${!isIssue?`<button type="button" class="btn ghost" data-settlement-close-edit="${esc(stay.id)}">Свернуть</button>`:''}
      </div>
     </div>`:selected?`<div class="settlement-issue-body">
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
  const totCost=round2(rows.reduce((s,r)=>s+r.totalCost,0));
  allocBox.innerHTML=`
   <header class="settlement-panel-head">
    <h3>Разбивка по заявкам</h3>
    <button type="button" class="btn ghost" data-settlement-dissect-road>Настроить дорогу в разборе →</button>
   </header>
   <div class="settlement-table-scroll">
    <table class="settlement-alloc-table" aria-label="Разбивка пробега и времени по заявкам">
     <thead><tr><th scope="col">Заявка</th><th scope="col">Стоянки, чел·ч</th><th scope="col">Дорога, км</th><th scope="col">Сумма, ${esc(model.currency)}</th></tr></thead>
     <tbody>${rows.length?rows.map(r=>`<tr><th scope="row">${esc(r.label)}</th><td>${esc(fmtNum(r.personHours))} чел·ч</td><td>${esc(fmtNum(r.roadKm))} км</td><td>${esc(fmtInt(r.totalCost))} ${esc(model.currency)}</td></tr>`).join(''):'<tr><td colspan="4">Связанные заявки не указаны.</td></tr>'}</tbody>
     <tfoot><tr><th scope="row">Итого</th><td>${esc(fmtNum(totH))} чел·ч</td><td>${esc(fmtNum(totKm))} км</td><td>${esc(fmtInt(totCost))} ${esc(model.currency)}</td></tr></tfoot>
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
    <button type="button" class="btn ghost" data-settlement-open-order="${esc(o.id)}">Открыть задание →</button>
   </li>`).join('')}</ul>`:'<p class="hint settlement-empty">К этому выезду ещё не привязаны сервисные задания.</p>'}
  `;

  bind(model);
  mapView?.select(activeStop?.id||null);
  mapTimeline.querySelectorAll('[data-journal-stop]').forEach(b=>b.classList.toggle('is-selected',b.dataset.journalStop===activeStop?.id));
  timelineView?.syncSelected?.();
 }

 function bind(model){
  root.querySelector('[data-settlement-map-toggle]').onclick=()=>{
   phoneMapOpen=!phoneMapOpen;
   mapWrap.classList.toggle('is-open-phone',phoneMapOpen);
   const btn=root.querySelector('[data-settlement-map-toggle]');
   btn.setAttribute('aria-expanded',String(phoneMapOpen));
   btn.textContent=phoneMapOpen?'Скрыть карту':'Карта';
   if(phoneMapOpen){ensureMap();mapView?.fitRoute?.();}
  };

  root.querySelectorAll('[data-settlement-pick-stop]').forEach(btn=>{
   btn.onclick=()=>{
    const sid=btn.dataset.settlementPickStop;
    activeEventId=activeEventId===sid?null:sid;
    if(activeEventId!==editingResolvedId)editingResolvedId=null;
    ctx.onSelectStop?.(activeEventId);
    render();
   };
  });

  root.querySelectorAll('[data-settlement-pick-road]').forEach(btn=>{
   btn.onclick=()=>{
    const rid=btn.dataset.settlementPickRoad;
    activeEventId='road:'+rid;
    const sec=state.roadModel?.sections?.find(s=>s.id===rid);
    if(sec)mapView?.focusRoad?.(sec);
    render();
   };
  });

  root.querySelectorAll('[data-settlement-job]').forEach(sel=>{
   sel.onchange=()=>{
    const sid=sel.dataset.settlementJob;
    const stay=state.stays.find(s=>s.id===sid);if(!stay)return;
    const prev=drafts.get(sid)||{};
    drafts.set(sid,{...prev,job_id:sel.value});
    render();
   };
  });

  root.querySelectorAll('[data-settlement-approve]').forEach(btn=>{
   btn.onclick=()=>{
    setError('');
    const sid=btn.dataset.settlementApprove;
    const stay=state.stays.find(s=>s.id===sid);if(!stay)return;
    const sel=root.querySelector(`[data-settlement-job="${cssEsc(sid)}"]`);
    const jobId=sel?.value||drafts.get(sid)?.job_id||stay.job_id||model.candidateJobs[0]?.id||null;
    if(!jobId){setError('Выберите заявку для подтверждения стоянки.');return;}
    const mins=stayMinutes(stay);
    const crew=stayCrew(stay,state.trip);
    drafts.set(sid,{
     status:'approved',
     stop_kind:'visit',
     job_id:jobId,
     minutes_mgr:mins,
     crew_ids:crew,
     crew_source:stay.crew_source==='snapshot'?'snapshot':'manager'
    });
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
     minutes_mgr:0,
     task_allocations:[]
    });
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
  root.querySelector('[data-settlement-dissect-road]')?.addEventListener('click',()=>{
   ctx.onOpenDissection?.({pane:'route',reason:'Настройка участков дороги и распределения км'});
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
     activeEventId=first.id;
     ctx.onSelectStop?.(first.id);
     render();
     const node=root.querySelector(`[data-settlement-event="${cssEsc(first.id)}"]`);
     node?.scrollIntoView?.({block:'center',behavior:'smooth'});
     node?.querySelector('[data-settlement-approve]')?.focus?.({preventScroll:true});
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
      await ctx.onAcceptAll?.({staysToSave,confirmTrip:shouldConfirm});
      drafts.clear();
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
   activeEventId=stopId;
   render();
  },
  fitMap(){
   ensureMap();
   mapView?.fitRoute?.();
  },
  isDirty(){return drafts.size>0;},
  discard(){drafts.clear();editingResolvedId=null;render();},
  destroy(){
   destroyed=true;
   timelineView?.destroy();
   mapView?.destroy();
   mapView=null;
  }
 };
}
