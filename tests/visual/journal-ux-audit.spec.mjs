import {test,expect} from '@playwright/test';
import {mkdirSync} from 'node:fs';
import {installMockBackend,fixtureIDs} from './mock-backend.mjs';
const tripKey='trip:'+fixtureIDs.trip;
async function start(page,info,{queue=false}={}){
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{const u=new URL(r.request().url());if(u.hostname.endsWith('tile.openstreetmap.org'))return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#e6e2d6"/><path d="M0 90L256 160 M70 0L180 256" stroke="white" stroke-width="10"/></svg>'});return u.origin==='http://127.0.0.1:4173'?r.continue():r.abort();});
 await page.clock.install({time:new Date('2026-10-05T17:00Z')});
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,preserveRanges:true,...(queue?{unassignedJourney:true,unassignedCount:14}:{unifiedJournalJourney:true})});
 await page.goto('/#/journal');if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();if(!queue)await page.locator('[data-ut-mode=all]').click();await expect(page.locator('[data-ut-card]').first()).toBeVisible();return errors;
}
async function capture(page,info,name){mkdirSync('test-results/journal-ux-audit/'+info.project.name,{recursive:true});await page.screenshot({path:'test-results/journal-ux-audit/'+info.project.name+'/'+name+'.png',animations:'disabled'});expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width+1);}
async function clean(page,errors){expect(errors).toEqual([]);expect(await page.evaluate(()=>window.__visualQA.blockedWrites)).toEqual([]);}

test('audit 03: standalone GPS register keeps the list visible and retains filters and merge selection',async({page},info)=>{
 const errors=await start(page,info,{queue:true});await expect(page.locator('[data-ut-card]')).toHaveCount(14);
 await expect(page.getByRole('table',{name:'Записи GPS'})).toBeVisible();
 await expect(page.locator('.gj-detail')).toBeHidden();
 await expect(page.getByRole('searchbox',{name:'Поиск GPS-записей'})).toBeVisible();
 await capture(page,info,'01-compact-queue');await page.locator('[data-gj-menu=filters]>summary').click();await expect(page.locator('[data-ut-vehicle]')).toBeVisible();await page.keyboard.press('Escape');await expect(page.locator('[data-ut-vehicle]')).toBeHidden();await page.locator('[data-gj-menu=actions]>summary').click();await page.locator('[data-ut-choose]').click();await expect(page.locator('[data-ut-select]').first()).toBeVisible();await clean(page,errors);
});

