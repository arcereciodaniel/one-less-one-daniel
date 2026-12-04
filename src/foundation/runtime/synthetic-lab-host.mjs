// Integrated synthetic host. No Worker export, live DNS, credential lookup,
// deployment or production routes. All assets are checked before serving.
import {createLabRuntime} from "./lab-runtime.mjs";
const check=(v,msg)=>{if(!v)throw Error(msg)};
const hash=async text=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))),v=>v.toString(16).padStart(2,"0")).join("");
const secure={"Cache-Control":"no-store, private","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; form-action 'self' https://accounts.google.com; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; worker-src 'none'","Permissions-Policy":"camera=(), microphone=(), geolocation=()"};
const fail=(status,error)=>new Response(JSON.stringify({error}),{status,headers:{...secure,"Content-Type":"application/json; charset=utf-8"}});
const apiPaths=new Set(["/api/v1/lab/ledger","/api/v1/lab/ledger/receipt","/auth/google/start","/auth/google/callback","/auth/session","/auth/logout"]);
export async function createSyntheticLabHost({assets,expectedDigest,confirmation,...options}={}){
 const {origin,productionOrigin}=options;
 for(const v of [origin,productionOrigin]){const u=new URL(v);check(u.protocol==="https:"&&u.origin===v&&u.hostname.endsWith(".invalid")&&!u.port,"Synthetic HTTPS origin required")}
 check(origin!==productionOrigin&&confirmation==="compose-synthetic-lab-only","Explicit synthetic host required");
 const m=assets?.manifest;
 check(assets?.deployAllowed===false&&m?.format===1&&m.kind==="synthetic-lab-only"&&m.deployAllowed===false&&m.origin===origin&&m.productionOrigin===productionOrigin&&typeof assets.get==="function"&&/^[a-f0-9]{64}$/.test(expectedDigest??"")&&assets.digest===expectedDigest&&await hash(JSON.stringify(m))===expectedDigest,"Asset identity or digest mismatch");
 check(Array.isArray(m.files)&&m.files.length>0&&m.files.length<=64,"Invalid asset manifest");
 const verified=new Map();let bytes=0;
 for(const f of m.files){
  check(typeof f.path==="string"&&(f.path==="/"||/^\/(?:foundation\/app\/src|src\/foundation)\/[A-Za-z0-9_./-]+\.(?:mjs|js|css)$/.test(f.path))&&!f.path.split("/").includes("..")&&!verified.has(f.path)&&!apiPaths.has(f.path),"Invalid asset path");
  const a=assets.get(origin+f.path),type=f.path==="/"?"text/html; charset=utf-8":f.path.endsWith(".css")?"text/css; charset=utf-8":"application/javascript; charset=utf-8";
  check(a&&typeof a.body==="string"&&a.contentType===type&&f.contentType===type&&new TextEncoder().encode(a.body).length===f.bytes&&await hash(a.body)===f.sha256,"Asset bytes mismatch");
  bytes+=f.bytes;check(bytes<=5*1024*1024,"Asset package exceeds limit");
  verified.set(f.path,Object.freeze({body:a.body,type}));
 }
 check(verified.has("/"),"Entry missing");
 const runtime=await createLabRuntime(options);
 return Object.freeze({digest:expectedDigest,deployAllowed:false,async fetch(request){
  try{
   const u=new URL(request.url);if(u.origin!==origin)return fail(404,"not_found");
   if(apiPaths.has(u.pathname)){
    if(u.pathname.startsWith("/api/")&&!/^[a-f0-9]{64}$/.test(request.headers.get("x-olo-session-binding")??""))return fail(403,"strict_session_required");
    return await runtime.fetch(request);
   }
   if(u.search||u.hash)return fail(404,"not_found");
   const asset=verified.get(u.pathname);if(!asset)return fail(404,"not_found");
   if(!["GET","HEAD"].includes(request.method))return fail(405,"method_not_allowed");
   return new Response(request.method==="HEAD"?null:asset.body,{headers:{...secure,"Content-Type":asset.type,"X-OLO-Package-SHA256":expectedDigest}});
  }catch{return fail(503,"synthetic_host_unavailable")}
 }});
}
