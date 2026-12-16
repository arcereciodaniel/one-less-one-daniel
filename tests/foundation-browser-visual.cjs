"use strict";
const {test,before,after}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{createHash}=require("node:crypto"),{chromium}=require("playwright");
const {buildCandidate}=require("../foundation/app/scripts/build-app.cjs");
const root=path.resolve(__dirname,".."),reference=path.join(root,"foundation/reference/v12.1.3"),candidate=path.join(root,"foundation/app");
const date="2026-12-03",origin="https://olo-browser-test.invalid";
const fixture=()=>({version:6.2,categorySchemaVersion:1,incomeSchemaVersion:1,settings:{fx:500,fxBuy:490,fxSell:510,fxDate:"2026-12-01",fxCheckedOn:date,displayCurrency:"CRC"},periods:[{key:"p",date:"2026-11-28",budgetMonth:"2026-12",fortnight:1,quarter:"2026-T4",n:1,opening:100000,categoryBudgets:{food:20000,salary:300000},categoryBudgetCurrencies:{food:"CRC",salary:"CRC"}}],categories:[{id:"food",name:"Comida",type:"Gasto",active:true},{id:"salary",name:"Salario",type:"Ingreso",active:true}],movements:[{id:"income",date:"2026-11-28",period:"p",type:"Ingreso",amount:300000,currency:"CRC",categoryId:"salary",seq:1},{id:"usd",date:"2026-12-01",period:"p",type:"Gasto",amount:10,currency:"USD",fxBuy:480,fxSell:500,fxDate:"2026-12-01",categoryId:"food",seq:2}],movementSeq:2,debts:[],reserves:[],reserveMovements:[],reconciliations:[],sharedCharges:[],sharedChargeGroups:[],receivableRecurring:[],projects:[],projectLinks:[],projectPlans:[]});
let browser;
before(async()=>{browser=await chromium.launch({headless:true})});
after(async()=>{await browser?.close()});
const sha=b=>createHash("sha256").update(b).digest("hex");
const {PNG}=require("pngjs");
function pixelComparison(a,b){const x=PNG.sync.read(a),y=PNG.sync.read(b);assert.equal(x.width,y.width);assert.equal(x.height,y.height);let changed=0,large=0,minX=x.width,minY=x.height,maxX=-1,maxY=-1;for(let i=0;i<x.data.length;i+=4){let d=0;for(let c=0;c<4;c++)d=Math.max(d,Math.abs(x.data[i+c]-y.data[i+c]));if(d){changed++;if(d>24)large++;const col=(i/4)%x.width,row=Math.floor(i/4/x.width);minX=Math.min(minX,col);maxX=Math.max(maxX,col);minY=Math.min(minY,row);maxY=Math.max(maxY,row)}}return {changed,large,total:x.width*x.height,bounds:[minX,minY,maxX,maxY]}}
const assets={"mobile-pilot/desktop.css":"text/css","mobile-pilot/desktop.js":"application/javascript","mobile-pilot/public/split-fare.js":"application/javascript","site.webmanifest":"application/manifest+json"};
async function render(t,base,html,viewport){
 const context=await browser.newContext({viewport,deviceScaleFactor:1,locale:"es-CR",timezoneId:"America/Costa_Rica",colorScheme:"light",reducedMotion:"reduce",serviceWorkers:"block"});
 t.after(()=>context.close());
 await context.route("**/*",async route=>{
  const url=new URL(route.request().url()),name=url.pathname.slice(1);
  if(url.origin!==origin)return route.abort();
  if(name==="")return route.fulfill({contentType:"text/html",body:html});
  if(Object.hasOwn(assets,name))return route.fulfill({contentType:assets[name],body:fs.readFileSync(path.join(base,name))});
  return route.abort();
 });
 await context.addInitScript(({ledger})=>{
  localStorage.setItem("daniel_finanzas_local_v1",JSON.stringify(ledger));
  let n=0;Math.random=()=>0.123456789;
  Object.defineProperty(crypto,"randomUUID",{value:()=> "00000000-0000-4000-8000-"+String(++n).padStart(12,"0")});
 },{ledger:fixture()});
 const page=await context.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));page.on("dialog",d=>d.dismiss());
 await page.clock.setFixedTime(new Date("2026-12-03T18:00:00Z"));
 await page.goto(origin+"/",{waitUntil:"load"});
 await page.locator("#view-dashboard.active").waitFor({state:"visible"});
 await page.evaluate(()=>document.fonts.ready);
 const screenshots=[];
 for(const theme of ["light","dark"]){
  await page.locator('[data-theme-choice="'+theme+'"]').click();
  for(const view of ["dashboard","plan","movements"]){
   await page.locator('#nav [data-view="'+view+'"]').click();
   await page.locator("#view-"+view+".active").waitFor({state:"visible"});
   await page.mouse.move(0,0);
   const meta=await page.evaluate(()=>({nav:[...document.querySelectorAll("#nav button[data-view]")].map(b=>[b.dataset.view,b.hidden]),last:document.querySelector("#nav").lastElementChild.id,active:document.querySelector(".view.active")?.id,header:document.querySelector("header").getBoundingClientRect().height}));
   assert.equal(meta.last,"manageModulesBtn");
   assert.equal(meta.active,"view-"+view);
   // Allow initial dashboard layout, deferred canvas draws and CSS transitions to settle.
   // Require two consecutive identical captures within each context, not merely a delay.
   await page.waitForTimeout(600);
   let previous=null,stable=null,png;
   for(let i=0;i<8;i++){
    await page.waitForTimeout(150);
    png=await page.screenshot({animations:"disabled",caret:"hide",timeout:10000});const hash=sha(png);
    if(hash===previous){stable=hash;break}previous=hash;
   }
   assert(stable,"Unstable screenshot: "+theme+"/"+view);
   const visible=await page.evaluate(()=>({text:document.querySelector(".view.active").innerText,header:document.querySelector("header").innerText,rects:[...document.querySelectorAll(".view.active .card, .view.active canvas, header #nav")].filter(e=>e.getClientRects().length).map(e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]})}));
   screenshots.push({theme,view,meta,visible,hash:stable,png});
  }
 }
 assert.deepEqual(errors,[]);
 await context.close();return screenshots;
}
for(const [name,viewport] of [["desktop",{width:1440,height:900}],["mobile",{width:390,height:844}]]){
 test("F3.7 Chromium "+name+": six screenshot comparisons across original and reconstructed UI",async t=>{
  const a=await render(t,reference,fs.readFileSync(path.join(reference,"index.html"),"utf8"),viewport);
  const b=await render(t,candidate,buildCandidate(),viewport);
  for(let i=0;i<a.length;i++){
   const {png:ap,hash:ah,...am}=a[i],{png:bp,hash:bh,...bm}=b[i];
   assert.deepEqual(bm,am,"Visible content and layout "+name+" "+am.theme+"/"+am.view);
   const diff=pixelComparison(ap,bp);
   console.log(name+" "+am.theme+"/"+am.view+" "+JSON.stringify(diff));
   // Minor rasterization variation only, with identical text and layout.
   assert(diff.changed/diff.total<=0.001&&diff.large/diff.total<=0.0001,"Screenshot difference beyond raster tolerance: "+JSON.stringify(diff));
  }
  console.log(name+": 6/6 visual comparisons within 0.1% changed pixels and 0.01% high-delta pixels; identical visible content and layout");
 });
}
test("F3.7 Chromium: real IndexedDB, financial audit, pending changes and encrypted backup round-trip",async t=>{
 const context=await browser.newContext({serviceWorkers:"block"});t.after(()=>context.close());
 const allowed=new Set(["/foundation/app/src/service/module-read-model.mjs","/foundation/app/src/service/specialized-operations.mjs","/foundation/app/src/service/capital-operations.mjs","/foundation/app/src/service/budget-calendar.mjs","/foundation/app/src/service/dashboard-read-model.mjs","/foundation/app/src/profile/profile-context.mjs","/foundation/app/src/service/lab-application.mjs","/foundation/app/src/engine/financial-engine.mjs","/foundation/app/src/engine/financial-audit.mjs","/src/foundation/local/ledger-cache.mjs","/src/foundation/local/encrypted-ledger-store.mjs","/src/foundation/local/encrypted-vault.mjs","/src/foundation/local/sync-engine.mjs","/src/foundation/backup-codec.js","/src/foundation/backup-storage.js"]);
 await context.route("**/*",async route=>{
  const u=new URL(route.request().url());if(u.origin!==origin)return route.abort();
  if(u.pathname==="/")return route.fulfill({contentType:"text/html",body:"<!doctype html><title>Isolated financial rehearsal</title>"});
  if(allowed.has(u.pathname))return route.fulfill({contentType:"application/javascript",body:fs.readFileSync(path.join(root,u.pathname.slice(1)))});
  return route.abort();
 });
 const page=await context.newPage();await page.goto(origin+"/");
 for(const file of ["backup-codec.js","backup-storage.js"])await page.addScriptTag({url:origin+"/src/foundation/"+file});
 const result=await page.evaluate(async({ledger,origin,date})=>{
  const {createLabApplication}=await import("/foundation/app/src/service/lab-application.mjs");
  const opts={origin,productionOrigin:"https://prod.invalid",scope:"lab",profile:"daniel",authorize:async()=>({profile:"daniel",scopes:["lab"]}),backup:globalThis.OLOBackupStore,clock:()=>date+"T18:00:00.000Z"};
  let a=await createLabApplication(opts);
  await a.seed({raw:JSON.stringify(ledger),expectedGeneration:0,confirmation:"synthetic-lab-only"});
  const before=await a.view(date);
  await a.addCashMovement({movement:{id:"synthetic-browser-move-01",date,type:"Gasto",amount:2000,currency:"CRC",categoryId:"food",period:"p"},expectedGeneration:before.generation,asOf:date});
  a.lock();a=await createLabApplication(opts);const v=await a.view(date);
  const password="synthetic browser backup phrase",p=await a.prepareBackup({password,expectedGeneration:v.generation});
  const receipt=await a.verifyBackup({file:new File([p.text],p.id),password,expectedId:p.id,expectedGeneration:v.generation});
  a.lock();
  return {before:before.financial.operatingBalance.evidenceCRC,after:v.financial.operatingBalance.evidenceCRC,pending:v.pending,verified:receipt.verified,independent:receipt.independent,restoreAllowed:receipt.restoreAllowed};
 },{ledger:fixture(),origin,date});
 assert.deepEqual(result,{before:395000,after:393000,pending:true,verified:true,independent:false,restoreAllowed:false});
});

test("F4.3 Chromium: shared V12 header, distinct preferences, actual read-only financial view and session lock",async t=>{
 const context=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:"block"});t.after(()=>context.close());
 const base="/foundation/app/src/",shell=base+"ui/profile-lab.html";
 const allowed=new Set([shell,base+"styles/app.css",base+"ui/profile-ui.mjs",base+"profile/profile-context.mjs",base+"profile/ui-preferences.mjs",base+"service/lab-application.mjs",base+"service/module-read-model.mjs",base+"service/specialized-operations.mjs",base+"service/capital-operations.mjs",base+"service/budget-calendar.mjs",base+"service/dashboard-read-model.mjs",base+"engine/financial-engine.mjs",base+"engine/financial-audit.mjs","/src/foundation/local/ledger-cache.mjs","/src/foundation/local/encrypted-ledger-store.mjs","/src/foundation/local/encrypted-vault.mjs","/src/foundation/local/sync-engine.mjs","/src/foundation/backup-codec.js","/src/foundation/backup-storage.js"]);
 await context.route("**/*",async route=>{
  const u=new URL(route.request().url());if(u.origin!==origin||!allowed.has(u.pathname))return route.abort();
  return route.fulfill({contentType:u.pathname.endsWith(".html")?"text/html":u.pathname.endsWith(".css")?"text/css":"application/javascript",body:fs.readFileSync(path.join(root,u.pathname.slice(1)))});
 });
 const page=await context.newPage();await page.goto(origin+shell);
 for(const f of ["backup-codec.js","backup-storage.js"])await page.addScriptTag({url:origin+"/src/foundation/"+f});
 await page.evaluate(async({origin,date,ledger})=>{
  const {createLabApplication}=await import("/foundation/app/src/service/lab-application.mjs"),{mountProfileUI}=await import("/foundation/app/src/ui/profile-ui.mjs");
  window.actor="daniel";const authorize=async()=>({profile:window.actor,scopes:["lab"]});
  window.mount=async(profile,seed)=>{
   const app=await createLabApplication({origin,productionOrigin:"https://prod.invalid",scope:"lab",profile,authorize,backup:globalThis.OLOBackupStore});
   if(seed){const data=structuredClone(ledger);if(profile==="glory"){data.settings.payDays={first:15,second:30};data.periods[0].opening=200000}await app.seed({raw:JSON.stringify(data),expectedGeneration:0,confirmation:"synthetic-lab-only"})}
   window.app=app;window.ui=await mountProfileUI({document,app,profile,authorize,asOf:date});
  };await window.mount("daniel",true);
 },{origin,date,ledger:fixture()});
 assert.match(await page.locator("#profileContent").innerText(),/395/);
 await page.getByRole("heading",{name:"Evolución del saldo operativo"}).waitFor();
 await page.getByRole("heading",{name:"Ritmo de gasto"}).waitFor();
 await page.getByRole("heading",{name:"Estado por categoría"}).waitFor();
 await page.locator("#dashboard-level").selectOption("quarter");
 await page.getByRole("heading",{name:"Presupuesto vs. real · 2026-T4",exact:true}).waitFor();
 assert.equal(await page.locator("#dashboard-period").inputValue(),"2026-T4");
 await page.locator('#nav [data-view="movements"]').click();
 await page.locator("#cash-amount").waitFor();
 assert.equal(await page.locator("#dashboard-level").count(),0);
 await page.locator('#nav [data-view="dashboard"]').click();
 await page.getByRole("heading",{name:"Presupuesto vs. real · 2026-12",exact:true}).waitFor();
 assert.equal(await page.locator("#dashboard-level").inputValue(),"month");

 const points=page.locator('svg[aria-label="Evolución del saldo operativo real"] circle');
 assert((await points.count())>=1);
 await points.last().focus();
 assert.match(await page.locator('svg[aria-label="Evolución del saldo operativo real"]').locator("..").getByRole("status").innerText(),/2026-12-03/);

 assert.equal(await page.locator('#nav [data-view="shared"]').isVisible(),true);
 await page.locator('[data-theme-choice="dark"]').click();await page.waitForFunction(()=>document.documentElement.dataset.theme==="dark");
 await page.locator('[data-display-currency="USD"]').click();await page.waitForFunction(()=>document.querySelector('[data-display-currency="USD"]').classList.contains("active"));
 await page.locator("#manageModulesBtn").click();await page.locator("#modulesDialog").waitFor({state:"visible"});
 await page.locator('[data-profile-module="projects"]').check();await page.waitForFunction(()=>!document.querySelector('#nav [data-view="projects"]').hidden);
 await page.locator("#modulesDialog [data-close]").click();
 assert.equal(await page.locator("#nav").evaluate(n=>n.lastElementChild.id),"manageModulesBtn");
 await page.locator('#nav [data-view="movements"]').click();await page.locator("#profileContent table").waitFor({state:"visible"});assert.match(await page.locator("#profileContent").innerText(),/Equivalente histórico CRC/);assert.equal(await page.locator("#profileContent tbody tr").count(),2);
 await page.locator('#nav [data-view="plan"]').click();await page.getByRole("heading",{name:"Presupuesto por categoría"}).waitFor();
 assert.equal(await page.locator("#plan-level").inputValue(),"month");
 await page.locator("#plan-level").selectOption("period");await page.waitForFunction(()=>document.querySelector("#plan-interval")?.value==="p");
 await page.getByText("Detalle de asignaciones registradas",{exact:true}).click();
 assert.equal(await page.locator("#profileContent details table tbody tr").count(),2);
 await page.locator('#nav [data-view="dashboard"]').click();await page.getByRole("heading",{name:"Presupuesto vs. real · 2026-12",exact:true}).waitFor();
 await page.locator('#nav [data-view="plan"]').click();await page.getByRole("heading",{name:"Presupuesto por categoría"}).waitFor();assert.equal(await page.locator("#plan-level").inputValue(),"month");
 await page.locator('#nav [data-view="projects"]').click();await page.waitForFunction(()=>document.querySelector("#profileContent").innerText.includes("Sin registros para mostrar"));
 assert.equal(await page.evaluate(async()=> (await window.app.view("2026-12-03")).generation),1);
 await page.locator('#nav [data-view="movements"]').click();await page.locator("#cash-amount").fill("1000");await page.locator("#cash-description").fill("Synthetic UI expense");await page.getByRole("button",{name:"Guardar movimiento"}).click();
 await page.waitForFunction(()=>document.querySelector("#profileContent").innerText.includes("Synthetic UI expense"));
 await page.locator("#profileContent").getByRole("spinbutton",{name:/Monto /}).fill("2000");await page.getByRole("button",{name:"Actualizar monto"}).click();
 await page.waitForFunction(async()=> (await window.app.view("2026-12-03")).financial.operatingBalance.evidenceCRC===393000&&document.querySelector('input[aria-label^="Monto "]')?.value==="2000");
 await page.getByText("Editar detalles",{exact:true}).click();
 await page.locator('input[id^="edit-"][id$="-account"]').fill("Cuenta de ensayo");
 await page.locator('input[id^="edit-"][id$="-paymentMethod"]').fill("Tarjeta");
 await page.getByRole("button",{name:"Guardar cambios",exact:true}).click();
 await page.waitForFunction(async()=> (await window.app.view("2026-12-03",{},"movements")).cashForm?.editable[0]?.account==="Cuenta de ensayo");
 await page.waitForFunction(()=>document.querySelector('input[id^="edit-"][id$="-account"]')?.value==="Cuenta de ensayo"&&!document.querySelector('input[id^="edit-"][id$="-account"]')?.closest("details").open);
 assert.equal(await page.evaluate(async()=> (await window.app.view("2026-12-03")).financial.operatingBalance.evidenceCRC),393000);

 page.once("dialog",d=>d.accept());await page.getByRole("button",{name:"Eliminar",exact:true}).click();await page.waitForFunction(()=>!document.querySelector("#profileContent").innerText.includes("Synthetic UI expense"));
 await page.locator("#filter-search").fill("unmatched synthetic text");await page.getByRole("button",{name:"Aplicar filtros"}).click();await page.waitForFunction(()=>document.querySelector("#profileContent").innerText.includes("Sin registros para mostrar"));
 await page.getByRole("button",{name:"Limpiar filtros"}).click();await page.waitForFunction(()=>document.querySelectorAll("#profileContent tbody tr").length===2);
 await page.locator('#nav [data-view="dashboard"]').click();await page.getByText("Presupuesto vs. real · 2026-12",{exact:true}).waitFor();assert.match(await page.locator("#profileContent").innerText(),/Flujo de movimientos/);
 assert.equal(await page.evaluate(async()=> (await window.app.view("2026-12-03")).financial.operatingBalance.evidenceCRC),395000);
 await page.locator('#nav [data-view="plan"]').click();await page.locator("#budget-amount").fill("25000");await page.getByRole("button",{name:"Guardar asignación"}).click();
 await page.waitForFunction(async()=> (await window.app.view("2026-12-03",{},"plan")).budgetForm?.rows.find(r=>r.categoryId==="food")?.amount===25000);
 await page.getByText("Categorías",{exact:true}).click();await page.locator("#category-name").fill("Transporte prueba");await page.getByRole("button",{name:"Agregar categoría"}).click();
 await page.waitForFunction(async()=> (await window.app.view("2026-12-03",{},"plan")).budgetForm.categories.some(c=>c.name==="Transporte prueba"));
 assert.equal(await page.evaluate(async()=> (await window.app.view("2026-12-03")).financial.operatingBalance.evidenceCRC),395000);
 await page.locator('#nav [data-view="shared"]').click();await page.locator("#special-person").fill("Persona prueba");await page.locator("#special-description").fill("Cobro prueba");await page.locator("#special-amount").fill("1000");await page.getByRole("button",{name:"Guardar operación"}).click();
 await page.waitForFunction(async()=> (await window.app.view("2026-12-03",{},"shared")).specializedForm?.charges.length===1);
 await page.locator("#special-kind").selectOption("collect");await page.locator("#special-amount").fill("400");await page.getByRole("button",{name:"Guardar operación"}).click();
 await page.waitForFunction(async()=> (await window.app.view("2026-12-03")).financial.operatingBalance.evidenceCRC===395400);
 await page.locator("#manageModulesBtn").click();await page.locator("#modulesDialog").waitFor({state:"visible"});await page.locator('[data-profile-module="capital"]').check();await page.waitForFunction(()=>!document.querySelector('#nav [data-view="capital"]').hidden);await page.locator("#modulesDialog [data-close]").click();
 await page.locator('#nav [data-view="capital"]').click();await page.locator("#capital-name").fill("Meta prueba");await page.locator("#capital-target").fill("10000");await page.getByRole("button",{name:"Guardar",exact:true}).click();
 await page.waitForFunction(async()=> (await window.app.view("2026-12-03",{},"capital")).capitalForm?.reserves.length===1);
 await page.getByRole("progressbar",{name:"Avance de Meta prueba"}).waitFor();
 await page.locator("#capital-kind").selectOption("updateReserve");await page.locator("#capital-target").fill("15000");await page.getByRole("button",{name:"Guardar",exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('progress[aria-label="Avance de Meta prueba"]')?.max===15000);
 await page.locator("#capital-kind").selectOption("reserveTransfer");await page.locator("#capital-amount").fill("1000");await page.getByRole("button",{name:"Guardar",exact:true}).click();
 await page.waitForFunction(async()=> (await window.app.view("2026-12-03")).financial.operatingBalance.evidenceCRC===394400);
 await page.locator('#nav [data-view="projects"]').click();await page.locator("#capital-name").fill("Proyecto prueba");await page.locator("#capital-budget").fill("5000");await page.getByRole("button",{name:"Guardar",exact:true}).click();
 await page.waitForFunction(async()=> (await window.app.view("2026-12-03",{},"projects")).capitalForm?.projects.length===1);
 await page.locator("#profileContent p").filter({hasText:"Proyecto prueba · CRC"}).waitFor({state:"visible"});
 await page.locator('#nav [data-view="movements"]').click();await page.getByText("Captura móvil · importar borrador",{exact:true}).click();
 await page.locator("#mobile-draft").fill(JSON.stringify({format:"olo-lab-cash-v1",profile:"daniel",scope:"lab",movement:{id:"synthetic-browser-mobile",date:"2026-12-03",type:"Gasto",amount:400,currency:"CRC",categoryId:"food",period:"p"}}));await page.getByRole("button",{name:"Revisar borrador"}).click();await page.getByRole("button",{name:"Confirmar registro"}).click();
 await page.waitForFunction(async()=> (await window.app.view("2026-12-03")).financial.operatingBalance.evidenceCRC===394000);
 await page.locator('#nav [data-view="projects"]').click();await page.locator("#capital-kind").selectOption("createPlan");await page.locator("#capital-name").fill("Previsión prueba");await page.locator("#capital-amount").fill("1000");await page.locator("#capital-dueDate").fill("2026-12-20");await page.getByRole("button",{name:"Guardar",exact:true}).click();
 await page.waitForFunction(async()=> (await window.app.view("2026-12-03",{},"projects")).capitalForm?.projects[0]?.plans[0]?.remaining===1000);
 await page.getByText("Previsión prueba · 2026-12-20",{exact:false}).waitFor();
 await page.locator("#capital-kind").selectOption("updatePlan");await page.locator("#capital-amount").fill("1200");await page.getByRole("button",{name:"Guardar",exact:true}).click();
 await page.getByText("Previsión prueba · 2026-12-20 · Previsto CRC 1200",{exact:false}).waitFor();

 await page.locator('#nav [data-view="shared"]').click();await page.locator("#special-kind").selectOption("createGroup");await page.locator("#special-name").fill("Grupo prueba");await page.locator("#special-amount").fill("3000");await page.locator("#special-selfAmount").fill("1000");
 await page.getByRole("textbox",{name:"Persona del grupo"}).nth(0).fill("Persona A");await page.getByRole("textbox",{name:"Persona del grupo"}).nth(1).fill("Persona B");await page.getByRole("spinbutton",{name:"Parte del participante"}).nth(0).fill("1000");await page.getByRole("spinbutton",{name:"Parte del participante"}).nth(1).fill("1000");await page.getByRole("button",{name:"Guardar operación"}).click();
 await page.waitForFunction(async()=> (await window.app.view("2026-12-03",{},"shared")).specializedForm?.groups[0]?.remaining===2000);
 assert.equal(await page.evaluate(async()=> (await window.app.view("2026-12-03")).financial.operatingBalance.evidenceCRC),394000);
 await page.locator('#nav [data-view="plan"]').click();
 await page.getByText("Períodos e ingresos programados",{exact:true}).click();
 const next=await page.evaluate(async()=> (await window.app.view("2026-12-03",{},"plan")).budgetForm.calendar.next);
 if(next){await page.getByRole("button",{name:"Crear siguiente período"}).click();await page.waitForFunction(async key=> (await window.app.view("2026-12-03",{},"plan")).budgetForm.periods.some(p=>p.key===key),next.key)}
 await page.locator("#manageModulesBtn").click();await page.locator("#modulesDialog").waitFor({state:"visible"});await page.locator('[data-profile-module="debts"]').check();await page.waitForFunction(()=>!document.querySelector('#nav [data-view="debts"]').hidden);await page.locator("#modulesDialog [data-close]").click();
 await page.locator('#nav [data-view="debts"]').click();await page.locator("#special-name").fill("Tarjeta de ensayo");
 await page.locator("#special-amount").fill("50000");await page.locator("#special-minimum").fill("5000");await page.locator("#special-limit").fill("100000");await page.locator("#special-dueDay").fill("15");
 assert.equal(await page.locator("#special-installment").isVisible(),false);
 await page.getByRole("button",{name:"Guardar operación"}).click();
 await page.getByText("Tarjeta de ensayo · Saldo calculado:",{exact:false}).waitFor();
 await page.locator("#special-kind").selectOption("updateDebtTerms");await page.locator("#special-minimum").fill("4500");await page.getByRole("button",{name:"Guardar operación"}).click();
 await page.waitForFunction(async()=> (await window.app.view("2026-12-03",{},"debts")).specializedForm?.debts[0]?.terms.minimum===4500);
 await page.getByText("Tarjeta de ensayo · Saldo calculado:",{exact:false}).waitFor();
 await page.locator("#special-kind").selectOption("recordDebtStatement");
 await page.locator("#special-reference").fill("Estado de cuenta ficticio");await page.locator("#special-amount").fill("40000");
 page.once("dialog",d=>d.accept());await page.getByRole("button",{name:"Guardar operación"}).click();
 await page.waitForFunction(async()=> (await window.app.view("2026-12-03",{},"debts")).specializedForm?.debts[0]?.remaining===40000);
 await page.getByText("Simular pago mensual",{exact:true}).click();
 await page.locator("#debt-sim-payment").fill("10000");await page.locator("#debt-sim-annualRate").fill("0");
 await page.getByRole("button",{name:"Simular",exact:true}).click();
 await page.getByText("4 meses · Intereses:",{exact:false}).waitFor();

 assert.equal(await page.evaluate(async()=> (await window.app.view("2026-12-03")).financial.operatingBalance.evidenceCRC),394000);
 await page.evaluate(()=>{window.actor="glory"});await page.evaluate(()=>window.ui.refresh());
 assert.match(await page.locator("#profileStatus").innerText(),/bloqueada/);assert.equal(await page.locator("#profileContent").innerText(),"");
 // Fresh shell for the other authenticated profile, same browser storage.
 await page.reload();
 for(const f of ["backup-codec.js","backup-storage.js"])await page.addScriptTag({url:origin+"/src/foundation/"+f});
 const result=await page.evaluate(async({origin,date,ledger})=>{
  const {createLabApplication}=await import("/foundation/app/src/service/lab-application.mjs"),{mountProfileUI}=await import("/foundation/app/src/ui/profile-ui.mjs");
  const authorize=async()=>({profile:"glory",scopes:["lab"]}),app=await createLabApplication({origin,productionOrigin:"https://prod.invalid",scope:"lab",profile:"glory",authorize,backup:globalThis.OLOBackupStore});
  ledger.settings.payDays={first:15,second:30};ledger.periods[0].opening=200000;
  await app.seed({raw:JSON.stringify(ledger),expectedGeneration:0,confirmation:"synthetic-lab-only"});
  window.ui=await mountProfileUI({document,app,profile:"glory",authorize,asOf:date});
  return {theme:document.documentElement.dataset.theme,shared:document.querySelector('#nav [data-view="shared"]').hidden,projects:document.querySelector('#nav [data-view="projects"]').hidden,config:document.querySelector("#profilePaydays").textContent,balance:(await app.view(date)).financial.operatingBalance.evidenceCRC};
 },{origin,date,ledger:fixture()});
 assert.deepEqual(result,{theme:"light",shared:true,projects:true,config:"15 y 30",balance:495000});
});

test("F5.2.5 Chromium: all eight shared Lab modules visible, operable and bounded on mobile in both themes and profiles",async t=>{
 for(const profile of ["daniel","glory"]){
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:"block"});t.after(()=>context.close());
 const base="/foundation/app/src/",shell=base+"ui/profile-lab.html";
 const allowed=new Set([shell,base+"styles/app.css",base+"ui/profile-ui.mjs",base+"profile/profile-context.mjs",base+"profile/ui-preferences.mjs",base+"service/lab-application.mjs",base+"service/module-read-model.mjs",base+"service/specialized-operations.mjs",base+"service/capital-operations.mjs",base+"service/budget-calendar.mjs",base+"service/dashboard-read-model.mjs",base+"engine/financial-engine.mjs",base+"engine/financial-audit.mjs","/src/foundation/local/ledger-cache.mjs","/src/foundation/local/encrypted-ledger-store.mjs","/src/foundation/local/encrypted-vault.mjs","/src/foundation/local/sync-engine.mjs","/src/foundation/backup-codec.js","/src/foundation/backup-storage.js"]);
 await context.route("**/*",async route=>{
  const u=new URL(route.request().url());if(u.origin!==origin||!allowed.has(u.pathname))return route.abort();
  return route.fulfill({contentType:u.pathname.endsWith(".html")?"text/html":u.pathname.endsWith(".css")?"text/css":"application/javascript",body:fs.readFileSync(path.join(root,u.pathname.slice(1)))});
 });

 const page=await context.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));await page.goto(origin+shell);
 for(const f of ["backup-codec.js","backup-storage.js"])await page.addScriptTag({url:origin+"/src/foundation/"+f});
 await page.evaluate(async({origin,date,ledger,profile})=>{
  const {createLabApplication}=await import("/foundation/app/src/service/lab-application.mjs"),{mountProfileUI}=await import("/foundation/app/src/ui/profile-ui.mjs"),{openProfilePreferences}=await import("/foundation/app/src/profile/ui-preferences.mjs");
  const authorize=async()=>({profile,scopes:["lab"]}),app=await createLabApplication({origin,productionOrigin:"https://prod.invalid",scope:"lab",profile,authorize,backup:globalThis.OLOBackupStore});
  ledger.categories.push({id:"debt",name:"Debt",type:"Pago deuda"});
  await app.seed({raw:JSON.stringify(ledger),expectedGeneration:0,confirmation:"synthetic-lab-only"});
  const prefs=await openProfilePreferences({profile,authorize});
  await prefs.update({patch:{modules:{debts:true,shared:true,capital:true,projects:true,future:true}},expectedGeneration:0});prefs.close();
  window.ui=await mountProfileUI({document,app,profile,authorize,asOf:date});window.app=app;
 },{origin,date,ledger:fixture(),profile});
 for(const theme of ["light","dark"]){
  await page.locator('[data-theme-choice="'+theme+'"]').click();await page.waitForFunction(t=>document.documentElement.dataset.theme===t,theme);
  for(const [view,title] of [["dashboard","Inicio"],["plan","Presupuesto"],["movements","Movimientos"],["debts","Deudas"],["shared","Cobros"],["capital","Metas"],["projects","Proyectos"],["future","Futuro"]]){
   await page.locator('#nav [data-view="'+view+'"]').click();
   await page.waitForFunction(title=>document.querySelector("#profileTitle").textContent===title,title);
   const geometry=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,body:document.querySelector("#profileContent").getBoundingClientRect().width,form:[...document.querySelectorAll("#profileContent form")].length}));
   assert(geometry.scroll<=geometry.width+1,profile+"/"+theme+"/"+view+" page overflow "+JSON.stringify(geometry));
   assert(geometry.body<=geometry.width,profile+"/"+view+" content overflow");
   if(view!=="dashboard")assert(geometry.form>=1,profile+"/"+view+" missing form");
  }
 }
 assert.deepEqual(errors,[]);
 assert.equal(await page.evaluate(async()=> (await window.app.view("2026-12-03")).generation),1);
 await context.close();
 }
});

test("F5.3.3 Chromium: encrypted financial cache persists across document reload without plaintext fallback",async t=>{
 const context=await browser.newContext({serviceWorkers:"block"});t.after(()=>context.close());
 const allowed=new Set(["/foundation/app/src/service/module-read-model.mjs","/foundation/app/src/service/specialized-operations.mjs","/foundation/app/src/service/capital-operations.mjs","/foundation/app/src/service/budget-calendar.mjs","/foundation/app/src/service/dashboard-read-model.mjs","/foundation/app/src/profile/profile-context.mjs","/foundation/app/src/service/lab-application.mjs","/foundation/app/src/engine/financial-engine.mjs","/foundation/app/src/engine/financial-audit.mjs","/src/foundation/local/ledger-cache.mjs","/src/foundation/local/encrypted-ledger-store.mjs","/src/foundation/local/encrypted-vault.mjs","/src/foundation/local/sync-engine.mjs","/src/foundation/backup-codec.js","/src/foundation/backup-storage.js"]);
 await context.route("**/*",async route=>{
  const u=new URL(route.request().url());if(u.origin!==origin)return route.abort();
  if(u.pathname==="/")return route.fulfill({contentType:"text/html",body:"<!doctype html><title>Encrypted synthetic rehearsal</title>"});
  if(allowed.has(u.pathname))return route.fulfill({contentType:"application/javascript",body:fs.readFileSync(path.join(root,u.pathname.slice(1)))});
  return route.abort();
 });
 const page=await context.newPage();await page.goto(origin+"/");
 async function scripts(){for(const file of ["backup-codec.js","backup-storage.js"])await page.addScriptTag({url:origin+"/src/foundation/"+file})}
 await scripts();
 const before=await page.evaluate(async({ledger,origin,date})=>{
  const {createLabApplication}=await import("/foundation/app/src/service/lab-application.mjs");
  const app=await createLabApplication({origin,productionOrigin:"https://prod.invalid",scope:"lab",profile:"daniel",authorize:async()=>({profile:"daniel",scopes:["lab"]}),backup:globalThis.OLOBackupStore,encryptedCache:{confirmation:"synthetic-lab-only",mode:"create",password:"synthetic browser cache password"}});
  await app.seed({raw:JSON.stringify(ledger),expectedGeneration:0,confirmation:"synthetic-lab-only"});
  const v=await app.view(date);
  await app.addCashMovement({movement:{id:"synthetic-encrypted-browser",date,type:"Gasto",amount:2000,currency:"CRC",categoryId:"food",period:"p"},expectedGeneration:v.generation,asOf:date});
  const result=await app.view(date,{},"movements");app.lock();return result;
 },{ledger:fixture(),origin,date});
 assert.equal(before.financial.operatingBalance.evidenceCRC,393000);assert(before.pending);
 await page.reload();await scripts();
 const after=await page.evaluate(async({origin,date})=>{
  const {createLabApplication}=await import("/foundation/app/src/service/lab-application.mjs");
  const opts={origin,productionOrigin:"https://prod.invalid",scope:"lab",profile:"daniel",authorize:async()=>({profile:"daniel",scopes:["lab"]}),backup:globalThis.OLOBackupStore};
  const encryptedCache={confirmation:"synthetic-lab-only",mode:"unlock",password:"synthetic browser cache password"};
  let rejected=false;try{const wrong=await createLabApplication({...opts,encryptedCache:{...encryptedCache,password:"synthetic incorrect password"}});wrong.lock()}catch(e){rejected=/authentication/.test(e.message)}
  const app=await createLabApplication({...opts,encryptedCache}),view=await app.view(date,{},"movements");app.lock();
  const plain=await createLabApplication(opts),empty=(await plain.view(date)).empty;plain.lock();
  return {view,rejected,empty};
 },{origin,date});
 assert.deepEqual(after.view,before);assert.equal(after.rejected,true);assert.equal(after.empty,true);
});

test("Foundation closure Chromium: strict session lock clears already-rendered money and dialogs before the next command",async t=>{
 const context=await browser.newContext({serviceWorkers:"block"});t.after(()=>context.close());
 const base="/foundation/app/src/",shell=base+"ui/profile-lab.html";
 const allowed=new Set([shell,base+"styles/app.css",base+"ui/profile-ui.mjs",base+"ui/lab-bootstrap.mjs",base+"profile/profile-context.mjs",base+"profile/ui-preferences.mjs",base+"service/lab-application.mjs",base+"service/module-read-model.mjs",base+"service/specialized-operations.mjs",base+"service/capital-operations.mjs",base+"service/budget-calendar.mjs",base+"service/dashboard-read-model.mjs",base+"engine/financial-engine.mjs",base+"engine/financial-audit.mjs","/src/foundation/local/ledger-cache.mjs","/src/foundation/local/encrypted-ledger-store.mjs","/src/foundation/local/encrypted-vault.mjs","/src/foundation/local/sync-engine.mjs","/src/foundation/backup-codec.js","/src/foundation/backup-storage.js"]);
 await context.route("**/*",async route=>{const u=new URL(route.request().url());if(u.origin===origin&&u.pathname==="/auth/session"){assert.equal(route.request().headers()["x-olo-session-policy"],"strict-encrypted-lab");return route.fulfill({contentType:"application/json",body:JSON.stringify({profile:"daniel",sessionBinding:"a".repeat(64),expiresAt:10000})})}if(u.origin!==origin||!allowed.has(u.pathname))return route.abort();return route.fulfill({contentType:u.pathname.endsWith(".html")?"text/html":u.pathname.endsWith(".css")?"text/css":"application/javascript",body:fs.readFileSync(path.join(root,u.pathname.slice(1)))})});
 const page=await context.newPage();await page.goto(origin+shell);
 for(const f of ["backup-codec.js","backup-storage.js"])await page.addScriptTag({url:origin+"/src/foundation/"+f});
 await page.evaluate(async({origin,date,ledger})=>{
  const {startAuthenticatedLab}=await import("/foundation/app/src/ui/lab-bootstrap.mjs");
  window.opts={document,origin,productionOrigin:"https://prod.invalid",profile:"daniel",asOf:date,backup:globalThis.OLOBackupStore,sessionClock:()=>1000,password:"synthetic strict UI passphrase",confirmation:"start-synthetic-lab-only"};
  const mounted=await startAuthenticatedLab({...window.opts,mode:"create"});window.app=mounted.app;window.ui=mounted.ui;
  await window.app.seed({raw:JSON.stringify(ledger),expectedGeneration:0,confirmation:"synthetic-lab-only"});await window.ui.refresh();
 },{origin,date,ledger:fixture()});
 assert.match(await page.locator("#profileContent").innerText(),/395/);
 await page.locator("#oneSettingsBtn").click();await page.locator("#oneSettingsDialog").waitFor({state:"visible"});
 await page.locator("#lab-recovery-password").fill("synthetic independent backup phrase");
 const [download]=await Promise.all([page.waitForEvent("download"),page.getByRole("button",{name:"Exportar respaldo cifrado"}).click()]);
 assert.match(download.suggestedFilename(),/^olo-daniel-lab-[a-f0-9]{64}\.olo-device-recovery\.json$/);
 await page.getByText("Exportación iniciada.",{exact:false}).waitFor();
 const filePath=await download.path();
 await page.locator("#lab-recovery-file").setInputFiles({name:download.suggestedFilename(),mimeType:"application/json",buffer:fs.readFileSync(filePath)});
 await page.locator("#lab-recovery-password").fill("synthetic independent backup phrase");
 await page.getByRole("button",{name:"Verificar respaldo"}).click();
 await page.getByText("Archivo verificado. Almacenamiento independiente aún no certificado.",{exact:true}).waitFor();
 await page.evaluate(()=>window.dispatchEvent(new Event("offline")));
 assert.equal(await page.locator("#profileContent").innerText(),"");assert.match(await page.locator("#profileStatus").innerText(),/bloqueada/);
 assert.equal(await page.locator("#oneSettingsDialog").isVisible(),false);assert.equal(await page.locator("#profileIdentity").innerText(),"");
 assert.equal(await page.locator("#oneSettingsBtn").isDisabled(),true);
 await page.reload();for(const f of ["backup-codec.js","backup-storage.js"])await page.addScriptTag({url:origin+"/src/foundation/"+f});
 const recovered=await page.evaluate(async({origin,date})=>{const {startAuthenticatedLab}=await import("/foundation/app/src/ui/lab-bootstrap.mjs");const mounted=await startAuthenticatedLab({document,origin,productionOrigin:"https://prod.invalid",profile:"daniel",asOf:date,backup:globalThis.OLOBackupStore,sessionClock:()=>1000,password:"synthetic strict UI passphrase",confirmation:"start-synthetic-lab-only",mode:"unlock"});try{return (await mounted.app.view(date)).financial.operatingBalance.evidenceCRC}finally{mounted.lock()}},{origin,date});
 assert.equal(recovered,395000);
});

test("Foundation integrated entry: actual browser unlock screen, encrypted pull, lock and reopening",async t=>{
 const {buildSyntheticLabAssets}=require("../foundation/app/scripts/build-synthetic-lab.cjs");
 const assets=buildSyntheticLabAssets({origin,productionOrigin:"https://prod.invalid"});
 assert.equal(assets.deployAllowed,false);assert.equal(assets.get(origin+"/index.html"),null);assert.equal(assets.get(origin+"/.git/config"),null);
 assert.throws(()=>buildSyntheticLabAssets({origin:"https://example.com",productionOrigin:"https://prod.invalid"}),/Synthetic/);
 const context=await browser.newContext({viewport:{width:390,height:844},locale:"es-CR",timezoneId:"America/Costa_Rica",serviceWorkers:"block"});t.after(()=>context.close());
 const raw=JSON.stringify(fixture()),expiresAt=Math.floor(Date.now()/1000)+3600;let signedIn=false,pulls=0;
 await context.route("**/*",async route=>{
  const u=new URL(route.request().url());if(u.origin!==origin)return route.abort();
  if(u.pathname==="/auth/session")return route.fulfill({status:signedIn?200:401,contentType:"application/json",body:JSON.stringify(signedIn?{profile:"daniel",sessionBinding:"a".repeat(64),expiresAt}:{error:"authentication_required"})});
  if(u.pathname==="/api/v1/lab/ledger"){
   assert.equal(route.request().method(),"GET");assert.equal(route.request().headers()["x-olo-expected-profile"],"daniel");assert.equal(route.request().headers()["x-olo-session-binding"],"a".repeat(64));pulls++;
   return route.fulfill({contentType:"application/json",headers:{"X-OLO-Profile":"daniel","X-OLO-Scope":"lab","X-OLO-Revision":"1","X-OLO-SHA256":sha(raw)},body:raw});
  }
  const a=assets.get(u.href);if(!a)return route.abort();return route.fulfill(a);
 });
 const page=await context.newPage();await page.goto(origin+"/");
 await page.getByRole("button",{name:"Ingresar con Google"}).waitFor();assert.equal(await page.locator("#olo-profile-lab").isVisible(),false);
 signedIn=true;await page.reload();await page.getByRole("button",{name:"Abrir Lab"}).waitFor();
 const pass="synthetic entry passphrase";
 await page.locator("#lab-password").fill(pass);await page.locator('input[name="mode"][value="create"]').check();await page.locator("#lab-create-confirm").check();await page.getByRole("button",{name:"Abrir Lab"}).click();
 await page.locator("#olo-profile-lab").waitFor({state:"visible"});
 await page.locator("#oneSettingsBtn").click();await page.getByRole("button",{name:"Sincronizar",exact:true}).click();await page.getByText("Sincronización confirmada.",{exact:true}).waitFor();await page.locator("#oneSettingsDialog [data-close]").click();
 assert.equal(pulls,1);assert.match(await page.locator("#profileContent").innerText(),/395/);
 await page.evaluate(()=>window.dispatchEvent(new Event("offline")));await page.getByRole("button",{name:"Volver a ingresar"}).waitFor();assert.equal(await page.locator("#olo-profile-lab").isVisible(),false);assert.equal(await page.locator("#profileContent").innerText(),"");
 await page.getByRole("button",{name:"Volver a ingresar"}).click();await page.getByRole("button",{name:"Abrir Lab"}).waitFor();
 assert.equal(await page.locator('input[name="mode"][value="unlock"]').isChecked(),true);assert.equal(await page.locator("#lab-create-confirm").isChecked(),false);
 await page.locator("#lab-password").fill("synthetic wrong passphrase");await page.getByRole("button",{name:"Abrir Lab"}).click();await page.getByText("No se pudo abrir el almacenamiento.",{exact:false}).waitFor();assert.equal(await page.locator("#olo-profile-lab").isVisible(),false);
 await page.locator("#lab-password").fill(pass);await page.getByRole("button",{name:"Abrir Lab"}).click();await page.locator("#olo-profile-lab").waitFor({state:"visible"});assert.match(await page.locator("#profileContent").innerText(),/395/);assert.equal(pulls,1);
 for(const width of [390,1440]){
  await page.setViewportSize({width,height:900});
  for(const theme of ["light","dark"]){
   await page.locator('[data-theme-choice="'+theme+'"]').click();
   await page.waitForFunction(theme=>document.documentElement.dataset.theme===theme,theme);
   const layout=await page.evaluate(()=>{
    const rect=s=>{const r=document.querySelector(s).getBoundingClientRect();return {x:r.x,y:r.y,w:r.width}};
    return {width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,kpi:rect(".lab-kpis"),analysis:rect(".lab-dashboard-grid"),columns:getComputedStyle(document.querySelector(".lab-dashboard-grid")).gridTemplateColumns.split(" ").length,kpiColumns:getComputedStyle(document.querySelector(".lab-kpis")).gridTemplateColumns.split(" ").length,navLast:document.querySelector("#nav").lastElementChild.id};
   });
   assert(layout.scroll<=layout.width+1);assert.equal(layout.columns,width>840?2:1);assert.equal(layout.kpiColumns,width>480?2:1);assert.equal(layout.navLast,"manageModulesBtn");
   assert.equal(await page.getByRole("heading",{name:"Estado por categoría"}).count(),1);
   assert.match(await page.locator("#profileContent").innerText(),/395/);
  }
 }
});

test("Foundation browser end-to-end: verified host, signed synthetic sessions, two devices and profile isolation",async t=>{
 const {DatabaseSync}=require("node:sqlite"),{webcrypto}=require("node:crypto");
 const {buildSyntheticLabAssets}=require("../foundation/app/scripts/build-synthetic-lab.cjs");
 const {createSyntheticLabHost}=await import("../src/foundation/runtime/synthetic-lab-host.mjs");
 const productionOrigin="https://prod.invalid",now=Math.floor(Date.parse(date+"T18:00:00Z")/1000);
 const sql=p=>fs.readFileSync(path.join(root,"src/foundation",p),"utf8");
 function db(profile){
  const d=new DatabaseSync(":memory:",{enableForeignKeyConstraints:true});t.after(()=>d.close());
  if(profile==="auth"){d.exec(sql("auth/migrations/0001_auth.sql")+sql("auth/migrations/0002_lab_identity.sql"));d.exec("INSERT INTO olo_auth_identity VALUES(1,'lab',1)")}
  else{d.exec(sql("d1/migrations/0001_ledger.sql"));d.prepare("INSERT INTO olo_database_identity VALUES(1,?,'lab',1)").run(profile)}
  const convert=a=>a.map(v=>v instanceof ArrayBuffer?new Uint8Array(v):v);
  const wrap=(q,a=[])=>({bind(...b){return wrap(q,b)},async first(){return d.prepare(q).get(...convert(a))??null},async all(){return {success:true,results:d.prepare(q).all(...convert(a))}},exec(){d.prepare(q).run(...convert(a));return {success:true}},async run(){return this.exec()}});
  return {d,binding:{prepare:wrap,async batch(items){d.exec("BEGIN");try{const result=items.map(i=>i.exec());d.exec("COMMIT");return result}catch(e){d.exec("ROLLBACK");throw e}}}};
 }
 const a=db("auth"),d=db("daniel"),g=db("glory");
 const {privateKey,publicKey}=await webcrypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
 const jwk={...await webcrypto.subtle.exportKey("jwk",publicKey),kid:"synthetic",alg:"RS256",use:"sig"};
 const clientId="synthetic.apps.googleusercontent.com",subjects={daniel:"browser-daniel",glory:"browser-glory"};
 let subject,nonce;
 const b64=v=>Buffer.from(JSON.stringify(v)).toString("base64url");
 const fetcher=async url=>{
  if(url==="https://www.googleapis.com/oauth2/v3/certs")return Response.json({keys:[jwk]});
  if(url==="https://oauth2.googleapis.com/token"){
   const input=b64({alg:"RS256",kid:"synthetic"})+"."+b64({iss:"https://accounts.google.com",aud:clientId,sub:subject,nonce,iat:now,exp:now+3600});
   const sig=await webcrypto.subtle.sign("RSASSA-PKCS1-v1_5",privateKey,Buffer.from(input));return Response.json({id_token:input+"."+Buffer.from(sig).toString("base64url")});
  }throw Error("Unexpected network destination");
 };
 const assets=buildSyntheticLabAssets({origin,productionOrigin}),host=await createSyntheticLabHost({assets,expectedDigest:assets.digest,confirmation:"compose-synthetic-lab-only",origin,productionOrigin,env:{OLO_RUNTIME_MODE:"lab-only",OLO_ENABLE_LAB_WRITES:"explicitly-enabled",OLO_AUTH_LAB:a.binding,OLO_DANIEL_LAB:d.binding,OLO_GLORY_LAB:g.binding},clientId,clientSecret:"synthetic-secret",subjects,clock:()=>now,fetcher});
 const call=(route,method="GET",cookie="",extra={},body)=>host.fetch(new Request(origin+route,{method,headers:{origin,cookie,...extra},body}));
 async function login(profile){
  subject=subjects[profile];const start=await call("/auth/google/start","POST");assert.equal(start.status,303);
  const u=new URL(start.headers.get("location"));nonce=u.searchParams.get("nonce");
  const loginCookie=start.headers.getSetCookie()[0].split(";")[0];
  const cb=await call("/auth/google/callback?code=synthetic&state="+u.searchParams.get("state"),"GET",loginCookie);assert.equal(cb.status,303);
  const cookie=cb.headers.getSetCookie().find(c=>c.startsWith("__Host-olo_session=")).split(";")[0];
  const r=await call("/auth/session","GET",cookie,{"X-OLO-Session-Policy":"strict-encrypted-lab"});assert.equal(r.status,200);
  const actor=await r.json();assert.equal(actor.profile,profile);return {cookie,binding:actor.sessionBinding};
 }
 const initial=fixture(),other=structuredClone(initial);other.periods[0].opening=200000;
 async function seed(profile,ledger,session){
  const r=await call("/api/v1/lab/ledger","PUT",session.cookie,{"Content-Type":"application/json","X-OLO-Expected-Profile":profile,"X-OLO-Session-Binding":session.binding,"X-OLO-Parent-Revision":"0","X-OLO-Operation-Id":"synthetic-browser-seed-"+profile},JSON.stringify(ledger));assert.equal(r.status,201);
 }
 const session=await login("daniel"),glory=await login("glory");await seed("daniel",initial,session);await seed("glory",other,glory);
 const count=db=>db.d.prepare("SELECT count(*) n FROM olo_ledger_revision").get().n;
 const pass="synthetic end to end password";
 async function open(session,profile,width){
  const context=await browser.newContext({viewport:{width,height:900},locale:"es-CR",timezoneId:"America/Costa_Rica",serviceWorkers:"block"});t.after(()=>context.close());
  const cookie=session.cookie.split("=");await context.addCookies([{name:cookie[0],value:cookie[1],url:origin,httpOnly:true,secure:true,sameSite:"Lax"}]);
  await context.route("**/*",async route=>{
   const req=route.request();if(new URL(req.url()).origin!==origin)return route.abort();
   const headers=await req.allHeaders(),body=req.postDataBuffer();
   const response=await host.fetch(new Request(req.url(),{method:req.method(),headers,...(body?{body}:{})}));
   return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
  });
  const page=await context.newPage();await page.clock.setFixedTime(new Date(now*1000));
  await page.goto(origin+"/");await page.getByRole("button",{name:"Abrir Lab"}).waitFor();
  assert.equal(await page.locator("#lab-profile").innerText(),profile==="daniel"?"Perfil Daniel":"Perfil Glory");
  await page.locator("#lab-password").fill(pass);await page.locator('input[name="mode"][value="create"]').check();await page.locator("#lab-create-confirm").check();await page.getByRole("button",{name:"Abrir Lab"}).click();await page.locator("#olo-profile-lab").waitFor({state:"visible"});
  return {context,page};
 }
 async function sync(page){
  await page.locator("#oneSettingsBtn").click();await page.getByRole("button",{name:"Sincronizar",exact:true}).click();await page.getByText("Sincronización confirmada.",{exact:true}).waitFor();await page.locator("#oneSettingsDialog [data-close]").click();
 }
 const one=await open(session,"daniel",1440);await sync(one.page);assert.match(await one.page.locator("#profileContent").innerText(),/395/);
 await one.page.locator('#nav [data-view="movements"]').click();await one.page.locator("#cash-amount").fill("1000");await one.page.locator("#cash-description").fill("Synthetic cross-device expense");await one.page.getByRole("button",{name:"Guardar movimiento"}).click();
 await one.page.getByText("Synthetic cross-device expense",{exact:true}).first().waitFor();
 await sync(one.page);assert.equal(count(d),2);assert.equal(count(g),1);await one.context.close();
 const two=await open(session,"daniel",390);await sync(two.page);assert.match(await two.page.locator("#profileContent").innerText(),/394/);
 await two.page.locator('#nav [data-view="movements"]').click();await two.page.getByText("Synthetic cross-device expense",{exact:true}).first().waitFor();await two.context.close();
 const three=await open(glory,"glory",390);await sync(three.page);assert.match(await three.page.locator("#profileContent").innerText(),/495/);
 await three.page.locator('#nav [data-view="movements"]').click();await three.page.locator("#cash-amount").waitFor();assert.equal(await three.page.getByText("Synthetic cross-device expense",{exact:true}).count(),0);
 const cross=await call("/api/v1/lab/ledger","GET",glory.cookie,{"X-OLO-Expected-Profile":"daniel","X-OLO-Session-Binding":glory.binding});assert.equal(cross.status,403);
 assert.equal(count(d),2);assert.equal(count(g),1);
});

test("V20 auth-only HTML form sends same origin and generates correct Google redirect without external navigation",async t=>{
 const {createRealLabAuthOnly}=await import("../src/foundation/runtime/real-lab-auth-only.mjs");
 const host="https://olo-foundation-lab.one-less-one-rastro.workers.dev",key="a".repeat(64);
 let inserts=0,postOrigin,redirect,status,external=0;
 const db={prepare(sql){return {async first(){return {environment:"lab",storage_schema:1}},bind(){return {async run(){if(sql.startsWith("INSERT INTO olo_login_challenge"))inserts++;return {success:true}}}}}}};
 const env={OLO_AUTH_LAB:db,OLO_GOOGLE_CLIENT_ID:"synthetic.apps.googleusercontent.com",OLO_GOOGLE_CLIENT_SECRET:"synthetic",OLO_GOOGLE_SUB_DANIEL:"synthetic-daniel",OLO_LAB_DIAGNOSTIC_TOKEN:key};
 const worker=createRealLabAuthOnly({fetcher:async()=>{throw Error("No real Google calls")}});
 const context=await browser.newContext({serviceWorkers:"block"});t.after(()=>context.close());
 await context.route("**/*",async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==host){external++;return route.abort()}
  const headers=await req.allHeaders(),method=req.method();
  if(method==="POST")postOrigin=headers.origin;
  const response=await worker.fetch(new Request(req.url(),{method,headers,...(method==="POST"?{body:req.postDataBuffer()}: {})}),env);
  if(method==="POST"){
   status=response.status;redirect=response.headers.get("location");
   // Stop at the Worker boundary: never forward a synthetic OAuth redirect to a real provider.
   return route.fulfill({status:200,contentType:"text/plain",body:"Captured worker response"});
  }
  return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
 });
 const page=await context.newPage();await page.goto(host+"/");await page.locator("#key").fill(key);
 await Promise.all([page.waitForURL(host+"/auth/google/start"),page.getByRole("button",{name:"Continuar con Google"}).click()]);
 assert.equal(await page.locator("body").innerText(),"Captured worker response");
 assert.equal(postOrigin,host);assert.equal(inserts,1);assert.equal(status,303);assert.equal(external,0);
 const url=new URL(redirect);assert.equal(url.origin,"https://accounts.google.com");assert.equal(url.pathname,"/o/oauth2/v2/auth");
 assert.equal(url.searchParams.get("client_id"),env.OLO_GOOGLE_CLIENT_ID);assert.equal(url.searchParams.get("redirect_uri"),host+"/auth/google/callback");assert.equal(url.searchParams.get("scope"),"openid");assert.equal(url.searchParams.get("code_challenge_method"),"S256");assert(!redirect.includes(key));
});

test("V20 authenticated visual preview navigation and responsive layout without ledger access",async t=>{
 const {createRealLabPreview}=await import("../src/foundation/runtime/real-lab-preview.mjs");
 const host="https://olo-foundation-lab.one-less-one-rastro.workers.dev";
 const css=fs.readFileSync(path.join(root,"foundation/app/src/styles/app.css"),"utf8");
 const worker=createRealLabPreview({css,auth:{async fetch(request){
  assert.equal(new URL(request.url).pathname,"/auth/session");return Response.json({profile:"daniel"});
 }}});
 for(const width of [1440,390]){
  const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:"block"});t.after(()=>context.close());
  await context.route("**/*",async route=>{
   const req=route.request();if(new URL(req.url()).origin!==host)return route.abort();
   const response=await worker.fetch(new Request(req.url(),{method:req.method(),headers:await req.allHeaders()}),{});
   return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
  });
  const page=await context.newPage();await page.goto(host+"/preview/light/inicio");await page.getByRole("heading",{name:"Inicio",exact:true}).waitFor();
  for(const label of ["Presupuesto","Movimientos","Inicio"]){
   await page.getByRole("button",{name:label,exact:true}).click();await page.getByRole("heading",{name:label,exact:true}).waitFor();
   assert(await page.getByText(/Datos ficticios/).isVisible());
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2));
  }
  async function assertUtilityContrast(){
   for(const name of ["Cambiar tema","Cerrar sesión"]){
    const button=page.getByRole("button",{name,exact:true});assert(await button.isVisible());
    const ratio=await button.evaluate(el=>{
     const s=getComputedStyle(el),rgb=v=>(v.match(/[\d.]+/g)||[]).map(Number),l=v=>{const c=rgb(v).slice(0,3).map(n=>{n/=255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4});return .2126*c[0]+.7152*c[1]+.0722*c[2]};
     const fg=l(s.color),bg=l(s.backgroundColor);return (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05);
    });assert(ratio>=4.5,name+" contrast "+ratio);
   }
  }
  await assertUtilityContrast();
  await page.getByRole("button",{name:"Cambiar tema"}).click();assert.equal(await page.locator("html").getAttribute("data-theme"),"dark");
  await assertUtilityContrast();assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2));await context.close();
 }
});

test("V20 preview interval changes audited fictional flows while current balance stays stable",async t=>{
 const {createRealLabPreview}=await import("../src/foundation/runtime/real-lab-preview.mjs");
 const host="https://olo-foundation-lab.one-less-one-rastro.workers.dev",css=fs.readFileSync(path.join(root,"foundation/app/src/styles/app.css"),"utf8");
 const worker=createRealLabPreview({css,auth:{async fetch(){return Response.json({profile:"daniel"})}}});
 const context=await browser.newContext({viewport:{width:390,height:900},serviceWorkers:"block"});t.after(()=>context.close());
 await context.route("**/*",async route=>{const req=route.request();if(new URL(req.url()).origin!==host)return route.abort();const r=await worker.fetch(new Request(req.url(),{method:req.method()}),{});return route.fulfill({status:r.status,headers:Object.fromEntries(r.headers),body:await r.text()})});
 const page=await context.newPage();await page.goto(host+"/preview/light/inicio");
 const balance=await page.locator(".preview-kpis .value").first().innerText();
 await page.getByRole("button",{name:"Quincena financiera",exact:true}).click();
 assert.equal(await page.locator(".preview-kpis .value").first().innerText(),balance);
 await page.getByRole("button",{name:"Movimientos",exact:true}).click();
 assert.equal(await page.locator("tbody tr").count(),1);assert.match(await page.locator("tbody").innerText(),/\$20/);
 await page.getByRole("button",{name:"Trimestre",exact:true}).click();assert.equal(await page.locator("tbody tr").count(),9);
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2));
});
