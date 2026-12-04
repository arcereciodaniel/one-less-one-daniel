"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {webcrypto}=require("node:crypto");
const B=require("../src/foundation/backup-codec.js");
const password="synthetic test phrase only";
const raw=JSON.stringify({version:6.2,periods:[{key:"2026-12-Q1",date:"2026-11-28",categoryBudgets:{food:80000}}],movements:[{id:"m1",date:"2026-12-01",type:"Gasto",amount:24.99,currency:"USD",fxBuy:490,fxSell:510,fxDate:"2026-12-01",description:"private sample"}],debts:[],futureExtension:{opaque:[1,"保留"]}},null,2);
const opts={password,profile:"daniel",scope:"production",crypto:webcrypto};
const make=(more={})=>B.seal({...opts,raw,createdAt:"2026-12-03T12:00:00.000Z",...more});
test("lossless encrypted backup survives export/import without normalizing historical data",async()=>{
 const e=await make(),serialized=JSON.stringify(e);
 assert(!serialized.includes("private sample"));assert(!serialized.includes("categoryBudgets"));assert(!serialized.includes(password));
 const opened=await B.open({...opts,envelope:JSON.parse(serialized)});
 assert.equal(opened.raw,raw);assert.equal(opened.schema,6.2);assert.deepEqual(opened.counts,{periods:1,movements:1,debts:0});
 assert.deepEqual(JSON.parse(opened.raw).futureExtension,JSON.parse(raw).futureExtension);
});
test("random salt and IV for every backup; incorrect password fails closed",async()=>{
 const a=await make(),b=await make();assert.notEqual(a.kdf.salt,b.kdf.salt);assert.notEqual(a.cipher.iv,b.cipher.iv);assert.notEqual(a.ciphertext,b.ciphertext);
 await assert.rejects(B.open({...opts,envelope:a,password:"incorrect test password"}),/Wrong passphrase or damaged/);
});
test("profile and environment are isolated even when encrypted metadata is relabeled",async()=>{
 const e=await make();
 await assert.rejects(B.open({...opts,envelope:e,profile:"glory"}),/another profile/);
 await assert.rejects(B.open({...opts,envelope:e,scope:"lab"}),/another profile/);
 await assert.rejects(B.open({...opts,envelope:{...e,profile:"glory"},profile:"glory"}),/damaged/);
 await assert.rejects(B.open({...opts,envelope:{...e,scope:"lab"},scope:"lab"}),/damaged/);
});
test("ciphertext and retention kind cannot be tampered with",async()=>{
 const e=await make(),bytes=Buffer.from(e.ciphertext,"base64");bytes[0]^=1;
 await assert.rejects(B.open({...opts,envelope:{...e,ciphertext:bytes.toString("base64")}}),/damaged/);
 await assert.rejects(B.open({...opts,envelope:{...e,kind:"pre-update"}}),/damaged/);
});
test("reject unknown format, hostile KDF, oversized or invalid input",async()=>{
 const e=await make();
 await assert.rejects(B.open({...opts,envelope:{...e,version:2}}),/Unsupported backup/);
 await assert.rejects(B.open({...opts,envelope:{...e,kdf:{...e.kdf,iterations:999999999}}}),/Unsupported key derivation/);
 await assert.rejects(B.open({...opts,envelope:{...e,ciphertext:"@@=="}}),/encoding/);
 await assert.rejects(make({raw:"{}"}),/schema/);
 await assert.rejects(make({raw:" ".repeat(B.MAX_BYTES+1)}),/size/);
 await assert.rejects(make({password:"short"}),/passphrase/);
 await assert.rejects(make({profile:"other"}),/identity/);
 await assert.rejects(make({createdAt:"2026-02-30T12:00:00.000Z"}),/timestamp/);
});
test("property order of serialized metadata is not a compatibility dependency",async()=>{
 const e=await make();
 const reordered={...e,kdf:{salt:e.kdf.salt,iterations:e.kdf.iterations,hash:e.kdf.hash,name:e.kdf.name},cipher:{tagLength:128,iv:e.cipher.iv,name:"AES-GCM"}};
 assert.equal((await B.open({...opts,envelope:reordered})).raw,raw);
});
