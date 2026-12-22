import {durationText,distanceText} from './journal-display.js';
import {acceptedPresenceIntervals,presenceBounds,roadPresence} from './trip-presence-recovery.js';

export const reviewedStop=s=>['approved','rejected'].includes(s.status);
// Fields needed to distinguish untouched GPS fragments from real pending visits.
export const presenceColumns='id,trip_id,vehicle_id,job_id,service_order_id,stay_from,stay_to,status,minutes_raw,minutes_mgr,crew_ids,crew_source,presence_evidence,recovery_acceptance,accepted_intervals,created_at,manual_origin,recovery_key,task_allocations_explicit,mgr_at,mgr_by,eng_at,eng_by,minutes_eng,note';
// Direct table reads (list and read-only fallback) do not pass through
// the two journal RPCs. Mirror fin.gps_fragment_ids for untouched gaps.
// Compare the evidence endpoints, not the rounded duration of a stop.
export function journalStays(rows=[]){
 const parts=new Map();
 const key=(s,a,b)=>JSON.stringify([s.trip_id,s.vehicle_id,s.job_id,s.service_order_id,Date.parse(a),Date.parse(b)]);
 for(const s of rows){
  const ev=s.presence_evidence;
  if(!s.recovery_key||s.manual_origin||!s.job_id||!s.vehicle_id||!ev?.job_ids?.includes(s.job_id))continue;
  for(const part of ev.recovery_parts||[]){
   if(!(Date.parse(part.to)>Date.parse(part.from)))continue;
   const k=key(s,part.gps_original?.from||part.from,part.gps_original?.to||part.to);
   parts.set(k,Math.max(parts.get(k)||0,Date.parse(s.created_at)));
  }
 }
 if(!parts.size)return rows;
 return rows.filter(s=>{
  if(s.status!=='detected'||s.crew_source!=='snapshot'||s.manual_origin||s.task_allocations_explicit||
     s.presence_evidence||s.recovery_key||s.accepted_intervals||Object.keys(s.recovery_acceptance||{}).length||
     s.mgr_at||s.mgr_by||s.minutes_mgr!=null||s.eng_at||s.eng_by||s.minutes_eng!=null||s.note)return true;
  return !(Date.parse(s.created_at)<=parts.get(key(s,s.stay_from,s.stay_to)));
 });
}
export function stopKind(stay){
 if(['visit','road','excluded','later'].includes(stay.stop_kind))return stay.stop_kind;
 if(stay.status==='rejected')return /^Остановка в пути(?:\s|[·:.—]|$)/u.test(stay.note||'')?'road':'excluded';
 return stay.status==='approved'||stay.job_id?'visit':'later';
}
export function decisionComment(note=''){return String(note??'').replace(/^(?:Остановка в пути|Исключено из присутствия|Посещение подтверждено)\s*[·:—]?\s*/u,'');}
export function decisionReason(stay,comment=''){
 const text=decisionComment(comment).trim();
 return (stopKind(stay)==='road'?'Остановка в пути':stay.status==='rejected'?'Исключено из присутствия':'Посещение подтверждено')+' · '+(text||'Проверено по данным поездки');
}
export const minutesText=durationText;
export const numericText=value=>Number(value||0).toLocaleString('ru-RU',{maximumFractionDigits:2});
export const kmText=distanceText;
export function evidenceExtent(stay){
 const intervals=[...(stay.presence_evidence?.gps_intervals||[]),...(stay.presence_evidence?.recovery_parts||[])],from=[stay.stay_from,...intervals.map(p=>p.from)].map(Date.parse).filter(Number.isFinite),to=[stay.stay_to,...intervals.map(p=>p.to)].map(Date.parse).filter(Number.isFinite);
 return {from:from.length?new Date(Math.min(...from)).toISOString():stay.stay_from,to:to.length?new Date(Math.max(...to)).toISOString():stay.stay_to};
}
export function stopPlace(stay, jobs = [], index = 0) {
  const job = jobs.find(j => j.id === stay.job_id);
  const clean = value => typeof value === 'string' ? value.trim() : '';
  const title = [stay.display_name, stay.site_name, stay.object_name,
    job?.clients?.name, stay.address].map(clean).find(Boolean)
    || `Остановка ${index + 1}`;
  const hasCoordinates = stay.lat != null && stay.lng != null &&
    Number.isFinite(Number(stay.lat)) && Number.isFinite(Number(stay.lng));
  const address = [stay.address, job?.clients?.address, job?.clients?.addr]
    .map(clean).find(Boolean);
  const location = address || (hasCoordinates
    ? `${Number(stay.lat).toFixed(4)}, ${Number(stay.lng).toFixed(4)}`
    : 'Адрес не указан');
  return {title, fullTitle: title, location};
}

export function stopTitle(stay, jobs = [], index = 0) {
  return stopPlace(stay, jobs, index).fullTitle;
}

export function stopState(stay){return stay.status==='approved'?'Присутствие подтверждено':'Присутствие не подтверждено';}
export function journalEntries(unassigned,trips){
 const records=new Map();
 // Canonical keys are stable even before a linked trip page arrives.
 for(const source of unassigned){
  if(source.state==='linked'&&source.trip_id&&source.resolution?.link_mode==='supplement'){
   records.set(source.id,{...source,_supplement:true});
  }else if(source.state==='linked'&&source.trip_id){const id='trip:'+source.trip_id,old=records.get(id);records.set(id,{...source,id,_trip:{id:source.trip_id,vehicle_id:source.vehicle_id,started_at:source.started_at,finished_at:source.ended_at||source.last_ts},_sources:[...(old?._sources||[]),source]});}
  else records.set(source.id,{...source});
 }
 for(const trip of trips){const id='trip:'+trip.id,old=records.get(id);records.set(id,{id,trip_id:trip.id,_trip:trip,_sources:old?._sources||[],vehicle_id:trip.vehicle_id,started_at:trip.started_at,last_ts:trip.finished_at||trip.updated_at||trip.started_at,ended_at:trip.finished_at,state:trip.finished_at?'linked':'recording'});}
 return [...records.values()].sort((a,b)=>Date.parse(b.started_at)-Date.parse(a.started_at)||String(a.id).localeCompare(String(b.id)));
}
export function routeAmounts(track){
 const data=track?.data||track||{},parts=data.segments||[],sum=kind=>parts.filter(s=>s.kind===kind).reduce((n,s)=>n+(Number(s.km)||0),0);
 const gps=Number.isFinite(data.trackKm)?data.trackKm:parts.length?sum('track'):null,restored=Number.isFinite(data.roadKm)?data.roadKm:parts.length?sum('road'):null;
 return {gps,restored,total:gps==null?null:gps+(restored||0),unknown:parts.filter(s=>!['track','road'].includes(s.kind)||s.gps_mode==='defer')};
}
export function presenceRoadConflicts(stay,track){
 if(stay.status!=='approved')return [];
 const accepted=acceptedPresenceIntervals(stay).map(p=>[Date.parse(p.from),Date.parse(p.to)]);
 return ((track?.data||track)?.presence?.motion_intervals||[]).filter(m=>{const from=Date.parse(m.from),to=Date.parse(m.to);return accepted.some(([a,b])=>a<to&&b>from);});
}
export function tripReviewIssues(trip){
 const r=trip.review||{},issues=[];
 const unresolved=Math.max(0,Number(r.total||0)-Number(r.done||0));
 if(unresolved>0)issues.push({kind:'stops',count:unresolved,label:'Не проверено стоянок: '+unresolved});
 if(r.conflicts)issues.push({kind:'route',count:Number(r.conflicts),label:'Конфликты времени: '+Number(r.conflicts)});
 if(trip.status!=='done'){
  if(r.gaps)issues.push({kind:'route',count:typeof r.gaps==='number'?r.gaps:null,label:typeof r.gaps==='number'?'Участки без дорожного подтверждения: '+r.gaps:'Есть неизмеренные разрывы GPS'});
  if(r.missingTrack)issues.push({kind:'route',count:1,label:'Трек отсутствует · нужна проверка'});
 }
 if(trip.status==='finished'&&!issues.length)issues.push({kind:'confirm',count:1,label:'Ожидает принятия выезда'});
 return issues;
}
export const tripAttention=trip=>tripReviewIssues(trip).length>0;
export function activityTimeline(trip,track,stays){
 const data=track?.data||track||{},from=Date.parse(trip.started_at),to=Date.parse(trip.finished_at||data.presence?.source_to);
 if(!Number.isFinite(from)||!Number.isFinite(to)||to<=from)return [];
 const motion=[...(roadPresence(trip,data,stays)?.motion_intervals||[]),...(data.segments||[]).filter(s=>s.kind==='track'&&s.fromTs&&s.toTs).map(s=>({from:s.fromTs,to:s.toTs,source:'gps'}))].map(m=>({...m,kind:'drive',recovery:m.source==='ors'||m.source==='gap'}));
 const stopParts=stays.flatMap(s=>{
  const base={kind:'stop',id:s.id,from:s.stay_from,to:s.stay_to};if(!s.stay_to)return [];
  if(!presenceBounds(s))return [{...base,recovery:false}];
  return [...(s.presence_evidence.gps_intervals||[]).map(p=>({...base,...p,recovery:false})),...(s.presence_evidence.recovery_parts||[]).map(p=>({...base,...p,recovery:true}))];
 });
 // Sweep interval boundaries once; keep original source order for overlapping evidence.
 const source=[...motion,...stopParts].map(s=>({...s,start:Date.parse(s.from),end:Date.parse(s.to)}));
 const cuts=[...new Set([from,to,...source.flatMap(s=>[s.start,s.end]).filter(t=>t>from&&t<to)])].sort((a,b)=>a-b);
 const events=source.flatMap((s,index)=>s.end>s.start&&s.start<to&&s.end>from?[{time:Math.max(from,s.start),index,open:true},{time:Math.min(to,s.end),index,open:false}]:[]).sort((a,b)=>a.time-b.time);
 const active=new Set(),stops=[],drives=[];
 function push(heap,index){let i=heap.length;heap.push(index);while(i){const parent=(i-1)>>1;if(heap[parent]<=index)break;heap[i]=heap[parent];i=parent;}heap[i]=index;}
 function first(heap){while(heap.length&&!active.has(heap[0])){const last=heap.pop();if(!heap.length)break;let i=0;while(i*2+1<heap.length){let child=i*2+1;if(child+1<heap.length&&heap[child+1]<heap[child])child++;if(heap[child]>=last)break;heap[i]=heap[child];i=child;}heap[i]=last;}return heap.length?source[heap[0]]:null;}
 let cursor=0;
 return cuts.slice(1).map((b,i)=>{const a=cuts[i];while(cursor<events.length&&events[cursor].time<=a){const event=events[cursor++];if(event.open){active.add(event.index);push(source[event.index].kind==='stop'?stops:drives,event.index);}else active.delete(event.index);}const stop=first(stops),drive=first(drives),part=stop||drive;return {from:a,to:b,left:(a-from)/(to-from)*100,width:(b-a)/(to-from)*100,kind:part?.kind||'unknown',recovery:!!part?.recovery,stopId:stop?.id,conflict:!!stop&&!!drive};});
}
