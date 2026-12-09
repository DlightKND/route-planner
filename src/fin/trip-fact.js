import { finDate, finEsc, finHours, finInt, finKm, finMoneyTable, finPercent } from './format.js';
import { finOperationId, parseFinError } from './errors.js';

// План-факт выезда после приёмки (этап 6): транспорт по статьям, деление
// по заданиям и правка фактического прихода (хранится разница с планом).

const ARTICLES = [
  ['km', 'Километраж'],
  ['per_diem', 'Суточные'],
  ['lodging', 'Проживание']
];

function taskLabel(task) {
  const number = task?.number != null ? `№${task.number}` : 'Задание';
  return task?.title ? `${number} · ${task.title}` : number;
}

export function mountTripFact({ root, db, tripId, currency = 'грн', onOpenTask = null } = {}) {
  let view = null;
  let destroyed = false;
  let editing = false;
  let busy = false;
  let errorText = '';

  function money(value) { return finMoneyTable(value, currency); }

  function renderAccepted() {
    const hide = !!view.money_hidden;
    const tasks = view.tasks || [];
    const head = `<div class="fin-card-head"><div>
        <h3 class="fin-card-title">Факт выезда</h3>
        <p class="fin-card-sub">Принят ${finEsc(finDate(view.accepted_at))} · ${finEsc(finKm(view.fact_km))} · дней ${finEsc(finInt(view.fact_days))} · ночей ${finEsc(finInt(view.fact_nights))} · людей ${finEsc(finInt(view.people_count))}</p>
      </div></div>`;
    if (hide) {
      return `${head}<ul class="fin-flag-list">${tasks.map(t => `<li>${finEsc(taskLabel(t))} · ${finEsc(finHours(t.hours))}</li>`).join('')}</ul>`;
    }
    const plan = view.plan_income || {};
    const fact = view.fact_income || {};
    const pc = view.plan_cost || {};
    const fc = view.fact_cost || {};
    const table = (title, plan, fact) => `<div class="fin-table-wrap"><table class="fin-table" aria-label="${title}">
        <thead><tr><th scope="col">${title}</th><th scope="col">План, ${finEsc(currency)}</th><th scope="col">Факт, ${finEsc(currency)}</th></tr></thead>
        <tbody>${ARTICLES.map(([key, label]) => `<tr><th scope="row">${label}</th><td>${finEsc(finMoneyTable(plan[key], ''))}</td><td>${finEsc(finMoneyTable(fact[key], ''))}</td></tr>`).join('')}</tbody>
        <tfoot><tr><th scope="row">Итого</th><td>${finEsc(finMoneyTable(plan.total, ''))}</td><td><b>${finEsc(finMoneyTable(fact.total, ''))}</b></td></tr></tfoot>
      </table></div>`;
    const split = (view.split || []).map(row => `<li data-fact-task="${finEsc(row.task_id)}">
        <a class="fin-fact-task-link" href="#/order/${encodeURIComponent(row.task_id)}" data-fact-open-task="${finEsc(row.task_id)}">${finEsc(taskLabel(row))}</a>
        <dl class="fin-fact-split-nums">
          <div><dt>Доля км / времени</dt><dd>${finEsc(finPercent(row.share_km_pct))} / ${finEsc(finPercent(row.share_duration_pct))}</dd></div>
          <div><dt>Приход факт</dt><dd>${finEsc(money(row.fact_income))}${Number(row.income_delta || 0) ? `<small>правка ${finEsc(money(row.income_delta))}</small>` : ''}</dd></div>
          <div><dt>Расход</dt><dd>${finEsc(money(row.cost_total))}</dd></div>
          <div><dt>Часы</dt><dd>${finEsc(finHours(row.hours))}</dd></div>
        </dl>
      </li>`).join('');
    const delta = view.income_delta || {};
    const form = editing ? `<form class="fin-inline-form" data-fact-income-form>
        ${ARTICLES.map(([key, label]) => `<label class="fin-field"><span>${label}, факт</span>
          <input type="number" min="0" step="0.01" inputmode="decimal" name="${key}" value="${finEsc(Number(fact[key] || 0).toFixed(2))}"></label>`).join('')}
        <label class="fin-field"><span>Причина</span><input type="text" name="reason" maxlength="500" value="" aria-describedby="finFactIncomeError"></label>
        <p class="fin-field-error" id="finFactIncomeError" role="alert" data-fact-error ${errorText ? '' : 'hidden'}>${finEsc(errorText)}</p>
        <div class="fin-btn-row">
          <button type="button" class="fin-btn fin-btn-secondary" data-fact-cancel>Отмена</button>
          <button type="submit" class="fin-btn fin-btn-secondary" ${busy ? 'disabled' : ''}>${busy ? 'Сохраняем…' : 'Сохранить приход'}</button>
        </div>
      </form>` : '';
    return `${head}
      <div class="fin-fact-tables">${table('Приход', plan, fact)}${table('Расход', pc, fc)}</div>
      ${view.cost_exceeds_income ? `<p class="fin-alert fin-alert-warn" role="status">Расход превысил приход. Если приход по выезду фактически больше — поправьте его.</p>` : ''}
      ${Object.values(delta).some(v => Number(v || 0)) ? `<p class="fin-cell-sub">Правка прихода: ${finEsc(view.income_delta_reason || '')}</p>` : ''}
      <h4 class="fin-card-title">Деление по заданиям</h4>
      <ul class="fin-fact-split" aria-label="Деление выезда по заданиям">${split}</ul>
      ${view.income_locked ? '<p class="fin-cell-sub">Задание выезда закрыто — приход выезда больше не меняется.</p>'
        : editing ? form : '<div class="fin-btn-row"><button type="button" class="fin-btn fin-btn-secondary" data-fact-edit>Править приход</button></div>'}`;
  }

  function render() {
    if (!root || destroyed) return;
    root.setAttribute('data-fin-surface', '');
    if (!view) { root.innerHTML = ''; return; }
    if (!view.accepted) {
      root.innerHTML = `<section class="fin-card" aria-label="Факт выезда"><p class="fin-card-sub">Факт и деление по заданиям появятся после приёмки выезда в сверке GPS-записи.</p></section>`;
      return;
    }
    root.innerHTML = `<section class="fin-card" aria-label="Факт выезда">${renderAccepted()}</section>`;
    root.querySelectorAll('[data-fact-open-task]').forEach(link => { link.onclick = event => { if (!onOpenTask) return; event.preventDefault(); onOpenTask(link.dataset.factOpenTask); }; });
    const edit = root.querySelector('[data-fact-edit]');
    if (edit) edit.onclick = () => { editing = true; errorText = ''; render(); root.querySelector('[data-fact-income-form] input')?.focus(); };
    const cancel = root.querySelector('[data-fact-cancel]');
    if (cancel) cancel.onclick = () => { editing = false; errorText = ''; render(); };
    const form = root.querySelector('[data-fact-income-form]');
    if (form) form.onsubmit = async event => {
      event.preventDefault();
      if (busy) return;
      const data = new (root.ownerDocument.defaultView.FormData)(form);
      const reason = String(data.get('reason') || '').trim();
      if (!reason) {
        const box = form.querySelector('[data-fact-error]');
        box.textContent = 'Укажите причину правки прихода.'; box.hidden = false;
        form.querySelector('input[name=reason]')?.focus();
        return;
      }
      busy = true; errorText = ''; render();
      try {
        const { error } = await db.rpc('fin_trip_income_correct', {
          p_operation_id: finOperationId('trip-income'),
          p_trip_id: tripId,
          p_revision: view.revision,
          p_fact_income: Object.fromEntries(ARTICLES.map(([key]) => [key, Number(String(data.get(key)).replace(',', '.'))])),
          p_reason: reason
        });
        if (error) throw error;
        editing = false;
        await load();
      } catch (error) {
        errorText = parseFinError(error).message;
      } finally { busy = false; render(); }
    };
  }

  async function load() {
    try {
      const { data, error } = await db.rpc('fin_trip_fact_view', { p_trip_id: tripId });
      if (error) throw error;
      view = data;
    } catch (error) {
      view = null;
      if (root && !destroyed) root.innerHTML = `<p class="fin-alert fin-alert-error" role="alert">Не удалось загрузить факт выезда: ${finEsc(parseFinError(error).message)}</p>`;
      return;
    }
    render();
  }

  return {
    load,
    destroy() { destroyed = true; if (root) root.innerHTML = ''; }
  };
}
