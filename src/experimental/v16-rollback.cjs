"use strict";
function rollbackCore(){
 const LEGACY="daniel_finanzas_local_v1",ACTIVE="olo_v17_daniel_data_v1",SOURCE=ACTIVE+"_original_migration_source",AUTO=ACTIVE+"_mobile_auto_v1",PREFS=LEGACY+"_iphone_pilot_v1",MARK="olo_v16_rollback_complete_v1",BACK=LEGACY+"_pre_v17_rollback_v1",ABACK=ACTIVE+"_pre_v16_rollback_v1";
 const record=x=>x&&typeof x==="object"&&!Array.isArray(x),date=x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+"T00:00:00Z"))&&new Date(x+"T00:00:00Z").toISOString().slice(0,10)===x;
 const fail=s=>{throw Error(s)};
 function prepare(old,active,source){
  if(typeof old!=="string"||typeof active!=="string"||typeof source!=="string")fail("No se encontró la sesión V17 original en este navegador.");
  if(old!==source)fail("V16 y V17 tienen cambios independientes. No se sobrescribirá ninguno.");
  const prior=JSON.parse(old),a=JSON.parse(active);
  if(!record(prior)||prior.version!==6.2||!record(a)||a.version!==6.2||a.v17MigrationRehearsal?.format!=="v17-private-lab-v1"||!date(a.v17MigrationRehearsal.importDate)||!record(a.settings))fail("La sesión no es compatible con V16.");
  for(const k of ["periods","movements","debts","categories"]){if(!Array.isArray(a[k])||!a[k].every(record))fail("Lista inválida: "+k);}
  if(!a.periods.length)fail("No se encontraron períodos financieros.");
  const overlay=a.v16AssignmentOverlay;
  if(overlay!==undefined&&(!record(overlay)||overlay.version!==1||!Array.isArray(overlay.added)||!Array.isArray(overlay.replacements)||overlay.added.length||overlay.replacements.length))fail("Hay asignaciones exclusivas de V17. Se necesita reconciliarlas antes de volver a V16.");
  for(const k of ["v17ProjectBudgetLinks","v17CashCommitmentLinks"]){if(a[k]!==undefined&&(!Array.isArray(a[k])||a[k].length))fail("Hay vínculos exclusivos de V17. Se necesita reconciliarlos antes de volver a V16.");}
  for(const k of Object.keys(a)){if(/^v17/i.test(k)&&!["v17MigrationRehearsal","v17ProjectBudgetLinks","v17CashCommitmentLinks","v17ProductionMobileReceipts"].includes(k))fail("Hay una extensión V17 que requiere revisión.");}
  const ids=new Set();
  for(const m of a.movements){if(typeof m.id!=="string"||!m.id||ids.has(m.id)||!date(m.date)||typeof m.type!=="string"||m.amount===null||String(m.amount).trim()===""||!Number.isFinite(Number(m.amount))||Number(m.amount)<0||!["CRC","USD"].includes(m.currency||"CRC"))fail("Movimiento inválido o duplicado. No se modificaron datos.");ids.add(m.id);}
  const next={...a};delete next.v17MigrationRehearsal;delete next.v16AssignmentOverlay;delete next.v17ProjectBudgetLinks;delete next.v17CashCommitmentLinks;
  next.oloRollbackV17={version:1,sourceImportDate:a.v17MigrationRehearsal.importDate};
  const serialized=JSON.stringify(next);
  if(serialized===old)fail("No se pudo separar la sesión anterior.");
  return {old,active,source,serialized,counts:{movements:a.movements.length,periods:a.periods.length,debts:a.debts.length,categories:a.categories.length},previousMovements:prior.movements?.length??0};
 }
 function commit(io,d){
  const read=io.read,write=io.write;
  if(read(MARK)==="complete")fail("La recuperación ya fue realizada. No se sobrescribirán los datos V16 actuales.");
  if(read(PREFS)!==null)fail("Desvinculá la sincronización móvil de V16 antes de continuar.");
  if(read(ACTIVE)!==d.active||read(SOURCE)!==d.source)fail("La sesión cambió. Volvé a revisar.");
  const checked=prepare(d.old,d.active,d.source);
  if(checked.serialized!==d.serialized)fail("La revisión cambió.");
  const current=read(LEGACY);
  if(current!==d.old&&!(current===d.serialized&&read(BACK)===d.old&&read(ABACK)===d.active))fail("V16 cambió. No se sobrescribirá.");
  for(const [k,v] of [[BACK,d.old],[ABACK,d.active]]){if(read(k)!==null&&read(k)!==v)fail("Existe otro respaldo de recuperación.");if(read(k)===null)write(k,v);if(read(k)!==v)fail("No se verificó el respaldo local.");}
  if(read(ACTIVE)!==d.active||read(SOURCE)!==d.source||read(LEGACY)!==current)fail("Los datos cambiaron. No se modificará el registro.");
  io.remove(AUTO);
  if(read(AUTO)!==null)fail("No se pudo desvincular V17.");
  if(current!==d.serialized)write(LEGACY,d.serialized);
  if(read(LEGACY)!==d.serialized)fail("No se verificó el registro V16.");
  write(MARK,"complete");if(read(MARK)!=="complete")fail("Recuperación interrumpida. Reabrí esta página sin utilizar V16.");
  return d.counts;
 }
 return {LEGACY,ACTIVE,SOURCE,AUTO,PREFS,MARK,BACK,ABACK,prepare,commit};
}
if(typeof module!=="undefined")module.exports=rollbackCore();
