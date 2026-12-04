"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),{webcrypto}=require("node:crypto");
const A=require("../src/foundation/backup-automation.js"),S=require("../src/foundation/backup-storage.js");
const ledger=n=>JSON.stringify({version:6.2,periods:[{key:"p"}],movements:[{id:"m",amount:n,description:"synthetic private"}],debts:[]});
const now="2026-12-03T12:00:00.000Z",password="synthetic automation password";
function memory(){const m=new Map();return {m,async read(k){return m.get(k)??null},async create(k,v){if(m.has(k))return false;m.set(k,v);return true}}}
function setup(){const journal=memory(),store=memory();let raw=ledger(100);return {journal,store,opts:{journal,store,readLedger:async()=>raw,password,profile:"daniel",scope:"production",now,crypto:webcrypto},change(n){raw=ledger(n)}}}
test("automation: one immutable daily snapshot, exact retry without replacing after new movements",async()=>{
 const x=setup(),a=await A.run(x.opts);x.change(200);const b=await A.run(x.opts);
 assert.equal(a.receipt.id,b.receipt.id);assert.equal(b.reusedJob,true);assert.equal(b.receipt.reused,true);
 assert.equal(x.journal.m.size,1);assert.equal(x.store.m.size,1);
 const text=[...x.store.m.values()][0];assert(!text.includes("synthetic private"));assert(!text.includes(password));
 assert.equal((await S.inspect({...x.opts,text})).raw,ledger(100));
 assert.equal(a.receipt.independent,false);assert.equal(a.updateAllowed,false);
});
test("automation: day rollover and profiles/environments produce distinct slots",async()=>{
 const x=setup(),a=await A.run(x.opts);
 for(const extra of [{now:"2026-12-04T00:00:00.000Z"},{profile:"glory"},{scope:"lab"}]){
  const b=await A.run({...x.opts,...extra});assert.notEqual(a.jobKey,b.jobKey);assert.notEqual(a.receipt.id,b.receipt.id);
 }
 assert.equal(x.journal.m.size,4);assert.equal(x.store.m.size,4);
});
test("automation: interrupted storage write retries original encrypted journal, not a new snapshot",async()=>{
 const x=setup(),original=x.store.create;let fail=true;
 x.store.create=async(...args)=>{if(fail)throw Error("offline");return original.apply(x.store,args)};
 await assert.rejects(A.run(x.opts),/offline/);assert.equal(x.journal.m.size,1);assert.equal(x.store.m.size,0);
 const saved=[...x.journal.m.values()][0];x.change(300);fail=false;
 const b=await A.run(x.opts);assert.equal(b.receipt.verified,true);assert.equal([...x.store.m.values()][0],saved);
});
test("automation: existing verified copy rechecked; corrupted object never replaced",async()=>{
 const x=setup(),a=await A.run(x.opts);x.store.m.set(a.receipt.id,"partial");
 await assert.rejects(A.run(x.opts),/differs/);assert.equal(x.store.m.get(a.receipt.id),"partial");
});
test("automation: journal corruption, wrong password, incorrect scope or day fail closed",async()=>{
 const x=setup(),a=await A.run(x.opts),text=x.journal.m.get(a.jobKey);
 await assert.rejects(A.run({...x.opts,password:"wrong automation password"}));
 const lab=A.request({...x.opts,scope:"lab"});x.journal.m.set(lab.key,text);
 await assert.rejects(A.run({...x.opts,scope:"lab"}),/another profile/);
 const tomorrow={...x.opts,now:"2026-12-04T00:00:00.000Z"};x.journal.m.set(A.request(tomorrow).key,text);
 await assert.rejects(A.run(tomorrow),/another day/);
 x.journal.m.set(a.jobKey,"broken");await assert.rejects(A.run(x.opts));assert.equal(x.store.m.size,1);
});
test("automation: update attempt requires current snapshot; new operation ID after change",async()=>{
 const x=setup(),opts={...x.opts,kind:"pre-update",operationId:"release-1-attempt-1"};
 const a=await A.run(opts);assert.equal(a.receipt.kind,"pre-update");assert.equal(a.updateAllowed,false);
 x.change(500);await assert.rejects(A.run(opts),/Ledger changed/);
 const b=await A.run({...opts,operationId:"release-1-attempt-2"});assert.notEqual(a.receipt.id,b.receipt.id);
 assert.equal(x.store.m.size,2);
});
test("automation: concurrent callers share one atomically selected encrypted job",async()=>{
 const x=setup(),[a,b]=await Promise.all([A.run(x.opts),A.run(x.opts)]);
 assert.equal(a.receipt.id,b.receipt.id);assert.equal(x.journal.m.size,1);assert.equal(x.store.m.size,1);
 assert.equal([a,b].filter(v=>!v.reusedJob).length,1);
});
test("automation: rejects invalid request and unavailable journal before writing backup",async()=>{
 const x=setup();
 for(const extra of [{kind:"manual"},{kind:"pre-update",operationId:"../unsafe"},{now:"2026-02-30T00:00:00.000Z"},{journal:x.store},{journal:{read:async()=>null,create:async()=>{throw Error("quota")}}}])
  await assert.rejects(A.run({...x.opts,...extra}));
 assert.equal(x.store.m.size,0);
});
test("automation: changes during pre-update backup fail gate without deleting saved copy",async()=>{
 const x=setup(),original=x.store.create;
 x.store.create=async(...args)=>{const v=await original.apply(x.store,args);x.change(999);return v};
 await assert.rejects(A.run({...x.opts,kind:"pre-update",operationId:"attempt-1"}),/changed during backup/);
 assert.equal(x.store.m.size,1);
});
