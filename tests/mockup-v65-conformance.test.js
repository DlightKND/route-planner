import { Window } from 'happy-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { getInfoHintsVisible, installInfoHints, setInfoHintsVisible } from '../src/info-hints.js';
import { crewLabel, metadataList } from '../src/workflow-meta.js';
import { relatedTable, relatedWorkPreview, wireRelatedTable } from '../src/workflow-related-table.js';

const windows = [];
function makeWindow(html = '') {
  const win = new Window();
  windows.push(win);
  win.document.body.innerHTML = html;
  return win;
}

afterEach(async () => {
  await Promise.all(windows.splice(0).map(win => win.happyDOM.close()));
});

describe('mockup v65 conformance', () => {
  it('persists Show Hints toggle state and syncs data-hide-hints on documentElement', () => {
    const win = makeWindow('<input type="checkbox" id="toggleInfoHints" checked>');
    const doc = win.document;
    installInfoHints(doc, win);
    expect(getInfoHintsVisible(win)).toBe(true);
    expect(doc.documentElement.dataset.hideHints).toBe('false');

    const toggle = doc.getElementById('toggleInfoHints');
    toggle.checked = false;
    toggle.dispatchEvent(new win.Event('change', { bubbles: true }));
    expect(getInfoHintsVisible(win)).toBe(false);
    expect(doc.documentElement.dataset.hideHints).toBe('true');

    setInfoHintsVisible(true, doc, win);
    expect(toggle.checked).toBe(true);
    expect(doc.documentElement.dataset.hideHints).toBe('false');
  });

  it('renders multi-person crew metadata as an interactive button and single person as plain text', () => {
    const html = metadataList([
      ['Команда', crewLabel(['Анна', 'Борис']), 'Анна, Борис'],
      ['Ответственный', crewLabel(['Анна']), 'Анна']
    ]);
    const win = makeWindow(html);
    const triggers = win.document.querySelectorAll('button.workflow-crew-trigger[data-crew-list]');
    expect(triggers).toHaveLength(1);
    expect(triggers[0].textContent).toBe('2 инженера');
    expect(triggers[0].dataset.crewList).toBe('Анна, Борис');
  });

  it('persists nested work preview disclosure open state across table re-renders', () => {
    const win = makeWindow('<div id="box"></div>');
    const box = win.document.getElementById('box');
    const items = [
      { id: 'w1', kind: 'work', title: 'Осмотр', planned_qty: 2, done_qty: 1, unit: 'ч', planned_labor_hours: 2 },
      { id: 'p1', kind: 'material', parent_work_id: 'w1', title: 'Уплотнитель', planned_qty: 1, done_qty: 1, unit: 'шт' }
    ];
    const render = () => {
      box.innerHTML = relatedTable({
        idPrefix: 't',
        title: 'Задания',
        searchLabel: 'Поиск',
        placeholder: 'Поиск',
        columns: ['Задание', 'Исполнители', 'Сроки', 'Состояние'],
        empty: 'Нет',
        rows: [{
          id: 'o1',
          label: 'задание №1',
          search: 'осмотр',
          works: 1,
          cells: ['Задание 1', 'Анна', '05.10', 'В работе'],
          actions: '',
          detail: relatedWorkPreview(items, { open: '<button type="button">Открыть</button>' })
        }]
      });
      wireRelatedTable(box, 'user:persist-test');
    };
    render();
    box.querySelector('[data-related-toggle]').click();
    const nested = box.querySelector('details.related-work-preview[data-work-preview-id="w1"]');
    expect(nested).toBeTruthy();
    nested.open = true;
    nested.dispatchEvent(new win.Event('toggle'));

    render();
    const restored = box.querySelector('details.related-work-preview[data-work-preview-id="w1"]');
    expect(restored.open).toBe(true);
  });
});
