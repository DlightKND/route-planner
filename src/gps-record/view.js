import {kyivDate} from '../core/gps-edit.js';
import {durationText,stayParts,acceptedMinutes} from '../fin/gps-review.js';
import {finEsc as esc,finMoneySummary,finDecimal} from '../fin/format.js';
import {plural,taskName,taskNo} from './model.js';
import {gpsCode} from '../entity-codes.js';

// Разметка GPS-записи: шапка страницы и решения, «Что попадёт в расчёт», «Разбор
// по дням» (график и список), панели стоянки, участка дороги и выезда, окна
// приёмки и посещения без GPS. Только HTML: состояние и запросы — в page.js.

const NB='\u00a0';
const clock=ts=>Number.isFinite(+ts)||Number.isFinite(Date.parse(ts))?kyivDate(ts).slice(11,16):'—';
const clockS=ts=>Number.isFinite(+ts)||Number.isFinite(Date.parse(ts))?kyivDate(ts).slice(11,19):'—';
const dm=ts=>{const d=kyivDate(ts);return d.slice(8,10)+'.'+d.slice(5,7);};
const stamp=ts=>dm(ts)+' '+clock(ts);
const WEEKDAY=['Вс','Пн','Вт','Ср','Чт','Пт','Сб'];
const weekday=ts=>{const d=kyivDate(ts).slice(0,10);return WEEKDAY[new Date(d+'T12:00:00Z').getUTCDay()]+' '+dm(ts);};
const dur=m=>durationText(m).replace(/ /g,NB);
const num=(v,d=2)=>finDecimal(v,d);
const km=v=>v==null||!Number.isFinite(Number(v))?'—':num(v,1)+NB+'км';
const signed=m=>m==null?'—':(m>0?'+':m<0?'−':'')+dur(Math.abs(m));
const ICON={ok:'✓',need:'!',bad:'×',neutral:'i'};
const STATE={accepted:'в учёте',proposed:'предложено',zero:'0 ч',open:'нужно решение',ignored:'не учитывается'};
const TASK_STATE={calculated:['Рассчитано',''],accepted:['Принято','is-ok'],zero:['! Подтвердите','is-warn'],confirmed:['Без часов',''],open:['Ждёт решения','is-warn']};

function button(key,label,{primary=false,secondary=false,disabled=false,busy=false}={}){
 return `<button type="button" class="btn${primary&&!secondary?' amber':''}" data-gr-primary="${esc(key)}"${disabled||busy?' disabled':''}>${esc(busy?'Подождите…':label)}</button>`;
}

export function headHTML({head,calc,recs=[],recsOpen=false,notice='',noticeAlert=false,editable=true,busy=false,canConfirm=true,secondary=[]}){
 const tone=head.tone||'neutral';
 const zero=canConfirm?[...calc.zero,...calc.confirmed]:[];
 const confirm=zero.map(t=>`<div class="gr-confirm${t.state==='confirmed'?' is-on':''}">
   <p><b>${esc(taskName(t.task))}</b> — ${t.state==='confirmed'?'без часов.':'времени по GPS нет.'}</p>
   <label class="gr-check"><input type="checkbox" data-gr-zero="${esc(t.id)}"${t.state==='confirmed'?' checked':''}${editable?'':' disabled'}> Работ не было — принять без часов</label>
  </div>`).join('');
 const recList=recsOpen&&recs.length?`<ol class="gr-recs" aria-label="Рекомендации">${recs.map((r,i)=>`<li class="gr-rec">
   <span class="gr-rec-n" aria-hidden="true">${i+1}</span>
   <div class="gr-rec-text"><b>${esc(r.title)}</b><small>${esc(r.text)}</small></div>
   <div class="gr-rec-acts"><button type="button" class="btn sm" data-gr-rec-open="${esc(r.stayId)}">Открыть стоянку</button>
   <button type="button" class="btn ghost sm" data-gr-rec-hide="${esc(r.key)}">Скрыть</button></div></li>`).join('')}</ol>`:'';
 const recToggle=recs.length?`<button type="button" class="btn sm gr-recs-toggle" data-gr-recs-toggle aria-expanded="${recsOpen}">${recsOpen?'Скрыть':'Показать'} рекомендации <span class="gr-count">${recs.length}</span></button>`:'';
 const t=calc.total;
 const total=`<div class="gr-total"><span>В учёт · время на объектах</span><b>${esc(dur(t.minutes))}</b>
   <small>${esc(num(t.personHours))} чел·ч${t.crew?` · ${t.crew} чел. в экипаже`:''}</small></div>`;
 const p=head.primary;
 const cta=(p?button(p.key,p.label,{primary:true,secondary:p.secondary,busy}):'')+
  secondary.map(a=>`<button type="button" class="btn" data-gr-primary="${esc(a.key)}"${busy?' disabled':''}>${esc(a.label)}</button>`).join('');
 return `<div class="gr-head-main">
   <div class="gr-status is-${tone}" data-gr-banner>
    <span class="gr-status-icon" aria-hidden="true">${ICON[tone]}</span>
    <div class="gr-status-body"><h2>${esc(head.title)}</h2>${head.text?`<p>${esc(head.text)}</p>`:''}
    ${notice?`<p class="gr-notice" role="${noticeAlert?'alert':'status'}">${esc(notice)}</p>`:''}</div>
   </div>
   ${confirm}${recToggle?`<div class="gr-recs-bar">${recToggle}</div>`:''}${recList}
  </div>
  ${total}
  <div class="gr-cta" data-gr-cta>${cta}${head.reason?`<small class="gr-reason">${esc(head.reason)}</small>`:''}</div>`;
}

function chip(c){
 return `<button type="button" class="gr-chip is-${c.state}" data-gr-stay="${esc(c.id)}" aria-label="Стоянка ${c.n}, ${esc(STATE[c.state]||'')}">
  <span class="gr-n is-${c.state}">${c.n}</span>${c.state==='open'?'решить':c.state==='zero'?'0 ч':esc(dur(c.minutes))}${c.state==='proposed'?' · предложено':''}</button>`;
}

export function calcHTML({calc,review,preview,amounts,quality,currency='грн',line=0,money=true,canEdit=false}){
 const plan=calc.total.plan!=null;
 const rows=calc.tasks.map(t=>{
  const [label,cls]=TASK_STATE[t.state]||['',''];
  return `<tr data-gr-task="${esc(t.id)}">
   <th scope="row"><b>${esc(taskNo(t.task)||'Задание')}</b>${t.task.title?` · ${esc(t.task.title)}`:''}</th>
   ${plan?`<td class="gr-num">${t.plan==null?'—':esc(dur(t.plan*60))}</td>`:''}
   <td class="gr-num"><b>${esc(dur(t.minutes))}</b></td>
   ${plan?`<td class="gr-num">${esc(signed(t.diff))}</td>`:''}
   <td class="gr-num">${t.recovered?esc(dur(t.recovered)):'0'}</td>
   <td class="gr-num">${esc(num(t.personHours))}</td>
   <td class="gr-chips">${t.chips.length?t.chips.map(chip).join(''):'<span class="gr-dim">нет стоянок</span>'}</td>
   <td><span class="gr-badge ${cls}">${esc(label)}</span></td></tr>`;
 }).join('');
 const T=calc.total;
 const cards=calc.tasks.map(t=>{
  const [label,cls]=TASK_STATE[t.state]||['',''];
  return `<li class="gr-task-card"><div><b>${esc(taskNo(t.task)||'Задание')}</b> <span class="gr-dim">${esc(t.task.title||'')}</span></div>
   <b class="gr-num">${esc(dur(t.minutes))}</b>
   <small>${plan&&t.plan!=null?'план '+esc(dur(t.plan*60))+' · ':''}${esc(num(t.personHours))} чел·ч</small><span class="gr-badge ${cls}">${esc(label)}</span>
   ${t.chips.length?`<div class="gr-task-chips">${t.chips.map(chip).join('')}</div>`:''}</li>`;
 }).join('')+(calc.openChips.length?`<li class="gr-task-card"><b>Ждут решения</b><span class="gr-badge is-warn">Нужно решение</span>
   <div class="gr-task-chips">${calc.openChips.map(chip).join('')}</div></li>`:'');
 const p=preview;
 // Пробег выезда — как его запишет приёмка; трек — если с ним расходится (одометр, правка).
 const factKm=p?.fact_km??review?.trip?.fact_km??amounts?.total;
 const restored=amounts?.restored||0,total=Number(factKm)||amounts?.total||0;
 const trackDiffers=amounts?.total!=null&&factKm!=null&&Math.abs(Number(factKm)-Number(amounts.total))>.05;
 const qualityNote=quality?`${quality.accepted} из ${quality.accepted+quality.rejected} точек${quality.coverage==null?'':' · охват '+Math.round(quality.coverage*100)+'%'}`:'';
 const period=p?.period;
 const from=period?.started_at||review?.trip?.started_at,to=period?.returned_at||review?.trip?.finished_at;
 const source=period?.source==='manual'?'возврат — вручную':period?.source==='gps'?'возврат — по въезду в зону базы':'';
 const cost=p?.fact_cost;
 const edit=canEdit?key=>`<button type="button" class="gr-row-link gr-fact-edit" data-gr-trip="${key}">Изменить</button>`:()=>'';
 const fact=(label,value,sub='',key='')=>`<div class="gr-fact"><dt>${label}</dt><dd>${value}</dd>${sub?`<small>${sub}</small>`:''}${key?edit(key):''}</div>`;
 const facts=[
  fact('Пробег',esc(km(factKm)),[restored?`достроено ${esc(km(restored))} (${Math.round(restored/Math.max(total,1e-9)*100)}${NB}%)`:'',
   line?`по прямой ${esc(km(line))}`:'',review?.trip?.fact_km_source==='odometer'?'по одометру':'',trackDiffers?`по треку ${esc(km(amounts.total))}`:'',esc(qualityNote)].filter(Boolean).join(' · '),'mileage'),
  fact('Даты',from?esc(stamp(from)+' – '+(to?stamp(to):'…')):'—',esc(source),'return'),
  fact('Дни · ночи',p?esc(`${p.fact_days??'—'} · ${p.fact_nights??p.default_nights??'—'}`):'—',p?.people_count?esc(p.people_count+' чел.'):'','nights'),
  ...(money?[fact('Расход',cost?esc(finMoneySummary(cost.total,currency)):'—',cost?esc(`км ${finMoneySummary(cost.km,'')} · суточные ${finMoneySummary(cost.per_diem,'')} · жильё ${finMoneySummary(cost.lodging,'')}`):''),
  fact('Приход по плану',p?.plan_income!=null?esc(finMoneySummary(p.plan_income,currency)):'—',p?.cost_exceeds_income?'расход выше прихода':'','income')]:[])
 ].join('');
 return `<header class="gr-section-head"><h2>Что попадёт в расчёт</h2><span>${review?.settled?'так записано при приёмке':'так будет записано при приёмке'}</span></header>
  ${calc.tasks.length?`<div class="gr-table-wrap"><table class="gr-table">
   <thead><tr><th scope="col">Задание</th>${plan?'<th scope="col" class="gr-num">План</th>':''}<th scope="col" class="gr-num">В учёт</th>${plan?'<th scope="col" class="gr-num">Разница</th>':''}
    <th scope="col" class="gr-num">Достроено</th><th scope="col" class="gr-num">Чел·ч</th><th scope="col">Стоянки в задании</th><th scope="col">Статус</th></tr></thead>
   <tbody>${rows}${calc.openChips.length?`<tr class="gr-open-row"><th scope="row"><b>Ждут решения</b></th>${plan?'<td></td>':''}<td></td>${plan?'<td></td>':''}<td></td><td></td>
    <td class="gr-chips">${calc.openChips.map(chip).join('')}</td><td><span class="gr-badge is-warn">Нужно решение</span></td></tr>`:''}</tbody>
   <tfoot><tr><th scope="row">Итого</th>${plan?`<td class="gr-num">${esc(dur(T.plan*60))}</td>`:''}<td class="gr-num"><b>${esc(dur(T.minutes))}</b></td>${plan?`<td class="gr-num">${esc(signed(T.diff))}</td>`:''}
    <td class="gr-num">${T.recovered?esc(dur(T.recovered)):'0'}</td><td class="gr-num">${esc(num(T.personHours))}</td>
    <td colspan="2" class="gr-dim">${calc.ignored.length?`ещё ${calc.ignored.length} ${plural(calc.ignored.length,'стоянка не учитывается','стоянки не учитываются','стоянок не учитываются')}`:''}</td></tr></tfoot>
  </table></div><ul class="gr-cards">${cards}</ul>`:'<p class="gr-empty">В выезде нет заданий — часы стоянок некуда записать.</p>'}
  <dl class="gr-facts" data-gr-facts>${facts}</dl>
  <p class="gr-rule"><b>Как считает система.</b> Стоянка у объекта заявки — целиком, вместе с достройкой. Без заявки — не учитывается. Решение менеджера важнее расчёта. Чел·ч — время на объекте × люди экипажа.</p>`;
}

function stayBlock(b,active){
 const label=b.night?`ночёвка · ${b.n}`:String(b.n);
 return `<button type="button" class="gr-stay is-${b.state}${b.night?' is-night':''}${active===b.id?' is-selected':''}" style="--x:${b.x}%;--w:${b.w}%"
  data-gr-stay="${esc(b.id)}" aria-pressed="${active===b.id}" aria-label="Стоянка ${b.n}, ${esc(clock(b.from))}–${esc(clock(b.to))}, ${esc(STATE[b.state]||'')}">
  ${b.pieces.map(p=>`<i class="gr-piece is-${p.kind}" style="--x:${p.x}%;--w:${p.w}%"></i>`).join('')}<span>${esc(label)}</span></button>`;
}
function taskBlock(b,active){
 return `<button type="button" class="gr-work is-${b.state}${active===b.id?' is-selected':''}" style="--x:${b.x}%;--w:${b.w}%" data-gr-stay="${esc(b.id)}"
  aria-label="Стоянка ${b.n}: ${esc(b.state==='open'?'нужно решение':b.state==='zero'?'0 ч':dur(b.minutes))}"><span>${b.n}${b.state==='open'?'':'<i> · '+esc(b.state==='zero'?'0 ч':dur(b.minutes))+'</i>'}</span></button>`;
}
function roadBlock(r,active){
 const tag=r.editable?'button':'span';
 const attrs=r.editable?` type="button" data-gr-road="${esc(r.id)}" aria-pressed="${active===r.id}" aria-label="${esc(r.label)}, ${esc(clock(r.from))}–${esc(clock(r.to))}, ${esc(km(r.km))}"`:` aria-hidden="true"`;
 return `<${tag} class="gr-road is-${r.kind}${r.pending?' is-pending':''}${active===r.id?' is-selected':''}" style="--x:${r.x}%;--w:${r.w}%"${attrs}></${tag}>`;
}

export function daysHTML({days,expanded,activeStay,activeRoad}){
 if(!days.length)return '<p class="gr-empty">Остановок и участков трека в этой записи пока нет.</p>';
 const strip=days.length<2?'':`<div class="gr-strip" role="group" aria-label="Дни выезда">${days.map(d=>`<button type="button" class="gr-strip-day${d.open?' is-open':''}" data-gr-day-toggle="${esc(d.key)}" aria-pressed="${expanded.has(d.key)}">${esc(d.label)}</button>`).join('')}</div>`;
 const body=days.map(d=>{
  const open=expanded.has(d.key);
  const rows=open?`<div class="gr-day-body" style="--gr-step:${Math.round(200/(d.hi-d.lo)*1000)/1000}%">
    <div class="gr-row gr-axis"><span class="gr-lab"></span><div class="gr-track">${d.ticks.map(t=>`<span style="--x:${t.x}%">${String(t.h%24).padStart(2,'0')}</span>`).join('')}</div></div>
    <div class="gr-row"><div class="gr-lab"><b>Стоянки</b><small>GPS и достройка</small></div><div class="gr-track gr-grid">${d.blocks.map(b=>stayBlock(b,activeStay)).join('')}</div></div>
    ${d.tasks.map(t=>`<div class="gr-row"><div class="gr-lab"><b>${esc(taskNo(t.task.task)||'Задание')}</b><small>${esc(t.task.task.title||'')}</small></div>
     <div class="gr-track gr-grid">${t.blocks.map(b=>taskBlock(b,activeStay)).join('')}</div></div>`).join('')}
    <div class="gr-row"><div class="gr-lab"><b>Дорога</b><small>${esc(d.roads.filter(r=>r.editable).length?d.roads.filter(r=>r.editable).length+' достр.':'по GPS')}</small></div>
     <div class="gr-track gr-grid">${d.roads.map(r=>roadBlock(r,activeRoad)).join('')}</div></div>
   </div>`:'';
  return `<section class="gr-day${open?' is-open':''}" data-gr-day="${esc(d.key)}">
   <button type="button" class="gr-day-head" data-gr-day-toggle="${esc(d.key)}" aria-expanded="${open}">
    <b>${esc(d.label)}</b><span class="gr-day-sum">${esc(d.summary)}</span>${d.open?'<span class="gr-badge is-warn">нужно решение</span>':''}<span class="gr-day-chev">${open?'Свернуть':'Развернуть'}</span>
   </button>${rows}</section>`;
 }).join('');
 return strip+body+legendHTML();
}

export function legendHTML(){
 const sw=(cls,label)=>`<span class="gr-key"><i class="${cls}" aria-hidden="true"></i>${label}</span>`;
 return `<div class="gr-legend"><div><b>Учёт</b>${sw('gr-sw is-accepted','в учёте')}${sw('gr-sw is-proposed','предложено системой')}${sw('gr-sw is-zero','в задании, 0 ч')}${sw('gr-sw is-open','нужно решение')}</div>
  <div><b>GPS</b>${sw('gr-sw is-gps','стоянка')}${sw('gr-sw is-rec','стоянка достроена')}${sw('gr-sw is-road','дорога')}${sw('gr-sw is-road-rest','дорога достроена')}${sw('gr-sw is-road-defer','отложена')}</div></div>`;
}

function panelHead({mark,title,dirty=false,nav=true,stepLabel=''}){
 return `<header class="gr-panel-head">${mark}<h3>${esc(title)}</h3>${dirty?'<span class="gr-unsaved">не сохранено</span>':''}<span class="gr-grow"></span>
  ${nav?`<button type="button" class="btn gr-icon" data-gr-step="-1" aria-label="Предыдущ${stepLabel}">‹</button><button type="button" class="btn gr-icon" data-gr-step="1" aria-label="Следующ${stepLabel}">›</button>`:''}
  ${nav?'<button type="button" class="btn gr-icon" data-gr-close aria-label="Закрыть">×</button>':''}</header>`;
}

// Место для карты записи: на компьютере выбранная стоянка или участок показывает карту в своей панели.
const MAP_SLOT='<div class="gr-panel-map" data-gr-panel-map hidden><div class="gr-panel-map-foot"><small>Пунктир — достроенная дорога.</small><button type="button" class="btn sm" data-gr-map-open>Открыть карту</button></div></div>';
const kv=pairs=>`<dl class="gr-kv">${pairs.filter(Boolean).map(([k,v])=>`<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`;

export function stayPanelHTML({stay,row,n,state,where='',decided,form='',impact=null,dirty=false,editing=false}){
 const parts=stayParts(row||{});
 const a=Date.parse(stay.stay_from),b=Date.parse(stay.stay_to);
 const length=Math.round((b-a)/60000);
 let gps;
 if(row?.manual)gps='Посещение добавлено вручную, без GPS.';
 else if(!parts.gps&&parts.recovery)gps=`Сигнала не было ${dur(parts.recovery)} — время достроено целиком.`;
 else if(parts.recovery)gps=`По GPS ${dur(parts.gps)}, достроено ${dur(parts.recovery)} на краях разрыва сигнала.`;
 else gps=`Всё время подтверждено GPS: ${dur(parts.gps)}.`;
 const imp=impact?.lines?.length?`<section class="gr-q gr-impact"><p class="gr-q-title">Как изменится расчёт</p>${impact.lines.map(l=>`<p>${esc(taskNo(l.task)||'Задание')}: <s>${esc(dur(l.before))}</s> → <b>${esc(dur(l.after))}</b></p>`).join('')}
  <small>Итог: ${esc(dur(impact.total.before))} → ${esc(dur(impact.total.after))}. Расход не меняется: он зависит от пробега, дней и ночей.</small></section>`:'';
 return `${panelHead({mark:`<span class="gr-n is-${state}" aria-hidden="true">${n}</span>`,title:'Стоянка '+n,dirty,nav:!editing,stepLabel:'ая стоянка'})}
  <div class="gr-panel-body">
   <div class="gr-panel-info">
    <div class="gr-panel-top"><b>${esc(weekday(a))} · <span class="gr-mono">${esc(clock(a))}–${esc(clock(b))}</span> · ${esc(dur(length))}</b>${where?`<small>${esc(where)}</small>`:''}</div>
    ${MAP_SLOT}
    <section class="gr-q"><p class="gr-q-title">Что записал GPS</p><p>${esc(gps)}</p></section>
    <section class="gr-q"><p class="gr-q-title">Как решили</p>${kv(decided)}</section>
   </div>
   ${form}${imp}
   <div data-gr-editor-host></div>
  </div>`;
}

const MODE={'':'расчётный, по дорогам',route:'исправлен вручную, по дорогам',reverse:'обратно тем же путём',manual:'пробег введён вручную',defer:'уточнить позже'};
export function roadPanelHTML({item,info,label,kind,pieces=[],legIndex,rate=null,currency='грн',canEdit=false,editing=false}){
 const km0=Number(item.km||0)+Number(item.lineKm||0);
 const top=`<div class="gr-panel-top"><b>${esc(weekday(item.start))} · <span class="gr-mono">${esc(clock(item.start))}–${esc(clock(item.end))}</span> · ${esc(km(km0))}</b><small>${esc(label)} · ${esc(item.title||'')}</small></div>`;
 const legs=pieces.length>1?`<div class="seg gr-legs" role="group" aria-label="Отрезки участка">${pieces.map((l,i)=>`<button type="button" class="btn ghost sm" data-gr-leg="${l.index}" aria-pressed="${l.index===legIndex}">${i+1} · ${esc(clock(l.s.fromTs))}–${esc(clock(l.s.toTs))}</button>`).join('')}</div>`:'';
 let body;
 if(!info){
  body=`<section class="gr-q"><p class="gr-q-title">Что записал GPS</p><p>${kind==='none'?'Сигнала не было, движение не подтверждено. Пробег за этот промежуток не считается.':`Путь записан GPS: ${esc(km(km0))}. Измеренный путь защищён от правки.`}</p></section>`;
 }else{
  const gap=info.gapTo-info.gapFrom;
  const check=info.risk?'нужна проверка: путь длиннее прямой вчетверо или скорость выше 110 км/ч':'в норме: не длиннее прямой вчетверо, скорость до 110 км/ч';
  const money=rate!=null&&info.km!=null?` · ${esc(finMoneySummary(info.km*rate,currency))} по ${esc(num(rate,2))} ${esc(currency)}/км`:'';
  body=`<section class="gr-q"><p class="gr-q-title">Что записал GPS</p>${kv([
    ['Сигнал пропал',`<span class="gr-mono">${esc(stamp(info.gapFrom))}</span>`],
    ['Сигнал появился',`<span class="gr-mono">${esc(clock(info.gapTo))}</span>, через ${esc(dur(gap/60000))}`],
    info.direct!=null&&['По прямой',esc(km(info.direct))]
   ])}</section>
   <section class="gr-q"><p class="gr-q-title">${info.mode?'Как исправлено':'Как достроено'}</p>${kv([
    ['Путь',esc(MODE[info.mode]??'расчётный')+(info.source?' · '+esc(info.source):'')],
    ['Время в пути',`${esc(dur(info.minutes))}${info.speed?` · ≈${esc(num(info.speed,0))}${NB}км/ч`:''}`],
    info.mode!=='defer'&&['Проверка',esc(check)]
   ])}</section>
   <section class="gr-q"><p class="gr-q-title">Сколько в пробег</p>${kv([['Сейчас',info.mode==='defer'?'не указан · блокирует приёмку':esc(km(info.km))+money]])}</section>`;
 }
 const acts=info?`<div class="gr-panel-acts"><button type="button" class="btn" data-gr-edit-road>${canEdit?'Изменить путь или пробег':'Подробнее'}</button></div>`:'';
 return `${panelHead({mark:`<span class="gr-road-mark is-${esc(kind)}" aria-hidden="true"></span>`,title:'Участок дороги',nav:!editing,stepLabel:'ий участок'})}
  <div class="gr-panel-body"><div class="gr-panel-info">${top}${MAP_SLOT}${legs}${body}${acts}</div><div data-gr-editor-host></div></div>`;
}

export function emptyPanelHTML(){
 return `<div class="gr-panel-empty"><p>Выберите стоянку или участок дороги на графике, в списке или на карте — подробности откроются здесь.</p></div>`;
}

// Шапка страницы: назад, крошки, очередь «К приёмке», номер, статус, выезд, меню.
export function topHTML({number,status,tone='neutral',meta='',trip=null,queue=null,menu=[]}){
 const q=queue&&queue.total?`<div class="grt-queue"><span>К приёмке: <b>${queue.index?queue.index+' из '+queue.total:queue.total}</b></span>
   <button type="button" class="btn gr-icon" data-gr-queue="-1" aria-label="Предыдущая запись к приёмке"${queue.prev?'':' disabled'}>‹</button>
   <button type="button" class="btn gr-icon" data-gr-queue="1" aria-label="Следующая запись к приёмке"${queue.next?'':' disabled'}>›</button></div>`:'';
 return `<div class="grt-row"><button type="button" class="btn gr-icon" data-ut-back aria-label="К журналу">←</button>
   <nav class="grt-crumbs" aria-label="Навигация"><a href="#/journal">Журнал GPS</a><span aria-hidden="true">·</span><span>${esc(queue?.label||'Запись')}</span></nav>${q}</div>
  <div class="grt-title"><h1>GPS-запись ${esc(number)}</h1><span class="gr-badge is-${esc(tone)}" data-gr-status>${esc(status)}</span>
   ${meta?`<p>${esc(meta)}</p>`:''}<span class="gr-grow"></span>
   ${trip?`<a class="btn" href="${esc(trip.href)}" data-gr-open-trip>${esc(trip.label)} ↗</a>`:''}
   ${menuHTML(trip?[{key:'open-trip',label:'Открыть '+trip.label.replace(/^В/,'в'),cls:'is-phone'},...menu]:menu)}</div>`;
}

// Меню «Другие действия»: кнопка и список, который открывает page.js.
export function menuHTML(items,{label='Другие действия',cls=''}={}){
 if(!items.length)return '';
 return `<div class="gr-menu${cls?' '+cls:''}"><button type="button" class="btn${cls?' ghost sm':''}" data-gr-menu-toggle aria-haspopup="menu" aria-expanded="false"><span class="gr-menu-label">${esc(label)}</span><span class="gr-menu-dots" aria-hidden="true">⋯</span></button>
  <div class="gr-menu-list" role="menu" hidden>${items.map(m=>`<button type="button" class="gr-menu-item${m.cls?' '+esc(m.cls):''}" role="menuitem" data-gr-action="${esc(m.key)}"${m.disabled?' disabled':''}>${esc(m.label)}</button>`).join('')}</div></div>`;
}

const LIST_STATE={accepted:['Учтена','is-ok'],proposed:['Предложено',''],zero:['0 ч',''],open:['Нужно решение','is-warn'],ignored:['Не учитывается','']};
const stayOpen=r=>r.state==='open',stayCounted=r=>['accepted','proposed'].includes(r.state),roadCheck=r=>r.pending||r.risk||r.kind==='defer';
const roadBadge=r=>`<span class="gr-badge ${r.status==='Проверить'||r.status==='Отложен'?'is-warn':''}">${esc(r.status)}</span>`;
const roadWhere=r=>r.editable||r.kind==='gps'?`<button type="button" class="gr-row-link" data-gr-road="${esc(r.id)}" title="${esc(r.title||r.label)}">${esc(r.title||r.label)}</button>`:`<span title="${esc(r.title||r.label)}">${esc(r.title||r.label)}</span>`;
const stayIn=r=>r.split.length?r.split.map(x=>esc((taskNo(x.task)||'Задание')+' · '+dur(x.minutes))).join(', '):r.state==='zero'?'0 ч':'';
// Вид «Список»: стоянки и участки дороги — пилюли «Стоянки» и «Дорога» включаются
// независимо; обе включены — одна таблица по времени. Фильтр — чипами.
export function listHTML({rows,show=new Set(['stays','road']),filter='all',activeStay,activeRoad}){
 const stays=rows.stays,roads=rows.roads,S=show.has('stays'),R=show.has('road');
 const filters=S&&R?[['all','Всё',stays.length+roads.length],['attention','Требует внимания',stays.filter(stayOpen).length+roads.filter(roadCheck).length],['rest','Достроено',stays.filter(r=>r.recovered>0).length+roads.filter(r=>r.editable).length]]
  :R?[['all','Все участки',roads.length],['rest','Достроено',roads.filter(r=>r.editable).length],['check','Нужна проверка',roads.filter(roadCheck).length]]
  :S?[['all','Все стоянки',stays.length],['open','Нужно решение',stays.filter(stayOpen).length],['counted','Учтены',stays.filter(stayCounted).length]]:[];
 const pill=(k,l,n)=>`<button type="button" class="chip" data-gr-show="${k}" aria-pressed="${show.has(k)}">${l} <span class="gr-count">${n}</span></button>`;
 const bar=`<div class="gr-list-bar"><div class="chips gr-kinds" role="group" aria-label="Что показать">${pill('stays','Стоянки',stays.length)}${pill('road','Дорога',roads.length)}</div>
  ${filters.length?`<div class="chips gr-filters" role="group" aria-label="Фильтр">${filters.map(([k,l,n])=>`<button type="button" class="chip" data-gr-filter="${k}" aria-pressed="${filter===k}">${esc(l)} <span class="gr-count">${n}</span></button>`).join('')}</div>`:''}</div>`;
 if(!S&&!R)return bar+'<p class="gr-empty">Выберите, что показать: стоянки, дорогу или обе сразу.</p>';
 if(S&&R){
  const keep=filter==='attention'?{stay:stayOpen,road:roadCheck}:filter==='rest'?{stay:r=>r.recovered>0,road:r=>r.editable}:{stay:()=>true,road:()=>true};
  const items=[...stays.filter(keep.stay).map(r=>({type:'stay',at:r.from,r})),...roads.filter(keep.road).map(r=>({type:'road',at:r.from,r}))].sort((a,b)=>a.at-b.at||(a.type==='road'?-1:1));
  const stayRow=r=>{const [l,c]=LIST_STATE[r.state]||['',''],inTask=stayIn(r);
   const src=r.manual?'вручную':!r.gps&&r.recovered?'достроено':r.recovered?'GPS · достроено '+dur(r.recovered):'GPS';
   return `<tr class="gr-li-stay${activeStay===r.id?' is-selected':''}" data-gr-row-stay="${esc(r.id)}">
    <td><span class="gr-n is-${esc(r.state)}">${r.n}</span></td><td class="gr-mono gr-when">${esc(stamp(r.from))}–${esc(clock(r.to))}</td>
    <td class="gr-where"><button type="button" class="gr-row-link" data-gr-stay="${esc(r.id)}" title="${esc(r.title)}">${esc(r.title)}</button>${inTask?`<small class="gr-in">${inTask}</small>`:''}</td>
    <td class="gr-num">${esc(dur(r.minutes))}</td><td class="gr-from">${esc(src)}</td><td><span class="gr-badge ${c}">${esc(l)}</span></td></tr>`;};
  const roadRow=r=>`<tr class="gr-li-road${activeRoad===r.id?' is-selected':''}" data-gr-row-road="${esc(r.id)}">
    <td><span class="gr-road-mark is-${esc(r.kind)}" aria-hidden="true"></span><span class="gr-sr">Дорога</span></td><td class="gr-mono gr-when">${esc(stamp(r.from))}–${esc(clock(r.to))}</td>
    <td class="gr-where">${roadWhere(r)}</td><td class="gr-num">${esc(km(r.km))}<small>${esc(dur(Math.max(0,(r.to-r.from)/60000)))}</small></td>
    <td class="gr-from"><span class="gr-src is-${esc(r.kind)}" aria-hidden="true"></span>${esc(r.label)}</td><td>${roadBadge(r)}</td></tr>`;
  const shownStays=items.filter(x=>x.type==='stay').length,shownRoads=items.length-shownStays;
  return bar+`<div class="gr-table-wrap"><table class="gr-table gr-list is-all"><thead><tr><th scope="col">№</th><th scope="col">Когда</th><th scope="col">Где</th><th scope="col" class="gr-num">Длительность · км</th><th scope="col">Источник</th><th scope="col">Статус</th></tr></thead>
   <tbody>${items.map(x=>x.type==='stay'?stayRow(x.r):roadRow(x.r)).join('')||'<tr><td colspan="6" class="gr-dim">Ничего не найдено.</td></tr>'}</tbody>
   <tfoot><tr><th scope="row" colspan="3">${shownStays} ${plural(shownStays,'стоянка','стоянки','стоянок')} · ${shownRoads} ${plural(shownRoads,'участок','участка','участков')} дороги</th><td class="gr-num"><b>${esc(km(items.filter(x=>x.type==='road').reduce((a,x)=>a+x.r.km,0)))}</b></td><td colspan="2" class="gr-dim">${esc(dur(items.filter(x=>x.type==='stay').reduce((a,x)=>a+x.r.minutes,0)))} на стоянках</td></tr></tfoot></table></div>`;
 }
 if(R){
  const shown=roads.filter(r=>filter==='rest'?r.editable:filter==='check'?roadCheck(r):true);
  return bar+`<div class="gr-table-wrap"><table class="gr-table gr-list is-roads"><thead><tr><th scope="col">Время</th><th scope="col">Где</th><th scope="col">Источник</th><th scope="col" class="gr-num">Км</th><th scope="col" class="gr-num">Прямая</th><th scope="col" class="gr-num">км/ч</th><th scope="col">Статус</th></tr></thead>
   <tbody>${shown.map(r=>`<tr class="${activeRoad===r.id?'is-selected':''}" data-gr-row-road="${esc(r.id)}">
    <td class="gr-mono gr-when">${esc(dm(r.from))} ${esc(clockS(r.from))}–${esc(clockS(r.to))}</td><td class="gr-where">${roadWhere(r)}</td>
    <td class="gr-from"><span class="gr-src is-${esc(r.kind)}" aria-hidden="true"></span>${esc(r.label)}</td><td class="gr-num">${esc(num(r.km,r.km<10?2:1))}</td><td class="gr-num">${r.direct==null?'—':esc(num(r.direct,r.direct<10?2:1))}</td><td class="gr-num">${r.speed??'—'}</td>
    <td>${roadBadge(r)}</td></tr>`).join('')||'<tr><td colspan="7" class="gr-dim">Участков нет.</td></tr>'}</tbody>
   <tfoot><tr><th scope="row" colspan="3">Итого${filter==='rest'?' достроено':''}</th><td class="gr-num"><b>${esc(num(shown.reduce((a,r)=>a+r.km,0),1))}</b></td><td colspan="3" class="gr-dim">${roads.length} ${plural(roads.length,'участок','участка','участков')} всего</td></tr></tfoot></table></div>`;
 }
 const shown=stays.filter(r=>filter==='open'?stayOpen(r):filter==='counted'?stayCounted(r):true);
 return bar+`<div class="gr-table-wrap"><table class="gr-table gr-list is-stays"><thead><tr><th scope="col">№</th><th scope="col">Время</th><th scope="col">Где</th><th scope="col" class="gr-num">GPS</th><th scope="col" class="gr-num">Достроено</th><th scope="col">В учёт</th><th scope="col">Статус</th></tr></thead>
  <tbody>${shown.map(r=>{const [l,c]=LIST_STATE[r.state]||['',''],inTask=stayIn(r);return `<tr class="${activeStay===r.id?'is-selected':''}" data-gr-row-stay="${esc(r.id)}">
   <td><span class="gr-n is-${esc(r.state)}">${r.n}</span></td><td class="gr-mono gr-when">${esc(stamp(r.from))}–${esc(clock(r.to))}</td>
   <td class="gr-where"><button type="button" class="gr-row-link" data-gr-stay="${esc(r.id)}" title="${esc(r.title)}">${esc(r.title)}</button></td>
   <td class="gr-num">${r.manual?'вручную':r.gps==null?esc(dur(r.minutes)):esc(dur(r.gps))}</td><td class="gr-num">${r.recovered?esc(dur(r.recovered)):'—'}</td>
   <td class="gr-in${inTask?'':' is-empty'}">${inTask||'—'}</td>
   <td><span class="gr-badge ${c}">${esc(l)}</span></td></tr>`;}).join('')||'<tr><td colspan="7" class="gr-dim">Стоянок нет.</td></tr>'}</tbody></table></div>`;
}

// Решение по стоянке: куда учесть, достройка, разделение, экипаж.
export function stayFormHTML({row,choice,tasks=[],people=[],crew=[],error='',saving=false,blocked=false,dirty=false,automatic=false,decided=false}){
 const parts=stayParts(row);
 const minutes=acceptedMinutes(row,choice);
 const target=choice.decision==='ignore'?'__ignore':choice.decision==='split'?'__split':choice.task||'';
 const gain=minutes==null?'':'+'+dur(minutes);
 const radio=(value,label,sub='')=>`<label class="gr-option${target===value?' is-on':''}"><input type="radio" name="gr-target-${esc(row.id)}" value="${esc(value)}" data-gr-target${target===value?' checked':''}${blocked?' disabled':''}>
   <span>${label}</span><small>${sub}</small></label>`;
 const options=tasks.map(t=>radio(t.task_id,`<b>${esc(taskNo(t)||'Задание')}</b> · ${esc(t.title||'')}`,gain))
  .concat(tasks.length>1?[radio('__split','Несколько заданий','разделить время')]:[])
  .concat([radio('__ignore','Не учитывать','0 ч')]).join('');
 const recovery=parts.parts.length?`<fieldset class="gr-fieldset"><legend>Достройка в учёт · ${esc(dur(parts.recovery))}</legend>
   ${parts.parts.map((p,i)=>{const sel=parts.parts.length>1?choice.intervals?.[i]||{}:choice;return `<div class="gr-recovery" data-gr-interval="${i}">
    ${parts.parts.length>1?`<p><b>Участок ${i+1}</b> · ${esc(dur(p.minutes))}</p>`:''}
    <div class="seg" role="group" aria-label="Достройка${parts.parts.length>1?' '+(i+1):''}">${[['full','Целиком'],['partial','Частично'],['reject','Отклонить']].map(([k,l])=>`<button type="button" class="btn ghost sm" data-gr-recovery="${k}" aria-pressed="${sel.recovery===k}"${blocked?' disabled':''}>${l}</button>`).join('')}</div>
    ${sel.recovery==='partial'?`<label class="gr-inline-field">Из достройки, мин <input type="number" min="0" max="${esc(p.minutes)}" step="1" inputmode="numeric" data-gr-partial value="${esc(sel.partial??'')}"${blocked?' disabled':''}></label>`:''}</div>`;}).join('')}
  </fieldset>`:'';
 const split=choice.decision==='split'?(()=>{const total=minutes||0,used=Object.values(choice.split||{}).reduce((a,h)=>a+(Number(h)||0)*60,0),left=Math.round(total-used);
  return `<fieldset class="gr-fieldset"><legend>Разделить ${esc(dur(total))} между заданиями</legend>${tasks.map(t=>`<label class="gr-split-row"><span>${esc(taskNo(t)||'Задание')} · ${esc(t.title||'')}</span>
    <input type="number" min="0" step="1" inputmode="numeric" aria-label="${esc('Минуты, '+(taskNo(t)||'задание'))}" data-gr-split="${esc(t.task_id)}" value="${esc(Math.round((Number(choice.split?.[t.task_id])||0)*60))}"${blocked?' disabled':''}> мин</label>`).join('')}
   <p class="gr-left${left?' is-warn':''}" data-gr-left>Осталось распределить: ${esc(left<0?'−'+dur(-left):dur(left))}</p></fieldset>`;})():'';
 const engineers=people.length?`<fieldset class="gr-fieldset"><legend>Кто был · ${crew.length}</legend><div class="chips gr-crew">${people.map(p=>`<label class="gr-person"><input type="checkbox" data-gr-crew value="${esc(p.id)}"${crew.includes(p.id)?' checked':''}${blocked?' disabled':''}> ${esc(p.full_name||p.name||p.email||'Инженер')}</label>`).join('')}</div></fieldset>`:'';
 return `<div class="gr-form" data-gr-form="${esc(row.id)}">
  <fieldset class="gr-fieldset"><legend>Куда учесть</legend><div class="gr-options">${options}</div></fieldset>
  ${recovery}${split}${engineers}
  <p class="gr-accepted" data-gr-accepted aria-live="polite">${minutes==null?'':choice.decision==='ignore'?'Не учитывается':'В учёт: '+esc(dur(minutes))}</p>
  ${error?`<p class="gr-error" role="alert">${esc(error)}</p>`:''}
  <div class="gr-panel-acts"><button type="button" class="btn${dirty?' amber':''}" data-gr-save${saving||blocked?' disabled':''}>${saving?'Сохраняем…':'Сохранить решение'}</button>
   ${dirty?`<button type="button" class="btn" data-gr-reset>Отмена</button>`:automatic?'':decided?'':''}
   ${automatic&&!dirty?'':''}</div>
 </div>`;
}

// «Выезд целиком»: возврат, ночи, источник пробега, приход.
export function tripPanelHTML({preview,review,returnDraft=null,nightsDraft=null,error='',busy=false,admin=false,currency='грн',focus=''}){
 const p=preview,period=p?.period;
 const source=period?.source==='manual'?'вручную':period?.source==='gps'?'по GPS: въезд в зону базы':'по закрытию записи';
 const local=v=>kyivDate(v).slice(0,16);
 const ret=returnDraft??(period?.returned_at?local(period.returned_at):'');
 const nights=nightsDraft??(p?.fact_nights??p?.default_nights??'');
 const changed=returnDraft!=null||nightsDraft!=null;
 return `${`<header class="gr-panel-head"><h3>Выезд целиком</h3><span class="gr-grow"></span><button type="button" class="btn gr-icon" data-gr-close aria-label="Закрыть">×</button></header>`}
 <div class="gr-panel-body" data-gr-trip-panel>
  ${!p?'<p class="gr-dim">Загружаем расчёт выезда…</p>':`
  <section class="gr-q${focus==='return'?' is-focus':''}"><p class="gr-q-title">Возврат</p>
   <p data-gr-period>${esc(period?.returned_at?stamp(period.returned_at):'—')} · ${esc(source)}${period?.recorded_at&&period.returned_at&&Math.abs(Date.parse(period.recorded_at)-Date.parse(period.returned_at))>60000?' · запись закрыта '+esc(stamp(period.recorded_at)):''}</p>
   ${admin&&!review?.settled?`<div class="gr-field"><label for="gr-return">Дата и время возвращения</label>
    <input type="datetime-local" id="gr-return" data-gr-return value="${esc(ret)}" min="${esc(period?.earliest_at||period?.started_at?local(period.earliest_at||period.started_at):'')}" max="${esc(period?.recorded_at?local(period.recorded_at):'')}"${busy?' disabled':''}>
    <small>Время по Киеву. Дни и ночи пересчитаются; сохранится при приёмке.</small></div>
    ${period?.source==='manual'?'<button type="button" class="btn ghost sm" data-gr-return-reset>Вернуть авторасчёт</button>':''}`:''}
  </section>
  <section class="gr-q${focus==='nights'?' is-focus':''}"><p class="gr-q-title">Дни · ночи</p>
   <p data-gr-days-nights>${esc(p.fact_days??'—')} ${plural(Number(p.fact_days)||0,'день','дня','дней')} · ${esc(p.fact_nights??'—')} ${plural(Number(p.fact_nights)||0,'ночь','ночи','ночей')} · ${esc(p.people_count??'—')} чел.</p>
   ${admin&&!review?.settled?`<div class="gr-field"><label for="gr-nights">Ночей в расчёт</label><input type="number" id="gr-nights" min="0" max="${esc(p.fact_days??'')}" step="1" inputmode="numeric" data-gr-nights value="${esc(nights)}"${busy?' disabled':''}>
    <small>По умолчанию — дни − 1 (${esc(p.default_nights??'—')}).</small></div>`:''}
  </section>
  ${changed?`<section class="gr-q gr-impact"><p class="gr-q-title">Как изменится расчёт</p><p>дни · ночи: <b>${esc(p.fact_days)} · ${esc(p.fact_nights)}</b></p>${admin&&p.fact_cost?`<p>расход: <b>${esc(finMoneySummary(p.fact_cost.total,currency))}</b></p>`:''}</section>`:''}
  <section class="gr-q${focus==='mileage'?' is-focus':''}"><p class="gr-q-title">Пробег</p>
   <p>${esc(km(review?.trip?.fact_km??p.fact_km))} · ${esc(review?.trip?.fact_km_source==='odometer'?'по одометру':'GPS и достройка')}</p>
   ${p.mileage_state==='missing'?'<p class="gr-error">Пробег не измерен: введите одометр в карточке выезда или при приёмке.</p>':''}</section>
  ${admin?`<section class="gr-q${focus==='income'?' is-focus':''}"><p class="gr-q-title">Приход по плану</p><p>${esc(finMoneySummary(p.plan_income,currency))}</p>
   <small>Правит администратор после приёмки — в план-факте выезда.</small></section>`:''}
  ${error?`<p class="gr-error" role="alert">${esc(error)}</p>`:''}
  ${admin&&!review?.settled?`<div class="gr-panel-acts"><button type="button" class="btn" data-gr-trip-apply${busy?' disabled':''}>${busy?'Пересчитываем…':'Пересчитать'}</button>${changed?'<button type="button" class="btn" data-gr-trip-cancel>Отмена</button>':''}</div>`:''}`}
 </div>`;
}

// Окно приёмки — только если менеджер изменил расчёт системы: последствия и итог.
export function acceptDialogHTML({number,changes=[],total,personHours,kmValue,cost,currency='грн',next=false,error='',busy=false}){
 return `<form method="dialog" class="gra-form"><header class="gra-head"><h2 id="graTitle">Принять выезд ${esc(number)}?</h2><button type="button" class="btn gr-icon" data-gra="close" aria-label="Закрыть">×</button></header>
  ${changes.length?`<p class="gra-lead"><b>Ваши решения меняют расчёт системы:</b></p><dl class="gra-changes">${changes.map(c=>`<div><dt>${esc(c.what)}</dt><dd>${esc(c.text)}</dd></div>`).join('')}</dl>`:''}
  <dl class="gra-facts"><div><dt>В учёт · на объектах</dt><dd>${esc(dur(total))}</dd></div><div><dt>Чел·ч</dt><dd>${esc(num(personHours))}</dd></div>
   <div><dt>Пробег</dt><dd>${esc(km(kmValue))}</dd></div><div><dt>Расход</dt><dd>${cost==null?'—':esc(finMoneySummary(cost,currency))}</dd></div></dl>
  ${error?`<p class="gr-error" role="alert">${esc(error)}</p>`:''}
  <footer class="gra-foot"><button type="button" class="btn amber" data-gra="accept"${busy?' disabled':''}>${busy?'Принимаем…':'Принять выезд'}</button>
   ${next?`<button type="button" class="btn" data-gra="accept-next"${busy?' disabled':''}>Принять и открыть следующий →</button>`:''}
   <button type="button" class="btn" data-gra="close">Вернуться</button></footer></form>`;
}

// Посещение без GPS: заявка, кто был, начало и конец, причина.
export function manualVisitHTML({jobs=[],people=[],values={},draft=null,error='',busy=false}){
 const crew=values.crew||[];
 return `<form method="dialog" class="gra-form" data-gr-visit-form><header class="gra-head"><h2 id="grvTitle">${draft?'Проверить посещение без GPS':'Добавить посещение без GPS'}</h2><button type="button" class="btn gr-icon" data-grv="close" aria-label="Закрыть">×</button></header>
  <div class="gr-field"><label for="grv-job">Заявка и объект</label><select id="grv-job" name="job" required>${jobs.map(j=>`<option value="${esc(j.id)}"${values.job===j.id?' selected':''}>${esc(j.label)}</option>`).join('')}</select></div>
  <fieldset class="gr-fieldset"><legend>Присутствовавшие инженеры</legend><div class="chips gr-crew">${people.map(p=>`<label class="gr-person"><input type="checkbox" name="crew" value="${esc(p.id)}"${crew.includes(p.id)?' checked':''}> ${esc(p.full_name||p.name||'Инженер')}</label>`).join('')}</div></fieldset>
  ${draft?`<p class="gr-dim">${esc(stamp(draft.stay_from))} – ${esc(stamp(draft.stay_to))} · отправил инженер</p>`:`<div class="gr-fields"><div class="gr-field"><label for="grv-from">Начало</label><input type="datetime-local" id="grv-from" name="from" required value="${esc(values.from||'')}"></div>
   <div class="gr-field"><label for="grv-to">Окончание</label><input type="datetime-local" id="grv-to" name="to" required value="${esc(values.to||'')}"></div></div>
  <div class="gr-field"><label for="grv-reason">Причина отсутствия GPS</label><textarea id="grv-reason" name="reason" rows="3" required placeholder="Например: трекер был выключен, работа в другой машине">${esc(values.reason||'')}</textarea>
   <small>Посещение уйдёт в расчёт после проверки, как стоянка без GPS. Время — по Киеву.</small></div>`}
  ${error?`<p class="gr-error" role="alert">${esc(error)}</p>`:''}
  <footer class="gra-foot"><button type="submit" class="btn amber" data-grv="save"${busy?' disabled':''}>${draft?'Подтвердить посещение':'Добавить посещение'}</button><button type="button" class="btn" data-grv="close">Отмена</button></footer></form>`;
}

// Ниже разбора: история, данные GPS, посещения от инженеров, дополнительные записи.
export function moreHTML({history=[],historyState='idle',summary=[],raw=[],drafts=[],canConfirm=false,supplements=[],noWork=null,canNoWork=false,sourceChoices=[]}){
 const hist=historyState==='loading'?'<p role="status" class="gr-dim">Загружаем историю…</p>':history.length?`<ol class="gr-history">${history.map(h=>`<li><b class="gr-mono">${esc(h.when)}</b>${h.who?' · '+esc(h.who):''}<p>${esc(h.text)}</p></li>`).join('')}</ol>`:'<p class="gr-dim">Изменений пока нет.</p>';
 return `${drafts.length?`<section class="gr-card"><header class="gr-section-head"><h2>Посещения без GPS до проверки</h2><span>${drafts.length}</span></header>
   <ul class="gr-drafts">${drafts.map(d=>`<li><span><b>${esc(d.label)}</b><small>${esc(stamp(d.stay_from))} – ${esc(clock(d.stay_to))}${d.reason?' · '+esc(d.reason):''}</small></span>${canConfirm?`<button type="button" class="btn" data-gr-draft="${esc(d.id)}">Проверить посещение</button>`:''}</li>`).join('')}</ul></section>`:''}
  ${sourceChoices.length?`<section class="gr-card"><header class="gr-section-head"><h2>Выбор до привязки GPS</h2><span>${sourceChoices.length}</span></header>
   <ul class="gr-drafts">${sourceChoices.map(c=>`<li><span><b>${esc(stamp(c.stay.stay_from))} – ${esc(clock(c.stay.stay_to))} · ${esc(dur((Date.parse(c.stay.stay_to)-Date.parse(c.stay.stay_from))/60000))}</b>
    <small>${c.stay.decision==='include'?'Предложено учесть':'Предложено пропустить'}${c.stay.note?' · '+esc(c.stay.note):''}</small></span>
    ${c.target?`<button type="button" class="btn ghost sm" data-gr-source-open="${esc(c.target)}" data-gr-source-decision="${esc(c.stay.decision)}">Проверить стоянку</button>`:`<small class="gr-dim">${c.current?'Нужно сопоставить со стоянками выезда.':'GPS изменился. Требуется повторная сверка.'}</small>`}</li>`).join('')}</ul></section>`:''}
  ${noWork||canNoWork?`<section class="gr-card"><header class="gr-section-head"><h2>Работы по выезду</h2></header><div class="gr-card-body">
   ${noWork?`<p><b>Работы не выполнялись</b> · 0 чел·ч</p><p class="gr-dim">${esc(noWork.reason)}</p>`:'<p class="gr-dim">Если по выезду не было работ, подтвердите это: задания примутся без часов.</p>'}
   ${canNoWork?`<button type="button" class="btn" data-gr-action="no-work">${noWork?'Отменить отметку':'Подтвердить, что работ не было'}</button>`:''}</div></section>`:''}
  <details class="gr-card gr-fold" data-gr-history-fold><summary><span>История</span></summary><div class="gr-card-body" data-gr-history>${hist}</div></details>
  <details class="gr-card gr-fold" data-gr-data-fold><summary><span>Данные GPS</span></summary><div class="gr-card-body">
   <dl class="gr-kv">${summary.map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
   ${supplements.length?`<h3 class="gr-sub-title">Дополнительные GPS-записи</h3><ul class="gr-drafts">${supplements.map(r=>`<li><span>${esc(stamp(r.started_at))} – ${esc(clock(r.ended_at))}</span><a class="btn ghost sm" href="#/journal/record/${encodeURIComponent(r.id)}">${esc(gpsCode(r,r.id)==='—'?'Запись №'+String(r.id).slice(0,8):'Запись '+gpsCode(r,r.id))}</a></li>`).join('')}</ul>`:''}
   ${raw.length?`<h3 class="gr-sub-title">Интервалы трека · ${raw.length}</h3><div class="gr-table-wrap"><table class="gr-table"><thead><tr><th scope="col">Тип</th><th scope="col">Интервал</th><th scope="col" class="gr-num">Пробег</th></tr></thead><tbody>${raw.map(r=>`<tr><td>${esc(r.kind)}</td><td class="gr-mono">${esc(r.when)}</td><td class="gr-num">${esc(r.km)}</td></tr>`).join('')}</tbody></table></div>`:''}
  </div></details>`;
}
