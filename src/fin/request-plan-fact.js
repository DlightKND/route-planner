import {buildTaskPlanFact} from './task-plan-fact.js';
import {buildTripPlanFact} from './trip-plan-fact.js';
import {esc,stat} from './plan-fact-ui.js';
import {num,minus,requestTree} from './plan-fact-data.js';
import {mountTree} from './plan-fact-controller.js';
import {renderTree} from './plan-fact-tree.js';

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
  return requestTree({ totals, partial, rows, breakdown, tasks: taskRows, trips: tripRows },view||{});
}

export function renderRequestPlanFact(model,options={}) {
  return renderTree(model,undefined,options);
}

export function mountRequestPlanFact(options) {
  return mountTree(options,'request',buildRequestPlanFact,{trip:buildTripPlanFact,task:buildTaskPlanFact});
}
