// Trip reschedule request, approval, rejection & card banner UI.
// Extracted from src/app.js during Phase 5 Wave 2 modularization.

export function createRescheduleUI(ctx) {
  let rsTripId = null;
  const $ = ctx.$;
  const esc = ctx.esc;

  async function load() {
    try {
      const { data, error } = await ctx.db().from('trip_reschedules')
        .select('*, profiles:req_by(full_name)')
        .eq('status', 'pending');
      if (error) throw error;
      const map = {};
      (data || []).forEach(r => { map[r.trip_id] = r; });
      ctx.setByTrip(map);
    } catch (e) {
      ctx.setByTrip({});
      ctx.loadFail('просьбы о переносе', e);
    }
  }

  async function open(tid) {
    const t = ctx.getTrip(tid);
    if (!t) {
      ctx.notify('Выезд не найден — обнови страницу.', 'err');
      return;
    }
    if (ctx.canWriteTrip(t)) {
      if (ctx.tripEditId() !== tid || !document.querySelector('.view-trip.active')) await ctx.openTrip(tid);
      if (ctx.tripEditId() !== tid || !document.querySelector('.view-trip.active')) return;
      const planDialog = ctx.openTripPlanFields();
      let hint = $('tripDateEditHint');
      if (!hint) {
        hint = document.createElement('p');
        hint.id = 'tripDateEditHint';
        hint.className = 'hint';
        hint.setAttribute('role', 'status');
        $('tpFrom').closest('.row').before(hint);
      }
      hint.textContent = 'Измените даты, укажите причину и нажмите «' + (planDialog ? 'Сохранить изменения' : 'Сохранить план') + '». Периоды заданий и SLA заявки проверяются отдельно.';
      planDialog?.addEventListener('close', () => hint.remove(), { once: true });
      $('tpFrom').scrollIntoView?.({ block: 'center' });
      $('tpFrom').focus({ preventScroll: true });
      return;
    }
    rsTripId = tid;
    const span = (t.date_from && t.date_to) ? ((new Date(t.date_to) - new Date(t.date_from)) / 86400000 + 1) : 1;
    $('reschedInfo').textContent = 'Сейчас: ' + (t.date_from || '—') + (t.date_to && t.date_to !== t.date_from ? ' — ' + t.date_to : '') + ' · ' + span + ' дн.';
    $('rsFrom').value = t.date_from || '';
    $('rsTo').value = '';
    $('rsReason').value = '';
    $('rsErr').textContent = '';
    $('rsWarn').textContent = span > 1
      ? 'Оставишь окончание пустым — выезд останется ' + span + '-дневным, конец сдвинется сам.'
      : '';
    $('reschedOverlay').classList.add('on');
  }

  async function send() {
    const from = $('rsFrom').value;
    const to = $('rsTo').value || null;
    if (!from) { $('rsErr').textContent = 'Задай новую дату начала.'; return; }
    if (to && to < from) { $('rsErr').textContent = 'Окончание раньше начала.'; return; }
    try {
      const { data, error } = await ctx.db().rpc('trip_reschedule_request', {
        p_trip: rsTripId,
        p_from: from,
        p_to: to,
        p_reason: $('rsReason').value.trim()
      });
      if (error) throw error;
      if (data === 'wrong_status') {
        $('rsErr').textContent = 'Выезд уже начат — перенести нельзя.';
        return;
      }
      $('reschedOverlay').classList.remove('on');
      ctx.showToast('Запрос на перенос отправлен менеджеру');
      await load();
      ctx.onAfterEngineerMutation();
    } catch (e) {
      $('rsErr').textContent = e.message || String(e);
    }
  }

  async function decide(rid, ok) {
    let note = '';
    if (!ok) {
      const res = await ctx.promptDialog('Отклонить перенос', [{ key: 'note', label: 'Причина (можно пусто)', type: 'textarea' }], { okText: 'Отклонить' });
      if (res === null) return;
      note = (res.note || '').trim();
    }
    try {
      const { data, error } = await ctx.db().rpc('trip_reschedule_decide', { p_req: rid, p_ok: ok, p_note: note || '' });
      if (error) throw error;
      if (data === 'already_decided') ctx.notify('Решение уже принято — обнови страницу.', 'err');
      else ctx.showToast(ok ? 'Перенос утверждён' : 'Перенос отклонён');
      await ctx.loadAll();
      await load();
      ctx.onAfterDecision();
    } catch (e) {
      ctx.notify('Ошибка: ' + (e.message || e), 'err');
    }
  }

  async function cancel(rid) {
    try {
      const { error } = await ctx.db().rpc('trip_reschedule_cancel', { p_req: rid });
      if (error) throw error;
      ctx.showToast('Просьба отозвана');
      await load();
      ctx.onAfterEngineerMutation();
    } catch (e) {
      ctx.notify('Ошибка: ' + (e.message || e), 'err');
    }
  }

  function banner(t) {
    const r = ctx.byTrip()[t.id];
    if (!r) return '';
    const who = (r.profiles && r.profiles.full_name) ? r.profiles.full_name : 'инженер';
    const dates = esc(r.new_from) + ((r.new_to && r.new_to !== r.new_from) ? ' — ' + esc(r.new_to) : '');
    let h = '<div class="ds" style="border-left:3px solid var(--accent);padding-left: var(--sp-3);margin-top: var(--sp-3)">'
      + '<b>⏳ Просьба перенести на ' + dates + '</b>'
      + (r.reason ? '<br><span style="color:var(--ink-dim)">' + esc(r.reason) + '</span>' : '')
      + '<br><span class="hint" style="margin: 0">' + esc(who) + '</span>';
    if (ctx.canWriteTrip()) {
      h += '<div class="row" style="margin-top: var(--sp-3)"><button class="btn sm amber" data-rok="' + r.id + '">Утвердить</button>'
        + '<button class="btn sm ghost" data-rno="' + r.id + '">Отклонить</button></div>';
    } else {
      h += '<div class="row" style="margin-top: var(--sp-3)"><button class="btn sm ghost" data-rcancel="' + r.id + '">Отозвать</button></div>';
    }
    return h + '</div>';
  }

  function bind() {
    if ($('rsCancel')) $('rsCancel').onclick = () => $('reschedOverlay').classList.remove('on');
    if ($('rsSend')) $('rsSend').onclick = send;
  }

  return { bind, load, open, decide, cancel, banner };
}
