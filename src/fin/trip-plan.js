import {planLaunch} from './linked-actions.js';
import {
  finClock,
  finDate,
  finDecimal,
  finEsc,
  finHours,
  finInt,
  finKm,
  finMoneySummary,
  finMoneyTable,
  finPercent,
  finSpan,
  finWindow
} from './format.js';
import {
  clearFinErrors,
  finOperationId,
  parseFinError,
  showFinError
} from './errors.js';
import { mountPaymentTerms } from './payment-terms.js';

import {orderCode,tripCode} from '../entity-codes.js';
const taskNo = (id, number) => { const code = orderCode({ id, number }); return code === '—' ? '' : code; };
const CIRCLE_STATE_LABELS = {
  draft: 'Черновик',
  fixed: 'Зафиксирован',
  cancelled: 'Отменён'
};

const LAYOUT_KIND_LABELS = {
  drive: 'Дорога к объекту',
  work: 'Работа на объекте',
  return: 'Возвращение'
};

const ROUTE_SOURCE_LABELS = {
  router: 'По маршруту',
  ors: 'ORS',
  haversine: 'По прямой',
  manual: 'Вручную'
};

const HISTORY_KIND_LABELS = {
  launch: 'Запуск выезда',
  add_circle: 'Добавление задания на ходу',
  cancel_circle: 'Отмена круга',
  replan: 'Перепланирование'
};

function stateBadgeClass(state) {
  if (state === 'fixed' || state === 'running') return 'is-ok';
  if (state === 'cancelled') return 'is-off';
  return 'is-draft';
}

function stageBadgeClass(stage) {
  if (stage === 'running') return 'is-ok';
  if (stage === 'closed') return 'is-muted';
  if (stage === 'ready_to_launch') return 'is-warn';
  return 'is-draft';
}

function toDateInputValue(val) {
  if (!val) return '';
  return String(val).slice(0, 10);
}

function routeSourceLabel(src) {
  return ROUTE_SOURCE_LABELS[src] || src || '—';
}

function circleStateLabel(circle) {
  const base = CIRCLE_STATE_LABELS[circle?.state] || circle?.state || '—';
  if (circle?.state === 'fixed' && circle?.plan_version) {
    return `${base} · v${circle.plan_version}`;
  }
  return base;
}

function historyKindLabel(kind) {
  return HISTORY_KIND_LABELS[kind] || kind || 'Изменение';
}

export function renderTaskCirclesReadOnly({
  root,
  circles = [],
  hideMoney = false,
  currency = 'грн',
  onOpenTrip = null,
  tripNumbers = null
} = {}) {
  if (!root) return { destroy() {} };
  if (!root.hasAttribute('data-fin-surface')) {
    root.setAttribute('data-fin-surface', '');
  }

  const list = Array.isArray(circles) ? circles : [];
  if (!list.length) {
    root.innerHTML = `<section class="fin-card fin-task-circles-card" aria-label="Круги в выездах">
      <div class="fin-card-head">
        <div>
          <h3 class="fin-card-title">Круги в выездах</h3>
          <p class="fin-card-sub">Круги в выездах по этому заданию ещё не спланированы.</p>
        </div>
      </div>
    </section>`;
    return { destroy() {} };
  }

  const rowsHTML = list.map(c => {
    const tripNumber = c.trip_number ?? tripNumbers?.get?.(String(c.trip_id));
    const tripTitle = tripNumber != null || c.trip_id ? `Выезд ${finEsc(tripCode({ id: c.trip_id, number: tripNumber }))}` : 'Выезд';
    const tripDates = c.trip_date_from
      ? `${finDate(c.trip_date_from)}${c.trip_date_to && c.trip_date_to !== c.trip_date_from ? ' – ' + finDate(c.trip_date_to) : ''}`
      : '—';
    const windowText = finWindow(c.departure_local, c.return_local);
    const sharesText = `${finPercent(c.share_km_pct)} км · ${finPercent(c.share_duration_pct)} дл.`;
    const warrantyText = c.warranty ? 'Гарантия' : 'Платный';
    const moneyCols = hideMoney
      ? ''
      : `<td>
          <span class="fin-tag ${c.warranty ? 'is-muted' : ''}">${finEsc(warrantyText)}</span>
          ${c.payer_name ? `<div class="fin-cell-sub">${finEsc(c.payer_name)}</div>` : ''}
        </td>
        <td class="fin-num">${finEsc(finMoneyTable(c.income?.total, currency))}</td>
        <td class="fin-num">${finEsc(finMoneyTable(c.plan_cost_split?.total, currency))}</td>`;

    return `<tr class="${c.state === 'cancelled' ? 'is-cancelled' : ''}">
      <td>
        ${typeof onOpenTrip === 'function'
          ? `<button type="button" class="fin-link-btn" data-fin-action="open-trip" data-fin-trip="${finEsc(c.trip_id)}">${tripTitle}</button>`
          : `<strong>${tripTitle}</strong>`}
        <div class="fin-cell-sub">${finEsc(tripDates)}</div>
      </td>
      <td>
        <span class="fin-status-badge ${stateBadgeClass(c.state)}">${finEsc(circleStateLabel(c))}</span>
        ${c.cancel_reason ? `<div class="fin-cell-sub">${finEsc(c.cancel_reason)}</div>` : ''}
      </td>
      <td>
        <div>${finEsc(finKm(c.route_km))} · ${finEsc(routeSourceLabel(c.route_source))}</div>
        ${c.route_needs_review ? '<span class="fin-tag is-attention">Проверить маршрут</span>' : ''}
        <div class="fin-cell-sub">${finEsc(finHours(c.drive_hours, 'ч'))} в пути · ${finEsc(finHours(c.work_hours, 'ч'))} работа</div>
      </td>
      <td>
        <div>${finEsc(windowText)}</div>
        <div class="fin-cell-sub">${finEsc(finInt(c.days, 'дн.'))} · ${finEsc(finInt(c.nights, 'ноч.'))}</div>
      </td>
      <td>${finEsc(sharesText)}</td>
      ${moneyCols}
    </tr>`;
  }).join('');

  root.innerHTML = `<section class="fin-card fin-task-circles-card" aria-label="Круги в выездах">
    <div class="fin-card-head">
      <div>
        <h3 class="fin-card-title">Круги в выездах (${list.length})</h3>
        <p class="fin-card-sub">Расчёт маршрута, длительности и долей рассчитывается сервером в плане выезда.</p>
      </div>
    </div>
    <div class="fin-table-wrap">
      <table class="fin-table fin-task-circles-table">
        <thead>
          <tr>
            <th>Выезд</th>
            <th>Статус круга</th>
            <th>Маршрут и время</th>
            <th>Окно раскладки</th>
            <th>Доли в выезде</th>
            ${hideMoney ? '' : '<th>Условия</th><th class="fin-num">План приход</th><th class="fin-num">Доля себест.</th>'}
          </tr>
        </thead>
        <tbody>${rowsHTML}</tbody>
      </table>
    </div>
  </section>`;

  if (typeof onOpenTrip === 'function') {
    root.querySelectorAll('[data-fin-action="open-trip"]').forEach(btn => {
      btn.addEventListener('click', () => {
        onOpenTrip(btn.dataset.finTrip);
      });
    });
  }

  return {
    destroy() {
      root.innerHTML = '';
    }
  };
}

export function mountTripPlan({
  root,
  db,
  tripId,
  circleRouter = null,
  availableTasks = [],
  vehicles = [],
  onOpenTask = null,
  onTripChanged = null,
  inlineTaskId = null,
  initialView = null
} = {}) {
  let destroyed = false;
  let busy = false;
  let view = initialView;
  let statusNotice = '';
  let panelMode = null; // null | 'attach-draft' | 'add-running' | 'replan' | 'edit-trip-plan'
  const expandedCircles = new Set();
  // Какие разделы круга открыты: пользовательский выбор переживает перерисовку.
  const openSections = new Set(), touchedSections = new Set();
  let expandOnLoad = false;
  const mountedCircleTerms = new Map();

  function cleanupTermsHosts() {
    mountedCircleTerms.forEach(inst => {
      try { inst?.destroy?.(); } catch { /* ignore */ }
    });
    mountedCircleTerms.clear();
  }

  function ensureSurface() {
    if (!root) return null;
    if (!root.hasAttribute('data-fin-surface')) {
      root.setAttribute('data-fin-surface', '');
    }
    return root;
  }

  function resolveTaskCoords(taskId, circle = null) {
    if (circle && circle.site_lat != null && circle.site_lng != null) {
      return { lat: circle.site_lat, lng: circle.site_lng };
    }
    const attached = (view?.attached_tasks || []).find(t => String(t.task_id) === String(taskId));
    if (attached && attached.site_lat != null && attached.site_lng != null) {
      return { lat: attached.site_lat, lng: attached.site_lng };
    }
    const ext = (availableTasks || []).find(t => String(t.id ?? t.task_id) === String(taskId));
    if (ext && (ext.lat != null || ext.site_lat != null) && (ext.lng != null || ext.site_lng != null)) {
      return {
        lat: ext.lat ?? ext.site_lat,
        lng: ext.lng ?? ext.site_lng
      };
    }
    return null;
  }

  async function computeCircleRoute(taskId, circle = null, { force = false } = {}) {
    if (!circleRouter || !view?.depot) return null;
    const site = resolveTaskCoords(taskId, circle);
    if (!site) return null;
    return circleRouter.routeCircle(view.depot, site, { force });
  }

  function renderLoading() {
    if (!root || destroyed) return;
    cleanupTermsHosts();
    ensureSurface();
    root.innerHTML = `<section class="fin-card fin-trip-plan-shell" aria-label="План и круги выезда">
      <div class="fin-card-head">
        <div>
          <h3 class="fin-card-title">План выезда и виртуальные круги</h3>
          <p class="fin-card-sub">Загружаем план выезда с сервера…</p>
        </div>
      </div>
    </section>`;
  }

  function renderLoadError(error) {
    if (!root || destroyed) return;
    cleanupTermsHosts();
    ensureSurface();
    const message = error?.message || 'Не удалось загрузить план выезда.';
    root.innerHTML = `<section class="fin-card fin-trip-plan-shell" aria-label="План и круги выезда">
      <div class="fin-card-head">
        <div><h3 class="fin-card-title">План выезда и виртуальные круги</h3></div>
      </div>
      <div class="fin-alert fin-alert-error" role="alert">
        <span>${finEsc(message)}</span>
        <button type="button" class="fin-btn fin-btn-secondary fin-btn-xs" data-fin-action="reload-view">Повторить</button>
      </div>
    </section>`;
    root.querySelector('[data-fin-action="reload-view"]')?.addEventListener('click', () => {
      void load();
    });
  }

  function getAttachableTasks() {
    const activeTaskIds = new Set(
      (view?.circles || [])
        .filter(c => c.state !== 'cancelled')
        .map(c => String(c.task_id))
    );
    const attachedIds = new Set((view?.attached_tasks || []).map(t => String(t.task_id)));
    return (availableTasks || [])
      .map(t => ({
        id: String(t.id ?? t.task_id ?? ''),
        number: t.number ?? t.task_number ?? '',
        title: t.title ?? t.task_title ?? '',
        client_name: t.client_name ?? '',
        work_date: t.work_date ?? null
      }))
      .filter(t => t.id && !activeTaskIds.has(t.id) && (panelMode === 'add-running' || !attachedIds.has(t.id)));
  }

  function renderInlinePanel() {
    const canEditDraft = !!view?.editable;
    const canMutateRunning = !!view?.can_replan;
    if (!panelMode) return '';
    if ((panelMode === 'edit-trip-plan' || panelMode === 'attach-draft') && !canEditDraft) return '';
    if ((panelMode === 'add-running' || panelMode === 'replan') && !canMutateRunning) return '';

    if (panelMode === 'edit-trip-plan') {
      return `<section class="fin-inline-form fin-trip-edit-panel" data-fin-trip-panel="edit-trip-plan" aria-label="Параметры выезда">
        <div class="fin-inline-head">
          <h4>Параметры маршрута и дат выезда</h4>
          <button type="button" class="fin-btn fin-btn-ghost fin-btn-xs" data-fin-action="close-panel">Закрыть</button>
        </div>
        <div class="fin-alert fin-alert-error" data-fin-error-summary role="alert" hidden></div>
        <div class="fin-grid-2">
          <div class="fin-field">
            <label for="finTripDateFrom">Дата выезда</label>
            <input id="finTripDateFrom" type="date" name="date_from" data-fin-field="date_from" value="${finEsc(toDateInputValue(view.date_from))}"${busy ? ' disabled' : ''}>
            <p class="fin-field-error" data-fin-error="date_from" hidden></p>
          </div>
          <div class="fin-field">
            <label for="finTripDateTo">Дата возврата</label>
            <input id="finTripDateTo" type="date" name="date_to" data-fin-field="date_to" value="${finEsc(toDateInputValue(view.date_to))}"${busy ? ' disabled' : ''}>
            <p class="fin-field-error" data-fin-error="date_to" hidden></p>
          </div>
          <div class="fin-field">
            <label for="finTripRouteKm">Маршрут выезда, км</label>
            <input id="finTripRouteKm" type="number" step="0.01" min="0" name="route_km" data-fin-field="route_km" value="${finEsc(view.route_km ?? '')}"${busy ? ' disabled' : ''}>
            <p class="fin-field-error" data-fin-error="route_km" hidden></p>
          </div>
          <div class="fin-field">
            <label for="finTripDriveH">Время в пути, ч</label>
            <input id="finTripDriveH" type="number" step="0.01" min="0" name="route_drive_h" data-fin-field="route_drive_h" value="${finEsc(view.route_drive_h ?? '')}"${busy ? ' disabled' : ''}>
            <p class="fin-field-error" data-fin-error="route_drive_h" hidden></p>
          </div>
        </div>
        <div class="fin-btn-row">
          <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" data-fin-action="trip-plan-save"${busy ? ' disabled' : ''}>Сохранить параметры</button>
        </div>
      </section>`;
    }

    if (panelMode === 'replan') {
      return `<section class="fin-inline-form fin-trip-edit-panel" data-fin-trip-panel="replan" aria-label="Перепланировать выезд">
        <div class="fin-inline-head">
          <h4>Перепланировать выезд</h4>
          <button type="button" class="fin-btn fin-btn-ghost fin-btn-xs" data-fin-action="close-panel">Закрыть</button>
        </div>
        <p class="fin-card-sub">Зафиксирует текущую версию v${finEsc(view.plan_version)} в истории и создаст новую версию плана.</p>
        <div class="fin-alert fin-alert-error" data-fin-error-summary role="alert" hidden></div>
        <div class="fin-grid-2">
          <div class="fin-field">
            <label for="finReplanReason">Причина перепланирования</label>
            <input id="finReplanReason" type="text" maxlength="300" name="reason" data-fin-field="reason" placeholder="Например: добавлено новое задание или изменён маршрут"${busy ? ' disabled' : ''}>
            <p class="fin-field-error" data-fin-error="reason" hidden></p>
          </div>
          <div class="fin-field">
            <label for="finReplanDateTo">Новая дата возврата</label>
            <input id="finReplanDateTo" type="date" name="date_to" data-fin-field="date_to" value="${finEsc(toDateInputValue(view.date_to))}"${busy ? ' disabled' : ''}>
            <p class="fin-field-error" data-fin-error="date_to" hidden></p>
          </div>
        </div>
        <div class="fin-btn-row">
          <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" data-fin-action="submit-replan"${busy ? ' disabled' : ''}>Создать новую версию плана</button>
        </div>
      </section>`;
    }

    const candidates = getAttachableTasks();
    const isRunningAdd = panelMode === 'add-running';
    return `<section class="fin-inline-form fin-trip-edit-panel" data-fin-trip-panel="${finEsc(panelMode)}" aria-label="${isRunningAdd ? 'Добавить задание на ходу' : 'Прикрепить задание к выезду'}">
      <div class="fin-inline-head">
        <h4>${isRunningAdd ? 'Добавить задание в запущенный выезд' : 'Добавить задание и круг в черновик'}</h4>
        <button type="button" class="fin-btn fin-btn-ghost fin-btn-xs" data-fin-action="close-panel">Закрыть</button>
      </div>
      <div class="fin-alert fin-alert-error" data-fin-error-summary role="alert" hidden></div>
      <div class="fin-grid-2">
        <div class="fin-field">
          <label for="finAddTaskSelect">Задание</label>
          <select id="finAddTaskSelect" name="task_id" data-fin-field="task_id"${busy ? ' disabled' : ''}>
            <option value="">Выберите задание…</option>
            ${candidates.map(t => `<option value="${finEsc(t.id)}">${finEsc(taskNo(t.id, t.number) || 'Задание')} · ${finEsc(t.client_name || t.title)}</option>`).join('')}
          </select>
          <p class="fin-field-error" data-fin-error="task_id" hidden></p>
        </div>
        <div class="fin-field">
          <label for="finAddWorkDate">Дата работы круга</label>
          <input id="finAddWorkDate" type="date" name="work_date" data-fin-field="work_date" value="${finEsc(toDateInputValue(view.date_from))}"${busy ? ' disabled' : ''}>
          <p class="fin-field-error" data-fin-error="work_date" hidden></p>
        </div>
      </div>
      ${isRunningAdd ? `<div class="fin-field">
        <label for="finAddRunningReason">Комментарий / причина</label>
        <input id="finAddRunningReason" type="text" maxlength="300" name="reason" data-fin-field="reason" placeholder="Например: попутное задание на обратном пути"${busy ? ' disabled' : ''}>
      </div>` : ''}
      <div class="fin-btn-row">
        <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" data-fin-action="${isRunningAdd ? 'submit-add-running' : 'submit-attach-draft'}"${busy ? ' disabled' : ''}>${isRunningAdd ? 'Добавить на ходу' : 'Создать круг'}</button>
      </div>
    </section>`;
  }

  // Круг задания: сверху сводка (дата, км, путь, деньги), ниже разделы, которые раскрываются по одному.
  // Что нельзя менять — текстом в форматах приложения; поля ввода — только у черновика круга.
  function circleSection(circle, key, title, summary, body, open) {
    const id = String(circle.id) + ':' + key;
    const isOpen = openSections.has(id) || (!touchedSections.has(id) && open);
    return `<details class="fin-circle-sec" data-fin-circle-sec="${finEsc(id)}"${isOpen ? ' open' : ''}>
      <summary><svg class="fin-circle-chev" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="fin-circle-sec-title">${title}</span><span class="fin-circle-sec-sum">${summary}</span></summary>
      <div class="fin-circle-sec-body">${body}</div>
    </details>`;
  }

  function renderCircleDetail(circle) {
    const canEditCircle = !!view?.editable && circle.state === 'draft';
    const canCancelCircle = (!!view?.editable || !!view?.can_replan) && circle.state !== 'cancelled';
    const hideMoney = !!view?.hide_money;
    const currency = view?.currency || 'грн';
    const works = Array.isArray(circle.works) ? circle.works : [];
    const selectedSet = new Set((circle.work_ids || []).map(String));
    const pieces = Array.isArray(circle.layout_pieces) ? circle.layout_pieces : [];
    const chosen = works.filter(w => w.selected === true || selectedSet.has(String(w.id)));
    const kpi = (label, value, sub = '') => `<div class="fin-circle-kpi"><dt>${finEsc(label)}</dt><dd>${finEsc(value)}${sub ? `<small>${finEsc(sub)}</small>` : ''}</dd></div>`;
    const field = (label, value) => `<div><dt>${finEsc(label)}</dt><dd>${finEsc(value)}</dd></div>`;

    const worksBody = works.length
      ? (canEditCircle
        ? `<div class="fin-crew-picker">${works.map(w => {
            const checked = w.selected === true || selectedSet.has(String(w.id));
            return `<label class="fin-check-chip">
              <input type="checkbox" data-fin-circle-work="${finEsc(circle.id)}" value="${finEsc(w.id)}" ${checked ? 'checked' : ''} ${busy ? 'disabled' : ''}>
              <span>${finEsc(w.title)} · ${finEsc(finDecimal(w.norm_hours, 2))} нормо-ч</span>
            </label>`;
          }).join('')}</div>`
        : `<ul class="fin-circle-works">${works.map(w => `<li${chosen.includes(w) ? '' : ' class="is-off"'}><span>${finEsc(w.title)}</span><span>${finEsc(finDecimal(w.norm_hours, 2))} нормо-ч${chosen.includes(w) ? '' : ' · не в круге'}</span></li>`).join('')}</ul>`)
      : '<p class="fin-card-sub">В задании пока нет работ в смете.</p>';

    const routeBody = canEditCircle
      ? `<div class="fin-grid-cr">
          <div class="fin-field">
            <label>Дата работы</label>
            <input type="date" name="work_date" data-fin-field="work_date" value="${finEsc(toDateInputValue(circle.work_date))}"${busy ? ' disabled' : ''}>
            <p class="fin-field-error" data-fin-error="work_date" hidden></p>
          </div>
          <div class="fin-field">
            <label>К выставлению, км (туда и обратно)</label>
            <span class="fin-cell-sub">По маршруту · ${circle.router_km == null ? 'нет расчёта' : finEsc(finKm(circle.router_km))}</span>
            ${circle.route_needs_review ? '<span class="fin-tag is-attention">Проверить маршрут</span>' : ''}
            <input type="number" step="0.01" min="0" required name="route_km" data-fin-field="route_km" value="${finEsc(circle.route_km ?? 0)}"${busy ? ' disabled' : ''}>
            <p class="fin-field-error" data-fin-error="route_km" hidden></p>
          </div>
          <div class="fin-field">
            <label>В пути в одну сторону, ч</label>
            <input type="number" step="0.001" min="0" required name="drive_hours" data-fin-field="drive_hours" value="${finEsc(circle.drive_hours ?? 0)}"${busy ? ' disabled' : ''}>
            <p class="fin-field-error" data-fin-error="drive_hours" hidden></p>
          </div>
        </div>
        <div class="fin-btn-row">
          <button type="button" class="fin-btn fin-btn-primary fin-btn-xs" data-fin-action="circle-save" data-fin-circle="${finEsc(circle.id)}"${busy ? ' disabled' : ''}>Сохранить круг</button>
          ${circle.router_km > 0 && (circle.route_source === 'manual' || Math.abs(circle.route_km - circle.router_km) > 0.005)
            ? `<button type="button" class="fin-btn fin-btn-secondary fin-btn-xs" data-fin-action="circle-reset" data-fin-circle="${finEsc(circle.id)}"${busy ? ' disabled' : ''}>Вернуть км маршрутизатора</button>` : ''}
          ${circleRouter ? `<button type="button" class="fin-btn fin-btn-secondary fin-btn-xs" data-fin-action="circle-route-ors" data-fin-circle="${finEsc(circle.id)}"${busy ? ' disabled' : ''}>Пересчитать ORS</button>` : ''}
        </div>`
      : `<dl class="fin-circle-fields">${field('Дата работы', finDate(circle.work_date))}${field('К выставлению, туда и обратно', finKm(circle.route_km) + ' · ' + routeSourceLabel(circle.route_source).toLowerCase())}${field('По маршрутизатору', circle.router_km == null ? 'нет расчёта' : finKm(circle.router_km))}${field('В пути в одну сторону', finSpan(circle.drive_hours))}</dl>`;

    const daysBody = pieces.length
      ? `<ul class="fin-layout-list">${pieces.map(p => `<li>
          <strong>${finEsc(finDate(p.date))}</strong>
          <span>${finEsc(LAYOUT_KIND_LABELS[p.kind] || p.kind)}</span>
          <span class="fin-layout-time">${finEsc(finClock(p.start_h))}–${finEsc(finClock(p.end_h))}</span>
          <span class="fin-layout-hours">${finEsc(finSpan(p.hours))}</span>
        </li>`).join('')}</ul>`
      : '<p class="fin-card-sub">Нет интервалов раскладки.</p>';

    const moneyBody = `<dl class="fin-circle-fields is-five">${field('Км, приход', finMoneySummary(circle.income?.km, currency))}${field('Суточные, приход', finMoneySummary(circle.income?.per_diem, currency))}${field('Ночёвки, приход', finMoneySummary(circle.income?.lodging, currency))}${field('Итого приход', finMoneySummary(circle.income?.total, currency))}${field('Доля себестоимости', finMoneySummary(circle.plan_cost_split?.total, currency))}</dl>`;

    const cancelSection = canCancelCircle
      ? circleSection(circle, 'cancel', 'Отмена круга', 'круг уйдёт из плана выезда', `<div class="fin-circle-cancel-row">
            <input type="text" maxlength="300" data-fin-cancel-reason="${finEsc(circle.id)}" placeholder="Причина отмены круга" aria-label="Причина отмены круга"${busy ? ' disabled' : ''}>
            <button type="button" class="fin-btn fin-btn-danger fin-btn-xs" data-fin-action="circle-cancel" data-fin-circle="${finEsc(circle.id)}"${busy ? ' disabled' : ''}>Отменить круг</button>
          </div>
          <p class="fin-field-error" data-fin-error="reason" hidden></p>`, false)
      : (circle.state === 'cancelled'
        ? `<div class="fin-alert fin-alert-muted">
            <span>Круг отменён${circle.cancel_reason ? `: ${finEsc(circle.cancel_reason)}` : ''}${circle.cancelled_at ? ` · ${finEsc(finDate(circle.cancelled_at))}` : ''}.</span>
          </div>`
        : '');

    return `<div class="fin-circle-detail" data-fin-circle-detail="${finEsc(circle.id)}">
      <div class="fin-alert fin-alert-error" data-fin-error-summary role="alert" hidden></div>
      <div class="fin-circle-head">
        <h5>Круг${circle.ordinal != null ? ' ' + finEsc(circle.ordinal) : ' задания'}${taskNo(circle.task_id, circle.task_number) ? ' · Задание ' + finEsc(taskNo(circle.task_id, circle.task_number)) : ''}</h5>
        ${circle.state === 'fixed' ? '<span class="fin-tag">Зафиксирован в версии плана</span>' : circle.state === 'draft' ? '<span class="fin-tag">Черновик круга</span>' : ''}
      </div>
      <dl class="fin-circle-kpis">
        ${kpi('Дата работы', finDate(circle.work_date))}
        ${kpi('К выставлению', finKm(circle.route_km), routeSourceLabel(circle.route_source).toLowerCase())}
        ${kpi('В пути в одну сторону', finSpan(circle.drive_hours))}
        ${hideMoney ? '' : kpi('Приход круга', finMoneySummary(circle.income?.total, currency))}
        ${hideMoney ? '' : kpi('Себестоимость', finMoneySummary(circle.plan_cost_split?.total, currency))}
      </dl>
      ${circleSection(circle, 'works', 'Работы в круге', `${chosen.length} из ${works.length}${chosen.length ? ' · ' + finEsc(chosen.map(w => w.title).join(', ')) : ''}`, worksBody, canEditCircle)}
      ${circleSection(circle, 'days', 'Раскладка по дням', pieces.length ? `${pieces.length} ${pieces.length === 1 ? 'запись' : pieces.length < 5 ? 'записи' : 'записей'} · ${finEsc(finDate(pieces[0].date).slice(0, 5))} — ${finEsc(finDate(pieces[pieces.length - 1].date).slice(0, 5))}` : 'нет записей', daysBody, !canEditCircle)}
      ${hideMoney ? '' : circleSection(circle, 'money', 'Деньги круга', `приход ${finEsc(finMoneySummary(circle.income?.total, currency))} · себестоимость ${finEsc(finMoneySummary(circle.plan_cost_split?.total, currency))}`, moneyBody, false)}
      ${circleSection(circle, 'route', 'Маршрут и дата', `${finEsc(routeSourceLabel(circle.route_source).toLowerCase())} · в пути в одну сторону ${finEsc(finSpan(circle.drive_hours))}`, routeBody, canEditCircle)}
      ${hideMoney ? '' : circleSection(circle, 'terms', 'Платёжные условия', 'условия оплаты круга', `<div class="fin-circle-terms-host" data-fin-circle-terms="${finEsc(circle.id)}"></div>`, false)}
      ${cancelSection}
    </div>`;
  }

  function render() {
    if (!root || destroyed || !view) return;
    cleanupTermsHosts();
    ensureSurface();

    if(expandOnLoad){
      expandOnLoad=false;
      for(const c of view.circles||[])expandedCircles.add(String(c.id));
    }
    const hideMoney = !!view.hide_money;
    const canEditDraft = !!view.editable;
    const canMutateRunning = !!view.can_replan;
    const canMutate = canEditDraft || canMutateRunning;
    const currency = view.currency || 'грн';
    const stageMeta = view.stage_meta || {};
    const circles = Array.isArray(view.circles) ? view.circles : [];
    const activeCircles = circles.filter(c => c.state !== 'cancelled');
    const missingTasks = (view.attached_tasks || []).filter(t => !t.has_circle);
    const history = Array.isArray(view.history) ? view.history : [];

    // Use the same editor, permissions, version and save handlers in the task row.
    if (inlineTaskId) {
      const circle = activeCircles.find(c => c.task_id === inlineTaskId);
      root.innerHTML = circle ? renderCircleDetail(circle) : '';
      if (!circle) return;
      expandedCircles.add(String(circle.id));
      bindHandlers();
      if (!hideMoney) bindTerms([circle]);
      return;
    }

    const vehicleOptions = (vehicles || []).map(v => ({
      id: String(v.id ?? ''),
      label: v.label || v.name || v.plate || String(v.id ?? '')
    })).filter(v => v.id);
    if (view.vehicle_id && !vehicleOptions.some(v => v.id === String(view.vehicle_id))) {
      vehicleOptions.unshift({
        id: String(view.vehicle_id),
        label: view.vehicle_label || String(view.vehicle_id)
      });
    }

    const situationHTML = `<section class="fin-trip-situation" aria-label="Статус и запуск выезда">
      <div class="fin-trip-situation-copy">
        <div class="fin-trip-stage-row">
          <span class="fin-status-badge ${stageBadgeClass(view.stage)}">${finEsc(stageMeta.label || view.stage || 'План')}</span>
          <span class="fin-tag">Версия плана v${finEsc(view.plan_version || 1)}</span>
          ${stageMeta.compact_text ? `<span class="fin-tag is-muted">${finEsc(stageMeta.compact_text)}</span>` : ''}
          ${view.launched_at ? `<span class="fin-tag is-ok">Запущен ${finEsc(finDate(view.launched_at))}</span>` : ''}
        </div>
        ${stageMeta.next_title ? `<h4 class="fin-trip-next-title">${finEsc(stageMeta.next_title)}</h4>` : ''}
        ${stageMeta.next_hint ? `<p class="fin-card-sub">${finEsc(stageMeta.next_hint)}</p>` : ''}
      </div>
      ${view.state === 'draft' && canEditDraft ? `<div class="fin-trip-launch-box">
        <div class="fin-trip-vehicle-row">
          <select name="vehicle_id" data-fin-field="trip_vehicle_id" aria-label="Автомобиль выезда"${busy ? ' disabled' : ''}>
            <option value="">Выберите авто…</option>
            ${vehicleOptions.map(v => `<option value="${finEsc(v.id)}"${String(view.vehicle_id || '') === v.id ? ' selected' : ''}>${finEsc(v.label)}</option>`).join('')}
          </select>
          <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-fin-action="confirm-vehicle"${busy ? ' disabled' : ''}>${view.vehicle_confirmed ? 'Авто подтверждено ✓' : 'Подтвердить авто'}</button>
          <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" data-fin-action="launch-trip"${busy || !view.can_launch ? ' disabled' : ''}>Запустить выезд</button>
        </div>
      </div>` : ''}
    </section>`;

    const moneyKpisHTML = hideMoney
      ? ''
      : `<div class="fin-kpi-card">
          <span class="fin-kpi-label">План приход по кругам</span>
          <strong class="fin-kpi-val">${finEsc(finMoneySummary(view.plan_income?.total, currency))}</strong>
          <span class="fin-kpi-sub">Км ${finEsc(finMoneyTable(view.plan_income?.km, currency))} · Сут. ${finEsc(finMoneyTable(view.plan_income?.per_diem, currency))} · Ноч. ${finEsc(finMoneyTable(view.plan_income?.lodging, currency))}</span>
        </div>
        <div class="fin-kpi-card">
          <span class="fin-kpi-label">План себестоимость выезда</span>
          <strong class="fin-kpi-val">${finEsc(finMoneySummary(view.plan_cost?.total, currency))}</strong>
          <span class="fin-kpi-sub">Км ${finEsc(finMoneyTable(view.plan_cost?.km, currency))} · Сут. ${finEsc(finMoneyTable(view.plan_cost?.per_diem, currency))} · Ноч. ${finEsc(finMoneyTable(view.plan_cost?.lodging, currency))}</span>
        </div>`;

    const kpiStripHTML = `<div class="fin-trip-kpi-grid">
      <div class="fin-kpi-card">
        <span class="fin-kpi-label">План маршрута выезда</span>
        <strong class="fin-kpi-val">${finEsc(finKm(view.route_km))}</strong>
        <span class="fin-kpi-sub">${finEsc(finHours(view.route_drive_h, 'ч'))} в пути · ${finEsc(finInt(view.people_count, 'чел.'))} · ${finEsc(finInt(view.days, 'дн.'))} / ${finEsc(finInt(view.nights, 'ноч.'))}</span>
      </div>
      <div class="fin-kpi-card">
        <span class="fin-kpi-label">Сумма кругов · Экономия</span>
        <strong class="fin-kpi-val">${finEsc(finKm(view.router_km_sum))}</strong>
        <span class="fin-kpi-sub">Экономия: ${finEsc(finKm(view.km_savings))} · Активных кругов: ${finEsc(finInt(view.active_circle_count))}</span>
      </div>
      ${moneyKpisHTML}
    </div>`;

    const missingTasksHTML = missingTasks.length
      ? `<div class="fin-warning" role="status" data-fin-missing-circles>
          <div class="fin-warning-text">
            <span class="fin-status-badge is-attention">Задания без круга (${missingTasks.length})</span>
            <span>Создайте виртуальные круги для прикреплённых заданий, чтобы включить их в план выезда.</span>
          </div>
          ${canMutate ? `<div class="fin-btn-row">
            ${missingTasks.map(t => `<button type="button" class="fin-btn fin-btn-secondary fin-btn-xs" data-fin-action="create-missing-circle" data-fin-task="${finEsc(t.task_id)}"${busy ? ' disabled' : ''}>Создать круг · ${taskNo(t.task_id, t.task_number) ? 'задание ' + finEsc(taskNo(t.task_id, t.task_number)) : 'задание'}</button>`).join('')}
          </div>` : ''}
        </div>`
      : '';

    const toolbarHTML = canMutate
      ? `<div class="fin-trip-toolbar">
          <div class="fin-btn-row">
            ${canEditDraft && view.state === 'draft' && circleRouter && activeCircles.some(c => c.route_source !== 'manual' && !(c.route_source === 'router' && c.router_km != null && Math.abs(c.route_km - c.router_km) > 0.02))
              ? `<button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-fin-action="recalc-all-ors"${busy ? ' disabled' : ''}>Пересчитать круги (ORS)</button>`
              : ''}
            ${canEditDraft && view.state === 'draft'
              ? `<button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-fin-action="open-panel" data-fin-panel="attach-draft"${busy ? ' disabled' : ''}>+ Прикрепить задание</button>
                 <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" data-fin-action="open-panel" data-fin-panel="edit-trip-plan"${busy ? ' disabled' : ''}>Даты и км выезда</button>`
              : ''}
            ${canMutateRunning && view.state === 'running'
              ? `<button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-fin-action="open-panel" data-fin-panel="add-running"${busy ? ' disabled' : ''}>+ Добавить задание</button>`
              : ''}
            ${canMutateRunning
              ? `<button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-fin-action="open-panel" data-fin-panel="replan"${busy ? ' disabled' : ''}>Перепланировать</button>`
              : ''}
          </div>
          <span class="fin-status-text" role="status">${finEsc(statusNotice)}</span>
        </div>`
      : (statusNotice ? `<div class="fin-trip-toolbar"><span class="fin-status-text" role="status">${finEsc(statusNotice)}</span></div>` : '');

    const circlesRowsHTML = circles.length
      ? circles.map(c => {
        const isExpanded = expandedCircles.has(String(c.id));
        const colCount = hideMoney ? 5 : 7;
        const windowText = finWindow(c.departure_local, c.return_local);
        const moneyCols = hideMoney
          ? ''
          : `<td class="fin-num">
              <strong>${finEsc(finMoneyTable(c.income?.total, currency))}</strong>
              <div class="fin-cell-sub">${finEsc(c.warranty ? 'Гарантия' : (c.payer_name || 'Клиент'))}</div>
            </td>
            <td class="fin-num">${finEsc(finMoneyTable(c.plan_cost_split?.total, currency))}</td>`;

        const mainRow = `<tr class="${c.state === 'cancelled' ? 'is-cancelled' : ''}" data-fin-circle-row="${finEsc(c.id)}">
          <td>
            <div class="fin-circle-title-cell">
              <span class="fin-circle-ord">#${finEsc(c.ordinal)}</span>
              ${typeof onOpenTask === 'function'
                ? `<button type="button" class="fin-link-btn" data-fin-action="open-task" data-fin-task="${finEsc(c.task_id)}">${taskNo(c.task_id, c.task_number) ? `Задание ${finEsc(taskNo(c.task_id, c.task_number))}` : 'Задание'}</button>`
                : `<strong>${taskNo(c.task_id, c.task_number) ? `Задание ${finEsc(taskNo(c.task_id, c.task_number))}` : 'Задание'}</strong>`}
            </div>
            <div class="fin-cell-sub">${finEsc(c.client_name || c.task_title || '')}</div>
            <div class="fin-circle-badges">
              <span class="fin-status-badge ${stateBadgeClass(c.state)}">${finEsc(circleStateLabel(c))}</span>
              <span class="fin-tag is-muted">${finEsc(routeSourceLabel(c.route_source))}</span>
            </div>
          </td>
          <td>
            <div>${finEsc(finDate(c.work_date))} · ${finEsc(finKm(c.route_km))}</div>
            <div class="fin-cell-sub">${finEsc(finHours(c.drive_hours, 'ч'))} в пути · ${finEsc(finHours(c.work_hours, 'ч'))} работа</div>
          </td>
          <td>
            <div>${finEsc(windowText)}</div>
            <div class="fin-cell-sub">${finEsc(finInt(c.days, 'дн.'))} · ${finEsc(finInt(c.nights, 'ноч.'))}</div>
          </td>
          <td>
            <div>${finEsc(finPercent(c.share_km_pct))} км</div>
            <div class="fin-cell-sub">${finEsc(finPercent(c.share_duration_pct))} дл.</div>
          </td>
          ${moneyCols}
          <td class="fin-row-actions">
            <button type="button" class="fin-btn fin-btn-ghost fin-btn-xs" data-fin-action="toggle-circle" data-fin-circle="${finEsc(c.id)}">${isExpanded ? 'Скрыть' : 'Подробнее'}</button>
          </td>
        </tr>`;

        const detailRow = isExpanded
          ? `<tr class="fin-detail-row"><td colspan="${colCount}">${renderCircleDetail(c)}</td></tr>`
          : '';
        return mainRow + detailRow;
      }).join('')
      : `<tr><td colspan="${hideMoney ? 5 : 7}" class="fin-empty-cell">В плане выезда пока нет виртуальных кругов.</td></tr>`;

    const historyHTML = history.length
      ? `<details class="fin-history-panel">
          <summary>История версий плана (${history.length})</summary>
          <ul class="fin-history-list">
            ${history.map(h => `<li>
              <strong>v${finEsc(h.plan_version)} · ${finEsc(historyKindLabel(h.kind))}</strong>
              ${h.reason ? `<span>${finEsc(h.reason)}</span>` : ''}
              <span class="fin-cell-sub">${finEsc(finDate(h.created_at))}</span>
            </li>`).join('')}
          </ul>
        </details>`
      : '';

    root.innerHTML = `<section class="fin-card fin-trip-plan-shell" aria-label="План и круги выезда">
      <div class="fin-card-head">
        <div>
          <h3 class="fin-card-title">План выезда и виртуальные круги</h3>
          <p class="fin-card-sub">Все расстояния, длительности, раскладки, доли и деньги рассчитываются сервером в схеме <code>fin</code>.</p>
        </div>
      </div>
      <div class="fin-alert fin-alert-error" data-fin-error-summary role="alert" hidden></div>
      ${situationHTML}
      ${kpiStripHTML}
      ${missingTasksHTML}
      ${toolbarHTML}
      ${renderInlinePanel()}
      <div class="fin-table-wrap">
        <table class="fin-table fin-circles-table">
          <thead>
            <tr>
              <th>Круг / Задание</th>
              <th>Дата и дорога</th>
              <th>Окно раскладки</th>
              <th>Доли</th>
              ${hideMoney ? '' : '<th class="fin-num">Приход план</th><th class="fin-num">Себест. доля</th>'}
              <th>Действия</th>
            </tr>
          </thead>
          <tbody>${circlesRowsHTML}</tbody>
        </table>
      </div>
      ${historyHTML}
    </section>`;

    bindHandlers();

    if (!hideMoney) bindTerms(circles);
  }

  function bindTerms(circles) {
      circles.forEach(c => {
        if (!expandedCircles.has(String(c.id))) return;
        const host = root.querySelector(`[data-fin-circle-terms="${c.id}"]`);
        if (!host) return;
        const inst = mountPaymentTerms({
          root: host,
          db,
          scopeKind: 'circle',
          scopeId: c.id,
          onSaved: () => {
            statusNotice = 'Условия оплаты круга обновлены';
            void load().then(next => { if (next && !destroyed) onTripChanged?.(next); });
          }
        });
        mountedCircleTerms.set(String(c.id), inst);
        void inst.load?.();
      });
  }

  function resolveErrorHostSelector(host) {
    if (!host || host === root) return null;
    if (host.dataset?.finCircleDetail) {
      return `[data-fin-circle-detail="${host.dataset.finCircleDetail}"]`;
    }
    if (host.dataset?.finTripPanel) {
      return `[data-fin-trip-panel="${host.dataset.finTripPanel}"]`;
    }
    return null;
  }

  function showClientFieldError(host, field, message) {
    const target = host || root;
    if (!target) return;
    clearFinErrors(target);
    showFinError(target, new Error(message));
    const fieldEl = target.querySelector(`[data-fin-error="${field}"]`);
    if (fieldEl) {
      fieldEl.textContent = message;
      fieldEl.hidden = false;
    }
  }

  async function runRpc(errorHost, rpcName, params, afterOk) {
    const hostSelector = resolveErrorHostSelector(errorHost);
    clearFinErrors(errorHost || root);
    busy = true;
    render();
    try {
      const { data, error } = await db.rpc(rpcName, params);
      if (error) throw error;
      if (destroyed) return false;
      if (data && typeof data === 'object' && 'trip_id' in data) {
        view = data;
      } else {
        await load();
      }
      busy = false;
      afterOk?.();
      render();
      onTripChanged?.(view);
      return true;
    } catch (err) {
      busy = false;
      render();
      if (destroyed) return false;
      const targetHost = (hostSelector && root.querySelector(hostSelector))
        || (errorHost && errorHost.isConnected ? errorHost : null)
        || (root.querySelector('[data-fin-trip-panel]') || root);
      showFinError(targetHost, err);
      const parsed = parseFinError(err);
      if (parsed?.summary && targetHost === root) {
        statusNotice = '';
      }
      return false;
    } finally {
      busy = false;
    }
  }

  function bindHandlers() {
    if (!root) return;

    for (const sec of root.querySelectorAll('details[data-fin-circle-sec]')) {
      sec.addEventListener('toggle', () => {
        const id = sec.dataset.finCircleSec;
        touchedSections.add(id);
        if (sec.open) openSections.add(id); else openSections.delete(id);
      });
    }

    root.querySelector('[data-fin-action="confirm-vehicle"]')?.addEventListener('click', async () => {
      const sel = root.querySelector('[data-fin-field="trip_vehicle_id"]');
      const vId = sel?.value || view.vehicle_id || null;
      const vLabel = sel?.selectedOptions?.[0]?.textContent?.trim() || view.vehicle_label || null;
      await runRpc(root, 'fin_trip_plan_save', {
        p_operation_id: finOperationId('trip-veh'),
        p_trip_id: tripId,
        p_revision: view.revision,
        p_patch: {
          vehicle_confirmed: true,
          vehicle_id: vId,
          vehicle_label: vId ? vLabel : view.vehicle_label
        }
      }, () => {
        statusNotice = 'Автомобиль подтверждён';
      });
    });

    root.querySelector('[data-fin-action="launch-trip"]')?.addEventListener('click', async () => {
      const sel = root.querySelector('[data-fin-field="trip_vehicle_id"]');
      const hasVehicleSelected = !!(sel?.value || view.vehicle_id);
      let group;
      try{group=await planLaunch(db,tripId,view.revision);}
      catch(error){showFinError(root,error);return;}
      if(!group||destroyed)return;
      await runRpc(root, group.unlinked?'fin_trip_launch':'fin_launch_group', group.unlinked?{
        p_operation_id: finOperationId('trip-launch'),
        p_trip_id: tripId,
        p_revision: view.revision,
        p_confirm_vehicle: Boolean(view.vehicle_confirmed || hasVehicleSelected)
      }:group, () => {
        panelMode = null;
        statusNotice = 'Выезд запущен';
      });
    });

    root.querySelectorAll('[data-fin-action="open-panel"]').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.finPanel || null;
        panelMode = panelMode === nextMode ? null : nextMode;
        render();
      });
    });

    root.querySelector('[data-fin-action="close-panel"]')?.addEventListener('click', () => {
      panelMode = null;
      render();
    });

    root.querySelector('[data-fin-action="trip-plan-save"]')?.addEventListener('click', async () => {
      const panel = root.querySelector('[data-fin-trip-panel="edit-trip-plan"]');
      if (!panel) return;
      const dateFrom = panel.querySelector('[name="date_from"]')?.value || null;
      const dateTo = panel.querySelector('[name="date_to"]')?.value || null;
      const routeKmRaw = panel.querySelector('[name="route_km"]')?.value;
      const driveHRaw = panel.querySelector('[name="route_drive_h"]')?.value;
      const patch = {
        date_from: dateFrom,
        date_to: dateTo
      };
      if (routeKmRaw !== '') patch.route_km = Number(routeKmRaw);
      if (driveHRaw !== '') patch.route_drive_h = Number(driveHRaw);
      await runRpc(panel, 'fin_trip_plan_save', {
        p_operation_id: finOperationId('trip-plan'),
        p_trip_id: tripId,
        p_revision: view.revision,
        p_patch: patch
      }, () => {
        panelMode = null;
        statusNotice = 'Параметры выезда сохранены';
      });
    });

    root.querySelector('[data-fin-action="submit-attach-draft"]')?.addEventListener('click', async () => {
      const panel = root.querySelector('[data-fin-trip-panel="attach-draft"]');
      if (!panel) return;
      const taskId = panel.querySelector('[name="task_id"]')?.value || '';
      const workDate = panel.querySelector('[name="work_date"]')?.value || null;
      if (!taskId) {
        showClientFieldError(panel, 'task_id', 'Выберите задание.');
        return;
      }
      clearFinErrors(panel);
      busy = true;
      render();
      const routed = await computeCircleRoute(taskId);
      const dataPayload = {
        attach_task: true,
        work_date: workDate || toDateInputValue(view.date_from) || null
      };
      if (routed) {
        dataPayload.route_km = routed.route_km;
        dataPayload.drive_hours = routed.drive_hours;
        dataPayload.route_source = routed.route_source;
      }
      await runRpc(panel, 'fin_circle_save', {
        p_operation_id: finOperationId('circle-attach'),
        p_trip_id: tripId,
        p_task_id: taskId,
        p_revision: 0,
        p_data: dataPayload
      }, () => {
        panelMode = null;
        statusNotice = routed?.fallback_reason
          ? `Круг добавлен (${routed.fallback_reason})`
          : 'Задание прикреплено и круг создан';
      });
    });

    root.querySelector('[data-fin-action="submit-add-running"]')?.addEventListener('click', async () => {
      const panel = root.querySelector('[data-fin-trip-panel="add-running"]');
      if (!panel) return;
      const taskId = panel.querySelector('[name="task_id"]')?.value || '';
      const workDate = panel.querySelector('[name="work_date"]')?.value || null;
      const reason = panel.querySelector('[name="reason"]')?.value?.trim() || '';
      if (!taskId) {
        showClientFieldError(panel, 'task_id', 'Выберите задание.');
        return;
      }
      clearFinErrors(panel);
      busy = true;
      render();
      const routed = await computeCircleRoute(taskId);
      const dataPayload = {
        work_date: workDate || toDateInputValue(view.date_from) || null,
        reason
      };
      if (routed) {
        dataPayload.route_km = routed.route_km;
        dataPayload.drive_hours = routed.drive_hours;
        dataPayload.route_source = routed.route_source;
      }
      await runRpc(panel, 'fin_circle_add_running', {
        p_operation_id: finOperationId('circle-run-add'),
        p_trip_id: tripId,
        p_revision: view.revision,
        p_task_id: taskId,
        p_data: dataPayload
      }, () => {
        panelMode = null;
        statusNotice = 'Задание добавлено в запущенный выезд';
      });
    });

    root.querySelector('[data-fin-action="submit-replan"]')?.addEventListener('click', async () => {
      const panel = root.querySelector('[data-fin-trip-panel="replan"]');
      if (!panel) return;
      const reason = panel.querySelector('[name="reason"]')?.value?.trim() || '';
      const dateTo = panel.querySelector('[name="date_to"]')?.value || null;
      if (!reason) {
        showClientFieldError(panel, 'reason', 'Укажите причину перепланирования.');
        return;
      }
      await runRpc(panel, 'fin_replan', {
        p_operation_id: finOperationId('trip-replan'),
        p_trip_id: tripId,
        p_revision: view.revision,
        p_reason: reason,
        p_patch: dateTo ? { date_to: dateTo } : {}
      }, () => {
        panelMode = null;
        statusNotice = 'Создана новая версия плана';
      });
    });

    root.querySelectorAll('[data-fin-action="create-missing-circle"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const tId = btn.dataset.finTask;
        if (!tId) return;
        const attached = (view.attached_tasks || []).find(t => String(t.task_id) === String(tId));
        busy = true;
        render();
        const routed = await computeCircleRoute(tId);
        const dataPayload = {
          work_date: toDateInputValue(attached?.work_date || view.date_from) || null
        };
        if (routed) {
          dataPayload.route_km = routed.route_km;
          dataPayload.drive_hours = routed.drive_hours;
          dataPayload.route_source = routed.route_source;
        }
        if (view.state === 'running') {
          await runRpc(root, 'fin_circle_add_running', {
            p_operation_id: finOperationId('circle-missing-run'),
            p_trip_id: tripId,
            p_revision: view.revision,
            p_task_id: tId,
            p_data: dataPayload
          }, () => {
            statusNotice = 'Круг создан и добавлен в выезд';
          });
        } else {
          await runRpc(root, 'fin_circle_save', {
            p_operation_id: finOperationId('circle-missing'),
            p_trip_id: tripId,
            p_task_id: tId,
            p_revision: 0,
            p_data: dataPayload
          }, () => {
            statusNotice = routed?.fallback_reason
              ? `Круг создан (${routed.fallback_reason})`
              : 'Круг создан по прикреплённому заданию';
          });
        }
      });
    });

    root.querySelector('[data-fin-action="recalc-all-ors"]')?.addEventListener('click', async () => {
      const targets = (view.circles || []).filter(c => c.state === 'draft' && c.route_source !== 'manual'
        && !(c.route_source === 'router' && c.router_km != null && Math.abs(c.route_km - c.router_km) > 0.02));
      if (!targets.length || !circleRouter) return;
      clearFinErrors(root);
      busy = true;
      render();
      try {
        const fallbacks = [];
        for (const circle of targets) {
          const routed = await computeCircleRoute(circle.task_id, circle, { force: true });
          if (!routed || routed.route_source !== 'ors') {
            fallbacks.push(taskNo(circle.task_id, circle.task_number) || 'задание');
            continue;
          }
          const { data, error } = await db.rpc('fin_circle_save', {
            p_operation_id: finOperationId('circle-ors'),
            p_trip_id: tripId,
            p_task_id: circle.task_id,
            p_revision: circle.revision,
            p_data: {
              route_km: routed.route_km,
              drive_hours: routed.drive_hours,
              route_source: routed.route_source
            }
          });
          if (error) throw error;
          if (data && typeof data === 'object' && 'trip_id' in data) {
            view = data;
          } else {
            await load();
          }
        }
        busy = false;
        statusNotice = fallbacks.length
          ? `Нет ответа ORS для ${fallbacks.join(', ')}. Прежние маршруты сохранены.`
          : 'Автоматические маршруты пересчитаны через ORS';
        render();
        onTripChanged?.(view);
      } catch (err) {
        busy = false;
        render();
        showFinError(root, err);
      }
    });

    root.querySelectorAll('[data-fin-action="toggle-circle"]').forEach(btn => {
      btn.addEventListener('click', () => {
        const cId = String(btn.dataset.finCircle);
        if (expandedCircles.has(cId)) expandedCircles.delete(cId);
        else expandedCircles.add(cId);
        render();
      });
    });

    root.querySelectorAll('[data-fin-action="open-task"]').forEach(btn => {
      btn.addEventListener('click', () => {
        onOpenTask?.(btn.dataset.finTask);
      });
    });

    root.querySelectorAll('[data-fin-action="circle-route-ors"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const cId = String(btn.dataset.finCircle);
        const circle = (view.circles || []).find(c => String(c.id) === cId);
        if (!circle) return;
        busy = true;
        render();
        const routed = await computeCircleRoute(circle.task_id, circle, { force: true });
        if (!routed || routed.route_source !== 'ors') {
          busy = false;
          render();
          showFinError(root, new Error('Нет данных ORS. Прежний маршрут сохранён.'));
          return;
        }
        if ((circle.route_source === 'manual' || circle.route_needs_review && circle.router_km != null && circle.route_source === 'router')
          && !root.ownerDocument.defaultView.confirm(`Заменить пробег к выставлению ${finKm(circle.route_km)} на ${finKm(routed.route_km)} по ORS?`)) {
          busy = false; render(); return;
        }
        await runRpc(root, 'fin_circle_save', {
          p_operation_id: finOperationId('circle-ors-one'),
          p_trip_id: tripId,
          p_task_id: circle.task_id,
          p_revision: circle.revision,
          p_data: {
            route_km: routed.route_km,
            drive_hours: routed.drive_hours,
            route_source: routed.route_source
          }
        }, () => {
          statusNotice = routed.fallback_reason || 'Маршрут круга обновлён через ORS';
        });
      });
    });

    root.querySelectorAll('[data-fin-action="circle-reset"]').forEach(btn => {
      btn.addEventListener('click', () => {
        const detail = btn.closest('[data-fin-circle-detail]');
        const circle = (view.circles || []).find(c => String(c.id) === btn.dataset.finCircle);
        if (!detail || !(circle?.router_km > 0)) return;
        const km = detail.querySelector('[name="route_km"]');
        km.value = String(circle.router_km);
        km.dataset.reset = 'true';
        km.addEventListener('input', () => { delete km.dataset.reset; }, { once: true });
        km.focus();
      });
    });

    root.querySelectorAll('[data-fin-action="circle-save"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const cId = String(btn.dataset.finCircle);
        const circle = (view.circles || []).find(c => String(c.id) === cId);
        const detail = root.querySelector(`[data-fin-circle-detail="${cId}"]`);
        if (!circle || !detail) return;
        const checkedWorkIds = Array.from(detail.querySelectorAll(`[data-fin-circle-work="${cId}"]:checked`))
          .map(el => el.value);
        const workDate = detail.querySelector('[name="work_date"]')?.value || null;
        const kmInput = detail.querySelector('[name="route_km"]');
        const routeKmVal = Number(kmInput?.value);
        const driveHVal = Number(detail.querySelector('[name="drive_hours"]')?.value);
        const invalid = detail.querySelector('input:invalid');
        if (invalid) { invalid.reportValidity(); return; }
        const routeChanged = Math.abs(routeKmVal - Number(circle.route_km || 0)) > 0.005
          || Math.abs(driveHVal - Number(circle.drive_hours || 0)) > 0.0005;
        await runRpc(detail, 'fin_circle_save', {
          p_operation_id: finOperationId('circle-save'),
          p_trip_id: tripId,
          p_task_id: circle.task_id,
          p_revision: circle.revision,
          p_data: {
            work_ids: checkedWorkIds,
            work_date: workDate,
            route_km: Number.isFinite(routeKmVal) ? routeKmVal : circle.route_km,
            drive_hours: Number.isFinite(driveHVal) ? driveHVal : circle.drive_hours,
            route_source: routeChanged ? 'manual' : (circle.route_source || 'manual'),
            reset_router_km: kmInput?.dataset.reset === 'true'
          }
        }, () => {
          statusNotice = 'Круг сохранён';
        });
      });
    });

    root.querySelectorAll('[data-fin-action="circle-cancel"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const cId = String(btn.dataset.finCircle);
        const circle = (view.circles || []).find(c => String(c.id) === cId);
        const detail = root.querySelector(`[data-fin-circle-detail="${cId}"]`);
        const reasonInput = detail?.querySelector(`[data-fin-cancel-reason="${cId}"]`);
        const reason = reasonInput?.value?.trim() || '';
        if (!circle) return;
        if (!reason) {
          showClientFieldError(detail || root, 'reason', 'Укажите причину отмены круга.');
          return;
        }
        await runRpc(detail || root, 'fin_circle_cancel', {
          p_operation_id: finOperationId('circle-cancel'),
          p_circle_id: circle.id,
          p_revision: circle.revision,
          p_reason: reason
        }, () => {
          expandedCircles.delete(cId);
          statusNotice = 'Круг отменён';
        });
      });
    });
  }

  async function load() {
    if (!root || !db || !tripId || destroyed) return null;
    if (!view) renderLoading();
    try {
      const { data, error } = await db.rpc('fin_trip_view', { p_trip_id: tripId });
      if (error) throw error;
      if (destroyed) return null;
      view = data;
      render();
      return view;
    } catch (err) {
      if (!destroyed) renderLoadError(err);
      return null;
    }
  }

  if (view) render();
  return {
    load,
    getView: () => view,
    setExpanded(open){
      if(destroyed)return;
      // Do not rebuild an active route editor with unsaved form fields.
      const edited=[...root.querySelectorAll('input,textarea,select')].some(el=>{
        if(el.type==='checkbox'||el.type==='radio')return el.checked!==el.defaultChecked;
        if(el.tagName==='SELECT')return el.selectedIndex!==Math.max(0,[...el.options].findIndex(o=>o.defaultSelected));
        return el.value!==el.defaultValue;
      });
      if(panelMode||busy||edited)return;
      expandedCircles.clear();
      expandOnLoad=open;
      if(view)render();
    },
    destroy() {
      destroyed = true;
      cleanupTermsHosts();
      if (root) root.innerHTML = '';
    }
  };
}
