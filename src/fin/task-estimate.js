import { mountTaskFact } from './task-fact.js';
import { finEsc, finHours, finMoneyExact, finMoneySummary, finMoneyTable, finInt } from './format.js';

const icon = path => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const ICON_EDIT = icon('<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>');
const ICON_TRASH = icon('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>');
const ICON_PLUS = icon('<path d="M12 5v14M5 12h14"/>');
import { clearFinErrors, finOperationId, showFinError } from './errors.js';

import {orderCode} from '../entity-codes.js';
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

// Reuse summaries only within the same read, never across sessions or edits.
export async function enrichTaskSummaries(db, role, rows = [], known = []) {
  if (role === 'logist' || !rows.length) return rows;
  const summaries = new Map((known || []).filter(row => row?.fin_summary).map(row => [row.id, row.fin_summary]));
  const missing = new Set(rows.map(row => row?.id).filter(id => id && !summaries.has(id)));
  if (missing.size) {
    try {
      for (const [id, summary] of await fetchTaskSummaries(db, [...missing])) summaries.set(id, summary);
    } catch (e) {
      console.warn('fin_task_summaries:', e);
    }
  }
  for (const row of rows) if (summaries.has(row?.id)) row.fin_summary = summaries.get(row.id);
  return rows;
}

export function mountTaskEstimate({
  root,
  db,
  taskId,
  stockCatalog = [],
  workCatalog = [],
  onViewChange,
  onTermsChanged,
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
              return `<option value="${finEsc(w.id)}">${finEsc(w.name)} · ${finEsc(finHours(norm, 'нормо-ч'))} · ${finEsc(finInt(w.crew_size || 1, 'чел.'))}</option>`;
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
            <span>Назначено ${finEsc(String(work.team_size))} из ${finEsc(String(work.crew_size))} по регламенту.${work.can_raise_norm ? ` Увеличить норму до ${finEsc(finHours(work.raise_norm_to, 'нормо-ч'))}?` : ''}</span>
          </div>
          ${editable && work.can_raise_norm ? `<div class="fin-btn-row"><button type="button" class="fin-btn fin-btn-secondary fin-btn-xs" data-fin-action="raise-norm" data-fin-work="${finEsc(work.id)}">Увеличить норму до ${finEsc(finHours(work.raise_norm_to, 'нормо-ч'))}</button></div>` : ''}
        </div>`
      : '';

    const resetNormBar = editable && (work.norm_raised || catalogChanged)
      ? `<div class="fin-btn-row">
          <span class="fin-tag is-manual">Изменено вручную</span>
          <button type="button" class="fin-btn fin-btn-ghost fin-btn-xs" data-fin-action="reset-norm" data-fin-work="${finEsc(work.id)}">Вернуть норму ${finEsc(finHours(work.catalog_norm_hours, 'нормо-ч'))}</button>
        </div>`
      : '';

    const moneyStats = hideMoney
      ? ''
      : `<dl class="fin-terms-summary fin-work-money-stats">
          <div class="fin-summary-item">
            <span class="fin-summary-label">Тариф работы</span>
            <strong class="fin-summary-value">${finEsc(finMoneyExact(work.effective_work_rate, currency))}/ч</strong>
          </div>
          <div class="fin-summary-item">
            <span class="fin-summary-label">Плановый приход</span>
            <strong class="fin-summary-value">${finEsc(finMoneyExact(work.plan_revenue, currency))}</strong>
          </div>
          <div class="fin-summary-item">
            <span class="fin-summary-label">Плановая себестоимость</span>
            <strong class="fin-summary-value">${finEsc(finMoneyExact(work.plan_cost, currency))}</strong>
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
`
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
        </section>`
      : '';

    const curWarr = loc.warranty === true ? 'true' : loc.warranty === false ? 'false' : '';
    const curPayer = loc.payer_profile_id || '';
    const curRate = loc.special_rate != null ? String(loc.special_rate) : '';
    const curReason = loc.reason || '';
    const termsSection = !hideMoney && editable
      ? `<section class="fin-work-subpanel fin-work-terms-box" data-fin-work-terms="${finEsc(work.id)}">
          <div class="fin-inline-head"><h5>Условия оплаты</h5><span class="fin-tag">${finEsc(termsLabel(terms))}${terms.payer_name ? ' · ' + finEsc(terms.payer_name) : ''}</span></div>
          <div class="fin-terms-form">
            <div class="fin-grid-4">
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
            ${terms.is_overridden ? `<div class="fin-btn-row"><button type="button" class="fin-btn fin-btn-ghost fin-btn-xs" data-fin-action="work-terms-reset" data-fin-work="${finEsc(work.id)}">Вернуть условия задания</button></div>` : ''}
          </div>
        </section>`
      : '';

    const materialsSection = `<section class="fin-work-subpanel fin-work-materials">
      <div class="fin-inline-head">
        <h5>Материалы работы · ${mats.length}</h5>
        ${editable ? `<button type="button" class="fin-btn fin-btn-secondary fin-btn-xs" data-fin-action="mat-new" data-fin-work="${finEsc(work.id)}">${ICON_PLUS}<span>Добавить материал</span></button>` : ''}
      </div>
      ${renderMaterialEditor(work)}
      ${mats.length
        ? `<div class="fin-table-wrap"><table class="fin-table fin-materials-table">
            <thead><tr>
              <th>Материал</th>
              <th class="fin-num">Количество</th>
              ${hideMoney ? '' : '<th class="fin-num">Продажа за ед.</th><th class="fin-num">Себестоимость за ед.</th><th class="fin-num">Продажа</th><th class="fin-num">Себестоимость</th>'}
              ${editable ? '<th><span class="sr-only">Действия</span></th>' : ''}
            </tr></thead>
            <tbody>
              ${mats.map(m => `<tr>
                <td><strong>${finEsc(m.title)}</strong></td>
                <td class="fin-num" data-label="Количество">${finEsc(finHours(m.qty_plan, m.unit))}</td>
                ${hideMoney ? '' : `<td class="fin-num" data-label="Продажа за ед.">${finEsc(finMoneyExact(m.effective_unit_sale, currency))}</td><td class="fin-num" data-label="Себестоимость за ед.">${finEsc(finMoneyExact(m.unit_cost, currency))}</td><td class="fin-num" data-label="Продажа"><strong>${finEsc(finMoneyExact(m.plan_sale, currency))}</strong></td><td class="fin-num" data-label="Себестоимость">${finEsc(finMoneyExact(m.plan_cost, currency))}</td>`}
                ${editable ? `<td class="fin-row-actions fin-icon-actions">
                  <button type="button" class="fin-btn fin-btn-ghost fin-btn-icon" data-fin-action="mat-edit" data-fin-work="${finEsc(work.id)}" data-fin-material="${finEsc(m.id)}" aria-label="Изменить ${finEsc(m.title)}" title="Изменить">${ICON_EDIT}</button>
                  <button type="button" class="fin-btn fin-btn-ghost fin-btn-icon" data-fin-action="mat-remove" data-fin-material="${finEsc(m.id)}" data-fin-rev="${finEsc(String(m.revision))}" aria-label="Удалить ${finEsc(m.title)}" title="Удалить">${ICON_TRASH}</button>
                </td>` : ''}
              </tr>`).join('')}
            </tbody>
          </table></div>`
        : '<p class="fin-card-sub">Материалы для этой работы не запланированы.</p>'}
    </section>`;

    // Один черновик работы: команда, параметры и условия сохраняются одной кнопкой.
    const canSave = editable && (!crewDisabled || !!manualParamsSection || (!hideMoney && editable));
    const removeFooter = editable
      ? `<div class="fin-work-footer">
          ${!work.has_fact ? `<button type="button" class="fin-btn fin-btn-danger-ghost" data-fin-action="work-remove" data-carried="${!!work.carry_from}" data-fin-work="${finEsc(work.id)}" data-fin-rev="${finEsc(String(work.revision))}">${ICON_TRASH}<span>${work.carry_from?'Вернуть в остаток':'Удалить работу из сметы'}</span></button>` : '<span></span>'}
          ${canSave ? `<div class="fin-work-save">
            <span class="fin-card-sub" data-fin-work-dirty="${finEsc(work.id)}" role="status"></span>
            <button type="button" class="fin-btn fin-btn-secondary" data-fin-action="work-cancel" data-fin-work="${finEsc(work.id)}" disabled>Отменить</button>
            <button type="button" class="fin-btn fin-btn-primary" data-fin-action="work-save" data-fin-work="${finEsc(work.id)}" disabled>Сохранить работу</button>
          </div>` : ''}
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
      <div><dt>Длительность задания</dt><dd data-fin-metric="duration">${finEsc(finHours(chain.hours ?? totals.duration_hours ?? 0, 'нормо-ч'))}</dd></div>
      <div><dt>Плановый объём</dt><dd data-fin-metric="man-hours">${finEsc(finHours(totals.plan_man_hours ?? 0, 'чел·ч'))}</dd></div>
      <div><dt>Материалы</dt><dd data-fin-metric="materials">${finEsc(String(totals.materials_count ?? 0))} поз.${hideMoney ? '' : ` · ${finEsc(finMoneySummary(totals.materials_plan_sale ?? 0, currency))}`}</dd></div>
    </dl>`;

    const searchBox = works.length > 6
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
              const crewNames = [...new Set((w.team || []).map(p => p.full_name))];
              const crewChips = crewNames.length
                ? `<div class="fin-crew-chips">${crewNames.map(name => `<span>${finEsc(name)}</span>`).join('')}</div>`
                : '<span class="fin-card-sub">—</span>';
              const normManual = w.norm_raised || Math.abs(Number(w.norm_hours) - Number(w.catalog_norm_hours)) > 0.0005;
              const termTag = `<div class="fin-work-term-tags">
                <span class="fin-tag ${w.terms?.warranty ? 'is-manual' : ''}">${finEsc(termsLabel(w.terms))}</span>
                ${w.terms?.is_overridden ? '<span class="fin-tag">свои условия</span>' : ''}
              </div>`;
              return `<tr data-fin-work-row="${finEsc(w.id)}" class="${isOpen ? 'is-expanded' : ''}">
                <td data-label="Работа"><strong>${finEsc(w.title)}</strong>${w.carry_from?`<small>Остаток из задания ${finEsc(orderCode(w.carry_from))}</small>`:''}${termTag}</td>
                <td data-label="Исполнители">${crewChips}</td>
                <td data-label="Норма / регламент">
                  <strong>${finEsc(finHours(w.norm_hours, 'нормо-ч'))}</strong>
                  <div class="fin-card-sub">Регламент · ${finEsc(finInt(w.crew_size, 'чел.'))}</div>
                  ${normManual ? '<span class="fin-tag is-manual">Изменено вручную</span>' : ''}
                </td>
                <td data-label="Трудозатраты"><strong>${finEsc(finHours(w.plan_man_hours, 'чел·ч'))}</strong></td>
                ${hideMoney ? '' : `<td data-label="Плановый приход"><strong>${finEsc(finMoneyExact(w.plan_revenue, currency))}</strong></td>`}
                <td data-label="Состояние">${workStatusBadge(w)}</td>
                <td class="fin-row-actions">
                  <button type="button" class="fin-btn fin-btn-secondary fin-btn-xs fin-work-disclose" data-fin-work-toggle="${finEsc(w.id)}" data-fin-work-disclose="${finEsc(w.id)}" aria-expanded="${isOpen}" aria-label="${isOpen ? 'Свернуть' : 'Раскрыть'} работу ${finEsc(w.title)}"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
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
`;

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

    // Черновик работы: что изменено — подсказка у кнопки; «Сохранить работу» отправляет всё по очереди.
    const workDraft = (wId, detail) => {
      const work = findWork(wId);
      if (!work || !detail) return null;
      const crewBoxes = [...detail.querySelectorAll(`[data-fin-crew-check="${wId}"]`)].filter(el => !el.disabled);
      const crew = crewBoxes.filter(el => el.checked).map(el => el.value);
      const sameSet = (a, b) => { const x = new Set(a), y = new Set(b); return x.size === y.size && [...x].every(v => y.has(v)); };
      const crewChanged = crewBoxes.length > 0 && !sameSet(crew, (work.team_ids || []).map(String));
      const box = detail.querySelector(`[data-fin-manual-edit="${wId}"]`);
      const params = box ? {
        title: box.querySelector('[name="title"]')?.value?.trim() || '',
        labor_hours: Number(box.querySelector('[name="labor_hours"]')?.value),
        crew_size: Number(box.querySelector('[name="crew_size"]')?.value)
      } : null;
      const paramsChanged = !!params && (params.title !== work.title || params.labor_hours !== Number(work.labor_hours) || params.crew_size !== Number(work.crew_size));
      const tbox = detail.querySelector(`[data-fin-work-terms="${wId}"]`);
      const loc = work.terms?.local || {};
      const terms = tbox ? {
        warranty: tbox.querySelector('[name="warranty"]')?.value ?? '',
        payer: tbox.querySelector('[name="payer_profile_id"]')?.value || '',
        rate: tbox.querySelector('[name="special_rate"]')?.value?.trim() || '',
        reason: tbox.querySelector('[name="reason"]')?.value?.trim() || ''
      } : null;
      const termsChanged = !!terms && (
        terms.warranty !== (loc.warranty === true ? 'true' : loc.warranty === false ? 'false' : '') ||
        terms.payer !== (loc.payer_profile_id || '') ||
        terms.rate !== (loc.special_rate != null ? String(loc.special_rate) : '') ||
        terms.reason !== (loc.reason || ''));
      return { work, crew, crewChanged, params, paramsChanged, terms, termsChanged };
    };
    root.querySelectorAll('[data-fin-work-detail]').forEach(detail => {
      const wId = detail.dataset.finWorkDetail;
      const update = () => {
        const draft = workDraft(wId, detail);
        if (!draft) return;
        const parts = [draft.crewChanged && 'команда', draft.paramsChanged && 'параметры', draft.termsChanged && 'условия'].filter(Boolean);
        const hint = detail.querySelector(`[data-fin-work-dirty="${wId}"]`);
        if (hint) hint.textContent = parts.length ? 'Изменены: ' + parts.join(', ') : '';
        detail.querySelectorAll('[data-fin-action="work-save"],[data-fin-action="work-cancel"]').forEach(b => { b.disabled = !parts.length || busy; });
      };
      detail.addEventListener('input', update);
      detail.addEventListener('change', update);
      update();
    });
    root.querySelectorAll('[data-fin-action="work-cancel"]').forEach(btn => btn.addEventListener('click', () => render()));
    root.querySelectorAll('[data-fin-action="work-save"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const wId = btn.dataset.finWork;
        const detail = root.querySelector(`[data-fin-work-detail="${wId}"]`);
        const draft = workDraft(wId, detail);
        if (!draft || busy || !(draft.crewChanged || draft.paramsChanged || draft.termsChanged)) return;
        clearFinErrors(detail);
        busy = true;
        const refresh = async () => {
          const res = await db.rpc('fin_task_view', { p_task_id: taskId });
          if (res.error) throw res.error;
          view = res.data;
          return findWork(wId);
        };
        try {
          let work = draft.work;
          if (draft.paramsChanged) {
            const { error } = await db.rpc('fin_work_save', { p_operation_id: finOperationId('work-edit'), p_task_id: taskId, p_work_id: wId, p_revision: work.revision, p_data: draft.params });
            if (error) throw error;
            work = await refresh();
          }
          if (draft.crewChanged) {
            const { error } = await db.rpc('fin_work_crew_set', { p_operation_id: finOperationId('work-crew'), p_work_id: wId, p_revision: work.revision, p_profile_ids: draft.crew });
            if (error) throw error;
            work = await refresh();
          }
          if (draft.termsChanged) {
            const t = draft.terms;
            const { error } = await db.rpc('fin_terms_set', {
              p_operation_id: finOperationId('work-terms'), p_scope_kind: 'work', p_scope_id: wId,
              p_revision: Number(work.terms?.local?.revision || 0),
              p_warranty: t.warranty === 'true' ? true : t.warranty === 'false' ? false : null,
              p_payer_profile_id: t.payer || null,
              p_special_rate: t.rate === '' ? null : Number(t.rate),
              p_reason: t.reason
            });
            if (error) throw error;
            await refresh();
          }
          statusNotice = 'Работа сохранена';
          if (!view?.hide_money) await ensureProfiles();
          busy = false;
          render();
          onViewChange?.(view);
          onTermsChanged?.();
        } catch (err) {
          busy = false;
          showFinError(detail, err);
        } finally {
          busy = false;
        }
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
          statusNotice = btn.dataset.carried==='true' ? 'Работа возвращена в остаток заявки' : 'Работа удалена из сметы';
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
      onViewChange?.(view);
      return view;
    } catch (err) {
      renderLoadError(err);
      return null;
    }
  }

  let opening;
  return {
    load,
    ensureLoaded() {
      if(view)return Promise.resolve(view);
      return opening ??= load().finally(()=>{opening=null;});
    },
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
