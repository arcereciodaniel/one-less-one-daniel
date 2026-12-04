// F5.2.3: restricted, append-only specialized Lab operations.
// No inference of legacy principal or foreign-currency debt balances.
import {recordedCRC} from "../engine/financial-audit.mjs";
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const cents=n=>typeof n==="number"&&Number.isFinite(n)&&n>=0&&n<=1e10&&Math.abs(n*100-Math.round(n*100))<0.00001;
const units=n=>Math.round(n*100);
const idOK=s=>typeof s==="string"&&/^[A-Za-z0-9_-]{16,80}$/.test(s);
const label=s=>typeof s==="string"&&s.trim().length>0&&s.trim().length<=120;
const dateOK=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+"T00:00:00Z"))&&new Date(s+"T00:00:00Z").toISOString().slice(0,10)===s;
const key=p=>p.key||p.quarter+"-"+p.n;
const charges=l=>l.sharedCharges||[];
function debtState(l,d,asOf){
 if(d.foundationDebt!==true||d.usd!==0||!cents(d.crc)||!dateOK(d.openingDate)||d.openingDate>asOf||d.balanceAdjustments?.length)return null;
 let n=units(d.crc);
 for(const m of l.movements.filter(m=>m.debtId===d.id||m.financedDebtId===d.id||(!m.debtId&&m.type==="Pago deuda"&&m.debt===d.name))){
  if(m.foundationSpecialized!==true||m.currency!=="CRC"||!cents(m.amount)||!dateOK(m.date)||m.date<d.openingDate||m.date>asOf)return null;
  if(m.type==="Gasto"&&m.financedDebtId===d.id&&!m.debtId&&d.type==="Tarjeta")n+=units(m.amount);
  else if(m.type==="Pago deuda"&&m.debtId===d.id&&!m.financedDebtId&&cents(m.principalAmount)&&m.principalAmount<=m.amount)n-=units(m.principalAmount);
  else return null;
  if(n<0||!Number.isSafeInteger(n))return null;
 }
 return n/100;
}
function chargeState(l,c,asOf){
 if(c.foundationCharge!==true||!cents(c.amount)||!["CRC","USD"].includes(c.currency)||!dateOK(c.date)||c.date>asOf||!Array.isArray(c.payments))return null;
 let n=units(c.amount);const seen=new Set();
 for(const p of c.payments){
  if(!idOK(p.id)||seen.has(p.id)||!cents(p.amount)||p.amount<=0||!dateOK(p.date)||p.date<c.date||p.date>asOf)return null;
  seen.add(p.id);
  const links=l.movements.filter(m=>m.receivableChargeId===c.id&&m.receivablePaymentId===p.id);
  if(links.length!==1)return null;
  const m=links[0];
  if(m.foundationSpecialized!==true||m.amount!==p.amount||m.currency!==c.currency||m.date!==p.date||m.cashFlowKind!==p.cashFlowKind||
   !["cobro_reembolso","cobro_ingreso"].includes(m.cashFlowKind)||
   (m.cashFlowKind==="cobro_reembolso"?m.type!=="Movimiento patrimonial":m.type!=="Ingreso")||
   recordedCRC(m,"receive").value===null||recordedCRC({...p,currency:c.currency},"receive").value!==recordedCRC(m,"receive").value)return null;
  n-=units(p.amount);
 }
 if(l.movements.some(m=>m.receivableChargeId===c.id&&!seen.has(m.receivablePaymentId))||n<0||(c.status==="paid")!==(n===0))return null;
 return n/100;
}
export function specializedModel(l,asOf,module){
 const periods=l.periods.filter(p=>dateOK(p.date)&&p.date<=asOf).sort((a,b)=>b.date.localeCompare(a.date));
 const categories=l.categories.filter(c=>["Gasto","Ingreso","Pago deuda"].includes(c.type)&&c.active!==false).map(c=>({id:c.id,name:c.name,type:c.type}));
 return {period:periods[0]?key(periods[0]):null,categories,
  debts:module==="debts"?l.debts.filter(d=>d.foundationDebt===true).map(d=>({id:d.id,name:d.name,type:d.type,remaining:debtState(l,d,asOf),active:d.status!=="archived"})):[],
  charges:module==="shared"?charges(l).filter(c=>c.foundationCharge===true).map(c=>({id:c.id,person:c.person,description:c.description,currency:c.currency,remaining:chargeState(l,c,asOf)})):[]};
}
function uniqueId(l,id){
 return idOK(id)&&![...l.movements,...l.debts,...charges(l),...charges(l).flatMap(c=>Array.isArray(c.payments)?c.payments:[]),...(l.foundationSpecializedAudit||[])].some(r=>r.id===id||r.id==="m-"+id);
}
function append(l,m,at,asOf){
 check(!(l.reconciliations||[]).some(r=>!dateOK(r.date)||r.date>=asOf),"Operation at or before reconciliation requires review");
 const ps=l.periods.filter(p=>dateOK(p.date)&&p.date<=asOf).sort((a,b)=>b.date.localeCompare(a.date));
 check(ps.length&&ps.filter(p=>p.date===ps[0].date).length===1&&m.period===key(ps[0]),"Explicit current period required");
 let n=l.movementSeq??0;check(Number.isSafeInteger(n)&&n>=0,"Invalid sequence");
 for(const r of l.movements){const seq=r.seq??0;check(Number.isSafeInteger(seq)&&seq>=0,"Invalid sequence");n=Math.max(n,seq)}
 check(n<Number.MAX_SAFE_INTEGER,"Sequence exhausted");
 const cs=l.categories.filter(c=>c.id===m.categoryId&&c.type===m.type&&c.active!==false);
 check(m.type==="Movimiento patrimonial"?m.categoryId==="":cs.length===1,"Invalid operation category");
 const row={...m,seq:n+1,createdAt:at,date:asOf,category:cs[0]?.name||"Reembolso / devolución",quarter:ps[0].quarter||"",splits:[],foundationSpecialized:true};
 l.movementSeq=n+1;l.movements.push(row);return row;
}
export function applySpecialized(l,command,asOf,at){
 check(command&&typeof command==="object"&&!Array.isArray(command)&&dateOK(asOf)&&uniqueId(l,command.id),"Invalid or duplicate operation ID");
 const c=command,allowed={createDebt:["name","type","amount"],debtPayment:["debtId","amount","principal","period","categoryId"],financedPurchase:["debtId","amount","period","categoryId","description"],createCharge:["person","description","amount","currency"],collect:["chargeId","amount","period","categoryId","kindOfCash","fxBuy","fxSell","fxDate"]}[c.kind];
 check(allowed&&Object.keys(c).every(k=>["kind","id",...allowed].includes(k)),"Unsupported operation fields");
 check(cents(c.amount)&&(c.kind==="createDebt"||c.amount>0),"Invalid amount");
 let delta=0,record;
 if(c.kind==="createDebt"){
  check(label(c.name)&&["Tarjeta","Préstamo"].includes(c.type)&&!l.debts.some(d=>String(d.name).trim().toLocaleLowerCase("es")===c.name.trim().toLocaleLowerCase("es")),"Invalid or duplicate debt");
  record={id:c.id,name:c.name.trim(),type:c.type,crc:c.amount,usd:0,status:"active",openingDate:asOf,foundationDebt:true};
  l.debts.push(record);check(debtState(l,record,asOf)===c.amount,"Debt requires review");
 }else if(c.kind==="debtPayment"||c.kind==="financedPurchase"){
  const ds=l.debts.filter(d=>d.id===c.debtId),d=ds[0],balance=d&&debtState(l,d,asOf);
  check(ds.length===1&&balance!==null&&d.status!=="archived","Only new verified-record CRC debt supported");
  const pay=c.kind==="debtPayment";
  check(pay?cents(c.principal)&&c.principal<=c.amount&&c.principal<=balance:d.type==="Tarjeta"&&label(c.description),"Invalid principal or financed purchase");
  record=append(l,{id:c.id,period:c.period,categoryId:c.categoryId,type:pay?"Pago deuda":"Gasto",currency:"CRC",amount:c.amount,description:pay?"Pago · "+d.name:c.description.trim(),debtId:pay?d.id:"",debt:pay?d.name:"",financedDebtId:pay?"":d.id,...(pay?{principalAmount:c.principal}:{})},at,asOf);
  check(debtState(l,d,asOf)===(units(balance)+(pay?-units(c.principal):units(c.amount)))/100,"Debt arithmetic mismatch");delta=pay?-c.amount:0;
 }else if(c.kind==="createCharge"){
  check(label(c.person)&&label(c.description)&&["CRC","USD"].includes(c.currency),"Invalid charge");
  if(l.sharedCharges===undefined)l.sharedCharges=[];check(Array.isArray(l.sharedCharges),"Invalid charge collection");
  record={id:c.id,person:c.person.trim(),description:c.description.trim(),date:asOf,amount:c.amount,currency:c.currency,kind:"Cobro individual",status:"pending",paidAt:"",payments:[],foundationCharge:true};
  l.sharedCharges.push(record);
 }else{
  const list=charges(l).filter(r=>r.id===c.chargeId),charge=list[0],remaining=charge&&chargeState(l,charge,asOf);
  check(list.length===1&&remaining!==null&&c.amount<=remaining,"Charge requires review or payment exceeds outstanding");
  check(["reimbursement","income"].includes(c.kindOfCash),"Explicit cash classification required");
  const income=c.kindOfCash==="income",fx=charge.currency==="USD"?{fxBuy:c.fxBuy,fxSell:c.fxSell,fxDate:c.fxDate}:{};
  if(charge.currency==="USD")check(typeof c.fxBuy==="number"&&typeof c.fxSell==="number"&&c.fxBuy>0&&c.fxSell>=c.fxBuy,"Explicit historical buy/sell rates required");
  const cashFlowKind=income?"cobro_ingreso":"cobro_reembolso";
  const payment={id:c.id,date:asOf,amount:c.amount,cashFlowKind,...fx};
  delta=recordedCRC({...payment,currency:charge.currency},"receive").value;check(delta!==null,"Historical conversion requires review");
  record=append(l,{id:"m-"+c.id,period:c.period,categoryId:income?c.categoryId:"",type:income?"Ingreso":"Movimiento patrimonial",currency:charge.currency,amount:c.amount,description:"Cobro · "+charge.person+" · "+charge.description,receivableChargeId:charge.id,receivablePaymentId:c.id,cashFlowKind,...fx},at,asOf);
  charge.payments.push(payment);charge.status=units(remaining)===units(c.amount)?"paid":"pending";charge.paidAt=charge.status==="paid"?asOf:"";
  check(chargeState(l,charge,asOf)===(units(remaining)-units(c.amount))/100,"Charge arithmetic mismatch");
 }
 if(l.foundationSpecializedAudit===undefined)l.foundationSpecializedAudit=[];
 check(Array.isArray(l.foundationSpecializedAudit),"Invalid specialized audit");
 l.foundationSpecializedAudit.push({id:c.id,kind:c.kind,at,record:structuredClone(record)});
 return delta;
}
