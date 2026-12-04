// F3.5: Lab application service. No legacy browser storage or production route.
// Online identity is required on every command until secure offline unlock exists.
import {openLocalLedger,rehearseLabRecovery} from "../../../../src/foundation/local/ledger-cache.mjs";
import {createTransport,syncOnce,inspectSyncConflict,recoverPendingReceipt} from "../../../../src/foundation/local/sync-engine.mjs";
import {createFinancialEngine} from "../engine/financial-engine.mjs";
import {auditFinancialLedger,recordedCRC} from "../engine/financial-audit.mjs";
import {createProfileContext,resolveProfilePreferences} from "../profile/profile-context.mjs";
import {moduleReadModel} from "./module-read-model.mjs";
import {applySpecialized,specializedModel,previewDebtPlan} from "./specialized-operations.mjs";
import {applyCapital,capitalModel,mobileDraft} from "./capital-operations.mjs";
import {nextPeriod,calendarModel,incomePreview,applyIncomeSchedule,remainingFinancialHorizon} from "./budget-calendar.mjs";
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
 if(!m||m.foundationOrdinary!==true||!["Ingreso","Gasto"].includes(m.type)||!Object.keys(m).every(k=>editableKeys.has(k))||m.debtId||m.debt||m.financedDebtId||!Array.isArray(m.splits))return false;
 if(m.splits.length){try{validateSplits(ledger,m)}catch{return false}}
 if((ledger.reconciliations||[]).some(r=>!dateOK(r.date)||r.date>=m.date))return false;
 return !Object.entries(ledger).some(([k,v])=>k==="foundationCashAudit"?false:k==="movements"?v.some(x=>x!==m&&refers(x,m.id)):refers(v,m.id));
}
function cashInput(ledger,asOf){
 return {categories:ledger.categories.filter(c=>["Ingreso","Gasto"].includes(c.type)&&c.active!==false).map(c=>({id:c.id,name:c.name,type:c.type})),periods:ledger.periods.filter(p=>dateOK(p.date)).map(p=>({key:p.key||p.quarter+"-"+p.n,date:p.date,budgetMonth:p.budgetMonth})),editable:ledger.movements.filter(m=>m.date<=asOf&&editable(ledger,m)).map(m=>({id:m.id,date:m.date,type:m.type,amount:m.amount,currency:m.currency,categoryId:m.categoryId,period:m.period,description:m.description||"",account:m.account||"",paymentMethod:m.paymentMethod||"",splits:structuredClone(m.splits),fxBuy:m.fxBuy,fxSell:m.fxSell,fxDate:m.fxDate}))};
}
function validateSplits(ledger,m){
 if(m.splits===undefined)return [];
 check(Array.isArray(m.splits)&&m.splits.length>=2&&m.splits.length<=20&&m.type==="Gasto","Only expenses with 2–20 split categories supported");
 check(validMoney(m.amount)&&m.amount>0,"Split amount requires exact cents");
 const ids=new Set();let total=0;
 for(const x of m.splits){
  check(obj(x)&&Object.keys(x).every(k=>["categoryId","amount"].includes(k))&&typeof x.categoryId==="string"&&validMoney(x.amount)&&x.amount>0&&!ids.has(x.categoryId),"Invalid or duplicate split category");
  check(ledger.categories.filter(c=>c.id===x.categoryId&&c.type==="Gasto"&&c.active!==false).length===1,"Invalid split expense category");
  ids.add(x.categoryId);total+=Math.round(x.amount*100);
  check(Number.isSafeInteger(total),"Split amount exceeds limit");
 }
 check(total===Math.round(m.amount*100)&&m.categoryId===m.splits[0].categoryId,"Split amounts must equal total; primary category must be first");
 return structuredClone(m.splits);
}
function validateCash(ledger,m,asOf){
 check(obj(m)&&dateOK(asOf)&&dateOK(m.date)&&m.date<=asOf&&["Ingreso","Gasto"].includes(m.type),"Invalid movement date or type");
 check(typeof m.amount==="number"&&Number.isFinite(m.amount)&&m.amount>0&&m.amount<=Number.MAX_SAFE_INTEGER/100&&["CRC","USD"].includes(m.currency),"Invalid movement amount or currency");
 check(typeof m.id==="string"&&/^[A-Za-z0-9_-]{16,80}$/.test(m.id),"Stable movement ID required");
 check(Object.keys(m).every(k=>["id","date","type","amount","currency","categoryId","period","description","account","paymentMethod","fxBuy","fxSell","fxRef","fxDate","splits"].includes(k)),"Specialized movement not supported");
 for(const k of ["description","account","paymentMethod"])check(m[k]===undefined||typeof m[k]==="string"&&m[k].length<=500,"Invalid movement text");
 const cats=ledger.categories.filter(c=>c.id===m.categoryId&&c.type===m.type&&c.active!==false),periods=ledger.periods.filter(p=>(p.key||p.quarter+"-"+p.n)===m.period);
 check(cats.length===1&&periods.length===1,"Invalid category or period");
 const period=periods[0];check(dateOK(period.date)&&period.date<=m.date,"Movement before assigned period");
 const next=ledger.periods.map(p=>p.date).filter(d=>dateOK(d)&&d>period.date).sort()[0];check(!next||m.date<next,"Movement outside assigned period; review manually");
 check(!(ledger.reconciliations||[]).some(r=>!dateOK(r.date)||r.date>=m.date),"Movement at or before reconciliation requires review");
 check(recordedCRC(m,m.type==="Ingreso"?"receive":"pay").value!==null,"Historical conversion requires review");
 validateSplits(ledger,m);
 return {category:cats[0].name,quarter:period.quarter||""};
}
function requireAudit(ledger,asOf){
 const a=auditFinancialLedger({ledger,asOf});check(a.operatingBalance.status!=="review_required"&&a.budget.status!=="review_required","Ledger requires review");
}
function usedOperationId(ledger,id){
 const keys=["movements","categories","debts","reserves","reserveMovements","sharedCharges","sharedChargeGroups","receivableRecurring","projects","projectLinks","projectPlans","movementTemplates","reconciliations","foundationCashAudit","foundationBudgetAudit","foundationSpecializedAudit","foundationCapitalAudit"];
 for(const k of keys){
  const rows=ledger[k]??[];check(Array.isArray(rows),"Invalid operation index: "+k);
  if(rows.some(r=>r?.id===id))return true;
  if(k==="sharedCharges"&&rows.some(r=>Array.isArray(r?.payments)&&r.payments.some(p=>p?.id===id)))return true;
 }
 return false;
}
function futurePlan(ledger,audit,asOf,paydays){
 // Only explicit assignments in wholly future periods. Current-period
 // remaining and project commitments are not inferred or counted twice.
 const base=audit.operatingBalance.status==="review_required"?null:audit.operatingBalance.evidenceCRC;
 const periods=ledger.periods.filter(p=>dateOK(p.date)&&p.date>asOf).sort((a,b)=>a.date.localeCompare(b.date));
 const categories=new Map(ledger.categories.map(c=>[c.id,c]));
 const uniqueCategories=categories.size===ledger.categories.length;
 let balance=Number.isFinite(base)?base:null;
 const rows=periods.map(p=>{
  let income=0,expense=0,valid=uniqueCategories&&(p.categoryBudgets===undefined||obj(p.categoryBudgets))&&(p.categoryBudgetCurrencies===undefined||obj(p.categoryBudgetCurrencies));
  for(const [id,value] of Object.entries(p.categoryBudgets||{})){
   const c=categories.get(id),n=c&&explicitPlanCRC(ledger,planAmount(value),p.categoryBudgetCurrencies?.[id]||"CRC",c.type);
   if(!c||!["Ingreso","Gasto","Pago deuda"].includes(c.type)||n===null){valid=false;continue}
   if(c.type==="Ingreso")income+=n;else expense+=n;
  }
  // Legacy unclassified planned amounts or explicit future opening
  // balances are not quietly replaced with a guessed value.
  if(p.opening!==null&&p.opening!==undefined||Number(p.income||0)!==0||Number(p.otherIncome||0)!==0||Object.values(p.budgets||{}).some(v=>Number(v)!==0)||periods.filter(x=>x.date===p.date).length!==1)valid=false;
  balance=valid&&balance!==null?balance+income-expense:null;
  return {date:p.date,period:budgetKey(p),incomeCRC:valid?income:null,expenseCRC:valid?expense:null,endingCRC:balance};
 });
 // Keep original future-only projection for comparison. The adaptive variant
 // deducts only the active period's remaining expenses, not all monthly
 // commitments that already appear in the later period rows.
 const available=availableReadModel(ledger,audit,asOf,paydays);
 const active=ledger.periods.filter(p=>dateOK(p.date)&&p.date<=asOf).sort((a,b)=>b.date.localeCompare(a.date))[0];
 const futureRecords=["movements","reserveMovements","reconciliations"].some(k=>(ledger[k]||[]).some(r=>dateOK(r.date)&&r.date>asOf));
 let adaptive={status:"review_required",currentPendingCRC:null,rows:[]};
 if(available.status==="estimated"&&active&&!futureRecords){
  const currentPendingCRC=available.rows.filter(r=>r.period===budgetKey(active)).reduce((n,r)=>n+r.pendingCRC,0);
  // Unreceived income from the active period is intentionally excluded.
  adaptive={status:"estimated",currentPendingCRC,currentEndingCRC:base-currentPendingCRC,rows:rows.map(r=>({...r,endingCRC:r.endingCRC===null?null:r.endingCRC-currentPendingCRC})),note:"Resta únicamente los egresos pendientes del período actual. Los períodos posteriores se incluyen una vez. No supone ingresos pendientes del período actual ni agrega compromisos de proyectos por separado."};
 }
 return {baseCRC:base,rows,adaptive,estimated:true,note:"Escenario con asignaciones explícitas de períodos futuros completos, desde el efectivo auditado de hoy. No incluye el resto del período actual, movimientos futuros ya registrados ni compromisos de proyectos por separado; no es una proyección de liquidez completa. USD a tasa actual explícita."};
}
function availableReadModel(ledger,audit,asOf,paydays){
 const unavailable=(reason,extra={})=>({status:"review_required",reason,availableCRC:null,pendingCRC:null,balanceCRC:null,...extra});
 if(audit.operatingBalance.status==="review_required"||audit.budget.status==="review_required"||!Number.isFinite(audit.operatingBalance.evidenceCRC)||!Array.isArray(audit.budget.actualCRC))return unavailable("financial_evidence");
 if(Object.keys(ledger).some(k=>/^(v1[5-9]|v[2-9]\d|flexBudgets|livingBudgets)/i.test(k)))return unavailable("later_version_budget");
 let horizon;try{horizon=remainingFinancialHorizon(ledger,asOf,paydays)}catch{return unavailable("calendar_incomplete")}
 const meta={month:horizon.month,horizon:horizon.horizon,balanceCRC:audit.operatingBalance.evidenceCRC};
 const cats=new Map(ledger.categories.map(c=>[c.id,c]));
 const actual=new Map(audit.budget.actualCRC.map(r=>[JSON.stringify([r.period,r.categoryId]),r.amountCRC]));
 const selected=new Set(horizon.periods.map(budgetKey));
 // Historical type mismatches cannot be silently attributed to a different
 // spending category, and legacy-only budget maps need explicit reconciliation.
 if(ledger.movements.some(m=>m.date<=asOf&&selected.has(m.period)&&["Gasto","Pago deuda"].includes(m.type)&&(m.splits?.length?m.splits:[m]).some(r=>cats.get(r.categoryId)?.type!==m.type)))return unavailable("category_attribution",meta);
 let pending=0,hasPlan=false;
 const rows=[];
 for(const p of horizon.periods){
  if(!obj(p.categoryBudgets)||Object.keys(p.budgets||{}).length)return unavailable("legacy_budget_mapping",meta);
  for(const [cid,v] of Object.entries(p.categoryBudgets)){
   const c=cats.get(cid);if(!c)return unavailable("category_attribution",meta);
   if(!["Gasto","Pago deuda"].includes(c.type)||c.budgetable===false)continue;
   const plan=explicitPlanCRC(ledger,planAmount(v),p.categoryBudgetCurrencies?.[cid]||"CRC",c.type);
   const spent=actual.get(JSON.stringify([budgetKey(p),cid]))??0;
   if(plan===null||!Number.isFinite(spent)||spent<0)return unavailable("invalid_assignment",meta);
   const remainder=Math.max(0,plan-spent);hasPlan||=plan>0;pending+=remainder;
   rows.push({period:budgetKey(p),categoryId:cid,planCRC:plan,actualCRC:spent,pendingCRC:remainder});
  }
 }
 if(!hasPlan)return unavailable("no_plan",meta);
 if(!Number.isFinite(pending)||pending>Number.MAX_SAFE_INTEGER/100)return unavailable("invalid_total",meta);
 return {status:"estimated",...meta,pendingCRC:pending,availableCRC:meta.balanceCRC-pending,rows,includesFutureIncome:false};
}
// Filters affect consultation only; the operating balance, available estimate
// and historical liquidity always refer to the actual as-of date.
function dashboardSelection(ledger,asOf,query={}){
 check(obj(query)&&Object.keys(query).every(k=>["level","value"].includes(k)),"Invalid dashboard filter");
 const level=query.level??"month",todayMonth=asOf.slice(0,7);
 const periods=ledger.periods.filter(p=>monthOK(p.budgetMonth)&&dateOK(p.date));
 const months=[...new Set([todayMonth,...periods.map(p=>p.budgetMonth)])].sort();
 const quarter=m=>m.slice(0,4)+"-T"+Math.ceil(Number(m.slice(5))/3);
 const quarters=[...new Set(months.map(quarter))].sort();
 const options={month:months.map(value=>({value,label:value})),quarter:quarters.map(value=>({value,label:value})),period:periods.slice().sort((a,b)=>a.date.localeCompare(b.date)).map(p=>({value:budgetKey(p),label:p.budgetMonth+" · "+p.fortnight+"ª ("+p.date+")"}))};
 check(Object.hasOwn(options,level),"Invalid dashboard filter level");
 const value=query.value??(level==="month"?todayMonth:level==="quarter"?quarter(todayMonth):undefined);
 check(typeof value==="string"&&options[level].some(o=>o.value===value),"Unknown dashboard filter value");
 const chosen=periods.filter(p=>level==="month"?p.budgetMonth===value:level==="quarter"?quarter(p.budgetMonth)===value:budgetKey(p)===value);
 const label=options[level].find(o=>o.value===value).label;
 return {level,value,label,options,periods:chosen};
}
function dashboardReadModel(ledger,engine,audit,asOf,paydays,query={}){
 const month=asOf.slice(0,7),selection=dashboardSelection(ledger,asOf,query),ps=selection.periods,keys=new Set(ps.map(budgetKey));
 const categories=ledger.categories.filter(c=>["Gasto","Pago deuda"].includes(c.type));
 const actual=audit.budget.actualCRC;
 const rows=categories.map(c=>{
  const parts=ps.map(p=>Object.hasOwn(p.categoryBudgets||{},c.id)?explicitPlanCRC(ledger,planAmount(p.categoryBudgets[c.id]),p.categoryBudgetCurrencies?.[c.id]||"CRC",c.type):0);
  return {name:c.name,plan:parts.some(v=>v===null)?null:parts.reduce((a,b)=>a+b,0),actual:actual===null||audit.budget.status==="review_required"?null:actual.filter(x=>keys.has(x.period)&&x.categoryId===c.id).reduce((n,x)=>n+x.amountCRC,0)};
 });
 // Planned amounts are valued at current rates, never substituted for historical actuals.
 const monthly=ledger.movements.filter(m=>dateOK(m.date)&&m.date<=asOf&&(selection.level==="period"?keys.has(m.period):selection.level==="month"?m.date.slice(0,7)===selection.value:m.date.slice(0,4)+"-T"+Math.ceil(Number(m.date.slice(5,7))/3)===selection.value));
 const ordinary=monthly.filter(m=>["Ingreso","Gasto","Pago deuda"].includes(m.type)||(m.receivableChargeId&&m.receivablePaymentId&&m.cashFlowKind==="cobro_reembolso"));
 let income=0,outflow=0,reimbursements=0,valid=audit.operatingBalance.status!=="review_required";
 for(const m of ordinary){const refund=m.receivableChargeId&&m.receivablePaymentId&&m.cashFlowKind==="cobro_reembolso",receive=m.type==="Ingreso"||refund;if(m.financedDebtId&&m.type==="Gasto")continue;const r=recordedCRC(m,receive?"receive":"pay");if(r.value===null){valid=false;continue}if(refund)reimbursements+=r.value;else if(receive)income+=r.value;else outflow+=r.value}
 const known=new Set(ledger.categories.filter(c=>["Ingreso","Gasto","Pago deuda"].includes(c.type)).map(c=>c.id));
 const complete=ps.every(p=>(p.categoryBudgets===undefined||obj(p.categoryBudgets))&&Object.keys(p.categoryBudgets||{}).every(id=>known.has(id)));
 const planned=complete&&rows.every(r=>Number.isFinite(r.plan))?rows.reduce((n,r)=>n+r.plan,0):null;
 const spent=rows.every(r=>Number.isFinite(r.actual))&&audit.budget.status!=="review_required"?rows.reduce((n,r)=>n+r.actual,0):null;
 // Six monthly observations maximum. Use recorded historical evidence,
 // not today's exchange rate or a projected closing balance.
 const first=ledger.periods.map(p=>p.date).filter(dateOK).sort()[0];
 const liquidity=[];
 for(let offset=5;offset>=0;offset--){
  const [year,m]=month.split("-").map(Number),end=new Date(Date.UTC(year,m-offset,0)).toISOString().slice(0,10);
  const date=offset===0?asOf:end;
  if(!first||date<first)continue;
  const historical=offset===0?audit:auditFinancialLedger({ledger,asOf:date});
  const value=historical.operatingBalance.status==="review_required"?null:historical.operatingBalance.evidenceCRC;
  liquidity.push({date,label:offset===0?"Hoy":date.slice(0,7),balanceCRC:Number.isFinite(value)?value:null});
 }
 const daysInMonth=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).getUTCDate();
 const currentMonthPeriods=ledger.periods.filter(p=>p.budgetMonth===month),currentKeys=new Set(currentMonthPeriods.map(budgetKey));
 const currentPlans=currentMonthPeriods.flatMap(p=>Object.entries(p.categoryBudgets||{}).filter(([id])=>categories.some(c=>c.id===id)).map(([id,v])=>explicitPlanCRC(ledger,planAmount(v),p.categoryBudgetCurrencies?.[id]||"CRC",categories.find(c=>c.id===id).type)));
 const currentPlanned=currentPlans.some(v=>v===null)?null:currentPlans.reduce((n,v)=>n+v,0);
 const currentSpent=actual===null||audit.budget.status==="review_required"?null:actual.filter(r=>currentKeys.has(r.period)&&categories.some(c=>c.id===r.categoryId)).reduce((n,r)=>n+r.amountCRC,0);
 const pace={elapsedDays:Number(asOf.slice(8,10)),daysInMonth,plannedCRC:currentPlanned,actualCRC:currentSpent,consumedRatio:currentPlanned>0&&currentSpent!==null?currentSpent/currentPlanned:null};
 const categoryStatus=rows.map(r=>({...r,remaining:r.plan===null||r.actual===null?null:r.plan-r.actual,status:r.plan===null||r.actual===null?"review":r.actual>r.plan?"exceeded":r.actual===0?"unused":"within"}));
 return {month,selection:{level:selection.level,value:selection.value,label:selection.label,options:selection.options},categoryStatus,liquidity,pace,available:availableReadModel(ledger,audit,asOf,paydays),budget:rows,budgetRemaining:planned!==null&&spent!==null?planned-spent:null,flow:{income:valid?income:null,outflow:valid?outflow:null},budgetReview:audit.budget.status==="review_required",reimbursements:valid?reimbursements:null,flowNote:(selection.level==="period"?"Movimientos atribuidos al período financiero; ":"Movimientos por fecha calendario; ")+"reembolsos separados de ingresos, excluye transferencias de reservas y compras financiadas."};
}


const budgetKey=p=>p.key||p.quarter+"-"+p.n;
const monthOK=s=>typeof s==="string"&&/^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const validMoney=v=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=Number.MAX_SAFE_INTEGER/100&&Math.abs(v*100-Math.round(v*100))<0.00001;
const manualCategory=c=>["Ingreso","Gasto"].includes(c.type)&&c.active!==false&&c.budgetable!==false&&!c.incomeConfig?.projectAutomatically;
function manualAssignment(p,c,asOf){
 return manualCategory(c)&&monthOK(p.budgetMonth)&&p.budgetMonth>=asOf.slice(0,7)&&dateOK(p.date)&&[1,2].includes(Number(p.fortnight))&&(!p.categoryBudgetSources?.[c.id]||p.categoryBudgetSources[c.id]==="manual")&&!p.categoryBudgetScheduledDates?.[c.id]?.length;
}
function explicitDisplayRate(ledger){
 const {fxBuy,fxSell}=ledger.settings;
 const positive=v=>(typeof v==="number"||typeof v==="string"&&v.trim()!=="")&&Number.isFinite(Number(v))&&Number(v)>0;
 if(!positive(fxBuy)||!positive(fxSell)||Number(fxSell)<Number(fxBuy))return null;
 const rate=Number(fxBuy)/2+Number(fxSell)/2;
 return Number.isFinite(rate)&&rate>0?rate:null;
}
const planAmount=v=>typeof v==="number"||typeof v==="string"&&v.trim()!==""?Number(v):NaN;
function explicitPlanCRC(ledger,amount,currency,type){
 if(!validMoney(amount)||!["CRC","USD"].includes(currency))return null;
 if(currency==="CRC"||amount===0)return amount;
 const b=Number(ledger.settings.fxBuy),s=Number(ledger.settings.fxSell);
 if(explicitDisplayRate(ledger)===null)return null;
 const n=amount*(type==="Ingreso"?b:s);return Number.isFinite(n)&&n<=Number.MAX_SAFE_INTEGER/100?n:null;
}
function categoryUnused(ledger,c){
 // Preserve category identity, historical labels, and links; do not assume
 // that an unfamiliar nested field is safe to rewrite.
 const hasKey=(v,id)=>v&&typeof v==="object"&&(Object.hasOwn(v,id)||Object.values(v).some(x=>hasKey(x,id)));
 return !Object.entries(ledger).some(([k,v])=>["categories","foundationBudgetAudit"].includes(k)?false:refers(v,c.id)||hasKey(v,c.id)||refers(v,c.name));
}
function budgetReadModel(ledger,audit,asOf,query={}){
 const actual=audit.budget.actualCRC,actualByKey=new Map((actual||[]).map(x=>[JSON.stringify([x.period,x.categoryId]),x.amountCRC]));
 const categories=ledger.categories.filter(c=>["Ingreso","Gasto","Pago deuda"].includes(c.type));
 const periods=ledger.periods.filter(p=>dateOK(p.date)&&monthOK(p.budgetMonth)).map(p=>({key:budgetKey(p),date:p.date,budgetMonth:p.budgetMonth,fortnight:p.fortnight}));
 const rows=[];
 for(const p of ledger.periods.filter(p=>dateOK(p.date)&&monthOK(p.budgetMonth)))for(const c of categories){
  const has=Object.hasOwn(p.categoryBudgets||{},c.id),spent=c.type==="Ingreso"||actual===null||audit.budget.status==="review_required"?null:actualByKey.get(JSON.stringify([budgetKey(p),c.id]))||0;
  if(!has&&c.active===false&&!spent)continue;
  const currency=p.categoryBudgetCurrencies?.[c.id]||"CRC",amount=has?p.categoryBudgets[c.id]:null;
  const plan=has?explicitPlanCRC(ledger,planAmount(amount),currency,c.type):null;
  rows.push({period:budgetKey(p),categoryId:c.id,amount,currency,planCRC:plan,actualCRC:spent,remainingCRC:plan!==null&&spent!==null?plan-spent:null,editable:manualAssignment(p,c,asOf)});
 }
 const selection=dashboardSelection(ledger,asOf,query),keys=new Set(selection.periods.map(budgetKey));
 const selectedRows=rows.filter(r=>keys.has(r.period));
 const summary=categories.map(c=>{
  const group=selectedRows.filter(r=>r.categoryId===c.id);
  const assigned=group.filter(r=>r.amount!==null);
  const planCRC=assigned.some(r=>r.planCRC===null)?null:assigned.reduce((n,r)=>n+r.planCRC,0);
  const actualCRC=c.type==="Ingreso"||audit.budget.status==="review_required"||!keys.size||group.some(r=>r.actualCRC===null)?null:group.reduce((n,r)=>n+r.actualCRC,0);
  return {categoryId:c.id,name:c.name,type:c.type,assigned:assigned.length>0,planCRC,actualCRC,remainingCRC:planCRC===null||actualCRC===null?null:planCRC-actualCRC,periods:group.map(r=>({period:r.period,amount:r.amount,currency:r.currency,editable:r.editable}))};
 }).filter(c=>c.assigned||c.actualCRC!==null&&c.actualCRC!==0);
 return {selection:{level:selection.level,value:selection.value,label:selection.label,options:selection.options},summary,selectedPeriods:periods.filter(p=>keys.has(p.key)),periods,categories:categories.map(c=>({id:c.id,name:c.name,type:c.type,active:c.active!==false,manageable:c.foundationCategory===true&&categoryUnused(ledger,c)})),rows,review:audit.budget.status==="review_required",note:"Disponible de la asignación, no saldo de efectivo. Plan USD a tasa actual explícita; gasto a tasa histórica. Ingresos aún sin ejecución auditada."};
}


// F5.3.4b: deliberately narrow, read-only preview for independent ordinary
// append operations. Existing history and all other domains must be identical.
const sameJson=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const fingerprint=async raw=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw))),b=>b.toString(16).padStart(2,"0")).join("");
function appendReconciliation(base,local,remote,asOf){
 const deny=reason=>({status:"manual_review",reason});
 const other=x=>Object.fromEntries(Object.entries(x).filter(([k])=>k!=="movements"&&k!=="movementSeq"));
 if(!sameJson(other(base),other(local))||!sameJson(other(base),other(remote)))return deny("other_domains_changed");
 if(!local.movements.slice(0,base.movements.length).every((m,i)=>sameJson(m,base.movements[i]))||local.movements.length<base.movements.length||
    !remote.movements.slice(0,base.movements.length).every((m,i)=>sameJson(m,base.movements[i]))||remote.movements.length<base.movements.length)return deny("history_changed");
 const ids=new Set();let seq=base.movementSeq??0;
 if(!Number.isSafeInteger(seq)||seq<0)return deny("sequence");
 for(const m of base.movements){
  if(typeof m.id!=="string"||!m.id||ids.has(m.id)||!Number.isSafeInteger(m.seq??0)||(m.seq??0)<0)return deny("identity_or_sequence");
  ids.add(m.id);seq=Math.max(seq,m.seq??0);
 }
 const left=local.movements.slice(base.movements.length),right=remote.movements.slice(base.movements.length);
 if(!left.length||!right.length)return deny("independent_appends_required");
 const allowed=["id","date","type","amount","currency","categoryId","period","description","account","paymentMethod","fxBuy","fxSell","fxRef","fxDate","splits"];
 try{
  for(const [ledger,added] of [[local,left],[remote,right]]){
   let n=seq;
   for(const m of added){
    if(ids.has(m.id)||usedOperationId(base,m.id))return deny("duplicate_operation");
    ids.add(m.id);
    if(m.foundationOrdinary!==true||m.debtId!==""||m.debt!==""||m.financedDebtId!==""||!Array.isArray(m.splits)||m.splits.length||
      !Object.keys(m).every(k=>allowed.includes(k)||["seq","createdAt","category","quarter","debtId","debt","financedDebtId","foundationOrdinary"].includes(k)))return deny("unsupported_movement");
    if(n>=Number.MAX_SAFE_INTEGER||m.seq!==++n||typeof m.createdAt!=="string"||!Number.isFinite(Date.parse(m.createdAt))||new Date(m.createdAt).toISOString()!==m.createdAt)return deny("sequence_or_timestamp");
    const input=Object.fromEntries(Object.entries(m).filter(([k])=>allowed.includes(k)&&k!=="splits"));
    const meta=validateCash(base,input,asOf);
    if(m.category!==meta.category||m.quarter!==meta.quarter)return deny("attribution_changed");
   }
   if(ledger.movementSeq!==n)return deny("sequence");
  }
  const merged=structuredClone(remote);let n=remote.movementSeq;
  for(const m of left){if(n>=Number.MAX_SAFE_INTEGER)return deny("sequence");merged.movements.push({...structuredClone(m),seq:++n})}
  merged.movementSeq=n;
  for(const x of [base,local,remote,merged])requireAudit(x,asOf);
  const balance=x=>auditFinancialLedger({ledger:x,asOf}).operatingBalance.evidenceCRC;
  const baseCRC=balance(base),localCRC=balance(local),remoteCRC=balance(remote),proposedCRC=balance(merged);
  if(![baseCRC,localCRC,remoteCRC,proposedCRC].every(Number.isFinite)||Math.abs(proposedCRC-(localCRC+remoteCRC-baseCRC))>0.005)return deny("balance_mismatch");
  return {status:"preview_ready",raw:JSON.stringify(merged),baseCRC,localCRC,remoteCRC,proposedCRC,localIds:left.map(m=>m.id),remoteIds:right.map(m=>m.id)};
 }catch{return deny("financial_validation")}
}

export async function createLabApplication({origin,productionOrigin,profile,scope,authorize,indexedDB,fetcher,backup,encryptedCache,sessionPolicy,deviceLifecycle,sessionClock=()=>Math.floor(Date.now()/1000),clock=()=>new Date().toISOString()}={}){
 const u=new URL(origin),p=new URL(productionOrigin);
 check(scope==="lab"&&["daniel","glory"].includes(profile)&&u.origin===origin&&p.origin===productionOrigin&&u.protocol==="https:"&&p.protocol==="https:"&&u.hostname!==p.hostname,"Lab identity required");
 check(typeof authorize==="function"&&typeof backup?.prepare==="function"&&typeof backup?.verifyFile==="function","Explicit authorization and backup dependencies required");
 check(sessionPolicy===undefined||sessionPolicy==="strict-encrypted-lab"&&encryptedCache&&typeof sessionClock==="function","Strict encrypted Lab session required");
 const strict=sessionPolicy==="strict-encrypted-lab";
 const doc=deviceLifecycle?.document??globalThis.document,win=deviceLifecycle?.window??globalThis.window;
 const IDLE=300;
 let closed=false,cache,binding,expires,lastTime,lastActivity,timer;
 const cleanup=[],lockObservers=new Set();
 function onLock(listener){
  check(typeof listener==="function","Lock observer required");
  if(closed){listener();return ()=>{}}
  lockObservers.add(listener);return ()=>lockObservers.delete(listener);
 }
 function lock(){
  if(closed)return;closed=true;binding=undefined;cache?.close();
  if(timer!==undefined)clearTimeout(timer);
  for(const dispose of cleanup.splice(0))dispose();
  const observers=[...lockObservers];lockObservers.clear();for(const listener of observers)try{listener()}catch{}
 }
 function timeAllowed(now){return Number.isSafeInteger(now)&&now>=0&&(lastTime===undefined||now>=lastTime)&&(lastActivity===undefined||now-lastActivity<IDLE)}
 function enforceDevice(){
  if(closed)return;
  try{const now=sessionClock();if(!timeAllowed(now)||expires!==undefined&&now>=expires||doc?.visibilityState==="hidden")lock();}catch{lock()}
 }
 function schedule(){
  if(timer!==undefined)clearTimeout(timer);
  if(!closed&&win&&lastActivity!==undefined){
   const now=sessionClock(),until=Math.min(lastActivity+IDLE,expires??lastActivity+IDLE);
   timer=setTimeout(()=>{enforceDevice();if(!closed)schedule()},Math.max(1,(until-now)*1000));
   timer?.unref?.();
  }
 }
 function listen(target,event,fn){
  if(!target?.addEventListener)return;
  target.addEventListener(event,fn);cleanup.push(()=>target.removeEventListener(event,fn));
 }
 function installDevice(){
  if(!strict)return;
  const activity=e=>{if(e.isTrusted!==true)return;enforceDevice();if(!closed){lastActivity=sessionClock();schedule()}};
  listen(doc,"visibilitychange",()=>{if(doc.visibilityState!=="visible")lock()});
  listen(doc,"freeze",lock);listen(win,"pagehide",lock);listen(win,"offline",lock);
  for(const e of ["pointerdown","keydown","touchstart"])listen(doc,e,activity);
  enforceDevice();schedule();
 }
 async function authorized(){
  check(!closed,"Application locked");
  try{
   const actor=await authorize();
   check(!closed&&actor?.profile===profile&&Array.isArray(actor.scopes)&&actor.scopes.includes("lab"),"Lab authorization required");
   if(strict){
    const now=sessionClock();
    check(timeAllowed(now)&&doc?.visibilityState!=="hidden"&&typeof actor.sessionBinding==="string"&&/^[a-f0-9]{64}$/.test(actor.sessionBinding)&&Number.isSafeInteger(actor.expiresAt)&&actor.expiresAt>now&&actor.expiresAt-now<=28800,"Strict session authorization required");
    if(binding===undefined){binding=actor.sessionBinding;expires=actor.expiresAt;lastActivity=now}
    check(binding===actor.sessionBinding&&expires===actor.expiresAt,"Session changed; authorization required");
    lastTime=now;
   }
   return actor;
  }catch(e){if(strict)lock();throw e}
 }
 await authorized();
 const network=fetcher??globalThis.fetch;
 const transport=createTransport({origin,profile,scope,fetcher:strict?async(url,init)=>{await authorized();const headers=new Headers(init.headers);headers.set("X-OLO-Session-Binding",binding);const response=await network(url,{...init,headers});await authorized();return response}:fetcher});
 // Explicit synthetic opt-in only. No automatic migration or plaintext fallback.
 cache=await openLocalLedger({profile,scope,indexedDB,encrypted:encryptedCache});
 try{await authorized();installDevice();check(!closed,"Application locked")}catch(e){lock();cache.close();throw e}
 async function state(){await authorized();const s=await cache.load();await authorized();return s}
 function summary(s){return {profile,scope,generation:s.generation,revision:s.revision,pending:!!s.pending,queued:!!s.queued,empty:working(s)===null}}
 async function view(asOf,preferences={},requestedModule="dashboard",movementQuery={},dashboardQuery={},budgetQuery={}){
  const s=await state(),raw=working(s);
  const actor=await authorized();
  const context=createProfileContext({actor,scope});check(context.profile===profile,"Lab authorization required");
  if(raw===null)return {...summary(s),financial:null,configuration:resolveProfilePreferences({context,ledger:{settings:{}},preferences}),displayRate:null};
  const ledger=parse(raw),audit=auditFinancialLedger({ledger,asOf}),engine=createFinancialEngine({ledger,asOf});
  const configuration=resolveProfilePreferences({context,ledger,preferences});
  const moduleView=requestedModule!=="dashboard"&&configuration.visibleModules.includes(requestedModule)?moduleReadModel({ledger,configuration,engine,audit,asOf,module:requestedModule,movementQuery}):null;
  const result={...summary(s),configuration,moduleView,cashForm:requestedModule==="movements"?cashInput(ledger,asOf):null,budgetForm:requestedModule==="plan"?{...budgetReadModel(ledger,audit,asOf,budgetQuery),calendar:calendarModel(ledger,asOf,configuration.payDays)}:null,capitalForm:["capital","projects"].includes(requestedModule)&&configuration.visibleModules.includes(requestedModule)?capitalModel(ledger,asOf,requestedModule):null,specializedForm:["debts","shared"].includes(requestedModule)&&configuration.visibleModules.includes(requestedModule)?specializedModel(ledger,asOf,requestedModule):null,dashboard:requestedModule==="dashboard"?{...dashboardReadModel(ledger,engine,audit,asOf,configuration.payDays,dashboardQuery),collectionReminders:configuration.visibleModules.includes("shared")?specializedModel(ledger,asOf,"shared").charges.filter(c=>c.remaining>0&&dateOK(c.dueDate)&&c.dueDate<=new Date(Date.parse(asOf+"T00:00:00Z")+7*86400000).toISOString().slice(0,10)).sort((a,b)=>a.dueDate.localeCompare(b.dueDate)).map(c=>({id:c.id,person:c.person,description:c.description,dueDate:c.dueDate,remaining:c.remaining,currency:c.currency})):[]}:null,futurePlan:requestedModule==="future"&&configuration.visibleModules.includes("future")?futurePlan(ledger,audit,asOf,configuration.payDays):null,displayRate:explicitDisplayRate(ledger),financial:{operatingBalance:audit.operatingBalance,budget:audit.budget,debt:audit.debt,findings:audit.findings,legacyProjection:engine.allProjectedRows(),financialAuditComplete:false}};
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
  check(Object.keys(movement).every(k=>["id","date","type","amount","currency","categoryId","period","description","account","paymentMethod","fxBuy","fxSell","fxRef","fxDate","splits"].includes(k)),"Specialized movement not supported");
  const s=await state();check(s.generation===expectedGeneration&&working(s)!==null,"Local ledger changed; refresh first");
  const ledger=parse(working(s));
  check(!usedOperationId(ledger,movement.id),"Movement ID already recorded");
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
  ledger.movements.push({...structuredClone(movement),seq,createdAt,category:cats[0].name,quarter:period.quarter||"",splits:validateSplits(ledger,movement),debtId:"",debt:"",financedDebtId:"",foundationOrdinary:true});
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
   check(obj(patch)&&Object.keys(patch).length>0&&Object.keys(patch).every(k=>["amount","description","categoryId","account","paymentMethod","splits"].includes(k)),"Only amount, description, category, account, payment method and splits can be edited");
   const candidate={...old,...structuredClone(patch)};
   check(Array.isArray(candidate.splits),"Invalid split list");
   const input=Object.fromEntries(Object.entries(candidate).filter(([k])=>["id","date","type","amount","currency","categoryId","period","description","account","paymentMethod","fxBuy","fxSell","fxRef","fxDate","splits"].includes(k)));
   if(!candidate.splits.length)delete input.splits;
   const meta=validateCash(ledger,input,asOf);next={...candidate,...meta,splits:validateSplits(ledger,input)};ledger.movements[index]=next;
  }else ledger.movements.splice(index,1);
  if(ledger.foundationCashAudit===undefined)ledger.foundationCashAudit=[];
  check(Array.isArray(ledger.foundationCashAudit),"Invalid movement audit");
  ledger.foundationCashAudit.push({id,operation:remove?"delete":"edit",at,before:old,after:next});
  requireAudit(ledger,asOf);await authorized();
  const stage=s.pending?.inFlight?cache.stageNext:cache.stage;
  return summary(await stage({raw:JSON.stringify(ledger),operationId:op(),expectedGeneration}));
 }
 async function previewIncome({command,asOf}={}){
  check(dateOK(asOf),"Invalid audit date");const s=await state();check(working(s)!==null,"Empty Lab ledger");
  const ledger=parse(working(s));requireAudit(ledger,asOf);
  const actor=await authorize(),context=createProfileContext({actor,scope});check(context.profile===profile,"Lab authorization required");
  const pay=resolveProfilePreferences({context,ledger}).payDays;
  const rows=incomePreview(ledger,command,asOf,pay,(a,c,t)=>explicitPlanCRC(ledger,a,c,t));
  await authorized();return {generation:s.generation,rows,plannedOnly:true};
 }
 async function budgetCommand({command,expectedGeneration,asOf}={}){
  check(obj(command)&&dateOK(asOf),"Invalid budget command");
  const s=await state();check(s.generation===expectedGeneration&&working(s)!==null,"Local ledger changed; refresh first");
  const ledger=parse(working(s)),before=auditFinancialLedger({ledger,asOf});requireAudit(ledger,asOf);
  const at=clock();check(typeof at==="string"&&Number.isFinite(Date.parse(at))&&new Date(at).toISOString()===at,"Invalid creation timestamp");
  let entry;
  if(command.kind==="appendPeriod"||command.kind==="scheduleIncome"){
   const actor=await authorize(),context=createProfileContext({actor,scope});check(context.profile===profile,"Lab authorization required");
   const pay=resolveProfilePreferences({context,ledger}).payDays;
   if(command.kind==="appendPeriod"){
    check(Object.keys(command).every(k=>["kind","expectedKey"].includes(k)),"Invalid period command");
    const p=nextPeriod(ledger,asOf,pay);check(command.expectedKey===p.key,"Period preview changed; refresh");
    ledger.periods.push(p);entry={kind:"appendPeriod",at,before:null,after:p};
   }else{
    const rows=incomePreview(ledger,command,asOf,pay,(a,c,t)=>explicitPlanCRC(ledger,a,c,t));applyIncomeSchedule(ledger,command,rows);
    entry={kind:"scheduleIncome",at,categoryId:command.categoryId,frequency:command.frequency,before:null,after:rows};
   }
  }else if(command.kind==="assign"){
   check(Object.keys(command).every(k=>["kind","period","categoryId","amount","currency"].includes(k)),"Unsupported assignment fields");
   const ps=ledger.periods.filter(p=>budgetKey(p)===command.period),cs=ledger.categories.filter(c=>c.id===command.categoryId);
   check(ps.length===1&&cs.length===1&&manualAssignment(ps[0],cs[0],asOf),"Only manual current or future ordinary assignments can be edited");
   const p=ps[0],c=cs[0],id=c.id;
   check(validMoney(command.amount)&&["CRC","USD"].includes(command.currency)&&explicitPlanCRC(ledger,command.amount,command.currency,c.type)!==null,"Invalid assignment or current FX requires review");
   for(const k of ["categoryBudgets","categoryBudgetCurrencies","categoryBudgetSources"])check(p[k]===undefined||obj(p[k]),"Invalid budget mapping");
   entry={kind:"assign",period:command.period,categoryId:id,at,before:{amount:p.categoryBudgets?.[id]??null,currency:p.categoryBudgetCurrencies?.[id]??null,source:p.categoryBudgetSources?.[id]??null},after:{amount:command.amount,currency:command.currency,source:"manual"}};
   p.categoryBudgets={...p.categoryBudgets,[id]:command.amount};p.categoryBudgetCurrencies={...p.categoryBudgetCurrencies,[id]:command.currency};p.categoryBudgetSources={...p.categoryBudgetSources,[id]:"manual"};
  }else if(command.kind==="createCategory"){
   check(Object.keys(command).every(k=>["kind","id","name","type"].includes(k))&&typeof command.id==="string"&&/^[A-Za-z0-9_-]{16,80}$/.test(command.id)&&["Ingreso","Gasto"].includes(command.type),"Invalid category identity or type");
   const name=typeof command.name==="string"?command.name.trim():"";
   check(name.length>0&&name.length<=100&&!usedOperationId(ledger,command.id)&&!ledger.categories.some(c=>String(c.name).trim().toLocaleLowerCase("es")===name.toLocaleLowerCase("es")),"Category name or ID already exists or invalid");
   const c={id:command.id,name,type:command.type,active:true,budgetable:true,foundationCategory:true};
   if(c.type==="Ingreso")c.incomeConfig={projectAutomatically:false};
   ledger.categories.push(c);entry={kind:"createCategory",categoryId:c.id,at,before:null,after:c};
  }else if(command.kind==="archiveCategory"||command.kind==="renameCategory"){
   check(Object.keys(command).every(k=>["kind","categoryId","name"].includes(k)),"Unsupported category fields");
   const matches=ledger.categories.filter(c=>c.id===command.categoryId),c=matches[0];
   check(matches.length===1&&c.foundationCategory===true&&manualCategory(c)&&categoryUnused(ledger,c),"Category has historical or specialized references; review required");
   const old=structuredClone(c);
   if(command.kind==="archiveCategory")c.active=false;
   else{const name=typeof command.name==="string"?command.name.trim():"";check(name.length>0&&name.length<=100&&!ledger.categories.some(x=>x!==c&&String(x.name).trim().toLocaleLowerCase("es")===name.toLocaleLowerCase("es")),"Category name already exists or invalid");c.name=name}
   entry={kind:command.kind,categoryId:c.id,at,before:old,after:c};
  }else throw Error("Unsupported budget command");
  if(ledger.foundationBudgetAudit===undefined)ledger.foundationBudgetAudit=[];
  check(Array.isArray(ledger.foundationBudgetAudit),"Invalid budget audit");
  ledger.foundationBudgetAudit.push(entry);
  requireAudit(ledger,asOf);
  const after=auditFinancialLedger({ledger,asOf});
  check(before.operatingBalance.evidenceCRC===after.operatingBalance.evidenceCRC&&JSON.stringify(before.budget.actualCRC)===JSON.stringify(after.budget.actualCRC),"Budget edit changed financial history");
  await authorized();
  const stage=s.pending?.inFlight?cache.stageNext:cache.stage;
  return summary(await stage({raw:JSON.stringify(ledger),operationId:op(),expectedGeneration}));
 }
 async function simulateDebt({debtId,payment,annualRate,asOf}={}){
  check(dateOK(asOf),"Invalid simulation date");
  const s=await state();check(working(s)!==null,"Empty Lab ledger");
  const result=previewDebtPlan(parse(working(s)),{debtId,payment,annualRate},asOf);
  await authorized();return {...result,generation:s.generation};
 }
 async function specializedCommand({command,expectedGeneration,asOf}={}){
  check(dateOK(asOf),"Invalid audit date");
  const s=await state();check(s.generation===expectedGeneration&&working(s)!==null,"Local ledger changed; refresh first");
  const ledger=parse(working(s));requireAudit(ledger,asOf);
  const before=auditFinancialLedger({ledger,asOf}),at=clock();
  check(typeof at==="string"&&Number.isFinite(Date.parse(at))&&new Date(at).toISOString()===at,"Invalid creation timestamp");
  check(!usedOperationId(ledger,command?.id)&&!(command?.kind==="collect"&&usedOperationId(ledger,"m-"+command.id)),"Invalid or duplicate operation ID");
  if(command?.kind==="createGroup"&&Array.isArray(command.participants)&&command.participants.length<=20)check(command.participants.every((_,i)=>!usedOperationId(ledger,command.id+"-"+(i+1))),"Duplicate group participant ID");
  const delta=applySpecialized(ledger,command,asOf,at);
  requireAudit(ledger,asOf);const after=auditFinancialLedger({ledger,asOf});
  check(Number.isFinite(before.operatingBalance.evidenceCRC)&&Number.isFinite(after.operatingBalance.evidenceCRC)&&Math.abs(after.operatingBalance.evidenceCRC-before.operatingBalance.evidenceCRC-delta)<0.005,"Specialized cash delta mismatch");
  if(["recordDebtStatement","updateDebtTerms","updateCharge"].includes(command.kind))check(JSON.stringify(before.budget.actualCRC)===JSON.stringify(after.budget.actualCRC),"Debt metadata changed budget history");
  await authorized();const stage=s.pending?.inFlight?cache.stageNext:cache.stage;
  return summary(await stage({raw:JSON.stringify(ledger),operationId:op(),expectedGeneration}));
 }
 async function capitalCommand({command,expectedGeneration,asOf}={}){
  check(dateOK(asOf),"Invalid audit date");
  const s=await state();check(s.generation===expectedGeneration&&working(s)!==null,"Local ledger changed; refresh first");
  const ledger=parse(working(s));requireAudit(ledger,asOf);
  const before=auditFinancialLedger({ledger,asOf}),at=clock();
  check(typeof at==="string"&&Number.isFinite(Date.parse(at))&&new Date(at).toISOString()===at,"Invalid creation timestamp");
  check(!usedOperationId(ledger,command?.id),"Invalid or duplicate operation ID");
  const delta=applyCapital(ledger,command,asOf,at,before.operatingBalance.evidenceCRC);
  requireAudit(ledger,asOf);const after=auditFinancialLedger({ledger,asOf});
  check(Number.isFinite(before.operatingBalance.evidenceCRC)&&Number.isFinite(after.operatingBalance.evidenceCRC)&&Math.abs(after.operatingBalance.evidenceCRC-before.operatingBalance.evidenceCRC-delta)<0.005,"Capital cash delta mismatch");
  if(command.kind!=="reserveTransfer")check(JSON.stringify(before.budget.actualCRC)===JSON.stringify(after.budget.actualCRC),"Association changed budget history");
  await authorized();const stage=s.pending?.inFlight?cache.stageNext:cache.stage;
  return summary(await stage({raw:JSON.stringify(ledger),operationId:op(),expectedGeneration}));
 }
 async function previewMobile({text,asOf}={}){
  const s=await state();check(working(s)!==null,"Empty Lab ledger");
  const ledger=parse(working(s)),movement=mobileDraft(text,profile);validateCash(ledger,movement,asOf);requireAudit(ledger,asOf);
  check(!usedOperationId(ledger,movement.id),"Movement ID already recorded");
  await authorized();return {profile,scope,generation:s.generation,movement,deltaCRC:recordedCRC(movement,movement.type==="Ingreso"?"receive":"pay").value*(movement.type==="Ingreso"?1:-1)};
 }
 async function commitMobile({text,expectedGeneration,asOf,confirmation}={}){
  check(confirmation==="confirm-lab-mobile-draft","Explicit mobile confirmation required");
  const p=await previewMobile({text,asOf});check(p.generation===expectedGeneration,"Local ledger changed; refresh first");
  return addCashMovement({movement:p.movement,expectedGeneration,asOf});
 }
 async function simulateCash({asOf,income,expense}={}){
  check(validMoney(income)&&validMoney(expense)&&dateOK(asOf),"Invalid scenario");
  const s=await state();check(working(s)!==null,"Empty Lab ledger");
  const a=auditFinancialLedger({ledger:parse(working(s)),asOf});
  const base=a.operatingBalance.status==="review_required"?null:a.operatingBalance.evidenceCRC;
  check(Number.isFinite(base),"Operating balance requires review");
  await authorized();return {asOf,generation:s.generation,baseCRC:base,incomeCRC:income,expenseCRC:expense,scenarioCRC:base+income-expense,persisted:false};
 }
 async function previewSyncReconciliation({asOf}={}){
  check(dateOK(asOf),"Valid reconciliation date required");
  const s=await state(),identity={generation:s.generation,baseRevision:s.revision,readOnly:true,applyAllowed:false};
  if(!s.pending||!s.confirmed)return {...identity,status:"manual_review",reason:"common_base_required"};
  const remote=await transport.pull();await authorized();
  if(!remote||remote.revision<=s.revision)return {...identity,status:"manual_review",reason:"newer_remote_required"};
  const proposal=appendReconciliation(parse(s.confirmed),parse(working(s)),parse(remote.raw),asOf);
  const raw=proposal.raw;delete proposal.raw;
  const proposedDigest=raw===undefined?null:await fingerprint(raw);
  const latest=await state();
  check(sameJson(s,latest),"Local ledger changed; refresh first");
  await authorized();
  return {...identity,...proposal,applyAllowed:proposal.status==="preview_ready"&&!!encryptedCache&&!s.pending.inFlight&&!s.queued&&!s.reconciliationArchive,remoteRevision:remote.revision,remoteDigest:remote.sha256,proposedDigest,receiptUnresolved:s.pending.inFlight,asOf};
 }
 // Explicit Lab rehearsal; never upload here. Normal sync still uses server
 // parent CAS and read-back receipt. Recompute the exact reviewed proposal.
 async function applySyncReconciliation({asOf,expectedGeneration,remoteRevision,remoteDigest,proposedDigest,confirmation}={}){
  check(encryptedCache&&confirmation==="apply-synthetic-reconciliation","Explicit encrypted Lab reconciliation required");
  check(dateOK(asOf)&&Number.isSafeInteger(expectedGeneration)&&Number.isSafeInteger(remoteRevision)&&typeof remoteDigest==="string"&&/^[a-f0-9]{64}$/.test(remoteDigest)&&typeof proposedDigest==="string"&&/^[a-f0-9]{64}$/.test(proposedDigest),"Invalid reconciliation review");
  const s=await state();
  check(s.generation===expectedGeneration&&s.confirmed&&s.pending&&!s.pending.inFlight&&!s.queued,"Pending receipt unresolved or local state changed");
  check(!s.reconciliationArchive,"Reconciliation archive occupied");
  const remote=await transport.pull();await authorized();
  check(remote&&remote.revision===remoteRevision&&remote.sha256===remoteDigest&&remote.revision>s.revision,"Remote ledger changed; review again");
  const proposal=appendReconciliation(parse(s.confirmed),parse(s.pending.raw),parse(remote.raw),asOf);
  check(proposal.status==="preview_ready"&&await fingerprint(proposal.raw)===proposedDigest,"Reconciliation proposal changed; review again");
  await authorized();
  const saved=await cache.stageReconciliation({remote,raw:proposal.raw,operationId:op(),expectedGeneration,expectedPendingId:s.pending.id,expectedPendingDigest:s.pending.digest,proposedDigest});
  await authorized();
  return {...summary(saved),status:"staged",archived:true,uploaded:false};
 }
 async function reviewSyncConflict(){await authorized();const result=await inspectSyncConflict({cache,transport});await authorized();return result}
 async function recoverSyncReceipt(){await authorized();check(encryptedCache,"Encrypted Lab recovery required");const result=await recoverPendingReceipt({cache,transport,authorize:authorized});await authorized();return result}
 async function synchronize(){await authorized();const result=await syncOnce({cache,transport});await authorized();return result}
 // Back up the exact latest locally stored bytes, including queued drafts.
 // Export is not proof of storage; verification checks the actual selected file.
 async function rehearseDeviceRecovery({file,password,expectedId,rehearsalPassword,confirmation,asOf}={}){
  await authorized();check(encryptedCache&&dateOK(asOf),"Encrypted Lab and valid audit date required");
  return rehearseLabRecovery({file,password,profile,expectedId,rehearsalPassword,indexedDB,authorize:authorized,confirmation,review:async s=>{
   const snapshots=[["confirmed",s.confirmed],["pending",s.pending?.raw],["queued",s.queued?.raw],["archiveConfirmed",s.reconciliationArchive?.confirmed],["archivePending",s.reconciliationArchive?.pending?.raw]];
   const rows=[];
   for(const [kind,raw] of snapshots){
    if(raw==null)continue;
    const ledger=parse(raw),audit=auditFinancialLedger({ledger,asOf});
    rows.push({kind,sha256:await fingerprint(raw),movementCount:ledger.movements.length,periodCount:ledger.periods.length,debtCount:ledger.debts.length,balanceCRC:audit.operatingBalance.evidenceCRC,balanceStatus:audit.operatingBalance.status,budgetStatus:audit.budget.status,debtStatus:audit.debt.status,findings:audit.findings});
   }
   return {asOf,snapshots:rows,financialReviewRequired:rows.some(r=>[r.balanceStatus,r.budgetStatus,r.debtStatus].includes("review_required")||r.findings.length>0),liveMigrationAllowed:false};
  }});
 }
 async function prepareDeviceRecovery({password,expectedGeneration,confirmation}={}){
  await authorized();check(encryptedCache&&confirmation==="export-synthetic-device-recovery","Explicit encrypted Lab recovery export required");
  const result=await cache.prepareRecoveryBundle({password,expectedGeneration});await authorized();return result;
 }
 async function verifyDeviceRecovery({file,password,expectedId,expectedGeneration}={}){
  await authorized();check(encryptedCache,"Encrypted Lab recovery required");
  const result=await cache.verifyRecoveryBundle({file,password,expectedId,expectedGeneration});await authorized();return result;
 }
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
 return Object.freeze({view,seed,addCashMovement,changeCashMovement,budgetCommand,previewIncome,specializedCommand,simulateDebt,capitalCommand,previewMobile,commitMobile,simulateCash,synchronize,recoverSyncReceipt,reviewSyncConflict,previewSyncReconciliation,applySyncReconciliation,rehearseDeviceRecovery,prepareDeviceRecovery,verifyDeviceRecovery,prepareBackup,verifyBackup,onLock,lock});
}
