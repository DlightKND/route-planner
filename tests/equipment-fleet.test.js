import { describe, it, expect } from 'vitest';
import { fleetRows, fleetCounts, fleetFilter } from '../src/equipment-fleet.js';

const points = [
  { id: 'p1', name: 'Насосная', customer_id: 'c1' },
  { id: 'p2', name: 'Склад', customer_id: null },
  { id: 'base', name: 'Депо', is_base: true },
  { id: 'gone', name: 'Удалённый', deleted_at: '2026-01-01' }
];
const customers = [{ id: 'c1', name: 'Водоканал' }];
const equipment = [
  { id: 'e1', client_id: 'p1', model: 'NC-200', model_id: 'm1', serial: '4471' },
  { id: 'e2', client_id: 'p1', model: 'Самодельный прицеп', model_id: null, serial: '' },
  { id: 'e3', client_id: 'p2', model: 'Кран 5.72', model_id: 'm2', serial: 'A-1' },
  { id: 'e4', client_id: 'base', model: 'Машина депо', model_id: 'm1' },
  { id: 'e5', client_id: 'gone', model: 'Потерянная', model_id: 'm1' },
  { id: 'e6', client_id: 'p1', model: 'Списанная', model_id: 'm1', deleted_at: '2026-02-02' }
];
const forecast = e => ({ e1: { days: -3, state: 'overdue', dueDate: '2026-10-02' }, e3: { days: 12, state: 'soon', dueDate: '2026-10-17' } }[e.id] || null);

describe('Парк техники', () => {
  const rows = fleetRows({ points, equipment, customers, forecast, openJob: e => e.id === 'e3' ? { id: 'j1', number: 7 } : null });

  it('берёт только живую технику на живых объектах, без депо', () => {
    expect(rows.map(r => r.id)).toEqual(['e1', 'e3', 'e2']);
  });
  it('подписывает клиента и объект, первыми — просроченное ТО', () => {
    expect(rows[0]).toMatchObject({ customer: 'Водоканал', point: 'Насосная', nextState: 'overdue', due: true });
    expect(rows[1]).toMatchObject({ customer: '', point: 'Склад', nextState: 'soon', job: { number: 7 } });
  });
  it('считает пробелы в данных', () => {
    expect(fleetCounts(rows)).toEqual({ due: 2, overdue: 1, nomodel: 1, noserial: 1 });
  });
  it('фильтрует по быстрым фильтрам и ищет по клиенту, объекту, модели и номеру', () => {
    expect(fleetFilter(rows, { quick: 'due' }).map(r => r.id)).toEqual(['e1', 'e3']);
    expect(fleetFilter(rows, { quick: 'overdue' }).map(r => r.id)).toEqual(['e1']);
    expect(fleetFilter(rows, { quick: 'nomodel' }).map(r => r.id)).toEqual(['e2']);
    expect(fleetFilter(rows, { q: 'водо' }).map(r => r.id)).toEqual(['e1', 'e2']);
    expect(fleetFilter(rows, { q: '4471' }).map(r => r.id)).toEqual(['e1']);
    expect(fleetFilter(rows, { q: 'склад' }).map(r => r.id)).toEqual(['e3']);
  });
});
