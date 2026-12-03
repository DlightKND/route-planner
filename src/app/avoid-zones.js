// Company-wide map avoid-zones (road closures / restricted areas) management.
// Extracted from src/app.js during Phase 5 Wave 2 modularization.

export function avoidActive(z, today) {
  return !z.until || z.until >= today;
}

export function createAvoidZones(ctx) {
  const $ = ctx.$;
  const esc = ctx.esc;

  function list() {
    return ctx.getZones() || [];
  }

  function active() {
    const today = ctx.todayISO();
    return list().filter(z => avoidActive(z, today));
  }

  function areaKm2() {
    return active().reduce((a, z) => a + Math.PI * Math.pow((z.r || 150) / 1000, 2), 0);
  }

  function polygons() {
    const zs = active();
    const turf = ctx.turf();
    if (!zs.length || !turf) return null;
    const coords = [];
    zs.forEach(z => {
      try {
        const c = turf.circle([z.lng, z.lat], (z.r || 150) / 1000, { units: 'kilometers', steps: 20 });
        if (c && c.geometry) coords.push(c.geometry.coordinates);
      } catch (e) {
        console.warn('avoidPolygons circle:', e);
      }
    });
    return coords.length ? { type: 'MultiPolygon', coordinates: coords } : null;
  }

  function hits(stops) {
    const zs = active();
    const turf = ctx.turf();
    if (!zs.length || !turf) return [];
    const out = [];
    stops.forEach(s => {
      zs.forEach(z => {
        try {
          if (turf.distance([z.lng, z.lat], [s.lng, s.lat], { units: 'kilometers' }) * 1000 <= (z.r || 150)) {
            out.push(s.name || 'точка');
          }
        } catch (e) {
          console.warn('avoidHits distance:', e);
        }
      });
    });
    return [...new Set(out)];
  }

  function renderMap() {
    const layer = ctx.avoidLayer();
    const L = ctx.leaflet();
    if (!layer || !L) return;
    layer.clearLayers();
    active().forEach((z, i) => {
      const circ = L.circle([z.lat, z.lng], {
        radius: z.r || 150,
        color: '#ef4444',
        fillColor: '#ef4444',
        fillOpacity: 0.12,
        weight: 2,
        dashArray: '5 5'
      });
      circ.bindPopup(
        '<strong>Объезд ' + (i + 1) + '</strong> <span style="color:var(--ink-dim)">· ' + (z.r || 150) + ' м</span>'
        + '<br><span style="color:var(--ink-faint);font-size:12px">радиус меняется в панели «Маршрут»</span>'
      );
      layer.addLayer(circ);
    });
  }

  async function save() {
    try {
      const { error } = await ctx.db().from('settings').update({ avoid_zones: list() }).eq('id', true);
      if (error) ctx.notify('Не удалось сохранить объезды: ' + error.message, 'err');
    } catch (e) {
      console.warn('saveAvoidZones:', e);
      ctx.notify('Не удалось сохранить объезды', 'err');
    }
  }

  function toggle(on) {
    ctx.setAvoidMode(on);
    const h = $('avoidHint');
    if (h) h.style.display = on ? 'block' : 'none';
    const b = $('avoidAdd');
    if (b) {
      b.classList.toggle('active', on);
      b.textContent = on ? 'Отмена' : '+ Отметить на карте';
    }
    if (on) ctx.onEnableAvoidMode();
    const map = ctx.map();
    if (map) map.getContainer().style.cursor = on ? 'crosshair' : '';
  }

  function add(ll) {
    if (!ctx.canWrite()) return;
    const next = list().slice();
    next.push({
      id: 'az' + Date.now().toString(36),
      lat: ll.lat,
      lng: ll.lng,
      r: 150,
      by: ctx.personShort(ctx.userId()) || null,
      at: ctx.todayISO(),
      until: null
    });
    ctx.setZones(next);
    save();
    renderMap();
    renderList();
    toggle(false);
    if (areaKm2() > 180) {
      ctx.notify('Объездов много (суммарно ~' + areaKm2().toFixed(0) + ' км²). Сервер ORS может отклонить запрос — уменьши радиусы.', 'warn');
    } else {
      ctx.showToast('Объезд добавлен');
    }
  }

  function resize(id, delta) {
    if (!ctx.canWrite()) return;
    const z = list().find(x => x.id === id);
    if (!z) return;
    z.r = Math.max(50, Math.min(3000, (z.r || 150) + delta));
    save();
    renderMap();
    renderList();
  }

  function remove(id) {
    if (!ctx.canWrite()) return;
    ctx.setZones(list().filter(x => x.id !== id));
    save();
    renderMap();
    renderList();
    ctx.map()?.closePopup();
  }

  function renderList() {
    const box = $('avoidList');
    const zones = list();
    const n = zones.length;
    const activeCount = active().length;
    const cnt = $('avoidN');
    if (cnt) cnt.textContent = activeCount ? String(activeCount) : '';
    const chip = $('chipAvoid');
    if (chip) chip.classList.toggle('has', n > 0);
    if (!box) return;
    if (!n) {
      box.innerHTML = '<div class="hint" style="margin:0">Объездов нет. Маршрут пойдёт как проложит роутер. Отмеченный объезд действует для всех маршрутов компании.</div>';
      return;
    }
    const today = ctx.todayISO();
    box.innerHTML = '<p class="hint avoid-scope">Объезды действуют для всех маршрутов компании.</p>' + zones.map((z, i) => {
      const on = avoidActive(z, today);
      const who = [z.by, z.at ? ctx.shortDate(z.at) : ''].filter(Boolean).join(' · ');
      return '<div class="avrow' + (on ? '' : ' expired') + '" data-az="' + esc(z.id) + '">'
        + '<span class="nm">Объезд ' + (i + 1) + (on ? '' : ' · истёк') + (who ? '<small>' + esc(who) + '</small>' : '') + '</span>'
        + '<span class="r">' + (z.r || 150) + ' м</span>'
        + '<span class="avstep"><button type="button" data-azr="' + esc(z.id) + '" data-d="-50" aria-label="Уменьшить радиус">−</button>'
        + '<button type="button" data-azr="' + esc(z.id) + '" data-d="50" aria-label="Увеличить радиус">+</button></span>'
        + '<label class="avuntil">до <input type="date" data-azu="' + esc(z.id) + '" value="' + esc(z.until || '') + '" aria-label="Объезд ' + (i + 1) + ' действует до"></label>'
        + '<button type="button" class="avx" data-azd="' + esc(z.id) + '" title="Убрать" aria-label="Убрать объезд ' + (i + 1) + '">×</button></div>';
    }).join('');
    const area = areaKm2();
    if (area > 180) {
      box.innerHTML += '<div class="err">Суммарная площадь ~' + area.toFixed(0) + ' км². Сервер маршрутов может отклонить запрос — уменьши радиусы.</div>';
    }
    box.querySelectorAll('[data-azr]').forEach(b => { b.onclick = () => resize(b.dataset.azr, +b.dataset.d); });
    box.querySelectorAll('[data-azd]').forEach(b => { b.onclick = () => remove(b.dataset.azd); });
    box.querySelectorAll('[data-azu]').forEach(el => {
      el.onchange = () => {
        if (!ctx.canWrite()) return;
        const z = list().find(x => x.id === el.dataset.azu);
        if (!z) return;
        z.until = el.value || null;
        save();
        renderMap();
        renderList();
      };
    });
    box.querySelectorAll('[data-az]').forEach(r => {
      r.onclick = e => {
        if (e.target.closest('button,input,label')) return;
        const z = list().find(x => x.id === r.dataset.az);
        if (!z) return;
        const map = ctx.map();
        if (map) map.setView([z.lat, z.lng], Math.max(map.getZoom(), 14));
      };
    });
  }

  function bind() {
    if ($('avoidAdd')) $('avoidAdd').onclick = () => toggle(!ctx.getAvoidMode());
  }

  return {
    bind,
    active,
    areaKm2,
    polygons,
    hits,
    renderMap,
    renderList,
    toggle,
    add,
    resize,
    remove
  };
}
