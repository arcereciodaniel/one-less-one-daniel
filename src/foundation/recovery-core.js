"use strict";
// Recovery is a read-only inspection boundary, never a live-ledger restore.
(function(root,factory){
 if(typeof module!=="undefined"&&module.exports)module.exports=factory(require("./backup-storage.js"));
 else Object.defineProperty(root,"OLORecovery",{value:factory(root.OLOBackupStore),writable:false});
})(globalThis,function(S){
 const validDate=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
 const money=n=>(typeof n==="number"||typeof n==="string"&&n.trim()!=="")&&Number.isFinite(Number(n))&&Number(n)>=0;
 function review(raw){
  const data=JSON.parse(raw),issues=new Set(),ids=new Set(),periodKeys=new Set();
  if(data.version!==6.2)issues.add("schema");
  if(!data.settings||typeof data.settings!=="object"||Array.isArray(data.settings)||!Array.isArray(data.categories))issues.add("configuration");
  if(!data.periods.length)issues.add("no-periods");
  for(const p of data.periods){
   if(typeof p.key!=="string"||!p.key||periodKeys.has(p.key)||!validDate(p.date)||![1,2].includes(Number(p.fortnight))||p.periodKind==="flexible")issues.add("periods");
   periodKeys.add(p.key);
  }
  for(const m of data.movements){
   if(typeof m.id!=="string"||!m.id||ids.has(m.id)||!validDate(m.date)||typeof m.type!=="string"||!m.type.trim()||!money(m.amount)||!["CRC","USD"].includes(m.currency??"CRC"))issues.add("movements");
   ids.add(m.id);
  }
  for(const d of data.debts)if(typeof d.name!=="string"||!d.name.trim())issues.add("debts");
  for(const k of ["v15WeeklyAllocations","flexBudgets","livingBudgets","v17ProjectBudgetLinks","v17CashCommitmentLinks"])
   if(data[k]!=null&&(!Array.isArray(data[k])||data[k].length))issues.add("later-version");
  const o=data.v16AssignmentOverlay;
  if(data.v15CalendarTransition?.status==="active"||o!=null&&(!Array.isArray(o.added)||!Array.isArray(o.replacements)||o.added.length||o.replacements.length))issues.add("later-version");
  return {schema:data.version,counts:{periods:data.periods.length,movements:data.movements.length,debts:data.debts.length},issues:[...issues],status:issues.size?"review-required":"preliminary-ok",restoreAllowed:false};
 }
 async function inspectFile({file,password,profile,scope,crypto=globalThis.crypto}){
  // Real named backups are content-addressed; renamed files can still be
  // authenticated, but are not checked against an original filename digest.
  const expectedId=typeof file?.name==="string"&&/^olo-(daniel|glory)-(production|lab)-[a-f0-9]{64}\.olo-backup\.json$/.test(file.name)?file.name:undefined;
  const result=await S.verifyFile({file,password,profile,scope,expectedId,crypto});
  const summary=review(result.raw);
  return Object.freeze({summary:Object.freeze({...summary,receipt:result.receipt,filenameVerified:!!expectedId}),raw:result.raw});
 }
 function plaintextExport(result,confirmation){
  if(confirmation!==true||typeof result?.raw!=="string"||result.summary?.receipt?.verified!==true)throw Error("Explicit plaintext export confirmation required");
  return new Blob([result.raw],{type:"application/json"});
 }
 return Object.freeze({review,inspectFile,plaintextExport});
});
