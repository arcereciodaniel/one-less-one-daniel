// F4.2: review-only migration from a verified, same-profile encrypted source.
 // No localStorage access, no write to active ledger, no upload or automatic merge.
import {createProfileContext,describeLegacyImport,resolveProfilePreferences} from "./profile-context.mjs";
import {auditFinancialLedger} from "../engine/financial-audit.mjs";
const MAX=2*1024*1024,enc=new TextEncoder();
const object=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const requireOK=(ok,msg)=>{if(!ok)throw Error(msg)};
const hash=async raw=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(raw))),b=>b.toString(16).padStart(2,"0")).join("");
const dateOK=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+"T00:00:00Z"))&&new Date(s+"T00:00:00Z").toISOString().slice(0,10)===s;
const REQUIRED=["periods","movements","debts","categories","reserves"];
const OPTIONAL=["reconciliations","reserveMovements","sharedCharges","sharedChargeGroups","receivableRecurring","movementTemplates","movementAudit","projects","projectLinks","projectPlans","debtTypes"];
const validId=x=>typeof x==="string"&&x.trim().length>0;
function inspectStructure(data){
 const issues=[],counts={};
 const add=(code,collection)=>issues.push({code,collection});
 if(!object(data)||data.version!==6.2){add("unsupported_schema","ledger");return {issues,counts}}
 if(!object(data.settings))add("missing_configuration","settings");
 for(const k of ["categorySchemaVersion","incomeSchemaVersion"])if(data[k]!==1)add("schema_requires_review",k);
 for(const k of [...REQUIRED,...OPTIONAL]){
  if(!Object.hasOwn(data,k)&&OPTIONAL.includes(k)){counts[k]=null;continue}
  const rows=data[k];
  if(!Array.isArray(rows)||!rows.every(object)){add("invalid_collection",k);continue}
  counts[k]=rows.length;
  if(["movementAudit","movementTemplates","receivableRecurring","projectLinks","projectPlans","debtTypes"].includes(k))continue;
  const ids=new Set();
  for(const r of rows){
   const id=k==="periods"?r.key:r.id;
   if(!validId(id)||ids.has(id)){add("missing_or_duplicate_id",k);break}
   ids.add(id);
  }
 }
 if(Array.isArray(data.periods)){
  if(!data.periods.length)add("no_periods","periods");
  if(data.periods.some(p=>!object(p)||!dateOK(p.date)||![1,2].includes(Number(p.fortnight))||p.periodKind==="flexible"))add("incompatible_period","periods");
 }
 if(Array.isArray(data.movements)&&data.movements.some(m=>!object(m)||!dateOK(m.date)||!validId(m.type)||!["CRC","USD"].includes(m.currency)||!(typeof m.amount==="number"||typeof m.amount==="string"&&m.amount.trim())||!Number.isFinite(Number(m.amount))||Number(m.amount)<0))add("invalid_movement","movements");
 // Same numeric schema does not imply same budget semantics.
 for(const k of Object.keys(data))if(/^(?:v1[5-9]|v[2-9]\d|flexBudgets|livingBudgets)/i.test(k))add("later_version_field",k);
 if(Object.hasOwn(data,"receivables"))add("legacy_receivables_require_conversion","receivables");
 return {issues,counts};
}
export function createLegacyMigration({profile,authorize,backup}={}){
 requireOK(["daniel","glory"].includes(profile)&&typeof authorize==="function"&&typeof backup?.verifyFile==="function"&&typeof backup?.prepare==="function","Explicit migration dependencies required");
 async function context(){
  const actor=await authorize();
  requireOK(actor?.profile===profile,"Migration authorization required");
  return createProfileContext({actor,scope:"lab"});
 }
 async function source({file,password,sourceProfile,sourceScope,confirmed,asOf}){
  requireOK(dateOK(asOf),"Explicit valid audit date required");
  const ctx=await context();
  const route=describeLegacyImport({context:ctx,sourceProfile,sourceScope,confirmed});
  const result=await backup.verifyFile({file,password,profile,scope:"production",expectedId:file?.name});
  requireOK(result.receipt?.verified===true&&result.receipt.profile===profile&&result.receipt.scope==="production","Source verification failed");
  const raw=result.raw,digest=await hash(raw),data=JSON.parse(raw),structure=inspectStructure(data);
  if(enc.encode(raw).length>MAX)structure.issues.push({code:"snapshot_exceeds_transport_limit",collection:"ledger"});
  let preferences=null,audit=null;
  if(!structure.issues.length){
   preferences=resolveProfilePreferences({context:ctx,ledger:data});
   if(preferences.requiresReview)structure.issues.push({code:"configuration_requires_review",collection:"settings"});
   try{audit=auditFinancialLedger({ledger:data,asOf})}catch{structure.issues.push({code:"financial_audit_unavailable",collection:"ledger"})}
  }
  await context();
  const report={profile,sourceScope:"production",targetScope:"lab",sourceVersion:route.sourceVersion,sourceBackupId:result.receipt.id,sourceSHA256:digest,sourceBytes:enc.encode(raw).length,counts:structure.counts,issues:structure.issues,preferences:preferences&&{payDays:preferences.payDays,displayCurrency:preferences.displayCurrency},financialReview:audit&&{operatingBalance:audit.operatingBalance,budgetStatus:audit.budget.status,debtStatus:audit.debt.status,findings:audit.findings},status:structure.issues.length?"incompatible":audit?.findings.length?"financial_review_required":"copy_review_ready",restoreAllowed:false,uploadAllowed:false,writeBackAllowed:false,independentBackupVerified:false};
  return {raw,report};
 }
 async function review(args){return (await source(args)).report}
 // Export an encrypted review artifact, never a live ledger. Same bytes under
 // a different authenticated envelope. No writes, including to IndexedDB.
 async function prepareReviewCopy(args){
  requireOK(args.confirmation==="export-lab-review-copy","Explicit review copy confirmation required");
  const {raw,report}=await source(args);
  requireOK(report.status!=="incompatible"&&report.sourceSHA256===args.expectedSourceSHA256&&report.sourceBackupId===args.expectedSourceBackupId,"Source changed or incompatible");
  const copy=await backup.prepare({raw,password:args.labPassword,profile,scope:"lab",kind:"manual"});
  await context();
  return {id:copy.id,text:copy.text,sourceSHA256:report.sourceSHA256,verified:false,independent:false,restoreAllowed:false,uploadAllowed:false};
 }
 async function verifyReviewCopy(args){
  const {raw,report}=await source(args);
  requireOK(report.status!=="incompatible"&&report.sourceSHA256===args.expectedSourceSHA256&&report.sourceBackupId===args.expectedSourceBackupId,"Source changed or incompatible");
  const copy=await backup.verifyFile({file:args.labFile,password:args.labPassword,profile,scope:"lab",expectedId:args.expectedLabId});
  requireOK(copy.receipt?.verified===true&&copy.receipt.profile===profile&&copy.receipt.scope==="lab"&&copy.raw===raw,"Review copy differs from original bytes");
  await context();
  return {profile,sourceSHA256:report.sourceSHA256,copySHA256:await hash(copy.raw),id:copy.receipt.id,verified:true,exactBytes:true,independent:false,restoreAllowed:false,uploadAllowed:false,writeBackAllowed:false};
 }
 // Independent observations are supplied explicitly from the legacy app or
 // statements; matching them is a rehearsal result, never proof of provenance.
 async function reviewAcceptance(args={}){
  requireOK(args.confirmation==="review-migration-evidence-only","Explicit migration evidence review required");
  const {raw,report}=await source(args);
  requireOK(report.status!=="incompatible"&&report.sourceSHA256===args.expectedSourceSHA256&&report.sourceBackupId===args.expectedSourceBackupId,"Source changed or incompatible");
  const copy=await backup.verifyFile({file:args.labFile,password:args.labPassword,profile,scope:"lab",expectedId:args.expectedLabId});
  requireOK(copy.receipt?.verified===true&&copy.receipt.profile===profile&&copy.receipt.scope==="lab"&&copy.raw===raw,"Review copy differs from original bytes");
  const ledger=JSON.parse(raw),target=JSON.parse(copy.raw),audit=auditFinancialLedger({ledger:target,asOf:args.asOf});
  const groups={configuration:["settings","categorySchemaVersion","incomeSchemaVersion","categories","debtTypes"],budget:["periods"],movements:["movements","movementSeq","movementTemplates","movementAudit","reconciliations"],debts:["debts"],collections:["sharedCharges","sharedChargeGroups","receivableRecurring"],capital:["reserves","reserveMovements"],projects:["projects","projectLinks","projectPlans"]};
  const covered=new Set(Object.values(groups).flat());
  groups.other=Object.keys(ledger).filter(k=>!covered.has(k)).sort();
  const modules=[];
  for(const [module,keys] of Object.entries(groups)){
   const fields=[];
   for(const key of keys){
    const exists=Object.hasOwn(ledger,key),copied=Object.hasOwn(target,key);
    const sha=exists?await hash(JSON.stringify(ledger[key])):null,targetSha=copied?await hash(JSON.stringify(target[key])):null;
    fields.push({field:key,present:exists,count:Array.isArray(ledger[key])?ledger[key].length:null,sha256:sha,exact:exists===copied&&sha===targetSha});
   }
   modules.push({module,fields,exact:fields.every(x=>x.exact),financialParityVerified:false});
  }
  const o=args.observations;
  if(o!==undefined){
   requireOK(object(o)&&o.profile===profile&&o.asOf===args.asOf&&o.sourceSHA256===report.sourceSHA256,"Observation identity mismatch");
   requireOK(Object.keys(o).every(k=>["profile","asOf","sourceSHA256","operatingBalanceCRC","budgetActualCRC","counts","payDays","displayCurrency"].includes(k)),"Unknown observation field");
  }
  const numeric=x=>typeof x==="number"&&Number.isFinite(x)&&Math.abs(x)<=Number.MAX_SAFE_INTEGER/100;
  const near=(a,b)=>numeric(a)&&numeric(b)&&Math.abs(a-b)<0.005;
  const controls=[];
  function control(name,observed,computed,match,available=true){
   controls.push({name,status:!available?"review_required":observed===undefined?"missing":match?"matched":"mismatch",observed:observed??null,computed:computed??null});
  }
  const expectedCash=o?.operatingBalanceCRC;
  requireOK(expectedCash===undefined||numeric(expectedCash),"Invalid observed balance");
  control("operatingBalanceCRC",expectedCash,audit.operatingBalance.evidenceCRC,near(expectedCash,audit.operatingBalance.evidenceCRC),audit.operatingBalance.status!=="review_required"&&numeric(audit.operatingBalance.evidenceCRC));
  function normalizeActual(rows){
   requireOK(Array.isArray(rows)&&rows.length<=100000,"Invalid observed budget rows");
   const seen=new Set();
   return rows.map(r=>{
    requireOK(object(r)&&validId(r.period)&&validId(r.categoryId)&&numeric(r.amountCRC)&&r.amountCRC>=0,"Invalid observed budget row");
    const k=JSON.stringify([r.period,r.categoryId]);requireOK(!seen.has(k),"Duplicate observed budget row");seen.add(k);return {period:r.period,categoryId:r.categoryId,amountCRC:r.amountCRC};
   }).sort((a,b)=>JSON.stringify([a.period,a.categoryId]).localeCompare(JSON.stringify([b.period,b.categoryId])));
  }
  const observedRows=o?.budgetActualCRC===undefined?undefined:normalizeActual(o.budgetActualCRC);
  const computedRows=audit.budget.actualCRC===null?null:normalizeActual(audit.budget.actualCRC);
  control("budgetActualCRC",observedRows,computedRows,!!observedRows&&!!computedRows&&observedRows.length===computedRows.length&&observedRows.every((r,i)=>r.period===computedRows[i].period&&r.categoryId===computedRows[i].categoryId&&near(r.amountCRC,computedRows[i].amountCRC)),audit.budget.status!=="review_required"&&computedRows!==null);
  requireOK(o?.counts===undefined||object(o.counts)&&Object.keys(o.counts).every(k=>Object.hasOwn(report.counts,k))&&Object.values(o.counts).every(v=>v===null||Number.isSafeInteger(v)&&v>=0),"Invalid observed counts");
  for(const [key,value] of Object.entries(report.counts))control("count:"+key,o?.counts?.[key],value,o?.counts?.[key]===value);
  const days=o?.payDays;
  requireOK(days===undefined||object(days)&&Number.isInteger(days.first)&&Number.isInteger(days.second)&&days.first>=1&&days.first<days.second&&days.second<=31,"Invalid observed pay days");
  control("payDays",days,report.preferences?.payDays,days?.first===report.preferences?.payDays?.first&&days?.second===report.preferences?.payDays?.second);
  requireOK(o?.displayCurrency===undefined||["CRC","USD"].includes(o.displayCurrency),"Invalid observed display currency");
  control("displayCurrency",o?.displayCurrency,report.preferences?.displayCurrency,o?.displayCurrency===report.preferences?.displayCurrency);
  await context();
  return {profile,asOf:args.asOf,sourceSHA256:report.sourceSHA256,sourceBackupId:report.sourceBackupId,copyId:copy.receipt.id,exactBytes:true,modules,controls,findings:audit.findings,debtStatus:audit.debt.status,status:controls.some(c=>c.status==="mismatch"||c.status==="review_required")||audit.findings.length?"financial_review_required":controls.some(c=>c.status==="missing")?"observations_required":"observations_matched",observationProvenanceVerified:false,financialParityVerified:false,independentBackupVerified:false,privateImportAllowed:false,releaseAllowed:false,writeBackAllowed:false};
 }
 return Object.freeze({review,prepareReviewCopy,verifyReviewCopy,reviewAcceptance});
}
