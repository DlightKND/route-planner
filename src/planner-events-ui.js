import {PLANNER_EVENT_KINDS,PLANNER_EVENT_TITLES,PLANNER_EVENT_STEP,PLANNER_SERIES,PLANNER_SERIES_SHORT,plannerEventKinds,plannerEventGroup,plannerEventTitle,plannerEventCanManage,plannerEventCanCreate,plannerBusyRows,plannerNearestFreeWindow,plannerEventCopyDate,plannerEventMoved,plannerEventResized,plannerEventCopy,plannerSeriesDates,plannerSeriesIssue,plannerSeriesUntil,plannerSeriesOf} from './core/planner-events.js';
import {plannerClock} from './core/planner-workspace.js';
import {plannerEscape as esc,plannerIcon,plannerPersonName,plannerDurationMinutes,PLANNER_EVENT_ICONS} from './planner-view.js';
import {dayWindow} from './core/schedule.js';
import {requestedOvertime} from './core/planner-overtime.js';
import {plannerAbsenceLabel} from './core/planner-absence.js';
import {plannerHoursLabel} from './core/planner-conflicts.js';
import {entityHeadHTML,entityFactsHTML} from './planner-entity-view.js';

import {jobCode,orderCode,tripCode} from './entity-codes.js';
// События в графике (п. 19–22, 25, 26, 30): создать протягиванием или долгим нажатием,
// карточка рядом с выделением, перенос и края как у бруска, копия с Alt и Ctrl + D, Del, Ctrl + Z.
// Сохранение, отмена и работа без связи — общим хранилищем графика (planner-store.js).
const clone=value=>JSON.parse(JSON.stringify(value));
const floor=t=>Math.floor(t*4+1e-7)/4;
const parseTime=value=>{const [h,m]=String(value||'').split(':').map(Number);return Number.isFinite(h)&&Number.isFinite(m)?h+m/60:NaN;};
const timeValue=hours=>plannerClock(hours>=24?0:hours);
const hm=hours=>{const m=Math.round(hours*60);return Math.floor(m/60)+':'+String(m%60).padStart(2,'0');};
const span=(start,end)=>plannerClock(start)+'–'+plannerClock(end);
export const plannerEventDayLabel=date=>{const day=new Date(date+'T12:00:00Z'),weekday=new Intl.DateTimeFormat('ru-RU',{weekday:'short',timeZone:'UTC'}).format(day);return weekday.charAt(0).toUpperCase()+weekday.slice(1)+' '+Number(date.slice(8,10))+'.'+date.slice(5,7);};
const kindLabel=kind=>PLANNER_EVENT_KINDS[kind]||'Событие';
const kindIcon=kind=>plannerIcon(PLANNER_EVENT_ICONS[kind]||'briefcase');
export const plannerEventLabel=group=>kindLabel(group?.event?.kind)+' · '+plannerEventTitle(group);

export function createPlannerEvents(api){
 const state=()=>api.state(),data=()=>api.data(),actor=()=>api.actor();
 let draft=null,hint=null,hintTips=0,pressedAt=0;
 const name=id=>plannerPersonName(data(),id),first=id=>name(id).split(/\s+/)[0];
 const initials=id=>name(id).split(/\s+/).filter(Boolean).slice(0,2).map(word=>word[0]).join('').toUpperCase()||'?';
 const eventOf=key=>data()?.groups.find(g=>g.kind==='event'&&g.source_key===key);
 const editable=group=>!!group&&!group.pending&&plannerEventCanManage(group,actor());
 const copyable=group=>!!group&&group.people.every(id=>plannerEventCanCreate(actor(),id));
 // День — секция дня или столбец «Недели шкалой»: у столбца верх и есть начало его часов.
 const DAYS='.pw-day,.pw-week-col',dayOfLane=lane=>lane?.closest?.(DAYS);
 const bodyOf=day=>api.q('.pw-day-body',day)||day;
 const dayOf=date=>api.qa(DAYS).find(d=>d.dataset.date===date);
 // В «Неделе по людям» у каждого человека свой столбец дня: дорожку ищем по дате и человеку.
 const laneOf=(date,person)=>api.qa(DAYS).filter(d=>d.dataset.date===date).flatMap(d=>api.qa('.pw-lane',d)).find(l=>l.dataset.person===person)||null;
 const areaOf=lane=>lane.querySelector(':scope>.pw-plan-area')||lane;
 const frameOf=day=>({start:Number(day.dataset.start),end:Number(day.dataset.end),scale:Number(day.dataset.scale)});
 const timeAt=(day,y)=>Number(day.dataset.start)+(y-bodyOf(day).getBoundingClientRect().top)/Number(day.dataset.scale);
 // Дни идут столбцами только в неделе: там важен и x; секции дня лежат одна под другой.
 const dayAt=(x,y)=>api.qa(DAYS).find(d=>{const box=bodyOf(d).getBoundingClientRect();return y>=box.top&&y<box.bottom&&(!d.classList.contains('pw-week-col')||x>=box.left&&x<box.right);});
 // Неделя на телефоне — список без шкалы часов: жестов событий там нет.
 const timeless=s=>s.viewDays>=7&&s.mobile;
 function busyText(row){
  const group=row.group;
  if(group.kind==='event')return `«${plannerEventTitle(group)}»`;
  if(group.kind==='road')return 'дорога выезда '+tripCode(data().trips.find(t=>t.id===group.trip_id),group.trip_id);
  return orderCode(data().orders.find(o=>o.id===group.order_id),group.order_id);
 }

 // ------------------------------------------------------------ призраки и подсказка под курсором
 const clearGhosts=()=>api.qa('.pw-event-ghost').forEach(n=>n.remove());
 function ghost(lane,day,start,end,tone,text){
  const f=frameOf(day),from=Math.max(start,f.start),to=Math.min(end,f.end);if(to<=from)return;
  const node=document.createElement('div');node.className='pw-ghost pw-event-ghost'+(tone?' '+tone:'');node.setAttribute('aria-hidden','true');
  node.style.top=(from-f.start)*f.scale+'px';node.style.height=Math.max(4,(to-from)*f.scale)+'px';
  if(text){const label=document.createElement('span');label.className='pw-event-ghost-label';label.textContent=text;node.append(label);}
  areaOf(lane).append(node);
 }
 // Выделение будущего события: занятый человек — красным, общее свободное окно — зелёной рамкой.
 function paintDraft(value,{solid=false,prefix='',free=null,self=true}={}){
  clearGhosts();if(!value)return;const day=dayOf(value.date);if(!day)return;
  const busy=new Set(plannerBusyRows(data(),value.people,value.date,value.start,value.end,value.key).map(r=>r.person));
  const text=prefix+span(value.start,value.end)+' · '+hm(value.end-value.start)+(value.people.length>1?' · '+value.people.length+' чел.':'');
  if(self)for(const person of value.people){const lane=laneOf(value.date,person);if(lane)ghost(lane,day,value.start,value.end,[busy.has(person)?'pw-ev-busy':'',solid?'pw-ev-solid':''].filter(Boolean).join(' '),busy.has(person)?span(value.start,value.end)+' · '+first(person)+': занято':text);}
  if(free){const target=dayOf(free.date);if(target)for(const person of value.people){const lane=laneOf(free.date,person);if(lane)ghost(lane,target,free.start,free.end,'pw-ev-free','');}}
 }
 function emptyLane(target){
  const s=state(),admin=actor().role==='admin';if(!s||timeless(s)||s.mode!=='graph')return null;
  const lane=target?.closest?.('.pw-lane');if(!lane||!lane.closest('.pw-day-body,.pw-week-col')||!data()?.eventsReady)return null;
  if(target.closest('.pw-plan,.pw-plan-hit,.pw-fact-hit,.pw-fact-mark,.calendar-boundary,.pw-cut-line,.pw-ghost,a,input,select,textarea,'+(admin?'button:not(.pw-absence)':'button')))return null;
  return dayOfLane(lane)?.dataset.closed==='true'&&!admin?null:lane;
 }
 const snapFloor=(t,step)=>Math.floor(t/step+1e-7)*step,snapCeil=(t,step)=>Math.ceil(t/step-1e-7)*step;
 function hideHint(){hint?.remove();}
 function hover(event){
  // С нажатой кнопкой идёт другой жест (например, отсутствие по дням недели): подсказку не показываем.
  const s=state();if(!s||s.mobile||event.pointerType==='touch'||event.buttons||api.gesture()||api.editor()||api.dialog()?.open)return hideHint();
  const lane=emptyLane(event.target);if(!lane||!plannerEventCanCreate(actor(),lane.dataset.person))return hideHint();
  const day=dayOfLane(lane),f=frameOf(day),step=f.scale<8?.5:PLANNER_EVENT_STEP,t=Math.max(f.start,Math.min(f.end-step,snapFloor(timeAt(day,event.clientY),step)));
  const offDay=day.dataset.closed==='true'||!!event.target.closest('.pw-absence');
  if(!hint){hint=document.createElement('div');hint.className='pw-create-hint';hint.setAttribute('aria-hidden','true');hint.innerHTML='<span class="pw-create-hint-label"></span><span class="pw-create-hint-tip"></span>';}
  if(hint.parentElement!==areaOf(lane)){if(hintTips<3&&lane.clientWidth>=200){hintTips++;hint.dataset.tip='true';}else delete hint.dataset.tip;areaOf(lane).append(hint);}
  const top=(t-f.start)*f.scale;
  hint.dataset.flip=String(day.dataset.closed==='true'&&top<20);
  hint.style.top=top+'px';hint.style.height=Math.max(2,f.scale/4)+'px';hint.firstChild.textContent='+ '+plannerClock(t);
  hint.lastChild.textContent=offDay?'Протяните вниз — событие сверхурочно':'Протяните вниз — новое событие';
 }

 // ------------------------------------------------------------ жесты
 function gestureListeners(pid,{move,up,cancel}){
  const escape=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel();}};
  const onMove=e=>{if(e.pointerId===pid)move(e);},onUp=e=>{if(e.pointerId===pid)up(e);};
  document.addEventListener('pointermove',onMove,{capture:true,passive:false});document.addEventListener('pointerup',onUp,true);document.addEventListener('pointercancel',cancel,true);document.addEventListener('keydown',escape,true);window.addEventListener('blur',cancel);
  return ()=>{document.removeEventListener('pointermove',onMove,true);document.removeEventListener('pointerup',onUp,true);document.removeEventListener('pointercancel',cancel,true);document.removeEventListener('keydown',escape,true);window.removeEventListener('blur',cancel);};
 }
 // У края видимых часов график прокручивается сам, пока жест идёт.
 function edgeScroll(last,update,allowed=()=>true){
  let frame=null;
  const tick=()=>{if(!api.gesture())return;const cal=api.q('.pw-calendar');if(cal&&allowed()){const rect=cal.getBoundingClientRect(),top=rect.top+api.stickyTop(),y=last().clientY;if(y<top+30){cal.scrollTop-=10;update();}else if(y>rect.bottom-30){cal.scrollTop+=10;update();}}frame=requestAnimationFrame(tick);};
  frame=requestAnimationFrame(tick);return ()=>{if(frame!=null)window.cancelAnimationFrame(frame);};
 }
 // Протянуть по пустому месту: шаг 15 минут, через соседние дорожки — на несколько людей; Esc — отмена.
 function createDown(event,lane){
  const person=lane.dataset.person;if(!plannerEventCanCreate(actor(),person))return false;
  event.preventDefault();hideHint();
  const day=dayOfLane(lane),f=frameOf(day),step=f.scale<8?.5:PLANNER_EVENT_STEP,lanes=api.qa('.pw-lane',day),from=lanes.indexOf(lane),pid=event.pointerId,x0=event.clientX,y0=event.clientY;
  const anchor=Math.max(f.start,Math.min(f.end-step,snapFloor(timeAt(day,event.clientY),step)));
  let moved=false,last=event,value={key:null,date:day.dataset.date,start:anchor,end:anchor+step,people:[person]};
  const update=()=>{
   const t=Math.max(f.start,Math.min(f.end,timeAt(day,last.clientY))),down=t>=anchor;
   const start=down?anchor:Math.max(f.start,snapFloor(t,step)),end=down?Math.min(f.end,Math.max(anchor+step,snapCeil(t,step))):anchor+step;
   const over=lanes.findIndex(l=>{const box=l.getBoundingClientRect();return last.clientX>=box.left&&last.clientX<box.right;}),to=over<0?from:over;
   const people=lanes.slice(Math.min(from,to),Math.max(from,to)+1).map(l=>l.dataset.person).filter(id=>plannerEventCanCreate(actor(),id));
   value={...value,start,end,people:people.includes(person)?people:[person]};paintDraft(value);
  };
  const stopScroll=edgeScroll(()=>last,()=>moved&&update());
  const cleanup=()=>{stopListening();stopScroll();api.gesture(null);};
  const cancel=()=>{cleanup();clearGhosts();};
  const stopListening=gestureListeners(pid,{
   move:e=>{last=e;if(!moved&&Math.hypot(e.clientX-x0,e.clientY-y0)<4)return;moved=true;e.preventDefault();update();},
   up:e=>{cleanup();if(!moved)return clearGhosts();e.preventDefault();api.suppressClick();openCard(value);},cancel});
  api.gesture({kind:'event-create',cancel});return true;
 }
 // Телефон: удержать палец на пустом месте — лист нового события на час с этого времени.
 function longPress(event,lane){
  const person=lane.dataset.person;if(!plannerEventCanCreate(actor(),person))return;
  const day=dayOfLane(lane),x0=event.clientX,y0=event.clientY,pid=event.pointerId;let timer=null;
  const stop=()=>{window.clearTimeout(timer);document.removeEventListener('pointermove',move,true);document.removeEventListener('pointerup',stop,true);document.removeEventListener('pointercancel',stop,true);};
  const move=e=>{if(e.pointerId===pid&&Math.hypot(e.clientX-x0,e.clientY-y0)>8)stop();};
  timer=window.setTimeout(()=>{stop();if(api.dialog()?.open||api.gesture()||api.editor()||!day.isConnected)return;const f=frameOf(day),collapsed=day.classList.contains('pw-day')&&day.dataset.closed==='true',start=collapsed?Math.max(0,Math.min(23,Number(data().settings?.dayStart??9))):Math.max(f.start,Math.min(f.end-1,floor(timeAt(day,y0))));pressedAt=Date.now();navigator.vibrate?.(12);api.suppressClick();swallowRelease(pid);openCard({key:null,date:day.dataset.date,start,end:Math.min(24,start+1),people:[person]});},480);
  document.addEventListener('pointermove',move,true);document.addEventListener('pointerup',stop,true);document.addEventListener('pointercancel',stop,true);
 }
 // Палец отпускают уже над открытым листом: это отпускание не нажимает поле под ним.
 // Глушим только его: щелчки мыши, которые браузер шлёт сразу после того, как этот палец поднят.
 function swallowRelease(pointerId){
  const types=['mousedown','mouseup','click'],block=event=>{event.preventDefault();event.stopPropagation();};
  const off=()=>{for(const type of types)document.removeEventListener(type,block,true);document.removeEventListener('pointerup',lifted,true);document.removeEventListener('pointercancel',lifted,true);};
  const lifted=event=>{if(event.pointerId===pointerId)window.setTimeout(off,300);};
  for(const type of types)document.addEventListener(type,block,true);
  document.addEventListener('pointerup',lifted,true);document.addEventListener('pointercancel',lifted,true);window.setTimeout(off,5000);
 }
 // Событие ведёт себя как брусок: тянуть — перенос (день тоже), край — длительность, Alt — копия.
 function cardDown(event,group,{grip=false}={}){
  if(!editable(group)||event.ctrlKey||event.metaKey||event.shiftKey)return false;
  event.preventDefault();hideHint();
  const card=event.target.closest('.pw-plan'),edge=grip?null:event.target.closest('.pw-event-edge')?.dataset.edge||null,old=group.parts[0],person=card?.dataset.person||state().selection?.person||group.people[0];
  // Выбор — щелчком или после переноса, не при нажатии: строка «Выбрано» над графиком не сдвигает его под курсором.
  const origin=dayOf(old.date);if(!origin)return true;
  const offset=grip?(old.end-old.start)/2:edge?0:timeAt(origin,event.clientY)-old.start,pid=event.pointerId,x0=event.clientX,y0=event.clientY,contextWasOpen=state().contextOpen;
  let moved=false,last=event,changed=null,copy=false,entered=!grip;
  const update=()=>{
   copy=!edge&&last.altKey;
   if(edge)changed=plannerEventResized(group,edge,timeAt(origin,last.clientY));
   else{const day=dayAt(last.clientX,last.clientY);if(!day||day.dataset.closed==='true'&&actor().role!=='admin')return;changed=plannerEventMoved(group,day.dataset.date,timeAt(day,last.clientY)-offset);}
   const p=changed.parts[0];paintDraft({key:copy?null:group.source_key,date:p.date,start:p.start,end:p.end,people:group.people},{prefix:copy?'Копия · ':''});
   api.qa('.pw-plan').filter(el=>el.dataset.key===group.source_key).forEach(el=>el.dataset.moving=String(!copy));
  };
  const stopScroll=edgeScroll(()=>last,()=>moved&&update(),()=>{if(!entered){const rect=api.q('.pw-calendar').getBoundingClientRect();entered=last.clientY>=rect.top+api.stickyTop()+40&&last.clientY<=rect.bottom-35;}return entered;});
  const cleanup=()=>{stopListening();stopScroll();api.gesture(null);clearGhosts();api.qa('.pw-plan[data-moving]').forEach(el=>delete el.dataset.moving);};
  const cancel=()=>{cleanup();api.paint();};
  const stopListening=gestureListeners(pid,{
   move:e=>{last=e;if(!moved&&Math.hypot(e.clientX-x0,e.clientY-y0)<4)return;if(!moved&&state().mobile&&state().contextOpen){state().contextOpen=false;api.paint();}moved=true;e.preventDefault();update();},
   up:async e=>{cleanup();if(!moved)return;e.preventDefault();api.suppressClick();if(state().mobile)state().contextOpen=contextWasOpen;
    const next=changed?.parts[0];if(!next)return;
    try{
     if(copy){const twin=plannerEventCopy(group,{id:crypto.randomUUID(),date:next.date,start:next.start,created_by:actor().id});await api.applyChanges([twin],'Копия события');api.saved('Копия создана');api.pick({key:twin.source_key,part:'event',person});return;}
     if(next.date===old.date&&next.start===old.start&&next.end===old.end)return;
     await api.applyChanges([changed],edge?'Длительность события':'Перенос события');api.saved(edge?'Длительность изменена':'Событие перенесено');
     if(!grip)api.pick({key:group.source_key,part:next.id||old.id,person});
    }catch(error){api.notify(error.message);api.paint();}
   },cancel});
  api.gesture({kind:'event-move',cancel});return true;
 }
 // Вызывается из общего pointerdown графика; true — жест события начат и общий жест не нужен.
 function pointerDown(event){
  const s=state();if(!s||s.mode!=='graph'||timeless(s)||event.button>0||!data())return false;
  const grip=event.target.closest('[data-pw=drag-grip]');
  if(grip){const group=api.selectedGroup();return group?.kind==='event'?cardDown(event,group,{grip:true}):false;}
  const card=event.target.closest('.pw-plan');
  if(card){const group=eventOf(card.dataset.key);return group&&!s.mobile?cardDown(event,group):false;}
  const lane=emptyLane(event.target);if(!lane||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return false;
  if(event.pointerType==='touch'){longPress(event,lane);return false;}
  return s.mobile?false:createDown(event,lane);
 }

 // ------------------------------------------------------------ карточка события
 function jobOptions(selected){
  const used=new Set(data().orders.map(o=>o.job_id)),list=(data().requests||[]).filter(r=>r.id===selected||!['done','cancelled'].includes(r.status)).sort((a,b)=>Number(used.has(b.id))-Number(used.has(a.id))||Number(b.number||0)-Number(a.number||0)).slice(0,300);
  return '<option value="">Без заявки</option>'+list.map(r=>`<option value="${esc(r.id)}"${r.id===selected?' selected':''}>${esc(jobCode(r))} · ${esc(r.title||r.clients?.name||'Без объекта')}</option>`).join('');
 }
 function peopleHTML(people){
  const admin=actor().role==='admin',rest=admin?data().profiles.filter(p=>p.active!==false&&p.role==='engineer'&&!people.includes(p.id)):[];
  return people.map(id=>`<span class="pw-event-person" data-event-person="${esc(id)}"><span class="pw-avatar" aria-hidden="true">${esc(initials(id))}</span><span>${esc(name(id))}</span>${admin&&people.length>1?`<button type="button" class="pw-event-person-remove" data-event-remove="${esc(id)}" aria-label="Убрать: ${esc(name(id))}">${plannerIcon('close')}</button>`:''}</span>`).join('')
   +(rest.length?`<select class="pw-event-add" data-event-add aria-label="Добавить участника"><option value="">+ Добавить</option>${rest.map(p=>`<option value="${esc(p.id)}">${esc(p.full_name||'Сотрудник')}</option>`).join('')}</select>`:'');
 }
 const stepper=(field,label,value)=>`<div class="pw-event-field pw-event-clock"><label for="pw-event-${field}">${label}</label><span class="pw-stepper"><button type="button" class="pw-step" data-event-step="${field}" data-delta="-1" aria-label="${label}: на 15 минут раньше">−</button><input id="pw-event-${field}" type="time" name="${field}" step="900" value="${timeValue(value)}" required><button type="button" class="pw-step" data-event-step="${field}" data-delta="1" aria-label="${label}: на 15 минут позже">+</button></span></div>`;
 function cardBody(d){
  // «Отсутствие» открывает свою карточку (этап 2): у уже созданного события его нет.
  const kinds=plannerEventKinds(actor()).filter(kind=>kind!=='absence'||!d.key).map(kind=>`<label class="pw-event-kind-choice" data-event-kind="${kind}"><input type="radio" name="kind" value="${kind}"${d.kind===kind?' checked':''}><span>${kindIcon(kind)}${esc(kindLabel(kind))}</span></label>`).join('');
  return `<div class="pw-event-form"><fieldset class="pw-event-group"><legend>Что это</legend><div class="pw-event-kinds">${kinds}</div></fieldset>`
   +`<label class="pw-event-field"><span>Название</span><input name="title" value="${esc(d.title)}" maxlength="200" required autocomplete="off"></label>`
   +`<div class="pw-event-when"><label class="pw-event-field pw-event-date"><span>Дата</span><input type="date" name="date" value="${esc(d.date)}" required></label>${stepper('start','Начало',d.start)}${stepper('end','Конец',d.end)}</div>`
   +`<fieldset class="pw-event-group"><legend>Кто</legend><div class="pw-event-people" data-event-people>${peopleHTML(d.people)}</div></fieldset>`
   +'<div class="pw-event-check" data-event-check aria-live="polite"></div>'+repeatHTML(d)
   +`<label class="pw-event-field"><span>Связать с заявкой · необязательно</span><select name="job_id">${jobOptions(d.job_id)}</select></label>`
   +'<p class="pw-event-note" data-event-job-note aria-live="polite" hidden></p>'
   +`<label class="pw-event-field"><span>Заметка · необязательно</span><textarea name="note" rows="1" maxlength="2000">${esc(d.note||'')}</textarea></label></div>`;
 }
 // Повтор (п. 20, 27): у нового или одиночного события — «как повторять» и «до»; у события серии — что менять.
 function repeatHTML(d){
  const series=plannerSeriesOf(d.key?eventOf(d.key):null);
  if(series)return `<fieldset class="pw-event-group pw-event-series"><legend>${plannerIcon('repeat')}Серия · ${esc(PLANNER_SERIES_SHORT[series.freq]||'повтор')}</legend><div class="pw-event-scope">`
   +[['one','Только это событие'],['following','Это и следующие']].map(([value,label])=>`<label class="pw-event-kind-choice"><input type="radio" name="scope" value="${value}"${(d.scope||'one')===value?' checked':''}><span>${label}</span></label>`).join('')+'</div></fieldset>';
  return `<div class="pw-event-repeat-row"><label class="pw-event-field"><span>Повтор</span><select name="repeat"><option value="">Не повторять</option>${Object.entries(PLANNER_SERIES).map(([value,label])=>`<option value="${value}"${d.repeat===value?' selected':''}>${label}</option>`).join('')}</select></label>`
   +`<label class="pw-event-field pw-event-until"${d.repeat?'':' hidden'}><span>До</span><input type="date" name="until" value="${esc(d.until||'')}"></label></div><p class="pw-event-note pw-event-repeat-note" data-event-repeat aria-live="polite"${d.repeat?'':' hidden'}></p>`;
 }
 // Даты повтора и причина, если повторить нельзя.
 function seriesPlan(d){
  if(!d.repeat)return null;const rule={freq:d.repeat,until:d.until},result=plannerSeriesDates(data(),d.people,d.date,rule);
  return {rule,dates:result.dates,skipped:result.skipped,issue:plannerSeriesIssue(rule,d.date,result)};
 }
 const eventsWord=n=>n%10===1&&n%100!==11?'событие':[2,3,4].includes(n%10)&&![12,13,14].includes(n%100)?'события':'событий';
 function seriesNote(plan){
  if(!plan)return '';if(plan.issue)return plan.issue;
  const last=plan.dates.at(-1),skipped=plan.rule.freq==='workdays'?0:plan.skipped.length;
  return `${plan.dates.length} ${eventsWord(plan.dates.length)}: ${plannerEventDayLabel(plan.dates[0])} — ${plannerEventDayLabel(last)}${skipped?` · без нерабочих дней: ${skipped}`:''}`;
 }
 const when=d=>Number.isFinite(d.start)&&Number.isFinite(d.end)&&d.end>d.start?`${plannerEventDayLabel(d.date)} · ${span(d.start,d.end)} · ${plannerDurationMinutes((d.end-d.start)*60)}`:plannerEventDayLabel(d.date);
 function readForm(form,d){
  const field=key=>form.elements.namedItem(key)?.value??'',start=parseTime(field('start')),end=parseTime(field('end'));
  return {...d,kind:form.querySelector('[name=kind]:checked')?.value||d.kind,title:field('title'),date:field('date')||d.date,start,end:end===0&&start>0?24:end,people:[...form.querySelectorAll('[data-event-person]')].map(chip=>chip.dataset.eventPerson),job_id:field('job_id')||null,note:String(field('note')).trim()||null,
   repeat:field('repeat')||'',until:field('until')||'',scope:form.querySelector('[name=scope]:checked')?.value||'one'};
 }
 const overtimeReason=slot=>{
  const row=data().settings.staffDay[slot.person+'|'+slot.date];
  const absent=row?.absence&&(!(row.end_h>row.start_h)||slot.start>=row.end_h);
  const reason=absent?plannerAbsenceLabel(row.absence):dayWindow(slot.person,slot.date,data().settings)?'Вне смены':'Выходной';
  return name(slot.person)+' · '+reason+' · '+plannerEventDayLabel(slot.date)+' '+span(slot.start,slot.end)+' · '+plannerHoursLabel(slot.end-slot.start)+' ч';
 };
 function previewGroups(d,existing){
  const series=plannerSeriesOf(existing),plan=series?null:seriesPlan(d);
  const fields={kind:d.kind,title:d.title.trim()||PLANNER_EVENT_TITLES[d.kind]||'Событие',job_id:d.job_id,note:d.note};
  const group=existing?{...clone(existing),people:d.people,parts:[{id:existing.parts[0].id||'event',date:d.date,start:d.start,end:d.end,offset:0}],event:{...existing.event,...fields}}
   :plannerEventGroup({id:'draft',people:d.people,date:d.date,start:d.start,end:d.end,...fields,created_by:actor().id});
  const rest=plan&&!plan.issue?plan.dates.slice(1).map((date,i)=>plannerEventGroup({id:'draft-'+i,people:d.people,date,start:d.start,end:d.end,...fields,created_by:actor().id})):[];
  return [group,...rest];
 }
 // Кто в это время занят и где ближайшее общее свободное окно; создать можно и с пересечением.
 function check(d,existing=null){
  const valid=Number.isFinite(d.start)&&Number.isFinite(d.end)&&d.end>d.start&&d.people.length;if(!valid)return {html:'',free:null,overtime:[]};
  const rows=[...new Map(plannerBusyRows(data(),d.people,d.date,d.start,d.end,d.key).map(r=>[r.person+'|'+r.group.source_key,r])).values()];
  const outside=d.people.filter(id=>{const w=dayWindow(id,d.date,data().settings);return !w||d.start<w.start-1e-7||d.end>w.ceiling+1e-7;});
  const overtime=actor().role==='admin'?requestedOvertime(previewGroups(d,existing),data()):[];
  let html='',free=null;
  if(rows.length){
   html+=`<div class="pw-event-warn">${plannerIcon('alert')}<span>${rows.slice(0,4).map(r=>`${esc(name(r.person))} в это время: ${esc(busyText(r))} (${span(r.part.start,r.part.end)}).`).join('<br>')}${rows.length>4?`<br>Ещё пересечений: ${rows.length-4}.`:''}<small>Создать можно и так — пересечение попадёт в «Требует решения».</small></span></div>`;
   free=plannerNearestFreeWindow(data(),d.people,d.date,d.start,d.end-d.start,d.key);
   html+=free?`<div class="pw-event-free">${plannerIcon('check')}<span>${free.date===d.date?'Общее свободное окно':'Ближайшее общее окно'}: ${free.date===d.date?'':esc(plannerEventDayLabel(free.date))+', '}${span(free.start,free.end)}.</span><button type="button" class="pw-event-free-move" data-event-free="${free.date}|${free.start}|${free.end}">Перенести туда</button></div>`
    :'<p class="pw-event-note">Общего свободного окна такой длины в ближайшие две недели нет.</p>';
  }
  if(overtime.length){
   const lines=overtime.slice(0,4).map(slot=>esc(overtimeReason(slot))).join('<br>')+(overtime.length>4?`<br>Ещё сверхурочно: ${overtime.length-4}.`:'');
   html+=`<div class="pw-event-overtime">${plannerIcon('clock')}<span><strong>Сверхурочно</strong><br>${lines}<small>Смена и отсутствие сохранятся. Разрешение действует только на это событие.</small></span></div>`;
  }else if(outside.length)html+=`<p class="pw-event-note">${plannerIcon('clock')}Вне рабочего времени: ${esc(outside.map(name).join(', '))}.</p>`;
  return {html,free,overtime};
 }
 function openCard(value){
  const existing=value.key?eventOf(value.key):null,kind=existing?.event?.kind||value.kind||'office';
  draft={...value,people:[...(existing?.people||value.people)],kind,title:existing?plannerEventTitle(existing):value.title||PLANNER_EVENT_TITLES[kind],job_id:existing?.event?.job_id||value.job_id||'',note:existing?.event?.note||value.note||'',
   repeat:value.repeat||'',until:value.repeat?value.until||plannerSeriesUntil(value.date,value.repeat):'',scope:value.scope||'one'};
  let touched=!!existing,previousKind=draft.kind;
  const dialog=api.createDialog(existing?'Событие':'Новое событие',cardBody(draft),async()=>save(form,existing),existing?'Сохранить':'Создать',{event:true,subtitle:esc(when(draft))});
  const form=dialog.querySelector('form'),checkNode=dialog.querySelector('[data-event-check]'),people=dialog.querySelector('[data-event-people]');
  const sync=()=>{if(!dialog.open)return;const next=readForm(form,draft);
   if(next.kind==='absence'&&!existing&&api.absenceCard){const w=dayWindow(next.people[0],next.date,data().settings),from_h=w&&Number.isFinite(next.start)&&next.start>w.start+1e-7&&next.start<w.end-1e-7?next.start:null;dialog.close();api.absenceCard({person:next.people[0],from:next.date,to:next.date,from_h});return;}
   if(next.kind!==previousKind){if(!touched||!next.title.trim()||next.title===PLANNER_EVENT_TITLES[previousKind]){form.elements.namedItem('title').value=PLANNER_EVENT_TITLES[next.kind];next.title=PLANNER_EVENT_TITLES[next.kind];touched=false;}previousKind=next.kind;}
   // Повтор: «до» по умолчанию — от выбранного правила; под полями — сколько событий и до какого дня.
   const untilField=form.elements.namedItem('until'),repeatNote=dialog.querySelector('[data-event-repeat]');
   if(untilField){untilField.closest('label').hidden=!next.repeat;if(next.repeat&&next.repeat!==draft.repeat&&(!untilField.value||untilField.dataset.auto==='true')){untilField.value=plannerSeriesUntil(next.date,next.repeat);untilField.dataset.auto='true';next.until=untilField.value;}}
   if(repeatNote){const plan=seriesPlan(next);repeatNote.hidden=!plan;repeatNote.textContent=seriesNote(plan);repeatNote.dataset.issue=String(!!plan?.issue);}
   // Этап 3а: время события по заявке входит в её затраты — человекочасы по себестоимости часа.
   const jobNote=dialog.querySelector('[data-event-job-note]'),manHours=next.job_id&&next.kind!=='absence'&&Number.isFinite(next.start)&&Number.isFinite(next.end)&&next.end>next.start?(next.end-next.start)*next.people.length:0;
   if(jobNote){jobNote.hidden=!manHours;jobNote.textContent=manHours?`Время войдёт в затраты заявки: ${String(Math.round(manHours*100)/100).replace('.',',')} чел·ч${seriesPlan(next)?' за каждое событие':''}.`:'';}
   draft=next;const sub=dialog.querySelector('.pw-head-sub');if(sub)sub.textContent=when(draft);const result=check(draft,existing);checkNode.innerHTML=result.html;
   const submit=dialog.querySelector('[type=submit]');if(submit&&dialog.dataset.busy!=='true')submit.textContent=result.overtime.length?(existing?'Сохранить сверхурочно':'Создать сверхурочно'):(existing?'Сохранить':'Создать');
   // Правка без изменений времени и состава: на месте остаётся само событие, призрак его не закрывает.
   const p=existing?.parts[0],same=!!p&&draft.date===p.date&&draft.start===p.start&&draft.end===p.end&&draft.people.length===existing.people.length&&draft.people.every(id=>existing.people.includes(id));
   if(Number.isFinite(draft.start)&&Number.isFinite(draft.end)&&draft.end>draft.start&&draft.people.length)paintDraft(draft,{solid:true,free:result.free,self:!same});else clearGhosts();position();};
  form.addEventListener('input',event=>{if(event.target.name==='title')touched=true;if(event.target.name==='until')event.target.dataset.auto='false';sync();});
  form.addEventListener('change',event=>{const add=event.target.closest('[data-event-add]');if(add?.value){const list=[...draft.people,add.value];people.innerHTML=peopleHTML(list);}sync();});
  dialog.addEventListener('click',event=>{
   const step=event.target.closest('[data-event-step]'),remove=event.target.closest('[data-event-remove]'),free=event.target.closest('[data-event-free]');
   if(step){const input=form.elements.namedItem(step.dataset.eventStep),now=parseTime(input.value),base=Number.isFinite(now)?(now===0&&step.dataset.eventStep==='end'?24:now):draft[step.dataset.eventStep];input.value=timeValue(Math.max(0,Math.min(24,base+Number(step.dataset.delta)*PLANNER_EVENT_STEP)));sync();}
   else if(remove){people.innerHTML=peopleHTML(draft.people.filter(id=>id!==remove.dataset.eventRemove));sync();(people.querySelector('.pw-event-person-remove,[data-event-add]')||form.elements.namedItem('title')).focus({preventScroll:true});}
   else if(free){const [date,start,end]=free.dataset.eventFree.split('|');form.elements.namedItem('date').value=date;form.elements.namedItem('start').value=timeValue(Number(start));form.elements.namedItem('end').value=timeValue(Number(end));sync();dialog.querySelector('[type=submit]')?.focus({preventScroll:true});}
  });
  dialog.addEventListener('close',()=>{draft=null;clearGhosts();});
  // Повтор, выбранный заранее («Повторять…»), — значением поля, а не только атрибутом разметки.
  const repeatField=form.elements.namedItem('repeat');if(repeatField&&draft.repeat)repeatField.value=draft.repeat;
  sync();const title=form.elements.namedItem('title');if(!state().mobile){title.focus({preventScroll:true});title.select();}
  return dialog;
 }
 async function save(form,existing){
  const d=readForm(form,draft);
  if(!Number.isFinite(d.start)||!Number.isFinite(d.end))throw Error('Укажите время начала и конца события.');
  if(d.end<=d.start)throw Error('Конец события должен быть позже начала.');
  const fields={kind:d.kind,title:d.title.trim(),job_id:d.job_id,note:d.note};
  const series=plannerSeriesOf(existing),plan=series?null:seriesPlan(d);if(plan?.issue)throw Error(plan.issue);
  const seriesId=plan?crypto.randomUUID():null,seriesFields=plan?{series_id:seriesId,series:plan.rule}:{};
  const group=existing?{...clone(existing),people:d.people,parts:[{id:existing.parts[0].id||'event',date:d.date,start:d.start,end:d.end,offset:0}],event:{...existing.event,...fields,...seriesFields},...(series&&d.scope==='following'?{scope:'following'}:{})}
   :plannerEventGroup({id:crypto.randomUUID(),...fields,...seriesFields,people:d.people,date:d.date,start:d.start,end:d.end,created_by:actor().id});
  // Серия — одной операцией: первое событие и следующие даты по правилу.
  const rest=plan?plan.dates.slice(1).map(date=>plannerEventGroup({id:crypto.randomUUID(),...fields,...seriesFields,people:d.people,date,start:d.start,end:d.end,created_by:actor().id})):[];
  const changes=[group,...rest];
  const actions=actor().role==='admin'?requestedOvertime(changes,data()).map(slot=>({...slot,action:'approve'})):[];
  const options={...(plan||group.scope?{keepPeriod:true}:{}),...(actions.length?{actions}:{})};
  await api.applyChanges(changes,plan?(existing?'Повтор события':'Новая серия событий'):group.scope?'Изменение событий серии':existing?(actions.length?'Изменение события сверхурочно':'Изменение события'):(actions.length?'Новое событие сверхурочно':'Новое событие'),options);
  api.saved(plan?`Создано ${plan.dates.length} ${eventsWord(plan.dates.length)} · до ${plannerEventDayLabel(plan.dates.at(-1))}`:group.scope?'Изменены это и следующие события':existing?(actions.length?'Событие изменено сверхурочно':'Событие изменено'):(actions.length?'Событие создано сверхурочно':'Событие создано'));api.pick({key:group.source_key,part:group.parts[0].id,person:d.people.includes(state().selection?.person)?state().selection.person:d.people[0]});revealIfHidden(group);focusCard(group,state().selection?.person);
 }
 // Карточка — рядом с выделением: справа от крайней дорожки, а если места нет — слева.
 function position(){
  const dialog=api.dialog();if(!draft||!dialog?.classList.contains('pw-event-dialog')||dialog.dataset.floating!=='true')return;
  const base=api.q('.pw-body')?.getBoundingClientRect();if(!base)return;dialog.style.maxHeight=Math.max(220,base.height-16)+'px';
  const marks=api.qa('.pw-event-ghost:not(.pw-ev-free)'),anchors=marks.length?marks:api.qa('.pw-plan').filter(el=>el.dataset.key===draft.key),box=dialog.getBoundingClientRect();
  if(!anchors.length){dialog.style.left='auto';dialog.style.right='16px';dialog.style.top='16px';return;}
  const lanes=anchors.map(n=>(n.closest('.pw-lane')||n).getBoundingClientRect()),right=Math.max(...lanes.map(r=>r.right)),left=Math.min(...lanes.map(r=>r.left)),top=Math.min(...anchors.map(n=>n.getBoundingClientRect().top));
  let x=right+12-base.left;if(x+box.width>base.width-8)x=left-12-box.width-base.left;if(x<8)x=Math.max(8,base.width-box.width-8);
  dialog.style.left=x+'px';dialog.style.right='auto';dialog.style.top=Math.max(8,Math.min(base.height-box.height-8,top-base.top-8))+'px';
 }

 // ------------------------------------------------------------ действия
 async function remove(group){
  if(!group)return;const issue=api.editIssue(group);if(issue)return api.notify(issue);
  await api.applyChanges([{source_key:group.source_key,kind:'event',delete:true,people:group.people,parts:clone(group.parts),event:clone(group.event||{})}],'Удаление события');
  const s=state();if(s.selection?.source_key===group.source_key){s.selection=null;s.contextOpen=s.contextOpen&&!s.mobile&&s.contextKind!=='event';s.contextKind='overview';}
  api.paint();api.saved('Событие удалено');
  // Карточки больше нет: фокус — на «Отменить», чтобы Enter или Ctrl + Z вернули событие.
  api.q('.pw-save-state [data-pw=undo]')?.focus({preventScroll:true});
 }
 // «Удалить это и следующие» — следующие события серии сервер находит сам; Ctrl + Z возвращает все.
 async function removeFollowing(group){
  if(!group||!plannerSeriesOf(group))return;const issue=api.editIssue(group);if(issue)return api.notify(issue);
  await api.applyChanges([{source_key:group.source_key,kind:'event',delete:true,scope:'following',people:group.people,parts:clone(group.parts),event:clone(group.event||{})}],'Удаление событий серии',{keepPeriod:true});
  const s=state();if(s.selection?.source_key===group.source_key){s.selection=null;s.contextOpen=s.contextOpen&&!s.mobile&&s.contextKind!=='event';s.contextKind='overview';}
  api.paint();api.saved('Удалены это и следующие события');api.q('.pw-save-state [data-pw=undo]')?.focus({preventScroll:true});
 }
 // Передать событие: участник from уступает место участнику to (только администратор).
 async function pass(group,from,to){
  if(!group||!editable(group)||actor().role!=='admin')return api.notify('Передать событие может администратор.');
  if(!to||group.people.includes(to))return;const people=[...new Set(group.people.map(id=>id===from?to:id))];
  await api.applyChanges([{...clone(group),people}],'Передача события');api.saved('Событие передано: '+name(to));
  api.pick({key:group.source_key,part:group.parts[0].id||'event',person:to});revealIfHidden(group);
 }
 // «Повторять…» — карточка события с выбранным повтором.
 function repeatCard(group){
  if(!editable(group))return api.notify(api.editIssue(group)||'Изменять это событие может администратор или автор.');
  if(plannerSeriesOf(group))return api.notify('Событие уже входит в серию.');
  const p=group.parts[0],dialog=openCard({key:group.source_key,date:p.date,start:p.start,end:p.end,people:group.people,repeat:'weekly'});
  dialog?.querySelector('[name=repeat]')?.focus({preventScroll:true});return dialog;
 }
 async function duplicate(group){
  if(!copyable(group))return api.notify('Копию события может поставить администратор или участник себе.');
  const date=plannerEventCopyDate(data(),group),twin=plannerEventCopy(group,{id:crypto.randomUUID(),date,created_by:actor().id});
  await api.applyChanges([twin],'Копия события');api.saved('Копия · '+plannerEventDayLabel(date));
  api.pick({key:twin.source_key,part:'event',person:state().selection?.person&&twin.people.includes(state().selection.person)?state().selection.person:twin.people[0]});revealIfHidden(twin);focusCard(twin,state().selection?.person);
 }
 // Показать событие на экране: день и время у верхнего края видимых часов.
 function reveal(group){
  const part=group?.parts[0],day=part&&dayOf(part.date),cal=api.q('.pw-calendar');if(!day||!cal)return;
  const lane=laneOf(part.date,group.people.find(id=>laneOf(part.date,id))||group.people[0]);
  cal.scrollTop=api.calendarTop(bodyOf(day))+(Math.max(part.start,Number(day.dataset.start))-Number(day.dataset.start))*Number(day.dataset.scale)-api.stickyTop()-24;
  if(lane){const box=lane.getBoundingClientRect(),view=cal.getBoundingClientRect();if(box.left<view.left||box.right>view.right)cal.scrollLeft+=box.left-view.left-api.gutter();}
 }
 function focusCard(group,person){const card=api.qa('.pw-plan').find(el=>el.dataset.key===group.source_key&&(!person||el.dataset.person===person))||api.qa('.pw-plan').find(el=>el.dataset.key===group.source_key);card?.focus({preventScroll:true});}
 function revealIfHidden(group){
  const cal=api.q('.pw-calendar'),card=api.qa('.pw-plan').find(el=>el.dataset.key===group.source_key);if(!cal||!card)return reveal(group);
  const box=card.getBoundingClientRect(),view=cal.getBoundingClientRect();if(box.bottom<view.top+api.stickyTop()+8||box.top>view.bottom-8)reveal(group);
 }
 async function click(action){
  const group=api.selectedGroup();if(group?.kind!=='event')return;
  if(action==='event-edit'){if(!editable(group))return api.notify(api.editIssue(group)||'Изменять это событие может администратор или автор.');const p=group.parts[0];openCard({key:group.source_key,date:p.date,start:p.start,end:p.end,people:group.people});}
  else if(action==='event-copy')await duplicate(group);
  else if(action==='event-delete')await remove(group);
  else if(action==='event-delete-following')await removeFollowing(group);
  else if(action==='event-repeat')repeatCard(group);
 }
 // Del — удалить, Ctrl + D — копия на следующий рабочий день, Alt + ↑/↓ — сдвиг на 15 минут.
 async function keydown(event){
  if(event.target.closest?.('input,textarea,select,[contenteditable=true]'))return false;
  const group=api.selectedGroup();if(group?.kind!=='event'||api.editor()||api.gesture())return false;
  const mod=event.ctrlKey||event.metaKey;
  if(mod&&!event.altKey&&!event.shiftKey&&event.code==='KeyD'){event.preventDefault();await duplicate(group).catch(error=>api.notify(error.message));return true;}
  if(!mod&&!event.altKey&&['Delete','Backspace'].includes(event.key)){event.preventDefault();if(editable(group))await remove(group).catch(error=>api.notify(error.message));else api.notify(api.editIssue(group)||'Изменять это событие может администратор или автор.');return true;}
  return false;
 }
 // Панель «Детали» выбранного события.
 function contextHTML(selection){
  const group=eventOf(selection.source_key)||data().groups.find(g=>g.kind==='event'&&g.event_id===selection.id);
  if(!group)return '<p class="pw-caption">Событие удалено или вне загруженного периода.</p>';
  const part=group.parts[0],kind=group.event?.kind||'office',job=data().requests.find(r=>r.id===group.event?.job_id),author=group.event?.created_by,can=editable(group);
  const series=plannerSeriesOf(group);
  const actions=api.cardActions(can?'<button type="button" class="btn primary amber" data-pw="event-edit">Изменить</button>':'',[copyable(group)&&api.menuItem('event-copy','copy','Дублировать · Ctrl + D'),can&&!series&&api.menuItem('event-repeat','repeat','Повторять…'),can&&api.menuItem('event-delete','trash',series?'Удалить только это · Del':'Удалить · Del','',true),can&&series&&api.menuItem('event-delete-following','trash','Удалить это и следующие','',true),api.menuItem('layout-history','history','История изменений')]);
  // Та же шапка, что у задания и дороги (26.12): вид события, название, время, участники; ниже — сведения строками.
  return entityHeadHTML({kind:`<span class="pw-entity-kind pw-event-chip" data-event-kind="${esc(kind)}">${kindIcon(kind)}${esc(kindLabel(kind))}</span>`,kicker:kindLabel(kind),status:series?`<span class="pw-entity-badge pw-entity-series">${plannerIcon('repeat')}${esc('Повторяется '+(PLANNER_SERIES_SHORT[series.freq]||''))}</span>`:'',title:plannerEventTitle(group),when:`${plannerEventDayLabel(part.date)} · ${span(part.start,part.end)} · ${plannerDurationMinutes((part.end-part.start)*60)}`,who:group.people.map(id=>name(id)).join(', '),badges:[group.pending&&{text:'Ожидает отправки',tone:'warning'}]})
   +api.conflictsHTML(group,[group])
   +entityFactsHTML([job&&{label:'Заявка',value:`${jobCode(job)}${job.clients?.name?' · '+job.clients.name:''}`,target:{pw:'entity',kind:'request',id:job.id}},author&&{label:'Создал(а)',value:name(author)}])
   +(group.event?.note?`<h3 class="entity-section-title">Заметка</h3><p class="pw-event-note-text">${esc(group.event.note)}</p>`:'')
   +(can?'':`<p class="pw-caption">${esc(api.editIssue(group)||'Изменять это событие может администратор или автор.')}</p>`)+actions;
 }
 // Строка действий над графиком (на телефоне — снизу), как у выбранного бруска.
 function floatingHTML(group){
  const part=group.parts[0],mobile=state().mobile,can=editable(group);
  return `<div class="schedule-floating-main"><span class="pw-floating-title">${esc(plannerEventLabel(group))}<small>${span(part.start,part.end)}</small></span><div class="pw-floating-buttons">`
   +(can?`<button type="button" class="pw-drag-grip schedule-grip" data-pw="drag-grip" aria-label="Перетащить событие" title="Перетащить">${plannerIcon('move')}</button><button type="button" class="btn" data-pw="event-edit">Изменить</button>`:'')
   +(copyable(group)&&!mobile?'<button type="button" class="btn" data-pw="event-copy" title="Ctrl + D">Дублировать</button>':'')
   +(can&&!mobile?'<button type="button" class="btn" data-pw="event-delete" title="Del">Удалить</button>':'')
   +(mobile?'<button type="button" class="btn" data-pw="part-details">Подробнее</button>':'')+'</div></div>';
 }
 // Долгое нажатие на телефоне не открывает меню браузера.
 const contextMenu=event=>{if(Date.now()-pressedAt<1500&&event.target.closest?.('#canonicalPlannerHost .pw-lane'))event.preventDefault();};
 return {pointerDown,hover,hideHint,openCard,position,click,keydown,contextHTML,floatingHTML,contextMenu,reveal,pass,repeatCard,removeFollowing,duplicate,remove,editable,copyable,label:plannerEventLabel,clearGhosts,get draft(){return draft;}};
}
