import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';
// Старые «Сводка» (#/dash) и «График и работа» инженера (#/planner/mine) убраны: их адреса,
// закладки и ссылки ведут в «График», а в меню нет пункта старой страницы.
async function open(page,info,role,route){
 await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
 await page.clock.setFixedTime(new Date('2026-10-05T07:00:00Z'));
 await page.addInitScript(installMockBackend,{role,theme:info.project.metadata.theme,canonicalPlanner:true});await page.goto('/#/'+route);
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
}
for(const role of ['admin','engineer'])for(const route of ['dash','planner/mine'])test(`${role}: old #/${route} opens the graph`,async({page},info)=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await open(page,info,role,route);
 await expect(page.locator('.view-schedule')).toHaveClass(/active/);await expect(page.locator('.pw-calendar').first()).toBeVisible();
 await expect(page).toHaveURL(/#\/schedule$/);
 await expect(page.locator('.view-dash,#plMine,#attnBody,#mineList,.vg-feed')).toHaveCount(0);
 await expect(page.locator('.rail [data-sub="mine"],.subtab[data-sub="mine"]')).toHaveCount(0);
 expect(errors).toEqual([]);expect(await page.evaluate(()=>window.__visualQA.blockedWrites)).toEqual([]);
});
