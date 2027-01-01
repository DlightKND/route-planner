import { test, expect } from '@playwright/test';
import { installMockBackend, fixtureIDs } from './mock-backend.mjs';

async function boot(page, info, route, { role = 'admin', finGolden = true } = {}) {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', r => new URL(r.request().url()).origin === 'http://127.0.0.1:4173' ? r.continue() : r.abort());
  await page.clock.install({ time: new Date('2026-10-05T10:00Z') });
  await page.addInitScript(installMockBackend, { role, theme: info.project.metadata.theme, finGolden });
  await page.goto('/#/' + route);
  await expect(page.locator('#appRoot')).toBeVisible();
  if (await page.locator('#todayLater').isVisible()) await page.locator('#todayLater').click();
  await expect(page.locator('.overlay.on')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  return errors;
}

async function assertClean(page, errors) {
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => window.__visualQA.blockedWrites)).toEqual([]);
  expect(await page.evaluate(() => window.__visualQA.queryErrors)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
}

test('Trip #58 golden circles lifecycle: draft KPIs, confirm vehicle, launch, add running, cancel circle, replan, and Task #202 read-only circles', async ({ page }, info) => {
  const errors = await boot(page, info, 'trip/' + fixtureIDs.trip58, { role: 'admin', finGolden: true });

  // Вкладка «Задания» выезда DLS-TRP-01/10/26-58
  await page.locator('#tpTabPlan').click();
  // План кругов и маршрут живёт во вкладке «Задания» и свёрнут — раскрываем его.
  await expect(page.locator('#tpEconomyPane [data-fin-trip-planner]')).toHaveCount(0);
  await page.locator('#tpPlanPane [data-fin-trip-planner] > summary').click();
  const host = page.locator('[data-fin-trip-plan][data-fin-surface]');
  await expect(host).toBeVisible();

  // Golden KPI numbers
  await expect(host).toContainText(/120.*км/);
  await expect(host).toContainText(/336.*км/);
  await expect(host).toContainText(/216.*км/);
  await expect(host).toContainText(/15[\s\u00a0]208/);
  await expect(host).toContainText(/5[\s\u00a0]400/);

  // Golden circle #202 metrics & expand with embedded payment terms
  const row202 = host.locator('[data-fin-circle-row="circle-58-202"]');
  await expect(row202).toContainText(/7[\s\u00a0]200/);
  await expect(row202).toContainText(/26[.,]79/);
  await expect(row202).toContainText(/77[.,]17/);

  await row202.locator('[data-fin-action="toggle-circle"]').click();
  const detail202 = host.locator('[data-fin-circle-detail="circle-58-202"]');
  await expect(detail202).toBeVisible();
  await expect(detail202).toContainText('Гарантийный отдел');
  await expect(detail202.locator('[data-fin-circle-terms="circle-58-202"]')).toContainText('Платёжные условия');

  // Confirm vehicle and launch trip
  await expect(host.locator('[data-fin-action="launch-trip"]')).toBeDisabled();
  await host.locator('[data-fin-action="confirm-vehicle"]').click();
  await expect(host.locator('[data-fin-action="launch-trip"]')).toBeEnabled();
  await host.locator('[data-fin-action="launch-trip"]').click();
  const composition=page.locator('dialog.linked-modal[open]');
  await expect(composition).toContainText('Состав выезда DLS-TRP-01/10/26-58');
  for(const number of [202,204,205,206])await expect(composition).toContainText('DLS-TSK-01/10/26-'+number);
  await expect(host).toContainText('Готов к запуску');
  await composition.locator('input[type=checkbox]').check();
  await composition.locator('button[type=submit]').click();
  await expect(composition).toHaveCount(0);

  await expect(host).toContainText('Выезд в работе');
  await expect(host).toContainText('Запуск выезда');

  // Running lifecycle: add Task #207 on the fly
  await host.locator('[data-fin-action="open-panel"][data-fin-panel="add-running"]').click();
  const addPanel = host.locator('[data-fin-trip-panel="add-running"]');
  await expect(addPanel).toBeVisible();
  await addPanel.locator('[name="task_id"]').selectOption(fixtureIDs.task207);
  await addPanel.locator('[name="reason"]').fill('Попутная заявка на обратном пути');
  await addPanel.locator('[data-fin-action="submit-add-running"]').click();

  const addedRow = host.locator('tr', { hasText: 'Задание DLS-TSK-01/10/26-207' });
  await expect(addedRow).toBeVisible();
  await expect(host).toContainText('Добавление задания на ходу');

  // Cancel newly added Task #207 circle with reason
  const addedCircleId = await addedRow.getAttribute('data-fin-circle-row');
  await addedRow.locator('[data-fin-action="toggle-circle"]').click();
  const addedDetail = host.locator(`[data-fin-circle-detail="${addedCircleId}"]`);
  // Отмена — отдельный свёрнутый раздел круга.
  await addedDetail.locator(`[data-fin-circle-sec="${addedCircleId}:cancel"] > summary`).click();
  await addedDetail.locator(`[data-fin-cancel-reason="${addedCircleId}"]`).fill('Клиент перенёс визит');
  await addedDetail.locator('[data-fin-action="circle-cancel"]').click();
  await expect(addedRow).toContainText('Отменён');
  await expect(host).toContainText('Отмена круга');

  // Replan to v2
  await host.locator('[data-fin-action="open-panel"][data-fin-panel="replan"]').click();
  const replanPanel = host.locator('[data-fin-trip-panel="replan"]');
  await replanPanel.locator('[name="reason"]').fill('Продление выезда на один день');
  await replanPanel.locator('[data-fin-action="submit-replan"]').click();
  await expect(host).toContainText('Версия плана v2');
  await expect(host).toContainText('Перепланирование');

  // Сводка проверки выезда по-прежнему видна на «План/факте».
  await page.locator('#tpTabEconomy').click();
  await expect(page.locator('#tpReviewSummary')).toBeVisible();
  await page.locator('#tpTabPlan').click();

  // Navigate to Task #202 via circle link (tests onOpenTask SPA wiring and preserves mock state)
  await host.locator('[data-fin-circle-row="circle-58-202"] [data-fin-action="open-task"]').click();
  await expect(page.locator('#orderEditor')).toBeVisible();
  await page.locator('#orderTab-travel').click();
  // Макет v17: круг задания — внутри строки выезда, карточки «Круги в выездах» нет.
  await expect(page.locator('#orderTaskCirclesHost')).toBeHidden();
  const tripRow = page.locator('#orderTravel tr', { hasText: '16.11.2026' }).first();
  await tripRow.locator('[data-related-toggle]').click();
  const taskCircles = page.locator(`#orderTravel [data-related-trip-circle="${fixtureIDs.trip58}"]`);
  await expect(taskCircles).toBeVisible();
  await expect(taskCircles).toContainText('Круг задания');
  await expect(taskCircles).toContainText(/7[\s\u00a0]200/);
  await expect(taskCircles).toContainText('26,79 % км · 77,17 % длит.');

  await assertClean(page, errors);
});

test('engineer views Trip #58 circles and Task #202 travel circles read-only without money', async ({ page }, info) => {
  const errors = await boot(page, info, 'trip/' + fixtureIDs.trip58, { role: 'engineer', finGolden: true });

  await page.locator('#tpTabPlan').click();
  // План кругов и маршрут живёт во вкладке «Задания» и свёрнут — раскрываем его.
  await expect(page.locator('#tpEconomyPane [data-fin-trip-planner]')).toHaveCount(0);
  await page.locator('#tpPlanPane [data-fin-trip-planner] > summary').click();
  const host = page.locator('[data-fin-trip-plan][data-fin-surface]');
  await expect(host).toBeVisible();

  await expect(host).toContainText(/120.*км/);
  await expect(host).toContainText(/77[.,]17/);
  await expect(host).not.toContainText('грн');
  await expect(host.locator('[data-fin-action="confirm-vehicle"]')).toHaveCount(0);
  await expect(host.locator('[data-fin-action="launch-trip"]')).toHaveCount(0);

  await host.locator('[data-fin-circle-row="circle-58-202"] [data-fin-action="toggle-circle"]').click();
  await expect(host.locator('[data-fin-circle-detail="circle-58-202"]')).toBeVisible();
  await expect(host.locator('[data-fin-circle-terms]')).toHaveCount(0);
  await expect(host.locator('[data-fin-action="circle-cancel"]')).toHaveCount(0);
  await expect(host).not.toContainText('грн');

  await host.locator('[data-fin-circle-row="circle-58-202"] [data-fin-action="open-task"]').click();
  await expect(page.locator('#orderEditor')).toBeVisible();
  await page.locator('#orderTab-travel').click();
  const tripRow = page.locator('#orderTravel tr', { hasText: '16.11.2026' }).first();
  await tripRow.locator('[data-related-toggle]').click();
  const taskCircles = page.locator(`#orderTravel [data-related-trip-circle="${fixtureIDs.trip58}"]`);
  await expect(taskCircles).toBeVisible();
  await expect(taskCircles).toContainText('26,79 % км · 77,17 % длит.');
  await expect(taskCircles).not.toContainText('грн');

  await assertClean(page, errors);
});

test('v17: edit a billed circle from its task row and reopen the saved value', async ({page},info)=>{
  const errors=await boot(page,info,'trip/'+fixtureIDs.trip58);
  await page.locator('#tpTabPlan').click();
  const table=page.locator('#tpLinkedOrders');
  await expect(table.getByRole('table',{name:'Задания и круги'})).toBeVisible();
  const toggle=table.locator('[data-related-toggle="задание DLS-TSK-01/10/26-202"]');
  await toggle.click();
  const editor=table.locator('[data-fin-circle-detail="circle-58-202"]');
  await expect(editor).toContainText('Работы в круге');
  const km=editor.locator('input[name="route_km"]');
  await expect(km).toBeEnabled();
  await km.fill('96.25');
  await editor.locator('[data-fin-action="circle-save"]').click();
  await expect(toggle.locator('xpath=ancestor::tr[1]')).toContainText('96,25 км');
  await toggle.click();
  await toggle.click();
  await expect(km).toHaveValue('96.25');
  await expect(editor.locator('[data-fin-circle-terms]')).toContainText('Платёжные условия');
  if(page.viewportSize().width<=760){
    const dims=await editor.evaluate(el=>{
      const parent=el.closest('.related-table-scroll'),box=el.getBoundingClientRect();
      return {left:box.left,right:box.right,overflow:parent.scrollWidth-parent.clientWidth};
    });
    expect(dims.left).toBeGreaterThanOrEqual(0);
    expect(dims.right).toBeLessThanOrEqual(page.viewportSize().width);
    expect(dims.overflow).toBeLessThanOrEqual(1);
  }
  await editor.locator('input[name="route_km"]').evaluate(el=>el.scrollIntoView({block:'center'}));
  await page.screenshot({path:info.outputPath('stage5-circle-inline.png')});
  await editor.locator('[data-fin-action="circle-reset"]').click();
  await expect(km).toHaveValue('90');
  await editor.locator('[data-fin-action="circle-save"]').click();
  await expect(editor.locator('[data-fin-action="circle-reset"]')).toHaveCount(0);
  await expect(toggle.locator('xpath=ancestor::tr[1]')).toContainText('26,79 % по пробегу');
  await expect(toggle.locator('xpath=ancestor::tr[1]')).toContainText('77,17 % по длительности');
  await assertClean(page,errors);
});
