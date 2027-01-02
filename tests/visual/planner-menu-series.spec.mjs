import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';
import {mkdirSync} from 'node:fs';
// Этап 2b: меню правой кнопкой (п. 23) и повтор событий (п. 20, 27). Сценарий мок-бэкенда «menu»:
// пятиминутка по вторникам 8:30–9:00 (серия до 3.11) и задание DLS-TSK-01/10/26-108 без размещения.
async function boot(page,info,role='admin'){
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
 await page.clock.install({time:new Date('2026-10-05T10:00Z')});await page.addInitScript(installMockBackend,{role,theme:info.project.metadata.theme,canonicalPlanner:'menu'});
 await page.goto('/#/schedule');if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();await expect(page.locator('.pw-calendar').first()).toBeVisible();return errors;
}
async function capture(page,info,name){const dir='test-results/planner-menu/'+info.project.name;mkdirSync(dir,{recursive:true});await page.screenshot({path:dir+'/'+name+'.png'});}
const writes=page=>page.evaluate(()=>window.__visualQA.eventWrites);
const menu=page=>page.locator('.pw-context-menu');
// Точка на пустом месте дорожки: день и дорожка по номеру, час — по data-start и data-scale дня.
async function spot(page,day,lane,hour){
 await page.locator('.pw-day').nth(day).locator('.pw-lane').nth(lane).scrollIntoViewIfNeeded();
 return page.locator('.pw-day').nth(day).evaluate((el,[lane,hour])=>{const body=el.querySelector('.pw-day-body').getBoundingClientRect(),l=el.querySelectorAll('.pw-lane')[lane].getBoundingClientRect(),cal=document.querySelector('.pw-calendar');cal.scrollTop+=body.top+(hour-Number(el.dataset.start))*Number(el.dataset.scale)-cal.getBoundingClientRect().top-cal.clientHeight/2;const next=el.querySelector('.pw-day-body').getBoundingClientRect();return {x:l.left+l.width*.62,y:next.top+(hour-Number(el.dataset.start))*Number(el.dataset.scale)+4};},[lane,hour]);
}
async function rightClick(page,day,lane,hour){const p=await spot(page,day,lane,hour);await page.waitForTimeout(300);await page.mouse.click(p.x,p.y,{button:'right'});await expect(menu(page)).toBeVisible();}
const series=page=>page.locator('.pw-plan.pw-event[data-event-kind=meeting]').filter({hasText:'Пятиминутка'});

test.beforeEach(async({},info)=>{test.skip(!!info.project.use.hasTouch,'меню правой кнопкой — для мыши и клавиатуры; на телефоне — долгое нажатие и лист события');});

test('planner menu: right click on an empty place offers events from that hour, absence, task placement and day hours',async({page},info)=>{
 const errors=await boot(page,info);
 await rightClick(page,1,0,14);
 await expect(menu(page).locator('.pw-context-menu-head')).toHaveText('Вт 6.10 · 14:00 · Анна Смирнова');
 await expect(menu(page).locator('[data-pw=menu-event]')).toHaveText(['Офисная работа','Совещание','Обучение','Работа на складе']);
 await expect(menu(page).locator('[data-pw=menu-absence]').first()).toHaveText('Отсутствие с 14:00…');
 await expect(menu(page).locator('[data-pw=menu-place]').filter({hasText:'DLS-TSK-01/10/26-108'})).toContainText('Профилактика насосной станции');
 await expect(menu(page).locator('[data-pw=menu-workday]')).toHaveText('Рабочие часы дня…');
 const box=await menu(page).boundingBox(),view=page.viewportSize();expect(box.y).toBeGreaterThanOrEqual(0);expect(box.y+box.height).toBeLessThanOrEqual(view.height+1);
 await capture(page,info,'place-menu');
 await page.keyboard.press('Escape');await expect(menu(page)).toHaveCount(0);
 // «Совещание» — карточка с 14:00; «Каждую неделю» до 27.10 — четыре события одной операцией.
 await rightClick(page,1,0,14);await menu(page).locator('[data-pw=menu-event][data-kind=meeting]').click();
 const card=page.locator('.pw-event-dialog');await expect(card).toBeVisible();
 await expect(card.locator('[name=kind]:checked')).toHaveValue('meeting');await expect(card.locator('[name=start]')).toHaveValue('14:00');
 await card.locator('[name=repeat]').selectOption('weekly');await card.locator('[name=until]').fill('2026-10-27');
 await expect(card.locator('[data-event-repeat]')).toHaveText('4 события: Вт 6.10 — Вт 27.10');
 await capture(page,info,'repeat-card');
 await card.locator('[type=submit]').click();await expect(card).toHaveCount(0);
 const last=(await writes(page)).at(-1);expect(last.p_reason).toBe('Новая серия событий');
 expect(last.p_changes.map(c=>c.parts[0].date)).toEqual(['2026-10-06','2026-10-13','2026-10-20','2026-10-27']);
 expect(new Set(last.p_changes.map(c=>c.event.series_id)).size).toBe(1);
 await expect(page.locator('.pw-plan.pw-event[data-start="14"]').first()).toHaveAttribute('aria-label',/повторяется/);
 expect(errors).toEqual([]);
});

test('planner menu: a series event is deleted with the following ones and Ctrl + Z brings them back',async({page},info)=>{
 const errors=await boot(page,info);
 const bar=series(page).first();await bar.scrollIntoViewIfNeeded();await bar.click({button:'right'});
 await expect(menu(page)).toBeVisible();
 expect(await menu(page).locator('button').evaluateAll(list=>list.map(b=>b.dataset.pw))).toEqual(['event-edit','event-copy','layout-history','event-delete','event-delete-following']);
 await expect(page.locator('.pw-context .pw-entity-series')).toHaveText('Повторяется каждую неделю');
 await capture(page,info,'event-menu');
 await menu(page).locator('[data-pw=event-delete-following]').click();
 await expect(series(page)).toHaveCount(0);
 expect((await writes(page)).at(-1).p_changes).toEqual([{source_key:'event:41000000-0000-4000-8000-000000000010',expected_revision:1,delete:true,scope:'following'}]);
 await page.keyboard.press('Control+z');await expect(series(page)).toHaveCount(2);
 expect((await writes(page)).at(-1).p_changes.map(c=>c.parts[0].date)).toEqual(['2026-10-06','2026-10-13','2026-10-20','2026-10-27','2026-11-03']);
 expect(errors).toEqual([]);
});

test('planner menu: places a task without placement on the chosen day; the automation finds the time',async({page},info)=>{
 const errors=await boot(page,info);
 await rightClick(page,1,1,13);
 await menu(page).locator('[data-pw=menu-place]').filter({hasText:'DLS-TSK-01/10/26-108'}).click();
 const ok=page.getByRole('button',{name:'Разместить',exact:true});await expect(ok).toBeVisible();
 await expect(page.getByText('Задание DLS-TSK-01/10/26-108 начнётся 06.10, исполнитель — Иван Коваленко.',{exact:false})).toBeVisible();
 await ok.click();
 await expect(page.locator('.pw-plan').filter({hasText:'DLS-TSK-01/10/26-108'}).first()).toBeVisible();
 expect(await page.evaluate(()=>window.__visualQA.placeWrites.at(-1))).toMatchObject({p_id:'20000000-0000-4000-8000-000000000008',p_date_from:'2026-10-06',p_date_to:'2026-10-16',p_engineer_ids:['00000000-0000-4000-8000-000000000003'],p_lead_engineer:'00000000-0000-4000-8000-000000000003'});
 await capture(page,info,'placed');
 expect(errors).toEqual([]);
});

test('planner menu: Shift + F10 on a bar opens its menu, arrows move, Esc returns the focus; the week menu is for the whole day',async({page},info)=>{
 const errors=await boot(page,info);
 const bar=series(page).first();await bar.scrollIntoViewIfNeeded();await bar.focus();
 await page.keyboard.press('Shift+F10');await expect(menu(page)).toBeVisible();
 await expect(menu(page).locator('button').first()).toBeFocused();
 await page.keyboard.press('ArrowDown');await expect(menu(page).locator('[data-pw=event-copy]')).toBeFocused();
 await page.keyboard.press('Escape');await expect(menu(page)).toHaveCount(0);await expect(bar).toBeFocused();
 // Неделя: правой кнопкой по ячейке дня — без часа: «Отсутствие на день…».
 await page.locator('[data-pw=period]:visible').first().click();const d=page.locator('#pw-dialog');
 await d.locator('[name=from]').fill('2026-10-05');await d.locator('[name=to]').fill('2026-10-11');await d.locator('[type=submit]').click();
 for(let i=0;i<10&&!await page.locator('.pw-week-day').first().isVisible();i++)await page.getByRole('button',{name:'Уменьшить масштаб',exact:true}).filter({visible:true}).first().click();
 const cell=page.locator('.pw-week-day[data-date="2026-10-08"] .pw-week-day-lane').first();await cell.scrollIntoViewIfNeeded();
 const box=await cell.boundingBox();await page.mouse.click(box.x+box.width-12,box.y+box.height-8,{button:'right'});
 // Неделя шкалой — с часом, как день; список недели на телефоне — на весь день.
 if(await page.locator('.pw-week-scale').count()){
  await expect(menu(page).locator('.pw-context-menu-head')).toHaveText(/^Чт 8\.10 · \d\d:\d\d · Анна Смирнова$/);
  // Щелчок у низа дорожки — в запасе после рабочего окна: «с часа» не предлагается, только на день.
  await expect(menu(page).locator('[data-pw=menu-absence]')).toHaveText(['Отсутствие на день…']);
 }else{
  await expect(menu(page).locator('.pw-context-menu-head')).toHaveText('Чт 8.10 · Анна Смирнова');
  await expect(menu(page).locator('[data-pw=menu-absence]')).toHaveText(['Отсутствие на день…']);
 }
 expect(errors).toEqual([]);
});
