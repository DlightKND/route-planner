import {openJournalPane,openLocation,showJournalOverview} from './journal-actions.mjs';
import {test,expect} from '@playwright/test';
import {installMockBackend,fixtureIDs} from './mock-backend.mjs';

test('manager rebuilds the track, edits only the GPS gap and keeps approval on repeat',async({page},info)=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 let orsCalls=0;
 await page.route('**/*',async route=>{
  if(new URL(route.request().url()).origin==='http://127.0.0.1:4173')return route.continue();
  if(route.request().url()==='https://anqfbljgfimoaziztdxe.supabase.co/functions/v1/ors'){
   orsCalls++;const {body}=route.request().postDataJSON();
   return route.fulfill({contentType:'application/json',body:JSON.stringify({features:[{properties:{summary:{duration:10800,distance:120000}},geometry:{type:'LineString',coordinates:body.coordinates}}]})});
  }
  return route.abort();
 });
 await page.clock.setFixedTime(new Date('2026-10-05T17:00:00Z'));
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,presenceRecoveryJourney:true});
 await page.goto('/#/trip/'+fixtureIDs.trip);
 await expect(page.locator('.view-trip.active')).toBeVisible();
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 await page.locator('#tpTabEconomy').click();await page.locator('#tpReviewPresence').click();
 await openJournalPane(page,'route');await expect(page.locator('.journal-track-preview')).toBeVisible();await expect(page.locator('.journal-trip-route .journal-route-map path[stroke="#3c7954"]')).toHaveCount(1);expect(orsCalls).toBe(0);await page.locator('[data-route-rebuild]').click();await expect(page.locator('.journal-trip-message')).toContainText('Трек проверен');await openJournalPane(page,'stops');await showJournalOverview(page,'list');await page.locator('[data-review-stop]').first().click();await page.locator('[data-presence-kind=visit]').click();const row=page.locator('.journal-trip-stops [data-presence-id]');await expect(row).toHaveCount(1);
 await expect(row.locator('[data-presence="minutes_mgr"]')).toHaveValue('180');expect(await row.locator('[data-presence="minutes_mgr"]').evaluate(e=>e.readOnly)).toBe(true);
 expect(orsCalls).toBe(1);
 const firstSave=await page.evaluate(()=>window.__visualQA.recoveryWrites.find(w=>w.name==='trip_track_rebuild_save').args);
 expect(firstSave.p_fact_source).toBe('track');
 expect(firstSave.p_fact_km).toBe(Math.round(firstSave.p_track.km*10)/10);
 expect(firstSave.p_fact_km).toBeGreaterThan(100);

 await expect(page.locator('.journal-person-total')).toContainText('3 ч');
 const extra=row.locator('[data-recovery-part]');await expect(extra).toHaveValue('0');
 await extra.fill('181');await expect(page.locator('#wbPresenceSave')).toBeDisabled();
 await expect(page.locator('.presence-review-validation')).not.toBeEmpty();
 expect(await page.evaluate(()=>window.__visualQA.recoveryWrites.filter(w=>w.name==='trip_presence_save').length)).toBe(0);
 await extra.fill('60');await expect(row.locator('[data-presence="minutes_mgr"]')).toHaveValue('240');
 await expect(page.locator('#wbPresenceSave')).toBeEnabled();
 await page.locator('#wbPresenceSave').scrollIntoViewIfNeeded();
 await info.attach('presence-review-workspace',{body:await page.screenshot(),contentType:'image/png'});
 await page.locator('#wbPresenceSave').click();await expect(page.locator('.journal-trip-message')).toContainText('Решение сохранено');await expect(page.locator('.journal-saved-decision')).toContainText('4');
 await openLocation(page);await page.locator('[data-presence-route]').click();await page.locator('[data-route-rebuild]').click();await expect(page.locator('.journal-trip-message')).toContainText('Трек проверен');await openJournalPane(page,'stops');await expect(page.locator('.journal-saved-decision')).toBeVisible();await expect(row.locator('[data-presence="minutes_mgr"]')).toHaveValue('240');await expect(row.locator('[data-presence="status"]')).toHaveValue('approved');
 await info.attach('presence-recovery-summary',{body:await page.screenshot(),contentType:'image/png'});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 const state=await page.evaluate(()=>window.__visualQA);expect(state.blockedWrites).toEqual([]);expect(state.queryErrors).toEqual([]);expect(errors).toEqual([]);
});

test('engineer sees GPS and proposed presence without review controls',async({page},info)=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>new URL(route.request().url()).origin==='http://127.0.0.1:4173'?route.continue():route.abort());
 await page.clock.setFixedTime(new Date('2026-10-05T17:00:00Z'));
 await page.addInitScript(installMockBackend,{role:'engineer',theme:info.project.metadata.theme,presenceRecoveryJourney:true});
 await page.goto('/#/trip/'+fixtureIDs.trip);await expect(page.locator('.view-trip.active')).toBeVisible();
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 await page.locator('#tpTabEconomy').click();await page.locator('#tpReviewPresence').click();
 if(await page.locator('[data-review-stop]').first().isVisible())await page.locator('[data-review-stop]').first().click();await expect(page.locator('.journal-saved-decision .journal-result-evidence')).toContainText('3 ч');await expect(page.locator('[data-presence-save],[data-review-edit],[data-presence-edit]')).toHaveCount(0);
 const state=await page.evaluate(()=>window.__visualQA);expect(state.recoveryWrites).toEqual([]);expect(state.blockedWrites).toEqual([]);expect(state.queryErrors).toEqual([]);expect(errors).toEqual([]);
});

test('routing outage preserves the visible reviewed road and performs no save',async({page},info)=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async r=>{const url=r.request().url();if(url.includes('/functions/v1/ors'))return r.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:{message:'Routing maintenance'}})});return new URL(url).origin==='http://127.0.0.1:4173'?r.continue():r.abort();});
 await page.clock.setFixedTime(new Date('2026-10-05T17:00Z'));await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,presenceRecoveryJourney:true,unifiedJournalJourney:true});
 await page.goto('/#/journal/trip/'+fixtureIDs.trip+'/route');if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();const road=page.locator('.journal-trip-route .journal-route-map path[stroke="#d87619"]');await expect(road).toHaveCount(1);const geometry=await road.getAttribute('d');await page.locator('[data-route-rebuild]').click();await expect(page.locator('.journal-trip-message')).toContainText('Не удалось проверить трек');await expect(road).toHaveAttribute('d',geometry);await expect(page.locator('[data-route-rebuild]')).toBeEnabled();expect(await page.evaluate(()=>window.__visualQA.recoveryWrites)).toEqual([]);expect(errors).toEqual([]);
});

test('journal and trip-card recalculation persist identical reconstructed geometry',async({page},info)=>{
 let calls=0;await page.route('**/*',async route=>{const url=route.request().url();if(url.includes('/functions/v1/ors')){calls++;const {body}=route.request().postDataJSON();return route.fulfill({contentType:'application/json',body:JSON.stringify({features:[{properties:{summary:{duration:10800,distance:120000}},geometry:{type:'LineString',coordinates:body.coordinates}}]})});}return new URL(url).origin==='http://127.0.0.1:4173'?route.continue():route.abort();});
 await page.clock.setFixedTime(new Date('2026-10-05T17:00Z'));await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,presenceRecoveryJourney:true});await page.goto('/#/journal/trip/'+fixtureIDs.trip+'/route');if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();await expect(page.locator('.journal-track-preview')).toBeVisible();await page.locator('[data-route-rebuild]').click();await expect(page.locator('.journal-trip-message')).toContainText('Трек проверен');
 const first=await page.evaluate(()=>window.__visualQA.recoveryWrites.find(w=>w.name==='trip_track_rebuild_save').args);expect(first.p_track.roadKm).toBeGreaterThan(0);
 await page.evaluate(id=>location.hash='#/trip/'+id,fixtureIDs.trip);await expect(page.locator('.view-trip.active')).toBeVisible();await page.locator('#tripMore').click();await page.getByRole('button',{name:/Рассчитать пробег|Пересчитать пробег|Свести пробег/}).click();await page.locator('#confirmYes').click();await expect.poll(()=>page.evaluate(()=>window.__visualQA.recoveryWrites.filter(w=>w.name==='trip_track_rebuild_save').length)).toBe(2);
 const second=await page.evaluate(()=>window.__visualQA.recoveryWrites.filter(w=>w.name==='trip_track_rebuild_save').at(-1).args);expect(second.p_track.segments).toEqual(first.p_track.segments);expect(second.p_fact_km).toBe(first.p_fact_km);
 await expect(page.locator('#busyOverlay')).toBeHidden();await page.locator('#tpTabEconomy').click();await page.locator('#tpReviewPresence').click();await openJournalPane(page,'route');await expect(page.locator('.journal-track-preview')).toHaveCount(0);await expect(page.locator('.journal-trip-route .journal-route-map path[stroke="#d87619"][stroke-dasharray="7 6"]')).toHaveCount(1);expect(calls).toBe(1);// the second recalculation is answered from the session route cacheawait info.attach('journal-rebuilt-orange-road',{body:await page.screenshot(),contentType:'image/png'});
});

test('rebuild proposes an unassigned idle stop and manager accepts only selected recovered time',async({page},info)=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));let calls=0;
 await page.route('**/*',async r=>{const url=r.request().url();if(url.includes('/functions/v1/ors')){calls++;const {body}=r.request().postDataJSON();return r.fulfill({contentType:'application/json',body:JSON.stringify({features:[{properties:{summary:{duration:1800,distance:28000}},geometry:{type:'LineString',coordinates:body.coordinates}}]})});}return new URL(url).origin==='http://127.0.0.1:4173'?r.continue():r.abort();});
 await page.clock.setFixedTime(new Date('2026-10-05T17:00Z'));await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,presenceRecoveryJourney:'unbound'});await page.goto('/#/journal/trip/'+fixtureIDs.trip+'/route');if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();await page.locator('[data-route-rebuild]').click();await expect(page.locator('.journal-trip-message')).toContainText('Трек проверен');expect(calls).toBe(1);
 const track=await page.evaluate(()=>window.__visualQA.recoveryWrites[0].args.p_track),s=track.presence.stays[0];expect(s.job_id).toBeNull();expect(s.gps_minutes).toBe(0);expect(s.recovered_minutes).toBe(107);expect(track.segments.find(g=>g.kind==='road').fromTs).toBe(s.presence_evidence.recovery_parts[0].to);
 await openJournalPane(page,'stops');await showJournalOverview(page,'list');await page.locator('[data-review-stop]').first().click();await expect(page.locator('[data-presence-kind=later]')).toHaveAttribute('aria-pressed','true');await page.locator('[data-presence-kind=visit]').click();await expect(page.locator('[data-presence-save]')).toBeDisabled();await page.locator('[data-presence=job_id]').selectOption(fixtureIDs.job);await page.locator('[data-recovery-part]').fill('30');await expect(page.locator('[data-presence=minutes_mgr]')).toHaveValue('30');await expect(page.locator('[data-presence-save]')).toBeEnabled();await page.locator('[data-presence-save]').click();await expect(page.locator('.journal-trip-message')).toContainText('Решение сохранено');const decision=await page.evaluate(()=>window.__visualQA.recoveryWrites.find(w=>w.name==='trip_presence_save').args.p_stays[0]);expect(decision.minutes_mgr).toBe(30);expect(decision.status).toBe('approved');expect(errors).toEqual([]);await info.attach('unbound-recovered-stop',{body:await page.screenshot(),contentType:'image/png'});
});

test('open journal follows the first server build without manual routing or a second write',async({page},info)=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 let routes=0;
 await page.route('**/*',r=>{
  if(r.request().url().includes('/functions/v1/ors'))routes++;
  return new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort();
 });
 await page.clock.setFixedTime(new Date('2026-10-05T17:00Z'));
 await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,presenceRecoveryJourney:'automatic'});
 await page.goto('/#/journal/trip/'+fixtureIDs.trip+'/route');
 if(await page.locator('#todayLater').isVisible())await page.locator('#todayLater').click();
 await expect(page.locator('.journal-track-preview')).toContainText('автоматическая проверка GPS');
 await expect(page.locator('[data-route-rebuild]')).toBeDisabled();
 await page.evaluate(()=>{window.__visualQA.gpsReady=true;});
 await expect(page.locator('.journal-track-preview')).toHaveCount(0);
 await expect(page.locator('.journal-trip-route .journal-route-map path[stroke="#d87619"]')).toHaveCount(1);
 await expect(page.locator('[data-route-rebuild]')).toBeEnabled();
 const audit=await page.evaluate(()=>window.__visualQA);
 expect(audit.recoveryWrites).toEqual([]);expect(audit.blockedWrites).toEqual([]);
 expect(audit.reads.filter(r=>r==='rpc:trip_gps_build_status').length).toBeGreaterThanOrEqual(2);
 expect(routes).toBe(0);expect(errors).toEqual([]);
});
