import {test,expect} from '@playwright/test';
import {installMockBackend,fixtureIDs} from './mock-backend.mjs';
import {auditApplicationDesign} from './application-design-audit.mjs';

// Этап 6: приёмка выезда из сверки GPS-записи — распределение спорных стоянок,
// подтверждение задания без часов, приёмка, затем план-факт выезда с правкой прихода.
async function reviewTrip(page,info,stage6AcceptJourney=true){
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{
  const u=new URL(r.request().url());
  if(u.hostname.endsWith('tile.openstreetmap.org'))return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>'});
  return u.origin==='http://127.0.0.1:4173'?r.continue():r.abort();
 });
 await page.clock.setFixedTime(new Date('2026-10-05T17:00:00Z'));
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,unifiedJournalJourney:true,stage6AcceptJourney,preserveRanges:true});
 await page.goto('/#/journal/trip/'+fixtureIDs.trip);
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 await expect(page.locator('.journal-trip-settlement')).toBeVisible();

 // Стоянки разбираются на странице записи: решение — в панели стоянки (справа,
 // на телефоне — лист снизу), каждой стоянке — первое задание выезда.
 const record=page.locator('[data-journal-trip]');
 const panel=record.locator('[data-fin-stay]');
 await record.locator('[data-settlement-primary="next-issue"]:visible').click();
 const firstTask=await panel.locator('[data-fin-task] option').nth(1).getAttribute('value');
 while(await record.locator('[data-settlement-primary="next-issue"]:visible').count()){
  await expect(panel).toBeVisible();
  const stayId=await panel.getAttribute('data-fin-stay');
  if(await panel.locator('[data-fin-recovery="full"]').count())await panel.locator('[data-fin-recovery="full"]').click();
  await panel.locator('[data-fin-task]').selectOption(firstTask);
  await panel.locator('[data-fin-save]').click();
  // После сохранения панель уходит к следующей нерешённой стоянке.
  await expect(record.locator(`[data-fin-stay="${stayId}"]`)).toHaveCount(0);
  if(await record.locator('[data-settlement-primary="next-issue"]:visible').count()&&!await panel.count())await record.locator('[data-settlement-primary="next-issue"]:visible').click();
 }
 const primary=record.locator('[data-settlement-primary="fin-accept"]:visible');
 await expect(primary).toHaveText('Принять выезд');
 // Страница сама держит черновик приёмки («Что попадёт в расчёт»): окно
 // приёмки считаем от нажатия кнопки.
 previewBefore=await previewReads(page);
 await primary.click();
 return errors;
}
let previewBefore=0;
const previewReads=async page=>(await page.evaluate(()=>window.__visualQA.reads)).filter(n=>n==='rpc:fin_trip_accept_preview').length;

test('stage 6: missing mileage is resolved once and previewed again after the odometer entry',async({page},info)=>{
 test.setTimeout(90000);
 const errors=await reviewTrip(page,info,'missing');
 await page.getByRole('button',{name:'Ввести одометр'}).click();
 await page.locator('#promptOverlay [data-pf=a]').fill('1000');
 await page.locator('#promptOverlay [data-pf=b]').fill('1087.4');
 await page.locator('#promptYes').click();

 const dialog=page.locator('dialog.fin-accept-dialog');
 await expect(dialog).toContainText('87,4');
 const reads=await page.evaluate(()=>window.__visualQA.reads);
 expect(await previewReads(page)-previewBefore).toBe(2);
 expect(reads.filter(n=>n==='rpc:trip_track_rebuild_context')).toHaveLength(1);
 await dialog.locator('button.modal-close').click();
 await page.locator('[data-settlement-primary="fin-accept"]:visible').click();
 await expect(dialog).toContainText('87,4');
 expect(await page.evaluate(()=>window.__visualQA.reads.filter(n=>n==='rpc:trip_track_rebuild_context'))).toHaveLength(1);
 expect(errors).toEqual([]);
});

test('stage 6: trip acceptance splits stays, confirms zero tasks and shows the trip fact',async({page},info)=>{
 test.setTimeout(90000);
 const errors=await reviewTrip(page,info);
 const dialog=page.locator('dialog.fin-accept-dialog');
 await expect(dialog).toContainText('87,4');
 const reads=await page.evaluate(()=>window.__visualQA.reads);
 expect(await previewReads(page)-previewBefore).toBe(1);
 expect(reads).not.toContain('rpc:trip_track_rebuild_context');
 expect(reads).not.toContain('rpc:trip_track_rebuild_save');
 await expect(dialog).toBeVisible();
 await expect(dialog.getByRole('heading',{name:'Приёмка выезда'})).toBeVisible();
 await expect(dialog.locator('[data-accept-issue]')).toHaveCount(0);

 // Второе задание осталось без часов — нужно подтверждение «Работ не было».
 const nights=dialog.locator('[data-accept-nights]');
 await nights.fill('1');
 await nights.blur();
 await expect(dialog.locator('[data-accept-cost-warning]')).toBeVisible();
 const zero=dialog.locator('[data-accept-zero]');
 await expect(zero).toHaveCount(1);
 await expect(dialog.locator('[data-accept-stays]')).toBeVisible();
 await expect(dialog.locator('[data-accept-confirm]')).toBeDisabled();
 await zero.check();
 await expect(dialog.locator('[data-accept-confirm]')).toBeEnabled();
 await dialog.locator('[data-accept-review-income]').check();
 await auditApplicationDesign(page);
 await page.screenshot({path:info.outputPath('stage6-accept-dialog.png'),fullPage:false});

 await dialog.locator('[data-accept-confirm]').click();
 const correction=dialog.locator('[data-fin-income-form]');
 await expect(correction).toBeVisible();
 await page.screenshot({path:info.outputPath('stage6-income-review.png')});
 await correction.locator('[name="km"]').fill('1900.25');
 await correction.getByRole('button',{name:'Сохранить приход'}).click();
 await expect(correction.locator('[role=alert]')).toHaveText('Укажите причину правки прихода.');
 await correction.locator('[name=reason]').fill('Согласована стоимость дороги');
 await correction.getByRole('button',{name:'Сохранить приход'}).click();
 await expect(dialog.getByRole('status')).toHaveText('Приход изменён.');
 await expect(dialog.getByRole('heading',{name:'Выезд принят'})).toBeVisible();
 await expect(dialog).toContainText('Распределите часы в заданиях выезда.');
 await expect(dialog.locator('[data-accept-open-task]')).toHaveCount(2);
 const writes=await page.evaluate(()=>window.__visualQA?.stage6||[]);
 const accept=writes.find(w=>w.name==='fin_trip_accept');
 expect(accept?.args?.p_zero_tasks_confirmed?.length).toBe(1);
 expect(accept.args.p_review_version).toBe('preview-v1');
 expect(writes.filter(w=>w.name==='fin_stay_decide').length).toBeGreaterThan(0);
 const operations=await page.evaluate(()=>window.__visualQA.stage6);
 expect(operations.filter(w=>w.name==='fin_trip_accept')).toHaveLength(1);
 expect(operations.filter(w=>w.name==='fin_trip_income_correct').map(w=>w.args)).toMatchObject([{p_revision:1,p_fact_income:{km:1900.25}}]);
 await dialog.locator('[data-accept-done]').click();
 await expect(dialog).toHaveCount(0);

 // План-факт выезда на вкладке «Экономика» карточки выезда.
 await page.evaluate(id=>{location.hash='#/trip/'+id+'/economy';},fixtureIDs.trip);
 // План-факт выезда в единой системе: три суммы в строке, статьи — дерево.
 const fact=page.locator('[data-fin-trip-plan-fact]');
 const table=fact.locator('.pg-table');
 await expect(table.locator('.pg-head')).toContainText('Приход');
 await expect(table.locator('.pg-row.root .pg-f.empty')).toHaveCount(0);
 await expect(fact.locator('[data-fin-compare],[data-fin-attention]')).toHaveCount(0);
 await expect(page.locator('#tpEconomyPane [data-fin-situation-strip]')).toContainText('Распределите часы в заданиях выезда');
 await expect(fact.locator('.pg-bar [data-fin-open-fact]')).toHaveText('К приёмке факта');
 await expect(fact.locator('[data-tree^="art:"]')).toHaveCount(3);
 await fact.locator('[data-tree^="side:"][data-tree$=":0:cost"]').click();
 await expect(fact.locator('.pg-row').filter({hasText:'Доля задания'})).toHaveCount(2);
 await fact.locator('[data-tree="more:volume"]').click();
 await expect(fact.locator('#pf-trip-volume')).toContainText('Пробег');
 await fact.locator('[data-fin-income-edit]').click();
 const form=fact.locator('[data-fin-income-form]');
 await form.locator('input[name=km]').fill('2000');
 await form.getByRole('button',{name:'Сохранить приход'}).click();
 await expect(form.locator('.fin-pf-form-error')).toHaveText('Укажите причину правки прихода.');
 await form.locator('[name=reason]').fill('Клиент оплатил дополнительный пробег');
 await form.getByRole('button',{name:'Сохранить приход'}).click();
 await expect(fact).toContainText('Приход изменён вручную · Клиент оплатил дополнительный пробег');
 await auditApplicationDesign(page);
 await expect(form).toHaveCount(0);
 await expect(fact.locator('#pf-trip-volume')).toContainText('Пробег');
 await expect(fact.locator('[data-tree^="side:"][data-tree$=":0:cost"]')).toHaveAttribute('aria-expanded','true');
 await fact.locator('.pg-row.root').scrollIntoViewIfNeeded();
 await page.screenshot({path:info.outputPath('stage6-trip-summary.png')});
 await fact.screenshot({path:info.outputPath('stage6-trip-fact.png')});
 await fact.locator('[data-tree^="side:"][data-tree$=":0:inc"]').click();
 await fact.locator('[data-tree^="ring:"]').first().click();
 const allocation=fact.locator('.pg-card.virt').first();
 await expect(allocation).toContainText('виртуальный маршрут для счёта клиенту');
 await expect(allocation).toContainText('План');
 expect(await allocation.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
 await page.screenshot({path:info.outputPath('stage6-allocation-end.png')});

 // ---- Этап 7: факт задания → закрытие → итоги заявки ----
 await fact.locator('[data-fin-open-task]').first().click();
 await expect(page.locator('.view-order.active')).toBeVisible();
 // План/факт открытого задания: факт неполный, внизу — переход к приёмке факта.
 await page.getByRole('tab',{name:'План/факт',exact:true}).click();
 const openPf=page.locator('[data-fin-task-economics]');
 const taskStrip=page.locator('[data-fin-situation-strip="plan-fact"]');
 await expect(taskStrip).toContainText(/Распределите .* присутствия по работам|Заполните факт работ/);
 await expect(page.locator('#orderOverviewState')).toHaveAttribute('data-fin-situation','fact');
 await expect(openPf.locator('.pg-bar')).toContainText('Частично');
 await expect(page.locator('#orderTab-plan-fact')).toHaveAttribute('aria-selected','true');
 const branch=openPf.locator('[data-tree^="branch:"]').first();
 if(await branch.getAttribute('aria-expanded')==='false')await branch.click();
 await openPf.locator('[data-tree^="group:jobs:"]').click();
 const workRow=pf=>pf.locator('.pg-row').filter({has:page.locator('[data-tree^="entry:"]')}).first();
 await expect(workRow(openPf)).toContainText('Нет факта');
 await openPf.locator('[data-fin-open-fact]').click();
 await expect(page.getByRole('tab',{name:'Работы',exact:true})).toHaveAttribute('aria-selected','true');
 await expect(page.locator('[data-fin-mode="actual"]')).toHaveAttribute('aria-pressed','true');
 const factHost=page.locator('[data-task-fact-host]');
 const pool=factHost.locator('.fin-fact-pool');
 await expect(pool).toContainText('осталось');
 // Больше присутствия — сервер отклоняет.
 const entry=factHost.locator('tr[data-fact-work]').first();
 await expect(factHost.locator('.fin-fact-steps')).toContainText('Распределите присутствие');
 await expect(entry.locator('[data-fact-hours]').first()).toBeVisible();
 await expect(entry.locator('[data-fact-revenue]')).toBeVisible();
 await entry.locator('[data-fact-revenue]').fill('0');
 await entry.locator('[data-fact-revenue]').clear();
 const firstHours=factHost.locator('[data-fact-hours]').first();
 const available=Number(await pool.locator('li').first().getAttribute('data-available'));
 expect(available).toBeGreaterThan(0);
 await firstHours.fill((available+0.001).toFixed(3));
 await expect(pool.locator('li').first()).toHaveClass(/is-over/);
 await factHost.locator('[data-fact-save]').click();
 await expect(factHost.locator('[data-fact-error]')).toContainText('распределено больше');
 // Разложить по нормам, отметить работы завершёнными, сохранить.
 await factHost.locator('[data-fact-norms]').click();
 await expect(pool).toContainText('всё распределено');
 for(const box of await factHost.locator('[data-fact-done]').all())await box.check();
 await expect(factHost.locator('.fin-fact-steps')).toContainText('Присутствие распределено');
 const workRevenue=entry.locator('[data-fact-revenue]');
 await expect(entry).not.toContainText('вне состава работы');
 // Одно главное действие: пока есть несохранённое — «Сохранить факт», закрытия нет.
 await expect(factHost.locator('[data-fact-close-panel]')).toContainText('сохраните, чтобы закрыть задание');
 await expect(factHost.locator('[data-fact-close-panel]')).not.toContainText(/не распределено|не завершено/);
 await expect(factHost.locator('[data-fact-close]')).toHaveCount(0);
 await expect(factHost.locator('.fin-fact-steps')).toContainText('сначала сохраните факт');
 await expect(factHost.locator('[data-fact-error]')).toBeHidden();
 await expect(workRevenue).toHaveValue('');
 await expect(workRevenue).toHaveAttribute('placeholder','По ставке');
 // Причина не нужна: приход по ставке, часы — в составе работ.
 await expect(factHost.locator('[data-fact-change-reason]')).toBeHidden();
 await workRevenue.evaluate(el=>el.scrollIntoView({block:'center'}));
 await page.screenshot({path:info.outputPath('stage7-task-input.png')});
 await factHost.locator('[data-fact-save]').click();
 await expect(factHost).toContainText('Факт сохранён');
 await expect(factHost.locator('[data-fact-save]')).toHaveCount(0);
 await expect(factHost.locator('[data-fact-close]')).toBeEnabled();
 await auditApplicationDesign(page);
 await factHost.screenshot({path:info.outputPath('stage7-task-fact.png')});
 // Закрыть задание: всё распределено и завершено — без причины.
 await factHost.locator('[data-fact-close]').click();
 await factHost.locator('[data-fact-close-form] button[type=submit]').click();
 await expect(factHost.locator('[data-fact-close-panel]')).toContainText('Задание закрыто');
 const writes7=await page.evaluate(()=>window.__visualQA?.stage7||[]);
 expect(writes7.some(w=>w.name==='fin_task_close')).toBe(true);
 // План-факт задания и итоги заявки.
 await page.getByRole('tab',{name:'План/факт',exact:true}).click();
 const taskPf=page.locator('[data-fin-task-economics]');
 await expect(taskPf).toContainText('цифры зафиксированы');
 await expect(taskPf.locator('.pg-table')).toBeVisible();
 if(await branch.getAttribute('aria-expanded')==='false')await branch.click();
 const works=taskPf.locator('[data-tree^="group:jobs:"]');
 if(await works.getAttribute('aria-expanded')==='false')await works.click();
 await expect(workRow(taskPf)).not.toContainText('Нет факта');
 const details=taskPf.locator('[data-fin-work-details]').first();
 await details.click();
 await expect(taskPf.locator('.pg-card').first()).toContainText('Команда');
 await expect(details).toHaveAttribute('aria-expanded','true');
 await details.click();
 await expect(taskPf.locator('[data-fin-open-catalog]')).toHaveAttribute('href','#/catalog/works');
 const circle=taskPf.locator('[data-tree^="circle:"]').first();
 await expect(circle).toHaveAttribute('aria-expanded','true');
 const road=taskPf.locator('[data-tree^="art:"]').first();
 if(await road.getAttribute('aria-expanded')==='false')await road.click();
 await taskPf.locator('[data-tree^="side:"][data-tree$=":0:cost"]').first().click();
 await expect(taskPf.locator('.pg-card').filter({hasText:'Маршрут машины'})).toContainText('пробега');
 await expect(taskPf.locator('[data-fin-open-fact]')).toHaveCount(0);
 await auditApplicationDesign(page);
 await taskPf.locator('.pg-table').scrollIntoViewIfNeeded();
 await page.screenshot({path:info.outputPath('stage7-task-plan-fact.png')});
 await page.evaluate(id=>{location.hash='#/job/'+id+'/estimate';},fixtureIDs.job);
 const totals=page.locator('[data-fin-request-plan-fact]');
 await expect(totals.locator('.pg-row.root')).toContainText('Вся заявка');
 await expect(totals.locator('.pg-row.root .pg-f.empty')).toHaveCount(0);
 await expect(totals.locator('.pg-row').filter({has:page.locator('[data-fin-open-task]')}).first()).toContainText('Закрыто');
 await expect(totals.locator('.pg-row').filter({has:page.locator('[data-fin-open-trip]')}).first()).toContainText('Принят');
 await totals.locator('[data-tree="more:volume"]').click();
 await expect(totals.locator('#pf-request-volume')).toContainText('Трудозатраты');
 await auditApplicationDesign(page);
 // Measure the gaps between the three amounts of every visible group.
 const gap=await totals.locator('.pg-row .pg-g:not(.empty):visible').evaluateAll(groups=>{
   const read=el=>{const range=document.createRange();range.selectNodeContents(el);return range.getBoundingClientRect()};
   return groups.flatMap(group=>{
    const cells=Array.from(group.children).slice(1,4);
    return cells.slice(1).map((cell,i)=>read(cell).left-read(cells[i]).right);
   });
 });
 expect(gap.length).toBeGreaterThan(3);
 expect(Math.min(...gap)).toBeGreaterThanOrEqual(8);
 const centerSection=async selector=>{
  await totals.evaluate((host,query)=>host.querySelector(query).scrollIntoView({block:'center',behavior:'instant'}),selector);
  await expect(totals.locator(selector)).toBeInViewport();
 };
 await centerSection('.pg-row.root');
 await page.screenshot({path:info.outputPath('stage7-request-amounts.png')});
 await totals.screenshot({path:info.outputPath('stage7-request-totals.png')});
 await centerSection('#pf-request-volume');
 const overflow=await totals.locator('.pg-table').evaluateAll(boxes=>boxes.map(el=>el.scrollWidth-el.clientWidth));
 expect(overflow.length).toBeGreaterThan(0);
 expect(Math.max(...overflow)).toBeLessThanOrEqual(1);
 await page.screenshot({path:info.outputPath('stage7-request-lists.png')});
 await totals.locator('[data-fin-open-task]').first().click();
 await expect(page.locator('.view-order.active [data-fin-task-economics] .pg-table')).toBeVisible();
 expect(errors).toEqual([]);
});

test('stage 6: late closure uses GPS return and a reviewed correction survives acceptance',async({page},info)=>{
 test.setTimeout(90000);
 const errors=await reviewTrip(page,info,'late');
 const dialog=page.locator('dialog.fin-accept-dialog');
 const header=page.locator('[data-journal-trip] .workflow-gps-facts').first();
 const period=dialog.locator('[data-accept-period]');
 const nights=dialog.locator('[data-accept-nights]');
 const days=dialog.locator('.fin-kpi-card').filter({hasText:'Дни'}).locator('dd');
 await expect(header).toContainText('17:46');
 await expect(period).toContainText('по GPS на базе');
 await expect(period).toContainText('Запись закрыта 8 окт');
 await expect(days).toHaveText('1');
 await expect(nights).toHaveValue('0');
 await dialog.locator('[data-accept-zero]').check();
 const adjust=async()=>{
  await period.locator('[data-accept-edit-return]').click();
  const input=period.locator('[data-accept-return]');
  await expect(input).toHaveValue('2026-10-05T17:46');
  await expect(dialog.locator('[data-accept-confirm]')).toBeDisabled();
  await input.fill('2026-10-05T17:00');
  expect(await input.evaluate(el=>el.validity.rangeUnderflow)).toBeTruthy();
  await input.fill('2026-10-06T00:10');
  await page.screenshot({path:info.outputPath('stage6-return.png')});
  await period.locator('[data-accept-apply-return]').click();
  await expect(period).toContainText('вручную');
  await expect(days).toHaveText('2');
  await expect(nights).toHaveValue('1');
 };
 await adjust();
 await period.locator('[data-accept-reset-return]').click();
 await expect(days).toHaveText('1');
 await expect(nights).toHaveValue('0');
 await adjust();
 await nights.fill('0');
 await nights.blur();
 await expect(period).toContainText('вручную');
 await dialog.locator('[data-accept-confirm]').click();
 await dialog.locator('[data-accept-done]').click();
 await expect(header).toContainText('00:10');
 const writes=await page.evaluate(()=>window.__visualQA.stage6.filter(c=>c.name==='fin_trip_accept'));
 expect(writes.map(c=>c.args)).toEqual([expect.objectContaining({p_return_local:'2026-10-06T00:10',p_fact_nights:0})]);
 expect(errors).toEqual([]);
});
