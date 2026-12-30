import {journalIcon} from '../journal-icons.js';
// A single visual adapter for static, asynchronously mounted and top-layer UI.
// Existing IDs, native form state, handlers and permission checks stay owned by screens.
export const UI_SELECTORS = {
  segment: '.seg:not(.chipseg):not(.unassigned-filter):not(.journal-trip-tabs),.lf-switch,.fin-segmented,.summary-view-switch,.summary-period-presets,.notice-tabs,.rquick,.presence-kind',
  filters: '.chipseg,.chips,.echips,.activity-filters,.unassigned-filter,.journal-stop-chips,.design-filter-chips,#rVariants',
  count: '.chip-n,.cnt,.rchip .n,.unassigned-filter button b,[data-activity-count],.engineer-picker-count,.ui-count,.notice-badge,[data-decision-count]',
  card: '.card,.kcard,.record-card,.notice-row,.staff-row,.stock-row,.emrow,.eqitem,.pt,.order-child,.trip-choice-card,.order-result-summary,.summary-quick-actions,.planwarn',
  popover: '#moreSheet,.pop,.map-pop,.gpop,.ctxmenu,.entity-actions-menu,.engineer-options,.planner-filter-panel,.dispatcher-menu,.info-hint-popover,.anchored-context-panel',
  badge: '.pill,.abadge,.design-status,.journal-recovery-badge,.journal-review-progress,.journal-result-badge,.journal-stop-state,.activity-type',
  geometry: '.leaflet-marker-icon,.leaflet-interactive,.journal-time-part,.pw-plan,.pw-plan-hit,.pw-fact-hit,.pw-absence,.pw-week-absence,.pw-cut-line,.pw-crew,.pw-tray-chip,.pw-tray-head,.pw-tray-more,.pw-myday-title,.pw-title-row h1>button,.pw-company-day,.pw-closed-day,[data-swatch],.tv-block,.tv-handle,.ref-link,.pw-entity-fact-link,.pg-chrono-day,.pg-b-seg,.gr-stay,.gr-work,.gr-road,.gr-chip',
};
const isIcon = el => el.matches('.qm,.gr-icon,.ph-close,.ph-del,.avx,.foldx-btn,.depot-toggle,.gp-close,.mleg-close,.modal-close,.entity-actions-trigger,.leaflet-control-zoom a') ||
  (!el.querySelector('input,select,textarea') && (/^[←→↗↻↺×✕✖⋯…+−–?☰⌕]$/.test(el.textContent.trim()) || (!el.textContent.trim() && !!el.querySelector('svg'))));
export function controlKind(el) {
  if(el.matches('.anchored-context-panel>button,#moreList>.sheet-row'))return 'menu';
  if(el.matches('.journal-back,.presence-stop-filters>summary'))return 'icon';
  if(el.matches('.pf-tree button[data-tree],.pf-tree button:is(.pg-tg,.pg-link,.pg-text-btn),.pf-options button[data-choice]'))return 'row';
  if(el.matches(UI_SELECTORS.geometry))return 'geometry';
  if(el.matches('input'))return ['checkbox','radio','range','color','file','hidden'].includes(el.type)?el.type:'field';
  if(el.matches('select,textarea'))return 'field';
  if(el.matches('[role=switch]'))return 'switch';
  if(el.matches('.fab-add,#pointToolsFab'))return 'fab';
  if(el.matches('[role=tab],.subtab,.entity-tabs>button,.journal-trip-tabs>button,.side-tabs2>button,.pw-tabs>button'))return 'tab';
  if(el.matches('.nav-i,.rail button,.rail a'))return 'navigation';
  if(el.matches('#layersBtn'))return 'button';
  if(el.matches('.chip,.echip,.rchip,.veh-btn,.son,#rVariants>button,[data-ut-mode],[data-activity-filter],.design-filter-chips>button') || el.parentElement?.matches(UI_SELECTORS.filters))return 'chip';
  if(el.parentElement?.matches(UI_SELECTORS.segment))return 'segment';
  if(el.matches('.entity-menu-item,.ctxmenu button,.gp-secondary>button,.anchored-context-panel>button,.anchored-context-panel>.q>.qm'))return 'menu';
  if(el.matches('.settlement-event-row,.lane-row,.lane-link,.gr-day-head,.kcard h4>.crumb,.lf-row,.lf-record,.order-child,.order-card-title,.trip-job-open,.trip-review-item,.workflow-route-point,.presence-stop,.gps-record-open,.wf-row,.wk-h,.depot-car,.notice-read,.journal-time-part,.journal-conflict,.pw-entity-link,.pw-queue-row,.pw-queue-item,.pw-tile'))return 'row';
  if(isIcon(el))return 'icon';
  if(el.matches('a:not(.btn):not(.crumb),.lf-link,.pw-link,.pw-filter-clear'))return 'link';
  if(el.matches('summary,[role=button]:not(button)'))return 'disclosure';
  return 'button';
}
// Repeated records expose quiet commands; the page/editor owns the main action.
export function controlVariant(el){
  if(el.matches('.journal-back'))return 'secondary';
  if(el.matches('.fin-link-btn'))return 'tertiary';
  if(el.matches('.fin-btn-primary'))return 'primary';
  if(el.matches('.fin-btn-ghost'))return 'tertiary';
  if(el.matches('.fin-btn'))return 'secondary';
  if(el.matches('.red,.danger,[data-danger=true]'))return 'destructive';
  if(/^(Отмена(?: правки)?|Назад|Закрыть|Позже)$/.test(el.textContent.trim()))return 'secondary';
  if(el.matches('.ghost'))return 'tertiary';
  if(el.id==='emShowAdd'){const editor=el.ownerDocument.getElementById('emForm');if(editor&&editor.style.display!=='none')return 'secondary';}
  const repeated=!el.closest('.journal-stop-detail-row .presence-review-save')&&el.closest('.kcard,.record-card,.notice-row,.notice-decision-card,.pt,.eqitem,.emrow,.staff-row,.leaflet-popup,table');
  const rowAction=el.matches('#tpStayMap,#profCreate,[data-decision-open],[data-jst],[data-tstart],[data-tfin],[data-tconf],[data-tstaymap],[data-pok],[data-fok],[data-rok],[data-rt],[data-mhs],[data-stay-select],[data-stay-job],a[href^="tel:"]');
  return el.matches('.amber')&&!repeated&&!rowAction?'primary':'secondary';
}
export function installApplicationDesignSystem(root=document) {
  const html=root.documentElement;
  if(html.dataset.uiSystem)return;
  html.dataset.uiSystem='0.7';html.id='dlight-ui';
  const assign=(el,key,value)=>{if(el.dataset[key]!==value)el.dataset[key]=value;};
  const isExempt=el=>!!el?.closest?.('.ds-kit,[data-fin-surface]');
  // Finance surfaces keep their own layout, but every control follows the shared contract.
  const isControlExempt=el=>!!el?.closest?.('.ds-kit');
  const each=(scope,selector,visit)=>{
    if(scope.matches?.(selector))visit(scope);
    scope.querySelectorAll(selector).forEach(visit);
  };
  const scan=(scope=root)=>{
    each(scope,'button,a,input,select,textarea,summary,[role=button]',el=>{
      if(isControlExempt(el))return;
      if(el.matches('[data-journal-exit],.gps-back,.presence-review-back')){
        if(!el.classList.contains('journal-back'))el.classList.add('journal-back');
        if(!el.querySelector('[data-ui-back-icon]')){const label=el.textContent.trim().replace(/^←\s*/,'')||el.getAttribute('aria-label')||'Назад';el.setAttribute('aria-label',label==='Выезды'?'К выездам':label);el.title=el.getAttribute('aria-label');el.innerHTML=journalIcon('back');el.querySelector('svg').dataset.uiBackIcon='';}
      }
      if(el.matches('.journal-page-head>[data-journal-list-toggle],.journal-page-head>[data-journal-refresh],.planner-filter-menu>summary')&&!el.querySelector('[data-ui-compact-label]')){
        const text=el.textContent.trim();if(text){el.setAttribute('aria-label',text);const icon=root.createElement('span'),label=root.createElement('span');icon.className='ui-compact-icon';icon.setAttribute('aria-hidden','true');icon.innerHTML=journalIcon(el.matches('.planner-filter-menu>summary')?'filters':el.matches('[data-journal-refresh]')?'clock':el.matches('[data-journal-exit]')?'chevron':'tasks');label.dataset.uiCompactLabel='';label.textContent=text;el.replaceChildren(icon,label);el.dataset.uiCompact='true';}
      }
      const kind=controlKind(el);assign(el,'ui',kind);
      if(['button','icon','menu'].includes(kind))assign(el,'uiVariant',controlVariant(el));
      if(kind==='fab')assign(el,'uiVariant',['route','track'].includes(root.querySelector('.map-workspace')?.dataset.mapPanel)?'secondary':'primary');
      if(el.matches('.sm,.fin-btn-xs'))assign(el,'uiSize','s');
      if(kind==='range'){
        const min=Number(el.min||0),max=Number(el.max||100),value=Number(el.value),fill=max>min?Math.max(0,Math.min(100,(value-min)/(max-min)*100)):0;
        el.style.setProperty('--ui-range-fill',fill+'%');
        if(!el.dataset.uiExact){
          el.dataset.uiExact='true';const row=root.createElement('div');row.className='ui-range-exact';
          const label=el.id==='rBuf'?'Ширина коридора, км':el.id==='rIso'?'Время изохроны, мин':el.getAttribute('aria-label')||'Точное значение';
          const decrease=root.createElement('button'),increase=root.createElement('button'),input=root.createElement('input');
          decrease.type=increase.type='button';decrease.textContent='−';increase.textContent='+';decrease.setAttribute('aria-label','Уменьшить: '+label);increase.setAttribute('aria-label','Увеличить: '+label);
          input.type='number';input.setAttribute('aria-label',label);input.min=el.min;input.max=el.max;input.step=el.step||'1';input.value=el.value;
          const commit=()=>{if(input.value===''||!input.checkValidity())return;el.value=input.value;el.dispatchEvent(new root.defaultView.Event('input',{bubbles:true}));el.dispatchEvent(new root.defaultView.Event('change',{bubbles:true}));};
          input.onchange=commit;decrease.onclick=()=>{input.stepDown();commit();};increase.onclick=()=>{input.stepUp();commit();};
          el.addEventListener('input',()=>{input.value=el.value;});el.addEventListener('change',()=>{input.value=el.value;});
          row.append(decrease,input,increase);(el.closest('.row')||el).after(row);
          el.uiExactControls={input,decrease,increase};
        }
        const controls=el.uiExactControls;if(controls)for(const [control,disabled] of [[controls.input,el.disabled],[controls.decrease,el.disabled||value<=min],[controls.increase,el.disabled||value>=max]])if(control.disabled!==disabled)control.disabled=disabled;
      }
      if(kind==='chip'||kind==='segment'){
        // Legacy class-driven filters keep their handlers; expose the same state to AT.
        if(!el.hasAttribute('aria-pressed')&&!el.matches('[aria-haspopup],[data-epop],.design-filter-chips>button'))el.dataset.uiPressedOwner='adapter';
        if(el.dataset.uiPressedOwner==='adapter'){
          const pressed=String(el.matches('.on,[data-rnow],#rVariants>.amber')||el.matches('.echip:not(.off):not(.all)'));
          if(el.getAttribute('aria-pressed')!==pressed)el.setAttribute('aria-pressed',pressed);
        }
      }
    });
    each(scope,UI_SELECTORS.segment,el=>{if(!isExempt(el))assign(el,'uiGroup','segments');});
    each(scope,UI_SELECTORS.filters,el=>{if(!isExempt(el))assign(el,'uiGroup','filters');});
    each(scope,UI_SELECTORS.card,el=>{if(!isExempt(el))assign(el,'uiSurface','card');});
    each(scope,UI_SELECTORS.popover,el=>{if(!isExempt(el))assign(el,'uiSurface','popover');});
    each(scope,'dialog,.modal,.presence-editor',el=>{if(!isExempt(el))assign(el,'uiSurface',el.matches('.overlay,#moreSheet,#phView')?'overlay':el.matches(UI_SELECTORS.popover)?'popover':'dialog');});
    each(scope,UI_SELECTORS.count,el=>{
      if(isExempt(el))return;
      assign(el,'ui','count');
      const parent=el.closest('button'),key=parent?.dataset.js||parent?.dataset.ts||parent?.dataset.os||parent?.dataset.utMode||parent?.dataset.reviewMode||'';
      const tone=el.dataset.uiTone||(el.matches('.notice-badge')?'warning':el.matches('[data-decision-count]')?'danger':['pending','review'].includes(key)?'danger':['completed','approved','accepted'].includes(key)?'success':['paused','recovery','gps'].includes(key)?'warning':'neutral');
      assign(el,'uiTone',tone);assign(el,'uiEmpty',String(/^0$/.test(el.textContent.trim())));
    });
    each(scope,UI_SELECTORS.badge,el=>{if(isExempt(el))return;assign(el,'ui','badge');if(el.matches('.pill,.abadge'))assign(el,'uiTone',el.matches('.warn,.amber')?'warning':el.matches('.good,.green')?'success':el.matches('.red')?'danger':el.matches('.noeng')?'info':'neutral');});
    each(scope,'table',table=>{
      if(isExempt(table)||table.parentElement.matches('[data-ui-table-frame],[class*=scroll]'))return;
      const frame=root.createElement('div');frame.dataset.uiTableFrame='';frame.tabIndex=0;frame.setAttribute('role','region');frame.setAttribute('aria-label',table.getAttribute('aria-label')||'Таблица с горизонтальной прокруткой');table.before(frame);frame.append(table);
    });
    each(scope,'label',el=>{if(!isExempt(el)&&el.querySelector(':scope>input[type=checkbox],:scope>input[type=radio]'))assign(el,'ui','option');});
  };
  // Action rows (dialog/card footers): every command gets the width of the longest label. On a phone the
  // commands share the row in equal parts when all labels fit, otherwise they stack one per line.
  const ACTION_ROWS='.modal-actions,.entity-dialog-foot,.entity-dialog-footer,.entity-editor-footer>.row,.wb-route-actions';
  const actionRows=new WeakSet();
  const layoutActions=row=>{
    if(!row.isConnected||isExempt(row)||!row.getClientRects().length)return;
    const buttons=[...row.children].filter(el=>el.matches('[data-ui=button]')&&el.getClientRects().length);
    if(buttons.length<2){if(row.dataset.uiActions){delete row.dataset.uiActions;row.style.removeProperty('--ui-action-w');}return;}
    const view=root.defaultView,px=v=>parseFloat(v)||0;
    const need=Math.ceil(Math.max(...buttons.map(el=>{const range=root.createRange();range.selectNodeContents(el);const cs=view.getComputedStyle(el);return range.getBoundingClientRect().width+px(cs.paddingLeft)+px(cs.paddingRight)+px(cs.borderLeftWidth)+px(cs.borderRightWidth);})));
    const cs=view.getComputedStyle(row),gap=px(cs.columnGap),icons=[...row.children].filter(el=>el.matches('[data-ui=icon]')&&el.getClientRects().length);
    const room=row.clientWidth-px(cs.paddingLeft)-px(cs.paddingRight)-icons.reduce((sum,el)=>sum+el.getBoundingClientRect().width+gap,0);
    // Hysteresis: a stacked row returns to one line only with clear room to spare, otherwise a scrollbar
    // that comes and goes with the row's height would flip the layout back and forth.
    const spare=room-(need*buttons.length+gap*(buttons.length-1)),mode=spare>=(row.dataset.uiActions==='stack'?32:-.5)?'row':'stack',width=need+'px';
    if(row.dataset.uiActions!==mode)row.dataset.uiActions=mode;
    if(Math.abs((parseFloat(row.style.getPropertyValue('--ui-action-w'))||0)-need)>2)row.style.setProperty('--ui-action-w',width);
  };
  // Measured only when a row is sized (ResizeObserver: shown, opened, resized) or its own commands change,
  // never on every mutation of the page, so busy screens do not pay a layout per change.
  const view=root.defaultView,resize=view.ResizeObserver?new view.ResizeObserver(entries=>entries.forEach(entry=>layoutActions(entry.target))):null;
  const dirty=new Set();let frame=0;
  const relayout=()=>{frame=0;const rows=[...dirty];dirty.clear();rows.forEach(layoutActions);};
  const changes=view.MutationObserver?new view.MutationObserver(records=>{records.forEach(record=>{const row=record.target.nodeType===1&&record.target.matches(ACTION_ROWS)?record.target:record.target.parentElement?.closest(ACTION_ROWS);if(row&&!isExempt(row))dirty.add(row);});if(dirty.size&&!frame)frame=view.requestAnimationFrame(relayout);}):null;
  const scanActions=(scope=root)=>each(scope,ACTION_ROWS,row=>{if(actionRows.has(row)||isExempt(row))return;actionRows.add(row);resize?.observe(row);changes?.observe(row,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['hidden','class','disabled']});});
  const syncRange=el=>{
    const min=Number(el.min||0),max=Number(el.max||100),value=Number(el.value),fill=max>min?Math.max(0,Math.min(100,(value-min)/(max-min)*100)):0;
    el.style.setProperty('--ui-range-fill',fill+'%');
    const controls=el.uiExactControls;
    if(controls)for(const [control,disabled] of [[controls.input,el.disabled],[controls.decrease,el.disabled||value<=min],[controls.increase,el.disabled||value>=max]])if(control.disabled!==disabled)control.disabled=disabled;
  };
  const pending=new Set();
  let disposed=false;
  const flush=()=>{
    if(disposed)return;
    const batch=new Set(pending);
    pending.clear();
    for(const node of batch){
      if(!node.isConnected)continue;
      let parent=node.parentElement;
      while(parent&&!batch.has(parent))parent=parent.parentElement;
      if(parent)continue;
      scan(node);
      scanActions(node);
    }
  };
  const schedule=node=>{
    if(!node||node.nodeType!==1)return;
    if(!pending.size)view.queueMicrotask(flush);
    pending.add(node);
  };
  const observer=new view.MutationObserver(records=>{
    for(const record of records){
      const el=record.target;
      if(record.attributeName==='data-map-panel'){
        // The map command lives outside the panel whose mode changed.
        schedule(root.getElementById('pointToolsFab'));
      }else if(record.type==='attributes')schedule(el);
      else{
        record.addedNodes.forEach(schedule);
        // Text replacements can turn a button into an icon or change a counter.
        schedule(el.closest('button,a,summary,label,[role=button],[data-ui=count]'));
      }
    }
  });
  observer.observe(root.body,{subtree:true,childList:true,attributes:true,attributeFilter:['class','role','type','disabled','aria-busy','data-map-panel']});
  const onClick=event=>{
    schedule(event.target.closest('button,summary,[role=button]'));
    // Catalogue visibility changes via inline display on a sibling form.
    if(event.target.closest('#emForm,#emShowAdd'))schedule(root.getElementById('emShowAdd'));
  };
  const onInput=event=>{
    const target=event.target;
    if(target?.nodeType===1&&!isExempt(target)&&target.matches('input[type=range]'))syncRange(target);
  };
  const onChange=event=>{
    const target=event.target;
    if(target?.nodeType===1&&isExempt(target))return;
    if(target?.nodeType===1&&target.matches('input[type=range]')){syncRange(target);return;}
    if(target?.nodeType===1&&target.matches('input[type=checkbox],input[type=radio],select'))schedule(target);
  };
  root.addEventListener('click',onClick);
  root.addEventListener('change',onChange);
  root.addEventListener('input',onInput);
  const keydown=event=>{
    if(isExempt(event.target))return;
    const button=event.target.closest('[data-ui=segment]'),group=button?.parentElement;
    if(!group||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
    const options=[...group.querySelectorAll(':scope>button:not(:disabled):not([hidden])')],index=options.indexOf(button);
    if(index<0)return;
    event.preventDefault();const next=event.key==='Home'?options[0]:event.key==='End'?options.at(-1):options[(index+(event.key==='ArrowRight'?1:-1)+options.length)%options.length];
    next.focus();next.click();
  };
  root.addEventListener('keydown',keydown);
  const revealTab=event=>{
    if(isExempt(event.target))return;
    const tab=event.target.closest('[data-ui=tab]'),strip=tab?.closest('.subtabs,.entity-tabs,.side-tabs2,.journal-trip-tabs:not(.anchored-context-panel)');
    if(!strip||strip.scrollWidth<=strip.clientWidth)return;
    const box=strip.getBoundingClientRect(),item=tab.getBoundingClientRect(),style=root.defaultView.getComputedStyle(strip),left=box.left+strip.clientLeft+parseFloat(style.paddingLeft||0),right=box.left+strip.clientLeft+strip.clientWidth-parseFloat(style.paddingRight||0);
    const delta=item.left<left?item.left-left:item.right>right?item.right-right:0;
    if(delta)strip.scrollTo({left:strip.scrollLeft+delta,top:0,behavior:'instant'});
  };
  root.addEventListener('focusin',revealTab);
  scan();scanActions();
  return {refresh(){scan();scanActions();},destroy(){disposed=true;observer.disconnect();resize?.disconnect();changes?.disconnect();if(frame)view.cancelAnimationFrame(frame);root.removeEventListener('click',onClick);root.removeEventListener('change',onChange);root.removeEventListener('input',onInput);root.removeEventListener('keydown',keydown);root.removeEventListener('focusin',revealTab);}};
}
