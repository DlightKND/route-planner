import {buildTripPlanFact} from './trip-plan-fact.js';
import {esc,stat} from './plan-fact-ui.js';
import {num,minus,taskTree} from './plan-fact-data.js';
import {mountTree} from './plan-fact-controller.js';
import {renderTree} from './plan-fact-tree.js';

const TRANSPORT = [['km', 'Дорога'], ['per_diem', 'Командировочные'], ['lodging', 'Проживание']];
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
  const unaccepted = Number(pf.unaccepted_trips ?? trips.filter(t=>!t.accepted).length);
  const noFact = Number(pf.works_without_fact ?? works.filter(w=>!w.fact).length);
  const partial = !closed && (!hasFact || Number(e.unfinished_works)>0 || Number(e.hours?.remainder)>0.001 || unaccepted > 0 || noFact > 0);
  const plan = e.plan || {}, fact = e.fact || {};
  const totals = {
    planIncome: num(plan.income), planCost: num(plan.cost),
    factIncome: hasFact ? num(fact.income) : null, factCost: hasFact ? num(fact.cost) : null
  };
  const rows = [
    stat('Трудозатраты', 'чел·ч', num(plan.man_hours), workFact ? num(fact.man_hours) : null, { partial: !closed && (noFact > 0 || Number(e.unfinished_works)>0) }),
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
  return taskTree({
    number: view?.number, closed, closedAt: view?.closed_at, reason: view?.reason || '',
    totals, partial, rows, breakdown, labor, shares, hours: e.hours || {}, unaccepted, noFact
  },view||{});
}

export function renderTaskPlanFact(model,options={}) {
  return renderTree(model,undefined,options);
}

export function mountTaskPlanFact(options) {
  return mountTree(options,'task',buildTaskPlanFact,{trip:buildTripPlanFact});
}
