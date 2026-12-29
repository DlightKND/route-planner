import {haversineKm} from './track.js';

// The stop radius measures movement of the car, independent of the radius
// used to look up a customer's address (which may cover an entire town).
const localKm = 0.15;
const moving = p => p.moving === true || p.status === 'moving' || p.speed > 5;
const idle = p => !moving(p) && (p.status === 'idle' || p.moving === false || (p.speed != null && p.speed <= 5));
const distance = (a,b) => haversineKm(a,b);
export const nearby = (a,b) => distance(a,b) <= localKm;

export function siteAt(p, sites, radius) {
  const within = sites.filter(s => distance(s,p)*1000 <= radius);
  const local = within.filter(s => nearby(s,p));
  if (local.length === 1) return local[0];
  return within.length === 1 ? within[0] : null;
}

// Keep the first fix as the centre. Comparing successive fixes alone turns
// a slow drive through a large geofence into one continuous stop.
export function observe(points, dropped, gap) {
  const stationary = new Set(), uncertain = new Set(), stopped = new Set();
  let anchor, observedMs = 0, j = 0, gaps = 0;
  for (let i=1; i<points.length; i++) {
    const a=points[i-1], b=points[i], dt=b.t-a.t;
    while (j<dropped.length && dropped[j].t<b.t) {
      const bad=dropped[j++];
      // A routing opinion alone cannot disprove a recorded visit. The
      // server independently checks hard outliers against the same anchor.
      if (bad.t>a.t && bad.code!=='speed' && !(bad.code==='bounce' && dt<=gap)) uncertain.add(i);
    }
    if (dt>gap || uncertain.has(i)) { gaps++; anchor=null; continue; }
    observedMs+=dt;
    anchor ||= a;
    if (moving(a) || moving(b) || !nearby(anchor,b) || !nearby(a,b)) { anchor=null; continue; }
    stationary.add(i);
    stopped.add(i-1); stopped.add(i);
  }
  return {stationary, uncertain, gaps, observedMs,
    stopped: i => stopped.has(i) || idle(points[i]), moving: i => moving(points[i])};
}

// Compare the approach/departure headings without requiring a compass.
function towards(a, b, site) {
  const d=distance(a,b), r=distance(b,site);
  if (d<0.03 || r<0.03) return false;
  return distance(a,site)**2 >= d*d + r*r + d*r; // within 60 degrees
}

export function plausibleVisit(points, i, site, plan, matches) {
  const a=points[i-1], b=points[i];
  if (!towards(points[i-2],a,site) || !towards(points[i+1],b,site)) return false;
  // A return to the same location needs opposite directions on either
  // side. An ordinary through journey must pass near the planned object.
  const direct=distance(a,b);
  if (direct>localKm && distance(a,site)+distance(site,b)>direct*1.25+1) return false;
  const order=(plan || []).filter(p=>p?.job_id || p?.jobId ||
    (['client','job','equip'].includes(p?.type) && p.lat!=null && p.lng!=null));
  if (!order.length) return true;
  const index=s=>s ? order.findIndex(p=>(p.job_id||p.jobId)
    ? s.job_ids.includes(p.job_id||p.jobId) : nearby(p,s)) : -1;
  const k=index(site);
  if (k<0) return false;
  const previous=matches.slice(0,i).reverse().find(s=>index(s)>=0);
  const next=matches.slice(i).find(s=>index(s)>=0);
  return (!previous || index(previous)<k) && (!next || index(next)>k);
}
