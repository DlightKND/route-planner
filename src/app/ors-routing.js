// OpenRouteService proxy client, throttling, leg stitching & payer road-km calculator.
// Extracted from src/app.js during Phase 5 Wave 3 modularization.

export const ORS_DIR = 'https://api.openrouteservice.org/v2/directions/driving-car/geojson';

const ORS_MAX_PER_MIN = 35;

export function isAvoidLimit(raw) {
  const s = String(raw || '');
  return /avoid areas/i.test(s) && /must not be greater/i.test(s);
}

export function orsErrMsg(status, t) {
  let msg = t;
  try {
    const j = JSON.parse(t);
    if (j && j.error) msg = typeof j.error === 'string' ? j.error : (j.error.message || JSON.stringify(j.error));
  } catch (e) {
    // non-JSON response body
  }
  msg = String(msg || '').slice(0, 180);
  if (status === 429) return 'превышен лимит запросов ORS (на бесплатном ключе ~40 в минуту). Подожди минуту и повтори.';
  if (status === 401 || status === 403) return msg || ('доступ к маршрутизации закрыт (' + status + ').');
  if (isAvoidLimit(t)) return 'ORS не применяет объезды к маршрутам длиннее 150 км (лимит бесплатного сервера).';
  if (/routable|could not be found|not found/i.test(msg)) return 'ORS не смог привязать точку к дороге. Обычно причина — точка далеко от дорог или попала в зону объезда. (' + msg + ')';
  if (/no route|route could not/i.test(msg)) return 'маршрут не найден — возможно, зоны объезда перекрыли единственную дорогу. (' + msg + ')';
  if (/polygon|avoid/i.test(msg)) return 'сервер отклонил зоны объезда: ' + msg;
  return 'ORS ' + status + ': ' + msg;
}

export function withLegs(e, legs) {
  return Object.assign({}, e, {
    legs: (legs || []).map(l => ({ km: +(+l.km).toFixed(2), h: +(+l.h).toFixed(3), a: l.a || '', b: l.b || '' }))
  });
}

export function legsOf(f) {
  const own = (f && f.properties && f.properties.dlLegs) || null;
  if (own && own.length) return own.map(l => ({ km: +l.km || 0, h: +l.h || 0 }));
  const segs = (f && f.properties && f.properties.segments) || null;
  if (segs && segs.length) return segs.map(g => ({ km: (+g.distance || 0) / 1000, h: (+g.duration || 0) / 3600 }));
  const sm = (f && f.properties && f.properties.summary) || null;
  return sm ? [{ km: (+sm.distance || 0) / 1000, h: (+sm.duration || 0) / 3600 }] : [];
}

export function sumLeg(f) {
  const sm = (f && f.properties && f.properties.summary) || {};
  return { km: (+sm.distance || 0) / 1000, h: (+sm.duration || 0) / 3600 };
}

export function ptKey(p) {
  return p && p.lat != null && p.lng != null ? ((+p.lat).toFixed(5) + ',' + (+p.lng).toFixed(5)) : '';
}

export function pairLegs(legs, stops) {
  return (legs || []).map((l, i) => Object.assign({}, l, { a: ptKey(stops && stops[i]), b: ptKey(stops && stops[i + 1]) }));
}

export function mergeFeatures(fs) {
  let line = [];
  let dist = 0;
  let dur = 0;
  let segs = [];
  fs.forEach((f, i) => {
    const sm = (f.properties && f.properties.summary) || {};
    dist += (+sm.distance || 0);
    dur += (+sm.duration || 0);
    const ss = (f.properties && f.properties.segments) || null;
    if (ss && ss.length) segs = segs.concat(ss);
    else segs.push({ distance: +sm.distance || 0, duration: +sm.duration || 0 });
    const c = (f.geometry && f.geometry.coordinates) || [];
    line = line.concat(i ? c.slice(1) : c);
  });
  return {
    type: 'Feature',
    properties: { summary: { distance: dist, duration: dur }, segments: segs },
    geometry: { type: 'LineString', coordinates: line }
  };
}

export function createOrsRouting(ctx) {
  let reqCount = 0;
  const calls = [];

  async function throttle() {
    for (;;) {
      const t = Date.now();
      while (calls.length && t - calls[0] > 60000) calls.shift();
      if (calls.length < ORS_MAX_PER_MIN) {
        calls.push(t);
        return;
      }
      const wait = Math.max(250, 60000 - (t - calls[0]) + 50);
      const progress = ctx.getProgress();
      if (progress) progress('ORS разрешает 40 запросов в минуту — продолжу через ' + Math.ceil(wait / 1000) + ' с');
      await new Promise(r => setTimeout(r, Math.min(wait, 5000)));
    }
  }

  async function post(url, body) {
    const px = (ctx.orsProxy() || '').trim();
    await throttle();
    reqCount++;
    if (!px) throw new Error('Маршрутизация не настроена: не задан адрес прокси ORS в настройках.');
    const path = url.replace('https://api.openrouteservice.org/', '');
    const tok = ctx.accessToken() || '';
    const r = await ctx.requestRouteProxy(px, ctx.supabaseUrl(), tok, { path, body });
    if (r.ok) return await r.json();
    let t = '';
    try { t = await r.text(); } catch (e) { console.warn('orsPost text:', e); }
    console.error('ORS ' + r.status + ' на ' + path
      + ' · координат: ' + ((body && body.coordinates && body.coordinates.length) || 0)
      + ' · зоны объезда: ' + ((body && body.options && body.options.avoid_polygons) ? 'да' : 'нет')
      + '\n' + t.slice(0, 600));
    const err = new Error(orsErrMsg(r.status, t));
    err.raw = t;
    err.status = r.status;
    throw err;
  }

  function sampleVias(line, chunkKm) {
    const vias = [];
    let acc = 0;
    for (let i = 1; i < line.length; i++) {
      acc += ctx.kmBetween({ lng: line[i - 1][0], lat: line[i - 1][1] }, { lng: line[i][0], lat: line[i][1] });
      if (acc >= chunkKm) {
        const p = { lat: line[i][1], lng: line[i][0], name: 'отрезок' };
        if (!ctx.avoidHits([p]).length) {
          vias.push(p);
          acc = 0;
        }
      }
    }
    if (vias.length) {
      const last = vias[vias.length - 1];
      const end = { lat: line[line.length - 1][1], lng: line[line.length - 1][0] };
      if (ctx.kmBetween(last, end) < 15) vias.pop();
    }
    return vias;
  }

  async function legWithAvoid(a, b, pref, ap, prog) {
    const pair = [[a.lng, a.lat], [b.lng, b.lat]];
    const bodyOf = coords => ap
      ? { coordinates: coords, preference: pref, options: { avoid_polygons: ap } }
      : { coordinates: coords, preference: pref };
    try {
      const gj = await post(ORS_DIR, bodyOf(pair));
      const f = (gj.features || [])[0];
      if (!f) throw new Error('ORS вернул пустой участок.');
      return { feature: f };
    } catch (e) {
      if (!isAvoidLimit(e.raw)) throw e;
    }
    if (prog) prog('Плечо «' + (a.name || '?') + ' → ' + (b.name || '?') + '» длиннее 150 км — дроблю на отрезки…');
    const plain = await post(ORS_DIR, { coordinates: pair, preference: pref });
    const pf = (plain.features || [])[0];
    const line = (pf && pf.geometry && pf.geometry.coordinates) || [];
    const vias = sampleVias(line, 100);
    if (!vias.length) return { feature: pf, noAvoid: true };
    const pts = [a].concat(vias, [b]);
    const parts = [];
    let noAvoid = false;
    for (let i = 0; i < pts.length - 1; i++) {
      const p = [[pts[i].lng, pts[i].lat], [pts[i + 1].lng, pts[i + 1].lat]];
      let f = null;
      try {
        const gj = await post(ORS_DIR, bodyOf(p));
        f = (gj.features || [])[0];
      } catch (e) {
        if (!isAvoidLimit(e.raw)) throw e;
        const gj = await post(ORS_DIR, { coordinates: p, preference: pref });
        f = (gj.features || [])[0];
        noAvoid = true;
      }
      if (!f || !f.geometry) throw new Error('ORS вернул пустой отрезок.');
      parts.push(f);
      if (prog) prog('Дроблю плечо на отрезки… ' + (i + 1) + '/' + (pts.length - 1));
    }
    return { feature: mergeFeatures(parts), noAvoid, split: pts.length - 1 };
  }

  async function routeKmThrough(pts, pref, ap, prog, stat) {
    if (!pts || pts.length < 2) return 0;
    const valid = p => p && isFinite(+p.lat) && isFinite(+p.lng)
      && Math.abs(+p.lat) <= 90 && Math.abs(+p.lng) <= 180 && !(+p.lat === 0 && +p.lng === 0);
    let m = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (!valid(a) || !valid(b)) {
        console.warn('Километраж: пропущен участок с некорректной точкой', a, b);
        continue;
      }
      const straight = ctx.kmBetween(a, b, window.turf);
      if (straight < 0.03) continue;
      try {
        let r = null;
        for (let att = 0; att < 3; att++) {
          try {
            r = await legWithAvoid(a, b, pref, ap, prog);
            break;
          } catch (err) {
            const transient = err && (err.status >= 500 || /2099/.test(String(err.raw || '')));
            if (!transient || att === 2) throw err;
            if (prog) prog('ORS не ответил, повтор ' + (att + 2) + '/3…');
            await new Promise(res => setTimeout(res, 700 * (att + 1)));
          }
        }
        const sm = (r.feature && r.feature.properties && r.feature.properties.summary) || {};
        m += (+sm.distance || 0);
      } catch (e) {
        console.warn('Километраж: участок ' + (a.name || '?') + ' → ' + (b.name || '?')
          + ' не построен (' + ((e && e.message) || e) + '), взята прямая ' + straight.toFixed(1) + ' км',
        { from: [a.lat, a.lng], to: [b.lat, b.lng] });
        m += straight * 1000;
        if (stat) stat.approx = true;
      }
    }
    return m / 1000;
  }

  async function computeRoadKmByPayer(linkedJobs, mainJobId, prog) {
    const start = ctx.routeStart();
    if (!start) {
      console.warn('Километраж: нет стартовой точки (депо) — пропускаю');
      return null;
    }
    try { await ctx.ensureTurf(); } catch (e) {
      console.warn('Километраж: turf не загрузился — пропускаю', e);
      return null;
    }
    if (ctx.orsKeyMissing()) {
      console.warn('Километраж: маршрутизация не настроена — пропускаю');
      return null;
    }
    const pref = ctx.routePref();
    const ap = ctx.avoidPolygons();
    const vias = ctx.viaStops();

    const groups = {};
    (linkedJobs || []).forEach(j => {
      const pid = ctx.jobRoadPayer(j);
      if (!pid) return;
      const pt = ctx.jobPoint(j);
      if (!pt) return;
      (groups[pid] = groups[pid] || []).push({ ...pt, name: (j.clients && j.clients.name) || 'точка', job: j });
    });
    const payers = Object.keys(groups);
    if (!payers.length) return null;

    const stat = { approx: false };
    const startedAt = reqCount;
    const say = m => { if (prog) prog(m + ' (запросов к ORS: ' + (reqCount - startedAt) + ')'); };
    const prevProgress = ctx.getProgress();
    ctx.setProgress(m => { if (prog) prog(m); });
    const rRoute = ctx.plannerRoute();
    const tripRoute = ctx.tripRoute();
    console.info('Километраж: старт', {
      заявок: (linkedJobs || []).length,
      плательщиков: 'считаю…',
      основная: mainJobId || 'нет',
      км_маршрута_планировщик: (rRoute && rRoute.km) || 0,
      км_маршрута_выезд: (tripRoute && tripRoute.km) || 0,
      старт_точка: start ? [start.lat, start.lng] : null
    });
    const out = {
      mode: 'circuit',
      main_job: null,
      base_km: null,
      total_route_km: null,
      payers: {},
      computed_at: new Date().toISOString(),
      stale: false,
      approx: false
    };
    try {
      const builtKm = (rRoute && rRoute.km) || (tripRoute && tripRoute.km) || 0;
      if (payers.length === 1 && builtKm > 0) {
        const only = payers[0];
        out.payers[only] = { km: Math.round(builtKm * 10) / 10, kind: 'circuit' };
        out.total_route_km = Math.round(builtKm * 10) / 10;
        out.mode = 'circuit';
        console.info('Километраж: один плательщик, взят готовый маршрут', out.payers);
        return out;
      }

      const mainJob = mainJobId ? (linkedJobs || []).find(j => j.id === mainJobId) : null;
      const mainPid = mainJob ? ctx.jobRoadPayer(mainJob) : null;
      const mainPt = mainJob ? ctx.jobPoint(mainJob) : null;

      if (mainJob && mainPid && mainPt) {
        out.mode = 'marginal';
        out.main_job = mainJobId;
        const A = { ...mainPt, name: 'основная' };
        const base = await routeKmThrough([start, ...vias, A, start], pref, ap, prog, stat);
        out.base_km = Math.round(base * 10) / 10;
        out.payers[mainPid] = { km: out.base_km, kind: 'base' };

        for (const pid of payers) {
          if (pid === mainPid) continue;
          say('Считаю крюк плательщика');
          const withX = await routeKmThrough([start, ...vias, ...groups[pid], A, start], pref, ap, prog, stat);
          const detour = Math.max(0, withX - base);
          out.payers[pid] = { km: Math.round(detour * 10) / 10, kind: 'detour' };
        }
        out.total_route_km = Math.round(base * 10) / 10;
      } else {
        for (const pid of payers) {
          say('Считаю круг плательщика');
          const km = await routeKmThrough([start, ...vias, ...groups[pid], start], pref, ap, prog, stat);
          out.payers[pid] = { km: Math.round(km * 10) / 10, kind: 'circuit' };
        }
        out.total_route_km = (rRoute && rRoute.km) ? Math.round(rRoute.km * 10) / 10 : null;
      }
      console.info('Километраж: посчитано', {
        режим: out.mode,
        база: out.base_km,
        плательщики: out.payers,
        приблизительно: stat.approx,
        запросов_к_ORS: reqCount - startedAt
      });
      out.approx = stat.approx;
      if (stat.approx) ctx.notify('Часть плеч ORS не построил — километраж приблизительный.', 'warn');
      return out;
    } catch (e) {
      const why = (e && (e.message || e.raw || e)) + '';
      console.error('Километраж по плательщикам не пересчитан:', e, '\nСТЕК:', e && e.stack);
      ctx.notify('Километраж не пересчитан: ' + why.slice(0, 140), 'warn');
      return null;
    } finally {
      ctx.setProgress(prevProgress);
    }
  }

  return { post, sampleVias, legWithAvoid, routeKmThrough, computeRoadKmByPayer };
}
