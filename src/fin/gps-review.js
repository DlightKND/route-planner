import {segmentKey} from '../core/gps-edit.js';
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
  return (Number(hours) || 0).toLocaleString('ru-RU', { maximumFractionDigits: 3 }) + ' ч';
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

// The RPC accepts a map of accepted minutes keyed by the original evidence.
function recoveryValues(parts, choice) {
  const values = [];
  for (const [index, part] of parts.entries()) {
    const selected = choice.intervals?.[index];
    if (!selected?.recovery) return null;
    const value = selected.recovery === 'full' ? Number(part.minutes)
      : selected.recovery === 'reject' ? 0 : num(selected.partial);
    if (value == null || value < 0 || value > Number(part.minutes)) return null;
    values.push([part.key, round3(value)]);
  }
  return Object.fromEntries(values);
}

// Принятые минуты при выбранном решении по достройке.
export function acceptedMinutes(row, choice = {}) {
  const { gps, recovery, parts } = stayParts(row);
  if (choice.decision === 'ignore') return round3(gps);
  if (!parts.length) return round3(num(row?.minutes) ?? gps);
  if (parts.length > 1) {
    const values = recoveryValues(parts, choice);
    return values ? round3(gps + Object.values(values).reduce((a, b) => a + b, 0)) : null;
  }
  const mode = choice.recovery;
  if (mode === 'full') return round3(gps + recovery);
  if (mode === 'partial') {
    const value = num(choice.partial);
    return value == null || value < 0 || value > recovery ? null : round3(gps + value);
  }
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
  if (row?.recovery_parts?.length > 1) {
    choice.intervals = row.recovery_parts.map(p => {
      const minutes = num(p.accepted);
      const recovery = minutes == null ? null : minutes === 0 ? 'reject' : minutes === Number(p.minutes) ? 'full' : 'partial';
      return { recovery, partial: minutes };
    });
  }
  if (decided === 'split' || rows.length > 1) {
    choice.decision = 'split';
    for (const r of rows) choice.split[r.task_id] = round3(r.hours);
  } else if (rows.length === 1) {
    choice.task = rows[0].task_id;
  } else if (row?.automatic && decided === 'ignore') {
    choice.task = '';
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
  if (parts.length > 1 && !recoveryValues(parts, choice)) return 'Проверьте решение и минуты по каждому участку достройки.';
  if (parts.length === 1 && !choice.recovery) return 'Выберите решение по достройке.';
  if (parts.length === 1 && choice.recovery === 'partial') {
    const max = stayParts(row).recovery;
    if (acceptedMinutes(row, choice) == null) return `Принятая часть достройки — от 0 до ${max} мин.`;
  }
  const minutes = acceptedMinutes(row, choice);
  if (choice.decision === 'split') {
    if (Object.values(choice.split || {}).some(h => !Number.isFinite(h) || h < 0)) return 'Проверьте минуты по заданиям.';
    const entries = Object.entries(choice.split || {}).filter(([, h]) => Number(h) > 0);
    if (!entries.length) return 'Распределите часы по заданиям.';
    const sum = round3(entries.reduce((s, [, h]) => s + Number(h), 0));
    const need = round3((minutes || 0) / 60);
    if (Math.abs(sum - need) > 0.0005) return `Распределено ${hoursText(sum)} из ${hoursText(need)}. Разница ${round3(Math.abs(sum*60-minutes))} мин.`;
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
    : row.recovery_parts.length > 1 ? { mode: 'partial', parts: recoveryValues(row.recovery_parts, choice) }
    : choice.recovery === 'partial' ? { mode: 'partial', minutes: round3(choice.partial) } : { mode: choice.recovery };
  return { p_stay_id: row.id, p_decision: decision, p_task_hours: taskHours, p_recovery: recovery, p_crew: crew && crew.length ? crew : null };
}

// A road editor operates on one source segment. Preserve its exact timestamps
// and original array index. Only adjacent, measured GPS samples may be grouped.
export function buildReviewFeed({trip,track,stays=[],name=s=>s.id}){
 const segments=track?.data?.segments||track?.segments||[];
 const ordered=stays.slice().sort((a,b)=>Date.parse(a.stay_from)-Date.parse(b.stay_from));
 const items=[],windows=[];
 const start=Date.parse(trip?.started_at);
 const end=Date.parse(trip?.finished_at||segments.at(-1)?.toTs);
 let prevName='Старт',prevTo=start;
 const section=(until,label)=>{
  if(prevTo<until)windows.push({start:prevTo,end:until,title:prevName+' → '+label});
 };
 for(const [index,stay] of ordered.entries()){
  const label=name(stay,index);
  const a=Date.parse(stay.stay_from),b=Date.parse(stay.stay_to);
  section(a,label);
  items.push({kind:'stay',id:stay.id,stay,title:label,index,start:a,end:b});
  prevName=label;prevTo=Math.max(prevTo||0,b);
 }
 if(ordered.length||segments.length)section(end,'Финиш');
 function road(a,b,title,id,source){
  return {kind:'road',source,id,title,start:a,end:b,from:new Date(a).toISOString(),to:new Date(b).toISOString(),
   km:0,lineKm:0,measured:false,gap:false,legs:[]};
 }
 segments.forEach((s,index)=>{
  const a=Date.parse(s.fromTs||s.from),b=Date.parse(s.toTs||s.to);
  if(!Number.isFinite(a)||!Number.isFinite(b)||b<a||!['track','road','line'].includes(s.kind))return;
  let best=null,overlap=0;
  for(const w of windows){
   const dt=Math.min(w.end,b)-Math.max(w.start,a);
   if(dt>overlap||(!best&&a===b&&w.start<=a&&w.end>=b)){overlap=dt;best=w;}
  }
  if(!best&&s.kind==='track')return; // GPS jitter inside a visit.
  const row=road(a,b,best?.title||'Участок внутри стоянки','road-'+segmentKey(s)+'-'+index,s.kind);
  if(s.kind!=='track'){
   row.legs.push(index);
   if(!best||overlap<b-a)row.conflict=true;
  }
  if(s.kind==='line'){row.lineKm=Number(s.km)||0;row.gap=true;}
  else if(s.gps_mode==='defer')row.gap=true;
  else{row.km=Number(s.km)||0;row.measured=true;}
  items.push(row);
 });
 // Measure uncovered time against the union of actual samples, routes and
 // stays. A short silence can be GPS jitter. Longer holes are never driving.
 const feed=[];
 let cursor=start;
 const missing=until=>{
  if(until-cursor<=5*60000||!Number.isFinite(until-cursor))return;
  const title=windows.find(w=>w.start<=cursor&&w.end>=until)?.title||'Нет данных';
  feed.push({...road(cursor,until,title,'gap-'+cursor+'-'+until,'unknown'),gap:true});
 };
 for(const item of items.sort((a,b)=>a.start-b.start)){
  missing(item.start);
  const last=feed.at(-1);
  if(item.source==='track'&&last?.source==='track'&&last.end<=item.start){
   last.end=item.end;last.to=item.to;last.km+=item.km;
  }else feed.push(item);
  cursor=Math.max(cursor||0,item.end);
 }
 if(items.length||segments.length)missing(end);
 for(const row of feed)if(row.kind==='road')row.km=Math.round(row.km*100)/100;
 return feed;
}

export function unmeasuredRoads(items){
 return items.filter(i=>i.kind==='road'&&(!i.measured||i.gap)).length;
}

// Разметка панели решения по стоянке.
export function decisionHTML(row, choice, { tasks = [], error = '', saving = false, blocked = false } = {}) {
  const { gps, recovery, parts } = stayParts(row);
  const total = gps + recovery;
  const gpsPct = total > 0 ? Math.round((gps / total) * 100) : 100;
  const minutes = acceptedMinutes(row, choice);
  const reasons = {gps_idle:'Остановка по сигналу GPS вне объекта',stationary:'Машина у объекта по обе стороны разрыва',
    parked:'Между точками до и после потери GPS меньше 30 м. Обе в зоне одной заявки.',
    departure:'Вычтено время дороги после остановки',arrival:'Вычтено время дороги до остановки',route:'Расчёт по направлению и времени дороги в обе стороны'};
  const recoveryChoice = parts.length ? `
    <div class="fin-stay-recovery">
      <p class="fin-stay-parts"><span>По GPS · ${esc(durationText(gps))}</span><span class="is-recovery">Достройка · ${esc(durationText(recovery))}</span></p>
      ${parts.map((part, index) => {
        const selected = parts.length > 1 ? choice.intervals?.[index] || {} : choice;
        const label = parts.length > 1 ? `Участок ${index + 1} · ${durationText(part.minutes)}` : 'Решение по достройке';
        return `<div class="fin-recovery-interval" data-fin-interval="${index}">
          ${parts.length > 1 ? `<b>${esc(label)}</b>` : ''}
          ${reasons[part.basis] ? `<small>${esc(reasons[part.basis])}</small>` : ''}
          <div class="seg fin-stay-recovery-choice" role="group" aria-label="${esc(label)}">
            ${[['full', 'Целиком'], ['partial', 'Частично'], ['reject', 'Отклонить']].map(([key, text]) =>
              `<button type="button" class="btn ghost sm" data-fin-recovery="${key}" aria-pressed="${selected.recovery === key}">${text}</button>`).join('')}
          </div>
          ${selected.recovery === 'partial' ? `<label class="fin-stay-partial">Принять из достройки, мин <input type="number" min="0" max="${esc(part.minutes)}" step="0.001" inputmode="decimal" data-fin-partial value="${esc(selected.partial ?? '')}"></label>` : ''}
        </div>`;
      }).join('')}
    </div>` : '';
  const split = choice.decision === 'split';
  const taskSelect = `<label class="fin-stay-task">Задание
      <select data-fin-task>
        <option value="" ${!split && !choice.task ? 'selected' : ''}>Выберите задание</option>
        ${tasks.map(t => `<option value="${esc(t.task_id)}" ${!split && choice.task === t.task_id ? 'selected' : ''}>№${esc(t.number)} · ${esc(t.title || 'Задание')}</option>`).join('')}
        ${tasks.length > 1 ? `<option value="__split" ${split ? 'selected' : ''}>Несколько заданий…</option>` : ''}
      </select></label>`;
  const splitRows = split ? `<div class="fin-stay-split">${tasks.map(t => `<label><span>№${esc(t.number)} · ${esc(t.title || 'Задание')} · мин</span><input type="number" min="0" step="0.001" inputmode="decimal" data-fin-split="${esc(t.task_id)}" value="${choice.split?.[t.task_id] == null ? '' : esc(round3(choice.split[t.task_id] * 60))}" aria-label="Минуты по заданию №${esc(t.number)}"></label>`).join('')}
      <p class="fin-stay-hint" data-fin-minute-total>Время стоянки: ${minutes == null ? '—' : esc(round3(minutes)) + ' мин'}</p></div>` : '';
  return `
    <div class="fin-stay-bar" aria-hidden="true"><span class="is-recovery" style="width:${100 - gpsPct}%"></span><span class="is-gps" style="width:${gpsPct}%"></span></div>
    ${recoveryChoice}
    ${taskSelect}${splitRows}
    <p class="fin-stay-hint" data-fin-accepted aria-live="polite"${minutes == null ? ' hidden' : ''}>${minutes == null ? '' : choice.decision==='ignore'?'Не учитывается':'В учёт: '+esc(durationText(minutes))}</p>
    ${error ? `<p class="fin-stay-hint is-error" role="alert">${esc(error)}</p>` : ''}
    <div class="settlement-issue-actions">
      <button type="button" class="btn" data-fin-save ${saving || blocked ? 'disabled' : ''}>${saving ? 'Сохраняем…' : 'Сохранить решение'}</button>
      <button type="button" class="btn ghost" data-fin-ignore ${saving || blocked ? 'disabled' : ''}>Не учитывать</button>
      ${row.automatic || ['approved','rejected'].includes(row.status) ? `<button type="button" class="btn ghost" data-fin-reset-default>${row.automatic ? 'Вернуть авторасчёт' : 'Отменить изменения'}</button>` : ''}
      <details class="journal-actions fin-stay-menu"><summary>Действия со стоянкой</summary><div class="fin-stay-menu-list">
        <button type="button" class="btn ghost sm" data-settlement-dissect-stop="${esc(row.id)}">Изменить границы и время</button>
        <button type="button" class="btn ghost sm" data-settlement-route-stop="${esc(row.id)}">Показать на маршруте</button>
      </div></details>
    </div>`;
}
