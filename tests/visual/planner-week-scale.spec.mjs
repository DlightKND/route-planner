import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';
import {mkdirSync} from 'node:fs';
// Неделя шкалой (п. 18): дни колонками на одной шкале часов, у каждого дня — дорожки людей и загрузка.
// Бруски переносятся между днями, события создаются и тянутся, как в дне; протянуть в другой день — отсутствие.
// На телефоне неделя остаётся списком (planner-week-facts.spec).
async function boot(page,info,{role='admin',scenario=true,slider='30',layout='.pw-week-scale'}={}){
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
 await page.clock.install({time:new Date('2026-10-05T10:00Z')});
 await page.addInitScript(installMockBackend,{role,theme:info.project.metadata.theme,canonicalPlanner:scenario});
 await page.addLocatorHandler(page.locator('#todayOverlay.on #todayLater'),b=>b.click());
 await page.goto('/#/schedule');
 await expect(page.locator('.pw-calendar').first()).toBeVisible();
 // Узкий экран (телефон, планшет в портрете) — режим телефона: там неделя списком.
 test.skip(await page.locator('.pw-root.pw-mobile').count()>0,'в режиме телефона неделя — списком');
 await page.locator('[data-pw=period]:visible').first().click();const d=page.locator('#pw-dialog');
 await d.locator('[name=from]').fill('2026-10-05');await d.locator('[name=to]').fill('2026-10-11');await d.locator('[type=submit]').click();await expect(d).toHaveCount(0);
 if(!await page.locator('[data-pw-scale]').filter({visible:true}).count())await page.locator('[data-pw=scale]').filter({visible:true}).first().click();
 await page.locator('[data-pw-scale]').filter({visible:true}).first().evaluate((el,value)=>{el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));},slider);
 const close=page.locator('.pw-zoom [data-pw-dialog-close]').filter({visible:true}).first();if(await close.count())await close.click();
 await expect(page.locator(layout).first()).toBeVisible();
 const context=page.locator('[data-pw=context-close]').filter({visible:true}).first();if(await context.count())await context.click();
 return errors;
}
async function capture(page,info,name){const dir='test-results/planner-week-scale/'+info.project.name;mkdirSync(dir,{recursive:true});await page.screenshot({path:dir+'/'+name+'.png'});}
// Точка в дорожке дня: номер дорожки, час — по data-start и data-scale столбца.
const at=(page,date,lane,hour,dy=2)=>page.locator(`.pw-week-col[data-date="${date}"]`).evaluate((col,[lane,hour,dy])=>{const l=col.querySelectorAll('.pw-lane')[lane].getBoundingClientRect(),top=col.getBoundingClientRect().top;return {x:l.left+l.width*.7,y:top+(hour-Number(col.dataset.start))*Number(col.dataset.scale)+dy};},[lane,hour,dy]);

test('planner week scale: days are columns on one hour scale with a lane and a load per person, now and weekends',async({page},info)=>{
 const errors=await boot(page,info),week=page.locator('.pw-week-scale');
 await expect(week.locator('.pw-week-range')).toHaveText('Неделя05.10–11.10');
 const cols=week.locator('.pw-week-col');await expect(cols).toHaveCount(7);await expect(cols.first().locator('.pw-lane')).toHaveCount(2);
 expect(await cols.evaluateAll(list=>new Set(list.map(c=>c.dataset.start+'–'+c.dataset.end+'@'+c.dataset.scale)).size)).toBe(1);
 await expect(week.locator('.pw-week-day-head[data-closed=true]')).toHaveCount(2);
 await expect(week.locator('.pw-week-day-head[data-today=true] .pw-today-chip')).toHaveText('сегодня');
 await expect(week.locator('.pw-week-load')).toHaveCount(10);await expect(week.locator('.pw-week-load[data-person]').first()).toHaveAttribute('title',/Анна Смирнова: .* из .* ч/);
 await expect(week.locator('.pw-week-col[data-date="2026-10-05"] .pw-week-now')).toHaveCount(1);await expect(week.locator('.pw-week-now-label')).toHaveText('13:00');
 // Брусок стоит по времени своего дня внутри дорожки человека; подпись — время без дня недели.
 const placed=await week.locator('.pw-week-col[data-date="2026-10-05"] .pw-plan:not(.pw-road)').first().evaluate(el=>{const col=el.closest('.pw-week-col'),lane=el.closest('.pw-lane').getBoundingClientRect(),box=el.getBoundingClientRect();return {top:box.top-col.getBoundingClientRect().top,expected:(9-Number(col.dataset.start))*Number(col.dataset.scale),inside:box.left>=lane.left-.5&&box.right<=lane.right+.5,clock:el.querySelector('.event-clock')?.textContent.trim()};});
 expect(placed.top).toBeCloseTo(placed.expected,0);expect(placed.inside).toBe(true);expect(placed.clock).toMatch(/^09–15$|^09$/);
 // Неделя помещается по высоте окна; страница не уезжает вбок.
 const cal=await page.locator('.pw-calendar').evaluate(el=>({sh:el.scrollHeight,h:el.clientHeight}));expect(cal.sh).toBeLessThanOrEqual(cal.h+1);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
 await capture(page,info,'week');expect(errors).toEqual([]);
});

test('planner week scale: narrow lanes stay readable and scroll sideways under a fixed hour axis',async({page},info)=>{
 const errors=await boot(page,info,{scenario:'events'});
 const metrics=await page.locator('.pw-calendar').evaluate(el=>{const lanes=[...el.querySelectorAll('.pw-week-scale .pw-lane')].map(l=>l.getBoundingClientRect().width);return {min:Math.min(...lanes),sw:el.scrollWidth,w:el.clientWidth};});
 expect(metrics.min).toBeGreaterThanOrEqual(55.5);
 if(metrics.sw>metrics.w+1){
  expect(metrics.min).toBeGreaterThanOrEqual(63.5);
  await page.locator('.pw-calendar').evaluate(el=>{el.scrollLeft=200;});
  const sticky=await page.locator('.pw-calendar').evaluate(el=>{const cal=el.getBoundingClientRect(),axis=el.querySelector('.pw-week-scale .pw-time-axis').getBoundingClientRect(),range=el.querySelector('.pw-week-range').getBoundingClientRect();return {axis:axis.left-cal.left,range:range.left-cal.left};});
  expect(sticky.axis).toBeCloseTo(0,0);expect(sticky.range).toBeCloseTo(0,0);
  await capture(page,info,'narrow-scrolled');await page.locator('.pw-calendar').evaluate(el=>{el.scrollLeft=0;});
 }
 // Шапка дня не наезжает сама на себя: подпись дня целиком внутри своей ячейки.
 const heads=await page.locator('.pw-week-day-head').evaluateAll(list=>list.map(h=>{const box=h.getBoundingClientRect(),label=h.querySelector('.pw-week-disclosure').getBoundingClientRect();return label.left>=box.left-.5&&label.right<=box.right+.5;}));
 expect(heads).toEqual(Array(7).fill(true));
 // Время в бруске не обрезается посередине: целиком, только начало или (самый узкий брусок с «⚠ 1») не видно вовсе.
 const clocks=await page.locator('.pw-week-scale .pw-plan .event-clock').evaluateAll(list=>list.filter(c=>c.getClientRects().length&&c.clientWidth>0).map(c=>c.scrollWidth<=c.clientWidth+1));
 expect(clocks.every(Boolean)).toBe(true);
 expect(errors).toEqual([]);
});

test('planner week scale: a click selects in the week; a bar moves to another day and hour with one write',async({page},info)=>{
 test.skip(!!info.project.use.hasTouch,'перенос мышью');
 const errors=await boot(page,info);
 const bar=page.locator('.pw-week-col[data-date="2026-10-05"] .pw-plan:not(.pw-road)').first();
 await bar.click();await expect(page.locator('.pw-week-col')).toHaveCount(7);await expect(page.locator('.pw-context')).toContainText('Задание DLS-TSK-01/10/26-101');
 const before=(await page.evaluate(()=>window.__visualQA.plannerWrites)).length,box=await bar.boundingBox(),target=await at(page,'2026-10-07',0,10);
 await page.mouse.move(box.x+box.width/2,box.y+20);await page.mouse.down();await page.mouse.move(target.x,target.y+18,{steps:12});
 await expect(page.locator('.pw-ghost').first()).toBeVisible();await capture(page,info,'move');await page.mouse.up();
 await expect.poll(async()=>(await page.evaluate(()=>window.__visualQA.plannerWrites)).length).toBe(before+1);
 expect(JSON.stringify((await page.evaluate(()=>window.__visualQA.plannerWrites)).at(-1).p_changes)).toContain('2026-10-07');
 await expect(page.locator('.pw-week-col[data-date="2026-10-07"] .pw-plan:not(.pw-road)').first()).toBeVisible();
 await expect(page.locator('.pw-week-col[data-date="2026-10-05"] .pw-plan:not(.pw-road)')).toHaveCount(0);
 expect(errors).toEqual([]);
});

test('planner week scale: drag on an empty place makes an event; into another day — an absence; an event moves by an hour',async({page},info)=>{
 test.skip(!!info.project.use.hasTouch,'протягивание мышью');
 const errors=await boot(page,info,{scenario:'events'});
 let a=await at(page,'2026-10-06',0,13);await page.mouse.move(a.x,a.y);await expect(page.locator('.pw-create-hint-label')).toHaveText('+ 13:00');
 await page.mouse.down();let b=await at(page,'2026-10-06',0,15,-3);await page.mouse.move(b.x,b.y,{steps:8});await expect(page.locator('.pw-event-ghost')).toHaveCount(1);await page.mouse.up();
 const card=page.locator('.pw-event-form');await expect(card).toBeVisible();
 await expect(card.locator('[name=date]')).toHaveValue('2026-10-06');await expect(card.locator('[name=start]')).toHaveValue('13:00');await expect(card.locator('[name=end]')).toHaveValue('15:00');
 await capture(page,info,'event-card');await page.keyboard.press('Escape');await expect(card).toHaveCount(0);
 a=await at(page,'2026-10-06',0,14);await page.mouse.move(a.x,a.y);await page.mouse.down();b=await at(page,'2026-10-08',0,14.5);await page.mouse.move(b.x,b.y,{steps:12});await page.mouse.move(b.x+2,b.y+2,{steps:2});await page.mouse.up();
 const away=page.locator('.pw-absence-dialog');await expect(away).toBeVisible();await expect(away.locator('.pw-head-sub')).toHaveText('Анна Смирнова · 6–8.10');
 await page.keyboard.press('Escape');await expect(away).toHaveCount(0);expect(await page.evaluate(()=>window.__visualQA.eventWrites)).toEqual([]);
 // Событие тянут на час ниже — та же запись, что в дне.
 const report=page.locator('.pw-week-col[data-date="2026-10-06"] .pw-plan.pw-event').filter({hasText:'Отчёт'}).first(),r=await report.boundingBox(),scale=await report.evaluate(el=>Number(el.closest('.pw-week-col').dataset.scale));
 await page.mouse.move(r.x+r.width/2,r.y+r.height/2);await page.mouse.down();await page.mouse.move(r.x+r.width/2,r.y+r.height/2+scale,{steps:10});await page.mouse.up();
 await expect.poll(async()=>(await page.evaluate(()=>window.__visualQA.eventWrites)).length).toBe(1);
 expect((await page.evaluate(()=>window.__visualQA.eventWrites))[0].p_changes[0].parts[0]).toMatchObject({date:'2026-10-06',start:10,end:11.5});
 expect(errors).toEqual([]);
});

test('planner week scale: fact is drawn as the day ribbons in the lane, without the weekly list',async({page},info)=>{
 const errors=await boot(page,info,{scenario:'week-facts'});
 await expect(page.locator('.pw-week-fact-summary')).toHaveCount(0);
 const ribbons=page.locator('.pw-week-scale .pf-ribbon');expect(await ribbons.count()).toBeGreaterThan(0);
 expect(await ribbons.evaluateAll(list=>list.every(el=>{const lane=el.closest('.pw-lane').getBoundingClientRect(),box=el.getBoundingClientRect();return box.left>=lane.left-.5&&box.right<=lane.right+.5;}))).toBe(true);
 await capture(page,info,'facts');
 expect(await page.evaluate(()=>window.__visualQA.plannerWrites)).toEqual([]);expect(errors).toEqual([]);
});

test('planner days side by side: 2–6 days stand as columns in blocks like the week; one day goes back to sections',async({page},info)=>{
 const errors=await boot(page,info,{scenario:'events',slider:'50'});
 // 7 дней периода при масштабе «3 дня»: блоки 3 + 3 + 1, у каждого дня — дорожки людей, люди сверху — сводка.
 const blocks=page.locator('.pw-week-scale');await expect(blocks).toHaveCount(3);await expect(page.locator('[data-pw-scale-label]').filter({visible:true}).first()).toHaveText('3 дня');
 await expect(blocks.first().locator('.pw-week-range')).toHaveText('3 дня05.10–07.10');await expect(blocks.nth(2).locator('.pw-week-range')).toHaveText('1 день11.10');
 expect(await blocks.first().locator('.pw-week-col').evaluateAll(cols=>cols.map(c=>c.dataset.date+':'+c.querySelectorAll('.pw-lane').length))).toEqual(['2026-10-05:2','2026-10-06:2','2026-10-07:2']);
 // Колонки короткого последнего блока той же ширины, что у полных.
 const widths=await blocks.evaluateAll(list=>list.map(b=>Math.round(b.querySelector('.pw-week-col').getBoundingClientRect().width)));expect(Math.max(...widths)-Math.min(...widths)).toBeLessThanOrEqual(1);
 await expect(page.locator('.pw-day')).toHaveCount(0);await expect(page.locator('.pw-crew-head')).toHaveClass(/pw-crew-week/);await expect(page.locator('.pw-time-head')).toHaveText('Люди');
 await capture(page,info,'days-3');
 if(!info.project.use.hasTouch){
  // Протянуть со вторника на среду внутри блока — отсутствие на эти дни.
  const a=await at(page,'2026-10-06',0,14),b=await at(page,'2026-10-07',0,14.5);await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:10});await page.mouse.move(b.x+2,b.y+2,{steps:2});await page.mouse.up();
  const away=page.locator('.pw-absence-dialog');await expect(away).toBeVisible();await expect(away.locator('.pw-head-sub')).toHaveText('Анна Смирнова · 6–7.10');await page.keyboard.press('Escape');await expect(away).toHaveCount(0);
 }
 // Один день — снова секции дней друг под другом.
 await page.locator('[data-pw-scale]').filter({visible:true}).first().evaluate(el=>{el.value='74';el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));});
 await expect(page.locator('.pw-week-scale')).toHaveCount(0);await expect(page.locator('.pw-day')).toHaveCount(7);
 expect(await page.evaluate(()=>window.__visualQA.eventWrites)).toEqual([]);expect(errors).toEqual([]);
});
