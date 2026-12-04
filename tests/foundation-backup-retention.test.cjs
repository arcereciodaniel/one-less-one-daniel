"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const R=require("../src/foundation/backup-retention.js");
const now="2026-12-03T12:00:00.000Z",base={profile:"daniel",scope:"production",now,inventoryComplete:true};
const entry=(id,createdAt,extra={})=>({id,createdAt,profile:"daniel",scope:"production",kind:"automatic",verified:true,independent:true,...extra});
const ago=n=>new Date(Date.parse(now)-n*86400000).toISOString();
const plan=(entries,extra={})=>R.plan({...base,entries,...extra});
test("retention: 30 UTC days, 12 Monday weeks, 12 calendar months; overlap deduplicates",()=>{
 const records=Array.from({length:500},(_,i)=>entry("b"+i,ago(i)));
 const p=plan(records);
 assert.deepEqual(p.coverage,{daily:30,weekly:12,monthly:12});
 assert.equal(new Set(p.retained.map(e=>e.id)).size,p.retained.length);
 assert.equal(p.retained.length+p.candidates.length,records.length);
 assert(p.retained.some(e=>e.id==="b0"));assert(p.retained.some(e=>e.id==="b29"));assert(p.candidates.includes("b499"));
 assert(p.retained.every(e=>!p.candidates.includes(e.id)));
});
test("retention: old manual and pre-update backups are never candidates",()=>{
 const p=plan([entry("new",ago(0)),entry("second",ago(1)),entry("manual",ago(900),{kind:"manual"}),entry("release",ago(900),{kind:"pre-update"}),entry("old",ago(900))]);
 assert.deepEqual(p.candidates,["old"]);assert(p.retained.some(e=>e.id==="manual"));assert(p.retained.some(e=>e.id==="release"));
});
test("retention: unverified or nonindependent backups never count as coverage or become candidates",()=>{
 const p=plan([entry("a",ago(0)),entry("b",ago(1)),entry("bad",ago(900),{verified:false}),entry("local",ago(900),{independent:false})]);
 assert.equal(p.coverage.daily,2);assert.deepEqual(p.candidates,[]);
 assert(p.retained.filter(e=>["bad","local"].includes(e.id)).every(e=>e.reasons.includes("unverified-or-not-independent")));
});
test("retention: partial inventory blocks pruning even with verified copies",()=>{
 const p=plan([entry("a",ago(0)),entry("b",ago(1)),entry("old",ago(900))],{inventoryComplete:false});
 assert.equal(p.pruningEligible,false);assert.deepEqual(p.candidates,[]);assert.deepEqual(p.blocked,["old"]);
 assert(p.retained.some(e=>e.id==="old"));
});
test("retention: preserve two verified independent copies even when outside windows",()=>{
 const p=plan([entry("a",ago(800)),entry("b",ago(900)),entry("c",ago(1000))]);
 assert.deepEqual(p.candidates,["c"]);assert.deepEqual(p.retained.map(e=>e.id),["a","b"]);assert.equal(p.coverage.daily,0);
 const q=plan([entry("a",ago(800)),entry("local",ago(900),{independent:false})]);
 assert.equal(q.pruningEligible,false);assert.deepEqual(q.candidates,[]);
});
test("retention: reject mixed identity, duplicate IDs, future or invalid dates, unknown kind and missing evidence",()=>{
 const e=entry("a",ago(0));
 for(const [entries,msg] of [[[e,{...e}],"duplicate"],[[{...e,profile:"glory"}],"Mixed"],[[{...e,scope:"lab"}],"Mixed"],[[{...e,createdAt:ago(-1)}],"Future"],[[{...e,createdAt:"2026-02-30T00:00:00.000Z"}],"timestamp"],[[{...e,kind:"other"}],"kind"],[[{...e,verified:undefined}],"evidence"]])assert.throws(()=>plan(entries),new RegExp(msg));
});
test("retention: deterministic regardless of input order, newest per bucket",()=>{
 const entries=[entry("a",ago(0)),entry("b",ago(0)),entry("c","2026-12-03T01:00:00.000Z"),entry("d",ago(1))];
 assert.deepEqual(plan(entries),plan([...entries].reverse()));
 assert(plan(entries).retained.find(e=>e.id==="a").reasons.includes("daily"));
 assert.deepEqual(plan(entries).candidates,["c"]);
});
test("retention: no fabricated backups for missing days and empty inventory is safe",()=>{
 assert.deepEqual(plan([]).coverage,{daily:0,weekly:0,monthly:0});
 assert.equal(plan([]).pruningEligible,false);
 assert.deepEqual(plan([entry("a",ago(0)),entry("b",ago(20))]).coverage,{daily:2,weekly:2,monthly:2});
});
