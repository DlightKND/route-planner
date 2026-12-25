// Рабочий календарь графика: дни в UTC-полуночах и рабочее окно человека на дату.
// Чистые функции, без DOM, базы и сети. Раскладку по часам ведёт сервер
// (planner_project); здесь — только то, по чему клиент проверяет и рисует день.
//
// ВРЕМЯ ЗДЕСЬ — ЧАСЫ СУТОК: start=7 означает 07:00. Индивидуальное окно дня —
// строка staff_day (`staffDay['<человек>|<дата>']`), без неё — окно компании.

export const SCHEDULE_DEFAULTS = { dayStart: 7, dayEnd: 16, toleranceH: 0, weekend: [0, 6], staffDay: {} };

// ---- Даты -------------------------------------------------------------
// Календарь считается в UTC-полуночах: без часовых поясов.
export function dayMs(iso) {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3]);
}
export function dayIso(ms) {
  const d = new Date(ms);
  const p = n => (n < 10 ? '0' : '') + n;
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
}
export function isWorkday(ms, weekend) {
  const w = weekend || SCHEDULE_DEFAULTS.weekend;
  return w.indexOf(new Date(ms).getUTCDay()) < 0;
}

// Рабочее окно человека на дату: start–end и потолок с допуском, или null, если день закрыт.
export function dayWindow(engineer, iso, settings) {
  const s=Object.assign({},SCHEDULE_DEFAULTS,settings||{});
  const o=(s.staffDay||{})[(engineer||' free')+'|'+iso]||{};
  // Явное индивидуальное окно открывает и субботу/воскресенье. Это не
  // превращает выходные в обычные рабочие дни: без staff_day они по-прежнему
  // закрыты, но диспетчер может осознанно занять конкретную дату.
  const explicit=o.start_h!=null||o.end_h!=null;
  if(!explicit&&!isWorkday(dayMs(iso),s.weekend)) return null;
  const start=o.start_h==null?+s.dayStart:+o.start_h;
  const end=o.end_h==null?+s.dayEnd:+o.end_h;
  const tol=o.tol_h==null?+s.toleranceH:+o.tol_h;
  if(!(end>start)) return null;
  return {start,end,tol,ceiling:Math.min(24,end+Math.max(0,tol)),proposedEnd:o.proposed_end_h==null||o.proposed_absence?null:+o.proposed_end_h};
}
