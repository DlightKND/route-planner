// Read models only: unknown measurements stay null, and linked work is counted once.
import {presenceSummary,presenceDaily} from './trip-review.js';
import {roadPresence,tripTimeSummary} from './trip-presence-recovery.js';
const number = v => v == null || v === '' || !Number.isFinite(+v) ? null : +v;
const sum = (rows, get) => {
  if (!rows.length) return null;
  const values = rows.map(get).map(number);
  return values.some(v => v == null) ? null : values.reduce((a, b) => a + b, 0);
};
const ratio = (a, b, scale = 1) => a != null && b > 0 ? a / b * scale : null;
const orderWorks = o => Array.isArray(o?.fin_summary?.works) ? o.fin_summary.works : [];
const workPlanHours = w => number(w?.plan_man_hours ?? w?.norm_hours);
const workDoneHours = w => w?.done_hours != null ? number(w.done_hours) : (w?.status === 'done' ? workPlanHours(w) : 0);
const inPeriod = (d, period) => d && d >= period.from && d <= period.to;

// Доля гарантии в задании — по условиям его работ (нормочасы с флагом «гарантийная»).
// Факт — по выполненным часам принятого задания, иначе — плановая доля.
export function orderWarrantyShare(order) {
  const works = orderWorks(order), plan = sum(works, workPlanHours), planShare = plan > 0 ? sum(works, w => w?.warranty ? workPlanHours(w) : 0) / plan : 0;
  if (order?.status !== 'completed') return {plan: planShare, fact: planShare};
  const done = sum(works, workDoneHours);
  return {plan: planShare, fact: done > 0 ? sum(works, w => w?.warranty ? workDoneHours(w) : 0) / done : planShare};
}

export function tripPlannedWorkHours(trip, orders = [], links = []) {
  const orderIds = links.filter(l => l.trip_id === trip.id).map(l => l.order_id);
  if (orderIds.length) {
    const byId = new Map(orders.map(o => [o.id, o]));
    let total = 0;
    for (const orderId of orderIds) {
      const order = byId.get(orderId);
      if (!order || order.deleted_at || order.status === 'cancelled') return null;
      const works = orderWorks(order);
      if (!works.length) return null;
      const hrs = sum(works, workPlanHours);
      if (hrs == null) return null;
      total += hrs;
    }
    return total;
  }
  return number(trip.route_plan?.work_h);
}

function tripPlannedWarrantyWorkHours(trip, orders = [], links = []) {
  const orderIds = links.filter(l => l.trip_id === trip.id).map(l => l.order_id);
  if (!orderIds.length) return null;
  const byId = new Map(orders.map(o => [o.id, o]));
  let total = 0;
  for (const orderId of orderIds) {
    const order = byId.get(orderId);
    if (!order || order.deleted_at || order.status === 'cancelled') return null;
    const works = orderWorks(order);
    if (!works.length) return null;
    const hrs = sum(works, w => w?.warranty ? workPlanHours(w) : 0);
    if (hrs == null) return null;
    total += hrs;
  }
  return total;
}

const kyivPartsFmt = new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function kyivTimestamp(date, hour) {
  if (!date || !Number.isFinite(hour)) return NaN;
  const target = Date.parse(date + 'T00:00:00Z') + Math.round(hour * 3600000);
  let guess = target;
  for (let i = 0; i < 4; i++) {
    const p = Object.fromEntries(kyivPartsFmt.formatToParts(guess).map(x => [x.type, x.value]));
    const seen = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    if (seen === target) break;
    guess += target - seen;
  }
  return guess;
}

// Плановая длительность выезда по графику: от старта первого бруска до конца последнего
// (включая дорогу, работы и ночёвки, в той же календарной шкале, что и finished_at − started_at).
function tripScheduledDurationHours(trip, groups = []) {
  const parts = groups
    .filter(g => g.trip_id === trip.id && !g.booking)
    .flatMap(g => g.parts || [])
    .filter(p => p?.date && Number.isFinite(Number(p.start)) && Number.isFinite(Number(p.end)) && Number(p.end) > Number(p.start));
  if (!parts.length) return null;
  const starts = parts.map(p => kyivTimestamp(p.date, Number(p.start))).filter(Number.isFinite);
  const ends = parts.map(p => kyivTimestamp(p.date, Number(p.end))).filter(Number.isFinite);
  if (!starts.length || !ends.length) return null;
  const span = (Math.max(...ends) - Math.min(...starts)) / 3600000;
  return span > 0 ? span : null;
}

function tripPlannedDurationHours(trip, orders = [], links = [], groups = []) {
  const scheduled = tripScheduledDurationHours(trip, groups);
  if (scheduled != null) return scheduled;
  const driveH = number(trip.route_plan?.drive_h);
  const workH = tripPlannedWorkHours(trip, orders, links);
  const crew = [...new Set([trip.lead_engineer, ...(trip.engineer_ids || [])].filter(Boolean))];
  if (driveH == null || workH == null || !crew.length) return null;
  return driveH + workH / crew.length;
}

// Доля гарантии для стоянки, когда service_order_id не заполнен:
// выводим по job_id среди заданий выезда (как fin.stay_split), взвешивая по fin_summary.presence или плану.
export function resolveStayWarrantyShare({ orderId = null, jobId = null, tripId = null, orders = [], links = [] }) {
  const byId = new Map(orders.map(o => [o.id, o]));
  if (orderId && byId.has(orderId)) return orderWarrantyShare(byId.get(orderId)).fact;
  if (!jobId) return 0;
  const linkedIds = tripId ? new Set(links.filter(l => l.trip_id === tripId).map(l => l.order_id)) : null;
  let candidates = orders.filter(o => !o.deleted_at && o.status !== 'cancelled' && o.job_id === jobId && (!linkedIds || !linkedIds.size || linkedIds.has(o.id)));
  if (!candidates.length) candidates = orders.filter(o => !o.deleted_at && o.status !== 'cancelled' && o.job_id === jobId);
  if (!candidates.length) return 0;
  if (candidates.length === 1) return orderWarrantyShare(candidates[0]).fact;
  if (tripId) {
    let pSum = 0, pWar = 0;
    for (const o of candidates) {
      const h = (o.fin_summary?.presence || []).filter(p => p.trip_id === tripId).reduce((a, p) => a + (Number(p.hours) || 0), 0);
      if (h > 0) { pSum += h; pWar += h * orderWarrantyShare(o).fact; }
    }
    if (pSum > 0) return pWar / pSum;
  }
  let wSum = 0, wWar = 0;
  for (const o of candidates) {
    const h = sum(orderWorks(o), workPlanHours) ?? 0;
    if (h > 0) { wSum += h; wWar += h * orderWarrantyShare(o).fact; }
  }
  if (wSum > 0) return wWar / wSum;
  return candidates.reduce((a, o) => a + orderWarrantyShare(o).fact, 0) / candidates.length;
}

export function statisticsPlanBlocks(trips=[],orders=[],period,links=[]) {
  const blocks=[];let unknown=0;
  const crew=row=>[...new Set([row.lead_engineer,...(row.engineer_ids||[])].filter(Boolean))];
  for(const t of trips){
    if(t.deleted_at||t.status==='cancelled'||!inPeriod(t.date_from,period))continue;
    const driveH=number(t.route_plan?.drive_h),workH=tripPlannedWorkHours(t,orders,links),people=crew(t);
    if(workH==null||driveH==null||!people.length){unknown++;continue;}
    people.forEach(engineer=>blocks.push({id:`stats:${t.id}:${engineer}`,kind:'trip',tripId:t.id,engineer,from:t.date_from,to:t.date_to||t.date_from,workH:workH/people.length,driveToH:driveH/2,driveBackH:driveH/2,jobIds:[t.id],plan:t.day_plan?.start?{start:t.day_plan.start}:null}));
  }
  for(const o of orders){
    if(o.deleted_at||o.status==='cancelled'||!['depot','remote'].includes(o.work_mode)||!inPeriod(o.date_from,period))continue;
    const people=crew(o),works=orderWorks(o),hours=works.length?sum(works,workPlanHours):null;
    if(!people.length||hours==null){unknown++;continue;}
    people.forEach(engineer=>blocks.push({id:`stats:${o.id}:${engineer}`,kind:'job',engineer,from:o.date_from,to:o.date_to||o.date_from,workH:hours/people.length,jobIds:[o.id]}));
  }
  return {blocks,unknown};
}

export function trackMotion(segments = []) {
  let km = 0, hours = 0;
  for (const segment of segments) {
    // Reconstructed road gaps can contain stops; they are not measured driving time.
    if (segment.kind !== 'track' || !(number(segment.km) > 0)) continue;
    const ms = number(segment.ms) ?? (Date.parse(segment.toTs) - Date.parse(segment.fromTs));
    if (!(ms > 0) || segment.km / (ms / 36e5) > 300) continue;
    km += +segment.km; hours += ms / 36e5;
  }
  return { km, hours, speed: ratio(km, hours) };
}

export function roadPersonHours({trips=[],tracks=[],presence=[],period,engineerIds=[]}) {
  const selected=new Set(engineerIds),daily=[];
  let known=0,unknown=0,partial=0,gapHours=0,routeHours=0;
  for(const trip of trips){
    if(!['done','finished','in_progress'].includes(trip.status)||!inPeriod(trip.date_from,period))continue;
    const stays=presence.filter(s=>s.trip_id===trip.id),summary=presenceSummary(stays);
    // Отсутствие трека у чужого экипажа не делает выбранную команду неполной.
    // Если есть снимок приёмки, учитываем его даже после замены инженера в плане.
    const crew=stays.filter(s=>s.status==='approved'&&['snapshot','manager'].includes(s.crew_source)).flatMap(s=>s.crew_ids||[]);
    const relevant=crew.length?crew:[trip.lead_engineer,...(trip.engineer_ids||[])].filter(Boolean);
    if(relevant.length&&!relevant.some(id=>selected.has(id)))continue;
    const track=tracks.find(t=>t.trip_id===trip.id);
    const segments=track?.segments||track?.data?.segments;
    const km=number(trip.fact_km);
    if(km===0&&trip.status==='done'){known++;continue;}
    const approvedStays=stays
      .filter(s=>s.status==='approved'&&s.job_id&&['snapshot','manager'].includes(s.crew_source))
      .map(s=>({from:Date.parse(s.stay_from),to:Date.parse(s.stay_to),crew:[...new Set((s.crew_ids||[]).filter(Boolean))].sort()}))
      .filter(s=>s.crew.length);
    if(km==null||!Array.isArray(segments)||!segments.length||!approvedStays.length||!summary.complete){unknown++;continue;}
    const allSameCrew=approvedStays.every(s=>JSON.stringify(s.crew)===JSON.stringify(approvedStays[0].crew));
    let orderedStays=approvedStays;
    if(!allSameCrew){
      // Последовательная смена экипажа между стоянками допускается; пересекающиеся стоянки с разным экипажем — конфликт.
      if(approvedStays.some(s=>!Number.isFinite(s.from)||!Number.isFinite(s.to)||s.to<=s.from)){unknown++;continue;}
      orderedStays=[...approvedStays].sort((a,b)=>a.from-b.from||a.to-b.to);
      let conflict=false;
      for(let i=0;i<orderedStays.length&&!conflict;i++){
        for(let j=i+1;j<orderedStays.length;j++){
          if(orderedStays[j].from<orderedStays[i].to&&JSON.stringify(orderedStays[j].crew)!==JSON.stringify(orderedStays[i].crew)){conflict=true;break;}
        }
      }
      if(conflict){unknown++;continue;}
    }
    const lastStay=orderedStays.reduce((best,s)=>s.to>best.to?s:best,orderedStays[0]);
    const crewForInterval=(fromMs,toMs)=>{
      if(allSameCrew)return approvedStays[0].crew;
      const next=orderedStays.find(s=>s.from>=toMs-60000)||orderedStays.find(s=>s.from>=fromMs);
      return (next||lastStay).crew;
    };
    const rebuilt=roadPresence(trip,track,stays);
    if(rebuilt?.version===1&&rebuilt.usable&&Array.isArray(rebuilt.motion_intervals)){
      const intervals=rebuilt.motion_intervals;
      if(!intervals.length||intervals.some(s=>!Number.isFinite(Date.parse(s.from))||!Number.isFinite(Date.parse(s.to))||Date.parse(s.to)<=Date.parse(s.from))){unknown++;continue;}
      const roadStays=intervals.map(s=>{
        const a=Date.parse(s.from),b=Date.parse(s.to);
        return {trip_id:trip.id,job_id:'road',status:'approved',crew_ids:crewForInterval(a,b),crew_source:'snapshot',
          stay_from:s.from,stay_to:s.to,minutes_mgr:(b-a)/60000,roadSource:s.source};
      });
      // Use the same selected crew and calendar days for the total and its tooltip.
      for(const entry of presenceDaily(roadStays,period.from,period.to,selected)){
        if(entry.roadSource==='gap')gapHours+=entry.hours;
        if(entry.roadSource==='ors')routeHours+=entry.hours;
        daily.push(entry);
      }
      if(rebuilt.drive_complete===false)partial++;
      known++;continue;
    }
    if(rebuilt?.drive_complete===false||rebuilt?.usable===false){unknown++;continue;}
    const motion=trackMotion(segments);
    if(!motion.hours||Math.abs(motion.km-km)>Math.max(.1,km*.005)||segments.some(s=>s.kind!=='track'||!(number(s.km)>0))){unknown++;continue;}
    const intervals=segments.map(s=>({from:Date.parse(s.fromTs),to:Date.parse(s.toTs)})).sort((a,b)=>a.from-b.from);
    if(intervals.some((s,i)=>!Number.isFinite(s.from)||!Number.isFinite(s.to)||s.to<=s.from||(i&&s.from<intervals[i-1].to)||stays.some(p=>p.status==='approved'&&s.from<Date.parse(p.stay_to)&&s.to>Date.parse(p.stay_from)))){unknown++;continue;}
    // Frozen, reviewed crew rather than today's editable trip assignment.
    const roadStays=intervals.map(s=>({trip_id:trip.id,job_id:'road',status:'approved',crew_ids:crewForInterval(s.from,s.to),crew_source:'snapshot',stay_from:new Date(s.from).toISOString(),stay_to:new Date(s.to).toISOString(),minutes_mgr:(s.to-s.from)/60000}));
    daily.push(...presenceDaily(roadStays,period.from,period.to,selected));known++;
  }
  return {daily,hours:daily.reduce((n,r)=>n+r.hours,0),known,unknown,partial,gapHours,routeHours,complete:unknown===0&&partial===0};
}

export function dashboardMetrics({trips = [], orders = [], links = [], tracks = [], stays = [], groups = [], period, engineerIds = [], factHours = {}}) {
  const ids = new Set(engineerIds.map(String));
  const team = row => [row.lead_engineer, ...(row.engineer_ids || [])].some(id => ids.has(String(id)));
  const scoped = trips.filter(t => !t.deleted_at && t.status !== 'cancelled' && inPeriod(t.date_from, period) && team(t));
  const tripIds = new Set(scoped.map(t => t.id));
  const completed = scoped.filter(t => t.status === 'done');
  const completedIds = new Set(completed.map(t => t.id));
  const linked = new Set(links.filter(l => tripIds.has(l.trip_id)).map(l => l.order_id));
  const fieldDone = new Set(links.filter(l => completedIds.has(l.trip_id)).map(l => l.order_id));
  const outside = new Set(links.filter(l => !tripIds.has(l.trip_id)).map(l => l.order_id));
  const tasks = orders.filter(o => !o.deleted_at && o.status !== 'cancelled' && (linked.has(o.id) || (['depot','remote'].includes(o.work_mode) && inPeriod(o.date_from, period) && team(o))));
  const accepted = tasks.filter(o => o.status === 'completed');
  const works = tasks.flatMap(orderWorks);
  const doneWorks = accepted.flatMap(orderWorks);
  const fieldWorks = accepted.filter(o => fieldDone.has(o.id) && !outside.has(o.id)).flatMap(orderWorks);
  const doneNorm = sum(doneWorks, workDoneHours);
  const fieldNorm = sum(fieldWorks, workDoneHours);
  const warranty = sum(doneWorks, w => w?.warranty ? workDoneHours(w) : 0);
  const kmDone = completed.filter(t => number(t.fact_km) != null);
  const motion = tracks.filter(t => completedIds.has(t.trip_id)).map(t => trackMotion(t.segments || t.data?.segments));
  const motionKm = motion.reduce((n, m) => n + m.km, 0), motionHours = motion.reduce((n, m) => n + m.hours, 0);
  const normCoverage = completed.every(t => {
    const taskIds=[...new Set(links.filter(l=>l.trip_id===t.id).map(l=>l.order_id))];
    return taskIds.length>0 && taskIds.every(id => accepted.some(o => o.id===id && !outside.has(id) && orderWorks(o).length>0));
  });
  const staysByTrip = new Map();
  for (const s of stays) {
    if (!staysByTrip.has(s.trip_id)) staysByTrip.set(s.trip_id, []);
    staysByTrip.get(s.trip_id).push(s);
  }
  const elapsed = completed.map(t => tripTimeSummary(t, tracks.find(x => x.trip_id === t.id), staysByTrip.get(t.id) || []));
  const durations = new Map(completed.map((t,i) => [t.id,elapsed[i]]));
  const planned = new Map(scoped.map(t => [t.id,tripPlannedDurationHours(t,orders,links,groups)]));
  const hasStopped = elapsed.some(x => x.stopped != null);
  const warrantyPlans = new Map(scoped.map(t => [t.id,tripPlannedWarrantyWorkHours(t,orders,links)]));
  const presenceFact = sum(completed, t => factHours[t.id]);
  const hasCanonicalPresence = orders.some(o => Array.isArray(o.fin_summary?.presence) && o.fin_summary.presence.length > 0);
  const presenceWarFact = presenceFact != null && (hasCanonicalPresence || stays.length)
    ? sum(completed, t => {
        // 1) Канонический источник из приёмки выезда (fin.task_presence -> fin_summary.presence).
        let canonicalSum = 0, canonicalWar = 0;
        for (const o of orders) {
          if (o.deleted_at || o.status === 'cancelled') continue;
          const h = (o.fin_summary?.presence || []).filter(p => p.trip_id === t.id).reduce((a, p) => a + (Number(p.hours) || 0), 0);
          if (h > 0) { canonicalSum += h; canonicalWar += h * orderWarrantyShare(o).fact; }
        }
        if (canonicalSum > 0) return Math.min(number(factHours[t.id]) ?? canonicalWar, canonicalWar);
        // 2) Фоллбэк по подтверждённым стоянкам (service_order_id или вывод по job_id).
        const list = (staysByTrip.get(t.id) || []).filter(s => s.status === 'approved' && s.job_id && ['snapshot', 'manager'].includes(s.crew_source) && s.minutes_mgr != null);
        return list.reduce((acc, s) => {
          const crew = [...new Set((s.crew_ids || []).filter(Boolean))];
          const share = resolveStayWarrantyShare({ orderId: s.service_order_id, jobId: s.job_id, tripId: t.id, orders, links });
          return acc + (Number(s.minutes_mgr) / 60) * crew.length * share;
        }, 0);
      })
    : null;
  return {
    // The visible detail uses the very same cohorts as the totals above.
    sources:{
      tasks:tasks.map(o=>({id:o.id,number:o.number,title:o.title,job_id:o.job_id,closed:o.status==='completed',
        plan:sum(orderWorks(o),workPlanHours),fact:o.status==='completed'?sum(orderWorks(o),workDoneHours):null,
        warrantyPlan:sum(orderWorks(o),w=>w?.warranty?workPlanHours(w):0),
        warrantyFact:o.status==='completed'?sum(orderWorks(o),w=>w?.warranty?workDoneHours(w):0):null})),
      trips:scoped.map(t=>({id:t.id,number:t.number,date:t.date_from,title:t.vehicle_label,status:t.status,
        durationPlan:planned.get(t.id),durationFact:durations.get(t.id)?.total==null?null:durations.get(t.id).total/60,
        presencePlan:tripPlannedWorkHours(t,orders,links),presenceWarPlan:warrantyPlans.get(t.id),
        presenceFact:t.status==='done'?number(factHours[t.id]):null,
        kmPlan:number(t.route_plan?.km),kmFact:t.status==='done'?number(t.fact_km):null}))
    },
    tripDurationPlan: sum(scoped, t => planned.get(t.id)),
    roadDurationPlan: sum(scoped, t => t.route_plan?.drive_h),
    tripDuration: sum(elapsed, x => x.total == null ? null : x.total / 60),
    roadDuration: sum(elapsed, x => x.road == null ? null : x.road / 60),
    tripStoppedDuration: hasStopped ? sum(elapsed, x => x.total == null || x.road == null ? null : (x.stopped ?? 0) / 60) : null,
    tripWaitDuration: hasStopped ? sum(elapsed, x => x.unallocated == null ? null : x.unallocated / 60) : null,
    durationKnown: elapsed.filter((x,i) => x.total != null && Number.isFinite(Date.parse(completed[i].finished_at))).length,
    trips: scoped.length, completed: completed.length, hoursKnown: completed.filter(t => number(factHours[t.id]) != null).length,
    kmKnown: kmDone.length, tasks: tasks.length, accepted: accepted.length,
    normPlan: sum(works, workPlanHours), normFact: doneNorm,
    // Гарантийные нормочасы — по условиям работ («гарантийная»), та же когорта.
    warrantyNormPlan: sum(works, w => w?.warranty ? workPlanHours(w) : 0), warrantyNormFact: warranty,
    presencePlan: sum(scoped, t => tripPlannedWorkHours(t, orders, links)), presenceFact,
    presenceWarPlan: sum(scoped, t => warrantyPlans.get(t.id)), presenceWarFact,
    kmPlan: sum(scoped, t => t.route_plan?.km), kmFact: sum(completed, t => t.fact_km),
    // The distance cohort and the work cohort must both be complete; no partial ratio.
    motionKm,motionHours,fieldNorm,
    distancePerNorm: normCoverage && fieldNorm > 0 ? ratio(sum(completed, t => t.fact_km), fieldNorm) : null,
    averageTripKm: ratio(sum(completed, t => t.fact_km), completed.length),
    speed: ratio(motionKm, motionHours), motionTrips: motion.filter(m => m.hours > 0).length,
    warrantyPct: ratio(warranty, doneNorm, 100),
    financePlan: null, financeFact: null, financeKnown: 0,
  };
}
