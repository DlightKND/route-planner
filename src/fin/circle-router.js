// Virtual circle routing helper (depot -> site -> depot) over the existing ORS proxy.
// Produces distance and one-way driving duration inputs for server RPCs; never computes money or shares.

const DEFAULT_FALLBACK_SPEED_KMH = 60;

function isValidCoord(pt) {
  if (!pt) return false;
  const lat = Number(pt.lat);
  const lng = Number(pt.lng);
  return Number.isFinite(lat)
    && Number.isFinite(lng)
    && Math.abs(lat) <= 90
    && Math.abs(lng) <= 180
    && !(lat === 0 && lng === 0);
}

export function defaultKmBetween(a, b) {
  const lat1 = Number(a.lat) * Math.PI / 180;
  const lat2 = Number(b.lat) * Math.PI / 180;
  const dLat = lat2 - lat1;
  const dLng = (Number(b.lng) - Number(a.lng)) * Math.PI / 180;
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371.0088 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function circleCoordKey(depot, site) {
  if (!isValidCoord(depot) || !isValidCoord(site)) return '';
  return `${Number(depot.lng).toFixed(5)},${Number(depot.lat).toFixed(5)}->${Number(site.lng).toFixed(5)},${Number(site.lat).toFixed(5)}`;
}

export function parseCircleOrsGeojson(geojson) {
  const props = geojson?.features?.[0]?.properties;
  const summary = props?.summary;
  const segments = Array.isArray(props?.segments) ? props.segments : [];
  const distMeters = Number(summary?.distance);
  const totalDurSeconds = Number(summary?.duration);
  if (!Number.isFinite(distMeters) || !Number.isFinite(totalDurSeconds) || distMeters < 0 || totalDurSeconds < 0) {
    throw new Error('ORS вернул неполный маршрут без дистанции и времени.');
  }
  const firstSegDur = segments.length ? Number(segments[0]?.duration) : NaN;
  const oneWaySeconds = Number.isFinite(firstSegDur) && firstSegDur >= 0 ? firstSegDur : totalDurSeconds / 2;
  return {
    route_km: Math.round((distMeters / 1000) * 100) / 100,
    drive_hours: Math.round((oneWaySeconds / 3600) * 1000) / 1000,
    route_source: 'ors'
  };
}

export function haversineRoundTrip(depot, site, kmBetween = defaultKmBetween) {
  if (!isValidCoord(depot) || !isValidCoord(site)) {
    return { route_km: 0, drive_hours: 0, route_source: 'haversine' };
  }
  const oneWayKm = Math.max(0, Number(kmBetween(depot, site)) || 0);
  const roundKm = Math.round(oneWayKm * 2 * 100) / 100;
  const driveHours = roundKm > 0
    ? Math.round((oneWayKm / DEFAULT_FALLBACK_SPEED_KMH) * 1000) / 1000
    : 0;
  return {
    route_km: roundKm,
    drive_hours: driveHours,
    route_source: 'haversine'
  };
}

export function createCircleRouter({
  routePair = null,
  kmBetween = defaultKmBetween,
  cache = new Map()
} = {}) {
  async function routeCircle(depot, site, { force = false } = {}) {
    if (!isValidCoord(depot) || !isValidCoord(site)) {
      return {
        route_km: 0,
        drive_hours: 0,
        route_source: 'haversine',
        cached: false,
        fallback_reason: 'Не заданы координаты базы или объекта.'
      };
    }

    const key = circleCoordKey(depot, site);
    if (!force && key && cache.has(key)) {
      return { ...cache.get(key), cached: true };
    }

    if (typeof routePair === 'function') {
      try {
        const res = await routePair(depot, site);
        const routeKm = Number(res?.route_km);
        const driveHours = Number(res?.drive_hours);
        if (Number.isFinite(routeKm) && routeKm >= 0 && Number.isFinite(driveHours) && driveHours >= 0) {
          const normalized = {
            route_km: Math.round(routeKm * 100) / 100,
            drive_hours: Math.round(driveHours * 1000) / 1000,
            route_source: res.route_source || 'ors'
          };
          if (key) cache.set(key, normalized);
          return { ...normalized, cached: false };
        }
      } catch (err) {
        const fallback = haversineRoundTrip(depot, site, kmBetween);
        return {
          ...fallback,
          cached: false,
          fallback_reason: err?.message || 'ORS недоступен — использована оценка по прямой.'
        };
      }
    }

    const fallback = haversineRoundTrip(depot, site, kmBetween);
    return {
      ...fallback,
      cached: false,
      fallback_reason: 'Маршрутизатор ORS не настроен — использована оценка по прямой.'
    };
  }

  return {
    routeCircle,
    clearCache: () => cache.clear()
  };
}
