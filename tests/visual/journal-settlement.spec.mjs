import {test,expect} from '@playwright/test';
import {installMockBackend,fixtureIDs} from './mock-backend.mjs';
import {auditApplicationDesign} from './application-design-audit.mjs';

test('GPS record review page passes DLIGHT DS audit, keeps the decision layout, aligns Разбор трека 50/50 and supports seamless return',async({page},info)=>{
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{
  const u=new URL(r.request().url());
  if(u.hostname.endsWith('tile.openstreetmap.org')){
   return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#e6e2d6"/></svg>'});
  }
  return u.origin==='http://127.0.0.1:4173'?r.continue():r.abort();
 });
 await page.clock.setFixedTime(new Date('2026-10-05T17:00:00Z'));
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,unifiedJournalJourney:true,preserveRanges:true});
 await page.goto('/#/journal/trip/'+fixtureIDs.trip);
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 await page.evaluate(()=>document.fonts.ready);

 // 1. One review page: no section tabs, data folded at the bottom
 await expect(page.locator('.journal-trip-settlement')).toBeVisible();
 await expect(page.locator('[data-journal-pane]')).toHaveCount(0);
 await expect(page.locator('.journal-gps-data > summary')).toContainText('Данные GPS');
 await expect(page.locator('.journal-gps-activity')).toBeVisible();

 // Never renders «В пути» classification button
 await expect(page.locator('.journal-trip-settlement')).not.toContainText('В пути');

 // 2. DLIGHT DS 0.7 audit + zero horizontal overflow
 await auditApplicationDesign(page);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width+1);

 // 3. Desktop (>=1101px): «Разбор по дням» слева, карта и панель стоянки — правая
 // колонка до 400 px с общим верхним краем; страница записи прокручивается.
 if(page.viewportSize().width>=1101){
  const boxes=await page.evaluate(()=>{
   const left=document.querySelector('.gr-days-card').getBoundingClientRect();
   const right=document.querySelector('.gr-side').getBoundingClientRect();
   const host=document.querySelector('.journal-trip-settlement');
   const before=host.scrollTop;
   host.scrollTop=600;
   const after=host.scrollTop;
   host.scrollTop=0;
   return {lw:left.width,rw:right.width,lt:left.top,rt:right.top,sh:host.scrollHeight,ch:host.clientHeight,before,after};
  });
  expect(boxes.rw).toBeLessThanOrEqual(401);
  expect(boxes.lw).toBeGreaterThan(boxes.rw);
  expect(Math.abs(boxes.lt-boxes.rt)).toBeLessThanOrEqual(2);
  if(boxes.sh>boxes.ch+8){
   expect(boxes.after,'Desktop Сверка must scroll vertically').toBeGreaterThan(boxes.before);
  }
 }
 // Шапка решения и расчёт — над разбором; на телефоне главная кнопка — внизу.
 await expect(page.locator('.gr-head')).toBeVisible();
 await expect(page.locator('[data-gr-calc] [data-settlement-metrics]')).toContainText('Пробег');
 await expect(page.locator('[data-settlement-primary="next-issue"]:visible')).toHaveCount(1);

 // 4. The summary counts decided stays and offers the next one
 await expect(page.locator('[data-settlement-banner]')).toContainText('Разобрано');
 await expect(page.locator('[data-settlement-allocation]')).toBeHidden();

 // 5. Editing stays in the review. Advanced visit tools still have a contextual return.
 await page.locator('[data-settlement-primary="next-issue"]:visible').click();
 await page.locator('[data-fin-stay] .fin-stay-menu > summary').click();
 await page.locator('[data-fin-stay] [data-settlement-dissect-stop]').click();
 await expect(page.locator('#gx-editor')).toBeVisible();
 await auditApplicationDesign(page);
 await expect(page.locator('[data-journal-return-bar]')).toBeHidden();
 await page.locator('[data-gx="cancel"]').click();
 // На телефоне решение по стоянке — лист снизу; закрываем его, чтобы вернуться к записи.
 if(await page.locator('[data-gr-scrim]').isVisible())await page.locator('[data-gr-panel] [data-gr-close]').click();
 await page.locator('[data-settlement-track-tools] > summary').click();
 const scroll=()=>page.evaluate(()=>['.gps-journal-detail','.journal-trip-settlement','[data-settlement-scroll]'].map(q=>document.querySelector(q).scrollTop));
 await page.evaluate(()=>{
  document.querySelector('.gps-journal-detail').scrollTop=900;
  document.querySelector('[data-settlement-scroll]').scrollTop=450;
 });
 const before=await scroll();
 expect(Math.max(...before)).toBeGreaterThan(0);
 await page.locator('[data-settlement-dissect="stops"]').evaluate(b=>b.click());
 await expect(page.locator('[data-journal-return-bar]')).toBeVisible();
 await expect(page.locator('.journal-gps-activity')).toBeVisible();
 // Also switch to Стоянки inside Разбор трека to verify non-overlapping 50/50 grid
 const stopsModeBtn=page.locator('[data-journal-mode="stops"]');
 if(await stopsModeBtn.isVisible()&&await stopsModeBtn.getAttribute('aria-pressed')!=='true'){
  await stopsModeBtn.click();
 }
 if(page.viewportSize().width>=1101&&await page.locator('.journal-trip-stops').isVisible()){
  const geom=await page.evaluate(()=>{
   const bar=document.querySelector('[data-journal-return-bar]').getBoundingClientRect();
   const stops=document.querySelector('.journal-trip-stops').getBoundingClientRect();
   const map=document.querySelector('.journal-trip-overview').getBoundingClientRect();
   return {barBottom:bar.bottom,stopsTop:stops.top,mapTop:map.top,stopsW:stops.width,mapW:map.width};
  });
  expect(geom.stopsTop,'Return bar must not overlap stop list').toBeGreaterThanOrEqual(geom.barBottom-2);
  expect(geom.mapTop,'Return bar must not overlap map card').toBeGreaterThanOrEqual(geom.barBottom-2);
  expect(Math.abs(geom.stopsW-geom.mapW),'Разбор трека columns stay 50/50').toBeLessThanOrEqual(4);
 }
 await auditApplicationDesign(page);

 // 6. Return to Сверка hides return bar cleanly
 await page.locator('[data-journal-return-btn]').click();
 await expect(page.locator('.journal-trip-settlement')).toBeVisible();
 await expect(page.locator('[data-journal-return-bar]')).toBeHidden();

 await expect.poll(async()=>Math.max(...(await scroll()).map((v,i)=>Math.abs(v-before[i])))).toBeLessThanOrEqual(4);
 expect(errors).toEqual([]);
 expect(await page.evaluate(()=>window.__visualQA.blockedWrites)).toEqual([]);
});
