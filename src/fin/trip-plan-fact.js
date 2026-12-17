import {esc,stat} from './plan-fact-ui.js';
import {amount} from './plan-fact-tree.js';
import {num,minus,tripTree,travel} from './plan-fact-data.js';
import {mountTree} from './plan-fact-controller.js';
import {finOperationId,parseFinError} from './errors.js';

export const ARTICLES = [['km', 'Дорога'], ['per_diem', 'Командировочные'], ['lodging', 'Проживание']];
export function buildTripPlanFact(planView, factView) {
  const accepted = !!factView?.accepted;
  const hideMoney = !!(planView?.hide_money || planView?.role==='engineer' || factView?.money_hidden);
  const planIncome = accepted && factView.plan_income ? factView.plan_income : planView?.plan_income || {};
  const planCost = accepted && factView.plan_cost ? factView.plan_cost : planView?.plan_cost || {};
  const factIncome = accepted ? factView.fact_income || {} : {};
  const factCost = accepted ? factView.fact_cost || {} : {};
  const planKm = num(accepted ? factView.plan_cost?.km_route ?? planView?.route_km : planView?.route_km);
  const planDays = num(accepted ? factView.plan_cost?.days ?? planView?.days : planView?.days);
  const planNights = num(accepted ? factView.plan_cost?.nights ?? planView?.nights : planView?.nights);
  const totals = {
    planIncome: num(planIncome.total), planCost: num(planCost.total),
    factIncome: accepted ? num(factIncome.total) : null, factCost: accepted ? num(factCost.total) : null
  };
  const rows = [
    stat('Пробег', 'км', planKm, accepted ? num(factView.fact_km) : null),
    stat('Дни выезда', 'дн.', planDays, accepted ? num(factView.fact_days) : null)
  ];
  if (!hideMoney) {
    rows.push(stat('Результат', 'грн',
      totals.planIncome == null || totals.planCost == null ? null : totals.planIncome - totals.planCost,
      totals.factCost == null ? null : (totals.factIncome || 0) - totals.factCost, { total: true }));
  }
  const breakdown = [{ rows: [stat('Ночи', 'ноч.', planNights, accepted ? num(factView.fact_nights) : null)] }];
  if (!hideMoney) {
    breakdown.push({ title: 'Приход', rows: ARTICLES.map(([key, label]) => stat(label, 'грн', planIncome[key], accepted ? factIncome[key] : null)) });
    breakdown.push({ title: 'Расход', rows: ARTICLES.map(([key, label]) => stat(label, 'грн', planCost[key], accepted ? factCost[key] : null)) });
  }
  const split = new Map((factView?.split || []).map(row => [row.task_id, row]));
  const allocation = (planView?.circles || []).filter(c => c.state !== 'cancelled').map(c => {
    const fact = split.get(c.task_id);
    const costPlan = num(c.plan_cost_split?.total);
    const costFact = accepted && fact ? num(fact.cost_total) : null;
    return {
      taskId: c.task_id, number: c.task_number, title: c.task_title || '',
      shareKm: num(fact?.share_km_pct ?? c.share_km_pct), shareDuration: num(fact?.share_duration_pct ?? c.share_duration_pct),
      incomePlan: num(c.income?.total), incomeFact: accepted && fact ? num(fact.fact_income) : null,
      costPlan, costFact, over: costFact != null && costPlan != null && costFact > costPlan + 0.005
    };
  });
  return tripTree({
    accepted, hideMoney, totals, rows, breakdown, allocation,
    costExceeds: accepted && (totals.factCost!=null && totals.factIncome!=null ? totals.factCost>totals.factIncome : !!factView.cost_exceeds_income),
    incomeLocked: !!factView?.income_locked || !!factView?.tasks?.some(t=>t.closed),
    incomeDelta: factView?.income_delta || {}, incomeDeltaReason: factView?.income_delta_reason || '',
    factIncome, revision: factView?.revision, status: planView?.status || factView?.status
  },planView,factView);
}

export function tripIncomeForm(model, { draft, formError, busy } = {}) {
  return `<form class="fin-pf-income-form" aria-label="Изменить приход выезда" data-fin-income-form>
    ${ARTICLES.map(([key, label]) => `<label><span>${label}, факт</span><input type="number" required min="0" step="0.01" inputmode="decimal" name="${key}" value="${esc(draft?.[key] ?? Number(model.factIncome[key] || 0).toFixed(2))}"></label>`).join('')}
    <label class="fin-pf-income-reason"><span>Причина</span><input type="text" name="reason" maxlength="500" value="${esc(draft?.reason ?? '')}"></label>
    ${formError ? `<p class="fin-pf-form-error" role="alert">${esc(formError)}</p>` : ''}
    <div class="fin-pf-actions"><button type="button" class="btn ghost" data-fin-income-cancel ${busy ? 'disabled' : ''}>Отмена</button>
    <button type="submit" class="btn" ${busy ? 'disabled' : ''}>${busy ? 'Сохраняем…' : 'Сохранить приход'}</button></div>
  </form>`;
}

export function tripIncomeDraft(form) {
  const data = new (form.ownerDocument.defaultView.FormData)(form);
  return Object.fromEntries([...ARTICLES.map(([key]) => [key, String(data.get(key) ?? '')]), ['reason', String(data.get('reason') ?? '')]]);
}

function readAmount(input){
  const value=String(input??'').trim().replace(/[ \u00a0\u202f]/g,'').replace(',','.');
  return /^\d+(?:\.\d{1,2})?$/.test(value)&&Number.isSafeInteger(Math.round(Number(value)*100))?Number(value):null;
}

export async function saveTripIncome(db, tripId, model, draft) {
  const reason = draft.reason.trim();
  if (!reason) throw new Error('Укажите причину правки прихода.');
  const amounts = {};
  for (const [key] of ARTICLES) {
    const value = readAmount(draft[key]);
    if(value==null)throw new Error('Укажите неотрицательные суммы с точностью до копеек.');
    amounts[key] = Number(value);
  }
  const { data, error } = await db.rpc('fin_trip_income_correct', {
    p_operation_id: finOperationId('trip-income'), p_trip_id: tripId, p_revision: model.revision,
    p_fact_income: amounts, p_reason: reason
  });
  if (error) throw error;
  return data;
}


export function mountTripPlanFact(options) {
  return mountTree(options,'trip',buildTripPlanFact,{income:openIncome});
}

// Journal acceptance also uses saveTripIncome. Keep the correction tied to
// the revision shown when the editor opened, even if the card refreshes.
function openIncome({root,db,tripId,tripLabel,currency='грн'},model,refresh){
  if(!model.accepted||model.hideMoney||model.incomeLocked||root.querySelector('dialog[open]'))return;
  const dialog=root.ownerDocument.createElement('dialog');
  const unit=esc(currency);
  const inputs=travel.map(([key,label],i)=>`<label class="pf-value">
    <span>${label}</span><span>${amount(model.articles[i][0])}</span>
    <input type="text" inputmode="decimal" autocomplete="off" required name="${key}"
      aria-label="${label}, факт" value="${amount(model.articles[i][1]).replaceAll(' ','')}" maxlength="14"></label>`).join('');
  dialog.className='pf-dialog pf-income';
  dialog.setAttribute('aria-labelledby','pf-income-title');
  dialog.innerHTML=`<form novalidate data-fin-income-form>
    <header><small>${esc([tripLabel,model.vehicle].filter(Boolean).join(' · '))}</small>
      <h2 id="pf-income-title">Изменить приход</h2></header>
    <div class="pf-scroll">
      ${model.costExceeds?'<p class="pf-warning">Расход превышает приход на '+amount(model.values[3]-model.values[1])+' '+unit+'.</p>':''}
      <div class="pf-value"><span>Статья, ${unit}</span><span>План</span><span>Факт</span></div>${inputs}
      <div class="pf-forecast" aria-live="polite">
        <div>Новый приход <b data-new-income></b></div><div>Результат после правки <b data-new-result></b></div>
      </div>
      <label class="pf-reason">Причина правки<textarea name="reason" required maxlength="500" rows="2" placeholder="Например, согласована доплата за подъезд"></textarea></label>
      <small>${model.links.length>1?'Поправку за дорогу делим по километрам кругов, за суточные и проживание — по времени.':'Изменится фактический приход. План и расход сохранятся.'}</small>
    </div>
    <footer><p class="fin-pf-form-error" role="alert" hidden></p>
     <div class="fin-pf-actions"><button type="button" class="btn ghost" data-fin-income-cancel>Отмена</button>
      <button type="submit" class="btn amber">Сохранить приход</button></div>
    </footer></form>`;
  const form=dialog.querySelector('form');
  const msg=form.querySelector('[role=alert]');
  const submit=form.querySelector('[type=submit]');
  const fields=travel.map(([key])=>form.elements[key]);
  let busy=false;
  const money=n=>n==null?'—':amount(n)+' '+currency;
  function update(){
    msg.hidden=true;
    const parts=fields.map(f=>readAmount(f.value));
    const total=parts.includes(null)?null:parts.reduce((s,n)=>s+Math.round(n*100),0);
    const net=minus(total,model.values[3]);
    form.querySelector('[data-new-income]').textContent=money(total);
    const result=form.querySelector('[data-new-result]');
    result.textContent=money(net);
    result.classList.toggle('pf-warning',net<0);
  }
  form.oninput=update;
  dialog.oncancel=e=>{if(busy)e.preventDefault()};
  dialog.onclose=()=>dialog.remove();
  form.querySelector('[data-fin-income-cancel]').onclick=()=>{if(!busy)dialog.close()};
  form.onsubmit=async e=>{
    e.preventDefault();
    if(busy)return;
    const draft=tripIncomeDraft(form);
    busy=true;
    for(const field of form.elements)field.disabled=true;
    msg.hidden=true;
    submit.textContent='Сохраняем…';
    try{
      await saveTripIncome(db,tripId,model,draft);
      dialog.close();
      await refresh();
    }catch(error){
      msg.hidden=false;
      msg.textContent=parseFinError(error).message;
      for(const field of form.elements)field.disabled=false;
      submit.textContent='Сохранить приход';
      busy=false;
      if(!draft.reason.trim())form.elements.reason.focus();
      else fields.find(f=>readAmount(f.value)==null)?.focus();
    }
  };
  update();
  root.append(dialog);
  dialog.showModal();
  fields[0].select();
}
