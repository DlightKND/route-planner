import {expect} from '@playwright/test';

// «Вид» графика живёт вне фильтров: меню у кнопки «Вид» на компьютере, лист «Масштаб и вид»
// на телефоне. Переключатели применяются сразу; на телефоне график перерисовывается, когда
// лист закрыт, чтобы лист оставался модальным.
export async function setChartView(page,values){
 const mobile=await page.locator('.pw-root').evaluate(e=>e.classList.contains('pw-mobile'));
 if(mobile)await page.locator('[data-pw=scale]:visible').first().click();
 else if(!await page.locator('#pw-view-menu').count())await page.locator('[data-pw=view-menu]').click();
 for(const [key,checked] of Object.entries(values)){
  const input=()=>page.locator(`[data-pw-view=${key}]`).filter({visible:true}).first();
  if(await input().isChecked()!==checked)await input().click();
  await expect(input()).toBeChecked({checked});
 }
 if(mobile)await page.locator('.pw-dialog [data-pw-dialog-close]').first().click();
 else await page.keyboard.press('Escape');
 await expect(page.locator('#pw-view-menu,.pw-dialog.pw-zoom')).toHaveCount(0);
}
