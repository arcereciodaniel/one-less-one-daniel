import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {IDBFactory} from "fake-indexeddb";
import {createLabRuntime} from "../src/foundation/runtime/lab-runtime.mjs";
import {openLocalLedger} from "../src/foundation/local/ledger-cache.mjs";
import {createTransport,syncOnce} from "../src/foundation/local/sync-engine.mjs";
const require=createRequire(import.meta.url),S=require("../src/foundation/backup-storage.js"),R=require("../src/foundation/recovery-core.js"),P=require("../src/foundation/backup-retention.js");
const file=p=>readFileSync(new URL("../src/foundation/"+p,import.meta.url),"utf8");
const ledgerSQL=file("d1/migrations/0001_ledger.sql"),authSQL=file("auth/migrations/0001_auth.sql")+file("auth/migrations/0002_lab_identity.sql");
const origin="https://olo-lab.invalid",productionOrigin="https://olo-production.invalid",clientId="synthetic.apps.googleusercontent.com",subjects={daniel:"test-daniel",glory:"test-glory"};
const raw=n=>JSON.stringify({version:6.2,settings:{},categories:[],periods:[{key:"p",date:"2026-12-01",fortnight:1}],movements:[{id:"m",date:"2026-12-01",type:"Gasto",amount:n,currency:"USD",fxBuy:490,fxSell:510}],debts:[],unknown:"保留"});
const kp=crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
function database(t,profile,scope){
 const d=new DatabaseSync(":memory:",{enableForeignKeyConstraints:true});t.after(()=>d.close());
 if(profile==="auth"){d.exec(authSQL);d.exec("INSERT INTO olo_auth_identity VALUES(1,'lab',1)")}else{d.exec(ledgerSQL);d.prepare("INSERT INTO olo_database_identity VALUES(1,?,?,1)").run(profile,scope)}
 const cv=a=>a.map(x=>x instanceof ArrayBuffer?new Uint8Array(x):x);
 const wrap=(sql,a=[])=>({bind(...b){return wrap(sql,b)},async first(){return d.prepare(sql).get(...cv(a))??null},async all(){return {success:true,results:d.prepare(sql).all(...cv(a))}},exec(){d.prepare(sql).run(...cv(a));return {success:true}},async run(){return this.exec()}});
 return {d,db:{prepare:wrap,async batch(list){d.exec("BEGIN");try{const results=list.map(x=>x.exec());d.exec("COMMIT");return results}catch(e){d.exec("ROLLBACK");throw e}}}};
}
async function setup(t){
 const a=database(t,"auth"),d=database(t,"daniel","lab"),g=database(t,"glory","lab"),p=database(t,"daniel","production");
 const env={OLO_RUNTIME_MODE:"lab-only",OLO_ENABLE_LAB_WRITES:"explicitly-enabled",OLO_AUTH_LAB:a.db,OLO_DANIEL_LAB:d.db,OLO_GLORY_LAB:g.db};
 const {publicKey,privateKey}=await kp,key={...await crypto.subtle.exportKey("jwk",publicKey),kid:"test",alg:"RS256",use:"sig"};
 let subject=subjects.daniel,nonce="",now=1796300000;
 const b64=x=>Buffer.from(x).toString("base64url");
 async function fetcher(url){
  if(url==="https://www.googleapis.com/oauth2/v3/certs")return Response.json({keys:[key]});
  if(url==="https://oauth2.googleapis.com/token"){
   const h=b64(JSON.stringify({alg:"RS256",kid:"test"})),p=b64(JSON.stringify({iss:"https://accounts.google.com",aud:clientId,sub:subject,nonce,iat:now,exp:now+3600}));
   const sig=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",privateKey,Buffer.from(h+"."+p));return Response.json({id_token:h+"."+p+"."+b64(sig)});
  }throw Error("Unexpected endpoint");
 }
 const opts={origin,productionOrigin,env,clientId,clientSecret:"synthetic-secret",subjects,clock:()=>now,fetcher},runtime=await createLabRuntime(opts);
 const call=(route,method="GET",cookie="",extra={},body)=>runtime.fetch(new Request(origin+route,{method,headers:{origin,cookie,...extra},body}));
 async function login(profile){
  subject=subjects[profile]||"not-authorized";
  const start=await call("/auth/google/start","POST"),u=new URL(start.headers.get("location"));nonce=u.searchParams.get("nonce");
  const browser=start.headers.getSetCookie()[0].split(";")[0];
  const response=await call("/auth/google/callback?code=synthetic&state="+u.searchParams.get("state"),"GET",browser);
  return {response,cookie:response.headers.getSetCookie().find(c=>c.startsWith("__Host-olo_session="))?.split(";")[0]};
 }
 const caches=[];
 const open=async(profile="daniel")=>{const c=await openLocalLedger({profile,scope:"lab",indexedDB:new IDBFactory()});caches.push(c);return c};
 t.after(()=>caches.forEach(c=>c.close()));
 function transport(cookie,profile="daniel"){return createTransport({origin,profile,scope:"lab",fetcher:async(url,init)=>{const h=new Headers(init.headers);h.set("cookie",cookie);if(init.method==="PUT")h.set("origin",origin);return runtime.fetch(new Request(url,{method:init.method,headers:h,body:init.body}))}})}
 return {a,d,g,p,env,opts,runtime,call,login,open,transport,advance:n=>now+=n};
}
const count=x=>x.d.prepare("SELECT count(*) n FROM olo_ledger_revision").get().n;
async function stage(cache,n,id){const s=await cache.load();return cache.stage({raw:raw(n),operationId:id,expectedGeneration:s.generation})}
test("F2 integrated: signed Google login through Lab API, offline staging, verified sync, second device, encrypted recovery",async t=>{
 const x=await setup(t),{response,cookie}=await x.login("daniel");assert.equal(response.status,303);assert(cookie);
 const c=await x.open();await stage(c,123,"synthetic-f2-operation-01");
 const tr=x.transport(cookie);assert.equal((await syncOnce({cache:c,transport:tr})).status,"synced");
 const other=await x.open();assert.equal((await syncOnce({cache:other,transport:tr})).status,"synced");assert.equal((await other.load()).confirmed,raw(123));
 const password="synthetic integration backup phrase",p=await S.prepare({raw:(await other.load()).confirmed,password,profile:"daniel",scope:"lab"});
 const recovered=await R.inspectFile({file:new File([p.text],p.id),password,profile:"daniel",scope:"lab"});
 assert.equal(recovered.raw,raw(123));assert.equal(recovered.summary.restoreAllowed,false);assert.equal(recovered.summary.receipt.independent,false);
 const policy=P.plan({entries:[recovered.summary.receipt],profile:"daniel",scope:"lab",now:new Date().toISOString(),inventoryComplete:true});
 assert.deepEqual(policy.candidates,[]);assert.equal(policy.pruningEligible,false);
 assert.equal(count(x.d),1);assert.equal(count(x.g),0);assert.equal(count(x.p),0);
});
test("F2 integrated: wrong account cannot read or upload another profile; pending edits survive logout",async t=>{
 const x=await setup(t),d=await x.login("daniel"),g=await x.login("glory");
 const c=await x.open();await stage(c,100,"synthetic-f2-operation-02");
 assert.equal((await syncOnce({cache:c,transport:x.transport(g.cookie)})).status,"authorization");
 assert.equal(count(x.g),0);assert.equal((await c.load()).pending.raw,raw(100));
 assert.equal((await x.call("/auth/logout","POST",d.cookie)).status,200);
 assert.equal((await syncOnce({cache:c,transport:x.transport(d.cookie)})).status,"authorization");
 assert.equal((await c.load()).pending.raw,raw(100));
 const retry=await x.login("daniel");assert.equal((await syncOnce({cache:c,transport:x.transport(retry.cookie)})).status,"synced");
 const gc=await x.open("glory");await stage(gc,999,"synthetic-f2-operation-03");
 assert.equal((await syncOnce({cache:gc,transport:x.transport(g.cookie,"glory")})).status,"synced");
 assert.equal((await x.transport(retry.cookie).pull()).raw,raw(100));assert.equal((await x.transport(g.cookie,"glory").pull()).raw,raw(999));
});
test("F2 integrated: production routes and unconfirmed profile denied before database access",async t=>{
 const x=await setup(t),{cookie}=await x.login("daniel");
 for(const method of ["GET","PUT"])assert.equal((await x.call("/api/v1/production/ledger",method,cookie)).status,404);
 assert.equal((await x.call("/api/v1/lab/ledger","GET",cookie)).status,403);
 assert.equal((await x.call("/api/v1/lab/ledger","GET","",{"X-OLO-Expected-Profile":"daniel"})).status,401);
 assert.equal((await x.call("/api/v1/lab/ledger","GET",cookie,{"X-OLO-Expected-Profile":"glory"})).status,403);
 assert.equal((await x.runtime.fetch(new Request(productionOrigin+"/api/v1/lab/ledger"))).status,404);
 assert.equal(count(x.p),0);
});
test("F2 integrated: invalid deployment configuration cannot create runtime",async t=>{
 const x=await setup(t);
 for(const extra of [
  {productionOrigin:origin},{productionOrigin:"https://olo-lab.invalid:444"},
  {env:{...x.env,OLO_RUNTIME_MODE:"production"}},
  {env:{...x.env,OLO_ENABLE_LAB_WRITES:"false"}},
  {env:{...x.env,OLO_DANIEL_PRODUCTION:x.p.db}},
  {env:{...x.env,OLO_DANIEL_LAB:x.p.db}},
  {env:{...x.env,OLO_GLORY_LAB:x.d.db}},
  {env:{...x.env,OLO_AUTH_LAB:x.d.db}}
 ])await assert.rejects(createLabRuntime({...x.opts,...extra}));
 assert.equal(count(x.p),0);
});
test("F2 integrated: runtime rechecks database identity, rejects unexpected Google subject and expired session",async t=>{
 const x=await setup(t),bad=await x.login("foreign");assert.equal(bad.response.status,403);
 const good=await x.login("daniel");x.advance(28801);
 assert.equal((await x.call("/api/v1/lab/ledger","GET",good.cookie,{"X-OLO-Expected-Profile":"daniel"})).status,401);
 x.a.d.exec("DROP TRIGGER olo_auth_identity_no_delete; DELETE FROM olo_auth_identity");
 assert.equal((await x.call("/auth/google/start","POST")).status,503);
 assert.equal(count(x.p),0);
});
