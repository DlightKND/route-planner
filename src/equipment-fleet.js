// Парк техники (19.12.2026): вся техника всех клиентов одним списком.
//
// Отвечает на вопросы «что где стоит» и «кому пора на ТО». Техника стоит на
// объекте (public.clients), объект принадлежит клиенту (public.customers).
// Здесь же видны пробелы в данных: техника без модели из каталога (для неё
// не посчитать ТО) и без серийного номера.
import { serviceLabel } from './customer-page.js';
import { metaDate } from './workflow-meta.js';

export const FLEET_QUICK = [
  ['due', 'Пора на ТО'],
  ['overdue', 'Просрочено'],
  ['nomodel', 'Нет модели в каталоге'],
  ['noserial', 'Без серийного №']
];

const low = v => String(v || '').toLowerCase();

// Строки парка: только живая техника на живых объектах (депо не в счёт).
export function fleetRows({ points = [], equipment = [], customers = [], forecast = () => null, warrantyUntil = () => null, openJob = () => null }) {
  const byPoint = new Map(points.filter(p => !p.is_base && !p.deleted_at).map(p => [p.id, p]));
  const byCustomer = new Map(customers.map(c => [c.id, c]));
  return equipment.filter(e => !e.deleted_at && byPoint.has(e.client_id)).map(e => {
    const p = byPoint.get(e.client_id), c = p.customer_id ? byCustomer.get(p.customer_id) : null;
    const f = forecast(e), l = serviceLabel(f);
    return {
      ...e, pointId: p.id, point: p.name || '—', customerId: c?.id || null, customer: c?.name || '',
      hasPlan: !!f, next: f?.dueDate || null, nextDays: f ? f.days : null, nextText: l.text, nextState: l.state,
      warranty: warrantyUntil(e), job: openJob(e) || null,
      due: l.state === 'overdue' || l.state === 'soon', noModel: !e.model_id, noSerial: !String(e.serial || '').trim()
    };
  }).sort((a, b) => (a.nextDays ?? 1e9) - (b.nextDays ?? 1e9) || low(a.customer).localeCompare(low(b.customer), 'ru') || low(a.model).localeCompare(low(b.model), 'ru'));
}

export function fleetCounts(rows) {
  return {
    due: rows.filter(r => r.due).length, overdue: rows.filter(r => r.nextState === 'overdue').length,
    nomodel: rows.filter(r => r.noModel).length, noserial: rows.filter(r => r.noSerial).length
  };
}

export function fleetFilter(rows, { quick = '', q = '' } = {}) {
  const s = low(q).trim();
  return rows.filter(r => {
    if (quick === 'due' && !r.due) return false;
    if (quick === 'overdue' && r.nextState !== 'overdue') return false;
    if (quick === 'nomodel' && !r.noModel) return false;
    if (quick === 'noserial' && !r.noSerial) return false;
    return !s || [r.model, r.serial, r.kind, r.point, r.customer].some(v => low(v).includes(s));
  });
}

// Один модуль — два места: «Клиенты → Парк техники» (весь парк, фильтры
// и пробелы в данных) и «Диспетчер → Пора на ТО» (только то, чему пора,
// с главным действием — заявкой на ТО).
const QUEUE_QUICK = [['all', 'Все'], ['overdue', 'Просрочено'], ['soon', '30 дней']];

export function createEquipmentFleet(ctx, opts = {}) {
  const { esc, $ } = ctx;
  const ids = { list: 'fleetList', search: 'fleetSearch', quick: 'fleetQuick', ...opts };
  const queue = !!opts.queue;
  let quick = queue ? 'all' : '';
  const rows = () => fleetRows({
    points: ctx.points() || [], equipment: Object.values(ctx.eqByPoint() || {}).flat(), customers: ctx.customers() || [],
    forecast: ctx.forecast, warrantyUntil: ctx.warrantyUntil, openJob: ctx.openJob
  });
  const dueRows = () => rows().filter(r => r.due);

  // Фильтр из другого места (очередь «Пора на ТО» → весь парк).
  function setQuick(k) { quick = (queue ? QUEUE_QUICK : FLEET_QUICK).some(([key]) => key === k) ? k : (queue ? 'all' : ''); }

  function paintChips(all) {
    const chips = $(ids.quick); if (!chips) return;
    if (queue) {
      const n = { all: all.length, overdue: all.filter(r => r.nextState === 'overdue').length, soon: all.filter(r => r.nextState === 'soon').length };
      chips.innerHTML = QUEUE_QUICK.map(([k, l]) => `<button type="button" class="btn chip" data-fleet-quick="${k}" aria-pressed="${quick === k}">${l} · ${n[k]}</button>`).join('');
    } else {
      const counts = fleetCounts(all);
      chips.innerHTML = FLEET_QUICK.map(([k, l]) => `<button type="button" class="btn chip" data-fleet-quick="${k}" aria-pressed="${quick === k}"${(k === 'nomodel' || k === 'noserial') && counts[k] ? ' data-tone="warn"' : ''}>${l} · ${counts[k]}</button>`).join('');
    }
    chips.querySelectorAll('[data-fleet-quick]').forEach(b => b.onclick = () => { const k = b.dataset.fleetQuick; quick = queue ? k : (quick === k ? '' : k); render(); });
  }

  async function render() {
    const box = $(ids.list); if (!box) return;
    try { await ctx.ensureCustomers(); } catch (e) { ctx.listLoadError(box, e, render); return; }
    const all = queue ? dueRows() : rows();
    paintChips(all);
    const shown = queue ? all.filter(r => quick === 'all' || r.nextState === quick) : fleetFilter(all, { quick, q: $(ids.search)?.value || '' });
    const write = ctx.canWrite();
    const find = id => all.find(x => x.id === id);
    const equipmentCell = r => `<button type="button" class="catalog-record-link" data-fl-open="${esc(r.id)}">${esc(r.model || 'Техника')}</button>`
      + `<small class="ref-sub">${esc([r.serial ? '№ ' + r.serial : 'без серийного №', r.kind].filter(Boolean).join(' · '))}</small>`
      + (!queue && r.noModel ? '<small class="ref-sub fleet-gap">нет модели в каталоге — ТО не посчитать</small>' : '');
    const customerCell = r => r.customerId ? `<button type="button" class="ref-link inline" data-fl-customer="${esc(r.customerId)}">${esc(r.customer)}</button>` : '<span class="hint">без клиента</span>';
    const nextCell = r => `<span class="customer-service" data-state="${r.nextState}">${esc(r.nextText)}</span>` + (!queue && r.job ? `<small class="ref-sub">заявка №${esc(r.job.number ?? '')} открыта</small>` : '');
    const requestCell = r => r.job ? `<button type="button" class="btn ghost sm" data-fl-request="${esc(r.id)}">Заявка №${esc(r.job.number ?? '')} открыта</button>`
      : write ? `<button type="button" class="btn sm" data-fl-job="${esc(r.id)}">Создать заявку на ТО</button>` : '<span class="hint">заявки нет</span>';
    const columns = queue ? [
      { key: 'model', label: 'Техника', value: r => r.model || null, render: equipmentCell },
      { key: 'customer', label: 'Клиент', value: r => r.customer || null, render: customerCell },
      { key: 'point', label: 'Объект', value: r => r.point },
      { key: 'next', label: 'ТО', type: 'date', value: r => r.next, render: nextCell },
      { key: 'job', label: 'Заявка', value: r => r.job ? 'открыта' : 'нет', render: requestCell }
    ] : [
      { key: 'model', label: 'Техника', value: r => r.model || null, render: equipmentCell },
      { key: 'customer', label: 'Клиент', value: r => r.customer || null, render: customerCell },
      { key: 'point', label: 'Объект', value: r => r.point },
      { key: 'next', label: 'Следующее ТО', type: 'date', value: r => r.next, render: nextCell },
      { key: 'service', label: 'Последнее ТО', type: 'date', value: r => r.last_service || null, render: r => r.last_service ? esc(metaDate(r.last_service)) : '<span class="hint">не было</span>' },
      { key: 'warranty', label: 'Гарантия до', type: 'date', value: r => r.warranty || null, render: r => r.warranty ? esc(metaDate(r.warranty)) : '—' }
    ];
    ctx.renderCatalogTable(box, {
      label: queue ? 'Пора на ТО' : 'Парк техники', scope: queue ? 'service-queue' : 'fleet', rows: shown, rowClass: 'emrow', stackRows: true,
      rowLabel: r => [r.model || 'Техника', r.serial ? '№ ' + r.serial : ''].filter(Boolean).join(' · '),
      empty: queue ? 'Сейчас никому не пора на ТО: ни просрочек, ни сроков в ближайшие 30 дней.'
        : all.length ? 'По фильтру ничего не нашлось.' : 'Техники пока нет. Её добавляют на странице клиента, на вкладке «Техника».',
      columns,
      actions: [
        { attribute: 'data-fl-open', label: 'Карточка и сервисная история', run: id => ctx.openEquipmentCard(id) },
        { attribute: 'data-fl-client-page', label: 'Страница клиента', hidden: r => !r.customerId, run: id => { const r = find(id); if (r?.customerId) ctx.openCustomerPage(r.customerId); } },
        ...(write ? [
          { attribute: 'data-fl-job', label: 'Заявка на ТО', hidden: r => !r.hasPlan || !!r.job, run: id => { const r = find(id); if (r) ctx.newMaintenanceJob(r.pointId, r.id); } },
          { attribute: 'data-fl-request', label: 'Открыть заявку', hidden: r => !r.job, run: id => { const r = find(id); if (r?.job) ctx.openRequest(r.job.id); } }
        ] : [])
      ]
    });
    box.querySelectorAll('[data-fl-customer]').forEach(b => { b.onclick = () => ctx.openCustomerPage(b.dataset.flCustomer); });
  }

  const search = $(ids.search); if (search) search.addEventListener('input', () => render());
  return { render, setQuick, rows, dueCount: () => dueRows().length, counts: () => fleetCounts(rows()) };
}
