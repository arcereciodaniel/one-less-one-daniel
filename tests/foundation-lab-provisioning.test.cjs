"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),{DatabaseSync}=require("node:sqlite"),{prepareProvisioning}=require("../scripts/foundation/prepare-lab-provisioning.cjs");
const input={inventory:{workersPlan:"free",d1Plan:"free",databases:[],workerNames:[]},productionOrigins:["https://daniel.example.com","https://glory.example.com"],workersSubdomain:"synthetic-account"};
test("Lab provisioning: produces three distinct empty database schemas without network or deployment",()=>{
 const a=prepareProvisioning(input),b=prepareProvisioning(input);assert.deepEqual(a,b);
 assert.equal(a.deployAllowed,false);assert.equal(a.providerAccountVerified,false);assert.equal(a.privateImportAllowed,false);
 assert.equal(a.databaseSlotsAfter,3);assert.equal(a.oauthRedirect,a.origin+"/auth/google/callback");
 assert.deepEqual(a.resources.map(x=>x.binding),["OLO_AUTH_LAB","OLO_DANIEL_LAB","OLO_GLORY_LAB"]);
 for(const r of a.resources){
  const db=new DatabaseSync(":memory:");try{db.exec("PRAGMA foreign_keys=ON;"+r.sql);
  if(r.role==="auth"){assert.equal(db.prepare("SELECT environment FROM olo_auth_identity").get().environment,"lab")}
  else{const i=db.prepare("SELECT profile,environment FROM olo_database_identity").get();assert.equal(i.profile,r.role);assert.equal(i.environment,"lab");assert.equal(db.prepare("SELECT count(*) n FROM olo_ledger_revision").get().n,0)}
  assert.throws(()=>db.exec(r.sql));
  }finally{db.close()}
 }
});
test("Lab provisioning: rejects paid, occupied, underspecified or exhausted account inventory",()=>{
 const bad=[{...input,inventory:{...input.inventory,workersPlan:"paid"}},{...input,inventory:{...input.inventory,workerNames:["olo-foundation-lab"]}},{...input,inventory:{...input.inventory,databases:[{name:"olo-foundation-lab-auth",id:"00000000-0000-4000-8000-000000000001"}]}},{...input,inventory:{...input.inventory,databases:Array.from({length:8},(_,i)=>({name:"existing-"+i,id:"00000000-0000-4000-8000-"+String(i).padStart(12,"0")}))}},{...input,productionOrigins:[]},{...input,workersSubdomain:"bad.example.com"}];
 for(const v of bad)assert.throws(()=>prepareProvisioning(v));
});
