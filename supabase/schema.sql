-- Fresh database only; no previous project data is migrated.
-- Reopen: update public.exchange_settings set uploads_enabled=true,
-- uploads_until=clock_timestamp()+interval '30 minutes' where id=true;
create table if not exists public.photos (
 id text primary key, "by" text not null, image text not null,
 claimed_by text, created_at timestamptz not null default now(), claimed_at timestamptz,
 random_key double precision not null default random(),
 duration_ms integer not null check (duration_ms > 0)
);
create index if not exists photos_random_idx on public.photos(random_key);
create index if not exists photos_waiting_random_idx on public.photos(random_key) where claimed_by is null;
create table if not exists public.visitors (
 id text primary key, created_at timestamptz not null default now(),
 received_photo_id text references public.photos(id), ready_at timestamptz,
 completed boolean not null default false, uploaded boolean not null default false
);
alter table public.photos enable row level security;
alter table public.visitors enable row level security;
revoke all on public.photos, public.visitors from anon, authenticated;
grant select, insert, update on public.photos, public.visitors to service_role;
begin;

-- One global switch. Rerunning this migration preserves the chosen setting.
create table if not exists public.exchange_settings (
 id boolean primary key default true check (id),
 uploads_enabled boolean not null default true,
 uploads_until timestamptz
);
insert into public.exchange_settings(id, uploads_enabled, uploads_until) values(true, true, clock_timestamp()+interval '30 minutes')
on conflict (id) do nothing;
alter table public.exchange_settings enable row level security;
revoke all on public.exchange_settings from public, anon, authenticated;
grant select, update on public.exchange_settings to service_role;

create or replace function public.exchange_v2(p_id text, p_action text, p_image text default null, p_duration integer default null, p_cached_key text default null)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
 v public.visitors%rowtype;
 picked public.photos%rowtype;
 enabled boolean;
 result_image text;
 result_phase text;
 result_key text;
 pivot double precision := random();
 deadline timestamptz;
begin
 if p_id is null or p_id !~ '^[a-f0-9]{64}$' then
   return jsonb_build_object('error','Invalid visitor.','status',400);
 end if;
 if p_action is null or p_action not in ('get','print','complete','upload') then
   return jsonb_build_object('error','Unknown action.','status',400);
 end if;

 -- Lock the setting for this transaction so a toggle cannot split an operation.
 select uploads_enabled, uploads_until into enabled, deadline from public.exchange_settings where id=true for share;
 if not found then raise exception 'Exchange settings missing'; end if;

 enabled := enabled and deadline is not null and deadline > clock_timestamp();
 if p_action='get' then
   select * into v from public.visitors where id=p_id;
 else
   insert into public.visitors(id) values(p_id) on conflict do nothing;
   -- Serializes print/upload/complete for this visitor, including first requests.
   select * into v from public.visitors where id=p_id for update;

   -- Recheck the deadline after waiting for the visitor lock.
   enabled := enabled and deadline is not null and deadline > clock_timestamp();
   if p_action='print' and v.received_photo_id is null then
     if enabled and not v.uploaded then
       return jsonb_build_object('error','Leave a picture first.','status',403,'uploads_enabled',enabled,'phase','upload');
     end if;
     if enabled then
       select * into picked from public.photos
       where claimed_by is null and "by" <> p_id and random_key >= pivot
       order by random_key limit 1 for update skip locked;
       if picked.id is null then
         select * into picked from public.photos
         where claimed_by is null and "by" <> p_id and random_key < pivot
         order by random_key limit 1 for update skip locked;
       end if;
     else
       -- Print-only mode reuses ALL photos without changing historical claims.
       select * into picked from public.photos where random_key >= pivot order by random_key limit 1;
       if picked.id is null then
         select * into picked from public.photos where random_key < pivot order by random_key limit 1;
       end if;
     end if;
     if picked.id is null then
       return jsonb_build_object('error','No pictures waiting right now. Check back soon.','status',409,'uploads_enabled',enabled,'phase','print');
     end if;
     if enabled then
       update public.photos set claimed_by=p_id, claimed_at=clock_timestamp() where id=picked.id;
     end if;
     update public.visitors set received_photo_id=picked.id,
       ready_at=clock_timestamp()+picked.duration_ms*interval '1 millisecond'
       where id=p_id returning * into v;

   elsif p_action='complete' then
     if v.received_photo_id is null then
       return jsonb_build_object('error','Print a picture first.','status',403,'uploads_enabled',enabled);
     end if;
     if not v.completed and v.ready_at > clock_timestamp() then
       return jsonb_build_object('error','Printing is still in progress.','status',409,'uploads_enabled',enabled);
     end if;
     update public.visitors set completed=true where id=p_id returning * into v;

   elsif p_action='upload' then
     if not enabled then
       return jsonb_build_object('error','Leaving pictures is paused for now.','status',403,'uploads_enabled',false,'phase',case when v.completed then 'done' when v.received_photo_id is not null then 'printing' else 'print' end);
     end if;
     if not v.uploaded and v.received_photo_id is null then
       if p_image is null or length(p_image)>350000
          or p_image !~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$'
          or p_duration is null or p_duration<=0 then
         return jsonb_build_object('error','Invalid picture.','status',400,'uploads_enabled',enabled);
       end if;
       insert into public.photos(id,"by",image,duration_ms) values(p_id,p_id,p_image,p_duration);
       update public.visitors set uploaded=true where id=p_id returning * into v;
     end if;
   end if;
 end if;

 -- Existing assignments survive mode changes and are never replaced.
 result_phase := case when v.completed then 'done'
   when v.received_photo_id is not null then 'printing'
   when enabled and not coalesce(v.uploaded,false) then 'upload'
   else 'print' end;
 if v.received_photo_id is not null then
   result_key := md5(p_id || ':' || v.received_photo_id);
   if p_action <> 'complete' and p_cached_key is distinct from result_key then
     select image into result_image from public.photos where id=v.received_photo_id;
   end if;
 end if;
 return jsonb_build_object('phase',result_phase,'image',result_image,'uploads_enabled',enabled,
   'cache_key',result_key,'image_unchanged',coalesce(result_key is not null and p_cached_key=result_key,false));
end; $$;
revoke all on function public.exchange_v2(text,text,text,integer,text) from public, anon, authenticated;
grant execute on function public.exchange_v2(text,text,text,integer,text) to service_role;
commit;
