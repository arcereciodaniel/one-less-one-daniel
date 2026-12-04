function allProjectedRows(){
  const periods=[...data.periods].sort((a,b)=>a.date.localeCompare(b.date)||Number(a.fortnight)-Number(b.fortnight));
  let prior=null;
  return periods.map(p=>{
    const explicitOpening=periodOpeningCRC(p),opening=explicitOpening!==null?explicitOpening:(prior??0);
    const incomeCRC=periodIncomeTotalCRC(p),otherIncomeCRC=0;
    const expenses=periodExpenseTotalCRC(p);
    const available=opening+incomeCRC;
    const ending=available-expenses;prior=ending;
    return {...p,planningQuarter:budgetQuarter(p),openingCalc:opening,incomeCRC,otherIncomeCRC,expenses,available,ending,projectionSource:"Plan original"};
  });
}
function getStaticQuarterPeriods(q){return allProjectedRows().filter(p=>p.planningQuarter===q)}
function todayIso(){const d=new Date(),y=d.getFullYear(),m=String(d.getMonth()+1).padStart(2,"0"),day=String(d.getDate()).padStart(2,"0");return `${y}-${m}-${day}`}
function addDaysIso(date,days){
  const d=new Date(date+"T00:00:00Z");d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10)
}
function periodEndDate(p,periods=null,settings=null){
  const rows=periods||data.periods,config=settings||data.settings;
  const next=(rows||[]).map(x=>x.date).filter(d=>d>p.date).sort()[0]||
    (Number(p.fortnight)===1?canonicalPaymentDate(p.budgetMonth,2,config):canonicalPaymentDate(oneMonthShift(p.budgetMonth,1),1,config));
  return oneShiftDate(next,-1);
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
  balance+=(data.reserveMovements||[]).filter(t=>t.reserveId===r.id&&t.date<=asOfDate).reduce((sum,t)=>sum+reserveTxnDelta(t),0);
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
function reconciliationForPeriod(p){
  return [...(data.reconciliations||[])]
    .filter(r=>periodKey(periodForDate(r.date)||{})===periodKey(p))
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
function periodMovements(p,throughDate=null){
  return data.movements.filter(m=>m.period===periodKey(p)&&(!throughDate||m.date<=throughDate));
}
function periodHasRealSignal(p){
  return periodMovements(p).length>0 || !!reconciliationForPeriod(p) || (data.reserveMovements||[]).some(t=>t.type==="Aporte"&&periodKey(periodForDate(t.date)||{})===periodKey(p));
}
function remainingBudgetForCurrentPeriod(p,throughDate){
  const ms=periodMovements(p,throughDate).filter(m=>m.type==="Gasto"||m.type==="Pago deuda");
  return budgetCategories(["Gasto","Pago deuda"],p).reduce((sum,c)=>{
    const spent=ms.reduce((s,m)=>s+movementCategoryAmountCRC(m,c),0)+oneBudgetSavingsActual(p,c.id,throughDate);
    return sum+Math.max(0,periodCategoryBudgetCRC(p,c.id,"pay")-spent);
  },0);
}
function pendingIncomeForCurrentPeriod(p,asOfDate){
  // Solo ingresos con pago programado después del saldo calculado a hoy.
  return budgetCategories("Ingreso",p).reduce((sum,c)=>{
    const planned=periodCategoryBudgetCRC(p,c.id,"receive");
    const dates=(p.categoryBudgetScheduledDates?.[c.id]||[]).filter(Boolean);
    if(!planned||!dates.length)return sum;
    const future=dates.filter(date=>date>asOfDate&&date<=periodEndDate(p)).length;
    return sum+planned*(future/dates.length);
  },0);
}
function allAdaptiveProjectedRows(){
  const base=allProjectedRows(),today=todayIso();let prior=null;
  return base.map((p,index)=>{
    const end=periodEndDate(p);
    let opening=index===0?num(p.openingCalc):(prior??num(p.openingCalc));
    let available=opening+num(p.incomeCRC)+num(p.otherIncomeCRC);
    let ending=available-num(p.expenses);
    let source=index===0?"Plan inicial":"Arrastre del plan";
    const isPast=end<today,isCurrent=p.date<=today&&today<=end;
    const periodRec=reconciliationForPeriod(p);
    if(isPast&&periodHasRealSignal(p)){
      ending=actualBalanceAt(end);
      source=periodRec?"Cierre conciliado":"Resultado real registrado";
    }else if(isCurrent){
      opening=actualBalanceAt(today);
      const pendingIncome=pendingIncomeForCurrentPeriod(p,today);
      const pendingExpenses=remainingBudgetForCurrentPeriod(p,today);
      available=opening+pendingIncome;
      ending=available-pendingExpenses;
      source=latestReconciliation(today)?"Saldo operativo actualizado":"Saldo operativo calculado hoy";
    }else if(index>0){
      opening=prior;
      available=opening+num(p.incomeCRC)+num(p.otherIncomeCRC);
      ending=available-num(p.expenses);
      source="Arrastre actualizado";
    }
    prior=ending;
    return {...p,openingCalc:opening,available,ending,projectionSource:source};
  });
}
function getQuarterPeriods(q){return allAdaptiveProjectedRows().filter(p=>p.planningQuarter===q)}
function getOpeningAndBalances(q){return getQuarterPeriods(q)}
function movementPeriod(m){return periodByKey(m.period)||periodForDate(m.date)}
function movementBudgetMonth(m){return movementPeriod(m)?.budgetMonth||deriveBudgetMeta({date:m.date}).budgetMonth}
function movementBudgetQuarter(m){return budgetQuarterFromMonth(movementBudgetMonth(m))}
function movementDebtName(m){
  return data.debts.find(d=>d.id===m.debtId)?.name||m.debt||"";
}
function allActualRows(){
  const rows=allAdaptiveProjectedRows(), today=todayIso();
  return rows.map(p=>{
    const ms=periodMovements(p);
    const actualIncome=ms.filter(m=>m.type==="Ingreso").reduce((s,m)=>s+movementAmountCRC(m),0);
    const actualExpenses=ms.filter(m=>m.type==="Gasto"||m.type==="Pago deuda").reduce((s,m)=>s+movementAmountCRC(m),0)
      +oneSavingsCategories().reduce((sum,c)=>sum+oneBudgetSavingsActual(p,c.id),0);
    const end=periodEndDate(p);
    const actualBalance=p.date<=today?actualBalanceAt(end<today?end:today):null;
    return {...p,actualIncome,actualExpenses,actualBalance};
  });
}
function actualPeriodRows(q){return allActualRows().filter(r=>r.planningQuarter===q)}
function monthKey(date){return String(date||"").slice(0,7)}
function monthLabel(key){
  if(!key)return "";
  const [year,month]=key.split("-").map(Number);
  return new Intl.DateTimeFormat("es-CR",{month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(Date.UTC(year,month-1,1)));
}
function fortnightLabel(p){return `${p.fortnight===1?"1.ª":"2.ª"} quincena de ${monthLabel(p.budgetMonth)}`}
function filterOptions(level){
  if(level==="fortnight"){
    return allProjectedRows().map(p=>({
      value:periodKey(p),
      label:`${fortnightLabel(p)} · ingreso ${dateLabel(p.date)}`
    }));
  }
  if(level==="month"){
    const months=[...new Set([
      ...data.periods.map(p=>p.budgetMonth||deriveBudgetMeta(p).budgetMonth),
      ...data.movements.map(m=>movementBudgetMonth(m))
    ].filter(Boolean))].sort();
    return months.map(m=>({value:m,label:monthLabel(m)}));
  }
  return planningQuarters().map(q=>({value:q,label:q}));
}
function selectedRows(level,value){
  const rows=allActualRows();
  if(level==="fortnight")return rows.filter(r=>periodKey(r)===value);
  if(level==="month")return rows.filter(r=>r.budgetMonth===value);
  return rows.filter(r=>r.planningQuarter===value);
}
function selectedMovements(level,value){
  if(level==="fortnight")return data.movements.filter(m=>m.period===value);
  if(level==="month")return data.movements.filter(m=>movementBudgetMonth(m)===value);
  return data.movements.filter(m=>movementBudgetQuarter(m)===value);
}
function selectedLabel(level,value){
  return filterOptions(level).find(x=>x.value===value)?.label||value||"";
}
function categoryReportFiltered(level,value){
  const rows=selectedRows(level,value),movements=selectedMovements(level,value);
  const categories=sortedCategories((data.categories||[]).filter(c=>["Gasto","Pago deuda"].includes(c.type)));
  // Mostrar solo categorías con presupuesto o egresos reales en el período seleccionado.
  // Evaluar por período y movimiento para respetar ajustes que se compensan en el total.
  return categories.flatMap(c=>{
    const planned=rows.map(p=>periodCategoryBudgetCRC(p,c.id,"pay"));
    const spent=movements
      .filter(m=>(m.type==="Gasto"||m.type==="Pago deuda")&&movementMatchesCategory(m,c))
      .map(m=>movementCategoryAmountCRC(m,c));
    for(const p of rows){const saved=oneBudgetSavingsActual(p,c.id);if(saved>.005)spent.push(saved)}
    if(!planned.some(v=>Math.abs(v)>0.0001)&&!spent.some(v=>Math.abs(v)>0.0001))return [];
    const budget=planned.reduce((sum,v)=>sum+v,0);
    const actual=spent.reduce((sum,v)=>sum+v,0);
    return [{category:c.name,categoryId:c.id,type:c.type,budget,actual,variance:budget-actual,used:budget?actual/budget:0,includesSavings:rows.some(p=>oneBudgetSavingsActual(p,c.id)>.005)}];
  });
}
function selectedSummary(level,value){
  const rows=selectedRows(level,value), movements=selectedMovements(level,value);
  const opening=rows[0]?.openingCalc||0;
  const plannedIncome=rows.reduce((s,r)=>s+num(r.incomeCRC)+num(r.otherIncomeCRC),0);
  const realIncome=movements.filter(m=>m.type==="Ingreso").reduce((s,m)=>s+movementAmountCRC(m),0);
  const plannedExpense=rows.reduce((s,r)=>s+num(r.expenses),0);
  const realExpense=movements.filter(m=>m.type==="Gasto"||m.type==="Pago deuda").reduce((s,m)=>s+movementAmountCRC(m),0);
  const projected=rows.length?(rows.at(-1)?.ending??(opening+plannedIncome-plannedExpense)):opening;
  const actualRows=rows.filter(r=>r.actualBalance!==null&&r.actualBalance!==undefined);
  const actual=actualRows.length?actualRows.at(-1).actualBalance:(opening+realIncome-realExpense);
  return {rows,movements,opening,plannedIncome,realIncome,plannedExpense,realExpense,projected,actual};
}
