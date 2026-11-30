-- Merge GPS records whose time spans overlap but whose points do not.
--
-- A merged record spans from its first piece to its last one, gaps included.
-- A forgotten piece that falls into such a gap (e.g. 28.11 07:26–09:02 inside
-- 24.11 09:20 – 28.11 10:44) could not be added: the check compared the outer
-- spans. GPS records are full of gaps, so the conflict is now decided by
-- points: two pieces conflict only if their time ranges intersect AND the car
-- has telemetry inside that intersection. Pieces are stored in time order,
-- whatever order the dispatcher chose.

create or replace function dlight_private.unassigned_merge(p_tracks uuid[],p_expected jsonb,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare q public.unassigned_tracks; first_vehicle uuid; ranges jsonb:='[]'; item jsonb; track_key uuid; result_id uuid; quote jsonb; start_ts timestamptz; end_ts timestamptz;
begin
 if auth.uid() is null or coalesce(public.user_role(),'') not in ('admin','logist') then raise exception 'Только диспетчер объединяет поездки'; end if;
 if cardinality(p_tracks) is null or cardinality(p_tracks) not between 2 and 20 or exists(select 1 from unnest(p_tracks) t group by t having count(*)>1) or array_position(p_tracks,null) is not null then raise exception 'Выберите от 2 до 20 разных треков'; end if;
 if length(trim(coalesce(p_reason,''))) not between 3 and 1000 then raise exception 'Укажи основание объединения'; end if;
 -- Stable lock order serializes overlapping selections and avoids deadlocks.
 perform 1 from public.unassigned_tracks where id=any(p_tracks) order by id for update;
 foreach track_key in array p_tracks loop
  select * into q from public.unassigned_tracks where unassigned_tracks.id=track_key;
  if not found or not (q.state='review' and q.ended_at is not null or q.state='recording' and q.last_ts<=now()-interval '5 minutes') then raise exception 'Можно объединить только завершённые треки на разборе'; end if;
  q.ended_at:=coalesce(q.ended_at,q.last_ts);
  if first_vehicle is null then first_vehicle:=q.vehicle_id; end if;
  if q.vehicle_id<>first_vehicle then raise exception 'Выберите треки одной машины'; end if;
  quote:=dlight_private.unassigned_quote(q.id);
  item:=p_expected->q.id::text;
  if (item->>'revision')::integer is distinct from q.revision or (item->>'points')::integer is distinct from (quote->>'points')::integer then raise exception 'GPS или поездка изменились. Повторите просмотр'; end if;
  if (quote->>'points')::integer=0 then raise exception 'У выбранного трека нет GPS-точек'; end if;
  if exists(select 1 from public.vehicle_positions v join dlight_private.unassigned_points(q.id) p on p.vehicle_id=v.vehicle_id and p.ts=v.ts where v.trip_id is not null) then raise exception 'GPS уже привязан к выезду'; end if;
  ranges:=ranges||(select coalesce(jsonb_agg(r||jsonb_build_object('track',q.id)),'[]'::jsonb)
   from jsonb_array_elements(coalesce(q.source_ranges,jsonb_build_array(jsonb_build_object('id',q.id,'from',q.started_at,'to',q.ended_at)))) r);
 end loop;
 -- Conflict = the same telemetry would belong to two selected records.
 if exists(
  select 1 from jsonb_array_elements(ranges) a cross join jsonb_array_elements(ranges) b
  where a->>'track'<b->>'track'
   and (a->>'from')::timestamptz<=(b->>'to')::timestamptz and (b->>'from')::timestamptz<=(a->>'to')::timestamptz
   and exists(select 1 from public.vehicle_telemetry_archive t where t.vehicle_id=first_vehicle and t.trip_id is null
    and t.ts between greatest((a->>'from')::timestamptz,(b->>'from')::timestamptz) and least((a->>'to')::timestamptz,(b->>'to')::timestamptz))
 ) then raise exception 'Треки пересекаются по GPS-точкам. Уберите повторяющийся трек'; end if;
 select jsonb_agg(r-'track' order by (r->>'from')::timestamptz,(r->>'to')::timestamptz),
  min((r->>'from')::timestamptz),max((r->>'to')::timestamptz)
  into ranges,start_ts,end_ts from jsonb_array_elements(ranges) r;
 insert into public.unassigned_tracks(vehicle_id,started_at,last_ts,ended_at,state,review_note,source_ranges)
 values(first_vehicle,start_ts,end_ts,end_ts,'review','Объединены треки: '||cardinality(p_tracks)||'. '||trim(p_reason),ranges) returning id into result_id;
 foreach track_key in array p_tracks loop
  update public.unassigned_tracks set state='merged',ended_at=coalesce(ended_at,last_ts),merged_into=result_id,revision=revision+1 where unassigned_tracks.id=track_key;
  insert into public.unassigned_track_events(track_id,action,actor_id,reason,snapshot) values(track_key,'merge_source',auth.uid(),trim(p_reason),jsonb_build_object('merged_into',result_id));
 end loop;
 insert into public.unassigned_track_events(track_id,action,actor_id,reason,snapshot) values(result_id,'merge',auth.uid(),trim(p_reason),jsonb_build_object('ordered_tracks',p_tracks,'source_ranges',ranges));
 return jsonb_build_object('track_id',result_id,'source_ranges',ranges);
end $$;
revoke all on function dlight_private.unassigned_merge(uuid[],jsonb,text) from public,anon,authenticated;
grant execute on function dlight_private.unassigned_merge(uuid[],jsonb,text) to authenticated;
notify pgrst,'reload schema';
