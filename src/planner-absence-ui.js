import {PLANNER_ABSENCE_REASONS,plannerAbsenceLabel,plannerAbsences,plannerAbsenceById,plannerAbsenceIssue,plannerAbsenceSummary,plannerAbsenceRange,plannerAbsenceTitle,plannerWorkDays,plannerNormalWindow} from './core/planner-absence.js';
import {plannerClock,plannerDate,plannerLocalTime} from './core/planner-workspace.js';
import {plannerEscape as esc,plannerIcon,plannerPersonName,plannerColumns} from './planner-view.js';
import {entityHeadHTML} from './planner-entity-view.js';

import {orderCode,tripCode} from './entity-codes.js';
// Отсутствие в графике (этап 2, п. 24 и 28): протянуть по дням недели у человека или выбрать
// «Отсутствие» в карточке события — карточка с причиной и датами; администратор отмечает сразу,
// инженер отправляет запрос. Выбранное отсутствие — детали и действия, Del снимает его,
// Ctrl + Z возвращает. Сохраняет хранилище графика (saveAbsence), без связи — не сохраняет.
const parseTime=value=>{const [h,m]=String(value||'').split(':').map(Number);return Number.isFinite(h)&&Number.isFinite(m)?h+m/60:NaN;};
const hm=hours=>{const m=Math.round(Math.max(0,hours)*60);return Math.floor(m/60)+':'+String(m%60).padStart(2,'0');};
const dayName=date=>{const day=new Date(date+'T12:00:00Z'),weekday=new Intl.DateTimeFormat('ru-RU',{weekday:'short',timeZone:'UTC'}).format(day);return weekday+' '+Number(date.slice(8,10))+'.'+date.slice(5,7);};

export function createPlannerAbsence(api){
 const state=()=>api.state(),data=()=>api.data(),actor=()=>api.actor();
 const admin=()=>actor().role==='admin',name=id=>plannerPersonName(data(),id);
 let draft=null,drag=null,current=null;
 const all=()=>plannerAbsences(data().settings,api.people(),plannerDate(state().from,-62),plannerDate(state().to,62));
 const selected=()=>{const s=state().selection;return s?.kind==='absence'?plannerAbsenceById(data().settings,[s.person],plannerDate(state().from,-62),plannerDate(state().to,62),s.id):null;};
 const own=absence=>absence&&absence.person===actor().id;
 // Изменять отсутствие может администратор; инженер — только отменить свой запрос.
 const canEdit=absence=>!!absence&&admin();
 const canCancel=absence=>!!absence&&absence.requested&&own(absence)&&!admin();

 // ------------------------------------------------------------ карточка
 function engineers(selectedId){
  const list=data().profiles.filter(p=>p.active!==false&&(p.role==='engineer'||p.id===selectedId));
  return list.map(p=>`<option value="${esc(p.id)}"${p.id===selectedId?' selected':''}>${esc(p.full_name||'Сотрудник')}</option>`).join('');
 }
 function body(d){
  const reasons=Object.entries(PLANNER_ABSENCE_REASONS).map(([key,label])=>`<label class="pw-event-kind-choice pw-absence-reason" data-absence-reason="${key}"><input type="radio" name="reason" value="${key}"${d.reason===key?' checked':''}><span>${esc(label)}</span></label>`).join('');
  const who=admin()?`<label class="pw-event-field"><span>Кто</span><select name="person">${engineers(d.person)}</select></label>`
   :`<p class="pw-absence-who"><span class="pw-avatar" aria-hidden="true">${esc(name(d.person).split(/\s+/).map(w=>w[0]).slice(0,2).join(''))}</span>${esc(name(d.person))}</p>`;
  return `<div class="pw-event-form pw-absence-form">${who}<fieldset class="pw-event-group"><legend>Причина</legend><div class="pw-event-kinds">${reasons}</div></fieldset>`
   +`<div class="pw-event-when pw-absence-dates"><label class="pw-event-field"><span>С</span><input type="date" name="from" value="${esc(d.from)}" required></label><label class="pw-event-field"><span>По</span><input type="date" name="to" value="${esc(d.to)}" required></label></div>`
   +`<fieldset class="pw-event-group pw-absence-part"${d.from===d.to?'':' hidden'}><legend>Часть дня</legend><div class="pw-absence-part-row"><label class="pw-event-kind-choice"><input type="radio" name="part" value="day"${d.from_h==null?' checked':''}><span>Весь день</span></label>`
   +`<label class="pw-event-kind-choice pw-absence-from"><input type="radio" name="part" value="from"${d.from_h!=null?' checked':''}><span>С часа</span></label><input type="time" name="from_h" step="900" value="${d.from_h!=null?plannerClock(d.from_h):''}" aria-label="Отсутствие с часа"${d.from_h!=null?'':' disabled'}></div></fieldset>`
   +'<div class="pw-event-check" data-absence-check aria-live="polite"></div></div>';
 }
 function read(form,d){
  const field=key=>form.elements.namedItem(key)?.value??'',from=field('from')||d.from,to=field('to')||d.to,part=form.querySelector('[name=part]:checked')?.value;
  const fromH=from===to&&part==='from'?parseTime(field('from_h')):null;
  return {...d,person:admin()?field('person')||d.person:actor().id,reason:form.querySelector('[name=reason]:checked')?.value||d.reason,from,to,from_h:Number.isFinite(fromH)?fromH:null,partRequested:part==='from'&&from===to};
 }
 const subtitle=d=>[name(d.person),d.from===d.to?dayName(d.from)+(d.from_h!=null?' с '+plannerClock(d.from_h):''):plannerAbsenceRange(d.from,d.to)].join(' · ');
 function checkHTML(d){
  const issue=plannerAbsenceIssue(d,data(),actor());
  if(d.partRequested&&d.from_h==null)return `<p class="pw-event-note">${plannerIcon('clock')}Укажите час, с которого человека не будет.</p>`;
  if(issue)return `<p class="pw-event-note">${plannerIcon('alert')}${esc(issue)}</p>`;
  const summary=plannerAbsenceSummary(d,data(),{from:state().from,to:state().to});
  const overlaps=summary.overlaps;
  let html=`<p class="pw-event-note pw-absence-days">${plannerIcon('calendar')}${esc(plannerWorkDays(summary.working))} · ${esc(hm(summary.lost))} ч рабочего времени</p>`;
  if(overlaps.length){
   const list=workItems(overlaps),items=list.slice(0,4).map(o=>`${esc(o.title)} (${o.dates.map(dayName).map(esc).join(', ')})`).join(', ');
   html+=`<div class="pw-event-warn">${plannerIcon('alert')}<span>В эти дни в графике: ${items}${list.length>4?` и ещё ${list.length-4}`:''}.${admin()?' Без этого человека они попадут в «Требует решения».':' Администратор решит, как быть.'}</span></div>`;
  }
  html+=admin()
   ?`<div class="pw-event-free pw-absence-ok">${plannerIcon('check')}<span>${summary.fund!=null&&summary.fund!==summary.fundAfter?`Фонд за период: ${esc(hm(summary.fund))} → ${esc(hm(summary.fundAfter))} ч. `:''}Автоматика не будет ставить работу на эти ${summary.working>1?'дни':'часы'}.</span></div>`
   :`<p class="pw-event-note">${plannerIcon('inbox')}Запрос уйдёт администратору. До подтверждения график не меняется.</p>`;
  return html;
 }
 // Дорога — часть выезда: в списке один «выезд DLS-TRP-06/11/26-01», а не каждая дорога отдельно.
 function workItems(overlaps){
  const out=new Map();
  for(const o of overlaps){
   const road=o.group.kind==='road'&&o.group.trip_id,key=road?'trip:'+o.group.trip_id:o.group.source_key;
   if(!out.has(key))out.set(key,{title:road?'выезд '+tripCode(data().trips.find(t=>t.id===o.group.trip_id),o.group.trip_id):workTitle(o.group),dates:new Set()});
   o.dates.forEach(d=>out.get(key).dates.add(d));
  }
  return [...out.values()].map(x=>({title:x.title,dates:[...x.dates].sort()}));
 }
 function workTitle(group){
  if(group.kind==='event')return '«'+(group.event?.title||'Событие')+'»';
  if(group.kind==='road')return 'дорога';
  const order=data().orders.find(o=>o.id===group.order_id);return orderCode(order,group.order_id);
 }
 // value: { person, from, to, from_h, reason, id } — id у уже отмеченного отсутствия (правка).
 function openCard(value){
  const existing=value.id?plannerAbsenceById(data().settings,[value.person],plannerDate(state().from,-62),plannerDate(state().to,62),value.id):null;
  if(existing&&!existing.requested&&!admin())return api.notify('Изменить отсутствие может администратор.');
  draft={person:value.person||actor().id,from:value.from,to:value.to||value.from,from_h:value.from_h??null,reason:value.reason||existing?.reason||'vacation',anchor:value.anchor||null,id:existing?.id||null};
  if(existing){draft.from=existing.from;draft.to=existing.to;draft.from_h=existing.partial;}
  const title=admin()?(existing?'Отсутствие':'Отметить отсутствие'):'Запрос отсутствия',submit=admin()?(existing?'Сохранить':'Отметить отсутствие'):'Отправить запрос';
  const dialog=api.createDialog(title,body(draft),async()=>save(form,existing),submit,{event:true,subtitle:esc(subtitle(draft))});
  dialog.classList.add('pw-absence-dialog');
  const form=dialog.querySelector('form'),check=dialog.querySelector('[data-absence-check]');
  const sync=()=>{
   const before=draft;draft={...read(form,draft),anchor:before.anchor,id:before.id};
   const single=draft.from===draft.to,part=dialog.querySelector('.pw-absence-part');part.hidden=!single;
   const time=form.elements.namedItem('from_h');time.disabled=!single||form.querySelector('[name=part]:checked')?.value!=='from';
   if(!time.disabled&&!time.value){const w=plannerNormalWindow(draft.person,draft.from,data().settings);if(w){time.value=plannerClock(Math.min(w.end-.25,Math.max(w.start+.25,12)));draft={...read(form,draft),anchor:before.anchor,id:before.id};}}
   const sub=dialog.querySelector('.pw-head-sub');if(sub)sub.textContent=subtitle(draft);
   check.innerHTML=checkHTML(draft);
   const submit=dialog.querySelector('[type=submit]');if(submit)submit.disabled=!!plannerAbsenceIssue(draft,data(),actor())||draft.partRequested&&draft.from_h==null;
   paintGhost();position();
  };
  form.addEventListener('input',sync);form.addEventListener('change',sync);
  if(existing&&admin()){const foot=dialog.querySelector('.dialog-foot'),clear=document.createElement('button');clear.type='button';clear.className='btn ghost pw-absence-clear';clear.dataset.pw='absence-clear';clear.textContent='Снять отсутствие';foot.prepend(clear);}
  // Закрытие прежней карточки не сбрасывает черновик новой.
  current=dialog;dialog.addEventListener('close',()=>{if(current!==dialog)return;current=null;draft=null;clearGhost();});
  sync();if(!state().mobile)(form.querySelector('[name=reason]:checked')||form.querySelector('[name=reason]'))?.focus({preventScroll:true});
  return dialog;
 }
 async function save(form,existing){
  const d=read(form,draft),issue=plannerAbsenceIssue(d,data(),actor());if(issue)throw Error(issue);
  if(d.partRequested&&d.from_h==null)throw Error('Укажите час, с которого человека не будет.');
  const change={engineer:d.person,from:d.from,to:d.to,absence:d.reason,...(d.from_h!=null?{from_h:d.from_h}:{})};
  let changes,reason,note;
  if(!admin()){changes=[{...change,action:'request'}];reason='Запрос отсутствия';note='Запрос отправлен';}
  else if(existing){changes=[existing.requested?{action:'decline',engineer:existing.person,from:existing.from,to:existing.to}:{action:'clear',engineer:existing.person,from:existing.from,to:existing.to},{...change,action:'set'}];reason='Изменение отсутствия';note='Отсутствие изменено';}
  else{changes=[{...change,action:'set'}];reason='Отметка отсутствия';note='Отсутствие отмечено';}
  await api.store.saveAbsence(changes,reason);
  api.saved(note);selectAt(d.person,d.from);
 }

 // ------------------------------------------------------------ выбор и действия
 function selectAt(person,date){
  const found=all().find(a=>a.person===person&&a.from<=date&&a.to>=date);api.render();
  if(found){select(found.id,person);focusBlock(found.id,person);}
 }
 // Из рабочего обзора: прокрутить график к отсутствию, если его не видно.
 function reveal(id,person){
  const el=api.qa('[data-pw=absence]').find(n=>n.dataset.id===id&&n.dataset.person===person),cal=api.q('.pw-calendar');if(!el||!cal)return;
  const box=el.getBoundingClientRect(),view=cal.getBoundingClientRect(),head=api.q('.pw-crew-head')?.getBoundingClientRect().height||0;
  if(box.top<view.top+head||box.bottom>view.bottom)cal.scrollTop+=box.top-view.top-head-Math.max(16,(view.height-head-Math.min(box.height,view.height-head))/2);
  if(box.left<view.left||box.right>view.right)cal.scrollLeft+=box.left-view.left-Math.max(0,(view.width-box.width)/2);
 }
 // Фокус — на блок отсутствия: Del и Ctrl + Z сразу работают с клавиатуры.
 function focusBlock(id,person){api.qa('[data-pw=absence]').find(n=>n.dataset.id===id&&n.dataset.person===person)?.focus({preventScroll:true});}
 // Без даты (строка в обзоре инженера): сегодня, если оно в периоде, иначе первый день периода.
 function startDate(){const s=state(),today=plannerLocalTime(new Date()).date;return today>=s.from&&today<=s.to?today:s.from;}
 // Строка «Мои действия» у инженера: запрос отсутствия в одно касание и счётчик своих запросов.
 function personalHTML(){
  if(admin())return '';
  const mine=all().filter(a=>a.person===actor().id&&a.requested).length;
  return `<button type="button" class="action-row" data-pw="absence-new" data-kind="absence">${plannerIcon('away')}<span class="row-text"><strong>Запросить отсутствие</strong><small>${mine?(mine===1?'Запрос ждёт решения администратора':`Запросов ждут решения: ${mine}`):'Отпуск, больничный, отгул — решает администратор'}</small></span>${mine?`<span class="badge">${mine}</span>`:''}${plannerIcon('chevron')}</button>`;
 }
 function select(id,person){
  const s=state();s.selecting=false;s.multiParts=[];s.selection={kind:'absence',id,person};s.contextKind='absence';s.contextOpen=!s.mobile;s.partMenu=false;api.paint();
 }
 async function run(changes,reason,note){
  await api.store.saveAbsence(changes,reason);api.saved(note);
  const s=state();let still=null;if(s.selection?.kind==='absence'){still=selected();if(!still){s.selection=null;s.contextKind='overview';s.contextOpen=s.contextOpen&&!s.mobile;}}
  api.render();
  if(still)focusBlock(still.id,still.person);else api.q('.pw-save-state [data-pw=undo]')?.focus({preventScroll:true});
 }
 async function clear(absence=selected()){
  if(!absence)return;if(!canEdit(absence))return api.notify('Снять отсутствие может администратор.');
  api.dialog()?.close();
  await run([{action:absence.requested?'decline':'clear',engineer:absence.person,from:absence.from,to:absence.to}],absence.requested?'Отклонение запроса отсутствия':'Снятие отсутствия',absence.requested?'Запрос отклонён':'Отсутствие снято');
 }
 async function click(action,button){
  if(action==='absence'){const id=button.dataset.id,person=button.dataset.person;select(id,person);return;}
  if(action==='absence-new'){
   const person=button.dataset.person||actor().id,date=button.dataset.date||startDate(),found=button.dataset.date&&all().find(a=>a.person===person&&a.from<=date&&a.to>=date);
   if(found){select(found.id,person);return;}
   if(state().mobile&&!button.dataset.date){state().contextOpen=false;api.paint();}
   openCard({person,from:date});return;
  }
  const absence=selected();if(!absence)return;
  if(action==='absence-edit'){if(!canEdit(absence))return api.notify('Изменить отсутствие может администратор.');openCard({id:absence.id,person:absence.person,from:absence.from,to:absence.to,anchor:anchorOf(absence)});}
  else if(action==='absence-clear')await clear(absence);
  else if(action==='absence-accept'){if(!admin())return;await run([{action:'accept',engineer:absence.person,from:absence.from,to:absence.to}],'Подтверждение отсутствия','Отсутствие подтверждено');}
  else if(action==='absence-decline'){if(!admin())return;await run([{action:'decline',engineer:absence.person,from:absence.from,to:absence.to}],'Отклонение запроса отсутствия','Запрос отклонён');}
  else if(action==='absence-cancel'){if(!canCancel(absence))return;await run([{action:'cancel',engineer:absence.person,from:absence.from,to:absence.to}],'Отмена запроса отсутствия','Запрос отменён');}
 }
 // Del — снять отсутствие (администратор) или отменить свой запрос.
 async function keydown(event){
  if(event.target.closest?.('input,textarea,select,[contenteditable=true]'))return false;
  const absence=selected();if(!absence||event.ctrlKey||event.metaKey||event.altKey||!['Delete','Backspace'].includes(event.key))return false;
  event.preventDefault();
  if(canEdit(absence))await clear(absence).catch(error=>api.notify(error.message));
  else if(canCancel(absence))await click('absence-cancel').catch(error=>api.notify(error.message));
  else api.notify('Снять отсутствие может администратор.');
  return true;
 }
 function actionsHTML(absence,compact=false){
  if(!absence)return '';
  if(absence.requested&&admin())return '<button type="button" class="btn primary amber" data-pw="absence-accept">Подтвердить</button><button type="button" class="btn" data-pw="absence-decline">Отклонить</button>'+(compact?'':'<button type="button" class="btn ghost" data-pw="absence-edit">Изменить</button>');
  if(canEdit(absence))return `<button type="button" class="btn${compact?'':' primary amber'}" data-pw="absence-edit">Изменить</button><button type="button" class="btn" data-pw="absence-clear" title="Del">Снять</button>`;
  if(canCancel(absence))return '<button type="button" class="btn" data-pw="absence-cancel" title="Del">Отменить запрос</button>';
  return '';
 }
 // Панель «Детали» выбранного отсутствия.
 function contextHTML(){
  const absence=selected();if(!absence)return '<p class="pw-caption">Отсутствие снято или вне загруженного периода.</p>';
  const working=absence.working,who=name(absence.person),work=overlapsOf(absence);
  const note=absence.requested?(admin()?'Запрос ждёт решения: пока он не подтверждён, график и фонд не меняются.':own(absence)?'Запрос отправлен администратору.':'Запрос ждёт решения администратора.'):'';
  // Та же шапка, что у задания, дороги и события (26.12): вид, причина, когда, кто.
  return entityHeadHTML({kind:`<span class="pw-entity-kind pw-absence-chip" data-requested="${absence.requested}">${plannerIcon('away')}${absence.requested?'Запрос отсутствия':'Отсутствие'}</span>`,kicker:'Отсутствие',title:plannerAbsenceLabel(absence.reason),when:absence.partial!=null?dayName(absence.from)+' с '+plannerClock(absence.partial)+' до конца дня':plannerAbsenceRange(absence.from,absence.to)+' · '+plannerWorkDays(working),who})
   +(absence.requested?'':`<p class="pw-caption">Фонд уменьшен на ${esc(hm(absence.lost))} ч. Автоматика не ставит работу на эти ${working>1?'дни':'часы'}.</p>`)
   +(note?`<p class="pw-caption">${esc(note)}</p>`:'')
   +(work.length?`<h3 class="entity-section-title">${absence.requested?'В эти дни в графике':'Без человека остаются'}</h3><ul class="pw-absence-work">${workItems(work).map(o=>`<li>${esc(o.title)} · ${o.dates.map(dayName).map(esc).join(', ')}</li>`).join('')}</ul>`:'')
   +`<div class="pw-absence-actions">${actionsHTML(absence)}</div>`
   +(!admin()&&!absence.requested?'<p class="pw-caption">Изменить отсутствие может администратор.</p>':'');
 }
 const overlapsOf=absence=>plannerAbsenceSummary({person:absence.person,from:absence.from,to:absence.to,from_h:absence.partial},data(),null).overlaps;
 function floatingHTML(){
  const absence=selected();if(!absence)return '';
  return `<div class="schedule-floating-main"><span class="pw-floating-title">${esc(plannerAbsenceTitle(absence))}<small>${esc(name(absence.person))}</small></span><div class="pw-floating-buttons">${actionsHTML(absence,true)}${state().mobile?'<button type="button" class="btn" data-pw="part-details">Подробнее</button>':''}</div></div>`;
 }
 const anchorOf=absence=>api.qa('[data-pw=absence]').find(el=>el.dataset.id===absence.id)||null;

 // ------------------------------------------------------------ протягивание по дням недели
 // В недельном виде: нажать на пустое место дня у человека и протянуть по соседним дням — отсутствие на эти дни.
 const weekLane=target=>target?.closest?.('.pw-week-day-lane');
 function weekDown(event){
  // Протянуть по дням: список недели на телефоне и дни рядом (неделя шкалой, 2–6 дней).
  if(event.button!==0||!(state().viewDays>=7||plannerColumns(state()))||api.dialog()?.open)return false;
  const lane=weekLane(event.target);if(!lane||event.target.closest('button,a,input,select,[data-pw]'))return false;
  const person=lane.dataset.person,day=lane.closest('.pw-week-day')?.dataset.date;if(!person||!day)return false;
  if(!admin()&&person!==actor().id)return false;
  // Без выделения текста под курсором, пока тянем по дням.
  event.preventDefault();drag={person,from:day,to:day,pointer:event.pointerId,moved:false,x:event.clientX,y:event.clientY};
  const move=e=>{if(e.pointerId!==drag?.pointer)return;if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>6)drag.moved=true;const hit=weekLane(document.elementFromPoint(e.clientX,e.clientY));if(hit?.dataset.person===drag.person){drag.to=hit.closest('.pw-week-day').dataset.date;paintGhost();}};
  const up=e=>{if(e.pointerId!==drag?.pointer)return;stop();const d=drag;drag=null;if(!d.moved){clearGhost();return;}api.suppressClick();const [from,to]=[d.from,d.to].sort();openCard({person:d.person,from,to});};
  const cancel=e=>{if(e.pointerId!==drag?.pointer)return;stop();drag=null;clearGhost();};
  const stop=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);window.removeEventListener('pointercancel',cancel);};
  window.addEventListener('pointermove',move);window.addEventListener('pointerup',up);window.addEventListener('pointercancel',cancel);
  return true;
 }
 // Подсветка дней будущего отсутствия: и при протягивании, и пока открыта карточка.
 function paintGhost(){
  clearGhost();const d=drag||draft;if(!d?.person)return;const [from,to]=[d.from,d.to].sort();
  for(const lane of api.qa('.pw-week-day-lane'))if(lane.dataset.person===d.person){const date=lane.closest('.pw-week-day')?.dataset.date;if(date>=from&&date<=to)lane.classList.add('pw-absence-ghost');}
  const label=document.createElement('span');label.className='pw-absence-ghost-label';label.textContent=name(d.person).split(/\s+/)[0]+' · '+plannerAbsenceRange(from,to);
  const first=api.qa('.pw-absence-ghost')[0];if(first)first.append(label);
 }
 function clearGhost(){api.qa('.pw-absence-ghost').forEach(n=>n.classList.remove('pw-absence-ghost'));api.qa('.pw-absence-ghost-label').forEach(n=>n.remove());}
 // Карточка — рядом с днями отсутствия: справа от них, а если места нет — слева.
 function position(){
  const dialog=api.dialog();if(!draft||!dialog?.classList.contains('pw-absence-dialog')||dialog.dataset.floating!=='true')return;
  const base=api.q('.pw-body')?.getBoundingClientRect();if(!base)return;dialog.style.maxHeight=Math.max(220,base.height-16)+'px';
  const marks=api.qa('.pw-absence-ghost'),anchors=marks.length?marks:draft.anchor?[draft.anchor]:api.qa('[data-pw=absence]').filter(el=>el.dataset.person===draft.person&&el.dataset.date>=draft.from&&el.dataset.date<=draft.to),box=dialog.getBoundingClientRect();
  if(!anchors.length||!anchors[0].isConnected){dialog.style.left='auto';dialog.style.right='16px';dialog.style.top='16px';return;}
  const rects=anchors.map(n=>(n.closest('.pw-lane,.pw-week-day-lane')||n).getBoundingClientRect()),right=Math.max(...rects.map(r=>r.right)),left=Math.min(...rects.map(r=>r.left)),top=Math.min(...rects.map(r=>r.top));
  let x=right+12-base.left;if(x+box.width>base.width-8)x=left-12-box.width-base.left;if(x<8)x=Math.max(8,base.width-box.width-8);
  dialog.style.left=x+'px';dialog.style.right='auto';dialog.style.top=Math.max(8,Math.min(base.height-box.height-8,top-base.top-8))+'px';
 }
 const label=()=>{const absence=selected();return absence?plannerAbsenceTitle(absence,name(absence.person)):'';};
 // Пункты меню правой кнопки для отсутствия: те же действия, что в панели.
 function menuHTML(absence,item,group){
  if(absence.requested&&admin())return group('Запрос отсутствия',[item('absence-accept','check','Подтвердить'),item('absence-decline','close','Отклонить'),item('absence-edit','pencil','Изменить…')]);
  if(absence.requested)return canCancel(absence)?group('Запрос отсутствия',[item('absence-cancel','close','Отменить запрос',{risky:true})]):'';
  return canEdit(absence)?group('Отсутствие',[item('absence-edit','pencil','Изменить…'),item('absence-clear','trash','Снять',{hint:'Del',risky:true})]):'';
 }
 return {openCard,click,keydown,contextHTML,floatingHTML,personalHTML,menuHTML,weekDown,position,select,reveal,label,selected,clearGhost,get draft(){return draft;}};
}
