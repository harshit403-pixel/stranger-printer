-- Administrator-only, read-only measurements. Run occasionally/off-peak;
-- the aggregate scans image values internally but returns no image/session data.
with sizes as (
 select octet_length(image) as data_url_bytes,
   (octet_length(image)-octet_length('data:image/jpeg;base64,'))*3/4
     - case when right(image,2)='==' then 2 when right(image,1)='=' then 1 else 0 end as jpeg_bytes,
   pg_column_size(image) as stored_value_bytes
 from public.moments
 where image like 'data:image/jpeg;base64,%'
)
select count(*) as jpeg_moments,
 round(avg(data_url_bytes),1) as average_base64_data_url_bytes,
 round(avg(jpeg_bytes),1) as average_binary_jpeg_bytes,
 round(avg(stored_value_bytes),1) as average_stored_image_value_bytes,
 max(jpeg_bytes) as largest_binary_jpeg_bytes,
 sum(jpeg_bytes) as total_binary_jpeg_bytes
from sizes;

-- Physical storage: table_bytes includes TOAST; total_bytes also includes indexes.
select c.relname as table_name,
 pg_size_pretty(pg_relation_size(c.oid)) as main_heap,
 pg_size_pretty(pg_table_size(c.oid)) as table_including_toast,
 pg_size_pretty(pg_indexes_size(c.oid)) as indexes,
 pg_size_pretty(pg_total_relation_size(c.oid)) as total,
 pg_total_relation_size(c.oid) as total_bytes
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname in
 ('moments','moment_visitors','moment_votes','voting_rounds','featured_moments')
order by c.relname;

select pg_size_pretty(pg_database_size(current_database())) as database_storage;

-- Backfill and preservation checks: compare totals before/after migration.
select count(*) as moments,count(public_image_id) as public_image_ids,
 count(distinct public_image_id) as unique_public_image_ids,
 count(*) filter(where excluded) as excluded_moments
from public.moments;
select (select count(*) from public.moment_visitors) as sessions,
 (select count(*) from public.moment_votes) as votes,
 (select count(*) from public.featured_moments) as featured_results;

-- Cumulative index activity (not a measure of CDN HITs or egress savings).
select indexrelname,idx_scan,idx_tup_read,idx_tup_fetch
from pg_stat_user_indexes where schemaname='public' and relname='moments';
