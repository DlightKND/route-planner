// Каталог материалов (02.01.2027, stock_catalog): список на шаблоне раздела — поиск,
// быстрые фильтры «В каталоге / В архиве», сортировка в меню фильтров; окно позиции.
import { badge, counted, recHTML, valueHTML } from '../dispatcher/section.js';
import { createDirectoryList, byAsc, byDesc, byText, thenBy } from '../directory/list.js';

export function createStockAdmin(ctx) {
  let stockCatalog = [];
  let stockEditId = null;

  const $ = ctx.$;
  const esc = ctx.esc;

  async function load() {
    const { data, error } = await ctx.db()
      .from('stock_catalog')
      .select('id,name,sku,unit,price,cost,active,current_since,legacy_part_id')
      .order('name');
    if (error) throw error;
    stockCatalog = data || [];
    return stockCatalog;
  }

  const FORMS = ['позиция', 'позиции', 'позиций'];
  const money = value => value == null ? '—' : Number(value).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const since = x => x.current_since ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Kyiv' }).format(new Date(x.current_since)) : null;
  let stockList = null;
  const columns = () => [{ label: 'Материал' }, { label: 'Ед.', cls: 'dp-c-nowrap' }, ...(ctx.role() === 'admin' ? [{ label: 'Себестоимость, ' + ctx.currency(), cls: 'dp-c-num' }] : []), { label: 'Продажа, ' + ctx.currency(), cls: 'dp-c-num' }, { label: 'Цены с', cls: 'dp-c-nowrap' }, { label: 'Статус', cls: 'dp-c-state' }];
  const list = () => stockList ||= createDirectoryList({ section: $('catMaterials'), key: 'materials', label: 'Каталог материалов', forms: FORMS,
    chips: [{ key: 'active', label: 'В каталоге', test: x => x.active }, { key: 'archive', label: 'В архиве', test: x => !x.active }],
    sorts: [{ key: 'name', label: 'по названию', compare: thenBy((a, b) => Number(!a.active) - Number(!b.active), byText(x => x.name)) },
      { key: 'price', label: 'дороже', compare: thenBy(byDesc(x => Number(x.price) || 0), byText(x => x.name)) },
      { key: 'sku', label: 'по артикулу', compare: thenBy(byAsc(x => x.sku || null), byText(x => x.name)) },
      { key: 'recent', label: 'свежие цены', compare: thenBy(byDesc(since), byText(x => x.name)) }],
    search: (x, q) => (x.name + ' ' + (x.sku || '')).toLocaleLowerCase('ru').includes(q),
    get columns() { return columns(); },
    row: x => {
      const admin = ctx.role() === 'admin', when = since(x);
      return { id: x.id, cls: x.active ? '' : 'is-archived',
        cells: [recHTML({ title: x.name, open: admin ? `data-stock-edit="${esc(x.id)}"` : '', sub: esc(x.sku || 'без артикула') }), valueHTML(x.unit || '—'),
          ...(admin ? [valueHTML(money(x.cost))] : []), valueHTML(money(x.price)), valueHTML(when ? when.split('-').reverse().join('.') : '—'),
          x.active ? badge('В каталоге', 'success') : badge('В архиве', 'neutral')],
        meta: [x.sku, x.unit, money(x.price) + ' ' + ctx.currency()].filter(Boolean).join(' · ') };
    },
    summary: all => { const live = all.filter(x => x.active).length; return [counted(live, FORMS) + ' в каталоге', all.length - live ? 'в архиве ' + (all.length - live) : ''].filter(Boolean).join(' · '); },
    none: () => ({ title: 'Материалов пока нет', text: ctx.role() === 'admin' ? 'Добавьте позицию кнопкой «Материал».' : '' }), notFound: 'Материалы не найдены',
    open: id => { if (ctx.role() === 'admin') open(id); } });

  async function render() {
    const box = $('stockList');
    if (!box) return;
    try {
      if (!stockCatalog.length) await load();
    } catch (e) {
      ctx.listLoadError(box, e, render);
      return;
    }
    if ($('stockAdd')) $('stockAdd').hidden = ctx.role() !== 'admin';
    list().render(stockCatalog);
  }

  function open(id) {
    stockEditId = id;
    const x = id ? stockCatalog.find(r => r.id === id) : null;
    $('stockFormTitle').textContent = x ? 'Изменить материал' : 'Новая позиция';
    $('stockName').value = x?.name || '';
    $('stockSku').value = x?.sku || '';
    $('stockUnit').value = x?.unit || 'шт';
    $('stockPrice').value = x?.price ?? 0;
    $('stockCost').value = x?.cost ?? 0;
    $('stockActive').checked = x?.active !== false;
    $('stockSourceNote').textContent = x?.legacy_part_id
      ? 'Эта позиция перенесена из ранее внесённой строки. Изменение каталога не изменит сохранённые значения в заявках.'
      : '';
    $('stockErr').textContent = '';
    $('stockOverlay').classList.add('on');
    $('stockName').focus();
  }

  async function save() {
    const name = $('stockName').value.trim();
    const sku = $('stockSku').value.trim();
    const unit = $('stockUnit').value.trim();
    const priceText = $('stockPrice').value.trim();
    const costText = $('stockCost').value.trim();
    const price = Number(priceText);
    const cost = Number(costText);
    if (!name || !unit) {
      $('stockErr').textContent = 'Укажи название и единицу измерения.';
      return;
    }
    if (!priceText || !costText || !Number.isFinite(price) || price < 0 || !Number.isFinite(cost) || cost < 0) {
      $('stockErr').textContent = 'Укажи неотрицательные цену и себестоимость.';
      return;
    }
    if (stockCatalog.some(x => x.id !== stockEditId && x.active && x.name.trim().toLowerCase() === name.toLowerCase() && x.unit.trim().toLowerCase() === unit.toLowerCase())) {
      $('stockErr').textContent = 'Активная позиция с таким названием и единицей уже есть.';
      return;
    }
    const rec = { name, sku, unit, price, cost, active: $('stockActive').checked };
    $('stockSave').disabled = true;
    const result = stockEditId
      ? await ctx.db().from('stock_catalog').update(rec).eq('id', stockEditId)
      : await ctx.db().from('stock_catalog').insert(rec);
    $('stockSave').disabled = false;
    if (result.error) {
      $('stockErr').textContent = 'Ошибка: ' + result.error.message;
      return;
    }
    $('stockOverlay').classList.remove('on');
    stockCatalog = [];
    ctx.onMutated?.();
    await render();
    ctx.showToast('Позиция сохранена');
  }

  function bind() {
    if ($('stockAdd')) $('stockAdd').onclick = () => open(null);
    if ($('stockCancel')) $('stockCancel').onclick = () => $('stockOverlay').classList.remove('on');
    if ($('stockSave')) $('stockSave').onclick = save;
  }

  return {
    bind,
    load,
    render,
    open,
    list: () => stockCatalog
  };
}
