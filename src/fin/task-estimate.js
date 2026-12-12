import { mountTaskFact } from './task-fact.js';
import { finEsc, finHours, finMoneySummary, finMoneyTable, finInt } from './format.js';
import { clearFinErrors, finOperationId, showFinError } from './errors.js';

function normMatch(value, search) {
  if (!search) return true;
  return String(value || '').toLocaleLowerCase('ru').includes(search);
}

function termsLabel(terms) {
  return terms?.warranty ? 'Гарантийная' : 'Платная';
}

function workStatusBadge(work) {
  if (work.status === 'done') {
    return '<span class="fin-status-badge is-success">Завершена</span>';
  }
  if (work.flag_understaffed) {
    return '<span class="fin-status-badge is-attention">Нужны исполнители</span>';
  }
  return '<span class="fin-status-badge is-neutral">Запланирована</span>';
}

export async function fetchTaskSummaries(db, taskIds = null) {
  const map = new Map();
  if (Array.isArray(taskIds) && taskIds.length === 0) return map;
  const { data, error } = await db.rpc('fin_task_summaries', {
    p_task_ids: Array.isArray(taskIds) ? taskIds : null
  });
  if (error) throw error;
  const items = data?.items || {};
  for (const [id, row] of Object.entries(items)) {
    map.set(id, row);
  }
  return map;
}

export function applyTaskSituation({ root, view, onNavigateTab } = {}) {
  if (!root || !view?.next_step) return;
  const step = view.next_step;
  const doc = root.ownerDocument || document;
  // У диспетчера ситуацию задаёт финансовая стадия (fin/situation.js).
  if (doc.getElementById('orderOverviewState')?.dataset.finSituation) return;

  const overviewState = doc.getElementById('orderOverviewState');
  if (overviewState) {
    const h2 = overviewState.querySelector('h2');
    const p = overviewState.querySelector('p');
    if (h2) h2.textContent = step.title || step.stage_label || 'Текущая ситуация';
    if (p) p.textContent = step.hint || '';

    let finActs = overviewState.querySelector('[data-fin-overview-actions]');
    if (!finActs) {
      const box = overviewState.querySelector('.workflow-overview-actions') || overviewState;
      finActs = doc.createElement('div');
      finActs.className = 'fin-overview-actions';
      finActs.dataset.finOverviewActions = '';
      finActs.setAttribute('data-fin-surface', '');
      box.append(finActs);
    }

    const btns = [];
    if (step.action?.label && step.action?.target_tab) {
      btns.push(
        `<button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-fin-nav-tab="${finEsc(step.action.target_tab)}">${finEsc(step.action.label)}</button>`
      );
    }
    if (step.secondary?.label && step.secondary?.target_tab) {
      btns.push(
        `<button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" data-fin-nav-tab="${finEsc(step.secondary.target_tab)}">${finEsc(step.secondary.label)}</button>`
      );
    }
    finActs.innerHTML = btns.join('');
    finActs.querySelectorAll('[data-fin-nav-tab]').forEach(btn => {
      btn.addEventListener('click', () => onNavigateTab?.(btn.dataset.finNavTab));
    });
  }

  for (const [paneKey, paneId] of [['scope', 'orderPane-scope'], ['travel', 'orderPane-travel'], ['plan-fact', 'orderPane-plan-fact']]) {
    const pane = doc.getElementById(paneId);
    if (!pane) continue;
    let strip = pane.querySelector(':scope > [data-fin-situation-strip]');
    if (!strip) {
      strip = doc.createElement('section');
      strip.className = 'fin-situation-line';
      strip.dataset.finSituationStrip = paneKey;
      strip.setAttribute('data-fin-surface', '');
      strip.setAttribute('aria-label', 'Текущая ситуация');
      pane.prepend(strip);
    }
    const text = paneKey === 'scope'
      ? (step.compact_text || step.title)
      : (step.title + (step.hint ? ' · ' + step.hint : ''));
    const actionBtn = step.action?.target_tab && step.action.target_tab !== paneKey
      ? `<button type="button" class="fin-btn fin-btn-secondary fin-btn-xs" data-fin-nav-tab="${finEsc(step.action.target_tab)}">${finEsc(step.action.label)}</button>`
      : step.secondary?.target_tab && step.secondary.target_tab !== paneKey
        ? `<button type="button" class="fin-btn fin-btn-ghost fin-btn-xs" data-fin-nav-tab="${finEsc(step.secondary.target_tab)}">${finEsc(step.secondary.label)}</button>`
        : '';
    strip.innerHTML = `<span class="fin-situation-text"><strong class="fin-situation-badge">${finEsc(step.stage_label || 'Смета')}</strong><span>${finEsc(text)}</span></span>${actionBtn ? `<div class="fin-situation-actions">${actionBtn}</div>` : ''}`;
    strip.querySelectorAll('[data-fin-nav-tab]').forEach(btn => {
      btn.addEventListener('click', () => onNavigateTab?.(btn.dataset.finNavTab));
    });
  }
}

export function mountTaskEstimate({
  root,
  db,
  taskId,
  stockCatalog = [],
  workCatalog = [],
  onViewChange,
  onTermsChanged,
  onNavigateTab,
  onFactChanged
} = {}) {
  let factModule = null;
  let destroyed = false;
  let busy = false;
  let view = null;
  let mode = 'estimate';
  let addMode = null; // null | 'catalog' | 'manual'
  let search = '';
  let statusNotice = '';
  const expandedWorks = new Set();
  const editingMaterialWork = new Map(); // workId -> material object | 'new'
  let termProfilesCache = null;

  function ensureSurface() {
    if (!root) return null;
    if (!root.hasAttribute('data-fin-surface')) {
      root.setAttribute('data-fin-surface', '');
    }
    return root;
  }

  async function ensureProfiles() {
    if (termProfilesCache) return termProfilesCache;
    if (!taskId) return [];
    try {
      const { data, error } = await db.rpc('fin_terms_read', {
        p_scope_kind: 'task',
        p_scope_id: taskId
      });
      if (!error && Array.isArray(data?.profiles)) {
        termProfilesCache = data.profiles;
        return termProfilesCache;
      }
    } catch { /* fall back gracefully */ }
    return [];
  }

  function renderLoading() {
    if (!root || destroyed) return;
    ensureSurface();
    root.innerHTML = `<section class="fin-card fin-estimate-shell" aria-label="Смета задания">
      <div class="fin-card-head">
        <div>
          <h3 class="fin-card-title">Смета работ</h3>
          <p class="fin-card-sub">Загружаем смету с сервера…</p>
        </div>
      </div>
    </section>`;
  }

  function renderLoadError(error) {
    if (!root || destroyed) return;
    ensureSurface();
    const message = error?.message || 'Не удалось загрузить смету задания.';
    root.innerHTML = `<section class="fin-card fin-estimate-shell" aria-label="Смета задания">
      <div class="fin-card-head">
        <div><h3 class="fin-card-title">Смета работ</h3></div>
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

  function renderAddPanel() {
    if (!addMode || !view?.editable) return '';
    if (addMode === 'catalog') {
      const items = (workCatalog || []).filter(w => w && w.active !== false);
      return `<section class="fin-inline-form" data-fin-add-panel="catalog" aria-label="Добавить работу из каталога">
        <div class="fin-inline-head">
          <h4>Добавить работу из каталога</h4>
          <button type="button" class="fin-btn fin-btn-ghost fin-btn-xs" data-fin-action="close-add">Закрыть</button>
        </div>
        <div class="fin-alert fin-alert-error" data-fin-error-summary role="alert" hidden></div>
        <div class="fin-field">
          <label for="finAddCatalogSelect">Работа из каталога</label>
          <select id="finAddCatalogSelect" name="catalog_id" data-fin-field="catalog_id">
            <option value="">Выберите работу…</option>
            ${items.map(w => {
              const norm = w.norm_hours != null ? w.norm_hours : (Number(w.labor_hours) / Math.max(1, Number(w.crew_size || 1)));
              return `<option value="${finEsc(w.id)}">${finEsc(w.name)} · ${finEsc(finHours(norm, 'н/ч'))} · ${finEsc(finInt(w.crew_size || 1, 'чел.'))}</option>`;
            }).join('')}
          </select>
          <p class="fin-field-error" data-fin-error="catalog_id" hidden></p>
        </div>
        <div class="fin-btn-row">
          <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" data-fin-action="submit-add-catalog">Добавить работу</button>
          <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" data-fin-action="close-add">Отмена</button>
        </div>
      </section>`;
    }

    return `<section class="fin-inline-form" data-fin-add-panel="manual" aria-label="Добавить работу вручную">
      <div class="fin-inline-head">
        <h4>Добавить работу вручную</h4>
        <button type="button" class="fin-btn fin-btn-ghost fin-btn-xs" data-fin-action="close-add">Закрыть</button>
      </div>
      <div class="fin-alert fin-alert-error" data-fin-error-summary role="alert" hidden></div>
      <div class="fin-grid-cr">
        <div class="fin-field">
          <label for="finManualTitle">Название работы</label>
          <input id="finManualTitle" type="text" name="title" data-fin-field="title" maxlength="300" placeholder="Например, Замена уплотнения">
          <p class="fin-field-error" data-fin-error="title" hidden></p>
        </div>
        <div class="fin-field">
          <label for="finManualLabor">Объём, чел·ч</label>
          <input id="finManualLabor" type="number" name="labor_hours" data-fin-field="labor_hours" min="0.001" step="0.001" value="4">
          <p class="fin-field-error" data-fin-error="labor_hours" hidden></p>
        </div>
        <div class="fin-field">
          <label for="finManualCrew">Регламент, чел.</label>
          <input id="finManualCrew" type="number" name="crew_size" data-fin-field="crew_size" min="1" max="100" step="1" value="1">
          <p class="fin-field-error" data-fin-error="crew_size" hidden></p>
        </div>
      </div>
      <div class="fin-btn-row">
        <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" data-fin-action="submit-add-manual">Добавить</button>
        <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" data-fin-action="close-add">Отмена</button>
      </div>
    </section>`;
  }

  function renderMaterialEditor(work) {
    const editing = editingMaterialWork.get(work.id);
    if (!editing || !view?.editable) return '';
    const isNew = editing === 'new';
    const mat = isNew ? { title: '', unit: 'шт', qty_plan: 1, stock_id: '', sale_price: 0, unit_cost: 0 } : editing;
    const activeStock = (stockCatalog || []).filter(s => s && (s.active !== false || s.id === mat.stock_id));
    return `<div class="fin-inline-form fin-material-form" data-fin-material-editor="${finEsc(work.id)}">
      <div class="fin-inline-head">
        <h5>${isNew ? 'Добавить материал' : 'Изменить материал'}</h5>
        <button type="button" class="fin-btn fin-btn-ghost fin-btn-xs" data-fin-action="mat-cancel" data-fin-work="${finEsc(work.id)}">Закрыть</button>
      </div>
      <div class="fin-alert fin-alert-error" data-fin-error-summary role="alert" hidden></div>
      <div class="fin-grid-cr">
        <div class="fin-field">
          <label>Склад</label>
          <select name="stock_id" data-fin-field="stock_id" data-fin-mat-stock="${finEsc(work.id)}">
            <option value="">Без привязки к складу (свой материал)</option>
            ${activeStock.map(s => `<option value="${finEsc(s.id)}" ${s.id === mat.stock_id ? 'selected' : ''}>${finEsc(s.name)}${s.sku ? ' · ' + finEsc(s.sku) : ''} (${finEsc(s.unit || 'шт')})</option>`).join('')}
          </select>
          <p class="fin-field-error" data-fin-error="stock_id" hidden></p>
        </div>
        <div class="fin-field">
          <label>Наименование</label>
          <input type="text" name="title" data-fin-field="title" value="${finEsc(mat.title || '')}" maxlength="300">
          <p class="fin-field-error" data-fin-error="title" hidden></p>
        </div>
        <div class="fin-field">
          <label>Количество</label>
          <input type="number" name="qty_plan" data-fin-field="qty_plan" min="0.001" step="0.001" value="${finEsc(mat.qty_plan ?? 1)}">
          <p class="fin-field-error" data-fin-error="qty_plan" hidden></p>
        </div>
        <div class="fin-field">
          <label>Единица</label>
          <input type="text" name="unit" data-fin-field="unit" maxlength="40" value="${finEsc(mat.unit || 'шт')}">
          <p class="fin-field-error" data-fin-error="unit" hidden></p>
        </div>
        <div class="fin-field">
          <label>Цена продажи за ед.</label>
          <input type="number" name="sale_price" data-fin-field="sale_price" min="0" step="0.01" value="${finEsc(mat.sale_price ?? 0)}">
          <p class="fin-field-error" data-fin-error="sale_price" hidden></p>
        </div>
        <div class="fin-field">
          <label>Себестоимость за ед.</label>
          <input type="number" name="unit_cost" data-fin-field="unit_cost" min="0" step="0.01" value="${finEsc(mat.unit_cost ?? 0)}">
          <p class="fin-field-error" data-fin-error="unit_cost" hidden></p>
        </div>
      </div>
      <div class="fin-btn-row">
        <button type="button" class="fin-btn fin-btn-primary fin-btn-sm" data-fin-action="mat-save" data-fin-work="${finEsc(work.id)}" data-fin-material="${isNew ? '' : finEsc(mat.id)}">${isNew ? 'Добавить' : 'Сохранить материал'}</button>
        <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" data-fin-action="mat-cancel" data-fin-work="${finEsc(work.id)}">Отмена</button>
      </div>
    </div>`;
  }

  function renderWorkDetails(work, profiles) {
    const editable = !!view?.editable;
    const hideMoney = !!view?.hide_money;
    const currency = view?.currency || 'грн';
    const participants = view?.task?.participants || [];
    const teamIds = new Set(work.team_ids || []);
    const mats = Array.isArray(work.materials) ? work.materials : [];
    const terms = work.terms || {};
    const loc = terms.local || {};
    const inh = terms.inherited || {};
    const catalogChanged = work.norm_raised || Math.abs(Number(work.norm_hours) - Number(work.catalog_norm_hours)) > 0.0005;

    const understaffedBanner = work.flag_understaffed
      ? `<div class="fin-warning" role="status">
          <div class="fin-warning-text">
            <span class="fin-status-badge is-attention">Недостаточно исполнителей</span>
            <span>Назначено ${finEsc(String(work.team_size))} из ${finEsc(String(work.crew_size))} по регламенту.${work.can_raise_norm ? ` Увеличить норму до ${finEsc(finHours(work.raise_norm_to, 'н/ч'))}?` : ''}</span>
          </div>
          ${editable && work.can_raise_norm ? `<div class="fin-btn-row"><button type="button" class="fin-btn fin-btn-secondary fin-btn-xs" data-fin-action="raise-norm" data-fin-work="${finEsc(work.id)}">Увеличить норму до ${finEsc(finHours(work.raise_norm_to, 'н/ч'))}</button></div>` : ''}
        </div>`
      : '';

    const resetNormBar = editable && (work.norm_raised || catalogChanged)
      ? `<div class="fin-btn-row">
          <span class="fin-tag is-manual">Изменено вручную</span>
          <button type="button" class="fin-btn fin-btn-ghost fin-btn-xs" data-fin-action="reset-norm" data-fin-work="${finEsc(work.id)}">Вернуть норму ${finEsc(finHours(work.catalog_norm_hours, 'н/ч'))}</button>
        </div>`
      : '';

    const moneyStats = hideMoney
      ? ''
      : `<dl class="fin-terms-summary fin-work-money-stats">
          <div class="fin-summary-item">
            <span class="fin-summary-label">Тариф работы</span>
            <strong class="fin-summary-value">${finEsc(finMoneyTable(work.effective_work_rate, currency))}/ч</strong>
          </div>
          <div class="fin-summary-item">
            <span class="fin-summary-label">Плановый приход</span>
            <strong class="fin-summary-value">${finEsc(finMoneyTable(work.plan_revenue, currency))}</strong>
          </div>
          <div class="fin-summary-item">
            <span class="fin-summary-label">Плановая себестоимость</span>
            <strong class="fin-summary-value">${finEsc(finMoneyTable(work.plan_cost, currency))}</strong>
          </div>
        </dl>`;

    const crewDisabled = !editable || work.has_fact;
    const crewSection = `<section class="fin-work-subpanel">
      <div class="fin-inline-head">
        <h5>Команда работы</h5>
        ${work.has_fact ? '<span class="fin-tag">По работе уже принят факт — команду менять нельзя</span>' : ''}
      </div>
      ${participants.length
        ? `<div class="fin-crew-picker">
            ${participants.map(p => `<label class="fin-check-chip">
              <input type="checkbox" data-fin-crew-check="${finEsc(work.id)}" value="${finEsc(p.id)}" ${teamIds.has(p.id) ? 'checked' : ''} ${crewDisabled ? 'disabled' : ''}>
              <span>${finEsc(p.full_name)}</span>
            </label>`).join('')}
          </div>
          ${editable ? `<div class="fin-btn-row"><button type="button" class="fin-btn fin-btn-secondary fin-btn-xs" data-fin-action="crew-save" data-fin-work="${finEsc(work.id)}" ${crewDisabled ? 'disabled' : ''}>Сохранить команду</button></div>` : ''}`
        : '<p class="fin-card-sub">В задании пока не выбраны исполнители. Назначьте команду задания в «Изменить».</p>'}
      <p class="fin-field-error" data-fin-error="profile_ids" hidden></p>
    </section>`;

    const manualParamsSection = editable && !work.catalog_id
      ? `<section class="fin-work-subpanel" data-fin-manual-edit="${finEsc(work.id)}">
          <h5>Параметры работы</h5>
          <div class="fin-grid-cr">
            <div class="fin-field">
              <label>Название</label>
              <input type="text" name="title" data-fin-field="title" value="${finEsc(work.title)}" maxlength="300">
            </div>
            <div class="fin-field">
              <label>Объём, чел·ч</label>
              <input type="number" name="labor_hours" data-fin-field="labor_hours" min="0.001" step="0.001" value="${finEsc(work.labor_hours)}">
            </div>
            <div class="fin-field">
              <label>Регламент, чел.</label>
              <input type="number" name="crew_size" data-fin-field="crew_size" min="1" max="100" step="1" value="${finEsc(work.crew_size)}">
            </div>
          </div>
          <div class="fin-btn-row">
            <button type="button" class="fin-btn fin-btn-secondary fin-btn-xs" data-fin-action="work-save-params" data-fin-work="${finEsc(work.id)}">Сохранить параметры</button>
          </div>
        </section>`
      : '';

    const curWarr = loc.warranty === true ? 'true' : loc.warranty === false ? 'false' : '';
    const curPayer = loc.payer_profile_id || '';
    const curRate = loc.special_rate != null ? String(loc.special_rate) : '';
    const curReason = loc.reason || '';
    const termsSection = !hideMoney && editable
      ? `<details class="fin-work-terms-box" data-fin-work-terms="${finEsc(work.id)}">
          <summary>Условия оплаты работы · ${finEsc(termsLabel(terms))}${terms.payer_name ? ' · ' + finEsc(terms.payer_name) : ''}</summary>
          <div class="fin-terms-form">
            <div class="fin-grid-2">
              <div class="fin-field">
                <label>Режим</label>
                <select name="warranty" data-fin-field="warranty">
                  <option value="" ${curWarr === '' ? 'selected' : ''}>Наследовать · ${finEsc(termsLabel(inh))}</option>
                  <option value="false" ${curWarr === 'false' ? 'selected' : ''}>Платная</option>
                  <option value="true" ${curWarr === 'true' ? 'selected' : ''}>Гарантийная</option>
                </select>
              </div>
              <div class="fin-field">
                <label>Плательщик</label>
                <select name="payer_profile_id" data-fin-field="payer_profile_id">
                  <option value="" ${curPayer === '' ? 'selected' : ''}>Наследовать · ${finEsc(inh.payer_name || 'По умолчанию')}</option>
                  ${(profiles || []).map(p => `<option value="${finEsc(p.id)}" ${p.id === curPayer ? 'selected' : ''}>${finEsc(p.name)}</option>`).join('')}
                </select>
              </div>
              <div class="fin-field">
                <label>Спецставка, ${finEsc(currency)}/ч</label>
                <input type="number" name="special_rate" data-fin-field="special_rate" min="0" step="0.01" placeholder="По тарифу" value="${finEsc(curRate)}">
              </div>
              <div class="fin-field">
                <label>Причина</label>
                <input type="text" name="reason" data-fin-field="reason" maxlength="300" value="${finEsc(curReason)}">
              </div>
            </div>
            <div class="fin-btn-row">
              <button type="button" class="fin-btn fin-btn-secondary fin-btn-xs" data-fin-action="work-terms-save" data-fin-work="${finEsc(work.id)}">Сохранить условия</button>
              ${terms.is_overridden ? `<button type="button" class="fin-btn fin-btn-ghost fin-btn-xs" data-fin-action="work-terms-reset" data-fin-work="${finEsc(work.id)}">Вернуть условия задания</button>` : ''}
            </div>
          </div>
        </details>`
      : '';

    const materialsSection = `<section class="fin-work-subpanel fin-work-materials">
      <div class="fin-inline-head">
        <h5>Материалы работы (${mats.length})</h5>
        ${editable ? `<button type="button" class="fin-btn fin-btn-secondary fin-btn-xs" data-fin-action="mat-new" data-fin-work="${finEsc(work.id)}">+ Добавить материал</button>` : ''}
      </div>
      ${renderMaterialEditor(work)}
      ${mats.length
        ? `<div class="fin-table-wrap"><table class="fin-table fin-materials-table">
            <thead><tr>
              <th>Материал</th>
              <th>Количество</th>
              ${hideMoney ? '' : '<th>Продажа за ед.</th><th>Себест. за ед.</th><th>План продажа / себест.</th>'}
              ${editable ? '<th>Действия</th>' : ''}
            </tr></thead>
            <tbody>
              ${mats.map(m => `<tr>
                <td><strong>${finEsc(m.title)}</strong></td>
                <td>${finEsc(finHours(m.qty_plan, m.unit))}</td>
                ${hideMoney ? '' : `<td>${finEsc(finMoneyTable(m.effective_unit_sale, currency))}</td><td>${finEsc(finMoneyTable(m.unit_cost, currency))}</td><td>${finEsc(finMoneyTable(m.plan_sale, currency))} / ${finEsc(finMoneyTable(m.plan_cost, currency))}</td>`}
                ${editable ? `<td class="fin-row-actions">
                  <button type="button" class="fin-btn fin-btn-ghost fin-btn-xs" data-fin-action="mat-edit" data-fin-work="${finEsc(work.id)}" data-fin-material="${finEsc(m.id)}">Изм.</button>
                  <button type="button" class="fin-btn fin-btn-ghost fin-btn-xs" data-fin-action="mat-remove" data-fin-material="${finEsc(m.id)}" data-fin-rev="${finEsc(String(m.revision))}">Удал.</button>
                </td>` : ''}
              </tr>`).join('')}
            </tbody>
          </table></div>`
        : '<p class="fin-card-sub">Материалы для этой работы не запланированы.</p>'}
    </section>`;

    const removeFooter = editable && !work.has_fact
      ? `<div class="fin-btn-row fin-work-remove-row">
          <button type="button" class="fin-btn fin-btn-ghost fin-btn-xs" data-fin-action="work-remove" data-fin-work="${finEsc(work.id)}" data-fin-rev="${finEsc(String(work.revision))}">Удалить работу из сметы</button>
        </div>`
      : '';

    return `<div class="fin-work-detail" data-fin-work-detail="${finEsc(work.id)}">
      <div class="fin-alert fin-alert-error" data-fin-error-summary role="alert" hidden></div>
      ${understaffedBanner}
      ${resetNormBar}
      ${moneyStats}
      ${crewSection}
      ${manualParamsSection}
      ${termsSection}
      ${materialsSection}
      ${removeFooter}
    </div>`;
  }

  function render() {
    if (!root || destroyed || !view) return;
    ensureSurface();
    const d = view;
    const hideMoney = !!d.hide_money;
    const currency = d.currency || 'грн';
    const totals = d.totals || {};
    const chain = d.chain || {};
    const works = Array.isArray(d.works) ? d.works : [];
    const flags = Array.isArray(d.review_flags) ? d.review_flags : [];
    const termProfiles = termProfilesCache || [];
    const query = search.trim().toLocaleLowerCase('ru');
    const visibleWorks = works.filter(w => {
      if (!query) return true;
      const crewText = (w.team || []).map(p => p.full_name).join(' ');
      return normMatch(w.title, query) || normMatch(crewText, query);
    });

    const toolbar = `<div class="fin-toolbar fin-work-toolbar">
      <div class="fin-segmented" role="group" aria-label="Работы задания">
        <button type="button" data-fin-mode="estimate" aria-pressed="${mode === 'estimate'}">Смета</button>
        <button type="button" data-fin-mode="actual" aria-pressed="${mode === 'actual'}">Приёмка факта</button>
      </div>
      ${d.hide_money ? '' : '<a class="fin-link-btn fin-catalog-link" href="#/catalog/works" data-fin-open-catalog>Каталог работ</a>'}
    </div>`;
    const addActions = d.editable && mode === 'estimate' ? `<div class="fin-btn-row">
        <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-fin-action="open-add-catalog">Добавить из каталога</button>
        <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-fin-action="open-add-manual">Добавить вручную</button>
      </div>` : '';

    if (mode === 'actual') {
      factModule?.destroy();
      root.innerHTML = `${toolbar}<section class="fin-estimate-shell" aria-label="Приёмка факта">
        <div data-task-fact-host></div>
      </section>`;
      factModule = mountTaskFact({
        root: root.querySelector('[data-task-fact-host]'),
        db,
        taskId,
        currency,
        // Факт меняет статусы работ и стадию задания: обновляем сведения задания, не перерисовывая факт.
        onChanged: async change => {
          const res = await db.rpc('fin_task_view', { p_task_id: taskId });
          if (!res.error && !destroyed) { view = res.data; onViewChange?.(view); }
          onFactChanged?.(change);
        }
      });
      void factModule.load();
      wireHandlers(termProfiles);
      return;
    }

    const flagsHtml = flags.length
      ? `<div class="fin-alert fin-alert-warn" role="status">
          <div>
            <strong>Требует проверки после переноса</strong>
            <ul class="fin-flag-list">${flags.map(f => `<li>${finEsc(f.reason)}</li>`).join('')}</ul>
          </div>
        </div>`
      : '';

    // Макет v17: одна строка «Длительность · Плановый объём · Материалы».
    const summaryStrip = `<dl class="fin-estimate-totals fin-estimate-line">
      <div><dt>Длительность задания</dt><dd data-fin-metric="duration">${finEsc(finHours(chain.hours ?? totals.duration_hours ?? 0, 'н/ч'))}</dd></div>
      <div><dt>Плановый объём</dt><dd data-fin-metric="man-hours">${finEsc(finHours(totals.plan_man_hours ?? 0, 'чел·ч'))}</dd></div>
      <div><dt>Материалы</dt><dd data-fin-metric="materials">${finEsc(String(totals.materials_count ?? 0))} поз.${hideMoney ? '' : ` · ${finEsc(finMoneySummary(totals.materials_plan_sale ?? 0, currency))}`}</dd></div>
    </dl>`;

    const searchBox = works.length
      ? `<div class="fin-search-row">
          <input type="search" class="fin-search-input" data-fin-search placeholder="Найти работу или исполнителя…" aria-label="Найти работу" value="${finEsc(search)}">
          <span class="fin-card-sub">${finEsc(String(visibleWorks.length))} из ${finEsc(String(works.length))}</span>
        </div>`
      : '';

    const colSpan = hideMoney ? 6 : 7;
    const tableHtml = visibleWorks.length
      ? `<div class="fin-table-wrap"><table class="fin-table fin-estimate-table" aria-label="Смета работ">
          <thead><tr>
            <th>Работа</th>
            <th>Исполнители</th>
            <th>Норма / регламент</th>
            <th>Трудозатраты</th>
            ${hideMoney ? '' : '<th>Плановый приход</th>'}
            <th>Состояние</th>
            <th><span class="sr-only">Действия</span></th>
          </tr></thead>
          <tbody>
            ${visibleWorks.map(w => {
              const isOpen = expandedWorks.has(w.id);
              const crewChips = (w.team || []).length
                ? `<div class="fin-crew-chips">${w.team.map(p => `<span>${finEsc(p.full_name)}</span>`).join('')}</div>`
                : '<span class="fin-card-sub">—</span>';
              const normManual = w.norm_raised || Math.abs(Number(w.norm_hours) - Number(w.catalog_norm_hours)) > 0.0005;
              const termTag = `<div class="fin-work-term-tags">
                <span class="fin-tag ${w.terms?.warranty ? 'is-manual' : ''}">${finEsc(termsLabel(w.terms))}</span>
                ${w.terms?.is_overridden ? '<span class="fin-tag">свои условия</span>' : ''}
              </div>`;
              return `<tr data-fin-work-row="${finEsc(w.id)}" class="${isOpen ? 'is-expanded' : ''}">
                <td data-label="Работа"><strong>${finEsc(w.title)}</strong>${termTag}</td>
                <td data-label="Исполнители">${crewChips}</td>
                <td data-label="Норма / регламент">
                  <strong>${finEsc(finHours(w.norm_hours, 'н/ч'))}</strong>
                  <div class="fin-card-sub">Регламент · ${finEsc(finInt(w.crew_size, 'чел.'))}</div>
                  ${normManual ? '<span class="fin-tag is-manual">Изменено вручную</span>' : ''}
                </td>
                <td data-label="Трудозатраты"><strong>${finEsc(finHours(w.plan_man_hours, 'чел·ч'))}</strong></td>
                ${hideMoney ? '' : `<td data-label="Плановый приход"><strong>${finEsc(finMoneyTable(w.plan_revenue, currency))}</strong></td>`}
                <td data-label="Состояние">${workStatusBadge(w)}</td>
                <td class="fin-row-actions">
                  <button type="button" class="fin-btn fin-btn-secondary fin-btn-xs" data-fin-work-toggle="${finEsc(w.id)}" aria-expanded="${isOpen}">${d.editable ? 'Команда и условия' : (isOpen ? 'Свернуть' : 'Подробнее')}</button>
                  <button type="button" class="fin-btn fin-btn-secondary fin-btn-xs fin-work-disclose" data-fin-work-disclose="${finEsc(w.id)}" aria-expanded="${isOpen}" aria-label="${isOpen ? 'Свернуть' : 'Раскрыть'} работу ${finEsc(w.title)}"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
                </td>
              </tr>` + (isOpen ? `<tr class="fin-detail-row"><td colspan="${colSpan}">${renderWorkDetails(w, termProfiles)}</td></tr>` : '');
            }).join('')}
          </tbody>
        </table></div>`
      : `<p class="fin-card-sub fin-empty">${works.length ? 'По вашему запросу работы не найдены.' : 'В смете задания пока нет работ. Добавьте работу из каталога или вручную.'}</p>`;

    root.innerHTML = `${toolbar}<section class="fin-card fin-estimate-shell" aria-label="Смета работ">
      <div class="fin-card-head">
        <div>
          <h3 class="fin-card-title">Смета работ</h3>

        </div>
        ${statusNotice ? `<span class="fin-status-msg" role="status">${finEsc(statusNotice)}</span>` : ''}
        ${addActions}
      </div>
      ${flagsHtml}
      ${summaryStrip}
      ${renderAddPanel()}
      ${searchBox}
      ${tableHtml}
    </section>
    ${works.length && !['completed', 'cancelled', 'paused'].includes(d.task?.status)
      ? '<footer class="fin-works-footer" data-fin-works-footer><button type="button" class="fin-btn fin-btn-primary" data-fin-works-fact>К приёмке факта <span aria-hidden="true">→</span></button></footer>'
      : ''}`;

    wireHandlers(termProfiles);
  }

  function wireHandlers(profiles) {
    if (!root) return;

    root.querySelectorAll('[data-fin-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.finMode || 'estimate';
        if (next === mode) return;
        if (mode === 'actual' && factModule?.isDirty() && !root.ownerDocument.defaultView.confirm('Несохранённый факт будет потерян. Перейти к смете?')) return;
        mode = next;
        if (mode !== 'actual') { factModule?.destroy(); factModule = null; }
        render();
      });
    });

    // Закреплённая кнопка под сметой (макет v17): переход к приёмке факта.
    root.querySelector('[data-fin-works-fact]')?.addEventListener('click', () => {
      mode = 'actual';
      render();
      root.scrollIntoView?.({ block: 'start' });
    });

    root.querySelector('[data-fin-search]')?.addEventListener('input', e => {
      search = e.target.value;
      const start = e.target.selectionStart;
      render();
      const input = root.querySelector('[data-fin-search]');
      if (input) {
        input.focus();
        if (typeof start === 'number') input.setSelectionRange(start, start);
      }
    });

    root.querySelector('[data-fin-action="open-add-catalog"]')?.addEventListener('click', () => {
      addMode = addMode === 'catalog' ? null : 'catalog';
      render();
    });

    root.querySelector('[data-fin-action="open-add-manual"]')?.addEventListener('click', () => {
      addMode = addMode === 'manual' ? null : 'manual';
      render();
    });

    root.querySelectorAll('[data-fin-action="close-add"]').forEach(btn => {
      btn.addEventListener('click', () => {
        addMode = null;
        render();
      });
    });

    root.querySelector('[data-fin-action="submit-add-catalog"]')?.addEventListener('click', async () => {
      const panel = root.querySelector('[data-fin-add-panel="catalog"]');
      const catalogId = panel?.querySelector('[name="catalog_id"]')?.value || '';
      clearFinErrors(panel);
      if (!catalogId) {
        showFinError(panel, { details: JSON.stringify({ code: 'invalid_catalog', target: 'catalog_id' }), message: 'Выберите работу из каталога.' });
        return;
      }
      await runMutation(panel, 'work-add-cat', 'fin_work_save', {
        p_operation_id: finOperationId('work-cat'),
        p_task_id: taskId,
        p_work_id: null,
        p_revision: 0,
        p_data: { catalog_id: catalogId }
      }, res => {
        addMode = null;
        if (res?.work_id) expandedWorks.add(res.work_id);
        statusNotice = 'Работа добавлена в смету';
      });
    });

    root.querySelector('[data-fin-action="submit-add-manual"]')?.addEventListener('click', async () => {
      const panel = root.querySelector('[data-fin-add-panel="manual"]');
      clearFinErrors(panel);
      const title = panel?.querySelector('[name="title"]')?.value?.trim() || '';
      const labor = Number(panel?.querySelector('[name="labor_hours"]')?.value);
      const crewSize = Number(panel?.querySelector('[name="crew_size"]')?.value);
      await runMutation(panel, 'work-add-man', 'fin_work_save', {
        p_operation_id: finOperationId('work-man'),
        p_task_id: taskId,
        p_work_id: null,
        p_revision: 0,
        p_data: { title, labor_hours: labor, crew_size: crewSize }
      }, res => {
        addMode = null;
        if (res?.work_id) expandedWorks.add(res.work_id);
        statusNotice = 'Работа добавлена в смету';
      });
    });

    // «Команда и условия» и стрелка у строки (макет v17) раскрывают одну и ту же панель работы.
    root.querySelectorAll('[data-fin-work-toggle],[data-fin-work-disclose]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const wId = btn.dataset.finWorkToggle || btn.dataset.finWorkDisclose;
        if (expandedWorks.has(wId)) expandedWorks.delete(wId);
        else {
          expandedWorks.add(wId);
          if (!view?.hide_money && !profiles.length) await ensureProfiles();
        }
        render();
      });
    });

    root.querySelectorAll('[data-fin-action="crew-save"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const wId = btn.dataset.finWork;
        const work = findWork(wId);
        const detail = root.querySelector(`[data-fin-work-detail="${wId}"]`);
        if (!work || !detail) return;
        const selected = [...detail.querySelectorAll(`[data-fin-crew-check="${wId}"]:checked`)].map(el => el.value);
        await runMutation(detail, 'crew-set', 'fin_work_crew_set', {
          p_operation_id: finOperationId('work-crew'),
          p_work_id: wId,
          p_revision: work.revision,
          p_profile_ids: selected
        }, () => {
          statusNotice = 'Команда работы обновлена';
        });
      });
    });

    root.querySelectorAll('[data-fin-action="raise-norm"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const wId = btn.dataset.finWork;
        const work = findWork(wId);
        const detail = root.querySelector(`[data-fin-work-detail="${wId}"]`);
        if (!work) return;
        await runMutation(detail || root, 'raise-norm', 'fin_work_raise_norm', {
          p_operation_id: finOperationId('work-norm'),
          p_work_id: wId,
          p_revision: work.revision
        }, () => {
          statusNotice = 'Норма увеличена';
        });
      });
    });

    root.querySelectorAll('[data-fin-action="reset-norm"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const wId = btn.dataset.finWork;
        const work = findWork(wId);
        const detail = root.querySelector(`[data-fin-work-detail="${wId}"]`);
        if (!work) return;
        await runMutation(detail || root, 'reset-norm', 'fin_work_save', {
          p_operation_id: finOperationId('work-reset'),
          p_task_id: taskId,
          p_work_id: wId,
          p_revision: work.revision,
          p_data: { reset_norm: true }
        }, () => {
          statusNotice = 'Норма возвращена по регламенту';
        });
      });
    });

    root.querySelectorAll('[data-fin-action="work-save-params"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const wId = btn.dataset.finWork;
        const work = findWork(wId);
        const detail = root.querySelector(`[data-fin-work-detail="${wId}"]`);
        const box = detail?.querySelector(`[data-fin-manual-edit="${wId}"]`);
        if (!work || !box) return;
        await runMutation(detail, 'work-params', 'fin_work_save', {
          p_operation_id: finOperationId('work-edit'),
          p_task_id: taskId,
          p_work_id: wId,
          p_revision: work.revision,
          p_data: {
            title: box.querySelector('[name="title"]')?.value?.trim() || '',
            labor_hours: Number(box.querySelector('[name="labor_hours"]')?.value),
            crew_size: Number(box.querySelector('[name="crew_size"]')?.value)
          }
        }, () => {
          statusNotice = 'Параметры работы сохранены';
        });
      });
    });

    root.querySelectorAll('[data-fin-action="work-remove"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const wId = btn.dataset.finWork;
        const rev = Number(btn.dataset.finRev);
        const detail = root.querySelector(`[data-fin-work-detail="${wId}"]`);
        await runMutation(detail || root, 'work-rem', 'fin_work_remove', {
          p_operation_id: finOperationId('work-del'),
          p_work_id: wId,
          p_revision: rev
        }, () => {
          expandedWorks.delete(wId);
          statusNotice = 'Работа удалена из сметы';
        });
      });
    });

    root.querySelectorAll('[data-fin-action="work-terms-save"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const wId = btn.dataset.finWork;
        const work = findWork(wId);
        const detail = root.querySelector(`[data-fin-work-detail="${wId}"]`);
        const box = detail?.querySelector(`[data-fin-work-terms="${wId}"]`);
        if (!work || !box) return;
        const wVal = box.querySelector('[name="warranty"]')?.value;
        const pVal = box.querySelector('[name="payer_profile_id"]')?.value || null;
        const rRaw = box.querySelector('[name="special_rate"]')?.value?.trim() || '';
        const reason = box.querySelector('[name="reason"]')?.value?.trim() || '';
        const warranty = wVal === 'true' ? true : wVal === 'false' ? false : null;
        const specialRate = rRaw === '' ? null : Number(rRaw);
        clearFinErrors(detail);
        busy = true;
        try {
          const { error } = await db.rpc('fin_terms_set', {
            p_operation_id: finOperationId('work-terms'),
            p_scope_kind: 'work',
            p_scope_id: wId,
            p_revision: Number(work.terms?.local?.revision || 0),
            p_warranty: warranty,
            p_payer_profile_id: pVal,
            p_special_rate: specialRate,
            p_reason: reason
          });
          if (error) throw error;
          statusNotice = 'Условия работы сохранены';
          await load();
          onTermsChanged?.();
        } catch (err) {
          showFinError(detail, err);
        } finally {
          busy = false;
        }
      });
    });

    root.querySelectorAll('[data-fin-action="work-terms-reset"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const wId = btn.dataset.finWork;
        const work = findWork(wId);
        const detail = root.querySelector(`[data-fin-work-detail="${wId}"]`);
        if (!work) return;
        clearFinErrors(detail);
        busy = true;
        try {
          const { error } = await db.rpc('fin_terms_set', {
            p_operation_id: finOperationId('work-terms-reset'),
            p_scope_kind: 'work',
            p_scope_id: wId,
            p_revision: Number(work.terms?.local?.revision || 0),
            p_warranty: null,
            p_payer_profile_id: null,
            p_special_rate: null,
            p_reason: 'Сброс к условиям задания'
          });
          if (error) throw error;
          statusNotice = 'Условия сброшены к заданию';
          await load();
          onTermsChanged?.();
        } catch (err) {
          showFinError(detail, err);
        } finally {
          busy = false;
        }
      });
    });

    root.querySelectorAll('[data-fin-action="mat-new"]').forEach(btn => {
      btn.addEventListener('click', () => {
        editingMaterialWork.set(btn.dataset.finWork, 'new');
        render();
      });
    });

    root.querySelectorAll('[data-fin-action="mat-edit"]').forEach(btn => {
      btn.addEventListener('click', () => {
        const wId = btn.dataset.finWork;
        const work = findWork(wId);
        const mat = work?.materials?.find(m => m.id === btn.dataset.finMaterial);
        if (mat) {
          editingMaterialWork.set(wId, mat);
          render();
        }
      });
    });

    root.querySelectorAll('[data-fin-action="mat-cancel"]').forEach(btn => {
      btn.addEventListener('click', () => {
        editingMaterialWork.delete(btn.dataset.finWork);
        render();
      });
    });

    root.querySelectorAll('[data-fin-mat-stock]').forEach(sel => {
      sel.addEventListener('change', () => {
        const wId = sel.dataset.finMatStock;
        const form = root.querySelector(`[data-fin-material-editor="${wId}"]`);
        const picked = (stockCatalog || []).find(s => s.id === sel.value);
        if (!form || !picked) return;
        form.querySelector('[name="title"]').value = picked.name || '';
        form.querySelector('[name="unit"]').value = picked.unit || 'шт';
        form.querySelector('[name="sale_price"]').value = String(picked.price ?? 0);
        form.querySelector('[name="unit_cost"]').value = String(picked.cost ?? 0);
      });
    });

    root.querySelectorAll('[data-fin-action="mat-save"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const wId = btn.dataset.finWork;
        const mId = btn.dataset.finMaterial || null;
        const work = findWork(wId);
        const mat = mId ? work?.materials?.find(m => m.id === mId) : null;
        const form = root.querySelector(`[data-fin-material-editor="${wId}"]`);
        if (!form) return;
        const stockId = form.querySelector('[name="stock_id"]')?.value || null;
        const title = form.querySelector('[name="title"]')?.value?.trim() || '';
        const unit = form.querySelector('[name="unit"]')?.value?.trim() || 'шт';
        const qtyPlan = Number(form.querySelector('[name="qty_plan"]')?.value);
        const salePrice = Number(form.querySelector('[name="sale_price"]')?.value);
        const unitCost = Number(form.querySelector('[name="unit_cost"]')?.value);
        await runMutation(form, 'mat-save', 'fin_material_save', {
          p_operation_id: finOperationId('mat-save'),
          p_task_id: taskId,
          p_work_id: wId,
          p_material_id: mId,
          p_revision: mat ? mat.revision : 0,
          p_data: {
            stock_id: stockId,
            title,
            unit,
            qty_plan: qtyPlan,
            sale_price: salePrice,
            unit_cost: unitCost
          }
        }, () => {
          editingMaterialWork.delete(wId);
          statusNotice = mId ? 'Материал обновлён' : 'Материал добавлен';
        });
      });
    });

    root.querySelectorAll('[data-fin-action="mat-remove"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const mId = btn.dataset.finMaterial;
        const rev = Number(btn.dataset.finRev);
        await runMutation(root, 'mat-del', 'fin_material_remove', {
          p_operation_id: finOperationId('mat-del'),
          p_material_id: mId,
          p_revision: rev
        }, () => {
          statusNotice = 'Материал удалён';
        });
      });
    });
  }

  function findWork(workId) {
    return (view?.works || []).find(w => w.id === workId) || null;
  }

  async function runMutation(errorHost, _tag, rpcName, args, onSuccess) {
    if (busy) return;
    clearFinErrors(errorHost);
    busy = true;
    try {
      const { data, error } = await db.rpc(rpcName, args);
      if (error) throw error;
      if (data?.view) {
        view = data.view;
      } else {
        const reloadRes = await db.rpc('fin_task_view', { p_task_id: taskId });
        if (reloadRes.error) throw reloadRes.error;
        view = reloadRes.data;
      }
      onSuccess?.(data);
      if (!view?.hide_money) await ensureProfiles();
      render();
      applyTaskSituation({ root, view, onNavigateTab });
      onViewChange?.(view);
      onTermsChanged?.();
    } catch (err) {
      const shown = showFinError(errorHost, err);
      if (shown?.parsed?.isConflict) {
        errorHost.querySelector('[data-fin-action="reload"]')?.addEventListener('click', () => {
          void load();
        });
      }
    } finally {
      busy = false;
    }
  }

  async function load() {
    if (!root || !taskId || destroyed) return null;
    if (!view) renderLoading();
    try {
      const { data, error } = await db.rpc('fin_task_view', { p_task_id: taskId });
      if (error) throw error;
      if (destroyed) return null;
      view = data;
      if (!view?.hide_money) await ensureProfiles();
      render();
      applyTaskSituation({ root, view, onNavigateTab });
      onViewChange?.(view);
      return view;
    } catch (err) {
      renderLoadError(err);
      return null;
    }
  }

  return {
    load,
    reload: load,
    getView: () => view,
    focusWork(id) {
      if (mode === 'actual' && factModule?.isDirty() && !root.ownerDocument.defaultView.confirm('Несохранённый факт будет потерян. Открыть смету?')) return;
      factModule?.destroy(); factModule = null;
      mode = 'estimate'; search = ''; expandedWorks.add(id);
      if (view) render();
      const row = Array.from(root.querySelectorAll('[data-fin-work-row]')).find(r => r.dataset.finWorkRow === id);
      row?.scrollIntoView?.({ block: 'center' });
      row?.querySelector('[data-fin-work-toggle]')?.focus({ preventScroll: true });
    },
    setMode(next) { if (next === mode) return; mode = next === 'actual' ? 'actual' : 'estimate'; if (view) render(); },
    isFactDirty: () => !!factModule?.isDirty(),
    destroy() {
      destroyed = true;
      factModule?.destroy();
      if (root) root.innerHTML = '';
    }
  };
}
