import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {IDBFactory} from "fake-indexeddb";
import {createLabApplication} from "../foundation/app/src/service/lab-application.mjs";
import {createLegacyMigration} from "../foundation/app/src/profile/legacy-migration.mjs";
import {openProfilePreferences} from "../foundation/app/src/profile/ui-preferences.mjs";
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
async function setup(t,options={}){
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
 const opts={origin,productionOrigin,env,clientId,clientSecret:"synthetic-secret",subjects,clock:()=>now,fetcher,...options},runtime=await createLabRuntime(opts);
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

const auditDate="2026-12-03";
function profileFixture(profile){
 const isDaniel=profile==="daniel";
 return {version:6.2,categorySchemaVersion:1,incomeSchemaVersion:1,settings:{payDays:isDaniel?{first:14,second:28}:{first:15,second:30},displayCurrency:isDaniel?"CRC":"USD",fxBuy:490,fxSell:510},periods:[{key:"p",date:"2026-11-28",budgetMonth:"2026-12",fortnight:1,quarter:"2026-T4",opening:isDaniel?100000:200000,categoryBudgets:{food:isDaniel?40000:30000}}],categories:[{id:"food",name:"Comida",type:"Gasto",active:true}],movements:[{id:"same-original-id",date:"2026-12-01",period:"p",categoryId:"food",type:"Gasto",amount:isDaniel?10:20,currency:"USD",fxDate:"2026-12-01",fxBuy:480,fxSell:500,seq:1,description:isDaniel?"Synthetic D":"Synthetic G"}],movementSeq:1,debts:[],reserves:[],reconciliations:[],reserveMovements:[],sharedCharges:[],sharedChargeGroups:[],receivableRecurring:[],...(isDaniel?{projects:[{id:"p1",name:"Synthetic project",status:"active"}],projectLinks:[],projectPlans:[]}:{}),opaque:{profile,keep:"保留"}};
}
function signedClient(x,t,indexedDB,initialCookie){
 let cookie=initialCookie;
 const authorize=async()=>{const r=await x.call("/auth/session","GET",cookie);if(!r.ok)return null;const a=await r.json();return {profile:a.profile,scopes:["lab"]}};
 const fetcher=async(url,init)=>{const h=new Headers(init.headers);h.set("cookie",cookie||"");if(init.method==="PUT")h.set("origin",origin);return x.runtime.fetch(new Request(url,{method:init.method,headers:h,body:init.body}))};
 async function open(profile){const a=await createLabApplication({origin,productionOrigin,scope:"lab",profile,authorize,fetcher,indexedDB,backup:S,clock:()=>auditDate+"T18:00:00.000Z"});t.after(()=>a.lock());return a}
 async function preferences(profile){const p=await openProfilePreferences({profile,authorize,indexedDB});t.after(()=>p.close());return p}
 return {authorize,open,preferences,setCookie:v=>cookie=v};
}
async function verifiedSyntheticCopy(client,profile){
 const raw=JSON.stringify(profileFixture(profile),null,2)+"\n",password="synthetic source phrase "+profile,labPassword="synthetic Lab phrase "+profile;
 const p=await S.prepare({raw,password,profile,scope:"production"});
 const migration=createLegacyMigration({profile,authorize:client.authorize,backup:S}),args={file:new File([p.text],p.id),password,sourceProfile:profile,sourceScope:"production",confirmed:true,asOf:auditDate};
 const report=await migration.review(args);assert.equal(report.status,"copy_review_ready");assert.equal(report.uploadAllowed,false);
 const params={...args,labPassword,confirmation:"export-lab-review-copy",expectedSourceSHA256:report.sourceSHA256,expectedSourceBackupId:report.sourceBackupId};
 const copy=await migration.prepareReviewCopy(params),labFile=new File([copy.text],copy.id);
 const receipt=await migration.verifyReviewCopy({...params,labFile,expectedLabId:copy.id});
 assert.equal(receipt.exactBytes,true);assert.equal(receipt.restoreAllowed,false);assert.equal(receipt.uploadAllowed,false);
 const recovered=await S.verifyFile({file:labFile,password:labPassword,profile,scope:"lab",expectedId:copy.id});
 assert.equal(recovered.raw,raw);
 // Only this CI synthetic fixture is explicitly seeded; real import remains blocked.
 return {raw:recovered.raw,password,labPassword,file:args.file,labFile,id:copy.id,report};
}
test("F4.5: signed dual-profile sessions, exact encrypted review copies, same browser, independent preferences and two-device synchronization",async t=>{
 const x=await setup(t),d=await x.login("daniel"),g=await x.login("glory");assert(d.cookie&&g.cookie);
 const idb=new IDBFactory(),client=signedClient(x,t,idb,d.cookie),a=await client.open("daniel"),dp=await client.preferences("daniel");
 const dc=await verifiedSyntheticCopy(client,"daniel");
 await a.seed({raw:dc.raw,expectedGeneration:0,confirmation:"synthetic-lab-only"});
 const pd=await dp.update({patch:{theme:"dark",displayCurrency:"USD",modules:{projects:true}},expectedGeneration:0});
 const dv=await a.view(auditDate,pd,"movements");assert.equal(dv.financial.operatingBalance.evidenceCRC,95000);assert.deepEqual(dv.moduleView.rows[0].slice(4),[{amount:10,currency:"USD"},{amount:5000,currency:"CRC"}]);
 assert.equal((await a.synchronize()).status,"synced");assert.equal((await x.transport(d.cookie).pull()).raw,dc.raw);
 client.setCookie(g.cookie);await assert.rejects(a.view(auditDate),/authorization/);await assert.rejects(dp.load(),/authorization/);
 const b=await client.open("glory"),gp=await client.preferences("glory"),gc=await verifiedSyntheticCopy(client,"glory");assert((await b.view(auditDate)).empty);
 await b.seed({raw:gc.raw,expectedGeneration:0,confirmation:"synthetic-lab-only"});
 const gv=await b.view(auditDate,await gp.load(),"plan");assert.equal(gv.financial.operatingBalance.evidenceCRC,190000);
 assert.equal(gv.configuration.theme,"light");assert.deepEqual(gv.configuration.payDays,{first:15,second:30});assert.equal(gv.configuration.modules.projects,false);
 assert.equal(gv.moduleView.rows[0][3].amount,30000);assert.equal(gv.moduleView.rows[0][4].amount,10000);
 assert.equal((await b.synchronize()).status,"synced");assert.equal((await x.transport(g.cookie,"glory").pull()).raw,gc.raw);
 await assert.rejects(S.verifyFile({file:dc.labFile,password:dc.labPassword,profile:"glory",scope:"lab",expectedId:dc.id}));
 // Same movement ID valid in distinct ledgers; no cross-profile deduplication.
 const movement={id:"synthetic-shared-id-0001",date:auditDate,type:"Gasto",amount:2000,currency:"CRC",categoryId:"food",period:"p"};
 await b.addCashMovement({movement,expectedGeneration:(await b.view(auditDate)).generation,asOf:auditDate});
 assert.equal((await b.synchronize()).status,"synced");
 client.setCookie(d.cookie);await a.addCashMovement({movement:{...movement,amount:1000},expectedGeneration:(await a.view(auditDate)).generation,asOf:auditDate});
 assert.equal((await a.synchronize()).status,"synced");
 const other=signedClient(x,t,new IDBFactory(),d.cookie),a2=await other.open("daniel");assert.equal((await a2.synchronize()).status,"synced");assert.equal((await a2.view(auditDate)).financial.operatingBalance.evidenceCRC,94000);
 other.setCookie(g.cookie);const b2=await other.open("glory");assert.equal((await b2.synchronize()).status,"synced");assert.equal((await b2.view(auditDate)).financial.operatingBalance.evidenceCRC,188000);
 const ds=JSON.parse((await x.transport(d.cookie).pull()).raw),gs=JSON.parse((await x.transport(g.cookie,"glory").pull()).raw);
 assert.equal(ds.opaque.profile,"daniel");assert.equal(gs.opaque.profile,"glory");assert.equal(ds.movements.length,2);assert.equal(gs.movements.length,2);
 assert.equal(ds.movements[1].amount,1000);assert.equal(gs.movements[1].amount,2000);assert.equal(count(x.d),2);assert.equal(count(x.g),2);assert.equal(count(x.p),0);
 assert.equal((await dp.load()).theme,"dark");
 // Device preferences are intentionally not cloud-synchronized.
 other.setCookie(d.cookie);assert.equal((await (await other.preferences("daniel")).load()).theme,undefined);
});
test("F4.5: actual server logout prevents reuse, pending draft survives, other profile cannot access it",async t=>{
 const x=await setup(t),d=await x.login("daniel"),g=await x.login("glory"),client=signedClient(x,t,new IDBFactory(),d.cookie),a=await client.open("daniel");
 await a.seed({raw:JSON.stringify(profileFixture("daniel")),expectedGeneration:0,confirmation:"synthetic-lab-only"});
 await a.synchronize();
 await a.addCashMovement({movement:{id:"synthetic-logout-draft",date:auditDate,type:"Gasto",amount:3000,currency:"CRC",categoryId:"food",period:"p"},expectedGeneration:(await a.view(auditDate)).generation,asOf:auditDate});
 assert.equal((await x.call("/auth/logout","POST",d.cookie)).status,200);
 await assert.rejects(a.view(auditDate),/authorization/);await assert.rejects(a.synchronize(),/authorization/);
 client.setCookie(g.cookie);const b=await client.open("glory");assert((await b.view(auditDate)).empty);assert.equal(count(x.g),0);
 await assert.rejects(a.prepareBackup({password:"synthetic password phrase",expectedGeneration:2}),/authorization/);
 const retry=await x.login("daniel");client.setCookie(retry.cookie);const v=await a.view(auditDate);assert(v.pending);assert.equal(v.financial.operatingBalance.evidenceCRC,92000);
 const password="synthetic draft backup phrase",p=await a.prepareBackup({password,expectedGeneration:v.generation}),receipt=await a.verifyBackup({file:new File([p.text],p.id),password,expectedId:p.id,expectedGeneration:v.generation});
 assert.equal(receipt.verified,true);assert.equal(receipt.independent,false);assert.equal(receipt.restoreAllowed,false);
 assert.equal((await a.synchronize()).status,"synced");assert.equal(count(x.d),2);assert.equal(count(x.g),0);assert.equal(count(x.p),0);
});

test("F5.3.5a: strict encrypted session locks on revocation, rotation and expiry; pending bytes survive reopen",async t=>{
 const x=await setup(t),idb=new IDBFactory();let cookie=(await x.login("daniel")).cookie,now=1796300000;
 const authorize=async()=>{const r=await x.call("/auth/session","GET",cookie,{"X-OLO-Session-Policy":"strict-encrypted-lab"});return r.ok?{...await r.json(),scopes:["lab"]}:null};
 const fetcher=async(url,init)=>{const h=new Headers(init.headers);h.set("cookie",cookie);if(init.method==="PUT")h.set("origin",origin);return x.runtime.fetch(new Request(url,{method:init.method,headers:h,body:init.body}))};
 const opts={origin,productionOrigin,profile:"daniel",scope:"lab",indexedDB:idb,authorize,fetcher,backup:S,sessionPolicy:"strict-encrypted-lab",sessionClock:()=>now};
 const open=async mode=>{const app=await createLabApplication({...opts,encryptedCache:{mode,password:"synthetic strict device phrase",confirmation:"synthetic-lab-only"}});t.after(()=>app.lock());return app};
 const a=await open("create");await a.seed({raw:JSON.stringify(profileFixture("daniel")),expectedGeneration:0,confirmation:"synthetic-lab-only"});
 const before=await a.view(auditDate);assert(before.pending);
 cookie=(await x.login("daniel")).cookie;await assert.rejects(a.view(auditDate),/Session changed/);await assert.rejects(a.view(auditDate),/locked/);
 const b=await open("unlock");assert.deepEqual(await b.view(auditDate),before);
 assert.equal((await x.call("/auth/logout","POST",cookie)).status,200);await assert.rejects(b.view(auditDate),/authorization/);
 cookie=(await x.login("daniel")).cookie;await assert.rejects(b.view(auditDate),/locked/);
 const c=await open("unlock");assert.deepEqual(await c.view(auditDate),before);
 x.advance(28801);now+=28801;await assert.rejects(c.view(auditDate),/authorization/);await assert.rejects(c.view(auditDate),/locked/);
 cookie=(await x.login("daniel")).cookie;const d=await open("unlock");assert.deepEqual(await d.view(auditDate),before);
 assert.equal((await d.synchronize()).status,"synced");assert.equal(count(x.d),1);assert.equal(count(x.g),0);assert.equal(count(x.p),0);
});
test("F5.3.5a: runtime authenticates receipt route and denies cross-profile or production access",async t=>{
 const x=await setup(t),{cookie}=await x.login("daniel"),c=await x.open();
 await stage(c,100,"synthetic-runtime-receipt-01");const pending=(await c.load()).pending,tr=x.transport(cookie);
 assert.equal((await syncOnce({cache:c,transport:tr})).status,"synced");
 assert.equal((await tr.receipt(pending)).status,"accepted");
 const h={"X-OLO-Expected-Profile":"glory","X-OLO-Parent-Revision":"0","X-OLO-Operation-Id":pending.id,"X-OLO-SHA256":pending.digest};
 assert.equal((await x.call("/api/v1/lab/ledger/receipt","GET",cookie,h)).status,403);
 assert.equal((await x.call("/api/v1/production/ledger/receipt","GET",cookie,h)).status,404);
 assert.equal((await x.call("/api/v1/lab/ledger/receipt","GET",cookie)).status,403);
 assert.equal(count(x.d),1);assert.equal(count(x.g),0);assert.equal(count(x.p),0);
});

test("F5.3.5b: strict device idle, hidden page, offline and page exit lock without deleting pending data",async t=>{
 const x=await setup(t),idb=new IDBFactory(),{cookie}=await x.login("daniel");
 let now=1796300000;
 const document=new EventTarget(),window=new EventTarget();document.visibilityState="visible";
 const authorize=async()=>{const r=await x.call("/auth/session","GET",cookie,{"X-OLO-Session-Policy":"strict-encrypted-lab"});return r.ok?{...await r.json(),scopes:["lab"]}:null};
 const open=async mode=>{const a=await createLabApplication({origin,productionOrigin,profile:"daniel",scope:"lab",indexedDB:idb,authorize,backup:S,sessionPolicy:"strict-encrypted-lab",sessionClock:()=>now,deviceLifecycle:{document,window},encryptedCache:{mode,password:"synthetic device lifecycle phrase",confirmation:"synthetic-lab-only"}});t.after(()=>a.lock());return a};
 let a=await open("create");await a.seed({raw:JSON.stringify(profileFixture("daniel")),expectedGeneration:0,confirmation:"synthetic-lab-only"});
 const before=await a.view(auditDate);
 now+=299;x.advance(299);assert.deepEqual(await a.view(auditDate),before);
 document.dispatchEvent(new Event("keydown")); // untrusted event cannot reset idle
 now++;x.advance(1);await assert.rejects(a.view(auditDate),/authorization/);await assert.rejects(a.view(auditDate),/locked/);
 a=await open("unlock");assert.deepEqual(await a.view(auditDate),before);
 document.visibilityState="hidden";document.dispatchEvent(new Event("visibilitychange"));
 await assert.rejects(a.view(auditDate),/locked/);
 await assert.rejects(open("unlock"),/authorization/);
 document.visibilityState="visible";a=await open("unlock");assert.deepEqual(await a.view(auditDate),before);
 window.dispatchEvent(new Event("offline"));await assert.rejects(a.view(auditDate),/locked/);
 a=await open("unlock");window.dispatchEvent(new Event("pagehide"));await assert.rejects(a.view(auditDate),/locked/);
 a=await open("unlock");assert.deepEqual(await a.view(auditDate),before);
 now--;await assert.rejects(a.view(auditDate),/authorization/);assert.equal(count(x.d),0);
});
test("F5.3.5b: server rejects a strict binding from a different same-profile session before ledger mutation",async t=>{
 const x=await setup(t),a=await x.login("daniel"),b=await x.login("daniel");
 const session=async cookie=>(await x.call("/auth/session","GET",cookie,{"X-OLO-Session-Policy":"strict-encrypted-lab"})).json();
 const aa=await session(a.cookie),bb=await session(b.cookie);assert.notEqual(aa.sessionBinding,bb.sessionBinding);
 const h={"X-OLO-Expected-Profile":"daniel","X-OLO-Session-Binding":aa.sessionBinding,"Content-Type":"application/json","X-OLO-Parent-Revision":"0","X-OLO-Operation-Id":"synthetic-binding-test-01"};
 assert.equal((await x.call("/api/v1/lab/ledger","PUT",b.cookie,h,raw(1))).status,401);
 assert.equal(count(x.d),0);
 assert.equal((await x.call("/api/v1/lab/ledger","PUT",a.cookie,h,raw(1))).status,201);
 assert.equal(count(x.d),1);assert.equal(count(x.g),0);assert.equal(count(x.p),0);
});

test("F5.4: same-profile migration evidence preserves every field, compares supplied financial controls, never authorizes import",async t=>{
 const x=await setup(t);
 for(const profile of ["daniel","glory"]){
  const login=await x.login(profile),client=signedClient(x,t,new IDBFactory(),login.cookie),copy=await verifiedSyntheticCopy(client,profile);
  const m=createLegacyMigration({profile,authorize:client.authorize,backup:S});
  const args={file:copy.file,password:copy.password,sourceProfile:profile,sourceScope:"production",confirmed:true,asOf:auditDate,expectedSourceSHA256:copy.report.sourceSHA256,expectedSourceBackupId:copy.report.sourceBackupId,labFile:copy.labFile,labPassword:copy.labPassword,expectedLabId:copy.id,confirmation:"review-migration-evidence-only"};
  const no=await m.reviewAcceptance(args);assert.equal(no.status,"observations_required");assert(no.modules.every(r=>r.exact&&!r.financialParityVerified));assert.equal(no.privateImportAllowed,false);
  const d=profile==="daniel",observations={profile,asOf:auditDate,sourceSHA256:copy.report.sourceSHA256,operatingBalanceCRC:d?95000:190000,budgetActualCRC:[{period:"p",categoryId:"food",amountCRC:d?5000:10000}],counts:copy.report.counts,payDays:d?{first:14,second:28}:{first:15,second:30},displayCurrency:d?"CRC":"USD"};
  const yes=await m.reviewAcceptance({...args,observations});assert.equal(yes.status,"observations_matched");assert(yes.controls.every(r=>r.status==="matched"));assert.equal(yes.observationProvenanceVerified,false);assert.equal(yes.financialParityVerified,false);assert.equal(yes.releaseAllowed,false);
  assert(yes.modules.find(r=>r.module==="other").fields.some(r=>r.field==="opaque"&&r.exact));
  const mismatch=await m.reviewAcceptance({...args,observations:{...observations,operatingBalanceCRC:0,budgetActualCRC:[]}});
  assert.equal(mismatch.status,"financial_review_required");assert.equal(mismatch.controls.find(r=>r.name==="operatingBalanceCRC").status,"mismatch");assert.equal(mismatch.controls.find(r=>r.name==="budgetActualCRC").status,"mismatch");
  await assert.rejects(m.reviewAcceptance({...args,observations:{...observations,profile:d?"glory":"daniel"}}),/Observation identity/);
  await assert.rejects(m.reviewAcceptance({...args,observations:{...observations,budgetActualCRC:[...observations.budgetActualCRC,...observations.budgetActualCRC]}}),/Duplicate/);
  const changed=JSON.parse(copy.raw);changed.movements[0].amount++;
  const altered=await S.prepare({raw:JSON.stringify(changed),password:copy.labPassword,profile,scope:"lab"});
  await assert.rejects(m.reviewAcceptance({...args,labFile:new File([altered.text],altered.id),expectedLabId:altered.id}),/differs/);
 }
 assert.equal(count(x.d),0);assert.equal(count(x.g),0);assert.equal(count(x.p),0);
});

test("Foundation integrated synthetic host: exact package, security headers, strict session and profile isolation",async t=>{
 const x=await setup(t);
 const {buildSyntheticLabAssets}=require("../foundation/app/scripts/build-synthetic-lab.cjs");
 const {createSyntheticLabHost}=await import("../src/foundation/runtime/synthetic-lab-host.mjs");
 const assets=buildSyntheticLabAssets({origin,productionOrigin}),options={...x.opts,assets,expectedDigest:assets.digest,confirmation:"compose-synthetic-lab-only"};
 const host=await createSyntheticLabHost(options);
 assert.equal(host.deployAllowed,false);assert.equal(host.digest,assets.digest);
 const call=(route,method="GET",cookie="",extra={},body)=>host.fetch(new Request(origin+route,{method,headers:{origin,cookie,...extra},body}));
 const page=await call("/");assert.equal(page.status,200);assert.equal(page.headers.get("X-OLO-Package-SHA256"),assets.digest);
 assert.equal(await page.text(),assets.get(origin+"/").body);assert.match(page.headers.get("Content-Security-Policy"),/script-src 'self'/);assert.match(page.headers.get("Cache-Control"),/no-store/);
 assert.equal(await (await call("/","HEAD")).text(),"");assert.equal((await call("/","POST")).status,405);
 for(const route of ["/.git/config","/.env","/index.html","/?x=1","/api/v1/production/ledger"])assert.equal((await call(route)).status,404);
 assert.equal((await host.fetch(new Request(productionOrigin+"/"))).status,404);
 const {cookie}=await x.login("daniel");
 const session=await call("/auth/session","GET",cookie,{"X-OLO-Session-Policy":"strict-encrypted-lab"}),actor=await session.json();
 assert.equal(actor.profile,"daniel");assert.equal((await call("/api/v1/lab/ledger","GET",cookie,{"X-OLO-Expected-Profile":"daniel"})).status,403);
 const headers={"X-OLO-Expected-Profile":"daniel","X-OLO-Session-Binding":actor.sessionBinding};
 assert.equal((await call("/api/v1/lab/ledger","GET",cookie,{...headers,"X-OLO-Expected-Profile":"glory"})).status,403);
 const c=await x.open();await stage(c,123,"synthetic-host-operation");
 const tr=createTransport({origin,profile:"daniel",scope:"lab",fetcher:(url,init)=>{const h=new Headers(init.headers);h.set("cookie",cookie);h.set("origin",origin);h.set("X-OLO-Session-Binding",actor.sessionBinding);return host.fetch(new Request(url,{...init,headers:h}))}});
 assert.equal((await syncOnce({cache:c,transport:tr})).status,"synced");assert.equal(count(x.d),1);assert.equal(count(x.g),0);assert.equal(count(x.p),0);
 assert.equal((await call("/auth/logout","POST",cookie)).status,200);assert.equal((await call("/api/v1/lab/ledger","GET",cookie,headers)).status,401);
 await assert.rejects(createSyntheticLabHost({...options,expectedDigest:"0".repeat(64)}),/digest mismatch/);
 await assert.rejects(createSyntheticLabHost({...options,assets:{...assets,get:url=>{const a=assets.get(url);return a&&url===origin+"/"?{...a,body:a.body+"changed"}:a}}}),/bytes mismatch/);
 await assert.rejects(createSyntheticLabHost({...options,origin:"https://example.com"}),/Synthetic HTTPS/);
});

test("V20: Daniel-only Lab refuses unregistered Glory login and cross-profile ledger access",async t=>{
 const x=await setup(t,{subjects:{daniel:subjects.daniel},allowDanielOnly:true});
 const bad=await x.login("glory");assert.equal(bad.response.status,403);assert.equal(bad.cookie,undefined);
 const good=await x.login("daniel");assert.equal(good.response.status,303);assert(good.cookie);
 assert.equal((await x.call("/api/v1/lab/ledger","GET",good.cookie,{"X-OLO-Expected-Profile":"glory"})).status,403);
 assert.equal(count(x.g),0);assert.equal(count(x.p),0);
});
