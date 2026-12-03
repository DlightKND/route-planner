// Trip card plan/fact Leaflet mini-map preview.
// Extracted from src/app.js during Phase 5 Wave 3 modularization.

export function createTripMiniMap(ctx) {
  let generation = 0;
  const $ = ctx.$;

  async function draw(trip, stays = []) {
    const gen = ++generation;
    const wrap = $('tpMapWrap');
    const maps = window._miniMaps ||= {};
    maps.tpMap?.remove();
    maps.tpMap = null;
    wrap.hidden = true;
    if (!trip) {
      ctx.renderRouteStops();
      return;
    }
    const stops = (trip.route_stops || []).filter(stop => stop?.lat != null && stop?.lng != null);
    const plan = trip.route_geometry?.coordinates?.length
      ? trip.route_geometry.coordinates.map(([lng, lat]) => [lat, lng])
      : stops.map(stop => [Number(stop.lat), Number(stop.lng)]);
    const measured = await ctx.loadFactTrack(trip.id, trip).catch(() => null);
    if (gen !== generation || ctx.tripEditId() !== trip.id) return;
    const track = measured?.measure;
    const visits = (trip.started_at ? stays : [])
      .filter(stay => stay.stay_to && stay.status !== 'rejected' && stay.lat != null && stay.lng != null)
      .map((stay, index) => ({
        name: ctx.stopTitle(stay, ctx.tripJobsAll(), index),
        lat: Number(stay.lat),
        lng: Number(stay.lng),
        from: stay.stay_from,
        to: stay.stay_to
      }));
    const recorded = visits.length > 0;
    const points = recorded ? visits : stops;
    ctx.renderRouteStops(points, { recorded, trip });
    $('tpStayMap').hidden = !track && !stays.length;
    const lines = new Map();
    for (const segment of track?.segments || []) {
      const coords = segment.line?.length > 1
        ? segment.line.map(([lng, lat]) => [lat, lng])
        : segment.fromPt && segment.toPt
          ? [[segment.fromPt.lat, segment.fromPt.lng], [segment.toPt.lat, segment.toPt.lng]]
          : [];
      if (coords.length < 2) continue;
      const speed = segment.kind === 'track' ? ctx.segKmh(segment) : null;
      const style = ctx.trackLineStyle(segment.kind, { speed });
      const key = style.color + ':' + style.dashArray;
      if (!lines.has(key)) lines.set(key, { style, segments: [] });
      lines.get(key).segments.push(coords);
    }
    if (!lines.size && track?.points?.length > 1) {
      const style = ctx.trackLineStyle('track');
      lines.set(style.color, { style, segments: [track.points.map(point => [point.lat, point.lng])] });
    }
    if (!lines.size && !plan.length && !points.length) return;
    wrap.hidden = false;
    try {
      const L = ctx.leaflet();
      const preview = L.map('tpMap', { scrollWheelZoom: false, zoomControl: false });
      maps.tpMap = preview;
      const base = ctx.makeBase(ctx.baseKey()) || ctx.makeBase('map-' + (ctx.themeMode() === 'dark' ? 'dark' : 'light'));
      base?.addTo(preview);
      const layers = [];
      if (!recorded && plan.length > 1) {
        layers.push(L.polyline(plan, { ...ctx.trackLineStyle('track'), dashArray: '9 7' }).addTo(preview));
      }
      for (const { style, segments } of lines.values()) {
        layers.push(L.polyline(segments, style).addTo(preview));
      }
      points.forEach((point, index) => {
        const icon = L.divIcon({ className: 'workflow-route-marker', html: String(index + 1), iconSize: [24, 24], iconAnchor: [12, 12] });
        const marker = L.marker([Number(point.lat), Number(point.lng)], { icon, title: point.name || 'Точка ' + (index + 1) }).addTo(preview);
        marker.on('click', () => ctx.selectTripRoutePoint(index, { fromMap: true }));
        layers.push(marker);
      });
      const bounds = L.featureGroup(layers).getBounds();
      const fit = () => {
        if (bounds.isValid()) preview.fitBounds(bounds, { paddingTopLeft: [26, 26], paddingBottomRight: [64, 32], maxZoom: 15 });
      };
      $('tpMapZoomIn').onclick = () => preview.zoomIn();
      $('tpMapZoomOut').onclick = () => preview.zoomOut();
      $('tpMapFit').onclick = fit;
      fit();
      requestAnimationFrame(() => preview.invalidateSize({ pan: false }));
    } catch (e) {
      console.warn('drawTripMap:', e);
      maps.tpMap?.remove();
      maps.tpMap = null;
      wrap.hidden = true;
    }
  }

  return { draw };
}
