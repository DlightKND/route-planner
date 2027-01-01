import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';
import {mkdirSync} from 'node:fs';

// «Рабочий обзор» и «Фильтры» (23.12.2026): очередь по срочности, плитки периода,
// ИИ-разбор карточкой; фильтры без аккордеонов, чипы под шапкой, «Вид» отдельно.
async function boot(page,info,options={}){
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
 await page.clock.install({time:new Date('2026-10-05T10:00Z')});
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,canonicalPlanner:true,...options});
 // Подсказка «Сегодня выезд» может появиться позже загрузки графика: закрываем её, когда мешает.
 await page.addLocatorHandler(page.locator('#todayOverlay.on #todayLater'),button=>button.click());
 await page.goto('/#/schedule');
 await expect(page.locator('.pw-calendar')).toBeVisible();await page.evaluate(()=>document.fonts.ready);
 return errors;
}
const mobile=page=>page.locator('.pw-root').evaluate(e=>e.classList.contains('pw-mobile'));
const tool=(page,name)=>page.getByRole('button',{name,exact:true}).filter({visible:true}).first();
// На телефоне шапка сворачивается при прокрутке графика; чипы видны в развёрнутой шапке, число — всегда.
async function expandRail(page){await page.locator('.pw-calendar').evaluate(el=>{el.scrollTop=0;});await expect(page.locator('.pw-root')).toHaveAttribute('data-collapsed','false');}
async function overview(page){const button=tool(page,'Открыть рабочий обзор');if(await button.getAttribute('aria-expanded')!=='true')await button.click();const panel=page.locator('.pw-context');await expect(panel).toBeVisible();return panel;}
async function capture(page,info,name){const dir='test-results/planner-overview/'+info.project.name;mkdirSync(dir,{recursive:true});await page.screenshot({path:dir+'/'+name+'.png',animations:'disabled'});expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);}
// Строки очереди не вылезают за панель, подписи режутся многоточием, а не переносом.
async function queueGeometry(panel){
 return panel.locator('.pw-queue').evaluate(list=>{const box=list.getBoundingClientRect();return [...list.querySelectorAll(':scope>li>.pw-queue-row,:scope>li>details>summary,:scope>li.pw-queue-row')].map(row=>{const r=row.getBoundingClientRect(),stripe=getComputedStyle(row,'::before'),small=row.querySelector('small');return {inside:r.left>=box.left-.5&&r.right<=box.right+.5,stripe:stripe.backgroundColor,width:parseFloat(stripe.width),line:small&&small.getClientRects().length===1,tone:row.dataset.tone};});});
}

test('work overview: one queue by urgency, period tiles and actions pinned at the bottom',async({page},info)=>{
 const errors=await boot(page,info,{canonicalPlanner:'overview',maintenanceJourney:true}),panel=await overview(page);
 await expect(panel.locator('#pw-context-title')).toHaveText('Рабочий обзор');await expect(panel.locator('.context-head .pw-head-sub')).toHaveText('05.10–06.10 · 2 инженера');
 await expect(panel.locator('.context-head [data-pw=refresh]')).toHaveAccessibleName('Обновить данные');
 await expect(panel.locator('.pw-tile')).toHaveText(['Заявки1','Задания1','Выезды1']);
 const tiles=await panel.locator('.pw-tile').evaluateAll(t=>t.map(e=>Math.round(e.getBoundingClientRect().width)));expect(new Set(tiles).size).toBe(1);
 const order=await panel.locator('[data-queue]').evaluateAll(rows=>rows.map(r=>r.dataset.queue));
 expect(order).toEqual(['conflict-busy','overdue','results','gps','unplanned','recalc','route','maintenance']);
 const counts=await panel.locator('.pw-queue .pw-count').allTextContents(),total=counts.reduce((n,c)=>n+Number(c),0);
 await expect(panel.locator('.pw-attention-head .pw-count')).toHaveText(String(total));await expect(panel.locator('.pw-attention-head .pw-count')).toHaveAttribute('data-tone','danger');
 const badge=page.locator('.mobile-top-actions [data-pw=overview] .badge');await expect(badge).toHaveText(String(total));await expect(badge).toHaveAttribute('data-tone','danger');
 await expect(page.locator('#pw-overview-count')).toHaveText('Требует решения: '+total);
 await expect(panel.locator('[data-queue=conflict-busy]')).toContainText('Анна Смирнова · 05.10, 09:00–10:00');
 await expect(panel.locator('[data-queue=overdue]')).toContainText('DLS-TSK-01/10/26-102 · план закончился 04.10');
 await expect(panel.locator('[data-queue=recalc] [data-pw=recalc-stale]')).toHaveText('Пересчитать');
 const geometry=await queueGeometry(panel);expect(geometry.every(r=>r.inside&&r.line)).toBe(true);expect(geometry.every(r=>r.width===3)).toBe(true);
 const stripes=Object.fromEntries(geometry.map(r=>[r.tone,r.stripe]));expect(new Set(Object.values(stripes)).size).toBe(3);
 // Действия закреплены внизу панели.
 const pinned=await panel.evaluate(p=>{const body=p.querySelector('.pw-context-body'),quick=body.querySelector('.pw-quick');return Math.abs(quick.getBoundingClientRect().bottom-body.getBoundingClientRect().bottom);});expect(pinned).toBeLessThanOrEqual(1);
 await capture(page,info,'overview-graph');
 await panel.locator('[data-queue=results]').click();await expect(panel.locator('.pw-entity-link[data-kind=order]')).toHaveCount(1);await expect(panel.locator('.pw-entity-link[data-kind=order]')).toContainText('DLS-TSK-01/10/26-107');
 expect(errors).toEqual([]);
});

test('work overview: an empty queue collapses into one checked line',async({page},info)=>{
 const errors=await boot(page,info,{canonicalPlanner:'calm'}),panel=await overview(page);
 await expect(panel.locator('.pw-queue-empty')).toContainText('Решений и предупреждений нет');await expect(panel.locator('.pw-queue-empty')).toContainText('проверено: конфликты, результаты, GPS, размещение, ТО');
 await expect(panel.locator('.pw-attention,.pw-queue')).toHaveCount(0);await expect(panel.locator('.pw-updated')).toHaveText(/^Обновлено в \d\d:\d\d$/);
 await expect(page.locator('.mobile-top-actions [data-pw=overview] .badge')).toBeHidden();
 await capture(page,info,'overview-calm');expect(errors).toEqual([]);
});

test('work overview: statistics open with the AI card that shows model, depth and price before the paid request',async({page},info)=>{
 const errors=await boot(page,info,{statsAnalysis:true});
 await page.locator('[data-pw=mode][data-mode=stats]:visible').first().click();await page.locator('.stat-finance .pg-head').first().waitFor();
 await expect(page.locator('.stat-scope .stat-details,[data-pw=stats-team]')).toHaveCount(0);
 const panel=await overview(page),card=panel.locator('.pw-ai-card');
 await expect(panel.locator('.context-head .pw-head-sub')).toHaveText('05.10–06.10 · 2 инженера · статистика');
 await expect(panel.locator('.pw-context-body>*').first()).toHaveClass(/pw-ai-card/);
 await expect(card.locator('.pw-ai-meta')).toHaveText('GPT-5.4 mini · средняя глубина · до 0,17\u00a0$');
 await expect(card).toContainText('Без имён, адресов и номеров документов.');
 await capture(page,info,'overview-stats');
 await card.getByRole('button',{name:'Получить разбор',exact:true}).click();
 await expect(panel.locator('.ai-report h3').first()).toHaveText('Главный вывод');expect(await page.evaluate(()=>window.__visualQA.analyses)).toBe(1);
 await expect(panel.locator('.ai-meta small')).toHaveText(/ · GPT-5\.4 mini · 0,04\u00a0\$$/);
 await panel.locator('[data-pw=context-close]').click();const again=await overview(page);
 await expect(again.locator('.pw-ai-card [data-pw=stats-ai]')).toHaveText('Вернуться к разбору');
 // Другой период: карточка называет цену «около» по прошлому разбору этой модели и глубины.
 await page.locator('.pw-rail [data-pw=period-next]:visible').first().click();
 const next=await overview(page);
 await expect(next.locator('.pw-ai-card .pw-ai-meta')).toHaveText('GPT-5.4 mini · средняя глубина · около 0,04\u00a0$');
 expect(errors).toEqual([]);
});

test('filters: every condition visible at once, chips for one choice, cards for people and a result on the button',async({page},info)=>{
 const errors=await boot(page,info),phone=await mobile(page);await expect(page.locator('.pw-plan')).toHaveCount(6);
 await tool(page,'Открыть мультифильтр').click();const panel=page.locator('#pw-filter-panel');await expect(panel).toBeVisible();
 await expect(panel.locator('details')).toHaveCount(0);await expect(panel.locator('.pw-filter-field')).toHaveCount(5);
 await expect(panel.locator('.pw-head-sub')).toHaveText(phone?'Без условий · 1 задание':'График и статистика · 05.10–06.10');
 await expect(panel.locator('[data-field=duration] .pw-choice')).toHaveText(['Любая','до 2 ч','2–8 ч','от 8 ч','Своя…']);
 await expect(panel.locator('[name=durationMin]')).toBeHidden();
 await expect(panel.locator('[data-pw-people-count]')).toHaveText('2 из 2 инженеров');
 await expect(panel.locator('[type=submit]')).toHaveText('Показать 1 задание');
 // Один выбор — чип: выбранный залит, соседний сброшен.
 await panel.locator('.pw-choice:has([name=workMode][value=onsite])').click();await expect(panel.locator('[name=workMode][value=onsite]')).toBeChecked();await expect(panel.locator('[name=workMode][value=""]')).not.toBeChecked();
 const chip=await panel.locator('.pw-choice:has([name=workMode][value=onsite])').evaluate(e=>{const c=getComputedStyle(e);return {bg:c.backgroundColor,color:c.color,h:e.getBoundingClientRect().height};});
 expect(chip.bg).not.toBe('rgba(0, 0, 0, 0)');expect(chip.h).toBeGreaterThanOrEqual(phone?44:36);
 await panel.locator('.pw-choice:has([name=duration][value=custom])').click();await expect(panel.locator('[name=durationMin]')).toBeVisible();
 await panel.locator('.pw-choice:has([name=duration][value=mid])').click();await expect(panel.locator('[name=durationMin]')).toBeHidden();
 await panel.locator('[name=person]').last().uncheck();await expect(panel.locator('[data-pw-people-count]')).toHaveText('1 из 2 инженеров');
 if(phone)await expect(panel.locator('.pw-head-sub')).toHaveText('3 условия · 1 задание');
 const fit=await panel.evaluate(p=>{const scroll=p.querySelector('.dialog-scroll');return scroll.scrollWidth<=scroll.clientWidth;});expect(fit).toBe(true);
 await capture(page,info,'filters-panel');
 await panel.locator('[type=submit]').click();await expect(panel).toHaveCount(0);
 await expect(page.locator('.mobile-top-actions [data-pw=filters] .badge')).toHaveText('3');await expandRail(page);
 await expect(page.locator('.pw-filter-chip')).toHaveText(['Команда: 1 из 2','На объектах','2–8 ч']);
 await expect(page.locator('.mobile-top-actions [data-pw=filters] .badge')).toHaveText('3');
 await capture(page,info,'filters-chips');
 await page.locator('[data-pw=filter-remove][data-chip=workMode]').click();await expect(page.locator('.pw-filter-chip')).toHaveText(['Команда: 1 из 2','2–8 ч']);
 await page.locator('[data-pw=filters-reset]').click();await expect(page.locator('.pw-filter-row')).toHaveCount(0);await expect(page.locator('.pw-plan')).toHaveCount(6);
 expect(await page.evaluate(()=>window.__visualQA.plannerWrites)).toEqual([]);expect(errors).toEqual([]);
});

test('filters: «Вид» is a separate menu by the chart, applied at once and kept out of the filter count',async({page},info)=>{
 const errors=await boot(page,info);await expect(page.locator('.pw-plan')).toHaveCount(6);
 if(await mobile(page)){
  await page.locator('[data-pw=scale]:visible').first().click();const sheet=page.locator('.pw-dialog.pw-zoom');await expect(sheet.locator('#pw-dialog-title')).toHaveText('Масштаб и вид');
  await expect(sheet.locator('[role=switch]')).toHaveCount(3);await sheet.locator('[data-pw-view=showLegend]').click();await expect(sheet).toHaveJSProperty('open',true);
  expect(await sheet.evaluate(e=>e.matches(':modal'))).toBe(true);await capture(page,info,'view-sheet');
  await sheet.locator('[data-pw-dialog-close]').first().click();await expect(page.locator('.calendar-window-legend')).toBeVisible();
 }else{
  const toggle=page.locator('[data-pw=view-menu]');await expect(toggle).toHaveText('Вид');await toggle.click();await expect(toggle).toHaveAttribute('aria-expanded','true');
  const menu=page.locator('#pw-view-menu');await expect(menu.locator('[role=switch]')).toHaveCount(3);
  const [b,m]=await Promise.all([toggle.boundingBox(),menu.boundingBox()]);expect(m.y).toBeGreaterThanOrEqual(b.y+b.height);expect(Math.abs(m.x-b.x)).toBeLessThanOrEqual(1);
  await menu.locator('[data-pw-view=showLegend]').click();await expect(page.locator('.calendar-window-legend')).toBeVisible();await expect(page.locator('#pw-view-menu')).toBeVisible();
  await capture(page,info,'view-menu');
  await page.keyboard.press('Escape');await expect(page.locator('#pw-view-menu')).toHaveCount(0);await expect(toggle).toBeFocused();
 }
 await expect(page.locator('.pw-filter-row')).toHaveCount(0);await expect(page.locator('.mobile-top-actions [data-pw=filters] .badge')).toBeHidden();
 expect(errors).toEqual([]);
});

test('filters: statistics show the team as the same chip and drop the separate team switch',async({page},info)=>{
 const errors=await boot(page,info);
 await tool(page,'Открыть мультифильтр').click();await page.locator('#pw-filter-panel [name=person]').first().uncheck();await page.locator('#pw-filter-panel [type=submit]').click();
 await expandRail(page);await page.locator('[data-pw=mode][data-mode=stats]:visible').first().click();await expect(page.locator('.stat-topline')).toBeVisible();
 await expect(page.locator('.pw-filter-chip')).toHaveText(['Команда: 1 из 2']);await expect(page.locator('.stat-scope')).toHaveCount(0);
 await capture(page,info,'stats-team-chip');
 await page.locator('[data-pw=filter-remove][data-chip=people]').click();await expect(page.locator('.pw-filter-row')).toHaveCount(0);
 expect(errors).toEqual([]);
});
