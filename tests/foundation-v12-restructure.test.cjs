"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),{spawnSync}=require("node:child_process");
const root=path.resolve(__dirname,".."),app=path.join(root,"foundation/app"),reference=path.join(root,"foundation/reference/v12.1.3");
const manifest=require("../foundation/app/build-manifest.json"),{buildCandidate}=require("../foundation/app/scripts/build-app.cjs"),{labFromDaniel,labManifestFromDaniel}=require("../foundation/reference/v12.1.3/scripts/build-lab.cjs");
const read=(p,f)=>fs.readFileSync(path.join(p,f),"utf8");
test("F3.2: candidate source has one explicit order and reconstructs all fourteen original modules byte for byte",()=>{
 assert.equal(manifest.scriptOrder.length,19);
 const groups=new Map();
 for(const p of manifest.scriptOrder){
  assert.equal(p.path.split("/")[0],p.area);
  groups.set(p.source,(groups.get(p.source)||"")+read(app,"src/"+p.path));
 }
 assert.equal(groups.size,14);
 for(const [source,content] of groups)assert.equal(content,read(reference,source),source);
 const areas=new Set(manifest.scriptOrder.map(p=>p.area));
 assert.deepEqual([...areas].sort(),["currency","data","features","finance","model","runtime","ui"]);
});
test("F3.2: working candidate compiler preserves exact original HTML, CSS, JavaScript and assets",()=>{
 const html=buildCandidate();
 assert.equal(html,read(reference,"index.html"));
 assert.equal(labFromDaniel(html),read(reference,"lab/index.html"));
 const js=html.match(/<script>\s*([\s\S]*?)<\/script>/)?.[1];assert(js);assert.doesNotThrow(()=>new vm.Script(js));
 for(const p of ["src/app-shell.html","src/styles/app.css","site.webmanifest","mobile-pilot/desktop.css","mobile-pilot/desktop.js","mobile-pilot/public/split-fare.js"])assert.deepEqual(fs.readFileSync(path.join(app,p)),fs.readFileSync(path.join(reference,p)),p);
 assert.equal(labManifestFromDaniel(read(app,"site.webmanifest")),read(reference,"lab/site.webmanifest"));
 assert(!fs.existsSync(path.join(app,"index.html")),"Candidate must not contain a publishable production entrypoint");
});
test("F3.2: candidate compiler has no historical or experimental source dependency",()=>{
 const source=read(app,"scripts/build-app.cjs");
 assert(!/reference\/v12|src\/experimental|V17/.test(source));
 assert(!/writeFile|localStorage|fetch\s*\(/.test(source));
 assert.equal(manifest.baseline,"e82b7924e9d3acc5288048adff6604b2242185c3");
});
test("F3.2: historical behavior suite runs against reconstructed candidate in isolated temporary fixture",t=>{
 const temp=fs.mkdtempSync(path.join(root,".foundation-candidate-test-"));
 t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 const write=(p,content)=>{const target=path.join(temp,p);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,content)};
 const html=buildCandidate();write("index.html",html);write("lab/index.html",labFromDaniel(html));
 for(const p of ["src/app-shell.html","src/styles/app.css","site.webmanifest","mobile-pilot/desktop.css","mobile-pilot/desktop.js","mobile-pilot/public/split-fare.js"])write(p,read(app,p));
 const files=["tests/v12-1-header-layout.test.cjs","tests/v12-0-debt-rates-safety.test.cjs","tests/financial-trust-v10-9.test.cjs"];
 for(const f of files)write(f,read(reference,f));
 const env={...process.env,TZ:"UTC"};delete env.NODE_TEST_CONTEXT;
 const run=spawnSync(process.execPath,["--test","--test-reporter=tap",...files],{cwd:temp,encoding:"utf8",timeout:120000,env});
 assert.equal(run.error,undefined,run.error?.message);
 assert.equal(run.status,0,run.stdout+"\n"+run.stderr);
 assert.match(run.stdout,/# tests 15\b/);assert.match(run.stdout,/# pass 15\b/);
 console.log("Candidate historical regression: 15/15 passed.");
});
