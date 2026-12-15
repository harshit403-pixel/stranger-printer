# Right Now deployment

For the existing live Supabase project, run only the complete contents of
[`migrations/20261216_shared_print_pool.sql`](migrations/20261216_shared_print_pool.sql) in its SQL Editor,
then deploy the app. Do not run `schema.sql` or the old migrations on the live database.
This upgrade requires the existing Right Now tables. If Right Now has never been
installed, apply `20261215_camera_only.sql` first, then this shared-pool migration.
Do not reapply the old function after the new migration. `schema.sql` includes both
in the correct order for fresh installations.

The migration adds `received_photo_id` (a foreign key to `photos`) and a generated
`received_source` (`photos` or `moments`) to `moment_visitors`. Existing
`received_moment_id` references remain intact. A constraint allows at most one of the
two references per session. No Base64 images are copied into visitor records.
It replaces `exchange_moment` without changing photos, moments, `visitors`,
`exchange_v2`, or settings. It never re-enables gallery uploads.
Rerunning it preserves the selected settings and existing assignments. New installations
start in print-only mode: camera captures are disabled, but printing is available.
Keep the existing Supabase credentials and session namespace for this deployment.

Existing Right Now assignments, deadlines and completion status take precedence and
remain unchanged. The migration also restores legacy `visitors.received_photo_id`
assignments into sessions that have no Right Now assignment, retaining their original
print deadline/completion state. This is a one-time reference backfill, not an image
migration or an extra lookup on each request. Historical gallery uploads do not consume
the camera-capture allowance. Rerunning the migration never replaces an assignment.

Enable camera captures and printing with no expiration:

```sql
update public.exchange_settings
set moments_enabled = true, moments_until = null
where id = true;
```

Enable camera captures for 30 minutes, then automatically return to print-only mode:

```sql
update public.exchange_settings
set moments_enabled = true,
    moments_until = clock_timestamp() + interval '30 minutes'
where id = true;
```

Disable camera captures while keeping printing available:

```sql
update public.exchange_settings
set moments_enabled = false
where id = true;
```

Inspect:

```sql
select moments_enabled, moments_until,
       moments_enabled and (moments_until is null or moments_until > clock_timestamp())
         as captures_active
from public.exchange_settings where id = true;
```

Expiration is enforced by the RPC on each request, after acquiring locks. No cron
or polling is needed. `moments_enabled=true` with a future `moments_until` (or NULL)
allows both captures and printing. When the flag is false or the deadline has expired,
new captures are rejected on the server, including from stale tabs, but printing stays
available. Each visitor gets one
capture and one assigned picture, in either order. Capturing is optional before printing,
and remains available after printing until the one-capture allowance is used, provided
captures are enabled. Existing assignments are never replaced by mode changes or retries.

Printing always selects from both `photos` and `moments`, including previously claimed
pictures in either table. Capture settings do not change selection eligibility, and
selection does not modify historical claims. Both branches exclude pictures whose
`by` field matches the current visitor. Empty collections (including collections
containing only that visitor's own pictures) allow manual retries without consuming a print.

Selection uses a common random-key pivot. Each table's full `random_key` index returns
at most one candidate at or above the pivot; the closest candidate wins. If neither
table returns a candidate, the same bounded seeks wrap below the pivot. The outer
sort sees at most two rows, with no image payloads. There is no table-size counting,
full-collection scan/sort, or `ORDER BY random()`. The full `photos_random_idx` and
`moments_random_idx` are ensured; existing partial indexes remain intact. Visitor row locks
serialize concurrent mutations, preserving one capture and one assigned print per session.
Repeated completion requests do not update records that are already completed.

The API keeps `/api/exchange?pool=moment` as the shared camera-flow endpoint, the same
namespaced visitor cookie, and the existing sessionStorage assignment cache.
Metadata (`photo_type`, `captured_at`, `server_now`)
is returned in the same RPC response even when the cached image is unchanged.
For `moments`, `photo_type` is `moment` and `captured_at` is the server-recorded
submission timestamp, which enables the existing Right Now label and handwritten age.
For `photos`, `photo_type` is `picture` and `captured_at` is NULL, so the image displays
normally without a camera label or timestamp. Metadata and the optional image are
returned by the same RPC, using only the selected source for payload lookup.
Completion and upload responses never return an image. Existing moment and gallery
cache-key formats are preserved. The client can restore a legacy gallery cache into
the shared slot only after server key validation, avoiding a duplicate image download.
The timestamp records server acceptance
of the capture, not the shutter time or user-supplied metadata. The handwritten age
updates locally every 30 seconds, adjusted using server time, with no network polling.

The UI uses the shared print pool. Print picture and the camera button work independently.
The Leave a picture button and gallery picker are removed. Legacy gallery POST upload/print
requests return HTTP 410, including from stale tabs; old records are retained.
The UI provides camera capture only, with front/rear switching and no gallery picker.
Camera access requires HTTPS (localhost is supported for development) and permission.
Browser camera capture is not tamper-proof: modified clients or virtual cameras can
submit other images. The server validates and recompresses images with Sharp.

Validation: `node --test tests/*.test.mjs` and `npm run build`. Database tests use an
isolated PGlite database and never connect to Supabase. PGlite serializes submitted
queries, so these concurrent-call tests verify idempotency and stable per-session assignments,
not lock contention across independent PostgreSQL connections. Manually verify
camera permission, front/rear switching and printing on target mobile devices.
