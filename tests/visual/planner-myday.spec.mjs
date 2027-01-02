import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';
import {mkdirSync} from 'node:fs';
// П. 10: инженер на компьютере — своя дорожка не шире 560 px, справа «Мой день»: день списком и главное действие.
async function boot(page,info,{role='engineer',slider=null}={}){
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
 await page.clock.install({time:new Date('2026-10-05T10:00Z')});
 await page.addInitScript(installMockBackend,{role,theme:info.project.metadata.theme,canonicalPlanner:'myday'});
 await page.addLocatorHandler(page.locator('#todayOverlay.on #todayLater'),b=>b.click());
 await page.goto('/#/schedule');
 await expect(page.locator('.pw-calendar').first()).toBeVisible();
 if(slider){
  if(!await page.locator('[data-pw-scale]').filter({visible:true}).count())await page.locator('[data-pw=scale]').filter({visible:true}).first().click();
  await page.locator('[data-pw-scale]').filter({visible:true}).first().evaluate((el,value)=>{el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));},slider);
  const close=page.locator('.pw-zoom [data-pw-dialog-close]').filter({visible:true}).first();if(await close.count())await close.click();
 }
 return errors;
}
async function capture(page,info,name){const dir='test-results/planner-myday/'+info.project.name;mkdirSync(dir,{recursive:true});await page.screenshot({path:dir+'/'+name+'.png'});}

test('planner my day: an engineer sees the day as a list next to the own lane, the current item carries the main action',async({page},info)=>{
 const errors=await boot(page,info);
 test.skip(await page.locator('.pw-root.pw-mobile').count()>0,'на телефоне «Мой день» не нужен: дорожка там во всю ширину');
 const panel=page.locator('.pw-myday');await expect(panel).toBeVisible();
 await expect(panel.locator('h2')).toHaveText('Мой день');await expect(panel.locator('.pw-myday-head p')).toHaveText(/^Пн, 5 октября · 3 пункта · выезд DLS-TRP-\d\d\/\d\d\/\d\d-\d+$/);
 const items=panel.locator('.pw-myday-item');await expect(items).toHaveCount(3);
 expect(await items.evaluateAll(list=>list.map(i=>[i.querySelector('.pw-myday-time').textContent,i.dataset.kind,i.dataset.phase,!!i.dataset.focus]))).toEqual([['07:00–09:00','road','done',false],['09:00–15:00','work','current',true],['15:00–17:00','road','next',false]]);
 await expect(items.nth(1).locator('.pw-myday-title')).toHaveText(/^DLS-TSK-01\/10\/26-101 · /);await expect(items.nth(1).locator('.pw-myday-sub')).toContainText('на объекте с 10:30');
 await expect(items.nth(2).locator('.pw-myday-title')).toHaveText('Дорога обратно');
 await expect(items.nth(1).getByRole('button',{name:'Начать работу'})).toBeVisible();await expect(panel.getByRole('button',{name:'Начать работу'})).toHaveCount(1);
 // Своя дорожка не шире 560 px, список справа от неё и не наезжает.
 const lane=await page.locator('.pw-day .pw-lane').first().boundingBox(),box=await panel.boundingBox();
 expect(lane.width).toBeLessThanOrEqual(561);expect(box.x).toBeGreaterThanOrEqual(lane.x+lane.width+20);expect(box.width).toBeGreaterThanOrEqual(300);
 await capture(page,info,'1-myday');
 // «Начать работу» переводит задание в работу; дальше — «Внести результат».
 await items.nth(1).getByRole('button',{name:'Начать работу'}).click();
 await expect.poll(()=>page.evaluate(()=>(window.__visualQA.orderTransitions||[]).length)).toBe(1);
 expect((await page.evaluate(()=>window.__visualQA.orderTransitions))[0]).toMatchObject({p_status:'in_progress'});
 await expect(page.locator('.pw-myday-item[data-focus]').getByRole('button',{name:'Внести результат'})).toBeVisible();
 await expect(page.locator('.pw-myday-item[data-focus] .pw-myday-sub')).toContainText('в работе');
 await capture(page,info,'2-started');
 expect(errors).toEqual([]);
});

test('planner my day: a title picks the part on the lane; the list follows the picked day and hides when there is no room',async({page},info)=>{
 const errors=await boot(page,info);
 test.skip(await page.locator('.pw-root.pw-mobile').count()>0,'на телефоне «Мой день» не нужен');
 const panel=page.locator('.pw-myday');await expect(panel).toBeVisible();
 await panel.locator('.pw-myday-item').nth(2).locator('.pw-myday-title').click();
 await expect(page.locator('.pw-day[data-date="2026-10-05"] .pw-plan[data-state=primary]')).toContainText('15:00');
 // Панель записи забирает место справа — список прячется, закрыли панель — вернулся.
 const context=page.locator('.pw-context');
 if(await context.isVisible()){const room=await page.evaluate(()=>{const cal=document.querySelector('.pw-calendar'),host=document.querySelector('#canonicalPlannerHost'),px=n=>parseFloat(host.style.getPropertyValue(n))||0;return cal.clientWidth-px('--pw-gutter')-px('--pw-lanes-width')-56;});
  if(room<300)await expect(panel).toBeHidden();await page.locator('[data-pw=context-close]').filter({visible:true}).first().click();}
 await expect(panel).toBeVisible();
 expect(errors).toEqual([]);
});

test('planner my day: there is no list for an administrator',async({page},info)=>{
 const errors=await boot(page,info,{role:'admin'});
 await expect(page.locator('.pw-myday')).toHaveCount(0);
 expect(errors).toEqual([]);
});

test('planner my day: there is no list in the week scale, where days stand in columns',async({page},info)=>{
 const errors=await boot(page,info,{slider:'30'});
 test.skip(await page.locator('.pw-root.pw-mobile').count()>0,'на телефоне «Мой день» не показывается вовсе');
 await expect(page.locator('.pw-week-scale, .pw-week-list').first()).toBeVisible();await expect(page.locator('.pw-myday')).toBeHidden();
 expect(errors).toEqual([]);
});
