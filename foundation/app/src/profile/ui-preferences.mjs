// Lab-only, device-local UI preferences; separate from financial ledger.
import {createProfileContext} from "./profile-context.mjs";
const OPTIONAL=["debts","shared","capital","projects","future"];
const check=(v,msg)=>{if(!v)throw Error(msg)};
const req=r=>new Promise((res,rej)=>{r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
function valid(p,profile){
 check(p&&p.profile===profile&&p.scope==="lab"&&Number.isSafeInteger(p.generation)&&p.generation>=0,"Invalid preferences identity");
 check(p.theme===undefined||["light","dark"].includes(p.theme),"Invalid theme");
 check(p.displayCurrency===undefined||["CRC","USD"].includes(p.displayCurrency),"Invalid currency");
 check(p.modules&&typeof p.modules==="object"&&!Array.isArray(p.modules)&&Object.entries(p.modules).every(([k,v])=>OPTIONAL.includes(k)&&typeof v==="boolean"),"Invalid modules");
 return p;
}
export async function openProfilePreferences({profile,authorize,indexedDB=globalThis.indexedDB}={}){
 check(typeof authorize==="function","Authorization required");
 async function auth(){const actor=await authorize();check(actor?.profile===profile,"Profile authorization required");return createProfileContext({actor,scope:"lab"})}
 const context=await auth(),open=indexedDB.open(context.preferencesKey,1);
 open.onupgradeneeded=()=>open.result.createObjectStore("preferences");
 let blocked=false;
 const db=await new Promise((res,rej)=>{open.onblocked=()=>{blocked=true;rej(Error("Preferences database blocked"))};open.onerror=()=>rej(open.error);open.onsuccess=()=>blocked?open.result.close():res(open.result)});
 let closed=false;function close(){closed=true;db.close()}db.onversionchange=close;
 async function transact(patch,generation){
  await auth();check(!closed,"Preferences closed");
  const tx=db.transaction("preferences",patch?"readwrite":"readonly"),store=tx.objectStore("preferences");
  const end=new Promise((res,rej)=>{tx.oncomplete=res;tx.onabort=()=>rej(tx.error||Error("Preferences transaction aborted"))});end.catch(()=>{});
  try{
   const old=valid((await req(store.get("ui")))??{profile,scope:"lab",generation:0,modules:{}},profile);
   let result=old;
   if(patch){
    check(old.generation===generation&&generation<Number.MAX_SAFE_INTEGER,"Preferences changed; reload");
    check(patch&&Object.keys(patch).length>0&&Object.keys(patch).every(k=>["theme","displayCurrency","modules"].includes(k)),"Unsupported preference");
    check(!Object.hasOwn(patch,"theme")||["light","dark"].includes(patch.theme),"Invalid theme");
    check(!Object.hasOwn(patch,"displayCurrency")||["CRC","USD"].includes(patch.displayCurrency),"Invalid currency");
    if(Object.hasOwn(patch,"modules"))check(patch.modules&&typeof patch.modules==="object"&&!Array.isArray(patch.modules)&&Object.entries(patch.modules).every(([k,v])=>OPTIONAL.includes(k)&&typeof v==="boolean"),"Invalid modules");
    result=valid({...old,...patch,modules:{...old.modules,...patch.modules},generation:old.generation+1},profile);
    await req(store.put(result,"ui"));
   }
   await end;await auth();check(!closed,"Preferences closed");return structuredClone(result);
  }catch(e){try{tx.abort()}catch{}await end.catch(()=>{});throw e}
 }
 return Object.freeze({load:()=>transact(),update:({patch,expectedGeneration})=>transact(structuredClone(patch),expectedGeneration),close});
}
