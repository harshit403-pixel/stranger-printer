import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api } from '../lib/exchange-client.mjs';
import { exchangeMoment } from '../lib/db.mjs';

const publicId='11111111-1111-4111-8111-111111111111';
const imageUrl='/api/images/'+publicId;
const key='a'.repeat(32);
const namespace=process.env.NEXT_PUBLIC_EXCHANGE_NAMESPACE||'fresh-v2';
const slot='printer.assignment.v3.'+namespace+'.moment';
const metadata={phase:'done',cache_key:key,public_image_id:publicId,image_url:imageUrl};

test('URL cache restores through authoritative metadata, rejects stale bytes and handles disabled storage',async()=>{
 const oldFetch=globalThis.fetch,oldStorage=globalThis.sessionStorage;
 const entries=new Map([['printer.assignment.v2.'+namespace+'.moment',JSON.stringify({key,image:'data:image/jpeg;base64,YQ=='})]]);
 globalThis.sessionStorage={getItem:k=>entries.get(k),setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)};
 let requests=0;
 try {
  globalThis.fetch=async(url,options)=>{
   requests++;assert.equal(url,'/api/exchange?pool=moment');assert.equal(options.cache,'no-store');
   assert.equal(options.headers['x-printer-cache-key'],requests===1?undefined:key);
   if(options.method==='POST')assert.deepEqual(JSON.parse(options.body),{action:'complete'});
   return {ok:true,json:async()=>({...metadata,image:'data:image/jpeg;base64,NEVER_RESTORE'})};
  };
  assert.equal((await api()).image_url,imageUrl);
  assert.equal(entries.has('printer.assignment.v2.'+namespace+'.moment'),false);
  assert.equal((await api('complete')).image,undefined);
  assert.equal(requests,2);assert.equal(entries.get(slot).includes('base64'),false);
  // A cached URL cannot override moderation/missing assignment in the server response.
  globalThis.fetch=async()=>({ok:true,json:async()=>({phase:'done',cache_key:key,public_image_id:null,image_url:null})});
  assert.equal((await api()).image_url,null);assert.equal(entries.has(slot),false);
  entries.set(slot,'{malformed');
  globalThis.fetch=async(_,options)=>{assert.equal(options.headers['x-printer-cache-key'],undefined);return {ok:true,json:async()=>({...metadata})};};
  assert.equal((await api()).image_url,imageUrl);
  globalThis.sessionStorage={getItem(){throw Error('disabled');},removeItem(){throw Error('disabled');},setItem(){throw Error('disabled');}};
  assert.equal((await api()).image_url,imageUrl);
  globalThis.fetch=async()=>({ok:true,json:async()=>({...metadata,image_url:'https://other.invalid/private'})});
  assert.equal((await api()).image_url,null);
 }finally{globalThis.fetch=oldFetch;globalThis.sessionStorage=oldStorage;}
});

test('exchange RPC arguments preserve session and capture semantics',async()=>{
 const oldFetch=globalThis.fetch,url=process.env.SUPABASE_URL,secret=process.env.SUPABASE_SERVICE_ROLE_KEY;
 process.env.SUPABASE_URL='https://example.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='test-only';
 try {
  globalThis.fetch=async(path,options)=>{
   assert.equal(path,'https://example.invalid/rest/v1/rpc/exchange_moment');
   assert.deepEqual(JSON.parse(options.body),{p_id:'a'.repeat(64),p_action:'get',p_image:null,p_duration:null,p_cached_key:null});
   return new Response(JSON.stringify({phase:'print'}));
  };
  assert.equal((await exchangeMoment('a'.repeat(64),'get')).phase,'print');
 }finally{globalThis.fetch=oldFetch;if(url===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=url;if(secret===undefined)delete process.env.SUPABASE_SERVICE_ROLE_KEY;else process.env.SUPABASE_SERVICE_ROLE_KEY=secret;}
});
