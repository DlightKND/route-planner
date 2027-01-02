import { describe, it, expect } from 'vitest';
import { serviceForecast, addBusinessDays, serviceState, planLevels, levelAt } from '../src/core/equipment-service.js';
import { customerSummary, serviceLabel, serviceTag, worksByEquipment, hoursText, diffText } from '../src/customer-page.js';

describe('serviceForecast', () => {
  const model = { service_interval_hours: 1500 };
  it('estimates by shifts when there are no readings', () => {
    const f = serviceForecast({ last_service: '2026-03-02' }, { model, shiftHours: 9, today: '2026-10-05' });
    expect(f.src).toBe('estimate');
    expect(f.dueDate).toBe(addBusinessDays('2026-03-02', 1500 / 9));
    expect(f.state).toBe('soon');
    expect(f.days).toBe(16);
  });
  const levels = [{ id: 'to3', name: 'ТО-3', interval_hours: 1000, interval_months: 24 }, { id: 'to1', name: 'ТО-1', interval_hours: 250 }, { id: 'to2', name: 'ТО-2', interval_hours: 500, interval_months: 12 }];
  it('counts the next mark from the recorded service and picks the level that divides it', () => {
    const readings = [{ taken_on: '2026-08-01', moto_hours: 980, kind: 'service' }, { taken_on: '2026-09-20', moto_hours: 1200, kind: 'reading' }];
    const f = serviceForecast({ last_service: '2026-08-01' }, { model: {}, levels, readings, today: '2026-10-05' });
    expect(f.baseHours).toBe(1000); expect(f.dueHours).toBe(1250); expect(f.level.name).toBe('ТО-1');
    expect(f.src).toBe('unit'); expect(Math.round(f.nowMh)).toBe(1266); expect(f.state).toBe('overdue');
    const next = serviceForecast({}, { model: {}, levels, readings: [{ taken_on: '2026-09-01', moto_hours: 1255, kind: 'service' }, { taken_on: '2026-10-01', moto_hours: 1300 }], today: '2026-10-05' });
    expect(next.dueHours).toBe(1500); expect(next.level.name).toBe('ТО-2');
    expect(levelAt(planLevels({}, levels), 2000).name).toBe('ТО-3');
  });
  it('takes the calendar term when it comes first', () => {
    const readings = [{ taken_on: '2025-09-01', moto_hours: 1000, kind: 'service' }, { taken_on: '2025-09-02', moto_hours: 1000.5 }, { taken_on: '2025-09-03', moto_hours: 1001 }];
    const f = serviceForecast({}, { model: {}, levels, readings, today: '2026-10-05' });
    expect(f.byCalendar).toBe(true); expect(f.dueDate).toBe('2026-09-01'); expect(f.state).toBe('overdue');
  });
  it('returns null without an interval and labels states', () => {
    expect(serviceForecast({}, { model: {} })).toBeNull();
    expect(serviceState(-1)).toBe('overdue'); expect(serviceState(30)).toBe('soon'); expect(serviceState(31)).toBe('ok');
    expect(serviceLabel({ days: -42, state: 'overdue' }).text).toBe('просрочено 42 дн');
    expect(serviceLabel(null).state).toBe('unknown');
  });
});

describe('customerSummary', () => {
  const jobs = [
    { id: 'j1', status: 'open', created_at: '2026-09-10T10:00:00Z', equipment_id: 'e1', due_date: '2026-10-10' },
    { id: 'j2', status: 'done', created_at: '2026-07-01T10:00:00Z', equipment_id: 'e1' },
    { id: 'j3', status: 'done', created_at: '2024-01-01T10:00:00Z', equipment_id: 'e2' }
  ];
  const orders = [{ id: 'o2', job_id: 'j2', equipment_id: 'e1', fin_summary: {
    works: [
      { id: 'w1', title: 'Диагностика', norm_hours: 3, plan_man_hours: 3, fact_man_hours: 4.5, status: 'done' },
      { id: 'w2', title: 'Замена насоса', norm_hours: 2, status: 'voided' }
    ],
    materials: [{ id: 'm1', title: 'Масло', unit: 'л', qty_plan: 4, qty_fact: 4 }]
  } }];
  const visits = [{ job_id: 'j2', started_at: '2026-07-02T08:00:00Z' }];
  const trips = [{ id: 't1', order_ids: ['o2'], finished_at: '2026-07-03T16:00:00Z' }, { id: 't2', order_ids: ['o9'], finished_at: '2026-08-01T16:00:00Z' }];
  const equipment = [{ id: 'e1', model: 'Grundfos CR 32', serial: '4471' }, { id: 'e2', model: 'ШУ-2' }];
  it('counts the period, norm and fact without voided works, trips and ranks works and parts', () => {
    const s = customerSummary({ jobs, orders, visits, trips, equipment, period: 'year', today: '2026-10-05', forecast: e => e.id === 'e1' ? { state: 'overdue' } : { state: 'soon' } });
    expect(s.jobs).toBe(2); expect(s.closed).toBe(1); expect(s.open).toBe(1); expect(s.visits).toBe(1);
    expect(s.norm).toBe(3); expect(s.fact).toBe(4.5);
    expect(s.trips).toBe(1); expect(s.lastTrip).toBe('2026-07-03T16:00:00Z');
    expect(s.overdue).toBe(1); expect(s.soon).toBe(1); expect(s.units).toBe(2);
    expect(s.topWorks[0]).toMatchObject({ label: 'Диагностика', n: 1, hours: 3 });
    expect(s.parts[0]).toMatchObject({ label: 'Масло', n: 4, unit: 'л' });
    expect(s.months).toHaveLength(12); expect(s.months.at(-1).key).toBe('2026-10');
    expect(s.openJobs.map(j => j.id)).toEqual(['j1']);
    expect(customerSummary({ jobs, period: 'all', today: '2026-10-05' }).jobs).toBe(3);
    expect(customerSummary({ jobs, today: '2026-10-05' }).fact).toBeNull();
  });
  it('groups works by the equipment of the order and keeps jobs without equipment apart', () => {
    const rows = worksByEquipment({ jobs: [...jobs, { id: 'j4', status: 'done' }], orders: [...orders, { id: 'o4', job_id: 'j4', fin_summary: { works: [{ id: 'w4', title: 'Осмотр', norm_hours: 1 }] } }], equipment });
    expect(rows.map(r => [r.title, r.norm, r.fact, r.works.length])).toEqual([['Grundfos CR 32', 3, 4.5, 1], ['Без техники', 1, null, 1]]);
  });
  it('labels service and hours for the rows', () => {
    expect(serviceTag(null)).toMatchObject({ text: 'Нет плана ТО' });
    expect(serviceTag({ days: -3, state: 'overdue' }).tone).toBeTruthy();
    expect(hoursText(null)).toBe('—');
    expect(diffText(3, 4.5)).toMatchObject({ text: expect.stringMatching(/^\+/), tone: 'bad' });
    expect(diffText(3, 2).tone).toBe('good'); expect(diffText(null, 2).text).toBe('');
  });
});
