function periodKey(p){return p.key||`${p.quarter}-${p.n}`}
function periodForDateIn(periods,date){
  const candidates=[...periods].sort((a,b)=>a.date.localeCompare(b.date));let chosen=null;
  for(const p of candidates){if(p.date<=date)chosen=p;else break}
  return chosen;
}
function periodForDate(date){return periodForDateIn(data.periods,date)}
function periodByKey(key){return data.periods.find(p=>periodKey(p)===key)}
function budgetQuarter(p){return budgetQuarterFromMonth(p.budgetMonth||deriveBudgetMeta(p).budgetMonth)}
function planningQuartersFrom(periods){return [...new Set(periods.map(p=>budgetQuarterFromMonth(p.budgetMonth||deriveBudgetMeta(p).budgetMonth)).filter(Boolean))].sort()}
function planningQuarters(){return planningQuartersFrom(data.periods)}
function periodOpeningCRC(p){return p.opening!==null&&p.opening!==undefined?currentToCRC(p.opening,p.openingCurrency||"CRC","receive"):null}
function safe(value){return String(value??"").replace(/[&<>\"]/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;"}[ch]))}
function categoryById(cid){return (data.categories||[]).find(c=>c.id===cid)||null}
function categoryNameById(cid,fallback=""){return categoryById(cid)?.name||fallback||"Sin categoría"}
function categoryClass(type){return type==="Ingreso"?"income":type==="Gasto"?"expense":type==="Pago deuda"?"debt":"asset"}
function categoryTypeLabel(type){return type==="Pago deuda"?"Pago de deuda":type}
function categoryIsActive(c){return c?.active!==false}
function sortedCategories(rows){return [...rows].sort((a,b)=>num(a.sort)-num(b.sort)||String(a.name).localeCompare(String(b.name),"es"))}
function categoriesOfType(types,includeArchived=false){const wanted=new Set(Array.isArray(types)?types:[types]);return sortedCategories((data.categories||[]).filter(c=>wanted.has(c.type)&&(includeArchived||categoryIsActive(c))))}
function budgetCategories(types,p=null){return sortedCategories((data.categories||[]).filter(c=>{
  if(!(Array.isArray(types)?types:[types]).includes(c.type)||c.budgetable===false)return false;
  return categoryIsActive(c)||(p&&num(p.categoryBudgets?.[c.id])!==0);
}))}
function incomeFrequencyLabel(v){return v==="semimonthly"?"Quincenal":v==="monthly"?"Mensual":v==="biweekly"?"Cada 2 semanas":v==="weekly"?"Semanal":v==="once"?"Una vez":"Irregular"}
function incomeBehaviorLabel(v){return v==="fixed"?"Fijo":"Variable"}
function incomeConfigFor(c){if(!c||c.type!=="Ingreso")return null;c.incomeConfig=normalizeIncomeConfig(c.incomeConfig||{});return c.incomeConfig}
function incomePlanSummary(c){
  const cfg=incomeConfigFor(c);if(!cfg)return "—";
  const amount=cfg.expectedAmount>0?originalMoney(cfg.expectedAmount,cfg.expectedCurrency):"Sin monto habitual";
  const auto=cfg.projectAutomatically?"Proyección automática":"Presupuesto manual";
  return `<div class="category-plan-summary"><strong>${safe(cfg.subtype)}</strong> · ${incomeBehaviorLabel(cfg.behavior)}<br>${incomeFrequencyLabel(cfg.frequency)} · ${amount} por pago<br>${auto}</div>`;
}
function scheduledIncomeForPeriod(c,p){return incomeOccurrencesForData(data,c).get(periodKey(p))||null}
function incomeBudgetStatusHtml(c,p){
  const cfg=incomeConfigFor(c),source=p.categoryBudgetSources?.[c.id]||"manual",scheduled=cfg?.projectAutomatically?scheduledIncomeForPeriod(c,p):null;
  if(source==="auto"){
    const dates=(p.categoryBudgetScheduledDates?.[c.id]||scheduled?.dates||[]).map(d=>dateLabel(d)).join(" · ");
    return `<span class="budget-source auto" title="${safe(dates||"Generado desde la configuración del ingreso")}">Programado</span>`;
  }
  if(cfg?.projectAutomatically&&scheduled){return `<span class="budget-source manual">Modificado</span><button type="button" class="reset-income-budget" data-reset-income-budget="${periodKey(p)}|${c.id}">Usar programado</button>`}
  return `<span class="budget-source">Manual</span>`;
}
function periodIncomeScheduleText(p){
  const dates=[];for(const c of budgetCategories("Ingreso",p)){const scheduled=scheduledIncomeForPeriod(c,p);if(scheduled?.dates)dates.push(...scheduled.dates)}
  const unique=[...new Set(dates)].sort();return unique.length?`Ingresos programados: ${unique.map(dateLabel).join(" · ")}`:"Periodo financiero del mes";
}
function setIncomeBudgetToScheduled(p,cid){
  const c=categoryById(cid);if(!p||!c)return;const cfg=incomeConfigFor(c),scheduled=scheduledIncomeForPeriod(c,p);p.categoryBudgets=p.categoryBudgets||{};p.categoryBudgetCurrencies=p.categoryBudgetCurrencies||{};p.categoryBudgetSources=p.categoryBudgetSources||{};p.categoryBudgetScheduledDates=p.categoryBudgetScheduledDates||{};
  p.categoryBudgets[cid]=scheduled?.amount||0;p.categoryBudgetCurrencies[cid]=cfg?.expectedCurrency||"CRC";p.categoryBudgetSources[cid]="auto";if(scheduled?.dates?.length)p.categoryBudgetScheduledDates[cid]=scheduled.dates;else delete p.categoryBudgetScheduledDates[cid];save();
}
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
function movementDisplayCategory(m){
  return (m.splits||[]).length>1?`${m.splits.length} categorías`:movementCategoryName(m);
}
function periodCategoryBudgetCRC(p,cid,intent="pay"){return currentToCRC(p?.categoryBudgets?.[cid],p?.categoryBudgetCurrencies?.[cid]||"CRC",intent)}
function periodIncomeTotalCRC(p){return budgetCategories("Ingreso",p).reduce((s,c)=>s+periodCategoryBudgetCRC(p,c.id,"receive"),0)}
function periodExpenseTotalCRC(p){return budgetCategories(["Gasto","Pago deuda"],p).reduce((s,c)=>s+periodCategoryBudgetCRC(p,c.id,"pay"),0)}
