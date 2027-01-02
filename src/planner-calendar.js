import {companyWorking,dayWindow} from './core/schedule.js';
import {plannerClock,plannerPartPeople,plannerSnap,plannerPartChain,groupHours} from './core/planner-workspace.js';
import {plannerAbsenceLabel} from './core/planner-absence.js';
import {approvalFor,moveAtTime,uncovered,requestedOvertime} from './core/planner-overtime.js';
import {plannerEscape as esc,plannerShort as short,plannerPersonName,plannerIcon} from './planner-view.js';
import {plannerHoursLabel} from './core/planner-conflicts.js';

import {orderCode,tripCode} from './entity-codes.js';
const span=p=>plannerClock(p.start)+'–'+plannerClock(p.end);
const approve=slot=>({...slot,action:'approve'});
const when=date=>{const s=new Intl.DateTimeFormat('ru-RU',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'));return s.charAt(0).toUpperCase()+s.slice(1);};

export function createPlannerCalendar({actor,data,store,ctx,createDialog,render,applyChanges,openEvent}){
 const name=id=>plannerPersonName(data(),id);
 const manager=()=>actor().role==='admin';
 const title=g=>{
  if(g.kind==='road')return 'Дорога · выезд '+tripCode(data().trips.find(t=>t.id===g.trip_id),g.trip_id);
  if(g.kind==='event')return g.event?.title||'Событие';
  const o=data().orders.find(x=>x.id===g.order_id);
  return orderCode(o,g.order_id)+' · '+(o?.title||'Задание');
 };
 const description=slot=>{
  const row=data().settings.staffDay[slot.person+'|'+slot.date];
  const absent=row?.absence&&(!(row.end_h>row.start_h)||slot.start>=row.end_h);
  const reason=absent?plannerAbsenceLabel(row.absence):dayWindow(slot.person,slot.date,data().settings)?'Вне смены':'Выходной';
  return name(slot.person)+' · '+reason+' · '+short(slot.date)+' '+span(slot)+' · '+plannerHoursLabel(slot.end-slot.start)+' ч';
 };
 async function confirmOvertime(changes){
  if(!manager())return [];
  const slots=requestedOvertime(changes,data());
  if(!slots.length)return [];
  const names=[...new Set(changes.flatMap(g=>g.parts.flatMap(p=>plannerPartPeople(g,p))))].map(name);
  const text=(names.length>1?'Участники · '+names.join(', ')+'\n':'')+slots.map(description).join('\n')+'\n\nСмена и отсутствие сохранятся. Разрешение действует только на выбранную работу.';
  if(!await ctx.confirm(text,{title:'Назначить сверхурочно?',okText:'Назначить сверхурочно'}))throw Error('Перенос отменён.');
  return slots.map(approve);
 }
 async function save(actions,reason){
  await store.save([],reason,{actions});render();ctx.notify?.(reason);
 }
 function company(date){
  const settings=data().settings,expected=settings.calendar?.[date]??null;
  const assigned=data().groups.filter(g=>g.parts.some(p=>p.date===date));
  const options=[['off','Выходной для всех',false],['on','Рабочий для всех',true],['default','По стандартному графику',null]];
  const current=companyWorking(date,settings);
  const html='<p class="pw-calendar-date">'+esc(when(date))+' · '+(current?'рабочий день':'выходной')+'</p>'+
   '<fieldset class="pw-calendar-modes"><legend class="pw-sr">Календарь компании</legend>'+options.map(([value,label,mode])=>
    '<label><input type="radio" name="calendar" value="'+value+'" '+(expected===mode?'checked':'')+'><span>'+label+'</span></label>').join('')+'</fieldset>'+
   '<p class="pw-caption">Действует для всех сотрудников, включая скрытых фильтром. Индивидуальные часы и причины отсутствий сохранятся.</p>'+
   (assigned.length?'<div class="pw-calendar-impact"><strong>Размещений на дату · '+assigned.length+'</strong><p>'+esc(assigned.slice(0,4).map(title).join(', '))+(assigned.length>4?'…':'')+'</p>Автоматический план пересчитается. Проверьте ручные назначения. Фактические часы сохранятся.</div>':'');
  const dialog=createDialog('Календарь компании',html,async form=>{
   const working=options.find(([value])=>form.get('calendar')===value)[2];
   if(working===expected)return;
   await save([{action:'calendar',date,working,expected}],short(date)+' · '+(working==null?'Стандартный график':working?'Рабочий день для всех':'Общий выходной'));
  },'Применить для всех',{footerActions:true});
  dialog.classList.add('pw-calendar-dialog');
 }
 function dayActions(person,date){
  const approvals=new Map();
  for(const g of data().groups)for(const p of g.parts){
   if(p.date!==date||!plannerPartPeople(g,p).includes(person))continue;
   for(const a of approvalFor(g,p,person,data().settings))approvals.set(a.id,{a,g});
  }
  const approvedList=approvals.size?'<p class="pw-extra-heading">Согласовано сверхурочно</p>'+[...approvals.values()].map(({a,g})=>
   '<div class="pw-extra-approved"><span>'+esc(span(a)+' · '+title(g))+'</span><button type="button" class="btn ghost" data-pw="overtime-revoke" data-id="'+esc(a.id)+'" aria-label="Отменить согласование '+esc(span(a))+'">Отозвать</button></div>').join(''):'';
  return '<div class="pw-extra-actions">'+approvedList+
   '<button type="button" class="btn" data-pw="overtime-picker" data-person="'+person+'" data-date="'+date+'">'+plannerIcon('clock')+'Назначить сверхурочно…</button>'+
   (data().eventsReady&&openEvent?'<button type="button" class="btn" data-pw="overtime-event" data-person="'+person+'" data-date="'+date+'">'+plannerIcon('briefcase')+'Добавить событие сверхурочно…</button>':'')+
   '<button type="button" class="btn ghost" data-pw="company-day" data-date="'+date+'">'+plannerIcon('calendar')+'Календарь компании…</button></div>';
 }
 function picker(person,date,key=null){
  const choices=[];
  for(const g of data().groups){
   if(key&&g.source_key!==key||g.kind==='event'||g.booking||g.pending||store.editIssue(g))continue;
   const o=data().orders.find(o=>o.id===g.order_id),trip=data().trips.find(t=>t.id===g.trip_id);
   if(['completed','cancelled','review'].includes(o?.status)||['finished','done','cancelled'].includes(trip?.status))continue;
   for(const p of g.parts){
    if(!plannerPartPeople(g,p).includes(person)||plannerPartChain(g,p.id)[0].id!==p.id)continue;
    const duration=groupHours({parts:plannerPartChain(g,p.id)});
    choices.push({g,p,duration,label:title(g)+' · '+short(p.date)+' '+plannerClock(p.start)+' · '+plannerHoursLabel(duration)+' ч'});
   }
  }
  choices.sort((a,b)=>Number(b.p.date===date)-Number(a.p.date===date)||a.p.date.localeCompare(b.p.date));
  const intro='<p class="pw-calendar-date">'+esc(name(person))+' · '+esc(when(date))+'</p>';
  if(!choices.length){
   createDialog('Сверхурочная работа',intro+'<p>В загруженном периоде нет доступных заданий или дороги этого инженера. Назначьте его исполнителем задания или расширьте период графика.</p>',null);
   return;
  }
  const body=intro+'<label>Задание или дорога<select name="assignment">'+choices.map((x,i)=>'<option value="'+i+'">'+esc(x.label)+'</option>').join('')+'</select></label>'+
   '<label>Начало работы<input type="time" step="900" required name="clock"></label><div class="pw-calendar-impact" data-extra-preview></div>'+
   '<p class="pw-caption">Смена и отсутствие сохранятся. Чтобы перенести только часть работы, сначала разделите её в графике.</p>';
  function preview(form){
   const {g,p,duration}=choices[Number(form.get('assignment'))];
   const [h,m]=String(form.get('clock')).split(':').map(Number),start=h+m/60;
   if(!Number.isFinite(start)||start<0||start+duration>24+1e-7||start*4%1)throw Error('Выберите время с шагом 15 минут в пределах суток.');
   const moved=moveAtTime(g,p,date,start,data().settings,true,true);
   const issue=store.issue([moved]);if(issue)throw Error(issue);
   const same=JSON.stringify(g.parts)===JSON.stringify(moved.parts)||g.parts.length===1&&p.date===date&&Math.abs(start-p.start)<1e-7;
   const slots=same?plannerPartPeople(g,p).flatMap(id=>uncovered(g,p,id,data().settings)):requestedOvertime([moved],data());
   if(!slots.length)throw Error('Это время уже доступно или согласовано. Для обычного переноса выберите «Переместить».');
   return {g,moved,same,slots,start,duration};
  }
  const dialog=createDialog('Сверхурочная работа',body,async form=>{
   const {moved,same,slots}=preview(form),actions=slots.map(approve);
   if(same)await save(actions,'Сверхурочная работа согласована');
   else await applyChanges([moved],'Назначение сверхурочной работы',{actions});
  },'Назначить сверхурочно',{footerActions:true});
  dialog.classList.add('pw-calendar-dialog');
  const form=dialog.querySelector('form'),output=form.querySelector('[data-extra-preview]');
  const sync=(reset=false)=>{
   const {p}=choices[Number(form.elements.assignment.value)];
   const row=data().settings.staffDay[person+'|'+date];
   if(reset)form.elements.clock.value=plannerClock(plannerSnap(p.date===date?p.start:row?.absence&&row.end_h>0?row.end_h:dayWindow(person,date,data().settings)?.ceiling??data().settings.dayStart));
   try{
    const {slots,start,duration,moved}=preview(new window.FormData(form));
    const crew=plannerPartPeople(moved,moved.parts.find(p=>p.date===date&&Math.abs(start-p.start)<1e-7));
    const names=crew.map(id=>esc(name(id))).join(', ');
    output.innerHTML='<strong>'+span({start,end:start+duration})+' · '+plannerHoursLabel(duration)+' ч</strong>'+
     (crew.length>1?'<p>Переносится вся группа · '+names+'</p>':'')+
     '<p class="pw-extra-summary">Сверхурочно</p>'+slots.map(x=>'<p>'+esc(description(x))+'</p>').join('');
   }catch(error){output.textContent=error.message;}
  };
  form.addEventListener('input',e=>sync(e.target.name==='assignment'));sync(true);
 }
 async function click(action,button){
  if(!manager())throw Error('Календарь и сверхурочную работу согласует администратор.');
  const {date,person,key,id}=button.dataset;
  if(action==='company-day')return company(date);
  if(action==='overtime-picker')return picker(person,date,key);
  if(action==='overtime-event'){
   const settings=data().settings,row=settings.staffDay[person+'|'+date];
   const raw=row?.absence&&row.end_h>0?row.end_h:dayWindow(person,date,settings)?.ceiling??settings.dayStart??9;
   const start=Math.max(0,Math.min(23,plannerSnap(raw)));
   openEvent?.({key:null,date,start,end:Math.min(24,start+1),people:[person]});
   return;
  }
  if(action==='overtime-revoke'){
   if(!await ctx.confirm('Назначение останется в графике и потребует проверки.',{title:'Отозвать согласование?',okText:'Отозвать'}))return;
   const dlg=button.closest('dialog');
   await save([{action:'revoke',id}],'Согласование отозвано');
   dlg?.close();return;
  }
  const group=data().groups.find(g=>g.source_key===key);
  if(!group)throw Error('Обновите график.');
  const slots=group.parts.filter(p=>p.date===date&&plannerPartPeople(group,p).includes(person)).flatMap(p=>uncovered(group,p,person,data().settings));
  if(!slots.length)throw Error('Работа уже согласована.');
  if(await ctx.confirm(title(group)+'\n'+slots.map(description).join('\n')+'\nСмена и отсутствие сохранятся.',{title:'Согласовать сверхурочную работу?',okText:'Согласовать'}))
   await save(slots.map(approve),'Сверхурочная работа согласована');
 }
 return {click,dayActions,confirmOvertime,picker};
}
