-- Even a future blanket grant must not expose tickets or temporary routes.
-- The queue owner performs all reads and writes through the guarded RPCs.
create policy gps_queue_no_client_access on gps_worker.jobs
  as restrictive for all to anon,authenticated using (false) with check (false);
