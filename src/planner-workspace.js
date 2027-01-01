import {branchState,setBranch} from './ui/branch-state.js';
import {financialTotals,analysisDrivers,openAnalysis,analysisPriceLabel,savedModel,savedRuns,modelNames} from './statistics-ai.js';
import {createPlannerStore} from './planner-store.js';
import {plannerAssignments,plannerResultMissing,plannerFilter,plannerFacts,plannerClock,plannerDate,plannerLocalTime,plannerCanManage,plannerWorkload,plannerChangeIssue,plannerWorkWindowChange,plannerWorkDayValues,plannerWorkDayReceipt,plannerPartChain,plannerSelectionParts,movePlannerSelection,resetPlannerTrip,plannerRelations,plannerSelectionState,plannerSnap,splitPlannerPart,movePlannerPart,joinPlannerParts,shiftPlannerTrip,groupHours,uniquePeople,plannerPartPeople,transferPlannerPart,resetPlannerPartPeople,plannerUnplanned} from './core/planner-workspace.js';
import {plannerShellHTML,plannerColumns,plannerRowDays,plannerLayout,plannerDayBlocks,plannerPeople,plannerPersonName,plannerEscape as esc,plannerShort as short,plannerNumber as num,plannerTripTitle,plannerHitClusters,plannerScaleLabel,plannerIcon,plannerPending,plannerTimelineHTML,plannerDayZonesHTML,plannerFactAppearance,plannerDurationMinutes,plannerViewSwitchesHTML,plannerViewMenuHTML,plannerFilterChips,PLANNER_WORK_MODES,PLANNER_DURATIONS,plannerDurationPreset,PLANNER_WEEK_LANE_MIN,PLANNER_WEEK_LANE_SOFT} from './planner-view.js';
import {overviewQueue,overviewSummary,overviewQueueHTML,overviewTilesHTML,plural} from './planner-overview.js';
import {ORDER_STATUS,nextOrderStates,orderTransitionBlocker} from './service-orders.js';
import {plannerStatistics,plannerStatsRows} from './core/planner-statistics.js';
import {mountStatCharts} from './fin/stat-charts.js';
import {plannerStatisticsHTML} from './planner-statistics-view.js';
import {mountPeriodPlanFact} from './fin/period-plan-fact.js';
import {createPlannerCalendar} from './planner-calendar.js';
import {moveAtTime,manualPlacementSettings} from './core/planner-overtime.js';
import {plannerNormalWindow} from './core/planner-workspace.js';
import {dayWindow,companyWorking} from './core/schedule.js';
import {plannerGroupConflicts,plannerOvertimeChanges,plannerHoursLabel} from './core/planner-conflicts.js';
import {protectNativeForm} from './modal-shell.js';
import {summarizePlannerFactDay} from './core/planner-week.js';
import {TRACK_STYLE} from './core/track-style.js';
import {resizePlannerTimeline,invalidatePlannerZoom} from './planner-zoom.js';
import {createPlannerEvents} from './planner-events-ui.js';
import {createPlannerAbsence} from './planner-absence-ui.js';
import {plannerAbsenceLabel} from './core/planner-absence.js';
import {createPlannerContextMenu} from './planner-context-menu.js';
import {plannerMyDayHTML} from './planner-myday.js';
import {createPlannerKeyboard} from './planner-keyboard.js';
import {entityHeadHTML,entityFactsHTML,entityIntervalsHTML,plannerBarSummary,plannerRoadLeg,plannerDayLabel} from './planner-entity-view.js';
import {plannerPlanHint} from './core/planner-hints.js';
import {plannerEventTitle} from './core/planner-events.js';
import {entityLabel,jobCode,orderCode,orderLabel,requestLabel,tripCode} from './entity-codes.js';

const clone=value=>JSON.parse(JSON.stringify(value));
const duration=value=>num(value)+' ч';
export function createPlannerWorkspace(ctx){
 const host=()=>ctx.host(),q=(s,base=host())=>base?.querySelector(s),qa=(s,base=host())=>[...base?.querySelectorAll(s)||[]],actor=()=>ctx.actor();
 let trayObserver=null,state=null,user=null,editor=null,gesture=null,dialog=null,suppressClick=0,planDragClick=0,renderVersion=0,railAdjusting=false,sheetSuppress=0,workWindowSaving=false,boundarySuppress=0,workdayUndo=null,workdayAnchor=null,wheelFrame=null,wheelTarget=null,wheelY=null,factCache=null,saveNote=null;
 const store=createPlannerStore({...ctx,period:()=>({from:state.from,to:state.to}),onChange:()=>paintSaveState()});
 const data=()=>store.data;
 const facts=()=>{const source=data();if(!source)return [];if(factCache?.source!==source)factCache={source,rows:plannerFacts(source)};return factCache.rows;};
 const rows=()=>data()?plannerFilter(data(),{...state,people:plannerPeople(data(),state,actor()).map(p=>p.id)},actor()):[];
 const selectedGroup=()=>data()?.groups.find(g=>g.source_key===state.selection?.source_key);
 const selectedPart=()=>selectedGroup()?.parts.find(p=>p.id===state.selection?.part_id);
 // Подсказка факта выбранного бруска — та же, что на нём самом («На объекте с 10:30 по GPS · работа не начата»).
 function barHint(group,part,person){const row=plannerAssignments(data()).find(r=>r.source_key===group.source_key&&r.id===part.id&&(!person||r.person===person));return row?plannerPlanHint(row,facts().filter(f=>f.date===row.date),state.nowLocal||plannerLocalTime(Date.now())):null;}
 const record=(kind,id)=>data()?.[kind==='order'?'orders':kind==='request'?'requests':'trips'].find(r=>r.id===id);
 const selectionParts=()=>plannerSelectionParts(data()?.groups||[],state.multiParts||[]);
 const calendar=createPlannerCalendar({actor,data,store,ctx,createDialog,render,applyChanges,openEvent:value=>events.openCard(value)});
 const moveChanges=(group,part,date,start)=>state.selecting&&selectionParts().length?
  movePlannerSelection(data().groups,state.multiParts,{source_key:group.source_key,part_id:part.id},date,start,manualPlacementSettings(group,part,date,start,data().settings,actor().role==='admin')):
  [moveAtTime(group,part,date,start,data().settings,actor().role==='admin')];
 const notify=message=>ctx.notify?.(message,'warn');
 const groupKind=group=>group.kind==='event'?'event':group.kind==='road'?'trip':'order',groupEntity=group=>group.kind==='event'?group.event_id:group.kind==='road'?group.trip_id:group.order_id;
 // События графика (п. 19–22, 26, 30): свои жесты и карточка, сохранение — тем же хранилищем.
 const events=createPlannerEvents({state:()=>state,data,actor,q,qa,notify,store,selectedGroup,editIssue:group=>store.editIssue(group),
  createDialog:(...args)=>createDialog(...args),dialog:()=>dialog,editor:()=>editor,gesture:value=>value===undefined?gesture:(gesture=value),
  applyChanges:(...args)=>applyChanges(...args),pick:descriptor=>pickPart(descriptor,false),paint:()=>{paintContext();paintSelection();},
  suppressClick:()=>{planDragClick=Date.now()+350;suppressClick=Date.now()+300;},saved:text=>{saveNote={text,at:Date.now()};paintSaveState();},
  stickyTop:()=>stickyTop(),calendarTop:node=>calendarTop(node),gutter:()=>Number.parseFloat(window.getComputedStyle(host()).getPropertyValue('--pw-gutter'))||0,
  conflictsHTML:(...args)=>conflictsHTML(...args),crewAvatars:ids=>crewAvatars(ids),requestLink:request=>requestLink(request),cardActions:(...args)=>cardActions(...args),menuItem:(...args)=>menuItem(...args),
  absenceCard:value=>absence.openCard(value)});
 // Отсутствие (этап 2): карточка, выбор, действия и протягивание по дням недели.
 const absence=createPlannerAbsence({state:()=>state,data,actor,q,qa,notify,store,createDialog:(...args)=>createDialog(...args),dialog:()=>dialog,
  render:()=>render(),paint:()=>{paintContext();paintSelection();},saved:text=>{saveNote={text,at:Date.now()};paintSaveState();},
  suppressClick:()=>{planDragClick=Date.now()+350;suppressClick=Date.now()+300;},people:()=>data()?plannerPeople(data(),state,actor()).map(p=>p.id):[]});
 // Меню правой кнопкой (п. 23): события, отсутствие, задание на день, часы дня; у бруска — его меню.
 const menu=createPlannerContextMenu({state:()=>state,data,actor,q,qa,notify,events,absence,selectedGroup,pick:descriptor=>pickPart(descriptor,false),
  partMenuHTML:(group,part)=>partMenuHTML(group,part,store.editIssue(group)),canPlace:()=>['admin','logist'].includes(actor().role)&&!!ctx.saveOrderPlacement,
  placeOrder:(...args)=>placeOrder(...args),workDay:(person,date,anchor)=>workDayDialog(person,date,anchor),
  openUnplanned:()=>openUnplanned()});
 // Клавиатура (п. 12): одна остановка Tab на график, стрелки по сетке, Alt + стрелки — перенос предпросмотром.
 const keyboard=createPlannerKeyboard({host,q,qa,state:()=>state,data,notify,events,editor:()=>editor,setEditor:value=>{editor=value;},editIssue:group=>store.editIssue(group),issue:changes=>store.issue(changes),
  pickPart:(descriptor,toggle)=>pickPart(descriptor,toggle),moveChanges,selectionParts,drawGhosts:(changes,invalid)=>drawGhosts(changes,invalid),paintFloating:()=>paintFloating(),cancelEditor:()=>cancelEditor(),applyChanges:(changes,reason)=>applyChanges(changes,reason),today:()=>plannerLocalTime(new Date()).date});
 function openUnplanned(){state.contextKind='overview';state.contextOpen=true;state.selection=null;paintContext();paintSelection();const row=q('details[data-queue=unplanned]');if(row){row.open=true;row.scrollIntoView({block:'nearest'});row.querySelector('summary')?.focus({preventScroll:true});}}
 const stateKey=()=>`dlight:planner-view:${ctx.project?.()||'project'}:${actor().id}`;
 function persist(){try{window.localStorage.setItem(stateKey(),JSON.stringify({view:2,from:state.from,to:state.to,people:state.people,status:state.status,workMode:state.workMode,warranty:state.warranty,scale:state.scale,zoom:state.zoom,showFact:state.showFact,hideOffHours:state.hideOffHours,showLegend:state.showLegend,colleagues:state.colleagues,mode:state.mode,durationMin:state.durationMin,durationMax:state.durationMax,statsWarFirst:!!state.statsWarFirst,statsWeeks:state.statsWeeks}));}catch{ /* Viewing does not depend on local preference storage. */ }}
 function initialize(){const id=actor().id;if(user===id&&state)return;user=id;analysis=null;workdayUndo=null;workdayAnchor=null;const today=plannerLocalTime(new Date()).date;let saved={};try{saved=JSON.parse(window.localStorage.getItem(stateKey())||'{}');}catch{}
  // Вид 2 (редизайн графика): ночь свёрнута по умолчанию, а прежний масштаб по умолчанию сменён на «рабочий день на экран».
  if(saved.view!==2){delete saved.hideOffHours;if(saved.zoom===18)saved.zoom=26;}
  state={durationMin:null,durationMax:null,from:today,to:plannerDate(today,6),people:[],status:'',workMode:'',warranty:'any',scale:45,showFact:true,hideOffHours:true,showLegend:false,colleagues:false,mode:'graph',mobile:false,collapsed:false,contextOpen:null,contextKind:'overview',dayControlsDate:null,selection:null,multiParts:[],selecting:false,...saved,statsBranches:branchState(),statsMetric:0,financeKey:null,zoom:saved.zoom??(saved.scale?null:26),openNights:[]};
  if(!/^\d{4}-\d{2}-\d{2}$/.test(state.from)||!/^\d{4}-\d{2}-\d{2}$/.test(state.to)||state.to<state.from||(Date.parse(state.to)-Date.parse(state.from))/86400000>366){state.from=today;state.to=plannerDate(today,6);}state.scale=Math.max(10,Math.min(120,Number(state.scale)||45));state.people=Array.isArray(state.people)?state.people:[];
 }
 async function open(){initialize();if(!analysis?.root.dataset.started)analysis=null;const ticket=++renderVersion;host().classList.add('pw-root');host().innerHTML='<div class="pw-loading" role="status">Загружаем график…</div>';try{await store.load({from:state.from,to:state.to});if(ticket!==renderVersion)return;state.financeKey=null;state.warrantyKm=null;if(!state.people.length)state.people=data().profiles.filter(p=>p.role==='engineer'&&p.active!==false).map(p=>p.id);render(false);scrollToWorkStart();if(state.mode==='stats'&&state.statsScroll){
    q('.pw-statistics').scrollTop=state.statsScroll;
   }if(store.state.pending.length)store.flush();}catch{paintFailure();}}
 async function refresh(){if(!state)return open();state.financeKey=null;state.warrantyKm=null;try{await store.load({from:state.from,to:state.to});render();}catch{paintFailure();}}
 function paintFailure(){if(!host())return;host().innerHTML=`<div class="pw-empty"><h1>График</h1><p role="alert">${esc(store.state.error||'Не удалось загрузить данные.')}</p><button type="button" class="btn" data-pw="refresh">Повторить</button></div>`;}
 function render(keepPosition=true){
  unmountCharts?.();unmountCharts=null;
  if(gesture?.kind==='workday')gesture.cancel();
  if(!data()||!state)return;factCache=null;const previous={top:q('.pw-calendar')?.scrollTop||0,left:q('.pw-calendar')?.scrollLeft||0,stats:q('.pw-statistics')?.scrollTop||0};
  state.width=host().clientWidth||window.innerWidth;state.mobile=state.width<=760;state.viewDays=state.zoom==null?Math.max(.08,((q('.pw-calendar')?.clientHeight||host().clientHeight||600)-88)/(24*state.scale)):Math.pow(84,state.zoom/100)/3;if(state.contextOpen===null)state.contextOpen=!state.mobile&&actor().role!=='engineer';state.dayHours=state.hideOffHours||actor().role==='engineer'?Math.max(1,Number(data().settings?.dayEnd??16)+Number(data().settings?.toleranceH??0)-Number(data().settings?.dayStart??7)):24;host().classList.toggle('pw-mobile',state.mobile);host().dataset.collapsed=String(state.collapsed);host().dataset.mode=state.mode;host().dataset.eventScheme='combined';host().dataset.theme=document.documentElement.dataset.theme||'dark';if(dialog?.open)document.body.append(dialog);delete host().dataset.docked;if(state.mode!=='graph'||state.mobile)state.viewMenu=false;state.attention=actor().role==='engineer'?null:overviewSummary(attentionRows());state.canPlace=['admin','logist'].includes(actor().role)&&!!ctx.saveOrderPlacement;state.myDay=actor().role==='engineer'&&!state.mobile;delete host().dataset.nudge;const keyFocus=keyboard.snapshot();host().innerHTML=plannerShellHTML(data(),state,actor(),rows(),facts());
  sizeCalendarColumns();state.calendarHeight=q('.pw-calendar').clientHeight||600;q('.pw-calendar-inner').innerHTML=plannerTimelineHTML(data(),state,actor(),rows(),facts());
  if(dialog?.open)(dialog.dataset.floating==='true'?q('.pw-body'):q('.app')).append(dialog);syncHeader();q('.pw-body').style.setProperty('--focus-rail-height',((q('.pf-controls')?.getBoundingClientRect().height||0)+(q('.calendar-window-legend')?.getBoundingClientRect().height||0))+'px');paintStats();paintSaveState();paintContext();paintSelection();paintNow();paintCrewHours();paintPeopleChips();paintWorkDayNotice();watchTray();paintMyDay(true);
  q('.pw-calendar').addEventListener('wheel',zoomWheel,{passive:false});
  q('.pw-calendar').addEventListener('scroll',()=>{collapseRail(q('.pw-calendar'));paintCrewHours();paintPeopleChips();syncFocusbar();positionFloating();},{passive:true});q('.pw-statistics').addEventListener('scroll',()=>collapseRail(q('.pw-statistics')),{passive:true});
  if(keepPosition){q('.pw-calendar').scrollTop=previous.top;q('.pw-calendar').scrollLeft=previous.left;q('.pw-statistics').scrollTop=previous.stats;}persist();keyboard.restore(keyFocus);
 }
 // Дни не секциями друг под другом: дни рядом (неделя шкалой, 2–6 дней) или список недели на телефоне.
 const dayless=()=>state.viewDays>=7||plannerColumns(state);
 // The day grid spans 00:00–24:00; open at the earliest work window of today (or the first day) instead of midnight.
 function scrollToWorkStart(){
  const cal=q('.pw-calendar');if(!cal||dayless())return;
  const today=plannerLocalTime(new Date()).date,days=qa('.pw-day'),day=days.find(d=>d.dataset.date===today)||days[0],body=day?.querySelector('.pw-day-body');if(!body)return;
  const start=Number(day.dataset.start),scale=Number(day.dataset.scale||state.scale),windows=plannerPeople(data(),state,actor()).map(person=>dayWindow(person.id,day.dataset.date,data().settings)).filter(Boolean);
  const hour=Math.max(start,Math.min(...windows.map(w=>w.start),Number(data().settings?.dayStart??7))-.5);
  // The programmatic jump is not a user scroll: keep the header expanded so the rail does not shift the grid back.
  railAdjusting=true;cal.scrollTop=Math.max(0,hour<=start?calendarTop(day)-(q('.pw-crew-head')?.offsetHeight||0):calendarTop(body)+(hour-start)*scale-stickyTop());
  requestAnimationFrame(()=>requestAnimationFrame(()=>{railAdjusting=false;}));
 }
 function sizeCalendarColumns(){const people=plannerPeople(data(),state,actor()),gutter=dayless()?(state.mobile?72:84):(state.mobile?48:68),available=q('.pw-calendar')?.clientWidth||host().clientWidth||600;
  // Неделя шкалой (п. 18): колонки дней делят ширину; дорожка не уже 64 px — иначе прокрутка вбок.
  // Не хватает немного (до 56 px) — дорожки чуть уже, но без прокрутки на пару пикселей.
  if(plannerColumns(state)){const days=Math.max(1,...plannerDayBlocks(state.from,state.to,plannerRowDays(state)).map(w=>Math.round((Date.parse(w.visibleTo)-Date.parse(w.visibleFrom))/864e5)+1)),need=min=>gutter+days*Math.max(1,people.length)*min,width=need(PLANNER_WEEK_LANE_SOFT)<=available?available:need(PLANNER_WEEK_LANE_MIN),lane=(width-gutter)/Math.max(1,people.length);
   for(const name of ['--pw-lane','--lane'])host().style.setProperty(name,lane+'px');for(const name of ['--pw-gutter','--gutter'])host().style.setProperty(name,gutter+'px');q('.pw-calendar-inner').style.width=width+'px';host().style.setProperty('--pw-lanes-width',(width-gutter)+'px');return;}
  const wide=Math.max(state.viewDays>=7&&state.showFact?300:220,(available-gutter)/Math.max(1,people.length)),
  // Одна дорожка на компьютере (п. 10) не растягивается на весь экран: брусок читается, время рядом с текстом.
  // Рядом «Мой день» (п. 10): на узком экране дорожка уступает ему место, но не уже 420 px.
  lane=state.mobile?Math.max(166,available-gutter):state.viewDays<7&&people.length===1?Math.min(wide,560,myDayShown()?Math.max(420,available-gutter-356):560):wide;for(const name of ['--pw-lane','--lane'])host().style.setProperty(name,lane+'px');for(const name of ['--pw-gutter','--gutter'])host().style.setProperty(name,gutter+'px');q('.pw-calendar-inner').style.width=(gutter+people.length*lane)+'px';host().style.setProperty('--pw-lanes-width',people.length*lane+'px');}
 // Высота закреплённых сверху шапки дорожек и строки дня: под ними ничего не видно.
 function stickyTop(){return (q('.pw-crew-head')?.offsetHeight||0)+(q('.pw-day-bar')?.offsetHeight||0);}
 function calendarTop(node){const cal=q('.pw-calendar');return node.getBoundingClientRect().top-cal.getBoundingClientRect().top+cal.scrollTop;}
 function collapseRail(scroller){if(railAdjusting||!scroller||scroller.hidden)return;const collapsed=!state.mobile?false:scroller.scrollTop>100?true:scroller.scrollTop<=0?false:state.collapsed;if(collapsed===state.collapsed)return;const rail=q('.pw-rail'),height=rail.getBoundingClientRect().height,top=scroller.scrollTop;state.collapsed=collapsed;host().dataset.collapsed=String(collapsed);q('.app')?.classList.toggle('collapsed',collapsed);syncHeader();railAdjusting=true;scroller.scrollTop=Math.max(0,top+rail.getBoundingClientRect().height-height);requestAnimationFrame(()=>{railAdjusting=false;});}
 function paintSaveState(){if(!state||!q('.pw-save-state'))return;if(workWindowSaving){q('.pw-save-state').hidden=false;q('.pw-save-state').textContent='Сохраняются рабочие часы…';return;}const s=store.state,queued=s.pending.length,blocked=s.pending.find(p=>p.blocked_error);q('.pw-save-state').innerHTML=`<span>${s.status==='saving'?'Сохраняется…':blocked?'Изменение требует исправления':queued?`Ожидает отправки: ${queued}`:s.offline?'Нет связи · показана сохранённая копия':s.savedAt?(saveNote&&Date.now()-saveNote.at<8000?esc(saveNote.text):'Изменения сохранены'):''}</span>${s.offline&&s.savedAt?`<small>Копия от ${new Date(s.savedAt).toLocaleString('ru-RU',{timeZone:'Europe/Kyiv'})}</small>`:''}${s.error?`<span class="pw-error">${esc(s.error)}</span>`:''}${queued?'<button type="button" class="btn text" data-pw="queue">Подробнее</button>':''}${s.canUndo?'<button type="button" class="btn text" data-pw="undo">↶ Отменить</button>':''}`;q('.pw-save-state').hidden=!s.busy&&!s.offline&&!s.error&&!queued&&!s.canUndo;host().dataset.saving=String(s.busy);}
 function syncHeader(){const tabs=q('.pw-tabs');if(!tabs)return;const period=q('.pw-period');if(state.collapsed&&state.mobile)q('.mobile-top-actions').prepend(period);else q('.pw-toolbar').prepend(period);q('.pw-title-row h1').after(tabs);}
 // Persist the existing zoom convention so saved views retain their scale; controls run from weeks to hours.
 function zoomTo(value,clientY){
  if(wheelFrame!=null){window.cancelAnimationFrame(wheelFrame);wheelFrame=null;wheelTarget=null;}
  const cal=q('.pw-calendar'),bounds=cal.getBoundingClientRect(),head=q('.pw-crew-head').offsetHeight,anchor=clientY==null?head:Math.max(head,Math.min(cal.clientHeight,clientY-bounds.top)),point=bounds.top+anchor,day=qa('.pw-day,.pw-week-day').find(d=>d.getBoundingClientRect().bottom>point),date=day?.dataset.date||activeDay(),body=day?.querySelector('.pw-day-body'),hour=body?Math.max(Number(day.dataset.start),Math.min(Number(day.dataset.end),Number(day.dataset.start)+(point-body.getBoundingClientRect().top)/Number(day.dataset.scale||state.scale))):null;
  const layout=plannerLayout(state);state.zoom=Math.max(0,Math.min(100,Number(value)));state.viewDays=Math.pow(84,state.zoom/100)/3;state.calendarHeight=cal.clientHeight||600;const rebuilt=layout!==plannerLayout(state);if(rebuilt){q('.pw-calendar-inner').innerHTML=plannerTimelineHTML(data(),state,actor(),rows(),facts());sizeCalendarColumns();paintMyDay(true);}else if(layout==='days')resizePlannerTimeline(q('.pw-calendar-inner'),state);
  qa('[data-pw-scale]',host()).concat(dialog?.open?qa('[data-pw-scale]',dialog):[]).forEach(e=>{e.value=100-state.zoom;e.setAttribute('aria-valuetext',plannerScaleLabel(state));e.style.setProperty('--ui-range-fill',e.value+'%');if(e.uiExactControls){e.uiExactControls.input.value=e.value;e.uiExactControls.decrease.disabled=Number(e.value)<=0;e.uiExactControls.increase.disabled=Number(e.value)>=100;}});qa('[data-pw-scale-label]',host()).concat(dialog?.open?qa('[data-pw-scale-label]',dialog):[]).forEach(e=>{const label=plannerScaleLabel(state);if(e.textContent!==label)e.textContent=label;});if(rebuilt){paintSelection();paintPeopleChips();}
  // Неделя шкалой: к началу недели целиком, вместе с её закреплённой шапкой.
  const next=qa('.pw-day,.pw-week-day').find(d=>d.dataset.date===date);if(next){const nextBody=next.querySelector('.pw-day-body');cal.scrollTop=(nextBody?calendarTop(nextBody)+(hour==null?0:(hour-Number(next.dataset.start))*Number(next.dataset.scale)):calendarTop(next.closest('.pw-week-scale')||next))-anchor;}paintCrewHours();paintNow();positionFloating();persist();
 }
 function zoomWheel(event){
  if(!event.ctrlKey||!event.deltaY||state.mode!=='graph')return;
  event.preventDefault();if(editor||gesture||dialog?.open)return;
  const pixels=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?q('.pw-calendar').clientHeight:1),step=Math.sign(pixels)*Math.max(1,Math.min(7,Math.abs(pixels)/20));
  wheelTarget=Math.max(0,Math.min(100,(wheelTarget??state.zoom??26)+step));wheelY=event.clientY;
  if(wheelFrame==null)wheelFrame=requestAnimationFrame(()=>{const target=wheelTarget,y=wheelY;wheelFrame=null;wheelTarget=null;if(!editor&&!gesture&&!dialog?.open&&q('.pw-calendar')&&state.mode==='graph')zoomTo(target,y);});
 }

 function paintNow(){qa('.pw-now,.pw-now-time').forEach(n=>n.remove());if(!state||state.mode!=='graph')return;const now=plannerLocalTime(new Date()),section=qa('.pw-day').find(d=>d.dataset.date===now.date);if(!section||section.dataset.closed==='true'||now.hour<Number(section.dataset.start)||now.hour>Number(section.dataset.end))return;const top=(now.hour-Number(section.dataset.start))*Number(section.dataset.scale||state.scale)+'px',node=document.createElement('div');node.className='pw-now';node.style.top=top;node.setAttribute('aria-label','Сейчас '+plannerClock(now.hour));q('.pw-day-body',section)?.append(node);const pill=document.createElement('span');pill.className='pw-now-time';pill.style.top=top;pill.textContent=plannerClock(now.hour);pill.setAttribute('aria-hidden','true');q('.pw-time-axis',section)?.append(pill);}
 function paintSelection(){if(!data())return;paintMyDay();const source=plannerAssignments(data());qa('.pw-plan').forEach(el=>{const row=source.find(r=>r.source_key===el.dataset.key&&r.id===el.dataset.part&&r.person===el.dataset.person),value=row?plannerSelectionState(row,state.selection,data()):'';const multi=selectionParts().some(x=>x.group.source_key===el.dataset.key&&x.chain.some(p=>p.id===el.dataset.part));el.dataset.multiSelected=String(multi);el.dataset.state=value;el.dataset.scheduleState=value;el.setAttribute('aria-pressed',String(value==='primary'||multi));});qa('.pw-fact-mark').forEach(el=>el.dataset.selected=String(state.selection?.kind==='fact'&&state.selection.person===el.dataset.person&&(state.selection.fact_day?state.selection.trip_id===el.dataset.trip&&state.selection.date===el.dataset.date:state.selection.parent_id===el.dataset.parent)));qa('.pw-week-fact-summary').forEach(el=>el.dataset.selected=String(state.selection?.kind==='fact'&&!!state.selection.fact_day&&state.selection.person===el.dataset.person&&state.selection.trip_id===el.dataset.trip&&state.selection.date===el.dataset.date));qa('[data-pw=absence]').forEach(el=>el.setAttribute('aria-pressed',String(state.selection?.kind==='absence'&&state.selection.id===el.dataset.id)));syncFocusbar();paintFloating();}
 function selectionEntries(){
  if(state.selecting)return selectionParts().map(({group,chain})=>{const part=chain[0];return {kind:group.kind==='road'?'trip':'order',id:group.kind==='road'?group.trip_id:group.order_id,source_key:group.source_key,part_id:part.id,person:group.people[0],label:group.kind==='road'?'Дорога · '+plannerClock(part.start)+'–'+plannerClock(chain.at(-1).end):orderLabel(record('order',group.order_id),group.order_id),date:part.date};});
  const selection=state.selection;if(!selection)return [];if(selection.kind==='event'){const group=selectedGroup();return group?[{...selection,label:events.label(group),date:group.parts[0]?.date}]:[];}
  if(selection.kind==='absence'){const item=absence.selected();return item?[{...selection,label:absence.label(),date:item.from}]:[];}const item=record(selection.kind==='fact'?'trip':selection.kind,selection.kind==='fact'?selection.trip_id:selection.id);
  return item?[{...selection,label:selection.kind==='fact'?'Факт · '+(item.code||item.number!=null?'выезд '+tripCode(item):plannerTripTitle(item)):entityLabel(selection.kind,item)}]:[];
 }
 function syncFocusbar(){
  const bar=q('.focusbar');if(!bar)return;const entries=selectionEntries(),visible=state.mode==='graph'&&(entries.length>0||state.selecting),app=q('.app');
  bar.dataset.selecting=String(state.selecting);q('.pw-selection-count',bar).dataset.count=String(entries.length);bar.hidden=!visible;app.dataset.hasSelection=String(visible);q('.pw-selection-count',bar).textContent='Выбрано '+entries.length;
  const limit=state.mobile?1:state.width<1200?2:4,signature=JSON.stringify(entries.map(e=>[e.label,e.source_key,e.part_id,e.id]))+'|'+limit+'|'+state.selecting;
  if(bar.dataset.entries!==signature){q('.pw-selection-chips',bar).innerHTML=entries.slice(0,limit).map((entry,index)=>`<span class="pw-selection-chip"><button type="button" class="entity-focus-open" data-pw="${!state.selecting&&index===0?'focus-details':'selection-focus'}" data-index="${index}" title="${esc(entry.label+(entry.date?' · '+short(entry.date):''))}"><span class="${index===0?'focus-name':''}">${esc(entry.label)}</span></button><button type="button" class="pw-selection-remove" data-pw="selection-remove" data-index="${index}" aria-label="Убрать из выделения · ${esc(entry.label)}">${plannerIcon('close')}</button></span>`).join('');bar.dataset.entries=signature;}
  const more=q('[data-pw=selection-overflow]',bar);more.hidden=entries.length<=limit;more.textContent='Ещё '+Math.max(0,entries.length-limit)+' ▾';q('[data-pw=selection-done]',bar).hidden=!state.selecting;
  const cal=q('.pw-calendar'),people=visible?(state.selection?.kind==='absence'?[state.selection.person]:selectedGroup()?(selectedPart()?plannerPartPeople(selectedGroup(),selectedPart()):selectedGroup().people):uniquePeople(record(state.selection?.kind,state.selection?.id)||{})):[],bounds=visible?cal.getBoundingClientRect():null,gutter=visible?Number.parseFloat(window.getComputedStyle(host()).getPropertyValue('--pw-gutter')):0,offscreen=visible?qa('.pw-crew').filter(el=>{if(!people.includes(el.dataset.person))return false;const box=el.getBoundingClientRect();return box.left<bounds.left+gutter-1||box.right>bounds.right+1;}):[];
  const off=q('.focus-offscreen',bar);off.hidden=!offscreen.length;off.textContent=offscreen.length===1?plannerPersonName(data(),offscreen[0].dataset.person)+' →':'Участники · '+offscreen.length;off.dataset.person=offscreen[0]?.dataset.person||'';
  const height=(q('.pf-controls')?.getBoundingClientRect().height||0)+(q('.calendar-window-legend')?.getBoundingClientRect().height||0),center=cal.scrollLeft+(cal.clientWidth+Number.parseFloat(window.getComputedStyle(host()).getPropertyValue('--pw-gutter')))/2;
  if(cal.style.getPropertyValue('--pw-date-center')!==center+'px')cal.style.setProperty('--pw-date-center',center+'px');if(q('.pw-body').style.getPropertyValue('--focus-rail-height')!==height+'px')q('.pw-body').style.setProperty('--focus-rail-height',height+'px');
 }
 // Ночная полоса раскрывает и сворачивает часы вне смены только у этого дня; день остаётся на месте экрана.
 function toggleNight(date){
  const list=state.openNights||[],cal=q('.pw-calendar'),find=()=>qa('.pw-day').find(d=>d.dataset.date===date),before=find()?.getBoundingClientRect().top;
  state.openNights=list.includes(date)?list.filter(d=>d!==date):[...list,date];
  const keyFocus=keyboard.snapshot();q('.pw-calendar-inner').innerHTML=plannerTimelineHTML(data(),state,actor(),rows(),facts());sizeCalendarColumns();keyboard.restore(keyFocus);
  const after=find()?.getBoundingClientRect().top;if(before!=null&&after!=null){railAdjusting=true;cal.scrollTop+=after-before;requestAnimationFrame(()=>{railAdjusting=false;});}
  paintSelection();paintNow();paintCrewHours();find()?.querySelector('[data-pw=night]')?.focus({preventScroll:true});
 }
 function toggleDayControls(date){
  state.dayControlsDate=state.dayControlsDate===date?null:date;
  qa('[data-pw=day-toggle]').forEach(button=>button.setAttribute('aria-expanded',String(button.dataset.date===state.dayControlsDate)));
  qa('.pw-day-window-row,.pw-week-day-settings,.pw-week-company-setting').forEach(row=>row.hidden=!row.id.startsWith('pw-day-settings-'+state.dayControlsDate));
  invalidatePlannerZoom(q('.pw-calendar'));paintCrewHours();positionFloating();
 }

 function pickPart(descriptor,toggle=state.selecting){const group=data().groups.find(g=>g.source_key===(descriptor.key||descriptor.source_key)),part=group?.parts.find(p=>p.id===(descriptor.part||descriptor.part_id));if(!group||!part)return;
  // Событие выбирается одно: совместный перенос — только для брусков заданий.
  if(group.kind==='event'&&toggle){if(state.selecting)return notify('События переносятся по одному: в совместный выбор входят только бруски заданий.');toggle=false;}
  if(toggle){const issue=store.editIssue(group);if(issue)return notify(issue);state.selecting=true;const root=plannerPartChain(group,part.id)[0],index=state.multiParts.findIndex(x=>x.source_key===group.source_key&&plannerPartChain(group,x.part_id).some(p=>p.id===root.id));if(index<0)state.multiParts.push({source_key:group.source_key,part_id:root.id});else state.multiParts.splice(index,1);}else if(!state.selecting)state.multiParts=[];editor=null;state.contextOpen=!state.selecting&&!state.mobile;state.contextKind=groupKind(group);state.selection={kind:groupKind(group),id:groupEntity(group),source_key:group.source_key,part_id:part.id,person:descriptor.person||group.people[0]};state.partMenu=false;paintContext();paintSelection();}
 function selectEntity(kind,id){if(kind==='event'){const group=data().groups.find(g=>g.kind==='event'&&g.event_id===id);if(!group)return notify('Событие удалено или вне загруженного периода.');pickPart({key:group.source_key,part:group.parts[0].id,person:group.people[0]},false);state.contextOpen=true;paintContext();events.reveal(group);return;}state.selecting=false;state.multiParts=[];editor=null;state.selection={kind,id};state.contextOpen=true;state.contextKind=kind;paintContext();paintSelection();}
 function pickFact(id,person){state.selecting=false;state.multiParts=[];const fact=facts().find(f=>f.id===id&&f.people.includes(person));if(!fact)return;editor=null;state.selection={kind:'fact',id,trip_id:fact.trip_id,parent_id:fact.stay_id||fact.source_id,person};state.contextKind='fact';state.contextOpen=state.mobile;paintContext();paintSelection();}
 function pickFactDay(descriptor){const summary=summarizePlannerFactDay(facts().filter(f=>f.trip_id===descriptor.trip&&f.date===descriptor.date),descriptor.person);if(!summary)return;state.selecting=false;state.multiParts=[];editor=null;state.selection={kind:'fact',fact_day:true,id:summary.ids[0],trip_id:summary.trip_id,date:summary.date,person:summary.person};state.contextKind='fact';state.contextOpen=true;paintContext();paintSelection();}
 function factDayHTML(){const selection=state.selection,summary=summarizePlannerFactDay(facts().filter(f=>f.trip_id===selection.trip_id&&f.date===selection.date),selection.person);if(!summary)return '<p>Факт выезда больше не доступен.</p>';const trip=record('trip',summary.trip_id),colors={gps:TRACK_STYLE.measured,stop:TRACK_STYLE.stop,estimated:TRACK_STYLE.road,unknown:TRACK_STYLE.gap};return `<button type="button" class="btn ghost" data-pw="context-close">← К неделе</button>`+entityHeadHTML({icon:'route',kicker:'Факт выезда · GPS',title:plannerTripTitle(trip),when:`${plannerDayLabel(summary.date)} · ${plannerClock(summary.start)}–${plannerClock(summary.end)} · ${plannerDurationMinutes((summary.end-summary.start)*60)}`,who:plannerPersonName(data(),summary.person)})+`<div class="pw-week-fact-totals"><span>Дорога <strong>${plannerDurationMinutes(summary.roadMinutes)}</strong></span><span>Стоянки <strong>${plannerDurationMinutes(summary.stopMinutes)}</strong></span>${summary.tones.estimated?`<span>В том числе достроено <strong>${plannerDurationMinutes(summary.tones.estimated)}</strong></span>`:''}${summary.tones.unknown?`<span>Нет данных <strong>${plannerDurationMinutes(summary.tones.unknown)}</strong></span>`:''}</div><div class="pw-week-chronology" aria-label="Хронология факта выезда">${summary.episodes.map(p=>`<div class="pw-week-episode" data-fact-tone="${p.tone}"><span class="pw-week-episode-time">${plannerClock(p.start)}–${plannerClock(p.end)}</span><i class="pw-week-episode-key" style="--pf-fact-color:${colors[p.tone]}" aria-hidden="true"></i><span><strong>${p.kind==='road'?'Дорога':p.kind==='stop'?'Стоянка':p.inferred?'Нет данных':'Нет GPS'}</strong><small>${plannerDurationMinutes(p.minutes)}${p.kind!=='gap'?' · '+(p.tone==='estimated'?'Достроено':'GPS'):''}</small>${p.kind==='stop'?`<small>${p.confirmed?'Подтверждена':'Ожидает проверки'}${p.order_id?' · задание '+esc(orderCode(record('order',p.order_id),p.order_id)):''}</small>`:''}</span></div>`).join('')}</div><div class="entity-actions"><button type="button" class="btn" data-pw="journal" data-id="${esc(summary.trip_id)}">Открыть журнал выезда</button><button type="button" class="btn" data-pw="entity" data-kind="trip" data-id="${esc(summary.trip_id)}">Открыть выезд →</button></div><p class="pf-footnote">GPS относится к выезду. Личное время работы подтверждается отдельно.</p>`;}
 function factDetails(){const selected=facts().find(f=>f.id===state.selection?.id);if(!selected)return null;const related=facts().filter(f=>(f.stay_id||f.source_id)===(selected.stay_id||selected.source_id)&&f.date===selected.date),gps=related.filter(f=>f.source==='gps').reduce((n,f)=>n+f.minutes,0),estimated=related.filter(f=>f.source==='estimated').reduce((n,f)=>n+f.minutes,0);return {selected,related,gps,estimated,start:Math.min(...related.map(f=>f.start)),end:Math.max(...related.map(f=>f.end))};}
 function factHTML(){if(state.selection?.fact_day)return factDayHTML();const details=factDetails();if(!details)return '<p>Участок больше не доступен.</p>';const {selected:f,start,end}=details,confirmed=details.related.every(r=>r.confirmed);return `<div class="pf-popover-head"><h3>${f.kind==='road'?'Дорога':'Стоянка'} · факт выезда</h3>${!state.mobile?'<button type="button" class="btn icon ghost" data-pw="selection-clear" aria-label="Закрыть детали факта">×</button>':''}</div><div class="pf-popover-time"><strong>${plannerClock(start)}–${plannerClock(end)}</strong><span>${duration(end-start)}</span></div><div class="pf-sources">${details.related.map(p=>{const appearance=plannerFactAppearance(p);return `<div class="pf-source-row"><i class="pf-source-key pf-key-${appearance.tone}" style="--pf-fact-color:${appearance.color}"></i><span><strong>${appearance.label}</strong><small>${plannerClock(p.start)}–${plannerClock(p.end)}</small></span><b>${duration(p.minutes/60)}</b></div>`;}).join('')}</div><p class="pf-confirmation ${confirmed?'pf-confirmed':''}">${confirmed?'✓ Подтверждено':'◷ Ожидает проверки'}</p>${f.kind==='stop'?`<p class="hint">${f.order_id?'Связано с заданием '+esc(orderCode(record('order',f.order_id),f.order_id)):'Не привязано к заданию'}</p>`:''}<div class="pf-panel-actions"><button type="button" class="btn block" data-pw="fact-source">${f.stay_id?'Открыть остановку':'Открыть участок в журнале'}</button><button type="button" class="btn text" data-pw="entity" data-kind="trip" data-id="${f.trip_id}">Открыть выезд →</button></div><p class="pf-footnote">GPS относится к выезду. Личное время работы подтверждается отдельно.</p>`;}
 function positionNode(node,target){if(!node||!target)return;const base=q('.pw-body').getBoundingClientRect(),cal=q('.pw-calendar').getBoundingClientRect(),anchor=target.getBoundingClientRect(),top=Math.max(base.top,cal.top)+(q('.pw-crew-head')?.getBoundingClientRect().height||64),bottom=Math.min(base.bottom,cal.bottom),left=Math.max(base.left,cal.left),right=Math.min(base.right,cal.right);if(anchor.bottom<top||anchor.top>bottom||anchor.right<left||anchor.left>right){node.hidden=true;return;}node.hidden=false;const box=node.getBoundingClientRect(),lane=target.closest('.pw-lane')?.getBoundingClientRect();let x=(node.classList.contains('pw-floating')&&lane?lane.right:anchor.right)+10,y=anchor.top;if(x+box.width>right-8){x=anchor.left-box.width-10;if(x<left+8){x=Math.min(right-box.width-8,Math.max(left+8,anchor.left));y=anchor.top-box.height-10;if(y<top)y=anchor.bottom+10;}}node.style.left=Math.max(left+8,Math.min(right-box.width-8,x))-base.left+'px';node.style.top=Math.max(top,Math.min(bottom-box.height-8,y))-base.top+'px';}
 function positionFloating(){positionWorkDayDialog();events.position();absence.position();if(!state.selection&&!editor)return;const part=qa('.pw-plan').find(el=>el.dataset.key===state.selection?.source_key&&el.dataset.part===state.selection?.part_id&&el.dataset.person===state.selection?.person),mark=qa('.pw-fact-mark').find(el=>el.dataset.parent===state.selection?.parent_id&&el.dataset.person===state.selection?.person);positionNode(q('.pw-fact-popover'),mark);if(editor)positionNode(q('.pw-editor'),part);}
 function paintFloating(){qa('.pw-floating,.pw-fact-popover').forEach(n=>n.remove());if(state.mode!=='graph'||editor)return;const group=selectedGroup(),part=selectedPart();
  if(group?.kind==='event'&&part){if(state.mobile&&state.contextOpen)return;const node=document.createElement('section');node.className='pw-floating schedule-floating pw-selection-actions pw-event-actions';node.setAttribute('aria-label','Действия с выбранным событием');node.innerHTML=events.floatingHTML(group);(state.mobile?q('.app'):q('.focusbar')||q('.pw-body')).append(node);positionFloating();return;}
  if(state.selection?.kind==='absence'){if(state.mobile&&state.contextOpen)return;const html=absence.floatingHTML();if(!html)return;const node=document.createElement('section');node.className='pw-floating schedule-floating pw-selection-actions pw-absence-actions';node.setAttribute('aria-label','Действия с выбранным отсутствием');node.innerHTML=html;(state.mobile?q('.app'):q('.focusbar')||q('.pw-body')).append(node);positionFloating();return;}
  if(group&&part){
   // Actions for the selected block: in the selection row on desktop, in a bottom bar on the phone; never over the grid.
   if(state.mobile&&state.contextOpen&&!state.selecting)return;
   const issue=store.editIssue(group),editable=!issue&&(!state.selecting||selectionParts().length),title=state.selecting?'Выбрано: '+selectionParts().length:group.kind==='road'?'Дорога':orderLabel(record('order',group.order_id),group.order_id),node=document.createElement('section');node.className='pw-floating schedule-floating pw-selection-actions';node.setAttribute('aria-label','Действия с выбранной частью');
   node.innerHTML=`<div class="schedule-floating-main"><span class="pw-floating-title">${title}<small>${plannerClock(part.start)}–${plannerClock(part.end)}</small></span><div class="pw-floating-buttons">${editable?`<button type="button" class="pw-drag-grip schedule-grip" data-pw="drag-grip" aria-label="Перетащить выбранную часть" title="Перетащить">${plannerIcon('move')}</button>`:''}${editable&&!state.selecting?`<button type="button" class="btn" data-pw="edit-move">Переместить</button>`:''}${editable&&!state.selecting&&!state.mobile?`<button type="button" class="btn" data-pw="edit-split" ${part.end-part.start<.5?'disabled':''}>Разделить</button>`:''}${state.mobile&&!state.selecting?`<button type="button" class="btn" data-pw="part-details">Подробнее</button>`:''}<button type="button" class="btn pw-more-trigger" data-pw="part-menu" aria-expanded="${!!state.partMenu}" aria-haspopup="true" aria-label="Другие действия с выбранной частью">${state.mobile?plannerIcon('more'):'Другие действия'+plannerIcon('down')}</button></div></div>${state.selecting?'<div class="pw-multi-tools"><span>Выбирайте бруски</span></div>':''}${state.partMenu?partMenuHTML(group,part,issue):''}`;
   (state.mobile?q('.app'):q('.focusbar')||q('.pw-body')).append(node);}
  else if(state.selection?.kind==='fact'&&!state.selection.fact_day&&!state.mobile&&!state.contextOpen){const node=document.createElement('section');node.className='pw-fact-popover pf-popover';node.setAttribute('role','dialog');node.setAttribute('aria-label','Детали измеренного участка');node.innerHTML=factHTML();q('.pw-body').append(node);}positionFloating();
 }
 function crewAvatars(ids){const people=[...new Set(ids)];return `<span class="entity-crew">${people.map(id=>`<span class="entity-avatar" aria-hidden="true">${esc(plannerPersonName(data(),id).split(' ').map(x=>x[0]).slice(0,2).join(''))}</span>`).join('')}<span class="crew-names">${esc(people.map(id=>plannerPersonName(data(),id)).join(', ')||'Команда не назначена')}</span></span>`;}
 function orderLink(order){const groups=data().groups.filter(g=>g.order_id===order.id),slots=groups.flatMap(g=>g.parts);return `<button type="button" class="pw-entity-link entity-card" data-pw="entity" data-kind="order" data-id="${order.id}" data-status="${order.status}"><span class="entity-card-top"><strong>${esc(orderCode(order))} · ${esc(order.title)}</strong>${statusHTML(order)}</span><small>${slots.map(p=>short(p.date)+' · '+plannerClock(p.start)+'–'+plannerClock(p.end)).join(' / ')||'Не размещено'}</small>${crewAvatars(uniquePeople(order))}${order.work_mode!=='onsite'?`<small>${esc(modesLabel(order.work_mode))} · без выезда</small>`:''}</button>`;}
 function requestLink(request){return `<button type="button" class="pw-entity-link entity-link" data-pw="entity" data-kind="request" data-id="${request.id}">${plannerIcon('file')}<span class="row-text">${esc(requestLabel(request))} · ${esc(request.clients?.name||'Без объекта')}<small>Срок: ${short(request.due_date)}</small></span>${plannerIcon('chevron')}</button>`;}
 const modesLabel=mode=>PLANNER_WORK_MODES[mode]||'';
 const tripStatus=trip=>({planned:'Запланирован',assigned:'Назначен',in_progress:'Выполняется',finished:'На проверке',done:'Подтверждён',cancelled:'Отменён'})[trip.status]||'Выезд';
 function tripLink(trip){return `<button type="button" class="pw-entity-link entity-link" data-pw="entity" data-kind="trip" data-id="${trip.id}">${plannerIcon('car')}<span class="row-text">${esc(plannerTripTitle(trip))}<small>${short(trip.date_from)}–${short(trip.date_to||trip.date_from)} · ${tripStatus(trip)}</small></span>${plannerIcon('chevron')}</button>`;}
 // Пересчёт: ручные переносы, которые разошлись с составом выезда или заданием
 // (задание убрали из выезда, поменяли маршрут, срок), возвращаются к автоматике.
 function staleTargets(groups){const trips=[...new Set(groups.filter(g=>g.stale&&g.trip_id).map(g=>g.trip_id))],orders=groups.filter(g=>g.stale&&!g.trip_id&&!store.editIssue({...g,stale:false}));return {trips,orders};}
 async function recalcStale(){const current=data(),period=current.groups.filter(g=>g.parts.some(p=>p.date>=state.from&&p.date<=state.to)),{trips,orders}=staleTargets(period);if(!trips.length&&!orders.length)return notify('Пересчитывать нечего: график совпадает с выездами и заданиями.');
  if(!await ctx.confirm('Ручные переносы устаревших выездов и заданий вернутся к автоматическому размещению по маршруту и рабочему времени.',{title:'Пересчитать график?',okText:'Пересчитать'}))return;
  const changes=[...trips.flatMap(id=>resetPlannerTrip(current.groups,id)),...orders.map(g=>({...clone(g),parts:clone(g.auto_parts),people:clone(g.auto_people),manual:false,stale:false}))];
  await applyChanges(changes,'Пересчёт графика: возврат устаревших переносов к автоматике');}
 const periodGroups=()=>data().groups.filter(g=>g.parts.some(p=>p.date>=state.from&&p.date<=state.to));
 // Очередь «Требует решения»: те же данные и права, что и раньше, одна лента по срочности.
 function attentionRows(groups=periodGroups()){
  const admin=actor().role==='admin';
  return overviewQueue(data(),{from:state.from,to:state.to},{admin,stale:admin?staleTargets(groups):{trips:[],orders:[]},maintenance:ctx.maintenancePlan?.()||[],routeEditor:admin&&!!ctx.editTripRoute});
 }
 function overviewSubtitle(){
  if(actor().role==='engineer')return 'Ваш рабочий день · '+short(activeDay());
  return `${short(state.from)}–${short(state.to)} · ${plural(plannerPeople(data(),state,actor()).length,['инженер','инженера','инженеров'])}${state.mode==='stats'?' · статистика':''}`;
 }
 function updatedLabel(){
  const at=store.state.savedAt;if(!at)return '';
  const time=new Date(at).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
  return store.state.offline?'Нет связи · данные от '+time:'Обновлено в '+time;
 }
 // ИИ-разбор в статистике — карточкой: модель, глубина и цена видны до платного запроса.
 function aiCardHTML(){
  if(state.mode!=='stats'||actor().role!=='admin')return '';
  const period=`${short(state.from)}–${short(state.to)}`,head=`<h3 class="pw-ai-title" id="pw-ai-title">${plannerIcon('sparkle')}ИИ-разбор периода</h3>`;
  if(analysis)return `<section class="pw-ai-card" aria-labelledby="pw-ai-title">${head}<p>Разбор за ${period} открыт. Вопросы и ответы сохраняются, пока не сменятся период или фильтры.</p><div class="pw-ai-actions"><button type="button" class="btn primary amber" data-pw="stats-ai" aria-controls="pw-context">Вернуться к разбору</button></div></section>`;
  const model=savedModel(actor().id),limited=!!statsView.totals?.limited;
  return `<section class="pw-ai-card" aria-labelledby="pw-ai-title">${head}<p>Сопоставит загрузку, работы, дорогу, пробег и выезды${limited?'':' с финансами'} за ${period}. ${limited?'Финансы не войдут: включён фильтр заданий. ':''}Без имён, адресов и номеров документов.</p><p class="pw-ai-meta">${esc(modelNames[model])} · средняя глубина · ${analysisPriceLabel(model,'medium',savedRuns(actor().id))}</p><div class="pw-ai-actions"><button type="button" class="btn primary amber" data-pw="stats-ai-run" aria-controls="pw-context">Получить разбор</button><button type="button" class="btn" data-pw="stats-ai" aria-controls="pw-context">Модель и глубина</button></div></section>`;
 }
 function overviewHTML(){const current=data(),personal=actor().role==='engineer',action=(a,kind,title,subtitle,count,icon='tasks')=>`<button type="button" class="action-row" data-pw="${a}" data-kind="${kind}">${plannerIcon(icon)}<span class="row-text"><strong>${title}</strong><small>${subtitle}</small></span><span class="badge">${count}</span>${plannerIcon('chevron')}</button>`;
 if(personal){const own=current.orders.filter(o=>uniquePeople(o).includes(actor().id)),active=own.filter(o=>o.status==='in_progress');return `<section class="section"><div class="section-title">Мои действия</div>${active.map(orderLink).join('')||'<p class="hint">Нет начатых заданий.</p>'}${action('index','trip','Мои выезды','Начало, завершение и состояние',current.trips.length,'car')}${absence.personalHTML()}</section><section class="section"><div class="section-title">Мои задания</div>${own.map(orderLink).join('')||'<p class="hint">Назначений пока нет.</p>'}</section><button type="button" class="btn block" data-pw="person" data-person="${actor().id}">Мой рабочий день →</button><label class="pw-check"><input type="checkbox" data-pw-colleagues ${state.colleagues?'checked':''}>Показать коллег по совместной работе</label>`;}
 const groups=periodGroups(),rows=attentionRows(groups);
  const counts={request:new Set(groups.map(g=>record('order',g.order_id)?.job_id).filter(Boolean)).size,order:new Set(groups.map(g=>g.order_id).filter(Boolean)).size,trip:new Set(groups.map(g=>g.trip_id).filter(Boolean)).size};
  return `${aiCardHTML()}${overviewTilesHTML(counts)}${overviewQueueHTML(rows,{stats:state.mode==='stats',maintenance:actor().role==='admin',updated:updatedLabel()})}<section class="pw-quick"><div class="quick-actions"><button type="button" class="btn primary amber" data-pw="create-order">${plannerIcon('plus')}Задание</button><button type="button" class="btn" data-pw="index" data-kind="trip">${plannerIcon('car')}Выезды</button></div></section>`;
 }
 function contextHTML(){if(state.contextKind==='index')return sourceIndexHTML();if(state.contextKind==='workload'){const person=state.workloadPerson,load=plannerWorkload(data(),person,state.from,state.to),pct=load.capacity?Math.round(load.busy/load.capacity*100):null;return entityHeadHTML({icon:'users',kicker:'Загрузка',title:plannerPersonName(data(),person),when:`${short(state.from)}–${short(state.to)} · ${duration(load.busy)} из ${duration(load.capacity)}${pct!=null?' · '+pct+' %':''}`})+entityFactsHTML([['Занято без двойного счёта',load.busy],['Работа, включая пересечения',load.work],['Дорога',load.road],['Офис и совещания',load.office],['Рабочий фонд',load.capacity],['Свободно в рабочее время',load.free],['Пересечения',load.overlap],['Вне рабочего времени',load.outside]].map(([label,value])=>({label,value:duration(value)})),'Загрузка')+`<p class="pw-caption">Учитываются все размещения инженера, включая скрытые фильтрами. Совпадающие интервалы занятости считаются один раз.</p>`+cardActions(`<button type="button" class="btn primary amber" data-pw="workday-edit" data-person="${person}">${actor().role==='engineer'?'Запросить изменение дня':'Рабочие часы'} · ${short(activeDay())}</button>`,[]);}const selection=state.selection;if(state.contextKind==='overview'||!selection)return overviewHTML();if(selection.kind==='fact')return factHTML();if(selection.kind==='event')return events.contextHTML(selection);if(selection.kind==='absence')return absence.contextHTML();
  const item=record(selection.kind,selection.id);if(!item)return '<p>Запись недоступна.</p>';
  if(selection.kind==='request'){const orders=data().orders.filter(o=>o.job_id===item.id),ids=new Set(data().links.filter(l=>orders.some(o=>o.id===l.order_id)).map(l=>l.trip_id)),people=[...new Set(orders.flatMap(uniquePeople))];return entityHeadHTML({icon:'file',kicker:requestLabel(item),title:item.title||item.clients?.name||'Заявка',when:item.due_date?'Срок: '+short(item.due_date):'',link:openLink('request',item.id,'Открыть заявку')})
   +entityFactsHTML([item.clients?.name&&item.title&&{label:'Объект',value:item.clients.name},item.equipment?.model&&{label:'Техника',value:item.equipment.model},{label:'Состав',value:`${tasksLabel(orders.length)} · ${plural(people.length,['инженер','инженера','инженеров'])}`}])
   +`<h3 class="entity-section-title">Задания заявки</h3>${orders.map(orderLink).join('')||'<p class="hint">Заданий пока нет.</p>'}<h3 class="entity-section-title">Выезды</h3>${data().trips.filter(t=>ids.has(t.id)).map(tripLink).join('')||'<p class="hint">Выезды не требуются или ещё не назначены.</p>'}`;}
  if(selection.kind==='trip'){const orders=data().orders.filter(o=>data().links.some(l=>l.trip_id===item.id&&l.order_id===o.id)),own=uniquePeople(item).includes(actor().id),manager=plannerCanManage(item,actor()),action=['planned','assigned'].includes(item.status)?'start':item.status==='in_progress'?'finish':item.status==='finished'&&manager?'confirm':null;// Дорога — участок маршрута: откуда и куда, когда и кто; выезд целиком — куда едут.
   const sel=state.selection,group=sel?.source_key?data().groups.find(g=>g.source_key===sel.source_key&&g.trip_id===item.id):null,part=group?.parts.find(p=>p.id===sel.part_id),road=group?.kind==='road'?group:null,bar=part?plannerBarSummary(group,part,data()):null,leg=road?plannerRoadLeg(road,item):null;
   const visits=(item.route_stops||[]).filter(s=>['client','job','equip'].includes(s.type)&&s.name).map(s=>s.name),dates=`${short(item.date_from)}–${short(item.date_to||item.date_from)}`,requests=new Set(orders.map(o=>o.job_id)).size;
   return entityHeadHTML({icon:road?'route':'car',kicker:road?'Дорога · '+plannerTripTitle(item):plannerTripTitle(item),status:`<span class="entity-status" data-status="${({in_progress:'active',finished:'review',done:'complete'})[item.status]||item.status}">${tripStatus(item)}</span>`,title:road?leg?.title||'Дорога выезда':visits.length?[...new Set(visits)].join(' · '):'Выезд '+dates,when:bar?.when||dates,who:bar?.who||'',badges:[...(bar?.badges||[]),leg?.km!=null&&{text:leg.km+' км по плану'}],link:openLink('trip',item.id,'Открыть выезд')})
    +conflictsHTML(item,data().groups.filter(g=>g.trip_id===item.id),'trip')
    +entityFactsHTML([road&&{label:'Даты выезда',value:dates},{label:'Машина',value:item.vehicle_label||item.vehicles?.name||'Не выбрана'},{label:'Состав',value:`${tasksLabel(orders.length)} · ${plural(requests,['заявка','заявки','заявок'])}`},item.route_plan?.km&&{label:'Маршрут',value:`${Math.round(item.route_plan.km)} км · дорога ${plannerDurationMinutes((Number(item.route_plan.drive_h)||0)*60)}`}])
    +`<h3 class="entity-section-title">Экипаж</h3>${crewAvatars(uniquePeople(item))}<h3 class="entity-section-title">Задания выезда</h3>${orders.map(orderLink).join('')||'<p class="hint">Задания ещё не связаны.</p>'}`
    +cardActions(action&&(own||manager)?`<button type="button" class="btn primary amber" data-pw="trip-action" data-id="${item.id}" data-action="${action}">${({start:'Начать выезд',finish:'Завершить выезд',confirm:'Подтвердить выезд'})[action]}</button>`:'',[manager&&['planned','assigned'].includes(item.status)&&menuItem('trip-move','move','Переместить выезд целиком',`data-id="${item.id}"`),menuItem('journal','open','Карта и журнал',`data-id="${item.id}"`),manager&&['planned','assigned'].includes(item.status)&&menuItem('trip-auto','reset','Сбросить весь выезд…',`data-id="${item.id}"`,true)]);}
  const groups=data().groups.filter(g=>g.order_id===item.id),tripIds=new Set(data().links.filter(l=>l.order_id===item.id).map(l=>l.trip_id)),manager=plannerCanManage(item,actor()),member=uniquePeople(item).includes(actor().id),next=nextOrderStates(item.status,manager),request=record('request',item.job_id);
  // Шапка о выбранном бруске, если панель открыта с графика; иначе — о задании целиком.
  const sel=state.selection,group=sel?.source_key?groups.find(g=>g.source_key===sel.source_key):null,part=group?.parts.find(p=>p.id===sel.part_id),bar=part?plannerBarSummary(group,part,data(),{hint:barHint(group,part,sel.person)}):null,trips=data().trips.filter(t=>tripIds.has(t.id)),period=`${short(item.date_from)}–${short(item.date_to)}`,parts=groups.reduce((n,g)=>n+g.parts.length,0);
  return entityHeadHTML({icon:'tasks',kicker:orderLabel(item),status:statusHTML(item),title:item.title||'Задание',when:bar?.when||(item.date_from?'Период задания: '+period:''),who:bar?.who||'',badges:bar?.badges||[],link:openLink('order',item.id,'Открыть задание')})
   +conflictsHTML(item,groups,'order')
   +entityFactsHTML([bar&&item.date_from&&{label:'Период задания',value:period},request?.due_date&&{label:'SLA заявки',value:short(request.due_date)},request?.clients?.name&&{label:'Объект',value:request.clients.name},item.work_mode&&{label:'Режим',value:modesLabel(item.work_mode)},
    request&&{label:'Заявка',value:jobCode(request),target:{pw:'entity',kind:'request',id:request.id}},
    ...trips.map(t=>({label:'Выезд',value:`${plannerTripTitle(t)} · ${short(t.date_from)}–${short(t.date_to||t.date_from)}`,target:{pw:'entity',kind:'trip',id:t.id}})),!trips.length&&{label:'Выезд',value:'Без выезда'}])
   +(item.instructions?`<h3 class="entity-section-title">Указания</h3><p class="pw-entity-note">${esc(item.instructions)}</p>`:'')
   +`<h3 class="entity-section-title">Команда задания</h3>${crewAvatars(uniquePeople(item))}<h3 class="entity-section-title">${parts>1?'Все интервалы · '+parts:'Интервал работы'}</h3>${entityIntervalsHTML(groups,data(),sel)}`
   +orderActions(item,member||manager,next,manager);
 }
 // Conflicts of a task or trip with the actions that resolve them in place.
 function conflictsHTML(entity,groups,kind){
  const scheduler=actor().role==='admin',seen=new Set(),order=entity.job_id!==undefined||entity.kind==='event'?entity:null;
  return groups.flatMap(group=>plannerGroupConflicts(group,data()).map(conflict=>({group,conflict}))).filter(({conflict})=>!seen.has(conflict.key)&&seen.add(conflict.key)).map(({group,conflict})=>{
   const owner=record('order',group.order_id),manager=owner&&plannerCanManage(owner,actor()),link=conflict.entity?`<button type="button" class="btn" data-pw="${conflict.type==='crew'?'full':'entity'}" data-kind="${conflict.entity.kind}" data-id="${conflict.entity.id}">${conflict.entity.kind==='trip'?(conflict.type==='crew'?'Изменить экипаж выезда →':'Открыть выезд →'):conflict.entity.kind==='event'?'Открыть событие →':'Открыть задание →'}</button>`:'';
   const actions=conflict.type==='overflow'?`${scheduler?`<button type="button" class="btn" data-pw="conflict-overtime" data-key="${esc(group.source_key)}">Одобрить сверхурочные · +${plannerHoursLabel(conflict.hours)} ч на ${short(conflict.date)}</button>`:''}${manager?`<button type="button" class="btn" data-pw="conflict-deadline" data-id="${group.order_id}" data-date="${conflict.until}">Перенести срок на ${short(conflict.until)}</button>`:''}`
    :conflict.type==='order'&&group.trip_id?`<button type="button" class="btn" data-pw="full" data-kind="trip" data-id="${group.trip_id}">Изменить порядок в выезде →</button>`
    :conflict.type==='route'?`<button type="button" class="btn" data-pw="full" data-kind="trip" data-id="${group.trip_id}">Пересчитать маршрут в выезде →</button>`
    :scheduler&&conflict.slot?`<button type="button" class="btn" data-pw="overtime-approve" data-key="${esc(group.source_key)}" data-person="${conflict.person}" data-date="${conflict.date}">Согласовать сверхурочно · ${short(conflict.date)}</button>`
    :conflict.type==='closed'&&scheduler?`<button type="button" class="btn" data-pw="overtime-picker" data-key="${esc(group.source_key)}" data-person="${conflict.person}" data-date="${conflict.date}">Назначить сверхурочно · ${short(conflict.date)}</button>`
    :link;
   const subject=order?'':`<small>${esc(group.kind==='road'?'Дорога':record('order',group.order_id)?.title||'Задание')}</small>`;
   return `<section class="pw-conflict" data-conflict="${conflict.type}" role="alert"><strong>${esc(conflict.label)}</strong>${subject}<p>${esc(conflict.detail)}</p>${actions?`<div class="pw-conflict-actions">${actions}</div>`:''}</section>`;
  }).join('')+dataNotesHTML(entity,groups,kind);
 }
 // Неполные данные (п. 1–2 плана): не конфликт графика — жёлтая плашка, role="status", и куда идти исправлять.
 function dataNotesHTML(entity,groups,kind){
  const note=(type,title,text,action)=>`<section class="pw-conflict" data-tone="warning" data-conflict="${type}" role="status"><strong>${esc(title)}</strong><p>${esc(text)}</p><div class="pw-conflict-actions">${action}</div></section>`;
  const go=(kind,id,label)=>`<button type="button" class="btn" data-pw="full" data-kind="${kind}" data-id="${id}">${label} →</button>`;
  if(!kind)return '';const isTrip=kind==='trip',notes=[];
  const names=ids=>ids.map(id=>plannerPersonName(data(),id)).join(', ');
  if(isTrip&&!uniquePeople(entity).length&&entity.status!=='cancelled'){
   const team=[...new Set(groups.filter(g=>g.crew_missing).flatMap(g=>g.people||[]))];
   notes.push(note('crew-missing','Экипаж выезда не назначен',team.length?`У выезда нет ведущего и инженеров. График построен по команде его заданий: ${names(team)}.`:'У выезда нет ведущего и инженеров, а у его заданий нет команды, поэтому в графике его нет.',go('trip',entity.id,'Назначить экипаж')));
  }
  if(!isTrip)for(const id of new Set(groups.filter(g=>g.crew_missing&&g.trip_id).map(g=>g.trip_id)))
   notes.push(note('crew-missing','Выезд без экипажа',`У ${plannerTripTitle(record('trip',id)).replace('Выезд','выезда')} нет ведущего и инженеров. Задание стоит в графике по своей команде.`,go('trip',id,'Назначить экипаж выезда')));
  const off=groups.filter(g=>g.off_route&&g.trip_id);
  for(const id of new Set(off.map(g=>g.trip_id))){
   const tasks=off.filter(g=>g.trip_id===id).map(g=>orderCode(record('order',g.order_id),g.order_id)),where=plannerTripTitle(record('trip',id)).replace('Выезд','выезда');
   notes.push(note('off-route',isTrip?`${tasks.length>1?'Задания':'Задание'} ${tasks.join(', ')} не на маршруте`:'Задание не на маршруте выезда',`Точки объекта нет в маршруте ${where}: объект сдвинули или маршрут собран без него. В графике работа стоит в конце выезда, перед обратной дорогой.`,go('trip',id,'Пересчитать маршрут в выезде')));
  }
  const over=!isTrip&&plannerResultMissing(entity,data());
  if(over)notes.push(note('result-missing','Результат не внесён',`${plannerTripTitle(over)} ${over.status==='done'?'выполнен':'завершён'} ${short(over.date_to||over.date_from)}, а задание всё ещё «${ORDER_STATUS[entity.status]}». Внесите результат или закройте задание.`,go('order',entity.id,'Внести результат')));
  return notes.join('');
 }
 async function approveOvertime(key){
  const group=data().groups.find(g=>g.source_key===key),conflict=group&&plannerGroupConflicts(group,data()).find(c=>c.type==='overflow');if(!conflict)return;
  const unavailable=group.people.find(id=>!dayWindow(id,conflict.date,data().settings)||data().settings.staffDay[id+'|'+conflict.date]?.absence);
  if(unavailable)return calendar.picker(unavailable,conflict.date,key);
  const changes=plannerOvertimeChanges(group,conflict,data(),dayWindow),blocked=changes.find(c=>c.issue);if(blocked)throw Error(blocked.issue);
  const names=changes.map(c=>plannerPersonName(data(),c.person)).join(', ');
  if(!await ctx.confirm(`${short(conflict.date)}: ${names}. Рабочий день продлится до ${plannerClock(changes[0].end+changes[0].tolerance)} — ${plannerHoursLabel(changes[0].tolerance)} ч сверхурочных. Часы других инженеров не меняются.`,{title:'Одобрить сверхурочные?',okText:'Одобрить'}))return;
  workWindowSaving=true;paintSaveState();
  try{for(const change of changes)await ctx.saveWorkDay({person:change.person,date:change.date,start:change.start,end:change.end,tolerance:change.tolerance});await store.load({from:state.from,to:state.to});render();ctx.notify?.(`Сверхурочные на ${short(conflict.date)} одобрены`);}
  finally{workWindowSaving=false;paintSaveState();}
 }
 async function moveDeadline(id,date){
  const order=record('order',id);if(!order||!date)return;
  if(!await ctx.confirm(`Срок задания ${orderCode(order)} станет ${short(date)}. Изменение попадёт в историю задания.`,{title:'Перенести срок задания?',okText:'Перенести срок'}))return;
  await ctx.saveOrderDeadline(order,date);await refresh();ctx.notify?.(`Срок задания ${orderCode(order)} перенесён на ${short(date)}`);
 }
 // Card footer: one main action; the rest live behind «Другие действия».
 const menuItem=(action,icon,label,extra='',risky=false)=>`<button type="button" class="${risky?'pw-menu-risky':''}" data-pw="${action}" ${extra}><span class="pw-menu-icon">${plannerIcon(icon)}</span><span class="pw-menu-label">${label}</span></button>`;
 const openLink=(kind,id,label)=>`<button type="button" class="pw-open-link" data-pw="full" data-kind="${kind}" data-id="${id}">${label}${plannerIcon('open')}</button>`;
 function cardActions(primary,others){
  const items=others.filter(Boolean);if(!primary&&!items.length)return '';
  return `<div class="entity-actions pw-card-actions">${primary||''}${items.length?`<details class="pw-more"><summary class="btn pw-more-trigger" aria-label="Другие действия">${state.mobile?plannerIcon('more'):'Другие действия'+plannerIcon('down')}</summary><div class="pw-more-menu">${items.join('')}</div></details>`:''}</div>`;
 }
 function orderActions(item,allowed,next,manager){
  if(!allowed)return '';
  const resume=next.includes('in_progress')?`<button type="button" class="btn primary amber" data-pw="order-transition" data-id="${item.id}" data-status="in_progress">${item.status==='paused'?'Продолжить работу':'Начать работу'}</button>`:'';
  const result=['in_progress','paused','review'].includes(item.status)?`<button type="button" class="btn primary amber" data-pw="result" data-id="${item.id}">${item.status==='review'&&manager?'Проверить результат':'Внести результат'}</button>`:'';
  const primary=item.status==='paused'?resume:result||resume;
  const canComplete=manager&&next.includes('completed')&&!orderTransitionBlocker(item,'completed');
  const others=[
   canComplete&&menuItem('order-transition','check','Завершить задание',`data-id="${item.id}" data-status="completed"`),
   next.includes('paused')&&menuItem('order-transition','clock','Приостановить',`data-id="${item.id}" data-status="paused"`),
   item.status==='paused'&&result&&menuItem('result','edit',item.status==='review'&&manager?'Проверить результат':'Внести результат',`data-id="${item.id}"`)
  ];
  return cardActions(primary,others);
 }
 const statusHTML=o=>`<span class="entity-status" data-status="${({in_progress:'active',completed:'complete'})[o.status]||o.status}">${esc(ORDER_STATUS[o.status])}</span>`;
 // The report belongs to one admin and one statistics selection. Keep the actual
 // controls and conversation in memory across collapses, layout changes and drill-downs.
 let analysis=null;
 function analysisScope(){
  return JSON.stringify([actor().id,actor().role,ctx.project?.(),state.from,state.to,
   [...state.people].sort(),state.status,state.workMode,state.warranty,state.durationMin,state.durationMax]);
 }
 function showAnalysis(restart,options={}){
  if(!analysis||restart){
   if(!state.warrantyKm?.data&&!state.warrantyKm?.error)return notify('Загружаются круги выездов. Повторите через несколько секунд.');
   const totals=statsView.totals;
   if(!totals.limited&&finance?.root.querySelector('.pf-host[aria-busy="true"]'))return notify('Загружаются финансы периода. Повторите через несколько секунд.');
   const fin=totals.limited||!totals.teamSize?null:finance?.tree.period();
   const money=financialTotals(fin,ctx.currency?.()||'грн');
   const session={scope:analysisScope(),root:document.createElement('section'),top:0};
   analysis=session;
   openAnalysis(session.root,ctx.db(),{...totals,finance:money},money?analysisDrivers(fin):[],
    row=>{state.statsScroll=q('.pw-statistics').scrollTop;ctx.openStatisticsSource(row.trip?'trip':'order',row.id,{metric:0});},
    actor().id,fin,statsView.refs,()=>analysis===session,options).catch(()=>{
     session.root.textContent='Не удалось подготовить разбор. Попробуйте ещё раз.';
    });
  }
  state.contextOpen=true;state.contextKind='analysis';state.selection=null;
  paintContext();
  q('.pw-context-body').focus({preventScroll:true});
 }
 function paintAnalysis(panel,body){
  const session=analysis;
  q('.context-head',panel).innerHTML=`<button type="button" class="btn ghost" data-pw="overview">← Обзор</button>
   <h2 id="pw-context-title">ИИ-разбор</h2>
   <button type="button" class="btn icon ghost" data-pw="context-close" aria-label="Свернуть ИИ-разбор">${plannerIcon('close')}</button>`;
  panel.setAttribute('aria-labelledby','pw-context-title');panel.removeAttribute('aria-label');
  if(body.firstElementChild!==session.root){
   body.replaceChildren(session.root);
   body.tabIndex=0;
   body.onscroll=()=>{if(!panel.hidden&&body.isConnected)session.top=body.scrollTop;};
  }
  body.scrollTop=session.top;
 }
 function paintContext(){
  const panel=q('.pw-context');if(!panel)return;
  if(analysis&&analysis.scope!==analysisScope())analysis=null;
  if(state.contextKind==='analysis'&&(!analysis||state.mode!=='stats')){
   state.contextKind='overview';state.contextOpen=false;
  }
  const showing=state.contextOpen&&state.contextKind==='analysis';
  const body=q('.pw-context-body',panel);
  if(panel.classList.contains('pw-analysis')&&!showing){
   body.onscroll=null;body.removeAttribute('tabindex');body.replaceChildren();
   panel.classList.remove('pw-expanded');panel.style.removeProperty('--sheet-height');
  }
  panel.classList.toggle('pw-analysis',showing);
  panel.hidden=!state.contextOpen||!!dialog?.open;dockPanels();paintMyDay();qa('.pw-week-fact-summary').forEach(el=>el.setAttribute('aria-expanded',String(!panel.hidden&&state.contextKind==='fact'&&!!state.selection?.fact_day&&state.selection.person===el.dataset.person&&state.selection.trip_id===el.dataset.trip&&state.selection.date===el.dataset.date)));
  qa('[data-pw=overview]').forEach(b=>b.setAttribute('aria-expanded',String(!panel.hidden&&state.contextKind==='overview')));
  q('.pw-statistics [data-pw=stats-ai]')?.setAttribute('aria-expanded',String(showing&&!panel.hidden));
  q('.pw-body').classList.toggle('pw-split-analysis',showing&&!panel.hidden);
  if(showing)return paintAnalysis(panel,body);
  if(state.contextOpen){body.innerHTML=contextHTML();if(state.contextKind==='overview'){q('.context-head').innerHTML=`<div class="pw-head-title"><h2 id="pw-context-title">Рабочий обзор</h2><small class="pw-head-sub">${esc(overviewSubtitle())}</small></div><button type="button" class="btn icon ghost" data-pw="refresh" aria-label="Обновить данные">${plannerIcon('refresh')}</button><button type="button" class="btn icon ghost" data-pw="context-close" aria-label="Свернуть рабочий обзор">${plannerIcon('close')}</button>`;body.querySelector('h2')?.remove();if(state.mobile&&!panel.style.getPropertyValue('--sheet-height'))panel.style.setProperty('--sheet-height','min(640px,calc(100% - 140px))');}else q('.context-head').innerHTML='<button type="button" class="btn ghost" data-pw="overview">← Обзор</button><button type="button" class="btn icon ghost" data-pw="context-close" aria-label="Закрыть детали">'+plannerIcon('close')+'</button>';
   const title=q('h2,h3',panel);if(title){title.id='pw-context-title';panel.setAttribute('aria-labelledby',title.id);panel.removeAttribute('aria-label');}
  }
 }
 // Desktop panels (overview, cards, filters) are docked beside the grid: the grid narrows instead of being covered.
 function dockPanels(){
  const root=host();if(!root||!q('.pw-calendar'))return;
  const docked=!state.mobile&&(!q('.pw-context')?.hidden||!!q('.pw-body>.pw-dialog[data-floating=true]:not(.pw-workday-dialog):not(.pw-event-dialog)'));
  if(root.dataset.docked===String(docked))return;root.dataset.docked=String(docked);
  sizeCalendarColumns();paintCrewHours();positionFloating();
 }
 function validationError(message,fields=[]){const error=new Error(message);error.fields=fields;return error;}
 function clearDialogError(node){q('.pw-form-error',node).textContent='';qa('[aria-invalid=true]',node).forEach(el=>{el.removeAttribute('aria-invalid');const ids=(el.getAttribute('aria-describedby')||'').split(' ').filter(id=>id&&id!=='pw-dialog-error');if(ids.length)el.setAttribute('aria-describedby',ids.join(' '));else el.removeAttribute('aria-describedby');});}
 function showDialogError(node,error){
  const message=q('.pw-form-error',node);message.textContent=error.message||String(error);for(const name of error.fields||[])for(const el of qa('[name="'+name+'"]',node)){el.setAttribute('aria-invalid','true');el.setAttribute('aria-describedby',[...(el.getAttribute('aria-describedby')||'').split(' ').filter(Boolean),'pw-dialog-error'].filter((id,i,a)=>a.indexOf(id)===i).join(' '));}
  const field=q('[aria-invalid=true]',node);if(field){for(let parent=field.parentElement;parent&&parent!==node;parent=parent.parentElement)if(parent.tagName==='DETAILS')parent.open=true;field.focus();}else message.scrollIntoView?.({block:'nearest'});positionWorkDayDialog();
 }

 // Финансы периода — общая таблица план-факта. Её состояние и подгрузка
 // живут в собственном узле: перерисовка статистики только переносит его.
 // Новый период, команда или обновление графика загружают данные заново.
 let finance=null;
 function dropFinance(){finance?.tree.destroy();finance=null;}
 function financeRoot(people){
  if(actor().role!=='admin'||typeof ctx.db!=='function'){dropFinance();return null;}
  const key=[state.from,state.to,[...people].sort().join(',')].join('|');
  if(finance&&finance.key===key&&state.financeKey===key)return finance.root;
  dropFinance();
  const root=document.createElement('div');root.className='fin-pf stat-pf';
  const tree=mountPeriodPlanFact({root,db:ctx.db(),userId:actor().id,from:state.from,to:state.to,people,periodKey:key,currency:ctx.currency?.()||'грн',
   onOpenTask:(id,focus)=>ctx.openStatisticsSource('order',id,{fromTrip:focus?.fromTrip}),
   onOpenTrip:(id,focus)=>ctx.openStatisticsSource('trip',id,{fromTask:focus?.fromTask}),
   onOpenGps:id=>ctx.openJournal?.(id)});
  finance={key,root,tree};state.financeKey=key;void tree.load();
  return root;
 }
 // Километры по гарантии в блоке 01: доля машины по кругам с флагом гарантии.
 // Флаг живёт в плане выезда (fin_trip_view), читаем его один раз на набор выездов.
 function loadWarrantyKm(tripIds){
  // План выезда читают только админ и инженер (fin_trip_view).
  if(typeof ctx.db!=='function'||!['admin','engineer'].includes(actor().role)){state.warrantyKm=null;return;}
  const ids=[...new Set(tripIds)].filter(Boolean).sort(),key=ids.join(',');
  if(state.warrantyKm?.key===key)return;
  const entry={key,data:null,error:false};state.warrantyKm=entry;
  if(!ids.length){entry.data=new Map();return;}
  Promise.all(ids.map(id=>Promise.resolve(ctx.db().rpc('fin_trip_view',{p_trip_id:id})).then(r=>[id,r],e=>[id,{error:e}]))).then(rows=>{
   if(state?.warrantyKm!==entry)return;
   const data=new Map();
   for(const [id,r] of rows){
    if(r?.error||!r?.data){entry.error=true;continue;}
    const circles=(r.data.circles||[]).filter(c=>c.state!=='cancelled'),war=circles.filter(c=>c.warranty);
    data.set(id,{share:war.reduce((a,c)=>a+(Number(c.share_km_pct)||0),0)/100,circles:war.length?'гарантия: '+war.length+' из '+circles.length+' кругов':''});
   }
   entry.data=data;paintWork();
  });
 }
 // Дозагрузка гарантии меняет только блок 01: остальную статистику и финансовое дерево не трогаем,
 // чтобы не сбросить то, что пользователь уже раскрывает.
 function paintWork(){
  const node=q('.pw-statistics'),old=node&&q('.stat-work',node);
  if(!old||!statsView||!data()||state.mode!=='stats')return paintStats(true);
  const {summary,people,workRows}=statsView,tpl=document.createElement('template');
  tpl.innerHTML=plannerStatisticsHTML(data(),state,actor(),summary,people,workRows,(totals,refs)=>{statsView.totals=totals;statsView.refs=refs;});
  const next=tpl.content.querySelector('.stat-work');if(!next)return;
  const active=old.contains(document.activeElement)?document.activeElement.dataset.key:null;
  unmountCharts?.();
  old.replaceWith(next);
  unmountCharts=mountStatCharts(q('.pg-bullets',next));
  if(active)q('[data-key="'+window.CSS.escape(active)+'"]',next)?.focus({preventScroll:true});
 }
 function statsRows(){return plannerStatsRows(actor().role==='engineer'?rows().filter(r=>r.person===actor().id):rows(),state);}
 let statsView,unmountCharts;
 function paintStats(reuse=false){
  const node=q('.pw-statistics');if(!node||!data()||state.mode!=='stats')return;
  if(!reuse||!statsView){
   const people=actor().role==='engineer'?[actor().id]:plannerPeople(data(),state,actor()).map(p=>p.id),workRows=statsRows();
   statsView={people,workRows,summary:plannerStatistics(data(),state,people,workRows)};
   // Выезды блока 01 и выезды, чья дорога попала в загрузку периода.
   const sm=statsView.summary;
   loadWarrantyKm([...sm.metrics.sources.trips.map(t=>t.id),...workRows.filter(r=>r.kind==='road').map(r=>r.trip_id),...sm.road.daily.map(e=>e.tripId)]);
  }
  const {summary,people,workRows}=statsView;
  unmountCharts?.();
  node.innerHTML=plannerStatisticsHTML(data(),state,actor(),summary,people,workRows,(totals,refs)=>{statsView.totals=totals;statsView.refs=refs;});
  unmountCharts=mountStatCharts(q('.pg-bullets',node));
  const slot=q('[data-stat-finance]',node),root=slot&&financeRoot(people);
  if(root)slot.replaceWith(root);
 }
 function toggleStats(button){
  const {pw,key,metric,value}=button.dataset,container=q('.pw-statistics'),top=container.scrollTop;
  if(pw==='stats-table')state.statsTableHidden=!state.statsTableHidden;
  else if(pw==='stats-war-order'){state.statsWarFirst=button.dataset.value==='war';persist();}
  else if(pw==='stats-chrono'){state.statsWeeks=button.dataset.value==='weeks';persist();}
  else if(pw==='stats-branch')state.statsBranches=setBranch(state.statsBranches,key);
  else if(pw==='stats-bulk'){if(value==='all')state.statsTableHidden=false;state.statsBranches=branchState(value==='all');finance?.tree.act(value==='all'?'all':'reset');}
  else state.statsMetric=Number(metric);
  paintStats(true);
  const selector=pw==='stats-table'?'':['stats-war-order','stats-chrono'].includes(pw)?'[data-value="'+button.dataset.value+'"]':key?'[data-key="'+window.CSS.escape(key)+'"]':value?'[data-value="'+value+'"]':'[data-metric="'+metric+'"]';
  container.scrollTop=pw==='stats-bulk'?0:top;
  q('[data-pw="'+pw+'"]'+selector,container)?.focus({preventScroll:true});
 }
 function createDialog(title,body,onSubmit,submitLabel='Применить',options={}){
  if(dialog){const old=dialog;old.close();old.remove();}const current=document.createElement('dialog');dialog=current;current.className='pw-dialog'+(options.workday?' pw-workday-dialog':'')+(options.event?' pw-event-dialog':'');current.id='pw-dialog';current.setAttribute('aria-labelledby','pw-dialog-title');current.innerHTML=`<form id="pw-dialog-form"><button type="button" class="sheet-handle" data-pw="dialog-expand" aria-label="Развернуть панель"></button><header class="dialog-head">${options.subtitle!=null?`<div class="pw-head-title"><h2 id="pw-dialog-title">${esc(title)}</h2><small class="pw-head-sub">${options.subtitle}</small></div>`:`<h2 id="pw-dialog-title">${esc(title)}</h2>`}<button type="button" class="btn icon ghost" data-pw-dialog-close aria-label="Закрыть">${plannerIcon('close')}</button></header><div class="pw-dialog-body dialog-scroll">${body}<p class="pw-form-status" role="status" hidden></p><p id="pw-dialog-error" class="pw-form-error" role="alert"></p></div><footer class="dialog-foot"><button type="button" class="btn ghost" data-pw-dialog-close>${onSubmit?'Отмена':'Закрыть'}</button>${onSubmit?`<button type="submit" class="btn primary amber">${submitLabel}</button>`:''}</footer></form>`;q('.app').append(current);
  const guard=protectNativeForm(current,{trigger:document.activeElement,isBusy:()=>current.dataset.busy==='true'||!!options.workday&&workWindowSaving,confirmDiscard:()=>!onSubmit||ctx.confirm('Сбросить несохранённые изменения?',{title:'Изменения не применены',okText:'Сбросить',cancelText:'Продолжить редактирование'})});current.requestDiscard=guard.requestClose;qa('[data-pw-dialog-close]',current).forEach(b=>b.onclick=()=>guard.requestClose());
  current.addEventListener('close',()=>{if(dialog===current)dialog=null;current.remove();qa('[data-pw=filters]').forEach(b=>b.setAttribute('aria-expanded',String(!!dialog?.open&&dialog.id==='pw-filter-panel')));paintContext();});
  const form=q('form',current);let disabled=new Map(),label='',minWidth='',accessibleLabel=null;
  const busy=value=>{current.dataset.busy=String(value);current.setAttribute('aria-busy',String(value));form.setAttribute('aria-busy',String(value));const submit=q('[type=submit]',current),status=q('.pw-form-status',current);status.hidden=!value;status.textContent=value?(options.workday?'Сохраняются рабочие часы…':'Применяются изменения…'):'';
   if(value){disabled=new Map(qa('button,input,select,textarea',current).map(el=>[el,el.disabled]));disabled.forEach((_,el)=>el.disabled=true);if(submit){label=submit.textContent;minWidth=submit.style.minWidth;accessibleLabel=submit.getAttribute('aria-label');submit.style.minWidth=submit.getBoundingClientRect().width+'px';submit.setAttribute('aria-label',label);submit.innerHTML='<span class="pw-busy-spinner" aria-hidden="true"></span>'+(options.workday?'Сохраняется…':'Применяется…');}}
   else{disabled.forEach((value,el)=>el.disabled=value);disabled.clear();if(submit){submit.textContent=label;submit.style.minWidth=minWidth;if(accessibleLabel==null)submit.removeAttribute('aria-label');else submit.setAttribute('aria-label',accessibleLabel);}}positionWorkDayDialog();
  };
  if(onSubmit)form.addEventListener('submit',async event=>{event.preventDefault();if(current.dataset.busy==='true')return;const values=new window.FormData(form);clearDialogError(current);busy(true);let failure;try{await onSubmit(values,current);current.close();}catch(error){failure=error;}finally{busy(false);}if(failure&&current.isConnected)showDialogError(current,failure);});
  form.addEventListener('input',()=>{if(current.dataset.busy!=='true')clearDialogError(current);});
  if((title==='Фильтры'||options.workday||options.event)&&!state.mobile){q('.pw-body').append(current);current.dataset.floating='true';current.show();}else{if(state.mobile){current.dataset.mobile='true';const header=q('header',current);if(onSubmit&&!options.workday&&!options.event&&!options.footerActions&&title!=='Фильтры'){const cancel=q('[data-pw-dialog-close]',header);cancel.textContent='Отмена';cancel.className='btn ghost dialog-leading';header.prepend(cancel);const submit=q('[type=submit]',current);submit.className='btn text';header.append(submit);}}current.showModal();}paintContext();return current;
 }

 const tasksLabel=n=>plural(n,['задание','задания','заданий']);
 const engineerIds=()=>data().profiles.filter(p=>p.role==='engineer'&&p.active!==false).map(p=>p.id);
 // Черновик фильтров из формы. Применяется только кнопкой «Показать N заданий».
 function filterDraft(form){
  const draft={...state,status:form.get('status')||'',workMode:form.get('workMode')||'',warranty:form.get('warranty')||'any'};
  if(actor().role==='engineer')draft.colleagues=form.has('colleagues');else draft.people=form.getAll('person');
  const preset=form.get('duration')||'any';
  if(preset==='custom')for(const key of ['durationMin','durationMax']){const value=form.get(key);draft[key]=value==null||value===''?null:Number(value);}
  else{const range=PLANNER_DURATIONS.find(([key])=>key===preset)||PLANNER_DURATIONS[0];draft.durationMin=range[2];draft.durationMax=range[3];}
  return draft;
 }
 // Все условия видны сразу, без аккордеонов: чипы — один выбор, карточки людей — несколько.
 function filtersDialog(){
  const engineers=data().profiles.filter(p=>p.role==='engineer'&&p.active!==false),engineer=actor().role==='engineer',preset=plannerDurationPreset(state);
  const choice=(name,value,label,checked)=>`<label class="pw-choice"><input type="radio" name="${name}" value="${esc(value)}" ${checked?'checked':''}><span>${esc(label)}</span></label>`;
  const field=(key,title,hint,options,extra='')=>`<fieldset class="pw-filter-field" data-field="${key}"><legend><span>${title}</span>${hint?`<small>${hint}</small>`:''}</legend><div class="pw-choices">${options}</div>${extra}</fieldset>`;
  const statuses=[['','Все'],...['assigned','in_progress','paused','review','completed'].map(key=>[key,ORDER_STATUS[key]])];
  if(state.status&&!statuses.some(([key])=>key===state.status))statuses.push([state.status,ORDER_STATUS[state.status]||state.status]);
  const initials=name=>String(name||'').split(/\s+/).filter(Boolean).slice(0,2).map(word=>word[0]).join('').toUpperCase();
  const team=engineer?`<label class="pw-check check"><input type="checkbox" name="colleagues" ${state.colleagues?'checked':''}>Показать коллег по совместной работе</label>`
   :`<div class="pw-filter-field" role="group" aria-labelledby="pw-people-title" data-field="people" data-pw-people><div class="pw-filter-field-head"><span id="pw-people-title">Команда</span><small><span data-pw-people-count></span> · <button type="button" class="pw-link" data-pw="people-all">все</button> · <button type="button" class="pw-link" data-pw="people-none">никого</button></small></div><label class="pw-search">${plannerIcon('search')}<input type="search" data-pw-person-search placeholder="Найти инженера" aria-label="Найти инженера"></label><div class="pw-people">${engineers.map(p=>`<label class="pw-person"><input type="checkbox" name="person" value="${esc(p.id)}" ${state.people.includes(p.id)?'checked':''}><span class="pw-person-avatar" aria-hidden="true">${esc(initials(p.full_name))}</span><span class="pw-person-name">${esc(p.full_name)}</span><span class="pw-person-check" aria-hidden="true">${plannerIcon('check')}</span></label>`).join('')}</div></div>`;
  const custom=`<div class="pw-duration-custom" data-pw-duration-custom ${preset==='custom'?'':'hidden'}><label class="field">От, ч<input type="number" name="durationMin" min="0" step="any" value="${state.durationMin??''}" placeholder="Без ограничения"></label><label class="field">До, ч<input type="number" name="durationMax" min="0" step="any" value="${state.durationMax??''}" placeholder="Без ограничения"></label></div>`;
  const content=`<p class="pw-filter-intro">Совпадают все условия</p>${team}${field('status','Статус задания','один на выбор',statuses.map(([key,label])=>choice('status',key,label,(state.status||'')===key)).join(''))}${field('workMode','Способ выполнения','',[['','Все'],...Object.entries(PLANNER_WORK_MODES)].map(([key,label])=>choice('workMode',key,label,(state.workMode||'')===key)).join(''))}${field('warranty','Гарантия','',[['any','Любая'],['yes','Гарантия'],['no','Без гарантии']].map(([key,label])=>choice('warranty',key,label,(state.warranty||'any')===key)).join(''))}${field('duration','Длительность работы','плановое время, без дороги',[...PLANNER_DURATIONS.map(([key,label])=>choice('duration',key,label,preset===key)),choice('duration','custom','Своя…',preset==='custom')].join(''),custom)}`;
  const subtitle=state.mobile?'<span data-pw-filter-conditions></span> · <span data-pw-filter-preview></span>':`График и статистика · ${short(state.from)}–${short(state.to)}`;
  const panel=createDialog('Фильтры',content,async form=>{
   const draft=filterDraft(form),custom=form.get('duration')==='custom';
   if(custom){
    for(const key of ['durationMin','durationMax'])if(draft[key]!=null&&!Number.isFinite(draft[key]))throw validationError('Введите число.',[key]);
    if(draft.durationMin<0||draft.durationMax<0)throw validationError('Длительность не может быть отрицательной.',['durationMin','durationMax']);
    if(draft.durationMin!=null&&draft.durationMax!=null&&draft.durationMin>draft.durationMax)throw validationError('Длительность «До» должна быть не меньше «От».',['durationMin','durationMax']);
   }
   if(!engineer&&!draft.people.length)throw Error('Выберите хотя бы одного инженера.');
   Object.assign(state,{status:draft.status,workMode:draft.workMode,warranty:draft.warranty,durationMin:draft.durationMin,durationMax:draft.durationMax});
   if(engineer)state.colleagues=draft.colleagues;else state.people=draft.people;
   render();
  },'Показать',{subtitle});
  panel.id='pw-filter-panel';qa('[data-pw=filters]').forEach(b=>b.setAttribute('aria-expanded','true'));
  const foot=q('.dialog-foot',panel);foot.querySelector('[data-pw-dialog-close]')?.remove();foot.insertAdjacentHTML('beforeend','<button type="button" class="btn" data-pw="draft-reset">Сбросить</button>');
  panel.addEventListener('input',()=>filterPreview(panel));panel.addEventListener('change',()=>filterPreview(panel));filterPreview(panel);
 }
 // Кнопка показывает результат черновика; сводки считаются по тем же правилам, что и строка чипов.
 function filterPreview(panel){
  if(!panel)return;const form=new window.FormData(q('form',panel)),draft=filterDraft(form),engineer=actor().role==='engineer';
  const none=!engineer&&!draft.people.length,count=none?0:new Set(plannerFilter(data(),{...draft,people:plannerPeople(data(),draft,actor()).map(p=>p.id)},actor()).map(r=>r.order_id).filter(Boolean)).size;
  qa('[type=submit]',panel).forEach(b=>b.textContent='Показать '+tasksLabel(count));
  const preview=q('[data-pw-filter-preview]',panel);if(preview)preview.textContent=tasksLabel(count);
  const conditions=q('[data-pw-filter-conditions]',panel),n=plannerFilterChips(data(),draft,actor()).length;if(conditions)conditions.textContent=n?plural(n,['условие','условия','условий']):'Без условий';
  const people=q('[data-pw-people-count]',panel),total=qa('[name=person]',panel).length;if(people)people.textContent=`${form.getAll('person').length} из ${total} ${total%10===1&&total%100!==11?'инженера':'инженеров'}`;
  const custom=q('[data-pw-duration-custom]',panel);if(custom)custom.hidden=form.get('duration')!=='custom';
 }
 // «Вид» графика: меню у кнопки, настройки применяются сразу и не попадают в фильтры.
 // В листе телефона график перерисовывается после закрытия: перерисовка под открытым
 // модальным листом вынула бы его из верхнего слоя.
 let viewPending=false;
 function viewMenu(open,focus=false){
  state.viewMenu=open;const toggle=q('[data-pw=view-menu]');
  q('#pw-view-menu')?.remove();if(open)toggle?.insertAdjacentHTML('afterend',plannerViewMenuHTML(state,actor()));
  toggle?.setAttribute('aria-expanded',String(open));if(focus)toggle?.focus({preventScroll:true});
 }
 function periodDialog(){createDialog('Период сводки',`<p class="hint">Весь диапазон доступен прокруткой. Масштаб не изменяет выбранные даты.</p><div class="fields"><label class="field">Начало<input type="date" name="from" value="${state.from}" required></label><label class="field">Конец<input type="date" name="to" value="${state.to}" required></label></div>`,async form=>{const from=form.get('from'),to=form.get('to');if(from>to||(Date.parse(to)-Date.parse(from))/86400000>366)throw Error('Выберите период не длиннее года.');await changePeriod(from,to,dialog);});}
 async function changePeriod(from,to,source=null){if(!await leave(source))return;state.from=from;state.to=to;state.collapsed=false;state.selection=null;state.contextOpen=false;persist();await refresh();q('.pw-calendar').scrollTop=0;}
 function partMenu(){state.partMenu=!state.partMenu;paintFloating();}
 // «↶ Отменить» и Ctrl + Z; Ctrl + Shift + Z возвращает отменённое изменение события.
 async function undo(){const reason=ctx.plannerReason?await ctx.plannerReason(store.undoGroups,data(),'Отмена изменения графика'):'Отмена изменения графика';if(reason==null)return;await store.undoLast(reason);saveNote={text:'Изменение отменено',at:Date.now()};render();}
 async function redo(){await store.redoLast('Повтор изменения графика');saveNote={text:'Изменение возвращено',at:Date.now()};render();}
 function partNeighbors(group,part){const chain=plannerPartChain(group,part.id),first=chain[0],end=first.offset+groupHours({parts:chain}),ids=new Set(chain.map(p=>p.id));const team=[...plannerPartPeople(group,part)].sort().join();return group.parts.filter(p=>!ids.has(p.id)&&(Math.abs(p.offset-end)<.00001||Math.abs(p.offset+p.end-p.start-first.offset)<.00001)&&[...plannerPartPeople(group,p)].sort().join()===team);}
 function partMenuHTML(group,part,issue){
  const item=(action,icon,label,hint='',extra='')=>`<button type="button" data-pw="${action}" ${extra}><span class="pw-menu-icon">${plannerIcon(icon)}</span><span class="pw-menu-label">${label}${hint?`<small>${hint}</small>`:''}</span></button>`;
  if(state.selecting)return `<div class="schedule-floating-menu">${item('edit-move','move',`Переместить выбранные (${selectionParts().length})`,'',!selectionParts().length?'disabled':'')}</div>`;
  const canReset=group.stale&&!store.editIssue({...group,stale:false});
  const edit=issue?`<p class="pw-menu-note">${esc(issue)}</p>${canReset?item('edit-auto','auto','Разместить автоматически'):''}`:`<div class="pw-menu-group" role="group" aria-label="Изменить"><span class="pw-menu-caption">Изменить</span>${''/* «Переместить» is always in the selection row; «Разделить» there on desktop. */}${state.mobile?item('edit-split','split','Разделить','Линия разреза, шаг 15 минут',part.end-part.start<.5?'disabled':''):''}${item('selection-start','multi','Выбрать несколько брусков')}${partNeighbors(group,part).length?item('edit-join','join','Сцепить с соседней частью'):''}${group.manual?item('edit-auto','auto','Разместить автоматически'):''}</div>`;
  const trip=record('trip',group.trip_id),who=state.selection?.person,team=plannerPartPeople(group,part),first=id=>plannerPersonName(data(),id).split(/\s+/)[0];
  // Передать эту часть (этап 3б): только участнику команды задания; у дороги — нет, её едут все.
  const pass=!issue&&group.kind==='work'&&group.people.length>1&&team.includes(who)?group.people.filter(id=>id!==who):[],own=!issue&&group.kind==='work'&&team.length<group.people.length;
  const crew=pass.length||own?`<div class="pw-menu-group" role="group" aria-label="Передать эту часть"><span class="pw-menu-caption">Передать эту часть</span>${pass.map(id=>item('part-transfer','users',esc(plannerPersonName(data(),id)),esc(first(who))+' освободится',`data-from="${esc(who)}" data-to="${esc(id)}"`)).join('')}${own?item('part-crew','users','Вернуть всей команде',esc(group.people.map(first).join(', '))):''}</div>`:'';
  return `<div class="schedule-floating-menu">${edit}${crew}<div class="pw-menu-group" role="group" aria-label="Перейти"><span class="pw-menu-caption">Перейти</span>${item('part-details','open',`Открыть ${group.kind==='road'?'выезд':'задание'}`)}${item('layout-history','history','История размещения')}</div>${group.trip_id?`<div class="pw-menu-group pw-menu-risky">${item('trip-auto','reset','Сбросить весь выезд…',`Ручные переносы выезда ${esc(tripCode(trip,group.trip_id))} вернутся к автоматике`,`data-id="${esc(group.trip_id)}"`)}</div>`:''}</div>`;
 }
 function openEditor(mode){state.partMenu=false;dialog?.close();const group=selectedGroup(),part=selectedPart();if(!group||!part)return;const issue=store.editIssue(group);if(issue)return notify(issue);editor={key:group.source_key,part:part.id,mode,date:part.date,start:part.start,cut:plannerSnap((part.start+part.end)/2),newId:crypto.randomUUID()};paintFloating();const node=document.createElement('form');node.className='pw-editor';node.innerHTML=`<header><strong>${mode==='split'?'Разделить брусок':state.selecting?'Переместить выбранные ('+selectionParts().length+')':'Переместить часть'}</strong><button type="button" class="btn icon ghost" data-pw="edit-cancel" aria-label="Отменить предпросмотр">×</button></header>${mode==='split'?`<label>Время разреза<input type="time" name="cut" step="900" min="${plannerClock(part.start+.25)}" max="${plannerClock(part.end-.25)}" value="${plannerClock(editor.cut)}" required></label>`:`<label>Дата<input type="date" name="date" value="${editor.date}" required></label><label>Начало<input type="time" name="start" step="900" value="${plannerClock(editor.start)}" required></label>`}<p class="pw-preview-note">${plannerPartPeople(group,part).length<group.people.length?'Часть изменится у тех, кто её делает.':'Совместная часть изменится у всей команды.'} Факт выезда сохранится.</p><p class="pw-form-error" role="alert"></p><footer><button type="button" class="btn ghost" data-pw="edit-cancel">Отмена</button><button type="submit" class="btn primary amber">Применить</button></footer>`;q('.pw-body').append(node);node.addEventListener('input',()=>{const field=name=>q('[name='+name+']',node)?.value;if(mode==='split')editor.cut=parseTime(field('cut'));else{editor.date=field('date');editor.start=parseTime(field('start'));}previewEditor();});node.addEventListener('submit',async e=>{e.preventDefault();try{await applyChanges(editorChanges(),mode==='split'?'Разделение участка':'Перенос части');}catch(error){q('.pw-form-error',node).textContent=error.message;}});previewEditor();positionFloating();}
 const parseTime=value=>{const [hour,minute]=String(value||'').split(':').map(Number);return hour+minute/60;};
 function editorGroup(){const group=data().groups.find(g=>g.source_key===editor?.key);return editor.mode==='split'?splitPlannerPart(group,editor.part,editor.cut,editor.newId):movePlannerPart(group,editor.part,editor.date,editor.start,data().settings);}
 function editorChanges(){const group=data().groups.find(g=>g.source_key===editor?.key);return editor.mode==='split'?[editorGroup()]:moveChanges(group,group.parts.find(p=>p.id===editor.part),editor.date,editor.start);}
 function cancelEditor(){editor=null;qa('.pw-editor,.pw-ghost,.pw-cut-line,.pw-nudge').forEach(n=>n.remove());delete host().dataset.nudge;qa('.pw-plan[data-state=origin]').forEach(n=>n.dataset.state='primary');paintSelection();}
 function previewEditor(){qa('.pw-ghost,.pw-cut-line').forEach(n=>n.remove());try{const changes=editorChanges(),change=changes.find(g=>g.source_key===editor.key),issue=plannerChangeIssue(changes,data(),actor());q('.pw-editor .pw-form-error').textContent=issue;if(editor.mode==='move'){const root=plannerPartChain(data().groups.find(g=>g.source_key===editor.key),editor.part)[0].id,parts=plannerPartChain(change,root);q('.pw-preview-note').textContent=(parts.length>1?'По рабочим дням: '+parts.map(p=>short(p.date)+' '+plannerClock(p.start)+'–'+plannerClock(p.end)).join(' → ')+'. ':'')+'Совместная часть изменится у всей команды. Факт выезда сохранится.';}drawGhosts(changes,!!issue);if(editor.mode==='split')drawCutLine();}catch(error){q('.pw-editor .pw-form-error').textContent=error.message;}}
 // Призрак переноса — на дорожках тех, кто будет делать часть; кто освобождается от неё — пунктир на прежнем месте (этап 3б).
 function ghostAt(date,person,p,cls,html){const lane=qa('.pw-day,.pw-week-col').filter(d=>d.dataset.date===date).flatMap(d=>qa('.pw-lane',d)).find(l=>l.dataset.person===person),day=lane?.closest('.pw-day,.pw-week-col');if(!lane)return;const scale=Number(day.dataset.scale||state.scale),ghost=document.createElement('div');ghost.className='pw-ghost'+cls;ghost.style.top=(p.start-Number(day.dataset.start))*scale+'px';ghost.style.height=(p.end-p.start)*scale+'px';ghost.innerHTML=html;lane.append(ghost);}
 function drawGhosts(changes,invalid=false){qa('.pw-ghost').forEach(n=>n.remove());for(const group of changes){const before=data().groups.find(g=>g.source_key===group.source_key);for(const p of group.parts){const old=before?.parts.find(x=>x.id===p.id),people=plannerPartPeople(group,p),was=old?plannerPartPeople(before,old):[],same=old&&old.date===p.date&&old.start===p.start&&old.end===p.end;
  for(const person of people)if(!same||!was.includes(person))ghostAt(p.date,person,p,invalid?' invalid':'',`${plannerClock(p.start)}–${plannerClock(p.end)}`);
  if(old)for(const person of was.filter(id=>!people.includes(id))){const card=qa('.pw-plan').find(c=>c.dataset.key===group.source_key&&c.dataset.part===old.id&&c.dataset.person===person);if(card){const mark=document.createElement('span');mark.className='pw-ghost leaving pw-ghost-on-card';mark.innerHTML='<span>Освободится</span>';card.append(mark);}else ghostAt(old.date,person,old,' leaving','<span>Освободится</span>');}}}}
 // Не из команды задания: часть туда не передаётся — красный призрак с подсказкой, при отпускании ничего не записывается.
 function drawRefusal(date,person,start,hours,text){qa('.pw-ghost').forEach(n=>n.remove());ghostAt(date,person,{start,end:start+Math.max(.75,hours)},' invalid refusal',`<span>${esc(text)}</span>`);}
 // Карточку перетащили на дорожку другого человека (этап 3б): часть передаётся внутри команды задания, вне команды — отказ.
 function laneTransfer(group,part,from,lane){
  const to=lane?.dataset.person;if(!to||to===from||group.kind!=='work'||state.selecting||!plannerPartPeople(group,part).includes(from))return null;
  if(!group.people.includes(to))return {to,refusal:`${plannerPersonName(data(),to)} не в команде задания ${orderCode(record('order',group.order_id),group.order_id)}. Добавить участника можно в самом задании.`,short:'Не в команде задания'};
  return {to,group:transferPlannerPart(group,part.id,from,to)};
 }
 async function applyChanges(changes,reason,options={}){
  if(!options.actions){
   const issue=store.issue(changes);if(issue)throw Error(issue);
   const actions=await calendar.confirmOvertime(changes);
   if(actions.length)options={...options,actions};
  }
  if(ctx.plannerReason){reason=await ctx.plannerReason(changes,data(),reason);if(reason==null)throw Error('Изменение отменено.');}const selectedOffset=selectedPart()?.offset;const min=changes.flatMap(g=>g.parts).map(p=>p.date).sort()[0],max=changes.flatMap(g=>g.parts).map(p=>p.date).sort().at(-1);if(store.state.offline&&(min<state.from||max>state.to))throw Error('Для переноса за пределы загруженного периода нужна связь.');const result=await store.save(changes,reason,options),actualParts=(result.receipt?.layouts||changes).flatMap(g=>g.parts),actualMin=actualParts.map(p=>p.date).sort()[0]||min,actualMax=actualParts.map(p=>p.date).sort().at(-1)||max;if(state.selection?.part_id){const changed=changes.find(g=>g.source_key===state.selection.source_key);if(changed&&!changed.parts.some(p=>p.id===state.selection.part_id))state.selection.part_id=changed.parts.find(p=>p.offset<=selectedOffset&&p.offset+p.end-p.start>selectedOffset-1e-7)?.id||changed.parts[0]?.id;}editor=null;state.multiParts=(state.multiParts||[]).map(p=>{const g=data().groups.find(g=>g.source_key===p.source_key);return g?.parts.some(x=>x.id===p.part_id)?p:null;}).filter(Boolean);// Серия событий (keepPeriod) период не растягивает: следующие события серии — за его пределами.
if(!options.keepPeriod){state.from=actualMin<state.from?actualMin:state.from;state.to=actualMax>state.to?actualMax:state.to;if(actualMin<data().period.from||actualMax>data().period.to)await store.load({from:state.from,to:state.to});}render();}
 async function autoTrip(id){const changes=resetPlannerTrip(data().groups,id);dialog?.close();if(!await ctx.confirm('Ручные переносы дороги и работ этого выезда вернутся к автоматическому размещению.',{title:'Сбросить весь выезд?',okText:'Сбросить выезд'}))return;await applyChanges(changes,'Возврат всего выезда к автоматическому размещению');}
 async function autoPlace(){const group=selectedGroup();if(!group)return;dialog?.close();if(!await ctx.confirm('Восстановить размещение по рабочему времени и маршруту?',{title:'Автоматическое размещение',okText:'Восстановить'}))return;await applyChanges([{...group,parts:clone(group.auto_parts),people:clone(group.auto_people),manual:false,stale:false}],'Возврат к автоматическому размещению');}
 function joinDialog(){const group=selectedGroup(),part=selectedPart(),neighbors=partNeighbors(group,part);createDialog('Сцепить части',`<label>Соседняя часть<select name="other">${neighbors.map(p=>`<option value="${esc(p.id)}">${short(p.date)} · ${plannerClock(p.start)}–${plannerClock(p.end)}</option>`).join('')}</select></label>`,async form=>{await applyChanges([joinPlannerParts(group,part.id,form.get('other'),data().settings)],'Сцепление частей');});}
 function sourceIndexHTML(){const kind=state.indexKind||'request',statusFilter=state.indexStatusFilter||'';const matchesStatus=item=>!statusFilter||item?.status===statusFilter;const list=kind==='order'?data().orders.filter(matchesStatus).map(orderLink).join(''):kind==='trip'?data().trips.filter(matchesStatus).map(tripLink).join(''):data().requests.filter(matchesStatus).map(requestLink).join('');const filterNote=statusFilter?`<p class="hint">Показаны только ожидающие решения. <button type="button" class="btn ghost sm" data-pw="index" data-kind="${kind}">Показать все</button></p>`:'';return `<h2>Связи в графике</h2><div class="entity-tabs" role="group" aria-label="Тип сущности">${[['request','Заявки'],['order','Задания'],['trip','Выезды']].map(([key,label])=>`<button type="button" data-pw="index" data-kind="${key}" aria-pressed="${key===kind}">${label}</button>`).join('')}</div>${filterNote}<input class="entity-search" type="search" data-pw-source-search placeholder="Номер, клиент или название" aria-label="Поиск сущностей">${list||'<p class="hint">Подходящих записей нет.</p>'}`;}
 function sourceIndex(kind,statusFilter=''){state.indexKind=kind;state.indexStatusFilter=statusFilter;state.contextKind='index';state.contextOpen=true;paintSelection();paintContext();}

 function showQueue(){createDialog('Сохранение изменений',store.state.pending.map(op=>`<section><h3>${esc(op.reason)}</h3><p>${esc(op.blocked_error||'Ожидает отправки при появлении связи.')}</p><button type="button" class="btn" data-pw="discard-pending" data-id="${op.id}">Убрать неотправленное изменение</button></section>`).join('')+'<button type="button" class="btn" data-pw="retry-pending">Повторить отправку</button>',null);}
 async function click(event){const button=event.target.closest('[data-pw]');if(!button||button.disabled||!state)return;const a=button.dataset.pw;if(['sheet-expand','dialog-expand'].includes(a)&&Date.now()<sheetSuppress)return;if(Date.now()<planDragClick&&['part','pick-plan','choose-part','absence'].includes(a))return;if(Date.now()<suppressClick&&a==='part'&&button.dataset.key===state.selection?.source_key&&button.dataset.part===state.selection?.part_id)return;try{
  if(dialog?.dataset.busy==='true'&&button.closest('.pw-dialog'))return;if(dialog?.open&&a!=='workday-notice-close'&&!button.closest('.pw-dialog')){const current=dialog;await current.requestDiscard();if(current.open)return;}
  if(button.closest('.pw-statistics')||state.mode==='stats'&&['full','journal'].includes(a))state.statsScroll=q('.pw-statistics')?.scrollTop||0;
  if(['stats-ai','stats-ai-new','stats-ai-run'].includes(a)&&state.mode==='stats'&&actor().role==='admin'&&statsView?.totals)
   return showAnalysis(a!=='stats-ai',{autostart:a==='stats-ai-run'});
  if(['stats-table','stats-branch','stats-bulk','stats-metric','stats-war-order','stats-chrono'].includes(a))return toggleStats(button);
  if(a==='stats-open'||a==='stats-accept'){
   if(actor().role!=='admin')return;
   const {kind,id,metric,trip}=button.dataset;
   return await ctx.openStatisticsSource(a==='stats-accept'?'accept':kind,id,{metric:Number(metric),fromTrip:trip});
  }
  if(['day-toggle','night','selection-focus','selection-remove','selection-overflow','focus-picker','focus-details','focus-now','selection-clear','refresh','filters','filters-reset','filter-remove','scale','overview','entity','index','review-index','create-order','result','person','part','choose-part','pick-plan','pick-fact','week-fact','choose-fact','workday-edit','workday-undo','full','journal','fact-source','trip-route','order-transition','trip-action','trip-move','trip-auto','recalc-stale','event-edit','event-copy','event-delete','absence','absence-new','absence-edit'].includes(a)&&(editor||gesture)&&!await leave())return;if(a.startsWith('event-')){await events.click(a);return;}if(a==='absence-open'){const {id,person,date}=button.dataset;if(date<state.from||date>state.to){const days=Math.round((Date.parse(state.to)-Date.parse(state.from))/86400000);await changePeriod(date,plannerDate(date,days));}absence.select(id,person);state.contextOpen=true;paintContext();absence.reveal(id,person);return;}
  if(['company-day','overtime-picker','overtime-event','overtime-revoke','overtime-approve'].includes(a)){
   if(dialog?.open&&button.closest('.pw-dialog')&&a!=='overtime-revoke'){
    const current=dialog;await current.requestDiscard();if(current.open)return;
   }
   return calendar.click(a,button);
  }
  if(a.startsWith('menu-')){await menu.click(a,button);return;}if(button.closest('.pw-context-menu'))menu.close(false);
  if(a==='absence'||a.startsWith('absence-')){if(a==='absence-new')dialog?.close();await absence.click(a,button);return;}if(a==='refresh')await refresh();else if(a==='night')toggleNight(button.dataset.date);else if(a==='mode'){if(!await leave())return;state.mode=button.dataset.mode;if(state.mode==='stats')state.contextOpen=false;render();if(state.mobile)q('.pw-mobile-mode')?.focus({preventScroll:true});}
  else if(a==='people-all'||a==='people-none'){qa('[name=person]',button.closest('[data-pw-people]')).forEach(input=>input.checked=a==='people-all');filterPreview(dialog);}else if(a==='draft-reset'){qa('input[type=number],input[type=search]',dialog).forEach(input=>input.value='');qa('.pw-person',dialog).forEach(row=>row.hidden=false);qa('[name=person]',dialog).forEach(input=>input.checked=true);for(const [name,value] of [['status',''],['workMode',''],['warranty','any'],['duration','any']]){const input=q(`[name=${name}][value="${value}"]`,dialog);if(input)input.checked=true;}filterPreview(dialog);}else if(a==='dialog-expand'){dialog?.classList.toggle('pw-expanded');}else if(a==='period')periodDialog();else if(a==='period-prev'||a==='period-next'){const days=Math.round((Date.parse(state.to)-Date.parse(state.from))/86400000)+1,direction=a==='period-prev'?-1:1;await changePeriod(plannerDate(state.from,direction*days),plannerDate(state.to,direction*days));}
  else if(a==='today'){const today=plannerLocalTime(new Date()).date,days=Math.round((Date.parse(state.to)-Date.parse(state.from))/86400000);await changePeriod(today,plannerDate(today,days));}
  else if(a==='day-toggle')toggleDayControls(button.dataset.date);else if(a==='filters')filtersDialog();else if(a==='filters-reset'){state.status='';state.workMode='';state.warranty='any';state.durationMin=null;state.durationMax=null;if(actor().role!=='engineer')state.people=engineerIds();render();qa('[data-pw=filters]')[0]?.focus({preventScroll:true});}else if(a==='filter-remove'){const key=button.dataset.chip,index=qa('[data-pw=filter-remove]').indexOf(button);if(key==='people')state.people=engineerIds();else if(key==='duration'){state.durationMin=null;state.durationMax=null;}else if(key==='warranty')state.warranty='any';else if(['status','workMode'].includes(key))state[key]='';render();const rest=qa('[data-pw=filter-remove]');(rest[Math.min(index,rest.length-1)]||qa('[data-pw=filters]')[0])?.focus({preventScroll:true});}else if(a==='view-menu')viewMenu(!state.viewMenu);
  else if(a==='scale'){const node=createDialog('Масштаб и вид',`<div class="popup-title"><output data-pw-scale-label>${plannerScaleLabel(state)}</output></div><input type="range" min="0" max="100" value="${100-(state.zoom??26)}" data-pw-scale aria-label="Масштаб времени" aria-valuetext="${plannerScaleLabel(state)}"><div class="scale-labels"><span>− Недели</span><span>Дни</span><span>Часы +</span></div><p class="hint">Период остаётся прежним. График меняется сразу.</p><div class="pw-view-switches" role="group" aria-label="Вид графика">${plannerViewSwitchesHTML(state,actor())}</div>`,null);node.classList.add('pw-zoom');node.addEventListener('close',()=>{if(viewPending){viewPending=false;render();}});}
  else if(a==='part'||a==='choose-part'){if(a==='choose-part')dialog?.close();
   // Неделя шкалой (п. 18) выбирает брусок на месте; список недели на телефоне переходит к дню.
   const fromWeek=state.viewDays>=7&&state.mobile;if(fromWeek)zoomTo(26);pickPart(button.dataset,state.selecting||event.ctrlKey||event.metaKey||event.shiftKey);if(fromWeek){const part=selectedPart(),day=qa('.pw-day').find(d=>d.dataset.date===part?.date);if(day)q('.pw-calendar').scrollTop=calendarTop(q('.pw-day-body',day))+(part.start-Number(day.dataset.start))*Number(day.dataset.scale||state.scale)-stickyTop()-16;}}else if(a==='pick-plan'){const choices=JSON.parse(button.dataset.rows);if(choices.length===1)pickPart(choices[0]);else createDialog('Выберите плановый участок',choices.map(c=>{const g=data().groups.find(g=>g.source_key===c.key),p=g?.parts.find(p=>p.id===c.part);return `<button type="button" class="pw-entity-link entity-link" data-pw="choose-part" data-key="${esc(c.key)}" data-part="${esc(c.part)}" data-person="${c.person}"><strong>${g?.kind==='road'?'Дорога · '+esc(plannerTripTitle(record('trip',g.trip_id))):g?.kind==='event'?esc(plannerEventTitle(g)):esc(orderCode(record('order',g?.order_id),g?.order_id))+' · '+esc(record('order',g?.order_id)?.title||'Задание')}</strong><small>${plannerClock(p?.start)}–${plannerClock(p?.end)}</small></button>`;}).join(''),null);}
  else if(a==='week-fact'){pickFactDay(button.dataset);}
  else if(a==='pick-fact'){const ids=JSON.parse(button.dataset.facts);if(ids.length===1)pickFact(ids[0],button.dataset.person);else createDialog('Выберите участок факта',ids.map(id=>{const f=facts().find(f=>f.id===id);return `<button type="button" class="pw-entity-link" data-pw="choose-fact" data-fact="${esc(id)}" data-person="${button.dataset.person}">${f.kind==='road'?'Дорога':'Стоянка'} · ${plannerClock(f.start)}–${plannerClock(f.end)}<small>${plannerFactAppearance(f).label}</small></button>`;}).join(''),null);}
  else if(a==='choose-fact'){dialog?.close();pickFact(button.dataset.fact,button.dataset.person);}
  else if(a==='selection-overflow'){const entries=selectionEntries();createDialog('Выбранные элементы',entries.map((entry,index)=>`<div class="pw-selection-list-row"><button type="button" class="btn ghost" data-pw="selection-focus" data-index="${index}">${esc(entry.label)}${entry.date?' · '+short(entry.date):''}</button><button type="button" class="btn icon ghost" data-pw="selection-remove" data-index="${index}" aria-label="Убрать из выделения · ${esc(entry.label)}">${plannerIcon('close')}</button></div>`).join(''),null);}
  else if(a==='selection-focus'){const entry=selectionEntries()[Number(button.dataset.index)];if(entry){dialog?.close();const {label:unused,...selection}=entry;void unused;state.selection=selection;state.contextKind=selection.kind;state.contextOpen=true;paintContext();paintSelection();}}
  else if(a==='selection-remove'){const index=Number(button.dataset.index);dialog?.close();if(state.selecting){const removed=selectionEntries()[index];if(removed)state.multiParts=state.multiParts.filter(p=>p.source_key!==removed.source_key||!plannerPartChain(data().groups.find(g=>g.source_key===p.source_key),p.part_id).some(part=>part.id===removed.part_id));const next=selectionEntries()[0];state.selection=next?{...next}:null;}else{state.selection=null;state.contextOpen=false;}paintContext();paintSelection();}
  else if(a==='selection-clear'){state.selecting=false;state.multiParts=[];state.selection=null;state.contextOpen=false;paintContext();paintSelection();}
  else if(a==='overview'){state.contextOpen=!(state.contextOpen&&state.contextKind==='overview');state.contextKind='overview';state.selection=null;paintContext();paintSelection();}
  else if(a==='entity'){dialog?.close();selectEntity(button.dataset.kind,button.dataset.id);}else if(a==='review-index'){sourceIndex(button.dataset.kind,button.dataset.kind==='order'?'review':'finished');}else if(a==='index')sourceIndex(button.dataset.kind,'');else if(a==='context-close'){state.contextOpen=false;paintContext();paintFloating();if(state.contextKind==='analysis')q('.pw-statistics [data-pw=stats-ai]')?.focus({preventScroll:true});if(state.selection?.fact_day)qa('.pw-week-fact-summary').find(el=>el.dataset.person===state.selection.person&&el.dataset.trip===state.selection.trip_id&&el.dataset.date===state.selection.date)?.focus({preventScroll:true});}
  else if(a==='focus-details'){if(state.selection){state.contextKind=state.selection.kind;state.contextOpen=true;paintContext();paintFloating();}}else if(a==='focus-picker'){sourceIndex(state.selection?.kind==='fact'?'trip':state.selection?.kind==='event'?'request':state.selection?.kind||'request');}else if(a==='focus-person'){const cal=q('.pw-calendar'),lane=qa('.pw-lane,.week-lane').find(el=>el.dataset.person===button.dataset.person);if(lane){cal.scrollLeft=lane.offsetLeft-Number.parseFloat(window.getComputedStyle(host()).getPropertyValue('--pw-gutter'));paintPeopleChips(button.dataset.person);}}else if(a==='focus-now'){const now=plannerLocalTime(new Date()),day=qa('.pw-day').find(el=>el.dataset.date===now.date);if(day)q('.pw-calendar').scrollTop=calendarTop(q('.pw-day-body',day))+(now.hour-Number(day.dataset.start))*Number(day.dataset.scale)-stickyTop()-24;else{const week=qa('.week-block').find(el=>el.dataset.date<=now.date&&plannerDate(el.dataset.date,6)>=now.date);if(week)q('.pw-calendar').scrollTop=week.offsetTop-q('.pw-crew-head').offsetHeight;else notify('Сегодня находится вне выбранного периода. Измените период в селекторе дат.');}}else if(a==='part-menu')partMenu();else if(a==='part-details'){state.partMenu=false;dialog?.close();state.contextKind=state.selection.kind;state.contextOpen=true;paintContext();paintFloating();}
  else if(a==='selection-start'){state.selecting=true;state.multiParts=[{source_key:selectedGroup().source_key,part_id:plannerPartChain(selectedGroup(),selectedPart().id)[0].id}];state.partMenu=false;state.contextOpen=false;paintContext();paintSelection();}else if(a==='selection-done'){state.selecting=false;state.multiParts=[];state.partMenu=false;paintSelection();}else if(a==='trip-auto')await autoTrip(button.dataset.id);else if(a==='recalc-stale')await recalcStale();else if(a==='tp-queue'){if(await leave())await ctx.openServiceQueue?.();}else if(a==='trip-route')await ctx.editTripRoute?.(button.dataset.id);else if(a==='conflict-overtime')await approveOvertime(button.dataset.key);else if(a==='conflict-deadline')await moveDeadline(button.dataset.id,button.dataset.date);
  else if(a==='tray-task'){dialog?.close();selectEntity('order',button.dataset.id);}else if(a==='tray-all'){dialog?.close();openUnplanned();}
  else if(a==='part-transfer'||a==='part-crew'){state.partMenu=false;dialog?.close();const group=selectedGroup(),part=selectedPart();if(!group||!part)return;const to=a==='part-transfer'?button.dataset.to:null;await applyChanges([to?transferPlannerPart(group,part.id,button.dataset.from,to):resetPlannerPartPeople(group,part.id)],to?'Передача части другому участнику':'Часть — снова всей команде');handOver(group,to);}
  else if(a==='edit-move')openEditor('move');else if(a==='edit-split')openEditor('split');else if(a==='edit-cancel')cancelEditor();else if(a==='nudge-cancel'){cancelEditor();keyboard.active?.focus({preventScroll:true});}else if(a==='nudge-apply')await keyboard.apply();else if(a==='edit-auto')await autoPlace();else if(a==='edit-join')joinDialog();
  else if(a==='full')await ctx.openEntity(button.dataset.kind,button.dataset.id);else if(a==='fact-source'){const f=factDetails()?.selected;if(f)await ctx.openJournal(f.trip_id,f.stay_id||null);}
  else if(a==='journal')await ctx.openJournal(button.dataset.id,null);else if(a==='create-order')await ctx.createOrder();else if(a==='result')await ctx.openResult(button.dataset.id);
  else if(a==='order-transition'){const o=record('order',button.dataset.id),issue=orderTransitionBlocker(o,button.dataset.status);if(issue)throw Error(issue);await ctx.transitionOrder(o,button.dataset.status);await refresh();}
  else if(a==='trip-action'){await ctx.tripAction(button.dataset.id,button.dataset.action);await refresh();}
  else if(a==='trip-move'){const trip=record('trip',button.dataset.id),count=data().groups.filter(g=>g.trip_id===trip.id&&!g.booking).reduce((n,g)=>n+g.parts.length,0),span=Math.round((Date.parse(trip.date_to||trip.date_from)-Date.parse(trip.date_from))/86400000);const note=date=>{if(!date)return '';const days=Math.round((Date.parse(date)-Date.parse(trip.date_from))/86400000);return days?`Станет: ${short(date)}–${short(plannerDate(date,span))} · ${days>0?'на '+plural(days,['день','дня','дней'])+' позже':'на '+plural(-days,['день','дня','дней'])+' раньше'}. Время брусков и дороги не меняется.`:'Даты не меняются.';};const node=createDialog('Перенести выезд целиком',`<p class="pw-dialog-lead">${esc(plannerTripTitle(trip))} · сейчас ${short(trip.date_from)}–${short(trip.date_to||trip.date_from)} · ${plural(count,['брусок','бруска','брусков'])}</p><label>Первый день<input type="date" name="date" value="${trip.date_from}" required></label><p class="pw-preview-note" data-trip-move-note>${note(trip.date_from)}</p>`,async form=>{const days=Math.round((Date.parse(form.get('date'))-Date.parse(trip.date_from))/86400000);await applyChanges(shiftPlannerTrip(data().groups,trip.id,days),'Перенос выезда целиком');},'Перенести');const input=q('input[name=date]',node),out=q('[data-trip-move-note]',node);input.addEventListener('input',()=>{out.textContent=note(input.value);});}
  else if(a==='stats-day'){const date=button.dataset.date,to=button.dataset.to||date,workRows=statsRows().filter(r=>r.date>=date&&r.date<=to);
   const detail=(button.dataset.detail||'').split('\n').map(line=>'<p>'+esc(line)+'</p>').join('');
   createDialog('Загрузка · '+short(date)+(to!==date?'–'+short(to):''),detail+(workRows.map(r=>`<button type="button" class="pw-entity-link" data-pw="entity" data-kind="${r.kind==='road'?'trip':'order'}" data-id="${r.kind==='road'?r.trip_id:r.order_id}">${to!==date?short(r.date)+' · ':''}${plannerClock(r.start)}–${plannerClock(r.end)} · ${r.kind==='road'?'Дорога':esc(r.order?.title||'Задание')}</button>`).join('')||'<p>Назначений нет.</p>'),null);}else if(a==='sheet-expand'){q('.pw-context').classList.toggle('pw-expanded');}else if(a==='zoom-in'||a==='zoom-out'){if(!await leave())return;zoomTo((state.zoom??26)+(a==='zoom-in'?-7:7));}else if(a==='undo')await undo();
  else if(a==='queue')showQueue();else if(a==='retry-pending'){dialog?.close();await store.retry();render();}else if(a==='discard-pending'){await store.discardPending(button.dataset.id);dialog?.close();render();}
  else if(a==='person'){state.contextKind='workload';state.workloadPerson=button.dataset.person;state.contextOpen=true;state.selection=null;paintContext();paintSelection();}else if(a==='workday-edit')workDayDialog(button.dataset.person,button.dataset.date||activeDay(),button);else if(a==='workday-undo')await undoWorkDay();else if(a==='workday-notice-close'){workdayUndo=null;paintWorkDayNotice();}else if(a==='workday-boundary'){if(Date.now()>=boundarySuppress)workDayDialog(button.dataset.person,button.dataset.date);}else if(a==='workday-decision'){const person=button.dataset.person,date=button.dataset.date,row=data().settings.staffDay[person+'|'+date];await ctx.decideWorkDay({person,date,row,accept:button.dataset.accept==='true'});dialog?.close();await refresh();}else if(a==='layout-history'){const key=selectedGroup()?.source_key;if(!key)return;const {data:history,error}=await ctx.db().from('planner_layout_history').select('actor_id,reason,created_at').eq('source_key',key).order('created_at',{ascending:false}).limit(100);if(error)throw error;const group=selectedGroup(),part=selectedPart(),order=record('order',group?.order_id),trip=record('trip',group?.trip_id),what=group?.kind==='event'?'Событие':group?.kind==='road'?'Дорога · '+plannerTripTitle(trip):orderLabel(order,group?.order_id);createDialog('История размещения',history.length?`<ol class="pw-history">${history.map(h=>`<li><strong>${esc(h.reason)}</strong><small>${esc(plannerPersonName(data(),h.actor_id))} · ${new Date(h.created_at).toLocaleString('ru-RU',{timeZone:'Europe/Kyiv',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}</small></li>`).join('')}</ol>`:`<p class="pw-history-empty">Ручных изменений ещё не было: ${group?.kind==='road'?'дорога стоит':'брусок стоит'} по рабочему времени${group?.trip_id?' и маршруту выезда':''}.</p>`,null,undefined,{subtitle:esc(what+(part?' · '+plannerDayLabel(part.date)+' '+plannerClock(part.start)+'–'+plannerClock(part.end):''))});}
 }catch(error){notify(error.message||String(error));}}
 function positionWorkDayDialog(){
  if(!dialog?.classList.contains('pw-workday-dialog')||!workdayAnchor)return;const base=q(state.mobile?'.app':'.pw-body').getBoundingClientRect(),maximum=Math.max(160,base.height-16);dialog.style.maxHeight=maximum+'px';q('form',dialog).style.maxHeight=maximum+'px';if(state.mobile)return;
  const anchor=qa('[data-pw=workday-edit]').find(el=>el.dataset.person===workdayAnchor.person&&el.dataset.date===workdayAnchor.date)||qa('.pw-crew').find(el=>el.dataset.person===workdayAnchor.person),box=dialog.getBoundingClientRect(),rect=anchor?.getBoundingClientRect(),lane=anchor?.closest('.pw-lane,.pw-day-bar-cell,.pw-day-window-cell,.week-lane')?.getBoundingClientRect();if(!rect)return;
  const left=lane?Math.max(lane.left,Math.min(rect.left,lane.right-box.width-8)):rect.left;dialog.style.left=Math.max(8,Math.min(base.width-box.width-8,left-base.left))+'px';dialog.style.top=Math.max(8,Math.min(base.height-box.height-8,rect.bottom-base.top+8))+'px';
 }

 function paintWorkDayNotice(){qa('.pw-workday-notice').forEach(el=>el.remove());if(!workdayUndo||!q('.pw-body'))return;const n=document.createElement('div');n.className='pw-workday-notice';n.setAttribute('role','status');n.innerHTML=`<span>${esc(workdayUndo.label)}</span><button type="button" data-pw="workday-undo" ${workWindowSaving?'disabled':''}>Отменить</button><button type="button" data-pw="workday-notice-close" aria-label="Закрыть уведомление">×</button>`;q('.pw-body').append(n);}
 async function undoWorkDay(){
  if(!workdayUndo||workWindowSaving)return;const change=workdayUndo;if(actor().role!=='admin'||!ctx.restoreWorkDay)throw Error('Нет права восстановить рабочие часы.');workWindowSaving=true;paintWorkDayNotice();
  try{await ctx.restoreWorkDay(change);await store.load({from:state.from,to:state.to});workdayUndo=null;render();ctx.notify?.('Изменение рабочих часов отменено');}finally{workWindowSaving=false;paintSaveState();paintWorkDayNotice();}
 }
 // Разместить задание из меню на день (п. 23): начало задания — этот день, без команды — этот человек;
 // время в дне находит автоматика (рабочие часы, занятость, события).
 // «Мой день» (п. 10): справа от своей дорожки — день списком. День — выбранного участка, иначе сегодня (или начало периода).
 function myDayDate(){const today=plannerLocalTime(new Date()).date,part=state.selection?.kind==='part'?selectedPart():null;return part&&part.date>=state.from&&part.date<=state.to?part.date:today>=state.from&&today<=state.to?today:state.from;}
 // Главное действие пункта — те же переходы, что на панели задания и выезда.
 function myDayAction({row,last}){
  const button=(pw,attrs,label)=>`<button type="button" class="btn primary amber" data-pw="${pw}" ${Object.entries(attrs).map(([k,v])=>`data-${k}="${esc(v)}"`).join(' ')}>${label}</button>`;
  if(row.kind==='work'&&row.order){const o=row.order,manager=plannerCanManage(o,actor()),member=uniquePeople(o).includes(actor().id);if(!member&&!manager)return '';const next=nextOrderStates(o.status,manager);
   if(o.status==='paused')return next.includes('in_progress')?button('order-transition',{id:o.id,status:'in_progress'},'Продолжить работу'):'';
   if(['in_progress','review'].includes(o.status))return button('result',{id:o.id},o.status==='review'&&manager?'Проверить результат':'Внести результат');
   return next.includes('in_progress')?button('order-transition',{id:o.id,status:'in_progress'},'Начать работу'):'';}
  if(row.kind==='road'&&row.trip&&uniquePeople(row.trip).includes(actor().id)){const t=row.trip;
   if(['planned','assigned'].includes(t.status))return button('trip-action',{id:t.id,action:'start'},'Начать выезд');
   if(t.status==='in_progress'&&last)return button('trip-action',{id:t.id,action:'finish'},'Завершить выезд');}
  return '';
 }
 // Справа от дорожки должно остаться место; иначе (панель открыта, узкое окно) список прячется.
 // Список — только в дне, при одной своей дорожке (без коллег) и графике на экране.
 function myDayShown(){return !!state?.myDay&&state.mode==='graph'&&plannerLayout(state)==='days'&&plannerPeople(data(),state,actor()).length===1;}
 function paintMyDay(force=false){const aside=q('.pw-myday');if(!aside||!data())return;const cal=q('.pw-calendar'),px=name=>parseFloat(host().style.getPropertyValue(name))||0;
  const hidden=!myDayShown()||cal.clientWidth-px('--pw-gutter')-px('--pw-lanes-width')-56<300;if(aside.hidden!==hidden)force=true;aside.hidden=hidden;if(hidden)return;
  aside.style.top=(cal.offsetTop+stickyTop())+'px';const date=myDayDate();if(!force&&aside.dataset.date===date)return;aside.dataset.date=date;
  aside.innerHTML=plannerMyDayHTML(data(),rows(),facts(),{person:actor().id,date,now:plannerLocalTime(new Date()),action:myDayAction});}
 // Лоток «Без размещения» (п. 16): сколько чипов помещается в строку, остальное — «Ещё N» (откроет список в обзоре).
 function paintTray(){const tray=q('.pw-tray');if(!tray)return;const box=q('.pw-tray-chips',tray),chips=qa('.pw-tray-chip',tray),more=q('.pw-tray-more',tray);
  chips.forEach(c=>{c.hidden=false;delete c.dataset.squeezed;});more.hidden=false;more.textContent='Ещё '+chips.length;let hidden=0;
  for(let i=chips.length-1;i>=0&&box.scrollWidth>box.clientWidth+1;i--){chips[i].hidden=true;hidden++;}
  // Не поместилось ни одного — первое задание остаётся с укороченным названием: номер, часы и срок видны целиком.
  if(chips.length&&hidden===chips.length){chips[0].hidden=false;chips[0].dataset.squeezed='';hidden--;}
  more.hidden=!hidden||hidden===chips.length;more.textContent='Ещё '+hidden;more.setAttribute('aria-label',`Ещё ${hidden} без размещения — открыть список в рабочем обзоре`);}
 function watchTray(){trayObserver?.disconnect();trayObserver=null;const tray=q('.pw-tray');if(!tray)return;paintTray();if(window.ResizeObserver){trayObserver=new window.ResizeObserver(()=>paintTray());trayObserver.observe(tray);}}
 // Почему задание не встанет на эту дорожку в этот день; пусто — можно.
 function trayIssue(entry,date,person){
  const o=entry.order,number=orderCode(o),crew=[...new Set([o.lead_engineer,...(o.engineer_ids||[])].filter(Boolean))];
  if(entry.blocker==='trip')return `Задание ${number} входит в выезд: его день и время задаёт выезд.`;
  if(entry.blocker==='hours')return `У задания ${number} нет плановых часов: добавьте работы в задании — тогда график найдёт ему время.`;
  if(o.date_to&&o.date_to<date)return `Срок задания ${number} — до ${short(o.date_to)}: на этот день его не разместить.`;
  if(crew.length&&!crew.includes(person))return `${plannerPersonName(data(),person)} не в команде задания ${number}. Команду меняют в самом задании.`;
  return '';
 }
 // Щелчок, которым закончилось перетаскивание, — не нажатие на чип или строку: глотаем только его.
 function swallowClick(){const swallow=e=>{e.stopPropagation();e.preventDefault();};document.addEventListener('click',swallow,{capture:true,once:true});setTimeout(()=>document.removeEventListener('click',swallow,{capture:true}),0);}
 // Чип тянут на дорожку человека в дне или неделе шкалой: подсвечена дорожка этого дня, у курсора — кто, когда или почему нельзя.
 function trayPointerDown(event){
  const chip=event.target.closest('.pw-tray-chip,details[data-queue=unplanned] [data-pw=entity][data-kind=order]');if(!chip||event.button>0||gesture||editor||state.mobile||!state.canPlace)return false;
  const entry=plannerUnplanned(data(),state.from,state.to).find(x=>x.order.id===chip.dataset.id);if(!entry)return false;
  const pid=event.pointerId,x0=event.clientX,y0=event.clientY;let moved=false,target=null,token=null;
  const clear=()=>qa('.pw-lane-drop').forEach(l=>l.classList.remove('pw-lane-drop','invalid'));
  const move=e=>{if(e.pointerId!==pid)return;if(!moved&&Math.hypot(e.clientX-x0,e.clientY-y0)<4)return;
   if(!moved){moved=true;token=document.createElement('div');token.className='pw-tray-token';token.setAttribute('aria-hidden','true');token.innerHTML=`<span class="pw-tray-token-chip">${q(`.pw-tray-chip[data-id="${window.CSS.escape(entry.order.id)}"]`)?.innerHTML||`<b>${esc(orderCode(entry.order))}</b><span class="pw-tray-title">${esc(entry.order.title||'Задание')}</span>`}</span><small></small>`;q('.app').append(token);chip.dataset.dragging='true';}
   e.preventDefault();token.style.left=e.clientX+14+'px';token.style.top=e.clientY+14+'px';
   const lane=document.elementFromPoint(e.clientX,e.clientY)?.closest('.pw-day .pw-lane,.pw-week-col .pw-lane'),day=lane?.closest('.pw-day,.pw-week-col');clear();
   target=lane&&day&&host().contains(lane)?{date:day.dataset.date,person:lane.dataset.person}:null;
   const issue=target?trayIssue(entry,target.date,target.person):'';if(target){target.issue=issue;lane.classList.add('pw-lane-drop');lane.classList.toggle('invalid',!!issue);}
   token.dataset.invalid=String(!!issue);token.querySelector('small').textContent=!target?'Перетащите на дорожку человека':issue||`${plannerPersonName(data(),target.person)} · ${short(target.date)} — время найдёт автоматика`;};
  const cleanup=()=>{document.removeEventListener('pointermove',move,true);document.removeEventListener('pointerup',up,true);document.removeEventListener('pointercancel',cancel,true);document.removeEventListener('keydown',escape,true);gesture=null;clear();token?.remove();delete chip.dataset.dragging;if(moved)swallowClick();};
  const cancel=()=>cleanup();const escape=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel();}};
  const up=async e=>{if(e.pointerId!==pid)return;const drop=moved?target:null;cleanup();if(!moved)return;e.preventDefault();if(!drop)return;if(drop.issue)return notify(drop.issue);try{await placeOrder(entry.order,drop.date,drop.person);}catch(error){notify(error.message);}};
  gesture={cancel};document.addEventListener('pointermove',move,{capture:true,passive:false});document.addEventListener('pointerup',up,true);document.addEventListener('pointercancel',cancel,true);document.addEventListener('keydown',escape,true);
  return true;
 }
 async function placeOrder(order,date,person){
  if(!ctx.saveOrderPlacement)throw Error('Размещение задания из графика недоступно.');
  const number=orderCode(order);if(order.date_to&&order.date_to<date)throw Error(`Срок задания ${number} — до ${short(order.date_to)}: на этот день его не разместить.`);
  const crew=[...new Set([order.lead_engineer,...(order.engineer_ids||[])].filter(Boolean))],engineers=crew.length?crew:[person],lead=order.lead_engineer&&engineers.includes(order.lead_engineer)?order.lead_engineer:engineers[0];
  const message=`Задание ${number} начнётся ${short(date)}${crew.length?'':', исполнитель — '+plannerPersonName(data(),person)}. Время в этот день найдёт автоматика: рабочие часы, другие работы и события.`;
  if(!await ctx.confirm(message,{title:'Разместить задание',okText:'Разместить',cancelText:'Отмена'}))return;
  await ctx.saveOrderPlacement(order,{date_from:date,date_to:order.date_to||(order.status==='draft'?null:date),engineer_ids:engineers,lead_engineer:lead});
  await refresh();
  const group=data().groups.find(g=>g.order_id===order.id&&g.parts.some(p=>p.date>=date)),part=group?.parts.find(p=>p.date>=date);
  saveNote={text:part?`Задание ${number} — ${short(part.date)}, ${plannerClock(part.start)}–${plannerClock(part.end)}`:`Задание ${number}: начало ${short(date)}`,at:Date.now()};paintSaveState();
  if(part)pickPart({key:group.source_key,part:part.id,person:engineers.includes(person)?person:engineers[0]},false);
 }
 function workDayDialog(person,date=activeDay(),anchor=null){
  const manager=actor().role==='admin',settings=data().settings,dayRow=settings.staffDay[person+'|'+date],existing=dayWindow(person,date,settings);
  const normal=plannerNormalWindow(person,date,settings);
  const window=manager?(normal||{start:settings.dayStart,end:settings.dayEnd,tol:settings.toleranceH}):existing;
  if(!manager&&(!window||person!==actor().id||dayRow?.absence||dayRow?.proposed_absence)){notify('Изменение смены недоступно. Проверьте календарь и отсутствие.');return;}
  const label=new Intl.DateTimeFormat('ru-RU',{weekday:'short',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z')),before=dayRow?plannerWorkDayReceipt(dayRow):null;
  workdayAnchor={person,date};
  // Отсутствие (этап 2): отметить или запросить — своей карточкой; отмеченное — показать, снять можно там.
  // Кнопка — справа от имени, чтобы окно не становилось выше: подвал не уходит под уведомление внизу.
  const absentDay=dayRow?.absence||dayRow?.proposed_absence,absenceTitle=dayRow?.absence?'Отсутствие отмечено: '+plannerAbsenceLabel(dayRow.absence).toLowerCase()+' — открыть':dayRow?.proposed_absence?'Запрос отсутствия: '+plannerAbsenceLabel(dayRow.proposed_absence).toLowerCase()+' — открыть':manager?'Отметить отсутствие':'Запросить отсутствие';
  const absenceButton=`<button type="button" class="btn ghost pw-workday-absence" data-pw="absence-new" data-person="${person}" data-date="${date}" aria-label="${esc(absenceTitle)}" title="${esc(absenceTitle)}">${plannerIcon('away')}${absentDay?esc((dayRow.absence?'':'Запрос: ')+plannerAbsenceLabel(dayRow.absence||dayRow.proposed_absence).toLowerCase().replace(/^./,c=>c.toUpperCase()))+'…':'Отсутствие…'}</button>`;
  const closed=manager&&!normal&&!companyWorking(date,settings);
  const details=manager?(closed?'<p class="pw-calendar-impact">Общий выходной. Работа в этот день учитывается как сверхурочная.</p>':
   (absentDay?'<p class="pw-caption">Здесь меняется личная смена. '+(dayRow.absence?'Отсутствие':'Запрос отсутствия')+' сохранится.</p>':'')+
   '<p class="pw-workday-scope">Только выбранный инженер · только '+esc(short(date))+'.'+date.slice(0,4)+'</p>'):'';
  const node=createDialog(manager?'Настройка дня':'Запросить изменение рабочего дня',`<div class="pw-workday-who"><p class="pw-workday-identity"><strong>${esc(plannerPersonName(data(),person))}</strong><span>${esc(label)}</span></p>${absenceButton}</div>${manager&&dayRow?.proposed_end_h!=null&&!dayRow?.proposed_absence?`<section><p>Запрошен конец дня: ${plannerClock(dayRow.proposed_end_h)}</p><button type="button" class="btn" data-pw="workday-decision" data-person="${person}" data-date="${date}" data-accept="true">Подтвердить</button><button type="button" class="btn ghost" data-pw="workday-decision" data-person="${person}" data-date="${date}" data-accept="false">Отклонить</button></section>`:''}${details}${closed?'':`<fieldset class="pw-workday-hours"><legend class="pw-sr">Рабочее время</legend><div class="pw-workday-times">${manager?`<label>Начало<input type="time" name="start" step="900" value="${plannerClock(window.start)}" required></label>`:''}<label>Конец<input type="time" name="end" step="900" value="${plannerClock(window.end)}" required></label></div>${manager?`<label>Сверхурочные, ч<input type="number" name="tolerance" min="0" max="8" step="0.25" value="${window.tol}" required></label><p class="pw-workday-ceiling"></p>`:'<p>Изменение вступит в силу после подтверждения менеджером.</p>'}</fieldset>`}${manager?calendar.dayActions(person,date):''}`,closed?null:async form=>{
   const start=manager?parseTime(form.get('start')):window.start,end=parseTime(form.get('end')),tolerance=manager?Number(form.get('tolerance')):window.tol;
   if(!Number.isFinite(start))throw validationError('Укажите начало рабочего дня.',['start']);
   if(!Number.isFinite(end))throw validationError('Укажите конец рабочего дня.',['end']);
   if(end<=start)throw validationError('Конец рабочего дня должен быть позже начала.',['end']);
   if(manager&&(!Number.isFinite(tolerance)||tolerance<0||tolerance>8))throw validationError('Сверхурочные должны быть от 0 до 8 часов.',['tolerance']);
   if(manager&&end+tolerance>24)throw validationError('Конец дня со сверхурочными должен быть не позже 24:00.',['end','tolerance']);
   let next;try{next=plannerWorkDayValues({start,end,tolerance,propose:!manager});}catch(error){throw validationError(error.message,['start','end','tolerance']);}
   if(workWindowSaving)throw Error('Рабочие часы уже сохраняются.');
   if(manager&&absentDay){
    const cut=dayRow.absence?(dayRow.end_h>dayRow.start_h?dayRow.end_h:null):dayRow.proposed_end_h;
    if(cut!=null&&!(cut>start&&cut<end))throw validationError('Начало отсутствия '+plannerClock(cut)+' должно остаться внутри смены.',['start','end']);
    const hours={start_h:start,end_h:end,tol_h:tolerance};
    // Сравнение со снимком защищает параллельную заявку. У подтверждённого
    // отсутствия меняются базовые часы, дата и время отсутствия остаются.
    const row=dayRow.absence?{...before,absence_prev:{row:true,...hours},start_h:cut==null?0:start}:{...before,...hours};
    await store.saveAbsence([{action:'restore',engineer:person,from:date,row,expected:before}],'Изменение личной смены');
    workdayUndo=null;render();return;
   }
   workWindowSaving=true;let saved=false;paintSaveState();
   try{
    await ctx.saveWorkDay({person,date,...next,propose:!manager});saved=true;
    await store.load({from:state.from,to:state.to});
    if(manager){
     const row=data().settings.staffDay[person+'|'+date];
     if(!row||row.start_h!==next.start||row.end_h!==next.end||row.tol_h!==next.tolerance)throw Error('обновите график, чтобы получить подтверждённые часы.');
     workdayUndo={person,date,before,expected:plannerWorkDayReceipt(row),label:'Рабочие часы обновлены'};
    }
    render();
   }catch(error){throw Error(saved?'Изменение сохранено. '+error.message:error.message);}finally{workWindowSaving=false;paintSaveState();paintWorkDayNotice();}
  },manager?'Сохранить':'Отправить запрос',{workday:manager});
  const sync=()=>{
   if(!manager||closed)return;
   const end=parseTime(q('[name=end]',node).value),tol=Number(q('[name=tolerance]',node).value);
   q('.pw-workday-ceiling',node).textContent=Number.isFinite(end+tol)?'Можно размещать до '+plannerClock(end+tol):'';
   positionWorkDayDialog();
  };
  node.addEventListener('input',sync);node.addEventListener('change',sync);sync();if(anchor)positionWorkDayDialog();requestAnimationFrame(()=>{if(dialog===node)positionWorkDayDialog();});
 }

 async function leave(source=null){if(dialog?.open&&dialog!==source){const current=dialog;await current.requestDiscard();if(current.open)return false;}if(!editor&&!gesture)return true;const ok=await ctx.confirm('Отменить предпросмотр размещения?',{title:'Изменение ещё не применено',okText:'Отменить изменение',cancelText:'Продолжить редактирование'});if(ok){gesture?.cancel();cancelEditor();}return ok;}
 function activeDay(){const cal=q('.pw-calendar'),top=cal?.getBoundingClientRect().top+(q('.pw-crew-head')?.getBoundingClientRect().height||64),section=qa(dayless()?'.pw-week-day':'.pw-day').find(d=>d.getBoundingClientRect().bottom>top);return section?.dataset.date||state.from;}

 // Телефон: отмечает человека, чья дорожка сейчас на экране.
 function paintPeopleChips(person){const chips=qa('.pw-person-chip');if(!chips.length)return;const cal=q('.pw-calendar'),gutter=Number.parseFloat(window.getComputedStyle(host()).getPropertyValue('--pw-gutter'))||0,center=cal.scrollLeft+gutter+(cal.clientWidth-gutter)/2,first=q('.pw-day')||q('.pw-week-day'),lanes=first?qa('.pw-lane,.week-lane',first):[],current=person||lanes.find(l=>l.offsetLeft<=center&&l.offsetLeft+l.offsetWidth>center)?.dataset.person||chips[0].dataset.person;chips.forEach(chip=>chip.setAttribute('aria-pressed',String(chip.dataset.person===current)));qa('.pw-week-row-loads .pw-week-load').forEach(el=>el.dataset.current=String(el.dataset.person===current));}
 function paintCrewHours(){if(!dayless())return;const date=activeDay();qa('.pw-crew').forEach(el=>{const w=dayWindow(el.dataset.person,date,data().settings),row=data().settings.staffDay[el.dataset.person+'|'+date];const label=q('.calendar-person-window',el),text=dayless()?short(state.from)+'–'+short(state.to):short(date)+' · '+(w?plannerClock(w.start)+'–'+plannerClock(w.end):'Выходной')+(row?.proposed_end_h!=null?' · запрос':'');if(label.textContent!==text)label.textContent=text;});}
 function drawCutLine(){const group=selectedGroup(),part=selectedPart(),day=qa('.pw-day').find(d=>d.dataset.date===part?.date);if(!day)return;for(const person of plannerPartPeople(group,part)){const lane=qa('.pw-lane',day).find(l=>l.dataset.person===person);if(!lane)continue;const line=document.createElement('button');line.type='button';line.className='pw-cut-line';line.setAttribute('aria-label','Линия разреза '+plannerClock(editor.cut));line.setAttribute('role','slider');line.setAttribute('aria-valuemin',String(part.start+.25));line.setAttribute('aria-valuemax',String(part.end-.25));line.setAttribute('aria-valuenow',String(editor.cut));line.style.top=(editor.cut-Number(day.dataset.start))*Number(day.dataset.scale||state.scale)+'px';line.innerHTML='<span>↕ '+plannerClock(editor.cut)+'</span>';lane.append(line);line.addEventListener('keydown',e=>{if(['ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();e.stopPropagation();setCut(editor.cut+(e.key==='ArrowUp'?-.25:.25));qa('.pw-cut-line')[0]?.focus();}});}}
 function setCut(value){if(!editor||editor.mode!=='split')return;const part=selectedPart(),minimum=Math.ceil((part.start+.25)*4)/4,maximum=Math.floor((part.end-.25)*4)/4;editor.cut=Math.max(minimum,Math.min(maximum,plannerSnap(value)));q('.pw-editor [name=cut]').value=plannerClock(editor.cut);previewEditor();}
 function cutPointerDown(event){if(!editor||editor.mode!=='split')return;event.preventDefault();const day=event.target.closest('.pw-day'),pid=event.pointerId,original=editor.cut;const move=e=>{if(e.pointerId!==pid)return;e.preventDefault();setCut(Number(day.dataset.start)+(e.clientY-q('.pw-day-body',day).getBoundingClientRect().top)/Number(day.dataset.scale||state.scale));};const cleanup=()=>{document.removeEventListener('pointermove',move,true);document.removeEventListener('pointerup',up,true);document.removeEventListener('pointercancel',cancel,true);window.removeEventListener('blur',cancel);gesture=null;suppressClick=Date.now()+300;};const up=e=>{if(e.pointerId===pid){e.preventDefault();cleanup();}};const cancel=()=>{cleanup();if(editor)setCut(original);};gesture={cancel};document.addEventListener('pointermove',move,{capture:true,passive:false});document.addEventListener('pointerup',up,true);document.addEventListener('pointercancel',cancel,true);window.addEventListener('blur',cancel);}
 function sheetPointerDown(event){if(!state?.mobile||event.button>0)return;const handle=event.target.closest('.sheet-handle'),panel=handle?.closest('.pw-context,.pw-dialog');if(!panel)return;const height=panel.getBoundingClientRect().height,max=q('.app').clientHeight-60,start=event.clientY,pid=event.pointerId;let moved=false,value=height;const move=e=>{if(e.pointerId!==pid)return;if(Math.abs(e.clientY-start)<4&&!moved)return;moved=true;e.preventDefault();panel.classList.remove('pw-expanded');value=Math.max(120,Math.min(max,height+start-e.clientY));panel.style.setProperty('--sheet-height',value+'px');};const finish=e=>{if(e.pointerId!==pid)return;document.removeEventListener('pointermove',move,true);document.removeEventListener('pointerup',finish,true);document.removeEventListener('pointercancel',finish,true);if(!moved)return;sheetSuppress=Date.now()+350;const stops=[Math.min(220,max),Math.min(370,max),max],nearest=stops.sort((a,b)=>Math.abs(value-a)-Math.abs(value-b))[0];panel.style.setProperty('--sheet-height',nearest+'px');};document.addEventListener('pointermove',move,{capture:true,passive:false});document.addEventListener('pointerup',finish,true);document.addEventListener('pointercancel',finish,true);}
 async function saveWorkWindow(person,date,boundary,value){
  if(actor().role!=='admin'||workWindowSaving)throw Error('Сейчас нельзя изменить рабочее окно.');
  if(data().settings.staffDay[person+'|'+date]?.absence)throw Error('Измените смену через настройку дня.');
  const current=dayWindow(person,date,data().settings),next=plannerWorkWindowChange(current,boundary,value);
  if(next.start===current.start&&next.end===current.end&&next.tolerance===current.tol)return;
  workWindowSaving=true;host().dataset.workdaySaving='true';paintSaveState();
  qa('.pw-day-boundary').forEach(el=>el.disabled=true);
  let saved=false;
  try{
   // Exactly one engineer/date row; never edit the global settings or other columns.
   await ctx.saveWorkDay({person,date,...next,propose:false});saved=true;await refresh();
   const actual=dayWindow(person,date,data().settings);
   if(!actual||actual.start!==next.start||actual.end!==next.end||actual.tol!==next.tolerance)throw Error('обновите график, чтобы получить подтверждённые рабочие часы.');
   ctx.notify?.('Рабочие часы обновлены');
  }catch(error){throw Error(saved?'Рабочие часы сохранены; '+error.message:error.message);}
  finally{workWindowSaving=false;host().dataset.workdaySaving='false';qa('.pw-day-boundary').forEach(el=>el.disabled=false);paintSaveState();}
 }
 function paintWindowPreview(lane,day,window,active){
  invalidatePlannerZoom(q('.pw-calendar-inner'));
  const held=active&&qa('.pw-day-boundary',lane).find(el=>el.dataset.boundary===active),fragment=document.createElement('template');
  fragment.innerHTML=plannerDayZonesHTML(lane.dataset.person,day.dataset.date,{start:Number(day.dataset.start),end:Number(day.dataset.end)},Number(day.dataset.scale),data(),actor(),window);
  // Touch events keep their original target until release; preserve the grip and its label.
  if(held){const next=qa('.pw-day-boundary',fragment.content).find(el=>el.dataset.boundary===active);if(next){for(const attr of next.attributes)held.setAttribute(attr.name,attr.value);q('small',held).textContent=q('small',next).textContent;next.remove();}}
  qa('.pw-zone,.calendar-boundary',lane).filter(el=>el!==held).forEach(el=>el.remove());lane.prepend(fragment.content);
  if(active)(held||qa('.pw-day-boundary',lane).find(el=>el.dataset.boundary===active))?.classList.add('is-dragging');
 }

 function dayBoundaryPointerDown(event,touch=null){
  if(!state||state.mode!=='graph'||dayless()||dialog?.open||actor().role!=='admin'||editor||gesture||workWindowSaving)return;
  const button=event.target.closest('.pw-day-boundary'),lane=button?.closest('.pw-lane'),day=button?.closest('.pw-day');if(!lane||!day)return;
  const person=button.dataset.person,date=button.dataset.date,boundary=button.dataset.boundary,current=dayWindow(person,date,data().settings);if(!current)return;
  const cal=q('.pw-calendar'),point=touch||event,pid=touch?touch.identifier:event.pointerId,initial=boundary==='start'?current.start:current.ceiling,startX=point.clientX,startY=point.clientY,scroll=cal.scrollTop,scale=Number(day.dataset.scale);
  let active=false,cancelled=false,finished=false,moved=false,value=initial,last=point,frame=null,timer=null,originX=startX,originY=startY,originScroll=scroll;
  const pointOf=e=>touch?[...e.changedTouches].find(t=>t.identifier===pid):e.pointerId===pid?e:null;
  const paint=()=>{value=initial+(last.clientY-originY+cal.scrollTop-originScroll)/scale;const next=plannerWorkWindowChange(current,boundary,value);paintWindowPreview(lane,day,{start:next.start,end:next.end,tol:next.tolerance,ceiling:next.end+next.tolerance},boundary);};
  const abandon=()=>{cancelled=true;window.clearTimeout(timer);};
  const motion=(e,p)=>{if(!p||finished)return;const unchanged=p.clientX===last.clientX&&p.clientY===last.clientY;last=p;if(!active){if(Math.hypot(p.clientX-startX,p.clientY-startY)>8)abandon();return;}e.preventDefault();if(!moved&&Math.hypot(p.clientX-originX,p.clientY-originY)<4||moved&&unchanged)return;moved=true;paint();};
  const move=e=>motion(e,pointOf(e));
  // Pointer coordinates arrive even below the browser's native touch-pan threshold.
  const preciseTouch=e=>{if(e.pointerType==='touch'&&e.isPrimary!==false)motion(e,e);};
  const cleanup=()=>{
   if(finished)return;finished=true;window.clearTimeout(timer);if(frame!=null)window.cancelAnimationFrame(frame);
   document.removeEventListener(touch?'touchmove':'pointermove',move,true);if(touch)document.removeEventListener('pointermove',preciseTouch,true);document.removeEventListener(touch?'touchend':'pointerup',up,true);document.removeEventListener(touch?'touchcancel':'pointercancel',cancel,true);document.removeEventListener('keydown',escape,true);document.removeEventListener('contextmenu',context,true);cal.removeEventListener('scroll',onScroll);window.removeEventListener('blur',cancel);
   gesture=null;boundarySuppress=Date.now()+500;delete cal.dataset.boundaryDragging;delete lane.dataset.boundaryDragging;
   if(active)paintWindowPreview(lane,day,current);
  };
  const cancel=e=>{if(e?.pointerId!=null&&e.pointerId!==pid)return;cleanup();};
  const escape=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel();}};
  const context=e=>{if(!cancelled&&e.target.closest('.pw-day-boundary'))e.preventDefault();};
  const onScroll=()=>{if(!active)abandon();};
  const up=async e=>{const p=pointOf(e);if(!p||finished)return;last=p;const distance=Math.hypot(p.clientX-originX,p.clientY-originY),tapped=!active&&!cancelled&&distance<=8;if(active&&distance>=4)moved=true;if(active||tapped)e.preventDefault();if(active&&moved)paint();cleanup();if(tapped){workDayDialog(person,date);return;}if(active&&moved)try{await saveWorkWindow(person,date,boundary,value);}catch(error){notify(error.message);}};
  const tick=()=>{if(finished||!active)return;if(moved){const box=cal.getBoundingClientRect(),head=q('.pw-crew-head').offsetHeight,minimum=Math.max(0,day.offsetTop-head),maximum=Math.max(minimum,day.offsetTop+day.offsetHeight-cal.clientHeight);if(last.clientY<box.top+head+28)cal.scrollTop=Math.max(minimum,cal.scrollTop-8);else if(last.clientY>box.bottom-28)cal.scrollTop=Math.min(maximum,cal.scrollTop+8);paint();}frame=window.requestAnimationFrame(tick);};
  gesture={kind:'workday',cancel};
  // Native touch scrolling stays available until a stationary hold activates the drag.
  // A non-passive touchmove then takes over that gesture; changing touch-action mid-touch cannot do this.
  document.addEventListener(touch?'touchmove':'pointermove',move,{capture:true,passive:false});if(touch)document.addEventListener('pointermove',preciseTouch,{capture:true,passive:false});document.addEventListener(touch?'touchend':'pointerup',up,{capture:true,passive:false});document.addEventListener(touch?'touchcancel':'pointercancel',cancel,true);document.addEventListener('keydown',escape,true);document.addEventListener('contextmenu',context,true);cal.addEventListener('scroll',onScroll,{passive:true});window.addEventListener('blur',cancel);
  timer=window.setTimeout(()=>{if(finished||cancelled||!lane.isConnected)return;originX=last.clientX;originY=last.clientY;originScroll=cal.scrollTop;active=true;cal.dataset.boundaryDragging=boundary;lane.dataset.boundaryDragging=boundary;paint();frame=window.requestAnimationFrame(tick);},450);
 }

 // Неделя шкалой (п. 18): брусок задания или дороги переносится между днями и по времени —
 // та же проверка, предпросмотр и сохранение, что в дне. Событие в неделе выбирается нажатием.
 function weekPointerDown(event){
  if(state.mobile||event.button>0||editor||event.ctrlKey||event.metaKey||event.shiftKey)return false;
  const card=event.target.closest('.pw-week-scale .pw-plan');if(!card)return false;
  const group=data().groups.find(g=>g.source_key===card.dataset.key),part=group?.parts.find(p=>p.id===card.dataset.part);
  if(!group||!part||group.kind==='event'||store.editIssue(group))return false;
  const column=card.closest('.pw-week-col'),offset=event.clientY-(column.getBoundingClientRect().top+(part.start-Number(column.dataset.start))*Number(column.dataset.scale)),x0=event.clientX,y0=event.clientY,pid=event.pointerId;
  let moved=false,changed=null,moveError='',swapTo=null;
  const move=e=>{if(e.pointerId!==pid)return;if(!moved&&Math.hypot(e.clientX-x0,e.clientY-y0)<4)return;moved=true;e.preventDefault();
   const hit=document.elementFromPoint(e.clientX,e.clientY),target=hit?.closest('.pw-week-col');if(!target)return;
   const box=target.getBoundingClientRect(),start=Math.max(0,Math.min(23.75,plannerSnap(Number(target.dataset.start)+(e.clientY-offset-box.top)/Number(target.dataset.scale))));
   try{const swap=laneTransfer(group,part,card.dataset.person,hit.closest('.pw-lane'));swapTo=swap?.group?swap.to:null;if(swap?.refusal){changed=null;moveError=swap.refusal;drawRefusal(target.dataset.date,swap.to,start,part.end-part.start,swap.short);return;}
    changed=swap?[moveAtTime(swap.group,part,target.dataset.date,start,data().settings,actor().role==='admin')]:moveChanges(group,part,target.dataset.date,start);moveError='';drawGhosts(changed,!!plannerChangeIssue(changed,data(),actor()));}catch(error){changed=null;moveError=error.message;qa('.pw-ghost').forEach(n=>n.remove());}};
  const cleanup=()=>{document.removeEventListener('pointermove',move,true);document.removeEventListener('pointerup',up,true);document.removeEventListener('pointercancel',cancel,true);document.removeEventListener('keydown',escape,true);gesture=null;qa('.pw-ghost').forEach(n=>n.remove());if(moved)planDragClick=Date.now()+350;};
  const cancel=()=>{cleanup();paintSelection();};const escape=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel();}};
  const up=async e=>{if(e.pointerId!==pid)return;cleanup();if(!moved)return;e.preventDefault();if(changed){try{await applyChanges(changed,swapTo?'Передача части другому участнику':'Перенос части в неделе');handOver(group,swapTo);}catch(error){notify(error.message);paintSelection();}}else if(moveError)notify(moveError);};
  gesture={cancel};document.addEventListener('pointermove',move,{capture:true,passive:false});document.addEventListener('pointerup',up,true);document.addEventListener('pointercancel',cancel,true);document.addEventListener('keydown',escape,true);
  return true;
 }
 // После передачи выбор остаётся на этой части — уже на дорожке того, кому её передали.
 function handOver(group,to){if(to&&state.selection?.source_key===group.source_key){state.selection.person=to;paintSelection();}}
 // «Неделя шкалой»: события — как в дне (протянуть по пустому месту, тянуть карточку); бруски заданий и дорог — weekPointerDown.
 // Протянули с пустого места в другой день — это уже отсутствие на несколько дней, как в списке недели.
 function weekDown(event){
  if(state.mobile)return absence.weekDown(event);
  const lane=event.target.closest?.('.pw-week-col .pw-lane'),onAbsence=!!event.target.closest('.pw-absence');
  if(lane&&onAbsence&&actor().role==='admin'&&!editor&&event.pointerType!=='touch')return events.pointerDown(event);
  const empty=lane&&!event.target.closest('.pw-plan,.pw-plan-hit,.pw-fact-hit,.pw-fact-mark,.pw-ghost,.pw-absence,button,a,input,select,textarea,[data-pw]');
  if(!empty)return (!editor&&events.pointerDown(event))||weekPointerDown(event);
  if(editor||event.pointerType==='touch'||!events.pointerDown(event))return absence.weekDown(event);
  const pid=event.pointerId,date=lane.closest('.pw-week-col').dataset.date;
  const off=()=>{document.removeEventListener('pointermove',watch,true);document.removeEventListener('pointerup',off,true);document.removeEventListener('pointercancel',off,true);};
  const watch=e=>{if(e.pointerId!==pid)return;const over=document.elementFromPoint(e.clientX,e.clientY)?.closest('.pw-week-col');if(!over||over.dataset.date===date)return;off();gesture?.cancel?.();absence.weekDown(event);};
  document.addEventListener('pointermove',watch,true);document.addEventListener('pointerup',off,true);document.addEventListener('pointercancel',off,true);
  return true;
 }
 function pointerDown(event){if(state&&data()&&event.target.closest?.('.pw-tray-chip,details[data-queue=unplanned] [data-pw=entity][data-kind=order]')){trayPointerDown(event);return;}if(!dialog?.open&&state&&dayless()&&data()&&state.mode==='graph'&&!gesture&&weekDown(event))return;if(dialog?.open||state&&dayless())return;if(event.button>0||!data()||gesture||state.mode!=='graph')return;if(event.target.closest('.pw-day-boundary')){if(event.pointerType!=='touch'&&event.isPrimary!==false)dayBoundaryPointerDown(event);return;}if(event.target.closest('.pw-cut-line'))return cutPointerDown(event);if(!editor&&events.pointerDown(event))return;const grip=event.target.closest('[data-pw=drag-grip]'),card=event.target.closest('.pw-plan');if(!grip&&(!card||state.mobile||editor))return;let group=grip?selectedGroup():data().groups.find(g=>g.source_key===card.dataset.key),part=grip?selectedPart():group?.parts.find(p=>p.id===card.dataset.part);if(!group||!part||store.editIssue(group))return;
  if(event.ctrlKey||event.metaKey||event.shiftKey)return;event.preventDefault();if(card){const included=selectionParts().some(x=>x.group.source_key===group.source_key&&x.chain.some(p=>p.id===part.id));if(state.selecting&&!included)return;if(!state.selecting)pickPart(card.dataset,false);else{state.selection={kind:groupKind(group),id:groupEntity(group),source_key:group.source_key,part_id:part.id,person:card.dataset.person};}}const person=state.selection.person,contextWasOpen=state.contextOpen,section=qa('.pw-day').find(d=>d.dataset.date===part.date),body=q('.pw-day-body',section),offset=event.clientY-body.getBoundingClientRect().top-(part.start-Number(section.dataset.start))*Number(section.dataset.scale||state.scale),startX=event.clientX,startY=event.clientY,pid=event.pointerId;let changed=null,moved=false,lastEvent=event,frame=null,moveError='',enteredGrid=!grip,swapTo=null;
  const move=e=>{if(e.pointerId!==pid)return;lastEvent=e;if(!moved&&Math.hypot(e.clientX-startX,e.clientY-startY)<4)return;moved=true;e.preventDefault();if(state.contextOpen&&state.mobile){state.contextOpen=false;paintContext();}const y=e.clientY-offset,target=document.elementFromPoint(e.clientX,y),day=qa('.pw-day').find(d=>{const box=q('.pw-day-body',d).getBoundingClientRect();return y>=box.top&&y<box.bottom;});if(!day)return;const targetCard=target?.closest('.pw-plan');try{if(!state.selecting&&targetCard?.dataset.key===group.source_key&&targetCard.dataset.part!==part.id&&!plannerPartChain(group,part.id).some(p=>p.id===targetCard.dataset.part)){swapTo=null;changed=[joinPlannerParts(group,part.id,targetCard.dataset.part,data().settings)];}else{const start=Math.max(0,Math.min(23.75,plannerSnap(Number(day.dataset.start)+(y-q('.pw-day-body',day).getBoundingClientRect().top)/Number(day.dataset.scale||state.scale)))),swap=grip||state.mobile?null:laneTransfer(group,part,person,document.elementFromPoint(e.clientX,e.clientY)?.closest('.pw-day .pw-lane'));swapTo=swap?.group?swap.to:null;if(swap?.refusal){changed=null;moveError=swap.refusal;drawRefusal(day.dataset.date,swap.to,start,part.end-part.start,swap.short);return;}changed=swap?[moveAtTime(swap.group,part,day.dataset.date,start,data().settings,actor().role==='admin')]:moveChanges(group,part,day.dataset.date,start);}moveError='';drawGhosts(changed,!!plannerChangeIssue(changed,data(),actor()));}catch(error){changed=null;moveError=error.message;qa('.pw-ghost').forEach(n=>n.remove());}};
  const tick=()=>{if(!gesture)return;const cal=q('.pw-calendar'),rect=cal.getBoundingClientRect(),bar=state.mobile?q('.app>.pw-selection-actions'):null,top=rect.top+(q('.pw-crew-head')?.offsetHeight||0),bottom=Math.min(rect.bottom,bar&&!bar.hidden?bar.getBoundingClientRect().top:rect.bottom);
   // A drag can start from the selection row above the grid or the phone action bar over it: edge scrolling waits until the pointer is over the visible hours.
   // A drag from the selection bar must first reach the grid's calm middle; only then do its edges scroll.
    if(lastEvent.clientY>=top+40&&lastEvent.clientY<=bottom-35)enteredGrid=true;
   if(moved){if(enteredGrid&&lastEvent.clientY<top+40)cal.scrollTop-=10;else if(enteredGrid&&lastEvent.clientY>bottom-35)cal.scrollTop+=10;move(lastEvent);}frame=requestAnimationFrame(tick);};
  const cleanup=(restoreContext=true)=>{document.removeEventListener('pointermove',move,true);document.removeEventListener('pointerup',up,true);document.removeEventListener('pointercancel',cancel,true);document.removeEventListener('keydown',escape,true);window.removeEventListener('blur',cancel);if(frame!=null)window.cancelAnimationFrame(frame);gesture=null;qa('.pw-ghost').forEach(n=>n.remove());suppressClick=Date.now()+300;if(moved)planDragClick=Date.now()+350;state.contextOpen=restoreContext?contextWasOpen:false;paintContext();paintSelection();};
  const cancel=()=>{cleanup();paintSelection();};const escape=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel();}};const up=async e=>{if(e.pointerId!==pid)return;e.preventDefault();cleanup(!moved);if(moved&&changed){try{await applyChanges(changed,state.selecting?'Совместный перенос выбранных брусков':swapTo?'Передача части другому участнику':'Перенос или сцепление части');handOver(group,swapTo);}catch(error){notify(error.message);paintSelection();}}else if(moved&&moveError)notify(moveError);else pickPart({key:group.source_key,part:part.id,person},state.selecting);};
  gesture={cancel};document.addEventListener('pointermove',move,{capture:true,passive:false});document.addEventListener('pointerup',up,true);document.addEventListener('pointercancel',cancel,true);document.addEventListener('keydown',escape,true);window.addEventListener('blur',cancel);frame=requestAnimationFrame(tick);
 }
 document.addEventListener('click',event=>{if(!state||!event.target.closest('#canonicalPlannerHost,.pw-dialog'))return;click(event);});
 document.addEventListener('pointerdown',event=>{if(state)keyboard.pointer(event);menu.pointerdown(event);if(state?.viewMenu&&!event.target.closest?.('.pw-view'))viewMenu(false);if(event.target.closest('#canonicalPlannerHost')){if(event.target.closest('.sheet-handle'))sheetPointerDown(event);else pointerDown(event);}});
 document.addEventListener('pointermove',event=>{if(state&&event.target.closest?.('#canonicalPlannerHost'))events.hover(event);},{passive:true});
 // Дни рядом: наведение или фокус на карточке человека подсвечивает его дорожки во всех днях.
 const highlightPerson=id=>qa('.pw-week-scale .pw-lane').forEach(l=>l.classList.toggle('pw-lane-hl',!!id&&l.dataset.person===id));
 const crewOf=target=>target?.closest?.('#canonicalPlannerHost .pw-crew-week .pw-crew');
 document.addEventListener('pointerover',event=>{if(state)highlightPerson(crewOf(event.target)?.dataset.person||null);},{passive:true});
 document.addEventListener('focusin',event=>{if(!state)return;highlightPerson(crewOf(event.target)?.dataset.person||null);if(host()?.contains(event.target))keyboard.focusin(event);});document.addEventListener('pointerout',event=>{if(!event.relatedTarget?.closest?.('#canonicalPlannerHost'))events.hideHint();});document.addEventListener('contextmenu',event=>{if(state&&menu.contextmenu(event))return;events.contextMenu(event);});document.addEventListener('scroll',event=>menu.scroll(event),{capture:true,passive:true});window.addEventListener('resize',()=>menu.close(false));
 document.addEventListener('touchstart',event=>{if(gesture?.kind==='workday'&&event.touches.length>1){gesture.cancel();return;}if(event.touches.length===1&&event.target.closest('#canonicalPlannerHost .pw-day-boundary'))dayBoundaryPointerDown(event,event.changedTouches[0]);},{capture:true,passive:true});
 document.addEventListener('input',event=>{const input=event.target;if(input.matches('[data-pw-scale]')){if(editor||gesture)return;zoomTo(100-Number(input.value));if(dialog?.open)qa('[data-pw-scale-label]',dialog).forEach(e=>e.textContent=plannerScaleLabel(state));return;}if(input.matches('[data-pw-source-search]'))qa('.pw-entity-link',input.parentElement).forEach(row=>row.hidden=!row.textContent.toLocaleLowerCase().includes(input.value.toLocaleLowerCase()));if(input.matches('[data-pw-person-search]'))qa('.pw-person',input.closest('[data-pw-people]')).forEach(row=>row.hidden=!row.textContent.toLocaleLowerCase().includes(input.value.toLocaleLowerCase()));});
 document.addEventListener('change',async event=>{if(!state||!host().contains(event.target))return;if(event.target.matches('[data-pw-fact],[data-pw-colleagues],[data-pw-view]')&&(editor||gesture)&&!await leave()){event.target.checked=event.target.matches('[data-pw-fact]')?state.showFact:event.target.matches('[data-pw-view]')?!!state[event.target.dataset.pwView]:state.colleagues;return;}if(event.target.matches('[data-pw-view]')){const key=event.target.dataset.pwView;if(!['showFact','hideOffHours','showLegend'].includes(key))return;state[key]=event.target.checked&&(key==='showFact'||actor().role!=='engineer');if(key==='showFact'&&!state.showFact&&state.selection?.kind==='fact'){state.selection=null;state.contextOpen=false;}if(dialog?.open&&dialog.contains(event.target)){viewPending=true;persist();return;}render();q(`[data-pw-view="${key}"]`)?.focus({preventScroll:true});return;}if(event.target.matches('[data-pw-fact]')){state.showFact=event.target.checked;if(!state.showFact&&state.selection?.kind==='fact'){state.selection=null;state.contextOpen=false;}persist();render();q('[data-pw-fact]')?.focus({preventScroll:true});}else if(event.target.matches('[data-pw-colleagues]')){state.colleagues=event.target.checked;render();}});
 document.addEventListener('keydown',async event=>{if(state)keyboard.key();const undoKey=(event.ctrlKey||event.metaKey)&&!event.altKey&&['KeyZ','KeyY'].includes(event.code);if(!state||event.defaultPrevented||!host().contains(event.target)&&!dialog?.contains(event.target)&&!(undoKey&&event.target===document.body&&host().getClientRects().length))return;if(!dialog?.open&&menu.keydown(event))return;if(dialog?.open){if(event.key==='Escape'){event.preventDefault();event.stopPropagation();await dialog.requestDiscard();}return;}if(event.key==='Escape'&&state.viewMenu){event.preventDefault();viewMenu(false,true);return;}
  // Ctrl + Z / Ctrl + Shift + Z — по коду клавиши, чтобы работало и в русской раскладке; в полях ввода — их собственная отмена.
  if((event.ctrlKey||event.metaKey)&&!event.altKey&&['KeyZ','KeyY'].includes(event.code)&&!event.target.closest?.('input,textarea,select,[contenteditable=true]')&&!editor&&!gesture){const back=event.code==='KeyY'||event.shiftKey;if(back?store.canRedo:store.state.canUndo){event.preventDefault();try{back?await redo():await undo();}catch(error){notify(error.message);}}return;}
  if(keyboard.keydown(event))return;if(await events.keydown(event))return;if(await absence.keydown(event))return;const dayBoundary=event.target.closest('.pw-day-boundary');if(dayBoundary&&['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();event.stopPropagation();if(editor||gesture||workWindowSaving)return;const current=Number(dayBoundary.getAttribute('aria-valuenow')),value=event.key==='Home'?Number(dayBoundary.getAttribute('aria-valuemin')):event.key==='End'?Number(dayBoundary.getAttribute('aria-valuemax')):current+(['ArrowUp','ArrowLeft'].includes(event.key)?-.25:.25);saveWorkWindow(dayBoundary.dataset.person,dayBoundary.dataset.date,dayBoundary.dataset.boundary,value).catch(error=>notify(error.message));return;}if(event.target.closest('.pw-tabs')&&['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();if(!await leave())return;state.mode=event.key==='Home'?'graph':event.key==='End'?'stats':state.mode==='graph'?'stats':'graph';if(state.mode==='stats')state.contextOpen=false;render();q('#pw-tab-'+state.mode)?.focus();return;}if(event.key==='Escape'){if(gesture)gesture.cancel();else if(editor)cancelEditor();else{state.selecting=false;state.multiParts=[];state.selection=null;state.contextOpen=false;paintContext();paintSelection();}event.preventDefault();}});
 new window.MutationObserver(()=>{if(host())host().dataset.theme=document.documentElement.dataset.theme||'dark';}).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
 window.addEventListener('online',()=>{if(state){if(editor||gesture){notify('Связь восстановлена. Примените или отмените предпросмотр, затем обновите график.');return;}store.flush().then(()=>render());}});window.addEventListener('resize',()=>{if(!state||!data())return;const mobile=(host().clientWidth||window.innerWidth)<=760;if((mobile!==state.mobile||Math.abs((host().clientWidth||window.innerWidth)-state.width)>.5)&&!editor&&!gesture)render();else positionFloating();});setInterval(()=>{if(state&&host()?.closest('.view.active')){paintNow();paintMyDay(true);}},60000);
 return {open,refresh,leave,isDirty:()=>!!editor||!!gesture,get state(){return state;},get store(){return store;},get events(){return events;},get absence(){return absence;}};
}
