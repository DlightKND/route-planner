// Tariff profiles administration UI backed by fin_tariffs_list / fin_tariff_save RPCs.
import { finEsc, finMoneyTable } from '../fin/format.js';
import { clearFinErrors, finOperationId, showFinError } from '../fin/errors.js';

export function createTariffProfilesAdmin(ctx) {
  let profEditId = null;
  let profEditRevision = null;
  const $ = ctx.$;
  const esc = ctx.esc || finEsc;

  function list() {
    return ctx.getProfiles() || [];
  }

  function cur() {
    return ctx.currency?.() || 'грн';
  }

  function resetForm() {
    profEditId = null;
    profEditRevision = null;
    clearFinErrors($('profOverlay'));
    if ($('tpFormTitle')) $('tpFormTitle').textContent = 'Новый тариф';
    if ($('tpfSave')) $('tpfSave').textContent = 'Добавить тариф';
    if ($('tpfCancel')) $('tpfCancel').style.display = '';
    ['tpfName', 'tpfPaidRate', 'tpfWarrRate', 'tpfDepotRate', 'tpfKmRate', 'tpfDayRate', 'tpfNightRate', 'tpfReq'].forEach(id => {
      const el = $(id);
      if (el) el.value = '';
    });
    if ($('tpfMaterialsAtCost')) $('tpfMaterialsAtCost').checked = false;
    if ($('tpfDefWarr')) $('tpfDefWarr').checked = false;
    if ($('tpfDefPaid')) $('tpfDefPaid').checked = false;
    if ($('tpfActive')) $('tpfActive').checked = true;
    if ($('tpfErr')) $('tpfErr').textContent = '';
  }

  function edit(id) {
    const p = list().find(x => x.id === id);
    if (!p) return;
    clearFinErrors($('profOverlay'));
    profEditId = p.id;
    profEditRevision = Number(p.revision ?? 1);
    $('tpFormTitle').textContent = 'Тариф: ' + (p.name || '');
    $('tpfSave').textContent = 'Сохранить';
    $('tpfCancel').style.display = '';
    const sv = (elId, v) => { if ($(elId)) $(elId).value = v == null ? '' : v; };
    sv('tpfName', p.name);
    sv('tpfPaidRate', p.work_rate_paid ?? p.work_paid?.rate);
    sv('tpfWarrRate', p.work_rate_warranty ?? p.work_warr?.rate);
    sv('tpfDepotRate', p.work_rate_depot ?? p.work_depot?.rate);
    sv('tpfKmRate', p.km_rate ?? p.road?.km_rate);
    sv('tpfDayRate', p.day_rate ?? p.road?.day_rate);
    sv('tpfNightRate', p.night_rate ?? p.road?.night_rate);
    sv('tpfReq', p.requisites || '');
    if ($('tpfMaterialsAtCost')) $('tpfMaterialsAtCost').checked = !!p.materials_at_cost;
    $('tpfDefWarr').checked = !!(p.default_for_warranty ?? p.def_warranty);
    $('tpfDefPaid').checked = !!(p.default_for_paid ?? p.def_paid);
    if ($('tpfActive')) $('tpfActive').checked = p.active !== false;
    $('profOverlay').classList.add('on');
    setTimeout(() => { try { $('tpfName').focus(); } catch (e) { console.warn('focus tpfName:', e); } }, 40);
  }

  async function save() {
    const overlay = $('profOverlay');
    clearFinErrors(overlay);
    const name = $('tpfName').value.trim();
    if (!name) {
      showFinError(overlay, {
        message: 'Укажите название тарифа.',
        details: JSON.stringify({ code: 'invalid_name', target: 'name' })
      }, '#tpfErr');
      return;
    }
    const readNum = (id, target) => {
      const raw = $(id)?.value?.trim() ?? '';
      const n = raw === '' ? 0 : Number(raw);
      if (!Number.isFinite(n) || n < 0) {
        showFinError(overlay, {
          message: 'Ставка не может быть отрицательной.',
          details: JSON.stringify({ code: 'invalid_rate', target })
        }, '#tpfErr');
        return null;
      }
      return n;
    };

    const work_rate_paid = readNum('tpfPaidRate', 'work_rate_paid');
    if (work_rate_paid === null) return;
    const work_rate_warranty = readNum('tpfWarrRate', 'work_rate_warranty');
    if (work_rate_warranty === null) return;
    const work_rate_depot = readNum('tpfDepotRate', 'work_rate_depot');
    if (work_rate_depot === null) return;
    const km_rate = readNum('tpfKmRate', 'km_rate');
    if (km_rate === null) return;
    const day_rate = readNum('tpfDayRate', 'day_rate');
    if (day_rate === null) return;
    const night_rate = readNum('tpfNightRate', 'night_rate');
    if (night_rate === null) return;

    const payload = {
      name,
      work_rate_paid,
      work_rate_warranty,
      work_rate_depot,
      km_rate,
      day_rate,
      night_rate,
      requisites: $('tpfReq')?.value?.trim() || '',
      materials_at_cost: !!$('tpfMaterialsAtCost')?.checked,
      default_for_warranty: !!$('tpfDefWarr')?.checked,
      default_for_paid: !!$('tpfDefPaid')?.checked,
      active: $('tpfActive') ? !!$('tpfActive').checked : true
    };

    $('tpfSave').disabled = true;
    try {
      const { data, error } = await ctx.db().rpc('fin_tariff_save', {
        p_operation_id: finOperationId('tariff'),
        p_id: profEditId,
        p_revision: profEditId ? profEditRevision : null,
        p_data: payload
      });
      if (error) {
        showFinError(overlay, error, '#tpfErr');
        return;
      }
      if (data?.view) ctx.setTariffsView?.(data.view);
      ctx.onMutated?.();
      render();
      resetForm();
      overlay.classList.remove('on');
      ctx.showToast?.('Профиль сохранён');
    } catch (err) {
      showFinError(overlay, err, '#tpfErr');
    } finally {
      $('tpfSave').disabled = false;
    }
  }

  async function toggleArchive(id) {
    const p = list().find(x => x.id === id);
    if (!p) return;
    const nextActive = p.active === false;
    const ok = await ctx.confirmDialog(
      nextActive ? 'Вернуть тариф в активный список?' : 'Перенести тариф в архив?',
      { danger: !nextActive, okText: nextActive ? 'Вернуть' : 'В архив' }
    );
    if (!ok) return;

    const { data, error } = await ctx.db().rpc('fin_tariff_save', {
      p_operation_id: finOperationId('tariff-arch'),
      p_id: p.id,
      p_revision: Number(p.revision ?? 1),
      p_data: {
        name: p.name,
        work_rate_paid: Number(p.work_rate_paid ?? 0),
        work_rate_warranty: Number(p.work_rate_warranty ?? 0),
        work_rate_depot: Number(p.work_rate_depot ?? 0),
        km_rate: Number(p.km_rate ?? 0),
        day_rate: Number(p.day_rate ?? 0),
        night_rate: Number(p.night_rate ?? 0),
        requisites: p.requisites || '',
        materials_at_cost: !!p.materials_at_cost,
        default_for_paid: nextActive ? !!p.default_for_paid : false,
        default_for_warranty: nextActive ? !!p.default_for_warranty : false,
        active: nextActive
      }
    });
    if (error) {
      ctx.notify(error.message, 'err');
      return;
    }
    if (data?.view) ctx.setTariffsView?.(data.view);
    ctx.onMutated?.();
    render();
    if (profEditId === id) resetForm();
  }

  function render() {
    const box = $('tpList');
    if (!box) return;
    const profiles = list();
    const currency = cur();
    if (!profiles.length) {
      box.innerHTML = '<div class="fin-card-sub">Профилей нет. Добавь первый — например «Производство» (флажок гарантии) и «Клиент» (флажок платного).</div>';
      return;
    }
    box.innerHTML = `<div class="fin-tariff-list">${profiles.map(p => {
      const defPaid = !!(p.default_for_paid ?? p.def_paid);
      const defWarr = !!(p.default_for_warranty ?? p.def_warranty);
      const paidRate = p.work_rate_paid ?? p.work_paid?.rate ?? 0;
      const warrRate = p.work_rate_warranty ?? p.work_warr?.rate ?? 0;
      const depotRate = p.work_rate_depot ?? p.work_depot?.rate ?? 0;
      const kmRate = p.km_rate ?? p.road?.km_rate ?? 0;
      const dayRate = p.day_rate ?? p.road?.day_rate ?? 0;
      const nightRate = p.night_rate ?? p.road?.night_rate ?? 0;
      const badges = [
        defWarr ? '<span class="fin-origin-badge is-manual">гарантия по умолч.</span>' : '',
        defPaid ? '<span class="fin-origin-badge is-default">платно по умолч.</span>' : '',
        p.materials_at_cost ? '<span class="fin-tag">материалы по себестоимости</span>' : '',
        p.active === false ? '<span class="fin-tag">в архиве</span>' : ''
      ].filter(Boolean).join('');

      return `<article class="fin-tariff-item${p.active === false ? ' is-inactive' : ''}" data-fin-tariff="${esc(p.id)}">
        <div class="fin-tariff-head">
          <h4 class="fin-tariff-title">${esc(p.name || '—')}</h4>
          <div class="fin-card-badges">${badges}</div>
        </div>
        <div class="fin-tariff-meta">
          <span>платно ${esc(finMoneyTable(paidRate, currency))}/ч</span>
          <span>гарантия ${esc(finMoneyTable(warrRate, currency))}/ч</span>
          ${Number(depotRate) > 0 ? `<span>депо ${esc(finMoneyTable(depotRate, currency))}/ч</span>` : ''}
          <span>км ${esc(finMoneyTable(kmRate, currency))}</span>
          <span>сутки ${esc(finMoneyTable(dayRate, currency))}</span>
          <span>ночь ${esc(finMoneyTable(nightRate, currency))}</span>
        </div>
        <div class="fin-actions">
          <button type="button" class="fin-btn fin-btn-secondary fin-btn-xs" data-pedit="${esc(p.id)}">Редактировать</button>
          <button type="button" class="fin-btn fin-btn-ghost fin-btn-xs" data-pdel="${esc(p.id)}">${p.active === false ? 'Вернуть' : 'В архив'}</button>
        </div>
      </article>`;
    }).join('')}</div>`;
    box.querySelectorAll('[data-pedit]').forEach(b => { b.onclick = () => edit(b.dataset.pedit); });
    box.querySelectorAll('[data-pdel]').forEach(b => { b.onclick = () => toggleArchive(b.dataset.pdel); });
  }

  function bind() {
    if ($('tpfSave')) $('tpfSave').onclick = save;
    if ($('tpfCancel')) $('tpfCancel').onclick = () => { resetForm(); $('profOverlay').classList.remove('on'); };
    if ($('profCreate')) {
      $('profCreate').onclick = () => {
        resetForm();
        $('profOverlay').classList.add('on');
        setTimeout(() => { try { $('tpfName').focus(); } catch (e) { console.warn('focus tpfName:', e); } }, 40);
      };
    }
  }

  return { bind, render, resetForm, edit, save, remove: toggleArchive };
}
