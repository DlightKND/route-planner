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
test('statistics finance is the shared plan-fact table and expands with the screen',async({page},info)=>{
 const errors=await start(page,info,'schedule');
 const screen=page.locator('.stat-screen'),toggle=key=>screen.locator('[data-key="'+key+'"]');
 const finance=screen.locator('.stat-finance .pf-grid'),node=key=>finance.locator('[data-tree="'+key+'"]');
 await expect(finance.locator('.pg-head')).toContainText('Расход');
 await expect(finance.locator('.st-review')).toContainText('Частичный факт');
 await expect(finance.locator('.pg-row.root')).toContainText('Всё за период');
 await widthCheck(page,info,'overview');
 for(const key of ['norm','km','capacity'])await toggle(key).click();
 const task=node('branch:'+fixtureIDs.order),trip=node('circle:'+fixtureIDs.trip+':period');
 await task.click();await trip.click();
 for(const key of ['norm','km','capacity'])await expect(toggle(key)).toHaveAttribute('aria-expanded','true');
 await expect(task).toHaveAttribute('aria-expanded','true');
 await expect(trip).toHaveAttribute('aria-expanded','true');
 await expect(finance.locator('[data-tree^="art:'+fixtureIDs.trip+':period:"]')).toHaveCount(3);
 await screen.locator('[data-value=all]').click();
 await expect(screen.locator('[data-pw=stats-branch][aria-expanded=false]')).toHaveCount(0);
 await expect(finance.locator('[data-tree][aria-expanded=false]')).toHaveCount(0);
 await expect(finance.locator('.st-review [data-pw=journal]')).toHaveCount(1);
 await expect(finance.locator('.st-review [data-pw=stats-accept]')).toHaveCount(1);
 await trip.scrollIntoViewIfNeeded();
 await widthCheck(page,info,'shared-trip');
 expect(await finance.locator('.pg-row').evaluateAll(rows=>rows.filter(r=>r.scrollWidth>r.clientWidth+1).length)).toBe(0);
 await screen.locator('[data-value=reset]').click();
 await expect(screen.locator('[data-pw=stats-branch][aria-expanded=true]')).toHaveCount(0);
 await expect(finance.locator('[data-tree][aria-expanded=true]')).toHaveCount(0);
 expect(errors).toEqual([]);
});
test('statistics tree reopens after a round trip to a task',async({page},info)=>{
 const errors=await start(page,info,'schedule');
 const finance=page.locator('.stat-screen .stat-finance .pf-grid');
 const task=finance.locator('[data-tree="branch:'+fixtureIDs.order+'"]');
 await task.click();
 await expect(task).toHaveAttribute('aria-expanded','true');
 const link=finance.locator('[data-fin-open-task="'+fixtureIDs.order+'"]').first();
 // click() сам прокручивает и повторяет попытку, если дерево успело перерисоваться.
 await link.click();
 await expect(page.locator('.view-order.active .pf-grid .pg-table')).toBeVisible();
 await page.goBack();
 await expect(task).toHaveAttribute('aria-expanded','true');
 await expect(link).toBeInViewport();
 expect(errors).toEqual([]);
});
test('plan-fact tree preserves a work between request, task and back, including bulk actions',async({page},info)=>{
 const errors=await start(page,info,'job');
 const tree=page.locator('.view.active .pf-tree').first(),button=prefix=>tree.locator('[data-tree^="'+prefix+'"]').first();
 await expect(button('works:')).toHaveAttribute('aria-expanded','true');
 for(const key of ['branch:','group:jobs:','entry:','more:volume'])await button(key).click();
 await expect(button('entry:')).toHaveAttribute('aria-expanded','true');
 await expect(tree.locator('.pg-card')).toContainText('Как посчитано');
 await tree.locator('[data-fin-open-task]').first().click();
 await expect(page.locator('.view-order.active')).toBeVisible();
 await expect(button('entry:')).toHaveAttribute('aria-expanded','true');
 await page.goBack();
 await expect(page.locator('#jobTabEstimate')).toHaveAttribute('aria-selected','true');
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

test('plan-fact tree controls trip circles; the circle plan lives in the tasks tab',async({page},info)=>{
 const errors=await start(page,info,'trip');
 const tree=page.locator('#tpEconomyPane .pf-tree'),articles=tree.locator('[data-tree^="art:"]');
 await expect(articles).toHaveCount(3);
 await expect(articles.first()).toHaveAttribute('aria-expanded','true');
 await tree.locator('[data-tree="all"]').click();
 await expect(tree.locator('[data-tree][aria-expanded=false]')).toHaveCount(0);
 const rings=tree.locator('[data-tree^="ring:"]');
 await expect(tree.locator('.pg-card.virt')).toHaveCount(await rings.count());
 await rings.first().click();
 expect(await tree.locator('.pg-card.virt').count()).toBe(await rings.count()-1);
 await expect(tree.locator('[data-tree="more:volume"]')).toHaveAttribute('aria-expanded','true');
 await tree.locator('[data-tree="reset"]').click();
 await expect(tree.locator('[aria-expanded=true][data-tree]')).toHaveCount(0);
 await expect(page.locator('#tpEconomyPane [data-fin-trip-planner]')).toHaveCount(0);
 await page.locator('#tpTabPlan').click();
 const planner=page.locator('#tpPlanPane [data-fin-trip-planner]');
 await planner.locator('summary').click();
 await expect(planner).toHaveJSProperty('open',true);
 await expect(planner.locator('[data-fin-trip-plan]')).toContainText('Версия плана');
 expect(errors).toEqual([]);
});

test('statistics variant A keeps six readable graphs, real segment proportions and independent branches',async({page},info)=>{
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
 await page.clock.setFixedTime(new Date('2026-10-05T10:00:00Z'));
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,canonicalPlanner:'stats-bullets'});
 await page.goto('/#/schedule');
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 await page.locator('[data-pw=mode][data-mode=stats]:visible').first().click();
 const work=page.locator('.stat-work'),cards=work.locator('[data-stat-bullet]:not([data-stat-bullet=chrono])');
 await expect(cards).toHaveCount(6);
 await expect(work.locator('.pg-b-hero .pg-b-said')).toContainText('Сверхурочные 11 ч · 40,7% факта');
 await expect(work.locator('.pg-b-hero .pg-b-status')).toContainText('Перерасход +7 ч');
 // Итоги — плитками над графиками; хронология — своей карточкой.
 await expect(work.locator('[data-stat-kpi=fund] .pg-b-tval')).toContainText('75%');
 await expect(work.locator('[data-stat-kpi=eff]')).toContainText('Перерасход +7 ч');
 await expect(work.locator('[data-stat-bullet=chrono]')).toContainText('Хронология загрузки');
 await expect(work.locator('[data-stat-bullet=load] .pg-b-numbox[data-seg=paid-fact]')).toContainText('16');
 await expect(work.locator('.pg-chrono-bars .actual-over')).toHaveCount(1);
 await page.evaluate(()=>document.fonts.ready);
 const load=work.locator('.pg-b-hero'),solid=load.locator('.pg-b-seg.paid-fact');
 await expect(solid).toHaveAttribute('data-ui','geometry');
 await expect(solid).not.toHaveCSS('background-color','rgba(0, 0, 0, 0)');
 await expect(load.locator('.paid-plan')).toHaveCSS('outline-width','1px');
 // Разница с планом — размерная линия, отметка плана — тонкий штрих поперёк факта.
 await expect(load.locator('.pg-b-dim i')).toHaveCSS('border-left-style','solid');
 await expect(load.locator('.pg-b-target')).toHaveCSS('width','2px');
 await expect(load.locator('.pg-b-readout')).toContainText('+7 ч · эффективность 74,1%');
 await expect(cards.locator('.pg-b-bg')).toHaveCount(6);
 expect(await cards.locator('.pg-b-bg').evaluateAll(bgs=>bgs.every(el=>{
  const s=getComputedStyle(el);
  return s.backgroundColor==='rgba(0, 0, 0, 0)'&&s.backgroundImage==='none';
 }))).toBe(true);
 const dotOffset=()=>work.locator('.pg-chrono-plot').evaluate(plot=>{
  const path=plot.querySelector('path.plan:not(.under)'),dot=plot.querySelector('.dot.plan').getBoundingClientRect();
  const bar=plot.querySelector('.pg-chrono-bars>.plan:not(.dot)').getBoundingClientRect();
  const first=path.getPointAtLength(0).matrixTransform(path.getScreenCTM());
  return Math.max(Math.abs(first.x-bar.left-bar.width/2),Math.abs(first.y-bar.top),Math.abs(first.x-dot.left-dot.width/2));
 });
 await expect.poll(dotOffset).toBeLessThan(1);
 // Подписи, шкалы и легенды — внутри карточки. Дорожки и хронология доходят до правого края,
 // легенды начинаются от левого края, как заголовок.
 const compositions=work.locator('.pg-bullets :is(.pg-b-plot,.pg-chrono,.pg-chrono-leg)');
 await expect(compositions).toHaveCount(10);
 await expect.poll(()=>compositions.evaluateAll(nodes=>Math.max(...nodes.map(el=>{
  const parts=el.matches('.pg-chrono-leg')?'span':el.matches('.pg-chrono')?'.pg-chrono-y span,.pg-chrono-scroll':
   '.pg-b-stage,.pg-b-rl,.pg-b-vl,.pg-b-tick,.pg-b-fundhead span,.pg-b-readout b';
  const boxes=[...el.querySelectorAll(parts)].map(x=>x.getBoundingClientRect()).filter(r=>r.width);
  const card=el.closest('[data-stat-bullet]'),box=card.getBoundingClientRect(),style=getComputedStyle(card);
  const left=box.left+parseFloat(style.borderLeftWidth)+parseFloat(style.paddingLeft);
  const right=box.right-parseFloat(style.borderRightWidth)-parseFloat(style.paddingRight);
  const l=Math.min(...boxes.map(r=>r.left)),r=Math.max(...boxes.map(r=>r.right));
  return Math.max(left-l,r-right,el.matches('.pg-chrono-leg')?Math.abs(l-left):Math.abs(r-right));
 })))).toBeLessThan(1);
 const toggle=k=>work.locator('[data-key="'+k+'"]');
 for(const key of ['duration','road'])await toggle(key).click();
 const table=work.locator('[data-pw=stats-table]');
 await table.click();
 await expect(work.locator('.pg-one')).toBeHidden();
 await expect(cards.first()).toBeVisible();
 await table.click();
 for(const key of ['duration','road'])await expect(toggle(key)).toHaveAttribute('aria-expanded','true');
 const trip=work.locator('[data-stat-bullet=trip] .pg-b-lane.fact');
 await trip.scrollIntoViewIfNeeded();
 const segments=await trip.locator('.pg-b-seg').evaluateAll(els=>els.map(el=>{
  const b=el.getBoundingClientRect(),bar=el.parentElement.getBoundingClientRect();
  return {width:b.width,share:b.width/bar.width,left:b.left,right:b.right,height:b.height};
 }));
 expect(segments).toHaveLength(3);
 for(const [i,hours] of [9,4.5,0.5].entries()){
  expect(segments[i].height).toBeGreaterThan(14);
  expect(Math.abs(segments[i].share-hours/14)).toBeLessThan(0.014);
  if(i)expect(Math.abs(segments[i].left-segments[i-1].right)).toBeLessThan(1);
 }
 expect(await cards.evaluateAll(nodes=>nodes.flatMap(card=>{
  const {left,right}=card.getBoundingClientRect();
  return [...card.querySelectorAll('.pg-b-vl,.pg-b-rl,.pg-b-tick,.pg-b-fundhead span,.pg-b-readout b')].filter(el=>{
   const b=el.getBoundingClientRect();
   return b.width&&(b.left<left||b.right>right);
  }).map(el=>el.textContent);
 }))).toEqual([]);
 const road=trip.locator('.trip-road');
 await road.focus();
 await page.evaluate(()=>document.dispatchEvent(new Event('scroll')));
 await expect(road.locator('.pg-b-tip')).toBeVisible();
 await expect(road.locator('.pg-b-tip')).toContainText('4,5 ч');
 await road.click();
 const popup=work.locator('.pg-b-popup');
 await expect(popup).toContainText('4,5 ч');
 await popup.getByRole('button',{name:'Следующий сегмент'}).click();
 await expect(popup).toContainText('0,5 ч');
 const bounds=await popup.boundingBox();
 expect(bounds.x).toBeGreaterThanOrEqual(0);
 expect(bounds.x+bounds.width).toBeLessThanOrEqual(page.viewportSize().width+1);
 await page.keyboard.press('Escape');
 await expect(popup).toBeHidden();
 await widthCheck(page,info,'stat-bullets');
 await work.locator('.pg-chrono-day').first().click();
 await expect(page.locator('#pw-dialog')).toContainText('Факт 27 ч, сверхурочные 11 ч, сверх фонда +9 ч');
 await expect(work.locator('[data-stat-bullet=chrono]')).not.toContainText('номинал');
 await expect(work.locator('.pg-chrono-bars .above-fact')).toHaveCount(1);
 expect(errors).toEqual([]);
});
