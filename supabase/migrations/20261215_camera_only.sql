-- Right Now: camera-only flow, one capture and one print in either order.
-- Includes the additive setup if Right Now has not yet been installed.
-- Preserves all existing data, limits and settings. Safe to run again.
begin;
alter table public.exchange_settings
 add column if not exists moments_enabled boolean not null default false,
 add column if not exists moments_until timestamptz;

create table if not exists public.moments (
 id text primary key,
 "by" text not null unique,
 image text not null,
 captured_at timestamptz not null default clock_timestamp(),
 random_key double precision not null default random(),
 duration_ms integer not null check (duration_ms > 0),
 claimed_by text,
 claimed_at timestamptz
);
create index if not exists moments_waiting_random_idx
 on public.moments(random_key) where claimed_by is null;
create index if not exists moments_random_idx on public.moments(random_key);
create table if not exists public.moment_visitors (
 id text primary key,
 created_at timestamptz not null default clock_timestamp(),
 uploaded boolean not null default false,
 received_moment_id text references public.moments(id),
 ready_at timestamptz,
 completed boolean not null default false
);
alter table public.moments enable row level security;
alter table public.moment_visitors enable row level security;
revoke all on public.moments, public.moment_visitors from public, anon, authenticated;
grant select, insert, update on public.moments, public.moment_visitors to service_role;

create or replace function public.exchange_moment(
 p_id text, p_action text, p_image text default null,
 p_duration integer default null, p_cached_key text default null
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare
 v public.moment_visitors%rowtype;
 picked public.moments%rowtype;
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
 elsif p_action='print' and v.received_moment_id is null then
   if enabled then
     select * into picked from public.moments
     where claimed_by is null and "by"<>p_id and random_key>=pivot
     order by random_key limit 1 for update skip locked;
     if picked.id is null then
       select * into picked from public.moments
       where claimed_by is null and "by"<>p_id and random_key<pivot
       order by random_key limit 1 for update skip locked;
     end if;
   else
     -- Print-only mode reuses all moments, preserving historical claims.
     -- Both indexed ranges exclude the visitor's own capture.
     select * into picked from public.moments
     where "by"<>p_id and random_key>=pivot
     order by random_key limit 1;
     if picked.id is null then
       select * into picked from public.moments
       where "by"<>p_id and random_key<pivot
       order by random_key limit 1;
     end if;
   end if;
   if picked.id is null then
     problem := 'No stranger moments yet. Try printing again soon; no capture is required.'; status := 409;
   else
     if enabled then
       update public.moments set claimed_by=p_id, claimed_at=clock_timestamp() where id=picked.id;
     end if;
     update public.moment_visitors set received_moment_id=picked.id,
       ready_at=clock_timestamp()+picked.duration_ms*interval '1 millisecond'
       where id=p_id returning * into v;
   end if;
 elsif p_action='complete' then
   if v.received_moment_id is null then
     problem := 'Print a moment first.'; status := 403;
   elsif not v.completed and v.ready_at>clock_timestamp() then
     problem := 'Printing is still in progress.'; status := 409;
   elsif not v.completed then
     update public.moment_visitors set completed=true where id=p_id returning * into v;
   end if;
 end if;
 phase := case when v.completed then 'done' when v.received_moment_id is not null then 'printing'
   else 'print' end;
 if v.received_moment_id is not null then
   result_key := md5('moment:' || p_id || ':' || v.received_moment_id);
   -- Metadata and optional image share one lookup and one RPC response.
   select captured_at, case when p_action in ('get','print') and status=200
     and p_cached_key is distinct from result_key then image else null end
   into captured, result_image from public.moments where id=v.received_moment_id;
 end if;
 return jsonb_build_object('phase',phase,'image',result_image,'moments_enabled',enabled,
   'uploaded',coalesce(v.uploaded,false),'can_upload',enabled and not coalesce(v.uploaded,false),
   'photo_type','moment','captured_at',captured,'server_now',clock_timestamp(),
   'cache_key',result_key,'image_unchanged',coalesce(p_cached_key=result_key,false),
   'status',status) || case when problem is not null then jsonb_build_object('error',problem) else '{}'::jsonb end;
end; $$;
revoke all on function public.exchange_moment(text,text,text,integer,text) from public, anon, authenticated;
grant execute on function public.exchange_moment(text,text,text,integer,text) to service_role;
notify pgrst, 'reload schema';
commit;
