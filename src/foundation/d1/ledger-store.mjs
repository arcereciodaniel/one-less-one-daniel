// D1 snapshot transport. Only the server selects a binding.
// No deployment or live-ledger mutation authorization is provided here.
export const MAX_SNAPSHOT=2*1024*1024;
const CHUNK=131072,enc=new TextEncoder(),dec=new TextDecoder("utf-8",{fatal:true});
export class ApiError extends Error{constructor(status,code){super(code);this.status=status;this.code=code}}
const fail=(status,code)=>{throw new ApiError(status,code)};
const check=(ok,status,code)=>{if(!ok)fail(status,code)};
const record=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
export async function sha256(bytes){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("")}
export function validate(bytes){
 check(bytes instanceof Uint8Array&&bytes.length>0&&bytes.length<=MAX_SNAPSHOT,413,"snapshot_size");
 let raw,data;
 try{raw=dec.decode(bytes);data=JSON.parse(raw)}catch{fail(422,"invalid_json")}
 check(enc.encode(raw).length===bytes.length&&record(data)&&data.version===6.2&&["periods","movements","debts"].every(k=>Array.isArray(data[k])&&data[k].every(record)),422,"unsupported_snapshot");
 return raw;
}
export async function bindLedger(env,profile,scope){
 check(["daniel","glory"].includes(profile)&&["production","lab"].includes(scope),403,"forbidden");
 const db=env["OLO_"+profile.toUpperCase()+"_"+scope.toUpperCase()];
 check(db&&typeof db.prepare==="function"&&typeof db.batch==="function",503,"storage_unavailable");
 const id=await db.prepare("SELECT profile,environment,storage_schema FROM olo_database_identity WHERE singleton=1").first();
 check(id?.profile===profile&&id.environment===scope&&id.storage_schema===1,503,"storage_identity_mismatch");
 const first=(sql,...args)=>db.prepare(sql).bind(...args).first();
 const lookup=op=>first("SELECT * FROM olo_ledger_revision WHERE operation_id=?",op);
 const head=async()=>{
  const h=await db.prepare("SELECT revision FROM olo_ledger_head WHERE singleton=1").first();
  check(h&& (h.revision===null||Number.isSafeInteger(h.revision)&&h.revision>0),503,"storage_integrity");
  return h.revision??0;
 };
 async function read(revision){
  if(revision===undefined)revision=await head();
  if(revision===0)return null;
  const m=await first("SELECT * FROM olo_ledger_revision WHERE revision=?",revision);
  check(m&&Number.isInteger(m.byte_count)&&m.byte_count>0&&m.byte_count<=MAX_SNAPSHOT&&m.chunk_count===Math.ceil(m.byte_count/CHUNK),503,"storage_integrity");
  const rows=await db.prepare("SELECT ordinal,content FROM olo_ledger_chunk WHERE revision=? ORDER BY ordinal").bind(revision).all();
  check(rows.success!==false&&rows.results?.length===m.chunk_count,503,"storage_integrity");
  const bytes=new Uint8Array(m.byte_count);let offset=0;
  for(const [i,row] of rows.results.entries()){
   const part=Array.isArray(row.content)?Uint8Array.from(row.content):row.content instanceof ArrayBuffer?new Uint8Array(row.content):row.content instanceof Uint8Array?row.content:null;
   check(row.ordinal===i&&part&&part.length===Math.min(CHUNK,bytes.length-offset),503,"storage_integrity");
   bytes.set(part,offset);offset+=part.length;
  }
  check(await sha256(bytes)===m.content_sha256&&offset===bytes.length,503,"storage_integrity");
  try{validate(bytes)}catch{fail(503,"storage_integrity")}
  return {revision,bytes,digest:m.content_sha256};
 }
 async function commit({bytes,parent,operationId}){
  validate(bytes);
  check(Number.isSafeInteger(parent)&&parent>=0&&parent<Number.MAX_SAFE_INTEGER,400,"invalid_revision");
  check(typeof operationId==="string"&&/^[a-zA-Z0-9_-]{16,80}$/.test(operationId),400,"invalid_operation");
  const digest=await sha256(bytes),revision=parent+1;
  async function replay(m){
   check(m.parent_revision===parent&&m.content_sha256===digest&&m.byte_count===bytes.length,409,"operation_conflict");
   const stored=await read(m.revision);
   check(stored&&stored.digest===digest,503,"storage_integrity");
   return {revision:m.revision,digest,replayed:true};
  }
  const prior=await lookup(operationId);if(prior)return replay(prior);
  check(await head()===parent,409,"revision_conflict");
  // Development snapshot transport only: bounded immutable history. No deletion.
  const usage=await db.prepare("SELECT coalesce(sum(byte_count),0) AS bytes FROM olo_ledger_revision").first();
  check(Number.isSafeInteger(usage?.bytes)&&usage.bytes>=0&&usage.bytes+bytes.length<=32*1024*1024,507,"snapshot_budget");
  const count=Math.ceil(bytes.length/CHUNK);
  const statements=[db.prepare("INSERT INTO olo_ledger_revision(revision,parent_revision,operation_id,data_schema,content_sha256,byte_count,chunk_count,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(revision,parent,operationId,"6.2",digest,bytes.length,count,new Date().toISOString())];
  for(let i=0;i<count;i++)statements.push(db.prepare("INSERT INTO olo_ledger_chunk VALUES(?,?,?)").bind(revision,i,bytes.slice(i*CHUNK,(i+1)*CHUNK).buffer));
  statements.push(db.prepare("UPDATE olo_ledger_head SET revision=? WHERE singleton=1").bind(revision));
  try{
   const results=await db.batch(statements);
   check(results.length===statements.length&&results.every(r=>r.success===true),503,"commit_unconfirmed");
  }catch{
   // An ambiguous timeout might have committed; never blindly resubmit.
   const existing=await lookup(operationId);if(existing)return replay(existing);
   if(await head()!==parent)fail(409,"revision_conflict");
   fail(503,"commit_unconfirmed");
  }
  const confirmed=await read(revision);
  check(confirmed?.digest===digest,503,"commit_unconfirmed");
  return {revision,digest,replayed:false};
 }
 // Read-only receipt evidence from the immutable revision slot, not a
 // comparison with the latest snapshot or an assumption from a lost response.
 async function receipt({operationId,parent,digest}){
  check(scope==="lab",403,"forbidden");
  check(typeof operationId==="string"&&/^[a-zA-Z0-9_-]{16,80}$/.test(operationId)&&Number.isSafeInteger(parent)&&parent>=0&&parent<Number.MAX_SAFE_INTEGER&&typeof digest==="string"&&/^[a-f0-9]{64}$/.test(digest),400,"invalid_receipt_query");
  const revision=parent+1,headRevision=await head();
  const evidence={operationId,parent,digest,headRevision};
  if(headRevision<revision)return {...evidence,status:"unresolved"};
  const slot=await first("SELECT * FROM olo_ledger_revision WHERE revision=?",revision);
  check(slot&&slot.parent_revision===parent,503,"storage_integrity");
  const verified=await read(revision);
  check(verified&&verified.digest===slot.content_sha256,503,"storage_integrity");
  const existing=await lookup(operationId);
  if(existing){
   check(existing.revision===revision&&slot.operation_id===operationId&&existing.content_sha256===digest&&verified.digest===digest,409,"operation_conflict");
   return {...evidence,status:"accepted",revision};
  }
  check(slot.operation_id!==operationId,503,"storage_integrity");
  return {...evidence,status:"superseded",occupiedRevision:revision,occupiedDigest:verified.digest};
 }
 return Object.freeze({read,commit,receipt});
}
