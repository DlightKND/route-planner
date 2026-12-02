// Job change requests & finance void correction linking panel/modal.
// Extracted from src/app.js during Phase 5 Wave 2 modularization.

export function createChangeRequestsUI(ctx) {
  let fixTarget = null;
  let jobFixes = [];
  let jobFinanceVoidEvents = [];
  let jobFinanceCorrectionLinks = [];

  const $ = ctx.$;
  const esc = ctx.esc;

  function open(kind, row) {
    if (!ctx.jobEditId()) return;
    fixTarget = {
      target: kind,
      target_id: (row && row.id) || null,
      label: kind === 'part'
        ? 'запчасть «' + String((row && row.name) || '').trim() + '»'
        : (kind === 'work' ? 'работы по заявке' : 'заявка')
    };
    const el = $('fixWhat');
    if (el) el.value = '';
    const t = $('fixSubj');
    if (t) t.textContent = fixTarget.label;
    $('fixOverlay').classList.add('on');
  }

  async function send() {
    const what = ($('fixWhat') ? $('fixWhat').value : '').trim();
    if (!what) {
      ctx.notify('Напиши, что нужно изменить.', 'warn');
      return;
    }
    const jobId = ctx.jobEditId();
    if (!fixTarget || !jobId) return;
    try {
      const { error } = await ctx.db().from('job_change_requests').insert({
        job_id: jobId,
        target: fixTarget.target,
        target_id: fixTarget.target_id,
        what
      });
      if (error) throw error;
      $('fixOverlay').classList.remove('on');
      ctx.showToast('Отправлено менеджеру');
      await load();
    } catch (e) {
      ctx.notify('Не отправилось: ' + ((e && e.message) || e), 'err');
    }
  }

  function replacementLabel(id) {
    const row = [...ctx.curWorks(), ...ctx.jobParts()].find(r => r.canonical_task_item_id === id);
    return row ? (row.name || row.title || 'Строка') + ' · ' + String(id).slice(0, 8) : String(id).slice(0, 8);
  }

  async function linkFinanceCorrection(eventId) {
    const ev = jobFinanceVoidEvents.find(e => e.id === eventId);
    if (!ev || !ctx.canWriteJob()) return;
    const s = ev.original_snapshot || {};
    const isWork = s.kind === 'work';
    const linked = new Set(jobFinanceCorrectionLinks.map(l => l.replacement_item_id));
    const options = (isWork ? ctx.curWorks() : ctx.jobParts())
      .filter(r => r.canonical_task_item_id && !r.legacy_task_item_id && !r.voided && !linked.has(r.canonical_task_item_id))
      .map(r => ({ value: r.canonical_task_item_id, label: (r.name || r.title || 'Строка') + ' · ' + String(r.canonical_task_item_id).slice(0, 8) }));
    if (!options.length) return;
    const picked = await ctx.promptDialog('Связать исправленную строку', [{ key: 'replacement', label: 'Новая строка того же типа', type: 'select', options }], { okText: 'Связать' });
    if (!picked) return;
    try {
      const { error } = await ctx.db().rpc('job_request_finance_link_correction', { p_event: eventId, p_replacement: picked.replacement });
      if (error) throw error;
      await load();
      ctx.showToast('Замена связана с аннулированием');
    } catch (e) {
      ctx.notify('Не удалось связать замену: ' + ((e && e.message) || e), 'err');
    }
  }

  async function decide(id, st) {
    if (!ctx.canWriteJob()) return;
    try {
      const { error } = await ctx.db().from('job_change_requests')
        .update({ status: st, decided_by: ctx.userId(), decided_at: new Date().toISOString() })
        .eq('id', id);
      if (error) throw error;
      await load();
    } catch (e) {
      ctx.notify('Не записалось: ' + ((e && e.message) || e), 'err');
    }
  }

  function render() {
    const box = $('jbFixes');
    if (!box) return;
    const card = $('jbFixCard');
    const openList = jobFixes.filter(f => f.status === 'open');
    const canWrite = ctx.canWriteJob();
    const show = canWrite ? jobFixes : openList;
    const frozen = !canWrite && !!ctx.jobEditId() && (!ctx.canEditWorks() || !ctx.canEditParts());
    if (card) card.style.display = (show.length || frozen || jobFinanceVoidEvents.length) ? '' : 'none';
    box.innerHTML = '';
    if (frozen) {
      const a = document.createElement('div');
      a.className = 'fix-a';
      a.innerHTML = '<button class="btn sm ghost" id="jbFixNew">Предложить правку</button>';
      box.appendChild(a);
      const nb = $('jbFixNew');
      if (nb) nb.onclick = () => open('job', null);
    }
    show.slice(0, 20).forEach(f => {
      const d = document.createElement('div');
      d.className = 'fixrow' + (f.status !== 'open' ? ' done' : '');
      d.innerHTML = '<div class="fix-h"><span class="fix-who">' + esc(ctx.personName(f.created_by)) + '</span>'
        + '<span class="fix-d">' + esc(ctx.shortDate(String(f.created_at).slice(0, 10))) + '</span>'
        + (f.status === 'open' ? '' : ('<span class="fix-st">' + (f.status === 'accepted' ? 'принято' : 'отклонено') + '</span>')) + '</div>'
        + '<div class="fix-w">' + esc(f.what) + '</div>'
        + ((canWrite && f.status === 'open') ? ('<div class="fix-a">'
          + '<button class="btn sm amber" data-fok="' + f.id + '">Принято</button>'
          + '<button class="btn sm ghost" data-fno="' + f.id + '">Отклонить</button></div>') : '');
      box.appendChild(d);
    });
    jobFinanceVoidEvents.forEach(e => {
      const s = e.original_snapshot || {};
      const d = document.createElement('div');
      d.className = 'fixrow done';
      const eventLinks = jobFinanceCorrectionLinks.filter(l => l.event_id === e.id);
      const linkedIds = new Set(jobFinanceCorrectionLinks.map(l => l.replacement_item_id));
      const isWork = s.kind === 'work';
      const candidates = (isWork ? ctx.curWorks() : ctx.jobParts()).filter(r => {
        const id = r.canonical_task_item_id;
        return id && !r.legacy_task_item_id && !r.voided && !linkedIds.has(id);
      });
      const qty = s.planned_qty ?? '—';
      const unit = s.unit || '';
      const money = s.kind === 'material'
        ? ' · цена ' + Number(s.unit_price_snapshot || 0).toLocaleString('ru-RU') + ' · закупка ' + Number(s.unit_cost_snapshot || 0).toLocaleString('ru-RU')
        : ' · выручка ' + Number(s.financial_revenue_snapshot || 0).toLocaleString('ru-RU') + ' · себестоимость ' + Number(s.financial_cost_snapshot || 0).toLocaleString('ru-RU');
      d.innerHTML = '<div class="fix-h"><span class="fix-who">' + esc(ctx.personName(e.actor_id)) + '</span><span class="fix-d">' + esc(String(e.created_at || '').slice(0, 10)) + '</span><span class="fix-st">аннулирована</span></div>'
        + '<div class="fix-w">' + esc(s.title || 'Финансовая строка') + ' · ' + esc(qty) + ' ' + esc(unit) + esc(money) + '</div><div class="hint">Причина: ' + esc(e.reason) + '</div>'
        + (eventLinks.length ? eventLinks.map(l => '<div class="hint">Связана замена: ' + esc(replacementLabel(l.replacement_item_id)) + '</div>').join('') : '')
        + (canWrite && candidates.length ? '<div class="fix-a"><button class="btn sm ghost" data-finance-correction="' + esc(e.id) + '">Связать замену</button></div>' : '');
      box.appendChild(d);
    });
    box.querySelectorAll('[data-fok]').forEach(b => { b.onclick = () => decide(b.dataset.fok, 'accepted'); });
    box.querySelectorAll('[data-fno]').forEach(b => { b.onclick = () => decide(b.dataset.fno, 'declined'); });
    box.querySelectorAll('[data-finance-correction]').forEach(b => { b.onclick = () => linkFinanceCorrection(b.dataset.financeCorrection); });
  }

  async function load() {
    jobFixes = [];
    jobFinanceVoidEvents = [];
    jobFinanceCorrectionLinks = [];
    const jobId = ctx.jobEditId();
    if (jobId) {
      try {
        const { data } = await ctx.db().from('job_change_requests').select('*')
          .eq('job_id', jobId).order('created_at', { ascending: false });
        jobFixes = data || [];
      } catch (e) {
        console.warn('loadFixes change_requests:', e);
        jobFixes = [];
      }
      if (ctx.canWriteJob()) {
        try {
          const { data, error } = await ctx.db().from('request_finance_void_events')
            .select('id,item_id,actor_id,reason,original_snapshot,created_at')
            .eq('job_id', jobId).order('created_at', { ascending: false });
          if (error) throw error;
          jobFinanceVoidEvents = data || [];
          if (jobFinanceVoidEvents.length) {
            const { data: links, error: linkError } = await ctx.db().from('request_finance_correction_links')
              .select('event_id,replacement_item_id,actor_id,linked_at')
              .in('event_id', jobFinanceVoidEvents.map(e => e.id));
            if (linkError) throw linkError;
            jobFinanceCorrectionLinks = links || [];
          }
        } catch (e) {
          console.warn('loadFixes void_events:', e);
          jobFinanceVoidEvents = [];
        }
      }
    }
    render();
    if ($('jobPendingDecisions')) {
      const count = jobFixes.filter(x => x.status === 'open').length;
      $('jobPendingDecisions').hidden = !count;
      $('jobPendingDecisions').textContent = 'Ожидают согласования: ' + count + ' · открыть';
    }
  }

  function bind() {
    if ($('fixCancel')) $('fixCancel').onclick = () => $('fixOverlay').classList.remove('on');
    if ($('fixSend')) $('fixSend').onclick = send;
  }

  return { bind, open, load, render };
}
