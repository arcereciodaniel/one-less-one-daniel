import {test} from "node:test";
import assert from "node:assert/strict";
import {indexedDB} from "fake-indexeddb";
import {openLocalLedger} from "../src/foundation/local/ledger-cache.mjs";
const raw=n=>JSON.stringify({version:6.2,periods:[{key:"p"}],movements:[{id:"m",amount:n,currency:"CRC"}],debts:[],future:"保留"});
const sha=async x=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(x))),b=>b.toString(16).padStart(2,"0")).join("");
async function reset(){for(const profile of ["daniel","glory"])for(const scope of ["production","lab"])await new Promise((res,rej)=>{const r=indexedDB.deleteDatabase("olo-foundation-cache-v1-"+profile+"-"+scope);r.onsuccess=res;r.onerror=rej;r.onblocked=()=>rej(Error("test connection leaked"))})}
async function setup(t,opts={}){
 await reset();const opened=[];
 const open=async(extra={})=>{const c=await openLocalLedger({profile:"daniel",scope:"lab",indexedDB,...opts,...extra});opened.push(c);return c};
 t.after(()=>{for(const c of opened)c.close()});
 return {open,c:await open()};
}
const op="synthetic-operation-01",op2="synthetic-operation-02";
const seed=async(c,n=100,revision=1,g=0)=>c.acceptRemote({raw:raw(n),revision,sha256:await sha(raw(n)),expectedGeneration:g});
test("IndexedDB: confirmed and pending data survive reopening without normalization",async t=>{
 const {c,open}=await setup(t);await seed(c);
 const p=await c.stage({raw:raw(200),operationId:op,expectedGeneration:1});
 assert.equal(p.pending.raw,raw(200));c.close();
 const d=await open(),s=await d.load();assert.equal(s.confirmed,raw(100));assert.equal(s.pending.raw,raw(200));assert.equal(s.revision,1);
});
test("IndexedDB: all profile and environment caches are independent",async t=>{
 const {c,open}=await setup(t);await seed(c);
 for(const extra of [{profile:"glory"},{scope:"production"},{profile:"glory",scope:"production"}]){
  const d=await open(extra);assert.equal((await d.load()).confirmed,null);await seed(d,999);
 }assert.equal((await c.load()).confirmed,raw(100));
});
test("IndexedDB: pending changes block remote replacement and stale revisions",async t=>{
 const {c}=await setup(t);await seed(c);
 await assert.rejects(seed(c,999,1,1),/content mismatch/);
 await c.stage({raw:raw(200),operationId:op,expectedGeneration:1});
 await assert.rejects(seed(c,999,2,2),/Unsynced/);
 assert.equal((await c.load()).pending.raw,raw(200));
});
test("IndexedDB: cross-tab compare and swap prevents lost changes",async t=>{
 const {c,open}=await setup(t);await seed(c);const d=await open();
 const r=await Promise.allSettled([c.stage({raw:raw(200),operationId:op,expectedGeneration:1}),d.stage({raw:raw(300),operationId:op2,expectedGeneration:1})]);
 assert.equal(r.filter(x=>x.status==="fulfilled").length,1);assert.equal(r.filter(x=>x.status==="rejected").length,1);
 assert.equal((await c.load()).generation,2);
});
test("IndexedDB: claim freezes snapshot, reopen and retry, matching acknowledgement clears only that draft",async t=>{
 const {c,open}=await setup(t);await seed(c);
 await c.stage({raw:raw(200),operationId:op,expectedGeneration:1});
 await c.claim({operationId:op,expectedGeneration:2});c.close();
 const d=await open();assert.equal((await d.load()).pending.inFlight,true);
 await assert.rejects(d.stage({raw:raw(300),operationId:op2,expectedGeneration:3}),/resolved first/);
 await assert.rejects(d.acknowledge({operationId:op,revision:2,sha256:await sha(raw(999)),expectedGeneration:3}),/mismatch/);
 const retry=await d.claim({operationId:op,expectedGeneration:3});assert.equal(retry.generation,3);
 const a=await d.acknowledge({operationId:op,revision:2,sha256:await sha(raw(200)),expectedGeneration:3});
 assert.equal(a.confirmed,raw(200));assert.equal(a.pending,null);assert.equal(a.revision,2);
});
test("IndexedDB: rejects malformed bytes, stale generation, bad operation ID and bad remote digest",async t=>{
 const {c}=await setup(t);
 await assert.rejects(c.stage({raw:"{}",operationId:op,expectedGeneration:0}),/Unsupported/);
 await assert.rejects(c.stage({raw:raw(1),operationId:"bad",expectedGeneration:0}),/operation ID/);
 await assert.rejects(c.acceptRemote({raw:raw(1),revision:1,sha256:"a".repeat(64),expectedGeneration:0}),/integrity/);
 await seed(c);await assert.rejects(c.stage({raw:raw(1),operationId:op,expectedGeneration:0}),/changed/);
 assert.equal((await c.load()).pending,null);
});
test("IndexedDB: corrupt stored bytes fail verification rather than resetting cache",async t=>{
 const {c}=await setup(t);await seed(c);
 const d=await new Promise((res,rej)=>{const r=indexedDB.open("olo-foundation-cache-v1-daniel-lab",1);r.onsuccess=()=>res(r.result);r.onerror=rej});
 await new Promise((res,rej)=>{const tx=d.transaction("state","readwrite"),s=tx.objectStore("state"),r=s.get("ledger");r.onsuccess=()=>s.put({...r.result,confirmed:raw(999)},"ledger");tx.oncomplete=res;tx.onabort=rej});d.close();
 await assert.rejects(c.load(),/integrity failure/);
});
test("IndexedDB: unavailable storage and closed connection fail explicitly",async t=>{
 const {c}=await setup(t);await assert.rejects(openLocalLedger({profile:"daniel",scope:"lab",indexedDB:null}),/unavailable/);
 await assert.rejects(openLocalLedger({profile:"other",scope:"lab",indexedDB}),/identity/);
 c.close();await assert.rejects(c.load(),/closed/);
});
