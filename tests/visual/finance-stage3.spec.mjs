import { test, expect } from '@playwright/test';
import { installMockBackend, fixtureIDs } from './mock-backend.mjs';

async function boot(page, info, route, { role = 'admin' } = {}) {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', r => new URL(r.request().url()).origin === 'http://127.0.0.1:4173' ? r.continue() : r.abort());
  await page.clock.install({ time: new Date('2026-10-05T10:00Z') });
  await page.addInitScript(installMockBackend, { role, theme: info.project.metadata.theme });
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

test('work catalog displays чел·ч / регламент / норма and saves via fin_catalog_save', async ({ page }, info) => {
  const errors = await boot(page, info, 'catalog/works');
  const list = page.locator('#catList');
  await expect(list).toContainText('Объём, чел·ч');
  await expect(list).toContainText('По регламенту, чел.');
  await expect(list).toContainText('Длительность, н/ч');
  await expect(list).toContainText('Диагностика гидросистемы');

  const narrow = page.viewportSize().width <= 900;
  const tools = list.locator('[data-catalog-columns]');
  if (narrow) {
    await expect(list.locator('thead')).toBeHidden();
    await tools.click();
    await expect(tools).toHaveAttribute('aria-expanded', 'true');
  } else {
    await expect(tools).toBeHidden();
  }
  const sort = list.locator('[data-column="norm_hours"]');
  await sort.click();
  await page.locator('.catalog-column-popup [data-sort="asc"]').click();
  await expect(list.locator('th[aria-sort="ascending"] [data-column="norm_hours"]')).toBeVisible();
  if (narrow) await tools.click();
  await list.locator('[data-catalog-reset]:visible').first().click();
  const actions=list.locator('.catalog-record .catalog-row-actions').first();
  await actions.locator('summary').click();
  await expect(actions.locator('[data-cwedit]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(actions.locator('[data-cwedit]')).toBeHidden();

  await page.locator('#catAdd').click();
  await expect(page.locator('#catOverlay.on')).toBeVisible();
  await page.locator('#cwName').fill('Ремонт редуктора');
  await page.locator('#cwLaborHours').fill('12');
  await page.locator('#cwCrewSize').fill('2');
  await expect(page.locator('#cwNormPreview')).toHaveValue('6 н/ч');
  await page.locator('#cwSave').click();

  await expect(page.locator('#catOverlay.on')).toHaveCount(0);
  const row = list.locator('tr', { hasText: 'Ремонт редуктора' });
  await expect(row).toBeVisible();
  await expect(row).toContainText('12');
  await expect(row).toContainText('2');
  await expect(row).toContainText('6');

  const reads = await page.evaluate(() => window.__visualQA.reads);
  expect(reads).toContain('rpc:fin_catalog_list');
  expect(reads).toContain('rpc:fin_catalog_save');
  await assertClean(page, errors);
});

test('catalog tariffs mount cost rates and profiles under data-fin-surface, validates dates, and saves profile', async ({ page }, info) => {
  const errors = await boot(page, info, 'catalog/tariffs');
  const crCard = page.locator('#finCostRatesCard[data-fin-surface]');
  const tpList = page.locator('#tpList[data-fin-surface]');
  await expect(crCard).toBeVisible();
  await expect(tpList).toBeVisible();
  await expect(page.locator('#csKm')).toHaveCount(0);

  await expect(crCard.locator('.fin-cr-current')).toContainText('01.01.2026');
  await expect(crCard.locator('.fin-cr-history summary')).toContainText('1');

  await page.locator('#finCrDate').fill('2026-11-01');
  await page.locator('#finCrKm').fill('14.5');
  await page.locator('#finCrSave').click();

  await expect(crCard.locator('.fin-status-text')).toContainText('Ставка добавлена');
  await expect(crCard.locator('.fin-cr-history summary')).toContainText('2');
  await crCard.locator('.fin-cr-history summary').click();
  await expect(crCard.locator('.fin-cr-history')).toContainText('01.11.2026');

  await page.locator('#finCrDate').fill('2026-11-01');
  await page.locator('#finCrSave').click();
  const dateErr = crCard.locator('[data-fin-error="valid_from"]');
  await expect(dateErr).toBeVisible();
  await expect(dateErr).toContainText('Дата действия должна быть позже');

  await page.locator('#profCreate').click();
  await expect(page.locator('#profOverlay.on')).toBeVisible();
  await page.locator('#tpfName').fill('Партнёр VIP');
  await page.locator('#tpfPaidRate').fill('1600');
  await page.locator('#tpfKmRate').fill('18');
  await page.locator('#tpfSave').click();

  await expect(page.locator('#profOverlay.on')).toHaveCount(0);
  await expect(tpList).toContainText('Партнёр VIP');
  await expect(tpList).toContainText(/1\s*600/);

  await assertClean(page, errors);
});

test('request payment terms inherit into linked task with override and reset', async ({ page }, info) => {
  const errors = await boot(page, info, 'job/' + fixtureIDs.job);
  const jobTerms = page.locator('dialog[open] [data-fin-terms^="job:"]');
  const editJob = page.locator('#jobOverviewPane [data-price]');
  await expect(editJob).toBeVisible();
  await expect(page.locator('[data-fin-terms]')).toHaveCount(0);
  await editJob.click();
  await expect(jobTerms.locator('[data-fin-terms-line]')).toContainText('грн/чел·ч');
  await expect(jobTerms.locator('[data-fin-terms-line]')).toContainText('Наследуются заданиями');
  await expect(jobTerms.locator('[data-fin-field="warranty"]')).toBeVisible();
  await expect(jobTerms).toContainText('Платные работы');
  await expect(jobTerms).toContainText('Клиент');
  await expect(jobTerms).toContainText('По умолчанию');

  await jobTerms.locator('[data-fin-field="warranty"]').selectOption('true');
  await jobTerms.locator('[data-fin-action="terms-save"]').click();
  const confirm=page.locator('dialog.linked-modal[open]');
  await expect(confirm.locator('[value=planned]')).toBeChecked();
  await confirm.getByRole('button',{name:'Применить тариф'}).click();
  await expect(page.locator('dialog.entity-panel-dialog[open]')).toHaveCount(0);
  await expect(page.locator('#jobOverviewPane .lf-rates')).toContainText('Гарантийный отдел');
  await editJob.click();
  await expect(jobTerms.locator('[data-fin-field="warranty"]')).toHaveValue('true');
  await expect(jobTerms).toContainText('Гарантийные работы');
  await expect(jobTerms).toContainText('Гарантийный отдел');
  await expect(jobTerms).toContainText('Задано в заявке');
  await jobTerms.locator('[data-fin-action="terms-cancel"]').click();
  await expect(page.locator('[data-fin-terms]')).toHaveCount(0);

  // Navigate inside the existing SPA session so mock backend state persists across request -> task.
  await page.evaluate(orderId => {
    window.location.hash = '#/order/' + orderId;
  }, fixtureIDs.order);

  const taskTerms = page.locator('dialog[open] [data-fin-terms^="task:"]');
  await page.locator('#orderPane-overview [data-price]').click();
  await expect(taskTerms.locator('[data-fin-terms-line]')).toBeVisible();
  await expect(taskTerms).toContainText('Гарантийные работы');
  await expect(taskTerms).toContainText('Гарантийный отдел');
  await expect(taskTerms).toContainText('Из заявки DLS-REQ-01/10/26-101');
  await expect(taskTerms.locator('[data-fin-action="terms-reset"]')).toHaveCount(0);
  await expect(page.locator('#orderSaveState')).toHaveText('Сохранено');

  await taskTerms.locator('[data-fin-field="warranty"]').selectOption('false');
  await expect(page.locator('#orderSaveState')).toHaveText('Сохранено');
  await taskTerms.locator('[data-fin-action="terms-save"]').click();
  await expect(page.locator('dialog.entity-panel-dialog[open]')).toHaveCount(0);

  await page.locator('#orderPane-overview [data-price]').click();
  await expect(taskTerms).toContainText('Платные работы');
  await expect(taskTerms).toContainText('Свои условия');
  const resetBtn = taskTerms.locator('[data-fin-action="terms-reset"]');
  await expect(resetBtn).toBeVisible();
  await expect(resetBtn).toContainText('Вернуть условия заявки');

  await resetBtn.click();
  await expect(page.locator('dialog.entity-panel-dialog[open]')).toHaveCount(0);
  await page.locator('#orderPane-overview [data-price]').click();
  await expect(taskTerms.locator('[data-fin-field="warranty"]')).toHaveValue('');
  await expect(taskTerms).toContainText('Гарантийные работы');
  await expect(taskTerms).toContainText('Из заявки DLS-REQ-01/10/26-101');
  await expect(taskTerms.locator('[data-fin-action="terms-reset"]')).toHaveCount(0);
  await taskTerms.locator('[data-fin-action="terms-cancel"]').click();
  await expect(page.locator('[data-fin-terms]')).toHaveCount(0);

  await assertClean(page, errors);
});
