import test from "node:test";
import assert from "node:assert/strict";
import {IDBFactory} from "fake-indexeddb";
import {openEncryptedLabStore} from "../src/foundation/local/encrypted-ledger-store.mjs";
const password="synthetic-device-only-passphrase";
const state=(generation=0,profile="daniel")=>({profile,scope:"lab",format:1,revision:1,generation,confirmed:"fixture-confirmed",pending:{raw:"fixture-unsent",inFlight:true},queued:{raw:"fixture-newest"}});
async function setup(t){
 const indexedDB=new IDBFactory(),stores=[];
 const open=async(extra={})=>{const s=await openEncryptedLabStore({profile:"daniel",scope:"lab",password,indexedDB,mode:"unlock",...extra});stores.push(s);return s};
 t.after(()=>stores.forEach(s=>s.close()));
 return {indexedDB,open,c:await open({mode:"create",initialState:state()})};
}
async function stored(indexedDB,modify){
 const db=await new Promise((res,rej)=>{const r=indexedDB.open("olo-foundation-encrypted-cache-v1-daniel",1);r.onsuccess=()=>res(r.result);r.onerror=rej});
 try{return await new Promise((res,rej)=>{
  const tx=db.transaction("vault",modify?"readwrite":"readonly"),s=tx.objectStore("vault"),r=s.get("state");let raw;
  r.onsuccess=()=>{raw=r.result;if(modify)s.put(modify(raw),"state")};
  tx.oncomplete=()=>res(raw);tx.onabort=()=>rej(tx.error||Error("aborted"));
 })}finally{db.close()}
}
test("F5.3.2: durable encrypted confirmed, in-flight and queued state survives close and reopen",async t=>{
 const {c,open,indexedDB}=await setup(t);
 const next={...state(1),queued:{raw:"fixture-after-reload"}};
 assert.deepEqual(await c.compareAndSwap({expectedGeneration:0,state:next}),{generation:1});
 const raw=await stored(indexedDB);assert(!raw.includes("fixture-"));assert.equal(JSON.parse(raw).generation,1);
 c.close();await assert.rejects(c.load(),/closed/);
 const d=await open();assert.deepEqual(await d.load(),next);
});
test("F5.3.2: exactly one competing tab can commit a generation",async t=>{
 const {c,open}=await setup(t),d=await open();
 const a={...state(1),queued:{raw:"fixture-a"}},b={...state(1),queued:{raw:"fixture-b"}};
 const results=await Promise.allSettled([c.compareAndSwap({expectedGeneration:0,state:a}),d.compareAndSwap({expectedGeneration:0,state:b})]);
 assert.equal(results.filter(x=>x.status==="fulfilled").length,1);
 assert.equal(results.filter(x=>x.status==="rejected").length,1);
 const winner=results[0].status==="fulfilled"?a:b;
 assert.deepEqual(await c.load(),winner);assert.deepEqual(await d.load(),winner);
 await assert.rejects(d.compareAndSwap({expectedGeneration:0,state:b}),/changed/);
});
test("F5.3.2: wrong password, duplicate create and profile isolation do not overwrite data",async t=>{
 const {c,open,indexedDB}=await setup(t),before=await stored(indexedDB);
 await assert.rejects(open({password:"wrong-synthetic-passphrase"}),/authentication/);
 await assert.rejects(open({mode:"create",initialState:state()}),/already exists/);
 await assert.rejects(open({profile:"glory"}),/missing/);
 await assert.rejects(open({scope:"production"}),/identity/);
 const glory=await open({profile:"glory",mode:"create",initialState:state(0,"glory")});
 assert.equal((await glory.load()).profile,"glory");assert.equal(await stored(indexedDB),before);
 assert.deepEqual(await c.load(),state());
});
test("F5.3.2: tampered ciphertext cannot be loaded or overwritten",async t=>{
 const {c,open,indexedDB}=await setup(t);
 await stored(indexedDB,raw=>{const e=JSON.parse(raw);e.ciphertext=(e.ciphertext[0]==="A"?"B":"A")+e.ciphertext.slice(1);return JSON.stringify(e)});
 const damaged=await stored(indexedDB);
 await assert.rejects(c.load(),/authentication/);
 await assert.rejects(c.compareAndSwap({expectedGeneration:0,state:state(1)}),/authentication/);
 await assert.rejects(open(),/authentication/);assert.equal(await stored(indexedDB),damaged);
});
test("F5.3.2: invalid next generation, wrong identity and missing state fail without reset",async t=>{
 const {c,open,indexedDB}=await setup(t);
 const before=await stored(indexedDB);
 await assert.rejects(c.compareAndSwap({expectedGeneration:0,state:state(2)}),/generation/);
 await assert.rejects(c.compareAndSwap({expectedGeneration:0,state:state(1,"glory")}),/identity/);
 assert.equal(await stored(indexedDB),before);
 const fresh=new IDBFactory();await assert.rejects(open({indexedDB:fresh}),/missing/);
 await assert.rejects(open({indexedDB:fresh,mode:"unlock",initialState:state()}),/initialize/);
});
