import {test,expect} from '@playwright/test';
import {installMockBackend,fixtureIDs} from './mock-backend.mjs';

function installCarry(){
 const db=window.supabase.createClient(),rpc=db.rpc.bind(db);
 const work={id:'work-1',equipment_id:'equipment-a',machine:'Манипулятор А',task:'task-1',number:7,
  source:'work-1',title:'Замена фильтров',hours:2.5,crew:2,status:'pool',rate:100,income:250,
  materials:[{title:'Фильтр',qty:3,unit:'шт'}],history:[{note:'№7 · остаток 2,5 чел·ч',actor:'Менеджер',at:'2026-10-01'}]};
 db.rpc=async(name,args)=>{
  if(name==='fin_carry_list')return {data:{items:[work]},error:null};
  const result=await rpc(name,args);
  if(name==='fin_flow_overview'&&args.p_kind==='job')result.data.machine_works=[work];
  return result;
 };
}
test('остаток открывает задание с нужной техникой и материалами',async({page},info)=>{
 await page.clock.setFixedTime(new Date('2026-10-01T08:00:00Z'));
 const config={role:'admin',theme:info.project.metadata.theme,financeJourney:true};
 await page.addInitScript({content:`(${installMockBackend})(${JSON.stringify(config)});(${installCarry})();`});
 await page.goto('/#/job/'+fixtureIDs.job);
 const tracker=page.locator('.view.active .eq-tracker');
 await expect(tracker).toContainText('В остатке · 2,5 чел·ч');
 await expect(tracker).toContainText('Манипулятор А');
 await tracker.locator('[data-machine-work]').click();
 const d=page.locator('dialog.linked-modal[open]');
 await expect(d).toContainText('Фильтр · 3 шт');
 await d.locator('summary').click();
 await expect(d).toContainText('№7 · остаток');
 expect(await d.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
 await d.locator('[type=submit]').click();
 await expect(page.locator('#orderMachine')).toHaveValue('equipment-a');
 await expect(page.locator('[data-pending-work]')).toContainText('Замена фильтров');
});
