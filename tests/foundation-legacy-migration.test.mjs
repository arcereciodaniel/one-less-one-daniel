import {test} from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {createLegacyMigration} from "../foundation/app/src/profile/legacy-migration.mjs";
const require=createRequire(import.meta.url),backup=require("../src/foundation/backup-storage.js");
const password="synthetic source password",labPassword="synthetic Lab review password",asOf="2026-12-03";
function fixture(profile){
 const data={version:6.2,categorySchemaVersion:1,incomeSchemaVersion:1,settings:{payDays:profile==="glory"?{first:15,second:30}:{first:14,second:28},displayCurrency:profile==="glory"?"USD":"CRC",fxBuy:490,fxSell:510},periods:[{key:"p",date:"2026-11-28",fortnight:1,budgetMonth:"2026-12",quarter:"2026-T4",opening:100000,categoryBudgets:{food:20000}}],categories:[{id:"food",name:"Supermercado",type:"Gasto",active:true}],movements:[{id:"m1",date:"2026-12-01",period:"p",type:"Gasto",amount:10,currency:"USD",fxDate:"2026-12-01",fxBuy:480,fxSell:500,categoryId:"food",seq:1,originalPayPeriod:"previous"}],debts:[],reserves:[],reserveMovements:[],reconciliations:[],sharedCharges:[],sharedChargeGroups:[],receivableRecurring:[],unknown:{keep:"保留",zero:0,empty:null}};
 if(profile==="daniel")Object.assign(data,{projects:[{id:"synthetic-project",name:"Test"}],projectLinks:[],projectPlans:[],debtTypes:[]});
 return data;
}
async function setup(profile="daniel",data=fixture(profile),scope="production"){
 let actor=profile;
 const migration=createLegacyMigration({profile,authorize:async()=>actor?{profile:actor,scopes:["lab"]}:null,backup});
 const raw=JSON.stringify(data,null,2)+"\n",p=await backup.prepare({raw,password,profile,scope});
 const file=new File([p.text],p.id),args={file,password,sourceProfile:profile,sourceScope:"production",confirmed:true,asOf};
 return {migration,args,raw,actor:v=>actor=v};
}
async function exportCopy(x){
 const report=await x.migration.review(x.args);
 const args={...x.args,labPassword,confirmation:"export-lab-review-copy",expectedSourceSHA256:report.sourceSHA256,expectedSourceBackupId:report.sourceBackupId};
 const copy=await x.migration.prepareReviewCopy(args);
 return {report,copy,args,labFile:new File([copy.text],copy.id)};
}
for(const profile of ["daniel","glory"])test("F4.2: "+profile+" encrypted source-to-Lab review preserves exact bytes and optional fields",async()=>{
 const x=await setup(profile),{report,copy,args,labFile}=await exportCopy(x);
 assert.equal(report.status,"copy_review_ready");assert.equal(report.financialReview.operatingBalance.evidenceCRC,95000);
 assert.equal(report.counts.movements,1);assert.equal(report.counts.projects,profile==="daniel"?1:null);
 assert.deepEqual(report.preferences.payDays,fixture(profile).settings.payDays);
 assert.equal(copy.verified,false);assert(!copy.text.includes("Supermercado"));assert.equal(copy.uploadAllowed,false);
 const verified=await x.migration.verifyReviewCopy({...args,labFile,expectedLabId:copy.id});
 assert.equal(verified.exactBytes,true);assert.equal(verified.sourceSHA256,verified.copySHA256);assert.equal(verified.restoreAllowed,false);
 const recovered=await backup.verifyFile({file:labFile,password:labPassword,profile,scope:"lab",expectedId:copy.id});
 assert.equal(recovered.raw,x.raw);assert.equal(JSON.parse(recovered.raw).movements[0].originalPayPeriod,"previous");
 assert.equal(verified.independent,false);
});
test("F4.2: old schema, later-version overlays and duplicate IDs are blocked rather than normalized",async()=>{
 for(const [patch,code] of [[{version:1.3},"unsupported_schema"],[{v16AssignmentOverlay:{added:[],replacements:[]}},"later_version_field"],[{movements:[fixture("daniel").movements[0],fixture("daniel").movements[0]]},"missing_or_duplicate_id"]]){
  const x=await setup("daniel",{...fixture("daniel"),...patch}),r=await x.migration.review(x.args);
  assert.equal(r.status,"incompatible");assert(r.issues.some(i=>i.code===code));
  await assert.rejects(x.migration.prepareReviewCopy({...x.args,labPassword,confirmation:"export-lab-review-copy",expectedSourceSHA256:r.sourceSHA256,expectedSourceBackupId:r.sourceBackupId}),/incompatible/);
 }
});
test("F4.2: missing historical quote flagged, not repaired, exact review copy allowed without restore approval",async()=>{
 const l=fixture("glory");delete l.movements[0].fxSell;const x=await setup("glory",l),{report,copy,labFile,args}=await exportCopy(x);
 assert.equal(report.status,"financial_review_required");assert.equal(report.financialReview.operatingBalance.evidenceCRC,null);assert(report.financialReview.findings.some(f=>f.code==="missing_historical_fx"));
 const v=await x.migration.verifyReviewCopy({...args,labFile,expectedLabId:copy.id});assert.equal(v.restoreAllowed,false);
 const recovered=await backup.verifyFile({file:labFile,password:labPassword,profile:"glory",scope:"lab",expectedId:copy.id});assert.equal(recovered.raw,x.raw);
});
test("F4.2: profile, scope, authorization and explicit confirmation cannot be bypassed",async()=>{
 const x=await setup("daniel");
 await assert.rejects(x.migration.review({...x.args,sourceProfile:"glory"}),/same-profile/);
 await assert.rejects(x.migration.review({...x.args,sourceScope:"lab"}),/same-profile/);
 await assert.rejects(x.migration.review({...x.args,confirmed:false}),/same-profile/);
 const g=await setup("glory");await assert.rejects(x.migration.review({...x.args,file:g.args.file}));
 const lab=await setup("daniel",fixture("daniel"),"lab");await assert.rejects(x.migration.review({...x.args,file:lab.args.file}));
 await assert.rejects(x.migration.review({...x.args,password:"wrong password"}));
 x.actor("glory");await assert.rejects(x.migration.review(x.args),/authorization/);
});
test("F4.2: re-review detects changed source and rejects nonidentical encrypted target",async()=>{
 const x=await setup(),{copy,args}=await exportCopy(x);
 await assert.rejects(x.migration.prepareReviewCopy({...args,expectedSourceSHA256:"0".repeat(64)}),/changed/);
 const replacement=await backup.prepare({raw:JSON.stringify({...fixture("daniel"),extra:1}),password:labPassword,profile:"daniel",scope:"lab"});
 await assert.rejects(x.migration.verifyReviewCopy({...args,labFile:new File([replacement.text],replacement.id),expectedLabId:replacement.id}),/differs/);
 await assert.rejects(x.migration.prepareReviewCopy({...args,confirmation:false}),/confirmation/);
 assert.equal(copy.uploadAllowed,false);
});
