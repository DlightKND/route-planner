import {
  esc, stat, compareMode, setCompareMode, moneyOverview, compareToolbar, statSummary, statTable,
  detail, card, situation, compactTable, compactPair, compactDelta, attentionToggle, note, empty, tableValue
} from './plan-fact-ui.js';
import { finOperationId, parseFinError } from './errors.js';

// «План/факт» выезда по макету v17: сводка План / Факт, «Транспорт и
// командировки» с разбивкой по статьям и правкой прихода, «Распределение по
// заданиям». План — fin_trip_view (круги), факт — fin_trip_fact_view (приёмка).

export const ARTICLES = [['km', 'Дорога'], ['per_diem', 'Командировочные'], ['lodging', 'Проживание']];
const num = v => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const sum = (...values) => values.every(v => num(v) == null) ? null : values.reduce((a, v) => a + (num(v) || 0), 0);

// Собирает модель экрана из двух ответов сервера.
export function buildTripPlanFact(planView, factView) {
  const accepted = !!factView?.accepted;
  const hideMoney = !!(planView?.hide_money || factView?.money_hidden);
  const planIncome = accepted && factView.plan_income ? factView.plan_income : planView?.plan_income || {};
  const planCost = accepted && factView.plan_cost ? factView.plan_cost : planView?.plan_cost || {};
  const factIncome = accepted ? factView.fact_income || {} : {};
  const factCost = accepted ? factView.fact_cost || {} : {};
  const planKm = num(accepted ? factView.plan_cost?.km_route ?? planView?.route_km : planView?.route_km);
  const planDays = num(accepted ? factView.plan_cost?.days ?? planView?.days : planView?.days);
  const planNights = num(accepted ? factView.plan_cost?.nights ?? planView?.nights : planView?.nights);
  const totals = {
    planIncome: num(planIncome.total), planCost: num(planCost.total),
    factIncome: accepted ? num(factIncome.total) : null, factCost: accepted ? num(factCost.total) : null
  };
  const rows = [
    stat('Пробег', 'км', planKm, accepted ? num(factView.fact_km) : null),
    stat('Дни выезда', 'дн.', planDays, accepted ? num(factView.fact_days) : null)
  ];
  if (!hideMoney) {
    rows.push(stat('Результат', 'грн',
      totals.planIncome == null || totals.planCost == null ? null : totals.planIncome - totals.planCost,
      totals.factCost == null ? null : (totals.factIncome || 0) - totals.factCost, { total: true }));
  }
  const breakdown = [{ rows: [stat('Ночи', 'ноч.', planNights, accepted ? num(factView.fact_nights) : null)] }];
  if (!hideMoney) {
    breakdown.push({ title: 'Приход', rows: ARTICLES.map(([key, label]) => stat(label, 'грн', planIncome[key], accepted ? factIncome[key] : null)) });
    breakdown.push({ title: 'Расход', rows: ARTICLES.map(([key, label]) => stat(label, 'грн', planCost[key], accepted ? factCost[key] : null)) });
  }
  const split = new Map((factView?.split || []).map(row => [row.task_id, row]));
  const allocation = (planView?.circles || []).filter(c => c.state !== 'cancelled').map(c => {
    const fact = split.get(c.task_id);
    const costPlan = num(c.plan_cost_split?.total);
    const costFact = accepted && fact ? num(fact.cost_total) : null;
    return {
      taskId: c.task_id, number: c.task_number, title: c.task_title || '',
      shareKm: num(fact?.share_km_pct ?? c.share_km_pct), shareDuration: num(fact?.share_duration_pct ?? c.share_duration_pct),
      incomePlan: num(c.income?.total), incomeFact: accepted && fact ? num(fact.fact_income) : null,
      costPlan, costFact, over: costFact != null && costPlan != null && costFact > costPlan + 0.005
    };
  });
  return {
    accepted, hideMoney, totals, rows, breakdown, allocation,
    costExceeds: accepted && !!factView.cost_exceeds_income,
    incomeLocked: !!factView?.income_locked,
    incomeDelta: factView?.income_delta || {}, incomeDeltaReason: factView?.income_delta_reason || '',
    factIncome, revision: factView?.revision, status: planView?.status || factView?.status
  };
}

export function tripIncomeForm(model, { draft, formError, busy } = {}) {
  return `<form class="fin-pf-income-form" aria-label="Изменить приход выезда" data-fin-income-form>
    ${ARTICLES.map(([key, label]) => `<label><span>${label}, факт</span><input type="number" required min="0" step="0.01" inputmode="decimal" name="${key}" value="${esc(draft?.[key] ?? Number(model.factIncome[key] || 0).toFixed(2))}"></label>`).join('')}
    <label class="fin-pf-income-reason"><span>Причина</span><input type="text" name="reason" maxlength="500" value="${esc(draft?.reason ?? '')}"></label>
    ${formError ? `<p class="fin-pf-form-error" role="alert">${esc(formError)}</p>` : ''}
    <div class="fin-pf-actions"><button type="button" class="btn ghost" data-fin-income-cancel ${busy ? 'disabled' : ''}>Отмена</button>
    <button type="submit" class="btn" ${busy ? 'disabled' : ''}>${busy ? 'Сохраняем…' : 'Сохранить приход'}</button></div>
  </form>`;
}

export function tripIncomeDraft(form) {
  const data = new (form.ownerDocument.defaultView.FormData)(form);
  return Object.fromEntries([...ARTICLES.map(([key]) => [key, String(data.get(key) ?? '')]), ['reason', String(data.get('reason') ?? '')]]);
}

export async function saveTripIncome(db, tripId, model, draft) {
  const reason = draft.reason.trim();
  if (!reason) throw new Error('Укажите причину правки прихода.');
  const amounts = {};
  for (const [key] of ARTICLES) {
    const value = String(draft[key] ?? '').trim().replace(',', '.');
    if (!/^\d+(?:\.\d{1,2})?$/.test(value) || !Number.isFinite(Number(value))) throw new Error('Укажите все суммы с точностью до копеек.');
    amounts[key] = Number(value);
  }
  const { data, error } = await db.rpc('fin_trip_income_correct', {
    p_operation_id: finOperationId('trip-income'), p_trip_id: tripId, p_revision: model.revision,
    p_fact_income: amounts, p_reason: reason
  });
  if (error) throw error;
  return data;
}

export function mountTripPlanFact({ root, db, tripId, tripLabel = 'выезда', currency = 'грн', onOpenTask = null, onOpenGps = null } = {}) {
  let planView = null, factView = null, error = '', destroyed = false;
  let attention = false, editing = false, busy = false, formError = '', draft = null, loaded = false, loading = false;

  function situationHTML(model) {
    if (model.accepted) return '';
    if (['finished', 'done'].includes(model.status)) {
      return situation(`Сверьте стоянки ${tripLabel}`, onOpenGps ? '<button type="button" class="btn" data-fin-open-gps>Сверить данные GPS</button>' : '');
    }
    if (model.status === 'in_progress') return situation('Выезд в пути — факт появится после сверки GPS');
    return '';
  }

  function render() {
    if (!root || destroyed) return;
    if (error) { root.innerHTML = `<p class="fin-pf-error" role="alert">${esc(error)}</p>`; return; }
    if (!planView && !factView) {
      root.innerHTML = loaded ? empty('План-факт выезда пока не рассчитан.')
        : loading ? '<div class="shim" role="status" aria-label="Загрузка план-факта"></div>' : '';
      return;
    }
    const model = buildTripPlanFact(planView, factView);
    const mode = compareMode('trip');
    const canEditIncome = model.accepted && !model.hideMoney && !model.incomeLocked;
    const incomeButton = canEditIncome && !editing ? '<button type="button" class="btn ghost sm" data-fin-income-edit>Изменить приход</button>' : '';
    const warning = model.costExceeds ? `<div class="fin-pf-warning"><strong>Расход превысил плановый приход</strong>${incomeButton}</div>` : '';
    const manual = Object.values(model.incomeDelta).some(v => Number(v || 0))
      ? `<p class="fin-pf-note">Приход изменён вручную${model.incomeDeltaReason ? ': ' + esc(model.incomeDeltaReason) : ''}</p>` : '';
    const transport = card('Транспорт и командировки',
      warning + (editing && canEditIncome ? tripIncomeForm(model, { draft, formError, busy }) : '') + statSummary('План и факт выезда', model.rows, mode) +
      detail('Из чего сложились суммы', statTable('Статьи выезда', model.breakdown), { key: 'trip-breakdown' }) + manual,
      { actions: model.costExceeds ? '' : incomeButton, cls: 'fin-pf-trip-result' });
    let allocation = '';
    if (!model.hideMoney) {
      const rows = model.allocation.map(r => ({
        over: r.over,
        values: [
          `<a class="fin-pf-link" href="#/order/${encodeURIComponent(r.taskId)}" data-fin-open-task="${esc(r.taskId)}">Задание №${esc(r.number)}${r.title ? ' · ' + esc(r.title) : ''}</a>`,
          esc(tableValue(r.shareKm, '%')), esc(tableValue(r.shareDuration, '%')),
          compactPair(r.incomePlan, r.incomeFact, currency), compactPair(r.costPlan, r.costFact, currency), compactDelta(r.costPlan, r.costFact, currency)
        ]
      }));
      const visible = attention ? rows.filter(r => r.over) : rows;
      const overCount = rows.filter(r => r.over).length;
      allocation = card('Распределение по заданиям',
        visible.length
          ? compactTable('Распределение стоимости выезда', ['Задание', 'Доля км', 'Доля длительности', 'Приход · план / факт', 'Себестоимость · план / факт', 'Δ расхода'], visible) +
            note('Плановый приход берётся из круга. Себестоимость и ручная корректировка прихода распределяются по долям пробега и длительности.')
          : empty(attention ? 'Перерасхода по заданиям нет.' : 'В выезде ещё нет заданий.'),
        { actions: rows.length ? attentionToggle(attention, overCount) : '', cls: 'fin-pf-allocation' });
    }
    root.innerHTML = situationHTML(model) +
      (model.hideMoney ? '' : moneyOverview(
        { revenue: model.totals.planIncome, cost: model.totals.planCost },
        { revenue: model.totals.factIncome, cost: model.totals.factCost },
        { partial: !model.accepted, currency })) +
      compareToolbar(mode) + transport + allocation;
    bind(model);
  }

  function bind(model) {
    root.querySelectorAll('[data-fin-compare]').forEach(b => { b.onclick = () => { setCompareMode(b.dataset.finCompare, 'trip'); render(); }; });
    root.querySelector('[data-fin-attention]')?.addEventListener('click', () => { attention = !attention; render(); });
    root.querySelector('[data-fin-open-gps]')?.addEventListener('click', () => onOpenGps?.());
    root.querySelectorAll('[data-fin-open-task]').forEach(a => { a.onclick = e => { if (!onOpenTask) return; e.preventDefault(); onOpenTask(a.dataset.finOpenTask); }; });
    root.querySelector('[data-fin-income-edit]')?.addEventListener('click', () => { editing = true; formError = ''; draft = null; render(); root.querySelector('[data-fin-income-form] input')?.focus(); });
    root.querySelector('[data-fin-income-cancel]')?.addEventListener('click', () => { editing = false; formError = ''; draft = null; render(); });
    const form = root.querySelector('[data-fin-income-form]');
    if (form) form.oninput = () => { draft = tripIncomeDraft(form); };
    if (form) form.onsubmit = async event => {
      event.preventDefault();
      if (busy) return;
      draft = tripIncomeDraft(form);
      const reason = draft.reason.trim();
      if (!reason) { formError = 'Укажите причину правки прихода.'; render(); root.querySelector('[data-fin-income-form] input[name=reason]')?.focus(); return; }
      busy = true; formError = ''; render();
      try {
        await saveTripIncome(db, tripId, model, draft);
        editing = false; draft = null;
        await load();
      } catch (e) { formError = parseFinError(e).message; }
      finally { busy = false; render(); }
    };
  }

  async function load() {
    loading = true;
    if (!loaded) render();
    try {
      const [plan, fact] = await Promise.all([
        db.rpc('fin_trip_view', { p_trip_id: tripId }),
        db.rpc('fin_trip_fact_view', { p_trip_id: tripId })
      ]);
      if (plan.error) throw plan.error;
      if (fact.error) throw fact.error;
      planView = plan.data; factView = fact.data; error = '';
    } catch (e) {
      error = 'Не удалось загрузить план-факт выезда: ' + parseFinError(e).message;
    }
    loaded = true; loading = false;
    render();
  }

  render();
  return { load, destroy() { destroyed = true; if (root) root.innerHTML = ''; } };
}

// «План выезда» в обзоре выезда (макет v17, finTripPlanSummary): плановый приход и расход,
// разница, километры кругов и маршрута; экономия при объединении кругов.
export function tripPlanSummaryHTML(planView, { canReplan = false, currency = 'грн' } = {}) {
  const num = v => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  const circles = Array.isArray(planView?.circles) ? planView.circles.filter(c => c.state !== 'cancelled') : [];
  const revenue = num(planView?.plan_income?.total), cost = num(planView?.plan_cost?.total);
  const routeKm = num(planView?.route_km);
  const circleKm = planView?.router_km_sum === undefined
    ? circles.reduce((a, c) => a + (Number(c.route_km) || 0), 0) : num(planView.router_km_sum);
  const savings = planView?.km_savings === undefined ? circleKm - routeKm : num(planView.km_savings);
  const margin = num(planView?.plan_margin) ?? (revenue == null || cost == null ? null : revenue - cost);
  const pending = circles.filter(c => c.route_needs_review).length;
  const whole = (v, unit) => (v == null ? '—' : Math.round(v).toLocaleString('ru-RU') + ' ' + unit);
  const metric = (label, value) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`;
  const body = circles.length
    ? `<dl class="fin-pf-metrics">${metric('Плановый приход', whole(revenue, currency))}${metric('Плановый расход', whole(cost, currency))}${metric('Разница', whole(margin, currency))}${metric('Круги / маршрут', whole(circleKm, 'км') + ' / ' + whole(routeKm, 'км'))}</dl>` +
      (pending ? `<p class="fin-pf-note">Проверьте маршруты кругов (${pending}). Экономия пока не подтверждена.</p>` : routeKm && savings > 0 ? `<p class="fin-pf-note fin-pf-positive">Экономия пробега при объединении: ${esc(whole(savings, 'км'))}.</p>` : '')
    : empty('Круги выезда ещё не спланированы.');
  return card('План выезда', body, { actions: canReplan ? '<button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-fin-trip-replan>Перепланировать</button>' : '', cls: 'fin-pf-trip-plan' });
}
