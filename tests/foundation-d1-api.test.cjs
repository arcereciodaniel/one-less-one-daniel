"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),{DatabaseSync}=require("node:sqlite"),fs=require("node:fs"),path=require("node:path");
const sql=fs.readFileSync(path.join(__dirname,"../src/foundation/d1/migrations/0001_ledger.sql"),"utf8"),origin="https://olo.invalid";
const raw=n=>JSON.stringify({version:6.2,periods:[{key:"p"}],movements:[{id:"m",amount:n}],debts:[],unknown:"保留"});
function shim(t,profile,scope){
 const db=new DatabaseSync(":memory:",{enableForeignKeyConstraints:true});t.after(()=>db.close());db.exec(sql);db.prepare("INSERT INTO olo_database_identity VALUES(1,?,?,1)").run(profile,scope);
 const wrap=(s,args=[])=>({bind(...a){return wrap(s,a)},async first(){return db.prepare(s).get(...args.map(x=>x instanceof ArrayBuffer?new Uint8Array(x):x))??null},async all(){return {success:true,results:db.prepare(s).all(...args)}},exec(){db.prepare(s).run(...args.map(x=>x instanceof ArrayBuffer?new Uint8Array(x):x));return {success:true}}});
 const binding={prepare:wrap,async batch(list){db.exec("BEGIN");try{const a=list.map(x=>x.exec());db.exec("COMMIT");return a}catch(e){db.exec("ROLLBACK");throw e}}};
 return {db,binding};
}
async function setup(t,extra={}){
 const {createLedgerApi}=await import("../src/foundation/d1/ledger-api.mjs");
 const d=shim(t,"daniel","lab"),g=shim(t,"glory","lab"),p=shim(t,"daniel","production");
 const env={OLO_DANIEL_LAB:d.binding,OLO_GLORY_LAB:g.binding,OLO_DANIEL_PRODUCTION:p.binding};
 // Only a test dependency; no request-header authentication in production code.
 const handle=createLedgerApi({origin,authenticate:async()=>({profile:"daniel",scopes:["lab","production"]}),enableLabWrites:true,...extra});
 const call=(method="GET",scope="lab",body,headers={},url=origin)=>handle(new Request(url+"/api/v1/"+scope+"/ledger",{method,headers,body}),env);
 const put=(body=raw(1),parent="0",op="synthetic-operation-01",scope="lab",headers={})=>call("PUT",scope,body,{origin,"content-type":"application/json","x-olo-parent-revision":parent,"x-olo-operation-id":op,...headers});
 return {d,g,p,env,call,put,handle};
}
test("API: missing verified auth dependency refuses construction; unauthenticated requests denied",async t=>{
 const {createLedgerApi}=await import("../src/foundation/d1/ledger-api.mjs");
 assert.throws(()=>createLedgerApi({origin}),/authentication/);
 const x=await setup(t,{authenticate:async()=>null});assert.equal((await x.call()).status,401);assert.equal((await x.put()).status,401);
});
test("API: exact snapshot bytes, digest, no cache and immutable history",async t=>{
 const x=await setup(t);assert.equal((await x.call()).status,404);
 const p=await x.put();assert.equal(p.status,201);const result=await p.json();assert.equal(result.revision,1);
 const get=await x.call();assert.equal(get.status,200);assert.equal(await get.text(),raw(1));assert.equal(get.headers.get("x-olo-sha256"),result.digest);assert.match(get.headers.get("cache-control"),/no-store/);
 assert.equal((await x.put(raw(2),"1","synthetic-operation-02")).status,201);
 assert.equal(await (await x.call()).text(),raw(2));assert.equal(x.d.db.prepare("SELECT count(*) n FROM olo_ledger_revision").get().n,2);
});
test("API: same operation replay, changed operation body and stale revision conflict",async t=>{
 const x=await setup(t);assert.equal((await x.put()).status,201);
 assert.equal((await x.put()).status,200);
 assert.equal((await x.put(raw(2))).status,409);
 assert.equal((await x.put(raw(2),"0","synthetic-operation-02")).status,409);
 assert.equal(await (await x.call()).text(),raw(1));
});
test("API: identity derives from server and database binding identity is checked",async t=>{
 const x=await setup(t);assert.equal((await x.put()).status,201);
 assert.equal(x.g.db.prepare("SELECT count(*) n FROM olo_ledger_revision").get().n,0);
 x.env.OLO_DANIEL_LAB=x.g.binding;assert.equal((await x.call()).status,503);assert.equal((await x.put()).status,503);
 const y=await setup(t,{authenticate:async()=>({profile:"glory",scopes:["lab"]})});
 assert.equal((await y.put()).status,201);assert.equal(y.d.db.prepare("SELECT count(*) n FROM olo_ledger_revision").get().n,0);
 assert.equal((await y.call("GET","production")).status,403);
});
test("API: production writes never enabled; default lab writes disabled",async t=>{
 const x=await setup(t);assert.equal((await x.put(raw(1),"0","synthetic-operation-01","production")).status,403);
 assert.equal(x.p.db.prepare("SELECT count(*) n FROM olo_ledger_revision").get().n,0);
 const y=await setup(t,{enableLabWrites:false});assert.equal((await y.put()).status,403);
});
test("API: cross-origin, invalid method, malformed payload and oversized body blocked",async t=>{
 const x=await setup(t);
 assert.equal((await x.put(raw(1),"0","synthetic-operation-01","lab",{origin:"https://evil.invalid"})).status,403);
 assert.equal((await x.call("PUT","lab",raw(1),{"content-type":"application/json"})).status,403);
 assert.equal((await x.call("POST")).status,405);assert.equal((await x.call("GET","lab",undefined,{},"https://evil.invalid")).status,404);
 assert.equal((await x.put("{}")).status,422);assert.equal((await x.put(raw(1),"-1")).status,400);
 assert.equal((await x.put("x".repeat(2*1024*1024+1))).status,413);
 assert.equal((await x.put(raw(1),"0","synthetic-operation-01","lab",{"content-type":"text/plain"})).status,415);
 assert.equal(x.d.db.prepare("SELECT count(*) n FROM olo_ledger_revision").get().n,0);
});
test("API: ambiguous commit acknowledgement rechecks operation without duplicate",async t=>{
 const x=await setup(t),original=x.d.binding.batch;x.d.binding.batch=async list=>{await original(list);throw Error("synthetic timeout")};
 const result=await x.put();assert.equal(result.status,200);assert.equal((await result.json()).replayed,true);
 assert.equal(x.d.db.prepare("SELECT count(*) n FROM olo_ledger_revision").get().n,1);
});
test("API: corrupted bytes cannot be returned, error response hides storage details",async t=>{
 const x=await setup(t);await x.put();x.d.db.exec("DROP TRIGGER olo_chunk_no_update; UPDATE olo_ledger_chunk SET content=zeroblob(length(content))");
 const r=await x.call();assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:"storage_integrity"});
});
