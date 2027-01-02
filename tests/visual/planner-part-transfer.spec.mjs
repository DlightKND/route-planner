import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';
import {mkdirSync} from 'node:fs';
// Этап 3б: часть задания передаётся другому участнику команды — перетаскиванием на его дорожку или из меню бруска.
// Не из команды задания — отказ с подсказкой, ничего не записывается. Дорогу едут все.
const anna='00000000-0000-4000-8000-000000000002',ivan='00000000-0000-4000-8000-000000000003',oleg='00000000-0000-4000-8000-000000000004';
const mon='2026-10-05',tue='2026-10-06';
async function boot(page,info,{slider=null}={}){
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
 await page.clock.install({time:new Date('2026-10-05T10:00Z')});
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,canonicalPlanner:'transfer'});
 await page.addLocatorHandler(page.locator('#todayOverlay.on #todayLater'),b=>b.click());
 await page.goto('/#/schedule');
 await expect(page.locator('.pw-calendar').first()).toBeVisible();
 test.skip(await page.locator('.pw-root.pw-mobile').count()>0,'на телефоне часть передаётся из меню бруска');
 if(slider){
  if(!await page.locator('[data-pw-scale]').filter({visible:true}).count())await page.locator('[data-pw=scale]').filter({visible:true}).first().click();
  await page.locator('[data-pw-scale]').filter({visible:true}).first().evaluate((el,value)=>{el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));},slider);
  const close=page.locator('.pw-zoom [data-pw-dialog-close]').filter({visible:true}).first();if(await close.count())await close.click();
 }
 const context=page.locator('[data-pw=context-close]').filter({visible:true}).first();if(await context.count())await context.click();
 return errors;
}
const writes=page=>page.evaluate(()=>window.__visualQA.plannerWrites);
const work=(page,date,person,scope='.pw-day')=>page.locator(`${scope}[data-date="${date}"] .pw-plan:not(.pw-road):not(.pw-event)[data-person="${person}"]`);
async function capture(page,info,name){const dir='test-results/planner-part-transfer/'+info.project.name;mkdirSync(dir,{recursive:true});await page.screenshot({path:dir+'/'+name+'.png'});}
// Показать день целиком под шапкой.
async function show(page,date){await page.locator('.pw-calendar').evaluate((cal,date)=>{const day=cal.querySelector(`.pw-day[data-date="${date}"]`),body=day.querySelector('.pw-day-body');cal.scrollTop+=body.getBoundingClientRect().top-cal.getBoundingClientRect().top-(cal.querySelector('.pw-crew-head')?.offsetHeight||0)-(day.querySelector('.pw-day-bar')?.offsetHeight||0)+Number(day.dataset.scale)*(Number(day.dataset.start)<8?8-Number(day.dataset.start):0);},date);}
// Центр видимой части дорожки человека (справа её может закрывать панель задания): тянем по горизонтали, время остаётся.
async function laneX(page,date,person,scope='.pw-day'){return page.locator(`${scope}[data-date="${date}"] .pw-lane[data-person="${person}"]`).first().evaluate(el=>{const r=el.getBoundingClientRect(),panel=[...document.querySelectorAll('.pw-context')].find(n=>n.offsetWidth>0),edge=panel?panel.getBoundingClientRect().left-2:Infinity,right=Math.min(r.right,edge);return r.left+(right-r.left)/2;});}
async function press(page,card){const box=await card.boundingBox(),x=box.x+box.width/2,y=box.y+Math.min(24,box.height/2);await page.mouse.move(x,y);await page.mouse.down();return {x,y};}

test('planner part transfer: drag one day of a crew bar to the other crew member, the rest stays with the crew',async({page},info)=>{
 const errors=await boot(page,info);await show(page,tue);
 await expect(work(page,tue,anna)).toHaveCount(1);await expect(work(page,tue,ivan)).toHaveCount(1);await expect(work(page,tue,oleg)).toHaveCount(0);
 await capture(page,info,'1-before');
 const {y}=await press(page,work(page,tue,anna)),to=await laneX(page,tue,ivan);
 await page.mouse.move(to-20,y,{steps:4});await page.mouse.move(to,y,{steps:4});
 // Предпросмотр: у Анны — «Освободится», у Ивана карточка уже стоит на этом месте.
 await expect(page.locator(`.pw-day[data-date="${tue}"] .pw-lane[data-person="${anna}"] .pw-ghost.leaving`)).toHaveText('Освободится');
 await expect(page.locator('.pw-ghost.invalid')).toHaveCount(0);
 expect(await writes(page)).toEqual([]);await capture(page,info,'2-dragging');
 await page.mouse.up();await expect.poll(async()=>(await writes(page)).length).toBe(1);
 const change=(await writes(page))[0].p_changes[0];expect(change.manual).toBe(true);expect(change.people).toEqual([anna,ivan]);
 expect(change.parts.map(({id,date,start,end,people})=>({id,date,start,end,people}))).toEqual([{id:'work-first',date:mon,start:9,end:15,people:undefined},{id:'work-next',date:tue,start:9,end:12,people:[ivan]}]);
 expect((await writes(page))[0].p_reason).toBe('Передача части другому участнику');
 await expect(work(page,tue,anna)).toHaveCount(0);await expect(work(page,tue,ivan)).toHaveCount(1);await expect(work(page,mon,anna)).toHaveCount(1);
 await expect(work(page,tue,ivan).locator('.pw-part-people')).toHaveText('1 из 2');
 await expect(work(page,tue,ivan)).toHaveAttribute('aria-label',/Эту часть делает 1 из 2: Иван Коваленко/);
 await expect(work(page,tue,ivan)).toHaveAttribute('data-state','primary');
 await expect(work(page,mon,ivan).locator('.pw-part-people')).toHaveCount(0);
 await capture(page,info,'3-after');
 expect(errors).toEqual([]);
});

test('planner part transfer: an engineer outside the task crew gets a refusal and nothing is written',async({page},info)=>{
 const errors=await boot(page,info);await show(page,mon);
 const {y}=await press(page,work(page,mon,anna)),to=await laneX(page,mon,oleg);
 await page.mouse.move(to-20,y,{steps:4});await page.mouse.move(to,y,{steps:4});
 await expect(page.locator(`.pw-day[data-date="${mon}"] .pw-lane[data-person="${oleg}"] .pw-ghost.refusal`)).toHaveText('Не в команде задания');
 await capture(page,info,'4-refusal');
 await page.mouse.up();
 await expect(page.locator('#toast')).toContainText('Олег Петренко не в команде задания DLS-TSK-');await expect(page.locator('#toast')).toContainText('Добавить участника можно в самом задании.');
 expect(await writes(page)).toEqual([]);await expect(page.locator('.pw-ghost')).toHaveCount(0);
 await expect(work(page,mon,anna)).toHaveCount(1);await expect(work(page,mon,oleg)).toHaveCount(0);
 expect(errors).toEqual([]);
});

test('planner part transfer: the bar menu passes a part to a crew member and returns it to the whole crew',async({page},info)=>{
 const errors=await boot(page,info);await show(page,mon);
 await work(page,mon,ivan).click({button:'right'});const menu=page.locator('.pw-context-menu');
 await expect(menu.locator('.pw-menu-caption',{hasText:'Передать эту часть'})).toBeVisible();
 const pass=menu.locator('[data-pw=part-transfer]');await expect(pass).toHaveCount(1);await expect(pass).toContainText('Анна Смирнова');await expect(pass).toContainText('Иван освободится');
 await expect(menu.locator('[data-pw=part-crew]')).toHaveCount(0);await capture(page,info,'5-menu');
 await pass.click();await expect.poll(async()=>(await writes(page)).length).toBe(1);
 expect((await writes(page))[0].p_changes[0].parts.map(p=>p.people)).toEqual([[anna],undefined]);
 await expect(work(page,mon,ivan)).toHaveCount(0);await expect(work(page,mon,anna).locator('.pw-part-people')).toHaveText('1 из 2');
 await work(page,mon,anna).click({button:'right'});
 const back=page.locator('.pw-context-menu [data-pw=part-crew]');await expect(back).toContainText('Вернуть всей команде');await expect(back).toContainText('Анна, Иван');
 await expect(page.locator('.pw-context-menu [data-pw=part-transfer]')).toContainText('Иван Коваленко');
 await capture(page,info,'6-menu-return');
 await back.click();await expect.poll(async()=>(await writes(page)).length).toBe(2);
 expect((await writes(page))[1].p_changes[0].parts.map(p=>p.people)).toEqual([undefined,undefined]);expect((await writes(page))[1].p_reason).toBe('Часть — снова всей команде');
 await expect(work(page,mon,ivan)).toHaveCount(1);await expect(page.locator('.pw-part-people')).toHaveCount(0);
 // Дорогу едут все: у её меню нет передачи части.
 await page.locator(`.pw-day[data-date="${mon}"] .pw-plan.pw-road[data-person="${anna}"]`).first().click({button:'right'});
 await expect(page.locator('.pw-context-menu')).toBeVisible();await expect(page.locator('.pw-context-menu [data-pw=part-transfer]')).toHaveCount(0);
 expect(errors).toEqual([]);
});

test('planner part transfer: in the week scale a day is passed by dragging it into the other lane of that day',async({page},info)=>{
 const errors=await boot(page,info,{slider:'30'});const week=page.locator('.pw-week-scale').first();await expect(week).toBeVisible();
 const card=work(page,tue,anna,'.pw-week-col');await expect(card).toHaveCount(1);
 const {y}=await press(page,card),to=await laneX(page,tue,ivan,'.pw-week-col');
 await page.mouse.move(to-6,y,{steps:4});await page.mouse.move(to,y,{steps:3});
 await expect(page.locator(`.pw-week-col[data-date="${tue}"] .pw-lane[data-person="${anna}"] .pw-ghost.leaving`)).toHaveCount(1);
 await capture(page,info,'7-week-dragging');
 await page.mouse.up();await expect.poll(async()=>(await writes(page)).length).toBe(1);
 expect((await writes(page))[0].p_changes[0].parts.find(p=>p.id==='work-next').people).toEqual([ivan]);
 await expect(work(page,tue,anna,'.pw-week-col')).toHaveCount(0);await expect(work(page,tue,ivan,'.pw-week-col').locator('.pw-part-people')).toHaveText('1/2');
 await capture(page,info,'8-week-after');
 expect(errors).toEqual([]);
});

test('planner part transfer: on the phone the part is passed from the bar menu and the week list shows who does it',async({page},info)=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
 await page.clock.install({time:new Date('2026-10-05T10:00Z')});
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,canonicalPlanner:'transfer'});
 await page.addLocatorHandler(page.locator('#todayOverlay.on #todayLater'),b=>b.click());
 await page.goto('/#/schedule');await expect(page.locator('.pw-calendar').first()).toBeVisible();
 test.skip(await page.locator('.pw-root.pw-mobile').count()===0,'на компьютере часть ещё и перетаскивается — см. тесты выше');
 await show(page,tue);await page.locator('.pw-calendar').evaluate(cal=>{cal.scrollLeft=0;});
 const hit=page.locator(`.pw-day[data-date="${tue}"] .pw-lane[data-person="${anna}"] .pw-plan-hit`).first();if(await hit.count())await hit.click();else await work(page,tue,anna).click();
 await page.locator('[data-pw=part-menu]').filter({visible:true}).first().click();
 const pass=page.locator('[data-pw=part-transfer]').filter({visible:true});await expect(pass).toHaveCount(1);await expect(pass).toContainText('Иван Коваленко');
 await capture(page,info,'9-phone-menu');
 await pass.click();await expect.poll(async()=>(await writes(page)).length).toBe(1);
 expect((await writes(page))[0].p_changes[0].parts.find(p=>p.id==='work-next').people).toEqual([ivan]);
 await expect(work(page,tue,ivan).locator('.pw-part-people')).toHaveText('1 из 2');
 // Неделя списком: строка дня Ивана с меткой «1/2», у Анны этого участка нет.
 if(!await page.locator('[data-pw-scale]').filter({visible:true}).count())await page.locator('[data-pw=scale]').filter({visible:true}).first().click();
 await page.locator('[data-pw-scale]').filter({visible:true}).first().evaluate(el=>{el.value='30';el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));});
 const close=page.locator('[data-pw-dialog-close]').filter({visible:true}).first();if(await close.count())await close.click();
 const list=page.locator(`.pw-week-plan[data-part="work-next"]`);await expect(list).toHaveCount(1);await expect(list).toHaveAttribute('data-person',ivan);await expect(list.locator('.pw-part-people')).toHaveText('1/2');
 await list.scrollIntoViewIfNeeded();await capture(page,info,'10-phone-week');
 expect(errors).toEqual([]);
});
