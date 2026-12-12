import {
  esc, stat, compareMode, setCompareMode, moneyOverview, compareToolbar, statSummary, statTable,
  detail, card, compactTable, compactPair, note, empty, badge, wholeValue, tableValue
} from './plan-fact-ui.js';
import { parseFinError } from './errors.js';

// «План/факт» заявки по макету v17: сводка План / Факт, «Итоги заявки»
// (трудозатраты, доля пробега, результат и разбивка по статьям), списки
// заданий и выездов. Данные — fin_request_view.plan_fact; план берётся по всем
// заданиям, факт — там, где он уже есть, поэтому сводка может быть неполной.

const num = v => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const minus = (a, b) => (num(a) == null || num(b) == null ? null : num(a) - num(b));

const TASK_STATUS = {
  draft: 'Черновик', assigned: 'Назначено', in_progress: 'В работе', paused: 'На паузе',
  review: 'На проверке', completed: 'Завершено'
};
const TRIP_STATUS = { planned: 'Запланирован', in_progress: 'В пути', finished: 'Вернулся', done: 'Завершён' };

const ARTICLES = [
  ['labor', 'Работы', 'labor_revenue', 'labor_cost', 'work'],
  ['materials', 'Материалы', 'materials_sale', 'materials_cost', 'work'],
  ['transport', 'Транспорт', 'transport_income', 'transport_cost', 'trip']
];

export function taskStatusLabel(task) {
  if (task.closed) return { label: 'Закрыто', tone: 'ok' };
  return { label: TASK_STATUS[task.status] || 'Задание', tone: task.status === 'review' ? 'attention' : '' };
}

export function tripStatusLabel(trip) {
  if (trip.accepted) return { label: 'Факт принят', tone: 'ok' };
  if (['finished', 'done'].includes(trip.status)) return { label: 'Ждёт сверки', tone: 'attention' };
  return { label: TRIP_STATUS[trip.status] || 'Выезд', tone: '' };
}

// Модель экрана из ответа fin_request_view.
export function buildRequestPlanFact(view) {
  const pf = view?.plan_fact || {};
  const plan = pf.plan || {};
  const fact = pf.fact || null;
  const tasks = Array.isArray(pf.tasks) ? pf.tasks : [];
  const trips = Array.isArray(pf.trips) ? pf.trips : [];
  const workFact = !!pf.work_fact, tripFact = !!pf.trip_fact;
  const workPending = !!pf.work_pending, tripPending = !!pf.trip_pending;
  const totals = {
    planIncome: num(plan.income), planCost: num(plan.cost),
    factIncome: fact ? num(fact.income) : null, factCost: fact ? num(fact.cost) : null
  };
  const partial = !fact || workPending || tripPending;
  const rows = [
    stat('Трудозатраты', 'чел·ч', num(plan.man_hours), workFact && fact ? num(fact.man_hours) : null, { partial: workPending }),
    stat('Доля пробега', 'км', trips.length ? num(pf.plan_km) : null, tripFact ? num(pf.fact_km) : null, { partial: tripPending }),
    stat('Результат', 'грн', minus(totals.planIncome, totals.planCost),
      fact ? minus(totals.factIncome, totals.factCost) : null, { partial, total: true })
  ];
  const known = source => (source === 'trip' ? tripFact : workFact) && !!fact;
  const pending = source => (source === 'trip' ? tripPending : workPending);
  const breakdown = [
    { title: 'Приход', rows: ARTICLES.map(([, label, income, , source]) =>
      stat(label, 'грн', num(plan[income]), known(source) ? num(fact[income]) : null, { partial: pending(source) })) },
    { title: 'Расход', rows: ARTICLES.map(([, label, , cost, source]) =>
      stat(label, 'грн', num(plan[cost]), known(source) ? num(fact[cost]) : null, { partial: pending(source) })) }
  ];
  const taskRows = tasks.map(t => ({
    id: t.task_id, number: t.number, title: t.title || '', status: taskStatusLabel(t),
    hours: [num(t.plan?.man_hours), t.fact ? num(t.fact.man_hours) : null],
    income: [num(t.plan?.income), t.fact ? num(t.fact.income) : null],
    cost: [num(t.plan?.cost), t.fact ? num(t.fact.cost) : null]
  }));
  const tripRows = trips.map(t => ({
    id: t.trip_id, number: t.number, vehicle: t.vehicle || '', status: tripStatusLabel(t),
    km: [num(t.plan?.km), t.fact ? num(t.fact.km) : null],
    income: [num(t.plan?.income), t.fact ? num(t.fact.income) : null],
    cost: [num(t.plan?.cost), t.fact ? num(t.fact.cost) : null]
  }));
  return { totals, partial, rows, breakdown, tasks: taskRows, trips: tripRows };
}

function recordHead(kind, id, label, sub, status) {
  return `<a class="fin-pf-link" href="#/${kind === 'task' ? 'order' : 'trip'}/${encodeURIComponent(id)}" data-fin-open-${kind}="${esc(id)}">${esc(label)}</a>` +
    (sub ? `<small class="fin-pf-record-sub">${esc(sub)}</small>` : '') + badge(status.label, status.tone);
}

export function renderRequestPlanFact(model, { currency = 'грн', mode = compareMode('request') } = {}) {
  if (!model.tasks.length) return card('Итоги заявки', empty('План и факт появятся после добавления заданий.'), { cls: 'fin-pf-request-result' });
  const taskList = card('Задания', compactTable('План и факт · задания', ['Задание', 'Трудозатраты', 'Приход', 'Расход'],
    model.tasks.map(t => ({
      over: t.cost[1] != null && t.cost[0] != null && t.cost[1] > t.cost[0] + 0.005,
      values: [recordHead('task', t.id, 'Задание №' + t.number, t.title, t.status),
        compactPair(...t.hours, 'чел·ч'), compactPair(...t.income, currency), compactPair(...t.cost, currency)]
    }))), { cls: 'fin-pf-request-tasks' });
  const tripList = card('Выезды', model.trips.length
    ? compactTable('План и факт · выезды', ['Выезд', 'Доля пробега', 'Приход', 'Расход'],
      model.trips.map(t => ({
        values: [recordHead('trip', t.id, 'Выезд №' + (t.number ?? ''), t.vehicle, t.status),
          compactPair(...t.km, 'км'), compactPair(...t.income, currency), compactPair(...t.cost, currency)]
      }))) + note('Показаны доли заданий этой заявки в каждом выезде.')
    : empty('К заданиям заявки пока не привязаны выезды.'), { cls: 'fin-pf-request-trips' });
  return moneyOverview(
    { revenue: model.totals.planIncome, cost: model.totals.planCost },
    { revenue: model.totals.factIncome, cost: model.totals.factCost },
    { partial: model.partial, currency }) +
    compareToolbar(mode) +
    card('Итоги заявки', statSummary('План и факт заявки', model.rows, mode) +
      detail('Приход и расход по статьям', statTable('План и факт по статьям заявки', model.breakdown), { key: 'request-breakdown' }),
    { cls: 'fin-pf-request-result' }) +
    `<div class="fin-pf-lists">${taskList}${tripList}</div>`;
}

export function mountRequestPlanFact({ root, db, jobId, currency = 'грн', onOpenTask = null, onOpenTrip = null, onLoaded = null } = {}) {
  let view = null, error = '', destroyed = false, loaded = false, loading = false;

  function render() {
    if (!root || destroyed) return;
    if (error) { root.innerHTML = `<p class="fin-pf-error" role="alert">${esc(error)}</p>`; return; }
    if (!view) {
      root.innerHTML = loaded ? empty('План-факт заявки пока не рассчитан.')
        : loading ? '<div class="shim" role="status" aria-label="Загрузка план-факта"></div>' : '';
      return;
    }
    root.innerHTML = renderRequestPlanFact(buildRequestPlanFact(view), { currency });
    root.querySelectorAll('[data-fin-compare]').forEach(b => { b.onclick = () => { setCompareMode(b.dataset.finCompare, 'request'); render(); }; });
    root.querySelectorAll('[data-fin-open-task]').forEach(a => { a.onclick = e => { if (!onOpenTask) return; e.preventDefault(); onOpenTask(a.dataset.finOpenTask); }; });
    root.querySelectorAll('[data-fin-open-trip]').forEach(a => { a.onclick = e => { if (!onOpenTrip) return; e.preventDefault(); onOpenTrip(a.dataset.finOpenTrip); }; });
  }

  async function load() {
    if (!root || destroyed) return;
    loading = true;
    if (!loaded) render();
    try {
      const { data, error: rpcError } = await db.rpc('fin_request_view', { p_job_id: jobId });
      if (rpcError) throw rpcError;
      if (destroyed) return;
      view = data; error = '';
      onLoaded?.(data);
    } catch (e) {
      error = 'Не удалось загрузить план-факт заявки: ' + parseFinError(e).message;
    }
    loaded = true; loading = false;
    render();
    return error || destroyed ? null : view;
  }

  render();
  return { load, destroy() { destroyed = true; if (root) root.innerHTML = ''; } };
}

// «Итоги по заданиям» в обзоре заявки (макет v17, finRequestTotals): только закрытые
// задания — их результат зафиксирован; пока ни одно не закрыто, итоги не показываются.
export function requestTotalsHTML(view) {
  const tasks = Array.isArray(view?.plan_fact?.tasks) ? view.plan_fact.tasks : [];
  const closed = tasks.filter(t => t.closed);
  const tally = `<span class="fin-pf-tally">Закрыто ${closed.length} из ${tasks.length}</span>`;
  if (!closed.length) return card('Итоги по заданиям', empty('Итоги появятся после закрытия первого задания.'), { actions: tally, cls: 'fin-pf-request-totals' });
  const known = closed.filter(t => t.fact);
  const sum = key => known.reduce((acc, t) => acc + (Number(t.fact?.[key]) || 0), 0);
  const withHours = known.filter(t => t.fact?.man_hours != null);
  const revenue = view?.fact?.income ?? (known.length ? sum('income') : null);
  const cost = view?.fact?.cost ?? (known.length ? sum('cost') : null);
  const result = view?.fact?.result ?? (revenue == null ? null : revenue - cost);
  const hours = view?.fact?.man_hours ?? (withHours.length ? withHours.reduce((a, t) => a + Number(t.fact.man_hours), 0) : null);
  const metric = (label, value) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`;
  const body = `<dl class="fin-pf-metrics">${metric('Приход', wholeValue(revenue, 'грн'))}${metric('Расход', wholeValue(cost, 'грн'))}${metric('Результат', wholeValue(result, 'грн'))}${metric('Фактические трудозатраты', tableValue(hours, 'чел·ч'))}</dl>`;
  const missing = closed.length - known.length;
  return card('Итоги по заданиям', body + (missing ? empty(`Нет факта по ${missing} из закрытых заданий.`) : ''), { actions: tally, cls: 'fin-pf-request-totals' });
}
