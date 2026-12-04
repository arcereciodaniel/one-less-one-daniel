import {test} from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {createDriveBackupStore} from "../src/foundation/backup/drive-store.mjs";
const require=createRequire(import.meta.url),S=require("../src/foundation/backup-storage.js");
const opts={profile:"daniel",scope:"production",folderId:"synthetic_folder",expectedPermissionId:"synthetic_account",token:async()=>"synthetic-access"};
const password="synthetic backup password",raw=JSON.stringify({version:6.2,periods:[],movements:[{id:"synthetic",amount:123,description:"private sample"}],debts:[]});
async function setup(extra={}){
 const files=[],calls=[];let account=opts.expectedPermissionId,shared=false,quota=1000000000,usage=0,incomplete=false,corrupt=false,drop=false;
 const fetcher=async(url,init)=>{
  calls.push({url,method:init.method,body:init.body});assert.equal(init.redirect,"error");assert.equal(init.headers.Authorization,"Bearer synthetic-access");
  const u=new URL(url);assert.equal(u.origin,"https://www.googleapis.com");
  if(u.pathname==="/drive/v3/about")return Response.json({user:{permissionId:account},storageQuota:{limit:String(quota),usage:String(usage)}});
  if(u.pathname==="/drive/v3/files/"+opts.folderId)return Response.json({id:opts.folderId,mimeType:"application/vnd.google-apps.folder",ownedByMe:true,shared,trashed:false});
  if(u.pathname==="/drive/v3/files"){
   const m=/ and name = '([^']+)'/.exec(u.searchParams.get("q"));return Response.json({incompleteSearch:incomplete,files:files.filter(f=>!m||f.name===m[1]).map(({text,...f})=>f)});
  }
  if(u.pathname==="/upload/drive/v3/files"){
   const chunks=init.body.split("\r\n\r\n");const meta=JSON.parse(chunks[1].split("\r\n--")[0]),text=chunks[2].split("\r\n--")[0];
   const f={...meta,id:"file_"+(files.length+1),ownedByMe:true,shared:false,trashed:false,size:String(new TextEncoder().encode(text).length),text};
   files.push(f);if(drop)throw Error("response lost");const {text:_,...result}=f;return Response.json(result);
  }
  if(u.searchParams.get("alt")==="media"){const f=files.find(f=>u.pathname.endsWith("/"+f.id));return new Response(corrupt?f.text+" ":f.text)}
  throw Error("unexpected endpoint");
 };
 const store=createDriveBackupStore({...opts,fetcher,...extra}),p=await S.prepare({raw,password,profile:opts.profile,scope:opts.scope});
 return {store,p,files,calls,account:x=>account=x,shared:x=>shared=x,capacity:(a,b)=>{quota=a;usage=b},incomplete:x=>incomplete=x,corrupt:x=>corrupt=x,drop:x=>drop=x};
}
test("Drive candidate: encrypted upload, provider read-back and original ledger recovery",async()=>{
 const x=await setup();assert.equal(await x.store.createSingleWriter(x.p.id,x.p.text),true);
 assert.equal(x.files.length,1);assert(!x.files[0].text.includes("private sample"));
 const text=await x.store.read(x.p.id);const r=await S.inspect({text,password,profile:opts.profile,scope:opts.scope,expectedId:x.p.id});
 assert.equal(r.raw,raw);assert.equal(r.receipt.independent,false);
 assert.equal(await x.store.createSingleWriter(x.p.id,x.p.text),false);assert.equal(x.files.length,1);
});
test("Drive candidate: account change or shared folder fails before upload",async()=>{
 const x=await setup();x.account("other");await assert.rejects(x.store.createSingleWriter(x.p.id,x.p.text),/account changed/);
 x.account(opts.expectedPermissionId);x.shared(true);await assert.rejects(x.store.createSingleWriter(x.p.id,x.p.text),/private/);assert.equal(x.files.length,0);
});
test("Drive candidate: insufficient quota, local budget, incomplete inventory fail closed",async()=>{
 const x=await setup();x.capacity(100,99);await assert.rejects(x.store.createSingleWriter(x.p.id,x.p.text),/capacity/);
 x.capacity(1000000000,0);x.incomplete(true);await assert.rejects(x.store.createSingleWriter(x.p.id,x.p.text),/Incomplete/);
 const y=await setup({byteBudget:1});await assert.rejects(y.store.createSingleWriter(y.p.id,y.p.text),/capacity/);
 assert.equal(x.files.length+y.files.length,0);
});
test("Drive candidate: duplicates and corrupted media not accepted",async()=>{
 const x=await setup();await x.store.createSingleWriter(x.p.id,x.p.text);
 x.corrupt(true);await assert.rejects(x.store.read(x.p.id),/integrity/);x.corrupt(false);
 x.files.push({...x.files[0],id:"duplicate"});await assert.rejects(x.store.read(x.p.id),/Duplicate/);
 await assert.rejects(x.store.createSingleWriter(x.p.id,x.p.text),/Duplicate/);
});
test("Drive candidate: interrupted response reconciles same object without creating another",async()=>{
 const x=await setup();x.drop(true);await assert.rejects(x.store.createSingleWriter(x.p.id,x.p.text),/response lost/);
 x.drop(false);assert.equal(await x.store.createSingleWriter(x.p.id,x.p.text),false);
 assert.equal(await x.store.read(x.p.id),x.p.text);assert.equal(x.files.length,1);
});
test("Drive candidate: wrong profile or scope and plaintext fail before upload",async()=>{
 const x=await setup();await assert.rejects(x.store.createSingleWriter(x.p.id.replace("daniel","glory"),x.p.text),/identity/);
 await assert.rejects(x.store.createSingleWriter(x.p.id,raw),/content/);
 assert.equal(x.calls.length,0);
});
