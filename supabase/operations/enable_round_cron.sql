-- Optional production setup, executed manually by the database administrator.
-- Enable Supabase Cron / pg_cron in the dashboard first. No additional service.
-- A named schedule is updated on reruns; do not create duplicate unnamed jobs.
select cron.schedule('stranger-printer-rounds','* * * * *',
 'select public.finalize_moment_rounds();');
-- Runs each minute, including 00:00 and 12:00 UTC, and catches missed jobs.
-- Public featured metadata and private voting RPCs also finalize overdue rounds.
-- Inspect: select * from cron.job where jobname='stranger-printer-rounds';
-- Inspect recent execution: select * from cron.job_run_details order by start_time desc limit 20;
-- Disable: select cron.unschedule('stranger-printer-rounds');
