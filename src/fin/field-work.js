// «Выездная работа» выезда — те же три показателя, что в результатах отдела:
// км на нормочас, пробег выезда и средняя скорость по GPS.
import {esc} from './plan-fact-ui.js';

const one=x=>x==null||!Number.isFinite(x)?'—':String(Math.round(x*10)/10).replace('.',',');
const n=x=>x==null||x===''?null:Number.isFinite(Number(x))?Number(x):null;

// Нормочасы выезда — чел·ч работ, выбранных в круги (отменённые не считаем).
export function tripNormHours(links=[]){
 let sum=0,any=false;
 for(const l of links)for(const w of l.circle?.works||[]){
  if(!w.selected||w.status==='cancelled')continue;
  const h=n(w.labor_hours)??(n(w.norm_hours)==null?null:n(w.norm_hours)*(n(w.crew_size)||1));
  if(h==null)continue;sum+=h;any=true;
 }
 return any?sum:null;
}

// track — {km,hours} из GPS-трека, {none:true} без трека, {error:true}, undefined — ещё грузится.
export function tripFieldWork(u,track){
 if(u?.level!=='trip')return '';
 const accepted=!!u.accepted,row=u.rows?.[0]||{};
 const km=n(accepted?row.fact:row.plan),hours=tripNormHours(u.links);
 const perNorm=km!=null&&hours>0?km/hours:null;
 const speed=track&&!track.error&&!track.none&&track.hours>0?track.km/track.hours:null;
 const kpi=(label,value,unit)=>`<div><dt>${esc(label)}</dt><dd>${one(value)}<small>${esc(unit)}</small></dd></div>`;
 const notes=[accepted?'По принятому выезду: пробег по GPS, нормочасы — по работам кругов.':'Выезд ещё не принят — пробег по плану маршрута, нормочасы — по работам кругов.',
  track===undefined?'Скорость: загружаем трек…':speed==null?'Скорость появится после GPS-трека.':''].filter(Boolean);
 return `<section class="pg-field pf-grid" aria-label="Выездная работа"><div class="pg-field-head"><b>Выездная работа</b></div>`+
  `<dl class="pg-kpis">${kpi('Км на нормочас',perNorm,'км/нормо-ч')}${kpi('Пробег выезда',km,'км')}${kpi('Средняя скорость GPS',speed,'км/ч')}</dl>`+
  `<p class="pg-field-note">${notes.map(esc).join(' ')}</p></section>`;
}
