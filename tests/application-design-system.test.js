import {Window} from 'happy-dom';
import {it,expect,afterEach,vi} from 'vitest';
import {installApplicationDesignSystem,controlKind,controlVariant} from '../src/ui/application-design-system.js';
const windows=[],controllers=[];
afterEach(async()=>{for(const c of controllers.splice(0))c.destroy();for(const w of windows.splice(0))await w.happyDOM.close();});
it('covers native controls, semantic tabs, filters and duration-bound data without opt-in classes',()=>{
 const w=new Window();windows.push(w);const d=w.document;d.body.innerHTML='<button>Сохранить</button><input type="date"><div class="seg"><button>Список</button></div><button class="chip">Все</button><button role="tab">История</button><div role="button" class="pw-plan"></div><button class="modal-close">⋯</button>';
 expect([...d.querySelectorAll('button,input,[role=button]')].map(controlKind)).toEqual(['button','field','segment','chip','tab','geometry','icon']);
});
it('hydrates existing and subsequently inserted controls and preserves screen-owned handlers',async()=>{
 const w=new Window();windows.push(w);const d=w.document;d.body.innerHTML='<button class="btn amber">Сохранить</button><button class="btn ghost" id="cancel">Отмена</button>';let clicks=0;d.querySelector('button').onclick=()=>clicks++;controllers.push(installApplicationDesignSystem(d));d.querySelector('button').click();expect(clicks).toBe(1);expect(d.querySelector('button').dataset.uiVariant).toBe('primary');expect(d.querySelector('#cancel').dataset.uiVariant).toBe('secondary');
 const dialog=d.createElement('dialog');dialog.innerHTML='<input type="month"><button aria-label="Закрыть">×</button>';d.body.append(dialog);await new Promise(r=>setTimeout(r,10));expect(dialog.querySelector('input').dataset.ui).toBe('field');expect(dialog.querySelector('button').dataset.ui).toBe('icon');
});
it('keeps semantic numeric pills independent of filter selection and neutralizes a known zero',async()=>{
 const w=new Window();windows.push(w);const d=w.document;d.body.innerHTML='<div class="dp-chips"><button class="dp-chip" data-dp-chip="review">На проверке <b data-ui-tone="warning">3</b></button><button class="dp-chip" data-dp-chip="draft">Черновик <b>0</b></button></div>';controllers.push(installApplicationDesignSystem(d));await new Promise(r=>setTimeout(r,0));const [count,zero]=d.querySelectorAll('b');expect(count.dataset.ui).toBe('count');expect(count.dataset.uiTone).toBe('warning');expect(zero.dataset.uiEmpty).toBe('true');expect(d.querySelector('.dp-chip').dataset.ui).toBe('chip');d.querySelector('button').classList.add('on');await new Promise(r=>setTimeout(r,10));expect(count.dataset.uiTone).toBe('warning');expect(d.querySelector('button').getAttribute('aria-pressed')).toBe('true');count.textContent='0';await new Promise(r=>setTimeout(r,10));expect(count.dataset.uiEmpty).toBe('true');
});
it('segment keyboard navigation calls the real screen action and retains native form values',()=>{
 const w=new Window();windows.push(w);const d=w.document;d.body.innerHTML='<div class="seg"><button>Список</button><button>Доска</button></div><input value="Черновик">';let calls=0;const target=d.querySelectorAll('button')[1];target.onclick=()=>calls++;controllers.push(installApplicationDesignSystem(d));d.querySelector('button').dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));expect(calls).toBe(1);expect(d.activeElement).toBe(target);expect(d.querySelector('input').value).toBe('Черновик');
});

it('keeps journal back controls visible as named icon buttons when the parent changes',async()=>{
 const w=new Window();windows.push(w);const d=w.document;d.body.innerHTML='<button class="btn ghost gps-back">← К журналу</button>';
 controllers.push(installApplicationDesignSystem(d));const back=d.querySelector('button');expect(back.dataset.ui).toBe('icon');expect(back.dataset.uiVariant).toBe('secondary');expect(back.getAttribute('aria-label')).toBe('К журналу');back.textContent='← К остановке';await new Promise(r=>setTimeout(r,10));expect(back.getAttribute('aria-label')).toBe('К остановке');expect(back.querySelector('svg')).not.toBeNull();expect(back.textContent).toBe('');
});

it('reserves primary for the page command while repeated decisions remain independently actionable',()=>{
 const w=new Window();windows.push(w);const d=w.document;d.body.innerHTML='<button class="btn amber" id="create">Создать задание</button><article class="notice-decision-card"><a class="btn amber" href="#/order/1" data-decision-open>Проверить</a></article><article class="dp-kc"><button class="btn amber" data-tstart="1">Начать выезд</button></article><button class="btn red">Удалить</button>';
 expect([...d.querySelectorAll('button,a')].map(controlVariant)).toEqual(['primary','secondary','secondary','destructive']);
});

it('moves emphasis from opening a catalogue editor to saving it and restores it on cancel',async()=>{
 const w=new Window();windows.push(w);const d=w.document;d.body.innerHTML='<button class="btn amber" id="emShowAdd">Добавить модель</button><div id="emForm" style="display:none"><button class="btn amber" id="emSave">Сохранить модель</button><button id="cancel">Отмена</button></div>';
 const open=d.querySelector('#emShowAdd'),form=d.querySelector('#emForm');open.onclick=()=>{form.style.display='';};d.querySelector('#cancel').onclick=()=>{form.style.display='none';};controllers.push(installApplicationDesignSystem(d));
 expect(open.dataset.uiVariant).toBe('primary');open.click();await new Promise(r=>setTimeout(r,10));expect(open.dataset.uiVariant).toBe('secondary');expect(d.querySelector('#emSave').dataset.uiVariant).toBe('primary');d.querySelector('#cancel').click();await new Promise(r=>setTimeout(r,10));expect(open.dataset.uiVariant).toBe('primary');
});

it('preserves planner timeline geometry and flat semantic tabs',()=>{const w=new Window();windows.push(w);const d=w.document;d.body.innerHTML='<button class="pw-plan">Работа</button><button class="pw-plan-hit"></button><button class="pw-fact-hit"></button><button class="pw-cut-line">Разрез</button><button class="pw-crew">Инженер</button><div class="pw-tabs"><button role="tab" aria-selected="true">График</button></div>';controllers.push(installApplicationDesignSystem(d));expect([...d.querySelectorAll('button')].map(el=>el.dataset.ui)).toEqual(['geometry','geometry','geometry','geometry','geometry','tab']);expect(d.querySelector('.pw-plan').dataset.uiVariant).toBeUndefined();expect(d.querySelector('[role=tab]').getAttribute('aria-selected')).toBe('true');});

it('updates range fill directly on input without triggering full DOM rescan on text typing',()=>{
 const w=new Window();windows.push(w);const d=w.document;
 d.body.innerHTML='<input type="range" id="r" min="0" max="50" value="10"><input type="text" id="t" value="">';
 controllers.push(installApplicationDesignSystem(d));
 const range=d.getElementById('r'),text=d.getElementById('t');
 expect(range.style.getPropertyValue('--ui-range-fill')).toBe('20%');
 range.value='25';range.dispatchEvent(new w.Event('input',{bubbles:true}));
 expect(range.style.getPropertyValue('--ui-range-fill')).toBe('50%');
 text.value='hello';text.dispatchEvent(new w.Event('input',{bubbles:true}));
 expect(text.value).toBe('hello');
});

it('classifies controls inside [data-fin-surface] but leaves its layout containers alone',async()=>{
 const w=new Window();windows.push(w);const d=w.document;
 d.body.innerHTML=`<section data-fin-surface>
  <div class="card"><span class="pill">OK</span><b class="cnt">3</b></div>
  <div class="seg"><button>План</button><button>Факт</button></div>
  <div class="chips"><button class="chip">Все</button></div>
  <button class="fin-btn fin-btn-primary" id="finBtn">Сохранить</button>
  <button class="fin-btn fin-btn-secondary fin-btn-xs" id="finSmall">Повторить</button>
  <input id="finInput" value="10">
  <select id="finSelect"><option>А</option></select>
  <table id="finTable"><tr><td>1</td></tr></table>
 </section>`;
 controllers.push(installApplicationDesignSystem(d));
 const surface=d.querySelector('[data-fin-surface]');
 const dynamic=d.createElement('button');dynamic.className='fin-btn fin-btn-ghost';dynamic.textContent='Добавить';
 surface.append(dynamic);
 await new Promise(r=>setTimeout(r,10));
 expect(d.getElementById('finBtn').dataset.ui).toBe('button');
 expect(d.getElementById('finBtn').dataset.uiVariant).toBe('primary');
 expect(d.getElementById('finSmall').dataset.uiVariant).toBe('secondary');
 expect(d.getElementById('finSmall').dataset.uiSize).toBe('s');
 expect(dynamic.dataset.uiVariant).toBe('tertiary');
 expect(d.getElementById('finInput').dataset.ui).toBe('field');
 expect(d.getElementById('finSelect').dataset.ui).toBe('field');
 for(const el of surface.querySelectorAll('table,.card,.pill,.cnt,.seg,.chips')){
  expect(el.dataset.ui).toBeUndefined();
  expect(el.dataset.uiSurface).toBeUndefined();
  expect(el.dataset.uiGroup).toBeUndefined();
 }
 expect(surface.querySelector('[data-ui-table-frame]')).toBeNull();
});

it('updates a changed control without rescanning the document',async()=>{
 const w=new Window();windows.push(w);const d=w.document;
 d.body.innerHTML='<section><button>Все</button></section><aside><input></aside>';
 controllers.push(installApplicationDesignSystem(d));
 const button=d.querySelector('button');
 const scans=vi.spyOn(d,'querySelectorAll');
 button.classList.add('chip','on');
 button.click();
 await vi.waitFor(()=>expect(button.dataset.ui).toBe('chip'));
 expect(button.getAttribute('aria-pressed')).toBe('true');
 expect(scans).not.toHaveBeenCalled();
});

it('tracks the floating map command across panel switches without a click',async()=>{
 const w=new Window();windows.push(w);const d=w.document;
 d.body.innerHTML='<aside class="map-workspace" data-map-panel="points"></aside><div id="pointToolsFab"><button class="fab-add">+</button></div>';
 controllers.push(installApplicationDesignSystem(d));
 const side=d.querySelector('aside'),fab=d.querySelector('button');
 expect(fab.dataset.uiVariant).toBe('primary');
 for(const panel of ['route','points','track']){
  side.dataset.mapPanel=panel;
  await vi.waitFor(()=>expect(fab.dataset.uiVariant).toBe(panel==='points'?'primary':'secondary'));
 }
});
