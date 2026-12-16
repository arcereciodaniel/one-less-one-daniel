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
