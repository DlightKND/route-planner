// Парк техники (19.12.2026): вся техника всех клиентов одним списком.
//
// Отвечает на вопросы «что где стоит» и «кому пора на ТО». Техника стоит на
// объекте (public.clients), объект принадлежит клиенту (public.customers).
// Здесь же видны пробелы в данных: техника без модели из каталога (для неё
// не посчитать ТО) и без серийного номера.
import { serviceLabel, serviceTag } from './customer-page.js';
import { badge, counted, dateText, recHTML, stateHTML, valueHTML } from './dispatcher/section.js';
import { createStatusList } from './dispatcher/lists.js';
import { createDirectoryList, byAsc, byDesc, byText, thenBy } from './directory/list.js';

import {jobCode} from './entity-codes.js';
export const FLEET_QUICK = [
  ['due', 'Пора на ТО'],
  ['overdue', 'Просрочено'],
  ['nomodel', 'Нет модели в каталоге'],
  ['noserial', 'Без серийного №']
];

const low = v => String(v || '').toLowerCase();

// Строки парка: только живая техника на живых объектах (депо не в счёт).
export function fleetRows({ points = [], equipment = [], customers = [], forecast = () => null, warrantyUntil = () => null, openJob = () => null }) {
  const byPoint = new Map(points.filter(p => !p.is_base && !p.deleted_at).map(p => [p.id, p]));
  const byCustomer = new Map(customers.map(c => [c.id, c]));
  return equipment.filter(e => !e.deleted_at && byPoint.has(e.client_id)).map(e => {
    const p = byPoint.get(e.client_id), c = p.customer_id ? byCustomer.get(p.customer_id) : null;
    const f = forecast(e), l = serviceLabel(f);
    return {
      ...e, pointId: p.id, point: p.name || '—', customerId: c?.id || null, customer: c?.name || '',
      forecast: f, hasPlan: !!f, next: f?.dueDate || null, nextDays: f ? f.days : null, nextText: l.text, nextState: l.state,
      warranty: warrantyUntil(e), job: openJob(e) || null,
      due: l.state === 'overdue' || l.state === 'soon', noModel: !e.model_id, noSerial: !String(e.serial || '').trim()
    };
  }).sort((a, b) => (a.nextDays ?? 1e9) - (b.nextDays ?? 1e9) || low(a.customer).localeCompare(low(b.customer), 'ru') || low(a.model).localeCompare(low(b.model), 'ru'));
}

export function fleetCounts(rows) {
  return {
    due: rows.filter(r => r.due).length, overdue: rows.filter(r => r.nextState === 'overdue').length,
    nomodel: rows.filter(r => r.noModel).length, noserial: rows.filter(r => r.noSerial).length
  };
}

export function fleetFilter(rows, { quick = '', q = '' } = {}) {
  const s = low(q).trim();
  return rows.filter(r => {
    if (quick === 'due' && !r.due) return false;
    if (quick === 'overdue' && r.nextState !== 'overdue') return false;
    if (quick === 'nomodel' && !r.noModel) return false;
    if (quick === 'noserial' && !r.noSerial) return false;
    return !s || [r.model, r.serial, r.kind, r.point, r.customer].some(v => low(v).includes(s));
  });
}

// Один модуль — два места: «Клиенты → Парк техники» (весь парк, фильтры
// и пробелы в данных) и «Диспетчер → Пора на ТО» (только то, чему пора,
// с действием строки — заявкой на ТО). Вкладка диспетчера собрана по шаблону
// раздела (src/dispatcher): шапка и панель — в index.html, здесь — строки.
const QUEUE_STATUSES = [
  { key: 'overdue', label: 'Просрочено', chipTone: 'warning', empty: 'Просроченного ТО нет' },
  { key: 'soon', label: 'В ближайшие 30 дней', empty: 'В ближайшие 30 дней ТО нет' }
];
const UNIT_FORMS = ['единица техники', 'единицы техники', 'единиц техники'];
const DAY_FORMS = ['день', 'дня', 'дней'];

export function createEquipmentFleet(ctx, opts = {}) {
  const { esc, $ } = ctx;
  const ids = { list: 'fleetList', search: 'fleetSearch', quick: 'fleetQuick', ...opts };
  const queue = !!opts.queue;
  const rows = () => fleetRows({
    points: ctx.points() || [], equipment: Object.values(ctx.eqByPoint() || {}).flat(), customers: ctx.customers() || [],
    forecast: ctx.forecast, warrantyUntil: ctx.warrantyUntil, openJob: ctx.openJob
  });
  const dueRows = () => rows().filter(r => r.due);

  // Фильтр из другого места (очередь «Пора на ТО» → весь парк).
  function setQuick(k) { if (queue) { queueList().setChip(QUEUE_STATUSES.some(st => st.key === k) ? k : 'all'); return; } fleet().setChip(FLEET_QUICK.some(([key]) => key === k) ? k : 'all'); }

  // ---------- «Пора на ТО»: строка техники ----------
  let serviceList = null;
  const find = id => dueRows().find(x => x.id === id);
  function queueRow(r) {
    const write = ctx.canWrite(), overdue = r.nextState === 'overdue', days = Math.abs(r.nextDays ?? 0);
    const state = overdue ? stateHTML('Просрочено', 'danger', 'на ' + counted(days, DAY_FORMS)) : stateHTML(r.nextDays === 0 ? 'Сегодня' : 'Через ' + counted(days, DAY_FORMS), 'warning');
    const action = r.job ? `<button type="button" class="btn sm ghost dp-act-wide" data-fl-request="${esc(r.id)}">Открыть заявку</button>`
      : write && r.hasPlan ? `<button type="button" class="btn sm dp-act-wide" data-fl-job="${esc(r.id)}">Создать заявку на ТО</button>` : '';
    return { id: r.id, action,
      cells: [recHTML({ title: r.model || 'Техника', open: `data-fl-open="${esc(r.id)}"`, sub: esc([r.serial ? '№ ' + r.serial : 'без серийного №', r.kind].filter(Boolean).join(' · ')) }), state,
        valueHTML(dateText(r.next) || '—', r.last_service ? 'последнее ' + dateText(r.last_service) : 'ТО не было'), valueHTML(r.customer || 'Без клиента', r.point), r.job ? esc(jobCode(r.job)) : '—'],
      meta: [r.customer || r.point, r.next ? 'ТО ' + dateText(r.next) : ''].filter(Boolean).join(' · ') };
  }
  const queueList = () => serviceList ||= createStatusList({ section: $('plService'), key: 'service', label: 'Пора на ТО', statuses: QUEUE_STATUSES, forms: UNIT_FORMS,
    columns: [{ label: 'Техника' }, { label: 'Статус', cls: 'dp-c-state' }, { label: 'ТО', cls: 'dp-c-nowrap' }, { label: 'Клиент и объект' }, { label: 'Заявка', cls: 'dp-c-num' }],
    status: r => r.nextState === 'overdue' ? 'overdue' : 'soon', sortKey: r => r.next || '', row: queueRow, card: queueRow,
    open: id => ctx.openEquipmentCard(id),
    none: { title: 'Сейчас никому не пора на ТО', text: 'Ни просрочек, ни сроков в ближайшие 30 дней.' },
    reset: () => { const search = $(ids.search); if (search) search.value = ''; render(); },
    after: box => {
      box.querySelectorAll('[data-fl-job]').forEach(b => { b.onclick = () => { const r = find(b.dataset.flJob); if (r) ctx.newMaintenanceJob(r.pointId, r.id); }; });
      box.querySelectorAll('[data-fl-request]').forEach(b => { b.onclick = () => { const r = find(b.dataset.flRequest); if (r?.job) ctx.openRequest(r.job.id); }; });
    } });

  async function renderQueue() {
    const list = queueList();
    try { await ctx.ensureCustomers(); } catch (e) { ctx.listLoadError($(ids.list), e, render); return; }
    const all = dueRows(), query = ($(ids.search)?.value || '').trim(), q = low(query);
    const records = all.filter(r => !q || [r.model, r.serial, r.kind, r.point, r.customer].some(v => low(v).includes(q)));
    const overdue = all.filter(r => r.nextState === 'overdue').length;
    list.render({ records, total: all.length, query, summary: [all.length ? counted(all.length, UNIT_FORMS) : '', overdue ? counted(overdue, ['просрочена', 'просрочены', 'просрочено']) : ''].filter(Boolean).join(' · ') });
  }

  // ---------- «Клиенты → Парк техники»: весь парк на шаблоне раздела ----------
  let fleetList = null;
  const findRow = id => rows().find(x => x.id === id);
  const fleet = () => fleetList ||= createDirectoryList({ section: $('catFleet'), key: 'fleet', label: 'Парк техники', forms: UNIT_FORMS,
    chips: [{ key: 'due', label: 'Пора на ТО', tone: 'warning', test: r => r.due }, { key: 'overdue', label: 'Просрочено', tone: 'danger', test: r => r.nextState === 'overdue' },
      { key: 'nomodel', label: 'Нет модели в каталоге', tone: 'warning', test: r => r.noModel }, { key: 'noserial', label: 'Без серийного №', test: r => r.noSerial }],
    sorts: [{ key: 'service', label: 'ближайшее ТО', compare: thenBy(byAsc(r => r.nextDays), byText(r => r.customer), byText(r => r.model)) },
      { key: 'customer', label: 'по клиенту', compare: thenBy(byText(r => r.customer || '\uffff'), byText(r => r.model)) },
      { key: 'model', label: 'по модели', compare: thenBy(byText(r => r.model), byText(r => r.serial)) },
      { key: 'recent', label: 'недавнее ТО', compare: thenBy(byDesc(r => r.last_service), byText(r => r.model)) }],
    search: (r, q) => [r.model, r.serial, r.kind, r.point, r.customer].some(v => low(v).includes(q)),
    columns: [{ label: 'Техника' }, { label: 'ТО', cls: 'dp-c-state' }, { label: 'Клиент и объект' }, { label: 'Последнее ТО', cls: 'dp-c-nowrap' }, { label: 'Гарантия до', cls: 'dp-c-nowrap' }],
    row: r => {
      const t = serviceTag(r.forecast), write = ctx.canWrite();
      const action = r.job ? `<button type="button" class="btn sm ghost" data-fl-request="${esc(r.id)}">Открыть заявку</button>` : write && r.hasPlan && r.due ? `<button type="button" class="btn sm" data-fl-job="${esc(r.id)}">Заявка на ТО</button>` : '';
      const gaps = r.noModel ? 'нет модели в каталоге — ТО не посчитать' : '';
      const jobNote = r.job ? `<small class="dp-note">заявка <span class="dp-code">${esc(jobCode(r.job))}</span> открыта</small>` : '';
      return { id: r.id, action,
        cells: [recHTML({ title: r.model || 'Техника', open: `data-fl-open="${esc(r.id)}"`, sub: esc([r.serial || 'без серийного №', r.kind].filter(Boolean).join(' · ')) }),
          badge(t.text, t.tone) + (t.note || gaps ? `<small class="dp-note${r.noModel ? ' is-warn' : ''}">${esc([t.note, gaps].filter(Boolean).join(' · '))}</small>` : '') + jobNote,
          (r.customerId ? `<button type="button" class="dp-link" data-fl-customer="${esc(r.customerId)}">${esc(r.customer)}</button>` : '<span>Без клиента</span>') + `<small>${esc(r.point)}</small>`,
          valueHTML(r.last_service ? dateText(r.last_service) : 'не было'), valueHTML(r.warranty ? dateText(r.warranty) : '—')],
        meta: [r.customer || r.point, r.next ? 'ТО ' + dateText(r.next) : ''].filter(Boolean).join(' · ') };
    },
    summary: all => { const c = fleetCounts(all); return [counted(all.length, UNIT_FORMS), c.due ? 'пора на ТО ' + c.due : '', c.nomodel ? c.nomodel + ' без модели' : ''].filter(Boolean).join(' · '); },
    none: { title: 'Техники пока нет', text: 'Её добавляют на странице клиента, на вкладке «Техника».' }, notFound: 'Техника не найдена',
    open: id => ctx.openEquipmentCard(id),
    after: box => {
      box.querySelectorAll('[data-fl-customer]').forEach(b => { b.onclick = () => ctx.openCustomerPage(b.dataset.flCustomer); });
      box.querySelectorAll('[data-fl-job]').forEach(b => { b.onclick = () => { const r = findRow(b.dataset.flJob); if (r) ctx.newMaintenanceJob(r.pointId, r.id); }; });
      box.querySelectorAll('[data-fl-request]').forEach(b => { b.onclick = () => { const r = findRow(b.dataset.flRequest); if (r?.job) ctx.openRequest(r.job.id); }; });
    } });

  async function render() {
    if (queue) return renderQueue();
    const box = $(ids.list); if (!box) return;
    try { await ctx.ensureCustomers(); } catch (e) { ctx.listLoadError(box, e, render); return; }
    fleet().render(rows());
  }

  const search = $(ids.search); if (search && queue) search.addEventListener('input', () => render());
  return { render, setQuick, rows, dueCount: () => dueRows().length, counts: () => fleetCounts(rows()) };
}
