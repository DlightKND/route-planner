import {openEntityPanel} from '../entity-actions.js';
import {changePrice} from './linked-actions.js';
import { finEsc, finMoneyTable } from './format.js';
import { clearFinErrors, finOperationId, finOriginBadgeHTML, showFinError } from './errors.js';

function resetButtonLabel(scopeKind) {
  if (scopeKind === 'task') return 'Вернуть условия заявки';
  if (scopeKind === 'work') return 'Вернуть условия задания';
  if (scopeKind === 'circle') return 'Вернуть условия круга';
  return 'Сбросить';
}

export function openPaymentTerms({db,scopeKind,scopeId,trigger,onSaved}) {
  const panel = document.createElement('section');
  panel.setAttribute('data-fin-surface', '');
  const title = scopeKind === 'job' ? 'Тариф заявки' : 'Тариф задания';
  const dialog = openEntityPanel({title, panel, trigger, dispose: true});
  const terms = mountPaymentTerms({
    root: panel, db, scopeKind, scopeId, startEditing: true,
    onSaved(data) {
      dialog.close();
      onSaved?.(data);
    }
  });
  dialog.addEventListener('close', () => terms.destroy(), {once: true});
  void terms.load();
}

export function mountPaymentTerms({ root, db, scopeKind, scopeId, onSaved, startEditing = false } = {}) {
  let destroyed = false;
  let model = null;
  let busy = false;
  let statusNotice = '';
  let editing = startEditing;

  const surfaceHost = () => {
    if (!root) return null;
    if (root.hasAttribute('data-fin-surface')) return root;
    return root.querySelector('[data-fin-surface]') || root;
  };

  function warrantyText(val) {
    return val ? 'Гарантийные работы' : 'Платные работы';
  }

  function hasLocalOverride(data) {
    const loc = data?.local || {};
    return loc.warranty !== null && loc.warranty !== undefined
      || loc.payer_profile_id !== null && loc.payer_profile_id !== undefined
      || loc.special_rate !== null && loc.special_rate !== undefined;
  }

  function renderLoading() {
    if (!root || destroyed) return;
    const attr = root.hasAttribute('data-fin-surface') ? '' : ' data-fin-surface';
    root.innerHTML = `<section class="fin-card fin-terms"${attr} aria-label="Платёжные условия">
      <div class="fin-card-head">
        <div>
          <h3 class="fin-card-title">Платёжные условия</h3>
          <p class="fin-card-sub">Загружаем условия…</p>
        </div>
      </div>
    </section>`;
  }

  function renderLoadError(err) {
    if (!root || destroyed) return;
    const attr = root.hasAttribute('data-fin-surface') ? '' : ' data-fin-surface';
    const msg = err?.message || 'Не удалось загрузить условия оплаты.';
    root.innerHTML = `<section class="fin-card fin-terms"${attr} aria-label="Платёжные условия">
      <div class="fin-card-head">
        <div><h3 class="fin-card-title">Платёжные условия</h3></div>
      </div>
      <div class="fin-alert fin-alert-error" role="alert">
        <span>${finEsc(msg)}</span>
        <button type="button" class="fin-btn fin-btn-secondary fin-btn-xs" data-fin-action="terms-reload">Повторить</button>
      </div>
    </section>`;
    root.querySelector('[data-fin-action="terms-reload"]')?.addEventListener('click', () => {
      void load();
    });
  }

  function render() {
    if (!root || destroyed || !model) return;
    const d = model;
    const loc = d.local || {};
    const inh = d.inherited || {};
    const profiles = Array.isArray(d.profiles) ? d.profiles : [];
    const exceptions = Array.isArray(d.exceptions) ? d.exceptions : [];
    const overridden = !!d.is_overridden;
    const hasLocal = hasLocalOverride(d);

    let originLabel = 'По умолчанию';
    if (scopeKind === 'job') {
      originLabel = overridden ? 'Задано в заявке' : 'По умолчанию';
    } else if (overridden) {
      originLabel = d.origin_label ? `Свои условия · ${d.origin_label}` : 'Свои условия';
    } else {
      originLabel = d.origin_label || 'По умолчанию';
    }

    // Макет v17: условия одной строкой — режим · плательщик · ставка · откуда взяты.
    const source = scopeKind === 'job' ? 'Наследуются заданиями' : (overridden ? '' : (d.origin_label || ''));
    const summaryHTML = `<div class="fin-inline-meta fin-terms-line" data-fin-terms-line>
      <strong>${finEsc(warrantyText(d.warranty))}</strong>
      <span>${finEsc(d.payer_name || 'Плательщик не выбран')}</span>
      ${d.hide_money ? '' : `<strong>${finEsc(finMoneyTable(d.effective_work_rate, d.currency || 'грн'))}/чел·ч</strong>${d.special_rate != null ? '<span class="fin-tag is-manual">изменено вручную</span>' : ''}`}
      ${source ? `<span class="fin-terms-source">${finEsc(source)}</span>` : ''}
    </div>`;

    let formHTML = '';
    if (d.editable && editing) {
      const inhWarrLabel = scopeKind === 'job'
        ? 'По умолчанию (Платные)'
        : `Наследовать · ${warrantyText(inh.warranty)}`;
      const inhPayerLabel = scopeKind === 'job'
        ? 'По умолчанию'
        : `Наследовать · ${inh.payer_name || 'По умолчанию'}`;
      const curWarr = loc.warranty === true ? 'true' : loc.warranty === false ? 'false' : '';
      const curPayer = loc.payer_profile_id || '';
      const curRate = loc.special_rate != null ? String(loc.special_rate) : '';
      const curReason = loc.reason || '';

      formHTML = `<div class="fin-terms-form">
        <div class="fin-grid-2">
          <div class="fin-field">
            <label for="finTermsWarr-${finEsc(scopeKind)}">Гарантия</label>
            <select id="finTermsWarr-${finEsc(scopeKind)}" data-fin-field="warranty"${busy ? ' disabled' : ''}>
              <option value=""${curWarr === '' ? ' selected' : ''}>${finEsc(inhWarrLabel)}</option>
              <option value="false"${curWarr === 'false' ? ' selected' : ''}>Платные работы</option>
              <option value="true"${curWarr === 'true' ? ' selected' : ''}>Гарантийные работы</option>
            </select>
            <p class="fin-field-error" data-fin-error="warranty" role="alert" hidden></p>
          </div>
          <div class="fin-field">
            <label for="finTermsPayer-${finEsc(scopeKind)}">Плательщик</label>
            <select id="finTermsPayer-${finEsc(scopeKind)}" data-fin-field="payer_profile_id"${busy ? ' disabled' : ''}>
              <option value=""${curPayer === '' ? ' selected' : ''}>${finEsc(inhPayerLabel)}</option>
              ${profiles.map(p => `<option value="${finEsc(p.id)}"${curPayer === p.id ? ' selected' : ''}>${finEsc(p.name)}</option>`).join('')}
            </select>
            <p class="fin-field-error" data-fin-error="payer_profile_id" role="alert" hidden></p>
          </div>
        </div>
        ${d.hide_money ? '' : `<div class="fin-grid-2">
          <div class="fin-field">
            <label for="finTermsRate-${finEsc(scopeKind)}">Спецставка, ${finEsc(d.currency || 'грн')}/чел·ч</label>
            <input id="finTermsRate-${finEsc(scopeKind)}" type="number" step="0.01" min="0" data-fin-field="special_rate" value="${finEsc(curRate)}" placeholder="по профилю тарифа"${busy ? ' disabled' : ''}>
            <p class="fin-field-error" data-fin-error="special_rate" role="alert" hidden></p>
          </div>
          <div class="fin-field">
            <label for="finTermsReason-${finEsc(scopeKind)}">Причина</label>
            <input id="finTermsReason-${finEsc(scopeKind)}" type="text" maxlength="300" data-fin-field="reason" value="${finEsc(curReason)}" placeholder="необязательно"${busy ? ' disabled' : ''}>
            <p class="fin-field-error" data-fin-error="reason" role="alert" hidden></p>
          </div>
        </div>`}
        <div class="fin-alert fin-alert-error" data-fin-error-summary role="alert" hidden></div>
        <div class="fin-actions">
          <button type="button" class="fin-btn fin-btn-primary" data-fin-action="terms-save"${busy ? ' disabled' : ''}>Сохранить условия</button>
          <button type="button" class="fin-btn fin-btn-ghost" data-fin-action="terms-cancel"${busy ? ' disabled' : ''}>Отмена</button>
        </div>
      </div>`;
    }

    const exceptionsHTML = exceptions.length
      ? `<details class="fin-exceptions">
          <summary>Исключения в условиях · ${exceptions.length}</summary>
          <ul class="fin-exceptions-list">
            ${exceptions.map(ex => `<li>
              <strong>${finEsc(ex.label)}</strong>
              <span>${finEsc(warrantyText(ex.warranty))} · ${finEsc(ex.payer_name || 'По умолчанию')}</span>
            </li>`).join('')}
          </ul>
        </details>`
      : '';

    const attr = root.hasAttribute('data-fin-surface') ? '' : ' data-fin-surface';
    root.innerHTML = `<section class="fin-card fin-terms"${attr} data-fin-terms="${finEsc(scopeKind)}:${finEsc(scopeId)}" aria-label="Платёжные условия">
      <div class="fin-card-head">
        <div>
          <h3 class="fin-card-title">Платёжные условия</h3>
        </div>
        <div class="fin-card-badges">
          ${finOriginBadgeHTML({ manual: overridden, label: originLabel })}
          ${d.editable && !editing ? `<button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-fin-action="terms-edit"${busy ? ' disabled' : ''}>Изменить условия</button>` : ''}
          ${d.editable && hasLocal ? `<button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" data-fin-action="terms-reset"${busy ? ' disabled' : ''}>${finEsc(resetButtonLabel(scopeKind))}</button>` : ''}
        </div>
      </div>
      ${summaryHTML}
      <p class="fin-status-text" role="status">${finEsc(statusNotice)}</p>
      ${formHTML}
      ${exceptionsHTML}
    </section>`;

    bindHandlers();
  }

  function bindHandlers() {
    const host = surfaceHost();
    if (!host) return;
    host.querySelector('[data-fin-action="terms-edit"]')?.addEventListener('click', () => {
      editing = true; statusNotice = ''; render();
      surfaceHost()?.querySelector('[data-fin-field="warranty"]')?.focus();
    });
    host.querySelector('[data-fin-action="terms-cancel"]')?.addEventListener('click', () => {
      editing = false; render();root.closest('dialog.entity-panel-dialog')?.close();
    });
    host.querySelector('[data-fin-action="terms-save"]')?.addEventListener('click', () => {
      void save(false);
    });
    host.querySelector('[data-fin-action="terms-reset"]')?.addEventListener('click', () => {
      void save(true);
    });
  }

  async function save(resetting) {
    if (!model || busy || destroyed) return;
    const host = surfaceHost();
    clearFinErrors(host);
    statusNotice = '';

    let pWarranty = null;
    let pPayer = null;
    let pRate = null;
    let pReason = 'Сброс к наследованию';

    if (!resetting && host) {
      const wVal = host.querySelector('[data-fin-field="warranty"]')?.value ?? '';
      pWarranty = wVal === 'true' ? true : wVal === 'false' ? false : null;
      const pVal = host.querySelector('[data-fin-field="payer_profile_id"]')?.value ?? '';
      pPayer = pVal || null;
      const rEl = host.querySelector('[data-fin-field="special_rate"]');
      const rVal = rEl ? rEl.value.trim() : '';
      pRate = rVal !== '' ? Number(rVal) : null;
      if (pRate !== null && (!Number.isFinite(pRate) || pRate < 0)) {
        showFinError(host, {
          message: 'Укажите корректную положительную ставку.',
          details: JSON.stringify({ code: 'invalid_special_rate', target: 'special_rate' })
        });
        return;
      }
      pReason = host.querySelector('[data-fin-field="reason"]')?.value?.trim() || '';
    }

    busy = true;
    const btns = host ? [...host.querySelectorAll('button')] : [];
    btns.forEach(b => { b.disabled = true; });

    try {
      const args = {
        p_operation_id: finOperationId('terms'),
        p_scope_kind: scopeKind,
        p_scope_id: scopeId,
        p_revision: Number(model.local?.revision ?? 0),
        p_warranty: pWarranty,
        p_payer_profile_id: pPayer,
        p_special_rate: pRate,
        p_reason: pReason
      };
      const response=scopeKind==='job'?await changePrice(db,args):await db.rpc('fin_terms_set',args);
      if(!response){btns.forEach(b=>{b.disabled=false;});return;}
      const {data,error}=response;
      if (destroyed) return;
      if (error) {
        busy = false;
        const { parsed } = showFinError(host, error);
        if (parsed.isConflict) {
          host?.querySelector('[data-fin-action="reload"]')?.addEventListener('click', () => {
            void load();
          });
        }
        return;
      }
      busy = false;
      model = data;
      editing = false;
      statusNotice = resetting ? 'Наследование восстановлено' : 'Сохранено';
      render();
      onSaved?.(data);
    } catch (err) {
      busy = false;
      if (destroyed) return;
      showFinError(surfaceHost(), err);
    } finally {
      busy = false;
      const curHost = surfaceHost();
      if (!destroyed && curHost) {
        curHost.querySelectorAll('[data-fin-action="terms-save"],[data-fin-action="terms-reset"]').forEach(b => {
          b.disabled = false;
        });
      }
    }
  }

  async function load() {
    if (!root || !scopeId || destroyed) return;
    renderLoading();
    try {
      const { data, error } = await db.rpc('fin_terms_read', {
        p_scope_kind: scopeKind,
        p_scope_id: scopeId
      });
      if (destroyed) return;
      if (error) {
        renderLoadError(error);
        return;
      }
      model = data;
      statusNotice = '';
      render();
    } catch (err) {
      if (!destroyed) renderLoadError(err);
    }
  }

  function destroy() {
    destroyed = true;
    if (root) root.innerHTML = '';
  }

  return { load, destroy, getModel: () => model };
}
