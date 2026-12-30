import {describe,it,expect,vi} from 'vitest';
import {kyivClock,kyivDate,parseDuration,durationClock,fromKyiv,editLegs,legWarnings,segmentKey,retimedLeg,
 reverseOption,lineOf,makeEditorRouter} from '../src/core/gps-edit.js';
import {acceptedPresenceIntervals} from '../src/core/trip-presence-recovery.js';
import {buildReviewFeed,acceptedMinutes,choiceError,initialChoice} from '../src/fin/gps-review.js';

const at=time=>'2026-12-03T'+time+':00.000Z';
const part=(key,side,from,to,minutes)=>({key,side,from:at(from),to:at(to),gap_from:at('09:00'),gap_to:at('11:00'),minutes});
const a={lat:48,lng:33},b={lat:48.02,lng:33};
const leg={kind:'road',km:219,fromPt:a,toPt:b,gapFromTs:at('09:00'),gapToTs:at('11:00'),fromTs:at('10:00'),toTs:at('11:00')};
const gps={kind:'track',fromPt:b,toPt:a,fromTs:at('08:50'),toTs:at('09:00'),km:3.87};
const trip={started_at:gps.fromTs,finished_at:leg.toTs};
describe('GPS editor',()=>{
 it('works across midnight in Kyiv and rejects a missing or repeated wall time',()=>{
  expect(kyivDate('2026-12-03T22:00Z')).toBe('2026-12-04T00:00:00');
  expect(fromKyiv('2026-12-04T00:01')).toBe(Date.parse('2026-12-03T22:01Z'));
  expect(kyivClock(fromKyiv('2026-07-10T16:05:10'))).toBe('16:05:10');
  for(const text of ['','2024-03-31T03:30','2024-10-27T03:30','2026-06-31T12:00'])expect(fromKyiv(text)).toBeNaN();
  expect(durationClock(parseDuration('25:59:21'))).toBe('25:59:21');
  expect(parseDuration('01:60')).toBeNaN();
 });
 it('counts 40+5+10 once, keeping unaccepted minutes out of driving time',()=>{
  const parts=[{...part('A','before','09:45','10:00',15),accepted:5},{...part('B','after','10:40','11:00',20),accepted:10}];
  const row={gps_minutes:40,recovery_parts:parts,split:{rows:[{task_id:'a',hours:1},{task_id:'b',hours:.25}]}};
  const stay={presence_evidence:{gps_intervals:[{from:at('10:00'),to:at('10:40')}],recovery_parts:parts}};
  const choice=initialChoice(row);
  expect(acceptedMinutes(row,choice)).toBe(55);
  expect(choiceError(row,choice,[{task_id:'a'},{task_id:'b'}])).toContain('20');
  expect(acceptedPresenceIntervals(stay,{A:5,B:10})).toEqual([{from:at('09:55'),to:at('10:50')}]);
 });
 it('does not lose milliseconds when accepting the rounded full amount',()=>{
  const p={key:'x',gps_original:{},from:at('09:00'),to:'2026-12-03T09:01:00.010Z'};
  expect(acceptedPresenceIntervals({presence_evidence:{recovery_parts:[p]}},{x:1})).toEqual([{from:p.from,to:p.to}]);
 });
 it('updates only the adjacent endpoints for an island and preserves its duration',()=>{
  const p={...part('i','island','09:30','10:00',30),start:Date.parse(at('09:35')),end:Date.parse(at('10:05'))};
  const left={...leg,fromTs:at('09:00'),toTs:p.from};
  expect(retimedLeg(left,[p]).seconds).toBe(35*60);
  expect(retimedLeg(leg,[p]).seconds).toBe(55*60);
  expect(retimedLeg({...leg,gapToTs:at('11:01')},[p]).seconds).toBe(3600);
 });
 it('separates line estimates from known km without any stops and keeps the key after an edit',()=>{
  const more={...leg,kind:'line',fromTs:at('09:00'),toTs:at('10:00'),km:2};
  const track={segments:[gps,more,leg]};
  const rows=buildReviewFeed({trip,track});
  expect(rows).toMatchObject([{legs:[],km:3.87},{legs:[1],lineKm:2,gap:true},{legs:[2],km:219}]);
  const edited={...leg,gps_original:leg,fromTs:at('10:10'),gps_mode:'manual',km:19};
  expect(segmentKey(edited)).toBe(segmentKey(leg));
  expect(lineOf(edited)).toEqual([]);
  expect(lineOf({...leg,gps_mode:'defer'})).toEqual([]);
  const review={editor:{legs:[{index:2,from:leg.fromTs,to:leg.toTs,key:'leg'}]}};
  expect(editLegs(track,review).map(l=>l.key)).toEqual([null,'leg']);
  expect(editLegs({segments:[gps,leg,more]},review).every(l=>!l.key)).toBe(true);
 });
 it('keeps crossing segments in a single row, including a midpoint inside a stay',()=>{
  const stays=[{id:'stop',stay_from:at('10:10'),stay_to:at('10:45')}];
  const rows=buildReviewFeed({trip,stays,track:{segments:[leg]}});
  expect(rows.flatMap(row=>row.legs||[])).toEqual([0]);
  expect(rows.find(r=>r.legs?.includes(0))).toMatchObject({conflict:true,km:219,from:leg.fromTs,to:leg.toTs});
 });
 it('keeps an uncovered interval separate from two editable roads and measured movement',()=>{
  const ts=s=>'2026-11-19T'+s+'Z';
  const sample={started_at:ts('08:00:07.700'),finished_at:ts('14:56:11.000')};
  const segments=[
   {...leg,fromTs:sample.started_at,toTs:ts('08:05:39.000'),km:1.7054,gps_mode:'route'},
   {...gps,fromTs:ts('08:05:39.000'),toTs:ts('08:07:52.000'),km:.403916},
   {...leg,fromTs:ts('14:50:36.000'),toTs:sample.finished_at,km:.0674}
  ];
  const rows=buildReviewFeed({trip:sample,track:{segments}});
  expect(rows).toMatchObject([{legs:[0],km:1.71},{legs:[],km:.4},
   {legs:[],source:'unknown',from:segments[1].toTs,to:segments[2].fromTs,gap:true,measured:false},
   {legs:[2],km:.07}]);
  const stays=[{id:'parked',stay_from:segments[1].toTs,stay_to:segments[2].fromTs}];
  const rebuilt=buildReviewFeed({trip:sample,track:{segments},stays});
  expect(rebuilt.map(r=>r.source||r.kind)).toEqual(['road','track','stay','road']);
  expect(rebuilt.filter(r=>r.legs?.length).map(r=>[r.from,r.to])).toEqual(
   [segments[0],segments[2]].map(s=>[s.fromTs,s.toTs]));
 });
 it('only offers a contiguous return path and flags the detour',()=>{
  expect(legWarnings(leg,3600).risk).toBe(true);
  expect(reverseOption([gps,leg],1)).toEqual({km:3.87,line:[[33,48],[33,48.02]]});
  expect(reverseOption([{...gps,toTs:at('08:57')},leg],1)).toBeNull();
  expect(reverseOption([{...gps,kind:'road'},leg],1)).toBeNull();
 });
 it('keys the router by ordered vias and radius, leaving failed requests retryable',async()=>{
  const fetch=vi.fn(async body=>({features:[{geometry:{coordinates:body.coordinates},properties:{summary:{distance:19000,duration:1100}}}]}));
  const build=makeEditorRouter(fetch),via=[[33.1,48],[33.2,48]];
  fetch.mockResolvedValueOnce({features:[]});
  await expect(build(leg,via)).rejects.toThrow();
  expect((await build(leg,via)).km).toBe(19);
  await build(leg,via);await build(leg,via.slice().reverse());await build(leg,via,180);
  expect(fetch).toHaveBeenCalledTimes(4);
 });
});
