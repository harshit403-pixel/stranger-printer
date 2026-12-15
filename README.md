> Image delivery update: [shared CDN caching, migration and deployment runbook](supabase/SHARED_IMAGE_DELIVERY.md) supersedes the image caching/egress instructions below.

﻿# Stranger Printer 2.0

A retro camera-only photo printer with anonymous voting and a new world's favourite moment every twelve hours. Built with the existing Next.js, Supabase HTTPS RPC and Vercel stack.

Visitors can capture once and print once per secure cookie session, in either order. Printing stays available while captures are paused. Optional Like/Dislike votes belong to global rounds at 00:00 and 12:00 UTC. Only finalized winner likes are public; live counts, dislikes and rankings stay private.

See the [complete implementation and production runbook](supabase/STRANGER_PRINTER_2.md) for deployment order, changed files, camera controls, moderation, Cron, tests and limitations.

## Local setup

1. Use Node 22+ and run `npm ci`.
2. Copy `.env.example` to `.env.local` and configure an isolated Supabase project. Keep the service-role key server-only.
3. For a fresh database, apply `supabase/schema.sql`. For an existing database, follow the ordered additive migration instructions in the runbook instead.
4. Run `npm run dev`. Enable captures through `exchange_settings` when ready. Gallery seed/import commands are retired.

## Validation

```text
npm test
npm run lint
npm run build
npm run test:browser
```

Unit/API/database tests use local PGlite and mocked HTTP. Browser tests use installed Microsoft Edge, synthetic media and intercepted API requests. They never contact the production database. PGlite does not simulate separate PostgreSQL connections; verify lock contention and load in staging.

## Database operations

- [Complete 2.0 migration](supabase/migrations/20261217_stranger_printer_2.sql)
- [Optional guarded legacy backup and deletion](supabase/operations/backup_and_delete_legacy_gallery.sql)
- [Administrator monitoring and revealed winners](supabase/operations/monitor_competition.sql)
- [Supabase Cron setup](supabase/operations/enable_round_cron.sql)

No destructive cleanup or production deployment runs automatically. Keep the existing namespace during upgrades to preserve sessions. Camera images stay in `moments`; votes and results store references. Featured metadata and image URLs are cached separately, while personalized responses are never publicly cached.
