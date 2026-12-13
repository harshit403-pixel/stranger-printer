import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api } from '../lib/exchange-client.mjs';
import { exchange } from '../lib/db.mjs';

test('session cache restoration, key validation, unavailable storage and expiration', async () => {
 const originalFetch = globalThis.fetch;
 const originalStorage = globalThis.sessionStorage;
 const entries = new Map();
 const key = 'a'.repeat(32), image = 'data:image/jpeg;base64,YQ==';
 const slot = 'printer.assignment.v2.' + (process.env.NEXT_PUBLIC_EXCHANGE_NAMESPACE || 'fresh-v2');
 globalThis.sessionStorage = { getItem: k => entries.get(k), setItem: (k,v) => entries.set(k,v), removeItem: k => entries.delete(k) };
 const respond = data => ({ ok:true, json:async()=>data });
 try {
  entries.set('printer.assignment.v1',JSON.stringify({key,image}));
  globalThis.fetch = async (_,options) => {
   assert.equal(options.headers['x-printer-cache-key'],undefined);
   return respond({phase:'printing',cache_key:key,image});
  };
  await api();
  assert.ok(entries.has(slot));
  globalThis.fetch = async (_,options) => {
   assert.equal(options.headers['x-printer-cache-key'],key);
   return respond({phase:'done',cache_key:key,image_unchanged:true,image:null});
  };
  assert.equal((await api()).image,image);
  assert.equal((await api('complete')).image,image);
  let calls=0;
  globalThis.fetch = async (_,options) => {
   if (++calls===1) return respond({phase:'done',cache_key:'b'.repeat(32),image_unchanged:true});
   assert.equal(options.headers['x-printer-cache-key'],undefined);
   return respond({phase:'done',cache_key:'b'.repeat(32),image});
  };
  assert.equal((await api()).image,image);
  assert.equal(calls,2);
  globalThis.fetch = async () => ({ok:false,json:async()=>({status:403,phase:'print',uploads_enabled:false,error:'Leaving pictures is paused for now.'})});
  await assert.rejects(api('upload',image),e=>e.data.phase==='print' && !e.data.uploads_enabled);
  globalThis.fetch = async () => respond({phase:'print',uploads_enabled:false});
  await api();
  assert.equal(entries.has(slot),false);
  globalThis.sessionStorage = {getItem(){throw Error('disabled');},setItem(){throw Error('disabled');}};
  globalThis.fetch = async () => respond({phase:'done',cache_key:key,image});
  assert.equal((await api()).image,image);
 } finally { globalThis.fetch=originalFetch; globalThis.sessionStorage=originalStorage; }
});

test('all callers use exchange_v2 with all five arguments', async () => {
 const originalFetch=globalThis.fetch;
 const url=process.env.SUPABASE_URL, secret=process.env.SUPABASE_SERVICE_ROLE_KEY;
 process.env.SUPABASE_URL='https://example.invalid';
 process.env.SUPABASE_SERVICE_ROLE_KEY='test-only';
 try {
  globalThis.fetch=async (path,options)=>{
   assert.equal(path,'https://example.invalid/rest/v1/rpc/exchange_v2');
   assert.deepEqual(JSON.parse(options.body),{p_id:'a'.repeat(64),p_action:'get',p_image:null,p_duration:null,p_cached_key:null});
   return new Response(JSON.stringify({phase:'print',uploads_enabled:false}));
  };
  assert.equal((await exchange('a'.repeat(64),'get')).phase,'print');
 } finally {
  globalThis.fetch=originalFetch;
  if(url===undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL=url;
  if(secret===undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY=secret;
 }
});
