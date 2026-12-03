// Depot base picker & new depot geocoding/creation modal.
// Extracted from src/app.js during Phase 5 Wave 3 modularization.

export function createBasePicker(ctx) {
  let baseMode = 'start';
  let baseAfter = null;
  let baseNewHits = [];

  const $ = ctx.$;
  const esc = ctx.esc;

  function resetNew() {
    baseNewHits = [];
    $('baseNewPick').hidden = true;
    $('baseNewList').innerHTML = '';
    $('baseNewSave').hidden = true;
  }

  function choose(p) {
    const o = { name: p.name, lat: p.lat, lng: p.lng, placeId: p.id, description: p.description || '' };
    if (baseMode === 'start') {
      ctx.setStart(o);
    } else {
      ctx.pushPlaceStop(Object.assign({ type: 'place' }, o));
    }
    $('baseOverlay').classList.remove('on');
    ctx.renderRoutePanel();
    ctx.resetBuilt();
    const after = baseAfter;
    baseAfter = null;
    if (typeof after === 'function') after(true);
  }

  function renderList() {
    const box = $('baseList');
    const places = ctx.places();
    const vehicles = ctx.vehicles();
    box.innerHTML = places.length ? '' : '<div class="hint">Депо пока нет. Создай новое ниже.</div>';
    places.forEach(p => {
      const d = document.createElement('div');
      d.className = 'pt';
      const cars = ctx.depotCars(p.id).filter(x => x.depot_state === 'inside');
      const names = cars.map(r => {
        const v = vehicles.find(x => x.id === r.vehicle_id);
        return v ? (v.name + (v.plate ? ' · ' + v.plate : '')) : 'Машина';
      });
      d.innerHTML = '<div style="display:flex;gap: var(--sp-3);align-items:center"><span class="grow" style="cursor:pointer" data-bpick="' + p.id + '"><b>' + esc(p.name) + '</b>'
        + (p.description ? '<div class="hint" style="margin: 0">' + esc(p.description) + '</div>' : '')
        + '<div class="hint" style="margin: var(--sp-1) 0 0">' + cars.length + ' ' + ctx.plural(cars.length, 'машина', 'машины', 'машин')
        + (names.length ? ' · ' + esc(names.join(', ')) : '') + '</div></span><button class="btn sm ghost" data-bedit="' + p.id + '">Редактировать</button></div>';
      box.appendChild(d);
    });
    box.querySelectorAll('[data-bpick]').forEach(el => {
      el.onclick = () => {
        const p = ctx.places().find(x => x.id == el.dataset.bpick);
        if (p) choose(p);
      };
    });
    box.querySelectorAll('[data-bedit]').forEach(b => {
      b.onclick = async () => {
        const p = ctx.places().find(x => x.id == b.dataset.bedit);
        if (!p) return;
        const r = await ctx.promptDialog('Депо', [
          { key: 'name', label: 'Название', value: p.name },
          { key: 'desc', label: 'Описание', value: p.description || '', type: 'textarea' }
        ]);
        if (!r) return;
        const { error } = await ctx.db().from('clients')
          .update({ name: ((r.name || '').trim() || p.name), description: (r.desc || '').trim() })
          .eq('id', p.id);
        if (error) {
          ctx.notify(error.message, 'err');
          return;
        }
        await ctx.loadAll();
        renderList();
      };
    });
  }

  function open(mode, after) {
    baseMode = mode;
    baseAfter = after || null;
    $('baseTitle').textContent = mode === 'start' ? 'Старт — депо' : 'Финиш — депо';
    $('baseSub').textContent = mode === 'start'
      ? 'Выбери депо старта или создай новое. «Не нужно» — стартом станет первая точка маршрута.'
      : 'Выбери депо для финиша или откажись.';
    renderList();
    $('baseNew').value = '';
    $('baseNewRes').innerHTML = '';
    $('baseOverlay').classList.add('on');
  }

  function bind() {
    if ($('baseSkip')) {
      $('baseSkip').onclick = () => {
        if (baseMode === 'end') ctx.setEndDeclined(true);
        $('baseOverlay').classList.remove('on');
        const after = baseAfter;
        baseAfter = null;
        if (typeof after === 'function') after(false);
      };
    }
    if ($('baseNew')) {
      $('baseNew').addEventListener('input', resetNew);
      $('baseNew').addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          $('baseNewAdd').click();
        }
      });
    }
    if ($('baseNewAdd')) {
      $('baseNewAdd').onclick = async () => {
        const q = $('baseNew').value.trim();
        resetNew();
        if (!q) {
          $('baseNewRes').innerHTML = '<div class="hint">Укажи адрес для поиска координат.</div>';
          return;
        }
        $('baseNewAdd').disabled = true;
        $('baseNewRes').innerHTML = '<div class="hint">Ищу…</div>';
        try {
          const data = await ctx.geoSearch(q, 5);
          if (!data.length) {
            $('baseNewRes').innerHTML = '<div class="hint">Адрес не найден. Уточните город или улицу.</div>';
            return;
          }
          $('baseNewRes').innerHTML = '';
          baseNewHits = data.map(it => ({ name: it.display_name, lat: +it.lat, lng: +it.lon }));
          const first = baseNewHits[0];
          $('baseNewList').innerHTML = baseNewHits.map((h, i) => {
            const km = i ? ctx.haversineKm(first, h) : 0;
            return '<label class="base-pick-row"><input type="radio" name="baseNewHit" value="' + i + '"' + (i ? '' : ' checked') + '><span>'
              + esc(h.name) + (i && km >= 1 ? '<small>' + Math.round(km) + ' км от первого</small>' : '') + '</span></label>';
          }).join('');
          $('baseNewPick').hidden = false;
          $('baseNewSave').hidden = false;
          if (!$('baseNewName').value.trim()) $('baseNewName').placeholder = 'название: ' + first.name.split(',')[0];
        } catch (e) {
          $('baseNewRes').innerHTML = '<div class="err">Ошибка: ' + esc(e.message || e) + '</div>';
        } finally {
          $('baseNewAdd').disabled = false;
        }
      };
    }
    if ($('baseNewSave')) {
      $('baseNewSave').onclick = async () => {
        const pick = document.querySelector('input[name="baseNewHit"]:checked');
        const it = baseNewHits[+(pick?.value ?? -1)];
        if (!it) return;
        const nm = $('baseNewName').value.trim() || it.name.split(',')[0];
        const ds = $('baseNewDesc').value.trim();
        $('baseNewSave').disabled = true;
        try {
          const ins = await ctx.db().from('clients')
            .insert({ name: nm, description: ds, lat: it.lat, lng: it.lng, address: it.name, is_base: true, color: '#27d3c4' })
            .select().single();
          if (ins.error) {
            $('baseNewRes').innerHTML = '<div class="err">' + esc(ins.error.message) + '</div>';
            return;
          }
          $('baseNew').value = '';
          $('baseNewName').value = '';
          $('baseNewDesc').value = '';
          resetNew();
          await ctx.loadAll();
          choose(ins.data);
        } finally {
          $('baseNewSave').disabled = false;
        }
      };
    }
  }

  return { bind, open, renderList, choose };
}
