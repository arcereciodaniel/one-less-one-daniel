function debtLinkedPayments(d){
  return data.movements.filter(m=>m.type==="Pago deuda"&&(m.debtId?m.debtId===d.id:m.debt===d.name));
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
// V12.1: el total pagado y el capital aplicado no siempre son iguales.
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
 return (data.movements||[]).filter(m=>oneIsFinancedCardExpense(m)&&m.financedDebtId===d.id&&
   (!a||movementAfterReconciliation(m,a)))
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
  return activeDebts().reduce((acc,d)=>{const k=debtNature(d);acc[k]+=debtOutstanding(d);acc.total+=debtOutstanding(d);return acc},{structured:0,revolving:0,other:0,total:0});
}
function debtPayDayNumber(d){
  const match=String(d?.payDay||"").match(/\d{1,2}/);if(!match)return null;const day=parseInt(match[0],10);return day>=1&&day<=31?day:null;
}
function nextDebtDueIso(d,fromIso=todayIso()){
  const day=debtPayDayNumber(d);if(!day)return "";
  const base=new Date(`${fromIso}T12:00:00`);
  const make=(y,m)=>{const last=new Date(y,m+1,0).getDate();const dt=new Date(y,m,Math.min(day,last),12,0,0);return dt};
  let due=make(base.getFullYear(),base.getMonth());
  if(due<base)due=make(base.getMonth()===11?base.getFullYear()+1:base.getFullYear(),(base.getMonth()+1)%12);
  const y=due.getFullYear(),m=String(due.getMonth()+1).padStart(2,"0"),dd=String(due.getDate()).padStart(2,"0");return `${y}-${m}-${dd}`;
}
function debtCommitmentsNextDays(days=30){
  // Un mismo calendario para la vista de Deudas y el cálculo de Inicio.
  const asOf=todayIso(),end=addDaysIso(asOf,Math.max(0,days));
  const entries=oneDebtUpcomingEntries(asOf);
  const due=entries.filter(x=>x.date&&x.minimum>0&&x.date<=end);
  return {total:due.reduce((sum,x)=>sum+x.minimum,0),count:due.length,
    unknown:entries.filter(x=>!x.date||!(x.minimum>0)).length,days};
}

