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
test('notifications align with the common pane edges',async({page},info)=>{
 await open(page,info,'notifications');await expect(page.locator('.notice-header')).toBeVisible();
 const edges=await page.locator('#noticeHost').evaluate(el=>{const p=el.parentElement,s=getComputedStyle(p),r=el.getBoundingClientRect(),pr=p.getBoundingClientRect();return {left:r.left-pr.left-parseFloat(s.paddingLeft),right:pr.right-r.right-parseFloat(s.paddingRight)};});
 expect(edges.left).toBeGreaterThanOrEqual(-1);expect(edges.right).toBeGreaterThanOrEqual(-1);expect(Math.abs(edges.left-edges.right)).toBeLessThanOrEqual(1);expect((await page.locator('#noticeHost .workspace-main').boundingBox()).width).toBeLessThanOrEqual(page.viewportSize().width);
 await page.screenshot({path:'test-results/layout-fixes/'+info.project.name+'-notifications.png'});
});
const SECTIONS=[['planner/jobs','#plJobs'],['planner/orders','#plOrders'],['planner/trips','#plTrips'],['journal','#plUnassigned'],['planner/service','#plService'],['planner/queue','#plQueue']];
const section=page=>page.locator('section.dp:not([hidden])');

test('dispatcher sections keep the chosen view and quick filters drive both views',async({page},info)=>{
 await open(page,info,'planner/orders');
 const list=page.locator('#orderList');
 await expect(list.locator('table.dp-table')).toBeVisible();await expect(page.locator('#plOrders [data-dp-view=list]')).toHaveAttribute('aria-pressed','true');
 await page.locator('#orderStatusChips [data-dp-chip=assigned]').click();await expect(page.locator('#orderStatusChips [data-dp-chip=assigned]')).toHaveAttribute('aria-pressed','true');
 const assigned=await list.locator('tr.dp-row').count();expect(assigned).toBeGreaterThan(0);await expect(list.locator('tr.dp-row .dp-c-state')).toContainText(Array(assigned).fill('Назначено'));
 if(page.viewportSize().width>760){
  await page.locator('#plOrders [data-dp-view=kanban]').click();await expect(list.locator('.dp-board')).toBeVisible();
  await expect(list.locator('.dp-col')).toHaveCount(1);await expect(list.locator('.dp-col[data-kst=assigned] .dp-kc')).toHaveCount(assigned);
  await page.locator('#orderStatusChips [data-dp-chip=all]').click();await expect(list.locator('.dp-col[data-kst=draft]')).toBeVisible();
  expect(await page.evaluate(()=>localStorage.getItem('dlight.dispatcher.orders.view'))).toBe('kanban');
  await page.locator('#plOrders [data-dp-view=list]').click();await expect(page.locator('#orderList table.dp-table')).toBeVisible();
 }else{
  await page.locator('#plOrders [data-dp-view=kanban]').click();await expect(list.locator('tr.dp-group')).toHaveCount(1);await expect(page.locator('#plOrders [data-dp-view=kanban]')).toHaveText('По статусам',{useInnerText:true});
 }
 // Пустой результат называет фильтр и сбрасывает его.
 await page.locator('#orderStatusChips [data-dp-chip=review]').click();await expect(list.locator('.dp-empty')).toContainText('Заданий на проверке нет');await expect(list.locator('.dp-empty')).toContainText('«На проверке»');
 await list.locator('[data-dp-reset]').click();await expect(page.locator('#orderStatusChips [data-dp-chip=all]')).toHaveAttribute('aria-pressed','true');await expect(list.locator('tr.dp-row').first()).toBeVisible();
 expect(await page.evaluate(()=>window.__visualQA.blockedWrites)).toEqual([]);
});

test('list spacing matches the journal and dispatcher trash controls are reachable',async({page},info)=>{
 await open(page,info,'planner/jobs',true);
 await clickDispatcherControl(page,'#jobTrash');await expect(page.locator('#trashOverlay')).toBeVisible();await expect(page.locator('#trashTitle')).toHaveText('Корзина заявок');await page.locator('#trashClose').click();
 const listGap=await page.locator('#plJobs').evaluate(el=>parseFloat(getComputedStyle(el).gap));expect(listGap).toBe(12);
 await page.goto('/#/planner/orders');
 await clickDispatcherControl(page,'#orderTrash');await expect(page.locator('#trashOverlay')).toBeVisible();await expect(page.locator('#trashKinds')).toContainText('Выезды');await expect(page.locator('#trashKinds [data-trash-kind=orders]')).toHaveAttribute('aria-pressed','true');await expect(page.locator('#trashKinds [data-trash-kind=jobs]')).toHaveAttribute('aria-pressed','false');await page.locator('#trashClose').click();
 await page.goto('/#/journal');await expect(page.locator('.gj-list')).toBeVisible();
 expect(await page.locator('.gj-list').evaluate(el=>parseFloat(getComputedStyle(el).gap))).toBe(listGap);
 await page.locator('.dp-tab[data-sub=trips]').click();await clickDispatcherControl(page,'#tripTrash');await expect(page.locator('#trashTitle')).toHaveText('Корзина выездов');await page.locator('#trashClose').click();
 expect(await page.locator('.view-planner .pane').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
 await page.screenshot({path:'test-results/list-consistency/'+info.project.name+'.png'});
});

test('all six dispatcher sections share the header, search and table geometry',async({page},info)=>{
 await open(page,info,'planner/jobs',true);
 const shapes=[];
 for(const [route,id] of SECTIONS){
  await page.goto('/#/'+route);const root=page.locator(id);await expect(root).toBeVisible();
  const head=root.locator('.dp-head').first(),title=head.locator('h1'),search=root.locator('.dp-search input').first();
  await expect(title).toBeVisible();await expect(search).toBeVisible();
  const [t,s]=await Promise.all([title.boundingBox(),search.boundingBox()]);
  const font=await title.evaluate(el=>getComputedStyle(el).fontSize);
  shapes.push({route,tx:t.x,ty:t.y,font,sx:s.x,sw:s.width,sh:s.height});
  // Одна точка открытия у строки, одна главная кнопка в разделе.
  expect(await root.locator('[data-ui-variant=primary]:visible').count()).toBeLessThanOrEqual(1);
  expect(await page.locator('.view-planner .dp-tab.active').count()).toBe(1);
  expect(await root.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:'test-results/dispatcher-template/'+info.project.name+'-'+route.replace('/','-')+'.png'});
 }
 for(const shape of shapes.slice(1)){
  expect(Math.abs(shape.tx-shapes[0].tx),shape.route).toBeLessThanOrEqual(1);expect(shape.font,shape.route).toBe(shapes[0].font);
  expect(Math.abs(shape.sx-shapes[0].sx),shape.route).toBeLessThanOrEqual(1);expect(Math.abs(shape.sw-shapes[0].sw),shape.route).toBeLessThanOrEqual(1);expect(Math.abs(shape.sh-shapes[0].sh),shape.route).toBeLessThanOrEqual(1);
 }
 expect(shapes[0].sw).toBeGreaterThanOrEqual(240);
});

test('dispatcher header keeps commands in one row and filters open as a sheet on the phone',async({page},info)=>{
 await open(page,info,'planner/jobs',true);
 for(const [route,prefix] of [['jobs','job'],['orders','order'],['trips','trip']]){
  await page.goto('/#/planner/'+route);const root=page.locator('#pl'+prefix[0].toUpperCase()+prefix.slice(1)+'s'),add=page.locator('#'+prefix+'Add');
  await expect(add).toBeVisible();await expect(add).toHaveAttribute('aria-label',/^Создать/);
  const filter=root.locator('.dp-menu.is-sheet>summary'),more=root.locator('[data-dp-menu=actions]>summary'),title=root.locator('h1');
  const [a,f,m,t]=await Promise.all([add.boundingBox(),filter.boundingBox(),more.boundingBox(),title.boundingBox()]);
  const phone=page.viewportSize().width<=760;
  expect(f.height).toBeGreaterThanOrEqual(phone?48:44);expect(m.height).toBeGreaterThanOrEqual(phone?48:44);expect(a.height).toBeGreaterThanOrEqual(phone?48:40);
  expect(Math.abs((a.y+a.height/2)-(m.y+m.height/2))).toBeLessThanOrEqual(2);expect(Math.abs((f.y+f.height/2)-(m.y+m.height/2))).toBeLessThanOrEqual(2);
  if(phone){expect(a.width).toBeLessThanOrEqual(48);expect(Math.abs((t.y+t.height/2)-(m.y+m.height/2))).toBeLessThanOrEqual(24);}
  await filter.click();const panel=root.locator('.dp-menu.is-sheet>.dp-menu-panel');await expect(panel).toBeVisible();
  const box=await panel.boundingBox();expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(page.viewportSize().width+1);
  if(phone)expect(Math.abs(box.y+box.height-page.viewportSize().height)).toBeLessThanOrEqual(1);
  await expect(panel.locator('[data-dp-apply]')).toHaveText(/^Показать /);
  await page.keyboard.press('Escape');await expect(panel).toBeHidden();await expect(filter).toBeFocused();
  await page.screenshot({path:'test-results/mobile-dispatcher/'+info.project.name+'-'+route+'.png'});
 }
 await page.locator('.dp-tab[data-sub=tracking]').click();await expect(page.locator('.gj-list')).toBeVisible();
 await page.locator('[data-gj-menu=actions]>summary').click();await expect(page.locator('[data-journal-refresh]')).toBeVisible();await page.locator('[data-journal-refresh]').click();await expect(page.locator('[data-ut-card]').first()).toBeVisible();
 await page.screenshot({path:'test-results/mobile-dispatcher/'+info.project.name+'-journal.png'});
 expect(await page.evaluate(()=>window.__visualQA.blockedWrites)).toEqual([]);
});

test('kanban card menus fit the board and restore keyboard focus',async({page},info)=>{
 test.skip((info.project.use?.viewport?.width??1440)<=760,'На телефоне вместо канбана — список по статусам');
 await open(page,info,'planner/orders');await page.locator('#plOrders [data-dp-view=kanban]').click();
 const menu=page.locator('#orderList .dp-kc .dp-menu').first(),trigger=menu.locator(':scope>summary');
 await trigger.scrollIntoViewIfNeeded();await trigger.click();await expect(menu.locator('select')).toBeVisible();
 await expect.poll(()=>menu.locator('.dp-menu-panel').evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=8&&r.right<=innerWidth-8&&r.top>=8&&r.bottom<=innerHeight-4;})).toBe(true);
 await page.keyboard.press('Escape');await expect(menu).not.toHaveAttribute('open','');await expect(trigger).toBeFocused();
 await trigger.click();await expect(menu).toHaveAttribute('open','');await page.locator('#orderSearch').click();await expect(menu).not.toHaveAttribute('open','');
 await page.locator('#plOrders [data-dp-view=list]').click();
 expect(await page.evaluate(()=>window.__visualQA.blockedWrites)).toEqual([]);
});
