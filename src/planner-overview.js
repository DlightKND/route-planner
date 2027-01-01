// «Рабочий обзор» (23.12.2026): одна очередь «Требует решения» вместо шести разделов.
// Сверху то, что ломает график, потом решения, потом плановое. Пустые разделы не
// занимают места: без срочного остаётся одна строка «Решений и предупреждений нет».
// Здесь только данные очереди и разметка; права и действия остаются у рабочего места.
import {plannerEscape as esc,plannerShort as short,plannerIcon as icon,plannerTripTitle,plannerPersonName} from './planner-view.js';
import {plannerClock as clock,plannerUnplanned,plannerResultMissing,uniquePeople} from './core/planner-workspace.js';
import {plannerGroupConflicts} from './core/planner-conflicts.js';
import {plannerAbsences,plannerAbsenceLabel,plannerAbsenceRange,plannerWorkDays} from './core/planner-absence.js';

import {orderCode} from './entity-codes.js';
const form=(n,[one,few,many])=>{const a=n%10,b=n%100;return a===1&&b!==11?one:a>=2&&a<=4&&(b<12||b>14)?few:many;};
export const plural=(n,variants)=>n+' '+form(n,variants);

// Конфликты графика: одна строка на вид, от того, что сильнее ломает день.
const CONFLICTS={
 busy:'Пересечение в графике',
 absence:'Работа в день отсутствия',
 vehicle:'Машина занята другим выездом',
 overflow:'Не помещается в срок',
 order:'Порядок маршрута противоречит датам',
 closed:'Нерабочий день в датах задания',
 crew:'Исполнитель не едет в выезде',
 early:'Раньше даты начала задания',
 sla:'Позже SLA заявки'
};
const LATE={overdue:'План просрочен · работа не начата',overrun:'План закончился, задание в работе',late:'Выезд не начат по плану'};
const TONE_ORDER={danger:0,warning:1,neutral:2};

const order=(data,id)=>data.orders.find(o=>o.id===id);
const trip=(data,id)=>data.trips.find(t=>t.id===id);
const entityOf=group=>group.kind==='event'?{kind:'event',id:group.event_id,title:group.event?.title}:group.kind==='road'||!group.order_id?{kind:'trip',id:group.trip_id}:{kind:'order',id:group.order_id};
// Коротко, где случилось: «DLS-TSK-10/11/26-01» или «Выезд DLS-TRP-10/11/26-01». Полное имя — только в развёрнутом списке.
function subject(data,{kind,id,title},full=false){
 if(kind==='event')return `«${title||'Событие'}»`;
 if(kind==='trip')return plannerTripTitle(trip(data,id));
 const task=order(data,id);if(!task)return 'Задание';
 return orderCode(task)+(full&&task.title?' · '+task.title:'');
}
function conflictDetail(data,group,conflict){
 const where=subject(data,entityOf(group));
 if(conflict.type==='busy')return plannerPersonName(data,conflict.person)+' · '+short(conflict.date)+(conflict.from!=null?`, ${clock(conflict.from)}–${clock(conflict.to)}`:'');
 if(conflict.type==='absence')return `${where} · ${plannerPersonName(data,conflict.person)} · ${short(conflict.date)}`;
 if(conflict.type==='overflow')return `${where} · +${String(conflict.hours).replace('.',',')} ч к сроку ${short(conflict.date)}`;
 if(conflict.type==='vehicle')return `${where} · занята в ${plannerTripTitle(trip(data,conflict.entity?.id))}`;
 if(conflict.type==='crew')return `${where} · ${plannerTripTitle(trip(data,conflict.entity?.id))}`;
 if(conflict.type==='closed')return `${where} · ${plannerPersonName(data,conflict.person)}`;
 if(conflict.type==='early')return `${where} · начало ${short(conflict.date)}`;
 if(conflict.type==='sla')return `${where} · SLA ${short(conflict.date)}`;
 const date=conflict.date||(group.parts||[]).map(p=>p.date).sort()[0];
 return where+(date?' · '+short(date):'');
}
function lateDetail(data,item){
 const where=subject(data,item);
 return item.type==='overrun'?`${where} · план закончился ${short(item.date)}`:item.type==='late'?`${where} · не начат с ${short(item.date)}`:`${where} · не начато, план до ${short(item.date)}`;
}
// Строка очереди. Одна запись — переход сразу; несколько — список раскрывается на месте.
function row(id,tone,iconName,title,entries,extra={}){
 if(!entries.length)return null;
 const [first]=entries,count=entries.length;
 return {id,tone,icon:iconName,title,count,detail:count>1?`${first.detail} · ещё ${count-1}`:first.detail,
  target:count===1?first.target:null,items:count>1?entries:null,...extra};
}

// period: {from,to}; admin — может пересчитать график; stale — устаревшие переносы периода;
// maintenance — план ТО; routeEditor — маршрут правится сразу на карте.
export function overviewQueue(data,{from,to},{admin=false,stale={trips:[],orders:[]},maintenance=[],routeEditor=false}={}){
 const period=data.groups.filter(g=>(g.parts||[]).some(p=>p.date>=from&&p.date<=to));
 const seen=new Set(),found=[];
 for(const group of period)for(const conflict of plannerGroupConflicts(group,data))if(!seen.has(conflict.key)){seen.add(conflict.key);found.push({group,conflict});}
 const rows=[];
 // 1. Ломает график: конфликты по видам, затем просрочка.
 for(const [type,title] of Object.entries(CONFLICTS))rows.push(row('conflict-'+type,'danger','warning',title,found.filter(f=>f.conflict.type===type).map(({group,conflict})=>{
  const entity=entityOf(group);
  return {title:conflict.label,detail:conflictDetail(data,group,conflict),target:{pw:'entity',kind:entity.kind,id:entity.id,conflict:type}};
 })));
 // Задание завершённого выезда — не просрочка: оно ниже, в «Результат не внесён» (С5).
 const missing=new Map(data.orders.map(o=>[o.id,plannerResultMissing(o,data)]).filter(([,t])=>t));
 const late=new Map();
 for(const item of data.overdue||[])if(item.kind==='trip'?trip(data,item.id):order(data,item.id)&&!missing.has(item.id))late.set(item.kind+':'+item.id,item);
 for(const {group,conflict} of found)if(LATE[conflict.type]){
  const entity=entityOf(group),key=entity.kind+':'+entity.id;
  if(!late.has(key))late.set(key,{...entity,type:conflict.type,date:(group.parts||[]).map(p=>p.date).sort()[conflict.type==='late'?0:(group.parts||[]).length-1]});
 }
 rows.push(row('overdue','danger','clock','Просрочено',[...late.values()].sort((a,b)=>String(a.date).localeCompare(String(b.date))).map(item=>({
  title:LATE[item.type]||'Просрочено',detail:lateDetail(data,item),target:{pw:'entity',kind:item.kind,id:item.id,overdue:item.type}}))));
 // 2. Решения: запросы отсутствия (администратор решает, все даты), проверка результатов и GPS, размещение, команда.
 if(admin)rows.push(row('absence-requests','warning','away','Запросы отсутствия',absenceRequests(data).map(a=>({
  // Подпись строки — сама по себе: кто, причина и когда (у одного запроса строка показывает только её).
  title:`${plannerPersonName(data,a.person)} · ${plannerAbsenceLabel(a.reason)}`,
  detail:`${plannerPersonName(data,a.person)} · ${plannerAbsenceLabel(a.reason).toLowerCase()} ${a.partial!=null?short(a.from)+' с '+clock(a.partial):plannerAbsenceRange(a.from,a.to)+' · '+plannerWorkDays(a.working)}`,
  target:{pw:'absence-open',id:a.id,person:a.person,date:a.from}}))));
 const tripDate=t=>t.date_to||t.date_from||'';
 rows.push(row('result-missing','warning','tasks','Результат не внесён',[...missing].sort(([,a],[,b])=>tripDate(a).localeCompare(tripDate(b))).map(([id,t])=>({
  title:subject(data,{kind:'order',id},true),
  detail:`${subject(data,{kind:'order',id})} · ${plannerTripTitle(t)} ${t.status==='done'?'выполнен':'завершён'}${tripDate(t)?' '+short(tripDate(t)):''}`,
  target:{pw:'entity',kind:'order',id}}))));
 const review=data.orders.filter(o=>o.status==='review'),finished=data.trips.filter(t=>t.status==='finished');
 if(review.length)rows.push({id:'results',tone:'warning',icon:'tasks',title:'Результаты заданий',count:review.length,detail:'проверить объём и остаток · все даты',target:{pw:'review-index',kind:'order'}});
 if(finished.length)rows.push({id:'gps',tone:'warning',icon:'route',title:'GPS и присутствие',count:finished.length,detail:'завершённые выезды · все даты',target:{pw:'review-index',kind:'trip'}});
 // Задание на проверке уже не размещают: оно в строке «Результаты заданий». Размещённое в другом периоде — не «без размещения».
 rows.push(row('unplanned','warning','inbox','Без размещения',plannerUnplanned(data,from,to).map(({order:o,blocker})=>({
  title:subject(data,{kind:'order',id:o.id},true),detail:`${orderCode(o)} · ${o.date_to?'срок '+short(o.date_to):'без срока'}${blocker==='trip'?' · в выезде':blocker==='hours'?' · нет плановых часов':''}`,target:{pw:'entity',kind:'order',id:o.id,...(blocker?{}:{placeable:'true'})}}))));
 const byEntity=groups=>[...new Map(groups.map(g=>[entityOf(g).kind+':'+entityOf(g).id,g])).values()];
 const entry=group=>{const entity=entityOf(group);return {title:subject(data,entity,true),detail:subject(data,entity,true),target:{pw:'entity',...entity}};};
 // Выезд без ведущего и инженеров (С3), все даты: сервер ставит его по команде заданий, а без неё — не ставит вовсе.
 const taskCrew=t=>data.links.filter(l=>l.trip_id===t.id).flatMap(l=>{const task=order(data,l.order_id);return task&&task.status!=='cancelled'?uniquePeople(task):[];});
 rows.push(row('trip-crew','warning','crew','Выезд без экипажа',data.trips.filter(t=>!t.deleted_at&&t.status!=='cancelled'&&!uniquePeople(t).length).sort((a,b)=>String(a.date_from||'').localeCompare(String(b.date_from||''))).map(t=>({
  title:plannerTripTitle(t),detail:`${plannerTripTitle(t)}${t.date_from?' · '+short(t.date_from):''} · ${t.date_from&&taskCrew(t).length?'по команде заданий':'нет в графике'}`,
  target:{pw:'entity',kind:'trip',id:t.id}}))));
 rows.push(row('team','warning','crew','Уточните команду задания',byEntity(period.filter(g=>g.needs_assignment)).map(entry)));
 const covered=g=>admin&&(g.trip_id&&stale.trips.includes(g.trip_id)||stale.orders.includes(g));
 rows.push(row('check','warning','alert','План требует проверки',byEntity(period.filter(g=>!g.needs_assignment&&(g.incomplete||g.stale&&!covered(g)))).map(entry)));
 // 3. Плановое: пересчёт ручных переносов, устаревшие маршруты, ТО.
 const moves=admin?stale.trips.length+stale.orders.length:0;
 if(moves)rows.push({id:'recalc',tone:'neutral',icon:'recalc',title:'Пересчёт графика',count:moves,
  detail:plural(moves,['перенос разошёлся','переноса разошлись','переносов разошлись']),action:{pw:'recalc-stale',label:'Пересчитать'}});
 // Маршрут разошёлся с заданиями в обе стороны: точка без задания (route_stale) и задание без точки (off_route, С6).
 const routes=[...new Map(found.filter(f=>f.conflict.type==='route').map(f=>[f.group.trip_id,f])).values()];
 const routeTarget=id=>routeEditor?{pw:'trip-route',id,conflict:'route'}:{pw:'entity',kind:'trip',id,conflict:'route'};
 rows.push(row('route','neutral','route','Маршрут выезда устарел',[...routes.map(({group})=>({
  title:plannerTripTitle(trip(data,group.trip_id)),detail:plannerTripTitle(trip(data,group.trip_id))+' · точка без задания',target:routeTarget(group.trip_id)})),
  ...byEntity(period.filter(g=>g.off_route&&g.trip_id)).map(g=>({
  title:plannerTripTitle(trip(data,g.trip_id)),detail:`${plannerTripTitle(trip(data,g.trip_id))} · ${subject(data,{kind:'order',id:g.order_id})} не на маршруте`,target:routeTarget(g.trip_id)}))]));
 if(maintenance.length){
  const overdue=maintenance.filter(r=>r.state==='overdue'),worst=Math.max(0,...overdue.map(r=>-r.days)),soon=Math.min(...maintenance.map(r=>r.days));
  const state=overdue.length?(overdue.length===1?`1 просрочено на ${worst} дн`:`${overdue.length} просрочено, до ${worst} дн`):soon<=0?'ближайшее сегодня':`ближайшее через ${soon} дн`;
  rows.push({id:'maintenance',tone:'neutral',icon:'wrench',title:'Пора на ТО',count:maintenance.length,
   detail:plural(maintenance.length,['единица','единицы','единиц'])+' · '+state,target:{pw:'tp-queue'}});
 }
 return rows.filter(Boolean).sort((a,b)=>TONE_ORDER[a.tone]-TONE_ORDER[b.tone]);
}

// Запросы отсутствия за все даты: по строкам рабочих дней, где есть proposed_absence.
function absenceRequests(data){
 const rows=Object.values(data.settings?.staffDay||{}).filter(r=>r?.proposed_absence&&!r.absence);if(!rows.length)return [];
 const dates=rows.map(r=>r.date).sort();
 return plannerAbsences(data.settings,[...new Set(rows.map(r=>r.engineer))],dates[0],dates.at(-1)).filter(a=>a.requested).sort((a,b)=>a.from.localeCompare(b.from));
}
// Число на кнопке «Рабочий обзор» и в заголовке очереди: сумма строк, тон — самой срочной.
export function overviewSummary(rows){
 return {count:rows.reduce((n,r)=>n+r.count,0),tone:rows[0]?.tone||null};
}

const attrs=target=>Object.entries(target).map(([key,value])=>`data-${key}="${esc(value)}"`).join(' ');
const count=(n,tone)=>`<span class="pw-count" data-tone="${tone}">${n}</span>`;
function inner(r){
 return `<span class="pw-queue-icon" aria-hidden="true">${icon(r.icon)}</span><span class="pw-queue-text"><strong>${esc(r.title)}</strong><small>${esc(r.detail)}</small></span>${count(r.count,r.tone)}`;
}
function rowHTML(r){
 if(r.action)return `<li class="pw-queue-row" data-tone="${r.tone}" data-queue="${r.id}">${inner(r)}<button type="button" class="btn pw-queue-action" data-pw="${r.action.pw}">${esc(r.action.label)}</button></li>`;
 if(r.items)return `<li><details class="pw-queue-group" data-queue="${r.id}"><summary class="pw-queue-row" data-tone="${r.tone}">${inner(r)}<span class="pw-queue-chevron">${icon('chevron')}</span></summary><ul class="pw-queue-items">${r.items.map(item=>
  `<li><button type="button" class="pw-queue-item" ${attrs(item.target)}><span class="pw-queue-text"><strong>${esc(item.title)}</strong><small>${esc(item.detail)}</small></span><span class="pw-queue-chevron">${icon('chevron')}</span></button></li>`).join('')}</ul></details></li>`;
 return `<li><button type="button" class="pw-queue-row" data-tone="${r.tone}" data-queue="${r.id}" ${attrs(r.target)}>${inner(r)}<span class="pw-queue-chevron">${icon('chevron')}</span></button></li>`;
}

// stats — в статистике незакрытые проверки делают итоги неполными, об этом и подсказка.
export function overviewQueueHTML(rows,{stats=false,maintenance=false,updated=''}={}){
 const summary=overviewSummary(rows);
 if(!rows.length)return `<div class="pw-queue-empty">${icon('check')}<span class="pw-queue-text"><strong>Решений и предупреждений нет</strong><small>проверено: конфликты, результаты, GPS, размещение${maintenance?', ТО':''}</small></span></div>${updated?`<p class="pw-updated">${esc(updated)}</p>`:''}`;
 const unchecked=rows.some(r=>r.id==='results'||r.id==='gps');
 const hint=stats&&unchecked?'Пока не проверено, итоги статистики неполные.':'Сначала то, что ломает график, потом решения, потом плановое.';
 return `<section class="pw-attention" aria-labelledby="pw-attention-title"><div class="pw-attention-head"><h3 id="pw-attention-title">Требует решения</h3>${count(summary.count,summary.tone)}</div><p class="pw-attention-hint">${hint}</p><ul class="pw-queue">${rows.map(rowHTML).join('')}</ul></section>`;
}

// Период — три плитки с переходом к спискам.
export function overviewTilesHTML(counts){
 return `<div class="pw-tiles" role="group" aria-label="В графике за период">${[['request','Заявки'],['order','Задания'],['trip','Выезды']].map(([kind,label])=>
  `<button type="button" class="pw-tile" data-pw="index" data-kind="${kind}"><small>${label}</small><b>${counts[kind]}</b><span class="pw-tile-chevron" aria-hidden="true">${icon('chevron')}</span></button>`).join('')}</div>`;
}
