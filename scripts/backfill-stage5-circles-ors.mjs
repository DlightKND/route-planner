#!/usr/bin/env node
// Пакетное перестроение исторических кругов этапа 5 через OpenRouteService (ORS).
// Работает только от имени service_role (или через Edge Function / прямым ключом ORS_KEY).
// Зависимостей npm нет — используется только встроенный Node.js 22 runtime.
//
// Использование:
//   node scripts/backfill-stage5-circles-ors.mjs --dry-run --limit=20
//   node scripts/backfill-stage5-circles-ors.mjs --delay-ms=1600 --limit=200

import { parseArgs } from 'node:util';

const DEFAULT_DELAY_MS = 1600;
const ORS_UPSTREAM_URL = 'https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson';

export function parseCliOptions(argv = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: argv,
    options: {
      'dry-run': { type: 'boolean', default: false },
      'delay-ms': { type: 'string', default: String(DEFAULT_DELAY_MS) },
      limit: { type: 'string', default: '200' },
      all: { type: 'boolean', default: false },
      trip: { type: 'string', default: '' },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
    allowPositionals: false,
  });

  const delayMs = Number(values['delay-ms']);
  if (!Number.isFinite(delayMs) || delayMs < 0) {
    throw new Error(`Invalid --delay-ms value: ${values['delay-ms']}`);
  }

  const limit = Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 2000) {
    throw new Error(`Invalid --limit value (expected integer 1..2000): ${values.limit}`);
  }

  return {
    dryRun: Boolean(values['dry-run']),
    delayMs: Math.round(delayMs),
    limit,
    includeAll: Boolean(values.all),
    tripId: values.trip ? values.trip.trim() : null,
    help: Boolean(values.help),
  };
}

export function coordinatePairKey(row) {
  const dlng = Number(row.depot_lng);
  const dlat = Number(row.depot_lat);
  const slng = Number(row.site_lng);
  const slat = Number(row.site_lat);
  if (![dlng, dlat, slng, slat].every(Number.isFinite)) return null;
  return `${dlng.toFixed(5)},${dlat.toFixed(5)}->${slng.toFixed(5)},${slat.toFixed(5)}`;
}

export function parseOrsGeojsonSummary(payload) {
  const props = payload?.features?.[0]?.properties;
  const summary = props?.summary;
  const segments = Array.isArray(props?.segments) ? props.segments : [];
  const distMeters = Number(summary?.distance);
  const durSeconds = Number(summary?.duration);
  if (!Number.isFinite(distMeters) || !Number.isFinite(durSeconds) || distMeters < 0 || durSeconds < 0) {
    throw new Error('Unexpected ORS GeoJSON response: missing properties.summary distance/duration');
  }
  const firstSegDur = segments.length ? Number(segments[0]?.duration) : NaN;
  const oneWaySeconds = Number.isFinite(firstSegDur) && firstSegDur >= 0 ? firstSegDur : durSeconds / 2;
  return {
    route_km: Math.round((distMeters / 1000) * 100) / 100,
    drive_hours: Math.round((oneWaySeconds / 3600) * 1000) / 1000,
  };
}

function sleep(ms) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callSupabaseRpc(supabaseUrl, serviceRoleKey, fnName, args) {
  const url = `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/rpc/${fnName}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`RPC ${fnName} failed (${res.status}): ${text}`);
  }
  return text ? JSON.parse(text) : null;
}

async function fetchOrsRoundTrip({ depotLat, depotLng, siteLat, siteLng, orsKey, supabaseUrl, anonKey, userJwt }) {
  const coordinates = [
    [Number(depotLng), Number(depotLat)],
    [Number(siteLng), Number(siteLat)],
    [Number(depotLng), Number(depotLat)],
  ];
  const body = { coordinates };

  const requestRoute = async () => {
    if (orsKey) {
      return fetch(ORS_UPSTREAM_URL, {
        method: 'POST',
        headers: {
          Authorization: orsKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    }
    return fetch(`${supabaseUrl.replace(/\/+$/, '')}/functions/v1/ors`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${userJwt}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        path: 'v2/directions/driving-car/geojson',
        body,
      }),
    });
  };

  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await requestRoute();
    const text = await res.text();
    if (res.ok) {
      return parseOrsGeojsonSummary(JSON.parse(text));
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 2) {
      const retryAfter = Number(res.headers.get('Retry-After'));
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2500 * (attempt + 1);
      await sleep(waitMs);
      continue;
    }
    throw new Error(`ORS HTTP ${res.status}: ${text}`);
  }
  throw new Error('ORS retries exhausted');
}

function printUsage() {
  console.log(`Usage: node scripts/backfill-stage5-circles-ors.mjs [options]

Options:
  --dry-run        Calculate routes via ORS without writing changes to the DB
  --delay-ms=MS    Delay between external ORS requests in ms (default: ${DEFAULT_DELAY_MS})
  --limit=N        Max circles to process (default: 200, max: 2000)
  --all            Recompute all non-cancelled circles (default: only route_source='haversine')
  --trip=UUID      Limit to a single trip_id
  -h, --help       Show this help

Required environment variables:
  SUPABASE_URL
  SUPABASE_SERVICE_ROLE_KEY
  Plus EITHER ORS_KEY OR (SUPABASE_ANON_KEY + SUPABASE_USER_JWT)
`);
}

export async function runBackfill(options, env = process.env) {
  const supabaseUrl = (env.SUPABASE_URL || '').trim();
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const orsKey = (env.ORS_KEY || '').trim();
  const anonKey = (env.SUPABASE_ANON_KEY || '').trim();
  const userJwt = (env.SUPABASE_USER_JWT || '').trim();

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  }
  if (!orsKey && (!anonKey || !userJwt)) {
    throw new Error('Missing ORS_KEY (or SUPABASE_ANON_KEY + SUPABASE_USER_JWT for /functions/v1/ors)');
  }

  const rows = await callSupabaseRpc(supabaseUrl, serviceRoleKey, 'fin_stage5_circles_to_backfill', {
    p_limit: options.limit,
    p_include_all: options.includeAll,
    p_trip_id: options.tripId,
  });

  const list = Array.isArray(rows) ? rows : [];
  const pairCache = new Map();
  const stats = {
    total: list.length,
    updated: 0,
    dryRunPlanned: 0,
    orsCalls: 0,
    cacheHits: 0,
    skipped: 0,
    failed: 0,
  };

  for (const row of list) {
    const key = coordinatePairKey(row);
    if (!key) {
      stats.skipped += 1;
      continue;
    }

    try {
      let route = pairCache.get(key);
      if (route) {
        stats.cacheHits += 1;
      } else {
        if (stats.orsCalls > 0) {
          await sleep(options.delayMs);
        }
        route = await fetchOrsRoundTrip({
          depotLat: row.depot_lat,
          depotLng: row.depot_lng,
          siteLat: row.site_lat,
          siteLng: row.site_lng,
          orsKey,
          supabaseUrl,
          anonKey,
          userJwt,
        });
        pairCache.set(key, route);
        stats.orsCalls += 1;
      }

      if (options.dryRun) {
        stats.dryRunPlanned += 1;
        console.log(
          `[dry-run] circle=${row.circle_id} trip=${row.trip_id} km=${route.route_km} drive_h=${route.drive_hours} (${key})`,
        );
      } else {
        await callSupabaseRpc(supabaseUrl, serviceRoleKey, 'fin_stage5_circle_route_apply', {
          p_circle_id: row.circle_id,
          p_route_km: route.route_km,
          p_drive_hours: route.drive_hours,
          p_route_source: 'ors',
        });
        stats.updated += 1;
        console.log(
          `[applied] circle=${row.circle_id} trip=${row.trip_id} km=${route.route_km} drive_h=${route.drive_hours}`,
        );
      }
    } catch (err) {
      stats.failed += 1;
      console.error(`[error] circle=${row.circle_id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  console.log('Summary:', JSON.stringify(stats));
  return stats;
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  try {
    const options = parseCliOptions();
    if (options.help) {
      printUsage();
      process.exit(0);
    }
    const stats = await runBackfill(options);
    if (stats.failed > 0) process.exit(1);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
