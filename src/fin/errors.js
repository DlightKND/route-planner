import { finEsc } from './format.js';

export function finOperationId(prefix = 'fin') {
  const cleanPrefix = String(prefix || 'fin').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20) || 'fin';
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${cleanPrefix}-${crypto.randomUUID()}`;
  }
  const rand = Math.random().toString(36).slice(2, 10);
  return `${cleanPrefix}-${Date.now().toString(36)}-${rand}`;
}

export function parseFinError(error) {
  const rawDetail = error?.details ?? error?.detail ?? '';
  let detailObj = null;
  if (typeof rawDetail === 'string' && rawDetail.trim().startsWith('{')) {
    try {
      detailObj = JSON.parse(rawDetail);
    } catch {
      detailObj = null;
    }
  } else if (rawDetail && typeof rawDetail === 'object') {
    detailObj = rawDetail;
  }

  const code = String(detailObj?.code || error?.hint || error?.code || 'unknown');
  const target = detailObj?.target ? String(detailObj.target) : null;
  const message = String(error?.message || 'Не удалось выполнить финансовую операцию.');
  const isConflict = error?.code === '40001' || code === 'revision_conflict' || code === 'operation_conflict';

  return { code, message, target, isConflict };
}

export function clearFinErrors(root) {
  if (!root) return;
  root.querySelectorAll('[data-fin-error]').forEach(el => {
    el.textContent = '';
    el.hidden = true;
  });
  root.querySelectorAll('[data-fin-error-summary]').forEach(el => {
    el.innerHTML = '';
    el.hidden = true;
  });
  root.querySelectorAll('.is-invalid,[aria-invalid="true"]').forEach(el => {
    el.classList.remove('is-invalid');
    el.removeAttribute('aria-invalid');
  });
}

export function showFinError(root, error, fallbackSelector = '[data-fin-error-summary]') {
  const parsed = parseFinError(error);
  if (!root) return { parsed, element: null };
  clearFinErrors(root);

  let fieldErrorEl = null;
  if (parsed.target) {
    fieldErrorEl = [...root.querySelectorAll('[data-fin-error]')].find(el => el.dataset.finError === parsed.target) || null;
  }

  if (fieldErrorEl) {
    fieldErrorEl.textContent = parsed.message;
    fieldErrorEl.hidden = false;
    const input = [...root.querySelectorAll('[data-fin-field],[name]')].find(
      el => el.dataset.finField === parsed.target || el.getAttribute('name') === parsed.target
    );
    if (input) {
      input.classList.add('is-invalid');
      input.setAttribute('aria-invalid', 'true');
    }
    return { parsed, element: fieldErrorEl };
  }

  const summary = root.querySelector(fallbackSelector);
  if (summary) {
    summary.innerHTML = `<span>${finEsc(parsed.message)}</span>`
      + (parsed.isConflict ? ' <button type="button" class="fin-btn fin-btn-secondary fin-btn-xs" data-fin-action="reload">Обновить</button>' : '');
    summary.hidden = false;
  }
  return { parsed, element: summary };
}

export function finOriginBadgeHTML({
  manual = false,
  label = '',
  resetAction = '',
  resetLabel = 'Вернуть расчёт'
} = {}) {
  const badgeText = label || (manual ? 'Изменено вручную' : 'Посчитано');
  const badge = `<span class="fin-origin-badge ${manual ? 'is-manual' : 'is-computed'}">${finEsc(badgeText)}</span>`;
  if (!resetAction) return badge;
  return `${badge}<button type="button" class="fin-btn fin-btn-ghost fin-btn-xs" data-fin-action="${finEsc(resetAction)}">${finEsc(resetLabel)}</button>`;
}
