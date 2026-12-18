import {test,expect} from '@playwright/test';
import {installMockBackend,fixtureIDs} from './mock-backend.mjs';

async function start(page,info,kind,role='admin'){
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
 await page.clock.setFixedTime(new Date('2026-10-05T10:00:00Z'));
 const schedule=kind==='schedule';
 await page.addInitScript(installMockBackend,{role,theme:info.project.metadata.theme,
  canonicalPlanner:schedule,financeJourney:!schedule,unifiedJournalJourney:!schedule,stage6AcceptJourney:!schedule,preserveRanges:!schedule});
 await page.goto('/#/'+(schedule?'schedule':kind+'/'+fixtureIDs[kind]));
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 await page.locator(schedule?'[data-pw=mode][data-mode=stats]:visible':kind==='job'?'#jobTabEstimate':kind==='trip'?'#tpTabEconomy':'#orderTab-plan-fact').first().click();
 return errors;
}
async function widthCheck(page,info,name){
 await page.screenshot({path:info.outputPath(name+'.png'),animations:'disabled'});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
}
test('statistics tree keeps siblings, selected amount and queues independent',async({page},info)=>{
 const errors=await start(page,info,'schedule');
 const screen=page.locator('.stat-screen'),toggle=key=>screen.locator('[data-key="'+key+'"]');
 await expect(screen.locator('.stat-finance')).toContainText('Приход');
 await expect(screen.locator('.st-review')).toContainText('Частичный факт');
 await expect(screen.locator('.stat-finance [data-metric="0"]>span:last-child')).toHaveText('—');
 await widthCheck(page,info,'overview');
 for(const key of ['norm','km','capacity','article:work','article:parts','article:road'])await toggle(key).click();
 const item=toggle('item:0:'+fixtureIDs.order);
 await item.click();
 const trip=toggle('item:2:'+fixtureIDs.trip);
 await trip.click();
 await screen.locator('[data-pw=stats-metric][data-metric="2"]').click();
 for(const key of ['norm','km','capacity','article:work','article:parts','article:road'])await expect(toggle(key)).toHaveAttribute('aria-expanded','true');
 await expect(item).toHaveAttribute('aria-expanded','true');
 await expect(trip).toHaveAttribute('aria-expanded','true');
 await expect(screen.locator('.st-articles')).toContainText('Результат по статьям');
 await expect(screen.locator('[data-trip="'+fixtureIDs.trip+'"]')).toHaveCount(2);
 await screen.locator('[data-value=all]').click();
 await expect(screen.locator('[data-pw=stats-branch][aria-expanded=false]')).toHaveCount(0);
 await expect(screen.locator('.st-review [data-pw=journal]')).toHaveCount(1);
 await expect(screen.locator('.st-review [data-pw=stats-accept]')).toHaveCount(1);
 await toggle('article:parts').click();
 await expect(trip).toHaveAttribute('aria-expanded','true');
 await trip.scrollIntoViewIfNeeded();
 await widthCheck(page,info,'shared-trip');
 expect(await screen.locator('.st-line').evaluateAll(rows=>rows.filter(r=>r.scrollWidth>r.clientWidth+1).length)).toBe(0);
 await screen.locator('[data-value=reset]').click();
 await expect(screen.locator('[data-pw=stats-branch][aria-expanded=true]')).toHaveCount(0);
 await expect(screen.locator('[data-pw=stats-metric][data-metric="2"]')).toHaveAttribute('aria-pressed','true');
 expect(errors).toEqual([]);
});
test('statistics tree reopens after a round trip to a task',async({page},info)=>{
 const errors=await start(page,info,'schedule');
 const screen=page.locator('.stat-screen');
 const metric=screen.locator('[data-pw=stats-metric][data-metric="1"]');
 await metric.click();
 const group=screen.locator('[data-key="article:work"]'),item=screen.locator('[data-key="item:0:'+fixtureIDs.order+'"]');
 await group.click();await item.click();
 const link=screen.locator('.st-articles [data-kind=order]').first();
 await link.scrollIntoViewIfNeeded();
 await link.click();
 await expect(page.locator('.view-order.active [data-tree="metric:1"]')).toHaveAttribute('aria-pressed','true');
 await page.goBack();
 await expect(item).toHaveAttribute('aria-expanded','true');
 await expect(metric).toHaveAttribute('aria-pressed','true');
 await expect(link).toBeInViewport();
 expect(errors).toEqual([]);
});
test('plan-fact tree preserves a work between request, task and back, including bulk actions',async({page},info)=>{
 const errors=await start(page,info,'job');
 const tree=page.locator('.view.active .pf-tree').first(),button=prefix=>tree.locator('[data-tree^="'+prefix+'"]').first();
 await tree.locator('.u-task').first().scrollIntoViewIfNeeded();
 for(const key of ['metric:2','branch:','group:jobs:','entry:','more:articles','more:volume'])await button(key).click();
 await expect(button('entry:')).toHaveAttribute('aria-expanded','true');
 await expect(button('more:articles')).toHaveAttribute('aria-expanded','true');
 await tree.locator('[data-fin-open-task]').first().click();
 await expect(page.locator('.view-order.active')).toBeVisible();
 await expect(button('metric:2')).toHaveAttribute('aria-pressed','true');
 await expect(button('entry:')).toHaveAttribute('aria-expanded','true');
 await page.goBack();
 await expect(page.locator('#jobTabEstimate')).toHaveAttribute('aria-selected','true');
 await expect(button('metric:2')).toHaveAttribute('aria-pressed','true');
 await expect(button('entry:')).toHaveAttribute('aria-expanded','true');
 await button('all').click();
 await expect(tree.locator('[data-pf-pending]')).toHaveCount(0);
 await expect(tree.locator('[data-tree][aria-expanded=false]')).toHaveCount(0);
 await widthCheck(page,info,'request');
 await button('reset').click();
 await expect(tree.locator('[data-tree][aria-expanded=true]')).toHaveCount(0);
 expect(errors).toEqual([]);
});
for(const kind of ['job','order'])test('engineer physical plan-fact without money in '+kind,async({page},info)=>{
 const errors=await start(page,info,kind,'engineer');
 const block=page.locator('.view.active .pf-progress');
 await expect(block).toContainText('Доля маршрута, км');
 await block.locator('[data-progress=all]').click();
 await expect(block.locator('details:not([open])')).toHaveCount(0);
 await expect(block).not.toContainText(/грн|Приход|Расход|Выручка/i);
 await widthCheck(page,info,'engineer-'+kind);
 await block.locator('[data-progress=reset]').click();
 await expect(block.locator('details[open]')).toHaveCount(0);
 expect(errors).toEqual([]);
});

test('plan-fact tree controls trip circles and the route panel',async({page},info)=>{
 const errors=await start(page,info,'trip');
 const tree=page.locator('#tpEconomyPane .pf-tree'),circles=tree.locator('[data-tree^="circle:"]');
 await expect(circles.first()).toBeVisible();
 await tree.locator('[data-tree="all"]').click();
 await expect(tree.locator('[data-tree][aria-expanded=false]')).toHaveCount(0);
 await expect(page.locator('[data-fin-trip-planner]')).toHaveJSProperty('open',true);
 await expect(tree.locator('.circle-body')).toHaveCount(await circles.count());
 await circles.first().click();
 expect(await tree.locator('.circle-body').count()).toBe(await circles.count()-1);
 await expect(tree.locator('[data-tree="more:articles"]')).toHaveAttribute('aria-expanded','true');
 await tree.locator('[data-tree="reset"]').click();
 await expect(tree.locator('[aria-expanded=true][data-tree]')).toHaveCount(0);
 await expect(page.locator('[data-fin-trip-planner]')).toHaveJSProperty('open',false);
 expect(errors).toEqual([]);
});
