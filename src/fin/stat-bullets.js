// Блок 01 статистики: Stacked Bullet Bar (Вариант A — карточная сетка 1 + 5).
// Главная карточка «Загрузка» объединяет человекочасы, % рабочего фонда,
// сверхурочные, зону работы сверх фонда и хронологию по дням; под ней —
// 5 карточек показателей (нормочасы, присутствие, дорога, километраж, длительность выездов).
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

function patternDefs(uid){
 return `<defs>`+
  `<pattern id="${uid}-ot-paid" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">`+
   `<rect width="7" height="7" fill="var(--fact)"/><line x1="0" y1="0" x2="0" y2="7" stroke="var(--panel)" stroke-width="2.4" stroke-opacity=".86"/>`+
  `</pattern>`+
  `<pattern id="${uid}-ot-war" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">`+
   `<rect width="7" height="7" fill="var(--war)"/><line x1="0" y1="0" x2="0" y2="7" stroke="var(--panel)" stroke-width="2.4" stroke-opacity=".86"/>`+
  `</pattern>`+
  `<pattern id="${uid}-part-paid" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">`+
   `<rect width="6" height="6" fill="var(--panel)"/><line x1="0" y1="0" x2="0" y2="6" stroke="var(--fact)" stroke-width="2" stroke-opacity=".78"/>`+
  `</pattern>`+
  `<pattern id="${uid}-part-war" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">`+
   `<rect width="6" height="6" fill="var(--panel)"/><line x1="0" y1="0" x2="0" y2="6" stroke="var(--war)" stroke-width="2" stroke-opacity=".85"/>`+
  `</pattern>`+
  `<pattern id="${uid}-over-zone" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">`+
   `<line x1="0" y1="0" x2="0" y2="9" stroke="var(--war)" stroke-width="1.5" stroke-opacity=".3"/>`+
  `</pattern>`+
 `</defs>`;
}

function niceStep(maxVal){
 const raw=Math.max(0.5,maxVal/5);
 const mag=Math.pow(10,Math.floor(Math.log10(raw)));
 const mult=[1,2,2.5,5,10].find(k=>k*mag>=raw)||10;
 return Math.max(maxVal>=5?1:0.5,mult*mag);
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
 const uid='sb-load';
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

 // Чипы статуса
 const chips=[];
 if(complete&&planDelta!=null){
  if(planDelta>0.05)chips.push(`<span class="pg-b-chip bad">Перерасход ${signed(planDelta,1)} ч</span>`);
  else if(planDelta<-0.05)chips.push(`<span class="pg-b-chip good">Экономия ${signed(planDelta,1)} ч</span>`);
  else chips.push(`<span class="pg-b-chip good">В план</span>`);
 }else if(hasFact){
  chips.push(`<span class="pg-b-chip part">Частично</span>`);
 }else{
  chips.push(`<span class="pg-b-chip none">Нет факта</span>`);
 }
 if(fundDelta!=null&&fundDelta>0.05){
  chips.push(`<span class="pg-b-chip war">Сверх фонда +${fmt(fundDelta,1)} ч</span>`);
 }

 // Подзаголовок с точными числами
 const subParts=[
  hasCap?`фонд ${fmt(cap,1)} ч`:'',
  hasPlan?`план ${fmt(planVal,1)} ч${hasCap?` (${pct1(planVal,cap)})`:''}`:'',
  hasFact?`${complete?'факт':'измерено'} ${fmt(factVal,1)} ч${hasCap?` (${pct1(factVal,cap)})`:''}`:`факт —`,
  otTotal>0.05?`сверхурочные ${fmt(otTotal,1)} ч`:'',
  overPlan>0.05?`сверх номинала плана ${fmt(overPlan,1)} ч`:'',
  warLoading?'гарантия: загружаем…':'',
 ].filter(Boolean).join(' · ');

 // Правый KPI-блок (Загрузка % и ч + Эффективность План/Факт)
 const kpiLoadPct=hasCap?(hasFact?pct1(factVal,cap):pct1(planVal,cap)):'—';
 const kpiLoadH=hasFact?fmt(factVal,1)+' ч':(hasPlan?'план '+fmt(planVal,1)+' ч':'—');
 const kpiLoadLabel=hasFact?(complete?'Загрузка (факт)':'Загрузка (изм.)'):'Загрузка (план)';
 const kpiLoadTone=fundDelta!=null&&fundDelta>0.05?'war':'';

 // Геометрия SVG
 const W=860,padL=68,padR=118,chartW=W-padL-padR;
 const maxVal=Math.max(hasCap?cap:0,planVal,factVal,1)*1.14;
 const xOf=v=>padL+(v/maxVal)*chartW;
 const yTop=32,yPlan=54,hPlan=20,yFact=100,hFact=30,yDelta=142,yBot=176,H=202;

 let svg=`<svg class="pg-b-svg pg-b-load-svg" viewBox="0 0 ${W} ${H}" aria-hidden="true">${patternDefs(uid)}`;

 const xFund=hasCap?xOf(cap):padL;
 const xPlan=xOf(planVal);
 const xFact=xOf(factVal);
 const xRight=padL+chartW;

 // Подложка фонда и зона сверх фонда
 if(hasCap){
  svg+=`<rect x="${padL}" y="${yTop}" width="${Math.max(0,xFund-padL).toFixed(1)}" height="${yBot-yTop}" rx="5" fill="var(--cap)"/>`;
  svg+=`<rect x="${xFund.toFixed(1)}" y="${yTop}" width="${Math.max(0,xRight-xFund).toFixed(1)}" height="${yBot-yTop}" fill="url(#${uid}-over-zone)"/>`;
  if(fundDelta!=null&&fundDelta>0.05){
   svg+=`<rect x="${xFund.toFixed(1)}" y="${yTop}" width="${Math.max(0,xFact-xFund).toFixed(1)}" height="${yBot-yTop}" fill="var(--war)" fill-opacity=".12"/>`;
   const overX=Math.min(W-70,Math.max(xFund+68,(xFund+xFact)/2));
   svg+=`<text x="${overX.toFixed(1)}" y="${yTop+15}" text-anchor="middle" class="pg-b-lbl war">Сверх фонда +${fmt(fundDelta,1)} ч</text>`;
  }
  const fundLabelX=Math.min(W-80,Math.max(padL+64,xFund));
  svg+=`<line x1="${xFund.toFixed(1)}" y1="${yTop-6}" x2="${xFund.toFixed(1)}" y2="${yBot+3}" stroke="var(--ink-dim)" stroke-width="1.8" stroke-dasharray="5 4"/>`;
  svg+=`<text x="${fundLabelX.toFixed(1)}" y="${yTop-10}" text-anchor="middle" class="pg-b-lbl dim">Фонд ${fmt(cap,1)} ч (100%)</text>`;
 }else{
  svg+=`<rect x="${padL}" y="${yTop}" width="${chartW}" height="${yBot-yTop}" rx="5" fill="var(--cap)" fill-opacity=".6"/>`;
 }

 // Вертикальная сетка и подписи оси X
 const step=niceStep(maxVal);
 for(let v=0;v<=maxVal+0.001;v+=step){
  const x=xOf(v);
  if(x>xRight+2)break;
  svg+=`<line x1="${x.toFixed(1)}" y1="${yTop}" x2="${x.toFixed(1)}" y2="${yBot}" stroke="var(--rule)" stroke-width="1"/>`;
  svg+=`<text x="${x.toFixed(1)}" y="${yBot+18}" text-anchor="middle" class="pg-b-tick">${fmt(v,0)}</text>`;
 }

 // Полоса Плана
 svg+=`<text x="${padL-10}" y="${yPlan+14}" text-anchor="end" class="pg-b-rowlbl dim">План</text>`;
 let px=padL;
 const planSegs=[
  ...(withWar&&planWar>0?[{v:planWar,fill:'var(--war-plan)',label:`План: гарантия ${fmt(planWar,1)} ч (${pct0(planWar,planVal)} плана)`}]:[]),
  ...(planPaid>0?[{v:planPaid,fill:'var(--paid)',label:`План: ${withWar?'прочая загрузка':'загрузка'} ${fmt(planPaid,1)} ч${hasCap?` (${pct1(planPaid,cap)} фонда)`:''}`}]:[]),
 ];
 for(const s of planSegs){
  const w=(s.v/maxVal)*chartW;
  if(w<=0.3)continue;
  svg+=`<rect class="pg-b-seg" x="${px.toFixed(1)}" y="${yPlan}" width="${w.toFixed(1)}" height="${hPlan}" fill="${s.fill}" stroke="var(--panel)" stroke-width="1"><title>${esc(s.label)}</title></rect>`;
  px+=w;
 }
 svg+=`<text x="${(px+7).toFixed(1)}" y="${yPlan+14}" text-anchor="start" class="pg-b-val dim">${hasPlan?`${fmt(planVal,1)} ч${hasCap?` (${pct0(planVal,cap)})`:''}`:'—'}</text>`;

 // Полоса Факта / Измерено
 svg+=`<text x="${padL-10}" y="${yFact+20}" text-anchor="end" class="pg-b-rowlbl">${complete||!hasFact?'Факт':'Изм.'}</text>`;
 if(!hasFact){
  const emptyW=Math.max(120,Math.min(chartW,hasPlan?xPlan-padL:chartW*0.5));
  svg+=`<rect x="${padL}" y="${yFact}" width="${emptyW.toFixed(1)}" height="${hFact}" rx="4" fill="none" stroke="var(--line)" stroke-width="1.5" stroke-dasharray="5 4"/>`;
  svg+=`<text x="${padL+12}" y="${yFact+19}" text-anchor="start" class="pg-b-tick">факта ещё нет</text>`;
 }else{
  const fPaid=complete?'var(--fact)':`url(#${uid}-part-paid)`;
  const fWar=complete?'var(--war)':`url(#${uid}-part-war)`;
  const stroke=complete?'var(--panel)':'var(--fact)';
  const factSegs=[
   ...(withWar&&factWarReg>0?[{v:factWarReg,fill:fWar,stroke,label:`${complete?'Факт урочные':'Измерено'}: гарантия ${fmt(factWarReg,1)} ч`}]:[]),
   ...(factPaidReg>0?[{v:factPaidReg,fill:fPaid,stroke,label:`${complete?'Факт урочные':'Измерено'}: ${withWar?'прочая загрузка':'загрузка'} ${fmt(factPaidReg,1)} ч`}]:[]),
   ...(withWar&&otWar>0?[{v:otWar,fill:`url(#${uid}-ot-war)`,stroke:'var(--panel)',label:`Сверхурочные (гарантия): ${fmt(otWar,1)} ч`}]:[]),
   ...(otPaid>0?[{v:otPaid,fill:`url(#${uid}-ot-paid)`,stroke:'var(--panel)',label:`Сверхурочные${withWar?' (прочие)':''}: ${fmt(otPaid,1)} ч`}]:[]),
  ];
  let fx=padL;
  for(const s of factSegs){
   const w=(s.v/maxVal)*chartW;
   if(w<=0.3)continue;
   svg+=`<rect class="pg-b-seg" x="${fx.toFixed(1)}" y="${yFact}" width="${w.toFixed(1)}" height="${hFact}" fill="${s.fill}" stroke="${s.stroke}" stroke-width="1.1"><title>${esc(s.label)}</title></rect>`;
   fx+=w;
  }
  svg+=`<text x="${(fx+7).toFixed(1)}" y="${yFact+20}" text-anchor="start" class="pg-b-val">${fmt(factVal,1)} ч${hasCap?` (${pct0(factVal,cap)})`:''}</text>`;

  // Скобка сверхурочных над полосой Факта
  if(otTotal>0.05){
   const xOt0=xOf(factRegTotal);
   const midOt=Math.min(W-62,Math.max(padL+62,(xOt0+xFact)/2));
   svg+=`<path d="M${(xOt0+1).toFixed(1)},${yFact-2} V${yFact-7} H${(xFact-1).toFixed(1)} V${yFact-2}" fill="none" stroke="var(--ink-dim)" stroke-width="1.2"/>`;
   svg+=`<text x="${midOt.toFixed(1)}" y="${yFact-11}" text-anchor="middle" class="pg-b-lbl">Сверхурочные ${fmt(otTotal,1)} ч</text>`;
  }
 }

 // Вертикальная отметка Плана
 if(hasPlan&&planVal>0){
  svg+=`<line x1="${xPlan.toFixed(1)}" y1="${yPlan-5}" x2="${xPlan.toFixed(1)}" y2="${yFact+hFact+20}" stroke="var(--panel)" stroke-width="4.2"/>`;
  svg+=`<line x1="${xPlan.toFixed(1)}" y1="${yPlan-5}" x2="${xPlan.toFixed(1)}" y2="${yFact+hFact+20}" stroke="var(--ink)" stroke-width="2"/>`;
 }

 // Строка дельты к плану
 if(complete&&hasPlan&&hasFact){
  if(Math.abs(planDelta)>=0.05){
   const x1=Math.min(xPlan,xFact),x2=Math.max(xPlan,xFact);
   const cls=planDelta>0?'bad':'good';
   const lbl=`${planDelta>0?'Перерасход':'Экономия'} ${signed(planDelta,1)} ч${eff!=null?` · эфф. ${fmt(eff,1)}%`:''}`;
   svg+=`<rect x="${x1.toFixed(1)}" y="${yDelta}" width="${Math.max(3,x2-x1).toFixed(1)}" height="8" rx="3" class="pg-b-delta ${cls}"/>`;
   const cx=Math.max(padL+108,Math.min(xRight-80,(x1+x2)/2));
   svg+=`<text x="${cx.toFixed(1)}" y="${yDelta+24}" text-anchor="middle" class="pg-b-lbl ${cls}">${esc(lbl)}</text>`;
  }else{
   svg+=`<text x="${padL}" y="${yDelta+20}" text-anchor="start" class="pg-b-lbl good">Точно в план (эффективность 100%)</text>`;
  }
 }else if(hasFact&&hasPlan){
  svg+=`<text x="${padL}" y="${yDelta+20}" text-anchor="start" class="pg-b-lbl part">Измерено ${fmt(factVal,1)} из ${fmt(planVal,1)} ч плана (факт неполный — перерасход и экономия не фиксируются)</text>`;
 }

 svg+=`</svg>`;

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
  swatch('fact-solid','факт (урочные)')+
  swatch('hatch','измерено / сверхурочные')+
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
    `<div class="pg-b-kpi"><small>${esc(kpiLoadLabel)}</small><b class="${kpiLoadTone}">${esc(kpiLoadPct)} <span>(${esc(kpiLoadH)})</span></b></div>`+
    `<div class="pg-b-kpi"><small>Эффективность</small><b class="${effTone}">${eff!=null?esc(fmt(eff,1)+'%'):'—'}</b></div>`+
   `</div>`+
  `</div>`+
  `<div class="pg-b-plot" role="img" aria-label="${esc(ariaParts)}">${svg}</div>`+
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
 const uid='sb-'+key;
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

 // Сегменты по умолчанию (если вызывающий не передал разбиение)
 const pSegs=planSegs||(hasPlan&&planVal>0?[{v:planVal,fill:'var(--paid)',label:`План: ${fmt(planVal,dec)} ${unit}`}]:[]);
 const fFill=complete?'var(--fact)':`url(#${uid}-part-paid)`;
 const fSegs=factSegs||(hasFact&&factVal>0?[{v:factVal,fill:fFill,label:`${complete?'Факт':'Измерено'}: ${fmt(factVal,dec)} ${unit}`}]:[]);

 const W=wide?820:420,padL=46,padR=78,chartW=W-padL-padR;
 const maxVal=Math.max(planVal,factVal,1)*1.16;
 const xOf=v=>padL+(v/maxVal)*chartW;
 const yPlan=12,hPlan=15,yFact=34,hFact=22,H=88;

 let svg=`<svg class="pg-b-svg" viewBox="0 0 ${W} ${H}" aria-hidden="true">${patternDefs(uid)}`;
 svg+=`<rect x="${padL}" y="6" width="${chartW}" height="56" rx="4" fill="var(--cap)" fill-opacity=".55"/>`;

 // План
 svg+=`<text x="${padL-8}" y="${yPlan+12}" text-anchor="end" class="pg-b-rowlbl dim">План</text>`;
 if(!hasPlan){
  svg+=`<text x="${padL+8}" y="${yPlan+12}" text-anchor="start" class="pg-b-tick">не задан</text>`;
 }else{
  let px=padL;
  for(const s of pSegs){
   const w=(s.v/maxVal)*chartW;
   if(w<=0.3)continue;
   const fill=s.kind==='war'?'var(--war-plan)':(s.fill||'var(--paid)');
   svg+=`<rect class="pg-b-seg" x="${px.toFixed(1)}" y="${yPlan}" width="${w.toFixed(1)}" height="${hPlan}" fill="${fill}" stroke="var(--panel)" stroke-width="1"><title>${esc(s.label)}</title></rect>`;
   px+=w;
  }
  svg+=`<text x="${(px+6).toFixed(1)}" y="${yPlan+12}" text-anchor="start" class="pg-b-val dim">${fmt(planVal,dec)}${wide&&unit?' '+esc(unit):''}</text>`;
 }

 // Факт / Измерено
 svg+=`<text x="${padL-8}" y="${yFact+15}" text-anchor="end" class="pg-b-rowlbl">${complete||!hasFact?'Факт':'Изм.'}</text>`;
 if(!hasFact){
  const ew=Math.max(96,Math.min(chartW,hasPlan&&planVal>0?xOf(planVal)-padL:chartW*0.45));
  svg+=`<rect x="${padL}" y="${yFact}" width="${ew.toFixed(1)}" height="${hFact}" rx="3" fill="none" stroke="var(--line)" stroke-width="1.3" stroke-dasharray="5 4"/>`;
  svg+=`<text x="${padL+10}" y="${yFact+15}" text-anchor="start" class="pg-b-tick">факта ещё нет</text>`;
 }else{
  let fx=padL;
  const stroke=complete?'var(--panel)':'var(--fact)';
  for(const s of fSegs){
   const w=(s.v/maxVal)*chartW;
   if(w<=0.3)continue;
   const fill=s.kind==='war'?(complete?'var(--war)':`url(#${uid}-part-war)`)
    :s.kind==='paid'?(complete?'var(--fact)':`url(#${uid}-part-paid)`)
    :(s.fill||fFill);
   svg+=`<rect class="pg-b-seg" x="${fx.toFixed(1)}" y="${yFact}" width="${w.toFixed(1)}" height="${hFact}" fill="${fill}" stroke="${s.stroke||stroke}" stroke-width="1"><title>${esc(s.label)}</title></rect>`;
   fx+=w;
  }
  svg+=`<text x="${(fx+6).toFixed(1)}" y="${yFact+15}" text-anchor="start" class="pg-b-val">${fmt(factVal,dec)}${wide&&unit?' '+esc(unit):''}</text>`;
 }

 // Вертикаль Плана и полоска дельты
 if(hasPlan&&planVal>0){
  const xp=xOf(planVal);
  svg+=`<line x1="${xp.toFixed(1)}" y1="${yPlan-3}" x2="${xp.toFixed(1)}" y2="${yFact+hFact+9}" stroke="var(--panel)" stroke-width="3.5"/>`;
  svg+=`<line x1="${xp.toFixed(1)}" y1="${yPlan-3}" x2="${xp.toFixed(1)}" y2="${yFact+hFact+9}" stroke="var(--ink)" stroke-width="1.8"/>`;
  if(complete&&hasFact&&Math.abs(factVal-planVal)>=eps){
   const xf=xOf(factVal);
   svg+=`<rect x="${Math.min(xp,xf).toFixed(1)}" y="${yFact+hFact+4}" width="${Math.max(3,Math.abs(xf-xp)).toFixed(1)}" height="5" rx="2" class="pg-b-delta ${deltaTone}"/>`;
  }
 }

 if(note){
  const noteCls=complete?deltaTone:(hasFact?'part':'dim');
  svg+=`<text x="${padL}" y="${H-5}" text-anchor="start" class="pg-b-note ${noteCls}">${esc(note)}</text>`;
 }
 svg+=`</svg>`;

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
   `<span class="pg-b-chip ${chipCls}">${esc(chipText)}</span>`+
  `</div>`+
  `<div class="pg-b-plot" role="img" aria-label="${esc(aria)}">${svg}</div>`+
  legHtml+
 `</div>`;
}

// Сборка всего визуального блока 01 (Вариант A: главная карточка Загрузки + сетка 5 карточек).
export function statBulletsSection({load=null,metrics=[]}){
 const loadHtml=load?loadBulletCard(load):'';
 const gridHtml=metrics.length?`<div class="pg-b-grid">${metrics.map(metricBulletCard).join('')}</div>`:'';
 if(!loadHtml&&!gridHtml)return '';
 return `<div class="pg-rings pg-bullets" role="group" aria-label="Показатели выполнения работ">${loadHtml}${gridHtml}</div>`;
}
