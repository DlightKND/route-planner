import {test,expect} from '@playwright/test';
import {installMockBackend,fixtureIDs} from './mock-backend.mjs';
import {auditApplicationDesign} from './application-design-audit.mjs';

// Этап 6 (доведение): GPS-запись — одна страница сверки по макету v17.
// Нет вкладок «Сверка / Разбор трека / Данные»; разбор трека — из «Действий с треком» и меню стоянки,
// данные — сворачиваемый блок; решение по стоянке сохраняется сразу.
test('stage 6b: GPS record is one review page with per-stay decisions',async({page},info)=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{const u=new URL(r.request().url());if(u.hostname.endsWith('tile.openstreetmap.org'))return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>'});return u.origin==='http://127.0.0.1:4173'?r.continue():r.abort();});
 await page.clock.setFixedTime(new Date('2026-10-05T17:00:00Z'));
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,unifiedJournalJourney:true});
 await page.goto('/#/journal/trip/'+fixtureIDs.trip);
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 const record=page.locator('[data-journal-trip]');
 const banner=record.locator('.settlement-decision');
 await expect(banner).toContainText('Разобрано 2 из 5');
 await expect(page.locator('[data-journal-pane]')).toHaveCount(0);
 await expect(page.locator('.workflow-gps-facts')).toContainText('Период');
 await expect(page.locator('.workflow-gps-facts')).toContainText('Связанный выезд');
 await expect(record.locator('[data-settlement-road]').first()).toBeVisible();
 await expect(record.locator('[data-fin-stay]')).toHaveCount(0);

 await record.locator('[data-settlement-primary="next-issue"]:visible').click();
 const panel=record.locator('[data-fin-stay]');
 await expect(panel).toHaveAttribute('data-fin-stay','journal-stay-1');
 const canvas=await record.locator('[data-settlement-map-canvas]').elementHandle();
 const heading=await record.locator('.journal-trip-head').elementHandle();
 const task=panel.locator('[data-fin-task]');
 const firstTask=await task.locator('option').nth(1).getAttribute('value');
 // Стоянки 1 и 2 подтверждены по старой модели без задания: выбираем задание.
 for(const id of ['journal-stay-1','journal-stay-2']){
  await expect(panel).toHaveAttribute('data-fin-stay',id);
  await panel.locator('[data-fin-task]').selectOption(firstTask);
  await panel.locator('[data-fin-save]').click();
 }
 // Стоянка 3 с достройкой: без решения по достройке сохранить нельзя.
 await expect(panel).toHaveAttribute('data-fin-stay','journal-stay-3');
 expect(await canvas.evaluate(el=>el.isConnected)).toBe(true);
 expect(await heading.evaluate(el=>el.isConnected)).toBe(true);
 await expect(panel.locator('[data-fin-recovery]')).toHaveText(['Целиком','Частично','Отклонить']);
 await panel.locator('[data-fin-task]').selectOption(firstTask);
 await panel.locator('[data-fin-save]').click();
 await expect(panel.locator('.fin-stay-hint.is-error')).toContainText('достройке');
 // Checking the page width alone misses controls spilling out of the card
 // into the journal gutter, especially on a 360px screen.
 const checkStayWidth=async()=>{
  expect(await panel.evaluate(el=>{
   const bounds=el.getBoundingClientRect(),style=getComputedStyle(el);
   const left=bounds.left+parseFloat(style.paddingLeft),right=bounds.right-parseFloat(style.paddingRight);
   return Array.from(el.querySelectorAll('button,select,input,summary,fieldset,.fin-stay-recovery-choice'))
    .filter(node=>{
     const rect=node.getBoundingClientRect();
     return rect.width>0 && (rect.left<left-1||rect.right>right+1||
      (node.hasAttribute('data-fin-recovery') && node.scrollWidth>node.clientWidth+1));
    }).map(node=>node.tagName+': '+node.className);
  })).toEqual([]);
 };
 await panel.locator('[data-fin-recovery="partial"]').click();
 await expect(panel.locator('[data-fin-partial]')).toBeVisible();
 const partial=await panel.locator('[data-fin-partial]').elementHandle();
 await panel.locator('[data-fin-partial]').fill('');
 await expect(panel.locator('[data-fin-accepted]')).toBeHidden();
 await panel.locator('[data-fin-partial]').fill('15');
 await expect(panel.locator('[data-fin-accepted]')).toHaveText('В учёт: 3 ч 15 мин');
 await expect(panel.locator('[data-fin-partial]')).toBeFocused();
 await checkStayWidth();
 await panel.locator('.fin-stay-menu > summary').click();
 expect(await partial.evaluate(el=>el.isConnected)).toBe(true);
 await expect(panel.locator('[data-settlement-dissect-stop]')).toBeVisible();
 await checkStayWidth();
 await page.screenshot({path:info.outputPath('stage6b-partial.png')});
 await panel.locator('.fin-stay-menu > summary').click();
 await expect(panel.locator('[data-fin-task]')).toHaveValue(firstTask);
 await panel.locator('[data-fin-recovery="full"]').click();
 await expect(panel.locator('[data-fin-recovery="full"]')).toHaveAttribute('aria-pressed','true');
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
 await panel.locator('[data-fin-save]').click();
 await expect(banner).toContainText('Решение не сохранено');
 await expect(panel.locator('[data-fin-save]')).toBeDisabled();
 await expect(panel.locator('[data-fin-ignore]')).toBeDisabled();
 const refresh=record.locator('[data-settlement-primary="refresh-review"]:visible');
 await expect(refresh).toHaveText('Обновить сверку');
 await page.screenshot({path:info.outputPath('stage6b-conflict.png')});
 await refresh.click();
 await expect(banner).toContainText('Проверьте черновик');
 await expect(panel).toHaveAttribute('data-fin-stay','journal-stay-3');
 await expect(panel.locator('[data-fin-task]')).toHaveValue(firstTask);
 await expect(panel.locator('[data-fin-recovery="full"]')).toHaveAttribute('aria-pressed','true');
 expect(await page.evaluate(()=>window.__visualQA.reviewConflict)).toEqual({versions:['gps-v1'],journalReads:1});
 await panel.locator('[data-fin-save]').click();
 await expect(banner).toContainText('Все стоянки разобраны');
 await expect(record.locator('[data-settlement-primary="fin-accept"]:visible')).toHaveText('Принять выезд');
 const call=await page.evaluate(()=>window.__visualQA.stage6.filter(c=>c.name==='fin_stay_decide').at(-1).args);
 expect(call).toMatchObject({p_stay_id:'journal-stay-3',p_decision:'task',p_recovery:{mode:'full'}});
 expect(call.p_task_hours).toEqual([{task_id:firstTask}]);
 expect(call.p_review_version).toBe('gps-v2');
 expect(await page.evaluate(()=>window.__visualQA.reviewConflict)).toEqual({versions:['gps-v1','gps-v2'],journalReads:1});

 await page.locator('.journal-gps-data > summary').click();
 await expect(page.locator('.journal-gps-data .journal-data-card').first()).toBeVisible();

 await page.locator('[data-settlement-track-tools] > summary').click();
 await page.locator('[data-settlement-dissect="stops"]').click();
 await expect(page.locator('.journal-trip-stops')).toBeVisible();
 await expect(page.locator('.journal-trip-settlement')).toBeHidden();
 await page.locator('[data-ut-back]').click();
 await expect(page.locator('.journal-trip-settlement')).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 expect(errors).toEqual([]);
});
