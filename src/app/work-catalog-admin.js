// Work catalog administration UI backed by fin_catalog_list / fin_catalog_save RPCs.
import { finDecimal, finInt } from '../fin/format.js';
import { clearFinErrors, finOperationId, showFinError } from '../fin/errors.js';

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
  let cwEditRevision = null;
  let cwScope = 'all';
  let cwModelSel = new Set();
  let catalogLoaded = false;

  const $ = ctx.$;
  const esc = ctx.esc;

  async function load() {
    if(ctx.role()==='logist'){
      ctx.setCatalog([]);
      catalogError=null;
      catalogLoaded=true;
      return;
    }
    try {
      const { data, error } = await ctx.db().rpc('fin_catalog_list', { p_include_inactive: true });
      if (error) throw error;
      ctx.setCatalog(data?.items || []);
      catalogLoaded = true;
      catalogError = null;
    } catch (e) {
      catalogError = e;
    }
  }

  function updateNormPreview() {
    const out = $('cwNormPreview');
    if (!out) return;
    const labor = Number(String($('cwLaborHours')?.value || '').replace(',', '.'));
    const crew = parseInt($('cwCrewSize')?.value || '1', 10);
    if (Number.isFinite(labor) && labor > 0 && Number.isInteger(crew) && crew >= 1) {
      out.value = finDecimal(Math.round((labor / crew) * 1000) / 1000, 3) + ' н/ч';
    } else {
      out.value = '—';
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
      box.innerHTML = '<div class="hint">Сначала заведите модели в каталоге техники.</div>';
      return;
    }
    const tree = {};
    eqModels.forEach(m => {
      const mn = m.kind || 'Без семейства';
      const kn = m.manufacturer || 'Без производителя';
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

  // Применимость «по семействам»: выбор из папок каталога техники, не текст.
  // Название, которого среди семейств нет (старые данные), видно и снимается.
  let cwKindSel = new Set();
  const familyNames = () => (ctx.families?.() || []).map(f => f.name);
  const knownKind = k => familyNames().some(n => n.toLowerCase() === String(k).trim().toLowerCase());
  function renderKinds() {
    const box = $('cwKindsList');
    if (!box) return;
    const names = [...new Set([...familyNames(), ...cwKindSel])];
    if (!names.length) { box.innerHTML = '<div class="hint">Сначала заведите семейства в каталоге техники.</div>'; return; }
    box.innerHTML = names.sort((a, b) => Number(knownKind(a)) - Number(knownKind(b)) || a.localeCompare(b, 'ru')).map(n =>
      '<label class="cw-kind"><input type="checkbox" data-cwk="' + esc(n) + '"' + (cwKindSel.has(n) ? ' checked' : '') + '><span>' + esc(n) + '</span>'
      + (knownKind(n) ? '' : '<small class="cw-kind-gap">нет такого семейства — к технике не применяется</small>') + '</label>').join('');
    box.querySelectorAll('[data-cwk]').forEach(c => { c.onchange = () => { if (c.checked) cwKindSel.add(c.dataset.cwk); else cwKindSel.delete(c.dataset.cwk); }; });
  }

  function setScope(s) {
    cwScope = s;
    document.querySelectorAll('#cwScope [data-cs]').forEach(b => b.classList.toggle('on', b.dataset.cs === s));
    if ($('cwKindsBox')) $('cwKindsBox').style.display = s === 'kinds' ? '' : 'none';
    if ($('cwModelsBox')) $('cwModelsBox').style.display = s === 'models' ? '' : 'none';
    if (s === 'models') renderModelsTree();
    if (s === 'kinds') renderKinds();
  }

  async function render() {
    if (!catalogLoaded && !ctx.catalog().length) await load();
    if (!ctx.models().length) await ctx.loadModels();
    const q = ($('catSearch')?.value || '').trim().toLowerCase();
    const fil = $('catFilter')?.value || '';
    const box = $('catList');
    if (!box) return;
    if (catalogError) {
      ctx.listLoadError(box, catalogError, async () => { await load(); await render(); });
      return;
    }
    const catalog = ctx.catalog();
    const applicability = w => w.model_ids?.length
      ? (workModelNames(w).length ? workModelNames(w) : ['Модель недоступна'])
      : w.applicable_kinds?.length ? w.applicable_kinds : ['Все модели'];
    const isMaint = w => !!(w.is_service ?? w.is_maintenance);
    const laborOf = w => Number(w.labor_hours ?? w.norm_hours ?? 0);
    const crewOf = w => Number(w.crew_size || 1);
    const normOf = w => Number(w.norm_hours ?? (crewOf(w) > 0 ? laborOf(w) / crewOf(w) : 0));

    const rows = catalog.filter(w =>
      (!q || (w.name + ' ' + applicability(w).join(' ')).toLowerCase().includes(q))
      && (!fil || (fil === 'warranty' && w.warranty_eligible) || (fil === 'paid' && !w.warranty_eligible) || (fil === 'maint' && isMaint(w)))
    );

    const write = ctx.role() === 'admin';
    ctx.renderCatalogTable(box, {
      label: 'Каталог работ',
      stackRows: true,
      scope: ctx.role(),
      rows,
      rowClass: 'emrow',
      rowLabel: w => w.name,
      empty: catalog.length ? 'По запросу ничего не найдено.' : 'Каталог работ пуст. Добавьте нормированную работу.',
      columns: [
        {
          key: 'name',
          label: 'Работа',
          value: w => w.name,
          render: w => (write ? '<button type="button" class="catalog-record-link" data-cwedit="' + esc(w.id) + '">' + esc(w.name) + '</button>' : '<b>' + esc(w.name) + '</b>')
            + (w.active === false ? ' <small>в архиве</small>' : '')
        },
        {
          key: 'labor_hours',
          label: 'Объём, чел·ч',
          type: 'number',
          value: laborOf,
          render: w => esc(finDecimal(laborOf(w), 3))
        },
        {
          key: 'crew_size',
          label: 'По регламенту, чел.',
          type: 'number',
          value: crewOf,
          render: w => esc(finInt(crewOf(w)))
        },
        {
          key: 'norm_hours',
          label: 'Длительность, н/ч',
          type: 'number',
          value: normOf,
          render: w => esc(finDecimal(normOf(w), 3))
        },
        {
          key: 'applicability',
          label: 'Применимость',
          value: applicability,
          render: w => esc(applicability(w).join(', ')) + (!w.model_ids?.length && (w.applicable_kinds || []).some(k => !knownKind(k)) ? '<small class="ref-sub fleet-gap">нет такого семейства — к технике не применяется</small>' : '')
        },
        {
          key: 'type',
          label: 'Тип работ',
          value: w => [w.warranty_eligible ? 'Гарантийная' : 'Платная', ...(isMaint(w) ? ['ТО / сервис'] : [])],
          render: w => esc((w.warranty_eligible ? 'Гарантийная' : 'Платная') + (isMaint(w) ? ' · ТО / сервис' : ''))
        }
      ],
      actions: write ? [
        { attribute: 'data-cwedit', label: 'Редактировать', run: open },
        { attribute: 'data-cwdel', label: 'Архив / вернуть', danger: true, run: toggleArchive }
      ] : []
    });
  }

  function open(id) {
    cwEditId = id || null;
    const w = id ? ctx.catalog().find(x => x.id == id) : null;
    cwEditRevision = w ? Number(w.revision ?? 1) : null;
    clearFinErrors($('catOverlay'));
    $('catFormTitle').textContent = id ? 'Правка работы' : 'Новая работа';
    $('cwName').value = w ? w.name : '';
    $('cwLaborHours').value = w ? (w.labor_hours ?? w.norm_hours ?? '') : '';
    $('cwCrewSize').value = w ? (w.crew_size || 1) : 1;
    $('cwWarranty').checked = w ? !!w.warranty_eligible : true;
    $('cwMaint').checked = w ? !!(w.is_service ?? w.is_maintenance) : false;
    if ($('cwActive')) $('cwActive').checked = w ? (w.active !== false) : true;
    cwKindSel = new Set(w && w.applicable_kinds ? w.applicable_kinds : []);
    $('cwMaterials').value = w ? fmtMaterials(w.materials) : '';
    $('cwProc').value = w ? w.procedure || '' : '';
    $('cwManuals').value = w ? fmtManuals(w.manuals) : '';
    $('cwErr').textContent = '';
    cwModelSel = new Set((w && w.model_ids) ? w.model_ids : []);
    setScope((w && w.model_ids && w.model_ids.length) ? 'models' : ((w && w.applicable_kinds && w.applicable_kinds.length) ? 'kinds' : 'all'));
    updateNormPreview();
    $('catOverlay').classList.add('on');
  }

  async function save() {
    clearFinErrors($('catOverlay'));
    const name = $('cwName').value.trim();
    if (!name) {
      showFinError($('catOverlay'), {
        message: 'Укажите название работы.',
        details: JSON.stringify({ code: 'invalid_name', target: 'name' })
      }, '#cwErr');
      return;
    }
    const laborHours = Number(String($('cwLaborHours').value || '').replace(',', '.'));
    if (!Number.isFinite(laborHours) || laborHours <= 0) {
      showFinError($('catOverlay'), {
        message: 'Укажите трудоёмкость в человеко-часах больше 0.',
        details: JSON.stringify({ code: 'invalid_labor_hours', target: 'labor_hours' })
      }, '#cwErr');
      return;
    }
    const crewSize = parseInt($('cwCrewSize').value || '1', 10);
    if (!Number.isInteger(crewSize) || crewSize < 1) {
      showFinError($('catOverlay'), {
        message: 'Регламент исполнителей должен быть целым числом не меньше 1.',
        details: JSON.stringify({ code: 'invalid_crew_size', target: 'crew_size' })
      }, '#cwErr');
      return;
    }

    if (cwScope === 'kinds' && !cwKindSel.size) {
      showFinError($('catOverlay'), { message: 'Выберите хотя бы одно семейство техники.', details: JSON.stringify({ code: 'invalid_kinds', target: 'applicable_kinds' }) }, '#cwErr');
      return;
    }
    const rec = {
      name,
      labor_hours: laborHours,
      crew_size: crewSize,
      warranty_eligible: $('cwWarranty').checked,
      is_service: $('cwMaint').checked,
      active: $('cwActive') ? $('cwActive').checked : true,
      applicable_kinds: cwScope === 'kinds' ? [...cwKindSel] : [],
      model_ids: cwScope === 'models' ? [...cwModelSel] : [],
      materials: parseMaterials($('cwMaterials').value),
      procedure: $('cwProc').value.trim(),
      manuals: parseManuals($('cwManuals').value)
    };

    $('cwSave').disabled = true;
    try {
      const { data, error } = await ctx.db().rpc('fin_catalog_save', {
        p_operation_id: finOperationId('cat'),
        p_id: cwEditId,
        p_revision: cwEditId ? cwEditRevision : null,
        p_data: rec
      });
      if (error) {
        showFinError($('catOverlay'), error, '#cwErr');
        return;
      }
      $('catOverlay').classList.remove('on');
      if (Array.isArray(data?.list)) ctx.setCatalog(data.list);
      else await load();
      ctx.onMutated?.();
      await render();
    } catch (err) {
      showFinError($('catOverlay'), err, '#cwErr');
    } finally {
      $('cwSave').disabled = false;
    }
  }

  async function toggleArchive(id) {
    const w = ctx.catalog().find(x => x.id === id);
    if (!w) return;
    const nextActive = w.active === false;
    const ok = await ctx.confirmDialog(
      nextActive ? 'Вернуть работу в активный каталог?' : 'Перенести работу в архив? В прошлых сметах она сохранится.',
      { danger: !nextActive, okText: nextActive ? 'Вернуть' : 'В архив' }
    );
    if (!ok) return;

    const { data, error } = await ctx.db().rpc('fin_catalog_save', {
      p_operation_id: finOperationId('cat-arch'),
      p_id: w.id,
      p_revision: Number(w.revision ?? 1),
      p_data: {
        name: w.name,
        labor_hours: Number(w.labor_hours ?? w.norm_hours ?? 1),
        crew_size: Number(w.crew_size || 1),
        warranty_eligible: !!w.warranty_eligible,
        is_service: !!(w.is_service ?? w.is_maintenance),
        applicable_kinds: w.applicable_kinds || [],
        model_ids: w.model_ids || [],
        materials: w.materials || [],
        procedure: w.procedure || '',
        manuals: w.manuals || [],
        active: nextActive
      }
    });
    if (error) {
      ctx.notify('Ошибка: ' + error.message, 'err');
      return;
    }
    if (Array.isArray(data?.list)) ctx.setCatalog(data.list);
    else await load();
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
    if ($('cwLaborHours')) $('cwLaborHours').addEventListener('input', updateNormPreview);
    if ($('cwCrewSize')) $('cwCrewSize').addEventListener('input', updateNormPreview);
  }

  return { bind, load, render, open, remove: toggleArchive };
}
