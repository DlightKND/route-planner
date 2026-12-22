// Блок 01 статистики: Stacked Bullet Bar в дизайн-системе DLIGHT 0.7 (сетка 1 + 5).
// Полосы, сетка, маркеры и подписи — чистый HTML/CSS (как в load-chart.js),
// без масштабируемого SVG-текста: чёткая типографика IBM Plex Sans / Mono на любой ширине.
import {esc} from './plan-fact-ui.js';
import {planSplit,aboveFund} from './load-chart.js';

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
// Число внутри сегмента — только у сплошной заливки; узкий сегмент прячет его сам
// по ширине текста и положению отметки плана (см. stat-charts.js).
const SOLID=new Set(['paid-plan','war-plan','paid-fact','war-fact','paid-part','war-part','trip-road','trip-wait']);
const segNum=(s,dec)=>{
 if(!SOLID.has(s.cls))return '';
 const t=fmt(s.v,dec);
 return `<b class="pg-b-num" aria-hidden="true">${esc(t)}</b>`;
};

function splitByAcceptance(plan,segments,pending,unit,dec){
 if(!(pending?.total>0&&plan>0))return segments;
 const war=segments.find(s=>s.cls==='war-plan')?.v||0;
 const {open,openWar,acceptedWar,acceptedPaid}=planSplit(plan,war,pending);
 const part=(v,w,waiting)=>({
  v,cls:w?'war-plan':'paid-plan',waiting,
  label:['План',waiting?'не принято':'принято',war>0?(w?'гарантия':'основные'):'',fmt(v,dec)+' '+unit].filter(Boolean).join(' · ')
 });
 return [part(acceptedPaid,false,false),part(acceptedWar,true,false),
  part(open-openWar,false,true),part(openWar,true,true)].filter(s=>s.v>1e-9);
}

function plot({title,plan,fact,complete,pending,planSegs,factSegs,unit,dec=1,tone,hero=false,cap=null,ot=0,planOt=0,deltaText='',warFirst=false}){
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
 const bracket=ot>0?`<div class="pg-b-bracket"><i style="left:${x(fact-ot)};width:${x(ot)}"></i><b style="--at:${x(fact-ot/2)}">Сверхурочные ${fmt(ot)} ч · ${pct1(ot,fact)} факта</b></div>`:'';
 const lane=(side,label,v,segs)=>{
  const present=Number.isFinite(v);
  const excess=hero?aboveFund(v,cap):null;
  const planned=side==='plan'?planOt:0;
  const details=[planned>=.05?'сверхурочные по плану '+fmt(planned)+' ч':'',excess>=.05?'сверх фонда по '+(side==='plan'?'плану':'факту')+' +'+fmt(excess)+' ч':''];
  let bar;
  if(!present)bar=`<span class="pg-b-empty">${side==='plan'?'не задан':'факта ещё нет'}</span>`;
  else if(!v)bar='<span class="pg-b-zero"></span>';
  else{
   // Торец, числа, фокус клавиатуры и стрелки подсказки идут в одном порядке.
   // Непринятый план и сверхурочный факт всегда справа, в своих рядах.
   const rank=s=>(s.waiting||s.cls.endsWith('-ot')?2:0)+(s.cls.startsWith('war-')===warFirst?0:1);
   const live=segs.filter(s=>s.v>0).sort((a,b)=>rank(a)-rank(b));
   const parts=live.map(s=>{
    const help=[s.label||label,hasCap?pct1(s.v,cap)+' фонда':'',pct1(s.v,v)+(side==='plan'?' плана':' факта'),...details].filter(Boolean).join(' · ');
    return `<span class="pg-b-seg ${s.cls}${s.waiting?' pg-plan-pending':''}" style="flex:${s.v} 1 0" tabindex="0" role="button" aria-label="${esc(help)}"><span class="pg-b-tip" hidden aria-hidden="true">${esc(help)}</span></span>`;
   }).join('');
   // Числа — отдельным слоем поверх полосы с теми же долями: подсказки сегментов остаются как были.
   const nums=live.some(s=>SOLID.has(s.cls))?
    `<span class="pg-b-nums" style="width:${x(v)}" aria-hidden="true">${live.map(s=>`<span class="pg-b-numbox" data-seg="${s.cls}"${s.waiting?' data-pending':''} style="flex:${s.v} 1 0">${segNum(s,dec)}</span>`).join('')}</span>`:'';
   // Начерченные поверх полосы метки не меняют ширину сегментов и их порядок.
   const marks=(planned>=.05?'--ot-width:'+planned/v*100+'%;':'')+(excess>=.05?'--above-width:'+excess/v*100+'%;':'');
   bar=`<div class="pg-b-bar" style="width:${x(v)}${marks?';'+marks:''}">${parts}</div>${nums}`;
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
 const measured=hasFact&&!complete,aria=[title,hasCap?'фонд '+fmt(cap)+' ч':'','план '+value(plan),pending?.total>0&&plan>0?'не принято '+value(pending.total):'',(measured?'измерено ':'факт ')+value(fact),planOt?'Сверхурочные по плану '+fmt(planOt)+' ч':'',ot?'Сверхурочные по факту '+fmt(ot)+' ч':''].filter(Boolean).join(', ');
 return `<div class="pg-b-plot" role="group" aria-label="${esc(aria)}"><div class="pg-b-matrix${hero?' pg-b-matrix-hero':''}" style="--space:${reserve}ch">${fund}`+
  `<div class="pg-b-stage"><div class="pg-b-bg" aria-hidden="true">${zone}</div>`+
  lane('plan','План',plan,splitByAcceptance(plan,planSegs,pending,unit,dec))+bracket+lane('fact',measured?'Изм.':'Факт',fact,factSegs)+diff+
  (hasCap?`<i class="pg-b-fundline" style="left:${x(cap)}" aria-hidden="true"></i>`:'')+
  (plan>0?`<i class="pg-b-planline" style="left:${x(plan)}" aria-hidden="true"></i>`:'')+
  `</div>`+(delta&&deltaText?`<div class="pg-b-readout ${tone}"><b style="--at:${deltaMid}">${esc(deltaText)}</b></div>`:'')+
  axis+'</div></div>';
}

// Четыре плитки над графиками: эффективность, загрузка фонда, сверхурочные, гарантия.
// Пока факт неполный, сравнения с планом нет — плитка честно говорит «итог после подтверждения».
export function statKpiTiles({cap=0,plan=0,fact=null,complete=false,war=null,warLoading=false,overFact=null}){
 const hasFact=Number.isFinite(fact),hasCap=cap>0;
 const ot=hasFact?Math.min(fact,Math.max(0,overFact?.total||0)):0;
 const factWar=war&&hasFact?Math.min(fact,Math.max(0,war.fact||0)):null;
 const otWar=war?Math.min(factWar||0,ot,Math.max(0,overFact?.war||0,ot-(fact-(factWar||0)))):0;
 const compared=complete&&hasFact&&plan>0&&fact>0,diff=hasFact?fact-plan:0;
 const tile=(key,name,hint,value,tone,sub)=>`<div class="pg-b-tile ${tone}" data-stat-kpi="${key}"><span class="pg-b-tname">${esc(name)}<em>${esc(hint)}</em></span>`+
  `<b class="pg-b-tval">${value}</b><span class="pg-b-tsub">${esc(sub)}</span></div>`;
 const eff=compared?tile('eff','Эффективность','план / факт',esc(pct1(plan,fact)),Math.abs(diff)<0.05?'still':diff>0?'bad':'good',
   Math.abs(diff)<0.05?'Точно в план':(diff>0?'Перерасход ':'Экономия ')+signed(diff)+' ч')
  :tile('eff','Эффективность','план / факт','—','still',!hasFact?'нет факта':complete?'нет плана':'итог после подтверждения');
 const load=hasFact?fact:plan,beyond=aboveFund(load,cap)>=0.05;
 const fund=tile('fund','Загрузка фонда',hasFact?(complete?'факт / фонд':'измерено / фонд'):'план / фонд',hasCap?esc(pct1(load,cap)):'—',beyond?'war':'still',
  beyond?'Сверх фонда +'+fmt(load-cap)+' ч':!hasCap?'фонд не задан':'Свободно '+fmt(Math.max(0,cap-load))+' ч');
 const over=tile('ot','Сверхурочные','% от факта',hasFact&&fact>0?esc(pct1(ot,fact)):'—','still',
  hasFact?fmt(ot)+' ч'+(war&&ot>0?' · осн. '+fmt(ot-otWar)+' / гар. '+fmt(otWar):''):'нет факта');
 // Гарантию видят не все роли: без данных о ней плитки нет совсем.
 const warTile=!war?(warLoading?tile('war','Гарантия','факт / план','…','still','загружаем…'):'')
  :tile('war','Гарантия','факт / план',`${esc(factWar==null?'—':fmt(factWar))} <i>/</i> ${esc(fmt(war.plan||0))} <small>ч</small>`,'gold',
   factWar==null?'нет факта':signed(factWar-(war.plan||0))+' ч · '+pct1(factWar,fact)+' от факта');
 const n=warTile?4:3;
 return `<div class="pg-b-tiles" style="--n:${n}" role="group" aria-label="Итоги периода">${eff}${fund}${over}${warTile}</div>`;
}

export function loadBulletCard({
 title='Загрузка отдела (чел·ч и % фонда)',cap=0,plan=0,fact=null,complete=false,
 pending=null,war=null,warLoading=false,overPlan=0,overFact=null,warFirst=false
}){
 const hasCap=cap>0,hasFact=Number.isFinite(fact),hasPlan=Number.isFinite(plan);
 const planWar=Math.min(plan||0,Math.max(0,war?.plan||0)),factWar=Math.min(fact||0,Math.max(0,war?.fact||0));
 const ot=Math.min(fact||0,Math.max(0,overFact?.total||0));
 const otWar=war?Math.min(factWar,ot,Math.max(0,overFact?.war||0,ot-(fact-factWar))):0;
 const planOt=Math.min(plan||0,Math.max(0,overPlan));
 const planAbove=aboveFund(plan,cap),factAbove=aboveFund(fact,cap);
 const planSegs=[
  {v:plan-planWar,cls:'paid-plan',label:'План, основные '+fmt(plan-planWar)+' ч'},
  {v:planWar,cls:'war-plan',label:'План, гарантия '+fmt(planWar)+' ч'}
 ];
 const reg=complete?'fact':'part',side=complete?'Факт':'Измерено';
 const factSegs=[
  {v:fact-factWar-ot+otWar,cls:'paid-'+reg,label:side+', основные '+fmt(fact-factWar-ot+otWar)+' ч'},
  {v:factWar-otWar,cls:'war-'+reg,label:side+', гарантия '+fmt(factWar-otWar)+' ч'},
  {v:ot-otWar,cls:'paid-ot',label:'Сверхурочные, основные '+fmt(ot-otWar)+' ч'},
  {v:otWar,cls:'war-ot',label:'Сверхурочные по гарантии '+fmt(otWar)+' ч'}
 ];
 const compared=complete&&hasFact&&hasPlan&&plan>0;
 const diff=fact-plan;
 const tone=compared?(diff>=0.05?'bad':'good'):'still';
 const eff=compared&&fact>0?pct1(plan,fact):'—';
 const delta=compared&&Math.abs(diff)>=0.05?(diff>0?'Перерасход ':'Экономия ')+signed(diff)+' ч':'';
 const graph=plot({title,hero:true,warFirst,pending,plan,fact,complete,planSegs,factSegs,cap,ot,planOt,unit:'ч',tone,
  deltaText:delta+(eff==='—'?'':' · эффективность '+eff)});
 // Пояснения переносятся целиком, без разрыва числа и единицы измерения.
 const regular=hasFact?fact-ot:null;
 const said=pending?.total>0&&plan>0?['Принято '+fmt(Math.max(0,plan-pending.total))+' из '+fmt(plan)+' ч плана']
  :!hasFact?['Факта ещё нет']
  :!complete?['Измерено '+fmt(fact)+(plan>0?' из '+fmt(plan)+' ч плана':' ч')+' — итог после подтверждения факта']
  :[hasCap?(cap-regular>=.05?'Резерв в сменах <b>'+fmt(cap-regular)+' ч</b>':'Смены заняты полностью'):''];
 if(planOt>=.05)said.push('Сверхурочные по плану <b>'+fmt(planOt)+' ч</b>');
 const above=[planAbove>=.05?'план +'+fmt(planAbove)+' ч':'',factAbove>=.05?(complete?'факт':'измерено')+' +'+fmt(factAbove)+' ч':''].filter(Boolean);
 if(above.length)said.push('Сверх фонда · <b class="war">'+above.join(' · ')+'</b>');
 if(warLoading)said.push('Загружаем гарантию…');
 const legend=[
  swatch('fact-solid','основные'),war?swatch('war','гарантия'):'',
  ot||planOt?swatch('ot','сверхурочные'):'',otWar?swatch('war-ot','сверхурочные · гар.'):'',
  swatch('plan-paid','план'),pending?.total>0&&plan>0?swatch('pg-plan-pending','не принято '+fmt(pending.total)+' ч'):'',
  hasCap?swatch('fundline','граница фонда'):'',above.length?swatch('excess','сверх фонда'):'',swatch('line','отметка плана'),
  compared&&delta?swatch('delta '+tone,'к плану'):''
 ].join('');
 const order=war&&(planWar>0||factWar>0)?`<span class="summary-view-switch pg-b-order" role="group" aria-label="Порядок сегментов">`+
  `<button type="button" data-pw="stats-war-order" data-value="paid" aria-pressed="${!warFirst}" class="${warFirst?'':'on'}">Основные слева</button>`+
  `<button type="button" data-pw="stats-war-order" data-value="war" aria-pressed="${warFirst}" class="${warFirst?'on':''}">Гарантия слева</button></span>`:'';
 const [name,unitHint]=title.includes(' (')?[title.split(' (')[0],'чел·ч']:[title,''];
 return `<div class="pg-ring-card pg-b-card pg-b-hero" data-stat-bullet="load">
  <div class="pg-b-head">
   <div class="pg-b-title"><div class="pg-b-title-row"><b>${esc(name)}</b>${unitHint?`<span class="pg-b-unit">· ${esc(unitHint)}</span>`:''}</div></div>
   ${order}
  </div>
  ${graph}
  <p class="pg-b-said">${said.filter(Boolean).map(t=>'<span>'+t+'</span>').join('')}</p>
  <div class="pg-chrono-leg pg-b-leg">${legend}</div>
 </div>`;
}

// Хронология — своей карточкой под «Загрузкой», как на макете.
export function chronoCard({chart='',period='',workDays=0,war=false,ot=false,cap=0,pending=false,excess=false}){
 if(!chart)return '';
 const legend=[swatch('plan-paid','план'),swatch('fact-solid','факт'),swatch('line plan-dot','линия плана'),swatch('line fact-line','линия факта'),
  cap>0?swatch('line fund','граница фонда'):'',war?swatch('war','гарантия в плане'):'',
  ot?swatch('ot','сверхурочные'):'',excess?swatch('excess','сверх фонда'):'',pending?swatch('pg-plan-pending','не принято'):''].join('');
 return `<div class="pg-ring-card pg-b-card pg-b-wide pg-b-chrono-card" data-stat-bullet="chrono">
  <div class="pg-b-mhead"><div class="pg-b-mtitle"><b>Хронология загрузки</b><span class="pg-b-sub">${esc([period,workDays?workDays+' '+plural(workDays,'рабочий день','рабочих дня','рабочих дней'):''].filter(Boolean).join(' · '))}</span></div></div>
  ${chart}
  <div class="pg-chrono-leg pg-b-leg">${legend}</div>
 </div>`;
}
const plural=(n,a,b,c)=>{const m=n%10,h=n%100;return m===1&&h!==11?a:m>=2&&m<=4&&(h<12||h>14)?b:c;};

export function metricBulletCard({
 key,title,unit='',dec=1,polarity='cost',plan=null,fact=null,complete=false,sub='',wide=false,
 pending=null,planSegs=null,factSegs=null,bottomNote=null,legend=null,warFirst=false
}){
 const hasPlan=Number.isFinite(plan),hasFact=Number.isFinite(fact),volume=polarity==='volume';
 const waiting=plan>0&&pending?.total>0;
 if(waiting)complete=false;
 const diff=fact-plan,matched=Math.abs(diff)<0.5*10**(-dec);
 let status,tone='none',note;
 if(!hasFact){
  status=hasPlan?'Нет факта':'Нет данных';
  note=hasPlan?'Ожидает подтверждения факта':'Нет данных за период';
 }else if(!complete){
  tone='part';status='Частично';
  note=waiting?'Принято '+pct0(Math.max(0,plan-pending.total),plan)+' плана':'Факт неполный';
 }else if(!hasPlan||plan<=0){
  status=plan===0&&fact>0?'Вне плана':'Без оценки';
  note=hasPlan?'План равен нулю':'План не задан';
 }else if(volume){
  tone=diff>=0||matched?'good':'bad';
  status=matched?'В план':signed(diff,dec)+' '+unit;
  note='Выполнено '+pct1(fact,plan)+' плана';
 }else{
  tone=diff>0&&!matched?'bad':'good';
  status=matched?'В план':(diff>0?'Перерасход ':'Экономия ')+signed(diff,dec)+' '+unit;
  note='Эффективность '+pct1(plan,fact);
 }
 if(waiting){
  status='Не принято '+fmt(pending.total,dec)+' '+unit;
  tone='part';
 }
 const parts=(segs,value,side)=>{
  const label=side==='plan'?'План':complete?'Факт':'Измерено';
  return (segs||[{v:value,label:label+' '+fmt(value,dec)+' '+unit}]).map(s=>({
   ...s,cls:s.kind==='road'||s.kind==='wait'?'trip-'+s.kind:(s.kind==='war'?'war':'paid')+'-'+side
  }));
 };
 const graph=plot({title,plan,fact,complete,unit,dec,tone,warFirst,pending,
  planSegs:parts(planSegs,plan,'plan'),factSegs:parts(factSegs,fact,complete?'fact':'part')});
 const legHtml=legend?.length?'<div class="pg-chrono-leg pg-b-mleg">'+legend.map(x=>swatch(x.cls,x.label)).join('')+'</div>':'';
 const [name,hint]=title.includes(' (')?[title.split(' (')[0],title.slice(title.indexOf(' (')+2).replace(/\)$/,'')]:[title,''];
 return `<div class="pg-ring-card pg-b-card${wide?' pg-b-wide':''}" data-stat-bullet="${esc(key)}">
  <div class="pg-b-mhead">
   <div class="pg-b-mtitle"><b title="${esc(title)}">${esc(name)}</b>${hint?`<span class="pg-b-hint">${esc(hint)}</span>`:''}</div>
   <span class="pg-b-status ${tone}">${waiting?'<i class="pg-plan-pending" aria-hidden="true"></i>':''}${esc(status)}</span>
  </div>
  ${graph}
  <div class="pg-b-foot"><span class="pg-b-fsub">${esc(sub)}</span><span class="pg-b-note ${tone}">${esc(bottomNote??note)}</span></div>
  ${legHtml}
 </div>`;
}

// Сборка визуального блока 01: «Загрузка», хронология и сетка карточек показателей.
export function statBulletsSection({load=null,chrono=null,metrics=[],warFirst=false}){
 const loadHtml=load?loadBulletCard({...load,warFirst}):'';
 const chronoHtml=chrono?chronoCard(chrono):'';
 const gridHtml=metrics.length?`<div class="pg-b-grid">${metrics.map(metric=>metricBulletCard({...metric,warFirst})).join('')}</div>`:'';
 if(!loadHtml&&!gridHtml&&!chronoHtml)return '';
 return `<div class="pg-rings pg-bullets" role="group" aria-label="Показатели выполнения работ">${loadHtml}${chronoHtml}${gridHtml}</div>`;
}
