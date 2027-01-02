import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';
import {mkdirSync} from 'node:fs';
// Редизайн дня графика (23.12): тексты брусков не наезжают, ночь полосами, «сейчас» со временем, люди кнопками на телефоне.
async function boot(page,info,role='admin'){
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());await page.clock.install({time:new Date('2026-10-05T10:00Z')});await page.addInitScript(installMockBackend,{role,theme:info.project.metadata.theme,canonicalPlanner:role==='engineer'?true:'resources'});await page.goto('/#/schedule');if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();await expect(page.locator('.pw-plan').first()).toBeVisible();return errors;
}
async function capture(page,info,name){const dir='test-results/planner-redesign/'+info.project.name;mkdirSync(dir,{recursive:true});await page.screenshot({path:dir+'/'+name+'.png'});}
const mobile=page=>page.locator('.pw-root').evaluate(e=>e.classList.contains('pw-mobile'));
// Видимые части бруска (и части строки времени) не пересекаются; обрезанное краем бруска не считается.
// Строки карточки не наезжают и в секциях дней, и в днях рядом (2–6 дней, неделя шкалой).
const overlaps=page=>page.locator(':is(.pw-day,.pw-week-scale) .pw-plan').evaluateAll(cards=>cards.flatMap(card=>{
 const box=card.getBoundingClientRect(),visible=els=>els.filter(e=>getComputedStyle(e).display!=='none'&&e.getClientRects().length).map(e=>({e,r:e.getBoundingClientRect()})).filter(({r})=>r.height>0&&r.width>0&&r.top<box.bottom-1&&r.left<box.right-1);
 const groups=[visible([...card.children]),...[...card.querySelectorAll('.event-time')].map(row=>visible([...row.children]))],bad=[];
 for(const items of groups)for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++){const a=items[i].r,b=items[j].r;if(a.left<b.right-1&&b.left<a.right-1&&a.top<b.bottom-1&&b.top<a.bottom-1)bad.push(card.dataset.part+':'+items[i].e.className+'×'+items[j].e.className);}
 return bad;
}));

test('planner redesign: card lines never overlap and warnings are a counted badge',async({page},info)=>{
 const errors=await boot(page,info);expect(await overlaps(page)).toEqual([]);
 const busy=page.locator('.pw-plan[data-part=busy]').first();await expect(busy.locator('.pw-plan-flag')).toBeVisible();await expect(busy.locator('.pw-plan-flag')).toHaveAttribute('data-tone','danger');await expect(busy).toHaveAttribute('aria-label',/Двойная занятость/);
 for(const zoom of ['100','60']){
  if(await mobile(page)){await page.locator('[data-pw=scale]').click();await page.locator('.pw-zoom [data-pw-scale]').fill(zoom);await page.locator('.pw-zoom [data-pw-scale]').dispatchEvent('input');await page.locator('.pw-zoom .dialog-head [data-pw-dialog-close]').click();}
  else{await page.locator('.desktop-scale [data-pw-scale]').fill(zoom);await page.locator('.desktop-scale [data-pw-scale]').dispatchEvent('input');}
  await expect(page.locator(':is(.pw-day,.pw-week-scale)').first()).toBeVisible();expect(await overlaps(page),'zoom '+zoom).toEqual([]);
 }
 await capture(page,info,'cards');expect(errors).toEqual([]);
});

test('planner redesign: night folds per day, the day bar names today and «now» shows its time',async({page},info)=>{
 const errors=await boot(page,info),day=page.locator('.pw-day').first();
 await expect(day).toHaveAttribute('data-night','folded');await expect(day.locator('.pw-day-bar')).toContainText('сегодня');await expect(page.locator('.pw-now-time')).toHaveText('13:00');
 await expect(day.locator('.pw-night[data-edge=top]')).toContainText('00–07');await day.locator('.pw-night[data-edge=top]').click();
 await expect(day).toHaveAttribute('data-night','open');await expect(day).toHaveAttribute('data-start','0');await expect(page.locator('.pw-day').nth(1)).toHaveAttribute('data-night','folded');await capture(page,info,'night-open');
 await day.locator('.pw-night').click();await expect(day).toHaveAttribute('data-night','folded');await expect(day).toHaveAttribute('data-start','7');
 expect(await page.evaluate(()=>window.__visualQA.plannerWrites)).toEqual([]);expect(errors).toEqual([]);
});

test('planner redesign: lane heads show busy of capacity; the phone switches people with buttons',async({page},info)=>{
 const errors=await boot(page,info);
 if(await mobile(page)){
  const chips=page.locator('.pw-person-chip');await expect(chips).toHaveCount(2);await expect(chips.first()).toHaveAttribute('aria-pressed','true');await expect(page.locator('.pw-tabs [data-mode=graph]')).toHaveAttribute('aria-selected','true');
  await chips.nth(1).click();await expect(chips.nth(1)).toHaveAttribute('aria-pressed','true');await expect(page.locator('.pw-day').first().locator('.pw-lane').nth(1)).toBeInViewport();await capture(page,info,'phone-second-person');
 }else{
  await expect(page.locator('.pw-crew .load-value').first()).toHaveText('10:00 из 18:00 ч · 56 %');await expect(page.locator('.pw-crew').first()).toHaveAttribute('data-load','ok');await expect(page.locator('.pw-crew-flag').first()).toBeVisible();
  const heading=page.viewportSize().width>1100;await page.locator('.pw-calendar').evaluate(e=>{e.scrollTop=300;});if(heading)await expect(page.locator('.pw-desktop-heading')).toBeVisible();await expect(page.locator('.pw-root')).toHaveAttribute('data-collapsed','false');
 }
 expect(errors).toEqual([]);
});
