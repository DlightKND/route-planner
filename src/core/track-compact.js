// Сжатие сохраняемого разбора трека.
//
// Приёмник пишет точку раз в три секунды, и разбор пятидневного выезда —
// это ~15 000 отрезков «трек» и столько же интервалов движения. Такой
// снимок весил мегабайты, и сервер не успевал проверить его за отведённые
// 8 секунд («canceling statement due to statement timeout»).
//
// Сжимаем без потери смысла:
//   • соседние GPS-отрезки (kind 'track') склеиваются в один, пока он не
//     длиннее 5 минут и 3 км: километры и время складываются, форма линии
//     сохраняется в line. Отрезки «по дорогам» и «по прямой» не трогаем —
//     на них держатся проверки и подписи;
//   • соседние интервалы движения одного источника объединяются: сумма
//     минут и покрытое время те же.

const MERGE_MS = 5 * 60000, MERGE_KM = 3;

const pt = p => (p && Number.isFinite(+p.lat) && Number.isFinite(+p.lng)) ? [+p.lng, +p.lat] : null;

export function compactTrackSegments(segments = [], { maxMs = MERGE_MS, maxKm = MERGE_KM } = {}) {
  const out = [];
  let run = null;
  const close = () => {
    if (!run) return;
    if (run.parts === 1) out.push(run.first);
    else out.push({ ...run.first, km: run.km, ms: run.ms, minutes: Math.round(run.ms / 60000),
      toTs: run.toTs, toPt: run.toPt, why: null, line: run.line.length >= 2 ? run.line : null });
    run = null;
  };
  for (const s of segments || []) {
    const ms = Number.isFinite(+s.ms) ? +s.ms : null, km = +s.km || 0;
    const joinable = s.kind === 'track' && ms != null && s.fromTs && s.toTs;
    if (joinable && run && run.toTs === s.fromTs && run.ms + ms <= maxMs && run.km + km <= maxKm) {
      run.km += km; run.ms += ms; run.parts++; run.toTs = s.toTs; run.toPt = s.toPt;
      const coords = Array.isArray(s.line) && s.line.length >= 2 ? s.line.slice(1) : [pt(s.toPt)].filter(Boolean);
      run.line.push(...coords);
      continue;
    }
    close();
    if (!joinable) { out.push(s); continue; }
    const line = Array.isArray(s.line) && s.line.length >= 2 ? [...s.line] : [pt(s.fromPt), pt(s.toPt)].filter(Boolean);
    run = { first: s, km, ms, parts: 1, toTs: s.toTs, toPt: s.toPt, line };
  }
  close();
  return out;
}

export function compactIntervals(intervals = []) {
  const out = [];
  for (const m of intervals || []) {
    const last = out.at(-1);
    if (last && last.to === m.from && (last.source || null) === (m.source || null)) {
      last.to = m.to;
      if (Number.isFinite(+last.minutes) && Number.isFinite(+m.minutes)) last.minutes = Math.round((+last.minutes + +m.minutes) * 1000) / 1000;
      continue;
    }
    out.push({ ...m });
  }
  return out;
}
