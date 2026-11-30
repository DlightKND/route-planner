import {describe,it,expect,vi} from 'vitest';
import {createRouteReach,classifyRouteError,routePairKey,estimateRouteChecks,routeBudget} from '../src/core/route-reach.js';

const route=(sec=600,km=10)=>({km,sec,line:[[0,0],[1,1]]});
const err=(status,code)=>Object.assign(Error('ORS'),{status,raw:code?JSON.stringify({error:{code}}):''});
const a={lat:50.0001,lng:30.0001},b={lat:50.1,lng:30.1};

describe('route reach',()=>{
 it('answers repeated questions about the same places from memory, whatever the time',async()=>{
  const fetchRoute=vi.fn(async()=>route(600));const reach=createRouteReach({fetchRoute});
  expect((await reach({...a,ts:'1'},b,3600000)).ok).toBe(true);
  // the parked car moved by a few metres and the gap grew: still one request
  expect((await reach({lat:50.0002,lng:30.0002,ts:'2'},b,300000)).ok).toBe(false);
  expect(fetchRoute).toHaveBeenCalledTimes(1);expect(reach.stats()).toMatchObject({requests:1,hits:1});
 });
 it('only a missing route between roads speaks against a point',async()=>{
  expect(classifyRouteError(err(404,2009))).toBe('no-route');expect(classifyRouteError(err(404,2010))).toBe('off-road');
  expect(classifyRouteError(err(429))).toBe('error');expect(classifyRouteError(err(404,2099))).toBe('error');
  const offRoad=createRouteReach({fetchRoute:async()=>{throw err(404,2010);}});expect(await offRoad(a,b,1000)).toBeNull();
  const fetchRoute=vi.fn(async()=>{throw err(404,2009);});const noRoute=createRouteReach({fetchRoute});
  expect(await noRoute(a,b,1000)).toEqual({ok:false,km:0});expect(await noRoute(a,b,1000)).toEqual({ok:false,km:0});expect(fetchRoute).toHaveBeenCalledTimes(1);
 });
 it('does not remember service failures and rethrows them',async()=>{
  const fetchRoute=vi.fn(async()=>{throw err(503);});const reach=createRouteReach({fetchRoute});
  await expect(reach(a,b,1000)).rejects.toThrow();await expect(reach(a,b,1000)).rejects.toThrow();expect(fetchRoute).toHaveBeenCalledTimes(2);
 });
 it('counts only real requests against the budget and reports what was refused',async()=>{
  const onRequest=vi.fn(),reach=createRouteReach({fetchRoute:async()=>route(),budget:1,onRequest});
  expect(await reach(a,b,3600000)).not.toBeNull();expect(await reach(a,b,3600000)).not.toBeNull();
  expect(await reach(b,a,3600000)).toBeNull();
  expect(reach.stats()).toMatchObject({requests:1,hits:1,refused:1,budget:1});expect(onRequest).toHaveBeenCalledTimes(1);
 });
 it('rounds coordinates to a ~50 m grid',()=>{
  expect(routePairKey({lat:50.00001,lng:30.00001},b)).toBe(routePairKey({lat:50.0002,lng:30.0002},b));
  expect(routePairKey(a,b)).not.toBe(routePairKey({lat:50.002,lng:30.002},b));
 });
 it('sizes the request budget by the track',()=>{
  const t=m=>new Date(Date.UTC(2026,10,24,8,m)).toISOString();
  const pts=[{lat:50,lng:30,ts:t(0)},{lat:50.001,lng:30,ts:t(1)},{lat:50.01,lng:30,ts:t(30)},{lat:50.2,lng:30,ts:t(31)}];
  expect(estimateRouteChecks(pts)).toBe(3);expect(estimateRouteChecks(pts,{sites:3})).toBe(9);
  expect(routeBudget(3)).toBe(40);expect(routeBudget(150)).toBe(190);expect(routeBudget(1000)).toBe(250);
 });
});
