begin;

create or replace function dlight_private.journal_road_sections(p_trip uuid,p_cuts jsonb)
returns table(id text,base_id text,title text,start_at timestamptz,end_at timestamptz,
  km numeric,measured_km numeric,request_id uuid,"returning" boolean)
language sql stable set search_path='' as $$
  with related as materialized (
    select dlight_private.payment_trip_jobs(p_trip) as job_id
  ), track as (
    select tt.data from public.trip_tracks tt where trip_id=p_trip
  ), raw_segments as materialized (
    select s.n, (s.value->>'fromTs')::timestamptz as a,(s.value->>'toTs')::timestamptz as b,
      case when s.value->>'kind' in ('track','road') and jsonb_typeof(s.value->'km')='number'
           and (s.value->>'km')::numeric>=0 then (s.value->>'km')::numeric end as distance,
      s.value->>'why' like 'возвращение на финиш%' as finish,
      (s.value#>>'{fromPt,lat}')::double precision as flat,(s.value#>>'{fromPt,lng}')::double precision as flng,
      (s.value#>>'{toPt,lat}')::double precision as tlat,(s.value#>>'{toPt,lng}')::double precision as tlng
    from track cross join lateral jsonb_array_elements(
      case when jsonb_typeof(track.data->'segments')='array' then track.data->'segments' else '[]'::jsonb end
    ) with ordinality s(value,n)
    where pg_input_is_valid(s.value->>'fromTs','timestamp with time zone')
      and pg_input_is_valid(s.value->>'toTs','timestamp with time zone')
  ), segments as materialized (
    -- The analyzer keeps a standing vehicle's jitter points without a segment,
    -- so stationary time is uncovered. Uncovered time is a known 0 km unless the
    -- receiver reappears more than 0.5 km away: then the hole is unknown.
    select n,a,b,distance,finish from raw_segments
    union all
    select h.n+0.5,h.pb,h.a,null::numeric,false
    from (select n,a,lag(b) over w as pb,flat,flng,lag(tlat) over w as plat,lag(tlng) over w as plng
          from raw_segments window w as (order by n)) h
    where h.a>h.pb and (h.plat is null or h.flat is null
      or 111.2*sqrt(power(h.flat-h.plat,2)+power((h.flng-h.plng)*cos(radians(h.flat)),2))>0.5)
  ), extent as (
    select min(a) as start_at,max(b) as end_at,bool_or(finish) as depot,
      sum(distance) filter(where finish and a=b) as finish_km,
      bool_or(distance is null) filter(where finish and a=b) as finish_missing
    from segments where b>=a and isfinite(a) and isfinite(b)
  ), observed as (
    select stay.id,coalesce(gps.first,stay.stay_from) as a,coalesce(gps.last,stay.stay_to) as b,
      coalesce(nullif(client.name,''),'Остановка '||row_number() over(order by stay.stay_from,stay.id)) as name,
      case when stay.status='approved' then job.id end as request,
      stay.status='rejected' and stay.note ~ '^Остановка в пути([[:space:]·:.—]|$)' as technical
    from public.trip_stays stay
    left join public.jobs job on job.id=stay.job_id and job.id in (select job_id from related)
    left join public.clients client on client.id=job.client_id
    left join lateral (
      select min((part->>'from')::timestamptz) as first,max((part->>'to')::timestamptz) as last
      from jsonb_array_elements(case when jsonb_typeof(stay.presence_evidence->'gps_intervals')='array'
        then stay.presence_evidence->'gps_intervals' else '[]'::jsonb end) part
      where pg_input_is_valid(part->>'from','timestamp with time zone') and pg_input_is_valid(part->>'to','timestamp with time zone')
    ) gps on true
    where stay.trip_id=p_trip and stay.stay_to>stay.stay_from
      and (gps.first is not null or not (coalesce(stay.presence_evidence,'{}')?'gps_intervals'))
  ), stops as (
    select 'start' as key,start_at as a,start_at as b,'Начало записи' as name,null::uuid as request,false as technical,false as depot
    from extent where start_at is not null
    union all
    select id::text,greatest(a,e.start_at),least(b,e.end_at),name,request,coalesce(technical,false),false
    from observed cross join extent e where a<b and a<=e.end_at and b>e.start_at
    union all
    select 'finish',end_at,end_at,case when depot then 'Депо' else 'Конец записи' end,null,false,coalesce(depot,false)
    from extent where end_at is not null
  ), linked as (
    select *,lag(key) over route as origin,lag(name) over route as origin_name,
      max(b) over (order by a,(key='finish'),b,key rows between unbounded preceding and 1 preceding) as depart
    from stops window route as (order by a,(key='finish'),b,key)
  ), bases as (
    select origin||'~'||key as base,depart as first,a as last,key='finish' as terminal,
      case when l.depot then 'Возврат в депо' else origin_name||' → '||name end as label,
      case when technical then (select s.request from stops s where not s.technical and s.a>=l.b order by s.a,(s.key='finish'),s.key limit 1) else request end as request,
      case when technical then (select s.depot from stops s where not s.technical and s.a>=l.b order by s.a,(s.key='finish'),s.key limit 1) else l.depot end as is_return
    from linked l cross join extent e
    where depart<a or (key='finish' and depart=a and (e.finish_km is not null or e.finish_missing))
  ), edges as (
    select base,first as at,false as cut from bases
    union all
    select base,to_timestamp(value::numeric),true from bases cross join lateral jsonb_array_elements_text(coalesce(p_cuts->base,'[]')) value
    where to_timestamp(value::numeric)>first and to_timestamp(value::numeric)<last
  ), spans as (
    select b.*,e.at as a,coalesce(lead(e.at) over(partition by b.base order by e.at),b.last) as z,
      e.cut from bases b join edges e using(base)
  ), intersections as (
    select r.base,r.a,greatest(r.a,s.a) as lo,least(r.z,s.b) as hi,s.a as sa,s.b as sb,s.distance,s.n
    from spans r join segments s on s.b>s.a and s.a<r.z and s.b>r.a
  ), coverage as (
    select *,greatest(lo,coalesce(max(hi) over(partition by base,a order by lo,n rows between unbounded preceding and 1 preceding),lo)) as used_from
    from intersections
  ), totals as (
    select base,a,sum(extract(epoch from (hi-used_from))) as seconds,
      bool_or(distance is null) as unknown,
      sum(distance*extract(epoch from (hi-used_from))/extract(epoch from (sb-sa))) as distance
    from coverage where hi>used_from group by base,a
  ), distances as (
    select r.*,
      t.base is not null and not t.unknown
        and not (r.terminal and r.z=r.last and coalesce(e.finish_missing,false)) as complete,
      coalesce(t.distance,0)+case when r.terminal and r.z=r.last then coalesce(e.finish_km,0) else 0 end as distance
    from spans r left join totals t on t.base=r.base and t.a=r.a cross join extent e
  ), rounded as (
    select *,round(sum(distance) over section,2)
      -coalesce(round(sum(distance) over preceding_sections,2),0) as measured
    from distances window section as (partition by base order by a rows unbounded preceding),
      preceding_sections as (partition by base order by a rows between unbounded preceding and 1 preceding)
  )
  select base||case when cut then '~'||extract(epoch from a)::bigint::text else '' end,
    base,label,a,z,case when complete then measured end,measured,request,coalesce(is_return,false)
  from rounded order by a,base;
$$;

commit;
