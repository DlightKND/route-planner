// Build fingerprint & database schema diagnostics modal.
// Extracted from src/app.js during Phase 5 modularization.

const SCHEMA_MARKS = [
  { sql: 'sql/16', table: 'job_visits', col: 'id', what: 'отметки приезда' },
  { sql: 'sql/17', table: 'job_parts', col: 'id', what: 'запчасти' },
  { sql: 'sql/23', table: 'trips', col: 'fact_km_source', what: 'источник факт-пробега' },
  { sql: 'sql/24', table: 'settings', col: 'track_slack', what: 'пороги проверки трека' },
  { sql: 'migration/multi-engineer', table: 'jobs', col: 'engineer_ids', what: 'несколько инженеров' },
  { sql: 'sql/25', table: 'trip_tracks', col: 'trip_id', what: 'сохранённый разбор трека' },
  { sql: 'sql/26', table: 'job_parts', col: 'approved_at', what: 'подтверждение внесённого' },
  { sql: 'sql/26', table: 'job_change_requests', col: 'id', what: 'предложения правок' },
  { sql: 'sql/27', table: 'trips', col: 'day_plan', what: 'ручная расстановка' },
  { sql: 'sql/27', table: 'settings', col: 'day_start', what: 'начало смены' },
  { sql: '20260911', table: 'vehicle_state', col: 'current_depot_id', what: 'текущее депо машины' },
  { sql: '20260911', table: 'trip_tracking_sessions', col: 'planned_start_at', what: 'ожидание автоматического старта' },
  { sql: '20260911', table: 'vehicle_odometer_log', col: 'value_km', what: 'история ручного одометра' }
];

export function createBuildVersionUI(ctx) {
  const BUILD = ctx.build || { id: 'без штампа', at: null, parts: [], nostamp: true };
  let verSchema = null;

  const $ = ctx.$;
  const esc = ctx.esc;

  async function checkSchema() {
    const db = ctx.db();
    const out = [];
    for (const m of SCHEMA_MARKS) {
      try {
        const { error } = await db.from(m.table).select(m.col).limit(1);
        const code = (error && error.code) || '';
        if (!error) out.push({ ...m, state: 'есть' });
        else if (code === '42501' || /permission|denied/i.test(error.message || '')) out.push({ ...m, state: 'не видно (права)' });
        else out.push({ ...m, state: 'НЕТ', err: (error.message || '').slice(0, 80) });
      } catch (e) {
        console.warn('checkSchema:', m.table, e);
        out.push({ ...m, state: 'не проверено' });
      }
    }
    return out;
  }

  function verText(schema) {
    const lines = ['DLIGHT · сборка ' + BUILD.id + (BUILD.at ? ' от ' + new Date(BUILD.at).toLocaleString('ru') : '')];
    BUILD.parts.forEach(p => lines.push('  ' + p.hash + '  ' + String(p.lines).padStart(5) + '  ' + p.name));
    if (schema) {
      lines.push('база:');
      schema.forEach(m => lines.push('  ' + m.sql + '  ' + m.state + '  ' + m.what));
    }
    return lines.join('\n');
  }

  async function open() {
    $('verOverlay').classList.add('on');
    const box = $('verBody');
    const rows = BUILD.parts.map(p => '<tr><td class="h">' + esc(p.hash) + '</td><td>' + esc(p.name)
      + '</td><td class="n">' + p.lines + '</td></tr>').join('');
    box.innerHTML = '<div class="meta" style="margin-bottom: var(--sp-3)">Отпечаток сборки <b style="color:var(--ink)">' + esc(BUILD.id) + '</b>'
      + (BUILD.at ? ' · ' + esc(new Date(BUILD.at).toLocaleString('ru')) : '') + '</div>'
      + '<table class="vt">' + rows + '</table>'
      + '<div class="meta" style="margin: var(--sp-4) 0 var(--sp-2)">База данных</div>'
      + '<div id="verSchema" class="hint">проверяю…</div>';
    if (!ctx.db()) {
      $('verSchema').textContent = 'нет подключения';
      return;
    }
    verSchema = await checkSchema();
    const bad = verSchema.filter(m => m.state === 'НЕТ');
    $('verSchema').innerHTML = '<table class="vt">' + verSchema.map(m => {
      const c = m.state === 'НЕТ' ? 'var(--red)' : (m.state === 'есть' ? 'var(--green)' : 'var(--ink-faint)');
      return '<tr><td class="h">' + esc(m.sql) + '</td><td>' + esc(m.what) + '</td><td class="n" style="color:' + c + '">' + esc(m.state) + '</td></tr>';
    }).join('') + '</table>'
      + (bad.length ? '<div class="err" style="margin-top: var(--sp-3)">Не применено файлов: ' + bad.length
        + '. Пока они не выполнены, приложение работает не полностью.</div>' : '');
  }

  function renderLine() {
    const el = $('verId');
    if (!el) return;
    el.textContent = BUILD.id + (BUILD.nostamp ? ' (соберите с новым vite.config.js)' : '');
  }

  function bind() {
    renderLine();
    if ($('verBtn')) $('verBtn').onclick = open;
    if ($('verClose')) $('verClose').onclick = () => $('verOverlay').classList.remove('on');
    if ($('verCopy')) {
      $('verCopy').onclick = async () => {
        try {
          await navigator.clipboard.writeText(verText(verSchema));
          ctx.showToast('Скопировано');
        } catch (e) {
          console.warn('verCopy clipboard:', e);
          ctx.notify('Скопировать не вышло — выдели текст руками', 'warn');
        }
      };
    }
  }

  return { bind, open, renderLine };
}
