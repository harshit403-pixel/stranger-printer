import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { featuredCache, countdown, serverOffset } from '../lib/voting.mjs';
const schema=await readFile(new URL('../supabase/schema.sql',import.meta.url),'utf8');
const upgrade=await readFile(new URL('../supabase/migrations/20261217_stranger_printer_2.sql',import.meta.url),'utf8');
const id=n=>n.toString(16).padStart(64,'0');
const image='data:image/jpeg;base64,YQ==';
async function setup() { const db=new PGlite(); await db.exec('create role anon; create role authenticated; create role service_role bypassrls'); await db.exec(schema); return db; }
const rpc=async(db,sql,args=[])=>(await db.query(sql,args)).rows[0].result;
const exchange=(db,n,action,key=null)=>rpc(db,'select exchange_moment($1,$2,null,null,$3) result',[id(n),action,key]);
const vote=(db,n,round=null,value=null)=>rpc(db,'select moment_voting($1,$2,$3) result',[id(n),round,value]);
async function moment(db,name,owner='owner',captured='2026-01-01T00:00:00Z') { await db.query('insert into moments(id,"by",image,duration_ms,captured_at) values($1,$2,$3,1000,$4)',[name,owner,image,captured]); }
async function visitor(db,n,m,completed=true) { await db.query("insert into moment_visitors(id,received_moment_id,completed,ready_at) values($1,$2,$3,clock_timestamp()-interval '1 second')",[id(n),m,completed]); }

test('2.0 migration preserves camera data, retires gallery assignments and keeps captures independent',async()=>{
 const db=new PGlite();
 try {
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls');
  await db.exec(schema.split('-- Stranger Printer 2.0.')[0]);
  await moment(db,'camera');
  await db.exec(`insert into photos(id,"by",image,duration_ms) values('gallery','seed','legacy',1000);
   insert into moment_visitors(id,received_photo_id,completed,uploaded) values('${id(1)}','gallery',true,false),('${id(2)}','gallery',false,false);`);
  const before=(await db.query('select id,image,captured_at from moments')).rows;
  await db.exec(upgrade); await db.exec(upgrade);
  assert.deepEqual((await db.query('select id,image,captured_at from moments')).rows,before);
  assert.equal((await exchange(db,1,'get')).image,null);
  assert.equal((await exchange(db,1,'print')).image,null); // no second print
  assert.equal((await exchange(db,2,'print')).image,image);
  assert.equal((await exchange(db,3,'print')).image,image); // captures disabled
  assert.equal((await rpc(db,'select exchange_v2($1,$2) result',[id(4),'print'])).status,410);
  await db.exec('update moments set excluded=true');
  assert.equal((await exchange(db,4,'print')).status,409);
  assert.equal((await exchange(db,2,'get')).image,null);
  assert.equal((await db.query('select count(*)::int n from photos')).rows[0].n,1); // no destructive cleanup
 } finally { await db.close(); }
});

test('votes enforce completed assignment, own-picture exclusion, round, uniqueness, cooldown and private refresh state',async()=>{
 const db=await setup();
 try {
  await moment(db,'a'); await moment(db,'own',id(3));
  await visitor(db,1,'a'); await visitor(db,2,'a',false); await visitor(db,3,'own');
  let state=await vote(db,1); assert.equal(state.eligible,true); assert.equal(state.selected,null);
  const round=state.round_id;
  assert.equal((await vote(db,2,round,1)).status,403);
  assert.equal((await vote(db,3,round,1)).status,403);
  assert.equal((await vote(db,4,round,1)).status,403);
  assert.equal((await vote(db,1,'2020-01-01T00:00:00Z',1)).status,409);
  assert.equal((await vote(db,1,round,2)).status,400);
  state=await vote(db,1,round,1); assert.equal(state.selected,1);
  assert.equal((await vote(db,1)).selected,1);
  assert.equal((await vote(db,1,round,-1)).status,429);
  await db.exec("update moment_votes set updated_at=clock_timestamp()-interval '2 seconds'");
  assert.equal((await vote(db,1,round,-1)).selected,-1);
  assert.equal((await db.query('select count(*)::int n from moment_votes')).rows[0].n,1);
  assert.deepEqual(Object.keys(state).sort(),['eligible','ends_at','round_id','selected','server_now']);
  await assert.rejects(db.query('insert into moment_votes select * from moment_votes'),/duplicate key/);
  await db.exec('set role service_role');
  assert.equal((await vote(db,1)).selected,-1);
  await assert.rejects(db.query('select * from moment_votes'),/permission denied/);
  await db.exec('reset role; set role anon');
  for(const table of ['moment_votes','featured_moments','voting_rounds']) await assert.rejects(db.query('select * from '+table),/permission denied/);
  await assert.rejects(vote(db,1),/permission denied/);
 } finally { await db.close(); }
});

async function pastRound(db,hours=12) {
 const r=(await db.query("select round_start(clock_timestamp())-($1*interval '1 hour') id",[hours])).rows[0].id;
 await db.query("insert into voting_rounds(id,ends_at) values($1,$1::timestamptz+interval '12 hours') on conflict do nothing",[r]);return r;
}
async function tally(db,round,m,start,likes,dislikes=0) {
 for(let n=start;n<start+likes+dislikes;n++) {
  await visitor(db,n,m);
  await db.query('insert into moment_votes(round_id,visitor_id,moment_id,value) values($1,$2,$3,$4)',[round,id(n),m,n<start+likes?1:-1]);
 }
}

test('deterministic winners: likes first, fewer dislikes, earliest capture, ID; immutable, no repeats, empty rounds retain winner',async()=>{
 const db=await setup();
 try {
  for(const [name,date] of [['a','2026-01-01'],['b','2026-01-01'],['c','2026-01-02'],['d','2025-01-01'],['e','2025-01-01']]) await moment(db,name,name,date);
  const r=await pastRound(db,36);
  await tally(db,r,'a',10,3,1); await tally(db,r,'b',20,3,1); await tally(db,r,'c',30,3,1); await tally(db,r,'d',40,3,2); await tally(db,r,'e',50,2,0);
  await Promise.all(Array.from({length:8},()=>db.query('select finalize_moment_rounds()')));
  let winners=(await db.query('select * from featured_moments order by edition')).rows;
  assert.equal(winners.length,1); assert.equal(winners[0].moment_id,'a'); assert.equal(Number(winners[0].likes),3);
  const second=await pastRound(db,24); await tally(db,second,'a',60,5); await tally(db,second,'b',70,1);
  await db.query('select finalize_moment_rounds()');
  winners=(await db.query('select * from featured_moments order by edition')).rows;
  assert.equal(winners.length,2); assert.equal(winners[1].moment_id,'b');
  await pastRound(db); await db.query('select finalize_moment_rounds()');
  const featured=await rpc(db,'select featured_moment() result');
  assert.equal(featured.featured.edition,2); assert.equal(featured.featured.moment_id,undefined); assert.equal(featured.featured.likes,1);
  assert.equal(JSON.stringify(featured).includes('dislike'),false);
  assert.deepEqual(await rpc(db,'select featured_moment_image(2) result'),{image});
  assert.deepEqual(await rpc(db,'select featured_moment_image(2,true) result'),{image:null});
  await assert.rejects(db.query('update featured_moments set likes=999'),/immutable/);
  await db.exec("update moments set excluded=true where id='b'");
  assert.equal(await rpc(db,'select featured_moment_image(2) result'),null);
  assert.equal((await vote(db,70)).eligible,false);
 } finally { await db.close(); }
});

test('fixed UTC boundaries, no-like placeholder, fallback finalization, expired writes and new-round votes',async()=>{
 const db=await setup();
 try {
  for(const [input,expected] of [['2026-12-15T11:59:59Z','2026-12-15T00:00:00.000Z'],['2026-12-15T12:00:00Z','2026-12-15T12:00:00.000Z'],['2026-12-16T00:00:00Z','2026-12-16T00:00:00.000Z']]) {
   assert.equal((await db.query('select round_start($1) r',[input])).rows[0].r.toISOString(),expected);
  }
  await moment(db,'a');const old=await pastRound(db);await tally(db,old,'a',1,0,1);
  assert.equal((await rpc(db,'select featured_moment() result')).featured,null);
  assert.ok((await db.query('select finalized_at from voting_rounds where id=$1',[old])).rows[0].finalized_at);
  assert.equal((await vote(db,1,old.toISOString(),1)).status,409);
  const state=await vote(db,1);assert.equal(state.selected,null);assert.equal(state.eligible,true);
  assert.equal((await vote(db,1,state.round_id,1)).selected,1);
 } finally { await db.close(); }
});

test('public metadata cache expires at boundaries, countdown uses server time and cached response age',()=>{
 const now=Date.parse('2026-12-15T11:59:58Z');
 assert.match(featuredCache({ends_at:'2026-12-15T12:00:00Z'},now)['Vercel-CDN-Cache-Control'],/s-maxage=2,/);
 assert.match(featuredCache({ends_at:'2026-12-15T12:00:00Z'},now+4000)['Vercel-CDN-Cache-Control'],/s-maxage=0,/);
 assert.equal(countdown('2026-12-15T12:00:00Z',now),'00:00:02');
 assert.equal(serverOffset({server_now:'2026-12-15T11:59:58Z'},new Response(null,{headers:{age:'30'}}),now),30000);
});

test('camera-only selection uses its partial random-key index and cleanup is explicit, backed up and camera-preserving',async()=>{
 const db=await setup();
 try {
  await db.exec(`insert into moments(id,"by",image,duration_ms,random_key)
   select 'moment-'||g,'owner-'||g,'data:image/jpeg;base64,YQ==',1000,g/10001.0 from generate_series(1,10000) g;
   analyze moments;`);
  const plan=(await db.query('explain (analyze,format json) select * from moments where not excluded and "by"<>$1 and random_key >= $2 order by random_key limit 1',[id(1),0.5])).rows[0]['QUERY PLAN'];
  assert.match(JSON.stringify(plan),/moments_printable_random_idx/);
  assert.doesNotMatch(upgrade,/order by random\(\)/i);
  const cleanup=await readFile(new URL('../supabase/operations/backup_and_delete_legacy_gallery.sql',import.meta.url),'utf8');
  await assert.rejects(db.exec(cleanup),/verify an off-database backup/);await db.exec('rollback');
  await db.exec(`insert into photos(id,"by",image,duration_ms) values('old','seed','legacy',1000);
   insert into visitors(id,received_photo_id,completed) values('${id(1)}','old',true);`);
  await db.exec(cleanup.replace('-- set local stranger_printer.confirm_gallery_cleanup','set local stranger_printer.confirm_gallery_cleanup'));
  assert.equal((await db.query('select count(*)::int n from moments')).rows[0].n,10000);
  assert.equal((await db.query('select count(*)::int n from photos')).rows[0].n,0);
  assert.equal((await db.query('select count(*)::int n from stranger_printer_legacy_backup.photos')).rows[0].n,1);
  assert.equal((await db.query('select completed from visitors')).rows[0].completed,true);
 } finally {await db.close();}
});
