import {test} from "node:test";
import assert from "node:assert/strict";
import {createFinancialEngine as current} from "../foundation/app/src/engine/financial-engine.mjs";
import {createFinancialEngine as previous} from "./fixtures/foundation-f3-5/financial-engine.mjs";
import {auditFinancialLedger as audit} from "../foundation/app/src/engine/financial-audit.mjs";
import {auditFinancialLedger as priorAudit} from "./fixtures/foundation-f3-5/financial-audit.mjs";
const asOf="2026-12-03";
function fixture(n=1000){
 const debts=Array.from({length:35},(_,i)=>({id:"d"+i,name:"Debt "+i,type:i%2?"Tarjeta":"Préstamo",crc:100000,usd:i%3?0:100,minimum:5000,limit:100000,limitCurrency:"CRC",status:i%7===0?"archived":"active",balanceAdjustments:i%4===0?[{date:"2026-12-01",amount:20000,currency:"CRC",afterSeq:25}]:[]}));
 const reserves=Array.from({length:30},(_,i)=>({id:"r"+i,type:i%2?"goal":"protected",openingDate:"2026-11-28",openingAmount:1000,openingCurrency:"CRC",budgetCategoryId:"food",target:10000}));
 const movements=Array.from({length:n},(_,i)=>{
  const d=debts[i%debts.length],type=i%4===0?"Pago deuda":i%4===1?"Ingreso":"Gasto";
  return {id:"m"+i,seq:i+1,date:i%5===0?"2026-12-04":i%3===0?"2026-12-01":"2026-12-02",period:"p",categoryId:type==="Pago deuda"?"debt":type==="Ingreso"?"income":"food",type,amount:i%11+0.03,currency:i%3===0?"USD":"CRC",fxBuy:480,fxSell:500,fxDate:"2026-12-01",...(type==="Pago deuda"?{...(i%8===0?{debtId:d.id}:{debt:d.name}),principalAmount:0.01}:type==="Gasto"&&i%4===2?{financedDebtId:d.id}:{})};
 });
 const reserveMovements=Array.from({length:n},(_,i)=>({id:"t"+i,reserveId:reserves[i%reserves.length].id,date:"2026-12-02",createdAt:"2026-12-02T12:00:00Z",type:i%3===0?"Aporte":"Retiro a operación",amount:i%9+0.01,currency:"CRC",budgetCategoryId:"food"}));
 return {version:6.2,settings:{fxBuy:490,fxSell:510,fxHistory:[{date:"2026-12-01",buy:480,sell:500}]},periods:[{key:"p",date:"2026-11-28",budgetMonth:"2026-12",fortnight:1,opening:100000,categoryBudgets:{food:20000,income:300000,debt:10000}},{key:"p2",date:"2026-12-14",budgetMonth:"2026-12",fortnight:2,opening:null,categoryBudgets:{food:20000}}],categories:[{id:"food",name:"Food",type:"Gasto"},{id:"debt",name:"Debt",type:"Pago deuda"},{id:"income",name:"Income",type:"Ingreso"}],movements,debts,reserves,reserveMovements,reconciliations:[{id:"rec",date:"2026-12-01",amount:200000,currency:"CRC",afterSeq:100,createdAt:"2026-12-01T12:00:00Z"}]};
}
test("F3.6: indexed calculations preserve exact previous results on 5,000 movements and 5,000 reserve events",()=>{
 const ledger=fixture(5000),a=current({ledger,asOf}),b=previous({ledger,asOf});
 for(const method of ["currentRates","allProjectedRows","activeDebtTotal","activeDebtMinimumTotal","activeDebtBreakdown"])assert.deepEqual(a[method](),b[method](),method);
 for(const date of ["2026-11-28","2026-12-01",asOf,"2026-12-04"]){
  assert.equal(a.actualBalanceAt(date),b.actualBalanceAt(date));assert.deepEqual(a.reserveTotals(date),b.reserveTotals(date));
  for(const r of ledger.reserves)assert.equal(a.reserveBalanceAt(r,date),b.reserveBalanceAt(r,date));
 }
 for(const d of ledger.debts)for(const m of ["debtPayments","debtPrincipalPayments","debtOutstanding","debtProgressPercent","debtUtil","debtPaymentsNeedReconciliation"])assert.equal(a[m](d),b[m](d),m+":"+d.id);
});
test("F3.6: ID and name linked payments retain original order, including ambiguous legacy names",()=>{
 const ledger=fixture(0),d=ledger.debts[1];
 ledger.movements=[{id:"a",type:"Pago deuda",debt:d.name,amount:1e15,currency:"CRC"},{id:"b",type:"Pago deuda",debtId:d.id,amount:0.1,currency:"CRC"},{id:"c",type:"Pago deuda",debt:d.name,amount:-1e15,currency:"CRC"}];
 const a=current({ledger,asOf}),b=previous({ledger,asOf});
 assert.equal(a.debtPayments(d),b.debtPayments(d));
 assert.equal(a.debtPayments({...d,id:"different"}),b.debtPayments({...d,id:"different"}));
});
test("F3.6: cached calculation outputs are detached and isolated by ledger instance",()=>{
 const ledger=fixture(20),a=current({ledger,asOf}),baseline=a.allProjectedRows(),rates=a.currentRates();
 const rows=a.allProjectedRows();rows[0].categoryBudgets.food=0;const r=a.currentRates();r.buy=0;
 ledger.periods[0].opening=777777;ledger.settings.fxBuy=123;
 assert.deepEqual(a.allProjectedRows(),baseline);assert.deepEqual(a.currentRates(),rates);
 const b=current({ledger,asOf});assert.notDeepEqual(b.allProjectedRows(),baseline);assert.equal(b.currentRates().buy,123);
});
test("F3.6: audit findings and arithmetic identical for normal and damaged snapshots",()=>{
 for(const n of [0,100,2500]){
  const ledger=fixture(n);assert.deepEqual(audit({ledger,asOf}),priorAudit({ledger,asOf}));
  if(n){delete ledger.movements[0].fxSell;ledger.movements[1].debtId="missing";ledger.reserveMovements[0].reserveId="missing";ledger.settings.fxHistory.push({...ledger.settings.fxHistory[0]});assert.deepEqual(audit({ledger,asOf}),priorAudit({ledger,asOf}));}
 }
});
