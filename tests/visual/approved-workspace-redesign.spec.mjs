import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';
async function boot(page,info,route='catalog',role='admin'){
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());await page.clock.install({time:new Date('2026-10-05T10:00Z')});await page.addInitScript(installMockBackend,{role,theme:info.project.metadata.theme,canonicalPlanner:true,catalogueJourney:true});await page.goto('/#/'+route);if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();return errors;
}
async function capture(page,info,name){const dir='test-results/approved-workspace/'+info.project.name;mkdirSync(dir,{recursive:true});await page.screenshot({path:dir+'/'+name+'.png'});writeFileSync(dir+'/'+name+'.json',JSON.stringify(await page.evaluate(()=>Object.fromEntries(['.pw-title-row','.pw-tabs','.pw-tabs button','.desktop-scale','.desktop-scale output','.pw-toolbar','.settings-body','.settings-param-shell','.settings-param-section'].map(s=>{const e=document.querySelector(s);if(!e)return [s,null];const r=e.getBoundingClientRect(),c=getComputedStyle(e);return [s,{x:r.x,y:r.y,w:r.width,h:r.height,display:c.display,font:c.font,min:c.minHeight,pad:c.padding}];}))),null,2));}
async function clean(page,errors){expect(errors).toEqual([]);expect(await page.evaluate(()=>window.__visualQA.blockedWrites)).toEqual([]);expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);}
// Каталог на шаблоне диспетчера: быстрые фильтры со счётчиками, сортировка одним выбором в меню фильтров,
// техника — деревом как в план-факте. Всё без записи в базу.
const rows=(page,list)=>page.locator(list+' tbody tr.dp-row');
const folders=page=>page.locator('#emList tbody tr.dt-row.lv1');
const models=page=>page.locator('#emList tbody tr.dt-row.lv2');
async function pickSort(page,section,key){await page.locator(section+' details.dp-menu.is-sheet>summary').click();await page.locator(section+' [data-dir-sort]').selectOption(key);await page.locator(section+' [data-dp-apply]').click();}
test('catalogue: chips, one sort menu and a folder tree combine and reset without writes',async({page},info)=>{
 const errors=await boot(page,info);await page.locator('.view-catalog .dp-tab[data-csub=models]').click();
 // Дерево: семейства по алфавиту, «Развернуть всё» открывает модели, стрелка сворачивает ветку.
 await expect(folders(page)).toHaveText([/Двигатель/,/Кран-маніпулятор/]);
 await page.locator('#emList [data-tree-all=open]').click();await expect(models(page)).toHaveCount(3);
 const crane=folders(page).filter({hasText:'Кран-маніпулятор'}).locator('[data-tree-toggle]');
 await crane.click();await expect(crane).toHaveAttribute('aria-expanded','false');await expect(models(page)).toHaveCount(1);
 await crane.click();await expect(models(page)).toHaveCount(3);
 const chev=await crane.boundingBox();expect(chev.height).toBeGreaterThanOrEqual(24);
 // Поиск по модели раскрывает найденные ветки.
 await page.locator('#emSearch').fill('5.72');await expect(models(page)).toHaveCount(1);await expect(models(page)).toContainText('5.72');await capture(page,info,'equipment-tree');
 await page.locator('#emSearch').fill('');
 // Дерево можно собрать и по производителям.
 await page.locator('#emTree [data-em-tree=maker]').click();await expect(folders(page)).toHaveText([/Hatz/,/HIAB/,/PALMS/]);
 await page.locator('#emTree [data-em-tree=family]').click();await expect(folders(page)).toHaveText([/Двигатель/,/Кран-маніпулятор/]);
 // Материалы: «Все» со счётчиком, архив — отдельным фильтром, сортировка «дороже» считается в значке фильтров.
 await page.locator('.view-catalog .dp-tab[data-csub=materials]').click();
 const all=page.locator('#catMaterials .dp-chip[data-dp-chip=all]');await all.click();await expect(all).toHaveAttribute('aria-pressed','true');
 await expect(rows(page,'#stockList')).toHaveCount(3);await expect(all).toHaveText(/^Все 3$/);
 await page.locator('#catMaterials .dp-chip[data-dp-chip=archive]').click();await expect(rows(page,'#stockList')).toHaveCount(1);
 await page.locator('#catMaterials .dp-chip[data-dp-chip=archive]').click();await expect(rows(page,'#stockList')).toHaveCount(3);
 await pickSort(page,'#catMaterials','price');await expect(page.locator('#catMaterials [data-dp-filter-count]')).toHaveText('1');
 const prices=await rows(page,'#stockList').evaluateAll(list=>list.map(r=>r.querySelector('.dp-c-main')?.textContent||''));expect(prices).toHaveLength(3);
 await page.locator('#stockSearch').fill('нет такого материала');await expect(rows(page,'#stockList')).toHaveCount(0);
 await expect(page.locator('#stockList')).toContainText('не найдены');await capture(page,info,'material-empty');
 await page.locator('#stockList [data-dp-reset]').click();await expect(rows(page,'#stockList')).toHaveCount(3);
 await expect(page.locator('#stockSearch')).toHaveValue('');await expect(page.locator('#catMaterials [data-dp-filter-count]')).toBeHidden();
 await clean(page,errors);
});
test('schedule discloses only one date in days and weeks, preserving boundaries and available empty weekends',async({page},info)=>{
 const errors=await boot(page,info,'schedule');await page.locator('[data-pw=period]').click();await page.locator('.pw-dialog [name=from]').fill('2026-10-05');await page.locator('.pw-dialog [name=to]').fill('2026-10-11');await page.locator('.pw-dialog [type=submit]').click();await expect(page.locator('.pw-plan')).toHaveCount(6);if(!info.project.use.hasTouch){const output=await page.locator('.desktop-scale output').boundingBox();expect(output.x+output.width).toBeLessThanOrEqual(info.project.use.viewport.width);await expect(page.locator('.pw-title-row')).toHaveCSS('min-height','64px');}const row=page.locator('.pw-day').first();await expect(row.locator('.pw-day-window-row')).toHaveCount(0);await expect(row.locator('.pw-day-bar')).toBeVisible();await expect(row.locator('.pw-day-bar [data-pw=workday-edit]')).toHaveCount(2);await capture(page,info,'day-expanded');
 if(info.project.use.hasTouch){await page.locator('[data-pw=scale]').click();await page.locator('.pw-zoom [data-pw-scale]').fill('0');await page.locator('.pw-zoom [data-pw-scale]').dispatchEvent('input');await page.locator('.pw-zoom .dialog-head [data-pw-dialog-close]').click();}else{await page.locator('.desktop-scale [data-pw-scale]').fill('0');await page.locator('.desktop-scale [data-pw-scale]').dispatchEvent('input');}
 await expect(page.locator('.pw-week-day')).toHaveCount(7);const days=page.locator(await page.locator('.pw-week-scale').count()?'.pw-week-day-head':'.pw-week-day');await expect(days).toHaveCount(7);await expect(page.locator('.pw-week-day-settings:visible')).toHaveCount(0);await days.nth(1).locator('[data-pw=day-toggle]').click();await expect(days.nth(1).locator('.pw-week-day-settings:visible')).toHaveCount(2);await days.nth(5).locator('[data-pw=day-toggle]').click();await expect(days.nth(1).locator('.pw-week-day-settings:visible')).toHaveCount(0);await expect(days.nth(5).locator('[data-pw=workday-edit]').first()).toBeVisible();await days.nth(5).locator('[data-pw=workday-edit]').first().click();await expect(page.locator('.pw-workday-dialog')).toBeVisible();await expect(page.locator('.pw-workday-dialog [data-pw=overtime-picker]')).toBeVisible();await page.locator('.pw-workday-dialog .dialog-head [data-pw-dialog-close]').click();await capture(page,info,'week-expanded');expect(await page.evaluate(()=>window.__visualQA.staffDayWrites)).toEqual([]);await clean(page,errors);
});
test('settings keeps one purposeful section and cancels parameter drafts across sections',async({page},info)=>{
 const errors=await boot(page,info,'settings','admin');await expect(page.locator('[data-settings-section=day]')).toBeVisible();await expect(page.locator('[data-settings-section=gps]')).toBeHidden();await expect(page.locator('.settings-savebar')).toBeHidden();await page.locator('#stDayEnd').fill('17');await expect(page.locator('.settings-savebar')).toBeVisible();await page.locator('#settingsNav [data-sec=gps]').click();await expect(page.locator('#stStayRad')).toBeVisible();await expect(page.locator('#stDayEnd')).toBeHidden();await page.locator('#settingsNav [data-sec=day]').click();await expect(page.locator('#stDayEnd')).toHaveValue('17');await page.locator('#stCancel').click();await expect(page.locator('#stDayEnd')).toHaveValue('16');await expect(page.locator('.settings-savebar')).toBeHidden();await capture(page,info,'settings-day');await page.locator('#settingsNav [data-sec=tariffs]').click();await expect(page.locator('#stCur')).toBeVisible();await expect(page.locator('.view-settings #tpList')).toHaveCount(0);await clean(page,errors);
});
