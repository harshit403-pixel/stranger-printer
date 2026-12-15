import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { NextRequest } from 'next/server.js';
import { allowRequest, boundedJson } from '../lib/db.mjs';
const require=createRequire(import.meta.url);
async function route(name,depth=3) {
 let source=await readFile(new URL(`../app/api/${name}/route.js`,import.meta.url),'utf8');
 source=source.replace("'next/server'",JSON.stringify(pathToFileURL(require.resolve('next/server')).href));
 for(const file of ['db.mjs','voting.mjs','image-reference.mjs']) source=source.replace(`'${'../'.repeat(depth)}lib/${file}'`,JSON.stringify(new URL('../lib/'+file,import.meta.url).href));
 return import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
}

test('vote route validates cookie, origin and bounded input, rejects arbitrary IDs and never returns image or tally',async()=>{
 const {GET,POST}=await route('vote');
 const previousFetch=globalThis.fetch,url=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 process.env.SUPABASE_URL='https://example.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='test-only';
 const cookie='pp_visitor_'+Buffer.from(process.env.NEXT_PUBLIC_EXCHANGE_NAMESPACE||'fresh-v2').toString('hex')+'='+'a'.repeat(64);
 const round='2026-12-15T12:00:00Z';let called=0;
 const req=(body,headers={})=>new NextRequest('https://printer.test/api/vote',{method:'POST',headers:{cookie,origin:'https://printer.test','Content-Type':'application/json',...headers},body:JSON.stringify(body)});
 globalThis.fetch=async(path,options)=>{
  called++;assert.match(path,/rpc\/moment_voting$/);assert.equal(options.cache,'no-store');
  const args=JSON.parse(options.body);assert.equal(args.p_id,'a'.repeat(64));
  return new Response(JSON.stringify({selected:args.p_value,eligible:true,round_id:round,ends_at:'2026-12-16T00:00:00Z',server_now:round}));
 };
 try {
  assert.equal((await GET(new NextRequest('https://printer.test/api/vote'))).status,401);
  assert.equal((await POST(req({value:1,round_id:round},{origin:'https://bad.test'}))).status,403);
  for(const body of [null,{value:0,round_id:round},{value:1,round_id:'bad'},{value:1,round_id:round,moment_id:'arbitrary'},{value:1,round_id:'x'.repeat(300)}]) assert.equal((await POST(req(body))).status,400);
  assert.equal(called,0);
  const res=await POST(req({value:1,round_id:round}));assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'no-store');
  const data=await res.json();assert.equal(data.selected,1);assert.equal(data.image,undefined);assert.equal(data.likes,undefined);assert.equal(data.dislikes,undefined);
  assert.equal((await POST(req({value:-1,round_id:round}))).status,200);
 } finally {globalThis.fetch=previousFetch;if(url===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=url;if(key===undefined)delete process.env.SUPABASE_SERVICE_ROLE_KEY;else process.env.SUPABASE_SERVICE_ROLE_KEY=key;}
});

test('featured API separates cached metadata from revealed-image bytes, blocks invalid editions and does not set visitor cookies',async()=>{
 const metadata=await route('featured'),image=await route('featured/image',4);
 const oldFetch=globalThis.fetch,url=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 process.env.SUPABASE_URL='https://example.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='test-only';
 globalThis.fetch=async path=>new Response(JSON.stringify(path.endsWith('featured_image_reference')?{image_url:'/api/images/11111111-1111-4111-8111-111111111111'}:{featured:{edition:1,likes:5},ends_at:new Date(Date.now()+30000).toISOString(),server_now:new Date().toISOString()}));
 try {
  const res=await metadata.GET();assert.equal(res.headers.get('set-cookie'),null);assert.match(res.headers.get('vercel-cdn-cache-control'),/s-maxage=/);assert.equal((await res.json()).image,undefined);
  assert.equal((await image.GET(new Request('https://printer.test/api/featured/image?edition=bad'))).status,400);
  const photo=await image.GET(new Request('https://printer.test/api/featured/image?edition=1'));
  assert.equal(photo.status,307);assert.equal(photo.headers.get('location'),'/api/images/11111111-1111-4111-8111-111111111111');
  assert.equal(photo.headers.get('cache-control'),'no-store');assert.equal(await photo.text(),'');
  globalThis.fetch=async()=>new Response('null');
  assert.equal((await image.GET(new Request('https://printer.test/api/featured/image?edition=2'))).status,404);
 } finally {globalThis.fetch=oldFetch;if(url===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=url;if(key===undefined)delete process.env.SUPABASE_SERVICE_ROLE_KEY;else process.env.SUPABASE_SERVICE_ROLE_KEY=key;}
});

test('bounded request parser rejects oversized streams and limiter resets after its window',async()=>{
 assert.deepEqual(await boundedJson(new Request('https://test',{method:'POST',body:'{"value":1}'}),50),{value:1});
 await assert.rejects(boundedJson(new Request('https://test',{method:'POST',body:'x'.repeat(100)}),10),/too large/);
 assert.equal(allowRequest('unit',2,100),true);assert.equal(allowRequest('unit',2,100),true);assert.equal(allowRequest('unit',2,100),false);assert.equal(allowRequest('unit',2,60101),true);
});
