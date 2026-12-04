import {test} from "node:test";
import assert from "node:assert/strict";
import {auditFinancialLedger,recordedCRC} from "../foundation/app/src/engine/financial-audit.mjs";
const date="2026-12-03";
const fixture=()=>({version:6.2,settings:{fxBuy:490,fxSell:510,fxHistory:[{date:"2026-12-01",buy:480,sell:500}]},periods:[{key:"p",date:"2026-11-28",budgetMonth:"2026-12",fortnight:1,opening:100000,categoryBudgets:{food:20000,card:20000,savings:5000}}],categories:[{id:"food",type:"Gasto",name:"Food"},{id:"card",type:"Pago deuda",name:"Card"},{id:"savings",type:"Gasto",name:"Savings"}],movements:[
{id:"salary",date:"2026-11-28",type:"Ingreso",amount:300000,currency:"CRC",period:"p",seq:1},
{id:"usd",date:"2026-12-01",type:"Gasto",amount:10,currency:"USD",fxDate:"2026-12-01",fxBuy:480,fxSell:500,categoryId:"food",period:"p",seq:2},
{id:"card",date:"2026-12-02",type:"Gasto",amount:5000,currency:"CRC",categoryId:"food",period:"p",financedDebtId:"d",seq:3},
{id:"payment",date,dateIgnored:false,type:"Pago deuda",amount:10000,principalAmount:8000,currency:"CRC",categoryId:"card",period:"p",debtId:"d",seq:4}],debts:[{id:"d",name:"Synthetic",type:"Tarjeta",crc:50000,usd:0}],reserves:[{id:"r",type:"goal",budgetCategoryId:"savings",openingDate:"2026-11-28",openingAmount:0}],reserveMovements:[{id:"a",reserveId:"r",type:"Aporte",date:"2026-12-02",amount:2000,currency:"CRC",budgetCategoryId:"savings"}],reconciliations:[]});
const audit=l=>auditFinancialLedger({ledger:l,asOf:date});
const has=(a,code)=>a.findings.some(f=>f.code===code);
test("F3.4: historical rate stays fixed when current quote changes; expense, debt payment and reserve cash counted once",()=>{
 const l=fixture(),original=JSON.stringify(l),a=audit(l);assert.equal(a.operatingBalance.evidenceCRC,383000);assert.equal(a.operatingBalance.legacyCRC,383000);assert.equal(a.findings.length,0);
 assert.deepEqual(Object.fromEntries(a.budget.actualCRC.map(x=>[x.categoryId,x.amountCRC])),{food:10000,card:10000,savings:2000});
 assert.equal(a.financialAuditComplete,false);assert.equal(a.restoreAllowed,false);assert.equal(JSON.stringify(l),original);
 l.settings.fxSell=700;assert.equal(audit(l).operatingBalance.evidenceCRC,383000);
});
test("F3.4: missing historical USD rate never substituted with today's rate; exact-date history only suggested",()=>{
 const l=fixture();delete l.movements[1].fxSell;
 const a=audit(l);assert.equal(a.operatingBalance.evidenceCRC,null);assert.equal(a.operatingBalance.legacyCRC,382900);
 assert.equal(a.budget.actualCRC,null);
 assert.deepEqual(a.findings.find(f=>f.code==="missing_historical_fx").historicalQuoteCandidate,{date:"2026-12-01",buy:480,sell:500});
 assert.equal(l.movements[1].fxSell,undefined);
});
test("F3.4: reject invalid, future-dated or inconsistent historical quote and unknown currency",()=>{
 for(const [patch,reason] of [[{fxDate:"2026-12-02"},"unverified_fx_date"],[{fxDate:""},"unverified_fx_date"],[{fxSell:470},"inconsistent_historical_fx"],[{currency:"EUR"},"invalid_money"]]){
  const r={...fixture().movements[1],...patch};assert.equal(recordedCRC(r,"pay").reason,reason);
 }
 assert.equal(recordedCRC({amount:10,currency:"USD",date:"2026-12-01",fxDate:"2026-11-30",fxBuy:480,fxSell:500},"receive").value,4800);
});
test("F3.4: split conservation and duplicate movement IDs flag affected calculations without rewriting data",()=>{
 const l=fixture();l.movements[1].splits=[{categoryId:"food",amount:8}];let a=audit(l);assert(has(a,"unbalanced_or_invalid_split"));assert.equal(a.budget.actualCRC,null);assert.equal(a.operatingBalance.evidenceCRC,383000);
 l.movements.push({...l.movements[1]});a=audit(l);assert(has(a,"missing_or_duplicate_id"));assert.equal(a.operatingBalance.evidenceCRC,null);
});
test("F3.4: unknown principal is not a verified reduction of debt; cash remains exact",()=>{
 const l=fixture();delete l.movements[3].principalAmount;const a=audit(l);
 assert(has(a,"unverified_principal"));assert.equal(a.debt.status,"review_required");assert.equal(a.operatingBalance.evidenceCRC,383000);
 l.movements[3].principalAmount=0;assert(!has(audit(l),"unverified_principal"));
 l.movements[3].principalAmount=11000;assert(has(audit(l),"unverified_principal"));
});
test("F3.4: reconciliation includes only subsequent movements and prevents unverifiable same-day ordering",()=>{
 const l=fixture();l.reconciliations=[{id:"rec",date:"2026-12-02",amount:200000,currency:"CRC",afterSeq:3,createdAt:"2026-12-02T12:00:00Z"}];l.reserveMovements[0].createdAt="2026-12-02T10:00:00Z";
 assert.equal(audit(l).operatingBalance.evidenceCRC,190000);
 delete l.reserveMovements[0].createdAt;let a=audit(l);assert(has(a,"ambiguous_same_day_order"));assert.equal(a.operatingBalance.evidenceCRC,null);
 l.reserveMovements[0].createdAt="2026-12-02T10:00:00Z";l.movements[1].createdAt="2026-12-03T10:00:00Z";a=audit(l);assert(has(a,"backdated_after_reconciliation"));assert.equal(a.operatingBalance.evidenceCRC,null);
});
test("F3.4: unknown opening balance and orphan funding references are not reported as verified zero",()=>{
 const l=fixture();l.periods[0].opening=null;assert.equal(audit(l).operatingBalance.evidenceCRC,null);
 l.periods[0].opening=100000;l.movements[2].financedDebtId="unknown";assert(has(audit(l),"invalid_financing_link"));assert.equal(audit(l).operatingBalance.evidenceCRC,null);
});
