import {kyivDate} from './core/gps-edit.js';
import {durationText,stayParts} from './fin/gps-review.js';
import {finEsc as esc,finMoneySummary,finDecimal} from './fin/format.js';
import {plural,taskName} from './fin/gps-record-model.js';

// Разметка GPS-записи после редизайна: шапка решения, «Что попадёт в расчёт»,
// «Разбор по дням» (график) и панели стоянки и участка дороги. Только HTML:
// состояние, запросы и обработчики остаются в journal-settlement.js.

const NB='\u00a0';
const clock=ts=>Number.isFinite(+ts)||Number.isFinite(Date.parse(ts))?kyivDate(ts).slice(11,16):'—';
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
 return `<button type="button" class="btn${primary&&!secondary?' amber':''}" data-settlement-primary="${esc(key)}"${disabled||busy?' disabled':''}>${esc(busy?'Подождите…':label)}</button>`;
}

export function headHTML({head,calc,recs=[],recsOpen=false,notice='',noticeAlert=false,editable=true,busy=false,canConfirm=true}){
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
 const cta=p?button(p.key,p.label,{primary:true,secondary:p.secondary,busy}):'';
 return `<div class="gr-head-main">
   <div class="gr-status is-${tone}" data-settlement-banner>
    <span class="gr-status-icon" aria-hidden="true">${ICON[tone]}</span>
    <div class="gr-status-body"><h2>${esc(head.title)}</h2>${head.text?`<p>${esc(head.text)}</p>`:''}
    ${notice?`<p class="gr-notice" role="${noticeAlert?'alert':'status'}">${esc(notice)}</p>`:''}</div>
   </div>
   ${confirm}${recToggle?`<div class="gr-recs-bar">${recToggle}</div>`:''}${recList}
  </div>
  ${total}
  <div class="gr-cta" data-settlement-cta-desk>${cta}${head.reason?`<small class="gr-reason">${esc(head.reason)}</small>`:''}</div>`;
}

function chip(c){
 return `<button type="button" class="gr-chip is-${c.state}" data-gr-stay="${esc(c.id)}" aria-label="Стоянка ${c.n}, ${esc(STATE[c.state]||'')}">
  <span class="gr-n is-${c.state}">${c.n}</span>${c.state==='open'?'решить':c.state==='zero'?'0 ч':esc(dur(c.minutes))}${c.state==='proposed'?' · предложено':''}</button>`;
}

export function calcHTML({calc,review,preview,amounts,quality,currency='грн',line=0}){
 const plan=calc.total.plan!=null;
 const rows=calc.tasks.map(t=>{
  const [label,cls]=TASK_STATE[t.state]||['',''];
  return `<tr data-gr-task="${esc(t.id)}">
   <th scope="row"><b>${esc(t.task.number!=null?'№'+t.task.number:'Задание')}</b>${t.task.title?` · ${esc(t.task.title)}`:''}</th>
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
  return `<li class="gr-card"><div><b>${esc(t.task.number!=null?'№'+t.task.number:'Задание')}</b> <span class="gr-dim">${esc(t.task.title||'')}</span></div>
   <b class="gr-num">${esc(dur(t.minutes))}</b>
   <small>${plan&&t.plan!=null?'план '+esc(dur(t.plan*60))+' · ':''}${esc(num(t.personHours))} чел·ч</small><span class="gr-badge ${cls}">${esc(label)}</span></li>`;
 }).join('');
 const p=preview;
 // Пробег выезда — как его запишет приёмка; трек — если с ним расходится (одометр, правка).
 const factKm=review?.trip?.fact_km??p?.fact_km??amounts?.total;
 const restored=amounts?.restored||0,total=Number(factKm)||amounts?.total||0;
 const trackDiffers=amounts?.total!=null&&factKm!=null&&Math.abs(Number(factKm)-Number(amounts.total))>.05;
 const qualityNote=quality?`${quality.accepted} из ${quality.accepted+quality.rejected} точек${quality.coverage==null?'':' · охват '+Math.round(quality.coverage*100)+'%'}`:'';
 const period=p?.period;
 const from=period?.started_at||review?.trip?.started_at,to=period?.returned_at||review?.trip?.finished_at;
 const source=period?.source==='manual'?'возврат — вручную':period?.source==='gps'?'возврат — по въезду в зону базы':'';
 const cost=p?.fact_cost;
 const fact=(label,value,sub='')=>`<div class="gr-fact"><dt>${label}</dt><dd>${value}</dd>${sub?`<small>${sub}</small>`:''}</div>`;
 const facts=[
  fact('Пробег',esc(km(factKm)),[restored?`достроено ${esc(km(restored))} (${Math.round(restored/Math.max(total,1e-9)*100)}${NB}%)`:'',
   line?`по прямой ${esc(km(line))}`:'',review?.trip?.fact_km_source==='odometer'?'по одометру':'',trackDiffers?`по треку ${esc(km(amounts.total))}`:'',esc(qualityNote)].filter(Boolean).join(' · ')),
  fact('Даты',from?esc(stamp(from)+' – '+(to?stamp(to):'…')):'—',esc(source)),
  fact('Дни · ночи',p?esc(`${p.fact_days??'—'} · ${p.fact_nights??p.default_nights??'—'}`):'—',p?.people_count?esc(p.people_count+' чел.'):''),
  fact('Расход',cost?esc(finMoneySummary(cost.total,currency)):'—',cost?esc(`км ${finMoneySummary(cost.km,'')} · суточные ${finMoneySummary(cost.per_diem,'')} · жильё ${finMoneySummary(cost.lodging,'')}`):''),
  fact('Приход по плану',p?.plan_income!=null?esc(finMoneySummary(p.plan_income,currency)):'—',p?.cost_exceeds_income?'расход выше прихода':'')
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
  <dl class="gr-facts" data-settlement-metrics>${facts}</dl>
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
  aria-label="Стоянка ${b.n}: ${esc(b.state==='open'?'нужно решение':b.state==='zero'?'0 ч':dur(b.minutes))}"><span>${b.n}${b.state==='open'?'':' · '+esc(b.state==='zero'?'0 ч':dur(b.minutes))}</span></button>`;
}
function roadBlock(r,active){
 const tag=r.editable?'button':'span';
 const attrs=r.editable?` type="button" data-gr-road="${esc(r.id)}" aria-pressed="${active===r.id}" aria-label="${esc(r.label)}, ${esc(clock(r.from))}–${esc(clock(r.to))}, ${esc(km(r.km))}"`:` aria-hidden="true"`;
 return `<${tag} class="gr-road is-${r.kind}${r.pending?' is-pending':''}${active===r.id?' is-selected':''}" style="--x:${r.x}%;--w:${r.w}%"${attrs}></${tag}>`;
}

export function daysHTML({days,expanded,activeStay,activeRoad}){
 if(!days.length)return '<p class="gr-empty">Остановок и участков трека в этой записи пока нет.</p>';
 const strip=days.length<2?'':`<div class="gr-strip" aria-hidden="true">${days.map(d=>`<span class="${expanded.has(d.key)?'is-on':''}${d.open?' is-open':''}">${esc(d.label)}</span>`).join('')}</div>`;
 const body=days.map(d=>{
  const open=expanded.has(d.key);
  const rows=open?`<div class="gr-day-body" style="--gr-step:${Math.round(200/(d.hi-d.lo)*1000)/1000}%">
    <div class="gr-row gr-axis"><span class="gr-lab"></span><div class="gr-track">${d.ticks.map(t=>`<span style="--x:${t.x}%">${String(t.h%24).padStart(2,'0')}</span>`).join('')}</div></div>
    <div class="gr-row"><div class="gr-lab"><b>Стоянки</b><small>GPS и достройка</small></div><div class="gr-track gr-grid">${d.blocks.map(b=>stayBlock(b,activeStay)).join('')}</div></div>
    ${d.tasks.map(t=>`<div class="gr-row"><div class="gr-lab"><b>${esc(t.task.task.number!=null?'№'+t.task.task.number:'Задание')}</b><small>${esc(t.task.task.title||'')}</small></div>
     <div class="gr-track gr-grid">${t.blocks.map(b=>taskBlock(b,activeStay)).join('')}</div></div>`).join('')}
    <div class="gr-row"><div class="gr-lab"><b>Дорога</b><small>${esc(d.roads.filter(r=>r.editable).length?d.roads.filter(r=>r.editable).length+' достр.':'по GPS')}</small></div>
     <div class="gr-track gr-grid">${d.roads.map(r=>roadBlock(r,activeRoad)).join('')}</div></div>
   </div>`:'';
  return `<section class="gr-day${open?' is-open':''}" data-gr-day="${esc(d.key)}">
   <button type="button" class="gr-day-head" data-gr-day-toggle="${esc(d.key)}" aria-expanded="${open}">
    <b>${esc(d.label)}</b><span>${esc(d.summary)}</span>${d.open?'<span class="gr-badge is-warn">нужно решение</span>':''}<span class="gr-day-chev">${open?'Свернуть':'Развернуть'}</span>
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
 const imp=impact?.lines?.length?`<section class="gr-q gr-impact"><p class="gr-q-title">Как изменится расчёт</p>${impact.lines.map(l=>`<p>${esc(l.task.number!=null?'№'+l.task.number:'Задание')}: <s>${esc(dur(l.before))}</s> → <b>${esc(dur(l.after))}</b></p>`).join('')}
  <small>Итог: ${esc(dur(impact.total.before))} → ${esc(dur(impact.total.after))}. Расход не меняется: он зависит от пробега, дней и ночей.</small></section>`:'';
 return `${panelHead({mark:`<span class="gr-n is-${state}" aria-hidden="true">${n}</span>`,title:'Стоянка '+n,dirty,nav:!editing,stepLabel:'ая стоянка'})}
  <div class="gr-panel-body">
   <div class="gr-panel-info">
    <div class="gr-panel-top"><b>${esc(weekday(a))} · <span class="gr-mono">${esc(clock(a))}–${esc(clock(b))}</span> · ${esc(dur(length))}</b>${where?`<small>${esc(where)}</small>`:''}</div>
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
  <div class="gr-panel-body"><div class="gr-panel-info">${top}${legs}${body}${acts}</div><div data-gr-editor-host></div></div>`;
}

export function emptyPanelHTML(){
 return `<div class="gr-panel-empty"><p>Выберите стоянку или участок дороги на графике, в списке или на карте — подробности откроются здесь.</p></div>`;
}
