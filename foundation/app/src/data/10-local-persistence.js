function oneStorageGuardWarn(message){
 const banner=document.getElementById("oneStorageGuardBanner");
 const text=document.getElementById("oneStorageGuardMessage");
 if(text)text.textContent=message;
 if(banner)banner.hidden=false;
}
function oneStorageAssertCurrent(){
 if(storageReadError){
  const message="No se pudo leer el historial. No se permite sobrescribirlo: restaurá un respaldo JSON.";
  oneStorageGuardWarn(message);throw Error(message);
 }
 let latest;
 try{latest=localStorage.getItem(STORAGE_KEY)}
 catch(error){oneStorageGuardWarn("No se pudo acceder al almacenamiento. Conservá tus datos y revisá el navegador.");throw error}
 if(oneStorageConflict||latest!==oneStorageSnapshot){
  oneStorageConflict=true;
  const message="Los datos cambiaron en otra pestaña. Esta pestaña no guardará para proteger el historial. Recargá para ver los datos actuales.";
  oneStorageGuardWarn(message);throw Error(message);
 }
}
function oneStoragePersist(serialized){
 oneStorageAssertCurrent();
 try{
  localStorage.setItem(STORAGE_KEY,serialized);
  if(localStorage.getItem(STORAGE_KEY)!==serialized)throw Error("No se pudo verificar el guardado local.");
  oneStorageSnapshot=serialized;
  return true;
 }catch(error){
  oneStorageGuardWarn("No se pudo guardar o verificar el registro. No cerrés esta pestaña; revisá el almacenamiento y recuperá un respaldo si es necesario.");
  throw error;
 }
}
function oneStorageGuardInit(){
 const verify=()=>{
  if(oneStorageConflict)return;
  try{
   if(localStorage.getItem(STORAGE_KEY)!==oneStorageSnapshot){
    oneStorageConflict=true;
    oneStorageGuardWarn("Se detectó un cambio financiero en otra pestaña. Esta vista quedó protegida contra sobrescrituras. Recargá los datos actuales.");
   }
  }catch{oneStorageGuardWarn("No se puede comprobar el almacenamiento local en este momento.")}
 };
 window.addEventListener("storage",event=>{
  if(event.key===STORAGE_KEY||event.key===null)verify();
 });
 window.addEventListener("focus",verify);
 window.addEventListener("pageshow",verify);
 document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")verify()});
 document.getElementById("oneStorageReload")?.addEventListener("click",()=>location.reload());
 let last="";
 try{last=localStorage.getItem(STORAGE_KEY+"_last_backup_requested")||""}catch{}
 const btn=document.getElementById("exportBtn");
 if(btn&&last)btn.title="Guardar respaldo JSON · último respaldo solicitado: "+last;
}
// V10.9: diagnóstico conservador y de solo lectura; nunca repara ni modifica transacciones.
function oneHealthCheck(raw){
 const issues=[],rows=raw||{},get=key=>Array.isArray(rows[key])?rows[key]:[];
 const countIssue=(count,message)=>{if(count>0)issues.push({count,message})};
 for(const kind of ["periods","movements","categories","debts","reserves","reserveMovements","sharedCharges","sharedChargeGroups","reconciliations","projects","projectLinks","projectPlans"]){
  const seen=new Set();let duplicate=0;
  for(const item of get(kind)){
   const recordId=kind==="periods"?(item.key||""):item.id;
   if(!recordId)continue;
   if(seen.has(recordId))duplicate++;else seen.add(recordId);
  }
  countIssue(duplicate,"ID duplicado en "+kind+"; conviene revisar el respaldo antes de editar.");
 }
 const cats=new Set(get("categories").map(c=>c.id)),funds=new Set(get("reserves").map(r=>r.id)),
  groups=new Set(get("sharedChargeGroups").map(g=>g.id)),debts=new Set(get("debts").map(d=>d.id));
 let orphanCategory=0,orphanDebt=0,orphanGoal=0,orphanGroup=0,badAmount=0,badDate=0,missingUsdRate=0;
 for(const m of get("movements")){
  if(m.categoryId&&!cats.has(m.categoryId))orphanCategory++;
  for(const split of Array.isArray(m.splits)?m.splits:[]){if(split.categoryId&&!cats.has(split.categoryId))orphanCategory++}
  if(m.debtId&&!debts.has(m.debtId))orphanDebt++;
  if(!restoreValidDate(m.date))badDate++;
  if(!Number.isFinite(Number(m.amount))||Number(m.amount)<0)badAmount++;
  if(m.currency==="USD"&&!(Number(m.fxBuy)>0&&Number(m.fxSell)>0))missingUsdRate++;
 }
 for(const t of get("reserveMovements")){
  if(t.reserveId&&!funds.has(t.reserveId))orphanGoal++;
  if(!restoreValidDate(t.date))badDate++;
  if(!Number.isFinite(Number(t.amount))||Number(t.amount)<0)badAmount++;
 }
 for(const c of get("sharedCharges")){
  if(c.groupId&&!groups.has(c.groupId))orphanGroup++;
  if(!restoreValidDate(c.date))badDate++;
  if(!Number.isFinite(Number(c.amount))||Number(c.amount)<0)badAmount++;
 }
 countIssue(orphanCategory,"referencia(s) a categorías que ya no existen.");
 countIssue(orphanDebt,"referencia(s) a deudas inexistentes.");
 countIssue(orphanGoal,"movimiento(s) vinculados a metas inexistentes.");
 countIssue(orphanGroup,"cobro(s) vinculados a grupos inexistentes.");
 countIssue(badDate,"fecha(s) inválidas en movimientos, cobros o metas.");
 countIssue(badAmount,"monto(s) inválidos o negativos no esperados.");
 countIssue(missingUsdRate,"movimiento(s) USD antiguos sin tasas guardadas; revisá su valoración histórica.");
 const projectIds=new Set(get("projects").map(p=>p.id)),movementIds=new Set(get("movements").map(m=>m.id));
 const linkedIds=new Set();let badProjectLinks=0,duplicateProjectLinks=0;
 for(const link of get("projectLinks")){
  if(linkedIds.has(link.movementId))duplicateProjectLinks++;
  linkedIds.add(link.movementId);
  if(!projectIds.has(link.projectId)||!movementIds.has(link.movementId))badProjectLinks++;
 }
 countIssue(badProjectLinks,"vínculo(s) de proyecto con gasto o proyecto inexistente.");
 countIssue(duplicateProjectLinks,"gasto(s) asignados más de una vez a proyectos.");
 const plans=new Map(get("projectPlans").map(x=>[x.id,x]));
 const projectBuckets=new Map(get("projects").map(p=>[p.id,new Set((p.buckets||[]).map(b=>b.id))]));
 const obsoletePlannedBuckets=get("projectPlans").filter(p=>p.bucketId&&!projectBuckets.get(p.projectId)?.has(p.bucketId)).length;
 countIssue(obsoletePlannedBuckets,"previsión(es) con conceptos de proyecto que ya no existen.");
 let orphanReconciliations=0,wrongPlanBuckets=0;
 for(const link of get("projectLinks")){
  if(!link.planId)continue;
  const plan=plans.get(link.planId);
  if(!plan||plan.projectId!==link.projectId)orphanReconciliations++;
  else if(plan.bucketId&&plan.bucketId!==link.bucketId)wrongPlanBuckets++;
 }
 countIssue(orphanReconciliations,"conciliación(es) vinculadas a previsiones inexistentes o de otro proyecto.");
 countIssue(wrongPlanBuckets,"conciliación(es) cuyo concepto es distinto del previsto.");
 const goalIds=new Set(get("reserves").filter(r=>r.type==="goal").map(r=>r.id));
 const projectGroupIds=new Set(get("sharedChargeGroups").map(g=>g.id));
 const usedGoals=new Set(),usedProjectGroups=new Set();
 let orphanProjectGoals=0,orphanProjectGroups=0,repeatedProjectGoals=0,repeatedProjectGroups=0;
 for(const project of get("projects")){
  if(project.goalId){
   if(!goalIds.has(project.goalId))orphanProjectGoals++;
   if(usedGoals.has(project.goalId))repeatedProjectGoals++;
   usedGoals.add(project.goalId);
  }
  if(project.cobroGroupId){
   if(!projectGroupIds.has(project.cobroGroupId))orphanProjectGroups++;
   if(usedProjectGroups.has(project.cobroGroupId))repeatedProjectGroups++;
   usedProjectGroups.add(project.cobroGroupId);
  }
 }
 countIssue(orphanProjectGoals,"referencia(s) de Proyecto a Metas inexistentes.");
 countIssue(orphanProjectGroups,"referencia(s) de Proyecto a grupos de Cobros inexistentes.");
 countIssue(repeatedProjectGoals,"Meta(s) vinculadas a más de un Proyecto.");
 countIssue(repeatedProjectGroups,"grupo(s) de Cobros vinculados a más de un Proyecto.");
 return {issues,checked:get("movements").length+get("reserveMovements").length+get("sharedCharges").length};
}
function oneRenderDataHealth(){
 const slot=document.getElementById("oneDataHealthReport");
 if(!slot)return null;
 const report=oneHealthCheck(data),date=todayIso();
 const status=document.createElement("p");status.className="one-health-status";
 status.dataset.level=report.issues.length||oneStorageConflict||storageReadError?"review":"ok";
 status.textContent=storageReadError?"Historial no legible: guardado bloqueado":
  oneStorageConflict?"Otro cambio detectado: recargá antes de modificar":
  report.issues.length?report.issues.length+" tipo(s) de aviso para revisar":
  "Sin anomalías detectadas en esta comprobación básica";
 slot.replaceChildren(status);
 if(report.issues.length){
  const ul=document.createElement("ul");ul.className="one-health-issues";
  for(const item of report.issues.slice(0,10)){
   const li=document.createElement("li");li.textContent=item.count+" "+item.message;ul.append(li);
  }
  slot.append(ul);
 }
 const last=(()=>{
  try{return localStorage.getItem(STORAGE_KEY+"_last_backup_requested")||""}catch{return ""}
 })();
 const valid=restoreValidDate(last),days=valid?Math.max(0,Math.floor((Date.parse(date+"T00:00:00Z")-Date.parse(last+"T00:00:00Z"))/86400000)):null;
 const p=document.createElement("p");p.className="one-health-note";
 const age=days===null?"No consta una descarga solicitada en este navegador":
  days===0?"Se solicitó una descarga de respaldo hoy":
  "Última descarga solicitada: hace "+days+" día(s)";
 p.textContent=age+". "+(days===null||days>30?"Conviene solicitar y comprobar un respaldo JSON. ":"")+
  "La aplicación no puede verificar si guardaste el archivo descargado: comprobalo en Descargas y conservá otra copia fuera de este navegador. "+
  "Se revisaron "+report.checked+" registros. Esta verificación no sustituye un respaldo ni una conciliación real.";
 slot.append(p);
 return report;
}
function restoreSafely(raw){
  const prepared=restorePrepare(raw),serialized=JSON.stringify(prepared);
  oneStorageAssertCurrent();
  oneBackupBeforeReplace(RESTORE_SAFETY_KEY,"respaldo-previo-restauracion");
  return oneStoragePersist(serialized);
}
function load(){
  try{
    const saved=localStorage.getItem(STORAGE_KEY);
    storageHasSavedData=saved!==null;
    if(saved!==null){
      // Guardar una copia intacta antes de reinterpretar categorías/periodos.
      try{if(localStorage.getItem(INTEGRITY_SNAPSHOT_KEY)===null)localStorage.setItem(INTEGRITY_SNAPSHOT_KEY,saved)}
      catch(e){console.warn("No se pudo crear copia preventiva del historial",e)}
    }
    const result=migrateData(saved!==null?JSON.parse(saved):clone(initialData));
    oneStorageSnapshot=saved;
    return result;
  }catch(e){
    storageReadError=true;
    console.error("Error al leer datos locales; se bloquea el guardado.",e);
    return migrateData(clone(initialData));
  }
}
function initDataIntegrityNotice(){
  const note=document.getElementById("dataIntegrityNotice");
  if(!note)return;
  if(storageReadError){note.hidden=false;note.textContent="No se pudo leer el historial guardado. El guardado está bloqueado para protegerlo. Restaurá un respaldo JSON.";}
  else if(!storageHasSavedData){note.hidden=false;note.textContent="No se encontró historial guardado en este navegador y dirección. Si ya utilizabas la aplicación, comprobá la dirección original o restaurá tu respaldo; los datos iniciales no son tu historial.";}
}
function save(){
  oneStorageAssertCurrent();
  data.version=6.2;data.currencySchemaVersion=1;data.categorySchemaVersion=1;data.incomeSchemaVersion=1;
  return oneStoragePersist(JSON.stringify(data));
}
