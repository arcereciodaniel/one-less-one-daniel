// F3.5: Lab application service. No legacy browser storage or production route.
// Online identity is required on every command until secure offline unlock exists.
import {openLocalLedger} from "../../../../src/foundation/local/ledger-cache.mjs";
import {createTransport,syncOnce} from "../../../../src/foundation/local/sync-engine.mjs";
import {createFinancialEngine} from "../engine/financial-engine.mjs";
import {auditFinancialLedger,recordedCRC} from "../engine/financial-audit.mjs";
import {createProfileContext,resolveProfilePreferences} from "../profile/profile-context.mjs";
import {moduleReadModel} from "./module-read-model.mjs";
const check=(ok,message)=>{if(!ok)throw Error(message)};
const obj=x=>x&&typeof x==="object"&&!Array.isArray(x);
const dateOK=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+"T00:00:00Z"))&&new Date(s+"T00:00:00Z").toISOString().slice(0,10)===s;
const working=s=>s.queued?.raw??s.pending?.raw??s.confirmed;
const op=()=>crypto.randomUUID();
function parse(raw){
 const x=JSON.parse(raw);
 check(obj(x)&&x.version===6.2&&obj(x.settings)&&["periods","movements","debts","categories","reserves"].every(k=>Array.isArray(x[k])&&x[k].every(obj)),"Unsupported normalized ledger");
 return x;
}
export async function createLabApplication({origin,productionOrigin,profile,scope,authorize,indexedDB,fetcher,backup,clock=()=>new Date().toISOString()}={}){
 const u=new URL(origin),p=new URL(productionOrigin);
 check(scope==="lab"&&["daniel","glory"].includes(profile)&&u.origin===origin&&p.origin===productionOrigin&&u.protocol==="https:"&&p.protocol==="https:"&&u.hostname!==p.hostname,"Lab identity required");
 check(typeof authorize==="function"&&typeof backup?.prepare==="function"&&typeof backup?.verifyFile==="function","Explicit authorization and backup dependencies required");
 let closed=false;
 async function authorized(){
  check(!closed,"Application locked");
  const actor=await authorize();
  check(!closed&&actor?.profile===profile&&actor.scopes?.includes("lab"),"Lab authorization required");
 }
 await authorized();
 const cache=await openLocalLedger({profile,scope,indexedDB});
 const transport=createTransport({origin,profile,scope,fetcher});
 function lock(){closed=true;cache.close()}
 async function state(){await authorized();const s=await cache.load();await authorized();return s}
 function summary(s){return {profile,scope,generation:s.generation,revision:s.revision,pending:!!s.pending,queued:!!s.queued,empty:working(s)===null}}
 async function view(asOf,preferences={},requestedModule="dashboard"){
  const s=await state(),raw=working(s);
  const actor=await authorize();await authorized();
  const context=createProfileContext({actor,scope});check(context.profile===profile,"Lab authorization required");
  if(raw===null)return {...summary(s),financial:null,configuration:resolveProfilePreferences({context,ledger:{settings:{}},preferences}),displayRate:null};
  const ledger=parse(raw),audit=auditFinancialLedger({ledger,asOf}),engine=createFinancialEngine({ledger,asOf});
  const configuration=resolveProfilePreferences({context,ledger,preferences});
  const moduleView=requestedModule!=="dashboard"&&configuration.visibleModules.includes(requestedModule)?moduleReadModel({ledger,configuration,engine,audit,asOf,module:requestedModule}):null;
  const result={...summary(s),configuration,moduleView,displayRate:engine.currentRates().ref,financial:{operatingBalance:audit.operatingBalance,budget:audit.budget,debt:audit.debt,findings:audit.findings,legacyProjection:engine.allProjectedRows(),financialAuditComplete:false}};
  await authorized();return result;
 }
 // Exact source bytes, explicit empty-cache rehearsal only. No automatic migration.
 async function seed({raw,expectedGeneration,confirmation}){
  check(confirmation==="synthetic-lab-only","Explicit Lab rehearsal confirmation required");
  parse(raw);const s=await state();
  check(working(s)===null&&s.revision===0&&s.generation===expectedGeneration,"Lab ledger is not empty or has changed");
  await authorized();return summary(await cache.stage({raw,operationId:op(),expectedGeneration}));
 }
 // Only ordinary new cash income/expense. All specialized workflows remain
 // separate; preserve opaque fields and never overwrite existing movements.
 async function addCashMovement({movement,expectedGeneration,asOf}){
  check(obj(movement)&&dateOK(asOf)&&dateOK(movement.date)&&movement.date<=asOf&&["Ingreso","Gasto"].includes(movement.type),"Invalid movement date or type");
  check(typeof movement.amount==="number"&&Number.isFinite(movement.amount)&&movement.amount>0&&movement.amount<=Number.MAX_SAFE_INTEGER/100&&["CRC","USD"].includes(movement.currency),"Invalid movement amount or currency");
  check(typeof movement.id==="string"&&/^[A-Za-z0-9_-]{16,80}$/.test(movement.id),"Stable movement ID required");
  check(typeof movement.categoryId==="string"&&typeof movement.period==="string","Explicit category and period required");
  check(Object.keys(movement).every(k=>["id","date","type","amount","currency","categoryId","period","description","account","paymentMethod","fxBuy","fxSell","fxRef","fxDate"].includes(k)),"Specialized movement not supported");
  const s=await state();check(s.generation===expectedGeneration&&working(s)!==null,"Local ledger changed; refresh first");
  const ledger=parse(working(s));
  check(!ledger.movements.some(m=>m.id===movement.id),"Movement ID already recorded");
  const cats=ledger.categories.filter(c=>c.id===movement.categoryId&&c.type===movement.type&&c.active!==false);
  const periods=ledger.periods.filter(p=>(p.key||p.quarter+"-"+p.n)===movement.period);
  check(cats.length===1&&periods.length===1,"Invalid category or period");
  const period=periods[0];check(dateOK(period.date)&&period.date<=movement.date,"Movement before assigned period");
  const next=ledger.periods.map(p=>p.date).filter(d=>dateOK(d)&&d>period.date).sort()[0];
  check(!next||movement.date<next,"Movement outside assigned period; review manually");
  check(recordedCRC(movement,movement.type==="Ingreso"?"receive":"pay").value!==null,"Historical conversion requires review");
  let maxSeq=ledger.movementSeq??0;
  check(Number.isSafeInteger(maxSeq)&&maxSeq>=0,"Invalid movement sequence");
  for(const m of ledger.movements){const n=m.seq??0;check(Number.isSafeInteger(n)&&n>=0,"Invalid movement sequence");maxSeq=Math.max(maxSeq,n)}
  check(maxSeq<Number.MAX_SAFE_INTEGER,"Invalid movement sequence");
  const seq=maxSeq+1,createdAt=clock();
  check(typeof createdAt==="string"&&Number.isFinite(Date.parse(createdAt))&&new Date(createdAt).toISOString()===createdAt,"Invalid creation timestamp");
  const before=auditFinancialLedger({ledger,asOf});
  check(before.operatingBalance.status!=="review_required"&&before.budget.status!=="review_required","Existing ledger requires review");
  ledger.movements.push({...structuredClone(movement),seq,createdAt,category:cats[0].name,quarter:period.quarter||"",splits:[],debtId:"",debt:"",financedDebtId:""});
  ledger.movementSeq=seq;
  const after=auditFinancialLedger({ledger,asOf});
  check(after.operatingBalance.status!=="review_required"&&after.budget.status!=="review_required","New movement requires review");
  await authorized();
  const stage=s.pending?.inFlight?cache.stageNext:cache.stage;
  const saved=await stage({raw:JSON.stringify(ledger),operationId:op(),expectedGeneration});
  return summary(saved);
 }
 async function synchronize(){await authorized();const result=await syncOnce({cache,transport});await authorized();return result}
 // Back up the exact latest locally stored bytes, including queued drafts.
 // Export is not proof of storage; verification checks the actual selected file.
 async function prepareBackup({password,expectedGeneration}){
  const s=await state(),raw=working(s);
  check(raw!==null&&s.generation===expectedGeneration,"Local ledger changed or empty");
  const prepared=await backup.prepare({raw,password,profile,scope,kind:"manual"});
  await authorized();return {id:prepared.id,text:prepared.text,generation:s.generation,verified:false,independent:false};
 }
 async function verifyBackup({file,password,expectedId,expectedGeneration}){
  const s=await state(),raw=working(s);
  check(raw!==null&&s.generation===expectedGeneration,"Local ledger changed or empty");
  const result=await backup.verifyFile({file,password,profile,scope,expectedId});
  await authorized();
  const latest=await cache.load();
  check(!closed&&latest.generation===expectedGeneration&&result.raw===raw,"Backup does not match current generation");
  return {...result.receipt,independent:false,restoreAllowed:false,generation:expectedGeneration};
 }
 return Object.freeze({view,seed,addCashMovement,synchronize,prepareBackup,verifyBackup,lock});
}
