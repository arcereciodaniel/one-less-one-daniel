// Explicit synthetic Lab startup. No automatic mount, fixture import, live
// provider activation or production routing. The host supplies verified origin.
import {createLabApplication} from "../service/lab-application.mjs";
import {mountProfileUI} from "./profile-ui.mjs";
const check=(v,msg)=>{if(!v)throw Error(msg)};
const mounts=new WeakSet();
export async function startAuthenticatedLab({document,origin,productionOrigin,profile,asOf,password,mode,backup,indexedDB,fetcher=globalThis.fetch,confirmation,sessionClock}={}){
 check(confirmation==="start-synthetic-lab-only"&&document?.location?.origin===origin&&["daniel","glory"].includes(profile)&&["create","unlock"].includes(mode),"Explicit synthetic Lab startup required");
 const root=document.querySelector("#olo-profile-lab");
 check(root&&!mounts.has(root),"Lab shell missing or already mounted");
 check(typeof fetcher==="function","Same-origin fetch required");
 mounts.add(root);
 let app,ui;
 async function authorize(){
  const r=await fetcher(origin+"/auth/session",{method:"GET",headers:{"X-OLO-Session-Policy":"strict-encrypted-lab"},credentials:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000)});
  if(!r.ok)return null;
  const reader=r.body?.getReader();check(reader,"Session response missing");
  let size=0;const chunks=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096){await reader.cancel();throw Error("Session response exceeds limit")}chunks.push(value)}}finally{reader.releaseLock()}
  const bytes=new Uint8Array(size);let off=0;for(const c of chunks){bytes.set(c,off);off+=c.byteLength}
  const actor=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  check(actor?.profile===profile&&typeof actor.sessionBinding==="string"&&/^[a-f0-9]{64}$/.test(actor.sessionBinding)&&Number.isSafeInteger(actor.expiresAt),"Lab authorization required");
  return {profile:actor.profile,sessionBinding:actor.sessionBinding,expiresAt:actor.expiresAt,scopes:["lab"]};
 }
 try{
  app=await createLabApplication({origin,productionOrigin,profile,scope:"lab",authorize,indexedDB,fetcher,backup,sessionPolicy:"strict-encrypted-lab",...(sessionClock?{sessionClock}:{}),deviceLifecycle:{document,window:document.defaultView},encryptedCache:{mode,password,confirmation:"synthetic-lab-only"}});
  ui=await mountProfileUI({document,app,profile,authorize,asOf,indexedDB,security:{logout:async()=>{
   const r=await fetcher(origin+"/auth/logout",{method:"POST",credentials:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000)});
   check(r.ok,"Server logout not confirmed");
  }}});
  return Object.freeze({app,ui,lock:()=>ui.lock()});
 }catch(e){app?.lock();mounts.delete(root);throw e}
}
