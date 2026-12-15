-- The original leg and the original recovery window travel with the effective
-- segment. They never replace a GPS fix. Automatic rebuilds must not flatten
-- an override or reallocate hours that were already reviewed.
create table fin.gps_edit_log (
  operation_id text primary key,
  trip_id uuid not null references public.trips(id) on delete cascade,
  actor uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  request jsonb not null,
  previous jsonb not null,
  result jsonb not null
);
create index gps_edit_log_by_trip on fin.gps_edit_log(trip_id, recorded_at desc);
alter table fin.gps_edit_log enable row level security;
revoke all on fin.gps_edit_log from public, anon, authenticated;

create table fin.gps_edit_state (
  trip_id uuid primary key references public.trips(id) on delete cascade,
  basis text not null,
  conflict boolean not null default false
);
alter table fin.gps_edit_state enable row level security;
revoke all on fin.gps_edit_state from public, anon, authenticated;

create function fin.gps_basis(d jsonb) returns text language sql immutable set search_path='' as $$
 select md5(jsonb_build_array(d->'segments',d#>'{presence,stays}',d#>'{presence,motion_intervals}',
  d#>'{presence,source_digest}',d#>'{presence,usable}',d#>'{presence,drive_complete}')::text)
$$;

create function fin.gps_leg_id(leg jsonb) returns text language sql immutable set search_path='' as $$
 select md5(jsonb_build_array(coalesce(s->>'gapFromTs',s->>'fromTs'),coalesce(s->>'gapToTs',s->>'toTs'),
  s->'fromPt',s->'toPt',s->>'fromTs',s->>'toTs')::text)
 from (select coalesce(leg->'gps_original',leg) s) b
$$;

-- ORS geometry uses [longitude,latitude]. GPS anchors use {lat,lng}.
create function fin.gps_distance(a jsonb,b jsonb) returns double precision
language sql immutable set search_path='' as $$
 select public.km_between(coalesce(a->>'lat',a->>1)::float8,coalesce(a->>'lng',a->>0)::float8,
  coalesce(b->>'lat',b->>1)::float8,coalesce(b->>'lng',b->>0)::float8)
$$;
create function fin.gps_risk(s jsonb) returns boolean language sql stable set search_path='' as $$
 select coalesce((s->>'kind'='road' and (
  (km>straight*4 and km-straight>20) or (km>30 and offroad>1) or
  (seconds>0 and km*3600/seconds>110))),false)
 from (select (s->>'km')::float8 km,fin.gps_distance(s->'fromPt',s->'toPt') straight,
   greatest(fin.gps_distance(s->'fromPt',s#>'{line,0}'),fin.gps_distance(s->'toPt',s#>'{line,-1}')) offroad,
   coalesce((s->>'driveSeconds')::float8,extract(epoch from ((s->>'toTs')::timestamptz-(s->>'fromTs')::timestamptz))) seconds) q
$$;

create function fin.gps_issues(tid uuid) returns jsonb language plpgsql stable set search_path='' as $$
declare d jsonb; issues jsonb:='[]'; st fin.gps_edit_state;
begin
 select data into d from public.trip_tracks where trip_id=tid;
 select * into st from fin.gps_edit_state where trip_id=tid;
 if st.conflict or (st.trip_id is not null and d#>>'{presence,source_digest}' is distinct from
     dlight_private.trip_position_digest(tid,(d#>>'{presence,source_to}')::timestamptz)) then
   issues:=issues||jsonb_build_object('kind','gps_change','text','Основание правки изменилось. Проверьте сохранённый вариант и повторите достройку.');
 end if;
 if d#>>'{presence,usable}'='true' and d#>>'{presence,version}'='1' and d#>>'{presence,source_digest}' is not null
   and coalesce(d->>'verdict','')<>'' and d->>'verdict' not like 'трек недостоверен%' and
   exists(select from jsonb_array_elements(d->'segments') s where s->>'kind'='road'
   and (s->>'gps_mode'='defer' or (fin.gps_risk(s) and s->>'gps_checked' is distinct from 'true'))) then
   issues:=issues||jsonb_build_object('kind','gps_road','text','Проверьте объезд или уточните неизвестный пробег в GPS-записи.');
 end if;
 return issues;
end $$;

create function fin.gps_editor(tid uuid) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('version',1,'ready',exists(
   select from public.trip_tracks tr where tr.trip_id=tid and tr.data#>>'{presence,version}'='1'
    and tr.data#>>'{presence,usable}'='true' and tr.data#>>'{presence,source_digest}' is not null
    and coalesce(tr.data->>'verdict','')<>'' and tr.data->>'verdict' not like 'трек недостоверен%'),
   'issues',fin.gps_issues(tid),'legs',coalesce((
   select jsonb_agg(jsonb_build_object('key',fin.gps_leg_id(s),'index',n-1,'from',s->>'fromTs','to',s->>'toTs',
     'risk',fin.gps_risk(s),'pending',coalesce(s->>'gps_mode'='defer',false) or
      (fin.gps_risk(s) and s->>'gps_checked' is distinct from 'true')) order by n)
   from public.trip_tracks tr cross join lateral jsonb_array_elements(tr.data->'segments') with ordinality x(s,n)
   where tr.trip_id=tid and s->>'kind' in ('road','line')),'[]'::jsonb),
   'history',coalesce((select jsonb_agg(h) from (select recorded_at,actor, result->'summary' as change
     from fin.gps_edit_log where trip_id=tid order by recorded_at desc limit 30) h),'[]'::jsonb))
$$;

-- Derive the reverse option from consecutive measured pieces only. The caller
-- cannot substitute an arbitrary line or select a different vehicle.
create function fin.gps_reverse(d jsonb,idx integer) returns jsonb language plpgsql stable set search_path='' as $$
declare leg jsonb:=d->'segments'->idx; g jsonb; tail timestamptz;
  pts jsonb:='[]'; dist numeric:=0; tmp jsonb; at_start timestamptz;
begin
 tail:=coalesce(leg->>'gapFromTs',leg->>'fromTs')::timestamptz;
 at_start:=tail;
 for i in reverse idx-1..greatest(idx-80,0) loop
   g:=d->'segments'->i;
   exit when g->>'kind'<>'track' or (g->>'toTs')::timestamptz<>tail
    or at_start-(g->>'fromTs')::timestamptz>interval '60 min';
   if not coalesce(fin.gps_distance(g->'toPt',d->'segments'->(i+1)->'fromPt')<=0.15,false) then exit; end if;
   tmp:=g->'line';
   if jsonb_typeof(tmp) is distinct from 'array' or jsonb_array_length(tmp)<2 then
    tmp:=jsonb_build_array(jsonb_build_array(g#>'{fromPt,lng}',g#>'{fromPt,lat}'),
                            jsonb_build_array(g#>'{toPt,lng}',g#>'{toPt,lat}'));
   end if;
   pts:=pts||(select jsonb_agg(v order by j desc) from jsonb_array_elements(tmp) with ordinality a(v,j));
   dist:=dist+(g->>'km')::numeric;
   tail:=(g->>'fromTs')::timestamptz;
   if fin.gps_distance(g->'fromPt',leg->'toPt')<=0.15 and dist>0 then
     return jsonb_build_object('km',dist,'line',pts);
   end if;
 end loop;
 raise exception 'Предыдущий проезд не совпадает с опорами разрыва.' using errcode='22023';
end $$;

create function fin.gps_path(s jsonb, r jsonb, d jsonb, idx integer) returns jsonb
language plpgsql stable set search_path='' as $$
declare mode text:=r->>'mode'; km numeric; lin jsonb; length_km numeric; via_point jsonb; cursor_at integer:=1;
 src text:=r->>'source'; sec numeric; orig jsonb:=coalesce(s->'gps_original',s);
begin
 if mode='reset' then
   -- A geometry reset must keep an independently adjusted departure.
   if not (s?'gps_mode') then raise exception 'Ручной путь уже снят.' using errcode='PT409'; end if;
   if not (s?'gps_timed') then return orig; end if;
   return orig||jsonb_build_object('fromTs',s->'fromTs','toTs',s->'toTs',
     'ms',s->'ms','minutes',s->'minutes','gps_original',orig,'gps_timed',true,
     'driveSeconds',(s->>'ms')::numeric/1000);
 end if;
 if mode='auto' then
   if s?'gps_mode' then raise exception 'Сначала верните расчётную дорогу.'; end if;
   return s||jsonb_build_object('gps_checked',true,'gps_original',orig,'gps_mode','auto');
 elsif mode='defer' then
   km:=0; src:='Уточнить позже';
 elsif mode='reverse' then
   r:=fin.gps_reverse(d,idx); km:=(r->>'km')::numeric; lin:=r->'line'; src:='Подтверждено водителем';
 elsif mode='manual' then
   km:=(r->>'km')::numeric;
   if coalesce(src,'') not in ('Путевой лист','Одометр','Со слов водителя') then raise exception 'Укажите источник пробега.'; end if;
 elsif mode='route' then
   lin:=r->'line'; km:=(r->>'km')::numeric; sec:=(r->>'sec')::numeric; src:='Маршрут по дорогам';
   if jsonb_typeof(lin) is distinct from 'array' or jsonb_array_length(lin) not between 2 and 20000
     or jsonb_typeof(r->'via') is distinct from 'array' or jsonb_array_length(r->'via')>12
     or sec is null or sec<=0 or sec>=864000 then raise exception 'Маршрут построен не полностью.'; end if;
   if exists(select from jsonb_array_elements(lin||(r->'via')) p where jsonb_typeof(p) is distinct from 'array'
      or jsonb_typeof(p->0) is distinct from 'number' or jsonb_typeof(p->1) is distinct from 'number'
      or abs((p->>0)::float8)>180 or abs((p->>1)::float8)>90)
     or fin.gps_distance(s->'fromPt',lin->0)>1.5 or fin.gps_distance(s->'toPt',lin->-1)>1.5 then
      raise exception 'Маршрут выходит за пределы привязки к GPS.'; end if;
   -- Verify the ordered intermediate anchors against the returned path.
   for via_point in select value from jsonb_array_elements(r->'via') loop
     select min(i) into cursor_at from jsonb_array_elements(lin) with ordinality l(point,i)
      where i>=cursor_at and fin.gps_distance(point,via_point)<=0.5;
     if cursor_at is null then raise exception 'Маршрут пропускает промежуточную точку.'; end if;
   end loop;
   select sum(fin.gps_distance(pt,prev)) into length_km from
    (select pt,lag(pt) over(order by n) prev from jsonb_array_elements(lin) with ordinality q(pt,n)) x where prev is not null;
   if not coalesce(length_km>0 and abs(length_km-km)<=greatest(0.2,km*0.08),false) then
     raise exception 'Пробег не соответствует линии маршрута.'; end if;
 else raise exception 'Недопустимый источник дороги.'; end if;
 if mode<>'defer' and (km is null or km<=0 or km>9999 or
    (mode='manual' and km+0.01<fin.gps_distance(s->'fromPt',s->'toPt'))) then
   raise exception 'Проверьте пробег участка. Он не может быть меньше расстояния по прямой.'; end if;
 return (s-'gps_checked'-'gps_route_sec'-'gps_via')||jsonb_build_object(
   'gps_original',orig,'gps_mode',mode,'gps_source',src,'gps_via',coalesce(r->'via','[]'::jsonb),
   'gps_route_sec',sec,'kind','road','km',km,'line',lin,'why',src,'driveSource',mode,
   'gps_checked',mode<>'defer');
end $$;

-- The only editable time is inside a recovery window. Trim or extend the
-- adjoining estimated motion, splitting a compacted ORS interval if necessary.
create function fin.gps_retime(motions jsonb,a timestamptz,b timestamptz,c timestamptz,d timestamptz)
returns jsonb language plpgsql stable set search_path='' as $$
declare m jsonb; x timestamptz; y timestamptz; spans jsonb:='[]'; removed boolean:=false;
begin
 for m in select value from jsonb_array_elements(motions) loop
  x:=(m->>'from')::timestamptz; y:=(m->>'to')::timestamptz;
  if m->>'source'='ors' and x<=a and y>=b and b>a then
    if removed then raise exception 'Неоднозначная привязка движения.'; end if;
    removed:=true;
    if x<a then spans:=spans||jsonb_build_object('source','ors','from',x,'to',a,'minutes',extract(epoch from(a-x))/60); end if;
    if b<y then spans:=spans||jsonb_build_object('source','ors','from',b,'to',y,'minutes',extract(epoch from(y-b))/60); end if;
  else
    if x<d and y>c then raise exception 'Участок пересекает подтверждённое движение.'; end if;
    spans:=spans||m;
  end if;
 end loop;
 if not removed then raise exception 'Не удалось сопоставить время с дорогой. Обновите достройку.'; end if;
 return spans||jsonb_build_object('source','ors','from',c,'to',d,'minutes',round(extract(epoch from(d-c))/60,3));
end $$;

create function fin.gps_calculate(t public.trips,d jsonb,e jsonb)
returns jsonb language plpgsql stable set search_path='' as $$
declare
 st public.trip_stays; parts jsonb:=coalesce(e->'parts','[]'); r jsonb:=e->'road';
 original jsonb; item jsonb; part jsonb; change jsonb; changes jsonb:='[]'; ev jsonb; selected integer:=0;
 seg jsonb; edited jsonb; source jsonb; affected jsonb:='[]';
 s0 timestamptz; s1 timestamptz; a timestamptz; b timestamptz; c timestamptz; z timestamptz;
 p0 timestamptz; p1 timestamptz; first_at timestamptz; last_at timestamptz;
 left_leg boolean; right_leg boolean; seconds numeric; old_sec numeric;
 km_track numeric; km_road numeric; km_line numeric; new_km numeric; old_min numeric; new_min numeric;
 motions jsonb:=coalesce(d#>'{presence,motion_intervals}','[]'); found_road int:=0;
 idx int; legs jsonb:=d->'segments'; time_changed boolean; road_changed boolean;
 prior jsonb; summary jsonb; previous jsonb:='[]'; proposed jsonb:='[]'; decisions jsonb;
begin
 if jsonb_typeof(legs) is distinct from 'array' or d#>>'{presence,usable}' is distinct from 'true'
    or d#>>'{presence,version}' is distinct from '1' or coalesce(d->>'verdict','')='' or d->>'verdict' like 'трек недостоверен%'
    or jsonb_typeof(parts)<>'array' or jsonb_array_length(parts)>64
    or (jsonb_array_length(parts)=0 and r is null) then raise exception 'Выберите участок сохранённого трека.'; end if;
 if jsonb_array_length(parts)>0 then
   select * into st from public.trip_stays where id=(e->>'stay_id')::uuid and trip_id=t.id
     and id not in (select fin.gps_fragment_ids(t.id));
   if not found or st.presence_evidence is null then raise exception 'Стоянка изменилась.' using errcode='PT409'; end if;
   ev:=st.presence_evidence;
   old_min:=dlight_private.interval_minutes(ev->'gps_intervals')+dlight_private.interval_minutes(ev->'recovery_parts');
   prior:=fin.stay_split(st);
   for part in select value from jsonb_array_elements(ev->'recovery_parts') loop
     select value into change from jsonb_array_elements(parts) where value->>'key'=part->>'key';
     if change is null then changes:=changes||part; continue; end if;
     selected:=selected+1;
     original:=coalesce(part->'gps_original',part);
     a:=(part->>'gap_from')::timestamptz; b:=(part->>'gap_to')::timestamptz;
     if change->>'reset'='true' then
       if not (part?'gps_original') then raise exception 'Правка времени уже снята.' using errcode='PT409'; end if;
       item:=original;
     else
       if coalesce(change->>'from','')!~'(Z|[+-][0-9]{2}:[0-9]{2})$' or coalesce(change->>'to','')!~'(Z|[+-][0-9]{2}:[0-9]{2})$'
         then raise exception 'Задайте дату, время и часовой пояс.'; end if;
       c:=(change->>'from')::timestamptz; z:=(change->>'to')::timestamptz;
       item:=original||jsonb_build_object('gps_original',original,'from',c,'to',z,'minutes',round(extract(epoch from(z-c))/60,3));
     end if;
     c:=(item->>'from')::timestamptz; z:=(item->>'to')::timestamptz;
     if a is null or b is null or c is null or z is null or c<a or z>b or z<c
       or c<t.started_at or z>t.finished_at or (z=c and c<>a and z<>b and change->>'zero' is distinct from 'true')
       then raise exception 'Границы стоянки должны быть внутри разрыва GPS.'; end if;
     changes:=changes||item;
     previous:=previous||part;
     proposed:=proposed||item;
   end loop;
   if selected<>jsonb_array_length(parts) then raise exception 'Изменились части стоянки.' using errcode='PT409'; end if;
   ev:=jsonb_set(ev,'{recovery_parts}',changes);
   select min((q->>'from')::timestamptz),max((q->>'to')::timestamptz) into first_at,last_at
    from jsonb_array_elements(changes||(ev->'gps_intervals')) q where (q->>'to')::timestamptz>(q->>'from')::timestamptz;
   if first_at is null then first_at:=(changes->0->>'from')::timestamptz; last_at:=first_at; end if;
   new_min:=dlight_private.interval_minutes(ev->'gps_intervals')+dlight_private.interval_minutes(changes);
   select coalesce(jsonb_agg(to_jsonb(h)),'[]') into decisions from fin.stay_task_hours h where stay_id=st.id;
 end if;

 -- Retiming is per leg. An island visit has two different legs in one gap.
 for seg,idx in select s,n-1 from jsonb_array_elements(d->'segments') with ordinality l(s,n)
     where s->>'kind' in ('road','line') loop
   source:=coalesce(seg->'gps_original',seg);
   edited:=seg;
   s0:=(seg->>'fromTs')::timestamptz; s1:=(seg->>'toTs')::timestamptz;
   p0:=s0; p1:=s1;
   road_changed:=coalesce(fin.gps_leg_id(seg)=r->>'key',false);
   if road_changed then
     found_road:=found_road+1;
     if r->>'mode' in ('auto','manual','reverse') and r->>'confirmed' is distinct from 'true' then
       raise exception 'Подтвердите источник пробега или путь.'; end if;
     if r->>'mode'='auto' and seg->>'gps_mode'='defer' then raise exception 'Сначала выберите известный маршрут.'; end if;
     edited:=fin.gps_path(seg,r,d,idx);
   end if;
   for part in select value from jsonb_array_elements(previous) loop
     if (part->>'gap_from')::timestamptz is distinct from (source->>'gapFromTs')::timestamptz
        or (part->>'gap_to')::timestamptz is distinct from (source->>'gapToTs')::timestamptz then continue; end if;
     select value into item from jsonb_array_elements(proposed) where value->>'key'=part->>'key';
     left_leg:=part->>'side' in ('before','island') and s1=(part->>'from')::timestamptz;
     right_leg:=part->>'side' in ('after','island') and s0=(part->>'to')::timestamptz;
     if left_leg then p1:=(item->>'from')::timestamptz; end if;
     if right_leg then p0:=(item->>'to')::timestamptz; end if;
   end loop;
   time_changed:=s0<>p0 or s1<>p1;
   if not time_changed and not road_changed then continue; end if;
   if (select count(*) from jsonb_array_elements(d->'segments') q where q->>'kind' in ('road','line')
       and fin.gps_leg_id(q)=fin.gps_leg_id(seg))<>1 then raise exception 'Участок неоднозначен.' using errcode='PT409'; end if;
   seconds:=extract(epoch from(p1-p0)); old_sec:=extract(epoch from(s1-s0));
   if seconds<=0 or seconds is null then raise exception 'Не осталось времени на дорогу.'; end if;
   if time_changed then
     motions:=fin.gps_retime(motions,s0,s1,p0,p1);
     if p0=(source->>'fromTs')::timestamptz and p1=(source->>'toTs')::timestamptz and not (edited?'gps_mode') then
       edited:=source;
     else
       edited:=edited||jsonb_build_object('fromTs',p0,'toTs',p1,'driveSeconds',seconds,'ms',seconds*1000,
         'minutes',round(seconds/60,3),'gps_timed',true,'gps_original',source);
     end if;
   end if;
   if p0=(source->>'fromTs')::timestamptz and p1=(source->>'toTs')::timestamptz then edited:=edited-'gps_timed'; end if;
   if (edited->>'gps_route_sec')::numeric>seconds or ((edited->>'km')::numeric*3600/seconds>300
       and coalesce(r->>'mode','')<>'reset' and (road_changed or not fin.gps_risk(seg))) then
     raise exception 'Путь не помещается в разрыв. Проверьте точки и время отъезда.'; end if;
   if road_changed and r->>'mode'='route' and fin.gps_risk(edited) and r->>'confirmed' is distinct from 'true'
      then raise exception 'Подтвердите необычный маршрут и время.'; end if;
   if time_changed and not road_changed and fin.gps_risk(edited) then edited:=edited-'gps_checked'; end if;
   if exists(select from public.trip_stays other cross join lateral
       jsonb_array_elements(coalesce(other.accepted_intervals,jsonb_build_array(jsonb_build_object('from',other.stay_from,'to',other.stay_to)))) iv
       where other.trip_id=t.id and other.status='approved' and other.id is distinct from st.id
         and (iv->>'from')::timestamptz<p1 and (iv->>'to')::timestamptz>p0) then
     raise exception 'Дорога пересекает подтверждённую стоянку.'; end if;
   legs:=jsonb_set(legs,array[idx::text],edited);
   affected:=affected||jsonb_build_object('key',fin.gps_leg_id(seg),'from',p0,'to',p1,
       'old_km',seg->'km','km',edited->'km','old_seconds',old_sec,'seconds',seconds,'mode',edited->>'gps_mode');
 end loop;
 if r is not null and found_road<>1 then raise exception 'Дорога изменилась. Обновите сверку.' using errcode='PT409'; end if;
 for item in select value from jsonb_array_elements(proposed) loop
   a:=(item->>'from')::timestamptz; b:=(item->>'to')::timestamptz;
   if b<=a then continue; end if;
   if exists(select from jsonb_array_elements(motions||(ev->'gps_intervals')||changes) g1
    where g1->>'key' is distinct from item->>'key' and (g1->>'from')::timestamptz<b and (g1->>'to')::timestamptz>a)
    or exists(select from public.trip_stays other cross join lateral jsonb_array_elements(
       coalesce(other.accepted_intervals,jsonb_build_array(jsonb_build_object('from',other.stay_from,'to',other.stay_to)))) iv
       where other.trip_id=t.id and other.id<>st.id and (other.status='approved' or other.presence_evidence is not null)
       and (iv->>'from')::timestamptz<b and (iv->>'to')::timestamptz>a) then
     raise exception 'Время занято движением, GPS или другой стоянкой.'; end if;
 end loop;

 select coalesce(sum((g1->>'km')::numeric) filter(where g1->>'kind'='track'),0),
        coalesce(sum((g1->>'km')::numeric) filter(where g1->>'kind'='road'),0),
        coalesce(sum((g1->>'km')::numeric) filter(where g1->>'kind'='line'),0)
   into km_track,km_road,km_line from jsonb_array_elements(legs) g1;
 new_km:=km_track+km_road+km_line;
 select coalesce(jsonb_agg(m order by (m->>'from')::timestamptz),'[]') into motions from jsonb_array_elements(motions) m;
 summary:=jsonb_build_object('stay_id',st.id,'previous_minutes',old_min,'minutes',new_min,
   'line_km',km_line,'known_km',km_track+km_road,'prior_split',prior,'parts',proposed,'legs',affected,'before_km',d->'km','km',new_km,
   'fact_km',case when t.fact_km_source='odometer' then t.fact_km
     when exists(select from jsonb_array_elements(legs) u where u->>'gps_mode'='defer') then null else round(new_km,1) end,
   'fact_source',case when t.fact_km_source='odometer' then 'odometer' else 'track' end,
   'pending',exists(select from jsonb_array_elements(legs) seg1 where seg1->>'gps_mode'='defer'));
 d:=d||jsonb_build_object('km',new_km,'roadKm',km_road,'lineKm',km_line,'trackKm',km_track,
    'segments',legs,'presence',(d->'presence')||jsonb_build_object('motion_intervals',motions,
    'drive_minutes',dlight_private.interval_minutes(motions)));
 return jsonb_build_object('track',d,'evidence',ev,'from',first_at,'to',last_at,
   'summary',summary,'hours',decisions,'previous_parts',previous);
end $$;

-- A preview is read-only. The token binds user, review, source and exact draft.
-- Apply always runs the identical calculation again under the trip lock.
create function dlight_private.gps_edit(p_trip_id uuid,p_version text,p_revision integer,p_edit jsonb,
 p_operation_id text default null,p_preview text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor_id uuid:=fin.require_role(array['admin']); t public.trips; d jsonb; old_d jsonb;
 st public.trip_stays; calc jsonb; summary jsonb; token text; request_body jsonb; replay jsonb;
 outcome jsonb; sid uuid; evidence jsonb; rev integer; again boolean; reset_only boolean; stale boolean;
begin
 if auth.uid() is null or not coalesce(dlight_private.responsibility_manager('trip',p_trip_id),false) then
   raise exception 'Только ответственный менеджер может исправлять GPS.' using errcode='42501'; end if;
 request_body:=jsonb_build_array(p_trip_id,p_version,p_revision,p_edit,p_preview);
 if p_operation_id is not null then
   select * into t from public.trips where id=p_trip_id and deleted_at is null for update;
   replay:=fin.op_replay(p_operation_id,'gps_edit_apply',request_body);
   if replay is not null then return replay; end if;
 else select * into t from public.trips where id=p_trip_id and deleted_at is null; end if;
 if t.id is null or t.status not in ('in_progress','finished','done') or
    exists(select from fin.trip_settlements where trip_id=t.id) then
    raise exception 'Сверка выезда закрыта.' using errcode='55000'; end if;
 perform fin.assert_review_version(t.id,p_version);
 if t.workbench_revision is distinct from p_revision then raise exception 'Версия выезда изменилась.' using errcode='PT409'; end if;
 if jsonb_typeof(p_edit) is distinct from 'object' or octet_length(p_edit::text)>2000000 then raise exception 'Некорректная правка.'; end if;
 select data into old_d from public.trip_tracks where trip_id=t.id;
 reset_only:=coalesce(p_edit#>>'{road,mode}','reset')='reset' and not exists(
  select from jsonb_array_elements(p_edit->'parts') part where part->>'reset' is distinct from 'true');
 stale:=old_d#>>'{presence,source_to}' is null or old_d#>>'{presence,source_digest}' is null
   or old_d#>>'{presence,source_digest}' is distinct from dlight_private.trip_position_digest(t.id,(old_d#>>'{presence,source_to}')::timestamptz)
   or exists(select from fin.gps_edit_state where trip_id=t.id and conflict);
 if stale and not reset_only then raise exception 'Снимок GPS изменился. Проверьте достройку.' using errcode='PT409'; end if;
 calc:=fin.gps_calculate(t,old_d,p_edit);
 summary:=calc->'summary'; sid:=(summary->>'stay_id')::uuid;
 token:=md5(jsonb_build_array(actor_id,t.id,p_revision,p_version,p_edit,fin.gps_basis(old_d),summary)::text);
 if p_operation_id is null then return jsonb_build_object('preview',token,'summary',summary); end if;
 if p_preview is distinct from token then raise exception 'Вариант изменился. Проверьте итоги ещё раз.' using errcode='PT409'; end if;
 d:=calc->'track';
 perform set_config('dlight.change_reason','Правка восстановленного участка GPS',true);
 if sid is not null then
   select * into strict st from public.trip_stays where id=sid and trip_id=t.id for update;
   evidence:=calc->'evidence';
   if st.presence_evidence->'gps_intervals' is distinct from evidence->'gps_intervals' then raise exception 'Защищённое время GPS изменилось.'; end if;
   update public.trip_stays set presence_evidence=evidence,stay_from=(calc->>'from')::timestamptz,stay_to=(calc->>'to')::timestamptz,
      status='detected',mgr_by=null,mgr_at=null,minutes_mgr=null,accepted_intervals=null,
      recovery_acceptance=coalesce((select jsonb_object_agg(q->>'key',st.recovery_acceptance->(q->>'key'))
       from jsonb_array_elements(evidence->'recovery_parts') q
       where st.recovery_acceptance?(q->>'key') and not exists(
         select from jsonb_array_elements(p_edit->'parts') x where x->>'key'=q->>'key')),'{}'),
      note='Время исправлено. Сверьте часы по заданиям.'
      where id=sid;
   delete from fin.stay_task_hours where stay_id=sid;
   delete from fin.stay_decisions where stay_id=sid;
   if jsonb_typeof(d#>'{presence,stays}')='array' then
     d:=jsonb_set(d,'{presence,stays}',coalesce((select jsonb_agg(case when q->>'key'=st.recovery_key then
       q||jsonb_build_object('presence_evidence',evidence,'stay_from',calc->'from','stay_to',calc->'to',
        'recovered_minutes',dlight_private.interval_minutes(evidence->'recovery_parts')) else q end order by i)
       from jsonb_array_elements(d#>'{presence,stays}') with ordinality x(q,i)),'[]'));
   end if;
 end if;
 update public.trip_tracks set data=d,km=(d->>'km')::numeric,updated_at=now() where trip_id=t.id;
 if not found then raise exception 'Сохранённый трек отсутствует.'; end if;
 again:=exists(select from jsonb_array_elements(d->'segments') g where g?'gps_original')
    or exists(select from public.trip_stays s cross join lateral jsonb_array_elements(s.presence_evidence->'recovery_parts') p
       where s.trip_id=t.id and p?'gps_original');
 if again or stale then
   insert into fin.gps_edit_state(trip_id,basis,conflict) values(t.id,fin.gps_basis(old_d),stale)
     on conflict(trip_id) do update set conflict=excluded.conflict;
 else delete from fin.gps_edit_state where trip_id=t.id; end if;
 update public.trips set workbench_revision=workbench_revision+1,
    fact_km=case when fact_km_source='odometer' then fact_km when (summary->>'pending')::boolean then null else (summary->>'fact_km')::numeric end,
    fact_km_source=case when fact_km_source='odometer' then fact_km_source when (summary->>'pending')::boolean then null else 'track' end,
    fact_km_note=case when fact_km_source='odometer' then fact_km_note else 'Сверка участка GPS' end
   where id=t.id returning workbench_revision into rev;
 outcome:=jsonb_build_object('trip_revision',rev,'summary',summary);
 insert into fin.gps_edit_log(operation_id,trip_id,actor,request,previous,result)
   values(p_operation_id,t.id,actor_id,p_edit,jsonb_build_object('parts',calc->'previous_parts','hours',calc->'hours',
    'stay',case when sid is not null then to_jsonb(st) end,'legs',(select jsonb_agg(q)
     from jsonb_array_elements(old_d->'segments') q where exists(select from jsonb_array_elements(summary->'legs') a
      where a->>'key'=fin.gps_leg_id(q)))),outcome);
 return fin.op_record(p_operation_id,'gps_edit_apply',request_body,outcome);
end $$;

create function dlight_private.gps_edit_result(p_trip_id uuid,p_operation_id text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=fin.require_role(array['admin']);
begin
 if not coalesce(dlight_private.responsibility_manager('trip',p_trip_id),false) then raise exception 'Доступ запрещён.' using errcode='42501'; end if;
 return (select result from fin.gps_edit_log where trip_id=p_trip_id and operation_id=p_operation_id and actor=uid);
end $$;
create function public.gps_edit_preview(p_trip_id uuid,p_version text,p_revision integer,p_edit jsonb)
returns jsonb language sql set search_path='' as $$
 select dlight_private.gps_edit(p_trip_id,p_version,p_revision,p_edit)
$$;
create function public.gps_edit_apply(p_trip_id uuid,p_version text,p_revision integer,p_edit jsonb,p_operation_id text,p_preview text)
returns jsonb language sql set search_path='' as $$
 select dlight_private.gps_edit(p_trip_id,p_version,p_revision,p_edit,p_operation_id,p_preview)
$$;
create function public.gps_edit_result(p_trip_id uuid,p_operation_id text)
returns jsonb language sql stable set search_path='' as $$
 select dlight_private.gps_edit_result(p_trip_id,p_operation_id)
$$;

-- The existing rebuild validates the digest and locks the trip before this
-- guard. Repeating an automatic pass must leave manual decisions in place.
create function fin.gps_rebuild_guard(t public.trips, incoming jsonb,expected integer) returns jsonb
language plpgsql set search_path='' as $$
declare state fin.gps_edit_state; d jsonb; rev integer; same boolean;
begin
 if exists(select from jsonb_array_elements(incoming->'segments') g where g ?| array['gps_original','gps_mode','gps_checked','gps_timed'])
   or exists(select from jsonb_array_elements(incoming#>'{presence,stays}') x
     cross join lateral jsonb_array_elements(x#>'{presence_evidence,recovery_parts}') p where p?'gps_original') then
    raise exception 'Ручную правку нельзя передать как автодостройку.'; end if;
 select * into state from fin.gps_edit_state where trip_id=t.id;
 if not found then return null; end if;
 if exists(select from fin.trip_settlements where trip_id=t.id) then raise exception 'Выезд принят.' using errcode='55000'; end if;
 if t.workbench_revision is distinct from expected then raise exception 'Обновите выезд.' using errcode='40001'; end if;
 select data into d from public.trip_tracks where trip_id=t.id;
 if not exists(select from jsonb_array_elements(d->'segments') g where g?'gps_original')
   and not exists(select from public.trip_stays s cross join lateral jsonb_array_elements(s.presence_evidence->'recovery_parts') p
      where s.trip_id=t.id and p?'gps_original') then
    delete from fin.gps_edit_state where trip_id=t.id;
    return null;
 end if;
 same:=state.basis=fin.gps_basis(incoming);
 rev:=t.workbench_revision;
 if state.conflict is distinct from (not same) then
    update fin.gps_edit_state set conflict=not same where trip_id=t.id;
    perform set_config('dlight.change_reason','Повторная проверка ручных правок GPS',true);
    update public.trips set workbench_revision=workbench_revision+1 where id=t.id returning workbench_revision into rev;
 end if;
 return jsonb_build_object('revision',rev,'stays_changed',0,'repeated',same,'gps_preserved',true,'gps_conflict',not same,'fact_updated',false);
end $$;

revoke all on function fin.gps_basis(jsonb),fin.gps_leg_id(jsonb),fin.gps_distance(jsonb,jsonb),
 fin.gps_risk(jsonb),fin.gps_issues(uuid),fin.gps_editor(uuid),fin.gps_reverse(jsonb,integer),
 fin.gps_path(jsonb,jsonb,jsonb,integer),fin.gps_retime(jsonb,timestamptz,timestamptz,timestamptz,timestamptz),
 fin.gps_calculate(public.trips,jsonb,jsonb),fin.gps_rebuild_guard(public.trips,jsonb,integer)
 from public,anon,authenticated;
revoke all on function dlight_private.gps_edit(uuid,text,integer,jsonb,text,text),dlight_private.gps_edit_result(uuid,text),
 public.gps_edit_preview(uuid,text,integer,jsonb),public.gps_edit_apply(uuid,text,integer,jsonb,text,text),public.gps_edit_result(uuid,text)
 from public,anon,authenticated;
grant execute on function dlight_private.gps_edit(uuid,text,integer,jsonb,text,text),dlight_private.gps_edit_result(uuid,text),
 public.gps_edit_preview(uuid,text,integer,jsonb),public.gps_edit_apply(uuid,text,integer,jsonb,text,text),public.gps_edit_result(uuid,text)
 to authenticated;

-- Keep existing access checks and signatures, including the nested-stay guard.
create function pg_temp.gps_change(fn regprocedure,needle text,replacement text)
returns void language plpgsql set search_path='' as $$
declare src text:=pg_get_functiondef(fn);
begin
 if (length(src)-length(replace(src,needle,'')))/length(needle)<>1 then
    raise exception 'Unexpected definition of %',fn; end if;
 execute replace(src,needle,replacement);
end $$;
select pg_temp.gps_change('public.fin_gps_review_view(uuid)',
 $a$'key', p->>'key', 'from', p->>'from',$a$,
 $a$'key', p->>'key','side',p->>'side','gap_from',p->'gap_from','gap_to',p->'gap_to','gps_original',p->'gps_original', 'from', p->>'from',$a$);
select pg_temp.gps_change('public.fin_gps_review_view(uuid)',
 $a$'fact_km', v_trip.fact_km,$a$, $a$'fact_km', v_trip.fact_km, 'fact_km_source',v_trip.fact_km_source,$a$);
select pg_temp.gps_change('public.fin_gps_review_view(uuid)',
 $a$'can_accept', not v_settled$a$,
 $a$'editor',fin.gps_editor(p_trip_id),'can_accept', fin.gps_issues(p_trip_id)='[]'::jsonb and not v_settled$a$);
select pg_temp.gps_change('fin.trip_settlement_draft(uuid,integer)',
 $a$'issues', v_issues,$a$, $a$'issues', v_issues||fin.gps_issues(p_trip_id),$a$);
select pg_temp.gps_change('public.fin_trip_accept(text,uuid,integer,uuid[],text)',
 $a$perform fin.assert_review_version(p_trip_id,p_review_version);$a$,
 $a$perform fin.assert_review_version(p_trip_id,p_review_version);
 if fin.gps_issues(p_trip_id)<>'[]'::jsonb then raise exception 'Сначала проверьте исправления дороги в GPS-записи.' using errcode='55000'; end if;$a$);
select pg_temp.gps_change('fin.gps_fragment_ids(uuid)',
 $a$s.stay_from=(part->>'from')::timestamptz and s.stay_to=(part->>'to')::timestamptz$a$,
 $a$s.stay_from=coalesce(part#>>'{gps_original,from}',part->>'from')::timestamptz
    and s.stay_to=coalesce(part#>>'{gps_original,to}',part->>'to')::timestamptz$a$);
select pg_temp.gps_change('dlight_private.track_rebuild_save(uuid,integer,timestamptz,text,jsonb,numeric,text,text)',
 $a$select * into old_track from public.trip_tracks where trip_id=p_trip;$a$,
 $a$proposal:=fin.gps_rebuild_guard(t,p_track,p_expected);
 if proposal is not null then return proposal; end if;
 select * into old_track from public.trip_tracks where trip_id=p_trip;$a$);
select pg_temp.gps_change('dlight_private.gps_supplement_apply(uuid,uuid,integer,integer,text,text,jsonb)',
 $a$answer:=dlight_private.track_rebuild_save(p_trip,p_trip_revision,last_ts,new_digest,p_track_data,null,null,null);$a$,
 $a$answer:=dlight_private.track_rebuild_save(p_trip,p_trip_revision,last_ts,new_digest,p_track_data,null,null,null);
 if answer->>'gps_conflict'='true' then raise exception 'Дополнение меняет основу ручной правки. Сверьте и снимите её перед объединением.' using errcode='40001'; end if;$a$);
select pg_temp.gps_change('dlight_private.presence_intervals(jsonb,jsonb)',
 $a$if r->>'side'='before' then a:=greatest$a$,
 $a$if n=cap and r?'gps_original' then null; elsif r->>'side'='before' then a:=greatest$a$);
drop function pg_temp.gps_change(regprocedure,text,text);
notify pgrst,'reload schema';
