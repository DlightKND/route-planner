// Раздел диспетчера (src/dispatcher): редкие команды и фильтры живут в меню шапки.
// Помощник открывает меню, если нужная кнопка в нём, и нажимает её.
export async function revealDispatcherActions(page,selector='[data-dp-menu=actions]'){
  const menu=page.locator('.view.active section.dp:not([hidden]) '+selector+', .gj-list '+selector).first();
  if(await menu.count()&&!await menu.evaluate(el=>el.open))await menu.locator(':scope>summary').click();
}
export async function clickDispatcherControl(page,selector){
  const control=page.locator(selector).first();
  const menu=await control.evaluate(el=>{const details=el.closest('details.dp-menu');return !!details&&!details.open&&!el.matches('summary');});
  if(menu)await control.evaluate(el=>el.closest('details.dp-menu').querySelector(':scope>summary').click());
  await control.click();
}
