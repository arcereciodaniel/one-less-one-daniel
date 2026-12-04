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
 const currency=d.foundationCurrency??"CRC";
 if(d.foundationDebt!==true||!["CRC","USD"].includes(currency)||!cents(d.crc)||!cents(d.usd)||(currency==="CRC"?d.usd!==0:d.crc!==0)||!dateOK(d.openingDate)||d.openingDate>asOf||d.balanceAdjustments?.length)return null;
 const statements=d.foundationStatements??[];
 if(!Array.isArray(statements)||statements.some((r,i)=>!r||!idOK(r.id)||!dateOK(r.date)||r.date<d.openingDate||r.date>asOf||!cents(r.amount)||!cents(r.before)||!Number.isSafeInteger(r.afterSeq)||r.afterSeq<0||r.afterSeq>(l.movementSeq??0)||r.currency!==currency||!label(r.reference)||(i>0&&(r.date<=statements[i-1].date||r.afterSeq<statements[i-1].afterSeq))))return null;
 let n=units(currency==="CRC"?d.crc:d.usd);
 const rows=l.movements.filter(m=>m.debtId===d.id||m.financedDebtId===d.id||(!m.debtId&&m.type==="Pago deuda"&&m.debt===d.name));
 if(rows.some(m=>!Number.isSafeInteger(m.seq)||m.seq<=0||m.seq>(l.movementSeq??0))||new Set(rows.map(m=>m.seq)).size!==rows.length)return null;
 rows.sort((a,b)=>a.seq-b.seq);
 let i=0,last=d.openingDate;
 function advance(m){
  if(m.foundationSpecialized!==true||m.currency!==currency||recordedCRC(m,"pay").value===null||!cents(m.amount)||!dateOK(m.date)||m.date<last||m.date>asOf)return false;
  last=m.date;
  if(m.type==="Gasto"&&m.financedDebtId===d.id&&!m.debtId&&d.type==="Tarjeta")n+=units(m.amount);
  else if(m.type==="Pago deuda"&&m.debtId===d.id&&!m.financedDebtId&&cents(m.principalAmount)&&m.principalAmount<=m.amount)n-=units(m.principalAmount);
  else return false;
  return n>=0&&Number.isSafeInteger(n);
 }
 for(const r of statements){
  while(i<rows.length&&rows[i].seq<=r.afterSeq){if(rows[i].date>r.date||!advance(rows[i++]))return null}
  if(last>r.date||n!==units(r.before))return null;
  n=units(r.amount);last=r.date;
 }
 while(i<rows.length)if(!advance(rows[i++]))return null;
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
function debtTerms(d,c){
 const terms={};
 for(const key of ["minimum","installment","limit","annualRate"]){
  if(c[key]===undefined)continue;
  check(cents(c[key])&&(key!=="annualRate"||c[key]<=100),"Invalid debt term");
  check(key!=="limit"||d.type==="Tarjeta","Credit limit only applies to cards");
  check(key!=="installment"||d.type==="Préstamo","Installment only applies to loans");
  terms[key]=c[key];
 }
 if(c.dueDay!==undefined){check(Number.isInteger(c.dueDay)&&c.dueDay>=1&&c.dueDay<=31,"Invalid due day");terms.dueDay=c.dueDay}
 return terms;
}
function debtPaymentSummary(l,d,asOf){
 const rows=l.movements.filter(m=>m.debtId===d.id&&m.type==="Pago deuda"&&m.date<=asOf);
 let paid=0,principal=0,interest=0,fees=0,unclassified=0;
 for(const m of rows){
  if(!cents(m.amount)||!cents(m.principalAmount)||m.principalAmount>m.amount)return null;
  paid+=units(m.amount);principal+=units(m.principalAmount);
  if(cents(m.interestAmount)&&cents(m.feeAmount)&&units(m.amount)===units(m.principalAmount)+units(m.interestAmount)+units(m.feeAmount)){
   interest+=units(m.interestAmount);fees+=units(m.feeAmount);
  }else unclassified+=units(m.amount)-units(m.principalAmount);
 }
 return {paid:paid/100,principal:principal/100,interest:interest/100,fees:fees/100,unclassified:unclassified/100};
}
export function specializedModel(l,asOf,module){
 const periods=l.periods.filter(p=>dateOK(p.date)&&p.date<=asOf).sort((a,b)=>b.date.localeCompare(a.date));
 const categories=l.categories.filter(c=>["Gasto","Ingreso","Pago deuda"].includes(c.type)&&c.active!==false).map(c=>({id:c.id,name:c.name,type:c.type}));
 return {period:periods[0]?key(periods[0]):null,categories,
  debts:module==="debts"?l.debts.filter(d=>d.foundationDebt===true).map(d=>({id:d.id,name:d.name,type:d.type,currency:d.foundationCurrency??"CRC",remaining:debtState(l,d,asOf),terms:structuredClone(d.foundationTerms??{}),payments:debtState(l,d,asOf)===null?null:debtPaymentSummary(l,d,asOf),statement:structuredClone(d.foundationStatements?.at(-1)??null),active:d.status!=="archived"})):[],
  groups:module==="shared"?(l.sharedChargeGroups||[]).filter(g=>g.foundationGroup===true).map(g=>{const members=charges(l).filter(c=>c.groupId===g.id),balances=members.map(c=>chargeState(l,c,asOf));return {id:g.id,name:g.name,currency:g.splitFare.currency,total:g.splitFare.totalAmount,self:g.splitFare.selfAmount,members:members.length,remaining:balances.some(n=>n===null)||members.length!==g.foundationMemberCount?null:balances.reduce((a,b)=>a+units(b),0)/100}}):[],
  charges:module==="shared"?charges(l).filter(c=>c.foundationCharge===true).map(c=>({id:c.id,person:c.person,description:c.description,currency:c.currency,groupId:c.groupId||"",remaining:chargeState(l,c,asOf),amount:c.amount,dueDate:c.dueDate??"",status:c.status,payments:(c.payments??[]).map(p=>({id:p.id,date:p.date,amount:p.amount,cashFlowKind:p.cashFlowKind}))})):[]};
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
 const c=command,allowed={createDebt:["name","type","amount","currency","minimum","installment","limit","annualRate","dueDay"],updateDebtTerms:["debtId","minimum","installment","limit","annualRate","dueDay"],recordDebtStatement:["debtId","amount","reference","confirmation"],debtPayment:["debtId","amount","principal","interest","fees","period","categoryId","fxBuy","fxSell","fxDate"],financedPurchase:["debtId","amount","period","categoryId","description","fxBuy","fxSell","fxDate"],createGroup:["name","amount","currency","selfAmount","participants"],createCharge:["person","description","amount","currency","dueDate"],updateCharge:["chargeId","person","description","dueDate"],collect:["chargeId","amount","period","categoryId","kindOfCash","fxBuy","fxSell","fxDate"]}[c.kind];
 check(allowed&&Object.keys(c).every(k=>["kind","id",...allowed].includes(k)),"Unsupported operation fields");
 check(["updateDebtTerms","updateCharge"].includes(c.kind)||cents(c.amount)&&(["createDebt","recordDebtStatement"].includes(c.kind)||c.amount>0),"Invalid amount");
 let delta=0,record;
 if(c.kind==="createDebt"){
  check(label(c.name)&&["Tarjeta","Préstamo"].includes(c.type)&&!l.debts.some(d=>String(d.name).trim().toLocaleLowerCase("es")===c.name.trim().toLocaleLowerCase("es")),"Invalid or duplicate debt");
  const currency=c.currency??"CRC";check(["CRC","USD"].includes(currency),"Invalid debt currency");
  record={id:c.id,name:c.name.trim(),type:c.type,crc:currency==="CRC"?c.amount:0,usd:currency==="USD"?c.amount:0,status:"active",openingDate:asOf,foundationDebt:true,foundationCurrency:currency};
  record.foundationTerms=debtTerms(record,c);l.debts.push(record);check(debtState(l,record,asOf)===c.amount,"Debt requires review");
 }else if(c.kind==="updateDebtTerms"){
  const ds=l.debts.filter(d=>d.id===c.debtId),d=ds[0];check(ds.length===1&&d.status!=="archived"&&debtState(l,d,asOf)!==null,"Only new verified-record single-currency debt supported");
  const before=structuredClone(d.foundationTerms??{}),patch=debtTerms(d,c);check(Object.keys(patch).length>0,"No debt terms supplied");
  d.foundationTerms={...before,...patch};record={debtId:d.id,before,after:structuredClone(d.foundationTerms)};
 }else if(c.kind==="recordDebtStatement"){
  const ds=l.debts.filter(d=>d.id===c.debtId),d=ds[0],balance=d&&debtState(l,d,asOf);
  check(ds.length===1&&balance!==null&&d.status!=="archived","Only new verified-record single-currency debt supported");
  check(c.confirmation==="confirm-synthetic-statement-balance"&&label(c.reference),"Explicit statement evidence required");
  check(!d.foundationStatements?.length||d.foundationStatements.at(-1).date<asOf,"Only one statement per date");
  const afterSeq=l.movementSeq??0;
  check(Number.isSafeInteger(afterSeq)&&afterSeq>=0,"Invalid statement sequence");
  record={id:c.id,date:asOf,afterSeq,currency:d.foundationCurrency??"CRC",before:balance,amount:c.amount,reference:c.reference.trim()};
  d.foundationStatements=[...(d.foundationStatements??[]),record];
  check(debtState(l,d,asOf)===c.amount,"Statement arithmetic mismatch");
 }else if(c.kind==="debtPayment"||c.kind==="financedPurchase"){
  const ds=l.debts.filter(d=>d.id===c.debtId),d=ds[0],balance=d&&debtState(l,d,asOf);
  check(ds.length===1&&balance!==null&&d.status!=="archived","Only new verified-record single-currency debt supported");
  const pay=c.kind==="debtPayment";
  check(pay?cents(c.principal)&&c.principal<=c.amount&&c.principal<=balance:d.type==="Tarjeta"&&label(c.description),"Invalid principal or financed purchase");
  const breakdown=pay&&(c.interest!==undefined||c.fees!==undefined);if(breakdown)check(cents(c.interest)&&cents(c.fees)&&units(c.principal)+units(c.interest)+units(c.fees)===units(c.amount),"Principal, interest and fees must equal payment");
  const currency=d.foundationCurrency??"CRC",fx=currency==="USD"?{fxBuy:c.fxBuy,fxSell:c.fxSell,fxDate:c.fxDate}:{};
  if(currency==="USD")check(typeof c.fxBuy==="number"&&typeof c.fxSell==="number"&&c.fxBuy>0&&c.fxSell>=c.fxBuy&&recordedCRC({amount:c.amount,currency,date:asOf,...fx},"pay").value!==null,"Explicit historical debt FX required");
  record=append(l,{id:c.id,period:c.period,categoryId:c.categoryId,type:pay?"Pago deuda":"Gasto",currency,...fx,amount:c.amount,description:pay?"Pago · "+d.name:c.description.trim(),debtId:pay?d.id:"",debt:pay?d.name:"",financedDebtId:pay?"":d.id,...(pay?{principalAmount:c.principal,...(breakdown?{interestAmount:c.interest,feeAmount:c.fees}:{})}:{})},at,asOf);
  check(debtState(l,d,asOf)===(units(balance)+(pay?-units(c.principal):units(c.amount)))/100,"Debt arithmetic mismatch");delta=pay?-recordedCRC(record,"pay").value:0;
 }else if(c.kind==="createGroup"){
  check(label(c.name)&&["CRC","USD"].includes(c.currency)&&cents(c.selfAmount)&&Array.isArray(c.participants)&&c.participants.length>=2&&c.participants.length<=20&&c.id.length<=75,"Invalid group");
  const names=new Set();let sum=units(c.selfAmount);
  const members=c.participants.map((p,i)=>{
   check(p&&typeof p==="object"&&!Array.isArray(p)&&Object.keys(p).every(k=>["person","amount"].includes(k))&&label(p.person)&&cents(p.amount)&&p.amount>0,"Invalid participant");
   const person=p.person.trim(),normalized=person.toLocaleLowerCase("es");check(!names.has(normalized),"Duplicate participant");names.add(normalized);
   sum+=units(p.amount);check(Number.isSafeInteger(sum),"Group amount exceeds limit");
   return {id:c.id+"-"+(i+1),groupId:c.id,person,description:c.name.trim(),date:asOf,amount:p.amount,currency:c.currency,kind:"Compra compartida",status:"pending",paidAt:"",payments:[],foundationCharge:true};
  });
  check(sum===units(c.amount),"Group shares must equal total including own share");
  if(l.sharedChargeGroups===undefined)l.sharedChargeGroups=[];if(l.sharedCharges===undefined)l.sharedCharges=[];
  check(Array.isArray(l.sharedChargeGroups)&&Array.isArray(l.sharedCharges),"Invalid group collection");
  record={id:c.id,name:c.name.trim(),person:"",notes:"",status:"active",createdAt:at,foundationGroup:true,foundationMemberCount:members.length,splitFare:{totalAmount:c.amount,currency:c.currency,selfAmount:c.selfAmount,mode:"manual",date:asOf}};
  l.sharedChargeGroups.push(record);l.sharedCharges.push(...members);
 }else if(c.kind==="createCharge"){
  check(label(c.person)&&label(c.description)&&["CRC","USD"].includes(c.currency)&&(c.dueDate===undefined||c.dueDate===""||dateOK(c.dueDate)&&c.dueDate>=asOf),"Invalid charge");
  if(l.sharedCharges===undefined)l.sharedCharges=[];check(Array.isArray(l.sharedCharges),"Invalid charge collection");
  record={id:c.id,person:c.person.trim(),description:c.description.trim(),date:asOf,amount:c.amount,currency:c.currency,kind:"Cobro individual",status:"pending",paidAt:"",payments:[],foundationCharge:true,...(c.dueDate?{dueDate:c.dueDate}:{})};
  l.sharedCharges.push(record);
 }else if(c.kind==="updateCharge"){
  const list=charges(l).filter(r=>r.id===c.chargeId),charge=list[0],remaining=charge&&chargeState(l,charge,asOf);
  check(list.length===1&&remaining!==null&&remaining>0,"Charge requires review or is settled");
  const before=structuredClone(charge),patch={};
  for(const k of ["person","description"]){if(c[k]!==undefined){check(label(c[k])&&!charge.groupId&&!charge.payments.length,"Only unpaid individual charge identity can be edited");patch[k]=c[k].trim()}}
  if(c.dueDate!==undefined){check(c.dueDate===""||dateOK(c.dueDate)&&c.dueDate>=charge.date,"Invalid due date");patch.dueDate=c.dueDate}
  check(Object.keys(patch).length>0,"No charge changes supplied");Object.assign(charge,patch);
  check(chargeState(l,charge,asOf)===remaining,"Charge balance changed");record={chargeId:charge.id,before,after:structuredClone(charge)};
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

// Hypothetical fixed monthly payment, no new charges or fees. The recorded
// statement/terms are user assertions, not independently verified evidence.
export function previewDebtPlan(l,{debtId,payment,annualRate},asOf){
 const matches=l.debts.filter(d=>d.id===debtId),d=matches[0],balance=d&&debtState(l,d,asOf);
 check(matches.length===1&&balance!==null&&d.status!=="archived"&&cents(payment)&&payment>0&&cents(annualRate)&&annualRate<=100,"Invalid debt simulation");
 let remaining=units(balance),interest=0,paid=0;const rows=[];
 for(let month=1;remaining>0&&month<=360;month++){
  const charge=Math.round(remaining*annualRate/1200);
  if(units(payment)<=charge)return {status:"payment_insufficient",currency:d.foundationCurrency??"CRC",opening:balance,months:null,rows:[],persisted:false};
  const amount=Math.min(units(payment),remaining+charge),principal=amount-charge;
  remaining-=principal;interest+=charge;paid+=amount;rows.push({month,payment:amount/100,interest:charge/100,principal:principal/100,remaining:remaining/100});
 }
 return {status:remaining===0?"estimated":"horizon_exceeded",currency:d.foundationCurrency??"CRC",opening:balance,months:remaining===0?rows.length:null,totalPaid:paid/100,totalInterest:interest/100,remaining:remaining/100,rows,persisted:false};
}
