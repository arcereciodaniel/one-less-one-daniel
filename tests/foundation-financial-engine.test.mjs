import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {JSDOM,VirtualConsole} from "jsdom";
import {createFinancialEngine} from "../foundation/app/src/engine/financial-engine.mjs";
const html=readFileSync(new URL("../foundation/reference/v12.1.3/index.html",import.meta.url),"utf8");
const script=html.match(/<script>\s*([\s\S]*?)<\/script>/)[1],date="2026-12-03";
function fixture(){
 return {version:6.2,categorySchemaVersion:1,incomeSchemaVersion:1,settings:{fx:500,fxBuy:490,fxSell:510,fxDate:"2026-12-01",displayCurrency:"CRC"},
 periods:[{key:"p1",date:"2026-11-28",budgetMonth:"2026-12",fortnight:1,quarter:"2026-T4",n:1,opening:100000,categoryBudgets:{food:20000,salary:300000},categoryBudgetCurrencies:{food:"CRC",salary:"CRC"}},{key:"p2",date:"2026-12-14",budgetMonth:"2026-12",fortnight:2,quarter:"2026-T4",n:2,opening:null,categoryBudgets:{food:30000}}],
 categories:[{id:"food",name:"Comida",type:"Gasto",active:true},{id:"salary",name:"Salario",type:"Ingreso",active:true}],movements:[
 {id:"income",date:"2026-11-28",period:"p1",type:"Ingreso",amount:300000,currency:"CRC",categoryId:"salary",seq:1},
 {id:"usd",date:"2026-12-01",period:"p1",type:"Gasto",amount:10,currency:"USD",fxBuy:480,fxSell:500,categoryId:"food",seq:2},
 {id:"card",date:"2026-12-02",period:"p1",type:"Gasto",amount:5000,currency:"CRC",financedDebtId:"d1",categoryId:"food",seq:3},
 {id:"pay",date:"2026-12-03",period:"p1",type:"Pago deuda",amount:10000,principalAmount:8000,currency:"CRC",debtId:"d1",seq:4}],
 debts:[{id:"d1",name:"Synthetic card",type:"Tarjeta",crc:50000,usd:0,minimum:10000,limit:100000,limitCurrency:"CRC"}],
 reserves:[{id:"r1",name:"Synthetic goal",type:"goal",openingDate:"2026-11-28",openingAmount:0,openingCurrency:"CRC",target:10000}],
 reserveMovements:[{id:"s1",reserveId:"r1",type:"Aporte",date:"2026-12-02",amount:2000,currency:"CRC"}],reconciliations:[],sharedCharges:[],sharedChargeGroups:[],receivableRecurring:[],projects:[],projectLinks:[],projectPlans:[]};
}
function boot(t,ledger){
 const dom=new JSDOM(html,{url:"https://baseline.invalid/",runScripts:"outside-only",pretendToBeVisual:true,virtualConsole:new VirtualConsole()});const w=dom.window;t.after(()=>w.close());
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};w.HTMLDialogElement.prototype.close=function(){this.open=false};
 w.HTMLElement.prototype.scrollIntoView=function(){};w.HTMLCanvasElement.prototype.getContext=function(){return new Proxy({},{get:(_,k)=>k==="measureText"?()=>({width:80}):()=>{}})};
 w.alert=()=>{};w.confirm=()=>true;w.prompt=()=>null;w.fetch=async()=>{throw Error("offline")};
 // Mark rate check complete for the test browser day; do not trigger legacy asynchronous network refresh.
 const seed=structuredClone(ledger),d=new w.Date();
 seed.settings.fxCheckedOn=String(d.getFullYear())+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
 w.localStorage.setItem("daniel_finanzas_local_v1",JSON.stringify(seed));
 w.eval(script+"\nwindow.__baseline={data,currentRates,ratesFromRecord,toCRC,fromCRC,recordToCRC,movementAmountCRC,signedMovement,movementCategoryAmountCRC,periodIncomeTotalCRC,periodExpenseTotalCRC,allProjectedRows,actualBalanceAt,latestReconciliation,reserveBalanceAt,reserveTotals,reserveOperatingDelta,reserveTargetCRC,debtPayments,debtPrincipalPayments,debtOutstanding,debtProgressPercent,debtUtil,debtPaymentsNeedReconciliation,activeDebtTotal,activeDebtMinimumTotal,activeDebtBreakdown};");
 return w.__baseline;
}
const plain=x=>JSON.parse(JSON.stringify(x));
function eq(a,b){assert.deepEqual(plain(a),plain(b))}
test("F3.3: pure operating balance and financing distinguish cash, debt principal and reserve transfers",()=>{
 const ledger=fixture(),before=JSON.stringify(ledger),e=createFinancialEngine({ledger,asOf:date});
 assert.equal(e.actualBalanceAt(date),383000);
 assert.equal(e.movementAmountCRC(ledger.movements[1]),5000);
 assert.equal(e.signedMovement(ledger.movements[2]),0);
 assert.equal(e.debtPayments(ledger.debts[0]),10000);
 assert.equal(e.debtPrincipalPayments(ledger.debts[0]),8000);
 assert.equal(e.debtOutstanding(ledger.debts[0]),47000);
 assert.equal(e.reserveTotals().goalTotal,2000);
 assert.equal(JSON.stringify(ledger),before);
});
test("F3.3: historical currency and budget split parity against exact V12 runtime",t=>{
 const b=boot(t,fixture()),ledger=plain(b.data),e=createFinancialEngine({ledger,asOf:date});
 eq(e.currentRates(),b.currentRates());
 for(const r of [{amount:20,currency:"USD",fxBuy:470,fxSell:495},{amount:10,currency:"USD"},{amount:2000,currency:"CRC"}]){
  eq(e.ratesFromRecord(r),b.ratesFromRecord(r));
  for(const intent of ["pay","receive","neutral"])eq(e.recordToCRC(r,intent),b.recordToCRC(r,intent));
 }
 const m={amount:30,currency:"USD",type:"Gasto",fxSell:500,splits:[{categoryId:"food",amount:10},{categoryId:"salary",amount:20}]};
 for(const c of ledger.categories)eq(e.movementCategoryAmountCRC(m,c),b.movementCategoryAmountCRC(m,c));
 for(const p of ledger.periods){eq(e.periodIncomeTotalCRC(p),b.periodIncomeTotalCRC(p));eq(e.periodExpenseTotalCRC(p),b.periodExpenseTotalCRC(p))}
 eq(e.allProjectedRows(),b.allProjectedRows());
});
test("F3.3: historical operating balances, reconciliations, reserves and debt parity",t=>{
 const f=fixture();f.reconciliations=[{id:"r",date:"2026-12-02",createdAt:"2026-12-02T10:00:00Z",amount:200000,currency:"CRC",afterSeq:3}];
 const b=boot(t,f),ledger=plain(b.data),e=createFinancialEngine({ledger,asOf:date});
 for(const d of ["2026-11-27","2026-11-28","2026-12-01","2026-12-02",date,"2027-01-01"]){eq(e.actualBalanceAt(d),b.actualBalanceAt(d));eq(e.latestReconciliation(d),b.latestReconciliation(d));eq(e.reserveTotals(d),b.reserveTotals(d))}
 for(const d of ledger.debts)for(const method of ["debtPayments","debtPrincipalPayments","debtOutstanding","debtProgressPercent","debtUtil","debtPaymentsNeedReconciliation"])eq(e[method](d),b[method](d));
 for(const method of ["activeDebtTotal","activeDebtMinimumTotal","activeDebtBreakdown"])eq(e[method](),b[method]());
});
test("F3.3: immutable snapshot, detached result and explicit calculation date",()=>{
 const l=fixture(),e=createFinancialEngine({ledger:l,asOf:date});const original=e.actualBalanceAt(date);
 l.movements[0].amount=0;const rows=e.allProjectedRows();rows[0].categoryBudgets.food=999999;
 assert.equal(e.actualBalanceAt(date),original);assert.equal(e.allProjectedRows()[0].categoryBudgets.food,20000);
 assert.throws(()=>createFinancialEngine({ledger:l,asOf:"2026-02-30"}),/date/);
 assert.throws(()=>createFinancialEngine({ledger:l}),/date/);
});
