import {readFileSync,writeFileSync} from "node:fs";
const read=p=>readFileSync(new URL("../../"+p,import.meta.url),"utf8");
const strip=s=>s.replace(/^import .*;\n/gm,"").replace(/^export function /gm,"function ").replace(/^export async function /gm,"async function ");
export function authOnlyBundle(){return "// Generated from Foundation auth modules. Authentication only; no financial access.\n"+["src/foundation/auth/google-auth.mjs","src/foundation/auth/auth-store.mjs","src/foundation/runtime/real-lab-auth-only.mjs"].map(p=>strip(read(p))).join("\n")}
if(process.argv[1]&&new URL("file://"+process.argv[1]).href===import.meta.url){const path=new URL("../../foundation/worker/auth-only.mjs",import.meta.url),expected=authOnlyBundle();if(process.argv.includes("--check")){if(readFileSync(path,"utf8")!==expected)throw Error("Auth-only bundle mismatch")}else writeFileSync(path,expected)}
