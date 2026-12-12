import {MongoClient} from 'mongodb';
import sharp from 'sharp';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
const files=process.argv.slice(2);if(!files.length){console.error('Usage: npm run seed -- photo.jpg [another.png]');process.exit(1);}
const client=await new MongoClient(process.env.MONGODB_URI).connect();try{const photos=client.db(process.env.MONGODB_DB||'pixel_printer').collection('photos');await photos.createIndex({claimedBy:1,by:1});for(const path of files){const data=await sharp(await readFile(path),{limitInputPixels:40000000}).rotate().resize({width:320,height:640,fit:'inside',withoutEnlargement:true}).flatten({background:'#fff'}).jpeg({quality:82}).toBuffer();const id='seed:'+randomUUID();await photos.insertOne({_id:id,by:id,image:'data:image/jpeg;base64,'+data.toString('base64'),claimedBy:null,createdAt:new Date()});console.log('Seeded',path);}}finally{await client.close();}
