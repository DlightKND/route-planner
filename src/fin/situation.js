import { esc } from './plan-fact-ui.js';
import { finSpan } from './format.js';

import {tripCode} from '../entity-codes.js';
// «Текущая ситуация» по финансовой стадии (макет v17, finOverviewNext):
// сверка GPS → приёмка факта → закрытие. Резолверы чистые; applySituation
// рисует блок в «Обзоре» и короткую строку над остальными вкладками.
//
// Ситуация: { stage, title, hint, action, secondary, native }
//   action/secondary: { label, key, value?, tab? } — tab: вкладка, куда ведёт действие;
//   native: true — главное действие остаётся за существующей кнопкой записи
//   (создать задание, закрыть заявку, начать или завершить выезд).

// Время присутствия — как в приёмке: «4 ч 08 мин».
const hoursText = v => finSpan(v);
const OPEN_TRIP = ['planned', 'assigned', 'in_progress'];

// Historical lifecycle labels can disagree with the financial settlement.
export function tripNeedsReview(trip, visit) {
  if (!['finished','done'].includes(trip.status)) return false;
  if (typeof visit?.accepted === 'boolean') return !visit.accepted;
  return trip.status === 'finished' && !visit?.presence?.confirmed;
}

export function requestSituation({ status, planFact } = {}) {
  if (status === 'done' && !planFact?.tasks?.some(t => !t.closed) && !planFact?.trips?.some(t => t.accepted === false)) return { stage: 'closed', title: 'Работы по заявке приняты', hint: 'Принятые результаты доступны в план/факте заявки.', action: { label: 'Открыть план/факт', key: 'tab', tab: 'estimate' } };
  if (status === 'cancelled') return { stage: 'closed', title: 'Заявка отменена', hint: 'Сохранённые задания и результаты доступны для просмотра.' };
  const tasks = Array.isArray(planFact?.tasks) ? planFact.tasks : [];
  const trips = Array.isArray(planFact?.trips) ? planFact.trips : [];
  if (!tasks.length) return { stage: 'plan', title: 'Подготовьте первое задание', hint: 'В заявке ещё нет заданий.', native: true };
  const open = tasks.filter(t => !t.closed);
  const hasFacts = open.some(t => t.trip_fact || t.work_fact);
  const fact = { label: 'К приёмке работ', key: 'tab', tab: 'tasks' };
  const pending = trips.find(t => ['finished', 'done'].includes(t.status) && !t.accepted);
  if (pending) {
    return { stage: 'gps', title: 'Сверьте GPS по выездам заявки', hint: 'Откройте выезды на проверке и подтвердите стоянки.',
      action: { label: 'Сверить данные GPS', key: 'gps', tab: 'trips', value: pending.trip_id }, secondary: hasFacts ? fact : null };
  }
  if (tasks.every(t => t.closed)) return { stage: 'close', title: 'Закройте заявку', hint: 'Все задания закрыты. Можно закрыть заявку.', native: true };
  if (hasFacts) return { stage: 'fact', title: 'Проверьте результаты заданий', hint: 'Откройте работы, чтобы распределить часы и заполнить результат.', action: fact };
  return { stage: 'work', title: 'Посмотрите этапы выполнения заявки', hint: 'Текущие работы и итоги доступны по заданиям заявки.', action: { label: 'Открыть задания', key: 'tab', tab: 'tasks' } };
}

// Инженер: те же стадии без денег — дождаться выезда → сверить стоянки → отметить работы → передать.
function engineerTaskSituation({ status, trips = [] }) {
  if (status === 'completed') return { stage: 'closed', title: 'Работы приняты', hint: 'Диспетчер закрыл задание, результат зафиксирован.', action: { label: 'Открыть работы', key: 'estimate', tab: 'scope' } };
  if (status === 'cancelled' || status === 'paused') return { stage: 'hold', title: status === 'paused' ? 'Задание на паузе' : 'Задание отменено', hint: status === 'paused' ? 'Работы приостановлены диспетчером.' : 'Работы по заданию не нужны.' };
  if (status === 'review') return { stage: 'handed', title: 'Работы переданы диспетчеру', hint: 'Диспетчер проверит факт и закроет задание.', action: { label: 'Открыть работы', key: 'fact', tab: 'scope' } };
  const live = trips.filter(t => t && t.status !== 'cancelled');
  const review = live.find(t => t.status === 'finished');
  if (review) return { stage: 'gps', title: `Сверьте стоянки выезда${tripCode(review) === '—' ? '' : ' ' + tripCode(review)}`, hint: 'Подтвердите стоянки — часы перейдут в задание.', action: { label: 'Сверить данные GPS', key: 'gps', value: review.id } };
  if (live.some(t => t.status === 'done')) return { stage: 'fact', title: 'Отметьте выполненные работы', hint: 'Выезд принят — отметьте, что сделано по каждой работе.', action: { label: 'Отчитаться о работах', key: 'fact', tab: 'scope' } };
  if (live.some(t => OPEN_TRIP.includes(t.status))) return { stage: 'wait', title: 'Дождитесь возвращения выезда', hint: 'Часы появятся после сверки стоянок.', action: { label: 'Открыть работы', key: 'estimate', tab: 'scope' } };
  return { stage: 'plan', title: 'Посмотрите состав работ', hint: 'Работы и материалы задания — во вкладке «Работы».', action: { label: 'Открыть работы', key: 'estimate', tab: 'scope' } };
}

// trips: [{id, number, status}] — выезды задания; economics: ответ fin_task_economics_view.
export function taskSituation({ status, trips = [], economics = null, role = null } = {}) {
  const activity = economics?.plan_fact?.trips || [];
  const byTrip = new Map(activity.map(t => [t.trip_id, t]));
  trips = trips.map(t => {
    const accepted = byTrip.get(t?.id)?.accepted ?? t?.accepted;
    if (t?.status === 'done' && accepted === false) return { ...t, status: 'finished' };
    return accepted && t?.status === 'finished' ? { ...t, status: 'done' } : t;
  });
  if (economics?.closed === false && status === 'completed') status = 'in_progress';
  if (economics?.closed === true) status = 'completed';
  if (role === 'engineer') {
    const situation = engineerTaskSituation({ status, trips });
    return economics && situation.stage === 'fact' ? engineerFact() : situation;
  }
  if (status === 'completed') return { stage: 'closed', title: 'Посмотрите принятый результат', hint: 'Принятые часы, материалы и расходы доступны в план/факте.', action: { label: 'Открыть план/факт', key: 'tab', tab: 'plan-fact' } };
  if (status === 'cancelled' || status === 'paused') return { stage: 'hold', title: 'Проверьте сохранённые результаты', hint: status === 'paused' ? 'Работы приостановлены.' : 'Принятые данные сохранены.' };
  const live = trips.filter(t => t && t.status !== 'cancelled');
  const pf = economics?.plan_fact || {};
  const works = pf.work_count ?? pf.works?.length ?? 0;
  const noFact = Number(pf.works_without_fact || 0);
  const remainder = Number(economics?.economics?.hours?.remainder || 0);
  const accepted = live.some(t => t.status === 'done');
  const pendingFact = (economics?.is_depot && !economics.depot_accepted) || (accepted && (remainder > 0 || noFact > 0));
  const fact = { label: 'К приёмке работ', key: 'fact', tab: 'scope' };
  const review = live.find(t => t.status === 'finished');
  if (review) {
    return { stage: 'gps', title: 'Проверьте присутствие по выездам задания', hint: 'Подтверждённые часы появятся во вкладке «Работы».',
      action: { label: 'Сверить данные GPS', key: 'gps', value: review.id }, secondary: pendingFact ? fact : null };
  }
  if (pendingFact) {
    return { stage: 'fact', title: remainder > 0 ? `Распределите ${hoursText(remainder)} присутствия по работам` : 'Заполните факт работ',
      hint: 'Откройте работы, чтобы распределить часы и заполнить результат.', action: fact };
  }
  if (economics && works > 0 && noFact === 0 && !live.some(t => OPEN_TRIP.includes(t.status))) {
    return { stage: 'close', title: 'Закройте задание', hint: 'Работы приняты и часы распределены.', action: { label: 'Закрыть задание', key: 'fact', tab: 'scope' } };
  }
  if (live.some(t => OPEN_TRIP.includes(t.status))) {
    return { stage: 'wait', title: 'Дождитесь сверки выезда', hint: 'Часы появятся после приёмки выезда.', action: { label: 'Открыть смету', key: 'estimate', tab: 'scope' } };
  }
  return { stage: 'plan', title: 'Проверьте смету задания', hint: 'Смета и результаты доступны во вкладке «Работы».', action: { label: 'Открыть смету', key: 'estimate', tab: 'scope' } };
}

function engineerFact(value) {
  return { stage: 'fact', title: 'Проверьте выполненные работы', hint: 'Распределение часов и приёмка доступны диспетчеру.',
    action: { label: 'Посмотреть факт', key: 'fact', value, tab: 'scope' } };
}

// openTasks: незакрытые задания выезда [{id, number}].
export function tripSituation({ id, status, number, code, openTasks = [], role = null, accepted } = {}) {
  if (status === 'done' && accepted === false) status = 'finished';
  if (role === 'engineer' && accepted === true && openTasks.length) return engineerFact(openTasks[0].id);
  const label = code || number != null ? tripCode({ id, code, number }) : '';
  if (role === 'engineer' && status === 'done') {
    return openTasks.length
      ? { stage: 'fact', title: 'Отметьте выполненные работы', hint: 'Выезд принят — отметьте работы в заданиях выезда.', action: { label: 'Отчитаться о работах', key: 'fact', value: openTasks[0].id } }
      : { stage: 'closed', title: 'Работы по выезду переданы', hint: 'Задания выезда закрыты диспетчером.', action: { label: 'Открыть задания', key: 'tab', tab: 'plan' } };
  }
  if (role === 'engineer' && status === 'finished') return { stage: 'gps', title: `Сверьте стоянки выезда ${label}`.trim(), hint: 'Подтвердите стоянки — часы перейдут в задания.', action: { label: 'Сверить данные GPS', key: 'gps' } };
  if (status === 'cancelled') return { stage: 'closed', title: 'Посмотрите сохранённый маршрут', hint: 'Маршрут и принятые данные доступны для просмотра.' };
  if (['planned', 'assigned'].includes(status)) return { stage: 'plan', title: 'Проверьте план перед стартом', hint: 'Проверьте маршрут и работы, запланированные на выезд.', native: true };
  if (status === 'in_progress') return { stage: 'road', title: 'Завершите выезд после возвращения', hint: 'После завершения выезда данные GPS будут готовы к проверке.', native: true };
  if (status === 'finished') return { stage: 'gps', title: `Сверьте стоянки выезда ${label}`.trim(), hint: 'Подтвердите стоянки и передайте часы в задания.', action: { label: 'Сверить данные GPS', key: 'gps' } };
  if (openTasks.length) {
    return { stage: 'fact', title: 'Распределите часы в заданиях выезда', hint: 'Подтверждённое присутствие доступно в приёмке факта.',
      action: { label: 'К приёмке факта', key: 'fact', value: openTasks[0].id }, secondary: { label: 'Открыть план/факт', key: 'tab', tab: 'economy' } };
  }
  return { stage: 'closed', title: 'Задания выезда закрыты', hint: 'Принятые данные выезда доступны в план/факте.', action: { label: 'Открыть план/факт', key: 'tab', tab: 'economy' } };
}

function actionButton(action, cls) {
  if (!action) return '';
  return `<button type="button" class="${cls}" data-fin-situation-action="${esc(action.key)}"${action.value ? ` data-fin-situation-value="${esc(action.value)}"` : ''}${action.tab ? ` data-fin-situation-tab="${esc(action.tab)}"` : ''}>${esc(action.label)}</button>`;
}

function bind(box, onAction) {
  box.querySelectorAll('[data-fin-situation-action]').forEach(btn => {
    btn.onclick = () => onAction?.({ key: btn.dataset.finSituationAction, value: btn.dataset.finSituationValue || null, tab: btn.dataset.finSituationTab || null });
  });
}

// state — блок «Текущая ситуация» (.workflow-overview-state) в «Обзоре»;
// panes — корень записи, в котором лежат вкладки [data-entity-panel];
// native — кнопка записи, которую прячем, если у стадии своё действие.
export function applySituation({ state, panes, situation, onAction, native = [] } = {}) {
  if (!situation) return;
  if (state) {
    state.dataset.finSituation = situation.stage;
    state.querySelector('span').textContent = situation.caption || 'Текущая ситуация';
    state.querySelector('h2').textContent = situation.title;
    state.querySelector('p').textContent = situation.hint || '';
    const box = state.querySelector('.workflow-overview-actions');
    const acts = state.ownerDocument.createElement('div');
    acts.className = 'fin-overview-actions';
    acts.dataset.finOverviewActions = '';
    for (const button of native) if (button) button.hidden = !situation.native;
    acts.innerHTML = (situation.native ? '' : actionButton(situation.action, 'btn amber workflow-overview-action')) +
      actionButton(situation.secondary, 'btn workflow-overview-secondary');
    bind(acts, onAction);
    box.replaceChildren(...native, acts);
  }
  for (const pane of panes ? panes.querySelectorAll('[data-entity-panel]:not([data-entity-panel="overview"])') : []) {
    const key = pane.dataset.entityPanel;
    let strip = pane.querySelector(':scope > [data-fin-situation-strip]');
    if (!strip) {
      strip = pane.ownerDocument.createElement('section');
      strip.className = 'fin-situation-line';
      strip.dataset.finSituationStrip = key;
      strip.setAttribute('data-fin-surface', '');
      strip.setAttribute('aria-label', 'Текущая ситуация');
      pane.prepend(strip);
    }
    const action = [situation.action, situation.secondary].find(a => a && a.tab !== key && !(situation.native && a === situation.action));
    strip.dataset.finStripStage = situation.stage;
    strip.innerHTML = `<span class="fin-situation-text">${esc(situation.title)}</span>` +
      (action ? `<div class="fin-situation-actions">${actionButton(action, 'fin-btn fin-btn-secondary fin-btn-xs')}</div>` : '');
    bind(strip, onAction);
  }
}

// Снять финансовую ситуацию со статичной страницы записи перед открытием другой.
export function clearSituation(root) {
  if (!root) return;
  root.querySelectorAll('[data-fin-situation-strip]').forEach(el => el.remove());
  root.querySelectorAll('[data-fin-situation]').forEach(state => {
    delete state.dataset.finSituation;
    state.querySelector('[data-fin-overview-actions]')?.remove();
  });
}
