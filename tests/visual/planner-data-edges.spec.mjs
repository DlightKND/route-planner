import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';
import {mkdirSync} from 'node:fs';

// П. 1–2 плана графика: неполные данные не пропадают, а остаются на графике с жёлтой пометкой
// и ждут решения в «Требует решения». Сценарий 'edges' в mock-backend.mjs.
const TRIP='30000000-0000-4000-8000-000000000001',OFF_TASK='20000000-0000-4000-8000-000000000114';
async function boot(page,info){
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
  await page.clock.install({time:new Date('2026-10-05T10:00Z')});
  await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,canonicalPlanner:'edges'});
  await page.goto('/#/schedule');
  if(await page.locator('#todayLater').isVisible().catch(()=>false))await page.locator('#todayLater').click();
  await expect(page.locator('.pw-plan').first()).toBeVisible();
  return errors;
}
async function shot(page,info,name){const path='test-results/planner-data-edges/'+info.project.name;mkdirSync(path,{recursive:true});await page.screenshot({path:path+'/'+name+'.png',animations:'disabled'});}
async function openOverview(page){const panel=page.locator('.pw-context');if(!await panel.isVisible())await page.locator('[data-pw=overview]').first().click();await expect(panel).toBeVisible();return panel;}

test('planner data edges: a trip without crew, a task off the route and a missing result are flagged and explained',async({page},info)=>{
  const errors=await boot(page,info);
  // Бруски выезда без экипажа стоят по команде заданий: жёлтый флажок, без красной кромки конфликта.
  const road=page.locator(`.pw-plan[data-key="road:${TRIP}:0"]`).first();
  await expect(road).toHaveAttribute('aria-label',/Экипаж выезда не назначен/);
  await expect(road).not.toHaveAttribute('data-conflict',/./);
  await expect(road.locator('.pw-plan-flag')).toHaveAttribute('data-tone','warning');
  const off=page.locator(`.pw-plan[data-key="work:${OFF_TASK}:${TRIP}"]`).first();
  await expect(off).toHaveAttribute('aria-label',/Задание не на маршруте выезда/);
  await shot(page,info,'day');
  const panel=await openOverview(page);
  const crew=panel.locator('[data-queue=trip-crew]'),route=panel.locator('[data-queue=route]'),missing=panel.locator('[data-queue=result-missing]');
  await expect(crew).toHaveAttribute('data-tone','warning');await expect(crew).toContainText('Выезд без экипажа');await expect(crew).toContainText('Выезд DLS-TRP-01/10/26-58 · 05.10 · по команде заданий');
  await expect(route).toContainText('Выезд DLS-TRP-01/10/26-58 · DLS-TSK-01/10/26-114 не на маршруте');
  await expect(missing).toHaveAttribute('data-tone','warning');await expect(missing).toContainText('DLS-TSK-01/10/26-115 · Выезд DLS-TRP-01/10/26-59 завершён 01.10');
  // Черновик завершённого выезда больше не «Просрочено», хотя сервер отдаёт его в просроченных.
  await expect(panel.locator('[data-queue=overdue]')).toHaveCount(0);
  await shot(page,info,'overview');
  // Карточка выезда: почему так стоит и куда идти исправлять.
  await crew.click();
  const note=page.locator('.pw-conflict[data-conflict=crew-missing]');
  await expect(note).toHaveAttribute('data-tone','warning');await expect(note).toHaveAttribute('role','status');
  await expect(note).toContainText('График построен по команде его заданий: Анна Смирнова, Иван Коваленко.');
  await expect(note.locator('[data-pw=full]')).toHaveText('Назначить экипаж →');
  await expect(page.locator('.pw-conflict[data-conflict=off-route]')).toContainText('Задание DLS-TSK-01/10/26-114 не на маршруте');
  await expect(page.locator('.pw-conflict[data-conflict=off-route] [data-pw=full]')).toHaveText('Пересчитать маршрут в выезде →');
  await shot(page,info,'trip');
  // Карточка задания из завершённого выезда: результат, а не перенос.
  await page.locator('.pw-context .context-head [data-pw=overview]').click();
  await page.locator('.pw-context [data-queue=result-missing]').click();
  const result=page.locator('.pw-conflict[data-conflict=result-missing]');
  await expect(result).toContainText('Выезд DLS-TRP-01/10/26-59 завершён 01.10, а задание всё ещё «Черновик». Внесите результат или закройте задание.');
  await expect(result.locator('[data-pw=full]')).toHaveText('Внести результат →');
  await expect(page.locator('.pw-conflict[data-conflict=overdue]')).toHaveCount(0);
  await shot(page,info,'task');
  expect(errors).toEqual([]);
});
