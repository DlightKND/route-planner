// Журнал GPS — список записей: только разметка. Поведение — в src/unassigned-tracks.js,
// стили — в src/gps-record/journal.css (без !important и без старых слоёв).
import {journalIcon as icon} from '../journal-icons.js';
import {infoHint} from '../info-hints.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export const MODE_LABELS={all:'Все',pending:'Нужна сверка',linked:'Связанные',unlinked:'Без выезда',charged:'Внутренние',archive:'Без проблем маршрута'};

// Каркас: шапка (назад, название, период, фильтры, действия), поиск и быстрые фильтры, таблица, страница записи.
export function shellHTML({manager,vehicles}){
 const modes=manager?['all','pending','linked','unlinked','charged']:['charged'];
 const chip=m=>`<button type="button" data-ut-mode="${m}" aria-pressed="false"><span>${esc(!manager&&m==='charged'?'Списания':MODE_LABELS[m])}</span> <b>0</b></button>`;
 return `<section class="gj-list" aria-labelledby="journalRegisterTitle">
 <header class="gj-head">
  <button type="button" class="btn ghost" data-journal-exit>← Выезды</button>
  <div class="gj-title"><h1 id="journalRegisterTitle">Записи GPS</h1><p data-gj-summary></p></div>
  <div class="gj-period" data-journal-period></div>
  <details class="gj-menu" data-gj-menu="filters"><summary aria-label="Фильтры журнала">${icon('filters')}<b class="gj-menu-count" data-gj-filter-count hidden></b></summary>
   <div class="gj-menu-panel">
    <label class="gj-field">Автомобиль<select data-ut-vehicle aria-label="Автомобиль GPS-записи"><option value="">Все автомобили</option>${vehicles.map(v=>`<option value="${esc(v.id)}">${esc(v.label)}</option>`).join('')}</select></label>
    ${manager?`<label class="gj-check"><input type="checkbox" data-ut-gaps> Есть разрывы GPS</label>
    <button type="button" class="btn ghost" data-ut-mode="archive" aria-pressed="false"><span>${MODE_LABELS.archive}</span> <b>0</b></button>`:''}
   </div></details>
  <details class="gj-menu" data-gj-menu="actions"><summary aria-label="Действия журнала">⋯</summary>
   <div class="gj-menu-panel">
    ${manager?'<button type="button" class="btn ghost" data-ut-choose>Выбрать записи</button>':''}
    <button type="button" class="btn ghost" data-journal-refresh>Обновить</button>
    ${infoHint('Поездки выездов и GPS-записи без выезда. Проверка маршрута и подтверждение присутствия независимы. Время указано по Киеву.','О журнале GPS')}
   </div></details>
 </header>
 <div class="gj-tools">
  <label class="gj-search"><span class="sr-only">Поиск поездок</span><input type="search" data-ut-search placeholder="Номер, техника или выезд" aria-label="Поиск GPS-записей: номер, техника или выезд"></label>
  <div class="gj-filters" role="group" aria-label="Фильтр поездок">${modes.map(chip).join('')}</div>
 </div>
 <p class="gj-status" role="status"></p>
 <div data-ut-selection></div>
 <div class="gj-card"><table class="gj-table" aria-label="Записи GPS">
  <thead><tr><th scope="col">Запись</th><th scope="col">Статус</th><th scope="col">Период</th><th scope="col">Техника</th><th scope="col"><span class="sr-only">Действия</span></th></tr></thead>
  <tbody></tbody></table></div>
 <button type="button" class="btn ghost gj-more" data-ut-more hidden>Загрузить ещё</button>
</section>
<section class="gj-detail" aria-label="Выбранная GPS-запись"></section>`;
}

// Строка записи. На компьютере — таблица, на телефоне — две-три строки текста с кнопками справа.
export function rowHTML(m){
 const id=esc(m.id);
 const title=m.canOpen?`<button type="button" class="gj-open" data-ut-open-link="${id}">${esc(m.title)}</button>`:`<span class="gj-open">${esc(m.title)}</span>`;
 const sub=m.tripId&&m.tripLabel?`<button type="button" class="gj-link" data-ut-open-trip="${esc(m.tripId)}">${esc(m.tripLabel)} ↗</button>`:m.sub?`<small>${esc(m.sub)}</small>`:'';
 const pick=m.pick?`<label class="gj-pick"><input type="checkbox" data-ut-select="${id}" aria-label="Выбрать для объединения: ${esc(m.reference)}"${m.picked?' checked':''}></label>`:'';
 const peek=m.canOpen?`<button type="button" class="btn sm" data-ut-peek="${id}" aria-expanded="${m.peekOpen}" aria-label="${m.peekOpen?'Скрыть трек ':'Показать трек '}${esc(m.reference)}">${m.peekOpen?'Скрыть трек':'Трек'}</button>`:'';
 const open=m.canOpen?`<button type="button" class="btn ghost gj-go" data-ut-details="${id}" aria-label="Открыть запись ${esc(m.reference)}">›</button>`:'';
 return `<tr data-ut-card="${id}" class="${m.active?'is-active':''}${m.canOpen?' is-link':''}">
  <th scope="row" class="gj-c-name"><div class="gj-name">${pick}<div>${title}${sub}</div></div></th>
  <td class="gj-c-state"><span class="gj-badge is-${esc(m.tone)}">${esc(m.status)}</span>${m.note?`<small>${esc(m.note)}</small>`:''}</td>
  <td class="gj-c-when"><span>${esc(m.period)}</span>${m.duration?`<small>${esc(m.duration)}</small>`:''}</td>
  <td class="gj-c-tech"><span>${esc(m.vehicle)}</span>${m.km?`<small>${esc(m.km)}</small>`:''}</td>
  <td class="gj-c-acts">${peek}${open}</td>
 </tr>${m.peekOpen?`<tr class="gj-peek-row" data-ut-peek-row="${id}"><td colspan="5"><div class="gj-peek"><div class="gj-peek-map"><svg class="unassigned-preview" aria-hidden="true"></svg><p role="status">Загружаем трек…</p></div><button type="button" class="btn gj-peek-open" data-ut-peek-map="${id}">Просмотреть на карте</button></div></td></tr>`:''}`;
}

export function emptyHTML(hasFilters){
 return `<tr class="gj-empty-row"><td colspan="5"><div class="gj-empty"><strong>Записи не найдены</strong><p>Измените период или фильтры.</p>${hasFilters?'<button type="button" class="btn sm ghost" data-ut-reset>Сбросить фильтры</button>':''}</div></td></tr>`;
}
