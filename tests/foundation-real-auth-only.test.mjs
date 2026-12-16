import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {authOnlyBundle} from "../scripts/foundation/build-auth-only.mjs";
import {createRealLabAuthOnly} from "../src/foundation/runtime/real-lab-auth-only.mjs";
const origin="https://olo-foundation-lab.one-less-one-rastro.workers.dev",secret="a".repeat(64);
function setup(t,fetcher=async()=>{throw Error("No live Google calls in test")}){
 const db=new DatabaseSync(":memory:");t.after(()=>db.close());
 for(const f of ["0001_auth.sql","0002_lab_identity.sql"])db.exec(readFileSync(new URL("../src/foundation/auth/migrations/"+f,import.meta.url),"utf8"));
 db.exec("INSERT INTO olo_auth_identity VALUES(1,'lab',1)");
 const wrap=(sql,args=[])=>({bind(...a){return wrap(sql,a)},async first(){return db.prepare(sql).get(...args)??null},async run(){db.prepare(sql).run(...args);return {success:true}}});
 const noFinance={prepare(){throw Error("Financial database must not be accessed")}};
 const env={OLO_AUTH_LAB:{prepare:wrap},OLO_DANIEL_LAB:noFinance,OLO_GLORY_LAB:{...noFinance},OLO_GOOGLE_CLIENT_ID:"synthetic.apps.googleusercontent.com",OLO_GOOGLE_CLIENT_SECRET:"synthetic",OLO_GOOGLE_SUB_DANIEL:"synthetic-daniel",OLO_LAB_DIAGNOSTIC_TOKEN:secret};
 const worker=createRealLabAuthOnly({fetcher});
 const call=(path,init={},e=env)=>worker.fetch(new Request(origin+path,init),e);
 const start=(key,from=origin,e=env)=>call("/auth/google/start",{method:"POST",headers:{origin:from,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({key})},e);
 return {db,env,call,start};
}
test("V20 real auth-only bundle is exact and contains no ledger API",()=>{const bundled=readFileSync(new URL("../foundation/worker/auth-only.mjs",import.meta.url),"utf8");assert.equal(bundled,authOnlyBundle());assert(!bundled.includes("/api/v1/"));assert(!bundled.includes("console.log"))});
test("V20 auth-only pilot blocks all finance routes and unapproved origins",async t=>{const x=setup(t);for(const method of ["GET","PUT","POST"])for(const scope of ["lab","production"])assert.equal((await x.call("/api/v1/"+scope+"/ledger",{method})).status,404);assert.equal((await x.call("/auth/session")).status,401);assert.equal((await x.call("/")).status,200);assert.equal((await x.call("/?x=1")).status,404);assert.equal((await x.call("/",{},{...x.env,OLO_GOOGLE_SUB_GLORY:"synthetic-glory"})).status,503);assert.equal((await x.call("/",{},{...x.env,PRODUCTION_DB:{}})).status,503)});
test("V20 auth-only start requires private token, same origin and Lab identity",async t=>{const x=setup(t);assert.equal((await x.start("b".repeat(64))).status,403);assert.equal((await x.start(secret,"https://wrong.invalid")).status,403);assert.equal(x.db.prepare("SELECT count(*) n FROM olo_login_challenge").get().n,0);const r=await x.start(secret);assert.equal(r.status,303);assert.equal(new URL(r.headers.get("location")).searchParams.get("scope"),"openid");assert(!r.headers.get("location").includes(secret));assert.equal(x.db.prepare("SELECT count(*) n FROM olo_login_challenge").get().n,1);assert.equal((await x.call("/auth/google/callback?error=access_denied")).status,403);x.db.exec("DROP TRIGGER olo_auth_identity_no_delete; DELETE FROM olo_auth_identity");assert.equal((await x.start(secret)).status,503)});

test("V20 login document preserves same-origin form Origin but auth responses suppress referrer",async t=>{
 const x=setup(t),page=await x.call("/");
 assert.equal(page.headers.get("referrer-policy"),"same-origin");
 assert.equal((await x.start(secret,"null")).status,403);
 assert.equal((await x.start(secret,"")).status,403);
 assert.equal(x.db.prepare("SELECT count(*) n FROM olo_login_challenge").get().n,0);
 const r=await x.start(secret);assert.equal(r.status,303);assert.equal(r.headers.get("referrer-policy"),"no-referrer");
 assert.equal((await x.call("/auth/google/callback?error=access_denied")).headers.get("referrer-policy"),"no-referrer");
});

test("V20 real Lab provider uses compatible manual redirect mode and fails closed on every redirect",async t=>{
 for(const status of [300,301,302,303,304,307,308]){
  let calls=0;
  const x=setup(t,async(url,init)=>{
   calls++;assert.equal(url,"https://oauth2.googleapis.com/token");assert.equal(init.redirect,"manual");
   return new Response(null,{status,headers:{Location:"https://unapproved.invalid/"}});
  });
  const start=await x.start(secret);assert.equal(start.status,303);
  const state=new URL(start.headers.get("location")).searchParams.get("state");
  const cookie=start.headers.getSetCookie()[0].split(";")[0];
  const result=await x.call("/auth/google/callback?code=synthetic&state="+state,{headers:{cookie}});
  assert.equal(result.status,403);assert.equal(calls,1);
  assert.equal(x.db.prepare("SELECT count(*) n FROM olo_session").get().n,0);
  assert.equal(x.db.prepare("SELECT count(*) n FROM olo_login_challenge").get().n,0);
 }
});

test("V20 dual-profile Lab configuration requires explicit mode and distinct subjects",async t=>{
 const x=setup(t);
 for(const env of [{...x.env,OLO_LAB_AUTH_MODE:"invalid"},{...x.env,OLO_LAB_AUTH_MODE:"dual-profile"},{...x.env,OLO_LAB_AUTH_MODE:"dual-profile",OLO_GOOGLE_SUB_GLORY:x.env.OLO_GOOGLE_SUB_DANIEL},{...x.env,OLO_GOOGLE_SUB_GLORY:"synthetic-glory"}])assert.equal((await x.call("/",{},env)).status,503);
 const dual={...x.env,OLO_LAB_AUTH_MODE:"dual-profile",OLO_GOOGLE_SUB_GLORY:"synthetic-glory"};
 assert.equal((await x.call("/",{},dual)).status,200);assert.equal((await x.call("/auth/session",{},dual)).status,401);
 assert.equal((await x.call("/api/v1/lab/ledger",{},dual)).status,404);
});
test("V20 real auth-only dual-profile signed login, profile labels, isolation and independent logout",async t=>{
 const enc=new TextEncoder(),b64=x=>Buffer.from(x).toString("base64url");
 const {privateKey,publicKey}=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
 const jwk={...await crypto.subtle.exportKey("jwk",publicKey),kid:"synthetic-dual",alg:"RS256",use:"sig"};
 let nonce,subject;
 const x=setup(t,async(url,init)=>{
  assert.equal(init.redirect,"manual");
  if(url==="https://www.googleapis.com/oauth2/v3/certs")return Response.json({keys:[jwk]});
  assert.equal(url,"https://oauth2.googleapis.com/token");
  const now=Math.floor(Date.now()/1000),h=b64(JSON.stringify({alg:"RS256",kid:jwk.kid})),p=b64(JSON.stringify({iss:"https://accounts.google.com",aud:x.env.OLO_GOOGLE_CLIENT_ID,sub:subject,nonce,iat:now,exp:now+3600}));
  const sig=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",privateKey,enc.encode(h+"."+p));return Response.json({id_token:h+"."+p+"."+b64(sig)});
 });
 const dual={...x.env,OLO_LAB_AUTH_MODE:"dual-profile",OLO_GOOGLE_SUB_GLORY:"synthetic-glory"};
 async function login(sub,env=dual){subject=sub;const start=await x.start(secret,origin,env);assert.equal(start.status,303);const url=new URL(start.headers.get("location"));nonce=url.searchParams.get("nonce");const cookie=start.headers.getSetCookie()[0].split(";")[0];return x.call("/auth/google/callback?code=synthetic&state="+url.searchParams.get("state"),{headers:{cookie}},env)}
 const sessions=[];
 for(const [sub,profile,label] of [[dual.OLO_GOOGLE_SUB_DANIEL,"daniel","Daniel"],[dual.OLO_GOOGLE_SUB_GLORY,"glory","Gloriana"]]){
  const result=await login(sub);assert.equal(result.status,303);
  const cookie=result.headers.getSetCookie().find(c=>c.startsWith("__Host-olo_session=")).split(";")[0];sessions.push(cookie);
  assert.deepEqual(await (await x.call("/auth/session",{headers:{cookie}},dual)).json(),{profile});
  assert.match(await (await x.call("/",{headers:{cookie}},dual)).text(),new RegExp("Sesión de "+label+" verificada"));
  for(const scope of ["lab","production"])assert.equal((await x.call("/api/v1/"+scope+"/ledger",{headers:{cookie}},dual)).status,404);
 }
 assert.equal((await login("unapproved")).status,403);assert.equal((await login(dual.OLO_GOOGLE_SUB_GLORY,x.env)).status,403);
 assert.equal((await x.call("/auth/session",{headers:{cookie:sessions[1]}},x.env)).status,401);
 assert.equal((await x.call("/auth/logout",{method:"POST",headers:{origin,cookie:sessions[0]}},dual)).status,303);
 assert.equal((await x.call("/auth/session",{headers:{cookie:sessions[0]}},dual)).status,401);
 assert.deepEqual(await (await x.call("/auth/session",{headers:{cookie:sessions[1]}},dual)).json(),{profile:"glory"});
});
