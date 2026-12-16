// Shared pure dashboard read model; extracted without changing financial semantics.
import {auditFinancialLedger,recordedCRC} from "../engine/financial-audit.mjs";
import {remainingFinancialHorizon} from "./budget-calendar.mjs";
const check=(ok,message)=>{if(!ok)throw Error(message)};
const obj=x=>x&&typeof x==="object"&&!Array.isArray(x);
const dateOK=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+"T00:00:00Z"))&&new Date(s+"T00:00:00Z").toISOString().slice(0,10)===s;
const budgetKey=p=>p.key||p.quarter+"-"+p.n;
const monthOK=s=>typeof s==="string"&&/^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const validMoney=v=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=Number.MAX_SAFE_INTEGER/100&&Math.abs(v*100-Math.round(v*100))<0.00001;
export function explicitDisplayRate(ledger){
 const {fxBuy,fxSell}=ledger.settings;
 const positive=v=>(typeof v==="number"||typeof v==="string"&&v.trim()!=="")&&Number.isFinite(Number(v))&&Number(v)>0;
 if(!positive(fxBuy)||!positive(fxSell)||Number(fxSell)<Number(fxBuy))return null;
 const rate=Number(fxBuy)/2+Number(fxSell)/2;
 return Number.isFinite(rate)&&rate>0?rate:null;
}
export const planAmount=v=>typeof v==="number"||typeof v==="string"&&v.trim()!==""?Number(v):NaN;
export function explicitPlanCRC(ledger,amount,currency,type){
 if(!validMoney(amount)||!["CRC","USD"].includes(currency))return null;
 if(currency==="CRC"||amount===0)return amount;
 const b=Number(ledger.settings.fxBuy),s=Number(ledger.settings.fxSell);
 if(explicitDisplayRate(ledger)===null)return null;
 const n=amount*(type==="Ingreso"?b:s);return Number.isFinite(n)&&n<=Number.MAX_SAFE_INTEGER/100?n:null;
}

export function availableReadModel(ledger,audit,asOf,paydays){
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
export function dashboardSelection(ledger,asOf,query={}){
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
export function dashboardReadModel(ledger,engine,audit,asOf,paydays,query={}){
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

