import {test,expect} from '@playwright/test';
import {installMockBackend,fixtureIDs} from './mock-backend.mjs';
import {auditApplicationDesign} from './application-design-audit.mjs';

// Этап 6: приёмка выезда из сверки GPS-записи — распределение спорных стоянок,
// подтверждение задания без часов, приёмка, затем план-факт выезда с правкой прихода.
test('stage 6: trip acceptance splits stays, confirms zero tasks and shows the trip fact',async({page},info)=>{
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{
  const u=new URL(r.request().url());
  if(u.hostname.endsWith('tile.openstreetmap.org'))return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>'});
  return u.origin==='http://127.0.0.1:4173'?r.continue():r.abort();
 });
 await page.clock.setFixedTime(new Date('2026-10-05T17:00:00Z'));
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,unifiedJournalJourney:true,stage6AcceptJourney:true,preserveRanges:true});
 await page.goto('/#/journal/trip/'+fixtureIDs.trip);
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 await expect(page.locator('.journal-trip-settlement')).toBeVisible();

 const primary=page.locator('[data-settlement-primary="accept"]:visible').first();
 await expect(primary).toHaveText('Принять выезд');
 await primary.click();

 // В мок-журнале нет точек трека: факт пробега вводится по одометру, как в жизни.
 await page.getByRole('button',{name:'Ввести одометр'}).click();
 await page.locator('#promptOverlay [data-pf=a]').fill('1000');
 await page.locator('#promptOverlay [data-pf=b]').fill('1087.4');
 await page.locator('#promptYes').click();

 const dialog=page.locator('dialog.fin-accept-dialog');
 await expect(dialog).toBeVisible();
 await expect(dialog.getByRole('heading',{name:'Приёмка выезда'})).toBeVisible();
 // Стоянки одной заявки с двумя заданиями требуют распределения — приёмка заблокирована.
 const issues=dialog.locator('[data-accept-issue]');
 await expect(issues.first()).toBeVisible();
 await expect(dialog.locator('[data-accept-confirm]')).toBeDisabled();
 await expect(dialog.locator('[data-accept-blockers]')).toContainText('Стоянок без распределения по заданиям');

 // Неверная сумма — ошибка рядом с полями, без запроса на сервер.
 const firstInput=issues.first().locator('[data-accept-split-input]').first();
 await firstInput.fill('0.1');
 await expect(issues.first().locator('[data-accept-split-error]')).toBeVisible();
 await firstInput.fill(await firstInput.getAttribute('value'));

 // Каждая стоянка целиком — первому заданию.
 while(await issues.count()){
  const first=issues.first();
  const stayId=await first.getAttribute('data-accept-issue');
  const inputs=first.locator('[data-accept-split-input]');
  const total=Number(await inputs.first().getAttribute('value'));
  await inputs.first().fill(String(total));
  for(let i=1;i<await inputs.count();i++)await inputs.nth(i).fill('0');
  await first.locator('[data-accept-split-save]').click();
  await expect(dialog.locator(`[data-accept-issue="${stayId}"]`)).toHaveCount(0);
 }

 // Второе задание осталось без часов — нужно подтверждение «Работ не было».
 const zero=dialog.locator('[data-accept-zero]');
 await expect(zero).toHaveCount(1);
 await expect(dialog.locator('[data-accept-confirm]')).toBeDisabled();
 await zero.check();
 await expect(dialog.locator('[data-accept-confirm]')).toBeEnabled();
 await auditApplicationDesign(page);
 await page.screenshot({path:info.outputPath('stage6-accept-dialog.png'),fullPage:false});

 await dialog.locator('[data-accept-confirm]').click();
 await expect(dialog.getByRole('heading',{name:'Выезд принят'})).toBeVisible();
 await expect(dialog).toContainText('Распределите часы в заданиях выезда.');
 await expect(dialog.locator('[data-accept-open-task]')).toHaveCount(2);
 const writes=await page.evaluate(()=>window.__visualQA?.stage6||[]);
 const accept=writes.find(w=>w.name==='fin_trip_accept');
 expect(accept?.args?.p_zero_tasks_confirmed?.length).toBe(1);
 expect(writes.filter(w=>w.name==='fin_stay_tasks_set').length).toBeGreaterThan(0);
 await dialog.locator('[data-accept-done]').click();
 await expect(dialog).toHaveCount(0);

 // План-факт выезда на вкладке «Экономика» карточки выезда.
 await page.evaluate(id=>{location.hash='#/trip/'+id+'/economy';},fixtureIDs.trip);
 const fact=page.locator('[data-fin-trip-fact]');
 await expect(fact.getByRole('heading',{name:'Факт выезда'})).toBeVisible();
 await expect(fact.locator('[aria-label="Деление выезда по заданиям"] > li')).toHaveCount(2);
 await fact.locator('[data-fact-edit]').click();
 const form=fact.locator('[data-fact-income-form]');
 await form.locator('input[name=km]').fill('2000');
 await form.getByRole('button',{name:'Сохранить приход'}).click();
 await expect(form.locator('[data-fact-error]')).toHaveText('Укажите причину правки прихода.');
 await form.locator('input[name=reason]').fill('Клиент оплатил дополнительный пробег');
 await form.getByRole('button',{name:'Сохранить приход'}).click();
 await expect(fact).toContainText('Правка прихода: Клиент оплатил дополнительный пробег');
 await auditApplicationDesign(page);
 await fact.screenshot({path:info.outputPath('stage6-trip-fact.png')});

 // ---- Этап 7: факт задания → закрытие → итоги заявки ----
 await fact.locator('[data-fact-open-task]').first().click();
 await expect(page.locator('.view-order.active')).toBeVisible();
 await page.getByRole('tab',{name:'Работы',exact:true}).click();
 await page.locator('[data-fin-mode="actual"]').click();
 const factHost=page.locator('[data-task-fact-host]');
 const pool=factHost.locator('.fin-fact-pool');
 await expect(pool).toContainText('осталось');
 // Больше присутствия — сервер отклоняет.
 const firstHours=factHost.locator('[data-fact-hours]').first();
 await firstHours.fill('999');
 await expect(pool.locator('li').first()).toHaveClass(/is-over/);
 await factHost.locator('[data-fact-save]').click();
 await expect(factHost.locator('[data-fact-error]')).toContainText('распределено больше');
 // Разложить по нормам, отметить работы завершёнными, сохранить.
 await factHost.locator('[data-fact-norms]').click();
 await expect(pool).toContainText('всё распределено');
 for(const box of await factHost.locator('[data-fact-done]').all())await box.check();
 await factHost.locator('[data-fact-save]').click();
 await expect(factHost).toContainText('Факт сохранён');
 await auditApplicationDesign(page);
 await factHost.screenshot({path:info.outputPath('stage7-task-fact.png')});
 // Закрыть задание: всё распределено и завершено — без причины.
 await factHost.locator('[data-fact-close]').click();
 await factHost.locator('[data-fact-close-form] button[type=submit]').click();
 await expect(factHost.locator('[data-fact-close-panel]')).toContainText('Задание закрыто');
 const writes7=await page.evaluate(()=>window.__visualQA?.stage7||[]);
 expect(writes7.some(w=>w.name==='fin_task_close')).toBe(true);
 // План-факт задания и итоги заявки.
 await page.getByRole('tab',{name:'План/факт',exact:true}).click();
 await expect(page.locator('[data-fin-task-economics]')).toContainText('цифры зафиксированы');
 await page.evaluate(id=>{location.hash='#/job/'+id+'/estimate';},fixtureIDs.job);
 const totals=page.locator('[data-fin-request-totals]');
 await expect(totals).toContainText(/Закрыто заданий: 1 из \d/);
 await expect(totals.locator('li').first()).toContainText('закрыто · приход');
 await totals.screenshot({path:info.outputPath('stage7-request-totals.png')});
 expect(errors).toEqual([]);
});
