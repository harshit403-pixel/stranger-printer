import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('production migration and reversible exchange', async () => {
 const db = new PGlite();
 try {
  await db.exec(`
   create role anon; create role authenticated; create role service_role bypassrls;
   create table photos(id text primary key, "by" text not null, image text not null, claimed_by text, created_at timestamptz default now(), claimed_at timestamptz, duration_ms integer not null);
   create table visitors(id text primary key, created_at timestamptz default now(), received_photo_id text references photos(id), ready_at timestamptz, completed boolean default false not null, uploaded boolean default false not null);
   grant select,insert,update on photos,visitors to service_role;
   alter table photos enable row level security; alter table visitors enable row level security;
   insert into photos values('old','seed','data:image/jpeg;base64,YQ==','historic',now(),now(),1000);
   insert into visitors(id,received_photo_id,completed) values(repeat('a',64),'old',true);
  `);
  const migration = await readFile(new URL('../supabase/migrations/20261213_reversible_print_only.sql', import.meta.url),'utf8');
  const before = (await db.query('select * from photos')).rows;
  await db.exec(migration);
  await db.exec(migration);
  assert.deepEqual((await db.query('select * from photos')).rows,before);
  assert.equal((await db.query("select count(*)::int n from information_schema.columns where table_name='visitors' and column_name='received_image'")).rows[0].n,0);
  const id = n => n.repeat(64);
  const call = async (who, action, image=null, duration=null) => {
   await db.exec('set role service_role');
   try { return (await db.query('select exchange($1,$2,$3,$4) result',[id(who),action,image,duration])).rows[0].result; }
   finally { await db.exec('reset role'); }
  };
  const toggle = async on => db.query('update exchange_settings set uploads_enabled=$1 where id=true',[on]);
  assert.equal((await call('b','get')).phase,'print');
  assert.equal((await call('a','get')).phase,'done');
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
  assert.equal((await call('c','complete')).phase,'done');
  await toggle(false);
  assert.equal((await call('c','get')).phase,'done');
  assert.equal((await call('c','print')).phase,'done');
  assert.equal((await call('d','get')).phase,'print');
  await toggle(true);
  await db.exec(migration); // don't reset an enabled switch on migration rerun
  assert.equal((await call('d','get')).uploads_enabled,true);
  await db.exec('set role anon');
  await assert.rejects(db.query('select * from exchange_settings'),/permission denied/);
  await assert.rejects(db.query('select exchange($1,$2)',[id('d'),'get']),/permission denied/);
  await db.exec('reset role');
  assert.deepEqual((await db.query("select * from photos where id='old'")).rows,before);
  const schema = await readFile(new URL('../supabase/schema.sql',import.meta.url),'utf8');
  assert.ok(schema.endsWith(migration));
 } finally { await db.close(); }
});
