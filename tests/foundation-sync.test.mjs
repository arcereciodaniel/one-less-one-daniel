import {test} from "node:test";
import assert from "node:assert/strict";
import {IDBFactory} from "fake-indexeddb";
import {openLocalLedger} from "../src/foundation/local/ledger-cache.mjs";
import {createTransport,syncOnce,inspectSyncConflict} from "../src/foundation/local/sync-engine.mjs";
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

test("F5.3.4a: encrypted conflict review identifies independent and divergent changes without mutating either device",async t=>{
 const x=await setup(t),other=await x.open({indexedDB:new IDBFactory(),encrypted:{confirmation:"synthetic-lab-only",mode:"create",password:"synthetic-conflict-passphrase"}});
 await stage(x.c,2);await sync(x);await syncOnce({cache:other,transport:x.transport});
 const base=JSON.parse(raw(2)),local=structuredClone(base),remote=structuredClone(base);
 local.movements[0].amount=300;remote.movements[0].amount=400;
 local.movements.push({id:"local-new",amount:150});remote.movements.push({id:"remote-new",amount:200});
 local.opaque="local-only";remote.debts.push({id:"remote-debt",amount:500});
 await x.c.stage({raw:JSON.stringify(remote),operationId:op(10),expectedGeneration:(await x.c.load()).generation});await sync(x);
 await other.stage({raw:JSON.stringify(local),operationId:op(11),expectedGeneration:(await other.load()).generation});
 assert.equal((await syncOnce({cache:other,transport:x.transport})).status,"conflict");
 const before=await other.load(),serverBefore=await x.transport.pull();
 const report=await inspectSyncConflict({cache:other,transport:x.transport});
 assert.equal(report.status,"review_required");assert.equal(report.mergeAllowed,false);assert.equal(report.baseRevision,1);assert.equal(report.remoteRevision,2);
 assert.deepEqual(report.movements,[{id:"local-new",status:"local_only",local:"added",remote:"unchanged"},{id:"m0",status:"divergent",local:"modified",remote:"modified"},{id:"remote-new",status:"remote_only",local:"unchanged",remote:"added"}]);
 assert.deepEqual(report.fields,[{field:"debts",status:"remote_only"},{field:"opaque",status:"local_only"}]);
 assert.deepEqual(await other.load(),before);assert.deepEqual(await x.transport.pull(),serverBefore);
});
test("F5.3.4a: initial competing seed has no common base and review never acknowledges it",async t=>{
 const x=await setup(t),other=await x.open({indexedDB:new IDBFactory()});
 await stage(x.c,1);await sync(x);await stage(other,1,op(20));await syncOnce({cache:other,transport:x.transport});
 const before=await other.load(),r=await inspectSyncConflict({cache:other,transport:x.transport});
 assert.equal(r.status,"no_common_base");assert.equal(r.workingMatchesRemote,true);assert.equal(r.mergeAllowed,false);assert.deepEqual(await other.load(),before);
});
test("F5.3.4a: stale local review or invalid server digest is withheld",async t=>{
 const x=await setup(t);await stage(x.c,1);const state=await x.c.load();
 const bad={...x.transport,pull:async()=>({revision:1,raw:raw(2),sha256:"0".repeat(64)})};
 assert.deepEqual(await inspectSyncConflict({cache:x.c,transport:bad}),{status:"integrity"});assert.deepEqual(await x.c.load(),state);
 const changing={...x.transport,pull:async()=>{await stage(x.c,2);return null}};
 assert.deepEqual(await inspectSyncConflict({cache:x.c,transport:changing}),{status:"local_changed"});assert.equal((await x.c.load()).pending.raw,raw(2));
});
test("F5.3.4a: duplicate movement IDs block record-level diagnosis",async t=>{
 const x=await setup(t),other=await x.open({indexedDB:new IDBFactory()});
 await stage(x.c,1);await sync(x);await syncOnce({cache:other,transport:x.transport});
 const data=JSON.parse(raw(1));data.movements.push({...data.movements[0]});
 await x.c.stage({raw:JSON.stringify(data),operationId:op(21),expectedGeneration:(await x.c.load()).generation});await sync(x);await stage(other,2);
 const before=await other.load(),r=await inspectSyncConflict({cache:other,transport:x.transport});
 assert.equal(r.status,"unreliable_movement_identity");assert.equal(r.movements,undefined);assert.equal(r.mergeAllowed,false);assert.deepEqual(await other.load(),before);
});

test("F5.3.4d regression: canonical positive receipt parents accepted, noncanonical parents rejected",async t=>{
 const x=await setup(t);
 for(let i=1;i<=11;i++){await stage(x.c,i);assert.equal((await sync(x)).status,"synced")}
 const api=createLedgerApi({origin,authenticate:async()=>({profile:"daniel",scopes:["lab"]})});
 const env={OLO_DANIEL_LAB:x.d.db,OLO_GLORY_LAB:x.g.db};
 const request=async(parent,operationId,digest,profile="daniel",scope="lab")=>api(new Request(origin+"/api/v1/"+scope+"/ledger/receipt",{headers:{"X-OLO-Expected-Profile":profile,"X-OLO-Parent-Revision":parent,"X-OLO-Operation-Id":operationId,"X-OLO-SHA256":digest}}),env);
 for(const parent of [0,1,10]){
  const row=x.d.d.prepare("SELECT * FROM olo_ledger_revision WHERE revision=?").get(parent+1);
  const r=await request(String(parent),row.operation_id,row.content_sha256);
  assert.equal(r.status,200);assert.deepEqual(await r.json(),{operationId:row.operation_id,parent,digest:row.content_sha256,headRevision:11,status:"accepted",revision:parent+1});
  const absent=await request(String(parent),op(90),row.content_sha256);
  assert.equal(absent.status,200);assert.equal((await absent.json()).status,"superseded");
 }
 for(const parent of ["01","-1","1.0","1e1","1d","9007199254740991"]){
  assert.equal((await request(parent,op(1),"0".repeat(64))).status,400);
 }
 assert.equal((await request("0",op(1),"0".repeat(64))).status,409);
 assert.equal((await request("0",op(1),"0".repeat(64),"glory")).status,403);
 assert.equal((await request("0",op(1),"0".repeat(64),"daniel","production")).status,404);
 assert.equal(x.d.d.prepare("SELECT count(*) n FROM olo_ledger_revision").get().n,11);
});
