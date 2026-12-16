import { describe, expect, it, vi } from 'vitest';
import { Window } from 'happy-dom';
import {
  createCircleRouter,
  haversineRoundTrip,
  parseCircleOrsGeojson
} from '../src/fin/circle-router.js';
import { mountTripPlan, renderTaskCirclesReadOnly } from '../src/fin/trip-plan.js';

function makeTripView(overrides = {}) {
  return {
    trip_id: 'trip-58',
    role: 'admin',
    hide_money: false,
    currency: 'грн',
    status: 'planned',
    state: 'draft',
    stage: 'draft',
    editable: true,
    can_launch: false,
    can_replan: false,
    revision: 1,
    plan_version: 1,
    launched_at: null,
    launched_by: null,
    vehicle_confirmed: false,
    vehicle_id: 'veh-1',
    vehicle_label: 'Iveco Daily · AX1234AA',
    date_from: '2026-11-16',
    date_to: '2026-11-17',
    people_count: 2,
    days: 2,
    nights: 1,
    depot: { id: 'depot-a', name: 'Депо Харків', lat: 49.98, lng: 36.2 },
    attached_tasks: [
      {
        task_id: 'task-202',
        task_number: 202,
        task_title: 'Ремонт гидронасоса',
        client_name: 'КП «Водоканал»',
        work_date: '2026-11-16',
        site_lat: 49.99,
        site_lng: 36.23,
        has_circle: true
      }
    ],
    route_km: 120,
    route_drive_h: 2.5,
    router_km_sum: 336,
    km_savings: 216,
    active_circle_count: 2,
    cost_rates: {
      valid_from: '2026-01-01',
      km_cost: 18,
      day_cost: 360,
      night_cost: 900,
      labor_cost: 350
    },
    plan_income: { km: 3142, per_diem: 3100, lodging: 3600, total: 15208 },
    plan_cost: { days: 2, nights: 1, people_count: 2, km: 2160, per_diem: 1440, lodging: 1800, total: 5400 },
    circles: [
      {
        id: 'circle-202',
        trip_id: 'trip-58',
        task_id: 'task-202',
        task_number: 202,
        task_title: 'Ремонт гидронасоса',
        client_name: 'КП «Водоканал»',
        ordinal: 1,
        state: 'draft',
        plan_version: 1,
        revision: 1,
        work_ids: ['w-seal', 'w-test'],
        works: [
          { id: 'w-seal', title: 'Замена уплотнения', norm_hours: 6, labor_hours: 12, crew_size: 2, status: 'planned', selected: true },
          { id: 'w-test', title: 'Испытание под давлением', norm_hours: 3, labor_hours: 3, crew_size: 1, status: 'planned', selected: true }
        ],
        work_date: '2026-11-16',
        route_km: 90,
        drive_hours: 0.726,
        work_hours: 9,
        people_count: 2,
        days: 3,
        nights: 2,
        departure_local: '2026-11-15T15:16',
        return_local: '2026-11-17T07:44',
        duration_hours: 40.452,
        layout_pieces: [
          { date: '2026-11-15', kind: 'drive', start_h: 15.274, end_h: 16, hours: 0.726 },
          { date: '2026-11-16', kind: 'work', start_h: 7, end_h: 16, hours: 9 },
          { date: '2026-11-17', kind: 'return', start_h: 7, end_h: 7.726, hours: 0.726 }
        ],
        route_source: 'ors',
        site_lat: 49.99,
        site_lng: 36.23,
        warranty: true,
        payer_profile_id: 'tp-warranty',
        payer_name: 'Гарантийный отдел',
        rates: { km_rate: 16, day_rate: 360, night_rate: 900 },
        income: { km: 1440, per_diem: 2160, lodging: 3600, total: 7200 },
        share_km_pct: 26.79,
        share_duration_pct: 77.17,
        plan_cost_split: { km: 578.66, per_diem: 1111.25, lodging: 1389.06, total: 3078.97 },
        cancel_reason: null,
        cancelled_at: null,
        fixed_at: null
      }
    ],
    history: [],
    stage_meta: {
      stage: 'draft',
      label: 'Подготовка плана выезда',
      next_title: 'Подтвердите выбранную машину',
      next_hint: 'Подтверждение автомобиля нужно для расчёта плановой себестоимости км и запуска.',
      compact_text: 'Подготовка плана выезда · Приход 15208 грн · Себестоимость 5400 грн'
    },
    ...overrides
  };
}

function makeCircleTermsPayload(scopeId, overrides = {}) {
  return {
    scope_kind: 'circle',
    scope_id: scopeId,
    warranty: true,
    payer_profile_id: 'tp-warranty',
    payer_name: 'Гарантийный отдел',
    origin_label: 'Из гарантийных работ круга',
    is_overridden: false,
    currency: 'грн',
    editable: true,
    hide_money: false,
    local: { warranty: null, payer_profile_id: null, special_rate: null, reason: '', revision: 0 },
    inherited: { warranty: true, payer_profile_id: 'tp-warranty', payer_name: 'Гарантийный отдел', special_rate: null },
    profiles: [{ id: 'tp-warranty', name: 'Гарантийный отдел' }],
    exceptions: [],
    ...overrides
  };
}

describe('circle-router', () => {
  it('parses ORS 3-point route as round-trip km and one-way drive_hours', () => {
    const parsed = parseCircleOrsGeojson({
      features: [{
        properties: {
          summary: { distance: 90000, duration: 5400 },
          segments: [{ duration: 2614 }, { duration: 2786 }]
        }
      }]
    });
    expect(parsed.route_km).toBe(90);
    expect(parsed.drive_hours).toBe(0.726);
    expect(parsed.route_source).toBe('ors');
  });

  it('caches ORS route results, respects force recalculation, and falls back to haversine on error', async () => {
    const depot = { lat: 49.98, lng: 36.2 };
    const site = { lat: 49.99, lng: 36.6 };
    const routePair = vi.fn(async () => ({ route_km: 84.5, drive_hours: 0.912, route_source: 'ors' }));
    const router = createCircleRouter({ routePair });

    const r1 = await router.routeCircle(depot, site);
    const r2 = await router.routeCircle(depot, site);
    const r3 = await router.routeCircle(depot, site, { force: true });

    expect(r1).toMatchObject({ route_km: 84.5, drive_hours: 0.912, route_source: 'ors', cached: false });
    expect(r2).toMatchObject({ route_km: 84.5, drive_hours: 0.912, cached: true });
    expect(r3).toMatchObject({ route_km: 84.5, drive_hours: 0.912, cached: false });
    expect(routePair).toHaveBeenCalledTimes(2);

    const failingRouter = createCircleRouter({
      routePair: async () => { throw new Error('ORS 502'); }
    });
    const fallback = await failingRouter.routeCircle(depot, site);
    expect(fallback.route_source).toBe('haversine');
    expect(fallback.route_km).toBeGreaterThan(0);
    expect(fallback.drive_hours).toBeGreaterThan(0);
    expect(fallback.fallback_reason).toContain('ORS 502');

    const empty = haversineRoundTrip(depot, null);
    expect(empty).toEqual({ route_km: 0, drive_hours: 0, route_source: 'haversine' });
  });
});

describe('trip-plan UI', () => {
  it('renders admin draft KPIs, expands circle with payment terms, confirms vehicle, and launches trip', async () => {
    const win = new Window();
    vi.stubGlobal('document', win.document);
    try {
      let current = makeTripView({ revision: 9 });
      const calls = [];
      const db = {
        rpc: vi.fn(async (name, args) => {
          calls.push([name, args]);
          if (name === 'fin_trip_view') return { data: current, error: null };
          if (name === 'fin_terms_read') return { data: makeCircleTermsPayload(args.p_scope_id), error: null };
          if (name === 'fin_trip_plan_save') {
            current = makeTripView({
              revision: current.revision + 1,
              vehicle_confirmed: true,
              stage: 'ready_to_launch',
              can_launch: true,
              stage_meta: { ...current.stage_meta, stage: 'ready_to_launch', label: 'Готов к запуску' }
            });
            return { data: current, error: null };
          }
          if (name === 'fin_launch_group' && !args.p_operation_id) {
            return { data: {
              token: 'check-58', revision: current.revision, number: 58,
              count: 1, vehicle: 'Iveco Daily', problems: [], crew: [],
              jobs: [{ id: 'job-1', number: 1, status: 'planned' }],
              tasks: [{ id: 'task-202', job_id: 'job-1', number: 202, status: 'assigned',
                title: 'Ремонт', lead: 'eng-1', person: 'Инженер' }]
            }, error: null };
          }
          if (name === 'fin_launch_group' && args.p_operation_id) {
            current = makeTripView({
              revision: current.revision + 1,
              status: 'in_progress',
              state: 'running',
              stage: 'running',
              editable: false,
              can_launch: false,
              can_replan: true,
              vehicle_confirmed: true,
              launched_at: '2026-11-15T15:00:00Z',
              circles: [{ ...current.circles[0], state: 'fixed', revision: 2 }],
              history: [{ id: 'h-1', plan_version: 1, kind: 'launch', reason: 'Запуск выезда', created_at: '2026-11-15T15:00:00Z' }],
              stage_meta: { ...current.stage_meta, stage: 'running', label: 'Выезд в работе' }
            });
            return { data: {status: 'started', count: 1}, error: null };
          }
          if (name === 'fin_circle_save') {
            current = makeTripView({
              revision: current.revision + 1,
              circles: [{ ...current.circles[0], route_km: args.p_data.route_km, drive_hours: args.p_data.drive_hours, revision: 2 }]
            });
            return { data: current, error: null };
          }
          return { data: null, error: { message: `Unexpected rpc ${name}` } };
        })
      };

      const router = createCircleRouter({
        routePair: async () => ({ route_km: 92, drive_hours: 0.75, route_source: 'ors' })
      });
      const host = win.document.createElement('div');
      const onOpenTask = vi.fn();
      const onTripChanged = vi.fn();

      const inst = mountTripPlan({
        root: host,
        db,
        tripId: 'trip-58',
        circleRouter: router,
        availableTasks: [{ id: 'task-207', number: 207, title: 'Попутная' }],
        vehicles: [{ id: 'veh-1', label: 'Iveco Daily · AX1234AA' }],
        onOpenTask,
        onTripChanged
      });

      await inst.load();

      expect(host.hasAttribute('data-fin-surface')).toBe(true);
      expect(host.textContent).toMatch(/120.*км/);
      expect(host.textContent).toMatch(/336.*км/);
      expect(host.textContent).toMatch(/15[\s\u00a0]208/);
      expect(host.textContent).toMatch(/5[\s\u00a0]400/);
      expect(host.textContent).toMatch(/7[\s\u00a0]200/);
      expect(host.textContent).toMatch(/26[.,]79/);
      expect(host.textContent).toMatch(/77[.,]17/);

      host.querySelector('[data-fin-action="toggle-circle"][data-fin-circle="circle-202"]').click();
      await vi.waitFor(() => expect(host.querySelector('[data-fin-circle-detail="circle-202"]')).toBeTruthy());
      await vi.waitFor(() => expect(host.querySelector('[data-fin-circle-terms="circle-202"]').textContent).toContain('Платёжные условия'));
      expect(host.querySelector('.fin-layout-list').textContent).toContain('Дорога к объекту');

      host.querySelector('[data-fin-action="circle-route-ors"]').click();
      await vi.waitFor(() => expect(calls.some(([n]) => n === 'fin_circle_save')).toBe(true));

      expect(calls.find(([n]) => n === 'fin_circle_save')[1].p_revision).toBe(1);
      host.querySelector('[data-fin-action="confirm-vehicle"]').click();
      await vi.waitFor(() => expect(host.querySelector('[data-fin-action="launch-trip"]').disabled).toBe(false));

      host.querySelector('[data-fin-action="launch-trip"]').click();
      await vi.waitFor(() => expect(win.document.querySelector('dialog[open]')).toBeTruthy());
      const dialog = win.document.querySelector('dialog[open]');
      expect(dialog.textContent).toContain('№202');
      expect(calls.filter(([n]) => n === 'fin_launch_group')).toHaveLength(1);
      expect(current.state).toBe('draft');
      dialog.querySelector('input[type=checkbox]').click();
      dialog.querySelector('button[type=submit]').click();
      await vi.waitFor(() => expect(host.textContent).toContain('Выезд в работе'));
      expect(calls.filter(([n]) => n === 'fin_launch_group')).toHaveLength(2);
      expect(calls.find(([n, a]) => n === 'fin_launch_group' && a.p_operation_id)[1])
        .toMatchObject({p_trip:'trip-58',p_token:'check-58',p_assignments:{}});
      expect(host.textContent).toContain('Запуск выезда');
      expect(host.querySelector('[data-fin-action="open-panel"][data-fin-panel="add-running"]')).toBeTruthy();
      expect(host.querySelector('[data-fin-action="open-panel"][data-fin-panel="replan"]')).toBeTruthy();
      expect(host.querySelector('[data-fin-action="circle-cancel"]')).toBeTruthy();
      expect(onTripChanged).toHaveBeenCalled();

      host.querySelector('[data-fin-action="open-task"]').click();
      expect(onOpenTask).toHaveBeenCalledWith('task-202');

      inst.destroy();
      expect(host.innerHTML).toBe('');
    } finally {
      vi.unstubAllGlobals();
      await win.happyDOM.close();
    }
  });

  it('supports running trip actions: add running circle, validate/cancel circle, and replan', async () => {
    const win = new Window();
    try {
      let current = makeTripView({
        status: 'in_progress',
        state: 'running',
        stage: 'running',
        editable: false,
        can_launch: false,
        can_replan: true,
        vehicle_confirmed: true,
        launched_at: '2026-11-15T15:00:00Z',
        circles: [{ ...makeTripView().circles[0], state: 'fixed', revision: 2 }],
        history: [{ id: 'h-1', plan_version: 1, kind: 'launch', reason: 'Запуск выезда', created_at: '2026-11-15T15:00:00Z' }],
        stage_meta: { stage: 'running', label: 'Выезд в работе', next_title: 'План зафиксирован', next_hint: '', compact_text: 'В работе' }
      });

      const db = {
        rpc: vi.fn(async (name, args) => {
          if (name === 'fin_trip_view') return { data: current, error: null };
          if (name === 'fin_terms_read') return { data: makeCircleTermsPayload(args.p_scope_id, { editable: false }), error: null };
          if (name === 'fin_circle_add_running') {
            const addedCircle = {
              ...makeTripView().circles[0],
              id: 'circle-207',
              task_id: args.p_task_id,
              task_number: 207,
              task_title: 'Попутная',
              ordinal: 2,
              state: 'fixed',
              route_km: 40,
              drive_hours: 0.4,
              revision: 1
            };
            current = makeTripView({
              ...current,
              revision: current.revision + 1,
              circles: [...current.circles, addedCircle],
              history: [{ id: 'h-2', plan_version: 1, kind: 'add_circle', reason: args.p_data.reason || 'Попутное', created_at: '2026-11-16T08:00:00Z' }, ...current.history]
            });
            return { data: current, error: null };
          }
          if (name === 'fin_circle_cancel') {
            current = makeTripView({
              ...current,
              revision: current.revision + 1,
              circles: current.circles.map(c => c.id === args.p_circle_id ? { ...c, state: 'cancelled', cancel_reason: args.p_reason } : c),
              history: [{ id: 'h-3', plan_version: 1, kind: 'cancel_circle', reason: args.p_reason, created_at: '2026-11-16T09:00:00Z' }, ...current.history]
            });
            return { data: current, error: null };
          }
          if (name === 'fin_replan') {
            current = makeTripView({
              ...current,
              plan_version: 2,
              revision: current.revision + 1,
              history: [{ id: 'h-4', plan_version: 2, kind: 'replan', reason: args.p_reason, created_at: '2026-11-16T10:00:00Z' }, ...current.history]
            });
            return { data: current, error: null };
          }
          return { data: null, error: { message: `Unexpected rpc ${name}` } };
        })
      };

      const host = win.document.createElement('div');
      const inst = mountTripPlan({
        root: host,
        db,
        tripId: 'trip-58',
        availableTasks: [{ id: 'task-207', number: 207, title: 'Попутная' }]
      });
      await inst.load();

      // Add running circle
      host.querySelector('[data-fin-action="open-panel"][data-fin-panel="add-running"]').click();
      const addPanel = host.querySelector('[data-fin-trip-panel="add-running"]');
      addPanel.querySelector('[name="task_id"]').value = 'task-207';
      addPanel.querySelector('[name="reason"]').value = 'По пути';
      addPanel.querySelector('[data-fin-action="submit-add-running"]').click();
      await vi.waitFor(() => expect(host.querySelector('[data-fin-circle-row="circle-207"]')).toBeTruthy());
      expect(host.textContent).toContain('Добавление задания на ходу');

      // Expand & test cancel reason validation then actual cancel
      host.querySelector('[data-fin-action="toggle-circle"][data-fin-circle="circle-207"]').click();
      const detail = host.querySelector('[data-fin-circle-detail="circle-207"]');
      expect(detail.querySelector('[data-fin-action="circle-save"]')).toBeNull();
      detail.querySelector('[data-fin-action="circle-cancel"]').click();
      expect(detail.querySelector('[data-fin-error="reason"]').hidden).toBe(false);

      detail.querySelector('[data-fin-cancel-reason="circle-207"]').value = 'Клиент перенёс заявку';
      detail.querySelector('[data-fin-action="circle-cancel"]').click();
      await vi.waitFor(() => expect(host.textContent).toContain('Отмена круга'));

      // Replan
      host.querySelector('[data-fin-action="open-panel"][data-fin-panel="replan"]').click();
      const repPanel = host.querySelector('[data-fin-trip-panel="replan"]');
      repPanel.querySelector('[name="reason"]').value = 'Продлили выезд на день';
      repPanel.querySelector('[data-fin-action="submit-replan"]').click();
      await vi.waitFor(() => expect(host.textContent).toContain('v2'));
      expect(host.textContent).toContain('Перепланирование');
    } finally {
      await win.happyDOM.close();
    }
  });

  it('masks all money fields, payment terms, and edit controls for engineers (hide_money: true)', async () => {
    const win = new Window();
    try {
      const engView = makeTripView({
        role: 'engineer',
        hide_money: true,
        editable: false,
        can_launch: false,
        can_replan: false,
        cost_rates: { valid_from: null, km_cost: null, day_cost: null, night_cost: null, labor_cost: null },
        plan_income: { km: null, per_diem: null, lodging: null, total: null },
        plan_cost: { days: 2, nights: 1, people_count: 2, km: null, per_diem: null, lodging: null, total: null },
        circles: [
          {
            ...makeTripView().circles[0],
            rates: { km_rate: null, day_rate: null, night_rate: null },
            income: { km: null, per_diem: null, lodging: null, total: null },
            plan_cost_split: { km: null, per_diem: null, lodging: null, total: null }
          }
        ],
        stage_meta: {
          stage: 'draft',
          label: 'Подготовка плана выезда',
          next_title: '',
          next_hint: '',
          compact_text: 'Подготовка плана выезда · 1 кругов · 120 км'
        }
      });
      const db = { rpc: vi.fn(async () => ({ data: engView, error: null })) };
      const host = win.document.createElement('div');
      const inst = mountTripPlan({ root: host, db, tripId: 'trip-58' });
      await inst.load();

      expect(host.textContent).not.toContain('грн');
      expect(host.textContent).toMatch(/120.*км/);
      expect(host.textContent).toMatch(/77[.,]17/);
      expect(host.querySelector('[data-fin-action="launch-trip"]')).toBeNull();
      expect(host.querySelector('[data-fin-action="confirm-vehicle"]')).toBeNull();

      host.querySelector('[data-fin-action="toggle-circle"][data-fin-circle="circle-202"]').click();
      await vi.waitFor(() => expect(host.querySelector('[data-fin-circle-detail="circle-202"]')).toBeTruthy());
      expect(host.querySelector('[data-fin-circle-terms]')).toBeNull();
      expect(host.querySelector('[data-fin-action="circle-cancel"]')).toBeNull();
      expect(host.textContent).not.toContain('грн');
    } finally {
      await win.happyDOM.close();
    }
  });

  it('renders read-only task circles list and masks money when hideMoney is true', async () => {
    const win = new Window();
    try {
      const host = win.document.createElement('div');
      const onOpenTrip = vi.fn();
      const empty = renderTaskCirclesReadOnly({ root: host, circles: [] });
      expect(host.textContent).toContain('ещё не спланированы');
      empty.destroy();

      const circles = [
        {
          circle_id: 'c-1',
          trip_id: 'trip-58',
          trip_date_from: '2026-11-16',
          trip_date_to: '2026-11-17',
          state: 'fixed',
          plan_version: 1,
          route_km: 90,
          drive_hours: 0.726,
          work_hours: 9,
          days: 3,
          nights: 2,
          departure_local: '2026-11-15T15:16',
          return_local: '2026-11-17T07:44',
          route_source: 'ors',
          warranty: true,
          payer_name: 'Гарантийный отдел',
          income: { total: 7200 },
          share_km_pct: 26.79,
          share_duration_pct: 77.17,
          plan_cost_split: { total: 3078.97 }
        }
      ];

      renderTaskCirclesReadOnly({ root: host, circles, hideMoney: false, currency: 'грн', onOpenTrip });
      expect(host.textContent).toMatch(/7[\s\u00a0]200/);
      expect(host.textContent).toContain('Гарантийный отдел');
      host.querySelector('[data-fin-action="open-trip"]').click();
      expect(onOpenTrip).toHaveBeenCalledWith('trip-58');

      renderTaskCirclesReadOnly({ root: host, circles, hideMoney: true, currency: 'грн', onOpenTrip });
      expect(host.textContent).not.toContain('грн');
      expect(host.textContent).toMatch(/77[.,]17/);
    } finally {
      await win.happyDOM.close();
    }
  });
});
