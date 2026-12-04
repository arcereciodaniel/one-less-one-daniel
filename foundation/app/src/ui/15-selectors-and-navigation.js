function fillSelect(el,values,current){
  // textContent protege los selectores aunque una categoría tenga caracteres HTML.
  const options=values.map(v=>{
    const option=document.createElement("option");
    option.value=String(v);option.textContent=String(v);option.selected=v===current;
    return option;
  });
  el.replaceChildren(...options);
}
function fillObjectSelect(el,values,current){
  const options=values.map(v=>{
    const option=document.createElement("option");
    option.value=String(v.value);option.textContent=String(v.label);
    option.selected=v.value===current;
    return option;
  });
  el.replaceChildren(...options);
}
function syncPeriodFilter(prefix,preferred){
  const levelEl=document.getElementById(prefix+"Level"), periodEl=document.getElementById(prefix+"Period");
  if(!levelEl||!periodEl)return;
  const level=levelEl.value||"quarter", options=filterOptions(level), current=preferred||periodEl.value;
  let chosen=options.some(o=>o.value===current)?current:null;
  if(!chosen){
    const nowMonth=todayIso().slice(0,7), nowQuarter=budgetQuarterFromMonth(nowMonth), active=periodForDate(todayIso());
    const desired=level==="quarter"?nowQuarter:level==="month"?nowMonth:active?periodKey(active):"";
    chosen=options.find(o=>o.value===desired)?.value||options.at(-1)?.value||"";
  }
  fillObjectSelect(periodEl,options,chosen);
}
function availableBudgetMonths(){
  return [...new Set([
    ...data.periods.map(p=>p.budgetMonth||deriveBudgetMeta(p).budgetMonth),
    ...data.movements.map(m=>movementBudgetMonth(m))
  ].filter(Boolean))].sort();
}
function nearestValue(values,target){
  if(!values.length)return "";
  if(values.includes(target))return target;
  const before=values.filter(v=>v<=target);return before.at(-1)||values[0];
}
function currentFinancialContext(){
  const today=todayIso();
  const active=periodForDate(today);
  const calendarMonth=today.slice(0,7);
  const financialMonth=active?.budgetMonth||nearestValue(availableBudgetMonths(),calendarMonth);
  const financialQuarter=budgetQuarterFromMonth(financialMonth||calendarMonth);
  return {today,active,financialMonth,financialQuarter,fortnight:String(active?.fortnight||1)};
}
function currentFilterDefaults(level){
  const ctx=currentFinancialContext();
  if(level==="quarter")return {quarter:nearestValue(planningQuarters(),ctx.financialQuarter)};
  if(level==="month")return {month:nearestValue(availableBudgetMonths(),ctx.financialMonth)};
  return {month:nearestValue(availableBudgetMonths(),ctx.financialMonth),fortnight:ctx.fortnight};
}
function syncHierarchicalFilter(prefix,resetCurrent=false){
  const levelEl=document.getElementById(prefix+"Level");if(!levelEl)return;
  const level=levelEl.value||"quarter", qEl=document.getElementById(prefix+"Quarter"), mEl=document.getElementById(prefix+"Month"), fEl=document.getElementById(prefix+"Fortnight");
  const qWrap=document.getElementById(prefix+"QuarterWrap"),mWrap=document.getElementById(prefix+"MonthWrap"),fWrap=document.getElementById(prefix+"FortnightWrap");
  const defaults=currentFilterDefaults(level), quarters=planningQuarters(), months=availableBudgetMonths(), ctx=currentFinancialContext();
  const qCurrent=!resetCurrent&&quarters.includes(qEl?.value)?qEl.value:(defaults.quarter||nearestValue(quarters,ctx.financialQuarter));
  const mCurrent=!resetCurrent&&months.includes(mEl?.value)?mEl.value:(defaults.month||nearestValue(months,ctx.financialMonth));
  if(qEl)fillSelect(qEl,quarters,qCurrent);
  if(mEl)fillObjectSelect(mEl,months.map(m=>({value:m,label:monthLabel(m)})),mCurrent);
  if(fEl){
    const available=data.periods.filter(p=>(p.budgetMonth||deriveBudgetMeta(p).budgetMonth)===(mEl?.value||mCurrent)).map(p=>String(p.fortnight));
    const desired=!resetCurrent&&available.includes(fEl.value)?fEl.value:(defaults.fortnight||available[0]||"1");
    fillObjectSelect(fEl,[{value:"1",label:"Quincena 1"},{value:"2",label:"Quincena 2"}].filter(x=>available.includes(x.value)),desired);
  }
  if(qWrap)qWrap.hidden=level!=="quarter";
  if(mWrap)mWrap.hidden=level==="quarter";
  if(fWrap)fWrap.hidden=level!=="fortnight";
}
function hierarchicalSelection(prefix){
  const level=document.getElementById(prefix+"Level")?.value||"quarter";
  if(level==="quarter")return {level,value:document.getElementById(prefix+"Quarter")?.value||""};
  const month=document.getElementById(prefix+"Month")?.value||"";
  if(level==="month")return {level,value:month};
  const fortnight=Number(document.getElementById(prefix+"Fortnight")?.value||1);
  const p=data.periods.find(r=>(r.budgetMonth||deriveBudgetMeta(r).budgetMonth)===month&&Number(r.fortnight)===fortnight);
  return {level,value:p?periodKey(p):"",month,fortnight};
}
function selectionQuarter(prefix){
  const s=hierarchicalSelection(prefix);if(s.level==="quarter")return s.value;
  const month=s.level==="month"?s.value:s.month;return budgetQuarterFromMonth(month);
}
function syncQuarterSelectors(){
  const quarters=planningQuarters();data.quarters=quarters;
  syncHierarchicalFilter("dashboard");
  syncHierarchicalFilter("plan");
  m2SyncMovementPeriod();
}
function navigate(view){
  if(ONE_OPTIONAL_MODULES.has(view)&&!oneModuleEnabled(view))view="dashboard";
  if(!["dashboard","plan","movements","debts","shared","capital","projects","future"].includes(view))view="dashboard";
  uiState.activeView=view;
  saveUiState();
  document.querySelectorAll(".view").forEach(v=>v.classList.toggle("active",v.id===`view-${view}`));
  document.querySelectorAll("#nav button[data-view]").forEach(b=>b.classList.toggle("active",b.dataset.view===view));
  if(view==="dashboard")renderDashboard();
  if(view==="plan")renderPlan();
  if(view==="movements")renderMovements();
  if(view==="debts")renderDebts();
  if(view==="shared")renderSharedCharges();
  if(view==="capital")renderCapital();
  if(view==="projects")renderProjects();
  if(view==="future")renderFuture();
  if(view==="reports")return navigate("dashboard");
  if(view==="categories")renderCategories();
}

