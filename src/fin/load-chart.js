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

// Плановые сверхурочные за день. Если передано d.over — это сумма личных переработок
// (каждый сверх своей смены); иначе — план выше фонда дня (один человек — то же самое).
export const aboveFund=(value,cap)=>Number.isFinite(value)&&Number.isFinite(cap)&&cap>=0?Math.max(0,value-cap):null;
const dayOver=d=>d.over??aboveFund(d.plan,d.cap)??0;
export const plannedOvertime=days=>days.reduce((n,d)=>n+dayOver(d),0);

// Фонд каждого дня. В дни без смены оставляем разрыв.
function fundPath(days,y){
 let out='',prev=false;
 days.forEach((d,i)=>{
  if(!(d.cap>0)){prev=false;return;}
  out+=prev?` V${y(d.cap)} H${(i+1)*STEP}`:` M${i*STEP},${y(d.cap)} H${(i+1)*STEP}`;prev=true;
 });
 return out.trim();
}

// Шкала: верх кратен 3, чтобы три деления были целыми часами.
const niceMax=v=>Math.max(3,Math.ceil(v/3)*3);

// Одна раскладка для полосы периода и вертикальных столбиков по дням.
// Если гарантийная разбивка недоступна, остаётся общий объём без неё.
export function planSplit(plan,war,pending){
 const total=Math.max(0,plan||0),w=Math.min(total,Math.max(0,war||0));
 const open=Math.min(total,Math.max(0,pending?.total||0));
 const openWar=Math.min(w,open,Math.max(0,pending?.war||0,open-(total-w)));
 return {open,openWar,acceptedWar:w-openWar,acceptedPaid:total-open-(w-openWar)};
}

// Недели для длинного периода: понедельник — воскресенье в пределах периода, суммы дней.
// Неделя измерена, если измерен хотя бы один её день; to — последний день недели в периоде.
export function weeklyDays(days){
 const weeks=[];
 for(const d of days){
  const monday=(new Date(d.date+'T00:00:00Z').getUTCDay()+6)%7===0;
  let w=weeks.at(-1);
  if(!w||monday){w={date:d.date,to:d.date,plan:0,fact:0,known:false,cap:0,war:0,office:0,officeFact:0,over:0,actualOver:0,pending:null,who:new Map()};weeks.push(w);}
  w.to=d.date;w.plan+=d.plan||0;w.cap+=d.cap||0;w.war+=d.war||0;w.office+=d.office||0;w.over+=dayOver(d);
  if(d.known){w.known=true;w.fact+=d.fact||0;w.officeFact+=d.officeFact||0;w.actualOver+=Math.min(d.fact||0,d.actualOver??aboveFund(d.fact,d.cap)??0);}
  if(d.pending?.total>0){w.pending??={total:0,war:0,office:0};w.pending.total+=d.pending.total;w.pending.war+=d.pending.war||0;w.pending.office+=d.pending.office||0;}
  for(const [name,h] of d.overWho||[])w.who.set(name,(w.who.get(name)||0)+h);
 }
 return weeks.map(({who,...w})=>({...w,overWho:[...who]}));
}

// days: [{date, plan, war, office, fact, officeFact, known, cap}] — часы за день; war — гарантийная часть плана
// (null, если гарантия не показывается), office — офис и совещания: прошедшая часть — под непринятой,
// ещё не прошедшая — на самом верху столбика. complete — факт полный, иначе «измеренная часть».
// today — последний день, у которого может быть факт; линия факта идёт сплошной до него.
// skipOff — кривая плана идёт только по рабочим дням: выходной без плана пропускается,
// и кривая не ныряет в ноль между рабочими днями. weeks — элементы weeklyDays: подписи и
// пояснения говорят о неделе, у кнопки есть data-to.
export function loadChronology(days,{complete=false,warranty=false,today=null,breakUnknown=false,skipOff=false,weeks=false}={}){
 if(!days.length)return '';
 const top=niceMax(Math.max(...days.flatMap(d=>[d.plan,d.cap,d.known?d.fact:0])));
 const h=v=>Math.max(0,Math.min(100,v/top*100));
 const y=v=>100-h(v);
 const planPts=[],factSegs=[];let seg=[];
 days.forEach((d,i)=>{
  if(!skipOff||d.cap>0||d.plan>0)planPts.push([(i+MID)*STEP,y(d.plan)]);
  // Линия факта — сплошная через весь прошедший период: измеренный день — его значение,
  // день без работ по плану — ноль, день с планом, но ещё без измерений — без точки
  // (линия плавно проходит между соседями).
  if(today&&d.date>today)return;
  // В статистике соединяем только измеренные дни. Дни без данных остаются разрывами.
  if(breakUnknown&&!d.known){if(seg.length>1)factSegs.push(seg);seg=[];return;}
  if(d.known)seg.push([(i+MID)*STEP,y(d.fact)]);
  else if(!(d.plan>0))seg.push([(i+MID)*STEP,y(0)]);
 });
 if(seg.length>1&&days.some(d=>d.known))factSegs.push(seg);
 const line=smoothPath;
 const lines=`<svg class="pg-chrono-lines" viewBox="0 0 ${days.length*STEP} 100" preserveAspectRatio="none" aria-hidden="true">`+
  `<path class="fund" d="${fundPath(days,y)}"/><path class="plan" d="${line(planPts)}"/>`+
  factSegs.filter(s=>s.length>1).map(s=>`<path class="fact" d="${line(s)}"/>`).join('')+'</svg>';
 const cols=days.map((d,i)=>{
  const [,mm,dd]=d.date.split('-'),[,mm2,dd2]=(d.to||d.date).split('-');
  const first=i===0||(weeks?mm!==days[i-1].date.slice(5,7):dd==='01');
  const {open,openWar,acceptedWar}=planSplit(d.plan,warranty?d.war:0,d.pending);
  const office=Math.min(d.plan||0,Math.max(0,d.office||0)),openOffice=Math.min(office,open-openWar,Math.max(0,d.pending?.office||0)),doneOffice=office-openOffice;
  const war=(acceptedWar>0?`<i class="war" style="height:${100*acceptedWar/d.plan}%"></i>`:'')+
   (openWar>0?`<i class="war" style="bottom:${100*(d.plan-open)/d.plan}%;height:${100*openWar/d.plan}%"></i>`:'')+
   (doneOffice>0?`<i class="office" style="bottom:${100*(d.plan-open-doneOffice)/d.plan}%;height:${100*doneOffice/d.plan}%"></i>`:'')+
   (openOffice>0?`<i class="office" style="bottom:${100*(d.plan-openOffice)/d.plan}%;height:${100*openOffice/d.plan}%"></i>`:'');
  const over=Math.min(dayOver(d),d.plan),who=(d.overWho||[]).map(([name,h])=>name+' '+hours(h)+' ч').join(', ');
  const actualOver=d.known?Math.min(d.fact,d.actualOver??aboveFund(d.fact,d.cap)??0):0;
  const waiting=open>0?', не принято '+hours(open)+' ч'+(openWar>0?' (гарантия '+hours(openWar)+' ч)':''):'';
  const planExcess=aboveFund(d.plan,d.cap),factExcess=d.known?aboveFund(d.fact,d.cap):null;
  const excessText=n=>n>=.05?', сверх фонда +'+hours(n)+' ч':'';
  const overtimeText=n=>n>=.05?', сверхурочные '+hours(n)+' ч':'';
  const detail=[
   (weeks?'Фонд недели ':'Фонд дня ')+hours(d.cap)+' ч',
   'План '+hours(d.plan)+' ч'+overtimeText(over)+(who?' ('+who+')':'')+excessText(planExcess)+
     (warranty&&d.war>0?', гарантия '+hours(d.war)+' ч':'')+(office>=.05?', офис и совещания '+hours(office)+' ч':'')+waiting,
   d.known?(complete?'Факт ':'Измерено ')+hours(d.fact)+' ч'+(d.officeFact>=.05?', из них офис '+hours(d.officeFact)+' ч по графику':'')+overtimeText(actualOver)+excessText(factExcess):'Факт неизвестен'
  ].join('\n');
  const label=(weeks?'Неделя '+dd+'.'+mm+'–'+dd2+'.'+mm2:dd+'.'+mm)+' · '+detail;
  const mark=(side,n)=>n>=.05?`<i class="pg-above ${side}" style="bottom:${h(d.cap)}%;height:${h(n)}%"></i>`:'';
  const month=!weeks&&i>0&&dd==='01'?' month':'';
  const x=weeks?(dd===dd2&&mm===mm2?Number(dd):Number(dd)+'–'+Number(dd2)):Number(dd);
  return `<button type="button" class="pg-chrono-day${d.cap>0?'':' off'}${month}" data-pw="stats-day" data-date="${esc(d.date)}"${weeks?` data-to="${esc(d.to||d.date)}"`:''} data-detail="${esc(detail)}" title="${esc(label)}" aria-label="${esc(label)}">`+
   `<span class="pg-chrono-bars">${d.cap>0?`<i class="cap" style="height:${h(d.cap)}%"></i>`:''}`+
   `<i class="plan" style="height:${h(d.plan)}%">${war}</i>`+
   // Переработка — верхняя часть столбика плана: у группы она может быть и ниже черты,
   // когда один переработал, а у другого есть свободное время.
   (over>0?`<i class="over" style="bottom:${h(d.plan-over)}%;height:${h(d.plan)-h(d.plan-over)}%"></i>`:'')+
   (open>0?`<i class="pg-plan-pending" style="bottom:${h(d.plan-open)}%;height:${h(open)}%"></i>`:'')+
   (d.known?`<i class="fact${complete?'':' part'}" style="height:${h(d.fact)}%"></i>`:'')+
   (actualOver>0?`<i class="actual-over" style="bottom:${h(d.fact-actualOver)}%;height:${h(actualOver)}%"></i>`:'')+
   mark('above-plan',planExcess)+mark('above-fact',factExcess)+
   (d.plan>0?`<i class="dot plan" style="bottom:${h(d.plan)}%"></i>`:'')+
   (d.known?`<i class="dot fact" style="bottom:${h(d.fact)}%"></i>`:'')+
   `</span><span class="pg-chrono-x">${x}${first?`<small>${MONTHS[Number(mm)-1]}</small>`:''}</span></button>`;
 }).join('');
 const ticks=[top,top*2/3,top/3,0].map((v,i)=>`<span style="top:${Math.round(i/3*1000)/10}%">${hours(v)}</span>`).join('');
 return `<div class="pg-chrono${weeks?' weeks':''}" style="--days:${days.length}"><div class="pg-chrono-y" aria-hidden="true">${ticks}</div>`+
  `<div class="pg-chrono-scroll"><div class="pg-chrono-plot" role="group" aria-label="Загрузка по дням">`+
  `<div class="pg-chrono-grid" aria-hidden="true"><i></i><i></i><i></i><i></i></div>${lines}<div class="pg-chrono-days">${cols}</div></div></div></div>`;
}
