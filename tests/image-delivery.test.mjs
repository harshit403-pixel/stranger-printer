import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deliverImage, matchesEtag, IMAGE_CDN_SECONDS } from '../lib/image-delivery.mjs';
import { imageUrl, validImageUrl } from '../lib/image-reference.mjs';
const publicId='11111111-1111-4111-8111-111111111111';
const path='https://printer.test/api/images/'+publicId;
const etag='"moment-'+publicId+'"';

test('shared delivery is binary, cookie-independent and cacheable with bounded moderation TTL',async()=>{
 const oldFetch=globalThis.fetch,url=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 process.env.SUPABASE_URL='https://example.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='test-only';
 const calls=[];
 globalThis.fetch=async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify({image:'data:image/jpeg;base64,/9j/2Q=='}));};
 try {
  for(const cookie of ['', 'pp_visitor_secret='+ 'a'.repeat(64)]){
   const res=await deliverImage(new Request(path,{headers:{cookie}}),publicId);
   assert.equal(res.status,200);assert.equal(res.headers.get('content-type'),'image/jpeg');
   assert.deepEqual([...new Uint8Array(await res.arrayBuffer())],[255,216,255,217]);
   assert.equal(res.headers.get('etag'),etag);assert.equal(res.headers.get('set-cookie'),null);assert.equal(res.headers.get('vary'),null);
   assert.equal(res.headers.get('cache-control'),'public, max-age=0, must-revalidate');
   assert.equal(res.headers.get('vercel-cdn-cache-control'),`public, s-maxage=${IMAGE_CDN_SECONDS}, must-revalidate`);
   assert.equal(res.headers.get('cdn-cache-control'),'no-store');
   assert.equal(res.headers.get('vercel-cache-tag'),'moment-images,moment-image-'+publicId);
   assert.equal(res.headers.get('content-length'),'4');
  }
  for(const {url,options} of calls){assert.match(url,/rpc\/deliver_moment_image$/);assert.deepEqual(JSON.parse(options.body),{p_public_id:publicId,p_cached:false});assert.equal(options.cache,'no-store');}
  assert.equal(validImageUrl('/api/images/'+publicId),true);assert.equal(imageUrl('a'.repeat(64)),null);
  assert.equal(validImageUrl('/api/images/'+publicId+'?visitor=secret'),false);
  assert.equal(validImageUrl('https://printer.test/api/images/'+publicId),false);
 }finally{globalThis.fetch=oldFetch;if(url===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=url;if(key===undefined)delete process.env.SUPABASE_SERVICE_ROLE_KEY;else process.env.SUPABASE_SERVICE_ROLE_KEY=key;}
});

test('matching conditional requests and HEAD use metadata-only RPC, but exclusions still return uncached 404',async()=>{
 const oldFetch=globalThis.fetch,url=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 process.env.SUPABASE_URL='https://example.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='test-only';
 let calls=0;
 globalThis.fetch=async(_,options)=>{calls++;assert.equal(JSON.parse(options.body).p_cached,true);return new Response('{"available":true}');};
 try {
  for(const match of [etag,'W/'+etag,'"other", W/'+etag,'*']){
   const res=await deliverImage(new Request(path,{headers:{'if-none-match':match}}),publicId);
   assert.equal(res.status,304);assert.equal(await res.text(),'');assert.equal(res.headers.get('etag'),etag);
  }
  const head=await deliverImage(new Request(path,{method:'HEAD'}),publicId);assert.equal(head.status,200);assert.equal(await head.text(),'');
  assert.equal((await deliverImage(new Request(path,{method:'POST'}),publicId)).status,405);
  assert.equal(calls,5);
  globalThis.fetch=async()=>new Response('null');
  const excluded=await deliverImage(new Request(path,{headers:{'if-none-match':etag}}),publicId);
  assert.equal(excluded.status,404);assert.equal(excluded.headers.get('cache-control'),'no-store');
  assert.equal(matchesEtag('"wrong"',etag),false);
 }finally{globalThis.fetch=oldFetch;if(url===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=url;if(key===undefined)delete process.env.SUPABASE_SERVICE_ROLE_KEY;else process.env.SUPABASE_SERVICE_ROLE_KEY=key;}
});

test('malformed IDs and noncanonical URLs never query Supabase; errors and malformed payloads are not cached',async()=>{
 const oldFetch=globalThis.fetch,url=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 process.env.SUPABASE_URL='https://example.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='test-only';
 globalThis.fetch=async()=>{throw Error('unexpected query');};
 try {
  assert.equal((await deliverImage(new Request(path),'a'.repeat(64))).status,404);
  assert.equal((await deliverImage(new Request(path+'?visitor=secret'),publicId)).status,400);
  const error=await deliverImage(new Request(path),publicId);assert.equal(error.status,503);assert.equal(error.headers.get('cache-control'),'no-store');
  globalThis.fetch=async()=>new Response('{"image":"not-a-jpeg"}');
  const corrupt=await deliverImage(new Request(path),publicId);assert.equal(corrupt.status,502);assert.equal(corrupt.headers.get('cache-control'),'no-store');
 }finally{globalThis.fetch=oldFetch;if(url===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=url;if(key===undefined)delete process.env.SUPABASE_SERVICE_ROLE_KEY;else process.env.SUPABASE_SERVICE_ROLE_KEY=key;}
});

test('simultaneous misses share one RPC within an instance without retaining bytes after it completes',async()=>{
 const oldFetch=globalThis.fetch,url=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 process.env.SUPABASE_URL='https://example.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='test-only';
 let calls=0,release;const gate=new Promise(resolve=>{release=resolve;});
 globalThis.fetch=async()=>{calls++;await gate;return new Response('{"image":"data:image/jpeg;base64,/9j/2Q=="}');};
 try {
  const responses=Array.from({length:12},()=>deliverImage(new Request(path),publicId));
  assert.equal(calls,1);release();
  assert.ok((await Promise.all(responses)).every(res=>res.status===200));
  await deliverImage(new Request(path),publicId);assert.equal(calls,2);
 }finally{globalThis.fetch=oldFetch;if(url===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=url;if(key===undefined)delete process.env.SUPABASE_SERVICE_ROLE_KEY;else process.env.SUPABASE_SERVICE_ROLE_KEY=key;}
});
