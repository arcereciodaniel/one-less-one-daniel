// Provider-neutral backup storage with Google Drive v3 as candidate provider.
 // Browser/server callers supply a separately authorized short-lived access token.
 // Never persist or log tokens. No deployment, refresh-token management or deletion.
const API="https://www.googleapis.com/drive/v3",UPLOAD="https://www.googleapis.com/upload/drive/v3/files";
const MAX=22373760,enc=new TextEncoder(),dec=new TextDecoder("utf-8",{fatal:true});
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const idOk=s=>typeof s==="string"&&/^[A-Za-z0-9_-]{1,200}$/.test(s);
const sha=async text=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(text))),b=>b.toString(16).padStart(2,"0")).join("");
export function createDriveBackupStore({profile,scope,folderId,token,expectedPermissionId,fetcher=fetch,byteBudget=256*1024*1024}={}){
 check(["daniel","glory"].includes(profile)&&["production","lab"].includes(scope)&&idOk(folderId)&&idOk(expectedPermissionId)&&typeof token==="function","Invalid backup destination configuration");
 check(Number.isSafeInteger(byteBudget)&&byteBudget>0&&byteBudget<=256*1024*1024,"Invalid backup budget");
 const prefix="olo-"+profile+"-"+scope+"-";
 function validName(name){check(typeof name==="string"&&name.startsWith(prefix)&&/^[a-f0-9]{64}\.olo-backup\.json$/.test(name.slice(prefix.length)),"Invalid backup identity");return name}
 async function request(url,method="GET",body,contentType){
  // Only fixed Google API origin, no redirects or caller-supplied URLs.
  const u=new URL(url);check(u.origin==="https://www.googleapis.com","Invalid provider endpoint");
  const access=await token();
  check(typeof access==="string"&&access.length>0&&access.length<=8192&&!/[\r\n]/.test(access),"Backup authorization required");
  const headers={Authorization:"Bearer "+access};if(contentType)headers["Content-Type"]=contentType;
  const r=await fetcher(url,{method,headers,body,redirect:"error",signal:AbortSignal.timeout(20000)});
  check(r.ok,"Backup provider unavailable or authorization expired");return r;
 }
 async function readText(r,limit=MAX){
  const reader=r.body?.getReader();check(reader,"Invalid provider response");let count=0,parts=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;count+=value.length;if(count>limit){await reader.cancel();throw Error("Backup response exceeds size limit")}parts.push(value)}}finally{reader.releaseLock()}
  const bytes=new Uint8Array(count);let offset=0;for(const p of parts){bytes.set(p,offset);offset+=p.length}return dec.decode(bytes);
 }
 const json=async(url,method,body,ct)=>JSON.parse(await readText(await request(url,method,body,ct),1024*1024));
 async function destination(){
  const about=await json(API+"/about?fields=user(permissionId),storageQuota(limit,usage)");
  check(about.user?.permissionId===expectedPermissionId,"Backup account changed");
  const f=await json(API+"/files/"+folderId+"?fields=id,mimeType,trashed,ownedByMe,shared");
  check(f.id===folderId&&f.mimeType==="application/vnd.google-apps.folder"&&f.trashed===false&&f.ownedByMe===true&&f.shared===false,"Backup folder must be private and owned by account");
  const q=about.storageQuota,limit=Number(q?.limit),usage=Number(q?.usage);
  check(typeof q?.limit==="string"&&/^\d+$/.test(q.limit)&&typeof q?.usage==="string"&&/^\d+$/.test(q.usage)&&Number.isSafeInteger(limit)&&Number.isSafeInteger(usage)&&limit>0&&usage>=0&&usage<=limit,"Backup quota unverified");
  return {available:limit-usage};
 }
 function fileOK(f){return idOk(f?.id)&&typeof f.name==="string"&&Array.isArray(f.parents)&&f.parents.length===1&&f.parents[0]===folderId&&f.trashed===false&&f.ownedByMe===true&&f.shared===false&&f.mimeType==="application/json"&&typeof f.size==="string"&&/^\d+$/.test(f.size)&&Number.isSafeInteger(Number(f.size))&&Number(f.size)>0&&Number(f.size)<=MAX}
 async function list(name){
  const items=[],seen=new Set();let page;
  for(let i=0;i<100;i++){
   const q=new URLSearchParams({q:"'"+folderId+"' in parents and trashed = false"+(name?" and name = '"+validName(name)+"'":""),spaces:"drive",pageSize:"100",fields:"nextPageToken,incompleteSearch,files(id,name,parents,trashed,ownedByMe,shared,mimeType,size)"});
   if(page)q.set("pageToken",page);
   const result=await json(API+"/files?"+q);
   check(result.incompleteSearch!==true&&Array.isArray(result.files),"Incomplete backup inventory");
   for(const f of result.files){check(fileOK(f)&&!seen.has(f.id),"Unverified backup inventory");validName(f.name);if(name)check(f.name===name,"Unexpected backup file");seen.add(f.id);items.push(f)}
   page=result.nextPageToken;if(!page)return items;check(typeof page==="string"&&page.length<=4096,"Invalid inventory cursor");
  }throw Error("Backup inventory exceeds scan limit");
 }
 async function read(name){
  validName(name);await destination();const files=await list(name);
  if(!files.length)return null;
  check(files.length===1,"Duplicate backup objects; review required");
  const text=await readText(await request(API+"/files/"+files[0].id+"?alt=media"));
  check(enc.encode(text).length===Number(files[0].size)&&name===prefix+await sha(text)+".olo-backup.json","Backup file integrity failure");
  return text;
 }
 async function create(name,text){
  validName(name);check(typeof text==="string"&&text.length>0&&enc.encode(text).length<=MAX&&name===prefix+await sha(text)+".olo-backup.json","Invalid encrypted backup content");
  // Strict envelope metadata; refuse plaintext ledger uploads.
  const e=JSON.parse(text);
  check(e.format==="olo-encrypted-ledger"&&e.version===1&&e.profile===profile&&e.scope===scope&&typeof e.ciphertext==="string"&&e.ciphertext.length>0&&Object.keys(e).sort().join(",")==="cipher,ciphertext,createdAt,format,kdf,kind,profile,scope,version","Encrypted backup envelope required");
  const quota=await destination(),items=await list();
  const matching=items.filter(f=>f.name===name);check(matching.length<=1,"Duplicate backup objects; review required");
  if(matching.length)return false;
  const size=enc.encode(text).length,used=items.reduce((n,f)=>n+Number(f.size),0);
  check(used+size<=byteBudget&&quota.available>=size+1024*1024,"Backup capacity insufficient; no paid upgrade or deletion");
  // Drive does not guarantee uniqueness by filename. This adapter is for a
  // single serialized writer; ambiguous create or duplicates stop verification.
  // Do not expose it as a generally atomic create() implementation.
  const boundary="olo_"+crypto.randomUUID().replaceAll("-","");
  const meta=JSON.stringify({name,parents:[folderId],mimeType:"application/json"});
  const body="--"+boundary+"\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n"+meta+"\r\n--"+boundary+"\r\nContent-Type: application/json\r\n\r\n"+text+"\r\n--"+boundary+"--\r\n";
  const uploaded=await json(UPLOAD+"?uploadType=multipart&fields=id,name,parents,trashed,ownedByMe,shared,mimeType,size","POST",body,"multipart/related; boundary="+boundary);
  check(fileOK(uploaded)&&uploaded.name===name&&Number(uploaded.size)===size,"Backup creation unconfirmed");
  check(await read(name)===text,"Backup read-back failed");
  return true;
 }
 // No automatic independence assertion: valid receipt requires trusted
 // destination enrollment, independent recovery drill and verified provider access.
 return Object.freeze({profile,scope,inspectDestination:destination,read,createSingleWriter:create});
}
