import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';
import {readFileSync,mkdirSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
const approved=gunzipSync(readFileSync(new URL('./fixtures/approved-planner-v13.html.gz',import.meta.url))).toString();
async function boot(page,info,role='admin'){
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());await page.clock.install({time:new Date('2026-10-05T10:00Z')});await page.addInitScript(installMockBackend,{role,theme:info.project.metadata.theme,canonicalPlanner:true});await page.goto('/#/schedule');if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();await expect(page.locator('.pw-plan').first()).toBeVisible();return errors;
}
const properties=['backgroundColor','color','paddingTop','paddingRight','paddingBottom','paddingLeft','borderTopWidth','borderTopStyle','borderTopColor','borderTopLeftRadius','fontFamily','fontSize','fontWeight','lineHeight','gap'];
async function appearance(page,selector,props=properties){return page.locator(selector).first().evaluate((e,props)=>{const c=getComputedStyle(e);return Object.fromEntries(props.map(p=>[p,c[p]]));},props);}
async function capture(page,info,name){const folder='test-results/planner-approved/'+info.project.name;mkdirSync(folder,{recursive:true});await page.screenshot({path:folder+'/'+name+'.png',animations:'disabled'});expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);}
async function stats(page){await page.locator('[data-pw=mode][data-mode=stats]:visible').click();}

test('approved planner: actual reference CSS in graph, statistics and filters',async({page,context},info)=>{
 const errors=await boot(page,info),mobile=await page.locator('.pw-root').evaluate(e=>e.classList.contains('pw-mobile')),reference=await context.newPage();
 // v13 has a null-selection JS typo on mobile; guard it only in the test page.
 // The fixture bytes, all markup and every CSS declaration remain original.
 await reference.route('**/approved-reference',r=>r.fulfill({contentType:'text/html',body:approved.replace('same&&state.planFactSelected.person','same&&state.planFactSelected?.person')}));await reference.goto('/approved-reference');await reference.locator('[data-demo-role]').selectOption('manager');if(info.project.metadata.theme==='light')await reference.locator('.preview-tools [data-action=theme]').click();await reference.evaluate(()=>document.fonts.ready);
 for(const selector of ['.top','.app-period','.period-selector']){
  const expected=await appearance(reference,'#dlight-prototype '+selector);
  // The approved desktop rail in 7b3717d moves the shell insets to its two rows.
  if(!mobile&&selector==='.top')Object.assign(expected,{paddingTop:'0px',paddingRight:'0px',paddingBottom:'0px',paddingLeft:'0px'});
  expect(await appearance(page,'#canonicalPlannerHost '+selector),selector+' uses approved geometry, palette and typography').toEqual(expected);
 }
 if(!mobile){
  if(page.viewportSize().width>1100)await expect(page.locator('.pw-desktop-heading')).toBeVisible();
  const inset=page.viewportSize().width<=1100?'16px':'32px';
  await expect(page.locator('.pw-title-row')).toHaveCSS('padding','0px '+inset);
  await expect(page.locator('.pw-toolbar')).toHaveCSS('padding','10px '+inset);
 }
 // Редизайн 23.12: на компьютере шапка дорожек 64 px с загрузкой «ч из ч · %», на телефоне люди — кнопками над графиком.
 if(mobile){await expect(page.locator('.pw-crew-head')).toBeHidden();await expect(page.locator('.pw-person-chip')).toHaveCount(2);}else{await expect(page.locator('.pw-crew-head')).toHaveCSS('height','64px');await expect(page.locator('.pw-crew .load-value').first()).toHaveCSS('font-size','12px');}
 const widths=await page.locator('.pw-calendar').evaluate(e=>({available:e.clientWidth,columns:[...e.querySelectorAll('.pw-crew')].reduce((n,p)=>n+p.getBoundingClientRect().width,0)+Number.parseFloat(getComputedStyle(e).getPropertyValue('--gutter'))}));if(!mobile)expect(widths.columns).toBeCloseTo(widths.available,0);
 await expect(page.locator('[data-pw-fact]')).toHaveCount(0);if(mobile){await expect(page.locator('.pw-tabs')).toBeVisible();await expect(page.locator('.pw-mobile-mode')).toBeHidden();}await capture(page,info,'manager-graph');await stats(page);if(await reference.locator('.mobile-title-mode').isVisible())await reference.locator('.mobile-title-mode').click();else await reference.locator('.mode-switch [data-action=stats]').click();
 // Дизайн-система 0.7 меняет у прототипа только радиус карточки: 10 → 12 px.
 const system={'.stat-card':{borderTopLeftRadius:'12px'}};
 for(const selector of ['.stat-card','.stat-topline h2','.stat-kpis>div','.stat-card-head h3'])expect(await appearance(page,'#canonicalPlannerHost '+selector),selector).toEqual({...await appearance(reference,'#dlight-prototype '+selector),...system[selector]});
 await capture(page,info,'manager-statistics');await page.getByRole('button',{name:'Открыть мультифильтр',exact:true}).filter({visible:true}).first().click();const panel=page.locator('#pw-filter-panel');await expect(panel).toBeVisible();expect(await panel.evaluate(e=>e.matches(':modal'))).toBe(mobile);await expect(panel.locator('.pw-filter-field')).toHaveCount(5);await expect(panel.locator('details')).toHaveCount(0);const rect=await panel.boundingBox();expect(rect.x).toBeGreaterThanOrEqual(0);expect(rect.x+rect.width).toBeLessThanOrEqual(page.viewportSize().width+1);await capture(page,info,'manager-filters');expect(errors).toEqual([]);await reference.close();
});

test('approved planner: draft filters apply once, statistics sources and live week zoom',async({page},info)=>{
 const errors=await boot(page,info);await page.getByRole('button',{name:'Открыть мультифильтр',exact:true}).filter({visible:true}).first().click();const panel=page.locator('#pw-filter-panel');await panel.locator('.pw-choice:has([name=duration][value=custom])').click();await panel.locator('[name=durationMin]').fill('999');await expect(page.locator('.pw-plan')).toHaveCount(6);await expect(panel.locator('[type=submit]')).toHaveText('Показать 0 заданий');await panel.locator('[type=submit]').click();await expect(page.locator('.pw-plan')).toHaveCount(0);expect(await page.evaluate(()=>window.__visualQA.plannerWrites)).toEqual([]);
 await page.getByRole('button',{name:'Открыть мультифильтр',exact:true}).filter({visible:true}).first().click();await page.locator('[data-pw=draft-reset]').click();await page.locator('#pw-filter-panel [type=submit]').click();await expect(page.locator('.pw-plan')).toHaveCount(6);
 if(await page.locator('.pw-root.pw-mobile').count())await page.locator('[data-pw=scale]').click();const slider=page.locator('[data-pw-scale]:visible').first();await slider.focus();await slider.press('Home');await expect(page.locator('.week-block')).toHaveCount(1);await expect(page.locator('[data-pw-scale-label]:visible').first()).toHaveText('Недели');expect(await page.evaluate(()=>window.__visualQA.plannerWrites)).toEqual([]);if(await page.locator('.pw-dialog').isVisible())await page.locator('.pw-dialog [data-pw-dialog-close]').first().click();await capture(page,info,'weeks');
 await stats(page);await expect(page.locator('.stat-sources')).toHaveCount(0);await page.locator('.stat-work [data-pw=stats-branch][data-key=km]').click();await page.locator('.stat-work [data-pw=entity][data-kind=trip]').first().click();await expect(page.locator('.pw-context')).toBeVisible();await page.locator('[data-pw=context-close]').click();await expect(page.locator('[data-pw=stats-mode]')).toHaveCount(0);await expect(page.locator('.stat-work .pf-grid .pg-keys')).toContainText('Факт');await expect(page.locator('.stat-work .pf-grid [data-pw=stats-branch][data-key=norm]')).toBeVisible();await expect(page.locator('.stat-finance .pf-grid')).toContainText('Приход');await capture(page,info,'manager-tables');expect(errors).toEqual([]);expect(await page.evaluate(()=>window.__visualQA.queryErrors)).toEqual([]);
});

test('approved planner: cancelling a changed filter preserves the draft until discard',async({page},info)=>{
 const errors=await boot(page,info);await page.getByRole('button',{name:'Открыть мультифильтр',exact:true}).filter({visible:true}).first().click();const panel=page.locator('#pw-filter-panel');await panel.locator('.pw-choice:has([name=duration][value=custom])').click();await panel.locator('[name=durationMin]').fill('999');await panel.locator('[data-pw-dialog-close]').first().click();await expect(page.locator('#confirmYes')).toBeVisible();await page.locator('#confirmNo').click();await expect(panel.locator('[name=durationMin]')).toHaveValue('999');await panel.locator('[data-pw-dialog-close]').first().click();await page.locator('#confirmYes').click();await expect(panel).toHaveCount(0);await page.getByRole('button',{name:'Открыть мультифильтр',exact:true}).filter({visible:true}).first().click();await expect(page.locator('#pw-filter-panel [name=durationMin]')).toHaveValue('');await expect(page.locator('.pw-plan')).toHaveCount(6);expect(await page.evaluate(()=>window.__visualQA.plannerWrites)).toEqual([]);expect(errors).toEqual([]);
});

for(const role of ['admin','engineer'])test('approved planner: linked entity detail panels for '+role,async({page},info)=>{
 const errors=await boot(page,info,role);await stats(page);await page.locator('.stat-work [data-pw=stats-branch][data-key=norm]').click();await page.locator('.stat-work [data-pw=entity][data-kind=order]').first().click();await expect(page.locator('.pw-context .pw-entity-head')).toContainText('Задание DLS-TSK-01/10/26-101');await expect(page.locator('.pw-context .entity-avatar').first()).toBeVisible();await expect(page.locator('.pw-context [data-pw=order-transition]')).toHaveCSS('background-color','rgb(255, 225, 0)');await capture(page,info,role+'-task-details');if(await page.locator('.pw-root').evaluate(e=>e.classList.contains('pw-mobile'))){expect(await page.locator('.pw-context .sheet-handle').evaluate(e=>getComputedStyle(e,'::before').content)).not.toBe('none');const panel=page.locator('.pw-context'),before=await panel.boundingBox(),handle=await panel.locator('.sheet-handle').boundingBox();await page.mouse.move(handle.x+handle.width/2,handle.y+handle.height/2);await page.mouse.down();await page.mouse.move(handle.x+handle.width/2,Math.max(10,handle.y-320),{steps:8});await page.mouse.up();expect((await panel.boundingBox()).height).toBeGreaterThan(before.height);}await page.locator('.pw-context [data-kind=request]').first().click();await expect(page.locator('.pw-context .pw-entity-head')).toContainText('Заявка');await expect(page.locator('.pw-context .entity-card')).toHaveCount(3);await capture(page,info,role+'-request-details');await page.locator('.pw-context [data-kind=trip]').first().click();await expect(page.locator('.pw-context .pw-entity-head')).toContainText('Выезд');await expect(page.locator('.pw-context .entity-card')).toHaveCount(1);await capture(page,info,role+'-trip-details');if(role==='engineer')await expect(page.locator('.pw-context')).not.toContainText('Прибыль');expect(await page.evaluate(()=>window.__visualQA.plannerWrites)).toEqual([]);expect(errors).toEqual([]);
});

test('statistics fill the available width at 1920px',async({page},info)=>{
 test.skip(page.viewportSize().width!==1440);
 await page.setViewportSize({width:1920,height:1080});
 await boot(page,info);
 await stats(page);
 const screen=page.locator('.stat-screen');
 await expect(screen).toHaveCSS('max-width','none');
 await expect(screen).toHaveCSS('margin-left','0px');
 expect(await screen.evaluate(el=>{
  const parent=el.parentElement,style=getComputedStyle(parent);
  return parent.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)-el.offsetWidth;
 })).toBeLessThanOrEqual(1);
 expect((await screen.boundingBox()).width).toBeGreaterThan(1600);
});

test('logist sees team statistics without financial requests or placeholders',async({page},info)=>{
 const errors=await boot(page,info,'logist');
 await stats(page);
 await expect(page.locator('.stat-work')).toBeVisible();
 await expect(page.locator('.stat-finance')).toHaveCount(0);
 expect(await page.evaluate(()=>window.__visualQA.denied||[])).toEqual([]);
 expect(errors).toEqual([]);
});
