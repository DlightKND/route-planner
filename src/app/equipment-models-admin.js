// Equipment models catalog & maintenance levels administration UI.
// Extracted from src/app.js during Phase 5 Wave 2 modularization.

export function emLabel(m) {
  return ((m.manufacturer ? m.manufacturer + ' ' : '') + m.model).trim();
}

export function createEquipmentModelsAdmin(ctx) {
  let editId = null;
  let loadError = null;
  const $ = ctx.$;
  const esc = ctx.esc;

  async function loadMaintLevels() {
    try {
      const { data, error } = await ctx.db()
        .from('maintenance_levels')
        .select('*')
        .order('interval_hours');
      if (error) throw error;
      const byModel = {};
      (data || []).forEach(l => {
        (byModel[l.model_id] = byModel[l.model_id] || []).push(l);
      });
      ctx.setMaintLevels(byModel);
    } catch (e) {
      ctx.setMaintLevels({});
      console.warn('План ТО не загрузился:', e);
    }
  }

  function populateSelect() {
    const sel = $('eqModelId');
    if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = '<option value="">— без модели из каталога —</option>'
      + ctx.models().map(m => '<option value="' + m.id + '">' + esc(emLabel(m)) + '</option>').join('');
    sel.value = cur;
  }

  async function load() {
    try {
      const { data, error } = await ctx.db()
        .from('equipment_models')
        .select('*')
        .order('manufacturer');
      if (error) throw error;
      ctx.setModels(data || []);
      loadError = null;
      populateSelect();
    } catch (e) {
      loadError = e;
      ctx.loadFail('модели техники', e);
    }
    await loadMaintLevels();
  }

  const planEditor = ctx.createMaintenancePlanEditor({
    esc,
    works: () => ctx.works(),
    stock: () => ctx.stock(),
    levels: id => ctx.maintLevels()[id] || [],
    label: emLabel,
    confirm: ctx.confirmDialog,
    save: async (modelId, levels) => {
      const before = ctx.maintLevels()[modelId] || [];
      const keep = new Set(levels.map(l => l.id).filter(Boolean));
      const gone = before.filter(l => !keep.has(l.id)).map(l => l.id);
      if (gone.length) {
        const { error } = await ctx.db().from('maintenance_levels').delete().in('id', gone);
        if (error) throw error;
      }
      for (const l of levels) {
        const rec = {
          model_id: modelId,
          name: l.name,
          interval_hours: l.interval_hours,
          interval_months: l.interval_months,
          works: l.works,
          materials: l.materials,
          notes: l.notes,
          updated_at: new Date().toISOString()
        };
        const { error } = l.id
          ? await ctx.db().from('maintenance_levels').update(rec).eq('id', l.id)
          : await ctx.db().from('maintenance_levels').insert(rec);
        if (error) throw error;
      }
      await loadMaintLevels();
    },
    saved: () => {
      render();
      ctx.onPlanSaved();
    }
  });

  function reset() {
    editId = null;
    $('emManu').value = '';
    $('emKind').value = '';
    $('emModel').value = '';
    $('emWarr').value = '';
    $('emInt').value = '';
    $('emNotes').value = '';
    $('emErr').textContent = '';
    $('emFormTitle').textContent = 'Добавить модель';
  }

  function edit(id) {
    const m = ctx.models().find(x => x.id == id);
    if (!m) return;
    editId = id;
    $('emManu').value = m.manufacturer || '';
    $('emKind').value = m.kind || '';
    $('emModel').value = m.model || '';
    $('emWarr').value = m.warranty_months || '';
    $('emInt').value = m.service_interval_hours || '';
    $('emNotes').value = m.notes || '';
    $('emFormTitle').textContent = 'Правка модели';
    $('emForm').style.display = '';
  }

  async function remove(id) {
    if (!await ctx.confirmDialog('Удалить модель из каталога техники?', { danger: true, okText: 'Удалить' })) return;
    const { error } = await ctx.db().from('equipment_models').delete().eq('id', id);
    if (error) {
      ctx.notify(error.message, 'err');
      return;
    }
    await load();
    render();
  }

  async function save() {
    const model = $('emModel').value.trim();
    if (!model) {
      $('emErr').textContent = 'Введи модель.';
      return;
    }
    const rec = {
      manufacturer: $('emManu').value.trim(),
      kind: $('emKind').value.trim(),
      model,
      warranty_months: parseInt($('emWarr').value, 10) || 0,
      service_interval_hours: +$('emInt').value || 0,
      notes: $('emNotes').value.trim()
    };
    let error;
    if (editId) {
      ({ error } = await ctx.db().from('equipment_models').update(rec).eq('id', editId));
    } else {
      ({ error } = await ctx.db().from('equipment_models').insert(rec));
    }
    if (error) {
      $('emErr').textContent = error.message;
      return;
    }
    reset();
    $('emForm').style.display = 'none';
    await load();
    render();
    ctx.showToast('Модель сохранена');
  }

  function applyToEquipForm() {
    const m = ctx.models().find(x => x.id == $('eqModelId').value);
    if (!m) return;
    if (!$('eqModel').value.trim()) $('eqModel').value = emLabel(m);
    const inst = $('eqInstalled').value;
    if (inst && (+m.warranty_months > 0) && !$('eqWarranty').value) {
      const d = new Date(inst);
      d.setMonth(d.getMonth() + (+m.warranty_months));
      if (!isNaN(d)) $('eqWarranty').value = d.toISOString().slice(0, 10);
    }
  }

  function render() {
    const box = $('emList');
    if (!box) return;
    ctx.ensureRelatedCatalogs();
    if (loadError) {
      ctx.listLoadError(box, loadError, async () => { await load(); render(); });
      return;
    }
    const models = ctx.models();
    const maintLevels = ctx.maintLevels();
    const q = $('emSearch') ? $('emSearch').value.trim().toLowerCase() : '';
    const manus = [...new Set(models.map(m => m.manufacturer).filter(Boolean))].sort();
    const kinds = [...new Set(models.map(m => m.kind).filter(Boolean))].sort();
    if ($('emManuList')) $('emManuList').innerHTML = manus.map(x => '<option value="' + esc(x) + '">').join('');
    if ($('emKindList')) $('emKindList').innerHTML = kinds.map(x => '<option value="' + esc(x) + '">').join('');
    const list = models.filter(m => !q || emLabel(m).toLowerCase().includes(q) || (m.kind || '').toLowerCase().includes(q));
    const write = ctx.canWrite();
    const units = id => ctx.equipmentCount(id);
    // Каталог техники — деревом: производитель → его модели.
    ctx.renderCatalogTable(box, {
      label: 'Каталог техники',
      group: {
        key: m => (m.manufacturer || '').trim(), empty: 'Без производителя', expandAll: !!q,
        meta: (key, rows) => {
          const kinds = [...new Set(rows.map(m => m.kind).filter(Boolean))], fleet = rows.reduce((n, m) => n + units(m.id), 0);
          return esc([rows.length + ' ' + ctx.plural(rows.length, 'модель', 'модели', 'моделей'), kinds.join(', '), fleet ? 'в парке ' + fleet + ' ед.' : ''].filter(Boolean).join(' · '));
        },
        actions: write ? [
          { attribute: 'data-em-maker-add', label: 'Добавить модель', run: addFor },
          { attribute: 'data-em-maker-rename', label: 'Переименовать производителя', hidden: key => !key, run: renameMaker }
        ] : []
      },
      scope: ctx.role(),
      rows: list,
      rowClass: 'emrow',
      rowLabel: m => emLabel(m),
      empty: models.length ? 'По запросу ничего не найдено.' : 'Моделей пока нет. Добавьте первую модель.',
      columns: [
        { key: 'model', label: 'Модель', value: m => m.model, render: m => write ? '<button type="button" class="catalog-record-link" data-emedit="' + esc(m.id) + '">' + esc(m.model) + '</button>' : '<b>' + esc(m.model) + '</b>' },
        { key: 'kind', label: 'Тип техники', value: m => m.kind || null },
        { key: 'fleet', label: 'В парке', type: 'number', value: m => units(m.id), render: m => units(m.id) ? esc(units(m.id) + ' ед.') : '<span class="hint">нет</span>' },
        { key: 'warranty', label: 'Гарантия, мес', type: 'number', value: m => m.warranty_months },
        { key: 'service', label: 'ТО, моточасы', type: 'number', value: m => maintLevels[m.id]?.length ? Math.min(...maintLevels[m.id].map(l => l.interval_hours)) : m.service_interval_hours },
        {
          key: 'plan',
          label: 'План ТО',
          value: m => ctx.planSummary(maintLevels[m.id], m) || null,
          render: m => {
            const t = ctx.planSummary(maintLevels[m.id], m);
            if (!write) return t ? esc(t) : '<span class="hint">нет плана</span>';
            return '<button type="button" class="catalog-record-link mp-open" data-emplan="' + esc(m.id) + '">' + (t ? esc(t) : '<span class="hint">задать план</span>') + '</button>';
          }
        }
      ],
      actions: write ? [
        { attribute: 'data-emedit', label: 'Редактировать', run: edit },
        { attribute: 'data-emplan', label: 'План ТО', run: id => planEditor.open(ctx.models().find(m => m.id === id), document.activeElement) },
        { attribute: 'data-emdel', label: 'Удалить модель', danger: true, run: remove }
      ] : []
    });
  }

  // Новая модель сразу у нужного производителя.
  function addFor(maker) {
    reset();
    $('emForm').style.display = '';
    $('emManu').value = maker || '';
    $('emModel').focus();
  }

  // Одно название у всех моделей производителя. Совпало с другим — модели
  // объединяются под одним производителем (например, «Hiab» и «Hiab (Cargotec)»).
  async function renameMaker(from) {
    if (!from) return;
    const names = [...new Set(ctx.models().map(m => (m.manufacturer || '').trim()).filter(Boolean))];
    const r = await ctx.prompt('Переименовать производителя', [{ key: 'name', label: 'Новое название', value: from, required: true, list: names.filter(n => n !== from) }]);
    const to = String(r?.name || '').trim();
    if (!to || to === from) return;
    const n = ctx.models().filter(m => (m.manufacturer || '').trim() === from).length;
    const merge = names.some(x => x !== from && x.toLowerCase() === to.toLowerCase());
    if (merge && !await ctx.confirmDialog('«' + to + '» уже есть в каталоге. ' + n + ' ' + ctx.plural(n, 'модель', 'модели', 'моделей') + ' «' + from + '» перейдут к нему.', { title: 'Объединить производителей?', okText: 'Объединить' })) return;
    const target = merge ? names.find(x => x.toLowerCase() === to.toLowerCase()) : to;
    const { error } = await ctx.db().from('equipment_models').update({ manufacturer: target }).eq('manufacturer', from);
    if (error) { ctx.notify(error.message, 'err'); return; }
    await load();
    render();
    ctx.showToast(merge ? 'Производители объединены' : 'Производитель переименован');
  }

  function bind() {
    if ($('emShowAdd')) $('emShowAdd').onclick = () => { reset(); $('emForm').style.display = ''; $('emManu').focus(); };
    if ($('emSave')) $('emSave').onclick = save;
    if ($('emCancel')) $('emCancel').onclick = () => { reset(); $('emForm').style.display = 'none'; };
    if ($('emSearch')) $('emSearch').oninput = render;
  }

  return {
    bind,
    load,
    loadMaintLevels,
    populateSelect,
    render,
    reset,
    edit,
    remove,
    applyToEquipForm,
    planEditor
  };
}
