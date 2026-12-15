-- Stranger Printer 2.0. Apply after camera-only and shared-print-pool migrations.
begin;
alter table public.moments add column if not exists excluded boolean not null default false;
create index if not exists moments_printable_random_idx on public.moments(random_key) where not excluded;
-- Retire gallery assignments without granting a second print to completed visitors.
update public.moment_visitors set received_photo_id=null where received_photo_id is not null;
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
 elsif p_action='print' and v.received_moment_id is null and not v.completed then
   select * into picked from public.moments
     where not excluded and "by"<>p_id and random_key>=pivot order by random_key limit 1;
   if picked.id is null then
     select * into picked from public.moments
       where not excluded and "by"<>p_id and random_key<pivot order by random_key limit 1;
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
   -- Metadata and optional image share one lookup and one RPC response.
   select captured_at, case when p_action in ('get','print') and status=200
     and p_cached_key is distinct from result_key then image else null end
   into captured, result_image from public.moments where id=v.received_moment_id and not excluded;
 end if;
 return jsonb_build_object('phase',phase,'image',result_image,'moments_enabled',enabled,
   'uploaded',coalesce(v.uploaded,false),'can_upload',enabled and not coalesce(v.uploaded,false),
   'photo_type','moment','captured_at',captured,'server_now',clock_timestamp(),
   'cache_key',result_key,'image_unchanged',coalesce(p_cached_key=result_key,false) and captured is not null,
   'status',status) || case when problem is not null then jsonb_build_object('error',problem) else '{}'::jsonb end;
end; $$;
revoke all on function public.exchange_moment(text,text,text,integer,text) from public, anon, authenticated;
grant execute on function public.exchange_moment(text,text,text,integer,text) to service_role;

create table if not exists public.voting_rounds (
 id timestamptz primary key,
 ends_at timestamptz not null,
 finalized_at timestamptz,
 check (ends_at=id+interval '12 hours'),
 check (mod(extract(epoch from id),43200)=0),
 check (finalized_at is null or finalized_at>=ends_at)
);
create table if not exists public.moment_votes (
 round_id timestamptz not null references public.voting_rounds(id),
 visitor_id text not null references public.moment_visitors(id),
 moment_id text not null references public.moments(id),
 value smallint not null check(value in (-1,1)),
 updated_at timestamptz not null default clock_timestamp(),
 primary key(round_id,visitor_id)
);
create index if not exists moment_votes_tally_idx on public.moment_votes(round_id,moment_id,value);
create table if not exists public.featured_moments (
 edition bigint generated always as identity primary key,
 moment_id text not null unique references public.moments(id),
 round_id timestamptz not null unique references public.voting_rounds(id),
 likes bigint not null check(likes>0),
 revealed_at timestamptz not null
);
create index if not exists voting_rounds_pending_idx on public.voting_rounds(ends_at) where finalized_at is null;
alter table public.voting_rounds enable row level security;
alter table public.moment_votes enable row level security;
alter table public.featured_moments enable row level security;
-- No public policies: even aggregate scores are private. RPCs are service-role only.
revoke all on public.voting_rounds,public.moment_votes,public.featured_moments from public,anon,authenticated,service_role;

create or replace function public.round_start(p_time timestamptz) returns timestamptz
language sql immutable set search_path=public as $$
 select to_timestamp(floor(extract(epoch from p_time)/43200)*43200);
$$;

create or replace function public.finalize_moment_rounds() returns void
language plpgsql security definer set search_path=public as $$
declare r record; winner record; current_start timestamptz;
begin
 -- A single finalizer orders overdue rounds; vote writers share-lock their round.
 perform pg_advisory_xact_lock(78321402);
 current_start := public.round_start(clock_timestamp());
 insert into public.voting_rounds(id,ends_at)
 select boundary,boundary+interval '12 hours' from generate_series(
   coalesce((select max(id)+interval '12 hours' from public.voting_rounds),current_start),
   current_start,interval '12 hours') boundary on conflict do nothing;
 for r in select * from public.voting_rounds where finalized_at is null and ends_at<=clock_timestamp() order by id for update loop
   select m.id, count(*) filter(where v.value=1) as likes into winner
   from public.moment_votes v join public.moments m on m.id=v.moment_id
   where v.round_id=r.id and not m.excluded
     and not exists(select 1 from public.featured_moments f where f.moment_id=m.id)
   group by m.id,m.captured_at
   having count(*) filter(where v.value=1)>0
   order by count(*) filter(where v.value=1) desc,
     count(*) filter(where v.value=-1) asc,m.captured_at asc,m.id asc limit 1;
   if winner.id is not null then
     insert into public.featured_moments(moment_id,round_id,likes,revealed_at)
       values(winner.id,r.id,winner.likes,clock_timestamp());
   end if;
   update public.voting_rounds set finalized_at=clock_timestamp() where id=r.id;
 end loop;
end; $$;

create or replace function public.ensure_moment_round() returns timestamptz
language plpgsql security definer set search_path=public as $$
declare active timestamptz := public.round_start(clock_timestamp());
begin
 -- Hot path is read-only. Only boundaries/missed jobs require the global lock.
 if not exists(select 1 from public.voting_rounds where id=active)
    or exists(select 1 from public.voting_rounds where finalized_at is null and ends_at<=clock_timestamp()) then
   perform public.finalize_moment_rounds();
 end if;
 return active;
end; $$;

create or replace function public.moment_voting(p_id text,p_round timestamptz default null,p_value integer default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare active timestamptz; r public.voting_rounds%rowtype; visitor public.moment_visitors%rowtype;
 selected smallint; last_vote timestamptz; eligible boolean;
begin
 if p_id is null or p_id !~ '^[a-f0-9]{64}$' then return jsonb_build_object('status',400,'error','Invalid visitor.'); end if;
 active := public.ensure_moment_round();
 select * into r from public.voting_rounds where id=active for share;
 if p_value is not null then
   if p_value not in (-1,1) or p_round is null then return jsonb_build_object('status',400,'error','Invalid vote.'); end if;
   if p_round<>active or r.ends_at<=clock_timestamp() or r.finalized_at is not null then
     return jsonb_build_object('status',409,'error','This voting round has ended. Refresh your vote.');
   end if;
   select * into visitor from public.moment_visitors where id=p_id for update;
 else
   select * into visitor from public.moment_visitors where id=p_id;
 end if;
 eligible := coalesce(visitor.completed and visitor.ready_at<=clock_timestamp() and exists(
   select 1 from public.moments m where m.id=visitor.received_moment_id and m."by"<>p_id and not m.excluded
     and not exists(select 1 from public.featured_moments f where f.moment_id=m.id)),false);
 select value,updated_at into selected,last_vote from public.moment_votes where round_id=active and visitor_id=p_id;
 if p_value is not null then
   if not eligible then return jsonb_build_object('status',403,'error','This moment is not eligible for voting.'); end if;
   if last_vote>clock_timestamp()-interval '1 second' then return jsonb_build_object('status',429,'error','Please wait a moment before changing your vote.'); end if;
   -- Recheck after visitor-lock waits; finalizer cannot pass the shared round lock.
   if r.ends_at<=clock_timestamp() then return jsonb_build_object('status',409,'error','This voting round has ended.'); end if;
   insert into public.moment_votes(round_id,visitor_id,moment_id,value) values(active,p_id,visitor.received_moment_id,p_value)
   on conflict(round_id,visitor_id) do update set value=excluded.value,updated_at=clock_timestamp();
   selected := p_value;
 end if;
 return jsonb_build_object('round_id',active,'ends_at',r.ends_at,'server_now',clock_timestamp(),'eligible',eligible,'selected',selected);
end; $$;

create or replace function public.featured_moment() returns jsonb
language plpgsql security definer set search_path=public as $$
declare active timestamptz; featured jsonb;
begin
 active := public.ensure_moment_round();
 select jsonb_build_object('edition',f.edition,'likes',f.likes,'revealed_at',f.revealed_at,'captured_at',m.captured_at)
 into featured from public.featured_moments f join public.moments m on m.id=f.moment_id
 join public.voting_rounds r on r.id=f.round_id
 where not m.excluded and r.finalized_at is not null and r.ends_at<=clock_timestamp()
 order by f.edition desc limit 1;
 return jsonb_build_object('featured',featured,'round_id',active,'ends_at',active+interval '12 hours','server_now',clock_timestamp());
end; $$;

create or replace function public.featured_moment_image(p_edition bigint,p_cached boolean default false) returns jsonb
language sql security definer set search_path=public as $$
 select jsonb_build_object('image',case when p_cached then null else m.image end) from public.featured_moments f join public.moments m on m.id=f.moment_id
 join public.voting_rounds r on r.id=f.round_id
 where f.edition=p_edition and not m.excluded and r.finalized_at is not null and r.ends_at<=clock_timestamp();
$$;

-- Retire every legacy RPC entry point, including stale server deployments.
create or replace function public.exchange_v2(p_id text,p_action text,p_image text default null,p_duration integer default null,p_cached_key text default null)
returns jsonb language sql security invoker set search_path=public as $$
 select jsonb_build_object('status',410,'error','Gallery exchanges have ended. Reload to print a camera moment.');
$$;
revoke all on function public.round_start(timestamptz),public.finalize_moment_rounds(),public.ensure_moment_round(),public.moment_voting(text,timestamptz,integer),public.featured_moment(),public.featured_moment_image(bigint,boolean) from public,anon,authenticated;
grant execute on function public.finalize_moment_rounds(),public.moment_voting(text,timestamptz,integer),public.featured_moment(),public.featured_moment_image(bigint,boolean) to service_role;
-- Immutable results, including protection against accidental administrator updates.
create or replace function public.reject_featured_mutation() returns trigger language plpgsql as $$
begin raise exception 'Featured results are immutable; moderate the referenced moment instead.'; end; $$;
drop trigger if exists featured_immutable on public.featured_moments;
create trigger featured_immutable before update or delete on public.featured_moments for each row execute function public.reject_featured_mutation();
select public.ensure_moment_round();
notify pgrst, 'reload schema';
commit;
