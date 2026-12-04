// Snapshot synchronization rehearsal. Explicit invocation, no background timers.
// Production writes remain disabled by the server. No silent merge or data deletion.
const MAX=2*1024*1024,enc=new TextEncoder(),dec=new TextDecoder("utf-8",{fatal:true});
const assert=(ok,msg)=>{if(!ok)throw Error(msg)};
const validRevision=n=>Number.isSafeInteger(n)&&n>=0;
const validId=s=>typeof s==="string"&&/^[a-zA-Z0-9_-]{16,80}$/.test(s);
const validDigest=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
export class SyncError extends Error{constructor(code){super(code);this.code=code}}
const fail=code=>{throw new SyncError(code)};
async function hash(raw){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(raw))),b=>b.toString(16).padStart(2,"0")).join("")}
async function boundedText(r,limit){
 if(!r.body)fail("invalid_response");
 const reader=r.body.getReader(),chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();fail("invalid_response")}chunks.push(value)}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength}
 try{return dec.decode(bytes)}catch{fail("invalid_response")}
}
export function createTransport({origin,profile,scope,fetcher=fetch}){
 const u=new URL(origin);
 assert(u.protocol==="https:"&&u.origin===origin&&["daniel","glory"].includes(profile)&&["lab","production"].includes(scope),"Invalid transport identity");
 const url=origin+"/api/v1/"+scope+"/ledger";
 async function call(method,headers={},body,suffix=""){
  let r;try{r=await fetcher(url+suffix,{method,headers:{"X-OLO-Expected-Profile":profile,...headers},body,credentials:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)})}catch{fail("connection")}
  if(r.status===401||r.status===403)fail("authorization");
  if(r.status===409)fail("conflict");
  if(r.status===507||r.status===413)fail("capacity");
  if(r.status===404&&method==="GET"){
   let error;try{error=JSON.parse(await boundedText(r,4096))}catch{fail("invalid_response")}
   if(error.error==="ledger_empty")return null;
  }
  if(!r.ok)fail("service");
  if(r.headers.get("X-OLO-Profile")!==profile||r.headers.get("X-OLO-Scope")!==scope)fail("identity");
  return r;
 }
 async function pull(){
  const r=await call("GET");if(r===null)return null;
  const revision=Number(r.headers.get("X-OLO-Revision")),sha256=r.headers.get("X-OLO-SHA256"),raw=await boundedText(r,MAX);
  if(!validRevision(revision)||revision===0||!validDigest(sha256)||await hash(raw)!==sha256)fail("integrity");
  return {revision,sha256,raw};
 }
 async function push(p){
  if(scope!=="lab")fail("authorization");
  if(!validId(p.id)||!validRevision(p.parent)||!validDigest(p.digest)||typeof p.raw!=="string"||enc.encode(p.raw).length>MAX||await hash(p.raw)!==p.digest)fail("integrity");
  const r=await call("PUT",{"Content-Type":"application/json","X-OLO-Parent-Revision":String(p.parent),"X-OLO-Operation-Id":p.id},p.raw);
  let result;try{result=JSON.parse(await boundedText(r,4096))}catch{fail("invalid_response")}
  // Server receipt is issued only after server-side persisted read-back.
  if(result?.operationId!==p.id||result.revision!==p.parent+1||result.digest!==p.digest||typeof result.replayed!=="boolean")fail("integrity");
  return {operationId:p.id,revision:result.revision,sha256:result.digest};
 }
 async function receipt(p){
  if(scope!=="lab")fail("authorization");
  if(!validId(p.id)||!validRevision(p.parent)||p.parent>=Number.MAX_SAFE_INTEGER||!validDigest(p.digest)||typeof p.raw!=="string"||enc.encode(p.raw).length>MAX||await hash(p.raw)!==p.digest)fail("integrity");
  const r=await call("GET",{"X-OLO-Parent-Revision":String(p.parent),"X-OLO-Operation-Id":p.id,"X-OLO-SHA256":p.digest},undefined,"/receipt");
  if(!r)fail("invalid_response");
  let e;try{e=JSON.parse(await boundedText(r,4096))}catch{fail("invalid_response")}
  verifyReceipt(p,e);return e;
 }
 return Object.freeze({profile,scope,pull,push,receipt});
}
function samePending(a,b){return !!a&&!!b&&a.id===b.id&&a.parent===b.parent&&a.digest===b.digest&&a.raw===b.raw}
export async function syncOnce({cache,transport}){
 try{
  let state=await cache.load();
  if(state.profile!==transport.profile||state.scope!==transport.scope)fail("identity");
  if(state.pending){
   if(state.scope!=="lab")fail("authorization");
   if(!state.pending.inFlight)state=await cache.claim({operationId:state.pending.id,expectedGeneration:state.generation});
   const p=state.pending,ack=await transport.push(p);
   if(ack?.operationId!==p.id||ack.revision!==p.parent+1||ack.sha256!==p.digest)fail("integrity");
   // An edit may have queued a newer cumulative draft during upload.
   // A concurrent tab may also have acknowledged it already.
   state=await cache.load();
   if(!samePending(state.pending,p)){
    if(state.revision===ack.revision&&state.digest===ack.sha256)return {status:state.pending?"pending":"synced",revision:state.revision};
    fail("local_changed");
   }
   state=await cache.acknowledge({...ack,expectedGeneration:state.generation});
   return {status:state.pending?"pending":"synced",revision:state.revision};
  }
  const remote=await transport.pull();
  if(remote===null){if(state.revision!==0)fail("conflict");return {status:"empty",revision:0}}
  if(remote.revision<state.revision||remote.revision===state.revision&&remote.sha256!==state.digest)fail("conflict");
  state=await cache.acceptRemote({...remote,expectedGeneration:state.generation});
  return {status:"synced",revision:state.revision};
 }catch(e){
  // No cache reset, force write, conflict auto-merge or acknowledgement on failure.
  return {status:e instanceof SyncError?e.code:"local_error"};
 }
}

// F5.3.4a: read-only three-way diagnosis. Never resolves, pushes, discards,
// acknowledges, or rebases a snapshot. An equal digest is not a receipt.
const record=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
function decodeLedger(raw){
 if(typeof raw!=="string"||enc.encode(raw).length>MAX)fail("integrity");
 let x;try{x=JSON.parse(raw)}catch{fail("integrity")}
 if(!record(x)||x.version!==6.2||!["periods","movements","debts"].every(k=>Array.isArray(x[k])&&x[k].every(record)))fail("integrity");
 return x;
}
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function compareValue(base,local,remote){
 const l=!equal(base,local),r=!equal(base,remote);
 return !l&&!r?"unchanged":l&&!r?"local_only":!l&&r?"remote_only":equal(local,remote)?"same_change":"divergent";
}
function movementMap(ledger){
 const m=new Map();
 for(const x of ledger.movements){
  if(typeof x.id!=="string"||!x.id.trim()||m.has(x.id))return null;
  m.set(x.id,x);
 }
 return m;
}
function action(before,after){return equal(before,after)?"unchanged":before===undefined?"added":after===undefined?"removed":"modified"}
export async function inspectSyncConflict({cache,transport}={}){
 try{
  const s=await cache.load();
  if(s.scope!=="lab"||s.profile!==transport.profile||s.scope!==transport.scope)fail("identity");
  if(!s.pending)return {status:"no_pending",generation:s.generation};
  const remote=await transport.pull();
  if(remote!==null&&(!validRevision(remote.revision)||remote.revision===0||!validDigest(remote.sha256)||typeof remote.raw!=="string"||enc.encode(remote.raw).length>MAX||await hash(remote.raw)!==remote.sha256))fail("integrity");
  const latest=await cache.load();
  if(latest.profile!==s.profile||latest.scope!==s.scope||latest.generation!==s.generation||latest.revision!==s.revision||latest.digest!==s.digest||!samePending(latest.pending,s.pending)||!equal(latest.queued,s.queued)||latest.confirmed!==s.confirmed)fail("local_changed");
  const working=s.queued?.raw??s.pending.raw;
  const local=decodeLedger(working);
  const info={generation:s.generation,baseRevision:s.revision,remoteRevision:remote?.revision??0,pendingInFlight:s.pending.inFlight,queued:!!s.queued,readOnly:true,mergeAllowed:false};
  if(remote===null)return {...info,status:s.revision===0?"remote_empty":"remote_missing"};
  const server=decodeLedger(remote.raw);
  if(remote.revision<s.revision||remote.revision===s.revision&&remote.sha256!==s.digest) return {...info,status:"remote_inconsistent"};
  if(remote.revision===s.revision)return {...info,status:"same_base"};
  if(s.confirmed===null)return {...info,status:"no_common_base",workingMatchesRemote:working===remote.raw};
  const base=decodeLedger(s.confirmed);
  const fields=[];
  const fieldKeys=new Set([...Object.keys(base),...Object.keys(local),...Object.keys(server)]);
  for(const key of [...fieldKeys].sort()){
   if(key==="movements")continue;
   const get=x=>Object.hasOwn(x,key)?x[key]:undefined;
   const status=compareValue(get(base),get(local),get(server));
   if(status!=="unchanged")fields.push({field:key,status});
  }
  const maps=[base,local,server].map(movementMap);
  if(maps.some(m=>m===null))return {...info,status:"unreliable_movement_identity",fields};
  const [b,l,r]=maps,ids=new Set([...b.keys(),...l.keys(),...r.keys()]),movements=[];
  for(const id of [...ids].sort()){
   const bv=b.get(id),lv=l.get(id),rv=r.get(id),status=compareValue(bv,lv,rv);
   if(status!=="unchanged")movements.push({id,status,local:action(bv,lv),remote:action(bv,rv)});
  }
  // Array order may be financially meaningful, even with identical records.
  const order=compareValue([...b.keys()],[...l.keys()],[...r.keys()]);
  return {...info,status:"review_required",workingMatchesRemote:working===remote.raw,fields,movements,movementOrder:order};
 }catch(e){return {status:e instanceof SyncError?e.code:"local_error"}}
}

function verifyReceipt(p,e){
 if(!e||e.operationId!==p.id||e.parent!==p.parent||e.digest!==p.digest||!validRevision(e.headRevision)||e.headRevision<p.parent)fail("integrity");
 if(e.status==="accepted"&&e.revision===p.parent+1&&e.headRevision>=e.revision)return;
 if(e.status==="superseded"&&e.occupiedRevision===p.parent+1&&e.headRevision>=e.occupiedRevision&&validDigest(e.occupiedDigest))return;
 if(e.status==="unresolved"&&e.headRevision===p.parent)return;
 fail("integrity");
}
// Explicit receipt recovery; never pushes data. Revalidate identity and local
// generation after the network read. Queued drafts are promoted only on an
// accepted receipt; superseded claims with a queue stay intact.
export async function recoverPendingReceipt({cache,transport,authorize}={}){
 try{
  const s=await cache.load();
  if(s.scope!=="lab"||s.profile!==transport.profile||s.scope!==transport.scope||typeof authorize!=="function")fail("identity");
  if(!s.pending?.inFlight)return {status:"no_claim"};
  await authorize();
  const e=await transport.receipt(s.pending);verifyReceipt(s.pending,e);
  await authorize();
  const latest=await cache.load();
  if(latest.generation!==s.generation||!samePending(latest.pending,s.pending)||!latest.pending.inFlight||latest.profile!==s.profile||latest.scope!==s.scope)fail("local_changed");
  if(e.status==="unresolved")return {status:"unresolved"};
  if(e.status==="accepted"){
   const saved=await cache.acknowledge({operationId:e.operationId,revision:e.revision,sha256:e.digest,expectedGeneration:s.generation});
   return {status:"accepted",revision:saved.revision,pending:!!saved.pending};
  }
  if(latest.queued)return {status:"queued_review_required"};
  await cache.releaseSuperseded({evidence:e,expectedGeneration:s.generation});
  return {status:"superseded",pending:true,reviewRequired:true};
 }catch(e){return {status:e instanceof SyncError?e.code:"local_error"}}
}
