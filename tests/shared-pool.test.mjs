import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

const schema=await readFile(new URL('../supabase/schema.sql',import.meta.url),'utf8').then(s=>s.split('-- Stranger Printer 2.0.')[0]);
const migration=await readFile(new URL('../supabase/migrations/20261216_shared_print_pool.sql',import.meta.url),'utf8');
const picture='data:image/jpeg;base64,YQ==', moment='data:image/jpeg;base64,Yg==';
const id=c=>c.repeat(64), md5=s=>createHash('md5').update(s).digest('hex');
async function setup(fresh=true) {
 const db=new PGlite();
 await db.exec('create role anon; create role authenticated; create role service_role bypassrls');
 await db.exec(fresh?schema:schema.slice(0,schema.indexOf('-- Shared print pool')));
 return db;
}
const call=(db,who,action,image=null,key=null)=>db.query('select exchange_moment($1,$2,$3,60000,$4) result',[id(who),action,image,key]).then(r=>r.rows[0].result);
const session=(db,who)=>db.query('select * from moment_visitors where id=$1',[id(who)]).then(r=>r.rows[0]);

test('shared-pool migration preserves both existing moment and legacy gallery assignments', async()=>{
 const db=await setup(false);
 try {
  assert.ok(schema.endsWith(migration));
  await db.query('insert into photos(id,"by",image,duration_ms) values($1,$2,$3,60000)',['legacy','seed',picture]);
  await db.query('insert into moments(id,"by",image,duration_ms) values($1,$2,$3,60000)',['recent','seed',moment]);
  await db.exec(`insert into visitors(id,received_photo_id,ready_at,completed,uploaded)
   values(repeat('a',64),'legacy',clock_timestamp()-interval '1 second',true,true),
         (repeat('b',64),'legacy',clock_timestamp()+interval '1 minute',false,false),
         (repeat('c',64),'legacy',clock_timestamp()-interval '1 second',true,true);
   insert into moment_visitors(id,received_moment_id,ready_at,uploaded,completed)
   values(repeat('a',64),'recent',clock_timestamp()-interval '1 second',true,true),
         (repeat('b',64),null,null,true,false);`);
  const oldA=await session(db,'a');
  const legacy=(await db.query('select * from visitors order by id')).rows;
  const photos=(await db.query('select * from photos')).rows;
  const moments=(await db.query('select * from moments')).rows;
  const settings=(await db.query('select * from exchange_settings')).rows;
  await db.exec(migration);
  await db.exec(migration);
  const restoredA=await session(db,'a');
  for(const key of Object.keys(oldA)) assert.deepEqual(restoredA[key],oldA[key]);
  assert.equal(restoredA.received_source,'moments');
  assert.equal((await session(db,'b')).received_source,'photos');
  assert.equal((await session(db,'b')).uploaded,true);
  assert.equal((await session(db,'b')).ready_at.getTime(),legacy[1].ready_at.getTime());
  assert.equal((await session(db,'c')).completed,true);
  const a=await call(db,'a','get',null,md5('moment:'+id('a')+':recent'));
  assert.equal(a.phase,'done'); assert.equal(a.photo_type,'moment'); assert.equal(a.image,null); assert.equal(a.image_unchanged,true);
  const c=await call(db,'c','get',null,md5(id('c')+':legacy'));
  assert.equal(c.phase,'done'); assert.equal(c.photo_type,'picture'); assert.equal(c.captured_at,null); assert.equal(c.image,null); assert.equal(c.image_unchanged,true);
  assert.equal((await call(db,'c','print')).cache_key,c.cache_key);
  assert.deepEqual((await db.query('select * from visitors order by id')).rows,legacy);
  assert.deepEqual((await db.query('select * from photos')).rows,photos);
  assert.deepEqual((await db.query('select * from moments')).rows,moments);
  assert.deepEqual((await db.query('select * from exchange_settings')).rows,settings);
 } finally { await db.close(); }
});

test('both claimed sources are eligible in every mode, with source-aware metadata and one stable print', async()=>{
 const db=await setup();
 try {
  // Matching IDs in different tables must never confuse assignment or image lookup.
  await db.query('insert into photos(id,"by",image,duration_ms,random_key,claimed_by) values($1,$2,$3,60000,1,$4)',['same','seed',picture,'historic']);
  await db.query('insert into moments(id,"by",image,duration_ms,random_key,claimed_by) values($1,$2,$3,60000,0,$4)',['same','seed',moment,'historic']);
  for (const [who,enabled,deadline] of [['a',true,"clock_timestamp()+interval '30 minutes'"],['b',false,'null'],['c',true,"clock_timestamp()-interval '1 second'"]]) {
   await db.exec(`update exchange_settings set moments_enabled=${enabled},moments_until=${deadline}`);
   const result=await call(db,who,'print');
   assert.equal(result.photo_type,'picture'); assert.equal(result.image,picture); assert.equal(result.captured_at,null);
   assert.equal((await session(db,who)).received_source,'photos');
  }
  await db.exec('update photos set random_key=0; update moments set random_key=1');
  for (const [who,enabled,deadline] of [['d',true,"clock_timestamp()+interval '30 minutes'"],['e',false,'null'],['f',true,"clock_timestamp()-interval '1 second'"]]) {
   await db.exec(`update exchange_settings set moments_enabled=${enabled},moments_until=${deadline}`);
   const result=await call(db,who,'print');
   assert.equal(result.photo_type,'moment'); assert.equal(result.image,moment); assert.ok(result.captured_at);
   assert.equal((await session(db,who)).received_source,'moments');
  }
  const before=await session(db,'a');
  const cachedKey=md5(id('a')+':same');
  const retries=await Promise.all(Array.from({length:8},()=>call(db,'a','print',null,cachedKey)));
  assert.ok(retries.every(r=>r.photo_type==='picture' && r.image===null && r.image_unchanged && r.cache_key===cachedKey));
  assert.deepEqual(await session(db,'a'),before);
  const cachedMoment=await call(db,'d','get',null,md5('moment:'+id('d')+':same'));
  assert.equal(cachedMoment.image,null); assert.equal(cachedMoment.photo_type,'moment'); assert.ok(cachedMoment.captured_at);
  await db.exec("update moment_visitors set ready_at=clock_timestamp()-interval '1 second'");
  for(const who of ['a','d']) {
   const complete=await call(db,who,'complete');
   assert.equal(complete.phase,'done'); assert.equal(complete.image,null);
   assert.equal(complete.photo_type,who==='a'?'picture':'moment');
   assert.equal(!!complete.captured_at,who==='d');
  }
  await db.exec('update exchange_settings set moments_enabled=true,moments_until=null');
  const uploaded=await call(db,'a','upload',moment);
  assert.equal(uploaded.phase,'done'); assert.equal(uploaded.uploaded,true); assert.equal(uploaded.image,null);
  await Promise.all(Array.from({length:8},()=>call(db,'a','upload',picture)));
  assert.equal((await db.query('select count(*)::int n from moments where "by"=$1',[id('a')])).rows[0].n,1);
  assert.equal((await db.query("select claimed_by from photos where id='same'")).rows[0].claimed_by,'historic');
  assert.equal((await db.query("select claimed_by from moments where id='same'")).rows[0].claimed_by,'historic');
  await assert.rejects(db.query("update moment_visitors set received_moment_id='same' where id=$1",[id('a')]),/moment_visitors_one_assignment/);
 } finally { await db.close(); }
});

test('empty or own-only collections are retryable; photos work even when moments is empty', async()=>{
 const db=await setup();
 try {
  assert.equal((await call(db,'a','print')).status,409);
  await db.query('insert into photos(id,"by",image,duration_ms,random_key) values($1,$2,$3,60000,1)',['own',id('a'),picture]);
  assert.equal((await call(db,'a','print')).status,409);
  // A stranger can print the old collection without any camera moments existing.
  assert.equal((await call(db,'b','print')).photo_type,'picture');
  await db.exec('update exchange_settings set moments_enabled=true,moments_until=null');
  await call(db,'a','upload',moment);
  assert.equal((await call(db,'a','print')).status,409); // owns both candidates
  assert.equal((await session(db,'a')).received_source,null);
  await db.query('insert into photos(id,"by",image,duration_ms,random_key,claimed_by) values($1,$2,$3,60000,0,$4)',['stranger',id('b'),picture,'historic']);
  const result=await call(db,'a','print'); // wraparound excludes own candidates in both tables
  assert.equal(result.photo_type,'picture'); assert.equal(result.uploaded,true);
  assert.equal((await session(db,'a')).received_photo_id,'stranger');
 } finally { await db.close(); }
});

test('shared selection uses bounded index seeks on both tables, without sorting entire collections', async()=>{
 const db=await setup();
 try {
  await db.exec(`insert into photos(id,"by",image,duration_ms,random_key)
   select 'photo-'||g,'owner-'||g,'data:image/jpeg;base64,YQ==',1000,g/10001.0 from generate_series(1,10000) g;
   insert into moments(id,"by",image,duration_ms,random_key)
   select 'moment-'||g,'owner-'||g,'data:image/jpeg;base64,Yg==',1000,g/10001.0 from generate_series(1,10000) g;
   analyze photos; analyze moments;`);
  const selection=migration.slice(migration.indexOf('   select * into picked from ('),migration.indexOf('   if picked.id is null then'))
   .replace('select * into picked','explain (analyze, format json) select *').replaceAll('p_id','$1').replaceAll('pivot','$2');
  const plan=(await db.query(selection,[id('a'),0.5])).rows[0]['QUERY PLAN'];
  const text=JSON.stringify(plan);
  assert.match(text,/photos_random_idx/); assert.match(text,/moments_random_idx/);
  assert.doesNotMatch(text,/Seq Scan/);
  assert.doesNotMatch(migration,/order by random\(\)/i);
 } finally { await db.close(); }
});
