import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';
import {mkdirSync} from 'node:fs';
// П. 16: лоток «Без размещения» над графиком. Задание тянут на дорожку человека — оно начнётся в этот день,
// время найдёт автоматика. Нельзя (не в команде, после срока, нет часов, в выезде) — подсказка, записи нет.
const anna='00000000-0000-4000-8000-000000000002',ivan='00000000-0000-4000-8000-000000000003';
const id=n=>'20000000-0000-4000-8000-000000000'+n;
async function boot(page,info,{role='admin',slider=null}={}){
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
 await page.clock.install({time:new Date('2026-10-05T10:00Z')});
 await page.addInitScript(installMockBackend,{role,theme:info.project.metadata.theme,canonicalPlanner:'tray'});
 await page.addLocatorHandler(page.locator('#todayOverlay.on #todayLater'),b=>b.click());
 await page.goto('/#/schedule');
 await expect(page.locator('.pw-calendar').first()).toBeVisible();
 test.skip(await page.locator('.pw-root.pw-mobile').count()>0,'на телефоне лотка нет: задания без размещения — в рабочем обзоре и в меню дня');
 if(slider){
  if(!await page.locator('[data-pw-scale]').filter({visible:true}).count())await page.locator('[data-pw=scale]').filter({visible:true}).first().click();
  await page.locator('[data-pw-scale]').filter({visible:true}).first().evaluate((el,value)=>{el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));},slider);
  const close=page.locator('.pw-zoom [data-pw-dialog-close]').filter({visible:true}).first();if(await close.count())await close.click();
 }
 const context=page.locator('[data-pw=context-close]').filter({visible:true}).first();if(await context.count())await context.click();
 return errors;
}
const writes=page=>page.evaluate(()=>window.__visualQA.placeWrites||[]);
const chip=(page,n)=>page.locator(`.pw-tray-chip[data-id="${id(n)}"]`);
async function capture(page,info,name){const dir='test-results/planner-tray/'+info.project.name;mkdirSync(dir,{recursive:true});await page.screenshot({path:dir+'/'+name+'.png'});}
// День целиком под шапкой.
async function show(page,date){await page.locator('.pw-calendar').evaluate((cal,date)=>{const day=cal.querySelector(`.pw-day[data-date="${date}"]`),body=day.querySelector('.pw-day-body');cal.scrollTop+=body.getBoundingClientRect().top-cal.getBoundingClientRect().top-(cal.querySelector('.pw-crew-head')?.offsetHeight||0)-(day.querySelector('.pw-day-bar')?.offsetHeight||0)+Number(day.dataset.scale)*Math.max(0,9-Number(day.dataset.start));},date);}
// Точка в дорожке человека: середина видимой части дорожки, на `hour` часов от начала дня.
async function lanePoint(page,date,person,hour,scope='.pw-day'){return page.locator(`${scope}[data-date="${date}"] .pw-lane[data-person="${person}"]`).first().evaluate((el,hour)=>{const r=el.getBoundingClientRect(),day=el.closest('.pw-day,.pw-week-col'),body=day.querySelector('.pw-day-body')||el,panel=[...document.querySelectorAll('.pw-context')].find(n=>n.offsetWidth>0),right=Math.min(r.right,panel?panel.getBoundingClientRect().left-2:Infinity);return {x:r.left+(right-r.left)/2,y:body.getBoundingClientRect().top+(hour-Number(day.dataset.start))*Number(day.dataset.scale)};},hour);}
async function drag(page,n,point){const box=await chip(page,n).boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2+30,box.y+box.height/2+30,{steps:3});await page.mouse.move(point.x,point.y,{steps:6});}

test('planner tray: tasks without placement wait above the graph, placeable first; a chip opens its task, «Ещё» opens the list',async({page},info)=>{
 const errors=await boot(page,info),tray=page.locator('.pw-tray');
 await expect(tray).toBeVisible();await expect(tray.locator('.pw-tray-count')).toHaveText('6');
 expect(await tray.locator('.pw-tray-chip').evaluateAll(list=>list.map(c=>c.querySelector('b').textContent))).toEqual(['DLS-TSK-01/10/26-109','DLS-TSK-01/10/26-112','DLS-TSK-01/10/26-108','DLS-TSK-01/10/26-111','DLS-TSK-01/10/26-110','DLS-TSK-01/10/26-113']);
 await expect(chip(page,109)).toContainText('Замена фильтров');await expect(chip(page,109).locator('.pw-tray-hours')).toHaveText('2 ч');await expect(chip(page,109).locator('.pw-tray-due')).toHaveText('срок 06.10');
 await expect(chip(page,111).locator('.pw-tray-hours')).toHaveText('2,5 ч');await expect(chip(page,111).locator('.pw-tray-due')).toHaveCount(0);
 await expect(chip(page,110)).toHaveAttribute('data-blocker','hours');await expect(chip(page,110).locator('.pw-tray-tag')).toHaveText('нет часов');
 await expect(chip(page,113)).toHaveAttribute('data-blocker','trip');await expect(chip(page,113).locator('.pw-tray-tag')).toHaveText('в выезде');
 await expect(chip(page,108)).toHaveAttribute('aria-label','Задание DLS-TSK-01/10/26-108 · Профилактика насосной станции · 3 ч · срок 16.10 · перетащите на дорожку человека');
 // Чипы в одну строку: что не поместилось — «Ещё N» сразу за ними; вместе с видимыми — все шесть.
 const visible=await tray.locator('.pw-tray-chip:visible').count(),more=tray.locator('.pw-tray-more');
 expect(visible).toBeGreaterThan(0);if(visible<6)await expect(more).toHaveText('Ещё '+(6-visible));else await expect(more).toBeHidden();
 expect(await page.locator('.pw-chart-caption').evaluate(row=>{const t=row.querySelector('.pw-tray').getBoundingClientRect(),l=row.querySelector('.pf-legend')?.getBoundingClientRect();return !l||t.right<=l.left+1;})).toBe(true);
 expect(await tray.evaluate(t=>{const box=t.querySelector('.pw-tray-chips');return box.scrollWidth<=box.clientWidth+1;})).toBe(true);
 await capture(page,info,'1-tray');
 await chip(page,109).click();await expect(page.locator('.pw-context .pw-entity-head').filter({hasText:'Задание DLS-TSK-01/10/26-109'})).toBeVisible();
 await page.locator('.pw-tray-head').click();
 const list=page.locator('details[data-queue=unplanned]');await expect(list).toHaveAttribute('open','');
 await expect(list).toContainText('DLS-TSK-01/10/26-110 · без срока · нет плановых часов');await expect(list).toContainText('DLS-TSK-01/10/26-113 · без срока · в выезде');
 await expect(list.locator(`[data-pw=entity][data-id="${id(108)}"]`)).toHaveAttribute('data-placeable','true');await expect(list.locator(`[data-pw=entity][data-id="${id(110)}"]`)).not.toHaveAttribute('data-placeable','true');
 await capture(page,info,'2-list');
 expect(await writes(page)).toEqual([]);
 expect(errors).toEqual([]);
});

test('planner tray: a task dragged onto a lane starts that day; the automation finds the time',async({page},info)=>{
 const errors=await boot(page,info);await show(page,'2026-10-06');
 await drag(page,109,await lanePoint(page,'2026-10-06',ivan,11));
 const lane=page.locator(`.pw-day[data-date="2026-10-06"] .pw-lane[data-person="${ivan}"]`);
 await expect(lane).toHaveClass(/pw-lane-drop/);await expect(lane).not.toHaveClass(/invalid/);
 await expect(page.locator('.pw-tray-token small')).toHaveText('Иван Коваленко · 06.10 — время найдёт автоматика');
 await capture(page,info,'3-dragging');
 await page.mouse.up();
 await expect(page.getByText('Задание DLS-TSK-01/10/26-109 начнётся 06.10. Время в этот день найдёт автоматика',{exact:false})).toBeVisible();
 expect(await writes(page)).toEqual([]);
 await page.getByRole('button',{name:'Разместить',exact:true}).click();
 await expect.poll(async()=>(await writes(page)).length).toBe(1);
 expect((await writes(page))[0]).toMatchObject({p_id:id(109),p_date_from:'2026-10-06',p_date_to:'2026-10-06',p_engineer_ids:[ivan],p_lead_engineer:ivan});
 await expect(page.locator('.pw-tray .pw-tray-count')).toHaveText('5');await expect(chip(page,109)).toHaveCount(0);
 const bar=page.locator(`.pw-day[data-date="2026-10-06"] .pw-plan[data-person="${ivan}"]`).filter({hasText:'DLS-TSK-01/10/26-109'});
 await expect(bar).toHaveCount(1);await expect(bar).toContainText('07:00–09:00');await expect(page.locator('.pw-save-state')).toContainText('Задание DLS-TSK-01/10/26-109 — 06.10, 07:00–09:00');
 await page.locator('.pw-calendar').evaluate(cal=>{const day=cal.querySelector('.pw-day[data-date="2026-10-06"]');cal.scrollTop+=day.getBoundingClientRect().top-cal.getBoundingClientRect().top-(cal.querySelector('.pw-crew-head')?.offsetHeight||0);});
 await capture(page,info,'4-placed');
 expect(errors).toEqual([]);
});

test('planner tray: a task that did not fit is dragged from the list «Без размещения» in the overview',async({page},info)=>{
 const errors=await boot(page,info);await show(page,'2026-10-06');
 await page.locator('.pw-tray-head').click();const row=page.locator(`details[data-queue=unplanned] [data-pw=entity][data-id="${id(108)}"]`);await expect(row).toBeVisible();await row.evaluate(el=>el.scrollIntoView({block:'center'}));
 const box=await row.boundingBox(),point=await lanePoint(page,'2026-10-06',anna,11);
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2-40,box.y+box.height/2,{steps:3});await page.mouse.move(point.x,point.y,{steps:8});
 await expect(page.locator('.pw-tray-token small')).toHaveText('Анна Смирнова · 06.10 — время найдёт автоматика');await expect(page.locator('.pw-tray-token')).toContainText('DLS-TSK-01/10/26-108');
 await capture(page,info,'5-list-dragging');
 await page.mouse.up();await expect(page.getByText('Задание DLS-TSK-01/10/26-108 начнётся 06.10, исполнитель — Анна Смирнова.',{exact:false})).toBeVisible();
 await page.getByRole('button',{name:'Разместить',exact:true}).click();
 await expect.poll(async()=>(await writes(page)).length).toBe(1);
 expect((await writes(page))[0]).toMatchObject({p_id:id(108),p_date_from:'2026-10-06',p_date_to:'2026-10-16',p_engineer_ids:[anna],p_lead_engineer:anna});
 await expect(page.locator(`.pw-day[data-date="2026-10-06"] .pw-plan[data-person="${anna}"]`).filter({hasText:'DLS-TSK-01/10/26-108'})).toHaveCount(1);
 expect(errors).toEqual([]);
});

test('planner tray: outside the crew, after the deadline, without hours or in a trip the task is refused and nothing is written',async({page},info)=>{
 const errors=await boot(page,info);await show(page,'2026-10-06');
 const token=page.locator('.pw-tray-token small');
 await drag(page,109,await lanePoint(page,'2026-10-06',anna,11));
 await expect(page.locator(`.pw-day[data-date="2026-10-06"] .pw-lane[data-person="${anna}"]`)).toHaveClass(/invalid/);
 await expect(token).toHaveText('Анна Смирнова не в команде задания DLS-TSK-01/10/26-109. Команду меняют в самом задании.');
 await capture(page,info,'6-refusal');
 await page.mouse.up();await expect(page.locator('#toast')).toContainText('не в команде задания DLS-TSK-01/10/26-109');
 await expect(page.locator('.pw-lane-drop')).toHaveCount(0);await expect(page.locator('.pw-tray-token')).toHaveCount(0);
 await show(page,'2026-10-07');await drag(page,109,await lanePoint(page,'2026-10-07',ivan,11));
 await expect(token).toHaveText('Срок задания DLS-TSK-01/10/26-109 — до 06.10: на этот день его не разместить.');await page.mouse.up();
 // Без часов и в выезде — из списка в обзоре: в лоток они встают последними.
 await page.locator('.pw-tray-head').click();
 for(const [n,text] of [[110,'У задания DLS-TSK-01/10/26-110 нет плановых часов: добавьте работы в задании — тогда график найдёт ему время.'],[113,'Задание DLS-TSK-01/10/26-113 входит в выезд: его день и время задаёт выезд.']]){
  const row=page.locator(`details[data-queue=unplanned] [data-pw=entity][data-id="${id(n)}"]`);await row.evaluate(el=>el.scrollIntoView({block:'center'}));const box=await row.boundingBox(),point=await lanePoint(page,'2026-10-07',anna,11);
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(point.x,point.y,{steps:8});await expect(token).toHaveText(text);await page.mouse.up();
 }
 // Esc во время перетаскивания отменяет без записи (панель закрыта — чипы снова в лотке).
 await page.locator('[data-pw=context-close]').filter({visible:true}).first().click();await expect(chip(page,109)).toBeVisible();
 await drag(page,109,await lanePoint(page,'2026-10-07',anna,11));await page.keyboard.press('Escape');await expect(page.locator('.pw-tray-token')).toHaveCount(0);await page.mouse.up();
 await expect(page.getByRole('button',{name:'Разместить',exact:true})).toHaveCount(0);
 expect(await writes(page)).toEqual([]);
 expect(errors).toEqual([]);
});

test('planner tray: in the week scale a task is dragged onto the lane of a day',async({page},info)=>{
 const errors=await boot(page,info,{slider:'30'});await expect(page.locator('.pw-week-scale').first()).toBeVisible();
 await drag(page,109,await lanePoint(page,'2026-10-06',ivan,11,'.pw-week-col'));
 await expect(page.locator(`.pw-week-col[data-date="2026-10-06"] .pw-lane[data-person="${ivan}"]`)).toHaveClass(/pw-lane-drop/);
 await capture(page,info,'7-week-dragging');
 await page.mouse.up();await page.getByRole('button',{name:'Разместить',exact:true}).click();
 await expect.poll(async()=>(await writes(page)).length).toBe(1);
 expect((await writes(page))[0]).toMatchObject({p_id:id(109),p_date_from:'2026-10-06',p_engineer_ids:[ivan]});
 await expect(page.locator(`.pw-week-col[data-date="2026-10-06"] .pw-plan[data-person="${ivan}"]`).filter({hasText:'DLS-TSK-01/10/26-109'})).toHaveCount(1);
 await capture(page,info,'8-week-placed');
 expect(errors).toEqual([]);
});

test('planner tray: an engineer does not see the tray',async({page},info)=>{
 const errors=await boot(page,info,{role:'engineer'});
 await expect(page.locator('.pw-tray')).toHaveCount(0);
 expect(errors).toEqual([]);
});
