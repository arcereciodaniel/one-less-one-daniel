// F5.2.4: append-only Lab reserves and project associations.
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const list=(l,k)=>{const a=l[k]??[];check(Array.isArray(a),"Invalid "+k);return a};
const dateOK=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+"T00:00:00Z"))&&new Date(s+"T00:00:00Z").toISOString().slice(0,10)===s;
const amount=n=>typeof n==="number"&&Number.isFinite(n)&&n>=0&&n<=1e10&&Math.abs(n*100-Math.round(n*100))<.00001;
const cents=n=>Math.round(n*100);
const label=s=>typeof s==="string"&&s.trim().length>0&&s.trim().length<=120;
const idOK=s=>typeof s==="string"&&/^[A-Za-z0-9_-]{16,80}$/.test(s);
function unique(l,id){return idOK(id)&&!["movements","reserves","reserveMovements","projects","projectLinks","projectPlans","debts","sharedCharges","foundationCapitalAudit","foundationCashAudit","foundationSpecializedAudit"].some(k=>list(l,k).some(r=>r.id===id))}
function reserveBalance(l,r,asOf){
 if(r.foundationReserve!==true||r.openingCurrency!=="CRC"||r.openingAmount!==0||!dateOK(r.openingDate)||r.openingDate>asOf)return null;
 let n=0;
 for(const t of list(l,"reserveMovements").filter(t=>t.reserveId===r.id)){
  if(t.foundationReserveTransfer!==true||t.currency!=="CRC"||!amount(t.amount)||t.amount<=0||!dateOK(t.date)||t.date<r.openingDate||t.date>asOf)return null;
  if(t.type==="Aporte")n+=cents(t.amount);else if(t.type==="Retiro a operación")n-=cents(t.amount);else return null;
  if(n<0||!Number.isSafeInteger(n))return null;
 }
 return n/100;
}
function eligible(l,m,asOf){return m.foundationOrdinary===true&&m.type==="Gasto"&&dateOK(m.date)&&m.date<=asOf&&!m.financedDebtId&&!m.debtId&&!m.receivableChargeId&&!list(l,"projectLinks").some(x=>x.movementId===m.id)}
export function capitalModel(l,asOf,module){
 if(module==="capital")return {reserves:l.reserves.filter(r=>r.foundationReserve===true).map(r=>({id:r.id,name:r.name,type:r.type,target:r.target,balance:reserveBalance(l,r,asOf)})),categories:l.categories.filter(c=>c.type==="Gasto"&&c.active!==false&&c.budgetable!==false).map(c=>({id:c.id,name:c.name}))};
 const projects=list(l,"projects").filter(p=>p.foundationProject===true&&p.status==="active");
 return {projects:projects.map(p=>({id:p.id,name:p.name,budget:p.budget,currency:p.currency,links:list(l,"projectLinks").filter(x=>x.projectId===p.id).length})),movements:l.movements.filter(m=>eligible(l,m,asOf)).map(m=>({id:m.id,description:m.description||m.category||m.type,amount:m.amount,currency:m.currency,date:m.date}))};
}
export function applyCapital(l,c,asOf,at,available){
 check(c&&typeof c==="object"&&!Array.isArray(c)&&dateOK(asOf)&&unique(l,c.id),"Invalid or duplicate operation ID");
 const allowed={createReserve:["name","type","target","budgetCategoryId"],reserveTransfer:["reserveId","type","amount"],createProject:["name","budget","currency"],linkProject:["projectId","movementId"]}[c.kind];
 check(allowed&&Object.keys(c).every(k=>["kind","id",...allowed].includes(k)),"Unsupported capital command");
 let delta=0,record;
 if(c.kind==="createReserve"){
  check(label(c.name)&&["goal","protected"].includes(c.type)&&amount(c.target)&&typeof c.budgetCategoryId==="string","Invalid reserve");
  check(!c.budgetCategoryId||l.categories.filter(x=>x.id===c.budgetCategoryId&&x.type==="Gasto"&&x.active!==false&&x.budgetable!==false).length===1,"Invalid reserve budget category");
  record={id:c.id,name:c.name.trim(),type:c.type,openingDate:asOf,openingAmount:0,openingCurrency:"CRC",target:c.target,targetCurrency:"CRC",budgetCategoryId:c.budgetCategoryId,foundationReserve:true};
  l.reserves.push(record);
 }else if(c.kind==="reserveTransfer"){
  const rs=l.reserves.filter(r=>r.id===c.reserveId),r=rs[0],balance=r&&reserveBalance(l,r,asOf);
  check(rs.length===1&&balance!==null&&amount(c.amount)&&c.amount>0&&["Aporte","Retiro a operación"].includes(c.type),"Only new CRC reserve transfers supported");
  check(!list(l,"reconciliations").some(r=>!dateOK(r.date)||r.date>=asOf),"Reconciliation requires review");
  const contribution=c.type==="Aporte";
  check(contribution?Number.isFinite(available)&&available>=c.amount:balance>=c.amount,"Insufficient operating cash or reserve");
  check(!r.budgetCategoryId||l.categories.filter(x=>x.id===r.budgetCategoryId&&x.type==="Gasto"&&x.active!==false).length===1,"Reserve category requires review");
  if(contribution&&r.budgetCategoryId)check(l.periods.some(p=>dateOK(p.date)&&p.date<=asOf),"No budget period");
  record={id:c.id,reserveId:r.id,type:c.type,date:asOf,createdAt:at,amount:c.amount,currency:"CRC",budgetCategoryId:contribution?r.budgetCategoryId:"",foundationReserveTransfer:true};
  l.reserveMovements=list(l,"reserveMovements");l.reserveMovements.push(record);
  delta=contribution?-c.amount:c.amount;
  check(reserveBalance(l,r,asOf)===(cents(balance)-cents(delta))/100,"Reserve arithmetic mismatch");
 }else if(c.kind==="createProject"){
  check(label(c.name)&&amount(c.budget)&&["CRC","USD"].includes(c.currency),"Invalid project");
  record={id:c.id,name:c.name.trim(),budget:c.budget,currency:c.currency,startDate:asOf,endDate:"",goalId:"",cobroGroupId:"",notes:"",status:"active",buckets:[],createdAt:at,foundationProject:true};
  l.projects=list(l,"projects");l.projects.push(record);
 }else{
  check(list(l,"projects").filter(p=>p.id===c.projectId&&p.foundationProject===true&&p.status==="active").length===1,"Only new active project supported");
  check(l.movements.filter(m=>m.id===c.movementId&&eligible(l,m,asOf)).length===1,"Expense already linked or requires review");
  record={id:c.id,projectId:c.projectId,movementId:c.movementId,bucketId:""};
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
