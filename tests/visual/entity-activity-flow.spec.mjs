import {test,expect} from '@playwright/test';
import {installMockBackend,fixtureIDs} from './mock-backend.mjs';

// The same real UI journey runs in the selected phone/desktop light/dark projects.
// Only the opt-in synthetic backend can mutate; every external request is blocked.
async function open(page,info,role){
  const failures=[];page.on('pageerror',error=>failures.push(error.message));
  await page.route('**/*',route=>new URL(route.request().url()).origin==='http://127.0.0.1:4173'?route.continue():route.abort());
  await page.clock.setFixedTime(new Date('2026-10-05T07:00:00Z'));
  await page.addInitScript(installMockBackend,{role,theme:info.project.metadata.theme,entityAudit:true,entityJourney:true});
  await page.goto('/#/order/'+fixtureIDs.activeOrder);
  await expect(page.locator('.view-order.active')).toBeVisible();
  if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
  await expect(page.locator('.overlay.on')).toHaveCount(0);
  await page.locator('#orderTab-overview').click();
  // Лента по умолчанию — «Все связанные»: свои комментарии плюс комментарии заявки и выездов.
  await expect(page.locator('#orderActivity [data-activity-filter="all"]')).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('#orderActivity .activity-origin').first()).toBeVisible();
  await page.locator('#orderActivity [data-activity-filter="self"]').click();
  await expect(page.locator('#orderActivity .entity-activity-feed .is-comment')).toHaveCount(3);
  await expect(page.locator('#orderActivity .activity-origin')).toHaveCount(0);
  await page.evaluate(()=>document.fonts.ready);
  return failures;
}
async function picture(page,info,name){
  await info.attach(name,{body:await page.screenshot({fullPage:false}),contentType:'image/png'});
}
async function nativeDialogFits(page,dialog){
  expect(await dialog.evaluate(node=>node.tagName==='DIALOG'&&node.open)).toBe(true);
  const rect=await dialog.boundingBox(),viewport=page.viewportSize();
  expect(rect.x).toBeGreaterThanOrEqual(-1);expect(rect.y).toBeGreaterThanOrEqual(-1);
  expect(rect.x+rect.width).toBeLessThanOrEqual(viewport.width+1);
  expect(rect.y+rect.height).toBeLessThanOrEqual(viewport.height+1);
}

for(const role of ['admin','engineer'])test(`${role}: independent drafts, filtered feed, comment and contextual actions`,async({page},info)=>{
  const failures=await open(page,info,role),activity=page.locator('#orderActivity');
  const draft='Остановка оборудования согласована на утро. Проверить доступ перед началом работ.';
  const composer=()=>page.locator('#orderActivity textarea[name="body"]');

  // A comment has its own draft and must not dirty the task's operational form.
  await composer().fill(draft);
  await expect(page.locator('#orderSaveState')).toHaveText('Сохранено');
  await page.locator('#orderTab-scope').click();
  await page.locator('#orderTab-overview').click();
  await expect(composer()).toHaveValue(draft);
  await expect(activity.locator('.entity-activity-feed .is-event').first()).toBeVisible();
  expect(await page.evaluate(()=>window.__visualQA.entityWrites)).toEqual([]);

  // Posting and pinning preserve authorship.
  await page.locator('#orderActivity form button[type="submit"]').click();
  await expect(page.locator('#orderActivity form [role="status"]')).toHaveText('Комментарий добавлен.');
  await expect(composer()).toHaveValue('');
  const comment=page.locator('#orderActivity .entity-activity-feed .is-comment').filter({hasText:draft});
  await expect(comment).toHaveCount(1);
  await expect(comment.locator('.activity-meta')).toContainText(role==='engineer'?'Анна Смирнова':'Демо · диспетчер');
  await expect(page.locator('#orderSaveState')).toHaveText('Сохранено');
  if(role==='engineer'){
    await expect(page.locator('#orderActivity [data-pin]')).toHaveCount(0);
  }else{
    const pin=comment.locator('[data-pin]'),header=comment.locator('.activity-meta');
    const pinBox=await pin.boundingBox(),headerBox=await header.boundingBox();
    expect(pinBox.width).toBeGreaterThanOrEqual(44);expect(pinBox.height).toBeGreaterThanOrEqual(44);
    expect(pinBox.y).toBeLessThanOrEqual(headerBox.y+1);
    expect(pinBox.x+pinBox.width).toBeGreaterThanOrEqual(headerBox.x+headerBox.width-1);
    await comment.locator('[data-pin]').click();
    await expect(page.locator('dialog.entity-actions-menu')).toBeVisible();
    await page.locator('dialog.entity-actions-menu').getByRole('button',{name:'Закрепить комментарий',exact:true}).click();
    const pins=page.locator('#orderActivity .activity-pins');
    await expect(pins).toBeVisible();await expect(pins.locator('summary')).toHaveText('Закреплено · 1');
    await pins.locator('summary').click();await expect(pins).toContainText(draft);
    expect(await page.evaluate(()=>window.__visualQA.entityWrites.filter(w=>w.name==='entity_activity_pin'))).toHaveLength(1);
  }

  // Minor deadline controls live behind the contextual menu in a real modal.
  await page.locator('#orderMore').click();
  await page.locator('dialog.entity-actions-menu').getByRole('button',{name:'Предложения по сроку',exact:true}).click();
  const deadline=page.getByRole('dialog',{name:'Предложения по сроку',exact:true});
  await expect(deadline).toBeVisible();await nativeDialogFits(page,deadline);
  await expect(deadline.locator('#orderDeadlinePanel')).toBeVisible();
  if(role==='engineer')await expect(deadline.locator('#orderDeadlineDate')).toBeVisible();
  await picture(page,info,role+'-deadline-modal');
  await deadline.getByRole('button',{name:'Закрыть',exact:true}).click();await expect(deadline).toHaveCount(0);

  const state=await page.evaluate(()=>window.__visualQA);
  expect(state.entityWrites.filter(w=>w.table==='service_order_comments'&&w.action==='insert')).toHaveLength(1);
  expect(state.blockedWrites).toEqual([]);expect(state.queryErrors).toEqual([]);expect(failures).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width+1);
});

// Кнопки «Текущей ситуации» открывают задание сразу на «Работах»: комментарии
// должны стоять под сметой, а не над ней.
test('task opened straight on works keeps comments below the estimate',async({page},info)=>{
  const failures=[];page.on('pageerror',error=>failures.push(error.message));
  await page.route('**/*',route=>new URL(route.request().url()).origin==='http://127.0.0.1:4173'?route.continue():route.abort());
  await page.clock.setFixedTime(new Date('2026-10-05T07:00:00Z'));
  await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,entityAudit:true});
  await page.goto('/#/order/'+fixtureIDs.order+'/scope');
  await expect(page.locator('.view-order.active')).toBeVisible();
  if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
  const pane=page.locator('#orderPane-scope');
  await expect(pane.locator('#orderTaskEstimateHost')).toBeVisible();
  await expect(pane.locator('#orderHistory')).toBeVisible();
  expect(await pane.evaluate(node=>node.lastElementChild?.id)).toBe('orderHistory');
  const estimate=await pane.locator('#orderTaskEstimateHost').boundingBox(),comments=await pane.locator('#orderHistory').boundingBox();
  expect(comments.y).toBeGreaterThan(estimate.y+estimate.height-1);
  expect(failures).toEqual([]);
});
