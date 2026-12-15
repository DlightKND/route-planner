-- The GPS ingest transaction has no application user. Keep the non-null
-- actor contract of fin.audit_log for all human actions. For a verified
-- device departure, store before/after together in the existing protected
-- trip version history, with the precise session and timestamp.
do $$
declare
 src text:=pg_get_functiondef('fin.freeze_trip_plan(uuid,integer,boolean)'::regprocedure);
 a text:=$old$insert into fin.plan_history(trip_id, plan_version, kind, reason, snapshot, created_by)
  values (p_trip_id, v_plan.plan_version, 'launch'::fin.plan_history_kind, 'Запуск выезда', v_snap, v_uid);

  perform fin.log_audit('trip_plan', p_trip_id, 'launch', 'Запуск выезда', v_before, v_snap);$old$;
 b text:='where trip_id=tid and vehicle_confirmed and state=''draft''';
begin
 src:=replace(src,chr(13),'');
 if strpos(src,a)=0 then raise exception 'Unexpected launch history writer'; end if;
 execute replace(src,a,$device$
  if v_uid is null then
    insert into fin.plan_history(trip_id,plan_version,kind,reason,snapshot,created_by)
    select p_trip_id,v_plan.plan_version,'launch','Автозапуск по GPS · выезд с базы',
      v_snap||jsonb_build_object('launch_source','depot_exit','session_id',s.id,
        'departed_at',s.actual_started_at,'before_launch',v_before),null
    from public.trip_tracking_sessions s
    where s.trip_id=p_trip_id and s.vehicle_id=v_trip.vehicle_id
      and s.state='active' and s.start_source='depot_exit'
      and s.actual_started_at=v_trip.started_at and v_plan.vehicle_confirmed
      and v_plan.vehicle_id=v_trip.vehicle_id;
    if not found then
      raise exception 'Нет подтверждённого выезда с базы для выбранной машины';
    end if;
  else
  $device$||a||chr(10)||'  end if;');
 src:=pg_get_functiondef('fin.flow_gps_start(uuid,uuid,uuid,timestamptz)'::regprocedure);
 if strpos(src,b)=0 then raise exception 'Unexpected GPS eligibility check'; end if;
 execute replace(src,b,b||' and vehicle_id=vid');
end $$;
notify pgrst,'reload schema';
