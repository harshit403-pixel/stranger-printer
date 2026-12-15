import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { PUBLIC_IMAGE_ID } from '../lib/image-reference.mjs';
const schema=await readFile(new URL('../supabase/schema.sql',import.meta.url),'utf8');
const migration=await readFile(new URL('../supabase/migrations/20261218_shared_image_delivery.sql',import.meta.url),'utf8');
const image='data:image/jpeg;base64,YQ==';
const id=n=>n.toString(16).padStart(64,'0');
const result=async(db,sql,args=[])=>(await db.query(sql,args)).rows[0].result;
const exchange=(db,n,action)=>result(db,'select exchange_moment($1,$2) result',[id(n),action]);
const vote=(db,n,round=null,value=null)=>result(db,'select moment_voting($1,$2,$3) result',[id(n),round,value]);
async function setup(latest=true){const db=new PGlite();await db.exec('create role anon;create role authenticated;create role service_role bypassrls');await db.exec(latest?schema:schema.split('-- Shared image delivery.')[0]);return db;}
async function moment(db,n){await db.query('insert into moments(id,"by",image,duration_ms) values($1,$1,$2,1)',[id(n),image]);}

test('additive backfill preserves all existing competition data and creates immutable independent random IDs',async()=>{
 const db=await setup(false);
 try {
  await moment(db,1);await moment(db,2);await exchange(db,3,'print');
  await db.exec("update moment_visitors set ready_at=clock_timestamp()-interval '1 second'");await exchange(db,3,'complete');
  const current=await vote(db,3);await vote(db,3,current.round_id,1);
  await db.exec(`insert into voting_rounds(id,ends_at,finalized_at) values('2020-01-01Z','2020-01-01T12:00Z','2020-01-01T12:00Z');
   insert into featured_moments(moment_id,round_id,likes,revealed_at) values('${id(2)}','2020-01-01Z',1,'2020-01-01T12:00Z');`);
  const tables=['moments','moment_visitors','moment_votes','voting_rounds','featured_moments','exchange_settings'];
  const before={};for(const name of tables)before[name]=(await db.query('select * from '+name)).rows;
  await db.exec(migration);
  for(const name of tables){const rows=(await db.query('select * from '+name)).rows;if(name==='moments')for(const row of rows){assert.match(row.public_image_id,PUBLIC_IMAGE_ID);delete row.public_image_id;}assert.deepEqual(rows,before[name]);}
  const publicIds=(await db.query('select public_image_id from moments order by id')).rows;
  assert.equal(new Set(publicIds.map(r=>r.public_image_id)).size,2);
  await db.exec(migration);assert.deepEqual((await db.query('select public_image_id from moments order by id')).rows,publicIds);
  await assert.rejects(db.query('update moments set public_image_id=gen_random_uuid()'),/immutable/);
  await assert.rejects(db.query("update moments set image='changed'"),/immutable/);
  await db.exec('update exchange_settings set moments_enabled=true,moments_until=null');
  const upload=await result(db,'select exchange_moment($1,$2,$3,1) result',[id(4),'upload',image]);assert.equal(upload.uploaded,true);
  assert.match((await db.query('select public_image_id from moments where id=$1',[id(4)])).rows[0].public_image_id,PUBLIC_IMAGE_ID);
  assert.equal((await vote(db,3)).selected,1);
 }finally{await db.close();}
});

test('selection and session checks work without SELECT access to the image column; all visitors share one URL',async()=>{
 const db=await setup();
 try {
  await moment(db,1);
  await db.exec(`revoke select on moments from service_role;
   grant select(id,"by",captured_at,random_key,duration_ms,claimed_by,claimed_at,excluded,public_image_id) on moments to service_role;
   set role service_role;`);
  const a=await exchange(db,2,'print'),b=await exchange(db,3,'print');
  assert.equal(a.image_url,b.image_url);assert.match(a.public_image_id,PUBLIC_IMAGE_ID);
  assert.equal(a.image_url,'/api/images/'+a.public_image_id);assert.notEqual(a.cache_key,b.cache_key);
  for(const n of [2,3]) {
   const data=await exchange(db,n,'get');
   assert.equal(data.image_url,a.image_url);assert.equal(data.moments_enabled,false);
   assert.equal(JSON.stringify(data).includes('base64'),false);
   for(const privateId of [id(1),id(2),id(3)])assert.equal(JSON.stringify(data).includes(privateId),false);
  }
  await db.exec('reset role');await db.exec("update moment_visitors set ready_at=clock_timestamp()-interval '1 second'");await db.exec('set role service_role');
  assert.equal((await exchange(db,2,'complete')).phase,'done');
  assert.equal((await exchange(db,2,'print')).image_url,a.image_url);
  const first=await vote(db,2);assert.equal(first.eligible,true);
  const voted=await vote(db,2,first.round_id,1);assert.equal(voted.selected,1);assert.equal(voted.image,undefined);assert.equal(voted.image_url,undefined);
  // Anyone can fetch a known public URL; the fetch creates no print/capture/vote entitlement.
  assert.deepEqual(await result(db,'select deliver_moment_image($1,false) result',[a.public_image_id]),{image});
  assert.equal((await vote(db,9,first.round_id,1)).status,403);
  assert.equal((await vote(db,3,first.round_id,1)).status,403); // has not completed
  assert.equal((await vote(db,1,first.round_id,1)).status,403); // capture owner
  assert.equal((await vote(db,2,'2020-01-01T00:00:00Z',1)).status,409);
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::int n from moment_visitors')).rows[0].n,2);
 }finally{await db.close();}
});

test('moderation stops assignment, metadata, conditional delivery and featured aliases without changing results',async()=>{
 const db=await setup();
 try {
  await moment(db,1);const a=await exchange(db,2,'print');
  assert.deepEqual(await result(db,'select deliver_moment_image($1,true) result',[a.public_image_id]),{available:true});
  await db.exec(`insert into voting_rounds(id,ends_at,finalized_at) values('2020-01-01Z','2020-01-01T12:00Z','2020-01-01T12:00Z');
   insert into featured_moments(moment_id,round_id,likes,revealed_at) values('${id(1)}','2020-01-01Z',1,'2020-01-01T12:00Z');`);
  assert.equal((await result(db,'select featured_moment() result')).featured.image_url,a.image_url);
  assert.deepEqual(await result(db,'select featured_image_reference(1) result'),{image_url:a.image_url});
  await db.exec('update moments set excluded=true');
  assert.equal((await exchange(db,2,'get')).image_url,null);
  assert.equal((await exchange(db,3,'print')).status,409);
  for(const cached of [true,false])assert.equal(await result(db,'select deliver_moment_image($1,$2) result',[a.public_image_id,cached]),null);
  assert.equal(await result(db,'select featured_image_reference(1) result'),null);
  assert.equal((await result(db,'select featured_moment() result')).featured,null);
  assert.equal((await db.query('select count(*)::int n from featured_moments')).rows[0].n,1);
  await db.exec('set role anon');
  await assert.rejects(db.query('select public_image_id from moments'),/permission denied/);
  await assert.rejects(result(db,'select deliver_moment_image($1,false) result',[a.public_image_id]),/permission denied/);
 }finally{await db.close();}
});

test('metadata random selection retains its index and conditional SQL has no image-column read',async()=>{
 const db=await setup();
 try {
  await db.exec(`insert into moments(id,"by",image,duration_ms,random_key)
   select 'moment-'||g,'owner-'||g,'data:image/jpeg;base64,YQ==',1000,g/10001.0 from generate_series(1,10000) g;analyze moments;`);
  const plan=(await db.query('explain (analyze,format json) select id,duration_ms from moments where not excluded and "by"<>$1 and random_key>=$2 order by random_key limit 1',[id(1),0.5])).rows[0]['QUERY PLAN'];
  assert.match(JSON.stringify(plan),/moments_printable_random_idx/);
  assert.doesNotMatch(migration,/select \* into picked|order by random\(\)/i);
  const conditional=migration.slice(migration.indexOf(' if p_cached then'),migration.indexOf(' select image into payload'));
  assert.doesNotMatch(conditional,/select\s+(?:m\.)?image\b|select\s+\*/i);
 }finally{await db.close();}
});
