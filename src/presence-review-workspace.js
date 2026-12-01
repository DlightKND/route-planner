import {journalIcon as icon} from './journal-icons.js';
import {decisionLabel,zeroPresenceSignature,intervalText,dayKey,dayText} from './core/journal-display.js';
import {savedPresenceHTML} from './presence-decision.js';
import {installPresenceControls} from './presence-review-controls.js';
import {presenceRoadConflicts,stopKind,stopState,stopTitle,stopPlace,decisionComment,numericText,evidenceExtent} from './core/gps-journal.js';
import {presenceBounds,acceptedPresenceIntervals,intervalMinutes} from './core/trip-presence-recovery.js';
import {readPresenceForm} from './trip-workbench.js';
import {validatePresence} from './core/trip-review.js';
import {mountGpsTrackMap} from './gps-track-map.js';
import {journalDrafts} from './journal-drafts.js';
import {wireDetailsPopover} from './details-popover.js';
import {recordNumber} from './workflow-meta.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const reviewed=s=>s.status==='approved',mounted=new WeakMap();
export function mountPresenceReview(root,data,{jobs=[],profiles=[],readonly=false,leaflet,makeBase,owner='',onJobChange,initialMode='pending',track,onRoute,onSelect,onBack,onReaderAction,onPin,onConfirmVisits}={}){
 mounted.get(root)?.();delete root.dataset.reviewActive;
 const doc=root.ownerDocument,table=root.querySelector('.wb-table-scroll');if(!table||!data.stays.length)return;
 const store=journalDrafts(doc.defaultView.sessionStorage,owner,data.trip.id),dirty=new Set(),chosen=new Set(),comments=new Map(),rows=new Map(),maps=[];
 const save=root.querySelector('[data-presence-save]'),detect=root.querySelector('[data-presence-detect]');let zeroAck=null;let active=null,editing=false,mode=initialMode,search='',gaps=false;
 const conflicts=new Set();
 const proposals=data.stays.filter(stay=>stay.status!=='rejected').map(stay=>{
  const {from,to}=evidenceExtent(stay);
  return {id:stay.id,from:Date.parse(from),to:Date.parse(to)};
 }).filter(stay=>stay.from<stay.to).sort((a,b)=>a.from-b.from);
 let widest=null;
 for(const proposal of proposals){
  if(widest&&proposal.from<widest.to){conflicts.add(widest.id);conflicts.add(proposal.id);}
  if(!widest||proposal.to>widest.to)widest=proposal;
 }
 const workspace=doc.createElement('section');workspace.className='presence-review-workspace presence-review-redesign';
 workspace.innerHTML='<aside class="presence-review-sidebar"><header class="journal-stop-tools"><h2 class="sr-only">Стоянки ('+data.stays.length+')</h2><input type="search" aria-label="Найти стоянку" placeholder="Объект или номер заявки"><div class="presence-review-filter journal-stop-chips"><button type="button" data-review-mode="all">Все <span class="ui-count" data-review-count="all"></span></button><button type="button" data-review-mode="pending">Не подтверждены <span class="ui-count" data-review-count="pending"></span></button><button type="button" data-review-mode="done">Подтверждены <span class="ui-count" data-review-count="done"></span></button>'+(onConfirmVisits?'<button type="button" data-review-mode="selected">Выбранные</button>':'')+'<button type="button" data-review-mode="conflicts">Конфликты</button></div><div class="journal-stop-count-row"><p class="hint" role="status" data-stop-count></p><span class="hint journal-stop-confirmed">Подтверждено '+data.stays.filter(reviewed).length+' из '+data.stays.length+'</span><label class="gps-check journal-stop-gaps"><input type="checkbox" data-review-gaps> С восстановлением</label></div></header><div class="presence-review-list"></div></aside><section class="presence-review-detail" aria-label="Подробности остановки"><button type="button" class="btn ghost presence-review-back">← К поездке</button><div class="presence-review-scroll"><header class="presence-selected-heading"></header><details class="journal-stop-actions" hidden><summary aria-label="Действия остановки">⋯</summary><div></div></details><div class="presence-review-map"></div><p class="journal-control-label" hidden>Учитывать присутствие</p><div class="presence-kind" role="group" aria-label="Учитывать присутствие" hidden><button type="button" data-presence-kind="later">Нет</button><button type="button" data-presence-kind="visit">Да</button></div><p class="presence-kind-note hint"></p><section class="journal-saved-decision" hidden></section><div class="presence-review-fields"></div><label class="journal-zero-choice" hidden><input type="checkbox" data-zero-presence-ack>Подтвердить посещение без учёта времени</label></div><footer class="presence-review-save" hidden><p class="presence-review-result" role="status"></p><p class="presence-review-validation err" role="alert" tabindex="-1"></p><div class="presence-review-buttons"></div></footer></section>';
 table.before(workspace);workspace.querySelector('.presence-review-filter').setAttribute('role','group');workspace.querySelector('.presence-review-filter').setAttribute('aria-label','Фильтр стоянок');const fields=workspace.querySelector('.presence-review-fields'),bar=workspace.querySelector('.presence-review-buttons');if(save)bar.append(save);workspace.querySelector('.presence-review-scroll').append(workspace.querySelector('.presence-review-validation'));const zeroChoice=workspace.querySelector('.journal-zero-choice'),zeroCheck=workspace.querySelector('[data-zero-presence-ack]');zeroCheck.onchange=()=>{zeroAck=zeroCheck.checked?zeroPresenceSignature(current()):null;paintResult();};if(detect){detect.hidden=true;workspace.append(detect);}
 for(const tr of [...table.querySelectorAll('[data-presence-id]')]){
  const s=data.stays.find(s=>s.id===tr.dataset.presenceId),row=doc.createElement('section');row.dataset.presenceId=s.id;row.dataset.stopKind=s.status==='approved'?'visit':s.status==='rejected'?stopKind(s):'later';row.className='presence-review-row';row.hidden=true;
  for(const td of [...tr.children]){if(!td.dataset.label||td.classList.contains('presence-place-cell'))continue;const choice=['Объект / заявка','Команда'].includes(td.dataset.label),cell=doc.createElement(choice?'details':'section');cell.className='presence-field'+(choice?' journal-choice-field':'');if(choice){const summary=doc.createElement('summary');summary.dataset.choiceSummary=td.dataset.label==='Команда'?'crew':'job';cell.append(summary);}cell.dataset.label=td.dataset.label;const label=doc.createElement('h3');label.textContent=td.querySelector('[data-recovery-part]')?'Учитывать из восстановленного времени, мин':({'Задание · доля человеко-часов':'Распределение по заданиям','Объект / заявка':'Заявка и объект','Минуты на человека':'Время на человека, мин'}[td.dataset.label]||td.dataset.label);cell.append(label,...td.childNodes);row.append(cell);}
  row.querySelector('[data-presence="status"]')?.closest('.presence-field').classList.add('presence-legacy-status');
  const job=row.querySelector('[data-presence="job_id"]');job?.addEventListener('change',e=>onJobChange?.(row,e.target.value));
  const crew=row.querySelector('[data-presence="crew_ids"]');if(crew){const choices=doc.createElement('div');choices.className='presence-crew-checks';for(const option of crew.options){const label=doc.createElement('label'),input=doc.createElement('input');input.type='checkbox';input.value=option.value;input.checked=option.selected;input.onchange=()=>{option.selected=input.checked;crew.dispatchEvent(new doc.defaultView.Event('change',{bubbles:true}));};label.append(input,doc.createTextNode(option.textContent));choices.append(label);}crew.hidden=true;crew.dataset.inlineCrew='true';crew.after(choices);}
  if(!readonly)row.querySelector('[data-presence="status"]').value=s.status==='approved'?'approved':s.status==='rejected'?'rejected':'';
  const draft=store.read(s);if(draft){row.dataset.stopKind=draft.kind||stopKind(s);comments.set(s.id,draft.comment||'');if(draft.dirty)dirty.add(s.id);for(const input of row.querySelectorAll('[data-presence],[data-recovery-part]')){const value=draft.fields?.[input.dataset.recoveryPart||input.dataset.presence];if(value!==undefined){if(input.multiple)for(const o of input.options)o.selected=value.includes(o.value);else input.value=value;}}for(const item of row.querySelectorAll('[data-task-allocation-row]')){const value=draft.fields?.['task:'+item.dataset.taskAllocationRow];if(value){item.querySelector('[data-task-allocation-order]').checked=value.checked;item.querySelector('[data-task-allocation-share]').value=value.value;}}}
  else comments.set(s.id,decisionComment(s.note));
  if(crew)for(const c of row.querySelectorAll('.presence-crew-checks input'))c.checked=[...crew.selectedOptions].some(o=>o.value===c.value);
  rows.set(s.id,row);fields.append(row);
 }
 table.remove();root.querySelector('.wb-metrics')?.remove();root.querySelector('[data-presence-message]')?.remove();
 const design=installPresenceControls(root,data,{readonly,profiles,jobs,onRoute});
 const list=workspace.querySelector('.presence-review-list');
 // A stop opens as an expanded table row (mockup v65): a compact summary first, the full decision behind «Уточнить».
 const inlineDetail=()=>typeof doc.defaultView.matchMedia==='function',detailPanel=workspace.querySelector('.presence-review-detail'),detailHome=workspace.querySelector('.presence-review-sidebar');
 function placeDetail(){
  const open=workspace.classList.contains('presence-show-detail')&&inlineDetail()&&active,row=open&&[...list.querySelectorAll('[data-stop-row]')].find(item=>item.dataset.stopRow===active);
  const holder=list.querySelector('.journal-stop-detail-row');
  if(!row){if(detailPanel.parentElement!==workspace)detailHome.after(detailPanel);holder?.remove();workspace.classList.remove('is-inline-detail');list.querySelectorAll('[data-review-open]').forEach(b=>b.setAttribute('aria-expanded','false'));return;}
  let detailRow=holder;if(!detailRow){detailRow=doc.createElement('tr');detailRow.className='journal-stop-detail-row';const cell=doc.createElement('td');cell.colSpan=4;detailRow.append(cell);}
  row.after(detailRow);const cell=detailRow.firstElementChild;cell.replaceChildren(stopSummary(data.stays.find(item=>item.id===active)),detailPanel);detailRow.classList.toggle('is-compact',compact);workspace.classList.add('is-inline-detail');
  list.querySelectorAll('[data-review-open]').forEach(b=>b.setAttribute('aria-expanded',String(b.dataset.reviewOpen===active)));
 }
 const sidebar=list.parentElement;
 const batch=doc.createElement('div');
 if(onConfirmVisits){
  batch.className='presence-batch';
  batch.setAttribute('role','group');batch.setAttribute('aria-label','Подтверждение выбранных посещений');
  batch.innerHTML='<span role="status"></span><button type="button" class="btn amber">Подтвердить посещения</button>';
  sidebar.append(batch);
  batch.querySelector('button').onclick=async()=>{
   try{
    const candidates=readPresenceForm(root,data.stays).filter(stay=>chosen.has(stay.id)).map(stay=>({...stay,status:'approved',stop_kind:'visit'}));
    for(const stay of candidates){
     if(comments.get(stay.id)?.trim())throw Error('Посещение с комментарием подтвердите отдельно.');
     if(zeroPresenceSignature(stay)!=null)throw Error('Нулевое время для посещения нужно подтвердить отдельно.');
     if(presenceRoadConflicts(stay,track).length)throw Error('Присутствие пересекается с движением. Проверьте интервалы на маршруте.');
    }
    // The RPC checks overlap with persisted decisions under the trip lock.
    validatePresence(candidates);
    await onConfirmVisits(candidates);
   }catch(error){batch.querySelector('[role=status]').textContent=error.message;}
  };
 }
 function paintBatch(){
  if(!onConfirmVisits)return;
  const hours=readPresenceForm(root,data.stays).filter(stay=>chosen.has(stay.id))
   .reduce((sum,stay)=>sum+Number(stay.minutes_mgr||0)*new Set(stay.crew_ids).size/60,0);
  batch.querySelector('[role=status]').textContent='Выбрано: '+chosen.size+' · '+numericText(hours)+' чел·ч';
  batch.querySelector('button').disabled=chosen.size===0;
 }

 const listHeader=sidebar.querySelector('header');
 const trip=root.closest('.journal-trip-detail');
 let firstStops=[];
 function reserveVisibleStops(){
  const last=firstStops.at(-1);
  const box=list.getBoundingClientRect();
  if(!box.width)return;
  const height=last?last.getBoundingClientRect().bottom-box.top+list.scrollTop:0;
  const minimum=Math.ceil(height+(box.top-sidebar.getBoundingClientRect().top));
  trip?.style.setProperty('--journal-stops-min',`${minimum}px`);
 }
 const SizeObserver=doc.defaultView.ResizeObserver;
 const sizeObserver=SizeObserver?new SizeObserver(reserveVisibleStops):null;
 sizeObserver?.observe(listHeader);
 const title=s=>stopTitle(s,jobs,data.stays.indexOf(s));
 const visible=()=>data.stays.filter(s=>(mode==='selected'?chosen.has(s.id):mode==='conflicts'?conflicts.has(s.id):mode==='all'||(mode==='done')===reviewed(s))&&(!gaps||presenceBounds(s)?.extra>0)&&(!search||[title(s),s.address,s.job_id].join(' ').toLocaleLowerCase().includes(search)));
 // Mockup v65 stop table: Стоянка (name, time, state, place) · Длительность · Заявки · open.
 const minutesText=minutes=>minutes<60?minutes+' мин':Math.floor(minutes/60)+' ч'+(minutes%60?' '+minutes%60+' мин':'');
 const requestText=s=>{if(!s.job_id)return 'Без заявки';const job=jobs.find(j=>j.id===s.job_id);return '№'+recordNumber(job,s.job_id);};
 function paintCounts(shown){
  const count={all:data.stays.length,pending:data.stays.filter(s=>!reviewed(s)).length,done:data.stays.filter(reviewed).length};
  workspace.querySelectorAll('[data-review-count]').forEach(el=>{el.textContent=String(count[el.dataset.reviewCount]??'');});
  workspace.querySelector('[data-stop-count]').textContent='Показано '+shown+' из '+data.stays.length;
 }
 let compact=false;
 const durationLabel=value=>minutesText(Math.round(value));
 const clock=value=>new Date(value).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Kyiv'});
 function stopSummary(stay){
  const box=doc.createElement('div');box.className='journal-stop-summary';if(!stay)return box;
  const extent=evidenceExtent(stay),from=Date.parse(extent.from),to=Date.parse(extent.to),span=Math.max(1,to-from),evidence=stay.presence_evidence;
  const gps=evidence?.gps_intervals?.length?evidence.gps_intervals:[{from:stay.stay_from,to:stay.stay_to}],accepted=stay.status==='approved'?acceptedPresenceIntervals(stay):[];
  const part=(row,kind)=>{const a=Math.max(from,Date.parse(row.from)),b=Math.min(to,Date.parse(row.to));return b>a?'<span class="journal-stop-rail-part '+kind+'" style="left:'+((a-from)/span*100).toFixed(2)+'%;width:'+((b-a)/span*100).toFixed(2)+'%"></span>':'';};
  const recovery=evidence?.recovery_parts||[];
  const rail=recovery.map(p=>part(p,'is-recovery')).join('')+gps.map(p=>part(p,'is-gps')).join('')+accepted.filter(p=>!gps.some(g=>Date.parse(g.from)<=Date.parse(p.from)&&Date.parse(g.to)>=Date.parse(p.to))).map(p=>part(p,'is-accepted')).join('');
  const total=stay.status==='approved'?intervalMinutes(accepted):stay.status==='rejected'?0:intervalMinutes(gps);
  const label=stay.status==='approved'?'К учёту':stay.status==='rejected'?'Не учитывается':'По GPS';
  const sources=[...gps.map(p=>['GPS',p]),...recovery.map(p=>['Достройка',p])],manual=stay.manual_origin?1:0;
  const job=stay.job_id?jobs.find(j=>j.id===stay.job_id):null,request=stay.job_id?'№'+recordNumber(job,stay.job_id)+(job?.clients?.name?' · '+job.clients.name:''):'Не привязана';
  const formRow=rows.get(stay.id),formJob=formRow?.querySelector('[data-presence="job_id"]');
  const requestControl=!readonly&&formJob
   ?'<label class="journal-stop-summary-request"><span>Заявка</span><select class="journal-stop-summary-select" data-summary-job aria-label="Заявка стоянки">'+[...formJob.options].map(opt=>'<option value="'+esc(opt.value)+'"'+(opt.value===formJob.value?' selected':'')+'>'+esc(opt.textContent)+'</option>').join('')+'</select></label>'
   :'<p class="journal-stop-summary-request"><span>Заявка</span><strong>'+esc(request)+'</strong></p>';
  box.innerHTML=requestControl
   +'<div class="journal-stop-accounting"><div class="journal-stop-rail-wrap"><div class="journal-stop-rail" role="img" aria-label="'+esc('GPS и достройка, '+intervalText(extent.from,extent.to))+'">'+rail+'</div><div class="journal-stop-rail-times"><span>'+esc(clock(from))+'</span><span>'+esc(clock(to))+'</span></div></div>'
   +'<div class="journal-stop-accounting-duration"><span>'+label+'</span><strong>'+esc(total?durationLabel(total):'—')+'</strong></div>'
   +'<button type="button" class="btn" data-stop-refine aria-expanded="'+String(!compact)+'">'+(compact?'Уточнить':'Скрыть детали')+'</button></div>'
   +'<details class="journal-stop-originals"><summary>Исходные записи · '+(sources.length+manual)+'</summary><ul>'+sources.map(([kind,p])=>'<li><span>'+kind+'</span><span>'+esc(intervalText(p.from,p.to))+'</span><strong>'+esc(durationLabel(intervalMinutes([p])))+'</strong></li>').join('')+(manual?'<li><span>Вручную</span><span>Посещение добавлено без GPS</span><strong></strong></li>':'')+'</ul></details>';
  const summaryJob=box.querySelector('[data-summary-job]');
  if(summaryJob&&formJob)summaryJob.onchange=()=>{formJob.value=summaryJob.value;formJob.dispatchEvent(new doc.defaultView.Event('change',{bubbles:true}));};
  box.querySelector('[data-stop-refine]').onclick=()=>{compact=!compact;placeDetail();};
  return box;
 }
 function paintList(){
  if(detailPanel.parentElement!==workspace)detailHome.after(detailPanel);
  const scroll=list.scrollTop,rowsShown=visible();let lastDay=null;
  const body=rowsShown.map(s=>{const index=data.stays.indexOf(s),place=stopPlace(s,jobs,index),extent=evidenceExtent(s),day=dayKey(extent.from),heading=day!==lastDay&&new Set(data.stays.map(x=>dayKey(evidenceExtent(x).from))).size>1?'<tr class="journal-stop-day-row"><th colspan="4" scope="rowgroup" class="journal-stop-day">'+esc(dayText(extent.from))+'</th></tr>':'';lastDay=day;
   const interval=intervalText(extent.from,extent.to),short=dayKey(extent.from)===dayKey(extent.to)?interval.split(', ').at(-1):interval,state=s.status==='approved'?'Подтверждено':s.status==='rejected'?(stopKind(s)==='road'?'Остановка в пути':'Не учитывать'):'Не подтверждено';
   const minutes=Math.max(0,Math.round((Date.parse(extent.to)-Date.parse(extent.from))/60000)),request=requestText(s),selectedRow=s.id===active;
   const checkbox=onConfirmVisits&&['detected','engineer_ok'].includes(s.status)?'<input type="checkbox" data-batch-stay="'+esc(s.id)+'" aria-label="'+esc('Учесть посещение '+(index+1)+' · '+place.fullTitle)+'" '+(chosen.has(s.id)?'checked':'')+'>':'<span class="journal-stop-check-gap" aria-hidden="true"></span>';
   const label='Остановка '+(index+1)+' · '+place.fullTitle+' · '+place.location+' · '+interval+' · '+stopState(s);
   return heading+'<tr class="presence-stop-entry'+(selectedRow?' is-selected':'')+(chosen.has(s.id)?' is-included':'')+(conflicts.has(s.id)?' has-conflict':'')+'" data-stop-row="'+esc(s.id)+'"><th scope="row"><div class="journal-stop-heading">'+checkbox+'<span class="journal-stop-number">'+(index+1)+'</span><div class="journal-stop-copy"><button type="button" class="presence-stop" data-review-stop="'+esc(s.id)+'" aria-label="'+esc(label)+'" aria-pressed="'+selectedRow+'"><strong>'+esc(place.title)+'</strong></button><span class="journal-stop-top"><span class="journal-stop-time">'+esc(short)+'</span><small class="journal-stop-state '+(s.status==='approved'?'confirmed':s.status==='rejected'?'is-neutral':'')+'">'+icon(s.status==='approved'?'check':'clock')+'<span class="journal-stop-state-text">'+state+(s.manual_origin?' · вручную':'')+'</span></small>'+(conflicts.has(s.id)?'<small class="journal-stop-warning">Пересечение стоянок</small>':'')+'<span class="journal-stop-location">'+esc(place.location)+'<span class="journal-mobile-request"> · '+esc(request)+'</span></span></span></div></div></th><td class="journal-stop-duration">'+esc(minutesText(minutes))+'</td><td class="journal-stop-request">'+esc(request)+'</td><td class="journal-stop-open"><button type="button" class="btn ghost" data-review-open="'+esc(s.id)+'" aria-label="'+esc('Открыть стоянку '+(index+1))+'">'+icon('chevron')+'</button></td></tr>';
  }).join('');
  list.innerHTML=body?'<table class="journal-stop-table"><thead><tr><th scope="col">Стоянка</th><th scope="col">Длительность</th><th scope="col">Заявки</th><th scope="col"><span class="sr-only">Открыть</span></th></tr></thead><tbody>'+body+'</tbody></table>':'<p class="hint journal-stop-empty">Стоянок по этому фильтру нет.</p>';list.scrollTop=scroll;
  paintCounts(rowsShown.length);
  list.querySelectorAll('[data-batch-stay]').forEach(input=>input.onchange=()=>{
   if(input.checked)chosen.add(input.dataset.batchStay);else chosen.delete(input.dataset.batchStay);
   input.closest('tr')?.classList.toggle('is-included',input.checked);
   if(mode==='selected'&&!input.checked)paintList();else paintBatch();
  });
  paintBatch();
  firstStops.forEach(stop=>sizeObserver?.unobserve(stop));
  firstStops=[...list.querySelectorAll('[data-review-stop]')].slice(0,3);
  firstStops.forEach(stop=>sizeObserver?.observe(stop));
  reserveVisibleStops();
  list.querySelectorAll('[data-review-stop],[data-review-open]').forEach(b=>b.onclick=()=>{const id=b.dataset.reviewStop||b.dataset.reviewOpen,disclosure=!!b.dataset.reviewOpen;if(disclosure&&inlineDetail()&&id===active&&workspace.classList.contains('presence-show-detail')){back();return;}compact=disclosure&&inlineDetail();select(id);});placeDetail();workspace.querySelectorAll('[data-review-mode]').forEach(b=>{b.classList.toggle('on',mode===b.dataset.reviewMode);b.setAttribute('aria-pressed',String(mode===b.dataset.reviewMode));});
 }

 function capture(){for(const s of data.stays.filter(s=>dirty.has(s.id))){const row=rows.get(s.id),values={};for(const f of row.querySelectorAll('[data-presence],[data-recovery-part]'))values[f.dataset.recoveryPart||f.dataset.presence]=f.multiple?[...f.selectedOptions].map(o=>o.value):f.value;for(const item of row.querySelectorAll('[data-task-allocation-row]'))values['task:'+item.dataset.taskAllocationRow]={checked:item.querySelector('[data-task-allocation-order]').checked,value:item.querySelector('[data-task-allocation-share]').value};if(dirty.has(s.id))store.write(s,{fields:values,kind:row.dataset.stopKind,comment:comments.get(s.id)||'',dirty:true});}}
 function select(id,open=true,notify=true){const s=data.stays.find(s=>s.id===id);if(!s)return;if(open&&!visible().some(item=>item.id===id)){mode='all';search='';gaps=false;const sInput=workspace.querySelector('input[type=search]'),gInput=workspace.querySelector('[data-review-gaps]');if(sInput)sInput.value='';if(gInput)gInput.checked=false;}if(active!==id)zeroAck=null;active=id;root.dataset.reviewActive=id;editing=!reviewed(s)||dirty.has(id);workspace.classList.toggle('presence-show-detail',open);root.closest('.journal-trip-detail')?.classList.toggle('journal-stop-open',open&&!inlineDetail());for(const [key,row] of rows)row.hidden=key!==id;
  workspace.querySelector('.presence-selected-heading').innerHTML='<h2>'+esc(title(s))+'</h2>'+(title(s).length>65?'<button type="button" class="btn ghost journal-title-expand" aria-expanded="false">Полное название</button>':'')+'<p>'+esc(intervalText(evidenceExtent(s).from,evidenceExtent(s).to))+'</p><p class="journal-decision-state" role="status"></p>';
  const heading=workspace.querySelector('.presence-selected-heading'),expand=heading.querySelector('.journal-title-expand');heading.classList.remove('is-expanded');if(expand)expand.onclick=()=>{const full=heading.classList.toggle('is-expanded');expand.setAttribute('aria-expanded',String(full));expand.textContent=full?'Свернуть название':'Полное название';};workspace.querySelector('.journal-review-note').value=comments.get(id)||'';maps.splice(0).forEach(m=>m.destroy());const box=workspace.querySelector('.presence-review-map');box.innerHTML='';if(s.lat!=null&&s.lng!=null){box.innerHTML='<svg role="img" aria-label="Место остановки"><text x="12" y="30">'+esc(Number(s.lat).toFixed(5)+', '+Number(s.lng).toFixed(5))+'</text></svg>';const map=mountGpsTrackMap(box.querySelector('svg'),[{lat:s.lat,lng:s.lng,ts:s.stay_from}],{leaflet:leaflet?.(),makeBase,mini:true,endpoints:false,color:'#588347',pointStyle:presenceBounds(s)?.gps===0?{radius:28,color:'#ad8000',dashArray:'5 4',fillColor:'#efc845',fillOpacity:.2,weight:2}:{radius:6,color:'#fff',fillColor:'#3c7954',fillOpacity:1,weight:2},label:presenceBounds(s)?.gps===0?'Предполагаемое место остановки':'Место остановки',className:presenceBounds(s)?.gps===0?'journal-hypothesis-map':''});if(map)maps.push(map);}else box.innerHTML='<p class="hint">Место не определено</p>';
  if(onPin&&s.job_id&&s.dist_m>0&&s.status!=='rejected'&&(!readonly||s.status!=='approved')){const pin=doc.createElement('button');pin.className='btn ghost journal-object-pin';pin.type='button';pin.textContent='Уточнить точку объекта ('+s.dist_m+' м)';pin.onclick=()=>onPin(s);box.append(pin);}
  paintList();paintResult();if(open){list.querySelector('[data-stop-row="'+id+'"]')?.scrollIntoView?.({block:'nearest'});workspace.querySelector('.presence-review-scroll').scrollTop=0;if(notify)onSelect?.(id);}return id;
 }
 function current(){return readonly?{...data.stays.find(s=>s.id===active),stop_kind:stopKind(data.stays.find(s=>s.id===active))}:readPresenceForm(root,data.stays,active)[0];}
 function paintResult(){if(!active)return;const s=data.stays.find(s=>s.id===active),row=rows.get(active),c=current(),kind=row.dataset.stopKind;const footer=workspace.querySelector('.presence-review-save'),error=workspace.querySelector('.presence-review-validation');footer.hidden=false;workspace.querySelector('.presence-kind').hidden=readonly||!editing;workspace.querySelector('.journal-control-label').hidden=readonly||!editing;workspace.querySelector('.journal-decision-state').textContent=decisionLabel(s,c,editing&&!readonly);workspace.querySelector('.journal-decision-state').hidden=!editing;workspace.querySelector('.journal-stop-actions').hidden=readonly||!editing;if(readonly||!editing)workspace.querySelector('.journal-stop-actions').open=false;workspace.classList.toggle('is-visit',kind==='visit');workspace.classList.toggle('is-editing',editing&&!readonly);workspace.classList.toggle('is-hypothesis',presenceBounds(s)?.gps===0);workspace.classList.toggle('is-saved',!editing||readonly);
  workspace.querySelectorAll('[data-presence-kind]').forEach(b=>{b.classList.toggle('on',(kind==='visit'?'visit':'later')===b.dataset.presenceKind);b.setAttribute('aria-pressed',String((kind==='visit'?'visit':'later')===b.dataset.presenceKind));});
  workspace.querySelector('.presence-kind-note').textContent=kind==='visit'?(editing?'В присутствие войдёт только подтверждённое время. Сохраните решение после проверки заявки и команды.':''):'Стоянку можно оставить неподтверждённой. Она останется на треке, а время не войдёт в присутствие. Другие остановки можно подтверждать отдельно.';
  let problem='';if(!readonly&&editing&&kind==='visit'){try{validatePresence([c]);if(presenceRoadConflicts(c,track).length)throw Error('Принятое присутствие пересекается с движением. Откройте маршрут и проверьте интервалы.');if((c.task_allocations||[]).reduce((n,a)=>n+a.share,0)>1.000001)throw Error('Сумма долей не может превышать 100%.');for(const input of row.querySelectorAll('[data-recovery-part],[data-task-allocation-share]:enabled'))if(!input.checkValidity()||input.value==='')throw Error('Исправьте восстановленное время.');}catch(e){problem=e.message;}}
  for(const cell of row.children)cell.hidden=['road','excluded','later'].includes(kind);row.hidden=readonly||!editing;
  const zeroKey=editing&&!readonly?zeroPresenceSignature(c):null;zeroChoice.hidden=zeroKey==null;zeroCheck.checked=zeroKey!=null&&zeroAck===zeroKey;
  error.textContent=problem;const result=workspace.querySelector('.presence-review-result');result.textContent=['road','excluded'].includes(kind)?'Время не учитывать в присутствии':kind==='later'?'Посещение не подтверждено':'';
  if(save){save.hidden=readonly||!editing||kind==='later';save.disabled=!!problem||(zeroKey!=null&&zeroAck!==zeroKey);save.textContent=kind==='visit'?'Подтвердить присутствие':'Снять подтверждение';}
  design.render(s,c,editing);let edit=bar.querySelector('[data-review-edit]');edit?.remove();if(reviewed(s)&&!readonly&&!editing){edit=doc.createElement('button');edit.type='button';edit.dataset.reviewEdit='';edit.className='btn ghost';edit.textContent='Изменить решение';edit.onclick=()=>{editing=true;paintResult();};bar.append(edit);}
  const saved=workspace.querySelector('.journal-saved-decision');saved.hidden=editing&&!readonly;
  const location=workspace.querySelector('.presence-review-map');saved.before(location);if(saved.hidden)saved.replaceChildren();else saved.innerHTML=savedPresenceHTML(s,{jobs,profiles,readonly,taskTitle:id=>[...row.querySelectorAll('[data-task-allocation-row]')].find(el=>el.dataset.taskAllocationRow===id)?.querySelector('span')?.textContent||'Задание'});
  if(!saved.hidden)saved.querySelector('.journal-saved-summary')?.after(location);else if(presenceBounds(s)?.gps===0)workspace.querySelector('.journal-edit-hypothesis').after(location);else workspace.querySelector('.journal-location-preview').append(location);
  if(readonly&&onReaderAction&&s.status!=='approved'){if(!s.job_id){saved.insertAdjacentHTML('beforeend','<label>Привязать к заявке<select data-reader-job><option value="">Выберите заявку</option>'+jobs.filter(j=>data.jobIds.includes(j.id)).map(j=>'<option value="'+esc(j.id)+'">'+esc(j.clients?.name||'Заявка')+'</option>').join('')+'</select></label>');saved.querySelector('[data-reader-job]').onchange=e=>onReaderAction('attach',s,e.target.value);}else if(s.status!=='rejected'&&s.dist_m>0){saved.insertAdjacentHTML('beforeend','<button class="btn ghost" data-reader-pin>Уточнить точку объекта ('+esc(s.dist_m)+' м)</button>');saved.querySelector('[data-reader-pin]').onclick=()=>onReaderAction('pin',s);}}
  workspace.querySelector('[data-review-draft]').hidden=readonly||!editing;footer.hidden=readonly||![...bar.children].some(b=>!b.hidden);if(problem)result.textContent='Проверьте обязательные данные';
 }
 workspace.querySelectorAll('[data-presence-kind]').forEach(b=>b.onclick=()=>{if(readonly||!active)return;const row=rows.get(active),source=data.stays.find(s=>s.id===active),visit=b.dataset.presenceKind==='visit';if(visit===(row.dataset.stopKind==='visit'))return;editing=true;zeroAck=null;row.dataset.stopKind=visit?'visit':source.status==='approved'?'excluded':'later';row.querySelector('[data-presence="status"]').value=visit?'approved':source.status==='approved'?'rejected':source.status==='rejected'?'rejected':'';dirty.add(active);capture();paintResult();});
 function saveDraft(){capture();const source=data.stays.find(s=>s.id===active),draft=store.read(source);if(draft)store.write(source,{...draft,dirty:false});dirty.delete(active);}
 function back(notify=true){capture();workspace.classList.remove('presence-show-detail');root.closest('.journal-trip-detail')?.classList.remove('journal-stop-open');placeDetail();if(notify)onBack?.();}
 const draft=doc.createElement('button');draft.type='button';draft.className='btn ghost';draft.dataset.reviewDraft='';draft.textContent='Сохранить черновик';draft.onclick=()=>{saveDraft();workspace.querySelector('.journal-stop-actions').open=false;workspace.querySelector('.journal-decision-state').textContent='Черновик сохранён в этом браузере. Решение на сервере не изменено.';};workspace.querySelector('.journal-stop-actions>div').append(draft);const stopMenu=wireDetailsPopover(workspace.querySelector('.journal-stop-actions'));

 const update=e=>{const row=e.target.closest?.('[data-presence-id]');if(!row&&!e.target.matches?.('.journal-review-note'))return;if(row)dirty.add(row.dataset.presenceId);if(e.target.matches?.('.journal-review-note')){comments.set(active,e.target.value);dirty.add(active);}zeroAck=null;capture();paintResult();paintBatch();};root.addEventListener('input',update);root.addEventListener('change',update);let pointerActive=false;const startPointer=()=>{pointerActive=true;},endPointer=()=>{pointerActive=false;};root.addEventListener('pointerdown',startPointer,true);doc.defaultView.addEventListener('pointerup',endPointer,true);doc.defaultView.addEventListener('pointercancel',endPointer,true);const revealFocus=e=>{if(pointerActive)return;const scroll=e.target.closest?.('.presence-review-scroll');if(!scroll||!e.target.matches?.('input,select,textarea,button'))return;const box=e.target.getBoundingClientRect(),clip=scroll.getBoundingClientRect();if(box.top<clip.top+12||box.bottom>clip.bottom-12)e.target.scrollIntoView?.({block:'center',inline:'nearest',behavior:'instant'});};root.addEventListener('focusin',revealFocus);
 workspace.querySelector('.presence-review-back').onclick=()=>back();workspace.querySelector('input[type=search]').oninput=e=>{search=e.target.value.toLocaleLowerCase();paintList();};workspace.querySelector('[data-review-gaps]').onchange=e=>{gaps=e.target.checked;paintList();};
 workspace.querySelectorAll('[data-review-mode]').forEach(b=>b.onclick=()=>{mode=b.dataset.reviewMode;paintList();const s=visible()[0];if(s)select(s.id,false,false);else{active=null;delete root.dataset.reviewActive;workspace.querySelector('.presence-kind').hidden=true;workspace.querySelector('.presence-review-save').hidden=true;workspace.querySelector('.presence-review-map').replaceChildren();rows.forEach(r=>r.hidden=true);}});
 paintList();const first=visible()[0];if(first)select(first.id,false,false);
 function markSaved(saved){const id=saved?.id||active,source=data.stays.find(s=>s.id===id);dirty.delete(id);store.remove(source);if(!saved)return;Object.assign(source,saved);const row=rows.get(id);row.dataset.stopKind=source.status==='approved'?'visit':'later';const status=row.querySelector('[data-presence="status"]');if(status)status.value=source.status==='approved'?'approved':source.status==='rejected'?'rejected':'';comments.set(id,decisionComment(source.note));workspace.querySelector('.journal-stop-confirmed').textContent='Подтверждено '+data.stays.filter(reviewed).length+' из '+data.stays.length;paintList();if(active===id){editing=false;zeroAck=null;workspace.querySelector('.journal-review-note').value=comments.get(id);paintResult();workspace.querySelector('.presence-review-scroll').scrollTop=0;}}
 function openSourceDecision(id,decision){
  const stay=data.stays.find(item=>item.id===id);
  if(!stay)return;
  if(!readonly&&['detected','engineer_ok'].includes(stay.status)&&!store.read(stay)&&!dirty.has(id)){
   const row=rows.get(id),include=decision.decision==='include';
   row.dataset.stopKind=include?'visit':'excluded';
   row.querySelector('[data-presence="status"]').value=include?'approved':'rejected';
   comments.set(id,decision.note||'');
   dirty.add(id);capture();
  }
  select(id);
 }
 const destroy=()=>{sizeObserver?.disconnect();trip?.style.removeProperty('--journal-stops-min');stopMenu.destroy();design.destroy();maps.forEach(m=>m.destroy());root.removeEventListener('input',update);root.removeEventListener('change',update);root.removeEventListener('focusin',revealFocus);root.removeEventListener('pointerdown',startPointer,true);doc.defaultView.removeEventListener('pointerup',endPointer,true);doc.defaultView.removeEventListener('pointercancel',endPointer,true);};mounted.set(root,destroy);
 return {select,back,openSourceDecision,allowsSave(candidate){const key=zeroPresenceSignature(candidate);return key==null||zeroAck===key;},isDirty:()=>dirty.size>0||chosen.size>0,clearSaved(ids){for(const id of ids){chosen.delete(id);dirty.delete(id);store.remove(data.stays.find(stay=>stay.id===id));}},markSaved,discard(){chosen.clear();for(const s of data.stays)if(dirty.has(s.id))store.remove(s);dirty.clear();},destroy};
}
