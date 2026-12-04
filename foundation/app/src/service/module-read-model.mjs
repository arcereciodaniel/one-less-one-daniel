// F4.4: read-only module compatibility for normalized V12 / V8.4 ledgers.
// Original amounts, explicit audit values and provisional estimates are distinct.
import {recordedCRC} from "../engine/financial-audit.mjs";
const LIMIT=100;
const str=v=>typeof v==="string"&&v.trim()?v:"—";
const num=v=>(typeof v==="number"||typeof v==="string"&&v.trim()!=="")&&Number.isFinite(Number(v))?Number(v):null;
const money=(v,c)=>{const n=num(v);return n!==null&&["CRC","USD"].includes(c)?{amount:n,currency:c}:null};
const items=(d,k)=>Array.isArray(d[k])?d[k]:[];
const obj=v=>v&&typeof v==="object"&&!Array.isArray(v);
const result=(title,columns,rows,note)=>({title,columns,rows:rows.slice(0,LIMIT),total:rows.length,limit:LIMIT,note,readOnly:true});
const pk=p=>p.key||p.quarter+"-"+p.n;
export function moduleReadModel({ledger,configuration,engine,audit,asOf,module}={}){
 if(!obj(ledger)||!configuration?.visibleModules?.includes(module)||!engine||!audit)throw Error("Module unavailable");
 const cat=new Map(items(ledger,"categories").map(c=>[c.id,str(c.name)]));
 const names=m=>cat.get(m.categoryId)||str(m.category);
 switch(module){
  case "movements":{
   const rows=items(ledger,"movements").filter(m=>typeof m.date==="string"&&m.date<=asOf).slice().sort((a,b)=>b.date.localeCompare(a.date)||((num(b.seq)||0)-(num(a.seq)||0))).map(m=>{
    const refund=!!(m.receivableChargeId&&m.receivablePaymentId&&m.cashFlowKind==="cobro_reembolso"),intent=m.type==="Ingreso"||refund?"receive":["Gasto","Pago deuda"].includes(m.type)?"pay":null;
    const checked=intent?recordedCRC(m,intent):{value:null};
    return [str(m.date),str(m.type),names(m),str(m.description),money(m.amount,m.currency),money(checked.value,"CRC")];
   });
   return result("Movimientos",["Fecha","Tipo","Categoría","Descripción","Importe registrado","Equivalente histórico CRC"],rows,"Solo movimientos hasta la fecha de consulta. Sin tasa histórica verificable, el equivalente queda por revisar. No se modifica el importe original.");
  }
  case "plan":{
   const actual=new Map((audit.budget.actualCRC||[]).map(x=>[JSON.stringify([x.period,x.categoryId]),x.amountCRC]));
   const rows=items(ledger,"periods").slice().sort((a,b)=>String(a.date).localeCompare(String(b.date))).flatMap(p=>Object.entries(obj(p.categoryBudgets)?p.categoryBudgets:{}).map(([cid,v])=>{
    const key=JSON.stringify([pk(p),cid]),category=items(ledger,"categories").find(c=>c.id===cid),isExpense=["Gasto","Pago deuda"].includes(category?.type);
    return [str(p.date),str(p.budgetMonth),str(cat.get(cid)||cid),money(v,p.categoryBudgetCurrencies?.[cid]||"CRC"),audit.budget.status==="review_required"||!isExpense?null:money(actual.get(key)??0,"CRC")];
   }));
   return result("Presupuesto",["Inicio del período","Mes presupuestado","Categoría","Asignación registrada","Gasto registrado hasta la fecha (CRC)"],rows,"Asignaciones originales, sin redistribuir períodos. El gasto proviene de la auditoría cuando está disponible; no es un cálculo de disponible ni incluye ingresos reales.");
  }
  case "debts":
   return result("Deudas",["Nombre","Tipo","Estado","Principal/base CRC registrada","Principal/base USD registrada"],items(ledger,"debts").map(d=>[str(d.name),str(d.type),d.status==="archived"?"Archivada":"Activa",money(d.crc,"CRC"),money(d.usd,"USD")]),"Importes base registrados, no saldos pendientes verificados con estados de cuenta. No se estiman amortizaciones faltantes.");
  case "shared":
   return result("Cobros",["Persona","Concepto","Fecha","Importe registrado","Estado registrado"],items(ledger,"sharedCharges").map(c=>[str(c.person),str(c.description||c.reason),str(c.date),money(c.amount,c.currency),str(c.status)]),"Registros originales; el importe no equivale necesariamente al saldo por cobrar. Liquidaciones y reembolsos requieren conciliación.");
  case "capital":
   return result("Metas",["Nombre","Tipo","Apertura registrada","Objetivo registrado"],items(ledger,"reserves").map(r=>[str(r.name),str(r.type),money(r.openingAmount,r.openingCurrency||"CRC"),money(r.target,r.targetCurrency||"CRC")]),"Importes de apertura y objetivo; no certifican el saldo actual del fondo.");
  case "projects":
   return result("Proyectos",["Nombre","Estado","Vínculos registrados","Planes registrados"],items(ledger,"projects").map(p=>[str(p.name),str(p.status),items(ledger,"projectLinks").filter(l=>l.projectId===p.id).length,items(ledger,"projectPlans").filter(l=>l.projectId===p.id).length]),"Inventario de proyectos y asociaciones conservadas. Sin ejecución presupuestaria verificada.");
  case "future":
   return result("Futuro",["Fecha","Ingresos planificados CRC","Gastos planificados CRC","Saldo proyectado CRC"],engine.allProjectedRows().map(p=>[str(p.date),money(p.incomeCRC,"CRC"),money(p.expenses,"CRC"),money(p.ending,"CRC")]),"Proyección original V12 con las reglas históricas. Es una estimación, no un saldo disponible ni una proyección auditada.");
  default:throw Error("Module unavailable");
 }
}
