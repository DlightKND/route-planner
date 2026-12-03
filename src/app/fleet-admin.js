// Vehicle fleet administration UI (settings -> fleet) & trip vehicle hint.
// Extracted from src/app.js during Phase 5 modularization.

export function createFleetAdmin(ctx) {
  let vhEditId = null;

  const $ = ctx.$;
  const esc = ctx.esc;

  async function load() {
    try {
      const { data, error } = await ctx.db().from('vehicles').select('*').order('name');
      if (error) throw error;
      ctx.setVehicles(data || []);
      render();
    } catch (e) {
      ctx.loadFail('список машин', e);
    }
  }

  function render() {
    const box = $('vehList');
    if (!box) return;
    const vehicles = ctx.vehicles();
    box.classList.add('workspace-fleet-table');
    box.innerHTML = vehicles.length
      ? '<div class="workspace-fleet-heading"><span>Автомобиль</span><span>Номер</span><span>GPS</span><span>Одометр</span><span></span></div>'
      : '<div class="hint">Машин нет. Добавь ниже.</div>';
    vehicles.forEach(v => {
      const d = document.createElement('div');
      d.className = 'pt workspace-fleet-row';
      d.innerHTML = '<div class="nm">' + esc(v.name) + '</div><div>' + esc(v.plate || 'Без номера') + '</div><div class="hint">'
        + (v.wialon_id ? 'GPS настроен' : 'Без датчика') + '</div><div class="workspace-fleet-km">'
        + Math.round(+v.odometer || 0).toLocaleString('ru-RU') + ' км</div>'
        + '<div class="acts"><button class="btn sm" data-vhedit="' + v.id + '">Изменить</button><button class="btn sm ghost" data-vhdel="' + v.id + '" aria-label="Удалить автомобиль">×</button></div>';
      box.appendChild(d);
    });
    box.querySelectorAll('[data-vhedit]').forEach(b => { b.onclick = () => edit(b.dataset.vhedit); });
    box.querySelectorAll('[data-vhdel]').forEach(b => { b.onclick = () => remove(b.dataset.vhdel); });
  }

  function reset() {
    vhEditId = null;
    $('vhCancel').style.display = 'none';
    $('vhAdd').textContent = 'Добавить машину';
    $('vhName').value = '';
    $('vhPlate').value = '';
    $('vhWialon').value = '';
    $('vhOdometer').value = '';
    $('vhErr').textContent = '';
  }

  function edit(id) {
    const v = ctx.vehicles().find(x => x.id == id);
    if (!v) return;
    vhEditId = id;
    $('vhName').value = v.name;
    $('vhPlate').value = v.plate || '';
    $('vhWialon').value = v.wialon_id || '';
    $('vhOdometer').value = v.odometer == null ? '' : v.odometer;
    $('vhAdd').textContent = 'Сохранить';
    $('vhCancel').style.display = '';
  }

  async function save() {
    const name = $('vhName').value.trim();
    if (!name) {
      $('vhErr').textContent = 'Введи название.';
      return;
    }
    const odo = Math.max(0, +$('vhOdometer').value || 0);
    const rec = { name, plate: $('vhPlate').value.trim(), wialon_id: $('vhWialon').value.trim() || null };
    let error;
    if (vhEditId) {
      ({ error } = await ctx.db().from('vehicles').update(rec).eq('id', vhEditId));
      if (!error) {
        const r = await ctx.db().rpc('vehicle_odometer_set', { p_vehicle: vhEditId, p_value: odo, p_note: 'Настройки автопарка' });
        error = r.error;
      }
    } else {
      rec.odometer = odo;
      ({ error } = await ctx.db().from('vehicles').insert(rec));
    }
    if (error) {
      $('vhErr').textContent = error.message;
      return;
    }
    reset();
    await load();
    ctx.showToast('Автопарк обновлён');
  }

  async function remove(id) {
    if (!await ctx.confirmDialog('Удалить машину?', { danger: true, okText: 'Удалить' })) return;
    const { error } = await ctx.db().from('vehicles').delete().eq('id', id);
    if (error) {
      ctx.notify(error.message, 'err');
      return;
    }
    await load();
  }

  function updateInfo() {
    const el = $('tpVehInfo');
    if (!el) return;
    const v = ctx.vehicles().find(x => x.id == $('tpVeh').value);
    el.textContent = v
      ? (v.wialon_id ? 'С датчиком — трек и факт-пробег считаются по нему.' : 'Без датчика — факт-пробег вводится вручную.')
      : '';
  }

  function bind() {
    if ($('vhAdd')) $('vhAdd').onclick = save;
    if ($('vhCancel')) $('vhCancel').onclick = reset;
  }

  return { bind, load, render, reset, edit, remove, updateInfo };
}
