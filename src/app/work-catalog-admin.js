// Work catalog administration UI (work_catalog).
// Extracted from src/app.js during Phase 5 modularization.

export function parseMaterials(txt) {
  return String(txt || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const [name, qty, unit] = l.split(';').map(s => (s || '').trim());
    return { name: name || '', qty: parseFloat(qty) || 0, unit: unit || '' };
  });
}

export function fmtMaterials(arr) {
  return (arr || []).map(m => [m.name, m.qty, m.unit].join(';')).join('\n');
}

export function parseManuals(txt) {
  return String(txt || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const [name, url] = l.split('|').map(s => (s || '').trim());
    return { name: name || url || '', url: url || name || '' };
  });
}

export function fmtManuals(arr) {
  return (arr || []).map(m => [m.name, m.url].join('|')).join('\n');
}

export function createWorkCatalogAdmin(ctx) {
  let catalogError = null;
  let cwEditId = null;
  let cwScope = 'all';
  let cwModelSel = new Set();

  const $ = ctx.$;
  const esc = ctx.esc;

  async function load() {
    try {
      const { data, error } = await ctx.db().from('work_catalog').select('*').order('name');
      if (error) throw error;
      ctx.setCatalog(data || []);
      catalogError = null;
    } catch (e) {
      catalogError = e;
    }
  }

  function workModelNames(w) {
    const models = ctx.models();
    return ((w && w.model_ids) || []).map(id => {
      const m = models.find(x => x.id === id);
      return m ? ctx.modelLabel(m) : null;
    }).filter(Boolean);
  }

  function renderModelsTree() {
    const box = $('cwModelsTree');
    if (!box) return;
    const eqModels = ctx.models();
    if (!eqModels.length) {
      box.innerHTML = '<div class="hint">Сначала заведи модели в справочнике техники.</div>';
      return;
    }
    const tree = {};
    eqModels.forEach(m => {
      const mn = m.manufacturer || 'Без производителя';
      const kn = m.kind || 'Без типа';
      tree[mn] = tree[mn] || {};
      tree[mn][kn] = tree[mn][kn] || [];
      tree[mn][kn].push(m);
    });
    let h = '';
    Object.keys(tree).sort().forEach(mn => {
      h += '<div style="font-weight:600;font-size: var(--fs-3);margin-top: var(--sp-3)">' + esc(mn) + '</div>';
      Object.keys(tree[mn]).sort().forEach(kn => {
        h += '<div style="font-family:var(--mono);font-size: var(--fs-1);letter-spacing:.5px;text-transform:uppercase;color:var(--ink-faint);margin: var(--sp-2) 0 var(--sp-1) var(--sp-3)">' + esc(kn) + '</div>';
        tree[mn][kn].forEach(m => {
          h += '<label style="display:flex;align-items:center;gap: var(--sp-3);cursor:pointer;font-size: var(--fs-3);padding: var(--sp-1) 0 var(--sp-1) var(--sp-5)"><input type="checkbox" data-cwm="' + m.id + '" ' + (cwModelSel.has(m.id) ? 'checked' : '') + ' style="width:auto">' + esc(m.model) + '</label>';
        });
      });
    });
    box.innerHTML = h;
    box.querySelectorAll('[data-cwm]').forEach(c => {
      c.onchange = () => {
        if (c.checked) cwModelSel.add(c.dataset.cwm);
        else cwModelSel.delete(c.dataset.cwm);
      };
    });
  }

  function setScope(s) {
    cwScope = s;
    document.querySelectorAll('#cwScope [data-cs]').forEach(b => b.classList.toggle('on', b.dataset.cs === s));
    $('cwKindsBox').style.display = s === 'kinds' ? '' : 'none';
    $('cwModelsBox').style.display = s === 'models' ? '' : 'none';
    if (s === 'models') renderModelsTree();
  }

  async function render() {
    if (!ctx.catalog().length) await load();
    if (!ctx.models().length) await ctx.loadModels();
    const q = $('catSearch').value.trim().toLowerCase();
    const fil = $('catFilter')?.value || '';
    const box = $('catList');
    if (catalogError) {
      ctx.listLoadError(box, catalogError, async () => { await load(); await render(); });
      return;
    }
    const catalog = ctx.catalog();
    const applicability = w => w.model_ids?.length
      ? (workModelNames(w).length ? workModelNames(w) : ['Модель недоступна'])
      : w.applicable_kinds?.length ? w.applicable_kinds : ['Все модели'];
    const hourTariff = ctx.hourTariff();
    const price = w => Number(w.price) || Number(w.norm_hours || 0) * Number(hourTariff || 0);
    const rows = catalog.filter(w =>
      (!q || (w.name + ' ' + applicability(w).join(' ')).toLowerCase().includes(q))
      && (!fil || fil === 'warranty' && w.warranty_eligible || fil === 'paid' && !w.warranty_eligible || fil === 'maint' && w.is_maintenance)
    );
    ctx.renderCatalogTable(box, {
      label: 'Нормированные работы',
      scope: ctx.role(),
      rows,
      rowClass: 'emrow',
      rowLabel: w => w.name,
      empty: catalog.length ? 'По запросу ничего не найдено.' : 'Справочник работ пуст. Добавьте нормированную работу.',
      columns: [
        { key: 'name', label: 'Работа', value: w => w.name, render: w => '<button type="button" class="catalog-record-link" data-cwedit="' + esc(w.id) + '">' + esc(w.name) + '</button>' },
        { key: 'hours', label: 'Норма, ч', type: 'number', value: w => w.norm_hours },
        { key: 'applicability', label: 'Применимость', value: applicability, render: w => esc(applicability(w).join(', ')) },
        { key: 'type', label: 'Тип работ', value: w => [w.warranty_eligible ? 'Гарантийная' : 'Платная', ...(w.is_maintenance ? ['ТО / сервис'] : [])], render: w => esc((w.warranty_eligible ? 'Гарантийная' : 'Платная') + (w.is_maintenance ? ' · ТО / сервис' : '')) },
        { key: 'price', label: 'Цена, ' + ctx.currency(), type: 'number', value: price, render: w => price(w).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (!Number(w.price) ? '<small>по тарифу</small>' : '') }
      ],
      actions: [
        { attribute: 'data-cwedit', label: 'Редактировать', run: open },
        { attribute: 'data-cwdel', label: 'Удалить работу', danger: true, run: remove }
      ]
    });
  }

  function open(id) {
    cwEditId = id;
    const w = id ? ctx.catalog().find(x => x.id == id) : null;
    $('catFormTitle').textContent = id ? 'Правка работы' : 'Новая работа';
    $('cwName').value = w ? w.name : '';
    $('cwHours').value = w ? w.norm_hours : '';
    $('cwPrice').value = w ? w.price : '';
    $('cwWarranty').checked = w ? !!w.warranty_eligible : true;
    $('cwMaint').checked = w ? !!w.is_maintenance : false;
    $('cwKinds').value = w && w.applicable_kinds ? w.applicable_kinds.join(', ') : '';
    $('cwMaterials').value = w ? fmtMaterials(w.materials) : '';
    $('cwProc').value = w ? w.procedure || '' : '';
    $('cwManuals').value = w ? fmtManuals(w.manuals) : '';
    $('cwErr').textContent = '';
    cwModelSel = new Set((w && w.model_ids) ? w.model_ids : []);
    setScope((w && w.model_ids && w.model_ids.length) ? 'models' : ((w && w.applicable_kinds && w.applicable_kinds.length) ? 'kinds' : 'all'));
    $('catOverlay').classList.add('on');
  }

  async function save() {
    const name = $('cwName').value.trim();
    if (!name) {
      $('cwErr').textContent = 'Введи название.';
      return;
    }
    const rec = {
      name,
      norm_hours: parseFloat($('cwHours').value) || 0,
      price: parseFloat($('cwPrice').value) || 0,
      warranty_eligible: $('cwWarranty').checked,
      is_maintenance: $('cwMaint').checked,
      applicable_kinds: cwScope === 'kinds' ? $('cwKinds').value.split(',').map(s => s.trim()).filter(Boolean) : [],
      model_ids: cwScope === 'models' ? [...cwModelSel] : [],
      materials: parseMaterials($('cwMaterials').value),
      procedure: $('cwProc').value.trim(),
      manuals: parseManuals($('cwManuals').value)
    };
    $('cwSave').disabled = true;
    let error;
    if (cwEditId) ({ error } = await ctx.db().from('work_catalog').update(rec).eq('id', cwEditId));
    else ({ error } = await ctx.db().from('work_catalog').insert(rec));
    $('cwSave').disabled = false;
    if (error) {
      $('cwErr').textContent = 'Ошибка: ' + error.message;
      return;
    }
    $('catOverlay').classList.remove('on');
    ctx.setCatalog([]);
    ctx.onMutated?.();
    await render();
  }

  async function remove(id) {
    if (!await ctx.confirmDialog('Удалить работу из справочника?', { danger: true, okText: 'Удалить' })) return;
    const { error } = await ctx.db().from('work_catalog').delete().eq('id', id);
    if (error) {
      ctx.notify('Ошибка: ' + error.message, 'err');
      return;
    }
    ctx.setCatalog([]);
    ctx.onMutated?.();
    await render();
  }

  function bind() {
    if ($('catSearch')) $('catSearch').oninput = () => render();
    if ($('catFilter')) $('catFilter').onchange = () => render();
    document.querySelectorAll('#cwScope [data-cs]').forEach(b => { b.onclick = () => setScope(b.dataset.cs); });
    if ($('catAdd')) $('catAdd').onclick = () => open(null);
    if ($('cwCancel')) $('cwCancel').onclick = () => $('catOverlay').classList.remove('on');
    if ($('cwSave')) $('cwSave').onclick = save;
  }

  return { bind, load, render, open, remove };
}
