import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createProfileContext,resolveProfilePreferences,describeLegacyImport} from "../foundation/app/src/profile/profile-context.mjs";
import {openLocalLedger} from "../src/foundation/local/ledger-cache.mjs";
import {IDBFactory} from "fake-indexeddb";
const inventory=JSON.parse(readFileSync(new URL("../foundation/app/src/profile/legacy-inventory.json",import.meta.url),"utf8"));
const ctx=(profile,scope="lab")=>createProfileContext({actor:{profile,scopes:[scope]},scope});
const ledger=()=>({version:6.2,settings:{},periods:[],movements:[],debts:[],categories:[],reserves:[]});
test("F4.1: one shared profile contract reproduces historical defaults independently",()=>{
 for(const profile of ["daniel","glory"]){
  const c=ctx(profile),r=resolveProfilePreferences({context:c,ledger:ledger()}),f=inventory.profiles[profile];
  assert.deepEqual(c.defaultPayDays,f.payDays);assert.deepEqual(r.payDays,f.payDays);
  assert.equal(r.modules.shared,f.showCollections);assert.deepEqual(c.legacyOptional,f.optionalModules);
  assert.equal(c.legacyVersion,f.version);assert.deepEqual(c.availableModules,["dashboard","plan","movements","debts","shared","capital","projects","future"]);
 }
});
test("F4.1: explicit existing paydays, currency and module preferences survive without changing ledger",()=>{
 const l=ledger();l.settings={payDays:{first:1,second:16},displayCurrency:"USD",opaque:"preserve"};l.debts=[{id:"test"}];l.projects=[{id:"synthetic"}];
 const raw=JSON.stringify(l);
 const r=resolveProfilePreferences({context:ctx("glory"),ledger:l,preferences:{profile:"glory",scope:"lab",theme:"dark",modules:{debts:false,projects:true}}});
 assert.deepEqual(r.payDays,{first:1,second:16});assert.equal(r.displayCurrency,"USD");assert.equal(r.theme,"dark");assert.equal(r.modules.debts,false);assert.equal(r.modules.projects,true);assert.equal(r.requiresReview,false);assert.equal(JSON.stringify(l),raw);
});
test("F4.1: ambiguous persisted settings flagged instead of silently replaced with another profile defaults",()=>{
 const l=ledger();l.settings={payDays:{first:28,second:14},displayCurrency:"EUR"};
 const r=resolveProfilePreferences({context:ctx("daniel"),ledger:l,preferences:{theme:"unknown"}});
 assert.equal(r.requiresReview,true);assert.equal(r.payDays,null);assert.equal(r.displayCurrency,null);assert.equal(r.theme,null);
 assert.deepEqual(r.issues,["pay_days_requires_review","display_currency_requires_review","theme_requires_review"]);
});
test("F4.1: profile or environment mismatch rejects preferences, import routing and unknown identities",()=>{
 const d=ctx("daniel");
 assert.throws(()=>createProfileContext({actor:{profile:"unknown",scopes:["lab"]},scope:"lab"}),/Authorized/);
 assert.throws(()=>createProfileContext({actor:{profile:"daniel",scopes:["lab"]},scope:"production"}),/Authorized/);
 assert.throws(()=>resolveProfilePreferences({context:d,ledger:ledger(),preferences:{profile:"glory"}}),/profile mismatch/);
 assert.throws(()=>resolveProfilePreferences({context:d,ledger:ledger(),preferences:{scope:"production"}}),/environment mismatch/);
 assert.throws(()=>resolveProfilePreferences({context:d,ledger:ledger(),preferences:{modules:{shared:"false"}}}),/Invalid module/);
 for(const profile of ["daniel","glory"]){
  const c=ctx(profile),other=profile==="daniel"?"glory":"daniel";
  assert.throws(()=>describeLegacyImport({context:c,sourceProfile:other,sourceScope:"production",confirmed:true}),/same-profile/);
  assert.throws(()=>describeLegacyImport({context:c,sourceProfile:profile,sourceScope:"production",confirmed:false}),/same-profile/);
  assert.throws(()=>describeLegacyImport({context:ctx(profile,"production"),sourceProfile:profile,sourceScope:"production",confirmed:true}),/same-profile/);
  const i=describeLegacyImport({context:c,sourceProfile:profile,sourceScope:"production",confirmed:true});
  assert.equal(i.sourceLedgerKey,inventory.profiles[profile].ledgerKey);assert.equal(i.sourceUiKey,inventory.profiles[profile].uiKey);assert.equal(i.writeBackAllowed,false);assert.equal(i.automaticImport,false);
 }
});
test("F4.1: four independently namespaced caches agree with existing IndexedDB contract",async t=>{
 const idb=new IDBFactory(),names=new Set(),prefs=new Set();
 for(const profile of ["daniel","glory"])for(const scope of ["lab","production"]){
  const c=ctx(profile,scope);names.add(c.cacheName);prefs.add(c.preferencesKey);
  const cache=await openLocalLedger({profile,scope,indexedDB:idb});t.after(()=>cache.close());
  const l=ledger();l.syntheticTag=profile+"-"+scope;await cache.stage({raw:JSON.stringify(l),operationId:"synthetic-profile-"+profile+"-"+scope,expectedGeneration:0});
  assert.equal(JSON.parse((await cache.load()).pending.raw).syntheticTag,l.syntheticTag);
 }
 assert.equal(names.size,4);assert.equal(prefs.size,4);
 assert.deepEqual((await idb.databases()).map(d=>d.name).sort(),[...names].sort());
});
