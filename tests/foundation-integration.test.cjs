"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs/promises"),path=require("node:path"),os=require("node:os"),{webcrypto}=require("node:crypto");
const A=require("../src/foundation/backup-automation.js"),S=require("../src/foundation/backup-storage.js"),R=require("../src/foundation/recovery-core.js"),P=require("../src/foundation/backup-retention.js"),B=require("../src/foundation/backup-codec.js");
const {directoryStore}=require("../src/foundation/backup-directory.cjs"),{directoryJournal}=require("../src/foundation/backup-journal.cjs");
const now="2026-12-03T12:00:00.000Z";
function ledger(n){return JSON.stringify({version:6.2,settings:{fxHistory:[{date:"2026-12-01",buy:490,sell:510}]},categories:[{id:"c",name:"Comida",type:"Gasto"}],periods:[{key:"p1",date:"2026-12-01",fortnight:1,categoryBudgets:{c:80000}}],movements:[{id:"m1",date:"2026-12-01",type:"Gasto",amount:12.35,currency:"USD",fxBuy:490,fxSell:510,categoryId:"c",description:"synthetic confidential" },{id:"m2",date:"2026-12-02",type:"Ingreso",amount:n,currency:"CRC"}],debts:[{id:"d1",name:"Synthetic debt",crc:250000}],sharedCharges:[{id:"s1",amount:13000,payments:[{amount:2000}]}],projects:[{id:"p",name:"Synthetic trip",budget:1400,currency:"USD"}],projectLinks:[{id:"pl",projectId:"p",movementId:"m1"}],reserveMovements:[{id:"r",date:"2026-12-01",amount:10000}],futureField:{opaque:["保留",null,1]}},null,2)}
async function setup(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),"olo-f1-integration-"));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const jp=path.join(root,"journal"),bp=path.join(root,"backups");await fs.mkdir(jp);await fs.mkdir(bp);
 const journal=await directoryJournal(jp),store=await directoryStore(bp);
 let raw=ledger(300000);
 const opts={journal,store,readLedger:async()=>raw,password:"synthetic integration passphrase",profile:"daniel",scope:"production",now,crypto:webcrypto};
 return {jp,bp,opts,setRaw(v){raw=v},getRaw(){return raw}};
}
test("F1 integration: persistent daily backup, fresh adapters, original ledger recovery and retention without unsafe independence claim",async t=>{
 const x=await setup(t),original=x.getRaw(),a=await A.run(x.opts);
 x.setRaw(ledger(310000));
 const journal=await directoryJournal(x.jp),store=await directoryStore(x.bp);
 const b=await A.run({...x.opts,journal,store});
 assert.equal(b.receipt.id,a.receipt.id);assert.equal(b.reusedJob,true);assert.equal(b.receipt.reused,true);
 const disk=await fs.readFile(path.join(x.bp,a.receipt.id),"utf8");
 assert(!disk.includes("synthetic confidential"));assert(!disk.includes(x.opts.password));
 const opened=await R.inspectFile({...x.opts,file:new File([disk],a.receipt.id)});
 assert.equal(opened.raw,original);assert.equal(await R.plaintextExport(opened,true).text(),original);
 assert.deepEqual(opened.summary.counts,{periods:1,movements:2,debts:1});assert.equal(opened.summary.restoreAllowed,false);
 assert.equal(x.getRaw(),ledger(310000));
 const p=P.plan({entries:[a.receipt],profile:"daniel",scope:"production",now,inventoryComplete:true});
 assert.equal(p.pruningEligible,false);assert.deepEqual(p.candidates,[]);assert.equal(p.coverage.daily,0);
 assert.equal(a.receipt.independent,false);assert.equal(a.updateAllowed,false);
});
test("F1 integration: interrupted off-device write, reopen journal and retry original encrypted snapshot",async t=>{
 const x=await setup(t),original=x.getRaw();
 const broken={create:async()=>{throw Error("storage offline")},read:async()=>{throw Error("offline")}};
 await assert.rejects(A.run({...x.opts,store:broken}),/storage offline/);
 assert.deepEqual(await fs.readdir(x.bp),[]);
 const names=await fs.readdir(x.jp);assert.equal(names.length,1);
 const saved=await fs.readFile(path.join(x.jp,names[0]),"utf8");x.setRaw(ledger(999));
 const result=await A.run({...x.opts,journal:await directoryJournal(x.jp),store:await directoryStore(x.bp)});
 const disk=await fs.readFile(path.join(x.bp,result.receipt.id),"utf8");
 assert.equal(disk,saved);assert.equal((await S.inspect({...x.opts,text:disk})).raw,original);
});
test("F1 integration: pre-update snapshot cannot authorize changed ledger; new attempt retains both files",async t=>{
 const x=await setup(t),opts={...x.opts,kind:"pre-update",operationId:"attempt-1"};
 const before=await A.run(opts);x.setRaw(ledger(500000));
 await assert.rejects(A.run(opts),/Ledger changed/);
 const after=await A.run({...opts,operationId:"attempt-2"});
 assert.notEqual(before.receipt.id,after.receipt.id);assert.equal(after.updateAllowed,false);
 assert.equal((await fs.readdir(x.bp)).length,2);
 const p=P.plan({entries:[before.receipt,after.receipt],profile:"daniel",scope:"production",now,inventoryComplete:true});
 assert(p.retained.every(e=>e.reasons.includes("pre-update")));assert.deepEqual(p.candidates,[]);
});
test("F1 integration: Daniel, Glory and Lab cannot open one another's encrypted records",async t=>{
 const x=await setup(t),a=await A.run(x.opts),lab=await A.run({...x.opts,scope:"lab"}),glory=await A.run({...x.opts,profile:"glory"});
 assert.equal(new Set([a.receipt.id,lab.receipt.id,glory.receipt.id]).size,3);
 const disk=await fs.readFile(path.join(x.bp,a.receipt.id),"utf8");
 for(const other of [{profile:"glory"},{scope:"lab"}])await assert.rejects(R.inspectFile({...x.opts,...other,file:new File([disk],a.receipt.id)}));
 assert.throws(()=>P.plan({entries:[a.receipt,lab.receipt],profile:"daniel",scope:"production",now,inventoryComplete:true}),/Mixed/);
});
test("journal: concurrent publication exposes one complete immutable record; stale pending file ignored",async t=>{
 const x=await setup(t),key=A.request(x.opts).key;
 const a=await S.prepare({...x.opts,raw:x.getRaw(),kind:"automatic"}),b=await S.prepare({...x.opts,raw:ledger(999),kind:"automatic"});
 await fs.writeFile(path.join(x.jp,".pending-crashed"),"partial");
 const j1=await directoryJournal(x.jp),j2=await directoryJournal(x.jp);
 assert.equal(await j1.read(key),null);
 const results=await Promise.all([j1.create(key,a.text),j2.create(key,b.text)]);
 assert.equal(results.filter(Boolean).length,1);
 const actual=await j1.read(key);assert.equal(actual,results[0]?a.text:b.text);
 assert.equal(await j2.create(key,a.text),false);assert.equal(await j2.read(key),actual);
 assert.equal(await fs.readFile(path.join(x.jp,".pending-crashed"),"utf8"),"partial");
 await assert.rejects(j1.create("../unsafe","test"),/key/);
});
test("codec: reject non-lossless UTF-8 source before encryption; escaped lone surrogate stays exact",async()=>{
 const raw=ledger(1),invalid=raw.replace("synthetic confidential","\ud800");
 assert.doesNotThrow(()=>JSON.parse(invalid));
 await assert.rejects(B.seal({raw:invalid,password:"synthetic integration passphrase",profile:"daniel",scope:"production",crypto:webcrypto}),/losslessly/);
 const escaped=raw.replace("synthetic confidential","\\ud800"),opts={password:"synthetic integration passphrase",profile:"daniel",scope:"production",crypto:webcrypto};
 const e=await B.seal({...opts,raw:escaped});assert.equal((await B.open({...opts,envelope:e})).raw,escaped);
});
