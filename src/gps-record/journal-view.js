// Журнал GPS — список записей: только разметка. Поведение — в src/unassigned-tracks.js,
// стили — общий шаблон раздела src/dispatcher/section.css и src/gps-record/journal.css.
import {journalIcon as icon} from '../journal-icons.js';
import {infoHint} from '../info-hints.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export const MODE_LABELS={all:'Все',pending:'Нужна сверка',linked:'Связанные',unlinked:'Без выезда',charged:'Внутренние',archive:'Без проблем маршрута'};

// Каркас по шаблону раздела диспетчера (src/dispatcher/section.css): шапка (название, итог, период,
// фильтры, другие действия), панель (поиск и быстрые фильтры), таблица, низ; рядом — страница записи.
export function shellHTML({manager,vehicles}){
 const modes=manager?['all','pending','linked','unlinked','charged']:['charged'];
 const chip=m=>`<button type="button" class="dp-chip" data-ut-mode="${m}" aria-pressed="false"><span>${esc(!manager&&m==='charged'?'Списания':MODE_LABELS[m])}</span> <b${m==='pending'?' data-ui-tone="warning"':''}>0</b></button>`;
 return `<section class="gj-list dp-scroll" aria-labelledby="journalRegisterTitle">
 <header class="dp-head">
  <div class="dp-title"><h1 id="journalRegisterTitle">Журнал GPS</h1><p class="dp-summary" data-gj-summary></p></div>
  <div class="dp-actions">
   <div class="gj-period" data-journal-period></div>
   <span class="dp-filter"><details class="dp-menu is-sheet" data-gj-menu="filters"><summary class="dp-icon" aria-label="Фильтры журнала">${icon('filters')}</summary><span class="dp-menu-scrim" aria-hidden="true"></span>
    <div class="dp-menu-panel dp-sheet" role="group" aria-label="Фильтры журнала"><div class="dp-sheet-head"><h2>Фильтры</h2><button type="button" class="btn sm ghost" data-gj-reset>Сбросить</button></div>
     <label class="dp-field">Автомобиль<select data-ut-vehicle aria-label="Автомобиль GPS-записи"><option value="">Все автомобили</option>${vehicles.map(v=>`<option value="${esc(v.id)}">${esc(v.label)}</option>`).join('')}</select></label>
     ${manager?`<label class="dp-check"><input type="checkbox" data-ut-gaps> Есть разрывы GPS</label>
     <button type="button" class="dp-chip" data-ut-mode="archive" aria-pressed="false"><span>${MODE_LABELS.archive}</span> <b>0</b></button>`:''}
     <button type="button" class="btn" data-dp-apply>Показать</button>
    </div></details><b class="dp-filter-count" data-gj-filter-count hidden></b></span>
   <details class="dp-menu" data-gj-menu="actions"><summary class="dp-icon" aria-label="Другие действия">⋯</summary><span class="dp-menu-scrim" aria-hidden="true"></span>
    <div class="dp-menu-panel" role="menu">
     ${manager?'<button type="button" class="dp-menu-item" role="menuitem" data-ut-choose>Выбрать записи</button>':''}
     <button type="button" class="dp-menu-item" role="menuitem" data-journal-refresh>Обновить</button>
     ${infoHint('Поездки выездов и GPS-записи без выезда. Проверка маршрута и подтверждение присутствия независимы. Время указано по Киеву.','О журнале GPS')}
    </div></details>
  </div>
 </header>
 <div class="dp-tools">
  <label class="dp-search"><span class="sr-only">Поиск поездок</span><input type="search" data-ut-search placeholder="Номер, техника или выезд" aria-label="Поиск GPS-записей: номер, техника или выезд"></label>
  <div class="dp-chipbar"><div class="dp-chips" role="group" aria-label="Фильтр поездок">${modes.map(chip).join('')}</div></div>
 </div>
 <p class="gj-status dp-hint" role="status"></p>
 <div data-ut-selection></div>
 <div class="dp-card"><table class="dp-table" aria-label="Записи GPS">
  <thead><tr><th scope="col" class="dp-c-main">Запись</th><th scope="col" class="dp-c-state">Статус</th><th scope="col" class="dp-c-nowrap">Период</th><th scope="col">Техника</th><th scope="col" class="dp-c-num">Пробег</th><th scope="col" class="dp-c-acts"><span class="sr-only">Действия</span></th></tr></thead>
  <tbody></tbody></table></div>
 <div class="dp-foot"><span data-gj-shown></span><button type="button" class="btn sm ghost" data-ut-more hidden>Загрузить ещё</button></div>
</section>
<section class="gj-detail" aria-label="Выбранная GPS-запись"></section>`;
}

// Строка записи. Название — единственная ссылка; на узком экране — три строки и кнопки справа.
export function rowHTML(m){
 const id=esc(m.id);
 const title=m.canOpen?`<button type="button" class="dp-open" data-ut-open-link="${id}">${esc(m.title)}</button>`:`<span class="dp-open">${esc(m.title)}</span>`;
 const sub=m.tripId&&m.tripLabel?`<button type="button" class="dp-sublink" data-ut-open-trip="${esc(m.tripId)}">${esc(m.tripLabel)} ↗</button>`:m.sub?esc(m.sub):'';
 const pick=m.pick?`<label class="gj-pick"><input type="checkbox" data-ut-select="${id}" aria-label="Выбрать для объединения: ${esc(m.reference)}"${m.picked?' checked':''}></label>`:'';
 const peek=m.canOpen?`<button type="button" class="btn sm" data-ut-peek="${id}" aria-expanded="${m.peekOpen}" aria-label="${m.peekOpen?'Скрыть трек ':'Показать трек '}${esc(m.reference)}">${m.peekOpen?'Скрыть трек':'Трек'}</button>`:'';
 const meta=[m.period,m.duration,m.km].filter(Boolean).join(' · ');
 return `<tr data-ut-card="${id}" data-dp-row="${id}" class="dp-row${m.active?' is-active':''}${m.canOpen?' is-link':''}">
  <th scope="row" class="dp-c-main"><div class="gj-name">${pick}<div><div class="dp-rec">${title}</div>${sub?`<small class="dp-sub">${sub}</small>`:''}</div></div></th>
  <td class="dp-c-state"><span class="dp-badge" data-ui-tone="${esc(m.tone==='warn'?'warning':m.tone==='ok'?'success':'neutral')}">${esc(m.status)}</span>${m.note?`<small class="dp-note">${esc(m.note)}</small>`:''}</td>
  <td class="dp-c-nowrap"><span>${esc(m.period)}</span>${m.duration?`<small>${esc(m.duration)}</small>`:''}</td>
  <td><span>${esc(m.vehicle)}</span></td>
  <td class="dp-c-num">${esc(m.km||'—')}</td>
  <td class="dp-c-meta">${esc(meta)}</td>
  <td class="dp-c-acts">${peek}${m.canOpen?'<span class="dp-go" aria-hidden="true">'+icon('chevron')+'</span>':''}</td>
 </tr>${m.peekOpen?`<tr class="gj-peek-row" data-ut-peek-row="${id}"><td colspan="7"><div class="gj-peek"><div class="gj-peek-map"><svg class="unassigned-preview" aria-hidden="true"></svg><p role="status">Загружаем трек…</p></div><button type="button" class="btn gj-peek-open" data-ut-peek-map="${id}">Просмотреть на карте</button></div></td></tr>`:''}`;
}

export function emptyHTML(hasFilters){
 return `<tr class="gj-empty-row"><td colspan="7"><div class="dp-empty"><strong>Записи не найдены</strong><p>Измените период или фильтры.</p>${hasFilters?'<div class="dp-empty-acts"><button type="button" class="btn sm" data-ut-reset>Сбросить фильтры</button></div>':''}</div></td></tr>`;
}
