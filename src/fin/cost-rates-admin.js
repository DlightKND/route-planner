import { finDate, finEsc, finMoneyTable } from './format.js';
import { clearFinErrors, finOperationId, showFinError } from './errors.js';

export function createCostRatesAdmin(ctx) {
  const $ = ctx.$;
  let saving = false;
  let statusMessage = '';

  function state() {
    return ctx.getState?.() || {};
  }

  function nextDefaultDate(current) {
    const today = new Date().toISOString().slice(0, 10);
    if (!current?.valid_from || current.valid_from < today) return today;
    const d = new Date(current.valid_from + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  }

  function render() {
    const host = $('finCostRatesCard');
    if (!host) return;
    const st = state();
    const cur = st.current_cost_rates || null;
    const history = Array.isArray(st.cost_rates_history) ? st.cost_rates_history : [];
    const currency = st.currency || 'грн';

    const curHTML = cur
      ? `<dl class="fin-terms-summary fin-cr-current">
          <div class="fin-summary-item">
            <span class="fin-summary-label">Действует с</span>
            <strong class="fin-summary-value">${finEsc(finDate(cur.valid_from))}</strong>
          </div>
          <div class="fin-summary-item">
            <span class="fin-summary-label">За км</span>
            <strong class="fin-summary-value">${finEsc(finMoneyTable(cur.km_cost, currency))}</strong>
          </div>
          <div class="fin-summary-item">
            <span class="fin-summary-label">Чел·ч труда</span>
            <strong class="fin-summary-value">${finEsc(finMoneyTable(cur.labor_cost, currency))}</strong>
          </div>
          <div class="fin-summary-item">
            <span class="fin-summary-label">Чел·сут</span>
            <strong class="fin-summary-value">${finEsc(finMoneyTable(cur.day_cost, currency))}</strong>
          </div>
          <div class="fin-summary-item">
            <span class="fin-summary-label">Чел·ночь</span>
            <strong class="fin-summary-value">${finEsc(finMoneyTable(cur.night_cost, currency))}</strong>
          </div>
        </dl>`
      : '<p class="fin-card-sub">Ставки себестоимости ещё не заданы.</p>';

    const defDate = nextDefaultDate(cur);
    const historyHTML = history.length
      ? `<details class="fin-exceptions fin-cr-history">
          <summary>История ставок себестоимости · ${history.length}</summary>
          <div class="fin-table-wrap">
            <table class="fin-table" aria-label="История ставок себестоимости">
              <thead>
                <tr>
                  <th>Действует с</th>
                  <th class="fin-num">Км</th>
                  <th class="fin-num">Чел·ч</th>
                  <th class="fin-num">Чел·сут</th>
                  <th class="fin-num">Чел·ночь</th>
                </tr>
              </thead>
              <tbody>
                ${history.map(r => `<tr>
                  <td>${finEsc(finDate(r.valid_from))}</td>
                  <td class="fin-num">${finEsc(finMoneyTable(r.km_cost, currency))}</td>
                  <td class="fin-num">${finEsc(finMoneyTable(r.labor_cost, currency))}</td>
                  <td class="fin-num">${finEsc(finMoneyTable(r.day_cost, currency))}</td>
                  <td class="fin-num">${finEsc(finMoneyTable(r.night_cost, currency))}</td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </details>`
      : '';

    host.innerHTML = `<div class="fin-card-head">
        <div>
          <h3 class="fin-card-title">Ставки себестоимости компании</h3>
          <p class="fin-card-sub">Единые на компанию с даты действия. Прошлые записи не перезаписываются.</p>
        </div>
      </div>
      ${curHTML}
      <div class="fin-cr-form">
        <div class="fin-grid-cr">
          <div class="fin-field">
            <label for="finCrDate">Действует с</label>
            <input id="finCrDate" type="date" data-fin-field="valid_from" value="${finEsc(defDate)}">
            <p class="fin-field-error" data-fin-error="valid_from" role="alert" hidden></p>
          </div>
          <div class="fin-field">
            <label for="finCrKm">За км, ${finEsc(currency)}</label>
            <input id="finCrKm" type="number" step="0.01" min="0" data-fin-field="km_cost" value="${cur ? finEsc(cur.km_cost) : '0'}">
            <p class="fin-field-error" data-fin-error="km_cost" role="alert" hidden></p>
          </div>
          <div class="fin-field">
            <label for="finCrLabor">За чел·ч, ${finEsc(currency)}</label>
            <input id="finCrLabor" type="number" step="0.01" min="0" data-fin-field="labor_cost" value="${cur ? finEsc(cur.labor_cost) : '0'}">
            <p class="fin-field-error" data-fin-error="labor_cost" role="alert" hidden></p>
          </div>
          <div class="fin-field">
            <label for="finCrDay">За чел·сут, ${finEsc(currency)}</label>
            <input id="finCrDay" type="number" step="0.01" min="0" data-fin-field="day_cost" value="${cur ? finEsc(cur.day_cost) : '0'}">
            <p class="fin-field-error" data-fin-error="day_cost" role="alert" hidden></p>
          </div>
          <div class="fin-field">
            <label for="finCrNight">За чел·ночь, ${finEsc(currency)}</label>
            <input id="finCrNight" type="number" step="0.01" min="0" data-fin-field="night_cost" value="${cur ? finEsc(cur.night_cost) : '0'}">
            <p class="fin-field-error" data-fin-error="night_cost" role="alert" hidden></p>
          </div>
        </div>
        <div class="fin-alert fin-alert-error" data-fin-error-summary role="alert" hidden></div>
        <div class="fin-actions">
          <button type="button" class="fin-btn fin-btn-primary" id="finCrSave"${saving ? ' disabled' : ''}>Сохранить новую ставку</button>
          <span class="fin-status-text" role="status">${finEsc(statusMessage)}</span>
        </div>
      </div>
      ${historyHTML}`;

    $('finCrSave')?.addEventListener('click', () => {
      void save();
    });
  }

  async function save() {
    const host = $('finCostRatesCard');
    if (!host || saving) return;
    clearFinErrors(host);
    statusMessage = '';

    const validFrom = $('finCrDate')?.value?.trim() || '';
    if (!validFrom) {
      showFinError(host, {
        message: 'Укажите дату начала действия ставок.',
        details: JSON.stringify({ code: 'invalid_valid_from', target: 'valid_from' })
      });
      return;
    }
    const readNum = (id, target) => {
      const raw = $(id)?.value?.trim() ?? '';
      const n = raw === '' ? 0 : Number(raw);
      if (!Number.isFinite(n) || n < 0) {
        showFinError(host, {
          message: 'Ставка не может быть отрицательной.',
          details: JSON.stringify({ code: 'invalid_cost', target })
        });
        return null;
      }
      return n;
    };

    const km_cost = readNum('finCrKm', 'km_cost');
    if (km_cost === null) return;
    const labor_cost = readNum('finCrLabor', 'labor_cost');
    if (labor_cost === null) return;
    const day_cost = readNum('finCrDay', 'day_cost');
    if (day_cost === null) return;
    const night_cost = readNum('finCrNight', 'night_cost');
    if (night_cost === null) return;

    saving = true;
    const btn = $('finCrSave');
    if (btn) btn.disabled = true;

    try {
      const { data, error } = await ctx.db().rpc('fin_cost_rates_save', {
        p_operation_id: finOperationId('cost'),
        p_valid_from: validFrom,
        p_data: { km_cost, labor_cost, day_cost, night_cost }
      });
      if (error) {
        saving = false;
        showFinError(host, error);
        return;
      }
      saving = false;
      if (data?.view) ctx.setState?.(data.view);
      statusMessage = 'Ставка добавлена';
      render();
      ctx.showToast?.('Новая ставка себестоимости сохранена');
    } catch (err) {
      showFinError(host, err);
    } finally {
      saving = false;
      const saveBtn = $('finCrSave');
      if (saveBtn) saveBtn.disabled = false;
    }
  }

  return { render, save };
}
