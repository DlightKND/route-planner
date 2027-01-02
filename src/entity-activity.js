import {setButtonBusy} from './ui/button-state.js';
import {mountEntityActions} from './entity-actions.js';
import {orderCode} from './entity-codes.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const CONFIG={gpsTrip:{comments:'gps_record_comments',owner:'trip_id'},gpsTrack:{comments:'gps_record_comments',owner:'track_id'},job:{comments:'job_comments',owner:'job_id',history:'job_history'},order:{comments:'service_order_comments',owner:'order_id',history:'service_order_history'},trip:{comments:'trip_comments',owner:'trip_id',history:'trip_revision_history'}};
const time=v=>v?new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Kyiv',dateStyle:'short',timeStyle:'short'}):'—';
const date=v=>/^\d{4}-\d{2}-\d{2}$/.test(v||'')?v.slice(8)+'.'+v.slice(5,7)+'.'+v.slice(0,4):'—';
const actor=(id,people)=>id?(people.find(p=>p.id===id)?.full_name||'Сотрудник'):'Система';
const drafts=new Map(),fileDrafts=new Map(),mounted=new WeakMap(),labels={comment:'Комментарий',result:'Результат',event:'Событие',decision:'Решение',photo:'Фото'};
const read=async q=>{const r=await q;if(r.error)throw r.error;return r.data||[];};
// Comment attachments (migration 20261123184724): one bucket, path <kind>/<comment id>/<file id>-<name>.
const FILE_KIND={job:'job',order:'order',trip:'trip',gpsTrip:'gps',gpsTrack:'gps'},FILE_BUCKET='comment-files',FILE_LIMIT=20*1024*1024,FILE_COUNT=10;
const fileSize=n=>n<1024?n+' Б':n<1048576?Math.round(n/1024)+' КБ':(n/1048576).toLocaleString('ru-RU',{maximumFractionDigits:1})+' МБ';
// Storage keys stay ASCII; the original name is kept in comment_attachments.
const fileExtension=name=>(String(name||'').match(/\.[A-Za-z0-9]{1,10}$/)||[''])[0].toLowerCase();
// Снимки, которые браузер покажет сам, — превью прямо под комментарием; остальное — ссылками.
const isImage=f=>/^image\/(jpeg|png|webp|gif|avif)$/i.test(f.mime||'')||!f.mime&&/\.(jpe?g|png|webp|gif|avif)$/i.test(f.path||f.name||'');
async function attachFiles(db,entity,rows){
 const kind=FILE_KIND[entity],ids=rows.filter(r=>r.type==='comment').map(r=>r.id);if(!kind||!ids.length)return rows;
 try{const {data,error}=await db.from('comment_attachments').select('id,comment_id,path,name,size,mime').eq('comment_kind',kind).in('comment_id',ids);if(error)return rows;
  const byComment=new Map();for(const file of data||[]){if(!byComment.has(file.comment_id))byComment.set(file.comment_id,[]);byComment.get(file.comment_id).push(file);}
  return rows.map(r=>r.type==='comment'&&byComment.has(r.id)?{...r,files:byComment.get(r.id)}:r);
 }catch{return rows;}
}
export async function loadEntityActivityRows(db,entity,id){
 const c=CONFIG[entity];if(!c)throw new Error('Неизвестный тип карточки');
 if(entity==='gpsTrip'||entity==='gpsTrack'){
  const comments=await read(db.from(c.comments).select('id,author_id,created_at,body').eq(c.owner,id).order('created_at',{ascending:false}).limit(100));
  return attachFiles(db,entity,comments.map(row=>({...row,type:'comment',key:'gps:'+row.id,actor_id:row.author_id,at:row.created_at})));
 }
 const query=()=>db.from(c.comments).select('id,author_id,created_at,body,pinned_at,pinned_by').eq(c.owner,id),pinned=query();
 const [comments,pins,history,legacy,transfers,interventions,photos,decisions]=await Promise.all([
  read(query().order('created_at',{ascending:false}).limit(100)),
  typeof pinned.not==='function'?read(pinned.not('pinned_at','is',null).order('pinned_at',{ascending:false}).limit(100)):[],
  read(db.from(c.history).select(entity==='job'?'id,actor_id,recorded_at,event,changed_fields':entity==='trip'?'id,actor_id,recorded_at,reason,revision,snapshot':'id,actor_id,recorded_at,reason').eq(c.owner,id).order('recorded_at',{ascending:false}).limit(100)),
  entity==='trip'?read(db.from('trip_legacy_task_events').select('source_history_id,actor_id,recorded_at,reason').eq('trip_id',id).order('recorded_at',{ascending:false}).limit(100)):[],
  read(db.from('entity_responsibility_events').select('id,actor_id,reason,owner_id,curator_id,previous_owner_id,previous_curator_id,created_at').eq('entity_kind',entity).eq('entity_id',id).order('created_at',{ascending:false}).limit(100)),
  entity==='order'?[]:read(db.from('entity_status_interventions').select('id,actor_id,reason,previous_status,next_status,created_at').eq('entity_kind',entity).eq('entity_id',id).order('created_at',{ascending:false}).limit(100)),
  entity==='job'?read(db.from('job_photos').select('id,kind,created_by,created_at').eq('job_id',id).order('created_at',{ascending:false}).limit(100)):[],
  entity==='job'?read(db.from('job_change_requests').select('id,created_by,created_at,what,status').eq('job_id',id).order('created_at',{ascending:false}).limit(100)):[]
 ]);
 const map=new Map(),add=(r,type,source)=>map.set(source+':'+(r.id??r.source_history_id),{...r,type,source,key:source+':'+(r.id??r.source_history_id),actor_id:r.actor_id||r.author_id||r.created_by,at:r.created_at||r.recorded_at});
 [...comments,...pins].forEach(r=>add(r,'comment',c.comments));history.forEach(r=>add(r,'event',c.history));legacy.forEach(r=>add({...r,label:'Архив задания по выезду · '+r.reason},'event','trip_legacy_task_events'));
 transfers.forEach(r=>add({...r,label:'Передача ответственности · '+r.reason},'event','entity_responsibility_events'));
 interventions.forEach(r=>add({...r,label:`Стадия: ${r.previous_status} → ${r.next_status} · ${r.reason}`},'event','entity_status_interventions'));
 decisions.forEach(r=>add({...r,label:({open:'Ожидает согласования',accepted:'Принято',rejected:'Отклонено'}[r.status]||r.status)+' · '+r.what},'decision','job_change_requests'));
 photos.forEach(r=>add({...r,label:'Фото · '+({before:'До работ',after:'После работ',defect:'Дефект',signature:'Подпись заказчика'}[r.kind]||r.kind)},'photo','job_photos'));
 return attachFiles(db,entity,[...map.values()].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)||b.key.localeCompare(a.key)));
}
// Комментарии связанных записей (макет v17: «Все связанные / Заявка DLS-REQ-… / Ещё»):
// только комментарии, без событий — события остаются в ленте своей записи.
export async function loadRelatedComments(db,related=[]){
 const lists=await Promise.all(related.filter(r=>CONFIG[r.entity]?.comments&&r.id).map(async r=>{
  const c=CONFIG[r.entity];
  try{const rows=await read(db.from(c.comments).select('id,author_id,created_at,body').eq(c.owner,r.id).order('created_at',{ascending:false}).limit(50));
   return attachFiles(db,r.entity,rows.map(row=>({...row,type:'comment',source:c.comments,key:r.entity+':'+r.id+':'+row.id,actor_id:row.author_id,at:row.created_at,origin:{key:r.entity+':'+r.id,label:r.label}})));
  }catch{return [];}
 }));
 return lists.flat();
}
// Лента комментариев видна на каждой вкладке записи: переносим секцию в конец
// активной вкладки; на «Обзоре» она возвращается на своё место.
const homes=new WeakMap();
export function placeActivity(section,panel){
 if(!section)return;
 if(!homes.has(section)){
  // Дом — место в «Обзоре»; пока секция туда не поставлена, переносить нечего.
  if(!section.closest('[data-entity-panel="overview"]'))return;
  homes.set(section,{parent:section.parentNode,next:section.nextSibling});
 }
 const home=homes.get(section);
 if(!home.parent)return;
 if(!panel||panel.dataset.entityPanel==='overview'||panel.contains(home.parent)){
  if(section.parentNode!==home.parent)home.parent.insertBefore(section,home.next&&home.next.parentNode===home.parent?home.next:null);
  return;
 }
 if(section.parentNode!==panel||panel.lastElementChild!==section)panel.append(section);
}
const ICONS={comment:'<path d="M4 4h16v12H9l-5 4V4Z"/>',event:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',result:'<path d="m5 12 4 4L19 6"/>',photo:'<path d="m8 13 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l9-9"/>',decision:'<path d="m5 12 4 4L19 6"/>'};
const activityIcon=type=>`<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[type]||ICONS.event}</svg>`;
export const activityCountLabel=n=>n?n+' '+(n%10===1&&n%100!==11?'запись':n%10>=2&&n%10<=4&&(n%100<12||n%100>14)?'записи':'записей'):'';
// Просмотр снимков из комментария во весь экран: стрелки — соседние снимки того же комментария.
function openPhotoViewer(doc,items,start,urlOf,onFail){
 let dlg=doc.getElementById('activityViewer');
 if(!dlg){
  dlg=doc.createElement('dialog');dlg.id='activityViewer';dlg.className='activity-viewer';dlg.setAttribute('aria-label','Просмотр фото');
  dlg.innerHTML='<div class="activity-viewer-bar"><span class="activity-viewer-name"></span><span class="activity-viewer-n"></span><span class="activity-viewer-grow"></span><button type="button" class="btn ghost" data-viewer-step="-1" aria-label="Предыдущее фото">←</button><button type="button" class="btn ghost" data-viewer-step="1" aria-label="Следующее фото">→</button><a class="btn ghost" data-viewer-open target="_blank" rel="noopener" aria-label="Открыть оригинал в новой вкладке">Оригинал ↗</a><button type="button" class="btn ghost" data-viewer-close aria-label="Закрыть">×</button></div><div class="activity-viewer-stage"><img class="activity-viewer-img" alt=""></div>';
  doc.body.append(dlg);
  dlg.addEventListener('click',e=>{if(e.target===dlg||e.target.classList.contains('activity-viewer-stage')||e.target.closest('[data-viewer-close]'))dlg.close();const step=e.target.closest('[data-viewer-step]');if(step)dlg.show_?.(Number(step.dataset.viewerStep));});
  dlg.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();dlg.show_?.(e.key==='ArrowLeft'?-1:1);}});
  dlg.addEventListener('close',()=>{dlg.querySelector('img').removeAttribute('src');});
 }
 let at=Math.max(0,start);
 const paint=async()=>{const item=items[at],img=dlg.querySelector('img'),open=dlg.querySelector('[data-viewer-open]');
  dlg.querySelector('.activity-viewer-name').textContent=item.name;dlg.querySelector('.activity-viewer-n').textContent=items.length>1?(at+1)+' из '+items.length:'';
  dlg.querySelectorAll('[data-viewer-step]').forEach(b=>{b.hidden=items.length<2;});img.alt=item.name;img.removeAttribute('src');open.removeAttribute('href');
  try{const url=await urlOf(item.path);if(items[at]!==item)return;img.src=url;open.href=url;}catch(err){onFail(err);}};
 dlg.show_=step=>{at=(at+step+items.length)%items.length;void paint();};
 void paint();if(!dlg.open)dlg.showModal();
}
function attachmentsHTML(files){
 const images=files.filter(isImage),others=files.filter(f=>!isImage(f));
 return (images.length?`<ul class="activity-images">${images.map(f=>`<li><button type="button" class="activity-thumb" data-attachment-image="${esc(f.path)}" aria-label="${esc('Открыть фото '+f.name)}"><img alt="${esc(f.name)}" loading="lazy" decoding="async" data-attachment-src="${esc(f.path)}"></button></li>`).join('')}</ul>`:'')
  +(others.length?`<ul class="activity-files">${others.map(f=>`<li><a href="#" data-attachment-path="${esc(f.path)}">${esc(f.name)}</a> <span class="hint">${esc(fileSize(Number(f.size)||0))}</span></li>`).join('')}</ul>`:'');
}
function renderEntry(row,people,{canPin=false,onOpenResult}={}){
 const type=row.type||'event',pin=type==='comment'&&canPin&&!row.origin?`<button type="button" class="activity-pin btn ghost" data-pin="${esc(row.id)}" aria-pressed="${!!row.pinned_at}" aria-label="Действия с комментарием" title="${row.pinned_at?'Комментарий закреплён':'Действия с комментарием'}">⋯</button>`:'';
 let body='';
 if(type==='comment')body=`<p class="activity-body">${esc(row.body).replaceAll('\n','<br>')}</p>${attachmentsHTML(row.files||[])}`;
 else if(type==='result'){
  const s=row.snapshot||{},items=s.items||[];
  body=`<p class="activity-body activity-result-subject">Результат сохранён · ${esc(s.title||'Выполнение задания')}</p><p class="hint">Выполнено ${esc(date(row.actual_date))}${s.number||s.task_id?' · задание '+esc(orderCode({id:s.task_id,number:s.number})):''}${s.trip_id?' · '+esc(s.trip_label||'По выезду'):''}</p>${items.length?`<div class="activity-result-lines">${items.map(i=>`<div><span>${esc(i.title)}</span><b>${esc(i.done_qty??0)} / ${esc(i.planned_qty??0)} ${esc(i.unit)}</b>${i.result_note?'<p>'+esc(i.result_note)+'</p>':''}</div>`).join('')}</div>`:''}${s.note?'<p class="activity-body">'+esc(s.note).replaceAll('\n','<br>')+'</p>':''}${s.basis?'<details><summary>Основание исторического факта</summary><p>'+esc(s.basis)+'</p></details>':''}`;
 }else{
  body=`<p class="activity-body">${esc(row.label||row.event||row.reason||`Изменение плана · версия ${row.revision??'—'}`)}</p>`;
  if(type==='photo')body+=`<button class="btn ghost sm" type="button" data-photo="${esc(row.id)}">Открыть фото</button>`;
  if(row.snapshot&&type==='event'){const s=row.snapshot;body+=`<details><summary>Данные до изменения</summary><p>Период: ${esc(date(s.date_from))}${s.date_to?' — '+esc(date(s.date_to)):''}</p><p>Объектов: ${esc(s.job_ids?.length??0)} · точек маршрута: ${esc(s.route_stops?.length??0)}</p></details>`;}
 }
 const kind=type==='comment'?(row.origin?`<span class="hint activity-origin">${esc(row.origin.label)}</span>`:''):`<span class="hint activity-type">${labels[type]||'Событие'}</span>`;
 return `<article class="activity-entry activity-item is-${type}" data-activity-key="${esc(row.key)}"><span class="activity-icon">${activityIcon(type)}</span><div class="activity-entry-body"><div class="activity-meta"><strong class="activity-author">${esc(actor(row.actor_id,people))}</strong><time datetime="${esc(row.at)}">${esc(time(row.at))}</time>${kind}${pin}</div>${body}${type==='result'&&onOpenResult?'<button type="button" class="btn ghost sm" data-activity-open-result>Открыть результат →</button>':''}</div></article>`;
}
function renderTimeline(rows,people,options){return rows.map(row=>renderEntry(row,people,options)).join('');}
export async function loadEntityActivity(db,entity,id,people=[]){const rows=await loadEntityActivityRows(db,entity,id);return rows.map(r=>renderEntry(r,people)).join('')||'<p class="activity-empty">Пока нет записей.</p>';}
export function mountEntityActivity({root,db,entity,id,userId,people=()=>[],canPin=()=>false,onRecordResult,onOpenResult,onOpenPhoto,onError=()=>{},label='',related=null}){
 if(!root||!id)return;mounted.get(root)?.destroy();const loadedUser=userId(),key='activity-draft:'+loadedUser+':'+entity+':'+id;let alive=true,rows=[];root.dataset.entityId=id;root.dataset.entityKind=entity;
 root.innerHTML=`<div class="section-top activity-section-top"><h2>Комментарии</h2><span class="hint" data-activity-total></span></div><div class="activity-filters" role="group" aria-label="Чьи записи показать" data-activity-filters hidden></div><form class="entity-activity-form activity-composer comment-form"><div class="comment-input"><textarea name="body" maxlength="4000" rows="2" placeholder="Написать комментарий" aria-label="Написать комментарий"></textarea></div><div class="comment-actions activity-composer-actions">${FILE_KIND[entity]&&db.storage?'<span class="btn comment-attach" title="Прикрепить файлы"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 13 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l9-9"/></svg><span class="sr-only">Прикрепить файлы</span><input type="file" multiple data-comment-files aria-label="Прикрепить файлы"></span>':''}<button class="btn" type="submit" disabled>Отправить</button></div><ul class="comment-file-names" data-comment-file-names></ul><p class="hint comment-status" role="status"></p></form><details class="activity-pins" hidden><summary></summary><div></div></details><div class="entity-activity-feed" aria-live="polite"><p class="hint">Загружаю ленту…</p></div><button type="button" class="btn ghost activity-more" data-activity-more hidden></button>`;
 const form=root.querySelector('form'),input=form.elements.body,status=form.querySelector('[role=status]'),feed=root.querySelector('.entity-activity-feed'),pins=root.querySelector('.activity-pins');
 try{input.value=drafts.get(key)||window.sessionStorage.getItem(key)||'';}catch{input.value=drafts.get(key)||'';}
 const submit=form.querySelector('[type=submit]'),more=root.querySelector('[data-activity-more]'),total=root.querySelector('[data-activity-total]'),filtersBox=root.querySelector('[data-activity-filters]');let limit=5,filter='all',relatedList=[];const picker=form.querySelector('[data-comment-files]'),names=form.querySelector('[data-comment-file-names]');let files=fileDrafts.get(key)||[];
 const syncSubmit=()=>{submit.disabled=!input.value.trim()&&!files.length;};
 const paintFiles=()=>{fileDrafts.set(key,files);names.innerHTML=files.map((f,i)=>`<li><span>${esc(f.name)}</span> <span class="hint">${esc(fileSize(f.size))}</span><button type="button" class="btn ghost sm" data-comment-file-remove="${i}" aria-label="Убрать файл ${esc(f.name)}">×</button></li>`).join('');syncSubmit();};
 if(picker)picker.onchange=()=>{const chosen=[...picker.files||[]],tooBig=chosen.filter(f=>f.size>FILE_LIMIT),validChosen=chosen.filter(f=>f.size<=FILE_LIMIT),overflow=(files.length+validChosen.length)>FILE_COUNT;files=[...files,...validChosen].slice(0,FILE_COUNT);picker.value='';status.textContent=tooBig.length?'Файл больше 20 МБ не прикреплён: '+tooBig.map(f=>f.name).join(', '):overflow?'К комментарию можно прикрепить до '+FILE_COUNT+' файлов.':'';paintFiles();};
 names.addEventListener('click',e=>{const b=e.target.closest('[data-comment-file-remove]');if(!b)return;files=files.filter((_,i)=>i!==Number(b.dataset.commentFileRemove));paintFiles();});
 paintFiles();
 const remember=()=>{drafts.set(key,input.value);try{if(input.value)window.sessionStorage.setItem(key,input.value);else window.sessionStorage.removeItem(key);}catch{/* memory draft still survives remount */}};input.addEventListener('input',()=>{remember();syncSubmit();});syncSubmit();input.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();form.requestSubmit?.();}});
 const paint=()=>{
  if(!alive)return;const pinned=rows.filter(r=>r.type==='comment'&&r.pinned_at);pins.hidden=!pinned.length;pins.querySelector('summary').textContent='Закреплено · '+pinned.length;pins.querySelector('div').innerHTML=pinned.map(r=>renderEntry(r,people(),{canPin:canPin()})).join('');
  const shown=filter==='all'?rows:filter==='self'?rows.filter(r=>!r.origin):rows.filter(r=>r.origin?.key===filter);
  total.textContent=activityCountLabel(shown.length);
  paintFilters();
  const visible=shown.filter(r=>!r.pinned_at||!pins.open);feed.innerHTML=renderTimeline(visible.slice(0,limit),people(),{canPin:canPin(),onOpenResult})||'<p class="activity-empty">Пока нет комментариев и событий.</p>';
  more.hidden=visible.length<=limit;more.textContent='Показать ещё · '+Math.max(0,visible.length-limit);
  void showImages();
 };
// Превью вложений: подписанные ссылки на час, одним запросом на все новые снимки ленты.
 const imageUrls=new Map();
 const imageUrl=async path=>{const hit=imageUrls.get(path);if(hit&&hit.until>Date.now())return hit.url;const {data,error}=await db.storage.from(FILE_BUCKET).createSignedUrl(path,3600);if(error)throw error;imageUrls.set(path,{url:data.signedUrl,until:Date.now()+55*60000});return data.signedUrl;};
 async function showImages(){
  const imgs=[...root.querySelectorAll('img[data-attachment-src]:not([src])')];if(!imgs.length||!db.storage)return;
  const now=Date.now(),need=[...new Set(imgs.map(i=>i.dataset.attachmentSrc).filter(p=>!(imageUrls.get(p)?.until>now)))];
  if(need.length){try{const {data,error}=await db.storage.from(FILE_BUCKET).createSignedUrls(need,3600);if(error)throw error;for(const r of data||[])if(r?.path&&r.signedUrl)imageUrls.set(r.path,{url:r.signedUrl,until:now+55*60000});}catch(err){onError(err);}}
  if(!alive)return;
  for(const img of imgs){const hit=imageUrls.get(img.dataset.attachmentSrc);if(hit)img.src=hit.url;else img.closest('li')?.classList.add('is-missing');}
 }
 function paintFilters(){
  if(!relatedList.length){filtersBox.hidden=true;filtersBox.innerHTML='';return;}
  const chip=(key,text)=>`<button type="button" class="chip" data-activity-filter="${esc(key)}" aria-pressed="${filter===key}">${esc(text)}</button>`;
  // Макет v17: «Все связанные · эта запись · Ещё ▾»; остальные связанные записи — в раскрывающемся «Ещё».
  const seen=new Set(),uniq=relatedList.filter(r=>{const k=r.entity+':'+r.id;if(seen.has(k))return false;seen.add(k);return true;});
  const active=uniq.find(r=>r.entity+':'+r.id===filter),wasOpen=filtersBox.querySelector('[data-activity-filter-more]')?.open;
  filtersBox.hidden=false;
  filtersBox.innerHTML=chip('all','Все связанные')+chip('self',label||'Эта запись')+
   `<details class="activity-filter-more" data-activity-filter-more${wasOpen?' open':''}><summary class="chip" aria-pressed="${!!active}">${esc(active?active.label:'Ещё')}<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></summary><div class="activity-filter-list" role="group" aria-label="Другие связанные записи">${uniq.map(r=>chip(r.entity+':'+r.id,r.label)).join('')}</div></details>`;
  filtersBox.querySelectorAll('[data-activity-filter]').forEach(b=>{b.onclick=()=>{filter=b.dataset.activityFilter;limit=5;const more=filtersBox.querySelector('[data-activity-filter-more]');if(more)more.open=false;paint();};});
 }
 const refresh=async()=>{try{
  if(typeof related==='function'){try{relatedList=(await related())||[];}catch{relatedList=[];}}else if(Array.isArray(related))relatedList=related;
  const [own,others]=await Promise.all([loadEntityActivityRows(db,entity,id),relatedList.length?loadRelatedComments(db,relatedList):[]]);
  const loaded=[...own,...others].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)||String(b.key).localeCompare(String(a.key)));
  if(alive){rows=loaded;paint();}}catch(e){if(alive){feed.innerHTML=`<p class="err">Лента недоступна: ${esc(e.message)}</p><button type="button" class="btn" data-activity-retry>Повторить</button>`;onError(e);}}};pins.addEventListener('toggle',paint);
 const onFileClick=async e=>{
  if(!alive)return;
  const fileLink=e.target.closest('[data-attachment-path]');
  const thumb=e.target.closest('[data-attachment-image]');
  if(thumb){e.preventDefault();const list=[...thumb.closest('.activity-images').querySelectorAll('[data-attachment-image]')];
   openPhotoViewer(root.ownerDocument,list.map(b=>({path:b.dataset.attachmentImage,name:b.querySelector('img')?.alt||'Фото'})),list.indexOf(thumb),imageUrl,err=>{status.textContent='Фото недоступно: '+(err.message||err);onError(err);});return;}
  if(fileLink){e.preventDefault();try{const {data,error}=await db.storage.from(FILE_BUCKET).createSignedUrl(fileLink.dataset.attachmentPath,300);if(error)throw error;root.ownerDocument.defaultView.open(data.signedUrl,'_blank','noopener');}catch(err){status.textContent='Файл недоступен: '+(err.message||err);onError(err);}return;}
 };
 const onActionClick=e=>{
  if(!alive)return;const target=e.target.closest('button');if(!target)return;
  if(target.hasAttribute('data-activity-more')){limit+=20;paint();return;}
  if(target.hasAttribute('data-activity-result'))onRecordResult?.();if(target.hasAttribute('data-activity-retry'))refresh();if(target.dataset.photo)onOpenPhoto?.(target.dataset.photo);
  if(target.hasAttribute('data-activity-open-result'))onOpenResult?.(rows.find(row=>row.key===target.closest('[data-activity-key]')?.dataset.activityKey));
  if(target.dataset.pin){if(target.dataset.pinMenuMounted)return;target.dataset.pinMenuMounted='true';const row=rows.find(r=>r.id===target.dataset.pin&&r.type==='comment');mountEntityActions({trigger:target,items:[{label:row.pinned_at?'Открепить комментарий':'Закрепить комментарий',onSelect:async()=>{target.disabled=true;try{if(userId()!==loadedUser)throw new Error('Аккаунт изменился. Открой страницу заново.');const {error}=await db.rpc('entity_activity_pin',{p_kind:entity,p_id:id,p_comment:row.id,p_pinned:!row.pinned_at});if(error)throw error;await refresh();}catch(err){status.textContent=err.message;onError(err);}finally{if(target.isConnected)target.disabled=false;}}}]});target.onclick();}
 };
 root.addEventListener('click',onFileClick);
 root.addEventListener('click',onActionClick);
 form.onsubmit=async e=>{e.preventDefault();const text=input.value.trim();if(!text&&!files.length)return;if(userId()!==loadedUser){status.textContent='Аккаунт изменился. Открой страницу заново.';return;}
  const body=text||('Вложения: '+files.map(f=>f.name).join(', ')).slice(0,4000),sending=[...files];
  submit.disabled=true;input.disabled=true;setButtonBusy(submit,true);status.textContent='Отправляю…';
  try{
   const c=CONFIG[entity],insert=db.from(c.comments).insert({[c.owner]:id,body,author_id:userId()}),response=sending.length&&typeof insert.select==='function'?await insert.select('id').single():await insert;
   if(response.error)throw response.error;if(!alive)return;
   const commentId=response.data?.id,failed=[],failedFiles=[];
   if(sending.length&&commentId&&db.storage){
    for(const file of sending){
     try{
      const path=`${FILE_KIND[entity]}/${commentId}/${crypto.randomUUID()}${fileExtension(file.name)}`;
      const up=await db.storage.from(FILE_BUCKET).upload(path,file,{contentType:file.type||undefined,upsert:false});if(up.error)throw up.error;
      const row=await db.from('comment_attachments').insert({comment_kind:FILE_KIND[entity],comment_id:commentId,path,name:file.name.slice(0,255),size:file.size,mime:file.type||null});if(row.error)throw row.error;
     }catch(err){failed.push(file.name);failedFiles.push(file);onError(err);}
    }
   }
   input.value='';remember();files=failedFiles;paintFiles();
   status.textContent=failed.length?'Комментарий добавлен, но не загружены файлы: '+failed.join(', ')+'.':'Комментарий добавлен.';
   await refresh();
  }catch(err){if(alive){status.textContent=err.message||'Не удалось отправить';onError(err);}}
  finally{setButtonBusy(submit,false);if(alive){input.disabled=false;syncSubmit();}}
 };
 const controller={refresh,destroy:()=>{remember();alive=false;root.removeEventListener('click',onFileClick);root.removeEventListener('click',onActionClick);}};mounted.set(root,controller);refresh();return controller;
}
