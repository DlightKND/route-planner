// Route builder & TSP order optimizer (with avoid-zone fallback and segment splitting).
// Extracted from src/app.js during Phase 5 Wave 3 modularization.

import { ORS_DIR, isAvoidLimit, legsOf, sumLeg, pairLegs, mergeFeatures } from './ors-routing.js';

export function createRouteBuilder(ctx) {
  const $ = ctx.$;
  const esc = ctx.esc;

  async function avoidMatrix(pts, onProg) {
    await ctx.ensureTurf();
    const n = pts.length;
    const ap = ctx.avoidPolygons();
    const pref = $('rPref').value;
    const M = Array.from({ length: n }, () => new Array(n).fill(0));
    let done = 0;
    const total = n * (n - 1) / 2;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let d = 0;
        const pr = [[pts[i].lng, pts[i].lat], [pts[j].lng, pts[j].lat]];
        try {
          const gj = await ctx.orsPost(ORS_DIR, ap ? { coordinates: pr, preference: pref, options: { avoid_polygons: ap } } : { coordinates: pr, preference: pref });
          const f = (gj.features || [])[0];
          d = +(((f && f.properties && f.properties.summary) || {}).distance) || 0;
        } catch (e) {
          if (!isAvoidLimit(e.raw)) throw e;
          const gj = await ctx.orsPost(ORS_DIR, { coordinates: [[pts[i].lng, pts[i].lat], [pts[j].lng, pts[j].lat]], preference: pref });
          d = +(((((gj.features || [])[0]) || {}).properties || {}).summary || {}).distance || 0;
        }
        M[i][j] = M[j][i] = d;
        done++;
        if (onProg) onProg(done, total);
      }
    }
    return M;
  }

  function applyVariant() {
    const variants = ctx.getVariants();
    const sel = ctx.getVarSel();
    const f = variants[sel];
    if (!f) return;
    ctx.markEdited();
    const sum = (f.properties && f.properties.summary) || {};
    const route = {
      km: (+sum.distance || 0) / 1000,
      driveH: (+sum.duration || 0) / 3600,
      geometry: f.geometry,
      legs: pairLegs(legsOf(f), ctx.getLegStops())
    };
    ctx.setRoute(route);
    const avoidCount = ctx.avoidZoneCount();
    $('rStatus').innerHTML = '<span class="ok">' + route.km.toFixed(1) + ' км · ' + route.driveH.toFixed(1) + ' ч</span>'
      + (avoidCount ? ('<span class="hint" style="margin: 0"> · объезды: ' + avoidCount + '</span>') : '');
    ctx.drawStops();
    ctx.onRouteApplied();
  }

  function renderVariants() {
    const box = $('rVariants');
    const variants = ctx.getVariants();
    const sel = ctx.getVarSel();
    if (variants.length < 2) {
      box.innerHTML = '';
      return;
    }
    box.innerHTML = '';
    variants.forEach((f, i) => {
      const sum = (f.properties && f.properties.summary) || {};
      const b = document.createElement('button');
      b.className = 'btn sm' + (i === sel ? ' amber' : '');
      b.style.cssText = 'margin: 0 var(--sp-3) var(--sp-3) 0';
      b.textContent = '№' + (i + 1) + ' · ' + ((+sum.distance || 0) / 1000).toFixed(1) + 'км · ' + Math.round((+sum.duration || 0) / 60) + 'мин';
      b.onclick = () => {
        ctx.setVarSel(i);
        applyVariant();
        renderVariants();
      };
      box.appendChild(b);
    });
  }

  async function build() {
    if (ctx.getBusy()) return;
    const stops = ctx.dedupeStops(ctx.routeStopsAll());
    if (stops.length < 2) {
      $('rStatus').textContent = 'Нужно минимум 2 разные точки (совпадающие подряд пропускаются).';
      return;
    }
    if (ctx.orsKeyMissing()) {
      ctx.orsMissing($('rStatus'));
      return;
    }
    try { await ctx.ensureTurf(); } catch (e) {
      $('rStatus').innerHTML = '<span class="err">' + esc(e.message) + '</span>';
      return;
    }
    const hits = ctx.avoidHits(stops);
    if (hits.length) {
      $('rStatus').innerHTML = '<span class="err">В зоне объезда: ' + esc(hits.join(', ')) + '. ORS не построит маршрут к точке внутри «кирпича» — уменьши радиус или убери зону.</span>';
      return;
    }
    ctx.setBusy(true);
    $('rBuild').disabled = true;
    $('rStatus').textContent = 'Считаю…';
    const pref = $('rPref').value;
    const coords = stops.map(s => [s.lng, s.lat]);
    const ap = ctx.avoidPolygons();
    ctx.setLegStops(stops);
    try {
      if (!ap) {
        const body = { coordinates: coords, preference: pref };
        if (stops.length === 2) body.alternative_routes = { target_count: 3, weight_factor: 1.6, share_factor: 0.6 };
        const gj = await ctx.orsPost(ORS_DIR, body);
        const variants = (gj.features || []).filter(f => f && f.geometry);
        ctx.setVariants(variants);
        ctx.setVarSel(0);
        if (!variants.length) throw new Error('ORS вернул пустой маршрут.');
        applyVariant();
        renderVariants();
        return;
      }
      try {
        const gj = await ctx.orsPost(ORS_DIR, { coordinates: coords, preference: pref, options: { avoid_polygons: ap } });
        const variants = (gj.features || []).filter(f => f && f.geometry);
        ctx.setVariants(variants);
        ctx.setVarSel(0);
        if (!variants.length) throw new Error('ORS вернул пустой маршрут.');
        applyVariant();
        renderVariants();
        return;
      } catch (e) {
        if (!isAvoidLimit(e.raw)) throw e;
      }
      $('rStatus').textContent = 'Маршрут длиннее 150 км — строю по участкам, чтобы объезды работали…';
      const legs = [];
      const skipped = [];
      for (let i = 0; i < stops.length - 1; i++) {
        const res = await ctx.legWithAvoid(stops[i], stops[i + 1], pref, ap, m => { $('rStatus').textContent = m; });
        legs.push(res.feature);
        if (res.noAvoid) skipped.push((stops[i].name || '?') + ' → ' + (stops[i + 1].name || '?'));
      }
      const merged = mergeFeatures(legs);
      merged.properties.dlLegs = legs.map(sumLeg);
      ctx.setVariants([merged]);
      ctx.setVarSel(0);
      applyVariant();
      renderVariants();
      if (skipped.length) {
        $('rStatus').innerHTML += '<div class="hint" style="color:var(--red);margin-top: var(--sp-2)">Объезды не применены: ' + esc(skipped.join(' · ')) + '</div>';
      } else {
        $('rStatus').innerHTML += '<span class="hint" style="margin: 0"> · по участкам</span>';
      }
    } catch (e) {
      $('rStatus').innerHTML = '<span class="err">Ошибка: ' + esc(e.message || e) + '</span>';
    } finally {
      ctx.setBusy(false);
      ctx.updateRouteActions();
    }
  }

  async function optimizeOrder() {
    if (ctx.getBusy()) return;
    if (ctx.orsKeyMissing()) {
      ctx.orsMissing($('rStatus'));
      return;
    }
    try { await ctx.ensureTurf(); } catch (e) {
      $('rStatus').innerHTML = '<span class="err">' + esc(e.message) + '</span>';
      return;
    }
    const rStops = ctx.getStops();
    const rStart = ctx.getStart();
    const visits = [];
    rStops.forEach((s, i) => { if (s.type !== 'place') visits.push({ i, lng: s.lng, lat: s.lat }); });
    if (visits.length < 2) {
      $('rStatus').textContent = 'Нужно минимум 2 точки выезда для оптимизации.';
      return;
    }
    let startCoord;
    let fixedStartIdx = null;
    let jobsSrc = visits.slice();
    if (rStart) {
      startCoord = [rStart.lng, rStart.lat];
    } else {
      fixedStartIdx = visits[0].i;
      startCoord = [visits[0].lng, visits[0].lat];
      jobsSrc = visits.slice(1);
    }
    if (!jobsSrc.length) {
      $('rStatus').textContent = 'Нечего оптимизировать.';
      return;
    }
    const placeStops = rStops.filter(s => s.type === 'place');
    const endBase = placeStops.length ? placeStops[placeStops.length - 1] : null;
    const endCoord = endBase ? [endBase.lng, endBase.lat] : (rStart ? [rStart.lng, rStart.lat] : null);
    const veh = { id: 1, profile: 'driving-car', start: startCoord };
    if (endCoord) veh.end = endCoord;
    const body = { jobs: jobsSrc.map(o => ({ id: o.i, location: [o.lng, o.lat] })), vehicles: [veh] };
    const ap = ctx.avoidPolygons();
    if (ap) {
      const pts = [{ lat: startCoord[1], lng: startCoord[0] }].concat(jobsSrc.map(o => ({ lat: o.lat, lng: o.lng })));
      let endIdx = null;
      if (endBase) {
        pts.push({ lat: endBase.lat, lng: endBase.lng });
        endIdx = pts.length - 1;
      }
      const pairs = pts.length * (pts.length - 1) / 2;
      if (pairs > 28) {
        $('rStatus').innerHTML = '<span class="err">Точек многовато (' + pts.length + ') для оптимизации с объездами: понадобилось бы ' + pairs + ' запросов к ORS. Убери часть точек или оптимизируй без объездов.</span>';
        return;
      }
      ctx.setBusy(true);
      $('rBuild').disabled = true;
      try {
        $('rStatus').textContent = 'Считаю расстояния с учётом объездов…';
        const M = await avoidMatrix(pts, (d, t) => { $('rStatus').textContent = 'Считаю расстояния с учётом объездов… ' + d + '/' + t; });
        const res = ctx.tspOrder(M, endIdx);
        const orderedVisit = res.order.slice(1).filter(i => i !== endIdx).map(i => rStops[jobsSrc[i - 1].i]).filter(Boolean);
        const fixedStart = fixedStartIdx != null ? rStops[fixedStartIdx] : null;
        ctx.setStops([].concat(fixedStart ? [fixedStart] : [], orderedVisit, placeStops));
        ctx.renderRoutePanel();
        ctx.resetBuilt();
        $('rStatus').textContent = 'Порядок оптимизирован с учётом объездов (~' + (res.len / 1000).toFixed(0) + ' км), строю маршрут…';
        ctx.setBusy(false);
        ctx.updateRouteActions();
        await build();
        return;
      } catch (e) {
        $('rStatus').innerHTML = '<span class="err">Ошибка оптимизации: ' + esc(e.message || e) + '</span>';
        return;
      } finally {
        ctx.setBusy(false);
        ctx.updateRouteActions();
      }
    }
    $('rStatus').textContent = 'Оптимизирую порядок…';
    ctx.setBusy(true);
    $('rBuild').disabled = true;
    try {
      const data = await ctx.orsPost('https://api.openrouteservice.org/optimization', body);
      const route = data.routes && data.routes[0];
      if (!route) throw new Error('оптимизатор не нашёл решения');
      const orderIds = route.steps.filter(st => st.type === 'job').map(st => st.job);
      const orderedVisit = orderIds.map(id => rStops[id]).filter(Boolean);
      const fixedStart = fixedStartIdx != null ? rStops[fixedStartIdx] : null;
      ctx.setStops([].concat(fixedStart ? [fixedStart] : [], orderedVisit, placeStops));
      ctx.renderRoutePanel();
      ctx.resetBuilt();
      $('rStatus').textContent = 'Порядок оптимизирован, строю маршрут…';
      ctx.setBusy(false);
      ctx.updateRouteActions();
      await build();
      return;
    } catch (e) {
      $('rStatus').innerHTML = '<span class="err">Ошибка оптимизации: ' + esc(e.message || e) + '</span>';
    } finally {
      ctx.setBusy(false);
      ctx.updateRouteActions();
    }
  }

  return { build, optimizeOrder, applyVariant, renderVariants };
}
