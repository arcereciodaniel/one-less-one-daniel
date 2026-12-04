// Append-only Lab reserves and project associations.
import {recordedCRC} from "../engine/financial-audit.mjs";
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const list=(l,k)=>{const a=l[k]??[];check(Array.isArray(a),"Invalid "+k);return a};
const dateOK=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+"T00:00:00Z"))&&new Date(s+"T00:00:00Z").toISOString().slice(0,10)===s;
const amount=n=>typeof n==="number"&&Number.isFinite(n)&&n>=0&&n<=1e10&&Math.abs(n*100-Math.round(n*100))<.00001;
const cents=n=>Math.round(n*100);
const label=s=>typeof s==="string"&&s.trim().length>0&&s.trim().length<=120;
const idOK=s=>typeof s==="string"&&/^[A-Za-z0-9_-]{16,80}$/.test(s);
function unique(l,id){return idOK(id)&&!["movements","reserves","reserveMovements","projects","projectLinks","projectPlans","debts","sharedCharges","foundationCapitalAudit","foundationCashAudit","foundationSpecializedAudit"].some(k=>list(l,k).some(r=>r.id===id))}
function reserveBalance(l,r,asOf){
 const currency=r.openingCurrency;
 if(r.foundationReserve!==true||!["CRC","USD"].includes(currency)||r.targetCurrency!==currency||r.openingAmount!==0||!dateOK(r.openingDate)||r.openingDate>asOf)return null;
 let n=0;
 for(const t of list(l,"reserveMovements").filter(t=>t.reserveId===r.id)){
  if(t.foundationReserveTransfer!==true||t.currency!==currency||!amount(t.amount)||t.amount<=0||!dateOK(t.date)||t.date<r.openingDate||t.date>asOf)return null;
  if(["Aporte","Retiro a operación"].includes(t.type)&&recordedCRC(t,t.type==="Aporte"?"pay":"receive").value===null)return null;
  if(["Aporte","Rendimiento"].includes(t.type))n+=cents(t.amount);else if(["Retiro a operación","Uso objetivo"].includes(t.type))n-=cents(t.amount);else return null;
  if(n<0||!Number.isSafeInteger(n))return null;
 }
 return n/100;
}
function planSummary(l,p,plan,asOf){
 const links=list(l,"projectLinks").filter(x=>x.planId===plan.id);
 let actual=0;const ids=new Set();
 for(const link of links){
  const ms=l.movements.filter(m=>m.id===link.movementId),m=ms[0];
  if(link.projectId!==p.id||ms.length!==1||ids.has(m.id)||m.type!=="Gasto"||m.currency!==p.currency||!amount(m.amount)||!dateOK(m.date)||m.date>asOf)return null;
  ids.add(m.id);actual+=cents(m.amount);
 }
 if(!amount(plan.amount)||!Number.isSafeInteger(actual))return null;
 return {actual:actual/100,remaining:Math.max(0,cents(plan.amount)-actual)/100};
}
function eligible(l,m,asOf){return m.foundationOrdinary===true&&m.type==="Gasto"&&dateOK(m.date)&&m.date<=asOf&&!m.financedDebtId&&!m.debtId&&!m.receivableChargeId&&!list(l,"projectLinks").some(x=>x.movementId===m.id)}
export function capitalModel(l,asOf,module){
 if(module==="capital")return {reserves:l.reserves.filter(r=>r.foundationReserve===true).map(r=>({id:r.id,name:r.name,type:r.type,currency:r.openingCurrency,target:r.target,budgetCategoryId:r.budgetCategoryId??"",balance:reserveBalance(l,r,asOf)})),categories:l.categories.filter(c=>c.type==="Gasto"&&c.active!==false&&c.budgetable!==false).map(c=>({id:c.id,name:c.name}))};
 const projects=list(l,"projects").filter(p=>p.foundationProject===true&&p.status==="active");
 return {projects:projects.map(p=>({id:p.id,name:p.name,budget:p.budget,currency:p.currency,links:list(l,"projectLinks").filter(x=>x.projectId===p.id).length,linkDetails:list(l,"projectLinks").filter(x=>x.projectId===p.id&&x.foundationLink===true).map(x=>({id:x.id,movementId:x.movementId,description:l.movements.find(m=>m.id===x.movementId)?.description??x.movementId,planId:x.planId??""})),plans:list(l,"projectPlans").filter(x=>x.projectId===p.id&&x.foundationPlan===true).map(x=>({id:x.id,name:x.name,dueDate:x.dueDate,amount:x.amount,...(planSummary(l,p,x,asOf)||{actual:null,remaining:null})}))})),movements:l.movements.filter(m=>eligible(l,m,asOf)).map(m=>({id:m.id,description:m.description||m.category||m.type,amount:m.amount,currency:m.currency,date:m.date}))};
}
export function applyCapital(l,c,asOf,at,available){
 check(c&&typeof c==="object"&&!Array.isArray(c)&&dateOK(asOf)&&unique(l,c.id),"Invalid or duplicate operation ID");
 const allowed={createReserve:["name","type","target","budgetCategoryId","currency"],updateReserve:["reserveId","name","target"],reserveTransfer:["reserveId","type","amount","fxBuy","fxSell","fxDate"],createProject:["name","budget","currency"],createPlan:["projectId","name","amount","dueDate"],updatePlan:["projectId","planId","name","amount","dueDate"],unlinkProject:["projectId","linkId","confirmation"],linkProject:["projectId","movementId","planId"]}[c.kind];
 check(allowed&&Object.keys(c).every(k=>["kind","id",...allowed].includes(k)),"Unsupported capital command");
 let delta=0,record;
 if(c.kind==="createReserve"){
  check(label(c.name)&&["goal","protected"].includes(c.type)&&amount(c.target)&&typeof c.budgetCategoryId==="string","Invalid reserve");
  check(!c.budgetCategoryId||l.categories.filter(x=>x.id===c.budgetCategoryId&&x.type==="Gasto"&&x.active!==false&&x.budgetable!==false).length===1,"Invalid reserve budget category");
  const currency=c.currency??"CRC";check(["CRC","USD"].includes(currency),"Invalid reserve currency");
  record={id:c.id,name:c.name.trim(),type:c.type,openingDate:asOf,openingAmount:0,openingCurrency:currency,target:c.target,targetCurrency:currency,budgetCategoryId:c.budgetCategoryId,foundationReserve:true};
  l.reserves.push(record);
 }else if(c.kind==="updateReserve"){
  const rs=l.reserves.filter(r=>r.id===c.reserveId),r=rs[0],balance=r&&reserveBalance(l,r,asOf);
  check(rs.length===1&&balance!==null&&label(c.name)&&amount(c.target),"Reserve requires review or invalid target");
  const before={name:r.name,target:r.target};r.name=c.name.trim();r.target=c.target;
  check(reserveBalance(l,r,asOf)===balance,"Reserve balance changed");
  record={reserveId:r.id,before,after:{name:r.name,target:r.target}};
 }else if(c.kind==="reserveTransfer"){
  const rs=l.reserves.filter(r=>r.id===c.reserveId),r=rs[0],balance=r&&reserveBalance(l,r,asOf);
  check(rs.length===1&&balance!==null&&amount(c.amount)&&c.amount>0&&["Aporte","Retiro a operación","Rendimiento","Uso objetivo"].includes(c.type),"Only new single-currency reserve operations supported");
  check(!list(l,"reconciliations").some(r=>!dateOK(r.date)||r.date>=asOf),"Reconciliation requires review");
  const contribution=c.type==="Aporte",withdrawal=c.type==="Retiro a operación",yieldCredit=c.type==="Rendimiento",currency=r.openingCurrency;
  check(c.type!=="Uso objetivo"||r.type==="goal","Goal use requires a goal");
  const fx=currency==="USD"&&(contribution||withdrawal)?{fxBuy:c.fxBuy,fxSell:c.fxSell,fxDate:c.fxDate}:{};
  if(currency==="USD"&&(contribution||withdrawal))check(typeof c.fxBuy==="number"&&typeof c.fxSell==="number"&&c.fxBuy>0&&c.fxSell>=c.fxBuy,"Explicit historical reserve FX required");
  const value=contribution||withdrawal?recordedCRC({amount:c.amount,currency,date:asOf,...fx},contribution?"pay":"receive").value:0;
  check(value!==null,"Explicit historical reserve FX required");
  check(contribution?Number.isFinite(available)&&available>=value:yieldCredit||balance>=c.amount,"Insufficient operating cash or reserve");
  check(!r.budgetCategoryId||l.categories.filter(x=>x.id===r.budgetCategoryId&&x.type==="Gasto"&&x.active!==false).length===1,"Reserve category requires review");
  if(contribution&&r.budgetCategoryId)check(l.periods.some(p=>dateOK(p.date)&&p.date<=asOf),"No budget period");
  record={id:c.id,reserveId:r.id,type:c.type,date:asOf,createdAt:at,amount:c.amount,currency,...fx,budgetCategoryId:contribution?r.budgetCategoryId:"",foundationReserveTransfer:true};
  l.reserveMovements=list(l,"reserveMovements");l.reserveMovements.push(record);
  delta=contribution?-value:withdrawal?value:0;
  check(reserveBalance(l,r,asOf)===(cents(balance)+(contribution||yieldCredit?cents(c.amount):-cents(c.amount)))/100,"Reserve arithmetic mismatch");
 }else if(c.kind==="createProject"){
  check(label(c.name)&&amount(c.budget)&&["CRC","USD"].includes(c.currency),"Invalid project");
  record={id:c.id,name:c.name.trim(),budget:c.budget,currency:c.currency,startDate:asOf,endDate:"",goalId:"",cobroGroupId:"",notes:"",status:"active",buckets:[],createdAt:at,foundationProject:true};
  l.projects=list(l,"projects");l.projects.push(record);
 }else if(c.kind==="createPlan"){
  const ps=list(l,"projects").filter(p=>p.id===c.projectId&&p.foundationProject===true&&p.status==="active");
  check(ps.length===1&&label(c.name)&&amount(c.amount)&&c.amount>0&&dateOK(c.dueDate)&&c.dueDate>=asOf,"Invalid project commitment");
  record={id:c.id,projectId:c.projectId,name:c.name.trim(),amount:c.amount,dueDate:c.dueDate,bucketId:"",status:"pending",foundationPlan:true};
  l.projectPlans=list(l,"projectPlans");l.projectPlans.push(record);
 }else if(c.kind==="updatePlan"){
  const ps=list(l,"projects").filter(p=>p.id===c.projectId&&p.foundationProject===true&&p.status==="active");
  const plans=list(l,"projectPlans").filter(p=>p.id===c.planId&&p.projectId===c.projectId&&p.foundationPlan===true&&p.status==="pending"),p=plans[0];
  check(ps.length===1&&plans.length===1&&label(c.name)&&amount(c.amount)&&c.amount>0&&dateOK(c.dueDate)&&c.dueDate>=asOf,"Invalid project commitment");
  const current=planSummary(l,ps[0],p,asOf);check(current&&cents(c.amount)>=cents(current.actual),"Plan cannot be below matched spending");
  const before=structuredClone(p);p.name=c.name.trim();p.amount=c.amount;p.dueDate=c.dueDate;
  check(planSummary(l,ps[0],p,asOf)?.actual===current.actual,"Project actual changed");record={planId:p.id,before,after:structuredClone(p)};
 }else if(c.kind==="unlinkProject"){
  const ps=list(l,"projects").filter(p=>p.id===c.projectId&&p.foundationProject===true&&p.status==="active");
  const links=list(l,"projectLinks"),matches=links.filter(x=>x.id===c.linkId&&x.projectId===c.projectId&&x.foundationLink===true);
  check(c.confirmation==="unlink-synthetic-project-expense"&&ps.length===1&&matches.length===1,"Explicit unlink of new Foundation link required");
  const old=matches[0];check(l.movements.filter(m=>m.id===old.movementId).length===1,"Linked expense requires review");
  l.projectLinks=links.filter(x=>x!==old);record={before:structuredClone(old),after:null};
 }else{
  const ps=list(l,"projects").filter(p=>p.id===c.projectId&&p.foundationProject===true&&p.status==="active");
  check(ps.length===1,"Only new active project supported");
  const ms=l.movements.filter(m=>m.id===c.movementId&&eligible(l,m,asOf));
  check(ms.length===1,"Expense already linked or requires review");
  if(c.planId){
   const plans=list(l,"projectPlans").filter(p=>p.id===c.planId&&p.projectId===c.projectId&&p.foundationPlan===true&&p.status==="pending");
   check(plans.length===1&&ms[0].currency===ps[0].currency&&planSummary(l,ps[0],plans[0],asOf)!==null,"Commitment requires same-currency expense and valid project");
  }
  record={id:c.id,projectId:c.projectId,movementId:c.movementId,bucketId:"",foundationLink:true,...(c.planId?{planId:c.planId}:{})};
  l.projectLinks=list(l,"projectLinks");l.projectLinks.push(record);
 }
 l.foundationCapitalAudit=list(l,"foundationCapitalAudit");l.foundationCapitalAudit.push({id:c.id,kind:c.kind,at,record:structuredClone(record)});
 return delta;
}
export function mobileDraft(text,profile){
 check(typeof text==="string"&&text.length<=4096,"Invalid mobile draft size");
 let d;try{d=JSON.parse(text)}catch{throw Error("Invalid mobile JSON")}
 check(d&&Object.getPrototypeOf(d)===Object.prototype&&d.format==="olo-lab-cash-v1"&&d.profile===profile&&d.scope==="lab"&&Object.keys(d).every(k=>["format","profile","scope","movement"].includes(k)),"Mobile profile or scope mismatch");
 check(d.movement&&Object.getPrototypeOf(d.movement)===Object.prototype&&idOK(d.movement.id),"Mobile movement ID required");
 return structuredClone(d.movement);
}
