import {test} from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {REFERENCE,DEVELOPMENT,REQUIREMENTS,releaseReadiness,requireReleaseAuthorization} from "../src/foundation/release/readiness.mjs";
const cli=new URL("../scripts/check-foundation-release.mjs",import.meta.url);
import {fileURLToPath} from "node:url";
function run(...args){return spawnSync(process.execPath,[fileURLToPath(cli),...args],{encoding:"utf8",env:{...process.env,OLO_RELEASE_APPROVED:"true",OLO_ENABLE_PRODUCTION_WRITES:"true",CI:"true"},timeout:10000})}
test("F5.1: release inventory distinguishes development evidence from 15 unresolved critical release requirements",()=>{
 const r=releaseReadiness();assert.equal(r.reference.technicalPassed+r.reference.browserPassed,140);assert.equal(r.development.length,4);assert(r.development.every(x=>x.status==="rehearsed"));
 assert.equal(r.requirements.length,15);assert.equal(new Set(r.requirements.map(x=>x.id)).size,15);
 assert.deepEqual(r.counts,{critical:15,partial:7,missing:8,releaseVerified:0});
 assert(r.requirements.every(x=>x.observation&&x.required&&["missing","partial"].includes(x.status)));
 assert.equal(r.releaseAllowed,false);assert.equal(r.labDeploymentAllowed,false);assert.equal(r.privateImportAllowed,false);assert.equal(r.productionWriteAllowed,false);
});
test("F5.1: no forged approval flags, synthetic results or mutated report authorize a release",()=>{
 const r=releaseReadiness();r.releaseAllowed=true;r.requirements.length=0;r.reference.production.daniel="fake";
 assert.equal(releaseReadiness().requirements.length,15);assert.equal(releaseReadiness().reference.production.daniel,REFERENCE.production.daniel);
 assert.throws(()=>requireReleaseAuthorization({approved:true,testsPassed:100000,releaseAllowed:true}),/blocked/);
 assert(Object.isFrozen(REFERENCE.production));assert(Object.isFrozen(DEVELOPMENT));assert(Object.isFrozen(REQUIREMENTS));assert(REQUIREMENTS.every(Object.isFrozen));
});
test("F5.1: executable report succeeds, explicit release authorization exits nonzero, unknown arguments rejected",()=>{
 const r=run("--report");assert.equal(r.status,0);assert.equal(JSON.parse(r.stdout).releaseAllowed,false);
 const blocked=run("--assert-blocked");assert.equal(blocked.status,0);
 const denied=run("--authorize-release");assert.equal(denied.status,1);assert.match(denied.stderr,/15 unresolved critical requirements/);
 assert.equal(run("--force").status,2);assert.equal(run("--authorize-release","--force").status,2);
});
test("F5.1: isolated development workflow checks gate without any deploy step or write permission",()=>{
 const wf=readFileSync(new URL("../.github/workflows/foundation.yml",import.meta.url),"utf8");
 assert.match(wf,/branches: \['foundation\/\*\*'\]/);assert.match(wf,/permissions:\s*\n\s+contents: read/);
 assert.match(wf,/node scripts\/check-foundation-release\.mjs --assert-blocked/);
 assert.doesNotMatch(wf,/\b(?:pages|contents|id-token|deployments): write|uses:.*(?:deploy|upload-pages-artifact)|wrangler deploy/i);
});

test("F5.2.6e: parity report maps every incomplete area to release blockers without authorizing live Lab",()=>{
 const r=releaseReadiness(),p=r.functionalParity;
 assert.equal(p.reference.technical+p.reference.browser,175);
 assert.equal(p.areas.length,11);assert.equal(new Set(p.areas.map(x=>x.id)).size,11);
 assert(p.areas.every(x=>x.status==="partial"&&x.verified&&x.missing&&x.requirements.length&&x.requirements.every(id=>REQUIREMENTS.some(r=>r.id===id))));
 assert.equal(p.fullParity,false);assert.equal(p.productionReplacementAllowed,false);assert.equal(p.liveLabActivationAllowed,false);assert.equal(p.syntheticInfrastructureDevelopmentAllowed,true);
 p.areas.length=0;p.fullParity=true;assert.equal(releaseReadiness().functionalParity.areas.length,11);assert.equal(releaseReadiness().releaseAllowed,false);
});
