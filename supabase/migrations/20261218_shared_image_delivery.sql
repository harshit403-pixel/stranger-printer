-- Shared image delivery. Apply AFTER 20261217_stranger_printer_2.sql.
-- Additive: no images, votes, sessions, results or settings are deleted/reset.
begin;
alter table public.moments add column if not exists public_image_id uuid;
alter table public.moments alter column public_image_id set default gen_random_uuid();
-- PostgreSQL gen_random_uuid uses a cryptographically secure random source.
update public.moments set public_image_id=gen_random_uuid() where public_image_id is null;
alter table public.moments alter column public_image_id set not null;
do $$ begin
 if not exists(select 1 from pg_constraint where conrelid='public.moments'::regclass and conname='moments_public_image_id_key') then
   alter table public.moments add constraint moments_public_image_id_key unique(public_image_id);
 end if;
end $$;

-- An ID always names exactly these JPEG bytes. Moderation remains freely editable.
create or replace function public.protect_moment_image_identity() returns trigger
language plpgsql set search_path=public as $$
begin
 if new.public_image_id is distinct from old.public_image_id or new.image is distinct from old.image then
   raise exception 'Moment image identity and bytes are immutable; use excluded for moderation.';
 end if;
 return new;
end; $$;
drop trigger if exists moment_image_identity_immutable on public.moments;
create trigger moment_image_identity_immutable before update of public_image_id,image on public.moments
 for each row execute function public.protect_moment_image_identity();
revoke all on function public.protect_moment_image_identity() from public,anon,authenticated;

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
 public_id uuid;
 image_url text;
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
 elsif p_action='print' and v.received_moment_id is null and not v.completed then
   select id,duration_ms into picked from public.moments
     where not excluded and "by"<>p_id and random_key>=pivot order by random_key limit 1 for share;
   if picked.id is null then
     select id,duration_ms into picked from public.moments
       where not excluded and "by"<>p_id and random_key<pivot order by random_key limit 1 for share;
   end if;
   if picked.id is null then
     problem := 'No stranger moments yet. Try printing again soon; no capture is required.'; status := 409;
   else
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
   -- Only small metadata is read, including when the browser has no cache.
   select captured_at,public_image_id into captured,public_id
     from public.moments where id=v.received_moment_id and not excluded;
   if public_id is not null then image_url := '/api/images/' || public_id::text; end if;
 end if;
 return jsonb_build_object('phase',phase,'image_url',image_url,'public_image_id',public_id,
   -- Temporary URL-only alias keeps already-open 2.0 tabs working during rollout.
   'image',image_url,'moments_enabled',enabled,
   'uploaded',coalesce(v.uploaded,false),'can_upload',enabled and not coalesce(v.uploaded,false),
   'photo_type','moment','captured_at',captured,'server_now',clock_timestamp(),
   'cache_key',result_key,'image_unchanged',false,
   'status',status) || case when problem is not null then jsonb_build_object('error',problem) else '{}'::jsonb end;
end; $$;
revoke all on function public.exchange_moment(text,text,text,integer,text) from public, anon, authenticated;
grant execute on function public.exchange_moment(text,text,text,integer,text) to service_role;

create or replace function public.featured_moment() returns jsonb
language plpgsql security definer set search_path=public as $$
declare active timestamptz; featured jsonb;
begin
 active := public.ensure_moment_round();
 select jsonb_build_object('edition',f.edition,'image_url','/api/images/' || m.public_image_id::text,'likes',f.likes,'revealed_at',f.revealed_at,'captured_at',m.captured_at)
 into featured from public.featured_moments f join public.moments m on m.id=f.moment_id
 join public.voting_rounds r on r.id=f.round_id
 where not m.excluded and r.finalized_at is not null and r.ends_at<=clock_timestamp()
 order by f.edition desc limit 1;
 return jsonb_build_object('featured',featured,'round_id',active,'ends_at',active+interval '12 hours','server_now',clock_timestamp());
end; $$;


-- Only the image-delivery server endpoint calls this RPC. No public table policy,
-- listing endpoint, private ID, ownership metadata or assignment mutation.
create or replace function public.deliver_moment_image(p_public_id uuid,p_cached boolean default false)
returns jsonb language plpgsql security definer set search_path=public as $$
declare payload text;
begin
 if p_cached then
   -- Separate branch: conditional requests / HEAD never select the large column.
   if exists(select 1 from public.moments where public_image_id=p_public_id and not excluded) then
     return jsonb_build_object('available',true);
   end if;
   return null;
 end if;
 select image into payload from public.moments where public_image_id=p_public_id and not excluded;
 if not found then return null; end if;
 return jsonb_build_object('image',payload);
end; $$;

-- Backward-compatible route resolves an edition to the SAME shared image URL.
-- It does not read image bytes, and does not expose the underlying private ID.
create or replace function public.featured_image_reference(p_edition bigint) returns jsonb
language sql security definer set search_path=public as $$
 select jsonb_build_object('image_url','/api/images/' || m.public_image_id::text)
 from public.featured_moments f join public.moments m on m.id=f.moment_id
 join public.voting_rounds r on r.id=f.round_id
 where f.edition=p_edition and not m.excluded and r.finalized_at is not null and r.ends_at<=clock_timestamp();
$$;
revoke all on function public.deliver_moment_image(uuid,boolean),public.featured_image_reference(bigint) from public,anon,authenticated;
grant execute on function public.deliver_moment_image(uuid,boolean),public.featured_image_reference(bigint) to service_role;
-- The old featured byte RPC stays available to an older server during rollout;
-- the new application never calls it. Its existing permissions remain unchanged.
notify pgrst,'reload schema';
commit;
