"use strict";
// Invoked by an active application or trusted scheduler. No timers, secrets,
// deletion, production writes or assumptions about independent storage.
(function(root,factory){
 if(typeof module!=="undefined"&&module.exports)module.exports=factory(require("./backup-storage.js"));
 else Object.defineProperty(root,"OLOBackupAutomation",{value:factory(root.OLOBackupStore),writable:false});
})(globalThis,function(S){
 function check(ok,msg){if(!ok)throw Error(msg)}
 function request({profile,scope,kind="automatic",operationId,now}){
  check(["daniel","glory"].includes(profile)&&["production","lab"].includes(scope),"Invalid identity");
  check(typeof now==="string"&&Number.isFinite(Date.parse(now))&&new Date(now).toISOString()===now,"Invalid UTC timestamp");
  check(["automatic","pre-update"].includes(kind),"Invalid scheduled backup kind");
  if(kind==="pre-update")check(typeof operationId==="string"&&/^[a-zA-Z0-9_-]{1,80}$/.test(operationId),"Unique update attempt ID required");
  else check(operationId===undefined,"Daily backup does not accept update attempt ID");
  const slot=kind==="automatic"?now.slice(0,10):operationId;
  return {profile,scope,kind,slot,key:"olo-job-"+profile+"-"+scope+"-"+kind+"-"+slot};
 }
 // Journal contract: read(key) returns null if absent, otherwise exact text;
 // create(key,text) atomically creates a complete immutable record, true on
 // success, false on collision. It must not expose partial writes as complete.
 // Stored journal text contains ciphertext and its public metadata only.
 async function run({journal,store,readLedger,password,profile,scope,kind="automatic",operationId,now=new Date().toISOString(),crypto=globalThis.crypto}){
  const job=request({profile,scope,kind,operationId,now});
  check(journal&&typeof journal.read==="function"&&typeof journal.create==="function","Durable journal required");
  check(store&&typeof store.read==="function"&&typeof store.create==="function","Backup store required");
  check(journal!==store,"Journal and backup adapters must be distinct");
  check(typeof readLedger==="function","Read-only ledger snapshot required");
  let text=await journal.read(job.key),reused=text!==null;
  if(text===null){
   const raw=await readLedger();
   const prepared=await S.prepare({raw,password,profile,scope,kind,createdAt:now,crypto});
   const created=await journal.create(job.key,prepared.text);
   check(created===true||created===false,"Unknown journal write result");
   reused=!created;
   text=await journal.read(job.key);
   check(typeof text==="string","Journal record missing after write");
   if(created)check(text===prepared.text,"Journal record changed after write");
  }
  // Authenticate the journal contents before using them or writing any copy.
  const opened=await S.inspect({text,password,profile,scope,crypto});
  const r=opened.receipt;
  check(r.kind===kind&&r.createdAt<=now,"Journal metadata does not match request");
  if(kind==="automatic")check(r.createdAt.slice(0,10)===job.slot,"Journal belongs to another day");
  if(kind==="pre-update")check(await readLedger()===opened.raw,"Ledger changed; create a new update attempt and backup");
  const receipt=await S.persist({store,prepared:{id:r.id,text,profile,scope},password,raw:opened.raw,crypto});
  if(kind==="pre-update")check(await readLedger()===opened.raw,"Ledger changed during backup; create a new update attempt");
  return {jobKey:job.key,kind,slot:job.slot,reusedJob:reused,receipt,restoreAllowed:false,updateAllowed:false};
 }
 return Object.freeze({request,run});
});
