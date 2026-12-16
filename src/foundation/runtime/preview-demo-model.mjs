// Fixed fictional ledger, not a user's records.
import {createFinancialEngine} from "../../../foundation/app/src/engine/financial-engine.mjs";
import {auditFinancialLedger,recordedCRC} from "../../../foundation/app/src/engine/financial-audit.mjs";
import {dashboardReadModel} from "../../../foundation/app/src/service/dashboard-read-model.mjs";
export const demoDate="2026-12-15";
export function demoLedger(){
 const periods=[];
 for(const [month,prev,open] of [["10","09",100000],["11","10",null],["12","11",null]])for(const q of [1,2])periods.push({key:"demo-"+month+"-"+q,date:"2026-"+(q===1?prev+"-28":month+"-14"),budgetMonth:"2026-"+month,fortnight:q,quarter:"2026-T4",n:periods.length+1,opening:q===1?open:null,openingCurrency:"CRC",categoryBudgets:{food:30000,transport:10000},categoryBudgetCurrencies:{food:"CRC",transport:"CRC"}});
 const movements=[
 ["2026-10-01","Ingreso","income",80000,"CRC","demo-10-1"],["2026-10-05","Gasto","food",25000,"CRC","demo-10-1"],["2026-10-19","Gasto","transport",10000,"CRC","demo-10-2"],
 ["2026-11-01","Ingreso","income",90000,"CRC","demo-11-1"],["2026-11-08","Gasto","food",30000,"CRC","demo-11-1"],["2026-11-17","Gasto","transport",15000,"CRC","demo-11-2"],
 ["2026-12-01","Ingreso","income",200000,"CRC","demo-12-1"],["2026-12-03","Gasto","food",25000,"CRC","demo-12-1"],["2026-12-15","Gasto","transport",20,"USD","demo-12-2"]
 ].map(([date,type,categoryId,amount,currency,period],i)=>({id:"demo-movement-"+i,seq:i+1,date,type,categoryId,amount,currency,period,...(currency==="USD"?{fxBuy:480,fxSell:500,fxDate:date}:{})}));
 return {version:6.2,settings:{fxBuy:490,fxSell:510,fx:500,fxDate:demoDate,displayCurrency:"CRC"},periods,movements,categories:[{id:"food",name:"Alimentación",type:"Gasto",active:true},{id:"transport",name:"Transporte",type:"Gasto",active:true},{id:"income",name:"Ingreso de ejemplo",type:"Ingreso",active:true}],debts:[],reserves:[],reserveMovements:[],reconciliations:[],sharedCharges:[],projects:[]};
}
export function demoReadModel(selection="month"){
 if(!["month","period","quarter"].includes(selection))throw Error("Invalid demo interval");
 const ledger=demoLedger(),asOf=demoDate,engine=createFinancialEngine({ledger,asOf}),audit=auditFinancialLedger({ledger,asOf});
 const query=selection==="period"?{level:"period",value:"demo-12-2"}:selection==="quarter"?{level:"quarter",value:"2026-T4"}:{level:"month",value:"2026-12"};
 const dashboard=dashboardReadModel(ledger,engine,audit,asOf,{first:14,second:28},query);
 const movements=ledger.movements.filter(m=>m.date<=asOf&&(selection==="quarter"||selection==="period"&&m.period===query.value||selection==="month"&&m.date.startsWith("2026-12"))).reverse().map(m=>({...m,category:ledger.categories.find(c=>c.id===m.categoryId).name,crc:recordedCRC(m,m.type==="Ingreso"?"receive":"pay").value}));
 return {dashboard,balance:audit.operatingBalance.status==="review_required"?null:audit.operatingBalance.evidenceCRC,movements,asOf};
}
