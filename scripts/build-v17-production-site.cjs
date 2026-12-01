"use strict";
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict"),crypto=require("node:crypto"),cp=require("node:child_process"),{buildCandidate}=require("./build-v17-production-handoff.cjs");
const root=path.resolve(__dirname,".."),stable="4bf80c986ee0a88d88a70a57adc45888365cc0b1";
const files=["index.html","site.webmanifest","index-lab.html","lab/index.html","lab/site.webmanifest","mobile-pilot/desktop.js","mobile-pilot/desktop.css","mobile-pilot/public/split-fare.js"];
function build(dir){
 fs.mkdirSync(dir,{recursive:true});
 const manifest={stable,files:{}};
 for(const rel of files){
  const current=fs.readFileSync(path.join(root,rel)),original=cp.execFileSync("git",["show",stable+":"+rel],{cwd:root,maxBuffer:20*1024*1024});
  assert(current.equals(original),"Stable asset changed: "+rel);
  const dest=rel==="index.html"?"v16.html":rel;
  fs.mkdirSync(path.dirname(path.join(dir,dest)),{recursive:true});fs.writeFileSync(path.join(dir,dest),current);
  manifest.files[dest]=crypto.createHash("sha256").update(current).digest("hex");
 }
 // Default entrypoint opens V17; V16 is archived byte-for-byte at v16.html (same origin and relative asset paths).
 const launcher='<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>One Less One</title><body><a href="./recuperar-v12.html">Recuperar V12</a><script>let done=false;try{done=localStorage.getItem("olo_v12_rollback_complete_v1")==="complete"}catch{}location.replace(new URL(done?"./v12/":"./recuperar-v12.html",location.href).href)</script></body></html>';
 fs.writeFileSync(path.join(dir,"index.html"),launcher);manifest.files["index.html"]=crypto.createHash("sha256").update(launcher).digest("hex");
 const recovery=fs.readFileSync(path.join(root,"src/experimental/v16-rollback.html"),"utf8").replace("/*ROLLBACK_CORE*/",()=>fs.readFileSync(path.join(root,"src/experimental/v16-rollback.cjs"),"utf8"));fs.writeFileSync(path.join(dir,"recuperar-v16.html"),recovery);manifest.files["recuperar-v16.html"]=crypto.createHash("sha256").update(recovery).digest("hex");
 const v12Stable="e82b7924e9d3acc5288048adff6604b2242185c3",v12Files=["index.html","site.webmanifest","mobile-pilot/desktop.js","mobile-pilot/desktop.css","mobile-pilot/public/split-fare.js"];
 for(const rel of v12Files){const bytes=cp.execFileSync("git",["show",v12Stable+":"+rel],{cwd:root,maxBuffer:20*1024*1024});const dest="v12/"+rel;fs.mkdirSync(path.dirname(path.join(dir,dest)),{recursive:true});fs.writeFileSync(path.join(dir,dest),bytes);manifest.files[dest]=crypto.createHash("sha256").update(bytes).digest("hex");}
 const recovery12=fs.readFileSync(path.join(root,"src/experimental/v12-rollback.html"),"utf8").replace("/*ROLLBACK_CORE*/",()=>fs.readFileSync(path.join(root,"src/experimental/v16-rollback.cjs"),"utf8")).replace("/*V12_CORE*/",()=>fs.readFileSync(path.join(root,"src/experimental/v12-rollback.cjs"),"utf8"));
 fs.writeFileSync(path.join(dir,"recuperar-v12.html"),recovery12);manifest.files["recuperar-v12.html"]=crypto.createHash("sha256").update(recovery12).digest("hex");
 const v17=buildCandidate();fs.mkdirSync(path.join(dir,"v17"),{recursive:true});fs.writeFileSync(path.join(dir,"v17/index.html"),v17);
 manifest.files["v17/index.html"]=crypto.createHash("sha256").update(v17).digest("hex");
 fs.writeFileSync(path.join(dir,".nojekyll"),"");
 const actual=[];function walk(d){for(const item of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,item.name);if(item.isDirectory())walk(p);else actual.push(path.relative(dir,p))}}walk(dir);
 assert.deepEqual(actual.sort(),[...files,...v12Files.map(x=>"v12/"+x),"v16.html","v17/index.html","recuperar-v16.html","recuperar-v12.html",".nojekyll"].sort(),"Unexpected publication files");
 return manifest;
}
if(require.main===module){
 const dir=path.resolve(root,process.argv[2]||"preview-v17-production-site");
 assert(!fs.existsSync(dir)||fs.readdirSync(dir).length===0,"Output directory must be empty");
 console.log(JSON.stringify(build(dir),null,2));
}
module.exports={build,files,stable};
