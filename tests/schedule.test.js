import { describe, it, expect } from 'vitest';
import { dayIso, dayMs, isWorkday, dayWindow } from '../src/core/schedule.js';

// Рабочий календарь графика. 2026-09-07 — понедельник, 09-12 — суббота, 09-13 — воскресенье.
const S = { dayStart: 7, dayEnd: 15, toleranceH: 0, weekend: [0,6], staffDay: {} };

describe('дни недели', () => {
  it('суббота и воскресенье — не рабочие', () => {
    expect(isWorkday(dayMs('2026-09-11'))).toBe(true);
    expect(isWorkday(dayMs('2026-09-12'))).toBe(false);
    expect(isWorkday(dayMs('2026-09-13'))).toBe(false);
  });
  it('dayIso обратен dayMs', () => {
    expect(dayIso(dayMs('2026-09-10'))).toBe('2026-09-10');
    expect(dayMs('')).toBeNull();
  });
});

describe('рабочее окно дня', () => {
  it('без своей строки — окно компании, в выходной — закрыто', () => {
    expect(dayWindow('ivan','2026-09-09',S)).toMatchObject({start:7,end:15,tol:0,ceiling:15});
    expect(dayWindow('ivan','2026-09-12',S)).toBeNull();
  });
  it('учитывает индивидуальное окно',()=>{
    const X={...S,staffDay:{'ivan|2026-09-09':{start_h:8,end_h:16,tol_h:2}}};
    expect(dayWindow('ivan','2026-09-09',X)).toMatchObject({start:8,end:16,tol:2,ceiling:18});
  });
  it('открывает конкретный выходной только явным индивидуальным окном',()=>{
    const X={...S,staffDay:{'ivan|2026-09-13':{start_h:7,end_h:16,tol_h:1}}};
    expect(dayWindow('ivan','2026-09-12',X)).toBeNull();
    expect(dayWindow('ivan','2026-09-13',X)).toMatchObject({start:7,end:16,ceiling:17});
  });
  it('закрытый день (отсутствие) и запрошенный конец дня',()=>{
    const X={...S,staffDay:{'ivan|2026-09-09':{start_h:0,end_h:0},'ivan|2026-09-10':{proposed_end_h:17}}};
    expect(dayWindow('ivan','2026-09-09',X)).toBeNull();
    expect(dayWindow('ivan','2026-09-10',X)).toMatchObject({start:7,end:15,proposedEnd:17});
  });
});
