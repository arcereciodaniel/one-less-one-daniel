"use strict";
const fs=require("node:fs"),path=require("node:path"),{createHash}=require("node:crypto");
const root=path.resolve(__dirname,"../src/foundation");
function build(){
 const script=["backup-codec.js","backup-storage.js","recovery-core.js","recovery-ui.js"].map(f=>fs.readFileSync(path.join(root,f),"utf8")).join("\n;\n");
 if(/<\/script/i.test(script))throw Error("Unexpected script closing tag");
 const hash=createHash("sha256").update(script).digest("base64");
 const csp="default-src 'none'; script-src 'sha256-"+hash+"'; style-src 'unsafe-inline'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
 return fs.readFileSync(path.join(root,"recovery-template.html"),"utf8").replace("__CSP__",()=>csp).replace("__SCRIPT__",()=>script);
}
if(require.main===module){
 const out=process.argv[2];if(!out)throw Error("Explicit output file required");
 fs.writeFileSync(out,build(),{flag:"wx"});
}
module.exports={build};
