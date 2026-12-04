// F3.4: evidence-based read-only financial audit. No implicit repair.
import {createFinancialEngine} from "./financial-engine.mjs";
const validDate=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+"T00:00:00Z"))&&new Date(s+"T00:00:00Z").toISOString().slice(0,10)===s;
const money=v=>(typeof v==="number"||typeof v==="string"&&v.trim()!=="")&&Number.isFinite(Number(v))&&Math.abs(Number(v))<=Number.MAX_SAFE_INTEGER/100;
const positive=v=>money(v)&&Number(v)>0;
const currency=v=>v==="CRC"||v==="USD";
const linkedRefund=m=>!!(m.receivableChargeId&&m.receivablePaymentId&&m.cashFlowKind==="cobro_reembolso");
const movementIntent=m=>m.type==="Ingreso"||linkedRefund(m)?"receive":"pay";
const stamp=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}T/.test(s)&&Number.isFinite(Date.parse(s));
const close=(a,b)=>Math.abs(a-b)<0.005;
const key=p=>p.key||p.quarter+"-"+p.n;
// Strict conversion for recorded money. A historical quote is evidence, not a
// license to silently rewrite the original record or use the current quote.
export function recordedCRC(record,intent){
 if(!record||!money(record.amount)||!currency(record.currency)||!["receive","pay"].includes(intent))return {value:null,reason:"invalid_money"};
 const amount=Number(record.amount);
 if(record.currency==="CRC"||amount===0)return {value:amount,source:"original_crc_or_zero"};
 const field=intent==="receive"?"fxBuy":"fxSell";
 if(!positive(record[field]))return {value:null,reason:"missing_historical_fx"};
 if(positive(record.fxBuy)&&positive(record.fxSell)&&Number(record.fxSell)<Number(record.fxBuy))return {value:null,reason:"inconsistent_historical_fx"};
 if(!validDate(record.fxDate)||!validDate(record.date)||record.fxDate>record.date)return {value:null,reason:"unverified_fx_date"};
 const value=amount*Number(record[field]);
 return money(value)?{value,source:"recorded_fx",quoteDate:record.fxDate}:{value:null,reason:"invalid_money"};
}
export function auditFinancialLedger({ledger,asOf}={}){
 if(!validDate(asOf)||!ledger||!ledger.settings||!["periods","movements","debts","reserves","categories"].every(k=>Array.isArray(ledger[k])))throw Error("Explicit ledger and audit date required");
 const data=structuredClone(ledger),findings=[],seen=new Set(),unknown={cash:false,budget:false,debt:false};
 const issue=(domain,code,collection,id,details={})=>{
  const k=[domain,code,collection,id].join(":");if(seen.has(k))return;
  seen.add(k);findings.push({domain,code,collection,id,...details});unknown[domain]=true;
 };
 const ref=(r,i)=>typeof r?.id==="string"&&r.id?r.id:"#"+i;
 const groups={periods:data.periods,movements:data.movements,debts:data.debts,reserves:data.reserves,categories:data.categories,reconciliations:data.reconciliations||[],reserveMovements:data.reserveMovements||[]};
 for(const [collection,rows] of Object.entries(groups)){
  if(!Array.isArray(rows)||rows.some(r=>!r||typeof r!=="object"||Array.isArray(r)))throw Error("Invalid record collection: "+collection);
  const ids=new Set();
  const domains=collection==="movements"?["cash","budget","debt"]:collection==="periods"?["cash","budget"]:collection==="categories"?["budget"]:collection==="debts"?["debt"]:collection==="reserveMovements"||collection==="reserves"?["cash","budget"]:["cash"];
  rows.forEach((r,i)=>{
   const id=collection==="periods"?key(r):r.id;
   if(typeof id!=="string"||!id||id.includes("undefined")||ids.has(id))for(const domain of domains)issue(domain,"missing_or_duplicate_id",collection,ref(r,i));
   ids.add(id);
  });
 }
 const index=(rows,field)=>{const result=new Map();for(const row of rows){const k=row?.[field];let group=result.get(k);if(!group)result.set(k,group=[]);group.push(row)}return result};
 const debtById=index(data.debts,"id"),debtByName=index(data.debts,"name"),reserveById=index(data.reserves,"id");
 const quoteByDate=index(Array.isArray(data.settings.fxHistory)?data.settings.fxHistory:[],"date");
 function converted(r,intent,domain,collection,id){
  const c=recordedCRC(r,intent);
  if(c.value===null){
   const quoteDate=validDate(r.fxDate)&&r.fxDate<=r.date?r.fxDate:r.date;
   const candidates=(quoteByDate.get(quoteDate)||[]).filter(q=>q&&positive(q.buy)&&positive(q.sell)&&Number(q.sell)>=Number(q.buy));
   const candidate=candidates.length===1?{date:quoteDate,buy:Number(candidates[0].buy),sell:Number(candidates[0].sell)}:null;
   issue(domain,c.reason,collection,id,{historicalQuoteCandidate:candidate});
  }
  return c.value;
 }
 const periods=[...data.periods].sort((a,b)=>String(a.date).localeCompare(String(b.date)));
 const periodIds=new Set(periods.map(key)),catIds=new Set(data.categories.map(c=>c.id)),debtIds=new Set(data.debts.map(d=>d.id)),reserveIds=new Set(data.reserves.map(r=>r.id));
 for(const p of periods){
  if(!validDate(p.date)){issue("cash","invalid_date","periods",key(p));issue("budget","invalid_date","periods",key(p))}
  for(const [cid,amount] of Object.entries(p.categoryBudgets||{})){
   if(!money(amount)||Number(amount)<0||!catIds.has(cid)||!currency(p.categoryBudgetCurrencies?.[cid]||"CRC"))issue("budget","invalid_budget_assignment","periods",key(p)+"/"+cid);
  }
 }
 const recs=groups.reconciliations;
 for(const [i,r] of recs.entries())if(!validDate(r.date))issue("cash","invalid_date","reconciliations",ref(r,i));
 const eligible=recs.filter(r=>validDate(r.date)&&r.date<=asOf).sort((a,b)=>a.date.localeCompare(b.date)||String(a.createdAt||"").localeCompare(String(b.createdAt||"")));
 const rec=eligible.at(-1),first=periods[0];
 let balance=null;
 if(rec){
  balance=converted(rec,"receive","cash","reconciliations",rec.id);
  if(eligible.filter(r=>r.date===rec.date).length>1&&eligible.filter(r=>r.date===rec.date).some(r=>!stamp(r.createdAt)))issue("cash","ambiguous_reconciliation_order","reconciliations",rec.id);
 }else if(first&&validDate(first.date)&&first.date<=asOf&&first.opening!==null&&first.opening!==undefined){
  balance=converted({amount:first.opening,currency:first.openingCurrency||"CRC",date:first.date,fxBuy:first.openingFxBuy,fxSell:first.openingFxSell,fxDate:first.openingFxDate},"receive","cash","periods",key(first));
 }else issue("cash","opening_not_established","periods",first?key(first):"none");
 const start=rec?.date||first?.date;
 function included(r,collection,id,isMovement){
  if(!validDate(r.date)){issue("cash","invalid_date",collection,id);return false}
  if(r.date>asOf||!start)return false;
  if(r.date<start){
   // A record entered after a reconciliation but backdated before it needs
   // review; the bank snapshot may already include it. Never double count.
   if(rec&&stamp(rec.createdAt)&&stamp(r.createdAt)&&Date.parse(r.createdAt)>Date.parse(rec.createdAt))issue("cash","backdated_after_reconciliation",collection,id);
   return false;
  }
  if(!rec||r.date>start)return true;
  if(isMovement&&rec.afterSeq!==undefined&&rec.afterSeq!==null&&money(rec.afterSeq)&&Number.isSafeInteger(Number(rec.afterSeq))&&Number(rec.afterSeq)>=0&&money(r.seq)&&Number.isSafeInteger(Number(r.seq))&&Number(r.seq)>0)return Number(r.seq)>Number(rec.afterSeq);
  if(stamp(rec.createdAt)&&stamp(r.createdAt))return Date.parse(r.createdAt)>Date.parse(rec.createdAt);
  issue("cash","ambiguous_same_day_order",collection,id);return false;
 }
 const actualByPeriod=new Map();
 function addActual(period,cid,value){const k=JSON.stringify([period,cid]);actualByPeriod.set(k,(actualByPeriod.get(k)||0)+value)}
 for(const [i,m] of data.movements.entries()){
  const id=ref(m,i),refund=linkedRefund(m),expense=m.type==="Gasto"||m.type==="Pago deuda",cash=included(m,"movements",id,true);
  if(!validDate(m.date)){issue("budget","invalid_date","movements",id);issue("debt","invalid_date","movements",id);continue}
  if(m.date>asOf)continue;
  if(!money(m.amount)||Number(m.amount)<0||!currency(m.currency)){issue("cash","invalid_money","movements",id);issue("budget","invalid_money","movements",id);issue("debt","invalid_money","movements",id);continue}
  if(!["Ingreso","Gasto","Pago deuda"].includes(m.type)&&!refund){issue("cash","unknown_movement_type","movements",id);issue("budget","unknown_movement_type","movements",id);continue}
  const financed=m.type==="Gasto"&&!!m.financedDebtId;
  if(m.financedDebtId&&(!financed||!debtIds.has(m.financedDebtId))){issue("cash","invalid_financing_link","movements",id);issue("debt","invalid_financing_link","movements",id)}
  if(cash&&!financed){
   const value=converted(m,movementIntent(m),"cash","movements",id);
   if(value!==null&&balance!==null)balance+=(m.type==="Ingreso"||refund?1:-1)*value;
  }
  if(expense&&!refund){
   if(!periodIds.has(m.period))issue("budget","unassigned_period","movements",id);
   const v=converted(m,"pay","budget","movements",id);
   if(Array.isArray(m.splits)&&m.splits.length){
    const splits=m.splits,valid=splits.every(s=>s&&catIds.has(s.categoryId)&&money(s.amount)&&Number(s.amount)>=0)&&close(splits.reduce((n,s)=>n+Number(s.amount),0),Number(m.amount));
    if(!valid)issue("budget","unbalanced_or_invalid_split","movements",id);
    else if(v!==null&&Number(m.amount)>0&&periodIds.has(m.period))for(const s of splits)addActual(m.period,s.categoryId,v*Number(s.amount)/Number(m.amount));
   }else if(!catIds.has(m.categoryId))issue("budget","unassigned_category","movements",id);
   else if(v!==null&&periodIds.has(m.period))addActual(m.period,m.categoryId,v);
  }
  if(m.type==="Pago deuda"){
   const matches=(m.debtId?debtById.get(m.debtId):debtByName.get(m.debt))||[];
   if(matches.length!==1)issue("debt","ambiguous_debt_link","movements",id);
   if(!money(m.principalAmount)||Number(m.principalAmount)<0||Number(m.principalAmount)>Number(m.amount))issue("debt","unverified_principal","movements",id);
   else converted({...m,amount:Number(m.principalAmount)},"pay","debt","movements",id);
  }
  if(financed)converted(m,"pay","debt","movements",id);
 }
 for(const [i,r] of groups.reserveMovements.entries()){
  const id=ref(r,i),cash=included(r,"reserveMovements",id,false);
  if(!validDate(r.date)||r.date>asOf)continue;
  if(!reserveIds.has(r.reserveId)){issue("cash","orphan_reserve_transfer","reserveMovements",id);issue("budget","orphan_reserve_transfer","reserveMovements",id)}
  if(!["Aporte","Retiro a operación","Rendimiento","Ajuste","Uso objetivo"].includes(r.type)){issue("cash","unknown_reserve_type","reserveMovements",id);continue}
  if(!money(r.amount)||Number(r.amount)<0&&r.type!=="Ajuste"||!currency(r.currency)){issue("cash","invalid_money","reserveMovements",id);issue("budget","invalid_money","reserveMovements",id);continue}
  if(cash&&["Aporte","Retiro a operación"].includes(r.type)){
   const v=converted(r,r.type==="Aporte"?"pay":"receive","cash","reserveMovements",id);
   if(v!==null&&balance!==null)balance+=(r.type==="Aporte"?-1:1)*v;
  }
  if(r.type==="Aporte"){
   const reserve=reserveById.get(r.reserveId)?.[0],cid=Object.hasOwn(r,"budgetCategoryId")?r.budgetCategoryId:reserve?.budgetCategoryId;
   const p=periods.filter(p=>p.date<=r.date).at(-1);
   if(!Object.hasOwn(r,"budgetCategoryId")&&!reserve?.budgetCategoryId)issue("budget","reserve_category_requires_review","reserveMovements",id);
   if(cid){const v=converted(r,"pay","budget","reserveMovements",id);if(!catIds.has(cid)||!p)issue("budget","unassigned_reserve_budget","reserveMovements",id);else if(v!==null)addActual(key(p),cid,v)}
  }
 }
 // Debt balances are not verified by an expense snapshot: currency-specific
 // principal, adjustments and statement reconciliation remain prerequisites.
 for(const d of data.debts){
  if(positive(d.usd))issue("debt","foreign_currency_debt_requires_statement","debts",d.id);
  if(Array.isArray(d.balanceAdjustments)&&d.balanceAdjustments.length)issue("debt","debt_adjustment_requires_statement","debts",d.id);
 }
 let legacyBalance=null;
 try{const value=createFinancialEngine({ledger:data,asOf}).actualBalanceAt(asOf);if(Number.isFinite(value))legacyBalance=value}catch{}
 if(balance!==null&&!money(balance))issue("cash","invalid_balance","ledger","total");
 const verifiedBalance=unknown.cash?null:balance;
 if(verifiedBalance!==null&&legacyBalance!==null&&!close(verifiedBalance,legacyBalance))issue("cash","legacy_balance_difference","ledger","total");
 return {asOf,findings,operatingBalance:{legacyCRC:legacyBalance,evidenceCRC:verifiedBalance,status:unknown.cash?"review_required":"reconciled_arithmetic_only"},
 budget:{status:unknown.budget?"review_required":"recorded_expenses_only",actualCRC:unknown.budget?null:[...actualByPeriod].map(([k,amountCRC])=>{const [period,categoryId]=JSON.parse(k);return {period,categoryId,amountCRC}})},
 debt:{status:unknown.debt?"review_required":"principal_fields_present_not_statement_verified"},financialAuditComplete:false,restoreAllowed:false};
}
