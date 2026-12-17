export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tableNumber = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const round2 = v => Math.round(Number(v) * 100) / 100;
const isNum = v => v != null && v !== '' && Number.isFinite(Number(v));

// Неизвестное значение — «—», а не ноль.
export const tableValue = (value, unit = '') => isNum(value) ? tableNumber.format(Number(value)) + (unit ? ' ' + unit : '') : '—';
export const wholeValue = (value, unit = '') => isNum(value) ? Math.round(Number(value)).toLocaleString('ru-RU') + (unit ? ' ' + unit : '') : '—';
export const stat = (label, unit, plan, fact, options = {}) => ({ label, unit, plan, fact, ...options });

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

export function compactDelta(planned, actual, unit = 'грн') {
  if (!isNum(actual)) return '—';
  const diff = round2(Number(actual) - Number(planned || 0));
  return `<span class="${diff > 0 ? 'fin-pf-over' : ''}">${diff > 0 ? '+' : ''}${esc(tableValue(diff, unit))}</span>`;
}

export function empty(text) {
  return `<p class="fin-pf-empty">${esc(text)}</p>`;
}
