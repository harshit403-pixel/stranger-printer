# Stranger Printer — Supabase migration
Next.js UI unchanged. API uses Supabase HTTPS RPC rather than MongoDB sockets. PostgreSQL row locks protect visitor state and SKIP LOCKED protects photo claims. New visitor GET does not query the database; unused waiting count removed. MongoDB dependency retained only for migration.

## Setup / cutover
1. Create a Supabase project. Run `supabase/schema.sql` in its SQL editor.
2. Copy `.env.example` to `.env.local`; enter project URL and legacy service_role JWT (never expose it to the browser). Use Node 22+ and `npm ci`.
3. For existing data: set MongoDB URI/DB locally. Stop old production exchange writes (maintenance/protection) before running `node --env-file=.env.local scripts/migrate.mjs`. Keep old service stopped until cutover to prevent lost writes. Run only against the new, unused target; reruns overwrite target rows. Verify source/target counts and sample states; retain MongoDB as backup. If starting from scratch instead, seed using `npm run seed -- seed-images/photo1.jpg seed-images/photo2.jpg seed-images/photo3.jpg`.
4. Run `npm run dev` and test two isolated browser sessions, reload during printing, concurrent claims, premature completion and duplicate uploads. Do not seed or test with real production data unless authorized; use a separate test project ideally.
5. In existing Vercel project set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for production; link local folder to existing project with `vercel link`, deploy with `vercel --prod`. Do not switch traffic until migration and tests pass. Do not delete old MongoDB data.

## Notes
Cookie and API action contract preserved. No live waiting count is returned because the uploaded UI never displays it. Photos remain compressed inline in database, so monitor DB size and egress; object storage is a future optimization. The printed total remains hardcoded as in original. No moderation, rate limiting or human identity verification is added; these remain necessary for public traffic. Free-tier capacity is not guaranteed. No live database credentials available during implementation.
