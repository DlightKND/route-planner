// Общие компоненты экрана «План/факт» по макету v17: сводка «План / Факт»,
// переключатель «Диаграммы / Таблицы», карточка показателей, раскрываемая
// разбивка и компактная таблица с фильтром перерасхода. Только разметка —
// данные приходят с сервера (fin_*_view), расчётов здесь нет.

export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tableNumber = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const round2 = v => Math.round(Number(v) * 100) / 100;
const isNum = v => v != null && v !== '' && Number.isFinite(Number(v));

// Неизвестное значение — «—», а не ноль.
export const tableValue = (value, unit = '') => isNum(value) ? tableNumber.format(Number(value)) + (unit ? ' ' + unit : '') : '—';
export const wholeValue = (value, unit = '') => isNum(value) ? Math.round(Number(value)).toLocaleString('ru-RU') + (unit ? ' ' + unit : '') : '—';
const shortValue = value => isNum(value) ? Number(value).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) : '—';

export const stat = (label, unit, plan, fact, options = {}) => ({ label, unit, plan, fact, ...options });

const MODE_KEY = 'dlight.fin.compareMode';
export function compareMode(screen) {
  try {
    const saved = globalThis.localStorage?.getItem(`${MODE_KEY}.${screen}`);
    if (saved === 'charts' || saved === 'tables') return saved;
  } catch { /* storage unavailable */ }
  return globalThis.matchMedia?.('(max-width: 760px)')?.matches ? 'tables' : 'charts';
}
export function setCompareMode(mode, screen) {
  try { globalThis.localStorage?.setItem(`${MODE_KEY}.${screen}`, mode); } catch { /* storage unavailable */ }
}

export function badge(label, tone = '') {
  return `<span class="fin-pf-tag${tone ? ' is-' + tone : ''}">${esc(label)}</span>`;
}

export function card(title, body, { actions = '', cls = '', anchor = '' } = {}) {
  return `<section class="fin-pf-card ${cls}"${anchor ? ` data-fin-anchor="${esc(anchor)}"` : ''}>
    <header class="fin-pf-card-head"><h2>${esc(title)}</h2>${actions ? `<div class="fin-pf-actions">${actions}</div>` : ''}</header>${body}</section>`;
}

export function situation(text, action = '') {
  return `<section class="fin-pf-card fin-pf-situation" role="status"><strong>${esc(text)}</strong>${action}</section>`;
}

// Две карточки: План и Факт (Приход / Расход). partial — факт ещё неполный.
export function moneyOverview(plan, fact, { partial = false, expense = 'Расход', currency = 'грн' } = {}) {
  const panel = (key, title, values) => `<section class="fin-pf-card fin-pf-money" data-fin-money="${key}">
      <header><h2>${title}</h2>${key === 'fact' && partial ? badge('Данные неполные', 'attention') : ''}</header>
      <dl>${[['revenue', 'Приход'], ['cost', expense]].map(([metric, label]) =>
        `<div><dt>${label}</dt><dd>${esc(wholeValue(values?.[metric], currency))}</dd></div>`).join('')}</dl>
    </section>`;
  return `<div class="fin-pf-overview">${panel('plan', 'План', plan)}${panel('fact', 'Факт', fact)}</div>`;
}

export function compareToolbar(mode = compareMode()) {
  return `<div class="fin-pf-toolbar"><div class="fin-pf-switch" role="group" aria-label="Представление план/факта">${
    [['charts', 'Диаграммы'], ['tables', 'Таблицы']].map(([key, label]) =>
      `<button type="button" data-fin-compare="${key}" aria-pressed="${key === mode}">${label}</button>`).join('')}</div></div>`;
}

export function statDelta({ plan, fact, unit, partial }) {
  if (partial || !isNum(plan) || !isNum(fact)) return '—';
  if (!Number(plan)) return '—';
  const change = round2((Number(fact) - Number(plan)) / Math.abs(Number(plan)) * 100);
  return (change > 0 ? '+' : '') + tableValue(change) + '%';
}

function statValue(row, value) {
  return ['дн.', 'ноч.'].includes(row.unit) ? wholeValue(value) : tableValue(value);
}

export function statTable(title, groups) {
  const rows = list => list.map(row => `<tr${row.total ? ' class="fin-pf-stat-total"' : ''}>
      <th scope="row">${esc(row.label)} <small>${esc(row.unit)}</small></th>
      <td>${esc(statValue(row, row.plan))}</td><td class="fin-pf-stat-fact">${esc(statValue(row, row.fact))}</td>
      <td class="fin-pf-stat-delta">${esc(statDelta(row))}</td></tr>`).join('');
  return `<div class="fin-pf-stat-wrap"><table class="fin-pf-stat-table" aria-label="${esc(title)}">
      <colgroup><col class="fin-pf-col-label"><col><col><col class="fin-pf-col-delta"></colgroup>
      <thead><tr><th scope="col">Показатель</th><th scope="col">План</th><th scope="col">Факт</th><th scope="col"><abbr title="Отклонение факта от плана">Δ</abbr></th></tr></thead>
      ${groups.map(group => `<tbody>${group.title ? `<tr class="fin-pf-stat-group"><th colspan="4" scope="rowgroup">${esc(group.title)}</th></tr>` : ''}${rows(group.rows)}</tbody>`).join('')}
    </table></div>`;
}

export function statCharts(rows) {
  return `<div class="fin-pf-charts">${rows.map(row => {
    const max = Math.max(Math.abs(Number(row.plan) || 0), Math.abs(Number(row.fact) || 0), 1);
    const bar = (kind, label, value) => `<div class="fin-pf-bar-row"><span>${label}</span>
        <span class="fin-pf-track" aria-hidden="true"><i class="is-${kind}${Number(value) < 0 ? ' is-negative' : ''}" style="width:${isNum(value) ? Math.abs(Number(value)) / max * 100 : 0}%"></i></span>
        <strong>${esc(['грн', 'км'].includes(row.unit) ? wholeValue(value) : shortValue(value))}</strong></div>`;
    return `<section class="fin-pf-chart" aria-label="${esc(row.label)}: план ${esc(shortValue(row.plan))}, факт ${esc(shortValue(row.fact))}">
        <h3>${esc(row.label)}</h3><small>${esc(row.unit)}</small>
        <div class="fin-pf-bars">${bar('plan', 'План', row.plan)}${bar('fact', 'Факт', row.fact)}</div></section>`;
  }).join('')}</div>`;
}

export function statSummary(title, rows, mode = compareMode()) {
  return mode === 'charts' ? statCharts(rows) : statTable(title, [{ rows }]);
}

export function detail(title, body, { key = '', open = false, side = '' } = {}) {
  return `<details class="fin-pf-detail"${key ? ` data-fin-detail="${esc(key)}"` : ''}${open ? ' open' : ''}>
    <summary><span>${esc(title)}</span>${side ? `<span class="fin-pf-detail-side">${esc(side)}</span>` : ''}</summary>
    <div class="fin-pf-detail-body">${body}</div></details>`;
}

export function compactPair(plan, fact, unit = '') {
  return `<span class="fin-pf-pair"><span aria-label="План ${esc(tableValue(plan, unit))}">${esc(tableValue(plan, unit))}</span><strong aria-label="Факт ${esc(tableValue(fact, unit))}">${esc(tableValue(fact, unit))}</strong></span>`;
}

export function compactDelta(planned, actual, unit = 'грн') {
  if (!isNum(actual)) return '—';
  const diff = round2(Number(actual) - Number(planned || 0));
  return `<span class="${diff > 0 ? 'fin-pf-over' : ''}">${diff > 0 ? '+' : ''}${esc(tableValue(diff, unit))}</span>`;
}

// rows: [{values:[html,...], over:boolean}] — первая ячейка строки — заголовок.
export function compactTable(title, labels, rows) {
  return `<div class="fin-pf-compact-scroll" tabindex="0" role="region" aria-label="${esc(title)}">
    <table class="fin-pf-compact"><thead><tr>${labels.map(label => `<th scope="col">${esc(label)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(row => `<tr${row.over ? ' class="is-over"' : ''}>${row.values.map((value, i) => i ? `<td>${value}</td>` : `<th scope="row">${value}</th>`).join('')}</tr>${row.details ? `<tr class="fin-pf-expanded" hidden><td colspan="${labels.length}">${row.details}</td></tr>` : ''}`).join('')}</tbody>
    </table></div>`;
}

export function attentionToggle(active, count) {
  return `<button type="button" class="fin-pf-chip" data-fin-attention aria-pressed="${active}">Внимание · перерасход (${count})</button>`;
}

export function note(text) {
  return `<p class="fin-pf-note">${esc(text)}</p>`;
}

export function empty(text) {
  return `<p class="fin-pf-empty">${esc(text)}</p>`;
}
