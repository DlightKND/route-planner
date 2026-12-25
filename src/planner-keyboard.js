// Клавиатура графика (п. 12 оценки). Весь график — одна остановка Tab: tabindex="0" только у одного элемента,
// остальные доступны стрелками по их месту на сетке. Колонка — дорожка человека (в неделе шкалой — дорожка
// человека в дне); сверху вниз: шапка людей, строка дня, ночь, бруски и факт по часам, ночь снизу.
// Alt + стрелки переносят брусок или событие предпросмотром, Enter сохраняет одним изменением, Esc отменяет.
import {plannerDate,plannerClock} from './core/planner-workspace.js';
import {plannerEventMoved} from './core/planner-events.js';

export const PLANNER_NAV_KEYS=['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown'];
const ARROWS=PLANNER_NAV_KEYS.slice(0,4);
const FOCUSABLE='a[href],button,[tabindex]';
// Границы рабочего дня — ползунки со своими стрелками: их часы меняются окном «Рабочие часы» из строки дня.
// Попадание по плану на телефоне повторяет брусок под ним. Обоим tabindex="-1" в разметке.
const SKIP='[data-pw=workday-boundary],[data-pw=pick-plan],input,select,textarea,[contenteditable=true]';
const OUTSIDE='[hidden],[inert],[aria-hidden=true],.pw-ghost,[role=menu],[role=dialog],dialog';
const SECTION='.pw-day[data-date],.pw-week-col[data-date],.pw-week-day[data-date]';

export function plannerNavElements(root){
 return root?[...root.querySelectorAll(FOCUSABLE)].filter(el=>el!==root&&!el.disabled&&!el.matches(SKIP)&&!el.closest(OUTSIDE)):[];
}
// Логическое место элемента: cols — колонки, которые он занимает; y — порядок сверху вниз; band — день (в неделе
// шкалой все дни на одной шкале часов, band 0); tier: 0 шапка, 1 строка дня, 2 ночь, 3 бруски и факт.
export function plannerNavItems(root,elements=plannerNavElements(root)){
 if(!root)return [];
 const week=!!root.querySelector('.pw-week-scale'),sections=[...root.querySelectorAll(SECTION)],dates=[...new Set(sections.map(s=>s.dataset.date))].sort();
 const people=[...new Set([...root.querySelectorAll('.pw-lane[data-person]')].map(l=>l.dataset.person))],count=people.length;
 const width=Math.max(1,week?Math.max(1,dates.length)*count:count),all=[...Array(width).keys()];
 const colOf=(date,person)=>{const p=people.indexOf(person);return p<0?null:week?Math.max(0,dates.indexOf(date))*count+p:p;};
 const personCols=person=>{const p=people.indexOf(person);return p<0?all:week?dates.map((_,i)=>i*count+p):[p];};
 const dateCols=date=>week&&count?people.map((_,p)=>Math.max(0,dates.indexOf(date))*count+p):all;
 return elements.map((el,seq)=>{
  const section=el.closest(SECTION),lane=section&&count?el.closest('.pw-lane[data-person]'):null,person=el.dataset.person||lane?.dataset.person||null,date=section?.dataset.date||el.dataset.date||null;
  const kind=el.dataset.pw||'';
  if(!date)return {el,seq,kind,cols:person?personCols(person):all,y:-1e6+seq,band:-1,tier:0,date:null,person,hour:null};
  const band=week?0:Math.max(0,dates.indexOf(date)),base=band*1000;
  // Шапка дня недели стоит над колонками дней, вне их разметки: она — строка своего дня.
  if(!section)return {el,seq,kind,cols:person?[colOf(date,person)??0]:dateCols(date),y:base+1,band,tier:1,date,person,hour:null};
  if(lane){const own=el.dataset.start,start=own!=null&&own!==''?Number(own):Number(section.dataset.start||0)+(parseFloat(el.style.top)||0)/(Number(section.dataset.scale)||1),hour=Number.isFinite(start)?start:0;return {el,seq,kind,cols:[colOf(date,person)],y:base+10+hour*10,band,tier:3,date,person,hour};}
  const night=kind==='night',col=person?colOf(date,person):null;
  return {el,seq,kind,cols:col!=null?[col]:dateCols(date),y:base+(night?(el.dataset.edge==='bottom'?400:5):kind==='day-toggle'?1:3),band,tier:night?2:1,date,person,hour:null};
 });
}
const earlier=(a,b)=>a.y<b.y||a.y===b.y&&a.seq<b.seq;
const first=list=>list.reduce((best,i)=>!best||earlier(i,best)?i:best,null);
const last=list=>list.reduce((best,i)=>!best||earlier(best,i)?i:best,null);
const place=(item,col)=>item?{item,col:item.cols.includes(col)?col:item.cols[0]}:null;
// Куда уходит фокус по клавише. memory — колонка, из которой пришли на общий элемент (ночь, строку дня недели).
export function plannerNavTarget(items,current,key,memory){
 if(!current)return null;
 const col=current.cols.includes(memory)?memory:current.cols[0],others=items.filter(i=>i!==current),inCol=c=>others.filter(i=>i.cols.includes(c));
 if(key==='ArrowDown')return place(first(inCol(col).filter(i=>earlier(current,i))),col);
 if(key==='ArrowUp')return place(last(inCol(col).filter(i=>earlier(i,current))),col);
 if(key==='Home'||key==='End'){
  // Начало и конец дня в этой колонке: первый и последний брусок или факт; в пустом дне — его строки.
  const day=[current,...inCol(col)].filter(i=>i.band===current.band),lane=day.filter(i=>i.tier===3),list=lane.length?lane:day,target=key==='Home'?first(list):last(list);
  return target===current?null:place(target,col);
 }
 if(key==='ArrowLeft'||key==='ArrowRight'){
  // Соседняя дорожка в том же дне: сначала такой же элемент (брусок к бруску), пустые дорожки пропускаются.
  const step=key==='ArrowRight'?1:-1,width=Math.max(...items.flatMap(i=>i.cols))+1,distance=i=>Math.abs(i.y-current.y);
  // Шапка людей — одна строка в порядке людей (в неделе шкалой карточки людей не совпадают с колонками дней).
  if(current.tier===0){const row=items.filter(i=>i.tier===0).sort((a,b)=>a.seq-b.seq),target=row[row.indexOf(current)+step];return target?{item:target,col:target.cols.reduce((best,c)=>Math.abs(c-col)<Math.abs(best-col)||Math.abs(c-col)===Math.abs(best-col)&&(c-col)*step>0?c:best,target.cols[0])}:null;}
  const near=list=>list.reduce((best,i)=>!best||distance(i)<distance(best)||distance(i)===distance(best)&&earlier(i,best)?i:best,null);
  const scan=test=>{for(let c=col+step;c>=0&&c<width;c+=step){if(current.cols.includes(c))continue;const list=inCol(c).filter(i=>!i.cols.includes(col)&&i.band===current.band&&test(i));if(list.length){const item=near(list);return {item,col:item.cols.length>1?item.cols[0]:c};}}return null;};
  return scan(i=>i.kind===current.kind)||scan(i=>i.tier===current.tier)||scan(()=>true);
 }
 if(key==='PageDown'||key==='PageUp'){
  // Соседний день того же человека — ближайшее по часу.
  const down=key==='PageDown',person=current.person??others.find(i=>i.tier===3&&i.cols.includes(col))?.person;if(!person)return null;
  const lane=others.filter(i=>i.tier===3&&i.person===person&&(down?!current.date||i.date>current.date:current.date&&i.date<current.date)),dates=[...new Set(lane.map(i=>i.date))].sort(),date=down?dates[0]:dates.at(-1);if(!date)return null;
  const hour=current.hour??-1,gap=i=>Math.abs(i.hour-hour),target=lane.filter(i=>i.date===date).reduce((best,i)=>!best||gap(i)<gap(best)||gap(i)===gap(best)&&earlier(i,best)?i:best,null);
  return place(target,target.cols[0]);
 }
 return null;
}
// Шаг переноса: Alt + ↑/↓ — 15 минут (с Shift — час) по сетке шага, Alt + ←/→ — день.
export function plannerNudgeStep(at,key,shift=false){
 const step=shift?1:.25;
 if(key==='ArrowUp'||key==='ArrowDown'){const value=key==='ArrowDown'?Math.floor(at.start/step+1e-9)*step+step:Math.ceil(at.start/step-1e-9)*step-step;return {date:at.date,start:Math.max(0,Math.min(23.75,value))};}
 if(key==='ArrowLeft'||key==='ArrowRight')return {date:plannerDate(at.date,key==='ArrowRight'?1:-1),start:at.start};
 return {date:at.date,start:at.start};
}
const weekday=new Intl.DateTimeFormat('ru-RU',{weekday:'short',timeZone:'UTC'});
export function plannerNudgeDay(date){const [y,m,d]=date.split('-');const name=weekday.format(new Date(Date.UTC(+y,+m-1,+d))).replace('.','');return name.charAt(0).toUpperCase()+name.slice(1)+' '+d+'.'+m;}
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);

export function createPlannerKeyboard(api){
 let active=null,memory=0,remembered=null,refocus=false,observer=null;
 const root=()=>api.q('.pw-calendar'),rendered=el=>el.getClientRects().length>0;
 // Явный атрибут: у кнопки без него tabIndex и так 0, но остановка должна читаться в разметке.
 const stop=(el,on)=>{const value=on?'0':'-1';if(el.getAttribute('tabindex')!==value)el.setAttribute('tabindex',value);};
 const dateOf=el=>el.closest(SECTION)?.dataset.date||el.dataset.date||'';
 const describe=el=>({pw:el.dataset.pw||'',key:el.dataset.key||'',part:el.dataset.part||'',person:el.dataset.person||'',date:dateOf(el),edge:el.dataset.edge||'',facts:el.dataset.facts||''});
 const matches=(el,d)=>{const e=describe(el);return Object.keys(d).every(k=>e[k]===d[k]);};
 const nudging=()=>api.editor()?.mode==='nudge';
 function announce(text){const node=api.q('#pw-keys-live');if(node)node.textContent=text;}
 // Кому достаётся остановка Tab: тот же элемент после перерисовки → выбранный брусок → брусок, где он был
 // (после переноса у части может смениться id) → первый брусок сегодня в первой дорожке → первый элемент.
 function choose(list){
  // Ночь после раскрытия меняет край, у факта меняется состав: тогда тот же вид элемента в том же месте.
  if(remembered){const {pw,key,part,person,date}=remembered,same=list.find(el=>matches(el,remembered))||list.find(el=>matches(el,{pw,key,part,person,date}));if(same)return same;}
  const s=api.state()?.selection;if(s?.part_id){const bar=list.find(el=>el.dataset.pw==='part'&&el.dataset.key===s.source_key&&el.dataset.part===s.part_id&&(!s.person||el.dataset.person===s.person));if(bar)return bar;}
  if(remembered?.pw==='part'){const bar=list.find(el=>el.dataset.pw==='part'&&el.dataset.key===remembered.key&&el.dataset.person===remembered.person);if(bar)return bar;}
  const items=plannerNavItems(root(),list),bars=items.filter(i=>i.el.dataset.pw==='part'),today=api.today?.(),pool=(bars.length?bars:items).filter(i=>rendered(i.el)),order=(a,b)=>a.band-b.band||a.cols[0]-b.cols[0]||a.y-b.y||a.seq-b.seq;
  const pick=pool.filter(i=>i.date===today).sort(order)[0]||pool.sort(order)[0];
  return pick?.el||list.find(rendered)||null;
 }
 function paint(){
  const cal=root();if(!cal)return;const list=plannerNavElements(cal);
  let next=active?.isConnected&&list.includes(active)&&rendered(active)?active:choose(list);
  if(next&&!rendered(next))next=list.find(rendered)||null;
  for(const el of list)stop(el,el===next);
  stop(cal,!next);active=next;
  if(nudging()&&!api.q('.pw-nudge'))preview();
 }
 // Перерисовка части графика (ночь, масштаб, события) приносит новые кнопки: остановка Tab остаётся одна.
 function watch(){
  observer?.disconnect();const cal=root();if(!cal||!window.MutationObserver)return;
  observer=new window.MutationObserver(records=>{if(active&&!active.isConnected||records.some(r=>[...r.addedNodes].some(n=>n.nodeType===1&&(n.matches(FOCUSABLE)||n.querySelector(FOCUSABLE)))))paint();});
  observer.observe(cal,{childList:true,subtree:true});
 }
 // Перед полной перерисовкой: был ли фокус в графике и на чём.
 function snapshot(){const el=document.activeElement,cal=root();const inside=!!cal&&cal.contains(el)&&el!==cal;if(inside)remembered=describe(el);return inside;}
 function restore(inside){
  active=null;paint();watch();
  // После щелчка мышью график не прокручивается: брусок под указателем и так на экране.
  if((inside||refocus)&&active){active.focus({preventScroll:true});if(!pointing())reveal(active);}
  refocus=false;
 }
 // Чем пользуются сейчас — клавиатурой или указателем: data-input="pointer" на хосте от нажатия мыши, пера или
 // касания до первой клавиши. Кольцо фокуса и подсказка клавиш в графике — только без него. Свой признак, а не
 // :focus-visible: у бруска перетаскивание отменяет pointerdown, и браузер сам угадывает, откуда фокус, по-разному.
 const pointing=()=>api.host()?.dataset.input==='pointer';
 function key(){const h=api.host();if(h&&'input' in h.dataset)delete h.dataset.input;}
 // Мышь и перо: брусок, факт или шапка под указателем сразу получают фокус, и клавиши работают после щелчка.
 // Сам браузер его не ставит: перетаскивание отменяет pointerdown бруска, а Safari не фокусирует кнопки щелчком.
 function pointer(event){
  const h=api.host();if(h&&h.dataset.input!=='pointer')h.dataset.input='pointer';
  if(event.pointerType==='touch'||event.button>0)return;
  // Ближайший фокусируемый под указателем — тот, что ходит стрелками (ползунок границы и поля ввода — нет).
  const cal=root(),el=event.target?.closest?.(FOCUSABLE);
  if(!cal||!el||el===cal||!cal.contains(el)||el.disabled||el.matches(SKIP)||el.closest(OUTSIDE))return;
  if(document.activeElement!==el)el.focus({preventScroll:true});
 }
 // В поле зрения графика, не под липкими шапкой людей, строкой дня и колонкой часов и не под подсказкой клавиш внизу.
 // Свой расчёт, а не scroll-margin: поля прокрутки сдвигали бы и прокрутку мышью и фокусом браузера.
 function reveal(el){
  const cal=root();if(!cal||!rendered(el))return;const box=el.getBoundingClientRect(),view=cal.getBoundingClientRect();
  const head=(api.q('.pw-crew-head')?.offsetHeight||0)+(api.q('.pw-day-bar')?.offsetHeight||0),gutter=parseFloat(window.getComputedStyle(api.host()).getPropertyValue('--pw-gutter'))||68;
  // На телефоне снизу поверх графика — строка действий (и переноса) выбранного бруска.
  const hint=api.q('.pw-keys-hint')?.offsetHeight||0,cover=api.q('.app.mobile>.pw-selection-actions')?.getBoundingClientRect(),top=view.top+head+8,left=view.left+gutter+8,right=view.right-16;
  const bottom=Math.min(view.bottom-(hint?hint+20:16),cover&&cover.height?cover.top-8:Infinity);
  // Высокий брусок — не выше его верха: начало остаётся на экране.
  if(box.top<top)cal.scrollTop-=top-box.top;else if(box.bottom>bottom)cal.scrollTop+=Math.min(box.bottom-bottom,box.top-top);
  if(box.left<left)cal.scrollLeft-=left-box.left;else if(box.right>right)cal.scrollLeft+=Math.min(box.right-right,box.left-left);
 }
 function focusin(event){
  const el=event.target,cal=root();if(!cal||el===cal||!cal.contains(el)||!plannerNavElements(cal).includes(el))return;
  if(active&&active!==el&&active.isConnected)stop(active,false);stop(el,true);stop(cal,false);active=el;remembered=describe(el);
  const item=plannerNavItems(cal).find(i=>i.el===el);if(item?.cols.length===1)memory=item.cols[0];
 }
 function go(event){
  const cal=root(),items=plannerNavItems(cal),current=items.find(i=>i.el===event.target);if(!current)return false;
  let pool=items,result=plannerNavTarget(pool,current,event.key,memory);
  while(result&&!rendered(result.item.el)){pool=pool.filter(i=>i!==result.item);result=plannerNavTarget(pool,current,event.key,memory);}
  if(!result)return false;
  memory=result.col;const el=result.item.el;if(active&&active!==el)stop(active,false);stop(el,true);active=el;remembered=describe(el);el.focus({preventScroll:true});reveal(el);return true;
 }
 // Изменения предпросмотра: событие — своим переносом, брусок — как перетаскивание (вместе с выбором и цепочкой).
 function changes(ed=api.editor()){
  const group=api.data().groups.find(g=>g.source_key===ed.key),part=group?.parts.find(p=>p.id===ed.part);if(!group||!part)throw Error('Брусок уже изменён. Обновите график.');
  return group.kind==='event'?[plannerEventMoved(group,ed.date,ed.start)]:api.moveChanges(group,part,ed.date,ed.start);
 }
 const byTime=(a,b)=>a.date.localeCompare(b.date)||a.start-b.start;
 // Где часть окажется на самом деле: рабочий календарь сдвигает начало в рабочие часы и переносит хвост на следующий день.
 function settle(ed){try{const parts=(changes(ed).find(g=>g.source_key===ed.key)?.parts||[]).slice().sort(byTime),own=parts.find(p=>p.id===ed.part)||parts[0];return own?{date:own.date,start:own.start}:null;}catch{return null;}}
 function preview(){
  const ed=api.editor();api.qa('.pw-nudge').forEach(n=>n.remove());if(!ed||ed.mode!=='nudge')return;
  let list=[],issue='';try{list=changes();issue=api.issue(list);}catch(error){issue=error.message;}
  api.drawGhosts(list,!!issue);
  // Цепочка по рабочим дням — все её части: «Пн 05.10 · 15:15–17:00 → Вт 06.10 · 07:00–07:15».
  const parts=(list.find(g=>g.source_key===ed.key)?.parts||[]).slice().sort(byTime),label=p=>plannerNudgeDay(p.date)+' · '+plannerClock(p.start)+'–'+plannerClock(p.end);
  const when=parts.slice(0,2).map(label).join(' → ')+(parts.length>2?' → …':''),count=list.length>1?' · вместе с ещё '+(list.length-1):'';
  const node=document.createElement('section');node.className='schedule-floating pw-selection-actions pw-nudge';node.setAttribute('aria-label','Перенос с клавиатуры');
  node.innerHTML=`<div class="schedule-floating-main"><span class="pw-nudge-when"><b>Перенос</b> ${esc(when+count)}</span>${issue?`<span class="pw-nudge-issue">${esc(issue)}</span>`:''}<div class="pw-floating-buttons"><button type="button" class="btn ghost" data-pw="nudge-cancel">Отмена <kbd>Esc</kbd></button><button type="button" class="btn primary amber" data-pw="nudge-apply"${issue?' disabled':''}>Сохранить <kbd>Enter</kbd></button></div></div>`;
  (api.state().mobile?api.q('.app'):api.q('.focusbar')||api.q('.pw-body'))?.append(node);api.host().dataset.nudge='true';
  // Призрак на дорожке того, у кого фокус (или первый), — в поле зрения: следующий день может быть ниже экрана.
  const ghosts=api.qa('.pw-ghost:not(.leaving)'),own=ghosts.find(g=>g.closest('.pw-lane')?.dataset.person===active?.dataset.person)||ghosts[0];if(own)reveal(own);
  announce(issue?'Перенос: '+when+'. Нельзя сохранить: '+issue:'Перенос: '+when+count+'. Enter — сохранить, Escape — отменить.');
 }
 function nudge(bar,key,shift){
  const s=api.state(),group=api.data().groups.find(g=>g.source_key===bar.dataset.key),part=group?.parts.find(p=>p.id===bar.dataset.part);if(!group||!part)return;
  let ed=api.editor();
  if(ed&&!(ed.mode==='nudge'&&ed.key===group.source_key&&ed.part===part.id)){api.notify('Сначала сохраните или отмените начатый перенос.');return;}
  if(!ed){
   const issue=group.kind==='event'?(api.events.editable(group)?'':api.editIssue(group)||'Изменять это событие может администратор или автор.'):api.editIssue(group);if(issue){api.notify(issue);return;}
   if(s.selecting&&api.selectionParts().length){if(!api.selectionParts().some(x=>x.group.source_key===group.source_key&&x.chain.some(p=>p.id===part.id))){api.notify('Выбранные бруски переносятся вместе: перейдите на один из них.');return;}}
   else if(!(s.selection?.source_key===group.source_key&&s.selection?.part_id===part.id))api.pickPart({key:group.source_key,part:part.id,person:bar.dataset.person},false);
   ed={key:group.source_key,part:part.id,mode:'nudge',date:part.date,start:part.start};api.setEditor(ed);api.paintFloating();
  }
  // Шаг от того места, где часть видна; Alt + ←/→ пропускает нерабочие дни, куда часть встать не может.
  let next=plannerNudgeStep(ed,key,shift),landed=settle({...ed,...next});
  if(key==='ArrowLeft'||key==='ArrowRight')for(let i=0;i<6&&landed&&landed.date!==next.date;i++){next=plannerNudgeStep(next,key,shift);landed=settle({...ed,...next});}
  Object.assign(ed,landed||next);preview();
 }
 async function apply(){
  if(!nudging())return;let list;try{list=changes();}catch(error){api.notify(error.message);return;}
  const issue=api.issue(list);if(issue){announce('Нельзя сохранить: '+issue);api.notify(issue);return;}
  refocus=!!root()?.contains(document.activeElement)||!!document.activeElement?.closest?.('.pw-nudge');
  try{await api.applyChanges(list,list.every(g=>g.kind==='event')?'Перенос события с клавиатуры':'Перенос части с клавиатуры');announce('Перенос сохранён.');}
  catch(error){refocus=false;api.notify(error.message);}
 }
 // true — клавиша обработана (и отменено действие браузера). Вызывается до прочих обработчиков графика.
 function keydown(event){
  const s=api.state(),cal=root(),target=event.target;if(!s||s.mode!=='graph'||!cal||target.closest?.('input,textarea,select,[contenteditable=true]'))return false;
  const inside=cal.contains(target)&&target!==cal,mod=event.ctrlKey||event.metaKey;
  if(nudging()&&(inside||target.closest?.('.pw-nudge'))&&event.key==='Escape'&&!event.altKey&&!mod){event.preventDefault();api.cancelEditor();announce('Перенос отменён.');if(!inside)active?.focus({preventScroll:true});return true;}
  if(nudging()&&inside){
   if(event.key==='Enter'&&!event.altKey&&!mod&&!event.shiftKey){event.preventDefault();apply();return true;}
   if(!event.altKey&&!mod&&PLANNER_NAV_KEYS.includes(event.key)){event.preventDefault();announce('Сначала сохраните перенос — Enter — или отмените — Escape.');return true;}
  }
  // Alt + ←/→ в Chrome на Windows и Linux — «Назад» и «Вперёд» по истории: из графика и строки переноса не уводят.
  const history=event.altKey&&!mod&&(event.key==='ArrowLeft'||event.key==='ArrowRight');
  if(!inside||!plannerNavElements(cal).includes(target)){if(history&&(inside||target.closest?.('.pw-nudge')))event.preventDefault();return false;}
  if(event.altKey&&!mod&&ARROWS.includes(event.key)){
   event.preventDefault();const bar=target.matches('[data-pw=part]')?target:null;
   if(!bar){announce('Alt + стрелки переносят брусок плана или событие.');return true;}
   nudge(bar,event.key,event.shiftKey);return true;
  }
  if(event.altKey||mod||event.shiftKey||!PLANNER_NAV_KEYS.includes(event.key))return false;
  if(go(event)){event.preventDefault();return true;}
  return false;
 }
 return {paint,watch,snapshot,restore,focusin,pointer,key,keydown,preview,apply,changes,get active(){return active;}};
}
