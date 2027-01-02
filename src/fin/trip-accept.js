import { buildTripPlanFact, tripIncomeForm, tripIncomeDraft, saveTripIncome } from './trip-plan-fact.js';
import { finEsc, finHours, finInt, finKm, finMoneySummary, finMoneyTable } from './format.js';
import { finOperationId, parseFinError } from './errors.js';

import {orderCode,tripCode} from '../entity-codes.js';
// Приёмка выезда (этап 6). Сервер собирает всё: факт км, дни, ночи, людей,
// часы по заданиям, стоянки без распределения, расход против прихода.
// Окно показывает расчёт, даёт поправить возврат и ночи, распределить спорные
// стоянки и подтвердить задания без часов.

function taskLabel(task) {
  const code = task ? orderCode({ id: task.task_id ?? task.id, number: task.number }) : '—';
  const number = code === '—' ? 'Задание' : code;
  return task?.title ? `${number} · ${task.title}` : number;
}

function round3(value) {
  return Math.round(Number(value || 0) * 1000) / 1000;
}

export function buildSplitDraft(issue, tasks) {
  const candidates = (issue?.candidates?.length ? issue.candidates : tasks.map(t => t.task_id)).map(String);
  const hours = round3(issue?.hours);
  const rows = candidates.map((taskId, index) => ({ task_id: taskId, hours: index === 0 ? hours : 0 }));
  return { stayId: issue.stay_id, hours, rows };
}

export function splitDraftError(draft) {
  const sum = round3(draft.rows.reduce((acc, row) => acc + Number(row.hours || 0), 0));
  if (draft.rows.some(row => !Number.isFinite(Number(row.hours)) || Number(row.hours) < 0)) return 'Часы не могут быть отрицательными.';
  if (Math.abs(sum - draft.hours) > 0.0005) return `Сумма ${finHours(sum)} должна равняться ${finHours(draft.hours)}.`;
  return '';
}

// The server interprets the selected wall time in the company timezone.
// Null keeps the exact GPS timestamp, including seconds and fractions.
function returnArgs(local) {
  return local == null ? {} : { p_return_local: local };
}

function localReturn(period, value) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone:period.timezone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'
  }).format(new Date(value)).replace(' ', 'T');
}

function returnControl(period, editable, editing, busy, error) {
  if (!period?.returned_at || !period.started_at) return '';
  const options = { timeZone: period.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  const local = value => localReturn(period, value);
  const label = value => finEsc(new Intl.DateTimeFormat('ru-RU', {
    ...options, day: 'numeric', month: 'short', year: 'numeric'
  }).format(new Date(value)));
  const source = period.source === 'gps' ? 'по GPS на базе' : period.source === 'manual' ? 'вручную' : 'по закрытию записи';
  const different = Date.parse(period.returned_at) !== Date.parse(period.recorded_at);
  const disabled = busy ? 'disabled' : '';
  return `<div class="fin-return" data-accept-period>
    <div class="fin-return-row">
      <strong>Возвращение</strong>
      ${editable && !editing ? `<button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" data-accept-edit-return ${disabled}>Изменить</button>` : ''}
    </div>
    <div>${label(period.returned_at)} · ${source}</div>
    ${different ? `<small class="fin-cell-sub">Запись закрыта ${label(period.recorded_at)}</small>` : ''}
    ${editing ? `<label class="fin-field"><span>Дата и время возвращения</span>
      <input type="datetime-local" data-accept-return value="${finEsc(editing)}"
        min="${local(period.earliest_at || period.started_at)}" max="${local(period.recorded_at)}" ${disabled} required>
      <small class="fin-cell-sub">Время компании · ${finEsc(period.timezone)}. Дни и ночи пересчитаются. Изменения сохранятся при приёмке.</small></label>
      ${error ? `<div role="alert" class="fin-field-error">${finEsc(error)}</div>` : ''}
      <div class="fin-btn-row">
        <button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-accept-apply-return ${disabled}>Пересчитать</button>
        <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" data-accept-cancel-return ${disabled}>Отменить правку</button>
      </div>` : ''}
    ${period.source === 'manual' && editable ? `<button type="button" class="fin-btn fin-btn-ghost fin-btn-sm" data-accept-reset-return ${disabled}>Вернуть авторасчёт</button>` : ''}
  </div>`;
}

export async function readTripAcceptance(db, tripId, nights = null, local = null) {
  const { data, error } = await db.rpc('fin_trip_accept_preview', { p_trip_id: tripId, p_fact_nights: nights, ...returnArgs(local) });
  if (error) throw error;
  if (!data || data.trip_id !== tripId || !data.review_version || !Array.isArray(data.issues) ||
      !['ready', 'building', 'missing'].includes(data.mileage_state)) {
    throw Error('Не удалось получить актуальную сверку выезда.');
  }
  return data;
}

export function openTripAcceptance({ db, tripId, initialPreview = null, tripNumber = null, currency = 'грн', zeroConfirmed = [], onReviewStays = null, onOpenTask = null, onAccepted = null, doc = document } = {}) {
  return new Promise(resolve => {
    const dialog = doc.createElement('dialog');
    dialog.className = 'fin-accept-dialog';
    dialog.setAttribute('data-fin-surface', '');
    dialog.setAttribute('aria-labelledby', 'finAcceptTitle');
    let preview = null;
    let busy = false;
    let accepted = null;
    let incomeModel = null, incomeDraft = null, incomeSaved = false, reviewIncome = false;
    let nights = null;
    let returnLocal = null, editingReturn = null, returnError = '';
    // «Работ не было», отмеченное в шапке GPS-записи, приходит уже подтверждённым.
    const zero = new Set((zeroConfirmed || []).map(String));
    const splitDrafts = new Map();
    let errorText = '';

    const finish = outcome => {
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(outcome);
    };

    async function load(data = null) {
      data ??= await readTripAcceptance(db, tripId, nights, returnLocal);
      if (preview?.review_version && preview.review_version !== data?.review_version) {
        zero.clear();
        splitDrafts.clear();
      }
      preview = data;
      nights = Number(data?.fact_nights ?? data?.default_nights ?? 0);
      for (const issue of data?.issues || []) {
        if (issue.stay_id && issue.kind !== 'missing_crew' && !splitDrafts.has(issue.stay_id)) splitDrafts.set(issue.stay_id, buildSplitDraft(issue, data.tasks || []));
      }
      for (const id of [...splitDrafts.keys()]) {
        if (!(data?.issues || []).some(issue => issue.kind !== 'missing_crew' && issue.stay_id === id)) splitDrafts.delete(id);
      }
    }

    function tasksById() {
      return new Map((preview?.tasks || []).map(t => [String(t.task_id), t]));
    }

    function renderIssues() {
      const issues = preview?.issues || [];
      if (!issues.length) return '';
      const byId = tasksById();
      return `<section class="fin-card" aria-label="Стоянки без распределения">
        <h3 class="fin-card-title">${issues.some(i => i.kind?.startsWith('gps_')) ? 'Проверьте GPS-запись' : issues.some(i => i.kind === 'missing_crew') ? 'Уточните состав и часы' : 'Стоянки без распределения по заданиям'} · ${issues.length}</h3>
        ${issues.map(issue => {
          if (issue.kind?.startsWith('gps_')) return `<p class="fin-alert fin-alert-error">${finEsc(issue.text)}</p>`;
          if (issue.kind === 'missing_crew') return `<p class="fin-alert fin-alert-error" data-accept-missing-crew>
            ${finEsc(taskLabel(byId.get(String(issue.task_id))))} · ${finEsc(finHours(issue.hours))} без исполнителей.
            Вернитесь к стоянкам и подтвердите состав.</p>`;
          const draft = splitDrafts.get(issue.stay_id);
          const err = draft ? splitDraftError(draft) : '';
          return `<div class="fin-inline-form" data-accept-issue="${finEsc(issue.stay_id)}">
            <p class="fin-card-sub">${finEsc(issue.text)} Принято ${finEsc(finHours(issue.hours))}.</p>
            ${(draft?.rows || []).map((row, index) => `<label class="fin-field">
              <span>${finEsc(taskLabel(byId.get(String(row.task_id))))}</span>
              <input type="number" min="0" step="0.001" inputmode="decimal" value="${finEsc(row.hours)}"
                data-accept-split-input="${finEsc(issue.stay_id)}" data-index="${index}" aria-label="Часы для задания ${finEsc(taskLabel(byId.get(String(row.task_id))))}">
            </label>`).join('')}
            <p class="fin-field-error" data-accept-split-error="${finEsc(issue.stay_id)}" ${err ? '' : 'hidden'}>${finEsc(err)}</p>
            <div class="fin-btn-row"><button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-accept-split-save="${finEsc(issue.stay_id)}" ${busy ? 'disabled' : ''}>Сохранить распределение</button></div>
          </div>`;
        }).join('')}
      </section>`;
    }

    function renderTasks() {
      const tasks = preview?.tasks || [];
      return `<section class="fin-card" aria-label="Часы по заданиям">
        <h3 class="fin-card-title">Часы присутствия по заданиям</h3>
        <ul class="fin-accept-tasks">${tasks.map(task => {
          const empty = Number(task.hours || 0) === 0;
          return `<li data-accept-task="${finEsc(task.task_id)}" class="${empty ? 'is-empty' : ''}">
            <span class="fin-accept-task-name">${finEsc(taskLabel(task))}</span>
            <b class="fin-accept-task-hours">${finEsc(finHours(task.hours))}</b>
            ${empty ? `<label class="fin-accept-zero"><input type="checkbox" data-accept-zero="${finEsc(task.task_id)}" ${zero.has(String(task.task_id)) ? 'checked' : ''}> Работ не было — принять без часов</label>` : ''}
          </li>`;
        }).join('')}</ul>
      </section>`;
    }

    // The correction has its own revision and audit entry. Never repeat acceptance
    // when loading or saving the income fails.
    async function editIncome() {
      busy = true; errorText = ''; render();
      try {
        const { data, error } = await db.rpc('fin_trip_fact_view', { p_trip_id: tripId });
        if (error) throw error;
        const model = buildTripPlanFact(null, data);
        if (!model.accepted || model.hideMoney || model.incomeLocked || model.revision == null) {
          throw new Error('Не удалось открыть правку прихода. Проверьте план/факт выезда.');
        }
        incomeModel = model;
      } catch (error) { errorText = parseFinError(error).message; }
      finally { busy = false; render(); }
      dialog.querySelector('[data-fin-income-form] input')?.focus();
    }

    function closeIncome() {
      if (busy || (incomeDraft && !doc.defaultView.confirm('Отменить несохранённую правку прихода?'))) return;
      incomeModel = null; incomeDraft = null; errorText = ''; render();
    }

    function render() {
      if (!preview) {
        dialog.innerHTML = `<div class="modal-head"><h3 id="finAcceptTitle">Приёмка выезда ${finEsc(tripCode({ id: tripId, number: tripNumber }))}</h3></div><p role="status">Собираем факт выезда…</p>`;
        return;
      }
      if (accepted && incomeModel) {
        dialog.innerHTML = `<div class="modal-head"><h3 id="finAcceptTitle">Приход выезда ${finEsc(tripCode({ id: tripId, number: tripNumber }))}</h3></div>
          <p class="fin-card-sub">Выезд принят. Укажите согласованные суммы и причину изменения.</p>
          ${tripIncomeForm(incomeModel, { draft: incomeDraft, formError: errorText, busy })}`;
        const form = dialog.querySelector('[data-fin-income-form]');
        form.querySelector('[data-fin-income-cancel]').onclick = closeIncome;
        form.oninput = () => { incomeDraft = tripIncomeDraft(form); };
        form.onsubmit = async event => {
          event.preventDefault();
          if (busy) return;
          incomeDraft = tripIncomeDraft(form);
          busy = true; errorText = ''; render();
          try {
            await saveTripIncome(db, tripId, incomeModel, incomeDraft);
            incomeSaved = true; incomeModel = null; incomeDraft = null;
          } catch (error) { errorText = parseFinError(error).message; }
          finally { busy = false; render(); }
          if (errorText) dialog.querySelector('input[name=reason]')?.focus();
        };
        return;
      }
      if (accepted) {
        dialog.innerHTML = `<div class="modal-head"><h3 id="finAcceptTitle">Выезд принят</h3></div>
          <p class="fin-card-sub">Распределите часы в заданиях выезда.</p>
          <ul class="fin-flag-list">${(accepted.tasks || []).map(task => `<li>
            <a class="fin-fact-task-link" href="#/order/${encodeURIComponent(task.task_id)}" data-accept-open-task="${finEsc(task.task_id)}">${finEsc(taskLabel(task))}</a>
            <span class="fin-cell-sub">${finEsc(finHours(task.hours))}</span></li>`).join('')}</ul>
          ${errorText ? `<p role="alert" class="fin-alert fin-alert-error">${finEsc(errorText)}</p>` : ''}
          ${incomeSaved ? '<p role="status">Приход изменён.</p>' : ''}
          <div class="fin-btn-row modal-actions">
            ${preview.can_manage && !incomeSaved ? `<button type="button" class="fin-btn fin-btn-secondary" data-accept-edit-income ${busy ? 'disabled' : ''}>Изменить приход</button>` : ''}
            <button type="button" class="fin-btn fin-btn-primary" data-accept-done ${busy ? 'disabled' : ''}>Готово</button></div>`;
        dialog.querySelector('[data-accept-edit-income]')?.addEventListener('click', editIncome);
        dialog.querySelector('[data-accept-done]').onclick = () => finish({ ok: true, accepted });
        dialog.querySelectorAll('[data-accept-open-task]').forEach(btn => {
          btn.onclick = event => { event.preventDefault(); if (busy) return; finish({ ok: true, accepted }); onOpenTask?.(btn.dataset.acceptOpenTask); };
        });
        return;
      }
      const cost = preview.fact_cost || {};
      const undecided = Number(preview.stays_undecided || 0);
      const issues = (preview.issues || []).length;
      const zeroMissing = (preview.tasks || []).filter(t => Number(t.hours || 0) === 0 && !zero.has(String(t.task_id))).length;
      const kmMissing = preview.mileage_state !== 'ready' || preview.fact_km == null || !['track', 'odometer'].includes(preview.fact_km_source);
      const blocked = undecided > 0 || issues > 0 || zeroMissing > 0 || kmMissing || !preview.can_manage || preview.accepted || editingReturn;
      const reasons = [
        preview.accepted ? 'Выезд уже принят.' : '',
        !preview.can_manage ? 'Принимает менеджер выезда.' : '',
        preview.mileage_state === 'building' ? 'Идёт первая достройка GPS. Откройте приёмку после её завершения.' :
          kmMissing ? 'Нет подтверждённого пробега: проверьте трек или укажите одометр.' : '',
        undecided ? `Не решено стоянок: ${undecided}.` : '',
        issues ? (preview.issues.find(i=>i.kind?.startsWith('gps_'))?.text ||
          (preview.issues.some(i=>i.kind==='missing_crew')?'Есть часы без исполнителей.':`Стоянок без распределения по заданиям: ${issues}.`)) : '',
        zeroMissing ? `Подтвердите задания без часов: ${zeroMissing}.` : ''
      ].filter(Boolean);
      dialog.innerHTML = `<div class="modal-head"><h3 id="finAcceptTitle">Приёмка выезда ${finEsc(tripCode({ id: tripId, number: tripNumber }))}</h3>
          <button type="button" class="fin-btn fin-btn-ghost fin-btn-sm modal-close" data-accept-cancel aria-label="Закрыть окно">✕</button></div>
        <section class="fin-card" aria-label="Факт выезда">
          <dl class="fin-trip-kpi-grid">
            <div class="fin-kpi-card"><dt class="fin-kpi-label">Пробег</dt><dd class="fin-kpi-val">${finEsc(finKm(preview.fact_km))}</dd></div>
            <div class="fin-kpi-card"><dt class="fin-kpi-label">Дни</dt><dd class="fin-kpi-val">${finEsc(finInt(preview.fact_days))}</dd></div>
            <div class="fin-kpi-card"><dt class="fin-kpi-label">Люди</dt><dd class="fin-kpi-val">${finEsc(finInt(preview.people_count))}</dd></div>
          </dl>
          ${returnControl(preview.period, preview.can_manage && !preview.accepted, editingReturn, busy, returnError)}
          <label class="fin-field"><span>Ночи</span>
            <input type="number" min="0" max="${finEsc(preview.fact_days)}" step="1" inputmode="numeric" value="${finEsc(nights)}" data-accept-nights aria-describedby="finAcceptNightsHint" ${busy || editingReturn ? 'disabled' : ''}>
            <small id="finAcceptNightsHint" class="fin-cell-sub">По умолчанию дни − 1 = ${finEsc(preview.default_nights)}.</small>
          </label>
        </section>
        ${renderIssues()}
        ${renderTasks()}
        ${onReviewStays && (zeroMissing || undecided || issues) ? '<button type="button" class="fin-btn fin-btn-secondary" data-accept-stays>Вернуться к стоянкам</button>' : ''}
        <section class="fin-card" aria-label="Расход и приход">
          <div class="fin-table-wrap"><table class="fin-table">
            <tbody>
              <tr><th scope="row">Расход: км</th><td>${finEsc(finMoneyTable(cost.km, currency))}</td></tr>
              <tr><th scope="row">Расход: суточные</th><td>${finEsc(finMoneyTable(cost.per_diem, currency))}</td></tr>
              <tr><th scope="row">Расход: проживание</th><td>${finEsc(finMoneyTable(cost.lodging, currency))}</td></tr>
              <tr><th scope="row">Расход всего</th><td><b>${finEsc(finMoneyTable(cost.total, currency))}</b></td></tr>
              <tr><th scope="row">Плановый приход</th><td><b>${finEsc(finMoneyTable(preview.plan_income, currency))}</b></td></tr>
            </tbody>
          </table></div>
          ${preview.cost_exceeds_income ? `<p class="fin-alert fin-alert-warn" role="status" data-accept-cost-warning>Расход превысил приход на ${finEsc(finMoneySummary(Number(cost.total || 0) - Number(preview.plan_income || 0), currency))}. Приход автоматически не изменится.</p>
            <label class="fin-accept-zero"><input type="checkbox" data-accept-review-income ${reviewIncome ? 'checked' : ''}> Открыть правку прихода сразу после приёмки</label>` : ''}
        </section>
        ${reasons.length ? `<ul class="fin-alert fin-alert-muted" data-accept-blockers>${reasons.map(r => `<li>${finEsc(r)}</li>`).join('')}</ul>` : ''}
        <p class="fin-alert fin-alert-error" role="alert" data-accept-error ${errorText ? '' : 'hidden'}>${finEsc(errorText)}</p>
        <div class="fin-btn-row modal-actions">
          <button type="button" class="fin-btn fin-btn-secondary" data-accept-cancel>Отмена</button>
          <button type="button" class="fin-btn fin-btn-primary" data-accept-confirm ${blocked || busy ? 'disabled' : ''}>${busy ? 'Принимаем…' : 'Принять выезд'}</button>
        </div>`;
      bind();
    }

    function bind() {
      dialog.querySelectorAll('[data-accept-cancel]').forEach(btn => { btn.onclick = () => { if (!busy) finish({ ok: false, cancelled: true }); }; });
      dialog.querySelector('[data-accept-stays]')?.addEventListener('click', () => {
        if (busy) return;
        finish({ ok: false, cancelled: true });
        onReviewStays?.();
      });
      dialog.querySelector('[data-accept-review-income]')?.addEventListener('change', e => { reviewIncome = e.target.checked; });
      dialog.querySelector('[data-accept-edit-return]')?.addEventListener('click', () => {
        editingReturn = localReturn(preview.period, preview.period.returned_at);
        returnError = ''; render();
        dialog.querySelector('[data-accept-return]')?.focus();
      });
      dialog.querySelector('[data-accept-cancel-return]')?.addEventListener('click', () => {
        editingReturn = null; returnError = ''; render();
      });
      dialog.querySelector('[data-accept-apply-return]')?.addEventListener('click', () => {
        const input = dialog.querySelector('[data-accept-return]');
        if (!input.reportValidity()) return;
        editingReturn = input.value;
        void changeReturn(editingReturn);
      });
      dialog.querySelector('[data-accept-reset-return]')?.addEventListener('click', () => { void changeReturn('auto'); });
      const nightsInput = dialog.querySelector('[data-accept-nights]');
      if (nightsInput) nightsInput.onchange = async () => {
        const value = Math.max(0, Math.round(Number(nightsInput.value)));
        if (!Number.isFinite(value) || value === nights) return;
        await refresh(value);
      };
      dialog.querySelectorAll('[data-accept-zero]').forEach(box => {
        box.onchange = () => { if (box.checked) zero.add(box.dataset.acceptZero); else zero.delete(box.dataset.acceptZero); render(); };
      });
      dialog.querySelectorAll('[data-accept-split-input]').forEach(input => {
        input.oninput = () => {
          const draft = splitDrafts.get(input.dataset.acceptSplitInput);
          if (!draft) return;
          draft.rows[Number(input.dataset.index)].hours = Number(String(input.value).replace(',', '.'));
          const err = splitDraftError(draft);
          const box = [...dialog.querySelectorAll('[data-accept-split-error]')].find(el => el.dataset.acceptSplitError === input.dataset.acceptSplitInput);
          if (box) { box.textContent = err; box.hidden = !err; }
        };
      });
      dialog.querySelectorAll('[data-accept-split-save]').forEach(btn => {
        btn.onclick = async () => {
          const draft = splitDrafts.get(btn.dataset.acceptSplitSave);
          if (!draft || busy) return;
          const err = splitDraftError(draft);
          if (err) { errorText = err; render(); return; }
          busy = true; errorText = ''; render();
          try {
            const { error } = await db.rpc('fin_stay_tasks_set', {
              p_operation_id: finOperationId('stay-split'), p_review_version: preview.review_version,
              p_stay_id: draft.stayId,
              p_task_hours: draft.rows.filter(row => Number(row.hours) > 0).map(row => ({ task_id: row.task_id, hours: round3(row.hours) }))
            });
            if (error) throw error;
            splitDrafts.delete(draft.stayId);
            await load();
          } catch (error) {
            errorText = parseFinError(error).message;
          } finally { busy = false; render(); }
        };
      });
      const confirm = dialog.querySelector('[data-accept-confirm]');
      if (confirm) confirm.onclick = async () => {
        if (busy || editingReturn || confirm.disabled) return;
        busy = true; errorText = ''; render();
        try {
          const { data, error } = await db.rpc('fin_trip_accept', {
            p_operation_id: finOperationId('trip-accept'), p_review_version: preview.review_version,
            p_trip_id: tripId,
            p_fact_nights: nights,
            ...returnArgs(returnLocal),
            p_zero_tasks_confirmed: [...zero]
          });
          if (error) throw error;
          accepted = data;
          await onAccepted?.(data);
          if (preview.cost_exceeds_income && reviewIncome) await editIncome();
        } catch (error) {
          errorText = parseFinError(error).message;
        } finally { busy = false; render(); }
      };
    }

    async function changeReturn(local) {
      if (busy) return;
      busy = true; errorText = ''; returnError = ''; render();
      try {
        const data = await readTripAcceptance(db, tripId, null, local);
        await load(data);
        returnLocal = local; editingReturn = null;
      } catch (error) {
        if (editingReturn) returnError = parseFinError(error).message;
        else errorText = parseFinError(error).message;
      } finally { busy = false; render(); }
    }

    async function refresh(value) {
      busy = true; render();
      try { await load(await readTripAcceptance(db, tripId, value, returnLocal)); errorText = ''; }
      catch (error) { errorText = parseFinError(error).message; }
      finally { busy = false; render(); }
    }

    dialog.addEventListener('cancel', event => { event.preventDefault(); if (incomeModel) { closeIncome(); return; } if (!busy) finish(accepted ? { ok: true, accepted } : { ok: false, cancelled: true }); });
    doc.body.append(dialog);
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
    render();
    load(initialPreview).then(render).catch(error => {
      errorText = parseFinError(error).message;
      preview = preview || { tasks: [], issues: [], fact_cost: {}, can_manage: false };
      render();
    });
  });
}
