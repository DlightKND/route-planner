// Поведение диаграмм блока 01. Значения и доли сегментов задаёт stat-bullets.
function fitCharts(root){
 // Координаты сплайна заданы в шагах дней. У коротких периодов ширина
 // пары столбиков ограничена, поэтому сдвиг в пикселях берём из разметки.
 const svg=root.querySelector('.pg-chrono-lines');
 const bars=root.querySelector('.pg-chrono-bars');
 if(svg&&bars&&svg.clientWidth){
  const dx=bars.getBoundingClientRect().width*.19*svg.viewBox.baseVal.width/svg.getBoundingClientRect().width;
  for(const path of svg.querySelectorAll('.plan,.fact')){
   path.setAttribute('transform',`translate(${path.classList.contains('plan')?-dx:dx} 0)`);
  }
 }
 // Дорожки занимают всю ширину. Подпись у конца полосы должна поместиться в дорожку:
 // если не помещается, шкала сжимается целиком (--k), а не обрезается.
 // Подпись факта, попавшая на отметку плана, встаёт сразу за отметкой.
 const GAP=6,SAFE=2;
 const matrices=[...root.querySelectorAll('.pg-b-matrix')];
 const layout=matrices.map(matrix=>{
  const stage=matrix.querySelector('.pg-b-stage');
  matrix.style.removeProperty('--k');
  for(const label of matrix.querySelectorAll('.pg-b-vl'))label.style.marginLeft='';
  return {matrix,stage,width:stage.getBoundingClientRect().width};
 });
 for(const item of layout){
  const {matrix,width}=item;
  if(!width)continue;
  const labels=[...matrix.querySelectorAll('.pg-b-vl')].map(label=>({label,at:Number(label.dataset.at)||0,w:label.getBoundingClientRect().width}));
  const target=Number(matrix.querySelector('.pg-b-target')?.dataset.at);
  const room=(at,start)=>at>0?(width-SAFE-start)/(at*width):1;
  let k=Math.min(1,...labels.map(l=>room(l.at,GAP+l.w)));
  // Отметка плана внутри подписи факта: подпись переносится за отметку, это требует своего места.
  const fact=labels.find(l=>l.label.closest('.pg-b-lane.fact'));
  const collides=kk=>fact&&Number.isFinite(target)&&(()=>{
   const start=fact.at*kk*width+GAP,tick=target*kk*width;
   return tick>start-5&&tick<start+fact.w+4;
  })();
  if(collides(k))k=Math.min(k,room(target,7+fact.w));
  item.k=Math.max(.35,k);
  item.shift=collides(item.k)?(target-fact.at)*item.k*width+7-GAP:0;
  item.fact=fact;
 }
 for(const {matrix,k,shift,fact} of layout){
  if(k<1)matrix.style.setProperty('--k',k.toFixed(4));
  if(shift&&fact)fact.label.style.marginLeft=(GAP+shift).toFixed(1)+'px';
 }
 const hidden=[];
 for(const {stage} of layout){
  const markers=[...stage.querySelectorAll('.pg-b-target,.pg-b-fundline')].map(line=>line.getBoundingClientRect());
  for(const number of stage.querySelectorAll('.pg-b-num')){
   const box=number.parentElement.getBoundingClientRect(),r=number.getBoundingClientRect();
   const crossed=markers.some(line=>r.left<line.right+3&&r.right>line.left-3);
   hidden.push([number,crossed||box.width<r.width+8]);
  }
 }
 for(const [number,hide] of hidden)number.style.visibility=hide?'hidden':'';
}

export function mountStatCharts(root){
 if(!root)return;
 const plot=root.querySelector('.pg-chrono-plot');
 // Обводка под каждой линией сохраняет её контраст на заливках и штриховке.
 for(const line of root.querySelectorAll('.pg-chrono-lines .plan,.pg-chrono-lines .fact')){
  const edge=line.cloneNode(false);
  edge.classList.add('under');
  line.before(edge);
 }
 const observer=new window.ResizeObserver(()=>{
  if(!root.isConnected){destroy();return;}
  fitCharts(root);
 });
 observer.observe(root);
 if(plot)observer.observe(plot);
 document.fonts?.ready.then(()=>{if(root.isConnected)fitCharts(root);});

 const selector='.pg-b-seg,.pg-chrono-day';
 // У дня остаётся штатный переход к деталям по нажатию.
 for(const day of root.querySelectorAll('.pg-chrono-day'))day.removeAttribute('title');
 const bubble=document.createElement('div');
 bubble.className='pg-b-popup';
 bubble.hidden=true;
 bubble.innerHTML='<span aria-live="polite"></span><div class="pg-b-actions">'+
  '<button type="button" aria-label="Предыдущий сегмент">←</button><span></span>'+
  '<button type="button" aria-label="Следующий сегмент">→</button><button type="button">Закрыть</button></div>';
 root.append(bubble);
 const controls=bubble.lastElementChild;
 const [prev,next,close]=controls.querySelectorAll('button');
 let active,popup,controller,anchor;
 function hide(){
  controller?.abort();
  if(popup){
   popup.hidden=true;
   active.classList.remove('pg-b-active');
  }
  popup=active=controller=anchor=null;
 }
 function dismiss(){
  const target=anchor;
  hide();
  if(target&&target.isConnected){target.focus({preventScroll:true});hide();}
 }
 function show(target,pin=false){
  const first=anchor||target;
  hide();
  active=target;
  anchor=pin?first:null;
  active.classList.add('pg-b-active');
  popup=(!pin&&target.querySelector('.pg-b-tip'))||bubble;
  if(popup===bubble){
   bubble.firstElementChild.textContent=target.getAttribute('aria-label');
   controls.hidden=!pin;
   bubble.classList.toggle('is-pinned',pin);
   if(pin){
    const group=[...target.closest('.pg-b-stage').querySelectorAll('.pg-b-seg')];
    const i=group.indexOf(target);
    controls.querySelector('span').textContent=(i+1)+' / '+group.length;
    prev.onclick=()=>show(group[(i+group.length-1)%group.length],true);
    next.onclick=()=>show(group[(i+1)%group.length],true);
   }
  }
  popup.hidden=false;
  const width=popup.offsetWidth,height=popup.offsetHeight;
  // Подсказка не уходит за край блока статистики: слева может быть боковая панель приложения.
  function position(box){
   const area=root.getBoundingClientRect(),from=Math.max(8,area.left),to=Math.min(window.innerWidth-8,area.right||window.innerWidth);
   popup.style.left=Math.max(from,Math.min(to-width,box.left+(box.width-width)/2))+'px';
   popup.style.top=Math.max(8,Math.min(window.innerHeight-height-8,box.top>height+16?box.top-height-8:box.bottom+8))+'px';
  }
  position(target.getBoundingClientRect());
  controller=new window.AbortController();
  const options={signal:controller.signal,capture:true};
  // Браузер может докрутить карточку в область видимости уже после focusin.
  document.addEventListener('scroll',()=>{
   if(!pin&&document.activeElement===target&&target.matches('.pg-b-seg')){
    const box=target.getBoundingClientRect();
    if(box.bottom>0&&box.top<window.innerHeight)return position(box);
   }
   hide();
  },options);
  window.addEventListener('resize',hide,options);
  document.addEventListener('pointerdown',event=>{
   if(!bubble.contains(event.target)&&!active.contains(event.target))hide();
  },options);
  document.addEventListener('keydown',event=>{
   if(event.key==='Escape'){event.preventDefault();dismiss();}
  },options);
 }
 function toggle(seg){
  if(anchor===seg){hide();return;}
  show(seg,true);
 }
 close.onclick=dismiss;
 root.addEventListener('pointerover',e=>{
  const target=e.target.closest(selector);
  if(target&&!anchor&&target!==active&&e.pointerType==='mouse')show(target);
 });
 root.addEventListener('pointerout',e=>{
  if(!anchor&&active?.contains(e.target)&&!active.contains(e.relatedTarget))hide();
 });
 root.addEventListener('focusin',e=>{
  const target=e.target.closest(selector);
  if(target&&!anchor)show(target);
 });
 root.addEventListener('focusout',e=>{
  if(!bubble.contains(e.relatedTarget)&&!(anchor&&e.relatedTarget===anchor))hide();
 });
 root.addEventListener('click',e=>{
  const seg=e.target.closest('.pg-b-seg');
  if(seg)toggle(seg);
  else if(!bubble.contains(e.target))hide();
 });
 root.addEventListener('keydown',e=>{
  if(e.target.matches('.pg-b-seg')&&['Enter',' '].includes(e.key)){
   e.preventDefault();toggle(e.target);
   if(anchor)prev.focus({preventScroll:true});
  }
 });
 function destroy(){observer.disconnect();hide();}
 return destroy;
}
