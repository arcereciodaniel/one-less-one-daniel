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

const editableKeys=new Set(["id","date","type","amount","currency","categoryId","period","description","account","paymentMethod","fxBuy","fxSell","fxRef","fxDate","seq","createdAt","category","quarter","splits","debtId","debt","financedDebtId","foundationOrdinary"]);
function refers(value,id){if(value===id)return true;if(!value||typeof value!=="object")return false;return Object.values(value).some(v=>refers(v,id))}
function editable(ledger,m){
 if(!m||m.foundationOrdinary!==true||!["Ingreso","Gasto"].includes(m.type)||!Object.keys(m).every(k=>editableKeys.has(k))||m.debtId||m.debt||m.financedDebtId||!Array.isArray(m.splits)||m.splits.length)return false;
 if((ledger.reconciliations||[]).some(r=>!dateOK(r.date)||r.date>=m.date))return false;
 return !Object.entries(ledger).some(([k,v])=>k==="foundationCashAudit"?false:k==="movements"?v.some(x=>x!==m&&refers(x,m.id)):refers(v,m.id));
}
function cashInput(ledger,asOf){
 return {categories:ledger.categories.filter(c=>["Ingreso","Gasto"].includes(c.type)&&c.active!==false).map(c=>({id:c.id,name:c.name,type:c.type})),periods:ledger.periods.filter(p=>dateOK(p.date)).map(p=>({key:p.key||p.quarter+"-"+p.n,date:p.date,budgetMonth:p.budgetMonth})),editable:ledger.movements.filter(m=>m.date<=asOf&&editable(ledger,m)).map(m=>({id:m.id,date:m.date,type:m.type,amount:m.amount,currency:m.currency,categoryId:m.categoryId,period:m.period,description:m.description||"",fxBuy:m.fxBuy,fxSell:m.fxSell,fxDate:m.fxDate}))};
}
function validateCash(ledger,m,asOf){
 check(obj(m)&&dateOK(asOf)&&dateOK(m.date)&&m.date<=asOf&&["Ingreso","Gasto"].includes(m.type),"Invalid movement date or type");
 check(typeof m.amount==="number"&&Number.isFinite(m.amount)&&m.amount>0&&m.amount<=Number.MAX_SAFE_INTEGER/100&&["CRC","USD"].includes(m.currency),"Invalid movement amount or currency");
 check(typeof m.id==="string"&&/^[A-Za-z0-9_-]{16,80}$/.test(m.id),"Stable movement ID required");
 check(Object.keys(m).every(k=>["id","date","type","amount","currency","categoryId","period","description","account","paymentMethod","fxBuy","fxSell","fxRef","fxDate"].includes(k)),"Specialized movement not supported");
 for(const k of ["description","account","paymentMethod"])check(m[k]===undefined||typeof m[k]==="string"&&m[k].length<=500,"Invalid movement text");
 const cats=ledger.categories.filter(c=>c.id===m.categoryId&&c.type===m.type&&c.active!==false),periods=ledger.periods.filter(p=>(p.key||p.quarter+"-"+p.n)===m.period);
 check(cats.length===1&&periods.length===1,"Invalid category or period");
 const period=periods[0];check(dateOK(period.date)&&period.date<=m.date,"Movement before assigned period");
 const next=ledger.periods.map(p=>p.date).filter(d=>dateOK(d)&&d>period.date).sort()[0];check(!next||m.date<next,"Movement outside assigned period; review manually");
 check(!(ledger.reconciliations||[]).some(r=>!dateOK(r.date)||r.date>=m.date),"Movement at or before reconciliation requires review");
 check(recordedCRC(m,m.type==="Ingreso"?"receive":"pay").value!==null,"Historical conversion requires review");
 return {category:cats[0].name,quarter:period.quarter||""};
}
function requireAudit(ledger,asOf){
 const a=auditFinancialLedger({ledger,asOf});check(a.operatingBalance.status!=="review_required"&&a.budget.status!=="review_required","Ledger requires review");
}
function dashboardReadModel(ledger,engine,audit,asOf){
 const month=asOf.slice(0,7),ps=ledger.periods.filter(p=>p.budgetMonth===month),keys=new Set(ps.map(p=>p.key||p.quarter+"-"+p.n));
 const categories=ledger.categories.filter(c=>["Gasto","Pago deuda"].includes(c.type));
 const actual=audit.budget.actualCRC;
 const rows=categories.map(c=>({name:c.name,plan:ps.reduce((sum,p)=>sum+engine.toCRC(p.categoryBudgets?.[c.id]||0,p.categoryBudgetCurrencies?.[c.id]||"CRC","pay",engine.currentRates()),0),actual:actual===null?null:actual.filter(x=>keys.has(x.period)&&x.categoryId===c.id).reduce((n,x)=>n+x.amountCRC,0)}));
 // Planned amounts are valued at current rates, never substituted for historical actuals.
 const monthly=ledger.movements.filter(m=>m.date?.startsWith(month)&&m.date<=asOf);
 const ordinary=monthly.filter(m=>["Ingreso","Gasto","Pago deuda"].includes(m.type));
 let income=0,outflow=0,valid=audit.operatingBalance.status!=="review_required";
 for(const m of ordinary){const refund=m.receivableChargeId&&m.receivablePaymentId&&m.cashFlowKind==="cobro_reembolso",receive=m.type==="Ingreso"||refund;if(m.financedDebtId&&m.type==="Gasto")continue;const r=recordedCRC(m,receive?"receive":"pay");if(r.value===null){valid=false;continue}if(receive)income+=r.value;else outflow+=r.value}
 return {month,budget:rows,flow:{income:valid?income:null,outflow:valid?outflow:null},budgetReview:audit.budget.status==="review_required",flowNote:"Movimientos del mes; excluye transferencias de reservas y compras financiadas."};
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
  const result={...summary(s),configuration,moduleView,cashForm:requestedModule==="movements"?cashInput(ledger,asOf):null,dashboard:requestedModule==="dashboard"?dashboardReadModel(ledger,engine,audit,asOf):null,displayRate:engine.currentRates().ref,financial:{operatingBalance:audit.operatingBalance,budget:audit.budget,debt:audit.debt,findings:audit.findings,legacyProjection:engine.allProjectedRows(),financialAuditComplete:false}};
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
  check(!ledger.movements.some(m=>m.id===movement.id)&&!(ledger.foundationCashAudit||[]).some(a=>a.id===movement.id),"Movement ID already recorded");
  validateCash(ledger,movement,asOf);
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
  ledger.movements.push({...structuredClone(movement),seq,createdAt,category:cats[0].name,quarter:period.quarter||"",splits:[],debtId:"",debt:"",financedDebtId:"",foundationOrdinary:true});
  ledger.movementSeq=seq;
  const after=auditFinancialLedger({ledger,asOf});
  check(after.operatingBalance.status!=="review_required"&&after.budget.status!=="review_required","New movement requires review");
  await authorized();
  const stage=s.pending?.inFlight?cache.stageNext:cache.stage;
  const saved=await stage({raw:JSON.stringify(ledger),operationId:op(),expectedGeneration});
  return summary(saved);
 }
 async function changeCashMovement({id,patch,remove=false,confirmation,expectedGeneration,asOf}={}){
  check(typeof id==="string"&&dateOK(asOf)&&typeof remove==="boolean","Invalid movement operation");
  check(!remove||confirmation==="delete-ordinary-lab-movement","Explicit deletion confirmation required");
  const s=await state();check(s.generation===expectedGeneration&&working(s)!==null,"Local ledger changed; refresh first");
  const ledger=parse(working(s)),index=ledger.movements.findIndex(m=>m.id===id),old=ledger.movements[index];
  check(ledger.movements.filter(m=>m.id===id).length===1&&editable(ledger,old)&&old.date<=asOf,"Movement requires specialized review");
  requireAudit(ledger,asOf);
  const at=clock();check(typeof at==="string"&&Number.isFinite(Date.parse(at))&&new Date(at).toISOString()===at,"Invalid creation timestamp");
  let next=null;
  if(!remove){
   check(obj(patch)&&Object.keys(patch).length>0&&Object.keys(patch).every(k=>["amount","description","categoryId"].includes(k)),"Only amount, description and category can be edited");
   const input=Object.fromEntries(Object.entries({...old,...patch}).filter(([k])=>["id","date","type","amount","currency","categoryId","period","description","account","paymentMethod","fxBuy","fxSell","fxRef","fxDate"].includes(k)));
   const meta=validateCash(ledger,input,asOf);next={...old,...structuredClone(patch),...meta};ledger.movements[index]=next;
  }else ledger.movements.splice(index,1);
  if(ledger.foundationCashAudit===undefined)ledger.foundationCashAudit=[];
  check(Array.isArray(ledger.foundationCashAudit),"Invalid movement audit");
  ledger.foundationCashAudit.push({id,operation:remove?"delete":"edit",at,before:old,after:next});
  requireAudit(ledger,asOf);await authorized();
  const stage=s.pending?.inFlight?cache.stageNext:cache.stage;
  return summary(await stage({raw:JSON.stringify(ledger),operationId:op(),expectedGeneration}));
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
 return Object.freeze({view,seed,addCashMovement,changeCashMovement,synchronize,prepareBackup,verifyBackup,lock});
}
