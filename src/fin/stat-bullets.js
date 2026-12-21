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
const chartTitle=title=>{
 const short=title.split(' (')[0];
 return short===title?esc(title):`<span class="pg-b-long">${esc(title)}</span><span class="pg-b-short">${esc(short)}</span>`;
};
const swatch=(cls,label)=>`<span><i class="${cls}"></i>${esc(label)}</span>`;

const TONE={good:'success',bad:'danger',part:'warning',war:'warning',none:'neutral',still:'neutral'};
const badge=(cls,text)=>`<span class="pg-b-chip ${cls}" data-ui="badge" data-ui-tone="${TONE[cls]||'neutral'}">${esc(text)}</span>`;

// У всех шести пар полос один ноль и одна шкала внутри карточки.
// Значения ставим в конце полос, оставляя справа место для самого длинного числа.
function plot({title,plan,fact,complete,planSegs,factSegs,unit,dec=1,tone,hero=false,cap=null,ot=0,deltaText=''}){
 const hasCap=cap>0,hasPlan=Number.isFinite(plan),hasFact=Number.isFinite(fact);
 const max=Math.max(hasCap?cap:0,plan||0,fact||0,1)*(hero?1.12:1.15);
 const x=v=>Math.min(100,Math.max(0,100*v/max)).toFixed(3)+'%';
 const value=v=>Number.isFinite(v)?`${fmt(v,dec)} ${unit}`:'—';
 const percent=v=>hasCap&&Number.isFinite(v)?' ('+pct0(v,cap)+')':'';
 const reserve=Math.max(value(plan).length,value(fact).length)+1;
 const fund=hasCap?`<div class="pg-b-fundhead"><span style="--at:${x(cap)}">Фонд ${fmt(cap)} ч <em>(100%)</em></span></div>`:'';
 const zone=hasCap?`<i class="pg-b-overzone" style="left:${x(cap)}"></i>`+
  (fact>cap?`<i class="pg-b-overfill" style="left:${x(cap)};width:${x(fact-cap)}"></i>`:''):'';
 const delta=complete&&hasPlan&&hasFact&&plan>0&&Math.abs(fact-plan)>=0.5*10**(-dec);
 const deltaMid=x((plan+fact)/2);
 const diff=delta?`<div class="pg-b-delta-row"><i class="pg-b-delta ${tone}" style="left:${x(Math.min(plan,fact))};width:${x(Math.abs(fact-plan))}"></i></div>`:'';
 const bracket=ot>0?`<div class="pg-b-bracket"><i style="left:${x(fact-ot)};width:${x(ot)}"></i><b style="--at:${x(fact-ot/2)}">Сверхурочные ${fmt(ot)} ч · ${pct1(ot,fact)}</b></div>`:'';
 const lane=(side,label,v,segs)=>{
  const present=Number.isFinite(v);
  let bar;
  if(!present)bar=`<span class="pg-b-empty">${side==='plan'?'не задан':'факта ещё нет'}</span>`;
  else if(!v)bar='<span class="pg-b-zero"></span>';
  else{
   const parts=segs.filter(s=>s.v>0).map(s=>{
    const help=[s.label||label,hasCap?pct1(s.v,cap)+' фонда':'',pct1(s.v,v)+(side==='plan'?' плана':' факта')].filter(Boolean).join(' · ');
    return `<span class="pg-b-seg ${s.cls}" style="flex:${s.v} 1 0" tabindex="0" role="img" aria-label="${esc(help)}"><span class="pg-b-tip" aria-hidden="true">${esc(help)}</span></span>`;
   }).join('');
   bar=`<div class="pg-b-bar" style="width:${x(v)}">${parts}</div>`;
  }
  return `<div class="pg-b-lane ${side}"><span class="pg-b-rl">${label}</span>${bar}`+
   `<span class="pg-b-vl${present?'':' absent'}" style="left:${present?x(v):'100%'}">${esc(value(v))}<em>${percent(v)}</em></span></div>`;
 };
 // Шаг масштабируется с данными, а длины полос не зависят от округления делений.
 let axis='';
 if(hero){
  const scale=10**Math.floor(Math.log10(max/5));
  const step=[1,2,2.5,5,10].find(n=>n*scale>=max/6)*scale;
  const ticks=Array.from({length:Math.floor(max/step)+1},(_,i)=>`<span class="pg-b-tick" style="left:${x(i*step)}">${fmt(i*step,2)}</span>`);
  axis=`<div class="pg-b-axis" aria-hidden="true">${ticks.join('')}</div>`;
 }
 const measured=hasFact&&!complete,aria=[title,hasCap?'фонд '+fmt(cap)+' ч':'','план '+value(plan),(measured?'измерено ':'факт ')+value(fact),ot?'Сверхурочные '+fmt(ot)+' ч':''].filter(Boolean).join(', ');
 return `<div class="pg-b-plot" role="group" aria-label="${esc(aria)}"><div class="pg-b-matrix${hero?' pg-b-matrix-hero':''}" style="--space:${reserve}ch">${fund}`+
  `<div class="pg-b-stage"><div class="pg-b-bg" aria-hidden="true">${zone}</div>`+
  lane('plan','План',plan,planSegs)+bracket+lane('fact',measured?'Изм.':'Факт',fact,factSegs)+diff+
  (hasCap?`<i class="pg-b-fundline" style="left:${x(cap)}" aria-hidden="true"></i>`:'')+
  (plan>0?`<i class="pg-b-planline" style="left:${x(plan)}" aria-hidden="true"></i>`:'')+
  `</div>`+(delta&&deltaText?`<div class="pg-b-readout ${tone}"><b style="--at:${deltaMid}">${esc(deltaText)}</b></div>`:'')+
  axis+'</div></div>';
}

export function loadBulletCard({
 title='Загрузка отдела (чел·ч и % фонда)',cap=0,plan=0,fact=null,complete=false,
 war=null,warLoading=false,overPlan=0,overFact=null,chart='',period=''
}){
 const hasCap=cap>0,hasFact=Number.isFinite(fact),hasPlan=Number.isFinite(plan);
 const planWar=Math.min(plan||0,Math.max(0,war?.plan||0)),factWar=Math.min(fact||0,Math.max(0,war?.fact||0));
 const ot=Math.min(fact||0,Math.max(0,overFact?.total||0));
 const otWar=war?Math.min(factWar,ot,Math.max(0,overFact?.war||0,ot-(fact-factWar))):0;
 const planSegs=[
  {v:planWar,cls:'war-plan',label:'План, гарантия '+fmt(planWar)+' ч'},
  {v:plan-planWar,cls:'paid-plan',label:'План, основные '+fmt(plan-planWar)+' ч'}
 ];
 const reg=complete?'fact':'part',side=complete?'Факт':'Измерено';
 const factSegs=[
  {v:factWar-otWar,cls:'war-'+reg,label:side+', гарантия '+fmt(factWar-otWar)+' ч'},
  {v:fact-factWar-ot+otWar,cls:'paid-'+reg,label:side+', основные '+fmt(fact-factWar-ot+otWar)+' ч'},
  {v:otWar,cls:'war-ot',label:'Сверхурочные по гарантии '+fmt(otWar)+' ч'},
  {v:ot-otWar,cls:'paid-ot',label:'Сверхурочные, основные '+fmt(ot-otWar)+' ч'}
 ];
 const compared=complete&&hasFact&&hasPlan&&plan>0;
 const diff=fact-plan,beyond=hasCap&&hasFact&&fact-cap>=0.05;
 const tone=compared?(diff>=0.05?'bad':'good'):'still';
 const eff=compared&&fact>0?pct1(plan,fact):'—';
 const delta=compared&&Math.abs(diff)>=0.05?(diff>0?'Перерасход ':'Экономия ')+signed(diff)+' ч':'';
 const status=!hasFact?badge('none','Нет факта'):!complete?badge('part','Частично'):!compared?badge('still',plan===0?'Вне плана':'Нет плана'):badge(tone,delta||'В план');
 const summary=[
  hasCap?'фонд '+fmt(cap)+' ч':'',
  hasPlan?'план '+fmt(plan)+' ч'+(hasCap?' ('+pct1(plan,cap)+')':''):'',
  hasFact?side.toLowerCase()+' '+fmt(fact)+' ч'+(hasCap?' ('+pct1(fact,cap)+')':''):'факт —',
  ot?'сверхурочные '+fmt(ot)+' ч':'',
  overPlan>0.05?'сверх нормы по плану '+fmt(overPlan)+' ч':'',
  warLoading?'загружаем гарантию…':''
 ].filter(Boolean).join(' · ');
 const load=hasFact?fact:plan;
 const graph=plot({title,hero:true,plan,fact,complete,planSegs,factSegs,cap,ot,unit:'ч',tone,
  deltaText:delta+(eff==='—'?'':' · эфф. '+eff)});
 const partial=hasFact&&!complete?`<div class="pg-b-note part">Измерено ${fmt(fact)}${plan>0?' из '+fmt(plan)+' ч плана':' ч'} · итог после подтверждения</div>`:'';
 const legend=[
  war?swatch('war','гарантия'):'',
  swatch('plan-paid','план'),swatch('fact-solid','факт'),
  ot?swatch('ot','сверхурочные'):'',
  !complete&&hasFact?swatch('hatch','неполный факт'):'',hasCap?swatch('free','фонд'):'',
  swatch('line','отметка плана'),
  chart&&(overPlan>0.05||ot)?swatch('over','сверх нормы за день'):''
 ].join('');
 const chrono=chart?`<div class="pg-load-ch"><span><b>Хронология загрузки</b> · ч в день <span class="pg-b-context">(пунктир — номинал смены)</span></span><span>${esc(period)}</span></div>${chart}`:'';
 return `<div class="pg-ring-card pg-b-card pg-b-hero" data-stat-bullet="load">
  <div class="pg-b-head">
   <div class="pg-b-title">
    <div class="pg-b-title-row"><b>${chartTitle(title)}</b>${status}${beyond?badge('war','Сверх фонда +'+fmt(fact-cap)+' ч'):''}</div>
    <span class="pg-b-sub"><span class="pg-b-long">${esc(summary)}</span><span class="pg-b-short">${esc(summary.split(' · ').slice(0,2).join(' · '))}</span></span>
   </div>
   <div class="pg-b-kpis">
    <div class="pg-b-kpi"><small>${hasFact?'Загрузка':'Загрузка по плану'}</small><b class="${beyond?'war':''}">${pct1(load,cap)}<span>${load==null?'':'('+fmt(load)+' ч)'}</span></b></div>
    <div class="pg-b-kpi" title="План / факт × 100%"><small>Эффективность</small><b class="${tone}">${eff}</b></div>
   </div>
  </div>
  ${graph}${partial}
  <div class="pg-b-chrono">${chrono}<div class="pg-chrono-leg">${legend}</div></div>
 </div>`;
}

export function metricBulletCard({
 key,title,unit='',dec=1,polarity='cost',plan=null,fact=null,complete=false,sub='',wide=false,
 planSegs=null,factSegs=null,bottomNote=null,legend=null
}){
 const hasPlan=Number.isFinite(plan),hasFact=Number.isFinite(fact),volume=polarity==='volume';
 const diff=fact-plan,matched=Math.abs(diff)<0.5*10**(-dec);
 let chipText,chipCls='none',note;
 if(!hasFact){
  chipText=hasPlan?'Нет факта':'Нет данных';
  note=hasPlan?'Ожидает подтверждения факта':'Нет данных за период';
 }else if(!complete){
  chipCls='part';chipText='Частично';
  note=plan>0?'По принятой части ('+pct0(fact,plan)+' плана)':'По принятой части';
 }else if(!hasPlan||plan<=0){
  chipText=plan===0&&fact>0?'Вне плана':'Без оценки';
  note=hasPlan?'План равен нулю':'План не задан';
 }else if(volume){
  chipCls=diff>=0||matched?'good':'bad';
  chipText=matched?'В план':signed(diff,dec)+' '+unit+' ('+signed(diff/plan*100)+'%)';
  note='Оплаченный объём · '+pct0(fact,plan)+' от плана';
 }else{
  chipCls=diff>0&&!matched?'bad':'good';
  chipText=matched?'В план':(diff>0?'Перерасход ':'Экономия ')+signed(diff,dec)+' '+unit;
  note=matched?'Точно в план (100%)':'Эффективность '+pct1(plan,fact)+' · '+chipText.toLowerCase();
 }
 const parts=(segs,value,side)=>{
  const label=side==='plan'?'План':complete?'Факт':'Измерено';
  return (segs||[{v:value,label:label+' '+fmt(value,dec)+' '+unit}]).map(s=>({
   ...s,cls:s.kind==='road'||s.kind==='wait'?'trip-'+s.kind:(s.kind==='war'?'war':'paid')+'-'+side
  }));
 };
 const graph=plot({title,plan,fact,complete,unit,dec,tone:chipCls,
  planSegs:parts(planSegs,plan,'plan'),factSegs:parts(factSegs,fact,complete?'fact':'part')});
 const legHtml=legend?.length?'<div class="pg-chrono-leg pg-b-mleg">'+legend.map(x=>swatch(x.cls,x.label)).join('')+'</div>':'';
 return `<div class="pg-ring-card pg-b-card${wide?' pg-b-wide':''}" data-stat-bullet="${esc(key)}">
  <div class="pg-b-mhead">
   <div class="pg-b-mtitle"><b>${chartTitle(title)}</b>${sub?'<span class="pg-b-sub">'+esc(sub)+'</span>':''}</div>
   ${badge(chipCls,chipText)}
  </div>
  ${graph}
  <div class="pg-b-foot"><span class="pg-b-note ${chipCls}">${esc(bottomNote??note)}</span>${legHtml}</div>
 </div>`;
}

// Сборка всего визуального блока 01 (главная карточка Загрузки + сетка 5 карточек).
export function statBulletsSection({load=null,metrics=[]}){
 const loadHtml=load?loadBulletCard(load):'';
 const gridHtml=metrics.length?`<div class="pg-b-grid">${metrics.map(metricBulletCard).join('')}</div>`:'';
 if(!loadHtml&&!gridHtml)return '';
 return `<div class="pg-rings pg-bullets" role="group" aria-label="Показатели выполнения работ">${loadHtml}${gridHtml}</div>`;
}
