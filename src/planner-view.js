import {summaryPreset} from './core/summary-period.js';
import {journalIcon} from './journal-icons.js';
import {ORDER_STATUS,WORK_MODES} from './service-orders.js';
import {plannerClock,plannerDate,plannerDayFrame,plannerGeometry,plannerLocalTime,plannerSelectionState,plannerWorkload,plannerPartPeople,plannerUnplanned,plannerResultMissing,uniquePeople} from './core/planner-workspace.js';
import {effectiveApproved,approvedHoursForDay} from './core/planner-overtime.js';
import {dayWindow,companyWorking} from './core/schedule.js';
import {TRACK_STYLE} from './core/track-style.js';
import {plannerFactDays,plannerFactTone} from './core/planner-week.js';
import {plannerGroupConflicts} from './core/planner-conflicts.js';
import {plannerPlanHint} from './core/planner-hints.js';
import {PLANNER_EVENT_KINDS,plannerEventTitle,plannerEventCanManage,plannerEventCanCreate} from './core/planner-events.js';
import {plannerAbsenceDay,plannerAbsences,plannerAbsenceLabel,plannerAbsenceTitle,plannerAbsenceHours} from './core/planner-absence.js';
import {orderCode,requestLabel,tripLabel} from './entity-codes.js';
export function plannerFactAppearance(fact){
 const tone=plannerFactTone(fact);
 return {tone,color:({gps:TRACK_STYLE.measured,stop:TRACK_STYLE.stop,estimated:TRACK_STYLE.road,unknown:TRACK_STYLE.gap})[tone],label:tone==='unknown'?'Нет GPS':tone==='estimated'?'Достроено':'Измерено по GPS',part:tone==='unknown'?'pf-unknown':tone==='estimated'?'pf-estimated':'pf-measured'};
}
const factColors={gps:TRACK_STYLE.measured,stop:TRACK_STYLE.stop,estimated:TRACK_STYLE.road,unknown:TRACK_STYLE.gap};
const factDuration=minutes=>{const m=Math.round(minutes);return Math.floor(m/60)+':'+String(m%60).padStart(2,'0');};
function weekFact(summary,state){
 const selected=state.selection?.kind==='fact'&&state.selection.fact_day&&state.selection.trip_id===summary.trip_id&&state.selection.date===summary.date&&state.selection.person===summary.person;
 return `<button type="button" class="pf-week-fact pw-week-fact-summary" data-pw="week-fact" data-trip="${plannerEscape(summary.trip_id)}" data-date="${summary.date}" data-person="${summary.person}" data-selected="${!!selected}" aria-expanded="${!!selected&&!!state.contextOpen}" aria-controls="pw-context" aria-label="Факт выезда · ${plannerShort(summary.date)} · ${plannerClock(summary.start)}–${plannerClock(summary.end)} · дорога ${plannerDurationMinutes(summary.roadMinutes)} · стоянки ${plannerDurationMinutes(summary.stopMinutes)}. Открыть хронологию"><span class="pw-week-fact-strip" aria-hidden="true">${summary.episodes.map(e=>`<i class="${e.tone==='estimated'?'pf-estimated':e.tone==='unknown'?'pf-unknown':'pf-measured'}" data-fact-tone="${e.tone}" data-kind="${e.kind}" data-start="${e.start}" data-end="${e.end}" data-minutes="${e.minutes}" style="height:${e.minutes/summary.minutes*100}%;--pf-fact-color:${factColors[e.tone]}"></i>`).join('')}</span><span class="pw-week-fact-copy"><span class="pw-week-fact-range">${plannerClock(summary.start)}–${plannerClock(summary.end)}</span><span>Дорога ${factDuration(summary.roadMinutes)}</span><span>Стоянки ${factDuration(summary.stopMinutes)}</span></span></button>`;
}
export const plannerEscape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Сколько дней стоит в ряд (п. 18): 1 — день, дни друг под другом; 2–6 — дни рядом блоками; 7 — неделя шкалой.
// На телефоне дни всегда друг под другом, неделя — списком.
export function plannerRowDays(state){
 if(state.viewDays>=7)return 7;
 return state.mobile?1:Math.max(1,Math.min(6,Math.round(state.viewDays||1)));
}
export const plannerColumns=state=>!state.mobile&&plannerRowDays(state)>=2;
// Раскладка графика: при её смене график перестраивается, внутри одной — меняется только масштаб.
export const plannerLayout=state=>plannerColumns(state)?'columns:'+plannerRowDays(state):state.viewDays>=7?'week-list':'days';
// Блоки «дней рядом»: неделя — календарная (с понедельника), 2–6 дней — подряд от начала периода.
export function plannerDayBlocks(from,to,n){
 if(n>=7)return plannerWeeks(from,to);
 const blocks=[];for(let date=from;date<=to&&blocks.length<200;date=plannerDate(date,n)){const end=plannerDate(date,n-1);blocks.push({from:date,to:end>to?to:end,visibleFrom:date,visibleTo:end>to?to:end});}return blocks;
}
const daysWord=n=>{const a=n%10,b=n%100;return a===1&&b!==11?'день':a>=2&&a<=4&&(b<12||b>14)?'дня':'дней';};
export function plannerWeeks(from,to){
 const weeks=[];for(let date=summaryPreset(from,'week').from;date<=to&&weeks.length<54;date=plannerDate(date,7)){const end=plannerDate(date,6);weeks.push({from:date,to:end,visibleFrom:date<from?from:date,visibleTo:end>to?to:end});}return weeks;
}
const weekDay=date=>new Intl.DateTimeFormat('ru-RU',{weekday:'short',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'))+', '+plannerShort(date);
const weekRange=(from,to)=>plannerShort(from)+(from.slice(0,4)!==to.slice(0,4)?'.'+from.slice(0,4):'')+'–'+plannerShort(to)+(from.slice(0,4)!==to.slice(0,4)?'.'+to.slice(0,4):'');
export const plannerShort=date=>date?date.slice(8,10)+'.'+date.slice(5,7):'—';
export const plannerNumber=value=>value==null?'—':Number(value).toLocaleString('ru-RU',{maximumFractionDigits:1});
// Trips are named by number everywhere; the vehicle or date only clarifies.
export const plannerTripTitle=trip=>trip?.code||trip?.number!=null?tripLabel(trip):'Выезд · '+(trip?.vehicle_label||trip?.vehicles?.plate||trip?.vehicles?.name||plannerShort(trip?.date_from));
export const plannerDurationMinutes=value=>{const m=Math.round(Number(value));return `${Math.floor(m/60)?Math.floor(m/60)+' ч ':''}${m%60?m%60+' мин':''}`.trim()||'0 мин';};
const duration=(start,end)=>plannerDurationMinutes((end-start)*60);
const iconPaths={grip:'<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>',repeat:'<path d="m17 2 3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="m7 22-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/>',briefcase:'<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/>',users:'<circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0"/><circle cx="17" cy="9" r="2.5"/><path d="M15.5 14.5A5 5 0 0 1 21 19"/>',cap:'<path d="m2 9 10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/>',box:'<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',away:'<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 10h18M9 14l6 5M15 14l-6 5"/>',copy:'<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',trash:'<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',link:'<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',pencil:'<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',close:'<path d="m6 6 12 12M6 18 18 6"/>',down:'<path d="m6 9 6 6 6-6"/>',filter:'<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>','calendar-off':'<path d="m3 3 18 18M7 3v4m10-4v4M3 11h8m6 0h4M5 5H4a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h15M10 5h10a1 1 0 0 1 1 1v10"/>',calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 2v6m10-6v6M3 11h18"/>',overview:'<rect width="8" height="4" x="8" y="2" rx="1"/><path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2M16 4h2a2 2 0 0 1 2 2v4M21 14H11m4-4-4 4 4 4"/>',zoom:'<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3M11 8v6m-3-3h6"/>',info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/>',plus:'<path d="M12 4v16M4 12h16"/>',move:'<path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4"/>',split:'<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.5 7.5 20 18M8.5 16.5 20 6"/>',multi:'<rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/><path d="M13 5h8M3 17h8"/>',open:'<path d="M7 17 17 7M9 7h8v8"/>',history:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',reset:'<path d="M4 4v6h6"/><path d="M20 12a8 8 0 1 1-2.3-5.7L20 9"/>',join:'<path d="M8 7h8M8 17h8M12 7v10"/>',auto:'<path d="M12 3v3m0 12v3M3 12h3m12 0h3M6 6l2 2m8 8 2 2M6 18l2-2m8-8 2-2"/>',more:'<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',alert:'<path d="M12 3 22 21H2z"/><path d="M12 10v5m0 3v.5"/>',refresh:'<path d="M19.5 11A7.5 7.5 0 1 0 17.3 16.3"/><path d="M20 4v7h-7"/>',recalc:'<path d="M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3"/><path d="M18 3v4h-4M6 21v-4h4"/>',inbox:'<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 13h4l2 2h4l2-2h4"/>',wrench:'<path d="M14.5 5.5a4 4 0 0 0 4.9 4.9L11 18.8a2 2 0 1 1-2.8-2.8l8.4-8.4"/>',sparkle:'<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 16v4M17 18h4"/>',eye:'<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>'};
export const plannerIcon=name=>`<span class="di">${iconPaths[name]?`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths[name]}</svg>`:journalIcon(name)}</span>`;
// Один словарь режимов работы (п. 14): задание и график называют режим одинаково.
export const PLANNER_WORK_MODES=WORK_MODES;
// Длительность работы: готовые диапазоны вместо двух пустых полей; границы включены.
export const PLANNER_DURATIONS=[['any','Любая',null,null],['short','до 2 ч',null,2],['mid','2–8 ч',2,8],['long','от 8 ч',8,null]];
export const plannerDurationPreset=state=>(PLANNER_DURATIONS.find(([,,min,max])=>min===(state.durationMin??null)&&max===(state.durationMax??null))||['custom'])[0];
const hoursText=value=>String(value).replace('.',',');
export function plannerDurationLabel(state){
 const preset=PLANNER_DURATIONS.find(([key])=>key===plannerDurationPreset(state));if(preset)return preset[1];
 const {durationMin:min,durationMax:max}=state;
 return min!=null&&max!=null?`${hoursText(min)}–${hoursText(max)} ч`:min!=null?`от ${hoursText(min)} ч`:`до ${hoursText(max)} ч`;
}
// Активные фильтры строкой под шапкой. Каждый снимается крестиком; «Вид» графика сюда не входит.
export function plannerFilterChips(data,state,actor){
 const chips=[];
 if(actor.role!=='engineer'){
  const all=data.profiles.filter(p=>p.role==='engineer'&&p.active!==false),selected=(state.people||[]).filter(id=>all.some(p=>p.id===id)).length;
  if(all.length&&selected<all.length)chips.push({key:'people',label:`Команда: ${selected} из ${all.length}`});
 }
 if(state.status)chips.push({key:'status',label:ORDER_STATUS[state.status]||state.status});
 if(state.workMode)chips.push({key:'workMode',label:PLANNER_WORK_MODES[state.workMode]||state.workMode});
 if(state.warranty&&state.warranty!=='any')chips.push({key:'warranty',label:state.warranty==='yes'?'Гарантия':'Без гарантии'});
 if(state.durationMin!=null||state.durationMax!=null)chips.push({key:'duration',label:plannerDurationLabel(state)});
 return chips;
}
export const plannerFilterCount=(data,state,actor)=>plannerFilterChips(data,state,actor).length;
// Вид графика меняет только картинку и применяется сразу: факт, нерабочее время, легенда.
export const plannerViewMenuHTML=(state,actor)=>`<div class="pw-view-menu" id="pw-view-menu" role="group" aria-labelledby="pw-view-title"><p class="pw-view-title" id="pw-view-title">Вид графика</p>${plannerViewSwitchesHTML(state,actor)}</div>`;
export function plannerViewSwitchesHTML(state,actor){
 const row=(key,title,hint)=>`<label class="pw-switch-row"><span class="pw-switch-text"><strong>${title}</strong>${hint?`<small>${hint}</small>`:''}</span><input type="checkbox" role="switch" data-pw-view="${key}" ${state[key]?'checked':''}><span class="pw-switch" aria-hidden="true"></span></label>`;
 return row('showFact','Показывать факт','GPS и приёмка поверх плана')+(actor.role!=='engineer'?row('hideOffHours','Скрывать нерабочее время','общая шкала по сменам выбранных инженеров')+row('showLegend','Легенда графика',''):'');
}
export const plannerPending=data=>data.orders.filter(o=>o.status==='review').length+data.trips.filter(t=>t.status==='finished').length;
export const plannerPixels=(state,frame)=>frame.closed?72/frame.span:state.zoom==null?state.scale:Math.max(105,((state.calendarHeight||600)-88)/(Math.pow(84,state.zoom/100)/3))/(frame.scaleSpan??frame.span);

export function plannerTickHours(frame,pixelsPerHour,lastDay){
 const hours=[frame.start];
 const step=[1,2,4,6,12,24].find(hours=>hours*pixelsPerHour>=24)||24;
 // The first and last labels extend into the day rather than centering on their ticks.
 const edgeGap=30;
 for(let hour=Math.ceil(frame.start/step)*step;hour<frame.end;hour+=step){
  if((hour-frame.start)*pixelsPerHour>=edgeGap&&(frame.end-hour)*pixelsPerHour>=edgeGap)hours.push(hour);
 }
 if(frame.span*pixelsPerHour>=24&&(lastDay||frame.end!==24))hours.push(frame.end);
 return hours;
}
export const plannerScaleLabel=state=>{
 if(state.viewDays>=14)return 'Недели';if(state.viewDays>=7)return '1 неделя';
 if(state.viewDays<1)return `${Math.max(2,Math.round(state.viewDays*(state.dayHours||24)))} ч`;
 const n=plannerColumns(state)?plannerRowDays(state):Math.round(state.viewDays||1);return `${n} ${daysWord(n)}`;
};
const modes=PLANNER_WORK_MODES;
const status=order=>`<span class="pw-status-badge" data-state="${plannerEscape(order?.status)}">${plannerEscape(ORDER_STATUS[order?.status]||'План')}</span>`;
export function plannerPersonName(data,id){return data.profiles.find(p=>p.id===id)?.full_name||'Сотрудник';}
export function plannerPeople(data,state,actor){
 let ids=state.people;if(actor.role==='engineer'){ids=[actor.id];if(state.colleagues)ids=[...new Set([actor.id,...data.groups.filter(g=>g.people.includes(actor.id)||data.orders.some(o=>o.id===g.order_id&&[o.owner_id,o.curator_id].includes(actor.id))).flatMap(g=>g.people)])];}
 return ids.map(id=>data.profiles.find(p=>p.id===id)||{id,full_name:'Сотрудник'});
}
// boundaries: false — без ручек границ (неделя шкалой: дорожки узкие, часы дня правятся из шапки дня).
export function plannerDayZonesHTML(person,date,frame,px,data,actor,preview=null,{boundaries=true}={}){
 const w=preview||dayWindow(actor.role==='engineer'?actor.id:person,date,data.settings),area=(kind,a,b)=>{a=Math.max(a,frame.start);b=Math.min(b,frame.end);return b>a?`<span class="pw-zone ${kind}" style="top:${(a-frame.start)*px}px;height:${(b-a)*px}px"></span>`:'';},boundary=(kind,h,text)=>{const y=Math.max(frame.start,Math.min(frame.end,h)),editable=actor.role==='admin'&&!data.settings.staffDay?.[person+'|'+date]?.absence&&!data.settings.staffDay?.[person+'|'+date]?.proposed_absence&&['start','tolerance'].includes(kind),label=`<span class="pw-boundary-name">${text} </span>${plannerClock(h)}`;return editable?`<button type="button" class="calendar-boundary pw-day-boundary ${kind}" data-pw="workday-boundary" tabindex="-1" data-boundary="${kind}" data-person="${person}" data-date="${date}" role="slider" aria-label="${kind==='start'?'Начало рабочего дня':'Граница сверхурочных'} · ${plannerEscape(plannerPersonName(data,person))} · ${date}" aria-valuemin="${kind==='start'?0:w.end}" aria-valuemax="${kind==='start'?24-(w.end-w.start)-w.tol:Math.min(24,w.end+8)}" aria-valuenow="${h}" aria-valuetext="${plannerClock(h)}" title="${text} ${plannerClock(h)}. Удерживайте, затем тяните границу. Стрелки — шаг 15 минут" style="top:${(y-frame.start)*px}px"><small>${label}</small></button>`:`<span class="calendar-boundary ${kind}" title="${text} ${plannerClock(h)}" style="top:${(y-frame.start)*px}px"><small>${label}</small></span>`;};
 if(!w)return area('pw-off calendar-off',frame.start,frame.end);
 return area('pw-off calendar-off',frame.start,w.start)+area('pw-off calendar-off',w.ceiling,frame.end)+(actor.role==='engineer'?'':area('pw-tolerance calendar-allowance',w.end,w.ceiling)+(boundaries?boundary('start',w.start,'Начало')+boundary('end',w.end,'Конец')+(w.ceiling>w.end||actor.role==='admin'?boundary('tolerance',w.ceiling,'Сверхурочные'):''):''));
}
// Предупреждения бруска — один список для дня и недели: конфликты (красные) и прочие (жёлтые).
const conflictLabels=(group,data)=>plannerGroupConflicts(group,data).map(c=>c.label);
// Неполные данные (п. 1–2 плана): выезд без экипажа, задание не на маршруте, результат после завершённого выезда.
// Это не конфликт графика: флажок жёлтый, брусок без красной кромки.
const resultMissing=(group,data)=>group.kind==='work'&&!!plannerResultMissing(data.orders?.find(o=>o.id===group.order_id),data);
function planWarnings(row,data){
 const group=row.group,conflicts=conflictLabels(group,data);
 const other=[group.needs_assignment&&'Команда задания не назначена',group.crew_missing&&'Экипаж выезда не назначен',group.off_route&&'Задание не на маршруте выезда',resultMissing(group,data)&&'Выезд завершён · результат не внесён',group.schedule_only&&'Исторический план · экипаж не подтверждён',group.stale&&'План требует проверки',row.trip?.date_to&&row.date>row.trip.date_to&&'Вне периода выезда',group.incomplete&&'Неполное размещение'].filter(Boolean);
 return {conflicts,other,all:[...conflicts,...other]};
}
// Узкий брусок показывает «⚠ N»; полный текст — в подсказке, в панели и в подписи для диктора.
const flagBadge=w=>w.all.length?`<span class="pw-plan-flag" data-tone="${w.conflicts.length?'danger':'warning'}" title="${plannerEscape(w.all.join('\n'))}" aria-hidden="true">${plannerIcon('alert')}${w.all.length}</span>`:'';
// Конфликт назван словами и отмечен ⚠, а не только красным: красным рисуются ещё GPS и «сейчас».
const warningLines=(w,pending=false)=>pending||w.all.length?`<span class="pw-plan-notes">${pending?'<em class="pw-plan-warning">Ожидает отправки</em>':''}${w.conflicts.map(label=>`<em class="pw-plan-warning pw-plan-conflict">${plannerIcon('alert')}${plannerEscape(label)}</em>`).join('')}${w.other.map(text=>`<em class="pw-plan-warning">${text}</em>`).join('')}</span>`:'';
// Подсказка «план — факт» (п. 17): GPS расходится со статусом или временем задания.
const planHint=hint=>`<span class="pw-plan-hint" data-tone="${hint.tone}" title="${plannerEscape(hint.text)}">${plannerIcon('clock')}<span>${plannerEscape(hint.text)}</span></span>`;
const planDensity=height=>height<32?'short':height<65?'compact':height<100?'medium':'roomy';
export const PLANNER_EVENT_ICONS={office:'briefcase',meeting:'users',training:'cap',warehouse:'box',absence:'away'};
// Событие — время человека вне выезда (п. 19–22): тип со значком, название, участники и заявка, если связано.
// Края для растягивания есть только у того, кто может его править; видны у выбранного события.
// Одна разметка бруска (п. 14): что одинаково у бруска на шкале дня, недели шкалой и в списке недели — здесь,
// у каждого вида — только своё оформление. Подпись для диктора и предупреждения везде одни и те же.
const overtimeBadge=b=>b.overtime?'<span class="pw-overtime-badge">Сверхурочно</span>':'';
const EVENT_STATE={in_progress:'active',paused:'paused',review:'review',completed:'complete',cancelled:'cancelled'},STATE_SYMBOL={active:'▶',paused:'Ⅱ',review:'◷',complete:'✓',cancelled:'×',planned:'◷'};
function cardBasics(row,data,state,compact){
 const overtime=effectiveApproved(row.group,row,row.person,data.settings).length>0;
 const picked=plannerSelectionState(row,state.selection,data),w=planWarnings(row,data),conflict=plannerGroupConflicts(row.group,data)[0]?.type||'',when=plannerShort(row.date)+' '+plannerClock(row.start)+'–'+plannerClock(row.end),notes=(overtime?', Сверхурочно':'')+(w.all.length?', '+w.all.join(', '):'');
 const head=`data-pw="part" data-key="${plannerEscape(row.source_key)}" data-part="${plannerEscape(row.id)}" data-person="${row.person}"`,flags=(overtime?' data-overtime="true"':'')+(conflict?` data-conflict="${conflict}"`:'')+(w.all.length?` data-flags="${w.all.length}"`:'');
 if(row.kind==='event'){
  const group=row.group,kind=group.event?.kind||'office',title=plannerEventTitle(group),kindLabel=PLANNER_EVENT_KINDS[kind]||'Событие',people=group.people.length;
  return {picked,w,conflict,head,overtime,kind,kindLabel,title,people,label:kindLabel+' · '+title+', '+when+(people>1?', участников: '+people:'')+(group.event?.series_id?', повторяется':'')+notes,marks:`data-state="${picked}" data-schedule-state="${picked}" data-event-kind="${plannerEscape(kind)}"`,flags};
 }
 const road=row.kind==='road',order=row.order,title=road?'Дорога':`${orderCode(order,row.order_id)} · ${order?.title||'Задание'}`,eventState=EVENT_STATE[order?.status]||'planned',own=partPeople(row,data,compact);
 return {picked,w,conflict,head,overtime,road,order,title,eventState,own,label:title+', '+when+(own.label?', '+own.label:'')+notes,flags,
  marks:`data-state="${picked}" data-schedule-state="${picked}" data-event-state="${eventState}" data-work-kind="${plannerEscape(order?.work_kind||'repair')}" data-status="${order?.status||row.trip?.status||'planned'}"`,booking:row.group.booking?' data-booking="true"':''};
}
// Брусок на шкале: место по времени и по соседям в дорожке.
const cardPlace=(row,top,height)=>`style="top:${top}px;height:${height}px;left:calc((100% - var(--pw-rail,0px) - var(--pw-fact-track,0px))*${(row.slot||0)/(row.slots||1)} + var(--pw-fact-track,0px) + 5px);width:calc((100% - var(--pw-rail,0px) - var(--pw-fact-track,0px))/${row.slots||1} - 10px);right:auto"`;
function eventCard(row,frame,px,data,state,actor){
 const {top,height}=plannerGeometry(row,frame,px),group=row.group,b=cardBasics(row,data,state),{w,kind,title,people}=b;
 const clock=state.weekScale?weekClock:plannerClock,job=data.requests.find(r=>r.id===group.event?.job_id),editable=!!actor&&!group.pending&&plannerEventCanManage(group,actor),whenStart=(state.viewDays>=7?weekDay(row.date)+' · ':'')+clock(row.start);
 const meta=[people>1?people+' чел.':'',job?requestLabel(job):''].filter(Boolean).join(' · ');
 return `<button type="button" class="pw-plan pw-event ${planDensity(height)}${height>=150?' pw-tall':''}" ${b.head} data-start="${row.start}" data-end="${row.end}" ${b.marks} data-editable="${editable}"${b.flags} ${cardPlace(row,top,height)} aria-pressed="${b.picked==='primary'}" aria-label="${plannerEscape(b.label)}"><span class="pw-event-time"><span class="event-clock"${state.weekScale&&(whenStart+clock(row.end)).length>5?' data-clock-long':''}><span>${plannerEscape(whenStart)}</span><span class="pw-clock-end">–${clock(row.end)}</span></span><span class="pw-event-kind">${plannerIcon(PLANNER_EVENT_ICONS[kind]||'briefcase')}<span>${plannerEscape(b.kindLabel)}</span>${group.event?.series_id?`<span class="pw-event-repeat" title="Повторяется">${plannerIcon('repeat')}</span>`:''}</span>${overtimeBadge(b)}${flagBadge(w)}</span><strong class="pw-event-title">${plannerEscape(title)}</strong>${meta?`<span class="pw-event-meta">${plannerEscape(meta)}</span>`:''}${warningLines(w,group.pending)}${editable?'<span class="pw-event-edge" data-edge="start" aria-hidden="true"></span><span class="pw-event-edge" data-edge="end" aria-hidden="true"></span>':''}</button>`;
}
// Неделя шкалой: целый час — «09», иначе «09:30»; дорога — только время, остальное — в подписи для диктора.
const weekClock=h=>h%1?plannerClock(h):String(Math.round(h)).padStart(2,'0');
// Часть, которую делает не вся команда задания (этап 3б): «1 из 2» и кто именно.
function partPeople(row,data,compact=false){
 if(row.kind!=='work')return {html:'',label:''};
 const team=plannerPartPeople(row.group,row),crew=row.group.people.length;if(team.length>=crew)return {html:'',label:''};
 const label=`Эту часть делает ${team.length} из ${crew}: ${team.map(id=>plannerPersonName(data,id)).join(', ')}`;
 return {label,html:`<span class="pw-part-people" title="${plannerEscape(label)}">${plannerIcon('users')}<span>${compact?team.length+'/'+crew:team.length+' из '+crew}</span></span>`};
}
function planCard(row,frame,px,data,state,actor){
 if(row.kind==='event')return eventCard(row,frame,px,data,state,actor);
 const {top,height}=plannerGeometry(row,frame,px),b=cardBasics(row,data,state,state.weekScale),{road,order,title,w,own,eventState}=b,request=data.requests.find(r=>r.id===order?.job_id);
 const clock=state.weekScale?weekClock:plannerClock,whenStart=(state.viewDays>=7?weekDay(row.date)+' · ':'')+clock(row.start),when=whenStart+'–'+clock(row.end);
 // Всё в потоке: строки, которым не хватает места, скрываются целиком по высоте и ширине бруска, а не наезжают друг на друга.
 const body=road
  ?`${plannerIcon('car')}<span class="pw-road-label">${plannerEscape(when)}${state.weekScale?'':' · Дорога · '+plannerEscape(row.trip?.vehicle_label||'Выезд')}</span>${overtimeBadge(b)}${flagBadge(w)}${warningLines(w,row.group.pending)}`
  :`<span class="event-time pw-plan-time"><span class="event-clock"${state.weekScale&&(whenStart+clock(row.end)).length>5?' data-clock-long':''}><span>${plannerEscape(whenStart)}</span><span class="pw-clock-end">–${clock(row.end)}</span></span><span class="event-state-label" data-status-symbol="${STATE_SYMBOL[eventState]}">${plannerEscape(row.group.booking?'Бронь':ORDER_STATUS[order?.status]||'План')}</span>${overtimeBadge(b)}${own.html}${flagBadge(w)}</span><strong class="entity-event-title">${plannerEscape(title)}</strong><span class="entity-event-client">${plannerEscape(request?.clients?.name||modes[order?.work_mode]||'')}</span>${warningLines(w,row.group.pending)}${row.hint?planHint(row.hint):''}<span class="event-footer"><span class="entity-event-kind">${plannerEscape(modes[order?.work_mode]||'Работа')}</span>${request?`<span class="event-request-tag">${plannerEscape(requestLabel(request))}</span>`:''}</span>`;
 return `<button type="button" class="pw-plan ${road?'pw-road entity-road':'event'} ${planDensity(height)}${height>=150?' pw-tall':''}" ${b.head} data-start="${row.start}" data-end="${row.end}" ${b.marks}${b.flags}${b.booking} ${cardPlace(row,top,height)} aria-pressed="${b.picked==='primary'}" aria-label="${plannerEscape(b.label)}">${body}</button>`;
}
export function plannerOverlapRows(rows){
 const result=[];let cluster=[],ends=[],until=-Infinity;
 const finish=()=>{result.push(...cluster.map(r=>({...r,slots:ends.length})));cluster=[];ends=[];};
 for(const r of [...rows].sort((a,b)=>a.start-b.start||b.end-a.end)){if(r.start>=until-1e-7){finish();until=-Infinity;}let slot=ends.findIndex(end=>end<=r.start+1e-7);if(slot<0)slot=ends.length;ends[slot]=r.end;cluster.push({...r,slot});until=Math.max(until,r.end);}finish();return result;
}
export function plannerHitClusters(rows,frame,px,minimum=44){
 const boxes=rows.map(row=>{const box=plannerGeometry(row,frame,px),height=Math.max(minimum,box.height),top=Math.max(0,box.top-(height-box.height)/2);return {top,bottom:top+height,row};}).sort((a,b)=>a.top-b.top||a.row.start-b.row.start),result=[];
 for(const box of boxes){const last=result.at(-1);if(last&&box.top<last.bottom-.001){last.bottom=Math.max(last.bottom,box.bottom);last.rows.push(box.row);}else result.push({top:box.top,bottom:box.bottom,rows:[box.row]});}
 for(const cluster of result)cluster.rows.sort((a,b)=>a.start-b.start);return result;
}
export function plannerPlanHitsHTML(rows,frame,px,clusters=plannerHitClusters(rows,frame,px)){return clusters.map(c=>`<button type="button" class="pw-plan-hit" data-pw="pick-plan" tabindex="-1" data-start="${Math.min(...c.rows.map(r=>r.start))}" data-rows="${plannerEscape(JSON.stringify(c.rows.map(r=>({key:r.source_key,part:r.id,person:r.person}))))}" style="top:${c.top}px;height:${c.bottom-c.top}px" aria-label="Выбрать плановый участок ${plannerClock(Math.min(...c.rows.map(r=>r.start)))}–${plannerClock(Math.max(...c.rows.map(r=>r.end)))}">${c.rows.length>1?'<span>Выбрать · '+c.rows.length+'</span>':''}</button>`).join('');}
function factsHTML(facts,person,frame,px,state){
 if(!state.showFact)return '';
 const rows=facts.filter(f=>f.people.includes(person)&&f.end>frame.start&&f.start<frame.end),extents=new Map();for(const f of rows){const key=f.stay_id||f.source_id,old=extents.get(key);extents.set(key,{start:Math.min(old?.start??Infinity,f.start),end:Math.max(old?.end??-Infinity,f.end)});}const selection=state.selection,selectedParent=selection?.kind==='fact'?selection.parent_id:null;
 return rows.map(f=>{const appearance=plannerFactAppearance(f),box=plannerGeometry(f,frame,px),parent=f.stay_id||f.source_id,selected=selectedParent===parent&&selection.person===person,extent=extents.get(parent),first=f.start===extent.start,last=f.end===extent.end;return `<span class="pw-fact-mark pf-ribbon ${f.kind==='road'?'pw-fact-road pf-road':''} ${first?'pf-ribbon-first':''} ${last?'pf-ribbon-last':''}" data-fact="${plannerEscape(f.id)}" data-start="${f.start}" data-end="${f.end}" data-trip="${plannerEscape(f.trip_id)}" data-date="${f.date}" data-parent="${plannerEscape(parent)}" data-person="${person}" data-selected="${selected}" data-fact-tone="${appearance.tone}" aria-hidden="true" style="top:${box.top}px;height:${box.height}px;--pf-fact-color:${appearance.color}"><span class="pf-part ${appearance.part}" style="inset:0"></span></span>`;}).join('')+plannerFactHitsHTML(rows,person,frame,px,state);
}
export function plannerFactHitsHTML(rows,person,frame,px,state,clusters=plannerHitClusters(rows,frame,px,state.mobile?44:18)){return clusters.map(c=>`<button type="button" class="pw-fact-hit" data-pw="pick-fact" data-start="${Math.min(...c.rows.map(f=>f.start))}" data-facts="${plannerEscape(JSON.stringify([...new Map(c.rows.map(f=>[f.stay_id||f.source_id,f.id])).values()]))}" data-person="${person}" style="top:${c.top}px;height:${c.bottom-c.top}px" aria-label="${plannerEscape(c.rows.map(f=>(f.kind==='road'?'Дорога':'Стоянка')+' · '+plannerClock(f.start)+'–'+plannerClock(f.end)+' · '+plannerFactAppearance(f).label).join('; '))}" title="Факт выезда"></button>`).join('');}

// Клавиатура графика (п. 12): подсказка видна, пока фокус с клавиатуры в графике; для чтения с экрана — описание области.
const PLANNER_KEYS_HTML='<p class="pw-sr" id="pw-keys-help">Стрелки — переход между брусками, фактом и строками дня; Home и End — начало и конец дня, Page Up и Page Down — соседний день. Alt и стрелки вверх или вниз переносят брусок на 15 минут, с Shift — на час; Alt и стрелки влево или вправо — на день. Enter сохраняет перенос, Escape отменяет.</p><div class="pw-keys-hint" aria-hidden="true"><span class="pw-keys-nav"><kbd>↑</kbd><kbd>↓</kbd><kbd>←</kbd><kbd>→</kbd> переход</span><span class="pw-keys-nav"><kbd>Alt</kbd> + стрелки — перенос</span><span class="pw-keys-nav"><kbd>Enter</kbd> — открыть</span><span class="pw-keys-move"><kbd>Alt</kbd> + <kbd>↑</kbd><kbd>↓</kbd> 15 мин, с <kbd>Shift</kbd> — час</span><span class="pw-keys-move"><kbd>Alt</kbd> + <kbd>←</kbd><kbd>→</kbd> день</span><span class="pw-keys-move"><kbd>Enter</kbd> сохранить</span><span class="pw-keys-move"><kbd>Esc</kbd> отменить</span></div>';
const capital=text=>text.charAt(0).toUpperCase()+text.slice(1);
function companyControl(date,data,actor){
 const day=new Date(date+'T12:00:00Z');
 const weekday=capital(new Intl.DateTimeFormat('ru-RU',{weekday:'short',timeZone:'UTC'}).format(day).replace(/\.$/,''));
 const long=capital(new Intl.DateTimeFormat('ru-RU',{weekday:'long',day:'numeric',month:'long',timeZone:'UTC'}).format(day));
 const stack=`<span class="pw-day-date-stack"><small>${plannerEscape(weekday)}</small><strong>${plannerShort(date)}</strong></span>`;
 if(actor.role!=='admin')return `<span class="pw-day-gutter-date" title="${plannerEscape(long)}">${stack}</span>`;
 const working=companyWorking(date,data.settings),override=data.settings.calendar?.[date]!=null;
 const title=long+' · '+(working?'рабочий день':'выходной')+' — Календарь компании';
 return `<button type="button" class="pw-company-day" data-pw="company-day" data-date="${date}" data-working="${working}" data-override="${override}" aria-haspopup="dialog" aria-label="${plannerEscape(title)}" title="${plannerEscape(title)}">${stack}${plannerIcon('down')}</button>`;
}
function companySettingControl(date,data,actor,open,suffix='company'){
 if(actor.role!=='admin')return '';
 const working=companyWorking(date,data.settings),override=data.settings.calendar?.[date]!=null;
 const status=working?'рабочий':'выходной',title='Календарь компании · '+plannerShort(date)+' · '+(working?'рабочий день':'выходной');
 return `<div class="pw-day-window-cell pw-week-company-setting" id="pw-day-settings-${date}-${suffix}"${open?'':' hidden'}><button type="button" class="pw-workday-button pw-company-setting-btn" data-pw="company-day" data-date="${date}" data-working="${working}" data-override="${override}" aria-haspopup="dialog" aria-label="${plannerEscape(title)}" title="${plannerEscape(title)}">${plannerIcon(working?'calendar':'calendar-off')}<span>Компания · ${status}</span>${plannerIcon('down')}</button></div>`;
}
function dayDisclosure(date,label,state,people,data,actor,weekly=false){
 const open=state.dayControlsDate===date,ids=weekly?[...(actor.role==='admin'?['pw-day-settings-'+date+'-company']:[]),...people.map(p=>'pw-day-settings-'+date+'-'+p.id)]:['pw-day-settings-'+date];
 const working=companyWorking(date,data.settings),override=data.settings.calendar?.[date]!=null;
 return `<button type="button" class="pw-day-disclosure ${weekly?'pw-week-disclosure':'calendar-date-pill'}" data-pw="day-toggle" data-date="${date}" data-working="${working}" data-override="${override}" aria-expanded="${open}" aria-controls="${plannerEscape(ids.join(' '))}" aria-label="Настройки дня · ${plannerEscape(label.replace(/<[^>]*>/g,' '))}">${label}${plannerIcon('down')}</button>`;
}
function workDayControl(person,date,data,actor){
 const w=dayWindow(person,date,data.settings),manager=actor.role==='admin',label=w?plannerClock(w.start)+'–'+plannerClock(w.end):plannerWindowLabel(person,date,data.settings),content=plannerIcon(w?'calendar':'calendar-off')+'<span>'+label+'</span>';
 return `<div class="pw-day-window-cell" data-person="${person}">${manager?`<button type="button" class="pw-workday-button" data-pw="workday-edit" data-person="${person}" data-date="${date}" data-closed="${!w}" aria-haspopup="dialog" aria-label="${w?'Изменить рабочие часы':'Настроить день'} · ${plannerEscape(plannerPersonName(data,person))} · ${date}">${content}${plannerIcon('down')}</button>`:`<span class="pw-workday-status">${content}</span>`}</div>`;
}
function weekEvent(row,data,state){
 const b=cardBasics(row,data,state,true);
 return `<div class="pw-week-pair pw-week-event-pair" data-event="${plannerEscape(row.group.event_id||'')}"><div class="pw-week-pair-title">${plannerIcon(PLANNER_EVENT_ICONS[b.kind]||'briefcase')}${plannerEscape(b.kindLabel)}</div><div class="pw-week-pair-body pw-week-plan-only"><div class="pw-week-plans"><button type="button" class="pw-plan pw-week-plan pw-event" ${b.head} ${b.marks}${b.flags} aria-pressed="${b.picked==='primary'}" aria-label="${plannerEscape(b.label)}"><span class="pw-week-plan-time"><span>${plannerClock(row.start)}–${plannerClock(row.end)}</span>${overtimeBadge(b)}</span><strong>${plannerEscape(b.title)}</strong>${warningLines(b.w)}</button></div></div></div>`;
}
function weekPlan(row,data,state){
 const b=cardBasics(row,data,state,true);
 return `<button type="button" class="pw-plan pw-week-plan ${b.road?'pw-road entity-road':'event'}" ${b.head} ${b.marks}${b.flags}${b.booking} aria-pressed="${b.picked==='primary'}" aria-label="${plannerEscape(b.label)}"><span class="pw-week-plan-time"><span>${plannerClock(row.start)}–${plannerClock(row.end)}</span>${overtimeBadge(b)}${b.own.html}</span><strong>${plannerEscape(b.title)}</strong>${warningLines(b.w)}</button>`;
}
function weekPairs(rows,summaries,data,state){
 const pairs=new Map();for(const row of rows){const id=row.kind==='event'?row.source_key:row.trip_id?'trip:'+row.trip_id:'order:'+(row.order_id||row.source_key);if(!pairs.has(id))pairs.set(id,{trip_id:row.trip_id,event:row.kind==='event',rows:[],summary:null});pairs.get(id).rows.push(row);}
 for(const summary of summaries){const id='trip:'+summary.trip_id;if(!pairs.has(id))pairs.set(id,{trip_id:summary.trip_id,rows:[],summary:null});pairs.get(id).summary=summary;}
 return [...pairs.values()].sort((a,b)=>Math.min(a.summary?.start??24,...a.rows.map(r=>r.start))-Math.min(b.summary?.start??24,...b.rows.map(r=>r.start))||String(a.trip_id).localeCompare(String(b.trip_id))).map(pair=>{
  if(pair.event)return weekEvent(pair.rows[0],data,state);
  const trip=data.trips.find(t=>t.id===pair.trip_id),ordered=pair.rows.sort((a,b)=>a.start-b.start||a.end-b.end),vehicle=trip?.vehicle_label||trip?.vehicles?.plate||trip?.vehicles?.name,title=pair.trip_id?tripLabel(trip,pair.trip_id)+' · '+(vehicle||plannerClock(ordered[0]?.start??pair.summary.start)+'–'+plannerClock(ordered.at(-1)?.end??pair.summary.end)):'Без выезда',hiddenPlan=pair.summary&&data.groups.some(g=>g.trip_id===pair.trip_id&&g.people.includes(pair.summary.person)&&g.parts.some(p=>p.date===pair.summary.date));
  return `<div class="pw-week-pair" data-trip="${plannerEscape(pair.trip_id||'')}"><div class="pw-week-pair-title">${plannerEscape(title)}</div><div class="pw-week-pair-body${state.showFact?'':' pw-week-plan-only'}"><div class="pw-week-plans">${ordered.length?ordered.map(r=>weekPlan(r,data,state)).join(''):`<span class="pw-week-empty">${hiddenPlan?'План скрыт фильтрами':'План отсутствует'}</span>`}</div>${state.showFact?(pair.summary?weekFact(pair.summary,state):`<span class="pw-week-empty pw-week-no-fact">${pair.trip_id?'Пока нет факта':'Без выезда'}</span>`):''}</div></div>`;
 }).join('');
}
function weekTimeline(data,state,actor,people,rows,facts){
 const summaries=state.showFact?plannerFactDays(facts.filter(f=>f.date>=state.from&&f.date<=state.to),people.map(p=>p.id)):[],absences=viewAbsences(data,state,people);
 let html='';for(const week of plannerWeeks(state.from,state.to)){
  const {from:first,to:end,visibleFrom,visibleTo}=week,partial=first!==visibleFrom||end!==visibleTo;
  html+=`<section class="week-block" data-date="${first}" data-until="${end}" data-visible-from="${visibleFrom}" data-visible-to="${visibleTo}"><div class="calendar-date-overlay pw-week-date"><span class="calendar-date-pill" ${partial?`title="Показано ${weekRange(visibleFrom,visibleTo)}"`:''}>Неделя · ${weekRange(first,end)}${partial?`<span class="pw-sr"> · Показано ${weekRange(visibleFrom,visibleTo)}</span>`:''}</span></div>`;
  for(let date=visibleFrom;date<=visibleTo;date=plannerDate(date,1)){
   const dayFacts=summaries.filter(f=>f.date===date),dayRows=rows.filter(r=>r.date===date),label=new Intl.DateTimeFormat('ru-RU',{weekday:'short',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'));
   // Под днём — загрузка всех людей: кто свободен в этот день, видно без переключения человека.
   const loads=people.length?weekLoads(date,people,data):'',opened=state.dayControlsDate===date;
   html+=`<div class="week-body pw-week-day" data-date="${date}"><div class="week-spacer pw-week-day-label">${dayDisclosure(date,'<strong>'+plannerEscape(label)+'</strong><span>'+plannerShort(date)+'</span>',state,people,data,actor,true)}${loads?`<div class="pw-week-row-loads" role="group" aria-label="Загрузка в этот день">${loads}</div>`:''}</div>${people.map(p=>{const pairs=weekPairs(dayRows.filter(r=>r.person===p.id),dayFacts.filter(f=>f.person===p.id),data,state);return `<div class="week-lane pw-week-day-lane" data-person="${p.id}">${companySettingControl(date,data,actor,opened,'company-'+p.id)}${workDayControl(p.id,date,data,actor).replace('class="pw-day-window-cell"','class="pw-day-window-cell pw-week-day-settings" id="pw-day-settings-'+date+'-'+p.id+'"'+(opened?'':' hidden'))}${weekAbsence(p.id,date,data,state,absences)}${pairs||(plannerAbsenceDay(p.id,date,data.settings)?'':`<span class="pw-week-empty">${dayWindow(p.id,date,data.settings)?'Нет размещений':'Выходной'}</span>`)}</div>`;}).join('')}</div>`;
  }html+='</section>';
 }return html;
}
// Неделя шкалой (п. 18): дни колонками на одной шкале времени, у каждого дня — дорожки людей.
// Внутри дорожки — те же зоны рабочего дня, бруски, отсутствие и факт, что в дне. Телефон оставляет список.
export const PLANNER_WEEK_HEAD=76,PLANNER_WEEK_LANE_MIN=64,PLANNER_WEEK_LANE_SOFT=56;
export function plannerWeekFrame(dates,data,actor,facts,state,people){
 const frames=dates.map(date=>plannerDayFrame(date,data,actor,state.showFact?facts:[],{hideOffHours:state.hideOffHours,people})).filter(f=>!f.closed);
 if(!frames.length)return {start:7,end:17,span:10,closed:true};
 const start=Math.min(...frames.map(f=>f.start)),end=Math.max(...frames.map(f=>f.end));
 return {start,end,span:Math.max(.25,end-start),closed:false};
}
// Шкала недели помещается в окно графика: час не мельче 22 px.
export const plannerWeekPixels=(state,frame)=>Math.max(22,((state.calendarHeight||600)-64-PLANNER_WEEK_HEAD-16)/frame.span);
// Загрузка людей в день — в шапке дня недели шкалой и в строке дня списка недели на телефоне:
// процент рабочего фонда дня; отсутствие — причиной, нерабочий день человека — «—». Весь день выходной — пусто.
// Загрузка человека в день: доля рабочего фонда дня, тон (больше 100 % или работа без фонда — «over»),
// подпись (отсутствие — причиной, нерабочий день — «—») и подсказка с часами.
function dayLoad(person,date,data){
 const load=plannerWorkload(data,person,date,date),pct=load.capacity?Math.round(load.busy/load.capacity*100):load.busy>0?100:0,tone=!load.capacity&&load.busy>0||pct>100?'over':pct>=85?'high':'ok',absent=plannerAbsenceDay(person,date,data.settings);
 const closedText=absent?plannerAbsenceLabel(absent.reason).toLowerCase():load.busy>0?hoursMinutes(load.busy)+' ч':'—';
 const closedTitle=absent?(load.busy>0?hoursMinutes(load.busy)+' ч · ':'')+plannerAbsenceLabel(absent.reason):load.busy>0?hoursMinutes(load.busy)+' ч · выходной':'выходной';
 return {pct,tone,text:load.capacity?pct+'%':closedText,title:plannerPersonName(data,person)+': '+(load.capacity?hoursMinutes(load.busy)+' из '+hoursMinutes(load.capacity)+' ч · '+pct+' %':closedTitle)};
}
function weekLoads(date,people,data){
 if(!people.some(p=>dayWindow(p.id,date,data.settings)||plannerWorkload(data,p.id,date,date).busy>0))return '';
 return people.map(p=>{const l=dayLoad(p.id,date,data);return `<span class="pw-week-load" data-person="${p.id}" data-load="${l.tone}" title="${plannerEscape(l.title)}"><span><b>${plannerEscape(initials(plannerPersonName(data,p.id)))}</b> ${plannerEscape(l.text)}</span><i style="width:${Math.min(100,l.pct)}%"></i></span>`;}).join('');
}
function weekDayHead(date,people,data,state,actor,today){
 const label=new Intl.DateTimeFormat('ru-RU',{weekday:'short',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z')),open=people.some(p=>dayWindow(p.id,date,data.settings));
 const loads=weekLoads(date,people,data),opened=state.dayControlsDate===date;
 const settings=companySettingControl(date,data,actor,opened)+people.map(p=>workDayControl(p.id,date,data,actor).replace('class="pw-day-window-cell"','class="pw-day-window-cell pw-week-day-settings" id="pw-day-settings-'+date+'-'+p.id+'"'+(opened?'':' hidden'))).join('');
 return `<div class="pw-week-day-head" data-date="${date}" data-today="${date===today}" data-closed="${!open}"><div class="pw-week-day-label">${dayDisclosure(date,'<strong>'+plannerEscape(label)+'</strong><span>'+plannerShort(date)+'</span>',state,people,data,actor,true)}${date===today?'<span class="pw-today-chip">сегодня</span>':open?'':'<span class="pw-week-off">выходной</span>'}</div>${loads?`<div class="pw-week-loads">${loads}</div>`:''}${settings?`<div class="pw-week-settings">${settings}</div>`:''}</div>`;
}
function weekScale(data,state,actor,people,rows,facts){
 const nowLocal=state.nowLocal||plannerLocalTime(Date.now()),today=nowLocal.date,now=nowLocal.hour,ids=people.map(p=>p.id),absences=viewAbsences(data,state,people);
 // Бруски — как в дне: время без дня недели, его уже показывает колонка.
 const cardState={...state,viewDays:1,weekScale:true},n=plannerRowDays(state);
 // У блоков 2–6 дней колонки одной ширины: короткий последний блок не растягивает свои дни.
 const periodDays=Math.round((Date.parse(state.to)-Date.parse(state.from))/864e5)+1,width=n>=7?null:Math.min(n,periodDays);
 let html='';
 // Неделя — календарные недели; 2–6 дней — блоки подряд от начала периода (последний может быть короче).
 for(const week of plannerDayBlocks(state.from,state.to,n)){
  const {from:first,to:end,visibleFrom,visibleTo}=week,partial=n>=7&&(first!==visibleFrom||end!==visibleTo),dates=[];
  for(let date=visibleFrom;date<=visibleTo;date=plannerDate(date,1))dates.push(date);
  const frame=plannerWeekFrame(dates,data,actor,facts,state,ids),px=plannerWeekPixels(state,frame),height=frame.span*px,hours=plannerTickHours(frame,px,true);
  const nowIn=dates.includes(today)&&now>frame.start&&now<frame.end,nowTop=(now-frame.start)*px;
  const axis=hours.map(h=>`<span data-hour="${h}" class="pw-tick tick${h===frame.start?' first':''}${h===frame.end?' last':''}" style="top:${(h-frame.start)*px}px">${plannerClock(h)}</span>`).join('')
   +(nowIn?`<span class="pw-week-now-label" style="top:${nowTop}px">${plannerClock(Math.floor(now*4)/4)}</span>`:'');
  const lane=(p,date,dayFacts,closed)=>{const work=rows.filter(r=>r.date===date&&r.person===p.id),hasFacts=state.showFact&&dayFacts.some(f=>f.people.includes(p.id));
   return `<div class="pw-week-day-lane pw-lane person-lane${hasFacts?' pw-has-fact':''}" data-person="${p.id}"${data.eventsReady&&plannerEventCanCreate(actor,p.id)&&(!closed||actor.role==='admin')?' data-create="true"':''}>${plannerDayZonesHTML(p.id,date,frame,px,data,actor,null,{boundaries:false})}${plannerAbsenceBlockHTML(p.id,date,frame,px,data,state,absences)}<div class="pw-plan-area pf-edge-plan-layer">${plannerOverlapRows(work).map(r=>planCard(state.showFact?{...r,hint:plannerPlanHint(r,dayFacts,nowLocal)}:r,frame,px,data,cardState,actor)).join('')}</div>${factsHTML(dayFacts,p.id,frame,px,state)}</div>`;};
  const column=date=>{
   const dayFacts=facts.filter(f=>f.date===date),closed=!people.some(p=>dayWindow(p.id,date,data.settings));
   return `<div class="pw-week-day pw-week-col" data-date="${date}" data-start="${frame.start}" data-end="${frame.end}" data-scale="${px}" data-closed="${closed}" data-today="${date===today}">${people.map(p=>lane(p,date,dayFacts,closed)).join('')}${date===today&&nowIn?`<i class="pw-week-now" style="top:${nowTop}px" aria-hidden="true"></i>`:''}</div>`;
  };
  const label=n>=7?'Неделя':dates.length+' '+daysWord(dates.length),range=n>=7?weekRange(first,end):dates.length>1?weekRange(visibleFrom,visibleTo):plannerShort(visibleFrom);
  html+=`<section class="week-block pw-week-scale" data-days="${n}" data-date="${first}" data-until="${end}" data-visible-from="${visibleFrom}" data-visible-to="${visibleTo}" data-start="${frame.start}" data-end="${frame.end}" data-scale="${px}" style="--pw-week-days:${width??dates.length};--pw-week-people:${people.length};--pw-hour:${px}px;--hour:${px}px">`
   +`<div class="pw-week-scale-head"><div class="pw-week-range"${partial?` title="Показано ${weekRange(visibleFrom,visibleTo)}"`:''}><strong>${label}</strong><span>${range}</span>${partial?`<span class="pw-sr"> · Показано ${weekRange(visibleFrom,visibleTo)}</span>`:''}</div>${dates.map(date=>weekDayHead(date,people,data,state,actor,today)).join('')}</div>`
   +`<div class="pw-week-scale-body" style="height:${height}px;--pw-grid-offset:${-(frame.start%1)*px}px"><div class="pw-time-axis time-lane">${axis}</div>${dates.map(column).join('')}</div></section>`;
 }
 return html+`<span class="pw-sr">${n>=7?'Неделя шкалой':n+' '+daysWord(n)+' рядом'}: дни колонками, у каждого дня — дорожки людей.</span>`;
}
// Часы дня у дорожки: «07:00–16:00 · до 17:00»; для закрытого дня — «Выходной».
export function plannerWindowLabel(person,date,settings){
 const w=dayWindow(person,date,settings),row=settings.staffDay?.[person+'|'+date],absent=plannerAbsenceDay(person,date,settings),what=absent?plannerAbsenceLabel(absent.reason):'';
 // Отсутствие (этап 2): закрытый день — причина вместо «Выходной», с часа — «· отпуск с 12:00», запрос — «· запрос: отпуск».
 if(absent&&!absent.requested&&!w)return what+(companyWorking(date,settings)?'':' · выходной');
 return (w?plannerClock(w.start)+'–'+plannerClock(w.end)+(w.ceiling>w.end?' · до '+plannerClock(w.ceiling):''):'Выходной')
  +(absent?absent.requested?' · запрос: '+what.toLowerCase()+(absent.partial?' с '+plannerClock(absent.from):''):' · '+what.toLowerCase()+' с '+plannerClock(absent.from):'')
  +(row?.proposed_end_h!=null&&!row?.proposed_absence?' · запрос':'');
}
// Отсутствие в дорожке дня (этап 2): штриховка на отсутствующую часть, подпись — причина; запрос — пунктиром.
export function plannerAbsenceBlockHTML(person,date,frame,px,data,state,absences=[]){
 const day=plannerAbsenceDay(person,date,data.settings);if(!day)return '';
 const a=Math.max(day.from,frame.start),b=Math.min(day.to,frame.end);if(b<=a)return '';
 const entity=absences.find(x=>x.person===person&&x.from<=date&&x.to>=date),id=entity?.id||'absence:'+person+':'+date,selected=state.selection?.kind==='absence'&&state.selection.id===id;
 const what=plannerAbsenceLabel(day.reason)+(day.partial?' с '+plannerClock(day.from):''),title=plannerAbsenceTitle(entity||{...day,from:date,to:date,partial:day.partial?day.from:null},plannerPersonName(data,person));
 return `<button type="button" class="pw-absence" data-pw="absence" data-id="${plannerEscape(id)}" data-person="${person}" data-date="${date}" data-reason="${day.reason}" data-requested="${day.requested}" aria-pressed="${selected}" style="top:${(a-frame.start)*px}px;height:${(b-a)*px}px" aria-label="${plannerEscape(title)}"><span class="pw-absence-label">${plannerIcon('away')}<span>${plannerEscape(day.requested?'Запрос: '+what.toLowerCase():what)}</span></span></button>`;
}
function weekAbsence(person,date,data,state,absences){
 const day=plannerAbsenceDay(person,date,data.settings);if(!day)return '';
 const entity=absences.find(x=>x.person===person&&x.from<=date&&x.to>=date),id=entity?.id||'absence:'+person+':'+date,selected=state.selection?.kind==='absence'&&state.selection.id===id;
 const title=plannerAbsenceTitle(entity||{...day,from:date,to:date,partial:day.partial?day.from:null},plannerPersonName(data,person));
 return `<button type="button" class="pw-week-absence" data-pw="absence" data-id="${plannerEscape(id)}" data-person="${person}" data-date="${date}" data-reason="${day.reason}" data-requested="${day.requested}" aria-pressed="${selected}" aria-label="${plannerEscape(title)}">${plannerIcon('away')}<span><strong>${plannerEscape((day.requested?'Запрос: ':'')+plannerAbsenceLabel(day.reason))}</strong><small>${day.partial?'с '+plannerClock(day.from):'весь день'}</small></span></button>`;
}
const hoursMinutes=hours=>{const m=Math.round(Math.max(0,hours)*60);return Math.floor(m/60)+':'+String(m%60).padStart(2,'0');};
// Отсутствия вокруг показанного периода: чтобы у отпуска, начатого раньше, были верные даты и один id.
const viewAbsences=(data,state,people)=>plannerAbsences(data.settings,people.map(p=>p.id),plannerDate(state.from,-62),plannerDate(state.to,62));
const initials=name=>String(name||'').split(/\s+/).filter(Boolean).slice(0,2).map(word=>word[0]).join('').toUpperCase()||'?';
// Загрузка человека за период: «занято из фонда · %», порог для цвета и предупреждения без повторов
// (общее пересечение двух брусков считается один раз, чужие пересечения — у их хозяина).
function laneLoad(p,data,state,rows){
 const load=plannerWorkload(data,p.id,state.from,state.to),pct=load.capacity?Math.round(load.busy/load.capacity*100):0,tone=!load.capacity&&load.busy>0||pct>100?'over':pct>=85?'high':'ok',absent=plannerAbsenceHours(data.settings,[p.id],state.from,state.to).total;
 const flagged=[...new Set([...new Map(rows.filter(r=>r.person===p.id).map(r=>[r.source_key,r])).values()].flatMap(r=>[...plannerGroupConflicts(r.group,data).filter(c=>!c.person||c.person===p.id).map(c=>c.label),...planWarnings(r,data).other]))];
 // Нет рабочих часов (весь период в отсутствии), а работа стоит — перегрузка, а не «0 %».
 return {pct,pctText:load.capacity?pct+' %':'—',tone,flagged,absent,capacity:load.capacity,office:load.office,officePct:load.capacity?Math.min(pct,Math.round(Math.min(load.office,load.busy)/load.capacity*100)):0,text:load.capacity?`${hoursMinutes(load.busy)} из ${hoursMinutes(load.capacity)} ч · ${pct} %`:`${hoursMinutes(load.busy)} ч · нет рабочих часов`};
}
const crewFlag=flagged=>flagged.length?`<span class="pw-crew-flag" title="${plannerEscape(flagged.join('\n'))}" aria-hidden="true">${plannerIcon('alert')}${flagged.length}</span>`:'';
// Шапка дорожки (п. 11): инициалы, «занято из фонда · %», цвет полосы по порогу, число предупреждений.
function crewCell(p,data,state,rows){
 const {pct,tone,flagged,text,office,officePct,absent}=laneLoad(p,data,state,rows),officeText=(office>0?' · офис '+hoursMinutes(office):'')+(absent>0?' · отсутствие '+hoursMinutes(absent):'');
 return `<button type="button" class="pw-crew crew-cell${pct>100?' overcapacity':''}" data-pw="person" data-person="${p.id}" data-load="${tone}" aria-label="${plannerEscape(p.full_name+'. Загрузка '+text+officeText+(flagged.length?'. Предупреждений: '+flagged.length:''))}"><span class="pw-avatar" aria-hidden="true">${plannerEscape(initials(p.full_name))}</span><span class="pw-crew-text"><strong>${plannerEscape(p.full_name)}</strong><span class="load-value">${text}${officeText?`<span class="pw-load-office">${officeText}</span>`:''}</span></span>${crewFlag(flagged)}<span class="load-track" aria-hidden="true"><span class="load-fill" style="width:${Math.min(100,pct)-Math.min(100,officePct)}%"></span>${officePct>0?`<span class="load-fill pw-load-fill-office" style="width:${Math.min(100,officePct)}%"></span>`:''}</span><small class="calendar-person-window calendar-person-hours" hidden></small></button>`;
}
// Телефон (п. 9): все люди кнопками над графиком; нажатие листает к дорожке человека.
export function plannerPeopleChipsHTML(data,state,actor,rows){
 const people=plannerPeople(data,state,actor);if(!people.length)return '';
 return `<div class="pw-lane-switch" role="group" aria-label="Люди на графике">${people.map((p,i)=>{const {pctText,tone,flagged,text}=laneLoad(p,data,state,rows);return `<button type="button" class="pw-person-chip" data-pw="focus-person" data-person="${p.id}" data-load="${tone}" aria-pressed="${i===0}" aria-label="${plannerEscape(p.full_name+'. Загрузка '+text+(flagged.length?'. Предупреждений: '+flagged.length:''))}"><span class="pw-avatar" aria-hidden="true">${plannerEscape(initials(p.full_name))}</span><span class="pw-person-name">${plannerEscape(String(p.full_name||'').split(/\s+/)[0])}</span><span class="pw-person-load">${pctText}</span>${crewFlag(flagged)}</button>`;}).join('')}</div>`;
}
// Строка дня (п. 2, 4): закреплена под шапкой, единая дата в липком жёлобе слева, у каждой дорожки — её рабочие часы.
// Часы для показа: основное окно и «· до 17:00» отдельно, чтобы узкая дорожка прятала хвост, а не наезжала.
function hoursHTML(label,extra=0){const [main,...rest]=label.split(' · ');return `<span class="pw-hours-main">${plannerEscape(main)}</span>${rest.length?`<span class="pw-hours-tail"> · ${plannerEscape(rest.join(' · '))}</span>`:''}${extra?`<span class="pw-hours-extra"> · ${hoursMinutes(extra)} сверхурочно</span>`:''}`;}
// Строка дня (п. 2, 4): закреплена под шапкой, дата и «сегодня», у каждой дорожки — её рабочие часы
// и загрузка дня (тот же процент и тон, что в шапке недели и в строке списка на телефоне).
function dayBar(date,data,actor,state,people,today){
 return `<div class="pw-day-bar" data-today="${date===today}"><div class="pw-day-bar-gutter">${companyControl(date,data,actor)}</div>${people.map((p,i)=>{const extra=approvedHoursForDay(p.id,date,data);
  const base=plannerWindowLabel(p.id,date,data.settings),label=base+(extra?' · '+hoursMinutes(extra)+' сверхурочно':''),open=!!dayWindow(p.id,date,data.settings);return `<div class="pw-day-bar-cell" data-person="${p.id}">${i===0&&date===today?'<span class="pw-today-chip">сегодня</span>':''}${open?(l=>`<span class="pw-day-load" data-load="${l.tone}" title="${plannerEscape(l.title)}">${plannerEscape(l.text)}</span><i class="pw-day-load-bar" data-load="${l.tone}" aria-hidden="true"><b style="width:${Math.min(100,l.pct)}%"></b></i>`)(dayLoad(p.id,date,data)):''}${actor.role==='admin'?`<button type="button" class="pw-day-hours" data-pw="workday-edit" data-person="${p.id}" data-date="${date}" data-closed="${!open}" data-extra="${extra>0}" aria-haspopup="dialog" aria-label="${open?'Изменить рабочие часы':'Настроить день'} · ${plannerEscape(plannerPersonName(data,p.id))} · ${date} · ${plannerEscape(label)}">${hoursHTML(base,extra)}${plannerIcon('down')}</button>`:`<span class="pw-day-hours" data-extra="${extra>0}" title="${plannerEscape(label)}">${hoursHTML(base,extra)}</span>`}</div>`;}).join('')}</div>`;
}
const bandHour=h=>h%1?plannerClock(h):String(h).padStart(2,'0');
// Ночь свёрнута в полосу (п. 6): над и под рабочими часами, раскрывается нажатием только у этого дня.
function nightBand(date,from,to,edge,open=false){
 const range=open?'':bandHour(from)+'–'+bandHour(to),action=open?'Свернуть нерабочее время':`Показать нерабочее время ${plannerClock(from)}–${plannerClock(to)}`;
 return `<button type="button" class="pw-night" data-pw="night" data-date="${date}" data-edge="${edge}" aria-expanded="${open}" aria-label="${action} · ${plannerShort(date)}"><span class="pw-night-time">${range}</span><span class="pw-night-label">${open?'свернуть нерабочее время':'нерабочее время'}${plannerIcon('down')}</span></button>`;
}
// Полоса у шкалы: рабочие часы и сверхурочные, если они общие у показанных людей.
function axisWindow(date,frame,px,people,data){
 const windows=people.map(p=>dayWindow(p.id,date,data.settings));
 if(!windows.length||windows.some(w=>!w))return '';
 const start=Math.min(...windows.map(w=>w.start)),end=Math.max(...windows.map(w=>w.end)),ceiling=Math.max(...windows.map(w=>w.ceiling)),part=(kind,a,b)=>{a=Math.max(a,frame.start);b=Math.min(b,frame.end);return b>a?`<span class="pw-axis-window ${kind}" style="top:${(a-frame.start)*px}px;height:${(b-a)*px}px"></span>`:'';};
 return part('work',start,end)+part('tolerance',end,ceiling);
}
export function plannerTimelineHTML(data,state,actor,rows,facts){
 const people=plannerPeople(data,state,actor),dayCount=Math.round((Date.parse(state.to)-Date.parse(state.from))/86400000)+1;
 // Дни рядом (неделя шкалой, 2–6 дней): люди сверху — сводка за период, а не колонки.
 const scale=plannerColumns(state);
 let html=`<div class="pw-crew-head crew-head${scale?' pw-crew-week':''}"><div class="pw-time-head time-head">${scale?'Люди':state.viewDays>=7?'День':'Время'}</div>${people.map(p=>crewCell(p,data,state,rows)).join('')}</div>`;
 if(!people.length)return '<div class="pw-empty"><h3>Выберите инженеров</h3><button type="button" class="btn" data-pw="filters">Открыть фильтры</button></div>';
 // Дни рядом — на компьютере и планшете (неделя шкалой и 2–6 дней); на телефоне неделя — список по дням.
 if(plannerColumns(state))return html+weekScale(data,state,actor,people,rows,facts);
 if(state.viewDays>=7)return html+weekTimeline(data,state,actor,people,rows,facts);
 const nowLocal=state.nowLocal||plannerLocalTime(Date.now()),today=nowLocal.date,openNights=state.openNights||[],absences=viewAbsences(data,state,people);let folded=false;
 for(let date=state.from,guard=0;date<=state.to&&guard++<367;date=plannerDate(date,1)){
  const compact=plannerDayFrame(date,data,actor,state.showFact?facts:[],{hideOffHours:state.hideOffHours,people:people.map(p=>p.id)}),partial=!compact.closed&&(compact.start>0||compact.end<24),open=(partial||compact.closed&&actor.role==='admin')&&openNights.includes(date);
  const frame=open?{start:0,end:24,span:24,closed:false,scaleSpan:compact.scaleSpan??compact.span}:compact,px=plannerPixels(state,frame),height=frame.span*px,hours=plannerTickHours(frame,px,date===state.to);
  folded||=partial&&!open;
  const customWindow=people.some(p=>{const row=data.settings.staffDay?.[p.id+'|'+date];const w=dayWindow(p.id,date,data.settings);return (row?.start_h!=null||row?.end_h!=null)&&!!w||!w&&(rows.some(r=>r.person===p.id&&r.date===date)||state.showFact&&facts.some(f=>f.date===date&&f.people.includes(p.id))); }),dayFacts=facts.filter(f=>f.date===date);
  const lanes=people.map(p=>{const work=rows.filter(r=>r.date===date&&r.person===p.id),hasFacts=state.showFact&&dayFacts.some(f=>f.people.includes(p.id));return `<div class="pw-lane person-lane${hasFacts?' pw-has-fact':''}" data-person="${p.id}"${(!frame.closed||actor.role==='admin')&&data.eventsReady&&plannerEventCanCreate(actor,p.id)?' data-create="true"':''}>${plannerDayZonesHTML(p.id,date,frame,px,data,actor)}${plannerAbsenceBlockHTML(p.id,date,frame,px,data,state,absences)}<div class="pw-plan-area pf-edge-plan-layer">${plannerOverlapRows(work).map(r=>planCard(state.showFact?{...r,hint:plannerPlanHint(r,dayFacts,nowLocal)}:r,frame,px,data,state,actor)).join('')}${state.mobile?plannerPlanHitsHTML(work,frame,px):''}</div>${factsHTML(dayFacts,p.id,frame,px,state)}</div>`;}).join('');
  const axis=frame.closed?(actor.role==='admin'?`<button type="button" class="pw-closed-day" data-pw="night" data-date="${date}" aria-label="Показать часы выходного · ${plannerShort(date)}" title="Показать часы выходного для работы или событий">Выходной</button>`:'<span class="pw-closed-day">Выходной</span>'):axisWindow(date,frame,px,people,data)+[...hours].map(h=>`<span data-hour="${h}" class="pw-tick tick${h===frame.start?' first':''}${h===frame.end?' last':''}" style="top:${(h-frame.start)*px}px">${plannerClock(h)}</span>`).join('');
  html+=`<section class="pw-day calendar-day" data-date="${date}" data-start="${frame.start}" data-end="${frame.end}" data-scale="${px}" data-scale-span="${frame.scaleSpan??frame.span}" data-closed="${frame.closed}" data-custom-window="${customWindow}" data-night="${open?'open':partial?'folded':'none'}">`
   +dayBar(date,data,actor,state,people,today)
   +(open?nightBand(date,0,24,'all',true):partial&&compact.start>0?nightBand(date,0,compact.start,'top'):'')
   +`<div class="pw-day-body day-body" style="height:${height}px;--pw-hour:${px}px;--hour:${px}px;--pw-grid-offset:${-(frame.start%1)*px}px"><div class="pw-time-axis time-lane">${axis}</div>${lanes}</div>`
   +(partial&&!open&&compact.end<24?nightBand(date,compact.end,24,'bottom'):'')+'</section>';
 }
 return html+`<span class="pw-sr">В периоде ${dayCount} ${daysWord(dayCount)}. ${folded?'Нерабочее время свёрнуто: кнопки над и под днём показывают его.':'Шкала от 00:00 до 24:00.'}</span>`;
}
export function plannerHeaderHTML(data,state,actor){
 const chips=plannerFilterChips(data,state,actor),icon=plannerIcon,esc=plannerEscape;
 // Число на «Рабочем обзоре» — сумма очереди «Требует решения», тон — самой срочной строки.
 const attention=state.attention||{count:plannerPending(data),tone:'warning'};
 const filters=`<button type="button" class="btn toolbar-filter ribbon-icon" data-pw="filters" aria-label="Открыть мультифильтр" aria-expanded="false" aria-controls="pw-filter-panel" ${chips.length?'aria-describedby="pw-filters-count"':''}>${icon('filter')}<span class="pw-action-label">Фильтры</span><span class="badge accent" ${!chips.length?'hidden':''}>${chips.length}</span>${chips.length?`<span class="sr-only" id="pw-filters-count">Активных условий: ${chips.length}</span>`:''}</button>`;
 const overview=`<button type="button" class="btn mobile-overview ribbon-icon" data-pw="overview" aria-label="Открыть рабочий обзор" aria-expanded="${state.contextOpen}" aria-controls="pw-context" ${attention.count?'aria-describedby="pw-overview-count"':''}>${icon('overview')}<span class="pw-action-label">Рабочий обзор</span><span class="badge accent pw-count" data-tone="${attention.tone||'neutral'}" ${!attention.count?'hidden':''}>${attention.count}</span>${attention.count?`<span class="sr-only" id="pw-overview-count">Требует решения: ${attention.count}</span>`:''}</button>`;
 const scale=`<button type="button" class="btn mobile-scale ribbon-icon" data-pw="scale" aria-label="Масштаб времени" aria-expanded="false">${icon('zoom')}</button>`,mode=state.mode==='graph'?'stats':'graph';
 const view=state.mode==='graph'&&!state.mobile?`<div class="pw-view"><button type="button" class="btn pw-view-toggle" data-pw="view-menu" aria-expanded="${!!state.viewMenu}" aria-controls="pw-view-menu">${icon('eye')}<span>Вид</span></button>${state.viewMenu?plannerViewMenuHTML(state,actor):''}</div>`:'';
 const chipRow=chips.length?`<div class="pw-filter-row" role="group" aria-label="Активные фильтры"><span class="pw-filter-row-label" aria-hidden="true">Фильтры:</span>${chips.map(c=>`<span class="pw-filter-chip" data-chip="${c.key}"><span class="pw-filter-chip-label">${esc(c.label)}</span><button type="button" class="pw-filter-chip-remove" data-pw="filter-remove" data-chip="${c.key}" aria-label="Убрать фильтр «${esc(c.label)}»">${icon('close')}</button></span>`).join('')}<button type="button" class="pw-filter-clear" data-pw="filters-reset">Сбросить всё</button></div>`:'';
 return `<header class="pw-rail top"><div class="pw-title-row title-row"><h1><span class="pw-desktop-heading">Сводка</span><button type="button" class="pw-mobile-mode mobile-title-mode" data-pw="mode" data-mode="${mode}"><span>${mode==='stats'?'Статистика':'График'}</span><span aria-hidden="true">→</span></button></h1><div class="pw-tabs mode-switch" role="tablist" aria-label="График или статистика">${[['graph','График'],['stats','Статистика']].map(([key,label])=>`<button type="button" id="pw-tab-${key}" role="tab" aria-controls="pw-${key}-panel" aria-selected="${state.mode===key}" tabindex="${state.mode===key?0:-1}" data-pw="mode" data-mode="${key}" aria-pressed="${state.mode===key}">${label}</button>`).join('')}</div><span class="spacer"></span><div class="mobile-top-actions">${(state.mobile&&state.mode==='graph'?scale:'')+filters+overview}</div></div><div class="pw-toolbar toolbar" role="group" aria-label="Период и инструменты"><div class="pw-period app-period summary-period-range" role="group" aria-label="Период"><button type="button" class="btn period-step" data-pw="period-prev" aria-label="Предыдущий период">←</button><button type="button" class="btn period-selector" data-pw="period" aria-label="Выбрать период" title="Период: ${plannerShort(state.from)} — ${plannerShort(state.to)}.${state.to.slice(0,4)}">${icon('calendar')}<span class="date-text">${plannerShort(state.from)} — ${plannerShort(state.to)}.${state.to.slice(0,4)}</span></button><button type="button" class="btn period-step" data-pw="period-next" aria-label="Следующий период">→</button></div><button type="button" class="btn today-btn" data-pw="today">Сегодня</button>${view}<span class="grow"></span>${state.mode==='stats'?'':`<div class="desktop-scale"><span class="pw-scale-caption">Масштаб</span><button type="button" class="btn icon ghost" data-pw="zoom-out" aria-label="Уменьшить масштаб">−</button><input type="range" min="0" max="100" step="1" value="${100-(state.zoom??26)}" data-pw-scale aria-label="Масштаб времени" aria-valuetext="${plannerScaleLabel(state)}" title="Приблизить: Ctrl + колесо вверх. Отдалить: Ctrl + колесо вниз."><button type="button" class="btn icon ghost" data-pw="zoom-in" aria-label="Увеличить масштаб">+</button><output data-pw-scale-label>${plannerScaleLabel(state)}</output></div>`}</div>${chipRow}</header>`;
}
// Лоток «Без размещения» (п. 16): над графиком, в строке легенды. Задание тянут на дорожку человека — начнётся в этот день,
// время найдёт автоматика. В выезде и без плановых часов — пунктиром, с причиной; нажатие открывает задание.
export function plannerTrayHTML(data,state){
 if(!state.canPlace||state.mobile||state.mode!=='graph')return '';
 const list=plannerUnplanned(data,state.from,state.to);if(!list.length)return '';
 const today=plannerLocalTime(new Date()).date;
 const chip=({order:o,hours,blocker})=>{
  const number=orderCode(o),deadline=o.date_to?`<span class="pw-tray-due"${o.date_to<today?' data-late="true"':''}>срок ${plannerShort(o.date_to)}</span>`:'',tag=blocker==='trip'?'в выезде':blocker==='hours'?'нет часов':'';
  const label=`Задание ${number} · ${o.title||'Задание'}${hours?' · '+plannerNumber(hours)+' ч':''} · ${o.date_to?'срок '+plannerShort(o.date_to):'без срока'} · ${blocker==='trip'?'в выезде: время задаёт выезд':blocker==='hours'?'нет плановых часов: добавьте работы в задании':'перетащите на дорожку человека'}`;
  return `<button type="button" class="pw-tray-chip" data-pw="tray-task" data-id="${plannerEscape(o.id)}"${blocker?` data-blocker="${blocker}"`:''} title="${plannerEscape(label)}" aria-label="${plannerEscape(label)}">${blocker?'':plannerIcon('grip')}<b>${plannerEscape(number)}</b><span class="pw-tray-title">${plannerEscape(o.title||'Задание')}</span>${hours?`<span class="pw-tray-hours">${plannerNumber(hours)} ч</span>`:''}${deadline}${tag?`<span class="pw-tray-tag">${tag}</span>`:''}</button>`;
 };
 return `<div class="pw-tray" role="group" aria-label="Без размещения: ${list.length}"><button type="button" class="pw-tray-head" data-pw="tray-all" title="Все задания без размещения — в рабочем обзоре">${plannerIcon('inbox')}<span>Без размещения</span><span class="pw-tray-count">${list.length}</span></button><div class="pw-tray-chips">${list.map(chip).join('')}</div><button type="button" class="pw-tray-more" data-pw="tray-all" hidden></button></div>`;
}
export function plannerShellHTML(data,state,actor,rows,facts){const legend=state.showLegend&&actor.role!=='engineer'?'<div class="calendar-window-legend"><span><i class="calendar-key-work"></i>Рабочее время</span><span><i class="calendar-key-allowance"></i>Сверхурочные</span><span><i class="calendar-key-off"></i>Нерабочее время</span></div>':'';
 return `<div class="app ${state.mobile?'mobile':''} ${state.collapsed?'collapsed':''}" data-role="${actor.role==='engineer'?'engineer':'manager'}" data-view="${state.mode}" data-narrow="${state.mobile&&state.width<380}" style="--pf-gps:${TRACK_STYLE.measured};--pf-stop:${TRACK_STYLE.stop};--pf-estimated:${TRACK_STYLE.road};--pf-unknown:${TRACK_STYLE.gap}"><main class="main">${plannerHeaderHTML(data,state,actor)}<div class="focusbar" hidden role="group" aria-label="Выбранные элементы"><span class="pw-selection-count"></span><div class="pw-selection-chips"><span class="focus-name"></span></div><button type="button" class="btn" data-pw="selection-overflow" hidden></button><button type="button" class="btn icon" data-pw="focus-picker" aria-label="Выбрать заявку, выезд или задание">${plannerIcon('down')}</button><button type="button" class="btn focus-offscreen" data-pw="focus-person" hidden>Участники →</button><button type="button" class="btn ghost" data-pw="selection-done" aria-label="Завершить выбор" hidden><span class="pw-selection-action-label">Готово</span>${plannerIcon('check')}</button><button type="button" class="btn focus-clear ghost" data-pw="selection-clear" aria-label="Снять выделение"><span class="pw-selection-action-label">Снять всё</span>${plannerIcon('close')}</button></div><div class="pw-save-state" role="status" aria-live="polite"></div><p class="pw-sr" id="pw-keys-live" role="status" aria-live="polite"></p><div class="pw-body workspace"><section class="pw-chart chart-area" id="pw-graph-panel" role="tabpanel" aria-labelledby="pw-tab-graph" ${state.mode!=='graph'?'hidden':''}>${(()=>{const tray=plannerTrayHTML(data,state),factLegend=state.showFact&&facts.some(f=>f.date>=state.from&&f.date<=state.to);return tray||factLegend?`<div class="pw-chart-caption pf-controls"${tray?' data-tray="true"':''}>${tray}${factLegend?'<div class="pf-legend" aria-label="Легенда"><span><i class="pf-key-plan"></i>План</span><span><i class="pf-key-gps"></i>GPS · движение</span><span><i class="pf-key-stop"></i>Стоянка</span><span><i class="pf-key-estimated"></i>Достроено</span><span><i class="pf-key-unknown"></i>Нет GPS</span></div>':''}</div>`:'';})()}${legend}${state.mobile?plannerPeopleChipsHTML(data,state,actor,rows):''}<div class="pw-calendar calendar" tabindex="0" role="region" aria-label="График работ и выездов" aria-describedby="pw-keys-help"><div class="pw-calendar-inner calendar-inner">${plannerTimelineHTML(data,state,actor,rows,facts)}</div></div>${PLANNER_KEYS_HTML}${state.myDay?'<aside class="pw-myday" aria-label="Мой день" hidden></aside>':''}</section><section class="pw-statistics statistics" id="pw-stats-panel" role="tabpanel" aria-labelledby="pw-tab-stats" ${state.mode!=='stats'?'hidden':''} tabindex="0" aria-label="Статистика"></section><aside class="pw-context context" id="pw-context" hidden aria-label="Детали"><button type="button" class="context-grab sheet-handle" data-pw="sheet-expand" aria-label="Развернуть панель"></button><header class="context-head"><button type="button" class="btn ghost" data-pw="overview">← Обзор</button><button type="button" class="btn icon ghost" data-pw="context-close" aria-label="Закрыть детали">${plannerIcon('close')}</button></header><div class="pw-context-body context-body"></div></aside></div></main></div>`;
}
