import {PLANNER_EVENT_KINDS,PLANNER_EVENT_TITLES,plannerEventCanCreate,plannerSeriesOf} from './core/planner-events.js';
import {plannerClock} from './core/planner-workspace.js';
import {plannerEscape as esc,plannerIcon,plannerPersonName,PLANNER_EVENT_ICONS} from './planner-view.js';
import {plannerEventDayLabel} from './planner-events-ui.js';
import {dayWindow} from './core/schedule.js';

// Меню правой кнопкой (п. 23): по пустому месту дорожки — новое событие здесь, отсутствие с этого часа,
// разместить задание на этот день, рабочие часы дня; по событию — изменить, дублировать, повторять,
// передать, удалить; по бруску задания — его меню; по отсутствию — его действия.
// С клавиатуры — Shift + F10 или клавиша меню на дорожке и бруске; стрелки, Enter, Esc.
const floor=t=>Math.floor(t*4+1e-7)/4;
const crewOf=order=>[...new Set([order.lead_engineer,...(order.engineer_ids||[])].filter(Boolean))];

export function createPlannerContextMenu(api){
 const state=()=>api.state(),data=()=>api.data(),actor=()=>api.actor();
 let node=null,restore=null,where=null,openedAt=0;
 const name=id=>plannerPersonName(data(),id);
 const item=(action,icon,label,{hint='',attrs='',disabled=false,risky=false}={})=>`<button type="button" role="menuitem" tabindex="-1" data-pw="${action}"${attrs?' '+attrs:''}${disabled?' disabled':''}${risky?' class="pw-menu-risky"':''}><span class="pw-menu-icon">${plannerIcon(icon)}</span><span class="pw-menu-label">${esc(label)}${hint?`<small>${esc(hint)}</small>`:''}</span></button>`;
 const group=(caption,items)=>{const list=items.filter(Boolean);return list.length?`<div class="pw-menu-group" role="group" aria-label="${esc(caption)}"><span class="pw-menu-caption">${esc(caption)}</span>${list.join('')}</div>`:'';};

 // Что под курсором: событие, брусок задания, отсутствие или пустое место дорожки (день и время, неделя — день).
 function targetAt(element,x,y){
  const s=state();if(!s||s.mode!=='graph'||!data())return null;
  const plan=element.closest?.('.pw-plan');
  if(plan){const g=data().groups.find(x=>x.source_key===plan.dataset.key);return g?{kind:g.kind==='event'?'event':'part',group:g,part:g.parts.find(p=>p.id===plan.dataset.part)||g.parts[0],person:plan.dataset.person,element:plan}:null;}
  const away=element.closest?.('[data-pw=absence]');
  if(away)return {kind:'absence',id:away.dataset.id,person:away.dataset.person,date:away.dataset.date,element:away};
  if(element.closest?.('button:not(.pw-week-day-lane),a,input,select,textarea,.pw-fact-hit,.pw-fact-mark,.calendar-boundary'))return null;
  const lane=element.closest?.('.pw-lane');
  if(lane&&lane.closest('.pw-day-body')){
   const day=lane.closest('.pw-day'),body=day.querySelector('.pw-day-body'),start=Number(day.dataset.start),end=Number(day.dataset.end),scale=Number(day.dataset.scale);
   const top=y??body.getBoundingClientRect().top,time=Math.max(start,Math.min(end-.25,floor(start+(top-body.getBoundingClientRect().top)/scale)));
   return {kind:'place',person:lane.dataset.person,date:day.dataset.date,time:Number.isFinite(time)?time:null,closed:day.dataset.closed==='true',element:lane};
  }
  const cell=element.closest?.('.pw-week-day-lane');
  if(cell){
   // Неделя шкалой (п. 18): час — по высоте в колонке дня; в списке недели на телефоне часа нет.
   const day=cell.closest('.pw-week-day'),col=cell.closest('.pw-week-col');let time=null;
   if(col&&y!=null){const start=Number(col.dataset.start),end=Number(col.dataset.end),scale=Number(col.dataset.scale);time=Math.max(start,Math.min(end-.25,floor(start+(y-col.getBoundingClientRect().top)/scale)));}
   return {kind:'place',person:cell.dataset.person,date:day?.dataset.date,time:Number.isFinite(time)?time:null,closed:day?.dataset.closed==='true',element:cell};
  }
  return null;
 }

 // Пустое место: новое событие с этого времени (час), отсутствие, задание на этот день, часы дня.
 function placeHTML(t){
  const me=actor(),admin=me.role==='admin',own=plannerEventCanCreate(me,t.person),w=dayWindow(t.person,t.date,data().settings);
  const start=t.time??(w?Math.ceil(w.start*4)/4:9),end=Math.min(24,start+1),at=t.time!=null?' · '+plannerClock(t.time):'';
  const kinds=Object.keys(PLANNER_EVENT_KINDS).filter(k=>k!=='absence');
  const events=own&&data().eventsReady?kinds.map(kind=>item('menu-event',PLANNER_EVENT_ICONS[kind]||'briefcase',PLANNER_EVENT_TITLES[kind],{attrs:`data-kind="${kind}" data-person="${esc(t.person)}" data-date="${t.date}" data-start="${start}" data-end="${end}"`})):[];
  const from=t.time!=null&&w&&t.time>w.start+1e-7&&t.time<w.end-1e-7?t.time:null,absent=data().settings?.staffDay?.[t.person+'|'+t.date]?.absence;
  const away=(admin||t.person===me.id)&&!absent?[
   from!=null&&item('menu-absence','away',(admin?'Отсутствие с ':'Запросить отсутствие с ')+plannerClock(from)+'…',{attrs:`data-person="${esc(t.person)}" data-date="${t.date}" data-from="${from}"`}),
   item('menu-absence','away',admin?'Отсутствие на день…':'Запросить отсутствие на день…',{attrs:`data-person="${esc(t.person)}" data-date="${t.date}"`})]:[];
  const waiting=api.canPlace()?unplanned(t):[],more=waiting.length>3?waiting.length-3:0;
  const tasks=waiting.slice(0,3).map(o=>{const late=o.date_to&&o.date_to<t.date;return item('menu-place','tasks',`№${o.number??'—'} · ${o.title||'Задание'}`,{hint:late?'срок до '+plannerEventDayLabel(o.date_to)+' — раньше этого дня':o.date_to?'срок до '+plannerEventDayLabel(o.date_to):'без срока',attrs:`data-id="${esc(o.id)}" data-person="${esc(t.person)}" data-date="${t.date}"`,disabled:!!late});}).concat(more?[item('menu-unplanned','inbox',`Ещё ${more} — в «Без размещения»`)]:[]);
  const hours=admin||t.person===me.id?[item('menu-workday','calendar',admin?'Рабочие часы дня…':'Запросить изменение дня…',{attrs:`data-person="${esc(t.person)}" data-date="${t.date}"`})]:[];
  return {head:`${plannerEventDayLabel(t.date)}${at} · ${name(t.person)}`,html:group('Новое событие',events)+group('Отсутствие',away)+group('Разместить задание на этот день',tasks)+group('День',hours)};
 }
 // Задания без размещения в периоде (как строка «Без размещения» в обзоре), которые может делать этот человек.
 function unplanned(t){
  const s=state(),planned=new Set(data().groups.filter(g=>g.order_id&&(g.parts||[]).some(p=>p.date>=s.from&&p.date<=s.to)).map(g=>g.order_id));
  return data().orders.filter(o=>!['completed','cancelled','review'].includes(o.status)&&!planned.has(o.id)&&(!o.date_from||o.date_from<=s.to&&(!o.date_to||o.date_to>=s.from)))
   .filter(o=>{const crew=crewOf(o);return !crew.length||crew.includes(t.person);})
   .sort((a,b)=>String(a.date_to||'9999').localeCompare(String(b.date_to||'9999')));
 }
 // Событие: изменить, дублировать, повторять, передать (администратор), удалить.
 function eventHTML(t){
  const g=t.group,ev=api.events,can=ev.editable(g),series=plannerSeriesOf(g),admin=actor().role==='admin';
  const others=admin&&can?data().profiles.filter(p=>p.active!==false&&p.role==='engineer'&&!g.people.includes(p.id)).slice(0,8):[];
  const html=group('Событие',[can&&item('event-edit','pencil','Изменить…'),ev.copyable(g)&&item('event-copy','copy','Дублировать',{hint:'Ctrl + D · на следующий рабочий день'}),can&&!series&&item('event-repeat','repeat','Повторять…'),item('layout-history','history','История изменений')])
   +group(`Передать${g.people.length>1?' вместо: '+name(t.person).split(/\s+/)[0]:''}`,others.map(p=>item('menu-pass','users',p.full_name||'Сотрудник',{attrs:`data-person="${esc(p.id)}" data-from="${esc(t.person)}"`})))
   +group('Удалить',[can&&item('event-delete','trash',series?'Только это событие':'Удалить',{hint:'Del',risky:true}),can&&series&&item('event-delete-following','trash','Это и следующие',{risky:true})]);
  const p=g.parts[0];return {head:`${PLANNER_EVENT_KINDS[g.event?.kind]||'Событие'} · ${plannerEventDayLabel(p.date)} ${plannerClock(p.start)}–${plannerClock(p.end)}`,html};
 }
 function absenceHTML(t){
  const a=api.absence.selected();if(!a)return null;
  return {head:api.absence.label(a),html:api.absence.menuHTML(a,item,group)};
 }

 function open(t,{x,y,keyboard=false}={}){
  close(false);if(!t)return false;
  // Брусок задания: выбрать его и открыть его же меню (как «⋯»).
  if(t.kind==='part'){api.pick({key:t.group.source_key,part:t.part.id,person:t.person});const html=api.partMenuHTML(t.group,t.part);if(!html)return false;return mount({head:'',html,raw:true},t,x,y,keyboard);}
  if(t.kind==='event'){api.pick({key:t.group.source_key,part:t.part?.id||'event',person:t.person});return mount(eventHTML(t),t,x,y,keyboard);}
  if(t.kind==='absence'){api.absence.select(t.id,t.person);const m=absenceHTML(t);return m?mount(m,t,x,y,keyboard):false;}
  const m=placeHTML(t);if(!m.html)return false;return mount(m,t,x,y,keyboard);
 }
 function mount(m,t,x,y,keyboard){
  const app=api.q('.app');if(!app)return false;
  where=t;restore=keyboard?document.activeElement:null;
  node=document.createElement('div');node.className='pw-more-menu pw-context-menu';node.setAttribute('role','menu');node.dataset.pwMenu='context';
  node.setAttribute('aria-label',m.head||'Действия');
  node.innerHTML=(m.head?`<p class="pw-context-menu-head">${esc(m.head)}</p>`:'')+(m.raw?m.html.replace(/^<div class="schedule-floating-menu">|<\/div>$/g,''):m.html);
  node.querySelectorAll('button').forEach(b=>{b.setAttribute('role','menuitem');b.tabIndex=-1;});
  app.append(node);
  const box=t.element.getBoundingClientRect(),left=x??box.left+Math.min(24,box.width/2),top=y??box.top+Math.min(24,box.height/2);
  // У курсора; не помещается вниз — открывается вверх от него. Второй раз — после раскладки шрифтов.
  const place=()=>{if(!node)return;const w=node.offsetWidth,h=node.offsetHeight,down=top+h+8<=window.innerHeight;
   node.style.left=Math.max(8,Math.min(left,window.innerWidth-w-8))+'px';node.style.top=Math.max(8,down?top:Math.min(top-h,window.innerHeight-h-8))+'px';};
  place();requestAnimationFrame(place);
  openedAt=Date.now();first()?.focus({preventScroll:true});return true;
 }
 const items=()=>node?[...node.querySelectorAll('button[role=menuitem]:not(:disabled)')]:[];
 const first=()=>items()[0];
 function close(focusBack=true){if(!node)return;node.remove();node=null;where=null;if(focusBack&&restore?.isConnected)restore.focus({preventScroll:true});restore=null;}

 // Правая кнопка мыши; долгое нажатие на телефоне — по-прежнему лист нового события.
 function contextmenu(event){
  if(!event.target.closest?.('#canonicalPlannerHost')||event.target.closest('.pw-context-menu'))return false;
  if(event.pointerType==='touch'||state()?.mobile)return false;
  const t=targetAt(event.target,event.clientX,event.clientY);if(!t)return false;
  event.preventDefault();return open(t,{x:event.clientX,y:event.clientY});
 }
 // Клавиатура: Shift + F10 или клавиша меню — меню фокуса; в меню — стрелки, Home, End, Esc, Tab закрывает.
 function keydown(event){
  if(node){
   const list=items(),at=list.indexOf(document.activeElement);
   if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();return true;}
   if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();const next=event.key==='ArrowDown'?(at+1)%list.length:(at-1+list.length)%list.length;list[next]?.focus({preventScroll:true});return true;}
   if(event.key==='Home'||event.key==='End'){event.preventDefault();(event.key==='Home'?list[0]:list.at(-1))?.focus({preventScroll:true});return true;}
   if(event.key==='Tab'){close(false);return false;}
   return node.contains(event.target);
  }
  if(!(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10'))return false;
  const el=document.activeElement;if(!el?.closest?.('#canonicalPlannerHost'))return false;
  const t=targetAt(el,null,null);if(!t)return false;event.preventDefault();return open(t,{keyboard:true});
 }
 // Щелчок мимо меню, прокрутка и смена размера окна закрывают его.
 function pointerdown(event){if(node&&!node.contains(event.target))close(false);}
 // Прокрутка уводит место из-под меню; запоздалое событие прокрутки сразу после открытия его не закрывает.
 function scroll(event){if(node&&!node.contains(event.target)&&Date.now()-openedAt>250)close(false);}
 async function click(action,button){
  const t=where;close(false);
  if(action==='menu-event'){api.events.openCard({kind:button.dataset.kind,date:button.dataset.date,start:Number(button.dataset.start),end:Number(button.dataset.end),people:[button.dataset.person],title:PLANNER_EVENT_TITLES[button.dataset.kind]});return;}
  if(action==='menu-absence'){api.absence.openCard({person:button.dataset.person,from:button.dataset.date,to:button.dataset.date,from_h:button.dataset.from!=null?Number(button.dataset.from):null});return;}
  if(action==='menu-unplanned'){api.openUnplanned();return;}
  if(action==='menu-workday'){api.workDay(button.dataset.person,button.dataset.date,t?.element?.isConnected?t.element:null);return;}
  if(action==='menu-pass'){const g=t?.group||api.selectedGroup();if(g)await api.events.pass(g,button.dataset.from,button.dataset.person).catch(error=>api.notify(error.message));return;}
  if(action==='menu-place'){const order=data().orders.find(o=>o.id===button.dataset.id);if(order)await api.placeOrder(order,button.dataset.date,button.dataset.person).catch(error=>api.notify(error.message));}
 }
 return {contextmenu,keydown,pointerdown,scroll,click,close,open,targetAt,get isOpen(){return !!node;}};
}
