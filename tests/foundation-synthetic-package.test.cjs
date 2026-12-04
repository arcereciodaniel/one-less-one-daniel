"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),{createHash}=require("node:crypto");
const {buildSyntheticLabAssets}=require("../foundation/app/scripts/build-synthetic-lab.cjs");
const hash=s=>createHash("sha256").update(s,"utf8").digest("hex");
const opts={origin:"https://olo-test.invalid",productionOrigin:"https://olo-prod.invalid"};
test("Synthetic Lab package: deterministic complete byte manifest, isolated and not deployable",()=>{
 const a=buildSyntheticLabAssets(opts),b=buildSyntheticLabAssets(opts);
 assert.deepEqual(a.manifest,b.manifest);assert.equal(a.digest,b.digest);assert.equal(a.digest,hash(JSON.stringify(a.manifest)));
 assert.equal(a.deployAllowed,false);assert.equal(a.manifest.deployAllowed,false);
 assert.equal(a.manifest.files.length,a.paths.length);assert.equal(new Set(a.manifest.files.map(x=>x.path)).size,a.paths.length);
 for(const f of a.manifest.files){const asset=a.get(opts.origin+f.path);assert(asset);assert.equal(f.bytes,Buffer.byteLength(asset.body,"utf8"));assert.equal(f.sha256,hash(asset.body));assert.equal(f.contentType,asset.contentType)}
 const html=a.get(opts.origin+"/").body;assert(html.includes('id="lab-entry"'));assert(html.includes('id="olo-profile-lab" class="app" hidden'));
 for(const f of a.manifest.files.filter(x=>x.path.endsWith(".mjs"))){
  const body=a.get(opts.origin+f.path).body;
  for(const m of body.matchAll(/^import\s+[^\n]*?from\s+["'](\.[^"']+)["']/gm)){const url=new URL(m[1],opts.origin+f.path);assert(a.get(url.href),"Unpackaged module dependency: "+url.pathname)}
 }
 for(const url of [opts.origin+"/index.html",opts.origin+"/.git/config",opts.origin+"/.env",opts.origin+"/?x=1",opts.origin+"/#x",opts.productionOrigin+"/"])assert.equal(a.get(url),null);
 const different=buildSyntheticLabAssets({...opts,origin:"https://another-test.invalid"});assert.notEqual(different.digest,a.digest);
 for(const bad of [{...opts,origin:"https://example.com"},{...opts,origin:opts.productionOrigin},{...opts,origin:"http://olo-test.invalid"},{...opts,origin:opts.origin+":8443"}])assert.throws(()=>buildSyntheticLabAssets(bad));
});
