// Shared, restricted Lab presentation adapter. Mount only in the dedicated
// rehearsal shell. No legacy boot scripts, data import, or financial writes.
import {openProfilePreferences} from "../profile/ui-preferences.mjs";
const names={dashboard:"Inicio",plan:"Presupuesto",movements:"Movimientos",debts:"Deudas",shared:"Cobros",capital:"Metas",projects:"Proyectos",future:"Futuro"};
const optional=["debts","shared","capital","projects","future"];
export async function mountProfileUI({document,app,profile,authorize,asOf,indexedDB}={}){
 const root=document.querySelector("#olo-profile-lab");
 if(!root||typeof app?.view!=="function"||typeof app?.lock!=="function")throw Error("Dedicated Lab shell required");
 const get=s=>root.querySelector(s),all=s=>[...root.querySelectorAll(s)];
 const prefs=await openProfilePreferences({profile,authorize,indexedDB});
 const status=get("#profileStatus"),body=get("#profileContent"),settings=get("#oneSettingsDialog"),modules=get("#modulesDialog");
 let closed=false,busy=false,active="dashboard",snapshot=null,current=null;
 const controller=new AbortController(),signal=controller.signal;
 const text=(id,value)=>{get("#"+id).textContent=value};
 function clear(){snapshot=null;current=null;body.replaceChildren();for(const id of ["profileIdentity","profilePaydays","profileCurrency"])text(id,"");if(settings.open)settings.close();if(modules.open)modules.close();for(const el of all("header button"))el.disabled=true;status.textContent="Sesión bloqueada. Volvé a ingresar."}
 function lock(){if(closed)return;closed=true;controller.abort();prefs.close();app.lock();clear()}
 const listen=(el,event,fn)=>el.addEventListener(event,fn,{signal});
 function card(label,value){
  const el=document.createElement("div");el.className="card kpi";const l=document.createElement("div");l.className="label";l.textContent=label;const v=document.createElement("div");v.className="value";v.textContent=value;el.append(l,v);return el;
 }
 function amount(v){
  if(!Number.isFinite(v))return "Por revisar";
  const c=snapshot.configuration.displayCurrency;
  if(c==="USD"&&!(Number.isFinite(snapshot.displayRate)&&snapshot.displayRate>0))return "Tipo de cambio por revisar";
  if(!c)return "Moneda por revisar";
  return new Intl.NumberFormat("es-CR",{style:"currency",currency:c,maximumFractionDigits:2}).format(c==="USD"?v/snapshot.displayRate:v);
 }
 function render(){
  if(closed)return;
  const cfg=snapshot.configuration;
  document.documentElement.dataset.theme=cfg.theme||"light";
  for(const b of all("[data-theme-choice]")){const on=b.dataset.themeChoice===cfg.theme;b.classList.toggle("active",on);b.setAttribute("aria-pressed",String(on))}
  for(const b of all("[data-display-currency]")){const on=b.dataset.displayCurrency===cfg.displayCurrency;b.classList.toggle("active",on);b.setAttribute("aria-pressed",String(on))}
  if(!cfg.visibleModules.includes(active))active="dashboard";
  for(const b of all("#nav [data-view]")){b.hidden=!cfg.visibleModules.includes(b.dataset.view);b.classList.toggle("active",b.dataset.view===active);b.setAttribute("aria-current",b.dataset.view===active?"page":"false")}
  for(const input of all("[data-profile-module]"))input.checked=cfg.modules[input.dataset.profileModule];
  text("profileTitle",names[active]);text("profileIdentity",profile==="daniel"?"Daniel":"Glory");
  text("profilePaydays",cfg.payDays?cfg.payDays.first+" y "+cfg.payDays.second:"Por revisar");
  text("profileCurrency",cfg.displayCurrency||"Por revisar");
  status.textContent="Lab · "+(snapshot.empty?"Sin datos":snapshot.pending||snapshot.queued?"Cambios locales pendientes":"Revisión "+snapshot.revision);
  body.replaceChildren();
  if(active==="dashboard"){
   body.append(card("Saldo operativo hoy",snapshot.financial?amount(snapshot.financial.operatingBalance.status==="review_required"?null:snapshot.financial.operatingBalance.evidenceCRC):"—"));
   if(cfg.displayCurrency==="USD"&&snapshot.financial){const p=document.createElement("p");p.className="muted";p.textContent="Equivalente de visualización con tasa de referencia; no modifica movimientos históricos.";body.append(p)}
  }else if(snapshot.moduleView){
   const model=snapshot.moduleView,section=document.createElement("section");section.className="card table-card";
   const head=document.createElement("div");head.className="table-head";
   const h=document.createElement("strong");h.textContent=model.title+" · Consulta";head.append(h);
   const count=document.createElement("span");count.className="muted";count.textContent=model.rows.length+" de "+model.total;head.append(count);section.append(head);
   const wrap=document.createElement("div");wrap.className="table-wrap";
   const table=document.createElement("table"),thead=document.createElement("thead"),tr=document.createElement("tr");
   for(const column of model.columns){const th=document.createElement("th");th.scope="col";th.textContent=column;tr.append(th)}thead.append(tr);table.append(thead);
   const tbody=document.createElement("tbody");
   for(const row of model.rows){const tr=document.createElement("tr");for(const value of row){const td=document.createElement("td");if(value&&typeof value==="object"){td.className="num";td.textContent=new Intl.NumberFormat("es-CR",{style:"currency",currency:value.currency}).format(value.amount)}else td.textContent=value===null?"—":String(value);tr.append(td)}tbody.append(tr)}
   table.append(tbody);wrap.append(table);section.append(wrap);body.append(section);
   const note=document.createElement("p");note.className="muted";note.textContent=model.note;body.append(note);
   if(!model.rows.length){const empty=document.createElement("p");empty.className="empty";empty.textContent="Sin registros para mostrar.";body.append(empty)}
  }else{
   const p=document.createElement("p");p.className="muted";p.textContent="Sin datos disponibles para este módulo.";body.append(p);
  }
 }
 async function refresh(){
  const p=await prefs.load(),v=await app.view(asOf,p,active);
  if(closed)return;
  if(v.profile!==profile||v.scope!=="lab")throw Error("Profile mismatch");
  current=p;snapshot=v;render();
 }
 async function action(fn){
  if(closed||busy)return;busy=true;
  for(const el of all("header button, [data-profile-module]"))el.disabled=true;
  try{await fn();await refresh()}
  catch(e){if(/changed; reload/.test(e.message)){try{await refresh()}catch{lock()}}else lock()}
  finally{busy=false;if(!closed)for(const el of all("header button, [data-profile-module]"))el.disabled=false}
 }
 function update(patch){return action(async()=>{await app.view(asOf,current);await prefs.update({patch,expectedGeneration:current.generation})})}
 try{await refresh()}catch(e){lock();throw e}
 for(const b of all("[data-theme-choice]"))listen(b,"click",()=>update({theme:b.dataset.themeChoice}));
 for(const b of all("[data-display-currency]"))listen(b,"click",()=>update({displayCurrency:b.dataset.displayCurrency}));
 for(const b of all("#nav [data-view]"))listen(b,"click",()=>action(async()=>{active=b.dataset.view}));
 for(const input of all("[data-profile-module]"))listen(input,"change",()=>update({modules:{[input.dataset.profileModule]:input.checked}}));
 listen(get("#manageModulesBtn"),"click",()=>action(async()=>{await app.view(asOf,current);modules.showModal()}));
 listen(get("#oneSettingsBtn"),"click",()=>action(async()=>{await app.view(asOf,current);settings.showModal()}));
 for(const d of [modules,settings])listen(d.querySelector("[data-close]"),"click",()=>d.close());
 return Object.freeze({refresh:()=>action(async()=>{}),lock});
}
