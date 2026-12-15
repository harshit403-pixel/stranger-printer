-- Shared print pool for the existing Right Now database. No images are copied.
-- Apply after 20261215_camera_only.sql; safe to rerun. No settings are changed.
begin;
create index if not exists photos_random_idx on public.photos(random_key);
create index if not exists moments_random_idx on public.moments(random_key);
-- Existing partial indexes remain in place.
alter table public.moment_visitors
 add column if not exists received_photo_id text references public.photos(id);
alter table public.moment_visitors
 add column if not exists received_source text generated always as (
   case when received_moment_id is not null then 'moments'
        when received_photo_id is not null then 'photos' else null end
 ) stored;
do $$ begin
 if not exists (select 1 from pg_constraint where conrelid='public.moment_visitors'::regclass
                and conname='moment_visitors_one_assignment') then
   alter table public.moment_visitors add constraint moment_visitors_one_assignment
     check (num_nonnulls(received_moment_id, received_photo_id)<=1);
 end if;
end $$;

-- Preserve a legacy gallery assignment if this session has no Right Now assignment.
-- Existing Right Now assignments take precedence if an older session had both.
-- Keep camera-upload allowances independent of historical gallery uploads.
insert into public.moment_visitors(id, received_photo_id, ready_at, completed, created_at)
 select id, received_photo_id, ready_at, completed, created_at from public.visitors
 where received_photo_id is not null
on conflict (id) do update
 set received_photo_id=excluded.received_photo_id, ready_at=excluded.ready_at,
     completed=excluded.completed
 where moment_visitors.received_moment_id is null and moment_visitors.received_photo_id is null;

create or replace function public.exchange_moment(
 p_id text, p_action text, p_image text default null,
 p_duration integer default null, p_cached_key text default null
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare
 v public.moment_visitors%rowtype;
 picked record;
 enabled boolean;
 deadline timestamptz;
 pivot double precision := random();
 result_key text;
 result_image text;
 captured timestamptz;
 phase text;
 problem text;
 status integer := 200;
begin
 if p_id is null or p_id !~ '^[a-f0-9]{64}$' then
   return jsonb_build_object('error','Invalid visitor.','status',400);
 end if;
 if p_action is null or p_action not in ('get','upload','print','complete') then
   return jsonb_build_object('error','Unknown action.','status',400);
 end if;
 select moments_enabled, moments_until into enabled, deadline
 from public.exchange_settings where id=true for share;
 if not found then raise exception 'Exchange settings missing'; end if;
 if p_action='get' then
   select * into v from public.moment_visitors where id=p_id;
 else
   insert into public.moment_visitors(id) values(p_id) on conflict do nothing;
   select * into v from public.moment_visitors where id=p_id for update;
 end if;
 -- Use wall-clock time AFTER any lock waits. NULL means no scheduled expiration.
 enabled := enabled and (deadline is null or deadline > clock_timestamp());
 if p_action='upload' and not v.uploaded then
   if not enabled then
     problem := 'Right Now is paused. Please try again later.'; status := 403;
   elsif p_image is null or length(p_image)>350000
      or p_image !~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$'
      or p_duration is null or p_duration<=0 then
     problem := 'Invalid moment.'; status := 400;
   else
     -- Timestamp is recorded here, never accepted from a browser or EXIF.
     insert into public.moments(id,"by",image,duration_ms) values(p_id,p_id,p_image,p_duration);
     update public.moment_visitors set uploaded=true where id=p_id returning * into v;
   end if;
 elsif p_action='print' and v.received_source is null then
   -- Each branch returns at most one indexed candidate, without image payloads.
   -- The outer sort has at most two rows. Claims never limit this shared pool.
   select * into picked from (
     (select id, duration_ms, random_key, 'photos'::text as source from public.photos
      where "by"<>p_id and random_key>=pivot order by random_key limit 1)
     union all
     (select id, duration_ms, random_key, 'moments'::text as source from public.moments
      where "by"<>p_id and random_key>=pivot order by random_key limit 1)
   ) candidates order by random_key, source limit 1;
   if picked.id is null then
     select * into picked from (
       (select id, duration_ms, random_key, 'photos'::text as source from public.photos
        where "by"<>p_id and random_key<pivot order by random_key limit 1)
       union all
       (select id, duration_ms, random_key, 'moments'::text as source from public.moments
        where "by"<>p_id and random_key<pivot order by random_key limit 1)
     ) candidates order by random_key, source limit 1;
   end if;
   if picked.id is null then
     problem := 'No stranger pictures available yet. Try printing again soon; no capture is required.'; status := 409;
   else
     update public.moment_visitors
       set received_moment_id=case when picked.source='moments' then picked.id else null end,
           received_photo_id=case when picked.source='photos' then picked.id else null end,
           ready_at=clock_timestamp()+picked.duration_ms*interval '1 millisecond'
       where id=p_id returning * into v;
   end if;
 elsif p_action='complete' then
   if v.received_source is null then
     problem := 'Print a moment first.'; status := 403;
   elsif not v.completed and v.ready_at>clock_timestamp() then
     problem := 'Printing is still in progress.'; status := 409;
   elsif not v.completed then
     update public.moment_visitors set completed=true where id=p_id returning * into v;
   end if;
 end if;
 phase := case when v.completed then 'done' when v.received_source is not null then 'printing'
   else 'print' end;
 if v.received_source='moments' then
   -- Retain the existing moment key for cache compatibility.
   result_key := md5('moment:' || p_id || ':' || v.received_moment_id);
   select captured_at, case when p_action in ('get','print') and status=200
     and p_cached_key is distinct from result_key then image else null end
   into captured, result_image from public.moments where id=v.received_moment_id;
 elsif v.received_source='photos' then
   -- Retain the original exchange_v2 key for restored gallery assignments.
   result_key := md5(p_id || ':' || v.received_photo_id);
   if p_action in ('get','print') and status=200 and p_cached_key is distinct from result_key then
     select image into result_image from public.photos where id=v.received_photo_id;
   end if;
 end if;
 return jsonb_build_object('phase',phase,'image',result_image,'moments_enabled',enabled,
   'uploaded',coalesce(v.uploaded,false),'can_upload',enabled and not coalesce(v.uploaded,false),
   'photo_type',case when v.received_source='photos' then 'picture' when v.received_source='moments' then 'moment' else null end,
   'captured_at',captured,'server_now',clock_timestamp(),
   'cache_key',result_key,'image_unchanged',coalesce(p_cached_key=result_key,false),
   'status',status) || case when problem is not null then jsonb_build_object('error',problem) else '{}'::jsonb end;
end; $$;
revoke all on function public.exchange_moment(text,text,text,integer,text) from public, anon, authenticated;
grant execute on function public.exchange_moment(text,text,text,integer,text) to service_role;
notify pgrst, 'reload schema';
commit;
