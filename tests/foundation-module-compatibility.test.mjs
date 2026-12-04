import {test} from "node:test";
import assert from "node:assert/strict";
import {createFinancialEngine} from "../foundation/app/src/engine/financial-engine.mjs";
import {auditFinancialLedger} from "../foundation/app/src/engine/financial-audit.mjs";
import {createProfileContext,resolveProfilePreferences} from "../foundation/app/src/profile/profile-context.mjs";
import {moduleReadModel} from "../foundation/app/src/service/module-read-model.mjs";
const asOf="2026-12-03";
const fixture=()=>({version:6.2,settings:{fxBuy:490,fxSell:510,payDays:{first:15,second:30}},periods:[{key:"p",date:"2026-11-28",budgetMonth:"2026-12",fortnight:1,opening:100000,categoryBudgets:{food:20000}}],categories:[{id:"food",name:"Comida",type:"Gasto",active:true}],movements:[{id:"m",date:"2026-12-01",period:"p",type:"Gasto",categoryId:"food",amount:10,currency:"USD",fxDate:"2026-12-01",fxBuy:480,fxSell:500}],debts:[],reserves:[],reserveMovements:[],reconciliations:[],sharedCharges:[]});
function run(l,module,profile="daniel",modules={}){
 const context=createProfileContext({actor:{profile,scopes:["lab"]},scope:"lab"}),configuration=resolveProfilePreferences({context,ledger:l,preferences:{modules}}),engine=createFinancialEngine({ledger:l,asOf}),audit=auditFinancialLedger({ledger:l,asOf});
 return moduleReadModel({ledger:l,configuration,engine,audit,asOf,module});
}
test("F4.4: both normalized profiles retain original period and historical movement amounts",()=>{
 for(const profile of ["daniel","glory"]){const l=fixture(),raw=JSON.stringify(l),m=run(l,"movements",profile),p=run(l,"plan",profile);
 assert.deepEqual(m.rows[0].slice(4),[{amount:10,currency:"USD"},{amount:5000,currency:"CRC"}]);
 assert.deepEqual(p.rows[0],["2026-11-28","2026-12","Comida",{amount:20000,currency:"CRC"},{amount:5000,currency:"CRC"}]);assert.equal(JSON.stringify(l),raw);
 l.settings.fxSell=800;assert.deepEqual(run(l,"movements",profile).rows,m.rows);
 delete l.movements[0].fxSell;assert.equal(run(l,"movements",profile).rows[0][5],null);assert.equal(run(l,"plan",profile).rows[0][4],null);}
});
test("F4.4: optional modules respect visibility and missing legacy arrays",()=>{
 const l=fixture();assert.throws(()=>run(l,"projects","glory"),/unavailable/);assert.equal(run(l,"projects","glory",{projects:true}).total,0);
 assert.throws(()=>run(l,"shared","glory"),/unavailable/);assert.equal(run(l,"shared","daniel").total,0);
 l.projects=[{id:"p1",name:"Project",status:"active"}];l.projectLinks=[{projectId:"p1"}];l.projectPlans=[{projectId:"p1"}];
 assert.deepEqual(run(l,"projects","daniel").rows,[["Project","active",1,1]]);
 assert.equal(run(l,"future","glory",{future:true}).readOnly,true);
});
test("F4.4: statement-dependent figures shown as recorded bases not unverified outstanding balances",()=>{
 const l=fixture();l.debts=[{id:"d",name:"Card",type:"Tarjeta",crc:1000,usd:20}];l.sharedCharges=[{id:"c",person:"Test",description:"Lunch",amount:5,currency:"USD",status:"partial",date:"2026-12-01",payments:[{amount:3}]}];l.reserves=[{id:"r",name:"Goal",type:"goal",openingDate:"2026-11-28",openingAmount:100,openingCurrency:"CRC",target:10,targetCurrency:"USD"}];
 const d=run(l,"debts"),c=run(l,"shared"),g=run(l,"capital");
 assert.deepEqual(d.rows[0].slice(3),[{amount:1000,currency:"CRC"},{amount:20,currency:"USD"}]);assert.match(d.note,/no saldos pendientes/);
 assert.deepEqual(c.rows[0][3],{amount:5,currency:"USD"});assert.match(c.note,/no equivale/);
 assert.deepEqual(g.rows[0].slice(2),[{amount:100,currency:"CRC"},{amount:10,currency:"USD"}]);
});
test("F4.4: bounded list reports full count and excludes future movements without touching the ledger",()=>{
 const l=fixture();l.movements=Array.from({length:120},(_,i)=>({...l.movements[0],id:"m"+i,seq:i+1}));l.movements.push({...l.movements[0],id:"future",date:"2027-01-01"});const m=run(l,"movements");assert.equal(m.rows.length,100);assert.equal(m.total,120);assert.equal(l.movements.length,121);
});
