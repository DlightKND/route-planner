import {plannerEscape as esc,plannerIcon as icon} from './planner-view.js';
import {plannerClock as clock} from './core/planner-workspace.js';
import {plannerStaysNear,plannerPlanHint} from './core/planner-hints.js';
import {plannerEventTitle,PLANNER_EVENT_KINDS} from './core/planner-events.js';
import {plannerAbsenceDay,plannerAbsenceLabel} from './core/planner-absence.js';
import {plural} from './planner-overview.js';

import {orderCode,tripCode,tripLabel} from './entity-codes.js';
// «Мой день» (п. 10): инженер на компьютере видит свой день списком рядом с дорожкой — что, когда и что нажать.
// Пункты — те же участки, что на дорожке: дорога, работа, события. Главное действие — только у текущего или следующего.
const ORDER_PHASE={in_progress:'в работе',paused:'приостановлено',review:'на проверке',completed:'готово'};

// Последний участок дороги выезда — обратно на базу.
function lastLeg(row,data){
 if(row.kind!=='road'||!row.trip_id)return false;
 const roads=data.groups.filter(g=>g.kind==='road'&&g.trip_id===row.trip_id),end=g=>Math.max(...g.parts.map(p=>Date.parse(p.date)+p.end*36e5));
 return roads.length>1&&end(row.group)===Math.max(...roads.map(end));
}

export function plannerMyDayItems(data,rows,person,date,now){
 const today=now.date===date,past=date<now.date;
 const phase=r=>past||today&&r.end<=now.hour+1e-9?'done':today&&r.start<=now.hour?'current':'next';
 const items=rows.filter(r=>r.person===person&&r.date===date&&r.end>r.start).sort((a,b)=>a.start-b.start||a.end-b.end).map(row=>({row,phase:phase(row),last:lastLeg(row,data)}));
 const focus=items.find(i=>i.phase==='current')||items.find(i=>i.phase==='next');if(focus)focus.focus=true;
 return items;
}

function describe({row,phase,last},data,facts,now){
 const trip=row.trip?tripLabel(row.trip):'';
 if(row.kind==='road'){
  // Дорога «готова по GPS», если трек этого человека прошёл по ней, а время участка уже вышло.
  const gps=phase==='done'&&facts.some(f=>f.kind!=='stop'&&f.date===row.date&&f.people.includes(row.person)&&f.trip_id===row.trip_id&&f.end>row.start&&f.start<row.end);
  return last?{title:'Дорога обратно',sub:[trip,gps&&'готово по GPS'].filter(Boolean).join(' · ')}:{title:['Дорога',trip].filter(Boolean).join(' · '),sub:gps?'Готово по GPS':''};
 }
 if(row.kind==='event')return {title:plannerEventTitle(row.group),sub:PLANNER_EVENT_KINDS[row.group?.event?.kind]&&PLANNER_EVENT_KINDS[row.group.event.kind]!==plannerEventTitle(row.group)?PLANNER_EVENT_KINDS[row.group.event.kind]:''};
 const order=row.order,request=order&&data.requests?.find(r=>r.id===order.job_id),stays=plannerStaysNear(row,facts),hint=plannerPlanHint(row,facts,now);
 const status=ORDER_PHASE[order?.status],here=stays.length?`на объекте с ${clock(Math.min(...stays.map(f=>f.start)))}`:'';
 return {title:order?`${orderCode(order)} · ${order.title||'Задание'}`:'Работа',sub:[request?.clients?.name,here,status].filter(Boolean).join(' · '),warning:hint?.kind==='overrun'?hint.text:''};
}

// action(item) — разметка главной кнопки для текущего или следующего пункта (или пусто): права и переходы знает рабочее место.
export function plannerMyDayHTML(data,rows,facts,{person,date,now,action=()=>''}){
 const items=plannerMyDayItems(data,rows,person,date,now),day=new Date(date+'T12:00:00Z').toLocaleDateString('ru-RU',{weekday:'short',day:'numeric',month:'long',timeZone:'UTC'});
 const trips=[...new Set(items.map(i=>i.row.trip).filter(Boolean).map(t=>tripCode(t)))],absence=plannerAbsenceDay(person,date,data.settings);
 const meta=[day.charAt(0).toUpperCase()+day.slice(1),items.length?plural(items.length,['пункт','пункта','пунктов']):'',trips.length?(trips.length>1?'выезды ':'выезд ')+trips.join(', '):''].filter(Boolean).join(' · ');
 const card=item=>{
  const {row,phase}=item,text=describe(item,data,facts,now),pick=`data-pw="choose-part" data-key="${esc(row.source_key)}" data-part="${esc(row.id)}" data-person="${esc(row.person)}"`,primary=item.focus?action(item):'';
  return `<li class="pw-myday-item" data-kind="${row.kind}" data-phase="${phase}"${item.focus?' data-focus="true"':''}><span class="pw-myday-time">${clock(row.start)}–${clock(row.end)}</span><div class="pw-myday-body"><button type="button" class="pw-myday-title" ${pick}>${esc(text.title)}</button>${text.sub?`<span class="pw-myday-sub">${esc(text.sub)}</span>`:''}${text.warning?`<span class="pw-myday-warning">${icon('clock')}${esc(text.warning)}</span>`:''}${item.focus?`<div class="pw-myday-actions">${primary}<button type="button" class="btn" ${pick}>Подробнее</button></div>`:''}</div>${phase==='done'?`<span class="pw-myday-done" title="Прошло">${icon('check')}</span>`:''}</li>`;
 };
 return `<header class="pw-myday-head"><h2>Мой день</h2><p>${esc(meta)}</p></header>${absence?`<p class="pw-myday-absence">${icon('away')}${esc(plannerAbsenceLabel(absence.reason))}${absence.requested?' · ждёт согласования':''}${absence.partial?` · с ${clock(absence.from)}`:''}</p>`:''}${items.length?`<ol class="pw-myday-list">${items.map(card).join('')}</ol>`:'<p class="pw-myday-empty">На этот день в графике ничего нет.</p>'}`;
}
