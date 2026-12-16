import {readFileSync,writeFileSync} from "node:fs";
import {authOnlyBundle} from "./build-auth-only.mjs";
const read=p=>readFileSync(new URL("../../"+p,import.meta.url),"utf8");
const strip=s=>s.replace(/^import .*;\n/gm,"").replace(/^export (function|const) /gm,"$1 ");
const pack=(name,s,exports,pre)=>"const "+name+"=(()=>{\n"+pre+"\n"+strip(s)+"\nreturn {"+exports.join(",")+"};\n})();\n";
export function previewBundle(){
 const original=authOnlyBundle(),marker="export default createRealLabAuthOnly();";
 if(original.split(marker).length!==2)throw Error("Auth bundle entry changed");
 const modules=[["engine","foundation/app/src/engine/financial-engine.mjs",["createFinancialEngine"],""],["audit","foundation/app/src/engine/financial-audit.mjs",["auditFinancialLedger","recordedCRC"],"const {createFinancialEngine}=engine;"],["calendar","foundation/app/src/service/budget-calendar.mjs",["remainingFinancialHorizon"],""],["shared","foundation/app/src/service/dashboard-read-model.mjs",["dashboardReadModel"],"const {auditFinancialLedger,recordedCRC}=audit;const {remainingFinancialHorizon}=calendar;"],["demo","src/foundation/runtime/preview-demo-model.mjs",["demoReadModel"],"const {createFinancialEngine}=engine;const {auditFinancialLedger,recordedCRC}=audit;const {dashboardReadModel}=shared;"]];
 const code=modules.map(([name,path,exports,pre])=>pack(name,read(path),exports,pre)).join("");
 return original.replace(marker,"const previewAuth=createRealLabAuthOnly();")+"\n"+code+"const {demoReadModel}=demo;\n"+strip(read("src/foundation/runtime/real-lab-preview.mjs"))+"\nexport default createRealLabPreview({auth:previewAuth,css:"+JSON.stringify(read("foundation/app/src/styles/app.css"))+"});\n";
}
if(process.argv[1]&&new URL("file://"+process.argv[1]).href===import.meta.url){
 const target=new URL("../../foundation/worker/read-only-preview.mjs",import.meta.url),expected=previewBundle();
 if(process.argv.includes("--check")){if(readFileSync(target,"utf8")!==expected)throw Error("Preview bundle mismatch")}else writeFileSync(target,expected);
}
