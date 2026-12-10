import {showJournalOverview,openJournalDissection} from './journal-actions.mjs';
import {test,expect} from '@playwright/test';
import {mkdirSync,writeFileSync} from 'node:fs';
import {installMockBackend,fixtureIDs} from './mock-backend.mjs';
const tokens=['--bg','--panel','--panel-2','--ink','--ink-dim','--line','--input-line','--accent','--on-accent','--green','--warning','--red','--success-bg','--warning-bg','--danger-bg','--r-sm','--r-md','--r-lg','--fs-body','--fs-caption','--fs-page','--fs-section'];
async function boot(page,info){
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>{const url=new URL(r.request().url());if(url.hostname.endsWith('tile.openstreetmap.org'))return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#e6e2d6"/><path d="M0 90L256 160 M70 0L180 256" stroke="white" stroke-width="10"/></svg>'});return url.origin==='http://127.0.0.1:4173'?r.continue():r.abort();});
 await page.clock.install({time:new Date('2026-10-05T17:00Z')});await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,preserveRanges:true,unifiedJournalJourney:true});return errors;
}
async function navigate(page,path,ready){await page.goto('/#/'+path);if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();await expect(page.locator(ready).first()).toBeVisible();await page.evaluate(()=>document.fonts.ready);}
async function shot(page,info,name){const dir='test-results/journal-system/'+info.project.name;mkdirSync(dir,{recursive:true});await page.screenshot({path:dir+'/'+name+'.png',animations:'disabled',caret:'hide'});expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width+1);}
async function style(locator){return locator.evaluate(e=>{const c=getComputedStyle(e);return Object.fromEntries(['fontFamily','fontSize','fontWeight','lineHeight','letterSpacing','color','backgroundColor','borderTopColor','borderRadius','boxShadow','paddingLeft','paddingRight','gap'].map(k=>[k,c[k]]));});}
async function inherited(locator){const result=await locator.evaluate((e,names)=>{const root=getComputedStyle(document.documentElement),local=getComputedStyle(e);return names.map(name=>({name,root:root.getPropertyValue(name).trim(),local:local.getPropertyValue(name).trim()}));},tokens);for(const t of result)expect(t.local,t.name+' must inherit the application setting').toBe(t.root);return Object.fromEntries(result.map(t=>[t.name,t.root]));}
async function resolved(page,property,value){return page.evaluate(({property,value})=>{const probe=document.createElement('div');probe.style[property]=value;document.body.append(probe);const result=getComputedStyle(probe)[property];probe.remove();return result;},{property,value});}
async function semantic(page,selector,ink,background){const c=await style(page.locator(selector));expect(c.color).toBe(await resolved(page,'color','var('+ink+')'));expect(c.backgroundColor).toBe(await resolved(page,'backgroundColor','var('+background+')'));}
function typography(value){return Object.fromEntries(['fontFamily','fontSize','fontWeight','lineHeight','letterSpacing'].map(k=>[k,value[k]]));}

test('journal and its body-level dialog share the dispatcher design system',async({page},info)=>{
 test.setTimeout(60000);const errors=await boot(page,info);
 await navigate(page,'planner/orders','#orderList .kcard');const peerTitle=await style(page.locator('#plOrders .workspace-heading-row h1')),peerCard=await style(page.locator('#orderList .kcard').first()),peerAction=await style(page.locator('#orderAdd'));await shot(page,info,'01-dispatcher');
 await navigate(page,'journal','[data-ut-mode=all]');await page.locator('[data-ut-mode=all]').click();const theme=await inherited(page.locator('.unified-gps-journal')),journalTitle=await style(page.locator('.journal-page-head h1')),card=await style(page.locator('.unassigned-list.card'));
 expect(typography(journalTitle)).toEqual(typography(peerTitle));expect(parseFloat(card.borderRadius)).toBeGreaterThan(0);
 await expect(page.getByRole('table',{name:'Записи GPS'})).toBeVisible();
 await expect(page.locator('.gps-journal-detail')).toBeHidden();await shot(page,info,'02-journal');
 await page.locator('.journal-filters>summary').click();const menu=await style(page.locator('.journal-page-head .gps-journal-search'));expect(menu.boxShadow).toBe(await resolved(page,'boxShadow','var(--shadow-md)'));expect(menu.borderRadius).toBe(theme['--r-md']);await shot(page,info,'03-menu');await page.locator('.journal-filters>summary').click();
 await page.locator('[data-ut-details="trip:'+fixtureIDs.trip+'"]').click();await openJournalDissection(page);await showJournalOverview(page,'map');await expect(page.locator('.journal-trip-overview')).toBeVisible();await shot(page,info,'04-overview');await showJournalOverview(page,'list');await page.locator('[data-review-stop=journal-stay-3]').click();await page.locator('[data-presence-kind=visit]').click();await page.locator('[data-recovery-part]').fill('30');await page.locator('.presence-review-scroll').evaluate(e=>e.scrollTop=0);
 const input=await style(page.locator('[data-recovery-part]')),action=await style(page.locator('[data-presence-save]'));expect(input.borderRadius).toBe(theme['--r-sm']);expect(input.borderTopColor).toBe(await resolved(page,'borderTopColor','var(--input-line)'));expect(action.backgroundColor).toBe(peerAction.backgroundColor);expect(action.color).toBe(peerAction.color);expect(action.borderRadius).toBe(peerAction.borderRadius);expect(action.fontFamily).toBe(peerAction.fontFamily);expect(action.fontSize).toBe(theme['--fs-body']);expect(action.boxShadow).toBe(peerAction.boxShadow);await semantic(page,'.journal-evidence-cards>.gps','--ink','--success-bg');await semantic(page,'.journal-evidence-cards>.restored','--ink','--warning-bg');await shot(page,info,'05-stop');
 
 writeFileSync('test-results/journal-system/'+info.project.name+'/computed-styles.json',JSON.stringify({theme,peerTitle,journalTitle,peerCard,card,peerAction,action,input,menu},null,2));expect(errors).toEqual([]);expect(await page.evaluate(()=>window.__visualQA.blockedWrites)).toEqual([]);
});

test('request, assignment and trip headings retain the same shared typography',async({page},info)=>{
 test.setTimeout(60000);const errors=await boot(page,info);const titles=[];
 for(const [name,route,ready] of [['request','job/'+fixtureIDs.job,'#jobOverviewState h2'],['assignment','order/'+fixtureIDs.activeOrder,'#orderOverviewState h2'],['trip','trip/'+fixtureIDs.trip,'#tripOverviewState h2']]){
  await navigate(page,route,ready);const title=page.locator('.view.active .workspace-masthead .trip-head h2');const c=await style(title);const t=await inherited(title);expect(c.fontSize).toBe(t['--fs-page']);expect(c.fontWeight).toBe('600');titles.push(typography(c));await shot(page,info,'07-'+name);
 }
 expect(titles[1]).toEqual(titles[0]);expect(titles[2]).toEqual(titles[0]);expect(errors).toEqual([]);
});
