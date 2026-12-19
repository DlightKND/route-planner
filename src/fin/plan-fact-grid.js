// Единая таблица план-факта: группы «Приход · Расход · Результат», в каждой
// «План · Факт · ±», строки собраны в дерево. Один рендер для задания,
// заявки, выезда и статистики периода. Суммы приходят в копейках.
import {isOpen} from '../ui/branch-state.js';
import {esc} from './plan-fact-ui.js';

const whole=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:0});
const cents2=new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
// В таблицах — целые гривны, копейки только в карточках «Как посчитано».
export const rub=c=>c==null?'—':(Math.round(c/100)<0?'−':'')+whole.format(Math.abs(Math.round(c/100)));
export const kop=c=>c==null?'—':(c<0?'−':'')+cents2.format(Math.abs(c)/100);
// Подпись к плану, который ещё не принят: «+21 300 ждёт» — добавка к плану принятой части.
const ACC_NOTE='ждёт';
const signedRub=c=>{const r=Math.round(c/100);return r===0?'0':(r>0?'+':'−')+whole.format(Math.abs(r));};
const pct=(d,base)=>{
 if(!d||!base||Math.round(d/100)===0)return '';
 const p=Math.round(d/Math.abs(base)*1000)/10;
 return p?(p>0?'+':'−')+String(Math.abs(p)).replace('.',',')+'%':'';
};

export const CHIPS={
 none:['Нет факта',''],wait:['Ждёт сверки','wait'],part:['Частично','part'],
 ok:['Принят','ok'],rest:['В остатке','rest'],closed:['Закрыто','ok']
};
export const chip=(k,text)=>{const [t,c]=CHIPS[k]||[k,''];return `<span class="pg-chip ${c}">${esc(text||t)}</span>`;};
const TAGS={cost:['на нас','cost'],inc:['клиенту','inc']};

const SIDES=['inc','cost'];
const shows=(n,s)=>n.show!=='none'&&(!n.show||n.show==='both'||n.show===SIDES[s]);

// Разница считается только по принятой части. Полный факт строки —
// главный источник; частичный складывается из потомков с фактом.
function settle(n){
 const all=n.kids||[];
 all.forEach(settle);
 // Пока потомки не загружены, верим итогу самой строки.
 const kids=all.some(k=>k.unknown)?[]:all.filter(k=>!k.neutral);
 const states=kids.map(k=>k.state);
 const mixed=states.length>0&&!states.every(x=>x==='all')&&!states.every(x=>x==='none');
 const partial=!!n.partial||mixed;
 const has=[0,1].some(s=>shows(n,s)&&n.v?.[s*2+1]!=null);
 n.g=[0,1].map(s=>{
  if(!shows(n,s)||n.neutral)return null;
  const p=n.v?.[s*2],f=n.v?.[s*2+1];
  if(!partial)return f==null||p==null?null:{d:f-p,acc:p};
  // Нет факта в строке — нет и разницы: иначе ± зависел бы от того, какие
  // ветки уже раскрыты, и включал бы суммы, которых нет в столбце «Факт».
  if(f==null)return null;
  const parts=kids.filter(k=>shows(k,s)&&k.g[s]);
  return parts.length?{d:parts.reduce((a,k)=>a+k.g[s].d,0),acc:parts.reduce((a,k)=>a+k.g[s].acc,0)}:null;
 });
 n.state=n.neutral?'skip':!partial?(has?'all':'none'):(has||states.some(x=>x!=='none')?'some':'none');
 // Перерасход: расход выше плана хотя бы на гривну или факт ушёл в минус.
 const over=!n.neutral&&n.g[1]&&Math.round(n.g[1].d/100)>0;
 const loss=!n.neutral&&!partial&&shows(n,0)&&shows(n,1)&&n.v?.[1]!=null&&n.v?.[3]!=null&&Math.round((n.v[1]-n.v[3])/100)<0;
 n.hot=!!(over||loss);
}

// Ключи веток, которые нужно раскрыть, чтобы увидеть все строки
// с перерасходом: сами такие строки и путь к ним от корня.
export function hotKeys(root){
 const keys=new Set();
 (function walk(n,path,depth){
  const here=n.key?[...path,n.key]:path;
  if(n.hot&&depth){
   path.forEach(k=>keys.add(k));
   if(n.key&&((n.kids&&n.kids.length)||n.card))keys.add(n.key);
  }
  (n.kids||[]).forEach(k=>walk(k,here,depth+1));
 })(root,[],0);
 return [...keys];
}
// Есть ли перерасход в дереве вообще (корень тоже считается).
export const hasHot=root=>{let found=false;(function walk(n){if(n.hot)found=true;(n.kids||[]).forEach(walk);})(root);return found;};

function cells(n){
 const both=shows(n,0)&&shows(n,1);
 const groups=[0,1,2].map(i=>{
  if(i<2){
   if(!shows(n,i))return null;
   return {p:n.v?.[i*2]??null,f:n.v?.[i*2+1]??null,g:n.g[i],kind:SIDES[i]};
  }
  if(!both)return null;
  const [a,b]=n.g,v=n.v||[];
  const p=v[0]==null||v[2]==null?null:v[0]-v[2];
  const f=v[1]==null&&v[3]==null?null:(v[1]??0)-(v[3]??0);
  return {p,f,g:a&&b?{d:a.d-b.d,acc:a.acc-b.acc}:null,kind:'res'};
 });
 return groups.map((x,i)=>{
  const label=['Приход','Расход','Результат'][i];
  if(!x)return `<div class="pg-g g${i} empty" aria-hidden="true"><span class="pg-gl">${label}</span><span></span><span></span><span></span></div>`;
  const known=x.g!=null;
  const good=known&&(x.kind==='cost'?x.g.d<0:x.g.d>0);
  const tone=!known||Math.round(x.g.d/100)===0?'still':good?'good':'bad';
  const share=known?pct(x.g.d,x.g.acc):'';
  // «Частично»: в столбце «План» — план принятой части (от него считаются ± и процент),
  // ниже — сколько плана ещё осталось принять. Строка сходится: факт − план = ±.
  const accepted=known&&x.p!=null&&Math.round(x.g.acc/100)!==Math.round(x.p/100);
  const plan=accepted?x.g.acc:x.p,rest=accepted?x.p-x.g.acc:null;
  const said=accepted?`план принятой части ${rub(plan)}, осталось принять ${rub(rest)}, весь план ${rub(x.p)}`:`план ${rub(plan)}`;
  return `<div class="pg-g g${i}"><span class="pg-gl">${label}</span>`+
   `<span class="pg-p" aria-label="${label}, ${said}">${rub(plan)}${accepted?`<small class="pg-acc"><span>${signedRub(rest).replace(/\u00a0/g,'\u202f')}</span> ${ACC_NOTE}</small>`:''}</span>`+
   `<span class="pg-f${x.f==null?' empty':''}" aria-label="${label}, факт ${rub(x.f)}">${rub(x.f)}</span>`+
   `<span class="pg-d ${tone}" aria-label="${label}, разница ${known?signedRub(x.g.d):'нет'}">${known?signedRub(x.g.d):'—'}${share?'<small>'+share+'</small>':''}</span></div>`;
 }).join('');
}

// Видимые строки — корень и потомки раскрытых веток.
function flatten(root,branches){
 const out=[];
 (function walk(n,depth){
  n.depth=depth;n.open=!n.key||isOpen(branches,n.key);
  out.push(n);
  if(n.open)(n.kids||[]).forEach(k=>walk(k,depth+1));
 })(root,0);
 return out;
}

function rails(rows,i){
 const r=rows[i],out=[];
 for(let k=0;k<r.depth;k++){
  const own=k===r.depth-1;
  let more=false;
  for(let j=i+1;j<rows.length;j++){
   if(rows[j].depth<=k)break;
   if(rows[j].depth===k+1){more=true;break}
  }
  if(own){
   out.push(`<i class="pg-rail own${more?' more':''}" style="--k:${k}"></i><i class="pg-elbow" style="--k:${k}"></i>`);
  }else if(more)out.push(`<i class="pg-rail" style="--k:${k}"></i>`);
 }
 return out.join('');
}

const treeToggle=key=>`data-tree="${esc(key)}"`;
function name(n,toggle=treeToggle){
 const expandable=n.key&&((n.kids&&n.kids.length)||n.card);
 const arrow=`<i class="pg-chev${n.open?' down':''}" aria-hidden="true"></i>`;
 const tag=n.tag?`<span class="pg-tag ${TAGS[n.tag][1]}">${TAGS[n.tag][0]}</span>`:'';
 const chips=(n.chips||[]).map(c=>c.startsWith('<')?c:chip(c)).join('')+
  (n.state==='some'&&n.kids?.length&&!(n.chips||[]).some(c=>c==='part'||c==='wait'||c==='none')?chip('part'):'');
 const attrs=n.attrs||'';
 let head;
 if(n.link){
  head=(expandable?`<button type="button" class="pg-tg icon" ${toggle(n.key)} aria-expanded="${n.open}" aria-label="${n.open?'Свернуть':'Развернуть'}: ${esc(n.plain||'')}" ${attrs}>${arrow}</button>`:'<span class="pg-tg icon">'+arrow.replace('pg-chev','pg-chev none')+'</span>')+n.link;
 }else if(expandable){
  head=`<button type="button" class="pg-tg" ${toggle(n.key)} aria-expanded="${n.open}" ${attrs}>${arrow}<span class="pg-t" title="${n.plain?esc(n.plain):String(n.label).replace(/<[^>]+>/g,'')}">${n.label}</span></button>`;
 }else head=`<span class="pg-tg"${attrs?' '+attrs:''}>${arrow.replace('pg-chev','pg-chev none')}<span class="pg-t">${n.label}</span></span>`;
 return `<div class="pg-name"><div class="pg-line">${head}${tag}${chips}${n.extra||''}</div>${n.sub?`<span class="pg-sub">${n.sub}</span>`:''}</div>`;
}

export function gridTable(root,{branches,title,note='',hunt=false}){
 settle(root);
 const rows=flatten(root,branches);
 const head=`<div class="pg-head"><h3 class="pg-ht">${esc(title)}</h3><span class="pg-gh g0" aria-hidden="true">Приход</span><span class="pg-gh g1" aria-hidden="true">Расход</span><span class="pg-gh g2" aria-hidden="true">Результат</span></div>`+
  `<div class="pg-keys" aria-hidden="true"><span></span>${[0,1,2].map(i=>`<span class="pg-g g${i}"><span class="pg-gl"></span><span>План</span><span>Факт</span><span>±</span></span>`).join('')}</div>`;
 const body=rows.map((n,i)=>`<div class="pg-row lv${Math.min(n.depth,9)}${n.depth===0?' root':''}${n.cls?' '+n.cls:''}${hunt&&n.hot&&n.depth?' hot':''}" style="--lv:${n.depth}"${n.pending?` data-pf-pending="${esc(n.pending)}"`:''}>`+
   rails(rows,i)+name(n)+cells(n)+(n.card&&n.open?n.card():'')+'</div>').join('');
 return `<div class="pg-table" role="group" aria-label="${esc(title)}">${head}${body}</div>${note}`;
}

// Таблица одного показателя на строку (часы, пробег, загрузка): то же дерево,
// одна группа «План · Факт · ±». Значения ячеек готовит вызывающий код.
export function measureTable(root,{branches,title,toggle}){
 const rows=flatten(root,branches);
 const cell=n=>{
  const m=n.m||{};
  return `<div class="pg-g g2"><span class="pg-gl"></span><span class="pg-p">${m.p??''}</span>`+
   `<span class="pg-f${m.f==='—'?' empty':''}">${m.f??''}</span><span class="pg-d ${m.tone||'still'}">${m.pct&&m.d==='—'?'':m.d??''}${m.pct?'<small>'+m.pct+'</small>':''}</span></div>`;
 };
 const head=`<div class="pg-keys" aria-hidden="true"><span class="pg-ht">${esc(title)}</span><span class="pg-g g2"><span class="pg-gl"></span><span>План</span><span>Факт</span><span>±</span></span></div>`;
 // «Из них по гарантии» — строка-пояснение под показателем, видна и в свёрнутом виде.
 const war=n=>n.war?`<div class="pg-row war" style="--lv:${n.depth}"><div class="pg-name"><div class="pg-line"><span class="pg-tg"><i class="pg-war-elbow" aria-hidden="true"></i><span class="pg-t">${esc(n.war.label)}</span></span>${(n.war.chips||[]).map(c=>chip(c)).join('')}</div>${n.war.sub?`<span class="pg-sub">${n.war.sub}</span>`:''}</div>${cell({m:n.war.m})}</div>`:'';
 const body=rows.slice(1).map((n,i)=>`<div class="pg-row lv${Math.min(n.depth,9)}${n.cls?' '+n.cls:''}" style="--lv:${n.depth-1}">`+
   rails(rows.slice(1).map(r=>({depth:r.depth-1})),i)+name(n,toggle)+cell(n)+(n.card&&n.open?n.card():'')+'</div>'+war(n)).join('');
 return `<div class="pg-table pg-one" role="group" aria-label="${esc(title)}">${head}${body}</div>`;
}

// Карточка «Как посчитано»: план и факт рядом, при необходимости — путь.
export function calcCard({title='Как посчитано',tag='',virt=false,route='',plan=[],fact=[],foot=''}){
 const col=(name,lines)=>`<div><small>${name}</small>${lines.length?lines.map(l=>`<span>${l}</span>`).join(''):'<span class="dim">Нет данных</span>'}</div>`;
 return `<div class="pg-card${virt?' virt':''}"><div class="pg-card-h"><b>${esc(title)}</b>${tag?`<span class="pg-card-tag">${esc(tag)}</span>`:''}</div>`+
  route+`<div class="pg-card-cols">${col('План',plan)}${col('Факт',fact)}</div>${foot?`<div class="pg-card-foot">${foot}</div>`:''}</div>`;
}

// Путь в карточке: точки и отрезки. Реальный путь машины — сплошной,
// виртуальный круг для счёта клиенту — пунктир.
export function routeLine(points,{virt=false}={}){
 return `<div class="pg-route${virt?' virt':''}">`+points.map((p,i)=>
  (i?`<span class="pg-leg">${p.leg?esc(p.leg):''}</span>`:'')+`<span class="pg-pt${p.mark?' mark':p.obj?' obj':''}">${esc(p.name)}</span>`).join('')+'</div>';
}

// Таблица физических показателей (часы, пробег) — те же колонки «План · Факт · ±».
export function volumeTable(title,rows){
 return `<div class="pg-vol" role="group" aria-label="${esc(title)}"><div class="pg-vol-row pg-vol-head"><span>${esc(title)}</span><span>План</span><span>Факт</span><span>±</span></div>`+
  rows.map(r=>`<div class="pg-vol-row${r.war?' war':''}"><span>${r.war?'<i class="pg-war-elbow" aria-hidden="true"></i>':''}${esc(r.label)}${r.unit?'<small>'+esc(r.unit)+'</small>':''}</span><span>${r.plan}</span><b class="${r.fact==='—'||r.fact==='…'?'empty':''}">${r.fact}</b><span class="${r.tone||''}">${r.share&&r.diff==='—'?'':r.diff}${r.share?'<small class="pg-war-share">'+esc(r.share)+'</small>':''}</span></div>`).join('')+'</div>';
}

// Доля гарантии кольцами: в карточке план и факт, пояснение — справа от кольца.
// segs — дуги в долях круга по порядку (гарантия, затем прочее), остаток — подложка.
const RING_R=50,RING_C=2*Math.PI*RING_R;
const ringSvg=({segs=[],center='',sub='',empty=false,base='paid'})=>{
 if(empty)return `<svg class="pg-ring empty" viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="${RING_R}"/><text x="60" y="67">—</text></svg>`;
 let off=0;
 const arcs=segs.filter(x=>x.v>0).map(x=>{const len=Math.min(x.v,1-off)*RING_C,arc=`<circle class="${x.cls}" cx="60" cy="60" r="${RING_R}" stroke-dasharray="${len.toFixed(1)} ${RING_C.toFixed(1)}" stroke-dashoffset="${(-off*RING_C).toFixed(1)}" transform="rotate(-90 60 60)"/>`;off=Math.min(1,off+x.v);return arc;}).join('');
 return `<svg class="pg-ring" viewBox="0 0 120 120" aria-hidden="true"><circle class="${base}" cx="60" cy="60" r="${RING_R}"/>${arcs}`+
  `<text x="60" y="${sub?60:68}">${esc(center)}</text>${sub?`<text class="sub" x="60" y="76">${esc(sub)}</text>`:''}</svg>`;
};
const num1=x=>String(Math.round(x*100)/100).replace('.',',');
const hrs=x=>String(Math.round(x*10)/10).replace('.',',');
const pct0=x=>Math.round(x*100)+'%';
const ringItem=(label,svg,lines,aria)=>`<div class="pg-ring-item" role="img" aria-label="${esc(label)}: ${esc(aria)}">${svg}<span><b>${esc(label)}</b>${lines.map(l=>`<small>${esc(l)}</small>`).join('')}</span></div>`;
const swatch=(cls,label)=>`<span><i class="${cls}"></i>${esc(label)}</span>`;
// items: {title,unit,plan:[гарантия,всего],fact:[…]|null,factNote?}. extra — карточка загрузки
// на всю ширину второй строки (loadCard).
export function warrantyRings(items,extra=''){
 if(!items.length&&!extra)return '';
 const share=(label,pair,unit,note)=>{
  if(!pair)return ringItem(label,ringSvg({empty:true}),['факта ещё нет'],'нет данных');
  const p=pair[1]?pair[0]/pair[1]:0,text=num1(pair[0])+' из '+num1(pair[1])+' '+unit;
  return ringItem(label,ringSvg({segs:[{cls:'war',v:p}],center:pct0(p)}),['гарантия '+num1(pair[0])+' '+unit,'из '+num1(pair[1])+' '+unit,...(note?[note]:[])],'гарантия '+pct0(p)+', '+text);
 };
 const key=x=>`<div class="pg-ring-key"><b>${esc(x.title)}</b><span class="pg-ring-leg">${swatch('war','гарантия')}${swatch('','платные')}</span></div>`;
 const cards=items.map(x=>`<div class="pg-ring-card">${key(x)}<div class="pg-ring-pair">${share('План',x.plan,x.unit)}${share('Факт',x.fact,x.unit,x.fact&&x.factNote)}</div></div>`).join('');
 return `<div class="pg-rings">${cards?`<div class="pg-rings-row">${cards}</div>`:''}${extra}</div>`;
}

// Карточка «Загрузка»: кольца плана и факта друг под другом (кольцо целиком — фонд),
// справа — хронология по дням. war — гарантийные часы {plan,fact} или null, если гарантия не показывается.
export function loadCard({cap,plan,fact,complete,war=null,chart='',period='',warLoading=false,over=0}){
 const ring=(label,hours,warHours,full)=>{
  const all=cap?hours/cap:0;
  if(!full)return ringItem(label,ringSvg({empty:true}),fact==null?['факта ещё нет']:['факт неполный','измерено '+hrs(fact)+' ч','из плана '+hrs(plan)+' ч'],fact==null?'нет данных':'факт неполный, измерено '+hrs(fact)+' ч');
  if(warHours==null){
   const lines=[hrs(hours)+' из '+hrs(cap)+' ч фонда',...(warLoading?['гарантия: загружаем…']:[])];
   return ringItem(label,ringSvg({segs:[{cls:'paid',v:all}],center:pct0(all),sub:'фонда',base:'free'}),lines,'загрузка '+pct0(all)+' фонда, '+lines[0]);
  }
  // В кольце крупно — загрузка, под ней — гарантия; обе в % фонда. Справа — доля гарантии в загрузке.
  const abs=cap?warHours/cap:0,rel=hours?warHours/hours:0;
  return ringItem(label,ringSvg({segs:[{cls:'war',v:abs},{cls:'paid',v:Math.max(0,all-abs)}],center:pct0(all),sub:'гарантия '+pct0(abs),base:'free'}),
   ['гарантия — '+pct0(rel)+' загрузки',hrs(warHours)+' из '+hrs(hours)+' ч','фонд '+hrs(cap)+' ч'],
   'загрузка '+pct0(all)+' фонда, гарантия '+pct0(abs)+' фонда, '+pct0(rel)+' загрузки, '+hrs(warHours)+' из '+hrs(hours)+' ч');
 };
 const head=`<div class="pg-ring-key"><b>Загрузка</b><span class="pg-load-sum">фонд ${hrs(cap)} ч · план ${hrs(plan)} ч · измерено ${fact==null?'—':hrs(fact)} ч${over>0?' · сверх номинала '+hrs(over)+' ч':''}${complete?'':' · факт неполный'}</span></div>`;
 const rings=`<div class="pg-load-rings">${ring('План',plan,war?.plan??null,true)}<i class="pg-load-hr" aria-hidden="true"></i>${ring('Факт',fact??0,war?.fact??null,complete&&fact!=null)}</div>`;
 const legend=`<div class="pg-chrono-leg">${war?swatch('war','гарантия'):''}${swatch('',war?'прочая загрузка':'загрузка')}${swatch('free','свободно')}${swatch('over','сверх номинала')}${swatch('line nominal','номинал смены')}${swatch('hatch','измерено')}${swatch('line','линия плана')}${swatch('line fact','линия факта')}</div>`;
 const right=chart?`<div class="pg-load-chart"><div class="pg-load-ch"><span><b>Хронология загрузки</b> · ч в день</span><span>${esc(period)}</span></div>${chart}${legend}</div>`:'';
 return `<div class="pg-ring-card pg-load">${head}<div class="pg-load-body">${rings}${right?'<i class="pg-load-vr" aria-hidden="true"></i>'+right:''}</div></div>`;
}
