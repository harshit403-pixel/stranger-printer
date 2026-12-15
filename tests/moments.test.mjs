import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('Right Now migration preserves live data and supports independent, cached moment exchanges', async () => {
 const db = new PGlite();
 const schema = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8').then(s=>s.split('-- Shared image delivery.')[0]);
 const migration = await readFile(new URL('../supabase/migrations/20261215_camera_only.sql', import.meta.url), 'utf8').then(s=>s.split('-- Shared image delivery.')[0]);
 const image = 'data:image/jpeg;base64,YQ==';
 const id = c => c.repeat(64);
 const call = async (who, action, picture=null, duration=null, key=null) => (await db.query('select exchange_moment($1,$2,$3,$4,$5) result',[id(who),action,picture,duration,key])).rows[0].result;
 const regular = async (who,action) => (await db.query('select exchange_v2($1,$2) result',[id(who),action])).rows[0].result;
 try {
  assert.ok(schema.includes(migration));
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls');
  await db.exec(schema.slice(0,schema.indexOf('-- Right Now:')));
  await db.query('insert into photos(id,"by",image,duration_ms) values($1,$2,$3,1)',['regular','seed',image]);
  await db.exec("update exchange_settings set uploads_enabled=false; insert into visitors(id,uploaded,completed,received_photo_id) values(repeat('a',64),true,true,'regular')");
  const photos = (await db.query('select * from photos')).rows;
  const visitors = (await db.query('select * from visitors')).rows;
  const settings = (await db.query('select uploads_enabled,uploads_until from exchange_settings')).rows;
  await db.exec(migration);
  await db.exec(migration);
  assert.deepEqual((await db.query('select * from photos')).rows,photos);
  assert.deepEqual((await db.query('select * from visitors')).rows,visitors);
  assert.deepEqual((await db.query('select uploads_enabled,uploads_until from exchange_settings')).rows,settings);
  assert.equal((await call('a','get')).moments_enabled,false);
  assert.equal((await call('a','upload',image,1000)).status,403);
  assert.equal((await db.query('select count(*)::int n from moments')).rows[0].n,0);
  await db.exec('update exchange_settings set moments_enabled=true,moments_until=null');
  assert.equal((await call('a','print')).status,409); // no upload prerequisite; pool is empty
  assert.equal((await call('a','upload','bad',1000)).status,400);
  const before = Date.now();
  assert.equal((await call('a','upload',image,1000)).phase,'print');
  const first = (await db.query('select * from moments')).rows[0];
  assert.ok(new Date(first.captured_at).getTime() >= before - 1000);
  assert.equal((await call('a','print')).status,409); // own capture and regular pool both excluded
  assert.equal((await call('a','get')).phase,'print');
  assert.equal((await regular('b','print')).image,image);
  assert.equal((await db.query('select received_photo_id from visitors where id=$1',[id('b')])).rows[0].received_photo_id,'regular');
  await Promise.all(Array.from({length:8},()=>call('b','upload',image,60000)));
  assert.equal((await db.query('select count(*)::int n from moments where "by"=$1',[id('b')])).rows[0].n,1);
  const results = await Promise.all(Array.from({length:8},()=>call('a','print')));
  assert.equal(new Set(results.map(r=>r.cache_key)).size,1);
  const received = results[0];
  assert.equal(received.photo_type,'moment');
  assert.equal(received.image,image);
  assert.ok(received.captured_at);
  assert.equal((await db.query('select received_moment_id from moment_visitors where id=$1',[id('a')])).rows[0].received_moment_id,id('b'));
  assert.equal((await call('a','complete')).status,409);
  const cached = await call('a','get',null,null,received.cache_key);
  assert.equal(cached.image,null);
  assert.equal(cached.image_unchanged,true);
  assert.equal(cached.captured_at,received.captured_at);
  assert.equal((await call('a','get',null,null,'0'.repeat(32))).image,image);
  await db.exec("update exchange_settings set moments_until=clock_timestamp()-interval '1 second'");
  const expired = await call('c','upload',image,1000);
  assert.equal(expired.status,403);
  assert.equal(expired.moments_enabled,false);
  assert.equal((await call('b','get')).phase,'print'); // prior submission retained after expiration
  await db.query("update moment_visitors set ready_at=clock_timestamp()-interval '1 second' where id=$1",[id('a')]);
  const complete = await call('a','complete');
  assert.equal(complete.phase,'done');
  assert.equal(complete.image,null);
  assert.equal(complete.captured_at,received.captured_at);
  await db.exec('update exchange_settings set moments_until=null');
  await db.exec(migration); // rerun must not reset enablement
  assert.equal((await call('c','get')).moments_enabled,true);
  assert.equal((await call('b','print')).phase,'printing');
  await call('c','upload',image,1000);
  await call('d','upload',image,1000);
  const pairs = await Promise.all([call('c','print'),call('d','print')]);
  assert.ok(pairs.every(r=>r.phase==='printing'));
  assert.equal((await db.query('select count(distinct received_moment_id)::int n from moment_visitors where received_moment_id is not null')).rows[0].n,4);
  assert.deepEqual((await db.query('select * from photos')).rows,photos);
  assert.deepEqual((await db.query('select * from visitors where id=$1',[id('a')])).rows,visitors);
  assert.deepEqual((await db.query('select uploads_enabled,uploads_until from exchange_settings')).rows,settings);
  assert.equal((await db.query("select count(*)::int n from information_schema.columns where table_name='moment_visitors' and column_name like '%image%'")).rows[0].n,0);
  await db.exec('set role service_role');
  assert.equal((await call('a','get')).phase,'done');
  await db.exec('reset role; set role anon');
  await assert.rejects(db.query('select * from moments'),/permission denied/);
  await assert.rejects(db.query('select exchange_moment($1,$2)',[id('a'),'get']),/permission denied/);
 } finally { await db.close(); }
});

test('camera-only upgrade preserves existing moments; print first and capture first each retain one of each', async () => {
 const db=new PGlite();
 const schema=await readFile(new URL('../supabase/schema.sql',import.meta.url),'utf8').then(s=>s.split('-- Shared image delivery.')[0]);
 const original=await readFile(new URL('../supabase/migrations/20261214_right_now.sql',import.meta.url),'utf8').then(s=>s.split('-- Shared image delivery.')[0]);
 const upgrade=await readFile(new URL('../supabase/migrations/20261215_camera_only.sql',import.meta.url),'utf8').then(s=>s.split('-- Shared image delivery.')[0]);
 const image='data:image/jpeg;base64,YQ==', other='data:image/jpeg;base64,Yg==';
 const id=c=>c.repeat(64);
 const call=async (who,action,picture=null)=>(await db.query('select exchange_moment($1,$2,$3,1) result',[id(who),action,picture])).rows[0].result;
 try {
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls');
  await db.exec(schema.slice(0,schema.indexOf('-- Right Now:')));
  await db.exec(original);
  await db.exec('update exchange_settings set moments_enabled=true,moments_until=null');
  await call('a','upload',image);
  const before=(await db.query('select * from moments')).rows;
  const sessions=(await db.query('select * from moment_visitors')).rows;
  await db.exec(upgrade);
  assert.deepEqual((await db.query('select * from moments')).rows,before);
  assert.deepEqual((await db.query('select * from moment_visitors')).rows,sessions);
  const ready=await call('b','get');
  assert.equal(ready.phase,'print'); assert.equal(ready.uploaded,false); assert.equal(ready.can_upload,true);
  // Print without a capture, then complete, then capture exactly once.
  const printed=await call('b','print');
  assert.equal(printed.phase,'printing'); assert.equal(printed.uploaded,false);
  await db.exec("update moment_visitors set ready_at=clock_timestamp()-interval '1 second'");
  assert.equal((await call('b','complete')).phase,'done');
  const submissions=await Promise.all(Array.from({length:6},()=>call('b','upload',other)));
  assert.ok(submissions.every(r=>r.phase==='done' && r.uploaded && !r.can_upload && r.image===null));
  assert.equal((await db.query('select count(*)::int n from moments where "by"=$1',[id('b')])).rows[0].n,1);
  await call('b','upload',image);
  assert.equal((await db.query('select image from moments where id=$1',[id('b')])).rows[0].image,other);
  const prints=await Promise.all(Array.from({length:6},()=>call('b','print')));
  assert.ok(prints.every(r=>r.cache_key===printed.cache_key && r.phase==='done'));
  // A captured earlier and can still print later, without recapturing.
  assert.equal((await call('a','print')).image,other);
  const empty=await call('c','print');
  assert.equal(empty.status,409); assert.equal(empty.uploaded,false); assert.equal(empty.can_upload,true);
  await call('d','upload',image);
  assert.equal((await call('c','print')).phase,'printing');
  assert.equal((await call('c','get')).uploaded,false);
 } finally { await db.close(); }
});

test('paused and expired capture windows keep printing available, reuse claims and exclude own moments', async () => {
 const db=new PGlite();
 const schema=await readFile(new URL('../supabase/schema.sql',import.meta.url),'utf8').then(s=>s.split('-- Shared image delivery.')[0]);
 const image='data:image/jpeg;base64,YQ==';
 const id=c=>c.repeat(64);
 const call=async (who,action,picture=null,key=null)=>(await db.query('select exchange_moment($1,$2,$3,60000,$4) result',[id(who),action,picture,key])).rows[0].result;
 const visitor=async who=>(await db.query('select * from moment_visitors where id=$1',[id(who)])).rows[0];
 try {
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls');
  await db.exec(schema);
  const indexes=(await db.query("select indexname,indexdef from pg_indexes where tablename='moments'")).rows;
  assert.match(indexes.find(r=>r.indexname==='moments_random_idx').indexdef,/\(random_key\)/);
  assert.doesNotMatch(indexes.find(r=>r.indexname==='moments_random_idx').indexdef,/WHERE/);
  assert.match(indexes.find(r=>r.indexname==='moments_waiting_random_idx').indexdef,/WHERE.*claimed_by IS NULL/);
  assert.equal((await call('a','print')).status,409); // empty, print-only database
  assert.equal((await call('a','upload',image)).status,403);
  await db.exec("update exchange_settings set moments_enabled=true,moments_until=clock_timestamp()+interval '30 minutes'");
  assert.equal((await call('a','upload',image)).uploaded,true);
  assert.equal((await call('a','print')).status,409); // only own capture in active mode
  await db.exec('update exchange_settings set moments_enabled=false');
  assert.equal((await call('a','print')).status,409); // only own capture in print-only mode
  assert.equal((await visitor('a')).received_moment_id,null);
  await db.exec('update exchange_settings set moments_enabled=true');
  await call('b','upload',image);
  // These keys exercise the forward seek and wraparound paths deterministically.
  await db.query('update moments set random_key=1 where id=$1',[id('a')]);
  await db.query("update moments set random_key=0,claimed_by='historic',claimed_at=clock_timestamp() where id=$1",[id('b')]);
  assert.equal((await call('a','print')).phase,'printing'); // claimed stranger eligible even with captures enabled
  await db.exec('update exchange_settings set moments_enabled=false');
  const before=(await db.query('select * from moments order by id')).rows;
  const a=await call('a','print'); // wraparound to b, own a is excluded
  const b=await call('b','print'); // forward seek to a, own b is excluded
  assert.equal(a.phase,'printing'); assert.equal(a.moments_enabled,false); assert.equal(a.can_upload,false);
  assert.equal((await visitor('a')).received_moment_id,id('b'));
  assert.equal((await visitor('b')).received_moment_id,id('a'));
  assert.equal(b.photo_type,'moment'); assert.ok(b.captured_at);
  assert.deepEqual((await db.query('select * from moments order by id')).rows,before);
  const assigned=await visitor('a');
  const retries=await Promise.all(Array.from({length:8},()=>call('a','print',null,a.cache_key)));
  assert.ok(retries.every(r=>r.cache_key===a.cache_key && r.image===null && r.image_unchanged));
  assert.deepEqual(await visitor('a'),assigned); // deadline and assignment never restarted
  const cached=await call('a','get',null,a.cache_key);
  assert.equal(cached.captured_at,a.captured_at); assert.equal(cached.image,null);
  assert.equal((await call('a','complete')).status,409);
  await db.query("update moment_visitors set ready_at=clock_timestamp()-interval '1 second' where id=$1",[id('a')]);
  const completed=await call('a','complete');
  assert.equal(completed.phase,'done'); assert.equal(completed.image,null);
  assert.equal(completed.captured_at,a.captured_at);
  // A trigger detects even no-op UPDATEs on completed records.
  await db.exec(`create table moment_update_audit(visitor_id text);
   create function audit_moment_update() returns trigger language plpgsql as $$
   begin insert into moment_update_audit values(new.id); return new; end; $$;
   create trigger moment_update_audit after update on moment_visitors
   for each row execute function audit_moment_update();`);
  await Promise.all(Array.from({length:8},()=>call('a','complete')));
  assert.equal((await db.query('select count(*)::int n from moment_update_audit')).rows[0].n,0);
  await db.exec("update exchange_settings set moments_enabled=true,moments_until=clock_timestamp()-interval '1 second'");
  const expired=await call('c','upload',image);
  assert.equal(expired.status,403); assert.equal(expired.can_upload,false);
  const expiredPrint=await call('c','print');
  assert.equal(expiredPrint.phase,'printing'); assert.equal(expiredPrint.moments_enabled,false);
  assert.deepEqual((await db.query('select * from moments order by id')).rows,before);
  await db.exec("update exchange_settings set moments_until=clock_timestamp()+interval '30 minutes'");
  const resumed=await call('a','get',null,a.cache_key);
  assert.equal(resumed.phase,'done'); assert.equal(resumed.cache_key,a.cache_key);
  assert.equal(resumed.image,null); assert.equal(resumed.can_upload,false);
  const c=await visitor('c');
  const capture=await call('c','upload',image); // one capture still allowed after printing
  assert.equal(capture.uploaded,true); assert.equal(capture.image,null);
  assert.equal((await visitor('c')).received_moment_id,c.received_moment_id);
  const repeat=await call('c','upload','data:image/jpeg;base64,Yg==');
  assert.equal(repeat.can_upload,false);
  assert.equal((await db.query('select count(*)::int n from moments where "by"=$1',[id('c')])).rows[0].n,1);
 } finally { await db.close(); }
});
