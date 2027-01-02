import {machineIds} from '../fin/equipment.js';
// Client equipment modal: CRUD, hour-meter readings, maintenance visits & TO job creation.
// Extracted from src/app.js during Phase 5 Wave 3 modularization.

import { ACTIVE_JOB } from './client-edit-modal.js';

export function createEquipmentModal(ctx) {
  let eqClientJobs = [];
  // Тип из старой карточки без модели каталога: только для подсказки и сохранения как есть.
  let legacyKind = '';
  const $ = ctx.$;
  const esc = ctx.esc;

  function eqPaneMode(form) {
    $('eqFormPane').hidden = !form;
    $('eqList').hidden = form;
    $('eqSummary').hidden = form;
    $('eqListActions').hidden = form;
    $('eqFormActions').hidden = !form || !ctx.canWrite();
  }

  function warrantyBadge(e) {
    if (!e.factory_warranty_until) return '';
    const today = ctx.todayISO();
    return e.factory_warranty_until >= today
      ? '<span class="pill good">гар. до ' + esc(e.factory_warranty_until) + '</span>'
      : '<span class="pill warn">гар. истекла ' + esc(e.factory_warranty_until) + '</span>';
  }

  function mhLine(e) {
    const rs = ctx.readingsByEq()[e.id] || [];
    const sv = ctx.eqService(e);
    if (!rs.length && !sv) return '<div class="m" style="color:var(--ink-faint)">моточасы не заведены — «+ замер»</div>';
    const bits = [];
    const last = rs.length ? rs[rs.length - 1] : null;
    if (last) bits.push('счётчик ' + Math.round(+last.moto_hours) + ' мч (' + last.taken_on + ')');
    if (sv && sv.rate > 0) {
      bits.push('темп ' + sv.rate.toFixed(1) + ' мч/сут' + (sv.src === 'client' ? ' (по объекту)' : ''));
    } else if (sv) {
      bits.push('темп не измерен (нужно 2 замера) — грубая оценка');
    } else if (rs.length < 2) {
      bits.push('нужен ещё замер для темпа');
    }
    return '<div class="m">' + bits.join(' · ') + '</div>';
  }

  function eqStatus(e) {
    const sv = ctx.eqService(e);
    if (!sv) return null;
    const what = sv.level?.name && sv.level.name !== 'ТО' ? sv.level.name : 'ТО';
    const at = sv.dueHours != null && sv.rate > 0 ? ' при ' + Math.round(sv.dueHours) + ' мч' : '';
    if (sv.days != null && (sv.rate > 0 || sv.byCalendar)) {
      if (sv.days <= 0) return { tone: 'bad', text: what + at + ' просрочено' + (sv.days < 0 ? ' на ' + Math.abs(sv.days) + ' дн' : '') };
      if (sv.days <= 14) return { tone: 'warn', text: what + at + ' через ' + sv.days + ' дн' };
      return { tone: 'good', text: 'в порядке · ' + what + at + ' через ' + sv.days + ' дн' };
    }
    if (sv.since != null && sv.since >= sv.interval) return { tone: 'bad', text: what + ' просрочено (оценка)' };
    return { tone: 'good', text: what + ': ~' + Math.round(sv.since || 0) + ' из ' + Math.round(sv.interval) + ' мч' };
  }

  function eqOpenJobs(e) {
    return eqClientJobs.filter(j => machineIds(j).includes(e.id) && ACTIVE_JOB(j));
  }

  function eqHistory(e) {
    const profilesList = ctx.profiles() || [];
    const who = id => {
      const p = profilesList.find(x => x.id === id);
      return p ? ctx.personLabel(p) : '';
    };
    const lvlName = id => Object.values(ctx.maintLevels()).flat().find(l => l.id === id)?.name || 'ТО';
    const ev = (ctx.readingsByEq()[e.id] || []).map(r => ({
      d: r.taken_on,
      t: (r.kind === 'service' ? lvlName(r.maintenance_level_id) + ' · ' : 'Замер ') + Math.round(+r.moto_hours) + ' мч',
      w: who(r.created_by)
    }));
    eqClientJobs
      .filter(j => machineIds(j).includes(e.id) && j.status === 'done')
      .forEach(j => ev.push({
        d: j.scheduled_date || String(j.created_at || '').slice(0, 10),
        t: 'Визит · ' + ctx.requestLabel(j, j.id),
        job: j.id
      }));
    if (e.last_service && !ev.some(x => x.d === e.last_service && /^ТО/.test(x.t))) {
      ev.push({ d: e.last_service, t: 'ТО' });
    }
    return ev.filter(x => x.d).sort((a, b) => b.d.localeCompare(a.d)).slice(0, 5);
  }

  async function loadEqClientJobs(cid) {
    const { data, error } = await ctx.db()
      .from('jobs')
      .select('id,number,code,status,equipment_id,equipment_ids,scheduled_date,created_at,client_id,deleted_at')
      .eq('client_id', cid)
      .is('deleted_at', null)
      .not('equipment_id', 'is', null);
    if (error) {
      console.warn('equipment jobs', error);
      return;
    }
    if (cid === ctx.getClientId()) {
      eqClientJobs = data || [];
      if ($('eqOverlay').classList.contains('on') && !$('eqList').hidden) renderList();
    }
  }

  async function reload() {
    const { data } = await ctx.db().from('equipment').select('*').is('deleted_at', null).order('created_at');
    const byClient = {};
    (data || []).forEach(e => { (byClient[e.client_id] = byClient[e.client_id] || []).push(e); });
    ctx.setEqByClient(byClient);
    await ctx.loadReadings();
    renderList();
    ctx.render();
    ctx.onReloaded();
  }

  // Замер моточасов: из окна техники объекта и из карточки техники (там объект не открыт).
  async function addReading(eqId) {
    const e = (ctx.eqByClient()[ctx.getClientId()] || []).find(x => x.id === eqId) || Object.values(ctx.eqByClient() || {}).flat().find(x => x.id === eqId);
    if (!e) return false;
    const rs = ctx.readingsByEq()[eqId] || [];
    const last = rs.length ? rs[rs.length - 1] : null;
    const r = await ctx.promptDialog('Замер моточасов', [
      { key: 'mh', type: 'number', inputmode: 'decimal', min: 0, label: 'Моточасы по счётчику' + (last ? (' (прошлый замер: ' + Math.round(+last.moto_hours) + ' мч от ' + last.taken_on + ')') : ''), value: '' },
      { key: 'd', type: 'date', label: 'Дата', value: ctx.todayISO() }
    ], { okText: 'Записать показание' });
    if (!r) return;
    const mh = parseFloat(String(r.mh).replace(',', '.'));
    if (isNaN(mh) || mh < 0) {
      ctx.notify('Введи моточасы числом.', 'err');
      return;
    }
    if (last && mh < (+last.moto_hours) && !(await ctx.confirmDialog('Показание ' + Math.round(mh) + ' мч меньше прошлого (' + Math.round(+last.moto_hours) + ' мч). Счётчик меняли или это опечатка?', { okText: 'Всё верно' }))) return;
    const rec = { equipment_id: eqId, taken_on: r.d || ctx.todayISO(), moto_hours: mh, kind: 'reading' };
    const { error } = await ctx.db().from('equipment_readings').upsert(rec, { onConflict: 'equipment_id,taken_on' });
    if (error) {
      ctx.notify('Ошибка: ' + error.message, 'err');
      return;
    }
    await reload();
    ctx.showToast('Замер записан');
    return true;
  }

  async function newMaintenanceJob(cid, eid) {
    if (!ctx.canWrite()) return;
    $('eqOverlay').classList.remove('on');
    ctx.map().closePopup();
    await ctx.openJob(null, cid, eid);
    const e = (ctx.eqByClient()[cid] || []).find(x => x.id === eid);
    const catalog = ctx.catalog();
    const lvl = e ? ctx.eqService(e)?.level : null;
    if (lvl && ((lvl.works || []).length || (lvl.materials || []).length)) {
      const added = [];
      const skipped = [];
      for (const w of lvl.works || []) {
        const cw = catalog.find(x => x.id === w.work_id);
        if (!cw) continue;
        if (!(+cw.norm_hours > 0)) { skipped.push(cw.name); continue; }
        if (await ctx.addCatalogWork(cw)) added.push(cw.name);
      }
      for (const m of lvl.materials || []) {
        ctx.partAdd({ name: m.name, qty: +m.qty || 1, unit: m.unit || '' });
      }
      if ($('jbNotes') && !$('jbNotes').value.trim()) {
        $('jbNotes').value = lvl.name + (e.model ? ' · ' + e.model : '');
        $('jbNotes').dispatchEvent(new window.Event('input', { bubbles: true }));
      }
      ctx.showToast('Заявка на ' + lvl.name + ': ' + [
        added.length ? added.length + ' ' + ctx.plural(added.length, 'работа', 'работы', 'работ') : '',
        (lvl.materials || []).length ? (lvl.materials.length + ' ' + ctx.plural(lvl.materials.length, 'материал', 'материала', 'материалов')) : ''
      ].filter(Boolean).join(' и ') + ' из плана ТО');
      if (skipped.length) ctx.notify('Без нормы часов не добавлены: ' + skipped.join(', ') + '. Добавьте их в задании.', 'warn');
      return;
    }
    // Семейство техники — из модели каталога; старое поле типа — только если модели нет.
    const kindOf = x => ctx.eqModels().find(m => m.id === x.model_id)?.kind || x.kind;
    const fits = w => !e || (w.model_ids?.length ? w.model_ids.includes(e.model_id) : (!w.applicable_kinds?.length || w.applicable_kinds.includes(kindOf(e))));
    const w = catalog.find(item => item.is_maintenance && fits(item)) || catalog.find(item => item.is_maintenance);
    if (w && +w.norm_hours > 0 && await ctx.addCatalogWork(w)) ctx.showToast('Заявка на ТО: работа «' + w.name + '» добавлена');
    else if (w) ctx.notify('У работы «' + w.name + '» нет нормы часов — добавьте её в задании.', 'warn');
    else ctx.notify('В каталоге работ нет работы с пометкой «ТО / сервис» — добавьте работу в задании.', 'warn');
  }

  async function recordServiceDialog(e, { jobId = null, title = 'Отметить ТО' } = {}) {
    if (!e) return false;
    const eqModels = ctx.eqModels();
    const maintLevels = ctx.maintLevels();
    const m = e.model_id ? eqModels.find(x => x.id == e.model_id) : null;
    const plan = ctx.planLevels(m, m ? maintLevels[m.id] || [] : []).filter(l => l.id);
    const f = ctx.eqService(e);
    const rs = ctx.readingsByEq()[e.id] || [];
    const last = rs.length ? rs[rs.length - 1] : null;
    const today = ctx.todayISO();
    const fields = [
      { key: 'd', type: 'date', label: 'Дата ТО', value: today, max: today, required: true },
      { key: 'mh', type: 'number', inputmode: 'decimal', min: 0, required: true, label: 'Моточасы по счётчику' + (last ? (' (прошлый замер: ' + Math.round(+last.moto_hours) + ' мч, ' + ctx.shortDate(last.taken_on) + ')') : '') }
    ];
    if (plan.length) {
      fields.push({
        key: 'level',
        type: 'select',
        label: 'Уровень ТО',
        value: f?.level?.id || plan[0].id,
        options: plan.map(l => ({ value: l.id, label: l.name + ' · каждые ' + Number(l.interval_hours) + ' мч' }))
      });
    }
    fields.push({ key: 'note', label: 'Заметка (необязательно)', value: '' });
    const r = await ctx.promptDialog(title + ' · ' + (e.model || 'техника'), fields, { okText: 'Отметить ТО' });
    if (!r) return false;
    const mh = parseFloat(String(r.mh).replace(',', '.'));
    if (!(mh >= 0)) {
      ctx.notify('Введите моточасы числом.', 'err');
      return false;
    }
    const { error } = await ctx.db().rpc('record_equipment_service', {
      p_equipment: e.id,
      p_date: r.d || today,
      p_moto_hours: mh,
      p_level: r.level || null,
      p_job: jobId,
      p_note: (r.note || '').trim() || null
    });
    if (error) {
      ctx.notify('ТО не отмечено: ' + error.message, 'err');
      return false;
    }
    if (!e.last_service || (r.d || today) > e.last_service) e.last_service = r.d || today;
    await ctx.loadReadings();
    ctx.render();
    ctx.refreshCustomerPage();
    const next = ctx.eqService(e);
    ctx.showToast('ТО отмечено' + (next?.dueHours != null ? ' · следующее ' + (next.level?.name || 'ТО') + ' при ' + Math.round(next.dueHours) + ' мч' : ''));
    return true;
  }

  async function afterOrderResult(o) {
    ctx.refreshNotificationsBadge();
    try {
      const works = o?.fin_summary?.works || [];
      const catalog = ctx.catalog();
      const maint = !!o?.fin_summary?.has_service || works.some(w => !!w.is_service || !!(catalog.find(cw => cw.id === w.catalog_id)?.is_service) || /(^|\s)ТО(\b|-|\s|$)/.test(String(w.title || '')));
      if (!maint || !o.equipment_id) return;
      const e = Object.values(ctx.eqByClient()).flat().find(x => x.id === o.equipment_id);
      if (!e) return;
      await recordServiceDialog(e, { jobId: o.job_id, title: 'ТО выполнено — отметьте моточасы' });
    } catch (err) {
      console.warn('Отметка ТО после отчёта не открылась:', err);
    }
  }

  function clearForm() {
    eqPaneMode(false);
    ctx.setEditId(null);
    $('eqModel').value = '';
    legacyKind = '';
    $('eqSerial').value = '';
    $('eqInstalled').value = '';
    $('eqWarranty').value = '';
    $('eqNotes').value = '';
    $('eqLat').value = '';
    $('eqLng').value = '';
    $('eqGeo').value = '';
    $('eqGeoRes').innerHTML = '';
    $('eqErr').textContent = '';
    if ($('eqModelId')) $('eqModelId').value = '';
    $('eqFormTitle').textContent = 'Добавить технику';
    familyHint();
  }

  // Под списком моделей — семейство и производитель выбранной модели.
  function familyHint() {
    const box = $('eqFamily');
    if (!box) return;
    const m = ctx.eqModels().find(x => x.id === $('eqModelId')?.value);
    const legacy = legacyKind.trim();
    box.classList.toggle('warn', !m && !!ctx.getEditId());
    box.textContent = m ? [m.kind ? 'Семейство: ' + m.kind : 'Семейство не указано', m.manufacturer].filter(Boolean).join(' · ')
      : ctx.getEditId() ? 'Модели из каталога нет' + (legacy ? ' (в карточке записано «' + legacy + '»)' : '') + ' — для неё не посчитать ТО.' : '';
  }

  function startEdit(id) {
    const e = (ctx.eqByClient()[ctx.getClientId()] || []).find(x => x.id == id);
    if (!e) return;
    ctx.setEditId(id);
    $('eqModel').value = e.model || '';
    legacyKind = e.kind || '';
    $('eqSerial').value = e.serial || '';
    $('eqInstalled').value = e.installed_on || '';
    $('eqWarranty').value = e.factory_warranty_until || '';
    $('eqNotes').value = e.notes || '';
    $('eqLat').value = e.lat != null ? e.lat : '';
    $('eqLng').value = e.lng != null ? e.lng : '';
    $('eqGeo').value = '';
    $('eqGeoRes').innerHTML = '';
    if ($('eqModelId')) $('eqModelId').value = e.model_id || '';
    $('eqFormTitle').textContent = 'Правка: ' + (e.model || 'техника');
    familyHint();
    eqPaneMode(true);
    ctx.modalUI().markClean('eqOverlay');
    $('eqModel').focus({ preventScroll: true });
  }

  async function remove(id) {
    const e = Object.values(ctx.eqByClient()).flat().find(x => x.id === id);
    if (!e) return;
    const open = eqOpenJobs(e);
    if (open.length) {
      ctx.notify('Удалить нельзя: на технику открыты ' + open.map(j => ctx.requestLabel(j, j.id)).join(', ') + '. Закройте или отмените их.', 'err');
      return;
    }
    if (!await ctx.confirmDialog('«' + (e.model || 'Техника') + '» пропадёт из списка техники объекта. Закрытые заявки и замеры останутся. Сразу после удаления его можно отменить.', { title: 'Удалить технику?', danger: true, okText: 'Удалить технику' })) return;
    const { data, error } = await ctx.db().rpc('soft_delete_equipment', { p_id: id });
    if (error) {
      ctx.notify('Ошибка: ' + error.message, 'err');
      return;
    }
    await reload();
    ctx.undoToast('Техника удалена', async () => {
      const { error: e2 } = await ctx.db().rpc('restore_deleted', { p_ts: data });
      if (e2) {
        ctx.notify(e2.message, 'err');
        return;
      }
      await reload();
      ctx.showToast('Восстановлено');
    });
  }

  function renderList() {
    const box = $('eqList');
    const cid = ctx.getClientId();
    const list = ctx.eqByClient()[cid] || [];
    const c = ctx.clients().find(x => x.id === cid);
    $('eqSummary').textContent = (c ? c.name + ' · ' : '') + ctx.countWord(list.length, 'единица', 'единицы', 'единиц');
    box.innerHTML = list.length ? '' : '<div class="hint">Техники пока нет.</div>';
    list.forEach(e => {
      const d = document.createElement('article');
      d.className = 'eqitem eq-card';
      const st = eqStatus(e);
      const open = eqOpenJobs(e);
      const hist = eqHistory(e);
      const work = open.length
        ? '<button type="button" class="btn eq-job-link" data-eqjob="' + esc(open[0].id) + '"><span class="dot" aria-hidden="true"></span>' + esc(ctx.requestLabel(open[0], open[0].id)) + (open.length > 1 ? ' и ещё ' + (open.length - 1) : '') + '</button>'
        : (ctx.canWriteJob() ? '<button type="button" class="btn' + (st && st.tone !== 'good' ? ' amber' : '') + '" data-eqto="' + e.id + '">Заявка на ТО</button>' : '');
      d.innerHTML = '<div class="eq-card-head"><h4>' + esc(e.model) + (e.kind ? ' <span class="eq-kind">· ' + esc(e.kind) + '</span>' : '') + '</h4>'
        + (ctx.canWrite() ? '<details class="eq-more"><summary class="btn" aria-label="Ещё действия: ' + esc(e.model) + '"><span aria-hidden="true">⋯</span></summary><div class="eq-menu"><button type="button" class="btn ghost" data-eqedit="' + e.id + '">Редактировать</button><button type="button" class="btn ghost red" data-eqdel="' + e.id + '">Удалить технику</button></div></details>' : '')
        + (st ? '<span class="eq-state ' + st.tone + '">' + esc(st.text) + '</span>' : '') + '</div>'
        + '<div class="m">' + [e.serial ? 'S/N ' + esc(e.serial) : '', e.installed_on ? 'уст. ' + esc(e.installed_on) : '', warrantyBadge(e)].filter(Boolean).join(' · ') + '</div>'
        + (e.notes ? '<div class="m">' + esc(e.notes) + '</div>' : '') + mhLine(e)
        + '<div class="eq-card-acts"><button type="button" class="btn" data-mhr="' + e.id + '">+ замер</button><button type="button" class="btn" data-eqsvc="' + e.id + '">Отметить ТО</button>' + work + '</div>'
        + (hist.length ? '<details class="eq-history"><summary>История</summary><ol>' + hist.map(h => '<li><span class="d">' + esc(ctx.shortDate(h.d)) + '</span><span class="t">' + (h.job ? '<button type="button" class="link" data-eqjob="' + esc(h.job) + '">' + esc(h.t) + '</button>' : esc(h.t)) + '</span><span class="w">' + esc(h.w || '') + '</span></li>').join('') + '</ol></details>' : '');
      box.appendChild(d);
    });
    box.querySelectorAll('[data-mhr]').forEach(b => { b.onclick = () => addReading(b.dataset.mhr); });
    box.querySelectorAll('[data-eqsvc]').forEach(b => {
      b.onclick = async () => {
        const e = list.find(x => x.id === b.dataset.eqsvc);
        if (e && await recordServiceDialog(e)) renderList();
      };
    });
    box.querySelectorAll('[data-eqto]').forEach(b => { b.onclick = () => newMaintenanceJob(ctx.getClientId(), b.dataset.eqto); });
    box.querySelectorAll('[data-eqjob]').forEach(b => {
      b.onclick = () => {
        $('eqOverlay').classList.remove('on');
        ctx.openJob(b.dataset.eqjob);
      };
    });
    box.querySelectorAll('[data-eqedit]').forEach(b => { b.onclick = () => startEdit(b.dataset.eqedit); });
    box.querySelectorAll('[data-eqdel]').forEach(b => { b.onclick = () => remove(b.dataset.eqdel); });
  }

  function open(clientId) {
    ctx.setClientId(clientId);
    ctx.setEditId(null);
    eqClientJobs = [];
    ctx.map().closePopup();
    $('eqTitle').textContent = 'Техника';
    $('eqAdd').hidden = !ctx.canWrite();
    ctx.populateEqModelSelect();
    clearForm();
    renderList();
    $('eqOverlay').classList.add('on');
    loadEqClientJobs(clientId);
  }

  function bind() {
    $('eqClose').onclick = () => $('eqOverlay').classList.remove('on');
    $('eqAdd').onclick = () => {
      clearForm();
      eqPaneMode(true);
      ctx.modalUI().markClean('eqOverlay');
      $('eqModelId').focus({ preventScroll: true });
    };
    $('eqFormCancel').onclick = () => {
      clearForm();
      ctx.modalUI().markClean('eqOverlay');
    };
    if ($('eqModelId')) $('eqModelId').onchange = () => {
      const sel = $('eqModelId');
      // Модели нет в каталоге — заводим её здесь же и сразу выбираем.
      if (sel.value === '__new') {
        sel.value = '';
        ctx.newModel?.(id => { ctx.populateEqModelSelect(); sel.value = id; ctx.applyEqModel(); familyHint(); });
        return;
      }
      ctx.applyEqModel();
      familyHint();
    };
    $('eqGeoBtn').onclick = async () => {
      const q = $('eqGeo').value.trim();
      const box = $('eqGeoRes');
      if (!q) { box.innerHTML = ''; return; }
      box.innerHTML = '<div class="hint">Ищу…</div>';
      try {
        const data = await ctx.geoSearch(q, 5);
        if (!data.length) { box.innerHTML = '<div class="hint">Не найдено.</div>'; return; }
        box.innerHTML = '';
        data.forEach(it => {
          const d = document.createElement('button');
          d.type = 'button';
          d.className = 'pt geo-result';
          d.innerHTML = '<div class="nm" style="font-size: var(--fs-3);font-weight:500">' + esc(it.display_name) + '</div>';
          d.onclick = () => {
            $('eqLat').value = (+it.lat).toFixed(6);
            $('eqLng').value = (+it.lon).toFixed(6);
            box.innerHTML = '<div class="hint ok">Координаты заданы.</div>';
          };
          box.appendChild(d);
        });
      } catch (e) {
        box.innerHTML = '<div class="err">' + esc(e.message || 'Ошибка геокодера.') + '</div>';
      }
    };
    $('eqSave').onclick = async () => {
      const modelId = $('eqModelId').value && $('eqModelId').value !== '__new' ? $('eqModelId').value : null;
      const catalogModel = ctx.eqModels().find(m => m.id === modelId);
      if (!catalogModel && !ctx.getEditId()) { $('eqErr').textContent = 'Выберите модель из каталога. Если её нет — «+ Новая модель в каталоге…» в конце списка.'; return; }
      if (catalogModel && !$('eqModel').value.trim()) $('eqModel').value = [catalogModel.manufacturer, catalogModel.model].filter(Boolean).join(' ');
      const model = $('eqModel').value.trim();
      if (!model) { $('eqErr').textContent = 'Введите название.'; return; }
      const num = v => { const t = String(v || '').trim().replace(',', '.'); return t === '' ? null : Number(t); };
      const lat = num($('eqLat').value);
      const lng = num($('eqLng').value);
      if ((lat == null) !== (lng == null) || (lat != null && (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180))) {
        $('eqErr').textContent = 'Координаты: укажите широту и долготу числами — или оставьте обе пустыми.';
        return;
      }
      const rec = {
        client_id: ctx.getClientId(),
        model,
        kind: catalogModel ? (catalogModel.kind || '') : legacyKind.trim(),
        serial: $('eqSerial').value.trim(),
        installed_on: $('eqInstalled').value || null,
        factory_warranty_until: $('eqWarranty').value || null,
        notes: $('eqNotes').value.trim(),
        model_id: modelId,
        lat,
        lng
      };
      $('eqSave').disabled = true;
      let error;
      const editId = ctx.getEditId();
      if (editId) ({ error } = await ctx.db().from('equipment').update(rec).eq('id', editId));
      else ({ error } = await ctx.db().from('equipment').insert(rec));
      $('eqSave').disabled = false;
      if (error) {
        $('eqErr').textContent = 'Ошибка: ' + error.message;
        return;
      }
      await reload();
      clearForm();
      ctx.showToast('Техника сохранена');
    };
  }

  return {
    bind,
    open,
    startEdit,
    renderList,
    reload,
    newMaintenanceJob,
    recordServiceDialog,
    addReading,
    afterOrderResult,
    eqStatus,
    eqHistory,
    warrantyBadge
  };
}
