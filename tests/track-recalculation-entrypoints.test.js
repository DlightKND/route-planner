import {readFileSync} from 'node:fs';
import {it,expect,vi} from 'vitest';
import {trackLineStyle,SPEED_RAMP,speedColor} from '../src/core/track-style.js';
const app=readFileSync(new URL('../src/app.js',import.meta.url),'utf8');
const create=(source,ctx)=>new Function(...Object.keys(ctx),'return ('+source+');')(...Object.values(ctx));
import {trackReach} from '../src/core/track-snapshot.js';
import {readTripAcceptance} from '../src/fin/trip-accept.js';
const reachSetup=post=>trackReach({post});
const failure=(status,code)=>Object.assign(Error('ORS '+status),{status,raw:code?JSON.stringify({error:{code}}):''});
it.each([503,429,401,0])('does not turn routing failure %s into a successful GPS-only reconstruction',async status=>{
 const error=failure(status);const reach=reachSetup(async()=>{throw error;});await expect(reach({lat:1,lng:2},{lat:2,lng:3},3600000)).rejects.toBe(error);
});
it('keeps the no-route verdict but treats a point away from roads as unknown',async()=>{
 expect(await reachSetup(async()=>{throw failure(404,2009);})({lat:1,lng:2},{lat:2,lng:3},3600000)).toEqual({ok:false,km:0});
 expect(await reachSetup(async()=>{throw failure(404,2010);})({lat:5,lng:6},{lat:6,lng:7},3600000)).toBeNull();
});
it('asks ORS with a wide snapping radius and rejects malformed route responses',async()=>{
 expect(()=>reachSetup(null)).toThrow('не настроена');
 const post=vi.fn(async()=>({features:[]}));
 await expect(reachSetup(post)({lat:11,lng:12},{lat:12,lng:13},1000)).rejects.toThrow('неполный ответ');
 expect(post.mock.calls[0][0].radiuses).toEqual([1500,1500]);
});
const acceptanceSource=app.slice(app.indexOf('async function acceptTripFin('),app.indexOf('// Всё через RPC.',app.indexOf('async function acceptTripFin(')));
const acceptance=(data,error=null)=>{
 const sb={rpc:vi.fn(async()=>({data,error}))};
 const settleFactKm=vi.fn(async()=>true),openTripAcceptance=vi.fn(),notify=vi.fn();
 const accept=create(acceptanceSource,{trips:[{id:'trip',fact_km:null}],canWriteTrip:()=>true,appSettings:{},
  sb,busy:vi.fn(),busyDone:vi.fn(),notify,readTripAcceptance,openTripAcceptance,settleFactKm});
 return {accept,settleFactKm,openTripAcceptance,notify,sb};
};
const draft={trip_id:'trip',mileage_state:'missing',review_version:'review',status:'finished',can_manage:true,accepted:false,issues:[]};
it.each([
 {mileage_state:'ready',fact_km:0,fact_km_source:'track'},
 {mileage_state:'ready',fact_km:101,fact_km_source:'odometer'},
 {mileage_state:'building'}, {accepted:true}, {can_manage:false}, {status:'in_progress'},
 {issues:[{kind:'gps_change'}]}, {issues:[{kind:'gps_road'}]}
])('acceptance uses the server review and does not start another build for %j',async patch=>{
 const initialPreview={...draft,...patch};
 const {accept,settleFactKm,openTripAcceptance,sb}=acceptance(initialPreview);
 await accept('trip');
 expect(sb.rpc).toHaveBeenCalledWith('fin_trip_accept_preview',{p_trip_id:'trip',p_fact_nights:null});
 expect(settleFactKm).not.toHaveBeenCalled();
 expect(openTripAcceptance).toHaveBeenCalledWith(expect.objectContaining({initialPreview}));
});
it('does not turn a failed or stale preview into a write',async()=>{
 for(const [data,error] of [[null,{message:'Нет связи'}],[{...draft,trip_id:'other'}],[{...draft,review_version:null}]]){
  const {accept,notify,settleFactKm,openTripAcceptance}=acceptance(data,error);
  expect((await accept('trip')).ok).toBe(false);
  expect(notify).toHaveBeenCalled();
  expect(settleFactKm).not.toHaveBeenCalled();
  expect(openTripAcceptance).not.toHaveBeenCalled();
 }
});
it('discards the initial preview after filling in missing mileage',async()=>{
 const {accept,settleFactKm,openTripAcceptance}=acceptance(draft);
 await accept('trip');
 expect(settleFactKm).toHaveBeenCalledOnce();
 expect(openTripAcceptance).toHaveBeenCalledWith(expect.objectContaining({initialPreview:null}));
});
const recalcSource=app.slice(app.indexOf('async function recalculateFactTrack('),app.indexOf('async function measureTripKm('));
it('both entry points use the same validation, durable save and fact-hours reload',async()=>{
 const measured={ok:true,km:120,note:'Проверено',measure:{rebuildContext:{trip:{status:'done'}}}},measureTripKm=vi.fn(async()=>measured),writeFactTrack=vi.fn(),loadFactHours=vi.fn();
 const recalc=create(recalcSource,{measureTripKm,writeFactTrack,loadFactHours,busy:()=>{}});
 await recalc('trip');await recalc('trip',{replaceOdometer:true});expect(writeFactTrack.mock.calls).toEqual([['trip',measured.measure,null],['trip',measured.measure,{km:120,source:'track',note:'Проверено'}]]);expect(loadFactHours).toHaveBeenCalledWith('trip');expect(loadFactHours).toHaveBeenCalledTimes(2);
 expect(app).toContain('rebuild:async id=>{try{const measured=await recalculateFactTrack(id)');expect(app).toContain('m=await recalculateFactTrack(tid,{replaceOdometer:true})');
});
it('a rejected or failed calculation cannot replace a stored track',async()=>{
 const writeFactTrack=vi.fn();for(const failure of [false,true]){const recalc=create(recalcSource,{measureTripKm:async()=>{if(failure)throw Error('ORS 503');return {ok:false};},writeFactTrack});if(failure)await expect(recalc('trip')).rejects.toThrow('503');else expect(await recalc('trip')).toEqual({ok:false});}expect(writeFactTrack).not.toHaveBeenCalled();
});
it('shares the orange and gray dashed line styles while preserving the green speed ramp',()=>{
 expect(trackLineStyle('road')).toMatchObject({color:'#d87619',dashArray:'7 6',weight:4});expect(trackLineStyle('line')).toMatchObject({color:'#8b8e96',dashArray:'7 6'});
 expect(trackLineStyle('track',{speed:0}).color).toBe(SPEED_RAMP[0]);expect(trackLineStyle('track',{speed:110}).color).toBe(SPEED_RAMP.at(-1));expect(speedColor(20)).not.toBe(speedColor(90));expect(trackLineStyle('track').dashArray).toBeNull();
});

it('reloads completed-trip fact hours when unreliable GPS requires an explicit odometer reading',async()=>{
 const source=app.slice(app.indexOf('async function settleFactKm('),app.indexOf('async function tripAction('));
 const writeFactKm=vi.fn(),loadFactHours=vi.fn();
 const settle=create(source,{recalculateFactTrack:async()=>({ok:false,why:'Нет трека'}),busy:()=>{},busyDone:()=>{},confirmDialog:async()=>true,askOdometer:async()=>({km:50,a:100,b:150}),writeFactKm,writeFactTrack:vi.fn(),trips:[{id:'t',status:'done'}],tripCache:{},loadFactHours,notify:vi.fn(),showToast:vi.fn()});
 expect(await settle('t')).toBe(true);expect(writeFactKm).toHaveBeenCalledWith('t',50,'odometer',expect.any(String));expect(loadFactHours).toHaveBeenCalledWith('t');
});
