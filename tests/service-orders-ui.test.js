import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Window } from 'happy-dom';
import {
  ORDER_STATUS,
  ORDER_NEXT,
  orderTransitionBlocker,
  visibleTripCount,
  nextOrderStates,
  orderActionLabel,
  orderProgress,
  createServiceOrders,
} from '../src/service-orders.js';

const MANAGER_ID = '00000000-0000-4000-8000-000000000001';
const ENG_1 = '00000000-0000-4000-8000-000000000002';
const ENG_2 = '00000000-0000-4000-8000-000000000003';
const JOB_ID = '10000000-0000-4000-8000-000000000001';
const ORDER_ID = '20000000-0000-4000-8000-000000000001';
const TRIP_ID = '30000000-0000-4000-8000-000000000001';
const TRIP_ALT = '30000000-0000-4000-8000-000000000002';
const CAT_ID = '40000000-0000-4000-8000-000000000001';
const STOCK_ID = '50000000-0000-4000-8000-000000000001';

const LEGACY_TABLES = new Set(['service_order_items', 'work_catalog']);
const LEGACY_RPCS = new Set([
  'service_order_request_remainders',
  'service_order_create_with_remainders',
  'service_order_close_with_remainder',
  'service_order_work_plan_save',
  'service_order_work_part_save',
]);

function installDom() {
  const win = new Window({ url: 'https://example.test/#orders' });
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.Element = win.Element;
  globalThis.Node = win.Node;
  globalThis.Event = win.Event;
  globalThis.CustomEvent = win.CustomEvent;
  globalThis.localStorage = win.localStorage;
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  if (win.HTMLDialogElement && !win.HTMLDialogElement.prototype.showModal) {
    win.HTMLDialogElement.prototype.showModal = function showModal() {
      this.open = true;
    };
  }
  if (win.HTMLDialogElement && !win.HTMLDialogElement.prototype.close) {
    win.HTMLDialogElement.prototype.close = function close() {
      this.open = false;
      this.dispatchEvent(new win.Event('close'));
    };
  }

  document.body.innerHTML = `
    <div id="appRoot">
      <section id="jobOrders"></section>
      <section class="dp" id="plOrders">
        <header class="dp-head"><div class="dp-title"><h1>Задания</h1><p data-dp-summary></p></div>
          <div class="dp-actions"><div class="dp-view"><button type="button" data-dp-view="list" aria-pressed="true">Список</button><button type="button" data-dp-view="kanban" aria-pressed="false">Канбан</button></div>
            <span class="dp-filter"><details class="dp-menu is-sheet"><summary aria-label="Фильтры заданий"></summary><div class="dp-menu-panel">
              <select id="orderEngineer"><option value="">Все</option></select>
              <input type="checkbox" id="orderHistorical" />
              <p id="orderHistoricalNote"></p>
              <button type="button" data-dp-apply>Показать</button></div></details><b data-dp-filter-count hidden></b></span>
            <button id="orderTrash" type="button"></button>
            <button id="orderAdd" type="button">+</button></div></header>
        <div class="dp-tools"><input type="search" id="orderSearch" /><div class="dp-chips" id="orderStatusChips"></div><button id="orderScopeClear" type="button" hidden><span id="orderScopeText"></span></button></div>
        <div class="dp-body" id="orderList"></div>
      </section>
      <div class="view view-order"><div class="pane scrollp" id="orderEditor"></div></div>
    </div>
  `;
  return win;
}

function makeFixture({ status = 'assigned', worksCount = 1 } = {}) {
  const client = { id: 'client-1', name: 'ТОВ Агро', phone: '+380501112233', address: 'Харьков' };
  const job = {
    id: JOB_ID,
    number: 101,
    client_id: client.id,
    clients: client,
    equipment_id: 'eq-1',
    equipment: { id: 'eq-1', model: 'CR 32', kind: 'насос', serial: '4471' },
    title: 'Диагностика насоса',
    status: 'planned',
    scheduled_date: '2026-10-05',
    due_date: '2026-10-09',
    at_depot: false,
    owner_id: MANAGER_ID,
    curator_id: MANAGER_ID,
    assigned_engineer: ENG_1,
    engineer_ids: [ENG_1, ENG_2],
    deleted_at: null,
    notes: 'Заявка для теста',
  };
  const works = worksCount
    ? [{
        id: 'work-row-1',
        task_id: ORDER_ID,
        catalog_id: CAT_ID,
        title: 'Замена уплотнений',
        labor_hours: 6,
        crew_size: 2,
        norm_hours: 3,
        catalog_norm_hours: 3,
        norm_raised: false,
        position: 1,
        status: 'open',
        warranty: false,
        is_service: false,
        has_fact: false,
        team_ids: [ENG_1, ENG_2],
        team: [
          { id: ENG_1, full_name: 'Анна Смирнова' },
          { id: ENG_2, full_name: 'Иван Коваленко' },
        ],
        team_size: 2,
        understaffed: false,
        flag_understaffed: false,
        can_raise_norm: false,
        raise_norm_to: null,
        plan_man_hours: 6,
        effective_work_rate: 1250,
        labor_cost: 4500,
        plan_revenue: 7500,
        plan_cost: 4500,
        revision: 1,
        terms: {
          warranty: false,
          payer_profile_id: 'prof-client',
          payer_name: 'Клиент',
          special_rate: null,
          is_overridden: false,
          origin_label: 'Из задания №101',
          local: { warranty: null, payer_profile_id: null, special_rate: null, reason: '', revision: 0 },
          inherited: { warranty: false, payer_profile_id: 'prof-client', payer_name: 'Клиент', special_rate: null },
        },
        materials: [{
          id: 'mat-row-1',
          task_id: ORDER_ID,
          work_id: 'work-row-1',
          stock_id: STOCK_ID,
          title: 'Комплект уплотнений',
          unit: 'шт',
          qty_plan: 1,
          sale_price: 500,
          effective_unit_sale: 500,
          unit_cost: 300,
          plan_sale: 500,
          plan_cost: 300,
          revision: 1,
        }],
      }]
    : [];

  const summary = {
    task_id: ORDER_ID,
    chain_hours: worksCount ? 3 : 0,
    chain_person_name: worksCount ? 'Анна Смирнова' : null,
    works_count: works.length,
    done_works_count: 0,
    understaffed_count: 0,
    materials_count: worksCount ? 1 : 0,
    plan_man_hours: worksCount ? 6 : 0,
    has_warranty: false,
    has_service: false,
    works: works.map((w) => ({
      id: w.id,
      catalog_id: w.catalog_id,
      title: w.title,
      labor_hours: w.labor_hours,
      crew_size: w.crew_size,
      norm_hours: w.norm_hours,
      norm_raised: false,
      team_size: w.team_size,
      plan_man_hours: w.plan_man_hours,
      status: w.status,
      done_hours: 0,
      warranty: false,
      is_service: false,
      understaffed: false,
    })),
    materials: worksCount ? [{ id: 'mat-row-1', work_id: 'work-row-1', stock_id: STOCK_ID, title: 'Комплект уплотнений', unit: 'шт', qty_plan: 1 }] : [],
  };

  const trip = {
    id: TRIP_ID,
    number: 58,
    vehicle_label: 'IVECO #1',
    date_from: '2026-10-05',
    date_to: '2026-10-05',
    status: 'planned',
    engineer_ids: [ENG_1, ENG_2],
    owner_id: MANAGER_ID,
    curator_id: MANAGER_ID,
    deleted_at: null,
  };

  const tripAlt = {
    id: TRIP_ALT,
    number: 59,
    vehicle_label: 'RENAULT #2',
    date_from: '2026-10-06',
    date_to: '2026-10-06',
    status: 'planned',
    engineer_ids: [ENG_1],
    owner_id: MANAGER_ID,
    curator_id: MANAGER_ID,
    deleted_at: null,
    trip_service_orders: [],
  };

  const order = {
    id: ORDER_ID,
    number: 101,
    title: 'Замена уплотнений насоса',
    job_id: JOB_ID,
    seed_request_id: JOB_ID,
    status,
    work_mode: 'onsite',
    date_from: '2026-10-05',
    date_to: '2026-10-06',
    lead_engineer: ENG_1,
    engineer_ids: [ENG_1, ENG_2],
    owner_id: MANAGER_ID,
    curator_id: MANAGER_ID,
    revision: 2,
    instructions: 'Проверить давление перед стартом.',
    notes: 'Примечание задания',
    deleted_at: null,
    jobs: job,
    trip_service_orders: [{ trip_id: TRIP_ID, trips: trip }],
  };

  const catalog = [{
    id: CAT_ID,
    name: 'Замена уплотнений',
    labor_hours: 6,
    crew_size: 2,
    norm_hours: 3,
    warranty_eligible: false,
    is_service: false,
    applicable_kinds: [],
    model_ids: [],
    materials: [{ stock_id: STOCK_ID, name: 'Комплект уплотнений', unit: 'шт', qty: 1 }],
    active: true,
    revision: 1,
  }];

  const stock = [{ id: STOCK_ID, name: 'Комплект уплотнений', sku: 'SEAL-1', unit: 'шт', price: 500, cost: 300, active: true }];
  return { job, order, summary, works, trip, tripAlt, catalog, stock };
}

function createMockDb(fixture) {
  const rpcCalls = [];
  const tableReads = [];
  const summariesById = { [fixture.order.id]: structuredClone(fixture.summary) };
  const profiles = [
    { id: MANAGER_ID, full_name: 'Диспетчер Демо', role: 'admin', active: true },
    { id: ENG_1, full_name: 'Анна Смирнова', role: 'engineer', active: true },
    { id: ENG_2, full_name: 'Иван Коваленко', role: 'engineer', active: true },
  ];

  const tables = {
    service_orders: [fixture.order],
    jobs: [fixture.job],
    trips: [fixture.trip, fixture.tripAlt],
    trip_service_orders: [{ trip_id: TRIP_ID, order_id: ORDER_ID, trips: fixture.trip, service_orders: fixture.order }],
    profiles,
    stock_catalog: fixture.stock,
    service_order_comments: [],
    service_order_history: [],
    service_order_deadline_requests: [],
    job_change_requests: [],
    entity_responsibility_events: [],
    equipment: [fixture.job.equipment],
    clients: [fixture.job.clients],
  };

  const from = (table) => {
    if (LEGACY_TABLES.has(table)) throw new Error(`Forbidden legacy table query: ${table}`);
    const ops = [];
    let isSingle = false;
    const apply = (selectCols = '') => {
      if (typeof selectCols === 'string' && /\bservice_order_items\s*\(/.test(selectCols)) {
        throw new Error(`Forbidden legacy embed in select(${selectCols})`);
      }
      tableReads.push({ table, ops: [...ops] });
      let res = structuredClone(tables[table] || []);
      for (const [fn, arg1, arg2] of ops) {
        if (fn === 'eq') res = res.filter((r) => r?.[arg1] === arg2);
        else if (fn === 'neq') res = res.filter((r) => r?.[arg1] !== arg2);
        else if (fn === 'in') res = res.filter((r) => Array.isArray(arg2) && arg2.includes(r?.[arg1]));
        else if (fn === 'is') res = res.filter((r) => (arg2 === null ? r?.[arg1] == null : r?.[arg1] === arg2));
        else if (fn === 'limit') res = res.slice(0, arg1);
      }
      return isSingle ? { data: res[0] ?? null, error: null } : { data: res, error: null };
    };
    const builder = {
      _cols: '',
      select(cols = '*') {
        builder._cols = cols;
        if (String(cols).includes('service_order_items')) {
          throw new Error(`Forbidden legacy embed in select: ${cols}`);
        }
        return builder;
      },
      eq(k, v) { ops.push(['eq', k, v]); return builder; },
      neq(k, v) { ops.push(['neq', k, v]); return builder; },
      in(k, v) { ops.push(['in', k, v]); return builder; },
      is(k, v) { ops.push(['is', k, v]); return builder; },
      order() { return builder; },
      limit(n) { ops.push(['limit', n]); return builder; },
      maybeSingle() { isSingle = true; return Promise.resolve(apply(builder._cols)); },
      single() { isSingle = true; return Promise.resolve(apply(builder._cols)); },
      then(resolve, reject) { return Promise.resolve(apply(builder._cols)).then(resolve, reject); },
    };
    return builder;
  };

  const rpc = async (name, args = {}) => {
    if (LEGACY_RPCS.has(name)) throw new Error(`Forbidden legacy RPC call: ${name}`);
    rpcCalls.push({ name, args: structuredClone(args) });

    if (name === 'fin_catalog_list') {
      return { data: { currency: 'грн', items: structuredClone(fixture.catalog) }, error: null };
    }
    if (name === 'fin_task_summaries') {
      const requested = args.p_task_ids || tables.service_orders.map((o) => o.id);
      const items = {};
      for (const id of requested) {
        if (summariesById[id]) items[id] = structuredClone(summariesById[id]);
      }
      return { data: { items }, error: null };
    }
    if (name === 'fin_terms_read') {
      return {
        data: {
          scope_kind: args.p_scope_kind,
          scope_id: args.p_scope_id,
          job_id: fixture.job.id,
          task_id: args.p_scope_id,
          warranty: false,
          payer_profile_id: 'prof-client',
          payer_name: 'Клиент',
          special_rate: null,
          effective_work_rate: 1250,
          origin_label: 'Из заявки №101',
          is_overridden: false,
          local: { warranty: null, payer_profile_id: null, special_rate: null, reason: '', revision: 0 },
          inherited: { warranty: false, payer_profile_id: 'prof-client', payer_name: 'Клиент', special_rate: null },
          currency: 'грн',
          editable: true,
          hide_money: false,
          profiles: [{ id: 'prof-client', name: 'Клиент', work_rate_paid: 1250, work_rate_warranty: 0, work_rate_depot: 1000 }],
          exceptions: [],
        },
        error: null,
      };
    }
    if (name === 'fin_flow_overview') {
      const row = tables.service_orders.find(o => o.id === args.p_id) || fixture.order;
      return { data: {
        id: row.id, status: row.status, money: true, workflow: { closed: false, plan_fact: { trips: [] } }, info: { description: row.title },
        jobs: [fixture.job], works: [], trips: [], terms: {}
      }, error: null };
    }
    if (name === 'fin_task_economics_view') {
      return { data: { closed: false, plan_fact: { trips: [] } }, error: null };
    }
    if (name === 'fin_task_view') {
      const target = tables.service_orders.find((o) => o.id === args.p_task_id) || fixture.order;
      const sum = summariesById[target.id] || fixture.summary;
      return {
        data: {
          task: {
            id: target.id,
            number: target.number,
            title: target.title,
            status: target.status,
            work_mode: target.work_mode,
            date_from: target.date_from,
            date_to: target.date_to,
            job_id: target.job_id,
            revision: target.revision,
            participants: [
              { id: ENG_1, full_name: 'Анна Смирнова', is_lead: target.lead_engineer === ENG_1 },
              { id: ENG_2, full_name: 'Иван Коваленко', is_lead: target.lead_engineer === ENG_2 },
            ],
          },
          currency: 'грн',
          hide_money: false,
          editable: true,
          terms: { warranty: false, payer_profile_id: 'prof-client', payer_name: 'Клиент', special_rate: null },
          works: structuredClone(target.id === ORDER_ID ? fixture.works : []),
          chain: { hours: sum.chain_hours, person_id: ENG_1, person_name: 'Анна Смирнова' },
          totals: {
            works_count: sum.works_count,
            done_works_count: sum.done_works_count,
            understaffed_count: 0,
            duration_hours: sum.chain_hours,
            plan_man_hours: sum.plan_man_hours,
            plan_work_revenue: 7500,
            plan_work_cost: 4500,
            materials_count: sum.materials_count,
            materials_plan_sale: 500,
            materials_plan_cost: 300,
            plan_revenue_total: 8000,
            plan_cost_total: 4800,
          },
          stage: 'estimate',
          next_step: {
            stage: 'estimate',
            stage_label: 'Смета',
            title: 'Согласуйте смету и отправьте задание в работу',
            hint: 'Все работы укомплектованы',
            compact_text: 'Смета готова · 3 ч по графику',
            action: { label: 'В работу', to: 'in_progress' },
            secondary: null,
            progress: { done: 0, total: sum.works_count },
          },
          review_flags: [],
        },
        error: null,
      };
    }
    if (name === 'service_order_save_one') {
      if (args.p_id) {
        const existing = tables.service_orders.find((o) => o.id === args.p_id);
        if (existing) {
          Object.assign(existing, structuredClone(args.p_data || {}));
          existing.revision = (existing.revision ?? 0) + 1;
        }
        return { data: args.p_id, error: null };
      }
      const savedId = '20000000-0000-4000-8000-000000000099';
      const d = args.p_data || {};
      const works = (args.p_items || []).filter((i) => i.kind === 'work');
      const mats = (args.p_items || []).filter((i) => i.kind === 'material');
      const created = {
        ...fixture.order,
        id: savedId,
        number: 205,
        job_id: args.p_job || fixture.job.id,
        seed_request_id: null,
        title: d.title || 'Новое задание',
        work_mode: d.work_mode || 'onsite',
        date_from: d.date_from || null,
        date_to: d.date_to || null,
        engineer_ids: [...(d.engineer_ids || [])],
        lead_engineer: d.lead_engineer || null,
        instructions: d.instructions || '',
        status: 'draft',
        revision: 1,
        jobs: fixture.job,
        trip_service_orders: [],
      };
      tables.service_orders.push(created);
      summariesById[savedId] = {
        task_id: savedId,
        chain_hours: works.reduce((s, w) => s + Number(w.labor_hours || 0) / Number(w.crew_size || 1), 0),
        chain_person_name: null,
        works_count: works.length,
        done_works_count: 0,
        understaffed_count: 0,
        materials_count: mats.length,
        plan_man_hours: works.reduce((s, w) => s + Number(w.labor_hours || 0), 0),
        has_warranty: false,
        has_service: false,
        works: works.map((w, idx) => ({ id: `w-new-${idx}`, ...w })),
        materials: mats.map((m, idx) => ({ id: `m-new-${idx}`, ...m })),
      };
      return { data: savedId, error: null };
    }
    if (name === 'service_order_organization_save') {
      const target = tables.service_orders.find((o) => o.id === args.p_id) || fixture.order;
      target.lead_engineer = args.p_lead_engineer;
      target.engineer_ids = [...(args.p_engineer_ids || [])];
      target.date_from = args.p_date_from;
      target.date_to = args.p_date_to;
      target.revision += 1;
      return { data: target.revision, error: null };
    }
    if (name === 'entity_responsibility_assign') {
      const target = tables.service_orders.find((o) => o.id === args.p_id) || fixture.order;
      target[args.p_field + '_id'] = args.p_person;
      target.revision += 1;
      return { data: { owner_id: target.owner_id, curator_id: target.curator_id }, error: null };
    }
    if (name === 'service_order_deadline_propose') {
      const row = {
        id: 'deadline-req-1',
        order_id: args.p_order,
        proposed_date_to: args.p_date_to,
        reason: args.p_reason,
        status: 'open',
        created_by: ENG_2,
        created_at: '2026-10-05T10:00:00Z',
        decided_by: null,
        decision_note: null,
      };
      tables.service_order_deadline_requests.push(row);
      return { data: row.id, error: null };
    }
    if (name === 'service_order_transition') {
      fixture.order.status = args.p_to;
      fixture.order.revision += 1;
      return { data: { id: fixture.order.id, status: args.p_to, revision: fixture.order.revision }, error: null };
    }
    return { data: { ok: true }, error: null };
  };

  return { db: { from, rpc }, rpcCalls, tableReads, tables };
}

function makeServiceOrders(db, overrides = {}) {
  const notifications = [];
  const viewChanges = [];
  const openTrip = vi.fn();
  const api = createServiceOrders({
    db: () => db,
    canWrite: () => true,
    role: () => 'admin',
    profiles: () => [
      { id: MANAGER_ID, full_name: 'Диспетчер Демо', role: 'admin', active: true },
      { id: ENG_1, full_name: 'Анна Смирнова', role: 'engineer', active: true },
      { id: ENG_2, full_name: 'Иван Коваленко', role: 'engineer', active: true },
    ],
    userId: () => MANAGER_ID,
    ensureRefs: async () => {},
    isPhone: () => false,
    wireDrag: () => {},
    notify: (msg, kind) => notifications.push({ msg, kind }),
    preparePhoto: async (f) => f,
    showBoard: () => {},
    showOrder: () => {},
    afterOrderResult: () => {},
    onAfterTransition: () => {},
    onOrderViewChange: () => viewChanges.push(api.cardLocation()),
    openJob: () => {},
    openTrip,
    openJournalTrip: () => {},
    cardOrigin: () => null,
    returnToCard: () => {},
    recordTripResult: () => {},
    canManageTrip: () => true,
    tripStatus: (s) => s,
    confirm: async () => true,
    beforeOpen: async () => true,
    confirmLeave: async () => true,
    reason: async () => 'Тестовая причина',
    ...overrides,
  });
  return { api, notifications, viewChanges, openTrip };
}

const flush = () => new Promise((r) => setTimeout(r, 20));

describe('service-orders Stage 4 UI & pure helpers', () => {
  beforeEach(() => {
    installDom();
  });

  it('enforces Stage 4 orderTransitionBlocker using fin_summary works count and active trips', () => {
    const base = {
      lead_engineer: ENG_1,
      engineer_ids: [ENG_1],
      date_from: '2026-10-05',
      date_to: '2026-10-06',
      fin_summary: { works_count: 1, works: [{ id: 'w1' }] },
      trip_service_orders: [],
    };
    expect(ORDER_STATUS.assigned).toBeTruthy();
    expect(ORDER_NEXT.assigned).toContain('in_progress');
    expect(orderTransitionBlocker(base, 'in_progress')).toBe('');
    expect(orderTransitionBlocker({ ...base, lead_engineer: null }, 'in_progress')).toBeTruthy();
    expect(orderTransitionBlocker({ ...base, engineer_ids: [] }, 'in_progress')).toBeTruthy();
    expect(orderTransitionBlocker({ ...base, date_from: null }, 'in_progress')).toBeTruthy();
    expect(orderTransitionBlocker({ ...base, fin_summary: { works_count: 0, works: [] } }, 'in_progress')).toBeTruthy();

    expect(orderTransitionBlocker({ ...base, fin_summary: { works: [{ id: 'w1' }] } }, 'completed')).toBe('');
    expect(orderTransitionBlocker({ ...base, fin_summary: { works_count: 0 } }, 'completed')).toBeTruthy();

    expect(orderTransitionBlocker({
      ...base,
      trip_service_orders: [{ trip_id: TRIP_ID, trips: { status: 'planned', deleted_at: null } }],
    }, 'cancelled')).toBeTruthy();
    expect(orderTransitionBlocker({
      ...base,
      trip_service_orders: [{ trip_id: TRIP_ID, trips: { status: 'cancelled', deleted_at: null } }],
    }, 'cancelled')).toBe('');
    expect(visibleTripCount({
      trip_service_orders: [
        { trips: { status: 'planned', deleted_at: null } },
        { trips: { status: 'done', deleted_at: '2026-10-05T10:00:00Z' } },
      ],
    })).toBe(1);
    expect(nextOrderStates('assigned', true)).toEqual(ORDER_NEXT.assigned);
    expect(orderActionLabel('assigned', 'in_progress')).toBeTruthy();
  });

  it('computes orderProgress from Stage 4 fin_summary works counts and hours', () => {
    const empty = orderProgress({ works_count: 0, done_works_count: 0, works: [] });
    const half = orderProgress({
      works_count: 2,
      done_works_count: 1,
      works: [
        { id: 'w1', plan_man_hours: 4, status: 'done', done_hours: 4 },
        { id: 'w2', plan_man_hours: 6, status: 'open', done_hours: 0 },
      ],
    });
    expect(empty).toBeTruthy();
    expect(half).toBeTruthy();
  });

  it('renders the board as a list and a kanban and filters by search and engineer', async () => {
    const fixture = makeFixture();
    const { db } = createMockDb(fixture);
    const { api } = makeServiceOrders(db);
    api.init();
    await api.board();
    await flush();

    expect(document.getElementById('orderList').textContent).toContain('Замена уплотнений насоса');
    // Список по шаблону раздела: номер и название — ссылка, статус, даты, команда, заявка.
    const list = document.getElementById('orderList');
    expect(list.querySelector('table.dp-table')).toBeTruthy();
    expect(document.querySelector('#plOrders [data-dp-summary]').textContent).toMatch(/^1 задание/);
    expect(document.querySelector('#orderStatusChips [data-dp-chip=all]').textContent).toContain('1');

    document.querySelector('[data-dp-view=kanban]').click();
    await flush();
    expect(list.querySelector('.dp-board .dp-col[data-kst=assigned] .dp-kc')).toBeTruthy();
    expect(list.textContent).toContain('Замена уплотнений насоса');
    document.querySelector('[data-dp-view=list]').click();
    await flush();

    const search = document.getElementById('orderSearch');
    search.value = 'Несуществующее';
    search.dispatchEvent(new Event('input'));
    await flush();
    expect(document.getElementById('orderList').textContent).not.toContain('Замена уплотнений насоса');
    search.value = '';
    search.dispatchEvent(new Event('input'));
    await flush();

    const eng = document.getElementById('orderEngineer');
    eng.value = ENG_1;
    eng.dispatchEvent(new Event('change'));
    await flush();
    expect(document.getElementById('orderList').textContent).toContain('Замена уплотнений насоса');
  });

  it('renders requestPanel task preview and task table using fin_summary without legacy queries', async () => {
    const fixture = makeFixture();
    const { db, rpcCalls } = createMockDb(fixture);
    const { api } = makeServiceOrders(db);
    api.init();

    await api.requestPanel(JOB_ID);
    await flush();

    const host = document.getElementById('jobOrders');
    expect(host.textContent).toContain('Замена уплотнений насоса');
    expect(host.textContent).toContain('Замена уплотнений');
    expect(host.querySelector('[data-order-new]')).toBeTruthy();
    expect(rpcCalls.some((c) => c.name === 'fin_task_summaries')).toBe(true);
    expect(rpcCalls.some((c) => LEGACY_RPCS.has(c.name))).toBe(false);
  });

  it('mounts mountTaskEstimate on saved tasks, handles pane navigation and openOrganization (p_items: [])', async () => {
    const fixture = makeFixture();
    const { db, rpcCalls } = createMockDb(fixture);
    const { api } = makeServiceOrders(db);
    api.init();

    await api.open(ORDER_ID);
    await flush();
    await flush();

    const editor = document.getElementById('orderEditor');
    expect(editor.querySelector('#orderTaskEstimateHost[data-fin-surface]')).toBeTruthy();
    expect(editor.querySelector('.lf-summary').hidden).toBe(false);
    expect(editor.querySelectorAll('.workflow-overview-state')).toHaveLength(1);
    expect(editor.querySelector('[data-fin-terms]')).toBeNull();
    expect(rpcCalls.filter(call => call.name === 'fin_flow_overview')).toHaveLength(1);
    expect(rpcCalls.filter(call => ['fin_task_economics_view','fin_task_view','fin_terms_read'].includes(call.name))).toHaveLength(0);
    expect(editor.textContent).toContain('Замена уплотнений');

    await api.selectPane('scope');
    await flush();
    expect(api.cardLocation().pane).toBe('scope');
    expect(rpcCalls.some((c) => c.name === 'fin_task_view' && c.args.p_task_id === ORDER_ID)).toBe(true);

    await api.selectPane('overview');
    await flush();
    expect(api.cardLocation().pane).toBe('overview');

    const editDataBtn = document.getElementById('orderEditData');
    expect(editDataBtn).toBeTruthy();
    expect(editDataBtn.hidden).toBe(false);
    editDataBtn.click();
    await flush();

    const dialog = document.querySelector('dialog.entity-panel-dialog');
    expect(dialog).toBeTruthy();
    const planTitle = dialog.querySelector('#orderPlanTitle');
    expect(planTitle).toBeTruthy();
    planTitle.value = 'Обновлённое название';
    planTitle.dispatchEvent(new Event('input'));
    dialog.querySelector('[data-entity-save]').click();
    await flush();
    await flush();

    const saveCall = rpcCalls.find((c) => c.name === 'service_order_save_one' && c.args.p_id === ORDER_ID);
    expect(saveCall).toBeTruthy();
    expect(saveCall.args.p_items).toEqual([]);
    expect(saveCall.args.p_data.title).toBe('Обновлённое название');
  });

  it('creates new tasks via service_order_save_one with catalog_id, stock_id, labor_hours, crew_size, qty_plan', async () => {
    const fixture = makeFixture();
    const { db, rpcCalls } = createMockDb(fixture);
    const { api } = makeServiceOrders(db);
    api.init();

    await api.open(null, JOB_ID);
    await flush();
    await flush();

    const titleEl = document.getElementById('orderTitle');
    expect(titleEl).toBeTruthy();
    titleEl.value = 'Новое сметное задание';
    titleEl.dispatchEvent(new Event('input'));

    document.getElementById('orderItemAdd').click();
    await flush();
    const catSel = document.querySelector('#orderItems [data-i-catalog]');
    expect(catSel).toBeTruthy();
    catSel.value = CAT_ID;
    catSel.dispatchEvent(new Event('change'));
    await flush();

    document.getElementById('orderMaterialAdd').click();
    await flush();
    const stockSel = document.querySelector('#orderItems [data-i-stock]');
    expect(stockSel).toBeTruthy();
    stockSel.value = STOCK_ID;
    stockSel.dispatchEvent(new Event('change'));
    await flush();
    const qtyEl = document.querySelector('#orderItems [data-i-qty]');
    qtyEl.value = '2';
    qtyEl.dispatchEvent(new Event('input'));

    document.getElementById('orderSave').click();
    await flush();
    await flush();

    const createCall = rpcCalls.find((c) => c.name === 'service_order_save_one' && c.args.p_id === null);
    expect(createCall).toBeTruthy();
    expect(createCall.args.p_items).toHaveLength(2);
    const workItem = createCall.args.p_items.find((i) => i.kind === 'work');
    const matItem = createCall.args.p_items.find((i) => i.kind === 'material');
    expect(workItem).toEqual({
      kind: 'work',
      catalog_id: CAT_ID,
      title: 'Замена уплотнений',
      labor_hours: 6,
      crew_size: 2,
      billable: true,
      billable_reason: '',
    });
    expect(workItem).not.toHaveProperty('work_catalog_id');
    expect(workItem).not.toHaveProperty('planned_qty');
    expect(matItem).toEqual({
      kind: 'material',
      stock_id: STOCK_ID,
      title: 'Комплект уплотнений',
      unit: 'шт',
      qty_plan: 2,
    });
  });

  it('supports responsibility handoff, engineer deadline proposal, and existing trip linking', async () => {
    const fixture = makeFixture();
    const { db, rpcCalls } = createMockDb(fixture);

    // 1. Responsibility handoff + trip linking as manager
    const mgr = makeServiceOrders(db);
    mgr.api.init();
    await mgr.api.open(ORDER_ID);
    await flush();

    const respForm = document.querySelector('#orderResponsibility form.responsibility-form');
    expect(respForm).toBeTruthy();
    respForm.elements.field.value = 'curator';
    respForm.elements.person.value = ENG_1;
    respForm.elements.reason.value = 'Передаю кураторство ведущему инженеру';
    respForm.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    await flush();
    const respCall = rpcCalls.find((c) => c.name === 'entity_responsibility_assign');
    expect(respCall).toBeTruthy();
    expect(respCall.args.p_kind).toBe('order');
    expect(respCall.args.p_id).toBe(ORDER_ID);
    expect(respCall.args.p_person).toBe(ENG_1);

    document.getElementById('orderTripExisting').click();
    await flush();
    await flush();
    const pickTripBtn = document.querySelector(`[data-existing-trip="${TRIP_ALT}"]`);
    expect(pickTripBtn).toBeTruthy();
    pickTripBtn.click();
    await flush();
    expect(mgr.openTrip).toHaveBeenCalledWith(TRIP_ALT, { includeOrderId: ORDER_ID });

    // 2. Engineer deadline proposal
    const eng = makeServiceOrders(db, {
      canWrite: () => false,
      role: () => 'engineer',
      userId: () => ENG_2,
    });
    eng.api.init();
    await eng.api.open(ORDER_ID);
    await flush();
    const dateInput = document.getElementById('orderDeadlineDate');
    const reasonInput = document.getElementById('orderDeadlineReason');
    expect(dateInput).toBeTruthy();
    dateInput.value = '2026-10-12';
    reasonInput.value = 'Нужен дополнительный день на опрессовку';
    document.getElementById('orderDeadlineSend').click();
    await flush();
    await flush();

    const deadlineCall = rpcCalls.find((c) => c.name === 'service_order_deadline_propose');
    expect(deadlineCall).toBeTruthy();
    expect(deadlineCall.args.p_order).toBe(ORDER_ID);
    expect(deadlineCall.args.p_date_to).toBe('2026-10-12');
  });
});
