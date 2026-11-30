import {readFileSync} from 'node:fs';
import {it,expect,vi} from 'vitest';
import {trackLineStyle,SPEED_RAMP,speedColor} from '../src/core/track-style.js';
const app=readFileSync(new URL('../src/app.js',import.meta.url),'utf8');
const create=(source,ctx)=>new Function(...Object.keys(ctx),'return ('+source+');')(...Object.values(ctx));
import {createRouteReach} from '../src/core/route-reach.js';
const reachSource=app.slice(app.indexOf('const routeReachCache=new Map();'),app.indexOf('// Откуда выезд начался и где закончился.'));
const build=ctx=>new Function(...Object.keys(ctx),reachSource+'\nreturn makeReach;')(...Object.values(ctx));
function reachSetup(post){return build({orsKeyMissing:()=>false,appSettings:{},orsPost:post,ORS_DIR:'route',createRouteReach,SNAP_RADIUS_M:1500})();}
const failure=(status,code)=>Object.assign(Error('ORS '+status),{status,raw:code?JSON.stringify({error:{code}}):''});
it.each([503,429,401,0])('does not turn routing failure %s into a successful GPS-only reconstruction',async status=>{
 const error=failure(status);const reach=reachSetup(async()=>{throw error;});await expect(reach({lat:1,lng:2},{lat:2,lng:3},3600000)).rejects.toBe(error);
});
it('keeps the no-route verdict but treats a point away from roads as unknown',async()=>{
 expect(await reachSetup(async()=>{throw failure(404,2009);})({lat:1,lng:2},{lat:2,lng:3},3600000)).toEqual({ok:false,km:0});
 expect(await reachSetup(async()=>{throw failure(404,2010);})({lat:5,lng:6},{lat:6,lng:7},3600000)).toBeNull();
});
it('asks ORS with a wide snapping radius and rejects malformed route responses',async()=>{
 expect(()=>build({orsKeyMissing:()=>true,appSettings:{},createRouteReach,SNAP_RADIUS_M:1500})()).toThrow('не настроена');
 const post=vi.fn(async()=>({features:[]}));
 await expect(reachSetup(post)({lat:11,lng:12},{lat:12,lng:13},1000)).rejects.toThrow('неполный ответ');
 expect(post.mock.calls[0][1].radiuses).toEqual([1500,1500]);
});
const recalcSource=app.slice(app.indexOf('async function recalculateFactTrack('),app.indexOf('async function measureTripKm('));
it('both entry points use the same validation, durable save and economic refresh',async()=>{
 const measured={ok:true,km:120,note:'Проверено',measure:{rebuildContext:{trip:{status:'done'}}}},measureTripKm=vi.fn(async()=>measured),writeFactTrack=vi.fn(),loadFactHours=vi.fn(),refreshTripEcon=vi.fn(async()=>true);
 const recalc=create(recalcSource,{measureTripKm,writeFactTrack,loadFactHours,refreshTripEcon,busy:()=>{}});
 await recalc('trip');await recalc('trip',{replaceOdometer:true});expect(writeFactTrack.mock.calls).toEqual([['trip',measured.measure,null],['trip',measured.measure,{km:120,source:'track',note:'Проверено'}]]);expect(loadFactHours).toHaveBeenCalledWith('trip');expect(refreshTripEcon).toHaveBeenCalledTimes(2);
 expect(app).toContain('rebuild:async id=>{try{const measured=await recalculateFactTrack(id)');expect(app).toContain('m=await recalculateFactTrack(tid,{replaceOdometer:true})');
});
it('a rejected or failed calculation cannot replace a stored track',async()=>{
 const writeFactTrack=vi.fn();for(const failure of [false,true]){const recalc=create(recalcSource,{measureTripKm:async()=>{if(failure)throw Error('ORS 503');return {ok:false};},writeFactTrack});if(failure)await expect(recalc('trip')).rejects.toThrow('503');else expect(await recalc('trip')).toEqual({ok:false});}expect(writeFactTrack).not.toHaveBeenCalled();
});
it('shares the orange and gray dashed line styles while preserving the green speed ramp',()=>{
 expect(trackLineStyle('road')).toMatchObject({color:'#d87619',dashArray:'7 6',weight:4});expect(trackLineStyle('line')).toMatchObject({color:'#8b8e96',dashArray:'7 6'});
 expect(trackLineStyle('track',{speed:0}).color).toBe(SPEED_RAMP[0]);expect(trackLineStyle('track',{speed:110}).color).toBe(SPEED_RAMP.at(-1));expect(speedColor(20)).not.toBe(speedColor(90));expect(trackLineStyle('track').dashArray).toBeNull();
});

it('refreshes completed-trip economics when unreliable GPS requires an explicit odometer reading',async()=>{
 const source=app.slice(app.indexOf('async function settleFactKm('),app.indexOf('async function tripAction('));
 const writeFactKm=vi.fn(),loadFactHours=vi.fn(),refreshTripEcon=vi.fn(async()=>true);
 const settle=create(source,{recalculateFactTrack:async()=>({ok:false,why:'Нет трека'}),busy:()=>{},busyDone:()=>{},confirmDialog:async()=>true,askOdometer:async()=>({km:50,a:100,b:150}),writeFactKm,writeFactTrack:vi.fn(),trips:[{id:'t',status:'done'}],tripCache:{},loadFactHours,refreshTripEcon,notify:vi.fn(),showToast:vi.fn()});
 expect(await settle('t')).toBe(true);expect(writeFactKm).toHaveBeenCalledWith('t',50,'odometer',expect.any(String));expect(loadFactHours).toHaveBeenCalledWith('t');expect(refreshTripEcon).toHaveBeenCalledWith('t');
});
