import {lineOf} from '../core/gps-edit.js';

const coords=s=>lineOf(s).map(([lng,lat])=>[lat,lng]);
// Цвета данных — токены темы с узла карты: GPS, достройка, было, выбранный путь.
function palette(box){
 const css=getComputedStyle(box),v=n=>css.getPropertyValue(n).trim();
 return {gps:v('--green')||'#3f6b48',rest:v('--lane-rest')||v('--warning')||'#c9701f',old:v('--ink-dim')||'#736b62',ink:v('--ink')||'#302b25'};
}
const style=(c,kind)=>kind==='track'?{color:c.gps,weight:4,opacity:.95,lineCap:'round'}:{color:kind==='line'?c.old:c.rest,weight:4,dashArray:'7 6',opacity:.95,lineCap:'round'};
export function editorMap(box,L,makeBase,{segments,leg,stay,change}){
 const selected=leg?.s;
 const anchor=selected?.fromPt||stay;
 if(!L||anchor?.lat==null||anchor?.lng==null){
  box.textContent='Нет координат для карты. Доступные данные можно проверить в форме.';
  return null;
 }
 let map;const c=palette(box);
 try{
  map=L.map(box,{scrollWheelZoom:true,attributionControl:true,zoomControl:true});
  makeBase?.()?.addTo(map);
 }catch{
  map?.remove();
  box.textContent='Карта недоступна. Повторите попытку позже.';
  return null;
 }
 const bounds=[[+anchor.lat,+anchor.lng]];
 const layer=L.layerGroup().addTo(map);
 function marker(point,text,draggable=false){
  const icon=L.divIcon({html:String(text),className:'gre-pin'+(draggable?' is-via':''),iconSize:[28,28]});
  return L.marker(point,{icon,draggable,title:draggable?'Переместить или убрать точку '+text:'Опора '+text}).addTo(draggable?layer:map);
 }
 marker(bounds[0],'А');
 if(selected?.toPt){
  bounds.push([+selected.toPt.lat,+selected.toPt.lng]);
  marker(bounds[1],'Б');
 }
 const old=coords(selected);
 for(const s of segments.slice(Math.max(0,(leg?.index??0)-5),(leg?.index??0)+6)){
  if(s===selected)continue;
  const pts=coords(s);
  if(pts.length)L.polyline(pts,{...style(c,s.kind),interactive:false,opacity:.8}).addTo(map);
 }
 let editing=false;
 map.on('click',event=>{if(editing)change('add',null,event.latlng);});
 const fit=(near=false)=>{
  map.invalidateSize({pan:false});
  map.fitBounds(near?bounds:bounds.concat(old),{padding:[30,30],maxZoom:16,animate:false});
 };
 const observer=typeof ResizeObserver==='function'?new ResizeObserver(()=>map?.invalidateSize({pan:false})):null;
 observer?.observe(box);
 fit();
 return {
  fit,
  resize(){map?.invalidateSize({pan:false});},
  render(candidate,compare,via){
   editing=!!via;
   layer.clearLayers();
   if(!selected)return;
   box.style.cursor=editing?'crosshair':'';
   if(candidate&&compare&&old.length)L.polyline(old,{color:c.old,dashArray:'7 7',weight:4,interactive:false}).addTo(layer);
   const shown=candidate?.mode==='reset'?selected.gps_original:
    candidate&&candidate.mode!=='auto'?{line:candidate.line}:selected;
   const pts=coords(shown);
   if(pts.length)L.polyline(pts,{...style(c,shown.kind||'road'),color:c.ink,dashArray:shown.kind==='line'?'5 6':null,weight:5,interactive:false}).addTo(layer);
   via?.forEach(([lng,lat],i)=>{
    const pin=marker([lat,lng],i+1,true);
    pin.on('dragend',()=>change('move',i,pin.getLatLng()));
    pin.on('click',()=>change('remove',i));
   });
  },
  destroy(){observer?.disconnect();map.remove();map=null;}
 };
}
