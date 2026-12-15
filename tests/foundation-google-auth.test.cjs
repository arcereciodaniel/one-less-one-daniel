"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),{DatabaseSync}=require("node:sqlite"),fs=require("node:fs"),path=require("node:path");
const origin="https://olo.invalid",clientId="synthetic.apps.googleusercontent.com",subjects={daniel:"synthetic-daniel-sub",glory:"synthetic-glory-sub"};
const schema=fs.readFileSync(path.join(__dirname,"../src/foundation/auth/migrations/0001_auth.sql"),"utf8");
const b64=x=>Buffer.from(x).toString("base64url");
const kp=crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
async function setup(t,options={}){
 const {authStore}=await import("../src/foundation/auth/auth-store.mjs"),{createGoogleAuth}=await import("../src/foundation/auth/google-auth.mjs");
 const d=new DatabaseSync(":memory:");d.exec(schema);t.after(()=>d.close());
 const db={prepare(sql){return {bind(...args){return {async first(){return d.prepare(sql).get(...args)??null},async run(){d.prepare(sql).run(...args);return {success:true}}}}}}};
 let now=1796300000,nonce="",calls=[],claimsExtra={},badSignature=false,headerExtra={};
 const {publicKey,privateKey}=await kp,jwk={...await crypto.subtle.exportKey("jwk",publicKey),kid:"test-key",alg:"RS256",use:"sig"};
 async function jwt(){
  const h=b64(JSON.stringify({alg:"RS256",kid:"test-key",...headerExtra})),p=b64(JSON.stringify({iss:"https://accounts.google.com",aud:clientId,sub:subjects.daniel,nonce,iat:now,exp:now+3600,...claimsExtra}));
  const sig=Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5",privateKey,Buffer.from(h+"."+p)));if(badSignature)sig[0]^=1;
  return h+"."+p+"."+b64(sig);
 }
 const fetcher=async(url,init)=>{calls.push({url,init});assert.equal(init.redirect,"error");if(url==="https://oauth2.googleapis.com/token")return Response.json({id_token:await jwt(),access_token:"never-persist-this"});if(url==="https://www.googleapis.com/oauth2/v3/certs")return Response.json({keys:[jwk]});throw Error("unexpected endpoint")};
 const auth=createGoogleAuth({origin,clientId,clientSecret:"synthetic-client-secret",subjects,store:authStore(db),fetcher,clock:()=>now,...options});
 const call=(route,method="GET",cookies="",from=origin)=>auth.handle(new Request(origin+route,{method,headers:{cookie:cookies,origin:from}}));
 async function start(){const r=await call("/auth/google/start","POST");assert.equal(r.status,303);const u=new URL(r.headers.get("location"));nonce=u.searchParams.get("nonce");return {r,u,browser:r.headers.getSetCookie()[0].split(";")[0],state:u.searchParams.get("state")}}
 const callback=(s,browser=s.browser)=>call("/auth/google/callback?code=synthetic-code&state="+s.state,"GET",browser);
 return {d,auth,call,start,callback,calls,advance:n=>now+=n,claims:x=>claimsExtra=x,breakSignature:()=>badSignature=true,header:x=>headerExtra=x};
}
test("Google auth: complete signed code flow, PKCE, cookie flags, stable allowlist and hashed session",async t=>{
 const x=await setup(t),s=await x.start();
 assert.equal(s.u.origin,"https://accounts.google.com");assert.equal(s.u.searchParams.get("scope"),"openid");assert.equal(s.u.searchParams.get("code_challenge_method"),"S256");
 assert.match(s.r.headers.getSetCookie()[0],/Secure; HttpOnly; SameSite=Lax/);
 const r=await x.callback(s);assert.equal(r.status,303);assert.equal(r.headers.get("location"),origin+"/");
 const cookie=r.headers.getSetCookie().find(c=>c.startsWith("__Host-olo_session=")).split(";")[0];
 assert.equal(x.calls[0].init.body.get("code_verifier").length,43);
 const actual=b64(await crypto.subtle.digest("SHA-256",Buffer.from(x.calls[0].init.body.get("code_verifier"))));assert.equal(actual,s.u.searchParams.get("code_challenge"));
 assert.deepEqual(await x.auth.authenticate(new Request(origin+"/api/v1/lab/ledger",{headers:{cookie}})),{profile:"daniel",scopes:["production","lab"]});
 const stored=x.d.prepare("SELECT * FROM olo_session").get();assert.equal(stored.token_hash.length,64);assert(!cookie.includes(stored.token_hash));assert(!JSON.stringify(stored).includes("never-persist-this"));
 assert.equal(x.d.prepare("SELECT count(*) n FROM olo_login_challenge").get().n,0);
 assert.equal((await x.callback(s)).status,403);
});
test("Google auth: foreign account, wrong issuer/audience/nonce, expired token and tampered signature denied",async t=>{
 for(const extra of [{sub:"unauthorized"},{iss:"https://evil.invalid"},{aud:"other"},{azp:"other"},{nonce:"wrong"},{exp:1}]){
  const x=await setup(t);const s=await x.start();x.claims(extra);assert.equal((await x.callback(s)).status,403);assert.equal(x.d.prepare("SELECT count(*) n FROM olo_session").get().n,0);
 }
 const x=await setup(t),s=await x.start();x.breakSignature();assert.equal((await x.callback(s)).status,403);
 const y=await setup(t),q=await y.start();y.header({alg:"none"});assert.equal((await y.callback(q)).status,403);
});
test("Google auth: wrong browser, missing state, expired challenge and cross-origin initiation denied",async t=>{
 const x=await setup(t),s=await x.start();
 assert.equal((await x.callback(s,"__Host-olo_login="+"a".repeat(43))).status,403);assert.equal(x.calls.length,0);
 assert.equal((await x.call("/auth/google/callback?code=x","GET",s.browser)).status,403);
 assert.equal((await x.call("/auth/google/start","POST","","https://evil.invalid")).status,403);
 x.advance(301);assert.equal((await x.callback(s)).status,403);assert.equal(x.calls.length,0);
});
test("Google auth: atomic single-use challenge prevents concurrent callback replay",async t=>{
 const x=await setup(t),s=await x.start(),rs=await Promise.all([x.callback(s),x.callback(s)]);
 assert.deepEqual(rs.map(r=>r.status).sort(),[303,403]);assert.equal(x.d.prepare("SELECT count(*) n FROM olo_session").get().n,1);
});
test("Google auth: Glory mapping, session expiry, revocation and CSRF logout",async t=>{
 const x=await setup(t),s=await x.start();x.claims({sub:subjects.glory});const r=await x.callback(s);
 const cookie=r.headers.getSetCookie().find(c=>c.startsWith("__Host-olo_session=")).split(";")[0];
 assert.deepEqual(await (await x.call("/auth/session","GET",cookie)).json(),{profile:"glory"});
 assert.equal((await x.call("/auth/logout","POST",cookie,"https://evil.invalid")).status,403);
 assert.equal((await x.call("/auth/logout","POST",cookie)).status,200);
 assert.equal((await x.call("/auth/session","GET",cookie)).status,401);
 const q=await x.start(),z=await x.callback(q),newCookie=z.headers.getSetCookie().find(c=>c.startsWith("__Host-olo_session=")).split(";")[0];
 x.advance(28801);assert.equal((await x.call("/auth/session","GET",newCookie)).status,401);
});
test("Google auth: configuration rejects shared subjects and missing secret; duplicate session cookies fail closed",async t=>{
 const {createGoogleAuth}=await import("../src/foundation/auth/google-auth.mjs");
 assert.throws(()=>createGoogleAuth({origin,clientId,clientSecret:"",subjects}),/configuration/);
 const x=await setup(t),s=await x.start(),r=await x.callback(s),c=r.headers.getSetCookie().find(v=>v.startsWith("__Host-olo_session=")).split(";")[0];
 assert.equal((await x.call("/auth/session","GET",c+"; "+c)).status,401);
});

test("V20: explicit Daniel-only configuration denies Glory and unknown subjects, including old sessions",async t=>{
 const only={daniel:subjects.daniel};
 await assert.rejects(setup(t,{subjects:only}),/configuration/);
 for(const glory of ["",null," ",subjects.daniel])await assert.rejects(setup(t,{subjects:{...only,glory},allowDanielOnly:true}),/configuration/);
 const x=await setup(t,{subjects:only,allowDanielOnly:true});
 const s=await x.start(),r=await x.callback(s);
 assert.equal(r.status,303);
 const cookie=r.headers.getSetCookie().find(c=>c.startsWith("__Host-olo_session=")).split(";")[0];
 assert.deepEqual(await (await x.call("/auth/session","GET",cookie)).json(),{profile:"daniel"});
 for(const sub of [subjects.glory,"foreign"]){const q=await x.start();x.claims({sub});assert.equal((await x.callback(q)).status,403)}
 assert.equal(x.d.prepare("SELECT count(*) n FROM olo_session").get().n,1);
 x.d.prepare("UPDATE olo_session SET profile='glory', subject=?").run(subjects.glory);
 assert.equal((await x.call("/auth/session","GET",cookie)).status,401);
});
