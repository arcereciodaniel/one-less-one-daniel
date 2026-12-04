"use strict";
// Portable backup codec, independent of UI, browser storage and cloud provider.
// No network, storage writes, automatic restoration or financial normalization.
(function(root,factory){
 const api=factory();
 if(typeof module!=="undefined"&&module.exports)module.exports=api;
 else Object.defineProperty(root,"OLOBackup",{value:api,writable:false});
})(globalThis,function(){
 const FORMAT="olo-encrypted-ledger",VERSION=1,ITERATIONS=600000,MAX_BYTES=16*1024*1024;
 const encoder=new TextEncoder(),decoder=new TextDecoder("utf-8",{fatal:true});
 const record=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
 const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
 function insist(ok,message){if(!ok)throw Error(message)}
 function identity(profile,scope){
  insist(["daniel","glory"].includes(profile)&&["production","lab"].includes(scope),"Invalid backup identity");
 }
 function timestamp(value){
  insist(typeof value==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value,"Invalid backup timestamp");
  return value;
 }
 function exactKeys(obj,keys){return record(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>own(obj,k))}
 function rawBytes(raw){
  insist(typeof raw==="string","Ledger must be the original JSON text");
  const bytes=encoder.encode(raw);
  insist(bytes.length>0&&bytes.length<=MAX_BYTES,"Ledger size outside supported bounds");
  insist(decoder.decode(bytes)===raw,"Ledger is not losslessly representable as UTF-8");
  const ledger=JSON.parse(raw);
  insist(record(ledger)&&typeof ledger.version==="number"&&Number.isFinite(ledger.version)&&ledger.version>0,"Invalid ledger schema identifier");
  for(const k of ["periods","movements","debts"])insist(Array.isArray(ledger[k])&&ledger[k].every(record),"Invalid ledger collection: "+k);
  // Preserve unknown fields, formatting, historical amounts and IDs exactly.
  // This is structural backup validation, not proof of financial correctness.
  return {bytes,ledger};
 }
 function b64(bytes){let s="";for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s)}
 function unb64(s,max){
  insist(typeof s==="string"&&s.length<=Math.ceil(max/3)*4&&s.length%4===0&&/^[A-Za-z0-9+/]*={0,2}$/.test(s),"Invalid backup encoding");
  const bytes=Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  insist(bytes.length<=max&&b64(bytes)===s,"Invalid backup encoding");return bytes;
 }
 function provider(c){insist(c?.subtle&&typeof c.getRandomValues==="function","Web Crypto required");return c}
 function passwordBytes(password){
  insist(typeof password==="string"&&[...password].length>=16&&password.length<=1024,"Backup passphrase must contain 16–1024 characters");
  return encoder.encode(password);
 }
 async function key(c,password,salt){
  const secret=passwordBytes(password);
  try{const base=await c.subtle.importKey("raw",secret,"PBKDF2",false,["deriveKey"]);
   return await c.subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",salt,iterations:ITERATIONS},base,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
  }finally{secret.fill(0)}
 }
 function metadata(h){
  // Fixed order and authenticated, including profile/scope and format version.
  return {format:h.format,version:h.version,profile:h.profile,scope:h.scope,createdAt:h.createdAt,kind:h.kind,kdf:h.kdf,cipher:h.cipher};
 }
 function header(e){
  insist(exactKeys(e,["format","version","profile","scope","createdAt","kind","kdf","cipher","ciphertext"])&&e.format===FORMAT&&e.version===VERSION,"Unsupported backup format");
  identity(e.profile,e.scope);timestamp(e.createdAt);
  insist(["automatic","pre-update","manual"].includes(e.kind),"Invalid backup kind");
  insist(exactKeys(e.kdf,["name","hash","iterations","salt"])&&e.kdf.name==="PBKDF2"&&e.kdf.hash==="SHA-256"&&e.kdf.iterations===ITERATIONS,"Unsupported key derivation");
  insist(exactKeys(e.cipher,["name","iv","tagLength"])&&e.cipher.name==="AES-GCM"&&e.cipher.tagLength===128,"Unsupported encryption");
  const salt=unb64(e.kdf.salt,16),iv=unb64(e.cipher.iv,12),ciphertext=unb64(e.ciphertext,MAX_BYTES+16);
  insist(salt.length===16&&iv.length===12&&ciphertext.length>16,"Invalid encrypted payload");
  // Reconstruct nested properties in canonical order rather than trusting parsed order.
  const h={...metadata(e),kdf:{name:"PBKDF2",hash:"SHA-256",iterations:ITERATIONS,salt:e.kdf.salt},cipher:{name:"AES-GCM",iv:e.cipher.iv,tagLength:128}};
  return {h,salt,iv,ciphertext};
 }
 async function seal({raw,password,profile,scope,kind="manual",createdAt=new Date().toISOString(),crypto=globalThis.crypto}){
  identity(profile,scope);timestamp(createdAt);insist(["automatic","pre-update","manual"].includes(kind),"Invalid backup kind");
  const c=provider(crypto),{bytes}=rawBytes(raw);
  const salt=c.getRandomValues(new Uint8Array(16)),iv=c.getRandomValues(new Uint8Array(12));
  const h={format:FORMAT,version:VERSION,profile,scope,createdAt,kind,kdf:{name:"PBKDF2",hash:"SHA-256",iterations:ITERATIONS,salt:b64(salt)},cipher:{name:"AES-GCM",iv:b64(iv),tagLength:128}};
  try{const k=await key(c,password,salt);
   const encrypted=await c.subtle.encrypt({name:"AES-GCM",iv,additionalData:encoder.encode(JSON.stringify(h)),tagLength:128},k,bytes);
   return {...h,ciphertext:b64(new Uint8Array(encrypted))};
  }finally{bytes.fill(0)}
 }
 async function open({envelope,password,profile,scope,crypto=globalThis.crypto}){
  identity(profile,scope);
  const {h,salt,iv,ciphertext}=header(envelope);
  insist(h.profile===profile&&h.scope===scope,"Backup belongs to another profile or environment");
  const c=provider(crypto),k=await key(c,password,salt);
  let bytes;
  try{bytes=new Uint8Array(await c.subtle.decrypt({name:"AES-GCM",iv,additionalData:encoder.encode(JSON.stringify(h)),tagLength:128},k,ciphertext))}
  catch{throw Error("Wrong passphrase or damaged backup")}
  try{const raw=decoder.decode(bytes),{ledger}=rawBytes(raw);return {raw,schema:ledger.version,counts:{periods:ledger.periods.length,movements:ledger.movements.length,debts:ledger.debts.length},metadata:h}}
  finally{bytes.fill(0)}
 }
 return Object.freeze({FORMAT,VERSION,MAX_BYTES,seal,open});
});
