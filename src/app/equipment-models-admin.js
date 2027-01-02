// Каталог техники и уровни ТО (02.01.2027): модели деревом — семейство или производитель →
// модели, в том же виде, что план-факт (src/directory/tree.js). Папка правится из своего «⋯»,
// модель — в окне.
import { counted, menuHTML, menuItem, setSummary, wireSection, chipsHTML, emptyHTML } from '../dispatcher/section.js';
import { treeHTML, treeTag, wireTree } from '../directory/tree.js';

export function emLabel(m) {
  return ((m.manufacturer ? m.manufacturer + ' ' : '') + m.model).trim();
}

export function createEquipmentModelsAdmin(ctx) {
  let editId = null;
  let afterSave = null;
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

  // Модели в окне техники — по семействам; в конце — «новая модель» для админа.
  function populateSelect() {
    const sel = $('eqModelId');
    if (!sel) return;
    const cur = sel.value;
    const groups = new Map();
    for (const m of ctx.models()) {
      const k = familyOf(m)?.name || m.kind || 'Без семейства';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(m);
    }
    const names = [...groups.keys()].sort((a, b) => (a === 'Без семейства') - (b === 'Без семейства') || a.localeCompare(b, 'ru'));
    sel.innerHTML = '<option value="">— выберите модель —</option>'
      + names.map(k => '<optgroup label="' + esc(k) + '">' + groups.get(k).sort((a, b) => emLabel(a).localeCompare(emLabel(b), 'ru')).map(m => '<option value="' + esc(m.id) + '">' + esc(emLabel(m)) + '</option>').join('') + '</optgroup>').join('')
      + (ctx.canWrite() && !folderError ? '<option value="__new">+ Новая модель в каталоге…</option>' : '');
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
      await loadFolders();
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

  // Папки каталога: семейства (кран-маніпулятор, дровокол…) и производители.
  // Справочники в базе; пока миграции нет — собираются из текста моделей.
  let families = null, makers = null, folderError = null;
  let tree = 'family';
  try { if (localStorage.getItem('dlight:em-tree') === 'maker') tree = 'maker'; } catch { /* нет хранилища — по семействам */ }
  const KIND = {
    family: { table: 'equipment_families', col: 'family_id', text: 'kind', one: 'семейство', add: '+ Семейство', none: 'Без семейства', newOpt: '+ Новое семейство…', title: 'Новое семейство', rename: 'Переименовать семейство' },
    maker: { table: 'equipment_manufacturers', col: 'manufacturer_id', text: 'manufacturer', one: 'производитель', add: '+ Производитель', none: 'Без производителя', newOpt: '+ Новый производитель…', title: 'Новый производитель', rename: 'Переименовать производителя' }
  };
  const folders = kind => (kind === 'family' ? families : makers) || [];
  const byName = (a, b) => a.name.localeCompare(b.name, 'ru');
  const sameName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const folderOf = (m, kind) => folders(kind).find(f => f.id === m[KIND[kind].col]) || null;
  const familyOf = m => folderOf(m, 'family');

  async function loadFolders() {
    try {
      const [f, x] = await Promise.all([
        ctx.db().from('equipment_families').select('*').order('name'),
        ctx.db().from('equipment_manufacturers').select('*').order('name')
      ]);
      if (f.error) throw f.error;
      if (x.error) throw x.error;
      families = (f.data || []).sort(byName);
      makers = (x.data || []).sort(byName);
      folderError = null;
    } catch (e) {
      families = null; makers = null; folderError = e;
      console.warn('Папки каталога техники не загрузились:', e);
    }
  }

  function reset() {
    editId = null;
    fillSelect('family', '');
    fillSelect('maker', '');
    $('emModel').value = '';
    $('emWarr').value = '';
    $('emInt').value = '';
    $('emNotes').value = '';
    $('emErr').textContent = '';
    $('emIntHint').textContent = '';
    $('emFormTitle').textContent = 'Добавить модель';
  }

  function fillSelect(kind, value) {
    const sel = $(kind === 'family' ? 'emFamily' : 'emMaker');
    if (!sel) return;
    const write = ctx.canWrite() && !folderError;
    sel.innerHTML = '<option value="">— выберите ' + KIND[kind].one + ' —</option>'
      + folders(kind).map(f => '<option value="' + esc(f.id) + '">' + esc(f.name) + '</option>').join('')
      + (write ? '<option value="__new">' + esc(KIND[kind].newOpt) + '</option>' : '');
    sel.value = value || '';
  }

  // Интервал ТО семейства подставляется в новую модель, если его ещё не вписали.
  function familyHint() {
    const f = families?.find(x => x.id === $('emFamily').value);
    const n = +f?.service_interval_hours || 0;
    if (f && n && !editId && !$('emInt').value) $('emInt').value = n;
    $('emIntHint').textContent = f && n ? 'У семейства «' + f.name + '» базовый интервал ' + n + ' мч.' : '';
  }

  function openForm() {
    $('emOverlay').classList.add('on');
    $('emForm').style.display = '';
  }
  function closeForm() {
    reset();
    afterSave = null;
    $('emForm').style.display = 'none';
    $('emOverlay').classList.remove('on');
  }

  function edit(id) {
    const m = ctx.models().find(x => x.id == id);
    if (!m) return;
    reset();
    editId = id;
    fillSelect('family', m.family_id || '');
    fillSelect('maker', m.manufacturer_id || '');
    $('emModel').value = m.model || '';
    $('emWarr').value = m.warranty_months || '';
    $('emInt').value = m.service_interval_hours || '';
    $('emNotes').value = m.notes || '';
    $('emFormTitle').textContent = 'Правка модели';
    familyHint();
    openForm();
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
    const model = $('emModel').value.trim(), family = $('emFamily').value, maker = $('emMaker').value;
    if (!folderError && !family) { $('emErr').textContent = 'Выберите семейство.'; return; }
    if (!folderError && !maker) { $('emErr').textContent = 'Выберите производителя.'; return; }
    if (!model) { $('emErr').textContent = 'Введите модель.'; return; }
    const rec = {
      model,
      warranty_months: parseInt($('emWarr').value, 10) || 0,
      service_interval_hours: +$('emInt').value || 0,
      notes: $('emNotes').value.trim()
    };
    if (!folderError) Object.assign(rec, { family_id: family, manufacturer_id: maker });
    const dup = ctx.models().some(m => m.id !== editId && m.manufacturer_id === maker && sameName(m.model, model));
    if (dup) { $('emErr').textContent = 'У этого производителя уже есть модель «' + model + '».'; return; }
    const { data, error } = editId
      ? await ctx.db().from('equipment_models').update(rec).eq('id', editId)
      : await ctx.db().from('equipment_models').insert(rec).select().single();
    if (error) {
      $('emErr').textContent = error.message;
      return;
    }
    const done = afterSave, newId = data?.id || ctx.models().find(m => m.manufacturer_id === maker && sameName(m.model, model))?.id;
    afterSave = null;
    closeForm();
    await load();
    render();
    ctx.showToast('Модель сохранена');
    if (done) done(newId || ctx.models().find(m => m.manufacturer_id === maker && sameName(m.model, model))?.id || '');
  }

  // Новая папка: из кнопки над деревом или из списка в окне модели.
  async function createFolder(kind) {
    const fields = [{ key: 'name', label: 'Название', required: true, maxlength: 120 }];
    if (kind === 'family') fields.push({ key: 'hours', label: 'Базовый интервал ТО, мч (подставится в новые модели)', type: 'number', min: 0 });
    const r = await ctx.prompt(KIND[kind].title, fields);
    const name = String(r?.name || '').trim();
    if (!name) return null;
    const hit = folders(kind).find(f => sameName(f.name, name));
    if (hit) { ctx.showToast('«' + hit.name + '» уже есть — выбрано оно'); return hit.id; }
    const rec = { name };
    if (kind === 'family' && +r.hours > 0) rec.service_interval_hours = +r.hours;
    const { data, error } = await ctx.db().from(KIND[kind].table).insert(rec).select().single();
    if (error) { ctx.notify(error.message, 'err'); return null; }
    await loadFolders();
    render();
    return data?.id || folders(kind).find(f => sameName(f.name, name))?.id || null;
  }

  async function renameFolder(kind, id) {
    const f = folders(kind).find(x => x.id === id);
    if (!f) return;
    const fields = [{ key: 'name', label: 'Название', value: f.name, required: true, maxlength: 120, list: folders(kind).filter(x => x.id !== id).map(x => x.name) }];
    if (kind === 'family') fields.push({ key: 'hours', label: 'Базовый интервал ТО, мч (для новых моделей)', type: 'number', min: 0, value: f.service_interval_hours ?? '' });
    const r = await ctx.prompt(KIND[kind].rename, fields);
    if (!r) return;
    const name = String(r.name || '').trim();
    if (!name) return;
    const other = folders(kind).find(x => x.id !== id && sameName(x.name, name));
    if (other) {
      const n = ctx.models().filter(m => m[KIND[kind].col] === id).length;
      if (!await ctx.confirmDialog('«' + other.name + '» уже есть. ' + n + ' ' + ctx.plural(n, 'модель', 'модели', 'моделей') + ' из «' + f.name + '» перейдут в неё, а «' + f.name + '» исчезнет.', { title: 'Объединить папки?', okText: 'Объединить' })) return;
      const { error } = await ctx.db().rpc('equipment_folder_merge', { p_kind: kind, p_from: id, p_to: other.id });
      if (error) { ctx.notify(error.message, 'err'); return; }
      ctx.showToast('Папки объединены');
    } else {
      const rec = { name };
      if (kind === 'family') rec.service_interval_hours = +r.hours > 0 ? +r.hours : null;
      const { error } = await ctx.db().from(KIND[kind].table).update(rec).eq('id', id);
      if (error) { ctx.notify(error.message, 'err'); return; }
      ctx.showToast(name === f.name ? 'Сохранено' : 'Папка переименована');
    }
    await load();
    render();
    ctx.onFoldersChanged?.();
  }

  async function removeFolder(kind, id) {
    const f = folders(kind).find(x => x.id === id);
    if (!f) return;
    if (ctx.models().some(m => m[KIND[kind].col] === id)) { ctx.notify('В папке есть модели. Перенесите их или объедините папку с другой.', 'err'); return; }
    if (!await ctx.confirmDialog('Удалить пустую папку «' + f.name + '»?', { danger: true, okText: 'Удалить' })) return;
    const { error } = await ctx.db().from(KIND[kind].table).delete().eq('id', id);
    if (error) { ctx.notify(error.message, 'err'); return; }
    await loadFolders();
    render();
  }

  // Новая модель сразу в нужной папке.
  function addFor(key) {
    reset();
    const real = key && !String(key).startsWith('text:');
    if (real) fillSelect(tree, key);
    openForm();
    familyHint();
    $(real ? 'emModel' : (tree === 'family' ? 'emFamily' : 'emMaker')).focus();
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

  // Быстрые фильтры каталога: модели, для которых не посчитать ТО, и неиспользуемые.
  let quick = 'all', treeOpen = null, treeKey = '', folderKeys = [];
  const QUICK = [
    { key: 'nointerval', label: 'Интервал не задан', tone: 'warning', test: m => !(+m.service_interval_hours > 0) && !ctx.maintLevels()[m.id]?.length },
    { key: 'nofamily', label: 'Без семейства', tone: 'warning', test: m => !m.family_id },
    { key: 'unused', label: 'Не используются', test: m => !ctx.equipmentCount(m.id) }
  ];
  function render() {
    const box = $('emList');
    if (!box) return;
    ctx.ensureRelatedCatalogs();
    if (loadError) {
      ctx.listLoadError(box, loadError, async () => { await load(); render(); });
      return;
    }
    const section = $('catModels');
    wireSection(section, { chip: key => { quick = key === 'all' || key === quick ? 'all' : key; treeOpen = null; render(); }, reset: () => { quick = 'all'; if ($('emSearch')) $('emSearch').value = ''; treeOpen = null; render(); } });
    const models = ctx.models();
    const maintLevels = ctx.maintLevels();
    const q = $('emSearch') ? $('emSearch').value.trim().toLowerCase() : '';
    const write = ctx.canWrite(), folderWrite = write && !folderError;
    const other = tree === 'family' ? 'maker' : 'family';
    const label = (m, kind) => folderOf(m, kind)?.name || m[KIND[kind].text] || '';
    const found = models.filter(m => !q || [m.model, label(m, 'family'), label(m, 'maker')].some(v => String(v || '').toLowerCase().includes(q)));
    const test = QUICK.find(x => x.key === quick)?.test;
    const list = test ? found.filter(test) : found;
    const units = id => ctx.equipmentCount(id);
    const keyOf = m => m[KIND[tree].col] || (m[KIND[tree].text] ? 'text:' + m[KIND[tree].text] : '');
    document.querySelectorAll('#emTree [data-em-tree]').forEach(b => { const on = b.dataset.emTree === tree; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    if ($('emFolderAdd')) { $('emFolderAdd').textContent = tree === 'family' ? 'Новое семейство' : 'Новый производитель'; $('emFolderAdd').hidden = !folderWrite; const menu = $('emFolderAdd').closest('details'); if (menu) { menu.hidden = !folderWrite; if (!folderWrite) menu.open = false; } }
    if ($('emShowAdd')) $('emShowAdd').hidden = !write;
    const chips = section?.querySelector('.dp-chips');
    if (chips) chips.innerHTML = chipsHTML([{ key: 'all', label: 'Все', count: found.length }, ...QUICK.map(x => ({ key: x.key, label: x.label, tone: x.tone && found.some(x.test) ? x.tone : '', count: found.filter(x.test).length }))], quick);
    const used = new Set(models.map(m => m.family_id).filter(Boolean)), usedMakers = new Set(models.map(m => m.manufacturer_id).filter(Boolean));
    setSummary(section, [counted(models.length, ['модель', 'модели', 'моделей']), counted((families || []).filter(f => used.has(f.id)).length, ['семейство', 'семейства', 'семейств']), counted((makers || []).filter(f => usedMakers.has(f.id)).length, ['производитель', 'производителя', 'производителей'])].join(' · '));
    // Папки: пустые видны, пока ничего не ищут, — в них добавляют первую модель.
    const groups = new Map();
    if (!q && !test) for (const f of folders(tree)) groups.set(f.id, []);
    for (const m of list) { const k = keyOf(m) || ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(m); }
    const name = key => key === '' ? KIND[tree].none : folders(tree).find(f => f.id === key)?.name ?? String(key).replace(/^text:/, '');
    const order = [...groups.keys()].sort((a, b) => (a === '' ? 1 : 0) - (b === '' ? 1 : 0) || name(a).localeCompare(name(b), 'ru'));
    const key = tree + '|' + quick + '|' + q;
    if (!treeOpen || treeKey !== key) { treeKey = key; treeOpen = new Set(['all', ...(q || test ? order.map(k => 'f:' + k) : order.filter(k => groups.get(k).length).slice(0, 1).map(k => 'f:' + k))]); }
    const interval = m => { const lv = maintLevels[m.id]; if (lv?.length) return ctx.planSummary(lv, m) || ''; return +m.service_interval_hours > 0 ? 'каждые ' + Number(m.service_interval_hours).toLocaleString('ru-RU') + ' мч' : ''; };
    const toCell = m => { const t = interval(m); return t ? esc(t) : treeTag('Интервал не задан', 'warning'); };
    const modelMenu = m => write ? menuHTML({ label: 'Действия · ' + m.model, items: menuItem('Изменить модель', `data-emedit="${esc(m.id)}"`) + menuItem('План ТО', `data-emplan="${esc(m.id)}"`) + menuItem('Удалить модель', `data-emdel="${esc(m.id)}"`) }) : '';
    const folderMenu = (k, rows) => {
      if (!folderWrite) return '';
      const real = k && !String(k).startsWith('text:');
      const items = menuItem('Добавить модель сюда', `data-em-folder-add="${esc(k)}"`) + (real ? menuItem(tree === 'family' ? 'Переименовать, интервал ТО' : 'Переименовать', `data-em-folder-rename="${esc(k)}"`) : '') + (real && !rows.length ? menuItem('Удалить пустую папку', `data-em-folder-del="${esc(k)}"`) : '');
      return menuHTML({ label: 'Действия с папкой · ' + name(k), items });
    };
    const folderNodes = order.map(k => {
      const rows = groups.get(k).sort((a, b) => String(a.model).localeCompare(String(b.model), 'ru'));
      const fleet = rows.reduce((n, m) => n + units(m.id), 0), fam = tree === 'family' ? families?.find(x => x.id === k) : null;
      const base = +fam?.service_interval_hours > 0 ? 'каждые ' + Number(fam.service_interval_hours).toLocaleString('ru-RU') + ' мч' : '';
      const missing = rows.filter(m => !interval(m)).length;
      return { key: 'f:' + k, title: name(k), sub: [counted(rows.length, ['модель', 'модели', 'моделей']), base ? 'базовый интервал ' + base.replace('каждые ', '') : '', k === '' ? 'выберите ' + KIND[tree].one : ''].filter(Boolean).join(' · '),
        cells: ['', '', missing && missing === rows.length ? treeTag('Интервал не задан', 'warning') : missing ? `<span class="dt-dim">не задан у ${missing}</span>` : base ? `<span class="dt-dim">${esc(base)}</span>` : '', `<b>${fleet}</b>`],
        menu: folderMenu(k, rows),
        children: rows.map(m => ({ key: 'm:' + m.id, title: m.model, attr: write ? `data-emedit="${esc(m.id)}"` : '', cells: [label(m, other) ? esc(label(m, other)) : '<span class="dt-dim">не указано</span>', +m.warranty_months > 0 ? esc(m.warranty_months + ' мес') : '<span class="dt-none">—</span>', toCell(m), units(m.id) ? String(units(m.id)) : '<span class="dt-dim">0</span>'], menu: modelMenu(m) })) };
    });
    const withInterval = list.filter(m => interval(m)).length, fleetAll = list.reduce((n, m) => n + units(m.id), 0);
    const nodes = folderNodes.length ? [{ key: 'all', root: true, title: 'Весь каталог', sub: counted(list.length, ['модель', 'модели', 'моделей']) + ' · ' + counted(folderNodes.length, tree === 'family' ? ['семейство', 'семейства', 'семейств'] : ['производитель', 'производителя', 'производителей']), cells: ['', '', `<span class="dt-dim">${list.length ? 'у ' + withInterval + ' из ' + list.length + ' задан' : ''}</span>`, `<b>${fleetAll}</b>`], children: folderNodes }] : [];
    const empty = models.length ? emptyHTML({ title: 'Модели не найдены', text: [quick !== 'all' ? 'Фильтр: «' + QUICK.find(x => x.key === quick)?.label + '»' : '', q ? 'поиск «' + q + '»' : ''].filter(Boolean).join(', '), actions: [{ label: 'Сбросить фильтры', attr: 'data-dp-reset' }] }) : emptyHTML({ title: 'Моделей пока нет', text: write ? 'Добавьте первую модель кнопкой «Модель».' : '' });
    folderKeys = order.map(k => 'f:' + k);
    box.innerHTML = treeHTML({ label: 'Каталог техники', nameLabel: (tree === 'family' ? 'Семейство' : 'Производитель') + ' / модель', columns: [{ label: other === 'family' ? 'Семейство' : 'Производитель' }, { label: 'Гарантия', cls: 'dt-c-nowrap' }, { label: 'ТО' }, { label: 'В парке, ед.', cls: 'dt-c-num' }], nodes, open: treeOpen, empty });
    const on = (attr, run) => box.querySelectorAll(`[${attr}]`).forEach(b => { b.onclick = () => run(b.getAttribute(attr), b); });
    on('data-emedit', id => edit(id));
    on('data-emplan', (id, b) => planEditor.open(ctx.models().find(m => m.id === id), b));
    on('data-emdel', id => remove(id));
    on('data-em-folder-add', k => addFor(k));
    on('data-em-folder-rename', k => renameFolder(tree, k));
    on('data-em-folder-del', k => removeFolder(tree, k));
    wireTree(box, { open: { has: k => treeOpen.has(k), add: k => treeOpen.add(k), delete: k => treeOpen.delete(k), clear: () => treeOpen.clear() }, keys: () => ['all', ...folderKeys], keep: () => ['all'], paint: render });
  }

  function bind() {
    if ($('emShowAdd')) $('emShowAdd').onclick = () => { reset(); openForm(); $('emFamily').focus(); };
    if ($('emSave')) $('emSave').onclick = save;
    if ($('emCancel')) $('emCancel').onclick = closeForm;
    if ($('emSearch')) $('emSearch').oninput = render;
    if ($('emFolderAdd')) $('emFolderAdd').onclick = () => createFolder(tree);
    // Окно закрыли крестиком или Esc — форма тоже закрыта.
    if ($('emOverlay') && typeof window !== 'undefined' && window.MutationObserver) new window.MutationObserver(() => { if (!$('emOverlay').classList.contains('on') && $('emForm').style.display !== 'none') { $('emForm').style.display = 'none'; afterSave = null; } })
      .observe($('emOverlay'), { attributes: true, attributeFilter: ['class'] });
    document.querySelectorAll('#emTree [data-em-tree]').forEach(b => b.onclick = () => {
      tree = b.dataset.emTree === 'maker' ? 'maker' : 'family';
      try { localStorage.setItem('dlight:em-tree', tree); } catch { /* только на этот раз */ }
      render();
    });
    for (const kind of ['family', 'maker']) {
      const sel = $(kind === 'family' ? 'emFamily' : 'emMaker');
      if (!sel) continue;
      sel.onchange = async () => {
        if (sel.value === '__new') {
          sel.value = '';
          const id = await createFolder(kind);
          fillSelect(kind, id || '');
        }
        if (kind === 'family') familyHint();
      };
    }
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
    planEditor,
    families: () => families || [],
    // Новая модель из окна техники: после сохранения окно техники её выбирает.
    createModel: onSaved => { reset(); afterSave = onSaved; openForm(); familyHint(); $('emFamily').focus(); },
    familyOf
  };
}
