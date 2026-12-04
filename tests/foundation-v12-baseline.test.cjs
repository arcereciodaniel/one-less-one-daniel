"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),{createHash}=require("node:crypto"),{spawnSync}=require("node:child_process");
const root=path.resolve(__dirname,"../foundation/reference/v12.1.3"),manifest=require("../foundation/reference/v12.1.3/manifest.json");
const {buildApp,PARTS}=require("../foundation/reference/v12.1.3/scripts/build-app.cjs");
const {labFromDaniel,labManifestFromDaniel}=require("../foundation/reference/v12.1.3/scripts/build-lab.cjs");
const read=p=>fs.readFileSync(path.join(root,p),"utf8");
test("F3 baseline: exact historical Git blobs preserved",()=>{
 assert.equal(manifest.sourceCommit,"e82b7924e9d3acc5288048adff6604b2242185c3");
 for(const f of manifest.files){
  const b=fs.readFileSync(path.join(root,f.path));assert.equal(b.length,f.bytes,f.path);
  const hash=createHash("sha1").update("blob "+b.length+"\0").update(b).digest("hex");
  assert.equal(hash,f.sha,f.path);
 }
 assert.equal(manifest.files.find(x=>x.path==="index.html").sha,"899ab8befae38fb9af472c90f4d41f1c9ce50045");
});
test("F3 baseline: original source rebuilds exact production and Lab HTML and manifest",()=>{
 const html=buildApp();assert.equal(PARTS.length,14);assert.equal(html,read("index.html"));
 assert.equal(labFromDaniel(html),read("lab/index.html"));
 assert.equal(labManifestFromDaniel(read("site.webmanifest")),read("lab/site.webmanifest"));
 const js=html.match(/<script>\s*([\s\S]*?)<\/script>/)?.[1];assert(js);assert.doesNotThrow(()=>new vm.Script(js));
});
test("F3 baseline: original isolated historical behavior checks",()=>{
 const files=["tests/v12-1-header-layout.test.cjs","tests/v12-0-debt-rates-safety.test.cjs","tests/financial-trust-v10-9.test.cjs"];
 const env={...process.env,TZ:"UTC"};delete env.NODE_TEST_CONTEXT;
 const run=spawnSync(process.execPath,["--test","--test-reporter=tap",...files],{cwd:root,encoding:"utf8",timeout:120000,env});
 assert.equal(run.error,undefined,run.error?.message);
 assert.equal(run.status,0,run.stdout+"\n"+run.stderr);
 assert.match(run.stdout,/# tests 15\b/);assert.match(run.stdout,/# pass 15\b/);
 console.log("Historical regression suite: 15/15 passed (three header, six debt/safety, six financial trust checks).");
});
