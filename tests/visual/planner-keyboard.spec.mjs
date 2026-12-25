import {test,expect} from '@playwright/test';
import {installMockBackend} from './mock-backend.mjs';
import {mkdirSync} from 'node:fs';
// П. 12: весь график — одна остановка Tab; стрелки ходят по брускам, факту и строкам дня; Alt + стрелки переносят
// предпросмотром (Alt + ↑/↓ — 15 минут, с Shift — час, Alt + ←/→ — день), Enter сохраняет одним изменением, Esc отменяет.
const anna='00000000-0000-4000-8000-000000000002',ivan='00000000-0000-4000-8000-000000000003',date='2026-10-05';
async function boot(page,info,{role='admin',scenario=true,week=false}={}){
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
 await page.clock.install({time:new Date('2026-10-05T10:00Z')});
 await page.addInitScript(installMockBackend,{role,theme:info.project.metadata.theme,canonicalPlanner:scenario});
 await page.addLocatorHandler(page.locator('#todayOverlay.on #todayLater'),b=>b.click());
 await page.goto('/#/schedule');
 await expect(page.locator('.pw-calendar').first()).toBeVisible();
 if(week){
  test.skip(await page.locator('.pw-root.pw-mobile').count()>0,'на телефоне неделя — списком');
  await page.locator('[data-pw=period]:visible').first().click();const d=page.locator('#pw-dialog');
  await d.locator('[name=from]').fill('2026-10-05');await d.locator('[name=to]').fill('2026-10-11');await d.locator('[type=submit]').click();await expect(d).toHaveCount(0);
  if(!await page.locator('[data-pw-scale]').filter({visible:true}).count())await page.locator('[data-pw=scale]').filter({visible:true}).first().click();
  await page.locator('[data-pw-scale]').filter({visible:true}).first().evaluate(el=>{el.value='30';el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));});
  const close=page.locator('.pw-zoom [data-pw-dialog-close]').filter({visible:true}).first();if(await close.count())await close.click();
  await expect(page.locator('.pw-week-scale').first()).toBeVisible();
 }
 return errors;
}
async function capture(page,info,name){const dir='test-results/planner-keyboard/'+info.project.name;mkdirSync(dir,{recursive:true});await page.screenshot({path:dir+'/'+name+'.png'});}
const mobile=page=>page.locator('.pw-root').evaluate(el=>el.classList.contains('pw-mobile'));
const writes=page=>page.evaluate(()=>window.__visualQA.plannerWrites.length);
const focused=page=>page.evaluate(()=>{const a=document.activeElement;return {pw:a?.dataset.pw||'',person:a?.dataset.person||'',start:a?.dataset.start||'',inside:!!a?.closest('.pw-calendar'),date:a?.closest('.pw-day,.pw-week-col')?.dataset.date||''};});
const tabStops=page=>page.locator('.pw-calendar').evaluate(cal=>[...cal.querySelectorAll('a[href],button,[tabindex]')].filter(el=>el.tabIndex>=0&&!el.disabled&&el.getClientRects().length).map(el=>el.dataset.pw));
// Фокус на последнем элементе перед графиком — следующий Tab входит в график.
async function beforeGraph(page){
 await page.evaluate(()=>{const all=[...document.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')].filter(el=>el.tabIndex>=0&&!el.disabled&&el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden'),cal=document.querySelector('.pw-calendar'),i=all.findIndex(el=>cal.contains(el));all[i-1].focus();});
}
const bar=(page,person,start)=>page.locator(`.pw-plan[data-person="${person}"][data-start="${start}"]`).first();
const errorsOf=async(page,errors)=>{expect(errors).toEqual([]);expect(await page.evaluate(()=>window.__visualQA.blockedWrites)).toEqual([]);expect(await page.evaluate(()=>window.__visualQA.queryErrors)).toEqual([]);expect(await page.evaluate(()=>window.__visualQA.staffDayWrites)).toEqual([]);};

test('planner keyboard: the graph is one Tab stop and arrows walk bars, facts and day rows',async({page},info)=>{
 const errors=await boot(page,info);
 // Было: 29 остановок на двух днях с шестью брусками; теперь одна — брусок, остальное за стрелками.
 expect(await tabStops(page)).toEqual(['part']);
 await beforeGraph(page);await page.keyboard.press('Tab');
 expect(await focused(page)).toMatchObject({pw:'part',person:anna,start:'7',inside:true});
 await expect(page.locator('.pw-keys-hint')).toBeVisible({visible:!await mobile(page)});
 await page.keyboard.press('ArrowDown');expect(await focused(page)).toMatchObject({pw:'part',start:'9'});
 await page.keyboard.press('ArrowDown');expect(await focused(page)).toMatchObject({pw:'pick-fact',start:'10.5'});
 await page.keyboard.press('End');expect(await focused(page)).toMatchObject({pw:'part',start:'15'});
 await page.keyboard.press('Home');expect(await focused(page)).toMatchObject({pw:'part',start:'7'});
 await page.keyboard.press('ArrowUp');expect((await focused(page)).pw).toBe('night');
 if(!await mobile(page)){
  await page.keyboard.press('ArrowUp');expect(await focused(page)).toMatchObject({pw:'workday-edit',person:anna});
  await page.keyboard.press('ArrowRight');expect(await focused(page)).toMatchObject({pw:'workday-edit',person:ivan});
  await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');expect(await focused(page)).toMatchObject({pw:'part',person:ivan,start:'7'});
  await page.keyboard.press('ArrowLeft');expect(await focused(page)).toMatchObject({pw:'part',person:anna,start:'7'});
 }else await page.keyboard.press('ArrowDown');
 await page.keyboard.press('ArrowDown');await capture(page,info,'focus');
 expect(await tabStops(page)).toEqual(['part']);
 // Следующий Tab уходит из графика, Shift + Tab возвращает на тот же брусок.
 await page.keyboard.press('Tab');expect((await focused(page)).inside).toBe(false);
 await page.keyboard.press('Shift+Tab');expect(await focused(page)).toMatchObject({pw:'part',person:anna,start:'9',inside:true});
 expect(await writes(page)).toBe(0);await errorsOf(page,errors);
});

test('planner keyboard: Alt + arrows preview a move, Escape cancels, Enter saves once and undo restores',async({page},info)=>{
 const errors=await boot(page,info);const road=bar(page,anna,15);await road.focus();
 await page.keyboard.press('Alt+ArrowDown');await page.keyboard.press('Alt+ArrowDown');
 const nudge=page.locator('.pw-nudge');await expect(nudge).toBeVisible();
 await expect(nudge.locator('.pw-nudge-when')).toHaveText('Перенос Пн 05.10 · 15:30–17:00 → Вт 06.10 · 07:00–07:30');
 await expect(page.locator(`.pw-lane[data-person="${anna}"] .pw-ghost`).first()).toContainText('15:30–17:00');
 expect(await writes(page)).toBe(0);await expect(road).toBeFocused();
 if(!await mobile(page))await expect(page.locator('.pw-keys-hint .pw-keys-move').first()).toBeVisible();
 await capture(page,info,'preview');
 // Пока перенос не сохранён, обычные стрелки фокус не уводят.
 await page.keyboard.press('ArrowUp');await expect(road).toBeFocused();
 await page.keyboard.press('Escape');await expect(nudge).toHaveCount(0);await expect(page.locator('.pw-ghost')).toHaveCount(0);expect(await writes(page)).toBe(0);await expect(road).toBeFocused();
 await page.keyboard.press('Alt+ArrowDown');await page.keyboard.press('Alt+Shift+ArrowDown');
 await expect(nudge.locator('.pw-nudge-when')).toHaveText('Перенос Пн 05.10 · 16:00–17:00 → Вт 06.10 · 07:00–08:00');
 await page.keyboard.press('Enter');await expect.poll(()=>writes(page)).toBe(1);
 const saved=await page.evaluate(()=>window.__visualQA.plannerWrites[0]);expect(saved.p_reason).toBe('Перенос части с клавиатуры');
 expect(saved.p_changes[0].parts.map(p=>[p.date,p.start,p.end])).toEqual([[date,16,17],['2026-10-06',7,8]]);
 // Фокус остаётся на бруске на новом месте, остановка Tab одна.
 await expect.poll(()=>focused(page)).toMatchObject({pw:'part',person:anna,start:'16',date});expect(await tabStops(page)).toEqual(['part']);
 await capture(page,info,'saved');
 await page.keyboard.press('Control+z');await expect.poll(()=>writes(page)).toBe(2);await expect.poll(()=>focused(page)).toMatchObject({pw:'part',person:anna,start:'15'});
 // Нельзя: задание упирается в дорогу — предпросмотр красный, Enter ничего не пишет.
 const task=bar(page,anna,9);await task.focus();await page.keyboard.press('Alt+ArrowDown');
 await expect(nudge.locator('.pw-nudge-issue')).toContainText('уже есть работа или дорога');await expect(nudge.locator('[data-pw=nudge-apply]')).toBeDisabled();
 await capture(page,info,'preview-refused');await page.keyboard.press('Enter');expect(await writes(page)).toBe(2);await page.keyboard.press('Escape');await expect(nudge).toHaveCount(0);
 await errorsOf(page,errors);
});

// Мышью выбрали — клавишами двигают: перетаскивание отменяет pointerdown бруска, фокус ставит сам график.
// Кольцо и подсказка — только с первой клавишей (data-input="pointer" на хосте до неё).
test('planner keyboard: after a mouse click or drag the bar takes the keys at once; the ring and the hint wait for a key',async({page},info)=>{
 const errors=await boot(page,info);test.skip(await mobile(page),'на телефоне клавиш нет: касание фокус не трогает');
 const road=bar(page,anna,15),hint=page.locator('.pw-keys-hint'),nudge=page.locator('.pw-nudge'),outline=l=>l.evaluate(el=>getComputedStyle(el).outlineStyle);
 await road.click({position:{x:20,y:12}});
 await expect(road).toBeFocused();await expect(hint).toBeHidden();expect(await outline(road)).toBe('none');
 await page.keyboard.press('Alt+ArrowDown');await expect(nudge).toBeVisible();await expect(hint).toBeVisible();await expect(hint.locator('.pw-keys-move').first()).toBeVisible();await expect(hint.locator('.pw-keys-nav').first()).toBeHidden();
 expect(await outline(road)).toBe('solid');await capture(page,info,'mouse-then-keys');
 await page.keyboard.press('Escape');await expect(nudge).toHaveCount(0);await expect(road).toBeFocused();expect(await writes(page)).toBe(0);
 // Шапка человека щелчком — тоже фокус без кольца; стрелка ведёт дальше, Alt + ← не уводит «Назад» по истории.
 const crew=page.locator(`.pw-calendar .pw-crew[data-person="${ivan}"]`).first(),url=page.url();await crew.click();
 await expect(crew).toBeFocused();expect(await outline(crew)).toBe('none');await page.keyboard.press('Alt+ArrowLeft');
 expect(page.url()).toBe(url);await expect(nudge).toHaveCount(0);await expect(page.locator('#pw-keys-live')).toContainText('переносят брусок плана или событие');
 await expect(hint).toBeVisible();expect(await outline(crew)).toBe('solid');
 // Перетащили мышью — сразу Alt + ↑ и Enter: одно сохранение.
 const box=await road.boundingBox();await page.mouse.move(box.x+20,box.y+14);await page.mouse.down();
 for(let i=1;i<=6;i++)await page.mouse.move(box.x+20,box.y+14+i*10);await page.mouse.up();
 await expect.poll(()=>writes(page)).toBe(1);
 await expect(page.locator('.pw-calendar .pw-plan:focus')).toHaveCount(1);await expect(hint).toBeHidden();
 await page.keyboard.press('Alt+ArrowUp');await expect(nudge).toBeVisible();await page.keyboard.press('Enter');await expect.poll(()=>writes(page)).toBe(2);
 await errorsOf(page,errors);
});
test('planner keyboard: in the week scale Alt + → moves a bar to the next day and the arrows cross day columns',async({page},info)=>{
 const errors=await boot(page,info,{week:true});
 expect(await tabStops(page)).toEqual(['part']);
 const road=bar(page,anna,7);await road.focus();
 await page.keyboard.press('ArrowRight');expect(await focused(page)).toMatchObject({pw:'part',person:ivan,start:'7'});
 await page.keyboard.press('ArrowLeft');await page.keyboard.press('ArrowUp');expect(await focused(page)).toMatchObject({pw:'day-toggle'});
 await page.keyboard.press('ArrowRight');expect(await page.evaluate(()=>document.activeElement.dataset.date)).toBe('2026-10-06');
 await page.keyboard.press('ArrowLeft');await page.keyboard.press('ArrowDown');expect(await focused(page)).toMatchObject({pw:'part',person:anna,start:'7'});
 await page.keyboard.press('Alt+ArrowRight');
 await expect(page.locator('.pw-nudge .pw-nudge-when')).toHaveText('Перенос Вт 06.10 · 07:00–09:00');
 await expect(page.locator(`.pw-week-col[data-date="2026-10-06"] .pw-lane[data-person="${anna}"] .pw-ghost`)).toHaveCount(1);
 expect(await writes(page)).toBe(0);await capture(page,info,'week-preview');
 await page.keyboard.press('Enter');await expect.poll(()=>writes(page)).toBe(1);
 await expect.poll(()=>focused(page)).toMatchObject({pw:'part',person:anna,start:'7',date:'2026-10-06'});
 await errorsOf(page,errors);
});

test('planner keyboard: an event moves the same way and saves as one event change',async({page},info)=>{
 const errors=await boot(page,info,{scenario:'absence'});
 if(await mobile(page))await page.locator(`[data-pw=focus-person][data-person="${ivan}"]`).click();
 const event=page.locator(`.pw-plan[data-event-kind][data-person="${ivan}"][data-start="10"]`).first();
 test.skip(!await event.isVisible().catch(()=>false),'событие этого сценария на телефоне скрыто чужой дорожкой');
 await event.focus();await page.keyboard.press('Alt+ArrowDown');await page.keyboard.press('Alt+ArrowDown');
 await expect(page.locator('.pw-nudge .pw-nudge-when')).toHaveText('Перенос Пн 05.10 · 10:30–12:00');
 expect(await page.evaluate(()=>window.__visualQA.eventWrites.length)).toBe(0);
 await page.keyboard.press('Enter');await expect.poll(()=>page.evaluate(()=>window.__visualQA.eventWrites.length)).toBe(1);
 expect(await page.evaluate(()=>window.__visualQA.eventWrites[0].p_changes[0].parts.map(p=>[p.start,p.end]))).toEqual([[10.5,12]]);
 await expect.poll(()=>focused(page)).toMatchObject({person:ivan,start:'10.5'});
 await errorsOf(page,errors);
});

test('planner keyboard: an engineer walks the own lane but cannot move plan bars',async({page},info)=>{
 const errors=await boot(page,info,{role:'engineer',scenario:'myday'});
 expect(await tabStops(page)).toEqual(['part']);
 const task=bar(page,anna,9);await task.focus();await page.keyboard.press('Alt+ArrowDown');
 await expect(page.locator('.pw-nudge')).toHaveCount(0);await expect(page.getByText('Нет права изменять размещение этой сущности.')).toBeVisible();
 await page.keyboard.press('ArrowDown');expect(await focused(page)).toMatchObject({pw:'pick-fact'});
 expect(await writes(page)).toBe(0);await errorsOf(page,errors);
});
