import {describe,it,expect,vi} from 'vitest';
import {rebuildTripTrack,presenceBounds,acceptedPresenceIntervals,intervalMinutes} from '../src/core/trip-presence-recovery.js';
const base={lat:49.07,lng:33.42};
const p=(km,min)=>({...base,lng:base.lng+km/(111.32*Math.cos(base.lat*Math.PI/180)),ts:new Date(Date.UTC(2026,9,12,6)+min*60000).toISOString()});
const run=(km,from,to)=>Array.from({length:to-from+1},(_,i)=>p(km,from+i));
const stop=km=>({...p(km,0),job_id:'job-'+km,name:'Объект '+km});
const reach=sec=>vi.fn(async(a,b,dt)=>({sec:typeof sec==='function'?sec(a,b):sec,ok:true,km:Math.abs((a.lng-b.lng))*111,line:[[a.lng,a.lat],[b.lng,b.lat]]}));
const context=(stops,points)=>({stops,started_at:points[0].ts,finished_at:points.at(-1).ts});
describe('late GPS restart',()=>{
 const samples=()=>[{...p(97.74,-1),status:'moving',speed:14},{...p(97.8,0),status:'idle',moving:false,speed:0},
  {...p(97.823,402+44/60),status:'moving',moving:true,speed:6},
  {...p(97.897,408+19/60),status:'moving',speed:6},p(98.04,409+19/60)];
 const recover=(pts,sites=[stop(100)])=>rebuildTripTrack(pts,{stayRadiusM:2500},context(sites,pts),reach(40));
 it('recovers a sleeping tracker at a single job despite a 5:35 delay, without adding road time or km',async()=>{
  const pts=samples(),m=await recover(pts);
  expect(m.presence.stays).toHaveLength(1);
  expect(m.presence.stays[0]).toMatchObject({job_id:'job-100',gps_minutes:0,recovered_minutes:402.733,
   presence_evidence:{recovery_parts:[{from:pts[1].ts,to:pts[2].ts,basis:'parked'}]}});
  expect(m.presence.skipped.some(x=>x.from===pts[1].ts)).toBe(false);
  expect(m.segments.some(s=>s.fromTs===pts[1].ts)).toBe(false);
  expect(m.segments.filter(s=>s.kind==='road')).toHaveLength(1);
 });
 it.each(['moving','fast','ambiguous','far','late','missing','overnight','outside'])('keeps an uncertain gap open (%s)',async mode=>{
  const pts=samples(),sites=[stop(100)];
  if(mode==='moving')pts[1].moving=true;
  if(mode==='fast')pts[2].speed=40;
  if(mode==='ambiguous')sites.push(stop(98));
  if(mode==='far')Object.assign(pts[2],p(97.90,402+44/60));
  if(mode==='late')for(const pt of pts.slice(3))pt.ts=new Date(Date.parse(pt.ts)+6*60000).toISOString();
  if(mode==='missing')pts.pop();
  if(mode==='overnight')for(const pt of pts.slice(2))pt.ts=new Date(Date.parse(pt.ts)+12*3600000).toISOString();
  if(mode==='outside')sites.splice(0,1);
  const m=await recover(pts,sites);
  expect(m.presence.stays).toHaveLength(0);
  expect(m.presence.skipped.some(x=>x.from===pts[1].ts)).toBe(true);
 });
});
it('restores missing arrival using the same ORS response and locks three observed hours',async()=>{
 const points=[p(0,-1),p(1,0),...run(100,360,540)],road=reach(3*3600);
 const m=await rebuildTripTrack(points,{},context([stop(100)],points),road);
 expect(road).toHaveBeenCalledTimes(1);expect(m.presence.stays).toHaveLength(1);
 const s=m.presence.stays[0];expect(s.gps_minutes).toBe(180);expect(s.recovered_minutes).toBe(180);expect(s.presence_evidence.recovery_parts[0].side).toBe('before');
 expect(presenceBounds(s)).toEqual({gps:180,extra:180,min:180,max:360});
 const key=s.presence_evidence.recovery_parts[0].key;
 expect(intervalMinutes(acceptedPresenceIntervals(s,{[key]:0}))).toBe(180);
 expect(intervalMinutes(acceptedPresenceIntervals(s,{[key]:60}))).toBe(240);
 expect(m.presence.total_minutes).toBe(541);expect(m.presence.drive_minutes).toBe(181);
});
it('restores missing departure after observed GPS without editing those observations',async()=>{
 const points=[...run(100,0,180),p(1,540),p(0,541)],m=await rebuildTripTrack(points,{},context([stop(100)],points),reach(3*3600));
 const s=m.presence.stays[0];expect(s.gps_minutes).toBe(180);expect(s.recovered_minutes).toBe(180);
 const part=s.presence_evidence.recovery_parts[0];expect(part.side).toBe('after');expect(part.from).toBe(p(100,180).ts);expect(part.to).toBe(p(100,360).ts);
 expect(intervalMinutes(acceptedPresenceIntervals(s,{[part.key]:30}))).toBe(210);
});
it('reconstructs a complete island through the object even when A and B have identical coordinates',async()=>{
 const points=[p(0,-1),p(1,0),p(1,360),p(0,361)],m=await rebuildTripTrack(points,{},context([stop(100)],points),reach(3600));
 expect(m.presence.stays[0]).toMatchObject({gps_minutes:0,recovered_minutes:240});
 expect(m.segments.filter(s=>s.why==='достроено при потере навигации')).toHaveLength(2);expect(m.presence.drive_minutes).toBe(122);
 expect(m.roadKm).toBeGreaterThan(0);expect(m.km).toBeCloseTo(m.segments.reduce((n,s)=>n+s.km,0));
});
it('keeps a three-hour hole between observed blocks editable rather than locking it as GPS',async()=>{
 const points=[...run(100,0,90),...run(100,270,360)],m=await rebuildTripTrack(points,{},context([stop(100)],points),reach(0));
 const s=m.presence.stays[0];expect(s.gps_minutes).toBe(180);expect(s.recovered_minutes).toBe(180);expect(s.presence_evidence.gps_intervals).toHaveLength(2);
 expect(intervalMinutes(acceptedPresenceIntervals(s,{}))).toBe(180);expect(m.presence.drive_minutes).toBe(0);
});
it('does not treat a small ETA excess as proof of bad GPS or create negative presence',async()=>{
 const points=[p(0,-1),p(1,0),p(20,6),...run(20,7,18)],m=await rebuildTripTrack(points,{},context([stop(20)],points),reach(7*60));
 expect(m.dropped).toHaveLength(0);expect(m.presence.stays[0].recovered_minutes).toBe(0);expect(m.presence.skipped[0].reason).toContain('весь промежуток');
});
it('does not recover without corroborating samples, routes or a unique object',async()=>{
 const points=[p(0,-1),p(1,0),p(1,360),p(0,361)];
 const ambiguous=await rebuildTripTrack(points,{},context([stop(100),stop(200)],points),reach(3600));
 expect(ambiguous.presence.stays).toEqual([]);expect(ambiguous.presence.skipped[0].reason).toContain('Несколько');
 const isolated=await rebuildTripTrack(points.slice(1,3),{},context([stop(100)],points),reach(3600));expect(isolated.presence.stays).toEqual([]);
 const unavailable=await rebuildTripTrack(points,{},context([stop(100)],points),null);expect(unavailable.presence.stays).toEqual([]);
});
it('bounds ORS calls and leaves exhausted or unavailable calculations unresolved',async()=>{
 const points=[p(0,-1),p(1,0),p(1,360),p(0,361)],road=reach(3600);
 const m=await rebuildTripTrack(points,{maxOrsCalls:1},context([stop(100)],points),road);
 expect(road).toHaveBeenCalledTimes(1);expect(m.presence.stays).toEqual([]);
});
it('is deterministic on repeated rebuilding and does not add inferred points to trusted GPS',async()=>{
 const points=[p(0,-1),p(1,0),...run(100,360,540)];const a=await rebuildTripTrack(points,{},context([stop(100)],points),reach(10800)),b=await rebuildTripTrack(points,{},context([stop(100)],points),reach(10800));
 expect(a.presence).toEqual(b.presence);expect(a.points).toHaveLength(points.length);
});
it('uses the shared road gate after a long hole so unreachable samples cannot create locked GPS presence',async()=>{
 const points=[p(0,-1),p(1,0),...run(100,60,80),p(2,81),p(3,82)];
 const road=async(a,b,ms)=>({sec:10800,ok:ms==null||10800<=ms/1000*1.5,km:120});
 const m=await rebuildTripTrack(points,{},context([stop(100)],points),road);
 expect(m.dropped.some(x=>x.why==='по дорогам не доехал бы')).toBe(true);
 expect(m.presence.stays).toEqual([]);
});

it.each([{gap:137.433,sec:1787.2},{gap:151.133,sec:1494.3}])('proposes an observed unbound idle stop from the gap minus road time: %j',async({gap,sec})=>{
 const a={...p(0,0),status:'idle'},b={...p(25,gap),status:'moving'},points=[p(-1,-1),a,b,p(26,gap+1)],road=reach(sec);
 const m=await rebuildTripTrack(points,{},context([stop(100)],points),road);
 expect(road).toHaveBeenCalledTimes(1);expect(m.presence.stays).toHaveLength(1);
 const s=m.presence.stays[0];expect(s.job_id).toBeNull();expect(s.gps_minutes).toBe(0);expect(s.recovered_minutes).toBeCloseTo(gap-sec/60,2);expect(s.presence_evidence.origin).toMatchObject({kind:'gps_idle',ts:a.ts,road_seconds:sec});
 const part=s.presence_evidence.recovery_parts[0],leg=m.segments.find(g=>g.kind==='road');expect(part.from).toBe(a.ts);expect(part.to).toBe(leg.fromTs);expect(leg.toTs).toBe(b.ts);expect(leg.driveSeconds).toBeCloseTo(sec,3);
 expect(m.presence.motion_intervals.filter(x=>x.source==='ors')[0].from).toBe(part.to);expect(m.presence.skipped).toEqual([]);expect(acceptedPresenceIntervals(s,{})).toEqual([]);expect(intervalMinutes(acceptedPresenceIntervals(s,{[part.key]:30}))).toBe(30);
});
it('does not create an unbound stop from a moving fix, an impossible ETA, missing routing or a short remainder',async()=>{
 const a=p(0,0),b=p(25,137),points=[p(-1,-1),a,b,p(26,138)];
 expect((await rebuildTripTrack(points,{},context([],points),reach(1800))).presence.stays).toEqual([]);
 a.status='idle';for(const road of [null,reach(137*60),reach(130*60)])expect((await rebuildTripTrack(points,{},context([],points),road)).presence.stays).toEqual([]);
});
it('reuses the mileage route at the call limit instead of spending calls on unrelated objects',async()=>{
 const points=[p(-1,-1),{...p(0,0),status:'idle'},p(25,137),p(26,138)],road=reach(1800);
 const m=await rebuildTripTrack(points,{maxOrsCalls:1},context([stop(100),stop(200)],points),road);expect(road).toHaveBeenCalledTimes(1);expect(m.presence.stays[0].job_id).toBeNull();expect(m.presence.stays[0].recovered_minutes).toBe(107);
});

it('separates GPS quality from time coverage and keeps moving vehicles out of work hours',async()=>{
 const moving=Array.from({length:11},(_,i)=>({...p(99+i*.2,i),speed:15,moving:true,status:'moving'}));
 const points=[...moving,p(103,120),p(104,121)];
 const m=await rebuildTripTrack(points,{stayRadiusM:2500},context([stop(100)],points),reach(1800));
 expect(m.presence.quality).toMatchObject({accepted:13,rejected:0,gaps:1});
 expect(m.presence.quality.coverage).toBeCloseTo(11/121);
 expect(m.presence.stays).toEqual([]);expect(m.km).toBeGreaterThan(3);
});
it('limits clusters under slow drift and respects measured speed despite stale idle status',async()=>{
 for(const step of [.06,0]){
  const points=Array.from({length:20},(_,i)=>({...p(100+i*step,i),status:'idle',speed:step?1:20}));
  const m=await rebuildTripTrack(points,{stayRadiusM:2500},context([stop(100)],points));
  expect(m.presence.stays).toEqual([]);
 }
});
it('rejects a rapid isolated bounce but preserves corroborated travel',async()=>{
 const points=[p(0,0),p(4,1),p(0,2)];
 const m=await rebuildTripTrack(points);expect(m.dropped[0].code).toBe('bounce');expect(m.km).toBe(0);
 points[1].speed=180;expect((await rebuildTripTrack(points)).km).toBeGreaterThan(7.9);
});
it('uses only the stationary side of a gap between jobs, otherwise retains the road',async()=>{
 for(const mode of ['after','before',null]){
  const points=[p(0,-1),{...p(1,0),moving:mode!=='after'},{...p(25,60),moving:mode!=='before'},p(26,61)];
  const m=await rebuildTripTrack(points,{},context([stop(1),stop(25)],points),reach(1800));
  expect(m.roadKm).toBeGreaterThan(23);
  if(!mode)expect(m.presence.stays).toEqual([]);
  else expect(m.presence.stays[0].presence_evidence.recovery_parts[0]).toMatchObject({side:mode,minutes:30});
 }
});
it('never erases real travel inside one large customer radius or infers an unrelated detour',async()=>{
 const points=[p(0,-1),{...p(0,0),moving:true},{...p(3,60),moving:true},p(4,61)];
 for(const job of [stop(1.5),stop(30)]){
  const m=await rebuildTripTrack(points,{stayRadiusM:2500},context([job],points),reach(600));
  expect(m.presence.stays).toEqual([]);expect(m.roadKm).toBeGreaterThan(2.9);
 }
});
it('requires a return heading, a compatible plan and complete route checks for an inferred visit',async()=>{
 const points=[p(0,-1),p(1,0),p(1,360),p(2,361)];
 const ctx=context([stop(100)],points);
 expect((await rebuildTripTrack(points,{},ctx,reach(3600))).presence.stays).toEqual([]);
 points[3]=p(0,361);
 ctx.plan=[{...p(150,0),type:'client'}];
 expect((await rebuildTripTrack(points,{},ctx,reach(3600))).presence.stays).toEqual([]);
 ctx.plan=[{...p(100,0),type:'client'}];
 expect((await rebuildTripTrack(points,{},ctx,reach(3600))).presence.stays).toHaveLength(1);
 const unresolved=await rebuildTripTrack(points,{maxOrsCalls:2},context([stop(100),stop(150)],points),reach(3600));
 expect(unresolved.presence.stays).toEqual([]);
});
it.each([0,.018,.05])('uses the mileage jitter threshold after a sleeping tracker at a job (%s km)',async delta=>{
 const points=[p(99,-1),{...p(100,0),status:'idle',speed:0,moving:false},
  {...p(100+delta,75),status:'moving',speed:8,moving:true},p(101,76)];
 const road=reach(60);
 const m=await rebuildTripTrack(points,{stayRadiusM:2500},context([stop(100)],points),road);
 const travelled=delta>=.03;
 expect(road).toHaveBeenCalledTimes(travelled?1:0);
 expect(m.presence.stays).toHaveLength(1);
 expect(m.presence.stays[0]).toMatchObject({job_id:'job-100',gps_minutes:0,recovered_minutes:travelled?74:75});
 expect(m.segments.filter(s=>s.kind==='road')).toHaveLength(travelled?1:0);
 expect(m.presence.drive_complete).toBe(true);
});
