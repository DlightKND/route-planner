import { describe, it, expect } from 'vitest';
import { validatePresence } from '../src/core/trip-review.js';
import { presenceBounds } from '../src/core/trip-presence-recovery.js';
import { buildRecoveryPayload } from '../src/journal-settlement.js';

// Real trip #8 stay: 13.233 GPS + 61.417 + 9.7 recovery = 84.35000000000001 in float math.
const parts = [
  { key:'p1', side:'between', from:'2026-10-29T13:19:53.000Z', to:'2026-10-29T14:21:18.000Z', minutes:61.417 },
  { key:'p2', side:'between', from:'2026-10-29T14:24:38.000Z', to:'2026-10-29T14:34:20.000Z', minutes:9.7 },
];
const evidence = { version:1, recovery_parts:parts, gps_intervals:[
  { from:'2026-10-29T13:13:02.000Z', to:'2026-10-29T13:19:53.000Z' },
  { from:'2026-10-29T14:21:18.000Z', to:'2026-10-29T14:24:38.000Z' },
  { from:'2026-10-29T14:34:20.000Z', to:'2026-10-29T14:37:23.000Z' }] };
const stay = extra => ({ id:'s', job_id:'job', status:'approved', crew_ids:['a'], presence_evidence:evidence, ...extra });

describe('presence bounds tolerate float summation', () => {
  it('accepts full recovery even when the float sum overshoots the rounded max', () => {
    const b = presenceBounds(stay({}));
    const sum = b.gps + 61.417 + 9.7;
    expect(sum).toBeGreaterThan(b.max); // the original failure
    expect(() => validatePresence([stay({ minutes_mgr:sum, recovery_acceptance:{ p1:61.417, p2:9.7 } })])).not.toThrow();
  });
  it('still rejects a real change of the GPS part', () => {
    expect(() => validatePresence([stay({ minutes_mgr:5, recovery_acceptance:{ p1:0, p2:0 } })])).toThrow(/GPS-часть/);
  });
  it('settlement payload keeps three decimals so the server interval check matches', () => {
    const p = buildRecoveryPayload(stay({ recovery_acceptance:{ p1:10, p2:0 } }));
    expect(p.minutes_mgr).toBe(23.233);
  });
});

import { rejectedPresence } from '../src/journal-settlement.js';
describe('settlement «Не учитывать» on a GPS-backed stop', () => {
  it('keeps the trusted GPS minutes instead of 0', () => {
    expect(rejectedPresence(stay({}))).toEqual({ minutes_mgr:13.233, recovery_acceptance:{ p1:0, p2:0 } });
    expect(rejectedPresence({ id:'x' })).toEqual({ minutes_mgr:0 });
  });
});
