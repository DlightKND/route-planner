import { describe, it, expect } from 'vitest';
import { Window } from 'happy-dom';
import { linkGroup } from '../src/fin/linked-overview.js';

const task = (n, status) => ({ id: 't' + n, number: n, title: 'Задание ' + n, status, detail: 'Инженер', amount: 1000 * n });
const dom = html => { const w = new Window(); w.document.body.innerHTML = html; return w.document; };

describe('Связи обзора', () => {
  it('три записи и меньше — сразу записями, от действующих к закрытым, с суммой', () => {
    const doc = dom(linkGroup('tasks', { tasks: [task(1, 'done'), task(2, 'in_progress'), task(3, 'assigned')] }, false));
    expect(doc.querySelector('.lf-bar')).toBeNull();
    const rows = [...doc.querySelectorAll('.lf-record')];
    expect(rows.map(b => b.dataset.index)).toEqual(['1', '2', '0']);
    expect(rows[0].dataset.open).toBe('tasks');
    expect(rows[0].textContent).toMatch(/2\s000\sгрн/);
  });
  it('один статус у многих записей — записями, без полосы', () => {
    const doc = dom(linkGroup('tasks', { tasks: [1, 2, 3, 4, 5].map(n => task(n, 'done')) }, false));
    expect(doc.querySelector('.lf-bar')).toBeNull();
    expect(doc.querySelectorAll('.lf-record')).toHaveLength(5);
  });
  it('больше трёх записей в разных статусах — строки статусов, раскрытая показывает свои записи на месте', () => {
    const v = { tasks: [task(1, 'done'), task(2, 'done'), task(3, 'in_progress'), task(4, 'done')] };
    let doc = dom(linkGroup('tasks', v, false));
    expect(doc.querySelector('.lf-bar')).not.toBeNull();
    expect([...doc.querySelectorAll('.lf-row')].map(b => [b.dataset.state, b.getAttribute('aria-expanded')])).toEqual([['in_progress', 'false'], ['done', 'false']]);
    expect(doc.querySelector('.lf-row[data-state=done]').textContent).toMatch(/\+1/);
    doc = dom(linkGroup('tasks', v, false, new Set(['tasks:done'])));
    expect(doc.querySelectorAll('.lf-sub .lf-record')).toHaveLength(3);
    expect(doc.querySelector('.lf-row[data-state=done]').getAttribute('aria-expanded')).toBe('true');
    expect(dom(linkGroup('tasks', v, true)).querySelectorAll('.lf-record')).toHaveLength(4);
  });
  it('пустая группа называет, чего нет', () => {
    expect(dom(linkGroup('trips', { trips: [] }, false)).body.textContent).toContain('Выездов пока нет');
  });
});
