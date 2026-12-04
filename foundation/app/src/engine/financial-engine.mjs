// F3.3: extracted V12.1.3 calculations. No browser, storage or network.
// Historical semantics intentionally preserved; correctness audit is F3.4.
export function createFinancialEngine({ledger,asOf}={}){
 if(!ledger||typeof ledger!=="object"||!["periods","movements","debts","reserves"].every(k=>Array.isArray(ledger[k]))||!ledger.settings||typeof asOf!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(asOf))throw Error("Explicit normalized ledger and date required");
 const date=new Date(asOf+"T00:00:00Z");if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==asOf)throw Error("Invalid calculation date");
 const data=structuredClone(ledger);
 // All indices belong to this immutable calculation snapshot, never a global cache.
 const paymentById=new Map(),paymentByName=new Map(),financedById=new Map(),reserveById=new Map();
 const append=(map,k,v)=>{let group=map.get(k);if(!group)map.set(k,group=[]);group.push(v)};
 for(const [index,m] of data.movements.entries()){
  if(m.type==="Pago deuda")append(m.debtId?paymentById:paymentByName,m.debtId||m.debt,{index,m});
  if(oneIsFinancedCardExpense(m))append(financedById,m.financedDebtId,m);
 }
 for(const t of data.reserveMovements||[])append(reserveById,t.reserveId,t);
 // Stable merge preserves the original floating-point summation order.
 function linkedPayments(d){
  const a=paymentById.get(d.id)||[],b=paymentByName.get(d.name)||[],result=[];
  let i=0,j=0;while(i<a.length||j<b.length){if(j===b.length||i<a.length&&a[i].index<b[j].index)result.push(a[i++].m);else result.push(b[j++].m)}
  return result;
 }
 let projectedRows=null,rateSnapshot=null;
 function todayIso(){return asOf}
function deriveBudgetMeta(p){
  if(p.budgetMonth&&p.fortnight)return {budgetMonth:p.budgetMonth,fortnight:Number(p.fortnight)};
  const d=new Date((p.date||"")+"T00:00:00Z");
  if(Number.isNaN(d.getTime()))return {budgetMonth:"",fortnight:1};
  const day=d.getUTCDate();
  if(day>=25){
    const next=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1));
    return {budgetMonth:next.toISOString().slice(0,7),fortnight:1};
  }
  if(day<=5)return {budgetMonth:d.toISOString().slice(0,7),fortnight:1};
  return {budgetMonth:d.toISOString().slice(0,7),fortnight:2};
}
function budgetQuarterFromMonth(month){
  if(!month)return "";
  const [year,m]=month.split("-").map(Number);
  return `${year}-T${Math.floor((m-1)/3)+1}`;
}
function num(v){return Number(v)||0}
function normalizeCurrency(v){return String(v||"").toUpperCase()==="USD"?"USD":"CRC"}
function currentRates(){
  if(rateSnapshot)return rateSnapshot;
  const fallback=num(data?.settings?.fx)||460,buy=num(data?.settings?.fxBuy)||fallback,sell=num(data?.settings?.fxSell)||buy;
  return rateSnapshot=Object.freeze({buy,sell,ref:(buy+sell)/2,date:data?.settings?.fxDate||""});
}
function ratesFromRecord(rec){
  const current=currentRates(),buy=num(rec?.fxBuy)||current.buy,sell=num(rec?.fxSell)||current.sell,ref=num(rec?.fxRef)||((buy+sell)/2);
  return {buy,sell,ref,date:rec?.fxDate||current.date};
}
function rateByIntent(intent,rates=currentRates()){
  if(intent==="receive")return rates.buy;
  if(intent==="pay")return rates.sell;
  return rates.ref;
}
function toCRC(amount,currency="CRC",intent="neutral",rates=currentRates()){
  return normalizeCurrency(currency)==="USD"?num(amount)*rateByIntent(intent,rates):num(amount);
}
function fromCRC(amountCRC,currency=data?.settings?.displayCurrency||"CRC",rates=currentRates()){
  return normalizeCurrency(currency)==="USD"?(rates.ref?num(amountCRC)/rates.ref:0):num(amountCRC);
}
function recordToCRC(rec,intent="neutral"){return toCRC(rec?.amount,rec?.currency||"CRC",intent,ratesFromRecord(rec))}
function currentToCRC(amount,currency,intent="neutral"){return toCRC(amount,currency,intent,currentRates())}
function periodKey(p){return p.key||`${p.quarter}-${p.n}`}
function periodForDateIn(periods,date){
  const candidates=[...periods].sort((a,b)=>a.date.localeCompare(b.date));let chosen=null;
  for(const p of candidates){if(p.date<=date)chosen=p;else break}
  return chosen;
}
function periodForDate(date){return periodForDateIn(data.periods,date)}
function periodByKey(key){return data.periods.find(p=>periodKey(p)===key)}
function budgetQuarter(p){return budgetQuarterFromMonth(p.budgetMonth||deriveBudgetMeta(p).budgetMonth)}
function periodOpeningCRC(p){return p.opening!==null&&p.opening!==undefined?currentToCRC(p.opening,p.openingCurrency||"CRC","receive"):null}
function categoryById(cid){return (data.categories||[]).find(c=>c.id===cid)||null}
function categoryNameById(cid,fallback=""){return categoryById(cid)?.name||fallback||"Sin categoría"}
function categoryIsActive(c){return c?.active!==false}
function sortedCategories(rows){return [...rows].sort((a,b)=>num(a.sort)-num(b.sort)||String(a.name).localeCompare(String(b.name),"es"))}
function budgetCategories(types,p=null){return sortedCategories((data.categories||[]).filter(c=>{
  if(!(Array.isArray(types)?types:[types]).includes(c.type)||c.budgetable===false)return false;
  return categoryIsActive(c)||(p&&num(p.categoryBudgets?.[c.id])!==0);
}))}
function movementCategoryName(m){return categoryNameById(m.categoryId,m.category)}
function movementMatchesCategory(m,c){
  if(Array.isArray(m.splits)&&m.splits.length)return m.splits.some(x=>x.categoryId===c.id);
  return m.categoryId?m.categoryId===c.id:movementCategoryName(m)===c.name;
}
function movementCategoryAmountCRC(m,c){
  if(!Array.isArray(m.splits)||!m.splits.length)return movementMatchesCategory(m,c)?movementAmountCRC(m):0;
  if(!(num(m.amount)>0))return 0;
  const part=m.splits.filter(x=>x.categoryId===c.id).reduce((sum,x)=>sum+num(x.amount),0);
  return movementAmountCRC(m)*part/num(m.amount);
}
function periodCategoryBudgetCRC(p,cid,intent="pay"){return currentToCRC(p?.categoryBudgets?.[cid],p?.categoryBudgetCurrencies?.[cid]||"CRC",intent)}
function periodIncomeTotalCRC(p){return budgetCategories("Ingreso",p).reduce((s,c)=>s+periodCategoryBudgetCRC(p,c.id,"receive"),0)}
function periodExpenseTotalCRC(p){return budgetCategories(["Gasto","Pago deuda"],p).reduce((s,c)=>s+periodCategoryBudgetCRC(p,c.id,"pay"),0)}
function oneIsLinkedCobroMovement(m){return !!(m?.receivableChargeId&&m?.receivablePaymentId)}
function oneIsCobroReimbursement(m){return oneIsLinkedCobroMovement(m)&&m.cashFlowKind==="cobro_reembolso"}
function allProjectedRows(){
  if(projectedRows!==null)return projectedRows;
  const periods=[...data.periods].sort((a,b)=>a.date.localeCompare(b.date)||Number(a.fortnight)-Number(b.fortnight));
  let prior=null;
  return projectedRows=periods.map(p=>{
    const explicitOpening=periodOpeningCRC(p),opening=explicitOpening!==null?explicitOpening:(prior??0);
    const incomeCRC=periodIncomeTotalCRC(p),otherIncomeCRC=0;
    const expenses=periodExpenseTotalCRC(p);
    const available=opening+incomeCRC;
    const ending=available-expenses;prior=ending;
    return {...p,planningQuarter:budgetQuarter(p),openingCalc:opening,incomeCRC,otherIncomeCRC,expenses,available,ending,projectionSource:"Plan original"};
  });
}
function movementAmountCRC(m){
  const intent=m.type==="Ingreso"||oneIsCobroReimbursement(m)?"receive":(m.type==="Gasto"||m.type==="Pago deuda")?"pay":"neutral";
  return recordToCRC(m,intent);
}
function oneIsFinancedCardExpense(m){return m?.type==="Gasto"&&!!m.financedDebtId}
function signedMovement(m){
  if(m.type==="Ingreso"||oneIsCobroReimbursement(m))return movementAmountCRC(m);
  if(oneIsFinancedCardExpense(m))return 0; // El gasto es real, pero no salió efectivo.
  if(m.type==="Gasto"||m.type==="Pago deuda")return -movementAmountCRC(m);
  return 0;
}
function reserveTxnCurrentValueCRC(t){return currentToCRC(t.amount,t.currency||"CRC","receive")}
function reserveTxnHistoricalCRC(t,intent){return recordToCRC(t,intent)}
function reserveTxnDelta(t){
  if(t.type==="Aporte"||t.type==="Rendimiento"||t.type==="Ajuste")return reserveTxnCurrentValueCRC(t);
  if(t.type==="Retiro a operación"||t.type==="Uso objetivo")return -reserveTxnCurrentValueCRC(t);
  return 0;
}
function reserveOperatingDelta(t){
  if(t.type==="Aporte")return -reserveTxnHistoricalCRC(t,"pay");
  if(t.type==="Retiro a operación")return reserveTxnHistoricalCRC(t,"receive");
  return 0;
}
function reserveTargetCRC(r){return currentToCRC(r.target,r.targetCurrency||"CRC","pay")}
function reserveBalanceAt(r,asOfDate=todayIso()){
  let balance=r.openingDate<=asOfDate?currentToCRC(r.openingAmount,r.openingCurrency||"CRC","receive"):0;
  balance+=(reserveById.get(r.id)||[]).filter(t=>t.date<=asOfDate).reduce((sum,t)=>sum+reserveTxnDelta(t),0);
  return Math.max(0,balance);
}
function reserveTotals(asOfDate=todayIso()){
  const protectedTotal=data.reserves.filter(r=>r.type==="protected").reduce((s,r)=>s+reserveBalanceAt(r,asOfDate),0);
  const goalTotal=data.reserves.filter(r=>r.type==="goal").reduce((s,r)=>s+reserveBalanceAt(r,asOfDate),0);
  return {protectedTotal,goalTotal,total:protectedTotal+goalTotal};
}
function reconciliationAmountCRC(r){return recordToCRC(r,"receive")}
function eventAfterReconciliation(createdAt,date,rec){
  if(date>rec.date)return true;
  // Sin marca de tiempo de conciliación no se puede demostrar que una transferencia
  // del mismo día haya ocurrido después: se evita sumarla dos veces.
  return date===rec.date&&!!rec.createdAt&&!!createdAt&&String(createdAt)>String(rec.createdAt);
}
function movementAfterReconciliation(m,rec){
  if(m.date>rec.date)return true;
  if(m.date!==rec.date)return false;
  if(rec.afterSeq!==undefined&&rec.afterSeq!==null&&Number.isFinite(Number(rec.afterSeq)))
    return num(m.seq)>Number(rec.afterSeq);
  // Respaldos previos sin afterSeq: usar marcas de creación sólo si existen ambas.
  return !!rec.createdAt&&!!m.createdAt&&String(m.createdAt)>String(rec.createdAt);
}
function latestReconciliation(asOfDate=todayIso()){
  return [...(data.reconciliations||[])]
    .filter(r=>r.date<=asOfDate)
    .sort((a,b)=>a.date.localeCompare(b.date)||String(a.createdAt).localeCompare(String(b.createdAt)))
    .at(-1)||null;
}
function actualBalanceAt(asOfDate){
  const baseRows=allProjectedRows();
  if(!baseRows.length)return 0;
  const rec=latestReconciliation(asOfDate);
  if(rec){
    const movementDelta=data.movements
      .filter(m=>m.date<=asOfDate&&movementAfterReconciliation(m,rec))
      .reduce((s,m)=>s+signedMovement(m),0);
    const reserveDelta=(data.reserveMovements||[])
      .filter(t=>t.date<=asOfDate&&eventAfterReconciliation(t.createdAt,t.date,rec))
      .reduce((s,t)=>s+reserveOperatingDelta(t),0);
    return reconciliationAmountCRC(rec)+movementDelta+reserveDelta;
  }
  const firstDate=baseRows[0].date;
  const base=num(baseRows[0].openingCalc);
  const movementDelta=data.movements.filter(m=>m.date>=firstDate&&m.date<=asOfDate).reduce((s,m)=>s+signedMovement(m),0);
  const reserveDelta=(data.reserveMovements||[]).filter(t=>t.date>=firstDate&&t.date<=asOfDate).reduce((s,t)=>s+reserveOperatingDelta(t),0);
  return base+movementDelta+reserveDelta;
}
function debtLinkedPayments(d){
  return linkedPayments(d);
}
function debtPayments(d){
  return debtLinkedPayments(d).reduce((s,m)=>s+movementAmountCRC(m),0);
}
function debtPaymentsSinceAdjustment(d,a){
  // Un pago anterior a la fecha del saldo real ya está absorbido por la
  // conciliación, incluso si fue registrado tardíamente en Movimientos.
  const linked=debtLinkedPayments(d).filter(m=>String(m.date||"")>=String(a.date||""));
  // También ignorar las modificaciones de pagos ya existentes al conciliar.
  if(a.afterSeq!==undefined&&a.afterSeq!==null&&Number.isFinite(Number(a.afterSeq))){
    return linked.filter(m=>num(m.seq)>num(a.afterSeq)).reduce((sum,m)=>sum+movementAmountCRC(m),0);
  }
  // Compatibilidad con conciliaciones previas sin afterSeq.
  if(a.createdAt){
    return linked.filter(m=>String(m.createdAt||"")>String(a.createdAt))
      .reduce((sum,m)=>sum+movementAmountCRC(m),0);
  }
  return Math.max(0,debtPayments(d)-num(a.paidAtAdjustment));
}
function debtPrincipalPaymentCRC(m){
 if(m?.type!=="Pago deuda")return 0;
 const original=Number(m.principalAmount);
 const hasVerified=m.principalAmount!==undefined&&m.principalAmount!==null&&m.principalAmount!==""&&
   Number.isFinite(original)&&original>=0&&original<=num(m.amount);
 return hasVerified?recordToCRC({...m,amount:original},"pay"):movementAmountCRC(m);
}
function debtPrincipalPayments(d){return debtLinkedPayments(d).reduce((s,m)=>s+debtPrincipalPaymentCRC(m),0)}
function debtPrincipalPaymentsSinceAdjustment(d,a){
 const linked=debtLinkedPayments(d).filter(m=>String(m.date||"")>=String(a.date||""));
 if(a.afterSeq!==undefined&&a.afterSeq!==null&&Number.isFinite(Number(a.afterSeq)))
   return linked.filter(m=>num(m.seq)>num(a.afterSeq)).reduce((s,m)=>s+debtPrincipalPaymentCRC(m),0);
 if(a.createdAt)return linked.filter(m=>String(m.createdAt||"")>String(a.createdAt))
   .reduce((s,m)=>s+debtPrincipalPaymentCRC(m),0);
 return Math.max(0,debtPrincipalPayments(d)-num(a.paidAtAdjustment));
}
function debtFinancedPurchases(d,a=null){
 return (financedById.get(d.id)||[]).filter(m=>!a||movementAfterReconciliation(m,a))
   .reduce((s,m)=>s+movementAmountCRC(m),0);
}
function debtPaymentsNeedReconciliation(d){
 return debtLinkedPayments(d).some(m=>m.principalAmount===undefined||m.principalAmount===null||m.principalAmount==="");
}
function debtEquivalent(d){return currentToCRC(d.usd,"USD","pay")+num(d.crc)}
function debtLatestAdjustment(d){const a=d?.balanceAdjustments;return Array.isArray(a)&&a.length?a[a.length-1]:null}
function debtOutstanding(d){
 const a=debtLatestAdjustment(d),opening=a?currentToCRC(num(a.amount),normalizeCurrency(a.currency||"CRC"),"pay"):debtEquivalent(d);
 const charges=debtFinancedPurchases(d,a),principal=a?debtPrincipalPaymentsSinceAdjustment(d,a):debtPrincipalPayments(d);
 return Math.max(0,opening+charges-principal);
}
function debtProgressPercent(d){
 const base=debtEquivalent(d);
 return debtLatestAdjustment(d)||debtFinancedPurchases(d)>0?null:base?
   Math.max(0,Math.min(100,debtPrincipalPayments(d)/base*100)):0;
}
function debtLimitCRC(d){return currentToCRC(d.limit,d.limitCurrency||"USD","pay")}
function debtMinimumCRC(d){return currentToCRC(d.minimum,d.minimumCurrency||"CRC","pay")}
function debtUtil(d){const limit=debtLimitCRC(d);return limit?debtOutstanding(d)/limit:0}
function debtStatus(d){return d?.status==="archived"?"archived":"active"}
function activeDebts(){return data.debts.filter(d=>debtStatus(d)==="active")}
function activeDebtTotal(){return activeDebts().reduce((s,d)=>s+debtOutstanding(d),0)}
function activeDebtMinimumTotal(){return activeDebts().reduce((s,d)=>s+debtMinimumCRC(d),0)}
function debtNature(d){
  const type=String(d?.type||"").toLowerCase();
  if(type.includes("tarjeta"))return "revolving";
  if(type.includes("préstamo")||type.includes("prestamo")||type.includes("familiar"))return "structured";
  return "other";
}
function activeDebtBreakdown(){
  return activeDebts().reduce((acc,d)=>{const k=debtNature(d),outstanding=debtOutstanding(d);acc[k]+=outstanding;acc.total+=outstanding;return acc},{structured:0,revolving:0,other:0,total:0});
}
 const methods={currentRates,ratesFromRecord,toCRC,fromCRC,recordToCRC,movementAmountCRC,signedMovement,movementCategoryAmountCRC,periodIncomeTotalCRC,periodExpenseTotalCRC,allProjectedRows,actualBalanceAt,latestReconciliation,reserveBalanceAt,reserveTotals,reserveOperatingDelta,reserveTargetCRC,debtPayments,debtPrincipalPayments,debtOutstanding,debtProgressPercent,debtUtil,debtPaymentsNeedReconciliation,activeDebtTotal,activeDebtMinimumTotal,activeDebtBreakdown};
 return Object.freeze(Object.fromEntries(Object.entries(methods).map(([name,fn])=>[name,(...args)=>structuredClone(fn(...args))])));
}
