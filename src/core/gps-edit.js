import {haversineKm} from './track.js';

const dateFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
export const kyivDate=value=>dateFormat.format(new Date(value)).replace(' ','T');
export const kyivClock=value=>kyivDate(value).slice(11).replace(/:00$/,'');
export const durationClock=seconds=>{
 const n=Math.round(seconds);
 return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(v=>String(v).padStart(2,'0')).join(':');
};
export function parseDuration(text){
 const m=/^(\d{1,3}):([0-5]\d)(?::([0-5]\d))?$/.exec(text);
 return m?Number(m[1])*3600+Number(m[2])*60+Number(m[3]||0):NaN;
}
// Browser timezone may be different from the dispatcher timezone. Fail closed
// in a skipped or ambiguous hour. Untouched timestamps keep their milliseconds.
export function fromKyiv(text){
 if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(text))return NaN;
 const value=text.length===16?text+':00':text;
 const wall=Date.parse(value+'Z');
 if(!Number.isFinite(wall))return NaN;
 const dates=[1,2,3,4].map(h=>wall-h*3600000).filter(t=>kyivDate(t)===value);
 return dates.length===1?dates[0]:NaN;
}

export const original=x=>x?.gps_original||x;
export function sameGap(part,leg){
 const s=original(leg);
 return !!s&&Date.parse(part.gap_from)===Date.parse(s.gapFromTs)&&Date.parse(part.gap_to)===Date.parse(s.gapToTs);
}
export function segmentKey(leg){
 const s=original(leg);
 return [s.gapFromTs||s.fromTs,s.gapToTs||s.toTs,s.fromTs,s.toTs,s.fromPt?.lat,s.fromPt?.lng,s.toPt?.lat,s.toPt?.lng].join('|');
}
export function editLegs(track,review){
 const keys=new Map((review?.editor?.legs||[]).map(l=>[l.index,l]));
 return (track?.data?.segments||track?.segments||[]).flatMap((s,index)=>{
  if(!['road','line'].includes(s.kind))return [];
  const entry=keys.get(index);
  const match=entry&&Date.parse(entry.from)===Date.parse(s.fromTs)&&Date.parse(entry.to)===Date.parse(s.toTs);
  return [{s,index,id:segmentKey(s),key:match?entry.key:null,risk:match&&entry.risk,pending:match&&entry.pending}];
 });
}
export function lineOf(s){
 if(!s||['manual','defer'].includes(s.gps_mode))return [];
 if(s.line?.length>1)return s.line;
 return s.fromPt&&s.toPt?[[s.fromPt.lng,s.fromPt.lat],[s.toPt.lng,s.toPt.lat]]:[];
}
export function reverseOption(segments,index){
 const s=segments[index];
 if(!s?.fromPt||!s.toPt)return null;
 let tail=Date.parse(s.gapFromTs||s.fromTs),km=0;
 const start=tail,line=[];
 for(let i=index-1;i>=Math.max(0,index-80);i--){
  const leg=segments[i];
  if(leg.kind!=='track'||!leg.fromPt||!leg.toPt||Date.parse(leg.toTs)!==tail||start-Date.parse(leg.fromTs)>3600000)break;
  if(haversineKm(leg.toPt,segments[i+1].fromPt)>.15)break;
  km+=Number(leg.km);
  line.push(...lineOf(leg).slice().reverse());
  tail=Date.parse(leg.fromTs);
  if(haversineKm(leg.fromPt,s.toPt)<=.15&&km>0)return {km,line};
 }
 return null;
}
export function retimedLeg(leg,parts){
 let from=Date.parse(leg.fromTs),to=Date.parse(leg.toTs);
 for(const p of parts){
  if(!sameGap(p,leg))continue;
  if(['before','island'].includes(p.side)&&to===Date.parse(p.from))to=p.start;
  if(['after','island'].includes(p.side)&&from===Date.parse(p.to))from=p.end;
 }
 return {from,to,seconds:(to-from)/1000};
}

export function legWarnings(leg,seconds){
 if(!leg?.fromPt||!leg.toPt)return {};
 const direct=haversineKm(leg.fromPt,leg.toPt);
 const miss=(p,c)=>c?haversineKm(p,{lng:c[0],lat:c[1]}):0;
 const offset=Math.max(miss(leg.fromPt,leg.line?.[0]),miss(leg.toPt,leg.line?.at(-1)));
 const speed=seconds>0?leg.km*3600/seconds:0;
 return {direct,offset,speed,risk:leg.km>direct*4&&leg.km-direct>20||leg.km>30&&offset>1||speed>110};
}

// Separate cache from automatic reconstruction. A failed or incomplete
// request is never cached, so a retry can actually ask the router again.
export function makeEditorRouter(fetchRoute){
 const cache=new Map();
 return async (s,via=[],radius=350)=>{
  const coordinates=[[s.fromPt.lng,s.fromPt.lat],...via,[s.toPt.lng,s.toPt.lat]];
  const body={coordinates,radiuses:coordinates.map(()=>radius)};
  const key=JSON.stringify(body);
  if(cache.has(key))return cache.get(key);
  const res=await fetchRoute(body);
  const feature=res?.features?.[0],summary=feature?.properties?.summary;
  const km=Number(summary?.distance)/1000,sec=Number(summary?.duration),line=feature?.geometry?.coordinates;
  if(!Number.isFinite(km)||km<=0||!Number.isFinite(sec)||sec<=0||!Array.isArray(line)||line.length<2)
    throw Error('Не удалось построить путь. Проверьте ориентиры.');
  const result={mode:'route',km,sec,line,via:via.map(p=>[...p])};
  if(cache.size>=32)cache.delete(cache.keys().next().value);
  cache.set(key,result);
  return result;
 };
}
