"use strict";
// Development compiler. Returns an artifact in memory only: never writes to
// the legacy production tree, deploys, or opens browser storage.
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const ROOT=path.resolve(__dirname,".."),manifest=require("../build-manifest.json");
function read(p){
 assert(typeof p==="string"&&/^[a-zA-Z0-9_./-]+$/.test(p)&&!p.startsWith("/")&&!p.split("/").includes(".."),"Invalid source path");
 const target=path.resolve(ROOT,"src",p),sourceRoot=path.resolve(ROOT,"src")+path.sep;
 assert(target.startsWith(sourceRoot),"Source outside candidate");
 return fs.readFileSync(target,"utf8");
}
function replaceOnce(source,marker,value){
 assert.equal(source.split(marker).length,2,"Missing or duplicated build token "+marker);
 return source.replace(marker,()=>value);
}
function buildCandidate(){
 assert.equal(manifest.format,1);
 const paths=manifest.scriptOrder.map(x=>x.path);
 assert.equal(new Set(paths).size,paths.length,"Duplicate module");
 const js=paths.map(read).join("");
 return replaceOnce(replaceOnce(read(manifest.template),"<!-- ONE_LESS_ONE_STYLES -->","<style>"+read(manifest.styles)+"</style>"),"<!-- ONE_LESS_ONE_MAIN_SCRIPT -->","<script>"+js+"</script>");
}
module.exports={buildCandidate};
if(require.main===module)throw Error("Development-only in-memory compiler. Run the Foundation regression tests; do not publish this artifact.");
