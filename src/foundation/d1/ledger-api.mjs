import {bindLedger,ApiError,MAX_SNAPSHOT} from "./ledger-store.mjs";
const headers={"Cache-Control":"no-store, private","Pragma":"no-cache","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'","Content-Type":"application/json; charset=utf-8"};
const json=(status,data,extra={})=>new Response(JSON.stringify(data),{status,headers:{...headers,...extra}});
const deny=(status,code)=>{throw new ApiError(status,code)};
async function body(request){
 const len=request.headers.get("content-length");
 if(len!==null&&(!/^\d+$/.test(len)||Number(len)>MAX_SNAPSHOT))deny(413,"snapshot_size");
 if(!request.body)deny(422,"invalid_json");
 const reader=request.body.getReader(),chunks=[];let size=0;
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;
   size+=value.byteLength;if(size>MAX_SNAPSHOT){await reader.cancel();deny(413,"snapshot_size")}chunks.push(value);
  }
 }finally{reader.releaseLock()}
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength}return bytes;
}
// authenticate is a SERVER-side dependency, not a client header or stub.
// No default export/Worker route. Without verified auth, all requests fail closed.
export function createLedgerApi({origin,authenticate,enableLabWrites=false}={}){
 let allowed;try{allowed=new URL(origin)}catch{throw Error("Explicit HTTPS origin required")}
 if(allowed.protocol!=="https:"||allowed.origin!==origin||allowed.username||allowed.password)throw Error("Explicit HTTPS origin required");
 if(typeof authenticate!=="function")throw Error("Verified authentication dependency required");
 return async function handle(request,env){
  try{
   const url=new URL(request.url),match=/^\/api\/v1\/(production|lab)\/ledger(\/receipt)?$/.exec(url.pathname);
   if(url.origin!==origin||url.search||!match)return json(404,{error:"not_found"});
   const scope=match[1],method=request.method,receiptRoute=!!match[2];
   if(receiptRoute&&scope!=="lab")return json(404,{error:"not_found"});
   if(receiptRoute&&method!=="GET")return json(405,{error:"method_not_allowed"},{"Allow":"GET"});
   if(method!=="GET"&&method!=="PUT")return json(405,{error:"method_not_allowed"},{"Allow":"GET, PUT"});
   const suppliedOrigin=request.headers.get("origin");
   if(suppliedOrigin!==null&&suppliedOrigin!==origin)return json(403,{error:"origin_forbidden"});
   if(method==="PUT"&&suppliedOrigin!==origin)return json(403,{error:"origin_required"});
   const actor=await authenticate(request,env);
   if(!actor)return json(401,{error:"authentication_required"});
   if(!["daniel","glory"].includes(actor.profile)||!Array.isArray(actor.scopes)||!actor.scopes.includes(scope))return json(403,{error:"forbidden"});
   const expectedProfile=request.headers.get("x-olo-expected-profile");
   if(expectedProfile!==null&&expectedProfile!==actor.profile)return json(403,{error:"profile_changed"});
   const identityHeaders={"X-OLO-Profile":actor.profile,"X-OLO-Scope":scope};
   if(receiptRoute){
    if(expectedProfile!==actor.profile)return json(403,{error:"profile_required"});
    const parent=request.headers.get("x-olo-parent-revision");
    if(parent===null||!/^(0|[1-9]\\d*)$/.test(parent))return json(400,{error:"invalid_receipt_query"});
    const store=await bindLedger(env,actor.profile,scope);
    const result=await store.receipt({operationId:request.headers.get("x-olo-operation-id"),parent:Number(parent),digest:request.headers.get("x-olo-sha256")});
    return json(200,result,identityHeaders);
   }
   if(method==="PUT"){
    if(scope!=="lab"||enableLabWrites!==true)return json(403,{error:"writes_disabled"});
    if((request.headers.get("content-type")||"").split(";")[0].trim().toLowerCase()!=="application/json")return json(415,{error:"unsupported_media_type"});
    const revision=request.headers.get("x-olo-parent-revision"),operationId=request.headers.get("x-olo-operation-id");
    if(revision===null||!/^(0|[1-9]\d*)$/.test(revision)||!Number.isSafeInteger(Number(revision))||Number(revision)>=Number.MAX_SAFE_INTEGER||!operationId||!/^[a-zA-Z0-9_-]{16,80}$/.test(operationId))return json(400,{error:"invalid_commit_headers"});
    const bytes=await body(request),store=await bindLedger(env,actor.profile,scope);
    const result=await store.commit({bytes,parent:Number(revision),operationId});
    return json(result.replayed?200:201,{...result,operationId},identityHeaders);
   }
   const store=await bindLedger(env,actor.profile,scope),result=await store.read();
   if(!result)return json(404,{error:"ledger_empty"});
   return new Response(result.bytes,{status:200,headers:{...headers,...identityHeaders,"X-OLO-Revision":String(result.revision),"X-OLO-SHA256":result.digest}});
  }catch(e){return e instanceof ApiError?json(e.status,{error:e.code}):json(503,{error:"service_unavailable"})}
 };
}
