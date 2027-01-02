import {test,expect} from '@playwright/test';
import {installMockBackend,fixtureIDs} from './mock-backend.mjs';

async function open(page,info,section){
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
  await page.clock.setFixedTime(new Date('2026-10-05T07:00:00Z'));
  await page.addInitScript(installMockBackend,{role:'admin',theme:info.project.metadata.theme,mapWork:true,directoryJourney:true});
  await page.goto(section&&section!=='customers'?'/#/catalog':'/#/clients');
  await expect(page.locator('#todayLater')).toBeVisible();await page.locator('#todayLater').click();
  await expect(page.locator('.view-catalog.active')).toBeVisible();
  if(section)await page.locator('.view-catalog .dp-tab[data-csub='+section+']').click();
  return errors;
}
const tabs=page=>page.locator('.view-catalog .dp-tab[data-csub]:visible');
const heading=page=>page.locator('.view-catalog .dir-section:not([hidden]) .dp-title h1');

test('Клиенты lists customers; the customer page has points, equipment, jobs and saves requisites',async({page},info)=>{
  const errors=await open(page,info);
  // «Клиенты» — отдельный раздел: свои вкладки, свой пункт меню.
  await expect(tabs(page)).toHaveText(['Клиенты','Парк техники']);
  await expect(heading(page)).toHaveText('Клиенты');
  await expect(tabs(page).first()).toHaveAttribute('aria-current','page');
  await expect(page.locator('.nav-i[data-sub=clients]').first()).toHaveClass(/active/);
  await expect(page.locator('.nav-i[data-sub=catalog]').first()).not.toHaveClass(/active/);
  const rows=page.locator('#custList tbody tr.dp-row');await expect(rows).toHaveCount(3);
  await page.locator('#custSearch').fill('агро');await expect(rows).toHaveCount(1);
  await page.locator('#custSearch').fill('4471');await expect(rows).toHaveCount(1);await expect(rows.first()).toContainText('найдено в технике: Grundfos CR 32 · № 4471-22');
  await page.locator('#custSearch').fill('');
  await page.locator('[data-cust-open="customer-c"]').first().click();
  await expect(page).toHaveURL(/#\/customer\/customer-c$/);await expect(page.locator('.view-customer.active')).toBeVisible();
  await expect(page.locator('#customerTitle')).toHaveText('ТОВ «Агро-Схід»');
  await expect(page.locator('#customerTab-points .tab-count')).toHaveText('1');await expect(page.locator('#customerTab-equipment .tab-count')).toHaveText('3');
  await expect(page.locator('#customerPane-overview .cp-tile').first()).toContainText('Заявки');
  await page.locator('#customerTab-equipment').click();await expect(page).toHaveURL(/#\/customer\/customer-c\/equipment$/);
  await expect(page.locator('#customerEquipmentList tbody tr.dp-row')).toHaveCount(3);
  await expect(page.locator('#customerEquipmentList')).toContainText('Grundfos CR 32');
  await page.locator('#customerTab-details').click();
  const form=page.locator('#customerForm');await expect(form.locator('[name=name]')).toHaveValue('ТОВ «Агро-Схід»');
  await expect(page.locator('#customerFormSave')).toBeDisabled();
  await form.locator('[name=tax_id]').fill('40011122');await expect(page.locator('#customerFormSave')).toBeEnabled();
  await page.locator('#customerFormSave').click();await expect(page.locator('#customerFormState')).toHaveText('Сохранено');
  const writes=await page.evaluate(()=>window.__visualQA.directoryWrites);
  expect(writes.at(-1)).toMatchObject({table:'customers',method:'update',values:{tax_id:'40011122',name:'ТОВ «Агро-Схід»'}});
  await expect(page.locator('.view-customer .workflow-head-facts')).toContainText('40011122');
  // A customer with points is not deleted.
  await page.locator('#customerMore').click();await page.getByRole('dialog',{name:'Другие действия'}).getByRole('button',{name:'Удалить клиента'}).click();
  await expect(page.locator('#toast')).toContainText('Удалить нельзя');
  // Unsaved requisites ask before leaving.
  await form.locator('[name=notes]').fill('Договор №7');await page.locator('#customerBack').click();
  await expect(page.locator('#confirmOverlay')).toBeVisible();await page.locator('#confirmNo').click();
  await expect(page.locator('.view-customer.active')).toBeVisible();await expect(form.locator('[name=notes]')).toHaveValue('Договор №7');
  expect(errors).toEqual([]);
});

test('a new customer opens its page, takes a point from another customer and gives it back',async({page},info)=>{
  const errors=await open(page,info);
  await page.locator('#custAdd').click();
  const dialog=page.locator('#custOverlay');await expect(dialog).toBeVisible();await expect(dialog.locator('#custName')).toBeFocused();
  await dialog.locator('#custName').fill('Холдинг «Колос»');await dialog.locator('#custSave').click();
  await expect(dialog).toBeHidden();await expect(page.locator('#customerTitle')).toHaveText('Холдинг «Колос»');
  await page.locator('#customerTab-points').click();
  await page.locator('#customerAttachPoint').selectOption('client-b');await page.locator('#customerAttach').click();
  const points=page.locator('#customerPointList tr.dt-row:not(.is-root)');
  await expect(points).toHaveCount(1);await expect(page.locator('#customerPointList')).toContainText('ФГ «Колос»');
  let writes=await page.evaluate(()=>window.__visualQA.directoryWrites);
  expect(writes.at(-1)).toMatchObject({table:'clients',method:'update',values:{customer_id:expect.stringMatching(/^customer-/)}});
  await points.first().locator('.dp-menu>summary').click();
  await page.locator('#customerPointList [data-cp-unlink="client-b"]').click();
  await expect(points).toHaveCount(0);
  writes=await page.evaluate(()=>window.__visualQA.directoryWrites);expect(writes.at(-1)).toMatchObject({table:'clients',values:{customer_id:null}});
  // The freed point is listed under «Объекты без клиента».
  await page.locator('#customerBack').click();await expect(page.locator('.view-catalog.active')).toBeVisible();
  await expect(page.locator('#custList tbody tr.dp-row')).toHaveCount(5);
  await page.locator('[data-cust-open="none"]').first().click();
  await expect(page.locator('#customerTitle')).toHaveText('Объекты без клиента');await expect(page.locator('#customerTab-details')).toHaveCount(0);
  await page.locator('#customerTab-points').click();await expect(page.locator('#customerPointList')).toContainText('ФГ «Колос»');
  expect(errors).toEqual([]);
});

test('equipment card on the customer page shows the next service and a history of requests, tasks and readings',async({page},info)=>{
  const errors=await open(page,info);
  await page.goto('/#/customer/customer-a/equipment');await expect(page.locator('.view-customer.active')).toBeVisible();
  await page.locator('#customerEquipmentList [data-ce-open="equipment-a"]').click();
  const card=page.locator('#eqCardOverlay');await expect(card).toBeVisible();
  await expect(card.locator('#eqCardFacts')).toContainText('Коммунальное предприятие');await expect(card.locator('#eqCardServiceTitle')).toHaveText(/ТО/);await expect(card.locator('#eqCardServiceBody')).toContainText('План:');
  // История — дерево: заявка → задания → работы, норма и факт столбцами.
  const history=card.locator('#eqCardHistory tr.dt-row');await expect(history.first()).toBeVisible();
  await expect(card.locator('#eqCardHistory')).toContainText('DLS-REQ-');
  await expect(card.locator('#eqCardHistory thead')).toContainText('Норма, нормо-ч');
  await expect(card.locator('#eqCardReading')).toBeVisible();
  await page.keyboard.press('Escape');await expect(card).toBeHidden();
  await page.goto('/#/customer/customer-c/equipment');await expect(page.locator('#customerTitle')).toHaveText('ТОВ «Агро-Схід»');
  await page.locator('#customerEquipmentList [data-ce-open="eq-soon"]').click();
  await expect(card.locator('#eqCardHistory')).toContainText('Замер моточасов: 4700');
  await expect(card.locator('#eqCardHistory tr.dt-row').first()).toContainText('20.09.2026');
  expect(errors).toEqual([]);
});

test('the point dialog on the map shows and changes the customer',async({page},info)=>{
  const errors=await open(page,info);
  await page.evaluate(async()=>{location.hash='#/map';});await expect(page.locator('.view-map.active')).toBeVisible();
  await page.evaluate(()=>window.editClient('client-c'));
  const dialog=page.locator('#editOverlay');await expect(dialog).toBeVisible();
  await expect(dialog.locator('#eCustomer')).toHaveValue('customer-c');
  await expect(dialog.locator('#eCustomer option')).toHaveCount(4);
  expect(errors).toEqual([]);
});

test('the request shows the customer of its point, and the point list names it',async({page},info)=>{
  const errors=await open(page,info);
  await page.goto('/#/job/'+fixtureIDs.job);
  const facts=page.locator('#requestContext .request-context-data');
  // Макет v17: клиент первым полем, точка обслуживания — второй строкой под ним.
  await expect(facts).toContainText('Клиент');await expect(facts.locator('div').first().locator('dd')).toHaveText(/^Коммунальное предприятие/);
  await expect(facts.locator('div').first().locator('.request-context-note')).toBeVisible();
  await expect(facts.locator('dt')).toHaveText(['Клиент','Техника','Контакт','Телефон']);
  await page.locator('#requestEditContext').click();
  await expect(page.locator('#jbCustomer')).toHaveText('Клиент: Коммунальное предприятие');
  // Same name as the point — the option does not repeat it.
  await expect(page.locator('#jbClient option[value="client-c"]')).toHaveText('ТОВ «Агро-Схід»');
  expect(errors).toEqual([]);
});

test('Каталог: техника, работы, материалы и тарифы — свой раздел; старые адреса ведут куда нужно',async({page},info)=>{
  const errors=await open(page,info,'models');
  await expect(tabs(page)).toHaveText(['Техника','Работы','Материалы','Тарифы']);
  await expect(heading(page)).toHaveText('Каталог техники');
  await expect(page.locator('.nav-i[data-sub=catalog]').first()).toHaveClass(/active/);
  await expect(page.locator('.nav-i[data-sub=clients]').first()).not.toHaveClass(/active/);
  await page.locator('.view-catalog .dp-tab[data-csub=tariffs]').click();
  await expect(page).toHaveURL(/#\/catalog\/tariffs$/);
  await expect(heading(page)).toHaveText('Тарифы и себестоимость');
  await expect(page.locator('#catTariffs #finCostRatesCard')).toBeVisible();
  await expect(page.locator('#catTariffs #tpList')).toBeVisible();
  // В Настройках остались только тарифные сутки.
  await page.goto('/#/settings/tariffs');
  await expect(page.locator('#settingsNav [data-sec=tariffs]')).toHaveText(/Тарифные сутки/);
  await expect(page.locator('.view-settings #finCostRatesCard')).toHaveCount(0);
  // Старая ссылка на клиентов из «Справочника» открывает раздел «Клиенты».
  await page.goto('/#/catalog/customers');
  await expect(tabs(page)).toHaveText(['Клиенты','Парк техники']);
  await expect(page.locator('.nav-i[data-sub=clients]').first()).toHaveClass(/active/);
  // Пункт «Каталог» возвращает в последний раздел каталога.
  if(page.viewportSize().width>760)await page.locator('.rail .nav-i[data-sub=catalog]').click();
  else{await page.locator('#moreBtn').click();await expect(page.locator('#moreSheet [data-more-destination="catalog:clients"]')).toHaveText(/Клиенты/);await page.locator('#moreSheet [data-more-destination="catalog:catalog"]').click();}
  await expect(heading(page)).toHaveText('Тарифы и себестоимость');
  expect(errors).toEqual([]);
});

async function boot(page,info,route,role='admin',extra={}){
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin==='http://127.0.0.1:4173'?r.continue():r.abort());
  await page.clock.setFixedTime(new Date('2026-10-05T07:00:00Z'));
  await page.addInitScript(installMockBackend,{role,theme:info.project.metadata.theme,mapWork:true,directoryJourney:true,catalogueJourney:true,maintenanceJourney:true,...extra});
  await page.goto('/#/'+route);
  // Окно «Сегодня выезд» всплывает чуть позже загрузки — ждём и закрываем.
  await page.locator('#todayLater').waitFor({state:'visible',timeout:5000}).then(()=>page.locator('#todayLater').click()).catch(()=>{});
  return errors;
}

test('Парк техники: вся техника клиентов, фильтры «Пора на ТО» и пробелы в данных',async({page},info)=>{
  const errors=await boot(page,info,'clients/fleet');
  await expect(tabs(page)).toHaveText(['Клиенты','Парк техники']);
  await expect(heading(page)).toHaveText('Парк техники');
  const rows=page.locator('#fleetList tbody tr.dp-row');await expect(rows.first()).toBeVisible();
  const total=await rows.count();expect(total).toBeGreaterThan(2);
  // Первыми — просроченные: у них ТО раньше всех.
  await expect(rows.first().locator('.dp-c-state .dp-badge')).toHaveText('Просрочено');
  const due=page.locator('#catFleet .dp-chip[data-dp-chip=due]');await expect(due).toHaveText(/^Пора на ТО \d+$/);
  await due.click();await expect(due).toHaveAttribute('aria-pressed','true');
  const n=Number((await due.textContent()).match(/\d+$/)[0]);await expect(rows).toHaveCount(n);
  await due.click();await expect(rows).toHaveCount(total);
  await page.locator('#fleetSearch').fill('Агро');for(const row of await rows.all())await expect(row).toContainText('Агро');
  await page.locator('#fleetSearch').fill('');
  // Клиент в строке ведёт на его страницу.
  // В узком списке столбца клиента нет — клиент открывается из карточки техники.
  const customerLink=page.locator('#fleetList [data-fl-customer]:visible').first();
  if(await customerLink.count())await customerLink.click();
  else{await page.locator('#fleetList [data-fl-open]').first().click();await page.locator('#eqCardFacts [data-eqcard-customer]').click();}
  await expect(page).toHaveURL(/#\/customer\//);
  await expect(page.locator('#customerTab-points')).toContainText('Объекты');
  expect(errors).toEqual([]);
});

test('Диспетчер → «Пора на ТО»: очередь со счётчиком и заявкой на ТО',async({page},info)=>{
  const errors=await boot(page,info,'planner/service');
  const tab=page.locator('.dp-tab[data-sub=service]');await expect(tab).toHaveAttribute('aria-current','page');
  const count=tab.locator('[data-service-count]');await expect(count).toHaveText(/^\d+$/);
  const rows=page.locator('#serviceList tr.dp-row');await expect(rows).toHaveCount(Number(await count.textContent()));
  for(const row of await rows.all())await expect(row.locator('.dp-c-state .dp-badge')).toHaveText(/^(Просрочено|Через|Сегодня)/);
  await expect(page.locator('#serviceList')).toContainText('DLS-REQ-01/10/26-101');await expect(page.locator('#serviceList [data-fl-request]').first()).toHaveText('Открыть заявку');
  await expect(page.locator('#plService [data-dp-summary]')).toHaveText(new RegExp('^'+await count.textContent()+' единиц'));
  await expect(page.locator('#serviceList [data-fl-job]').first()).toHaveText('Создать заявку на ТО');
  // Ссылка на весь парк открывает «Клиенты → Парк техники» с тем же фильтром.
  await page.locator('#plService [data-service-fleet]').click();
  await expect(page).toHaveURL(/#\/clients\/fleet$/);await expect(page.locator('#catFleet .dp-chip[data-dp-chip=due]')).toHaveAttribute('aria-pressed','true');
  expect(errors).toEqual([]);
});

test('Инженер видит клиентов и каталог, но не правит их и не видит тарифы',async({page},info)=>{
  const errors=await boot(page,info,'catalog/models','engineer');
  await expect(page.locator('.view-catalog.active')).toBeVisible();
  await expect(tabs(page)).toHaveText(['Техника','Работы','Материалы']);
  await expect(page.locator('#emShowAdd')).toBeHidden();await expect(page.locator('#catModels [data-dp-menu=actions]')).toBeHidden();
  await expect(page.locator('#emList .dp-menu')).toHaveCount(0);
  await expect(page.locator('#emList tbody tr.dt-row').first()).toBeVisible();
  await page.locator('.view-catalog .dp-tab[data-csub=materials]').click();
  await expect(page.locator('#stockAdd')).toBeHidden();await expect(page.locator('#stockList thead')).not.toContainText('Себестоимость');
  await page.goto('/#/catalog/tariffs');await expect(heading(page)).toHaveText('Каталог техники');
  await page.goto('/#/clients');await expect(page.locator('#custList tbody tr.dp-row').first()).toBeVisible();
  await expect(page.locator('#custAdd')).toBeHidden();
  await expect(page.locator('#plService')).toBeHidden();
  expect(errors).toEqual([]);
});

test('Каталог техники: папки-семейства и производители, модель — из списков',async({page},info)=>{
  const errors=await boot(page,info,'catalog/models','admin',{foldersJourney:true});
  // Дерево: «Весь каталог» → папки → модели; папка — строка со своей стрелкой и меню «⋯».
  const groups=page.locator('#emList tbody tr.dt-row:not(.is-root)');
  const group=name=>groups.filter({has:page.locator('.dt-line > :is(.dt-text,.dt-link)',{hasText:new RegExp('^'+name+'$')})});
  const folderMenu=async(name,item)=>{await group(name).locator('.dp-menu>summary').click();await group(name).getByRole('menuitem',{name:item}).click();};
  const expand=async name=>{const chev=group(name).locator('[data-tree-toggle]');if(await chev.getAttribute('aria-expanded')==='false')await chev.click();};
  await expect(group('Кран-маніпулятор')).toContainText('3 модели');
  // Пустая папка видна, в неё можно добавить первую модель.
  const empty=group('Платформа евакуаторна');await expect(empty).toContainText('0 моделей');
  // Новое семейство с интервалом ТО.
  await page.locator('#catModels [data-dp-menu=actions]>summary').click();await page.locator('#emFolderAdd').click();await page.locator('#promptFields [data-pf=name]').fill('Евакуатор');await page.locator('#promptFields [data-pf=hours]').fill('500');await page.locator('#promptYes').click();
  await expect(group('Евакуатор')).toContainText('базовый интервал 500 мч');
  // Модель в этой папке: семейство и производитель — из списков, интервал подставился из семейства.
  await folderMenu('Евакуатор','Добавить модель сюда');
  await expect(page.locator('#emOverlay')).toHaveClass(/on/);await expect(page.locator('#emFamily option:checked')).toHaveText('Евакуатор');await expect(page.locator('#emInt')).toHaveValue('500');
  await page.locator('#emMaker').selectOption({label:'HIAB'});await page.locator('#emModel').fill('EV-1');await page.locator('#emSave').click();
  await expect(page.locator('#emOverlay')).not.toHaveClass(/on/);
  await expect(group('Евакуатор')).toContainText('1 модель');await expand('Евакуатор');await expect(page.locator('#emList')).toContainText('EV-1');
  // Переименование в существующее имя объединяет папки.
  await folderMenu('Евакуатор','Переименовать, интервал ТО');
  await page.locator('#promptFields [data-pf=name]').fill('Платформа евакуаторна');await page.locator('#promptYes').click();
  await page.locator('#confirmYes').click();
  await expect(group('Евакуатор')).toHaveCount(0);await expect(group('Платформа евакуаторна')).toContainText('1 модель');
  // По производителям: модель у HIAB, семейство — колонкой.
  await page.locator('#emTree [data-em-tree=maker]').click();
  await expect(group('HIAB')).toContainText('3 модели');await expect(page.locator('#emList thead')).toContainText('Семейство');
  // Работа со старым типом «Оборудование» помечена: к технике она не применяется.
  await page.locator('.view-catalog .dp-tab[data-csub=works]').click();
  const row=page.locator('#catList tbody tr').filter({hasText:'Проверка гидросистемы крана'});await expect(row).toContainText('нет такого семейства');
  await row.locator('[data-cwedit]').first().click();await expect(page.locator('#cwKindsList')).toContainText('нет такого семейства');
  await expect(page.locator('#cwKindsList [data-cwk="Кран-маніпулятор"]')).not.toBeChecked();
  expect(page.evaluate(()=>window.__visualQA.folderWrites.length)).resolves.toBeGreaterThan(2);
  expect(errors).toEqual([]);
});

test('Окно техники: новая техника — только с моделью из каталога, семейство из модели',async({page},info)=>{
  const errors=await boot(page,info,'clients/fleet','admin',{foldersJourney:true});
  await page.locator('#fleetList [data-fl-open]').first().click();
  await page.getByRole('button',{name:'Изменить',exact:true}).last().click();
  await expect(page.locator('#eqFamily')).toContainText('Семейство:');
  await expect(page.locator('#eqModelId optgroup')).not.toHaveCount(0);
  await expect(page.locator('#eqModelId option[value="__new"]')).toHaveText('+ Новая модель в каталоге…');
  await page.locator('#eqFormCancel').click();await page.locator('#eqAdd').click();await page.locator('#eqSave').click();
  await expect(page.locator('#eqErr')).toContainText('Выберите модель из каталога');
  expect(errors).toEqual([]);
});
