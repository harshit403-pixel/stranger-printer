import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';

import { exchange } from '../../../lib/db.mjs';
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
export async function GET(req){
 try{let id=visitor(req);const fresh=!id;if(fresh)id=randomBytes(32).toString('hex');
 const res=reply(await exchange(id,'get',null,null,cacheOptions(req)));if(fresh)res.cookies.set(COOKIE,id,{httpOnly:true,sameSite:'strict',secure:process.env.NODE_ENV==='production',path:'/',maxAge:60*60*24*365});return res;
 }catch(e){console.error(e);return reply({error:'Exchange unavailable. Try again.'},503)}
}
export async function POST(req){
 const id=visitor(req);if(!id)return reply({error:'Reload to start your session.'},401);
 const origin=req.headers.get('origin');if(origin && new URL(origin).host!==req.headers.get('host'))return reply({error:'Invalid origin.'},403);
 let body;
 try{body=await req.json();}catch{return reply({error:'Invalid request.'},400)}
 const action=body?.action;
 if(!['print','complete','upload'].includes(action))return reply({error:'Unknown action.'},400);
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
 try{const result=await exchange(id,action,image,duration,cacheOptions(req));return reply(result,result.status||200);
 }catch(e){console.error(e);return reply({error:'Exchange unavailable. Try again.'},503)}
}
