import {finEsc as esc,finMoneySummary} from '../fin/format.js';
import {finOperationId} from '../fin/errors.js';
import {editorMap} from './editor-map.js';
import {gpsCode,tripCode} from '../entity-codes.js';
import {taskNo} from './model.js';
import {kyivClock,kyivDate,fromKyiv,parseDuration,durationClock,legWarnings,reverseOption,
 retimedLeg,original,sameGap,segmentKey} from '../core/gps-edit.js';

const km=v=>Number.isFinite(+v)&&v!=null?Number(v).toLocaleString('ru-RU',{maximumFractionDigits:2})+' км':'—';
const stamp=t=>kyivDate(t).replace('T',' ');
const pair=(a,b)=>kyivClock(a)+'–'+kyivClock(b);
const btn=(key,txt,cls='')=>`<button type="button" class="btn ${cls}" data-gx="${key}">${txt}</button>`;
const link=(key,txt)=>btn(key,txt,'ghost sm');
// Способ расчёта участка — строка списка «Как считать участок», как радиокнопка.
const option=(key,name,hint,amount='')=>`<button type="button" class="gre-option" data-gx="${key}" aria-pressed="false"><i aria-hidden="true"></i><span>${name}<small>${hint}</small></span><b>${amount}</b></button>`;
const iso=t=>new Date(t).toISOString();
const changed=p=>p.reset||p.start!==Date.parse(p.from)||p.end!==Date.parse(p.to);
const duration=p=>(p.end-p.start)/1000;
const sum=parts=>parts.reduce((n,p)=>n+duration(p),0);
const fmt=t=>durationClock(t).replace(/:00$/,'');
const gapSide={before:'До GPS',after:'После GPS',between:'Между точками',island:'Внутри разрыва'};

// Правка участка дороги и границ стоянки на GPS-записи. host — панель справа (правка
// раскрывается в ней), mapDock — «Карта выезда», куда встаёт карта участка. Без host —
// окно на весь экран (телефон). rate — ставка за км для «Как изменится расчёт».
export function openGpsEditor({root,host=null,mapDock=null,trip,track,stay,legs,leg,review,fin,title,stopName,pane,readonly,
 leaflet,makeBase,onSaved,onClose,onConflict,switchLeg,rate=null,currency='грн'}){
 const doc=root.ownerDocument,win=doc.defaultView;
 const inline=!!host;
 const dialog=doc.createElement(inline?'section':'dialog');
 dialog.id='gx-editor';
 dialog.className='gre'+(inline?' gre-inline':' gre-dialog');
 dialog.setAttribute('aria-labelledby','gx-title');
 if(inline)dialog.setAttribute('open','');
 let mapEl=null;
 const data=track?.data||track||{},segments=data.segments||[],s=leg?.s;
 const ev=stay?.presence_evidence;
 const gps=ev?.gps_intervals||[];
 const parts=(ev?.recovery_parts||[]).filter(p=>p.key&&p.gap_from&&p.gap_to).map(p=>({...p,
  start:Date.parse(p.from),end:Date.parse(p.to),low:Date.parse(p.gap_from),high:Date.parse(p.gap_to)}));
 let current=parts.find(p=>sameGap(p,s))||parts[0];
 const gpsSeconds=gps.reduce((a,p)=>a+(Date.parse(p.to)-Date.parse(p.from))/1000,0);
 const baseline=gpsSeconds+sum(parts);
 const reverse=s?reverseOption(segments,leg.index):null;
 const previousHours=review.stays.find(a=>a.id===stay?.id)?.split?.rows||[];
 const allocations=previousHours.map(p=>{
  const task=review.tasks?.find(t=>t.task_id===p.task_id);
  return (taskNo(task)||task?.title||'Задание')+' · '+Math.round(p.hours*60)+' мин';
 }).join(', ');
 const version={p_trip_id:trip.id,p_version:review.review_version,p_revision:review.trip.workbench_revision};
 let mode='',candidate=null,via=[],routeSeq=0,previewSeq=0,timer,waiting=false,routeError='',timeError='';
 let preview=null,busy=false,closed=false,near=false,stale=false,pendingOp=null,map=null;
 const get=id=>dialog.querySelector('#gx-'+id)||mapEl?.querySelector('#gx-'+id);
 const action=name=>dialog.querySelector('[data-gx="'+name+'"]')||mapEl?.querySelector('[data-gx="'+name+'"]');
 const show=(el,ok)=>{el.hidden=!ok;};
 const amount=Number(data.km??((+data.roadKm||0)+(+data.trackKm||0)+(+data.lineKm||0)));
 const available=!!review.editor&&review.editor.ready!==false&&!!review.review_version&&(!s||!!leg.key);
 readonly=readonly||!available;
 const canTime=parts.length>0&&!readonly;
 const canRoute=!!s&&!readonly;
 const origin=original(s);
 const auto=origin&&legWarnings(origin,origin.driveSeconds||(Date.parse(origin.toTs)-Date.parse(origin.fromTs))/1000);
 const sub=s?pair(origin.gapFromTs||origin.fromTs,origin.gapToTs||origin.toTs):stay?pair(stay.stay_from,stay.stay_to):'';
 const note=origin&&auto?.direct!=null?
  'По прямой '+km(auto.direct)+(auto.offset>.15?' · смещение '+km(auto.offset):''):'';
 const timeFields=`
   <div class="gre-fields">
    <div class="gre-field"><label for="gx-bound" id="gx-bound-label">Отъезд</label><div class="gre-clock">
      ${btn('less','−5','gre-step')}<input id="gx-bound" inputmode="numeric" placeholder="ЧЧ:ММ" maxlength="8" autocomplete="off">${btn('more','+5','gre-step')}
    </div></div>
    <div class="gre-field"><label for="gx-duration">Длительность</label><input id="gx-duration" inputmode="numeric" placeholder="ЧЧ:ММ" maxlength="9" autocomplete="off"></div>
   </div>
   <details id="gx-exact" class="gre-exact"><summary>Дата и время обеих границ</summary>
    <div class="gre-fields">${['start','end'].map((key,i)=>`<div class="gre-field"><label for="gx-${key}-date">${i?'Конец':'Начало'}</label>
    <div class="gre-pair"><input type="date" id="gx-${key}-date"><input type="time" step="1" aria-label="${i?'Конец':'Начало'}, время" id="gx-${key}-time"></div></div>`).join('')}</div>
   </details>
   <p id="gx-field-error" class="gre-note is-error" role="alert" hidden></p>
   <div class="gre-scale"><div class="gre-between"><span>Стоянка <b id="gx-extra"></b></span><span id="gx-drive"></span></div>
    <input type="range" id="gx-range" data-ui-exact="true" min="0" step="1" aria-label="Изменить границу стоянки">
    <div class="gre-between gre-ticks"><span id="gx-low"></span><span id="gx-high"></span></div></div>
   <div class="gre-row">${link('zero',gpsSeconds?'Только GPS':'Стоянки не было')}${link('restoreTime','Вернуть расчёт')}</div>
   <p id="gx-time-note" class="gre-note" hidden></p>`;
 dialog.innerHTML=`
  <header class="gre-head"><div><h3 id="gx-title" tabindex="-1" title="${esc(title)}">${esc(title)}</h3>
   <p>Запись ${esc(gpsCode(trip,'trip:'+trip.id)!=='—'?gpsCode(trip,'trip:'+trip.id):tripCode(trip))} · ${s?'без GPS':'стоянка'} ${sub} · Киев</p></div>
   <button type="button" class="btn gr-icon" data-gx="close" aria-label="Закрыть">×</button></header>
  <div class="gre-tabbar"><nav class="seg gre-tabs" aria-label="Что изменить">${btn('road','Дорога <span id="gx-km-tab"></span>','ghost sm')}${btn('stop','Время <span id="gx-stop-tab"></span>','ghost sm')}</nav></div>
  <div id="gx-work" class="gre-work">
   <section class="gre-map">
    <div id="gx-canvas" role="region" aria-label="Карта участка"></div>
    <div class="gre-caption"><span class="gre-key is-gps">GPS</span><span id="gx-legend-selected" class="gre-key is-selected">Выбрано</span>
     <label id="gx-old" class="gre-key is-old" hidden><input type="checkbox" id="gx-compare" checked> Было</label>
     ${link('zoom','У точек GPS')}</div>
   </section>
   <section id="gx-time" class="gre-section">
    <div class="gre-between"><h4 title="${esc(stopName||'')}">${s?'Границы участка':'Время стоянки'}</h4>${canTime?link('resetTime','Сбросить'):''}</div>
    <p class="gre-anchor">${gps.length?gps.map(p=>pair(p.from,p.to)).join(', ')+' · '+fmt(gpsSeconds)+' по GPS':
      stay?(ev?'Точное время стоянки GPS не зафиксировал.':pair(stay.stay_from,stay.stay_to)+' · защищённый интервал'):'У участка нет связанной стоянки.'}</p>
    ${parts.length>1?`<div class="gre-field"><label for="gx-part">Часть стоянки</label><select id="gx-part">${parts.map((p,i)=>`<option value="${i}" ${p===current?'selected':''}>${esc(gapSide[p.side]||'Разрыв')} · ${pair(p.low,p.high)}</option>`).join('')}</select></div>`:''}
    ${canTime?timeFields:`<p class="gre-note">${current?stamp(current.start)+' — '+stamp(current.end):'Границы подтверждённого GPS не изменяются.'}</p>`}
   </section>
   <section id="gx-road" class="gre-section">
    <div class="gre-between"><h4>Как считать участок</h4>${canRoute?link('resetRoad','Сбросить'):''}</div>
    ${legs.length>1?`<div class="gre-field"><label for="gx-leg">Участок дороги</label><select id="gx-leg">${legs.map((l,i)=>`<option value="${i}" ${l===leg?'selected':''}>${pair(l.s.fromTs,l.s.toTs)} · ${km(l.s.km)}${l.pending?' · проверить':''}</option>`).join('')}</select></div>`:''}
    ${s?`<p class="gre-note">${esc(note)}${s.gps_source?' · '+esc(s.gps_source):''}</p>`:''}
    ${canRoute?`<div id="gx-routes" class="gre-options" role="group" aria-label="Как считать участок">
      ${option('auto',origin.kind==='line'?'По прямой':leg.risk?'Расчётный объезд':'Расчётный путь',s.gps_mode?'вернуть автодостройку':'как сейчас',km(origin.km))}
      ${reverse?option('reverse','Обратно тем же путём','по предыдущему проезду','≈ '+km(reverse.km)):''}
      ${option('rebuild','Перестроить по GPS','точнее привязать к точкам')}
      ${option('via','Через точки на карте','отметить, где ехали')}
      ${option('manual','Ввести пробег по документу','путевой лист, одометр',s.gps_mode==='manual'?km(s.km):'')}
      ${option('defer','Уточнить позже','приёмка будет недоступна')}
     </div>
     <div id="gx-special" hidden>
      <div id="gx-via" class="gre-sub" hidden><p class="gre-note">Добавляйте точки по ходу движения. Перетащите точку или нажмите на неё, чтобы убрать.</p>
       <div id="gx-point-list" class="gre-row"></div>${link('remove','Убрать последнюю точку')}</div>
      <div id="gx-only" class="gre-sub gre-fields" hidden>
       <div class="gre-field"><label for="gx-km">Пробег участка, км</label><input id="gx-km" inputmode="decimal" autocomplete="off" maxlength="7" placeholder="Например, 32,5"></div>
       <div class="gre-field"><label for="gx-evidence">Источник</label><select id="gx-evidence"><option>Путевой лист</option><option>Одометр</option><option>Со слов водителя</option></select></div>
       <p class="gre-note">Геометрия дороги останется неизвестной: на карте — только края разрыва.</p></div></div>
     ${btn('retry','Повторить запрос','ghost sm')}`:
      `<p class="gre-note">${s?'Участок · '+km(s.km):'Выберите достроенный участок на графике, в списке или на карте.'}</p>`}
    <div id="gx-impact" class="gre-impact"><p class="gre-impact-title">Как изменится расчёт</p>
     <div id="gx-comparison" hidden></div><div id="gx-rate"><span id="gx-speed"></span><b id="gx-average"></b></div>
     <div id="gx-values" aria-live="polite"></div></div>
    <div id="gx-advice" class="gre-advice"><p id="gx-explain"></p>
     <label id="gx-confirm" class="gre-check" hidden><input type="checkbox" id="gx-verify"><span id="gx-agreement"></span></label></div>
   </section>
  </div>
  <footer class="gre-foot">
   <p id="gx-warning" role="status"></p>
   <div id="gx-buttons" class="gre-row">${!readonly?btn('save','Сохранить','amber'):''}${btn('cancel',readonly?'Закрыть':'Отмена')}</div>
   <div id="gx-discard" class="gre-discard" hidden><b>Выйти без сохранения?</b><div class="gre-row">${btn('keep','Продолжить правку','amber')}${btn('drop','Выйти')}</div></div>
  </footer>`;
 if(inline){
  host.append(dialog);
  if(mapDock){
   mapEl=dialog.querySelector('.gre-map');
   mapEl.classList.add('is-docked');
   mapDock.append(mapEl);
   get('work').classList.add('is-no-map');
  }
 }else doc.body.append(dialog);
 const save=action('save');
 const warn=msg=>{get('warning').textContent=msg||'';};
 const dirty=()=>!!(timeError||mode||parts.some(changed));
 function alignViewport(){
  if(inline)return;
  if(win.visualViewport)dialog.style.top=win.visualViewport.offsetTop+'px';
 }
 // A soft keyboard can resize only the visual viewport, after the input
 // already received focus. Move the form within the dialog, never the journal.
 const work=get('work');
 const inputObserver=win.ResizeObserver&&new win.ResizeObserver(()=>{
  const input=doc.activeElement;
  if(!dialog.open||!work.contains(input)||!input.matches('input,select'))return;
  const visible=work.getBoundingClientRect(),field=input.getBoundingClientRect();
  if(field.bottom>visible.bottom)work.scrollTop+=Math.ceil(field.bottom-visible.bottom);
  else if(field.top<visible.top)work.scrollTop-=Math.ceil(visible.top-field.top);
 });
 function resize(){
  const tabs=dialog.querySelector('.gre-tabbar');
  if(inline){tabs.hidden=true;map?.resize();return;}
  const height=win.visualViewport?.height||win.innerHeight;
  dialog.classList.toggle('is-mobile',win.innerWidth<=760);
  tabs.hidden=win.innerWidth>760;
  dialog.classList.toggle('is-compact',height<=520);
  dialog.classList.toggle('is-keyboard',height+1<win.innerHeight);
  dialog.style.setProperty('--gre-vh',height+'px');
  alignViewport();
  map?.resize();
 }
 function tab(next){
  dialog.dataset.pane=next;
  for(const name of ['road','stop'])action(name)?.setAttribute('aria-pressed',String(name===next));
  get('work').scrollTop=0;
  if(next==='road')win.requestAnimationFrame(()=>map?.resize());
 }
 function close(){
  closed=true;clearTimeout(timer);previewSeq++;routeSeq++;
  win.removeEventListener('resize',resize);win.visualViewport?.removeEventListener('resize',resize);
  win.visualViewport?.removeEventListener('scroll',alignViewport);
  inputObserver?.disconnect();
  map?.destroy();map=null;dialog.close?.();dialog.remove();mapEl?.remove();onClose?.();
 }
 function discard(ask){
  get('work').inert=ask||!!pendingOp;dialog.querySelector('nav').inert=ask;
  show(get('buttons'),!ask);show(get('discard'),ask);
  (ask?action('keep'):get('title')).focus({preventScroll:true});
 }
 function cancel(){
  if(busy)return;
  if(pendingOp&&get('discard').hidden){
   get('discard').querySelector('b').textContent='Сервер мог сохранить изменения. Закрыть без проверки результата?';
   discard(true);return;
  }
  if(!get('discard').hidden)discard(false);
  else if(dirty())discard(true);else close();
 }
 function draw(){
  show(get('old'),!!candidate);
  map?.render(candidate,get('compare').checked,mode==='via'?via:null);
 }
 function syncFields(skip){
  if(!current||!canTime)return;
  const p=current,before=p.side==='before',edge=before?p.start:p.end;
  const put=(id,v)=>{if(id!==skip)get(id).value=v;};
  const total=gpsSeconds+sum(parts);
  get('bound-label').textContent=before?'Прибытие':'Отъезд';
  put('bound',kyivClock(edge));put('duration',fmt(total));
  for(const name of ['start','end']){
   const [date,time]=kyivDate(p[name]).split('T');
   put(name+'-date',date);put(name+'-time',time);
  }
  const range=get('range');
  range.max=Math.round((p.high-p.low)/1000);
  range.value=Math.round((edge-p.low)/1000);
  range.style.setProperty('--pos',(100*range.value/Math.max(1,range.max))+'%');
  range.setAttribute('aria-valuetext',kyivClock(edge));
  get('low').textContent=kyivClock(p.low);get('high').textContent=kyivClock(p.high);
  get('extra').textContent='+'+fmt(duration(p));
  action('resetTime').disabled=!changed(p)&&!timeError;
  show(action('restoreTime'),!!p.gps_original);
  action('zero').disabled=duration(p)===0&&!timeError;
  action('less').disabled=edge-300000<p.low;
  action('more').disabled=edge+300000>p.high;
  if(get('part'))get('part').disabled=!!timeError;
 }
 function editTime(id){
  const p=current,head=p.side==='before',field=head?'start':'end';
  const value=get(id)?.value;
  let start=p.start,end=p.end,next;
  if(id==='resetTime'||id==='restoreTime'){
   const base=id==='restoreTime'?original(p):p;
   start=Date.parse(base.from);end=Date.parse(base.to);
  }else if(id==='zero'){
   if(head)start=end;else end=start;
  }else if(id.endsWith('-date')||id.endsWith('-time')){
   const read=k=>fromKyiv(get(k+'-date').value+'T'+get(k+'-time').value);
   if(id.startsWith('start'))start=read('start');else end=read('end');
  }else{
   if(id==='bound'){
    const m=/^(\d{1,2}):?([0-5]\d)(?::?([0-5]\d))?$/.exec(value);
    if(m){
     const clock=m[1].padStart(2,'0')+':'+m[2]+':'+(m[3]||'00');
     const dates=[...new Set([p[field],p.low,p.high].map(v=>kyivDate(v).slice(0,10)))];
     next=dates.map(day=>fromKyiv(day+'T'+clock)).find(v=>v>=p.low&&v<=p.high);
    }
   }else if(id==='duration'){
    const sec=parseDuration(value)-gpsSeconds-sum(parts.filter(q=>q!==p));
    next=head?end-sec*1000:start+sec*1000;
   }else if(id==='range')next=p.low+Number(value)*1000;
   else next=p[field]+(id==='more'?300000:-300000);
   if(head)start=next;else end=next;
  }
  timeError=!Number.isFinite(start)||!Number.isFinite(end)||start<p.low||end>p.high||end<start||
    (start===end&&!['zero','resetTime','restoreTime','range','duration','bound'].includes(id))?
    'Укажите время с '+stamp(p.low)+' до '+stamp(p.high)+'. Конец должен быть позже начала.':'';
  if(!timeError){
   p.reset=id==='restoreTime';p.start=start;p.end=end;syncFields(id);
  }
  action('resetTime').disabled=!changed(p)&&!timeError;
  if(get('part'))get('part').disabled=!!timeError;
  get('field-error').textContent=timeError;show(get('field-error'),timeError);
  get('verify').checked=false;update();
 }
 function payload(){
  const item={parts:parts.filter(changed).map(p=>p.reset?{key:p.key,reset:true}:
    {key:p.key,from:iso(p.start),to:iso(p.end),zero:p.start===p.end})};
  if(item.parts.length)item.stay_id=stay.id;
  if(candidate){
   const {mode:source,km:distance,line,sec,via:points,source:evidence}=candidate;
   item.road={key:leg.key,mode:source,confirmed:get('verify').checked};
   if(source==='manual')Object.assign(item.road,{km:distance,source:evidence});
   if(source==='route')Object.assign(item.road,{km:distance,sec,line,via:points});
  }
  return item;
 }
 function values(trackKm,stopSeconds,pending){
  const metric=(name,value)=>`<div><span>${name}</span><strong>${value}</strong></div>`;
  const diff=trackKm-amount;
  const total=(Math.abs(diff)>.005?`<s>${km(amount)}</s> → `:'')+km(trackKm)+(pending?' + ?':'')+
    (Math.abs(diff)>.005&&!pending?`<em>${diff<0?'−':'+'}${km(Math.abs(diff))}</em>`:'');
  const money=rate!=null&&!pending&&Math.abs(diff)>.005?metric('Расход км',`<s>${finMoneySummary(amount*rate,currency)}</s> → ${finMoneySummary(trackKm*rate,currency)}`):'';
  get('values').innerHTML=metric('Пробег выезда',total)+money+(stay?metric('Стоянка',
   (stopSeconds!==baseline?'<s>'+fmt(baseline)+'</s> → ':'')+fmt(stopSeconds)):'');
 }
 function failed(error){
  if(['PT409','40001'].includes(error?.code)||error?.status===409){
   stale=true;
   warn('Данные изменились. Черновик сохранён. Обновите сверку и проверьте его ещё раз.');
   save.textContent='Обновить сверку';save.disabled=false;
  }else{
   warn(error?.message||'Не удалось сверить данные. Повторите запрос.');
   if(save){save.disabled=false;save.textContent='Проверить снова';}
  }
 }
 function update(){
  clearTimeout(timer);const seq=++previewSeq;preview=null;
  const editedTime=parts.some(changed),secs=gpsSeconds+sum(parts);
  const applied=candidate?.mode==='reset'?origin:candidate?.mode==='auto'?s:candidate||s;
  const dist=applied?.km,road=s?retimedLeg(s,parts):null;
  const info=s?legWarnings({...s,...applied,...(candidate?.mode==='manual'?{line:null}:{})},road.seconds):{};
  const pending=candidate?.mode==='defer'||(!candidate&&s?.gps_mode==='defer');
  const requires=!!candidate&&(['manual','reverse','auto'].includes(candidate.mode)||candidate.mode==='route'&&info.risk);
  const confirmHint=mode==='reverse'?'Водитель подтвердил, что вернулся той же дорогой':
   mode==='manual'?'Пробег сверен с источником':'Подтверждаю путь и время';
  get('km-tab').textContent=pending?'?':km(dist);
  get('stop-tab').textContent=stay?fmt(secs):'—';
  get('agreement').textContent=confirmHint;
  show(get('confirm'),requires);
  get('advice').classList.toggle('is-caution',!!(info.risk||requires||pending));
  get('explain').textContent=pending?'Пробег останется на проверке. Приёмка недоступна.':
   info.risk?'Расчётный путь требует проверки. Сопоставьте его с GPS и уточните путь у водителя.':
   mode==='manual'?'На карте будут видны только опорные точки этого участка.':
   candidate?.mode==='reset'?'Восстановится расчётный путь. Проверьте его перед приёмкой.':'';
  if(canRoute){
   show(get('special'),['via','manual'].includes(mode));
   show(get('via'),mode==='via');show(get('only'),mode==='manual');
   show(action('retry'),!!routeError);
   action('resetRoad').disabled=!mode;
   // Без выбора отмечен способ, которым участок посчитан сейчас.
   const now=s.gps_mode==='manual'?'manual':s.gps_mode==='defer'?'defer':s.gps_mode==='reverse'?'reverse':s.gps_mode==='route'?(s.gps_via?.length?'via':'rebuild'):'auto';
   for(const key of ['auto','reverse','rebuild','via','manual','defer']){
    action(key)?.setAttribute('aria-pressed',String(mode?mode===key:key===now));
   }
   if(mode==='via'){
    get('point-list').innerHTML=via.map((v,i)=>btn('del-'+i,(i+1)+' ×','ghost sm')).join('')+'<b>'+km(candidate?.km)+'</b>';
    action('remove').disabled=!via.length;
   }
  }
  if(get('leg'))get('leg').disabled=dirty();
  if(canTime){
   get('drive').textContent=road&&road.seconds>=0?'Дорога '+fmt(road.seconds):'';
   const old=previousHours.reduce((v,p)=>v+Number(p.hours)*60,0);
   get('time-note').textContent=editedTime?(old?allocations+'. Распределено '+Math.round(old)+' мин. Разница '+Math.round(Math.abs(old-secs/60))+' мин. ':'')+'Заново подтвердите часы в строке стоянки.':'';
   show(get('time-note'),editedTime);
  }
  const compare=s&&candidate&&!pending&&Number.isFinite(+dist)&&dist!=null;
  show(get('comparison'),compare);
  show(get('rate'),s&&!compare);
  if(s){
   const drive=road.seconds>0?fmt(road.seconds):'—';
   get('speed').textContent='В пути '+drive;
   get('average').textContent=info.speed?'В среднем '+Math.round(info.speed)+' км/ч':'';
   const before=(Date.parse(s.toTs)-Date.parse(s.fromTs))/1000;
   const row=(a,b,c)=>`<div><span>${a}</span><span>${b}</span><b>${c}</b></div>`;
   get('comparison').innerHTML=row('Участок','Было','Станет')+row('Пробег',km(s.km),km(dist))+
    row('В пути',fmt(before),drive)+row('Ср. скорость',before>0?Math.round(s.km*3600/before)+' км/ч':'—',info.speed?Math.round(info.speed)+' км/ч':'—');
  }
  values(amount+(s&&dist!=null?dist-s.km:0),secs,pending);
  if(readonly){
   warn(!available?'Для правки нужен актуальный расчёт GPS. Доступен просмотр.':'Доступен просмотр.');return;
  }
  save.disabled=true;
  save.textContent=editedTime&&candidate?'Сохранить правки':editedTime?'Сохранить время':
   mode==='manual'?'Сохранить пробег':mode==='defer'?'Оставить на проверке':candidate?.mode==='reset'?'Вернуть расчёт':candidate?'Сохранить путь':'Сохранить';
  const error=timeError||routeError||(waiting?'Строим путь…':
   mode==='via'&&!via.length?'Добавьте точку на карте.':
   mode==='manual'&&(!dist||dist>9999||dist+.01<info.direct)?'Укажите пробег от '+km(info.direct)+' до 9 999 км.':
   road&&road.seconds<=0?'Не осталось времени на дорогу.':
   candidate?.sec>road?.seconds?'Маршрут не помещается в доступное время.':
   candidate&&info.speed>300&&candidate.mode!=='reset'?'Средняя скорость выше 300 км/ч. Проверьте время и пробег.':
   requires&&!get('verify').checked?confirmHint+'.':'');
  warn(timeError&&!dialog.classList.contains('is-mobile')?'Проверьте время стоянки.':error);
  if(stale){save.textContent='Обновить сверку';save.disabled=false;warn('Обновите сверку и проверьте черновик.');return;}
  if(error||!dirty()||busy)return;
  const request={...version,p_edit:payload()};
  warn('Проверяем изменения…');
  timer=setTimeout(async()=>{
   try{
    const response=await fin.db.rpc('gps_edit_preview',request);
    if(seq!==previewSeq||closed)return;
    if(response.error)throw response.error;
    const result=response.data;
    if(!result?.preview||!result.summary)throw Error('Сервер не вернул итоги правки.');
    preview={...request,p_preview:result.preview};
    const total=result.summary;
    values(Number(total.km),total.minutes==null?secs:Number(total.minutes)*60,total.pending);
    const hints=[];
    if(total.fact_source==='odometer')hints.push('Одометр · '+km(total.fact_km)+' без изменений.');
    if(editedTime)hints.push('Проверьте часы по заданиям после сохранения.');
    if(total.legs?.length>1)hints.push('Затронуто участков дороги · '+total.legs.length+'.');
    if(total.line_km>0)hints.push('Включено по прямой · '+km(total.line_km)+'.');
    if(!candidate&&leg?.pending)hints.push('Дорога останется на проверке.');
    if(total.pending)hints.push('Пробег требует сверки.');
    warn(hints.join(' '));
    save.disabled=false;
   }catch(error){if(!closed&&seq===previewSeq)failed(error);}
  },210);
 }
 async function apply(){
  if(busy||closed||save.disabled)return;
  if(stale){
   await refreshConflict();return;
  }
  if(!preview&&!pendingOp){update();return;}
  busy=true;get('work').inert=true;save.disabled=true;
  const sent=pendingOp||{...preview,p_operation_id:finOperationId('gps-edit')};
  try{
   let saved;
   if(!pendingOp){
    try{
     const response=await fin.db.rpc('gps_edit_apply',sent);
     if(response.error)throw response.error;
     saved=response.data;
    }catch(error){
     if(error.code&&error.code!=='57014'&&!String(error.code).startsWith('PGRST'))throw error;
    }
   }
   if(!saved){
    pendingOp=sent;
    const read=await fin.db.rpc('gps_edit_result',{p_trip_id:trip.id,p_operation_id:sent.p_operation_id});
    if(read.error)throw read.error;
    saved=read.data;
    if(!saved){
     const retry=await fin.db.rpc('gps_edit_apply',sent);
     if(retry.error)throw retry.error;
     saved=retry.data;
    }
   }
   if(!saved?.trip_revision)throw Error('Проверяем, сохранилась ли правка.');
   pendingOp=null;
   if(closed)return;
   await onSaved(saved);
   close();
  }catch(error){
   if(closed)return;
   if(error.code&&error.code!=='57014'&&!String(error.code).startsWith('PGRST'))pendingOp=null;
   if(pendingOp){warn('Нет ответа. Проверьте результат операции перед продолжением.');save.textContent='Проверить результат';save.disabled=false;}
   else failed(error);
  }finally{busy=false;get('work').inert=!!pendingOp;}
 }
 async function refreshConflict(){
  save.disabled=true;
  try{
   const next=await onConflict();
   if(closed)return;
   const same=(!s||next.legs.some(l=>l.key===leg.key&&segmentKey(l.s)===segmentKey(s)&&
     JSON.stringify(l.s)===JSON.stringify(s)))&&(!stay||JSON.stringify(next.stays.find(v=>v.id===stay.id))===JSON.stringify(stay));
   if(!same||!next.review.editable||next.review.settled){
    warn('Участок изменён. Сверьте черновик с новой записью. Сохранение прежней версии заблокировано.');return;
   }
   version.p_version=next.review.review_version;version.p_revision=next.review.trip.workbench_revision;
   stale=false;get('verify').checked=false;update();
  }catch(error){warn(error.message);save.disabled=false;}
 }
 async function build(){
  const seq=++routeSeq;
  routeError='';waiting=true;candidate=null;
  const points=mode==='via'?via.map(p=>p.slice()):[];
  if(mode==='via'&&!points.length){waiting=false;draw();update();return;}
  update();draw();
  try{
   const response=await fin.route(s,points,mode==='via'?350:180);
   if(closed||seq!==routeSeq)return;
   candidate=response;
  }catch{if(seq===routeSeq)routeError='Путь не построен. Повторите запрос или введите пробег по документу.';}
  finally{if(!closed&&seq===routeSeq){waiting=false;draw();update();}}
 }
 function changePoint(type,index,pos){
  if(mode!=='via'||busy)return;
  if(type==='remove')via.splice(index,1);
  else if(type==='move')via[index]=[pos.lng,pos.lat];
  else if(via.length<12)via.push([pos.lng,pos.lat]);
  else{warn('Можно указать до 12 точек.');return;}
  get('verify').checked=false;
  void build();
 }
 function manual(){
  const val=get('km').value.trim().replace(',','.');
  candidate={mode:'manual',km:/^\d{1,4}(\.\d{1,2})?$/.test(val)?Number(val):null,source:get('evidence').value};
  get('verify').checked=false;draw();update();
 }
 function choose(key){
  mode=key;candidate=null;waiting=false;routeError='';routeSeq++;
  get('verify').checked=false;
  if(key==='auto')candidate={mode:s.gps_mode?'reset':'auto'};
  if(key==='reverse')candidate={mode:'reverse',...reverse};
  if(key==='defer')candidate={mode:'defer',km:0};
  if(key==='manual'){manual();get('km').focus();return;}
  if(key==='via'||key==='rebuild'){void build();return;}
  if(key==='reverse'){near=true;map?.fit(true);action('zoom').textContent='Весь объезд';}
  draw();update();
 }
 dialog.onclick=event=>{
  const key=event.target.closest('[data-gx]')?.dataset.gx;
  if(!key||busy||pendingOp&&!['save','cancel','close','keep','drop'].includes(key))return;
  if(key==='close'||key==='cancel')return cancel();
  if(key==='drop')return close();
  if(key==='keep')return discard(false);
  if(key==='save')return void apply();
  if(key==='road'||key==='stop')return tab(key);
  if(key==='zoom'){near=!near;map?.fit(near);action('zoom').textContent=near?'Весь объезд':'У точек GPS';return;}
  if(['zero','more','less','resetTime','restoreTime'].includes(key))return editTime(key);
  if(key==='retry')return void build();
  if(key==='remove'||key.startsWith('del-'))return changePoint('remove',key==='remove'?via.length-1:Number(key.slice(4)));
  choose(['variants','resetRoad'].includes(key)?'':key);
 };
 dialog.oninput=event=>{
  const id=event.target.id?.slice(3);
  if(id==='verify')return update();
  if(id==='compare')return draw();
  if(id==='evidence'||id==='km')return manual();
  if(['bound','duration','range','start-date','end-date','start-time','end-time'].includes(id))editTime(id);
 };
 if(get('part'))get('part').onchange=()=>{current=parts[Number(get('part').value)];syncFields();update();};
 if(get('leg'))get('leg').onchange=()=>{const next=legs[Number(get('leg').value)];close();switchLeg(next);};
 dialog.oncancel=e=>{e.preventDefault();cancel();};
 if(inline)dialog.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();cancel();}};
 if(mapEl){mapEl.onclick=dialog.onclick;mapEl.oninput=dialog.oninput;mapEl.onkeydown=dialog.onkeydown;}
 dialog.onfocusin=e=>{
  if(e.target.matches('input[inputmode]'))e.target.select();
  if(e.target.matches('input,select'))win.requestAnimationFrame(()=>e.target.scrollIntoView({block:'nearest'}));
 };
 dialog.onfocusout=e=>{if(e.target.matches('input[inputmode=numeric]')&&!timeError)syncFields();};
 if(canRoute&&s.gps_mode==='manual'){get('km').value=s.km;get('evidence').value=s.gps_source;}
 if(canRoute&&s.gps_via)via=s.gps_via.map(p=>p.slice());
 resize();win.addEventListener('resize',resize);win.visualViewport?.addEventListener('resize',resize);
 win.visualViewport?.addEventListener('scroll',alignViewport);
 inputObserver?.observe(work);
 if(inline)win.requestAnimationFrame(()=>dialog.scrollIntoView?.({block:'nearest'}));
 else dialog.showModal();
 tab(pane);syncFields();
 map=editorMap(get('canvas'),leaflet?.(),makeBase,{segments,leg,stay,change:changePoint});
 draw();update();get('title').focus({preventScroll:true});
 if(pane==='stop'&&canTime&&win.innerWidth>760)get('bound').select();
 return {destroy:close,isDirty:dirty,element:dialog};
}
