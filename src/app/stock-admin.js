// Material & price catalog administration UI (stock_catalog).
// Extracted from src/app.js during Phase 5 modularization.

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

  async function render() {
    const box = $('stockList');
    if (!box) return;
    try {
      if (!stockCatalog.length) await load();
    } catch (e) {
      ctx.listLoadError(box, e, render);
      return;
    }
    const q = $('stockSearch').value.trim().toLowerCase();
    const showInactive = $('stockShowInactive').checked;
    const rows = stockCatalog.filter(x => (showInactive || x.active) && (!q || (x.name + ' ' + x.sku).toLowerCase().includes(q)));
    const role = ctx.role();
    const mayManage = role === 'admin';
    $('stockAdd').hidden = !mayManage;
    const currency = ctx.currency();
    const money = value => value == null ? '—' : Number(value).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const since = x => x.current_since ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Kyiv' }).format(new Date(x.current_since)) : null;

    ctx.renderCatalogTable(box, {
      label: 'Каталог материалов',
      stackRows: true,
      scope: role,
      rows,
      rowClass: 'eqitem stock-row',
      rowLabel: x => x.name,
      empty: 'В этой выборке пока нет позиций.',
      columns: [
        {
          key: 'name',
          label: 'Материал / артикул',
          value: x => [x.name, x.sku || null],
          render: x => (mayManage ? '<button type="button" class="catalog-record-link" data-stock-edit="' + esc(x.id) + '">' + esc(x.name) + '</button>' : '<b>' + esc(x.name) + '</b>') + '<small>' + esc(x.sku || 'Без артикула') + '</small>'
        },
        { key: 'unit', label: 'Ед.', value: x => x.unit || null },
        // Себестоимость — внутренняя цифра: инженеру видна только цена продажи.
        ...(mayManage ? [{ key: 'cost', label: 'Себестоимость, ' + currency, type: 'number', value: x => x.cost, render: x => money(x.cost) }] : []),
        { key: 'price', label: 'Продажа, ' + currency, type: 'number', value: x => x.price, render: x => money(x.price) },
        { key: 'since', label: 'Цены с', type: 'date', value: since, render: x => since(x) ? since(x).split('-').reverse().join('.') : '—' },
        { key: 'active', label: 'Статус', value: x => x.active ? 'Активен' : 'В архиве', render: x => x.active ? 'Активен' : '<span class="catalog-archived">В архиве</span>' }
      ],
      actions: mayManage ? [{ attribute: 'data-stock-edit', label: 'Изменить материал', run: open }] : []
    });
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
    if ($('stockSearch')) $('stockSearch').oninput = () => render();
    if ($('stockShowInactive')) $('stockShowInactive').onchange = () => render();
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
