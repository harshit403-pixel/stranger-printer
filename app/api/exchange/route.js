import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';

import { exchangeMoment, allowRequest, boundedJson } from '../../../lib/db.mjs';
import { imageUrl } from '../../../lib/image-reference.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const COOKIE='pp_visitor_'+Buffer.from(process.env.NEXT_PUBLIC_EXCHANGE_NAMESPACE || 'fresh-v2').toString('hex');
const reply=(data,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'no-store'}});
function visitor(req){const id=req.cookies.get(COOKIE)?.value;return /^[a-f0-9]{64}$/.test(id||'')?id:null;}
// Every client uses the deadline-enforcing RPC, including stale tabs.
function cacheOptions(req) {
  const key = req.headers.get('x-printer-cache-key');
  return { cachedKey: /^[a-f0-9]{32}$/.test(key || '') ? key : null };
}
function pool(req) { return new URL(req.url).searchParams.get('pool') || 'picture'; }
function responseData(result) {
 // Allowlist prevents an old RPC, future schema change or private ID from leaking
 // bytes/credentials into personalized JSON. Image aliases contain only a URL.
 const data = {};
 for (const key of ['phase','moments_enabled','uploaded','can_upload','photo_type','captured_at','server_now','cache_key','status','error']) {
  if (Object.hasOwn(result, key)) data[key] = result[key];
 }
 const url = imageUrl(result.public_image_id);
 return { ...data, public_image_id: url ? result.public_image_id : null, image_url: url, image: url, image_unchanged: false };
}
export async function GET(req){
 const kind=pool(req);if(!['picture','moment'].includes(kind))return reply({error:'Unknown exchange.'},400);if(kind==='picture')return reply({error:'Gallery exchanges have ended. Reload to print a camera moment.'},410);
 try{let id=visitor(req);if(id && !allowRequest('read:'+id,120))return reply({error:'Please slow down.'},429);const fresh=!id;if(fresh)id=randomBytes(32).toString('hex');
 const result=await exchangeMoment(id,'get',null,null,cacheOptions(req));
 const res=reply(responseData(result,kind),result.status||200);if(fresh)res.cookies.set(COOKIE,id,{httpOnly:true,sameSite:'strict',secure:process.env.NODE_ENV==='production',path:'/',maxAge:60*60*24*365});return res;
 }catch(e){console.error(e);return reply({error:'Exchange unavailable. Try again.'},503)}
}
export async function POST(req){
 const kind=pool(req);if(!['picture','moment'].includes(kind))return reply({error:'Unknown exchange.'},400);
 const id=visitor(req);if(id && !allowRequest('exchange:'+id))return reply({error:'Please slow down.'},429);if(!id)return reply({error:'Reload to start your session.'},401);
 const origin=req.headers.get('origin');if(origin && origin!==new URL(req.url).origin)return reply({error:'Invalid origin.'},403);
 let body;
 try{body=await boundedJson(req,351000);}catch{return reply({error:'Invalid request.'},400)}
 const action=body?.action;
 if(!['print','complete','upload'].includes(action))return reply({error:'Unknown action.'},400);
 // Stale gallery tabs must not create new gallery uploads or a second print.
 if(kind==='picture' && action!=='complete')return reply({error:'Gallery exchanges have ended. Reload to capture or print a camera moment.'},410);
 let image=null,duration=null;
 if(action==='upload'){
  if(typeof body.image!=='string'||body.image.length>350000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(body.image))return reply({error:'Invalid picture.'},400);
  try{
   const data=await sharp(Buffer.from(body.image.split(',')[1],'base64'),{limitInputPixels:1000000}).rotate().resize({width:320,height:640,fit:'inside',withoutEnlargement:true}).flatten({background:'#fff'}).jpeg({quality:82}).toBuffer();
   const metadata=await sharp(data).metadata();
   image='data:image/jpeg;base64,'+data.toString('base64');
   duration=Math.ceil((Math.min(1200,Math.max(1,Math.round(192*metadata.height/metadata.width)))+70)/90*1000);
  }catch{return reply({error:'Unreadable picture.'},400)}
 }
 // The RPC checks the setting inside its transaction, including stale browser tabs.
 try{const result=await exchangeMoment(id,action,image,duration,cacheOptions(req));return reply(responseData(result,kind),result.status||200);
 }catch(e){console.error(e);return reply({error:'Exchange unavailable. Try again.'},503)}
}
