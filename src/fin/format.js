const NBSP = '\u00a0';

const moneyTableFmt = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const intFmt = new Intl.NumberFormat('ru-RU', {
  maximumFractionDigits: 0
});

export function finEsc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

function toFinite(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function finMoneyTable(value, currency = 'грн') {
  const n = toFinite(value);
  if (n === null) return '—';
  const normalized = Math.abs(n) < 0.005 ? 0 : n;
  return moneyTableFmt.format(normalized) + (currency ? NBSP + currency : '');
}

export function finMoneySummary(value, currency = 'грн') {
  const n = toFinite(value);
  if (n === null) return '—';
  const rounded = Math.round(n);
  return intFmt.format(Object.is(rounded, -0) ? 0 : rounded) + (currency ? NBSP + currency : '');
}

export function finDecimal(value, maxDecimals = 3) {
  const n = toFinite(value);
  if (n === null) return '—';
  const fmt = new Intl.NumberFormat('ru-RU', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals
  });
  return fmt.format(Math.abs(n) < 1e-9 ? 0 : n);
}

export function finKm(value) {
  const n = toFinite(value);
  if (n === null) return '—';
  return finDecimal(n, 2) + NBSP + 'км';
}

export function finHours(value, unit = 'ч') {
  const n = toFinite(value);
  if (n === null) return '—';
  return finDecimal(n, 3) + (unit ? NBSP + unit : '');
}

export function finInt(value, unit = '') {
  const n = toFinite(value);
  if (n === null) return '—';
  return intFmt.format(Math.round(n)) + (unit ? NBSP + unit : '');
}

export function finPercent(value) {
  const n = toFinite(value);
  if (n === null) return '—';
  return finDecimal(n, 2) + NBSP + '%';
}

export function finDate(value) {
  if (!value) return '—';
  const text = String(value).trim();
  const isoDate = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDate) return `${isoDate[3]}.${isoDate[2]}.${isoDate[1]}`;
  const dt = new Date(text);
  if (Number.isNaN(dt.getTime())) return text;
  return dt.toLocaleDateString('ru-RU', {
    timeZone: 'Europe/Kyiv',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  });
}

// Окно круга: «05.10 07:00 → 13:05» (дата во второй части — только если другой день).
export function finWindow(from, to) {
  const parse = v => String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  const a = parse(from), b = parse(to);
  if (!a && !b) return '—';
  const left = a ? `${a[3]}.${a[2]} ${a[4]}:${a[5]}` : '—';
  const right = b ? (a && a[1] === b[1] && a[2] === b[2] && a[3] === b[3] ? `${b[4]}:${b[5]}` : `${b[3]}.${b[2]} ${b[4]}:${b[5]}`) : '—';
  return `${left} → ${right}`;
}
