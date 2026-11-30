// Проверка трека по дорогам: «сколько ехать от a до b».
//
// Здесь три правила, на которых держится экономия запросов к ORS.
//
// 1. ОТВЕТ ЗАПОМИНАЕТСЯ ПО КООРДИНАТАМ, А НЕ ПО ВРЕМЕНИ. Время в пути между
//    двумя местами не зависит от того, когда машина там была. Стоящая машина
//    шлёт точку каждые три секунды, и раньше каждая такая точка была новым
//    вопросом. Ключ — координаты, округлённые до сетки ~50 м. Что ответ
//    значит для конкретного промежутка (успел бы или нет), считается заново
//    из сохранённого времени в пути.
//
// 2. «РЯДОМ С ТОЧКОЙ НЕТ ДОРОГИ» — НЕ ДОВОД ПРОТИВ ТОЧКИ. ORS отвечает так
//    (код 2010), когда машина дальше радиуса привязки от дороги: техника
//    в поле, двор, площадка. Раньше такая точка выбрасывалась, следующая
//    сравнивалась со старой опорой, снова «нет дороги» — и одно поле съедало
//    весь лимит. Теперь это «неизвестно»: точка остаётся, участок считается
//    по прямой с пометкой. Против точки говорит только «между дорогами нет
//    маршрута» (код 2009). Радиус привязки при этом увеличен.
//
// 3. ЛИМИТ — НА НАСТОЯЩИЕ ЗАПРОСЫ. Ответ из памяти бесплатен и в лимит не
//    входит. Когда лимит кончился, проверка отвечает «неизвестно» (null):
//    участок честно считается по прямой, а не выдумывается.

export const SNAP_RADIUS_M = 1500;
const GRID = 0.0005; // ~55 м по широте, ~35 м по долготе на 50° с. ш.
const cell = v => (Math.round(+v / GRID) * GRID).toFixed(4);

export function routePairKey(a, b) {
  return [cell(a.lat), cell(a.lng), cell(b.lat), cell(b.lng)].join(',');
}

// Что отказ ORS говорит о точке: 'no-route' — дороги между точками нет,
// 'off-road' — рядом с координатой нет дороги, 'error' — сбой сервиса,
// квота, сеть или наш запрос. Сбой ничего не говорит о точке, и на
// исчерпанной квоте мы бы вырезали весь трек, поэтому его пробрасываем.
export function classifyRouteError(e) {
  if (!e || e.status == null) return 'error';
  if (e.status === 401 || e.status === 403 || e.status === 429 || e.status >= 500) return 'error';
  const raw = String(e.raw || '');
  if (/"code"\s*:\s*2009\b/.test(raw)) return 'no-route';
  if (/"code"\s*:\s*2010\b/.test(raw)) return 'off-road';
  return 'error';
}

// fetchRoute(a, b) → {km, sec, line}; бросает ошибку ORS как есть.
// cache переживает один пересчёт: приложение держит его на всю сессию,
// чтобы повтор после обрыва не спрашивал уже проверенное.
export function createRouteReach({ fetchRoute, slack = 1.5, cache = new Map(), budget = Infinity, onRequest = null, maxCache = 20000 }) {
  let requests = 0, hits = 0, refused = 0;
  const reach = async (a, b, ms) => {
    const key = routePairKey(a, b);
    let hit = cache.get(key);
    if (hit) hits++;
    else {
      if (requests >= budget) { refused++; return null; }
      requests++;
      if (onRequest) onRequest(requests);
      try {
        const r = await fetchRoute(a, b);
        hit = { km: r.km, sec: r.sec, line: r.line || null };
      } catch (e) {
        const kind = classifyRouteError(e);
        if (kind === 'no-route') hit = { noRoute: true };
        else if (kind === 'off-road') hit = { offRoad: true };
        else throw e;
      }
      if (cache.size >= maxCache) cache.delete(cache.keys().next().value);
      cache.set(key, hit);
    }
    if (hit.offRoad) return null;
    if (hit.noRoute) return { ok: false, km: 0 };
    // ms не задан — это достройка до финиша: проверять нечего, нужно только
    // расстояние по дорогам.
    const ok = ms == null || !Number.isFinite(hit.sec) || hit.sec <= (ms / 1000) * slack;
    return { ok, km: hit.km, sec: Number.isFinite(hit.sec) ? hit.sec : null, line: hit.line };
  };
  reach.stats = () => ({ requests, hits, refused, budget });
  return reach;
}

// Сколько проверок понадобится треку, грубо: длинные паузы с движением,
// дальние перескоки и обратная дорога. Нужна, чтобы показать человеку
// «проверено N из ~M» и выдать лимит по размеру трека, а не одинаковый.
export function estimateRouteChecks(points, { gapMinutes = 5, jitterM = 30, orsMinKm = 5, sites = 0 } = {}) {
  const pts = (points || []).filter(p => p && p.lat != null && p.lng != null && Number.isFinite(Date.parse(p.ts)))
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  let gaps = 0, hops = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dt = Date.parse(b.ts) - Date.parse(a.ts), km = distanceKm(a, b);
    if (dt > gapMinutes * 60000 && km * 1000 >= jitterM) gaps++;
    else if (km >= orsMinKm) hops++;
  }
  // Пауза без объекта на концах проверяется гипотезой визита: два вопроса
  // на каждый объект выезда. Берём половину пауз — обычно один конец уже
  // у объекта или стоянка распознана по GPS.
  return gaps + hops + 1 + Math.ceil(gaps / 2) * 2 * Math.max(0, sites);
}

export function routeBudget(estimate) {
  return Math.min(250, Math.max(40, Math.ceil(estimate * 1.2) + 10));
}

function distanceKm(a, b) {
  const R = 6371, rad = x => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
