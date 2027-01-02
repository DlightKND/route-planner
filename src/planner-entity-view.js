// Правая панель бруска (26.12.2026): одна шапка и одна таблица сведений для задания, дороги выезда,
// события, заявки и загрузки. Сверху — то, на что нажали: вид и номер, название, время выбранного бруска
// и кто его делает; ниже — проблемы, сведения строками и разделы. Здесь только разметка: права,
// действия и данные остаются у рабочего места.
import {plannerEscape as esc,plannerShort as short,plannerIcon,plannerPersonName,plannerDurationMinutes} from './planner-view.js';
import {plannerClock as clock,plannerPartPeople} from './core/planner-workspace.js';

const WEEKDAY=new Intl.DateTimeFormat('ru-RU',{weekday:'short',timeZone:'UTC'});
// «Пн 05.10» — как в строке дня и в карточке события.
export const plannerDayLabel=date=>{const w=WEEKDAY.format(new Date(date+'T12:00:00Z'));return w.charAt(0).toUpperCase()+w.slice(1)+' '+short(date);};
const attrs=target=>Object.entries(target).map(([key,value])=>`data-${key}="${esc(value)}"`).join(' ');
const first=name=>String(name||'').split(/\s+/)[0];

// Шапка: вид и номер (с цветом статуса справа), название, время, люди, отметки. Всё, кроме названия, необязательно.
// kind — готовая разметка вида (чип события); иначе значок и подпись.
export function entityHeadHTML({icon='',kicker,kind='',status='',title,when='',who='',badges=[],link=''}){
 const marks=badges.filter(Boolean);
 return `<header class="pw-entity-head"><div class="pw-entity-kicker">${kind||`<span class="pw-entity-kind">${icon?plannerIcon(icon):''}${esc(kicker)}</span>`}${status}</div>`
  +`<h2 class="pw-entity-title">${esc(title)}</h2>`
  +(when?`<p class="pw-entity-when">${esc(when)}</p>`:'')
  +(who?`<p class="pw-entity-who">${esc(who)}</p>`:'')
  +(marks.length?`<p class="pw-entity-badges">${marks.map(b=>`<span class="pw-entity-badge" data-tone="${b.tone||'neutral'}">${esc(b.text)}</span>`).join('')}</p>`:'')
  +link+'</header>';
}

// Сведения строками «название — значение»: сроки, объект, связи. Строка со ссылкой ведёт на запись.
export function entityFactsHTML(rows,label='Сведения'){
 const list=rows.filter(r=>r&&(r.value||r.html));if(!list.length)return '';
 return `<dl class="pw-entity-facts" aria-label="${esc(label)}">${list.map(r=>{
  const value=r.html??esc(r.value);
  return `<div class="pw-entity-fact"><dt>${esc(r.label)}</dt><dd>${r.target?`<button type="button" class="pw-entity-fact-link" ${attrs(r.target)}><span>${value}</span>${plannerIcon('chevron')}</button>`:value}</dd></div>`;}).join('')}</dl>`;
}

// Участок маршрута дороги: «Депо → Водоканал» по точкам выезда и плановые км этого участка.
export function plannerRoadLeg(group,trip){
 const [a,b]=String(group?.route_key||'').split('>');if(!a||!b||!trip)return null;
 const stops=trip.route_stops||[],name=key=>{const [lat,lng]=key.split(',').map(Number);const stop=stops.find(s=>Math.abs(Number(s.lat)-lat)<.00002&&Math.abs(Number(s.lng)-lng)<.00002);return stop?.name||null;};
 const leg=(trip.route_plan?.legs||[]).find(l=>l.a===a&&l.b===b),from=name(a),to=name(b);
 return {title:from&&to?`${from} → ${to}`:null,km:leg?.km!=null?Math.round(Number(leg.km)):null};
}

// Что за брусок выбран: время, кто его делает, как размещён. hint — подсказка факта, как на самом бруске.
export function plannerBarSummary(group,part,data,{hint=null}={}){
 if(!group||!part)return null;
 const team=plannerPartPeople(group,part),all=group.people||[],names=team.map(id=>plannerPersonName(data,id));
 const when=`${plannerDayLabel(part.date)} · ${clock(part.start)}–${clock(part.end)} · ${plannerDurationMinutes((part.end-part.start)*60)}`;
 const who=team.length<all.length?`Эту часть делает ${team.length} из ${all.length}: ${names.join(', ')}`:names.join(', ');
 const index=(group.parts||[]).findIndex(p=>p.id===part.id),count=(group.parts||[]).length;
 const badges=[
  count>1&&{text:`Часть ${index+1} из ${count}`},
  group.stale?{text:'План требует проверки',tone:'warning'}:{text:group.manual?'Размещено вручную':'По рабочему времени'},
  hint&&{text:hint.text,tone:hint.tone}
 ];
 return {when,who,badges};
}

// Все интервалы задания; выбранный отмечен, остальные выбираются щелчком.
export function entityIntervalsHTML(groups,data,selection){
 const items=groups.flatMap(g=>(g.parts||[]).map(p=>({g,p}))).sort((x,y)=>x.p.date.localeCompare(y.p.date)||x.p.start-y.p.start);
 if(!items.length)return '<p class="pw-caption">Задание ещё не размещено.</p>';
 return `<div class="pw-entity-intervals">${items.map(({g,p})=>{
  const team=plannerPartPeople(g,p),who=team.length<(g.people||[]).length?' · '+team.map(id=>first(plannerPersonName(data,id))).join(', '):'',current=selection?.source_key===g.source_key&&selection?.part_id===p.id;
  return `<button type="button" class="pw-entity-link entity-link pw-entity-interval" data-pw="choose-part" data-key="${esc(g.source_key)}" data-part="${esc(p.id)}" data-person="${esc(team[0]||'')}"${current?' aria-current="true"':''}><strong>${esc(plannerDayLabel(p.date))} · ${clock(p.start)}–${clock(p.end)}</strong><small>${g.trip_id?'В выезде':'Без выезда'}${esc(who)}${current?' · выбрано':''}</small></button>`;
 }).join('')}</div>`;
}
