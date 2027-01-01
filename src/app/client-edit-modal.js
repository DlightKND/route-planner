// Client edit modal, map pin repositioning & guarded soft-deletion UI.
// Extracted from src/app.js during Phase 5 Wave 3 modularization.
import {orderCode} from '../entity-codes.js';

export const ACTIVE_JOB = j => j && !j.deleted_at && !['done', 'cancelled'].includes(j.status);

const TASK_STATUS_RU = {
  draft: 'черновик',
  assigned: 'назначено',
  in_progress: 'в работе',
  paused: 'на паузе',
  review: 'на проверке'
};

export function createClientEditModal(ctx) {
  let editPlace = null;
  let editOrig = null;
  let moveMarker = null;

  const $ = ctx.$;
  const esc = ctx.esc;

  function countWord(n, one, few, many) {
    return n + ' ' + ctx.plural(n, one, few, many);
  }

  function clientLoad(id) {
    const eq = (ctx.eqByClient()[id] || []).length;
    const st = ctx.clientStats()[id];
    if (st) return { eq, open: st.open || 0, any: st.jobs || 0 };
    const reqs = (ctx.jobs() || []).filter(j => j.client_id === id && !j.deleted_at);
    return { eq, open: reqs.filter(ACTIVE_JOB).length, any: reqs.length };
  }

  function setEditKind(kind) {
    document.querySelectorAll('#eKind [data-edit-kind]').forEach(b => {
      const on = b.dataset.editKind === kind;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
    $('eKind').dataset.kind = kind;
  }

  function paintEditSwatches() {
    const v = String($('eColor').value).toLowerCase();
    document.querySelectorAll('#editOverlay [data-swatch]').forEach(b => {
      const on = b.dataset.swatch === v;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
  }

  function editShiftKm() {
    return editPlace && editOrig ? ctx.haversineKm(editOrig, editPlace) : 0;
  }

  function paintEditPlace() {
    const p = editPlace || editOrig;
    $('eCoords').value = p ? (Number(p.lat).toFixed(5) + ', ' + Number(p.lng).toFixed(5)) : 'не задано';
    const km = editShiftKm();
    const sh = $('eShift');
    sh.hidden = !(editPlace && km >= 0.01);
    if (!sh.hidden) {
      sh.textContent = 'Новое место: сдвиг ' + (km < 1 ? Math.round(km * 1000) + ' м' : km.toFixed(1).replace('.', ',') + ' км') + ' — сохранится по кнопке «Сохранить».';
    }
  }

  function endMove() {
    if (moveMarker) {
      ctx.map().removeLayer(moveMarker);
      moveMarker = null;
    }
    $('moveBar').hidden = true;
    $('editOverlay').classList.add('on');
    paintEditPlace();
  }

  function edit(id) {
    const c = ctx.clients().find(x => x.id == id);
    if (!c || !ctx.canWrite()) return;
    ctx.setEditId(id);
    ctx.map().closePopup();
    editOrig = (c.lat != null && c.lng != null) ? { lat: +c.lat, lng: +c.lng } : null;
    editPlace = null;
    $('eName').value = c.name;
    $('eDesc').value = c.description || '';
    $('ePhone').value = c.phone || '';
    $('eContact').value = c.contact_person || '';
    $('eAddress').value = c.address || '';
    $('eAccess').value = c.access_notes || '';
    $('eColor').value = c.color || '#9aa1ad';
    paintEditSwatches();
    $('eProfile').innerHTML = '<option value="">— не задан (по умолчанию платный) —</option>'
      + ctx.tariffProfiles().map(p => '<option value="' + p.id + '">' + esc(p.name) + '</option>').join('');
    $('eProfile').value = c.default_profile || '';
    $('eSigner').value = c.signer || '';
    const load = clientLoad(id);
    const busy = !c.is_base && (load.eq > 0 || load.any > 0);
    setEditKind(c.is_base ? 'base' : 'client');
    const baseBtn = document.querySelector('#eKind [data-edit-kind="base"]');
    baseBtn.disabled = busy;
    $('eKindHint').textContent = busy
      ? 'Депо нельзя: у объекта ' + [load.any ? countWord(load.any, 'заявка', 'заявки', 'заявок') : '', load.eq ? 'техника' : ''].filter(Boolean).join(' и ')
      : '';
    $('eSummary').textContent = c.is_base
      ? 'Депо'
      : [countWord(load.eq, 'ед. техники', 'ед. техники', 'ед. техники'), countWord(load.open, 'открытая заявка', 'открытые заявки', 'открытых заявок')].join(' · ');
    $('eGeoBox').hidden = true;
    $('eGeoOpen').setAttribute('aria-expanded', 'false');
    $('eGeo').value = c.address || '';
    $('eGeoRes').innerHTML = '';
    ctx.refDir().customerOptions($('eCustomer'), { selected: c.customer_id || '' }).then(() => ctx.modalUI().markClean('editOverlay'));
    paintEditPlace();
    $('editOverlay').classList.add('on');
  }

  function showDeleteBlockers({ title, text, rows }) {
    const panel = document.createElement('div');
    panel.className = 'delete-blockers';
    panel.innerHTML = '<p>' + esc(text) + '</p><ul>'
      + rows.map((r, i) => '<li><span><strong>' + esc(orderCode(r)) + '</strong> · ' + esc(r.title || 'Задание')
        + '<small>' + esc([TASK_STATUS_RU[r.status] || r.status, r.trip_from ? ('в выезде ' + ctx.shortDate(r.trip_from)) : 'не запланировано'].join(' · '))
        + '</small></span><button type="button" class="btn" data-blocker="' + i + '">Открыть</button></li>').join('')
      + '</ul><div class="row modal-actions"><button type="button" class="btn amber grow" data-blocker-ok>Понятно</button></div>';
    const dialog = ctx.openEntityPanel({ title, panel, trigger: document.activeElement, dispose: true });
    panel.querySelector('[data-blocker-ok]').onclick = () => dialog?.close();
    panel.querySelectorAll('[data-blocker]').forEach(b => {
      b.onclick = () => {
        dialog?.close();
        ctx.openOrder(rows[+b.dataset.blocker].id);
      };
    });
  }

  async function remove(id) {
    const c = ctx.clients().find(x => x.id == id);
    if (!c) return;
    const { data: blockers, error: bErr } = await ctx.db().rpc('client_active_tasks', { p_id: id });
    if (bErr) {
      ctx.notify('Не удалось проверить задания объекта: ' + bErr.message, 'err');
      return;
    }
    if (blockers && blockers.length) {
      showDeleteBlockers({
        title: 'Удалить объект нельзя',
        text: 'У «' + c.name + '» ' + countWord(blockers.length, 'активное задание', 'активных задания', 'активных заданий') + '. Отмените или завершите их — после этого объект можно удалить.',
        rows: blockers
      });
      return;
    }
    const load = clientLoad(id);
    const what = [
      load.eq ? countWord(load.eq, 'ед. техники', 'ед. техники', 'ед. техники') : '',
      load.any ? countWord(load.any, 'заявка', 'заявки', 'заявок') + (load.open ? '' : ' (все закрыты)') : ''
    ].filter(Boolean).join(' и ');
    if (!await ctx.confirmDialog((what ? 'Вместе с ним уйдут ' + what + '. ' : '') + 'Завершённые задания и акты останутся в журнале. Сразу после удаления его можно отменить.', { title: 'Удалить «' + c.name + '»?', danger: true, okText: 'Удалить объект' })) return;
    const { data, error } = await ctx.db().rpc('soft_delete_client', { p_id: id });
    if (error) {
      ctx.notify('Ошибка: ' + error.message, 'err');
      return;
    }
    await ctx.loadAll();
    ctx.undoToast('Объект удалён' + (what ? ' · ' + what : ''), async () => {
      const { error: e2 } = await ctx.db().rpc('restore_deleted', { p_ts: data });
      if (e2) {
        ctx.notify(e2.message, 'err');
        return;
      }
      await ctx.loadAll();
      ctx.showToast('Восстановлено');
    });
  }

  function bind() {
    document.querySelectorAll('#eKind [data-edit-kind]').forEach(b => {
      b.onclick = () => { if (!b.disabled) setEditKind(b.dataset.editKind); };
    });
    document.querySelectorAll('#editOverlay [data-swatch]').forEach(b => {
      b.onclick = () => { $('eColor').value = b.dataset.swatch; paintEditSwatches(); };
    });
    $('eColor').addEventListener('input', paintEditSwatches);
    $('eGeoOpen').onclick = () => {
      const box = $('eGeoBox');
      box.hidden = !box.hidden;
      $('eGeoOpen').setAttribute('aria-expanded', String(!box.hidden));
      if (!box.hidden) $('eGeo').focus();
    };
    $('eGeo').addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        $('eGeoBtn').click();
      }
    });
    $('eGeoBtn').onclick = async () => {
      const q = $('eGeo').value.trim();
      const box = $('eGeoRes');
      if (!q) { box.innerHTML = ''; return; }
      box.innerHTML = '<div class="hint">Ищу…</div>';
      try {
        const data = await ctx.geoSearch(q, 5);
        if (!data.length) {
          box.innerHTML = '<div class="hint">Не найдено. Уточните адрес или переставьте объект на карте.</div>';
          return;
        }
        box.innerHTML = '';
        data.forEach(it => {
          const d = document.createElement('button');
          d.type = 'button';
          d.className = 'pt geo-result';
          d.innerHTML = '<div class="nm" style="font-size: var(--fs-3);font-weight:500">' + esc(it.display_name) + '</div>';
          d.onclick = () => {
            editPlace = { lat: +it.lat, lng: +it.lon };
            box.innerHTML = '';
            $('eGeoBox').hidden = true;
            $('eGeoOpen').setAttribute('aria-expanded', 'false');
            if (!$('eAddress').value.trim()) $('eAddress').value = $('eGeo').value.trim();
            paintEditPlace();
          };
          box.appendChild(d);
        });
      } catch (e) {
        box.innerHTML = '<div class="err">' + esc(e.message || 'Ошибка геокодера.') + '</div>';
      }
    };
    $('eMove').onclick = () => {
      const map = ctx.map();
      const L = ctx.leaflet();
      const p = editPlace || editOrig || map.getCenter();
      $('editOverlay').classList.remove('on');
      ctx.switchTab('map');
      moveMarker = L.marker([p.lat, p.lng], {
        draggable: true,
        autoPan: true,
        keyboard: true,
        title: 'Новое место объекта',
        icon: L.divIcon({ className: 'move-pin', html: '<span></span>', iconSize: [28, 28], iconAnchor: [14, 14] })
      }).addTo(map);
      map.setView([p.lat, p.lng], Math.max(map.getZoom(), 14), { animate: false });
      $('moveMsg').textContent = 'Перетащите объект на новое место';
      $('moveBar').hidden = false;
      $('moveDone').focus();
    };
    $('moveDone').onclick = () => {
      if (moveMarker) {
        const ll = moveMarker.getLatLng();
        editPlace = { lat: ll.lat, lng: ll.lng };
      }
      endMove();
    };
    $('moveCancel').onclick = endMove;
    $('eCancel').onclick = () => $('editOverlay').classList.remove('on');
    $('eDelete').onclick = () => {
      const id = ctx.editId();
      $('editOverlay').classList.remove('on');
      remove(id);
    };
    $('eSave').onclick = async () => {
      const name = $('eName').value.trim();
      if (!name) { $('eName').reportValidity(); return; }
      const km = editShiftKm();
      if (editPlace && km > 2 && !await ctx.confirmDialog('Объект сдвигается на ' + km.toFixed(1).replace('.', ',') + ' км. Сохранить новое место?', { title: 'Новое место объекта', okText: 'Сохранить место' })) return;
      const place = editPlace || editOrig;
      const base = $('eKind').dataset.kind === 'base';
      const rec = {
        name,
        description: $('eDesc').value.trim(),
        phone: $('ePhone').value.trim() || null,
        contact_person: $('eContact').value.trim() || null,
        address: $('eAddress').value.trim() || null,
        access_notes: $('eAccess').value.trim() || null,
        color: $('eColor').value,
        is_base: base,
        default_profile: $('eProfile').value || null,
        signer: $('eSigner').value.trim() || null
      };
      if (!$('eCustomer').disabled) {
        try {
          rec.customer_id = base ? null : await ctx.refDir().resolveCustomer($('eCustomer').value, name);
        } catch (e) {
          ctx.notify('Объект не создан: ' + e.message, 'err');
          return;
        }
      }
      if (place) {
        rec.lat = place.lat;
        rec.lng = place.lng;
      }
      $('eSave').disabled = true;
      const { error } = await ctx.db().from('clients').update(rec).eq('id', ctx.editId());
      $('eSave').disabled = false;
      if (error) {
        ctx.notify('Ошибка: ' + error.message, 'err');
        return;
      }
      editPlace = null;
      $('editOverlay').classList.remove('on');
      await ctx.loadAll();
      ctx.showToast('Изменения сохранены');
    };
  }

  return { bind, edit, remove, clientLoad, countWord, showDeleteBlockers };
}
