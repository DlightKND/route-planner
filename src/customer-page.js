// Страница клиента (02.01.2027, холст «Клиенты · страница клиента» и «вкладки клиента»).
// Клиент — организация, у неё объекты, на объектах техника, по технике заявки. Шапка и
// вкладки — как у заявки и задания; содержимое вкладок — на шаблоне раздела: таблица
// диспетчера, дерево в виде план-факта, обзор в виде статистики, форма реквизитов.
import { journalIcon } from './journal-icons.js';
import { metadataList, metaDate } from './workflow-meta.js';
import { requestLabel, jobCode, orderCode, tripCode } from './entity-codes.js';
import { createEntityTabs } from './entity-tabs.js';
import { mountEntityActions } from './entity-actions.js';
import { fetchTaskSummaries } from './fin/task-estimate.js';
import { durationText } from './fin/gps-review.js';
import { badge, counted, rangeText, recHTML, rowHTML, tableHTML, valueHTML, menuHTML, menuItem } from './dispatcher/section.js';
import { treeHTML, treeTag, wireTree, branchKeys } from './directory/tree.js';

export const NO_CUSTOMER = 'none';
const OPEN = new Set(['open', 'planned', 'in_progress']);
const JOB_STATUS = { open: ['Открыта', 'info'], planned: ['Запланирована', 'info'], in_progress: ['В работе', 'warning'], done: ['Закрыта', 'success'], cancelled: ['Отменена', 'neutral'] };
const ORDER_STATUS = { draft: ['Черновик', 'neutral'], assigned: ['Назначено', 'info'], in_progress: ['В работе', 'warning'], paused: ['На паузе', 'neutral'], review: ['На проверке', 'warning'], completed: ['Выполнено', 'success'], done: ['Выполнено', 'success'], closed: ['Закрыто', 'success'], cancelled: ['Отменено', 'neutral'] };
const TRIP_STATUS = { planned: ['Запланирован', 'info'], active: ['В пути', 'warning'], in_progress: ['В пути', 'warning'], finished: ['Завершён', 'success'], done: ['Принят', 'success'], cancelled: ['Отменён', 'neutral'] };
const PERIODS = [['quarter', 'Квартал', 91], ['year', '12 месяцев', 365], ['all', 'Всё время', null]];
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const num = v => { const n = Number(v); return Number.isFinite(n) ? String(Math.round(n * 10) / 10).replace('.', ',') : '—'; };
const day = v => String(v || '').slice(0, 10);

// Часы — «8 ч 49 мин»; разница — факт минус норма со знаком.
export const hoursText = h => h == null || !Number.isFinite(Number(h)) ? '—' : Number(h) > 0 ? durationText(Number(h) * 60) : '0';
export function diffText(plan, fact) {
  if (plan == null || fact == null) return { text: '', tone: '' };
  const d = Math.round((Number(fact) - Number(plan)) * 60);
  if (!d) return { text: '0', tone: '' };
  return { text: (d > 0 ? '+' : '−') + durationText(Math.abs(d)), tone: d > 0 ? 'bad' : 'good' };
}
const sum = (rows, get) => rows.reduce((s, r) => { const v = get(r); return v == null ? s : (s ?? 0) + Number(v); }, null);
const planOf = w => w.plan_man_hours ?? w.norm_hours ?? null;
const factOf = w => w.fact_man_hours ?? null;
export const serviceTone = state => state === 'overdue' ? 'danger' : state === 'soon' ? 'warning' : state === 'ok' ? 'success' : 'neutral';

// Чистые расчёты страницы — отдельно, чтобы их можно было проверить тестом.
export function customerSummary({ jobs = [], orders = [], visits = [], trips = [], equipment = [], forecast = () => null, period = 'year', today }) {
  const now = today || new Date().toISOString().slice(0, 10);
  const days = PERIODS.find(p => p[0] === period)?.[2] ?? null;
  const from = days ? new Date(Date.parse(now + 'T12:00:00Z') - days * 86400000).toISOString().slice(0, 10) : '';
  const inPeriod = d => !from || day(d) >= from;
  const scoped = jobs.filter(j => inPeriod(j.created_at));
  const ids = new Set(scoped.map(j => j.id));
  const seen = visits.filter(v => ids.has(v.job_id) && v.started_at).map(v => v.started_at).sort();
  const scopedOrders = orders.filter(o => ids.has(o.job_id));
  const orderIds = new Set(scopedOrders.map(o => o.id));
  const works = scopedOrders.flatMap(o => o.fin_summary?.works || []).filter(w => w.status !== 'voided');
  const materials = scopedOrders.flatMap(o => o.fin_summary?.materials || []);
  const scopedTrips = trips.filter(t => (t.order_ids || []).some(id => orderIds.has(id)));
  const tally = (rows, key, amount, extra = () => 0) => { const m = new Map(); for (const r of rows) { const k = key(r); if (!k) continue; const x = m.get(k) || { label: k, n: 0, hours: 0, unit: r.unit || '' }; x.n += amount(r); x.hours += extra(r); m.set(k, x); } return [...m.values()].filter(x => x.n > 0).sort((a, b) => b.n - a.n || b.hours - a.hours || a.label.localeCompare(b.label, 'ru')); };
  const months = [];
  const end = new Date(now + 'T12:00:00Z');
  for (let i = 11; i >= 0; i--) { const d = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - i, 1)); months.push({ key: d.toISOString().slice(0, 7), label: MONTHS[d.getUTCMonth()], n: 0 }); }
  for (const j of jobs) { const m = months.find(x => x.key === String(j.created_at || '').slice(0, 7)); if (m) m.n++; }
  const plans = equipment.map(e => ({ e, f: forecast(e) }));
  return {
    jobs: scoped.length, closed: scoped.filter(j => j.status === 'done').length, open: jobs.filter(j => OPEN.has(j.status)).length,
    visits: seen.length, lastVisit: seen.at(-1) || null, trips: scopedTrips.length, lastTrip: scopedTrips.map(t => t.finished_at || t.date_to || t.date_from).filter(Boolean).sort().at(-1) || null,
    norm: sum(works, planOf), fact: sum(works, factOf),
    overdue: plans.filter(p => p.f?.state === 'overdue').length, soon: plans.filter(p => p.f?.state === 'soon').length, units: equipment.length,
    months,
    topWorks: tally(works, w => String(w.title || '').trim(), () => 1, w => Number(planOf(w)) || 0).slice(0, 5),
    parts: tally(materials, m => String(m.title || '').trim(), m => Number(m.qty_fact ?? m.qty_plan) || 0).slice(0, 5),
    openJobs: jobs.filter(j => OPEN.has(j.status)).sort((a, b) => String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')))
  };
}

// Техника клиента → её работы: норма, факт и «±» (вкладка «Обзор»).
export function worksByEquipment({ jobs = [], orders = [], equipment = [], label = e => e.model || 'Техника' }) {
  const jobOf = new Map(jobs.map(j => [j.id, j]));
  const byEq = new Map();
  for (const o of orders) {
    const j = jobOf.get(o.job_id); if (!j) continue;
    const eqId = o.equipment_id || j.equipment_id || (j.equipment_ids || [])[0] || '';
    for (const w of (o.fin_summary?.works || []).filter(x => x.status !== 'voided')) {
      if (!byEq.has(eqId)) byEq.set(eqId, []);
      byEq.get(eqId).push({ w, o, j });
    }
  }
  return [...byEq.entries()].map(([eqId, list]) => {
    const e = equipment.find(x => x.id === eqId);
    return { id: eqId, equipment: e || null, title: e ? label(e) : 'Без техники', works: list, norm: sum(list, x => planOf(x.w)), fact: sum(list, x => factOf(x.w)), jobs: new Set(list.map(x => x.j.id)).size };
  }).sort((a, b) => (b.norm || 0) - (a.norm || 0) || a.title.localeCompare(b.title, 'ru'));
}

export function serviceLabel(f) {
  if (!f) return { text: 'нет плана ТО', state: 'unknown' };
  const level = f.level?.id ? f.level.name + ' · ' : '';
  if (f.days == null) return { text: level + 'нет данных', state: 'unknown' };
  if (f.days < 0) return { text: level + 'просрочено ' + (-f.days) + ' дн', state: 'overdue' };
  if (f.days === 0) return { text: level + 'сегодня', state: 'soon' };
  return { text: level + metaDate(f.dueDate) + (f.state === 'soon' ? ' · через ' + f.days + ' дн' : ''), state: f.state };
}
// Метка ТО в строке: «Просрочено», «Скоро», «В срок», «Нет плана ТО».
export function serviceTag(f) {
  const l = serviceLabel(f);
  const text = l.state === 'overdue' ? 'Просрочено' : l.state === 'soon' ? 'Скоро' : l.state === 'ok' ? 'В срок' : f ? 'Нет данных' : 'Нет плана ТО';
  const src = f?.byCalendar ? 'по сроку' : f?.src === 'estimate' ? 'оценка по сменам' : f?.src === 'shift' ? 'темп по сменам' : '';
  return { text, tone: serviceTone(l.state), note: [l.state === 'unknown' ? '' : l.text, src].filter(Boolean).join(' · ') };
}

export function createCustomerPage(ctx) {
  const { esc, $ } = ctx;
  const sb = { from: t => ctx.db().from(t) };
  let current = null, tabs = null, period = 'year', data = { jobs: [], orders: [], visits: [], trips: [] }, loading = false, loadError = null, token = 0, formDirty = false, justSaved = false;
  const openNodes = { works: new Set(['all']), points: null, jobs: null };
  let jobKeys = [];
  // Раскрытые ветки живут в openNodes; дерево читает их через посредника, чтобы новый набор не терял клики.
  const live = name => ({ has: k => openNodes[name]?.has(k), add: k => openNodes[name]?.add(k), delete: k => openNodes[name]?.delete(k), clear: () => openNodes[name]?.clear() });

  const host = () => $('customerPage');
  const points = () => (ctx.points() || []).filter(p => !p.is_base && !p.deleted_at && (current?.id === NO_CUSTOMER ? !p.customer_id : p.customer_id === current?.id));
  const equipment = () => { const ids = new Set(points().map(p => p.id)); return Object.values(ctx.eqByPoint() || {}).flat().filter(e => !e.deleted_at && ids.has(e.client_id)); };
  const pointName = id => (ctx.points() || []).find(p => p.id === id)?.name || '—';
  const eqLabel = e => (e.model || 'Техника') + (e.serial ? ' · ' + e.serial : '');
  const may = () => ctx.canWrite() && current?.id !== NO_CUSTOMER;

  async function open(id, { pane } = {}) {
    if (!await leave()) return false;
    let customer = null;
    if (id === NO_CUSTOMER) customer = { id: NO_CUSTOMER, name: 'Объекты без клиента' };
    else {
      try { await ctx.ensureCustomers(); } catch (e) { ctx.notify('Клиенты недоступны: ' + (e.message || e), 'err'); return false; }
      customer = ctx.customers().find(c => c.id === id) || null;
    }
    if (!customer) { ctx.notify('Клиент не найден.', 'warn'); ctx.goCatalog(); return false; }
    const same = current?.id === customer.id;
    current = customer; formDirty = false; justSaved = false;
    if (!same) { data = { jobs: [], orders: [], visits: [], trips: [] }; loadError = null; openNodes.works = new Set(['all']); openNodes.points = null; openNodes.jobs = null; }
    render(pane || (same ? tabs?.value : null) || 'overview');
    await ctx.show();
    void load();
    return true;
  }

  async function load() {
    const ticket = ++token, ids = points().map(p => p.id);
    loading = true; paintData();
    try {
      let jobs = [];
      if (ids.length) {
        const r = await sb.from('jobs').select('id,number,code,title,status,client_id,equipment_id,equipment_ids,due_date,created_at,scheduled_date,notes').in('client_id', ids).is('deleted_at', null).order('created_at', { ascending: false });
        if (r.error) throw r.error; jobs = r.data || [];
      }
      const jobIds = jobs.map(j => j.id);
      const [orders, visits] = jobIds.length ? await Promise.all([
        sb.from('service_orders').select('id,number,code,title,status,date_from,date_to,job_id,equipment_id').in('job_id', jobIds).is('deleted_at', null),
        sb.from('job_visits').select('job_id,started_at').in('job_id', jobIds)
      ]) : [{ data: [] }, { data: [] }];
      if (orders.error) throw orders.error;
      const orderRows = orders.data || [];
      if (orderRows.length && ctx.role?.() !== 'logist') {
        try {
          const summaries = await fetchTaskSummaries(ctx.db(), orderRows.map(o => o.id));
          for (const o of orderRows) o.fin_summary = summaries.get(o.id) || null;
        } catch (e) { console.warn('customer-page fin_task_summaries:', e); }
      }
      const trips = await loadTrips(orderRows.map(o => o.id));
      if (ticket !== token) return;
      data = { jobs, orders: orderRows, visits: visits.error ? [] : visits.data || [], trips }; loadError = null; openNodes.jobs = null;
    } catch (e) { if (ticket !== token) return; loadError = e; }
    loading = false; paintData();
  }
  // Выезды по заданиям клиента; без доступа к выездам страница работает и без них.
  async function loadTrips(orderIds) {
    if (!orderIds.length) return [];
    try {
      const links = await sb.from('trip_service_orders').select('trip_id,order_id').in('order_id', orderIds);
      if (links.error || !links.data?.length) return [];
      const tripIds = [...new Set(links.data.map(l => l.trip_id))];
      const r = await sb.from('trips').select('id,number,code,status,date_from,date_to,started_at,finished_at').in('id', tripIds).is('deleted_at', null);
      if (r.error) return [];
      return (r.data || []).map(t => ({ ...t, order_ids: links.data.filter(l => l.trip_id === t.id).map(l => l.order_id) }));
    } catch { return []; }
  }

  function summary() { return customerSummary({ ...data, equipment: equipment(), forecast: ctx.forecast, period }); }

  function render(pane) {
    tabs?.destroy(); tabs = null;
    const c = current, real = c.id !== NO_CUSTOMER, tel = real && c.phone ? ctx.telHref(c.phone) : '';
    const pts = points(), eqs = equipment();
    const facts = real ? [['ЕДРПОУ', c.tax_id || 'Не указан'], ['Контакт', c.contact_person || 'Не указан'], ['Телефон', c.phone || 'Не указан'], ['Объекты и техника', counted(pts.length, ['объект', 'объекта', 'объектов']) + ' · ' + eqs.length + ' ед.']] : [['Объекты', String(pts.length)], ['Техника', eqs.length + ' ед.']];
    const tab = (key, label, count) => `<button type="button" id="customerTab-${key}" role="tab" data-entity-tab="${key}" aria-controls="customerPane-${key}" aria-label="${label}">${label}${count != null ? ` <span class="tab-count">${count}</span>` : ''}</button>`;
    host().innerHTML = `<header class="workspace-masthead"><div class="workspace-header-inner">
     <div class="crumbs"><button type="button" class="crumb btn workflow-back" id="customerBack" aria-label="К списку клиентов">${journalIcon('back')}</button><span>Клиенты</span>
      <div class="acts entity-header-actions">${tel ? `<a class="btn cp-call" id="customerCall" href="${esc(tel)}">${journalIcon('phone')}<span>Позвонить</span></a>` : ''}${may() ? `<button type="button" class="btn" id="customerMore" aria-label="Другие действия">⋯</button>` : ''}${ctx.canCreateJob() ? '<button type="button" class="btn amber" id="customerNewJob">Создать заявку</button>' : ''}</div></div>
     <div class="trip-head"><div><h2 id="customerTitle">${esc(c.name)}</h2>${real && c.legal_name && c.legal_name !== c.name ? `<div class="workflow-subject">${esc(c.legal_name)}</div>` : ''}<div class="entity-head-meta workflow-head-facts">${metadataList(facts)}</div></div></div>
     <div class="entity-toolbar customer-toolbar"><nav class="entity-tabs" role="tablist" aria-label="Разделы клиента">${tab('overview', 'Обзор')}${tab('points', 'Объекты', pts.length)}${tab('equipment', 'Техника', eqs.length)}${tab('jobs', 'Заявки и задания', '…')}${real ? tab('details', 'Договор и реквизиты') : ''}</nav></div>
    </div></header>
    <main class="workspace-main cp">
     <section class="entity-tab-panel" id="customerPane-overview" data-entity-panel="overview" role="tabpanel" aria-labelledby="customerTab-overview"></section>
     <section class="entity-tab-panel" id="customerPane-points" data-entity-panel="points" role="tabpanel" aria-labelledby="customerTab-points" hidden></section>
     <section class="entity-tab-panel" id="customerPane-equipment" data-entity-panel="equipment" role="tabpanel" aria-labelledby="customerTab-equipment" hidden></section>
     <section class="entity-tab-panel" id="customerPane-jobs" data-entity-panel="jobs" role="tabpanel" aria-labelledby="customerTab-jobs" hidden></section>
     ${real ? '<section class="entity-tab-panel" id="customerPane-details" data-entity-panel="details" role="tabpanel" aria-labelledby="customerTab-details" hidden></section>' : ''}
    </main>`;
    host().closest('.view')?.classList.add('workspace-page', 'workflow-card');
    $('customerBack').onclick = async () => { if (await leave()) ctx.goCatalog(); };
    $('customerNewJob') && ($('customerNewJob').onclick = () => createJob());
    // «Позвонить»: на компьютере — кнопкой в шапке, на телефоне — первым пунктом «⋯»; одновременно не видно обоих.
    const phone = () => host().ownerDocument.defaultView.matchMedia?.('(max-width: 760px)').matches;
    if ($('customerMore')) mountEntityActions({ trigger: $('customerMore'), items: () => [
      { label: 'Позвонить · ' + (c.phone || ''), hidden: !tel || !phone(), onSelect: () => { location.href = tel; } },
      { label: 'Изменить реквизиты', onSelect: () => tabs.select('details', { focus: true }) },
      { label: 'Поставить объект на карте', onSelect: async () => { if (await leave()) ctx.goMap(); } },
      { label: 'Удалить клиента', danger: true, onSelect: () => remove() }
    ] });
    tabs = createEntityTabs(host(), { initial: pane, scrollOnChange: false, onChange: value => { ctx.route(path(value)); } });
    tabs.select(pane, { notify: false });
    wireTree($('customerPane-overview'), { open: live('works'), keys: () => ['all', ...equipment().map(e => 'eq:' + e.id), 'eq:'], keep: () => ['all'], paint: paintOverview });
    paintPoints(); paintEquipment(); paintData(); if (real) paintDetails();
  }
  const path = pane => 'customer/' + encodeURIComponent(current.id) + (pane && pane !== 'overview' ? '/' + pane : '');

  function paintData() { if (!current || !host()) return; paintOverview(); paintJobs(); const count = host().querySelector('#customerTab-jobs .tab-count'); if (count) count.textContent = loading && !data.jobs.length ? '…' : String(data.jobs.length); }
  const statusLine = () => loadError ? `<div class="cp-alert" role="alert">Заявки клиента не загрузились: ${esc(loadError.message || 'нет связи')} <button type="button" class="btn sm" data-customer-retry>Повторить</button></div>` : loading && !data.jobs.length ? '<p class="cp-hint" role="status">Загружаем заявки клиента…</p>' : '';
  const wireRetry = box => box.querySelector('[data-customer-retry]')?.addEventListener('click', () => load());

  // ---------- Обзор: как статистика ----------
  function paintOverview() {
    const box = $('customerPane-overview'); if (!box) return;
    const s = summary(), d = diffText(s.norm, s.fact);
    const tile = (title, unit, value, note, bar, go) => `<div class="cp-tile"><span class="cp-tile-h">${esc(title)}${unit ? ` <small>${esc(unit)}</small>` : ''}</span><b class="cp-tile-v">${esc(value)}</b><span class="cp-tile-bar"${bar == null ? ' hidden' : ''}><i style="width:${Math.max(0, Math.min(100, bar ?? 0))}%"></i></span><span class="cp-tile-n">${esc(note)}</span>${go ? `<button type="button" class="dp-link cp-tile-go" data-customer-go="${go}">Открыть технику</button>` : ''}</div>`;
    const max = Math.max(1, ...s.months.map(m => m.n));
    const card = (n, title, body, extra = '') => `<section class="cp-card" aria-labelledby="cpCard${n}"><header class="cp-card-head"><span class="cp-num">${String(n).padStart(2, '0')}</span><h2 id="cpCard${n}">${esc(title)}</h2><span class="cp-grow"></span>${extra}</header>${body}</section>`;
    const seg = `<div class="seg cp-period" role="group" aria-label="Период обзора">${PERIODS.map(([k, l]) => `<button type="button" data-customer-period="${k}" aria-pressed="${k === period}">${l}</button>`).join('')}</div>`;
    const hours = s.fact != null || s.norm != null;
    const tiles = `<div class="cp-tiles">
      ${tile('Заявки', PERIODS.find(p => p[0] === period)[1].toLowerCase(), String(s.jobs), s.open ? counted(s.open, ['открыта', 'открыты', 'открыто']) + ' сейчас' : s.jobs ? 'закрыто ' + s.closed + ' из ' + s.jobs + ' · открытых нет' : 'заявок не было', s.jobs ? s.closed / s.jobs * 100 : 0)}
      ${tile('Работы', 'факт по приёмке', s.fact != null ? hoursText(s.fact) : '—', hours ? (s.fact == null ? 'факта пока нет · ' : '') + 'норма ' + num(s.norm ?? 0) + ' нормо-ч' + (d.text ? ' · ' + d.text : '') : 'часов по заданиям пока нет', s.norm ? (s.fact ?? 0) / s.norm * 100 : null)}
      ${tile('Выезды', 'к объектам', String(s.trips), s.lastTrip ? 'последний ' + metaDate(day(s.lastTrip)) : s.visits ? counted(s.visits, ['визит', 'визита', 'визитов']) + ' без выезда' : 'выездов не было', null)}
      ${tile('ТО', 'техника клиента', s.units + ' ед.', s.overdue || s.soon ? [s.overdue ? 'просрочено у ' + s.overdue : '', s.soon ? 'скоро у ' + s.soon : ''].filter(Boolean).join(' · ') : s.units ? 'всё в срок' : 'техники нет', s.units ? (s.units - s.overdue - s.soon) / s.units * 100 : null, s.units ? 'equipment' : '')}
     </div>`;
    const bars = `<div class="cp-chart"><b class="cp-chart-h">Заявки по месяцам</b><div class="cp-bars" role="img" aria-label="Заявки по месяцам за год: ${s.months.map(m => m.label + ' ' + m.n).join(', ')}">${s.months.map((m, i) => `<div class="cp-bar${i === s.months.length - 1 ? ' is-current' : ''}">${m.n ? `<span>${m.n}</span>` : ''}<i style="height:${m.n ? Math.max(8, m.n / max * 100) : 2}%"></i></div>`).join('')}</div><div class="cp-axis" aria-hidden="true">${s.months.map(m => `<span>${m.label}</span>`).join('')}</div></div>`;
    const rank = (rows, render, emptyText) => rows.length ? `<ol class="cp-rank">${rows.map(render).join('')}</ol>` : `<p class="cp-hint">${esc(emptyText)}</p>`;
    const maxW = Math.max(1, ...s.topWorks.map(r => r.n));
    const openJobs = s.openJobs.length ? tableHTML({ label: 'Открытые заявки клиента', columns: [{ label: 'Заявка' }, { label: 'Статус', cls: 'dp-c-state' }, { label: 'Срок', cls: 'dp-c-nowrap' }], rows: s.openJobs.map(j => { const [l, t] = JOB_STATUS[j.status] || [j.status, 'neutral']; return rowHTML({ id: j.id, cells: [recHTML({ no: jobCode(j), title: j.title || 'Без названия', open: `data-customer-job="${esc(j.id)}"`, sub: esc(pointName(j.client_id)) }), badge(l, t), valueHTML(j.due_date ? metaDate(j.due_date) : '—')], meta: pointName(j.client_id) }, [{}, { cls: 'dp-c-state' }, { cls: 'dp-c-nowrap' }]); }) }) : '<p class="cp-hint">Открытых заявок нет. Новая — кнопкой «Создать заявку» в шапке.</p>';
    box.innerHTML = `${statusLine()}<div class="cp-overview">
      ${card(1, 'Работа с клиентом', tiles + bars, seg)}
      ${card(2, 'Работы по технике', worksTree())}
      <div class="cp-two">${card(3, 'Работы чаще всего', rank(s.topWorks, r => `<li><span>${esc(r.label)}</span><b>${r.n} · ${num(r.hours)} нормо-ч</b><i style="width:${r.n / maxW * 100}%"></i></li>`, 'Работ по заданиям клиента за период нет.'))}
      ${card(4, 'Материалы чаще всего', rank(s.parts, r => `<li><span>${esc(r.label)}</span><b>${num(r.n)} ${esc(r.unit)}</b></li>`, 'Материалы по заявкам клиента не ставились.'))}</div>
      ${card(5, 'Открытые заявки', openJobs)}
     </div>`;
    box.querySelectorAll('[data-customer-period]').forEach(b => b.onclick = () => { period = b.dataset.customerPeriod; paintOverview(); });
    box.querySelectorAll('[data-customer-go]').forEach(b => { b.onclick = () => tabs.select(b.dataset.customerGo, { focus: true }); });
    box.querySelectorAll('[data-customer-job]').forEach(b => b.onclick = () => openJob(b.dataset.customerJob));
    box.querySelectorAll('[data-customer-eq]').forEach(b => b.onclick = async () => { if (await leave()) ctx.openEquipmentCard(b.dataset.customerEq); });
    box.querySelectorAll('[data-customer-order]').forEach(b => b.onclick = async () => { if (await leave()) ctx.openOrder?.(b.dataset.customerOrder); });
    wireRetry(box);
  }
  const cellsFor = (plan, fact) => { const d = diffText(plan, fact); return [`<span class="dt-dim">${esc(plan == null ? '—' : num(plan))}</span>`, `<b>${esc(fact == null ? '—' : hoursText(fact))}</b>`, d.text ? `<span class="dt-${d.tone || 'dim'}">${esc(d.text)}</span>` : '<span class="dt-none">—</span>']; };
  function worksTree() {
    const groups = worksByEquipment({ jobs: data.jobs, orders: data.orders, equipment: equipment(), label: eqLabel });
    if (!groups.length) return `<p class="cp-hint">${ctx.role?.() === 'logist' ? 'Часы работ видят администратор и инженеры.' : 'Работ по заданиям клиента пока нет.'}</p>`;
    const all = groups.flatMap(g => g.works);
    const units = groups.filter(g => g.equipment).length;
    const nodes = [{ key: 'all', root: true, title: 'Вся техника клиента', sub: [units ? counted(units, ['единица', 'единицы', 'единиц']) : '', counted(all.length, ['работа', 'работы', 'работ'])].filter(Boolean).join(' · '), cells: cellsFor(sum(all, x => planOf(x.w)), sum(all, x => factOf(x.w))),
      children: groups.map(g => ({ key: 'eq:' + g.id, title: g.title, attr: g.equipment ? `data-customer-eq="${esc(g.id)}"` : '', sub: [g.equipment?.kind, counted(g.jobs, ['заявка', 'заявки', 'заявок'])].filter(Boolean).join(' · '), cells: cellsFor(g.norm, g.fact),
        children: g.works.map((x, i) => ({ key: 'w:' + g.id + ':' + i, title: x.w.title || 'Работа', sub: ['задание ' + orderCode(x.o), x.o.date_to || x.o.date_from ? metaDate(x.o.date_to || x.o.date_from) : ''].filter(Boolean).join(' · '), cells: cellsFor(planOf(x.w), factOf(x.w)) })) })) }];
    return treeHTML({ label: 'Работы по технике клиента', title: 'Норма и факт по приёмке выездов', nameLabel: 'Техника / работа', columns: [{ label: 'Норма, нормо-ч', cls: 'dt-c-num' }, { label: 'Факт, чел·ч', cls: 'dt-c-num' }, { label: '±', cls: 'dt-c-num' }], nodes, open: openNodes.works });
  }

  // ---------- Объекты: дерево «объект → техника» ----------
  function paintPoints() {
    const box = $('customerPane-points'); if (!box) return;
    const real = current.id !== NO_CUSTOMER, eqs = equipment();
    const pts = points().sort((a, b) => String(a.name).localeCompare(String(b.name), 'ru'));
    const free = real && may() ? (ctx.points() || []).filter(p => !p.is_base && !p.deleted_at && p.customer_id !== current.id).sort((a, b) => String(a.name).localeCompare(String(b.name), 'ru')) : [];
    const others = id => ctx.customers().find(c => c.id === id)?.name;
    openNodes.points ??= new Set(['all', ...pts.map(p => 'p:' + p.id)]);
    const tag = e => { const t = serviceTag(ctx.forecast(e)); return [treeTag(t.text, t.tone) + (t.note ? `<small>${esc(t.note)}</small>` : ''), t]; };
    const nodes = pts.length ? [{ key: 'all', root: true, title: real ? 'Все объекты клиента' : 'Объекты без клиента', sub: counted(pts.length, ['объект', 'объекта', 'объектов']) + ' · ' + eqs.length + ' ед. техники', cells: ['', '', `<b>${pts.reduce((n, p) => n + ((ctx.stats(p.id)?.open) || 0), 0)}</b>`],
      children: pts.map(p => {
        const own = eqs.filter(e => e.client_id === p.id), openJobs = (ctx.stats(p.id)?.open) || 0;
        const contact = [p.contact_person, p.phone ? 'телефон указан' : ''].filter(Boolean).join(' · ');
        const menu = menuHTML({ label: 'Действия · ' + p.name, items: menuItem('Открыть объект', `data-cp-open="${esc(p.id)}"`) + menuItem('Показать на карте', `data-cp-map="${esc(p.id)}"`) + menuItem('Техника объекта', `data-cp-eq="${esc(p.id)}"`) + (real && may() ? menuItem('Отвязать от клиента', `data-cp-unlink="${esc(p.id)}"`) : '') });
        const states = own.map(e => serviceTag(ctx.forecast(e)));
        const worst = states.find(t => t.tone === 'danger') || states.find(t => t.tone === 'warning');
        return { key: 'p:' + p.id, title: p.name, attr: `data-cp-open="${esc(p.id)}"`, sub: [p.address || 'адрес не указан', p.access_notes ? 'доступ: ' + p.access_notes : ''].filter(Boolean).join(' · '),
          cells: [contact ? esc(contact) : '<span class="dt-dim">контакт не указан</span>', worst ? treeTag(worst.text, worst.tone) : own.length ? '<span class="dt-dim">в срок</span>' : '<span class="dt-dim">техники нет</span>', openJobs ? `<b>${openJobs}</b><small>открыто</small>` : '<span class="dt-dim">0</span>'],
          menu, children: own.map(e => { const [cell] = tag(e); return { key: 'e:' + e.id, title: eqLabel(e), attr: `data-ce-open="${esc(e.id)}"`, sub: [e.kind, e.last_service ? 'последнее ТО ' + metaDate(e.last_service) : 'ТО не было'].filter(Boolean).join(' · '), cells: ['', cell, ''] }; }) };
      }) }] : [];
    box.innerHTML = `<div class="cp-pane-head">${free.length ? `<label class="cp-attach"><span class="sr-only">Объект, который привязать к клиенту</span><select id="customerAttachPoint"><option value="">Привязать существующий объект…</option>${free.map(p => `<option value="${esc(p.id)}">${esc(p.name)}${p.customer_id ? ' · сейчас: ' + esc(others(p.customer_id) || 'другой клиент') : ' · без клиента'}</option>`).join('')}</select></label><button type="button" class="btn" id="customerAttach">Привязать</button>` : ''}<span class="cp-grow"></span>${ctx.canWrite() ? '<button type="button" class="btn" id="customerPointMap">Поставить объект на карте</button>' : ''}</div>
     <div id="customerPointList">${treeHTML({ label: 'Объекты и техника клиента', nameLabel: 'Объект / техника', columns: [{ label: 'Контакт и доступ' }, { label: 'ТО' }, { label: 'Заявки', cls: 'dt-c-num' }], nodes, open: openNodes.points, empty: `<div class="dp-empty"><strong>${real ? 'Объектов нет' : 'Все объекты привязаны к клиентам'}</strong>${real ? '<p>Привяжите существующий объект или поставьте новый на карте.</p>' : ''}</div>` })}</div>`;
    $('customerAttach') && ($('customerAttach').onclick = () => { const v = $('customerAttachPoint').value; if (v) link(v, current.id); });
    $('customerPointMap') && ($('customerPointMap').onclick = async () => { if (await leave()) ctx.goMap(); });
    const act = (attr, run) => box.querySelectorAll(`[${attr}]`).forEach(b => b.onclick = async () => { const id = b.getAttribute(attr); if (attr === 'data-cp-unlink' || await leave()) run(id); });
    act('data-cp-open', id => ctx.openPoint(id)); act('data-cp-map', id => ctx.showPoint(id)); act('data-cp-eq', id => ctx.openPointEquipment(id)); act('data-cp-unlink', id => link(id, null));
    act('data-ce-open', id => ctx.openEquipmentCard(id));
    wireTree(box, { open: live('points'), keys: () => ['all', ...points().map(p => 'p:' + p.id)], keep: () => ['all'], paint: paintPoints });
  }
  async function link(pointId, customerId) {
    const { error } = await sb.from('clients').update({ customer_id: customerId }).eq('id', pointId);
    if (error) { ctx.notify('Ошибка: ' + error.message, 'err'); return; }
    const p = (ctx.points() || []).find(x => x.id === pointId); if (p) p.customer_id = customerId;
    ctx.showToast(customerId ? 'Объект привязан' : 'Объект отвязан');
    openNodes.points = null;
    render(tabs?.value || 'points'); void load();
  }

  // ---------- Техника: таблица, как «Парк техники» без столбца клиента ----------
  function paintEquipment() {
    const box = $('customerPane-equipment'); if (!box) return;
    const rows = equipment().map(e => { const f = ctx.forecast(e); return { e, f, t: serviceTag(f), w: ctx.warrantyUntil(e) }; }).sort((a, b) => (a.f?.days ?? 1e9) - (b.f?.days ?? 1e9) || eqLabel(a.e).localeCompare(eqLabel(b.e), 'ru'));
    const columns = [{ label: 'Техника' }, { label: 'ТО', cls: 'dp-c-state' }, { label: 'Объект' }, { label: 'Последнее ТО', cls: 'dp-c-nowrap' }, { label: 'Гарантия до', cls: 'dp-c-nowrap' }];
    const write = ctx.canWrite();
    const table = rows.length ? tableHTML({ label: 'Техника клиента', columns, rows: rows.map(({ e, f, t, w }) => rowHTML({ id: e.id,
      action: write && f && (t.tone === 'danger' || t.tone === 'warning') ? `<button type="button" class="btn sm" data-ce-job="${esc(e.id)}">Заявка на ТО</button>` : '',
      cells: [recHTML({ title: e.model || 'Техника', open: `data-ce-open="${esc(e.id)}"`, sub: esc([e.serial ? e.serial : 'без серийного №', e.kind].filter(Boolean).join(' · ')) }), badge(t.text, t.tone) + (t.note ? `<small class="dp-note">${esc(t.note)}</small>` : ''), valueHTML(pointName(e.client_id)), valueHTML(e.last_service ? metaDate(e.last_service) : 'не было'), valueHTML(w ? metaDate(w) : '—')],
      meta: [pointName(e.client_id), e.last_service ? 'ТО ' + metaDate(e.last_service) : ''].filter(Boolean).join(' · ') }, columns)) })
      : `<div class="dp-card"><div class="dp-empty"><strong>Техники на объектах клиента нет</strong><p>Добавьте её кнопкой «Добавить технику».</p></div></div>`;
    box.innerHTML = `<div class="cp-pane-head"><span class="cp-grow"></span>${write && points().length ? '<button type="button" class="btn" id="customerAddEquipment">Добавить технику</button>' : ''}</div><div id="customerEquipmentList" class="cp-list">${table}</div>`;
    box.querySelectorAll('[data-ce-open]').forEach(b => b.onclick = async ev => { ev.stopPropagation(); if (await leave()) ctx.openEquipmentCard(b.dataset.ceOpen); });
    box.querySelectorAll('tr[data-dp-row]').forEach(tr => tr.onclick = async ev => { if (ev.target.closest('button,a')) return; if (await leave()) ctx.openEquipmentCard(tr.dataset.dpRow); });
    box.querySelectorAll('[data-ce-job]').forEach(b => b.onclick = async ev => { ev.stopPropagation(); const e = equipment().find(x => x.id === b.dataset.ceJob); if (e && await leave()) ctx.newMaintenanceJob(e.client_id, e.id); });
    $('customerAddEquipment') && ($('customerAddEquipment').onclick = async () => { if (!await leave()) return; const id = await pickPoint('Куда добавить технику?'); if (id) ctx.openPointEquipment(id); });
  }

  // ---------- Заявки и задания: дерево «заявка → задание → работа», выезд — рядом с заданием ----------
  function paintJobs() {
    const box = $('customerPane-jobs'); if (!box) return;
    if (loadError || (loading && !data.jobs.length)) { box.innerHTML = statusLine(); wireRetry(box); return; }
    const eqs = equipment(), byJob = new Map();
    for (const o of data.orders) { if (!byJob.has(o.job_id)) byJob.set(o.job_id, []); byJob.get(o.job_id).push(o); }
    openNodes.jobs ??= new Set(['all', ...data.jobs.filter(j => OPEN.has(j.status)).map(j => 'j:' + j.id)]);
    const workNode = (o, w, i) => { const d = diffText(planOf(w), factOf(w)); return { key: 'w:' + o.id + ':' + i, title: w.title || 'Работа', sub: w.status === 'done' ? 'выполнена' : '', cells: ['', '', `<span class="dt-dim">${esc(num(planOf(w)))}</span>`, `<b>${esc(hoursText(factOf(w)))}</b>`, d.text ? `<span class="dt-${d.tone}">${esc(d.text)}</span>` : ''] }; };
    const hrs = (plan, fact) => { const d = diffText(plan, fact); return [plan == null ? '<span class="dt-none">—</span>' : `<span class="dt-dim">${esc(num(plan))}</span>`, fact == null ? '<span class="dt-none">—</span>' : `<b>${esc(hoursText(fact))}</b>`, d.text ? `<span class="dt-${d.tone || 'dim'}">${esc(d.text)}</span>` : '<span class="dt-none">—</span>']; };
    const jobNodes = data.jobs.map(j => {
      const orders = byJob.get(j.id) || [], works = orders.flatMap(o => (o.fin_summary?.works || []).filter(w => w.status !== 'voided'));
      const trips = data.trips.filter(t => (t.order_ids || []).some(id => orders.some(o => o.id === id)));
      const eq = eqs.find(e => e.id === (j.equipment_id || (j.equipment_ids || [])[0]));
      const [l, t] = JOB_STATUS[j.status] || [j.status, 'neutral'];
      const children = [
        ...orders.map(o => { const [ol, ot] = ORDER_STATUS[o.status] || [o.status, 'neutral'], ws = (o.fin_summary?.works || []).filter(w => w.status !== 'voided');
          return { key: 'o:' + o.id, no: orderCode(o), title: o.title || 'Задание', attr: `data-cj-order="${esc(o.id)}"`, arrow: true, sub: [ws.length ? counted(ws.length, ['работа', 'работы', 'работ']) : 'работ нет'].join(' · '),
            cells: [treeTag(ol, ot), esc(rangeText(o.date_from, o.date_to) || '—'), ...hrs(o.fin_summary ? sum(ws, planOf) : null, o.fin_summary ? sum(ws, factOf) : null)], children: ws.map((w, i) => workNode(o, w, i)) }; }),
        ...trips.map(tr => { const [tl, tt] = TRIP_STATUS[tr.status] || [tr.status || '—', 'neutral'], shared = data.jobs.filter(x => x.id !== j.id && (byJob.get(x.id) || []).some(o => (tr.order_ids || []).includes(o.id)));
          return { key: 't:' + j.id + ':' + tr.id, no: tripCode(tr), title: 'Выезд', attr: `data-cj-trip="${esc(tr.id)}"`, arrow: true, cls: 'is-trip', sub: shared.length ? 'общий с ' + shared.map(x => jobCode(x)).join(', ') : '', cells: [treeTag(tl, tt), esc(rangeText(day(tr.started_at) || tr.date_from, day(tr.finished_at) || tr.date_to) || '—'), '<span class="dt-none">—</span>', '<span class="dt-none">—</span>', '<span class="dt-none">—</span>'] }; })
      ];
      return { key: 'j:' + j.id, no: jobCode(j), title: j.title || 'Без названия', attr: `data-cj-open="${esc(j.id)}"`, arrow: true, sub: [eq ? eqLabel(eq) : '', pointName(j.client_id), j.due_date ? 'срок ' + metaDate(j.due_date) : ''].filter(Boolean).join(' · '),
        cells: [treeTag(l, t), esc(metaDate(day(j.created_at)) || '—'), ...hrs(works.length ? sum(works, planOf) : null, works.length ? sum(works, factOf) : null)], children };
    });
    const all = data.orders.flatMap(o => (o.fin_summary?.works || []).filter(w => w.status !== 'voided'));
    const nodes = jobNodes.length ? [{ key: 'all', root: true, title: 'Все заявки клиента', sub: [counted(data.jobs.length, ['заявка', 'заявки', 'заявок']), counted(data.orders.length, ['задание', 'задания', 'заданий']), counted(data.trips.length, ['выезд', 'выезда', 'выездов'])].join(' · '), cells: ['', '', ...hrs(all.length ? sum(all, planOf) : null, all.length ? sum(all, factOf) : null)], children: jobNodes }] : [];
    box.innerHTML = `<div id="customerJobList">${treeHTML({ label: 'Заявки и задания клиента', nameLabel: 'Заявка / задание / выезд', columns: [{ label: 'Статус' }, { label: 'Даты', cls: 'dt-c-nowrap' }, { label: 'Норма, нормо-ч', cls: 'dt-c-num' }, { label: 'Факт, чел·ч', cls: 'dt-c-num' }, { label: '±', cls: 'dt-c-num' }], nodes, open: openNodes.jobs,
      note: nodes.length ? 'Факт — присутствие по приёмке выезда; «±» — факт минус норма. Выезд, общий для нескольких заявок, стоит под каждой из них.' : '',
      empty: '<div class="dp-empty"><strong>Заявок по объектам клиента нет</strong><p>Новая — кнопкой «Создать заявку» в шапке.</p></div>' })}</div>`;
    box.querySelectorAll('[data-cj-open]').forEach(b => b.onclick = () => openJob(b.dataset.cjOpen));
    box.querySelectorAll('[data-cj-order]').forEach(b => b.onclick = async () => { if (await leave()) ctx.openOrder?.(b.dataset.cjOrder); });
    box.querySelectorAll('[data-cj-trip]').forEach(b => b.onclick = async () => { if (await leave()) ctx.openTrip?.(b.dataset.cjTrip); });
    jobKeys = branchKeys(nodes);
    wireTree(box, { open: live('jobs'), keys: () => ['all', ...jobKeys], keep: () => ['all'], paint: paintJobs });
  }

  // ---------- Договор и реквизиты ----------
  const GROUPS = [['Организация', [['name', 'Название', 'text', 300, 'так клиент называется в списках'], ['legal_name', 'Юридическое название', 'text', 300], ['tax_id', 'ЕДРПОУ / ИНН', 'text', 40]]],
    ['Контакт', [['contact_person', 'Контактное лицо', 'text', 200], ['phone', 'Телефон', 'tel', 60, 'после него в шапке появится «Позвонить»'], ['email', 'Эл. почта', 'email', 200]]],
    ['Договор и заметки', [['notes', 'Договор и заметки', 'textarea', 4000, 'номер и дата договора, условия, что важно знать']]]];
  const FIELDS = GROUPS.flatMap(g => g[1]);
  function paintDetails() {
    const box = $('customerPane-details'); if (!box) return;
    const c = current, edit = may();
    const field = ([k, label, type, max, hint]) => `<label class="cp-field${type === 'textarea' ? ' is-wide' : ''}"><span>${label}${k === 'name' ? '' : ' <small>необязательно</small>'}</span>${type === 'textarea' ? `<textarea name="${k}" rows="4" maxlength="${max}" ${edit ? '' : 'disabled'}>${esc(c[k] || '')}</textarea>` : `<input name="${k}" type="${type}" maxlength="${max}" value="${esc(c[k] || '')}" ${k === 'name' ? 'required' : ''} ${edit ? '' : 'disabled'}>`}${hint ? `<small class="cp-field-hint">${esc(hint)}</small>` : ''}</label>`;
    box.innerHTML = `<form id="customerForm" class="cp-form" novalidate><div class="cp-form-card">${GROUPS.map(([title, fields], i) => `<fieldset class="cp-group${i === 2 ? ' is-wide' : ''}"><legend>${title}</legend>${fields.map(field).join('')}</fieldset>`).join('')}</div>
      <p class="cp-error" id="customerFormError" role="alert"></p>${edit ? '<div class="cp-savebar"><span class="cp-save-state" id="customerFormState" role="status">' + (justSaved ? 'Сохранено' : 'Изменений нет') + '</span><span class="cp-grow"></span><button type="button" class="btn ghost" id="customerFormReset" hidden>Отмена</button><button type="submit" class="btn amber" id="customerFormSave" disabled>Сохранить</button></div>' : ''}</form>`;
    const form = $('customerForm');
    const sync = () => { justSaved = false; formDirty = FIELDS.some(([k]) => (form.elements[k].value || '').trim() !== String(c[k] || '').trim()); if ($('customerFormSave')) { $('customerFormSave').disabled = !formDirty; $('customerFormReset').hidden = !formDirty; $('customerFormState').textContent = formDirty ? 'Есть несохранённые изменения' : 'Изменений нет'; } };
    form.addEventListener('input', sync);
    form.onsubmit = event => { event.preventDefault(); void save(); };
    $('customerFormReset') && ($('customerFormReset').onclick = () => { formDirty = false; paintDetails(); });
  }
  async function save() {
    const form = $('customerForm'); if (!form || !may()) return false;
    const rec = Object.fromEntries(FIELDS.map(([k]) => [k, (form.elements[k].value || '').trim()]));
    const fail = text => { $('customerFormError').textContent = text; return false; };
    if (!rec.name) { form.elements.name.focus(); return fail('Укажите название клиента.'); }
    if (ctx.customers().some(x => x.id !== current.id && x.name.trim().toLowerCase() === rec.name.toLowerCase())) return fail('Клиент с таким названием уже есть.');
    $('customerFormSave').disabled = true; $('customerFormError').textContent = '';
    const { data: saved, error } = await sb.from('customers').update(rec).eq('id', current.id).select('*').single();
    if (error) { $('customerFormSave').disabled = false; return fail('Ошибка: ' + error.message); }
    current = { ...current, ...rec, ...(saved || {}) }; formDirty = false; justSaved = true;
    await ctx.reloadCustomers(); ctx.showToast('Реквизиты сохранены');
    render('details'); return true;
  }
  async function remove() {
    const n = points().length;
    if (n) { ctx.notify('Удалить нельзя: у клиента ' + n + ' ' + ctx.plural(n, 'объект', 'объекта', 'объектов') + '. Перенесите их другому клиенту или отвяжите.', 'err'); return; }
    if (await ctx.deleteCustomer(current.id)) { current = null; formDirty = false; ctx.goCatalog(); }
  }

  // ---------- Действия ----------
  async function pickPoint(title) {
    const pts = points();
    if (!pts.length) { ctx.notify('У клиента нет объектов. Сначала привяжите объект.', 'warn'); tabs?.select('points', { focus: true }); return null; }
    if (pts.length === 1) return pts[0].id;
    const r = await ctx.prompt(title, [{ key: 'point', label: 'Объект', type: 'select', value: pts[0].id, options: pts.map(p => ({ value: p.id, label: p.name })) }], { okText: 'Продолжить' });
    return r?.point || null;
  }
  async function createJob() { const id = await pickPoint('Для какого объекта заявка?'); if (id && await leave()) ctx.newJob(id, null); }
  async function openJob(id) { if (await leave()) ctx.openJob(id); }
  async function leave() {
    if (!formDirty || !document.querySelector('.view-customer.active')) return true;
    if (!await ctx.confirmDialog('Реквизиты клиента изменены и не сохранены.', { title: 'Уйти без сохранения?', okText: 'Уйти без сохранения', cancelText: 'Остаться', danger: true })) return false;
    formDirty = false; return true;
  }
  function selectPane(pane) { if (tabs && current) tabs.select(pane || 'overview', { notify: false }); }
  // Данные карты (точки, техника, статистика) обновились — перерисовать без перезагрузки заявок.
  function refresh() { if (!current || !document.querySelector('.view-customer.active') || formDirty) return; if (current.id !== NO_CUSTOMER) { const c = ctx.customers().find(x => x.id === current.id); if (c) current = c; } render(tabs?.value || 'overview'); void load(); }

  return { open, load, leave, selectPane, refresh, currentId: () => current?.id || null, pane: () => tabs?.value || 'overview', isDirty: () => formDirty, path: () => current ? path(tabs?.value) : 'catalog' };
}
