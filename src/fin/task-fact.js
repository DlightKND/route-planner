import {settlementFields,wireSettlement} from './equipment.js';
import { finDate, finDecimal, finEsc, finMoneyExact, finSpan } from './format.js';
import { finOperationId, parseFinError } from './errors.js';

import {tripCode} from '../entity-codes.js';
// «Работы → Приёмка факта» (этап 7). Источник часов — принятый выезд (часы
// присутствия людей, это лимит) или депо (без лимита). Менеджер раскладывает
// часы людей по работам, отмечает материалы и «Завершена», затем закрывает
// задание. Сервер проверяет лимиты, считает деньги и делает снимок итогов.

function r3(value) {
  return Math.round(Number(value || 0) * 1000) / 1000;
}

// Часы вводят как «4:08» или «4,13».
function num(value) {
  const text = String(value ?? '').trim();
  const clock = text.match(/^(\d+):(\d{1,2})$/);
  if (clock) return Number(clock[1]) + Number(clock[2]) / 60;
  const n = Number(text.replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

// В поле часов — «ч:мм», как вводят.
function clockInput(hours) {
  const n = Number(hours);
  if (!Number.isFinite(n) || n <= 0) return '';
  const total = Math.round(n * 60);
  return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
}

export function sourceKey(source) {
  return source?.trip_id ? String(source.trip_id) : 'depot';
}

export function sourceWorks(view, source) {
  const works = view?.works || [];
  if (!Array.isArray(source?.work_ids)) return works;
  const allowed = new Set(source.work_ids.map(String));
  return works.filter(work => allowed.has(String(work.id)));
}

function excessSource(view) {
  return view?.sources?.find(s => s.accepted && s.trip_id && s.people?.some(p => Number(p.remainder) < 0));
}

export function canCloseFact(view, dirty) {
  return !!view?.editable && !dirty && !view.unaccepted_trips && !excessSource(view) && !(view.is_depot && !view.depot_accepted);
}

// Черновик факта источника: часы по людям в каждой работе, материалы, «Завершена».
export function buildFactDraft(view, source) {
  const facts = new Map((source?.facts || []).map(f => [String(f.work_id), f]));
  const works = sourceWorks(view, source);
  const ids = new Set(works.map(w => String(w.id)));
  // Keep separate amounts for each destination. Older drafts only have a material ID.
  const materials = works.flatMap(work => (work.materials || []).flatMap(m => {
    const assigned = (source?.materials || []).filter(u => String(u.material_id) === String(m.id)
      && ids.has(String(u.work_id ?? work.id)));
    return assigned.length
      ? assigned.map(u => ({ material_id: m.id, work_id: u.work_id ?? work.id, qty: Number(u.qty) }))
      : [{ material_id: m.id, work_id: work.id, qty: 0 }];
  }));
  return {
    zeroReason: source?.kind === 'depot' ? (view.zero_reason || '') : '',
    changeReason: '',
    works: works.map(work => ({
      work_id: work.id,
      done: work.status === 'done',
      hours: { ...(facts.get(String(work.id))?.hours || {}) },
      revenue_override: facts.get(String(work.id))?.revenue_override ?? null
    })),
    materials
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
  // The server omits people with no eligible work. Keep their manual
  // assignments, including a manager's documented exceptions.
  const works = new Map(draft.works.map(work => [String(work.work_id), work]));
  const people = new Map();
  for (const row of suggestion || []) {
    if (!people.has(row.profile_id)) people.set(row.profile_id, []);
    people.get(row.profile_id).push(row);
  }
  for (const [person, rows] of people) {
    if (!person || rows.some(row => !works.has(String(row.work_id)) || !Number.isFinite(Number(row.hours)) || r3(row.hours) <= 0)) continue;
    for (const work of draft.works) delete work.hours[person];
    for (const row of rows) works.get(String(row.work_id)).hours[person] = r3(row.hours);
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
  const expanded = new Set();
  let errorText = '';
  let notice = '';
  let closeOpen = false;
  let reopenOpen = false;

  const money = value => finMoneyExact(value, currency);
  const currentSource = () => (view?.sources || []).find(s => sourceKey(s) === sourceId) || null;

  function pickSource() {
    const usable = (view?.sources || []).filter(s => s.accepted);
    if (!usable.some(s => sourceKey(s) === sourceId)) {
      const withRemainder = usable.find(s => (s.people || []).some(p => Number(p.remainder || 0) > 0));
      sourceId = withRemainder ? sourceKey(withRemainder) : usable[0] ? sourceKey(usable[0]) : null;
    }
    draft = currentSource() ? buildFactDraft(view, currentSource()) : null;
    dirty = false;
  }

  function sourceLabel(source) {
    if (source.kind === 'depot') return 'Депо';
    const number = source.trip_number != null || source.trip_id ? `Выезд ${tripCode({ id: source.trip_id, number: source.trip_number })}` : 'Выезд';
    return source.date_from ? `${number} · ${finDate(source.date_from)}` : number;
  }

  function renderPool(source) {
    const totals = draftPeopleTotals(source, draft);
    if (!totals.length) return '<p class="fin-card-sub">Нет людей с часами присутствия по этому заданию.</p>';
    return `<ul class="fin-fact-pool" aria-label="Часы по людям">${totals.map(p => {
      const over = p.remainder != null && p.remainder < 0;
      const left = p.remainder != null && p.remainder > 0;
      const share = p.available ? Math.max(0, Math.min(100, p.distributed / p.available * 100)) : 0;
      return `<li class="${over ? 'is-over' : left ? 'is-left' : 'is-done'}" data-fact-person="${finEsc(p.profile_id)}" data-available="${finEsc(p.available ?? '')}">
        <span class="fin-fact-person">${finEsc(p.full_name)}</span>
        ${p.remainder == null ? '' : `<b data-fact-remainder>${over ? `больше на ${finEsc(finSpan(-p.remainder))}` : left ? `осталось ${finEsc(finSpan(p.remainder))}` : 'всё распределено'}</b>`}
        ${p.available == null ? '' : `<span class="fin-fact-bar" aria-hidden="true"><i style="width:${share.toFixed(1)}%"></i></span>`}
        <span class="fin-fact-pool-sub">${p.available == null ? `распределено ${finEsc(finSpan(p.distributed))}` : `распределено ${finEsc(finSpan(p.distributed))} из ${finEsc(finSpan(p.available))} на объекте`}</span>
      </li>`;
    }).join('')}</ul>`;
  }

  function materialFields(work, all, editable) {
    const own = [], extra = [];
    let shared = false;
    for (const origin of all) for (const m of origin.materials || []) {
      const usage = draft.materials.find(u => String(u.material_id) === String(m.id) && String(u.work_id) === String(work.id));
      const same = origin.id === work.id;
      if (!same && !usage?.qty && !editable) continue;
      if (!same && usage?.qty) shared = true;
      const hint = same ? `план ${finEsc(m.qty_plan)} ${finEsc(m.unit)}` : `из «${finEsc(origin.title)}» · ${finEsc(m.unit)}`;
      (same ? own : extra).push(`<label class="fin-field"><span>${finEsc(m.title)} · ${hint}</span>
        <input type="number" min="0" step="0.001" inputmode="decimal" ${editable ? '' : 'disabled'} value="${usage?.qty ? finEsc(usage.qty) : ''}" placeholder="0"
          data-fact-material="${finEsc(m.id)}" data-fact-material-work="${finEsc(work.id)}" aria-label="${finEsc(work.title)} · ${finEsc(m.title)} · факт, ${finEsc(m.unit)}"></label>`);
    }
    return { count: own.length, html: (own.length ? `<div class="fin-fact-materials">${own.join('')}</div>` : '') +
      (extra.length ? `<details class="fin-shared-materials" ${shared ? 'open' : ''}><summary>Материалы других работ</summary><div class="fin-fact-materials">${extra.join('')}</div></details>` : '') };
  }

  const rowHours = row => r3(Object.values(row.hours).reduce((a, h) => a + (Number(h) || 0), 0));
  const deltaText = (fact, norm) => {
    if (!Number(norm) || !(fact > 0)) return { text: '—', tone: '' };
    const d = r3(fact - Number(norm));
    const pct = Math.round(d / Number(norm) * 100);
    return { text: `${d > 0 ? '+' : d < 0 ? '−' : ''}${finDecimal(Math.abs(d), 1)} · ${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct)} %`, tone: d > 0.0005 ? 'is-bad' : d < -0.0005 ? 'is-good' : '' };
  };
  // Причина нужна, если приход изменён вручную или часы назначены человеку вне состава работы.
  function needsReason() {
    const source = currentSource();
    if (!source || !draft) return false;
    const facts = new Map((source.facts || []).map(f => [String(f.work_id), f]));
    const works = sourceWorks(view, source);
    return draft.works.some((row, i) => {
      const was = facts.get(String(row.work_id))?.revenue_override ?? null;
      const crew = works[i]?.crew;
      return (row.revenue_override ?? null) !== was || (Array.isArray(crew) && Object.keys(row.hours).some(p => !crew.includes(p) && Number(row.hours[p]) > 0));
    });
  }

  // Строки — работы, столбцы — люди. Итог столбца сверяется с присутствием из сверки GPS.
  function renderWorks(source, editable) {
    const people = source.people || [];
    const works = sourceWorks(view, source);
    const money = !view.hide_money;
    const totals = draftPeopleTotals(source, draft);
    const normSum = r3(works.reduce((a, w) => a + (Number(w.norm_hours) || 0), 0));
    const factSum = r3(draft.works.reduce((a, row) => a + rowHours(row), 0));
    const total = deltaText(factSum, normSum);
    const body = works.map((work, index) => {
      const row = draft.works[index];
      const sum = rowHours(row);
      const delta = deltaText(sum, work.norm_hours);
      const mats = materialFields(work, works, editable);
      const cols = 5 + people.length + (money ? 1 : 0);
      return `<tr data-fact-work="${finEsc(work.id)}">
        <th scope="row"><b>${finEsc(work.title)}</b><small>${work.warranty ? 'гарантия' : 'платная'}${(work.crew || []).length ? ' · ' + finEsc(people.filter(p => work.crew.includes(p.profile_id)).map(p => p.full_name).join(', ')) : ''}</small></th>
        <td class="fin-num" data-label="Норма">${finEsc(finDecimal(work.norm_hours, 2))}<small>нормо-ч</small></td>
        ${people.map(p => {
          const outside = work.crew && !work.crew.includes(p.profile_id);
          return `<td class="fin-num" data-label="${finEsc(p.full_name)}, ч"><input type="text" inputmode="decimal" class="fin-fact-hours-input${outside ? ' is-outside' : ''}" ${editable ? '' : 'disabled'}
            value="${finEsc(clockInput(row.hours[p.profile_id]))}" placeholder="0:00" pattern="^\\s*(\\d+(:[0-5]?\\d)?|\\d*[.,]?\\d+)\\s*$"
            data-fact-hours="${finEsc(work.id)}" data-person="${finEsc(p.profile_id)}" aria-label="${finEsc(work.title)}: часы ${finEsc(p.full_name)}"
            ${outside ? 'title="Вне состава работы — понадобится причина"' : ''}></td>`;
        }).join('')}
        <td class="fin-num" data-label="Факт"><b data-fact-hours-sum>${finEsc(finSpan(sum))}</b></td>
        <td class="fin-num ${delta.tone}" data-label="± к норме" data-fact-delta>${finEsc(delta.text)}</td>
        ${money ? `<td class="fin-num" data-label="Приход"><input type="number" min="0" step="0.01" inputmode="decimal" class="fin-fact-revenue-input" data-fact-revenue="${finEsc(work.id)}"
            value="${finEsc(row.revenue_override ?? '')}" placeholder="По ставке" ${editable ? '' : 'disabled'} aria-label="${finEsc(work.title)}: приход, ${finEsc(currency)}"></td>` : ''}
        <td><label class="fin-fact-done fin-switch"><input type="checkbox" role="switch" data-fact-done="${finEsc(work.id)}" ${row.done ? 'checked' : ''} ${editable ? '' : 'disabled'}><span aria-hidden="true"></span><span class="sr-only" data-fact-state>${row.done ? 'Завершена' : 'В работе'}</span></label></td>
      </tr>${mats.html ? `<tr class="fin-fact-mats" data-fact-work-mats="${finEsc(work.id)}"><td colspan="${cols}"><details class="fin-fact-entry" ${expanded.has(work.id) ? 'open' : ''}><summary>Материалы работы · ${mats.count}</summary>${mats.html}</details></td></tr>` : ''}`;
    }).join('');
    return `<div class="fin-table-wrap"><table class="fin-table fin-fact-table" aria-label="Факт по работам">
      <thead><tr><th>Работа</th><th class="fin-num">Норма</th>${people.map(p => `<th class="fin-num">${finEsc(p.full_name)}, ч</th>`).join('')}<th class="fin-num">Факт</th><th class="fin-num">± к норме</th>${money ? '<th class="fin-num">Приход</th>' : ''}<th>Завершена</th></tr></thead>
      <tbody>${body}</tbody>
      <tfoot><tr><th scope="row">Итого · ${draft.works.length}</th><td class="fin-num">${finEsc(finDecimal(normSum, 2))}</td>
        ${totals.map(p => `<td class="fin-num" data-fact-col="${finEsc(p.profile_id)}">${finEsc(finSpan(p.distributed))}${p.available == null ? '' : `<small class="${Math.abs(p.remainder) < 0.0005 ? 'is-good' : 'is-bad'}">${Math.abs(p.remainder) < 0.0005 ? '= присутствию' : p.remainder > 0 ? 'ещё ' + finEsc(finSpan(p.remainder)) : 'больше на ' + finEsc(finSpan(-p.remainder))}</small>`}</td>`).join('')}
        <td class="fin-num" data-fact-total>${finEsc(finSpan(factSum))}</td><td class="fin-num ${total.tone}">${finEsc(total.text)}</td>${money ? '<td></td>' : ''}<td data-fact-done-count>${draft.works.filter(w => w.done).length} из ${draft.works.length}</td></tr></tfoot>
    </table></div>`;
  }

  function progressText() {
    const rows = draft?.works || [];
    return `Завершено работ · ${rows.filter(w => w.done).length} из ${rows.length}`;
  }

  // Шаги приёмки: присутствие → работы → закрытие.
  function renderSteps(source) {
    const totals = source ? draftPeopleTotals(source, draft) : [];
    const spread = !!source && totals.every(p => p.remainder == null || Math.abs(p.remainder) < 0.0005);
    const rows = draft?.works || [];
    const done = rows.filter(w => w.done).length;
    const pending = (view.sources || []).filter(s => !s.accepted);
    const distributed = r3(totals.reduce((a, p) => a + p.distributed, 0)), available = r3(totals.reduce((a, p) => a + (Number(p.available) || 0), 0));
    const step = (n, title, sub, state) => `<li class="fin-fact-step is-${state}"><span class="fin-fact-step-dot" aria-hidden="true">${state === 'done' ? '✓' : n}</span><span><b>${title}</b><small>${sub}</small></span></li>`;
    const first = !source
      ? step(1, 'Присутствие из сверки GPS', pending.length ? finEsc(pending.map(sourceLabel).join('; ')) + ' ещё не принят' : 'нет принятых выездов', 'now')
      : step(1, spread ? 'Присутствие распределено' : 'Распределите присутствие', `${finEsc(finSpan(distributed))} из ${finEsc(finSpan(available))} · ${finEsc(sourceLabel(source))}`, spread ? 'done' : 'now');
    const second = step(2, `Работы завершены · ${done} из ${rows.length}`, !source ? 'откроется после приёмки выезда' : rows.length && done === rows.length ? 'все работы отмечены' : 'отметьте завершённые работы', !source ? 'lock' : rows.length && done === rows.length ? 'done' : spread ? 'now' : 'lock');
    const ready = canCloseFact(view, dirty) && !closeIssues().length;
    const third = view.hide_money ? '' : step(3, view.closed ? 'Задание закрыто' : 'Закрыть задание',
      view.closed ? finEsc(finDate(view.closure?.closed_at)) : dirty ? 'сначала сохраните факт' : ready ? 'итог уйдёт в план-факт заявки' : finEsc(closeIssues()[0] || 'итог уйдёт в план-факт заявки'),
      view.closed ? 'done' : ready ? 'now' : 'lock');
    return `<ol class="fin-fact-steps" aria-label="Шаги приёмки">${first}${second}${third}</ol>`;
  }

  // Что мешает закрыть задание — коротко, по одной причине.
  function closeIssues() {
    if (view.hide_money || view.closed) return [];
    const excess = excessSource(view);
    return [
      excess ? 'проверьте часы работ в выезде ' + tripCode({ id: excess.trip_id, number: excess.trip_number }) + ', распределено больше подтверждённого времени' : '',
      !dirty && view.is_depot && !view.depot_accepted ? 'сохраните часы в депо или причину нулевого факта' : '',
      view.unaccepted_trips ? `не принято выездов: ${view.unaccepted_trips}` : '',
      !dirty && Number(view.remainder_hours || 0) > 0 ? `не распределено ${finSpan(view.remainder_hours)} присутствия` : '',
      !dirty && Number(view.unfinished_works || 0) > 0 ? `не завершено работ: ${view.unfinished_works}` : ''
    ].filter(Boolean);
  }

  // Низ приёмки — одно главное действие: есть несохранённое — «Сохранить факт»,
  // сохранено — «Закрыть задание», закрыто — «Переоткрыть». Слева — что мешает.
  function renderActionBar(editable) {
    const money = !view.hide_money;
    if (view.closed) {
      if (!money) return '';
      return `<div class="fin-fact-actionbar is-closed" data-fact-close-panel>
        <p class="fin-fact-actionbar-note"><b>Задание закрыто</b> ${finEsc(finDate(view.closure?.closed_at))}${view.closure?.reason ? ` · ${finEsc(view.closure.reason)}` : ''}</p>
        ${reopenOpen ? `<form class="fin-inline-form" data-fact-reopen-form>
            <label class="fin-field"><span>Причина переоткрытия</span><input type="text" name="reason" maxlength="500"></label>
            <div class="fin-btn-row"><button type="button" class="fin-btn fin-btn-secondary" data-fact-reopen-cancel>Отмена</button>
            <button type="submit" class="fin-btn fin-btn-primary" ${busy ? 'disabled' : ''}>Переоткрыть</button></div></form>`
          : `<button type="button" class="fin-btn fin-btn-secondary" data-fact-reopen>Переоткрыть задание</button>`}
      </div>`;
    }
    if (!money && !editable) return '';
    const issues = closeIssues();
    const note = dirty ? `<span data-fact-dirty>Есть несохранённые изменения</span>${money ? ' — сохраните, чтобы закрыть задание' : ''}`
      : issues.length ? `Закрыть пока нельзя: ${finEsc(issues.join(' · '))}`
      : money ? 'Всё распределено и завершено — задание можно закрыть' : '';
    if (closeOpen && !dirty && money) {
      const needsReason = Number(view.remainder_hours || 0) > 0 || (!view.works?.some(w => w.settlement) && Number(view.unfinished_works || 0) > 0);
      return `<div class="fin-fact-actionbar is-form" data-fact-close-panel>
        <form class="fin-inline-form" data-fact-close-form><p class="fin-fact-actionbar-note"><b>Закрытие задания</b> · итог уйдёт в план-факт заявки</p>${settlementFields(view)}
          ${needsReason ? '<label class="fin-field"><span>Причина закрытия</span><input type="text" name="reason" maxlength="500"></label>' : ''}
          <div class="fin-btn-row"><button type="button" class="fin-btn fin-btn-secondary" data-fact-close-cancel>Отмена</button>
          <button type="submit" class="fin-btn fin-btn-primary" ${busy ? 'disabled' : ''}>${busy ? 'Закрываем…' : 'Подтвердить закрытие'}</button></div></form>
      </div>`;
    }
    const button = editable && dirty
      ? `<button type="button" class="fin-btn fin-btn-primary" data-fact-save ${busy ? 'disabled' : ''}>${busy ? 'Сохраняем…' : 'Сохранить факт'}</button>`
      : money ? `<button type="button" class="fin-btn fin-btn-primary" data-fact-close ${busy || !canCloseFact(view, dirty) ? 'disabled' : ''}>Закрыть задание</button>`
      : `<button type="button" class="fin-btn fin-btn-primary" data-fact-save disabled>Сохранить факт</button>`;
    return `<div class="fin-fact-actionbar${issues.length && !dirty ? ' is-blocked' : ''}" data-fact-close-panel>
      <p class="fin-fact-actionbar-note" role="status">${note}</p>${button}</div>`;
  }

  function render() {
    if (!root || destroyed) return;
    root.setAttribute('data-fin-surface', '');
    if (!view) { root.innerHTML = '<p class="fin-card-sub" role="status">Загружаем факт…</p>'; return; }
    const sources = view.sources || [];
    const source = currentSource();
    const editable = !!view.editable && !!source && !busy;
    const pending = sources.filter(s => !s.accepted);
    const reason = editable && draft.works.length && needsReason();
    root.innerHTML = `
      ${renderSteps(source)}
      ${sources.filter(s => s.accepted).length > 1 ? `<div class="fin-segmented" role="group" aria-label="Источник часов">${sources.filter(s => s.accepted).map(s =>
        `<button type="button" data-fact-source="${finEsc(sourceKey(s))}" aria-pressed="${sourceKey(s) === sourceId}">${finEsc(sourceLabel(s))}</button>`).join('')}</div>` : ''}
      ${pending.length ? `<p class="fin-alert fin-alert-muted" role="status">${pending.map(s => `${finEsc(sourceLabel(s))} ещё не принят`).join('; ')} — часы появятся после приёмки в сверке.</p>` : ''}
      ${source ? `<section class="fin-card fin-fact-card" aria-label="Факт по работам">
          <div class="fin-card-head"><h4 class="fin-card-title">Факт работ · ${finEsc(sourceLabel(source))}${source.zero_confirmed ? ' · без работ' : ''}</h4>
          ${editable && source.kind === 'trip' && (source.suggestion || []).length ? '<button type="button" class="fin-btn fin-btn-secondary fin-btn-sm" data-fact-norms>Разложить по нормам</button>' : ''}</div>
          <p class="fin-card-sub">Строки — работы, столбцы — люди. Итог столбца должен совпасть с присутствием из сверки GPS. Часы вводите как «3:30» или «3,5».</p>
          ${renderPool(source)}
          <p class="fin-cell-sub" data-fact-progress hidden>${progressText()}</p>
          ${draft.works.length ? renderWorks(source, editable) : '<p class="fin-card-sub">Для этого источника работы не выбраны.</p>'}
          ${source.kind === 'depot' && !view.hide_money ? `<label class="fin-field"><span>Причина нулевого факта в депо</span>
            <input type="text" maxlength="500" data-fact-zero-reason value="${finEsc(draft.zeroReason)}"
              placeholder="Обязательно, если часов нет" ${editable ? '' : 'disabled'}></label>` : ''}
          ${editable && draft.works.length ? `<label class="fin-field fin-fact-change" ${reason ? '' : 'hidden'}><span>Причина изменения</span>
            <input type="text" maxlength="500" data-fact-change-reason value="${finEsc(draft.changeReason)}">
            <small>Нужна: приход изменён вручную или часы назначены вне состава работы.</small></label>` : ''}
          <p class="fin-alert fin-alert-error" role="alert" data-fact-error ${errorText ? '' : 'hidden'}>${finEsc(errorText)}</p>
          ${notice ? `<p class="fin-cell-sub" role="status">${finEsc(notice)}</p>` : ''}
          ${renderActionBar(editable)}
        </section>` : `${sources.length ? '' : '<p class="fin-card-sub">У задания нет выездов и оно не в депо — факт появится после приёмки выезда.</p>'}
        ${view.hide_money ? '' : `<section class="fin-card fin-fact-card" aria-label="Закрытие задания">${renderActionBar(false)}</section>`}`}`;
    bind();
  }

  function refreshPool() {
    const source = currentSource();
    const pool = root.querySelector('.fin-fact-pool');
    if (pool && source) pool.outerHTML = renderPool(source);
    const steps = root.querySelector('.fin-fact-steps');
    if (steps) steps.outerHTML = renderSteps(source);
    if (source && draft) {
      const works = sourceWorks(view, source);
      for (const p of draftPeopleTotals(source, draft)) {
        const cell = [...root.querySelectorAll('[data-fact-col]')].find(el => el.dataset.factCol === String(p.profile_id));
        if (cell) cell.innerHTML = `${finEsc(finSpan(p.distributed))}${p.available == null ? '' : `<small class="${Math.abs(p.remainder) < 0.0005 ? 'is-good' : 'is-bad'}">${Math.abs(p.remainder) < 0.0005 ? '= присутствию' : p.remainder > 0 ? 'ещё ' + finEsc(finSpan(p.remainder)) : 'больше на ' + finEsc(finSpan(-p.remainder))}</small>`}`;
      }
      draft.works.forEach((row, i) => {
        const tr = [...root.querySelectorAll('tr[data-fact-work]')].find(el => el.dataset.factWork === String(row.work_id));
        if (!tr) return;
        const sum = rowHours(row), delta = deltaText(sum, works[i]?.norm_hours);
        tr.querySelector('[data-fact-hours-sum]').textContent = finSpan(sum);
        const d = tr.querySelector('[data-fact-delta]');
        if (d) { d.textContent = delta.text; d.classList.toggle('is-bad', delta.tone === 'is-bad'); d.classList.toggle('is-good', delta.tone === 'is-good'); }
      });
      const total = root.querySelector('[data-fact-total]');
      if (total) total.textContent = finSpan(r3(draft.works.reduce((a, row) => a + rowHours(row), 0)));
      const count = root.querySelector('[data-fact-done-count]');
      if (count) count.textContent = `${draft.works.filter(w => w.done).length} из ${draft.works.length}`;
      const why = root.querySelector('.fin-fact-change');
      if (why) why.hidden = !needsReason();
    }
    closeOpen = false;
    const panel = root.querySelector('[data-fact-close-panel]');
    if (panel) { panel.outerHTML = renderActionBar(!!view.editable && !!source && !busy); bindActions(); }
    const success = root.querySelector('.fin-cell-sub[role="status"]:not([data-fact-progress])');
    if (success) success.remove();
  }

  function bind() {
    root.querySelectorAll('.fin-fact-entry').forEach(entry => {
      entry.ontoggle = () => {
        const id = entry.closest('[data-fact-work-mats]')?.dataset.factWorkMats || entry.closest('[data-fact-work]')?.dataset.factWork;
        if (entry.open) expanded.add(id); else expanded.delete(id);
      };
    });
    root.querySelectorAll('[data-fact-source]').forEach(btn => {
      btn.onclick = () => {
        if (busy) return;
        if (dirty && !root.ownerDocument.defaultView.confirm('Несохранённый факт будет потерян. Переключить источник?')) return;
        closeOpen = false; notice = '';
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
        const { factMaterial: material_id, factMaterialWork: work_id } = input.dataset;
        let usage = draft.materials.find(u => String(u.material_id) === material_id && String(u.work_id) === work_id);
        if (!usage) {
          usage = { material_id, work_id, qty: 0 };
          draft.materials.push(usage);
        }
        const value = num(input.value);
        if (usage) usage.qty = Number.isFinite(value) && value > 0 ? r3(value) : 0;
        dirty = true; notice = ''; refreshPool();
      };
    });
    root.querySelectorAll('[data-fact-revenue]').forEach(input => {
      input.oninput = () => {
        const work = draft.works.find(w => String(w.work_id) === input.dataset.factRevenue);
        if (work) work.revenue_override = input.value === '' ? null : num(input.value);
        dirty = true; notice = ''; refreshPool();
      };
    });
    const zero = root.querySelector('[data-fact-zero-reason]');
    const reason = root.querySelector('[data-fact-change-reason]');
    if (reason) reason.oninput = () => { draft.changeReason = reason.value; dirty = true; notice = ''; refreshPool(); };
    if (zero) zero.oninput = () => { draft.zeroReason = zero.value; dirty = true; notice = ''; refreshPool(); };
    root.querySelectorAll('[data-fact-done]').forEach(box => {
      box.onchange = () => {
        const work = draft.works.find(w => String(w.work_id) === box.dataset.factDone);
        if (work) {
          work.done = box.checked;
          const state = box.closest('[data-fact-work]').querySelector('[data-fact-state]');
          if (state) state.textContent = work.done ? 'Завершена' : 'В работе';
          const progress = root.querySelector('[data-fact-progress]');
          if (progress) progress.textContent = progressText();
        }
        dirty = true; notice = ''; refreshPool();
      };
    });
    const norms = root.querySelector('[data-fact-norms]');
    if (norms) norms.onclick = () => { applySuggestion(draft, currentSource()?.suggestion); dirty = true; errorText = ''; notice = 'Часы разложены по нормам — проверьте и сохраните.'; render(); };
    bindActions();
  }

  // Кнопки панели действий: перерисовываются при каждом изменении черновика.
  function bindActions() {
    const save = root.querySelector('[data-fact-save]');
    if (save) save.onclick = async () => {
      const source = currentSource();
      if (busy || !source || !dirty) return;
      const invalid = root.querySelector('input:invalid');
      if (invalid) {
        for (let entry = invalid.closest('details'); entry; entry = entry.parentElement?.closest('details')) entry.open = true;
        invalid.reportValidity();
        return;
      }
      if (source.kind === 'depot' && !draft.works.some(w => Object.values(w.hours).some(h => Number(h) > 0)) && !draft.zeroReason.trim()) {
        errorText = 'Укажите часы в депо или причину нулевого факта.';
        render(); root.querySelector('[data-fact-zero-reason]')?.focus(); return;
      }
      busy = true; errorText = ''; render();
      try {
        const { error } = await db.rpc('fin_work_fact_save', {
          p_operation_id: finOperationId('work-fact'),
          p_task_id: taskId,
          p_trip_id: source.trip_id || null,
          p_revision: view.fact_revision,
          p_zero_reason: source.kind === 'depot' ? draft.zeroReason.trim() || null : null,
          p_works: draft.works.map(w => ({ work_id: w.work_id, done: w.done, hours: w.hours, revenue_override: w.revenue_override, reason: draft.changeReason.trim() || null })),
          p_materials: draft.materials.filter(m => m.qty > 0).map(m => ({ material_id: m.material_id, work_id: m.work_id, qty: m.qty }))
        });
        if (error) throw error;
        notice = 'Факт сохранён';
        expanded.clear();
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
    if (closeForm) {
      const read = wireSettlement(closeForm, view);
      closeForm.onsubmit = event => submitStatus(event, closeForm, 'fin_task_close', 'task-close', 'Задание закрыто',read());
    }
    const reopen = root.querySelector('[data-fact-reopen]');
    if (reopen) reopen.onclick = () => { reopenOpen = true; render(); root.querySelector('[data-fact-reopen-form] input')?.focus(); };
    const reopenCancel = root.querySelector('[data-fact-reopen-cancel]');
    if (reopenCancel) reopenCancel.onclick = () => { reopenOpen = false; render(); };
    const reopenForm = root.querySelector('[data-fact-reopen-form]');
    if (reopenForm) reopenForm.onsubmit = event => submitStatus(event, reopenForm, 'fin_task_reopen', 'task-reopen', 'Задание переоткрыто');
  }

  async function submitStatus(event, form, rpcName, tag, okText, carry) {
    event.preventDefault();
    if (busy || (rpcName === 'fin_task_close' && !canCloseFact(view, dirty))) return;
    const reason = String(form.querySelector('input[name=reason]')?.value || '').trim();
    busy = true; errorText = ''; render();
    try {
      const { error } = await db.rpc(rpcName, { p_operation_id: finOperationId(tag), p_task_id: taskId,
        ...(rpcName === 'fin_task_close' ? { p_revision: view.fact_revision,...(carry&&Object.keys(carry).length?{p_carry:carry}:{}) } : {}), p_reason: reason || null });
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
