import {test,expect} from '@playwright/test';
import {installMockBackend,fixtureIDs} from './mock-backend.mjs';
import {auditApplicationDesign} from './application-design-audit.mjs';

// GPS-запись — одна страница: «Разбор по дням» графиком (на телефоне — списком),
// решения и правка дороги — в панели справа (на телефоне — лист снизу).
async function showList(scope){
 const toggle=scope.locator('[data-gr-view="list"]');
 await expect(toggle).toBeVisible();
 if(await toggle.getAttribute('aria-pressed')!=='true')await toggle.click();
 await expect(toggle).toHaveAttribute('aria-pressed','true');
}
// Вид «Список», включена только пилюля «Дорога»: участки дороги таблицей.
async function showOnly(scope,kind){
 await showList(scope);
 for(const k of ['stays','road']){
  const pill=scope.locator(`[data-gr-show="${k}"]`);
  if((await pill.getAttribute('aria-pressed')==='true')!==(k===kind))await pill.click();
 }
}
async function showRoads(scope){await showOnly(scope,'road');}
const roadRows=scope=>scope.locator('[data-gr-row-road]');
const stayRow=(scope,id)=>scope.locator(`[data-gr-row-stay="${id}"] [data-gr-stay]`);
async function showStays(scope){await showOnly(scope,'stays');}
// Выбор задания в форме стоянки — радиокнопка «Куда учесть».
const chooseTask=(panel,value)=>panel.locator(`[data-gr-target][value="${value}"]`).check();
const firstTaskOf=panel=>panel.locator('[data-gr-target]').first().getAttribute('value');
// Участок дороги сначала открывается панелью, правка — по кнопке в ней.
async function editRoad(page,row){
 await row.click();
 await page.locator('[data-gr-panel] [data-gr-edit-road]').click();
}
// На телефоне панель — лист поверх записи: после правки его закрывают сами.
async function closeSheet(page){
 if(await page.locator('[data-gr-scrim]').isVisible())await page.locator('[data-gr-panel] [data-gr-close]').click();
 await expect(page.locator('[data-gr-scrim]')).toBeHidden();
}

// Этап 6 (доведение): GPS-запись — одна страница сверки по макету v17.
// Нет вкладок «Сверка / Разбор трека / Данные»; разбор трека — из «Действий с треком» и меню стоянки,
// данные — сворачиваемый блок; решение по стоянке сохраняется сразу.
test('stage 6b: GPS record is one review page with per-stay decisions',async({page},info)=>{
 test.setTimeout(90000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{const u=new URL(r.request().url());if(u.hostname.endsWith('tile.openstreetmap.org'))return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>'});return u.origin==='http://127.0.0.1:4173'?r.continue():r.abort();});
 await page.clock.setFixedTime(new Date('2026-10-05T17:00:00Z'));
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,unifiedJournalJourney:true});
 await page.goto('/#/journal/trip/'+fixtureIDs.trip);
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 const record=page.locator('[data-journal-trip]');
 const banner=record.locator('[data-gr-banner]');
 await expect(banner).toContainText('Разобрано 2 из 5');
 await expect(record.locator('[data-gr-calc]')).toContainText('Что попадёт в расчёт');
 // Нет вкладок «Сверка / Разбор трека» и отдельного окна «Данные».
 await expect(page.locator('[data-journal-pane],.journal-trip-tabs,.settlement-view,.presence-review-workspace')).toHaveCount(0);
 await expect(record.locator('.grt')).toContainText('Выезд DLS-TRP-');
 await showRoads(record);
 await expect(roadRows(record).first()).toBeVisible();
 await expect(record.locator('[data-gr-form]')).toHaveCount(0);

 await record.locator('[data-gr-primary="next-issue"]:visible').click();
 const panel=record.locator('[data-gr-form]');
 await expect(panel).toHaveAttribute('data-gr-form','journal-stay-1');
 const map=await record.locator('[data-gr-map]').elementHandle();
 const heading=await record.locator('.grt').elementHandle();
 const firstTask=await firstTaskOf(panel);
 // Стоянки 1 и 2 подтверждены по старой модели без задания: выбираем задание.
 for(const id of ['journal-stay-1','journal-stay-2']){
  await expect(panel).toHaveAttribute('data-gr-form',id);
  await chooseTask(panel,firstTask);
  await panel.locator('[data-gr-save]').click();
 }
 // Стоянка 3 с достройкой: без решения по достройке сохранить нельзя.
 await expect(panel).toHaveAttribute('data-gr-form','journal-stay-3');
 expect(await map.evaluate(el=>el.isConnected)).toBe(true);
 expect(await heading.evaluate(el=>el.isConnected)).toBe(true);
 await expect(panel.locator('[data-gr-recovery]')).toHaveText(['Целиком','Частично','Отклонить']);
 await chooseTask(panel,firstTask);
 await panel.locator('[data-gr-save]').click();
 await expect(panel.locator('.gr-error')).toContainText('достройке');
 // Checking the page width alone misses controls spilling out of the card
 // into the journal gutter, especially on a 360px screen.
 const checkStayWidth=async()=>{
  expect(await panel.evaluate(el=>{
   const bounds=el.getBoundingClientRect();
   return Array.from(el.querySelectorAll('button,select,input,fieldset,.gr-recovery .seg'))
    .filter(node=>{
     const rect=node.getBoundingClientRect();
     return rect.width>0 && (rect.left<bounds.left-1||rect.right>bounds.right+1||
      (node.hasAttribute('data-gr-recovery') && node.scrollWidth>node.clientWidth+1));
    }).map(node=>node.tagName+': '+node.className);
  })).toEqual([]);
 };
 await panel.locator('[data-gr-recovery="partial"]').click();
 await expect(panel.locator('[data-gr-partial]')).toBeVisible();
 const partial=await panel.locator('[data-gr-partial]').elementHandle();
 await panel.locator('[data-gr-partial]').fill('');
 await expect(panel.locator('[data-gr-accepted]')).toBeHidden();
 await panel.locator('[data-gr-partial]').fill('15');
 await expect(panel.locator('[data-gr-accepted]')).toHaveText('В учёт: 3 ч 15 мин');
 await expect(panel.locator('[data-gr-partial]')).toBeFocused();
 await checkStayWidth();
 const stayMenu=record.locator('[data-gr-panel] .gr-stay-menu [data-gr-menu-toggle]');
 await stayMenu.click();
 expect(await partial.evaluate(el=>el.isConnected)).toBe(true);
 await expect(record.locator('[data-gr-panel] [data-gr-action="bounds"]')).toBeVisible();
 await page.screenshot({path:info.outputPath('stage6b-partial.png')});
 await stayMenu.click();
 await expect(panel.locator(`[data-gr-target][value="${firstTask}"]`)).toBeChecked();
 await panel.locator('[data-gr-recovery="full"]').click();
 await expect(panel.locator('[data-gr-recovery="full"]')).toHaveAttribute('aria-pressed','true');
 await checkStayWidth();
 await auditApplicationDesign(page);
 await page.screenshot({path:info.outputPath('stage6b-decision.png'),fullPage:true});
 // The track was recalculated elsewhere. A rejected RPC must not be replayed
 // with either the old token or a fresh token until the manager confirms.
 await page.evaluate(()=>{
  const db=window.supabase.createClient(),rpc=db.rpc.bind(db);
  const seen=window.__visualQA.reviewConflict={versions:[],journalReads:0};
  db.rpc=async(name,args)=>{
   if(name==='fin_stay_decide'){
    seen.versions.push(args.p_review_version);
    if(seen.versions.length===1)return {status:409,data:null,error:{
     code:'PT409',hint:'revision_conflict',details:'{"target":"review_version","code":"revision_conflict"}',message:'Сверка изменилась.'
    }};
   }
   if(name==='trip_journal_read')seen.journalReads++;
   const response=await rpc(name,args);
   if(name==='fin_gps_review_view'&&response.data)response.data.review_version='gps-v2';
   return response;
  };
 });
 await panel.locator('[data-gr-save]').click();
 await expect(banner).toContainText('Решение не сохранено');
 await expect(panel.locator('[data-gr-save]')).toBeDisabled();
 await expect(panel.locator('[data-gr-target][value="__ignore"]')).toBeDisabled();
 const refresh=record.locator('[data-gr-primary="refresh-review"]:visible');
 await expect(refresh).toHaveText('Обновить сверку');
 await page.screenshot({path:info.outputPath('stage6b-conflict.png')});
 await refresh.click();
 await expect(banner).toContainText('Проверьте черновик');
 await expect(record.locator('[data-gr-form]')).toHaveAttribute('data-gr-form','journal-stay-3');
 await expect(record.locator(`[data-gr-form] [data-gr-target][value="${firstTask}"]`)).toBeChecked();
 await expect(record.locator('[data-gr-form] [data-gr-recovery="full"]')).toHaveAttribute('aria-pressed','true');
 expect(await page.evaluate(()=>window.__visualQA.reviewConflict)).toEqual({versions:['gps-v1'],journalReads:1});
 await record.locator('[data-gr-form] [data-gr-save]').click();
 await expect(banner).toContainText('распределены');
 await expect(record.locator('[data-gr-primary="fin-accept"]:visible')).toHaveText('Принять выезд');
 const call=await page.evaluate(()=>window.__visualQA.stage6.filter(c=>c.name==='fin_stay_decide').at(-1).args);
 expect(call).toMatchObject({p_stay_id:'journal-stay-3',p_decision:'task',p_recovery:{mode:'full'}});
 expect(call.p_task_hours).toEqual([{task_id:firstTask}]);
 expect(call.p_review_version).toBe('gps-v2');
 expect(await page.evaluate(()=>window.__visualQA.reviewConflict)).toEqual({versions:['gps-v1','gps-v2'],journalReads:1});

 await closeSheet(page);
 await record.locator('[data-gr-data-fold] > summary').click();
 await expect(record.locator('[data-gr-data-fold] .gr-kv')).toBeVisible();
 // «Разбора трека» больше нет: меню записи — действия с записью целиком.
 await record.locator('.grt [data-gr-menu-toggle]').click();
 await expect(record.locator('.grt [data-gr-action]')).toContainText(['Выезд целиком: возврат и ночи']);
 await expect(page.getByText('Разбор трека')).toHaveCount(0);
 await record.locator('.grt [data-gr-menu-toggle]').click();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 expect(errors).toEqual([]);
});

test('GPS gap separates each editable road from measured travel and missing time',async({page},info)=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{
  const u=new URL(r.request().url());
  if(u.hostname.endsWith('tile.openstreetmap.org'))return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>'});
  return u.origin==='http://127.0.0.1:4173'?r.continue():r.abort();
 });
 await page.clock.setFixedTime(new Date('2026-10-05T17:00:00Z'));
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,unifiedJournalJourney:'gps-gap'});
 await page.goto('/#/journal/trip/'+fixtureIDs.trip);
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 await showRoads(page.locator('[data-journal-trip]'));
 const rows=roadRows(page.locator('[data-journal-trip]'));
 await expect(rows).toHaveCount(4);
 await expect(rows.nth(1)).toContainText('10:05:39–10:07:52');
 await expect(rows.nth(2)).toContainText('Нет данных GPS');
 await expect(rows.nth(2)).toContainText('10:07:52–16:50:36');
 await expect(rows.nth(2).locator('[data-gr-road]')).toHaveCount(0);
 await rows.nth(1).scrollIntoViewIfNeeded();
 await page.screenshot({path:info.outputPath('gps-gap.png')});
 for(const [index,period,distance] of [[0,'10:00:07–10:05:39','1,71 км'],[3,'16:50:36–16:56:11','0,07 км']]){
  const row=rows.nth(index);
  await expect(row).toContainText(period);
  await expect(row).toContainText(distance.replace(' км',''));
  await editRoad(page,row.locator('[data-gr-road]'));
  await expect(page.locator('#gx-title')).toContainText(period);
  await expect(page.locator('#gx-km-tab')).toHaveText(distance);
  await page.locator('[data-gx=close]').click();
  await expect(page.locator('#gx-editor')).toHaveCount(0);
  await closeSheet(page);
 }
 expect(errors).toEqual([]);
});

// Exercise the real production editor. The SQL contract is also exercised in
// finance-integrity.sql. This adapter only supplies transaction results to the UI.
test('GPS editor keeps the page and separates time, road and task credit',async({page},info)=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{
  const u=new URL(r.request().url());
  if(u.hostname.endsWith('tile.openstreetmap.org'))return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#c5d3c6"/></svg>'});
  return u.origin==='http://127.0.0.1:4173'?r.continue():r.abort();
 });
 await page.clock.setFixedTime(new Date('2026-10-05T17:00:00Z'));
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,unifiedJournalJourney:'gps-edit'});
 await page.goto('/#/journal/trip/'+fixtureIDs.trip);
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 const journal=page.locator('[data-journal-trip]');
 await showRoads(journal);
 await expect(roadRows(journal).first()).toBeVisible();
 const head=await journal.locator('.grt').elementHandle();
 const row=roadRows(journal).filter({hasText:'219'}).locator('[data-gr-road]');
 await row.focus();await row.press('Enter');
 await journal.locator('[data-gr-panel] [data-gr-edit-road]').click();
 const editor=page.locator('#gx-editor');
 const press=key=>editor.locator('[data-gx="'+key+'"]').click();
 const snap=async name=>{
  expect(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.querySelector('#gx-work').scrollWidth<=el.clientWidth+1)).toBe(true);
  await page.screenshot({path:info.outputPath('gps-edit-'+name+'.png')});
 };
 await expect(editor).toBeVisible();
 await snap('selection');
 await press('reverse');await expect(editor.locator('[data-gx=save]')).toBeDisabled();
 await press('manual');await editor.locator('#gx-km').fill('19');
 await editor.locator('#gx-verify').check();
 if(page.viewportSize().width<=760)await press('stop');
 const bound=editor.locator('#gx-bound');
 if(await editor.evaluate(el=>el.classList.contains('gre-inline')))await expect(journal.locator('[data-gr-panel] [data-gr-step]:visible')).toHaveCount(0);
 await auditApplicationDesign(page);
 await expect(page.locator('[data-gx=save]')).toHaveAttribute('data-ui-variant','primary');
 await expect(page.locator('#gx-range')).toHaveCSS('height','48px');
 await bound.fill('17:00');
 await expect(editor.locator('[data-gx=save]')).toBeDisabled();
 await snap('conflict');
 await bound.fill('15:00');
 await expect(bound).toBeFocused();
 await expect(editor.locator('#gx-values')).toContainText('100,4 км');
 if(page.viewportSize().width<=760){
  // Mobile keyboards can leave the layout viewport unchanged and pan the
  // visual viewport after focus. The save button must stay above the keyboard.
  await page.evaluate(()=>{
   Object.defineProperty(visualViewport,'height',{configurable:true,value:384});
   visualViewport.dispatchEvent(new Event('resize'));
   Object.defineProperty(visualViewport,'offsetTop',{configurable:true,value:32});
   visualViewport.dispatchEvent(new Event('scroll'));
  });
  await expect.poll(()=>editor.evaluate(el=>{
   const [box,field,button]=['#gx-work','#gx-bound','[data-gx=save]'].map(q=>el.querySelector(q).getBoundingClientRect());
   return field.top>=box.top-1&&field.bottom<=box.bottom+1&&field.top>=visualViewport.offsetTop&&
    field.bottom<=button.top&&button.bottom<=visualViewport.height+visualViewport.offsetTop+1;
  })).toBe(true);
  await expect(bound).toBeFocused();
  await page.evaluate(()=>{
   delete visualViewport.height;delete visualViewport.offsetTop;
   visualViewport.dispatchEvent(new Event('resize'));
  });
 }
 await expect(editor.locator('#gx-duration')).toHaveValue('03:40');
 await expect(editor.locator('#gx-drive')).toHaveText('Дорога 01:05');
 await expect(editor.locator('.ui-range-exact')).toHaveCount(0);
 await press('cancel');await press('keep');
 if(page.viewportSize().width<=760)await press('road');
 await editor.locator('#gx-verify').check();
 await expect(editor.locator('[data-gx=save]')).toBeEnabled();
 await snap('editing');
 await press('save');await expect(editor).toHaveCount(0);
 await expect(journal.locator('[data-gr-facts]')).toContainText('100,4');
 expect(await head.evaluate(el=>el.isConnected)).toBe(true);
 await expect(journal.locator('[data-gr-map] .grm-canvas')).toHaveCount(1);
 expect(await page.evaluate(()=>window.__visualQA.writes)).toMatchObject([{p_preview:'checked',p_edit:{road:{key:'leg',km:19,mode:'manual'},parts:[{key:'restored-1',to:'2026-10-05T12:00:00.000Z'}]}}]);
 await page.screenshot({path:info.outputPath('gps-edit-saved.png')});
 await closeSheet(page);
 await showStays(journal);
 await stayRow(journal,'journal-stay-3').click();
 await journal.locator('[data-gr-panel] .gr-stay-menu [data-gr-menu-toggle]').click();
 await journal.locator('[data-gr-panel] [data-gr-action="bounds"]').click();
 await expect(bound).toHaveValue('15:00');
 await press('zero');await press('cancel');await press('drop');
 expect(await page.evaluate(()=>window.__visualQA.writes.length)).toBe(1);
 expect(errors).toEqual([]);
});

test('GPS routing retries, ignores late replies and checks a timed-out write by operation id',async({page},info)=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const requests=[];
 let release;
 const hold=new Promise(r=>{release=r;});
 await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.pathname==='/functions/v1/ors'){
   const body=request.postDataJSON().body;
   const n=requests.push(body);
   if(n===1)return route.fulfill({json:{features:[]}});
   if(n===2)await hold;
   const coordinates=n===2?body.coordinates:[[36.23,50.01],[36.362,50.02],[36.23,50.03]];
   return route.fulfill({json:{features:[{geometry:{coordinates},properties:{summary:{distance:n===2?24000:19000,duration:1200}}}]}});
  }
  return url.origin==='http://127.0.0.1:4173'?route.continue():route.abort();
 });
 await page.clock.setFixedTime(new Date('2026-10-05T17:00:00Z'));
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,unifiedJournalJourney:'gps-edit'});
 await page.goto('/#/journal/trip/'+fixtureIDs.trip);
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 await showRoads(page.locator('[data-journal-trip]'));
 const row=roadRows(page.locator('[data-journal-trip]')).filter({hasText:'219'}).locator('[data-gr-road]');
 await editRoad(page,row);
 const editor=page.locator('#gx-editor'),action=k=>editor.locator('[data-gx="'+k+'"]');
 await action('via').click();
 await page.locator('#gx-canvas').click({position:{x:130,y:125}});
 await expect(action('retry')).toBeVisible();
 await expect(action('save')).toBeDisabled();
 await action('retry').click();
 await expect.poll(()=>requests.length).toBe(2);
 expect(requests[0].coordinates.length).toBe(3);
 expect(requests[1]).toEqual(requests[0]);
 await action('rebuild').click();
 await expect(editor.locator('#gx-values')).toContainText('100,4');
 release();
 await expect(action('save')).toBeEnabled();
 expect(requests[2].coordinates.length).toBe(2);
 await expect(editor.locator('#gx-values')).toContainText('100,4');
 await page.evaluate(()=>{
  const db=window.supabase.createClient(),rpc=db.rpc.bind(db),audit=window.__visualQA;
  let stale=true,committed,operation;
  audit.statusChecks=0;
  db.rpc=async(name,args)=>{
   if(name==='gps_edit_apply'){
    if(stale){stale=false;return {error:{code:'PT409',message:'Изменилась сверка'}};}
    committed=await rpc(name,args);operation=args.p_operation_id;
    throw Error('response lost');
   }
   if(name==='gps_edit_result'){
    audit.statusChecks++;
    if(args.p_operation_id!==operation)throw Error('different operation');
    return committed;
   }
   return rpc(name,args);
  };
 });
 await action('save').click();
 await expect(action('save')).toHaveText('Обновить сверку');
 await action('save').click();
 await expect(action('save')).toHaveText('Сохранить путь');
 await expect(action('save')).toBeEnabled();
 await expect(editor.locator('#gx-values')).toContainText('100,4');
 await action('save').dblclick();
 await expect(editor).toHaveCount(0);
 await expect(page.locator('[data-journal-trip] [data-gr-facts]')).toContainText('100,4');
 expect(await page.evaluate(()=>[window.__visualQA.writes.length,window.__visualQA.statusChecks,window.__visualQA.editFixture.track.data.segments[2].line[1]])).toEqual([1,1,[36.362,50.02]]);
 expect(errors).toEqual([]);
});

test('automatic GPS review is ready for acceptance and remains editable',async({page},info)=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>new URL(route.request().url()).origin==='http://127.0.0.1:4173'?route.continue():route.abort());
 await page.clock.setFixedTime(new Date('2026-10-05T17:00:00Z'));
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,unifiedJournalJourney:'automatic'});
 await page.goto('/#/journal/trip/'+fixtureIDs.trip);
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 const journal=page.locator('[data-journal-trip]');
 await expect(journal.locator('[data-gr-primary="fin-accept"]:visible')).toBeVisible();
 await expect(journal.locator('[data-gr-facts]')).toContainText('42');
 await showStays(journal);
 await expect(journal.locator('[data-gr-row-stay="journal-stay-3"]')).toContainText('Предложено');
 await page.screenshot({path:info.outputPath('gps-automatic.png')});
 await stayRow(journal,'journal-stay-3').click();
 const editor=journal.locator('[data-gr-form]');
 await expect(editor.locator('[data-gr-recovery="full"]')).toHaveAttribute('aria-pressed','true');
 await editor.locator('[data-gr-recovery="partial"]').click();
 await editor.locator('[data-gr-partial]').fill('15');
 await expect(editor.locator('[data-gr-accepted]')).toHaveText('В учёт: 3 ч 15 мин');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 expect(await page.evaluate(()=>window.__visualQA.recoveryWrites)).toEqual([]);
 expect(errors).toEqual([]);
});

for(const origin of ['journal','trip card'])test(`automatic GPS review accepts the entire record and reopens it from the ${origin} only on explicit confirmation`,async({page},info)=>{
 test.setTimeout(110000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>new URL(route.request().url()).origin==='http://127.0.0.1:4173'?route.continue():route.abort());
 await page.clock.setFixedTime(new Date('2026-10-05T17:00:00Z'));
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,unifiedJournalJourney:'automatic'});
 await page.goto('/#/journal/trip/'+fixtureIDs.trip);
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 const journal=page.locator('[data-journal-trip]');
 const accept=journal.locator('[data-gr-primary="fin-accept"]:visible');
 await expect(accept).toBeEnabled();
 await showStays(journal);
 await expect(journal.locator('[data-gr-row-stay="journal-stay-4"]')).toContainText('Не учитывается');
 await page.screenshot({path:info.outputPath('gps-auto-ready.png')});
 // Автоматический расчёт не менялся — приёмка сразу, без окна; отменить можно из уведомления.
 await accept.click();
 await expect(page.locator('dialog.gra')).toHaveCount(0);
 const toast=journal.locator('[data-gr-toast]');
 await expect(toast).toContainText('принят');
 await expect(journal.locator('[data-gr-banner] h2')).toHaveText('Выезд принят');
 await expect(journal.locator('[data-gr-primary="plan-fact"]:visible')).toBeVisible();
 const dialog=page.locator('dialog.fin-accept-dialog');
 // Отмена возврата ничего не меняет.
 await toast.locator('[data-gr-toast-action]').click();
 await expect(dialog.locator('[data-reopen-links]')).toContainText('Отменённая заявка DLS-REQ-01/10/26-101');
 await dialog.locator('[data-reopen-cancel]').click();
 await expect(journal.locator('[data-gr-banner] h2')).toHaveText('Выезд принят');
 if(origin==='trip card'){
  // На телефоне выезд открывается из меню «Другие действия» шапки записи.
  const tripLink=journal.locator('[data-gr-open-trip]');
  if(await tripLink.isVisible())await tripLink.click();
  else{await journal.locator('.grt [data-gr-menu-toggle]').click();await journal.locator('.grt [data-gr-action="open-trip"]').click();}
  await page.locator('#tripMore').click();
  await page.locator('dialog[open] [data-action]').filter({hasText:'Вернуть на проверку'}).click();
 }else{
  await journal.locator('.grt [data-gr-menu-toggle]').click();
  await journal.locator('.grt [data-gr-action="reopen"]').click();
 }
 const confirm=dialog.locator('[data-reopen-confirm]');
 await dialog.locator('[data-reopen-reason]').fill('Поправить время у клиента');
 await expect(confirm).toBeDisabled();
 await dialog.locator('[data-reopen-links-ok]').check();
 await expect(confirm).toBeEnabled();
 await page.screenshot({path:info.outputPath('gps-reopen.png')});
 await confirm.click();
 if(origin==='trip card')await page.goto('/#/journal/trip/'+fixtureIDs.trip);
 await expect(accept).toBeEnabled();
 await expect(journal.locator('.grt [data-gr-status]')).toHaveText('К приёмке');
 await showStays(journal);
 await stayRow(journal,'journal-stay-3').click();
 await expect(journal.locator('[data-gr-form] [data-gr-save]')).toBeEnabled();
 const ops=await page.evaluate(()=>window.__visualQA.stage6.map(i=>i.name));
 expect(ops.filter(n=>n==='fin_stay_decide')).toHaveLength(0);
 expect(ops.filter(n=>n==='fin_trip_reopen')).toHaveLength(1);
 expect(ops.filter(n=>n==='fin_trip_accept')).toHaveLength(1);
 expect(errors).toEqual([]);
});
