import { describe, it, expect } from 'vitest';
import { parseMaterials, fmtMaterials, parseManuals, fmtManuals } from '../src/app/work-catalog-admin.js';
import { isNetErr } from '../src/app/offline-store.js';
import { emLabel } from '../src/app/equipment-models-admin.js';
import { avoidActive, createAvoidZones } from '../src/app/avoid-zones.js';
import { createRescheduleUI } from '../src/app/reschedule-modal.js';
import { isAvoidLimit, orsErrMsg, withLegs, legsOf, sumLeg, ptKey, pairLegs, mergeFeatures } from '../src/app/ors-routing.js';
import { ACTIVE_JOB } from '../src/app/client-edit-modal.js';

describe('Phase 5 extracted app modules', () => {
  it('round-trips catalog materials and manuals cleanly', () => {
    const mats = parseMaterials('Фильтр; 2; шт\nМасло гидравлическое; 10.5; л\n\n');
    expect(mats).toEqual([
      { name: 'Фильтр', qty: 2, unit: 'шт' },
      { name: 'Масло гидравлическое', qty: 10.5, unit: 'л' }
    ]);
    expect(fmtMaterials(mats)).toBe('Фильтр;2;шт\nМасло гидравлическое;10.5;л');

    const manuals = parseManuals('Схема ТО | https://example.com/to.pdf\nhttps://example.com/only-url');
    expect(manuals).toEqual([
      { name: 'Схема ТО', url: 'https://example.com/to.pdf' },
      { name: 'https://example.com/only-url', url: 'https://example.com/only-url' }
    ]);
    expect(fmtManuals(manuals)).toBe('Схема ТО|https://example.com/to.pdf\nhttps://example.com/only-url|https://example.com/only-url');
  });

  it('classifies transient network errors accurately for offline queueing', () => {
    expect(isNetErr(new Error('Failed to fetch'))).toBe(true);
    expect(isNetErr(new Error('NetworkError when attempting to fetch'))).toBe(true);
    expect(isNetErr(new Error('Превышен таймаут соединения'))).toBe(true);
    expect(isNetErr(new Error('permission denied for table jobs'))).toBe(false);
  });

  it('formats equipment model labels cleanly with or without manufacturer', () => {
    expect(emLabel({ manufacturer: 'Palfinger', model: 'PK 15500' })).toBe('Palfinger PK 15500');
    expect(emLabel({ manufacturer: '', model: 'КМУ-100' })).toBe('КМУ-100');
  });

  it('filters expired avoid-zones and computes total active area', () => {
    expect(avoidActive({ until: null }, '2026-06-01')).toBe(true);
    expect(avoidActive({ until: '2026-06-01' }, '2026-06-01')).toBe(true);
    expect(avoidActive({ until: '2026-05-31' }, '2026-06-01')).toBe(false);

    const zones = [
      { id: 'z1', lat: 50.0, lng: 36.2, r: 1000, until: null },
      { id: 'z2', lat: 50.1, lng: 36.3, r: 500, until: '2026-05-01' }
    ];
    const az = createAvoidZones({
      $: () => null,
      esc: s => String(s),
      getZones: () => zones,
      todayISO: () => '2026-06-01',
      turf: () => null
    });
    expect(az.active().map(z => z.id)).toEqual(['z1']);
    expect(az.areaKm2()).toBeCloseTo(Math.PI, 4);
  });

  it('renders reschedule banner actions according to trip write permission', () => {
    const req = { id: 'r1', trip_id: 't1', new_from: '2026-07-01', new_to: '2026-07-03', reason: 'Дождь', profiles: { full_name: 'Иван' } };
    const mgr = createRescheduleUI({
      $: () => null,
      esc: s => String(s),
      byTrip: () => ({ t1: req }),
      canWriteTrip: () => true
    });
    const eng = createRescheduleUI({
      $: () => null,
      esc: s => String(s),
      byTrip: () => ({ t1: req }),
      canWriteTrip: () => false
    });
    expect(mgr.banner({ id: 't1' })).toContain('data-rok="r1"');
    expect(mgr.banner({ id: 't1' })).toContain('data-rno="r1"');
    expect(eng.banner({ id: 't1' })).toContain('data-rcancel="r1"');
    expect(eng.banner({ id: 't2' })).toBe('');
  });

  it('classifies ORS errors and merges/pairs multi-leg route features accurately', () => {
    expect(isAvoidLimit('Route with avoid areas must not be greater than 150 km')).toBe(true);
    expect(isAvoidLimit('No routable point')).toBe(false);
    expect(orsErrMsg(429, '')).toContain('лимит запросов ORS');
    expect(orsErrMsg(403, '{"error":"staff only"}')).toBe('staff only');
    expect(orsErrMsg(400, '{"error":{"message":"Route with avoid areas must not be greater than 150"}}')).toContain('150 км');

    const f1 = { properties: { summary: { distance: 12000, duration: 900 } }, geometry: { coordinates: [[36.0, 50.0], [36.1, 50.1]] } };
    const f2 = { properties: { summary: { distance: 8000, duration: 600 } }, geometry: { coordinates: [[36.1, 50.1], [36.2, 50.2]] } };
    const merged = mergeFeatures([f1, f2]);
    expect(merged.geometry.coordinates).toEqual([[36.0, 50.0], [36.1, 50.1], [36.2, 50.2]]);
    expect(sumLeg(merged)).toEqual({ km: 20, h: 1500 / 3600 });

    const stops = [{ lat: 50, lng: 36 }, { lat: 50.1, lng: 36.1 }, { lat: 50.2, lng: 36.2 }];
    const paired = pairLegs(legsOf(merged), stops);
    expect(paired).toHaveLength(2);
    expect(paired[0].a).toBe(ptKey(stops[0]));
    expect(paired[1].b).toBe(ptKey(stops[2]));
    expect(withLegs({ total: 20 }, paired).legs[0]).toEqual({ km: 12, h: 0.25, a: '50.00000,36.00000', b: '50.10000,36.10000' });
  });

  it('identifies active vs closed/deleted jobs consistently', () => {
    expect(ACTIVE_JOB({ status: 'open', deleted_at: null })).toBe(true);
    expect(ACTIVE_JOB({ status: 'in_progress', deleted_at: null })).toBe(true);
    expect(ACTIVE_JOB({ status: 'done', deleted_at: null })).toBe(false);
    expect(ACTIVE_JOB({ status: 'cancelled', deleted_at: null })).toBe(false);
    expect(ACTIVE_JOB({ status: 'open', deleted_at: '2026-01-01T00:00:00Z' })).toBe(false);
  });
});
