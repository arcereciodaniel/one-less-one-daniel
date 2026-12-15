// Composition boundary for isolated Lab rehearsal. Intentionally NO default
// Worker export, route, deployment credentials or production binding.
import {createGoogleAuth} from "../auth/google-auth.mjs";
import {authStore} from "../auth/auth-store.mjs";
import {createLedgerApi} from "../d1/ledger-api.mjs";
const headers={"Cache-Control":"no-store, private","Content-Type":"application/json; charset=utf-8","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'"};
const reply=(status,error)=>new Response(JSON.stringify({error}),{status,headers});
const authRoutes=new Set(["/auth/google/start","/auth/google/callback","/auth/session","/auth/logout"]);
const check=(ok)=>{if(!ok)throw Error("Lab configuration not verified")};
export async function createLabRuntime({origin,productionOrigin,env,clientId,clientSecret,subjects,allowDanielOnly=false,fetcher=fetch,clock}={}){
 const u=new URL(origin),p=new URL(productionOrigin);
 check(u.protocol==="https:"&&p.protocol==="https:"&&u.origin===origin&&p.origin===productionOrigin&&u.origin!==p.origin&&u.hostname!==p.hostname);
 check(env?.OLO_RUNTIME_MODE==="lab-only"&&env.OLO_ENABLE_LAB_WRITES==="explicitly-enabled");
 // Never construct a runtime with production database bindings, even unused.
 check(!Object.keys(env).some(k=>/PRODUCTION/i.test(k)));
 const authDb=env.OLO_AUTH_LAB,daniel=env.OLO_DANIEL_LAB,glory=env.OLO_GLORY_LAB;
 check(authDb&&daniel&&glory&&new Set([authDb,daniel,glory]).size===3);
 const bindings=Object.freeze({OLO_DANIEL_LAB:daniel,OLO_GLORY_LAB:glory});
 async function preflight(){
  const a=await authDb.prepare("SELECT environment,storage_schema FROM olo_auth_identity WHERE singleton=1").first();
  check(a?.environment==="lab"&&a.storage_schema===1);
  for(const [profile,db] of [["daniel",daniel],["glory",glory]]){
   const i=await db.prepare("SELECT profile,environment,storage_schema FROM olo_database_identity WHERE singleton=1").first();
   check(i?.profile===profile&&i.environment==="lab"&&i.storage_schema===1);
  }
 }
 await preflight();
 const auth=createGoogleAuth({origin,clientId,clientSecret,subjects,allowDanielOnly,store:authStore(authDb),fetcher,...(clock?{clock}:{})});
 const api=createLedgerApi({origin,enableLabWrites:true,authenticate:async request=>{
  const binding=request.headers.get("x-olo-session-binding");
  const actor=await auth.authenticate(request,{strict:binding!==null});
  if(binding!==null&&(!/^[a-f0-9]{64}$/.test(binding)||actor?.sessionBinding!==binding))return null;
  return actor?{profile:actor.profile,scopes:["lab"]}:null;
 }});
 return Object.freeze({async fetch(request){
  try{
   const url=new URL(request.url);
   if(url.origin!==origin)return reply(404,"not_found");
   if(authRoutes.has(url.pathname)){
    await preflight();return auth.handle(request);
   }
   if(!["/api/v1/lab/ledger","/api/v1/lab/ledger/receipt"].includes(url.pathname)||url.search)return reply(404,"not_found");
   const expected=request.headers.get("x-olo-expected-profile");
   if(!["daniel","glory"].includes(expected))return reply(403,"profile_confirmation_required");
   await preflight();return api(request,bindings);
  }catch{return reply(503,"lab_configuration_unavailable")}
 }});
}
