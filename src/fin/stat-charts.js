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
 // Запас справа рассчитан под длинное число. Центрируем по видимым краям
 // шкалы и подписей, сдвигая обе полосы как целое без смены масштаба.
 const shifts=[],labels=[];
 for(const matrix of root.querySelectorAll('.pg-b-matrix')){
  const stage=matrix.querySelector('.pg-b-stage');
  const plot=matrix.parentElement.getBoundingClientRect();
  if(!plot.width)continue;
  let {left,right}=stage.getBoundingClientRect();
  for(const label of matrix.querySelectorAll('.pg-b-rl,.pg-b-vl,.pg-b-tick,.pg-b-fundhead span,.pg-b-bracket b,.pg-b-readout b')){
   const r=label.getBoundingClientRect();
   if(!r.width)continue;
   left=Math.min(left,r.left);
   right=Math.max(right,r.right);
  }
  const shift=(parseFloat(matrix.style.left)||0)+(plot.left+plot.right-left-right)/2;
  shifts.push([matrix,Math.round(shift)]);
  const markers=[...stage.querySelectorAll('.pg-b-planline,.pg-b-fundline')].map(line=>line.getBoundingClientRect());
  for(const number of stage.querySelectorAll('.pg-b-num')){
   const box=number.parentElement.getBoundingClientRect(),r=number.getBoundingClientRect();
   const crossed=markers.some(line=>r.left<line.right+3&&r.right>line.left-3);
   labels.push([number,crossed||box.width<r.width+8]);
  }
 }
 for(const [matrix,shift] of shifts)matrix.style.left=shift+'px';
 for(const [number,hide] of labels)number.style.visibility=hide?'hidden':'';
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
  function position(box){
   popup.style.left=Math.max(8,Math.min(window.innerWidth-width-8,box.left+(box.width-width)/2))+'px';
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
