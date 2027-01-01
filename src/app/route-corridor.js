// Route corridor (distance buffer / time isochrone) and nearby-work discovery panel.
// Extracted from src/app.js during Phase 5 Wave 3 modularization.
import {orderCode} from '../entity-codes.js';

export function createRouteCorridor(ctx) {
  const $ = ctx.$;
  const esc = ctx.esc;

  function applyCorridor(polys) {
    const bufferLayer = ctx.bufferLayer();
    const L = ctx.leaflet();
    const turf = ctx.turf();
    const accent = ctx.themeAccent();
    bufferLayer.clearLayers();
    $('rCorridor').innerHTML = '';
    if (!polys || !polys.length) return;
    polys.forEach(p => {
      try {
        L.geoJSON(p, { style: { color: accent, weight: 1.5, fillColor: accent, fillOpacity: 0.08, dashArray: '4 6' } }).addTo(bufferLayer);
      } catch (e) {
        console.warn('applyCorridor geoJSON:', e);
      }
    });
    const inside = (lng, lat) => polys.some(p => {
      try { return turf.booleanPointInPolygon(turf.point([lng, lat]), p); } catch (e) { return false; }
    });
    const clients = ctx.clients();
    const eqByClient = ctx.eqByClient();
    const inClients = clients.filter(c => !ctx.routeHasClient(c.id) && inside(c.lng, c.lat));
    const inEquip = [];
    clients.forEach(c => (eqByClient[c.id] || []).forEach(e => {
      if (e.lat != null && e.lng != null && inside(e.lng, e.lat)) {
        inEquip.push({ c, e });
        L.polyline([[c.lat, c.lng], [e.lat, e.lng]], { color: accent, weight: 2, opacity: 0.7, dashArray: '2 4' }).addTo(bufferLayer);
        L.circleMarker([e.lat, e.lng], { radius: 5, color: ctx.ringColor(), fillColor: accent, fillOpacity: 0.75, weight: 2 }).addTo(bufferLayer);
      }
    }));
    const box = $('rCorridor');
    if (!inClients.length && !inEquip.length) {
      box.innerHTML = '<div class="hint">В коридоре нет новых объектов.</div>';
      return;
    }
    box.innerHTML = '';
    if (inClients.length) {
      const hd = document.createElement('div');
      hd.className = 'hint';
      hd.style.margin = '0 0 4px';
      hd.innerHTML = 'Объекты (' + inClients.length + ') · <a id="rAddAllC" style="color:var(--cyan);cursor:pointer">добавить всех</a>';
      box.appendChild(hd);
      inClients.slice(0, 40).forEach(c => {
        const d = document.createElement('div');
        d.className = 'pt';
        d.innerHTML = '<div class="nm"><span class="dot" style="background:' + esc(c.color || '#9aa1ad') + '"></span>' + esc(c.name) + '</div><div class="acts"><button class="btn sm" data-radd="' + c.id + '">+ в маршрут</button></div>';
        box.appendChild(d);
      });
    }
    if (inEquip.length) {
      const hd = document.createElement('div');
      hd.className = 'hint';
      hd.style.margin = '8px 0 4px';
      hd.textContent = 'Техника в коридоре (' + inEquip.length + ')';
      box.appendChild(hd);
      inEquip.slice(0, 40).forEach(o => {
        const d = document.createElement('div');
        d.className = 'pt';
        d.innerHTML = '<div class="nm"><span class="dot" style="background:' + esc(o.c.color || '#9aa1ad') + '"></span>' + esc(o.c.name) + ' · ' + esc(o.e.model || '') + '</div><div class="acts"><button class="btn sm" data-readd="' + o.c.id + '|' + o.e.id + '">+ в маршрут</button></div>';
        box.appendChild(d);
      });
    }
    box.querySelectorAll('[data-radd]').forEach(b => { b.onclick = () => ctx.addClientToRoute(b.dataset.radd); });
    box.querySelectorAll('[data-readd]').forEach(b => {
      b.onclick = () => {
        const a = b.dataset.readd.split('|');
        ctx.addEquipToRoute(a[0], a[1]);
      };
    });
    const aa = $('rAddAllC');
    if (aa) {
      aa.onclick = () => {
        inClients.forEach(c => ctx.pushClientStop(c));
        ctx.renderRoutePanel();
        ctx.resetBuilt();
      };
    }
  }

  async function buildBuffer() {
    const geom = ctx.routeGeometry();
    const bufferKm = ctx.getBufferKm();
    if (!geom || bufferKm <= 0) {
      ctx.bufferLayer().clearLayers();
      $('rCorridor').innerHTML = '';
      return;
    }
    try { await ctx.ensureTurf(); } catch (e) {
      $('rCorridor').innerHTML = '<div class="err">' + esc(e.message) + '</div>';
      return;
    }
    let poly;
    try {
      const turf = ctx.turf();
      poly = turf.buffer(turf.feature(geom), bufferKm, { units: 'kilometers' });
    } catch (e) {
      console.warn('rBuildBuffer:', e);
      return;
    }
    applyCorridor([poly]);
  }

  async function buildIsochrone() {
    const geom = ctx.routeGeometry();
    if (!geom) {
      $('rCorridor').innerHTML = '<div class="hint">Сначала построй маршрут.</div>';
      return;
    }
    const isoMin = ctx.getIsoMin();
    if (isoMin <= 0) {
      ctx.bufferLayer().clearLayers();
      $('rCorridor').innerHTML = '';
      return;
    }
    if (ctx.orsKeyMissing()) {
      ctx.orsMissing($('rCorridor'));
      return;
    }
    const coords = geom.coordinates || [];
    const n = coords.length;
    if (n < 2) return;
    const k = Math.min(5, n);
    const locs = [];
    for (let i = 0; i < k; i++) locs.push(coords[Math.round(i * (n - 1) / (k - 1 || 1))]);
    $('rCorridor').innerHTML = '<div class="hint">Строю изохрону…</div>';
    try { await ctx.ensureTurf(); } catch (e) {
      $('rCorridor').innerHTML = '<div class="err">' + esc(e.message) + '</div>';
      return;
    }
    try {
      const gj = await ctx.orsPost('https://api.openrouteservice.org/v2/isochrones/driving-car', {
        locations: locs,
        range: [isoMin * 60],
        range_type: 'time'
      });
      const polys = gj.features || [];
      if (!polys.length) {
        $('rCorridor').innerHTML = '<div class="hint">Изохрона пуста.</div>';
        return;
      }
      applyCorridor(polys);
    } catch (e) {
      $('rCorridor').innerHTML = '<div class="err">Ошибка: ' + esc(e.message || e) + '</div>';
    }
  }

  async function renderNearby() {
    const sec = $('rNearbySection');
    const box = $('rNearby');
    if (!sec || !box) return;
    const geom = ctx.routeGeometry();
    if (!geom || !ctx.canWrite()) {
      sec.hidden = true;
      box.innerHTML = '';
      return;
    }
    sec.hidden = false;
    const km = +$('rNearKm').value || 15;
    const rev = ctx.routeEditRevision();
    try { await ctx.ensureTurf(); } catch (e) {
      box.innerHTML = '<p class="hint">Не удалось загрузить расчёт расстояний.</p>';
      return;
    }
    if (rev !== ctx.routeEditRevision() || ctx.routeGeometry() !== geom) return;
    const turf = ctx.turf();
    const line = turf.feature(geom);
    const inRoute = new Set(ctx.routeStopsAll().map(ctx.stopClientId).filter(Boolean));
    const plannerOrders = ctx.plannerOrders();
    const taken = new Set((plannerOrders || []).map(o => o.id));
    const mapWork = ctx.mapWork();
    const eqByClient = ctx.eqByClient();
    const rows = [];
    ctx.clients().forEach(c => {
      if (c.is_base || inRoute.has(c.id) || c.lat == null || c.lng == null) return;
      let d = Infinity;
      try { d = turf.pointToLineDistance(turf.point([c.lng, c.lat]), line, { units: 'kilometers' }); } catch (e) { return; }
      if (!(d <= km)) return;
      const w = mapWork[c.id] || { tasks: [], requests: [] };
      const open = w.tasks.filter(r => !r.trip && !taken.has(r.id));
      const due = (eqByClient[c.id] || []).filter(e => ctx.eqAlert(e).service).length;
      if (!open.length && !w.requests.length && !due) return;
      const rank = open.length ? Math.min(...open.map(r => ctx.urgencyRank(r.urgency.level))) : 9;
      rows.push({ c, d, open, requests: w.requests, due, rank });
    });
    rows.sort((a, b) => a.rank - b.rank || (b.open.length ? 1 : 0) - (a.open.length ? 1 : 0) || a.d - b.d);
    const bufferLayer = ctx.bufferLayer();
    const L = ctx.leaflet();
    const accent = ctx.themeAccent();
    bufferLayer.clearLayers();
    try {
      L.geoJSON(turf.buffer(line, km, { units: 'kilometers' }), {
        interactive: false,
        style: { color: accent, weight: 1, fillColor: accent, fillOpacity: 0.07, dashArray: '4 6' }
      }).addTo(bufferLayer);
    } catch (e) {
      console.warn('renderNearby buffer:', e);
    }
    if (!rows.length) {
      box.innerHTML = '<p class="hint">В ' + km + ' км от маршрута нет работы.</p>';
      return;
    }
    box.innerHTML = rows.slice(0, 30).map(({ c, d, open, requests, due }) => {
      const what = open.length
        ? open.slice(0, 2).map(r => orderCode(r) + ' · ' + (r.urgency.level === 'cold' ? 'без срока' : ctx.urgBadge(r.urgency)) + (r.hours ? (' · ' + ctx.hoursText(r.hours)) : '')).join('; ') + (open.length > 2 ? (' · ещё ' + (open.length - 2)) : '')
        : requests.length
          ? (ctx.requestLabel(requests[0], requests[0].id) + ' без задания')
          : ('подходит ТО: ' + due + ' ' + ctx.plural(due, 'единица', 'единицы', 'единиц'));
      const act = open.length
        ? '<button type="button" class="btn sm" data-near-add="' + esc(c.id) + '">' + (plannerOrders ? '+ в выезд' : '+ в маршрут') + '</button>'
        : requests.length
          ? '<button type="button" class="btn sm" data-near-seed="' + esc(requests[0].id) + '">Создать задание</button>'
          : '<button type="button" class="btn sm ghost" data-near-job="' + esc(c.id) + '">Создать заявку</button>';
      return '<div class="map-nearby-row' + (open.length ? ' urg-' + open[0].urgency.level : '') + '"><div><strong>' + esc(c.name) + '</strong><span>' + esc(what) + '</span><small>≈ ' + (Math.round(d * 10) / 10).toLocaleString('ru-RU') + ' км от маршрута</small></div>' + act + '</div>';
    }).join('');
    box.querySelectorAll('[data-near-add]').forEach(b => {
      b.onclick = () => {
        const c = ctx.clients().find(x => x.id === b.dataset.nearAdd);
        if (!c) return;
        ctx.pushClientStop(c);
        if (ctx.plannerOrders()) ctx.mapTasks().filter(r => r.clientId === c.id && !r.trip).forEach(r => ctx.addPlannerOrder(r.id));
        ctx.renderRoutePanel();
        ctx.resetBuilt();
        ctx.showToast('«' + c.name + '» добавлен в маршрут. Перестрой маршрут.');
      };
    });
    box.querySelectorAll('[data-near-seed]').forEach(b => { b.onclick = () => ctx.seedRequestTask(b.dataset.nearSeed, b).then(() => renderNearby()); });
    box.querySelectorAll('[data-near-job]').forEach(b => { b.onclick = () => ctx.newJobForClient(b.dataset.nearJob); });
  }

  function bind() {
    $('corDist').onclick = () => {
      $('corDist').classList.add('on');
      $('corTime').classList.remove('on');
      $('corDistBox').style.display = '';
      $('corTimeBox').style.display = 'none';
      ctx.bufferLayer().clearLayers();
      $('rCorridor').innerHTML = '';
      buildBuffer();
    };
    $('corTime').onclick = () => {
      $('corTime').classList.add('on');
      $('corDist').classList.remove('on');
      $('corTimeBox').style.display = '';
      $('corDistBox').style.display = 'none';
      ctx.bufferLayer().clearLayers();
      $('rCorridor').innerHTML = '';
    };
    $('rBuf').oninput = e => {
      const km = +e.target.value;
      ctx.setBufferKm(km);
      $('rBufVal').textContent = km + ' км';
      buildBuffer();
    };
    $('rIso').oninput = e => {
      const min = +e.target.value;
      ctx.setIsoMin(min);
      $('rIsoVal').textContent = min + ' мин';
    };
    $('rIsoBuild').onclick = buildIsochrone;
    if ($('rNearKm')) $('rNearKm').onchange = () => renderNearby();
  }

  return { bind, buildBuffer, buildIsochrone, renderNearby };
}
