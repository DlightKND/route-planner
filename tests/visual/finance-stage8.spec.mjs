import {test,expect} from '@playwright/test';
import {installMockBackend,fixtureIDs} from './mock-backend.mjs';
import {auditApplicationDesign} from './application-design-audit.mjs';

// Этап 8: очередь перепроверки на дашборде — порядок «выезд → задания → заявка»,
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
 await page.goto('/#/dash');
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 const stats=page.locator('#dashSeg [data-dv="cards"]');
 if(await stats.isVisible()&&await stats.getAttribute('aria-pressed')!=='true')await stats.click();

 // В статистике — только сводка; сама очередь — отдельная страница Диспетчера.
 const summary=page.locator('[data-fin-review-summary]');
 await expect(summary).toContainText('На перепроверке 3 из 3');
 await summary.locator('[data-review-open-queue]').click();
 await expect(page).toHaveURL(/#\/planner\/queue$/);
 await expect(page.locator('#plQueue .subtab[data-sub="queue"]')).toHaveAttribute('aria-pressed','true');
 await expect(page.locator('#plQueue [data-sub="service"]')).toBeVisible();
 const queue=page.locator('#queueHost [data-fin-review]');
 await expect(queue).toBeVisible();
 await expect(queue).toContainText('Осталось 3 из 3');
 await queue.locator('[data-review-filter="trip"]').click();
 await expect(queue.locator('[data-review-section]')).toHaveCount(1);
 await expect(queue.locator('[data-review-filter="trip"]')).toHaveAttribute('aria-pressed','true');
 await queue.locator('[data-review-filter="all"]').click();
 const sections=queue.locator('[data-review-section]');
 await expect(sections).toHaveCount(3);
 expect(await sections.evaluateAll(list=>list.map(s=>s.dataset.reviewSection))).toEqual(['trip','task','job']);

 const trip=queue.locator('[data-review-kind="trip"]');
 await expect(trip).toContainText('Не решено стоянок: 1');
 await expect(trip.locator('.fin-review-diff.is-up').first()).toBeVisible();
 await expect(trip.locator('[data-review-resolve]')).toHaveCount(0);
 await expect(queue.locator('[data-review-kind="job"]')).toContainText('Закрыто заданий: 0 из 2');
 await expect(queue.locator('[data-review-kind="job"] [data-review-resolve]')).toHaveCount(0);
 await auditApplicationDesign(page);
 // Capturing a node taller than the viewport can resize the dashboard and
 // capture a transient loading layer. Verify that the action is unobstructed
 // without accepting a trip, then capture the viewport as seen by the user.
 await page.evaluate(()=>document.fonts.ready);
 const accept=trip.locator('[data-review-accept]');
 await accept.click({trial:true});
 await expect(accept).toBeInViewport();
 await page.screenshot({path:info.outputPath('stage8-queue.png')});

 await queue.locator('[data-review-kind="task"] [data-review-resolve]').click();
 await expect(queue.locator('[data-review-kind="task"]')).toHaveCount(0);
 await expect(queue).toContainText('Осталось 2 из 3');

 // Бейдж «На перепроверке» в списке выездов Диспетчера.
 await page.locator('#plQueue .subtab[data-sub="trips"]').click();
 await expect(page.locator('#plTrips .fin-review-badge').first()).toBeVisible();
 await page.locator('#plTrips .subtab[data-sub="queue"]').click();
 await trip.getByRole('link',{name:'Открыть'}).click();
 await expect(page.locator('#tripTitle')).toBeVisible();
 await expect(page.locator('#finReviewBadge-trip')).toHaveText('На перепроверке');
 expect(errors).toEqual([]);
});
