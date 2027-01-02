import {tripNeedsReview} from './fin/situation.js';
import {journalIcon} from './journal-icons.js';
import {planningPeriod} from './core/planning-dates.js';

import {codeSearchText,tripCode} from './entity-codes.js';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const format=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2});
const quantity=value=>value==null?'—':format.format(Number(value));
const plural=new Intl.PluralRules('ru');
const counted=(count,one,few,many)=>count+' '+({one,few,many}[plural.select(count)]||many);
const tableState=new WeakMap();

// Поиск и счётчик «Показано N из M» — только когда строк больше шести.
export const RELATED_SEARCH_FROM=7;
// Тон состояния: как метки план-факта — «В работе» синий, «Завершено» зелёный, «На проверке» оранжевый.
const TONES={in_progress:'wait',review:'part',paused:'part',completed:'ok',done:'ok',finished:'ok',cancelled:'off'};
export const relatedTone=status=>TONES[status]||'none';
export const relatedStatus=(label,tone='none')=>`<span class="related-status tone-${esc(tone)}">${esc(label)}</span>`;

// Рейки дерева в первой ячейке строки-ребёнка: k — уровень, more — идёт ли рейка дальше вниз.
const rails=(depth,more=[])=>Array.from({length:depth},(_,k)=>`<i class="${k===depth-1?'own':''}${more[k]?' more':''}" style="--k:${k}"></i>`).join('');

export function relatedTable({idPrefix,title,searchLabel,placeholder,columns,rows,actions='',filter='',review=false,totalHours=false,kind='task',empty,numeric=[],sums={}}){
 const searchable=rows.length>=RELATED_SEARCH_FROM,wide=columns.length>4,acting=rows.some(row=>row.actions);
 const cellClass=i=>numeric.includes(i)?' class="related-num"':'';
 const body=rows.map(row=>{
  const key=idPrefix+'-'+row.id,children=row.children||[];
  const ids=[...children.map((_,i)=>key+'-c'+i),...(row.detail?[key]:[])].join(' ');
  const sumData=Object.keys(sums).map(i=>` data-sum-${i}="${row.sums?.[i]??''}"`).join('');
  const child=(c,i)=>c.full!=null
   ?`<tr class="related-child is-full" id="${esc(key+'-c'+i)}" data-related-child="${esc(key)}" hidden><td colspan="${columns.length+1}">${c.full}</td></tr>`
   :`<tr class="related-child" id="${esc(key+'-c'+i)}" data-related-child="${esc(key)}" style="--lv:${c.depth||1}" hidden>
     <th scope="row"><span class="related-rails" aria-hidden="true">${rails(c.depth||1,c.more)}</span><span class="related-child-name">${c.name}</span>${c.sub?`<small>${c.sub}</small>`:''}</th>
     ${(c.cells||[]).map((cell,j)=>`<td data-label="${esc(columns[j+1])}"${cellClass(j+1)}>${cell??''}</td>`).join('')}<td class="related-row-actions"></td></tr>`;
  return `<tr data-related-row data-related-key="${esc(key)}" data-search="${esc(row.search.toLocaleLowerCase('ru'))}" data-review="${Boolean(row.review)}" data-hours="${row.hours??''}" data-works="${row.works??''}"${sumData}>
     <th scope="row">${row.cells[0]}</th>${row.cells.slice(1).map((cell,i)=>`<td data-label="${esc(columns[i+1])}"${cellClass(i+1)}>${cell}</td>`).join('')}
     <td class="related-row-actions"><div>${row.actions?`<div class="related-action-buttons">${row.actions}</div>`:''}${ids?`<button type="button" class="btn ghost related-disclose" aria-expanded="false"
      aria-controls="${esc(ids)}" aria-label="Раскрыть ${esc(row.label)}" data-related-toggle="${esc(row.label)}" data-related-for="${esc(key)}">${journalIcon('chevron')}</button>`:''}</div></td></tr>
    ${children.map(child).join('')}${row.detail?`<tr class="related-detail" id="${esc(key)}" data-related-child="${esc(key)}" hidden><td colspan="${columns.length+1}">${row.detail}</td></tr>`:''}`;
 }).join('');
 const foot=columns.slice(2).map((_,i)=>{
  const at=i+2;
  if(at in sums)return `<td class="related-num" data-related-sum="${at}" data-unit="${esc(sums[at]||'')}"></td>`;
  return at===2&&totalHours?'<td><span data-related-hours></span></td>':'<td></td>';
 }).join('');
 return `<section class="related-records" aria-label="${title}">
  <header class="related-table-head"><div><h3>${title}</h3><div class="related-header-actions">${actions}</div></div>
   <div${searchable?'':' hidden'}><label><span class="sr-only">${searchLabel}</span><input type="search" data-related-search placeholder="${placeholder}"></label>
    <p class="hint" data-related-count role="status"></p></div>
   ${review?`<button class="chip related-review-filter" type="button" aria-pressed="false" data-related-review>На проверке
    <span>${rows.filter(row=>row.review).length}</span></button>`:filter}</header>
  <div class="related-table-scroll"><table class="related-record-table${wide?' is-wide':''}${acting?' has-actions':''}" aria-label="${title}"><colgroup>${wide?`<col class="related-name-col">${columns.slice(1,-1).map((_,i)=>`<col class="${numeric.includes(i+1)?'related-num-col':'related-metric-col'}">`).join('')}<col class="related-status-col">`:'<col><col class="related-people-col"><col class="related-detail-col"><col class="related-status-col">'}<col class="related-commands-col"></colgroup>
   <thead><tr>${columns.map((column,i)=>`<th scope="col" title="${esc(column)}"${cellClass(i)}>${esc(column)}</th>`).join('')}<th scope="col"><span class="sr-only">Действия и раскрытие</span></th></tr></thead>
   <tbody>${body}</tbody><tfoot><tr><th scope="row" colspan="2" data-related-total data-related-kind="${kind}">Итого</th>${foot}<td></td></tr></tfoot>
  </table></div><p class="hint related-empty" data-related-empty hidden>${rows.length?'Ничего не найдено. Измените поиск.':empty}</p></section>`;
}

export function wireRelatedTable(node,key){
 const root=node.querySelector('.related-records');
 if(!root)return;
 const input=root.querySelector('[data-related-search]'),review=root.querySelector('[data-related-review]');
 const rows=[...root.querySelectorAll('[data-related-row]')];
 const previous=tableState.get(node);
 const state=previous&&previous.key===key?previous:{key,search:'',review:false,expanded:new Set(),details:new Set()};
 state.details??=new Set();
 tableState.set(node,state);
 input.value=state.search;
 review?.setAttribute('aria-pressed',String(state.review));
 function wireNestedDetails(container){
  for(const details of container.querySelectorAll('details.related-work-preview[data-work-preview-id]')){
   const id=details.dataset.workPreviewId;
   if(state.details.has(id))details.open=true;
   details.ontoggle=()=>{if(details.open)state.details.add(id);else state.details.delete(id);};
  }
 }
 wireNestedDetails(root);
 root._wireNestedDetails=wireNestedDetails;
 const children=row=>[...root.querySelectorAll('[data-related-child]')].filter(child=>child.dataset.relatedChild===row.dataset.relatedKey);
 function filter(){
  state.search=input.value;
  state.review=review?.getAttribute('aria-pressed')==='true';
  const search=input.value.trim().toLocaleLowerCase('ru'),reviewOnly=review?.getAttribute('aria-pressed')==='true';
  for(const row of rows){
   row.hidden=!row.dataset.search.includes(search)||reviewOnly&&row.dataset.review!=='true';
   const open=!row.hidden&&row.querySelector('[data-related-toggle]')?.getAttribute('aria-expanded')==='true';
   row.classList.toggle('is-open',open);
   for(const child of children(row))child.hidden=!open;
  }
  const visible=rows.filter(row=>!row.hidden),footer=root.querySelector('tfoot');
  root.querySelector('[data-related-count]').textContent='Показано '+visible.length+' из '+rows.length;
  root.querySelector('[data-related-empty]').hidden=visible.length>0;
  footer.hidden=!visible.length;
  const hours=footer.querySelector('[data-related-hours]');
  const works=visible.reduce((sum,row)=>sum+Number(row.dataset.works||0),0);
  const summary=hours||footer.querySelector('[data-related-total]').dataset.relatedKind==='trip'?counted(visible.length,'выезд','выезда','выездов'):
   counted(visible.length,'задание','задания','заданий')+' · '+counted(works,'работа','работы','работ');
  footer.querySelector('[data-related-total]').textContent=(search||reviewOnly?'Итого по фильтру':'Итого')+' · '+summary;
  if(hours){
   const values=visible.filter(row=>row.dataset.hours!=='').map(row=>Number(row.dataset.hours));
   hours.textContent=values.length?quantity(values.reduce((total,value)=>total+value,0))+' чел·ч':'—';
  }
  for(const cell of footer.querySelectorAll('[data-related-sum]')){
   const values=visible.map(row=>row.dataset['sum-'+cell.dataset.relatedSum]??row.getAttribute('data-sum-'+cell.dataset.relatedSum)).filter(value=>value!=null&&value!=='').map(Number);
   cell.textContent=values.length?quantity(values.reduce((total,value)=>total+value,0))+(cell.dataset.unit?' '+cell.dataset.unit:''):'—';
  }
 }
 input.oninput=filter;
 if(review)review.onclick=()=>{
  review.setAttribute('aria-pressed',String(review.getAttribute('aria-pressed')!=='true'));filter();
 };
 for(const toggle of root.querySelectorAll('[data-related-toggle]')){
  const id=toggle.dataset.relatedFor;
  const apply=open=>{
   toggle.setAttribute('aria-expanded',String(open));
   toggle.setAttribute('aria-label',(open?'Свернуть ':'Раскрыть ')+toggle.dataset.relatedToggle);
  };
  apply(state.expanded.has(id));
  toggle.onclick=()=>{
   if(state.expanded.has(id))state.expanded.delete(id);else state.expanded.add(id);
   apply(state.expanded.has(id));filter();
  };
 }
 filter();
}

// Работы задания строками дерева: работа — объём и состояние, под ней материалы одной строкой.
const WORK_STATUS={planned:'Запланирована',in_progress:'В работе',done:'Выполнена',cancelled:'Отменена'};
export function relatedWorkRows(summary,{planCell=null,factCell=null,statusCell=null,columns=0}={}){
 const works=summary?.works||[],parts=summary?.materials||[];
 const rows=[];
 works.forEach((work,index)=>{
  const assigned=parts.filter(part=>part.work_id===work.id);
  const lastWork=index===works.length-1;
  const chips=work.warranty?' <span class="related-status tone-war">Гарантия</span>':'';
  const people=work.team_size?counted(work.team_size,'исполнитель','исполнителя','исполнителей'):'команда не назначена';
  const cells=Array.from({length:columns},()=>'');
  if(planCell!=null)cells[planCell]=work.plan_man_hours!=null?quantity(work.plan_man_hours):'—';
  if(factCell!=null)cells[factCell]=work.fact_man_hours!=null?quantity(work.fact_man_hours):'—';
  if(statusCell!=null)cells[statusCell]=relatedStatus(WORK_STATUS[work.status]||work.status||'',relatedTone(work.status));
  rows.push({depth:1,more:[!lastWork],name:esc(work.title)+chips,sub:`норма ${quantity(work.norm_hours)} нормо-ч · ${people}${work.understaffed?' · неполная бригада':''}`,cells});
  if(assigned.length)rows.push({depth:2,more:[!lastWork,false],name:'Материалы · '+assigned.length,sub:esc(assigned.map(part=>`${part.title} ${quantity(part.qty_plan)} ${part.unit||''}`.trim()).join(', ')),cells:Array.from({length:columns},()=>'')});
 });
 const loose=parts.filter(part=>!part.work_id||!works.some(work=>work.id===part.work_id));
 if(loose.length)rows.push({depth:1,more:[false],name:'Материалы задания · '+loose.length,sub:esc(loose.map(part=>`${part.title} ${quantity(part.qty_plan)} ${part.unit||''}`.trim()).join(', ')),cells:Array.from({length:columns},()=>'')});
 if(!rows.length)rows.push({full:'<p class="hint">Работы пока не добавлены.</p>'});
 return rows;
}

export function relatedWorkPreview(itemsOrSummary,{open,accepted,tripScoped=false,catalog=[]}){
 const list=Array.isArray(itemsOrSummary)?itemsOrSummary:null;
 const work=list?list.filter(item=>item.kind!=='material'):(itemsOrSummary?.works||[]);
 const parts=list?list.filter(item=>item.kind==='material'):(itemsOrSummary?.materials||[]);
 const byItem=new Map((accepted||[]).map(item=>[item.id,item]));
 const byCatalog=new Map((catalog||[]).map(entry=>[entry.id,entry]));
 const plan=item=>{
  if(item.norm_hours!=null)return Number(item.norm_hours);
  if(item.planned_labor_hours!=null)return Number(item.planned_labor_hours);
  if(/^(?:ч|н-ч|час(?:а|ов)?|год(?:ина|ини|ин)?)$/i.test(item.unit||''))return Number(item.planned_qty);
  const norm=byCatalog.get(item.catalog_id)?.norm_hours;
  return norm!=null?Number(norm)*Number(item.planned_qty||0):null;
 };
 const total=values=>values.some(value=>value!=null)?values.reduce((sum,value)=>sum+(Number(value)||0),0):null;
 const pair=(planned,fact)=>`<span class="related-work-measures"><span><small>План, н-ч</small><b>${quantity(planned)}</b></span>
  <span><small>Факт, чел·ч</small><b>${quantity(fact)}</b></span></span>`;
 return `<div class="related-work-head"><h4>Работы задания</h4>${open}</div>${work.length?work.map(item=>{
  const assigned=parts.filter(part=>(part.work_id||part.parent_work_id)===item.id);
  const partPlan=part=>part.qty_plan??part.planned_qty;
  const partDone=part=>tripScoped?byItem.get(part.id)?.qty:Number(part.done_qty)>0?part.done_qty:null;
  return `<details class="related-work-preview" data-work-preview-id="${esc(item.id)}"><summary><span>${esc(item.title)}</span>${pair(plan(item),byItem.get(item.id)?.hours)}</summary>
   <div><h4>Запчасти</h4>${assigned.length?`<table class="related-parts-table" aria-label="Запчасти · ${esc(item.title)}">
    <thead><tr><th scope="col">Запчасть</th><th scope="col">План</th><th scope="col">Факт</th></tr></thead>
    <tbody>${assigned.map(part=>`<tr><th scope="row">${esc(part.title)}<small>${esc(part.unit)}</small></th><td>${quantity(partPlan(part))}</td>
     <td>${quantity(partDone(part))}</td></tr>`).join('')}</tbody></table>`:'<p class="hint">Запчасти не запланированы.</p>'}</div></details>`;
 }).join('')+`<div class="related-work-head"><strong>Итого</strong>${pair(total(work.map(plan)),total(work.map(item=>byItem.get(item.id)?.hours)))}</div>`:'<p class="hint">Работы пока не добавлены.</p>'}`;
}

export function relatedTripRows(trips,{people,status,visits,linkedTasks,open,openGPS,report,presence:onSite=()=>null}){
 return trips.map(trip=>{
  const visit=visits.get(trip.id),period=planningPeriod(trip.date_from,trip.date_to),crew=(trip.engineer_ids||[]).map(people);
  const vehicle=trip.vehicle_label||visit?.label||'Автомобиль не выбран',review=tripNeedsReview(trip,visit);
  const accepted=visit?.accepted===true,confirmed=trip.status==='finished'&&visit?.presence?.confirmed;
  const label=accepted?'Факт принят':review?'Ждёт сверки':confirmed?'Посещения подтверждены':status(trip.status);
  const tone=accepted||confirmed?'ok':review?'wait':relatedTone(trip.status);
  // Часы на объектах — из приёмки выезда (присутствие заданий заявки); км — доля заявки из план-факта.
  const tasks=linkedTasks(trip.id),hours=onSite(trip)??(visit?.presence?.confirmed?visit.presence.base:null);
  const planKm=visit?.plan?.km??null,factKm=visit?.fact?.km??null;
  const km=factKm!=null?`${quantity(factKm)}<small>план ${quantity(planKm)}</small>`:planKm!=null?`${quantity(planKm)}<small>план</small>`:'—';
  const reference=tripCode(trip);
  // Задания выезда — строками дерева с номером; ссылки на выезд и журнал GPS — отдельной строкой.
  const children=tasks.map(task=>({depth:1,more:[true],name:task.link,sub:esc(task.title||''),cells:['','','',task.hours==null?'':quantity(task.hours),relatedStatus(task.label,task.tone)]}));
  const presence=hours==null?'часы по посещениям появятся после сверки GPS':'на объектах '+quantity(hours)+' чел·ч'+(visit?.presence?.available!=null?' · доступно заданию '+quantity(visit.presence.available)+' чел·ч':'');
  children.push({depth:1,more:[false],name:`<span class="related-links">${openGPS(trip)}${open(trip,'Открыть выезд '+reference)}</span>`,sub:esc(presence),cells:['','','','','']});
  children.push({full:`<div class="related-trip-circle" data-related-trip-circle="${esc(trip.id)}" hidden></div>`});
  return {id:trip.id,label:'выезд · '+vehicle,search:[codeSearchText('trip',trip),vehicle,period,...crew].join(' '),review,hours,sums:{4:hours??''},
   cells:[`${open(trip,'Выезд '+reference)}<small>${esc(vehicle)}</small>`,
    crew.length?`<span class="related-crew">${crew.map(person=>`<span>${esc(person)}</span>`).join('')}</span>`:esc('Команда не назначена'),
    `<span class="order-child-period">${esc(period)}</span>`,
    km,
    hours==null?'—':quantity(hours),
    relatedStatus(label,tone)],
   actions:report(trip,visit),children};
 });
}
