// Shared by the journal, trip card and server-side first build. The caller
// supplies the transport. Thresholds, ORS semantics and saved geometry are identical.
import {createRouteReach,estimateRouteChecks,routeBudget,SNAP_RADIUS_M} from './route-reach.js';
import {compactTrackSegments,compactIntervals} from './track-compact.js';
import {rebuildTripTrack} from './trip-presence-recovery.js';
import {simplifyLine} from './geo.js';
import {kyivDate,fromKyiv} from './gps-edit.js';
import {validatedTrackFact} from './fact-track.js';

export function trackReach({post,settings={},cache=new Map(),budget=Infinity,onRequest=null}){
  if(!post) throw new Error('Маршрутизация не настроена. Прежний разбор трека сохранён.');
  const slack=+settings.track_slack>0?+settings.track_slack:1.5;
  return createRouteReach({slack,budget,onRequest,cache,fetchRoute:async(a,b)=>{
    // Радиус привязки шире стандартных 350 м: техника стоит в поле и во
    // дворах, и «рядом нет дороги» не должно решать судьбу точки.
    const gj=await post({coordinates:[[a.lng,a.lat],[b.lng,b.lat]],radiuses:[SNAP_RADIUS_M,SNAP_RADIUS_M]});
    const f=(gj.features||[])[0];
    const sm=(f&&f.properties&&f.properties.summary)||{};
    const sec=+sm.duration, km=(+sm.distance||0)/1000;
    if(!(km>0)||!Number.isFinite(sec)||!Array.isArray(f?.geometry?.coordinates)||f.geometry.coordinates.length<2)throw new Error('Маршрутизатор вернул неполный ответ. Повторите проверку позже.');
    return {km,sec,line:f.geometry.coordinates};
  }});
}

// Откуда выезд начался и где закончился. Стартовая остановка помечена
// типом, финишная — просто последняя остановка маршрута: кнопка «финиш»
// в карточке точки кладёт её в конец списка. Путевые точки без клиента
// опорой быть не могут — у них нет смысла «мы тут были».
export function tripEnds(t){
  const stops=(t&&t.route_stops)||[];
  const start=stops.find(x=>x&&x.type==='start'&&x.lat!=null)||null;
  const real=stops.filter(x=>x&&x.lat!=null&&x.type!=='wp'&&x.type!=='start');
  const finish=real.length?real[real.length-1]:null;
  return {
    start:start?{lat:+start.lat,lng:+start.lng,name:start.name||'старт'}:null,
    finish:finish?{lat:+finish.lat,lng:+finish.lng,name:finish.name||'финиш'}:null
  };
}

// Пороги проверки из настроек.
export function trackOpts(appSettings){
  // The worker runs in UTC. Interpret the departure assumption in the same
  // business timezone on all devices, including both DST transition days.
  const o={departureTime(first,hour){
    const date=kyivDate(first).slice(0,10);
    const departure=fromKyiv(date+'T'+String(hour).padStart(2,'0')+':00');
    return departure<first?departure:fromKyiv(date+'T00:00');
  }};
  if(+appSettings.track_max_kmh>0) o.hardSpeedKmh=+appSettings.track_max_kmh;
  if(+appSettings.track_slack>0) o.slack=+appSettings.track_slack;
  return o;
}

export async function buildSnapshot(context,points,settings,{post,cache,onStep,onRequest,previousRequests=0}={}){
  const raw=points.filter(p=>p.lat!=null&&p.lng!=null);
  if(raw.length<2)return {ok:false,why:'трека нет'};
  const t=context.trip;
  const estimate=estimateRouteChecks(raw,{sites:(context.stops||[]).length});
  const reach=trackReach({post,settings,cache,budget:Math.max(0,routeBudget(estimate)-previousRequests),
    onRequest:n=>onRequest?.(n,estimate)});
  const m=await rebuildTripTrack(raw,{
    ...trackOpts(settings),maxOrsCalls:Infinity,onStep,
    stayRadiusM:settings.stay_radius_m??300,stayMinMinutes:settings.stay_min_minutes??10
  },{...tripEnds(t),plan:t.route_stops,stops:context.stops,started_at:t.started_at,finished_at:t.finished_at},reach);
  m.routeUsage=reach.stats();
  Object.assign(m.presence,{source_digest:context.source_digest,source_from:context.source_from,source_to:context.source_to});
  if(m.verdict.indexOf('трек недостоверен')===0){
    const by=Object.keys(m.reasons||{}).map(k=>k+': '+m.reasons[k]).join('; ');
    return {ok:false,why:m.verdict+(by?('. Причины — '+by):''),measure:m};
  }

  const fact=validatedTrackFact(m);
  if(!fact)return {ok:false,why:'Некорректный итог проверки пробега',measure:m};
  return {ok:true,...fact,measure:m};
}

// РАЗБОР СОХРАНЯЕМ ЦЕЛИКОМ, а не только итог.
//
// Пересчёт вырезает аномалии и достраивает куски по дорогам — и всё это
// жило в памяти вкладки. Обновил страницу: число в карточке осталось, а
// карта пересобралась заново и без маршрутизатора, достроенные отрезки
// превратились обратно в прямые, и километраж на карте разошёлся с
// записанным. Тот самый разрыв «карта про одно, деньги про другое»,
// зашедший с другой стороны.
//
// Линии маршрутов прореживаем: ORS отдаёт их с шагом в единицы метров,
// а на карте разница неразличима. Иначе один выезд с четырьмя достройками
// весит сотни килобайт.
export function slimMeasure(m){
  return {
    km:m.km, trackKm:m.trackKm, roadKm:m.roadKm, lineKm:m.lineKm, jitterKm:m.jitterKm,
    checks:m.checks, weakChecks:m.weakChecks, verdict:m.verdict, reasons:m.reasons,
    at:new Date().toISOString(),
    // Соседние GPS-отрезки и интервалы движения склеиваются: многодневный
    // трек иначе весит мегабайты и не успевает сохраниться (см. track-compact).
    ...(m.presence?{presence:{...m.presence,input_points:undefined,motion_intervals:compactIntervals(m.presence.motion_intervals)}}:{}),
    segments:compactTrackSegments(m.segments||[]).map(g=>({
      kind:g.kind, km:g.km, minutes:g.minutes, ms:g.ms,driveSeconds:g.driveSeconds,driveSource:g.driveSource,gapFromTs:g.gapFromTs,gapToTs:g.gapToTs, why:g.why||null,
      fromTs:g.fromTs, toTs:g.toTs, fromPt:g.fromPt, toPt:g.toPt,
      line:(g.line&&g.line.length>2)?simplifyLine(g.line,0.0002):(g.line||null)
    })),
    // Выброшенные нужны на карте красными кружками. Их может быть много —
    // держим потолок: сотня точек показывает картину, тысяча только весит.
    dropped:(m.dropped||[]).slice(0,200).map(p=>({lat:p.lat,lng:p.lng,ts:p.ts,code:p.code,why:p.why})),
    droppedTotal:(m.dropped||[]).length,
    points:(m.points||[]).filter(p=>p.anchor||p.status==='idle')
      .map(p=>({lat:p.lat,lng:p.lng,ts:p.ts,anchor:p.anchor||null,status:p.status||null}))
  };
}
