> Image delivery update: [shared CDN caching, migration and deployment runbook](SHARED_IMAGE_DELIVERY.md) supersedes the image caching/egress instructions below.

﻿# Stranger Printer 2.0: implementation and production runbook

Implemented on the existing Next.js, Supabase and Vercel application. No deployment or production database changes were performed. The original printer, animation, motor sounds, camera capture/retake/switching, typography, responsive styling, $PRINTER contract and Pump.fun link, and Vercel Analytics remain.

## What changed

- Active printing selects only non-excluded `moments`, using indexed random-key seeks with wraparound. Historical claims do not exhaust the pool. Captures can be paused independently of printing. Existing camera images, timestamps, assignments and capture allowances are preserved.
- Gallery RPCs/routes/import commands are retired. Legacy gallery assignments are detached in the additive migration; completed sessions retain their completed flag and do not receive a second print. Unfinished legacy sessions can receive a camera assignment. Legacy image rows are not deleted by the migration.
- After the animation and server completion check, optional Like/Dislike buttons show the current visitor's selection. Refresh restores it. A vote can change within its round, with a one-second database cooldown. The server chooses the assigned moment; the client cannot supply one.
- Global rounds follow 00:00 and 12:00 UTC. The database determines their identity and timing. Votes never carry into another round. A completed assignment can be voted on again next round if it remains eligible.
- Finalization orders candidates by likes descending, dislikes ascending, capture time ascending, then ID ascending. At least one like is required. Winners cannot repeat; empty rounds keep the previous featured moment. Edition numbers count successful reveals, not empty rounds.
- Results contain references, immutable final likes, edition, round and reveal timestamp. Finalization uses a transaction advisory lock, per-round exclusive locks, and unique winner/round constraints. Vote transactions share-lock the round and recheck expiry after visitor-lock waits.
- Featured metadata includes only an officially revealed edition, likes and timestamps. **Moment IDs are never public: existing IDs may equal visitor cookie tokens.** Public images are addressed by edition, and no live tallies, dislikes or candidate rankings are exposed.
- Private responses use `no-store`. Featured metadata has a CDN TTL of at most 60 seconds, cut off at the reveal boundary, without stale-while-revalidate. Images use a stable edition URL, browser caching for five minutes and CDN caching for one hour. Metadata refresh does not carry image bytes. Image ETags allow conditional 304 responses without sending image bytes from Supabase or the application, while still checking moderation on revalidation. Countdowns run locally with server timestamps and CDN Age compensation; boundary requests have jitter and four bounded retry attempts, then a manual Retry button.
- A bounded per-instance limiter protects visitor requests; the shared database enforces the vote-change cooldown, eligibility and uniqueness across instances. Anonymous cookies do not prevent someone from creating multiple sessions. This is basic abuse resistance, not identity verification or a distributed IP firewall.
- A private `moments.excluded` flag removes inappropriate pictures from printing, voting and winner selection. Revealed results stay immutable; excluded featured photos are hidden by the public endpoints.
- Removed the unused MongoDB dependency with the retired import functionality. Updated Sharp and overrode PostCSS to patched versions while retaining Next.js 15. Dependency audit: zero known vulnerabilities at validation time.

## SQL deliverables

- Complete additive migration: `supabase/migrations/20261217_stranger_printer_2.sql`.
- Fresh-install schema including the migration: `supabase/schema.sql`. Do not use the entire fresh schema to upgrade an existing production database.
- Optional destructive cleanup with backup and explicit confirmation guard: `supabase/operations/backup_and_delete_legacy_gallery.sql`.
- Camera totals, total votes, current round/time remaining, and revealed winner inspection: `supabase/operations/monitor_competition.sql`.
- Optional pg_cron setup: `supabase/operations/enable_round_cron.sql`.

The cleanup script first requires an independently verified backup, then creates a private in-database archive, clears both known foreign-key assignment columns and deletes only `photos`. It preserves completed/uploaded flags and every camera moment. It deliberately avoids CASCADE so unknown foreign-key dependencies abort safely. The archive still occupies database space until an administrator removes it separately after verifying the independent backup and retention requirements. Do not expose its schema through PostgREST.

Before deleting anything, use a trusted database connection to create a custom-format `pg_dump` backup, store it outside this repository, inspect it with `pg_restore --list`, and restore it to a disposable database. Check image and visitor row counts in that restore. Backups include private session identifiers; protect them like credentials. Only then uncomment the confirmation line in the separate cleanup script. This optional script is not part of normal deployment.

## Capture controls and moderation

Run as a database administrator in the Supabase SQL editor:

```sql
-- Enable indefinitely:
update public.exchange_settings set moments_enabled=true, moments_until=null where id=true;
-- Enable for 30 minutes:
update public.exchange_settings set moments_enabled=true,
  moments_until=clock_timestamp()+interval '30 minutes' where id=true;
-- Disable captures; printing remains available:
update public.exchange_settings set moments_enabled=false where id=true;
-- Exclude a moment (use an ID obtained privately by an administrator):
update public.moments set excluded=true where id='REPLACE_WITH_PRIVATE_MOMENT_ID';
-- Reinstate if appropriate:
update public.moments set excluded=false where id='REPLACE_WITH_PRIVATE_MOMENT_ID';
```

Existing open tabs are checked again inside the upload transaction. Refresh the page to update the displayed camera control immediately. Moderation stops new origin responses immediately; already cached featured image bytes may remain available for up to one hour at the CDN and five minutes in browsers. Purge the deployment's Vercel CDN cache for urgent removal; already downloaded pictures cannot be recalled.

## Automatic finalization

Enable Supabase Cron (`pg_cron`) in the project's dashboard, then run `enable_round_cron.sql` as the administrator. Its named job runs every minute, covering both UTC boundaries and retrying missed executions. Rerunning the named schedule updates it rather than creating another unnamed job. Inspect `cron.job` and `cron.job_run_details` with the queries in that file.

If Cron is unavailable or fails, the server-only featured and voting RPCs detect and finalize overdue rounds on demand. Ordinary requests use an indexed read-only check; no per-second database polling or paid scheduling service is required. With no Cron and no traffic, finalization waits for the next request; the recorded reveal timestamp is the actual finalization time. Missed empty rounds are recorded when the finalizer catches up. The first installed round begins at the current UTC boundary; its first voting window may therefore be shorter than twelve hours.

References: [Supabase Cron](https://supabase.com/docs/guides/cron), [Vercel cache-control headers](https://vercel.com/docs/caching/cache-control-headers).

## Exact production deployment order

1. Make and verify a database backup. Record current settings, camera counts and existing migration history. Keep the existing `NEXT_PUBLIC_EXCHANGE_NAMESPACE` unchanged to preserve visitor sessions and cache keys.
2. In an isolated staging database, apply the existing base schema/migrations and test this upgrade. For an existing production application, apply only missing prerequisites in order: `20261215_camera_only.sql`, then `20261216_shared_print_pool.sql`, then **`20261217_stranger_printer_2.sql`**. Do not rerun an older migration after 2.0, because older files intentionally describe historical behavior. The 2.0 migration is transactional and can itself be rerun.
3. Check camera counts against the backup. Confirm RLS/privileges and run `monitor_competition.sql`. Do not execute the optional cleanup as part of migration.
4. Enable Cron and apply `enable_round_cron.sql` if supported. Run `select public.finalize_moment_rounds();` once and inspect its job status.
5. Build the application with the existing Supabase server environment variables and unchanged namespace. Run `npm ci`, `npm test`, `npm run lint`, `npm run build`, and `npm run test:browser` in the validation environment. Browser tests use Microsoft Edge by default; install Edge or change the Playwright channel for another installed Chromium browser. All browser API requests are mocked, so these checks do not write to production.
6. Manually deploy this code to the existing Vercel project. Verify camera-disabled printing, camera capture when enabled, print completion, private vote persistence, public cache headers and the featured placeholder/reveal. Check a real device's camera permission, front/rear switching and audio; automated browser tests use synthetic media.
7. Monitor the first two boundaries and Cron logs. If desired later, independently review and run the separately guarded legacy cleanup after backup verification. This is optional for camera-only behavior.

Do not roll back to a server version that restores gallery access. If application rollout must be reversed, retain the 2.0 migration and use a reviewed camera-only build. Do not drop vote/result tables or reapply the shared-pool migration as a rollback.

## Configuration

No new production secrets or environment variables. Continue using `SUPABASE_URL`, server-only `SUPABASE_SERVICE_ROLE_KEY`, and the existing public `NEXT_PUBLIC_EXCHANGE_NAMESPACE`. Never prefix a service-role key with `NEXT_PUBLIC_`. No additional hosting, database or storage provider is introduced. Local validation used Node 22.19 and Next.js 15.5.29. Development dependencies now include ESLint and Playwright; production does not need a browser runtime.

## Validation and limits

Recorded results: `npm test` 25/25 passed; `npm run test:browser` 4/4 passed; `npm run lint` passed with zero warnings; production build passed; npm audit reported zero vulnerabilities.

- Unit, API and PGlite database tests cover camera preservation, camera-only indexed selection, paused captures, cache validation, vote creation/change/uniqueness, server eligibility, expiry, privacy/RLS, UTC transitions, ordering/tie-breaks, repeat winners, empty rounds, idempotent finalizer calls, optional cleanup guards/backup preservation, rate limiting and featured caching.
- Browser tests cover print animation gating, restored votes, Like/Dislike state without tallies, the first-reveal placeholder, mobile camera switching/capture/retake/submission with synthetic media, stable featured image URLs, boundary refresh without redownloading an unchanged picture, and no second-by-second network polling.
- PGlite serializes submitted SQL operations. Concurrent Promise-based finalizer tests exercise duplicate invocation/idempotence, but do **not** simulate separate PostgreSQL connection lock scheduling. The production advisory/shared/exclusive lock design still needs staging validation with independent connections under load. Docker was unavailable locally; no production database was used for this purpose.
- Actual Supabase pg_cron scheduling, Vercel CDN behavior, physical phone cameras and high-volume load were not exercised against production. Public-cache headers and boundary expiry are tested locally; inspect CDN HIT/MISS and Age headers after deployment.

## Files changed for this upgrade

Modified: `.gitignore`, `package.json`, `package-lock.json`, `app/page.js`, `app/globals.css`, `app/camera-modal.js`, `app/api/exchange/route.js`, `lib/db.mjs`, `lib/exchange-client.mjs`, `scripts/seed.mjs`, `scripts/migrate.mjs`, `supabase/schema.sql`, `tests/cache.test.mjs`, `tests/exchange.test.mjs`, `tests/shared-pool.test.mjs`, `tests/moment-route.test.mjs`, `.env.example`, `README.md`.

New: `app/competition.js`, `app/api/vote/route.js`, `app/api/featured/route.js`, `app/api/featured/image/route.js`, `lib/voting.mjs`, `eslint.config.mjs`, `playwright.config.mjs`, `tests/competition.test.mjs`, `tests/competition-route.test.mjs`, `tests/browser/competition.spec.mjs`, `supabase/migrations/20261217_stranger_printer_2.sql`, all three files in `supabase/operations/`, and this runbook.

The workspace already contained uncommitted camera/shared-pool changes before this task. Those were preserved and used as the starting point; the older migration files and `lib/camera.mjs` were not rewritten. Screenshots under `test-results/` are local ignored test artifacts.
