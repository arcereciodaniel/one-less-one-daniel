import {releaseReadiness,requireReleaseAuthorization} from "../src/foundation/release/readiness.mjs";
const mode=process.argv[2]||"--report";
if(process.argv.length>3||!["--report","--assert-blocked","--authorize-release"].includes(mode)){console.error("Usage: node scripts/check-foundation-release.mjs [--report|--assert-blocked|--authorize-release]");process.exitCode=2}
else if(mode==="--authorize-release"){
 try{requireReleaseAuthorization();throw Error("Unexpected authorization")}catch(e){console.error(e.message);process.exitCode=1}
}else{
 const r=releaseReadiness();
 console.log(JSON.stringify(r,null,2));
 if(mode==="--assert-blocked"&&(r.releaseAllowed||r.labDeploymentAllowed||r.privateImportAllowed||r.productionWriteAllowed||r.counts.critical===0))process.exitCode=1;
}
