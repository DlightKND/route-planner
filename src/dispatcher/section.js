// Диспетчер: общий шаблон раздела (31.12.2026, холст «Диспетчер: единый шаблон раздела»).
// Шесть вкладок — заявки, задания, выезды, журнал GPS, «Пора на ТО» и перепроверка — собираются
// из этих частей и одного файла стилей section.css. Здесь только разметка и общее поведение:
// меню, вид, быстрые фильтры, открытие строки, «Загрузить ещё». Данные, права и сохранение
// остаются у модулей вкладок.
import {journalIcon} from '../journal-icons.js';

export const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const icon=journalIcon;
// Сколько строк показывает список до «Загрузить ещё».
export const PAGE=50;

const rules=new Intl.PluralRules('ru');
export function plural(n,[one,few,many]){const form=rules.select(n);return form==='one'?one:form==='few'?few:many;}
export const counted=(n,forms)=>Number(n).toLocaleString('ru-RU')+' '+plural(n,forms);

// Даты в одном виде на всех вкладках: 09.11.2026, 20–23.10.2026, 28.11–02.12.2026.
const iso=v=>/^\d{4}-\d{2}-\d{2}/.test(v||'')?String(v).slice(0,10):'';
export function dateText(v){const d=iso(v);return d?d.slice(8,10)+'.'+d.slice(5,7)+'.'+d.slice(0,4):'';}
export function rangeText(from,to){
 const a=iso(from),b=iso(to);if(!a&&!b)return '';if(!a||!b||a===b)return dateText(a||b);
 if(a.slice(0,7)===b.slice(0,7))return a.slice(8,10)+'–'+dateText(b);
 if(a.slice(0,4)===b.slice(0,4))return a.slice(8,10)+'.'+a.slice(5,7)+'–'+dateText(b);
 return dateText(a)+'–'+dateText(b);
}
const day=v=>Date.UTC(+v.slice(0,4),+v.slice(5,7)-1,+v.slice(8,10))/864e5;
export function daysBetween(from,to){const a=iso(from),b=iso(to);return a&&b?Math.round(day(b)-day(a)):null;}
export function spanText(from,to){const n=daysBetween(from,to||from);return n==null||n<0?'':counted(n+1,['день','дня','дней']);}
// Срок относительно сегодня: «через 29 дн», «сегодня», «просрочен на 3 дн».
export function dueText(due,today){const n=daysBetween(today,due);if(n==null)return '';return n===0?'сегодня':n>0?'через '+n+' дн':'просрочен на '+(-n)+' дн';}

// Метка статуса. Тон — роль дизайн-системы: neutral, info, warning, success, danger.
export function badge(text,tone='neutral'){return `<span class="dp-badge" data-ui-tone="${esc(tone)}">${esc(text)}</span>`;}

// Статус и «что дальше» строкой под ним.
export function stateHTML(label,tone,note='',noteTone=''){
 return badge(label,tone)+(note?`<small class="dp-note${noteTone==='warning'?' is-warn':''}">${esc(note)}</small>`:'');
}

// Значение и подпись под ним.
export function valueHTML(main,sub=''){return `<span>${esc(main||'—')}</span>${sub?`<small>${esc(sub)}</small>`:''}`;}

// Номер и название записи. Название — единственная ссылка строки; sub — готовая разметка.
// Номер — внутри ссылки: кнопка не переносится как текст, и «DLS-REQ-10/11/26-01 Название» читается одной строкой.
const nameHTML=(no,title,open)=>{const number=no!=null&&no!==''?`<span class="dp-no">${esc(no)}</span>`:'',text=number+esc(title);return open?`<button type="button" class="dp-open" ${open}>${text}</button>`:`<span class="dp-open">${text}</span>`;};
export function recHTML({no,title,open,sub=''}){
 return `<div class="dp-rec">${nameHTML(no,title,open)}</div>${sub?`<small class="dp-sub">${sub}</small>`:''}`;
}

// Быстрые фильтры: «Все» первым, у каждого — счётчик. picked — выбранные ключи (Set, пустой — «Все»)
// или один ключ у раздела с одним фильтром.
export function chipsHTML(items,picked){
 const on=key=>picked instanceof Set?(key==='all'?!picked.size:picked.has(key)):key===picked;
 return items.map(item=>`<button type="button" class="dp-chip" data-dp-chip="${esc(item.key)}" aria-pressed="${on(item.key)}">${esc(item.label)} <b${item.tone?` data-ui-tone="${esc(item.tone)}"`:''}>${Number(item.count)||0}</b></button>`).join('');
}

// Строка списка. cells[0] — запись (номер, название, подпись), cells[1] — статус; meta — третья
// строка на узком экране; action — не больше одного действия строки; links — связанные записи
// (linksHTML) строкой таблицы под записью, во всю ширину.
export function rowHTML(row,columns){
 const cls=i=>columns[i]?.cls||'';
 const [main,...rest]=row.cells;
 const links=row.links?`<tr class="dp-row-links" data-dp-for="${esc(row.id)}"><td colspan="${tableSpan(columns)}">${row.links}</td></tr>`:'';
 return `<tr class="dp-row${row.cls?' '+row.cls:''}${links?' has-links':''}" data-dp-row="${esc(row.id)}"${row.attrs||''}>`
  +`<th scope="row" class="dp-c-main">${main}</th>`
  +rest.map((cell,i)=>`<td class="${cls(i+1)}">${cell}</td>`).join('')
  +`<td class="dp-c-meta">${esc(row.meta||'')}</td>`
  +`<td class="dp-c-acts">${row.action||''}<span class="dp-go" aria-hidden="true">${icon('chevron')}</span></td></tr>`+links;
}

// Таблица раздела; без строк — карточка с пустым состоянием.
export function tableHTML({label,columns,rows,empty=''}){
 if(!rows.length)return `<div class="dp-card">${empty}</div>`;
 const head=columns.map((c,i)=>`<th scope="col" class="${i===0?'dp-c-main':c.cls||''}">${esc(c.label)}</th>`).join('');
 return `<div class="dp-card"><table class="dp-table" aria-label="${esc(label)}"><thead><tr>${head}<th scope="col" class="dp-c-acts"><span class="sr-only">Действия</span></th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}
export const tableSpan=columns=>columns.length+2;

// Пустое состояние: что не нашлось, какой фильтр, как сбросить.
export function emptyHTML({title,text='',actions=[]}){
 const buttons=actions.map(a=>`<button type="button" class="btn sm${a.ghost?' ghost':''}" ${a.attr}>${esc(a.label)}</button>`).join('');
 return `<div class="dp-empty"><strong>${esc(title)}</strong>${text?`<p>${esc(text)}</p>`:''}${buttons?`<div class="dp-empty-acts">${buttons}</div>`:''}</div>`;
}

// Низ списка: сколько показано и «Загрузить ещё».
export function footHTML({shown,total,forms}){
 const more=shown<total;
 return `<div class="dp-foot"><span>${more?`Показано ${shown} из ${total}`:esc(counted(total,forms))}</span>${more?'<button type="button" class="btn sm ghost" data-dp-more>Загрузить ещё</button>':''}</div>`;
}

// Меню «⋯»: у карточки канбана — её редкие команды; кнопка без рамки, чтобы не спорить с карточкой.
export function menuHTML({label,items,cls=''}){
 return `<details class="dp-menu${cls?' '+cls:''}"><summary class="dp-icon ghost" aria-label="${esc(label)}">⋯</summary><span class="dp-menu-scrim" aria-hidden="true"></span><div class="dp-menu-panel" role="menu">${items}</div></details>`;
}
export const menuItem=(label,attr)=>`<button type="button" class="dp-menu-item" role="menuitem" ${attr}>${esc(label)}</button>`;

// Карточка канбана. Номер и «⋯» — верхней строкой, под ними название во всю ширину: длинный номер
// переносится по дефисам и не уходит под кнопку. Дальше две строки фактов, «что дальше» и
// раскрывающийся список связанных записей (links — разметка linksHTML).
const breakable=no=>esc(no).replace(/-/g,'-<wbr>');
export function cardHTML({id,no,title,open,lines=[],note='',noteTone='',menu='',links=''}){
 const number=no!=null&&no!=='';
 const text=(number?`<span class="sr-only">${esc(no)} </span>`:'')+esc(title);
 const name=`<div class="dp-rec">${open?`<button type="button" class="dp-open" ${open}>${text}</button>`:`<span class="dp-open">${text}</span>`}</div>`;
 const head=number?`<div class="dp-kc-top"><span class="dp-no" aria-hidden="true">${breakable(no)}</span>${menu}</div>${name}`:menu?`<div class="dp-kc-top">${name}${menu}</div>`:name;
 return `<article class="dp-kc" data-kid="${esc(id)}">${head}`
  +lines.filter(Boolean).map(line=>`<small>${esc(line)}</small>`).join('')
  +(note?`<small class="dp-note${noteTone==='warning'?' is-warn':''}">${esc(note)}</small>`:'')+links+'</article>';
}

// Связанные записи строки или карточки: сводка «Задания 2 · Выезды 1» раскрывает их списком.
// groups: [{label,items:[{no,title,meta,attr}]}]; запись — кнопка, attr открывает её у модуля вкладки.
export function linksHTML({label,groups}){
 const filled=groups.filter(g=>g.items.length);if(!filled.length)return '';
 const sum=filled.map(g=>`${esc(g.label)} <b>${g.items.length}</b>`).join(' · ');
 const item=i=>`<button type="button" class="dp-lk" ${i.attr}><span class="dp-lk-name">${i.no?`<span class="dp-no">${esc(i.no)}</span>`:''}${esc(i.title)}</span>${i.meta?`<small>${esc(i.meta)}</small>`:''}</button>`;
 return `<details class="dp-links"><summary class="dp-links-sum" aria-label="${esc(label)}: ${esc(filled.map(g=>g.label+' '+g.items.length).join(', '))}">${icon('chevron')}<span>${sum}</span></summary>`
  +`<div class="dp-links-body">${filled.map(g=>`<div class="dp-links-group" role="group" aria-label="${esc(g.label)}"><p class="dp-links-h">${esc(g.label)}</p>${g.items.map(item).join('')}</div>`).join('')}</div></details>`;
}

// Канбан: колонка — статус; у закрытых показано начало, остальное — по кнопке.
export function boardHTML(columns){
 return `<div class="dp-board" style="--dp-cols:${columns.length}">${columns.map(c=>`<section class="dp-col" data-kst="${esc(c.key)}" aria-label="${esc(c.label)}"><h2 class="dp-col-h"><span>${esc(c.label)}</span><b class="dp-count">${Number(c.count)||0}</b></h2>${c.cards.join('')||(c.more?'':`<p class="dp-col-empty">${esc(c.empty||'Пусто')}</p>`)}${c.more||''}</section>`).join('')}</div>`;
}

// Кнопки вида и меню фильтров — состояние, которое модуль меняет без перерисовки шапки.
export function setPressed(root,attr,value){root?.querySelectorAll(`[${attr}]`).forEach(b=>b.setAttribute('aria-pressed',String(b.getAttribute(attr)===value)));}
export function setFilterCount(section,n,label){
 const badgeEl=section?.querySelector('[data-dp-filter-count]');if(!badgeEl)return;
 badgeEl.hidden=!n;badgeEl.textContent=n?String(n):'';
 const summary=section.querySelector('.dp-menu.is-sheet>summary');if(summary)summary.setAttribute('aria-label',(label||'Фильтры')+(n?': задано '+n:''));
}
export function setSummary(section,text){const el=section?.querySelector('[data-dp-summary]');if(el)el.textContent=text||'';}

const CONTROL='button,a,input,select,textarea,label,summary,details';
// Общие действия раздела. Обработчики вешаются один раз на раздел: тело перерисовывается, шапка — нет.
export function wireSection(section,on){
 if(!section||section.dataset.dpWired)return;
 section.dataset.dpWired='';
 section.addEventListener('click',event=>{
  const t=event.target;
  const chip=t.closest('[data-dp-chip]');if(chip&&section.contains(chip)){on.chip?.(chip.dataset.dpChip);return;}
  const view=t.closest('[data-dp-view]');if(view){on.view?.(view.dataset.dpView);return;}
  if(t.closest('[data-dp-more]')){on.more?.();return;}
  const expand=t.closest('[data-dp-expand]');if(expand){on.expand?.(expand.dataset.dpExpand);return;}
  if(t.closest('[data-dp-reset]')){on.reset?.();return;}
  if(t.closest('[data-dp-apply]')){closeMenus(section.ownerDocument);return;}
  const open=t.closest('.dp-open');
  const record=t.closest('tr[data-dp-row],tr[data-dp-for],.dp-kc');
  if(!record||!on.open)return;
  const id=record.dataset.dpRow||record.dataset.dpFor||record.dataset.kid;
  if(open&&open.matches('button')){event.preventDefault();on.open(id,event);return;}
  if(t.closest(CONTROL))return;
  if(section.ownerDocument.getSelection?.()?.toString())return;
  on.open(id,event);
 });
}

// Меню раздела (фильтры, «Другие действия», «⋯» карточки): одно открытое, закрываются снаружи и Esc.
export function closeMenus(doc,except=null){for(const menu of doc.querySelectorAll('.dp-menu[open]'))if(menu!==except&&!menu.contains(except))menu.open=false;}
export function installDispatcherMenus(doc=document){
 if(doc.documentElement.dataset.dpMenus)return;doc.documentElement.dataset.dpMenus='';
 doc.addEventListener('click',event=>{
  const inside=event.target.closest?.('.dp-menu');
  if(event.target.closest?.('.dp-menu-scrim')){inside.open=false;return;}
  closeMenus(doc,inside);
  // Команда меню выполнена — меню закрывается; подсказка «?» и поля внутри меню его не закрывают.
  if(inside&&event.target.closest('.dp-menu-item'))inside.open=false;
 });
 doc.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||doc.querySelector('dialog[open],:popover-open'))return;
  const menu=[...doc.querySelectorAll('.dp-menu[open]')].at(-1);
  if(menu){event.preventDefault();menu.open=false;menu.querySelector('summary')?.focus();}
 });
 doc.addEventListener('toggle',event=>{
  const menu=event.target;if(!menu.matches?.('.dp-menu')||!menu.open)return;
  closeMenus(doc,menu);
  const panel=menu.querySelector(':scope>.dp-menu-panel');if(!panel)return;
  panel.classList.remove('is-up','is-left');
  const view=doc.defaultView;if(view.matchMedia('(max-width:760px)').matches&&menu.matches('.is-sheet,.dp-kc .dp-menu'))return;
  view.requestAnimationFrame(()=>{
   const box=panel.getBoundingClientRect(),limit=menu.closest('.dp-board')?.getBoundingClientRect();
   const bottom=Math.min(view.innerHeight,limit?.bottom??view.innerHeight)-8;
   if(box.bottom>bottom&&box.height<menu.getBoundingClientRect().top-8)panel.classList.add('is-up');
   const left=Math.max(8,(limit?.left??0)+8);if(box.left<left)panel.classList.add('is-left');
  });
 },true);
}
