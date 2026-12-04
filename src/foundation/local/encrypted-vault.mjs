// F5.3.1 development primitive: authenticated encryption of the entire local
// cache state (confirmed, pending and queued). Not wired to live storage.
// No network, production access, key persistence, logout policy or migration.
const enc=new TextEncoder(),dec=new TextDecoder("utf-8",{fatal:true});
const FORMAT="olo-local-vault",ITERATIONS=600000,MAX=7*1024*1024;
const assert=(ok,msg)=>{if(!ok)throw Error(msg)};
const record=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const keys=(x,list)=>record(x)&&Object.keys(x).length===list.length&&list.every(k=>Object.hasOwn(x,k));
const validGen=x=>Number.isSafeInteger(x)&&x>=0;
const id=(profile,scope)=>assert(["daniel","glory"].includes(profile)&&scope==="lab","Invalid Lab vault identity");
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,"0")).join("");
function unhex(s,n){assert(typeof s==="string"&&s.length===2*n&&/^[0-9a-f]+$/.test(s),"Invalid vault encoding");return Uint8Array.from(s.match(/../g),x=>parseInt(x,16))}
function b64(b){let s="";for(let i=0;i<b.length;i+=8192)s+=String.fromCharCode(...b.subarray(i,i+8192));return btoa(s)}
function unb64(s){assert(typeof s==="string"&&s.length<=Math.ceil((MAX+16)/3)*4&&s.length%4===0&&/^[A-Za-z0-9+/]*={0,2}$/.test(s),"Invalid ciphertext");const b=Uint8Array.from(atob(s),c=>c.charCodeAt(0));assert(b.length>16&&b.length<=MAX+16&&b64(b)===s,"Invalid ciphertext");return b}
function checkState(state,profile,generation){
 assert(record(state)&&state.profile===profile&&state.scope==="lab"&&state.format===1&&state.generation===generation&&validGen(generation),"Invalid vault state identity");
}
const metadata=(profile,generation,salt,iv)=>({format:FORMAT,version:1,profile,scope:"lab",generation,kdf:"PBKDF2-SHA256",iterations:ITERATIONS,salt,cipher:"AES-256-GCM",iv});
export async function unlockLabVault({profile,scope,password,salt,crypto=globalThis.crypto}={}){
 id(profile,scope);assert(crypto?.subtle&&typeof crypto.getRandomValues==="function","Web Crypto required");
 assert(typeof password==="string"&&[...password].length>=16&&password.length<=1024,"Invalid vault passphrase length");
 const saltBytes=salt===undefined?crypto.getRandomValues(new Uint8Array(16)):unhex(salt,16);
 const saltHex=hex(saltBytes),secret=enc.encode(password);
 assert(dec.decode(secret)===password,"Invalid passphrase encoding");
 let key;
 try{const base=await crypto.subtle.importKey("raw",secret,"PBKDF2",false,["deriveKey"]);
 key=await crypto.subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",salt:saltBytes,iterations:ITERATIONS},base,{name:"AES-GCM",length:256},false,["encrypt","decrypt"])}
 finally{secret.fill(0)}
 let locked=false;
 const check=()=>assert(!locked&&key,"Vault locked");
 function lock(){locked=true;key=null}
 async function seal(state){
  check();checkState(state,profile,state?.generation);
  const raw=JSON.stringify(state),bytes=enc.encode(raw);
  assert(bytes.length>0&&bytes.length<=MAX&&dec.decode(bytes)===raw,"Vault state exceeds limits");
  const iv=crypto.getRandomValues(new Uint8Array(12)),h=metadata(profile,state.generation,saltHex,hex(iv));
  try{const encrypted=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:enc.encode(JSON.stringify(h)),tagLength:128},key,bytes);
   check();return {...h,ciphertext:b64(new Uint8Array(encrypted))};
  }finally{bytes.fill(0)}
 }
 async function open(envelope,{expectedGeneration}={}){
  check();assert(validGen(expectedGeneration),"Expected generation required");
  const h=metadata(profile,expectedGeneration,saltHex,envelope?.iv);
  assert(keys(envelope,[...Object.keys(h),"ciphertext"])&&Object.keys(h).every(k=>envelope[k]===h[k]),"Vault metadata mismatch");
  const iv=unhex(h.iv,12),ciphertext=unb64(envelope.ciphertext);
  let bytes;
  try{bytes=new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv,additionalData:enc.encode(JSON.stringify(h)),tagLength:128},key,ciphertext))}
  catch{throw Error("Vault authentication failed")}
  try{check();const state=JSON.parse(dec.decode(bytes));checkState(state,profile,expectedGeneration);return state}
  finally{bytes.fill(0)}
 }
 return Object.freeze({salt:saltHex,seal,open,lock});
}
