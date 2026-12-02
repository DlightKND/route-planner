import { describe, it, expect, vi } from 'vitest';
import { telHref, navHref, geoSearch, geoReverse } from '../src/app/geocoder.js';

describe('app/geocoder', () => {
  it('normalizes phone links and Google Maps navigation links safely', () => {
    expect(telHref('+38 (050) 123-45-67')).toBe('tel:+380501234567');
    expect(telHref('   ')).toBe('');
    expect(telHref('abc')).toBe('');
    expect(navHref(50.4501, 30.5234)).toBe('https://www.google.com/maps/dir/?api=1&destination=50.450100,30.523400&travelmode=driving');
    expect(navHref(null, 30.5)).toBe('');
    expect(navHref('bad', 30.5)).toBe('');
  });

  it('handles Nominatim search success, 429 rate-limit, and reverse geocoding', async () => {
    const fetchOk = vi.fn(async () => ({ ok: true, status: 200, json: async () => [{ lat: '50.45', lon: '30.52', display_name: 'Киев' }] }));
    const res = await geoSearch('Киев', 5, { fetchImpl: fetchOk, gapMs: 0 });
    expect(res).toHaveLength(1);
    expect(res[0].display_name).toBe('Киев');

    const fetch429 = vi.fn(async () => ({ ok: false, status: 429 }));
    await expect(geoSearch('Киев', 5, { fetchImpl: fetch429, gapMs: 0 })).rejects.toThrow('слишком часто');

    const fetchRev = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ address: { road: 'Крещатик', house_number: '1', city: 'Киев' } }) }));
    expect(await geoReverse(50.45, 30.52, { fetchImpl: fetchRev, gapMs: 0 })).toBe('Крещатик, 1, Киев');
  });
});
