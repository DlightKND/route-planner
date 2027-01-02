import {test,expect} from '@playwright/test';
import {installMockBackend,fixtureIDs} from './mock-backend.mjs';
import {auditApplicationDesign} from './application-design-audit.mjs';
import {openJournalRecord,openJournalStay,showJournalList} from './journal-actions.mjs';

// GPS-запись выезда — одна страница: шапка с решением, «Что попадёт в расчёт»,
// «Разбор по дням» (график или список) рядом с картой и панелью, ниже история,
// данные GPS и комментарии. Проверяем раскладку на всех ширинах и права ролей.

async function open(page,info,{role='admin',journey=true,path=''}={}){
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{
  const u=new URL(r.request().url());
  if(u.hostname.endsWith('tile.openstreetmap.org'))return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#d9d4c6"/></svg>'});
  return u.origin==='http://127.0.0.1:4173'?r.continue():r.abort();
 });
 await page.clock.setFixedTime(new Date('2026-10-05T17:00:00Z'));
 await page.addInitScript(installMockBackend,{role,theme:info.project.metadata.theme,unifiedJournalJourney:journey,preserveRanges:true});
 await page.goto('/#/journal/trip/'+fixtureIDs.trip+path);
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 await openJournalRecord(page);
 return errors;
}
const record=page=>page.locator('[data-journal-trip]');
const phone=page=>page.viewportSize().width<=760;
async function noOverflow(page){
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
 expect(await record(page).evaluate(root=>[...root.querySelectorAll('*')].filter(el=>{
  if(!el.getClientRects().length||el.closest('.leaflet-container'))return false;
  const style=getComputedStyle(el);
  return el.scrollWidth>el.clientWidth+1&&!['auto','scroll','hidden','clip'].includes(style.overflowX)&&style.display!=='inline';
 }).map(el=>el.className).slice(0,5))).toEqual([]);
}

test('GPS record is one page with the decision, calculation, days, map and panel',async({page},info)=>{
 test.setTimeout(90000);
 const errors=await open(page,info);
 const r=record(page);
 await expect(r.locator('.grt h1')).toContainText('GPS-запись DLS-GPS-');
 await expect(r.locator('[data-gr-banner] h2')).toHaveText('Решите 3 стоянки');
 await expect(r.locator('[data-gr-calc]')).toContainText('Что попадёт в расчёт');
 await expect(r.locator('[data-gr-map] .leaflet-tile-loaded').first()).toBeVisible();
 // Прежних вкладок и разметок нет.
 await expect(page.locator('.journal-trip-tabs,.settlement-view,.presence-review-workspace,.journal-trip-route,#gx-editor.gx-mobile')).toHaveCount(0);
 // Разбор открывается списком: стоянки и дорога вместе, по времени.
 await expect(r.locator('[data-gr-view="list"]')).toHaveAttribute('aria-pressed','true');
 await expect(r.locator('.gr-list.is-all')).toBeVisible();
 await expect(r.locator('[data-gr-show="stays"]')).toHaveAttribute('aria-pressed','true');
 await expect(r.locator('[data-gr-show="road"]')).toHaveAttribute('aria-pressed','true');
 await noOverflow(page);
 await auditApplicationDesign(page);
 await page.screenshot({path:info.outputPath('gps-record.png'),fullPage:true});

 // Стоянка: панель справа, на телефоне — лист снизу, закрывается фоном.
 await openJournalStay(page,'journal-stay-3');
 const panel=r.locator('[data-gr-panel]');
 await expect(panel.locator('.gr-panel-head h3')).toHaveText(/Стоянка \d/);
 await expect(panel.locator('[data-gr-form] legend').first()).toHaveText('Куда учесть');
 if(phone(page)){
  await expect(r.locator('[data-gr-scrim]')).toBeVisible();
  const box=await panel.boundingBox();expect(box.y+box.height).toBeLessThanOrEqual(page.viewportSize().height+1);
  await page.screenshot({path:info.outputPath('gps-record-sheet.png')});
  await r.locator('[data-gr-scrim]').click({position:{x:10,y:10}});
  await expect(r.locator('[data-gr-scrim]')).toBeHidden();
 }else{
  await page.screenshot({path:info.outputPath('gps-record-stay.png'),fullPage:true});
  await panel.locator('[data-gr-close]').click();
  await expect(panel.locator('.gr-panel-empty')).toBeVisible();
 }
 // Участок дороги — тоже панель; правка — по кнопке в ней.
 await showJournalList(page,'road');
 await r.locator('[data-gr-row-road] [data-gr-road]').first().click();
 await expect(panel.locator('.gr-panel-head h3')).toHaveText('Участок дороги');
 if(phone(page))await r.locator('[data-gr-panel] [data-gr-close]').click();
 // Меню записи открывается и закрывается Escape; полная карта — окном.
 const menu=r.locator('.grt [data-gr-menu-toggle]');
 await menu.click();
 await expect(r.locator('.grt .gr-menu-list')).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(r.locator('.grt .gr-menu-list')).toBeHidden();
 await expect(menu).toBeFocused();
 await r.locator('[data-gr-map-open]:visible').click();
 const full=page.locator('dialog.grm-dialog');
 await expect(full.locator('.leaflet-container')).toBeVisible();
 await full.locator('[data-grm-close]').click();
 await expect(full).toHaveCount(0);
 // История — по запросу, один раз.
 await r.locator('[data-gr-history-fold] > summary').click();
 await expect(r.locator('[data-gr-history]')).toContainText('Уточнён порядок посещения объектов');
 await noOverflow(page);
 expect(await page.evaluate(()=>window.__visualQA.reads.filter(n=>n==='rpc:trip_workbench_read').length)).toBe(1);
 expect(await page.evaluate(()=>window.__visualQA.blockedWrites)).toEqual([]);
 expect(errors).toEqual([]);
});

test('trip manager decides stays but cannot accept or see money',async({page},info)=>{
 test.skip(info.project.name!=='desktop-1440-light'&&info.project.name!=='mobile-390-light','роль проверяется на двух ширинах');
 const errors=await open(page,info,{role:'logist'});
 const r=record(page);
 await expect(r.locator('[data-gr-banner] h2')).toHaveText('Решите 3 стоянки');
 await expect(r.locator('[data-gr-facts]')).not.toContainText('Расход');
 await expect(r.locator('[data-gr-facts]')).not.toContainText('Приход');
 await openJournalStay(page,'journal-stay-1');
 const form=r.locator('[data-gr-form]');
 await form.locator('[data-gr-target]').first().check();
 await form.locator('[data-gr-save]').click();
 await expect(r.locator('[data-gr-form="journal-stay-1"]')).toHaveCount(0);
 const reads=await page.evaluate(()=>window.__visualQA.reads);
 expect(reads).not.toContain('rpc:fin_trip_accept_preview');
 expect(await page.evaluate(()=>window.__visualQA.stage6.filter(c=>c.name==='fin_stay_decide').length)).toBe(1);
 await expect(r.locator('[data-gr-primary="fin-accept"]')).toHaveCount(0);
 expect(errors).toEqual([]);
});

test('engineer reads the record without decisions',async({page},info)=>{
 test.skip(info.project.name!=='desktop-1440-light'&&info.project.name!=='mobile-390-light','роль проверяется на двух ширинах');
 const errors=await open(page,info,{role:'engineer'});
 const r=record(page);
 await expect(r.locator('[data-gr-banner] h2')).toHaveText('Только просмотр');
 await expect(r.locator('[data-gr-calc]')).toBeHidden();
 await openJournalStay(page,'journal-stay-3');
 await expect(r.locator('[data-gr-panel] .gr-q-title').first()).toHaveText('Что записал GPS');
 await expect(r.locator('[data-gr-form],[data-gr-save]')).toHaveCount(0);
 expect(await page.evaluate(()=>window.__visualQA.blockedWrites)).toEqual([]);
 expect(errors).toEqual([]);
});

test('manual visit and «no work» are actions of the whole record',async({page},info)=>{
 test.skip(info.project.name!=='desktop-1440-light'&&info.project.name!=='mobile-390-dark','действия проверяются на двух ширинах');
 const errors=await open(page,info);
 const r=record(page);
 await r.locator('.grt [data-gr-menu-toggle]').click();
 await expect(r.locator('.grt [data-gr-action="visit"]')).toHaveText('Посещение без GPS');
 await r.locator('.grt [data-gr-action="visit"]').click();
 const visit=page.locator('dialog.gra');
 await expect(visit.getByRole('heading',{name:'Добавить посещение без GPS'})).toBeVisible();
 await expect(visit.locator('[name=job] option').first()).toContainText('Заявка');
 await page.screenshot({path:info.outputPath('gps-record-visit.png')});
 await visit.locator('[data-grv="close"]').first().click();
 await expect(visit).toHaveCount(0);
 expect(await page.evaluate(()=>window.__visualQA.blockedWrites)).toEqual([]);
 expect(errors).toEqual([]);
});

test('a direct road link opens the list of roads',async({page},info)=>{
 test.skip(info.project.name!=='desktop-1440-light','ссылка проверяется на одной ширине');
 const errors=await open(page,info,{path:'/route'});
 const r=record(page);
 await expect(r.locator('[data-gr-view="list"]')).toHaveAttribute('aria-pressed','true');
 await expect(r.locator('[data-gr-show="road"]')).toHaveAttribute('aria-pressed','true');
 await expect(r.locator('[data-gr-show="stays"]')).toHaveAttribute('aria-pressed','false');
 await expect(r.locator('.gr-list.is-roads')).toBeVisible();
 expect(errors).toEqual([]);
});

test('record scrolls on phone, the map preview does not catch the finger, comments attach files with the shared button',async({page},info)=>{
 const errors=await open(page,info);
 const r=record(page);
 // Колонка журнала ограничена высотой экрана: прокручивается сама запись.
 const scroll=await r.evaluate(el=>({oy:getComputedStyle(el).overflowY,more:el.scrollHeight>el.clientHeight+1}));
 if(phone(page))expect(scroll).toEqual({oy:'auto',more:true});
 // На телефоне карта — строка с превью: превью не перехватывает касания, «Открыть» — полная карта.
 const preview=r.locator('.gr-map-card [data-gr-map] .leaflet-container');
 await expect(preview).toHaveCSS('pointer-events',phone(page)?'none':'auto');
 if(phone(page)){
  const box=await r.locator('.gr-map-card [data-gr-map]').boundingBox();
  expect(box.height).toBeLessThanOrEqual(72);
  await expect(r.locator('.gr-map-legend')).toBeHidden();
 }
 // Комментарии записи — общий блок: выбор файлов спрятан под кнопкой со скрепкой.
 const attach=r.locator('[data-gr-activity] .comment-attach');
 await expect(attach).toBeVisible();
 await expect(attach.locator('input[type=file]')).toHaveCSS('opacity','0');
 const size=await attach.boundingBox();expect(size.width).toBeLessThanOrEqual(48);
 // На компьютере выбранная стоянка показывает карту у себя в панели, карточка карты скрыта.
 if(!phone(page)){
  await r.locator('[data-gr-primary="next-issue"]').first().click();
  await expect(r.locator('[data-gr-panel] [data-gr-map] .leaflet-container')).toBeVisible();
  await expect(r.locator('.gr-map-card')).toBeHidden();
  await r.locator('[data-gr-panel] [data-gr-close]').click();
  await expect(r.locator('.gr-map-card [data-gr-map] .leaflet-container')).toBeVisible();
 }
 expect(errors).toEqual([]);
});

test('record keeps page margins; history and GPS data sit under the review, comments in the right column',async({page},info)=>{
 const errors=await open(page,info);
 const r=record(page);
 // Поля страницы — как у журнала: 24 px на компьютере, 16 px на телефоне.
 expect(await r.evaluate(el=>parseFloat(getComputedStyle(el).paddingLeft))).toBe(phone(page)?16:24);
 const box=name=>r.locator(name).boundingBox();
 const days=await box('.gr-days-card'),history=await box('[data-gr-history-fold]'),map=await box('.gr-map-card'),comments=await box('[data-gr-activity]');
 expect(history.y).toBeGreaterThan(days.y+days.height-1);
 if(info.project.name.startsWith('desktop-1440')){
  // Две колонки: слева разбор, история и данные GPS; справа карта, панель и комментарии.
  expect(Math.abs(history.x-days.x)).toBeLessThanOrEqual(1);
  expect(comments.x).toBeGreaterThan(days.x+days.width);
  expect(Math.abs(comments.x-map.x)).toBeLessThanOrEqual(1);
  expect(comments.y).toBeGreaterThan(map.y+map.height-1);
 }else{
  // Одна колонка: карта — над разбором, комментарии — последними.
  expect(map.y).toBeLessThan(days.y);
  expect(comments.y).toBeGreaterThan(history.y);
 }
 expect(errors).toEqual([]);
});

test('photos attached to a comment show in the feed and open in the app',async({page},info)=>{
 test.skip(!['desktop-1440-light','mobile-390-dark'].includes(info.project.name),'превью проверяются на двух ширинах');
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{const u=new URL(r.request().url());return u.origin==='http://127.0.0.1:4173'?r.continue():r.abort();});
 await page.clock.setFixedTime(new Date('2026-10-05T17:00:00Z'));
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,unifiedJournalJourney:true,preserveRanges:true,commentPhotos:true});
 await page.goto('/#/journal/trip/'+fixtureIDs.trip);
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 await openJournalRecord(page);
 const feed=record(page).locator('[data-gr-activity]');
 const thumbs=feed.locator('.activity-images .activity-thumb');
 await expect(thumbs).toHaveCount(2);
 await expect(thumbs.first().locator('img')).toHaveAttribute('src',/^data:image/);
 // Не снимок — ссылкой, как раньше.
 await expect(feed.locator('.activity-files a')).toHaveText('акт.pdf');
 await thumbs.first().scrollIntoViewIfNeeded();
 await thumbs.first().click();
 const viewer=page.locator('#activityViewer');
 await expect(viewer).toBeVisible();
 await expect(viewer.locator('.activity-viewer-name')).toHaveText('щиток.jpg');
 await expect(viewer.locator('.activity-viewer-n')).toHaveText('1 из 2');
 await viewer.locator('[data-viewer-step="1"]').click();
 await expect(viewer.locator('.activity-viewer-name')).toHaveText('табличка.png');
 await page.screenshot({path:info.outputPath('gps-comment-photo.png')});
 await page.keyboard.press('Escape');
 await expect(viewer).toBeHidden();
 expect(errors).toEqual([]);
});
