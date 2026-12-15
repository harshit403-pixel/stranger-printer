-- OPTIONAL, DESTRUCTIVE: legacy GALLERY pictures only. Never run automatically.
-- FIRST make an off-database backup (pg_dump --format=custom using a trusted
-- direct database connection), download it, and verify a restore in a disposable
-- database. Keep it outside this repository. Backups contain private visitor IDs.
-- Apply 20261217_stranger_printer_2.sql before this file.
-- This transaction also makes private in-database backups. It intentionally fails
-- if this archive already exists, avoiding accidental backup replacement.
-- Review foreign keys before execution:
-- select conrelid::regclass,conname,pg_get_constraintdef(oid) from pg_constraint
-- where confrelid='public.photos'::regclass;
-- To authorize deletion for THIS transaction, uncomment the SET LOCAL below.
begin;
-- set local stranger_printer.confirm_gallery_cleanup = 'backed-up-and-verified';
do $$ begin
 if current_setting('stranger_printer.confirm_gallery_cleanup',true) is distinct from 'backed-up-and-verified' then
  raise exception 'First verify an off-database backup, then explicitly enable this cleanup.';
 end if;
end $$;
lock table public.photos,public.visitors,public.moment_visitors in share row exclusive mode;
create schema stranger_printer_legacy_backup;
revoke all on schema stranger_printer_legacy_backup from public,anon,authenticated,service_role;
create table stranger_printer_legacy_backup.photos as table public.photos;
create table stranger_printer_legacy_backup.visitors as table public.visitors;
create table stranger_printer_legacy_backup.moment_visitors as table public.moment_visitors;
revoke all on all tables in schema stranger_printer_legacy_backup from public,anon,authenticated,service_role;
-- Detach known foreign keys, retaining completed/uploaded session allowances.
update public.visitors set received_photo_id=null where received_photo_id is not null;
update public.moment_visitors set received_photo_id=null where received_photo_id is not null;
delete from public.photos;
-- No CASCADE: unknown dependencies fail safely and roll back the whole operation.
-- Camera moments, votes and featured results are NEVER deleted by this script.
commit;
-- After verifying the independent backup and its retention requirements, an
-- administrator may separately remove the private archive. Not done here.
