import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';
async function boot(page,info,route){
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());await page.clock.install({time:new Date('2026-10-05T10:00Z')});await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,canonicalPlanner:true,catalogueJourney:true});await page.goto('/#/'+route);if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();return errors;
}
async function capture(page,info,name){const dir='test-results/mobile-catalogue-calendar/'+info.project.name;mkdirSync(dir,{recursive:true});await page.screenshot({path:dir+'/'+name+'.png'});writeFileSync(dir+'/'+name+'.json',JSON.stringify(await page.evaluate(()=>[...document.querySelectorAll('.calendar-date-pill,.pw-week-disclosure,.pw-workday-button,.pw-week-day-label')].slice(0,20).map(e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e);return {class:e.className,x:r.x,y:r.y,width:r.width,height:r.height,font:c.font,padding:c.padding,gutter:getComputedStyle(e.closest('.pw-root')).getPropertyValue('--pw-gutter')};})),null,2));}
async function weekly(page,info){if(await page.locator('.pw-root .app.mobile').count()){await page.locator('[data-pw=scale]').click();await page.locator('.pw-zoom [data-pw-scale]').fill('0');await page.locator('.pw-zoom .dialog-head [data-pw-dialog-close]').click();}else await page.locator('.desktop-scale [data-pw-scale]').fill('0');await expect(page.locator('.pw-week-day').first()).toBeVisible();}
async function clean(page,errors){expect(errors).toEqual([]);expect(await page.evaluate(()=>window.__visualQA.blockedWrites)).toEqual([]);expect(await page.evaluate(()=>window.__visualQA.plannerWrites)).toEqual([]);}

test('catalogue touch filters survive keyboard and browser viewport changes with the choice intact',async({page},info)=>{
 test.skip(!info.project.use.hasTouch,'Native touch entry and keyboard viewport regression.');const errors=await boot(page,info,'catalog');
 const {width,height}=info.project.use.viewport;await page.locator('.view-catalog .dp-tab[data-csub=materials]').tap();
 // Фильтры и сортировка — нижний лист, как в диспетчере: открывается без фокуса в поле и переживает смену высоты окна.
 const sheet=page.locator('#catMaterials details.dp-menu.is-sheet'),panel=sheet.locator('.dp-sheet'),sort=sheet.locator('[data-dir-sort]');
 await sheet.locator('summary').tap();await expect(panel).toBeVisible();
 expect(await panel.locator('select,input').evaluateAll(els=>els.some(el=>el===document.activeElement))).toBe(false);
 await page.setViewportSize({width,height:460});await expect(panel).toBeVisible();await sort.selectOption('price');
 const box=await panel.boundingBox();expect(box.y).toBeGreaterThanOrEqual(0);expect(box.y+box.height).toBeLessThanOrEqual(461);await capture(page,info,'filter-keyboard');
 await page.setViewportSize({width,height});await expect(sort).toHaveValue('price');await sheet.locator('[data-dp-apply]').tap();await expect(panel).toBeHidden();
 await expect(page.locator('#catMaterials [data-dp-filter-count]')).toHaveText('1');
 // Поиск с открытой клавиатурой: значение и список на месте, без прокрутки вбок.
 const search=page.locator('#stockSearch');await search.tap();await page.setViewportSize({width,height:480});await search.fill('нет такого');
 await expect(page.locator('#stockList tbody tr.dp-row')).toHaveCount(0);await page.setViewportSize({width,height});await expect(search).toHaveValue('нет такого');
 await search.fill('');await expect(page.locator('#stockList tbody tr.dp-row').first()).toBeVisible();
 expect(await page.locator('#stockList').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
 await clean(page,errors);
});

test('day bar stays pinned under the lane heads and keeps its date in the gutter while scrolling',async({page},info)=>{
 const errors=await boot(page,info,'schedule'),bar=page.locator('.pw-day').first().locator('.pw-day-bar');await expect(bar).toBeVisible();await expect(bar.locator('[data-pw=workday-edit]').first()).toContainText('07:00–16:00');
 const place=()=>bar.evaluate(e=>{const cal=e.closest('.pw-calendar'),c=cal.getBoundingClientRect(),head=cal.querySelector('.pw-crew-head'),gutter=e.querySelector('.pw-day-bar-gutter').getBoundingClientRect();return {top:e.getBoundingClientRect().top-c.top,head:head.offsetHeight,gutter:gutter.left-c.left};});
 const frame=()=>page.locator('.pw-calendar').evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 await page.locator('.pw-calendar').evaluate(e=>{e.scrollTop=260;});await frame();let p=await place();expect(p.top).toBeCloseTo(p.head,0);
 await page.locator('.pw-calendar').evaluate(e=>{e.scrollLeft=160;});await frame();p=await place();expect(p.gutter).toBeCloseTo(0,0);
 const target=await bar.locator('[data-pw=workday-edit]').first().boundingBox();expect(target.height).toBeGreaterThanOrEqual(28);await capture(page,info,'day-bar');await clean(page,errors);
});

test('weekly divider and day labels leave guideline spacing before plan and fact',async({page},info)=>{
 const errors=await boot(page,info,'schedule');await page.locator('[data-pw=period]').click();await page.locator('.pw-dialog [name=from]').fill('2026-10-05');await page.locator('.pw-dialog [name=to]').fill('2026-10-18');await page.locator('.pw-dialog [type=submit]').click();await weekly(page,info);
 // Разделители и подписи дней — у списка недели (режим телефона); неделя шкалой проверяется в planner-week-scale.spec.
 test.skip(await page.locator('.pw-week-scale').count()>0,'неделя шкалой');
 const metrics=await page.locator('.week-block').evaluateAll(weeks=>weeks.flatMap(week=>{const pill=week.querySelector('.calendar-date-pill').getBoundingClientRect(),day=week.querySelector('.pw-week-day'),label=day.querySelector('.pw-day-disclosure').getBoundingClientRect();return [...day.querySelectorAll('.pw-week-day-lane')].map(lane=>{const pair=lane.querySelector('.pw-week-pair'),box=(pair||lane.querySelector('.pw-week-empty')).getBoundingClientRect(),first=lane.querySelector('.pw-plan,.pw-week-fact-summary')?.getBoundingClientRect();return {dividerGap:box.top-pill.bottom,horizontalGap:first?first.left-label.right:null};});}));
 for(const m of metrics){expect(m.dividerGap).toBeGreaterThanOrEqual(8);if(m.horizontalGap!=null)expect(m.horizontalGap).toBeGreaterThanOrEqual(12);}
 const layout=await page.locator('.pw-week-day').first().evaluate(day=>{const label=day.querySelector('.pw-week-day-label'),button=label.querySelector('button'),date=button.querySelector('span:not(.di)'),r=button.getBoundingClientRect(),cal=day.closest('.pw-calendar'),pill=cal.querySelector('.calendar-date-pill'),p=pill.getBoundingClientRect(),c=cal.getBoundingClientRect(),g=parseFloat(getComputedStyle(cal).getPropertyValue('--gutter'));return {labelWidth:label.getBoundingClientRect().width,gutter:g,dateRight:date.getBoundingClientRect().right,buttonRight:r.right,buttonWidth:r.width,buttonHeight:r.height,centre:(p.left+p.right)/2,expectedCentre:c.left+(cal.clientWidth+g)/2,pillHeight:p.height,dividerHeight:pill.parentElement.getBoundingClientRect().height};});expect(layout.labelWidth).toBe(layout.gutter);expect(layout.dateRight).toBeLessThanOrEqual(layout.buttonRight);expect(layout.buttonWidth).toBeGreaterThanOrEqual(info.project.use.hasTouch?48:44);expect(layout.buttonHeight).toBeGreaterThanOrEqual(48);expect(layout.centre).toBeCloseTo(layout.expectedCentre,0);expect(layout.pillHeight).toBe(28);expect(layout.dividerHeight).toBe(0);
 const day=page.locator('.pw-week-day').first();await day.locator('[data-pw=day-toggle]').click();await expect(day.locator('.pw-week-day-settings').first()).toBeVisible();await capture(page,info,'week-spacing');await clean(page,errors);
});
