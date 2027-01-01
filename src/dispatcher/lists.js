// Список раздела со статусами (заявки, задания, выезды): быстрые фильтры, итог в шапке,
// вид «Список / Канбан» (и на телефоне), «Загрузить ещё», пустой результат.
// Быстрые фильтры выбирают статусы — несколько сразу: какие колонки видны на канбане и какие
// записи в списке; «Все» снимает выбор. Выбор и вид запоминаются для вкладки. Раздел с одним
// фильтром (single — перепроверка, где фильтр живёт в адресе) выбирает один статус.
// Модуль вкладки отдаёт уже отобранные поиском и фильтрами записи и умеет собрать строку и
// карточку; всё остальное одинаково для всех вкладок.
import {PAGE,boardHTML,chipsHTML,counted,emptyHTML,esc,footHTML,rowHTML,setFilterCount,setPressed,setSummary,tableHTML,wireSection} from './section.js';

const storage=(doc,key,value)=>{try{const ls=doc.defaultView.localStorage;if(value===undefined)return ls.getItem(key);ls.setItem(key,value);}catch{/* без памяти выбора */}return null;};

// statuses: [{key,label,tone,final,limit,empty,emptyCol}] в порядке колонок.
export function createStatusList(cfg){
 const doc=cfg.section.ownerDocument,single=!!cfg.single;
 const memory='dlight.dispatcher.'+cfg.key+'.view',columnsMemory='dlight.dispatcher.'+cfg.key+'.columns';
 let layout=storage(doc,memory)==='kanban'?'kanban':'list';
 // Выбранные статусы; пустой набор — «Все».
 const remembered=()=>{if(single)return new Set();try{const keys=JSON.parse(storage(doc,columnsMemory)||'[]');return new Set(Array.isArray(keys)?keys.filter(k=>cfg.statuses.some(s=>s.key===k)):[]);}catch{return new Set();}};
 let picked=remembered(),page=PAGE,expanded=new Set(),last=null;
 const remember=()=>{if(!single)storage(doc,columnsMemory,JSON.stringify([...picked]));};
 const statusesShown=()=>cfg.statuses.filter(s=>!s.hidden?.());
 const body=()=>cfg.section.querySelector('.dp-body');
 const statusOf=rec=>cfg.status(rec);
 const final=new Set(cfg.statuses.filter(s=>s.final).map(s=>s.key));
 const rank=new Map(cfg.statuses.map((s,i)=>[s.key,i]));
 // Сначала то, что в работе (по сроку), закрытое — в конце, свежее сверху.
 const order=(a,b)=>{
  const fa=final.has(statusOf(a)),fb=final.has(statusOf(b));if(fa!==fb)return fa?1:-1;
  const ka=cfg.sortKey(a)||'',kb=cfg.sortKey(b)||'';
  if(fa){if(ka!==kb)return ka<kb?1:-1;return 0;}
  if(!ka!==!kb)return ka?-1:1;if(ka!==kb)return ka<kb?-1:1;
  return (rank.get(statusOf(a))??99)-(rank.get(statusOf(b))??99);
 };

 function paint(){
  if(!last)return;
  const {records,total,filters=[],query='',summary='',hiddenCount=filters.length}=last;
  const counts=Object.fromEntries(cfg.statuses.map(s=>[s.key,0]));
  for(const rec of records)counts[statusOf(rec)]=(counts[statusOf(rec)]||0)+1;
  const offered=statusesShown();
  if([...picked].some(k=>!offered.some(s=>s.key===k)))picked=new Set([...picked].filter(k=>offered.some(s=>s.key===k)));
  const chips=cfg.section.querySelector('.dp-chips');
  if(chips)chips.innerHTML=chipsHTML([{key:'all',label:'Все',count:records.length},...offered.map(s=>({key:s.key,label:s.label,count:counts[s.key]||0,tone:s.chipTone}))],picked);
  setSummary(cfg.section,summary);
  setFilterCount(cfg.section,hiddenCount,cfg.filtersLabel);
  setPressed(cfg.section,'data-dp-view',layout);
  const shown=picked.size?records.filter(rec=>picked.has(statusOf(rec))):records;
  const apply=cfg.section.querySelector('[data-dp-apply]');if(apply)apply.textContent='Показать '+counted(shown.length,cfg.forms);
  const box=body();box.replaceChildren();
  const board=layout==='kanban';
  cfg.section.classList.toggle('is-board',board);
  let html;
  if(!shown.length)html=`<div class="dp-card">${emptyState(records.length,total,filters,query)}</div>`;
  else if(board)html=kanban(shown);
  else{
   const sorted=[...shown].sort(order),part=sorted.slice(0,page);
   html=tableHTML({label:cfg.label,columns:cfg.columns,rows:part.map(rec=>rowHTML(cfg.row(rec),cfg.columns))})+footHTML({shown:part.length,total:sorted.length,forms:cfg.forms});
  }
  box.innerHTML=html;
  cfg.after?.(box,{board,layout});
 }

 function emptyState(matching,total,filters,query){
  if(!total){const none=typeof cfg.none==='function'?cfg.none():cfg.none;return emptyHTML({title:none.title,text:none.text||''});}
  const chosen=cfg.statuses.filter(s=>picked.has(s.key));
  const conditions=[...chosen.map(s=>`«${s.label}»`),...filters,...(query?[`поиск «${query}»`]:[])];
  const actions=[{label:'Сбросить фильтры',attr:'data-dp-reset'}];
  if(chosen.length&&matching)actions.push({label:'Показать все '+matching,attr:'data-dp-chip="all"',ghost:true});
  const title=chosen.length===1&&chosen[0].empty||cfg.notFound||'Ничего не найдено';
  return emptyHTML({title,text:conditions.length?'Фильтр: '+conditions.join(', ')+'.':'',actions});
 }

 // Колонка закрытых показывает начало; «Ещё N» раскрывает её.
 function visible(key,items){const status=cfg.statuses.find(s=>s.key===key);if(!status?.final||expanded.has(key)||picked.has(key))return items;return items.slice(0,status.limit??2);}

 function kanban(records){
  const keys=statusesShown().filter(s=>!picked.size||picked.has(s.key)).map(s=>s.key);
  return boardHTML(keys.map(key=>{
   const status=cfg.statuses.find(s=>s.key===key),items=records.filter(rec=>statusOf(rec)===key).sort(order),shown=visible(key,items);
   const rest=items.length-shown.length;
   return {key,label:status.label,count:items.length,empty:status.emptyCol,cards:shown.map(rec=>cfg.card(rec)),
    more:rest?`<button type="button" class="btn sm ghost" data-dp-expand="${esc(key)}">${shown.length?'Ещё '+rest:'Показать '+rest}</button>`:''};
  }));
 }

 wireSection(cfg.section,{
  chip:key=>{
   if(key==='all')picked=new Set();
   else if(single)picked=new Set([key]);
   else{const next=new Set(picked);if(!next.delete(key))next.add(key);picked=next.size>=statusesShown().length?new Set():next;}
   page=PAGE;remember();cfg.onChip?.(key);paint();
  },
  view:mode=>{layout=mode==='kanban'?'kanban':'list';storage(doc,memory,layout);page=PAGE;paint();},
  more:()=>{page+=PAGE;paint();},
  expand:key=>{expanded.add(key);paint();},
  reset:()=>{picked=new Set();page=PAGE;remember();cfg.reset?.();},
  open:(id,event)=>cfg.open(id,event)
 });

 return {
  // records — уже отобранные поиском и скрытыми фильтрами; total — всего у пользователя;
  // filters — подписи заданных скрытых фильтров для пустого результата.
  render(state){last=state;paint();},
  repaint:paint,
  get layout(){return layout;},
  // Статус, выбранный снаружи (ссылка «Пора на ТО», фильтр из адреса): только он; «all» — все.
  setChip(key){picked=key&&key!=='all'?new Set([key]):new Set();page=PAGE;},
  loading(text){const box=body();if(box)box.innerHTML=`<div class="dp-card"><p class="dp-loading" role="status">${esc(text)}</p></div>`;},
  error(node){const box=body();if(box){box.replaceChildren();const card=doc.createElement('div');card.className='dp-card dp-error';card.append(node);box.append(card);}}
 };
}
