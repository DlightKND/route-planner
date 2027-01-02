import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';
import {mkdirSync} from 'node:fs';

async function boot(page,info){
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
 await page.clock.install({time:new Date('2026-10-05T10:00Z')});
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,canonicalPlanner:true});
 await page.goto('/#/schedule');if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 await expect(page.locator('.pw-plan')).toHaveCount(6);return errors;
}
async function capture(page,info,name){const dir='test-results/planner-overlays/'+info.project.name;mkdirSync(dir,{recursive:true});await page.screenshot({path:dir+'/'+name+'.png'});}
async function mobile(page){return page.locator('.pw-root').evaluate(e=>e.classList.contains('pw-mobile'));}
async function selectWork(page){
 await page.locator('.pw-calendar').evaluate(el=>{const day=el.querySelector('.pw-day');el.scrollTop=day.offsetTop+(8-Number(day.dataset.start))*Number(day.dataset.scale)-110;});
 if(await mobile(page)){
  await page.locator('.pw-plan-hit').evaluateAll(els=>{const hit=els.find(e=>JSON.parse(e.dataset.rows).some(r=>r.part==='work-first'));hit.dataset.qaWork='true';});
  await page.locator('[data-qa-work]').first().click();
  const choice=page.locator('.pw-dialog [data-pw=choose-part][data-part=work-first]').first();if(await choice.isVisible())await choice.click();
 }else await page.locator('.pw-plan[data-part=work-first]').first().click();
}

test('planner overlays: filters remain above day and week decorations with accessible header and footer',async({page},info)=>{
 const errors=await boot(page,info);
 await page.locator('.pw-calendar').evaluate(el=>el.scrollTop=200);
 await page.getByRole('button',{name:'Открыть мультифильтр',exact:true}).filter({visible:true}).first().click();
 const panel=page.locator('#pw-filter-panel');await expect(panel).toBeVisible();
 const geometry=await panel.evaluate(panel=>{const p=panel.getBoundingClientRect(),head=panel.querySelector('header').getBoundingClientRect(),foot=panel.querySelector('[type=submit]').getBoundingClientRect(),close=panel.querySelector('[data-pw-dialog-close]'),r=close.getBoundingClientRect();return {top:p.top,bottom:p.bottom,headTop:head.top,headBottom:head.bottom,submitTop:foot.top,submitBottom:foot.bottom,closeReachable:close.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),calendarLayer:getComputedStyle(document.querySelector('.pw-calendar')).zIndex};});
 expect(geometry.headTop).toBeGreaterThanOrEqual(geometry.top);expect(geometry.headBottom).toBeLessThanOrEqual(geometry.bottom);expect(geometry.submitBottom).toBeLessThanOrEqual(geometry.bottom);expect(geometry.submitTop).toBeGreaterThanOrEqual(geometry.top);expect(geometry.closeReachable).toBe(true);expect(geometry.calendarLayer).toBe('0');
 await capture(page,info,'filters-over-days');await panel.locator('[data-pw-dialog-close]').first().click();
 await page.locator('.pw-calendar').evaluate(el=>el.scrollTop=0);await expect(page.locator('.pw-root')).toHaveAttribute('data-collapsed','false');
 if(await mobile(page))await page.locator('[data-pw=scale]:visible').click();
 await page.locator('[data-pw-scale]:visible').first().fill('0');
 if(await page.locator('.pw-dialog').isVisible())await page.locator('.pw-dialog [data-pw-dialog-close]').first().click();
 await expect(page.locator('.week-block')).toHaveCount(1);
 await page.getByRole('button',{name:'Открыть мультифильтр',exact:true}).filter({visible:true}).first().click();await capture(page,info,'filters-over-weeks');expect(errors).toEqual([]);
});

test('planner overlays: selecting a bar opens details and the selection pill; action menu stays inside its panel',async({page},info)=>{
 const errors=await boot(page,info),isMobile=await mobile(page);await selectWork(page);
 if(isMobile){await expect(page.locator('.pw-context')).toBeHidden();await expect(page.locator('.app>.pw-selection-actions')).toBeVisible();await page.locator('[data-pw=part-details]').click();}
 await expect(page.locator('.pw-context')).toBeVisible();await expect(page.locator('.pw-context .pw-entity-head')).toContainText('Задание DLS-TSK-01/10/26-101');await expect(page.locator('.focusbar')).toBeVisible();await expect(page.locator('.focus-name')).toHaveText('Задание DLS-TSK-01/10/26-101');
 if(isMobile){await page.locator('[data-pw=context-close]').click();await expect(page.locator('.app>.pw-selection-actions')).toBeVisible();}
 await page.locator('[data-pw=part-menu]').click();const tool=page.locator('.pw-floating'),menu=page.locator('.schedule-floating-menu');await expect(menu).toBeVisible();
 const rect=await tool.boundingBox(),body=await menu.boundingBox(),button=await page.locator('[data-pw=part-menu]').boundingBox(),viewport=page.viewportSize();
 if(isMobile){expect(button.width).toBe(48);expect(button.height).toBe(48);expect(body.y+body.height).toBeLessThanOrEqual(rect.y+1);}else{expect(button.height).toBe(40);expect(body.y).toBeGreaterThanOrEqual(rect.y+rect.height-1);expect(Math.abs(body.x+body.width-(rect.x+rect.width))).toBeLessThan(2);}
 expect(body.x).toBeGreaterThanOrEqual(0);expect(body.x+body.width).toBeLessThanOrEqual(viewport.width);expect(body.y).toBeGreaterThanOrEqual(0);expect(body.y+body.height).toBeLessThanOrEqual(viewport.height);
 expect(await menu.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);await capture(page,info,'selection-menu');
 await page.locator('[data-pw=part-menu]').click();if(await page.locator('[data-pw=context-close]').isVisible())await page.locator('[data-pw=context-close]').click();await page.locator('[data-pw=focus-details]').click();await expect(page.locator('.pw-context')).toBeVisible();await page.locator('[data-pw=selection-clear]').click();await expect(page.locator('.focusbar')).toBeHidden();
 await selectWork(page);await page.locator('[data-pw=focus-picker]').click();await expect(page.locator('.pw-dialog')).toHaveCount(0);await expect(page.locator('.pw-context .entity-tabs')).toBeVisible();await page.locator('.pw-context [data-pw=index][data-kind=request]').click();await page.locator('.pw-context [data-pw=entity][data-kind=request]').first().click();await expect(page.locator('.focus-name')).toHaveText(/^Заявка DLS-REQ-/);await expect(page.locator('.pw-context .pw-entity-head')).toContainText('Заявка');await page.locator('.pw-context [data-kind=trip]').first().click();await expect(page.locator('.focus-name')).toHaveText(/^Выезд DLS-TRP-/);await expect(page.locator('.pw-context .pw-entity-head')).toContainText('Выезд');expect(errors).toEqual([]);
});

test('planner overlays: phone rail becomes one row and each engineer fills the calendar width',async({page},info)=>{
 const errors=await boot(page,info);test.skip(!await mobile(page),'Phone layout');
 const calendar=page.locator('.pw-calendar'),rail=page.locator('.pw-rail'),before=await rail.boundingBox();
 const widths=await calendar.evaluate(el=>({available:el.clientWidth,lane:el.querySelector('.pw-day .pw-lane').getBoundingClientRect().width,gutter:el.querySelector('.pw-day .pw-time-axis').getBoundingClientRect().width,total:el.scrollWidth}));await expect(page.locator('.pw-person-chip')).toHaveCount(2);await expect(page.locator('.pw-person-chip').first()).toHaveAttribute('aria-pressed','true');expect(widths.lane+widths.gutter).toBeCloseTo(widths.available,0);expect(widths.total).toBeGreaterThan(widths.available);
 await calendar.evaluate(el=>el.scrollTop=200);await expect(page.locator('.pw-root')).toHaveAttribute('data-collapsed','true');expect((await rail.boundingBox()).height).toBeLessThanOrEqual(64);expect((await rail.boundingBox()).height).toBeLessThan(before.height-40);await expect(page.locator('[data-pw=period]:visible')).toBeVisible();await expect(page.locator('.mobile-top-actions [data-pw=filters]')).toBeVisible();await capture(page,info,'phone-collapsed');
 await calendar.evaluate(el=>el.scrollLeft=el.scrollWidth);await expect(page.locator('.pw-day').first().locator('.pw-lane').last()).toBeInViewport();await expect(page.locator('.pw-person-chip').last()).toHaveAttribute('aria-pressed','true');await page.locator('.pw-person-chip').first().click();await expect(page.locator('.pw-person-chip').first()).toHaveAttribute('aria-pressed','true');expect(await calendar.evaluate(el=>el.scrollLeft)).toBe(0);await calendar.evaluate(el=>el.scrollTop=0);await expect(page.locator('.pw-root')).toHaveAttribute('data-collapsed','false');expect((await rail.boundingBox()).height).toBeCloseTo(before.height,0);
 await page.getByRole('button',{name:'Открыть мультифильтр',exact:true}).filter({visible:true}).first().click();await page.locator('#pw-filter-panel [name=person]').last().uncheck();await page.locator('#pw-filter-panel [type=submit]').click();
 expect(await calendar.evaluate(el=>el.querySelector('.pw-day .pw-lane').getBoundingClientRect().width+el.querySelector('.pw-day .pw-time-axis').getBoundingClientRect().width)).toBeCloseTo(await calendar.evaluate(el=>el.clientWidth),0);await capture(page,info,'phone-single-engineer');
 await page.setViewportSize({width:page.viewportSize().width+40,height:page.viewportSize().height});await expect.poll(()=>calendar.evaluate(el=>el.querySelector('.pw-day .pw-lane').getBoundingClientRect().width+el.querySelector('.pw-day .pw-time-axis').getBoundingClientRect().width-el.clientWidth)).toBe(0);expect(errors).toEqual([]);
});

test('planner overlays: compact rail keeps desktop dates and zoom while the phone uses a calendar icon',async({page},info)=>{
 const errors=await boot(page,info),isMobile=await mobile(page),period=page.locator('[data-pw=period]');
 const title=await period.getAttribute('title');expect(title).toContain('05.10 — 06.10.2026');
 for(const mode of ['graph','stats']){
  if(mode==='stats'){const v=page.viewportSize();await page.mouse.move(v.width-4,v.height/2);await page.locator('[data-pw=mode][data-mode=stats]:visible').click();
   // «02 Финансы» — серверные итоги периода (fin_period_finance), без заглушки.
   const finance=page.locator('.stat-finance');
   await expect(finance).toContainText('Приход');await expect(finance).toContainText('Маржа');
   await expect(finance).toContainText('Принято выездов 1 из 3');await expect(finance).not.toContainText('перестраиваются');
}
  const scroller=page.locator(mode==='graph'?'.pw-calendar':'.pw-statistics');
  await expect(period.locator('.date-text')).toBeVisible();await scroller.evaluate(el=>el.scrollTop=200);
  // Редизайн 23.12: на компьютере шапка не сворачивается; на телефоне режим — переключателем рядом со значком периода.
  await expect(page.locator('.pw-root')).toHaveAttribute('data-collapsed',String(isMobile));
  if(isMobile){await expect(period.locator('.date-text')).toBeHidden();const modeButton=page.locator('.pw-tabs');await expect(modeButton).toBeVisible();await expect(page.locator('.pw-mobile-mode')).toBeHidden();await expect(page.locator('[data-pw=mode]:visible')).toHaveCount(2);await expect(page.locator('.pw-tabs [data-mode='+mode+']')).toHaveAttribute('aria-selected','true');const left=await modeButton.boundingBox(),right=await period.boundingBox();expect(left.x+left.width).toBeLessThanOrEqual(right.x+1);expect(Math.abs((left.y+left.height/2)-(right.y+right.height/2))).toBeLessThan(5);}else{await expect(period.locator('.date-text')).toBeVisible();if(mode==='graph')await expect(page.locator('.desktop-scale')).toBeVisible();}await expect(period.locator('.di')).toBeVisible();
  const rect=await period.boundingBox();if(isMobile){expect(rect.width).toBe(44);expect(rect.height).toBe(rect.width);expect((await page.locator('.pw-period').boundingBox()).width).toBe(rect.width);}else expect(rect.width).toBeGreaterThan(100);
  await expect(period).toHaveAttribute('title',title);await capture(page,info,'compact-calendar-'+mode);
  await period.click();await expect(page.locator('.pw-dialog [name=from]')).toHaveValue('2026-10-05');await expect(page.locator('.pw-dialog [name=to]')).toHaveValue('2026-10-06');
  await page.locator('.pw-dialog [data-pw-dialog-close]').first().click();await scroller.evaluate(el=>el.scrollTop=0);
  await expect(page.locator('.pw-root')).toHaveAttribute('data-collapsed','false');await expect(period.locator('.date-text')).toBeVisible();
  if(isMobile)expect((await period.boundingBox()).width).toBeGreaterThan(rect.width);else await expect(period.locator('.date-text')).toBeVisible();
 }
 expect(errors).toEqual([]);expect(await page.evaluate(()=>window.__visualQA.plannerWrites)).toEqual([]);
});
