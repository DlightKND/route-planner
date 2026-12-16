import {openJournalDissection} from './journal-actions.mjs';
import { test, expect } from '@playwright/test';
import { installMockBackend, fixtureIDs } from './mock-backend.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {auditApplicationDesign} from './application-design-audit.mjs';

const scenes = [
  {name:'notifications',route:'notifications',view:'notifications',ready:'.notice-row',allRoles:true},
  {name:'dashboard-graph',route:'dash',view:'dash',ready:'#attnBody .vg-feed'},
  {name:'dashboard-statistics',route:'dash',view:'dash',ready:'#dashBody .card[data-dcard=fin]',statistics:true},
  {name:'dispatcher',route:'planner/orders',view:'planner',ready:'#orderList .kcard'},
  {name:'dispatcher-requests',route:'planner/jobs',view:'planner',ready:'#jobList .kcard'},
  {name:'dispatcher-trips',route:'planner/trips',view:'planner',ready:'#tripList .kcard'},
  {name:'request',route:'job/'+fixtureIDs.job,view:'job',ready:'#jobTitle'},
  {name:'task',route:'order/'+fixtureIDs.order,view:'order',ready:'#orderOverviewState h2'},
  {name:'task-active',route:'order/'+fixtureIDs.activeOrder,view:'order',ready:'#orderOverviewState h2'},
  {name:'trip',route:'trip/'+fixtureIDs.trip,view:'trip',ready:'#tripOverviewState h2'},
  {name:'catalog',route:'catalog',view:'catalog',catalog:'works',ready:'#catList .emrow'},
  {name:'catalog-models',route:'catalog',view:'catalog',catalog:'models',ready:'#emList .emrow'},
  {name:'catalog-materials',route:'catalog',view:'catalog',catalog:'materials',ready:'#stockList .stock-row'},
  {name:'map',route:'map',view:'map',ready:'.leaflet-container'},
  {name:'settings',route:'settings',view:'settings',section:'tariffs',ready:'#stCur',admin:true},
  {name:'settings-fleet',route:'settings',view:'settings',section:'fleet',ready:'#vehList .pt',admin:true},
  {name:'settings-users',route:'settings',view:'settings',section:'users',ready:'#usersList .staff-row',admin:true},
  {name:'settings-appearance',route:'settings',view:'settings',section:'theme',ready:'#modeDark',allRoles:true},
];
const forRole = (scene,role) => scene.allRoles || (role==='admin' ? true : ['dashboard-graph','request','task','task-active','trip'].includes(scene.name));
async function selectedContrast(locator){
  await expect.poll(()=>locator.evaluate(el=>{
    const luminance=color=>{const rgb=color.match(/[\d.]+/g).slice(0,3).map(Number).map(v=>{v/=255;return v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4;});return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722;};
    const style=getComputedStyle(el),a=luminance(style.color),b=luminance(style.backgroundColor);
    return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
  }),{message:'Selected control labels remain readable after the color settles'}).toBeGreaterThanOrEqual(4.5);
}
async function openScene(page,context,testInfo,role,scene) {
  const audit={errors:[],remoteAPIs:[]};
  page.on('pageerror',e=>audit.errors.push(e.message));
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin==='http://127.0.0.1:4173')return route.continue();
    if(url.hostname.includes('supabase')||url.pathname.includes('/rest/v1/')||url.pathname.includes('/auth/v1/'))audit.remoteAPIs.push(url.origin+url.pathname);
    return route.abort();
  });
  await page.clock.setFixedTime(new Date('2026-10-05T07:00:00Z'));
  await page.addInitScript(installMockBackend,{role,theme:testInfo.project.metadata.theme});
  await page.goto('/#/'+scene.route);
  const active=page.locator('.view-'+scene.view+'.active');
  await expect(active).toBeVisible();
  const reminder=page.locator('#todayLater');
  if(await reminder.isVisible())await reminder.click();
  await expect(page.locator('.overlay.on')).toHaveCount(0);
  if(scene.catalog)await active.locator('[data-csub='+scene.catalog+']:visible').click();
  if(scene.section)await active.locator('[data-sec='+scene.section+']').click();
  if(scene.statistics&&testInfo.project.use.viewport.width<=1180)await active.locator('[data-dv=cards]').click();
  await expect(active.locator(scene.ready).first()).toBeVisible();
  await expect(active.locator('.shim')).toHaveCount(0);
  await page.evaluate(()=>document.fonts.ready);
  if(['works','materials'].includes(scene.catalog)&&page.viewportSize().width<=900){
    const list=active.locator(scene.catalog==='works'?'#catList':'#stockList');
    const first=list.locator('tbody .catalog-record').first();
    await expect(first.locator('.catalog-record-link')).toBeVisible();
    await expect(first.locator('.catalog-row-actions summary')).toBeVisible();
    await expect(list.locator('[data-catalog-columns]')).toBeVisible();
    await expect(list.locator('thead')).toBeHidden();
    expect(await list.locator('.catalog-table-scroll').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    const cells=first.locator('td[data-label]');
    await expect(cells).toHaveCount(6);
    expect(await cells.evaluateAll(els=>els.every((el,i)=>{
      const r=el.getBoundingClientRect(),label=getComputedStyle(el,'::before').content;
      return r.height>0&&r.left>=0&&r.right<=innerWidth&&el.scrollWidth<=el.clientWidth+1
        &&(!i||label.includes(el.dataset.label));
    }))).toBe(true);
  }
  return {active,audit};
}
async function integrity(page,active,audit,testInfo) {
  await auditApplicationDesign(page,active);
  const measurements=await page.evaluate(()=>{
    const view=document.querySelector('.view.active'),pane=view.querySelector('.pane');
    return {viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,viewWidth:Math.round(view.getBoundingClientRect().width),paneWidth:pane?.clientWidth,paneScrollWidth:pane?.scrollWidth,theme:document.documentElement.dataset.theme,blockedWrites:window.__visualQA.blockedWrites,reads:window.__visualQA.reads};
  });
  const elevationFailures=await active.evaluate(root=>{
    const failures=[],style=getComputedStyle(document.documentElement),token=style.getPropertyValue('--shadow-sm').trim();
    // Resolve CSS token serialization through the browser, then compare computed values.
    const sample=document.createElement('div');sample.style.boxShadow=token;document.body.append(sample);const low=getComputedStyle(sample).boxShadow;sample.remove();
    for(const el of root.querySelectorAll('.card,.kcard,.notice-row,.wkrow,.emtree-manu,.eqitem,.staff-row,.stat')){
      const r=el.getBoundingClientRect();if(!r.width||!r.height)continue;
      const nested=el.parentElement.closest('.card,.wkrow,.emtree-manu,.eqitem');
      const flat=(nested&&el.matches('.card,.kcard,.eqitem,.stat,.staff-row'))||el.matches('#jobActivitySection,#tripActivitySection');
      const expected=flat||!root.matches('.view-map')?'none':low,actual=getComputedStyle(el).boxShadow;
      if(actual!==expected)failures.push({surface:el.id||el.className,expected,actual});
    }
    return failures;
  });
  expect(elevationFailures,'Content surfaces follow elevation rules').toEqual([]);
  expect(audit.remoteAPIs,'No production API traffic').toEqual([]);
  expect(audit.errors,'No runtime errors').toEqual([]);
  expect(measurements.blockedWrites,'No attempted fixture writes').toEqual([]);
  expect(await page.evaluate(()=>window.__visualQA.queryErrors),'Task projections match the database schema').toEqual([]);
  expect(measurements.documentWidth,'No document horizontal overflow').toBeLessThanOrEqual(measurements.viewport+1);
  expect(measurements.bodyWidth,'No body horizontal overflow').toBeLessThanOrEqual(measurements.viewport+1);
  if(measurements.paneWidth)expect(measurements.paneScrollWidth,'Only local schedule/table/kanban regions may scroll horizontally').toBeLessThanOrEqual(measurements.paneWidth+1);
  expect(measurements.theme).toBe(testInfo.project.metadata.theme);
  for(const nav of await active.locator('.entity-tabs:visible').all()){
    expect(await nav.evaluate(el=>getComputedStyle(el).flexWrap),'Entity tabs remain one locally scrollable row').toBe('nowrap');
    const touch=await page.evaluate(()=>matchMedia('(pointer:coarse)').matches);
    for(const tab of await nav.getByRole('tab').all())expect((await tab.boundingBox()).height,'Tab touch target').toBeGreaterThanOrEqual(touch?44:40);
  }
  const controls=await active.evaluate(root=>{
    const visible=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none';};
    const fields='input:not([type]),input[type=text],input[type=date],input[type=number],input[type=search],input[type=email],input[type=tel],select,textarea';
    return [...root.querySelectorAll(fields+',button.btn,.entity-tabs button')].filter(visible).filter(el=>!el.closest('.leaflet-control,.vg-grid,.gt-grid')).map(el=>{
      const s=getComputedStyle(el);return {label:el.id||el.getAttribute('aria-label')||el.textContent.trim().slice(0,50)||el.tagName,field:el.matches(fields),btn:el.matches('button.btn'),tab:el.getAttribute('role')==='tab',radius:parseFloat(s.borderTopLeftRadius),font:s.fontFamily,transform:s.textTransform,padding:[s.paddingTop,s.paddingRight,s.paddingBottom,s.paddingLeft].map(parseFloat),before:getComputedStyle(el,'::before').content};
    });
  });
  for(const control of controls){
    if(control.tab)expect(control.radius,`${control.label}: flat entity tab`).toBe(0);
    else expect(control.radius,`${control.label}: rounded control`).toBeGreaterThanOrEqual(8);
    expect(control.font,`${control.label}: shared Sans font`).toMatch(/IBM Plex Sans/i);
    expect(control.transform,`${control.label}: sentence case`).toBe('none');
    if(control.field)expect(Math.min(...control.padding),`${control.label}: readable inner padding`).toBeGreaterThanOrEqual(8);
    else if(control.btn)expect(control.before,`${control.label}: no animated gradient pseudo-element`).toBe('none');
  }
  for(const field of await active.locator(':is(.entity-activity-form,.responsibility-form) label>:is(input,select,textarea):visible').all()){
    expect(await field.evaluate(el=>parseFloat(getComputedStyle(el).marginTop)),'Comment and responsibility fields have a full label gap').toBeGreaterThanOrEqual(8);
  }
  const labelOverflow=await active.evaluate(root=>{
    const failures=[];
    const buttons=root.querySelectorAll('button.btn,.seg>button,.summary-view-switch>button,.notice-tabs>button,.rquick>button,.subtab,.son');
    for(const button of buttons){
      if(!button.getClientRects().length)continue;
      const r=button.getBoundingClientRect(),walker=document.createTreeWalker(button,NodeFilter.SHOW_TEXT);
      while(walker.nextNode()){
        const node=walker.currentNode;if(!node.textContent.trim()||!node.parentElement.getClientRects().length)continue;
        const range=document.createRange();range.selectNodeContents(node);
        for(const t of range.getClientRects()){
          // A named field may deliberately ellipsize inside its label; actions may not.
          const parent=node.parentElement,style=getComputedStyle(parent),clip=style.textOverflow==='ellipsis'&&style.overflowX==='hidden'?parent.getBoundingClientRect():null;
          const left=clip?Math.max(t.left,clip.left):t.left,right=clip?Math.min(t.right,clip.right):t.right;
          if(t.width&&t.height&&(left<r.left-1||right>r.right+1||t.top<r.top-1||t.bottom>r.bottom+1))failures.push(button.id||button.textContent.trim());
        }
      }
    }
    return [...new Set(failures)];
  });
  expect(labelOverflow,'Every action and switch label stays inside its control').toEqual([]);
  const reasonGap=await active.evaluate(root=>{
    const reason=root.querySelector('#tpChangeReasonGroup'),notes=root.querySelector('#tpNotes');
    if(!reason||!notes||!reason.getClientRects().length||!notes.getClientRects().length)return null;
    return {gap:reason.getBoundingClientRect().top-notes.getBoundingClientRect().bottom,minimum:16};
  });
  if(reasonGap)expect(reasonGap.gap,'Plan change reason is grouped inside its card with a full field gap').toBeGreaterThanOrEqual(reasonGap.minimum-0.5);
  const sectionGaps=await active.evaluate(root=>[...root.querySelectorAll(':is(.entity-tab-panel,[data-entity-panel])>:is(.trip-grid,.order-grid)')].flatMap(grid=>{
    const next=grid.nextElementSibling;
    if(!next?.matches('.card')||!grid.getClientRects().length||!next.getClientRects().length)return [];
    return [{id:next.id,gap:next.getBoundingClientRect().top-grid.getBoundingClientRect().bottom,minimum:innerWidth<=760?16:24}];
  }));
  for(const item of sectionGaps)expect(item.gap,`${item.id}: full gap after the form grid`).toBeGreaterThanOrEqual(item.minimum-0.5);
  if(await active.locator('#tpOverviewPane').isVisible()){
    await expect(active.locator('#tripActivity')).toBeVisible();
    await expect(active.locator('#tpHistoryLog')).toBeHidden();
    await expect(active.locator('#tripResponsibilitySection')).toBeHidden();
  }

  await expect(page.locator('#authOverlay')).not.toHaveClass(/\bon\b/);
  await expect(active).not.toContainText('Не удалось загрузить');
  return measurements;
}
async function shot(page,testInfo,name) {
  const path=join('test-results','visual-screenshots',testInfo.project.name);
  mkdirSync(path,{recursive:true});
  const file=join(path,name+'.png');
  await page.screenshot({path:file,animations:'disabled',caret:'hide'});
  await testInfo.attach(name,{path:file,contentType:'image/png'});
  return path;
}
async function visibleTarget(locator) {
  await expect(locator).toBeInViewport({ratio:1});
  await expect.poll(()=>locator.evaluate(el=>{const r=el.getBoundingClientRect(),x=Math.min(8,r.width/4),y=Math.min(8,r.height/4);return [[r.left+r.width/2,r.top+r.height/2],[r.left+x,r.top+y],[r.right-x,r.top+y],[r.left+x,r.bottom-y],[r.right-x,r.bottom-y]].every(([px,py])=>el.contains(document.elementFromPoint(px,py)));}),{message:'Revealed target must not sit behind sticky UI'}).toBe(true);
}
async function reveal(locator) {
  await locator.evaluate(el=>el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}));
  await visibleTarget(locator);
}
async function checkedPane(page,active,panel,audit,testInfo) {
  await expect(panel).toBeVisible();
  const minimum=16;
  await expect.poll(()=>panel.evaluate(el=>{const toolbar=el.closest('.view').querySelector('.entity-toolbar');return el.getBoundingClientRect().top-toolbar.getBoundingClientRect().bottom;}),{message:'Active panel starts below sticky toolbar with the shared card gap'}).toBeGreaterThanOrEqual(minimum-0.5);
  await integrity(page,active,audit,testInfo);
}
for(const role of ['admin','engineer'])for(const source of scenes.filter(scene=>forRole(scene,role))) {
  const scene=role==='engineer'&&source.name==='dashboard-graph'?{...source,route:'planner/mine',view:'planner',ready:'#plMine .vg-feed'}:source;
  test(`${role} ${scene.name}`,async({page,context},testInfo)=>{
    const {active,audit}=await openScene(page,context,testInfo,role,scene);
    if(scene.name==='settings'){await active.locator('#settingsNav [data-sec=gps]').click();await expect(active.locator('#stTrkKmh')).toBeVisible();await active.locator('#settingsNav [data-sec=diagnostics]').click();await expect(active.locator('#verBtn')).toBeVisible();}
    if(scene.name==='request')for(const action of await active.locator('.th-acts .btn:visible').all())await reveal(action);
    if(scene.name==='catalog')await expect(active.locator('#catList')).toContainText('Диагностика гидросистемы');
    if(scene.view==='catalog'){
      const tab=active.locator('.subtab.active:visible');
      await expect(tab).toHaveCount(1);
      const style=await tab.evaluate(el=>{const s=getComputedStyle(el);return {radius:s.borderBottomLeftRadius,border:s.borderBottomStyle,width:parseFloat(s.borderBottomWidth)};});
      expect(style.radius,'Catalog underline has square corners').toBe('0px');
      expect(style.border).toBe('solid');
      expect(style.width).toBeGreaterThanOrEqual(2);
    }
    if(scene.name==='map'){
      const checkCards=async selector=>{
        const cards=active.locator(selector);
        await expect(cards.first()).toBeVisible();
        for(const card of await cards.all()){
          const style=await card.evaluate(el=>{const s=getComputedStyle(el);return {background:s.backgroundColor,borders:[s.borderTopWidth,s.borderRightWidth,s.borderBottomWidth].map(parseFloat),left:parseFloat(s.borderLeftWidth)};});
          expect(style.background,'Map cards have a visible surface').not.toBe('rgba(0, 0, 0, 0)');
          expect(Math.min(...style.borders),'Map cards have a complete frame').toBeGreaterThanOrEqual(1);
          expect(style.left,'Status/client color retains its left edge').toBe(3);
        }
      };
      await checkCards('#workFeed .map-task');
      await shot(page,testInfo,'admin-map-work-cards');
      await active.locator('#sideTabs [data-sb=directory]').click();
      await expect(active.locator('#sideTabs [data-sb=directory]')).toHaveAttribute('aria-pressed','true');
      await expect(active.locator('#pointsBlock')).not.toHaveClass(/collapsed/);
      await expect(active.locator('#list')).toBeVisible();
      await active.locator('#sideTabs [data-sb=directory]').click();
      await checkCards('#list .pt');
      await shot(page,testInfo,'admin-map-directory-cards');
      await active.locator('#sideTabs [data-sb=points]').click();
    }
    if(scene.name==='notifications'){
      await expect(active.locator('.notice-row')).toHaveCount(3);await expect(active).not.toContainText('Чужое уведомление');
      await expect(page.locator('#noticeBadge')).toHaveText('2');
      await selectedContrast(active.locator('[data-notice-filter=all]'));
      if(testInfo.project.use.viewport.width>760){
        await selectedContrast(page.locator('#noticeBadge'));
        const anchored=await page.locator('#noticeBadge').evaluate(el=>{const b=el.getBoundingClientRect(),p=el.closest('button').getBoundingClientRect();return b.left>=p.left&&b.right<=p.right+1&&b.top>=p.top&&b.bottom<=p.bottom+1;});
        expect(anchored,'Unread badge stays on its notification button').toBe(true);
      }
      await reveal(active.locator('[data-notice-push]'));
      await active.locator('[data-notice-push]').click();await expect(page.locator('#pushOverlay')).toHaveClass(/on/);
      await page.keyboard.press('Escape');await expect(active.locator('[data-notice-push]')).toBeFocused();
      await active.locator('[data-notice-filter=unread]').click();await expect(active.locator('.notice-row')).toHaveCount(2);
      await active.locator('[data-notice-read]').first().click();await expect(active.locator('.notice-row')).toHaveCount(1);await expect(page.locator('#noticeBadge')).toHaveText('1');
      await active.locator('#noticeSearch').fill('Нет совпадений');await expect(active.locator('.notice-status')).toContainText('ничего не найдено');
      await active.locator('#noticeSearch').fill('');await expect(active.locator('.notice-row')).toHaveCount(1);
      await active.locator('[data-notice-filter=all]').click();await expect(active.locator('.notice-row')).toHaveCount(3);
    }
    if(scene.statistics){
      // Finance chart is replaced by a placeholder until the server-side finance view returns.
      await expect(active.locator('[data-summary-mode=charts] .summary-chart')).toHaveCount(1);
      await shot(page,testInfo,'admin-dashboard-diagrams');
      await expect(active.locator('.workspace-masthead #summaryPeriod')).toBeVisible();
      const period=await active.locator('#summaryPeriod .summary-period-range').evaluate(el=>[...el.children].map(x=>{const r=x.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right};}));
      expect(Math.max(...period.map(x=>x.top))-Math.min(...period.map(x=>x.top)),'Date range and arrows share one row').toBeLessThanOrEqual(2);
      expect(period[0].right).toBeLessThanOrEqual(period[1].left+1);expect(period[1].right).toBeLessThanOrEqual(period[2].left+1);
      await expect(active.locator('[data-summary-view=charts]')).toHaveAttribute('aria-pressed','true');
      await selectedContrast(active.locator('[data-summary-view=charts]'));
      await active.locator('[data-summary-view=tables]').click();
      await expect(active.locator('[data-summary-mode=charts]').first()).toBeHidden();
      await expect(active.locator('[data-summary-mode=tables]').first()).toBeVisible();

      await expect(active.locator('[data-dcard=fin]')).toContainText('Перепроверка');
      await expect(active.locator('.rangebar')).toHaveCount(0);await expect(active.locator('#summaryPeriod')).toHaveCount(1);
      await expect(active.locator('#dashBody .summary-section')).toHaveCount(3);
    }
    if(scene.name==='trip'){
      if(testInfo.project.use.viewport.width>1050){
        // v17 Context places the description above the status, links and economy.
        // The map and points share the next row. Comments follow the route.
        await expect(active.locator('#tpOverviewPane .lf-grid')).toBeVisible();
        const [info,state,links,economy,route,comments]=await active.evaluate(root=>
          ['.lf-info','.workflow-overview-state','.lf-links','.lf-side','.wb-route-card','#tripActivitySection'].map(selector=>{
            const r=root.querySelector(selector).getBoundingClientRect();
            return {top:r.top,bottom:r.bottom,width:r.width,left:r.left,right:r.right};
          }));
        expect(info.bottom).toBeLessThanOrEqual(state.top);
        expect(state.bottom).toBeLessThanOrEqual(links.top);
        expect(Math.abs(links.top-economy.top),'Shared upper edge').toBeLessThan(1);
        expect(Math.abs(links.bottom-economy.bottom),'Shared lower edge').toBeLessThan(1);
        expect(links.width).toBeGreaterThan(economy.width);
        expect(links.right).toBeLessThan(economy.left);
        expect(state.width).toBeGreaterThan(links.width+economy.width);
        expect(links.bottom).toBeLessThanOrEqual(route.top);
        expect(route.width).toBeGreaterThan(links.width+economy.width);
        expect(route.bottom).toBeLessThanOrEqual(comments.top+1);
        if(await active.locator('#tpRoutePoints').isVisible()){
          const map=await active.locator('.workflow-route-head').boundingBox();
          const points=await active.locator('#tpRoutePoints').boundingBox();
          expect(map.x+map.width).toBeLessThanOrEqual(points.x+1);
          expect(map.width).toBeGreaterThan(points.width);
        }
      }
      const modal=await active.locator('#tripEditData').isVisible();
      if(modal)await active.locator('#tripEditData').click();
      else{await active.locator('#tpTabPlan').click();await active.locator('.workflow-trip-edit>summary').click();}
      const fields=modal?page.getByRole('dialog',{name:'Изменить выезд'}):active;
      await reveal(fields.locator('#tpFrom'));
      if(role==='engineer'){
        await expect(active.locator('#tpSave')).toBeHidden();
        await expect(fields.locator('#tpChangeReasonGroup')).toBeHidden();
      }else{
        await expect(active.locator('#tpSave')).toBeHidden();
        await expect(fields.locator('#tpFrom')).toBeEnabled();
        await expect(fields.locator('#tpChangeReasonGroup')).toBeVisible();
      }
      if(modal){await fields.getByRole('button',{name:'Закрыть'}).click();await expect(fields).toHaveCount(0);}
      await active.locator('#tpTabOverview').click();
    }
    if(testInfo.project.use.viewport.width<=390&&scene.name.startsWith('dispatcher')){
      expect(await active.locator('.stickyhead:visible').evaluate(el=>el.getBoundingClientRect().height),'Page heading, tabs and filters leave a usable working viewport').toBeLessThanOrEqual(testInfo.project.use.viewport.height*.58);
      const filter=active.locator('.dispatcher-actions>.planner-filter-menu:visible');
      if(await filter.count()){
        await filter.locator('summary').click();await expect(filter.locator('select').first()).toBeVisible();
        await visibleTarget(filter.locator('select').first());
        await shot(page,testInfo,role+'-'+scene.name+'-filters');
        await page.keyboard.press('Escape');
        await expect(filter).not.toHaveAttribute('open','');
        await expect(filter.locator(':scope>summary')).toBeFocused();
      }
    }
    if(scene.view==='dash'&&role==='admin'){
      expect(await active.locator('#dashSeg .on').evaluate(el=>getComputedStyle(el).boxShadow),'No crescent in dashboard switch').toBe('none');
    }
    for(const button of await active.locator('[data-ui=segment].on:visible').all()){
      if(await button.evaluate(el=>el.parentElement.matches('.rquick,.summary-period-presets')))continue;
      await selectedContrast(button);
      const style=await button.evaluate(el=>{const s=getComputedStyle(el);return {background:s.backgroundColor,color:s.color,shadow:s.boxShadow,radius:s.borderRadius,font:s.fontFamily};});
      expect(style.shadow,'Switch selection has no curved underline').toBe('none');
      expect(style.radius).toBe('6px');
      expect(style.font).toMatch(/IBM Plex Sans/);
      // All segments use the same neutral selected surface and foreground.
      await expect.poll(()=>button.evaluate(el=>{const probe=document.createElement('span');probe.style.cssText='background:var(--ink);color:var(--panel)';el.append(probe);const expected=getComputedStyle(probe),actual=getComputedStyle(el),same=expected.backgroundColor===actual.backgroundColor&&expected.color===actual.color;probe.remove();return same;}),{message:'All selected segments use the shared neutral colors'}).toBe(true);
    }
    const info=active.locator('.qm:visible:not(:disabled)').first();
    for(const body of await active.locator('.q:not(.on)>.qbody').all())await expect(body,'Closed hints never appear as persistent captions').toBeHidden();
    if(await info.count()){
      await reveal(info);await info.click();
      await expect(info).toHaveAttribute('aria-expanded','true');
      const popup=page.locator('.q.on>.qbody');
      await expect(popup).toBeVisible();await expect(popup).toBeInViewport({ratio:1});
      const bounds=await popup.boundingBox(),viewport=testInfo.project.use.viewport;
      expect(bounds.x).toBeGreaterThanOrEqual(7);expect(bounds.y).toBeGreaterThanOrEqual(7);
      expect(bounds.x+bounds.width).toBeLessThanOrEqual(viewport.width-7);
      expect(bounds.y+bounds.height).toBeLessThanOrEqual(viewport.height-7);
      await popup.click({position:{x:12,y:12}});await expect(popup).toBeVisible();
      await shot(page,testInfo,`${role}-${scene.name}-help`);
      await page.keyboard.press('Escape');await expect(popup).toHaveCount(0);
      for(const body of await active.locator('.qbody').all())await expect(body).toBeHidden();
      await expect(info).toBeFocused();
    }
    const paths=await shot(page,testInfo,`${role}-${scene.name}`);
    writeFileSync(join(paths,`${role}-${scene.name}.json`),JSON.stringify(await integrity(page,active,audit,testInfo),null,2));
    if(scene.statistics){
      for(const cell of await active.locator('.summary-table td').all()){
        expect(await cell.evaluate(el=>({wrap:getComputedStyle(el).whiteSpace,fits:el.scrollWidth<=el.clientWidth+1})), 'Complete financial numbers stay on one line').toEqual({wrap:'nowrap',fits:true});
      }
      if(!(await active.locator('.load-chart').isVisible()))await active.locator('.summary-load-details>summary').click();
      await reveal(active.locator('.chart-plot'));
      await expect(active.locator('.chart-y-axis')).toContainText('0');
      await shot(page,testInfo,`${role}-${scene.name}-chart`);
      await active.getByText('Данные по дням',{exact:true}).click();
      const header=active.locator('.chart-data thead');
      await reveal(header.locator("th").first());
      await shot(page,testInfo,`${role}-${scene.name}-data`);
    }
    if(scene.name==='request'){
      await expect(active.locator('[data-request-pane]:not([hidden])')).toHaveAttribute('data-request-pane','overview');
      await expect(active.getByRole('tab')).toHaveCount(4);
      for(const key of ['tasks','trips','estimate','overview']){
        await active.locator(`[data-request-tab="${key}"]`).click();
        const panel=active.locator(`[data-request-pane="${key}"]`);
        await expect(panel).toBeVisible();await expect(active.locator('[data-request-pane]:not([hidden])')).toHaveCount(1);
        await checkedPane(page,active,panel,audit,testInfo);
        const heading=panel.locator('h3:visible').first();if(await heading.count())await reveal(heading);
        await shot(page,testInfo,`${role}-request-${key}`);
      }
    }
    if(['task','task-active'].includes(scene.name)){
      const expectedDefault='overview';
      await expect(active.locator(`[data-entity-panel="${expectedDefault}"]`)).toBeVisible();
      // Plan/fact is available to every role; engineers see labor and mileage without economy.
      const finance=role!=='engineer';
      await expect(active.getByRole('tab')).toHaveCount(4);
      for(const [key,label] of [['travel','Выезды'],['plan-fact','План/факт'],['scope','Работы'],['overview','Обзор']]){
        await active.getByRole('tab',{name:label,exact:true}).click();
        await expect(active.locator(`[data-entity-panel="${key}"]`)).toBeVisible();
        await expect(active.locator('[data-entity-panel]:not([hidden])')).toHaveCount(1);
        if(key==='plan-fact'&&!finance)await expect(active.locator('[data-entity-panel="plan-fact"] :is(.scoped-finance-money,.scoped-finance-details)')).toHaveCount(0);
        await checkedPane(page,active,active.locator(`[data-entity-panel="${key}"]`),audit,testInfo);
        const heading=active.locator(`[data-entity-panel="${key}"] h3:visible`).first();
        if(await heading.count())await reveal(heading);
        await shot(page,testInfo,`${role}-${scene.name}-${key}`);
      }
      const lastTab=active.getByRole('tab',{name:'План/факт',exact:true});await lastTab.focus();await page.keyboard.press('Home');
      await expect(active.getByRole('tab',{name:'Обзор',exact:true})).toBeFocused();
      await checkedPane(page,active,active.locator('#orderPane-overview'),audit,testInfo);
      await page.keyboard.press('ArrowRight');await expect(active.getByRole('tab',{name:'Работы',exact:true})).toBeFocused();
      await checkedPane(page,active,active.locator('#orderPane-scope'),audit,testInfo);
      await shot(page,testInfo,`${role}-${scene.name}-tab-focus`);
      await expect(active.locator('#orderExecution')).toBeHidden();
      await active.getByRole('tab',{name:'Работы',exact:true}).click();
      await checkedPane(page,active,active.locator('#orderPane-scope'),audit,testInfo);
      await expect(active.locator('#orderResultSummary')).toHaveCount(0);
      await shot(page,testInfo,`${role}-${scene.name}-composition`);
      if(role==='admin'&&scene.name==='task'){
        await expect(active.locator('#orderPane-scope #orderOrganization')).toHaveCount(0);
        await active.locator('#orderEditData').click();
        const picker=page.getByRole('dialog',{name:'Изменить задание'}).locator('#orderPlanCrew + .engineer-picker');
        await picker.click();
        const options=page.locator('.engineer-options');
        await expect(options).toBeVisible();
        await expect(options.locator('input').first()).toBeFocused();
        await expect(options).toBeInViewport({ratio:1});
        await shot(page,testInfo,'admin-task-crew-options');
        await page.keyboard.press('Tab');
        await expect(page.locator(':focus')).toBeInViewport({ratio:1});
        await page.keyboard.press('Escape');
        await expect(options).toHaveCount(0);await expect(picker).toBeFocused();
        await page.keyboard.press('Escape');await expect(page.getByRole('dialog',{name:'Изменить задание'})).toHaveCount(0);
      }
    }
    if(scene.name==='dashboard-graph'){
      const block=active.locator('.vg-block[data-job-id]:not([data-job-id=""])').first();
      await block.click({position:{x:Math.min(12,(await block.boundingBox()).width/2),y:10}});
      await expect(page.locator('.view-job.active')).toBeVisible();await expect(page.locator('.gpop')).toHaveCount(0);
      await shot(page,testInfo,`${role}-schedule-request`);
    }
    if(scene.name==='trip'){
      await expect(active.locator('#tpTabPresence')).toHaveCount(0);
      await active.locator('#tpTabEconomy').click();
      await active.locator('#tpReviewPresence').click();
      await openJournalDissection(page);
      await expect(page.locator('.view-planner.active .presence-review-workspace')).toBeVisible();
      await page.locator('[data-review-stop]').first().click();
      await expect(page.locator('.presence-review-detail')).toBeVisible();
      if(role==='engineer')await expect(page.locator('[data-presence-save],[data-review-edit]')).toHaveCount(0);
      await shot(page,testInfo,`${role}-trip-presence`);
      await page.goto('/#/trip/'+fixtureIDs.trip);
      await expect(active).toBeVisible();
      await active.locator('#tpTabEconomy').click();
      await checkedPane(page,active,active.locator('#tpEconomyPane'),audit,testInfo);
      await visibleTarget(active.locator('#tpEconomyPane :is(.scoped-finance-work>summary,h2,h3):visible').first());
      if(role==='engineer')await expect(active.locator('#tpEconomyPane :is(.scoped-finance-money,.scoped-finance-details)')).toHaveCount(0);
      await shot(page,testInfo,`${role}-trip-economics-tab`);
      await active.locator('#tpTabPlan').click();
      await checkedPane(page,active,active.locator('#tpPlanPane'),audit,testInfo);
      await shot(page,testInfo,`${role}-trip-plan-return`);
      await active.locator('#tpTabOverview').click();
      await checkedPane(page,active,active.locator('#tpOverviewPane'),audit,testInfo);
      await reveal(active.locator('#tripActivity .comment-form'));
      await expect(active.locator('#tripActivity .entity-activity-feed')).toContainText('Уточнён порядок');
      await shot(page,testInfo,`${role}-trip-history`);
    }
    await integrity(page,page.locator('.view.active'),audit,testInfo);
  });
}
// A halved CSS viewport checks the reflow width equivalent to desktop 200% zoom.
// It does not claim coverage of the browser's native zoom or the on-screen keyboard.
test.describe('reflow equivalence',()=>{
 test.use({deviceScaleFactor:2,isMobile:false,hasTouch:false});
 test('desktop 200 percent reflow',async({page,context},testInfo)=>{
  test.skip(testInfo.project.use.viewport.width<1024,'Desktop reflow equivalence');
  const original=testInfo.project.use.viewport;
  await page.setViewportSize({width:Math.floor(original.width/2),height:Math.floor(original.height/2)});
  const scene=scenes.find(s=>s.name==='dispatcher');
  const {active,audit}=await openScene(page,context,testInfo,'admin',scene);
  await expect(active.locator('#orderSearch')).toBeInViewport({ratio:1});
  await shot(page,testInfo,'admin-reflow-200');
  await integrity(page,active,audit,testInfo);
 });
});
test('keyboard focus in dispatcher',async({page,context},testInfo)=>{
  const scene=scenes.find(s=>s.name==='dispatcher');
  const {active,audit}=await openScene(page,context,testInfo,'admin',scene);
  await active.locator('#orderSearch').focus();
  await page.keyboard.press('Tab');
  const focused=page.locator(':focus');
  await expect(focused).toBeInViewport({ratio:1});
  const style=await focused.evaluate(el=>({outline:getComputedStyle(el).outlineStyle,width:parseFloat(getComputedStyle(el).outlineWidth),bottom:el.getBoundingClientRect().bottom,rail:document.querySelector('.rail').getBoundingClientRect().top}));
  expect(style.outline).not.toBe('none');
  expect(style.width).toBeGreaterThanOrEqual(2);
  if(testInfo.project.use.viewport.width<=760)expect(style.bottom).toBeLessThanOrEqual(style.rail+1);
  await shot(page,testInfo,'admin-keyboard-focus');
  await integrity(page,active,audit,testInfo);
});

for(const role of ['admin','engineer'])test(`${role} account profile and personal settings`,async({page,context},testInfo)=>{
  const {audit}=await openScene(page,context,testInfo,role,{route:'map',view:'map',ready:'.leaflet-container'});
  expect(await page.locator('#themeBtn,#logoutBtn').count(),'Rail actions are consolidated').toBe(0);
  if(testInfo.project.use.viewport.width<=760){await page.locator('#moreBtn').click();await page.locator('#moreList').getByRole('button',{name:'Мой профиль'}).click();}
  else await page.locator('#profileBtn').click();
  const profile=page.getByRole('dialog',{name:'Мой профиль'});
  await expect(profile).toBeVisible();await expect(profile.locator('.account-org')).toContainText('Руководитель');
  await expect(profile.locator('.account-identity')).toContainText(role==='engineer'?'Анна Смирнова':'Демо · диспетчер');
  await expect(profile.getByRole('button',{name:'Выйти',exact:true})).toBeVisible();
  await expect(profile.locator('.account-org')).toContainText(role==='engineer'?'Руководитель сервиса':'Анна Смирнова');
  await shot(page,testInfo,role+'-profile');
  await page.keyboard.press('Escape');await expect(profile).toHaveCount(0);
  if(testInfo.project.use.viewport.width>760)await expect(page.locator('#profileBtn')).toBeFocused();
  await page.goto('/#/settings');const active=page.locator('.view-settings.active');{const v=page.viewportSize();await page.mouse.move(v.width-4,v.height/2);}
  await expect(active).toBeVisible();if(role==='admin')await active.locator('[data-sec=theme]').click();
  await expect(active.locator('#modeDark')).toBeVisible();await expect(active.locator('#modeLight')).toBeVisible();
  if(role!=='admin'){await expect(active.locator('[data-admin-settings]:visible')).toHaveCount(0);await expect(active.locator('[data-sec=tariffs]:visible')).toHaveCount(0);}
  await integrity(page,active,audit,testInfo);
});
test('retained trip track remains visible without raw GPS',async({page,context},testInfo)=>{
  const {active,audit}=await openScene(page,context,testInfo,'admin',{route:'trip/30000000-0000-4000-8000-000000000002/map',view:'map',ready:'#trackViewDock .tv-bar'});
  await active.locator('#tvToggle').click();await expect(active.locator('#trackViewDock .tv-layers')).toContainText('128');
  const reads=await page.evaluate(()=>window.__visualQA.reads);
  expect(reads).toContain('trip_tracks');expect(reads).not.toContain('vehicle_positions');
  expect(audit.errors).toEqual([]);expect(await page.evaluate(()=>window.__visualQA.blockedWrites)).toEqual([]);
  await shot(page,testInfo,'retained-track');
});
