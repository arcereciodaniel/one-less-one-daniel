import {test} from "node:test";
import assert from "node:assert/strict";
import {IDBFactory} from "fake-indexeddb";
import {openLocalLedger} from "../src/foundation/local/ledger-cache.mjs";
import {createTransport,syncOnce} from "../src/foundation/local/sync-engine.mjs";
import {createLedgerApi} from "../src/foundation/d1/ledger-api.mjs";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
const sql=readFileSync(new URL("../src/foundation/d1/migrations/0001_ledger.sql",import.meta.url),"utf8");
const origin="https://olo.invalid",raw=n=>JSON.stringify({version:6.2,periods:[],movements:Array.from({length:n},(_,i)=>({id:"m"+i,amount:100+i})),debts:[],opaque:"保留"});
const op=n=>"synthetic-operation-"+String(n).padStart(2,"0");
function binding(t,profile,scope){
 const d=new DatabaseSync(":memory:",{enableForeignKeyConstraints:true});t.after(()=>d.close());d.exec(sql);d.prepare("INSERT INTO olo_database_identity VALUES(1,?,?,1)").run(profile,scope);
 const cv=a=>a.map(x=>x instanceof ArrayBuffer?new Uint8Array(x):x);
 const wrap=(s,a=[])=>({bind(...b){return wrap(s,b)},async first(){return d.prepare(s).get(...cv(a))??null},async all(){return {success:true,results:d.prepare(s).all(...cv(a))}},exec(){d.prepare(s).run(...cv(a));return {success:true}}});
 return {d,db:{prepare:wrap,async batch(list){d.exec("BEGIN");try{const a=list.map(x=>x.exec());d.exec("COMMIT");return a}catch(e){d.exec("ROLLBACK");throw e}}}};
}
async function setup(t){
 const d=binding(t,"daniel","lab"),g=binding(t,"glory","lab"),env={OLO_DANIEL_LAB:d.db,OLO_GLORY_LAB:g.db};
 let actor="daniel",offline=false,drop=false,hook=null;
 const api=createLedgerApi({origin,authenticate:async()=>actor?{profile:actor,scopes:["lab"]}:null,enableLabWrites:true});
 const fetcher=async(url,init)=>{if(offline)throw Error("offline");const h=new Headers(init.headers);if(init.method==="PUT")h.set("origin",origin);const r=await api(new Request(url,{method:init.method,headers:h,body:init.body}),env);if(init.method==="PUT"&&hook){const f=hook;hook=null;await f()}if(init.method==="PUT"&&drop){drop=false;throw Error("response lost")}return r};
 const indexedDB=new IDBFactory(),opened=[];
 const open=async(extra={})=>{const c=await openLocalLedger({profile:"daniel",scope:"lab",indexedDB,...extra});opened.push(c);return c};
 t.after(()=>opened.forEach(c=>c.close()));
 const transport=createTransport({origin,profile:"daniel",scope:"lab",fetcher});
 const c=await open();return {c,open,transport,d,g,actor:v=>actor=v,offline:v=>offline=v,drop:()=>drop=true,hook:f=>hook=f};
}
async function stage(c,n,id=op(n)){const s=await c.load();return (s.pending?.inFlight?c.stageNext:c.stage)({raw:raw(n),operationId:id,expectedGeneration:s.generation})}
const sync=x=>syncOnce({cache:x.c,transport:x.transport});
test("sync: real API + SQLite + IndexedDB rehearsal persists offline draft, retries lost response exactly once",async t=>{
 const x=await setup(t);await stage(x.c,1);x.offline(true);
 assert.equal((await sync(x)).status,"connection");assert.equal((await x.c.load()).pending.raw,raw(1));
 x.offline(false);x.drop();assert.equal((await sync(x)).status,"connection");
 assert.equal(x.d.d.prepare("SELECT count(*) n FROM olo_ledger_revision").get().n,1);
 x.c.close();x.c=await x.open();
 assert.equal((await sync(x)).status,"synced");assert.equal((await x.c.load()).confirmed,raw(1));assert.equal((await x.c.load()).pending,null);
 assert.equal(x.d.d.prepare("SELECT count(*) n FROM olo_ledger_revision").get().n,1);
});
test("sync: continued edits during upload persist cumulative draft and promote after ack",async t=>{
 const x=await setup(t);await stage(x.c,1);
 x.hook(async()=>{await stage(x.c,2);await stage(x.c,3)});
 assert.equal((await sync(x)).status,"pending");
 const s=await x.c.load();assert.equal(s.confirmed,raw(1));assert.equal(s.pending.raw,raw(3));assert.equal(s.pending.parent,1);assert.equal(s.queued,null);
 assert.equal((await sync(x)).status,"synced");assert.equal((await x.c.load()).confirmed,raw(3));
 assert.equal(x.d.d.prepare("SELECT count(*) n FROM olo_ledger_revision").get().n,2);
});
test("sync: competing devices retain divergent local draft on conflict, never overwrite remote",async t=>{
 const x=await setup(t),other=await x.open({indexedDB:new IDBFactory()});
 await stage(x.c,1);await stage(other,2);
 assert.equal((await sync(x)).status,"synced");
 assert.equal((await syncOnce({cache:other,transport:x.transport})).status,"conflict");
 assert.equal((await other.load()).pending.raw,raw(2));assert.equal((await x.transport.pull()).raw,raw(1));
});
test("sync: account switch during offline capture cannot upload to another profile",async t=>{
 const x=await setup(t);await stage(x.c,1);x.actor("glory");
 assert.equal((await sync(x)).status,"authorization");
 assert.equal(x.g.d.prepare("SELECT count(*) n FROM olo_ledger_revision").get().n,0);
 assert.equal((await x.c.load()).pending.raw,raw(1));x.actor("daniel");assert.equal((await sync(x)).status,"synced");
});
test("sync: invalid receipt and remote digest cannot clear pending data",async t=>{
 const x=await setup(t);await stage(x.c,1);
 const invalid={profile:"daniel",scope:"lab",push:async p=>({operationId:p.id,revision:p.parent+1,sha256:"0".repeat(64)})};
 assert.equal((await syncOnce({cache:x.c,transport:invalid})).status,"integrity");assert.equal((await x.c.load()).pending.raw,raw(1));
 const tr=createTransport({origin,profile:"daniel",scope:"lab",fetcher:async()=>new Response(raw(2),{headers:{"X-OLO-Profile":"daniel","X-OLO-Scope":"lab","X-OLO-Revision":"1","X-OLO-SHA256":"0".repeat(64)}})});
 await assert.rejects(tr.pull(),/integrity/);
});
test("sync: pull seeds second device, stale empty cloud is a conflict",async t=>{
 const x=await setup(t);await stage(x.c,1);await sync(x);
 const other=await x.open({indexedDB:new IDBFactory()});
 assert.equal((await syncOnce({cache:other,transport:x.transport})).status,"synced");assert.equal((await other.load()).confirmed,raw(1));
 assert.equal((await syncOnce({cache:other,transport:{profile:"daniel",scope:"lab",pull:async()=>null}})).status,"conflict");
 assert.equal((await other.load()).confirmed,raw(1));
});
test("sync: production write and cross-environment transport are refused locally",async t=>{
 const x=await setup(t),p=await x.open({scope:"production"});await stage(p,1);
 let calls=0;const tr={profile:"daniel",scope:"production",push:async()=>{calls++}};
 assert.equal((await syncOnce({cache:p,transport:tr})).status,"authorization");
 assert.equal((await syncOnce({cache:x.c,transport:tr})).status,"identity");assert.equal(calls,0);
});
