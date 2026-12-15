import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('fresh database, upload window, cache, retries and concurrent requests', async () => {
 const db = new PGlite();
 try {
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls');
  const schema = await readFile(new URL('../supabase/schema.sql',import.meta.url),'utf8').then(s=>s.split('-- Stranger Printer 2.0.')[0]);
  await db.exec(schema);
  assert.equal((await db.query('select count(*)::int n from photos')).rows[0].n,0);
  assert.equal((await db.query("select count(*)::int n from information_schema.columns where table_name='visitors' and column_name='received_image'")).rows[0].n,0);
  const id = n => n.repeat(64);
  const call = async (who, action, image=null, duration=null, key=null) =>
   (await db.query('select exchange_v2($1,$2,$3,$4,$5) result',[id(who),action,image,duration,key])).rows[0].result;
  const toggle = async on => db.query("update exchange_settings set uploads_enabled=$1, uploads_until=clock_timestamp()+interval '30 minutes' where id=true",[on]);
  assert.equal((await call('a','get')).phase,'upload');
  assert.equal((await call('a','print')).status,403);
  await toggle(false);
  assert.equal((await call('a','print')).status,409);
  await db.query("insert into photos(id,\"by\",image,duration_ms,claimed_by) values('old','seed','data:image/jpeg;base64,YQ==',1000,'historic')");
  const before = (await db.query('select * from photos')).rows;
  assert.equal((await call('b','get')).phase,'print');

  assert.equal((await call('b','upload','data:image/jpeg;base64,Yg==',1000)).status,403);
  assert.equal((await call('b','print')).image,before[0].image); // only previously claimed photo exists
  const assigned = (await db.query('select * from visitors where id=$1',[id('b')])).rows[0];
  await call('b','print');
  assert.deepEqual((await db.query('select * from visitors where id=$1',[id('b')])).rows[0],assigned);
  assert.deepEqual((await db.query('select * from photos')).rows,before);
  assert.equal((await call('b','complete')).status,409);
  await toggle(true);
  assert.equal((await call('b','get')).phase,'printing'); // grandfather existing assignments
  assert.equal((await call('c','get')).phase,'upload');
  assert.equal((await call('c','print')).status,403);
  assert.equal((await call('c','get')).image,null);
  assert.equal((await call('c','upload','bad',1000)).status,400);
  assert.equal((await call('c','upload','data:image/jpeg;base64,Yw==',1000)).phase,'print');
  await call('c','upload','data:image/jpeg;base64,Yw==',1000);
  assert.equal((await db.query('select count(*)::int n from photos where id=$1',[id('c')])).rows[0].n,1);
  assert.equal((await call('c','print')).status,409); // cannot receive own upload or claimed old photo
  await db.query('insert into photos(id,"by",image,duration_ms) values($1,$2,$3,1000)',['fresh','seed','data:image/jpeg;base64,ZA==']);
  assert.equal((await call('c','print')).image,'data:image/jpeg;base64,ZA==');
  assert.equal((await db.query("select claimed_by from photos where id='fresh'")).rows[0].claimed_by,id('c'));
  await db.query("update visitors set ready_at=now()-interval '1 second' where id=$1",[id('c')]);
  const complete = await call('c','complete');
  assert.equal(complete.phase,'done');
  assert.equal(complete.image,null);
  const restored = await call('c','get');
  assert.equal(restored.image,'data:image/jpeg;base64,ZA==');
  const cached = await call('c','get',null,null,restored.cache_key);
  assert.equal(cached.image,null);
  assert.equal(cached.image_unchanged,true);
  assert.equal((await call('c','get',null,null,'0'.repeat(32))).image,restored.image);
  await toggle(false);
  assert.equal((await call('c','get')).phase,'done');
  assert.equal((await call('c','print')).phase,'done');
  assert.equal((await call('d','get')).phase,'print');
  await toggle(true);
  await db.exec(schema); // preserve the current window on rerun
  assert.equal((await call('d','get')).uploads_enabled,true);
  await db.query("update exchange_settings set uploads_until=clock_timestamp()-interval '1 second'");
  assert.equal((await call('d','get')).phase,'print');
  const expired = await call('d','upload','data:image/jpeg;base64,ZA==',1000);
  assert.equal(expired.status,403);
  assert.equal(expired.phase,'print');
  assert.equal(expired.uploads_enabled,false);
  await toggle(true);
  await Promise.all(Array.from({length:8},()=>call('e','upload','data:image/jpeg;base64,ZQ==',1000)));
  assert.equal((await db.query('select count(*)::int n from photos where id=$1',[id('e')])).rows[0].n,1);
  await toggle(false);
  const concurrent = await Promise.all(Array.from({length:8},()=>call('e','print')));
  assert.equal(new Set(concurrent.map(r=>r.cache_key)).size,1);
  await db.exec('set role service_role');
  assert.equal((await call('f','get')).phase,'print');
  await db.exec('reset role');
  await db.exec('set role anon');
  await assert.rejects(db.query('select * from exchange_settings'),/permission denied/);
  await assert.rejects(db.query('select exchange_v2($1,$2)',[id('d'),'get']),/permission denied/);
  await db.exec('reset role');
  assert.deepEqual((await db.query("select * from photos where id='old'")).rows,before);


 } finally { await db.close(); }
});
