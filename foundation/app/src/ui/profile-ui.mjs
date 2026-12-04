// Shared, restricted Lab presentation adapter. Mount only in the dedicated
// rehearsal shell. No legacy boot scripts, data import, or financial writes.
import {openProfilePreferences} from "../profile/ui-preferences.mjs";
const names={dashboard:"Inicio",plan:"Presupuesto",movements:"Movimientos",debts:"Deudas",shared:"Cobros",capital:"Metas",projects:"Proyectos",future:"Futuro"};
const optional=["debts","shared","capital","projects","future"];
export async function mountProfileUI({document,app,profile,authorize,asOf,indexedDB,security}={}){
 const root=document.querySelector("#olo-profile-lab");
 if(!root||typeof app?.view!=="function"||typeof app?.lock!=="function")throw Error("Dedicated Lab shell required");
 const get=s=>root.querySelector(s),all=s=>[...root.querySelectorAll(s)];
 const prefs=await openProfilePreferences({profile,authorize,indexedDB});
 const status=get("#profileStatus"),body=get("#profileContent"),settings=get("#oneSettingsDialog"),modules=get("#modulesDialog");
 let closed=false,busy=false,active="dashboard",snapshot=null,current=null,movementQuery={},dashboardQuery={},budgetQuery={};
 const controller=new AbortController(),signal=controller.signal;
 const text=(id,value)=>{get("#"+id).textContent=value};
 function clear(){snapshot=null;current=null;movementQuery={};dashboardQuery={};budgetQuery={};body.replaceChildren();for(const id of ["profileIdentity","profilePaydays","profileCurrency"])text(id,"");if(settings.open)settings.close();if(modules.open)modules.close();for(const el of all("header button"))el.disabled=true;status.textContent="Sesión bloqueada. Volvé a ingresar."}
 let recoveryFileId=null,recoveryGeneration=null,recoveryUrl=null;
 const revokeRecoveryUrl=()=>{if(recoveryUrl){document.defaultView.URL.revokeObjectURL(recoveryUrl);recoveryUrl=null}};
 let unsubscribe=()=>{};
 function lock(){if(closed)return;closed=true;unsubscribe();controller.abort();revokeRecoveryUrl();recoveryFileId=null;recoveryGeneration=null;get("#labSecurityPanel")?.replaceChildren();clear();prefs.close();app.lock()}
 if(typeof app.onLock==="function")unsubscribe=app.onLock(lock);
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
 function drawLiquidity(points){
  const section=el("section",undefined,"v7-card v7-chart-card");section.append(el("h2","Evolución del saldo operativo"),el("p","Cierres mensuales y hoy","muted"));
  const values=points.filter(p=>Number.isFinite(p.balanceCRC)).map(p=>p.balanceCRC);
  if(!values.length){section.append(el("p","Sin saldo histórico verificable.","muted"));return section}
  const svg=(tag,attrs={})=>{const n=document.createElementNS("http://www.w3.org/2000/svg",tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));return n};
  const chart=svg("svg",{viewBox:"0 0 360 190",role:"img","aria-label":"Evolución del saldo operativo real",width:"100%"});chart.style.cssText="display:block;max-height:300px;color:var(--one-chart-liquidity,var(--text))";
  const max=Math.max(...values,0),min=Math.min(...values,0),span=max-min||1,x=i=>points.length===1?180:20+i*320/(points.length-1),y=v=>12+(max-v)/span*145;
  chart.append(svg("line",{x1:16,x2:344,y1:y(0),y2:y(0),stroke:"var(--border)","stroke-width":1}));
  let previous=null;
  const selected=el("p","","muted");selected.setAttribute("role","status");
  points.forEach((p,i)=>{
   if(Number.isFinite(p.balanceCRC)){
    const cx=x(i),cy=y(p.balanceCRC);
    if(previous)chart.append(svg("line",{x1:previous.x,y1:previous.y,x2:cx,y2:cy,stroke:"currentColor","stroke-width":2.5}));
    const dot=svg("circle",{cx,cy,r:5,fill:"currentColor",tabindex:0,role:"button","aria-label":p.date+" · "+amount(p.balanceCRC)});
    const show=()=>{selected.textContent=p.date+" · "+amount(p.balanceCRC)};
    dot.addEventListener("focus",show);dot.addEventListener("pointerenter",show);dot.addEventListener("click",show);dot.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();show()}});
    chart.append(dot);previous={x:cx,y:cy};
   }else previous=null;
   const label=svg("text",{x:x(i),y:180,fill:"var(--muted)","font-size":9,"text-anchor":"middle"});label.textContent=p.label;chart.append(label);
  });
  selected.textContent=points.at(-1).date+" · "+amount(points.at(-1).balanceCRC);
  section.append(chart,selected);
  const details=el("details");details.append(el("summary","Consultar valores"));
  for(const p of points)details.append(el("p",p.date+" · "+amount(p.balanceCRC),"muted"));
  section.append(details);return section;
 }
 function renderDashboardFilter(d,kind="dashboard"){
  const row=el("div",undefined,"form-grid"),level=el("select"),value=el("select"),a=el("label","Intervalo"),b=el("label","Período consultado");
  level.id=kind+"-level";value.id=kind+"-interval";if(kind==="dashboard")value.id="dashboard-period";a.htmlFor=level.id;b.htmlFor=value.id;
  const opt=(target,v,label)=>{const o=el("option",label);o.value=v;target.append(o)};
  for(const [v,label] of [["month","Mes"],["period","Quincena"],["quarter","Trimestre"]])if(d.selection.options[v].length)opt(level,v,label);
  level.value=d.selection.level;
  const formatMonth=m=>new Intl.DateTimeFormat("es-CR",{month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(m+"-01T00:00:00Z"));
  for(const o of d.selection.options[level.value])opt(value,o.value,level.value==="month"?formatMonth(o.label):o.label);
  value.value=d.selection.value;
  const wrap=(label,control)=>{const field=el("div",undefined,"field");field.append(label,control);row.append(field)};wrap(a,level);wrap(b,value);
  const change=(nextLevel,nextValue)=>action(async()=>{if(kind==="plan")budgetQuery={level:nextLevel,value:nextValue};else dashboardQuery={level:nextLevel,value:nextValue}});
  level.onchange=()=>{const next=level.value,opts=d.selection.options[next],today=asOf.slice(0,7),defaultValue=next==="month"?today:next==="quarter"?today.slice(0,4)+"-T"+Math.ceil(Number(today.slice(5))/3):opts.filter(o=>o.label.endsWith(")")&&o.label.slice(-11,-1)<=asOf).at(-1)?.value;
   change(next,opts.find(o=>o.value===defaultValue)?.value??opts.at(-1).value)};
  value.onchange=()=>change(level.value,value.value);
  body.append(row);
 }
 function renderCategoryStatus(d){
  const section=el("section",undefined,"v7-card"),wrap=el("div",undefined,"table-wrap"),table=el("table"),head=el("thead"),tr=el("tr");
  section.append(el("h2","Estado por categoría"));
  for(const label of ["Categoría","Plan","Real","Restante"]){const th=el("th",label);th.scope="col";tr.append(th)}
  head.append(tr);table.append(head);const tbody=el("tbody");
  for(const r of d.categoryStatus){const row=el("tr");row.append(el("td",r.name));for(const v of [r.plan,r.actual,r.remaining]){const td=el("td",amount(v),"num");row.append(td)}if(r.status==="exceeded"){row.lastElementChild.style.fontWeight="700";row.lastElementChild.setAttribute("aria-label","Excedido: "+amount(r.remaining))}tbody.append(row)}
  table.append(tbody);wrap.append(table);section.append(wrap);if(!d.categoryStatus.length)section.append(el("p","Sin categorías para consultar.","muted"));return section;
 }
 function drawAvailable(info){
  const section=el("section",undefined,"card one-available-note");
  section.append(el("div","Disponible estimado","label"),el("strong",amount(info.availableCRC),"one-available-value"));
  if(info.status!=="estimated"){section.append(el("p",info.reason==="calendar_incomplete"?"Completá los períodos del mes financiero.":info.reason==="no_plan"?"Asigná los egresos previstos.":"Revisá los datos y asignaciones antes de estimar.","muted"));return section}
  section.append(el("p","Después de cubrir los egresos previstos hasta "+info.horizon+".","muted"));
  const detail=el("details");detail.append(el("summary","Ver cálculo"),el("p","Saldo operativo: "+amount(info.balanceCRC)),el("p","Compromisos pendientes: "+amount(info.pendingCRC)),el("p","No incluye ingresos futuros ni gastos sin presupuestar. No equivale al saldo bancario.","muted"));section.append(detail);return section;
 }
 function drawPace(p){
  const section=el("section",undefined,"v7-card");section.append(el("h2","Ritmo de gasto"),el("p","Mes actual","muted"));
  const row=(label,ratio)=>{const line=el("div",undefined,"muted");line.textContent=label+" · "+(Number.isFinite(ratio)?new Intl.NumberFormat("es-CR",{style:"percent",maximumFractionDigits:1}).format(ratio):"Por revisar");section.append(line);if(Number.isFinite(ratio)){const track=el("div");track.style.cssText="height:6px;background:var(--border);border-radius:4px;margin:6px 0 12px";const bar=el("div");bar.style.cssText="height:100%;border-radius:4px;background:currentColor;width:"+Math.min(100,Math.max(0,ratio*100))+"%";track.append(bar);section.append(track)}};
  row("Tiempo transcurrido",p.elapsedDays/p.daysInMonth);row("Presupuesto consumido",p.consumedRatio);
  section.append(el("p","Consumo de asignaciones registradas, no una estimación de dinero disponible.","muted"));return section;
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
  field("account","Cuenta","text").maxLength=500;
  field("paymentMethod","Medio de pago","text").maxLength=500;
  field("fxBuy","Compra histórica","number").step="0.01";field("fxSell","Venta histórica","number").step="0.01";field("fxDate","Fecha de tasa","date");
  const fill=()=>{fields.categoryId.replaceChildren();for(const c of f.categories.filter(c=>c.type===fields.type.value)){const o=el("option",c.name);o.value=c.id;fields.categoryId.append(o)}};
  const period=()=>{const p=f.periods.filter(p=>p.date<=fields.date.value).sort((a,b)=>b.date.localeCompare(a.date))[0];if(p)fields.period.value=p.key};
  const fx=()=>{for(const k of ["fxBuy","fxSell","fxDate"]){fields[k].parentElement.hidden=fields.currency.value!=="USD";fields[k].required=fields.currency.value==="USD"}};
  const split=el("details",undefined,"card");split.append(el("summary","Dividir gasto entre categorías"));
  const splitRows=el("div"),splitAdd=el("button","Agregar categoría","btn secondary");splitAdd.type="button";split.append(splitRows,splitAdd);form.append(split);
  function splitLine(){
   if(splitRows.children.length>=20)return;
   const row=el("div",undefined,"form-grid"),c=el("select"),a=el("input"),remove=el("button","Quitar","btn secondary");c.setAttribute("aria-label","Categoría de división");a.setAttribute("aria-label","Monto de división");a.type="number";a.min=".01";a.step=".01";remove.type="button";
   for(const cat of f.categories.filter(x=>x.type==="Gasto")){const o=el("option",cat.name);o.value=cat.id;c.append(o)}
   row.append(c,a,remove);splitRows.append(row);remove.onclick=()=>{if(splitRows.children.length>2)row.remove()};
  }
  splitLine();splitLine();splitAdd.onclick=splitLine;
  fill();period();fx();fields.type.onchange=()=>{fill();split.hidden=fields.type.value!=="Gasto";if(split.hidden)split.open=false};fields.date.onchange=period;fields.currency.onchange=fx;
  const submit=el("button","Guardar movimiento","btn");submit.type="submit";const notice=el("p","","muted");notice.setAttribute("role","status");form.append(submit,notice);
  const generation=snapshot.generation;let id=crypto.randomUUID();
  form.onsubmit=async e=>{e.preventDefault();if(busy||closed)return;submit.disabled=true;busy=true;
   try{const m={id,date:fields.date.value,type:fields.type.value,amount:Number(fields.amount.value),currency:fields.currency.value,categoryId:fields.categoryId.value,period:fields.period.value,description:fields.description.value,account:fields.account.value,paymentMethod:fields.paymentMethod.value};if(split.open&&!split.hidden){m.splits=[...splitRows.children].map(r=>({categoryId:r.querySelector("select").value,amount:Number(r.querySelector("input").value)}));m.categoryId=m.splits[0].categoryId}if(m.currency==="USD")Object.assign(m,{fxBuy:Number(fields.fxBuy.value),fxSell:Number(fields.fxSell.value),fxDate:fields.fxDate.value});await app.addCashMovement({movement:m,expectedGeneration:generation,asOf});await refresh()}
   catch(err){if(/authorization|locked/i.test(err.message))lock();else notice.textContent="No se guardó: "+err.message}finally{busy=false;submit.disabled=false}
  };body.append(form);
  if(f.editable.length){const section=el("section",undefined,"card");section.append(el("h2","Editar movimientos registrados en Foundation"));
   for(const m of f.editable.slice(0,100)){
    const line=el("div",undefined,"form-grid"),label=el("span",m.date+" · "+(m.description||m.type)),input=el("input"),save=el("button","Actualizar monto","btn secondary"),del=el("button","Eliminar","btn secondary"),msg=el("span","","muted");
    input.type="number";input.step="0.01";input.min="0.01";input.value=m.amount;input.setAttribute("aria-label","Monto "+m.id);line.append(label,input,save,del,msg);
    const details=el("details");details.append(el("summary","Editar detalles"));
    const fields=el("div",undefined,"form-grid");details.append(fields);
    function field(k,label,value,options){
     const w=el("div",undefined,"field"),l=el("label",label),n=el(options?"select":"input");n.id="edit-"+m.id+"-"+k;l.htmlFor=n.id;
     if(options)for(const c of options){const o=el("option",c.name);o.value=c.id;n.append(o)}else{n.type="text";n.maxLength=500}
     n.value=value;w.append(l,n);fields.append(w);return n;
    }
    const cats=f.categories.filter(c=>c.type===m.type),description=field("description","Descripción",m.description),account=field("account","Cuenta",m.account),payment=field("paymentMethod","Medio de pago",m.paymentMethod),category=field("categoryId","Categoría",m.categoryId,cats);
    const splitRows=el("div"),splitAdd=el("button","Agregar división","btn secondary"),saveDetails=el("button","Guardar cambios","btn secondary");
    splitAdd.type=saveDetails.type="button";details.append(splitRows);
    function addSplit(value={}){
     if(splitRows.children.length>=20)return;
     const row=el("div",undefined,"form-grid"),c=el("select"),a=el("input"),remove=el("button","Quitar","btn secondary");
     c.setAttribute("aria-label","Categoría de división de "+m.id);a.setAttribute("aria-label","Monto de división de "+m.id);
     for(const cat of cats){const o=el("option",cat.name);o.value=cat.id;c.append(o)}
     if(value.categoryId)c.value=value.categoryId;a.type="number";a.min=".01";a.step=".01";a.value=value.amount??"";remove.type="button";remove.onclick=()=>row.remove();row.append(c,a,remove);splitRows.append(row);
    }
    for(const x of m.splits??[])addSplit(x);
    if(m.type==="Gasto"){splitAdd.onclick=()=>addSplit();details.append(splitAdd)}
    details.append(saveDetails);line.append(details);
    const change=async(remove,full=false)=>{
     if(busy||closed)return;
     if(remove&&!document.defaultView.confirm("¿Eliminar este movimiento de Lab? Se conservará su registro de auditoría."))return;
     let patch={amount:Number(input.value)};
     if(full&&!remove){const splits=[...splitRows.children].map(r=>({categoryId:r.querySelector("select").value,amount:Number(r.querySelector("input").value)}));patch={...patch,description:description.value,account:account.value,paymentMethod:payment.value,categoryId:splits[0]?.categoryId??category.value,splits}}
     busy=true;save.disabled=del.disabled=saveDetails.disabled=true;
     try{await app.changeCashMovement({id:m.id,patch:remove?undefined:patch,remove,confirmation:remove?"delete-ordinary-lab-movement":undefined,expectedGeneration:generation,asOf});await refresh()}
     catch(e){if(/authorization|locked/i.test(e.message))lock();else msg.textContent="No se guardó: "+e.message}
     finally{busy=false;save.disabled=!!m.splits?.length;del.disabled=saveDetails.disabled=false}
    };
    save.disabled=!!m.splits?.length;save.onclick=()=>change(false);saveDetails.onclick=()=>change(false,true);del.onclick=()=>change(true);section.append(line);
   }
   body.append(section)}

 }
 function renderBudgetOverview(model){
  if(!model?.selection)return;
  renderDashboardFilter(model,"plan");
  const section=el("section",undefined,"v7-card"),wrap=el("div",undefined,"table-wrap"),table=el("table"),head=el("thead"),tr=el("tr");
  section.append(el("h2","Presupuesto por categoría"));
  for(const label of ["Categoría","Plan","Real","Restante"]){const th=el("th",label);th.scope="col";tr.append(th)}
  head.append(tr);table.append(head);const tbody=el("tbody");
  for(const type of ["Ingreso","Gasto","Pago deuda"]){
   const items=model.summary.filter(r=>r.type===type);if(!items.length)continue;
   const group=el("tr"),th=el("th",type==="Pago deuda"?"Deudas":type==="Ingreso"?"Ingresos":"Gastos");th.colSpan=4;th.scope="rowgroup";group.append(th);tbody.append(group);
   for(const r of items){const line=el("tr");line.append(el("td",r.name));for(const v of [r.planCRC,r.actualCRC,r.remainingCRC])line.append(el("td",amount(v),"num"));if(r.remainingCRC<0)line.lastElementChild.style.fontWeight="700";tbody.append(line)}
  }
  table.append(tbody);wrap.append(table);section.append(wrap);
  if(!model.summary.length)section.append(el("p","Sin asignaciones ni gastos registrados en este intervalo.","muted"));
  section.append(el("p","Las asignaciones se mantienen por período financiero. Los totales no redistribuyen ni modifican montos.","muted"));body.append(section);
 }
 function renderBudgetForm(){
  const model=snapshot.budgetForm;if(!model)return;
  const box=el("section",undefined,"card"),form=el("form"),grid=el("div",undefined,"form-grid");
  box.append(el("h2","Planificar"),form);form.append(grid);
  const field=(parent,id,label,tag)=>{const w=el("div",undefined,"field"),l=el("label",label),n=el(tag);n.id=id;l.htmlFor=id;w.append(l,n);parent.append(w);return n};
  const opt=(s,v,label)=>{const o=el("option",label);o.value=v;s.append(o)};
  const p=field(grid,"budget-period","Período","select"),c=field(grid,"budget-category","Categoría","select"),v=field(grid,"budget-amount","Monto","input"),cur=field(grid,"budget-currency","Moneda","select");
  v.type="number";v.min="0";v.step=".01";v.required=true;opt(cur,"CRC","CRC");opt(cur,"USD","USD");
  for(const row of model.selectedPeriods??model.periods)opt(p,row.key,row.budgetMonth+" · Q"+row.fortnight+" · "+row.date);
  const current=(model.selectedPeriods??model.periods).filter(x=>x.budgetMonth===asOf.slice(0,7)&&x.date<=asOf).sort((a,b)=>b.date.localeCompare(a.date))[0];if(current)p.value=current.key;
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
  const cal=model.calendar;if(!cal)return;
  const planning=el("details",undefined,"card");planning.append(el("summary","Períodos e ingresos programados"));
  if(cal.next){const p=cal.next,button=el("button","Crear siguiente período","btn secondary"),msg=el("p","","muted");planning.append(el("p","Siguiente: "+p.budgetMonth+" · Q"+p.fortnight+" · "+p.date),button,msg);button.onclick=()=>commit({kind:"appendPeriod",expectedKey:p.key},msg,button)}
  else planning.append(el("p","No se puede extender automáticamente el calendario. Revisá las fechas de los períodos existentes.","muted"));
  const schedule=el("form"),sg=el("div",undefined,"form-grid");schedule.append(el("h2","Programar ingresos futuros"),sg);
  const cat=field(sg,"schedule-category","Categoría de ingreso","select"),frequency=field(sg,"schedule-frequency","Frecuencia","select"),start=field(sg,"schedule-start","Primera fecha","input"),end=field(sg,"schedule-end","Última fecha","input"),amt=field(sg,"schedule-amount","Monto por pago","input"),currency=field(sg,"schedule-currency","Moneda","select");
  for(const c of cal.categories)opt(cat,c.id,c.name);
  for(const [k,l] of [["once","Una vez"],["weekly","Semanal"],["biweekly","Cada 2 semanas"],["monthly","Mensual"]])opt(frequency,k,l);
  for(const n of [start,end]){n.type="date";n.required=true}amt.type="number";amt.min=".01";amt.step=".01";amt.required=true;opt(currency,"CRC","CRC");opt(currency,"USD","USD");
  const preview=el("button","Revisar programación","btn secondary"),confirm=el("button","Confirmar programación","btn"),out=el("p","","muted");preview.type="submit";confirm.type="button";confirm.disabled=true;out.setAttribute("role","status");schedule.append(preview,confirm,out);
  let prepared=null;function invalidate(){prepared=null;confirm.disabled=true;out.textContent=""}schedule.oninput=invalidate;schedule.onchange=invalidate;
  const command=()=>({kind:"scheduleIncome",categoryId:cat.value,frequency:frequency.value,start:start.value,end:frequency.value==="once"?start.value:end.value,amount:Number(amt.value),currency:currency.value});
  function once(){end.parentElement.hidden=frequency.value==="once";end.required=frequency.value!=="once"}frequency.onchange=once;once();
  schedule.onsubmit=async e=>{e.preventDefault();if(busy||closed)return;busy=true;preview.disabled=true;try{const c=command(),r=await app.previewIncome({command:c,asOf});if(!closed&&JSON.stringify(c)===JSON.stringify(command())){prepared={command:c,generation:r.generation};out.textContent=r.rows.map(x=>x.period+": "+x.currency+" "+x.amount+" ("+x.dates.join(", ")+")").join(" · ");confirm.disabled=r.generation!==generation}}catch(e){if(/authorization|locked/i.test(e.message))lock();else out.textContent=e.message}finally{busy=false;preview.disabled=false}};
  confirm.onclick=()=>{if(prepared&&prepared.generation===generation&&JSON.stringify(prepared.command)===JSON.stringify(command()))commit(prepared.command,out,confirm)};
  planning.append(schedule);
  for(const r of cal.scheduled)planning.append(el("p",r.name+" · "+r.period+" · "+r.currency+" "+r.amount+" · "+r.dates.join(", "),"muted"));
  planning.append(el("p","Solo previsiones en períodos futuros existentes. No registra depósitos ni modifica ingresos históricos o asignaciones previas.","muted"));body.append(planning);
 }
 function renderSpecialized(){
  const m=snapshot.specializedForm;if(!m)return;
  const section=el("section",undefined,"card"),form=el("form"),grid=el("div",undefined,"form-grid"),choice=el("select");choice.id="special-kind";
  const title=el("h2",active==="debts"?"Nueva operación de deuda":"Nueva operación de cobro"),lab=el("label","Operación");lab.htmlFor=choice.id;
  const opts=active==="debts"?[["createDebt","Registrar deuda"],["updateDebtTerms","Editar condiciones"],["recordDebtStatement","Registrar saldo de estado de cuenta"],["debtPayment","Registrar pago"],["financedPurchase","Compra financiada"]]:[["createCharge","Registrar cobro"],["updateCharge","Editar cobro"],["createGroup","Crear cobro grupal"],["collect","Registrar abono"]];
  function opt(s,v,t){const o=el("option",t);o.value=v;s.append(o)}
  for(const [v,t] of opts)opt(choice,v,t);form.append(lab,choice,grid);section.append(title,form);
  const fields={};let id=crypto.randomUUID(),groupRows=null;
  function field(k,label,type,options){const wrap=el("div",undefined,"field"),l=el("label",label),n=el(options?"select":"input");n.id="special-"+k;l.htmlFor=n.id;
   if(options)for(const [v,t] of options)opt(n,v,t);else{n.type=type;n.required=true;if(type==="number"){n.step=".01";n.min="0"}else if(type==="text")n.maxLength=120}
   wrap.append(l,n);grid.append(wrap);fields[k]=n;return n}
  const notice=el("p","","muted"),save=el("button","Guardar operación","btn");save.type="submit";notice.setAttribute("role","status");
  function terms(type,existing={}){
   for(const [k,label] of [["minimum","Pago mínimo"],["annualRate","Tasa anual (%)"],["dueDay","Día de vencimiento"],["limit","Límite de crédito"],["installment","Cuota mensual"]]){
    const n=field(k,label,"number");n.required=false;n.value=existing[k]??"";if(k==="dueDay"){n.min="1";n.max="31";n.step="1"}if(k==="annualRate")n.max="100";
    n.disabled=k==="limit"&&type!=="Tarjeta"||k==="installment"&&type!=="Préstamo";n.parentElement.hidden=n.disabled;
   }
  }
  function build(){grid.replaceChildren();groupRows=null;for(const k of Object.keys(fields))delete fields[k];const kind=choice.value;
   if(kind==="createDebt"){field("name","Nombre","text");const type=field("type","Tipo","",[["Tarjeta","Tarjeta"],["Préstamo","Préstamo"]]);field("currency","Moneda","",[["CRC","CRC"],["USD","USD"]]);terms(type.value);type.onchange=()=>{for(const k of ["limit","installment"]){const n=fields[k];n.disabled=k==="limit"?type.value!=="Tarjeta":type.value!=="Préstamo";n.parentElement.hidden=n.disabled}}}
   else if(kind==="updateDebtTerms"){const list=m.debts.filter(d=>d.active&&d.remaining!==null),d=field("debtId","Deuda","",list.map(d=>[d.id,d.name+" · "+d.currency]));const selected=()=>list.find(x=>x.id===d.value);terms(selected()?.type,selected()?.terms);d.onchange=()=>{const r=selected();for(const k of ["minimum","annualRate","dueDay","limit","installment"]){const n=fields[k];n.value=r?.terms?.[k]??"";n.disabled=k==="limit"&&r?.type!=="Tarjeta"||k==="installment"&&r?.type!=="Préstamo";n.parentElement.hidden=n.disabled}save.disabled=!r};save.disabled=!selected()}
   else if(kind==="recordDebtStatement"){const list=m.debts.filter(d=>d.active&&d.remaining!==null&&(!d.statement||d.statement.date<asOf)),d=field("debtId","Deuda","",list.map(d=>[d.id,d.name+" · "+d.currency+" · "+d.remaining]));field("reference","Referencia del estado de cuenta","text");save.disabled=!d.value}
   else if(kind==="createCharge"){field("person","Persona","text");field("description","Concepto","text");field("currency","Moneda","",[["CRC","CRC"],["USD","USD"]]);field("dueDate","Fecha de vencimiento","date").required=false}
   else if(kind==="updateCharge"){
    const list=m.charges.filter(c=>c.remaining!==null&&c.remaining>0),c=field("chargeId","Cobro","",list.map(c=>[c.id,c.person+" · "+c.description]));
    const person=field("person","Persona","text"),description=field("description","Concepto","text"),due=field("dueDate","Vencimiento","date");due.required=false;
    const fill=()=>{const r=list.find(x=>x.id===c.value);person.value=r?.person??"";description.value=r?.description??"";due.value=r?.dueDate??"";person.disabled=description.disabled=!r||!!r.groupId||r.payments.length>0;save.disabled=!r};c.onchange=fill;fill();
   }
   else if(kind==="createGroup"){
    field("name","Nombre del grupo","text");field("currency","Moneda","",[["CRC","CRC"],["USD","USD"]]);field("selfAmount","Parte propia","number").value="0";
    groupRows=el("div",undefined,"card");grid.append(groupRows);const add=el("button","Agregar participante","btn secondary");add.type="button";grid.append(add);
    function row(){if(groupRows.children.length>=20)return;const r=el("div",undefined,"form-grid"),person=el("input"),amount=el("input"),remove=el("button","Quitar","btn secondary");person.required=true;person.maxLength=120;person.setAttribute("aria-label","Persona del grupo");amount.type="number";amount.min=".01";amount.step=".01";amount.required=true;amount.setAttribute("aria-label","Parte del participante");remove.type="button";remove.onclick=()=>{if(groupRows.children.length>2)r.remove()};r.append(person,amount,remove);groupRows.append(r)}
    row();row();add.onclick=row;
   }else if(kind==="collect"){
    const list=m.charges.filter(c=>c.remaining>0);const charge=field("chargeId","Cobro","",list.map(c=>[c.id,c.person+" · "+c.description+" · "+c.currency+" "+c.remaining]));
    const cash=field("kindOfCash","Clasificación","",[["reimbursement","Reembolso"],["income","Ingreso"]]);const cat=field("categoryId","Categoría de ingreso","",m.categories.filter(c=>c.type==="Ingreso").map(c=>[c.id,c.name]));
    const fx=["fxBuy","fxSell"].map(k=>field(k,k==="fxBuy"?"Compra histórica":"Venta histórica","number"));fx.push(field("fxDate","Fecha de tasa","date"));
    const toggle=()=>{const usd=list.find(c=>c.id===charge.value)?.currency==="USD";for(const n of fx){n.parentElement.hidden=!usd;n.disabled=!usd}cat.parentElement.hidden=cash.value!=="income";cat.disabled=cash.value!=="income";save.disabled=!charge.value||!m.period||(cash.value==="income"&&!cat.value)};
    charge.onchange=cash.onchange=toggle;toggle();
   }else{const pay=kind==="debtPayment";const d=field("debtId","Deuda","",m.debts.filter(d=>d.active&&d.remaining!==null&&(pay||d.type==="Tarjeta")).map(d=>[d.id,d.name+" · "+d.currency+" "+d.remaining]));
    const cat=field("categoryId","Categoría","",m.categories.filter(c=>c.type===(pay?"Pago deuda":"Gasto")).map(c=>[c.id,c.name]));
    if(pay){field("principal","Capital aplicado","number");field("interest","Intereses (opcional)","number").required=false;field("fees","Otros cargos (opcional)","number").required=false;}else field("description","Descripción","text");
    const fx=["fxBuy","fxSell"].map(k=>field(k,k==="fxBuy"?"Compra histórica":"Venta histórica","number"));fx.push(field("fxDate","Fecha de tasa","date"));
    const toggle=()=>{const usd=m.debts.find(x=>x.id===d.value)?.currency==="USD";for(const n of fx){n.parentElement.hidden=!usd;n.disabled=!usd}save.disabled=!d.value||!cat.value||!m.period};d.onchange=toggle;toggle();
   }
   if(!["updateDebtTerms","updateCharge"].includes(kind))field("amount",kind==="createDebt"?"Saldo inicial registrado":kind==="recordDebtStatement"?"Saldo informado":"Monto","number");
   if(["createDebt","createCharge","createGroup"].includes(kind))save.disabled=false;
  }
  choice.onchange=build;build();form.append(save,notice);
  const generation=snapshot.generation;
  form.onsubmit=async e=>{e.preventDefault();if(closed||busy)return;busy=true;save.disabled=true;
   try{const command={kind:choice.value,id};for(const [k,n] of Object.entries(fields))if(!n.disabled&&(n.required||n.value!==""))command[k]=n.type==="number"?Number(n.value):n.value;
    if(command.kind==="createGroup")command.participants=[...groupRows.children].map(r=>({person:r.querySelector("input").value,amount:Number(r.querySelectorAll("input")[1].value)}));
    if(command.kind==="recordDebtStatement"){
     if(!document.defaultView.confirm("¿Registrar el saldo indicado por tu estado de cuenta? No se creará un movimiento de efectivo ni se cambiará el presupuesto."))return;
     command.confirmation="confirm-synthetic-statement-balance";
    }
    if(command.kind==="updateCharge")command.dueDate=fields.dueDate.value;
    if(!["createDebt","updateDebtTerms","recordDebtStatement","createCharge","createGroup","updateCharge"].includes(command.kind))command.period=m.period;
    await app.specializedCommand({command,expectedGeneration:generation,asOf});await refresh()
   }catch(e){if(/authorization|locked/i.test(e.message))lock();else notice.textContent="No se guardó: "+e.message}finally{busy=false;save.disabled=false}
  };
  const fmt=(n,c)=>n===null?"Por revisar":new Intl.NumberFormat("es-CR",{style:"currency",currency:c}).format(n);
  for(const d of m.debts){const card=el("details",undefined,"card");card.append(el("summary",d.name+" · Saldo calculado: "+fmt(d.remaining,d.currency)));const labels={minimum:"Pago mínimo",installment:"Cuota mensual",limit:"Límite",annualRate:"Tasa anual",dueDay:"Día de vencimiento"};for(const [k,v] of Object.entries(d.terms||{}))if(labels[k])card.append(el("p",labels[k]+": "+(k==="annualRate"?v+"%":k==="dueDay"?v:fmt(v,d.currency)),"muted"));if(d.statement)card.append(el("p","Último saldo informado: "+fmt(d.statement.amount,d.currency)+" · "+d.statement.date+" · Referencia: "+d.statement.reference,"muted"));if(d.payments){for(const [k,label] of [["paid","Pagos registrados"],["principal","Capital aplicado"],["interest","Intereses identificados"],["fees","Otros cargos identificados"],["unclassified","Importe sin clasificación"]])card.append(el("p",label+": "+fmt(d.payments[k],d.currency),"muted"))}section.append(card)}
  for(const g of m.groups||[])section.append(el("p",g.name+" · "+g.members+" participantes · Pendiente: "+fmt(g.remaining,g.currency),"muted"));
  if(active==="shared"){
   const known=m.charges.filter(c=>c.remaining!==null),pending=known.filter(c=>c.remaining>0),overdue=pending.filter(c=>c.dueDate&&c.dueDate<asOf);
   const totals=["CRC","USD"].map(currency=>({currency,amount:pending.filter(c=>c.currency===currency).reduce((n,c)=>n+Math.round(c.remaining*100),0)/100}));section.append(el("h3","Pendiente por cobrar"),el("p",totals.map(t=>fmt(t.amount,t.currency)).join(" · ")),el("p",overdue.length+" vencidos · "+(m.charges.length-known.length)+" por revisar","muted"));
   for(const c of [...m.charges].sort((a,b)=>(a.dueDate||"9999-12-31").localeCompare(b.dueDate||"9999-12-31"))){const detail=el("details",undefined,"card");detail.append(el("summary",c.person+" · "+c.description+" · "+fmt(c.remaining,c.currency)));detail.append(el("p","Importe original: "+fmt(c.amount,c.currency)+" · "+(c.remaining===null?"Por revisar":c.remaining===0?"Liquidado":"Pendiente"),"muted"));if(c.dueDate)detail.append(el("p","Vencimiento: "+c.dueDate+(c.remaining>0&&c.dueDate<asOf?" · Vencido":""),"muted"));for(const p of c.payments)detail.append(el("p",p.date+" · "+fmt(p.amount,c.currency)+" · "+(p.cashFlowKind==="cobro_reembolso"?"Reembolso":"Ingreso"),"muted"));section.append(detail)}
  }
  if(active==="debts"&&m.debts.some(d=>d.active&&d.remaining!==null)){
   const scenario=el("details",undefined,"card"),form=el("form"),grid=el("div",undefined,"form-grid"),out=el("p","","muted");scenario.append(el("summary","Simular pago mensual"),form);form.append(grid);
   const controls={};
   for(const [k,label] of [["debtId","Deuda"],["payment","Pago mensual en moneda de la deuda"],["annualRate","Tasa anual (%)"]]){
    const w=el("div",undefined,"field"),l=el("label",label),n=el(k==="debtId"?"select":"input");n.id="debt-sim-"+k;l.htmlFor=n.id;n.required=true;
    if(k==="debtId")for(const d of m.debts.filter(d=>d.active&&d.remaining!==null))opt(n,d.id,d.name+" · "+d.currency);else{n.type="number";n.min=k==="payment"?".01":"0";n.step=".01";if(k==="annualRate")n.max="100"}
    w.append(l,n);grid.append(w);controls[k]=n;
   }
   const setDefaults=()=>{const d=m.debts.find(d=>d.id===controls.debtId.value);controls.payment.value=d?.terms?.installment??d?.terms?.minimum??"";controls.annualRate.value=d?.terms?.annualRate??"";out.textContent=""};controls.debtId.onchange=setDefaults;setDefaults();
   const button=el("button","Simular","btn secondary");button.type="submit";out.setAttribute("role","status");form.append(button,out);
   form.onsubmit=async e=>{e.preventDefault();if(busy||closed)return;busy=true;button.disabled=true;try{const r=await app.simulateDebt({debtId:controls.debtId.value,payment:Number(controls.payment.value),annualRate:Number(controls.annualRate.value),asOf});if(!closed)out.textContent=r.status==="estimated"?r.months+" meses · Intereses: "+fmt(r.totalInterest,r.currency)+" · Total: "+fmt(r.totalPaid,r.currency):r.status==="payment_insufficient"?"El pago no supera los intereses mensuales.":"No se liquida en 360 meses."}catch(e){if(/authorization|locked/i.test(e.message))lock();else out.textContent=e.message}finally{busy=false;button.disabled=false}};
   scenario.append(el("p","Hipótesis de tasa constante, pagos mensuales fijos y sin nuevas compras ni cargos. No guarda movimientos ni reemplaza la proyección bancaria.","muted"));section.append(scenario);
  }
  section.append(el("p","Solo registros nuevos de Foundation. Operaciones con fecha de hoy; deudas en una sola moneda. El saldo calculado no sustituye el estado de cuenta.","muted"));body.append(section);
 }
 function renderCapital(){
  const m=snapshot.capitalForm;if(!m)return;
  const section=el("section",undefined,"card"),form=el("form"),grid=el("div",undefined,"form-grid"),choice=el("select");choice.id="capital-kind";
  const title=el("h2",active==="capital"?"Metas y reservas":"Proyectos"),lab=el("label","Operación");lab.htmlFor=choice.id;
  const opt=(s,v,t)=>{const o=el("option",t);o.value=v;s.append(o)};
  for(const [v,t] of active==="capital"?[["createReserve","Crear meta o reserva"],["updateReserve","Editar meta o reserva"],["reserveTransfer","Transferencia"]]:[["createProject","Crear proyecto"],["createPlan","Crear previsión"],["updatePlan","Editar previsión"],["linkProject","Vincular gasto"],["unlinkProject","Desvincular gasto"]])opt(choice,v,t);
  section.append(title,form);form.append(lab,choice,grid);
  const fields={},notice=el("p","","muted"),save=el("button","Guardar","btn");save.type="submit";notice.setAttribute("role","status");
  function field(k,label,type,options){const w=el("div",undefined,"field"),l=el("label",label),n=el(options?"select":"input");n.id="capital-"+k;l.htmlFor=n.id;if(options)for(const [v,t] of options)opt(n,v,t);else{n.type=type;n.required=true;if(type==="number"){n.min="0";n.step=".01"}else n.maxLength=120}w.append(l,n);grid.append(w);fields[k]=n;return n}
  function build(){grid.replaceChildren();for(const k of Object.keys(fields))delete fields[k];save.disabled=false;
   if(choice.value==="createReserve"){field("name","Nombre","text");field("type","Tipo","",[["goal","Meta"],["protected","Reserva"]]);field("currency","Moneda","",[["CRC","CRC"],["USD","USD"]]);field("target","Objetivo","number");field("budgetCategoryId","Categoría de aporte","",[["","Sin asignación"],...m.categories.map(c=>[c.id,c.name])])}
   else if(choice.value==="updateReserve"){const list=m.reserves.filter(r=>r.balance!==null),r=field("reserveId","Meta o reserva","",list.map(r=>[r.id,r.name+" · "+r.currency])),name=field("name","Nombre","text"),target=field("target","Objetivo","number");const fill=()=>{const x=list.find(x=>x.id===r.value);name.value=x?.name??"";target.value=x?.target??"";save.disabled=!x};r.onchange=fill;fill()}
   else if(choice.value==="reserveTransfer"){const r=field("reserveId","Meta o reserva","",m.reserves.filter(r=>r.balance!==null).map(r=>[r.id,r.name+" · "+r.currency]));const type=field("type","Tipo","",[["Aporte","Aporte"],["Retiro a operación","Retiro a operación"],["Rendimiento","Rendimiento"],["Uso objetivo","Uso de objetivo"]]);field("amount","Monto en moneda de la reserva","number");
    const fx=["fxBuy","fxSell"].map(k=>field(k,k==="fxBuy"?"Compra histórica":"Venta histórica","number"));fx.push(field("fxDate","Fecha de tasa","date"));
    const toggle=()=>{const usd=m.reserves.find(x=>x.id===r.value)?.currency==="USD"&&["Aporte","Retiro a operación"].includes(type.value);for(const n of fx){n.disabled=!usd;n.parentElement.hidden=!usd}save.disabled=!r.value};r.onchange=type.onchange=toggle;toggle()}
   else if(choice.value==="createProject"){field("name","Nombre","text");field("budget","Presupuesto","number");field("currency","Moneda","",[["CRC","CRC"],["USD","USD"]])}
   else if(choice.value==="createPlan"){const p=field("projectId","Proyecto","",m.projects.map(p=>[p.id,p.name+" · "+p.currency]));field("name","Concepto previsto","text");field("amount","Monto en moneda del proyecto","number");field("dueDate","Fecha prevista","date");save.disabled=!p.value}
   else if(choice.value==="updatePlan"){const p=field("projectId","Proyecto","",m.projects.map(p=>[p.id,p.name+" · "+p.currency])),plan=field("planId","Previsión","",[]),name=field("name","Concepto","text"),amt=field("amount","Monto","number"),due=field("dueDate","Fecha prevista","date");const fill=()=>{const x=m.projects.find(x=>x.id===p.value)?.plans.find(x=>x.id===plan.value);name.value=x?.name??"";amt.value=x?.amount??"";due.value=x?.dueDate??"";save.disabled=!x};const choices=()=>{plan.replaceChildren();for(const x of m.projects.find(x=>x.id===p.value)?.plans||[])if(x.actual!==null)opt(plan,x.id,x.name);fill()};p.onchange=choices;plan.onchange=fill;choices()}
   else if(choice.value==="unlinkProject"){const p=field("projectId","Proyecto","",m.projects.map(p=>[p.id,p.name])),link=field("linkId","Vínculo","",[]);const fill=()=>{link.replaceChildren();for(const x of m.projects.find(x=>x.id===p.value)?.linkDetails||[])opt(link,x.id,x.description);save.disabled=!link.value};p.onchange=fill;fill()}
   else{const p=field("projectId","Proyecto","",m.projects.map(p=>[p.id,p.name])),v=field("movementId","Gasto existente","",m.movements.map(v=>[v.id,v.date+" · "+v.description+" · "+v.currency+" "+v.amount])),plan=field("planId","Previsión opcional","",[]);
    const fill=()=>{plan.replaceChildren();opt(plan,"","Sin previsión");for(const r of m.projects.find(x=>x.id===p.value)?.plans||[])if(r.remaining!==null)opt(plan,r.id,r.name+" · Pendiente "+r.remaining);save.disabled=!p.value||!v.value};p.onchange=fill;fill()}
  }
  choice.onchange=build;build();form.append(save,notice);const generation=snapshot.generation,id=crypto.randomUUID();
  form.onsubmit=async e=>{e.preventDefault();if(closed||busy)return;busy=true;save.disabled=true;try{const command={id,kind:choice.value};for(const [k,n] of Object.entries(fields))if(!n.disabled)command[k]=n.type==="number"?Number(n.value):n.value;if(command.kind==="unlinkProject"){if(!document.defaultView.confirm("¿Desvincular este gasto del proyecto sin eliminar el movimiento?"))return;command.confirmation="unlink-synthetic-project-expense"}await app.capitalCommand({command,expectedGeneration:generation,asOf});await refresh()}catch(e){if(/authorization|locked/i.test(e.message))lock();else notice.textContent="No se guardó: "+e.message}finally{busy=false;save.disabled=false}};
  for(const r of m.reserves||[]){const card=el("section",undefined,"card");card.append(el("strong",r.name),el("p",r.currency+" "+(r.balance??"Por revisar")+" / "+r.target,"muted"));if(r.balance!==null&&r.target>0){const progress=el("progress");progress.max=r.target;progress.value=Math.min(r.balance,r.target);progress.setAttribute("aria-label","Avance de "+r.name);card.append(progress,el("p",Math.round(r.balance/r.target*100)+"% del objetivo","muted"))}section.append(card)}
  for(const p of m.projects||[]){section.append(el("p",p.name+" · "+p.currency+" "+p.budget+" · "+p.links+" gastos vinculados","muted"));for(const r of p.plans)section.append(el("p",r.name+" · "+r.dueDate+" · Previsto "+p.currency+" "+r.amount+" · Pendiente "+(r.remaining??"Por revisar"),"muted"))}
  section.append(el("p","Registros nuevos en Lab. Los vínculos de proyecto no crean un segundo gasto.","muted"));body.append(section);
 }
 function renderScenario(){
  const forecast=snapshot.futurePlan;if(forecast){const section=el("section",undefined,"card");section.append(el("h2","Escenario por períodos futuros"));section.append(el("p","Base operativa: "+amount(forecast.baseCRC),"muted"));const adaptive=forecast.adaptive,ready=adaptive?.status==="estimated";if(ready)section.append(el("p","Pendiente del período actual: "+amount(adaptive.currentPendingCRC)),el("p","Cierre estimado del período actual: "+amount(adaptive.currentEndingCRC)));else section.append(el("p","No se puede incluir el resto del período actual; revisá el calendario y los registros.","muted"));for(const r of ready?adaptive.rows:forecast.rows)section.append(el("p",r.date+" · Ingresos "+amount(r.incomeCRC)+" · Salidas "+amount(r.expenseCRC)+" · Cierre "+amount(r.endingCRC)));section.append(el("p",ready?adaptive.note:forecast.note,"muted"));body.append(section)}
  const section=el("section",undefined,"card"),form=el("form"),grid=el("div",undefined,"form-grid");section.append(el("h2","Simular efectivo"),form);form.append(grid);
  function field(id,label){const w=el("div",undefined,"field"),l=el("label",label),n=el("input");n.id=id;n.type="number";n.min="0";n.step=".01";n.required=true;n.value="0";l.htmlFor=id;w.append(l,n);grid.append(w);return n}
  const income=field("scenario-income","Ingreso hipotético CRC"),expense=field("scenario-expense","Gasto hipotético CRC"),button=el("button","Simular","btn"),out=el("p","","muted");button.type="submit";out.setAttribute("role","status");form.append(button,out);
  form.onsubmit=async e=>{e.preventDefault();if(closed||busy)return;busy=true;button.disabled=true;try{const r=await app.simulateCash({asOf,income:Number(income.value),expense:Number(expense.value)});if(!closed)out.textContent="Efectivo simulado: "+amount(r.scenarioCRC)+" · No guardado"}catch(e){if(/authorization|locked/i.test(e.message))lock();else out.textContent=e.message}finally{busy=false;button.disabled=false}};
  section.append(el("p","Ejercicio hipotético sobre el saldo operativo; no es una proyección de fechas ni altera el presupuesto.","muted"));body.append(section);
 }
 function renderMobile(){
  const section=el("details",undefined,"card");section.append(el("summary","Captura móvil · importar borrador"));
  const l=el("label","Borrador JSON de Lab"),input=el("textarea");input.id="mobile-draft";input.maxLength=4096;l.htmlFor=input.id;section.append(l,input);
  const preview=el("button","Revisar borrador","btn secondary"),commit=el("button","Confirmar registro","btn"),out=el("p","","muted");commit.disabled=true;section.append(preview,commit,out);
  let approved=null;input.oninput=()=>{approved=null;commit.disabled=true;out.textContent=""};
  preview.onclick=async()=>{if(closed||busy)return;busy=true;preview.disabled=true;try{const text=input.value,p=await app.previewMobile({text,asOf});if(!closed&&input.value===text){approved={text,generation:p.generation};out.textContent=p.movement.date+" · "+p.movement.type+" · "+p.movement.currency+" "+p.movement.amount+" · "+p.movement.categoryId+" · "+p.movement.period+" · Efectivo CRC "+p.deltaCRC;commit.disabled=false}}catch(e){approved=null;commit.disabled=true;if(/authorization|locked/i.test(e.message))lock();else out.textContent=e.message}finally{busy=false;preview.disabled=false}};
  commit.onclick=async()=>{if(closed||busy||!approved||approved.text!==input.value)return;busy=true;commit.disabled=true;try{await app.commitMobile({...approved,expectedGeneration:approved.generation,asOf,confirmation:"confirm-lab-mobile-draft"});await refresh()}catch(e){if(/authorization|locked/i.test(e.message))lock();else out.textContent=e.message}finally{busy=false;approved=null}};
  section.append(el("p","Importación manual de borradores de prueba; no es una conexión activa con Atajos.","muted"));body.append(section);
 }
 function renderMovementFilters(model){
  const form=el("form",undefined,"card"),grid=el("div",undefined,"form-grid"),q=model.query;form.append(el("h2","Filtrar movimientos"),grid);
  const fields={};
  function field(k,label,type,options){
   const w=el("div",undefined,"field"),l=el("label",label),n=el(options?"select":"input");n.id="filter-"+k;l.htmlFor=n.id;
   if(options){for(const [value,text] of options){const o=el("option",text);o.value=value;n.append(o)}}else{n.type=type;if(type==="date")n.max=asOf;else n.maxLength=120}
   n.value=q[k]||"";fields[k]=n;w.append(l,n);grid.append(w);
  }
  field("from","Desde","date");field("to","Hasta","date");field("type","Tipo","",[["","Todos"],...["Ingreso","Gasto","Pago deuda","Movimiento patrimonial"].map(x=>[x,x])]);field("categoryId","Categoría","",[["","Todas"],...model.filterCategories.map(c=>[c.id,c.name])]);field("search","Buscar descripción o cuenta","search");
  const apply=el("button","Aplicar filtros","btn secondary"),clear=el("button","Limpiar filtros","btn secondary"),notice=el("p","","muted");apply.type="submit";clear.type="button";notice.setAttribute("role","status");form.append(apply,clear,notice);
  function run(next){if(busy||closed)return;if(next.from&&next.to&&next.from>next.to){notice.textContent="Revisá el rango de fechas.";return}return action(async()=>{movementQuery=next})}
  form.onsubmit=e=>{e.preventDefault();run({...Object.fromEntries(Object.entries(fields).map(([k,n])=>[k,n.value])),page:0})};clear.onclick=()=>run({});
  body.append(form);
 }
 // Keep recovery controls in Settings, not the primary navigation.
 function securityPanel(){
  if(!security)return;
  const panel=get("#labSecurityPanel");if(!panel)return;
  panel.hidden=false;panel.replaceChildren();
  const heading=el("h3","Seguridad y sincronización"),note=el("p","","muted");note.setAttribute("role","status");panel.append(heading,note);
  const button=(label,fn)=>{const b=el("button",label,"btn secondary");b.type="button";b.onclick=()=>run(fn);panel.append(b);return b};
  async function run(fn){
   if(closed||busy)return;
   busy=true;for(const b of panel.querySelectorAll("button,input"))b.disabled=true;
   try{const message=await fn();if(!closed){await refresh();note.textContent=message}}
   catch(e){if(/authorization|locked/i.test(e.message))lock();else if(!closed)note.textContent="No se completó la operación. Tus datos se conservan."}
   finally{busy=false;if(!closed)for(const b of panel.querySelectorAll("button,input"))b.disabled=false}
  }
  const statuses={synced:"Sincronización confirmada.",pending:"Hay cambios adicionales pendientes.",empty:"Todavía no hay datos en el servidor.",conflict:"Conflicto: revisá antes de sincronizar nuevamente.",accepted:"Confirmación recuperada.",superseded:"Operación desplazada. Revisión necesaria.",unresolved:"El servidor aún no confirma la operación.",queued_review_required:"Se conservan ambos borradores; revisión necesaria.",no_claim:"No hay confirmaciones pendientes.",connection:"Sin conexión. Los datos locales se conservan.",capacity:"Capacidad insuficiente. Los datos locales se conservan."};
  const resultMessage=r=>statuses[r.status]||"Operación no confirmada. Revisá antes de continuar.";
  button("Sincronizar",async()=>resultMessage(await app.synchronize()));
  button("Recuperar confirmación",async()=>resultMessage(await app.recoverSyncReceipt()));
  button("Revisar conflicto",async()=>{const r=await app.reviewSyncConflict();return r.status==="review_required"?"Conflicto detectado. No se modificaron los registros.":r.status==="no_pending"?"No hay cambios pendientes.":"Diagnóstico: "+r.status+". No se modificaron los registros."});
  const l=el("label","Contraseña del respaldo"),password=el("input");password.id="lab-recovery-password";password.type="password";password.autocomplete="new-password";l.htmlFor=password.id;panel.append(l,password);
  const fileLabel=el("label","Archivo de respaldo guardado"),file=el("input");file.type="file";file.id="lab-recovery-file";file.accept=".json";fileLabel.htmlFor=file.id;
  button("Exportar respaldo cifrado",async()=>{
   const pass=password.value;password.value="";
   const result=await app.prepareDeviceRecovery({password:pass,expectedGeneration:snapshot.generation,confirmation:"export-synthetic-device-recovery"});
   if(closed)return "";
   revokeRecoveryUrl();recoveryUrl=document.defaultView.URL.createObjectURL(new Blob([result.text],{type:"application/json"}));
   const link=el("a");link.href=recoveryUrl;link.download=result.id;panel.append(link);link.click();link.remove();
   recoveryFileId=result.id;recoveryGeneration=result.generation;
   return "Exportación iniciada. Seleccioná el archivo guardado para verificarlo.";
  });
  panel.append(fileLabel,file);
  button("Verificar respaldo",async()=>{
   const selected=file.files?.[0],pass=password.value;password.value="";file.value="";
   if(!selected||!recoveryFileId)throw Error("Export first");
   const r=await app.verifyDeviceRecovery({file:selected,password:pass,expectedId:recoveryFileId,expectedGeneration:recoveryGeneration});
   return r.verified?"Archivo verificado. Almacenamiento independiente aún no certificado.":"Archivo no verificado.";
  });
  button("Bloquear dispositivo",async()=>{lock();return ""});
  button("Cerrar sesión",async()=>{lock();try{await security.logout();status.textContent="Sesión cerrada. Volvé a ingresar."}catch{status.textContent="Dispositivo bloqueado. No se pudo confirmar el cierre de sesión en el servidor."}return ""});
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
   const kpis=el("div",undefined,"lab-kpis");kpis.append(card("Saldo operativo hoy",snapshot.financial?amount(snapshot.financial.operatingBalance.status==="review_required"?null:snapshot.financial.operatingBalance.evidenceCRC):"—"));body.append(kpis);
   if(snapshot.dashboard){
    const d=snapshot.dashboard,charts=el("div",undefined,"one-dashboard-analytics-grid");
    if(d.available)kpis.append(drawAvailable(d.available));if(d.selection)renderDashboardFilter(d);const layout=el("div",undefined,"lab-dashboard-grid"),analysis=el("div",undefined,"lab-analysis-stack"),history=el("div",undefined,"lab-analysis-stack");layout.append(analysis,history);body.append(layout);
    charts.append(drawChart("Presupuesto vs. real · "+(d.selection?.label??d.month),d.budget.map(r=>({name:r.name,values:[r.plan,r.actual]})),["Plan (tasa actual)","Real registrado"]));
    charts.append(drawChart("Flujo de movimientos · "+(d.selection?.label??d.month),[{name:"Ingresos y salidas",values:[d.flow.income,d.flow.outflow]}],["Ingresos","Salidas"]));analysis.append(charts);if(d.categoryStatus)analysis.append(renderCategoryStatus(d));if(d.liquidity)history.append(drawLiquidity(d.liquidity));if(d.pace)history.append(drawPace(d.pace));if(d.collectionReminders?.length){const panel=el("section",undefined,"v7-card");panel.append(el("h2","Cobros próximos y vencidos"));for(const c of d.collectionReminders.slice(0,5))panel.append(el("p",c.person+" · "+c.description+" · "+new Intl.NumberFormat("es-CR",{style:"currency",currency:c.currency}).format(c.remaining)+" · "+c.dueDate+(c.dueDate<asOf?" · Vencido":""),"muted"));if(d.collectionReminders.length>5)panel.append(el("p","Consultá los demás en Cobros.","muted"));body.append(panel)}body.append(card("Reembolsos del intervalo",amount(d.reimbursements)));body.append(card("Presupuesto restante del intervalo",amount(d.budgetRemaining)));body.append(el("p",d.flowNote,"muted"));
   }
   if(cfg.displayCurrency==="USD"&&snapshot.financial){const p=document.createElement("p");p.className="muted";p.textContent="Equivalente de visualización con tasa de referencia; no modifica movimientos históricos.";body.append(p)}
  }else if(snapshot.moduleView){
   if(active==="movements"){renderMovementFilters(snapshot.moduleView);renderCashForm();renderMobile()}
   if(["capital","projects"].includes(active))renderCapital();
   if(active==="future")renderScenario();
   if(active==="plan"){renderBudgetOverview(snapshot.budgetForm);renderBudgetForm()}
   if(["debts","shared"].includes(active))renderSpecialized();
   const model=snapshot.moduleView,section=document.createElement("section");section.className="card table-card";
   const head=document.createElement("div");head.className="table-head";
   const h=document.createElement("strong");h.textContent=model.title+" · Consulta";head.append(h);
   const count=document.createElement("span");count.className="muted";count.textContent=model.rows.length+" de "+model.total;head.append(count);section.append(head);
   const wrap=document.createElement("div");wrap.className="table-wrap";
   const table=document.createElement("table"),thead=document.createElement("thead"),tr=document.createElement("tr");
   for(const column of model.columns){const th=document.createElement("th");th.scope="col";th.textContent=column;tr.append(th)}thead.append(tr);table.append(thead);
   const tbody=document.createElement("tbody");
   for(const row of model.rows){const tr=document.createElement("tr");for(const value of row){const td=document.createElement("td");if(value&&typeof value==="object"){td.className="num";td.textContent=new Intl.NumberFormat("es-CR",{style:"currency",currency:value.currency}).format(value.amount)}else td.textContent=value===null?"—":String(value);tr.append(td)}tbody.append(tr)}
   table.append(tbody);wrap.append(table);section.append(wrap);if(active==="movements"){const nav=el("div",undefined,"table-head"),prev=el("button","Anterior","btn secondary"),next=el("button","Siguiente","btn secondary");prev.disabled=model.page===0;next.disabled=(model.page+1)*model.limit>=model.total;prev.onclick=()=>action(async()=>{movementQuery={...model.query,page:model.page-1}});next.onclick=()=>action(async()=>{movementQuery={...model.query,page:model.page+1}});nav.append(prev,el("span","Página "+(model.page+1)+" de "+Math.max(1,Math.ceil(model.total/model.limit)),"muted"),next);section.append(nav)}if(active==="plan"){const detail=el("details",undefined,"card");detail.append(el("summary","Detalle de asignaciones registradas"),section);body.append(detail)}else body.append(section);
   const note=document.createElement("p");note.className="muted";note.textContent=model.note;body.append(note);
   if(!model.rows.length){const empty=document.createElement("p");empty.className="empty";empty.textContent="Sin registros para mostrar.";body.append(empty)}
  }else{
   const p=document.createElement("p");p.className="muted";p.textContent="Sin datos disponibles para este módulo.";body.append(p);
  }
 }
 async function refresh(){
  if(closed)return;
  const p=await prefs.load(),v=await app.view(asOf,p,active,movementQuery,dashboardQuery,budgetQuery);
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
 for(const b of all("#nav [data-view]"))listen(b,"click",()=>action(async()=>{if(active!==b.dataset.view){movementQuery={};dashboardQuery={};budgetQuery={}}active=b.dataset.view}));
 for(const input of all("[data-profile-module]"))listen(input,"change",()=>update({modules:{[input.dataset.profileModule]:input.checked}}));
 listen(get("#manageModulesBtn"),"click",()=>action(async()=>{await app.view(asOf,current);modules.showModal()}));
 listen(get("#oneSettingsBtn"),"click",()=>action(async()=>{await app.view(asOf,current);securityPanel();settings.showModal()}));
 for(const d of [modules,settings])listen(d.querySelector("[data-close]"),"click",()=>d.close());
 listen(settings,"close",()=>{get("#labSecurityPanel")?.replaceChildren();revokeRecoveryUrl()});
 return Object.freeze({refresh:()=>action(async()=>{}),lock});
}
