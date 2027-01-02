import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';

// Правая панель бруска (26.12): сверху выбранный брусок, дорога называет участок, окна говорят, что изменится.
async function boot(page,info,scenario=true){
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
  await page.clock.install({time:new Date('2026-10-05T10:00Z')});
  await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,canonicalPlanner:scenario});
  await page.goto('/#/schedule');
  if(await page.locator('#todayLater').isVisible().catch(()=>false))await page.locator('#todayLater').click();
  await expect(page.locator('.pw-plan').first()).toBeVisible();
  return errors;
}
const visible=(page,s)=>page.locator(s).filter({visible:true}).first();
async function open(page,selector){
  await page.locator(selector).first().click({force:true});
  const chooser=page.locator('#pw-dialog [data-pw=choose-part]').first();
  await chooser.waitFor({state:'visible',timeout:1500}).then(()=>chooser.click()).catch(()=>{});
  const details=visible(page,'[data-pw=focus-details],[data-pw=part-details]');
  if(!await page.locator('.pw-context .pw-entity-head').isVisible().catch(()=>false))await details.click();
  const head=page.locator('.pw-context .pw-entity-head');await expect(head).toBeVisible();return head;
}

test('planner panel: a bar opens its own time, people and placement; a road names its leg',async({page},info)=>{
  const errors=await boot(page,info);
  const task=await open(page,'.pw-plan[data-key^="work:"]');
  await expect(task.locator('.pw-entity-kind')).toHaveText('Задание DLS-TSK-01/10/26-101');
  await expect(task.locator('.pw-entity-when')).toHaveText('Пн 05.10 · 09:00–15:00 · 6 ч');
  await expect(task.locator('.pw-entity-who')).toHaveText('Анна Смирнова, Иван Коваленко');
  await expect(task.locator('.pw-entity-badge').first()).toHaveText('По рабочему времени');
  await expect(page.locator('.pw-context .pw-entity-fact').filter({hasText:'SLA заявки'})).toContainText('09.10');
  await expect(page.locator('.pw-context .pw-entity-interval[aria-current=true]')).toContainText('Пн 05.10 · 09:00–15:00');
  // Если открыта нижняя карточка на телефоне, строка действий бруска её не закрывает.
  if(info.project.name.startsWith('mobile'))await expect(page.locator('.pw-floating')).toHaveCount(0);
  await page.keyboard.press('Escape');
  const road=await open(page,'.pw-plan[data-key^="road:"]');
  await expect(road.locator('.pw-entity-kind')).toHaveText('Дорога · Выезд DLS-TRP-01/10/26-58');
  await expect(road.locator('.pw-entity-title')).toContainText('Депо → Коммунальное предприятие');
  await expect(road.locator('.pw-entity-when')).toHaveText('Пн 05.10 · 07:00–09:00 · 2 ч');
  await expect(page.locator('.pw-context .pw-entity-fact').filter({hasText:'Маршрут'})).toContainText('128 км');
  expect(errors).toEqual([]);
});

test('planner panel: trip move previews the new dates, history names the bar and closes with «Закрыть»',async({page},info)=>{
  test.skip(/^(mobile|tablet)/.test(info.project.name),'The trip and bar menus are checked on the desktop panel');
  const errors=await boot(page,info);
  await open(page,'.pw-plan[data-key^="road:"]');
  await visible(page,'.pw-context .pw-more-trigger').click();await visible(page,'.pw-context [data-pw=trip-move]').click();
  const dialog=page.locator('#pw-dialog');
  await expect(dialog).toContainText('Выезд DLS-TRP-01/10/26-58 · сейчас 05.10–06.10 · 3 бруска');
  await expect(dialog.locator('[data-trip-move-note]')).toHaveText('Даты не меняются.');
  await dialog.locator('input[name=date]').fill('2026-10-12');
  await expect(dialog.locator('[data-trip-move-note]')).toHaveText('Станет: 12.10–13.10 · на 7 дней позже. Время брусков и дороги не меняется.');
  await expect(dialog.locator('[type=submit]')).toHaveText('Перенести');
  // Вернули прежний день — закрыть без вопроса о несохранённом.
  await dialog.locator('input[name=date]').fill('2026-10-05');await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
  await page.locator('.pw-plan[data-key^="work:"]').first().click({force:true});
  await visible(page,'[data-pw=part-menu]').click();await visible(page,'[data-pw=layout-history]').click();
  await expect(dialog.locator('.pw-head-sub')).toHaveText('Задание DLS-TSK-01/10/26-101 · Пн 05.10 09:00–15:00');
  await expect(dialog.locator('.pw-history-empty')).toContainText('брусок стоит по рабочему времени и маршруту выезда');
  await expect(dialog.locator('.dialog-foot [data-pw-dialog-close]')).toHaveText('Закрыть');
  expect(errors).toEqual([]);
});
