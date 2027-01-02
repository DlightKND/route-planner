import {calendarPeriodBounds} from './core/calendar-period.js';
import {journalStays,reviewedStop,routeAmounts,presenceRoadConflicts} from './core/gps-journal.js';
import {readTripPeriods,tripWithPeriod} from './trip-periods.js';
import {mountGpsRecord} from './gps-record/page.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const result=({data,error})=>{if(error)throw error;return data;};
const reviewFor=(stays,track,{automatic=0,gaps=null,missingTrack=!track||routeAmounts(track).gps==null}={})=>({total:stays.length,confirmed:stays.filter(s=>s.status==='approved').length,done:Math.min(stays.length,stays.filter(reviewedStop).length+automatic),recovery:stays.some(s=>s.presence_evidence?.recovery_parts?.length),gaps:gaps??routeAmounts(track).unknown.length,missingTrack,conflicts:stays.filter(s=>presenceRoadConflicts(s,track).length).length});

// Журнал GPS: список выездов для реестра и страница GPS-записи выезда (src/gps-record).
export function createJournalTrips(ctx){
 let view=null,token=0;
 async function list(offset=0,vehicleId=''){
  if(ctx.role()!=='admin')return [];
  const bounds=calendarPeriodBounds(ctx.period());let query=ctx.db().from('trips').select('id,number,code,vehicle_id,started_at,finished_at,status,owner_id,curator_id,fact_km').is('deleted_at',null).not('started_at','is',null).lt('started_at',bounds.until).or('finished_at.is.null,finished_at.gte.'+bounds.from).order('started_at',{ascending:false});if(vehicleId)query=query.eq('vehicle_id',vehicleId);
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
 async function mount(root,entry,options={}){
  destroy();const version=token,uid=ctx.userId();
  const current=()=>uid===ctx.userId()&&version===token&&root.isConnected;
  const remount=async(notice='',state={})=>{
   try{await mount(root,entry,{...options,stopId:null,roadId:null,pane:null,...state,notice});}
   catch(error){
    if(uid!==ctx.userId()||!root.isConnected)return;
    root.innerHTML='<p class="gr-message is-error" role="alert">Не удалось обновить данные: '+esc(error.message)+'</p><button type="button" class="btn" data-journal-retry>Повторить загрузку</button>';
    root.querySelector('[data-journal-retry]').onclick=()=>remount(notice,state);
   }
  };
  const next=await mountGpsRecord(root,ctx,entry,{...options,isCurrent:current,remount});
  if(current())view=next;else next?.destroy();
 }
 return {list,mount,destroy,navigate:state=>view?.navigate(state),discard(){view?.discard();destroy();},isDirty:()=>!!view?.isDirty()};
}
