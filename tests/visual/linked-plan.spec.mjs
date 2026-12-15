import {test,expect} from '@playwright/test';
import {installMockBackend,fixtureIDs} from './mock-backend.mjs';

async function visit(page,testInfo,key,role='admin'){
 await page.clock.setFixedTime(new Date('2026-10-01T08:00:00Z'));
 await page.addInitScript(installMockBackend,{role,theme:testInfo.project.metadata.theme,financeJourney:true});
 await page.goto('/#/'+key+'/'+fixtureIDs[key]);
 await expect(page.locator('.linked-overview:visible .lf-grid')).toBeVisible();
}
const visible=(page,s)=>page.locator('.view.active .linked-overview:visible '+s).first();
test('shared context layout and links on all three cards',async({page},testInfo)=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await visit(page,testInfo,'job');
 for(const [kind,group,next] of [['job','tasks','order'],['order','trips','trip'],['trip','jobs','job']]){
   await expect(page.locator('.view-'+kind+'.active .linked-overview .lf-grid')).toBeVisible();
   await expect(visible(page,kind==='job'?'#requestContext':'.lf-info')).toBeVisible();
   await expect(visible(page,'.lf-finance')).toBeVisible();
   if(kind==='job')await expect(visible(page,'.lf-bar')).toBeVisible();
   await visible(page,'[data-list="1"]').click();
   const sizes=await visible(page,'.lf-grid').evaluate(g=>[
     ...[...g.querySelectorAll('.lf-links,.lf-side,.lf-values,.lf-record,.lf-line')].filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className),
     ...(getComputedStyle(g).display==='grid'&&Math.abs(g.firstChild.getBoundingClientRect().bottom-g.lastElementChild.getBoundingClientRect().bottom)>1?['bottom']:[])
   ]);
   expect(sizes).toEqual([]);
   const row=visible(page,'[data-group="'+group+'"] .lf-record');
   await row.click();await expect(visible(page,'.lf-peek')).toBeVisible();
   await visible(page,'[data-back]').click();
   await row.click();await visible(page,'[data-go]').click();
   await expect(page.locator('.view-'+next+'.active')).toBeVisible();
 }
 expect(errors).toEqual([]);
});
test('repricing preview defaults to planned and requires reason for started',async({page},testInfo)=>{
 await visit(page,testInfo,'job');
 await visible(page,'[data-price]').click();
 await page.locator('dialog[open] [data-fin-action="terms-save"]').click();
 const modal=page.locator('dialog.linked-modal');
 await expect(modal).toBeVisible();
 await expect(modal.locator('[value=planned]')).toBeChecked();
 await modal.locator('[value=started]').check();
 await modal.locator('[type=submit]').click();await expect(modal).toBeVisible();
 await modal.locator('[name=reason]').fill('Изменение объёма');
 await modal.locator('[type=submit]').click();await expect(modal).toHaveCount(0);
 await expect(page.locator('dialog.entity-panel-dialog[open]')).toHaveCount(0);
});
test('launch requires crew selection and confirmation, then writes once',async({page},testInfo)=>{
 await visit(page,testInfo,'trip');
 await page.locator('#tripRecordResult').click();
 const m=page.locator('dialog.linked-modal');
 await expect(m).toBeVisible();
 await m.locator('[type=checkbox]').check();
 await m.locator('[type=submit]').click();await expect(m).toBeVisible();
 await m.locator('select').selectOption({index:1});await m.locator('[type=submit]').click();
 await expect(m).toHaveCount(0);
 await expect.poll(()=>page.evaluate(()=>window.__visualQA.reads.filter(r=>r==='rpc:fin_launch_group').length)).toBe(2);
});
test('engineer sees links without financial data',async({page},testInfo)=>{
 await visit(page,testInfo,'order','engineer');
 await expect(visible(page,'.lf-links')).toBeVisible();
 await expect(visible(page,'.lf-values')).toHaveCount(0);
 await expect(visible(page,'[data-price]')).toHaveCount(0);
 await expect(page.locator('[data-flow-review]')).toHaveCount(0);
});
test('dispatcher reviews historical links on demand and navigates without writes',async({page},testInfo)=>{
 await page.clock.setFixedTime(new Date('2026-10-05T07:00:00Z'));
 await page.addInitScript(installMockBackend,{role:'admin',theme:testInfo.project.metadata.theme});
 await page.goto('/#/planner/trips');
 await expect(page.locator('#tripList .kcard').first()).toBeVisible();
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 expect(await page.evaluate(()=>window.__visualQA.reads.includes('rpc:fin_flow_review'))).toBe(false);
 const more=page.locator('#plTrips .dispatcher-more>summary');
 if(await more.isVisible())await more.click();
 await page.getByRole('button',{name:'Проверить связи'}).click();
 const m=page.locator('dialog.linked-modal');
 await expect(m.locator('details')).toHaveCount(3);
 await expect(m.locator('.lf-checks summary').last()).toContainText('без приёмки');
 expect(await m.evaluate(d=>d.scrollWidth<=d.clientWidth+1)).toBe(true);
 await m.locator('[data-ref=tasks]').first().click();
 await expect(m).toHaveCount(0);
 await expect(page.locator('.view-order.active .lf-grid')).toBeVisible();
 expect(await page.evaluate(()=>window.__visualQA.blockedWrites)).toEqual([]);
});

// Keep a single backend response pending while the other readers finish.
// Record only frames a person could see, including the first active frame.
function holdOverview(kind){
 const db=window.supabase.createClient(),rpc=db.rpc.bind(db);
 const trace=window.overviewTrace={frames:[],requests:0};
 const gate=new Promise(resolve=>{trace.release=resolve;});
 db.rpc=async(name,args)=>{
   if(name!=='fin_flow_overview'||++trace.requests>1)return rpc(name,args);
   const res=await rpc(name,args);
   const fail=await gate;
   if(fail)return {error:{message:'Offline'}};
   return res;
 };
 function sample(){
   const panel=document.querySelector('.view-'+kind+'.active [data-entity-panel="overview"]:not([hidden])');
   if(panel?.getClientRects().length){
     const title=panel.querySelector('.workflow-overview-state h2');
     const frame=!panel.classList.contains('linked-overview')?'legacy':
       title?.getClientRects().length?title.textContent:'pending';
     if(trace.frames.at(-1)!==frame)trace.frames.push(frame);
   }
   requestAnimationFrame(sample);
 }
 requestAnimationFrame(sample);
}
async function openDelayed(page,info,kind,extra={}){
 const setup={role:'admin',theme:info.project.metadata.theme,financeJourney:true,...extra};
 await page.clock.setFixedTime(new Date('2026-10-01T08:00:00Z'));
 await page.addInitScript({content:`(${installMockBackend})(${JSON.stringify(setup)});(${holdOverview})('${kind}');`});
 await page.goto('/#/'+kind+'/'+fixtureIDs[kind]);
 await expect.poll(()=>page.evaluate(()=>window.overviewTrace.frames)).toEqual(['pending']);
 await expect(page.locator('.view.active .linked-overview[aria-busy=true] .lf-feedback')).toBeVisible();
}

for(const kind of ['trip','job','order']){
 test('one initial situation with delayed overview · '+kind,async({page},info)=>{
   await openDelayed(page,info,kind,kind==='trip'?{legacyCrewMissing:true}:{});
   const overview=page.locator('.view.active .linked-overview');
   await expect(overview.locator('#orderBrief,#tripPlanSummary,#jobRequestTotals,.workflow-trip-description,.lf-alert')).toHaveCount(0);
   await expect(overview.locator('.workflow-overview-state')).toBeHidden();
   await page.evaluate(()=>window.overviewTrace.release());
   const title=overview.locator('.workflow-overview-state h2');
   await expect(title).toBeVisible();
   await expect(overview.locator('.lf-grid')).toBeVisible();
   const finalTitle=await title.textContent();
   expect(finalTitle).toBeTruthy();
   await expect.poll(()=>page.evaluate(()=>window.overviewTrace.frames)).toEqual(['pending',finalTitle]);
   expect(await page.evaluate(()=>window.overviewTrace.requests)).toBe(1);
   if(kind==='trip'){
     await expect(title).toContainText('Сверьте стоянки');
     expect(await page.evaluate(()=>window.__visualQA.reads.filter(r=>r==='rpc:fin_trip_fact_view'))).toHaveLength(1);
   }
 });
}

test('overview failure retries in place without a legacy action',async({page},info)=>{
 await openDelayed(page,info,'trip');
 await page.evaluate(()=>window.overviewTrace.release(true));
 const panel=page.locator('.view.active .linked-overview');
 await expect(panel.locator('.lf-feedback[role=alert]')).toBeVisible();
 await expect(panel.locator('#tripRecordResult')).toBeHidden();
 await panel.getByRole('button',{name:'Повторить',exact:true}).click();
 await expect(panel.locator('#tripRecordResult')).toBeVisible();
 await expect(panel.locator('.lf-feedback')).toHaveCount(0);
 expect(await page.evaluate(()=>window.overviewTrace.requests)).toBe(2);
});

test('late overview cannot replace another assignment',async({page},info)=>{
 await openDelayed(page,info,'order');
 await page.evaluate(id=>{location.hash='#/order/'+id;},fixtureIDs.activeOrder);
 const summary=page.locator('.view-order.active .lf-summary');
 await expect(summary).toBeVisible();
 const snapshot=await summary.innerText();
 await page.evaluate(async()=>{
   window.overviewTrace.release();
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 });
 expect(await summary.innerText()).toBe(snapshot);
 expect(await page.evaluate(()=>window.overviewTrace.requests)).toBe(2);
});
