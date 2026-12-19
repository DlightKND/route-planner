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

test('Demo Task #202 estimate displays golden numbers, handles crew/norm/material mutations, mode toggle, and strips', async ({ page }, info) => {
  const errors = await boot(page, info, 'order/' + fixtureIDs.task202, { role: 'admin', finGolden: true });

  await expect(page.locator('#orderEditor')).toContainText('Анна Смирнова');
  await expect(page.locator('#orderEditor')).toContainText('Иван Коваленко');
  await expect(page.locator('#orderOverviewState')).toContainText('Текущая ситуация');

  await page.locator('#orderTab-scope').click();
  const host = page.locator('#orderTaskEstimateHost[data-fin-surface]');
  await expect(host).toBeVisible();

  await expect(host.locator('[data-fin-metric="duration"]')).toContainText('9');
  await expect(host.locator('[data-fin-metric="duration"]')).toContainText('нормо-ч');
  await expect(host).toContainText('Иван Коваленко');
  await expect(host.locator('[data-fin-metric="man-hours"]')).toContainText('15');
  await expect(host.locator('[data-fin-metric="man-hours"]')).toContainText('чел·ч');
  // Макет v17: сводка сметы одной строкой — без плитки «Плановый приход работ».
  await expect(host.locator('[data-fin-metric="work-revenue"]')).toHaveCount(0);
  await expect(host.locator('[data-fin-metric="materials"]')).toContainText('2 поз.');
  await expect(host.locator('[data-fin-metric="materials"]')).toContainText(/3[\s\u00a0]200/);

  // Expand seal work -> remove second engineer -> understaffed -> raise norm -> reset norm -> restore crew
  await host.locator('[data-fin-work-toggle="w-202-seal"]').click();
  const sealDetail = host.locator('[data-fin-work-detail="w-202-seal"]');
  await expect(sealDetail).toBeVisible();

  const crewChecks = sealDetail.locator('[data-fin-crew-check="w-202-seal"]');
  await expect(crewChecks).toHaveCount(2);
  await crewChecks.nth(1).uncheck();
  await expect(sealDetail.locator('[data-fin-work-dirty]')).toContainText('команда');
  await sealDetail.locator('[data-fin-action="work-save"]').click();

  await expect(sealDetail).toContainText('Недостаточно исполнителей');
  await expect(sealDetail.locator('[data-fin-action="raise-norm"]')).toBeVisible();

  await sealDetail.locator('[data-fin-action="raise-norm"]').click();
  await expect(host).toContainText('Изменено вручную');
  await expect(sealDetail.locator('[data-fin-action="reset-norm"]')).toBeVisible();
  await expect(host.locator('[data-fin-metric="duration"]')).toContainText('12');

  await sealDetail.locator('[data-fin-action="reset-norm"]').click();
  await expect(sealDetail).toContainText('Недостаточно исполнителей');
  await expect(host.locator('[data-fin-metric="duration"]')).toContainText('6');

  await sealDetail.locator('[data-fin-crew-check="w-202-seal"]').nth(1).check();
  await sealDetail.locator('[data-fin-action="work-save"]').click();
  await expect(host.locator('[data-fin-metric="duration"]')).toContainText('9');

  // Add material from stock catalog & remove it
  await sealDetail.locator('[data-fin-action="mat-new"]').click();
  const matForm = sealDetail.locator('[data-fin-material-editor="w-202-seal"]');
  await expect(matForm).toBeVisible();
  await matForm.locator('[data-fin-mat-stock="w-202-seal"]').selectOption('stock-a');
  await expect(matForm.locator('[name="title"]')).toHaveValue('Уплотнение насоса');
  await matForm.locator('[name="qty_plan"]').fill('2');
  await matForm.locator('[data-fin-action="mat-save"]').click();

  await expect(host.locator('[data-fin-metric="materials"]')).toContainText('3 поз.');
  const addedRow = sealDetail.locator('tr, li, .fin-mat-row', { hasText: 'Уплотнение насоса' });
  await addedRow.locator('[data-fin-action="mat-remove"]').click();
  await expect(host.locator('[data-fin-metric="materials"]')).toContainText('2 поз.');

  // Toggle to the fact screen (stage 7) & back. The demo task has no accepted trip yet.
  await host.locator('[data-fin-mode="actual"]').click();
  await expect(host.locator('[data-task-fact-host]')).toBeVisible();
  await expect(host.locator('[data-fact-close-panel]')).toBeVisible();
  await host.locator('[data-fin-mode="estimate"]').click();
  await expect(host.locator('[data-fin-metric="duration"]')).toContainText('9');

  // Verify situation strips on scope, travel, and plan-fact panes
  await expect(page.locator('#orderPane-scope [data-fin-situation-strip]')).toHaveCount(1);
  await expect(page.locator('#orderPane-travel [data-fin-situation-strip]')).toHaveCount(1);
  await expect(page.locator('#orderPane-plan-fact [data-fin-situation-strip]')).toHaveCount(1);

  await assertClean(page, errors);
});

test('engineer sees Task #202 works, crew, norms, and materials read-only with money masked', async ({ page }, info) => {
  const errors = await boot(page, info, 'order/' + fixtureIDs.task202, { role: 'engineer', finGolden: true });

  const overview = page.locator('#orderPane-overview');
  await expect(overview.locator('.lf-links')).toBeVisible();
  await expect(overview.getByRole('heading', { name: 'Выполнение', exact: true })).toBeVisible();
  await expect(overview).not.toContainText('грн');
  await expect(overview.locator('.lf-values, .lf-rates, [data-price], [data-versions]')).toHaveCount(0);
  await expect(page.locator('[data-fin-terms], [data-fin-action="terms-edit"]')).toHaveCount(0);

  await page.locator('#orderTab-scope').click();
  const host = page.locator('#orderTaskEstimateHost[data-fin-surface]');
  await expect(host).toBeVisible();

  await expect(host).toContainText('Замена уплотнения');
  await expect(host).toContainText('Испытание под давлением');
  await expect(host).toContainText('Анна Смирнова');
  await expect(host).toContainText('Иван Коваленко');
  await expect(host.locator('[data-fin-metric="duration"]')).toContainText('9');
  await expect(host).toContainText('нормо-ч');

  await host.locator('[data-fin-work-toggle="w-202-seal"]').click();
  await expect(host).toContainText('Кольцо уплотнительное');

  await expect(host).not.toContainText('грн');
  await expect(host.locator('[data-fin-work-terms]')).toHaveCount(0);

  for (const action of ['open-add-catalog', 'open-add-manual', 'work-save', 'mat-new', 'work-remove']) {
    await expect(host.locator(`[data-fin-action="${action}"]`)).toHaveCount(0);
  }

  await assertClean(page, errors);
});
