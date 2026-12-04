// Read-only provisioning planner. No network, credentials, CLI execution,
// database writes, configuration output to disk or release authorization.
const fs=require("node:fs"),path=require("node:path"),{createHash}=require("node:crypto");
const root=path.resolve(__dirname,"../..");
const names=Object.freeze({auth:"olo-foundation-lab-auth",daniel:"olo-foundation-lab-daniel",glory:"olo-foundation-lab-glory"});
const roles=Object.keys(names),check=(v,m)=>{if(!v)throw Error(m)};
const uuid=s=>typeof s==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(s);
const read=f=>fs.readFileSync(path.join(root,"src/foundation",f),"utf8");
const hash=s=>createHash("sha256").update(s,"utf8").digest("hex");
function prepareProvisioning({inventory,productionOrigins,workersSubdomain}={}){
 check(inventory&&Object.keys(inventory).every(k=>["workersPlan","d1Plan","databases","workerNames"].includes(k)),"Sanitized inventory only");
 check(inventory.workersPlan==="free"&&inventory.d1Plan==="free","Free plans must be verified");
 check(Array.isArray(inventory.databases)&&inventory.databases.length<=10&&inventory.databases.every(d=>d&&Object.keys(d).every(k=>["name","id"].includes(k))&&typeof d.name==="string"&&uuid(d.id)),"Database inventory required");
 check(new Set(inventory.databases.map(d=>d.id.toLowerCase())).size===inventory.databases.length&&new Set(inventory.databases.map(d=>d.name)).size===inventory.databases.length,"Duplicate database inventory");
 check(Array.isArray(inventory.workerNames)&&inventory.workerNames.every(s=>typeof s==="string"),"Worker inventory required");
 check(Array.isArray(productionOrigins)&&productionOrigins.length>=2&&productionOrigins.every(s=>{try{const u=new URL(s);return u.origin===s&&u.protocol==="https:"}catch{return false}}),"Both existing production origins required");
 check(typeof workersSubdomain==="string"&&/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(workersSubdomain),"Verified workers.dev subdomain required");
 const workerName="olo-foundation-lab",origin="https://"+workerName+"."+workersSubdomain+".workers.dev";
 check(!inventory.workerNames.includes(workerName)&&!productionOrigins.includes(origin),"Lab name or origin already occupied");
 check(!inventory.databases.some(d=>Object.values(names).includes(d.name)),"Lab database name already occupied; inspect before proceeding");
 check(inventory.databases.length+3<=10,"Insufficient free database slots");
 const ledger=read("d1/migrations/0001_ledger.sql"),auth=read("auth/migrations/0001_auth.sql")+"\n"+read("auth/migrations/0002_lab_identity.sql");
 const resources=roles.map(role=>{
  const sql=role==="auth"?auth+"\nINSERT INTO olo_auth_identity VALUES(1,'lab',1);\n":ledger+"\nINSERT INTO olo_database_identity VALUES(1,'"+role+"','lab',1);\n";
  return {role,name:names[role],binding:"OLO_"+role.toUpperCase()+"_LAB",sql,sha256:hash(sql),newEmptyDatabaseOnly:true};
 });
 return {kind:"manual-provisioning-review",origin,workerName,oauthRedirect:origin+"/auth/google/callback",databaseSlotsAfter:inventory.databases.length+3,resources,providerAccountVerified:false,deployAllowed:false,privateImportAllowed:false,note:"Inventory is operator-supplied, not verified with Cloudflare. Do not execute SQL on any existing database. This is not deploy authorization."};
}
module.exports={prepareProvisioning};
if(require.main===module)throw Error("Read-only planner library. No provisioning or deployment entrypoint.");
