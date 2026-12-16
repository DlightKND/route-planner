import {revealDispatcherActions,clickDispatcherControl} from './dispatcher-controls.mjs';
import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';
async function open(page,info,route,unassignedJourney=false){
 await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,unassignedJourney});
 await page.goto('/#/'+route);await expect(page.locator('.view.active')).toBeVisible();
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 await page.evaluate(()=>document.fonts.ready);
}
test('dashboard hides redundant desktop switch and dates fit',async({page},info)=>{
 await open(page,info,'dash');await expect(page.locator('#attnBody .vg-feed')).toBeVisible();
 if(page.viewportSize().width>1180)await expect(page.locator('#dashSeg')).toBeHidden();else await expect(page.locator('#dashSeg')).toBeVisible();
 await expect(page.locator('.view-dash .rangebar')).toHaveCount(0);
 await expect(page.locator('#summaryPeriod [data-summary-dates]')).toBeVisible();
 const period=await page.locator('#summaryPeriod').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));expect(period.scroll).toBeLessThanOrEqual(period.width+1);
 expect(await page.locator('.view-dash .pane').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
 await page.screenshot({path:'test-results/layout-fixes/'+info.project.name+'-dashboard.png'});
});
test('notifications align with the common pane edges',async({page},info)=>{
 await open(page,info,'notifications');await expect(page.locator('.notice-header')).toBeVisible();
 const edges=await page.locator('#noticeHost').evaluate(el=>{const p=el.parentElement,s=getComputedStyle(p),r=el.getBoundingClientRect(),pr=p.getBoundingClientRect();return {left:r.left-pr.left-parseFloat(s.paddingLeft),right:pr.right-r.right-parseFloat(s.paddingRight)};});
 expect(edges.left).toBeGreaterThanOrEqual(-1);expect(edges.right).toBeGreaterThanOrEqual(-1);expect(Math.abs(edges.left-edges.right)).toBeLessThanOrEqual(1);expect((await page.locator('#noticeHost .workspace-main').boundingBox()).width).toBeLessThanOrEqual(page.viewportSize().width);
 await page.screenshot({path:'test-results/layout-fixes/'+info.project.name+'-notifications.png'});
});
test('dispatcher filters preserve kanban and explicitly selected list',async({page},info)=>{
 await open(page,info,'planner/jobs');await expect(page.locator('#jobList .kcard').first()).toBeVisible();
 await expect(page.locator('#jobList')).toHaveClass('kanban');
 await page.locator('[data-js=done]').click();await expect(page.locator('#jobList')).toHaveClass('kanban');
 await clickDispatcherControl(page,'.planner-filter-menu:visible summary');await page.locator('#jobLayout').selectOption('list');await expect(page.locator('#jobList')).toHaveClass('klist');
 await page.keyboard.press('Escape');await page.locator('[data-js=cancelled]').click();await expect(page.locator('#jobList')).toHaveClass('klist');
 await page.goto('/#/planner/trips');await expect(page.locator('#tripList .kcard').first()).toBeVisible();await expect(page.locator('#tripList')).toHaveClass('kanban');
 await page.locator('[data-ts=done]').click();await expect(page.locator('#tripList')).toHaveClass('kanban');
 await page.goto('/#/planner/orders');await expect(page.locator('#orderList .kcard').first()).toBeVisible();await expect(page.locator('#orderList')).toHaveClass('kanban');
 await clickDispatcherControl(page,'.order-board-options summary');await page.locator('#orderClosed').check();await expect(page.locator('#orderList')).toHaveClass('kanban');
 await page.locator('#orderViewMode').selectOption('list');await expect(page.locator('#orderList')).toHaveClass('klist');
 await page.locator('#orderClosed').uncheck();await expect(page.locator('#orderList')).toHaveClass('klist');
});

test('list spacing matches the journal and dispatcher trash controls are reachable',async({page},info)=>{
 await open(page,info,'planner/jobs',true);
 await clickDispatcherControl(page,'#jobTrash');await expect(page.locator('#trashOverlay')).toBeVisible();await expect(page.locator('#trashTitle')).toHaveText('Корзина заявок');await page.locator('#trashClose').click();
 await clickDispatcherControl(page,'.planner-filter-menu:visible summary');await page.locator('#jobLayout').selectOption('list');
 const listGap=await page.locator('#jobList').evaluate(el=>parseFloat(getComputedStyle(el).gap));expect(listGap).toBe(12);
 await page.goto('/#/planner/orders');await clickDispatcherControl(page,'.order-board-options summary');await expect(page.locator('#orderViewMode')).toBeVisible();await page.locator('#orderViewMode').selectOption('list');await expect(page.locator('#orderList')).toHaveClass('klist');
 await clickDispatcherControl(page,'#orderTrash');await expect(page.locator('#trashOverlay')).toBeVisible();await expect(page.locator('#trashKinds')).toContainText('Выезды');await expect(page.locator('#trashKinds [data-trash-kind=orders]')).toHaveAttribute('aria-pressed','true');await expect(page.locator('#trashKinds [data-trash-kind=jobs]')).toHaveAttribute('aria-pressed','false');await page.locator('#trashClose').click();
 await page.goto('/#/planner/trips/tracking');await expect(page.locator('.unassigned-list')).toBeVisible();
 expect(await page.locator('.unassigned-list').evaluate(el=>parseFloat(getComputedStyle(el).gap))).toBe(listGap);
 await page.locator('[data-journal-exit]').click();await clickDispatcherControl(page,'#tripTrash');await expect(page.locator('#trashTitle')).toHaveText('Корзина выездов');await page.locator('#trashClose').click();
 expect(await page.locator('.view-planner .pane').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
 await page.screenshot({path:'test-results/list-consistency/'+info.project.name+'.png'});
});


test('dispatcher search geometry matches across requests, tasks and trips',async({page},info)=>{
 await open(page,info,'planner/jobs');
 const dimensions=[];
 for(const [route,id] of [['jobs','jobSearch'],['orders','orderSearch'],['trips','tripSearch']]){
  await page.goto('/#/planner/'+route);await expect(page.locator('#'+id)).toBeVisible();
  const toolbar=page.locator('#'+id).locator('xpath=ancestor::*[contains(@class,"dispatcher-toolbar")]');
  const box=await page.locator('#'+id).boundingBox();
  const parent=await toolbar.boundingBox();dimensions.push({...box,y:box.y-parent.y});expect(box.x-parent.x).toBeGreaterThanOrEqual(12);expect(box.x+box.width).toBeLessThanOrEqual(parent.x+parent.width-12);
  const controls=await toolbar.locator(page.viewportSize().width<=760?'.dispatcher-more>summary':'.dispatcher-actions').boundingBox();expect(controls.x).toBeGreaterThanOrEqual(box.x);
  expect(await toolbar.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:'test-results/search-alignment/'+info.project.name+'-'+route+'.png'});
 }
 for(const box of dimensions.slice(1)){expect(Math.abs(box.x-dimensions[0].x)).toBeLessThanOrEqual(1);expect(Math.abs(box.y-dimensions[0].y)).toBeLessThanOrEqual(1);expect(Math.abs(box.width-dimensions[0].width)).toBeLessThanOrEqual(1);expect(Math.abs(box.height-dimensions[0].height)).toBeLessThanOrEqual(1);}
 expect(dimensions[0].width).toBeGreaterThanOrEqual(250);
});


test('dispatcher actions keep stable mobile slots and task status chips control both views',async({page},info)=>{
 await open(page,info,'planner/jobs',true);
 const layouts=[];
 for(const [route,prefix] of [['jobs','job'],['orders','order'],['trips','trip']]){
  await page.goto('/#/planner/'+route);
  const actions=page.locator('#'+prefix+'Search').locator('xpath=ancestor::*[contains(@class,"dispatcher-toolbar")]').locator('.dispatcher-actions');
  await expect(actions).toBeVisible();
  if(page.viewportSize().width<=760){const empty=page.locator('#'+prefix+'List .kcol').filter({has:page.locator('.kempty')}).first();if(await empty.count())expect((await empty.boundingBox()).height).toBeLessThan(150);}
  if(page.viewportSize().width<=760){
   const menu=actions.locator('.dispatcher-more'),trigger=menu.locator(':scope>summary'),search=page.locator('#'+prefix+'Search');
   await expect(trigger).toBeVisible();await expect(page.locator('#'+prefix+'Trash')).toBeHidden();await expect(page.locator('#'+prefix+'Add')).toBeVisible();
   const [input,create,dots]=await Promise.all([search.boundingBox(),page.locator('#'+prefix+'Add').boundingBox(),trigger.boundingBox()]);expect(create.y+create.height).toBeLessThanOrEqual(input.y);await expect(page.locator('#'+prefix+'Add').locator('xpath=ancestor::header')).toHaveClass(/workspace-dispatcher-head/);expect(create.height).toBeGreaterThanOrEqual(page.viewportSize().width<=768?48:40);expect(dots.height).toBeGreaterThanOrEqual(44);await expect(page.locator('#'+prefix+'Add .dispatcher-add-label')).toBeVisible();expect(await page.locator('#'+prefix+'Add .dispatcher-add-label').evaluate(el=>el.getBoundingClientRect().height<=parseFloat(getComputedStyle(el).fontSize)*1.5+1),'Create labels remain on one line').toBe(true);await expect(page.locator('#'+prefix+'Add')).toHaveAttribute('aria-label',/^Создать/);await expect(actions.locator('.planner-filter-menu>summary')).toBeVisible();await expect(actions.locator('.dispatcher-view-mode')).toBeVisible();layouts.push({x:dots.x,y:dots.y-input.y});
   await revealDispatcherActions(page);await expect(page.locator('#'+prefix+'Trash')).toBeVisible();
  }
  await actions.locator('.planner-filter-menu>summary').click();await expect(actions.locator('.planner-filter-panel')).toBeVisible();
  const panel=await actions.locator('.planner-filter-panel').boundingBox();expect(panel.x).toBeGreaterThanOrEqual(0);expect(panel.x+panel.width).toBeLessThanOrEqual(page.viewportSize().width);
  await page.keyboard.press('Escape');await expect(actions.locator('.planner-filter-menu>summary')).toBeFocused();
  await page.screenshot({path:'test-results/mobile-dispatcher/'+info.project.name+'-'+route+'.png'});
 }
 for(const dots of layouts.slice(1)){expect(dots.x).toBeCloseTo(layouts[0].x,0);expect(dots.y).toBeCloseTo(layouts[0].y,0);}
 await page.locator('.subtab[data-sub=tracking]:visible').first().click();await expect(page.locator('.unassigned-list')).toBeVisible();
 await page.locator('.journal-actions>summary').click();await expect(page.locator('[data-journal-refresh]')).toBeVisible();await page.locator('[data-journal-refresh]').click();await expect(page.locator('[data-ut-card]')).toBeVisible();
 await page.screenshot({path:'test-results/mobile-dispatcher/'+info.project.name+'-journal.png'});
 await page.goto('/#/planner/orders');await expect(page.locator('#orderStatusChips [data-os]')).toHaveCount(7);
 await page.locator('[data-os=assigned]').click();await expect(page.locator('#orderList [data-kst=assigned]')).toHaveCount(0);await expect(page.locator('[data-os=assigned]')).toHaveAttribute('aria-pressed','false');
 await page.locator('[data-os=completed]').click();await expect(page.locator('#orderList [data-kst=completed]')).toHaveCount(1);
 await clickDispatcherControl(page,'.order-board-options summary');await page.locator('#orderViewMode').selectOption('list');await page.keyboard.press('Escape');
 await expect(page.locator('#orderList')).toHaveClass('klist');
 for(const status of ['draft','in_progress','paused','review','completed'])await page.locator('[data-os='+status+']').click();
 await expect(page.locator('#orderList .kcard')).toHaveCount(0);await expect(page.locator('#orderList')).toContainText('По выбранным условиям');
 expect(await page.evaluate(()=>window.__visualQA.blockedWrites)).toEqual([]);
});

test('dispatcher actions menus fit the viewport and restore keyboard focus',async({page},info)=>{
 await open(page,info,'planner/orders');const menu=page.locator('#orderList .workspace-card-details').first(),trigger=menu.locator(':scope>summary');
 await trigger.scrollIntoViewIfNeeded();await trigger.click();await expect(menu.locator('select')).toBeVisible();
 await expect.poll(()=>menu.locator('.order-status-label').evaluate(el=>{const r=el.getBoundingClientRect(),rail=document.querySelector('.rail').getBoundingClientRect(),bottom=innerWidth<=760?rail.top:innerHeight;return r.left>=8&&r.right<=innerWidth-8&&r.top>=8&&r.bottom<=bottom-4;})).toBe(true);
 await expect.poll(()=>menu.locator('.order-status-label').evaluate(el=>{const r=el.getBoundingClientRect(),board=el.closest('.kanban').getBoundingClientRect();return r.left>=board.left&&r.right<=board.right&&r.top>=board.top&&r.bottom<=board.bottom;})).toBe(true);
 await page.keyboard.press('Escape');await expect(menu).not.toHaveAttribute('open','');await expect(trigger).toBeFocused();
 await trigger.click();await expect(menu).toHaveAttribute('open','');await page.locator('#orderSearch').click();await expect(menu).not.toHaveAttribute('open','');
 expect(await page.evaluate(()=>window.__visualQA.blockedWrites)).toEqual([]);
});
