// Follow the visible disclosure controls introduced by the compact journal.
export async function showJournalOverview(page,mode){
 if(page.viewportSize().width<=760)await page.locator('[data-journal-overview-mode="'+mode+'"]').click();
}

export async function openOrphanOverview(page){
 await page.locator('[data-ut-details]').first().click();
 await openOrphanDissection(page);
}
// A GPS record without a trip is one page too; its track dissection lives in the record menu.
export async function openOrphanDissection(page){
 await page.locator('.journal-orphan-overview, .workflow-gps-menu > summary').first().waitFor();
 if(await page.locator('.journal-orphan-overview').isVisible())return;
 await page.locator('.workflow-gps-menu > summary').click();
 await page.locator('[data-journal-dissect]').click();
 await page.locator('.journal-orphan-overview').waitFor();
}

// The GPS record is one review page; track tools live under the timeline («Действия с треком»)
// and in each stay («Действия со стоянкой»), as in mockup v17.
export async function openJournalDissection(page){
 if(await page.locator('.journal-trip-settlement').isVisible()){
  const tools=page.locator('[data-settlement-track-tools]:visible').first();
  if(!await tools.evaluate(e=>e.open))await tools.locator(':scope>summary').click();
  await tools.locator('[data-settlement-dissect="stops"]').click();
  await page.locator('.journal-trip-settlement').waitFor({state:'hidden'});
  return;
 }
 // Inside the dissection the route view switches back to its stops list.
 const stops=page.locator('.journal-list-modes:not(.orphan-route-modes) [data-journal-list-mode=stops]');
 if(await page.locator('.journal-trip-route').isVisible()&&await stops.count())await stops.first().click();
}
export async function openJournalData(page){
 if(!await page.locator('.journal-gps-data:visible').count())await page.locator('[data-ut-back]:visible').first().click();
 const data=page.locator('.journal-gps-data:visible').first();
 if(!await data.evaluate(e=>e.open))await data.locator(':scope>summary').click();
}
// Back from track dissection returns to the review page first, then to the journal list.
export async function leaveJournalRecord(page){
 await page.locator('[data-ut-back]:visible').first().click();
 if(await page.locator('.journal-trip-settlement:visible').count())await page.locator('[data-ut-back]:visible').first().click();
}

export async function openJournalPane(page,pane){
 if(pane==='route'){
  const stopMap=page.locator('.presence-review-map [data-presence-route]');
  await openLocation(page);
  if(await stopMap.isVisible()){await stopMap.click();return;}
  if(await page.locator('.journal-trip-settlement').isVisible())await openJournalDissection(page);
  const mode=page.locator('.journal-list-modes:not(.orphan-route-modes) [data-journal-list-mode=route], .orphan-list-modes [data-orphan-pane=route]').first();
  if(!await mode.isVisible())await showJournalOverview(page,'list');
  await mode.click();
  return;
 }
 if(pane==='stops')return openJournalDissection(page);
 if(pane==='documents')return openJournalData(page);
 if(pane==='settlement'){if(!await page.locator('.journal-trip-settlement').isVisible())await page.locator('[data-ut-back]').click();return;}
}
export async function openLocation(page){const disclosure=page.locator('.journal-location-preview');if(await disclosure.isVisible()&&!await disclosure.evaluate(e=>e.open))await disclosure.locator('summary').click();}
export async function openChoice(row,key){const caption=row.locator('[data-choice-summary="'+key+'"]');if(await caption.count()&&!await caption.locator('..').evaluate(e=>e.open))await caption.click();}
