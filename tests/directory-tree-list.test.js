import { Window } from 'happy-dom';
import { describe, it, expect, afterEach } from 'vitest';
import { treeHTML, branchKeys, treeTag, wireTree } from '../src/directory/tree.js';
import { createDirectoryList, byText, byDesc, byAsc, thenBy, low, hit } from '../src/directory/list.js';

const windows = [];
afterEach(async () => { await Promise.all(windows.splice(0).map(w => w.happyDOM.close())); });
const dom = html => { const win = new Window(); windows.push(win); win.document.body.innerHTML = html; return win.document; };

const nodes = [{
  key: 'all', title: 'Весь каталог', root: true, sub: '3 модели', cells: ['7'],
  children: [
    { key: 'f1', title: 'Дровокол', cells: ['2'], menu: '<button data-x>⋯</button>', children: [{ key: 'm1', title: 'RCA 400', attr: 'data-open="m1"', cells: ['1'] }] },
    { key: 'f2', title: 'Насос', cells: ['<span class="dt-none">—</span>'] }
  ]
}];

describe('Дерево раздела', () => {
  it('рисует только раскрытые ветки, корень с меткой и линии у вложенных строк', () => {
    const html = treeHTML({ label: 'Каталог', nameLabel: 'Модель', columns: [{ label: 'В парке' }], nodes, open: new Set(['all']) });
    const doc = dom(html);
    const rows = [...doc.querySelectorAll('tr.dt-row')];
    expect(rows.map(r => r.dataset.treeKey)).toEqual(['all', 'f1', 'f2']);
    expect(rows[0].classList.contains('is-root')).toBe(true);
    expect(rows[1].querySelector('.dt-elbow')).not.toBeNull();
    expect(rows[1].querySelector('[data-tree-toggle]').getAttribute('aria-expanded')).toBe('false');
    expect(rows[2].querySelector('.dt-chev.is-none')).not.toBeNull();
    expect(rows[1].querySelector('td[data-label="В парке"]').textContent).toBe('2');
    expect(doc.querySelector('[data-tree-all="open"]')).not.toBeNull();
  });
  it('открывает запись кнопкой и отдаёт ключи веток для «Развернуть всё»', () => {
    const doc = dom(treeHTML({ label: 'К', nameLabel: 'М', nodes, open: new Set(['all', 'f1']) }));
    expect(doc.querySelector('button.dt-link[data-open="m1"]').textContent).toContain('RCA 400');
    expect(branchKeys(nodes)).toEqual(['all', 'f1']);
    expect(treeTag('Скоро', 'warning')).toContain('data-ui-tone="warning"');
    expect(treeHTML({ label: 'К', nameLabel: 'М', nodes: [], open: new Set(), empty: '<p>Пусто</p>' })).toContain('<p>Пусто</p>');
  });
  it('стрелка раскрывает ветку, «Свернуть всё» оставляет корень', () => {
    const doc = dom('<div id="h"></div>'), host = doc.getElementById('h'), open = new Set(['all']);
    const paint = () => { host.innerHTML = treeHTML({ label: 'К', nameLabel: 'М', nodes, open }); };
    paint();
    wireTree(host, { open, keys: () => branchKeys(nodes), keep: () => ['all'], paint });
    wireTree(host, { open, keys: () => [], paint: () => { throw new Error('второй раз не вешается'); } });
    host.querySelector('[data-tree-toggle="f1"]').click();
    expect(host.querySelectorAll('tr.dt-row')).toHaveLength(4);
    host.querySelector('[data-tree-all="close"]').click();
    expect([...open]).toEqual(['all']);
    host.querySelector('[data-tree-all="open"]').click();
    expect([...open].sort()).toEqual(['all', 'f1']);
  });
});

describe('Список раздела', () => {
  const section = () => dom(`<section class="dp"><span data-dp-summary></span><details class="dp-menu"><summary><span class="dp-filter-count" data-dp-filter-count></span></summary><select data-dir-sort></select><button data-dp-apply></button><button data-dp-reset>Сбросить</button></details><label class="dp-search"><input></label><div class="dp-chips"></div><div class="dp-body"></div></section>`).querySelector('section');
  const records = [{ id: 'a', name: 'Бета', open: 2 }, { id: 'b', name: 'Альфа', open: 0 }, { id: 'c', name: 'Гамма', open: 1 }];
  const cfg = el => ({
    section: el, key: 'test', label: 'Клиенты', forms: ['клиент', 'клиента', 'клиентов'],
    chips: [{ key: 'open', label: 'С открытыми', test: r => r.open > 0, tone: 'warning' }],
    sorts: [{ key: 'attention', label: 'Сначала с заявками', compare: byDesc(r => r.open) }, { key: 'name', label: 'По названию', compare: byText(r => r.name) }],
    columns: [{ label: 'Клиент', cls: 'dp-c-main' }], row: r => ({ id: r.id, cells: [r.name] }), search: (r, q) => hit(q, r.name),
    none: { title: 'Клиентов нет' }
  });
  const names = el => [...el.querySelectorAll('tbody tr')].map(tr => tr.textContent.trim());

  it('сортирует первым выбором, фильтрует чипом и ищет', () => {
    const el = section(), list = createDirectoryList(cfg(el));
    list.render(records);
    expect(names(el)).toEqual(['Бета', 'Гамма', 'Альфа']);
    expect(el.querySelector('[data-dp-summary]').textContent).toBe('3 клиента');
    el.querySelector('[data-dp-chip="open"]').click();
    expect(names(el)).toEqual(['Бета', 'Гамма']);
    const input = el.querySelector('.dp-search input'); input.value = 'гам'; input.dispatchEvent(new el.ownerDocument.defaultView.Event('input'));
    expect(names(el)).toEqual(['Гамма']);
  });
  it('помнит сортировку, считает её в значке фильтров и сбрасывает', () => {
    const el = section(), list = createDirectoryList(cfg(el));
    list.render(records);
    const sel = el.querySelector('[data-dir-sort]');
    expect([...sel.options].map(o => o.value)).toEqual(['attention', 'name']);
    sel.value = 'name'; sel.dispatchEvent(new el.ownerDocument.defaultView.Event('change'));
    expect(names(el)).toEqual(['Альфа', 'Бета', 'Гамма']);
    expect(el.querySelector('.dp-filter-count').textContent).toBe('1');
    const again = section();
    again.ownerDocument.defaultView.localStorage.setItem('dlight.directory.test', JSON.stringify({ sort: 'name', chip: 'open' }));
    const other = createDirectoryList(cfg(again)); other.render(records);
    expect(other.sort()).toBe('name'); expect(other.chip()).toBe('open');
    other.reset();
    expect(other.sort()).toBe('attention'); expect(other.chip()).toBe('all');
  });
  it('пишет пустое состояние без записей и с фильтром', () => {
    const el = section(), list = createDirectoryList(cfg(el));
    list.render([]);
    expect(el.querySelector('.dp-body').textContent).toContain('Клиентов нет');
    list.setChip('open'); list.render([{ id: 'x', name: 'Дельта', open: 0 }]);
    expect(el.querySelector('.dp-body').textContent).toContain('«С открытыми»');
  });
  it('сравнения: по-русски, свежие первыми, пустые в конце, цепочка', () => {
    expect(['б', 'а', 'в'].sort(byText(x => x))).toEqual(['а', 'б', 'в']);
    expect(['2026-01-01', '2026-03-01'].sort(byDesc(x => x))).toEqual(['2026-03-01', '2026-01-01']);
    expect([null, 3, 1].sort(byAsc(x => x))).toEqual([1, 3, null]);
    expect([{ a: 1, b: 'б' }, { a: 1, b: 'а' }].sort(thenBy(byAsc(x => x.a), byText(x => x.b))).map(x => x.b)).toEqual(['а', 'б']);
    expect(low('ЁЖ')).toBe('ёж');
  });
  it('модуль грузится через import() — без экспорта then', async () => {
    const m = await import('../src/directory/list.js');
    expect('then' in m).toBe(false);
  });
});
