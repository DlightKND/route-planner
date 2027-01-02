import {kyivDate} from '../core/gps-edit.js';
import {intervalText} from '../core/journal-display.js';
import {gpsSegments} from '../gps-track-map.js';
import {mountEntityActivity} from '../entity-activity.js';
import {manualDraftFields,manualVisitPartyFields,manualVisitTimeFields} from '../journal-manual-drafts.js';
import {observedSourceStops,plural} from './model.js';
import {menuHTML} from './view.js';
import {mountRecordMap} from './map.js';

import {gpsCode} from '../entity-codes.js';
// GPS-запись без выезда (а также дополнительная и списанная): та же страница, что
// и у записи выезда, — шапка с решением, факты, стоянки рядом с картой, ниже
// история, данные GPS и комментарии. Отдельных «Сверки» и «Разбора трека» нет.

const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=v=>Number(v||0).toLocaleString('ru-RU',{maximumFractionDigits:2});
const stamp=v=>{if(!v||!Number.isFinite(Date.parse(v)))return '—';const d=kyivDate(v);return d.slice(8,10)+'.'+d.slice(5,7)+' '+d.slice(11,16);};
const minutes=s=>(Date.parse(s.stay_to)-Date.parse(s.stay_from))/60000;
const dur=m=>{m=Math.round(m||0);const h=Math.floor(m/60),r=m%60;return h?(h+' ч'+(r?' '+r+' мин':'')):r+' мин';};
const key=s=>`${Date.parse(s.stay_from)}/${Date.parse(s.stay_to)}`;
const STATUS={recording:['Идёт запись','neutral'],review:['Без выезда','warn'],linked:['Связана с выездом','ok'],charged:['Внутренний расход','neutral'],merged:['В объединённом треке','neutral']};
const CHOICE={'':'На проверке',include:'Учесть',exclude:'Пропустить'};

export function sourceTrack(points){
 const parts=gpsSegments(points);
 return {parts,track:{trackKm:0,roadKm:0,segments:parts.flatMap((p,i)=>[{kind:'track',line:p.map(x=>[+x.lng,+x.lat]),fromTs:p[0].ts,toTs:p.at(-1).ts},
  ...(i<parts.length-1?[{kind:'line',fromTs:p.at(-1).ts,toTs:parts[i+1][0].ts,fromPt:p.at(-1),toPt:parts[i+1][0]}]:[])])}};
}

export function mountGpsSource(root,{ctx,record:r,quote,points,events=[],number,vehicle,person,manager,canResolve,
 back,resolve,cancel,openTrip,openRecord,applySupplement,rpc,perform,navigate}){
 const doc=root.ownerDocument;
 root.classList.add('gr');root.dataset.gpsSource=r.id;
 // Номер записи (DLS-GPS-…); запись, которой база ещё не выдала номер, — короткий идентификатор.
 const code=gpsCode(r,r.id),name=code!=='—'?code:'№'+number;
 const {parts,track}=sourceTrack(points);
 track.trackKm=Number(quote.km)||0;
 const stays=observedSourceStops(parts);
 const writable=canResolve;
 let draft=null,prior=[],revision=0,stale=false,saving=false,baseline='[]',selected=null,map=null,activity=null,destroyed=false;
 let manual=[],manualState='idle',manualBusy=false;
 const choices=new Map(),notes=new Map();
 const [label,tone]=STATUS[r.state]||['GPS-запись','neutral'];

 // ---- решение по записи ----
 function head(){
  const charged=r.state==='charged',supplement=!!r._supplement,linked=r.state==='linked'||!!r.trip_id;
  let title,text,actions=[];
  if(canResolve){
   title='Запись без выезда — выберите назначение';
   text='Привяжите поездку к существующему выезду, создайте новый выезд или отнесите на внутренние расходы.';
   actions=[{key:'link',label:'Связать с выездом',primary:true},{key:'create',label:'Создать выезд'},{key:'charge',label:'Отнести на внутренние расходы'}];
  }else if(charged){
   title='Отнесено на внутренние расходы';
   text=`${person(r.engineer_id)} · ${num(r.resolution?.km)} км × ${num(r.resolution?.rate)} = ${num(r.resolution?.cost)} ${r.resolution?.currency||ctx.currency()}${r.resolution?.reason?' · '+r.resolution.reason:''}`;
   if(manager)actions=[{key:'cancel',label:'Отменить списание'}];
  }else if(supplement){
   title='Дополнительная запись выезда';
   text=r.resolution?.accounting?'Запись учтена в основном треке · добавлено GPS-точек: '+num(r.resolution.accounting.points_added)
    :'Пробег и часы учитываются по основному треку выезда.';
   if(!r.resolution?.accounting&&applySupplement)actions.push({key:'supplement',label:'Проверить и учесть GPS',primary:true});
   actions.push({key:'parent',label:'К журналу GPS выезда'});
  }else if(r.state==='recording'){
   title='Идёт запись GPS';text='Оформление станет доступно автоматически после завершения поездки.';
  }else{
   title=linked?'Связана с выездом':'Запись оформлена';text=r.state==='merged'?'Запись вошла в объединённый трек.':'';
   if(r.trip_id)actions=[{key:'trip',label:'Открыть выезд →'}];
  }
  const icon=canResolve?'!':charged||linked?'✓':'i';
  return `<div class="gr-head-main"><div class="gr-status is-${canResolve?'need':charged||linked?'ok':'neutral'}" data-gr-banner>
    <span class="gr-status-icon" aria-hidden="true">${icon}</span><div class="gr-status-body"><h2>${esc(title)}</h2>${text?`<p>${esc(text)}</p>`:''}</div></div></div>
   <div class="gr-total"><span>По GPS</span><b>${esc(num(quote.km))} км</b><small>${esc(num(quote.points))} точек · ${stays.length} ${plural(stays.length,'стоянка','стоянки','стоянок')}</small></div>
   <div class="gr-cta" data-gr-cta>${actions.map(a=>`<button type="button" class="btn${a.primary?' amber':''}" data-gs-action="${a.key}">${esc(a.label)}</button>`).join('')}</div>`;
 }
 function facts(){
  const cost=quote.rate==null?'Не настроена':num(quote.cost)+' '+ctx.currency();
  const fact=(dt,dd,sub='')=>`<div class="gr-fact"><dt>${esc(dt)}</dt><dd>${esc(dd)}</dd>${sub?`<small>${esc(sub)}</small>`:''}</div>`;
  return `<header class="gr-section-head"><h2>GPS-запись</h2><span>${esc(vehicle)}</span></header>
   <dl class="gr-facts is-four">${fact('Пробег по GPS',num(quote.km)+' км',num(quote.points)+' точек телеметрии')}
    ${fact('Период',stamp(r.started_at)+' – '+(r.state==='recording'?'…':stamp(r.ended_at||r.last_ts)),r.state==='recording'?'последняя точка '+stamp(r.last_ts):'')}
    ${fact('Стоянки от 10 мин',String(stays.length),'разрывов: '+num(quote.gaps)+' · выбросов: '+num(quote.rejected))}
    ${fact('Себестоимость',cost,quote.rate!=null?num(quote.rate)+' '+ctx.currency()+'/км':'Настройте тариф машины')}</dl>`;
 }

 // ---- стоянки записи: учесть, пропустить, комментарий ----
 const choice=s=>choices.get(key(s))??'';
 const payload=()=>stays.flatMap(s=>{const c=choice(s);return c?[{stay_from:s.stay_from,stay_to:s.stay_to,decision:c,note:(notes.get(key(s))||'').trim()}]:[];});
 const signature=list=>JSON.stringify(list.map(s=>[key(s),s.decision,s.note||'']));
 const dirty=()=>writable&&(signature(payload())!==baseline||stale);
 function restore(){
  choices.clear();notes.clear();
  for(const s of prior){choices.set(key(s),s.decision);if(s.note)notes.set(key(s),s.note);}
 }
 function stopState(s){const c=choice(s);return c==='include'?'accepted':c==='exclude'?'ignored':'open';}
 function stopsHTML(status=''){
  const rows=stays.map((s,i)=>{
   const k=key(s),c=choice(s);
   return `<li class="gs-stop${selected===s.id?' is-selected':''}" data-gs-stop="${esc(s.id)}">
    <button type="button" class="gs-stop-main" data-gs-select="${esc(s.id)}"><span class="gr-n is-${stopState(s)}">${i+1}</span>
     <span><b>${esc(intervalText(s.stay_from,s.stay_to))}</b><small>${esc(dur(minutes(s)))}</small></span></button>
    ${writable?`<div class="seg gs-choice" role="group" aria-label="Стоянка ${i+1}">${['include','exclude',''].map(v=>`<button type="button" class="btn ghost sm" data-gs-choice="${v}" data-gs-key="${esc(k)}" aria-pressed="${c===v}"${saving?' disabled':''}>${CHOICE[v]}</button>`).join('')}</div>
     ${c?`<label class="gr-field gs-note"><span class="gr-dim">Комментарий</span><input type="text" maxlength="500" data-gs-note="${esc(k)}" value="${esc(notes.get(k)||'')}"${saving?' disabled':''}></label>`:''}`
    :`<span class="gr-badge${c==='include'?' is-ok':''}">${esc(CHOICE[c])}</span>`}</li>`;
  }).join('');
  const chosen=payload().filter(s=>s.decision==='include');
  return `<header class="gr-card-head"><h2>Стоянки записи</h2><span class="gr-card-sub">${stays.length?'от 10 минут по GPS':''}</span></header>
   ${stays.length?`<ol class="gs-stops">${rows}</ol>`:'<p class="gr-empty">В последовательных GPS-точках нет стоянок от 10 минут.</p>'}
   ${writable&&(stays.length||stale)?`<footer class="gs-foot"><span>Выбрано: ${chosen.length} · ${esc(dur(chosen.reduce((a,s)=>a+minutes(s),0)))}</span>
    <button type="button" class="btn${dirty()?' amber':''}" data-gs-save${saving||!dirty()?' disabled':''}>${saving?'Сохраняем…':'Сохранить выбор'}</button></footer>`:''}
   <p class="gs-status" role="status" data-gs-status>${esc(status)}</p>`;
 }
 let stopStatus='';
 async function saveStops(){
  if(saving||!dirty())return;
  const stops=payload();saving=true;stopStatus='Сохраняем выбор…';paint();
  try{
   revision=await rpc('gps_record_stop_draft_save',{p_track:r.id,p_source_revision:quote.revision,p_source_points:quote.points,p_expected:revision,p_stops:stops});
   prior=stops;baseline=signature(stops);stale=false;
   stopStatus='Выбор сохранён. После привязки он будет доступен в выезде для проверки.';
  }catch(error){stopStatus=error.message||'Не удалось сохранить выбор.';}
  finally{saving=false;if(!destroyed)paint();}
 }

 // ---- посещения без GPS (черновики до привязки) ----
 function manualHTML(){
  if(!writable)return '';
  const body=manualState==='error'?'<p class="gr-error">Не удалось загрузить ручные посещения.</p><button type="button" class="btn ghost" data-gs-manual-retry>Повторить</button>'
   :manual.length?`<ul class="gr-drafts">${manual.map(d=>`<li><span><b>${esc(intervalText(d.stay_from,d.stay_to))}</b><small>${esc(d.jobs?.clients?.name||'Заявка для уточнения')} · ${esc(d.reason||'')}</small></span>
     <button type="button" class="btn ghost sm" data-gs-manual-edit="${esc(d.id)}"${manualBusy?' disabled':''}>Изменить</button><button type="button" class="btn ghost sm" data-gs-manual-remove="${esc(d.id)}"${manualBusy?' disabled':''}>Удалить</button></li>`).join('')}</ul>`
   :'<p class="gr-empty">Если GPS не записал работу на объекте, добавьте посещение вручную.</p>';
  return `<section class="gr-card"><header class="gr-card-head"><h2>Посещения без GPS</h2><span class="gr-grow"></span><button type="button" class="btn ghost sm" data-gs-manual-new${manualBusy?' disabled':''}>+ Посещение без GPS</button></header>${body}</section>`;
 }
 async function loadManual(){
  if(!writable)return;
  const {data,error}=await ctx.db().from('gps_manual_visit_drafts').select(manualDraftFields).eq('track_id',r.id).order('stay_from');
  if(destroyed)return;
  manualState=error?'error':'done';manual=error?[]:data||[];paint();
 }
 const retry=new Map();
 async function editManual(d){
  if(manualBusy)return;manualBusy=true;paint();
  try{
   const {data:jobs,error}=await ctx.db().from('jobs').select('id,clients(name)').is('deleted_at',null).order('created_at',{ascending:false});
   if(error)throw error;
   if(destroyed)return;
   const pending=retry.get(d?.id||'new');
   const fields=[...manualVisitTimeFields(d,r),...manualVisitPartyFields(jobs||[],ctx.people(),{job:d?.job_id,crew:d?.crew_ids})];
   for(const f of fields)if(pending?.values[f.key]!=null)f.value=pending.values[f.key];
   const values=await ctx.prompt('Посещение без GPS · время по Киеву',fields,{okText:'Сохранить посещение'});
   if(!values||destroyed)return;
   const id=d?.id||pending?.id||crypto.randomUUID();
   retry.set(d?.id||'new',{id,values});
   await rpc('gps_manual_visit_draft_save',{p_track:r.id,p_id:id,p_expected:d?.revision??0,p_from:values.from,p_to:values.to,p_job:values.job,p_crew:values.crew,p_reason:values.reason,p_remove:false});
   retry.delete(d?.id||'new');
   ctx.notify('Посещение без GPS сохранено.','ok');await loadManual();
  }finally{manualBusy=false;if(!destroyed)paint();}
 }
 async function removeManual(d){
  if(manualBusy)return;
  if(!await ctx.confirm('Удалить посещение без GPS?',{okText:'Удалить',danger:true})||destroyed)return;
  manualBusy=true;paint();
  try{
   await rpc('gps_manual_visit_draft_save',{p_track:r.id,p_id:d.id,p_expected:d.revision,p_from:null,p_to:null,p_job:null,p_crew:null,p_reason:null,p_remove:true});
   retry.delete(d.id);await loadManual();
  }finally{manualBusy=false;if(!destroyed)paint();}
 }

 // ---- разметка ----
 const menu=[{key:'map',label:'Открыть карту записи'},{key:'data',label:'Данные GPS'}];
 root.innerHTML=`<header class="grt">
   <div class="grt-row"><button type="button" class="btn gr-icon" data-ut-back aria-label="К журналу">←</button>
    <nav class="grt-crumbs" aria-label="Навигация"><a href="#/journal">Журнал GPS</a><span aria-hidden="true">·</span><span>${esc(r.trip_id?'Связана с выездом':'Без выезда')}</span></nav></div>
   <div class="grt-title"><h1>GPS-запись ${esc(name)}</h1><span class="gr-badge is-${tone}">${esc(label)}</span>
    <p>${esc([vehicle,stamp(r.started_at)+' – '+(r.state==='recording'?'…':stamp(r.ended_at||r.last_ts))].join(' · '))}</p><span class="gr-grow"></span>
    ${r.trip_id?`<a class="btn" href="#/trip/${encodeURIComponent(r.trip_id)}" data-gs-trip>Выезд ↗</a>`:''}${menuHTML(menu)}</div></header>
  <section class="gr-head" aria-label="Решение по записи" data-gs-head></section>
  <section class="gr-card gr-calc" aria-label="GPS-запись" data-gs-facts></section>
  <div class="gr-workspace">
   <div class="gs-main"><section class="gr-card gs-stops-card" data-gs-stops></section><div data-gs-manual></div></div>
   <aside class="gr-side"><section class="gr-card gr-map-card" aria-labelledby="gsMapTitle">
    <header class="gr-card-head"><h2 id="gsMapTitle">Карта записи</h2><span class="gr-grow"></span><button type="button" class="btn ghost sm" data-gs-map-open aria-label="Открыть карту записи">Открыть<span class="gr-wide"> карту</span></button></header>
    <div class="gr-map-host" data-gs-map></div>
    <footer class="gr-map-legend"><span class="gr-key"><i class="gr-sw is-road"></i>GPS</span><span class="gr-key"><i class="gr-sw is-none"></i>разрыв без точек</span></footer></section></aside>
  </div>
  <div class="gr-more">
   <details class="gr-card gr-fold" data-gs-history><summary><span>История решения · ${events.length}</span></summary><div class="gr-card-body">
    ${events.length?`<ol class="gr-history">${events.map(e=>`<li><b class="gr-mono">${esc(stamp(e.created_at))}</b><p>${esc(e.reason)}</p></li>`).join('')}</ol>`:'<p class="gr-dim">Решений пока нет.</p>'}</div></details>
   <details class="gr-card gr-fold" data-gs-data><summary><span>Данные GPS</span></summary><div class="gr-card-body"><dl class="gr-kv">
    <dt>Источник</dt><dd>GPS · ${esc(vehicle)}</dd><dt>Точки</dt><dd>${esc(num(quote.points))}</dd><dt>Разрывы</dt><dd>${esc(num(quote.gaps))}</dd><dt>Выбросы</dt><dd>${esc(num(quote.rejected))}</dd>
    <dt>Участки GPS</dt><dd>${parts.length}</dd></dl></div></details>
  </div>
  <section class="gr-card gr-activity entity-activity" aria-label="Комментарии" data-gs-activity></section>`;
 const $=s=>root.querySelector(s);
 function paint(){
  if(destroyed)return;
  $('[data-gs-head]').innerHTML=head();
  $('[data-gs-facts]').innerHTML=facts();
  $('[data-gs-stops]').innerHTML=stopsHTML(stopStatus);
  $('[data-gs-manual]').innerHTML=manualHTML();
  bind();
 }
 function select(id,{scroll=true}={}){
  selected=id;paint();map?.select(id);
  if(scroll)$(`[data-gs-stop="${id}"]`)?.scrollIntoView?.({block:'nearest'});
 }
 function closeMenus(){root.querySelectorAll('[data-gr-menu-toggle][aria-expanded="true"]').forEach(b=>{b.setAttribute('aria-expanded','false');b.nextElementSibling.hidden=true;});}
 const outside=e=>{if(!e.target.closest?.('.gr-menu'))closeMenus();};
 doc.addEventListener('click',outside,true);
 function bind(){
  const on=(sel,fn,ev='onclick')=>root.querySelectorAll(sel).forEach(el=>{el[ev]=e=>fn(el,e);});
  on('[data-ut-back]',()=>back());
  on('[data-gs-trip]',(el,e)=>{e.preventDefault();openTrip?.();});
  on('[data-gr-menu-toggle]',el=>{const open=el.getAttribute('aria-expanded')!=='true';closeMenus();el.setAttribute('aria-expanded',String(open));el.nextElementSibling.hidden=!open;});
  on('[data-gr-action]',el=>{closeMenus();if(el.dataset.grAction==='map')openFullMap();else{const d=$('[data-gs-data]');d.open=true;d.scrollIntoView?.({block:'start'});}});
  on('[data-gs-action]',el=>{
   const k=el.dataset.gsAction;
   if(['link','create','charge'].includes(k))return perform(el,()=>resolve(k));
   if(k==='cancel')return perform(el,()=>cancel());
   if(k==='supplement')return perform(el,()=>applySupplement());
   if(k==='parent')return openRecord?.(r.trip_id);
   if(k==='trip')return openTrip?.();
  });
  on('[data-gs-select]',el=>select(el.dataset.gsSelect,{scroll:false}));
  on('[data-gs-choice]',el=>{const k=el.dataset.gsKey;if(el.dataset.gsChoice)choices.set(k,el.dataset.gsChoice);else{choices.delete(k);notes.delete(k);}paint();map?.refresh({states:states()});});
  on('[data-gs-note]',el=>{notes.set(el.dataset.gsNote,el.value);const save=$('[data-gs-save]');if(save){save.disabled=saving||!dirty();save.classList.toggle('amber',dirty());}},'oninput');
  on('[data-gs-save]',()=>void saveStops());
  on('[data-gs-map-open]',()=>openFullMap());
  on('.gr-map-card [data-gs-map]',()=>{if((doc.defaultView?.innerWidth||0)<=760)openFullMap();});
  on('[data-gs-manual-new]',el=>perform(el,()=>editManual()));
  on('[data-gs-manual-edit]',el=>perform(el,()=>editManual(manual.find(d=>d.id===el.dataset.gsManualEdit))));
  on('[data-gs-manual-remove]',el=>perform(el,()=>removeManual(manual.find(d=>d.id===el.dataset.gsManualRemove))));
  on('[data-gs-manual-retry]',()=>void loadManual());
 }
 const numbers=()=>new Map(stays.map((s,i)=>[s.id,i+1]));
 const states=()=>new Map(stays.map(s=>[s.id,stopState(s)]));
 function mountMap(){
  map=mountRecordMap($('[data-gs-map]'),{track,stays,numbers:numbers(),states:states(),leaflet:ctx.leaflet?.(),makeBase:ctx.makeTrackBase,label:'Карта GPS-записи',
   onStay:id=>select(id),onRoad:()=>{}});
 }
 function openFullMap(){
  const dialog=doc.createElement('dialog');dialog.className='gra grm-dialog';dialog.setAttribute('aria-label','Карта GPS-записи');
  dialog.innerHTML=`<header class="gra-head"><h2>Карта · GPS-запись ${esc(name)}</h2><button type="button" class="btn gr-icon" data-grm-close aria-label="Закрыть карту">×</button></header><div class="grm-full" data-grm-full></div>`;
  doc.body.append(dialog);dialog.showModal?.();
  const full=mountRecordMap(dialog.querySelector('[data-grm-full]'),{track,stays,numbers:numbers(),states:states(),leaflet:ctx.leaflet?.(),makeBase:ctx.makeTrackBase,
   onStay:id=>{close();select(id);},onRoad:()=>{}});
  if(selected)full.select(selected);
  const close=()=>{full.destroy();dialog.close?.();dialog.remove();};
  dialog.querySelector('[data-grm-close]').onclick=close;dialog.oncancel=e=>{e.preventDefault();close();};
 }

 paint();mountMap();
 activity=mountEntityActivity({root:$('[data-gs-activity]'),db:ctx.db(),entity:'gpsTrack',id:r.id,userId:ctx.userId,people:ctx.people,label:'GPS-запись '+name});
 void loadManual();
 const ready=(async()=>{
  if(!writable)return;
  const {data,error}=await ctx.db().from('gps_record_stop_drafts').select('revision,source_revision,source_points,stops').eq('track_id',r.id).maybeSingle();
  if(destroyed)return;
  if(error){stopStatus='Не удалось прочитать выбор стоянок: '+error.message;paint();return;}
  draft=data;prior=draft?.stops||[];revision=draft?.revision??0;
  stale=!!draft&&(draft.source_revision!==quote.revision||draft.source_points!==quote.points);
  restore();baseline=signature(payload());
  stopStatus=stale?'GPS изменился. Сверьте стоянки и сохраните выбор заново.':prior.length?'Выбор и комментарии сохранены в GPS-записи.':'';
  paint();map?.refresh({states:states()});
 })();
 return {
  ready,
  isDirty:()=>signature(payload())!==baseline,
  isSaving:()=>saving||manualBusy,
  discard(){restore();paint();},
  navigate(pane){if(pane==='documents'){const d=$('[data-gs-data]');d.open=true;}navigate?.(pane);},
  destroy(){destroyed=true;doc.removeEventListener('click',outside,true);map?.destroy();activity?.destroy?.();root.classList.remove('gr');delete root.dataset.gpsSource;}
 };
}
