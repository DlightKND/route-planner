
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const n = v => v == null ? '—' : (+v).toLocaleString('ru-RU',{maximumFractionDigits:2});
const time = v => v ? new Date(v).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Kyiv'}) : '—';

export function historyHTML(data, profiles = []) {
  const baseline = data.trip.plan_baseline;
  const entries=data.history||[];
  return `<h3>История выезда</h3><p class="hint">${baseline ? (baseline.source==='legacy_at_first_edit'?'Для старого выезда сохранён план на момент первого изменения. Первоначальный план неизвестен.':'Сохранена исходная версия плана.') : 'Исходная версия будет сохранена при первом изменении.'}</p>`+
    (entries.length?entries.map(h=>`<details class="wb-history"><summary><strong>${esc(h.reason||'Изменение данных выезда')}</strong><span class="hint">${time(h.recorded_at)} · ${esc(h.actor_id?(profiles.find(p=>p.id===h.actor_id)?.full_name||'Менеджер'):'Автоматически')}</span></summary><p class="hint">Версия до изменения: ${h.revision}</p>
      ${h.snapshot.stays?`<p>Сохранено предыдущее состояние ${h.snapshot.stays.length} стоянок.</p>`:`<p>План: ${n(h.snapshot.route_plan?.km)} км · ${(h.snapshot.job_ids||[]).length} заявок · ${esc(h.snapshot.date_from||'дата не задана')}</p><p>${esc((h.snapshot.route_stops||[]).map(s=>s.name).filter(Boolean).join(' → '))}</p>`}</details>`).join(''):'<p class="hint">Изменений пока нет.</p>');
}

export function removedHTML(data,jobs) {
  if (!data.removed.length) return '';
  return `<details class="wb-history"><summary>Исключены из плана · ${data.removed.length}</summary><p class="hint">Посещения и трек сохранены. Исключение из выезда не отменяет саму заявку.</p>${data.removed.map(h=>`<p>${esc(jobs.find(j=>j.id===h.job_id)?.clients?.name||h.snapshot.client_name||('Заявка '+h.job_id.slice(0,8)))} · ${time(h.removed_at)}</p>`).join('')}</details>`;
}
