// Startup prompt modal for today's or overdue planned trips.
// Extracted from src/app.js during Phase 5 Wave 3 modularization.

export function createTodayTripModal(ctx) {
  let todayShown = false;
  const $ = ctx.$;
  const esc = ctx.esc;

  async function check() {
    if (todayShown) return;
    try {
      const today = ctx.todayISO();
      const { data } = await ctx.db()
        .from('trips')
        .select('*, vehicles(name,plate)')
        .is('deleted_at', null)
        .in('status', ['planned', 'assigned'])
        .lte('date_from', today)
        .order('date_from');
      const uid = ctx.userId();
      const list = (data || []).filter(t =>
        ((t.date_to || t.date_from) >= today || t.date_from <= today)
        && (ctx.canWriteTrip(t) || ctx.assignedTo(t, uid, 'lead_engineer'))
      );
      if (!list.length) return;
      todayShown = true;

      const t = list[0];
      const veh = t.vehicles
        ? (t.vehicles.name + (t.vehicles.plate ? (' · ' + t.vehicles.plate) : ''))
        : (t.vehicle_label || 'машина не назначена');
      const late = t.date_from < today;
      $('todayTitle').textContent = late ? 'Выезд просрочен' : 'Сегодня выезд';
      let h = '<div class="meta">' + esc(ctx.tripPeriod(t.date_from, t.date_to)) + ' · ' + esc(veh) + '</div>';
      if (late) h += '<div class="ds" style="color:var(--red)">Дата выезда уже прошла, а он так и не начат.</div>';
      if (list.length > 1) h += '<div class="hint">И ещё ' + (list.length - 1) + ' — остальные в «Моём дне».</div>';
      h += '<div class="row" style="margin-top: var(--sp-4)"><button class="btn amber grow" id="todayStart">▶ Начать выезд</button><button class="btn grow" id="todayResched">📅 Перенести</button></div>';
      $('todayBody').innerHTML = h;
      $('todayStart').onclick = async () => {
        $('todayOverlay').classList.remove('on');
        await ctx.tripAction(t.id, 'start');
      };
      $('todayResched').onclick = () => {
        $('todayOverlay').classList.remove('on');
        ctx.openReschedModal(t.id);
      };
      $('todayOverlay').classList.add('on');
    } catch (e) {
      console.warn('checkTodayTrip:', e);
    }
  }

  function bind() {
    if ($('todayLater')) $('todayLater').onclick = () => $('todayOverlay').classList.remove('on');
  }

  return { bind, check };
}
