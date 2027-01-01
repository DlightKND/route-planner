import {entityCode,jobCode} from '../entity-codes.js';
// Soft-deleted requests & trips recycle bin modal.
// Extracted from src/app.js during Phase 5 Wave 2 modularization.

// Корзина открывается для той вкладки диспетчера, из которой её вызвали.
// Пилюли — множественный выбор: можно смотреть одну вкладку или несколько сразу.
export const TRASH_KINDS = [['jobs', 'Заявки'], ['orders', 'Задания'], ['trips', 'Выезды']];
const SINGLE = { jobs: 'Корзина заявок', orders: 'Корзина заданий', trips: 'Корзина выездов' };
const ITEM = { jobs: 'Заявка', orders: 'Задание', trips: 'Выезд' };
const CODE_KIND = { jobs: 'job', orders: 'order', trips: 'trip' };
const RESTORED = { jobs: 'Заявка восстановлена', orders: 'Задание восстановлено', trips: 'Выезд восстановлен' };

export function createTrashModal(ctx) {
  let kinds = new Set(['jobs']);
  let seq = 0;
  const $ = ctx.$;
  const esc = ctx.esc;

  function label(row) {
    if (row._kind === 'orders') return row.title || 'Задание без названия';
    if (row._kind === 'jobs') return (row.clients && row.clients.name) || 'Заявка без объекта';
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
    if (row._kind === 'orders') return [row.job_number != null ? 'Заявка ' + jobCode({ id: row.job_id, number: row.job_number }) : '', row.client_name, when, ttl].filter(Boolean).join(' · ');
    if (row._kind === 'jobs') return [row.equipment && row.equipment.model, when, ttl].filter(Boolean).join(' · ');
    return [ctx.tripPeriod(row.date_from, row.date_to), row.vehicle_label, when, ttl].filter(Boolean).join(' · ');
  }

  function query(kind) {
    // Удалённые задания скрыты от обычного чтения — их отдаёт только корзина.
    if (kind === 'orders') return ctx.db().rpc('trash_orders');
    const q = kind === 'jobs'
      ? ctx.db().from('jobs').select('id,number,code,deleted_at,status,clients(name),equipment(model)')
      : ctx.db().from('trips').select('id,number,code,deleted_at,date_from,date_to,vehicle_label,route_stops');
    return q.not('deleted_at', 'is', null).order('deleted_at', { ascending: false });
  }

  function paintPills() {
    const host = $('trashKinds');
    if (!host) return;
    host.innerHTML = TRASH_KINDS.map(([key, text]) =>
      '<button type="button" class="chip" data-trash-kind="' + key + '" aria-pressed="' + kinds.has(key) + '">' + esc(text) + '</button>').join('');
    host.querySelectorAll('[data-trash-kind]').forEach(b => {
      b.onclick = () => {
        const key = b.dataset.trashKind;
        if (kinds.has(key)) {
          if (kinds.size === 1) return;
          kinds.delete(key);
        } else kinds.add(key);
        render();
      };
    });
  }

  async function render() {
    const box = $('trashList');
    const err = $('trashErr');
    if (!box) return;
    const run = ++seq;
    err.textContent = '';
    paintPills();
    const list = TRASH_KINDS.map(([key]) => key).filter(key => kinds.has(key));
    $('trashTitle').textContent = list.length === 1 ? SINGLE[list[0]] : 'Корзина';
    box.innerHTML = '<div class="hint">Загружаю…</div>';
    const results = await Promise.all(list.map(kind => query(kind).then(r => ({ kind, ...r }))));
    if (run !== seq) return;
    const failed = results.find(r => r.error);
    if (failed) {
      box.innerHTML = '';
      err.textContent = failed.error.message;
      return;
    }
    const many = list.length > 1;
    const rows = results.flatMap(r => (r.data || []).map(row => ({ ...row, _kind: r.kind })))
      .sort((a, b) => Date.parse(b.deleted_at) - Date.parse(a.deleted_at));
    box.innerHTML = rows.length
      ? rows.map(r => '<div class="trash-row" data-trash-row="' + r._kind + '"><div>' +
          (many || r.code || r.number != null ? '<div class="trash-type">' + esc(ITEM[r._kind] + (r.code || r.number != null ? ' ' + entityCode(CODE_KIND[r._kind], r) : '')) + '</div>' : '') +
          '<div class="trash-name">' + esc(label(r)) + '</div><div class="trash-meta">' + esc(meta(r)) + '</div></div>' +
          '<div class="trash-actions"><button class="btn sm" data-trash-restore="' + r.id + '" data-kind="' + r._kind + '">Восстановить</button>' +
          '<button class="btn sm red" data-trash-purge="' + r.id + '" data-kind="' + r._kind + '">Удалить навсегда</button></div></div>').join('')
      : '<div class="hint">' + (many ? 'В выбранных разделах корзины пусто.' : 'Корзина пуста.') + '</div>';
    box.querySelectorAll('[data-trash-restore]').forEach(b => { b.onclick = () => restore(b.dataset.kind, b.dataset.trashRestore); });
    box.querySelectorAll('[data-trash-purge]').forEach(b => { b.onclick = () => purge(b.dataset.kind, b.dataset.trashPurge); });
  }

  async function open(kind) {
    if (!ctx.canWrite()) return;
    const list = (Array.isArray(kind) ? kind : [kind || 'jobs']).filter(k => SINGLE[k]);
    kinds = new Set(list.length ? list : ['jobs']);
    $('trashOverlay').classList.add('on');
    await render();
  }

  async function restore(kind, id) {
    const { error } = await ctx.db().rpc('trash_restore', { p_kind: kind, p_id: id });
    if (error) {
      $('trashErr').textContent = error.message;
      return;
    }
    ctx.showToast(RESTORED[kind]);
    await render();
    if (kind === 'jobs') await ctx.renderJobs();
    else if (kind === 'orders') await ctx.renderOrders?.();
    else await ctx.renderTrips();
  }

  async function purge(kind, id) {
    if (!await ctx.confirmDialog('Удалить запись без возможности восстановления? Все связанные данные также будут удалены.', { danger: true, okText: 'Удалить навсегда' })) return;
    $('trashErr').textContent = '';
    if (kind === 'jobs') {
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
    const { error } = await ctx.db().rpc('trash_delete_forever', { p_kind: kind, p_id: id });
    if (error) {
      $('trashErr').textContent = error.message;
      return;
    }
    ctx.showToast('Удалено безвозвратно');
    await render();
  }

  function bind() {
    if ($('jobTrash')) $('jobTrash').onclick = () => open('jobs');
    if ($('orderTrash')) $('orderTrash').onclick = () => open('orders');
    if ($('tripTrash')) $('tripTrash').onclick = () => open('trips');
    if ($('trashClose')) $('trashClose').onclick = () => $('trashOverlay').classList.remove('on');
  }

  return { bind, open, render };
}
