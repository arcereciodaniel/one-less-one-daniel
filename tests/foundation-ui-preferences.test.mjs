import {test} from "node:test";
import assert from "node:assert/strict";
import {IDBFactory} from "fake-indexeddb";
import {openProfilePreferences} from "../foundation/app/src/profile/ui-preferences.mjs";
import {createProfileContext,resolveProfilePreferences} from "../foundation/app/src/profile/profile-context.mjs";
test("F4.3: per-profile preferences persist across reload, independent of ledger settings",async t=>{
 const indexedDB=new IDBFactory();let actor="daniel";
 const open=profile=>openProfilePreferences({profile,indexedDB,authorize:async()=>({profile:actor,scopes:["lab"]})});
 const d=await open("daniel");await d.update({patch:{theme:"dark",displayCurrency:"USD",modules:{projects:true}},expectedGeneration:0});d.close();
 const again=await open("daniel");t.after(()=>again.close());const p=await again.load();
 assert.equal(p.generation,1);assert.equal(p.theme,"dark");assert.equal(p.displayCurrency,"USD");
 actor="glory";const g=await open("glory");t.after(()=>g.close());assert.deepEqual((await g.load()).modules,{});await g.update({patch:{theme:"light",modules:{shared:true}},expectedGeneration:0});
 await assert.rejects(again.load(),/authorization/);actor="daniel";assert.deepEqual(await again.load(),p);
 const ledger={settings:{payDays:{first:1,second:16},displayCurrency:"CRC"}},context=createProfileContext({actor:{profile:actor,scopes:["lab"]},scope:"lab"});
 const r=resolveProfilePreferences({context,ledger,preferences:p});assert.equal(r.displayCurrency,"USD");assert.deepEqual(r.payDays,{first:1,second:16});assert.equal(ledger.settings.displayCurrency,"CRC");
});
test("F4.3: competing tabs reject stale UI preference writes; financial settings cannot be edited",async t=>{
 const indexedDB=new IDBFactory(),opts={profile:"daniel",indexedDB,authorize:async()=>({profile:"daniel",scopes:["lab"]})},a=await openProfilePreferences(opts),b=await openProfilePreferences(opts);t.after(()=>{a.close();b.close()});
 await a.update({patch:{theme:"dark"},expectedGeneration:0});await assert.rejects(b.update({patch:{theme:"light"},expectedGeneration:0}),/changed/);
 await assert.rejects(b.update({patch:{payDays:{first:1,second:16}},expectedGeneration:1}),/Unsupported/);
 await assert.rejects(b.update({patch:{modules:{future:"true"}},expectedGeneration:1}),/Invalid/);
 await assert.rejects(b.update({patch:{displayCurrency:"EUR"},expectedGeneration:1}),/Invalid/);
 assert.equal((await b.load()).generation,1);assert.equal((await b.load()).theme,"dark");
});
