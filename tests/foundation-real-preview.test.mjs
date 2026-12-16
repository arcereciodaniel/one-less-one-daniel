import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {previewBundle} from "../scripts/foundation/build-preview.mjs";
import {createRealLabPreview} from "../src/foundation/runtime/real-lab-preview.mjs";
const origin="https://olo-foundation-lab.one-less-one-rastro.workers.dev";
test("V20 read-only preview artifact is reproducible and keeps financial API disabled",async()=>{
 const bytes=readFileSync(new URL("../foundation/worker/read-only-preview.mjs",import.meta.url),"utf8");
 assert.equal(bytes,previewBundle());assert(!bytes.includes("/api/v1/"));
 const {default:worker}=await import("../foundation/worker/read-only-preview.mjs");
 const db={prepare(){throw Error("Unexpected DB access")}};
 const env={OLO_AUTH_LAB:db};
 for(const path of ["/api/v1/lab/ledger","/api/v1/production/ledger"])assert.equal((await worker.fetch(new Request(origin+path),env)).status,404);
});
test("V20 preview validates session every request, restricts methods and serves only fictional views",async()=>{
 let profile=null,calls=0;
 const auth={async fetch(request){assert.equal(new URL(request.url).pathname,"/auth/session");calls++;return profile?Response.json({profile}):new Response(null,{status:401})}};
 const worker=createRealLabPreview({auth,css:"body{color:black}"}),call=(path,method="GET")=>worker.fetch(new Request(origin+path,{method}),{});
 for(const path of ["/preview","/preview/style.css","/preview/light/inicio"])assert.equal((await call(path)).status,401);
 assert.equal((await call("/preview/light/inicio","POST")).status,405);
 assert.equal((await call("/preview/light/inicio?profile=glory")).status,404);
 assert.equal((await call("/preview/unknown")).status,404);
 assert.equal((await worker.fetch(new Request("https://other.invalid/preview"))).status,404);
 assert.equal(calls,3);
 for(const [id,label] of [["daniel","Daniel"],["glory","Gloriana"]]){
  profile=id;assert.equal((await call("/preview")).status,303);
  assert.equal((await call("/preview/style.css")).headers.get("content-type"),"text/css; charset=utf-8");
  for(const theme of ["light","dark"])for(const view of ["inicio","presupuesto","movimientos"]){
   const r=await call("/preview/"+theme+"/"+view);assert.equal(r.status,200);assert.equal(r.headers.get("cache-control"),"no-store, private");const html=await r.text();
   assert(html.includes("Datos ficticios"));assert(html.includes("Solo consulta"));assert(html.includes("· "+label+" ·"));assert(!html.includes("<script"));assert(!html.includes("localStorage"));assert(html.includes('data-theme="'+theme+'"'));
  }
 }
 profile=null;assert.equal((await call("/preview/dark/movimientos")).status,401);
});
