import sharp from 'sharp';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {supabase} from '../lib/db.mjs';
const files=process.argv.slice(2);if(!files.length)throw new Error('Supply image paths');
for(const path of files){const data=await sharp(await readFile(path),{limitInputPixels:40000000}).rotate().resize({width:320,height:640,fit:'inside',withoutEnlargement:true}).flatten({background:'#fff'}).jpeg({quality:82}).toBuffer();const m=await sharp(data).metadata();const id='seed:'+randomUUID();await supabase('photos',{id,by:id,image:'data:image/jpeg;base64,'+data.toString('base64'),duration_ms:Math.ceil((Math.min(1200,Math.max(1,Math.round(192*m.height/m.width)))+70)/90*1000)});console.log('Seeded',path);}
