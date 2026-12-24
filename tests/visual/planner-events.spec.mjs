import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';
import {mkdirSync} from 'node:fs';
// События графика (п. 19–22, 25, 26, 30): протянуть по пустому месту — карточка — событие;
// перенос, растягивание, копия с Alt, Del и Ctrl + Z; на телефоне и планшете — долгое нажатие.
async function boot(page,info,role='admin'){
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());await page.clock.install({time:new Date('2026-10-05T10:00Z')});await page.addInitScript(installMockBackend,{role,theme:info.project.metadata.theme,canonicalPlanner:'events'});await page.goto('/#/schedule');if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();await expect(page.locator('.pw-plan.pw-event').first()).toBeVisible();return errors;
}
async function capture(page,info,name){const dir='test-results/planner-events/'+info.project.name;mkdirSync(dir,{recursive:true});await page.screenshot({path:dir+'/'+name+'.png'});}
const writes=page=>page.evaluate(()=>window.__visualQA.eventWrites);
// Точка на пустом месте дорожки: день и дорожка по номеру, час — по data-start и data-scale дня.
async function spot(page,day,lane,hour){
 await page.locator('.pw-day').nth(day).locator('.pw-lane').nth(lane).scrollIntoViewIfNeeded();
 return page.locator('.pw-day').nth(day).evaluate((el,[lane,hour])=>{const body=el.querySelector('.pw-day-body').getBoundingClientRect(),l=el.querySelectorAll('.pw-lane')[lane].getBoundingClientRect(),cal=document.querySelector('.pw-calendar');cal.scrollTop+=body.top+(hour-Number(el.dataset.start))*Number(el.dataset.scale)-cal.getBoundingClientRect().top-cal.clientHeight/2;const next=el.querySelector('.pw-day-body').getBoundingClientRect();return {x:l.left+l.width*.62,y:next.top+(hour-Number(el.dataset.start))*Number(el.dataset.scale)+2};},[lane,hour]);
}
async function center(locator){await locator.evaluate(el=>{const cal=document.querySelector('.pw-calendar'),box=el.getBoundingClientRect(),view=cal.getBoundingClientRect();cal.scrollTop+=box.top+box.height/2-(view.top+view.height/2);});}
async function hold(page,{x,y}){const cdp=await page.context().newCDPSession(page);await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});await page.waitForTimeout(650);await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});}
// Видимые строки карточки события не наезжают друг на друга.
const overlaps=page=>page.locator('.pw-day .pw-plan.pw-event').evaluateAll(cards=>cards.flatMap(card=>{
 const box=card.getBoundingClientRect(),visible=els=>els.filter(e=>getComputedStyle(e).display!=='none'&&e.getClientRects().length&&!e.classList.contains('pw-event-edge')).map(e=>({e,r:e.getBoundingClientRect()})).filter(({r})=>r.height>0&&r.width>0&&r.top<box.bottom-1&&r.left<box.right-1);
 const groups=[visible([...card.children]),...[...card.querySelectorAll('.pw-event-time')].map(row=>visible([...row.children]))],bad=[];
 for(const items of groups)for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++){const a=items[i].r,b=items[j].r;if(a.left<b.right-1&&b.left<a.right-1&&a.top<b.bottom-1&&b.top<a.bottom-1)bad.push(card.dataset.key+':'+items[i].e.className+'×'+items[j].e.className);}
 return bad;
}));

test('planner events: cards read cleanly, office time is in the lane head, overlaps reach the review queue',async({page},info)=>{
 const errors=await boot(page,info);
 expect(await overlaps(page)).toEqual([]);
 const training=page.locator('.pw-plan.pw-event[data-event-kind=training]').first();
 await expect(training).toHaveAttribute('data-conflict','busy');await expect(training).toHaveAttribute('aria-label',/Обучение · Обучение: новый контроллер/);
 const head=page.locator('.pw-crew .pw-load-office').first();if(await head.isVisible())await expect(head).toHaveText(' · офис 2:30');
 const queue=page.locator('[data-pw=overview]').filter({visible:true}).first();if(await queue.getAttribute('aria-expanded')!=='true')await queue.click();
 await expect(page.locator('.pw-queue-row[data-queue=conflict-busy]')).toContainText('Иван Коваленко · 05.10, 10:00–11:30');
 await capture(page,info,'cards');expect(errors).toEqual([]);
});

test('planner events: drag on an empty place, name it, create; Del removes and Ctrl + Z brings it back',async({page},info)=>{
 test.skip(!!info.project.use.hasTouch,'drag with a mouse; touch screens create by a long press');
 const errors=await boot(page,info),from=await spot(page,1,0,14),to=await spot(page,1,0,15.5);
 await page.mouse.move(from.x,from.y);await expect(page.locator('.pw-create-hint-label')).toHaveText('+ 14:00');
 await page.mouse.down();await page.mouse.move(to.x,to.y-4,{steps:8});
 await expect(page.locator('.pw-event-ghost-label').first()).toHaveText('14:00–15:30 · 1:30');await capture(page,info,'drag');
 await page.mouse.up();
 const card=page.locator('.pw-event-dialog');await expect(card).toBeVisible();await expect(card.locator('.pw-head-sub')).toHaveText('Вт 6.10 · 14:00–15:30 · 1 ч 30 мин');
 await expect(card.locator('[name=title]')).toBeFocused();await page.keyboard.type('Отчёт по ТО');await capture(page,info,'card');await page.keyboard.press('Enter');
 await expect(card).toBeHidden();
 const created=page.locator('.pw-plan.pw-event').filter({hasText:'Отчёт по ТО'});await expect(created).toBeVisible();await expect(created).toHaveAttribute('data-state','primary');
 expect((await writes(page))[0].p_changes[0]).toMatchObject({expected_revision:0,parts:[{date:'2026-10-06',start:14,end:15.5}],event:{kind:'office',title:'Отчёт по ТО'}});
 await expect(page.locator('.pw-save-state')).toContainText('Событие создано');await capture(page,info,'created');
 await page.keyboard.press('Delete');await expect(created).toHaveCount(0);
 await page.keyboard.press('Control+z');await expect(page.locator('.pw-plan.pw-event').filter({hasText:'Отчёт по ТО'})).toBeVisible();
 expect((await writes(page)).map(w=>w.p_changes[0].delete||false)).toEqual([false,true,false]);
 expect(errors).toEqual([]);
});

test('planner events: an event moves by its body, stretches by its edge and copies with Alt',async({page},info)=>{
 test.skip(!!info.project.use.hasTouch,'mouse gestures');
 const errors=await boot(page,info),report=page.locator('.pw-plan.pw-event').filter({hasText:'Отчёт по выезду'});
 await center(report);await report.click();await expect(report).toHaveAttribute('data-state','primary');
 const scale=await report.evaluate(el=>Number(el.closest('.pw-day').dataset.scale));let box=await report.boundingBox();
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2,box.y+box.height/2+3*scale,{steps:10});
 await expect(page.locator('.pw-event-ghost-label').first()).toHaveText('12:00–13:30 · 1:30');await page.mouse.up();
 await expect.poll(async()=>(await writes(page)).length).toBe(1);expect((await writes(page))[0].p_changes[0].parts[0]).toMatchObject({start:12,end:13.5});
 await center(report);box=await report.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height-3);await page.mouse.down();await page.mouse.move(box.x+box.width/2,box.y+box.height-3+scale/2,{steps:6});await page.mouse.up();
 await expect.poll(async()=>(await writes(page)).length).toBe(2);expect((await writes(page))[1].p_changes[0].parts[0]).toMatchObject({start:12,end:14});
 await center(report);box=await report.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.keyboard.down('Alt');await page.mouse.move(box.x+box.width/2,box.y+box.height/2+2*scale,{steps:10});
 await expect(page.locator('.pw-event-ghost-label').first()).toContainText('Копия · 14:00–16:00');await page.mouse.up();await page.keyboard.up('Alt');
 await expect.poll(async()=>(await writes(page)).length).toBe(3);expect((await writes(page))[2].p_changes[0]).toMatchObject({expected_revision:0,parts:[{start:14,end:16}],event:{title:'Отчёт по выезду'}});
 await expect(page.locator('.pw-plan.pw-event').filter({hasText:'Отчёт по выезду'})).toHaveCount(2);await capture(page,info,'copied');
 expect(errors).toEqual([]);
});

test('planner events: a long press on an empty place opens the sheet and creates an hour',async({page},info)=>{
 test.skip(!info.project.use.hasTouch,'touch screens only');
 const errors=await boot(page,info),at=await spot(page,1,0,14);await hold(page,at);
 const sheet=page.locator('.pw-event-dialog');await expect(sheet).toBeVisible();await expect(sheet.locator('.pw-head-sub')).toHaveText('Вт 6.10 · 14:00–15:00 · 1 ч');
 await expect(sheet.locator('select:focus')).toHaveCount(0);await capture(page,info,'sheet');
 // Человек поднимает палец и только потом нажимает «Создать».
 await page.waitForTimeout(500);await sheet.locator('[type=submit]').click();await expect(sheet).toBeHidden();
 await expect.poll(async()=>(await writes(page)).length).toBe(1);expect((await writes(page))[0].p_changes[0]).toMatchObject({parts:[{date:'2026-10-06',start:14,end:15}],event:{kind:'office',title:'Офисная работа'}});
 expect(errors).toEqual([]);
});
test('planner events: statistics shows office and meetings as their own part of the load',async({page},info)=>{
 const errors=await boot(page,info);
 await page.locator('[data-pw=mode][data-mode=stats]:visible').first().click();
 const card=page.locator('[data-stat-bullet=load]');
 await expect(card.locator('.pg-b-lane.plan .office-plan').first()).toBeVisible();
 // Обучение 05.10 уже прошло — факт по графику; планёрка и офисная работа 06.10 ещё впереди.
 await expect(card.locator('.pg-b-lane.fact .office-part')).toHaveCount(1);
 await expect(card.locator('.pg-b-said')).toContainText('Офис и совещания 5 ч · 20% плана · прошло 1,5 ч');
 await expect(card.locator('.pg-b-leg')).toContainText('офис и совещания');
 await expect(page.locator('[data-stat-bullet=chrono] .pg-chrono-bars .plan>.office').first()).toBeAttached();
 await page.locator('.stat-screen [data-value=all]').click();
 await expect(page.locator('.stat-work')).toContainText('из них офис 5 ч');
 await expect(page.locator('.stat-work [data-key$=":events"]')).toHaveCount(2);
 await capture(page,info,'statistics-office');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
 expect(errors).toEqual([]);
});
