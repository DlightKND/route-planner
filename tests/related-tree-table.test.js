import { Window } from 'happy-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { RELATED_SEARCH_FROM, relatedStatus, relatedTable, relatedTone, relatedWorkRows, wireRelatedTable } from '../src/workflow-related-table.js';

const windows = [];
function mount(options) {
  const win = new Window();
  windows.push(win);
  win.document.body.innerHTML = '<div id="box"></div>';
  const box = win.document.getElementById('box');
  box.innerHTML = relatedTable(options);
  wireRelatedTable(box, 'tree-test:' + options.idPrefix);
  return box;
}

afterEach(async () => {
  await Promise.all(windows.splice(0).map(win => win.happyDOM.close()));
});

const summary = {
  works: [
    { id: 'w1', title: 'Диагностика', norm_hours: 6, plan_man_hours: 6, status: 'done', team_size: 1 },
    { id: 'w2', title: 'Замена насоса', norm_hours: 4, plan_man_hours: 8, status: 'planned', team_size: 2, warranty: true }
  ],
  materials: [{ work_id: 'w2', title: 'Насос', unit: 'шт', qty_plan: 1 }],
  plan_man_hours: 14
};

const row = (n, extra = {}) => ({
  id: 'o' + n,
  label: 'задание №' + n,
  search: 'задание ' + n + (n === 3 ? ' насос' : ''),
  sums: { 4: n * 2 },
  cells: ['Задание №' + n, 'Анна', '05.10', '2', String(n * 2), relatedStatus('В работе', relatedTone('in_progress'))],
  actions: '',
  children: relatedWorkRows(summary, { planCell: 3, statusCell: 4, columns: 5 }),
  ...extra
});

const columns = ['Задание', 'Исполнители', 'Сроки', 'Работы', 'План, чел·ч', 'Состояние'];

describe('related tree table', () => {
  it('hides search in short lists and opens work rows under the task', () => {
    const box = mount({ idPrefix: 'short', title: 'Задания', searchLabel: 'Найти задание', placeholder: '', columns, empty: '—', numeric: [3, 4], sums: { 4: 'чел·ч' }, rows: [row(1), row(2)] });
    expect(box.querySelector('[data-related-search]').closest('[hidden]')).toBeTruthy();
    const children = [...box.querySelectorAll('tr[data-related-child="short-o1"]')];
    expect(children.length).toBeGreaterThanOrEqual(3);
    expect(children.every(child => child.hidden)).toBe(true);
    box.querySelector('[data-related-for="short-o1"]').click();
    expect(children.every(child => !child.hidden)).toBe(true);
    expect(box.querySelectorAll('tr[data-related-child="short-o2"]:not([hidden])')).toHaveLength(0);
    // Последняя работа закрывает рейку; материалы — уровень ниже.
    expect(children[0].querySelector('.related-rails i.own.more')).toBeTruthy();
    expect(children.some(child => child.textContent.includes('Материалы'))).toBe(true);
    expect(children[0].querySelector('.related-child-name').textContent).toContain('Диагностика');
    expect(box.querySelector('tfoot [data-related-sum="4"]').textContent).toContain('6');
    expect(box.querySelector('tfoot [data-related-sum="4"]').textContent).toContain('чел·ч');
  });

  it('shows search from the threshold and filters main rows with their children', () => {
    const rows = Array.from({ length: RELATED_SEARCH_FROM }, (_, i) => row(i + 1));
    const box = mount({ idPrefix: 'long', title: 'Задания', searchLabel: 'Найти задание', placeholder: '', columns, empty: '—', numeric: [3, 4], sums: { 4: 'чел·ч' }, rows });
    const input = box.querySelector('[data-related-search]');
    expect(input.closest('[hidden]')).toBeNull();
    box.querySelector('[data-related-for="long-o3"]').click();
    input.value = 'насос';
    input.dispatchEvent(new input.ownerDocument.defaultView.Event('input'));
    const visible = [...box.querySelectorAll('[data-related-row]')].filter(tr => !tr.hidden);
    expect(visible.map(tr => tr.dataset.relatedKey)).toEqual(['long-o3']);
    expect(box.querySelectorAll('tr[data-related-child="long-o3"]:not([hidden])').length).toBeGreaterThan(0);
    input.value = 'нет такого';
    input.dispatchEvent(new input.ownerDocument.defaultView.Event('input'));
    expect(box.querySelector('[data-related-empty]').hidden).toBe(false);
    expect(box.querySelectorAll('tr[data-related-child]:not([hidden])')).toHaveLength(0);
  });

  it('maps task states to tones', () => {
    expect(relatedTone('completed')).toBe('ok');
    expect(relatedTone('review')).toBe('part');
    expect(relatedTone('draft')).toBe('none');
    expect(relatedStatus('<b>', 'ok')).toBe('<span class="related-status tone-ok">&lt;b&gt;</span>');
  });
});
