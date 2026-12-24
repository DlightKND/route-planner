import {test,expect} from '@playwright/test';
import {installMockBackend,fixtureIDs} from './mock-backend.mjs';
import {auditApplicationDesign} from './application-design-audit.mjs';
// График, этап 3а: время событий по заявке — в её расходе. Отчёт по выезду (06.10) уже прошёл,
// разбор с клиентом идёт (07.10, 12:30 по Киеву), подготовка акта — впереди.
const ENGINEER='00000000-0000-4000-8000-000000000002',OTHER='00000000-0000-4000-8000-000000000003';
test.beforeEach(async({page})=>{
 await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
});
async function boot(page,info,hash,time='2026-10-07T09:30:00Z',financeJourney=true){
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.clock.setFixedTime(new Date(time));
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,financeJourney,canonicalPlanner:'events'});
 await page.goto(hash);
 await page.addLocatorHandler(page.locator('#todayOverlay.on #todayLater'),b=>b.click());
 return errors;
}
const addEvents=page=>page.evaluate(async([engineer,other,job])=>{
 const db=window.supabase.createClient();
 for(const [i,e] of [[1,{kind:'meeting',title:'Разбор замечаний с клиентом',people:[engineer,other],date:'2026-10-07',start:12,end:13}],
  [2,{kind:'office',title:'Подготовка акта',people:[engineer],date:'2026-10-08',start:9,end:11}]]){
  const {error}=await db.rpc('planner_event_apply',{p_operation:crypto.randomUUID(),p_reason:'Тест',p_changes:[{source_key:'event:42000000-0000-4000-8000-00000000000'+i,
   expected_revision:0,people:e.people,parts:[{date:e.date,start:e.start,end:e.end}],event:{kind:e.kind,title:e.title,job_id:job,note:null}}]});
  if(error)throw Error(error.message);
 }
},[ENGINEER,OTHER,fixtureIDs.job]);

test('request plan-fact puts event time of the request into its expense',async({page},info)=>{
 const errors=await boot(page,info,'/#/job/'+fixtureIDs.job);
 const view=page.locator('.view-job.active');
 await expect(view.locator('.linked-overview:visible .lf-grid')).toBeVisible();
 await addEvents(page);
 await view.locator('[data-pf]').first().click();
 const office=view.locator('.pg-row').filter({has:page.locator('[data-tree="office:'+fixtureIDs.job+'"]')});
 await expect(office).toContainText('3 события · 5,5 чел·ч по себестоимости часа · факт — по графику');
 await expect(office.locator('.pg-g.g1 .pg-p')).toContainText('1 050');
 await expect(office.locator('.pg-g.g1 .pg-p .pg-acc')).toContainText('2 800');
 await expect(office.locator('.pg-g.g1 .pg-f')).toHaveText('1 050');
 // Приход и результат у расхода «на нас» не показываются.
 await expect(office.locator('.pg-g.g0.empty')).toHaveCount(1);
 await view.locator('[data-tree="office:'+fixtureIDs.job+'"]').click();
 const rows=view.locator('.pg-row').filter({hasText:/Отчёт по выезду|Разбор замечаний с клиентом|Подготовка акта/});
 await expect(rows).toHaveCount(3);
 await expect(rows.nth(0)).toContainText('Прошло');
 await expect(rows.nth(0)).toContainText('Офис · 06.10, 09:00–10:30');
 await expect(rows.nth(1)).toContainText('Идёт');
 await expect(rows.nth(1).locator('.pg-g.g1 .pg-f')).toHaveText('—');
 await expect(rows.nth(2)).toContainText('Впереди');
 // В объёмах — строка «Офис и совещания» с часами плана и прошедших событий.
 await view.locator('[data-tree="more:volume"]').click();
 await expect(view.locator('#pf-request-volume .pg-vol-row').filter({hasText:'Офис и совещания'})).toContainText('5,5');
 await auditApplicationDesign(page);
 expect(errors).toEqual([]);
});

test('the event card tells how much time goes to the request',async({page},info)=>{
 test.skip(!!info.project.use.hasTouch,'opens the card from the event panel with a mouse');
 // Финансовый сценарий здесь не нужен: в нём заявка ссылается на свои задания по кругу.
 const errors=await boot(page,info,'/#/schedule','2026-10-05T10:00:00Z',false);
 await expect(page.locator('.pw-plan.pw-event').first()).toBeVisible();
 const report=page.locator('.pw-plan.pw-event').filter({hasText:'Отчёт по выезду'}).first();
 await report.scrollIntoViewIfNeeded();
 await report.click();
 await page.locator('[data-pw=event-edit]').filter({visible:true}).first().click();
 const card=page.locator('.pw-event-dialog');
 await expect(card).toBeVisible();
 const note=card.locator('[data-event-job-note]');
 await expect(note).toHaveText('Время войдёт в затраты заявки: 1,5 чел·ч.');
 await card.locator('[name=job_id]').selectOption('');
 await expect(note).toBeHidden();
 expect(errors).toEqual([]);
});
