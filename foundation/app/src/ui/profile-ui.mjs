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
 function el(tag,label,cls){const n=document.createElement(tag);if(label!==undefined)n.textContent=label;if(cls)n.className=cls;return n}
 function drawChart(title,rows,labels){
  const section=el("section",undefined,"v7-card");section.append(el("h2",title));
  const max=Math.max(1,...rows.flatMap(r=>r.values.filter(Number.isFinite).map(Math.abs)));
  for(const row of rows){const group=el("div",undefined,"card");group.style.marginTop="8px";group.append(el("strong",row.name));
   row.values.forEach((v,i)=>{const caption=el("div",labels[i]+": "+amount(v),"muted");group.append(caption);if(Number.isFinite(v)){const bar=el("div");bar.style.cssText="height:7px;border-radius:4px;background:currentColor;opacity:"+(i===0?".35":".85")+";width:"+Math.min(100,Math.abs(v)/max*100)+"%";group.append(bar)}});section.append(group)}
  return section;
 }
 function renderCashForm(){
  const f=snapshot.cashForm;if(!f)return;
  const form=el("form",undefined,"card"),heading=el("h2","Nuevo movimiento"),grid=el("div",undefined,"form-grid");form.append(heading,grid);
  const fields={};
  function field(k,label,type,options){
   const wrapper=el("div",undefined,"field"),l=el("label",label),input=el(options?"select":"input");input.name=k;input.id="cash-"+k;l.htmlFor=input.id;if(options){for(const [value,text] of options){const o=el("option",text);o.value=value;input.append(o)}}else input.type=type;
   wrapper.append(l,input);grid.append(wrapper);fields[k]=input;return input;
  }
  field("type","Tipo","", [["Gasto","Gasto"],["Ingreso","Ingreso"]]);field("date","Fecha","date").value=asOf;
  field("amount","Monto","number").step="0.01";fields.amount.min="0.01";fields.amount.required=true;
  field("currency","Moneda","",[["CRC","CRC"],["USD","USD"]]);field("categoryId","Categoría","",[]);field("period","Período","",f.periods.map(p=>[p.key,p.date+" · "+(p.budgetMonth||"")]));
  field("description","Descripción","text").maxLength=500;
  field("fxBuy","Compra histórica","number").step="0.01";field("fxSell","Venta histórica","number").step="0.01";field("fxDate","Fecha de tasa","date");
  const fill=()=>{fields.categoryId.replaceChildren();for(const c of f.categories.filter(c=>c.type===fields.type.value)){const o=el("option",c.name);o.value=c.id;fields.categoryId.append(o)}};
  const period=()=>{const p=f.periods.filter(p=>p.date<=fields.date.value).sort((a,b)=>b.date.localeCompare(a.date))[0];if(p)fields.period.value=p.key};
  const fx=()=>{for(const k of ["fxBuy","fxSell","fxDate"]){fields[k].parentElement.hidden=fields.currency.value!=="USD";fields[k].required=fields.currency.value==="USD"}};
  fill();period();fx();fields.type.onchange=fill;fields.date.onchange=period;fields.currency.onchange=fx;
  const submit=el("button","Guardar movimiento","btn");submit.type="submit";const notice=el("p","","muted");notice.setAttribute("role","status");form.append(submit,notice);
  const generation=snapshot.generation;let id=crypto.randomUUID();
  form.onsubmit=async e=>{e.preventDefault();if(busy||closed)return;submit.disabled=true;busy=true;
   try{const m={id,date:fields.date.value,type:fields.type.value,amount:Number(fields.amount.value),currency:fields.currency.value,categoryId:fields.categoryId.value,period:fields.period.value,description:fields.description.value};if(m.currency==="USD")Object.assign(m,{fxBuy:Number(fields.fxBuy.value),fxSell:Number(fields.fxSell.value),fxDate:fields.fxDate.value});await app.addCashMovement({movement:m,expectedGeneration:generation,asOf});await refresh()}
   catch(err){if(/authorization|locked/i.test(err.message))lock();else notice.textContent="No se guardó: "+err.message}finally{busy=false;submit.disabled=false}
  };body.append(form);
  if(f.editable.length){const section=el("section",undefined,"card");section.append(el("h2","Editar movimientos registrados en Foundation"));
   for(const m of f.editable.slice(0,100)){const line=el("div",undefined,"form-grid"),label=el("span",m.date+" · "+(m.description||m.type)),input=el("input"),save=el("button","Actualizar monto","btn secondary"),del=el("button","Eliminar","btn secondary"),msg=el("span","","muted");input.type="number";input.step="0.01";input.min="0.01";input.value=m.amount;input.setAttribute("aria-label","Monto "+m.id);line.append(label,input,save,del,msg);
    const change=async remove=>{if(busy||closed)return;if(remove&&!document.defaultView.confirm("¿Eliminar este movimiento de Lab? Se conservará su registro de auditoría."))return;busy=true;save.disabled=del.disabled=true;try{await app.changeCashMovement({id:m.id,patch:remove?undefined:{amount:Number(input.value)},remove,confirmation:remove?"delete-ordinary-lab-movement":undefined,expectedGeneration:generation,asOf});await refresh()}catch(e){if(/authorization|locked/i.test(e.message))lock();else msg.textContent="No se guardó: "+e.message}finally{busy=false;save.disabled=del.disabled=false}};
    save.onclick=()=>change(false);del.onclick=()=>change(true);section.append(line)}
   body.append(section)}
 }
 function renderBudgetForm(){
  const model=snapshot.budgetForm;if(!model)return;
  const box=el("section",undefined,"card"),form=el("form"),grid=el("div",undefined,"form-grid");
  box.append(el("h2","Planificar"),form);form.append(grid);
  const field=(parent,id,label,tag)=>{const w=el("div",undefined,"field"),l=el("label",label),n=el(tag);n.id=id;l.htmlFor=id;w.append(l,n);parent.append(w);return n};
  const opt=(s,v,label)=>{const o=el("option",label);o.value=v;s.append(o)};
  const p=field(grid,"budget-period","Período","select"),c=field(grid,"budget-category","Categoría","select"),v=field(grid,"budget-amount","Monto","input"),cur=field(grid,"budget-currency","Moneda","select");
  v.type="number";v.min="0";v.step=".01";v.required=true;opt(cur,"CRC","CRC");opt(cur,"USD","USD");
  for(const row of model.periods)opt(p,row.key,row.budgetMonth+" · Q"+row.fortnight+" · "+row.date);
  const current=model.periods.filter(x=>x.budgetMonth===asOf.slice(0,7)&&x.date<=asOf).sort((a,b)=>b.date.localeCompare(a.date))[0];if(current)p.value=current.key;
  const metrics=el("div",undefined,"muted"),notice=el("p","","muted"),save=el("button","Guardar asignación","btn");save.type="submit";notice.setAttribute("role","status");form.append(metrics,save,notice);
  const generation=snapshot.generation;
  function selected(){return model.rows.find(r=>r.period===p.value&&r.categoryId===c.value)}
  function show(){const r=selected();v.value=r?.amount??"";cur.value=r?.currency||"CRC";save.disabled=!r?.editable||model.review;
   metrics.textContent="Real: "+amount(r?.actualCRC)+" · Disponible: "+amount(r?.remainingCRC)+(r?.editable?"":" · Solo consulta");
  }
  function fill(){const prev=c.value;c.replaceChildren();for(const row of model.rows.filter(r=>r.period===p.value)){const item=model.categories.find(x=>x.id===row.categoryId);if(item)opt(c,item.id,item.name+" · "+item.type)}if([...c.options].some(o=>o.value===prev))c.value=prev;show()}
  p.onchange=fill;c.onchange=show;fill();
  async function commit(command,msg,button){
   if(busy||closed)return;busy=true;button.disabled=true;
   try{await app.budgetCommand({command,expectedGeneration:generation,asOf});await refresh()}
   catch(e){if(/authorization|locked/i.test(e.message))lock();else msg.textContent="No se guardó: "+e.message}
   finally{busy=false;button.disabled=false}
  }
  form.onsubmit=e=>{e.preventDefault();if(v.value==="")return;commit({kind:"assign",period:p.value,categoryId:c.value,amount:Number(v.value),currency:cur.value},notice,save)};
  box.append(el("p",model.note,"muted"));body.append(box);
  const details=el("details",undefined,"card");details.append(el("summary","Categorías"));
  const newForm=el("form"),g=el("div",undefined,"form-grid");newForm.append(g);
  const name=field(g,"category-name","Nombre","input"),type=field(g,"category-type","Tipo","select");name.required=true;name.maxLength=100;opt(type,"Gasto","Gasto");opt(type,"Ingreso","Ingreso");
  const add=el("button","Agregar categoría","btn"),msg=el("p","","muted");add.type="submit";newForm.append(add,msg);newForm.onsubmit=e=>{e.preventDefault();commit({kind:"createCategory",id:crypto.randomUUID(),name:name.value,type:type.value},msg,add)};details.append(newForm);
  for(const cat of model.categories){const line=el("div",undefined,"form-grid");line.append(el("span",cat.name+" · "+cat.type+(cat.active?"":" · Archivada")));
   if(cat.manageable&&cat.active){const input=el("input");input.value=cat.name;input.setAttribute("aria-label","Nombre "+cat.id);const rename=el("button","Renombrar","btn secondary"),archive=el("button","Archivar","btn secondary"),note=el("span","","muted");
    rename.onclick=()=>commit({kind:"renameCategory",categoryId:cat.id,name:input.value},note,rename);archive.onclick=()=>{if(document.defaultView.confirm("¿Archivar esta categoría sin referencias?"))commit({kind:"archiveCategory",categoryId:cat.id},note,archive)};line.append(input,rename,archive,note)}
   details.append(line)}
  body.append(details);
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
   if(snapshot.dashboard){
    const d=snapshot.dashboard,charts=el("div",undefined,"one-dashboard-analytics-grid");
    charts.append(drawChart("Presupuesto vs. real · "+d.month,d.budget.map(r=>({name:r.name,values:[r.plan,r.actual]})),["Plan (tasa actual)","Real registrado"]));
    charts.append(drawChart("Flujo de movimientos · "+d.month,[{name:"Ingresos y salidas",values:[d.flow.income,d.flow.outflow]}],["Ingresos","Salidas"]));body.append(charts);body.append(el("p",d.flowNote,"muted"));
   }
   if(cfg.displayCurrency==="USD"&&snapshot.financial){const p=document.createElement("p");p.className="muted";p.textContent="Equivalente de visualización con tasa de referencia; no modifica movimientos históricos.";body.append(p)}
  }else if(snapshot.moduleView){
   if(active==="movements")renderCashForm();
   if(active==="plan")renderBudgetForm();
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
