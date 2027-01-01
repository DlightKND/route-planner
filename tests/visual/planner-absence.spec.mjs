import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';
import {mkdirSync} from 'node:fs';
// Отсутствие (этап 2, п. 24 и 28): отпуск штриховкой, протянуть по дням недели — карточка,
// снять Del и вернуть Ctrl + Z, запрос инженера и подтверждение, фонд в статистике.
async function boot(page,info,role='admin'){
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
 await page.clock.install({time:new Date('2026-10-05T10:00Z')});await page.addInitScript(installMockBackend,{role,theme:info.project.metadata.theme,canonicalPlanner:'absence'});
 await page.goto('/#/schedule');if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();await expect(page.locator('.pw-calendar').first()).toBeVisible();return errors;
}
async function capture(page,info,name){const dir='test-results/planner-absence/'+info.project.name;mkdirSync(dir,{recursive:true});await page.screenshot({path:dir+'/'+name+'.png'});}
async function period(page,from,to){
 await page.locator('[data-pw=period]:visible').first().click();const d=page.locator('#pw-dialog');
 await d.locator('[name=from]').fill(from);await d.locator('[name=to]').fill(to);await d.locator('[type=submit]').click();await expect(page.locator('#pw-dialog')).toHaveCount(0);
}
async function week(page){
 for(let i=0;i<10&&!await page.locator('.pw-week-day').first().isVisible();i++){
  const zoom=page.getByRole('button',{name:'Уменьшить масштаб',exact:true}).filter({visible:true}).first();
  if(await zoom.isVisible())await zoom.click();else{await page.locator('[data-pw-scale]').first().evaluate(el=>{el.value='0';el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));});}
 }
 await expect(page.locator('.pw-week-day').first()).toBeVisible();
}
const writes=page=>page.evaluate(()=>window.__visualQA.absenceWrites||[]);
// Список недели (телефон) рисует отсутствие плашкой дня, неделя шкалой — штриховкой в дорожке, как день.
const absent=(page,filter='')=>page.locator(`:is(.pw-week-absence,.pw-week-scale .pw-absence)${filter}`);
const lane=(page,date,index)=>page.locator(`.pw-week-day[data-date="${date}"] .pw-week-day-lane`).nth(index);
async function drag(page,index,from,to){
 const point=async date=>{const target=lane(page,date,index);await target.scrollIntoViewIfNeeded();const box=await target.boundingBox();return {x:box.x+box.width*.5,y:box.y+box.height-10};};
 const a=await point(from);await page.mouse.move(a.x,a.y);await page.mouse.down();const b=await point(to);await page.mouse.move((a.x+b.x)/2,(a.y+b.y)/2,{steps:4});await page.mouse.move(b.x,b.y,{steps:6});await page.mouse.up();
}

test('planner absence: a vacation is hatched, makes the fund smaller and puts the work on it into the queue',async({page},info)=>{
 const errors=await boot(page,info);await period(page,'2026-10-05','2026-10-11');await week(page);
 const vacation=absent(page,'[data-reason=vacation]');await expect(vacation).toHaveCount(3);
 await expect(vacation.first()).toHaveAttribute('aria-label','Отпуск · Иван Коваленко · 7–9.10');
 await expect(absent(page,'[data-requested=true]')).toContainText(/Запрос: отгул/i);
 const ivan=page.locator('.pw-crew').nth(1);if(await ivan.isVisible())await expect(ivan).toContainText('отсутствие 27:00');
 const queue=page.locator('[data-pw=overview]').filter({visible:true}).first();if(await queue.getAttribute('aria-expanded')!=='true')await queue.click();
 await expect(page.locator('.pw-queue-row[data-queue=conflict-absence]')).toContainText('DLS-TSK-01/10/26-102 · Иван Коваленко · 08.10');
 await expect(page.locator('[data-queue=absence-requests]')).toContainText('Анна Смирнова · отгул 09.10 с 14:00');
 await capture(page,info,'week');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
 expect(errors).toEqual([]);
});

test('planner absence: drag over days of a week, pick the reason, mark; Del removes it and Ctrl + Z brings it back',async({page},info)=>{
 test.skip(!!info.project.use.hasTouch,'drag with a mouse');
 const errors=await boot(page,info);await period(page,'2026-10-05','2026-10-11');await week(page);
 await drag(page,0,'2026-10-07','2026-10-08');
 const card=page.locator('.pw-absence-dialog');await expect(card).toBeVisible();
 await expect(card.locator('.pw-head-sub')).toHaveText('Анна Смирнова · 7–8.10');
 await expect(card.locator('.pw-absence-days')).toContainText('2 рабочих дня · 18:00 ч');
 await expect(card.locator('.pw-absence-ok')).toContainText('Фонд за период: 45:00 → 27:00 ч.');
 await capture(page,info,'card');
 await card.locator('[data-absence-reason=sick]').click();await card.locator('[type=submit]').click();
 await expect(card).toHaveCount(0);
 expect((await writes(page)).at(-1).p_changes).toEqual([{action:'set',engineer:expect.any(String),from:'2026-10-07',to:'2026-10-08',absence:'sick'}]);
 const sick=absent(page,'[data-reason=sick]');await expect(sick).toHaveCount(2);
 await expect(page.locator('.pw-context')).toContainText('Больничный');
 await page.keyboard.press('Delete');await expect(sick).toHaveCount(0);
 expect((await writes(page)).at(-1).p_changes[0]).toMatchObject({action:'clear',from:'2026-10-07',to:'2026-10-08'});
 await page.keyboard.press('Control+z');await expect(sick).toHaveCount(2);
 expect((await writes(page)).at(-1).p_changes.map(c=>c.action)).toEqual(['restore','restore']);
 expect(errors).toEqual([]);
});

test('planner absence: an engineer requests a day off from the settings of the day',async({page},info)=>{
 const errors=await boot(page,info,'engineer');await period(page,'2026-10-12','2026-10-18');
 // В одно касание — из «Моих действий» в рабочем обзоре; карточка начинается с первого дня периода.
 const queue=page.locator('[data-pw=overview]').filter({visible:true}).first();if(await queue.getAttribute('aria-expanded')!=='true')await queue.click();
 await page.locator('.pw-context [data-pw=absence-new]').click();
 const card=page.locator('.pw-absence-dialog');await expect(card.locator('h2')).toHaveText('Запрос отсутствия');
 await expect(card).toContainText('Запрос уйдёт администратору');await expect(card.locator('.pw-head-sub')).toHaveText('Анна Смирнова · пн 12.10');
 await card.locator('[data-absence-reason=dayoff]').click();
 await capture(page,info,'request');
 await card.locator('[type=submit]').click();await expect(card).toHaveCount(0);
 expect((await writes(page)).at(-1).p_changes[0]).toMatchObject({action:'request',absence:'dayoff',from:'2026-10-12',to:'2026-10-12'});
 await expect(page.locator('[data-pw=absence][data-requested=true][data-date="2026-10-12"]')).toBeAttached();
 // Свой запрос можно отменить, подтвердить — нельзя: на телефоне кнопки в нижней плашке, на компьютере — в панели.
 await expect(page.locator('[data-pw=absence-cancel]').filter({visible:true}).first()).toBeVisible();await expect(page.locator('[data-pw=absence-accept]')).toHaveCount(0);
 expect(errors).toEqual([]);
});

test('planner absence: the admin confirms a request and the statistics show the smaller fund',async({page},info)=>{
 const errors=await boot(page,info);await period(page,'2026-10-05','2026-10-11');
 const queue=page.locator('[data-pw=overview]').filter({visible:true}).first();if(await queue.getAttribute('aria-expanded')!=='true')await queue.click();
 await page.locator('[data-queue=absence-requests]').click();
 const context=page.locator('.pw-context');await expect(context.locator('h2')).toHaveText('Отгул');
 await context.locator('[data-pw=absence-accept]').click();
 await expect(page.locator('[data-pw=absence][data-reason=dayoff][data-requested=false]').first()).toBeAttached();
 expect((await writes(page)).at(-1).p_changes[0]).toMatchObject({action:'accept',from:'2026-10-09',to:'2026-10-09'});
 await page.locator('[data-pw=mode][data-mode=stats]:visible').first().click();
 await expect(page.locator('[data-stat-bullet=load] .pg-b-said')).toContainText('− отсутствие 29 ч');
 await capture(page,info,'stats');
 expect(errors).toEqual([]);
});

test('planner absence: on a phone each day of the week list shows everybody\u2019s load, the vacation by its reason',async({page},info)=>{
 const errors=await boot(page,info);
 test.skip(!await page.locator('.pw-root.pw-mobile').count(),'список недели — в режиме телефона');
 await period(page,'2026-10-05','2026-10-11');await week(page);
 const loads=date=>page.locator(`.pw-week-day[data-date="${date}"] .pw-week-row-loads .pw-week-load`);
 // Кто свободен в этот день, видно без переключения человека: отпуск — причиной, выходной — без загрузки.
 await expect(loads('2026-10-07')).toHaveText([/^АС \d+%$/,'ИК отпуск']);
 await expect(page.locator('.pw-week-day[data-date="2026-10-10"] .pw-week-row-loads')).toHaveCount(0);
 // Строка того, чья дорожка на экране, выделена; переключение человека её переносит.
 await expect(loads('2026-10-07').first()).toHaveAttribute('data-current','true');
 await page.locator('.pw-person-chip').nth(1).click();
 await expect(loads('2026-10-07').nth(1)).toHaveAttribute('data-current','true');await expect(loads('2026-10-07').first()).toHaveAttribute('data-current','false');
 await capture(page,info,'phone-week-loads');expect(errors).toEqual([]);
});

