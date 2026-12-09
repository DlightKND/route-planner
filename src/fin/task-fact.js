import { finDate, finEsc, finHours, finMoneyTable } from './format.js';
import { finOperationId, parseFinError } from './errors.js';

// «Работы → Приёмка факта» (этап 7). Источник часов — принятый выезд (часы
// присутствия людей, это лимит) или депо (без лимита). Менеджер раскладывает
// часы людей по работам, отмечает материалы и «Завершена», затем закрывает
// задание. Сервер проверяет лимиты, считает деньги и делает снимок итогов.

function r3(value) {
  return Math.round(Number(value || 0) * 1000) / 1000;
}

function num(value) {
  const n = Number(String(value ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

export function sourceKey(source) {
  return source?.trip_id ? String(source.trip_id) : 'depot';
}

// Черновик факта источника: часы по людям в каждой работе, материалы, «Завершена».
export function buildFactDraft(view, source) {
  const facts = new Map((source?.facts || []).map(f => [String(f.work_id), f]));
  const usage = new Map((source?.materials || []).map(m => [String(m.material_id), m]));
  return {
    works: (view?.works || []).map(work => ({
      work_id: work.id,
      done: work.status === 'done',
      hours: { ...(facts.get(String(work.id))?.hours || {}) },
      revenue_override: facts.get(String(work.id))?.revenue_override ?? null
    })),
    materials: (view?.works || []).flatMap(work => (work.materials || []).map(m => ({
      material_id: m.id,
      work_id: work.id,
      qty: usage.has(String(m.id)) ? Number(usage.get(String(m.id)).qty) : 0
    })))
  };
}

// Распределено и остаток по людям для текущего черновика.
export function draftPeopleTotals(source, draft) {
  return (source?.people || []).map(person => {
    const distributed = r3(draft.works.reduce((sum, w) => sum + (Number(w.hours[person.profile_id]) || 0), 0));
    const available = person.available == null ? null : Number(person.available);
    return {
      ...person,
      distributed,
      remainder: available == null ? null : r3(available - distributed)
    };
  });
}

export function applySuggestion(draft, suggestion) {
  for (const work of draft.works) work.hours = {};
  for (const row of suggestion || []) {
    const work = draft.works.find(w => String(w.work_id) === String(row.work_id));
    if (work) work.hours[row.profile_id] = r3(row.hours);
  }
  return draft;
}

export function mountTaskFact({ root, db, taskId, currency = 'грн', onChanged = null } = {}) {
  let view = null;
  let destroyed = false;
  let busy = false;
  let sourceId = null;
  let draft = null;
  let dirty = false;
  let errorText = '';
  let notice = '';
  let closeOpen = false;
  let reopenOpen = false;

  const money = value => finMoneyTable(value, currency);
  const currentSource = () => (view?.sources || []).find(s => sourceKey(s) === sourceId) || null;

  function pickSource() {
    const usable = (view?.sources || []).filter(s => s.accepted);
    if (!usable.some(s => sourceKey(s) === sourceId)) {
      const withRemainder = usable.find(s => (s.people || []).some(p => Number(p.remainder || 0) > 0.001));
      sourceId = withRemainder ? sourceKey(withRemainder) : usable[0] ? sourceKey(usable[0]) : null;
    }
    draft = currentSource() ? buildFactDraft(view, currentSource()) : null;
    dirty = false;
  }

  function sourceLabel(source) {
    if (source.kind === 'depot') return 'Депо';
    const number = source.trip_number != null ? `Выезд №${source.trip_number}` : 'Выезд';
    return source.date_from ? `${number} · ${finDate(source.date_from)}` : number;
  }

  function renderPool(source) {
    const totals = draftPeopleTotals(source, draft);
    if (!totals.length) return '<p class="fin-card-sub">Нет людей с часами присутствия по этому заданию.</p>';
    return `<ul class="fin-fact-pool" aria-label="Часы по людям">${totals.map(p => {
      const over = p.remainder != null && p.remainder < -0.001;
      const left = p.remainder != null && p.remainder > 0.001;
      return `<li class="${over ? 'is-over' : left ? 'is-left' : 'is-done'}" data-fact-person="${finEsc(p.profile_id)}">
        <span class="fin-fact-person">${finEsc(p.full_name)}</span>
        <span>${p.available == null ? `распределено ${finEsc(finHours(p.distributed))}` : `${finEsc(finHours(p.distributed))} из ${finEsc(finHours(p.available))}`}</span>
        ${p.remainder == null ? '' : `<b data-fact-remainder>${over ? `больше на ${finEsc(finHours(-p.remainder))}` : left ? `осталось ${finEsc(finHours(p.remainder))}` : 'всё распределено'}</b>`}
      </li>`;
    }).join('')}</ul>`;
  }

  function renderWorks(source, editable) {
    const people = source.people || [];
    return `<ol class="fin-fact-works">${(view.works || []).map((work, index) => {
      const row = draft.works[index];
      const sum = r3(Object.values(row.hours).reduce((a, h) => a + (Number(h) || 0), 0));
      return `<li data-fact-work="${finEsc(work.id)}">
        <div class="fin-fact-work-head">
          <b>${finEsc(work.title)}</b>
          <span class="fin-cell-sub">норма ${finEsc(finHours(work.norm_hours))}${work.warranty ? ' · гарантия' : ''} · факт ${finEsc(finHours(sum))} чел·ч</span>
        </div>
        <div class="fin-fact-hours">${people.map(p => `<label class="fin-field">
            <span>${finEsc(p.full_name)}</span>
            <input type="number" min="0" step="0.01" inputmode="decimal" ${editable ? '' : 'disabled'}
              value="${row.hours[p.profile_id] ? finEsc(row.hours[p.profile_id]) : ''}" placeholder="0"
              data-fact-hours="${finEsc(work.id)}" data-person="${finEsc(p.profile_id)}" aria-label="${finEsc(work.title)}: часы ${finEsc(p.full_name)}">
          </label>`).join('')}</div>
        ${(work.materials || []).length ? `<div class="fin-fact-materials">${work.materials.map(m => {
          const usage = draft.materials.find(u => String(u.material_id) === String(m.id));
          return `<label class="fin-field"><span>${finEsc(m.title)} · план ${finEsc(m.qty_plan)} ${finEsc(m.unit)}</span>
            <input type="number" min="0" step="0.001" inputmode="decimal" ${editable ? '' : 'disabled'} value="${usage?.qty ? finEsc(usage.qty) : ''}" placeholder="0"
              data-fact-material="${finEsc(m.id)}" aria-label="${finEsc(m.title)}: факт, ${finEsc(m.unit)}"></label>`;
        }).join('')}</div>` : ''}
        <label class="fin-fact-done"><input type="checkbox" data-fact-done="${finEsc(work.id)}" ${row.done ? 'checked' : ''} ${editable ? '' : 'disabled'}> Завершена</label>
      </li>`;
    }).join('')}</ol>`;
  }

  function renderClosePanel() {
    if (view.hide_money) return '';
    if (view.closed) {
      return `<div class="fin-fact-close is-closed" data-fact-close-panel>
        <p><b>Задание закрыто</b> ${finEsc(finDate(view.closure?.closed_at))}${view.closure?.reason ? ` · ${finEsc(view.closure.reason)}` : ''}</p>
        ${reopenOpen ? `<form class="fin-inline-form" data-fact-reopen-form>
            <label class="fin-field"><span>Причина переоткрытия</span><input type="text" name="reason" maxlength="500"></label>
            <div class="fin-btn-row"><button type="button" class="fin-btn fin-btn-secondary" data-fact-reopen-cancel>Отмена</button>
            <button type="submit" class="fin-btn fin-btn-secondary" ${busy ? 'disabled' : ''}>Переоткрыть</button></div></form>`
          : `<div class="fin-btn-row"><button type="button" class="fin-btn fin-btn-secondary" data-fact-reopen>Переоткрыть задание</button></div>`}
      </div>`;
    }
    const issues = [
      view.unaccepted_trips ? `Не принято выездов: ${view.unaccepted_trips}. Закрыть можно после приёмки.` : '',
      Number(view.remainder_hours || 0) > 0.001 ? `Не распределено ${finHours(view.remainder_hours)} присутствия.` : '',
      Number(view.unfinished_works || 0) > 0 ? `Не завершено работ: ${view.unfinished_works}.` : '',
      dirty ? 'Есть несохранённые изменения факта.' : ''
    ].filter(Boolean);
    const needsReason = Number(view.remainder_hours || 0) > 0.001 || Number(view.unfinished_works || 0) > 0;
    const blocked = !!view.unaccepted_trips || dirty || !view.editable;
    return `<div class="fin-fact-close" data-fact-close-panel>
      ${issues.length ? `<ul class="fin-flag-list">${issues.map(i => `<li>${finEsc(i)}</li>`).join('')}</ul>` : '<p>Всё распределено и завершено — задание готово к закрытию.</p>'}
      ${closeOpen ? `<form class="fin-inline-form" data-fact-close-form>
          ${needsReason ? '<label class="fin-field"><span>Причина закрытия</span><input type="text" name="reason" maxlength="500"></label>' : ''}
          <div class="fin-btn-row"><button type="button" class="fin-btn fin-btn-secondary" data-fact-close-cancel>Отмена</button>
          <button type="submit" class="fin-btn fin-btn-primary" ${busy ? 'disabled' : ''}>${busy ? 'Закрываем…' : 'Подтвердить закрытие'}</button></div></form>`
        : `<div class="fin-btn-row"><button type="button" class="fin-btn fin-btn-primary" data-fact-close ${blocked ? 'disabled' : ''}>Закрыть задание</button></div>`}
    </div>`;
  }

  function render() {
    if (!root || destroyed) return;
    root.setAttribute('data-fin-surface', '');
    if (!view) { root.innerHTML = '<p class="fin-card-sub" role="status">Загружаем факт…</p>'; return; }
    const sources = view.sources || [];
    const source = currentSource();
    const editable = !!view.editable && !!source;
    const pending = sources.filter(s => !s.accepted);
    root.innerHTML = `
      ${sources.filter(s => s.accepted).length > 1 ? `<div class="fin-segmented" role="group" aria-label="Источник часов">${sources.filter(s => s.accepted).map(s =>
        `<button type="button" data-fact-source="${finEsc(sourceKey(s))}" aria-pressed="${sourceKey(s) === sourceId}">${finEsc(sourceLabel(s))}</button>`).join('')}</div>` : ''}
      ${pending.length ? `<p class="fin-alert fin-alert-muted" role="status">${pending.map(s => `${finEsc(sourceLabel(s))} ещё не принят`).join('; ')} — часы появятся после приёмки в сверке.</p>` : ''}
      ${source ? `<section class="fin-card" aria-label="Часы по людям">
          <div class="fin-card-head"><h4 class="fin-card-title">${finEsc(sourceLabel(source))}${source.zero_confirmed ? ' · без работ' : ''}</h4>
          ${editable && source.kind === 'trip' && (source.suggestion || []).length ? '<button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-fact-norms>Разложить по нормам</button>' : ''}</div>
          ${renderPool(source)}
        </section>
        <section class="fin-card" aria-label="Факт по работам">${renderWorks(source, editable)}
          <p class="fin-alert fin-alert-error" role="alert" data-fact-error ${errorText ? '' : 'hidden'}>${finEsc(errorText)}</p>
          ${notice ? `<p class="fin-cell-sub" role="status">${finEsc(notice)}</p>` : ''}
          ${editable ? `<div class="fin-btn-row"><button type="button" class="fin-btn fin-btn-secondary" data-fact-save ${busy || !dirty ? 'disabled' : ''}>${busy ? 'Сохраняем…' : 'Сохранить факт'}</button></div>` : ''}
        </section>` : `<p class="fin-card-sub">${sources.length ? '' : 'У задания нет выездов и оно не в депо — факт появится после приёмки выезда.'}</p>`}
      ${renderClosePanel()}`;
    bind();
  }

  function refreshPool() {
    const source = currentSource();
    const pool = root.querySelector('.fin-fact-pool');
    if (pool && source) pool.outerHTML = renderPool(source);
    const save = root.querySelector('[data-fact-save]');
    if (save) save.disabled = busy || !dirty;
    const close = root.querySelector('[data-fact-close]');
    if (close) close.disabled = true;
  }

  function bind() {
    root.querySelectorAll('[data-fact-source]').forEach(btn => {
      btn.onclick = () => {
        if (dirty && !root.ownerDocument.defaultView.confirm('Несохранённый факт будет потерян. Переключить источник?')) return;
        sourceId = btn.dataset.factSource; draft = buildFactDraft(view, currentSource()); dirty = false; errorText = ''; render();
      };
    });
    root.querySelectorAll('[data-fact-hours]').forEach(input => {
      input.oninput = () => {
        const work = draft.works.find(w => String(w.work_id) === input.dataset.factHours);
        const value = num(input.value);
        if (!work) return;
        if (!input.value || !Number.isFinite(value) || value <= 0) delete work.hours[input.dataset.person];
        else work.hours[input.dataset.person] = r3(value);
        dirty = true; notice = ''; refreshPool();
      };
    });
    root.querySelectorAll('[data-fact-material]').forEach(input => {
      input.oninput = () => {
        const usage = draft.materials.find(u => String(u.material_id) === input.dataset.factMaterial);
        const value = num(input.value);
        if (usage) usage.qty = Number.isFinite(value) && value > 0 ? r3(value) : 0;
        dirty = true; notice = ''; refreshPool();
      };
    });
    root.querySelectorAll('[data-fact-done]').forEach(box => {
      box.onchange = () => {
        const work = draft.works.find(w => String(w.work_id) === box.dataset.factDone);
        if (work) work.done = box.checked;
        dirty = true; notice = ''; refreshPool();
      };
    });
    const norms = root.querySelector('[data-fact-norms]');
    if (norms) norms.onclick = () => { applySuggestion(draft, currentSource()?.suggestion); dirty = true; notice = 'Часы разложены по нормам — проверьте и сохраните.'; render(); };
    const save = root.querySelector('[data-fact-save]');
    if (save) save.onclick = async () => {
      const source = currentSource();
      if (busy || !source) return;
      busy = true; errorText = ''; render();
      try {
        const { error } = await db.rpc('fin_work_fact_save', {
          p_operation_id: finOperationId('work-fact'),
          p_task_id: taskId,
          p_trip_id: source.trip_id || null,
          p_works: draft.works.map(w => ({ work_id: w.work_id, done: w.done, hours: w.hours, revenue_override: w.revenue_override })),
          p_materials: draft.materials.filter(m => m.qty > 0).map(m => ({ material_id: m.material_id, work_id: m.work_id, qty: m.qty }))
        });
        if (error) throw error;
        notice = 'Факт сохранён';
        await load();
        onChanged?.();
      } catch (error) {
        errorText = parseFinError(error).message;
      } finally { busy = false; render(); }
    };
    const close = root.querySelector('[data-fact-close]');
    if (close) close.onclick = () => { closeOpen = true; errorText = ''; render(); root.querySelector('[data-fact-close-form] input')?.focus(); };
    const closeCancel = root.querySelector('[data-fact-close-cancel]');
    if (closeCancel) closeCancel.onclick = () => { closeOpen = false; render(); };
    const closeForm = root.querySelector('[data-fact-close-form]');
    if (closeForm) closeForm.onsubmit = event => submitStatus(event, closeForm, 'fin_task_close', 'task-close', 'Задание закрыто');
    const reopen = root.querySelector('[data-fact-reopen]');
    if (reopen) reopen.onclick = () => { reopenOpen = true; render(); root.querySelector('[data-fact-reopen-form] input')?.focus(); };
    const reopenCancel = root.querySelector('[data-fact-reopen-cancel]');
    if (reopenCancel) reopenCancel.onclick = () => { reopenOpen = false; render(); };
    const reopenForm = root.querySelector('[data-fact-reopen-form]');
    if (reopenForm) reopenForm.onsubmit = event => submitStatus(event, reopenForm, 'fin_task_reopen', 'task-reopen', 'Задание переоткрыто');
  }

  async function submitStatus(event, form, rpcName, tag, okText) {
    event.preventDefault();
    if (busy) return;
    const reason = String(form.querySelector('input[name=reason]')?.value || '').trim();
    busy = true; errorText = ''; render();
    try {
      const { error } = await db.rpc(rpcName, { p_operation_id: finOperationId(tag), p_task_id: taskId, p_reason: reason || null });
      if (error) throw error;
      closeOpen = false; reopenOpen = false; notice = okText;
      await load();
      onChanged?.({ closed: rpcName === 'fin_task_close' });
    } catch (error) {
      errorText = parseFinError(error).message;
      closeOpen = rpcName === 'fin_task_close'; reopenOpen = rpcName === 'fin_task_reopen';
    } finally {
      busy = false; render();
      if (errorText) {
        const box = root.querySelector('[data-fact-error]') || null;
        if (!box) {
          const panel = root.querySelector('[data-fact-close-panel]');
          panel?.insertAdjacentHTML('afterbegin', `<p class="fin-alert fin-alert-error" role="alert">${finEsc(errorText)}</p>`);
        }
      }
    }
  }

  async function load() {
    try {
      const { data, error } = await db.rpc('fin_task_fact_view', { p_task_id: taskId });
      if (error) throw error;
      if (destroyed) return null;
      view = data;
      pickSource();
      render();
      return view;
    } catch (error) {
      if (root && !destroyed) root.innerHTML = `<p class="fin-alert fin-alert-error" role="alert">Не удалось загрузить факт: ${finEsc(parseFinError(error).message)}</p>`;
      return null;
    }
  }

  return {
    load,
    isDirty: () => dirty,
    destroy() { destroyed = true; if (root) root.innerHTML = ''; }
  };
}

// План-факт задания: труд, материалы, транспорт; часы присутствия и остаток.
export function renderTaskEconomics(data, currency = 'грн') {
  const e = data?.economics || {};
  const plan = e.plan || {};
  const fact = e.fact || {};
  const hours = e.hours || {};
  const m = v => finEsc(finMoneyTable(v, ''));
  const rows = [
    ['Труд', 'labor_revenue', 'labor_cost'],
    ['Материалы', 'materials_sale', 'materials_cost'],
    ['Транспорт', 'transport_income', 'transport_cost']
  ];
  return `<section class="fin-card" aria-label="План-факт задания" data-fin-task-economics>
    <div class="fin-card-head"><div><h3 class="fin-card-title">План-факт задания</h3>
      <p class="fin-card-sub">${data?.closed ? `Задание закрыто ${finEsc(finDate(data.closed_at))}${data.reason ? ` · ${finEsc(data.reason)}` : ''} — цифры зафиксированы.` : 'Задание открыто — факт пересчитывается по мере приёмки.'}</p></div></div>
    <div class="fin-fact-tables">
      <div class="fin-table-wrap"><table class="fin-table" aria-label="Приход задания">
        <thead><tr><th scope="col">Приход</th><th scope="col">План, ${finEsc(currency)}</th><th scope="col">Факт, ${finEsc(currency)}</th></tr></thead>
        <tbody>${rows.map(([label, key]) => `<tr><th scope="row">${label}</th><td>${m(plan[key])}</td><td>${m(fact[key])}</td></tr>`).join('')}</tbody>
        <tfoot><tr><th scope="row">Итого</th><td>${m(plan.income)}</td><td><b>${m(fact.income)}</b></td></tr></tfoot></table></div>
      <div class="fin-table-wrap"><table class="fin-table" aria-label="Расход задания">
        <thead><tr><th scope="col">Расход</th><th scope="col">План, ${finEsc(currency)}</th><th scope="col">Факт, ${finEsc(currency)}</th></tr></thead>
        <tbody>${rows.map(([label, , key]) => `<tr><th scope="row">${label}</th><td>${m(plan[key])}</td><td>${m(fact[key])}</td></tr>`).join('')}</tbody>
        <tfoot><tr><th scope="row">Итого</th><td>${m(plan.cost)}</td><td><b>${m(fact.cost)}</b></td></tr></tfoot></table></div>
    </div>
    <p class="fin-card-sub">Часы: план ${finEsc(finHours(plan.man_hours))} чел·ч · присутствие ${finEsc(finHours(hours.presence))} · распределено ${finEsc(finHours(hours.distributed))}${Number(hours.remainder || 0) > 0.001 ? ` · не распределено ${finEsc(finHours(hours.remainder))}` : ''}</p>
  </section>`;
}

export function mountTaskEconomics({ root, db, taskId, currency = 'грн' } = {}) {
  let destroyed = false;
  async function load() {
    if (!root || destroyed) return;
    root.setAttribute('data-fin-surface', '');
    try {
      const { data, error } = await db.rpc('fin_task_economics_view', { p_task_id: taskId });
      if (error) throw error;
      if (!destroyed) root.innerHTML = renderTaskEconomics(data, currency);
    } catch (error) {
      if (!destroyed) root.innerHTML = `<p class="fin-alert fin-alert-error" role="alert">Не удалось загрузить план-факт: ${finEsc(parseFinError(error).message)}</p>`;
    }
  }
  return { load, destroy() { destroyed = true; if (root) root.innerHTML = ''; } };
}

// Итоги заявки: только закрытые задания.
export function mountRequestTotals({ root, db, jobId, currency = 'грн', onOpenTask = null } = {}) {
  let destroyed = false;
  async function load() {
    if (!root || destroyed) return;
    root.setAttribute('data-fin-surface', '');
    try {
      const { data, error } = await db.rpc('fin_request_view', { p_job_id: jobId });
      if (error) throw error;
      if (destroyed) return;
      const m = v => finEsc(finMoneyTable(v, ''));
      root.innerHTML = `<section class="fin-card" aria-label="Итоги заявки" data-fin-request-totals>
        <div class="fin-card-head"><div><h3 class="fin-card-title">Итоги заявки</h3>
          <p class="fin-card-sub">Закрыто заданий: ${finEsc(data.tasks_closed)} из ${finEsc(data.tasks_total)}. В итоги входят только закрытые.</p></div></div>
        <div class="fin-table-wrap"><table class="fin-table" aria-label="Итоги по закрытым заданиям">
          <thead><tr><th scope="col"></th><th scope="col">План, ${finEsc(currency)}</th><th scope="col">Факт, ${finEsc(currency)}</th></tr></thead>
          <tbody><tr><th scope="row">Приход</th><td>${m(data.plan?.income)}</td><td><b>${m(data.fact?.income)}</b></td></tr>
          <tr><th scope="row">Расход</th><td>${m(data.plan?.cost)}</td><td><b>${m(data.fact?.cost)}</b></td></tr>
          <tr><th scope="row">Результат</th><td>${m(Number(data.plan?.income || 0) - Number(data.plan?.cost || 0))}</td><td><b>${m(Number(data.fact?.income || 0) - Number(data.fact?.cost || 0))}</b></td></tr></tbody>
        </table></div>
        <ul class="fin-fact-split" aria-label="Задания заявки">${(data.tasks || []).map(t => `<li>
          <a class="fin-fact-task-link" href="#/order/${encodeURIComponent(t.task_id)}" data-request-open-task="${finEsc(t.task_id)}">№${finEsc(t.number)}${t.title ? ` · ${finEsc(t.title)}` : ''}</a>
          <span class="fin-cell-sub">${t.closed ? `закрыто · приход ${m(t.fact_income)} · расход ${m(t.fact_cost)}${t.reason ? ` · ${finEsc(t.reason)}` : ''}` : 'не закрыто — в итоги не входит'}</span>
        </li>`).join('')}</ul>
      </section>`;
      root.querySelectorAll('[data-request-open-task]').forEach(link => {
        link.onclick = event => { if (!onOpenTask) return; event.preventDefault(); onOpenTask(link.dataset.requestOpenTask); };
      });
    } catch (error) {
      if (!destroyed) root.innerHTML = `<p class="fin-alert fin-alert-error" role="alert">Не удалось загрузить итоги заявки: ${finEsc(parseFinError(error).message)}</p>`;
    }
  }
  return { load, destroy() { destroyed = true; if (root) root.innerHTML = ''; } };
}
