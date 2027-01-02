// Список раздела «Клиенты» и «Каталог» на шаблоне диспетчера: поиск, быстрые фильтры с «Все»
// и счётчиками, одна таблица, итог под ней, «Загрузить ещё». Сортировка — одним выбором
// «Сначала…» в меню фильтров, как в диспетчере, а не стрелками у столбцов. Выбор фильтра и
// сортировки запоминается для вкладки. Строку и её ячейки собирает модуль вкладки.
import {PAGE,chipsHTML,counted,emptyHTML,footHTML,rowHTML,setFilterCount,setSummary,tableHTML,wireSection} from '../dispatcher/section.js';

const storage=(doc,key,value)=>{try{const ls=doc.defaultView.localStorage;if(value===undefined)return ls.getItem(key);ls.setItem(key,value);}catch{/* без памяти выбора */}return null;};

// cfg: {section, key, label, forms, chips:[{key,label,test,tone}], sorts:[{key,label,compare}],
//  columns, row(rec), search(rec,q), open(id), none, notFound, summary(all), body (элемент списка),
//  extra (фильтры меню: {count(), reset(), describe()}), after(box)}
export function createDirectoryList(cfg){
 const doc=cfg.section.ownerDocument,memory='dlight.directory.'+cfg.key;
 const saved=(()=>{try{return JSON.parse(storage(doc,memory)||'{}');}catch{return {};}})();
 let chip=cfg.chips?.some(c=>c.key===saved.chip)?saved.chip:'all';
 let sort=cfg.sorts?.some(s=>s.key===saved.sort)?saved.sort:cfg.sorts?.[0]?.key||'';
 let page=PAGE,last=[];
 const remember=()=>storage(doc,memory,JSON.stringify({chip,sort}));
 const body=()=>cfg.body||cfg.section.querySelector('.dp-body');
 const input=()=>cfg.section.querySelector('.dp-search input');
 const select=()=>cfg.section.querySelector('[data-dir-sort]');

 function paint(records=last){
  last=records;
  const q=(input()?.value||'').trim().toLocaleLowerCase('ru');
  const found=q?records.filter(r=>cfg.search(r,q)):records;
  const chips=cfg.chips||[];
  const box=cfg.section.querySelector('.dp-chips');
  if(box&&chips.length)box.innerHTML=chipsHTML([{key:'all',label:'Все',count:found.length},...chips.map(c=>({key:c.key,label:c.label,tone:c.tone&&found.some(c.test)?c.tone:'',count:found.filter(c.test).length}))],chip);
  const test=chips.find(c=>c.key===chip)?.test;
  const shown=test?found.filter(test):found;
  const order=cfg.sorts?.find(s=>s.key===sort)?.compare;
  const sorted=order?[...shown].sort(order):shown,part=sorted.slice(0,page);
  const sel=select();if(sel){if(!sel.options.length)sel.innerHTML=cfg.sorts.map(s=>`<option value="${s.key}">${s.label}</option>`).join('');sel.value=sort;}
  setSummary(cfg.section,cfg.summary?.(records)||counted(records.length,cfg.forms));
  const extra=cfg.extra?.count?.()||0;
  setFilterCount(cfg.section,(cfg.sorts?.length&&sort!==cfg.sorts[0].key?1:0)+extra,'Фильтры и сортировка');
  const apply=cfg.section.querySelector('[data-dp-apply]');if(apply)apply.textContent='Показать '+counted(shown.length,cfg.forms);
  let html;
  if(!sorted.length)html=`<div class="dp-card">${empty(records.length,found.length,q)}</div>`;
  else html=tableHTML({label:cfg.label,columns:cfg.columns,rows:part.map(r=>rowHTML(cfg.row(r),cfg.columns))})+footHTML({shown:part.length,total:sorted.length,forms:cfg.forms});
  const target=body();target.innerHTML=html;
  cfg.after?.(target);
 }
 function empty(total,found,q){
  if(!total){const none=typeof cfg.none==='function'?cfg.none():cfg.none;return emptyHTML({title:none.title,text:none.text||''});}
  const label=(cfg.chips||[]).find(c=>c.key===chip)?.label;
  const conditions=[...(label?[`«${label}»`]:[]),...(cfg.extra?.describe?.()||[]),...(q?[`поиск «${q}»`]:[])];
  const actions=[{label:'Сбросить фильтры',attr:'data-dp-reset'}];
  if(label&&found)actions.push({label:'Показать все '+found,attr:'data-dp-chip="all"',ghost:true});
  return emptyHTML({title:cfg.notFound||'Ничего не найдено',text:conditions.length?'Фильтр: '+conditions.join(', ')+'.':'',actions});
 }
 function reset(){chip='all';sort=cfg.sorts?.[0]?.key||'';page=PAGE;const i=input();if(i)i.value='';cfg.extra?.reset?.();remember();paint();}

 wireSection(cfg.section,{
  chip:key=>{chip=key==='all'||key===chip?'all':key;page=PAGE;remember();paint();},
  more:()=>{page+=PAGE;paint();},
  reset,
  open:(id,event)=>cfg.open?.(id,event)
 });
 input()?.addEventListener('input',()=>{page=PAGE;paint();});
 select()?.addEventListener('change',event=>{sort=event.target.value;remember();paint();});
 return {render:paint,reset,setChip:key=>{chip=(cfg.chips||[]).some(c=>c.key===key)?key:'all';remember();},chip:()=>chip,sort:()=>sort};
}

// Сравнение строк по-русски и дат «сначала свежие» — для сортировок списков.
export const byText=get=>(a,b)=>String(get(a)||'').localeCompare(String(get(b)||''),'ru');
export const byDesc=get=>(a,b)=>{const x=get(a)??'',y=get(b)??'';return x===y?0:x<y?1:-1;};
export const byAsc=get=>(a,b)=>{const x=get(a),y=get(b);if(x==null&&y==null)return 0;if(x==null)return 1;if(y==null)return -1;return x<y?-1:x>y?1:0;};
// Не «then»: модуль с экспортом then становится thenable, и import() его никогда не завершается.
export const thenBy=(...cmps)=>(a,b)=>{for(const c of cmps){const r=c(a,b);if(r)return r;}return 0;};
export const low=v=>String(v??'').toLocaleLowerCase('ru');
export const hit=(q,...values)=>values.some(v=>low(v).includes(q));
