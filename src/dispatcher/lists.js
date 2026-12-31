// Список раздела со статусами (заявки, задания, выезды): быстрые фильтры, итог в шапке,
// вид «Список / Канбан» (на телефоне — «По статусам»), «Загрузить ещё», пустой результат.
// Модуль вкладки отдаёт уже отобранные поиском и фильтрами записи и умеет собрать строку и
// карточку; всё остальное одинаково для трёх вкладок.
import {PAGE,boardHTML,chipsHTML,counted,emptyHTML,esc,expandRowHTML,footHTML,groupHTML,rowHTML,setFilterCount,setPressed,setSummary,tableHTML,tableSpan,wireSection} from './section.js';

const phone=doc=>doc.defaultView?.matchMedia?.('(max-width:760px)').matches;
const storage=(doc,key,value)=>{try{const ls=doc.defaultView.localStorage;if(value===undefined)return ls.getItem(key);ls.setItem(key,value);}catch{/* без памяти выбора */}return null;};

// statuses: [{key,label,tone,final,limit,empty,emptyCol}] в порядке колонок.
export function createStatusList(cfg){
 const doc=cfg.section.ownerDocument;
 const memory='dlight.dispatcher.'+cfg.key+'.view';
 let layout=storage(doc,memory)==='kanban'?'kanban':'list';
 let chip='all',page=PAGE,expanded=new Set(),last=null;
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
  if(chip!=='all'&&!(chip in counts))chip='all';
  const chips=cfg.section.querySelector('.dp-chips');
  if(chips)chips.innerHTML=chipsHTML([{key:'all',label:'Все',count:records.length},...cfg.statuses.filter(s=>!s.hidden?.()).map(s=>({key:s.key,label:s.label,count:counts[s.key]||0,tone:s.chipTone}))],chip);
  setSummary(cfg.section,summary);
  setFilterCount(cfg.section,hiddenCount,cfg.filtersLabel);
  setPressed(cfg.section,'data-dp-view',layout);
  const shown=chip==='all'?records:records.filter(rec=>statusOf(rec)===chip);
  const apply=cfg.section.querySelector('[data-dp-apply]');if(apply)apply.textContent='Показать '+counted(shown.length,cfg.forms);
  const box=body();box.replaceChildren();
  const board=layout==='kanban'&&!phone(doc);
  cfg.section.classList.toggle('is-board',board);
  let html;
  if(!shown.length)html=`<div class="dp-card">${emptyState(records.length,total,filters,query)}</div>`;
  else if(board)html=kanban(shown);
  else if(layout==='kanban')html=grouped(shown);
  else{
   const sorted=[...shown].sort(order),part=sorted.slice(0,page);
   html=tableHTML({label:cfg.label,columns:cfg.columns,rows:part.map(rec=>rowHTML(cfg.row(rec),cfg.columns))})+footHTML({shown:part.length,total:sorted.length,forms:cfg.forms});
  }
  box.innerHTML=html;
  cfg.after?.(box,{board,layout:board?'kanban':layout==='kanban'?'groups':'list'});
 }

 function emptyState(matching,total,filters,query){
  if(!total){const none=typeof cfg.none==='function'?cfg.none():cfg.none;return emptyHTML({title:none.title,text:none.text||''});}
  const status=cfg.statuses.find(s=>s.key===chip);
  const conditions=[...(status?[`«${status.label}»`]:[]),...filters,...(query?[`поиск «${query}»`]:[])];
  const actions=[{label:'Сбросить фильтры',attr:'data-dp-reset'}];
  if(chip!=='all'&&matching)actions.push({label:'Показать все '+matching,attr:'data-dp-chip="all"',ghost:true});
  return emptyHTML({title:status?.empty||cfg.notFound||'Ничего не найдено',text:conditions.length?'Фильтр: '+conditions.join(', ')+'.':'',actions});
 }

 // Колонка закрытых показывает начало; «Ещё N» раскрывает её.
 function visible(key,items){const status=cfg.statuses.find(s=>s.key===key);if(!status?.final||expanded.has(key)||chip===key)return items;return items.slice(0,status.limit??2);}

 function kanban(records){
  const keys=chip==='all'?cfg.statuses.filter(s=>!s.hidden?.()).map(s=>s.key):[chip];
  return boardHTML(keys.map(key=>{
   const status=cfg.statuses.find(s=>s.key===key),items=records.filter(rec=>statusOf(rec)===key).sort(order),shown=visible(key,items);
   const rest=items.length-shown.length;
   return {key,label:status.label,count:items.length,empty:status.emptyCol,cards:shown.map(rec=>cfg.card(rec)),
    more:rest?`<button type="button" class="btn sm ghost" data-dp-expand="${esc(key)}">${shown.length?'Ещё '+rest:'Показать '+rest}</button>`:''};
  }));
 }

 function grouped(records){
  const span=tableSpan(cfg.columns),rows=[];
  for(const status of cfg.statuses){
   const items=records.filter(rec=>statusOf(rec)===status.key).sort(order);if(!items.length)continue;
   const shown=status.final&&!expanded.has(status.key)&&chip!==status.key?[]:items;
   rows.push(groupHTML({key:status.key,label:status.label,count:items.length,span}));
   rows.push(...shown.map(rec=>rowHTML(cfg.row(rec),cfg.columns)));
   if(shown.length<items.length)rows.push(expandRowHTML({key:status.key,label:'Показать '+items.length,span}));
  }
  return tableHTML({label:cfg.label,columns:cfg.columns,rows})+`<div class="dp-foot"><span>${esc(counted(records.length,cfg.forms))} по статусам</span></div>`;
 }

 wireSection(cfg.section,{
  chip:key=>{chip=key;page=PAGE;cfg.onChip?.(key);paint();},
  view:mode=>{layout=mode==='kanban'?'kanban':'list';storage(doc,memory,layout);page=PAGE;paint();},
  more:()=>{page+=PAGE;paint();},
  expand:key=>{expanded.add(key);paint();},
  reset:()=>{chip='all';page=PAGE;cfg.reset?.();},
  open:(id,event)=>cfg.open(id,event)
 });

 return {
  // records — уже отобранные поиском и скрытыми фильтрами; total — всего у пользователя;
  // filters — подписи заданных скрытых фильтров для пустого результата.
  render(state){last=state;paint();},
  repaint:paint,
  get layout(){return layout;},
  get chip(){return chip;},
  setChip(key){chip=key||'all';page=PAGE;},
  loading(text){const box=body();if(box)box.innerHTML=`<div class="dp-card"><p class="dp-loading" role="status">${esc(text)}</p></div>`;},
  error(node){const box=body();if(box){box.replaceChildren();const card=doc.createElement('div');card.className='dp-card dp-error';card.append(node);box.append(card);}}
 };
}
