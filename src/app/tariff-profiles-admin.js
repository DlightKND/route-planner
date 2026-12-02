// Tariff profiles administration UI (settings -> tariffs).
// Extracted from src/app.js during Phase 5 Wave 2 modularization.

export function createTariffProfilesAdmin(ctx) {
  let profEditId = null;
  const $ = ctx.$;
  const esc = ctx.esc;

  function list() {
    return ctx.getProfiles() || [];
  }

  function resetForm() {
    profEditId = null;
    if ($('tpFormTitle')) $('tpFormTitle').textContent = 'Новый тариф';
    if ($('tpfSave')) $('tpfSave').textContent = 'Добавить тариф';
    if ($('tpfCancel')) $('tpfCancel').style.display = '';
    ['tpfName', 'tpfPaidRate', 'tpfWarrRate', 'tpfDepotRate', 'tpfKmRate', 'tpfDayRate', 'tpfNightRate', 'tpfReq'].forEach(id => {
      const el = $(id);
      if (el) el.value = '';
    });
    if ($('tpfDefWarr')) $('tpfDefWarr').checked = false;
    if ($('tpfDefPaid')) $('tpfDefPaid').checked = false;
    if ($('tpfErr')) $('tpfErr').textContent = '';
  }

  function edit(id) {
    const p = list().find(x => x.id === id);
    if (!p) return;
    profEditId = id;
    $('tpFormTitle').textContent = 'Тариф: ' + (p.name || '');
    $('tpfSave').textContent = 'Сохранить';
    $('tpfCancel').style.display = '';
    const wp = p.work_paid || {};
    const ww = p.work_warr || {};
    const wd = p.work_depot || {};
    const rd = p.road || {};
    const sv = (elId, v) => { $(elId).value = v == null ? '' : v; };
    sv('tpfName', p.name);
    sv('tpfPaidRate', wp.rate);
    sv('tpfWarrRate', ww.rate);
    sv('tpfDepotRate', wd.rate);
    sv('tpfKmRate', rd.km_rate);
    sv('tpfDayRate', rd.day_rate);
    sv('tpfNightRate', rd.night_rate);
    sv('tpfReq', p.requisites);
    $('tpfDefWarr').checked = !!p.def_warranty;
    $('tpfDefPaid').checked = !!p.def_paid;
    $('profOverlay').classList.add('on');
    setTimeout(() => { try { $('tpfName').focus(); } catch (e) { console.warn('focus tpfName:', e); } }, 40);
  }

  async function save() {
    const name = $('tpfName').value.trim();
    if (!name) {
      $('tpfErr').textContent = 'Укажи название.';
      return;
    }
    const num = id => { const v = parseFloat($(id).value); return isNaN(v) ? 0 : v; };
    const prof = {
      id: profEditId || ('tp' + Date.now().toString(36)),
      name,
      work_paid: { rate: num('tpfPaidRate') },
      work_warr: { rate: num('tpfWarrRate') },
      work_depot: { rate: num('tpfDepotRate') },
      road: { km_rate: num('tpfKmRate'), day_rate: num('tpfDayRate'), night_rate: num('tpfNightRate') },
      requisites: $('tpfReq').value.trim(),
      def_warranty: $('tpfDefWarr').checked,
      def_paid: $('tpfDefPaid').checked
    };
    const next = list().slice();
    if (prof.def_warranty) next.forEach(x => { if (x.id !== prof.id) x.def_warranty = false; });
    if (prof.def_paid) next.forEach(x => { if (x.id !== prof.id) x.def_paid = false; });
    const i = next.findIndex(x => x.id === prof.id);
    if (i >= 0) next[i] = prof;
    else next.push(prof);
    const { error } = await ctx.db().from('settings').update({ tariff_profiles: next }).eq('id', true);
    if (error) {
      $('tpfErr').textContent = error.message;
      return;
    }
    ctx.setProfiles(next);
    ctx.onMutated?.();
    render();
    resetForm();
    $('profOverlay').classList.remove('on');
    ctx.showToast('Профиль сохранён');
  }

  async function remove(id) {
    if (!await ctx.confirmDialog('Удалить профиль тарифа?', { danger: true, okText: 'Удалить' })) return;
    const next = list().filter(x => x.id !== id);
    const { error } = await ctx.db().from('settings').update({ tariff_profiles: next }).eq('id', true);
    if (error) {
      ctx.notify(error.message, 'err');
      return;
    }
    ctx.setProfiles(next);
    ctx.onMutated?.();
    render();
    if (profEditId === id) resetForm();
  }

  function render() {
    const box = $('tpList');
    if (!box) return;
    const profiles = list();
    if (!profiles.length) {
      box.innerHTML = '<div class="hint">Профилей нет. Добавь первый — например «Производство» (флажок гарантии) и «Клиент» (флажок платного).</div>';
      return;
    }
    box.innerHTML = profiles.map(p => {
      const wp = p.work_paid || {};
      const ww = p.work_warr || {};
      const rd = p.road || {};
      const badges = (p.def_warranty ? '<span class="pill warn">гарантия по умолч.</span>' : '')
        + (p.def_paid ? '<span class="pill good">платно по умолч.</span>' : '');
      return '<div class="card" style="padding: var(--sp-3);margin-top: var(--sp-3)"><h3 style="font-size: var(--fs-4)">' + esc(p.name || '—') + ' ' + badges + '</h3>'
        + '<div class="meta">платно ' + (+wp.rate || 0) + '/ч · гарантия ' + (+ww.rate || 0) + '/ч · км ' + (+rd.km_rate || 0) + ' · сутки ' + (+rd.day_rate || 0) + ' · ночь ' + (+rd.night_rate || 0) + '</div>'
        + '<div class="acts"><button class="btn sm" data-pedit="' + p.id + '">Редактировать</button><button class="btn sm ghost" data-pdel="' + p.id + '" title="Удалить">×</button></div></div>';
    }).join('');
    box.querySelectorAll('[data-pedit]').forEach(b => { b.onclick = () => edit(b.dataset.pedit); });
    box.querySelectorAll('[data-pdel]').forEach(b => { b.onclick = () => remove(b.dataset.pdel); });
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

  return { bind, render, resetForm, edit, save, remove };
}
