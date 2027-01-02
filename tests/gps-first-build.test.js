import {it,expect,vi} from 'vitest';
import {createWorker} from '../supabase/functions/gps-on-finish/worker.js';
import {buildSnapshot,slimMeasure,trackOpts} from '../src/core/track-snapshot.js';

const url='https://test-db',key='test-service',ors='test-ors';
const requestFor=(ticket=crypto.randomUUID())=>new Request('https://worker',{
 method:'POST',headers:{'x-gps-job':ticket},body:'{"p_trip":"untrusted","points":[]}'
});
const jobFor=count=>{
 const points=Array.from({length:count},(_,i)=>({lat:50,lng:30+i*.1,ts:new Date(Date.UTC(2026,0,1,7,i*4)).toISOString()}));
 const context={trip:{route_stops:[],started_at:points[0].ts,finished_at:points.at(-1).ts},
   stops:[],source_to:points.at(-1).ts,source_from:points[0].ts,source_digest:'fixture'};
 return {state:'running',points,context,settings:{track_slack:2},routes:[]};
};
const answer=body=>({features:[{properties:{summary:{duration:240,distance:8200}},geometry:{coordinates:body.coordinates}}]});

it('authenticates before routing and never accepts a caller-selected trip',async()=>{
 const request=vi.fn(async()=>Response.json(null));
 const run=createWorker({url,key,ors,request});
 expect((await run(requestFor(''))).status).toBe(401);
 expect((await run(new Request(url))).status).toBe(405);
 expect(request).not.toHaveBeenCalled();
 const ticket=crypto.randomUUID();
 expect((await run(requestFor(ticket))).status).toBe(403);
 expect(request).toHaveBeenCalledOnce();
 expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({p_ticket:ticket,p_action:'claim',p_payload:{}});
});

it('resumes long trips from a bounded route cache and saves the interactive result only once',async()=>{
 const job=jobFor(40),calls=[],actions=[];
 const run=createWorker({url,key,ors,request:async(endpoint,options)=>{
  const data=JSON.parse(options.body);
  if(endpoint.startsWith(url)){
   actions.push(data);
   if(data.p_action==='claim')return Response.json(job);
   if(data.p_action==='continue')job.routes=data.p_payload.routes;
   return Response.json({state:'ok'});
  }
  expect(options.headers.Authorization).toBe(ors);
  expect(options.headers.apikey).toBeUndefined();
  calls.push(data.coordinates);
  return Response.json(answer(data));
 }});
 expect((await run(requestFor())).status).toBe(202);
 expect(actions.map(a=>a.p_action)).toEqual(['claim','continue']);
 expect(calls).toHaveLength(35);expect(job.routes).toHaveLength(35);
 expect((await run(requestFor())).status).toBe(204);
 expect(actions.map(a=>a.p_action)).toEqual(['claim','continue','claim','save']);
 expect(calls).toHaveLength(39);
 expect(new Set(calls.map(pair=>JSON.stringify(pair))).size).toBe(39);
 const direct=await buildSnapshot(job.context,job.points,job.settings,{post:answer});
 const saved=actions.at(-1).p_payload;
 expect(saved.km).toBe(direct.km);
 expect({...saved.track,at:null}).toEqual({...JSON.parse(JSON.stringify(slimMeasure(direct.measure))),at:null});
});

it('uses the same Kyiv departure anchor in the browser and the UTC worker across DST',()=>{
 const departure=trackOpts({}).departureTime;
 expect(new Date(departure(Date.parse('2026-03-29T04:30:00Z'),6)).toISOString()).toBe('2026-03-29T03:00:00.000Z');
 expect(new Date(departure(Date.parse('2026-10-25T02:30:00Z'),6)).toISOString()).toBe('2026-10-24T21:00:00.000Z');
});
