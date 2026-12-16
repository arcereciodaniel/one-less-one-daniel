// Real Lab authentication-only pilot. No financial endpoints, writes or production bindings.
import {createGoogleAuth} from "../auth/google-auth.mjs";
import {authStore} from "../auth/auth-store.mjs";
const labOrigin="https://olo-foundation-lab.one-less-one-rastro.workers.dev";
const labHeaders={"Cache-Control":"no-store, private","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://accounts.google.com; style-src 'unsafe-inline'"};
const labReply=(status,body)=>new Response(body,{status,headers:{...labHeaders,"Content-Type":"text/plain; charset=utf-8"}});
const labHTML=actor=>new Response('<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>One Less One Lab</title><style>body{font:16px system-ui;max-width:420px;margin:12vh auto;padding:24px;color:#202020;background:#fff}h1{font-size:26px}p{line-height:1.5}input,button{box-sizing:border-box;width:100%;font:inherit;padding:12px;margin:8px 0;border:1px solid #aaa;border-radius:6px}button{background:#222;color:white}small{color:#666}</style><h1>One Less One · Lab</h1><p>Prueba exclusiva de autenticación. Sin operaciones financieras.</p>'+(actor?'<p>Sesión de '+(actor.profile==='glory'?'Gloriana':'Daniel')+' verificada.</p><form method="post" action="/auth/logout"><button>Cerrar sesión</button></form>':'<form method="post" action="/auth/google/start"><label for="key">Clave temporal de diagnóstico</label><input id="key" type="password" name="key" autocomplete="off" required minlength="64" maxlength="64"><button>Continuar con Google</button></form>')+'<small>Entorno de pruebas · Sin datos reales</small>',{headers:{...labHeaders,"Referrer-Policy":"same-origin","Content-Type":"text/html; charset=utf-8"}});
async function labReadKey(request){
 if(!/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get("content-type")||""))return null;
 const reader=request.body?.getReader();if(!reader)return null;
 let bytes=0,body="";const decoder=new TextDecoder("utf-8",{fatal:true});
 try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>256){await reader.cancel();return null}body+=decoder.decode(value,{stream:true})}body+=decoder.decode()}finally{reader.releaseLock()}
 const params=new URLSearchParams(body);return [...params].length===1?params.get("key"):null;
}
async function labMatches(expected,provided){
 if(typeof expected!=="string"||!/^[0-9a-f]{64}$/.test(expected)||typeof provided!=="string"||!/^[0-9a-f]{64}$/.test(provided))return false;
 const enc=new TextEncoder(),msg=enc.encode("olo-lab-auth-start-v1"),alg={name:"HMAC",hash:"SHA-256"};
 const a=await crypto.subtle.importKey("raw",enc.encode(expected),alg,false,["sign"]);
 const b=await crypto.subtle.importKey("raw",enc.encode(provided),alg,false,["verify"]);
 return crypto.subtle.verify("HMAC",b,await crypto.subtle.sign("HMAC",a,msg),msg);
}
// Cloudflare compatibility: manual never follows redirects; reject non-2xx explicitly.
async function labProviderFetch(fetcher,url,options){
 const response=await fetcher(url,{...options,redirect:"manual"});
 if(!response.ok||response.status<200||response.status>=300||response.redirected)throw Error("Identity provider response rejected");
 return response;
}
export function createRealLabAuthOnly({fetcher=fetch,clock}={}){
 return {async fetch(request,env){
  try{
   const u=new URL(request.url);
   if(u.origin!==labOrigin)return labReply(404,"Not found");
   const route=u.pathname,method=request.method;
   const permitted=(route==="/"&&method==="GET")||(route==="/auth/google/start"&&method==="POST")||(route==="/auth/google/callback"&&method==="GET")||(route==="/auth/session"&&method==="GET")||(route==="/auth/logout"&&method==="POST");
   if(!permitted||(route!=="/auth/google/callback"&&u.search))return labReply(404,"Not found");
   if(!env||Object.keys(env).some(k=>/PRODUCTION/i.test(k)))return labReply(503,"Lab no disponible");
   const dual=env.OLO_LAB_AUTH_MODE==="dual-profile";
   if((env.OLO_LAB_AUTH_MODE!==undefined&&!dual)||(!dual&&env.OLO_GOOGLE_SUB_GLORY!==undefined))return labReply(503,"Lab no disponible");
   if(route==="/auth/google/start"){
    if(request.headers.get("origin")!==labOrigin||!(await labMatches(env.OLO_LAB_DIAGNOSTIC_TOKEN,await labReadKey(request))))return labReply(403,"Acceso no autorizado");
   }
   const db=env.OLO_AUTH_LAB;
   if(!db||db===env.OLO_DANIEL_LAB||db===env.OLO_GLORY_LAB)return labReply(503,"Lab no disponible");
   const identity=await db.prepare("SELECT environment,storage_schema FROM olo_auth_identity WHERE singleton=1").first();
   if(identity?.environment!=="lab"||identity.storage_schema!==1)return labReply(503,"Lab no disponible");
   const auth=createGoogleAuth({origin:labOrigin,clientId:env.OLO_GOOGLE_CLIENT_ID,clientSecret:env.OLO_GOOGLE_CLIENT_SECRET,subjects:{daniel:env.OLO_GOOGLE_SUB_DANIEL,...(dual?{glory:env.OLO_GOOGLE_SUB_GLORY}:{})},allowDanielOnly:!dual,store:authStore(db),fetcher:(url,options)=>labProviderFetch(fetcher,url,options),...(clock?{clock}:{})});
   if(route==="/")return labHTML(await auth.authenticate(request));
   // The password form is consumed above; auth receives only the headers.
   if(route==="/auth/google/start")return auth.handle(new Request(request.url,{method,headers:request.headers}));
   const response=await auth.handle(request);
   if(route==="/auth/logout"&&response.status===200){
    const headers=new Headers(response.headers);headers.set("Location",labOrigin+"/");return new Response(null,{status:303,headers});
   }
   return response;
  }catch{return labReply(503,"Lab no disponible")}
 }};
}
export default createRealLabAuthOnly();
