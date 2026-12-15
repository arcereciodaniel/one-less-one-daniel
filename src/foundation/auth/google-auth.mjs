// Google OIDC authorization code + PKCE. No deploy entrypoint.
const enc=new TextEncoder(),dec=new TextDecoder("utf-8",{fatal:true});
const AUTHORIZE="https://accounts.google.com/o/oauth2/v2/auth",TOKEN="https://oauth2.googleapis.com/token",KEYS="https://www.googleapis.com/oauth2/v3/certs";
const STATE="__Host-olo_login",SESSION="__Host-olo_session",CHALLENGE_TTL=300,SESSION_TTL=8*3600;
const tokenPattern=/^[A-Za-z0-9_-]{43}$/;
const requireOk=(ok)=>{if(!ok)throw Error("Authentication failed")};
const b64=b=>btoa(String.fromCharCode(...b)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
function bytes(s){requireOk(typeof s==="string"&&/^[A-Za-z0-9_-]+$/.test(s)&&s.length%4!==1);const b=Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));requireOk(b64(b)===s);return b}
const random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
const digest=async s=>new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(s)));
const hex=async s=>Array.from(await digest(s),b=>b.toString(16).padStart(2,"0")).join("");
function cookie(request,name){const matches=(request.headers.get("cookie")||"").split(";").map(v=>v.trim()).filter(v=>v.startsWith(name+"="));return matches.length===1?matches[0].slice(name.length+1):null}
const setCookie=(name,value,age)=>name+"="+value+"; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age="+age;
const secure={"Cache-Control":"no-store, private","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'; base-uri 'none'","Content-Type":"application/json; charset=utf-8"};
function response(status,body,cookies=[],location){
 const h=new Headers(secure);for(const c of cookies)h.append("Set-Cookie",c);if(location)h.set("Location",location);
 return new Response(body===null?null:JSON.stringify(body),{status,headers:h});
}
async function jsonResponse(fetcher,url,options){
 const res=await fetcher(url,{...options,redirect:"error",signal:AbortSignal.timeout(10000)});
 requireOk(res.ok);
 const reader=res.body?.getReader();requireOk(reader);let size=0,parts=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>65536){await reader.cancel();throw Error("Invalid identity response")}parts.push(value)}}finally{reader.releaseLock()}
 const data=new Uint8Array(size);let off=0;for(const p of parts){data.set(p,off);off+=p.length}return JSON.parse(dec.decode(data));
}
export async function verifyGoogleToken({jwt,clientId,nonce,now,fetcher=fetch}){
 requireOk(typeof jwt==="string"&&jwt.length<=16384);
 const parts=jwt.split(".");requireOk(parts.length===3);
 const [h,p,s]=parts,header=JSON.parse(dec.decode(bytes(h))),claims=JSON.parse(dec.decode(bytes(p)));
 requireOk(header.alg==="RS256"&&typeof header.kid==="string"&&header.kid.length<=128&&!header.crit&&!header.jku&&!header.x5u);
 const jwks=await jsonResponse(fetcher,KEYS,{method:"GET"});
 requireOk(Array.isArray(jwks.keys));
 const matches=jwks.keys.filter(k=>k.kid===header.kid&&k.kty==="RSA"&&(!k.alg||k.alg==="RS256")&&(!k.use||k.use==="sig"));
 requireOk(matches.length===1&&bytes(matches[0].n).length>=256);
 const key=await crypto.subtle.importKey("jwk",matches[0],{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
 requireOk(await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,bytes(s),enc.encode(h+"."+p)));
 requireOk(["https://accounts.google.com","accounts.google.com"].includes(claims.iss)&&claims.aud===clientId&&(!("azp" in claims)||claims.azp===clientId));
 requireOk(Number.isSafeInteger(claims.iat)&&Number.isSafeInteger(claims.exp)&&claims.iat<=now+60&&claims.exp>now&&claims.exp>claims.iat&&claims.exp-claims.iat<=7200&&claims.iat>=now-7200);
 requireOk(typeof nonce==="string"&&tokenPattern.test(nonce)&&claims.nonce===nonce);
 requireOk(typeof claims.sub==="string"&&claims.sub.length>0&&claims.sub.length<=255);
 return claims.sub;
}
// Allowlist uses stable Google subject IDs, not mutable email addresses.
// Configuration must be provisioned privately by administrator, never from client.
export function createGoogleAuth({origin,clientId,clientSecret,subjects,allowDanielOnly=false,store,fetcher=fetch,clock=()=>Math.floor(Date.now()/1000)}={}){
 let u;try{u=new URL(origin)}catch{throw Error("Invalid auth configuration")}
 const validSubject=s=>typeof s==="string"&&s.trim()===s&&s.length>0&&s.length<=255;
 const validSubjects=subjects&&validSubject(subjects.daniel)&&(validSubject(subjects.glory)?subjects.daniel!==subjects.glory:allowDanielOnly===true&&subjects.glory===undefined);
 if(u.protocol!=="https:"||u.origin!==origin||typeof clientId!=="string"||!clientId.endsWith(".apps.googleusercontent.com")||typeof clientSecret!=="string"||!clientSecret||!validSubjects||!["challenge","consume","createSession","session","revoke"].every(k=>typeof store?.[k]==="function"))throw Error("Invalid auth configuration");
 const allowed=new Map([[subjects.daniel,"daniel"]]),callback=origin+"/auth/google/callback";
 if(validSubject(subjects.glory))allowed.set(subjects.glory,"glory");
 async function authenticate(request,{strict=false}={}){
  try{
   if(new URL(request.url).origin!==origin)return null;
   const id=cookie(request,SESSION);if(!tokenPattern.test(id||""))return null;
   const s=await store.session(await hex(id),clock());
   if(!s||allowed.get(s.subject)!==s.profile||s.expires<=clock())return null;
   return {profile:s.profile,scopes:["production","lab"],...(strict?{sessionBinding:await hex("olo-session-binding:"+id),expiresAt:s.expires}:{})};
  }catch{return null}
 }
 async function handle(request){
  const url=new URL(request.url),now=clock(),same=request.headers.get("origin")===origin;
  if(url.origin!==origin)return response(404,{error:"not_found"});
  try{
   if(url.pathname==="/auth/google/start"){
    if(request.method!=="POST"||!same||url.search)return response(403,{error:"forbidden"});
    const state=random(),browser=random(),verifier=random(),nonce=random();
    await store.challenge({state,browserHash:await hex(browser),verifier,nonce,expires:now+CHALLENGE_TTL},now);
    const next=new URL(AUTHORIZE);next.search=new URLSearchParams({client_id:clientId,redirect_uri:callback,response_type:"code",scope:"openid",state,nonce,code_challenge:b64(await digest(verifier)),code_challenge_method:"S256",prompt:"select_account"}).toString();
    return response(303,null,[setCookie(STATE,browser,CHALLENGE_TTL)],next.href);
   }
   if(url.pathname==="/auth/google/callback"){
    requireOk(request.method==="GET"&&!url.searchParams.has("error"));
    const state=url.searchParams.get("state"),code=url.searchParams.get("code"),browser=cookie(request,STATE);
    requireOk(url.searchParams.getAll("state").length===1&&url.searchParams.getAll("code").length===1&&tokenPattern.test(state||"")&&tokenPattern.test(browser||"")&&typeof code==="string"&&code.length>0&&code.length<=4096);
    const challenge=await store.consume(state,await hex(browser),now);requireOk(challenge&&tokenPattern.test(challenge.verifier)&&tokenPattern.test(challenge.nonce));
    const token=await jsonResponse(fetcher,TOKEN,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({code,client_id:clientId,client_secret:clientSecret,redirect_uri:callback,grant_type:"authorization_code",code_verifier:challenge.verifier})});
    const subject=await verifyGoogleToken({jwt:token.id_token,clientId,nonce:challenge.nonce,now:clock(),fetcher}),profile=allowed.get(subject);requireOk(profile);
    // Rotate old session, never persist Google access/refresh/ID tokens.
    const old=cookie(request,SESSION);if(tokenPattern.test(old||""))await store.revoke(await hex(old));
    const id=random(),issued=clock();await store.createSession({hash:await hex(id),profile,subject,expires:issued+SESSION_TTL},issued);
    return response(303,null,[setCookie(STATE,"",0),setCookie(SESSION,id,SESSION_TTL)],origin+"/");
   }
   if(url.pathname==="/auth/logout"){
    if(request.method!=="POST"||!same||url.search)return response(403,{error:"forbidden"});
    const id=cookie(request,SESSION);if(tokenPattern.test(id||""))await store.revoke(await hex(id));
    return response(200,{signedOut:true},[setCookie(SESSION,"",0),setCookie(STATE,"",0)]);
   }
   if(url.pathname==="/auth/session"&&request.method==="GET"&&!url.search){
    const strict=request.headers.get("x-olo-session-policy")==="strict-encrypted-lab",actor=await authenticate(request,{strict});return actor?response(200,strict?{profile:actor.profile,sessionBinding:actor.sessionBinding,expiresAt:actor.expiresAt}:{profile:actor.profile}):response(401,{error:"authentication_required"});
   }
   return response(404,{error:"not_found"});
  }catch{return response(403,{error:"authentication_failed"},url.pathname==="/auth/google/callback"?[setCookie(STATE,"",0)]:[])}
 }
 return Object.freeze({handle,authenticate});
}
