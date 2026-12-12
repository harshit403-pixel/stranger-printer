import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { database } from '../../../lib/db';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const COOKIE='pp_visitor';
let presenceIndex;
const printingCount=db=>db.collection('visitors').countDocuments({'received.readyAt':{$gt:new Date()},completed:{$ne:true}});
const reply=(data,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'no-store'}});
function visitor(req){const id=req.cookies.get(COOKIE)?.value;return /^[a-f0-9]{64}$/.test(id||'')?id:null;}
function state(v){return {phase:v?.uploaded?'done':v?.completed?'upload':v?.received?'printing':'print',image:v?.received?.image||null};}
export async function GET(req){
 try{const {db}=await database();let id=visitor(req);const fresh=!id;if(fresh)id=randomBytes(32).toString('hex');
 const visitors=db.collection('visitors');
 presenceIndex ??= visitors.createIndex({'received.readyAt':1}).catch(error=>{presenceIndex=undefined;throw error;});
 await presenceIndex;
 if(req.nextUrl.searchParams.has('activity'))return reply({printing:await printingCount(db)});
 const [v,waiting,printing]=await Promise.all([visitors.findOne({_id:id}),db.collection('photos').countDocuments({claimedBy:null,by:{$ne:id}}),printingCount(db)]);
 const res=reply({...state(v),waiting,printing});if(fresh)res.cookies.set(COOKIE,id,{httpOnly:true,sameSite:'strict',secure:process.env.NODE_ENV==='production',path:'/',maxAge:60*60*24*365});return res;
 }catch(e){console.error(e);return reply({error:'Exchange unavailable. Try again.'},503)}
}
export async function POST(req){
 const id=visitor(req);if(!id)return reply({error:'Reload to start your session.'},401);
 const origin=req.headers.get('origin');if(origin && new URL(origin).host!==req.headers.get('host'))return reply({error:'Invalid origin.'},403);
 let action, image;
 try{const body=await req.json();action=body.action;if(action==='upload'){
  if(typeof body.image!=='string'||body.image.length>350000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(body.image))return reply({error:'Invalid picture.'},400);
  const input=Buffer.from(body.image.split(',')[1],'base64');const data=await sharp(input,{limitInputPixels:1000000}).rotate().resize({width:320,height:640,fit:'inside',withoutEnlargement:true}).flatten({background:'#fff'}).jpeg({quality:82}).toBuffer();image='data:image/jpeg;base64,'+data.toString('base64');
 }}catch{return reply({error:'Invalid request or unreadable picture.'},400)}
 if(!['print','complete','upload'].includes(action))return reply({error:'Unknown action.'},400);
 try{const {client,db}=await database();const visitors=db.collection('visitors'),photos=db.collection('photos');
 // A unique visitor document plus a transaction serializes competing requests.
 await visitors.updateOne({_id:id},{$setOnInsert:{createdAt:new Date()}},{upsert:true});
 const session=client.startSession();let result;
 try{await session.withTransaction(async()=>{
  const v=await visitors.findOne({_id:id},{session});
  if(action==='print'){
   if(v.received){result={...state(v)};return;}
   const sample=await photos.aggregate([{$match:{claimedBy:null,by:{$ne:id}}},{$sample:{size:1}}],{session}).next();
   if(!sample){result={error:'No pictures waiting right now. Check back soon.',status:409};return;}
   const claim=await photos.updateOne({_id:sample._id,claimedBy:null},{$set:{claimedBy:id,claimedAt:new Date()}},{session});if(!claim.modifiedCount)throw new Error('Claim conflict');
   const height=await sharp(Buffer.from(sample.image.split(',')[1],'base64')).metadata();const duration=Math.ceil((Math.min(1200,Math.max(1,Math.round(192*height.height/height.width)))+70)/90*1000);
   const received={image:sample.image,readyAt:new Date(Date.now()+duration)};
   await visitors.updateOne({_id:id},{$set:{received}},{session});result=state({...v,received});
  }else if(action==='complete'){
   if(!v.received){result={error:'Print a picture first.',status:403};return;}
   if(v.received.readyAt>new Date()){result={error:'Printing is still in progress.',status:409};return;}
   await visitors.updateOne({_id:id},{$set:{completed:true}},{session});result=state({...v,completed:true});
  }else{
   if(v.uploaded){result=state(v);return;}
   if(!v.completed){result={error:'Finish printing before uploading.',status:403};return;}
   await photos.insertOne({_id:id,by:id,image,claimedBy:null,createdAt:new Date()},{session});
   await visitors.updateOne({_id:id},{$set:{uploaded:true}},{session});result=state({...v,uploaded:true});
  }
 });}finally{await session.endSession()}
 return reply({...result,printing:await printingCount(db)},result.status||200);
 }catch(e){console.error(e);return reply({error:'Exchange unavailable. Try again.'},503)}
}
