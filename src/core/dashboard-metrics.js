// Read models only: unknown measurements stay null, and linked work is counted once.
import {presenceSummary,presenceDaily} from './trip-review.js';
import {tripTimeSummary} from './trip-presence-recovery.js';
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

function tripPlannedDurationHours(trip, orders = [], links = []) {
  const driveH = number(trip.route_plan?.drive_h);
  const workH = tripPlannedWorkHours(trip, orders, links);
  const crew = [...new Set([trip.lead_engineer, ...(trip.engineer_ids || [])].filter(Boolean))];
  if (driveH == null || workH == null || !crew.length) return null;
  return driveH + workH / crew.length;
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
  let known=0,unknown=0;
  for(const trip of trips){
    if(!['done','finished','in_progress'].includes(trip.status)||!inPeriod(trip.date_from,period))continue;
    const stays=presence.filter(s=>s.trip_id===trip.id),summary=presenceSummary(stays);
    const segments=tracks.find(t=>t.trip_id===trip.id)?.segments||tracks.find(t=>t.trip_id===trip.id)?.data?.segments;
    const km=number(trip.fact_km);
    if(km===0&&trip.status==='done'){known++;continue;}
    const crews=stays.filter(s=>s.status==='approved'&&s.job_id&&['snapshot','manager'].includes(s.crew_source)).map(s=>[...new Set(s.crew_ids||[])].sort());
    if(km==null||!Array.isArray(segments)||!segments.length||!crews.length||!summary.complete||crews.some(c=>JSON.stringify(c)!==JSON.stringify(crews[0]))){unknown++;continue;}
    const rebuilt=tracks.find(t=>t.trip_id===trip.id)?.data?.presence||tracks.find(t=>t.trip_id===trip.id)?.presence;
    if(rebuilt?.version===1&&rebuilt.usable&&rebuilt.drive_complete!==false&&Array.isArray(rebuilt.motion_intervals)){
      const intervals=rebuilt.motion_intervals;
      if(intervals.some(s=>!Number.isFinite(Date.parse(s.from))||!Number.isFinite(Date.parse(s.to))||Date.parse(s.to)<=Date.parse(s.from))){unknown++;continue;}
      const roadStays=intervals.map(s=>({trip_id:trip.id,job_id:'road',status:'approved',crew_ids:crews[0],crew_source:'snapshot',stay_from:s.from,stay_to:s.to,minutes_mgr:(Date.parse(s.to)-Date.parse(s.from))/60000}));
      daily.push(...presenceDaily(roadStays,period.from,period.to,selected));known++;continue;
    }
    const motion=trackMotion(segments);
    if(!motion.hours||Math.abs(motion.km-km)>Math.max(.1,km*.005)||segments.some(s=>s.kind!=='track'||!(number(s.km)>0))){unknown++;continue;}
    const intervals=segments.map(s=>({from:Date.parse(s.fromTs),to:Date.parse(s.toTs)})).sort((a,b)=>a.from-b.from);
    if(intervals.some((s,i)=>!Number.isFinite(s.from)||!Number.isFinite(s.to)||s.to<=s.from||(i&&s.from<intervals[i-1].to)||stays.some(p=>p.status==='approved'&&s.from<Date.parse(p.stay_to)&&s.to>Date.parse(p.stay_from)))){unknown++;continue;}
    // Frozen, reviewed crew rather than today's editable trip assignment.
    const roadStays=intervals.map(s=>({trip_id:trip.id,job_id:'road',status:'approved',crew_ids:crews[0],crew_source:'snapshot',stay_from:new Date(s.from).toISOString(),stay_to:new Date(s.to).toISOString(),minutes_mgr:(s.to-s.from)/60000}));
    daily.push(...presenceDaily(roadStays,period.from,period.to,selected));known++;
  }
  return {daily,hours:daily.reduce((n,r)=>n+r.hours,0),known,unknown,complete:unknown===0};
}

export function dashboardMetrics({trips = [], orders = [], links = [], tracks = [], stays = [], period, engineerIds = [], factHours = {}}) {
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
  const hasStopped = elapsed.some(x => x.stopped != null);
  const orderById = new Map(orders.map(o => [o.id, o]));
  const presenceFact = sum(completed, t => factHours[t.id]);
  const presenceWarFact = presenceFact != null && stays.length
    ? sum(completed, t => {
        const list = (staysByTrip.get(t.id) || []).filter(s => s.status === 'approved' && s.job_id && ['snapshot', 'manager'].includes(s.crew_source) && s.minutes_mgr != null);
        return list.reduce((acc, s) => {
          const crew = [...new Set((s.crew_ids || []).filter(Boolean))];
          const share = s.service_order_id ? orderWarrantyShare(orderById.get(s.service_order_id)).fact : 0;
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
        presencePlan:tripPlannedWorkHours(t,orders,links),presenceFact:t.status==='done'?number(factHours[t.id]):null,
        kmPlan:number(t.route_plan?.km),kmFact:t.status==='done'?number(t.fact_km):null}))
    },
    tripDurationPlan: sum(scoped, t => tripPlannedDurationHours(t, orders, links)),
    roadDurationPlan: sum(scoped, t => t.route_plan?.drive_h),
    tripDuration: sum(elapsed, x => x.total == null ? null : x.total / 60),
    roadDuration: sum(elapsed, x => x.road == null ? null : x.road / 60),
    tripStoppedDuration: hasStopped ? sum(elapsed, x => x.total == null || x.road == null ? null : (x.stopped ?? 0) / 60) : null,
    tripWaitDuration: hasStopped ? sum(elapsed, x => x.unallocated == null ? null : x.unallocated / 60) : null,
    durationKnown: elapsed.filter(x => x.total != null && x.road != null).length,
    trips: scoped.length, completed: completed.length, hoursKnown: completed.filter(t => number(factHours[t.id]) != null).length,
    kmKnown: kmDone.length, tasks: tasks.length, accepted: accepted.length,
    normPlan: sum(works, workPlanHours), normFact: doneNorm,
    // Гарантийные нормочасы — по условиям работ («гарантийная»), та же когорта.
    warrantyNormPlan: sum(works, w => w?.warranty ? workPlanHours(w) : 0), warrantyNormFact: warranty,
    presencePlan: sum(scoped, t => tripPlannedWorkHours(t, orders, links)), presenceFact,
    presenceWarPlan: sum(scoped, t => tripPlannedWarrantyWorkHours(t, orders, links)), presenceWarFact,
    kmPlan: sum(scoped, t => t.route_plan?.km), kmFact: sum(completed, t => t.fact_km),
    // The distance cohort and the work cohort must both be complete; no partial ratio.
    distancePerNorm: normCoverage && fieldNorm > 0 ? ratio(sum(completed, t => t.fact_km), fieldNorm) : null,
    averageTripKm: ratio(sum(completed, t => t.fact_km), completed.length),
    speed: ratio(motionKm, motionHours), motionTrips: motion.filter(m => m.hours > 0).length,
    warrantyPct: ratio(warranty, doneNorm, 100),
    financePlan: null, financeFact: null, financeKnown: 0,
  };
}
