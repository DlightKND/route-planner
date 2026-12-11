import { describe, expect, it, vi } from 'vitest';
import { Window } from 'happy-dom';
import {
  finDate,
  finDecimal,
  finEsc,
  finHours,
  finInt,
  finKm,
  finMoneySummary,
  finMoneyTable,
  finPercent
} from '../src/fin/format.js';
import {
  clearFinErrors,
  finOperationId,
  finOriginBadgeHTML,
  parseFinError,
  showFinError
} from '../src/fin/errors.js';
import { mountPaymentTerms } from '../src/fin/payment-terms.js';
import { createCostRatesAdmin } from '../src/fin/cost-rates-admin.js';

describe('src/fin formatters', () => {
  it('formats money, km, hours, ints, percents, and dates according to v17 rules', () => {
    expect(finMoneyTable(7200)).toBe('7\u00a0200,00\u00a0грн');
    expect(finMoneySummary(7200.49)).toBe('7\u00a0200\u00a0грн');
    expect(finMoneySummary(7200.51)).toBe('7\u00a0201\u00a0грн');
    expect(finDecimal(6.000)).toBe('6');
    expect(finDecimal(3.5)).toBe('3,5');
    expect(finDecimal(4.193)).toBe('4,193');
    expect(finKm(120)).toBe('120\u00a0км');
    expect(finHours(6.5)).toBe('6,5\u00a0ч');
    expect(finInt(3)).toBe('3');
    expect(finPercent(77.17)).toBe('77,17\u00a0%');
    expect(finDate('2026-12-07')).toBe('07.12.2026');
    expect(finEsc('<script>')).toBe('&lt;script&gt;');
  });
});

describe('src/fin errors & badges', () => {
  it('parses target errors and attaches inline feedback on matching field', async () => {
    const win = new Window();
    try {
      const root = win.document.createElement('div');
      root.innerHTML = `<input data-fin-field="valid_from">
        <p data-fin-error="valid_from" hidden></p>
        <div data-fin-error-summary hidden></div>`;

      const { parsed } = showFinError(root, {
        code: '22023',
        message: 'Дата уже занята',
        details: JSON.stringify({ code: 'invalid_valid_from', target: 'valid_from' })
      });
      expect(parsed.target).toBe('valid_from');
      expect(root.querySelector('[data-fin-error="valid_from"]').hidden).toBe(false);
      expect(root.querySelector('[data-fin-error="valid_from"]').textContent).toBe('Дата уже занята');
      expect(root.querySelector('[data-fin-field="valid_from"]').getAttribute('aria-invalid')).toBe('true');

      clearFinErrors(root);
      expect(root.querySelector('[data-fin-error="valid_from"]').hidden).toBe(true);
      expect(root.querySelector('[data-fin-field="valid_from"]').hasAttribute('aria-invalid')).toBe(false);

      const conflict = parseFinError({
        code: '40001',
        message: 'Конфликт ревизий',
        details: JSON.stringify({ code: 'revision_conflict', target: 'revision' })
      });
      expect(conflict.isConflict).toBe(true);
      showFinError(root, {
        code: '40001',
        message: 'Конфликт ревизий',
        details: JSON.stringify({ code: 'revision_conflict', target: 'revision' })
      });
      expect(root.querySelector('[data-fin-error-summary]').hidden).toBe(false);
      expect(root.querySelector('[data-fin-action="reload"]')).toBeTruthy();

      expect(finOperationId('test').length).toBeGreaterThanOrEqual(8);
      expect(finOriginBadgeHTML({ manual: true, label: 'Изменено вручную' })).toContain('is-manual');
    } finally {
      await win.happyDOM.close();
    }
  });
});

describe('src/fin/payment-terms & src/fin/cost-rates-admin', () => {
  it('loads, saves, resets payment terms and shows conflict reload', async () => {
    const win = new Window();
    try {
      const host = win.document.createElement('div');
      const baseData = {
        scope_kind: 'task',
        scope_id: 'task-1',
        warranty: false,
        payer_profile_id: 'tp-client',
        payer_name: 'Клієнт',
        special_rate: null,
        effective_work_rate: 1050,
        currency: 'грн',
        origin_label: 'Из заявки №101',
        is_overridden: false,
        editable: true,
        hide_money: false,
        local: { warranty: null, payer_profile_id: null, special_rate: null, reason: '', revision: 0 },
        inherited: { warranty: false, payer_profile_id: 'tp-client', payer_name: 'Клієнт', special_rate: null },
        profiles: [
          { id: 'tp-client', name: 'Клієнт' },
          { id: 'tp-warr', name: 'Гарантия' }
        ],
        exceptions: []
      };

      const db = {
        rpc: vi.fn(async (fn, args) => {
          if (fn === 'fin_terms_read') return { data: structuredClone(baseData), error: null };
          if (fn === 'fin_terms_set') {
            if (args.p_warranty === true) {
              return {
                data: {
                  ...baseData,
                  warranty: true,
                  payer_profile_id: 'tp-warr',
                  payer_name: 'Гарантия',
                  effective_work_rate: 0,
                  is_overridden: true,
                  local: { warranty: true, payer_profile_id: null, special_rate: null, reason: args.p_reason, revision: 1 }
                },
                error: null
              };
            }
            return { data: { ...baseData, local: { ...baseData.local, revision: 2 } }, error: null };
          }
          return { data: null, error: null };
        })
      };

      const onSaved = vi.fn();
      const ctrl = mountPaymentTerms({ root: host, db, scopeKind: 'task', scopeId: 'task-1', onSaved });
      await ctrl.load();

      expect(host.querySelector('[data-fin-surface]')).toBeTruthy();
      expect(host.textContent).toContain('Из заявки №101');
      expect(host.textContent).toContain('1\u00a0050,00\u00a0грн/чел·ч');
      expect(host.querySelector('[data-fin-field="warranty"]')).toBeNull();
      host.querySelector('[data-fin-action="terms-edit"]').click();

      host.querySelector('[data-fin-field="warranty"]').value = 'true';
      host.querySelector('[data-fin-action="terms-save"]').click();
      await new Promise(r => setTimeout(r, 0));

      expect(onSaved).toHaveBeenCalledTimes(1);
      expect(host.textContent).toContain('Свои условия');
      expect(host.querySelector('[data-fin-action="terms-reset"]').textContent).toContain('Вернуть условия заявки');

      host.querySelector('[data-fin-action="terms-reset"]').click();
      await new Promise(r => setTimeout(r, 0));
      expect(onSaved).toHaveBeenCalledTimes(2);
      expect(host.querySelector('[data-fin-action="terms-reset"]')).toBeNull();
    } finally {
      await win.happyDOM.close();
    }
  });

  it('saves append-only cost rates and renders valid_from errors inline', async () => {
    const win = new Window();
    try {
      const card = win.document.createElement('div');
      card.id = 'finCostRatesCard';
      card.setAttribute('data-fin-surface', '');
      win.document.body.append(card);

      let state = {
        currency: 'грн',
        current_cost_rates: { valid_from: '2026-01-01', km_cost: 18, labor_cost: 350, day_cost: 360, night_cost: 900 },
        cost_rates_history: [{ valid_from: '2026-01-01', km_cost: 18, labor_cost: 350, day_cost: 360, night_cost: 900 }]
      };

      const db = {
        rpc: vi.fn(async (fn, args) => {
          if (args.p_valid_from <= state.current_cost_rates.valid_from) {
            return {
              data: null,
              error: {
                code: '22023',
                message: 'Дата должна быть позже 01.01.2026',
                details: JSON.stringify({ code: 'invalid_valid_from', target: 'valid_from' })
              }
            };
          }
          const next = { valid_from: args.p_valid_from, ...args.p_data };
          state = {
            ...state,
            current_cost_rates: next,
            cost_rates_history: [next, ...state.cost_rates_history]
          };
          return { data: { item: next, view: state }, error: null };
        })
      };

      const admin = createCostRatesAdmin({
        $: id => win.document.getElementById(id),
        db: () => db,
        getState: () => state,
        setState: v => { state = v; },
        showToast: vi.fn()
      });

      admin.render();
      expect(card.textContent).toContain('01.01.2026');

      win.document.getElementById('finCrDate').value = '2026-01-01';
      await admin.save();
      expect(card.querySelector('[data-fin-error="valid_from"]').hidden).toBe(false);

      win.document.getElementById('finCrDate').value = '2026-12-10';
      win.document.getElementById('finCrKm').value = '21';
      await admin.save();
      expect(card.textContent).toContain('10.12.2026');
      expect(card.querySelectorAll('.fin-cr-history tbody tr')).toHaveLength(2);
    } finally {
      await win.happyDOM.close();
    }
  });
});
