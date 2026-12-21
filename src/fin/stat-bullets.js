// Блок 01 статистики: Stacked Bullet Bar в дизайн-системе DLIGHT 0.7 (сетка 1 + 5).
// Полосы, сетка, маркеры и подписи — чистый HTML/CSS (как в load-chart.js),
// без масштабируемого SVG-текста: чёткая типографика IBM Plex Sans / Mono на любой ширине.
import {esc} from './plan-fact-ui.js';

const fmt=(n,dec=1)=>{
 if(n==null||!Number.isFinite(Number(n)))return '—';
 const p=Math.pow(10,dec);
 return (Math.round(Number(n)*p)/p).toLocaleString('ru-RU',{maximumFractionDigits:dec});
};
const signed=(n,dec=1)=>{
 if(n==null||!Number.isFinite(Number(n)))return '—';
 const p=Math.pow(10,dec),r=Math.round(Number(n)*p)/p;
 if(r===0)return '0';
 return (r>0?'+':'−')+Math.abs(r).toLocaleString('ru-RU',{maximumFractionDigits:dec});
};
const pct0=(a,b)=>b>0&&a!=null&&Number.isFinite(a)?Math.round(a/b*100)+'%':'—';
const pct1=(a,b)=>b>0&&a!=null&&Number.isFinite(a)?fmt(a/b*100,1)+'%':'—';
const swatch=(cls,label)=>`<span><i class="${cls}"></i>${esc(label)}</span>`;

const TONE={good:'success',bad:'danger',part:'warning',war:'warning',none:'neutral',still:'neutral'};
const badge=(cls,text)=>`<span class="pg-b-chip ${cls}" data-ui="badge" data-ui-tone="${TONE[cls]||'neutral'}">${esc(text)}</span>`;

// Ровная шкала на 3–5 делений для HTML-сетки и подписей оси X.
function niceAxis(rawMax){
 const base=Math.max(0.5,rawMax);
 const raw=base/5;
 const mag=Math.pow(10,Math.floor(Math.log10(raw)));
 const mult=[1,2,5,10].find(k=>k*mag>=raw)||10;
 const step=mult*mag;
 const max=Math.max(step,Math.ceil(base/step)*step);
 const count=Math.round(max/step);
 const ticks=[];
 for(let i=0;i<=count;i++)ticks.push(Math.round(i*step*1000)/1000);
 return {max,step,ticks};
}

function renderBar(segs,totalPct,extraCls=''){
 const visible=segs.filter(s=>s.v>0);
 if(!visible.length||totalPct<=0){
  return `<div class="pg-b-zero" aria-hidden="true"></div>`;
 }
 const inner=visible.map(s=>
  `<i class="pg-b-seg ${s.cls||''}" style="flex:${s.v} 1 0${s.bg?`;background:${esc(s.bg)}`:''}" title="${esc(s.label||'')}"></i>`
 ).join('');
 return `<div class="pg-b-bar${extraCls?' '+extraCls:''}" style="width:${Math.min(100,Math.max(0.6,totalPct)).toFixed(2)}%">${inner}</div>`;
}

function renderAxis(ticks,maxVal,dec=0){
 const items=ticks.map((v,i)=>{
  const p=maxVal>0?(v/maxVal)*100:0;
  const edge=i===0?' edge-l':i===ticks.length-1?' edge-r':'';
  return `<span class="pg-b-tick${edge}" style="left:${p.toFixed(2)}%">${fmt(v,dec)}</span>`;
 }).join('');
 return `<div class="pg-b-axis" aria-hidden="true">${items}</div>`;
}

// Главная карточка «Загрузка» (чел·ч + % фонда + сверхурочные + сверх фонда + хронология).
export function loadBulletCard({
 title='Загрузка отдела (чел·ч и % фонда)',
 cap=0,
 plan=0,
 fact=null,
 complete=false,
 war=null,
 warLoading=false,
 overPlan=0,
 overFact=null,
 chart='',
 period='',
}){
 const hasCap=cap!=null&&cap>0;
 const hasPlan=plan!=null&&Number.isFinite(plan);
 const hasFact=fact!=null&&Number.isFinite(fact);
 const planVal=hasPlan?Math.max(0,plan):0;
 const factVal=hasFact?Math.max(0,fact):0;

 const withWar=!!war;
 const planWar=withWar?Math.min(planVal,Math.max(0,war.plan||0)):0;
 const planPaid=Math.max(0,planVal-planWar);

 const otTotal=hasFact&&overFact?Math.min(factVal,Math.max(0,overFact.total||0)):0;
 const factWarTotal=withWar&&hasFact?Math.min(factVal,Math.max(0,war.fact||0)):0;
 const otWar=withWar?Math.min(factWarTotal,otTotal,Math.max(0,overFact?.war||0)):0;
 const otPaid=Math.max(0,otTotal-otWar);
 const factRegTotal=Math.max(0,factVal-otTotal);
 const factWarReg=withWar?Math.min(factRegTotal,Math.max(0,factWarTotal-otWar)):0;
 const factPaidReg=Math.max(0,factRegTotal-factWarReg);

 const fundDelta=hasCap&&hasFact?factVal-cap:null;
 const planDelta=hasPlan&&hasFact?factVal-planVal:null;
 const eff=complete&&hasPlan&&hasFact?(factVal>0?planVal/factVal*100:(planVal===0?100:null)):null;
 const effTone=!complete||planDelta==null?'still':Math.abs(planDelta)<0.05?'good':planDelta>0?'bad':'good';

 // Статусные бейджи по контракту DLIGHT 0.7 (Badge)
 const chips=[];
 if(complete&&planDelta!=null){
  if(planDelta>0.05)chips.push(badge('bad',`Перерасход ${signed(planDelta,1)} ч`));
  else if(planDelta<-0.05)chips.push(badge('good',`Экономия ${signed(planDelta,1)} ч`));
  else chips.push(badge('good','В план'));
 }else if(hasFact){
  chips.push(badge('part','Частично'));
 }else{
  chips.push(badge('none','Нет факта'));
 }
 if(fundDelta!=null&&fundDelta>0.05){
  chips.push(badge('war',`Сверх фонда +${fmt(fundDelta,1)} ч`));
 }

 // Подзаголовок с точными числами
 const subParts=[
  hasCap?`фонд ${fmt(cap,1)} ч`:'',
  hasPlan?`план ${fmt(planVal,1)} ч${hasCap?` (${pct1(planVal,cap)})`:''}`:'',
  hasFact?`${complete?'факт':'измерено'} ${fmt(factVal,1)} ч${hasCap?` (${pct1(factVal,cap)})`:''}`:'факт —',
  otTotal>0.05?`сверхурочные ${fmt(otTotal,1)} ч`:'',
  overPlan>0.05?`сверх номинала плана ${fmt(overPlan,1)} ч`:'',
  warLoading?'гарантия: загружаем…':'',
 ].filter(Boolean).join(' · ');

 // Правый KPI-блок (Загрузка % и ч + Эффективность План/Факт)
 const kpiLoadPct=hasCap?(hasFact?pct1(factVal,cap):pct1(planVal,cap)):'—';
 const kpiLoadH=hasFact?fmt(factVal,1)+' ч':(hasPlan?'план '+fmt(planVal,1)+' ч':'—');
 const kpiLoadLabel=hasFact?(complete?'Загрузка (факт)':'Загрузка (изм.)'):'Загрузка (план)';
 const kpiLoadTone=fundDelta!=null&&fundDelta>0.05?'war':'';

 // Шкала и проценты для чистого HTML/CSS Bullet-графика
 const {max:maxVal,ticks}=niceAxis(Math.max(hasCap?cap:0,planVal,factVal,1));
 const pctOf=v=>Math.max(0,Math.min(100,(v/maxVal)*100));
 const xFund=hasCap?pctOf(cap):100;
 const xPlan=pctOf(planVal);
 const xFact=pctOf(factVal);
 const tickDec=ticks.some(t=>!Number.isInteger(t))?1:0;

 const gridLines=ticks.map(v=>`<i class="pg-b-gln" style="left:${pctOf(v).toFixed(2)}%"></i>`).join('');
 const fundBg=hasCap
  ?`<i class="pg-b-cap" style="width:${xFund.toFixed(2)}%"></i>`+
   (xFund<99.8?`<i class="pg-b-overzone" style="left:${xFund.toFixed(2)}%;width:${(100-xFund).toFixed(2)}%"></i>`:'')+
   (fundDelta!=null&&fundDelta>0.05?`<i class="pg-b-overfill" style="left:${xFund.toFixed(2)}%;width:${Math.max(0,xFact-xFund).toFixed(2)}%"></i>`:'')
  :`<i class="pg-b-cap" style="width:100%"></i>`;

 const planSegs=[
  ...(withWar&&planWar>0?[{v:planWar,cls:'war-plan',label:`План: гарантия ${fmt(planWar,1)} ч (${pct0(planWar,planVal)} плана)`}]:[]),
  ...(planPaid>0?[{v:planPaid,cls:'paid-plan',label:`План: ${withWar?'прочая загрузка':'загрузка'} ${fmt(planPaid,1)} ч${hasCap?` (${pct1(planPaid,cap)} фонда)`:''}`}]:[]),
 ];

 let factLaneHtml='';
 if(!hasFact){
  factLaneHtml=`<div class="pg-b-empty">факта ещё нет</div>`;
 }else{
  const fPaidCls=complete?'paid-fact':'paid-part';
  const fWarCls=complete?'war-fact':'war-part';
  const factSegs=[
   ...(withWar&&factWarReg>0?[{v:factWarReg,cls:fWarCls,label:`${complete?'Факт урочные':'Измерено'}: гарантия ${fmt(factWarReg,1)} ч`}]:[]),
   ...(factPaidReg>0?[{v:factPaidReg,cls:fPaidCls,label:`${complete?'Факт урочные':'Измерено'}: ${withWar?'прочая загрузка':'загрузка'} ${fmt(factPaidReg,1)} ч`}]:[]),
   ...(withWar&&otWar>0?[{v:otWar,cls:'war-ot',label:`Сверхурочные (гарантия): ${fmt(otWar,1)} ч`}]:[]),
   ...(otPaid>0?[{v:otPaid,cls:'paid-ot',label:`Сверхурочные${withWar?' (прочие)':''}: ${fmt(otPaid,1)} ч`}]:[]),
  ];
  factLaneHtml=renderBar(factSegs,xFact,complete?'':'is-part');
 }

 const hasDeltaBar=complete&&hasPlan&&hasFact&&Math.abs(planDelta)>=0.05;
 const deltaCls=planDelta>0?'bad':'good';
 const deltaRowHtml=hasDeltaBar
  ?`<div class="pg-b-delta-row" aria-hidden="true"><i class="pg-b-delta ${deltaCls}" style="left:${Math.min(xPlan,xFact).toFixed(2)}%;width:${Math.max(0.8,Math.abs(xFact-xPlan)).toFixed(2)}%"></i></div>`
  :'';

 const fundEdge=xFund<=18?' edge-l':xFund>=82?' edge-r':'';
 const fundHeadHtml=hasCap
  ?`<div class="pg-b-fundhead" aria-hidden="true"><span class="pg-b-fundlbl${fundEdge}" style="left:${xFund.toFixed(2)}%">Фонд ${fmt(cap,1)} ч (100%)</span></div>`
  :'';

 const planValTxt=hasPlan?`${fmt(planVal,1)} ч${hasCap?` <em>(${pct0(planVal,cap)})</em>`:''}`:'—';
 const factValTxt=hasFact?`${fmt(factVal,1)} ч${hasCap?` <em>(${pct0(factVal,cap)})</em>`:''}`:'—';

 // Пояснительная строка под графиком (чистый HTML, без наложений)
 const footNotes=[];
 if(complete&&hasPlan&&hasFact){
  if(Math.abs(planDelta)>=0.05){
   footNotes.push(`<span class="pg-b-note ${deltaCls}">${esc(`${planDelta>0?'Перерасход':'Экономия'} ${signed(planDelta,1)} ч${eff!=null?` · эффективность ${fmt(eff,1)}%`:''}`)}</span>`);
  }else{
   footNotes.push(`<span class="pg-b-note good">Точно в план · эффективность 100%</span>`);
  }
 }else if(hasFact&&hasPlan){
  footNotes.push(`<span class="pg-b-note part">${esc(`Измерено ${fmt(factVal,1)} из ${fmt(planVal,1)} ч плана — факт неполный`)}</span>`);
 }
 if(otTotal>0.05){
  const otSub=withWar&&otWar>0.05?` (гарантия ${fmt(otWar,1)} ч)`:'';
  footNotes.push(`<span class="pg-b-meta"><i class="ot" aria-hidden="true"></i>${esc(`Сверхурочные ${fmt(otTotal,1)} ч${otSub}`)}</span>`);
 }
 if(fundDelta!=null&&fundDelta>0.05){
  footNotes.push(`<span class="pg-b-meta war">${esc(`Сверх фонда +${fmt(fundDelta,1)} ч`)}</span>`);
 }

 const plot=`<div class="pg-b-matrix pg-b-matrix-hero${hasCap?' has-head':''}${hasDeltaBar?' has-delta':''}">`+
  fundHeadHtml+
  `<span class="pg-b-rl r-plan dim" aria-hidden="true">План</span>`+
  `<span class="pg-b-rl r-fact" aria-hidden="true">${complete||!hasFact?'Факт':'Изм.'}</span>`+
  `<div class="pg-b-stage">`+
   `<div class="pg-b-bg" aria-hidden="true">${fundBg}${gridLines}</div>`+
   `<div class="pg-b-lane plan">${renderBar(planSegs,xPlan)}</div>`+
   `<div class="pg-b-lane fact">${factLaneHtml}</div>`+
   deltaRowHtml+
   (hasCap?`<i class="pg-b-fundline" style="left:${xFund.toFixed(2)}%" aria-hidden="true"></i>`:'')+
   (hasPlan&&planVal>0?`<i class="pg-b-planline" style="left:${xPlan.toFixed(2)}%" aria-hidden="true"></i>`:'')+
  `</div>`+
  `<span class="pg-b-vl r-plan dim" aria-hidden="true">${planValTxt}</span>`+
  `<span class="pg-b-vl r-fact${hasFact?'':' dim'}" aria-hidden="true">${factValTxt}</span>`+
  renderAxis(ticks,maxVal,tickDec)+
 `</div>`;

 const ariaParts=[
  title,
  hasCap?`фонд ${fmt(cap,1)} ч`:'',
  hasPlan?`план ${fmt(planVal,1)} ч (${pct1(planVal,cap)})`:'',
  hasFact?`${complete?'факт':'измерено'} ${fmt(factVal,1)} ч (${pct1(factVal,cap)})`:'факта ещё нет',
  withWar&&planWar>0?`гарантия в плане ${fmt(planWar,1)} ч`:'',
  otTotal>0.05?`сверхурочные ${fmt(otTotal,1)} ч`:'',
  eff!=null?`эффективность ${fmt(eff,1)}%`:'',
 ].filter(Boolean).join(', ');

 const legend=`<div class="pg-chrono-leg">`+
  (withWar?swatch('war','гарантия'):'')+
  swatch('',withWar?'план (прочее)':'план')+
  swatch('fact-solid','факт')+
  swatch('ot','сверхурочные')+
  swatch('hatch','измерено')+
  swatch('free','фонд')+
  (chart?swatch('over','сверх номинала')+swatch('line nominal','номинал смены')+swatch('line','линия плана')+swatch('line fact','линия факта'):'')+
 `</div>`;

 const chrono=chart
  ?`<div class="pg-b-chrono"><div class="pg-load-ch"><span><b>Хронология загрузки</b> · ч в день</span><span>${esc(period)}</span></div>${chart}${legend}</div>`
  :`<div class="pg-b-chrono">${legend}</div>`;

 return `<div class="pg-ring-card pg-b-card pg-b-hero" data-stat-bullet="load">`+
  `<div class="pg-b-head">`+
   `<div class="pg-b-title">`+
    `<div class="pg-b-title-row"><b>${esc(title)}</b>${chips.join('')}</div>`+
    `<span class="pg-b-sub">${esc(subParts)}</span>`+
   `</div>`+
   `<div class="pg-b-kpis">`+
    `<div class="pg-b-kpi"><small>${esc(kpiLoadLabel)}</small><b class="${kpiLoadTone}">${esc(kpiLoadPct)}<span>${esc(kpiLoadH)}</span></b></div>`+
    `<div class="pg-b-kpi"><small>Эффективность</small><b class="${effTone}">${eff!=null?esc(fmt(eff,1)+'%'):'—'}</b></div>`+
   `</div>`+
  `</div>`+
  `<div class="pg-b-plot" role="img" aria-label="${esc(ariaParts)}">${plot}</div>`+
  (footNotes.length?`<div class="pg-b-foot">${footNotes.join('')}</div>`:'')+
  chrono+
 `</div>`;
}

// Компактная Bullet-карточка показателя (нормочасы, присутствие, дорога, километраж, длительность выездов).
export function metricBulletCard({
 key,
 title,
 unit='',
 dec=1,
 polarity='cost',
 plan=null,
 fact=null,
 complete=false,
 sub='',
 wide=false,
 planSegs=null,
 factSegs=null,
 bottomNote=null,
 legend=null,
}){
 const hasPlan=plan!=null&&Number.isFinite(plan);
 const hasFact=fact!=null&&Number.isFinite(fact);
 const planVal=hasPlan?Math.max(0,plan):0;
 const factVal=hasFact?Math.max(0,fact):0;
 const eps=dec===0?0.5:0.05;

 let chipText='Нет факта',chipCls='none',deltaTone='still',note=bottomNote;
 if(hasFact&&!complete){
  chipText='Частично';chipCls='part';
  if(note==null)note=hasPlan&&planVal>0?`по принятой части (${pct0(factVal,planVal)} от плана)`:'по принятой части';
 }else if(hasFact&&complete){
  if(hasPlan&&planVal>0){
   const diff=factVal-planVal;
   if(polarity==='volume'){
    chipCls=diff>=-eps?'good':'bad';
    deltaTone=chipCls;
    chipText=Math.abs(diff)<eps?'В план':`${signed(diff,dec)} ${unit}`.trim();
    if(note==null)note=`Оплаченный объём · ${pct0(factVal,planVal)} от плана`;
   }else{
    const eff=factVal>0?planVal/factVal*100:100;
    if(Math.abs(diff)<eps){
     chipText='В план';chipCls='good';deltaTone='good';
     if(note==null)note='Точно в план · эффективность 100%';
    }else if(diff>0){
     chipText=`Перерасход ${signed(diff,dec)} ${unit}`.trim();chipCls='bad';deltaTone='bad';
     if(note==null)note=`Эффективность ${fmt(eff,1)}% · перерасход ${signed(diff,dec)} ${unit}`.trim();
    }else{
     chipText=`Экономия ${signed(diff,dec)} ${unit}`.trim();chipCls='good';deltaTone='good';
     if(note==null)note=`Эффективность ${fmt(eff,1)}% · экономия ${signed(diff,dec)} ${unit}`.trim();
    }
   }
  }else{
   chipText=`${fmt(factVal,dec)} ${unit}`.trim();chipCls='still';
   if(note==null)note='Плановая оценка не задана';
  }
 }else if(!hasPlan){
  chipText='Нет данных';chipCls='none';
  if(note==null)note='Нет данных за период';
 }else if(note==null){
  note='Ожидает подтверждения факта';
 }

 const mapPlanSeg=s=>({
  v:s.v,
  cls:s.kind==='war'?'war-plan':(s.fill?'':'paid-plan'),
  bg:s.kind?'':s.fill,
  label:s.label,
 });
 const mapFactSeg=s=>({
  v:s.v,
  cls:s.kind==='war'?(complete?'war-fact':'war-part')
   :s.kind==='paid'?(complete?'paid-fact':'paid-part')
   :(s.fill?'':(complete?'paid-fact':'paid-part')),
  bg:s.kind?'':s.fill,
  label:s.label,
 });

 const pSegs=(planSegs||(hasPlan&&planVal>0?[{v:planVal,kind:'paid',label:`План: ${fmt(planVal,dec)} ${unit}`}]:[])).map(mapPlanSeg);
 const fSegs=(factSegs||(hasFact&&factVal>0?[{v:factVal,kind:'paid',label:`${complete?'Факт':'Измерено'}: ${fmt(factVal,dec)} ${unit}`}]:[])).map(mapFactSeg);

 const {max:maxVal,ticks}=niceAxis(Math.max(planVal,factVal,1));
 const pctOf=v=>Math.max(0,Math.min(100,(v/maxVal)*100));
 const xPlan=pctOf(planVal);
 const xFact=pctOf(factVal);
 const tickDec=ticks.some(t=>!Number.isInteger(t))?1:0;

 const gridLines=ticks.map(v=>`<i class="pg-b-gln" style="left:${pctOf(v).toFixed(2)}%"></i>`).join('');
 const hasDeltaBar=complete&&hasPlan&&planVal>0&&hasFact&&Math.abs(factVal-planVal)>=eps;
 const deltaRowHtml=hasDeltaBar
  ?`<div class="pg-b-delta-row" aria-hidden="true"><i class="pg-b-delta ${deltaTone}" style="left:${Math.min(xPlan,xFact).toFixed(2)}%;width:${Math.max(0.8,Math.abs(xFact-xPlan)).toFixed(2)}%"></i></div>`
  :'';

 const planLaneHtml=!hasPlan
  ?`<span class="pg-b-na">не задан</span>`
  :renderBar(pSegs,xPlan);
 const factLaneHtml=!hasFact
  ?`<div class="pg-b-empty">факта ещё нет</div>`
  :renderBar(fSegs,xFact,complete?'':'is-part');

 const unitSuffix=unit?` <em>${esc(unit)}</em>`:'';
 const planValTxt=hasPlan?`${fmt(planVal,dec)}${unitSuffix}`:'—';
 const factValTxt=hasFact?`${fmt(factVal,dec)}${unitSuffix}`:'—';

 const plot=`<div class="pg-b-matrix pg-b-matrix-compact${hasDeltaBar?' has-delta':''}${wide?' has-axis':''}">`+
  `<span class="pg-b-rl r-plan dim" aria-hidden="true">План</span>`+
  `<span class="pg-b-rl r-fact" aria-hidden="true">${complete||!hasFact?'Факт':'Изм.'}</span>`+
  `<div class="pg-b-stage">`+
   `<div class="pg-b-bg" aria-hidden="true"><i class="pg-b-cap" style="width:100%"></i>${gridLines}</div>`+
   `<div class="pg-b-lane plan">${planLaneHtml}</div>`+
   `<div class="pg-b-lane fact">${factLaneHtml}</div>`+
   deltaRowHtml+
   (hasPlan&&planVal>0?`<i class="pg-b-planline" style="left:${xPlan.toFixed(2)}%" aria-hidden="true"></i>`:'')+
  `</div>`+
  `<span class="pg-b-vl r-plan dim" aria-hidden="true">${planValTxt}</span>`+
  `<span class="pg-b-vl r-fact${hasFact?'':' dim'}" aria-hidden="true">${factValTxt}</span>`+
  (wide?renderAxis(ticks,maxVal,tickDec):'')+
 `</div>`;

 const noteCls=complete?deltaTone:(hasFact?'part':'dim');
 const aria=[
  title,
  hasPlan?`план ${fmt(planVal,dec)} ${unit}`.trim():'план не задан',
  hasFact?`${complete?'факт':'измерено'} ${fmt(factVal,dec)} ${unit}`.trim():'факта ещё нет',
  chipText,
 ].filter(Boolean).join(', ');

 const legHtml=legend?.length?`<div class="pg-chrono-leg pg-b-mleg">${legend.map(x=>swatch(x.cls,x.label)).join('')}</div>`:'';

 return `<div class="pg-ring-card pg-b-card${wide?' pg-b-wide':''}" data-stat-bullet="${esc(key)}">`+
  `<div class="pg-b-mhead">`+
   `<div class="pg-b-mtitle"><b>${esc(title)}</b>${sub?`<span class="pg-b-sub">${esc(sub)}</span>`:''}</div>`+
   badge(chipCls,chipText)+
  `</div>`+
  `<div class="pg-b-plot" role="img" aria-label="${esc(aria)}">${plot}</div>`+
  (note||legHtml?`<div class="pg-b-foot">${note?`<span class="pg-b-note ${noteCls}">${esc(note)}</span>`:''}${legHtml}</div>`:'')+
 `</div>`;
}

// Сборка всего визуального блока 01 (главная карточка Загрузки + сетка 5 карточек).
export function statBulletsSection({load=null,metrics=[]}){
 const loadHtml=load?loadBulletCard(load):'';
 const gridHtml=metrics.length?`<div class="pg-b-grid">${metrics.map(metricBulletCard).join('')}</div>`:'';
 if(!loadHtml&&!gridHtml)return '';
 return `<div class="pg-rings pg-bullets" role="group" aria-label="Показатели выполнения работ">${loadHtml}${gridHtml}</div>`;
}
