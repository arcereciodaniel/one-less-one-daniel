"use strict";
// Backup persistence boundary. Never reads/writes the live ledger or deletes backups.
// Browser file exports are verified by reselecting the actual saved file.
// A cryptographic receipt proves content identity, not storage independence.
(function(root,factory){
 if(typeof module!=="undefined"&&module.exports)module.exports=factory(require("./backup-codec.js"));
 else Object.defineProperty(root,"OLOBackupStore",{value:factory(root.OLOBackup),writable:false});
})(globalThis,function(B){
 const MAX_FILE_BYTES=Math.ceil((B.MAX_BYTES+16)/3)*4+4096;
 const utf8=new TextEncoder(),decoder=new TextDecoder("utf-8",{fatal:true});
 function check(ok,msg){if(!ok)throw Error(msg)}
 const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,"0")).join("");
 async function digest(text,c){return hex(await c.subtle.digest("SHA-256",utf8.encode(text)))}
 function validateId(id){check(typeof id==="string"&&/^olo-(daniel|glory)-(production|lab)-[a-f0-9]{64}\.olo-backup\.json$/.test(id),"Invalid backup filename");return id}
 function checkText(text){check(typeof text==="string"&&text.length<=MAX_FILE_BYTES&&utf8.encode(text).length<=MAX_FILE_BYTES,"Backup file exceeds supported size");return text}
 async function prepare({raw,password,profile,scope,kind="manual",createdAt=new Date().toISOString(),crypto=globalThis.crypto}){
  const envelope=await B.seal({raw,password,profile,scope,kind,createdAt,crypto});
  const text=checkText(JSON.stringify(envelope)),sha256=await digest(text,crypto);
  const id=validateId("olo-"+profile+"-"+scope+"-"+sha256+".olo-backup.json");
  return Object.freeze({id,text,sha256,profile,scope,kind,createdAt});
 }
 async function inspect({text,password,profile,scope,expectedId,crypto=globalThis.crypto}){
  checkText(text);
  const sha256=await digest(text,crypto);
  const id=validateId("olo-"+profile+"-"+scope+"-"+sha256+".olo-backup.json");
  if(expectedId!==undefined)check(validateId(expectedId)===id,"Saved backup differs from expected encrypted file");
  const opened=await B.open({envelope:JSON.parse(text),password,profile,scope,crypto});
  return {raw:opened.raw,schema:opened.schema,counts:opened.counts,receipt:{id,sha256,profile,scope,kind:opened.metadata.kind,createdAt:opened.metadata.createdAt,verified:true,independent:false}};
 }
 async function persist({store,prepared,password,raw,crypto=globalThis.crypto}){
  check(store&&typeof store.create==="function"&&typeof store.read==="function","Storage adapter required");
  check(prepared&&typeof raw==="string","Original ledger required");
  const {id,text,profile,scope}=prepared;
  // Validate before any write; do not accept a caller's forged receipt or identity.
  const first=await inspect({text,password,profile,scope,expectedId:id,crypto});
  check(first.raw===raw,"Prepared backup does not match original ledger");
  // create MUST be exclusive or conditional; never replace an existing object.
  const created=await store.create(id,text);
  check(created===true||created===false,"Unknown storage write result");
  const reread=await store.read(id);
  check(reread===text,"Saved backup differs from original encrypted file");
  const checked=await inspect({text:reread,password,profile,scope,expectedId:id,crypto});
  check(checked.raw===raw,"Saved backup does not match original ledger");
  return {...checked.receipt,reused:created===false};
 }
 async function readFile(file){
  check(file&&Number.isSafeInteger(file.size)&&file.size>0&&file.size<=MAX_FILE_BYTES&&typeof file.arrayBuffer==="function","Invalid or oversized backup file");
  const bytes=await file.arrayBuffer();
  check(bytes.byteLength===file.size&&bytes.byteLength<=MAX_FILE_BYTES,"Backup file size changed");
  return checkText(decoder.decode(bytes));
 }
 // File/Blob creation does not prove download completed. Caller must show
 // "unverified" until the user reselects the saved file and verifyFile succeeds.
 function exportBlob(prepared){validateId(prepared.id);return new Blob([checkText(prepared.text)],{type:"application/json"})}
 async function verifyFile({file,password,profile,scope,expectedId,crypto=globalThis.crypto}){
  const text=await readFile(file);
  return inspect({text,password,profile,scope,expectedId,crypto});
 }
 return Object.freeze({MAX_FILE_BYTES,prepare,inspect,persist,exportBlob,verifyFile,validateId});
});
