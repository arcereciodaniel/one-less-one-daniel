"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),{webcrypto,createHash}=require("node:crypto"),vm=require("node:vm");
const S=require("../src/foundation/backup-storage.js"),R=require("../src/foundation/recovery-core.js"),{build}=require("../scripts/build-foundation-recovery.cjs");
const data={version:6.2,settings:{},categories:[],periods:[{key:"p",date:"2026-12-01",fortnight:1}],movements:[{id:"x",date:"2026-12-02",type:"Gasto",amount:100,currency:"CRC"}],debts:[],futureField:{keep:"<script>never render</script>"}};
const opts={password:"synthetic recovery password",profile:"daniel",scope:"production",crypto:webcrypto};
async function sample(d=data,extra={}){const raw=JSON.stringify(d,null,2),p=await S.prepare({...opts,...extra,raw});return {raw,file:new File([p.text],p.id),p}}
test("recovery: authenticated preview counts, exact original export only on explicit confirmation",async()=>{
 const {raw,file}=await sample(),r=await R.inspectFile({...opts,file});
 assert.equal(r.summary.status,"preliminary-ok");assert.equal(r.summary.restoreAllowed,false);assert.equal(r.summary.filenameVerified,true);
 assert.deepEqual(r.summary.counts,{periods:1,movements:1,debts:0});
 assert.throws(()=>R.plaintextExport(r,false),/confirmation/);
 assert.equal(await R.plaintextExport(r,true).text(),raw);
});
test("recovery: later schema, duplicate movements and invalid dates require review without dropping data",async()=>{
 const {raw,file}=await sample({...data,version:7,movements:[data.movements[0],{...data.movements[0],date:"2026-02-30"}],flexBudgets:[{}]});
 const r=await R.inspectFile({...opts,file});
 assert.equal(r.summary.status,"review-required");assert.deepEqual(r.summary.issues,["schema","movements","later-version"]);assert.equal(r.raw,raw);assert.equal(r.summary.restoreAllowed,false);
});
test("recovery: wrong profile, environment, password and changed filename digest rejected",async()=>{
 const {file,p}=await sample();
 for(const extra of [{profile:"glory"},{scope:"lab"},{password:"incorrect recovery password"}])await assert.rejects(R.inspectFile({...opts,file,...extra}));
 const altered=new File([p.text+" "],p.id);await assert.rejects(R.inspectFile({...opts,file:altered}),/differs/);
});
test("recovery: renamed file remains authenticated but filename check is explicitly absent",async()=>{
 const {p}=await sample();const r=await R.inspectFile({...opts,file:new File([p.text],"backup.json")});
 assert.equal(r.summary.filenameVerified,false);assert.equal(r.summary.receipt.verified,true);
});
test("recovery: standalone artifact has hashed script, no network, no external scripts or live storage APIs",()=>{
 const html=build(),script=html.match(/<script>([\s\S]*?)<\/script>/)[1],hash=createHash("sha256").update(script).digest("base64");
 assert(html.includes("script-src 'sha256-"+hash+"'"));assert(html.includes("connect-src 'none'"));assert(html.includes("form-action 'none'"));
 assert(!/<script\s+src=|<link\s+[^>]*href=/i.test(html));assert(!/\b(localStorage|sessionStorage|indexedDB|fetch|XMLHttpRequest)\s*[.(]/.test(script));
 assert(!html.includes("__CSP__")&&!html.includes("__SCRIPT__"));assert.doesNotThrow(()=>new vm.Script(script));
});
test("recovery: browser controller clears prior plaintext, confirms export, and ignores superseded async result",async()=>{
 const html=build(),script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
 const elements=new Map(),downloads=[];
 function element(id){if(!elements.has(id))elements.set(id,{value:"",textContent:"",hidden:false,disabled:false,checked:false,files:[],events:{},children:[],addEventListener(k,f){this.events[k]=f},append(x){this.children.push(x)},replaceChildren(){this.children=[]},remove(){},click(){downloads.push(this.download)},reset(){},});return elements.get(id)}
 const ctx={TextEncoder,TextDecoder,crypto:webcrypto,Blob,File,btoa,atob,URL:{createObjectURL:()=> "blob:synthetic",revokeObjectURL(){}},document:{getElementById:element,createElement:()=>element("generated"),body:{append(){}}},window:{addEventListener(){}}};
 vm.createContext(ctx);vm.runInContext(script,ctx);
 const {file}=await sample();element("file").files=[file];element("profile").value="daniel";element("scope").value="production";element("password").value=opts.password;
 await element("recover").events.submit({preventDefault(){}});
 assert.equal(element("preview").hidden,false);assert.equal(element("movements").textContent,"1");assert.equal(element("password").value,"");assert.equal(element("download").disabled,true);
 element("ack").checked=true;element("ack").events.change();assert.equal(element("download").disabled,false);element("download").events.click();assert.deepEqual(downloads,["OLO-recuperado-SIN-CIFRAR.json"]);
 element("password").value=opts.password;const pending=element("recover").events.submit({preventDefault(){}});element("scope").value="lab";element("scope").events.change();await pending;
 assert.equal(element("preview").hidden,true);assert.equal(element("download").disabled,true);
});
