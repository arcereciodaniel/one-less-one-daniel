import {readFileSync,writeFileSync} from "node:fs";
import {authOnlyBundle} from "./build-auth-only.mjs";
const read=p=>readFileSync(new URL("../../"+p,import.meta.url),"utf8");
export function previewBundle(){
 const original=authOnlyBundle(),marker="export default createRealLabAuthOnly();";
 if(original.split(marker).length!==2)throw Error("Auth bundle entry changed");
 const adapter=read("src/foundation/runtime/real-lab-preview.mjs").replace(/^export function /gm,"function ");
 const css=read("foundation/app/src/styles/app.css");
 return original.replace(marker,"const previewAuth=createRealLabAuthOnly();")+"\n"+adapter+"\nexport default createRealLabPreview({auth:previewAuth,css:"+JSON.stringify(css)+"});\n";
}
if(process.argv[1]&&new URL("file://"+process.argv[1]).href===import.meta.url){
 const target=new URL("../../foundation/worker/read-only-preview.mjs",import.meta.url),expected=previewBundle();
 if(process.argv.includes("--check")){if(readFileSync(target,"utf8")!==expected)throw Error("Preview bundle mismatch")}else writeFileSync(target,expected);
}
