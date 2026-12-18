// Хронология загрузки: столбики по дням (план с гарантийной частью, измеренная часть,
// подложка — фонд дня) и сглаженные линии плана и факта поверх них.
// Столбики и точки — HTML (чёткие при любой ширине), линии — SVG без искажения толщины.
import {esc} from './plan-fact-ui.js';

const hours=x=>String(Math.round(x*10)/10).replace('.',',');
const MONTHS=['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'];
// Вершины обеих линий — по центру дня; столбики плана и факта стоят по бокам от него.
const MID=.5,STEP=10;

// Монотонный кубический сплайн (Fritsch–Carlson): гладкая линия без выбросов
// выше и ниже соседних значений — ноль остаётся нулём.
export function smoothPath(points){
 const n=points.length;
 if(n<2)return '';
 const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
 const d=[];for(let i=0;i<n-1;i++)d.push((ys[i+1]-ys[i])/(xs[i+1]-xs[i]));
 const m=[d[0]];for(let i=1;i<n-1;i++)m.push(d[i-1]*d[i]<=0?0:(d[i-1]+d[i])/2);m.push(d[n-2]);
 for(let i=0;i<n-1;i++){
  if(d[i]===0){m[i]=0;m[i+1]=0;continue;}
  const a=m[i]/d[i],b=m[i+1]/d[i],h=a*a+b*b;
  if(h>9){const t=3/Math.sqrt(h);m[i]=t*a*d[i];m[i+1]=t*b*d[i];}
 }
 const f=v=>Math.round(v*100)/100;
 let out=`M${f(xs[0])},${f(ys[0])}`;
 for(let i=0;i<n-1;i++){
  const h=(xs[i+1]-xs[i])/3;
  out+=` C${f(xs[i]+h)},${f(ys[i]+m[i]*h)} ${f(xs[i+1]-h)},${f(ys[i+1]-m[i+1]*h)} ${f(xs[i+1])},${f(ys[i+1])}`;
 }
 return out;
}

// Часы сверх номинала смены по дням (план выше фонда дня; в выходные номинала нет).
export const overNominal=days=>days.reduce((n,d)=>n+Math.max(0,(d.plan||0)-(d.cap||0)),0);

// Ступенчатая черта номинала смены: по уровню фонда каждого дня, разрыв в дни без смены.
function nominalPath(days,y){
 let out='',prev=false;
 days.forEach((d,i)=>{
  if(!(d.cap>0)){prev=false;return;}
  out+=prev?` V${y(d.cap)} H${(i+1)*STEP}`:` M${i*STEP},${y(d.cap)} H${(i+1)*STEP}`;prev=true;
 });
 return out.trim();
}

// Шкала: верх кратен 3, чтобы три деления были целыми часами.
const niceMax=v=>Math.max(3,Math.ceil(v/3)*3);

// days: [{date, plan, war, fact, known, cap}] — часы за день; war — гарантийная часть плана
// (null, если гарантия не показывается). complete — факт полный, иначе «измеренная часть».
export function loadChronology(days,{complete=false,warranty=false}={}){
 if(!days.length)return '';
 const top=niceMax(Math.max(...days.flatMap(d=>[d.plan,d.cap,d.known?d.fact:0])));
 const h=v=>Math.max(0,Math.min(100,v/top*100));
 const y=v=>100-h(v);
 const planPts=[],factSegs=[];let seg=[];
 days.forEach((d,i)=>{
  planPts.push([(i+MID)*STEP,y(d.plan)]);
  if(d.known){seg.push([(i+MID)*STEP,y(d.fact)]);}
  else if(seg.length){factSegs.push(seg);seg=[];}
 });
 if(seg.length)factSegs.push(seg);
 const lines=`<svg class="pg-chrono-lines" viewBox="0 0 ${days.length*STEP} 100" preserveAspectRatio="none" aria-hidden="true">`+
  `<path class="nominal" d="${nominalPath(days,y)}"/><path class="plan" d="${smoothPath(planPts)}"/>`+
  factSegs.filter(s=>s.length>1).map(s=>`<path class="fact" d="${smoothPath(s)}"/>`).join('')+'</svg>';
 const cols=days.map((d,i)=>{
  const [,mm,dd]=d.date.split('-'),first=i===0||dd==='01';
  const war=warranty&&d.war>0?`<i class="war" style="height:${h(d.war)}%"></i>`:'';
  const over=Math.max(0,d.plan-d.cap);
  const label=`${dd}.${mm}: план ${hours(d.plan)} ч${warranty&&d.war>0?', из них гарантия '+hours(d.war)+' ч':''}, ${d.known?'измерено '+hours(d.fact)+' ч':'факт неизвестен'}, номинал смены ${hours(d.cap)} ч${over>0?', сверх номинала '+hours(over)+' ч':''}`;
  return `<button type="button" class="pg-chrono-day${d.cap>0?'':' off'}" data-pw="stats-day" data-date="${esc(d.date)}" aria-label="${esc(label)}">`+
   `<span class="pg-chrono-bars">${d.cap>0?`<i class="cap" style="height:${h(d.cap)}%"></i>`:''}`+
   `<i class="plan" style="height:${h(d.plan)}%">${war}</i>`+
   (over>0?`<i class="over" style="bottom:${h(d.cap)}%;height:${h(d.plan)-h(d.cap)}%"></i>`:'')+
   (d.known?`<i class="fact${complete?'':' part'}" style="height:${h(d.fact)}%"></i>`:'')+
   (d.plan>0?`<i class="dot plan" style="bottom:${h(d.plan)}%"></i>`:'')+
   (d.known?`<i class="dot fact" style="bottom:${h(d.fact)}%"></i>`:'')+
   `</span><span class="pg-chrono-x">${Number(dd)}${first?`<small>${MONTHS[Number(mm)-1]}</small>`:''}</span></button>`;
 }).join('');
 const ticks=[top,top*2/3,top/3,0].map((v,i)=>`<span style="top:${Math.round(i/3*1000)/10}%">${hours(v)}</span>`).join('');
 return `<div class="pg-chrono" style="--days:${days.length}"><div class="pg-chrono-y" aria-hidden="true">${ticks}</div>`+
  `<div class="pg-chrono-scroll"><div class="pg-chrono-plot" role="group" aria-label="Загрузка по дням">`+
  `<div class="pg-chrono-grid" aria-hidden="true"><i></i><i></i><i></i><i></i></div>${lines}<div class="pg-chrono-days">${cols}</div></div></div></div>`;
}
