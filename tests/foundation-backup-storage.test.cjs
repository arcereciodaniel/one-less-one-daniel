"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {webcrypto}=require("node:crypto"),fs=require("node:fs/promises"),os=require("node:os"),path=require("node:path");
const S=require("../src/foundation/backup-storage.js"),{directoryStore}=require("../src/foundation/backup-directory.cjs");
const raw=JSON.stringify({version:6.2,periods:[{key:"p"}],movements:[{id:"m",amount:100,description:"synthetic only"}],debts:[],extension:{unknown:[1,2]}});
const opts={raw,password:"synthetic storage password",profile:"daniel",scope:"production",crypto:webcrypto};
const prepare=extra=>S.prepare({...opts,createdAt:"2026-12-03T12:00:00.000Z",...extra});
async function dir(t){const d=await fs.mkdtemp(path.join(os.tmpdir(),"olo-backups-"));t.after(()=>fs.rm(d,{recursive:true,force:true}));return d}
test("filesystem: encrypted file persists, read-back verifies exact original, retry is idempotent",async t=>{
 const d=await dir(t),store=await directoryStore(d),prepared=await prepare();
 const receipt=await S.persist({...opts,store,prepared});
 assert.equal(receipt.verified,true);assert.equal(receipt.independent,false);assert.equal(receipt.reused,false);
 const disk=await fs.readFile(path.join(d,prepared.id),"utf8");assert(!disk.includes("synthetic only"));assert.equal(disk,prepared.text);
 assert.equal((await S.inspect({...opts,text:disk,expectedId:prepared.id})).raw,raw);
 assert.equal((await S.persist({...opts,store,prepared})).reused,true);
 assert.deepEqual(await fs.readdir(d),[prepared.id]);
});
test("filesystem: never replace preexisting damaged or partial object",async t=>{
 const d=await dir(t),store=await directoryStore(d),prepared=await prepare();
 await fs.writeFile(path.join(d,prepared.id),"partial");
 await assert.rejects(S.persist({...opts,store,prepared}),/differs/);
 assert.equal(await fs.readFile(path.join(d,prepared.id),"utf8"),"partial");
});
test("filesystem: path traversal and symlink reads rejected",async t=>{
 const d=await dir(t),store=await directoryStore(d),prepared=await prepare();
 await assert.rejects(store.read("../outside"),/filename/);
 await assert.rejects(store.create("../outside","x"),/filename/);
 await fs.writeFile(path.join(d,"target"),prepared.text);
 await fs.symlink(path.join(d,"target"),path.join(d,prepared.id));
 assert.equal(await store.create(prepared.id,prepared.text),false);
 await assert.rejects(store.read(prepared.id));
});
test("storage: write failure, read failure, changed content never return verified receipt",async()=>{
 const prepared=await prepare();
 for(const [store,msg] of [
  [{create:async()=>{throw Error("quota")},read:async()=>prepared.text},/quota/],
  [{create:async()=>true,read:async()=>{throw Error("offline")}},/offline/],
  [{create:async()=>true,read:async()=>prepared.text+" "},/differs/],
  [{create:async()=>undefined,read:async()=>prepared.text},/Unknown/]
 ])await assert.rejects(S.persist({...opts,store,prepared}),msg);
});
test("storage: mismatch, wrong password and forged ID blocked before write",async()=>{
 const prepared=await prepare();let writes=0;
 const store={create:async()=>{writes++;return true},read:async()=>prepared.text};
 await assert.rejects(S.persist({...opts,raw:raw+" ",store,prepared}),/original ledger/);
 await assert.rejects(S.persist({...opts,password:"incorrect storage password",store,prepared}),/damaged/);
 await assert.rejects(S.persist({...opts,store,prepared:{...prepared,id:prepared.id.replace("daniel","glory")}}),/differs/);
 assert.equal(writes,0);
});
test("browser file round trip: selected export verifies, different export or identity rejected",async()=>{
 const prepared=await prepare(),file=S.exportBlob(prepared);
 const result=await S.verifyFile({...opts,file,expectedId:prepared.id});
 assert.equal(result.raw,raw);assert.equal(result.receipt.independent,false);assert.equal(result.receipt.id,prepared.id);
 const other=await prepare({scope:"lab"});
 await assert.rejects(S.verifyFile({...opts,file:S.exportBlob(other),expectedId:prepared.id}),/differs/);
 await assert.rejects(S.verifyFile({...opts,scope:"lab",file}),/another profile/);
 await assert.rejects(S.verifyFile({...opts,file:new Blob([prepared.text+" "]),expectedId:prepared.id}),/differs/);
});
test("browser file input rejects oversized, empty and invalid UTF-8 before decryption",async()=>{
 await assert.rejects(S.verifyFile({...opts,file:{size:S.MAX_FILE_BYTES+1,arrayBuffer:async()=>{throw Error("must not read")}}}),/oversized/);
 await assert.rejects(S.verifyFile({...opts,file:new Blob([])}),/oversized/);
 await assert.rejects(S.verifyFile({...opts,file:new Blob([Uint8Array.of(255)])}));
});
test("filesystem: concurrent identical create cannot overwrite; both verify or retry safely",async t=>{
 const d=await dir(t),store=await directoryStore(d),prepared=await prepare();
 const outcomes=await Promise.allSettled([S.persist({...opts,store,prepared}),S.persist({...opts,store,prepared})]);
 assert(outcomes.some(x=>x.status==="fulfilled"&&x.value.verified));
 assert.equal((await S.persist({...opts,store,prepared})).verified,true);
 assert.deepEqual(await fs.readdir(d),[prepared.id]);
});
