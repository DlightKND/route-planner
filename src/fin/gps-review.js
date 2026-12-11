// Сверка GPS-записи (этап 6): решение по стоянке — задание, достройка, состав.
// Чистые функции: лента «стоянки и дорога», расчёт присутствия, разметка решения.

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const round3 = v => Math.round((Number(v) || 0) * 1000) / 1000;
const num = v => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

export function durationText(minutes) {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  const h = Math.floor(total / 60), m = total % 60;
  if (h && m) return `${h} ч ${m} мин`;
  if (h) return `${h} ч`;
  return `${m} мин`;
}

export function hoursText(hours) {
  return (Number(hours) || 0).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ч';
}

export function kmValue(v) {
  return (Number(v) || 0).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' км';
}

// Части стоянки: GPS и достройка (в минутах).
export function stayParts(row) {
  const parts = Array.isArray(row?.recovery_parts) ? row.recovery_parts : [];
  const recovery = parts.reduce((sum, p) => sum + (Number(p.minutes) || 0), 0);
  const gps = num(row?.gps_minutes);
  return { gps: gps ?? num(row?.minutes) ?? 0, recovery: round3(recovery), parts, hasEvidence: gps != null };
}

// Принятые минуты при выбранном решении по достройке.
export function acceptedMinutes(row, choice = {}) {
  const { gps, recovery, parts } = stayParts(row);
  if (choice.decision === 'ignore') return round3(gps);
  if (!parts.length) return round3(num(row?.minutes) ?? gps);
  const mode = choice.recovery;
  if (mode === 'full') return round3(gps + recovery);
  if (mode === 'partial') return round3(gps + Math.min(recovery, Math.max(0, Number(choice.partial) || 0)));
  if (mode === 'reject') return round3(gps);
  return null;
}

// Черновик решения по стоянке из сохранённого состояния.
export function initialChoice(row, tasks = []) {
  const rows = row?.split?.rows || [];
  const decided = row?.decision || null;
  const choice = { decision: decided || null, recovery: null, partial: null, task: '', split: {} };
  if (row?.recovery && row.recovery !== 'none') choice.recovery = row.recovery;
  if (choice.recovery === 'partial') {
    const accepted = (row.recovery_parts || []).reduce((sum, p) => sum + (Number(p.accepted) || 0), 0);
    choice.partial = round3(accepted);
  }
  if (decided === 'split' || rows.length > 1) {
    choice.decision = 'split';
    for (const r of rows) choice.split[r.task_id] = round3(r.hours);
  } else if (rows.length === 1) {
    choice.task = rows[0].task_id;
  } else if (tasks.length === 1) {
    choice.task = tasks[0].task_id;
  } else if (row?.job_id) {
    const sameJob = tasks.filter(t => t.job_id === row.job_id);
    if (sameJob.length === 1) choice.task = sameJob[0].task_id;
  }
  return choice;
}

// Что мешает сохранить решение (null — можно сохранять).
export function choiceError(row, choice, tasks = []) {
  if (choice.decision === 'ignore') return null;
  const { parts } = stayParts(row);
  if (parts.length && !choice.recovery) return 'Выберите решение по достройке.';
  if (choice.recovery === 'partial') {
    const max = stayParts(row).recovery;
    const v = Number(choice.partial);
    if (!Number.isFinite(v) || v < 0 || v > max + 0.001) return `Принятая часть достройки — от 0 до ${Math.round(max)} мин.`;
  }
  const minutes = acceptedMinutes(row, choice);
  if (choice.decision === 'split') {
    const entries = Object.entries(choice.split || {}).filter(([, h]) => Number(h) > 0);
    if (!entries.length) return 'Распределите часы по заданиям.';
    const sum = round3(entries.reduce((s, [, h]) => s + Number(h), 0));
    const need = round3((minutes || 0) / 60);
    if (Math.abs(sum - need) > 0.001) return `Распределено ${hoursText(sum)} из ${hoursText(need)}.`;
    return null;
  }
  if (!choice.task) return tasks.length ? 'Выберите задание.' : 'В выезде нет заданий — сначала добавьте задание в план выезда.';
  return null;
}

// Аргументы fin_stay_decide.
export function decidePayload(row, choice, crew = null) {
  const decision = choice.decision === 'ignore' ? 'ignore' : choice.decision === 'split' ? 'split' : 'task';
  const taskHours = decision === 'ignore' ? []
    : decision === 'split'
      ? Object.entries(choice.split || {}).filter(([, h]) => Number(h) > 0).map(([task_id, h]) => ({ task_id, hours: round3(h) }))
      : [{ task_id: choice.task }];
  const recovery = decision === 'ignore' || !stayParts(row).parts.length ? null
    : choice.recovery === 'partial' ? { mode: 'partial', minutes: round3(choice.partial) } : { mode: choice.recovery };
  return { p_stay_id: row.id, p_decision: decision, p_task_hours: taskHours, p_recovery: recovery, p_crew: crew && crew.length ? crew : null };
}

function segmentsOf(track) {
  const raw = track?.data?.segments || track?.segments || [];
  return raw.map(s => ({ from: Date.parse(s.fromTs || s.from), to: Date.parse(s.toTs || s.to), km: Number(s.km) || 0, kind: s.kind }))
    .filter(s => Number.isFinite(s.from) && Number.isFinite(s.to));
}

function kmBetween(segments, from, to) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return { km: 0, measured: false };
  let km = 0, measured = false, gap = false;
  for (const s of segments) {
    const mid = (s.from + s.to) / 2;
    if (mid < from || mid > to) continue;
    if (s.kind === 'gap') { gap = true; continue; }
    km += s.km; measured = true;
  }
  return { km: Math.round(km * 100) / 100, measured, gap };
}

// Лента в порядке времени: дорога → стоянка → дорога → …
export function buildReviewFeed({ trip, track, stays = [], name = s => s.id }) {
  const segments = segmentsOf(track);
  const ordered = [...stays].sort((a, b) => Date.parse(a.stay_from) - Date.parse(b.stay_from));
  const items = [];
  let prevName = 'Старт', prevTo = Date.parse(trip?.started_at);
  ordered.forEach((stay, index) => {
    const from = Date.parse(stay.stay_from);
    const label = name(stay, index);
    if (Number.isFinite(prevTo) && Number.isFinite(from) && from > prevTo) {
      const road = kmBetween(segments, prevTo, from);
      items.push({ kind: 'road', id: 'road-' + index, from: new Date(prevTo).toISOString(), to: stay.stay_from, title: `${prevName} → ${label}`, ...road });
    }
    items.push({ kind: 'stay', id: stay.id, stay, title: label, index });
    prevName = label; prevTo = Date.parse(stay.stay_to);
  });
  const end = Date.parse(trip?.finished_at);
  if (ordered.length && Number.isFinite(prevTo) && Number.isFinite(end) && end > prevTo) {
    const road = kmBetween(segments, prevTo, end);
    items.push({ kind: 'road', id: 'road-end', from: new Date(prevTo).toISOString(), to: trip.finished_at, title: `${prevName} → Финиш`, ...road });
  }
  return items;
}

export function unmeasuredRoads(items) {
  return items.filter(i => i.kind === 'road' && !i.measured).length;
}

// Разметка панели решения по стоянке.
export function decisionHTML(row, choice, { tasks = [], error = '', saving = false } = {}) {
  const { gps, recovery, parts } = stayParts(row);
  const total = gps + recovery;
  const gpsPct = total > 0 ? Math.round((gps / total) * 100) : 100;
  const minutes = acceptedMinutes(row, choice);
  const recoveryChoice = parts.length ? `
    <div class="fin-stay-recovery">
      <p class="fin-stay-parts"><span>По GPS · ${esc(durationText(gps))}</span><span class="is-recovery">Достройка · ${esc(durationText(recovery))}</span></p>
      <div class="seg fin-stay-recovery-choice" role="group" aria-label="Решение по достройке">
        ${[['full', 'Целиком'], ['partial', 'Частично'], ['reject', 'Отклонить']].map(([key, label]) =>
          `<button type="button" class="btn ghost sm" data-fin-recovery="${key}" aria-pressed="${choice.recovery === key}">${label}</button>`).join('')}
      </div>
      ${choice.recovery === 'partial' ? `<label class="fin-stay-partial">Принять из достройки, мин <input type="number" min="0" max="${Math.round(recovery)}" step="1" inputmode="numeric" data-fin-partial value="${esc(choice.partial ?? '')}"></label>` : ''}
    </div>` : '';
  const split = choice.decision === 'split';
  const taskSelect = `<label class="fin-stay-task">Задание
      <select data-fin-task>
        <option value="" ${!split && !choice.task ? 'selected' : ''}>Выберите задание</option>
        ${tasks.map(t => `<option value="${esc(t.task_id)}" ${!split && choice.task === t.task_id ? 'selected' : ''}>№${esc(t.number)} · ${esc(t.title || 'Задание')}</option>`).join('')}
        ${tasks.length > 1 ? `<option value="__split" ${split ? 'selected' : ''}>Несколько заданий…</option>` : ''}
      </select></label>`;
  const splitRows = split ? `<div class="fin-stay-split">${tasks.map(t => `<label><span>№${esc(t.number)} · ${esc(t.title || 'Задание')}</span><input type="number" min="0" step="0.25" inputmode="decimal" data-fin-split="${esc(t.task_id)}" value="${esc(choice.split?.[t.task_id] ?? '')}" aria-label="Часы по заданию №${esc(t.number)}"></label>`).join('')}
      <p class="fin-stay-hint">Время стоянки: ${minutes == null ? '—' : esc(hoursText(minutes / 60))}</p></div>` : '';
  return `
    <div class="fin-stay-bar" aria-hidden="true"><span class="is-recovery" style="width:${100 - gpsPct}%"></span><span class="is-gps" style="width:${gpsPct}%"></span></div>
    ${recoveryChoice}
    ${taskSelect}${splitRows}
    ${minutes != null ? `<p class="fin-stay-hint">В учёт: ${esc(durationText(minutes))}</p>` : ''}
    ${error ? `<p class="fin-stay-hint is-error" role="alert">${esc(error)}</p>` : ''}
    <div class="settlement-issue-actions">
      <button type="button" class="btn" data-fin-save ${saving ? 'disabled' : ''}>${saving ? 'Сохраняем…' : 'Сохранить решение'}</button>
      <button type="button" class="btn ghost" data-fin-ignore ${saving ? 'disabled' : ''}>Не учитывать</button>
      <details class="journal-actions fin-stay-menu"><summary>Действия со стоянкой</summary><div class="fin-stay-menu-list">
        <button type="button" class="btn ghost sm" data-settlement-dissect-stop="${esc(row.id)}">Изменить границы и время</button>
        <button type="button" class="btn ghost sm" data-settlement-route-stop="${esc(row.id)}">Показать на маршруте</button>
      </div></details>
    </div>`;
}
