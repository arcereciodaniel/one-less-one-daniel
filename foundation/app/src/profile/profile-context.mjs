// F4.1 shared application profile boundary. No financial records or credentials.
const BASE=Object.freeze(["dashboard","plan","movements"]);
const OPTIONAL=Object.freeze(["debts","shared","capital","projects","future"]);
const PROFILES=Object.freeze({
 daniel:Object.freeze({payDays:Object.freeze({first:14,second:28}),showCollections:true,legacyVersion:"12.1.3",legacyKey:"daniel_finanzas_local_v1",legacyUiKey:"daniel_finanzas_ui_v1",legacyOptional:OPTIONAL}),
 glory:Object.freeze({payDays:Object.freeze({first:15,second:30}),showCollections:false,legacyVersion:"8.4.0",legacyKey:"gloriana_one_less_one_data_v2",legacyUiKey:"gloriana_one_less_one_ui_v2",legacyOptional:Object.freeze(["debts","shared","capital"])})
});
const ensure=(ok,message)=>{if(!ok)throw Error(message)};
const known=p=>typeof p==="string"&&Object.hasOwn(PROFILES,p);
const validScope=s=>s==="lab"||s==="production";
const isObject=x=>x&&typeof x==="object"&&!Array.isArray(x);
export function createProfileContext({actor,scope}={}){
 ensure(known(actor?.profile)&&Array.isArray(actor.scopes)&&actor.scopes.includes(scope)&&validScope(scope),"Authorized profile and environment required");
 const profile=actor.profile,p=PROFILES[profile];
 // Namespace is a routing identifier, not an authorization mechanism.
 const namespace="olo-foundation-"+profile+"-"+scope;
 return Object.freeze({profile,scope,namespace,cacheName:"olo-foundation-cache-v1-"+profile+"-"+scope,preferencesKey:namespace+"-ui-v1",defaultPayDays:Object.freeze({...p.payDays}),legacyVersion:p.legacyVersion,legacyOptional:Object.freeze([...p.legacyOptional]),availableModules:Object.freeze([...BASE,...OPTIONAL])});
}
function validateContext(ctx){
 ensure(known(ctx?.profile)&&validScope(ctx?.scope)&&ctx.namespace==="olo-foundation-"+ctx.profile+"-"+ctx.scope,"Invalid profile context");
 return PROFILES[ctx.profile];
}
export function resolveProfilePreferences({context,ledger,preferences={}}={}){
 const p=validateContext(context);
 ensure(isObject(ledger)&&isObject(ledger.settings)&&isObject(preferences),"Explicit ledger and preferences required");
 ensure(preferences.profile===undefined||preferences.profile===context.profile,"Preferences profile mismatch");
 ensure(preferences.scope===undefined||preferences.scope===context.scope,"Preferences environment mismatch");
 if(preferences.modules!==undefined)ensure(isObject(preferences.modules)&&Object.entries(preferences.modules).every(([k,v])=>OPTIONAL.includes(k)&&typeof v==="boolean"),"Invalid module preferences");
 const settings=ledger.settings,issues=[];
 let payDays=null;
 if(settings.payDays===undefined)payDays={...p.payDays};
 else{
  const x=settings.payDays;
  if(isObject(x)&&Number.isInteger(x.first)&&Number.isInteger(x.second)&&x.first>=1&&x.first<=27&&x.second>x.first&&x.second<=31)payDays={first:x.first,second:x.second};
  else issues.push("pay_days_requires_review");
 }
 const displayCurrency=preferences.displayCurrency!==undefined?preferences.displayCurrency:settings.displayCurrency===undefined?"CRC":settings.displayCurrency;
 if(!["CRC","USD"].includes(displayCurrency))issues.push("display_currency_requires_review");
 const theme=preferences.theme===undefined?"light":preferences.theme;
 if(!["light","dark"].includes(theme))issues.push("theme_requires_review");
 const has=k=>Array.isArray(ledger[k])&&ledger[k].length>0;
 const defaults={debts:has("debts")||(Array.isArray(ledger.movements)&&ledger.movements.some(m=>m?.type==="Pago deuda")),shared:p.showCollections||has("sharedCharges")||has("sharedChargeGroups")||has("receivableRecurring"),capital:has("reserves")||has("reserveMovements"),projects:p.legacyOptional.includes("projects")&&has("projects"),future:false};
 const modules=Object.fromEntries(OPTIONAL.map(k=>[k,Object.hasOwn(preferences.modules||{},k)?preferences.modules[k]:!!defaults[k]]));
 // New modules may be explicitly requested by either profile, but the
 // descriptor is not permission to enable an unreleased module in production.
 return {profile:context.profile,scope:context.scope,payDays,displayCurrency:["CRC","USD"].includes(displayCurrency)?displayCurrency:null,theme:["light","dark"].includes(theme)?theme:null,modules,visibleModules:[...BASE,...OPTIONAL.filter(k=>modules[k])],issues,requiresReview:issues.length>0};
}
// Explicit import routing only; do not read browser storage or migrate here.
export function describeLegacyImport({context,sourceProfile,sourceScope,confirmed}={}){
 const p=validateContext(context);
 ensure(context.scope==="lab"&&sourceProfile===context.profile&&sourceScope==="production"&&confirmed===true,"Explicit same-profile production-to-Lab copy required");
 return Object.freeze({profile:context.profile,sourceScope:"production",targetScope:"lab",sourceVersion:p.legacyVersion,sourceLedgerKey:p.legacyKey,sourceUiKey:p.legacyUiKey,readOnlySource:true,automaticImport:false,writeBackAllowed:false,requiresIndependentBackup:true});
}
