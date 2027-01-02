// GPS-запись — одна страница (src/gps-record): шапка с решением, «Что попадёт в
// расчёт», «Разбор по дням» с картой и панелью. Отдельных «Сверки», «Разбора
// трека» и «Данных» нет: данные — сворачиваемый блок внизу страницы.

// GPS-запись без выезда открывается из реестра той же страницей.
export async function openOrphanOverview(page){
 await page.locator('[data-ut-open-link]').first().click();
 await page.locator('[data-gps-source] [data-gs-head]').waitFor();
}
// Запись выезда открыта и сверка загружена.
export async function openJournalRecord(page){
 await page.locator('[data-journal-trip] [data-gr-banner]').first().waitFor();
}
export async function openJournalData(page){
 const data=page.locator('[data-gr-data-fold]:visible,[data-gs-data]:visible').first();
 if(!await data.evaluate(e=>e.open))await data.locator(':scope>summary').click();
}
// «Разбор по дням» списком: только стоянки («stays»), только дорога («road») или всё вместе («all»).
// Пилюли «Стоянки» и «Дорога» включаются независимо.
export async function showJournalList(page,tab='stays'){
 const view=page.locator('[data-journal-trip] [data-gr-view="list"]');
 if(await view.getAttribute('aria-pressed')!=='true')await view.click();
 for(const kind of ['stays','road']){
  const want=tab==='all'||tab===kind,pill=page.locator(`[data-journal-trip] [data-gr-show="${kind}"]`);
  if((await pill.getAttribute('aria-pressed')==='true')!==want)await pill.click();
 }
}
// Открыть стоянку в панели (на телефоне — лист снизу).
// Без id — первая стоянка записи.
export async function openJournalStay(page,id=null){
 await showJournalList(page,'stays');
 const row=id?page.locator(`[data-journal-trip] [data-gr-row-stay="${id}"] [data-gr-stay]`):page.locator('[data-journal-trip] [data-gr-row-stay] [data-gr-stay]').first();
 await row.click();
 await page.locator('[data-journal-trip] [data-gr-panel] .gr-panel-head').first().waitFor();
}
export async function leaveJournalRecord(page){
 await page.locator('[data-ut-back]:visible').first().click();
}
