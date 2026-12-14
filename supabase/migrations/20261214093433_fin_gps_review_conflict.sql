-- A stale review is a business conflict. Replaying the same request cannot
-- refresh its expected version. Reserve 40001 for real serialization failures.
create or replace function fin.assert_review_version(tid uuid, expected text) returns void
language plpgsql set search_path='' as $$
begin
  if expected is null or expected is distinct from fin.review_version(tid) then
    perform fin.raise_error('revision_conflict','Сверка изменилась. Обновите выезд и проверьте стоянки.', 'review_version','PT409');
  end if;
end $$;
revoke all on function fin.assert_review_version(uuid,text) from public,anon,authenticated;
