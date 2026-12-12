# Stranger Printer — Supabase migration
API uses Supabase HTTPS RPC. Every visitor GET reads the database setting. Visitor row locks serialize assignments; upload-first mode also uses SKIP LOCKED for exclusive photo claims. Print-only mode reuses photos without altering claim history. MongoDB dependency is retained only for the old migration tool.

## Existing production: reversible print-only mode

Run `supabase/migrations/20261213_reversible_print_only.sql` in the Supabase SQL Editor, then deploy the app. This migration expects the existing `visitors.received_photo_id` column referencing `photos.id`. It creates only the new settings table and replaces the exchange function; it does not drop/recreate photos or visitors, copy images into visitors, or rewrite session/claim history. It runs in a transaction and can be rerun without resetting the chosen mode. Do not run the MongoDB import script for this update.

The initial mode is print-only. Change it without a frontend deployment:

```sql
-- Enable uploads and require an upload before assigning a new picture:
update public.exchange_settings set uploads_enabled = true where id = true;

-- Pause uploads and allow direct printing from the entire collection:
update public.exchange_settings set uploads_enabled = false where id = true;
```

One assignment is retained per visitor cookie session. Existing assigned/completed sessions are grandfathered across switches, so changing mode never grants a second print or hides a previously assigned picture. In upload-first mode new assignments use unclaimed photos from other visitors; print-only assignments use all photos and preserve old claims. Both modes return the image by looking up the assigned photo ID.

Reload an open page after switching modes to refresh its controls. The RPC enforces the current mode even for stale pages. Browser code calls only `/api/exchange`; `SUPABASE_SERVICE_ROLE_KEY` stays in server environment variables and must never use a `NEXT_PUBLIC_` prefix. Anonymous/authenticated database roles cannot access the settings or execute the exchange function.

Run `node --test tests/exchange.test.mjs` for isolated PostgreSQL migration/function tests. These cover both modes, idempotent requests, mode switches, historical data, permissions and migration reruns. PGlite runs in one backend, so it does not simulate competing PostgreSQL connections; concurrency safety relies on the unique visitor ID plus `SELECT ... FOR UPDATE` within the RPC transaction. Run a multi-connection concurrency smoke test on a staging Supabase database before production rollout.

## Setup / cutover
1. Create a Supabase project. Run `supabase/schema.sql` in its SQL editor.
2. Copy `.env.example` to `.env.local`; enter project URL and legacy service_role JWT (never expose it to the browser). Use Node 22+ and `npm ci`.
3. For existing data: set MongoDB URI/DB locally. Stop old production exchange writes (maintenance/protection) before running `node --env-file=.env.local scripts/migrate.mjs`. Keep old service stopped until cutover to prevent lost writes. Run only against the new, unused target; reruns overwrite target rows. Verify source/target counts and sample states; retain MongoDB as backup. If starting from scratch instead, seed using `npm run seed -- seed-images/photo1.jpg seed-images/photo2.jpg seed-images/photo3.jpg`.
4. Run `npm run dev` and test two isolated browser sessions, reload during printing, concurrent claims, premature completion and duplicate uploads. Do not seed or test with real production data unless authorized; use a separate test project ideally.
5. In existing Vercel project set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for production; link local folder to existing project with `vercel link`, deploy with `vercel --prod`. Do not switch traffic until migration and tests pass. Do not delete old MongoDB data.

## Notes
Cookie and API action contract preserved. No live waiting count is returned because the uploaded UI never displays it. Photos remain compressed inline in database, so monitor DB size and egress; object storage is a future optimization. The printed total remains hardcoded as in original. No moderation, rate limiting or human identity verification is added; these remain necessary for public traffic. Free-tier capacity is not guaranteed. No live database credentials available during implementation.
