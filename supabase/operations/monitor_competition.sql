-- Administrator-only monitoring; never expose these queries through a public API.
select
 (select count(*) from public.moments) as camera_pictures,
 (select count(*) from public.moments where not excluded) as printable_camera_pictures,
 (select count(*) from public.moment_votes) as total_votes,
 r.id as active_round_start_utc,r.ends_at as active_round_end_utc,
 greatest(r.ends_at-clock_timestamp(),interval '0 seconds') as remaining
from public.voting_rounds r where r.id=public.round_start(clock_timestamp());

-- Official results only; dislikes and live scores are intentionally omitted.
select f.edition,f.moment_id,f.round_id,f.likes as final_likes,f.revealed_at,m.captured_at,m.excluded
from public.featured_moments f join public.voting_rounds r on r.id=f.round_id
join public.moments m on m.id=f.moment_id
where r.finalized_at is not null and r.ends_at<=clock_timestamp()
order by f.edition desc;
