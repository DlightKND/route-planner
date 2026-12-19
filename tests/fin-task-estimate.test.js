import { describe, expect, it, vi } from 'vitest';
import { Window } from 'happy-dom';
import { applySituation } from '../src/fin/situation.js';
import { fetchTaskSummaries, mountTaskEstimate } from '../src/fin/task-estimate.js';

function makeView(overrides = {}) {
  return {
    task: {
      id: 'task-202',
      number: 202,
      title: 'Ремонт гидронасоса',
      status: 'in_progress',
      work_mode: 'onsite',
      participants: [
        { id: 'eng-1', full_name: 'Анна Смирнова', is_lead: true },
        { id: 'eng-2', full_name: 'Иван Коваленко', is_lead: false }
      ]
    },
    currency: 'грн',
    hide_money: false,
    editable: true,
    terms: {
      warranty: false,
      payer_profile_id: 'client',
      payer_name: 'Клиент',
      local: { warranty: null, payer_profile_id: null, special_rate: null, reason: '', revision: 0 },
      inherited: { warranty: false, payer_profile_id: 'client', payer_name: 'Клиент' }
    },
    works: [
      {
        id: 'w-seal',
        catalog_id: 'cat-seal',
        title: 'Замена уплотнения',
        labor_hours: 12,
        crew_size: 2,
        norm_hours: 6,
        catalog_norm_hours: 6,
        norm_raised: false,
        raise_norm_to: 12,
        can_raise_norm: false,
        flag_understaffed: false,
        team_ids: ['eng-1', 'eng-2'],
        team: [
          { id: 'eng-1', full_name: 'Анна Смирнова' },
          { id: 'eng-2', full_name: 'Иван Коваленко' }
        ],
        team_size: 2,
        plan_man_hours: 12,
        effective_work_rate: 550,
        plan_revenue: 6600,
        plan_cost: 4200,
        status: 'planned',
        has_fact: false,
        revision: 1,
        terms: {
          warranty: false,
          payer_name: 'Клиент',
          is_overridden: false,
          local: { warranty: null, payer_profile_id: null, special_rate: null, reason: '', revision: 0 },
          inherited: { warranty: false, payer_name: 'Клиент' }
        },
        materials: [
          {
            id: 'mat-ring',
            stock_id: 'stock-ring',
            title: 'Кольцо уплотнительное',
            unit: 'шт',
            qty_plan: 2,
            sale_price: 1200,
            effective_unit_sale: 1200,
            unit_cost: 780,
            plan_sale: 2400,
            plan_cost: 1560,
            revision: 1
          }
        ]
      }
    ],
    chain: { person_id: 'eng-2', person_name: 'Иван Коваленко', hours: 9 },
    totals: {
      works_count: 1,
      done_works_count: 0,
      understaffed_count: 0,
      duration_hours: 9,
      plan_man_hours: 12,
      plan_work_revenue: 6600,
      plan_work_cost: 4200,
      materials_count: 1,
      materials_plan_sale: 2400,
      materials_plan_cost: 1560
    },
    next_step: {
      stage: 'estimate',
      stage_label: 'Смета',
      title: 'Запланируйте выезд по заданию',
      hint: 'Смета готова. Перейдите во вкладку «Выезды».',
      compact_text: 'В смете · 1 работ',
      action: { label: 'Открыть выезды', target_tab: 'travel' },
      secondary: { label: 'Открыть смету', target_tab: 'scope' }
    },
    review_flags: [{ id: 'rf-1', reason: 'Непривязанный материал перенесён' }],
    ...overrides
  };
}

describe('src/fin/task-estimate UI', () => {
  it('loads estimate view, runs add/crew/raise-norm/material mutations, switches to actual mode, without overwriting the card situation', async () => {
    const win = new Window();
    try {
      win.document.body.innerHTML = `
        <section id="orderOverviewState"><div><span>Текущая ситуация</span><h2></h2><p></p></div><div class="workflow-overview-actions"></div></section>
        <div id="orderPane-scope"></div>
        <div data-entity-panel="travel" id="orderPane-travel"></div>
        <div id="orderPane-plan-fact"></div>
      `;
      const host = win.document.createElement('section');
      win.document.getElementById('orderPane-scope').append(host);

      let currentView = makeView();
      const calls = [];
      const db = {
        rpc: vi.fn(async (fn, args) => {
          calls.push({ fn, args });
          if (fn === 'fin_task_view') return { data: structuredClone(currentView), error: null };
          if (fn === 'fin_terms_read') return { data: { profiles: [{ id: 'client', name: 'Клиент' }, { id: 'warranty-dept', name: 'Гарантийный отдел' }] }, error: null };
          if (fn === 'fin_work_crew_set') {
            currentView = makeView({
              works: [{ ...currentView.works[0], team_ids: args.p_profile_ids, team: [{ id: 'eng-1', full_name: 'Анна Смирнова' }], team_size: 1, flag_understaffed: true, can_raise_norm: true, raise_norm_to: 12, revision: 2 }]
            });
            return { data: { view: structuredClone(currentView) }, error: null };
          }
          if (fn === 'fin_work_raise_norm') {
            currentView = makeView({
              works: [{ ...currentView.works[0], norm_hours: 12, norm_raised: true, flag_understaffed: false, revision: 3 }]
            });
            return { data: { view: structuredClone(currentView) }, error: null };
          }
          if (fn === 'fin_material_save') {
            currentView = makeView();
            currentView.works[0].materials.push({ id: 'mat-new', stock_id: args.p_data.stock_id, title: args.p_data.title, unit: args.p_data.unit, qty_plan: args.p_data.qty_plan, effective_unit_sale: args.p_data.sale_price, unit_cost: args.p_data.unit_cost, plan_sale: args.p_data.qty_plan * args.p_data.sale_price, plan_cost: args.p_data.qty_plan * args.p_data.unit_cost, revision: 1 });
            currentView.totals.materials_count = 2;
            return { data: { view: structuredClone(currentView) }, error: null };
          }
          if (fn === 'fin_material_remove') {
            currentView = makeView();
            return { data: { view: structuredClone(currentView) }, error: null };
          }
          if (fn === 'fin_work_save') return { data: { work_id: 'w-seal', view: structuredClone(currentView) }, error: null };
          if (fn === 'fin_task_summaries') return { data: { items: { 'task-202': { works_count: 1 } } }, error: null };
          return { data: {}, error: null };
        })
      };

      const onViewChange = vi.fn();
      const onTermsChanged = vi.fn();
      const onNavigateTab = vi.fn();
      const state = win.document.getElementById('orderOverviewState');
      applySituation({
        state, panes: win.document.body,
        situation: { stage: 'gps', title: 'Сверьте данные GPS', action: { key: 'tab', tab: 'travel', label: 'Выезды' } },
        onAction: ({ tab }) => onNavigateTab(tab)
      });
      const est = mountTaskEstimate({
        root: host,
        db,
        taskId: 'task-202',
        stockCatalog: [{ id: 'stock-filter', name: 'Фильтр', unit: 'шт', price: 800, cost: 520, active: true }],
        workCatalog: [{ id: 'cat-seal', name: 'Замена уплотнения', labor_hours: 12, crew_size: 2, norm_hours: 6, active: true }],
        onViewChange,
        onTermsChanged
      });

      await est.load();
      expect(host.hasAttribute('data-fin-surface')).toBe(true);
      expect(host.querySelector('[data-fin-metric="duration"]').textContent).toContain('9');
      expect(host.textContent).toContain('Иван Коваленко');
      expect(host.textContent).toContain('Непривязанный материал перенесён');
      expect(win.document.querySelector('#orderOverviewState h2').textContent).toBe('Сверьте данные GPS');
      expect(win.document.querySelector('#orderPane-travel [data-fin-situation-strip]')).toBeTruthy();

      win.document.querySelector('#orderOverviewState [data-fin-situation-tab="travel"]').click();
      expect(onNavigateTab).toHaveBeenCalledWith('travel');

      // Expand work, save 1 engineer -> understaffed banner -> raise norm
      host.querySelector('[data-fin-work-toggle="w-seal"]').click();
      await vi.waitFor(() => expect(host.querySelector('[data-fin-work-detail="w-seal"]')).toBeTruthy());
      const checks = host.querySelectorAll('[data-fin-crew-check="w-seal"]');
      checks[1].checked = false;
      checks[1].dispatchEvent(new win.Event('change', { bubbles: true }));
      host.querySelector('[data-fin-action="work-save"]').click();
      await vi.waitFor(() => expect(host.textContent).toContain('Недостаточно исполнителей'));

      host.querySelector('[data-fin-action="raise-norm"]').click();
      await vi.waitFor(() => expect(host.textContent).toContain('Изменено вручную'));

      // Stock picker autofill & save material
      host.querySelector('[data-fin-action="mat-new"]').click();
      const matSel = host.querySelector('[data-fin-mat-stock="w-seal"]');
      matSel.value = 'stock-filter';
      matSel.dispatchEvent(new win.Event('change'));
      expect(host.querySelector('[data-fin-material-editor="w-seal"] [name="title"]').value).toBe('Фильтр');
      host.querySelector('[data-fin-action="mat-save"]').click();
      await vi.waitFor(() => expect(host.querySelector('[data-fin-metric="materials"]').textContent).toContain('2 поз.'));

      // Segmented toggle mounts the fact screen and asks the server for it.
      host.querySelector('[data-fin-mode="actual"]').click();
      expect(host.querySelector('[data-task-fact-host]')).not.toBeNull();
      await vi.waitFor(() => expect(db.rpc.mock.calls.some(([fn]) => fn === 'fin_task_fact_view')).toBe(true));

      const map = await fetchTaskSummaries(db, ['task-202']);
      expect(map.get('task-202').works_count).toBe(1);

      est.destroy();
      expect(host.innerHTML).toBe('');
    } finally {
      await win.happyDOM.close();
    }
  });

  it('hides all money fields and mutation buttons for engineer', async () => {
    const win = new Window();
    try {
      const host = win.document.createElement('div');
      const engView = makeView({
        hide_money: true,
        editable: false,
        works: [{ ...makeView().works[0], effective_work_rate: null, plan_revenue: null, plan_cost: null }],
        totals: { ...makeView().totals, plan_work_revenue: null, plan_work_cost: null, materials_plan_sale: null, materials_plan_cost: null }
      });
      const db = { rpc: vi.fn(async () => ({ data: engView, error: null })) };
      const est = mountTaskEstimate({ root: host, db, taskId: 'task-202' });
      await est.load();

      expect(host.textContent).not.toContain('грн');
      expect(host.querySelector('[data-fin-action="open-add-catalog"]')).toBeNull();
      expect(host.querySelector('[data-fin-action="open-add-manual"]')).toBeNull();
      host.querySelector('[data-fin-work-toggle="w-seal"]').click();
      await vi.waitFor(() => expect(host.querySelector('[data-fin-work-detail="w-seal"]')).toBeTruthy());
      expect(host.querySelector('[data-fin-action="work-save"]')).toBeNull();
      expect(host.querySelector('[data-fin-action="work-remove"]')).toBeNull();
      expect(host.querySelector('[data-fin-work-terms]')).toBeNull();
      expect(host.querySelectorAll('[data-fin-crew-check][disabled]').length).toBe(2);

      expect(win.document.querySelector('[data-fin-situation-strip]')).toBeNull();
    } finally {
      await win.happyDOM.close();
    }
  });
});
