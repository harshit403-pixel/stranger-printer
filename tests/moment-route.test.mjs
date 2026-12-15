import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { NextRequest } from 'next/server.js';

test('camera API preserves compression and metadata, and blocks stale gallery uploads and prints', async () => {
 // Resolve Next's extensionless imports for Node's native test runner.
 const require=createRequire(import.meta.url);
 let source=await readFile(new URL('../app/api/exchange/route.js',import.meta.url),'utf8');
 source=source.replace("'next/server'",JSON.stringify(pathToFileURL(require.resolve('next/server')).href))
  .replace("'sharp'",JSON.stringify(pathToFileURL(require.resolve('sharp')).href))
  .replace("'../../../lib/db.mjs'",JSON.stringify(new URL('../lib/db.mjs',import.meta.url).href))
  .replace("'../../../lib/image-reference.mjs'",JSON.stringify(new URL('../lib/image-reference.mjs',import.meta.url).href));
 const { GET, POST }=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 const originalFetch=globalThis.fetch, url=process.env.SUPABASE_URL, key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 process.env.SUPABASE_URL='https://example.invalid'; process.env.SUPABASE_SERVICE_ROLE_KEY='test-only';
 const calls=[];
 let result={phase:'upload',moments_enabled:false,photo_type:'moment',captured_at:null};
 globalThis.fetch=async (path,options)=>{calls.push({path,args:JSON.parse(options.body)});return new Response(JSON.stringify(result));};
 try {
  const response=await GET(new NextRequest('https://printer.test/api/exchange?pool=moment'));
  assert.equal(response.status,200);
  const cookie=response.headers.get('set-cookie').split(';')[0];
  assert.match(cookie,/^pp_visitor_/);
  assert.match(calls[0].path,/rpc\/exchange_moment$/);
  const jpeg=await sharp({create:{width:800,height:600,channels:3,background:'#123456'}}).jpeg().toBuffer();
  const request=(body,extra={})=>new NextRequest('https://printer.test/api/exchange?pool=moment',{method:'POST',headers:{cookie,host:'printer.test',origin:'https://printer.test','Content-Type':'application/json',...extra},body:JSON.stringify(body)});
  result={status:403,error:'Right Now is paused.',phase:'upload',moments_enabled:false};
  const expired=await POST(request({action:'upload',image:'data:image/jpeg;base64,'+jpeg.toString('base64'),captured_at:'1900-01-01'}));
  assert.equal(expired.status,403);
  assert.equal((await expired.json()).moments_enabled,false);
  const compressed=calls.at(-1).args;
  assert.equal(compressed.p_id,calls[0].args.p_id);
  assert.equal(compressed.p_captured_at,undefined);
  const metadata=await sharp(Buffer.from(compressed.p_image.split(',')[1],'base64')).metadata();
  assert.equal(metadata.width,320); assert.equal(metadata.height,240);
  assert.ok(compressed.p_duration>0);
  assert.equal((await POST(request({action:'upload',image:'bad'}))).status,400);
  assert.equal((await POST(request({action:'print'},{origin:'https://another.test'}))).status,403);
  assert.equal((await GET(new NextRequest('https://printer.test/api/exchange?pool=invalid'))).status,400);
  result={phase:'done',photo_type:'moment',captured_at:'2026-12-13T10:00:00Z',cache_key:'a'.repeat(32),image_unchanged:true,image:null};
  const completed=await POST(request({action:'complete'},{'x-printer-cache-key':'a'.repeat(32)}));
  assert.deepEqual(await completed.json(),{...result,public_image_id:null,image_url:null,image_unchanged:false});
  assert.equal(calls.at(-1).args.p_cached_key,'a'.repeat(32));
  assert.equal(calls.at(-1).args.p_image,null);
  result={phase:'done',public_image_id:'11111111-1111-4111-8111-111111111111',image:'data:image/jpeg;base64,YQ==',moment_id:'private-token',by:'private-owner'};
  const safe=await GET(new NextRequest('https://printer.test/api/exchange?pool=moment',{headers:{cookie}}));
  const safeData=await safe.json();
  assert.equal(safeData.image,'/api/images/11111111-1111-4111-8111-111111111111');
  assert.equal(safeData.image_url,safeData.image);
  assert.equal(safe.headers.get('cache-control'),'no-store');assert.equal(safe.headers.get('set-cookie'),null);
  assert.equal(JSON.stringify(safeData).includes('private-'),false);assert.equal(JSON.stringify(safeData).includes('base64'),false);
  result={phase:'done',image:null};
  const regular=await GET(new NextRequest('https://printer.test/api/exchange',{headers:{cookie}}));
  assert.equal(regular.status,410);
  const count=calls.length;
  for (const action of ['upload','print']) {
   const stale=await POST(new NextRequest('https://printer.test/api/exchange',{method:'POST',headers:{cookie,host:'printer.test',origin:'https://printer.test','Content-Type':'application/json'},body:JSON.stringify({action,image:'data:image/jpeg;base64,'+jpeg.toString('base64')})}));
   assert.equal(stale.status,410);
  }
  assert.equal(calls.length,count);
 } finally {
  globalThis.fetch=originalFetch;
  if(url===undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL=url;
  if(key===undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY=key;
 }
});
