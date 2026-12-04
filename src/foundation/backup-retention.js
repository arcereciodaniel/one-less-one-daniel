"use strict";
// Pure retention planner. No storage writes, deletion, networking or credentials.
// Input records must originate from an authenticated, independently verified inventory.
// UTC calendar buckets make policy deterministic across devices.
(function(root,factory){
 const api=factory();
 if(typeof module!=="undefined"&&module.exports)module.exports=api;
 else Object.defineProperty(root,"OLORetention",{value:api,writable:false});
})(globalThis,function(){
 const DAY=86400000, POLICY=Object.freeze({daily:30,weekly:12,monthly:12});
 function check(ok,msg){if(!ok)throw Error(msg)}
 function date(s){check(typeof s==="string"&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s,"Invalid UTC timestamp");return Date.parse(s)}
 function day(t){return Math.floor(t/DAY)}
 function week(t){return Math.floor((day(t)+3)/7)} // Monday UTC
 function month(t){const d=new Date(t);return d.getUTCFullYear()*12+d.getUTCMonth()}
 function plan({entries,profile,scope,now,inventoryComplete=false}){
  check(["daniel","glory"].includes(profile)&&["production","lab"].includes(scope),"Invalid identity");
  const current=date(now),ids=new Set();
  check(Array.isArray(entries),"Invalid inventory");
  const ordered=entries.map(e=>{
   check(e&&typeof e.id==="string"&&e.id.length>0&&!ids.has(e.id),"Invalid or duplicate backup ID");ids.add(e.id);
   check(e.profile===profile&&e.scope===scope,"Mixed profile or environment");
   check(["automatic","manual","pre-update"].includes(e.kind),"Unknown backup kind");
   const time=date(e.createdAt);check(time<=current,"Future backup timestamp");
   check(typeof e.verified==="boolean"&&typeof e.independent==="boolean","Missing verification evidence");
   return {...e,time};
  }).sort((a,b)=>b.time-a.time||(a.id<b.id?-1:a.id>b.id?1:0));
  const keep=new Map(),buckets={daily:new Set(),weekly:new Set(),monthly:new Set()};
  const retain=(e,reason)=>{if(!keep.has(e.id))keep.set(e.id,[]);keep.get(e.id).push(reason)};
  // Never automatically remove manually created, pre-update or unverified copies.
  for(const e of ordered){
   if(e.kind!=="automatic")retain(e,e.kind);
   if(!e.verified||!e.independent)retain(e,"unverified-or-not-independent");
  }
  const verified=ordered.filter(e=>e.verified&&e.independent);
  const auto=verified.filter(e=>e.kind==="automatic");
  for(const e of verified.slice(0,2))retain(e,"minimum-recovery-copies");
  // Keep newest verified automatic snapshot in each calendar bucket within
  // rolling windows, including the current partial day/week/month.
  for(const e of auto){
   for(const [name,key] of [["daily",day],["weekly",week],["monthly",month]]){
    const bucket=key(e.time),age=key(current)-bucket;
    if(age>=0&&age<POLICY[name]&&!buckets[name].has(bucket)){
     buckets[name].add(bucket);retain(e,name);
    }
   }
  }
  // A complete inventory plus two retained verified independent copies is
  // a minimum prerequisite. A candidate is NOT permission to delete.
  const safe=inventoryComplete===true&&verified.filter(e=>keep.has(e.id)).length>=2;
  const candidates=[],blocked=[];
  for(const e of ordered){
   if(keep.has(e.id))continue;
   if(safe)candidates.push(e.id);else{blocked.push(e.id);retain(e,"pruning-blocked")}
  }
  return {policy:POLICY,profile,scope,asOf:now,inventoryComplete:inventoryComplete===true,
   retained:ordered.filter(e=>keep.has(e.id)).map(e=>({id:e.id,reasons:keep.get(e.id)})),
   candidates,blocked,pruningEligible:safe,
   coverage:{daily:buckets.daily.size,weekly:buckets.weekly.size,monthly:buckets.monthly.size}};
 }
 return Object.freeze({POLICY,plan});
});
