import { MongoClient } from 'mongodb';
let promise;
export async function database(){
  if(!process.env.MONGODB_URI) throw new Error('MONGODB_URI missing');
  promise ??= new MongoClient(process.env.MONGODB_URI).connect().catch(e=>{promise=undefined;throw e});
  const client=await promise;
  return {client,db:client.db(process.env.MONGODB_DB || 'pixel_printer')};
}
