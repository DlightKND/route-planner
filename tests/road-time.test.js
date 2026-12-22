import {describe,expect,it} from 'vitest';
import {roadPresence,tripTimeSummary} from '../src/core/trip-presence-recovery.js';
import {roadPersonHours,dashboardMetrics} from '../src/core/dashboard-metrics.js';
import {normalizePlannerData,plannerFacts} from '../src/core/planner-workspace.js';
import {plannerStatistics} from '../src/core/planner-statistics.js';
import {plannerStatisticsHTML} from '../src/planner-statistics-view.js';

const date='2026-10-05',period={from:date,to:date};
const ts=m=>new Date(Date.parse(date+'T05:00:00Z')+m*60000).toISOString();
const span=(a,b)=>({from:ts(a),to:ts(b)});
const trip={id:'t',status:'done',date_from:date,date_to:date,engineer_ids:['a','b'],fact_km:30,started_at:ts(0),finished_at:ts(120)};
const visit={id:'s',trip_id:'t',vehicle_id:'v',job_id:'j',service_order_id:'o',status:'approved',
 stay_from:ts(60),stay_to:ts(120),minutes_mgr:60,crew_ids:['a','b'],crew_source:'snapshot'};
const short='Остаток времени меньше минимальной стоянки';
const route=(end=29,reason=short)=>({
 trip_id:'t',segments:[{kind:'track',fromTs:ts(0),toTs:ts(20),km:10},{kind:'track',fromTs:ts(end),toTs:ts(60),km:20}],
 presence:{version:1,usable:true,drive_complete:false,skipped:[{...span(20,end),reason}],
  motion_intervals:[{...span(0,20),source:'gps'},{...span(end,60),source:'gps'}],drive_minutes:80-end}
});
const statsInput=track=>({trips:[trip],tracks:[track],presence:[visit],period,engineerIds:trip.engineer_ids});

describe('Road time on accepted trips',()=>{
 it('includes a short pause between movements once, without rewriting the GPS record',()=>{
  const track=route(),original=structuredClone(track);
  expect(tripTimeSummary(trip,track,[visit])).toMatchObject({total:120,road:60,stopped:60,unallocated:0,estimatedRoad:true});
  const team=roadPersonHours(statsInput(track));
  expect(team.hours).toBeCloseTo(2);
  expect(team.gapHours).toBeCloseTo(.3);
  expect(team.complete).toBe(true);
  const mine=roadPersonHours({...statsInput(track),engineerIds:['a']});
  expect(mine.hours).toBeCloseTo(1);
  expect(mine.gapHours).toBeCloseTo(.15);
  expect(track).toEqual(original);
 });
 it('uses the stay threshold captured with the trip and checks both motion anchors',()=>{
  const track=route(30);
  expect(roadPresence(trip,track).drive_complete).toBe(false);
  track.presence.stay_min_minutes=11;
  expect(roadPresence(trip,track).drive_complete).toBe(true);
  track.presence.motion_intervals[0].to=ts(19);
  expect(roadPresence(trip,track).drive_complete).toBe(false);
  track.presence.motion_intervals.shift();
  expect(roadPresence(trip,track).drive_complete).toBe(false);
 });
 it('compares the remaining stop to the threshold when a route covers the exact gap',()=>{
  const track=route(45);
  track.segments.push({kind:'road',fromTs:ts(20),toTs:ts(45),km:15,driveSeconds:1200});
  expect(roadPresence(trip,track).drive_minutes).toBe(60);
  track.segments.at(-1).driveSeconds=900;
  expect(roadPresence(trip,track).drive_complete).toBe(false);
 });
 it.each(['Нет однозначного объекта и маршрута для восстановления','Расчётная дорога занимает весь промежуток'])('requires a matched leg for %s',reason=>{
  const track=route(29,reason);
  expect(roadPresence(trip,track).drive_complete).toBe(false);
  track.segments.push({kind:'road',fromTs:ts(20),toTs:ts(29),km:9,driveSeconds:557});
  expect(roadPresence(trip,track).drive_complete).toBe(true);
 });
 it('does not charge site time twice or guess the duration of an unsafe gap',()=>{
  const track=route();
  const stop={...visit,stay_from:ts(22),stay_to:ts(28),minutes_mgr:6};
  expect(roadPresence(trip,track,[visit,stop]).drive_complete).toBe(false);
  track.presence.skipped[0].reason='Недостаточно соседних GPS-точек для проверки опор';
  expect(roadPresence(trip,track).drive_complete).toBe(false);
  track.presence.motion_intervals.push({...span(14,20),source:'gps'});
  expect(roadPersonHours(statsInput(track))).toMatchObject({known:0,complete:false});
 });
 it('keeps measured travel for a long gap, while elapsed time stays complete even without GPS',()=>{
  const track=route(45),input=statsInput(track);
  expect(roadPersonHours(input)).toMatchObject({known:1,partial:1,complete:false,gapHours:0});
  expect(roadPersonHours(input).hours).toBeCloseTo(2*35/60);
  for(const tracks of [[],[track]])expect(dashboardMetrics({...input,tracks})).toMatchObject({durationKnown:1,tripDuration:2,roadDuration:null});
 });
 it('aligns statistics, chart, schedule and daily load with reviewed visits while retaining actual pending stops',()=>{
  const part={...span(60,120),key:'r',side:'before'};
  const reviewed={...visit,created_at:ts(122),recovery_key:'k',recovery_acceptance:{r:60},
   presence_evidence:{job_ids:['j'],gps_intervals:[],recovery_parts:[part]}};
  const fragment={...visit,id:'old',status:'detected',minutes_mgr:null,created_at:ts(121)};
  const data=normalizePlannerData({trips:[trip],stays:[reviewed,fragment],tracks:[route()],
   profiles:trip.engineer_ids.map(id=>({id,role:'engineer',full_name:id}))});
  expect(data.stays).toEqual([reviewed]);
  expect(plannerFacts(data).filter(f=>f.kind==='road').reduce((t,f)=>t+f.minutes,0)).toBe(60);
  const state={...period,warranty:'any'};
  const summary=plannerStatistics(data,state,trip.engineer_ids,[]);
  expect(summary.metrics).toMatchObject({durationKnown:1,hoursKnown:1,presenceFact:2,roadDuration:1});
  expect(summary.complete).toBe(true);
  expect(summary.fact).toBeCloseTo(4);
  expect(summary.daily[0].f).toBeCloseTo(summary.fact);
  const html=plannerStatisticsHTML(data,state,{role:'admin'},summary,trip.engineer_ids,[]);
  expect(html).toContain('короткие разрывы GPS в пути 0,3 чел.-ч');
  expect(html).not.toContain('без полного GPS');
  const pending=normalizePlannerData({...data,stays:[reviewed,{...fragment,manual_origin:true}]});
  expect(plannerStatistics(pending,state,trip.engineer_ids,[]).complete).toBe(false);
 });
});
