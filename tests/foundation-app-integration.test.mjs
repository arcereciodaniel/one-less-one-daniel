import {test} from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {IDBFactory} from "fake-indexeddb";
import {createLabApplication} from "../foundation/app/src/service/lab-application.mjs";
import {createLedgerApi} from "../src/foundation/d1/ledger-api.mjs";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
const require=createRequire(import.meta.url),backup=require("../src/foundation/backup-storage.js");
const sql=readFileSync(new URL("../src/foundation/d1/migrations/0001_ledger.sql",import.meta.url),"utf8");
const origin="https://olo-lab.invalid",productionOrigin="https://olo-prod.invalid",asOf="2026-12-03";
const fixture=()=>({version:6.2,settings:{fxBuy:490,fxSell:510},periods:[{key:"p",date:"2026-11-28",budgetMonth:"2026-12",fortnight:1,quarter:"2026-T4",opening:100000,categoryBudgets:{food:20000}}],categories:[{id:"food",name:"Food",type:"Gasto"}],movements:[],debts:[],reserves:[],reserveMovements:[],reconciliations:[],opaque:{preserve:"保留"}});
const movement=(id="synthetic-movement-01",amount=1000)=>({id,date:asOf,type:"Gasto",amount,currency:"CRC",categoryId:"food",period:"p",description:"Synthetic"});
function binding(t,profile){
 const d=new DatabaseSync(":memory:",{enableForeignKeyConstraints:true});t.after(()=>d.close());d.exec(sql);d.prepare("INSERT INTO olo_database_identity VALUES(1,?,'lab',1)").run(profile);
 const cv=a=>a.map(x=>x instanceof ArrayBuffer?new Uint8Array(x):x);
 const wrap=(s,a=[])=>({bind(...b){return wrap(s,b)},async first(){return d.prepare(s).get(...cv(a))??null},async all(){return {success:true,results:d.prepare(s).all(...cv(a))}},exec(){d.prepare(s).run(...cv(a));return {success:true}}});
 return {d,db:{prepare:wrap,async batch(list){d.exec("BEGIN");try{const a=list.map(x=>x.exec());d.exec("COMMIT");return a}catch(e){d.exec("ROLLBACK");throw e}}}};
}
async function setup(t){
 const d=binding(t,"daniel"),g=binding(t,"glory"),env={OLO_DANIEL_LAB:d.db,OLO_GLORY_LAB:g.db};
 let actor="daniel",offline=false,drop=false,hook=null;
 const authorize=async()=>actor?{profile:actor,scopes:["lab"]}:null;
 const api=createLedgerApi({origin,authenticate:authorize,enableLabWrites:true});
 const fetcher=async(url,init)=>{if(offline)throw Error("offline");const h=new Headers(init.headers);if(init.method==="PUT")h.set("origin",origin);const r=await api(new Request(url,{method:init.method,headers:h,body:init.body}),env);if(init.method==="PUT"&&hook){const f=hook;hook=null;await f()}if(init.method==="PUT"&&drop){drop=false;throw Error("response lost")}return r};
 const indexedDB=new IDBFactory(),apps=[];
 const options={origin,productionOrigin,profile:"daniel",scope:"lab",authorize,indexedDB,fetcher,backup,clock:()=>asOf+"T12:00:00.000Z"};
 const open=async(extra={})=>{const a=await createLabApplication({...options,...extra});apps.push(a);return a};
 t.after(()=>apps.forEach(a=>a.lock()));
 return {a:await open(),open,options,d,g,actor:v=>actor=v,offline:v=>offline=v,drop:()=>drop=true,hook:f=>hook=f};
}
async function seed(a,raw=JSON.stringify(fixture())){return a.seed({raw,expectedGeneration:0,confirmation:"synthetic-lab-only"})}
async function add(a,m){return a.addCashMovement({movement:m,expectedGeneration:(await a.view(asOf)).generation,asOf})}
const count=x=>x.d.prepare("SELECT count(*) n FROM olo_ledger_revision").get().n;
test("F3.5: exact seed, local capture, calculated pending balance, verified sync and second device",async t=>{
 const x=await setup(t),raw=JSON.stringify(fixture(),null,2);assert((await x.a.view(asOf)).empty);
 await seed(x.a,raw);assert.equal((await x.a.view(asOf)).financial.operatingBalance.evidenceCRC,100000);
 assert.equal((await x.a.synchronize()).status,"synced");
 await add(x.a,movement());const v=await x.a.view(asOf);assert(v.pending);assert.equal(v.financial.operatingBalance.evidenceCRC,99000);
 x.offline(true);assert.equal((await x.a.synchronize()).status,"connection");x.a.lock();x.a=await x.open();
 assert.equal((await x.a.view(asOf)).financial.operatingBalance.evidenceCRC,99000);
 x.offline(false);x.drop();assert.equal((await x.a.synchronize()).status,"connection");assert.equal(count(x.d),2);
 assert.equal((await x.a.synchronize()).status,"synced");assert.equal(count(x.d),2);
 const b=await x.open({indexedDB:new IDBFactory()});assert.equal((await b.synchronize()).status,"synced");const bv=await b.view(asOf);
 assert(!bv.pending);assert.equal(bv.financial.operatingBalance.evidenceCRC,99000);assert.equal(count(x.g),0);
});
test("F3.5: in-flight edit survives acknowledgement and encrypted backup includes latest draft",async t=>{
 const x=await setup(t);await seed(x.a);await x.a.synchronize();await add(x.a,movement());
 x.hook(async()=>{await add(x.a,movement("synthetic-movement-02",2000))});
 assert.equal((await x.a.synchronize()).status,"pending");
 const v=await x.a.view(asOf);assert.equal(v.financial.operatingBalance.evidenceCRC,97000);
 const password="synthetic backup password",p=await x.a.prepareBackup({password,expectedGeneration:v.generation});
 assert.equal(p.verified,false);assert(!p.text.includes("Synthetic"));
 const file=new File([p.text],p.id);const receipt=await x.a.verifyBackup({file,password,expectedId:p.id,expectedGeneration:v.generation});
 assert.equal(receipt.verified,true);assert.equal(receipt.independent,false);assert.equal(receipt.restoreAllowed,false);
 const recovered=await backup.verifyFile({file,password,profile:"daniel",scope:"lab",expectedId:p.id});
 assert.deepEqual(JSON.parse(recovered.raw).opaque,fixture().opaque);assert.equal(JSON.parse(recovered.raw).movements.length,2);
 await add(x.a,movement("synthetic-movement-03",3000));await assert.rejects(x.a.verifyBackup({file,password,expectedId:p.id,expectedGeneration:v.generation}),/changed/);
});
test("F3.5: locked session or wrong profile prevents view, capture, backup and sync without clearing data",async t=>{
 const x=await setup(t);await seed(x.a);await add(x.a,movement());x.actor("glory");
 await assert.rejects(x.a.view(asOf),/authorization/);await assert.rejects(x.a.synchronize(),/authorization/);
 await assert.rejects(x.a.prepareBackup({password:"synthetic password",expectedGeneration:2}),/authorization/);
 const g=await x.open({profile:"glory"});assert((await g.view(asOf)).empty);assert.equal(count(x.g),0);
 x.actor(null);await assert.rejects(x.open(),/authorization/);
 x.actor("daniel");assert.equal((await x.a.view(asOf)).financial.operatingBalance.evidenceCRC,99000);
 x.a.lock();await assert.rejects(x.a.view(asOf),/locked/);
});
test("F3.5: no overwrite, stale form, duplicate ID, unsupported specialized workflow or missing FX",async t=>{
 const x=await setup(t);await seed(x.a);
 await assert.rejects(seed(x.a),/not empty/);
 await add(x.a,movement());const v=await x.a.view(asOf);
 await assert.rejects(add(x.a,movement()),/already recorded/);
 await assert.rejects(x.a.addCashMovement({movement:movement("synthetic-movement-02"),expectedGeneration:1,asOf}),/changed/);
 await assert.rejects(add(x.a,{...movement("synthetic-movement-02"),financedDebtId:"d"}),/Specialized/);
 await assert.rejects(add(x.a,{...movement("synthetic-movement-02"),currency:"USD"}),/Historical conversion/);
 assert.equal((await x.a.view(asOf)).generation,v.generation);
 await assert.rejects(x.open({scope:"production"}),/Lab identity/);
 await assert.rejects(x.open({productionOrigin:origin}),/Lab identity/);
});
test("F3.5: conflicting device retains pending arithmetic and does not overwrite server",async t=>{
 const x=await setup(t);await seed(x.a);await x.a.synchronize();
 const b=await x.open({indexedDB:new IDBFactory()});await b.synchronize();
 await add(x.a,movement("synthetic-movement-01",1000));await add(b,movement("synthetic-movement-02",5000));
 assert.equal((await x.a.synchronize()).status,"synced");assert.equal((await b.synchronize()).status,"conflict");
 const v=await b.view(asOf);assert(v.pending);assert.equal(v.financial.operatingBalance.evidenceCRC,95000);assert.equal(count(x.d),2);
});

test("F5.2.1: ordinary Lab cash edits and deletions preserve original record audit and historical exchange rate",async t=>{
 const x=await setup(t);await seed(x.a);await x.a.synchronize();
 const m={...movement("synthetic-edit-00001",10),currency:"USD",fxBuy:480,fxSell:500,fxDate:asOf};
 await add(x.a,m);let v=await x.a.view(asOf,{},"movements");assert.equal(v.financial.operatingBalance.evidenceCRC,95000);assert.equal(v.cashForm.editable.length,1);
 await x.a.changeCashMovement({id:m.id,patch:{amount:20},expectedGeneration:v.generation,asOf});
 v=await x.a.view(asOf,{},"movements");assert.equal(v.financial.operatingBalance.evidenceCRC,90000);assert.equal(v.cashForm.editable[0].fxSell,500);
 await assert.rejects(x.a.changeCashMovement({id:m.id,patch:{fxSell:900},expectedGeneration:v.generation,asOf}),/Only amount/);
 await assert.rejects(x.a.changeCashMovement({id:m.id,remove:true,expectedGeneration:v.generation,asOf}),/confirmation/);
 await x.a.changeCashMovement({id:m.id,remove:true,confirmation:"delete-ordinary-lab-movement",expectedGeneration:v.generation,asOf});
 v=await x.a.view(asOf);assert.equal(v.financial.operatingBalance.evidenceCRC,100000);
 await assert.rejects(add(x.a,m),/already recorded/);
 const password="synthetic audit backup phrase",p=await x.a.prepareBackup({password,expectedGeneration:v.generation}),r=await backup.verifyFile({file:new File([p.text],p.id),password,profile:"daniel",scope:"lab",expectedId:p.id}),data=JSON.parse(r.raw);
 assert.equal(data.movements.length,0);assert.equal(data.foundationCashAudit.length,2);assert.equal(data.foundationCashAudit[0].before.amount,10);assert.equal(data.foundationCashAudit[1].before.amount,20);
 assert.equal(data.foundationCashAudit[1].after,null);assert.equal(data.movementSeq,1);assert.equal((await x.a.synchronize()).status,"synced");
});
test("F5.2.1: legacy, linked and reconciled movements cannot be edited; stale generation denied",async t=>{
 const x=await setup(t),l=fixture(),m={...movement("synthetic-legacy-0001"),seq:1};l.movements=[m];l.movementSeq=1;
 await seed(x.a,JSON.stringify(l));const v=await x.a.view(asOf,{},"movements");assert.equal(v.cashForm.editable.length,0);
 await assert.rejects(x.a.changeCashMovement({id:m.id,patch:{amount:20},expectedGeneration:v.generation,asOf}),/specialized review/);
 await add(x.a,movement("synthetic-new-000001"));await assert.rejects(x.a.changeCashMovement({id:"synthetic-new-000001",patch:{amount:20},expectedGeneration:v.generation,asOf}),/changed/);
});
test("F5.2.1: monthly chart shows planned versus audited actual and keeps cash flow distinct",async t=>{
 const x=await setup(t);await seed(x.a);await add(x.a,movement());const v=await x.a.view(asOf);
 assert.equal(v.dashboard.month,"2026-12");assert.deepEqual(v.dashboard.budget,[{name:"Food",plan:20000,actual:1000}]);assert.deepEqual(v.dashboard.flow,{income:0,outflow:1000});
});

test("F5.2.2: manual budget allocation changes remaining but not historical spend or operating balance",async t=>{
 const x=await setup(t);await seed(x.a);await add(x.a,{...movement("synthetic-budget-0001",10),currency:"USD",fxDate:asOf,fxBuy:480,fxSell:500});
 let v=await x.a.view(asOf,{},"plan");assert.equal(v.budgetForm.rows[0].remainingCRC,15000);
 const gen=v.generation;await x.a.budgetCommand({command:{kind:"assign",period:"p",categoryId:"food",amount:60,currency:"USD"},expectedGeneration:gen,asOf});
 v=await x.a.view(asOf,{},"plan");assert.equal(v.financial.operatingBalance.evidenceCRC,95000);assert.deepEqual(v.budgetForm.rows[0],{period:"p",categoryId:"food",amount:60,currency:"USD",planCRC:30600,actualCRC:5000,remainingCRC:25600,editable:true});
 await assert.rejects(x.a.budgetCommand({command:{kind:"assign",period:"p",categoryId:"food",amount:20,currency:"CRC"},expectedGeneration:gen,asOf}),/changed/);
 const password="synthetic budget backup phrase",p=await x.a.prepareBackup({password,expectedGeneration:v.generation}),r=await backup.verifyFile({file:new File([p.text],p.id),password,profile:"daniel",scope:"lab",expectedId:p.id}),l=JSON.parse(r.raw);
 assert.equal(l.periods[0].date,"2026-11-28");assert.equal(l.movements[0].fxSell,500);assert.equal(l.foundationBudgetAudit[0].before.amount,20000);
 assert.equal((await x.a.synchronize()).status,"synced");
});
test("F5.2.2: historical and automatically scheduled allocations cannot be overwritten",async t=>{
 const x=await setup(t),l=fixture();l.periods[0].budgetMonth="2026-11";l.periods.push({...l.periods[0],key:"next",date:"2026-12-14",budgetMonth:"2026-12",fortnight:2,categoryBudgetSources:{food:"auto"}});
 await seed(x.a,JSON.stringify(l));const v=await x.a.view(asOf,{},"plan");
 for(const period of ["p","next"])await assert.rejects(x.a.budgetCommand({command:{kind:"assign",period,categoryId:"food",amount:5,currency:"CRC"},expectedGeneration:v.generation,asOf}),/Only manual/);
 assert.equal((await x.a.view(asOf)).generation,v.generation);
});
test("F5.2.2: category creation, rename and archive are scoped and preserve references",async t=>{
 const x=await setup(t);await seed(x.a);const id="synthetic-category-01",cmd=async command=>x.a.budgetCommand({command,expectedGeneration:(await x.a.view(asOf)).generation,asOf});
 await cmd({kind:"createCategory",id,name:"Transporte",type:"Gasto"});
 await assert.rejects(cmd({kind:"createCategory",id:"synthetic-category-02",name:"transporte",type:"Gasto"}),/already exists/);
 await cmd({kind:"renameCategory",categoryId:id,name:"Viajes"});
 await cmd({kind:"assign",period:"p",categoryId:id,amount:1000,currency:"CRC"});
 await assert.rejects(cmd({kind:"archiveCategory",categoryId:id}),/references/);
 await assert.rejects(cmd({kind:"renameCategory",categoryId:"food",name:"Changed"}),/references/);
 const unused="synthetic-category-03";await cmd({kind:"createCategory",id:unused,name:"Temporal",type:"Ingreso"});await cmd({kind:"archiveCategory",categoryId:unused});
 const v=await x.a.view(asOf,{},"plan");assert.equal(v.budgetForm.categories.find(c=>c.id===unused).active,false);
 x.actor("glory");await assert.rejects(cmd({kind:"assign",period:"p",categoryId:id,amount:0,currency:"CRC"}),/authorization/);
 const g=await x.open({profile:"glory"});assert((await g.view(asOf)).empty);
});
test("F5.2.2: unassigned and missing current USD rates do not create invented availability",async t=>{
 const x=await setup(t),l=fixture();delete l.settings.fxSell;l.periods[0].categoryBudgetCurrencies={food:"USD"};
 await seed(x.a,JSON.stringify(l));const v=await x.a.view(asOf,{},"plan");assert.equal(v.budgetForm.rows[0].planCRC,null);assert.equal(v.budgetForm.rows[0].remainingCRC,null);
 await assert.rejects(x.a.budgetCommand({command:{kind:"assign",period:"p",categoryId:"food",amount:20,currency:"USD"},expectedGeneration:v.generation,asOf}),/FX requires review/);
});

test("F5.2.3: financed purchase affects debt and expense but not cash; payment separates capital and interest",async t=>{
 const x=await setup(t),l=fixture();l.categories.push({id:"debt",name:"Debt",type:"Pago deuda"});await seed(x.a,JSON.stringify(l));await x.a.synchronize();
 const cmd=async command=>x.a.specializedCommand({command,expectedGeneration:(await x.a.view(asOf)).generation,asOf}),id="synthetic-debt-0001";
 await cmd({kind:"createDebt",id,name:"Card",type:"Tarjeta",amount:50000});
 await cmd({kind:"financedPurchase",id:"synthetic-card-buy-01",debtId:id,amount:5000,categoryId:"food",period:"p",description:"Purchase"});
 let v=await x.a.view(asOf,{},"debts");assert.equal(v.financial.operatingBalance.evidenceCRC,100000);assert.equal(v.specializedForm.debts[0].remaining,55000);
 await cmd({kind:"debtPayment",id:"synthetic-card-pay-01",debtId:id,amount:10000,principal:8000,categoryId:"debt",period:"p"});
 v=await x.a.view(asOf,{},"debts");assert.equal(v.financial.operatingBalance.evidenceCRC,90000);assert.equal(v.specializedForm.debts[0].remaining,47000);
 assert.deepEqual(Object.fromEntries(v.financial.budget.actualCRC.map(r=>[r.categoryId,r.amountCRC])),{food:5000,debt:10000});
 await assert.rejects(cmd({kind:"debtPayment",id:"synthetic-overpay-01",debtId:id,amount:50000,principal:50000,categoryId:"debt",period:"p"}),/Invalid principal/);
 await assert.rejects(cmd({kind:"debtPayment",id:"synthetic-card-pay-01",debtId:id,amount:10000,principal:8000,categoryId:"debt",period:"p"}),/duplicate/);
 assert.equal((await x.a.synchronize()).status,"synced");const b=await x.open({indexedDB:new IDBFactory()});await b.synchronize();assert.equal((await b.view(asOf,{},"debts")).specializedForm.debts[0].remaining,47000);
});
test("F5.2.3: USD collection partial and final reimbursements linked once, no ordinary income or budget expense",async t=>{
 const x=await setup(t);await seed(x.a);const cmd=async command=>x.a.specializedCommand({command,expectedGeneration:(await x.a.view(asOf)).generation,asOf}),id="synthetic-charge-01";
 await cmd({kind:"createCharge",id,person:"Test",description:"Hotel",currency:"USD",amount:100});
 let v=await x.a.view(asOf,{},"shared");assert.equal(v.specializedForm.charges[0].remaining,100);assert.equal(v.financial.operatingBalance.evidenceCRC,100000);
 const pay={kind:"collect",id:"synthetic-cobro-pay-01",chargeId:id,amount:40,period:"p",kindOfCash:"reimbursement",fxBuy:480,fxSell:500,fxDate:asOf};
 await cmd(pay);v=await x.a.view(asOf,{},"shared");assert.equal(v.specializedForm.charges[0].remaining,60);assert.equal(v.financial.operatingBalance.evidenceCRC,119200);
 await assert.rejects(cmd(pay),/duplicate/);await assert.rejects(cmd({...pay,id:"synthetic-cobro-over",amount:61}),/exceeds/);
 await cmd({...pay,id:"synthetic-cobro-pay-02",amount:60,fxBuy:490,fxSell:510});
 v=await x.a.view(asOf,{},"shared");assert.equal(v.specializedForm.charges[0].remaining,0);assert.equal(v.financial.operatingBalance.evidenceCRC,148600);assert.deepEqual(v.financial.budget.actualCRC,[]);
 const dash=await x.a.view(asOf);assert.equal(dash.dashboard.flow.income,0);assert.equal(dash.dashboard.reimbursements,48600);
 const password="synthetic specialized backup phrase",p=await x.a.prepareBackup({password,expectedGeneration:v.generation}),r=await backup.verifyFile({file:new File([p.text],p.id),password,profile:"daniel",scope:"lab",expectedId:p.id}),data=JSON.parse(r.raw);
 assert.equal(data.sharedCharges[0].status,"paid");assert.equal(data.movements.length,2);assert.equal(data.sharedCharges[0].payments.length,2);assert.equal(data.foundationSpecializedAudit.length,3);
});
test("F5.2.3: legacy debt and collection read-only; invalid principal and missing FX cannot change ledger",async t=>{
 const x=await setup(t),l=fixture();l.debts=[{id:"legacy",name:"Legacy",type:"Tarjeta",crc:50000,usd:0}];l.sharedCharges=[{id:"old",person:"Old",amount:10,currency:"CRC",payments:[],status:"pending"}];l.categories.push({id:"debt",name:"Debt",type:"Pago deuda"});await seed(x.a,JSON.stringify(l));
 const v=await x.a.view(asOf),cmd=command=>x.a.specializedCommand({command,expectedGeneration:v.generation,asOf});
 await assert.rejects(cmd({kind:"debtPayment",id:"synthetic-legacy-pay",debtId:"legacy",amount:1000,principal:1000,categoryId:"debt",period:"p"}),/Only new/);
 await assert.rejects(cmd({kind:"collect",id:"synthetic-legacy-cob",chargeId:"old",amount:1,period:"p",kindOfCash:"reimbursement"}),/requires review/);
 assert.equal((await x.a.view(asOf)).generation,v.generation);
 x.actor("glory");await assert.rejects(cmd({kind:"createDebt",id:"synthetic-debt-0002",name:"New",type:"Tarjeta",amount:0}),/authorization/);
});
test("F5.2.3: explicit income collection distinct from reimbursement; stale generation blocked",async t=>{
 const x=await setup(t),l=fixture();l.categories.push({id:"income",type:"Ingreso",name:"Income"});await seed(x.a,JSON.stringify(l));
 const id="synthetic-charge-income",v=await x.a.view(asOf);await x.a.specializedCommand({command:{kind:"createCharge",id,person:"Test",description:"Service",currency:"CRC",amount:1000},expectedGeneration:v.generation,asOf});
 const pay={kind:"collect",id:"synthetic-income-payment",chargeId:id,amount:1000,period:"p",categoryId:"income",kindOfCash:"income"};
 await assert.rejects(x.a.specializedCommand({command:pay,expectedGeneration:v.generation,asOf}),/changed/);
 await x.a.specializedCommand({command:pay,expectedGeneration:(await x.a.view(asOf)).generation,asOf});
 const d=await x.a.view(asOf);assert.equal(d.dashboard.flow.income,1000);assert.equal(d.dashboard.reimbursements,0);assert.equal(d.financial.operatingBalance.evidenceCRC,101000);
});

test("F5.2.4: reserve transfer conserves cash plus reserve; no duplicated expense",async t=>{
 const x=await setup(t);await seed(x.a);const cmd=async command=>x.a.capitalCommand({command,expectedGeneration:(await x.a.view(asOf)).generation,asOf}),id="synthetic-reserve-01";
 await cmd({kind:"createReserve",id,name:"Goal",type:"goal",target:20000,budgetCategoryId:"food"});
 await cmd({kind:"reserveTransfer",id:"synthetic-transfer-01",reserveId:id,type:"Aporte",amount:10000});
 let v=await x.a.view(asOf,{},"capital");assert.equal(v.financial.operatingBalance.evidenceCRC,90000);assert.equal(v.capitalForm.reserves[0].balance,10000);assert.equal(v.financial.budget.actualCRC[0].amountCRC,10000);
 await assert.rejects(cmd({kind:"reserveTransfer",id:"synthetic-transfer-over",reserveId:id,type:"Retiro a operación",amount:11000}),/Insufficient/);
 await cmd({kind:"reserveTransfer",id:"synthetic-transfer-02",reserveId:id,type:"Retiro a operación",amount:3000});
 v=await x.a.view(asOf,{},"capital");assert.equal(v.financial.operatingBalance.evidenceCRC,93000);assert.equal(v.capitalForm.reserves[0].balance,7000);assert.equal(v.financial.budget.actualCRC[0].amountCRC,10000);
 assert.equal((await x.a.synchronize()).status,"synced");
 const b=await x.open({indexedDB:new IDBFactory()});await b.synchronize();assert.equal((await b.view(asOf,{},"capital")).capitalForm.reserves[0].balance,7000);
});
test("F5.2.4: project association cannot duplicate cash or link expense twice",async t=>{
 const x=await setup(t);await seed(x.a);const m=movement("synthetic-project-expense",2000);await add(x.a,m);
 const cmd=async command=>x.a.capitalCommand({command,expectedGeneration:(await x.a.view(asOf)).generation,asOf}),id="synthetic-project-001";
 await cmd({kind:"createProject",id,name:"Trip",budget:300,currency:"USD"});
 await cmd({kind:"linkProject",id:"synthetic-project-link",projectId:id,movementId:m.id});
 const v=await x.a.view(asOf,{},"projects");assert.equal(v.financial.operatingBalance.evidenceCRC,98000);assert.equal(v.capitalForm.projects[0].links,1);assert.equal(v.financial.budget.actualCRC[0].amountCRC,2000);
 await assert.rejects(cmd({kind:"linkProject",id:"synthetic-project-link2",projectId:id,movementId:m.id}),/already linked/);
 await assert.rejects(x.a.changeCashMovement({id:m.id,remove:true,confirmation:"delete-ordinary-lab-movement",expectedGeneration:v.generation,asOf}),/specialized review/);
});
test("F5.2.4: hypothetical cash scenario is pure, never written or synchronized",async t=>{
 const x=await setup(t);await seed(x.a);const v=await x.a.view(asOf),r=await x.a.simulateCash({asOf,income:20000,expense:30000});
 assert.deepEqual(r,{asOf,generation:v.generation,baseCRC:100000,incomeCRC:20000,expenseCRC:30000,scenarioCRC:90000,persisted:false});
 assert.equal((await x.a.view(asOf)).generation,v.generation);assert.equal((await x.a.view(asOf)).financial.operatingBalance.evidenceCRC,100000);
 await assert.rejects(x.a.simulateCash({asOf,income:-1,expense:0}),/Invalid scenario/);
});
test("F5.2.4: manual mobile draft requires same identity, explicit confirmation and unchanged generation; replay denied",async t=>{
 const x=await setup(t);await seed(x.a);const m=movement("synthetic-mobile-draft-01",2000),draft={format:"olo-lab-cash-v1",profile:"daniel",scope:"lab",movement:m},text=JSON.stringify(draft);
 const p=await x.a.previewMobile({text,asOf});assert.equal(p.deltaCRC,-2000);assert.equal((await x.a.view(asOf)).generation,p.generation);
 await assert.rejects(x.a.previewMobile({text:JSON.stringify({...draft,profile:"glory"}),asOf}),/mismatch/);
 await assert.rejects(x.a.commitMobile({text,asOf,expectedGeneration:p.generation}),/confirmation/);
 await x.a.commitMobile({text,asOf,expectedGeneration:p.generation,confirmation:"confirm-lab-mobile-draft"});
 assert.equal((await x.a.view(asOf)).financial.operatingBalance.evidenceCRC,98000);await assert.rejects(x.a.previewMobile({text,asOf}),/already recorded/);
 const next=JSON.stringify({...draft,movement:movement("synthetic-mobile-draft-02",1000)});await assert.rejects(x.a.commitMobile({text:next,asOf,expectedGeneration:p.generation,confirmation:"confirm-lab-mobile-draft"}),/changed/);
 x.actor("glory");await assert.rejects(x.a.previewMobile({text:next,asOf}),/authorization/);
});

test("F5.2.5: both profiles independently conserve cross-module cash, debt, reserves, budget, project links and exact backup",async t=>{
 const x=await setup(t);
 for(const profile of ["daniel","glory"]){
  x.actor(profile);const a=profile==="daniel"?x.a:await x.open({profile});
  const l=fixture();l.categories.push({id:"income",name:"Income",type:"Ingreso"},{id:"debt",name:"Debt",type:"Pago deuda"});
  await seed(a,JSON.stringify(l));await a.synchronize();
  const call=async(method,command)=>a[method]({command,expectedGeneration:(await a.view(asOf)).generation,asOf});
  await add(a,{...movement("synthetic-flow-income",20000),type:"Ingreso",categoryId:"income"});
  const m={...movement("synthetic-flow-mobile",10),currency:"USD",fxBuy:480,fxSell:500,fxDate:asOf};
  const text=JSON.stringify({format:"olo-lab-cash-v1",profile,scope:"lab",movement:m}),p=await a.previewMobile({text,asOf});
  await a.commitMobile({text,expectedGeneration:p.generation,asOf,confirmation:"confirm-lab-mobile-draft"});
  await call("specializedCommand",{kind:"createDebt",id:"synthetic-flow-debt",name:"Card",type:"Tarjeta",amount:50000});
  await call("specializedCommand",{kind:"financedPurchase",id:"synthetic-flow-buy",debtId:"synthetic-flow-debt",amount:5000,categoryId:"food",period:"p",description:"Purchase"});
  await call("specializedCommand",{kind:"debtPayment",id:"synthetic-flow-pay",debtId:"synthetic-flow-debt",amount:10000,principal:8000,categoryId:"debt",period:"p"});
  await call("specializedCommand",{kind:"createCharge",id:"synthetic-flow-charge",person:"Test",description:"Refund",amount:4000,currency:"CRC"});
  await call("specializedCommand",{kind:"collect",id:"synthetic-flow-collect",chargeId:"synthetic-flow-charge",amount:4000,period:"p",kindOfCash:"reimbursement"});
  await call("capitalCommand",{kind:"createReserve",id:"synthetic-flow-reserve",name:"Goal",type:"goal",target:20000,budgetCategoryId:"food"});
  await call("capitalCommand",{kind:"reserveTransfer",id:"synthetic-flow-deposit",reserveId:"synthetic-flow-reserve",type:"Aporte",amount:10000});
  await call("capitalCommand",{kind:"reserveTransfer",id:"synthetic-flow-return",reserveId:"synthetic-flow-reserve",type:"Retiro a operación",amount:3000});
  await call("capitalCommand",{kind:"createProject",id:"synthetic-flow-project",name:"Trip",budget:100,currency:"USD"});
  await call("capitalCommand",{kind:"linkProject",id:"synthetic-flow-link",projectId:"synthetic-flow-project",movementId:m.id});
  await call("budgetCommand",{kind:"assign",period:"p",categoryId:"food",amount:25000,currency:"CRC"});
  const v=await a.view(asOf,{},"plan");
  assert.equal(v.financial.operatingBalance.evidenceCRC,102000);
  assert.equal(v.budgetForm.rows.find(r=>r.categoryId==="food").remainingCRC,5000);
  assert.deepEqual(Object.fromEntries(v.financial.budget.actualCRC.map(r=>[r.categoryId,r.amountCRC])),{food:20000,debt:10000});
  assert.equal((await a.view(asOf,{},"debts")).specializedForm.debts[0].remaining,47000);
  assert.equal((await a.view(asOf,{},"shared")).specializedForm.charges[0].remaining,0);
  assert.equal((await a.view(asOf,{},"capital")).capitalForm.reserves[0].balance,7000);
  const prefs={modules:{projects:true}};
  assert.equal((await a.view(asOf,prefs,"projects")).capitalForm.projects[0].links,1);
  const password="synthetic cross module backup "+profile,b=await a.prepareBackup({password,expectedGeneration:v.generation});
  const file=new File([b.text],b.id),rec=await a.verifyBackup({file,password,expectedId:b.id,expectedGeneration:v.generation});assert.equal(rec.verified,true);
  const raw=(await backup.verifyFile({file,password,profile,scope:"lab",expectedId:b.id})).raw;
  assert.equal(JSON.parse(raw).movements.length,5);assert.deepEqual(JSON.parse(raw).opaque,l.opaque);
  assert.equal((await a.synchronize()).status,"synced");
  const other=await x.open({profile,indexedDB:new IDBFactory()});assert.equal((await other.synchronize()).status,"synced");
  const w=await other.view(asOf,{},"plan");assert.equal(w.financial.operatingBalance.evidenceCRC,102000);assert.deepEqual(w.financial.budget.actualCRC,v.financial.budget.actualCRC);
  const o=await other.prepareBackup({password,expectedGeneration:w.generation});assert.equal((await backup.verifyFile({file:new File([o.text],o.id),password,profile,scope:"lab",expectedId:o.id})).raw,raw);
 }
 assert.equal(count(x.d),2);assert.equal(count(x.g),2);
});
test("F5.2.5: operation IDs cannot cross modules or be reused after ordinary deletion",async t=>{
 const x=await setup(t);await seed(x.a);
 const id="synthetic-cross-id-001",cmd=async(method,command)=>x.a[method]({command,expectedGeneration:(await x.a.view(asOf)).generation,asOf});
 await add(x.a,movement(id,1000));await x.a.changeCashMovement({id,remove:true,confirmation:"delete-ordinary-lab-movement",expectedGeneration:(await x.a.view(asOf)).generation,asOf});
 await assert.rejects(cmd("specializedCommand",{kind:"createDebt",id,name:"Card",type:"Tarjeta",amount:50000}),/duplicate/);
 const r="synthetic-cross-id-002";await cmd("capitalCommand",{kind:"createReserve",id:r,name:"Goal",type:"goal",target:20000,budgetCategoryId:""});
 await assert.rejects(add(x.a,movement(r)),/already recorded/);
 await assert.rejects(cmd("budgetCommand",{kind:"createCategory",id:r,name:"New",type:"Gasto"}),/already exists/);
 assert.equal((await x.a.view(asOf)).financial.operatingBalance.evidenceCRC,100000);
});
test("F5.2.5: dashboard and plan both withhold USD estimate when explicit current rate missing",async t=>{
 const x=await setup(t),l=fixture();delete l.settings.fxSell;l.periods[0].categoryBudgetCurrencies={food:"USD"};
 await seed(x.a,JSON.stringify(l));const d=await x.a.view(asOf),p=await x.a.view(asOf,{},"plan");
 assert.equal(d.dashboard.budget[0].plan,null);assert.equal(p.budgetForm.rows[0].planCRC,null);assert.equal(p.budgetForm.rows[0].remainingCRC,null);
});

test("F5.2.6: split USD expense conserves cash and allocates exact historical CRC only once",async t=>{
 const x=await setup(t),l=fixture();l.categories.push({id:"transport",name:"Transport",type:"Gasto"});await seed(x.a,JSON.stringify(l));
 const m={...movement("synthetic-split-expense",20),currency:"USD",fxBuy:480,fxSell:500,fxDate:asOf,splits:[{categoryId:"food",amount:12},{categoryId:"transport",amount:8}]};
 await add(x.a,m);let v=await x.a.view(asOf,{},"movements");assert.equal(v.financial.operatingBalance.evidenceCRC,90000);
 assert.deepEqual(Object.fromEntries(v.financial.budget.actualCRC.map(r=>[r.categoryId,r.amountCRC])),{food:6000,transport:4000});
 assert.equal(v.moduleView.rows[0][2],"Food / Transport");assert.equal(v.cashForm.editable.length,1);
 assert.equal((await x.a.view(asOf,{},"movements",{categoryId:"transport"})).moduleView.total,1);
 await assert.rejects(add(x.a,{...m,id:"synthetic-split-wrong",splits:[{categoryId:"food",amount:12},{categoryId:"transport",amount:7}]}),/equal total/);
 await assert.rejects(add(x.a,{...m,id:"synthetic-split-repeat",splits:[{categoryId:"food",amount:12},{categoryId:"food",amount:8}]}),/duplicate split/);
 assert.equal((await x.a.view(asOf)).generation,v.generation);assert.equal((await x.a.synchronize()).status,"synced");
 const other=await x.open({indexedDB:new IDBFactory()});await other.synchronize();assert.equal((await other.view(asOf)).financial.operatingBalance.evidenceCRC,90000);
});
test("F5.2.6: filter and pagination expose all matching historical rows without mutation",async t=>{
 const x=await setup(t),l=fixture();l.movements=Array.from({length:205},(_,i)=>({...movement("synthetic-page-"+String(i).padStart(4,"0"),1),seq:i+1,description:i%2?"Bus":"Food",date:i<100?"2026-12-01":asOf}));l.movementSeq=205;
 await seed(x.a,JSON.stringify(l));const a=await x.a.view(asOf,{},"movements"),b=await x.a.view(asOf,{},"movements",{page:2}),c=await x.a.view(asOf,{},"movements",{from:asOf,search:"bus"});
 assert.equal(a.moduleView.total,205);assert.equal(a.moduleView.rows.length,100);assert.equal(b.moduleView.rows.length,5);assert.equal(c.moduleView.total,52);assert.equal(c.moduleView.page,0);assert.equal(c.generation,a.generation);
 await assert.rejects(x.a.view(asOf,{},"movements",{from:"2026-12-04",to:asOf}),/Invalid movement filter/);
 assert.equal((await x.a.view(asOf)).financial.operatingBalance.evidenceCRC,99795);
});
test("F5.2.6: monthly budget remainder is independent of cash and withholds invalid FX",async t=>{
 const x=await setup(t);await seed(x.a);await add(x.a,movement());const v=await x.a.view(asOf);
 assert.equal(v.dashboard.budgetRemaining,19000);assert.equal(v.financial.operatingBalance.evidenceCRC,99000);
});

test("F5.2.6b: profile-specific future period continuation preserves history and cannot change operating cash",async t=>{
 const x=await setup(t);
 for(const profile of ["daniel","glory"]){
  x.actor(profile);const a=profile==="daniel"?x.a:await x.open({profile}),l=fixture();
  if(profile==="glory"){l.periods[0].date="2026-11-30";l.settings.payDays={first:15,second:30}}
  await seed(a,JSON.stringify(l));const v=await a.view(asOf,{},"plan"),next=v.budgetForm.calendar.next;
  assert.equal(next.date,profile==="daniel"?"2026-12-14":"2026-12-15");assert.equal(next.key,"2026-12-Q2");
  await a.budgetCommand({command:{kind:"appendPeriod",expectedKey:next.key},expectedGeneration:v.generation,asOf});
  const w=await a.view(asOf,{},"plan");assert.equal(w.financial.operatingBalance.evidenceCRC,100000);assert.equal(w.budgetForm.periods.length,2);
  assert.equal(w.budgetForm.calendar.next.date,profile==="daniel"?"2026-12-28":"2026-12-30");
  await assert.rejects(a.budgetCommand({command:{kind:"appendPeriod",expectedKey:next.key},expectedGeneration:w.generation,asOf}),/preview changed/);
  const password="synthetic calendar backup "+profile,p=await a.prepareBackup({password,expectedGeneration:w.generation}),r=await backup.verifyFile({file:new File([p.text],p.id),password,profile,scope:"lab",expectedId:p.id}),saved=JSON.parse(r.raw);
  assert.deepEqual(saved.periods[0],l.periods[0]);assert.equal(saved.periods[1].opening,null);assert.deepEqual(saved.movements,[]);
 }
});
test("F5.2.6b: recurring income preview groups future dates only, does not record cash, rejects overwrite",async t=>{
 const x=await setup(t),l=fixture();l.categories.push({id:"salary",name:"Salary",type:"Ingreso"});await seed(x.a,JSON.stringify(l));
 const a=x.a,cmd=async command=>a.budgetCommand({command,expectedGeneration:(await a.view(asOf)).generation,asOf});
 await cmd({kind:"appendPeriod",expectedKey:"2026-12-Q2"});await cmd({kind:"appendPeriod",expectedKey:"2027-01-Q1"});await cmd({kind:"appendPeriod",expectedKey:"2027-01-Q2"});
 const c={kind:"scheduleIncome",categoryId:"salary",amount:100,currency:"USD",start:"2026-12-14",end:"2027-01-11",frequency:"weekly"};
 const p=await a.previewIncome({command:c,asOf});assert.deepEqual(p.rows,[{period:"2026-12-Q2",dates:["2026-12-14","2026-12-21"],amount:200,currency:"USD"},{period:"2027-01-Q1",dates:["2026-12-28","2027-01-04","2027-01-11"],amount:300,currency:"USD"}]);
 assert.equal((await a.view(asOf)).generation,p.generation);await a.budgetCommand({command:c,expectedGeneration:p.generation,asOf});
 const v=await a.view(asOf,{},"plan");assert.equal(v.financial.operatingBalance.evidenceCRC,100000);
 assert.equal(v.budgetForm.rows.find(r=>r.period==="2026-12-Q2"&&r.categoryId==="salary").planCRC,98000);
 assert.equal(v.budgetForm.calendar.scheduled.length,2);assert.equal(v.budgetForm.rows.find(r=>r.period==="2026-12-Q2"&&r.categoryId==="salary").editable,false);
 await assert.rejects(a.previewIncome({command:c,asOf}),/protected/);
 await assert.rejects(cmd({kind:"assign",period:"2026-12-Q2",categoryId:"salary",amount:1,currency:"CRC"}),/Only manual/);
 assert.equal((await a.synchronize()).status,"synced");
 const other=await x.open({indexedDB:new IDBFactory()});await other.synchronize();assert.deepEqual((await other.view(asOf,{},"plan")).budgetForm.calendar.scheduled,v.budgetForm.calendar.scheduled);
});
test("F5.2.6b: irregular calendar, past dates, existing manual allocation and missing future periods are protected",async t=>{
 const x=await setup(t),l=fixture();l.categories.push({id:"salary",name:"Salary",type:"Ingreso"});l.settings.payDays={first:1,second:16};await seed(x.a,JSON.stringify(l));
 const a=x.a,v=await a.view(asOf,{},"plan");assert.equal(v.budgetForm.calendar.next,null);
 await assert.rejects(a.budgetCommand({command:{kind:"appendPeriod",expectedKey:"2026-12-Q2"},expectedGeneration:v.generation,asOf}),/original calendar/);
 const c={kind:"scheduleIncome",categoryId:"salary",amount:100,currency:"CRC",start:asOf,end:asOf,frequency:"once"};
 await assert.rejects(a.previewIncome({command:c,asOf}),/Future schedule/);assert.equal((await a.view(asOf)).generation,v.generation);
});

test("F5.2.6c: USD debt retains native principal, purchase and payment use distinct historical exchange rates",async t=>{
 const x=await setup(t),l=fixture();l.categories.push({id:"debt",name:"Debt",type:"Pago deuda"});await seed(x.a,JSON.stringify(l));const a=x.a,cmd=async command=>a.specializedCommand({command,expectedGeneration:(await a.view(asOf)).generation,asOf}),id="synthetic-usd-card-01";
 await cmd({kind:"createDebt",id,name:"USD card",type:"Tarjeta",amount:100,currency:"USD"});
 const buy={kind:"financedPurchase",id:"synthetic-usd-buy-01",debtId:id,amount:20,period:"p",categoryId:"food",description:"Purchase",fxBuy:480,fxSell:500,fxDate:asOf};
 await cmd(buy);let v=await a.view(asOf,{},"debts");assert.equal(v.specializedForm.debts[0].remaining,120);assert.equal(v.specializedForm.debts[0].currency,"USD");assert.equal(v.financial.operatingBalance.evidenceCRC,100000);
 const pay={kind:"debtPayment",id:"synthetic-usd-pay-01",debtId:id,amount:30,principal:25,period:"p",categoryId:"debt"};
 await assert.rejects(cmd(pay),/historical debt FX/);await cmd({...pay,fxBuy:490,fxSell:520,fxDate:asOf});
 v=await a.view(asOf,{},"debts");assert.equal(v.specializedForm.debts[0].remaining,95);assert.equal(v.financial.operatingBalance.evidenceCRC,84400);
 assert.deepEqual(Object.fromEntries(v.financial.budget.actualCRC.map(r=>[r.categoryId,r.amountCRC])),{food:10000,debt:15600});
 assert.equal(v.financial.debt.status,"review_required");assert.equal((await a.synchronize()).status,"synced");
 const other=await x.open({indexedDB:new IDBFactory()});await other.synchronize();assert.equal((await other.view(asOf,{},"debts")).specializedForm.debts[0].remaining,95);
});
test("F5.2.6c: group shares conserve total and own portion; only actual collection changes cash",async t=>{
 const x=await setup(t);await seed(x.a);const a=x.a,cmd=async command=>a.specializedCommand({command,expectedGeneration:(await a.view(asOf)).generation,asOf});
 const group={kind:"createGroup",id:"synthetic-group-0001",name:"Trip",amount:100,currency:"USD",selfAmount:25,participants:[{person:"A",amount:25},{person:"B",amount:50}]};
 await assert.rejects(cmd({...group,selfAmount:24}),/shares must equal/);await cmd(group);
 let v=await a.view(asOf,{},"shared");assert.equal(v.financial.operatingBalance.evidenceCRC,100000);assert.equal(v.specializedForm.groups[0].remaining,75);assert.equal(v.specializedForm.charges.length,2);
 await cmd({kind:"collect",id:"synthetic-group-pay-01",chargeId:group.id+"-1",amount:25,period:"p",kindOfCash:"reimbursement",fxBuy:480,fxSell:500,fxDate:asOf});
 v=await a.view(asOf,{},"shared");assert.equal(v.specializedForm.groups[0].remaining,50);assert.equal(v.financial.operatingBalance.evidenceCRC,112000);assert.deepEqual(v.financial.budget.actualCRC,[]);
 await assert.rejects(cmd(group),/duplicate/);assert.equal((await a.synchronize()).status,"synced");
});
test("F5.2.6c: derived group IDs cannot collide with existing operations, duplicate participant names rejected",async t=>{
 const x=await setup(t);await seed(x.a);const a=x.a,id="synthetic-group-0002",cmd=async command=>a.specializedCommand({command,expectedGeneration:(await a.view(asOf)).generation,asOf});
 const group={kind:"createGroup",id,name:"Group",amount:100,currency:"CRC",selfAmount:0,participants:[{person:"A",amount:50},{person:"a",amount:50}]};
 await assert.rejects(cmd(group),/Duplicate participant/);await add(a,movement(id+"-1",1000));
 const gen=(await a.view(asOf)).generation;await assert.rejects(cmd({...group,participants:[{person:"A",amount:50},{person:"B",amount:50}]}),/Duplicate group participant ID/);assert.equal((await a.view(asOf)).generation,gen);
});

test("F5.2.6d: USD reserve native balance, historical transfers, yield and goal use have distinct cash effects",async t=>{
 const x=await setup(t);await seed(x.a);const a=x.a,cmd=async command=>a.capitalCommand({command,expectedGeneration:(await a.view(asOf)).generation,asOf}),id="synthetic-usd-reserve";
 await cmd({kind:"createReserve",id,name:"Trip",type:"goal",currency:"USD",target:100,budgetCategoryId:"food"});
 const pay={kind:"reserveTransfer",id:"synthetic-usd-deposit",reserveId:id,type:"Aporte",amount:40};
 await assert.rejects(cmd(pay),/historical reserve FX/);await cmd({...pay,fxBuy:480,fxSell:500,fxDate:asOf});
 await cmd({kind:"reserveTransfer",id:"synthetic-usd-yield",reserveId:id,type:"Rendimiento",amount:5});
 await cmd({kind:"reserveTransfer",id:"synthetic-usd-use-01",reserveId:id,type:"Uso objetivo",amount:10});
 await cmd({kind:"reserveTransfer",id:"synthetic-usd-return",reserveId:id,type:"Retiro a operación",amount:15,fxBuy:490,fxSell:510,fxDate:asOf});
 const v=await a.view(asOf,{},"capital");assert.equal(v.capitalForm.reserves[0].currency,"USD");assert.equal(v.capitalForm.reserves[0].balance,20);assert.equal(v.financial.operatingBalance.evidenceCRC,87350);assert.equal(v.financial.budget.actualCRC[0].amountCRC,20000);
 await assert.rejects(cmd({kind:"reserveTransfer",id:"synthetic-usd-overuse",reserveId:id,type:"Uso objetivo",amount:21}),/Insufficient/);assert.equal((await a.synchronize()).status,"synced");
 const other=await x.open({indexedDB:new IDBFactory()});await other.synchronize();assert.equal((await other.view(asOf,{},"capital")).capitalForm.reserves[0].balance,20);
});
test("F5.2.6d: project commitment matched to actual expense once, remaining in native currency",async t=>{
 const x=await setup(t);await seed(x.a);const a=x.a,cmd=async command=>a.capitalCommand({command,expectedGeneration:(await a.view(asOf)).generation,asOf}),id="synthetic-plan-project",plan="synthetic-plan-item-01";
 await cmd({kind:"createProject",id,name:"Trip",budget:300,currency:"USD"});await cmd({kind:"createPlan",id:plan,projectId:id,name:"Hotel",amount:100,dueDate:"2026-12-10"});
 const m={...movement("synthetic-plan-expense",40),currency:"USD",fxBuy:480,fxSell:500,fxDate:asOf};await add(a,m);
 await cmd({kind:"linkProject",id:"synthetic-plan-link-01",projectId:id,planId:plan,movementId:m.id});
 const v=await a.view(asOf,{},"projects");assert.equal(v.capitalForm.projects[0].plans[0].actual,40);assert.equal(v.capitalForm.projects[0].plans[0].remaining,60);assert.equal(v.financial.operatingBalance.evidenceCRC,80000);assert.equal(v.financial.budget.actualCRC[0].amountCRC,20000);
 await assert.rejects(cmd({kind:"linkProject",id:"synthetic-plan-link-02",projectId:id,planId:plan,movementId:m.id}),/already linked/);
 await add(a,movement("synthetic-plan-crc-exp",1000));await assert.rejects(cmd({kind:"linkProject",id:"synthetic-plan-link-03",projectId:id,planId:plan,movementId:"synthetic-plan-crc-exp"}),/same-currency/);
});
test("F5.2.6d: future period scenario starts from actual cash, excludes current period and stops on missing FX",async t=>{
 const x=await setup(t),l=fixture();l.categories.push({id:"salary",name:"Salary",type:"Ingreso"});
 l.periods.push({key:"f1",date:"2026-12-14",budgetMonth:"2026-12",fortnight:2,opening:null,categoryBudgets:{salary:30000,food:10000}},{key:"f2",date:"2026-12-28",budgetMonth:"2027-01",fortnight:1,opening:null,categoryBudgets:{food:20},categoryBudgetCurrencies:{food:"USD"}});
 await seed(x.a,JSON.stringify(l));await add(x.a,movement("synthetic-forecast-exp",1000));const v=await x.a.view(asOf,{modules:{future:true}},"future");
 assert.equal(v.futurePlan.baseCRC,99000);assert.deepEqual(v.futurePlan.rows,[{date:"2026-12-14",period:"f1",incomeCRC:30000,expenseCRC:10000,endingCRC:119000},{date:"2026-12-28",period:"f2",incomeCRC:0,expenseCRC:10200,endingCRC:108800}]);assert.equal((await x.a.view(asOf)).generation,v.generation);
 const y=await x.open({indexedDB:new IDBFactory()});delete l.settings.fxSell;await seed(y,JSON.stringify(l));const q=await y.view(asOf,{modules:{future:true}},"future");assert.equal(q.futurePlan.rows[0].endingCRC,120000);assert.equal(q.futurePlan.rows[1].endingCRC,null);
});

test("F5.2.6e: shared USD display withholds missing or inconsistent current rate without changing historical amounts",async t=>{
 const x=await setup(t);
 for(const [buy,sell,expected] of [[490,510,500],[490,undefined,null],[510,490,null],[true,510,null]]){
  const a=await x.open({indexedDB:new IDBFactory()}),l=fixture();l.settings.fxBuy=buy;l.settings.fxSell=sell;
  l.movements=[{...movement("synthetic-historical-fx",10),currency:"USD",fxBuy:480,fxSell:500,fxDate:asOf,seq:1}];
  await seed(a,JSON.stringify(l));const v=await a.view(asOf,{displayCurrency:"USD"},"movements");
  assert.equal(v.displayRate,expected);assert.equal(v.financial.operatingBalance.evidenceCRC,95000);assert.deepEqual(v.moduleView.rows[0].slice(4),[{amount:10,currency:"USD"},{amount:5000,currency:"CRC"}]);
 }
});
test("F5.2.6e: malformed assignment is not a zero plan or a fabricated future balance",async t=>{
 const x=await setup(t),l=fixture();l.periods[0].categoryBudgets.food=null;
 l.periods.push({key:"f1",date:"2026-12-14",budgetMonth:"2026-12",fortnight:2,opening:null,categoryBudgets:{food:""}});
 await seed(x.a,JSON.stringify(l));const d=await x.a.view(asOf),p=await x.a.view(asOf,{},"plan"),f=await x.a.view(asOf,{modules:{future:true}},"future");
 assert.equal(d.dashboard.budget[0].plan,null);assert.equal(d.dashboard.budgetRemaining,null);assert.equal(p.budgetForm.rows[0].remainingCRC,null);assert.equal(f.futurePlan.rows[0].endingCRC,null);
});

const encryptedOptions=(mode,password="synthetic-device-passphrase-only")=>({confirmation:"synthetic-lab-only",mode,password});
test("F5.3.3: encrypted service preserves financial results, historical FX and pending edits across lock and reopen",async t=>{
 const x=await setup(t),idb=new IDBFactory(),a=await x.open({indexedDB:idb,encryptedCache:encryptedOptions("create")});
 await seed(a,JSON.stringify(fixture(),null,2));assert.equal((await a.view(asOf)).financial.operatingBalance.evidenceCRC,100000);
 await add(a,{...movement("synthetic-encrypted-usd",10),currency:"USD",fxBuy:480,fxSell:500,fxDate:asOf});
 const v=await a.view(asOf,{},"movements");assert.equal(v.financial.operatingBalance.evidenceCRC,95000);assert(v.pending);
 a.lock();
 await assert.rejects(x.open({indexedDB:idb,encryptedCache:encryptedOptions("unlock","wrong-synthetic-passphrase")}),/authentication/);
 const b=await x.open({indexedDB:idb,encryptedCache:encryptedOptions("unlock")});
 const recovered=await b.view(asOf,{},"movements");assert.deepEqual(recovered,v);
 // Legacy rehearsal is a separate empty store, not a fallback on unlock failure.
 const plain=await x.open({indexedDB:idb});assert((await plain.view(asOf)).empty);
 assert.equal((await b.synchronize()).status,"synced");assert.equal(count(x.d),1);assert.equal(count(x.g),0);
 assert.equal((await b.view(asOf)).financial.operatingBalance.evidenceCRC,95000);
});
test("F5.3.3: encrypted service keeps queued edits and retries lost receipt without duplicate revision",async t=>{
 const x=await setup(t),idb=new IDBFactory(),a=await x.open({indexedDB:idb,encryptedCache:encryptedOptions("create")});
 await seed(a);assert.equal((await a.synchronize()).status,"synced");
 await add(a,movement("synthetic-enc-first",1000));
 x.hook(async()=>{await add(a,movement("synthetic-enc-next",2000))});x.drop();
 assert.equal((await a.synchronize()).status,"connection");assert.equal(count(x.d),2);
 const before=await a.view(asOf);assert(before.pending&&before.queued);assert.equal(before.financial.operatingBalance.evidenceCRC,97000);
 a.lock();const b=await x.open({indexedDB:idb,encryptedCache:encryptedOptions("unlock")});
 assert.deepEqual(await b.view(asOf),before);
 assert.equal((await b.synchronize()).status,"pending");assert.equal(count(x.d),2);
 assert.equal((await b.synchronize()).status,"synced");assert.equal(count(x.d),3);
 const after=await b.view(asOf);assert(!after.pending&&!after.queued);assert.equal(after.financial.operatingBalance.evidenceCRC,97000);
});
test("F5.3.3: encrypted service remains online-authorized and fails closed on invalid configuration",async t=>{
 const x=await setup(t),idb=new IDBFactory();
 await assert.rejects(x.open({indexedDB:idb,encryptedCache:{mode:"create",password:"synthetic-long-passphrase"}}),/Explicit encrypted Lab/);
 await assert.rejects(x.open({indexedDB:idb,encryptedCache:encryptedOptions("unlock")}),/missing/);
 const a=await x.open({indexedDB:idb,encryptedCache:encryptedOptions("create")});await seed(a);
 x.actor("glory");await assert.rejects(a.view(asOf),/authorization/);await assert.rejects(a.synchronize(),/authorization/);
 x.actor(null);await assert.rejects(x.open({indexedDB:idb,encryptedCache:encryptedOptions("unlock")}),/authorization/);
 x.actor("daniel");assert.equal((await a.view(asOf)).financial.operatingBalance.evidenceCRC,100000);
});

test("F5.3.4a: authorized application exposes conflict review without changing financial state",async t=>{
 const x=await setup(t),a=await x.open({indexedDB:new IDBFactory(),encryptedCache:encryptedOptions("create")});
 await seed(x.a);await x.a.synchronize();await a.synchronize();
 await add(x.a,movement("synthetic-remote-conflict",1000));await x.a.synchronize();
 await add(a,movement("synthetic-local-conflict",2000));assert.equal((await a.synchronize()).status,"conflict");
 const before=await a.view(asOf),report=await a.reviewSyncConflict();
 assert.equal(report.status,"review_required");assert.equal(report.readOnly,true);assert.equal(report.mergeAllowed,false);
 assert.deepEqual(report.movements.map(m=>[m.id,m.status]),[["synthetic-local-conflict","local_only"],["synthetic-remote-conflict","remote_only"]]);
 assert.deepEqual(await a.view(asOf),before);assert.equal(count(x.d),2);
 x.actor("glory");await assert.rejects(a.reviewSyncConflict(),/authorization/);
});

test("F5.3.4b: independent cash appends preview combined CRC and historical USD without writes",async t=>{
 const x=await setup(t),a=await x.open({indexedDB:new IDBFactory(),encryptedCache:encryptedOptions("create")});
 await seed(x.a);await x.a.synchronize();await a.synchronize();
 await add(x.a,movement("synthetic-remote-append",1000));await x.a.synchronize();
 await add(a,{...movement("synthetic-local-append",10),currency:"USD",fxBuy:480,fxSell:500,fxDate:asOf});
 assert.equal((await a.synchronize()).status,"conflict");
 const before=await a.view(asOf),server=await x.a.view(asOf),p=await a.previewSyncReconciliation({asOf});
 assert.equal(p.status,"preview_ready");assert.equal(p.baseCRC,100000);assert.equal(p.localCRC,95000);assert.equal(p.remoteCRC,99000);assert.equal(p.proposedCRC,94000);
 assert.deepEqual(p.localIds,["synthetic-local-append"]);assert.deepEqual(p.remoteIds,["synthetic-remote-append"]);
 assert.match(p.proposedDigest,/^[a-f0-9]{64}$/);assert.equal(p.receiptUnresolved,true);assert.equal(p.applyAllowed,false);assert.equal(p.raw,undefined);
 assert.deepEqual(await a.previewSyncReconciliation({asOf}),p);assert.deepEqual(await a.view(asOf),before);assert.deepEqual(await x.a.view(asOf),server);assert.equal(count(x.d),2);
 x.actor("glory");await assert.rejects(a.previewSyncReconciliation({asOf}),/authorization/);
});
test("F5.3.4b: conflicting edits to existing history are not merged",async t=>{
 const x=await setup(t);await seed(x.a);await x.a.synchronize();
 await add(x.a,movement("synthetic-existing-append",1000));await x.a.synchronize();
 const a=await x.open({indexedDB:new IDBFactory()});await a.synchronize();
 await x.a.changeCashMovement({id:"synthetic-existing-append",patch:{amount:3000},expectedGeneration:(await x.a.view(asOf)).generation,asOf});await x.a.synchronize();
 await add(a,movement("synthetic-another-append",2000));const before=await a.view(asOf);
 const p=await a.previewSyncReconciliation({asOf});assert.equal(p.status,"manual_review");assert.equal(p.applyAllowed,false);assert.equal(p.proposedDigest,null);assert.deepEqual(await a.view(asOf),before);
});
test("F5.3.4b: independently added matching ID is not treated as a verified receipt",async t=>{
 const x=await setup(t);await seed(x.a);await x.a.synchronize();
 const a=await x.open({indexedDB:new IDBFactory()});await a.synchronize();
 await add(x.a,movement("synthetic-matching-append",1000));await x.a.synchronize();
 await add(a,movement("synthetic-matching-append",1000));
 const before=await a.view(asOf),p=await a.previewSyncReconciliation({asOf});
 assert.equal(p.status,"manual_review");assert.equal(p.reason,"duplicate_operation");assert.equal(p.applyAllowed,false);assert.deepEqual(await a.view(asOf),before);assert.equal(count(x.d),2);
});
test("F5.3.4b: no common confirmed base does not offer a reconciliation",async t=>{
 const x=await setup(t);await seed(x.a);
 const p=await x.a.previewSyncReconciliation({asOf});assert.equal(p.status,"manual_review");assert.equal(p.reason,"common_base_required");assert.equal(p.applyAllowed,false);assert.equal(count(x.d),0);
});

const applyPreview=(a,p,extra={})=>a.applySyncReconciliation({asOf:p.asOf,expectedGeneration:p.generation,remoteRevision:p.remoteRevision,remoteDigest:p.remoteDigest,proposedDigest:p.proposedDigest,confirmation:"apply-synthetic-reconciliation",...extra});
async function independentDraft(t){
 const x=await setup(t),indexedDB=new IDBFactory(),a=await x.open({indexedDB,encryptedCache:encryptedOptions("create")});
 await seed(x.a);await x.a.synchronize();await a.synchronize();
 await add(x.a,movement("synthetic-apply-remote",1000));await x.a.synchronize();
 await add(a,{...movement("synthetic-apply-local",10),currency:"USD",fxBuy:480,fxSell:500,fxDate:asOf});
 return {x,a,indexedDB,p:await a.previewSyncReconciliation({asOf})};
}
test("F5.3.4c: explicit application stages combined ledger, retains exact encrypted archive and syncs only afterward",async t=>{
 const {x,a,indexedDB,p}=await independentDraft(t);assert.equal(p.applyAllowed,true);assert.equal(p.proposedCRC,94000);
 const {openLocalLedger}=await import("../src/foundation/local/ledger-cache.mjs");
 const opts={profile:"daniel",scope:"lab",indexedDB,encrypted:encryptedOptions("unlock")};
 let cache=await openLocalLedger(opts);t.after(()=>cache.close());const before=await cache.load();cache.close();
 const result=await applyPreview(a,p);assert.equal(result.status,"staged");assert.equal(result.archived,true);assert.equal(result.uploaded,false);assert.equal(count(x.d),2);
 assert.equal((await a.view(asOf)).financial.operatingBalance.evidenceCRC,94000);
 a.lock();cache=await openLocalLedger(opts);
 const s=await cache.load();assert.equal(s.revision,2);assert.equal(s.pending.parent,2);assert.equal(s.pending.inFlight,false);
 assert.notEqual(s.pending.id,before.pending.id);assert.equal(s.pending.digest,p.proposedDigest);
 assert.deepEqual(s.reconciliationArchive,{format:1,generation:before.generation,revision:before.revision,confirmed:before.confirmed,digest:before.digest,pending:before.pending});
 const merged=JSON.parse(s.pending.raw);assert.deepEqual(merged.movements.map(m=>[m.id,m.seq]),[["synthetic-apply-remote",1],["synthetic-apply-local",2]]);assert.equal(merged.movements[1].fxSell,500);
 cache.close();
 const b=await x.open({indexedDB,encryptedCache:encryptedOptions("unlock")});
 assert.equal((await b.synchronize()).status,"synced");assert.equal(count(x.d),3);
 cache=await openLocalLedger(opts);const done=await cache.load();assert.equal(done.pending,null);assert.deepEqual(done.reconciliationArchive,s.reconciliationArchive);
 cache.close();assert.equal((await b.view(asOf)).financial.operatingBalance.evidenceCRC,94000);
});
test("F5.3.4c: wrong confirmation, tampered digest, and stale local generation cannot apply",async t=>{
 const {x,a,p}=await independentDraft(t);const before=await a.view(asOf);
 await assert.rejects(applyPreview(a,p,{confirmation:"wrong"}),/Explicit/);
 await assert.rejects(applyPreview(a,p,{proposedDigest:"0".repeat(64)}),/proposal changed/);
 assert.deepEqual(await a.view(asOf),before);
 await add(a,movement("synthetic-stale-local",500));const later=await a.view(asOf);
 await assert.rejects(applyPreview(a,p),/local state changed/);assert.deepEqual(await a.view(asOf),later);assert.equal(count(x.d),2);
});
test("F5.3.4c: remote advancement invalidates review without touching local draft",async t=>{
 const {x,a,p}=await independentDraft(t);const before=await a.view(asOf);
 await add(x.a,movement("synthetic-remote-advance",1000));await x.a.synchronize();
 await assert.rejects(applyPreview(a,p),/Remote ledger changed/);
 assert.deepEqual(await a.view(asOf),before);assert.equal(count(x.d),3);
});
test("F5.3.4c: claimed pending receipt and plain storage cannot be superseded",async t=>{
 const {x,a,p}=await independentDraft(t);assert.equal((await a.synchronize()).status,"conflict");
 const claimed=await a.previewSyncReconciliation({asOf});assert.equal(claimed.receiptUnresolved,true);assert.equal(claimed.applyAllowed,false);
 const before=await a.view(asOf);await assert.rejects(applyPreview(a,claimed),/receipt unresolved/);assert.deepEqual(await a.view(asOf),before);
 await assert.rejects(applyPreview(x.a,p),/Explicit encrypted/);assert.equal(count(x.d),2);
});
test("F5.3.4c: occupied archive blocks another reconciliation without removing either draft",async t=>{
 const {x,a,p}=await independentDraft(t);await applyPreview(a,p);await a.synchronize();await x.a.synchronize();
 await add(x.a,movement("synthetic-archive-remote",1000));await x.a.synchronize();
 await add(a,movement("synthetic-archive-local",1000));const before=await a.view(asOf),review=await a.previewSyncReconciliation({asOf});
 assert.equal(review.status,"preview_ready");assert.equal(review.applyAllowed,false);
 await assert.rejects(applyPreview(a,review),/archive occupied/);assert.deepEqual(await a.view(asOf),before);assert.equal(count(x.d),4);
});

test("F5.3.4d: lost receipt recovered by read-only lookup even after server advances",async t=>{
 const x=await setup(t),idb=new IDBFactory(),a=await x.open({indexedDB:idb,encryptedCache:encryptedOptions("create")});
 await seed(a);x.drop();assert.equal((await a.synchronize()).status,"connection");assert.equal(count(x.d),1);
 await x.a.synchronize();await add(x.a,movement("synthetic-receipt-remote",1000));await x.a.synchronize();
 a.lock();const b=await x.open({indexedDB:idb,encryptedCache:encryptedOptions("unlock")});
 assert.deepEqual(await b.recoverSyncReceipt(),{status:"accepted",revision:1,pending:false});assert.equal(count(x.d),2);
 assert.equal((await b.synchronize()).status,"synced");assert.equal((await b.view(asOf)).financial.operatingBalance.evidenceCRC,99000);
});
test("F5.3.4d: superseded operation can reconcile after authoritative receipt lookup",async t=>{
 const {x,a,p}=await independentDraft(t);assert(p.applyAllowed);
 assert.equal((await a.synchronize()).status,"conflict");assert.equal((await a.previewSyncReconciliation({asOf})).applyAllowed,false);
 const before=await a.view(asOf);assert.deepEqual(await a.recoverSyncReceipt(),{status:"superseded",pending:true,reviewRequired:true});
 const v=await a.view(asOf);assert.equal(v.financial.operatingBalance.evidenceCRC,before.financial.operatingBalance.evidenceCRC);
 const review=await a.previewSyncReconciliation({asOf});assert(review.applyAllowed);assert.equal(count(x.d),2);
 await applyPreview(a,review);assert.equal((await a.synchronize()).status,"synced");assert.equal(count(x.d),3);assert.equal((await a.view(asOf)).financial.operatingBalance.evidenceCRC,94000);
});
test("F5.3.4d: unresolved operation and offline or unauthorized lookup retain draft",async t=>{
 const x=await setup(t),a=await x.open({indexedDB:new IDBFactory(),encryptedCache:encryptedOptions("create")});await seed(a);
 x.offline(true);assert.equal((await a.synchronize()).status,"connection");const before=await a.view(asOf);
 assert.equal((await a.recoverSyncReceipt()).status,"connection");x.offline(false);
 assert.equal((await a.recoverSyncReceipt()).status,"unresolved");assert.deepEqual(await a.view(asOf),before);assert.equal(count(x.d),0);
 x.actor("glory");await assert.rejects(a.recoverSyncReceipt(),/authorization/);x.actor("daniel");assert.deepEqual(await a.view(asOf),before);
});
test("F5.3.4d: accepted receipt promotes queued draft, superseded receipt with queue preserves both",async t=>{
 const x=await setup(t),a=await x.open({indexedDB:new IDBFactory(),encryptedCache:encryptedOptions("create")});
 await seed(a);await a.synchronize();await add(a,movement("synthetic-receipt-first",1000));
 x.hook(async()=>{await add(a,movement("synthetic-receipt-queued",2000))});x.drop();assert.equal((await a.synchronize()).status,"connection");
 assert.deepEqual(await a.recoverSyncReceipt(),{status:"accepted",revision:2,pending:true});
 assert.equal((await a.view(asOf)).financial.operatingBalance.evidenceCRC,97000);await a.synchronize();
 const b=await x.open({indexedDB:new IDBFactory(),encryptedCache:encryptedOptions("create")});await b.synchronize();
 await add(a,movement("synthetic-receipt-winner",3000));await a.synchronize();
 await add(b,movement("synthetic-receipt-loser",4000));assert.equal((await b.synchronize()).status,"conflict");
 await add(b,movement("synthetic-receipt-later",5000));const before=await b.view(asOf);
 assert(before.queued);assert.equal((await b.recoverSyncReceipt()).status,"queued_review_required");assert.deepEqual(await b.view(asOf),before);assert.equal(count(x.d),4);
});

test("F5.3.6: full device recovery file survives loss of browser cache, includes confirmed, claimed and queued bytes",async t=>{
 const x=await setup(t),indexedDB=new IDBFactory(),a=await x.open({indexedDB,encryptedCache:encryptedOptions("create")});
 await seed(a);await a.synchronize();await add(a,movement("synthetic-bundle-first",1000));
 x.hook(async()=>{await add(a,movement("synthetic-bundle-queued",2000))});x.drop();
 assert.equal((await a.synchronize()).status,"connection");
 const {openLocalLedger,inspectLabRecoveryBundle}=await import("../src/foundation/local/ledger-cache.mjs");
 const cache=await openLocalLedger({profile:"daniel",scope:"lab",indexedDB,encrypted:encryptedOptions("unlock")});t.after(()=>cache.close());
 const before=await cache.load(),password="synthetic separate recovery phrase",args={password,expectedGeneration:before.generation,confirmation:"export-synthetic-device-recovery"};
 const p=await a.prepareDeviceRecovery(args);assert.equal(p.verified,false);assert(!p.text.includes("synthetic-bundle-first"));
 const fs=await import("node:fs/promises"),os=await import("node:os"),path=await import("node:path");
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),"olo-synthetic-recovery-"));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const location=path.join(dir,p.id),handle=await fs.open(location,"wx",0o600);try{await handle.writeFile(p.text,"utf8");await handle.sync()}finally{await handle.close()}
 await assert.rejects(fs.open(location,"wx"),/EEXIST/);
 const file=new File([await fs.readFile(location)],p.id);
 const receipt=await a.verifyDeviceRecovery({file,password,expectedId:p.id,expectedGeneration:before.generation});
 assert.equal(receipt.verified,true);assert(receipt.pending&&receipt.queued);assert.equal(receipt.independent,false);
 a.lock();cache.close();
 const recovered=await inspectLabRecoveryBundle({file,password,profile:"daniel",expectedId:p.id});
 assert.deepEqual(recovered.state,before);assert.equal(recovered.receipt.restoreAllowed,false);
 await assert.rejects(inspectLabRecoveryBundle({file,password:"incorrect recovery password",profile:"daniel",expectedId:p.id}),/authentication/);
 await assert.rejects(inspectLabRecoveryBundle({file,password,profile:"glory",expectedId:p.id}),/digest mismatch/);
 const altered=new File([p.text+" "],p.id);
 await assert.rejects(inspectLabRecoveryBundle({file:altered,password,profile:"daniel",expectedId:p.id}),/digest mismatch/);
});
test("F5.3.6: reconciliation archive is included, stale generation and plaintext export are denied",async t=>{
 const {x,a,indexedDB,p}=await independentDraft(t);await applyPreview(a,p);
 const {openLocalLedger,inspectLabRecoveryBundle}=await import("../src/foundation/local/ledger-cache.mjs");
 const cache=await openLocalLedger({profile:"daniel",scope:"lab",indexedDB,encrypted:encryptedOptions("unlock")});t.after(()=>cache.close());
 const state=await cache.load(),password="synthetic archive recovery phrase",args={password,expectedGeneration:state.generation,confirmation:"export-synthetic-device-recovery"};
 await assert.rejects(x.a.prepareDeviceRecovery(args),/Explicit/);
 const bundle=await a.prepareDeviceRecovery(args),file=new File([bundle.text],bundle.id);
 const recovered=await inspectLabRecoveryBundle({file,password,profile:"daniel",expectedId:bundle.id});
 assert.deepEqual(recovered.state,state);assert(recovered.receipt.archive);
 await a.synchronize();await assert.rejects(a.verifyDeviceRecovery({file,password,expectedId:bundle.id,expectedGeneration:state.generation}),/changed/);
 assert.equal((await a.view(asOf)).financial.operatingBalance.evidenceCRC,94000);
});

test("F5.3.6/F5.4: restore exact device archive into isolated encrypted read-only rehearsal and audit balances",async t=>{
 const {x,a,indexedDB,p}=await independentDraft(t);await applyPreview(a,p);
 const {openLocalLedger}=await import("../src/foundation/local/ledger-cache.mjs"),{openEncryptedLabStore}=await import("../src/foundation/local/encrypted-ledger-store.mjs");
 const cache=await openLocalLedger({profile:"daniel",scope:"lab",indexedDB,encrypted:encryptedOptions("unlock")});t.after(()=>cache.close());
 const before=await cache.load(),password="synthetic source bundle phrase",rehearsalPassword="synthetic isolated target phrase";
 const bundle=await a.prepareDeviceRecovery({password,expectedGeneration:before.generation,confirmation:"export-synthetic-device-recovery"});
 const file=new File([bundle.text],bundle.id),args={file,password,expectedId:bundle.id,rehearsalPassword,confirmation:"restore-synthetic-rehearsal-only",asOf};
 await assert.rejects(a.rehearseDeviceRecovery({...args,rehearsalPassword:password}),/Separate/);
 const report=await a.rehearseDeviceRecovery(args);
 assert.equal(report.status,"rehearsal_verified");assert.equal(report.receipt.exactState,true);assert.equal(report.receipt.restoreAllowed,false);assert.equal(report.receipt.uploadAllowed,false);
 assert.deepEqual(report.review.snapshots.map(r=>[r.kind,r.balanceCRC]),[["confirmed",99000],["pending",94000],["archiveConfirmed",100000],["archivePending",95000]]);
 assert.equal(report.review.liveMigrationAllowed,false);
 const rehearsal=await openEncryptedLabStore({profile:"daniel",scope:"lab",password:rehearsalPassword,indexedDB,rehearsalId:bundle.sha256,mode:"unlock"});t.after(()=>rehearsal.close());
 assert.deepEqual(await rehearsal.load(),before);
 await assert.rejects(rehearsal.compareAndSwap({expectedGeneration:before.generation,state:{...before,generation:before.generation+1}}),/read-only/);
 await assert.rejects(a.rehearseDeviceRecovery(args),/already exists/);
 assert.deepEqual(await cache.load(),before);assert.equal(count(x.d),2);
 x.actor("glory");await assert.rejects(a.rehearseDeviceRecovery(args),/authorization/);
});
test("F5.3.6/F5.4: queued draft retains exact bytes and historical CRC in isolated recovery",async t=>{
 const x=await setup(t),indexedDB=new IDBFactory(),a=await x.open({indexedDB,encryptedCache:encryptedOptions("create")});
 await seed(a);await a.synchronize();await add(a,movement("synthetic-restore-pending",1000));x.hook(async()=>{await add(a,movement("synthetic-restore-queued",2000))});x.drop();await a.synchronize();
 const before=await a.view(asOf),password="synthetic queued bundle phrase";
 const p=await a.prepareDeviceRecovery({password,expectedGeneration:before.generation,confirmation:"export-synthetic-device-recovery"});
 const args={file:new File([p.text],p.id),password,expectedId:p.id,rehearsalPassword:"synthetic queued rehearsal phrase",confirmation:"restore-synthetic-rehearsal-only",asOf};
 const r=await a.rehearseDeviceRecovery(args);
 assert(r.receipt.pending&&r.receipt.queued);assert.deepEqual(r.review.snapshots.map(v=>[v.kind,v.balanceCRC]),[["confirmed",100000],["pending",99000],["queued",97000]]);
 assert.deepEqual(await a.view(asOf),before);assert.equal(count(x.d),2);
});

test("Foundation Lab: historical monthly balance and budget pace use recorded FX and preserve generations",async t=>{
 const x=await setup(t),data=fixture();
 data.movements.push({id:"synthetic-november-expense",date:"2026-11-30",period:"p",categoryId:"food",type:"Gasto",amount:10,currency:"USD",fxDate:"2026-11-30",fxBuy:480,fxSell:500,seq:1});
 data.movementSeq=1;
 await seed(x.a,JSON.stringify(data));await add(x.a,movement("synthetic-december-expense",1000));
 const v=await x.a.view(asOf),d=v.dashboard;
 assert.deepEqual(d.liquidity,[{date:"2026-11-30",label:"2026-11",balanceCRC:95000},{date:asOf,label:"Hoy",balanceCRC:94000}]);
 assert.deepEqual(d.pace,{elapsedDays:3,daysInMonth:31,plannedCRC:20000,actualCRC:6000,consumedRatio:.3});
 assert.equal(v.generation,2);assert.equal(count(x.d),0);
});
test("Foundation Lab: historical uncertainty is a gap, not a projected or zero balance",async t=>{
 const x=await setup(t),data=fixture();
 data.movements.push({id:"synthetic-missing-historical-rate",date:"2026-11-30",period:"p",categoryId:"food",type:"Gasto",amount:10,currency:"USD",seq:1});
 data.movementSeq=1;
 await seed(x.a,JSON.stringify(data));const d=(await x.a.view(asOf)).dashboard;
 assert(d.liquidity.every(p=>p.balanceCRC===null));assert.equal(d.pace.consumedRatio,null);assert.equal(d.budgetRemaining,null);
});

test("Foundation Lab: available estimate uses financial horizon, per-category floor and no future income",async t=>{
 const x=await setup(t),data=fixture();
 data.settings.payDays={first:14,second:28};
 data.periods.push({key:"q2",date:"2026-12-14",budgetMonth:"2026-12",fortnight:2,quarter:"2026-T4",opening:null,categoryBudgets:{food:30000}});
 await seed(x.a,JSON.stringify(data));await add(x.a,movement("synthetic-over-budget",25000));
 const v=await x.a.view(asOf),a=v.dashboard.available;
 assert.equal(a.status,"estimated");assert.equal(a.horizon,"2026-12-27");assert.equal(a.balanceCRC,75000);
 assert.equal(a.pendingCRC,30000);assert.equal(a.availableCRC,45000);assert.equal(a.includesFutureIncome,false);
 assert.deepEqual(a.rows.map(r=>r.pendingCRC),[0,30000]);assert.equal(v.generation,2);assert.equal(count(x.d),0);
});
test("Foundation Lab: incomplete cycle withholds available estimate without changing balance",async t=>{
 const x=await setup(t);await seed(x.a);const d=await x.a.view(asOf);
 assert.equal(d.dashboard.available.availableCRC,null);assert.equal(d.dashboard.available.reason,"calendar_incomplete");
 assert.equal(d.financial.operatingBalance.evidenceCRC,100000);
});

test("Foundation Lab: dashboard period filters preserve present balance and isolate historical budget attribution",async t=>{
 const x=await setup(t),data=fixture();
 data.settings.payDays={first:14,second:28};
 data.periods.unshift({key:"nov2",date:"2026-11-14",budgetMonth:"2026-11",fortnight:2,quarter:"2026-T4",opening:100000,categoryBudgets:{food:10000}});
 data.periods[1].opening=null;
 data.periods.push({key:"dec2",date:"2026-12-14",budgetMonth:"2026-12",fortnight:2,quarter:"2026-T4",opening:null,categoryBudgets:{food:30000}});
 data.movements.push({id:"synthetic-november-food",date:"2026-11-20",period:"nov2",categoryId:"food",type:"Gasto",amount:10,currency:"USD",fxDate:"2026-11-20",fxBuy:480,fxSell:500,seq:1});data.movementSeq=1;
 await seed(x.a,JSON.stringify(data));await add(x.a,movement("synthetic-december-food",2000));
 const current=await x.a.view(asOf);
 const nov=await x.a.view(asOf,{},"dashboard",{},{level:"month",value:"2026-11"});
 const q=await x.a.view(asOf,{},"dashboard",{},{level:"quarter",value:"2026-T4"});
 const p=await x.a.view(asOf,{},"dashboard",{},{level:"period",value:"p"});
 assert.deepEqual(nov.dashboard.categoryStatus,[{name:"Food",plan:10000,actual:5000,remaining:5000,status:"within"}]);
 assert.deepEqual(q.dashboard.categoryStatus,[{name:"Food",plan:60000,actual:7000,remaining:53000,status:"within"}]);
 assert.deepEqual(p.dashboard.categoryStatus,[{name:"Food",plan:20000,actual:2000,remaining:18000,status:"within"}]);
 assert.equal(nov.dashboard.flow.outflow,5000);assert.equal(q.dashboard.flow.outflow,7000);assert.equal(p.dashboard.flow.outflow,2000);
 for(const v of [nov,q,p]){
  assert.equal(v.financial.operatingBalance.evidenceCRC,93000);assert.deepEqual(v.dashboard.available,current.dashboard.available);assert.deepEqual(v.dashboard.liquidity,current.dashboard.liquidity);assert.deepEqual(v.dashboard.pace,current.dashboard.pace);assert.equal(v.generation,current.generation);
 }
 await assert.rejects(x.a.view(asOf,{},"dashboard",{},{level:"month",value:"2030-01"}),/Unknown dashboard/);
 assert.equal((await x.a.view(asOf)).dashboard.selection.value,"2026-12");assert.equal(count(x.d),0);
});

test("Foundation Lab: budget interval aggregation preserves original currencies, historical spending and edit scope",async t=>{
 const x=await setup(t),data=fixture();
 data.settings.payDays={first:14,second:28};
 data.periods.unshift({key:"nov2",date:"2026-11-14",budgetMonth:"2026-11",fortnight:2,quarter:"2026-T4",opening:100000,categoryBudgets:{food:10000}});
 data.periods[1].opening=null;
 data.periods.push({key:"dec2",date:"2026-12-14",budgetMonth:"2026-12",fortnight:2,quarter:"2026-T4",opening:null,categoryBudgets:{food:30},categoryBudgetCurrencies:{food:"USD"}});
 await seed(x.a,JSON.stringify(data));await add(x.a,movement("synthetic-budget-scope",2000));
 const current=await x.a.view(asOf,{},"plan");
 const quarter=await x.a.view(asOf,{},"plan",{},{},{level:"quarter",value:"2026-T4"});
 const november=await x.a.view(asOf,{},"plan",{},{},{level:"month",value:"2026-11"});
 const second=await x.a.view(asOf,{},"plan",{},{},{level:"period",value:"dec2"});
 assert.equal(current.budgetForm.summary[0].planCRC,35300);assert.equal(current.budgetForm.summary[0].actualCRC,2000);assert.equal(current.budgetForm.summary[0].remainingCRC,33300);
 assert.equal(quarter.budgetForm.summary[0].planCRC,45300);
 assert.deepEqual(november.budgetForm.selectedPeriods.map(p=>p.key),["nov2"]);assert.equal(november.budgetForm.summary[0].periods[0].editable,false);
 assert.deepEqual(second.budgetForm.summary[0].periods,[{period:"dec2",amount:30,currency:"USD",editable:true}]);
 assert.equal(second.budgetForm.summary[0].planCRC,15300);
 assert.equal(quarter.generation,current.generation);assert.deepEqual(quarter.budgetForm.rows,current.budgetForm.rows);
 assert.equal((await x.a.view(asOf,{},"plan")).budgetForm.selection.value,"2026-12");assert.equal(count(x.d),0);
});

test("Foundation Lab: split editing preserves historic exchange rate, exact allocation and audit history",async t=>{
 const x=await setup(t),data=fixture();data.categories.push({id:"transport",name:"Transport",type:"Gasto"});await seed(x.a,JSON.stringify(data));
 const m={...movement("synthetic-edit-split-01",20),currency:"USD",fxDate:asOf,fxBuy:480,fxSell:500,splits:[{categoryId:"food",amount:12},{categoryId:"transport",amount:8}]};
 await add(x.a,m);let v=await x.a.view(asOf,{},"movements");
 assert.equal(v.cashForm.editable.length,1);assert.deepEqual(v.cashForm.editable[0].splits,m.splits);
 const g=v.generation;
 await assert.rejects(x.a.changeCashMovement({id:m.id,patch:{amount:25},expectedGeneration:g,asOf}),/equal total/);
 assert.equal((await x.a.view(asOf)).generation,g);
 await x.a.changeCashMovement({id:m.id,patch:{amount:25,categoryId:"transport",splits:[{categoryId:"transport",amount:15},{categoryId:"food",amount:10}],description:"Edited split",account:"Synthetic account",paymentMethod:"Card"},expectedGeneration:g,asOf});
 v=await x.a.view(asOf,{},"movements");
 assert.equal(v.financial.operatingBalance.evidenceCRC,87500);
 assert.deepEqual(Object.fromEntries(v.financial.budget.actualCRC.map(r=>[r.categoryId,r.amountCRC])),{transport:7500,food:5000});
 assert.equal(v.cashForm.editable[0].fxSell,500);assert.equal(v.cashForm.editable[0].account,"Synthetic account");assert.equal(v.cashForm.editable[0].description,"Edited split");
 await x.a.changeCashMovement({id:m.id,patch:{splits:[],categoryId:"food"},expectedGeneration:v.generation,asOf});
 v=await x.a.view(asOf,{},"movements");assert.equal(v.financial.operatingBalance.evidenceCRC,87500);assert.equal(v.financial.budget.actualCRC[0].amountCRC,12500);
 await x.a.changeCashMovement({id:m.id,remove:true,confirmation:"delete-ordinary-lab-movement",expectedGeneration:v.generation,asOf});
 v=await x.a.view(asOf);assert.equal(v.financial.operatingBalance.evidenceCRC,100000);
 const password="synthetic split audit phrase",p=await x.a.prepareBackup({password,expectedGeneration:v.generation}),b=await backup.verifyFile({file:new File([p.text],p.id),password,profile:"daniel",scope:"lab",expectedId:p.id});
 const l=JSON.parse(b.raw);assert.deepEqual(l.foundationCashAudit[0].before.splits,m.splits);assert.equal(l.foundationCashAudit.length,3);assert.equal(l.movementSeq,1);
});

test("Foundation Lab: debt terms are separate from cash and explicit payment breakdown is exact",async t=>{
 const x=await setup(t),data=fixture();data.categories.push({id:"debt",name:"Debt",type:"Pago deuda"});await seed(x.a,JSON.stringify(data));
 const cmd=async command=>x.a.specializedCommand({command,asOf,expectedGeneration:(await x.a.view(asOf)).generation});
 const id="synthetic-terms-card";
 await cmd({kind:"createDebt",id,name:"Synthetic card terms",type:"Tarjeta",currency:"CRC",amount:50000,minimum:5000,limit:100000,annualRate:28.5,dueDay:15});
 const before=await x.a.view(asOf,{},"debts");assert.equal(before.financial.operatingBalance.evidenceCRC,100000);
 assert.deepEqual(before.specializedForm.debts[0].terms,{minimum:5000,limit:100000,annualRate:28.5,dueDay:15});
 await assert.rejects(cmd({kind:"updateDebtTerms",id:"synthetic-invalid-terms",debtId:id,installment:2000}),/only applies/);
 await assert.rejects(cmd({kind:"updateDebtTerms",id:"synthetic-invalid-day",debtId:id,dueDay:32}),/Invalid due day/);
 await cmd({kind:"updateDebtTerms",id:"synthetic-update-terms",debtId:id,minimum:4500,dueDay:20});
 const changed=await x.a.view(asOf,{},"debts");assert.equal(changed.financial.operatingBalance.evidenceCRC,100000);assert.equal(changed.specializedForm.debts[0].remaining,50000);
 const payment={kind:"debtPayment",id:"synthetic-explicit-pay",debtId:id,amount:10000,principal:8000,interest:1800,fees:200,categoryId:"debt",period:"p"};
 await assert.rejects(cmd({...payment,fees:300}),/must equal payment/);
 await cmd(payment);
 await cmd({kind:"debtPayment",id:"synthetic-unclassified-pay",debtId:id,amount:2000,principal:1500,categoryId:"debt",period:"p"});
 const v=await x.a.view(asOf,{},"debts");assert.equal(v.specializedForm.debts[0].remaining,40500);assert.equal(v.financial.operatingBalance.evidenceCRC,88000);
 assert.deepEqual(v.specializedForm.debts[0].payments,{paid:12000,principal:9500,interest:1800,fees:200,unclassified:500});
 const password="synthetic debt terms audit",p=await x.a.prepareBackup({password,expectedGeneration:v.generation}),b=await backup.verifyFile({file:new File([p.text],p.id),password,profile:"daniel",scope:"lab",expectedId:p.id});
 const l=JSON.parse(b.raw);assert.equal(l.foundationSpecializedAudit[1].record.before.minimum,5000);assert.equal(l.foundationSpecializedAudit[1].record.after.minimum,4500);
 assert.equal(l.movements[0].interestAmount,1800);assert.equal(l.movements[0].feeAmount,200);assert.equal(l.movements.length,2);
 assert.equal(count(x.d),0);
});

test("Foundation Lab: statement checkpoint preserves previous payments, cash, budget and same-day subsequent principal",async t=>{
 const x=await setup(t),data=fixture();data.categories.push({id:"debt",name:"Debt",type:"Pago deuda"});await seed(x.a,JSON.stringify(data));
 const cmd=async command=>x.a.specializedCommand({command,asOf,expectedGeneration:(await x.a.view(asOf)).generation});
 const id="synthetic-statement-card";
 await cmd({kind:"createDebt",id,name:"Statement card",type:"Tarjeta",amount:50000});
 await cmd({kind:"debtPayment",id:"synthetic-before-statement",debtId:id,amount:10000,principal:8000,period:"p",categoryId:"debt"});
 const before=await x.a.view(asOf,{},"debts");
 const statement={kind:"recordDebtStatement",id:"synthetic-statement-record",debtId:id,amount:45000,reference:"Synthetic statement"};
 await assert.rejects(cmd(statement),/Explicit statement/);
 await cmd({...statement,confirmation:"confirm-synthetic-statement-balance"});
 const after=await x.a.view(asOf,{},"debts");assert.equal(after.specializedForm.debts[0].remaining,45000);assert.equal(after.specializedForm.debts[0].statement.before,42000);assert.equal(after.specializedForm.debts[0].statement.afterSeq,1);
 assert.deepEqual(after.financial.budget,before.financial.budget);assert.equal(after.financial.operatingBalance.evidenceCRC,90000);
 await assert.rejects(cmd({...statement,id:"synthetic-statement-repeat",confirmation:"confirm-synthetic-statement-balance"}),/one statement per date/);
 await cmd({kind:"debtPayment",id:"synthetic-after-statement",debtId:id,amount:5000,principal:4000,period:"p",categoryId:"debt"});
 const v=await x.a.view(asOf,{},"debts");assert.equal(v.specializedForm.debts[0].remaining,41000);assert.equal(v.financial.operatingBalance.evidenceCRC,85000);
 const result=await x.a.simulateDebt({debtId:id,payment:10000,annualRate:0,asOf});
 assert.equal(result.months,5);assert.equal(result.totalPaid,41000);assert.equal(result.rows.at(-1).payment,1000);assert.equal(result.persisted,false);
 const low=await x.a.simulateDebt({debtId:id,payment:100,annualRate:24,asOf});assert.equal(low.status,"payment_insufficient");
 assert.equal((await x.a.view(asOf)).generation,v.generation);assert.equal(count(x.d),0);
});
test("Foundation Lab: fixed monthly simulation calculates rounded interest and final partial payment",async t=>{
 const x=await setup(t);await seed(x.a);const id="synthetic-interest-loan";
 await x.a.specializedCommand({command:{kind:"createDebt",id,name:"Synthetic loan",type:"Préstamo",amount:1000,installment:510,annualRate:12},expectedGeneration:1,asOf});
 const r=await x.a.simulateDebt({debtId:id,payment:510,annualRate:12,asOf});
 assert.equal(r.status,"estimated");assert.equal(r.months,2);assert.equal(r.totalInterest,15);assert.equal(r.totalPaid,1015);
 assert.deepEqual(r.rows,[{month:1,payment:510,interest:10,principal:500,remaining:500},{month:2,payment:505,interest:5,principal:500,remaining:0}]);
 assert.equal((await x.a.view(asOf)).generation,2);assert.equal(count(x.d),0);
});

test("Foundation Lab: collection due dates and safe metadata edits preserve original cash and payment links",async t=>{
 const x=await setup(t);await seed(x.a);
 const cmd=async command=>x.a.specializedCommand({command,asOf,expectedGeneration:(await x.a.view(asOf)).generation});
 const id="synthetic-charge-due-01";
 await cmd({kind:"createCharge",id,person:"Synthetic person",description:"Travel",amount:10000,currency:"CRC",dueDate:"2026-12-05"});
 let v=await x.a.view(asOf,{},"shared");assert.equal(v.specializedForm.charges[0].remaining,10000);assert.equal(v.specializedForm.charges[0].dueDate,"2026-12-05");
 await cmd({kind:"updateCharge",id:"synthetic-charge-edit-01",chargeId:id,description:"Hotel",dueDate:"2026-12-06"});
 v=await x.a.view(asOf,{},"shared");assert.equal(v.specializedForm.charges[0].description,"Hotel");assert.equal(v.financial.operatingBalance.evidenceCRC,100000);
 await cmd({kind:"collect",id:"synthetic-charge-payment",chargeId:id,amount:3000,period:"p",kindOfCash:"reimbursement"});
 await assert.rejects(cmd({kind:"updateCharge",id:"synthetic-charge-invalid",chargeId:id,person:"Other person"}),/unpaid individual/);
 await cmd({kind:"updateCharge",id:"synthetic-charge-edit-02",chargeId:id,dueDate:"2026-12-07"});
 v=await x.a.view(asOf,{},"shared");assert.equal(v.specializedForm.charges[0].remaining,7000);assert.equal(v.specializedForm.charges[0].payments[0].amount,3000);assert.equal(v.financial.operatingBalance.evidenceCRC,103000);
 const dash=await x.a.view(asOf,{modules:{shared:true}});assert(dash.dashboard.collectionReminders.some(c=>c.id===id&&c.remaining===7000));
 await cmd({kind:"collect",id:"synthetic-charge-final",chargeId:id,amount:7000,period:"p",kindOfCash:"reimbursement"});
 assert.equal((await x.a.view(asOf,{modules:{shared:true}})).dashboard.collectionReminders.length,0);
 assert.equal((await x.a.view(asOf)).financial.operatingBalance.evidenceCRC,110000);assert.equal(count(x.d),0);
});

test("Foundation Lab: target and commitment edits and unlink preserve operating cash and recorded spending",async t=>{
 const x=await setup(t);await seed(x.a);
 const cmd=async command=>x.a.capitalCommand({command,asOf,expectedGeneration:(await x.a.view(asOf)).generation});
 const reserve="synthetic-target-reserve",project="synthetic-edit-project",plan="synthetic-edit-plan",link="synthetic-edit-link",m=movement("synthetic-linked-expense",2000);
 await cmd({kind:"createReserve",id:reserve,name:"Goal",type:"goal",target:20000,budgetCategoryId:"food"});
 await cmd({kind:"reserveTransfer",id:"synthetic-goal-funding",reserveId:reserve,type:"Aporte",amount:5000});
 await cmd({kind:"updateReserve",id:"synthetic-target-update",reserveId:reserve,name:"New goal",target:30000});
 const rv=await x.a.view(asOf,{},"capital");assert.equal(rv.capitalForm.reserves[0].balance,5000);assert.equal(rv.capitalForm.reserves[0].target,30000);assert.equal(rv.financial.operatingBalance.evidenceCRC,95000);
 await cmd({kind:"createProject",id:project,name:"Trip",budget:20000,currency:"CRC"});
 await cmd({kind:"createPlan",id:plan,projectId:project,name:"Hotel",amount:10000,dueDate:"2026-12-10"});
 await add(x.a,m);await cmd({kind:"linkProject",id:link,projectId:project,planId:plan,movementId:m.id});
 const before=await x.a.view(asOf,{modules:{projects:true}},"projects");
 await assert.rejects(cmd({kind:"updatePlan",id:"synthetic-plan-too-low",projectId:project,planId:plan,name:"Hotel",amount:1000,dueDate:"2026-12-11"}),/below matched/);
 await cmd({kind:"updatePlan",id:"synthetic-plan-update",projectId:project,planId:plan,name:"Hotel revised",amount:12000,dueDate:"2026-12-11"});
 let v=await x.a.view(asOf,{modules:{projects:true}},"projects");assert.equal(v.capitalForm.projects[0].plans[0].remaining,10000);
 await assert.rejects(cmd({kind:"unlinkProject",id:"synthetic-unlink-rejected",projectId:project,linkId:link}),/Explicit unlink/);
 await cmd({kind:"unlinkProject",id:"synthetic-unlink-confirmed",projectId:project,linkId:link,confirmation:"unlink-synthetic-project-expense"});
 v=await x.a.view(asOf,{modules:{projects:true}},"projects");assert.equal(v.capitalForm.projects[0].links,0);assert.equal(v.capitalForm.projects[0].plans[0].remaining,12000);assert(v.capitalForm.movements.some(r=>r.id===m.id));
 assert.deepEqual(v.financial.budget,before.financial.budget);assert.equal(v.financial.operatingBalance.evidenceCRC,93000);assert.equal(count(x.d),0);
});
test("Foundation Lab: adaptive projection deducts active remaining commitments without deducting future period twice",async t=>{
 const x=await setup(t),data=fixture();data.settings.payDays={first:14,second:28};
 data.periods.push({key:"q2",date:"2026-12-14",budgetMonth:"2026-12",fortnight:2,quarter:"2026-T4",opening:null,categoryBudgets:{food:30000}});
 await seed(x.a,JSON.stringify(data));await add(x.a,movement("synthetic-adaptive-expense",5000));
 const v=await x.a.view(asOf,{modules:{future:true}},"future");assert.equal(v.futurePlan.baseCRC,95000);
 assert.equal(v.futurePlan.adaptive.status,"estimated");assert.equal(v.futurePlan.adaptive.currentPendingCRC,15000);assert.equal(v.futurePlan.adaptive.currentEndingCRC,80000);assert.equal(v.futurePlan.adaptive.rows[0].endingCRC,50000);assert.equal(v.futurePlan.rows[0].endingCRC,65000);
 assert.equal((await x.a.view(asOf)).generation,v.generation);assert.equal(count(x.d),0);
});
