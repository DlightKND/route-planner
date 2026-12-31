import {test,expect} from '@playwright/test';
import {installMockBackend,fixtureIDs} from './mock-backend.mjs';
import {auditApplicationDesign} from './application-design-audit.mjs';

// Этап 8: очередь перепроверки в Диспетчере — порядок «выезд → задания → заявка»,
// старые и новые цифры с разницей, ручное снятие флага проверки данных,
// бейдж «На перепроверке» на карточке выезда.
test('stage 8: review queue lists legacy items in order and resolves data checks',async({page},info)=>{
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{
  const u=new URL(r.request().url());
  if(u.hostname.endsWith('tile.openstreetmap.org'))return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>'});
  return u.origin==='http://127.0.0.1:4173'?r.continue():r.abort();
 });
 await page.clock.setFixedTime(new Date('2026-10-05T17:00:00Z'));
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,reviewQueueJourney:true,preserveRanges:true});
 await page.goto('/#/planner/queue');
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 // Очередь — вкладка Диспетчера по шаблону раздела: шапка с итогом, быстрые фильтры, таблица.
 await expect(page.locator('.dp-tab[data-sub="queue"]')).toHaveAttribute('aria-current','page');
 await expect(page.locator('.dp-tab[data-sub="service"]')).toBeVisible();
 const queue=page.locator('#plQueue'),rows=queue.locator('tr[data-review-kind]');
 await expect(queue.locator('[data-dp-summary]')).toHaveText('3 записи закрыты по старым правилам');
 await queue.locator('[data-dp-chip="trip"]').click();
 await expect(rows).toHaveCount(1);await expect(rows.first()).toHaveAttribute('data-review-kind','trip');
 await expect(queue.locator('[data-dp-chip="trip"]')).toHaveAttribute('aria-pressed','true');
 await queue.locator('[data-dp-chip="all"]').click();
 await expect(rows).toHaveCount(3);
 expect(await rows.evaluateAll(list=>list.map(r=>r.dataset.reviewKind))).toEqual(['trip','task','job']);

 const trip=queue.locator('tr[data-review-kind="trip"]');
 await expect(trip).toContainText('Не решено стоянок: 1');
 await expect(trip).toContainText(/Выручка \+/);
 await expect(trip.locator('[data-review-resolve]')).toHaveCount(0);
 await expect(queue.locator('tr[data-review-kind="job"]')).toContainText('Закрыто заданий: 0 из 2');
 await expect(queue.locator('tr[data-review-kind="job"] [data-review-resolve]')).toHaveCount(0);
 await auditApplicationDesign(page);
 // Capturing a node taller than the viewport can resize the page and
 // capture a transient loading layer. Verify that the action is unobstructed
 // without accepting a trip, then capture the viewport as seen by the user.
 await page.evaluate(()=>document.fonts.ready);
 const accept=trip.locator('[data-review-accept]');
 await accept.click({trial:true});
 await expect(accept).toBeInViewport();
 await page.screenshot({path:info.outputPath('stage8-queue.png')});

 await queue.locator('tr[data-review-kind="task"] [data-review-resolve]').click();
 await expect(queue.locator('tr[data-review-kind="task"]')).toHaveCount(0);
 await expect(queue.locator('[data-dp-summary]')).toContainText('проверено 1 из 3');

 // «На перепроверке» — под статусом выезда в списке Диспетчера.
 await page.locator('.dp-tab[data-sub="trips"]').click();
 await expect(page.locator('#plTrips .dp-note').filter({hasText:'на перепроверке'}).first()).toBeVisible();
 await page.locator('.dp-tab[data-sub="queue"]').click();
 await trip.locator('[data-review-open]').click();
 await expect(page.locator('#tripTitle')).toBeVisible();
 await expect(page.locator('#finReviewBadge-trip')).toHaveText('На перепроверке');
 expect(errors).toEqual([]);
});
