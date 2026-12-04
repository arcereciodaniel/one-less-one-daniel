// Browser entry for a synthetic .invalid host only. No production fallback.
import {startAuthenticatedLab} from "./lab-bootstrap.mjs";
const gate=document.querySelector("#lab-entry"),root=document.querySelector("#olo-profile-lab");
const origin=location.origin,productionOrigin=gate?.dataset.productionOrigin;
const valid=gate&&root&&location.protocol==="https:"&&location.hostname.endsWith(".invalid")&&new URL(productionOrigin).hostname.endsWith(".invalid")&&productionOrigin!==origin;
const status=gate?.querySelector("[role=status]"),form=gate?.querySelector("#lab-unlock"),login=gate?.querySelector("#lab-login"),profileLabel=gate?.querySelector("#lab-profile"),password=gate?.querySelector("#lab-password"),submit=gate?.querySelector("#lab-open");
if(valid){
 let profile=null,busy=false,started=false;
 const say=s=>{status.textContent=s};
 const fetchSession=async()=>{
  const r=await fetch(origin+"/auth/session",{credentials:"same-origin",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000)});
  if(r.status===401)return null;
  if(!r.ok)throw Error("Session unavailable");
  const v=await r.json();if(!["daniel","glory"].includes(v.profile))throw Error("Invalid profile");return v.profile;
 };
 const day=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/Costa_Rica",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
 async function initialize(){
  // Never restore a previously selected create action from browser form history.
  form.reset();form.querySelector('input[name="mode"][value="unlock"]').checked=true;
  gate.querySelector("#lab-create-confirm").checked=false;password.value="";
  try{profile=await fetchSession();if(!profile){login.hidden=false;say("Ingresá con tu cuenta autorizada.");return}
   profileLabel.textContent=profile==="daniel"?"Perfil Daniel":"Perfil Glory";form.hidden=false;say("Desbloqueá tu almacenamiento de ensayo.");
  }catch{say("No se pudo verificar la sesión. Recargá para volver a intentar.")}
 }
 form.addEventListener("submit",async e=>{
  e.preventDefault();if(busy||started||!profile)return;
  const mode=form.querySelector('input[name="mode"]:checked')?.value;
  if(!["create","unlock"].includes(mode))return;
  if(mode==="create"&&!document.querySelector("#lab-create-confirm").checked){say("Confirmá la creación explícita de un almacenamiento vacío de ensayo.");return}
  let pass=password.value;password.value="";busy=true;submit.disabled=true;
  try{
   if(await fetchSession()!==profile)throw Error("Session changed");
   const mounted=await startAuthenticatedLab({document,origin,productionOrigin,profile,asOf:day(),password:pass,mode,backup:globalThis.OLOBackupStore,confirmation:"start-synthetic-lab-only"});
   started=true;gate.hidden=true;root.hidden=false;
   mounted.app.onLock(()=>{root.hidden=true;gate.hidden=false;form.hidden=true;login.hidden=true;profileLabel.textContent="";say("Sesión bloqueada. Recargá para volver a ingresar.");gate.querySelector("#lab-reload").hidden=false});
  }catch{say("No se pudo abrir el almacenamiento. Verificá la contraseña, la sesión y el modo. No se reiniciaron datos.")}
  finally{pass="";busy=false;submit.disabled=false}
 });
 gate.querySelector("#lab-reload").onclick=()=>location.reload();
 initialize();
}else if(status){status.textContent="Entorno de ensayo no autorizado."}
