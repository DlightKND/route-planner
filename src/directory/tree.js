// Дерево разделов «Клиенты» и «Каталог» (02.01.2027, холст «Клиенты и Каталог на шаблоне
// диспетчера»): тот же вид, что у план-факта и статистики. Строка итога с жёлтой чертой,
// ветки с линиями, стрелка раскрывает ветку, «Развернуть всё / Свернуть всё» над таблицей.
// Дерево — обычная таблица: первая ячейка — название ветки, дальше — значения столбцов.
// Состояние (какие ветки раскрыты) держит модуль вкладки: здесь только разметка и клики.
import {esc,icon} from '../dispatcher/section.js';

// node: {key, title, no, attr (открывает запись: data-атрибут кнопки), sub (текст), tag (разметка),
//        cells: [разметка по столбцам], children: [...], root, menu (разметка «⋯»), cls}
// columns: [{label, cls}] — без первого столбца; первый называется nameLabel.
export function treeHTML({label,title='',nameLabel,columns=[],nodes=[],open,note='',empty='',tools=true}){
 const rows=[];
 const walk=(list,lv,lines)=>list.forEach((n,i)=>{
  const last=i===list.length-1,kids=n.children||[],expanded=kids.length>0&&open.has(n.key);
  rows.push(rowHTML(n,lv,lines,last,kids.length>0,expanded,columns));
  if(expanded)walk(kids,lv+1,[...lines,!last]);
 });
 walk(nodes,0,[]);
 const head=`<th scope="col" class="dt-c-name">${esc(nameLabel)}</th>`+columns.map(c=>`<th scope="col" class="${c.cls||''}">${esc(c.label)}</th>`).join('')+'<th scope="col" class="dt-c-acts"><span class="sr-only">Действия</span></th>';
 const branches=countBranches(nodes);
 const bar=title||tools&&branches?`<div class="dt-bar">${title?`<h2 class="dt-title">${esc(title)}</h2>`:''}${tools&&branches?'<span class="dt-tools"><button type="button" class="btn sm ghost" data-tree-all="open">Развернуть всё</button><button type="button" class="btn sm ghost" data-tree-all="close">Свернуть всё</button></span>':''}</div>`:'';
 const body=rows.length?`<table class="dt-table" aria-label="${esc(label)}"><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table>`:empty;
 return `<div class="dp-card dt">${bar}${body}${note?`<p class="dt-note">${esc(note)}</p>`:''}</div>`;
}

function rowHTML(n,lv,lines,last,hasKids,expanded,columns){
 // Линии: у предков, у которых есть следующие ветки, — сквозная; у себя — до середины, если последняя.
 let rails='';
 for(let k=0;k<lv;k++){
  const mine=k===lv-1;
  if(mine)rails+=`<i class="dt-rail${last?' is-own':''}" style="--k:${k}" aria-hidden="true"></i><i class="dt-elbow" style="--k:${k}" aria-hidden="true"></i>`;
  else if(lines[k+1])rails+=`<i class="dt-rail" style="--k:${k}" aria-hidden="true"></i>`;
 }
 const toggle=hasKids?`<button type="button" class="dt-chev${expanded?' is-open':''}" data-tree-toggle="${esc(n.key)}" aria-expanded="${expanded}" aria-label="${esc((expanded?'Свернуть: ':'Развернуть: ')+plain(n))}">${icon('chevron')}</button>`:'<span class="dt-chev is-none" aria-hidden="true"></span>';
 const text=(n.no?`<span class="dt-no">${esc(n.no)}</span>`:'')+esc(n.title);
 const name=n.attr?`<button type="button" class="dt-link" ${n.attr}>${text}${n.arrow?' <span aria-hidden="true">→</span>':''}</button>`:`<span class="dt-text">${text}</span>`;
 const cells=columns.map((c,i)=>`<td class="${c.cls||''}" data-label="${esc(c.label)}">${n.cells?.[i]??''}</td>`).join('');
 return `<tr class="dt-row lv${Math.min(lv,4)}${n.root?' is-root':''}${n.cls?' '+n.cls:''}" data-tree-key="${esc(n.key)}" style="--lv:${lv}"${n.rowAttr||''}>`
  +`<th scope="row" class="dt-c-name">${rails}<div class="dt-line">${toggle}${name}${n.tag||''}</div>${n.sub?`<small class="dt-sub">${esc(n.sub)}</small>`:''}</th>`
  +cells+`<td class="dt-c-acts">${n.menu||''}</td></tr>`;
}
const plain=n=>[n.no,n.title].filter(Boolean).join(' ');
const countBranches=list=>list.reduce((s,n)=>s+(n.children?.length?1+countBranches(n.children):0),0);

// Все ключи веток с детьми — для «Развернуть всё».
export function branchKeys(nodes){const keys=[];const walk=list=>{for(const n of list)if(n.children?.length){keys.push(n.key);walk(n.children);}};walk(nodes);return keys;}

// Метка в строке дерева: тон дизайн-системы (neutral, info, warning, success, danger).
export function treeTag(text,tone='neutral'){return `<span class="dp-badge dt-tag" data-ui-tone="${esc(tone)}">${esc(text)}</span>`;}

// Клики по дереву: стрелка ветки и «Развернуть / Свернуть всё». open — Set раскрытых веток,
// keys() — все ветки, keep() — ветки, которые «Свернуть всё» оставляет открытыми (строка итога).
export function wireTree(host,{open,keys,keep=()=>[],paint}){
 if(!host||host.dataset.treeWired)return;host.dataset.treeWired='';
 host.addEventListener('click',event=>{
  const toggle=event.target.closest('[data-tree-toggle]');
  if(toggle&&host.contains(toggle)){const key=toggle.dataset.treeToggle;if(open.has(key))open.delete(key);else open.add(key);paint();[...host.querySelectorAll('[data-tree-toggle]')].find(b=>b.dataset.treeToggle===key)?.focus({preventScroll:true});return;}
  const all=event.target.closest('[data-tree-all]');
  if(all&&host.contains(all)){open.clear();for(const k of all.dataset.treeAll==='open'?keys():keep())open.add(k);paint();}
 });
}
