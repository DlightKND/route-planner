import {it,expect} from 'vitest';
import {compactTrackSegments,compactIntervals} from '../src/core/track-compact.js';

const t0=Date.UTC(2026,10,24,8);const iso=s=>new Date(t0+s*1000).toISOString();
const seg=(i,extra={})=>({kind:'track',km:0.05,ms:3000,minutes:0,fromTs:iso(i*3),toTs:iso(i*3+3),fromPt:{lat:50+i*1e-4,lng:30},toPt:{lat:50+(i+1)*1e-4,lng:30},...extra});

it('merges contiguous GPS segments up to five minutes and keeps distance, time and shape',()=>{
 const segments=Array.from({length:300},(_,i)=>seg(i,{km:0.01}));
 const out=compactTrackSegments(segments);
 expect(out.length).toBe(3);
 expect(out.reduce((n,s)=>n+s.km,0)).toBeCloseTo(3,9);expect(out.reduce((n,s)=>n+s.ms,0)).toBe(900000);
 expect(out[0]).toMatchObject({kind:'track',fromTs:iso(0),toTs:iso(300),ms:300000,minutes:5});
 expect(out[0].line).toHaveLength(101);expect(out[0].line[0]).toEqual([30,50]);expect(out[1].fromTs).toBe(out[0].toTs);
});
it('never merges across gaps, road or straight-line segments',()=>{
 const road={kind:'road',km:12,ms:600000,fromTs:iso(9),toTs:iso(609),why:'достроено'};
 const out=compactTrackSegments([seg(0),seg(1),seg(2),road,seg(203),seg(205)]);
 expect(out.map(s=>s.kind)).toEqual(['track','road','track','track']);expect(out[1]).toBe(road);
 expect(out[0]).toMatchObject({fromTs:iso(0),toTs:iso(9),km:0.15000000000000002});
});
it('stops a merged segment at three kilometres',()=>{
 const out=compactTrackSegments(Array.from({length:10},(_,i)=>seg(i,{km:1})));
 expect(out.map(s=>s.km)).toEqual([3,3,3,1]);
});
it('joins contiguous motion intervals of the same source only',()=>{
 const m=(a,b,source='gps')=>({from:iso(a),to:iso(b),minutes:(b-a)/60,source});
 expect(compactIntervals([m(0,60),m(60,120),m(120,180,'ors'),m(240,300)])).toEqual([
  {from:iso(0),to:iso(120),minutes:2,source:'gps'},{from:iso(120),to:iso(180),minutes:1,source:'ors'},{from:iso(240),to:iso(300),minutes:1,source:'gps'}]);
});
it('shrinks a multi-day 3-second track by several times',()=>{
 const segments=Array.from({length:15000},(_,i)=>seg(i,{km:0.04}));
 const before=JSON.stringify(segments).length,after=JSON.stringify(compactTrackSegments(segments)).length;
 expect(after).toBeLessThan(before/5);expect(compactTrackSegments(segments).length).toBeLessThan(250);
});
