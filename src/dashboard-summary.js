import { infoHint } from './info-hints.js';
import { comparisonChartHTML } from './dashboard-visuals.js';
import { financePlaceholderHTML } from './fin/placeholder.js';
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = (v, digits = 1) => v == null ? '—' : Number(v).toLocaleString('ru-RU', {maximumFractionDigits: digits});
function row(name, plan, fact, unit = '', emphasis = false) {
  const delta = plan > 0 && fact != null ? (fact-plan)/plan*100 : null;
  return `<tr${emphasis?' class="summary-total"':''}><th scope="row">${esc(name)}${unit?`<small>${esc(unit)}</small>`:''}</th><td>${fmt(plan)}</td><td class="summary-fact">${fmt(fact)}</td><td class="summary-delta">${delta == null?'—':`${delta>0?'+':''}${fmt(delta)}%`}</td></tr>`;
}
function table(rows, label) {
  return `<table class="summary-table" aria-label="${esc(label)}"><thead><tr><th scope="col">Показатель</th><th scope="col">План</th><th scope="col">Факт</th><th scope="col">Δ</th></tr></thead><tbody>${rows}</tbody></table>`;
}
const kpi = (label, value, unit, note) => `<div class="summary-kpi"><dt>${esc(label)} ${infoHint(note, `О показателе «${label}»`)}</dt><dd>${fmt(value)}${value == null?'':` <small>${esc(unit)}</small>`}</dd></div>`;

export function dashboardSummaryHTML(metrics, load, {mode = 'charts', canonicalPlan = false, finReview = false} = {}) {
  const m=metrics;
  const operations = row('Выполненные работы',m.normPlan,m.normFact,'нормо-ч')
    +row('Присутствие на объектах',m.presencePlan,m.presenceFact,'чел.-ч')
    +row('Пробег',m.kmPlan,m.kmFact,'км')
    +row('Продолжительность выездов',null,m.tripDuration,'ч · без умножения на команду')
    +row('Дорога · включая достройку',null,m.roadDuration,'ч · без умножения на команду')
    +row('Загрузка с дорогой',load.planPercent,load.factPercent,'% рабочего фонда');
  const chart = (rows,label,commonScale=false) => comparisonChartHTML(rows,{label,commonScale});
  const panel = (kind,html) => `<div data-summary-mode="${kind}"${mode===kind?'':' hidden'}>${html}</div>`;
  const workChart = chart([{label:'Выполненные работы',unit:'нормо-ч',plan:m.normPlan,fact:m.normFact},{label:'Присутствие на объектах',unit:'чел.-ч',plan:m.presencePlan,fact:m.presenceFact},{label:'Пробег',unit:'км',plan:m.kmPlan,fact:m.kmFact},{label:'Загрузка с дорогой',unit:'%',plan:load.planPercent,fact:load.factPercent}],'План и факт работ, пробега и загрузки');
  return `<section class="card summary-section" data-dcard="work"><header><span class="summary-step">01</span><h3>План–факт</h3>${infoHint('Работы — нормочасы принятых заданий, присутствие — проверенное время команды на объектах. Загрузка — работы и дорога / рабочий фонд выбранных инженеров. План берётся из сохранённых маршрутов выездов; '+(canonicalPlan?'Загрузка берётся из размещений канонических заданий: совместное время и дорога учитываются для каждого участника. Нормочасы задания считаются один раз.':'нормочасы распределяются поровну между плановыми участниками, дорога считается для каждого.')+' В факте используются проверенное присутствие и измеренные GPS-интервалы без достроек; экипаж берётся из согласованных стоянок. При пропусках трека, изменении состава экипажа или пересечении движения со стоянками процент факта не рассчитывается. «—» означает, что полного источника факта пока нет. Выезды сгруппированы по дате начала; задания на объектах — по связи с этими выездами, задания в депо и удалённые — по дате начала. Факт отражает текущее подтверждённое состояние, а не исторический снимок на конец периода.', 'Как читать план и факт')}</header>
    ${panel('charts',workChart)}${panel('tables',table(operations,'План и факт работ, пробега и загрузки'))}
    <p class="summary-note">Принято ${m.accepted} из ${m.tasks} заданий · подтверждено ${m.completed} из ${m.trips} выездов. Присутствие — ${m.hoursKnown}/${m.completed}, пробег — ${m.kmKnown}/${m.completed}. Разложение времени — ${m.durationKnown??0}/${m.completed}.</p>

    </section>
    <section class="card summary-section" data-dcard="fin"><header><span class="summary-step">02</span><h3>Финансы</h3></header>
    ${finReview ? '<div id="finReviewHost"></div>' : financePlaceholderHTML({ title: 'Финансы перестраиваются', note: 'Выручка, себестоимость, прибыль и маржа вернутся после перехода на серверную финансовую схему.' })}
    </section>
    <section class="card summary-section" data-dcard="load"><header><span class="summary-step">03</span><h3>Выездная работа</h3>${infoHint('Показатели рассчитываются по подтверждённым выездам и принятым заданиям выбранного периода. Факт загрузки включает проверенное присутствие и измеренную дорогу. По дням план раскладывается по сохранённому началу и рабочим окнам команды.', 'О выездной работе')}</header>
    <dl class="summary-kpis">${kpi('Км на нормочас',m.distancePerNorm,'км/нормо-ч','Пробег подтверждённых выездов / принятый объём работ')}${kpi('Средний выезд',m.averageTripKm,'км','Суммарный факт-пробег / подтверждённые выезды')}${kpi('Средняя скорость GPS',m.speed,'км/ч',`Измеренные участки ${m.motionTrips} выездов; без достроек`)}${kpi('Гарантийность',m.warrantyPct,'%','Гарантийные нормочасы / принятые нормочасы')}</dl>
    <details class="summary-details summary-load-details"><summary>Загрузка по инженерам и дням</summary><p class="summary-note">Фонд: ${fmt(load.fund)} чел.-ч. План с дорогой: ${fmt(load.totalPlan)} чел.-ч (${fmt(load.totalPlanPercent)}%). Полная дорога: ${load.roadKnown} выездов, неполная: ${load.roadUnknown}. Отсутствует полное время присутствия: ${load.presenceUnknown || 0} выездов; нет источника времени для ${load.nonFieldUnknown || 0} невыездных заданий; неполных снимков плана: ${load.planUnknown || 0}.</p>${load.body}${load.chart}</details>
    </section>`;
}
