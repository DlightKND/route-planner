import { finDate, finEsc, finMoneyTable } from './format.js';
import { finOperationId, parseFinError } from './errors.js';
import { counted, plural, recHTML, stateHTML, valueHTML } from '../dispatcher/section.js';
import { createStatusList } from '../dispatcher/lists.js';

import {entityCode,codeSearchText} from '../entity-codes.js';
// Этап 8: очередь перепроверки. Всё, что закрыто по старым правилам,
// проходит заново в порядке «выезд → его задания → заявка». Старые итоги
// взяты из резервной копии 04.12, новые считает сервер.

const KIND_LABEL = { trip: 'Выезд', task: 'Задание', job: 'Заявка' };
const CODE_KIND = { trip: 'trip', task: 'order', job: 'job' };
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

// Сколько записей ждёт перепроверки — число у вкладки «Перепроверка».
export function reviewOpenCount() {
  return openIds.trip.size + openIds.task.size + openIds.job.size;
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

export const REVIEW_FILTERS = [['all', 'Все'], ['job', 'Заявки'], ['task', 'Задания'], ['trip', 'Выезды']];
const KIND_STATUSES = [
  { key: 'job', label: 'Заявки', empty: 'Заявок на перепроверке нет' },
  { key: 'task', label: 'Задания', empty: 'Заданий на перепроверке нет' },
  { key: 'trip', label: 'Выезды', empty: 'Выездов на перепроверке нет' }
];
const RECORD_FORMS = ['запись', 'записи', 'записей'];
const HINT = Object.fromEntries(SECTIONS.map(([kind, , hint]) => [kind, hint]));

function moneyText(title, diff, currency, legacy, fresh) {
  const n = Number(diff);
  if (legacy == null && fresh == null) return '';
  if (diff == null || !Number.isFinite(n)) return title + ' ' + finMoneyTable(fresh ?? legacy, currency);
  if (Math.abs(n) < 0.005) return title + ' без изменений';
  return title + ' ' + (n > 0 ? '+' : '') + finMoneyTable(n, currency);
}

// Строка перепроверки (шаблон раздела диспетчера): запись, что сделать, было → стало и действия.
export function reviewRow(item, currency = 'грн') {
  const legacy = item.legacy || {}, fresh = item.new || {}, diff = item.diff || {}, notes = reviewItemNotes(item);
  const head = item.number != null || item.entity_id ? `${KIND_LABEL[item.kind]} ${entityCode(CODE_KIND[item.kind], { id: item.entity_id, number: item.number })}` : KIND_LABEL[item.kind];
  const sub = [item.title, item.date ? 'закрыто ' + finDate(item.date) + ' по старым правилам' : 'закрыто по старым правилам'].filter(Boolean).join(' · ');
  const actions = [];
  if (item.kind === 'trip') actions.push(`<button type="button" class="btn sm" data-review-accept="${finEsc(item.entity_id)}">Принять выезд</button>`);
  else if (item.kind === 'task') actions.push(`<button type="button" class="btn sm" data-review-task="${finEsc(item.entity_id)}">${item.rereview ? 'Приёмка факта' : 'Открыть задание'}</button>`);
  if (canResolve(item)) actions.push(`<button type="button" class="btn sm ghost" data-review-resolve="${finEsc(item.flag_id)}">Проверено</button>`);
  const revenue = moneyText('Выручка', diff.revenue, currency, legacy.revenue, fresh.revenue), cost = moneyText('себестоимость', diff.cost, currency, legacy.cost, fresh.cost);
  return {
    id: item.flag_id,
    attrs: ` data-review-flag="${finEsc(item.flag_id)}" data-review-kind="${finEsc(item.kind)}"`,
    cells: [recHTML({ title: head, open: `data-review-open="${finEsc(item.flag_id)}"`, sub: finEsc(sub) }),
      stateHTML(KIND_LABEL[item.kind], 'info', notes.length ? notes.join(' · ') : (item.reason || HINT[item.kind] || ''), notes.length ? 'warning' : ''),
      revenue || cost ? valueHTML(revenue || '—', cost) : '—'],
    meta: [KIND_LABEL[item.kind], item.date ? finDate(item.date) : '', notes[0] || ''].filter(Boolean).join(' · '),
    action: actions.join('')
  };
}

export function mountReviewQueue({ section, db, currency = 'грн', onAcceptTrip = null, onOpenTask = null, onOpen = null, onChanged = null, filter: initialFilter = null, onFilter = null } = {}) {
  let view = null;
  let busy = false;
  let destroyed = false;
  const search = section.querySelector('input[type=search]'), alert = section.querySelector('[data-queue-error]');
  const find = id => (view?.items || []).find(item => item.flag_id === id);
  const list = createStatusList({ section, key: 'queue', label: 'Перепроверка', statuses: KIND_STATUSES, forms: RECORD_FORMS, single: true,
    columns: [{ label: 'Запись' }, { label: 'Что сделать', cls: 'dp-c-state' }, { label: 'Было → стало' }],
    status: item => item.kind, sortKey: item => String(item._order).padStart(6, '0'), row: item => reviewRow(item, currency), card: item => reviewRow(item, currency),
    open: id => { const item = find(id); if (item) onOpen?.(item); },
    onChip: key => onFilter?.(key),
    none: { title: 'Перепроверять нечего', text: 'Всё, что было закрыто по старым правилам, перепроверено.' },
    reset: () => { if (search) search.value = ''; paint(); },
    after: box => {
      box.querySelectorAll('[data-review-accept]').forEach(b => { b.onclick = () => run(async () => { await onAcceptTrip?.(b.dataset.reviewAccept); }); });
      box.querySelectorAll('[data-review-task]').forEach(b => { b.onclick = () => onOpenTask?.(b.dataset.reviewTask); });
      box.querySelectorAll('[data-review-resolve]').forEach(b => { b.onclick = () => run(() => resolve(b.dataset.reviewResolve)); });
    } });
  if (initialFilter && initialFilter !== 'all') list.setChip(initialFilter);
  const onSearch = () => paint();
  search?.addEventListener('input', onSearch);

  function setError(text) { if (!alert) return; alert.hidden = !text; alert.textContent = text || ''; }

  function paint() {
    if (destroyed) return;
    if (!view) { list.loading('Загрузка очереди перепроверки…'); return; }
    const items = (view.items || []).map((item, i) => ({ ...item, _order: i }));
    const query = (search?.value || '').trim(), q = query.toLowerCase();
    const records = items.filter(item => !q || [KIND_LABEL[item.kind] + ' ' + codeSearchText(CODE_KIND[item.kind], { id: item.entity_id, number: item.number }), item.title, item.reason].filter(Boolean).join(' ').toLowerCase().includes(q));
    const open = Number(view.open ?? items.length), total = Number(view.total ?? items.length);
    list.render({ records, total: items.length, query,
      summary: open ? counted(open, RECORD_FORMS) + ' ' + plural(open, ['закрыта', 'закрыты', 'закрыты']) + ' по старым правилам' + (total > open ? ' · проверено ' + (total - open) + ' из ' + total : '') : 'Всё перепроверено' });
  }

  async function run(fn) {
    if (busy) return;
    busy = true;
    setError('');
    try { await fn(); await load(); onChanged?.(); } catch (e) { setError(parseFinError(e).message); } finally { busy = false; }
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
      setError('');
    } catch (e) {
      view = view || { items: [], open: 0, total: 0 };
      setError(parseFinError(e).message);
    }
    paint();
    return view;
  }

  paint();
  return { load, destroy() { destroyed = true; search?.removeEventListener('input', onSearch); } };
}
