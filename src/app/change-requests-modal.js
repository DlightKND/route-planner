// Job change requests & finance void correction linking panel/modal.
// Extracted from src/app.js during Phase 5 Wave 2 modularization.

export function createChangeRequestsUI(ctx) {
  let fixTarget = null;
  let jobFixes = [];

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
    if (card) card.style.display = (show.length || frozen) ? '' : 'none';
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
    box.querySelectorAll('[data-fok]').forEach(b => { b.onclick = () => decide(b.dataset.fok, 'accepted'); });
    box.querySelectorAll('[data-fno]').forEach(b => { b.onclick = () => decide(b.dataset.fno, 'declined'); });
  }

  async function load() {
    jobFixes = [];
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
