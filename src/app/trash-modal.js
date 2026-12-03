// Soft-deleted requests & trips recycle bin modal.
// Extracted from src/app.js during Phase 5 Wave 2 modularization.

export function createTrashModal(ctx) {
  let trashKind = 'jobs';
  const $ = ctx.$;
  const esc = ctx.esc;

  function label(row) {
    if (trashKind === 'jobs') return (row.clients && row.clients.name) || 'Заявка без клиента';
    const pts = (row.route_stops || []).filter(s => s && s.name && !['start', 'place', 'wp'].includes(s.type));
    return pts.length
      ? pts.map(s => String(s.name).split(' · ')[0]).slice(0, 2).join(', ')
      : ctx.tripPeriod(row.date_from, row.date_to);
  }

  function meta(row) {
    const left = ctx.trashDaysLeft(row.deleted_at);
    const deleted = new Date(row.deleted_at);
    const when = isNaN(deleted) ? '' : deleted.toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
    const ttl = left === 0
      ? 'будет удалено при ближайшей очистке'
      : 'осталось ' + left + ' ' + ctx.plural(left, 'день', 'дня', 'дней');
    if (trashKind === 'jobs') return [row.equipment && row.equipment.model, when, ttl].filter(Boolean).join(' · ');
    return [ctx.tripPeriod(row.date_from, row.date_to), row.vehicle_label, when, ttl].filter(Boolean).join(' · ');
  }

  async function render() {
    const box = $('trashList');
    const err = $('trashErr');
    if (!box) return;
    err.textContent = '';
    box.innerHTML = '<div class="hint">Загружаю…</div>';
    $('trashTitle').textContent = trashKind === 'jobs' ? 'Корзина заявок' : 'Корзина выездов';
    $('trashTabs').querySelectorAll('[data-trash-kind]').forEach(b => b.classList.toggle('on', b.dataset.trashKind === trashKind));
    const q = trashKind === 'jobs'
      ? ctx.db().from('jobs').select('id,deleted_at,status,clients(name),equipment(model)').not('deleted_at', 'is', null)
      : ctx.db().from('trips').select('id,deleted_at,date_from,date_to,vehicle_label,route_stops').not('deleted_at', 'is', null);
    const { data, error } = await q.order('deleted_at', { ascending: false });
    if (error) {
      box.innerHTML = '';
      err.textContent = error.message;
      return;
    }
    const rows = data || [];
    box.innerHTML = rows.length
      ? rows.map(r => '<div class="trash-row"><div><div class="trash-name">' + esc(label(r)) + '</div><div class="trash-meta">' + esc(meta(r)) + '</div></div><div class="trash-actions"><button class="btn sm" data-trash-restore="' + r.id + '">Восстановить</button><button class="btn sm red" data-trash-purge="' + r.id + '">Удалить навсегда</button></div></div>').join('')
      : '<div class="hint">Корзина пуста.</div>';
    box.querySelectorAll('[data-trash-restore]').forEach(b => { b.onclick = () => restore(b.dataset.trashRestore); });
    box.querySelectorAll('[data-trash-purge]').forEach(b => { b.onclick = () => purge(b.dataset.trashPurge); });
  }

  async function open(kind) {
    if (!ctx.canWrite()) return;
    trashKind = kind || 'jobs';
    $('trashOverlay').classList.add('on');
    await render();
  }

  async function restore(id) {
    const { error } = await ctx.db().rpc('trash_restore', { p_kind: trashKind, p_id: id });
    if (error) {
      $('trashErr').textContent = error.message;
      return;
    }
    ctx.showToast(trashKind === 'jobs' ? 'Заявка восстановлена' : 'Выезд восстановлен');
    await render();
    if (trashKind === 'jobs') await ctx.renderJobs();
    else await ctx.renderTrips();
  }

  async function purge(id) {
    if (!await ctx.confirmDialog('Удалить запись без возможности восстановления? Все связанные данные также будут удалены.', { danger: true, okText: 'Удалить навсегда' })) return;
    $('trashErr').textContent = '';
    if (trashKind === 'jobs') {
      const { data, error } = await ctx.db().from('job_photos').select('path').eq('job_id', id);
      if (error) {
        $('trashErr').textContent = error.message;
        return;
      }
      const paths = (data || []).map(x => x.path).filter(Boolean);
      if (paths.length) {
        const { error: storageError } = await ctx.db().storage.from('job-photos').remove(paths);
        if (storageError) {
          $('trashErr').textContent = 'Не удалось удалить файлы: ' + storageError.message;
          return;
        }
      }
    }
    const { error } = await ctx.db().rpc('trash_delete_forever', { p_kind: trashKind, p_id: id });
    if (error) {
      $('trashErr').textContent = error.message;
      return;
    }
    ctx.showToast('Удалено безвозвратно');
    await render();
  }

  function bind() {
    if ($('jobTrash')) $('jobTrash').onclick = () => open('jobs');
    if ($('orderTrash')) $('orderTrash').onclick = () => open('jobs');
    if ($('tripTrash')) $('tripTrash').onclick = () => open('trips');
    if ($('trashClose')) $('trashClose').onclick = () => $('trashOverlay').classList.remove('on');
    if ($('trashTabs')) {
      $('trashTabs').querySelectorAll('[data-trash-kind]').forEach(b => {
        b.onclick = () => { trashKind = b.dataset.trashKind; render(); };
      });
    }
  }

  return { bind, open, render };
}
