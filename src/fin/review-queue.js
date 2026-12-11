import { finDate, finEsc, finMoneyTable } from './format.js';
import { finOperationId, parseFinError } from './errors.js';

// Этап 8: очередь перепроверки. Всё, что закрыто по старым правилам,
// проходит заново в порядке «выезд → его задания → заявка». Старые итоги
// взяты из резервной копии 04.12, новые считает сервер.

const KIND_LABEL = { trip: 'Выезд', task: 'Задание', job: 'Заявка' };
const SECTIONS = [
  ['trip', 'Выезды', 'Примите выезд заново: стоянки, ночи и деление по заданиям.'],
  ['task', 'Задания', 'Распределите часы в «Приёмке факта» и закройте задание.'],
  ['job', 'Заявки', 'Снимаются сами, когда закрыты все задания заявки.']
];

let openIds = { trip: new Set(), task: new Set(), job: new Set() };

export async function refreshReviewIds(db) {
  try {
    const { data, error } = await db.rpc('fin_review_open_ids');
    if (error) throw error;
    openIds = {
      trip: new Set((data?.trip || []).map(String)),
      task: new Set((data?.task || []).map(String)),
      job: new Set((data?.job || []).map(String))
    };
  } catch (e) {
    openIds = { trip: new Set(), task: new Set(), job: new Set() };
  }
  return openIds;
}

export function isUnderReview(kind, id) {
  return !!id && !!openIds[kind]?.has(String(id));
}

export function reviewBadgeHTML(kind, id) {
  return isUnderReview(kind, id)
    ? '<span class="fin-review-badge" title="Закрыто по старым правилам — пройдите заново">На перепроверке</span>'
    : '';
}

// Бейдж рядом с заголовком карточки (выезд, заявка).
export function placeReviewBadge(anchor, kind, id) {
  if (!anchor) return;
  const key = `finReviewBadge-${kind}`;
  let badge = document.getElementById(key);
  if (!isUnderReview(kind, id)) { badge?.remove(); return; }
  if (!badge) {
    badge = document.createElement('span');
    badge.id = key;
    badge.className = 'fin-review-badge';
    badge.title = 'Закрыто по старым правилам — пройдите заново';
    badge.textContent = 'На перепроверке';
  }
  if (anchor.nextSibling !== badge) anchor.after(badge);
}

function label(item) {
  const head = item.number != null ? `${KIND_LABEL[item.kind]} №${item.number}` : KIND_LABEL[item.kind];
  return item.title ? `${head} · ${item.title}` : head;
}

function diffChip(value, currency, costLike = false) {
  const n = Number(value);
  if (value == null || !Number.isFinite(n)) return '';
  if (Math.abs(n) < 0.005) return '<span class="fin-review-diff">без изменений</span>';
  const cls = (n > 0) !== costLike ? 'is-up' : 'is-down';
  return `<span class="fin-review-diff ${cls}">${finEsc((n > 0 ? '+' : '') + finMoneyTable(n, currency))}</span>`;
}

function moneyRow(title, before, after, diff, currency, costLike = false) {
  return `<div class="fin-review-money-row"><dt>${finEsc(title)}</dt><dd>
      <span>${finEsc(finMoneyTable(before, currency))}</span><span aria-hidden="true">→</span><span class="sr-only">стало</span>
      <strong>${finEsc(finMoneyTable(after, currency))}</strong>${diffChip(diff, currency, costLike)}</dd></div>`;
}

export function reviewItemNotes(item) {
  const x = item.extra || {};
  const notes = [];
  if (x.error) notes.push(`Не удалось посчитать: ${x.error}`);
  if (item.kind === 'trip') {
    if (x.stays_undecided > 0) notes.push(`Не решено стоянок: ${x.stays_undecided}`);
    if (x.issues > 0) notes.push(`Проблем с делением: ${x.issues}`);
  }
  if (item.kind === 'task' && item.rereview) {
    if (x.unaccepted_trips > 0) notes.push(`Не принято выездов: ${x.unaccepted_trips}`);
    if (x.unfinished_works > 0) notes.push(`Работ без факта: ${x.unfinished_works}`);
  }
  if (item.kind === 'job') notes.push(`Закрыто заданий: ${x.tasks_closed ?? 0} из ${x.tasks_total ?? 0}`);
  return notes;
}

// Порядок прохождения: сначала выезды, потом задания, потом заявки.
export function reviewNextStep(items) {
  for (const [kind] of SECTIONS) {
    const first = (items || []).find(i => i.kind === kind && i.rereview);
    if (first) return first;
  }
  return (items || [])[0] || null;
}

function canResolve(item) {
  if (!item.rereview) return true;
  if (item.kind === 'job') return Number(item.extra?.tasks_total || 0) === Number(item.extra?.tasks_closed || 0);
  return false;
}

function itemHTML(item, currency) {
  const legacy = item.legacy || {};
  const fresh = item.new || {};
  const diff = item.diff || {};
  const notes = reviewItemNotes(item);
  const actions = [];
  if (item.kind === 'trip') {
    actions.push(`<button type="button" class="fin-btn fin-btn-xs" data-review-accept="${finEsc(item.entity_id)}">Принять выезд</button>`);
    actions.push(`<a class="fin-link-btn" href="#/trip/${encodeURIComponent(item.entity_id)}/economy">Открыть</a>`);
  } else if (item.kind === 'task') {
    actions.push(`<button type="button" class="fin-btn fin-btn-xs" data-review-task="${finEsc(item.entity_id)}">${item.rereview ? 'Приёмка факта' : 'Открыть задание'}</button>`);
  } else {
    actions.push(`<a class="fin-link-btn" href="#/job/${encodeURIComponent(item.entity_id)}">Открыть заявку</a>`);
  }
  if (canResolve(item)) {
    actions.push(`<button type="button" class="fin-btn fin-btn-ghost fin-btn-xs" data-review-resolve="${finEsc(item.flag_id)}">Проверено</button>`);
  }
  const money = item.legacy || item.new ? `<dl class="fin-review-money" aria-label="Было → стало">
      ${moneyRow('Выручка', legacy.revenue, fresh.revenue, diff.revenue, currency)}
      ${moneyRow('Себестоимость', legacy.cost, fresh.cost, diff.cost, currency, true)}
    </dl>` : '';
  return `<li class="fin-review-item" data-review-flag="${finEsc(item.flag_id)}" data-review-kind="${finEsc(item.kind)}">
    <div class="fin-review-head">
      <div><strong>${finEsc(label(item))}</strong>${item.date ? ` <span class="fin-muted">${finEsc(finDate(item.date))}</span>` : ''}
        <p class="fin-review-reason">${finEsc(item.reason)}</p></div>
    </div>
    ${money}
    ${notes.length ? `<ul class="fin-review-notes">${notes.map(n => `<li>${finEsc(n)}</li>`).join('')}</ul>` : ''}
    <div class="fin-review-actions">${actions.join('')}</div>
  </li>`;
}

export const REVIEW_FILTERS = [['all', 'Все'], ['job', 'Заявки'], ['task', 'Задания'], ['trip', 'Выезды']];

function filtersHTML(items, filter) {
  return `<div class="fin-review-filters" role="group" aria-label="Раздел очереди">${REVIEW_FILTERS.map(([key, title]) => {
    const count = key === 'all' ? items.length : items.filter(i => i.kind === key).length;
    return `<button type="button" class="chip" data-review-filter="${key}" aria-pressed="${key === filter}">${finEsc(title)} <span class="fin-muted">${count}</span></button>`;
  }).join('')}</div>`;
}

// Короткая сводка для статистики: сколько осталось и ссылка на страницу очереди.
export function reviewSummaryHTML(view) {
  const open = Number(view?.open ?? (view?.items || []).length);
  const total = Number(view?.total ?? open);
  return `<div class="fin-card fin-review fin-review-summary" data-fin-surface data-fin-review-summary>
    <div class="fin-card-head"><div><h3 class="fin-card-title">Перепроверка</h3>
      <p class="fin-card-sub">${open ? `На перепроверке ${open} из ${total}.` : 'Всё, что было закрыто по старым правилам, перепроверено.'}</p></div>
      ${open ? '<button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-review-open-queue>Открыть очередь</button>' : ''}</div></div>`;
}

export function reviewQueueHTML(view, { currency = 'грн', error = '', filter = null } = {}) {
  const all = view?.items || [];
  const items = filter && filter !== 'all' ? all.filter(i => i.kind === filter) : all;
  const open = Number(view?.open ?? items.length);
  const total = Number(view?.total ?? items.length);
  const head = `<div class="fin-card-head"><div>
      <h3 class="fin-card-title">Перепроверка</h3>
      <p class="fin-card-sub">${open ? `Осталось ${open} из ${total}. Порядок: выезд → его задания → заявка.` : 'Всё, что было закрыто по старым правилам, перепроверено.'}</p>
    </div></div>`;
  const err = error ? `<p class="fin-field-error" role="alert">${finEsc(error)}</p>` : '';
  const chips = filter && all.length ? filtersHTML(all, filter) : '';
  if (!items.length) {
    const empty = all.length ? '<p class="fin-muted fin-review-empty">В этом разделе нет записей на перепроверке.</p>' : '';
    return `<div class="fin-card fin-review" data-fin-surface data-fin-review>${head}${chips}${err}${empty}</div>`;
  }
  const sections = SECTIONS.map(([kind, title, hint]) => {
    const list = items.filter(i => i.kind === kind);
    if (!list.length) return '';
    return `<section class="fin-review-section" data-review-section="${kind}">
      <h4>${finEsc(title)} <span class="fin-muted">${list.length}</span></h4>
      <p class="fin-muted">${finEsc(hint)}</p>
      <ul class="fin-review-list">${list.map(i => itemHTML(i, currency)).join('')}</ul>
    </section>`;
  }).join('');
  return `<div class="fin-card fin-review" data-fin-surface data-fin-review>${head}${chips}${err}${sections}</div>`;
}

export function mountReviewQueue({ root, db, currency = 'грн', onAcceptTrip = null, onOpenTask = null, onChanged = null, filter: initialFilter = null, onFilter = null } = {}) {
  let filter = initialFilter;
  let view = null;
  let error = '';
  let busy = false;
  let destroyed = false;

  function render() {
    if (destroyed || !root) return;
    root.innerHTML = view ? reviewQueueHTML(view, { currency, error, filter }) : '<div class="shim" role="status" aria-label="Загрузка очереди перепроверки"></div>';
    root.querySelectorAll('[data-review-filter]').forEach(b => { b.onclick = () => { filter = b.dataset.reviewFilter; onFilter?.(filter); render(); }; });
    root.querySelectorAll('[data-review-accept]').forEach(b => { b.onclick = () => run(async () => { await onAcceptTrip?.(b.dataset.reviewAccept); }); });
    root.querySelectorAll('[data-review-task]').forEach(b => { b.onclick = () => onOpenTask?.(b.dataset.reviewTask); });
    root.querySelectorAll('[data-review-resolve]').forEach(b => { b.onclick = () => run(() => resolve(b.dataset.reviewResolve)); });
  }

  async function run(fn) {
    if (busy) return;
    busy = true;
    error = '';
    try { await fn(); await load(); onChanged?.(); } catch (e) { error = parseFinError(e).message; render(); } finally { busy = false; }
  }

  async function resolve(flagId) {
    const { error: e } = await db.rpc('fin_review_resolve', { p_operation_id: finOperationId('review'), p_flag_id: flagId, p_note: null });
    if (e) throw e;
  }

  async function load() {
    try {
      const { data, error: e } = await db.rpc('fin_review_queue');
      if (e) throw e;
      view = data || { items: [], open: 0, total: 0 };
    } catch (e) {
      view = view || { items: [], open: 0, total: 0 };
      error = parseFinError(e).message;
    }
    render();
    return view;
  }

  render();
  return { load, destroy() { destroyed = true; } };
}
