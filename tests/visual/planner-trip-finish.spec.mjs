import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';
import {mkdirSync} from 'node:fs';

// П. 2 плана графика (Н4): при завершении выезда — задания без результата и «Внести результат» сразу.
async function boot(page,info){
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
  await page.clock.install({time:new Date('2026-10-05T14:00Z')});
  await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,canonicalPlanner:'finishing'});
  await page.goto('/#/schedule');
  if(await page.locator('#todayLater').isVisible().catch(()=>false))await page.locator('#todayLater').click();
  await expect(page.locator('.pw-plan').first()).toBeVisible();
  return errors;
}
async function shot(page,info,name){const path='test-results/planner-trip-finish/'+info.project.name;mkdirSync(path,{recursive:true});await page.screenshot({path:path+'/'+name+'.png',animations:'disabled'});}
async function finish(page){
  await page.locator('.pw-plan[data-key^="road:"]').first().click({force:true});
  const chooser=page.locator('#pw-dialog [data-pw=choose-part]').first();
  await chooser.waitFor({state:'visible',timeout:1500}).then(()=>chooser.click()).catch(()=>{});
  if(!await page.locator('.pw-context [data-pw=trip-action]').isVisible().catch(()=>false))await page.locator('[data-pw=focus-details],[data-pw=part-details]').filter({visible:true}).first().click();
  const action=page.locator('.pw-context [data-pw=trip-action][data-action=finish]');await expect(action).toHaveText('Завершить выезд');await action.click();
  const dialog=page.locator('dialog.trip-finish-dialog');await expect(dialog).toBeVisible();return dialog;
}

test('planner trip finish: tasks without a result are listed, the started one takes its result at once',async({page},info)=>{
  const errors=await boot(page,info);
  const dialog=await finish(page);
  await expect(dialog.locator('h3')).toHaveText('Завершить выезд DLS-TRP-01/10/26-58?');
  await expect(dialog.locator('.trip-finish-head')).toHaveText('Без результата — 2 задания');
  const rows=dialog.locator('.trip-finish-task');await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('DLS-TSK-01/10/26-101 · Диагностика насоса и замена уплотнений');await expect(rows.nth(0)).toContainText('В работе');
  await expect(rows.nth(1)).toContainText('DLS-TSK-01/10/26-114 · Поверка счётчика воды');await expect(rows.nth(1)).toContainText('Назначено · работа не начата');
  await expect(rows.nth(1).locator('[data-finish-result]')).toHaveCount(0);
  await expect(dialog.locator('[data-finish-result]')).toBeFocused();
  await shot(page,info,'dialog');
  await dialog.locator('[data-finish-result]').click();
  await expect(page).toHaveURL(/#\/order\/20000000-0000-4000-8000-000000000001/);
  expect(await page.evaluate(()=>window.__visualQA.tripFinish)).toEqual([]);
  expect(errors).toEqual([]);
});

test('planner trip finish: «Завершить выезд» finishes now and leaves the tasks waiting for a result',async({page},info)=>{
  const errors=await boot(page,info);
  let dialog=await finish(page);
  await dialog.locator('[data-finish-cancel]').click();await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(()=>window.__visualQA.tripFinish)).toEqual([]);
  dialog=await finish(page);await dialog.locator('[data-finish-ok]').click();await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(()=>window.__visualQA.tripFinish)).toEqual([{p_trip:'30000000-0000-4000-8000-000000000001'}]);
  await shot(page,info,'finished');
  expect(errors).toEqual([]);
});
