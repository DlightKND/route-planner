import {
  esc, stat, compareMode, setCompareMode, moneyOverview, compareToolbar, statSummary, statTable,
  detail, card, situation, compactTable, compactPair, compactDelta, attentionToggle, note, empty, tableValue
} from './plan-fact-ui.js';
import { parseFinError } from './errors.js';

// «План/факт» задания по макету v17: сводка План / Факт, «Итоги задания»,
// «Труд по работам» с фильтром перерасхода и «Выезды» — доля задания в каждом
// выезде с разбивкой по статьям. Данные — fin_task_economics_view: economics
// (итоги; у закрытого задания — зафиксированные) и plan_fact (детали).

const num = v => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const minus = (a, b) => (num(a) == null || num(b) == null ? null : num(a) - num(b));
const TRANSPORT = [['km', 'Дорога'], ['per_diem', 'Командировочные'], ['lodging', 'Проживание']];
const dateText = v => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('ru-RU') : ''; };

export function workState(work) {
  if (work.status === 'done') return 'Завершена';
  return work.fact ? 'Частично принята' : 'Ожидает факта';
}

export function buildTaskPlanFact(view) {
  const e = view?.economics || {};
  const pf = view?.plan_fact || {};
  const works = Array.isArray(pf.works) ? pf.works : [];
  const trips = Array.isArray(pf.trips) ? pf.trips : [];
  const closed = !!view?.closed;
  const workFact = closed || works.some(w => w.fact);
  const tripFact = trips.some(t => t.fact);
  const hasFact = workFact || tripFact;
  const unaccepted = Number(pf.unaccepted_trips || 0);
  const noFact = Number(pf.works_without_fact || 0);
  const partial = !closed && (!hasFact || unaccepted > 0 || noFact > 0);
  const plan = e.plan || {}, fact = e.fact || {};
  const totals = {
    planIncome: num(plan.income), planCost: num(plan.cost),
    factIncome: hasFact ? num(fact.income) : null, factCost: hasFact ? num(fact.cost) : null
  };
  const rows = [
    stat('Трудозатраты', 'чел·ч', num(plan.man_hours), workFact ? num(fact.man_hours) : null, { partial: !closed && noFact > 0 }),
    stat('Доля маршрутов выездов', 'км', trips.length ? num(pf.plan_km) : null, tripFact ? num(pf.fact_km) : null, { partial: unaccepted > 0 }),
    stat('Км к выставлению по кругам', 'км', trips.length ? num(pf.circle_km) : null, null)
  ];
  const articles = [['Работы', 'labor_revenue', 'labor_cost', workFact], ['Материалы', 'materials_sale', 'materials_cost', workFact], ['Транспорт', 'transport_income', 'transport_cost', tripFact]];
  const breakdown = [
    { title: 'Приход', rows: articles.map(([label, key, , known]) => stat(label, 'грн', num(plan[key]), known ? num(fact[key]) : null)) },
    { title: 'Расход', rows: articles.map(([label, , key, known]) => stat(label, 'грн', num(plan[key]), known ? num(fact[key]) : null)) },
    { rows: [stat('Результат', 'грн', minus(totals.planIncome, totals.planCost), hasFact ? minus(totals.factIncome, totals.factCost) : null, { total: true, partial })] }
  ];
  const labor = works.map(w => {
    const f = w.fact;
    const over = !!f && (num(f.cost) > num(w.plan?.cost) + 0.005 || num(f.man_hours) > num(w.plan?.man_hours) + 0.0005);
    return {
      id: w.work_id, title: w.title || 'Работа', state: workState(w), over, norm: num(w.norm_hours),
      hours: [num(w.plan?.man_hours), f ? num(f.man_hours) : null],
      income: [num(w.plan?.income), f ? num(f.income) : null],
      cost: [num(w.plan?.cost), f ? num(f.cost) : null],
      team: w.team || [], materials: w.materials || [],
      people: f ? (w.fact_people || []) : (w.team || [])
    };
  });
  const shares = trips.map(t => ({
    id: t.trip_id, number: t.number, accepted: !!t.accepted, circleKm: num(t.circle_km),
    rows: [
      stat('Доля маршрута', 'км', num(t.plan?.km), t.fact ? num(t.fact.km) : null),
      stat('Приход', 'грн', num(t.plan?.income), t.fact ? num(t.fact.income) : null),
      stat('Себестоимость', 'грн', num(t.plan?.cost), t.fact ? num(t.fact.cost) : null)
    ],
    income: TRANSPORT.map(([key, label]) => stat(label, 'грн', num(t.plan?.income_parts?.[key]), t.fact ? num(t.fact.income_parts?.[key]) : null)),
    cost: TRANSPORT.map(([key, label]) => stat(label, 'грн', num(t.plan?.cost_parts?.[key]), t.fact ? num(t.fact.cost_parts?.[key]) : null))
  }));
  return {
    number: view?.number, closed, closedAt: view?.closed_at, reason: view?.reason || '',
    totals, partial, rows, breakdown, labor, shares, hours: e.hours || {}, unaccepted, noFact
  };
}

function workDetails(work, currency) {
  const team = work.team.length ? work.team.join(', ') : 'не назначена';
  const parts = work.materials.map(m => ({
    values: [esc(m.title), compactPair(m.plan?.qty, m.fact?.qty, m.unit),
      compactPair(m.plan?.sale, m.fact?.sale, currency), compactPair(m.plan?.cost, m.fact?.cost, currency)]
  }));
  return `<div class="fin-pf-work-details"><b>Команда</b> · ${esc(team)}
    ${work.people.length ? `<p>Исполнители · ${esc(work.people.join(', '))}</p>` : ''}
    ${parts.length ? compactTable('Материалы работы', ['Материал', 'План / факт', 'Приход', 'Расход'], parts) : empty('Материалов нет.')}
  </div>`;
}

export function renderTaskPlanFact(model, { currency = 'грн', mode = compareMode('task'), attention = false, catalogHref = '' } = {}) {
  const head = model.closed
    ? situation(`Задание закрыто ${dateText(model.closedAt)}${model.reason ? ' · ' + model.reason : ''} — цифры зафиксированы.`)
    : model.unaccepted
      ? situation(`Не принято выездов: ${model.unaccepted}. Факт по транспорту появится после сверки.`)
      : '';
  const h = model.hours;
  const hoursNote = h && (num(h.presence) || num(h.distributed))
    ? note(`Присутствие ${tableValue(h.presence, 'ч')} · распределено по работам ${tableValue(h.distributed, 'ч')}` +
      (num(h.remainder) > 0.001 ? ` · не распределено ${tableValue(h.remainder, 'ч')}` : ''))
    : '';
  const summary = card('Итоги задания',
    statSummary('План и факт задания', model.rows, mode) +
    detail('Приход и расход по статьям', statTable('План и факт по статьям задания', model.breakdown), { key: 'task-breakdown' }) + hoursNote,
    { cls: 'fin-pf-task-result' });
  const laborRows = model.labor.map(w => ({
    over: w.over,
    details: workDetails(w, currency),
    values: [
      `<a class="fin-pf-record-title fin-pf-link" href="#work-${encodeURIComponent(w.id)}" data-fin-open-work="${esc(w.id)}">${esc(w.title)}</a><small class="fin-pf-record-sub">${esc(w.state)}${w.over ? ' · перерасход' : ''}</small>
       <button type="button" class="fin-btn fin-btn-ghost fin-btn-xs" aria-expanded="false" data-fin-work-details>Детали</button>`,
      esc(tableValue(w.norm, 'н/ч')), compactPair(...w.hours, 'чел·ч'), compactPair(...w.income, currency), compactPair(...w.cost, currency), compactDelta(w.cost[0], w.cost[1], currency)
    ]
  }));
  const visible = attention ? laborRows.filter(r => r.over) : laborRows;
  const overCount = laborRows.filter(r => r.over).length;
  const actions = [laborRows.length ? attentionToggle(attention, overCount) : '', catalogHref ? `<a class="fin-pf-link" href="${esc(catalogHref)}" data-fin-open-catalog>Каталог работ</a>` : ''].join('');
  const labor = card('Труд по работам', visible.length
    ? compactTable('План и факт работ', ['Работа', 'Норма', 'Трудозатраты · план / факт', 'Приход · план / факт', 'Себестоимость · план / факт', 'Δ расхода'], visible)
    : empty(attention ? 'Перерасхода по работам нет.' : 'Работы пока отсутствуют.'),
  { actions, cls: 'fin-pf-labor' });
  const shares = card('Выезды', model.shares.length
    ? model.shares.map(s => detail(`Выезд №${s.number ?? ''}`, statTable(`Доля в выезде №${s.number ?? ''}`, [
      { rows: s.rows }, { title: 'Приход по статьям', rows: s.income }, { title: 'Себестоимость по статьям', rows: s.cost }
    ]) + `<div class="fin-pf-actions fin-pf-detail-actions"><a class="fin-pf-link" href="#/trip/${encodeURIComponent(s.id)}" data-fin-open-trip="${esc(s.id)}">Открыть план/факт выезда</a></div>`,
    { key: 'task-share-' + s.id, side: `${tableValue(s.circleKm, 'км')} к выставлению${s.accepted ? '' : ' · ждёт сверки'}` })).join('')
    : empty('У задания нет долей в выездах.'), { cls: 'fin-pf-task-shares' });
  const footer = !model.closed && model.labor.length
    ? `<div class="fin-pf-footer"><button type="button" class="btn" data-fin-open-fact>К приёмке факта <span aria-hidden="true">→</span></button></div>` : '';
  return head + moneyOverview(
    { revenue: model.totals.planIncome, cost: model.totals.planCost },
    { revenue: model.totals.factIncome, cost: model.totals.factCost },
    // Макет v17: в задании расходная сторона называется «Себестоимость».
    { partial: model.partial, currency, expense: 'Себестоимость' }) +
    compareToolbar(mode) + summary + labor + shares + footer;
}

export function mountTaskPlanFact({ root, db, taskId, currency = 'грн', catalogHref = '#/catalog/works', onOpenTrip = null, onOpenWork = null, onOpenFact = null } = {}) {
  let view = null, error = '', destroyed = false, loaded = false, loading = false, attention = false;

  function render() {
    if (!root || destroyed) return;
    if (error) { root.innerHTML = `<p class="fin-pf-error" role="alert">${esc(error)}</p>`; return; }
    if (!view) {
      root.innerHTML = loaded ? empty('План-факт задания пока не рассчитан.')
        : loading ? '<div class="shim" role="status" aria-label="Загрузка план-факта"></div>' : '';
      return;
    }
    root.innerHTML = renderTaskPlanFact(buildTaskPlanFact(view), { currency, attention, catalogHref });
    root.querySelectorAll('[data-fin-compare]').forEach(b => { b.onclick = () => { setCompareMode(b.dataset.finCompare, 'task'); render(); }; });
    root.querySelector('[data-fin-attention]')?.addEventListener('click', () => { attention = !attention; render(); });
    root.querySelectorAll('[data-fin-open-work]').forEach(link => {
      link.onclick = event => { event.preventDefault(); onOpenWork?.(link.dataset.finOpenWork); };
    });
    root.querySelectorAll('[data-fin-work-details]').forEach(btn => {
      btn.onclick = () => {
        const row = btn.closest('tr').nextElementSibling;
        row.hidden = !row.hidden;
        btn.setAttribute('aria-expanded', String(!row.hidden));
        btn.textContent = row.hidden ? 'Детали' : 'Свернуть';
      };
    });
    root.querySelectorAll('[data-fin-open-trip]').forEach(a => { a.onclick = e => { if (!onOpenTrip) return; e.preventDefault(); onOpenTrip(a.dataset.finOpenTrip); }; });
    root.querySelector('[data-fin-open-fact]')?.addEventListener('click', () => onOpenFact?.());
  }

  async function load() {
    if (!root || destroyed) return;
    loading = true;
    if (!loaded) render();
    try {
      const { data, error: rpcError } = await db.rpc('fin_task_economics_view', { p_task_id: taskId });
      if (rpcError) throw rpcError;
      view = data; error = '';
    } catch (e) {
      error = 'Не удалось загрузить план-факт задания: ' + parseFinError(e).message;
    }
    loaded = true; loading = false;
    render();
  }

  render();
  return { load, destroy() { destroyed = true; if (root) root.innerHTML = ''; } };
}
