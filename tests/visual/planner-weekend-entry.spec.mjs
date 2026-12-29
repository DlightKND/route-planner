import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';
import {setChartView} from './planner-chart-view.mjs';
import {mkdirSync} from 'node:fs';
const engineer='00000000-0000-4000-8000-000000000002',other='00000000-0000-4000-8000-000000000003',sat='2026-10-10',sun='2026-10-11';
const day=(page,date=sat)=>page.locator('.pw-day[data-date="'+date+'"]');
const access=(page,date=sat,person=engineer)=>day(page,date).locator('[data-pw=workday-edit][data-person="'+person+'"]');
const panel=page=>page.locator('.pw-workday-dialog');
async function boot(page,info,role='admin'){
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());await page.clock.install({time:new Date('2026-10-05T10:00Z')});await page.addInitScript(installMockBackend,{role,theme:info.project.metadata.theme,canonicalPlanner:true});await page.goto('/#/schedule');if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();await expect(page.locator('.pw-plan')).toHaveCount(role==='engineer'?3:6);
 await page.locator('[data-pw=period]').click();await page.locator('.pw-dialog [name=from]').fill('2026-10-09');await page.locator('.pw-dialog [name=to]').fill(sun);await page.locator('.pw-dialog [type=submit]').click();await expect(day(page)).toBeVisible();
 if(role!=='engineer')await setChartView(page,{hideOffHours:true});
 return errors;
}
async function center(page,date=sat){await page.locator('.pw-calendar').evaluate((el,date)=>{const d=el.querySelector('.pw-day[data-date="'+date+'"]');el.scrollTop=Math.max(0,d.offsetTop-90);},date);await page.waitForTimeout(80);}
async function open(page){await center(page);await access(page).click();await expect(panel(page)).toBeVisible();await expect(panel(page)).toContainText('Анна Смирнова');await expect(panel(page)).toContainText('10 октября');}
async function fill(page){await panel(page).locator('[name=start]').fill('09:00');await panel(page).locator('[name=end]').fill('14:00');await panel(page).locator('[name=tolerance]').fill('1');await expect(panel(page).locator('.pw-workday-ceiling')).toHaveText('Можно размещать до 15:00');}
const writes=page=>page.evaluate(()=>window.__visualQA.staffDayWrites);
async function capture(page,info,name){const dir='test-results/planner-weekend/'+info.project.name;mkdirSync(dir,{recursive:true});await page.screenshot({path:dir+'/'+name+'.png'});}
async function clean(page,errors){expect(errors).toEqual([]);expect(await page.evaluate(()=>window.__visualQA.blockedWrites)).toEqual([]);expect(await page.evaluate(()=>window.__visualQA.queryErrors)).toEqual([]);expect(await page.evaluate(()=>window.__visualQA.plannerWrites)).toEqual([]);}

async function setCompany(page,mode,date=sat){
 await center(page,date);
 await day(page,date).locator('[data-pw=company-day]').click();
 const form=page.locator('.pw-calendar-dialog');
 await form.locator('[name=calendar][value="'+mode+'"]').check();
 await form.locator('[type=submit]').click();
 await expect(form).toHaveCount(0);
}
test('planner weekend: shared calendar, individual shift, undo and reload',async({page},info)=>{
 const errors=await boot(page,info);await center(page);
 await expect(day(page)).toHaveAttribute('data-closed','true');
 expect((await day(page).locator('.pw-day-body').boundingBox()).height).toBe(72);
 await open(page);
 await expect(panel(page).locator('[name=dayMode]')).toHaveCount(0);
 await expect(panel(page).locator('[data-pw=overtime-picker]')).toBeVisible();
 await capture(page,info,'editor');
 await panel(page).locator('[data-pw-dialog-close]').first().click();expect(await writes(page)).toEqual([]);
 await setCompany(page,'on');
 await expect(access(page)).toContainText('07:00–16:00');
 await expect(access(page,sat,other)).toContainText('07:00–16:00');
 await open(page);await fill(page);expect(await writes(page)).toEqual([]);
 await panel(page).locator('[type=submit]').click();await expect(panel(page)).toHaveCount(0);
 await expect(access(page)).toContainText('09:00–14:00');
 await expect(access(page,sat,other)).toContainText('07:00–16:00');
 await expect(day(page).locator('.pw-day-boundary[data-person="'+engineer+'"][data-boundary=tolerance]')).toHaveAttribute('aria-valuenow','15');
 await expect(day(page,sun)).toHaveAttribute('data-closed','true');expect(await writes(page)).toHaveLength(1);
 expect((await writes(page))[0]).toMatchObject({engineer,date:sat,start_h:9,end_h:14,tol_h:1});
 await center(page);await capture(page,info,'opened');
 await page.locator('[data-pw=workday-undo]').click();await expect(access(page)).toContainText('07:00–16:00');
 expect(await page.evaluate(()=>window.__visualQA.staffDayRows)).toEqual([]);expect(await writes(page)).toHaveLength(2);
 await open(page);await fill(page);await panel(page).locator('[type=submit]').click();await expect(access(page)).toContainText('09:00–14:00');
 await page.reload();if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 await expect(access(page)).toContainText('09:00–14:00');await clean(page,errors);
});

test('planner weekend: company closure keeps personal hours and can be reverted',async({page},info)=>{
 const errors=await boot(page,info);await setCompany(page,'on');await open(page);await fill(page);
 await panel(page).locator('[type=submit]').click();await expect(access(page)).toContainText('09:00–14:00');
 await setCompany(page,'off');
 await expect(day(page)).toHaveAttribute('data-closed','true');expect(await writes(page)).toHaveLength(1);
 await expect(access(page,sat,other)).toContainText('Выходной');
 await setCompany(page,'on');await expect(access(page)).toContainText('09:00–14:00');await clean(page,errors);
});

test('planner weekend: stale undo cannot replace another manager’s changed window',async({page},info)=>{
 const errors=await boot(page,info);await setCompany(page,'on');await open(page);await fill(page);await panel(page).locator('[type=submit]').click();await page.evaluate(()=>{window.__visualQA.staffDayRows[0].end_h=13;});await page.locator('[data-pw=workday-undo]').click();await expect(page.getByText('Рабочие часы уже изменились. Обновите график перед отменой.',{exact:true})).toBeVisible();expect(await writes(page)).toHaveLength(1);expect(await page.evaluate(()=>window.__visualQA.staffDayRows[0].end_h)).toBe(13);await clean(page,errors);
});

test('planner weekend: dates stay reachable in week zoom; engineer has no manager controls',async({page},info)=>{
 const errors=await boot(page,info);const mobile=await page.locator('.pw-root').evaluate(el=>el.classList.contains('pw-mobile'));if(mobile)await page.getByRole('button',{name:'Масштаб времени',exact:true}).filter({visible:true}).first().click();const range=page.locator('[data-pw-scale]').filter({visible:true}).first();await range.fill('30');await expect(page.locator('.week-block')).toHaveCount(1);const close=page.locator('.pw-zoom [data-pw-dialog-close]').first();if(await close.isVisible())await close.click();await page.locator(':is(.pw-week-day,.pw-week-day-head)[data-date="'+sat+'"] [data-pw=day-toggle]').click();await page.locator('.week-block [data-pw=workday-edit][data-date="'+sat+'"][data-person="'+engineer+'"]').click();await expect(panel(page)).toBeVisible();await expect(panel(page)).toContainText('10 октября');await panel(page).locator('[data-pw-dialog-close]').first().click();await clean(page,errors);
});

test('planner weekend: engineer sees closed weekend without opening or closing actions',async({page},info)=>{
 const errors=await boot(page,info,'engineer');await expect(page.locator('[data-pw=workday-edit]')).toHaveCount(0);await expect(page.locator('.pw-workday-button')).toHaveCount(0);await expect(page.locator('[data-pw=company-day]')).toHaveCount(0);expect(await writes(page)).toEqual([]);await clean(page,errors);
});

test('planner weekend: desktop draft is preserved when changing dates until explicitly discarded',async({page},info)=>{
 const errors=await boot(page,info);const mobile=await page.locator('.pw-root').evaluate(el=>el.classList.contains('pw-mobile'));test.skip(mobile,'Mobile sheet is modal.');await setCompany(page,'on');await setCompany(page,'on',sun);await open(page);await fill(page);await access(page,sun,other).click();await page.getByRole('button',{name:'Продолжить редактирование',exact:true}).click();await expect(panel(page)).toContainText('10 октября');await expect(panel(page).locator('[name=start]')).toHaveValue('09:00');expect(await writes(page)).toEqual([]);await page.keyboard.press('Escape');await page.getByRole('button',{name:'Продолжить редактирование',exact:true}).click();await expect(panel(page).locator('[name=start]')).toHaveValue('09:00');await access(page,sun,other).click();await page.getByRole('button',{name:'Сбросить',exact:true}).click();if(!await panel(page).isVisible())await access(page,sun,other).click();await expect(panel(page)).toContainText('11 октября');await expect(panel(page).locator('[name=start]')).toHaveValue('07:00');expect(await writes(page)).toEqual([]);await page.keyboard.press('Escape');await expect(panel(page)).toHaveCount(0);await clean(page,errors);
});

test('planner day controls: ordinary booked day closes for everyone and keeps its placements',async({page},info)=>{
 const errors=await boot(page,info);await page.locator('[data-pw=period]').click();await page.locator('.pw-dialog [name=from]').fill('2026-10-05');await page.locator('.pw-dialog [name=to]').fill('2026-10-18');await page.locator('.pw-dialog [type=submit]').click();
 await expect(page.locator('.pw-day-bar')).toHaveCount(14);await expect(page.locator('[data-pw=workday-edit]')).toHaveCount(28);await expect(access(page,'2026-10-05')).toContainText('07:00–16:00');
 const placements=await page.locator('.pw-plan').count();
 await setCompany(page,'off','2026-10-05');
 await expect(access(page,'2026-10-05')).toContainText('Выходной');
 await expect(access(page,'2026-10-05',other)).toContainText('Выходной');
 await expect(access(page,'2026-10-06')).toContainText('07:00–16:00');
 await expect(page.locator('.pw-plan')).toHaveCount(placements);expect(await writes(page)).toEqual([]);
 const mobile=await page.locator('.pw-root').evaluate(el=>el.classList.contains('pw-mobile'));if(mobile)await page.locator('[data-pw=scale]').click();await page.locator('[data-pw-scale]:visible').first().fill('0');if(mobile)await page.locator('.pw-zoom [data-pw-dialog-close]').first().click();await expect(page.locator('.week-block')).toHaveCount(2);await expect(page.locator('.week-block [data-pw=workday-edit]')).toHaveCount(28);
 // Неделя шкалой: недели идут одна за другой без зазора, у каждой своя строка дней с диапазоном недели.
 if(await page.locator('.pw-week-scale').count()){
  const weeks=await page.locator('.pw-week-scale').evaluateAll(blocks=>blocks.map((b,i)=>{const own=b.getBoundingClientRect(),previous=blocks[i-1]?.getBoundingClientRect(),head=b.querySelector('.pw-week-scale-head').getBoundingClientRect(),band=parseFloat(getComputedStyle(b).borderTopWidth)||0;return {gap:previous?own.top-previous.bottom:0,headOffset:head.top-own.top-band,band,range:b.querySelector('.pw-week-range').textContent};}));
  expect(weeks.map(w=>w.range)).toEqual(['Неделя05.10–11.10','Неделя12.10–18.10']);// Между неделями — полоса-разделитель (верхняя граница второй недели), без пустого зазора.
  for(const [i,w] of weeks.entries()){expect(w.gap).toBeCloseTo(0,0);expect(w.headOffset).toBeCloseTo(0,0);expect(w.band).toBe(i?6:0);}
  return clean(page,errors);
 }
 const dividers=await page.locator('.week-block').evaluateAll(blocks=>blocks.map((b,i)=>{const divider=b.querySelector('.calendar-date-overlay'),r=divider.getBoundingClientRect(),pill=divider.querySelector('.calendar-date-pill').getBoundingClientRect(),previous=blocks[i-1]?.getBoundingClientRect(),own=b.getBoundingClientRect(),first=b.querySelector('.pw-week-day').getBoundingClientRect();return {position:getComputedStyle(divider).position,height:r.height,gap:previous?own.top-previous.bottom:0,offset:first.top-own.top,pillDistance:i?Math.abs((pill.top+pill.bottom)/2-own.top):0};}));
 for(const d of dividers){expect(d.position).toBe('absolute');expect(d.height).toBe(0);expect(d.gap).toBeCloseTo(0,0);expect(d.offset).toBeCloseTo(0,0);expect(d.pillDistance).toBeLessThan(2);}await clean(page,errors);
});

test('planner overtime: moving work to a personal vacation keeps the reason and the second shift',async({page},info)=>{
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
 await page.clock.install({time:new Date('2026-10-05T10:00Z')});
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,canonicalPlanner:'absence'});
 await page.goto('/#/schedule');if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 await page.locator('[data-pw=period]:visible').first().click();
 await page.locator('#pw-dialog [name=from]').fill('2026-10-05');
 await page.locator('#pw-dialog [name=to]').fill('2026-10-11');
 await page.locator('#pw-dialog [type=submit]').click();
 const date='2026-10-07';
 await expect(day(page,date)).toBeVisible();await center(page,date);
 await access(page,date,other).click();
 await expect(panel(page)).toContainText('Отпуск');
 await fill(page);await panel(page).locator('[type=submit]').click();await expect(panel(page)).toHaveCount(0);
 await expect(access(page,date,other)).toContainText('Отпуск');
 expect(await page.evaluate(()=>window.__visualQA.staffDayRows.find(x=>x.date==='2026-10-07'))).toMatchObject({absence:'vacation',absence_prev:{start_h:9,end_h:14,tol_h:1},start_h:0,end_h:0});
 await access(page,date,other).click();
 await panel(page).locator('[data-pw=overtime-picker]').click();
 const dialog=page.locator('.pw-calendar-dialog');
 await expect(dialog.locator('select')).toBeVisible();
 await dialog.locator('[name=clock]').fill('10:00');
 await expect(dialog.locator('[data-extra-preview]')).toContainText('Отпуск');
 await capture(page,info,'overtime');
 await dialog.locator('[type=submit]').click();
 await expect(dialog).toHaveCount(0);
 await expect(day(page,date).locator('.pw-plan[data-overtime=true]')).toHaveCount(1);
 await expect(access(page,date,other)).toContainText('Отпуск');
 await expect(access(page,date)).toContainText('07:00–16:00');
 await expect(day(page,date).locator('.pw-absence')).toHaveCount(1);
 expect(await page.evaluate(()=>window.__visualQA.calendar.overtime)).toMatchObject([{date,start:10,end:12,person:other}]);
 await capture(page,info,'overtime-saved');
 expect(errors).toEqual([]);
});

test('planner overtime: weekend assignment and crew approvals undo together',async({page},info)=>{
 const errors=await boot(page,info);
 await page.locator('[data-pw=period]:visible').first().click();
 await page.locator('#pw-dialog [name=from]').fill('2026-10-05');
 await page.locator('#pw-dialog [name=to]').fill(sun);
 await page.locator('#pw-dialog [type=submit]').click();
 await expect(page.locator('#pw-dialog')).toHaveCount(0);
 await open(page);
 await panel(page).locator('[data-pw=overtime-picker]').click();
 const form=page.locator('.pw-calendar-dialog');
 await form.locator('[name=clock]').fill('10:00');
 await expect(form.locator('[data-extra-preview]')).toContainText('Переносится вся группа');
 await form.locator('[type=submit]').click();
 await expect(form).toHaveCount(0);
 await expect(day(page).locator('.pw-plan[data-overtime=true]')).toHaveCount(2);
 await expect(access(page)).toContainText('Выходной');
 await expect(access(page,sat,other)).toContainText('Выходной');
 expect(await writes(page)).toEqual([]);
 const slots=await page.evaluate(()=>window.__visualQA.calendar.overtime);
 expect(slots.map(s=>s.person).sort()).toEqual([engineer,other].sort());
 await page.locator('[data-pw=undo]:visible').first().click();
 await expect(day(page).locator('.pw-plan')).toHaveCount(0);
 expect(await page.evaluate(()=>window.__visualQA.calendar.overtime)).toEqual([]);
 expect(errors).toEqual([]);
});

test('planner overtime events: drag down on a weekend in week scale creates an approved warehouse block and undoes cleanly',async({page},info)=>{
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
 await page.clock.install({time:new Date('2026-10-05T10:00Z')});
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,canonicalPlanner:'events'});
 await page.goto('/#/schedule');if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 await expect(page.locator('.pw-plan.pw-event').first()).toBeVisible();
 await page.locator('[data-pw=period]:visible').first().click();
 await page.locator('#pw-dialog [name=from]').fill('2026-10-05');
 await page.locator('#pw-dialog [name=to]').fill(sun);
 await page.locator('#pw-dialog [type=submit]').click();
 await expect(page.locator('#pw-dialog')).toHaveCount(0);
 const mobile=await page.locator('.pw-root').evaluate(el=>el.classList.contains('pw-mobile'));
 if(mobile){
  await center(page,sat);
  await access(page,sat).click();
  await expect(panel(page).locator('[data-pw=overtime-event]')).toBeVisible();
  await panel(page).locator('[data-pw=overtime-event]').click();
  const card=page.locator('.pw-event-dialog');
  await expect(card).toBeVisible();
  await expect(card.locator('.pw-event-overtime')).toContainText('Выходной');
  await expect(card.locator('[type=submit]')).toHaveText('Создать сверхурочно');
  await card.locator('[data-event-kind=warehouse]').click();
  await card.locator('[type=submit]').click();
  await expect(card).toHaveCount(0);
  await expect(day(page,sat).locator('.pw-plan.pw-event[data-event-kind=warehouse][data-overtime=true]')).toHaveCount(1);
  expect(await page.evaluate(()=>window.__visualQA.calendar.overtime)).toMatchObject([{date:sat,person:engineer}]);
  expect(errors).toEqual([]);
  return;
 }
 await page.locator('[data-pw-scale]:visible').first().fill('0');
 const satCol=page.locator('.pw-week-col[data-date="'+sat+'"]');
 await expect(satCol).toHaveAttribute('data-closed','true');
 const spot=async hour=>satCol.evaluate((el,h)=>{const box=el.getBoundingClientRect(),lane=el.querySelectorAll('.pw-lane')[0].getBoundingClientRect();return {x:lane.left+lane.width/2,y:box.top+(h-Number(el.dataset.start))*Number(el.dataset.scale)+2};},hour);
 const from=await spot(9),to=await spot(13);
 await page.mouse.move(from.x,from.y);
 await expect(page.locator('.pw-create-hint-label')).toHaveText('+ 09:00');
 await page.mouse.down();await page.mouse.move(to.x,to.y-4,{steps:8});
 await expect(page.locator('.pw-event-ghost-label').first()).toContainText('09:00–13:00');
 await page.mouse.up();
 const card=page.locator('.pw-event-dialog');
 await expect(card).toBeVisible();
 await expect(card.locator('.pw-event-overtime')).toContainText('Выходной');
 await expect(card.locator('[type=submit]')).toHaveText('Создать сверхурочно');
 await card.locator('[data-event-kind=warehouse]').click();
 await capture(page,info,'overtime-event-card');
 await card.locator('[type=submit]').click();
 await expect(card).toHaveCount(0);
 const created=satCol.locator('.pw-plan.pw-event[data-event-kind=warehouse][data-overtime=true]');
 await expect(created).toHaveCount(1);
 await expect(created).not.toHaveAttribute('data-conflict');
 expect(await page.evaluate(()=>window.__visualQA.calendar.overtime)).toMatchObject([{date:sat,start:9,end:13,person:engineer}]);
 await capture(page,info,'overtime-event-week');
 await page.keyboard.press('Control+z');
 await expect(created).toHaveCount(0);
 expect(await page.evaluate(()=>window.__visualQA.calendar.overtime)).toEqual([]);
 expect(errors).toEqual([]);
});

test('planner overtime events: drag down on a vacation day creates a warehouse block while click still selects the absence',async({page},info)=>{
 test.skip(!!info.project.use.hasTouch,'mouse drag gesture');
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
 await page.clock.install({time:new Date('2026-10-05T10:00Z')});
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,canonicalPlanner:'absence'});
 await page.goto('/#/schedule');if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 await page.locator('[data-pw=period]:visible').first().click();
 await page.locator('#pw-dialog [name=from]').fill('2026-10-05');
 await page.locator('#pw-dialog [name=to]').fill(sun);
 await page.locator('#pw-dialog [type=submit]').click();
 const vacDate='2026-10-07',vacDay=day(page,vacDate);
 await expect(vacDay).toBeVisible();await center(page,vacDate);
 const vacBlock=vacDay.locator('.pw-absence[data-person="'+other+'"]');
 await expect(vacBlock).toBeVisible();
 // Обычный клик по отсутствию по-прежнему выбирает его.
 await vacBlock.click();
 await expect(page.locator('.pw-context')).toContainText('Отпуск');
 // Протягивание вниз по отсутствию создаёт фиолетовый блок сверхурочных работ.
 const pt=async h=>vacDay.evaluate((el,[p,hour])=>{const body=el.querySelector('.pw-day-body').getBoundingClientRect(),l=el.querySelector('.pw-lane[data-person="'+p+'"]').getBoundingClientRect();return {x:l.left+l.width/2,y:body.top+(hour-Number(el.dataset.start))*Number(el.dataset.scale)+2};},[other,h]);
 const a=await pt(10),b=await pt(13);
 await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y-4,{steps:8});await page.mouse.up();
 const card=page.locator('.pw-event-dialog');
 await expect(card).toBeVisible();
 await expect(card.locator('.pw-event-overtime')).toContainText('Отпуск');
 await expect(card.locator('[type=submit]')).toHaveText('Создать сверхурочно');
 await card.locator('[data-event-kind=warehouse]').click();
 await card.locator('[type=submit]').click();
 await expect(card).toHaveCount(0);
 await expect(vacDay.locator('.pw-plan.pw-event[data-event-kind=warehouse][data-overtime=true]')).toHaveCount(1);
 await expect(vacDay.locator('.pw-absence[data-person="'+other+'"]')).toHaveCount(1);
 expect(await page.evaluate(()=>window.__visualQA.calendar.overtime)).toMatchObject([{date:vacDate,start:10,end:13,person:other}]);
 await capture(page,info,'overtime-event-vacation');
 expect(errors).toEqual([]);
});
