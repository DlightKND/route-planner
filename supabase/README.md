# Supabase deployment

The trash purge uses an Edge Function because deleting rows from
`storage.objects` in SQL does not delete the underlying files.

Deploy it with one random shared secret stored in both Edge Functions and
Vault (never commit the value):

```bash
SECRET="$(openssl rand -base64 36)"
supabase secrets set TRASH_PURGE_SECRET="$SECRET" \
  --project-ref anqfbljgfimoaziztdxe
supabase functions deploy trash-purge --project-ref anqfbljgfimoaziztdxe
```

Store `$SECRET` in Vault as `trash_purge_secret`, then apply
`migrations/20260910100000_job_trip_trash.sql`. The migration schedules the
function daily at 03:10 UTC. A manual call without the shared header is denied.

Depot tracking and trip-start reminders use the existing `push-send` function.
Before applying `20260911100000_depot_tracking.sql`, store the same random
`PUSH_SECRET` in Edge Function secrets and Vault under `push_secret`, then deploy:

```bash
supabase secrets set PUSH_SECRET="$PUSH_SECRET" --project-ref anqfbljgfimoaziztdxe
supabase functions deploy push-send --project-ref anqfbljgfimoaziztdxe
```

The migration schedules the planned-start, end-of-shift, and 24-hour escalation
checks every 15 minutes. `push_log` makes those calls idempotent.

## Automatic GPS reconstruction

Deploy `gps-on-finish` with the shared modules from `src/core` before applying
the GPS-on-finish migration. The existing project secrets `ORS_KEY`,
`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are read only in the worker.
A single-file deployment can be built with the pinned project toolchain.

```bash
node_modules/.bin/esbuild supabase/functions/gps-on-finish/index.ts --bundle --platform=neutral --format=esm --charset=utf8 --outfile=.qa-visual/gps-on-finish.js
```

The status transition from `in_progress` to `finished` creates a single
private job. The HTTP call starts after commit. The function authenticates
each request by atomically claiming a short-lived, single-use ticket through
a service-only RPC. The request cannot choose a trip or submit telemetry.
The URL uses the same optional Vault override as the notification functions.
Only the server can read the queue. Inspect counts without exposing tickets.

```sql
select state, issue, count(*) from gps_worker.jobs group by state, issue;
```

The minute job retries delivery or routing failures up to five attempts.
Missing or unreliable telemetry gets three attempts. A long route resumes
from cached pairs after at most 35 new requests per batch. Final states
discard the ticket and temporary route geometry. Manual rebuild remains
available through the GPS journal. No historical trips are enqueued, and
acceptance stays a separate action.
