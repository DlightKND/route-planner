// Блок 01 статистики: буллет-графики в дизайн-системе DLIGHT 0.7 (плитки, «Загрузка», хронология, 5 карточек).
// Полосы, дорожки, отметки и подписи — чистый HTML/CSS (как в load-chart.js),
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
const swatch=(cls,label)=>`<span><i class="${cls}"></i>${esc(label)}</span>`;
const clamp01=v=>Math.min(1,Math.max(0,Number.isFinite(v)?v:0));
// Положение на шкале — доля ширины дорожки. stat-charts.js уменьшает --k, если подпись
// у конца самой длинной полосы не помещается в дорожку: шкала сжимается целиком.
const at=share=>`calc(var(--k,1) * ${(clamp01(share)*100).toFixed(3)}%)`;

// Число внутри сегмента: у сплошной заливки — цветом на заливке, у ожидания приёмки
// и сверхурочных — на плашке цвета карточки. Узкий сегмент прячет число сам (stat-charts.js).
const NUMBERED=new Set(['paid-plan','war-plan','paid-fact','war-fact','paid-part','war-part','trip-road','trip-wait','paid-ot','war-ot','office-plan','office-fact','office-part']);
const segNum=(s,dec)=>NUMBERED.has(s.cls)?`<b class="pg-b-num" aria-hidden="true">${esc(fmt(s.v,dec))}</b>`:'';

// Офис и совещания — своей частью: прошедшее время события принято, будущее — ещё не прошло.
function splitByAcceptance(plan,segments,pending,unit,dec){
 if(!(pending?.total>0&&plan>0))return segments;
 const war=segments.find(s=>s.cls==='war-plan')?.v||0,office=segments.find(s=>s.cls==='office-plan')?.v||0;
 const openOffice=Math.min(office,Math.max(0,pending.office||0));
 const {open,openWar,acceptedWar,acceptedPaid}=planSplit(plan-office,war,{total:Math.max(0,pending.total-openOffice),war:pending.war});
 const name=kind=>kind==='office'?'офис и совещания':kind==='war'?'гарантия':war>0?'основные':office>0?'работы и дорога':'';
 const part=(v,kind,waiting)=>({
  v,cls:kind+'-plan',waiting,
  label:['План',waiting?(kind==='office'?'ещё не прошло':'не принято'):'принято',name(kind),fmt(v,dec)+' '+unit].filter(Boolean).join(' · ')
 });
 return [part(acceptedPaid,'paid',false),part(acceptedWar,'war',false),part(office-openOffice,'office',false),
  part(open-openWar,'paid',true),part(openWar,'war',true),part(openOffice,'office',true)].filter(s=>s.v>1e-9);
}

// План и факт в одной шкале. Шкала по данным: у «Загрузки» максимум — фонд (или большее
// из плана и факта) плюс 6%, у карточек показателей — большее значение плюс 12%.
function plot({title,plan,fact,complete,pending,planSegs,factSegs,unit,dec=1,tone,hero=false,cap=null,ot=0,planOt=0,deltaText='',warFirst=false}){
 const hasCap=cap>0,hasPlan=Number.isFinite(plan),hasFact=Number.isFinite(fact);
 const max=(Math.max(hasCap?cap:0,plan||0,fact||0)||1)*(hero?1.06:1.12);
 const share=v=>v/max,x=v=>at(share(v));
 const value=v=>Number.isFinite(v)?`${fmt(v,dec)} ${unit}`:'—';
 const percent=v=>hasCap&&Number.isFinite(v)?' · '+pct0(v,cap):'';
 // Зона «сверх фонда» — только когда фонд превышен планом или фактом.
 const exceeded=hasCap&&Math.max(aboveFund(plan,cap)??0,aboveFund(fact,cap)??0)>=.05;
 const fund=hasCap?`<div class="pg-b-fundhead"><span style="--at:${x(cap)}">Фонд ${fmt(cap)} ч</span></div>`:'';
 // Деления — только у «Загрузки». Шаг масштабируется с данными, длины полос от округления не зависят.
 let axis='',grid='';
 if(hero){
  const scale=10**Math.floor(Math.log10(max/5));
  const step=[1,2,2.5,5,10].find(n=>n*scale>=max/6)*scale;
  const ticks=Array.from({length:Math.floor(max/step)+1},(_,i)=>i*step);
  axis=`<div class="pg-b-axis" aria-hidden="true">${ticks.map(t=>`<span class="pg-b-tick" style="left:${x(t)}">${fmt(t,2)}</span>`).join('')}</div>`;
  grid=ticks.slice(1).map(t=>`<i class="pg-b-gridline" style="left:${x(t)}"></i>`).join('');
 }
 const zone=exceeded?`<i class="pg-b-overzone" style="left:${x(cap)}"></i>`:'';
 // Разница с планом — размерная линия от отметки плана до конца факта в цвете оценки.
 const delta=complete&&hasPlan&&hasFact&&plan>0&&Math.abs(fact-plan)>=0.5*10**(-dec);
 const dim=delta?`<div class="pg-b-dim ${tone}" aria-hidden="true"><i style="left:${x(Math.min(plan,fact))};width:${x(Math.abs(fact-plan))}"></i></div>`+
  (deltaText?`<div class="pg-b-readout ${tone}" aria-hidden="true"><b style="--at:${x((plan+fact)/2)};--half:calc(${deltaText.length}ch / 2 + 4px)">${esc(deltaText)}</b></div>`:''):'';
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
   // Офис и совещания — после основных и гарантии, в каждой из групп.
   const rank=s=>(s.waiting||s.cls.endsWith('-ot')?4:0)+(s.cls.startsWith('office-')?2:s.cls.startsWith('war-')===warFirst?0:1);
   const live=segs.filter(s=>s.v>0).sort((a,b)=>rank(a)-rank(b));
   const parts=live.map(s=>{
    const help=[s.label||label,hasCap?pct1(s.v,cap)+' фонда':'',pct1(s.v,v)+(side==='plan'?' плана':' факта'),...details].filter(Boolean).join(' · ');
    return `<span class="pg-b-seg ${s.cls}${s.waiting?' pg-plan-pending':''}" style="flex:${s.v} 1 0" tabindex="0" role="button" aria-label="${esc(help)}"><span class="pg-b-tip" hidden aria-hidden="true">${esc(help)}</span></span>`;
   }).join('');
   // Числа — отдельным слоем поверх полосы с теми же долями: подсказки сегментов остаются как были.
   const nums=live.some(s=>NUMBERED.has(s.cls))?
    `<span class="pg-b-nums" style="width:${x(v)}" aria-hidden="true">${live.map(s=>`<span class="pg-b-numbox" data-seg="${s.cls}"${s.waiting?' data-pending':''} style="flex:${s.v} 1 0">${segNum(s,dec)}</span>`).join('')}</span>`:'';
   // Начерченные поверх полосы метки не меняют ширину сегментов и их порядок.
   const marks=(planned>=.05?'--ot-width:'+planned/v*100+'%;':'')+(excess>=.05?'--above-width:'+excess/v*100+'%;':'');
   bar=`<div class="pg-b-bar" style="width:${x(v)}${marks?';'+marks:''}">${parts}</div>${nums}`;
  }
  // Отметка плана — тонкий штрих поперёк факта, как цель в bullet chart.
  const target=side==='fact'&&hasPlan&&plan>0?`<i class="pg-b-target" style="left:${x(plan)}" data-at="${share(plan).toFixed(5)}" aria-hidden="true"></i>`:'';
  const tail=present?`<span class="pg-b-vl" style="left:${x(v)}" data-at="${share(v).toFixed(5)}">${esc(value(v))}${percent(v)?`<em>${esc(percent(v))}</em>`:''}</span>`:'';
  return `<div class="pg-b-lane ${side}"><span class="pg-b-rl">${label}</span>${bar}${target}${tail}</div>`;
 };
 const measured=hasFact&&!complete,aria=[title,hasCap?'фонд '+fmt(cap)+' ч':'','план '+value(plan),pending?.total>0&&plan>0?'не принято '+value(pending.total):'',(measured?'измерено ':'факт ')+value(fact),delta?'разница с планом '+signed(fact-plan,dec)+' '+unit:'',planOt?'Сверхурочные по плану '+fmt(planOt)+' ч':'',ot?'Сверхурочные по факту '+fmt(ot)+' ч':''].filter(Boolean).join(', ');
 return `<div class="pg-b-plot" role="group" aria-label="${esc(aria)}"><div class="pg-b-matrix${hero?' pg-b-matrix-hero':''}">${fund}`+
  `<div class="pg-b-stage"><div class="pg-b-bg" aria-hidden="true">${grid}${zone}</div>`+
  lane('plan','План',plan,splitByAcceptance(plan,planSegs,pending,unit,dec))+lane('fact',measured?'Изм.':'Факт',fact,factSegs)+
  (hasCap?`<i class="pg-b-fundline" style="left:${x(cap)}" aria-hidden="true"></i>`:'')+
  `</div>${dim}${axis}</div></div>`;
}

// Мини-шкала плитки: заливки [доля начала, доля длины, класс] и отметки (доли).
const micro=(fills,ticks=[])=>`<span class="pg-b-micro" aria-hidden="true">${fills.filter(([,w])=>w>0.0005).map(([from,w,cls])=>`<i class="${cls}" style="left:${(clamp01(from)*100).toFixed(2)}%;width:${(clamp01(w)*100).toFixed(2)}%"></i>`).join('')}`+
 `${ticks.filter(t=>t>0.005&&t<0.995).map(t=>`<b style="left:${(t*100).toFixed(2)}%"></b>`).join('')}</span>`;

// Плитки над графиками: эффективность, загрузка фонда, сверхурочные, гарантия.
// Пока факт неполный, все плитки говорят о измеренной части и не сравнивают её с полным планом.
export function statKpiTiles({cap=0,plan=0,fact=null,complete=false,war=null,warLoading=false,overFact=null}){
 const hasFact=Number.isFinite(fact),hasCap=cap>0,hasPlan=plan>0;
 const ot=hasFact?Math.min(fact,Math.max(0,overFact?.total||0)):0;
 const planWar=war?Math.max(0,war.plan||0):0;
 const factWar=war&&hasFact?Math.min(fact,Math.max(0,war.fact||0)):null;
 const otWar=war?Math.min(factWar||0,ot,Math.max(0,overFact?.war||0,ot-(fact-(factWar||0)))):0;
 const compared=complete&&hasFact&&hasPlan&&fact>0,diff=hasFact?fact-plan:0;
 const tile=(key,name,hint,value,tone,sub,bar)=>`<div class="pg-b-tile ${tone}" data-stat-kpi="${key}"><span class="pg-b-tname">${esc(name)}<em>${esc(hint)}</em></span>`+
  `<b class="pg-b-tval">${value}</b>${bar}<span class="pg-b-tsub">${esc(sub)}</span></div>`;
 let eff;
 if(compared){
  const still=Math.abs(diff)<0.05,tone=still?'still':diff>0?'bad':'good',top=Math.max(plan,fact);
  eff=tile('eff','Эффективность','план / факт',esc(pct1(plan,fact)),tone,
   still?'Точно в план '+fmt(plan)+' ч':(diff>0?'Перерасход ':'Экономия ')+signed(diff)+' ч к плану '+fmt(plan)+' ч',
   micro([[0,fact/top,still?'fact':tone]],[plan/top]));
 }else{
  eff=tile('eff','Эффективность','план / факт','—','still',
   !hasFact?'нет факта':!hasPlan?'нет плана':complete?'факт 0 ч':'измерено '+pct0(fact,plan)+' плана · итог после подтверждения',
   micro(hasFact&&hasPlan?[[0,fact/Math.max(plan,fact),'fact']]:[]));
 }
 // Загрузка фонда: измеренная часть против фонда, отметка — план. Свободное время — по плану, пока факт неполный.
 const load=hasFact?fact:plan,beyond=hasCap&&aboveFund(load,cap)>=0.05,planPct=hasCap&&hasPlan?'план '+pct0(plan,cap):'';
 const free=!hasCap?'фонд не задан':beyond?'Сверх фонда +'+fmt(load-cap)+' ч':
  hasFact&&complete?'свободно '+fmt(Math.max(0,cap-fact))+' ч':
  aboveFund(plan,cap)>=0.05?'по плану сверх фонда +'+fmt(plan-cap)+' ч':'по плану свободно '+fmt(Math.max(0,cap-plan))+' ч';
 const fundTop=Math.max(cap,load||0,plan||0)||1;
 const fund=tile('fund','Загрузка фонда',hasFact?(complete?'факт / фонд':'измерено / фонд'):'план / фонд',hasCap?esc(pct1(load,cap)):'—',beyond?'bad':'still',
  [beyond?free:'',hasFact&&hasPlan?planPct:'',beyond?'':free].filter(Boolean).join(' · '),
  hasCap?micro([[0,Math.min(load,cap)/fundTop,hasFact?'fact':'plan'],[cap/fundTop,Math.max(0,load-cap)/fundTop,'bad']],hasFact&&hasPlan?[plan/fundTop,beyond?cap/fundTop:0]:[beyond?cap/fundTop:0]):micro([]));
 const otSplit=!war||ot<0.05?'':otWar<0.05?' · все основные':ot-otWar<0.05?' · все по гарантии':' · осн. '+fmt(ot-otWar)+' / гар. '+fmt(otWar);
 const over=tile('ot','Сверхурочные',complete||!hasFact?'% факта':'% измеренного',hasFact&&fact>0?esc(pct1(ot,fact)):'—','still',
  hasFact?fmt(ot)+' ч'+otSplit:'нет факта',micro(hasFact&&fact>0&&ot>0?[[0,ot/fact,'ot']]:[]));
 // Гарантию видят не все роли: без данных о ней или без гарантийных часов плитки нет совсем.
 const hasWar=war&&(planWar>=0.05||(factWar||0)>=0.05);
 const warTop=Math.max(planWar,factWar||0)||1;
 const warTile=!war?(warLoading?tile('war','Гарантия',complete?'факт / план':'измерено / план','…','still','загружаем…',micro([])):'')
  :!hasWar?'':tile('war','Гарантия',complete?'факт / план':'измерено / план',`${esc(factWar==null?'—':fmt(factWar))} <i>/</i> ${esc(fmt(planWar))} <small>ч</small>`,'gold',
   factWar==null?'нет факта':complete?signed(factWar-planWar)+' ч к плану · '+pct1(factWar,fact)+' от факта':planWar<0.05?'гарантии не было в плане':pct0(factWar,planWar)+' плана гарантии · без разницы до подтверждения',
   micro(factWar==null?[]:[[0,factWar/warTop,'war']],complete&&factWar>planWar?[planWar/warTop]:[]));
 const n=warTile?4:3;
 return `<div class="pg-b-tiles" style="--n:${n}" role="group" aria-label="Итоги периода">${eff}${fund}${over}${warTile}</div>`;
}

export function loadBulletCard({
 title='Загрузка отдела (чел·ч и % фонда)',cap=0,plan=0,fact=null,complete=false,
 pending=null,war=null,warLoading=false,overPlan=0,overFact=null,warFirst=false,office=null,absence=null
}){
 const hasCap=cap>0,hasFact=Number.isFinite(fact),hasPlan=Number.isFinite(plan);
 const planWar=Math.min(plan||0,Math.max(0,war?.plan||0)),factWar=Math.min(fact||0,Math.max(0,war?.fact||0));
 const ot=Math.min(fact||0,Math.max(0,overFact?.total||0));
 const otWar=war?Math.min(factWar,ot,Math.max(0,overFact?.war||0,ot-(fact-factWar))):0;
 const planOt=Math.min(plan||0,Math.max(0,overPlan));
 const planAbove=aboveFund(plan,cap),factAbove=aboveFund(fact,cap);
 // Офис и совещания — без гарантии; сверхурочные сначала берутся из основных часов.
 const planOffice=Math.min(Math.max(0,(plan||0)-planWar),Math.max(0,office?.plan||0));
 const regularMain=Math.max(0,(fact||0)-factWar-(ot-otWar)),factOffice=hasFact?Math.min(regularMain,Math.max(0,office?.fact||0)):0;
 const withOffice=planOffice>=.05||factOffice>=.05,main=withOffice&&!(planWar>0||factWar>0)?'работы и дорога':'основные';
 const planSegs=[
  {v:plan-planWar-planOffice,cls:'paid-plan',label:'План, '+main+' '+fmt(plan-planWar-planOffice)+' ч'},
  {v:planWar,cls:'war-plan',label:'План, гарантия '+fmt(planWar)+' ч'},
  {v:planOffice,cls:'office-plan',label:'План, офис и совещания '+fmt(planOffice)+' ч'}
 ];
 const reg=complete?'fact':'part',side=complete?'Факт':'Измерено';
 const factSegs=[
  {v:regularMain-factOffice,cls:'paid-'+reg,label:side+', '+main+' '+fmt(regularMain-factOffice)+' ч'},
  {v:factWar-otWar,cls:'war-'+reg,label:side+', гарантия '+fmt(factWar-otWar)+' ч'},
  {v:factOffice,cls:'office-'+reg,label:(complete?'Факт':'Прошло')+', офис и совещания '+fmt(factOffice)+' ч · по графику'},
  {v:ot-otWar,cls:'paid-ot',label:'Сверхурочные, основные '+fmt(ot-otWar)+' ч'},
  {v:otWar,cls:'war-ot',label:'Сверхурочные по гарантии '+fmt(otWar)+' ч'}
 ];
 const compared=complete&&hasFact&&hasPlan&&plan>0;
 const diff=fact-plan,matched=compared&&Math.abs(diff)<0.05;
 const tone=compared?(diff>=0.05?'bad':'good'):'still';
 const eff=compared&&fact>0?pct1(plan,fact):'—';
 const status=compared?(matched?'Точно в план':(diff>0?'Перерасход ':'Экономия ')+signed(diff)+' ч'):'';
 const graph=plot({title,hero:true,warFirst,pending,plan,fact,complete,planSegs,factSegs,cap,ot,planOt,unit:'ч',tone,
  deltaText:compared&&!matched?signed(diff)+' ч'+(eff==='—'?'':' · эффективность '+eff):''});
 // Пояснения — по левому краю, переносятся целиком, без разрыва числа и единицы измерения.
 const regular=hasFact?fact-ot:null,waiting=pending?.total>0&&plan>0;
 const said=[
  !hasFact?'Факта ещё нет'
  :!complete?'Измерено '+fmt(fact)+(plan>0?' из '+fmt(plan)+' ч плана — <b>'+pct0(fact,plan)+'</b>':' ч')+', итог после подтверждения факта'
  :hasCap?(cap-regular>=.05?'Резерв в сменах <b>'+fmt(cap-regular)+' ч</b>':'Смены заняты полностью'):'',
  waiting?'Принято '+fmt(Math.max(0,plan-pending.total))+' из '+fmt(plan)+' ч плана':'',
  ot>=.05?'Сверхурочные <b>'+fmt(ot)+' ч</b> · '+pct1(ot,fact)+(complete?' факта':' измеренного'):'',
  planOt>=.05?'Сверхурочные по плану <b>'+fmt(planOt)+' ч</b>':'',
  withOffice?'Офис и совещания <b>'+fmt(planOffice)+' ч</b> · '+pct0(planOffice,plan)+' плана'+
   (planOffice-factOffice<.05?'':factOffice<.05?' · ещё не прошли':' · прошло '+fmt(factOffice)+' ч'):''
 ];
 const above=[planAbove>=.05?'план +'+fmt(planAbove)+' ч':'',factAbove>=.05?(complete?'факт':'измерено')+' +'+fmt(factAbove)+' ч':''].filter(Boolean);
 if(above.length)said.push('Сверх фонда · <b class="bad">'+above.join(' · ')+'</b>');
 // Отсутствие (этап 2): фонд уже без отсутствующих часов — показываем, из чего он сложился.
 if(absence?.hours>=.05&&hasCap)said.push('Фонд <b>'+fmt(cap)+' ч</b> = '+fmt(cap+absence.hours)+' ч − '+esc(absence.label||'отсутствие')+' '+fmt(absence.hours)+' ч');
 if(warLoading)said.push('Загружаем гарантию…');
 // В легенде — только знаки, которые есть на этом графике.
 const withWar=planWar>0||factWar>0;
 const legend=[
  swatch('fact-solid',withWar?'основные':withOffice?'работы и дорога':'факт'),withWar?swatch('war','гарантия'):'',withOffice?swatch('office','офис и совещания'):'',
  ot>=.05||planOt>=.05?swatch('ot','сверхурочные'):'',otWar>=.05?swatch('war-ot','сверхурочные · гар.'):'',
  swatch('plan-paid','план'),waiting?swatch('pg-plan-pending','не принято'):'',
  hasCap?swatch('fundline','фонд'):'',above.length?swatch('excess','сверх фонда'):'',
  hasPlan&&plan>0?swatch('target','отметка плана'):'',compared&&!matched?swatch('dim '+tone,'разница с планом'):''
 ].join('');
 const order=war&&withWar?`<span class="summary-view-switch pg-b-order" role="group" aria-label="Порядок сегментов">`+
  `<button type="button" data-pw="stats-war-order" data-value="paid" aria-pressed="${!warFirst}" class="${warFirst?'':'on'}">Основные слева</button>`+
  `<button type="button" data-pw="stats-war-order" data-value="war" aria-pressed="${warFirst}" class="${warFirst?'on':''}">Гарантия слева</button></span>`:'';
 const [name,unitHint]=title.includes(' (')?[title.split(' (')[0],'чел·ч']:[title,''];
 return `<div class="pg-ring-card pg-b-card pg-b-hero" data-stat-bullet="load">
  <div class="pg-b-head">
   <div class="pg-b-title"><div class="pg-b-title-row"><b>${esc(name)}</b>${unitHint?`<span class="pg-b-unit">${esc(unitHint)}</span>`:''}</div></div>
   ${status?`<span class="pg-b-status ${tone}">${esc(status)}</span>`:''}${order}
  </div>
  ${graph}
  <p class="pg-b-said">${said.filter(Boolean).map(t=>'<span>'+t+'</span>').join('')}</p>
  <div class="pg-chrono-leg pg-b-leg">${legend}</div>
 </div>`;
}

// Хронология — своей карточкой под «Загрузкой». weeks: null — переключателя нет (период до 31 дня),
// false/true — показаны дни или недели.
export function chronoCard({chart='',period='',workDays=0,war=false,ot=false,cap=0,pending=false,excess=false,weeks=null,office=false}){
 if(!chart)return '';
 const legend=[swatch('plan-paid','план'),swatch('fact-solid','факт'),swatch('line plan-dot','линия плана'),swatch('line fact-line','линия факта'),
  cap>0?swatch('line fund',weeks?'фонд недели':'фонд смены'):'',war?swatch('war','гарантия в плане'):'',office?swatch('office','офис и совещания'):'',
  ot?swatch('ot','сверхурочные'):'',excess?swatch('excess','сверх фонда'):'',pending?swatch('pg-plan-pending','не принято'):''].join('');
 const toggle=weeks==null?'':`<span class="summary-view-switch pg-b-order pg-b-scale" role="group" aria-label="Шаг хронологии">`+
  [['days','Дни'],['weeks','Недели']].map(([value,text])=>{const on=(value==='weeks')===!!weeks;
   return `<button type="button" data-pw="stats-chrono" data-value="${value}" aria-pressed="${on}" class="${on?'on':''}">${text}</button>`;}).join('')+'</span>';
 const sub=[period,workDays?workDays+' '+plural(workDays,'рабочий день','рабочих дня','рабочих дней'):'',weeks?'чел·ч в неделю':'чел·ч в день'].filter(Boolean).join(' · ');
 return `<div class="pg-ring-card pg-b-card pg-b-wide pg-b-chrono-card" data-stat-bullet="chrono">
  <div class="pg-b-mhead"><div class="pg-b-mtitle"><b>Хронология загрузки</b><span class="pg-b-sub">${esc(sub)}</span></div>${toggle}</div>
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
 const accepted=waiting?' · принято '+pct0(Math.max(0,plan-pending.total),plan):'';
 // Статус — плашкой в шапке, пояснение — справа в подвале карточки.
 let status,tone='none',note;
 if(!hasFact){
  status=hasPlan?'Нет факта':'Нет данных';
  note=waiting?'Принято '+pct0(Math.max(0,plan-pending.total),plan)+' плана':hasPlan?'Ожидает подтверждения факта':'Нет данных за период';
 }else if(!complete){
  tone='part';status='Частично'+accepted;
  note=hasPlan&&plan>0?'Измерено '+pct0(fact,plan)+' плана':'Факт неполный';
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
 const parts=(segs,value,side)=>{
  const label=side==='plan'?'План':complete?'Факт':'Измерено';
  return (segs||[{v:value,label:label+' '+fmt(value,dec)+' '+unit}]).map(s=>({
   ...s,cls:s.kind==='road'||s.kind==='wait'?'trip-'+s.kind:(s.kind==='war'?'war':'paid')+'-'+side
  }));
 };
 const graph=plot({title,plan,fact,complete,unit,dec,tone,warFirst,pending,deltaText:signed(diff,dec),
  planSegs:parts(planSegs,plan,'plan'),factSegs:parts(factSegs,fact,complete?'fact':'part')});
 const legHtml=legend?.length?'<div class="pg-chrono-leg pg-b-mleg">'+legend.map(x=>swatch(x.cls,x.label)).join('')+'</div>':'';
 const [name,hint]=title.includes(' (')?[title.split(' (')[0],title.slice(title.indexOf(' (')+2).replace(/\)$/,'')]:[title,''];
 return `<div class="pg-ring-card pg-b-card${wide?' pg-b-wide':''}" data-stat-bullet="${esc(key)}">
  <div class="pg-b-mhead">
   <div class="pg-b-mtitle"><b title="${esc(title)}">${esc(name)}</b>${hint?`<span class="pg-b-hint">${esc(hint)}</span>`:''}</div>
   <span class="pg-b-status ${tone}">${esc(status)}</span>
  </div>
  ${graph}
  <div class="pg-b-foot"><span class="pg-b-fsub">${esc(sub)}</span><span class="pg-b-note">${esc(bottomNote??note)}</span></div>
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
