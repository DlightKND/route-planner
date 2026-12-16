-- A tab opened before the deduplication rollout can still hold a fragment
-- id with a current review token. Refuse a decision on that raw row even
-- in this case. Keep the existing trip and stay locks, permission checks,
-- review token, successful-operation replay, and grants.
do $guard$
declare
  src text := pg_get_functiondef('public.fin_stay_decide(text,uuid,text,jsonb,jsonb,uuid[],text)'::regprocedure);
  anchor text := 'perform fin.assert_review_version(v_stay.trip_id,p_review_version);';
begin
  if (length(src)-length(replace(src,anchor,'')))/length(anchor) <> 1
     or position('fin.gps_fragment_ids' in src) <> 0 then
    raise exception 'Unexpected definition of public.fin_stay_decide';
  end if;
  execute replace(src,anchor,anchor||$check$
  if v_stay.status='detected' and v_stay.id in (select fin.gps_fragment_ids(v_stay.trip_id)) then
    perform fin.raise_error('revision_conflict',
      'Интервал уже входит в составную стоянку. Обновите сверку.', 'review_version','PT409');
  end if;$check$);
end $guard$;
