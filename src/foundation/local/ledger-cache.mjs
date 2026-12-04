// F2.4: isolated IndexedDB cache and durable pending snapshot.
 // No direct network, credentials, migration or production integration.
import {unlockLabVault} from "./encrypted-vault.mjs";
import {openEncryptedLabStore} from "./encrypted-ledger-store.mjs";
const LIMIT=2*1024*1024, enc=new TextEncoder();
const ensure=(ok,msg)=>{if(!ok)throw Error(msg)};
const validRevision=n=>Number.isSafeInteger(n)&&n>=0;
const validId=s=>typeof s==="string"&&/^[a-zA-Z0-9_-]{16,80}$/.test(s);
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
function validRaw(raw){
 ensure(typeof raw==="string"&&raw.length<=LIMIT&&enc.encode(raw).length<=LIMIT&&new TextDecoder("utf-8",{fatal:true}).decode(enc.encode(raw))===raw,"Invalid snapshot encoding or size");
 let data;try{data=JSON.parse(raw)}catch{throw Error("Invalid snapshot JSON")}
 ensure(obj(data)&&data.version===6.2&&["periods","movements","debts"].every(k=>Array.isArray(data[k])&&data[k].every(obj)),"Unsupported snapshot");
 return raw;
}
async function digest(raw){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(raw))),x=>x.toString(16).padStart(2,"0")).join("")}
const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||Error("IndexedDB request failed"))});
function done(tx){return new Promise((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error||Error("IndexedDB transaction aborted"));tx.onerror=()=>{ /* onabort supplies terminal failure */ };})}

function validateStateFor(s,profile,scope,allowArchive){
  ensure(obj(s)&&s.profile===profile&&s.scope===scope&&s.format===1&&validRevision(s.revision)&&validRevision(s.generation),"Local cache identity or structure mismatch");
  ensure(s.revision===0?s.confirmed===null&&s.digest===null:typeof s.confirmed==="string"&&/^[a-f0-9]{64}$/.test(s.digest),"Invalid confirmed snapshot");
  ensure(s.pending===null||obj(s.pending)&&validId(s.pending.id)&&s.pending.parent===s.revision&&typeof s.pending.raw==="string"&&/^[a-f0-9]{64}$/.test(s.pending.digest)&&typeof s.pending.inFlight==="boolean","Invalid pending snapshot");
  ensure(s.queued==null||obj(s.queued)&&s.pending?.inFlight===true&&validId(s.queued.id)&&s.queued.id!==s.pending.id&&typeof s.queued.raw==="string"&&/^[a-f0-9]{64}$/.test(s.queued.digest),"Invalid queued draft");
  if(s.reconciliationArchive!==undefined){
   const a=s.reconciliationArchive;
   ensure(allowArchive&&obj(a)&&a.format===1&&validRevision(a.generation)&&a.generation<s.generation&&validRevision(a.revision)&&a.revision>0&&a.revision<s.revision&&typeof a.confirmed==="string"&&/^[a-f0-9]{64}$/.test(a.digest)&&obj(a.pending)&&a.pending.parent===a.revision&&a.pending.inFlight===false&&validId(a.pending.id)&&typeof a.pending.raw==="string"&&/^[a-f0-9]{64}$/.test(a.pending.digest),"Invalid reconciliation archive");
  }
  return s;
 }

async function verifyStateBytes(s){
  if(s.confirmed!==null){validRaw(s.confirmed);ensure(await digest(s.confirmed)===s.digest,"Confirmed cache integrity failure")}
  if(s.pending){validRaw(s.pending.raw);ensure(await digest(s.pending.raw)===s.pending.digest,"Pending cache integrity failure")}
  if(s.queued){validRaw(s.queued.raw);ensure(await digest(s.queued.raw)===s.queued.digest,"Queued cache integrity failure")}
  if(s.reconciliationArchive){
   const a=s.reconciliationArchive;validRaw(a.confirmed);validRaw(a.pending.raw);
   ensure(await digest(a.confirmed)===a.digest&&await digest(a.pending.raw)===a.pending.digest,"Reconciliation archive integrity failure");
  }
  return s;
 }

// A complete encrypted recovery package is distinct from the existing
// ledger-only export. No provider, live restore or independent-storage claim.
const BUNDLE_LIMIT=10*1024*1024;
function bundleId(profile,sha){return "olo-"+profile+"-lab-"+sha+".olo-device-recovery.json"}
export async function inspectLabRecoveryBundle({file,password,profile,expectedId}={}){
 ensure(["daniel","glory"].includes(profile)&&typeof expectedId==="string","Explicit Lab recovery identity required");
 ensure(file&&file.name===expectedId&&Number.isSafeInteger(file.size)&&file.size>0&&file.size<=BUNDLE_LIMIT&&typeof file.arrayBuffer==="function","Invalid recovery file");
 const bytes=await file.arrayBuffer();ensure(bytes.byteLength===file.size,"Recovery file size changed");
 const text=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
 ensure(enc.encode(text).length===bytes.byteLength,"Invalid recovery encoding");
 const sha=await digest(text);ensure(expectedId===bundleId(profile,sha),"Recovery file digest mismatch");
 let e;try{e=JSON.parse(text)}catch{throw Error("Invalid recovery package")}
 ensure(obj(e)&&validRevision(e.generation)&&e.scope==="lab"&&e.profile===profile,"Invalid recovery identity");
 const vault=await unlockLabVault({profile,scope:"lab",password,salt:e.salt});
 try{
  const state=await verifyStateBytes(validateStateFor(await vault.open(e,{expectedGeneration:e.generation}),profile,"lab",true));
  return {state,receipt:{id:expectedId,sha256:sha,profile,scope:"lab",generation:state.generation,revision:state.revision,pending:!!state.pending,queued:!!state.queued,archive:!!state.reconciliationArchive,verified:true,independent:false,restoreAllowed:false}};
 }finally{vault.lock()}
}
// Restore only into a content-addressed, read-only rehearsal namespace.
// No active cache, transport or legacy storage is accessed.
export async function rehearseLabRecovery({file,password,profile,expectedId,rehearsalPassword,indexedDB,authorize,confirmation,review}={}){
 ensure(confirmation==="restore-synthetic-rehearsal-only"&&typeof authorize==="function"&&typeof review==="function","Explicit synthetic recovery rehearsal required");
 ensure(typeof rehearsalPassword==="string"&&rehearsalPassword!==password,"Separate rehearsal password required");
 async function authorized(){
  const actor=await authorize();
  ensure(actor?.profile===profile&&Array.isArray(actor.scopes)&&actor.scopes.includes("lab"),"Recovery authorization required");
 }
 await authorized();
 const source=await inspectLabRecoveryBundle({file,password,profile,expectedId});
 await authorized();
 const options={profile,scope:"lab",password:rehearsalPassword,indexedDB,rehearsalId:source.receipt.sha256};
 const created=await openEncryptedLabStore({...options,mode:"create",initialState:source.state});
 try{ensure(JSON.stringify(await created.load())===JSON.stringify(source.state),"Rehearsal write mismatch")}finally{created.close()}
 await authorized();
 const reopened=await openEncryptedLabStore({...options,mode:"unlock"});
 try{
  const recovered=await verifyStateBytes(validateStateFor(await reopened.load(),profile,"lab",true));
  ensure(JSON.stringify(recovered)===JSON.stringify(source.state),"Rehearsal read-back mismatch");
  const result=await review(structuredClone(recovered));
  await authorized();
  return {status:"rehearsal_verified",receipt:{...source.receipt,exactState:true,isolated:true,restoreAllowed:false,uploadAllowed:false},review:result};
 }finally{reopened.close()}
}
export async function openLocalLedger({profile,scope,indexedDB=globalThis.indexedDB,encrypted}={}){
 ensure(["daniel","glory"].includes(profile)&&["production","lab"].includes(scope),"Invalid local identity");
 ensure(indexedDB&&typeof indexedDB.open==="function","IndexedDB unavailable");
 const initial=()=>({profile,scope,format:1,revision:0,generation:0,confirmed:null,digest:null,pending:null});
 let encryptedStore,db;
 if(encrypted!==undefined){
  ensure(scope==="lab"&&obj(encrypted)&&encrypted.confirmation==="synthetic-lab-only"&&["create","unlock"].includes(encrypted.mode),"Explicit encrypted Lab rehearsal required");
  encryptedStore=await openEncryptedLabStore({profile,scope,indexedDB,password:encrypted.password,mode:encrypted.mode,...(encrypted.mode==="create"?{initialState:initial()}:{})});
 }else{
 const name="olo-foundation-cache-v1-"+profile+"-"+scope;
 const opening=indexedDB.open(name,1);
 let rejected=false;
 opening.onupgradeneeded=()=>{const db=opening.result;db.createObjectStore("state")};
 db=await new Promise((resolve,reject)=>{
  opening.onblocked=()=>{rejected=true;reject(Error("IndexedDB blocked by another tab"))};
  opening.onerror=()=>reject(opening.error||Error("IndexedDB unavailable"));
  opening.onsuccess=()=>{if(rejected)opening.result.close();else resolve(opening.result)};
 });
 }
 let closed=false;
 function close(){closed=true;if(encryptedStore)encryptedStore.close();else db.close()}
 if(db)db.onversionchange=close;
 const validateState=s=>validateStateFor(s,profile,scope,!!encryptedStore);
 // All state changes read and write within one IndexedDB transaction.
 // No asynchronous crypto/network operation inside a transaction.
 async function transact(mode,fn){
  ensure(!closed,"Local cache closed");
  if(encryptedStore){
   const s=await verifyState(validateState(await encryptedStore.load()));
   ensure(!closed,"Local cache closed");
   const change=fn(s);
   if(mode==="readwrite"&&change!==undefined){
    await verifyState(validateState(change));
    ensure(!closed,"Local cache closed");
    await encryptedStore.compareAndSwap({expectedGeneration:s.generation,state:change});
   }
   ensure(!closed,"Local cache closed");
   return change===undefined?s:change;
  }
  const tx=db.transaction("state",mode),end=done(tx);end.catch(()=>{});
  const store=tx.objectStore("state");
  try{
   const value=await req(store.get("ledger"));
   const s=value===undefined?initial():validateState(value);
   const change=fn(s);
   if(mode==="readwrite"&&change!==undefined)await req(store.put(validateState(change),"ledger"));
   await end;
   return change===undefined?s:change;
  }catch(e){try{tx.abort()}catch{}await end.catch(()=>{});throw e}
 }
 const verifyState=verifyStateBytes;
 async function load(){return verifyState(await transact("readonly",x=>x))}
 const next=s=>{ensure(s.generation<Number.MAX_SAFE_INTEGER,"Generation exhausted");return s.generation+1};
 function expected(s,g){ensure(validRevision(g)&&s.generation===g,"Local state changed; reload before editing")}
 // Seed/refresh only when no pending local edits. Never overwrite a conflict.
 async function acceptRemote({raw,revision,sha256,expectedGeneration}){
  validRaw(raw);ensure(validRevision(revision)&&revision>0&&await digest(raw)===sha256,"Remote snapshot integrity failure");
  return transact("readwrite",s=>{
   expected(s,expectedGeneration);ensure(!s.pending,"Unsynced local data");
   ensure(revision>=s.revision,"Stale remote revision");
   if(revision===s.revision){ensure(sha256===s.digest&&raw===s.confirmed,"Revision content mismatch");return undefined}
   return {...s,confirmed:raw,digest:sha256,revision,generation:next(s)};
  });
 }
 // One queued full snapshot (initial transport); not a per-movement sync engine.
 // A not-yet-sent draft can be replaced only with explicit CAS generation.
 // Once claimed for upload it is immutable until acknowledged.
 async function stage({raw,operationId,expectedGeneration}){
  validRaw(raw);ensure(validId(operationId),"Invalid operation ID");const sha=await digest(raw);
  return transact("readwrite",s=>{
   expected(s,expectedGeneration);
   ensure(!s.pending?.inFlight,"Pending upload must be resolved first");
   ensure(!s.pending||s.pending.id!==operationId||s.pending.raw===raw,"Operation ID already used for different data");
   if(s.pending?.id===operationId)return undefined;
   return {...s,pending:{id:operationId,parent:s.revision,raw,digest:sha,inFlight:false},generation:next(s)};
  });
 }
 // A cumulative draft can be edited while the earlier upload is immutable.
 // Caller must base edits on queued.raw (or pending.raw when no queued draft).
 async function stageNext({raw,operationId,expectedGeneration}){
  validRaw(raw);ensure(validId(operationId),"Invalid operation ID");const sha=await digest(raw);
  return transact("readwrite",s=>{
   expected(s,expectedGeneration);
   ensure(s.pending?.inFlight===true,"No in-flight upload");
   ensure(operationId!==s.pending.id,"Operation ID already in flight");
   if(s.queued?.id===operationId){ensure(s.queued.raw===raw,"Operation ID already used for different data");return undefined}
   return {...s,queued:{id:operationId,raw,digest:sha},generation:next(s)};
  });
 }
 async function claim({operationId,expectedGeneration}){
  return transact("readwrite",s=>{
   expected(s,expectedGeneration);ensure(s.pending?.id===operationId,"Pending operation not found");
   if(s.pending.inFlight)return undefined;
   return {...s,pending:{...s.pending,inFlight:true},generation:next(s)};
  });
 }
 // Call ONLY after verified server read-back. Retain local data if mismatch.
 async function acknowledge({operationId,revision,sha256,expectedGeneration}){
  const snapshot=await load(),p=snapshot.pending;
  expected(snapshot,expectedGeneration);
  ensure(p?.inFlight&&p.id===operationId&&revision===p.parent+1&&sha256===p.digest,"Acknowledgement mismatch");
  return transact("readwrite",s=>{
   expected(s,expectedGeneration);
   ensure(s.pending?.id===operationId&&s.pending.inFlight&&s.pending.digest===sha256&&s.pending.raw===p.raw,"Pending operation changed");
   return {...s,confirmed:p.raw,digest:p.digest,revision,pending:s.queued?{...s.queued,parent:revision,inFlight:false}:null,queued:null,generation:next(s)};
  });
 }
 // Only an unclaimed local snapshot can be superseded. Claimed operations
 // need authoritative server receipt resolution first. One archive slot;
 // no deletion path until independent archive backup is implemented.
 async function stageReconciliation({remote,raw,operationId,expectedGeneration,expectedPendingId,expectedPendingDigest,proposedDigest}={}){
  ensure(encryptedStore&&scope==="lab","Encrypted Lab reconciliation required");
  validRaw(remote?.raw);validRaw(raw);
  ensure(validRevision(remote.revision)&&remote.revision>0&&await digest(remote.raw)===remote.sha256,"Remote snapshot integrity failure");
  ensure(validId(operationId)&&operationId!==expectedPendingId&&await digest(raw)===proposedDigest,"Reconciliation proposal integrity failure");
  return transact("readwrite",s=>{
   expected(s,expectedGeneration);
   ensure(s.confirmed!==null&&s.pending&&s.pending.inFlight===false&&!s.queued&&s.pending.id===expectedPendingId&&s.pending.digest===expectedPendingDigest,"Pending receipt unresolved or local state changed");
   ensure(!s.reconciliationArchive,"Reconciliation archive occupied");
   ensure(remote.revision>s.revision,"Newer remote revision required");
   const reconciliationArchive={format:1,generation:s.generation,revision:s.revision,confirmed:s.confirmed,digest:s.digest,pending:structuredClone(s.pending)};
   return {...s,confirmed:remote.raw,digest:remote.sha256,revision:remote.revision,pending:{id:operationId,parent:remote.revision,raw,digest:proposedDigest,inFlight:false},queued:null,reconciliationArchive,generation:next(s)};
  });
 }
 // The verified immutable slot is occupied by another operation. Preserve
 // the original bytes and ID; do not clear a queued cumulative draft.
 async function releaseSuperseded({evidence,expectedGeneration}={}){
  ensure(encryptedStore&&scope==="lab","Encrypted Lab recovery required");
  return transact("readwrite",s=>{
   expected(s,expectedGeneration);
   const p=s.pending;
   ensure(p?.inFlight&&!s.queued&&evidence?.status==="superseded"&&evidence.operationId===p.id&&evidence.parent===p.parent&&evidence.digest===p.digest&&evidence.occupiedRevision===p.parent+1&&validRevision(evidence.headRevision)&&evidence.headRevision>=evidence.occupiedRevision&&typeof evidence.occupiedDigest==="string"&&/^[a-f0-9]{64}$/.test(evidence.occupiedDigest),"Superseded receipt mismatch or queued draft");
   return {...s,pending:{...p,inFlight:false},generation:next(s)};
  });
 }
 async function prepareRecoveryBundle({password,expectedGeneration}={}){
  ensure(encryptedStore&&scope==="lab","Encrypted Lab recovery required");
  const snapshot=await load();expected(snapshot,expectedGeneration);
  ensure(snapshot.confirmed!==null||snapshot.pending,"Empty device recovery");
  const vault=await unlockLabVault({profile,scope,password});
  let text;
  try{text=JSON.stringify(await vault.seal(snapshot))}finally{vault.lock()}
  ensure(enc.encode(text).length<=BUNDLE_LIMIT,"Recovery package exceeds limits");
  const sha=await digest(text),latest=await load();
  expected(latest,expectedGeneration);ensure(JSON.stringify(latest)===JSON.stringify(snapshot),"Local state changed");
  return {id:bundleId(profile,sha),text,sha256:sha,generation:expectedGeneration,verified:false,independent:false,restoreAllowed:false};
 }
 async function verifyRecoveryBundle({file,password,expectedId,expectedGeneration}={}){
  ensure(encryptedStore&&scope==="lab","Encrypted Lab recovery required");
  const snapshot=await load();expected(snapshot,expectedGeneration);
  const result=await inspectLabRecoveryBundle({file,password,profile,expectedId});
  ensure(JSON.stringify(snapshot)===JSON.stringify(result.state),"Recovery file differs from complete device state");
  const latest=await load();expected(latest,expectedGeneration);
  ensure(JSON.stringify(latest)===JSON.stringify(snapshot),"Local state changed");
  return result.receipt;
 }
 return Object.freeze({load,acceptRemote,stage,stageNext,claim,acknowledge,stageReconciliation,releaseSuperseded,prepareRecoveryBundle,verifyRecoveryBundle,close});
}
