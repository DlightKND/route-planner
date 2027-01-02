import {test,expect} from '@playwright/test';
import {installMockBackend,fixtureIDs} from './mock-backend.mjs';
import {auditApplicationDesign} from './application-design-audit.mjs';

test.beforeEach(async({page})=>{
 await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
});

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
 expect(await page.evaluate(()=>window.__visualQA.reads.filter(r=>r==='rpc:fin_task_summaries'))).toHaveLength(1);
 for(const [kind,group,next] of [['job','tasks','order'],['order','trips','trip'],['trip','jobs','job']]){
   await expect(page.locator('.view-'+kind+'.active .linked-overview .lf-grid')).toBeVisible();
   await expect(visible(page,kind==='job'?'#requestContext':'.lf-info')).toBeVisible();
   await expect(visible(page,'.lf-finance')).toBeVisible();
   // Три записи и меньше — сразу записями, без полосы статусов и переключателя.
   await expect(visible(page,'[data-group="'+group+'"] .lf-record')).toBeVisible();
   if(kind==='job')await expect(visible(page,'.lf-switch')).toHaveCount(0);
   const sizes=await visible(page,'.lf-grid').evaluate(g=>[
     ...[...g.querySelectorAll('.lf-links,.lf-side,.lf-values,.lf-record,.lf-line')].filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className),
     ...(getComputedStyle(g).display==='grid'&&Math.abs(g.firstChild.getBoundingClientRect().bottom-g.lastElementChild.getBoundingClientRect().bottom)>1?['bottom']:[])
   ]);
   expect(sizes).toEqual([]);
   // Запись открывается сразу; «Экономика» рядом остаётся на месте.
   const row=visible(page,'[data-group="'+group+'"] .lf-record[data-index="0"]');
   await row.click();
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
 await expect(page.locator('#tripList .dp-row').first()).toBeVisible();
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 expect(await page.evaluate(()=>window.__visualQA.reads.includes('rpc:fin_flow_review'))).toBe(false);
 await page.locator('#plTrips [data-dp-menu=actions]>summary').click();
 await page.getByRole('menuitem',{name:'Проверить связи'}).click();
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
   const bars=await overview.locator('.lf-feedback div').evaluateAll(nodes=>nodes.map(n=>{
     const s=getComputedStyle(n,'::after');
     return s.height==='66px'&&s.backgroundImage.includes('repeating-linear-gradient');
   }));
   expect(bars).toEqual([true,true]);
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

test('logist opens operational tabs without restricted reads',async({page},info)=>{
 await page.clock.setFixedTime(new Date('2026-10-05T10:00Z'));
 await page.addInitScript(installMockBackend,{role:'logist',theme:info.project.metadata.theme,financeJourney:true,legacyCrewMissing:true});
 for(const kind of ['job','order','trip']){
  await page.goto('/#/'+kind+'/'+fixtureIDs[kind]);
  if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
  const active=page.locator('.view-'+kind+'.active');
  await expect(active.locator('.lf-links')).toBeVisible();
  await expect(active.locator('[data-price],.lf-values')).toHaveCount(0);
  await active.locator('[data-pf]').click();
  await expect(active.locator('.fin-pf-card:visible').first()).toBeVisible();
  if(kind==='order'){
   await page.locator('#orderTab-scope').click();
   await expect(page.locator('#orderTaskEstimateHost')).toContainText('Работы');
  }
  await expect(active).not.toContainText(/грн|₴|42501/);
  expect(await page.evaluate(()=>window.__visualQA.denied||[])).toEqual([]);
 }
});

test('detailed economics load only on demand and show all three sums',async({page},info)=>{
 await visit(page,info,'order');
 const reads=()=>page.evaluate(()=>window.__visualQA.reads.filter(r=>/^rpc:fin_(task_view|terms_read|task_economics_view|request_view|flow_overview)$/.test(r)));
 expect(await reads()).toEqual(['rpc:fin_flow_overview']);
 const panel=page.locator('.view-order.active');
 const theme=()=>panel.evaluate(el=>[el,el.querySelector('.workspace-masthead')].map(n=>getComputedStyle(n).backgroundColor));
 const before=await theme();
 await visible(page,'[data-pf]').click();
 const table=panel.locator('.pf-grid .pg-table');
 const toggle=panel.locator('[data-tree^="branch:"]').first();
 await expect(toggle).toHaveAttribute('data-ui','row');
 await expect(panel.locator('[data-fin-compare],[data-fin-attention]')).toHaveCount(0);
 expect(await reads()).toEqual(['rpc:fin_flow_overview','rpc:fin_task_economics_view']);
 expect(await theme()).toEqual(before);
 if(info.project.metadata.theme==='dark'){
  expect(before).not.toContain('rgb(16, 21, 29)');
  expect(before).not.toContain('rgb(27, 35, 46)');
 }
 // Три суммы видны всегда: переключателя нет, у каждой строки три группы.
 await expect(panel.locator('[data-tree^="metric:"]')).toHaveCount(0);
 await expect(table.locator('.pg-head')).toContainText('Приход');
 await expect(table.locator('.pg-head')).toContainText('Расход');
 await expect(table.locator('.pg-head')).toContainText('Результат');
 await expect(table.locator('.pg-row.root .pg-g')).toHaveCount(3);
 expect(await reads()).toEqual(['rpc:fin_flow_overview','rpc:fin_task_economics_view']);
 // Блок объёмов догружает условия работ — ради строки «Из них по гарантии».
 await panel.locator('[data-tree="more:volume"]').click();
 await expect(panel.locator('[data-tree="more:volume"]')).toHaveAttribute('aria-expanded','true');
 await expect(panel.locator('.pg-vol-row.war').first()).not.toContainText('…');
 expect(await reads()).toEqual(['rpc:fin_flow_overview','rpc:fin_task_economics_view','rpc:fin_task_view']);
 // Графики объёмов — буллеты статистики вместо колец: план и факт на одной шкале.
 const volume=panel.locator('#pf-task-volume');
 const bullets=volume.locator('.pg-bullets [data-stat-bullet]');
 await expect(bullets).toHaveCount(2);
 await expect(volume.locator('[data-stat-bullet="hours"] .pg-b-mtitle')).toContainText('Трудозатраты');
 await expect(volume.locator('[data-stat-bullet="km"] .pg-b-status')).toHaveText('Нет факта');
 await expect(volume.locator('svg')).toHaveCount(0);
 await expect.poll(()=>bullets.evaluateAll(cards=>cards.flatMap(card=>{
  const {left,right}=card.getBoundingClientRect();
  return [...card.querySelectorAll('.pg-b-vl,.pg-b-rl,.pg-b-status,.pg-b-foot span')].filter(el=>{
   const b=el.getBoundingClientRect();
   return b.width&&(b.left<left-0.5||b.right>right+0.5);
  }).map(el=>el.textContent);
 }))).toEqual([]);
 // Подсказка сегмента закрывается по Esc, раздел остаётся раскрытым.
 const seg=volume.locator('[data-stat-bullet="hours"] .pg-b-lane.plan .pg-b-seg').first();
 await seg.focus();
 await expect(seg.locator('.pg-b-tip')).toBeVisible();
 await expect(seg.locator('.pg-b-tip')).toContainText('План: 6 чел·ч');
 await page.keyboard.press('Escape');
 await expect(seg.locator('.pg-b-tip')).toBeHidden();
 await expect(panel.locator('[data-tree="more:volume"]')).toHaveAttribute('aria-expanded','true');
 await auditApplicationDesign(page);
});

test('plan-fact preserves six-digit amounts and a negative result at every width',async({page},info)=>{
 await visit(page,info,'order');
 await page.evaluate(()=>{
  const db=window.supabase.createClient();
  const rpc=db.rpc.bind(db);
  db.rpc=async(name,args)=>{
   const response=await rpc(name,args);
   if(name!=='fin_task_economics_view'||response.error)return response;
   const data=structuredClone(response.data);
   data.closed=true;
   data.economics.plan={...data.economics.plan,income:414918.54,cost:102456.78};
   data.economics.fact={...data.economics.fact,income:0,cost:374718.54};
   return {...response,data};
  };
 });
 await visible(page,'[data-pf]').click();
 const root=page.locator('.view-order.active .pf-grid .pg-row.root');
 await expect(root.locator('.g2 .pg-f')).toHaveText('−374 719');
 // Весь план 312 462: если ± считается по принятой части, в ячейке — план принятой части и «+N ждёт», вместе 312 462.
 const plan=await root.locator('.g2 .pg-p').evaluate(el=>[el.firstChild.textContent,el.querySelector('.pg-acc>span')?.textContent??'0'].map(t=>Number(t.replace(/[^\d−-]/g,'').replace('−','-'))));
 expect(plan[0]+plan[1]).toBe(312462);
 await page.evaluate(()=>document.fonts.ready);
 const stats=await page.locator('.view-order.active .pf-grid .pg-table').evaluate(box=>{
  const bounds=el=>{
   const range=document.createRange();
   range.selectNodeContents(el);
   return range.getBoundingClientRect();
  };
  const gaps=Array.from(box.querySelectorAll('.pg-row .pg-g:not(.empty)'),group=>{
   const [p,f,d]=Array.from(group.children).slice(1,4).map(bounds);
   return Math.min(f.left-p.right,d.left-f.right);
  });
  return {gap:Math.min(...gaps),overflow:box.scrollWidth-box.clientWidth,count:gaps.length};
 });
 expect(stats.count).toBeGreaterThanOrEqual(3);
 expect(stats.gap).toBeGreaterThanOrEqual(8);
 expect(stats.overflow).toBeLessThanOrEqual(1);
});
