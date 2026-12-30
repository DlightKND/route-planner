import {clusterScreenPoints} from '../core/journal-display.js';

// Карта GPS-записи: трек (GPS — сплошной зелёный, достройка — пунктир цветом
// --lane-rest, по прямой — пунктир --ink-dim), стоянки с номерами в цвете их
// состояния, объекты заявок и база. Цвета берутся из токенов темы на узле карты.

const routePoints=segment=>{
 if(['manual','defer'].includes(segment.gps_mode))return [];
 const coords=(segment.line||[]).filter(p=>Array.isArray(p)&&p.length>=2).map(p=>[p[1],p[0]]);
 return coords.length>=2?coords:segment.fromPt&&segment.toPt?[[segment.fromPt.lat,segment.fromPt.lng],[segment.toPt.lat,segment.toPt.lng]]:[];
};
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export function mountRecordMap(host,{track,stays=[],numbers=new Map(),states=new Map(),objects=[],depot=null,leaflet:L,makeBase,
 onStay,onRoad,interactive=true,label='Карта выезда'}){
 host.classList.add('grm');
 host.innerHTML=`<div class="grm-canvas" role="region" aria-label="${esc(label)}"></div>
  <div class="grm-controls" role="group" aria-label="Управление картой">
   <button type="button" class="btn gr-icon" data-grm="in" aria-label="Приблизить">+</button>
   <button type="button" class="btn gr-icon" data-grm="out" aria-label="Отдалить">−</button>
   <button type="button" class="btn gr-icon" data-grm="fit" aria-label="Показать весь выезд">⌖</button>
  </div>`;
 const box=host.querySelector('.grm-canvas');
 let map=null,trackLayer=null,stopLayer=null,objectLayer=null,focusLayer=null,bounds=null,active=null,data={track,stays,numbers,states};
 const markers=new Map();
 const tone=name=>getComputedStyle(host).getPropertyValue(name).trim();
 const colors=()=>({gps:tone('--green')||'#3f6b48',rest:tone('--lane-rest')||tone('--warning')||'#c9701f',
  line:tone('--ink-dim')||'#736b62',focus:tone('--ink')||'#302b25',manual:tone('--lane-manual')||tone('--ink-dim')});
 function drawTrack(){
  trackLayer?.remove();trackLayer=L.layerGroup().addTo(map);
  const c=colors(),segments=data.track?.data?.segments||data.track?.segments||[];
  const gps=[];
  segments.forEach(s=>{
   const coords=routePoints(s);if(!coords.length)return;
   if(s.kind==='track'){
    const last=gps.at(-1),tail=last?.at(-1),head=coords[0];
    if(tail&&Math.abs(tail[0]-head[0])<5e-5&&Math.abs(tail[1]-head[1])<5e-5)last.push(...coords.slice(1));else gps.push(coords.slice());
    return;
   }
   const color=s.gps_mode==='manual'?c.manual:s.kind==='line'?c.line:c.rest;
   const line=L.polyline(coords,{color,weight:4,dashArray:'7 6',opacity:.95,lineCap:'round'}).addTo(trackLayer);
   if(interactive&&onRoad)line.on('click',()=>onRoad(s));
  });
  if(gps.length){const line=L.polyline(gps,{color:c.gps,weight:4,opacity:.95,lineCap:'round'}).addTo(trackLayer);if(interactive&&onRoad)line.on('click',()=>onRoad(null));}
 }
 function drawObjects(){
  objectLayer?.remove();objectLayer=L.layerGroup().addTo(map);
  for(const o of objects.filter(o=>Number.isFinite(+o.lat)&&Number.isFinite(+o.lng))){
   L.marker([+o.lat,+o.lng],{interactive:false,keyboard:false,icon:L.divIcon({className:'grm-object',html:'<i></i>',iconSize:[18,18],iconAnchor:[9,9]})})
    .addTo(objectLayer).bindTooltip(esc(o.label),{permanent:false});
  }
  if(depot&&Number.isFinite(+depot.lat)&&Number.isFinite(+depot.lng)){
   L.marker([+depot.lat,+depot.lng],{interactive:false,keyboard:false,icon:L.divIcon({className:'grm-depot',html:'Б',iconSize:[24,24],iconAnchor:[12,12]})})
    .addTo(objectLayer).bindTooltip(esc(depot.name||'База'));
  }
 }
 function drawStops(){
  if(!map)return;
  stopLayer?.remove();stopLayer=L.layerGroup().addTo(map);markers.clear();
  const valid=data.stays.filter(s=>Number.isFinite(+s.lat)&&Number.isFinite(+s.lng)&&s.lat!=null&&s.lng!=null)
   .map(s=>({stay:s,...map.latLngToContainerPoint([+s.lat,+s.lng])}));
  for(const group of clusterScreenPoints(valid,30)){
   const lat=group.reduce((a,p)=>a+(+p.stay.lat),0)/group.length,lng=group.reduce((a,p)=>a+(+p.stay.lng),0)/group.length;
   const first=group[0].stay,n=data.numbers.get(first.id)||'';
   const selected=group.some(p=>p.stay.id===active);
   const state=group.length>1?'group':data.states.get(first.id)||'open';
   const name=group.length>1?'Стоянки '+group.map(p=>data.numbers.get(p.stay.id)).join(', '):'Стоянка '+n;
   const marker=L.marker([lat,lng],{keyboard:interactive,icon:L.divIcon({className:'grm-stop is-'+state+(selected?' is-selected':''),
    html:group.length>1?'×'+group.length:String(n),iconSize:[28,28],iconAnchor:[14,14]})}).addTo(stopLayer).bindTooltip(esc(name));
   marker.getElement()?.setAttribute('aria-label',name);
   if(interactive&&onStay)marker.on('click',()=>{
    if(group.length===1)return onStay(first.id);
    // Группа: следующая по порядку стоянка группы после выбранной.
    const ids=group.map(p=>p.stay.id),i=ids.indexOf(active);
    onStay(ids[(i+1)%ids.length]);
   });
   for(const p of group)markers.set(p.stay.id,marker);
  }
 }
 function fit(){if(!map||!bounds?.isValid())return;const pad=box.clientHeight<120?6:24;map.fitBounds(bounds,{padding:[pad,pad],maxZoom:15});}
 function build(){
  if(!L){box.innerHTML='<p class="grm-empty">Карта недоступна. Данные маршрута и стоянок сохранены.</p>';return;}
  try{
   map=L.map(box,{zoomControl:false,attributionControl:true,scrollWheelZoom:false});makeBase?.().addTo(map);
   drawTrack();drawObjects();
   bounds=L.latLngBounds([]);
   trackLayer.eachLayer(l=>bounds.extend(l.getBounds()));
   for(const s of data.stays)if(Number.isFinite(+s.lat)&&Number.isFinite(+s.lng)&&s.lat!=null)bounds.extend([+s.lat,+s.lng]);
   if(!bounds.isValid()){map.remove();map=null;box.innerHTML='<p class="grm-empty">Сохранённого маршрута пока нет.</p>';return;}
   fit();drawStops();map.on('zoomend',drawStops);
  }catch{map?.remove();map=null;box.innerHTML='<p class="grm-empty">Карта недоступна. Данные маршрута и стоянок сохранены.</p>';}
 }
 build();
 const controls=host.querySelector('.grm-controls');
 if(L&&map){L.DomEvent.disableClickPropagation(controls);}
 controls.onclick=e=>{const k=e.target.closest('[data-grm]')?.dataset.grm;if(!map||!k)return;if(k==='in')map.zoomIn();if(k==='out')map.zoomOut();if(k==='fit')fit();};
 // Превью на телефоне — карта высотой в строку: после такой смены размера выезд вписывается заново.
 let height=box.clientHeight;
 const observer=globalThis.ResizeObserver&&new ResizeObserver(()=>{if(!map)return;map.invalidateSize();const h=box.clientHeight;if(Math.abs(h-height)>80&&!active&&!focusLayer)fit();height=h;});observer?.observe(box);
 return {
  select(id,{zoom=false}={}){
   active=id||null;
   for(const [sid,m] of markers)m.getElement()?.classList.toggle('is-selected',sid===active);
   const m=active&&markers.get(active);
   // В панели стоянки карта приближена к ней; в карточке выезда только сдвигается.
   if(map&&m&&zoom)map.setView(m.getLatLng(),Math.max(map.getZoom(),14),{animate:false});
   else if(map&&m&&!map.getBounds().pad(-.15).contains(m.getLatLng()))map.panTo(m.getLatLng());
  },
  focusRoad(segments){
   focusLayer?.remove();focusLayer=null;
   if(!map||!segments?.length)return;
   const coords=segments.map(routePoints).filter(c=>c.length);
   if(!coords.length)return;
   focusLayer=L.polyline(coords,{color:colors().focus,weight:7,opacity:.55,lineCap:'round'}).addTo(map);
   map.fitBounds(focusLayer.getBounds(),{padding:[32,32],maxZoom:15});
  },
  clearRoad(){focusLayer?.remove();focusLayer=null;},
  refresh(next){data={...data,...next};if(map){drawTrack();drawStops();}},
  fit,resize(){map?.invalidateSize();},
  destroy(){observer?.disconnect();map?.remove();map=null;host.innerHTML='';}
 };
}
