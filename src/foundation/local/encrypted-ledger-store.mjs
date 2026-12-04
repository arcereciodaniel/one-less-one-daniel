// F5.3.2: independent encrypted IndexedDB store for synthetic Lab states.
// Deliberately separate from the legacy plaintext cache and all production keys.
import {unlockLabVault} from "./encrypted-vault.mjs";
const assert=(ok,msg)=>{if(!ok)throw Error(msg)};
const gen=n=>Number.isSafeInteger(n)&&n>=0;
const NAME="olo-foundation-encrypted-cache-v1-";
const MAX_RECORD=10*1024*1024;
function parse(raw){
 assert(typeof raw==="string"&&raw.length<=MAX_RECORD,"Invalid encrypted record");
 let e;try{e=JSON.parse(raw)}catch{throw Error("Invalid encrypted record")}
 assert(e&&typeof e==="object"&&gen(e.generation)&&typeof e.salt==="string","Invalid encrypted record");
 return e;
}
export async function openEncryptedLabStore({profile,scope,password,mode,indexedDB=globalThis.indexedDB,initialState,rehearsalId}={}){
 assert(["daniel","glory"].includes(profile)&&scope==="lab","Invalid Lab store identity");
 assert(["create","unlock"].includes(mode),"Explicit create or unlock required");
 assert(indexedDB&&typeof indexedDB.open==="function","IndexedDB unavailable");
 const rehearsal=rehearsalId!==undefined;
 if(rehearsal)assert(typeof rehearsalId==="string"&&/^[a-f0-9]{64}$/.test(rehearsalId),"Invalid recovery rehearsal identity");
 if(mode==="create")assert(rehearsal?gen(initialState?.generation):initialState?.generation===0,"Invalid initial generation");
 else assert(initialState===undefined,"Unlock cannot initialize");
 const request=indexedDB.open(rehearsal?"olo-foundation-recovery-rehearsal-v1-"+profile+"-"+rehearsalId:NAME+profile,1);
 let rejected=false;
 request.onupgradeneeded=()=>request.result.createObjectStore("vault");
 const db=await new Promise((resolve,reject)=>{
  request.onblocked=()=>{rejected=true;reject(Error("Encrypted store blocked"))};
  request.onerror=()=>reject(request.error||Error("Encrypted store unavailable"));
  request.onsuccess=()=>{if(rejected)request.result.close();else resolve(request.result)};
 });
 let closed=false,vault;
 const active=new Set();
 function close(){
  if(closed)return;closed=true;
  vault?.lock();
  for(const tx of active)try{tx.abort()}catch{}
  db.close();
 }
 db.onversionchange=close;
 function check(){assert(!closed,"Encrypted store closed")}
 // Crypto is deliberately outside transactions. The full original ciphertext
 // is compared inside the same read/write transaction before replacing it.
 function transaction(write,expected,replacement){
  check();
  return new Promise((resolve,reject)=>{
   const tx=db.transaction("vault",write?"readwrite":"readonly");
   active.add(tx);
   let result,problem;
   const finish=()=>active.delete(tx);
   tx.oncomplete=()=>{finish();if(closed)reject(Error("Encrypted store closed"));else resolve(result)};
   tx.onabort=()=>{finish();reject(problem||tx.error||Error("Encrypted store transaction aborted"))};
   tx.onerror=()=>{};
   const store=tx.objectStore("vault"),r=store.get("state");
   r.onsuccess=()=>{
    try{
     check();result=r.result;
     if(write){
      assert(result===expected,"Encrypted state changed; reload before editing");
      store.put(replacement,"state");
     }
    }catch(e){problem=e;try{tx.abort()}catch{}}
   };
  });
 }
 const read=()=>transaction(false);
 const write=(expected,replacement)=>transaction(true,expected,replacement);
 const decrypt=async raw=>{const e=parse(raw);const s=await vault.open(e,{expectedGeneration:e.generation});check();return s};
 try{
  const raw=await read();
  if(mode==="create"){
   assert(raw===undefined,"Encrypted state already exists; unlock instead");
   vault=await unlockLabVault({profile,scope,password});
   check();
   const e=await vault.seal(initialState);
   await write(undefined,JSON.stringify(e));
   const saved=await read();assert(saved===JSON.stringify(e),"Encrypted initialization changed");
   await decrypt(saved);
  }else{
   assert(raw!==undefined,"Encrypted state missing; recovery required");
   vault=await unlockLabVault({profile,scope,password,salt:parse(raw).salt});
   check();await decrypt(raw);
  }
 }catch(e){close();vault?.lock();throw e}
 async function load(){
  const raw=await read();assert(raw!==undefined,"Encrypted state missing; recovery required");
  return decrypt(raw);
 }
 async function compareAndSwap({expectedGeneration,state}={}){
  check();assert(!rehearsal,"Recovery rehearsal is read-only");assert(gen(expectedGeneration)&&expectedGeneration<Number.MAX_SAFE_INTEGER&&state?.generation===expectedGeneration+1,"Invalid next generation");
  const original=await read();assert(original!==undefined,"Encrypted state missing; recovery required");
  const current=await decrypt(original);
  assert(current.generation===expectedGeneration,"Encrypted state changed; reload before editing");
  const next=JSON.stringify(await vault.seal(state));
  await write(original,next);
  // Commit is the durable boundary; never claim the record is still latest
  // if another tab advanced it before the caller subsequently reloads.
  return {generation:expectedGeneration+1};
 }
 return Object.freeze({load,compareAndSwap,close});
}
