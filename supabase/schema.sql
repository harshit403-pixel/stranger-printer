create table if not exists public.photos (
 id text primary key, "by" text not null, image text not null,
 claimed_by text, created_at timestamptz not null default now(), claimed_at timestamptz,
 duration_ms integer not null check (duration_ms > 0)
);
create index if not exists photos_waiting_idx on public.photos(id) where claimed_by is null;
create table if not exists public.visitors (
 id text primary key, created_at timestamptz not null default now(),
 received_image text, ready_at timestamptz, completed boolean not null default false, uploaded boolean not null default false
);
alter table public.photos enable row level security;
alter table public.visitors enable row level security;
revoke all on public.photos, public.visitors from anon, authenticated;
grant select, insert, update on public.photos, public.visitors to service_role;
create or replace function public.exchange(p_id text, p_action text, p_image text default null, p_duration integer default null)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare v public.visitors%rowtype; picked public.photos%rowtype;
begin
 if p_action = 'get' then
   select * into v from public.visitors where id=p_id;
 else
   insert into public.visitors(id) values(p_id) on conflict do nothing;
   select * into v from public.visitors where id=p_id for update;
   if p_action = 'print' then
     if not v.uploaded then return jsonb_build_object('error','Leave a picture first.','status',403); end if;
     if v.received_image is null then
       select * into picked from public.photos where claimed_by is null and "by" <> p_id order by random() limit 1 for update skip locked;
       if not found then return jsonb_build_object('error','No pictures waiting right now. Check back soon.','status',409); end if;
       update public.photos set claimed_by=p_id, claimed_at=clock_timestamp() where id=picked.id;
       update public.visitors set received_image=picked.image, ready_at=clock_timestamp()+picked.duration_ms*interval '1 millisecond' where id=p_id returning * into v;
     end if;
   elsif p_action = 'complete' then
     if not v.uploaded then return jsonb_build_object('error','Leave a picture first.','status',403); end if;
     if v.received_image is null then return jsonb_build_object('error','Print a picture first.','status',403); end if;
     if v.ready_at > clock_timestamp() then return jsonb_build_object('error','Printing is still in progress.','status',409); end if;
     update public.visitors set completed=true where id=p_id returning * into v;
   elsif p_action = 'upload' then
     if not v.uploaded then
       insert into public.photos(id,"by",image,duration_ms) values(p_id,p_id,p_image,p_duration);
       update public.visitors set uploaded=true where id=p_id returning * into v;
     end if;
   else return jsonb_build_object('error','Unknown action.','status',400);
   end if;
 end if;
 return jsonb_build_object('phase',case when not coalesce(v.uploaded,false) then 'upload' when v.completed then 'done' when v.received_image is not null then 'printing' else 'print' end,'image',case when v.uploaded then v.received_image else null end);
end; $$;
revoke all on function public.exchange(text,text,text,integer) from public, anon, authenticated;
grant execute on function public.exchange(text,text,text,integer) to service_role;
